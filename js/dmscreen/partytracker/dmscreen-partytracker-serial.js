import {PartyTrackerEngine} from "../../partytracker/partytracker-engine.js";

export class PartyTrackerCharacterSerializer {
	static serialize (char) {
		return {
			id: char.id,
			n: char.name,
			pr: char.isPresent !== false,
			r: char.race,
			cl: char.classes?.map(c => ({n: c.name, l: c.level, s: c.source})),
			ab: char.abilities,
			sv: char.saveProficiencies,
			sp: char.skillProficiencies,
			tp: char.toolProficiencies,
			lng: char.languages,
			ac: char.ac,
			spd: char.speed,
			sns: char.senses,
			ct: char.combatTraditions,
			exh: char.exhaustionLevel,
			cw: char.currentWeight,
			pb: char.powerfulBuild,
			ov: char.overrides,
			bon: char.bonuses,
			sb: char.sheetBonuses || undefined,
			ist: char.importStatus,
			ish: char.importStatus === "estimated" ? char.estimateHash : undefined,
			ja: char.journeyActions,
			nt: char.notes,
			hp: char.hp ? {c: char.hp.current, m: char.hp.max, t: char.hp.temp} : undefined,
			cnd: char.conditions?.map(c => ({n: c.name, s: c.source})),
			dis: char.diseases?.map(d => ({n: d.name, s: d.source})),
			ctr: char.counters,
			csid: char.characterSheetId || undefined,
			pl: char.player || undefined,
			ds: char.deathSaves?.success || char.deathSaves?.fail ? {s: char.deathSaves.success || 0, f: char.deathSaves.fail || 0} : undefined,
		};
	}

	static deserialize (raw) {
		return {
			id: raw.id || CryptUtil.uid(),
			name: raw.n || "",
			isPresent: raw.pr !== false,
			race: raw.r || "",
			classes: raw.cl?.map(c => ({name: c.n || "", level: c.l || 1, source: c.s || null})) || [{name: "", level: 1, source: null}],
			abilities: {
				str: 10,
				dex: 10,
				con: 10,
				int: 10,
				wis: 10,
				cha: 10,
				...(raw.ab || {}),
			},
			saveProficiencies: {
				str: false,
				dex: false,
				con: false,
				int: false,
				wis: false,
				cha: false,
				...(raw.sv || {}),
			},
			skillProficiencies: {
				...PartyTrackerCharacterSerializer._getDefaultSkillProficiencies(),
				...(raw.sp || {}),
			},
			toolProficiencies: raw.tp || [],
			languages: raw.lng || [],
			ac: raw.ac ?? 10,
			speed: {walk: 30, fly: 0, swim: 0, climb: 0, burrow: 0, ...(raw.spd || {})},
			senses: {darkvision: 0, blindsight: 0, tremorsense: 0, truesight: 0, ...(raw.sns || {})},
			combatTraditions: raw.ct || [],
			exhaustionLevel: raw.exh ?? 0,
			currentWeight: raw.cw ?? 0,
			powerfulBuild: !!raw.pb,
			journeyActions: raw.ja ?? 1,
			overrides: {
				proficiencyBonus: null,
				skillBonuses: {},
				saveBonuses: {},
				carryCapacity: null,
				combatMethodDc: null,
				...(raw.ov || {}),
			},
			bonuses: {
				skills: {},
				saves: {},
				passives: {},
				...(raw.bon || {}),
			},
			/**
			 * What the imported Character Sheet adds beyond the Party Tracker's own maths (feats, items, class
			 * features …), so totals match the sheet: `{initiative, skills, saves, passives}`. Replaced on every
			 * re-import; the DM's `bonuses` are separate. `null` for a character never imported this way.
			 */
			sheetBonuses: PartyTrackerCharacterSerializer._deserializeSheetBonuses(raw.sb),
			// Older imports used sheetBonuses for both paths, so it cannot prove calculation.
			importStatus: ["calculated", "estimated"].includes(raw.ist) ? raw.ist : "unknown",
			estimateHash: raw.ist === "estimated" && typeof raw.ish === "string" && /^[a-f0-9]{32}$/.test(raw.ish) ? raw.ish : null,
			hp: {current: raw.hp?.c ?? 0, max: raw.hp?.m ?? 0, temp: raw.hp?.t ?? 0},
			notes: raw.nt || "",
			conditions: (raw.cnd || []).map(c => typeof c === "string" ? {name: c, source: null} : {name: c.n || c.name || "", source: c.s || c.source || null}),
			diseases: (raw.dis || []).map(d => typeof d === "string" ? {name: d, source: null} : {name: d.n || d.name || "", source: d.s || d.source || null}),
			counters: raw.ctr?.map(c => ({name: c.name || "", current: c.current ?? 0, max: c.max ?? 0})) || [],
			/** Id of the Character Sheet this character was imported from (re-import matches on it); null if none. */
			characterSheetId: typeof raw.csid === "string" && raw.csid ? raw.csid : null,
			/** Who plays this character (free text, shown under the name); "" if unset. */
			player: typeof raw.pl === "string" ? raw.pl : "",
			/** Death saves while at 0 HP, each 0–3. */
			deathSaves: {success: PartyTrackerCharacterSerializer._clampSave(raw.ds?.s), fail: PartyTrackerCharacterSerializer._clampSave(raw.ds?.f)},
		};
	}

