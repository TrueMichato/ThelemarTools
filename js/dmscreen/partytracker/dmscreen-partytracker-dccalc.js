import {PartyTrackerCharacterSerializer} from "./dmscreen-partytracker-serial.js";
import {PartyTrackerEngine as E} from "../../partytracker/partytracker-engine.js";

export class PartyTrackerDcCalc {
	constructor ({getCharacters, getSettings}) {
		this._getCharacters = getCharacters;
		this._getSettings = getSettings;

		this._dc = 10;
		this._checkType = "skill";
		this._selectedSkillOrAbility = "perception";
		this._rollMode = "normal";
		this._groupCheckMode = false;
		this._ele = null;
		this._wrpResults = null;
	}

	render (eleParent) {
		this._ele = ee`<div class="ve-flex-col ve-w-100"></div>`;

		/* ----- Controls Bar ----- */
		const iptDc = ee`<input class="ve-form-control ve-input-xs ve-text-center" style="width: 45px;" type="number" min="1" max="40" value="${this._dc}" aria-label="Difficulty Class">`
			.onn("change", () => { this._dc = Math.max(1, Math.min(40, Number(iptDc.val()) || 10)); this._renderResults(); });

		const selCheckType = ee`<select class="ve-form-control ve-input-xs" style="width: 90px;" aria-label="Check type">
			<option value="skill" selected>Skill</option>
			<option value="save">Save</option>
			${this._getSettings().enableTgtt ? `<option value="combatDc">Vs Combat DC</option>` : ""}
		</select>`.onn("change", () => { this._checkType = selCheckType.val(); this._renderSkillSelector(); this._renderResults(); });

		this._wrpSkillSelector = ee`<div class="ve-flex-v-center"></div>`;
		this._renderSkillSelector();

		const selRollMode = ee`<select class="ve-form-control ve-input-xs" style="width: 70px;" aria-label="Roll mode">
			<option value="normal" selected>Normal</option>
			<option value="advantage">Adv</option>
			<option value="disadvantage">Dis</option>
		</select>`.onn("change", () => { this._rollMode = selRollMode.val(); this._renderResults(); });

		const cbxGroupCheck = ee`<input type="checkbox" ${this._groupCheckMode ? "checked" : ""} aria-label="Group check mode">`
			.onn("change", () => { this._groupCheckMode = cbxGroupCheck.prop("checked"); this._renderResults(); });

		ee`<div class="dm-party__dc-controls">
			<div class="dm-party__dc-control-group"><span class="dm-party__dc-label">DC</span>${iptDc}</div>
			<div class="dm-party__dc-control-group"><span class="dm-party__dc-label">Type</span>${selCheckType}</div>
			${this._wrpSkillSelector}
			<div class="dm-party__dc-control-group"><span class="dm-party__dc-label">Roll</span>${selRollMode}</div>
			<label class="dm-party__dc-control-group" style="cursor: pointer;"><span class="dm-party__dc-label">Group</span>${cbxGroupCheck}</label>
		</div>`.appendTo(this._ele);

		/* ----- Results ----- */
		this._wrpResults = ee`<div class="dm-party__dc-results" role="table" aria-label="DC success probabilities"></div>`;
		this._renderResults();
		this._wrpResults.appendTo(this._ele);

		this._ele.appendTo(eleParent);
	}

	refresh () {
		this._renderResults();
	}

	_renderSkillSelector () {
		if (!this._wrpSkillSelector) return;
		this._wrpSkillSelector.empty();

		if (this._checkType === "combatDc") {
			const iptTarget = ee`<input class="ve-form-control ve-input-xs ve-text-center" style="width: 40px;" type="number" placeholder="Save bonus" value="0">`
				.onn("change", () => { this._selectedSkillOrAbility = Number(iptTarget.val()) || 0; this._renderResults(); });
			this._selectedSkillOrAbility = 0;
			ee`<span class="ve-small ve-bold ve-mr-1">Target Save</span>`.appendTo(this._wrpSkillSelector);
			iptTarget.appendTo(this._wrpSkillSelector);
			return;
		}

		const options = [];
		if (this._checkType === "skill") {
			const skills = [...PartyTrackerCharacterSerializer.STANDARD_SKILLS];
			if (this._getSettings().enableTgtt) skills.push(...PartyTrackerCharacterSerializer.TGTT_SKILLS);
			for (const skill of skills) {
				const display = PartyTrackerCharacterSerializer.SKILL_DISPLAY_NAMES[skill];
				const ability = PartyTrackerCharacterSerializer.SKILL_TO_ABILITY[skill]?.toUpperCase();
				options.push({value: skill, label: `${display} (${ability})`});
			}
		} else {
			for (const ability of ["str", "dex", "con", "int", "wis", "cha"]) {
				options.push({value: ability, label: PartyTrackerCharacterSerializer.ABILITY_DISPLAY[ability]});
			}
		}

		const sel = ee`<select class="ve-form-control ve-input-xs" style="width: 130px;">
			${options.map(o => `<option value="${o.value}" ${o.value === this._selectedSkillOrAbility ? "selected" : ""}>${o.label}</option>`).join("")}
		</select>`.onn("change", () => { this._selectedSkillOrAbility = sel.val(); this._renderResults(); });

		if (this._checkType === "skill" && !options.find(o => o.value === this._selectedSkillOrAbility)) {
			this._selectedSkillOrAbility = "perception";
		}
		if (this._checkType === "save" && !["str", "dex", "con", "int", "wis", "cha"].includes(this._selectedSkillOrAbility)) {
			this._selectedSkillOrAbility = "dex";
		}

		sel.appendTo(this._wrpSkillSelector);
	}

