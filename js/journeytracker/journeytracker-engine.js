/* ==============================================================================================
 * Journey Tracker — engine (pure logic, no DOM).
 *
 * Ported from the "Design D" mockup engine. All game rules come from journeytracker-rules.js; this
 * module adds the day model on top of them:
 *   - Day phases: Dawn (plan pace, weather, rest stops) → travel segments and rest stops → camp →
 *     the night, one watch at a time → day end (summary, timeline, new day).
 *   - Frozen segments: a finished segment keeps the pace and weather it was played under.
 *   - A Risk ledger: Risk is always the sum of visible, labelled entries.
 *   - nextAction(): one derived "what should the DM do now" step.
 *   - Undo (60 steps) for every change; batch() groups several changes into one step.
 *
 * Storage, dice and the clock are injected so the page picks the backend and tests force exact rolls.
 * Players are injected too (setPlayers); they are never part of the saved state or undo history.
 * ============================================================================================== */

import * as R from "./journeytracker-rules.js";

export {R};

export const STATE_VERSION = 1;
export const DEFAULT_STORAGE_KEY = "journeyTracker.v1";
const UNDO_LIMIT = 60;
/** Most extra actions a hero can get, per layer (standing or one step). */
export const MAX_EXTRA = 3;

const clone = (o) => JSON.parse(JSON.stringify(o));

/* ---------- Typedefs ---------- */

/**
 * A player as the engine needs it. The page's roster adapter builds this shape (for the Party
 * Tracker roster, its `skillBonuses` go into `overrides.skillBonuses`, which the rules read first).
 * @typedef {object} JourneyPlayer
 * @property {string} id Stable id, used as the key for assignments.
 * @property {string} name Full name.
 * @property {string} short Short name for labels and the log.
 * @property {string} initials Avatar initials.
 * @property {number} journeyActions Actions per travel segment (1–4). Camp and rest stops give one; extra actions
 *   (`state.extraActions`, a step's `extra`) add to either.
 * @property {number} profBonus Proficiency bonus (crit forage adds it).
 * @property {number} passivePerception
 * @property {{str:number, dex:number, con:number, int:number, wis:number, cha:number}} abilities
 * @property {{name:string, level:number}[]} classes
 * @property {Object<string, number>} skillProficiencies Skill key → 0 none, 1 proficient, 2 expertise.
 * @property {string[]} toolProficiencies
 * @property {{skillBonuses?: Object<string, number>}} [overrides] Final skill bonuses; win over the calculation.
 */

/**
 * Storage backend. `get` may return the value or a Promise of it (use `JourneyEngine.pCreate` for
 * async backends). Values are plain JSON-safe objects; the backend decides how to serialise them.
 * @typedef {object} JourneyStorage
 * @property {(key:string) => any} get
 * @property {(key:string, value:object) => (void|Promise<void>)} set
 */

/**
 * @typedef {object} JourneyEngineOptions
 * @property {JourneyStorage} [storage] Where the state is saved after every change. Omit for in-memory.
 * @property {string} [key] Storage key. Defaults to "journeyTracker.v1".
 * @property {object} [state] A saved state to start from (wins over storage). Must be `v: 1`.
 * @property {JourneyPlayer[]} [players]
 * @property {() => number} [rng] Uniform 0..1 random source. Used for weather and, by default, dice.
 * @property {(sides:number) => number} [dice] Returns 1..sides. Defaults to one built on `rng`.
 * @property {() => number} [now] Clock in ms. Defaults to Date.now.
 * @property {(day:number, state:object) => string} [formatDate] Date label for a day. Defaults to "".
 * @property {(err:Error) => void} [onStorageError]
 */

/* ---------- Plain-language vocabulary ---------- */

export const ACT = Object.fromEntries(R.JOURNEY_ACTIVITIES.map(a => [a.id, a]));
/** Camp jobs. Campfire and Guard are handled as camp setup (fire keeper, watch order), not jobs. */
export const CAMP_ACT = Object.fromEntries(R.CAMP_ACTIVITIES.filter(a => !["campfire", "guard"].includes(a.id)).map(a => [a.id, a]));
export const FIRE_DEF = R.CAMP_ACTIVITIES.find(a => a.id === "campfire");
export const GUARD_DEF = R.CAMP_ACTIVITIES.find(a => a.id === "guard");
/** Rest stops: every camp job, plus a quick fire and a lookout, as ordinary jobs. A dozing lookout adds no Risk. */
export const REST_GUARD_DEF = {...GUARD_DEF, rmOnCritFail: 0, critFailText: "The lookout dozes off; anything that comes gets a free round."};
export const REST_ACT = {campfire: FIRE_DEF, ...CAMP_ACT, guard: REST_GUARD_DEF};
export const ACT_LABEL = (id, isCamp) => ((isCamp ? REST_ACT : ACT)[id]?.label || id).replace("\u2026", "");

export const ACT_ICON = {
	navigate: "🧭",
	scout: "👁",
	map: "🗺",
	forage: "🌿",
	hideTracks: "👣",
	entertain: "🎵",
	track: "🐾",
	custom: "✎",
	cook: "🍲",
	pray: "🙏",
	tend: "🩹",
	research: "📖",
	hideCamp: "⛺",
	campfire: "🔥",
	guard: "🛡",
};

export const SKILL_LABEL = {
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
};

/** Outcome words. Colour roles: pass = info, crit pass = info strong, fail = neutral, crit fail = danger. */
export const OUTCOME = {
	critSuccess: {label: "Critical success", short: "Crit", icon: "✦", tone: "info-strong"},
	success: {label: "Success", short: "Pass", icon: "✔", tone: "info"},
	fail: {label: "Failure", short: "Fail", icon: "✕", tone: "neutral"},
	critFail: {label: "Critical failure", short: "Crit fail", icon: "✖", tone: "danger"},
};

export const RANGE = {
	empty: {label: "Quiet", hint: "Nothing notable happens.", tone: "neutral", icon: "○"},
	mild: {label: "Mild", hint: "A minor event — flavour, a sign, a small obstacle.", tone: "info", icon: "◔"},
	moderate: {label: "Moderate", hint: "A complication — a hazard or tense meeting.", tone: "warning", icon: "◑"},
	intense: {label: "Intense", hint: "An encounter. Run it, then reset Risk.", tone: "danger", icon: "●"},
};

export const PACE = Object.fromEntries(R.PACE_OPTIONS.map(p => [p.id, p]));
export const PACE_PLAIN = {
	slow: "⅔ distance · can sneak (Hide Tracks, stealth) · Navigate DC −2 · Scouts roll with advantage",
	normal: "Full distance · no sneaking · Track at disadvantage",
	fast: "1⅓ distance · Navigate DC +2 · Scouts at disadvantage · no Map, Forage or Track",
};
/** Weather changes DCs, advantage and pace. It never adds Risk. */
export const WEATHER = R.WEATHER_PRESETS;

/** Party sneak (slow pace): the group check's Risk change by outcome. */
export const STEALTH_RM = {critSuccess: -2, success: -1, fail: 0, critFail: 2};

/** A day record keeps names, not ids — the party can change later. */
const stripJobs = (jobs) => (jobs || []).map(({who, act, result}) => ({who, act, result}));
/** "Bo: Navigate (Pass), Scout · Lyra: Forage (Crit)" — one hero's jobs together, in order. */
export function jobsText (jobs) {
	const by = new Map();
	for (const j of jobs || []) {
		const r = j.result ? ` (${OUTCOME[j.result]?.short || j.result})` : "";
		if (!by.has(j.who)) by.set(j.who, []);
		by.get(j.who).push(`${j.act}${r}`);
	}
	return [...by].map(([who, acts]) => `${who}: ${acts.join(", ")}`).join(" · ");
}

export const signed = (n) => (n > 0 ? `+${n}` : n < 0 ? `\u2212${Math.abs(n)}` : "\u00b10");

/* ---------- Fresh state ---------- */

export const DEFAULT_AREA = () => ({
	name: "",
	baseDc: 10,
	segmentNames: ["Morning", "Midday", "Afternoon"],
	riskRanges: {mild: {min: 1, max: 4}, moderate: {min: 5, max: 10}, intense: {min: 11, max: 99}},
	weatherTablePreset: "temperate",
});

export const DEFAULT_SUPPLIES = () => [
	{id: "rations", name: "Rations", count: 0, unit: "days of food", perPerson: 1},
	{id: "water", name: "Water", count: 0, unit: "gallons", perPerson: 1, heatDoubles: true},
	{id: "torches", name: "Torches", count: 0, unit: "", flat: 2},
];

const slot = (activity, extra = {}) => ({activity, skill: null, mode: null, d20: null, total: null, nat: null, terrain: "common", customName: "", ...extra});
/* `assist: true` = jobs use Primary + helpers (Secondaries). Steps rolled before that rule keep their group checks. */
const newSegment = (name) => ({name, status: "upcoming", cond: null, slots: {}, extra: {}, banter: {}, stealth: {on: false, rolls: {}}, risk: null, encounterResolved: false, assist: true, assistDc: {}});
const newCamp = () => ({status: "upcoming", campfire: false, site: "", waterDrank: null, slots: {}, extra: {}, guards: [], watchMates: {}, guardRolls: {}, fire: {by: null, roll: null, none: false}, cookNoFire: {on: false, reason: ""}, nightAt: 0, risk: null, encounterResolved: false, assist: true, assistDc: {}});
/** A step with any recorded job roll was played under the old group-check rule: keep it that way (no re-scoring). */
const hasJobRolls = (seg) => Object.values(seg.slots || {}).some(arr => Array.isArray(arr) && arr.some(sl => sl?.total != null)) || seg.fire?.roll?.total != null;

/**
 * A clean new journey, opening on Dawn of Day 1.
 * @param {{journeyName?:string, startDate?:string, dateLabel?:string, area?:object}} [opts]
 */
export function createJourneyState ({journeyName = "", startDate = "", dateLabel = "", area = null} = {}) {
	const a = {...DEFAULT_AREA(), ...(area ? clone(area) : {})};
	return {
		v: STATE_VERSION,
		journeyName,
		startDate,
		day: 1,
		dateLabel,
		area: a,
		phase: "dawn",
		cursor: 0,
		pace: "normal",
		weather: "clear",
		segments: a.segmentNames.map(newSegment),
		camp: newCamp(),
		rmManual: [],
		supplies: {autoDeplete: true, items: DEFAULT_SUPPLIES()},
		forageFound: 0,
		party: {source: null, syncedAt: null, notice: null},
		timeline: [],
		log: [],
		forageLog: [],
		dawn: {route: ""},
		customWeather: [],
		extraActions: {},
	};
}

/** Fill fields that older v1 saves may lack. Mutates and returns `s`. */
function normaliseState (s) {
	const c = s.camp ||= newCamp();
	c.guards ||= [];
	c.guardRolls ||= {};
	c.fire ||= {by: null, roll: null, none: false};
	c.fire.none ??= false;
	c.waterDrank ??= null;
	c.cookNoFire ||= {on: false, reason: ""};
	c.nightAt ??= 0;
	c.slots ||= {};
	c.extra ||= {};
	if (typeof c.assist !== "boolean") c.assist = !hasJobRolls(c);
	if (!c.assistDc || typeof c.assistDc !== "object") c.assistDc = {};
	/* Older saves have one guard per watch; extra guards sharing a watch live under their watch's first guard. */
	if (!c.watchMates || typeof c.watchMates !== "object" || Array.isArray(c.watchMates)) c.watchMates = {};
	for (const [lead, mates] of Object.entries(c.watchMates)) {
		const clean = Array.isArray(mates) ? [...new Set(mates.filter(p => typeof p === "string" && p !== lead && !c.guards.includes(p)))] : [];
		if (!c.guards.includes(lead) || !clean.length) delete c.watchMates[lead]; else c.watchMates[lead] = clean;
	}
	for (const seg of s.segments || []) {
		seg.slots ||= {};
		seg.extra ||= {};
		seg.banter ||= {};
		seg.stealth ||= {on: false, rolls: {}};
		if (typeof seg.assist !== "boolean") seg.assist = !hasJobRolls(seg);
		if (!seg.assistDc || typeof seg.assistDc !== "object") seg.assistDc = {};
		if (seg.kind === "rest") seg.cookNoFire ||= {on: false, reason: ""};
	}
	s.rmManual ||= [];
	s.supplies ||= {autoDeplete: true, items: DEFAULT_SUPPLIES()};
	s.party ||= {source: null, syncedAt: null, notice: null};
	delete s.party.roster;
	s.timeline ||= [];
	s.log ||= [];
	s.forageLog ||= [];
	s.dawn ||= {route: ""};
	s.forageFound ??= 0;
	s.customWeather ||= [];
	s.extraActions ||= {};
	return s;
}

