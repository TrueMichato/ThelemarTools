// Journey Tracker page — UI state, helpers, the "call" model the spotlight walks, beats and actions.
// No rendering here: the journeytracker-ui-* view modules draw, js/journeytracker.js wires.
// `e` is the live JourneyEngine; it is swapped (setEngine) when the DM switches journeys.
import {R, ACT_LABEL, ACT_ICON, SKILL_LABEL, OUTCOME, RANGE, PACE, MAX_EXTRA, signed, stealthParty} from "./journeytracker-engine.js";
import {PAGE_THEMES, createPageThemeModel} from "../shared/page-themes.js";
import {explainSkillCheck} from "../shared/check-explanation.js";

export const HELP_SEEN_KEY = "jt-help-seen";
export const PARTY_TRACKER_HREF = "partytracker.html";

/** @type {import("./journeytracker-engine.js").JourneyEngine} */
export let e = null;
let unsubEngine = null;
export function setEngine (engine, {refresh = false} = {}) {
	unsubEngine?.();
	e = engine;
	unsubEngine = e.subscribe(schedule);
	const inspection = refresh ? {view: ui.view, pop: ui.pop, drawer: ui.drawer, itineraryOpen: ui.itineraryOpen} : {};
	resetUi();
	clearTimeout(noticeTimer);
	Object.assign(ui, {drawer: null,
		notice: null,
		importReport: null,
		wxDraft: null,
		wxErr: null,
		nudgeReason: "",
		skillsOpen: null,
		beats: {},
		planDone: new Set(),
		stealthAsked: new Set(),
		focusNext: null,
		...inspection});
	schedule();
}
/* The party adapter registers itself here so the views can name heroes who have left the roster. */
export const party = {
	nameFor: (_pid) => null,
	shortFor: (_pid) => null,
	displayNameFor: (_pid) => "",
	setDisplayName: null,
	displayStatus: () => ({saving: false, error: null}),
	retryDisplayNames: null,
	status: () => ({source: "manual", count: 0}),
	choice: () => null,
	decide: null,
	manualList: () => [],
	manualStatus: () => ({saving: false, error: null}),
	retryManual: null,
	setManual: null,
	newManualId: () => `m-${Date.now().toString(36)}`,
};
/* D shows action feedback inside the sticky Next bar (never floating over the board). */
let noticeTimer = null;
export function toast (msg, {undo = false} = {}) {
	clearTimeout(noticeTimer);
	ui.notice = {msg, undo: undo && e.canUndo(), n: (ui.notice?.n || 0) + 1};
	noticeTimer = setTimeout(() => { ui.notice = null; schedule(); }, 6000);
	schedule();
}
export const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
/* Set by the entry point: `render` (the page render) and `journeys` (the journey list actions). */
export const hooks = {render: () => {}, journeys: null, access: null};
export const FLASH_MS = 1100;

let renderQueued = false;
export function schedule () { if (renderQueued) return; renderQueued = true; queueMicrotask(() => { renderQueued = false; hooks.render(); }); }

/* ---------- local UI state (never in the engine) ---------- */
export const ui = {
	view: null,
	sel: null,
	itineraryOpen: false,
	firstVisit: false,
	drawer: null,
	drawerReturn: null,
	pop: null,
	beats: {},
	stealthAsked: new Set(),
	planDone: new Set(),
	spot: null,
	flash: null,
	nat: null,
	natFor: null,
	err: null,
	why: new Set(),
	ledgerOpen: true,
	eveningOpen: false,
	ledgerDayOpen: false,
	nudgeReason: "",
	note: "",
	d12Err: null,
	shiftErr: null,
	focusNext: null,
	mdFallback: false,
	riskShown: null,
	riskShownT: null,
	animPrev: {},
	placements: new Map(),
	placementsBi: null,
	lastBi: null,
	lastSpotKey: null,
	spotWasOpen: false,
	justResolved: new Set(),
	dayendBoard: false,
	notice: null,
	partyError: null,
	wxDraft: null,
	wxErr: null,
	skillsOpen: null,
	importReport: null,
};

