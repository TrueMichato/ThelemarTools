import {PartyTrackerCharacterSerializer} from "./dmscreen-partytracker-serial.js";
import {getTgttSubruleSetting, isTgttMasterEnabled, isTgttSubruleEffective} from "../../hub/hub-campaign-rules.js";
import {getCarryProfile, getCarryStatus} from "../../hub/hub-carry-contract.js";
import {computeJumpDistances, formatJumpBreakdown} from "../../rules/rules-jumping.js";
import {countLinguisticsLanguages, isLinguisticsRuleEffective} from "../../rules/rules-linguistics.js";
import {
	clampExhaustionLevel,
	getExhaustionD20Penalty,
	getExhaustionDcPenalty,
	getExhaustionMaxLevel,
	getExhaustionSpeedPenalty,
} from "../../rules/rules-exhaustion.js";

export class PartyTrackerCharacter {
	constructor (data, settings) {
		this._data = data;
		this._settings = settings;
	}

	get data () { return this._data; }
	set data (v) { this._data = v; }

	get settings () { return this._settings; }
	set settings (v) { this._settings = v; }

	/* -------------------------------------------- */
	//  Derived Calculations
	/* -------------------------------------------- */

	getTotalLevel () {
		return this._data.classes.reduce((sum, c) => sum + (c.level || 0), 0) || 1;
	}

	getProficiencyBonus () {
		if (this._data.overrides?.proficiencyBonus != null) return this._data.overrides.proficiencyBonus;
		return Math.floor((this.getTotalLevel() - 1) / 4) + 2;
	}

	getAbilityMod (ability) {
		const score = this._data.abilities?.[ability] ?? 10;
		return Math.floor((score - 10) / 2);
	}

	getSkillBonus (skill) {
		if (this._data.overrides?.skillBonuses?.[skill] != null) return this._data.overrides.skillBonuses[skill];
		const ability = PartyTrackerCharacterSerializer.SKILL_TO_ABILITY[skill];
		if (!ability) return 0;
		const mod = this.getAbilityMod(ability);
		const profLevel = this._data.skillProficiencies?.[skill] || 0;
		const profBonus = this.getProficiencyBonus();
		let bonus = mod + (profLevel * profBonus);
		if (skill === "linguistics" && isLinguisticsRuleEffective(this._settings)) {
			bonus += this.getLinguisticsBonus();
		}
		// Note: exhaustion is intentionally NOT baked into the displayed skill bonus.
		// Consistent with character sheet behavior — exhaustion only applies to rolls,
		// not the "pure" bonus shown in the UI.
		bonus += this._data.bonuses?.skills?.[skill] || 0;
		return bonus;
	}

	getSaveBonus (ability) {
		if (this._data.overrides?.saveBonuses?.[ability] != null) return this._data.overrides.saveBonuses[ability];
		const mod = this.getAbilityMod(ability);
		const hasProficiency = this._data.saveProficiencies?.[ability] || false;
		let bonus = mod + (hasProficiency ? this.getProficiencyBonus() : 0);
		// Note: exhaustion is intentionally NOT baked into the displayed save bonus.
		// Consistent with character sheet behavior — exhaustion only applies to rolls.
		bonus += this._data.bonuses?.saves?.[ability] || 0;
		return bonus;
	}

	getPassiveScore (skill) {
		return 10 + this.getSkillBonus(skill) + (this._data.bonuses?.passives?.[skill] || 0);
	}

	/** Distinct known languages other than Common (shared rule: `js/rules/rules-linguistics.js`). */
	getLinguisticsBonus () {
		return countLinguisticsLanguages(this._data.languages);
	}

	isLinguisticsShared () {
		return this._data.linguisticsShared !== false;
	}

	/** Passive Linguistics, or null for a Hub-linked row whose owner does not share skills. */
	getPassiveLinguistics () {
		return this.isLinguisticsShared() ? this.getPassiveScore("linguistics") : null;
	}

	getCarryCapacity () {
		return this.getCarryProfile().bodyCapacity;
	}

	/**
	 * Evaluate this character through the shared carry contract.
	 *
	 * Previously this panel recomputed capacity itself and, in doing so, ignored creature
	 * size, flat bonuses and extradimensional containers — so a Large or bag-carrying
	 * character showed one capacity here and a different one on their own sheet. The
	 * arithmetic now lives in one place; this method only maps the tracker's fields onto it.
	 *
	 * For a character linked to the Campaign Hub the authoritative profile comes from the
	 * owner's sheet instead (see {@link getCarryState}); this local derivation covers
	 * manually-entered characters, which is all the tracker has for them.
	 * @returns {object} A frozen carry profile.
	 */
	getCarryProfile () {
		const isThelemar = isTgttSubruleEffective(this._settings, "thelemar_carryWeight", {isMissingMasterOn: true});
		const strengthScore = this._data.abilities?.str ?? 10;
		return getCarryProfile({
			rule: isThelemar ? "thelemar" : "standard",
			thresholdRuleId: isThelemar
				? (getTgttSubruleSetting(this._settings, "thelemar_encumbranceTiers") ? "thelemar-proportional" : "capacity-only")
				: "phb-variant",
			sourceValue: isThelemar ? this.getPassiveScore("might") : strengthScore,
			// The PHB variant tiers key off the Strength SCORE even under the Thelemar
			// capacity rule, because Thelemar defines no tiers to override them with.
			thresholdSourceValue: strengthScore,
			size: this._data.size || "medium",
			carryMultiplier: this._data.powerfulBuild ? 2 : 1,
			capacityOverride: this._data.overrides?.carryCapacity ?? null,
			grossWeight: this._data.currentWeight || 0,
		});
	}

	/**
	 * What the tracker should actually display for this character.
	 *
	 * Three outcomes are kept distinct, because collapsing them misleads a DM:
	 *   - `known`         — a trustworthy load and capacity;
	 *   - `indeterminate` — trustworthy, but some item weights are missing, so the load is a
	 *                       lower bound;
	 *   - `unavailable`   — a Hub-linked character whose sheet has not published a current
	 *                       carry summary. Rendering that as 0/0 or "Normal" would be a
	 *                       confident lie; it must read as "not synced".
	 * @returns {{state: string, profile: ?object, carried: ?number, capacity: ?number, level: ?string}}
	 */
	getCarryState () {
		const linked = this._data.carrySummary;
		if (linked) {
			if (linked.state === "unavailable") return {state: "unavailable", profile: null, carried: null, capacity: null, level: null};
			// The encumbrance LEVEL is taken from the projection, never recomputed here. This
			// row cannot know which tier rule produced that capacity — PHB keys its tiers off
			// the Strength score, Thelemar off capacity, and a table may have disabled them —
			// so it previously assumed `capacity-only` and reported genuinely encumbered and
			// heavily-encumbered characters as Normal.
			// `unknownStackCount` is what makes the reconstructed profile indeterminate. Without
			// it the profile claimed to be exact and the party aggregate — which buckets on the
			// profile — counted this member as fully known, so the totals silently presented a
			// lower bound as a complete sum.
			const isIndeterminate = linked.isIndeterminate === true || linked.state === "indeterminate";
			const profile = getCarryProfile({
				capacityOverride: linked.capacity,
				grossWeight: linked.carried,
				thresholdRuleId: "capacity-only",
				unknownStackCount: isIndeterminate ? 1 : 0,
			});
			return {
				state: isIndeterminate ? "indeterminate" : "known",
				profile,
				carried: linked.carried,
				capacity: linked.capacity,
				level: linked.level || getCarryStatus(profile).level,
			};
		}
		const profile = this.getCarryProfile();
		const status = getCarryStatus(profile);
		return {
			state: profile.isIndeterminate ? "indeterminate" : "known",
			profile,
			carried: profile.bodyLoad,
			capacity: profile.bodyCapacity,
			level: status.level,
		};
	}

	getSkillBonusRaw (skill) {
		const ability = PartyTrackerCharacterSerializer.SKILL_TO_ABILITY[skill];
		if (!ability) return 0;
		const mod = this.getAbilityMod(ability);
		const profLevel = this._data.skillProficiencies?.[skill] || 0;
		return mod + (profLevel * this.getProficiencyBonus());
	}

	/**
	 * Jump distances from the shared calculation (js/rules/rules-jumping.js) the Character Sheet
	 * uses. The tracker knows no jump multiplier, Stalker's Prowess or gemstone standing jump, so
	 * it matches the Sheet for a character without those. Thelemar Athletics is the bonus the
	 * tracker displays (overrides and flat bonuses included).
	 */
	getJumpDistances () {
		const isThelemar = isTgttSubruleEffective(this._settings, "thelemar_jumping", {isMissingMasterOn: true});
		return computeJumpDistances({
			isThelemar,
			strScore: this._data.abilities?.str ?? 10,
			strMod: this.getAbilityMod("str"),
			athleticsMod: isThelemar ? this.getSkillBonus("athletics") : 0,
		});
	}