const isThenable = (v) => v != null && typeof v.then === "function";

/* ---------- Engine ---------- */

export class JourneyEngine {
	/**
	 * For async storage backends: waits for the saved state, then builds the engine.
	 * @param {JourneyEngineOptions} opts
	 */
	static async pCreate (opts = {}) {
		const key = opts.key || DEFAULT_STORAGE_KEY;
		const saved = opts.state ?? (opts.storage ? await opts.storage.get(key) : null);
		return new JourneyEngine({...opts, state: saved});
	}

	/** @param {JourneyEngineOptions} [opts] */
	constructor (opts = {}) {
		this._storage = opts.storage || null;
		this._key = opts.key || DEFAULT_STORAGE_KEY;
		this._rng = opts.rng || Math.random;
		this._dice = opts.dice || ((n) => 1 + Math.floor(this._rng() * n));
		this._now = opts.now || Date.now;
		this._formatDate = opts.formatDate || (() => "");
		this._onStorageError = opts.onStorageError || null;
		this._subs = new Set();
		this._undo = [];
		this._batchDepth = 0;
		this._idSeq = 0;
		this._previewWeather = null;
		this._players = [];
		if (opts.players) this._players = opts.players.map(p => ({...p}));

		let saved = opts.state;
		if (saved === undefined && this._storage) {
			try {
				saved = this._storage.get(this._key);
			} catch (e) {
				saved = null;
				this._onStorageError?.(e);
			}
			if (isThenable(saved)) saved = null; // async backend: use JourneyEngine.pCreate
		}
		this.s = saved?.v === STATE_VERSION ? normaliseState(clone(saved)) : createJourneyState();
		if (!this.s.dateLabel) this.s.dateLabel = this._formatDate(this.s.day, this.s) || "";
	}

	/* --- plumbing --- */
	subscribe (fn) { this._subs.add(fn); return () => this._subs.delete(fn); }
	_save () {
		if (!this._storage) return;
		try {
			const out = this._storage.set(this._key, clone(this.s));
			if (isThenable(out)) out.catch(e => this._onStorageError?.(e));
		} catch (e) { this._onStorageError?.(e); }
	}
	_emit () {
		if (this._batchDepth) return;
		this._save();
		for (const fn of this._subs) fn(this.s);
	}
	_pushUndo (label) {
		this._undo.push({label, snap: clone(this.s)});
		if (this._undo.length > UNDO_LIMIT) this._undo.shift();
	}
	/** Every mutation goes through here so it can be undone. Inside batch() it joins the batch's step. */
	_do (label, fn) {
		if (!this._batchDepth) this._pushUndo(label);
		const out = fn(this.s);
		this._emit();
		return out;
	}
	/**
	 * Run several changes as one undo step, with a single save + notify at the end.
	 * @param {string} label Undo label.
	 * @param {(engine: JourneyEngine) => any} fn
	 */
	batch (label, fn) {
		if (!this._batchDepth) this._pushUndo(label);
		this._batchDepth++;
		let out;
		try {
			out = fn(this);
		} finally {
			this._batchDepth--;
		}
		this._emit();
		return out;
	}
	canUndo () { return this._undo.length > 0; }
	undoLabel () { return this._undo.at(-1)?.label || null; }
	undoDepth () { return this._undo.length; }
	undo () {
		const e = this._undo.pop();
		if (!e) return null;
		e.snap.party = this.s.party; // roster sync is not an undoable change
		this.s = e.snap;
		this._emit();
		return e.label;
	}
	/** Replace the whole state (e.g. load another journey). Clears undo history. */
	load (state) {
		this.s = state?.v === STATE_VERSION ? normaliseState(clone(state)) : createJourneyState();
		this._undo = [];
		this._previewWeather = null;
		this._emit();
	}
	_uid () { return `${this._now().toString(36)}-${(this._idSeq++).toString(36)}`; }
	_d20 (mode) {
		const a = this._dice(20); const b = mode ? this._dice(20) : null;
		const d20 = mode === "adv" ? Math.max(a, b) : mode === "dis" ? Math.min(a, b) : a;
		return {d20, dice: mode ? [a, b] : [a], nat: d20 === 20 ? 20 : d20 === 1 ? 1 : null};
	}

	/* --- journey & area settings --- */
	setJourneyName (name) {
		return this._do("Journey name", s => { s.journeyName = String(name || "").trim(); });
	}
	/**
	 * Change the area. `segmentNames` renames today's travel segments that have not started; a different number of
	 * segments takes effect from the next day (today's plan, rest stops and rolls are left alone).
	 * @param {{name?:string, baseDc?:number, segmentNames?:string[], riskRanges?:object}} patch
	 */
	setArea (patch = {}) {
		return this._do("Area", s => {
			const a = s.area;
			if (patch.name != null) a.name = String(patch.name).trim();
			if (patch.baseDc != null) a.baseDc = Math.max(1, Math.min(30, Math.round(Number(patch.baseDc)) || 10));
			if (Array.isArray(patch.segmentNames)) {
				const names = patch.segmentNames.map((n, i) => String(n || "").trim() || `Segment ${i + 1}`).slice(0, 6);
				if (names.length) {
					a.segmentNames = names;
					const travel = s.segments.filter(sg => sg.kind !== "rest");
					travel.forEach((sg, i) => { if (names[i] && sg.status === "upcoming") sg.name = names[i]; });
				}
			}
			if (patch.riskRanges) {
				const rr = patch.riskRanges;
				const mild = Math.max(1, Math.round(rr.mild?.min ?? a.riskRanges.mild.min));
				const moderate = Math.max(mild + 1, Math.round(rr.moderate?.min ?? a.riskRanges.moderate.min));
				const intense = Math.max(moderate + 1, Math.round(rr.intense?.min ?? a.riskRanges.intense.min));
				a.riskRanges = {mild: {min: mild, max: moderate - 1}, moderate: {min: moderate, max: intense - 1}, intense: {min: intense, max: 99}};
			}
		});
	}

	/* --- party --- */
	/** @returns {JourneyPlayer[]} */
	get players () { return this._players; }
	player (id) { return this._players.find(p => p.id === id); }
	_short (pid) { return this.player(pid)?.short || this.player(pid)?.name || pid; }
	/**
	 * Replace the roster. Not an undoable change; saves and notifies.
	 * @param {JourneyPlayer[]} list
	 * @param {{source?:string|null, notice?:string|null}} [meta]
	 */
	setPlayers (list, {source = this.s.party.source, notice = null} = {}) {
		this._players = (list || []).map(p => ({...p}));
		this.s.party = {source, syncedAt: this._now(), notice};
		this._emit();
	}

	/* --- segments & conditions --- */
	get isCamp () { return this.s.phase === "camp"; }
	get isDawn () { return this.s.phase === "dawn"; }
	seg (i) { return i === "camp" ? this.s.camp : this.s.segments[i]; }
	/** A rest stop is a short pause inserted between travel segments. */
	isRest (i) { return i !== "camp" && this.s.segments[i]?.kind === "rest"; }
	/** Camp-style step: camp itself or a rest stop (camp jobs, one action each unless a hero has extra actions). */
	campish (i) { return i === "camp" || this.isRest(i); }
	/** Conditions a segment is graded under: frozen copy if resolved, otherwise the live ones (or its planned weather, if it hasn't started). */
	cond (i) {
		const seg = this.seg(i);
		if (seg?.cond) return seg.cond;
		let weather = this.s.weather;
		if (i !== "camp" && seg?.status === "upcoming") {
			for (let j = this.s.cursor; j <= i; ++j) {
				const step = this.s.segments[j];
				if (!step.dropped && step.plannedWeather) weather = step.plannedWeather;
			}
		}
		return {pace: R.weatherPace(this.wx(weather), this.s.pace), weather};
	}
	weatherAt (i) { const c = this.cond(i); return c.weatherDef || this.wx(c.weather); }
	_frozenCond (i) {
		const c = this.cond(i); const w = this.weatherAt(i);
		return w.custom ? {...c, weatherDef: w} : c;
	}
	speedPace (i) {
		const pace = this.cond(i).pace;
		const index = R.PACE_OPTIONS.findIndex(p => p.id === pace);
		return R.PACE_OPTIONS[Math.max(0, index + (this.weatherAt(i).speedSteps || 0))].id;
	}
	get conditionsLocked () { return !this.isDawn && !!this.seg(this.activeIndex()).risk; }
	activeIndex () { return this.isCamp ? "camp" : this.s.cursor; }
	_where () { return this.isDawn ? "Dawn" : this.isCamp ? "Camp" : this.s.segments[this.s.cursor]?.name; }
	/** Cheap check (no roll evaluation, so dc() can use it without recursion). */
	fireSetAt (i) {
		if (i === "camp") return !!this.s.camp.campfire;
		return this.isRest(i) && Object.values(this.seg(i).slots).some(arr => arr.some(sl => sl?.activity === "campfire"));
	}
	/** The fire at a camp-style step. Only a critical failure puts it out; a plain failure still lights it. */
	fireAt (i) {
		if (i === "camp") { const o = this.fireOutcome(); return {set: !!this.s.camp.campfire, lit: !!this.s.camp.campfire && o?.key !== "critFail", outcome: o}; }
		if (!this.isRest(i)) return {set: false, lit: false, outcome: null};
		for (const [pid, arr] of Object.entries(this.seg(i).slots)) {
			const k = arr.findIndex(sl => sl?.activity === "campfire");
			if (k >= 0) { const p = this.primaryOf(i, "campfire") || {pid, slotIdx: k}; const o = this.outcome(i, p.pid, p.slotIdx); return {set: true, lit: o?.key !== "critFail", outcome: o, pid: p.pid}; }
		}
		return {set: false, lit: false, outcome: null};
	}
	/** Cook allowed without a fire (an ability or item) — per camp-style step. */
	cookNoFireAt (i) { return (i === "camp" ? this.s.camp.cookNoFire : this.seg(i)?.cookNoFire) || {on: false, reason: ""}; }
	/** Camp's fire is set up apart from the jobs, but its helpers hold camp "campfire" slots, so it resolves like a job. */
	actDef (i, id) { return i === "camp" && id === "campfire" ? FIRE_DEF : (i === "camp" ? CAMP_ACT : this.isRest(i) ? REST_ACT : ACT)[id]; }
	actList (i) { return Object.values(i === "camp" ? CAMP_ACT : this.isRest(i) ? REST_ACT : ACT); }

	slots (i, pid) { return this.seg(i).slots[pid] || []; }
	actionsFor (pid) { return this.player(pid)?.journeyActions || 1; }