/* ---------- small helpers ---------- */
export const ap = (b) => (b ? "true" : "false");
export const fmt = (n) => (n < 0 ? `\u2212${Math.abs(n)}` : `${n}`);
export const bonusStr = (n) => (n < 0 ? `\u2212${Math.abs(n)}` : `+${n}`);
export const dcls = (v) => (v > 0 ? "delta--up" : v < 0 ? "delta--down" : "delta--zero");
export const ord = (k) => ["1st", "2nd", "3rd"][k] || `${k + 1}th`;
export const segName = (i) => {
	if (i === "camp") return "Camp";
	const sg = e.s.segments[i];
	if (sg?.kind !== "rest") return sg?.name || "?";
	const rests = e.s.segments.filter(x => x.kind === "rest");
	return rests.length > 1 ? `Rest stop ${rests.indexOf(sg) + 1}` : "Rest stop";
};
export const status = (i) => (i === "camp" ? e.s.camp.status : e.s.segments[i].status);
export const boardIdx = () => ui.view ?? e.activeIndex();
export const editable = (i) => !e.isDawn && i === e.activeIndex() && status(i) === "active";
export const riskTarget = boardIdx;
export const wx = (k) => e.wx(k);
export const weatherAt = i => e.weatherAt(i);
export const weatherTableLabel = () => e.s.area.weatherTable ? "custom" : (R.WEATHER_TABLE_PRESETS[e.s.area.weatherTablePreset]?.label || "default");
export const condText = (c, history) => `${PACE[c.pace].label} · ${(c.weatherDef ?? history?.weather ?? wx(c.weather)).label}`;
export const stationIds = (i) => e.actList(i).map(d => d.id);
export const actName = (i, id) => ACT_LABEL(id, e.campish(i));
/* A hero who left the roster still owns old slots and rolls; `pl` returns a stand-in so nothing crashes. */
export const pl = (pid) => e.player(pid) || ghost(pid);
export const heroesAt = i => e.seg(i).history ? e.participantsAt(i).map(({id, label, absent}) => ({
	id, short: label, name: label, initials: label.slice(0, 2), absent,
})) : e.players;
export const heroAt = (i, pid) => e.seg(i).history ? heroesAt(i).find(p => p.id === pid) : e.player(pid);
export const stealthHeroes = i => stealthParty(heroesAt(i));
export const ghost = (pid) => {
	const name = party.nameFor(pid) || "A former hero";
	return {id: pid, name, short: party.shortFor(pid) || name, initials: "?", journeyActions: 1, gone: true, abilities: {}, classes: [], skillProficiencies: {}, toolProficiencies: []};
};
export const isGone = (pid) => !!pid && !e.player(pid);
export const pname = (pid) => pl(pid).short;
export const segKey = (i) => `${e.s.day}:${i}`;
export const relTime = (t) => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`; };
export const plain = (s) => String(s || "").replace(/\bRM\b/g, "Risk");
export const camp = () => e.s.camp;

export const ACT_GIST = {
	navigate: "Keeps the party on course",
	scout: "Spots danger early",
	map: "Pass: advantage on the next Navigate",
	forage: "Pass: find 1d4 rations",
	hideTracks: "Covers the party's trail",
	entertain: "Pass: Heroic Inspiration for all",
	track: "Follow a trail · DC set by terrain",
	custom: "Your own activity · no roll",
	cook: "A hot meal eases 1 Exhaustion",
	pray: "Devotion or ritual",
	tend: "Care for wounds and aches",
	research: "Study, experiment, practise",
	hideCamp: "Makes the camp hard to find",
};
const PASS_TEXT = {
	navigate: "Stays on course",
	scout: "Spots trouble early",
	map: "Advantage on the next Navigate",
	forage: "Finds 1d4 rations",
	hideTracks: "The trail is covered",
	entertain: "Heroic Inspiration for everyone",
	cook: "A hot meal eases 1 Exhaustion",
	hideCamp: "The camp is hard to find",
};
const FAIL_TEXT = {navigate: "Veers off course · +1d6 hours", forage: "Finds nothing", cook: "Edible, no benefit"};
export function riskGist (def) {
	const p = [];
	if (def.rmAlways) p.push(`always +${def.rmAlways} Risk`);
	if (def.rmOnSuccess) p.push(`pass ${signed(def.rmOnSuccess)}`);
	if (def.critSuccessPerPlayer) p.push(`crit ${signed(def.rmOnCritSuccess)} per hero`);
	else if (def.rmOnCritSuccess && def.rmOnCritSuccess !== def.rmOnSuccess) p.push(`crit ${signed(def.rmOnCritSuccess)}`);
	if (def.rmOnFail) p.push(`fail ${signed(def.rmOnFail)}`);
	if (def.rmOnCritFail) p.push(`crit fail ${signed(def.rmOnCritFail)}`);
	return p.join(" · ");
}

export const FIRE_STAKES = [
	{key: "critSuccess", text: "Excellent fire — Cook rolls with advantage", short: "Cook gets advantage", delta: 1, why: "lit fire"},
	{key: "success", text: "Burns all night", short: "Burns all night", delta: 1, why: "lit fire"},
	{key: "fail", text: "Sputters out after an hour unless tended", short: "Sputters out", delta: 1, why: "lit fire"},
	{key: "critFail", text: "Flares and fails — smoke, and no Cook", short: "Smoke · no Cook", delta: 2, why: "smoke draws attention"},
];
export const GUARD_STAKES = {
	critSuccess: {text: "Spots it early — the party gains advantage on initiative", short: "Advantage on initiative", delta: 0},
	success: {text: "Spots it in time — the party is not surprised", short: "Not surprised", delta: 0},
	fail: {text: "Misses it — the party is surprised", short: "Party surprised", delta: 0},
	critFail: {text: "Fell asleep — enemies get a free round", short: "Asleep · enemies get a free round", delta: 0},
};
const ODEF_KEYS = [["critSuccess", "rmOnCritSuccess", "critSuccessText"], ["success", "rmOnSuccess", "successText"], ["fail", "rmOnFail", "failureText"], ["critFail", "rmOnCritFail", "critFailText"]];
/** What each outcome of a job does, for the hover/focus popover. Rows: {key, text, delta}. */
export function outcomeRows (i, id) {
	if (id === "fire" || id === "campfire") {
		const w = e.weatherAt(i);
		return FIRE_STAKES.map(s => {
			const weatherRisk = s.key === "fail" || s.key === "critFail" ? w.fireFailRisk || 0 : 0;
			return {key: s.key, text: s.text, delta: s.delta + weatherRisk, why: weatherRisk ? `${s.why} · +${weatherRisk} ${w.label} Risk` : s.why};
		});
	}
	if (id === "guard") return Object.entries(GUARD_STAKES).map(([key, v]) => ({key, text: v.text, delta: 0}));
	if (id === "stealth") return [{key: "critSuccess", text: "Everyone passes", delta: -2}, {key: "success", text: "At least half pass", delta: -1}, {key: "fail", text: "Fewer than half pass", delta: 0}, {key: "critFail", text: "Everyone fails", delta: 2}];
	const def = e.actDef(i, id);
	if (!def) return [];
	const fallback = {success: PASS_TEXT[id], fail: FAIL_TEXT[id]};
	return ODEF_KEYS.map(([key, rk, tk]) => {
		const raw = def[tk] || fallback[key] || (key === "critSuccess" && def.successText ? "As a success" : key === "critFail" && def.failureText ? "As a failure" : "");
		const text = plain(String(raw).replace(/^[+−-]?\d+ RM[.,]\s*/, ""));
		const delta = def[rk] || 0;
		return {key, text: text || (delta ? "" : def.isTracking ? "See the tracking table" : "No special effect"), delta};
	});
}
export const actAlways = (i, id) => e.actDef(i, id)?.rmAlways || 0;

/* ---------- tokens ---------- */
/** One token per job the hero can hold here (their actions, less one for the camp fire-builder). */
export function tokensFor (i, pid) {
	const cur = e.slots(i, pid);
	return Array.from({length: Math.max(e.jobCapacity(i, pid), cur.length)}, (_, k) => ({pid, k, slot: cur[k] || null}));
}
/** "2nd action" when the hero has more than one action here, else null. */
export const actionLabel = (i, pid, k) => (e.actionsAt(i, pid) > 1 ? `${ord(k + (i === "camp" && camp().fire.by === pid ? 1 : 0))} action` : null);
export const idleTokens = (i) => heroesAt(i).flatMap(p => tokensFor(i, p.id).filter(t => !t.slot));
export const canBanter = (i) => i !== "camp";
export function firstIdle (i) {
	const seg = e.seg(i);
	const t = idleTokens(i).find(t => !(canBanter(i) && seg.banter?.[t.pid] && t.k === 0 && !e.slots(i, t.pid).length));
	return t ? {pid: t.pid, k: t.k} : null;
}
export function idleHeroes (i) {
	const seg = e.seg(i);
	return e.players.filter(p => !e.slots(i, p.id).length && !(canBanter(i) && seg.banter?.[p.id]) && e.jobCapacity(i, p.id) > 0);
}
export function assignedCount (i) {
	const n = Object.keys(e.seg(i).slots).length;
	return i === "camp" ? n + e.allGuards().length + (camp().fire.by || camp().fire.none ? 1 : 0) : n;
}

export function blockReason (i, id) {
	if (e.campish(i) && id === "cook" && !e.cookNoFireAt(i).on) {
		if (i === "camp") {
			if (!e.s.camp.campfire) return e.s.camp.fire?.none ? "No campfire tonight — Cook needs one" : "Needs a lit campfire — pick a fire-builder";
			if (e.fireOutcome()?.key === "critFail") return "The campfire failed — no cooking tonight";
		} else {
			const f = e.fireAt(i);
			if (!f.set) return "Needs a fire — put a hero on Campfire first";
			if (!f.lit) return "The fire failed — no cooking at this stop";
		}
	}
	const d = e.dc(i, id, null);
	if (!d.impossible) return null;
	const {pace} = e.cond(i);
	const verb = {map: "mapping", forage: "foraging", track: "tracking"}[id] || id;
	const w = e.weatherAt(i);
	if (w.checks?.[id]?.blocked) return `No ${verb} in ${w.label}`;
	if (pace === "fast") return `No ${verb} at Fast pace`;
	return "Not possible right now";
}
export function stationEntries (i, id) {
	const L = e.actDef(i, id).label;
	return e.segmentEntries(i).filter(x => (id === "campfire" && (x.kind === "setup" || x.kind === "weather"))
		|| ((x.kind === "roll" || x.kind === "always") && x.label.includes(` · ${L}`)));
}
export function spread (rm) {
	const c = {empty: 0, mild: 0, moderate: 0, intense: 0};
	for (let d = 1; d <= 12; d++) c[R.classifyRiskRange(rm + d, e.s.area.riskRanges)]++;
	return c;
}

/* ================================== CALLS ==================================
 * A "call" is one roll the spotlight can show. Keys:
 *   slot:<i>:<pid>:<k>   an activity roll       fire          the campfire roll
 *   guard:<pid>          a watch (Perception)   stealth:<i>:<pid>  one hero's party-stealth roll */
export function callsFor (i, kind = "rolls") {
	if (kind === "stealth") return i === "camp" || e.isRest(i) ? [] : stealthHeroes(i).map(p => `stealth:${i}:${p.id}`);
	const isCamp = i === "camp";
	/* The night is walked one watch at a time: watches already passed plus the current one. */
	if (kind === "guards") {
		if (!isCamp || !e.seg("camp").risk) return [];
		return e.s.camp.guards.slice(0, Math.min(e.nightAt() + 1, e.s.camp.guards.length)).flatMap(l => e.watchPids(l)).map(pid => `guard:${pid}`);
	}
	const out = [];
	/* The fire first (it decides whether Cook can happen), then the camp jobs. */
	if (isCamp && camp().fire.by) out.push("fire");
	for (const p of heroesAt(i)) e.slots(i, p.id).forEach((sl, k) => { if (sl && e.needsRoll(i, sl)) out.push(`slot:${i}:${p.id}:${k}`); });
	return out;
}
const parseI = (s) => (s === "camp" ? "camp" : +s);
export function callSeg (key) {
	const [t, a] = key.split(":");
	return t === "slot" || t === "stealth" ? parseI(a) : "camp";
}
export const walkKind = (key) => (key.startsWith("stealth:") ? "stealth" : key.startsWith("guard:") ? "guards" : "rolls");
export const liveCalls = (i, kind) => callsFor(i, kind).map(callModel).filter(m => m && !m.impossible);
export const pendingOf = (i, kind) => liveCalls(i, kind).filter(m => !m.done);

function rollBits (r) { return {total: r?.total ?? null, nat: r?.nat ?? null, mode: r?.mode ?? null, dice: r?.dice ?? null, d20: r?.d20 ?? null}; }

function checkBits (key, check, roll) {
	const done = roll?.total != null;
	const historical = !!e.seg(callSeg(key)).history;
	const showingResult = (done && ui.editing !== key) || historical;
	// A typed total or older roll may have no breakdown. Never substitute the next roll's bonus.
	const bo = showingResult ? roll?.appliedBonus ?? {skill: roll?.assistRoll?.skill ?? roll?.skill} : check.appliedBonus;
	return {
		...rollBits(roll),
		done,
		historical,
		showingResult,
		skill: SKILL_LABEL[bo.skill],
		tool: bo.toolBonus > 0,
		bonus: bo.total,
		adv: bo.adv,
		breakdown: bo,
		manualOnly: check.blocked,
		chance: showingResult ? null : check.p,
		recorded: showingResult && Number.isFinite(bo.total) && Array.isArray(bo.adv?.adv) && Array.isArray(bo.adv?.dis),
	};
}

/** Read the same applied bonus as the Spotlight; a live DC is not evidence of the DC when dice were rolled. */
export function explainCall (m) {
	const b = m.breakdown;
	const skill = b?.skill || (m.type === "stealth" ? "stealth" : "Unknown skill");
	const input = {view: "journey", skill};
	const saved = m.showingResult;
	if (saved && m.mode === "typed" && m.d20 == null) return explainSkillCheck({...input, recorded: {typedTotal: m.total}});
	if (saved && !m.recorded) return explainSkillCheck({...input, recorded: {total: m.total, unavailable: "Roll details not recorded."}});
	if (!saved && m.manualOnly) return explainSkillCheck({...input, unavailable: m.manualOnly});
	const status = !saved && ["survival", "stealth"].includes(skill) ? m.p.checkStatus : null;
	const facts = {
		provenance: b.estimated ? "estimated" : saved ? "unknown" : m.p.manual ? "manual" : m.p.importStatus,
		exhaustionRules: status?.exhaustionRules ?? null,
		base: b.skillBonus,
		sources: [{name: SKILL_LABEL[skill] || skill, value: b.skillBonus}],
		adjustments: [
			...(b.toolBonus ? [{name: "Tool proficiency", value: b.toolBonus}] : []),
			...(b.weatherBonus ? [{name: b.weatherLabel, value: b.weatherBonus}] : []),
			...(b.penalty ? [{name: b.exhaustion, value: b.penalty}] : []),
		],
		effective: b.total,
		advantage: b.adv.adv,
		disadvantage: b.adv.dis,
		mode: b.adv.mode === "adv" ? "advantage" : b.adv.mode === "dis" ? "disadvantage" : b.adv.mode === null ? "normal" : null,
		dc: !saved || m.historical ? m.dc : null,
		p: m.chance,
	};
	return explainSkillCheck(saved ? {...input, recorded: {...facts, total: m.total}} : {...input, ...facts});
}

/** What one helper's roll can do, by their tier. */
export function helperStakes (tier) {
	return [
		{key: "success", text: `Meets the helper DC: ${signed(R.ASSIST_BONUS[tier])} on the Primary's total`, delta: 0},
		{key: "fail", text: "Misses: no change", delta: 0},
		{key: "critFail", text: `Natural 1: ${signed(-R.ASSIST_PENALTY[tier])}, even if the DC was met`, delta: 0},
	];
}
/**
 * A job under the Primary & Secondary rule, for the views: who leads, each helper's modifier, the helper DC and
 * the final total ("15 + 4 Lyra − 2 Bo = 17 vs DC 12").
 */