	static _deserializeSheetBonuses (sb) {
		if (!sb || typeof sb !== "object") return null;
		const num = v => {
			const n = Number(v);
			return Number.isFinite(n) ? Math.round(n) : 0;
		};
		const bag = obj => Object.fromEntries(Object.entries(obj && typeof obj === "object" ? obj : {}).map(([k, v]) => [k, num(v)]).filter(([, v]) => v));
		return {initiative: num(sb.initiative), skills: bag(sb.skills), saves: bag(sb.saves), passives: bag(sb.passives)};
	}

	static _clampSave (v) {
		return Math.max(0, Math.min(3, Math.round(Number(v) || 0)));
	}

	static getDefaultCharacter () {
		return this.deserialize({});
	}

	static _getDefaultSkillProficiencies () {
		const out = {};
		for (const skill of PartyTrackerCharacterSerializer.STANDARD_SKILLS) out[skill] = 0;
		for (const skill of PartyTrackerCharacterSerializer.TGTT_SKILLS) out[skill] = 0;
		return out;
	}

	// Skill lists and the skill → ability map live in the pure engine; aliased here for existing callers.
	// They are frozen — copy before mutating (`[...STANDARD_SKILLS]`).
	static STANDARD_SKILLS = PartyTrackerEngine.STANDARD_SKILLS;

	static TGTT_SKILLS = PartyTrackerEngine.TGTT_SKILLS;

	static SKILL_TO_ABILITY = PartyTrackerEngine.SKILL_TO_ABILITY;

	static SKILL_DISPLAY_NAMES = {
		athletics: "Athletics",
		acrobatics: "Acrobatics",
		sleightOfHand: "Sleight of Hand",
		stealth: "Stealth",
		arcana: "Arcana",
		history: "History",
		investigation: "Investigation",
		nature: "Nature",
		religion: "Religion",
		animalHandling: "Animal Handling",
		insight: "Insight",
		medicine: "Medicine",
		perception: "Perception",
		survival: "Survival",
		deception: "Deception",
		intimidation: "Intimidation",
		performance: "Performance",
		persuasion: "Persuasion",
		// TGTT
		cooking: "Cooking",
		culture: "Culture",
		endurance: "Endurance",
		engineering: "Engineering",
		harvesting: "Harvesting",
		linguistics: "Linguistics",
		might: "Might",
	};

	static ABILITY_DISPLAY = {
		str: "STR", dex: "DEX", con: "CON", int: "INT", wis: "WIS", cha: "CHA",
	};

	static COMBAT_TRADITIONS = {
		AM: "Adamant Mountain",
		AK: "Arcane Knight",
		BU: "Beast Unity",
		BZ: "Biting Zephyr",
		CJ: "Comedic Jabs",
		EB: "Eldritch Blackguard",
		GH: "Gallant Heart",
		MG: "Mirror's Glint",
		MS: "Mist and Shade",
		RC: "Rapid Current",
		RE: "Razor's Edge",
		SK: "Sanguine Knot",
		SS: "Spirited Steed",
		TI: "Tempered Iron",
		TC: "Tooth and Claw",
		UW: "Unending Wheel",
		UH: "Unerring Hawk",
	};

	static serializeSettings (settings) {
		return {
			et: settings.enableTgtt,
			tcw: settings.thelemar_carryWeight,
			tj: settings.thelemar_jumping,
			tlb: settings.thelemar_linguisticsBonus,
			tcr: settings.thelemar_criticalRolls,
			exr: settings.exhaustionRules,
		};
	}

	static deserializeSettings (raw) {
		return {
			enableTgtt: raw?.et ?? false,
			thelemar_carryWeight: raw?.tcw ?? true,
			thelemar_jumping: raw?.tj ?? true,
			thelemar_linguisticsBonus: raw?.tlb ?? true,
			thelemar_criticalRolls: raw?.tcr ?? true,
			exhaustionRules: raw?.exr ?? "thelemar",
		};
	}
}
