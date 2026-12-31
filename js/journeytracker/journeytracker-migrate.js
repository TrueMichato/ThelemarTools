/* ==============================================================================================
 * Journey Tracker — migration from the old DM Screen panel (pure logic, no DOM).
 *
 * The Journey Tracker used to be a DM Screen panel (panel type 23). Its save lives inside the DM
 * Screen board save (`StorageUtil.pGet(VeCt.STORAGE_DMSCREEN)`). The DM Screen now shows a signpost
 * in place of that panel and keeps the panel's saved state untouched, so this module can convert it
 * whenever the Journey Tracker page first opens.
 *
 * Three steps, all pure and non-mutating:
 *   1. extractDmScreenJourneys(dmScreenSave) — find every old journey in a board save.
 *   2. migrateJourney(rawState, opts)          — convert one old panel state into engine v1 state.
 *   3. planImport(journeys, opts)              — list the used panels for explicit review.
 *
 * Nothing here deletes or edits the DM Screen save. The old data stays where it is.
 * ============================================================================================== */

import * as R from "./journeytracker-rules.js";
import {
	ACT,
	CAMP_ACT,
	FIRE_DEF,
	GUARD_DEF,
	DEFAULT_AREA,
	DEFAULT_SUPPLIES,
	JourneyEngine,
	createJourneyState,
	hasJobRolls,
	restoreLegacyHistory,
} from "./journeytracker-engine.js";

/** DM Screen panel type of the old Journey Tracker (`PANEL_TYP_JOURNEY_TRACKER`). */
export const DMSCREEN_JOURNEY_PANEL_TYPE = 23;

/** Label of the Risk ledger entry that carries the old panel's Risk Modifier over. */
export const IMPORTED_RISK_LABEL = "Risk carried over from the DM Screen";

const clone = (o) => JSON.parse(JSON.stringify(o));
const isObj = (v) => v != null && typeof v === "object" && !Array.isArray(v);
const asObj = (v) => (isObj(v) ? v : {});
const asArr = (v) => (Array.isArray(v) ? v : []);
const asStr = (v) => (typeof v === "string" ? v : v == null ? "" : `${v}`);
const asInt = (v) => {
	if (typeof v === "number") return Number.isFinite(v) ? Math.trunc(v) : null;
	if (typeof v !== "string" || !v.trim()) return null;
	const n = parseInt(v, 10);
	return Number.isNaN(n) ? null : n;
};
const natOf = (d20) => (d20 === 20 ? 20 : d20 === 1 ? 1 : null);

/* ---------- Typedefs ---------- */

/**
 * One old journey found in a DM Screen board save.
 * @typedef {object} DmScreenJourneyRef
 * @property {string} sourcePath Where it lives in the save, e.g. `sls/1/ps/0/a/2`. Stable; use as a key.
 * @property {string} label Human-readable location, e.g. `Session 4 · panel 1 (tab 3) — Road to Waterdeep`.
 * @property {string} location The same location without the journey name.
 * @property {string} slotId Save slot id (`""` for a legacy save without slots).
 * @property {string} slotLabel Save slot name, e.g. `Session 4` or `Save slot 1`.
 * @property {boolean} exiled True when the panel sits in the DM Screen's exile sidebar.
 * @property {*} rawState The panel's saved content `s`, exactly as stored (not copied).
 */

/**
 * A player from the old panel's roster.
 * @typedef {object} MigratedPlayer
 * @property {string} id The old player id (assignments are keyed by it).
 * @property {string} name
 * @property {boolean} fromPartyTracker True when the old panel synced it from the Party Tracker.
 */

/**
 * Something from the old panel that the new tracker has no place for.
 * @typedef {object} UnmappedItem
 * @property {string} key Stable machine key, e.g. `customWeatherType`.
 * @property {string} label Short human-readable description of what was not carried over.
 * @property {string} [detail] What happened to it instead.
 */

/**
 * The result of converting one old journey.
 * @typedef {object} MigratedJourney
 * @property {string} name Journey name for lists (the old timeline name, else the area, else a default).
 * @property {object} state A valid engine v1 state (`state.v === 1`), ready for `JourneyEngine({state})`.
 * @property {MigratedPlayer[]} players The old roster, in order.
 * @property {MigratedPlayer[]} manualPlayers The old manually-added players (not from the Party Tracker).
 *   The page decides whether to add them to its manual roster.
 * @property {number} dayCount Days covered: finished days in the timeline plus the current day.
 * @property {number} riskModifier The old panel's Risk Modifier. `new JourneyEngine({state}).rmNow()`
 *   equals it when the engine has the same roster (see `opts.players`).
 * @property {boolean} isEmpty True when the old panel was never used (nothing worth importing).
 * @property {string[]} notes Plain-language notes on how things were converted, for the import summary.
 * @property {UnmappedItem[]} unmapped Old features with no equivalent, and what happened to each.
 */

/* ---------- 1. Find journeys in a DM Screen save ---------- */