export function assistInfo (i, id) {
	const r = e.resolved(i, id);
	const lead = e.primaryOf(i, id);
	if (!lead) return null;
	const hdc = e.assistDcFor(i, id);
	const name = pid => heroAt(i, pid)?.short ?? pname(pid);
	const helpers = (r?.helpers || e.helpersOf(i, id).map(x => ({...x, res: e.helperResult(i, x.pid, x.slotIdx)}))).map(x => ({pid: x.pid, k: x.slotIdx, name: name(x.pid), kind: x.res?.kind || "pending", mod: x.res?.mod || 0, tier: x.res?.tier || 0, skill: x.res?.skill || null}));
	const roll = lead.fire ? camp().fire.roll : lead.slot;
	const parts = [`${roll?.total ?? "?"} ${name(lead.pid)}`, ...helpers.map(x => x.kind === "pending" ? `? ${x.name}` : `${x.mod < 0 ? "\u2212" : "+"} ${Math.abs(x.mod)} ${x.name}`)];
	const breakdown = r && !r.pending ? `${parts.join(" ")} = ${r.total} vs DC ${r.dc}` : parts.join(" ");
	return {
		lead: name(lead.pid),
		leadPid: lead.pid,
		leadK: lead.slotIdx,
		helpers,
		helperNames: helpers.filter(x => x.kind === "pending").map(x => x.name).concat(roll?.total == null ? [name(lead.pid)] : []),
		count: helpers.length + 1,
		waiting: r?.waiting ?? helpers.length + 1,
		pending: !r || r.pending,
		total: r?.total ?? null,
		mod: r?.mod ?? 0,
		key: r?.key ?? null,
		word: r?.key ? (r.tracking ? R.classifyTrackingDegree(r.total, r.dc).label : OUTCOME[r.key].label) : "pending",
		breakdown,
		helperDc: hdc.dc,
		helperDcBase: hdc.base,
		helperDcOverride: hdc.override,
	};
}

export function callModel (key) {
	const owner = e;
	const [type, a, b, c] = key.split(":");
	if (type === "slot") {
		const i = parseI(a); const pid = b; const k = +c;
		const sl = e.slots(i, pid)[k];
		const p = heroAt(i, pid);
		if (!sl || !p || !e.needsRoll(i, sl)) return null;
		const id = sl.activity; const def = e.actDef(i, id);
		const check = e.rollContext(i, pid, k); const d = check.difficulty; const o = e.outcome(i, pid, k);
		const parts = e.participants(i, id);
		const stakes = [];
		if (def.rmOnCritSuccess && def.rmOnCritSuccess !== def.rmOnSuccess) stakes.push({key: "critSuccess", text: def.critSuccessPerPlayer ? "Per hero who crits" : "", delta: def.rmOnCritSuccess});
		if (def.rmOnSuccess || PASS_TEXT[id]) stakes.push({key: "success", text: PASS_TEXT[id] || "", delta: def.rmOnSuccess || 0});
		if (def.rmOnFail || FAIL_TEXT[id]) stakes.push({key: "fail", text: FAIL_TEXT[id] || "", delta: def.rmOnFail || 0});
		if (def.rmOnCritFail) stakes.push({key: "critFail", text: "", delta: def.rmOnCritFail});
		let outcome = null;
		const helper = e.helperResult(i, pid, k);
		const asst = e.assistMode(i, id) ? assistInfo(i, id) : null;
		if (helper) {
			const lead = asst.lead;
			const kind = helper.kind;
			outcome = kind === "pending" ? null : {
				key: kind === "critFail" ? "critFail" : kind === "success" ? "success" : "fail",
				word: kind === "critFail" ? `Hinders ${signed(helper.mod)}` : kind === "success" ? `Helps ${signed(helper.mod)}` : "No help (±0)",
				sub: kind === "critFail" ? `Natural 1 — ${signed(helper.mod)} on ${lead}'s total` : kind === "success" ? `Met DC ${helper.dc} — ${signed(helper.mod)} on ${lead}'s total` : `Missed DC ${helper.dc} — no change to ${lead}'s total`,
				icon: kind === "critFail" ? OUTCOME.critFail.icon : kind === "success" ? OUTCOME.success.icon : OUTCOME.fail.icon,
				tone: kind === "critFail" ? "danger" : kind === "success" ? "info" : "neutral",
				delta: null,
				deltaNote: asst.pending ? `${lead}'s result once all ${asst.count} have rolled` : `${lead}'s result: ${asst.word}`};
		} else if (asst && sl.total != null && asst.pending) {
			outcome = {key: null, word: "Waiting for helpers", sub: `${asst.waiting} roll${asst.waiting > 1 ? "s" : ""} still to come — ${asst.helperNames.join(", ")}`, icon: "◌", tone: "neutral", delta: null, deltaNote: "one result for the job once every helper has rolled"};
		}
		if (o) {
			const O = OUTCOME[o.key];
			const word = o.tracking ? (o.tracking.key === "lost" ? "Lost the trail" : o.tracking.label) : O.label;
			const sub0 = o.tracking ? (o.tracking.key === "lost" ? "" : o.tracking.title || "") : (o.key === "success" || o.key === "critSuccess") ? PASS_TEXT[id] || "" : FAIL_TEXT[id] || "";
			const sub = asst?.helpers.length ? [asst.breakdown, sub0].filter(Boolean).join(" · ") : sub0;
			const entry = stationEntries(i, id).find(x => x.kind === "roll");
			let delta = null; let deltaNote = null;
			if (!asst && parts.length > 1) {
				const rolled = parts.filter(x => x.slot.total != null).length;
				if (rolled === parts.length) { delta = entry?.value ?? 0; deltaNote = "group result"; } else deltaNote = `group result once all ${parts.length} have rolled`;
			} else if (id === "campfire") {
				const fire = outcomeRows(i, id).find(row => row.key === o.key);
				delta = fire.delta;
				deltaNote = fire.why;
			} else delta = d.tracking ? null : entry?.value ?? 0;
			if (asst?.helpers.length) deltaNote = "one result for the job";
			outcome = {key: o.key, word, sub, icon: O.icon, tone: O.tone, delta, deltaNote};
		}
		const label = id === "custom" ? (sl.customName || "Custom") : actName(i, id);
		const history = e.seg(i).history;
		const hdc = helper ? e.assistDcFor(i, id) : null;
		const recordedCheck = history?.checks[pid]?.[k];
		const dc = history ? e.isHelper(i, pid, k) ? recordedCheck?.helper?.dc : recordedCheck?.difficulty?.dc : d.dc;
		return {
			key,
			type,
			i,
			pid,
			k,
			p,
			icon: ACT_ICON[id],
			act: helper ? `${label} · helping ${asst.lead}` : label,
			actId: id,
			...checkBits(key, check, sl),
			dc: dc ?? null,
			dcNotes: helper ? [hdc.override != null ? `Helper DC set by the DM (usually ${hdc.base})` : `Helper DC: the job's DC ${hdc.base + R.ASSIST_DC_DROP} − 5`] : (d.notes || []).map(plain),
			tracking: !helper && !!d.tracking,
			impossible: !!d.impossible,
			stakes: helper ? helperStakes(helper.tier) : id === "campfire" ? outcomeRows(i, id) : stakes,
			stakesLead: helper ? `${R.ASSIST_TIER_LABEL[helper.tier]} in ${SKILL_LABEL[helper.skill] || "the skill"}:` : null,
			always: def.rmAlways || 0,
			group: !asst && parts.length > 1 ? parts.filter(x => !(x.pid === pid && x.slotIdx === k)).map(x => heroAt(i, x.pid)?.short ?? pname(x.pid)) : null,
			assist: asst ? {role: helper ? "helper" : "primary", ...asst, tier: helper?.tier ?? null} : null,
			outcome,
			natAllowed: !d.tracking || !!helper,
			multi: actionLabel(i, pid, k),
			commit: (v, nat) => owner.setTotal(i, pid, k, v, nat),
			auto: () => owner.rollFor(i, pid, k),
			clear: () => owner.setTotal(i, pid, k, null),
		};
	}
	if (type === "fire") {
		const c0 = camp(); const pid = c0.fire.by;
		if (!pid) return null;
		const p = pl(pid); const check = e.rollContext("camp", pid, "fire"); const d = check.difficulty; const o = e.fireOutcome();
		const st = e.fireState();
		const stakes = outcomeRows("camp", "fire");
		const result = stakes.find(row => row.key === o?.key);
		const fa = e.assistMode("camp", "campfire") ? assistInfo("camp", "campfire") : null;
		const outcome = o ? {key: o.key, word: OUTCOME[o.key].label, sub: fa?.helpers.length ? `${fa.breakdown} · ${st.text}` : st.text, icon: OUTCOME[o.key].icon, tone: OUTCOME[o.key].tone, delta: result.delta, deltaNote: result.why}
			: c0.fire.roll?.total != null && fa?.pending ? {key: null, word: "Waiting for helpers", sub: `${fa.waiting} roll${fa.waiting > 1 ? "s" : ""} still to come — ${fa.helperNames.join(", ")}`, icon: "◌", tone: "neutral", delta: null, deltaNote: "one result for the fire once every helper has rolled"} : null;
		return {
			key,
			type,
			i: "camp",
			pid,
			p,
			icon: "🔥",
			act: "Build the campfire",
			actId: "campfire",
			...checkBits(key, check, c0.fire.roll),
			dc: d.dc,
			dcNotes: (d.notes || []).map(plain),
			tracking: false,
			impossible: d.impossible,
			stakes,
			always: 0,
			note: "Any lit fire adds +1 Risk (light and smoke) and makes Hide Camp harder (DC +2). A crit fail adds +2 instead and nobody can Cook.",
			group: null,
			assist: fa ? {role: "primary", ...fa} : null,
			outcome,
			natAllowed: true,
			commit: (v, nat) => owner.setFireTotal(v, nat),
			auto: () => owner.rollFire(),
			clear: () => owner.setFireTotal(null),
		};
	}
	if (type === "guard") {
		const pid = a;
		const c0 = camp();
		if (!e.isGuard(pid)) return null;
		const p = pl(pid); const d = e.guardDc(); const bo = e.guardBonus(pid); const adv = e.guardAdvantage(); const o = e.guardOutcome(pid);
		const w = e.watches().find(x => x.pids?.includes(pid));
		const ev = e.nightEvent();
		const matters = !!ev && ev.watch.idx === w.idx;
		const shared = w.pids.length > 1;
		const mates = w.pids.filter(x => x !== pid).map(pname);
		const pass = o ? o.key === "success" || o.key === "critSuccess" : null;
		const outcome = !o ? null : shared ? {key: pass ? "success" : "fail",
			word: pass ? "Pass" : "Fail",
			sub: w.outcome ? `Watch result (group check): ${OUTCOME[w.outcome.key].label.toLowerCase()} — ${GUARD_STAKES[w.outcome.key].short.toLowerCase()}` : `Counts toward the watch's group check with ${mates.join(" & ")}`,
			icon: pass ? OUTCOME.success.icon : OUTCOME.fail.icon,
			tone: pass ? "info" : "neutral",
			delta: null,
			deltaNote: w.outcome ? "no Risk change — it only decides surprise" : `group result once all ${w.pids.length} on this watch have rolled`}
			: {key: o.key,
				word: OUTCOME[o.key].label,
				sub: `If something comes: ${GUARD_STAKES[o.key].short.toLowerCase()}`,
				icon: OUTCOME[o.key].icon,
				tone: OUTCOME[o.key].tone,
				delta: null,
				deltaNote: "no Risk change — it only decides surprise"};
		return {
			key,
			type,
			i: "camp",
			pid,
			p,
			icon: "🌙",
			act: `Watch ${w.idx + 1} of ${w.n}`,
			actId: "guard",
			watch: w,
			matters,
			skill: SKILL_LABEL.perception,
			tool: false,
			dc: d.dc,
			dcNotes: (d.notes || []).map(plain),
			manualOnly: d.dc == null ? d.notes[0] : null,
			tracking: false,
			impossible: false,
			bonus: bo.total,
			adv,
			stakes: Object.entries(GUARD_STAKES).map(([k, v]) => ({key: k, text: v.short, delta: v.delta})),
			always: 0,
			note: matters ? `${w.label}. ⚡ Something comes during this watch — this is the roll that matters: it decides whether the party is surprised. It never changes Risk.`
				: `${w.label}. ${ev ? `Nothing comes during this watch (it comes at watch ${ev.watch.idx + 1}).` : "A quiet night — nothing comes."} Roll anyway to see how alert ${p.short} is. It never changes Risk.`,
			group: null,
			watchMates: shared ? mates : null,
			...rollBits(c0.guardRolls[pid]),
			done: c0.guardRolls[pid]?.total != null,
			outcome,
			natAllowed: true,
			commit: (v, nat) => owner.setGuardTotal(pid, v, nat),
			auto: () => owner.rollGuard(pid),
			clear: () => owner.setGuardTotal(pid, null),
		};
	}
	if (type === "stealth") {
		const i = parseI(a); const pid = b; const p = heroAt(i, pid);
		if (!p || i === "camp") return null;
		const seg = e.seg(i); const g = e.stealthGroup(i);
		const total = seg.stealth.rolls[pid] ?? null;
		const check = e.rollContext(i, pid, "stealth");
		const d20 = seg.stealth.d20s?.[pid];
		const {dice, appliedBonus} = seg.stealth.auto?.[pid] ?? {};
		const roll = {skill: "stealth", total, d20, dice, appliedBonus, mode: total == null ? null : d20 == null && !appliedBonus ? "typed" : "auto"};
		const pass = total != null ? total >= g.dc : null;
		const outcome = total != null && g.dc != null ? {key: pass ? "success" : "fail",
			word: pass ? "Pass" : "Fail",
			sub: "Counts toward the party's group result",
			icon: pass ? OUTCOME.success.icon : OUTCOME.fail.icon,
			tone: pass ? "info" : "neutral",
			delta: g.complete ? g.rm : null,
			deltaNote: g.complete ? `group ${OUTCOME[g.outcome].label.toLowerCase()}` : `group result once all ${g.of} have rolled`} : null;
		return {
			key,
			type,
			i,
			pid,
			p,
			icon: "🤫",
			act: "Party stealth",
			actId: "stealth",
			...checkBits(key, check, roll),
			dc: g.dc,
			dcNotes: [seg.history ? "Recorded Stealth DC" : e.weatherAt(i).dcMod ? `Base DC adjusted by ${e.weatherAt(i).label}` : "The area's base DC"],
			tracking: false,
			impossible: !seg.stealth.on || check.difficulty.impossible,
			stakes: outcomeRows(i, "stealth"),
			stakesLead: "Group result:",
			always: 0,
			group: null,
			nat: null,
			outcome,
			natAllowed: false,
			commit: (v) => owner.setStealthRoll(i, pid, v),
			auto: () => owner.rollStealthFor(i, pid),
			clear: () => owner.setStealthRoll(i, pid, null),
		};
	}
	return null;
}