	getCombatMethodDc () {
		if (!isTgttMasterEnabled(this._settings, {isMissingMasterOn: true})) return null;
		if (this._data.overrides?.combatMethodDc != null) return this._data.overrides.combatMethodDc;
		const strMod = this.getAbilityMod("str");
		const dexMod = this.getAbilityMod("dex");
		return 8 + this.getProficiencyBonus() + Math.max(strMod, dexMod) + this.getExhaustionDcPenalty();
	}

	getStaminaMax () {
		if (!isTgttMasterEnabled(this._settings, {isMissingMasterOn: true})) return 0;
		return 2 * this.getProficiencyBonus();
	}

	// Exhaustion semantics come from js/rules/rules-exhaustion.js (shared with the Sheet and the
	// Hub projection). The module returns magnitudes; the Party Tracker's getters are signed
	// modifiers. A stored level above the effective cap is kept and read as the cap.

	/** Signed modifier to d20 Tests: 2024 −2/level, Thelemar −1/level, 2014 0. */
	getExhaustionD20Penalty () {
		return -getExhaustionD20Penalty(this._data.exhaustionLevel, this._settings) || 0;
	}

	/** Signed modifier to the character's own save DCs: Thelemar −1/level, otherwise 0. */
	getExhaustionDcPenalty () {
		return -getExhaustionDcPenalty(this._data.exhaustionLevel, this._settings) || 0;
	}

	/** Signed Speed modifier in feet: 2024 −5/level, otherwise 0. */
	getExhaustionSpeedPenalty () {
		return -getExhaustionSpeedPenalty(this._data.exhaustionLevel, this._settings) || 0;
	}

	/** Exhaustion level at which the character dies: 10 for effective Thelemar, otherwise 6. */
	getMaxExhaustion () {
		return getExhaustionMaxLevel(this._settings);
	}

	/** Store an exhaustion level clamped to the effective rules (non-numeric → 0, truncated). */
	setExhaustionLevel (level) {
		this._data.exhaustionLevel = clampExhaustionLevel(level, this._settings);
	}

	/* -------------------------------------------- */
	//  UI Rendering
	/* -------------------------------------------- */

	render (eleParent, {onUpdate, onRemove, onSwap, getElesChildren, enableTgtt, isReadOnly = false}) {
		this._onUpdate = onUpdate;
		this._isExpanded = false;
		this._enableTgtt = enableTgtt;
		this._isReadOnly = isReadOnly;

		this._eleRow = ee`<div class="ve-flex-col ve-w-100" role="listitem"></div>`;
		this._renderSummaryRow();
		this._eleRow.appendTo(eleParent);
		return this._eleRow;
	}

	get eleRow () { return this._eleRow; }

	_renderSummaryRow () {
		this._eleRow.empty();

		const totalLevel = this.getTotalLevel();
		const classStr = this._data.classes.map(c => `${c.name || "?"}${c.level ? ` ${c.level}` : ""}`).join("/");

		const expandIcon = ee`<span aria-hidden="true"></span>`
			.addClass("glyphicon")
			.addClass(`glyphicon-${this._isExpanded ? "minus" : "plus"}`);
		const btnExpand = ee`<button class="ve-btn ve-btn-default ve-btn-xxs">${expandIcon}</button>`
			.attr("title", `${this._isExpanded ? "Collapse" : "Expand"} character details`)
			.attr("aria-label", `${this._isExpanded ? "Collapse" : "Expand"} ${this._data.name || "character"}`)
			.attr("aria-expanded", this._isExpanded)
			.onn("click", async () => {
				this._isExpanded = !this._isExpanded;
				if (this._isExpanded) {
					await PartyTrackerCharacter.pLoadConditionDiseaseData().catch(() => {});
					this._renderExpandedForm();
				} else {
					this._renderSummaryRow();
				}
			});

		const btnRemove = ee`<button class="ve-btn ve-btn-danger ve-btn-xxs"><span class="glyphicon glyphicon-trash" aria-hidden="true"></span></button>`
			.attr("title", `Remove ${this._data.name || "character"}`)
			.attr("aria-label", `Remove ${this._data.name || "character"}`)
			.onn("click", () => this._onRemove?.());

		const tgttInfo = this._enableTgtt?.()
			? ee`<span class="dm-party__char-tgtt-stat" title="Stamina Pool / Combat Method DC">St ${this.getStaminaMax()} · DC ${this.getCombatMethodDc() ?? "—"}</span>`
			: "";

		/* ----- HP stats for collapsed row ----- */
		const hp = this._data.hp || {current: 0, max: 0, temp: 0};
		const hpMax = hp.max || 0;
		const hpCurrent = hp.current || 0;
		const hpTemp = hp.temp || 0;
		const hpPct = hpMax > 0 ? Math.round((hpCurrent / hpMax) * 100) : -1;
		const hpClass = hpPct < 0 ? "" : hpPct > 50 ? "dm-party__hp-stat--green" : hpPct > 25 ? "dm-party__hp-stat--yellow" : hpPct > 10 ? "dm-party__hp-stat--orange" : "dm-party__hp-stat--red";
		const hpDisplay = hpMax > 0 ? `${hpCurrent}${hpTemp > 0 ? `+${hpTemp}` : ""}/${hpMax}` : "\u2014";
		const hpTitle = hpMax > 0 ? `HP: ${hpCurrent}${hpTemp > 0 ? ` (+${hpTemp} temp)` : ""} / ${hpMax} (${Math.max(0, hpPct)}%)` : "HP not set";

		/* ----- Personal stats for collapsed row ----- */
		const carryState = this.getCarryState();
		const carry = carryState.capacity ?? 0;
		const curWeight = carryState.carried ?? 0;
		const carryPct = carry > 0 ? Math.round((curWeight / carry) * 100) : 0;
		// Severity follows the contract's encumbrance level rather than a percentage, so the
		// tier shown here is the same tier the player's own sheet shows.
		const carryClass = carryState.state === "unavailable"
			? "dm-party__char-stat--muted"
			: (carryState.level === "over_capacity" ? "dm-party__char-stat--danger"
				: (carryState.level === "heavily_encumbered" || carryState.level === "encumbered" || carryState.level === "unknown" ? "dm-party__char-stat--warn" : ""));
		const carryText = carryState.state === "unavailable"
			? "\u2014"
			: `${carryState.state === "indeterminate" ? "\u2265" : ""}${curWeight}/${carry}`;
		const carryTitle = carryState.state === "unavailable"
			// Explicitly not "0 lb": this character's sheet has not published a current carry
			// summary, which is a different thing from carrying nothing.
			? "Carry: not synced \u2014 this character's sheet has not published a current carry summary"
			: `Carry: ${curWeight}/${carry} lb (${carryPct}%)${carryState.state === "indeterminate" ? " \u2014 some item weights are unknown, so this is a minimum" : ""}`;

		const exhaustion = this._data.exhaustionLevel || 0;

		const senses = this._data.senses || {};
		const senseEntries = [
			senses.darkvision ? `DV ${senses.darkvision}` : null,
			senses.blindsight ? `BS ${senses.blindsight}` : null,
			senses.tremorsense ? `TS ${senses.tremorsense}` : null,
			senses.truesight ? `TrS ${senses.truesight}` : null,
		].filter(Boolean);
		const sightStr = senseEntries.length ? senseEntries.join(" ") : null;

		const isShowLinguistics = !!this._enableTgtt?.();
		const passiveLinguistics = isShowLinguistics ? this.getPassiveLinguistics() : null;
		const linguisticsStat = !isShowLinguistics
			? ""
			: passiveLinguistics != null
				? ee`<span class="dm-party__char-stat dm-party__char-tgtt-stat" title="Passive Linguistics" aria-label="Passive Linguistics ${passiveLinguistics}"><span aria-hidden="true">\u{1F5E3}</span> ${passiveLinguistics}</span>`
				: ee`<span class="dm-party__char-stat dm-party__char-tgtt-stat" title="Passive Linguistics: not shared by this character's owner" aria-label="Passive Linguistics not shared"><span aria-hidden="true">\u{1F5E3}</span> \u2014</span>`;

		const jump = this.getJumpDistances();
		const linkedBadge = this._isReadOnly
			? ee`<span class="dm-party__linked-badge" title="Live campaign character; edit on the Character Sheet">Live</span>`
			: "";

		const wrpCondPills = ee`<span class="dm-party__conditions-summary"></span>`;
		for (const cond of (this._data.conditions || [])) {
			const color = Parser?.CONDITION_TO_COLOR?.[cond.name];
			const pill = ee`<span class="dm-party__condition-pill"></span>`.txt(cond.name).attr("title", cond.name);
			if (color) pill.css({background: color, color: "#fff"});
			if (cond.source || color) this._bindConditionDiseaseHover(pill, cond.name, cond.source);
			pill.appendTo(wrpCondPills);
		}
		for (const disease of (this._data.diseases || [])) {
			const pill = ee`<span class="dm-party__condition-pill dm-party__condition-pill--disease"></span>`.txt(disease.name).attr("title", disease.name);
			if (disease.source) this._bindConditionDiseaseHover(pill, disease.name, disease.source);
			pill.appendTo(wrpCondPills);
		}

		const eleName = ee`<span class="dm-party__char-name"></span>`.txt(this._data.name || "\u2014").attr("title", this._data.name || "");
		const eleRace = ee`<span class="dm-party__char-meta"></span>`.txt(this._data.race || "");
		const eleClasses = ee`<span class="dm-party__char-meta"></span>`.txt(classStr || "\u2014");
		ee`<div class="dm-party__char-row-wrap">
			<div class="dm-party__char-row">
			${btnExpand}
			${eleName}
			${eleRace}
			${eleClasses}
			<span class="dm-party__char-stat ${hpClass}" title="${hpTitle}" aria-label="Hit points ${hpDisplay}"><span aria-hidden="true">\u2764</span> ${hpDisplay}</span>
			<span class="dm-party__char-stat" title="Armor Class" aria-label="Armor Class ${this._data.ac}"><span aria-hidden="true">\u{1F6E1}</span> ${this._data.ac}</span>
			<span class="dm-party__char-stat" title="Passive Perception" aria-label="Passive Perception ${this.getPassiveScore("perception")}"><span aria-hidden="true">\u{1F441}</span> ${this.getPassiveScore("perception")}</span>
			<span class="dm-party__char-stat" title="Passive Investigation" aria-label="Passive Investigation ${this.getPassiveScore("investigation")}"><span aria-hidden="true">\u{1F50D}</span> ${this.getPassiveScore("investigation")}</span>
			<span class="dm-party__char-stat" title="Passive Insight" aria-label="Passive Insight ${this.getPassiveScore("insight")}"><span aria-hidden="true">\u{1F4A1}</span> ${this.getPassiveScore("insight")}</span>
			${linguisticsStat}
			<span class="dm-party__char-stat ${carryClass}" title="${carryTitle}" aria-label="${carryTitle}"><span aria-hidden="true">\u{1F3CB}</span> ${carryText}</span>
			${sightStr ? ee`<span class="dm-party__char-stat" title="Senses: ${senseEntries.join(", ")}" aria-label="Senses ${senseEntries.join(", ")}"><span aria-hidden="true">\u{1F440}</span> ${sightStr}</span>` : ""}
			<span class="dm-party__char-stat" title="${formatJumpBreakdown(jump, "long")}\n${formatJumpBreakdown(jump, "high")}" aria-label="Long jump ${jump.longRunning} running, ${jump.longStanding} standing feet; high jump ${jump.highRunning} running, ${jump.highStanding} standing feet"><span aria-hidden="true">\u{27A1}</span> ${jump.longRunning}/${jump.longStanding} <span aria-hidden="true">\u{2B06}</span> ${jump.highRunning}/${jump.highStanding}</span>
			${exhaustion > 0 ? ee`<span class="dm-party__char-stat dm-party__char-stat--danger" title="Exhaustion Level ${exhaustion}" aria-label="Exhaustion level ${exhaustion}"><span aria-hidden="true">\u{1F4A4}</span> ${exhaustion}</span>` : ""}
			${wrpCondPills}
			${tgttInfo}
			<div class="ve-ml-auto">${linkedBadge}${this._isReadOnly ? "" : btnRemove}</div>
		</div>
		${hpMax > 0 ? ee`<div class="dm-party__hp-bar"><div class="dm-party__hp-bar-fill ${hpClass}" style="width: ${Math.max(0, Math.min(100, hpPct))}%"></div></div>` : ""}
		</div>`.appendTo(this._eleRow);
		this._applyReadOnly();
	}