/**
 * Find every old Journey Tracker panel in a DM Screen board save: in every save slot, as a whole
 * panel or as one of a panel's tabs, on the board or exiled to the sidebar. Legacy saves without
 * save slots (`ps`/`ex` at the top level) are read too.
 *
 * Read-only: the save is never changed, and `rawState` is the stored object itself.
 *
 * @param {object|string|null|undefined} dmScreenSave The value of `StorageUtil.pGet(VeCt.STORAGE_DMSCREEN)`
 *   (an object, or its JSON text).
 * @returns {DmScreenJourneyRef[]} In save order: slots, then board panels before exiled ones, then tabs.
 */
export function extractDmScreenJourneys (dmScreenSave) {
	let save = dmScreenSave;
	if (typeof save === "string") {
		try { save = JSON.parse(save); } catch { return []; }
	}
	if (!isObj(save)) return [];

	const out = [];
	const slots = isObj(save.sls)
		? Object.entries(save.sls).map(([id, sl]) => ({id, sl: asObj(sl), path: `sls/${id}`}))
		: [{id: "", sl: save, path: ""}];
	const multiSlot = slots.length > 1;

	for (const {id, sl, path} of slots) {
		const name = asStr(sl.n).trim();
		const duplicate = name && slots.some(other => other.id !== id && asStr(other.sl.n).trim() === name);
		const slotLabel = duplicate ? `${name} (slot ${id})` : name || (id ? `Save slot ${id}` : "Board");
		const walk = (list, key, exiled) => {
			asArr(list).forEach((panel, ixPanel) => {
				if (!isObj(panel)) return;
				const panelPath = `${path ? `${path}/` : ""}${key}/${ixPanel}`;
				const where = `${exiled ? "exiled panel" : "panel"} ${ixPanel + 1}`;
				/* A tabbed panel repeats its active tab's content at the top level; read the tabs only. */
				if (Array.isArray(panel.a)) {
					panel.a.forEach((tab, ixTab) => {
						if (isObj(tab) && tab.t === DMSCREEN_JOURNEY_PANEL_TYPE) {
							out.push(_ref({sourcePath: `${panelPath}/a/${ixTab}`, where: `${where} (tab ${ixTab + 1})`, tab, slotId: id, slotLabel, multiSlot, exiled}));
						}
					});
					return;
				}
				if (panel.t === DMSCREEN_JOURNEY_PANEL_TYPE) out.push(_ref({sourcePath: panelPath, where, tab: panel, slotId: id, slotLabel, multiSlot, exiled}));
			});
		};
		walk(sl.ps, "ps", false);
		walk(sl.ex, "ex", true);
	}
	return out;
}

function _ref ({sourcePath, where, tab, slotId, slotLabel, multiSlot, exiled}) {
	const journeyName = asStr(asObj(asObj(tab.s).timeline).journeyName).trim() || asStr(asObj(asObj(tab.s).area).areaName).trim();
	const location = multiSlot || slotId ? `${slotLabel} · ${where}` : where;
	const title = typeof tab.r === "string" && tab.r.trim() && tab.r.trim() !== "Journey Tracker" ? tab.r.trim() : null;
	const label = `${location}${journeyName ? ` — ${journeyName}` : title ? ` — ${title}` : ""}`;
	return {sourcePath, location, label, slotId, slotLabel, exiled, rawState: tab.s};
}

/* ---------- 2. Convert one journey ---------- */

/**
 * Convert one old DM Screen Journey Tracker panel state into engine v1 state.
 *
 * Handles every save version the old panel could load: activity slots stored as a single object
 * (pre multi-action) or as arrays, missing sections, and empty or unreadable states (which give a
 * fresh journey with `isEmpty: true`). Never mutates `rawState`.
 *
 * Rolls: in the old "total" roll mode a roll is the final total. In "raw" mode it is the d20 alone,
 * and the old panel added the Party Tracker character's bonus at display time; manual players had
 * no bonus. Pass the Party Tracker roster as `opts.players` (engine player shape) so raw rolls of
 * synced players get their bonus on open steps. Without it, or for a completed step, those rolls
 * keep their d20 but no total, and are listed in `unmapped`.
 *
 * Risk: the engine derives Risk from the day's rolls. Whatever the old Risk Modifier holds beyond
 * that (DM edits, weather, guard results, older bookkeeping) becomes one labelled ledger entry,
 * {@link IMPORTED_RISK_LABEL}, so the imported journey shows the same Risk as the old panel.
 *
 * @param {*} rawState The old panel's saved content (the `s` of a type-23 panel or tab).
 * @param {{players?: object[]}} [opts]
 *   `players`: the current roster in engine player shape ({@link JourneyPlayer}), used for raw-roll
 *   bonuses and to compute the Risk carry-over. Players are matched to old ones by `id`.
 * @returns {MigratedJourney}
 */