/* ================================== BEATS ================================== */
export const BEAT_LABEL = {
	seg: {plan: "Plan", rolls: "Rolls", stealth: "Party stealth", risk: "Risk roll"},
	camp: {plan: "Set up camp", rolls: "Camp rolls", risk: "Night Risk", guards: "The night", dayend: "Day's end"},
	rest: {plan: "Plan the stop", rolls: "Rolls", carry: "Move on"},
};
export const beatLabels = (i) => BEAT_LABEL[i === "camp" ? "camp" : e.isRest(i) ? "rest" : "seg"];
export const needsStealthBeat = (i) => e.stealthAvailable(i);
export function beatsFor (i) {
	if (i === "camp") return ["plan", "rolls", "risk", "guards", "dayend"];
	if (e.isRest(i)) return ["plan", "rolls", "carry"];
	return needsStealthBeat(i) ? ["plan", "rolls", "stealth", "risk"] : ["plan", "rolls", "risk"];
}
export function beatAfterRolls (i) {
	if (e.isRest(i)) return "carry";
	if (i === "camp" || !needsStealthBeat(i)) return "risk";
	const seg = e.seg(i);
	if (ui.stealthAsked.has(segKey(i)) && !(seg.stealth.on && !e.stealthGroup(i).complete)) return "risk";
	return "stealth";
}
const openEncounter = (i) => e.seg(i).risk?.range === "intense" && !e.seg(i).encounterResolved;
/* The night is still being played (stepwise watches). */
const guardsPending = () => !!e.seg("camp").risk && !e.nightDone();
function autoBeat (i) {
	const seg = e.seg(i);
	if (i === "camp" && seg.risk) return guardsPending() ? "guards" : "risk";
	if (seg.risk) return "risk";
	const started = ui.planDone.has(segKey(i)) || liveCalls(i, "rolls").some(m => m.done);
	if (!started) return "plan";
	if (pendingOf(i, "rolls").length) return "rolls";
	return beatAfterRolls(i);
}
export function beatOf (i) {
	const b = ui.beats[segKey(i)];
	if (b && beatsFor(i).includes(b)) {
		if (b === "dayend" && (!e.seg("camp").risk || guardsPending() || !editable("camp"))) return autoBeat(i);
		if (b === "guards" && !e.seg("camp").risk) return autoBeat(i);
		return b;
	}
	return autoBeat(i);
}
export function setBeat (i, b) {
	ui.beats[segKey(i)] = b;
	if (b !== "rolls" && b !== "stealth" && b !== "guards" && ui.spot) closeSpot(false);
	if (b === "rolls" || b === "stealth" || b === "guards") ui.planDone.add(segKey(i));
	if (b === "risk" && i !== "camp" && needsStealthBeat(i)) ui.stealthAsked.add(segKey(i));
	if (b === "dayend") ui.dayendBoard = false;
	schedule();
}

/* "What's next": one sentence + one button, for the active step. */
export function nextName (a) {
	if (a === "camp") return "Camp";
	let j = a + 1;
	while (e.s.segments[j]?.dropped) j++;
	return e.s.segments[j] ? segName(j) : "Camp";
}
/* An open Intense encounter is the suggested step, never a wall: `alt` is the step the DM may take
   instead, leaving the encounter flagged for the day-end summary (user decision, PR 3). */