	/* --- extra actions ---
	 * A feature, a spell or a DM ruling can give a hero more than their usual actions. Two layers, both added to the
	 * base (journeyActions on the road, 1 at camp or a rest stop):
	 *   s.extraActions[pid] = {journey, camp}  standing extras for the whole journey ("camp" covers rest stops too)
	 *   seg.extra[pid] = n                     one step only (this morning, tonight's camp…) */
	/** "journey" for a travel segment, "camp" for camp and rest stops. */
	actionKind (i) { return this.campish(i) ? "camp" : "journey"; }
	standingExtra (pid, kind) { return this.s.extraActions?.[pid]?.[kind] || 0; }
	stepExtra (i, pid) { return this.seg(i)?.extra?.[pid] || 0; }
	baseActionsAt (i, pid) { return this.campish(i) ? 1 : this.actionsFor(pid); }
	/** Every action the hero has at this step. At camp, building the fire uses one of them. */
	actionsAt (i, pid) { return this.baseActionsAt(i, pid) + this.standingExtra(pid, this.actionKind(i)) + this.stepExtra(i, pid); }
	/** How many jobs (tokens) the hero can hold here: their actions, less one for the camp fire-builder. */
	jobCapacity (i, pid) { return Math.max(0, this.actionsAt(i, pid) - (i === "camp" && this.s.camp.fire?.by === pid ? 1 : 0)); }
	/** Drop jobs past the hero's capacity (newest first). Used inside a mutation. */
	_trimSlots (seg, i, pid) {
		const arr = seg.slots[pid];
		if (!arr) return;
		const cap = this.jobCapacity(i, pid);
		if (arr.length > cap) arr.length = cap;
		if (!arr.length) delete seg.slots[pid];
	}
	/**
	 * Give (+1) or take back (−1) an extra action for one step. Taking one back drops the hero's last job if it no
	 * longer fits. Step extras run 0–3.
	 */
	grantAction (i, pid, delta = 1) {
		const cur = this.stepExtra(i, pid);
		const next = Math.max(0, Math.min(MAX_EXTRA, cur + delta));
		if (next === cur) return null;
		return this._do(`${this._short(pid)}: ${next > cur ? "extra action" : "extra action removed"}`, s => {
			const seg = i === "camp" ? s.camp : s.segments[i];
			seg.extra ||= {};
			if (next) seg.extra[pid] = next; else delete seg.extra[pid];
			this._trimSlots(seg, i, pid);
			return true;
		});
	}
	/**
	 * Standing extra actions for the whole journey (0–3). `kind` is "journey" (travel segments) or "camp" (camp and
	 * rest stops). Lowering it drops jobs that no longer fit on steps that are still open; finished steps keep theirs.
	 */
	setStandingExtra (pid, kind, n) {
		const next = Math.max(0, Math.min(MAX_EXTRA, Math.round(Number(n)) || 0));
		if (next === this.standingExtra(pid, kind)) return null;
		return this._do(`${this._short(pid)}: ${next} extra ${kind} action${next === 1 ? "" : "s"}`, s => {
			s.extraActions ||= {};
			const rec = {...(s.extraActions[pid] || {}), [kind]: next};
			if (!rec.journey) delete rec.journey;
			if (!rec.camp) delete rec.camp;
			if (Object.keys(rec).length) s.extraActions[pid] = rec; else delete s.extraActions[pid];
			const open = (seg) => seg.status !== "resolved" && !seg.risk;
			s.segments.forEach((seg, i) => { if (this.actionKind(i) === kind && open(seg)) this._trimSlots(seg, i, pid); });
			if (kind === "camp" && open(s.camp)) this._trimSlots(s.camp, "camp", pid);
			return true;
		});
	}

	/** Players assigned to an activity in a segment: [{pid, slotIdx, slot}] */
	participants (i, actId) {
		const out = [];
		for (const [pid, arr] of Object.entries(this.seg(i).slots)) {
			arr.forEach((sl, k) => { if (sl?.activity === actId) out.push({pid, slotIdx: k, slot: sl}); });
		}
		return out;
	}

	assign (i, pid, slotIdx, actId) {
		if (this.weatherAt(i).checks?.[actId]?.blocked) return null;
		return this._do(`${this._short(pid)} → ${actId ? ACT_LABEL(actId, this.campish(i)) : "nothing"}`, s => {
			const seg = i === "camp" ? s.camp : s.segments[i];
			seg.slots[pid] ||= [];
			const k = Math.min(slotIdx, seg.slots[pid].length);
			if (!actId) seg.slots[pid].splice(k, 1);
			else seg.slots[pid][k] = slot(actId);
			if (!seg.slots[pid].length) delete seg.slots[pid];
		});
	}
	/** Add the activity to the player's first free action, or replace their last one. */
	assignNext (i, pid, actId) {
		const cur = this.slots(i, pid);
		const max = this.jobCapacity(i, pid);
		if (!max) return null;
		const k = cur.length < max ? cur.length : max - 1;
		return this.assign(i, pid, k, actId);
	}
	setSkill (i, pid, k, skill) {
		return this._do("Change skill", s => { (i === "camp" ? s.camp : s.segments[i]).slots[pid][k].skill = skill; });
	}
	setTerrain (i, pid, k, terrain) {
		return this._do("Change terrain", s => { (i === "camp" ? s.camp : s.segments[i]).slots[pid][k].terrain = terrain; });
	}
	setCustomName (i, pid, k, name) {
		return this._do("Rename custom activity", s => { (i === "camp" ? s.camp : s.segments[i]).slots[pid][k].customName = name; });
	}
	/** Banter is a flag beside the player's jobs, so it can sit on top of a job. */
	toggleBanter (i, pid) {
		return this._do("Banter", s => { const seg = i === "camp" ? s.camp : s.segments[i]; seg.banter ||= {}; seg.banter[pid] = !seg.banter[pid]; });
	}
	/** Copy the nearest earlier step of the same kind (activities + skills only, never rolls). */
	carryForward (i) {
		if (i === "camp" || i === 0) return;
		let j = i - 1;
		while (j >= 0 && (!!this.s.segments[j].kind !== !!this.s.segments[i].kind || this.s.segments[j].dropped)) j--;
		if (j < 0) return;
		return this._do("Same as last segment", s => {
			const prev = s.segments[j]; const seg = s.segments[i];
			seg.slots = {};
			for (const [pid, arr] of Object.entries(prev.slots)) seg.slots[pid] = arr.map(sl => slot(sl.activity, {skill: sl.skill, terrain: sl.terrain, customName: sl.customName, ...(sl.lead ? {lead: true} : {})}));
			if (seg.assist) seg.assistDc = clone(prev.assist ? prev.assistDc || {} : {});
			seg.banter = clone(prev.banter || {});
			seg.extra = clone(prev.extra || {});
		});
	}
	clearAssignments (i) {
		return this._do("Clear assignments", s => { const seg = i === "camp" ? s.camp : s.segments[i]; seg.slots = {}; });
	}

	/* --- rolls --- */
	bonus (i, pid, k) {
		const sl = this.slots(i, pid)[k];
		const def = this.actDef(i, sl?.activity);
		if (!def) return {total: 0, skill: null, hasToolProf: false};
		const bonus = R.computeActivityBonus(this.player(pid), def, {skillChoice: sl.skill});
		return {...bonus, total: bonus.total + (this.weatherAt(i).checks?.[sl.activity]?.bonus || 0)};
	}
	/** Advantage / disadvantage from pace + weather, with reasons. */
	advantage (i, actId) {
		const {pace} = this.cond(i);
		const adv = []; const dis = [];
		if (actId === "scout") {
			if (pace === "slow") adv.push("slow pace");
			if (pace === "fast") dis.push("fast pace");
		}
		const w = this.weatherAt(i);
		const modeFromWeather = w.checks?.[actId]?.mode;
		if (modeFromWeather) (modeFromWeather === "adv" ? adv : dis).push(w.label);
		if (actId === "track" && pace === "normal") dis.push("normal pace");
		if (this.campish(i) && actId === "cook" && this.fireAt(i).outcome?.key === "critSuccess") adv.push("a well-built fire");
		const mode = adv.length && !dis.length ? "adv" : dis.length && !adv.length ? "dis" : null;
		return {mode, adv, dis};
	}
	/** DC + whether it is possible + human notes. Cook needs a lit fire unless the step's override is on. */
	dc (i, actId, sl = null) {
		const def = this.actDef(i, actId);
		if (this.campish(i) && actId === "cook" && !this.cookNoFireAt(i).on) {
			const f = this.fireAt(i);
			if (!f.set) return {dc: null, impossible: true, notes: ["Needs a lit campfire"]};
			if (!f.lit) return {dc: null, impossible: true, notes: ["The campfire failed"]};
		}
		const {pace} = this.cond(i);
		const w = this.weatherAt(i);
		if (def?.isTracking) {
			const terrain = R.TRACKING_TERRAINS.find(t => t.key === (sl?.terrain || "common")) || R.TRACKING_TERRAINS[0];
			const weatherDc = w.dcMod || 0;
			return {dc: terrain.dc + weatherDc, impossible: pace === "fast" || !!w.checks?.track?.blocked, notes: [terrain.label, ...(weatherDc ? [`${signed(weatherDc)} ${w.label}`] : [])], tracking: true};
		}
		return R.computeEffectiveDc({
			activityId: actId,
			actDef: def,
			activities: this.seg(i).slots,
			allPlayers: this.players,
			pace,
			baseDc: this.s.area.baseDc,
			weatherPreset: w,
			campfireActive: this.campish(i) && actId !== "campfire" && this.fireSetAt(i),
			isCamp: this.campish(i),
		});
	}
	_autoRoll (i, pid, k) {
		const sl = this.slots(i, pid)[k];
		const r = this._d20(this.advantage(i, sl.activity).mode);
		return {mode: "auto", d20: r.d20, total: r.d20 + this.bonus(i, pid, k).total, nat: r.nat, dice: r.dice};
	}
	/** Auto-roll: the tracker rolls d20 (2d20 with adv/dis) + the character's bonus. */
	rollFor (i, pid, k) {
		const sl = this.slots(i, pid)[k];
		if (!sl || this.dc(i, sl.activity, sl).impossible) return null;
		const roll = this._autoRoll(i, pid, k);
		return this._do(`${this._short(pid)} rolled`, s => {
			Object.assign((i === "camp" ? s.camp : s.segments[i]).slots[pid][k], roll);
		});
	}
	/** Typed: the player rolled at the table and called out their total. nat = 20 | 1 | null. */
	setTotal (i, pid, k, total, nat = null) {
		const sl = this.slots(i, pid)[k];
		if (!sl || (total != null && this.dc(i, sl.activity, sl).impossible)) return null;
		return this._do(`${this._short(pid)} total ${total ?? "cleared"}`, s => {
			const t = (i === "camp" ? s.camp : s.segments[i]).slots[pid][k];
			if (total == null || Number.isNaN(total)) Object.assign(t, {mode: null, d20: null, total: null, nat: null, dice: null});
			else Object.assign(t, {mode: "typed", d20: null, total, nat, dice: null});
		});
	}
	/** Roll every unrolled, possible slot in a segment. Returns how many were rolled. */
	rollAllRemaining (i) {
		const todo = [];
		for (const [pid, arr] of Object.entries(this.seg(i).slots)) {
			arr.forEach((sl, k) => {
				if (sl.total == null && this.needsRoll(i, sl) && !this.dc(i, sl.activity, sl).impossible) todo.push([pid, k]);
			});
		}
		if (!todo.length) return 0;
		const rolls = todo.map(([pid, k]) => [pid, k, this._autoRoll(i, pid, k)]);
		this._do("Roll everyone left", s => {
			for (const [pid, k, roll] of rolls) Object.assign((i === "camp" ? s.camp : s.segments[i]).slots[pid][k], roll);
		});
		return todo.length;
	}
	needsRoll (i, sl) {
		const def = this.actDef(i, sl?.activity);
		return !!def && R.getActivitySkills(def).length > 0;
	}
	/**
	 * Outcome for one slot (null if not rolled / no DC). Under the Primary & Secondary rule only the Primary has an
	 * outcome — the job's single result, with every helper's modifier on its total — and it stays null until every
	 * assigned roll is in. Helpers' slots return null (see helperResult).
	 */
	outcome (i, pid, k) {
		const sl = this.slots(i, pid)[k];
		if (!sl) return null;
		if (this.assistMode(i, sl.activity)) {
			const r = this.resolved(i, sl.activity);
			if (!r || r.primary.pid !== pid || r.primary.slotIdx !== k || r.pending) return null;
			if (r.tracking) {
				const deg = R.classifyTrackingDegree(r.total, r.dc);
				return {key: deg.key === "lost" ? "fail" : "success", tracking: deg, dc: r.dc, total: r.total, mod: r.mod};
			}
			return {key: r.key, dc: r.dc, total: r.total, mod: r.mod};
		}
		if (sl.total == null) return null;
		const {dc, impossible, tracking} = this.dc(i, sl.activity, sl);
		if (impossible || dc == null) return null;
		if (tracking) {
			const deg = R.classifyTrackingDegree(sl.total, dc);
			return {key: deg.key === "lost" ? "fail" : "success", tracking: deg, dc};
		}
		const pass = sl.total >= dc;
		let key = pass ? "success" : "fail";
		if (sl.nat === 20 && pass) key = "critSuccess";
		if (sl.nat === 1 && !pass) key = "critFail";
		return {key, dc};
	}

