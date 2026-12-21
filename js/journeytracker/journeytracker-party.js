/* ==============================================================================================
 * Journey Tracker — party adapter.
 *
 * Turns the Party Tracker's shared roster into the engine's players, keeps them live, and falls back
 * to a manual party (edited in Setup) when there is no roster. ALL roster-field access lives in this
 * file: the views and the engine only ever see the engine's player shape (JourneyPlayer).
 *
 * Roster contract (Party Tracker, v1):
 *   Transport  raw localStorage key "partyRoster.v1" (JSON, synchronous, not StorageUtil); live
 *              updates on BroadcastChannel("party-roster") as {type:"roster", envelope}, with the
 *              window `storage` event on that key as the fallback.
 *   Envelope   {v:1, updatedAt, settings:{enableTgtt, exhaustionRules}, characters:[…]}
 *
 * Roster fields this adapter reads (and nothing else — unknown fields are ignored; a missing optional
 * field stays absent, it is never read as zero):
 *   envelope   v (must be 1), characters[], settings.enableTgtt
 *   character  id, name                        → id, name, short, initials (required; others skipped)
 *              classes[{name, source, level}]  → classes (level sum also drives the rules' prof bonus)
 *              abilities                       → abilities
 *              profBonus                       → profBonus (crit-forage bonus)
 *              skillProficiencies{key:0|1|2}   → skillProficiencies
 *              skillBonuses{key: total}        → overrides.skillBonuses (the rules read this first)
 *              passives.perception             → passivePerception
 *              toolProficiencies[]             → toolProficiencies (Forage/Cook/… tool bonuses)
 *              journeyActions (1–4)            → journeyActions (default 1)
 *              hp{current,max,temp}, exhaustion, conditions[{name}]
 *                                              → status (read-only, shown at Dawn)
 *   Not read: abilityMods, speed, currentWeight, carryCapacity, settings.exhaustionRules.
 *
 * Skill keys are camelCase (SKILL_TO_ABILITY in the rules). The 7 TGTT keys are kept only while the
 * roster says enableTgtt; any other unknown key is dropped.
 * ============================================================================================== */

import {SKILL_TO_ABILITY} from "./journeytracker-rules.js";

export const ROSTER_KEY = "partyRoster.v1";
export const ROSTER_CHANNEL = "party-roster";
export const MANUAL_KEY = "journeyTracker.v1.manualParty";
export const TGTT_SKILLS = Object.freeze(["might", "harvesting", "endurance", "engineering", "cooking", "culture", "linguistics"]);

const STD_SKILLS = new Set(Object.keys(SKILL_TO_ABILITY));
const ABILS = ["str", "dex", "con", "int", "wis", "cha"];

const isObj = (v) => v != null && typeof v === "object" && !Array.isArray(v);
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const clampInt = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(v)));

/** A raw roster value (JSON string or object) → the envelope, or null when missing, garbage or not v1. */
export function parseEnvelope (raw) {
	let env = raw;
	if (typeof raw === "string") {
		try { env = JSON.parse(raw); } catch { return null; }
	}
	if (!isObj(env) || env.v !== 1 || !Array.isArray(env.characters)) return null;
	return env;
}

export function initialsOf (name) {
	const words = `${name}`.trim().split(/\s+/).filter(Boolean);
	if (!words.length) return "?";
	return (words.length === 1 ? words[0].slice(0, 2) : words[0][0] + words[words.length - 1][0]).toUpperCase();
}
export const shortOf = (name) => `${name}`.trim().split(/\s+/)[0] || `${name}`;

const pickNums = (obj, keys) => {
	if (!isObj(obj)) return undefined;
	const out = {};
	for (const k of keys) if (isNum(obj[k])) out[k] = obj[k];
	return Object.keys(out).length ? out : undefined;
};