	_renderExpandedForm () {
		if (this._isReadOnly) {
			this._renderReadOnlyDetails();
			return;
		}
		this._eleRow.empty();

		const btnCollapse = ee`<button class="ve-btn ve-btn-default ve-btn-xxs" title="Collapse" aria-expanded="true"><span class="glyphicon glyphicon-minus" aria-hidden="true"></span> Collapse</button>`
			.attr("aria-label", `Collapse ${this._data.name || "character"}`)
			.onn("click", () => {
				this._isExpanded = false;
				this._renderSummaryRow();
			});

		const btnRemove = ee`<button class="ve-btn ve-btn-danger ve-btn-xxs"><span class="glyphicon glyphicon-trash" aria-hidden="true"></span></button>`
			.attr("title", `Remove ${this._data.name || "character"}`)
			.attr("aria-label", `Remove ${this._data.name || "character"}`)
			.onn("click", () => this._onRemove?.());

		/* ----- Identity ----- */
		const iptName = this._makeInput("name", {placeholder: "Name", cls: "ve-bold", width: "130px", ariaLabel: "Character name"});
		const iptRace = this._makeInput("race", {placeholder: "Race / Species", width: "110px", ariaLabel: "Race or species"});

		/* ----- Classes ----- */
		const wrpClasses = ee`<div class="ve-flex-col ve-w-100"></div>`;
		this._renderClassRows(wrpClasses);

		const btnAddClass = ee`<button class="ve-btn ve-btn-primary ve-btn-xxs" aria-label="Add multiclass"><span class="glyphicon glyphicon-plus" aria-hidden="true"></span> Class</button>`
			.onn("click", () => {
				this._data.classes.push({name: "", level: 1, source: null});
				this._renderClassRows(wrpClasses);
				this._doUpdate();
			});

		/* ----- Ability Scores ----- */
		const wrpAbilities = ee`<div class="dm-party__abilities-grid"></div>`;
		for (const ability of ["str", "dex", "con", "int", "wis", "cha"]) {
			const mod = this.getAbilityMod(ability);
			const modStr = mod >= 0 ? `+${mod}` : `${mod}`;
			const ipt = ee`<input class="ve-form-control ve-input-xs ve-text-center" style="width: 40px;" type="number" min="1" max="30" value="${this._data.abilities[ability]}" aria-label="${PartyTrackerCharacterSerializer.ABILITY_DISPLAY[ability]} score">`
				.onn("change", (e) => {
					this._data.abilities[ability] = Math.max(1, Math.min(30, Number(e.target.value) || 10));
					this._renderExpandedForm();
					this._doUpdate();
				});
			ee`<div class="dm-party__ability-cell">
				<span class="dm-party__ability-label">${PartyTrackerCharacterSerializer.ABILITY_DISPLAY[ability]}</span>
				${ipt}
				<span class="dm-party__ability-mod">${modStr}</span>
			</div>`.appendTo(wrpAbilities);
		}

		/* ----- AC, Exhaustion, Prof ----- */
		const iptAc = ee`<input class="ve-form-control ve-input-xs ve-text-center" style="width: 40px;" type="number" value="${this._data.ac}" aria-label="Armor Class">`
			.onn("change", (e) => { this._data.ac = Number(e.target.value) || 10; this._doUpdate(); });

		const maxExh = this.getMaxExhaustion();
		const iptExhaustion = ee`<input class="ve-form-control ve-input-xs ve-text-center" style="width: 40px;" type="number" min="0" max="${maxExh}" value="${this._data.exhaustionLevel}" aria-label="Exhaustion level">`
			.onn("change", (e) => {
				this.setExhaustionLevel(e.target.value);
				this._renderExpandedForm();
				this._doUpdate();
			});

		const iptJourneyActions = ee`<input class="ve-form-control ve-input-xs ve-text-center" style="width: 40px;" type="number" min="1" max="4" value="${this._data.journeyActions ?? 1}" aria-label="Journey activities">`
			.onn("change", (e) => {
				this._data.journeyActions = Math.max(1, Math.min(4, Number(e.target.value) || 1));
				this._doUpdate();
			});

		/* ----- Hit Points ----- */
		if (!this._data.hp) this._data.hp = {current: 0, max: 0, temp: 0};
		const hpData = this._data.hp;

		const iptHpMax = ee`<input class="ve-form-control ve-input-xs ve-text-center" style="width: 48px;" type="number" min="0" max="999" value="${hpData.max}" aria-label="Maximum HP">`
			.onn("change", (e) => {
				hpData.max = Math.max(0, Math.min(999, Number(e.target.value) || 0));
				hpData.current = Math.min(hpData.current, hpData.max);
				this._renderExpandedForm();
				this._doUpdate();
			});

		const iptHpCurrent = ee`<input class="ve-form-control ve-input-xs ve-text-center" style="width: 48px;" type="number" min="0" max="${hpData.max || 999}" value="${hpData.current}" aria-label="Current HP">`
			.onn("change", (e) => {
				hpData.current = Math.max(0, Math.min(hpData.max || 999, Number(e.target.value) || 0));
				this._renderExpandedForm();
				this._doUpdate();
			});

		const iptHpTemp = ee`<input class="ve-form-control ve-input-xs ve-text-center" style="width: 40px;" type="number" min="0" max="999" value="${hpData.temp}" aria-label="Temporary HP">`
			.onn("change", (e) => {
				hpData.temp = Math.max(0, Math.min(999, Number(e.target.value) || 0));
				this._renderExpandedForm();
				this._doUpdate();
			});

		const fnApplyDamage = (amount) => {
			let remaining = amount;
			// Damage temp HP first (5e rule)
			if (hpData.temp > 0) {
				const absorbed = Math.min(hpData.temp, remaining);
				hpData.temp -= absorbed;
				remaining -= absorbed;
			}
			hpData.current = Math.max(0, hpData.current - remaining);
			this._renderExpandedForm();
			this._doUpdate();
		};

		const fnApplyHeal = (amount) => {
			hpData.current = Math.min(hpData.max || 999, hpData.current + amount);
			this._renderExpandedForm();
			this._doUpdate();
		};

		const btnDmg1 = ee`<button class="ve-btn ve-btn-danger ve-btn-xxs" title="Take 1 damage" aria-label="Take 1 damage">\u22121</button>`
			.onn("click", () => fnApplyDamage(1));
		const btnDmg5 = ee`<button class="ve-btn ve-btn-danger ve-btn-xxs" title="Take 5 damage" aria-label="Take 5 damage">\u22125</button>`
			.onn("click", () => fnApplyDamage(5));
		const btnDmg10 = ee`<button class="ve-btn ve-btn-danger ve-btn-xxs" title="Take 10 damage" aria-label="Take 10 damage">\u221210</button>`
			.onn("click", () => fnApplyDamage(10));
		const btnDmgCustom = ee`<button class="ve-btn ve-btn-danger ve-btn-xxs" title="Take custom damage" aria-label="Take custom damage">\u2212?</button>`
			.onn("click", () => {
				const val = window.prompt("Damage amount:");
				if (val == null) return;
				const num = Number(val);
				if (num > 0) fnApplyDamage(num);
			});
		const btnHeal = ee`<button class="ve-btn ve-btn-success ve-btn-xxs" title="Heal" aria-label="Heal">+Heal</button>`
			.onn("click", () => {
				const val = window.prompt("Heal amount:");
				if (val == null) return;
				const num = Number(val);
				if (num > 0) fnApplyHeal(num);
			});
		const btnTempHp = ee`<button class="ve-btn ve-btn-default ve-btn-xxs" title="Add temporary HP (takes highest)" aria-label="Add temporary HP">+Temp</button>`
			.onn("click", () => {
				const val = window.prompt("Temporary HP amount:");
				if (val == null) return;
				const num = Number(val);
				if (num > 0) {
					// 5e rule: temp HP doesn't stack, take higher
					hpData.temp = Math.max(hpData.temp, num);
					this._renderExpandedForm();
					this._doUpdate();
				}
			});

		const hpBarPct = hpData.max > 0 ? Math.round((hpData.current / hpData.max) * 100) : 0;
		const hpBarClass = hpBarPct > 50 ? "dm-party__hp-stat--green" : hpBarPct > 25 ? "dm-party__hp-stat--yellow" : hpBarPct > 10 ? "dm-party__hp-stat--orange" : "dm-party__hp-stat--red";

		/* ----- Save Proficiencies ----- */
		const wrpSaves = ee`<div class="dm-party__saves-grid"></div>`;
		for (const ability of ["str", "dex", "con", "int", "wis", "cha"]) {
			const bonus = this.getSaveBonus(ability);
			const bonusStr = bonus >= 0 ? `+${bonus}` : `${bonus}`;
			const cbx = ee`<input type="checkbox" ${this._data.saveProficiencies[ability] ? "checked" : ""} aria-label="${PartyTrackerCharacterSerializer.ABILITY_DISPLAY[ability]} saving throw proficiency">`
				.onn("change", (e) => {
					this._data.saveProficiencies[ability] = e.target.checked;
					this._renderExpandedForm();
					this._doUpdate();
				});

			const manualVal = this._data.bonuses?.saves?.[ability] || 0;
			const iptManual = ee`<input class="ve-form-control ve-input-xs ve-text-center dm-party__bonus-input" type="number" value="${manualVal}" title="Extra bonus to ${PartyTrackerCharacterSerializer.ABILITY_DISPLAY[ability]} save" aria-label="Extra ${PartyTrackerCharacterSerializer.ABILITY_DISPLAY[ability]} save bonus">`
				.onn("change", (e) => {
					if (!this._data.bonuses) this._data.bonuses = {skills: {}, saves: {}, passives: {}};
					if (!this._data.bonuses.saves) this._data.bonuses.saves = {};
					this._data.bonuses.saves[ability] = Number(e.target.value) || 0;
					this._renderExpandedForm();
					this._doUpdate();
				});

			ee`<label class="dm-party__save-item">
				${cbx}
				<span>${PartyTrackerCharacterSerializer.ABILITY_DISPLAY[ability]}</span>
				<span class="ve-muted">${bonusStr}</span>
				${iptManual}
			</label>`.appendTo(wrpSaves);
		}

		/* ----- Skill Proficiencies ----- */
		const wrpSkills = this._renderSkillGrid();

		/* ----- Speed & Senses ----- */
		const wrpSpeed = this._renderSpeedInputs();
		const wrpSenses = this._renderSensesInputs();
		const speedPenalty = this.getExhaustionSpeedPenalty();

		/* ----- TGTT: Combat Traditions ----- */
		let wrpTgtt = "";
		if (this._enableTgtt?.()) {
			wrpTgtt = this._renderTgttSection();
		}

		/* ----- Tools & Languages ----- */
		const iptTools = ee`<textarea class="ve-form-control ve-input-xs" rows="1" placeholder="Tool proficiencies (comma-sep)" aria-label="Tool proficiencies">${(this._data.toolProficiencies || []).join(", ")}</textarea>`
			.onn("change", (e) => {
				this._data.toolProficiencies = e.target.value.split(",").map(s => s.trim()).filter(Boolean);
				this._doUpdate();
			});

		const iptLanguages = ee`<textarea class="ve-form-control ve-input-xs" rows="1" placeholder="Languages (comma-sep)" aria-label="Languages">${(this._data.languages || []).join(", ")}</textarea>`
			.onn("change", (e) => {
				this._data.languages = e.target.value.split(",").map(s => s.trim()).filter(Boolean);
				this._renderExpandedForm();
				this._doUpdate();
			});

		/* ----- Notes ----- */
		const iptNotes = ee`<textarea class="ve-form-control ve-input-xs" rows="2" placeholder="Notes" aria-label="Character notes"></textarea>`
			.val(this._data.notes || "")
			.onn("change", (e) => { this._data.notes = e.target.value; this._doUpdate(); });

		/* ----- Conditions, Diseases, Counters ----- */
		const wrpConditions = this._renderConditionsSection();
		const wrpDiseases = this._renderDiseasesSection();
		const wrpCounters = this._renderCountersSection();

		/* ----- Derived Stats ----- */
		const carry = this.getCarryCapacity();
		const jump = this.getJumpDistances();
		const iptCurrentWeight = ee`<input class="ve-form-control ve-input-xs ve-text-center" style="width: 50px;" type="number" min="0" value="${this._data.currentWeight || 0}" aria-label="Current carried weight (lb)">`
			.onn("change", (e) => {
				this._data.currentWeight = Math.max(0, Number(e.target.value) || 0);
				this._renderExpandedForm();
				this._doUpdate();
			});
		const cbxPowerfulBuild = ee`<input type="checkbox" ${this._data.powerfulBuild ? "checked" : ""} aria-label="Powerful Build (×2 carry capacity)">`
			.onn("change", () => {
				this._data.powerfulBuild = cbxPowerfulBuild.prop("checked");
				this._renderExpandedForm();
				this._doUpdate();
			});
		// Size was previously not tracked here at all, so a Large character's capacity was
		// computed as a Medium one's and silently disagreed with their own sheet.
		const curSize = this._data.size || "medium";
		const selSize = ee`<select class="ve-form-control ve-input-xs" style="width: 92px;" aria-label="Creature size (carrying capacity)">
			${["tiny", "small", "medium", "large", "huge", "gargantuan"].map(size => `<option value="${size}" ${size === curSize ? "selected" : ""}>${size.charAt(0).toUpperCase()}${size.slice(1)}</option>`).join("")}
		</select>`
			.onn("change", (e) => {
				this._data.size = e.target.value;
				this._renderExpandedForm();
				this._doUpdate();
			});
		const carryState = this.getCarryState();
		const carryLevelLabel = {
			over_capacity: "Over capacity",
			heavily_encumbered: "Heavily encumbered",
			encumbered: "Encumbered",
			unknown: "Unknown \u2014 missing item weights",
			normal: "Normal",
		}[carryState.level] || "";

		/* ----- Passives with bonus inputs ----- */
		const wrpPassives = ee`<div class="dm-party__passives-grid"></div>`;
		for (const [skill, icon, label] of [
			["perception", "\u{1F441}", "Perception"],
			["investigation", "\u{1F50D}", "Investigation"],
			["insight", "\u{1F4A1}", "Insight"],
		]) {
			const passive = this.getPassiveScore(skill);
			const manualVal = this._data.bonuses?.passives?.[skill] || 0;
			const iptManual = ee`<input class="ve-form-control ve-input-xs ve-text-center dm-party__bonus-input" type="number" value="${manualVal}" title="Extra bonus to passive ${label}" aria-label="Extra passive ${label} bonus">`
				.onn("change", (e) => {
					if (!this._data.bonuses) this._data.bonuses = {skills: {}, saves: {}, passives: {}};
					if (!this._data.bonuses.passives) this._data.bonuses.passives = {};
					this._data.bonuses.passives[skill] = Number(e.target.value) || 0;
					this._renderExpandedForm();
					this._doUpdate();
				});
			ee`<div class="dm-party__passive-item" title="Passive ${label}">
				<span class="dm-party__passive-icon">${icon}</span>
				<span class="dm-party__passive-label">${label}</span>
				<span class="dm-party__passive-value">${passive}</span>
				${iptManual}
			</div>`.appendTo(wrpPassives);
		}

		ee`<div class="dm-party__card">
			<div class="dm-party__card-header">
				${btnCollapse}
				${this._isReadOnly ? ee`<span class="dm-party__linked-badge" title="Live campaign character; edit on the Character Sheet">Live · read-only</span>` : btnRemove}
			</div>

			<div class="dm-party__section">
				<div class="ve-flex ve-gap-2">${iptName}${iptRace}</div>
			</div>

			<div class="dm-party__section">
				<div class="dm-party__section-title">Classes</div>
				${wrpClasses}
				${btnAddClass}
			</div>

			<div class="dm-party__section">
				<div class="dm-party__section-title">Ability Scores</div>
				${wrpAbilities}
			</div>

			<div class="dm-party__stats-bar">
				<div class="dm-party__stat-group"><span class="dm-party__stat-label">AC</span>${iptAc}</div>
				<div class="dm-party__stat-group"><span class="dm-party__stat-label">Exhaustion</span>${iptExhaustion}<span class="ve-muted ve-small">/ ${maxExh}</span></div>
				<div class="dm-party__stat-group"><span class="dm-party__stat-label">Prof</span><span>+${this.getProficiencyBonus()}</span></div>
				<div class="dm-party__stat-group"><span class="dm-party__stat-label">Activities</span>${iptJourneyActions}</div>
			</div>

			<div class="dm-party__section">
				<div class="dm-party__section-title">Hit Points</div>
				<div class="dm-party__hp-row">
					<div class="dm-party__stat-group"><span class="dm-party__stat-label">Current</span>${iptHpCurrent}</div>
					<span class="ve-muted">/</span>
					<div class="dm-party__stat-group"><span class="dm-party__stat-label">Max</span>${iptHpMax}</div>
					<div class="dm-party__stat-group"><span class="dm-party__stat-label">Temp</span>${iptHpTemp}</div>
				</div>
				<div class="dm-party__hp-actions">
					<div class="ve-btn-group">${btnDmg1}${btnDmg5}${btnDmg10}${btnDmgCustom}</div>
					<div class="ve-btn-group">${btnHeal}${btnTempHp}</div>
				</div>
				${hpData.max > 0 ? ee`<div class="dm-party__hp-bar dm-party__hp-bar--expanded"><div class="dm-party__hp-bar-fill ${hpBarClass}" style="width: ${Math.max(0, Math.min(100, hpBarPct))}%"></div></div>` : ""}
			</div>

			<div class="dm-party__section">
				<div class="dm-party__section-title">Saving Throws</div>
				${wrpSaves}
			</div>

			<div class="dm-party__section">
				<div class="dm-party__section-title">Skills</div>
				${wrpSkills}
			</div>

			<div class="dm-party__section">
				<div class="dm-party__section-title">Speed</div>
				${wrpSpeed}
				${speedPenalty ? ee`<span class="ve-muted ve-small">(Exhaustion: ${speedPenalty} ft)</span>` : ""}
			</div>

			<div class="dm-party__section">
				<div class="dm-party__section-title">Senses</div>
				${wrpSenses}
			</div>

			${wrpTgtt}

			<div class="dm-party__section">
				<div class="dm-party__section-title">Tools</div>
				${iptTools}
			</div>

			<div class="dm-party__section">
				<div class="dm-party__section-title">Languages</div>
				${iptLanguages}
			</div>

			<div class="dm-party__section">
				<div class="dm-party__section-title">Passives</div>
				${wrpPassives}
			</div>

			${wrpConditions}
			${wrpDiseases}
			${wrpCounters}

			<div class="dm-party__derived-bar">
				<span class="ve-flex-v-center ve-gap-1" title="Carrying Capacity">\u{1F3CB} Carry: ${iptCurrentWeight}<span>/ ${carry} lb</span></span>
				${carryState.state === "unavailable" ? ee`<span class="ve-small ve-muted" title="This character's sheet has not published a current carry summary">Carry not synced</span>` : ee`<span class="ve-small ve-muted" title="Encumbrance level">${carryLevelLabel}</span>`}
				<label class="ve-flex-v-center ve-gap-1" title="Creature size — scales carrying capacity (Tiny ×0.5, Large ×2, Huge ×4, Gargantuan ×8)" style="cursor: pointer;"><span class="ve-small">Size</span>${selSize}</label>
				<label class="ve-flex-v-center ve-gap-1" title="Powerful Build — count as one size larger for carrying capacity (×2)" style="cursor: pointer;">${cbxPowerfulBuild}<span class="ve-small">Powerful Build</span></label>
				<span title="${formatJumpBreakdown(jump, "long")}">\u{27A1} L.Jump: ${jump.longRunning}/${jump.longStanding} ft</span>
				<span title="${formatJumpBreakdown(jump, "high")}">\u{2B06} H.Jump: ${jump.highRunning}/${jump.highStanding} ft</span>
			</div>

			<div class="dm-party__section">
				<div class="dm-party__section-title">Notes</div>
				${iptNotes}
			</div>
		</div>`.appendTo(this._eleRow);
		this._applyReadOnly();
	}

