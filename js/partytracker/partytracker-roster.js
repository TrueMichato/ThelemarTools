/* ==============================================================================================
 * Party roster — the shared `partyRoster.v1` contract (FINAL, plan §2).
 *
 * The Party Tracker page is the only writer (through PartyTrackerStore). Everyone else — the Journey
 * Tracker, the DM Screen initiative import, the Encounter Workspace — reads it with `get()` and
 * `subscribe(fn)`. This file has no dependency on any page: only the pure engine.
 *
 * Transport
 *   Raw localStorage key "partyRoster.v1", JSON (NOT StorageUtil — reads stay synchronous and the
 *   `storage` event works). Live updates on BroadcastChannel("party-roster") as
 *   {type: "roster", envelope}; the window `storage` event on that key is the fallback.
 *
 * Envelope
 *   {v: 1, updatedAt (epoch ms), settings: {enableTgtt, exhaustionRules: "thelemar"|"2024"|"standard"},
 *    characters: [RosterCharacter]}
 *
 * RosterCharacter (every field always present)
 *   id, name, classes[{name, source, level}], abilities, skillProficiencies (0/1/2), toolProficiencies,
 *   journeyActions, abilityMods, profBonus, skillBonuses (final), passives (10 + bonus, same keys),
 *   hp{current, max, temp}, conditions[{name, source}], exhaustion,
 *   speed{walk, fly, swim, climb, burrow} (effective), currentWeight, carryCapacity,
 *   ac, initiativeBonus, characterSheetId (string|null), importStatus (calculated|estimated|unknown).
 *
 * Skill keys: the 18 core camelCase keys always; the 7 TGTT keys only while settings.enableTgtt.
 *
 * initiativeBonus = the engine's `getInitiativeBonus`: Dex modifier + `sheetBonuses.initiative` (the imported
 * Character Sheet's extra) + `bonuses.initiative` (the drawer's "Initiative bonus", 0 when unset). The table,
 * the drawer and the glance band show the same number.
 *
 * Compatibility: adding fields keeps v: 1; renaming or removing a field bumps the version. Readers
 * ignore unknown fields.
 * ============================================================================================== */

import {PartyTrackerEngine as E} from "./partytracker-engine.js";

export const ROSTER_KEY = "partyRoster.v1";
export const ROSTER_CHANNEL = "party-roster";
export const ROSTER_VERSION = 1;

/** Missing attendance on older characters means present. Only an explicit absence excludes a member. */
export const isPartyMemberPresent = character => character?.isPresent !== false;
export const getPresentPartyMembers = characters => (characters || []).filter(isPartyMemberPresent);

const isObj = v => v != null && typeof v === "object" && !Array.isArray(v);
const num = (v, dflt = 0) => {
	if (v == null || v === "" || typeof v === "boolean") return dflt;
	const n = Number(v);
	return Number.isFinite(n) ? n : dflt;
};

/** A raw roster value (JSON text or object) → the envelope, or null when missing, invalid or not v1. */
export function parseEnvelope (raw) {
	let env = raw;
	if (typeof raw === "string") {
		try { env = JSON.parse(raw); } catch { return null; }
	}
	if (!isObj(env) || env.v !== ROSTER_VERSION || !Array.isArray(env.characters)) return null;
	return env;
}

/** Party Tracker settings → the envelope's `settings`. */
export function toRosterSettings (settings) {
	return {
		enableTgtt: !!settings?.enableTgtt,
		exhaustionRules: E.normalizeExhaustionRules(settings?.exhaustionRules),
	};
}

const _profLevel = v => {
	if (v === true) return 1;
	const n = Math.round(num(v, 0));
	return n >= 2 ? 2 : n >= 1 ? 1 : 0;
};

/**
 * Project one Party Tracker character (the deserialized shape) onto the roster contract. Every derived
 * value comes from PartyTrackerEngine, so the roster always agrees with the table.
 * @param {object} char Deserialized Party Tracker character (`PartyTrackerCharacterSerializer.deserialize`).
 * @param {object} settings Deserialized Party Tracker settings.
 */
export function toRosterCharacter (char, settings) {
	const skillKeys = E.getSkillKeys(settings);

	const abilities = {};
	const abilityMods = {};
	for (const ab of E.ABILITIES) {
		abilities[ab] = num(char?.abilities?.[ab], 10);
		abilityMods[ab] = E.getAbilityMod(char, ab);
	}

	const skillProficiencies = {};
	const skillBonuses = {};
	const passives = {};
	for (const sk of skillKeys) {
		skillProficiencies[sk] = _profLevel(char?.skillProficiencies?.[sk]);
		skillBonuses[sk] = E.getSkillBonus(char, settings, sk);
		passives[sk] = E.getPassiveScore(char, settings, sk);
	}

	const speed = E.getEffectiveSpeeds(char, settings);

	return {
		id: `${char?.id ?? ""}`,
		name: `${char?.name ?? ""}`,
		isPresent: isPartyMemberPresent(char),
		classes: (Array.isArray(char?.classes) ? char.classes : [])
			.filter(isObj)
			.map(c => ({name: `${c.name ?? ""}`, source: c.source || null, level: num(c.level, 1)})),
		abilities,
		skillProficiencies,
		toolProficiencies: (Array.isArray(char?.toolProficiencies) ? char.toolProficiencies : []).filter(t => typeof t === "string"),
		journeyActions: num(char?.journeyActions, 1),

		abilityMods,
		profBonus: E.getProficiencyBonus(char),
		skillBonuses,
		passives,

		hp: {current: num(char?.hp?.current, 0), max: num(char?.hp?.max, 0), temp: num(char?.hp?.temp, 0)},
		conditions: (Array.isArray(char?.conditions) ? char.conditions : [])
			.map(c => (typeof c === "string" ? {name: c, source: null} : {name: `${c?.name ?? ""}`, source: c?.source || null}))
			.filter(c => c.name),
		exhaustion: num(char?.exhaustionLevel, 0),

		speed: {walk: speed.walk, fly: speed.fly, swim: speed.swim, climb: speed.climb, burrow: speed.burrow},
		currentWeight: num(char?.currentWeight, 0),
		carryCapacity: E.getCarryCapacity(char, settings),

		ac: num(char?.ac, 10),
		initiativeBonus: E.getInitiativeBonus(char),
		characterSheetId: typeof char?.characterSheetId === "string" && char.characterSheetId ? char.characterSheetId : null,
		importStatus: char?.importStatus ?? "unknown",
	};
}