export function migrateJourney (rawState, {players: rosterIn = null} = {}) {
	const notes = [];
	const unmapped = [];
	const unmap = (key, label, detail) => unmapped.push(detail ? {key, label, detail} : {key, label});

	let old;
	try {
		old = isObj(rawState) ? clone(rawState) : null;
	} catch {
		old = null;
	}
	if (!old || !Object.keys(old).length) {
		if (rawState != null && !isObj(rawState)) notes.push("The saved panel could not be read, so a fresh journey was created.");
		const state = createJourneyState({journeyName: "Imported journey"});
		return {name: state.journeyName, state, players: [], manualPlayers: [], dayCount: 1, riskModifier: 0, isEmpty: true, notes, unmapped};
	}

	const roster = asArr(rosterIn).filter(isObj);
	const rollMode = old.rollMode === "total" ? "total" : "raw";

	/* --- players --- */
	const seenIds = new Set();
	const players = asArr(old.players)
		.filter(p => isObj(p) && p.id != null && !seenIds.has(`${p.id}`) && seenIds.add(`${p.id}`))
		.map(p => ({id: `${p.id}`, name: asStr(p.name), fromPartyTracker: !!p.isFromPartyTracker}));
	const playerIds = new Set(players.map(p => p.id));
	const oldPlayer = (pid) => players.find(p => p.id === pid);
	const rosterPlayer = (pid) => roster.find(p => `${p.id}` === pid);
	let prunedOrphans = 0;

	/* --- area --- */
	const oArea = asObj(old.area);
	const numSegments = Math.max(1, asInt(oArea.numSegments) ?? 3);
	const oNames = asArr(oArea.segmentNames);
	const segmentNames = Array.from({length: numSegments}, (_, i) => asStr(oNames[i]).trim() || `Segment ${i + 1}`);
	const area = {
		...DEFAULT_AREA(),
		name: asStr(oArea.areaName),
		baseDc: asInt(oArea.baseDc) ?? 10,
		segmentNames,
	};
	const oRanges = asObj(oArea.riskRanges);
	for (const k of ["mild", "moderate", "intense"]) {
		const r = asObj(oRanges[k]);
		const min = asInt(r.min);
		const max = asInt(r.max);
		/* Only `min` decides a range. The old Intense max (12) was a display cap; keep the engine's open end. */
		if (min != null) area.riskRanges[k] = {min, max: k === "intense" ? area.riskRanges[k].max : max ?? area.riskRanges[k].max};
	}

	/* --- weather + pace --- */
	const oWeather = asObj(old.weather);
	const customWeather = _migrateCustomWeather(oWeather.customTypes, notes);
	const customKey = new Map(customWeather.map(w => [w.oldKey, w.def.key]));
	const missingCustom = new Set();
	const toWeather = (key) => {
		if (typeof key === "string" && R.WEATHER_PRESETS[key]) return key;
		if (customKey.has(key)) return customKey.get(key);
		if (key) missingCustom.add(key);
		return "clear";
	};
	Object.assign(area, _migrateWeatherTable(oArea.weatherTable, customKey, unmap));
	const segWeatherRaw = (i) => (oWeather.perSegment && asArr(oWeather.segmentWeather)[i]) || oWeather.current || "clear";
	const pace = ["slow", "normal", "fast"].includes(old.travelPace) ? old.travelPace : "normal";

	/* --- timeline --- */
	const oTimeline = asObj(old.timeline);
	const journeyName = asStr(oTimeline.journeyName).trim();
	const name = journeyName || (area.name.trim() ? `${area.name.trim()} journey` : "Imported journey");

	const state = createJourneyState({journeyName: name, startDate: asStr(oTimeline.startDate), area});
	state.customWeather = customWeather.map(w => w.def);
	state.pace = pace;
	state.weather = toWeather(oWeather.current);

	/* --- rolls --- */
	let rawWithoutBonus = 0;
	/** Old roll text → engine roll fields. `bonusFn(player)` gives the bonus for raw mode. */
	const toRoll = (rollText, pid, bonusFn, critOverride = null, historical = false) => {
		const n = asInt(rollText);
		if (n == null) return null;
		if (rollMode === "total") {
			const nat = critOverride === "critSuccess" ? 20 : critOverride === "critFail" ? 1 : null;
			return {mode: "typed", d20: null, dice: null, total: n, nat};
		}
		const nat = natOf(n);
		const op = oldPlayer(pid);
		if (op && !op.fromPartyTracker) return {mode: "typed", d20: n, dice: null, total: n, nat}; // manual players had no bonus
		const rp = !historical && rosterPlayer(pid);
		if (rp) return {mode: "typed", d20: n, dice: null, total: n + (bonusFn(rp) || 0), nat};
		rawWithoutBonus++;
		return {mode: null, d20: n, dice: null, total: null, nat};
	};
	const actBonus = (def, skillChoice) => (p) => R.computeActivityBonus(p, def, {skillChoice: skillChoice || null}).total;

	/* --- activity containers --- */
	const unknownActs = new Set();
	let damagedBanter = 0;
	const readSlots = (activities, {onSlot, onBanter, historical = false}) => {
		for (const [key, val] of Object.entries(asObj(activities))) {
			if (key.startsWith("_bantering_")) {
				const pid = key.slice("_bantering_".length);
				if (val === true) onBanter(pid);
				else if (Array.isArray(val) || isObj(val)) damagedBanter++;
				continue;
			}
			if (key.startsWith("_")) continue;
			const list = (Array.isArray(val) ? val : [val]).filter(sl => isObj(sl) && typeof sl.activity === "string" && sl.activity);
			if (!list.length) continue;
			if (!historical && !playerIds.has(key)) { prunedOrphans += list.length; continue; }
			list.forEach(sl => onSlot(key, sl));
		}
	};
	const toSlot = (def, sl, pid, historical = false) => {
		const out = {
			activity: def.id,
			skill: typeof sl.skillChoice === "string" && sl.skillChoice ? sl.skillChoice : null,
			mode: null,
			d20: null,
			total: null,
			nat: null,
			terrain: R.TRACKING_TERRAINS.some(t => t.key === sl.trackTerrain) ? sl.trackTerrain : "common",
			customName: asStr(sl.customName),
		};
		const roll = toRoll(sl.rollResult, pid, actBonus(def, out.skill), sl._critOverride, historical);
		if (roll) Object.assign(out, roll);
		return out;
	};
	const toRisk = (c) => {
		const d12 = asInt(c.riskRoll);
		const rolled = asInt(c.riskRollTotal);
		const rm = asInt(c.rmAtRoll) ?? (rolled != null && d12 != null ? rolled - d12 : null);
		const total = asInt(c.riskRollOverride) ?? rolled ?? (d12 != null ? d12 + (rm ?? 0) : null);
		if (total == null) return null;
		const face = d12 ?? (rolled != null && rm != null ? rolled - rm : null);
		return {d12: face, rm, total, range: R.classifyRiskRange(total, state.area.riskRanges), by: "typed"};
	};

	/* --- journey segments --- */
	const oSegs = asArr(asObj(old.journey).segments);
	const readSegment = (seg, i, historical) => {
		const o = asObj(oSegs[i]);
		let data = false;
		readSlots(o.activities, {
			historical,
			onSlot: (pid, sl) => {
				const def = ACT[sl.activity];
				if (!def) { unknownActs.add(sl.activity); return; }
				(seg.slots[pid] ||= []).push(toSlot(def, sl, pid, historical));
				data = true;
			},
			onBanter: (pid) => { if (historical || playerIds.has(pid)) { seg.banter[pid] = true; data = true; } },
		});
		for (const st of asArr(o.stealthSlots)) {
			if (!isObj(st) || !st.playerId) continue;
			const pid = `${st.playerId}`;
			if (!historical && !playerIds.has(pid)) { prunedOrphans++; continue; }
			const roll = toRoll(st.rollResult, pid, (p) => R.getSkillBonusFromData(p, "stealth"), null, historical);
			seg.stealth.on = true;
			data = true;
			if (roll?.total != null) seg.stealth.rolls[pid] = roll.total;
			else if (roll?.d20 != null) (seg.stealth.d20s ||= {})[pid] = roll.d20;
		}
		seg.risk = toRisk(o);
		if (seg.risk) {
			data = true;
			seg.encounterResolved = !!o.encounterResolved;
		}
		return data;
	};
	const extraSegs = oSegs.slice(numSegments).filter(o => isObj(o) && (o.riskRoll != null || Object.keys(asObj(o.activities)).length));
	if (extraSegs.length) unmap("extraSegments", `${extraSegs.length} segment${extraSegs.length > 1 ? "s" : ""} beyond the area's ${numSegments}`, "Not imported (the old tracker had already hidden them).");

	/* --- camp --- */
	const oCamp = asObj(old.camp);
	const camp = state.camp;
	let campData = false;
	camp.site = asStr(oCamp.siteDescription);
	if (camp.site) campData = true;
	if (oCamp.campfireActive) { camp.campfire = true; campData = true; }
	const addGuard = (pid, rollText) => {
		if (!playerIds.has(pid)) { prunedOrphans++; return; }
		if (!camp.guards.includes(pid)) camp.guards.push(pid);
		const roll = toRoll(rollText, pid, (p) => R.computeActivityBonus(p, GUARD_DEF, {}).total);
		if (roll?.total != null && !camp.guardRolls[pid]) camp.guardRolls[pid] = roll;
		campData = true;
	};
	readSlots(oCamp.activities, {
		onSlot: (pid, sl) => {
			if (sl.activity === "campfire") {
				if (camp.fire.by) { notes.push("Two people built the camp fire; only the first is kept as the fire keeper."); return; }
				const roll = toRoll(sl.rollResult, pid, actBonus(FIRE_DEF, sl.skillChoice), sl._critOverride);
				camp.fire = {by: pid, roll: roll?.total != null ? roll : null, none: false};
				camp.campfire = true;
				campData = true;
				return;
			}
			if (sl.activity === "guard") { addGuard(pid, sl.rollResult); return; }
			const def = CAMP_ACT[sl.activity];
			if (!def) { unknownActs.add(sl.activity); return; }
			(camp.slots[pid] ||= []).push(toSlot(def, sl, pid));
			campData = true;
		},
		onBanter: () => {},
	});
	for (const g of asArr(oCamp.guardSlots)) {
		if (isObj(g) && g.playerId) addGuard(`${g.playerId}`, g.rollResult);
	}
	camp.risk = toRisk(oCamp);
	if (camp.risk) {
		campData = true;
		camp.encounterResolved = !!oCamp.encounterResolved;
		const shiftDie = Math.max(1, camp.guards.length);
		Object.assign(camp.risk, {shiftDie, shift: 0, shiftBy: "typed"});
		let at = 0;
		while (at < camp.guards.length && camp.guardRolls[camp.guards[at]]) at++;
		camp.nightAt = at;
		if (camp.risk.range !== "empty" && camp.guards.length > 1) notes.push("The old tracker did not record which watch the night's event struck; it is set to the first watch.");
	}

	/* --- where the day is --- */
	// Read backwards: once there is a later step, never fill earlier raw rolls from today's party.
	let lastSeg = -1;
	for (let i = state.segments.length - 1; i >= 0; i--) {
		const data = readSegment(state.segments[i], i, campData || lastSeg !== -1);
		if (data && lastSeg === -1) lastSeg = i;
	}
	let oldRm = asInt(old.riskModifier);
	if (campData) {
		state.phase = "camp";
		camp.status = "active";
	} else if (lastSeg >= 0 || oldRm) {
		state.phase = "journey";
		state.cursor = Math.max(0, lastSeg);
	}
	if (state.phase !== "dawn") {
		const upTo = state.phase === "camp" ? state.segments.length : state.cursor;
		const labels = new Map(players.map(p => [p.id, p.name]));
		state.segments.forEach((seg, i) => {
			if (i < upTo) {
				seg.status = "resolved";
				seg.cond = {pace, weather: toWeather(segWeatherRaw(i))};
				const oldSeg = asObj(oSegs[i]);
				const recorded = [];
				for (const [act, delta] of Object.entries(asObj(oldSeg.activityGroupRm))) {
					const value = asInt(delta);
					if (value != null) recorded.push({kind: "roll", label: `${ACT[act]?.label || act} (recorded)`, value});
				}
				const stealthRm = asInt(oldSeg.stealthGroupRm);
				if (stealthRm != null) recorded.push({kind: "roll", label: "Party stealth (recorded)", value: stealthRm});
				for (const [pid, slots] of Object.entries(asObj(oldSeg.activities))) {
					for (const sl of Array.isArray(slots) ? slots : [slots]) {
						const value = asInt(sl?._rmAlwaysApplied);
						if (value) recorded.push({kind: "always", label: `${labels.get(pid) || pid} · ${ACT[sl.activity]?.label || sl.activity} (always)`, value});
					}
				}
				const stealthIds = asArr(oldSeg.stealthSlots).filter(st => st?.playerId).map(st => `${st.playerId}`);
				restoreLegacyHistory(state, i, {labels, recorded, stealthIds, stealthRm});
			} else if (i === upTo) seg.status = "active";
		});
		if (upTo) notes.push("Incomplete history: earlier steps keep recorded rolls and Risk, not guesses about the original party or check DCs.");
		if (state.phase === "journey") state.weather = toWeather(segWeatherRaw(state.cursor));
	}
	/* Per-segment weather: the segment about to run takes it as today's weather; later ones get it as planned weather, which the engine applies when each starts. */
	if (oWeather.perSegment && state.phase !== "camp") {
		if (state.phase === "dawn") state.weather = toWeather(segWeatherRaw(0));
		let prev = state.weather;
		let planned = 0;
		for (let i = state.phase === "dawn" ? 1 : state.cursor + 1; i < state.segments.length; i++) {
			const w = toWeather(segWeatherRaw(i));
			if (w !== prev) { state.segments[i].plannedWeather = w; planned++; }
			prev = w;
		}
		if (planned) notes.push(`Weather planned for ${planned} later segment${planned > 1 ? "s" : ""} was kept; it changes when that segment starts.`);
	}

	/* --- supplies --- */
	const oSupplies = asObj(old.supplies);
	if (Array.isArray(oSupplies.items)) state.supplies.items = _migrateSupplies(oSupplies.items);
	state.supplies.autoDeplete = oSupplies.autoDeplete ?? true;
	const supplyId = (nm) => state.supplies.items.find(it => it.name.toLowerCase() === asStr(nm).toLowerCase())?.id || asStr(nm);

	/* --- finished days --- */
	const oDays = asArr(oTimeline.days).filter(isObj);
	let droppedGains = false;
	state.timeline = oDays.map((d, ix) => {
		const results = asArr(d.riskRollResults).filter(isObj);
		const dayWeather = toWeather(d.weather);
		const dayPace = ["slow", "normal", "fast"].includes(d.pace) ? d.pace : "normal";
		const segs = results.length
			? results.map((r, i) => {
				const total = asInt(r.total);
				return {name: asStr(r.segment) || `Segment ${i + 1}`, pace: dayPace, weather: dayWeather, range: ["empty", "mild", "moderate", "intense"].includes(r.range) ? r.range : null, total};
			})
			: [];
		if (Object.keys(asObj(d.suppliesGained)).length) droppedGains = true;
		return {
			day: asInt(d.dayNumber) ?? ix + 1,
			date: "",
			note: asStr(d.notes),
			segments: segs,
			camp: null,
			rmEnd: asInt(d.rmEnd) ?? 0,
			used: Object.fromEntries(Object.entries(asObj(d.suppliesConsumed)).map(([k, v]) => [supplyId(k), asInt(v) ?? 0])),
			encounters: segs.filter(x => x.range === "intense").length,
			unresolved: [],
		};
	});
	if (droppedGains) unmap("suppliesGained", "Supplies gained on past days", "Past days keep what was used; gains are not shown in the new timeline.");
	state.day = Math.max(asInt(oTimeline.currentDayIndex) ?? 0, oDays.length) + 1;

	/* --- log --- */
	const oLog = asArr(old.log).filter(isObj);
	state.log = oLog.slice().reverse().map(e => ({t: _logTime(e), text: asStr(e.message)}));
	state.log.unshift({t: `Day ${state.day}`, text: "Imported from the DM Screen Journey Tracker"});

	// Steps with recorded rolls keep the old group checks; untouched steps use Primary and helpers.
	for (const step of [...state.segments, state.camp]) step.assist = !hasJobRolls(step);
	/* --- Risk: carry the old Risk Modifier over exactly --- */
	const enginePlayers = players.map(p => ({id: p.id, name: p.name, short: p.name, journeyActions: 2, ...(rosterPlayer(p.id) || {})}));
	if (oldRm == null) oldRm = new JourneyEngine({state, players: enginePlayers}).rmNow();
	else reconcileImportedRisk(state, oldRm, enginePlayers);

	/* --- notes for everything not carried over --- */
	for (const key of missingCustom) unmap("customWeatherType", `Weather “${key}”`, "Shown as Clear; its custom weather type was no longer in the save.");
	if (unknownActs.size) unmap("unknownActivity", `Unknown activities: ${[...unknownActs].join(", ")}`, "Not imported.");
	if (rawWithoutBonus) unmap("rawRollWithoutBonus", `${rawWithoutBonus} raw d20 roll${rawWithoutBonus > 1 ? "s" : ""} without a recorded bonus`, "Kept as the d20 only; today's bonuses are not used for earlier steps.");
	if (damagedBanter) unmap("banterFlag", "Some Banter ticks", "Not imported; an old save bug made them unreadable. Tick Banter again where needed.");
	if (prunedOrphans) notes.push(`Dropped ${prunedOrphans} assignment${prunedOrphans > 1 ? "s" : ""} for heroes no longer in the party.`);
	if (rollMode === "raw" && !roster.length && players.some(p => p.fromPartyTracker)) notes.push("Rolls were entered as raw d20s; Party Tracker heroes need their totals re-entered.");
	if (state.rmManual.length) {
		const v = state.rmManual[0].value;
		notes.push(`Risk was ${oldRm >= 0 ? "+" : ""}${oldRm} on the DM Screen. The part not explained by today's rolls (${v >= 0 ? "+" : ""}${v}) is one ledger entry, so Risk still reads ${oldRm >= 0 ? "+" : ""}${oldRm}.`);
	}

	/* Party Tracker heroes were synced into every panel automatically, so they alone don't mean it was used. */
	const isEmpty = !players.some(p => !p.fromPartyTracker) && !campData && lastSeg < 0 && !oDays.length && !oldRm && !journeyName && !area.name && !oLog.length
		&& !state.supplies.items.some(it => it.count);

	return {
		name,
		state,
		players,
		manualPlayers: players.filter(p => !p.fromPartyTracker),
		dayCount: state.day,
		riskModifier: oldRm,
		isEmpty,
		notes,
		unmapped,
	};
}