	_renderReadOnlyDetails () {
		this._eleRow.empty();

		const btnCollapse = ee`<button class="ve-btn ve-btn-default ve-btn-xxs" title="Collapse" aria-expanded="true"><span class="glyphicon glyphicon-minus" aria-hidden="true"></span> Collapse</button>`
			.attr("aria-label", `Collapse ${this._data.name || "character"}`)
			.onn("click", () => {
				this._isExpanded = false;
				this._renderSummaryRow();
			});
		const linkedBadge = ee`<span class="dm-party__linked-badge" title="Live campaign character; edit on the Character Sheet">Campaign live</span>`;
		const classes = this._data.classes
			.map(cls => `${cls.name || "Unknown class"} ${cls.level || 1}`)
			.join(" / ");
		const hp = this._data.hp || {current: 0, max: 0, temp: 0};
		const formatBonus = value => value >= 0 ? `+${value}` : `${value}`;

		const wrpAbilities = ee`<div class="dm-party__abilities-grid"></div>`;
		for (const ability of ["str", "dex", "con", "int", "wis", "cha"]) {
			ee`<div class="dm-party__ability-cell">
				<span class="dm-party__ability-label">${PartyTrackerCharacterSerializer.ABILITY_DISPLAY[ability]}</span>
				<strong>${this._data.abilities?.[ability] ?? 10}</strong>
				<span class="dm-party__ability-mod">${formatBonus(this.getAbilityMod(ability))}</span>
			</div>`.appendTo(wrpAbilities);
		}

		const wrpSaves = ee`<div class="dm-party__readonly-grid"></div>`;
		for (const ability of ["str", "dex", "con", "int", "wis", "cha"]) {
			const isProficient = !!this._data.saveProficiencies?.[ability];
			ee`<div class="dm-party__readonly-stat">
				<span>${PartyTrackerCharacterSerializer.ABILITY_DISPLAY[ability]} save${isProficient ? " \u2022" : ""}</span>
				<strong>${formatBonus(this.getSaveBonus(ability))}</strong>
			</div>`.appendTo(wrpSaves);
		}

		const skills = [
			...PartyTrackerCharacterSerializer.STANDARD_SKILLS,
			...(this._enableTgtt?.() ? PartyTrackerCharacterSerializer.TGTT_SKILLS : []),
		];
		const wrpSkills = ee`<div class="dm-party__readonly-grid dm-party__readonly-grid--skills"></div>`;
		for (const skill of skills) {
			const proficiency = this._data.skillProficiencies?.[skill] || 0;
			const proficiencyText = proficiency >= 2 ? " \u2022\u2022" : proficiency ? " \u2022" : "";
			const isNotShared = skill === "linguistics" && !this.isLinguisticsShared();
			const eleValue = ee`<strong></strong>`.txt(isNotShared ? "\u2014" : formatBonus(this.getSkillBonus(skill)));
			const eleStat = ee`<div class="dm-party__readonly-stat">
				<span>${PartyTrackerCharacterSerializer.SKILL_DISPLAY_NAMES[skill]}${proficiencyText}</span>
				${eleValue}
			</div>`.appendTo(wrpSkills);
			if (isNotShared) eleStat.attr("title", "Not shared by this character's owner");
		}

		const senses = Object.entries(this._data.senses || {})
			.filter(([, distance]) => distance > 0)
			.map(([sense, distance]) => `${sense} ${distance} ft`)
			.join(", ") || "None";
		const conditions = [
			...(this._data.conditions || []).map(it => it.name),
			...(this._data.diseases || []).map(it => it.name),
		].filter(Boolean).join(", ") || "None";
		const details = [
			["Speed", Object.entries(this._data.speed || {}).filter(([, speed]) => speed > 0).map(([mode, speed]) => `${mode} ${speed} ft`).join(", ") || "Not set"],
			["Senses", senses],
			["Languages", (this._data.languages || []).join(", ") || "None listed"],
			["Tools", (this._data.toolProficiencies || []).join(", ") || "None listed"],
			["Conditions", conditions],
		];
		const wrpDetails = ee`<dl class="dm-party__readonly-details"></dl>`;
		for (const [label, value] of details) {
			ee`<dt>${label}</dt>`.appendTo(wrpDetails);
			ee`<dd></dd>`.txt(value).appendTo(wrpDetails);
		}

		ee`<div class="dm-party__card dm-party__card--linked">
			<div class="dm-party__card-header">
				${btnCollapse}
				<div class="ve-flex-col">
					<strong class="dm-party__char-name">${this._data.name || "\u2014"}</strong>
					<span class="dm-party__char-meta">${this._data.race || "Unknown species"} \u00b7 ${classes}</span>
				</div>
				<div class="ve-ml-auto">${linkedBadge}</div>
			</div>
			<div class="dm-party__readonly-vitals">
				<span><b>HP</b> ${hp.current || 0}${hp.temp > 0 ? ` + ${hp.temp} temp` : ""} / ${hp.max || "\u2014"}</span>
				<span><b>AC</b> ${this._data.ac ?? 10}</span>
				<span><b>Proficiency</b> ${formatBonus(this.getProficiencyBonus())}</span>
				<span><b>Exhaustion</b> ${this._data.exhaustionLevel || 0}</span>
			</div>
			<div class="dm-party__section">
				<div class="dm-party__section-title">Abilities</div>
				${wrpAbilities}
			</div>
			<div class="dm-party__section">
				<div class="dm-party__section-title">Saving throws</div>
				${wrpSaves}
			</div>
			<div class="dm-party__section">
				<div class="dm-party__section-title">Skills <span class="ve-muted">\u2022 proficient</span></div>
				${wrpSkills}
			</div>
			<div class="dm-party__section">
				<div class="dm-party__section-title">Movement and proficiencies</div>
				${wrpDetails}
			</div>
		</div>`.appendTo(this._eleRow);
		this._eleRow.addClass("dm-party__char--linked-readonly");
	}

