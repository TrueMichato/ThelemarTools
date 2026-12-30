import {PartyTrackerCharacterSerializer} from "./dmscreen-partytracker-serial.js";
import {
	STANDARD_SKILLS,
	TGTT_SKILLS,
	getAbilityMod,
	getSaveBonus,
	getSkillBonus,
} from "../../partytracker/partytracker-engine.js";

const ABILITIES = ["str", "dex", "con", "int", "wis", "cha"];

/** The Character Sheet stores skill keys lowercase without spaces; the Party Tracker uses camelCase. */
const SKILL_KEY_FROM_SHEET = Object.fromEntries([...STANDARD_SKILLS, ...TGTT_SKILLS].map(k => [k.toLowerCase(), k]));

export class PartyTrackerImporter {
	/**
	 * Map a Character Sheet export JSON to Party Tracker character data.
	 *
	 * With `derived` (the Character Sheet's own totals, from `pDeriveSheetValues` in
	 * `js/partytracker/partytracker-cs-derive.js`), AC, max HP, speeds and ability scores are the sheet's, and
	 * whatever the sheet adds to initiative, saves, skills and passives beyond the Party Tracker's own maths is kept
	 * in `sheetBonuses`, so every total matches the sheet. Without it (the sheet couldn't be loaded), the export's
	 * stored inputs are read directly: a close estimate that misses feature-derived bonuses.
	 *
	 * @param {object} csData — raw Character Sheet `toJson()` output
	 * @param {{derived?: object|null, settings?: object|null}} [opts] `settings` = the Party Tracker settings the
	 *   totals are compared under (TGTT Linguistics).
	 * @returns {object} — deserialized Party Tracker character data
	 */
	static mapCharacterSheetData (csData, {derived = null, settings = null} = {}) {
		if (!csData || typeof csData !== "object") throw new Error("Invalid character sheet data");

		const classes = this._mapClasses(csData);
		const name = csData.name || "";

		if (!name && !classes.some(c => c.name)) throw new Error("Character has no name or class");

		const char = PartyTrackerCharacterSerializer.deserialize({
			csid: typeof csData.id === "string" && csData.id ? csData.id : undefined,
			ist: derived ? "calculated" : "estimated",
			n: name,
			r: this._mapRace(csData),
			cl: classes.map(c => ({n: c.name, l: c.level, s: c.source})),
			ab: this._computeAbilities(csData),
			sv: this._mapSaveProficiencies(csData),
			sp: this._mapSkillProficiencies(csData),
			tp: this._mapToolProficiencies(csData),
			lng: this._mapLanguages(csData),
			ac: this._computeAc(csData),
			hp: {c: csData.hp?.current ?? 0, m: csData.hp?.max ?? 0, t: csData.hp?.temp ?? 0},
			spd: this._mapSpeed(csData),
			sns: this._mapSenses(csData),
			ct: csData.combatTraditions || [],
			exh: csData.exhaustion ?? 0,
			cw: this._computeWeight(csData),
			cnd: (csData.conditions || []).map(c => typeof c === "string" ? {n: c, s: null} : {n: c.name || c, s: c.source || null}),
			dis: [],
			nt: "",
			ctr: [],
		});

		if (derived) this._applyDerived(char, derived, settings);
		else {
			const initiative = this._mapInitiativeBonus(csData);
			char.sheetBonuses = {initiative, skills: {}, saves: {}, passives: {}};
		}
		return char;
	}

	/**
	 * Take the Character Sheet's totals: AC, max HP, speeds and scores directly; for initiative, saves, skills and
	 * passives, store the difference from the Party Tracker's own maths in `sheetBonuses`.
	 */
	static _applyDerived (char, derived, settings) {
		const isNum = v => typeof v === "number" && Number.isFinite(v);
		for (const a of ABILITIES) if (isNum(derived.abilities?.[a])) char.abilities[a] = Math.max(1, Math.min(30, derived.abilities[a]));
		if (isNum(derived.ac)) char.ac = derived.ac;
		// Keep the file's actual current HP for comparison, even above a recalculated maximum.
		if (isNum(derived.hpMax) && derived.hpMax > 0) char.hp.max = derived.hpMax;
		for (const [t, v] of Object.entries(derived.speed || {})) if (t in char.speed && isNum(v)) char.speed[t] = v;

		const sb = {initiative: 0, skills: {}, saves: {}, passives: {}};
		if (isNum(derived.initiative)) sb.initiative = derived.initiative - getAbilityMod(char, "dex");
		for (const a of ABILITIES) {
			if (!isNum(derived.saves?.[a])) continue;
			const d = derived.saves[a] - getSaveBonus(char, a);
			if (d) sb.saves[a] = d;
		}
		for (const [k, total] of Object.entries(derived.skills || {})) {
			if (!isNum(total)) continue;
			const d = total - getSkillBonus(char, settings, k);
			if (d) sb.skills[k] = d;
			const passive = derived.passives?.[k];
			if (isNum(passive) && passive - 10 - total) sb.passives[k] = passive - 10 - total;
		}
		char.sheetBonuses = sb;
	}