	_renderResults () {
		if (!this._wrpResults) return;
		this._wrpResults.empty();

		const characters = this._getCharacters();
		const settings = this._getSettings();

		if (!characters?.length) {
			ee`<div class="ve-muted ve-small ve-text-center ve-py-2">No characters added</div>`.appendTo(this._wrpResults);
			return;
		}

		const useTgttCrit = E.isTgttCritsOn(settings);

		/* ----- Headers ----- */
		if (this._checkType === "combatDc") {
			ee`<div class="dm-party__dc-row-header" role="row">
				<span class="dm-party__dc-col-name" role="columnheader">Name</span>
				<span class="dm-party__dc-col-bonus" role="columnheader">DC</span>
				<span class="dm-party__dc-col-pct" role="columnheader">Needs</span>
				<span class="dm-party__dc-bar-wrap" role="columnheader">Fail %</span>
			</div>`.appendTo(this._wrpResults);
		} else {
			ee`<div class="dm-party__dc-row-header" role="row">
				<span class="dm-party__dc-col-name" role="columnheader">Name</span>
				<span class="dm-party__dc-col-bonus" role="columnheader">Bonus</span>
				<span class="dm-party__dc-col-pct" role="columnheader">%</span>
				<span class="dm-party__dc-bar-wrap" role="columnheader">Chance</span>
			</div>`.appendTo(this._wrpResults);
		}

		/* ----- Per-character rows ----- */
		let succeedCount = 0;
		let totalPct = 0;
		const individualPcts = [];

		for (const charData of characters) {
			if (this._checkType === "combatDc") {
				const dc = E.getCombatMethodDc(charData, settings);
				if (dc == null) {
					ee`<div class="dm-party__dc-row" role="row">
						<span class="dm-party__dc-col-name">${charData.name || "?"}</span>
						<span class="ve-muted ve-small">No combat DC</span>
					</div>`.appendTo(this._wrpResults);
					continue;
				}
				const targetSaveBonus = typeof this._selectedSkillOrAbility === "number" ? this._selectedSkillOrAbility : 0;
				const targetNeeds = dc - targetSaveBonus;
				// Chance the TARGET fails its save against this character's Combat Method DC (higher is better for the party).
				const failPct = 1 - E.pD20Success(dc, targetSaveBonus, {mode: this._rollMode, kind: "save", tgttCrits: useTgttCrit});
				const failPctDisplay = Math.round(failPct * 100);
				const barClass = this._getBarClass(failPct);

				ee`<div class="dm-party__dc-row" role="row">
					<span class="dm-party__dc-col-name">${charData.name || "?"}</span>
					<span class="dm-party__dc-col-bonus">${dc}</span>
					<span class="dm-party__dc-col-pct" title="The target saves on a d20 roll of ${targetNeeds} or higher">${targetNeeds}+</span>
					<div class="dm-party__dc-bar-wrap" title="Chance the target fails its save">
						<div class="dm-party__dc-bar ${barClass}" style="width: ${failPctDisplay}%;"></div>
						<span class="ve-small">${failPctDisplay}%</span>
					</div>
				</div>`.appendTo(this._wrpResults);
				continue;
			}

			const odds = E.getRollOdds(charData, settings, {
				kind: this._checkType === "save" ? "save" : "skill",
				key: this._selectedSkillOrAbility,
				dc: this._dc,
				mode: this._rollMode,
			});
			const pct = odds.p;
			const pctDisplay = Math.round(pct * 100);
			const bonusStr = odds.rollBonus >= 0 ? `+${odds.rollBonus}` : `${odds.rollBonus}`;
			const bonusTitle = this._getBonusTitle(odds);
			if (pct >= 0.5) succeedCount++;
			totalPct += pct;
			individualPcts.push(pct);

			const barClass = this._getBarClass(pct);

			ee`<div class="dm-party__dc-row" role="row">
				<span class="dm-party__dc-col-name">${charData.name || "?"}</span>
				<span class="dm-party__dc-col-bonus" ${bonusTitle ? `title="${bonusTitle}"` : ""}>${bonusStr}</span>
				<span class="dm-party__dc-col-pct">${pctDisplay}%</span>
				<div class="dm-party__dc-bar-wrap">
					<div class="dm-party__dc-bar ${barClass}" style="width: ${pctDisplay}%;"></div>
				</div>
			</div>`.appendTo(this._wrpResults);
		}

		if (this._checkType !== "combatDc" && characters.length) {
			if (this._groupCheckMode && individualPcts.length >= 2) {
				this._renderGroupCheckSummary(individualPcts, useTgttCrit);
			} else {
				const avgPct = Math.round((totalPct / characters.length) * 100);
				const tgttLabel = useTgttCrit ? ` (Thelemar)` : "";
				ee`<div class="dm-party__dc-row-summary" role="row">
					<span class="dm-party__dc-col-name">Summary</span>
					<span class="dm-party__dc-col-bonus"></span>
					<span class="dm-party__dc-col-pct">${avgPct}%</span>
					<span class="dm-party__dc-bar-wrap">${succeedCount}/${characters.length} likely succeed (\u226550%)${tgttLabel}</span>
				</div>`.appendTo(this._wrpResults);
			}
		}
	}