	/* -------------------------------------------- */
	//  Sub-renderers
	/* -------------------------------------------- */

	_renderClassRows (wrpClasses) {
		wrpClasses.empty();
		this._data.classes.forEach((cls, ix) => {
			const iptName = ee`<input class="ve-form-control ve-input-xs" style="width: 90px;" placeholder="Class" aria-label="Class name">`
				.val(cls.name || "")
				.onn("change", (e) => { cls.name = e.target.value; this._doUpdate(); });
			const iptLevel = ee`<input class="ve-form-control ve-input-xs ve-text-center" style="width: 38px;" type="number" min="1" max="20" value="${cls.level || 1}" aria-label="Class level">`
				.onn("change", (e) => {
					cls.level = Math.max(1, Math.min(20, Number(e.target.value) || 1));
					this._renderExpandedForm();
					this._doUpdate();
				});

			let selSource = "";
			if (this._enableTgtt?.()) {
				selSource = ee`<select class="ve-form-control ve-input-xs" style="width: 60px;" aria-label="Class source">
					<option value="" ${!cls.source ? "selected" : ""}>PHB</option>
					<option value="TGTT" ${cls.source === "TGTT" ? "selected" : ""}>TGTT</option>
				</select>`.onn("change", (e) => { cls.source = e.target.value || null; this._doUpdate(); });
			}

			const btnRemove = this._data.classes.length > 1
				? ee`<button class="ve-btn ve-btn-danger ve-btn-xxs" aria-label="Remove class"><span class="glyphicon glyphicon-minus" aria-hidden="true"></span></button>`
					.onn("click", () => {
						this._data.classes.splice(ix, 1);
						this._renderClassRows(wrpClasses);
						this._renderExpandedForm();
						this._doUpdate();
					})
				: "";

			ee`<div class="ve-flex-v-center ve-gap-1 ve-mb-1">${iptName}<span class="ve-small ve-muted">Lv</span>${iptLevel}${selSource}${btnRemove}</div>`.appendTo(wrpClasses);
		});
	}