	/* --- Primary & Secondary ---
	 * One hero is the job's Primary (the first assigned, or the one marked `lead`); everyone else on the same job helps.
	 * A helper rolls the job's skill (any allowed skill) vs the Secondary DC (effective DC − 5, or the DM's
	 * `assistDc[actId]`); a met DC adds +2/+4/+6 and a natural 1 subtracts 6/4/2 by their tier in the skill rolled.
	 * Party stealth and the night's Guard are not jobs and never take helpers; a rest-stop lookout keeps the group check. */
	/** Does this job use Primary + helpers here? False for steps rolled before the rule and for the rest-stop lookout. */
	assistMode (i, actId) {
		const seg = this.seg(i);
		if (!seg?.assist || !actId || actId === "guard") return false;
		const def = this.actDef(i, actId);
		return !!def && R.getActivitySkills(def).length > 0;
	}
	/** The job's Primary: the slot marked `lead`, otherwise the first hero assigned. At camp the fire-builder leads the fire. */
	primaryOf (i, actId) {
		if (i === "camp" && actId === "campfire") return this.s.camp.fire?.by ? {pid: this.s.camp.fire.by, slotIdx: -1, slot: null, fire: true} : null;
		const parts = this.participants(i, actId);
		return parts.find(x => x.slot.lead) || parts[0] || null;
	}
	/** Every helper on a job: [{pid, slotIdx, slot}]. */
	helpersOf (i, actId) {
		const p = this.primaryOf(i, actId);
		return this.participants(i, actId).filter(x => !(p && x.pid === p.pid && x.slotIdx === p.slotIdx));
	}
	isHelper (i, pid, k) {
		const sl = this.slots(i, pid)[k];
		if (!sl || !this.assistMode(i, sl.activity)) return false;
		const p = this.primaryOf(i, sl.activity);
		return !!p && !(p.pid === pid && p.slotIdx === k);
	}
	/** The DC a job's Primary rolls against (camp fire: the fire DC). */
	_jobDc (i, actId, sl = null) {
		if (i === "camp" && actId === "campfire") return this.fireDc();
		return this.dc(i, actId, sl);
	}
	/** Secondary DC for a job: {dc, base, override}. Tracking helpers use the Primary's terrain DC. */
	assistDcFor (i, actId) {
		const p = this.primaryOf(i, actId);
		const d = this._jobDc(i, actId, p?.slot || null);
		const override = this.seg(i)?.assistDc?.[actId];
		return {dc: R.assistDc(d.dc, override), base: d.dc == null ? null : d.dc - R.ASSIST_DC_DROP, override: override ?? null};
	}
	/** One helper's tier, DC and modifier. */
	helperResult (i, pid, k) {
		const sl = this.slots(i, pid)[k];
		if (!sl || !this.isHelper(i, pid, k)) return null;
		const skill = this.bonus(i, pid, k).skill;
		const tier = R.assistTier(this.player(pid), skill);
		const {dc} = this.assistDcFor(i, sl.activity);
		return {tier, skill, dc, ...R.assistModifier({total: sl.total, nat: sl.nat, dc, tier})};
	}
	/**
	 * The job resolved once: Primary total + every helper's modifier vs the Primary DC.
	 * @returns {null|{primary, helpers, dc, total, mod, key, pending, tracking, anyRolled, waiting}}
	 */
	resolved (i, actId) {
		if (!this.assistMode(i, actId)) return null;
		const primary = this.primaryOf(i, actId);
		if (!primary) return null;
		const roll = primary.fire ? this.s.camp.fire.roll : primary.slot;
		const d = this._jobDc(i, actId, primary.slot);
		if (d.impossible || d.dc == null) return null;
		const helpers = this.helpersOf(i, actId).map(x => ({...x, res: this.helperResult(i, x.pid, x.slotIdx)}));
		const r = R.resolveAssistedCheck({primary: {total: roll?.total ?? null, nat: roll?.nat ?? null}, helpers: helpers.map(x => ({total: x.slot.total, nat: x.slot.nat, dc: x.res.dc, tier: x.res.tier})), dc: d.dc});
		const waiting = (roll?.total == null ? 1 : 0) + helpers.filter(x => x.slot.total == null).length;
		return {primary, helpers, dc: d.dc, total: r.total, mod: r.mod, key: r.key, pending: r.pending, tracking: !!d.tracking, anyRolled: roll?.total != null || helpers.some(x => x.slot.total != null), waiting};
	}
	/** Make this slot the job's Primary; the others on the job become helpers. */
	setPrimary (i, pid, k) {
		const sl = this.slots(i, pid)[k];
		if (!sl || !this.assistMode(i, sl.activity)) return null;
		const cur = this.primaryOf(i, sl.activity);
		if (cur && cur.pid === pid && cur.slotIdx === k) return null;
		return this._do(`${this._short(pid)} leads ${ACT_LABEL(sl.activity, this.campish(i))}`, s => {
			const seg = i === "camp" ? s.camp : s.segments[i];
			for (const arr of Object.values(seg.slots)) for (const x of arr) if (x?.activity === sl.activity) delete x.lead;
			seg.slots[pid][k].lead = true;
			return true;
		});
	}
	/** The DM's Secondary DC for a job (null = the usual DC − 5). */
	setAssistDc (i, actId, dc) {
		const v = dc == null || dc === "" || Number.isNaN(Number(dc)) ? null : Math.max(1, Math.min(40, Math.round(Number(dc))));
		if ((this.seg(i)?.assistDc?.[actId] ?? null) === v) return null;
		return this._do(v == null ? "Helper DC back to normal" : `Helper DC ${v}`, s => {
			const seg = i === "camp" ? s.camp : s.segments[i];
			seg.assistDc ||= {};
			if (v == null) delete seg.assistDc[actId]; else seg.assistDc[actId] = v;
			return true;
		});
	}
	/** Camp: add or remove a helper on the fire. Helping uses one of the hero's camp actions. */
	toggleFireHelper (pid) {
		const c = this.s.camp;
		if (!c.fire?.by || c.fire.by === pid) return null;
		const k = this.slots("camp", pid).findIndex(sl => sl?.activity === "campfire");
		if (k >= 0) return this.assign("camp", pid, k, null);
		return this.assignNext("camp", pid, "campfire");
	}

	/* --- Risk ledger --- */
	/**
	 * Risk entries a single segment (or camp) contributes, each labelled. A lit fire
	 * adds +1 (a plain failed fire still lights); guards never change Risk (they only decide surprise).
	 */
	segmentEntries (i) {
		const seg = this.seg(i);
		const out = [];
		if (!seg || seg.dropped) return out;
		const where = i === "camp" ? "Camp" : seg.name;
		const w = this.weatherAt(i);
		if (!this.campish(i)) {
			if (w.travelRisk) out.push({where, label: `${w.label} · Travel segment`, value: w.travelRisk, kind: "weather"});
			if (w.fastRisk && this.cond(i).pace === "fast") out.push({where, label: `${w.label} · Fast travel`, value: w.fastRisk, kind: "weather"});
		} else if (w.fireFailRisk && ["fail", "critFail"].includes(this.fireAt(i).outcome?.key)) {
			out.push({where, label: `${w.label} · Campfire failed`, value: w.fireFailRisk, kind: "weather"});
		}
		if (i === "camp" && seg.waterDrank === false) {
			const heat = this.heatWeather();
			if (heat) out.push({where, label: `${heat.label} · Party did not drink`, value: heat.noWaterRisk, kind: "weather"});
		}
		if (i === "camp") {
			const fo = this.fireOutcome();
			if (this.s.camp.campfire && fo?.key !== "critFail") out.push({where, label: "Campfire is lit", value: 1, kind: "setup"});
			if (fo?.key === "critFail") out.push({where, label: `${this._short(this.s.camp.fire.by)} · Campfire — flare and smoke`, value: FIRE_DEF.rmOnCritFail, kind: "roll"});
		}
		if (this.isRest(i)) { const f = this.fireAt(i); if (f.set && f.lit) out.push({where, label: "A fire is lit", value: 1, kind: "setup"}); }
		const groups = {};
		for (const [pid, arr] of Object.entries(seg.slots)) arr.forEach((sl, k) => { if (sl?.activity) (groups[sl.activity] ||= []).push({pid, k, sl}); });
		for (const [actId, list] of Object.entries(groups)) {
			const def = this.actDef(i, actId);
			if (!def) continue;
			if (i === "camp" && actId === "campfire") continue; // fire helpers: the fire's own entries above
			const {dc, impossible, tracking} = this.dc(i, actId, list[0].sl);
			if (impossible) continue;
			if (def.rmAlways) for (const {pid} of list) out.push({where, label: `${this._short(pid)} · ${def.label} (always)`, value: def.rmAlways, kind: "always"});
			if (dc == null || tracking) continue;
			if (this.assistMode(i, actId)) {
				const r = this.resolved(i, actId);
				if (!r || r.pending) continue; // one result for the job, once every assigned roll is in
				const names = [r.primary, ...r.helpers].map(x => this._short(x.pid)).join(" & ");
				const v = R.rmDeltaForOutcome(def, r.key, {perPlayerCount: def.critSuccessPerPlayer ? list.length : 1});
				const word = `${OUTCOME[r.key].label}${r.helpers.length ? ` (${r.helpers.length} helper${r.helpers.length > 1 ? "s" : ""} ${signed(r.mod)})` : ""}`;
				if (v || def.rmOnSuccess || def.rmOnFail || def.rmOnCritFail || def.rmOnCritSuccess) out.push({where, label: `${names} · ${def.label} — ${word}`, value: v, kind: "roll"});
				continue;
			}
			const participantSlots = list.map(({sl}) => sl.total == null ? {rollNum: null, total: null} : {
				rollNum: sl.total,
				total: sl.total,
				critOverride: sl.nat === 20 && sl.total >= dc ? "critSuccess" : sl.nat === 1 && sl.total < dc ? "critFail" : null,
			});
			const v = R.computeActivityGroupRm({actDef: def, dc, isTotalMode: true, participantSlots});
			const rolled = list.filter(x => x.sl.total != null);
			if (!rolled.length) continue;
			const names = list.map(x => this._short(x.pid)).join(" & ");
			let word;
			if (list.length > 1 && rolled.length === list.length) word = `${OUTCOME[R.evaluateGroupCheck(rolled.map(x => x.sl.total >= dc))].label} (group)`;
			else if (list.length > 1) word = `${rolled.length}/${list.length} rolled`;
			else word = OUTCOME[this.outcome(i, list[0].pid, list[0].k).key].label;
			if (v || def.rmOnSuccess || def.rmOnFail || def.rmOnCritFail || def.rmOnCritSuccess) out.push({where, label: `${names} · ${def.label} — ${word}`, value: v, kind: "roll"});
		}
		if (i !== "camp" && seg.stealth?.on && this.stealthAvailable(i)) {
			const g = this.stealthGroup(i);
			if (g.outcome && g.complete) out.push({where, label: `Party stealth — ${OUTCOME[g.outcome].label}`, value: g.rm, kind: "roll"});
		}
		for (const m of this.s.rmManual.filter(m => m.at === (i === "camp" ? "camp" : `seg:${i}`))) out.push({where, label: m.label, value: m.value, kind: m.kind || "manual", id: m.id});
		return out;
	}
	/** Every entry for the day up to and including the active step. */
	ledger () {
		const out = [];
		if (this.isDawn) return out;
		const last = this.isCamp ? this.s.segments.length - 1 : this.s.cursor;
		for (let i = 0; i <= last; i++) out.push(...this.segmentEntries(i));
		if (this.isCamp) out.push(...this.segmentEntries("camp"));
		return out;
	}
	rmNow () { return this.ledger().reduce((a, e) => a + e.value, 0); }
	/** Risk at the start of step i (end of all earlier steps). */
	rmBefore (i) {
		let total = 0;
		const last = i === "camp" ? this.s.segments.length - 1 : i - 1;
		for (let j = 0; j <= last; j++) total += this.segmentEntries(j).reduce((a, e) => a + e.value, 0);
		return total;
	}
	rmThrough (i) { return this.rmBefore(i) + this.segmentEntries(i).reduce((a, e) => a + e.value, 0); }
	nudgeRisk (delta, label = null) {
		if (this.isDawn) return null;
		const at = this.isCamp ? "camp" : `seg:${this.s.cursor}`;
		return this._do(`Risk ${signed(delta)}`, s => {
			s.rmManual.push({id: this._uid(), at, value: delta, label: label || "DM adjustment", kind: "manual"});
		});
	}
	removeManual (id) { return this._do("Remove adjustment", s => { s.rmManual = s.rmManual.filter(m => m.id !== id); }); }