	/* -------------------------------------------- */
	//  Group Check
	/* -------------------------------------------- */

	/**
	 * Group check odds (passes when at least ceil(N/2) of N characters succeed). See
	 * `PartyTrackerEngine.groupCheckDistribution` for the exact DP.
	 * @param {number[]} probs - Array of individual success probabilities [0..1]
	 * @returns {{pPass: number, pAllPass: number, pAllFail: number}}
	 */
	_calcGroupCheckProbabilities (probs) {
		const {pPass, pAllPass, pAllFail} = E.groupCheckDistribution(probs);
		return {pPass, pAllPass, pAllFail};
	}

	_renderGroupCheckSummary (individualPcts, useTgttCrit) {
		const {pPass, pAllPass, pAllFail} = this._calcGroupCheckProbabilities(individualPcts);
		const n = individualPcts.length;
		const threshold = E.getGroupCheckThreshold(n);
		const passPctDisplay = Math.round(pPass * 100);
		const allPassDisplay = Math.round(pAllPass * 100);
		const allFailDisplay = Math.round(pAllFail * 100);

		const passBarClass = this._getBarClass(pPass);

		const tgttLabel = useTgttCrit ? " (Thelemar)" : "";

		ee`<div class="dm-party__dc-group-result">
			<div class="dm-party__dc-group-row dm-party__dc-group-row--main">
				<span class="dm-party__dc-group-label">Group Check (\u2265${threshold}/${n} pass)</span>
				<span class="dm-party__dc-group-pct ${passPctDisplay >= 50 ? "dm-party__dc-group-pct--pass" : "dm-party__dc-group-pct--fail"}">${passPctDisplay}%</span>
				<div class="dm-party__dc-bar-wrap">
					<div class="dm-party__dc-bar ${passBarClass}" style="width: ${passPctDisplay}%;"></div>
				</div>
			</div>
			<div class="dm-party__dc-group-row dm-party__dc-group-row--detail">
				<span class="dm-party__dc-group-crit dm-party__dc-group-crit--pass" title="All ${n} characters pass">\u2728 Crit Pass: ${allPassDisplay}%</span>
				<span class="dm-party__dc-group-crit dm-party__dc-group-crit--fail" title="All ${n} characters fail">\u{1F480} Crit Fail: ${allFailDisplay}%</span>
				${tgttLabel ? ee`<span class="ve-muted ve-small">${tgttLabel}</span>` : ""}
			</div>
		</div>`.appendTo(this._wrpResults);
	}

	/* -------------------------------------------- */
	//  Helpers
	/* -------------------------------------------- */

	/** Bar colour for a probability that is good for the party when high. */
	_getBarClass (p) {
		if (p >= 0.75) return "dm-party__dc-bar--success-high";
		if (p >= 0.5) return "dm-party__dc-bar--success-med";
		if (p >= 0.25) return "dm-party__dc-bar--success-low";
		return "dm-party__dc-bar--success-fail";
	}

	_getBonusTitle (odds) {
		const {exhaustion} = odds;
		if (odds.isDead) return `Dead (exhaustion ${exhaustion.level})`;
		const parts = [];
		if (exhaustion.d20Penalty) parts.push(`Exhaustion ${exhaustion.level}: ${exhaustion.d20Penalty} to the roll (bonus ${odds.bonus >= 0 ? "+" : ""}${odds.bonus})`);
		if (odds.mode !== this._rollMode) parts.push(`Exhaustion ${exhaustion.level}: rolled with ${odds.mode === "normal" ? "no advantage (disadvantage cancels it)" : odds.mode}`);
		return parts.join("; ");
	}

	/** Chance a single d20 check meets `dc` with `bonus` under the current roll mode (no automatic success/failure). */
	_calcSuccessPercent (dc, bonus, useTgttCrit = false) {
		return E.pD20Success(dc, bonus, {mode: this._rollMode, kind: "check", tgttCrits: useTgttCrit});
	}
}
