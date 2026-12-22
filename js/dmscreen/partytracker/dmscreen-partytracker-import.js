import {PartyTrackerCharacterSerializer} from "./dmscreen-partytracker-serial.js";

export class PartyTrackerImporter {
	/**
	 * Map a Character Sheet export JSON to Party Tracker character data.
	 * @param {object} csData — raw Character Sheet `toJson()` output
	 * @returns {object} — deserialized Party Tracker character data
	 */
	static mapCharacterSheetData (csData) {
		if (!csData || typeof csData !== "object") throw new Error("Invalid character sheet data");

		const abilities = this._computeAbilities(csData);
		const classes = this._mapClasses(csData);
		const name = csData.name || "";
		const initiative = this._mapInitiativeBonus(csData);

		if (!name && !classes.some(c => c.name)) throw new Error("Character has no name or class");

		return PartyTrackerCharacterSerializer.deserialize({
			csid: typeof csData.id === "string" && csData.id ? csData.id : undefined,
			n: name,
			r: this._mapRace(csData),
			cl: classes.map(c => ({n: c.name, l: c.level, s: c.source})),
			ab: abilities,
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
			bon: initiative ? {initiative} : undefined,
		});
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
	 * Re-import: the sheet's data replaces the old member's, but the Party Tracker's own fields survive —
	 * its id (the roster id), counters, notes, flat bonuses, manual overrides, journey actions, diseases, player
	 * name and death saves (none of which a Character Sheet export carries). The one exception is the initiative
	 * bonus: when the sheet carries one, it replaces the old value; otherwise the old value survives.
	 * @param {object} existingData Deserialized character being replaced.
	 * @param {object} incomingData Output of `mapCharacterSheetData`.
	 * @returns {object} The merged character.
	 */
	static mergeReimport (existingData, incomingData) {
		return {
			...incomingData,
			id: existingData.id,
			counters: existingData.counters || [],
			notes: existingData.notes || "",
			bonuses: this._mergeReimportBonuses(existingData.bonuses, incomingData.bonuses),
			overrides: existingData.overrides || incomingData.overrides,
			journeyActions: existingData.journeyActions ?? incomingData.journeyActions,
			diseases: existingData.diseases || [],
			characterSheetId: incomingData.characterSheetId || existingData.characterSheetId || null,
			player: existingData.player || incomingData.player || "",
			deathSaves: existingData.deathSaves || incomingData.deathSaves,
		};
	}

	static _mergeReimportBonuses (existing, incoming) {
		const out = existing || {skills: {}, saves: {}, passives: {}};
		return incoming?.initiative ? {...out, initiative: incoming.initiative} : out;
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
		for (const ability of ["str", "dex", "con", "int", "wis", "cha"]) {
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
	 * The sheet's stored custom initiative modifier (`customModifiers.initiative`: named modifiers such as Alert or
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

	static _mapSkillProficiencies (csData) {
		if (!csData.skillProficiencies || typeof csData.skillProficiencies !== "object") return {};
		return {...csData.skillProficiencies};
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

	static _computeAc (csData) {
		if (typeof csData.ac === "number") return csData.ac;
		if (csData.ac && typeof csData.ac === "object") {
			let total = csData.ac.base ?? 10;
			total += csData.ac.itemBonus || 0;
			if (Array.isArray(csData.ac.bonuses)) {
				for (const b of csData.ac.bonuses) total += b.value || 0;
			}
			return total;
		}
		return 10;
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