/** One roster character → a JourneyPlayer, or null if it has no usable id/name. */
export function mapCharacter (c, {enableTgtt = false} = {}) {
	if (!isObj(c)) return null;
	const id = typeof c.id === "string" || isNum(c.id) ? `${c.id}` : null;
	const name = typeof c.name === "string" ? c.name.trim() : "";
	if (!id || !name) return null;
	const skillOk = (k) => STD_SKILLS.has(k) || (enableTgtt && TGTT_SKILLS.includes(k));
	const skillKeys = (obj) => (isObj(obj) ? Object.keys(obj).filter(skillOk) : []);

	const p = {id, name, short: shortOf(name), initials: initialsOf(name), journeyActions: isNum(c.journeyActions) ? clampInt(c.journeyActions, 1, 4) : 1};
	if (Array.isArray(c.classes)) {
		p.classes = c.classes.filter(isObj).map(cl => ({name: typeof cl.name === "string" ? cl.name : "", ...(cl.source ? {source: cl.source} : {}), level: isNum(cl.level) ? cl.level : 0}));
	}
	const abilities = pickNums(c.abilities, ABILS);
	if (abilities) p.abilities = abilities;
	if (isNum(c.profBonus)) p.profBonus = c.profBonus;
	const profs = pickNums(c.skillProficiencies, skillKeys(c.skillProficiencies));
	if (profs) p.skillProficiencies = profs;
	const bonuses = pickNums(c.skillBonuses, skillKeys(c.skillBonuses));
	if (bonuses) p.overrides = {skillBonuses: bonuses};
	if (isNum(c.passives?.perception)) p.passivePerception = c.passives.perception;
	if (Array.isArray(c.toolProficiencies)) p.toolProficiencies = c.toolProficiencies.filter(t => typeof t === "string");

	const status = {};
	if (isObj(c.hp) && isNum(c.hp.max)) status.hp = {current: isNum(c.hp.current) ? c.hp.current : c.hp.max, max: c.hp.max, ...(isNum(c.hp.temp) ? {temp: c.hp.temp} : {})};
	if (isNum(c.exhaustion)) status.exhaustion = c.exhaustion;
	if (Array.isArray(c.conditions)) status.conditions = c.conditions.map(x => (typeof x === "string" ? x : x?.name)).filter(x => typeof x === "string" && x);
	if (Object.keys(status).length) p.status = status;
	return p;
}

/** Envelope → players (duplicates by id keep the first). */
export function mapRoster (env) {
	const enableTgtt = !!env?.settings?.enableTgtt;
	const seen = new Set();
	return (env?.characters || []).map(c => mapCharacter(c, {enableTgtt})).filter(p => p && !seen.has(p.id) && seen.add(p.id));
}

/** Chips show the short (first) name; where two heroes share one ("Hero 1", "Hero 2"), both show their full name. */
export function distinctShorts (players) {
	const counts = new Map();
	players.forEach(p => counts.set(p.short, (counts.get(p.short) || 0) + 1));
	return players.map(p => (counts.get(p.short) > 1 ? {...p, short: p.name} : p));
}

const mapPlayers = (env, manual) => distinctShorts(env ? mapRoster(env) : (manual || []).map(mapManual));

/** A manual record from Setup ({id, name, level, journeyActions, skillBonuses}) → a JourneyPlayer. */
export function mapManual (rec) {
	const name = `${rec?.name || ""}`.trim() || "Hero";
	const level = isNum(rec?.level) ? clampInt(rec.level, 1, 20) : 1;
	const p = {
		id: `${rec.id}`,
		name,
		short: shortOf(name),
		initials: initialsOf(name),
		journeyActions: isNum(rec?.journeyActions) ? clampInt(rec.journeyActions, 1, 4) : 1,
		classes: [{name: "", level}],
		profBonus: Math.floor((level - 1) / 4) + 2,
	};
	const sb = pickNums(rec?.skillBonuses, Object.keys(rec?.skillBonuses || {}).filter(k => STD_SKILLS.has(k)));
	if (sb) p.overrides = {skillBonuses: sb};
	p.passivePerception = 10 + (sb?.perception ?? 0);
	return p;
}

export const defaultManualParty = () => [1, 2, 3, 4].map(n => ({id: `m${n}`, name: `Hero ${n}`, level: 1, journeyActions: 1, skillBonuses: {}}));

/** What changed between two rosters, for the "Last change" line: "Kira joined · Bram left". */
export function rosterNotice (prev, next) {
	const before = new Map(prev.map(p => [p.id, p]));
	const after = new Map(next.map(p => [p.id, p]));
	const joined = next.filter(p => !before.has(p.id)).map(p => `${p.short} joined`);
	const left = prev.filter(p => !after.has(p.id)).map(p => `${p.short} left the party`);
	const changed = next.filter(p => before.has(p.id) && JSON.stringify(before.get(p.id)) !== JSON.stringify(p)).length;
	const bits = [...joined, ...left];
	if (changed) bits.push(changed === 1 ? `${next.find(p => before.has(p.id) && JSON.stringify(before.get(p.id)) !== JSON.stringify(p)).short} updated` : `${changed} heroes updated`);
	return bits.length ? bits.join(" · ") : null;
}