/**
 * Old custom weather types (`custom_<uid>`, DC −5..+10, Risk −5..+10, pace null|"slow") → engine
 * `customWeather` entries (`custom-<uid>`, DC −10..+10, Risk −5..+5). Returns `[{oldKey, def}]`.
 */
function _migrateCustomWeather (types, notes) {
	const out = [];
	const used = new Set();
	const clamped = [];
	let withRisk = 0;
	for (const ct of asArr(types).filter(isObj)) {
		const oldKey = asStr(ct.key);
		if (!oldKey || R.WEATHER_PRESETS[oldKey] || out.some(w => w.oldKey === oldKey)) continue;
		const label = asStr(ct.label).trim() || "Custom weather";
		const base = `custom-${oldKey.replace(/^custom[_-]?/, "").replace(/[^\w-]+/g, "-") || "weather"}`;
		let key = base;
		for (let n = 2; used.has(key); n++) key = `${base}-${n}`;
		used.add(key);
		const dc = asInt(ct.dcMod) ?? 0;
		const rm = asInt(ct.rmMod) ?? 0;
		const def = {
			key,
			label,
			icon: asStr(ct.icon).trim() || "\u2753",
			dcMod: Math.max(-10, Math.min(10, dc)),
			rmMod: Math.max(-5, Math.min(5, rm)),
			paceRestrict: ["slow", "normal", "fast"].includes(ct.paceRestrict) ? ct.paceRestrict : null,
			effects: asArr(ct.effects).map(x => asStr(x).trim()).filter(Boolean),
			custom: true,
		};
		if (def.dcMod !== dc || def.rmMod !== rm) clamped.push(label);
		if (def.rmMod) withRisk++;
		out.push({oldKey, def});
	}
	if (out.length) notes.push(`Custom weather kept: ${out.map(w => w.def.label).join(", ")}.`);
	if (clamped.length) notes.push(`Weather modifiers were capped to the new limits (DC ±10, Risk ±5) for ${clamped.join(", ")}.`);
	if (withRisk) notes.push("Imported custom weather modifiers are suggestions. Add them under Adjust Risk if needed. Travel, fire and water effects already listed in the Risk ledger count automatically.");
	return out;
}