	_renderSpeedInputs () {
		const wrp = ee`<div class="dm-party__speed-grid"></div>`;
		for (const type of ["walk", "fly", "swim", "climb", "burrow"]) {
			const ipt = ee`<input class="ve-form-control ve-input-xs ve-text-center" style="width: 40px;" type="number" min="0" value="${this._data.speed[type] || 0}" aria-label="${type} speed">`
				.onn("change", (e) => { this._data.speed[type] = Number(e.target.value) || 0; this._doUpdate(); });
			ee`<div class="dm-party__speed-item"><span class="dm-party__field-label">${type}</span>${ipt}</div>`.appendTo(wrp);
		}
		return wrp;
	}

	_renderSensesInputs () {
		const wrp = ee`<div class="dm-party__senses-grid"></div>`;
		for (const type of ["darkvision", "blindsight", "tremorsense", "truesight"]) {
			const ipt = ee`<input class="ve-form-control ve-input-xs ve-text-center" style="width: 40px;" type="number" min="0" value="${this._data.senses[type] || 0}" aria-label="${type} range">`
				.onn("change", (e) => { this._data.senses[type] = Number(e.target.value) || 0; this._doUpdate(); });
			ee`<div class="dm-party__sense-item"><span class="dm-party__field-label">${type}</span>${ipt}<span class="ve-muted">ft</span></div>`.appendTo(wrp);
		}
		return wrp;
	}

	_renderSkillGrid () {
		const wrp = ee`<div class="dm-party__skills-grid"></div>`;
		const skills = [...PartyTrackerCharacterSerializer.STANDARD_SKILLS];
		if (this._enableTgtt?.()) skills.push(...PartyTrackerCharacterSerializer.TGTT_SKILLS);

		for (const skill of skills) {
			const bonus = this.getSkillBonus(skill);
			const bonusStr = bonus >= 0 ? `+${bonus}` : `${bonus}`;
			const displayName = PartyTrackerCharacterSerializer.SKILL_DISPLAY_NAMES[skill];
			const ability = PartyTrackerCharacterSerializer.SKILL_TO_ABILITY[skill];
			const isTgtt = PartyTrackerCharacterSerializer.TGTT_SKILLS.includes(skill);

			const sel = ee`<select class="ve-form-control ve-input-xs" style="width: 44px;" aria-label="${displayName} proficiency">
				<option value="0" ${this._data.skillProficiencies[skill] === 0 ? "selected" : ""}>\u2014</option>
				<option value="1" ${this._data.skillProficiencies[skill] === 1 ? "selected" : ""}>Prof</option>
				<option value="2" ${this._data.skillProficiencies[skill] === 2 ? "selected" : ""}>Exp</option>
			</select>`.onn("change", (e) => {
		this._data.skillProficiencies[skill] = Number(e.target.value); this._renderExpandedForm(); this._doUpdate();
	});

			const manualVal = this._data.bonuses?.skills?.[skill] || 0;
			const iptManual = ee`<input class="ve-form-control ve-input-xs ve-text-center dm-party__bonus-input" type="number" value="${manualVal}" title="Extra bonus to ${displayName}" aria-label="Extra ${displayName} bonus">`
				.onn("change", (e) => {
					if (!this._data.bonuses) this._data.bonuses = {skills: {}, saves: {}, passives: {}};
					if (!this._data.bonuses.skills) this._data.bonuses.skills = {};
					this._data.bonuses.skills[skill] = Number(e.target.value) || 0;
					this._renderExpandedForm();
					this._doUpdate();
				});

			ee`<div class="dm-party__skill-row">
				<span class="dm-party__skill-name ${isTgtt ? "dm-party__skill-name--tgtt" : ""}" title="${displayName} (${ability.toUpperCase()})">${displayName}</span>
				${sel}
				<span class="dm-party__skill-bonus ${bonus < 0 ? "dm-party__skill-bonus--negative" : ""}">${bonusStr}</span>
				${iptManual}
			</div>`.appendTo(wrp);
		}
		return wrp;
	}