	/** Refresh only the sheet's calculated fields, leaving later edits (including individual speeds) intact. */
	static mergeCalculation (current, from, to) {
		const next = {...current, importStatus: to.importStatus, estimateHash: to.estimateHash, sheetBonuses: to.sheetBonuses};
		if (current.ac === from.ac) next.ac = to.ac;
		if (current.hp.max === from.hp.max && to.hp.max >= current.hp.current) next.hp = {...current.hp, max: to.hp.max};
		for (const field of ["abilities", "speed"]) {
			next[field] = {...current[field]};
			for (const key of Object.keys(to[field])) {
				if (current[field][key] === from[field][key]) next[field][key] = to[field][key];
			}
		}
		return next;
	}

	/**
	 * Find the party member a freshly imported character replaces. The Character Sheet id is the identity:
	 * a match on it is certain. Without one (an old save, or a sheet without an id), fall back to a
	 * case-insensitive name match, which callers should confirm with the user.
	 * @param {Array<object>} existing Deserialized party characters.
	 * @param {object} incoming Output of `mapCharacterSheetData`.
	 * @returns {{index: number, matchedBy: "characterSheetId"|"name"}|null}
	 */
	static findReimportMatch (existing, incoming) {
		const list = existing || [];
		const csid = incoming?.characterSheetId;
		if (csid) {
			const ix = list.findIndex(c => c?.characterSheetId === csid);
			if (~ix) return {index: ix, matchedBy: "characterSheetId"};
		}
		const name = (incoming?.name || "").toLowerCase();
		if (!name) return null;
		const ix = list.findIndex(c => (c?.name || "").toLowerCase() === name && (!csid || !c?.characterSheetId));
		return ~ix ? {index: ix, matchedBy: "name"} : null;
	}

	/**
	 * Re-import: the sheet supplies the build (including max HP). Current combat stays at the table unless
	 * explicitly replaced. Both choices retain the Party Tracker's own fields —
	 * its id (the roster id), counters, notes, the DM's flat `bonuses`, manual overrides, journey actions, diseases,
	 * player name and death saves (none of which a Character Sheet export carries). `sheetBonuses` always comes
	 * from the new sheet.
	 *
	 * Migration: before `sheetBonuses` existed, the sheet's initiative modifier was imported into
	 * `bonuses.initiative` and replaced on each re-import. A character imported that way (no `sheetBonuses`) whose
	 * new sheet carries an initiative bonus drops that old value, since the sheet's now lives in `sheetBonuses`.
	 * @param {object} existingData Deserialized character being replaced.
	 * @param {object} incomingData Output of `mapCharacterSheetData`.
	 * @param {{replaceCombat?: boolean, reduceHp?: boolean}} [opts]
	 * @returns {object|null} Null if lowering current HP to the new maximum still needs approval.
	 */
	static mergeReimport (existingData, incomingData, {replaceCombat = false, reduceHp = false} = {}) {
		const combat = replaceCombat ? incomingData : existingData;
		const hp = {...combat.hp, max: incomingData.hp.max};
		if (hp.current > hp.max) {
			if (!reduceHp) return null;
			hp.current = hp.max;
		}
		return {
			...incomingData,
			id: existingData.id,
			isPresent: existingData.isPresent !== false,
			hp,
			conditions: combat.conditions,
			exhaustionLevel: combat.exhaustionLevel,
			counters: existingData.counters || [],
			notes: existingData.notes || "",
			bonuses: this._mergeReimportBonuses(existingData, incomingData),
			overrides: existingData.overrides || incomingData.overrides,
			journeyActions: existingData.journeyActions ?? incomingData.journeyActions,
			powerfulBuild: existingData.powerfulBuild,
			diseases: existingData.diseases || [],
			characterSheetId: incomingData.characterSheetId || existingData.characterSheetId || null,
			player: existingData.player || incomingData.player || "",
			deathSaves: existingData.deathSaves || incomingData.deathSaves,
		};
	}