/**
 * The old area weather table → `{weatherTablePreset}` when it equals a preset, else the closest preset
 * plus the table itself as `weatherTable` (custom keys remapped, weights clamped to 0..99).
 */
function _migrateWeatherTable (table, customKey, unmap) {
	const rows = asArr(table).filter(r => isObj(r) && r.weatherKey);
	if (!rows.length) return {weatherTablePreset: "temperate"};
	const sig = (t) => t.map(r => `${r.weatherKey}:${r.weight}`).sort().join("|");
	const s = sig(rows);
	for (const [key, preset] of Object.entries(R.WEATHER_TABLE_PRESETS)) if (sig(preset.table) === s) return {weatherTablePreset: key};

	const own = [];
	let dropped = 0;
	for (const r of rows) {
		const k = R.WEATHER_PRESETS[r.weatherKey] ? r.weatherKey : customKey.get(r.weatherKey);
		if (!k) { dropped++; continue; }
		if (own.some(x => x.weatherKey === k)) continue;
		own.push({weatherKey: k, weight: Math.max(0, Math.min(99, asInt(r.weight) ?? 0))});
	}
	if (dropped) unmap("customWeatherTable", `${dropped} row${dropped > 1 ? "s" : ""} of the area's weather table`, "Dropped; their custom weather type was no longer in the save.");
	/* Closest preset (shared share of weight), so "pick a preset" in Setup starts somewhere sensible. */
	const share = (t) => { const sum = t.reduce((a, r) => a + Math.max(0, r.weight), 0) || 1; return new Map(t.map(r => [r.weatherKey, Math.max(0, r.weight) / sum])); };
	const mine = share(own);
	let best = "temperate";
	let bestScore = -1;
	for (const [key, preset] of Object.entries(R.WEATHER_TABLE_PRESETS)) {
		const theirs = share(preset.table);
		const score = [...mine].reduce((a, [k, v]) => a + Math.min(v, theirs.get(k) || 0), 0);
		if (score > bestScore) { best = key; bestScore = score; }
	}
	return own.length ? {weatherTablePreset: best, weatherTable: own} : {weatherTablePreset: best};
}