	_renderTgttSection () {
		const wrp = ee`<div class="dm-party__tgtt-section">
			<span class="dm-party__tgtt-title">TGTT Combat</span>
		</div>`;

		/* Combat Method DC */
		const dc = this.getCombatMethodDc();
		ee`<div class="ve-flex-v-center ve-small ve-gap-3">
			<span>Combat Method DC: <strong>${dc ?? "\u2014"}</strong></span>
			<span class="ve-muted">Stamina Pool: <strong>${this.getStaminaMax()}</strong></span>
		</div>`.appendTo(wrp);

		/* Combat Traditions */
		const wrpTraditions = ee`<div class="dm-party__tgtt-traditions"></div>`;
		for (const [code, name] of Object.entries(PartyTrackerCharacterSerializer.COMBAT_TRADITIONS)) {
			const isSelected = (this._data.combatTraditions || []).includes(code);
			const btn = ee`<button class="ve-btn ve-btn-xxs ${isSelected ? "ve-btn-primary" : "ve-btn-default"}" title="${name}" aria-label="${name}" aria-pressed="${isSelected}">${code}</button>`
				.onn("click", () => {
					if (!this._data.combatTraditions) this._data.combatTraditions = [];
					const ix = this._data.combatTraditions.indexOf(code);
					if (~ix) this._data.combatTraditions.splice(ix, 1);
					else this._data.combatTraditions.push(code);
					this._renderExpandedForm();
					this._doUpdate();
				});
			btn.appendTo(wrpTraditions);
		}
		wrpTraditions.appendTo(wrp);

		if (this._data.combatTraditions?.length) {
			const tradNames = this._data.combatTraditions.map(c => PartyTrackerCharacterSerializer.COMBAT_TRADITIONS[c] || c).join(", ");
			ee`<div class="ve-muted ve-small">${tradNames}</div>`.appendTo(wrp);
		}

		return wrp;
	}

	/* -------------------------------------------- */
	//  Conditions, Diseases & Counters
	/* -------------------------------------------- */

	static _conditionDiseaseCache = null;

	static async pLoadConditionDiseaseData () {
		if (PartyTrackerCharacter._conditionDiseaseCache) return PartyTrackerCharacter._conditionDiseaseCache;

		const allSite = await DataLoader.pCacheAndGetAllSite(UrlUtil.PG_CONDITIONS_DISEASES) || [];
		let allBrew = [];
		try { allBrew = await DataLoader.pCacheAndGetAllBrew(UrlUtil.PG_CONDITIONS_DISEASES) || []; } catch { /* no brew loaded */ }

		const conditions = [];
		const diseases = [];

		for (const ent of [...allSite, ...allBrew]) {
			if (ent.__prop === "condition" || ent.__prop === "status") conditions.push(ent);
			else if (ent.__prop === "disease") diseases.push(ent);
		}

		// Store all entities per name (multiple sources possible)
		const conditionsByName = new Map();
		for (const ent of conditions) {
			if (!conditionsByName.has(ent.name)) conditionsByName.set(ent.name, []);
			conditionsByName.get(ent.name).push(ent);
		}

		const diseasesByName = new Map();
		for (const ent of diseases) {
			if (!diseasesByName.has(ent.name)) diseasesByName.set(ent.name, []);
			diseasesByName.get(ent.name).push(ent);
		}

		// Full lookup by name+source for hover resolution
		const entityLookup = new Map();
		for (const ent of [...conditions, ...diseases]) {
			entityLookup.set(`${ent.name}|${ent.source}`.toLowerCase(), ent);
		}

		PartyTrackerCharacter._conditionDiseaseCache = {conditionsByName, diseasesByName, entityLookup};
		return PartyTrackerCharacter._conditionDiseaseCache;
	}

	/** Pick the best entity for a name given current settings. TGTT > XPHB > PHB > other. */
	_getBestEntity (entitiesByName, name) {
		const ents = entitiesByName?.get(name);
		if (!ents?.length) return null;
		if (ents.length === 1) return ents[0];

		const useTgtt = isTgttMasterEnabled(this._settings, {isMissingMasterOn: true});
		let best = ents[0];
		let bestPri = -1;
		for (const ent of ents) {
			let pri = 0;
			if (ent.source === "TGTT" && useTgtt) pri = 4;
			else if (ent.source === "XPHB") pri = 3;
			else if (ent.source === "PHB") pri = 2;
			else pri = 1;
			if (pri > bestPri) { best = ent; bestPri = pri; }
		}
		return best;
	}

	/** Get deduplicated conditions map using current settings for source priority. */
	_getConditionMap () {
		const cache = PartyTrackerCharacter._conditionDiseaseCache;
		if (!cache?.conditionsByName) return new Map();
		const out = new Map();
		for (const [name, ents] of cache.conditionsByName) {
			out.set(name, this._getBestEntity(cache.conditionsByName, name) || ents[0]);
		}
		return out;
	}

	/** Get deduplicated diseases map using current settings for source priority. */
	_getDiseaseMap () {
		const cache = PartyTrackerCharacter._conditionDiseaseCache;
		if (!cache?.diseasesByName) return new Map();
		const out = new Map();
		for (const [name, ents] of cache.diseasesByName) {
			out.set(name, this._getBestEntity(cache.diseasesByName, name) || ents[0]);
		}
		return out;
	}

	_resolveEntitySource (name, storedSource) {
		const cache = PartyTrackerCharacter._conditionDiseaseCache;
		if (!cache) return storedSource;

		// If stored source is specific and exists, verify it
		if (storedSource) {
			const key = `${name}|${storedSource}`.toLowerCase();
			if (cache.entityLookup.has(key)) return storedSource;
		}

		// Use settings-aware best entity resolution
		const best = this._getBestEntity(cache.conditionsByName, name)
			|| this._getBestEntity(cache.diseasesByName, name);
		if (best) return best.source;

		return storedSource;
	}

	_bindConditionDiseaseHover (ele, name, source) {
		const resolvedSource = this._resolveEntitySource(name, source);
		if (!resolvedSource) return;
		const hash = UrlUtil.URL_TO_HASH_BUILDER[UrlUtil.PG_CONDITIONS_DISEASES]({name, source: resolvedSource});
		ele.onn("mouseover", (evt) => {
			Renderer.hover.pHandleLinkMouseOver(evt, ele, {isSpecifiedLinkData: true, page: UrlUtil.PG_CONDITIONS_DISEASES, source: resolvedSource, hash}).then(null);
		});
		ele.onn("mousemove", (evt) => Renderer.hover.handleLinkMouseMove(evt, ele));
		ele.onn("mouseleave", (evt) => Renderer.hover.handleLinkMouseLeave(evt, ele));
		ele.onn("click", (evt) => {
			if (evt.shiftKey || evt.ctrlKey || evt.metaKey) return;
			window.open(`${window.location.origin}/${UrlUtil.PG_CONDITIONS_DISEASES}#${hash}`, "_blank", "noopener,noreferrer");
		});
		ele.css("cursor", "pointer");
	}