export function nextStep (ignoreEnc = false) {
	const ns = nextStepInner(ignoreEnc);
	if (ns.kind === "encounter" && !ignoreEnc) {
		const alt = nextStepInner(true);
		if (alt.kind !== "encounter") ns.alt = {...alt, label: `${alt.kind === "watch" ? "Step past" : "Leave it flagged"} · ${alt.label}`};
	}
	return ns;
}
function nextStepInner (ignoreEnc) {
	if (e.isDawn) return {kind: "dawnStart", i: 0, text: `Plan Day ${e.s.day}, then set out`, hint: "Pace, weather, rest stops, supplies and route — then the Morning.", label: "Start the day"};
	const a = e.activeIndex(); const seg = e.seg(a); const isCamp = a === "camp"; const isRest = e.isRest(a); const name = segName(a);
	const beat = beatOf(a);
	const enc = {kind: "encounter", i: a, text: "Run the encounter now", hint: "When it's over, mark it resolved — Risk resets to 0 with a visible entry.", label: "Encounter resolved — reset Risk"};
	if (isCamp && seg.risk) {
		const w = e.curWatch();
		const ev = e.nightEvent();
		if (w) {
			const due = w.pids.find(x => e.s.camp.guardRolls[x]?.total == null);
			const p = pl(due || w.pid); const key = `guard:${due || w.pid}`; const here = !!ev && ev.watch.idx === w.idx;
			const last = w.idx + 1 >= w.n;
			const team = w.pids.map(pname).join(" & ");
			if (due) {
				if (e.guardDc().dc == null) return {kind: "roll", i: a, key, text: `Watch ${w.idx + 1} of ${w.n} · ${p.short} keeps watch`, hint: "Original watch rules unknown. Decide surprise at the table.", label: `Enter ${p.short}'s total`};
				return {kind: "roll",
					i: a,
					key,
					text: `Watch ${w.idx + 1} of ${w.n} · ${w.pids.length > 1 ? `${team} keep watch — ${p.short} rolls` : `${p.short} keeps watch`}`,
					hint: (w.pids.length > 1 ? "One group check for the watch: all pass = advantage on initiative, at least half = not surprised. " : "") + (here ? "⚡ Something comes during this watch — this Perception roll decides surprise." : ev ? `Quiet so far — it comes at watch ${ev.watch.idx + 1}. Roll to see how alert ${p.short} is.` : "A quiet night — roll to see how alert they are."),
					label: ui.spot === key ? `Roll for ${p.short}` : `Roll ${p.short}'s Perception`};
			}
			if (here && openEncounter(a) && !ignoreEnc) return {...enc, hint: `It struck during ${team}'s watch. Mark it resolved when it's over, or step past — it stays flagged for the day's summary.`};
			return {kind: "watch", i: a, text: last ? `${team}'s watch ends` : `Watch ${w.idx + 1} is over`, hint: last ? "The sun comes up — then review the day." : `${e.watches()[w.idx + 1].pids.map(pname).join(" & ")} take${e.watches()[w.idx + 1].pids.length > 1 ? "" : "s"} the next watch.`, label: last ? "Dawn comes →" : "Next watch →"};
		}
		if (beat === "dayend") return {kind: "startDay", i: a, text: `Start Day ${e.s.day + 1}`, hint: openEncounter(a) ? "The night's encounter is still flagged — it goes into the timeline as unresolved." : "Check the summary and add a note first if you like.", label: `Start Day ${e.s.day + 1}`};
		if (openEncounter(a) && !ignoreEnc) return enc;
		if (beat === "dayend") return {kind: "startDay", i: a, text: `Start Day ${e.s.day + 1}`, hint: "Check the summary and add a note first if you like.", label: `Start Day ${e.s.day + 1}`};
		return {kind: "toBeat", beat: "dayend", i: a, text: "The night is settled — end the day", hint: "Review supplies, weather and a note for the timeline.", label: "Review the day"};
	}
	if (openEncounter(a) && !ignoreEnc) return {...enc, hint: "When it's over, mark it resolved — Risk resets to 0. Or move on and leave it flagged."};
	if (seg.risk) {
		const nx = nextName(a);
		return {kind: "advance", i: a, text: `Move on to ${nx}`, hint: `Freezes ${name}'s pace and weather so later changes don't touch it.`, label: `Move on to ${nx}`};
	}
	const pend = pendingOf(a, "rolls");
	const restDone = {kind: "advance", i: a, text: pend.length ? "Finish the rest stop" : "The rest stop is done", hint: `No Risk roll at a rest stop — its Risk changes carry into ${nextName(a)}'s roll.`, label: `Move on to ${nextName(a)}`};
	if (beat === "plan") {
		if (!assignedCount(a)) {
			if (isRest) return {...restDone, text: "A quiet rest stop", hint: `Give heroes a job (Cook, Pray, Tend…) or just move on. ${restDone.hint}`};
			return {kind: "assign",
				i: a,
				text: isCamp ? "Set up camp" : `Who does what this ${name.toLowerCase()}?`,
				hint: isCamp ? "Who builds the fire (or no fire), and what does everyone do this evening? Guards are set on the night bar." : a > 0 ? "Drag tokens onto jobs — or press C to copy the last segment's jobs." : "Drag tokens onto jobs, or click a token then a job.",
				label: isCamp ? "Pick a fire-builder" : "Pick the first idle hero"};
		}
		const idle = idleHeroes(a).filter(p => !isCamp || !e.isGuard(p.id));
		if (pend.length) return {kind: "startRolls", i: a, text: `Plan set — ${pend.length} roll${pend.length > 1 ? "s" : ""} to make`, hint: isCamp && !e.s.camp.guards.length ? "Nobody is on watch yet — add guards on the night bar, or sleep unguarded." : idle.length ? `${idle.map(p => p.short).join(", ")} ${idle.length > 1 ? "have" : "has"} no job — fine if they're resting.` : "Everyone has a job.", label: isCamp ? "Start the camp rolls" : "Start the rolls"};
		if (isRest) return {...restDone, text: "No rolls needed"};
		const after = beatAfterRolls(a);
		return {kind: "toBeat", beat: after, i: a, text: "No rolls needed", hint: idle.length ? `${idle.map(p => p.short).join(", ")} still idle.` : "Nothing on the board needs a check.", label: after === "stealth" ? "On to Party stealth" : isCamp ? "On to Night Risk" : "On to the Risk roll"};
	}
	if (beat === "rolls" && pend.length) {
		const m = (ui.spot && pend.find(x => x.key === ui.spot)) || pend[0];
		if (m.manualOnly) return {kind: "roll", i: a, key: m.key, text: `${m.p.short} · ${m.act}`, hint: `${m.manualOnly}. Enter a final total or reassign the job.`, label: `Enter ${m.p.short}'s total`};
		return {kind: "roll", i: a, key: m.key, text: `${m.p.short} · ${m.act}`, hint: `${pend.length} roll${pend.length > 1 ? "s" : ""} left — type the total or press Space to roll.`, label: ui.spot === m.key ? `Roll for ${m.p.short}` : `Open ${m.p.short}'s roll`};
	}
	if (isRest) return restDone;
	if (beat === "rolls") {
		const after = beatAfterRolls(a);
		return {kind: "toBeat", beat: after, i: a, text: "All rolls are in", hint: after === "stealth" ? "Slow pace — the party may sneak." : isCamp ? "Next comes the Night Risk roll, then the night, one watch at a time." : "Next comes the Risk roll.", label: after === "stealth" ? "On to Party stealth" : isCamp ? "On to Night Risk" : "On to the Risk roll"};
	}
	if (beat === "stealth") {
		if (!seg.stealth.on) return {kind: "skipStealth", i: a, text: "Will the party sneak?", hint: `Everyone rolls Stealth vs DC ${e.stealthGroup(a).dc}. It's optional.`, label: "Skip → Risk roll"};
		const sp = pendingOf(a, "stealth");
		if (sp[0]?.manualOnly) return {kind: "roll", i: a, key: sp[0].key, text: `${sp[0].p.short} · Stealth`, hint: `${sp[0].manualOnly}. Enter a final total or turn off party stealth.`, label: `Enter ${sp[0].p.short}'s total`};
		if (sp.length) return {kind: "roll", i: a, key: sp[0].key, text: `${sp[0].p.short} · Stealth`, hint: `${sp.length} of ${e.players.length} still to roll.`, label: ui.spot === sp[0].key ? `Roll for ${sp[0].p.short}` : `Open ${sp[0].p.short}'s Stealth`};
		return {kind: "toBeat", beat: "risk", i: a, text: "Party stealth is done", hint: "Its group result is in the Risk breakdown.", label: "On to the Risk roll"};
	}
	if (isCamp && e.needsWaterDecision()) return {kind: "water", i: a, text: "Did the party drink water?", hint: "Extreme Heat adds +2 Risk if they did not. Record what happened before Night Risk.", label: "Record water consumption"};
	const rm = e.rmThrough(a);
	return {kind: "risk", i: a, text: `Roll Risk for ${name}`, hint: `d12 ${rm < 0 ? "\u2212" : "+"} ${Math.abs(rm)} Risk.${pend.length ? ` ${pend.length} roll${pend.length > 1 ? "s" : ""} still open.` : ""}${isCamp ? " Then the night plays out one watch at a time." : ""}`, label: "Roll Risk"};
}

/* ================================== ACTIONS ================================== */
/** Run several engine mutations as one undo step. */
export function batch (label, fn) { e.batch(label, () => fn()); }