/**
 * Make the imported journey's Risk read exactly `riskModifier` with these players: the engine derives
 * Risk from the rolls, and one ledger entry ({@link IMPORTED_RISK_LABEL}) holds the rest. Call it again
 * whenever the players the page will use differ from those given to {@link migrateJourney}.
 * Mutates and returns `state`.
 *
 * @param {object} state Engine v1 state from {@link migrateJourney}.
 * @param {number} riskModifier The old panel's Risk Modifier (`MigratedJourney.riskModifier`).
 * @param {object[]} players Engine players ({@link JourneyPlayer}).
 */
export function reconcileImportedRisk (state, riskModifier, players) {
	state.rmManual = asArr(state.rmManual).filter(r => r?.id !== "import-dmscreen");
	const derived = new JourneyEngine({state, players: asArr(players), now: () => 0}).rmNow();
	if ((riskModifier || 0) !== derived) {
		state.rmManual.push({id: "import-dmscreen", at: state.phase === "camp" ? "camp" : `seg:${state.cursor}`, value: (riskModifier || 0) - derived, label: IMPORTED_RISK_LABEL, kind: "manual"});
	}
	return state;
}

/* ---------- Players ---------- */

const PID_KEYED = (s) => [...asArr(s.segments).flatMap(seg => [seg.slots, seg.banter, seg.stealth?.rolls, seg.stealth?.d20s]), s.camp?.slots, s.camp?.guardRolls].filter(isObj);