	static _mergeReimportBonuses (existingData, incomingData) {
		const out = existingData.bonuses || {skills: {}, saves: {}, passives: {}};
		if (!existingData.characterSheetId || existingData.sheetBonuses || !incomingData.sheetBonuses?.initiative || out.initiative == null) return out;
		const {initiative: _, ...rest} = out;
		return rest;
	}

	/**
	 * Validate that an object looks like a Character Sheet export.
	 * @param {object} data
	 * @returns {{valid: boolean, reason?: string}}
	 */
	static validate (data) {
		if (!data || typeof data !== "object") return {valid: false, reason: "Not an object"};
		if (!data.abilities) return {valid: false, reason: "Missing 'abilities' — not a character sheet export"};
		if (!data.classes && !Array.isArray(data.classes)) return {valid: false, reason: "Missing 'classes' array"};
		return {valid: true};
	}

	/* -------------------------------------------- */
	//  Mapping helpers
	/* -------------------------------------------- */

	static _computeAbilities (csData) {
		const out = {};
		for (const ability of ABILITIES) {
			const base = csData.abilities?.[ability] || 10;
			const racial = csData.abilityBonuses?.[ability] || 0;
			const feature = csData.customModifiers?.abilityScores?.[ability] || 0;
			const direct = csData.directAbilityBonuses?.[ability] || 0;
			let computed = base + racial + feature + direct;

			const itemBonus = csData.itemAbilityOverrides?.bonus?.[ability] || 0;
			computed += itemBonus;

			const itemStatic = csData.itemAbilityOverrides?.static?.[ability];
			if (itemStatic && itemStatic > computed) computed = itemStatic;

			const customStatic = csData.customModifiers?.abilityScoreStatic?.[ability];
			if (customStatic && customStatic > computed) computed = customStatic;

			out[ability] = Math.max(1, Math.min(30, computed));
		}
		return out;
	}

	static _mapClasses (csData) {
		if (!Array.isArray(csData.classes) || !csData.classes.length) return [{name: "", level: 1, source: null}];
		return csData.classes.map(c => ({
			name: c.name || "",
			level: c.level || 1,
			source: c.source || null,
		}));
	}

	/**
	 * Static estimate only (no `derived`): the sheet's stored custom initiative modifier (`customModifiers.initiative`: named modifiers such as Alert or
	 * an item, plus the manual adjustment). Bonuses the sheet only derives when it shows initiative (Jack of All
	 * Trades, class features, item materials, active states) are not in the export, so they are not imported.
	 * @returns {number} A whole number; 0 when the export has none.
	 */
	static _mapInitiativeBonus (csData) {
		const v = Number(csData.customModifiers?.initiative);
		return Number.isFinite(v) ? Math.max(-99, Math.min(99, Math.round(v))) : 0;
	}

	static _mapRace (csData) {
		if (typeof csData.race === "string") return csData.race;
		if (csData.race?.name) {
			const sub = csData.subrace?.name;
			return sub ? `${csData.race.name} (${sub})` : csData.race.name;
		}
		return "";
	}

	static _mapSaveProficiencies (csData) {
		const out = {str: false, dex: false, con: false, int: false, wis: false, cha: false};
		if (Array.isArray(csData.saveProficiencies)) {
			for (const s of csData.saveProficiencies) out[s] = true;
		} else if (csData.saveProficiencies && typeof csData.saveProficiencies === "object") {
			Object.assign(out, csData.saveProficiencies);
		}
		return out;
	}

	/** Skill proficiency levels under Party Tracker keys. Sheet-only skills (custom lore skills) are dropped. */
	static _mapSkillProficiencies (csData) {
		if (!csData.skillProficiencies || typeof csData.skillProficiencies !== "object") return {};
		const out = {};
		for (const [k, v] of Object.entries(csData.skillProficiencies)) {
			const key = SKILL_KEY_FROM_SHEET[String(k).toLowerCase().replace(/\s+/g, "")];
			if (key) out[key] = Math.max(out[key] || 0, Number(v) || 0);
		}
		return out;
	}