	/* --- Party sneak: a slow-pace group Stealth check with a pass/fail tally --- */
	stealthAvailable (i) { return i !== "camp" && !this.isRest(i) && this.cond(i).pace === "slow"; }
	toggleStealth (i) { return this._do("Party stealth", s => { const st = s.segments[i].stealth; st.on = !st.on; }); }
	setStealthRoll (i, pid, total) {
		return this._do("Stealth roll", s => {
			const r = s.segments[i].stealth.rolls;
			if (total == null || Number.isNaN(total)) delete r[pid]; else r[pid] = total;
		});
	}
	rollStealthFor (i, pid) {
		if (!this.stealthAvailable(i)) return null;
		const r = this._d20(this.advantage(i, "stealth").mode);
		return this.setStealthRoll(i, pid, r.d20 + this.stealthBonus(i, pid));
	}
	stealthBonus (i, pid) { return R.getSkillBonusFromData(this.player(pid), "stealth") + (this.weatherAt(i).checks?.stealth?.bonus || 0); }
	stealthGroup (i) {
		const seg = this.seg(i);
		const dc = this.s.area.baseDc + (this.weatherAt(i).dcMod || 0);
		const entries = Object.entries(seg.stealth.rolls);
		const passes = entries.filter(([, t]) => t >= dc).length;
		const outcome = R.evaluateGroupCheck(entries.map(([, t]) => t >= dc));
		const complete = entries.length >= this.players.length;
		return {dc, outcome, complete, rm: outcome && complete ? STEALTH_RM[outcome] : 0, count: entries.length, of: this.players.length, passes, fails: entries.length - passes};
	}

	/* --- Risk roll --- */
	rollRisk (i, typedD12 = null) {
		if (i === "camp" && this.needsWaterDecision()) return null;
		const cond = this._frozenCond(i);
		const d12 = typedD12 ?? this._dice(12);
		const rm = this.rmThrough(i);
		const total = d12 + rm;
		const range = R.classifyRiskRange(total, this.s.area.riskRanges);
		const shiftDie = Math.max(1, this.s.camp.guards.length);
		const shift = i === "camp" && range !== "empty" ? this._dice(shiftDie) - 1 : null;
		this._do(`Risk roll ${total}`, s => {
			const seg = i === "camp" ? s.camp : s.segments[i];
			seg.cond ||= cond;
			seg.risk = {d12, rm, total, range, by: typedD12 == null ? "auto" : "typed"};
			if (shift != null) Object.assign(seg.risk, {shiftDie, shift, shiftBy: "auto"});
			if (i === "camp") s.camp.nightAt = 0;
			seg.encounterResolved = false;
			s.log.unshift({t: `Day ${s.day} · ${i === "camp" ? "Camp" : seg.name}`, text: `Risk roll d12 ${d12} ${rm < 0 ? "\u2212" : "+"} Risk ${Math.abs(rm)} = ${total} → ${RANGE[range].label}`});
		});
		return this.seg(i).risk;
	}
	clearRisk (i) {
		return this._do("Clear risk roll", s => {
			const seg = this.seg(i);
			seg.risk = null;
			if (i === "camp" || seg.status === "active") seg.cond = null;
			if (i === "camp") s.camp.nightAt = 0;
		});
	}
	/** After an Intense result is played out: reset Risk to 0 via a visible ledger entry. */
	resolveEncounter (i) {
		const now = this.rmThrough(i);
		return this._do("Encounter resolved", s => {
			const seg = i === "camp" ? s.camp : s.segments[i];
			seg.encounterResolved = true;
			if (now) s.rmManual.push({id: this._uid(), at: i === "camp" ? "camp" : `seg:${i}`, value: -now, label: "Encounter resolved — Risk reset", kind: "reset"});
		});
	}
	/** Intense results not yet marked resolved, today. Camp entries name the watch it struck. */
	unresolvedEncounters () {
		const out = [];
		this.s.segments.forEach((seg, i) => {
			if (!seg.dropped && seg.risk?.range === "intense" && !seg.encounterResolved) out.push({at: `seg:${i}`, index: i, where: seg.name, total: seg.risk.total});
		});
		const c = this.s.camp;
		if (c.risk?.range === "intense" && !c.encounterResolved) {
			const ev = this.nightEvent();
			out.push({at: "camp", index: "camp", where: "Camp", total: c.risk.total, watch: ev?.watch.idx ?? null, watchLabel: ev?.watch.label ?? null, pid: ev?.pid ?? null});
		}
		return out;
	}

	/* --- advancing --- */
	/** Freeze conditions, apply forage, and move to the next segment (or camp). Never blocked by an encounter. */
	advance () {
		const i = this.s.cursor;
		const found = this._forageFound(i);
		const cond = this._frozenCond(i);
		return this._do(`Finish ${this.s.segments[i].name}`, s => {
			const seg = s.segments[i];
			seg.cond = cond;
			seg.status = "resolved";
			if (found.total) {
				s.forageFound += found.total;
				s.forageLog.push(...found.list.map(f => ({day: s.day, seg: i, who: f.pid, found: f.found})));
				s.log.unshift({t: `Day ${s.day} · ${seg.name}`, text: found.list.map(f => `${this._short(f.pid)} foraged ${f.found} ration${f.found > 1 ? "s" : ""}`).join(", ")});
			}
			let j = i + 1;
			while (j < s.segments.length && s.segments[j].dropped) j++;
			if (j < s.segments.length) { s.cursor = j; s.segments[j].status = "active"; this._applyPlannedWeather(s, j); } else { s.phase = "camp"; s.camp.status = "active"; }
		});
	}
	/**
	 * Weather planned ahead for an upcoming segment (`segments[i].plannedWeather`, a weather key). It becomes the
	 * day's weather when that segment begins; until then it only previews that segment's DC. `null` clears it.
	 */
	planSegmentWeather (i, key) {
		const seg = this.s.segments[i];
		if (!seg || seg.status !== "upcoming") return null;
		const k = key && this.weatherTypes()[key] ? key : null;
		return this._do(k ? `Plan ${seg.name}: ${this.wx(k).label}` : `Clear ${seg.name} weather plan`, s => {
			if (k) s.segments[i].plannedWeather = k; else delete s.segments[i].plannedWeather;
		});
	}
	_applyPlannedWeather (s, j) {
		const seg = s.segments[j];
		const k = seg?.plannedWeather;
		if (!k) return;
		delete seg.plannedWeather;
		if (k === s.weather) return;
		const w = this.wx(k);
		s.weather = k;
		s.log.unshift({t: `Day ${s.day} · ${seg.name}`, text: `Weather → ${w.label} (planned)`});
	}
	_forageFound (i) {
		const list = [];
		for (const {pid, slotIdx} of this.participants(i, "forage")) {
			const o = this.outcome(i, pid, slotIdx);
			if (!o) continue;
			if (o.key === "success") list.push({pid, found: this._dice(4)});
			if (o.key === "critSuccess") list.push({pid, found: this._dice(4) + (this.player(pid)?.profBonus || 2)});
		}
		return {list, total: list.reduce((a, f) => a + f.found, 0)};
	}
	/** Re-open a finished segment for corrections. Its frozen conditions are kept. */
	reopen (i) { return this._do(`Reopen ${this.s.segments[i].name}`, s => { s.segments[i].status = "reopened"; }); }
	closeReopened (i) { return this._do(`Close ${this.s.segments[i].name}`, s => { s.segments[i].status = "resolved"; }); }
	goTo (i) {
		if (i !== "camp" && (!this.s.segments[i] || this.s.segments[i].dropped)) return null;
		return this._do("Jump", s => {
			s.segments.forEach((seg, j) => {
				if (seg.status === "active") seg.status = (i === "camp" || j < i) ? "resolved" : "upcoming";
				if ((i === "camp" || j < i) && !seg.cond && !seg.dropped) seg.cond = this._frozenCond(j);
			});
			if (i === "camp") { s.phase = "camp"; s.camp.status = "active"; return; }
			s.phase = "journey"; s.cursor = i; s.segments[i].status = "active"; s.camp.status = "upcoming";
			this._applyPlannedWeather(s, i);
		});
	}