export function place (i, pid, k, act) {
	if (!editable(i)) return;
	const p = pl(pid);
	const cur = e.slots(i, pid);
	if (act) {
		const block = blockReason(i, act);
		if (block) { toast(`${block}.`); return; }
		if (cur[k]?.activity === act) { ui.sel = null; schedule(); return; }
		if (cur.some((sl, j) => j !== k && sl?.activity === act)) { toast(`${p.short} is already on ${actName(i, act)}.`); return; }
		const slot = Math.min(k, cur.length);
		e.assign(i, pid, slot, act);
		const nx = firstIdle(i);
		ui.sel = nx && {...nx, auto: true}; // picked for the DM: clicking it keeps it selected
		toast(`${p.short} → ${actName(i, act)}${ui.sel ? ` · next: ${pname(ui.sel.pid)}` : ""}`, {undo: true});
		ui.focusNext = ui.sel ? `tok-${ui.sel.pid}-${ui.sel.k}` : `tok-${pid}-${slot}`;
	} else {
		if (k >= cur.length) return;
		e.assign(i, pid, k, null);
		ui.sel = null;
		ui.focusNext = `tok-${pid}-${e.slots(i, pid).length}`;
		toast(`${p.short} back to Idle`, {undo: true});
	}
}
export function toggleSel (t) {
	const same = ui.sel && ui.sel.pid === t.pid && ui.sel.k === t.k;
	ui.sel = same && !ui.sel.auto ? null : {pid: t.pid, k: t.k};
	ui.focusNext = `tok-${t.pid}-${t.k}`;
	schedule();
}

/* ---- extra actions ---- */
/** +1 / −1 action for one hero at one step (a feature, a spell, a DM ruling). */
export function grantActionA (i, pid, delta) {
	if (!editable(i)) return;
	const had = e.slots(i, pid).length;
	if (!e.grantAction(i, pid, delta)) { toast(delta > 0 ? `${pname(pid)} already has the most extra actions here.` : `${pname(pid)} has no extra action here to remove.`); return; }
	const lost = had - e.slots(i, pid).length;
	const where = segName(i);
	if (delta > 0) {
		const k = e.slots(i, pid).length;
		ui.sel = k < e.jobCapacity(i, pid) ? {pid, k, auto: true} : ui.sel;
		if (e.stepExtra(i, pid) === MAX_EXTRA) ui.focusNext = `xa-minus-${pid}`;
		toast(`${pname(pid)} gets an extra action · ${where} — pick a job`, {undo: true});
	} else {
		if (ui.sel?.pid === pid && ui.sel.k >= e.jobCapacity(i, pid)) ui.sel = null;
		if (!e.stepExtra(i, pid)) ui.focusNext = `xa-plus-${pid}`;
		toast(`${pname(pid)}: extra action removed · ${where}${lost ? " — last job dropped" : ""}`, {undo: true});
	}
	schedule();
}
/** Standing extra actions for the whole journey; kind is "journey" or "camp" (camp + rest stops). */
export function setStandingExtraA (pid, kind, n) {
	if (!e.setStandingExtra(pid, kind, n)) return;
	const v = e.standingExtra(pid, kind);
	toast(`${pname(pid)}: ${v ? `+${v}` : "no"} extra ${kind} action${v === 1 ? "" : "s"} for the journey`, {undo: true});
}
export function placeSel (i, act) { if (ui.sel) place(i, ui.sel.pid, ui.sel.k, act); }

/* The nearest earlier step of the same kind (travel ↔ travel, rest ↔ rest) — mirrors the engine's carryForward. */
export function carrySource (i) {
	if (i === "camp" || e.isDawn) return null;
	const rest = e.isRest(i);
	for (let j = i - 1; j >= 0; j--) { const g = e.s.segments[j]; if (!g.dropped && !!e.isRest(j) === !!rest) return j; }
	return null;
}
export function carry () {
	const i = boardIdx();
	if (!editable(i)) return;
	if (i === "camp") { toast("Camp has its own jobs — nothing to copy."); return; }
	const src = carrySource(i);
	if (src == null) { toast(`Nothing earlier today to copy into ${segName(i)}.`); return; }
	if (!Object.keys(e.seg(src).slots).length) { toast(`${segName(src)} had no jobs to copy.`); return; }
	if (e.seg(i).risk) { toast(`${segName(i)} already has its Risk roll — clear it first to change jobs.`); return; }
	e.carryForward(i);
	ui.sel = null;
	setBeat(i, "plan");
	toast(`Copied ${segName(src)}'s jobs (not the rolls)`, {undo: true});
	ui.focusNext = "next-btn";
}

/* ---- camp setup ---- */
export function chooseFire (pid) {
	if (!editable("camp")) return;
	const f = camp().fire;
	if (pid ? f.by === pid : f.none) return;
	batch(pid ? `${pname(pid)} builds the fire` : "No campfire", () => {
		e.setFireKeeper(pid || null); // trims their camp jobs to the actions left after the fire
	});
	if (ui.spot === "fire") closeSpot(false);
	toast(pid ? `${pname(pid)} builds the fire — +1 Risk while it burns` : `No campfire tonight — ${camp().cookNoFire.on ? "Cook still allowed (override)" : "nobody can Cook"}`, {undo: true});
}
export function undecideFire () {
	if (!editable("camp")) return;
	if (ui.spot === "fire") closeSpot(false);
	e.clearFireChoice();
	toast("Fire choice cleared — not decided yet", {undo: true});
}
export function setCookNoFireA (on, reason, i = "camp") {
	if (!editable(i)) return;
	const c = e.cookNoFireAt(i);
	if (!!c.on === !!on && (reason == null || reason === c.reason)) return;
	e.setCookNoFire(on, reason ?? c.reason, i);
	if (reason == null) toast(on ? "Cook allowed without a fire (ability or item)" : "Cook needs a lit fire again", {undo: true});
}

/* ---- dawn & rest stops ---- */
export function startDayA () {
	if (!e.isDawn) return;
	ui.firstVisit = false;
	e.startDay();
	resetUi();
	toast(`${segName(e.activeIndex())} — Day ${e.s.day} is underway`, {undo: true});
	ui.focusNext = "next-btn";
}
export function setDawnRoute (t) { if (e.dawn.route !== t) e.setDawnRoute(t); }
function restWarn () {
	const r = e.restInfo();
	const more = r.nextLoss ? `${r.untilLoss} more cost${r.untilLoss > 1 ? "" : "s"} the ${r.nextLoss}` : "";
	if (r.lost) return ` · ${r.count} stops cost the ${r.dropped.join(" and the ")}${r.count % 3 && more ? `; ${more}` : ""}`;
	return more ? ` · ${r.count} of 3 — ${more}` : "";
}
export function addRest (j) {
	if (!e.canAddRestAt(j)) { toast("A rest stop can only go before a travel segment that hasn't started."); return; }
	if (ui.spot) { clearFlash(); ui.spot = null; }
	e.addRestStop(j);
	ui.view = null;
	toast(`Rest stop added${restWarn()}`, {undo: true});
}
export function removeRest (j) {
	if (!e.canRemoveRest(j)) { toast("Only a rest stop that hasn't started can be removed."); return; }
	if (ui.spot && callSeg(ui.spot) === j) { clearFlash(); ui.spot = null; }
	e.removeRestStop(j);
	ui.view = null;
	toast(`Rest stop removed${restWarn()}`, {undo: true});
}
export function toggleGuardA (pid) {
	if (!editable("camp")) return;
	const on = e.isGuard(pid);
	if (on && ui.spot === `guard:${pid}`) closeSpot(false);
	e.toggleGuard(pid);
	const n = e.s.camp.guards.length;
	toast(on ? `${pname(pid)} is off watch${n ? ` · ${n} watch${n > 1 ? "es" : ""} now` : " · nobody is on watch"}` : `${pname(pid)} takes watch ${n} · the night is split ${n} way${n > 1 ? "s" : ""}`, {undo: true});
}
/** Put a hero beside a watch's guard: same hours, one group check, no extra watch. */
export function joinWatchA (pid, lead) {
	if (!editable("camp") || !pid) return;
	if (!e.joinWatch(pid, lead)) return;
	const w = e.watchOf(pid);
	toast(`${pname(pid)} shares watch ${w.idx + 1} with ${e.watchPids(lead).filter(x => x !== pid).map(pname).join(" & ")} — one group check`, {undo: true});
}
/** Make this hero the job's Primary; everyone else on the job helps. */
export function setPrimaryA (i, pid, k) {
	if (!editable(i)) return;
	if (!e.setPrimary(i, pid, k)) return;
	toast(`${pname(pid)} leads ${actName(i, e.slots(i, pid)[k].activity)} — the others help`, {undo: true});
}
/** The DM's helper DC for a job ("" = back to the job DC − 5). */
export function setAssistDcA (i, id, raw) {
	if (!editable(i)) return;
	const s = String(raw ?? "").trim();
	const v = s === "" ? null : parseInt(s, 10);
	if (s !== "" && !(v >= 1 && v <= 40)) { toast("Helper DC: use a number from 1 to 40, or leave it empty for the usual DC − 5."); return; }
	if (!e.setAssistDc(i, id, v)) return;
	toast(v == null ? `${actName(i, id)}: helper DC back to ${e.assistDcFor(i, id).dc}` : `${actName(i, id)}: helpers roll against DC ${v}`, {undo: true});
}
export function toggleFireHelperA (pid) {
	if (!editable("camp")) return;
	const had = e.slots("camp", pid).some(sl => sl?.activity === "campfire");
	if (!had && e.slots("camp", pid).length >= e.jobCapacity("camp", pid)) { toast(`${pname(pid)} has no free camp action — take them off a job first to help with the fire.`); return; }
	if (!e.toggleFireHelper(pid)) return;
	toast(had ? `${pname(pid)} no longer helps with the fire` : `${pname(pid)} helps build the fire (uses a camp action)`, {undo: true});
}
export function moveGuardTo (pid, toIdx) {
	const g = e.s.camp.guards; const from = g.indexOf(pid);
	if (from < 0 || from === toIdx || toIdx < 0 || toIdx >= g.length) return;
	batch("Watch order", () => { for (let s = 0; s < Math.abs(toIdx - from); s++) e.moveGuard(pid, toIdx > from ? 1 : -1); });
	toast(`${pname(pid)} now keeps watch ${toIdx + 1}`, {undo: true});
}