	static _mapToolProficiencies (csData) {
		if (Array.isArray(csData.toolProficiencies)) return [...csData.toolProficiencies];
		if (typeof csData.toolProficiencies === "string") return csData.toolProficiencies.split(",").map(s => s.trim()).filter(Boolean);
		return [];
	}

	static _mapLanguages (csData) {
		if (Array.isArray(csData.languages)) return [...csData.languages];
		return [];
	}

	/**
	 * Static AC estimate from the export's stored inputs, following the Character Sheet's `getAc`: worn armor plus
	 * Dex (full for light, capped for medium, none for heavy); unarmored, the best of 10 + Dex, AC formulas and
	 * Barbarian/Monk Unarmored Defense; then shield, item bonus, custom modifier and listed bonuses. Active states
	 * (Mage Armor, Shield …) and conditional item effects are not in the export, so they are missed. Only used when
	 * the Character Sheet itself can't load the export.
	 */
	static _computeAc (csData) {
		if (typeof csData.ac === "number") return csData.ac;
		const acData = csData.ac && typeof csData.ac === "object" ? csData.ac : {};
		const abilities = this._computeAbilities(csData);
		const mod = a => Math.floor(((abilities[a] ?? 10) - 10) / 2);
		const dex = mod("dex");
		const armor = acData.armor && typeof acData.armor === "object" ? acData.armor : null;
		const classNames = (csData.classes || []).map(c => String(c?.name || "").toLowerCase());

		let bestFormula = null;
		for (const f of Array.isArray(csData.acFormulas) ? csData.acFormulas : []) {
			if (!f || f.conditional || (f.requireUnarmored && armor)) continue;
			const v = (f.base || 10) + (f.addDex && !f.noDex ? dex : 0) + (f.secondAbility ? mod(f.secondAbility) : 0);
			if (!bestFormula || v > bestFormula.ac) bestFormula = {formula: f, ac: v};
		}

		let ac;
		const isMonkUnarmored = !armor && classNames.includes("monk");
		if (armor) {
			ac = Number(armor.ac) || 10;
			if (armor.type === "light") ac += dex;
			else if (armor.type === "medium") ac += Math.min(armor.dexterityMax ?? 2, dex);
			if (bestFormula && bestFormula.ac > ac) ac = bestFormula.ac;
		} else {
			const unarmored = [10 + dex, bestFormula?.ac || 0];
			if (classNames.includes("barbarian")) unarmored.push(10 + dex + mod("con"));
			if (isMonkUnarmored && !acData.shield) unarmored.push(10 + dex + mod("wis"));
			ac = Math.max(...unarmored);
		}

		const shield = acData.shield;
		const formulaForbidsShield = bestFormula?.formula?.formulaType === "unarmoredDefense" && bestFormula.ac > 10 + dex;
		if (shield && !isMonkUnarmored && !formulaForbidsShield) {
			ac += typeof shield === "object" ? (Number(shield.ac ?? 2) || 0) + (Number(shield.bonus) || 0) : 2;
		}

		ac += Number(acData.itemBonus) || 0;
		ac += Number(csData.customModifiers?.ac) || 0;
		for (const b of Array.isArray(acData.bonuses) ? acData.bonuses : []) ac += Number(b?.value) || 0;
		return ac;
	}

	static _mapSpeed (csData) {
		if (!csData.speed || typeof csData.speed !== "object") return {walk: 30, fly: 0, swim: 0, climb: 0, burrow: 0};
		return {
			walk: csData.speed.walk ?? 30,
			fly: csData.speed.fly ?? 0,
			swim: csData.speed.swim ?? 0,
			climb: csData.speed.climb ?? 0,
			burrow: csData.speed.burrow ?? 0,
		};
	}

	static _mapSenses (csData) {
		if (!csData.senses || typeof csData.senses !== "object") return {darkvision: 0, blindsight: 0, tremorsense: 0, truesight: 0};
		return {
			darkvision: csData.senses.darkvision ?? 0,
			blindsight: csData.senses.blindsight ?? 0,
			tremorsense: csData.senses.tremorsense ?? 0,
			truesight: csData.senses.truesight ?? 0,
		};
	}

	static _computeWeight (csData) {
		if (typeof csData.currentWeight === "number") return csData.currentWeight;
		if (!Array.isArray(csData.inventory)) return 0;
		let total = 0;
		for (const item of csData.inventory) {
			total += (item.weight || 0) * (item.quantity || 1);
		}
		return Math.round(total * 100) / 100;
	}
}
