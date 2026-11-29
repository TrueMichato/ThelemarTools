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

		if (!name && !classes.some(c => c.name)) throw new Error("Character has no name or class");

		return PartyTrackerCharacterSerializer.deserialize({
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
		});
	}

	/**
	 * Map an ADR 0011 peer profile to Party Tracker character data.
	 *
	 * A peer profile is already a derived, policy-filtered catalog — not a Character
	 * Sheet document — so nothing is recomputed here. Fields the owner withheld are
	 * absent and stay absent: they render as the tracker's neutral defaults rather than
	 * as inferred values.
	 * @param {object} data — the `data` object of a `peer_profile` envelope
	 * @returns {object} — deserialized Party Tracker character data
	 */
	/**
	 * Normalise a projected `{carried, capacity, state}` into the tracker's carry shape.
	 *
	 * `state` is the AUTHORITATIVE encumbrance level. Reconstructing a tier locally from the
	 * two numbers is not possible: PHB keys its tiers off the Strength score, Thelemar off
	 * capacity, and a table can turn tiers off — so a local guess reported genuinely
	 * encumbered characters as Normal. `unknown` means an item weight is missing, making the
	 * load a lower bound.
	 * @param {?object} summary
	 * @returns {?object} `{state, carried, capacity, level}` or `null` when unusable.
	 */
	static mapCarrySummary (summary) {
		if (!summary || typeof summary !== "object") return null;
		const carried = Number(summary.carried);
		const capacity = Number(summary.capacity);
		if (!Number.isFinite(carried) || !Number.isFinite(capacity)) return null;
		const state = typeof summary.state === "string" ? summary.state : null;
		// `isIndeterminate` is authoritative and independent; `state === "unknown"` is only the
		// below-capacity presentation of it. Reading the status alone missed the case where a
		// known lower-bound load already exceeds capacity — safely `over_capacity`, but still a
		// lower bound — and rendered it as exact.
		const isIndeterminate = summary.isIndeterminate === true || state === "unknown";
		return {
			state: isIndeterminate ? "indeterminate" : "known",
			isIndeterminate,
			carried,
			capacity,
			// A replacement label the owner substituted (e.g. "Hidden") is not an encumbrance
			// level; fall back to `unknown` rather than rendering it as one.
			level: ["normal", "encumbered", "heavily_encumbered", "over_capacity", "unknown"].includes(state) ? state : "unknown",
		};
	}

	static mapPeerProfile (data) {
		if (!data || typeof data !== "object") throw new Error("Invalid peer profile data");
		const abilities = {str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10};
		for (const ability of Object.keys(abilities)) {
			if (Number.isFinite(data.abilities?.[ability])) abilities[ability] = data.abilities[ability];
		}
		const skillProficiencies = {};
		for (const [skill, entry] of Object.entries(data.skills || {})) {
			skillProficiencies[skill] = entry?.rank === "expertise" ? 2 : (entry?.rank === "proficient" ? 1 : 0);
		}
		// The projection keeps the language list private and carries only the owner's derived
		// Linguistics modifier (campaign rules applied), present only when they share skills.
		// Use it verbatim; without it the row must not fabricate 10 + WIS from an empty list.
		const linguisticsModifier = data.skills?.linguistics?.modifier;
		const isLinguisticsShared = Number.isFinite(linguisticsModifier);
		const senses = {darkvision: 0, blindsight: 0, tremorsense: 0, truesight: 0};
		for (const sense of Array.isArray(data.senses) ? data.senses : []) {
			if (sense?.name in senses) senses[sense.name] = Number(sense.range) || 0;
		}
		return PartyTrackerCharacterSerializer.deserialize({
			n: data.identity?.name || "",
			r: data.species?.name || "",
			cl: (Array.isArray(data.classes) ? data.classes : []).map(c => ({n: c.name, l: c.level, s: c.source || null})),
			ab: abilities,
			sv: Object.fromEntries(Object.entries(data.saves || {}).map(([ability, entry]) => [ability, !!entry?.proficient])),
			sp: skillProficiencies,
			tp: [],
			lng: [],
			ac: Number(data.ac?.value) || 0,
			hp: {c: data.hp?.current ?? 0, m: data.hp?.max ?? 0, t: data.hp?.temp ?? 0},
			spd: {
				walk: data.speed?.walk ?? 0,
				fly: data.speed?.fly ?? 0,
				swim: data.speed?.swim ?? 0,
				climb: data.speed?.climb ?? 0,
				burrow: data.speed?.burrow ?? 0,
			},
			sns: senses,
			ct: [],
			exh: Number.isFinite(data.exhaustion) ? data.exhaustion : 0,
			cw: Number(data.carrySummary?.carried) || 0,
			// The projection carries the sheet's authoritative body pair, or omits the field
			// entirely when the owner has not shared it or when the summary is no longer
			// current (an item grant, a transfer, or a campaign rules/brew rotation since
			// their last save). An absent field must NOT be shown as 0/0 or "Normal": the
			// tracker renders "not synced", so a DM can tell an unknown load from a light one.
			csum: this.mapCarrySummary(data.carrySummary) ?? {state: "unavailable"},
			cnd: (data.conditions || []).map(name => ({n: name, s: null})),
			dis: (data.diseases || []).map(name => ({n: name, s: null})),
			nt: "",
			ctr: [],
			...(isLinguisticsShared ? {ov: {skillBonuses: {linguistics: linguisticsModifier}}} : {lgs: false}),
		});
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