/** Characters + settings → a full v1 envelope. */
export function buildEnvelope (characters, settings, {now = Date.now()} = {}) {
	return {
		v: ROSTER_VERSION,
		updatedAt: now,
		settings: toRosterSettings(settings),
		characters: (characters || []).map(c => toRosterCharacter(c, settings)),
	};
}

/**
 * A roster store bound to a storage, a BroadcastChannel constructor and a window. Every dependency is
 * resolved at call time, so the default instance works once a page (or a test) has set the globals.
 *
 * @param {object} [opts]
 * @param {Storage} [opts.localStorage] Defaults to globalThis.localStorage.
 * @param {typeof BroadcastChannel|null} [opts.BroadcastChannel] Defaults to globalThis.BroadcastChannel; null disables it.
 * @param {Window} [opts.win] Target of the `storage` event; defaults to globalThis.
 */
export function createPartyRosterStore (opts = {}) {
	const getLs = () => ("localStorage" in opts ? opts.localStorage : globalThis.localStorage);
	const getBC = () => ("BroadcastChannel" in opts ? opts.BroadcastChannel : globalThis.BroadcastChannel);
	const getWin = () => ("win" in opts ? opts.win : globalThis);

	let writerChannel = null;
	const postEnvelope = (envelope) => {
		const BC = getBC();
		if (typeof BC !== "function") return false;
		try {
			writerChannel ||= new BC(ROSTER_CHANNEL);
			writerChannel.postMessage({type: "roster", envelope});
			return true;
		} catch {
			writerChannel = null;
			return false;
		}
	};

	const store = {
		ROSTER_KEY,
		ROSTER_CHANNEL,
		ROSTER_VERSION,
		parseEnvelope,
		toRosterSettings,
		toRosterCharacter,
		buildEnvelope,

		/** The current envelope, or null when the key is missing, invalid or not v1. */
		get () {
			try { return parseEnvelope(getLs()?.getItem(ROSTER_KEY)); } catch { return null; }
		},

		/**
		 * Call `fn(envelope|null)` whenever another tab (or another module in this tab, via
		 * BroadcastChannel) changes the roster. Does not fire on subscribe.
		 * @returns {() => void} Unsubscribe.
		 */
		subscribe (fn) {
			const offs = [];
			const BC = getBC();
			if (typeof BC === "function") {
				try {
					const bc = new BC(ROSTER_CHANNEL);
					bc.onmessage = (ev) => { if (ev?.data?.type === "roster") fn(parseEnvelope(ev.data.envelope)); };
					offs.push(() => bc.close());
				} catch { /* no channel: the storage event still works */ }
			}
			const win = getWin();
			if (win?.addEventListener) {
				/* `storage` fires in other tabs on every write, so it also covers clears (key removed). */
				const onStorage = (ev) => { if (ev?.key === ROSTER_KEY || ev?.key === null) fn(store.get()); };
				win.addEventListener("storage", onStorage);
				offs.push(() => win.removeEventListener("storage", onStorage));
			}
			let done = false;
			return () => {
				if (done) return;
				done = true;
				offs.forEach(f => f());
			};
		},

		/* ---------- writer side (PartyTrackerStore only) ---------- */

		/** Unlike get(), a blocked read must not look like a successful clear. */
		readForWrite () {
			const raw = getLs().getItem(ROSTER_KEY);
			return {envelope: parseEnvelope(raw), isMissing: raw == null};
		},

		/** Write a ready-made envelope and broadcast it. Returns the envelope, or null if it could not be stored. */
		publishEnvelope (envelope) {
			const env = parseEnvelope(envelope);
			if (!env) throw new Error("Not a v1 roster envelope");
			try {
				const ls = getLs();
				const raw = JSON.stringify(env);
				ls.setItem(ROSTER_KEY, raw);
				if (ls.getItem(ROSTER_KEY) !== raw) return null;
			} catch {
				return null;
			}
			postEnvelope(env);
			return env;
		},

		/** Project, write and broadcast the roster. Returns the published envelope (or null on a storage failure). */
		publish (characters, settings, {now} = {}) {
			return store.publishEnvelope(buildEnvelope(characters, settings, now == null ? {} : {now}));
		},

		/** Broadcast `envelope: null` only after removal succeeds. */
		clear () {
			try {
				const ls = getLs();
				ls.removeItem(ROSTER_KEY);
				if (ls.getItem(ROSTER_KEY) !== null) return false;
			} catch {
				return false;
			}
			postEnvelope(null);
			return true;
		},

		/** Close the writer's channel (tests / page teardown). */
		close () {
			try { writerChannel?.close(); } catch { /* ignore */ }
			writerChannel = null;
		},
	};
	return store;
}

/** The shared instance, bound to the page's globals. */
export const PartyRosterStore = createPartyRosterStore();

globalThis.PartyRosterStore = PartyRosterStore;

export default PartyRosterStore;