/**
 * Bring an imported journey's heroes into the page's manual party (used when no Party Tracker party is
 * linked). Each old hero is matched to a manual hero by id, then by name (case-insensitive); a name
 * match renames the hero's assignments in the state to the manual hero's id. Heroes with no match are
 * added. The untouched default party ("Hero 1".."Hero 4") is replaced rather than added to.
 * Pure: returns copies.
 *
 * @param {object} state Engine v1 state from {@link migrateJourney}.
 * @param {MigratedPlayer[]} oldPlayers The old roster (`MigratedJourney.players`).
 * @param {object[]} manualParty The page's manual records ({id, name, level, journeyActions, skillBonuses}).
 * @param {{isDefault?: boolean}} [opts] `isDefault`: the manual party is still the untouched default.
 * @returns {{state: object, manual: object[], added: string[]}} `added`: names of heroes newly added.
 */
export function adoptManualPlayers (state, oldPlayers, manualParty, {isDefault = false} = {}) {
	const s = clone(state);
	const manual = isDefault ? [] : asArr(manualParty).filter(isObj).map(r => ({...r}));
	const added = [];
	const rename = new Map();
	for (const op of asArr(oldPlayers).filter(isObj)) {
		const id = asStr(op.id);
		const name = asStr(op.name).trim() || "Hero";
		if (!id) continue;
		if (manual.some(r => `${r.id}` === id)) continue;
		const byName = manual.find(r => asStr(r.name).trim().toLowerCase() === name.toLowerCase());
		if (byName) { rename.set(id, `${byName.id}`); continue; }
		manual.push({id, name, level: 1, journeyActions: 1, skillBonuses: {}});
		added.push(name);
	}
	if (rename.size) {
		for (const seg of asArr(s.segments)) {
			for (const p of seg.history?.participants || []) p.id = rename.get(p.id) || p.id;
		}
		for (const obj of PID_KEYED(s)) {
			for (const [from, to] of rename) {
				if (!(from in obj)) continue;
				if (!(to in obj)) obj[to] = obj[from];
				delete obj[from];
			}
		}
		if (s.camp) {
			s.camp.guards = [...new Set(asArr(s.camp.guards).map(g => rename.get(g) || g))];
			if (s.camp.fire?.by && rename.has(s.camp.fire.by)) s.camp.fire.by = rename.get(s.camp.fire.by);
		}
	}
	return {state: s, manual, added};
}