/* ---------- transport ---------- */

/* The roster reader. Switch these two to PartyRosterStore.get()/.subscribe() (js/partytracker/partytracker-roster.js)
   when that module lands on main — it implements exactly this transport. */
function readRosterRaw (ls) {
	try { return parseEnvelope(ls?.getItem(ROSTER_KEY)); } catch { return null; }
}
function subscribeRoster (fn, {ls, win, BC}) {
	const offs = [];
	let bc = null;
	if (typeof BC === "function") {
		try {
			bc = new BC(ROSTER_CHANNEL);
			bc.onmessage = (ev) => { if (ev?.data?.type === "roster") fn(parseEnvelope(ev.data.envelope)); };
			offs.push(() => bc.close());
		} catch { bc = null; }
	}
	/* `storage` fires in other tabs on every write, so it also covers clears (key removed → no roster). */
	if (win?.addEventListener) {
		const onStorage = (ev) => { if (ev.key === ROSTER_KEY || ev.key === null) fn(readRosterRaw(ls)); };
		win.addEventListener("storage", onStorage);
		offs.push(() => win.removeEventListener("storage", onStorage));
	}
	return () => offs.forEach(f => f());
}

/* ---------- adapter ---------- */

/**
 * @param {object} opts
 * @param {{pGet:(k:string)=>Promise<any>, pSet:(k:string,v:any)=>Promise<void>}} opts.store Where the manual party is kept.
 * @param {Storage} [opts.localStorage] Defaults to globalThis.localStorage.
 * @param {Window} [opts.win] Defaults to globalThis (for the `storage` event).
 * @param {typeof BroadcastChannel} [opts.BroadcastChannel] Defaults to globalThis.BroadcastChannel.
 * @param {() => void} [opts.onChange] Called after players change (e.g. to re-render).
 */
export function createPartyAdapter ({store, localStorage: ls = globalThis.localStorage, win = globalThis, BroadcastChannel: BC = globalThis.BroadcastChannel, onChange = () => {}} = {}) {
	let engine = null;
	let env = null;
	let manual = null;
	let unsub = null;
	const names = new Map();
	let seq = 0;

	const remember = (players) => players.forEach(p => names.set(p.id, p.name));

	function apply (notice = null) {
		if (!engine) return;
		const players = mapPlayers(env, manual);
		remember(players);
		engine.setPlayers(players, {source: env ? "roster" : "manual", notice});
		onChange();
	}

	function onRoster (next) {
		const prev = engine?.players || [];
		const wasRoster = !!env;
		env = next;
		if (!engine) return;
		const players = mapPlayers(env, manual);
		const notice = env && wasRoster ? rosterNotice(prev, players)
			: env ? "Linked to the Party Tracker"
				: wasRoster ? "The Party Tracker's party is gone — using the manual party" : null;
		apply(notice);
	}

	return {
		/** Load the roster or manual party, start listening, and give the players to this engine. */
		async pStart (eng) {
			engine = eng;
			env = readRosterRaw(ls);
			let saved = null;
			try { saved = await store?.pGet(MANUAL_KEY); } catch { saved = null; }
			manual = Array.isArray(saved) ? saved.filter(isObj) : defaultManualParty();
			if (!unsub) unsub = subscribeRoster(onRoster, {ls, win, BC});
			apply();
		},
		/** A different journey (engine) is now showing; it gets the same party. */
		setEngine (eng) { engine = eng; apply(); },
		stop () { unsub?.(); unsub = null; },
		status: () => ({source: env ? "roster" : "manual", count: engine?.players.length || 0, updatedAt: env?.updatedAt ?? null}),
		/** Name of anyone who has been in the party this session (so a hero who left still has a name). */
		nameFor: (pid) => names.get(pid) ?? null,
		manualList: () => (manual || []).map(r => ({...r, skillBonuses: {...(r.skillBonuses || {})}})),
		setManual (list) {
			manual = (list || []).filter(isObj).map(r => ({...r}));
			store?.pSet(MANUAL_KEY, manual)?.catch?.(() => {});
			if (!env) apply();
		},
		newManualId: () => `m-${Date.now().toString(36)}-${(seq++).toString(36)}`,
	};
}