	/* --- pace & weather (apply to the active step onward only) --- */
	setPace (pace) {
		if (!Object.hasOwn(PACE, pace) || this.conditionsLocked || R.weatherPace(this.wx(this.s.weather), pace) !== pace) return null;
		return this._do(`Pace → ${PACE[pace].label}`, s => {
			s.pace = pace;
			s.log.unshift({t: `Day ${s.day} · ${this._where()}`, text: `Pace set to ${PACE[pace].label} (finished segments unchanged)`});
			return true;
		});
	}
	setWeather (key) {
		if (!Object.hasOwn(this.weatherTypes(), key) || this.conditionsLocked) return null;
		const w = this.wx(key);
		return this._do(`Weather → ${w.label}`, s => {
			s.weather = key;
			s.log.unshift({t: `Day ${s.day} · ${this._where()}`, text: `Weather → ${w.label}`});
			return true;
		});
	}
	/** A weather type by key: the DM's custom types first, then the built-ins; unknown keys read as Clear. */
	wx (key) {
		const w = this.s.customWeather.find(w => w.key === key);
		if (!w) return Object.hasOwn(WEATHER, key) ? WEATHER[key] : WEATHER.clear;
		const template = Object.hasOwn(WEATHER, w.template) ? WEATHER[w.template] : null;
		if (!template) return w;
		return {...template,
			...w,
			intensity: w.intensity || template.intensity,
			dcMod: (template.dcMod || 0) + w.dcMod,
			rmMod: (template.rmMod || 0) + w.rmMod,
			paceRestrict: template.paceRestrict || (w.paceRestrict && R.weatherPace(template, w.paceRestrict)),
			effects: [...template.effects, ...w.effects]};
	}
	/** Every weather type the DM can pick: built-ins, then custom ones. Keyed by weather key. */
	weatherTypes () {
		return {...WEATHER, ...Object.fromEntries(this.s.customWeather.map(w => [w.key, this.wx(w.key)]))};
	}
	/** The table rolled for weather: the area's own rows if the DM edited them, otherwise its preset. */
	weatherTable () {
		const own = this.s.area.weatherTable;
		if (Array.isArray(own) && own.some(r => r.weight > 0)) return own.filter(r => r.weight > 0);
		return R.WEATHER_TABLE_PRESETS[this.s.area.weatherTablePreset]?.table || R.DEFAULT_WEATHER_TABLE();
	}
	/** Pick a preset table; this drops any hand-edited rows. */
	setWeatherPreset (preset) {
		if (!R.WEATHER_TABLE_PRESETS[preset]) return;
		return this._do(`Weather table → ${R.WEATHER_TABLE_PRESETS[preset].label}`, s => {
			s.area.weatherTablePreset = preset;
			delete s.area.weatherTable;
		});
	}
	/** Replace the weather table with hand-edited rows ({weatherKey, weight}); an empty list returns to the preset. */
	setWeatherTable (rows) {
		const types = this.weatherTypes();
		const clean = (rows || [])
			.filter(r => types[r.weatherKey])
			.map(r => ({weatherKey: r.weatherKey, weight: Math.max(0, Math.min(99, Math.round(Number(r.weight) || 0)))}));
		return this._do("Weather table", s => {
			if (clean.length) s.area.weatherTable = clean;
			else delete s.area.weatherTable;
		});
	}
	/**
	 * Add or update a custom weather type. Returns its key.
	 * @param {{key?:string, label:string, template?:string, intensity?:string, icon?:string, dcMod?:number, rmMod?:number, paceRestrict?:string|null, effects?:string[]}} def
	 */
	saveCustomWeather (def) {
		const label = String(def?.label || "").trim();
		if (!label) return null;
		const key = def.key && !WEATHER[def.key] ? def.key : `custom-${this._uid()}`;
		const w = {
			key,
			label,
			icon: String(def.icon || "").trim() || (Object.hasOwn(WEATHER, def.template) ? WEATHER[def.template].icon : "\u2753"),
			...(Object.hasOwn(WEATHER, def.template) ? {template: def.template} : {}),
			...(R.WEATHER_INTENSITIES.includes(def.intensity) ? {intensity: def.intensity} : {}),
			dcMod: Math.max(-10, Math.min(10, Math.round(Number(def.dcMod) || 0))),
			rmMod: Math.max(-5, Math.min(5, Math.round(Number(def.rmMod) || 0))),
			paceRestrict: PACE[def.paceRestrict] ? def.paceRestrict : null,
			effects: (def.effects || []).map(x => String(x).trim()).filter(Boolean),
			custom: true,
		};
		this._do(`Weather type: ${label}`, s => {
			const at = s.customWeather.findIndex(x => x.key === key);
			if (at >= 0) s.customWeather[at] = w; else s.customWeather.push(w);
		});
		return key;
	}
	/** Remove a custom weather type; today's weather and table rows that used it fall back to Clear / drop out. */
	removeCustomWeather (key) {
		const w = this.s.customWeather.find(x => x.key === key);
		if (!w) return;
		return this._do(`Remove weather type: ${w.label}`, s => {
			s.customWeather = s.customWeather.filter(x => x.key !== key);
			if (s.weather === key) s.weather = "clear";
			for (const seg of s.segments) if (seg.plannedWeather === key) delete seg.plannedWeather;
			if (s.area.weatherTable) {
				s.area.weatherTable = s.area.weatherTable.filter(r => r.weatherKey !== key);
				if (!s.area.weatherTable.length) delete s.area.weatherTable;
			}
		});
	}
	rollWeatherKey () {
		const t = this.weatherTable();
		const sum = t.reduce((a, r) => a + r.weight, 0);
		let x = this._rng() * sum;
		for (const r of t) { x -= r.weight; if (x < 0) return r.weatherKey; }
		return t[0].weatherKey;
	}
	rollWeather () { return this.setWeather(this.rollWeatherKey()); }

	/* --- camp --- */
	toggleCampfire () { return this._do("Campfire", s => { s.camp.campfire = !s.camp.campfire; }); }
	setSite (text) { return this._do("Camp site", s => { s.camp.site = text; }); }
	toggleGuard (pid) {
		return this._do("Watch order", s => {
			const c = s.camp; const g = c.guards;
			c.watchMates ||= {};
			const lead = Object.keys(c.watchMates).find(l => c.watchMates[l].includes(pid));
			if (lead) {
				c.watchMates[lead] = c.watchMates[lead].filter(x => x !== pid);
				if (!c.watchMates[lead].length) delete c.watchMates[lead];
				return;
			}
			const k = g.indexOf(pid);
			if (k < 0) { g.push(pid); return; }
			/* The watch keeps its place: the next guard on it takes over. */
			const mates = c.watchMates[pid] || [];
			delete c.watchMates[pid];
			if (mates.length) {
				g[k] = mates[0];
				if (mates.length > 1) c.watchMates[mates[0]] = mates.slice(1);
			} else g.splice(k, 1);
		});
	}
	/** Put a hero on an existing watch beside its guard (same hours, no new watch). Guarding costs no action. */
	joinWatch (pid, lead) {
		const c = this.s.camp;
		if (!c.guards.includes(lead) || pid === lead || this.watchPids(lead).includes(pid)) return null;
		return this._do(`${this._short(pid)} shares ${this._short(lead)}'s watch`, s => {
			const cc = s.camp;
			cc.watchMates ||= {};
			const was = Object.keys(cc.watchMates).find(l => cc.watchMates[l].includes(pid));
			if (was) { cc.watchMates[was] = cc.watchMates[was].filter(x => x !== pid); if (!cc.watchMates[was].length) delete cc.watchMates[was]; }
			const k = cc.guards.indexOf(pid);
			if (k >= 0) {
				const mates = cc.watchMates[pid] || [];
				delete cc.watchMates[pid];
				if (mates.length) { cc.guards[k] = mates[0]; if (mates.length > 1) cc.watchMates[mates[0]] = mates.slice(1); } else cc.guards.splice(k, 1);
			}
			(cc.watchMates[lead] ||= []).push(pid);
			return true;
		});
	}
	/** Every guard on a watch, its first guard first. */
	watchPids (lead) { return [lead, ...(this.s.camp.watchMates?.[lead] || [])]; }
	/** Every hero on watch tonight, in watch order. */
	allGuards () { return this.s.camp.guards.flatMap(l => this.watchPids(l)); }
	isGuard (pid) { return this.allGuards().includes(pid); }
	/** The watch a guard is on ({lead, idx}) or null. */
	watchOf (pid) {
		const g = this.s.camp.guards;
		const idx = g.findIndex(l => this.watchPids(l).includes(pid));
		return idx < 0 ? null : {lead: g[idx], idx};
	}
	moveGuard (pid, dir) {
		return this._do("Watch order", s => {
			const g = s.camp.guards; const k = g.indexOf(pid); const j = k + dir;
			if (k < 0 || j < 0 || j >= g.length) return;
			[g[k], g[j]] = [g[j], g[k]];
		});
	}
	_campDc (def) {
		const {pace} = this.cond("camp");
		return R.computeEffectiveDc({activityId: def.id,
			actDef: def,
			activities: this.s.camp.slots,
			allPlayers: this.players,
			pace,
			baseDc: this.s.area.baseDc,
			weatherPreset: this.weatherAt("camp"),
			campfireActive: this.s.camp.campfire,
			isCamp: true});
	}
	_classify (roll, dc) {
		if (!roll || roll.total == null || dc == null) return null;
		const pass = roll.total >= dc;
		return {key: roll.nat === 20 && pass ? "critSuccess" : roll.nat === 1 && !pass ? "critFail" : pass ? "success" : "fail", dc};
	}
	/* fire */
	fireDc () { return this._campDc(FIRE_DEF); }
	fireBonus (pid) { return R.computeActivityBonus(this.player(pid), FIRE_DEF, {}); }
	fireOutcome () {
		const c = this.s.camp;
		if (!c.fire.by) return null;
		if (this.assistMode("camp", "campfire")) {
			const r = this.resolved("camp", "campfire");
			return r && !r.pending ? {key: r.key, dc: r.dc, total: r.total, mod: r.mod} : null;
		}
		return this._classify(c.fire.roll, this.fireDc().dc);
	}
	/** Who builds the fire (null = no fire tonight). Choosing a keeper lights it. Without a fire there is nobody to help. */
	setFireKeeper (pid) {
		return this._do(pid ? `${this._short(pid)} builds the fire` : "No campfire", s => {
			s.camp.fire = {by: pid || null, roll: null, none: !pid}; s.camp.campfire = !!pid;
			this._dropFireHelpers(s, pid ? [pid] : null);
			if (pid) this._trimSlots(s.camp, "camp", pid); // building the fire uses one of their camp actions
		});
	}
	/** Remove fire-helper slots: everyone's (no fire), or only the listed heroes'. */
	_dropFireHelpers (s, only = null) {
		for (const [pid, arr] of Object.entries(s.camp.slots)) {
			if (only && !only.includes(pid)) continue;
			s.camp.slots[pid] = arr.filter(sl => sl?.activity !== "campfire");
			if (!s.camp.slots[pid].length) delete s.camp.slots[pid];
		}
	}
	/** Back to "not decided yet". */
	clearFireChoice () { return this._do("Campfire undecided", s => { s.camp.fire = {by: null, roll: null, none: false}; s.camp.campfire = false; this._dropFireHelpers(s); }); }
	/** Cook without a lit fire, for an ability or item that allows it. Per step: camp or a rest stop index. */
	setCookNoFire (on, reason = "", i = "camp") {
		return this._do(on ? "Cook without fire" : "Cook needs a fire again", s => {
			const v = {on: !!on, reason: on ? reason : ""};
			if (i === "camp") s.camp.cookNoFire = v; else s.segments[i].cookNoFire = v;
		});
	}
	rollFire () {
		const c = this.s.camp;
		if (!c.fire.by) return null;
		const r = this._d20(null); const b = this.fireBonus(c.fire.by).total;
		return this._do("Campfire roll", s => { s.camp.fire.roll = {mode: "auto", ...r, total: r.d20 + b}; });
	}
	setFireTotal (total, nat = null) {
		return this._do(`Campfire total ${total ?? "cleared"}`, s => { s.camp.fire.roll = total == null || Number.isNaN(total) ? null : {mode: "typed", d20: null, dice: null, total, nat}; });
	}
	/** Plain-language state of the fire for the camp header. */
	fireState () {
		const c = this.s.camp; const o = this.fireOutcome();
		const ov = c.cookNoFire?.on;
		if (!c.fire.by && !c.campfire) {
			return c.fire.none
				? {lit: false, none: true, tone: "neutral", text: ov ? "No campfire tonight — Cook goes ahead anyway (override)" : "No campfire tonight — Cook needs one"}
				: {lit: false, undecided: true, tone: "neutral", text: "Campfire not decided yet — pick who builds it, or no fire"};
		}
		if (!c.fire.by) return {lit: c.campfire, tone: "neutral", text: "Campfire lit"};
		const who = this._short(c.fire.by);
		if (!o) return {lit: true, tone: "neutral", text: `${who} is building the fire — roll Survival or Nature`};
		return {lit: o.key !== "critFail",
			tone: OUTCOME[o.key].tone,
			key: o.key,
			text: {
				critSuccess: `${who}'s fire is excellent — Cook rolls with advantage`,
				success: `${who}'s fire burns all night`,
				fail: `${who}'s fire is lit but sputters out after an hour unless someone tends it`,
				critFail: `${who}'s fire flares and fails — smoke draws attention (+${FIRE_DEF.rmOnCritFail} Risk)`,
			}[o.key]};
	}
	/* guards: they roll after the Risk roll, one per watch, and only decide surprise */
	guardDc () { return this._campDc(GUARD_DEF); }
	guardBonus (pid) { return R.computeActivityBonus(this.player(pid), GUARD_DEF, {}); }
	guardAdvantage () {
		const {adv, dis} = this.advantage("camp", "guard");
		for (const [pid, arr] of Object.entries(this.s.camp.slots)) arr.forEach((sl, k) => { if (sl.activity === "scout" && this.outcome("camp", pid, k)?.key === "critSuccess") adv.push(`${this._short(pid)}'s critical scouting`); });
		return {mode: adv.length && !dis.length ? "adv" : dis.length && !adv.length ? "dis" : null, adv, dis};
	}
	guardOutcome (pid) { const c = this.s.camp; return this.isGuard(pid) ? this._classify(c.guardRolls[pid], this.guardDc().dc) : null; }
	/**
	 * A watch's result. One guard: their own roll, as always. Several guards on one watch make a group check once all
	 * have rolled: all pass = critical success, all fail = critical failure, at least half pass = success, else failure.
	 */
	watchOutcome (lead) {
		const pids = this.watchPids(lead);
		if (pids.length === 1) return this.guardOutcome(lead);
		const rolls = pids.map(p => this.s.camp.guardRolls[p]);
		if (rolls.some(r => r?.total == null)) return null;
		const dc = this.guardDc().dc;
		const passes = rolls.map(r => r.total >= dc);
		return {key: R.evaluateGroupCheck(passes), dc, group: true, passes: passes.filter(Boolean).length, of: pids.length};
	}
	_guardRoll (pid, mode = this.guardAdvantage().mode) { const r = this._d20(mode); return {mode: "auto", ...r, total: r.d20 + this.guardBonus(pid).total}; }
	rollGuard (pid) {
		const roll = this._guardRoll(pid);
		return this._do(`${this._short(pid)}'s watch roll`, s => { s.camp.guardRolls[pid] = roll; });
	}
	setGuardTotal (pid, total, nat = null) {
		return this._do(`${this._short(pid)} watch total ${total ?? "cleared"}`, s => {
			if (total == null || Number.isNaN(total)) delete s.camp.guardRolls[pid]; else s.camp.guardRolls[pid] = {mode: "typed", d20: null, dice: null, total, nat};
		});
	}
	/* The night is played one watch at a time: only the current watch's guard rolls. */
	nightAt () { return Math.min(this.s.camp.nightAt || 0, this.s.camp.guards.length); }
	nightDone () { return !!this.s.camp.risk && this.nightAt() >= this.s.camp.guards.length; }
	/** The watch the night has reached (null before the Risk roll or once dawn comes). */
	curWatch () { if (!this.s.camp.risk || this.nightDone()) return null; return this.watches()[this.nightAt()]; }
	/** Step to the next watch. Never blocked: an unresolved Intense event stays flagged instead. */
	nextWatch () {
		const at = this.nightAt(); const n = this.s.camp.guards.length;
		if (!this.s.camp.risk || at >= n) return null;
		return this._do(at + 1 >= n ? "Dawn comes" : `On to watch ${at + 2}`, s => { s.camp.nightAt = at + 1; });
	}
	/** Shortcut: roll every watch still to come and end the night. Returns how many guards rolled. */
	finishNight () {
		const n = this.s.camp.guards.length; const at = this.nightAt();
		if (!this.s.camp.risk) return 0;
		const mode = this.guardAdvantage().mode;
		const rolls = this.s.camp.guards.slice(at).flatMap(l => this.watchPids(l)).filter(pid => !this.s.camp.guardRolls[pid]).map(pid => [pid, this._guardRoll(pid, mode)]);
		this._do("Roll the rest of the night", s => {
			for (const [pid, roll] of rolls) s.camp.guardRolls[pid] = roll;
			s.camp.nightAt = n;
		});
		return rolls.length;
	}
	/** The night (10 pm – 6 am) split evenly between guards, in watch order. */
	watches () {
		const g = this.s.camp.guards; const n = Math.max(1, g.length); const start = 22 * 60; const len = (8 * 60) / n;
		const fmt = (m) => { m = Math.round(m) % (24 * 60); const hh = Math.floor(m / 60); const mm = m % 60; const h12 = ((hh + 11) % 12) + 1; return `${h12}${mm ? `:${String(mm).padStart(2, "0")}` : ""} ${hh < 12 ? "am" : "pm"}`; };
		const r = this.s.camp.risk;
		const eventIdx = r && r.range !== "empty" ? Math.min(r.shift ?? 0, n - 1) : null;
		const unresolved = r?.range === "intense" && !this.s.camp.encounterResolved;
		const flag = (idx) => (idx === eventIdx ? {event: true, unresolved} : {});
		if (!g.length) return [{idx: 0, pid: null, unwatched: true, from: fmt(start), to: fmt(start + 480), label: `${fmt(start)}–${fmt(start + 480)}`, n: 1, ...flag(0)}];
		return g.map((pid, idx) => {
			const from = fmt(start + idx * len); const to = fmt(start + (idx + 1) * len);
			return {idx, pid, pids: this.watchPids(pid), from, to, label: `${from}–${to}`, outcome: this.watchOutcome(pid), n, ...flag(idx)};
		});
	}
	/** Pick which watch the night's event lands in (the DM rolled it at the table). */
	setNightShift (idx) { return this._do("Night event watch", s => { if (s.camp.risk) { s.camp.risk.shift = idx; s.camp.risk.shiftBy = "typed"; } }); }
	rerollNightShift () {
		if (!this.s.camp.risk) return null;
		const n = Math.max(1, this.s.camp.guards.length); const shift = this._dice(n) - 1;
		return this._do("Reroll night watch", s => { Object.assign(s.camp.risk, {shiftDie: n, shift, shiftBy: "auto"}); });
	}
	/** When the night Risk roll is not Quiet: which watch it hits and what that guard's roll means. */
	nightEvent () {
		const r = this.s.camp.risk;
		if (!r || r.range === "empty") return null;
		const ws = this.watches();
		const w = ws.find(x => x.event) || ws[0];
		const o = w.pid ? this.watchOutcome(w.pid) : null;
		const pids = w.pid ? this.watchPids(w.pid) : [];
		const who = w.pid ? pids.map(p => this._short(p)).join(" & ") : null;
		const many = pids.length > 1;
		const reached = !!w.unwatched || this.nightAt() >= w.idx;
		let text, tone;
		if (!w.pid) { text = "No one is on watch — the party is surprised."; tone = "danger"; } else if (!reached) { text = `It comes during watch ${w.idx + 1} — ${who}'s watch.`; tone = "neutral"; } else if (!o) { text = `Waiting for ${who}'s Perception…`; tone = "neutral"; } else {
			({text, tone} = {
				critSuccess: {text: `${who} ${many ? "spot" : "spots"} it early — the party gains advantage on initiative.`, tone: "info-strong"},
				success: {text: `${who} ${many ? "spot" : "spots"} it in time — the party is not surprised.`, tone: "info"},
				fail: {text: `${who} ${many ? "miss" : "misses"} it — the party is surprised.`, tone: "neutral"},
				critFail: {text: `${who} ${many ? "are" : "is"} asleep — enemies get a free round.`, tone: "danger"},
			}[o.key]);
		}
		return {
			range: r.range,
			watch: w,
			die: w.n,
			rolledShift: (r.shift ?? 0) + 1,
			by: r.shiftBy || "auto",
			pid: w.pid,
			outcome: o,
			text,
			tone,
			pending: reached && !!w.pid && !o,
			reached,
			unresolved: r.range === "intense" && !this.s.camp.encounterResolved,
		};
	}