/* ---- spotlight ---- */
let flashTimer = null;
export function clearFlash () { clearTimeout(flashTimer); flashTimer = null; ui.flash = null; }
export function openSpot (key) {
	const m = callModel(key);
	if (!m) return;
	if (!editable(m.i)) { toast(`${segName(m.i)} is finished. Reopen it to change rolls.`); return; }
	clearFlash();
	ui.err = null; ui.nat = null; ui.natFor = null; ui.sel = null;
	ui.spot = key;
	ui.view = m.i === e.activeIndex() ? null : m.i;
	if (!e.seg(m.i).risk) {
		ui.beats[segKey(m.i)] = walkKind(key) === "stealth" ? "stealth" : "rolls";
		ui.planDone.add(segKey(m.i));
	} else if (walkKind(key) === "guards") ui.beats[segKey(m.i)] = "guards";
	ui.focusNext = "spot-input";
	schedule();
}
export function closeSpot (focus = true) {
	clearFlash();
	ui.spot = null; ui.err = null;
	if (focus) ui.focusNext = "next-btn";
	schedule();
}
function startFlash (key) {
	clearTimeout(flashTimer);
	ui.flash = {key, t: performance.now(), hold: false};
	ui.focusNext = "spot-next";
	flashTimer = setTimeout(() => { if (ui.flash?.key === key && !ui.flash.hold) advanceSpot(key); }, FLASH_MS);
}
export function holdFlash () { if (!ui.flash) return; ui.flash.hold = true; clearTimeout(flashTimer); ui.focusNext = "spot-next"; schedule(); }
function sayResult (key) {
	const m = callModel(key);
	if (!m) return;
	const o = m.outcome;
	const d = o?.delta ? `, Risk ${signed(o.delta)}` : "";
	toast(`${m.p.short} · ${m.act}: ${m.total} → ${o ? o.word : "recorded"}${d}`, {undo: true});
}
export function commitCall (key, raw) {
	const m = callModel(key);
	if (!m) return;
	const s = String(raw ?? "").trim();
	if (!/^[-−]?\d{1,2}$/.test(s)) { ui.err = {key, text: "Type the total they called out — a whole number like 17."}; ui.focusNext = "spot-input"; schedule(); return; }
	const v = parseInt(s.replace("−", "-"), 10);
	if (v < -10 || v > 60) { ui.err = {key, text: "That total looks off — use a number between −10 and 60."}; ui.focusNext = "spot-input"; schedule(); return; }
	const nat = m.natAllowed && ui.natFor === key ? ui.nat : null;
	ui.nat = null; ui.natFor = null; ui.err = null;
	m.commit(v, nat);
	afterCommit(key);
}
export function autoCall (key) {
	const m = callModel(key);
	if (!m || m.impossible) return;
	if (m.manualOnly) { ui.focusNext = "spot-input"; toast(`${m.manualOnly}. Enter the final total instead.`); return; }
	ui.nat = null; ui.natFor = null; ui.err = null;
	if (m.auto() === null) return;
	afterCommit(key);
}
function afterCommit (key) {
	ui.editing = null;
	ui.justResolved.add(key);
	if (walkKind(key) === "stealth") { const i = callSeg(key); if (e.stealthGroup(i).complete) ui.stealthAsked.add(segKey(i)); }
	sayResult(key);
	ui.spot = key;
	startFlash(key);
	schedule();
}
export function changeCall (key) { clearFlash(); ui.spot = key; ui.focusNext = "spot-input"; ui.editing = key; schedule(); }
export function peekNext (key) {
	const i = callSeg(key); const list = liveCalls(i, walkKind(key));
	const idx = list.findIndex(m => m.key === key);
	return [...list.slice(idx + 1), ...list.slice(0, Math.max(0, idx))].find(m => !m.done) || null;
}
export function advanceSpot (key = ui.spot) {
	clearFlash();
	ui.editing = null;
	if (!key) return;
	const i = callSeg(key);
	const nx = peekNext(key);
	if (nx) { openSpot(nx.key); return; }
	ui.spot = null;
	if (walkKind(key) === "guards") { setBeat(i, guardsPending() ? "guards" : "dayend"); ui.focusNext = "next-btn"; schedule(); return; }
	if (e.seg(i).risk) { ui.focusNext = "next-btn"; schedule(); return; }
	if (e.isRest(i)) { setBeat(i, "carry"); ui.focusNext = "next-btn"; schedule(); return; }
	if (walkKind(key) === "stealth") { setBeat(i, "risk"); ui.focusNext = "risk-roll"; schedule(); return; }
	const after = beatAfterRolls(i);
	setBeat(i, after);
	ui.focusNext = after === "stealth" ? "stealth-yes" : "risk-roll";
	schedule();
}
export function stepSpot (dir) {
	if (!ui.spot) return;
	const list = liveCalls(callSeg(ui.spot), walkKind(ui.spot));
	const idx = list.findIndex(m => m.key === ui.spot);
	const nx = list[idx + dir];
	if (nx) openSpot(nx.key); else toast(dir > 0 ? "That's the last roll here." : "That's the first roll here.");
}
/* Which roll set "Roll all remaining" acts on for step i right now. */
export function rollAllKind (i) {
	const b = beatOf(i);
	if (b === "stealth" && e.seg(i).stealth?.on) return "stealth";
	if (i === "camp" && e.seg("camp").risk) return "guards";
	return "rolls";
}
export function rollAllHere (i) {
	if (!editable(i)) return;
	const kind = rollAllKind(i);
	const pending = pendingOf(i, kind);
	const pend = pending.filter(m => !m.manualOnly);
	const manual = pending.find(m => m.manualOnly);
	if (!pend.length && manual) { openSpot(manual.key); return; }
	if (!pend.length && !(kind === "guards" && guardsPending())) { toast("Nothing left to roll here."); return; }
	batch(kind === "guards" ? "Roll the rest of the night" : `Roll all remaining (${pend.length})`, () => {
		if (kind === "stealth") { for (const m of pend) e.rollStealthFor(i, m.pid); return; }
		if (kind === "guards") { e.finishNight(); return; }
		if (pend.some(m => m.type === "fire")) e.rollFire();
		if (pend.some(m => m.type === "slot")) e.rollAllRemaining(i);
	});
	const n = pend.filter(m => callModel(m.key)?.done).length;
	pend.forEach(m => ui.justResolved.add(m.key));
	clearFlash(); ui.spot = null; ui.editing = null;
	if (kind === "stealth") ui.stealthAsked.add(segKey(i));
	toast(`Rolled ${n} check${n === 1 ? "" : "s"} — the results are on the board`, {undo: true});
	if (manual) { openSpot(manual.key); return; }
	if (kind === "guards") { setBeat(i, guardsPending() ? "guards" : "dayend"); ui.focusNext = "next-btn"; toast("The rest of the night is rolled", {undo: true}); } else if (e.isRest(i)) { setBeat(i, "carry"); ui.focusNext = "next-btn"; } else if (!e.seg(i).risk) {
		const after = kind === "stealth" ? "risk" : beatAfterRolls(i);
		setBeat(i, after);
		ui.focusNext = after === "stealth" ? "stealth-yes" : "risk-roll";
	} else ui.focusNext = "next-btn";
	schedule();
}

/* ---- stealth beat ---- */
export function startStealth (i) {
	if (!editable(i)) return;
	if (!e.seg(i).stealth.on) e.toggleStealth(i);
	ui.stealthAsked.add(segKey(i));
	const first = pendingOf(i, "stealth")[0];
	if (first) openSpot(first.key); else setBeat(i, "risk");
	toast("Party stealth on — everyone rolls Stealth", {undo: true});
}
export function skipStealth (i) {
	ui.stealthAsked.add(segKey(i));
	setBeat(i, "risk");
	ui.focusNext = "risk-roll";
}