	_renderConditionsSection () {
		const cache = PartyTrackerCharacter._conditionDiseaseCache;
		const SKIP = new Set(["Exhausted", "Exhaustion"]);
		const wrpGrid = ee`<div class="dm-party__conditions-grid"></div>`;

		// Build from loaded data using settings-aware source priority
		const conditionMap = this._getConditionMap();
		const condEntries = conditionMap.size
			? [...conditionMap.values()].filter(ent => !SKIP.has(ent.name))
			: Object.keys(Parser.CONDITION_TO_COLOR).filter(n => !SKIP.has(n)).map(n => ({name: n, source: Parser.SRC_PHB}));

		// Sort: conditions with known colors first, then alphabetically
		condEntries.sort((a, b) => {
			const aHasColor = Parser.CONDITION_TO_COLOR?.[a.name] ? 0 : 1;
			const bHasColor = Parser.CONDITION_TO_COLOR?.[b.name] ? 0 : 1;
			return (aHasColor - bHasColor) || a.name.localeCompare(b.name);
		});

		for (const ent of condEntries) {
			const condName = ent.name;
			const condSource = ent.source;
			const color = Parser.CONDITION_TO_COLOR?.[condName];
			const isActive = (this._data.conditions || []).some(c => c.name === condName);
			const btn = ee`<button class="dm-party__condition-btn"></button>`
				.toggleClass("dm-party__condition-btn--active", isActive)
				.attr("title", `${condName} (${condSource})`)
				.attr("aria-label", condName)
				.attr("aria-pressed", isActive)
				.txt(condName);
			if (isActive) btn.css({background: color || "#6c757d", color: "#fff", borderColor: color || "#6c757d"});
			else if (color) btn.css({borderColor: color, color});
			btn.onn("click", () => {
				if (!this._data.conditions) this._data.conditions = [];
				const ix = this._data.conditions.findIndex(c => c.name === condName);
				if (~ix) this._data.conditions.splice(ix, 1);
				else this._data.conditions.push({name: condName, source: condSource});
				this._renderExpandedForm();
				this._doUpdate();
			});
			this._bindConditionDiseaseHover(btn, condName, condSource);
			btn.appendTo(wrpGrid);
		}

		const wrpCustom = ee`<div class="dm-party__conditions-custom"></div>`;
		const knownNames = new Set(condEntries.map(e => e.name));
		const customConds = (this._data.conditions || []).filter(c => !knownNames.has(c.name));
		for (const cond of customConds) {
			const btnRm = ee`<button class="dm-party__pill-remove">\u00d7</button>`.attr("aria-label", `Remove ${cond.name}`);
			btnRm.onn("click", () => {
				this._data.conditions = (this._data.conditions || []).filter(c => c.name !== cond.name);
				this._renderExpandedForm();
				this._doUpdate();
			});
			const pill = ee`<span class="dm-party__condition-pill dm-party__condition-pill--custom"></span>`.txt(`${cond.name} `).append(btnRm);
			if (cond.source) this._bindConditionDiseaseHover(pill, cond.name, cond.source);
			pill.appendTo(wrpCustom);
		}

		const iptCustom = ee`<input class="ve-form-control ve-input-xs" style="width: 110px;" placeholder="Custom..." aria-label="Custom condition">`;
		const btnAdd = ee`<button class="ve-btn ve-btn-primary ve-btn-xxs" aria-label="Add custom condition"><span class="glyphicon glyphicon-plus" aria-hidden="true"></span></button>`;
		const fnAddCustom = () => {
			const val = iptCustom.val().trim();
			if (!val) return;
			if (!this._data.conditions) this._data.conditions = [];
			if (!this._data.conditions.some(c => c.name === val)) {
				this._data.conditions.push({name: val, source: null});
				this._renderExpandedForm();
				this._doUpdate();
			}
		};
		btnAdd.onn("click", fnAddCustom);
		iptCustom.onn("keydown", (e) => { if (e.key === "Enter") fnAddCustom(); });

		return ee`<div class="dm-party__section">
			<div class="dm-party__section-title">Conditions</div>
			${wrpGrid}
			${wrpCustom}
			<div class="ve-flex-v-center ve-gap-1 ve-mt-1">${iptCustom}${btnAdd}</div>
		</div>`;
	}

	_renderDiseasesSection () {
		const diseaseMap = this._getDiseaseMap();

		const wrpPills = ee`<div class="dm-party__diseases-list"></div>`;
		for (const disease of (this._data.diseases || [])) {
			const btnRm = ee`<button class="dm-party__pill-remove">\u00d7</button>`.attr("aria-label", `Remove ${disease.name}`);
			btnRm.onn("click", () => {
				this._data.diseases = (this._data.diseases || []).filter(d => d.name !== disease.name);
				this._renderExpandedForm();
				this._doUpdate();
			});
			const pill = ee`<span class="dm-party__disease-pill"></span>`.txt(`${disease.name} `).append(btnRm);
			this._bindConditionDiseaseHover(pill, disease.name, disease.source);
			pill.appendTo(wrpPills);
		}

		// Disease picker — dropdown of known diseases + free-text
		const knownDiseases = diseaseMap.size ? [...diseaseMap.values()].sort((a, b) => a.name.localeCompare(b.name)) : [];
		const existingNames = new Set((this._data.diseases || []).map(d => d.name));

		let selDisease = "";
		if (knownDiseases.length) {
			selDisease = ee`<select class="ve-form-control ve-input-xs" style="width: 160px;" aria-label="Select disease">
				<option value="">— Select —</option>
				${knownDiseases.filter(d => !existingNames.has(d.name)).map(d => `<option value="${d.name.replace(/"/g, "&quot;")}" data-source="${d.source}">${d.name} (${d.source})</option>`).join("")}
			</select>`;
			selDisease.onn("change", (e) => {
				const name = e.target.value;
				if (!name) return;
				const ent = diseaseMap.get(name);
				if (!this._data.diseases) this._data.diseases = [];
				if (!this._data.diseases.some(d => d.name === name)) {
					this._data.diseases.push({name, source: ent?.source || null});
					this._renderExpandedForm();
					this._doUpdate();
				}
			});
		}

		const iptDisease = ee`<input class="ve-form-control ve-input-xs" style="width: 110px;" placeholder="Custom..." aria-label="Custom disease name">`;
		const btnAdd = ee`<button class="ve-btn ve-btn-primary ve-btn-xxs" aria-label="Add disease"><span class="glyphicon glyphicon-plus" aria-hidden="true"></span></button>`;
		const fnAdd = () => {
			const val = iptDisease.val().trim();
			if (!val) return;
			if (!this._data.diseases) this._data.diseases = [];
			if (!this._data.diseases.some(d => d.name === val)) {
				// Check if it matches a known disease
				const known = diseaseMap.get(val);
				this._data.diseases.push({name: val, source: known?.source || null});
				this._renderExpandedForm();
				this._doUpdate();
			}
		};
		btnAdd.onn("click", fnAdd);
		iptDisease.onn("keydown", (e) => { if (e.key === "Enter") fnAdd(); });

		return ee`<div class="dm-party__section">
			<div class="dm-party__section-title">Diseases</div>
			${wrpPills}
			${selDisease ? ee`<div class="ve-flex-v-center ve-gap-1 ve-mb-1">${selDisease}</div>` : ""}
			<div class="ve-flex-v-center ve-gap-1">${iptDisease}${btnAdd}</div>
		</div>`;
	}

	_renderCountersSection () {
		const wrpCounters = ee`<div class="dm-party__counters-list"></div>`;
		if (!this._data.counters) this._data.counters = [];

		this._data.counters.forEach((counter, ix) => {
			const iptName = ee`<input class="ve-form-control ve-input-xs" style="width: 100px;" placeholder="Name" aria-label="Counter name">`
				.val(counter.name || "")
				.onn("change", (e) => { counter.name = e.target.value; this._doUpdate(); });
			const iptCurrent = ee`<input class="ve-form-control ve-input-xs ve-text-center" style="width: 36px;" type="number" min="0" value="${counter.current ?? 0}" aria-label="Current value">`
				.onn("change", (e) => { counter.current = Math.max(0, Number(e.target.value) || 0); this._doUpdate(); });
			const iptMax = ee`<input class="ve-form-control ve-input-xs ve-text-center" style="width: 36px;" type="number" min="0" value="${counter.max ?? 0}" aria-label="Maximum value">`
				.onn("change", (e) => { counter.max = Math.max(0, Number(e.target.value) || 0); this._doUpdate(); });
			const btnRm = ee`<button class="ve-btn ve-btn-danger ve-btn-xxs" aria-label="Remove counter"><span class="glyphicon glyphicon-minus" aria-hidden="true"></span></button>`
				.onn("click", () => {
					this._data.counters.splice(ix, 1);
					this._renderExpandedForm();
					this._doUpdate();
				});
			ee`<div class="dm-party__counter-row">${iptName}${iptCurrent}<span class="ve-muted">/</span>${iptMax}${btnRm}</div>`.appendTo(wrpCounters);
		});

		const btnAdd = ee`<button class="ve-btn ve-btn-primary ve-btn-xxs" aria-label="Add counter"><span class="glyphicon glyphicon-plus" aria-hidden="true"></span> Counter</button>`
			.onn("click", () => {
				this._data.counters.push({name: "", current: 0, max: 0});
				this._renderExpandedForm();
				this._doUpdate();
			});

		return ee`<div class="dm-party__section">
			<div class="dm-party__section-title">Counters</div>
			${wrpCounters}
			${btnAdd}
		</div>`;
	}

	/* -------------------------------------------- */
	//  Helpers
	/* -------------------------------------------- */

	_makeInput (prop, {placeholder = "", cls = "", width = "100px", ariaLabel = ""} = {}) {
		const input = ee`<input class="ve-form-control ve-input-xs">`
			.css({width})
			.attr("placeholder", placeholder)
			.val(this._data[prop] || "");
		if (cls) input.addClass(cls);
		if (ariaLabel) input.attr("aria-label", ariaLabel);
		return input
			.onn("change", (e) => {
				this._data[prop] = e.target.value;
				this._doUpdate();
			});
	}

	_doUpdate () {
		if (this._isReadOnly) return;
		this._onUpdate?.();
	}

	_applyReadOnly () {
		if (!this._isReadOnly || !this._eleRow) return;
		this._eleRow.addClass("dm-party__char--linked-readonly");
		for (const control of this._eleRow.querySelectorAll("input, select, textarea, button")) {
			const label = control.getAttribute("aria-label") || "";
			if (/^(?:Expand|Collapse)\b/.test(label)) continue;
			control.disabled = true;
		}
	}

	set onRemove (fn) { this._onRemove = fn; }

	getSaveableData () { return this._data; }
}