	/* --- Dawn + rest stops --- */
	get dawn () { return this.s.dawn || {route: ""}; }
	setDawnRoute (text) { return this._do("Today's route", s => { s.dawn = {...(s.dawn || {}), route: text}; }); }
	/** Leave Dawn: open the first step of the day that isn't lost to rest stops. */
	startDay () {
		if (!this.isDawn) return null;
		return this._do(`Start Day ${this.s.day}`, s => {
			let j = 0;
			while (s.segments[j]?.dropped) j++;
			s.phase = "journey";
			s.log.unshift({t: `Day ${s.day}`, text: `Set out${s.dawn?.route ? ` — ${s.dawn.route}` : ""} at ${PACE[this.cond(s.cursor).pace].label} pace`});
			if (j < s.segments.length) { s.cursor = j; s.segments[j].status = "active"; this._applyPlannedWeather(s, j); } else { s.phase = "camp"; s.camp.status = "active"; }
		});
	}
	_restSeg () { return {...newSegment("Rest stop"), kind: "rest", cookNoFire: {on: false, reason: ""}}; }
	/** A rest stop can go before any travel segment that hasn't started yet. */
	canAddRestAt (j) {
		if (this.isCamp) return false;
		const t = this.s.segments[j];
		if (!t || t.kind === "rest" || t.dropped || t.status !== "upcoming") return false;
		return this.isDawn || j > this.s.cursor;
	}
	canRemoveRest (j) { const t = this.s.segments[j]; return !!t && t.kind === "rest" && t.status === "upcoming"; }
	/** Every 3 rest stops cost one travel segment: the last travel segment still to come is lost. */
	_recomputeDrops (s) {
		const rests = s.segments.filter(x => x.kind === "rest").length;
		const upcoming = s.segments.filter(x => x.kind !== "rest" && x.status === "upcoming");
		upcoming.forEach(x => { x.dropped = false; });
		upcoming.slice(Math.max(0, upcoming.length - Math.floor(rests / 3))).forEach(x => { x.dropped = true; });
	}
	_shiftManual (s, j, by) {
		for (const m of s.rmManual) { const k = /^seg:(\d+)$/.exec(m.at); if (k && +k[1] >= j) m.at = `seg:${+k[1] + by}`; }
	}
	addRestStop (j) {
		if (!this.canAddRestAt(j)) return null;
		const before = this.s.segments[j].name;
		return this._do(`Rest stop before ${before}`, s => {
			s.segments.splice(j, 0, this._restSeg());
			this._shiftManual(s, j, 1);
			if (!this.isDawn && s.cursor >= j) s.cursor++;
			this._recomputeDrops(s);
			const lost = s.segments.filter(x => x.dropped).map(x => x.name);
			s.log.unshift({t: `Day ${s.day}`, text: `Rest stop added before ${before}${lost.length ? ` — ${lost.join(", ")} lost` : ""}`});
			return true;
		});
	}
	removeRestStop (j) {
		if (!this.canRemoveRest(j)) return null;
		return this._do("Remove rest stop", s => {
			s.segments.splice(j, 1);
			this._shiftManual(s, j + 1, -1);
			if (!this.isDawn && s.cursor > j) s.cursor--;
			this._recomputeDrops(s);
			return true;
		});
	}
	restInfo () {
		const segs = this.s.segments;
		const count = segs.filter(x => x.kind === "rest").length;
		const upcoming = segs.filter(x => x.kind !== "rest" && !x.dropped && x.status === "upcoming");
		return {count,
			lost: Math.floor(count / 3),
			untilLoss: 3 - (count % 3),
			nextLoss: upcoming.at(-1)?.name || null,
			dropped: segs.filter(x => x.dropped).map(x => x.name),
			hoursLost: count * (8 / 9)};
	}
	/** Rough day's distance: 8 travel hours in three segments; each rest stop costs a third of one. */
	travelPlan () {
		const MPH = {slow: 2, normal: 3, fast: 4}; const H = 8 / 3;
		const miles = (j) => H * MPH[this.speedPace(j)];
		let full = 0; let now = 0; let lastLive = null;
		this.s.segments.forEach((x, j) => { if (x.kind === "rest") return; full += miles(j); if (!x.dropped) { now += miles(j); lastLive = j; } });
		const part = this.restInfo().count % 3;
		if (part && lastLive != null) now -= part / 3 * miles(lastLive);
		return {miles: Math.round(now), fullMiles: Math.round(full), lost: Math.round(full - now)};
	}

	/* --- supplies --- */
	/** Heat encountered during play still matters if the weather clears before Camp. */
	heatWeather () {
		const steps = this.isDawn ? [] : this.s.segments.slice(0, this.isCamp ? undefined : this.s.cursor + 1);
		const current = this.isCamp ? this.weatherAt("camp") : this.wx(this.s.weather);
		return [current, ...steps.flatMap((seg, i) => seg.dropped ? [] : [this.weatherAt(i)])].find(w => w.noWaterRisk);
	}
	needsWaterDecision () { return this.isCamp && !!this.heatWeather() && this.s.camp.waterDrank == null && !this.s.camp.risk; }
	setWaterDrank (drank) {
		if (!this.isCamp || this.s.camp.risk || !this.heatWeather() || typeof drank !== "boolean" || drank === this.s.camp.waterDrank) return null;
		return this._do(drank ? "Party drank water" : "Party did not drink water", s => { s.camp.waterDrank = drank; return true; });
	}
	coldHazardAt (i) {
		if (!this.campish(i) || !this.weatherAt(i).needsFire) return false;
		return !["success", "critSuccess"].includes(this.fireAt(i).outcome?.key);
	}
	dailyNeed (item) {
		if (item.flat) return item.flat;
		const n = this.players.length * (item.perPerson || 0);
		return item.heatDoubles && this.heatWeather() ? n * 2 : n;
	}
	daysLeft (item) { const need = this.dailyNeed(item); return need ? Math.floor(item.count / need) : Infinity; }
	setSupply (id, count) { return this._do("Supplies", s => { const it = s.supplies.items.find(x => x.id === id); if (it) it.count = Math.max(0, count); }); }