/** Old supplies (`dailyBurn` per day, party-size sync for default Rations/Water) → engine items. */
function _migrateSupplies (items) {
	const defaults = Object.fromEntries(DEFAULT_SUPPLIES().map(d => [d.id, d]));
	const usedIds = new Set();
	return items.filter(isObj).map((it, ix) => {
		const nm = asStr(it.name);
		const lc = nm.trim().toLowerCase();
		const count = Math.max(0, asInt(it.count) ?? 0);
		const burn = Math.max(0, asInt(it.dailyBurn) ?? 0);
		const unit = asStr(it.unit);
		if (it.isDefault && defaults[lc] && !usedIds.has(lc)) {
			usedIds.add(lc);
			const def = defaults[lc];
			if ((lc === "rations" || lc === "water") && it._autoBurn !== false) return {...def, name: nm || def.name, count, unit: unit || def.unit};
			const {perPerson: _p, flat: _f, ...rest} = def;
			return {...rest, name: nm || def.name, count, unit, flat: burn};
		}
		let id = asStr(it.id) || `supply-${ix}`;
		while (usedIds.has(id)) id = `${id}-${ix}`;
		usedIds.add(id);
		return {id, name: nm, count, unit, flat: burn};
	});
}

function _logTime (e) {
	const ts = typeof e.timestamp === "number" || typeof e.timestamp === "string" ? new Date(e.timestamp) : null;
	const when = ts && !Number.isNaN(ts.getTime()) ? ts.toISOString().slice(0, 10) : null;
	return `DM Screen${when ? ` · ${when}` : ""}`;
}

/* ---------- 3. Plan the import ---------- */

/**
 * One journey the page can offer for review.
 * @typedef {object} ImportItem
 * @property {string} sourcePath From {@link DmScreenJourneyRef}; use as a stable key.
 * @property {string} label Where it was, for the picker.
 * @property {string} location Source slot and panel, without the title.
 * @property {string} slotLabel The DM Screen save slot it came from.
 * @property {string} name Journey name.
 * @property {number} dayCount Days covered (finished days plus the current one).
 * @property {MigratedJourney} journey The converted journey (`journey.state` is the engine state).
 */

/**
 * Panels that were never used are left out. Even a single journey needs confirmation.
 *
 * @param {DmScreenJourneyRef[]} journeys The output of {@link extractDmScreenJourneys}.
 * @param {{players?: object[]}} [opts] Passed to {@link migrateJourney} for each journey.
 * @returns {{mode: "none"|"picker", items: ImportItem[]}}
 */
export function planImport (journeys, opts = {}) {
	const items = asArr(journeys)
		.filter(isObj)
		.map(ref => {
			const journey = migrateJourney(ref.rawState, opts);
			return {sourcePath: asStr(ref.sourcePath), location: asStr(ref.location), label: asStr(ref.label), slotLabel: asStr(ref.slotLabel), name: journey.name, dayCount: journey.dayCount, journey};
		})
		.filter(it => !it.journey.isEmpty);
	return {mode: items.length ? "picker" : "none", items};
}

/** Preview and commit use the same selection, in board order. Never drop heroes from a trip in progress. */
export function planManualImport (items, manual, {replaceExamples = false} = {}) {
	let list = manual;
	const rows = items.map(item => {
		const {state, manual: next, added} = adoptManualPlayers(item.journey.state, item.journey.players, list, {isDefault: replaceExamples && list === manual});
		if (added.length) list = next;
		return {item, state, added};
	});
	return {rows, nextManual: list === manual ? null : list};
}