/* ---- Risk ---- */
export function doRiskRoll (typed = null) {
	const t = riskTarget();
	if (e.isDawn) { toast("It's Dawn — start the day first (N)."); return; }
	if (e.isRest(t)) { toast("No Risk roll at a rest stop — its Risk carries into the next roll."); return; }
	if (!editable(t)) return;
	if (e.seg(t).risk) { toast(`${segName(t)} already has a Risk roll. Clear it to roll again.`); return; }
	clearFlash(); ui.spot = null; ui.d12Err = null;
	const r = e.rollRisk(t, typed);
	if (!r) {
		toast("Record whether the party drank water before rolling Night Risk.");
		ui.focusNext = "heat-water";
		schedule();
		return;
	}
	ui.beats[segKey(t)] = "risk";
	let msg = `Risk roll: d12 ${r.d12} ${r.rm < 0 ? "\u2212" : "+"} ${Math.abs(r.rm)} = ${r.total} → ${RANGE[r.range].label}`;
	const ev = t === "camp" ? e.nightEvent() : null;
	if (ev) msg += ` · it comes during watch ${ev.rolledShift} of ${ev.die}`;
	toast(msg, {undo: true});
	if (t === "camp" && e.s.camp.guards.length) { ui.beats[segKey(t)] = "guards"; ui.focusNext = "next-btn"; schedule(); return; }
	ui.focusNext = r.range === "intense" ? "enc-resolve" : ev ? "night-card" : "next-btn";
	schedule();
}
export function nextWatchA () {
	if (!editable("camp")) return;
	const w = e.curWatch();
	if (!w) return;
	const ev = e.nightEvent();
	clearFlash(); ui.spot = null; ui.editing = null;
	e.nextWatch();
	const nw = e.curWatch();
	const flagged = ev && ev.watch.idx === w.idx && openEncounter("camp");
	if (nw) toast(`Watch ${nw.idx + 1} — ${pname(nw.pid)} takes over${ev && ev.watch.idx === nw.idx ? " · ⚡ something comes now" : flagged ? " · the encounter stays flagged" : ""}`, {undo: true});
	else { toast(`Dawn comes — the night is over${openEncounter("camp") ? " · the encounter stays flagged" : ""}`, {undo: true}); setBeat("camp", "dayend"); }
	ui.focusNext = "next-btn";
	schedule();
}
export function resolveEnc (i) {
	if (!editable(i) || !e.resolveEncounter(i)) return;
	toast("Encounter resolved — Risk reset to 0", {undo: true});
	ui.focusNext = "next-btn";
}
export function nudge (d) {
	const why = ui.nudgeReason.trim();
	e.nudgeRisk(d, why || null);
	toast(`Risk ${signed(d)}${why ? ` · ${why}` : ""}`, {undo: true});
	ui.nudgeReason = "";
}
export function setShift (raw) {
	const n = Math.max(1, e.s.camp.guards.length);
	const v = parseInt(String(raw).trim(), 10);
	if (!(v >= 1 && v <= n)) { ui.shiftErr = `Type the watch you rolled: 1 to ${n}.`; ui.focusNext = "shift-in"; schedule(); return; }
	ui.shiftErr = null;
	e.setNightShift(v - 1);
	const ev = e.nightEvent();
	toast(`It comes during watch ${v} — ${ev?.pid ? `${pname(ev.pid)}'s watch` : "nobody's on watch"}`, {undo: true});
	ui.focusNext = "night-card";
}
export function rerollShift () {
	e.rerollNightShift();
	const ev = e.nightEvent();
	toast(`Rerolled: watch ${ev.rolledShift} of ${ev.die}${ev.pid ? ` — ${pname(ev.pid)}'s watch` : ""}`, {undo: true});
}

/* ---- the day ---- */
export function doUndo () {
	clearFlash();
	const l = e.undo();
	toast(l ? `Undid: ${l}` : "Nothing to undo");
}
export function advanceSeg () {
	const a = e.activeIndex(); const name = segName(a); const rest = e.isRest(a);
	ui.itineraryOpen = false;
	clearFlash(); ui.spot = null; ui.sel = null;
	e.advance();
	toast(rest ? `${name} over — its Risk carries into ${segName(e.activeIndex())}` : `${name} finished — its pace and weather are frozen`, {undo: true});
	ui.focusNext = "next-btn";
}
export function startNewDay () {
	const sum = e.daySummary();
	e.newDay({note: ui.note.trim(), nextWeather: sum.nextWeather});
	resetUi();
	toast(`Day ${e.s.day} · Dawn — plan the day (${wx(e.s.weather).label}, Risk back to 0)`, {undo: true});
	ui.focusNext = "next-btn";
}
export function resetUi () {
	clearFlash();
	Object.assign(ui, {view: null,
		itineraryOpen: false,
		sel: null,
		pop: null,
		spot: null,
		nat: null,
		natFor: null,
		err: null,
		note: "",
		d12Err: null,
		shiftErr: null,
		riskShown: null,
		animPrev: {},
		editing: null,
		dayendBoard: false,
		partyError: null});
	ui.why.clear();
}

export function doNext (step = null) {
	if (ui.view != null) { showStep(e.activeIndex()); return; }
	if (!e.canEdit()) return;
	const ns = step?.kind ? step : nextStep();
	const a = ns.i;
	ui.view = null;
	switch (ns.kind) {
		case "encounter": resolveEnc(a); break;
		case "assign": {
			setBeat(a, "plan");
			if (a === "camp" && e.fireState().undecided) { ui.sel = null; ui.focusNext = "fire-pick"; break; }
			const idle = firstIdle(a);
			ui.sel = idle && {...idle, auto: true};
			ui.focusNext = idle ? `tok-${idle.pid}-${idle.k}` : a === "camp" ? "fire-pick" : "next-btn";
			break;
		}
		case "startRolls": { const f = pendingOf(a, "rolls")[0]; if (f) openSpot(f.key); break; }
		case "roll": if (ui.spot === ns.key && !ui.flash) autoCall(ns.key); else if (ui.flash) advanceSpot(ui.flash.key); else openSpot(ns.key); break;
		case "toBeat": setBeat(a, ns.beat); ui.focusNext = ns.beat === "stealth" ? "stealth-yes" : ns.beat === "risk" ? e.needsWaterDecision() ? "heat-water" : "risk-roll" : ns.beat === "dayend" ? "start-day" : "next-btn"; break;
		case "skipStealth": skipStealth(a); break;
		case "risk": doRiskRoll(); break;
		case "water": ui.focusNext = "heat-water"; break;
		case "watch": nextWatchA(); break;
		case "advance": advanceSeg(); break;
		case "startDay": startNewDay(); break;
		case "dawnStart": startDayA(); break;
	}
	schedule();
}

export function showStep (i) {
	ui.view = i === e.activeIndex() ? null : i;
	if (ui.itineraryOpen) { ui.itineraryOpen = false; ui.focusNext = ui.view == null ? "next-btn" : "reopen"; }
	ui.sel = null;
	if (ui.spot && callSeg(ui.spot) !== i) { clearFlash(); ui.spot = null; }
	schedule();
}
export function setPace (p) {
	if (e.s.pace === p) return;
	if (!e.setPace(p)) { toast("That pace is unavailable for this step."); return; }
	toast(e.isDawn ? `Today's pace → ${PACE[p].label}. Each segment can still change it.` : `Pace → ${PACE[p].label} from ${segName(e.activeIndex())} on. Finished segments keep theirs.`, {undo: true});
}
export function setWeather (k) {
	if (e.s.weather === k) return;
	if (!e.setWeather(k)) { toast("Clear this step’s Risk roll before changing its weather."); return; }
	const w = wx(k);
	toast(`Weather → ${w.label} from ${segName(e.activeIndex())} on. Finished segments keep theirs.`, {undo: true});
}
/** Plan an upcoming segment's weather ("" clears it); it takes over when that segment begins. */
export function planWeather (i, k) {
	e.planSegmentWeather(i, k || null);
	toast(k ? `${segName(i)} will start in ${wx(k).label}.` : `${segName(i)} keeps the day's weather.`, {undo: true});
}
export function rollWeather () {
	e.rollWeather();
	toast(`Rolled weather: ${wx(e.s.weather).label} (${weatherTableLabel()} table)`, {undo: true});
}
/* Colour themes: the shared palette set (js/shared/page-themes.js) with Journey Tracker's own stored choice
   (`jt-theme`) on the page root as `data-jt-theme`. Day/night is the site's night mode, flipped through styleswitch. */
export const themeModel = createPageThemeModel({storageKey: "jt-theme", datasetKey: "jtTheme"});
const JT_THEME_DESC = {
	default: "Slate and indigo — a clear map table.",
	thelemar: "Sea-teal and gilt, like the Traveler's Guide.",
	parchment: "Vellum, iron-gall ink and lapis — a travel journal.",
	forest: "Pine and leaf for the long road through the wilds.",
	arcane: "Grimoire violet under a warded sky.",
	forge: "Ember on cold iron, a campfire against the dark.",
	contrast: "Heavy rules and the strongest text contrast.",
};
export const PALETTES = PAGE_THEMES.map(t => ({id: t.id, label: t.label, desc: JT_THEME_DESC[t.id] || t.description}));
export const themeRoot = () => document.getElementById("jt-root");
export function getPalette () { return themeRoot()?.dataset.jtTheme || "default"; }
export function setPalette (id) {
	if (!PALETTES.some(p => p.id === id)) return;
	themeModel.apply(themeRoot(), id);
	themeModel.setStored(id);
	schedule();
}
export const isDay = () => !(globalThis.styleSwitcher?.getSummary().isNight ?? document.documentElement.classList.contains("ve-night-mode"));
export function setDayNight (day) {
	if (isDay() === day) return;
	globalThis.styleSwitcher?._setActiveStyleTheme(day ? "day" : "night");
	schedule();
}
export function toggleTheme () { setDayNight(!isDay()); }
export function openDrawer (type, returnFk = null) {
	ui.drawer = type; ui.pop = null;
	ui.drawerReturn = returnFk || document.activeElement?.closest?.("[data-fk]")?.dataset.fk || null;
	ui.focusNext = "drawer-close";
	if (type === "help") ui.firstVisit = false;
	schedule();
}
export function closeDrawer () {
	if (!ui.drawer) return;
	ui.drawer = null;
	ui.mdFallback = false;
	// Editing the example heroes removes their Dawn shortcut.
	ui.focusNext = ui.drawerReturn === "dawn-setup" && !e.s.party.manualDefault ? "open-setup" : ui.drawerReturn;
	schedule();
}
export function openPop (type, anchor, data = {}) {
	ui.pop = {type, anchor, ...data};
	ui.focusNext = "pop-first";
	if (type === "journeys") hooks.journeys.refreshList();
	schedule();
}
export function closePop () { if (!ui.pop) return; ui.focusNext = ui.pop.anchor; ui.pop = null; schedule(); }