	/* --- next action (the one thing to do now) --- */
	/**
	 * The suggested next step. A suggestion only: nothing here blocks advancing, the next watch or a new day.
	 * Camp order: fire → camp jobs → Risk roll → each watch's guard in turn → day's end.
	 */
	nextAction () {
		if (this.isDawn) return {kind: "startDay", where: "Dawn", text: `Plan Day ${this.s.day}, then start it`, hint: "Pace, weather, rest stops and supplies — then the first segment."};
		const i = this.activeIndex();
		const seg = this.seg(i);
		const where = i === "camp" ? "Camp" : seg.name;
		const fireSet = this.s.camp.fire?.by || this.s.camp.fire?.none;
		const assigned = Object.keys(seg.slots).length + (i === "camp" ? this.allGuards().length + (fireSet ? 1 : 0) : 0);
		const restNext = () => { let j = i + 1; while (this.s.segments[j]?.dropped) j++; return this.s.segments[j]?.name || "Camp"; };
		const encounter = {kind: "encounter", where, text: "Run the encounter", hint: "When it's over, mark it resolved to reset Risk to 0."};
		if (this.isRest(i) && !assigned) return {kind: "advance", where, text: "Finish the rest stop", hint: `Nobody has a job — the party just rests. On to ${restNext()}.`};
		if (!assigned && i !== "camp") return {kind: "assign", where, text: `Who does what this ${where.toLowerCase()}?`, hint: i > 0 ? "Press C to copy last segment's jobs." : "Pick an activity for each hero."};
		if (!assigned) return {kind: "assign", where, text: "What does everyone do at camp?", hint: "Set the campfire and watch order, then assign activities."};
		if (i !== "camp" && seg.risk?.range === "intense" && !seg.encounterResolved) return {...encounter, canContinue: true};
		if (i === "camp" && this.s.camp.fire?.by && !this.s.camp.fire.roll) return {kind: "fire", where, pid: this.s.camp.fire.by, text: `${this._short(this.s.camp.fire.by)} builds the fire`, hint: "Survival or Nature — it decides whether Cook can happen."};
		const pending = [];
		for (const [pid, arr] of Object.entries(seg.slots)) {
			arr.forEach((sl, k) => {
				if (sl.total == null && this.needsRoll(i, sl) && !this.dc(i, sl.activity, sl).impossible) pending.push({pid, k, sl});
			});
		}
		const unassigned = this.players.filter(p => !seg.slots[p.id] && this.jobCapacity(i, p.id) > 0 && !(i !== "camp" && seg.banter?.[p.id]));
		if (pending.length) {
			const p = pending[0];
			return {kind: "roll", where, pid: p.pid, slotIdx: p.k, text: `${this._short(p.pid)}'s ${ACT_LABEL(p.sl.activity, this.campish(i))} check`, hint: `${pending.length} roll${pending.length > 1 ? "s" : ""} left${unassigned.length ? ` · ${unassigned.length} hero${unassigned.length > 1 ? "es" : ""} idle` : ""}`, pending};
		}
		if (this.isRest(i)) return {kind: "advance", where, text: `Move on to ${restNext()}`, hint: `No Risk roll at a rest stop — its changes carry into ${restNext()}.`};
		if (i === "camp" && seg.risk && !this.nightDone()) {
			const w = this.curWatch(); const ev = this.nightEvent();
			const due = w.pids.find(p => !this.s.camp.guardRolls[p]);
			if (due) return {kind: "guard", where, pid: due, watch: w.idx, text: `${this._short(due)}'s watch`, hint: w.pids.length > 1 ? "Perception — the guards on this watch make one group check; it decides surprise." : "Perception — it decides whether the party is surprised if something comes."};
			if (ev && ev.watch.idx === w.idx && ev.unresolved) return {...encounter, watch: w.idx, canContinue: true, hint: "It struck during this watch. Mark it resolved to reset Risk to 0, or step on — it stays flagged."};
			return {kind: "watch", where, watch: w.idx, text: w.idx + 1 < w.n ? `On to watch ${w.idx + 2}` : "Dawn comes", hint: "The next guard takes over."};
		}
		if (this.needsWaterDecision()) return {kind: "water", where, text: "Did the party drink water?", hint: "Record the answer before rolling Night Risk."};
		if (!seg.risk) { const rm = this.rmThrough(i); return {kind: "risk", where, text: `Roll Risk for ${where}`, hint: `d12 ${rm < 0 ? "\u2212" : "+"} ${Math.abs(rm)} Risk`}; }
		if (seg.risk.range === "intense" && !seg.encounterResolved) return {...encounter, canContinue: true};
		if (i === "camp") return {kind: "newday", where, text: "End the day", hint: `Review the summary, then start Day ${this.s.day + 1}`};
		return {kind: "advance", where, text: `Move on to ${restNext()}`, hint: `Freezes ${where}'s pace and weather.`};
	}

	/* --- what everyone did --- */
	/**
	 * Every job at a step, one row per action, in party order (heroes who left the party last). At camp the fire comes
	 * first. `result` is an OUTCOME key, or null when it was not rolled or needs no roll.
	 * @returns {{pid:string, who:string, act:string, result:string|null}[]}
	 */
	jobsAt (i) {
		const seg = this.seg(i);
		if (!seg) return [];
		const out = [];
		if (i === "camp" && seg.fire?.by) out.push({pid: seg.fire.by, who: this._short(seg.fire.by), act: "Campfire", result: this.fireOutcome()?.key || null});
		const order = [...this._players.map(p => p.id), ...Object.keys(seg.slots).filter(pid => !this.player(pid))];
		for (const pid of order) {
			this.slots(i, pid).forEach((sl, k) => {
				if (!sl) return;
				const base = sl.activity === "custom" ? (sl.customName || "Custom") : ACT_LABEL(sl.activity, this.campish(i));
				const hr = this.helperResult(i, pid, k);
				if (hr) {
					const lead = this.primaryOf(i, sl.activity);
					out.push({pid, who: this._short(pid), act: `${base}, helping ${this._short(lead.pid)}`, result: hr.kind === "pending" ? null : signed(hr.mod)});
					return;
				}
				out.push({pid, who: this._short(pid), act: base, result: this.outcome(i, pid, k)?.key || null});
			});
		}
		return out;
	}
	/** The camp fire for the day's record — past tense, so an unrolled fire doesn't read as an instruction. */
	fireSummary () {
		const c = this.s.camp;
		if (c.fire.by && !this.fireOutcome()) return `${this._short(c.fire.by)} built the fire — not rolled`;
		if (!c.fire.by && !c.campfire && !c.fire.none) return "No campfire chosen";
		return this.fireState().text;
	}

	/* --- New Day --- */
	/** The day-end summary. Rolls (and caches) tomorrow's weather preview on first call. */
	daySummary () {
		const s = this.s;
		const nextWeather = this._previewWeather ??= this.rollWeatherKey();
		const used = {};
		for (const it of s.supplies.items) used[it.id] = it.id === "water" && s.camp.waterDrank === false ? 0 : this.dailyNeed(it);
		return {
			day: s.day,
			segments: s.segments.map((seg, i) => ({name: seg.name, cond: this.cond(i), risk: seg.risk, jobs: this.jobsAt(i), ...(seg.kind ? {kind: seg.kind} : {}), ...(seg.dropped ? {dropped: true} : {})})),
			camp: s.camp.risk,
			waterDrank: s.camp.waterDrank,
			campJobs: this.jobsAt("camp"),
			fire: this.fireSummary(),
			rmEnd: this.rmNow(),
			encounters: [...s.segments, s.camp].filter(x => x.risk?.range === "intense").length,
			unresolvedEncounters: this.unresolvedEncounters(),
			forageFound: s.forageFound,
			supplies: s.supplies.items.map(it => ({...it,
				used: s.supplies.autoDeplete ? used[it.id] : 0,
				gained: it.id === "rations" ? s.forageFound : 0,
				after: Math.max(0, it.count - (s.supplies.autoDeplete ? used[it.id] : 0) + (it.id === "rations" ? s.forageFound : 0))})),
			nextWeather,
		};
	}
	rerollPreviewWeather () { this._previewWeather = this.rollWeatherKey(); return this._previewWeather; }
	/** Close the day into the timeline and open the next one on Dawn. */
	newDay ({note = "", nextWeather = null} = {}) {
		const sum = this.daySummary();
		const w = nextWeather || sum.nextWeather;
		this._previewWeather = null;
		return this._do(`Start Day ${this.s.day + 1}`, s => {
			s.timeline.push({
				day: s.day,
				date: s.dateLabel,
				note,
				segments: sum.segments.map(x => ({name: x.name, pace: x.cond.pace, weather: x.cond.weather, range: x.risk?.range || null, total: x.risk?.total ?? null, jobs: stripJobs(x.jobs), ...(x.kind ? {kind: x.kind} : {}), ...(x.dropped ? {dropped: true} : {})})),
				camp: s.camp.risk ? {range: s.camp.risk.range, total: s.camp.risk.total} : null,
				...(sum.waterDrank == null ? {} : {waterDrank: sum.waterDrank}),
				campJobs: stripJobs(sum.campJobs),
				fire: sum.fire,
				rmEnd: sum.rmEnd,
				used: Object.fromEntries(sum.supplies.map(x => [x.id, x.used])),
				encounters: sum.encounters,
				unresolved: sum.unresolvedEncounters.map(u => ({where: u.where, ...(u.watch != null ? {watch: u.watch} : {})})),
			});
			for (const it of s.supplies.items) it.count = sum.supplies.find(x => x.id === it.id).after;
			s.day += 1;
			s.dateLabel = this._formatDate(s.day, s) || "";
			s.segments = s.area.segmentNames.map(newSegment);
			s.camp = newCamp();
			s.phase = "dawn"; s.cursor = 0; s.rmManual = []; s.forageFound = 0;
			s.dawn = {route: ""};
			s.weather = w;
			s.log.unshift({t: `Day ${s.day}`, text: `New day — weather ${this.wx(w).label}, Risk reset to 0`});
		});
	}

	/* --- timeline export --- */
	timelineMarkdown () {
		const s = this.s;
		const sub = [s.area.name, s.startDate ? `started ${s.startDate}` : ""].filter(Boolean).join(" · ");
		const lines = [`# ${s.journeyName || "Untitled journey"}`, ...(sub ? [`*${sub}*`] : []), ""];
		for (const d of s.timeline) {
			// A date label that only restates the day number (the default formatDate) adds nothing to the heading.
			lines.push(`## Day ${d.day}${d.date && d.date !== `Day ${d.day}` ? ` — ${d.date}` : ""}`);
			const jobLine = (jobs) => { if (jobs?.length) lines.push(`  - ${jobsText(jobs)}`); };
			for (const seg of d.segments) {
				lines.push(seg.dropped ? `- ~~${seg.name}~~ · lost to rest stops`
					: seg.kind === "rest" ? `- *Rest stop* · Risk carries into the next segment`
						: `- **${seg.name}** · ${PACE[seg.pace].label} · ${this.wx(seg.weather).label} · ${seg.range ? `${RANGE[seg.range].label} (${seg.total})` : "no roll"}`);
				if (!seg.dropped) jobLine(seg.jobs);
			}
			if (d.camp || d.campJobs?.length || d.fire) {
				lines.push(`- **Camp** · ${[d.fire, d.camp ? `${RANGE[d.camp.range].label} (${d.camp.total})` : "no roll"].filter(Boolean).join(" · ")}`);
				jobLine(d.campJobs);
			}
			for (const u of d.unresolved || []) lines.push(`- ⚠ Unresolved encounter · ${u.where}${u.watch != null ? `, watch ${u.watch + 1}` : ""}`);
			if (d.note) lines.push("", `> ${d.note}`);
			lines.push("");
		}
		return lines.join("\n");
	}
}
