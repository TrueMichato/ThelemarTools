/**
 * Journey Tracker engine (js/journeytracker/journeytracker-engine.js) — the "Design D" rules.
 *
 * Ports the mockup regression scripts (jt-eng-test Part 2, jt-guard-test) and adds a focused case for
 * journey rules: weather adjustments, failed fires, the camp order, one guard per watch,
 * banter on top of a job, the Party sneak tally, Dawn planning, rest stops, non-blocking Intense
 * encounters, and undo.
 */

import {
	JourneyEngine,
	createJourneyState,
	DEFAULT_STORAGE_KEY,
	STATE_VERSION,
	FIRE_DEF,
	MAX_EXTRA,
	R,
	jobsText,
} from "../../js/journeytracker/journeytracker-engine.js";

/* ---------- Fixtures (literals, so arrays live in the test realm) ---------- */

const lvl5 = (name) => [{name, level: 5}];
const player = (id, name, cls, journeyActions, abilities, skillProficiencies, toolProficiencies, passivePerception) => ({
	id,
	name,
	short: name.split(" ")[0],
	initials: name.split(" ").map(w => w[0]).join(""),
	journeyActions,
	profBonus: 3,
	passivePerception,
	abilities,
	classes: lvl5(cls),
	skillProficiencies,
	toolProficiencies,
	overrides: {},
});

const makeParty = () => [
	player("kaelen", "Kaelen Thorn", "Ranger", 2, {str: 12, dex: 16, con: 14, int: 10, wis: 16, cha: 8}, {survival: 1, perception: 1, stealth: 1, nature: 1, animalHandling: 1}, ["Cartographer's Tools"], 16),
	player("mirela", "Mirela Vance", "Bard", 1, {str: 8, dex: 14, con: 12, int: 12, wis: 12, cha: 18}, {performance: 2, persuasion: 1, perception: 1, stealth: 1, history: 1}, ["Musical Instrument (Lute)"], 14),
	player("osric", "Osric Hale", "Cleric", 1, {str: 14, dex: 10, con: 14, int: 12, wis: 18, cha: 12}, {religion: 1, medicine: 1, insight: 1, history: 1}, ["Herbalism Kit"], 14),
	player("tamsin", "Tamsin Reed", "Rogue", 1, {str: 10, dex: 18, con: 12, int: 14, wis: 13, cha: 12}, {stealth: 2, investigation: 2, perception: 1, sleightOfHand: 1, acrobatics: 1}, ["Thieves' Tools", "Navigator's Tools"], 14),
	player("gorrik", "Gorrik Stone", "Fighter", 1, {str: 18, dex: 12, con: 16, int: 8, wis: 12, cha: 10}, {athletics: 1, survival: 1, intimidation: 1}, ["Cook's Utensils"], 11),
];

const AREA = {
	name: "Thornwood Marches",
	baseDc: 12,
	segmentNames: ["Morning", "Midday", "Afternoon"],
	riskRanges: {mild: {min: 1, max: 4}, moderate: {min: 5, max: 10}, intense: {min: 11, max: 99}},
	weatherTablePreset: "temperate",
};

/** Seeded LCG so un-queued rolls are still deterministic. */
const lcg = (seed = 12345) => () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };

/** In-memory storage that records every write. */
const memStorage = (initial = {}) => {
	const data = {...initial};
	const writes = [];
	return {data, writes, get: (k) => data[k] ?? null, set: (k, v) => { data[k] = v; writes.push([k, v]); }};
};

/**
 * An engine with the demo party, a fixed clock, a seeded RNG and a dice queue: `e.queue(20, 3)` makes
 * the next dice return 20 then 3, whatever their size. Un-queued dice fall back to the seeded RNG.
 */
const makeEngine = (opts = {}) => {
	const rng = lcg(opts.seed);
	const queue = [];
	let t = 1_700_000_000_000;
	const e = new JourneyEngine({
		state: createJourneyState({journeyName: "Road to Vel Anor", startDate: "14 Leafturn", area: AREA}),
		players: makeParty(),
		rng,
		dice: (n) => (queue.length ? queue.shift() : 1 + Math.floor(rng() * n)),
		now: () => t++,
		...opts,
	});
	e.queue = (...vals) => { queue.push(...vals); return e; };
	return e;
};

/** Dawn → Morning → Midday → Afternoon → Camp. */
const toCamp = (e) => { e.startDay(); e.advance(); e.advance(); e.advance(); return e; };

/** Camp with Osric on the fire, Kaelen scouting and three guards, as in the mockup's guard script. */
const campWithGuards = (e) => {
	toCamp(e);
	e.setFireKeeper("osric");
	e.assignNext("camp", "kaelen", "scout");
	["tamsin", "mirela", "gorrik"].forEach(p => e.toggleGuard(p));
	return e;
};

/* ---------- New journey ---------- */

describe("new journey", () => {
	test("opens on Dawn of Day 1 with no demo data", () => {
		const e = new JourneyEngine();
		expect(e.s.v).toBe(STATE_VERSION);
		expect(e.s.phase).toBe("dawn");
		expect(e.s.day).toBe(1);
		expect(e.players).toEqual([]);
		expect(e.s.segments.every(x => x.status === "upcoming" && !Object.keys(x.slots).length)).toBe(true);
		expect(e.s.timeline).toEqual([]);
		expect(e.nextAction().kind).toBe("startDay");
		expect(e.ledger()).toEqual([]);
		expect(e.nudgeRisk(1)).toBeNull();
	});

	test("startDay opens the Morning and is a no-op once the day has started", () => {
		const e = makeEngine();
		e.startDay();
		expect(e.s.phase).toBe("journey");
		expect(e.s.cursor).toBe(0);
		expect(e.s.segments[0].status).toBe("active");
		expect(e.startDay()).toBeNull();
	});

	test("timeline markdown drops empty header parts and a date that only restates the day", () => {
		const blank = new JourneyEngine({formatDate: (d) => `Day ${d}`});
		blank.newDay({nextWeather: "clear"});
		expect(blank.timelineMarkdown()).toMatch(/^# Untitled journey\n\n## Day 1\n/);

		const named = makeEngine({formatDate: () => "15 Leafturn"});
		named.newDay({nextWeather: "clear"});
		expect(named.timelineMarkdown()).toMatch(/^# Road to Vel Anor\n\*.+ · started 14 Leafturn\*\n\n## Day 1 — 15 Leafturn\n/);
	});

	test("reading partial archived flags keeps recorded locations and never invents a watch", () => {
		const day = {day: 1, segments: [], unresolved: [null, {where: "Ford"}, {where: "Camp", watch: -1}, {watch: 0}]};
		const e = makeEngine({state: {...createJourneyState(), day: 2, timeline: [day]}});
		const before = JSON.stringify(e.s);
		expect(e.archivedEncounterLocations(e.s.timeline[0])).toEqual(["Ford", "Camp", "location not recorded, watch 1"]);
		expect(e.timelineMarkdown().split("\n").filter(line => line.includes("Unresolved encounter"))).toEqual([
			"- ⚠ Unresolved encounter · Ford",
			"- ⚠ Unresolved encounter · Camp",
			"- ⚠ Unresolved encounter · location not recorded, watch 1",
		]);
		expect(JSON.stringify(e.s)).toBe(before);
		expect(e.undoDepth()).toBe(0);
	});
});

/* ---------- Dice injection ---------- */

describe("injected dice", () => {
	test("a queued natural 20 is a critical success", () => {
		const e = makeEngine();
		e.startDay();
		e.assignNext(0, "kaelen", "navigate");
		e.queue(20).rollFor(0, "kaelen", 0);
		const sl = e.slots(0, "kaelen")[0];
		expect(sl.nat).toBe(20);
		expect(sl.dice).toEqual([20]);
		expect(e.outcome(0, "kaelen", 0).key).toBe("critSuccess");
	});

	test("advantage rolls two dice and keeps the higher", () => {
		const e = makeEngine();
		e.setPace("slow");
		e.startDay();
		e.assignNext(0, "kaelen", "scout");
		expect(e.advantage(0, "scout").mode).toBe("adv");
		e.queue(4, 17).rollFor(0, "kaelen", 0);
		const sl = e.slots(0, "kaelen")[0];
		expect(sl.dice).toEqual([4, 17]);
		expect(sl.d20).toBe(17);
	});
});

/* ---------- Weather ---------- */

describe("weather mechanics", () => {
	test.each(["heavyRain", "blizzard"])("%s puts nothing in the ledger", (key) => {
		const e = makeEngine();
		e.setWeather(key);
		e.startDay();
		e.assignNext(0, "kaelen", "navigate");
		e.setTotal(0, "kaelen", 0, 20);
		expect(e.ledger()).toEqual([]);
		expect(e.rmNow()).toBe(0);
		e.advance();
		e.advance();
		e.advance();
		expect(e.ledger().some(x => /weather|rain|blizzard/i.test(x.label))).toBe(false);
	});

	test.each(["rain", "acidRain"])("%s adjusts individual checks and adds Risk only after a failed fire", (weather) => {
		const e = makeEngine();
		e.setPace("slow");
		e.assignNext(0, "kaelen", "scout");
		e.assignNext(0, "tamsin", "track");
		const scout = e.bonus(0, "kaelen", 0).total;
		const track = e.bonus(0, "tamsin", 0).total;
		const stealth = e.stealthBonus(0, "tamsin");
		e.setWeather(weather);
		e.startDay();
		expect(e.bonus(0, "kaelen", 0).total).toBe(scout - 2);
		expect(e.bonus(0, "tamsin", 0).total).toBe(track - 2);
		e.queue(10);
		e.rollStealthFor(0, "tamsin");
		expect(e.seg(0).stealth.rolls.tamsin).toBe(10 + stealth + 2);
		expect(e.dc(0, "scout").dc).toBe(AREA.baseDc);
		e.goTo("camp");
		e.setFireKeeper("kaelen");
		expect(e.fireDc().dc).toBe(AREA.baseDc + 2);
		expect(e.ledger().filter(x => x.kind === "weather")).toEqual([]);
		e.setFireTotal(AREA.baseDc + 1);
		expect(e.ledger().filter(x => x.kind === "weather")).toEqual([expect.objectContaining({label: `${e.wx(weather).label} · Campfire failed`, value: 1})]);
		e.setFireTotal(AREA.baseDc + 2);
		expect(e.ledger().filter(x => x.kind === "weather")).toEqual([]);
	});

	test("Storm caps Fast, changes checks, and counts once per travel segment but not at a stop or Camp", () => {
		const e = makeEngine();
		e.setPace("fast");
		e.setWeather("storm");
		e.addRestStop(1);
		e.startDay();
		expect(e.setPace("fast")).toBeNull();
		expect(e.cond(0).pace).toBe("normal");
		expect(e.advantage(0, "scout").mode).toBe("dis");
		expect(e.dc(0, "navigate").dc).toBe(AREA.baseDc + 2);
		expect(e.rollRisk(0, 4)).toMatchObject({rm: 1, total: 5});
		expect(e.setWeather("clear")).toBeNull();
		e.advance();
		expect(e.rmNow()).toBe(1);
		e.advance();
		expect(e.rmNow()).toBe(2);
		e.setWeather("clear");
		expect(e.cond(2).pace).toBe("fast");
		expect(e.rmNow()).toBe(1);
		e.goTo("camp");
		expect(e.ledger().filter(x => x.kind === "weather").map(x => x.where)).toEqual(["Morning"]);
	});

	test("Fog blocks an existing Track job and makes the Stealth roll use the higher die", () => {
		const e = makeEngine();
		e.setPace("slow");
		e.startDay();
		e.assignNext(0, "tamsin", "track");
		e.setWeather("fog");
		expect(e.dc(0, "track").impossible).toBe(true);
		expect(e.rollAllRemaining(0)).toBe(0);
		expect(e.setTotal(0, "tamsin", 0, 30)).toBeNull();
		e.queue(2, 19);
		e.rollStealthFor(0, "tamsin");
		expect(e.seg(0).stealth.rolls.tamsin).toBe(19 + e.stealthBonus(0, "tamsin"));
	});

	test("a hot Fast segment carries hydration into a clear Camp; undo restores the decision", () => {
		const e = makeEngine();
		e.assignNext(0, "kaelen", "forage");
		const forage = e.bonus(0, "kaelen", 0).total;
		e.setWeather("extremeHeat");
		expect(e.bonus(0, "kaelen", 0).total).toBe(forage - 5);
		e.setPace("fast");
		e.startDay();
		e.setSupply("water", 20);
		e.advance();
		e.setWeather("clear");
		e.goTo("camp");
		e.setFireKeeper(null);
		expect(e.needsWaterDecision()).toBe(true);
		expect(e.rollRisk("camp", 4)).toBeNull();
		e.setWaterDrank(true);
		expect(e.daySummary().supplies.find(x => x.id === "water").used).toBe(10);
		e.setWaterDrank(false);
		expect(e.daySummary().supplies.find(x => x.id === "water").used).toBe(0);
		expect(e.rollRisk("camp", 4)).toMatchObject({rm: 3, total: 7});
		e.undo();
		e.undo();
		expect(e.rmNow()).toBe(1);
		expect(e.s.camp.waterDrank).toBe(true);
	});

	test("a custom Acid Rain template persists mechanics and freezes the rules used for finished steps", () => {
		const e = makeEngine();
		const storm = e.saveCustomWeather({label: "Aether squall", template: "storm", intensity: "Extreme"});
		const acid = e.saveCustomWeather({label: "Caustic shower", template: "acidRain", dcMod: 1});
		e.setWeather(storm);
		e.startDay();
		e.advance();
		e.removeCustomWeather(storm);
		e.setWeather(acid);
		e.goTo("camp");
		const reloaded = makeEngine({state: e.s});
		expect(reloaded.weatherAt(0)).toMatchObject({label: "Aether squall", intensity: "Extreme", travelRisk: 1});
		expect(reloaded.rmBefore("camp")).toBe(1);
		expect(reloaded.fireDc().dc).toBe(AREA.baseDc + 3);
		expect(reloaded.weatherAt("camp").effects.join(" ")).toMatch(/1d6 acid damage.*full cover.*after 2 hours/);
	});

	test("a recorded Storm and rainy rest survive template changes, a correction, a reset and Undo", async () => {
		const e = makeEngine();
		const key = e.saveCustomWeather({label: "Squall", template: "storm", rmMod: 5});
		e.setPace("fast");
		e.setWeather(key);
		e.addRestStop(1);
		e.startDay();
		e.assignNext(0, "kaelen", "navigate");
		e.setTotal(0, "kaelen", 0, 14);
		expect(e.rollRisk(0, 5)).toMatchObject({rm: 1, total: 6});
		e.saveCustomWeather({key, label: "Downpour", template: "acidRain", dcMod: 1});
		e.advance();
		e.assignNext(1, "kaelen", "campfire");
		e.setTotal(1, "kaelen", 0, 14);
		e.advance();
		e.removeCustomWeather(key);
		expect(e.rollRisk(2, 8)).toMatchObject({total: 11, rm: 3});
		e.resolveEncounter(2);
		e.advance();
		const loaded = makeEngine({state: e.s, players: [], dice: () => { throw new Error("unexpected reroll"); }});
		expect(loaded.weatherAt(0)).toMatchObject({label: "Squall", maxPace: "normal", travelRisk: 1});
		expect(loaded.outcome(0, "kaelen", 0)).toEqual({dc: 14, key: "success"});
		expect(loaded.outcome(1, "kaelen", 0)).toEqual({dc: 15, key: "fail"});
		expect(loaded.ledger().filter(x => x.kind === "weather").map(x => x.value)).toEqual([1, 1]);
		const plan = loaded.reopen(1).preview({jobs: [{pid: "kaelen", k: 0, total: 15}]});
		expect(plan.after.history.entries).toMatchObject([{kind: "setup", value: 1}, {kind: "roll", value: 0}]);
		expect(plan.steps[1]).toMatchObject({reset: {before: -3, after: -2}, projected: {total: 10, rm: 2}});
		await plan.confirm("Fire succeeded");
		expect(loaded.rmNow()).toBe(0);
		expect(loaded.seg(2).risk.total).toBe(11);
		expect(loaded.reopen(1).preview().error).toMatch(/nothing changed/i);
		loaded.undo();
		expect(loaded.s).toEqual(e.s);
	});

	test("Heat carried to clear Camp gates Night and preserves water stock through a correction and day close", async () => {
		const e = makeEngine();
		const key = e.saveCustomWeather({label: "Sirocco", template: "extremeHeat", rmMod: 4});
		e.setSupply("water", 20);
		e.setWeather(key);
		e.setPace("fast");
		e.startDay();
		e.rollRisk(0, 4);
		e.removeCustomWeather(key);
		e.goTo("camp");
		e.setFireKeeper(null);
		expect(e.nextAction().kind).toBe("water");
		expect(e.rollRisk("camp", 4)).toBeNull();
		e.setWaterDrank(false);
		expect(e.rollRisk("camp", 4)).toMatchObject({total: 7, rm: 3});
		const loaded = makeEngine({state: e.s});
		const plan = loaded.reopen(0).preview({adjustment: 1});
		expect(plan.after.risk).toBe(4);
		await plan.confirm("Another traveler");
		expect(loaded.ledger().filter(x => x.kind === "weather").map(x => x.value)).toEqual([1, 2]);
		loaded.newDay({nextWeather: "clear"});
		expect(loaded.s.timeline[0]).toMatchObject({waterDrank: false, used: {water: 0}, rmEnd: 4, camp: {total: 7}, campWeather: {label: "Clear"}});
		expect(loaded.s.supplies.items.find(it => it.id === "water").count).toBe(20);
		loaded.undo();
		expect(loaded.rmNow()).toBe(4);
	});

	test("a Pages v1 checkpoint uses its own custom weather, not today's party, DC or a second weather charge", async () => {
		const s = createJourneyState();
		s.phase = "journey";
		s.cursor = 1;
		s.area.baseDc = 29;
		Object.assign(s.segments[0], {
			status: "resolved",
			cond: {pace: "normal", weather: "custom-1", weatherDef: {custom: true, label: "Squall", travelRisk: 1, rmMod: 4}},
			slots: {kaelen: [{activity: "scout", total: 12}]},
			risk: {d12: 6, rm: 0, total: 6, range: "moderate", by: "typed"},
		});
		delete s.segments[0].history;
		const e = makeEngine({state: s});
		expect(e.rmNow()).toBe(0);
		expect(e.segmentEntries(0).filter(row => row.kind === "weather")).toMatchObject([{value: 1}]);
		expect(e.dc(0, "scout").dc).toBeNull();
		expect(e.jobsAt(0)).toEqual([{who: "kaelen", pid: "kaelen", act: "Scout", result: null}]);
		expect(e.reopen(0).preview({jobs: [{pid: "kaelen", k: 0, total: 11}]}).error).toMatch(/unknown/i);
		const plan = e.reopen(0).preview({carry: {0: 0}});
		expect(plan.after.history.weather).toMatchObject({label: "Squall", travelRisk: 1});
		await plan.confirm("Check recorded Risk");
		e.newDay({nextWeather: "clear"});
		expect(e.timelineMarkdown()).toContain("Squall · Moderate (6)");
	});

	test.each(["Pages", "pre-template"])("%s active Rain checkpoint keeps its own carry even after a DC change, reload and close", version => {
		const s = createJourneyState();
		const pages = version === "Pages";
		const rm = pages ? -1 : 0;
		s.phase = "journey";
		s.weather = "rain";
		if (!pages) delete s.camp.waterDrank;
		Object.assign(s.segments[0], {
			status: "active",
			cond: pages ? {pace: "normal", weather: "rain"} : null,
			slots: {kaelen: [{activity: "scout", total: 11, mode: "typed"}]},
			risk: {d12: 8, rm, total: 8 + rm, range: "moderate", by: "typed"},
			riskContext: pages ? null : {ranges: s.area.riskRanges, manualIds: []},
		});
		const e = makeEngine({state: s});
		expect(e.rmNow()).toBe(rm);
		e.setArea({baseDc: 25});
		e.nudgeRisk(2);
		e.load(e.s);
		expect(e.rmNow()).toBe(rm + 2);
		expect(e.seg(0).risk).toEqual(s.segments[0].risk);
		expect(e.dc(0, "scout").dc).toBeNull();
		expect(e.outcome(0, "kaelen", 0)).toBeNull();
		e.clearRisk(0);
		expect(e.seg(0)).toMatchObject({cond: null, history: null, risk: null, riskContext: null});
		e.undo();
		e.advance();
		expect(e.rmBefore(1)).toBe(rm + 2);
		expect(e.seg(0).history.uncertain).toMatch(/incomplete/i);
		expect(e.reopen(0).preview({jobs: [{pid: "kaelen", k: 0, total: 10}]}).error).toMatch(/unknown/i);
	});

	test("Pages v1 skipped travel and a provably failed rainy rest keep earned Risk without a d12", () => {
		const s = createJourneyState();
		s.phase = "camp";
		s.area.baseDc = 30;
		s.segments[0].cond = {pace: "fast", weather: "extremeHeat"};
		s.segments[1].cond = {pace: "normal", weather: "storm"};
		Object.assign(s.segments[2], {kind: "rest", cond: {pace: "normal", weather: "rain"}, slots: {kaelen: [{activity: "campfire", total: 1, nat: null}]}});
		const e = makeEngine({state: s});
		expect(e.ledger().filter(x => x.kind === "weather").map(x => x.value)).toEqual([1, 1, 1]);
		expect(e.rmNow()).toBe(4);
		expect(e.needsWaterDecision()).toBe(true);
		e.load(e.s);
		expect(e.rmNow()).toBe(4);
		expect(e.seg(2).history.uncertain).toMatch(/incomplete/i);
	});

	test("a Pages rainy rest with an ambiguous 11 keeps the lit fire, not a guessed failure at today's DC", () => {
		const s = createJourneyState();
		s.phase = "journey";
		s.cursor = 1;
		s.area.baseDc = 30;
		Object.assign(s.segments[0], {kind: "rest", status: "resolved", cond: {pace: "normal", weather: "rain"}, slots: {kaelen: [{activity: "campfire", total: 11}]}});
		const e = makeEngine({state: s});
		expect(e.rmBefore(1)).toBe(1);
		expect(e.segmentEntries(0)).toMatchObject([{kind: "setup", value: 1}, {kind: "history", value: 0}]);
		expect(e.outcome(0, "kaelen", 0)).toBeNull();
		expect(e.reopen(0).preview().required).toMatchObject([{index: 0, before: 1}]);
	});

	test("pre-template Fast Heat never earns a new travel or hydration debit on load or correction", () => {
		const e = makeEngine();
		e.startDay();
		e.goTo("camp");
		delete e.s.camp.waterDrank;
		e.seg(0).cond = {pace: "fast", weather: "extremeHeat"};
		e.seg(0).history.weather = {label: "Extreme Heat", dcMod: 2};
		const loaded = makeEngine({state: e.s});
		expect(loaded.rmNow()).toBe(0);
		expect(loaded.needsWaterDecision()).toBe(false);
		expect(loaded.reopen(0).preview({adjustment: 1}).after.risk).toBe(1);
	});

	test.each(["Pages", "pre-template"])("%s v1 Night checkpoint preserves the original fire charge through the watch", version => {
		const s = createJourneyState();
		const pages = version === "Pages";
		const rm = pages ? 2 : 1;
		s.phase = "camp";
		s.weather = "rain";
		s.area.baseDc = 28;
		if (!pages) delete s.camp.waterDrank;
		Object.assign(s.camp, {
			status: "active",
			campfire: true,
			guards: ["mirela"],
			cond: pages ? {pace: "normal", weather: "rain"} : null,
			fire: {by: "kaelen", roll: {mode: "typed", total: 1}},
			risk: {d12: 8, rm, total: 8 + rm, range: "moderate", shift: 0, shiftDie: 1},
			riskContext: pages ? null : {ranges: s.area.riskRanges, manualIds: []},
		});
		const e = makeEngine({state: s});
		expect(e.rmNow()).toBe(rm);
		expect(e.segmentEntries("camp").filter(x => x.kind === "weather")).toHaveLength(pages ? 1 : 0);
		e.setGuardTotal("mirela", 20);
		e.nextWatch();
		e.load(e.s);
		expect(e.nightDone()).toBe(true);
		expect(e.rmNow()).toBe(rm);
		e.clearRisk("camp");
		expect(e.rmNow()).toBe(2);
	});

	// Camp serialized by cd21fb3fb after watch 1. No cond, history or waterDrank in this format.
	const nightSave = () => {
		const s = createJourneyState();
		s.phase = "camp";
		s.weather = "heavyRain";
		s.camp = {
			status: "active",
			campfire: false,
			site: "",
			slots: {},
			extra: {},
			guards: ["kaelen", "mirela"],
			guardRolls: {kaelen: {mode: "typed", d20: null, dice: null, total: 11, nat: null}},
			fire: {by: null, roll: null, none: true},
			cookNoFire: {on: false, reason: ""},
			nightAt: 1,
			risk: {d12: 8, rm: 0, total: 8, range: "moderate", by: "typed", shiftDie: 2, shift: 0, shiftBy: "auto"},
			riskContext: {ranges: s.area.riskRanges, manualIds: []},
			riskReview: null,
			encounterResolved: false,
		};
		return s;
	};

	test("pre-template Heavy Rain keeps the first watch's surprise and the next watch's lower die", () => {
		const state = nightSave();
		const e = makeEngine({state});
		expect(e.nightEvent()).toMatchObject({pid: "kaelen", outcome: {key: "fail", dc: 13}, pending: false});
		expect(e.nightEvent().text).toContain("party is surprised");
		expect(e.curWatch().pid).toBe("mirela");
		e.setArea({baseDc: 20});
		e.load(e.s);
		expect(e.guardDc().dc).toBe(13);
		expect(e.guardAdvantage().mode).toBe("dis");
		e.queue(19, 5).rollGuard("mirela");
		expect(e.s.camp.guardRolls.mirela).toMatchObject({dice: [19, 5], d20: 5, total: 9});
		expect(e.s.camp.guardRolls.kaelen).toEqual(state.camp.guardRolls.kaelen);
		expect(e.s.camp.risk).toEqual(state.camp.risk);
		expect(e.rmNow()).toBe(0);
	});

	test("pre-template Rain used +2 DC, and a critical camp Scout cancels watch disadvantage", () => {
		const state = nightSave();
		state.weather = "rain";
		state.camp.slots = {osric: [{activity: "scout", total: 20, nat: 20}]};
		const e = makeEngine({state});
		expect(e.guardOutcome("kaelen")).toEqual({key: "fail", dc: 12});
		expect(e.guardAdvantage()).toMatchObject({mode: null, adv: [expect.stringContaining("scouting")], dis: [expect.stringMatching(/rain/i)]});
		expect(e.queue(12).finishNight()).toBe(1);
		expect(e.s.camp.guardRolls.mirela.dice).toEqual([12]);
		expect(e.rmNow()).toBe(0);
	});

	test("a missing pre-template weather definition keeps recorded Perception without guessing surprise or dice", () => {
		const state = nightSave();
		state.weather = "custom-missing";
		const e = makeEngine({state, dice: () => { throw new Error("Watch rules unknown"); }});
		expect(e.guardDc().dc).toBeNull();
		expect(e.nightEvent()).toMatchObject({outcome: null, pending: false, text: expect.stringMatching(/11.*unknown/i)});
		expect(e.rollGuard("mirela")).toBeNull();
		expect(e.finishNight()).toBe(0);
		expect(e.curWatch().pid).toBe("mirela");
		e.setGuardTotal("mirela", 16);
		e.nextWatch();
		expect(e.nightDone()).toBe(true);
		expect(e.s.camp.guardRolls.kaelen).toEqual(state.camp.guardRolls.kaelen);
	});

	test("a pre-template Rain history keeps the old job, tracking and Stealth DCs during correction", () => {
		const e = makeEngine({players: makeParty().slice(0, 1)});
		e.setArea({baseDc: 10});
		e.setPace("slow");
		e.setWeather("rain");
		e.startDay();
		e.assignNext(0, "kaelen", "scout");
		e.assignNext(0, "kaelen", "track");
		e.setTotal(0, "kaelen", 0, 9);
		e.setTotal(0, "kaelen", 1, 15);
		e.toggleStealth(0);
		e.setStealthRoll(0, "kaelen", 10);
		e.rollRisk(0, 8);
		e.advance();
		delete e.s.camp.waterDrank;
		e.seg(0).slots.kaelen[0].total = 11;
		const h = e.seg(0).history;
		h.weather = {label: "Rain", dcMod: 2};
		h.checks.kaelen[0].difficulty = {dc: 12, impossible: false, notes: ["+2 Rain"]};
		const loaded = makeEngine({state: e.s, players: []});
		expect(loaded.advantage(0, "scout")).toMatchObject({mode: null, dis: ["Rain"]});
		const plan = loaded.reopen(0).preview({jobs: [{pid: "kaelen", k: 0, total: 10}]});
		expect(plan.before.history.checks.kaelen[0]).toMatchObject({difficulty: {dc: 12}, result: "fail"});
		expect(plan.after.history.checks.kaelen).toMatchObject([
			{difficulty: {dc: 12}, result: "fail"},
			{difficulty: {dc: 15}, result: "success"},
		]);
		expect(plan.after.history.stealth).toMatchObject({dc: 10, passes: 1, of: 1});
		expect(plan.after.risk).toBe(-2);
		expect(plan.steps[0].review).toBe(false);
	});

	test.each(["ranges", "manualIds"])("missing %s does not discard independent review evidence", missing => {
		const e = makeEngine();
		e.startDay();
		e.setWeather("storm");
		e.assignNext(0, "kaelen", "scout");
		e.setTotal(0, "kaelen", 0, 11);
		e.nudgeRisk(1);
		const id = e.s.rmManual[0].id;
		e.rollRisk(0, 8);
		e.advance();
		delete e.seg(0).riskContext[missing];
		e.setArea({riskRanges: {intense: {min: 7}}});
		const loaded = makeEngine({state: e.s});
		const plan = loaded.reopen(0).preview({jobs: [{pid: "kaelen", k: 0, total: 12}]});
		expect(plan.steps[0]).toMatchObject({before: 2, after: 1, risk: {total: 10}, projected: {rm: 1, total: 9, range: missing === "ranges" ? null : "moderate"}});
		const removal = loaded.reopen(0).preview({removeManual: [id]});
		expect(removal.steps[0].projected).toEqual(missing === "manualIds" ? {unknown: true} : {rm: 1, total: 9, range: null});
	});
});

describe("weather planned for later segments", () => {
	test("previews on the upcoming segment, then becomes the day's weather when it begins", () => {
		const e = makeEngine();
		e.planSegmentWeather(2, "rain");
		expect(e.cond(2).weather).toBe("rain");
		expect(e.cond(1).weather).toBe("clear");
		e.startDay();
		e.advance();
		expect(e.s.weather).toBe("clear");
		e.advance();
		expect(e.s.weather).toBe("rain");
		expect(e.s.segments[2].plannedWeather).toBeUndefined();
		expect(e.s.segments[1].cond.weather).toBe("clear");
		expect(e.s.log[0].text).toMatch(/Rain \(planned\)/);
	});
	test("only upcoming segments take a plan; clearing and removing the custom type drop it", () => {
		const e = makeEngine();
		e.startDay();
		expect(e.planSegmentWeather(0, "rain")).toBeNull();
		const key = e.saveCustomWeather({label: "Ashfall", dcMod: 2});
		e.planSegmentWeather(1, key);
		e.planSegmentWeather(2, "snow");
		e.planSegmentWeather(2, null);
		expect(e.s.segments[2].plannedWeather).toBeUndefined();
		e.removeCustomWeather(key);
		expect(e.s.segments[1].plannedWeather).toBeUndefined();
	});
});

/* ---------- Campfire + cook ---------- */

describe("campfire", () => {
	test("undecided, then No campfire is a decision of its own", () => {
		const e = toCamp(makeEngine());
		expect(e.isCamp).toBe(true);
		expect(e.fireState().text).toMatch(/not decided/i);
		e.setFireKeeper(null);
		expect(e.s.camp.fire.none).toBe(true);
		expect(e.fireState().text).toMatch(/no campfire/i);
		expect(e.ledger()).toEqual([]);
	});

	test("cook without a fire needs the override", () => {
		const e = toCamp(makeEngine());
		e.setFireKeeper(null);
		e.assignNext("camp", "osric", "cook");
		expect(e.dc("camp", "cook").impossible).toBe(true);
		e.setCookNoFire(true, "Heat Metal pan");
		expect(e.dc("camp", "cook").impossible).toBe(false);
		expect(e.s.camp.cookNoFire.reason).toBe("Heat Metal pan");
		expect(e.fireState().text).toMatch(/anyway \(override\)/);
		e.setCookNoFire(false);
		expect(e.dc("camp", "cook").impossible).toBe(true);
		expect(e.s.camp.cookNoFire.reason).toBe("");
	});

	test("a failed campfire still lights: +1 Risk and Cook can go ahead", () => {
		const e = toCamp(makeEngine());
		e.setFireKeeper("osric");
		e.assignNext("camp", "gorrik", "cook");
		e.setFireTotal(2);
		expect(e.fireOutcome().key).toBe("fail");
		expect(e.fireState().lit).toBe(true);
		expect(e.ledger()).toEqual([expect.objectContaining({label: "Campfire is lit", value: 1})]);
		expect(e.dc("camp", "cook").impossible).toBe(false);
	});

	test("a critically failed campfire is out: +2 flare, no +1, Cook blocked", () => {
		const e = toCamp(makeEngine());
		e.setFireKeeper("osric");
		e.assignNext("camp", "gorrik", "cook");
		e.setFireTotal(1, 1);
		expect(e.fireOutcome().key).toBe("critFail");
		expect(e.fireState().lit).toBe(false);
		const ledger = e.ledger();
		expect(ledger.some(x => x.label === "Campfire is lit")).toBe(false);
		expect(ledger).toEqual([expect.objectContaining({value: FIRE_DEF.rmOnCritFail})]);
		expect(e.rmNow()).toBe(2);
		expect(e.dc("camp", "cook")).toMatchObject({impossible: true, notes: ["The campfire failed"]});
	});

	test("an excellent fire gives Cook advantage", () => {
		const e = toCamp(makeEngine());
		e.setFireKeeper("osric");
		e.setFireTotal(25, 20);
		expect(e.advantage("camp", "cook").mode).toBe("adv");
	});
});

/* ---------- Camp order + the night ---------- */

describe("camp order and night watches", () => {
	test("fire → camp rolls → Risk → each guard on their own watch → day end", () => {
		const e = campWithGuards(makeEngine());
		expect(e.nextAction().kind).toBe("fire");
		e.setFireTotal(25);
		expect(e.nextAction().kind).toBe("roll");
		e.rollAllRemaining("camp");
		expect(e.nextAction().kind).toBe("risk");
		expect(e.s.camp.guardRolls).toEqual({});

		e.queue(1).rollRisk("camp", 4);
		expect(e.seg("camp").risk.range).not.toBe("intense");
		const order = [];
		for (let n = 0; n < 10 && e.nextAction().kind !== "newday"; n++) {
			const a = e.nextAction();
			order.push(a.kind === "guard" ? `guard:${a.pid}` : a.kind);
			if (a.kind === "guard") e.setGuardTotal(a.pid, 15);
			else if (a.kind === "watch") e.nextWatch();
			else if (a.kind === "encounter") e.resolveEncounter("camp");
		}
		expect(order).toEqual(["guard:tamsin", "watch", "guard:mirela", "watch", "guard:gorrik", "watch"]);
		expect(e.nightDone()).toBe(true);
	});

	test("the Risk roll picks the event's watch with a die sized to the guard count", () => {
		const e = campWithGuards(makeEngine());
		e.setFireTotal(25);
		e.rollAllRemaining("camp");
		e.queue(3).rollRisk("camp", 8);
		expect(e.s.camp.risk).toMatchObject({shiftDie: 3, shift: 2, shiftBy: "auto"});
		expect(e.nightEvent().watch.pid).toBe("gorrik");
		expect(e.watches().map(w => !!w.event)).toEqual([false, false, true]);
		e.queue(1).rerollNightShift();
		expect(e.nightEvent().watch.pid).toBe("tamsin");
	});

	test("a Quiet night has no event watch and no shift die", () => {
		const e = toCamp(makeEngine());
		e.setFireKeeper(null);
		e.toggleGuard("tamsin");
		e.rollRisk("camp", 0);
		expect(e.s.camp.risk.range).toBe("empty");
		expect(e.s.camp.risk.shift).toBeUndefined();
		expect(e.nightEvent()).toBeNull();
	});

	test("guards decide surprise only (ported jt-guard-test)", () => {
		const e = campWithGuards(makeEngine());
		e.setFireTotal(25);
		e.rollAllRemaining("camp");
		e.rollRisk("camp", 12);
		expect(e.seg("camp").risk.range).toBe("intense");

		e.setNightShift(0);
		const ev0 = e.nightEvent();
		expect(ev0.pending).toBe(true);
		expect(ev0.text).toMatch(/Waiting for .+'s Perception…/);
		expect(e.nextAction()).toMatchObject({kind: "guard", pid: "tamsin"});

		e.setNightShift(1);
		expect(e.nightEvent()).toMatchObject({pid: "mirela", pending: false, reached: false});
		expect(e.nightEvent().text).toMatch(/It comes during watch 2 — Mirela's watch/);

		const rmBefore = e.rmNow();
		e.setGuardTotal("tamsin", 20);
		expect(e.nextAction().kind).toBe("watch");
		e.nextWatch();
		expect(e.nightAt()).toBe(1);
		expect(e.nightEvent().pending).toBe(true);
		expect(e.nextAction().pid).toBe("mirela");

		e.setGuardTotal("mirela", 2, 1);
		expect(e.guardOutcome("mirela").key).toBe("critFail");
		expect(e.rmNow()).toBe(rmBefore);
		expect(e.ledger().some(x => /asleep|guard|watch/i.test(x.label))).toBe(false);
		expect(e.nightEvent().text).toMatch(/asleep — enemies get a free round/);
		expect(e.nightEvent().pending).toBe(false);
	});

	test("finishNight rolls every watch still to come; clearing the Risk roll restarts the night", () => {
		const e = toCamp(makeEngine());
		e.setFireKeeper(null);
		["tamsin", "mirela"].forEach(p => e.toggleGuard(p));
		expect(e.finishNight()).toBe(0);
		e.rollRisk("camp", 1);
		expect(e.finishNight()).toBe(2);
		expect(e.nightDone()).toBe(true);
		expect(Object.keys(e.s.camp.guardRolls).sort()).toEqual(["mirela", "tamsin"]);
		e.clearRisk("camp");
		expect(e.nightAt()).toBe(0);
	});

	test("no guards: the event finds nobody on watch", () => {
		const e = toCamp(makeEngine());
		e.setFireKeeper(null);
		e.rollRisk("camp", 6);
		expect(e.nightDone()).toBe(true);
		expect(e.nightEvent().text).toMatch(/No one is on watch/);
	});
});

/* ---------- Intense encounters never block ---------- */

describe("Intense encounters are suggested, never blocking", () => {
	const intenseNightAtWatch2 = () => {
		const e = campWithGuards(makeEngine());
		e.setFireTotal(25);
		e.rollAllRemaining("camp");
		e.rollRisk("camp", 12);
		e.setNightShift(1);
		e.setGuardTotal("tamsin", 20);
		e.nextWatch();
		e.setGuardTotal("mirela", 2, 1);
		return e;
	};

	test("at the event's watch the DM may step on without resolving", () => {
		const e = intenseNightAtWatch2();
		expect(e.nextAction()).toMatchObject({kind: "encounter", watch: 1, canContinue: true});
		expect(e.nextWatch()).toBeUndefined();
		expect(e.nightAt()).toBe(2);
		expect(e.nextAction()).toMatchObject({kind: "guard", pid: "gorrik"});
		expect(e.watches()[1]).toMatchObject({event: true, unresolved: true});
	});

	test("the unresolved encounter stays flagged through the night, the summary and the timeline", () => {
		const e = intenseNightAtWatch2();
		e.nextWatch();
		e.setGuardTotal("gorrik", 15);
		expect(e.nextAction().text).toMatch(/Dawn/);
		e.nextWatch();
		expect(e.nightDone()).toBe(true);
		expect(e.nextAction()).toMatchObject({kind: "encounter", canContinue: true});

		const unresolved = e.daySummary().unresolvedEncounters;
		expect(unresolved).toEqual([expect.objectContaining({at: "camp", where: "Camp", watch: 1, pid: "mirela"})]);

		e.newDay({nextWeather: "clear"});
		expect(e.s.phase).toBe("dawn");
		expect(e.s.timeline[0].unresolved).toEqual([{where: "Camp", watch: 1}]);
		expect(e.timelineMarkdown()).toMatch(/⚠ Unresolved encounter · Camp, watch 2/);
	});

	test("finishNight is not blocked by an unresolved encounter", () => {
		const e = intenseNightAtWatch2();
		expect(e.finishNight()).toBe(1);
		expect(e.nightDone()).toBe(true);
		expect(e.unresolvedEncounters()).toHaveLength(1);
	});

	test("resolving it clears the flag and resets Risk to 0 with a visible entry", () => {
		const e = intenseNightAtWatch2();
		e.nudgeRisk(2);
		expect(e.rmNow()).not.toBe(0);
		e.resolveEncounter("camp");
		expect(e.unresolvedEncounters()).toEqual([]);
		expect(e.rmNow()).toBe(0);
		expect(e.ledger().at(-1)).toMatchObject({kind: "reset"});
		expect(e.nextAction().kind).toBe("watch");
	});

	test("an Intense travel segment can be left unresolved", () => {
		const e = makeEngine();
		e.startDay();
		e.assignNext(0, "kaelen", "navigate");
		e.setTotal(0, "kaelen", 0, 20);
		e.rollRisk(0, 12);
		expect(e.seg(0).risk.range).toBe("intense");
		expect(e.nextAction()).toMatchObject({kind: "encounter", canContinue: true});
		e.advance();
		expect(e.s.cursor).toBe(1);
		expect(e.unresolvedEncounters()).toEqual([expect.objectContaining({at: "seg:0", where: "Morning"})]);
	});
});

/* ---------- Banter + Party sneak ---------- */

describe("banter and Party sneak", () => {
	test("banter sits on top of a job, and a banter-only hero is not idle", () => {
		const e = makeEngine();
		e.startDay();
		e.assignNext(0, "kaelen", "navigate");
		e.assignNext(0, "mirela", "map");
		e.toggleBanter(0, "mirela");
		e.toggleBanter(0, "osric");
		expect(e.slots(0, "mirela")).toHaveLength(1);
		expect(e.s.segments[0].banter).toEqual({mirela: true, osric: true});
		expect(e.nextAction().hint).toMatch(/2 heroes idle/);
		e.toggleBanter(0, "osric");
		expect(e.nextAction().hint).toMatch(/3 heroes idle/);
	});

	test("Party sneak is a slow-pace group Stealth tally", () => {
		const e = makeEngine();
		e.startDay();
		expect(e.stealthAvailable(0)).toBe(false);
		e.setPace("slow");
		expect(e.stealthAvailable(0)).toBe(true);
		e.toggleStealth(0);

		[["kaelen", 15], ["mirela", 12], ["osric", 5], ["tamsin", 20]].forEach(([pid, t]) => e.setStealthRoll(0, pid, t));
		expect(e.stealthGroup(0)).toMatchObject({count: 4, of: 5, passes: 3, complete: false, rm: 0});
		expect(e.ledger()).toEqual([]);

		e.setStealthRoll(0, "gorrik", 3);
		expect(e.stealthGroup(0)).toMatchObject({count: 5, of: 5, passes: 3, fails: 2, outcome: "success", rm: -1, complete: true});
		expect(e.ledger()).toEqual([expect.objectContaining({label: "Party stealth — Success", value: -1})]);

		e.setStealthRoll(0, "osric", 14);
		e.setStealthRoll(0, "gorrik", 14);
		expect(e.stealthGroup(0)).toMatchObject({outcome: "critSuccess", rm: -2});

		e.setPace("normal");
		expect(e.ledger()).toEqual([]);
	});

	test("rollStealthFor adds the hero's Stealth bonus to the die", () => {
		const e = makeEngine();
		e.startDay();
		e.setPace("slow");
		e.queue(10).rollStealthFor(0, "tamsin");
		// Dex 18 (+4) + expertise (2 × 3)
		expect(e.s.segments[0].stealth.rolls.tamsin).toBe(20);
	});
});

describe("completed steps", () => {
	const closeMorning = (storage) => {
		const e = new JourneyEngine({players: makeParty().slice(0, 2), storage});
		e.setPace("slow");
		e.startDay();
		e.toggleStealth(0);
		for (const p of e.players) e.setStealthRoll(0, p.id, 12);
		expect(e.rollRisk(0, 11)).toEqual({d12: 11, rm: -2, total: 9, range: "moderate", by: "typed"});
		e.advance();
		return e;
	};

	test("a third hero joins Midday, not Morning, including after reload", async () => {
		const storage = memStorage();
		const e = closeMorning(storage);
		const players = makeParty().slice(0, 3);
		e.setPlayers(players);
		const loaded = await JourneyEngine.pCreate({storage, players});
		expect([e.rmNow(), loaded.rmNow()]).toEqual([-2, -2]);
		expect(loaded.stealthGroup(0)).toMatchObject({dc: 10, of: 2, complete: true, outcome: "critSuccess", rm: -2});
		expect(loaded.stealthGroup(1)).toMatchObject({of: 3, complete: false});
		loaded.setPlayers([]);
		expect(loaded.stealthGroup(0).of).toBe(2);
		expect(loaded.rmNow()).toBe(-2);
	});

	test("Stealth follows the active party, then fixes that membership for corrections without losing earlier rolls", async () => {
		const storage = memStorage();
		const [a, b, c] = makeParty();
		const e = makeEngine({state: createJourneyState(), storage, players: [a, b]});
		e.setPace("slow");
		e.startDay();
		e.assignNext(0, a.id, "navigate");
		e.toggleStealth(0);
		e.queue(13).rollStealthFor(0, a.id);
		const writes = storage.writes.length;
		const depth = e.undoDepth();
		e.setPlayers([b, c]);
		expect(e.stealthGroup(0)).toMatchObject({count: 0, of: 2, complete: false});
		e.setPlayers([a, b]);
		expect(e.stealthGroup(0)).toMatchObject({count: 1, of: 2, passes: 1});
		e.setPlayers([b, c]);
		expect(storage.writes).toHaveLength(writes);
		expect(e.undoDepth()).toBe(depth);
		e.setStealthRoll(0, b.id, 14);
		expect(e.stealthGroup(0)).toMatchObject({count: 1, of: 2, passes: 1, complete: false, rm: 0});
		expect(e.rmNow()).toBe(0);
		e.setStealthRoll(0, c.id, 11);
		expect(e.rollRisk(0, 11).rm).toBe(-2);
		e.advance();
		const loaded = await JourneyEngine.pCreate({storage, players: [a]});
		expect(loaded.stealthGroup(0)).toMatchObject({count: 2, of: 2, passes: 2, complete: true, rm: -2});
		expect(loaded.participantsAt(0)).toContainEqual(expect.objectContaining({id: a.id, absent: true, actions: 1}));
		const draft = loaded.reopen(0);
		expect(draft.preview({stealth: [{pid: a.id, total: 3}]}).error).toMatch(/original party/);
		const preview = draft.preview({stealth: [{pid: c.id, total: 4}]});
		expect(preview.after.history.stealth).toMatchObject({count: 2, of: 2, passes: 1, fails: 1, rm: -1});
		expect(await preview.confirm("Correct Osric")).toEqual({applied: true});
		expect(loaded.seg(0).stealth).toMatchObject({rolls: {kaelen: 19, mirela: 14, osric: 4}, auto: {kaelen: {dice: [13]}}});
		expect(loaded.seg(0).risk).toEqual(e.seg(0).risk);
		expect(loaded.rmNow()).toBe(-1);
	});

	test("a saved tally that included a departed hero is not regraded on reload or an unrelated correction", async () => {
		const e = closeMorning();
		const seg = e.seg(0);
		seg.history.participants.push({id: "osric", label: "Osric", actions: 0, absent: true});
		seg.stealth.rolls.osric = 4;
		Object.assign(seg.history.stealth, {count: 3, passes: 2, fails: 1, outcome: "success", rm: -1});
		seg.history.entries[0] = {where: "Morning", label: "Party stealth — Success", value: -1, kind: "roll"};
		Object.assign(seg.risk, {rm: -1, total: 10});
		const loaded = makeEngine({state: e.s});
		expect(loaded.seg(0)).toEqual(seg);
		const draft = loaded.reopen(0);
		expect(draft.preview({stealth: [{pid: "mirela", total: 1}]}).error).toMatch(/saved Stealth tally/);
		const preview = draft.preview({adjustment: 2});
		expect(preview.after.risk).toBe(1);
		expect(await preview.confirm("Noise after the roll")).toEqual({applied: true});
		expect(loaded.stealthGroup(0)).toEqual(seg.history.stealth);
		expect(loaded.seg(0).stealth).toEqual(seg.stealth);
		expect(loaded.seg(0).risk).toEqual(seg.risk);
	});

	test("raising the area DC cannot regrade a finished Stealth check", () => {
		const e = closeMorning();
		e.setArea({baseDc: 15});
		expect(e.rmNow()).toBe(-2);
		expect(e.stealthGroup(1).dc).toBe(15);
		e.toggleStealth(1);
		for (const p of e.players) e.setStealthRoll(1, p.id, 12);
		expect(e.rollRisk(1, 7).rm).toBe(0);
		e.advance();
		expect(e.rmBefore(1)).toBe(-2);
		expect(e.rmThrough(1)).toBe(0);
		expect(e.daySummary().segments[0].risk).toMatchObject({rm: -2, total: 9, range: "moderate"});
	});

	test("automatic roll inputs survive replacement bonuses, while typed totals do not claim a die or bonus", () => {
		const e = makeEngine({players: makeParty().slice(0, 1)});
		e.setPace("slow");
		e.startDay();
		e.assignNext(0, "kaelen", "scout");
		e.assignNext(0, "kaelen", "navigate");
		e.queue(3, 14, 8, 10).rollAllRemaining(0);
		e.setTotal(0, "kaelen", 1, 13);
		e.toggleStealth(0);
		e.rollStealthFor(0, "kaelen");
		e.setPlayers([{...e.player("kaelen"), overrides: {skillBonuses: {perception: 20, stealth: 20}}}]);
		e.advance();
		expect(e.bonus(0, "kaelen", 0)).toMatchObject({total: 6, skill: "perception"});
		expect(e.bonus(0, "kaelen", 1).total).toBeNull();
		expect(e.slots(0, "kaelen")[0]).toMatchObject({dice: [3, 14], d20: 14, total: 20});
		expect(e.seg(0).stealth).toMatchObject({d20s: {kaelen: 10}, rolls: {kaelen: 16}});
		e.carryForward(1);
		expect(e.bonus(1, "kaelen", 0).total).toBe(20);
		expect(e.slots(1, "kaelen")[0].appliedBonus).toBeUndefined();
	});

	test("a jump freezes every action, including interaction DCs, names and custom weather, but not character documents", () => {
		const e = makeEngine({players: makeParty().slice(0, 2)});
		const weather = e.saveCustomWeather({label: "Ash", dcMod: 2});
		e.setWeather(weather);
		e.addRestStop(1);
		e.startDay();
		e.assignNext(0, "mirela", "hideTracks");
		e.assignNext(0, "kaelen", "scout");
		e.assignNext(0, "kaelen", "entertain");
		e.setTotal(0, "kaelen", 0, 14);
		e.setTotal(0, "kaelen", 1, 1, 1);
		e.setTotal(0, "mirela", 0, 17);
		e.rollRisk(0, 8);
		e.goTo(2);
		e.removeCustomWeather(weather);
		e.setPlayers([{...makeParty()[1], short: "Renamed"}]);
		const loaded = new JourneyEngine({state: JSON.parse(JSON.stringify(e.s)), players: e.players});
		expect(loaded.seg(1).status).toBe("resolved");
		expect(loaded.outcome(0, "mirela", 0)).toEqual({dc: 18, key: "fail"});
		expect(loaded.dc(0, "hideTracks").dc).toBe(18);
		expect(loaded.actionsAt(0, "kaelen")).toBe(2);
		expect(loaded.jobsAt(0)).toEqual([
			{pid: "kaelen", who: "Kaelen", act: "Scout", result: "success"},
			{pid: "kaelen", who: "Kaelen", act: "Entertain", result: "critFail"},
			{pid: "mirela", who: "Mirela", act: "Hide Tracks", result: "fail"},
		]);
		expect(loaded.rmNow()).toBe(2);
		expect(loaded.dc(2, "hideTracks").dc).toBe(12);
		loaded.carryForward(2);
		expect(loaded.slots(2, "kaelen")).toEqual([]);
		expect(loaded.slots(2, "mirela")[0].total).toBeNull();
		loaded.goTo("camp");
		expect(loaded.daySummary().segments[0].jobs).toEqual(loaded.jobsAt(0));
		loaded.newDay({nextWeather: "clear"});
		const day = loaded.s.timeline[0];
		expect(day.rmEnd).toBe(2);
		expect(day.segments[0]).toMatchObject({range: "moderate", total: 10, risk: {d12: 8, rm: 2}});
		expect(loaded.timelineMarkdown()).toContain("Ash · Moderate (10)");
		expect(loaded.timelineMarkdown()).toContain("Kaelen: Scout (Pass), Entertain (Crit fail) · Mirela: Hide Tracks (Fail)");
		expect(JSON.stringify([loaded.s, e.s])).not.toMatch(/abilities|skillProficiencies|toolProficiencies|passivePerception|classes|profBonus/);
	});

	test("a legacy rest and a later reset are deltas, not a replay of the cumulative roll; corrections replace each earned forage die once", async () => {
		const e = makeEngine();
		e.addRestStop(1);
		e.startDay();
		e.nudgeRisk(3, "Bridge");
		e.rollRisk(0, 4);
		e.advance();
		e.grantAction(1, "osric");
		e.assignNext(1, "osric", "forage");
		e.assignNext(1, "osric", "forage");
		e.setTotal(1, "osric", 0, 18);
		e.setTotal(1, "osric", 1, 25, 20);
		// Two separate rewards are only possible on an old group-check step.
		e.load({...e.s, segments: e.s.segments.map((seg, i) => i === 1 ? {...seg, assist: false} : seg)});
		e.queue(2, 4).goTo(2);
		expect(e.s.forageFound).toBe(9);
		expect(e.rmBefore(2)).toBe(5);
		expect(e.rollRisk(2, 9)).toMatchObject({rm: 5, total: 14, range: "intense"});
		e.resolveEncounter(2);
		e.nudgeRisk(1, "After the encounter");
		e.advance();
		e.setArea({baseDc: 30});
		e.setPlayers([]);
		expect(e.ledger().map(x => [x.kind, x.value])).toEqual([
			["manual", 3], ["always", 1], ["always", 1], ["roll", 0], ["reset", -5], ["manual", 1],
		]);
		expect(e.rmNow()).toBe(1);
		expect(e.goTo(1)).toBeNull();
		e.goTo("camp");
		expect(e.reopen(1).preview().error).toMatch(/nothing changed/i);
		expect(e.s.forageFound).toBe(9);
		expect(e.s.forageLog.map(f => f.found)).toEqual([2, 7]);
		const proposed = e.reopen(1).preview({jobs: [{pid: "osric", k: 0, total: 1}]});
		expect(proposed.before.forage).toBe(9);
		expect(proposed.after.rations).toMatchObject({gained: 7, after: 7});
		expect(await proposed.confirm("Wrong Forage total")).toEqual({applied: true});
		expect(e.s.forageFound).toBe(7);
		expect(e.s.forageLog.map(f => f.found)).toEqual([7]);
		e.undo();
		expect(e.s.forageFound).toBe(9);
		expect(e.seg(1).status).toBe("resolved");
		expect(e.slots(1, "osric")[0].total).toBe(18);
		await e.reopen(1).preview({jobs: [{pid: "osric", k: 0, total: 1}]}).confirm("Wrong Forage total");
		e.newDay({nextWeather: "clear"});
		expect(e.s.supplies.items.find(x => x.id === "rations").count).toBe(7);
		expect(e.s.forageFound).toBe(0);
	});

	test("Reopen uses original Stealth facts, previews without a save, commits once and undoes as one edit", async () => {
		const storage = memStorage();
		const e = closeMorning(storage);
		e.setArea({baseDc: 16});
		const draft = e.reopen(0);
		e.setPlayers([{...makeParty()[0], short: "Renamed"}, ...makeParty().slice(2)]);
		const depth = e.undoDepth();
		const writes = storage.writes.length;
		const before = JSON.stringify(e.s);
		e.setStealthRoll(0, "mirela", 1);
		e.clearRisk(0);
		expect(draft.preview({stealth: [{pid: "gorrik", total: 1}]}).error).toMatch(/original party/);
		const edit = {stealth: [{pid: "mirela", total: 1}]};
		const cancelled = draft.preview(edit);
		draft.cancel();
		expect((await cancelled.confirm("Too late")).error).toBeTruthy();
		const report = e.reopen(0).preview(edit);
		expect(report.before.risk).toBe(-2);
		expect(report.after.history.stealth).toMatchObject({of: 2, dc: 10, passes: 1, rm: -1});
		expect(report.steps[0]).toMatchObject({before: -2, after: -1, risk: {total: 9}, projected: {total: 10, range: "moderate"}});
		expect((await report.confirm(" ")).error).toMatch(/reason/i);
		expect(JSON.stringify(e.s)).toBe(before);
		expect(storage.writes).toHaveLength(writes);
		expect(e.undoDepth()).toBe(depth);
		const results = await Promise.all([report.confirm("Misheard Mirela"), report.confirm("Again")]);
		expect(results.filter(r => r.applied)).toHaveLength(1);
		expect(e.s.log[0].text).toContain("Misheard Mirela");
		expect(e.undoDepth()).toBe(depth + 1);
		expect(storage.writes).toHaveLength(writes + 1);
		expect(e.rmNow()).toBe(-1);
		const reloaded = await JourneyEngine.pCreate({storage, players: []});
		expect(reloaded.rmNow()).toBe(-1);
		expect(reloaded.seg(0).risk).toEqual({d12: 11, rm: -2, total: 9, range: "moderate", by: "typed"});
		expect(reloaded.participantsAt(0).map(p => p.label)).toEqual(["Kaelen", "Mirela"]);
		expect(reloaded.reopen(0).preview(edit).error).toMatch(/nothing changed/i);
		e.undo();
		expect(JSON.stringify(e.s)).toBe(before);
		expect(e.rmNow()).toBe(-2);
		expect(e.players).toHaveLength(4);
		expect((await report.confirm("Already used")).error).toBeTruthy();
	});

	test("a departed hero keeps their label and earned die when an earlier action is removed", async () => {
		const e = makeEngine();
		e.startDay();
		e.assignNext(0, "kaelen", "scout");
		e.assignNext(0, "kaelen", "forage");
		e.setTotal(0, "kaelen", 1, 18);
		e.nudgeRisk(2, "Trail");
		e.setPlayers(makeParty().slice(1));
		e.queue(4, 1).advance();
		const id = e.segmentEntries(0).find(m => m.label === "Trail").id;
		expect(e.removeManual(id)).toBeNull();
		expect(e.goTo(0)).toBeNull();
		const plan = e.reopen(0).preview({jobs: [{pid: "kaelen", k: 0, activity: null}], removeManual: [id]});
		expect(plan.after.forage).toBe(4);
		await plan.confirm("Only foraged");
		expect(e.jobsAt(0)).toEqual([{pid: "kaelen", who: "Kaelen", act: "Forage", result: "success"}]);
		expect(e.rmNow()).toBe(0);
		expect(e.s.forageLog).toEqual([{day: 1, seg: 0, who: "kaelen", slotIdx: 0, found: 4}]);
		expect(e.rollRisk(1).d12).toBe(1);
	});

	test.each([0, 3])("a later reset at Risk %i absorbs corrected carry without rewriting the encounter, post-reset change or night", async initial => {
		const e = makeEngine();
		e.startDay();
		e.nudgeRisk(2, "Tracks");
		const id = e.s.rmManual[0].id;
		e.rollRisk(0, 5);
		e.advance();
		e.nudgeRisk(initial - 2);
		const recorded = e.rollRisk(1, 11);
		e.resolveEncounter(1);
		e.nudgeRisk(4, "Afterwards");
		e.advance();
		e.goTo("camp");
		e.toggleGuard("osric");
		e.rollRisk("camp", 10);
		e.setGuardTotal("osric", 13);
		const camp = JSON.stringify(e.s.camp);
		e.setArea({riskRanges: {intense: {min: 20}}});
		const plan = e.reopen(0).preview({removeManual: [id]});
		expect(plan.steps).toHaveLength(2);
		expect(plan.steps[1]).toMatchObject({index: 1,
			before: 4,
			after: 4,
			review: true,
			resolved: true,
			reset: {after: 2 - initial},
			projected: {total: 9 + initial, range: initial ? "intense" : "moderate"}});
		expect(await plan.confirm("Tracks were old")).toEqual({applied: true});
		expect(e.seg(1).risk).toEqual(recorded);
		expect(e.seg(1).encounterResolved).toBe(true);
		expect(e.rmNow()).toBe(4);
		expect(e.s.rmManual.find(m => m.kind === "reset").value).toBe(2 - initial);
		expect(e.segmentEntries(1).at(-1)).toMatchObject({value: 4, label: "Afterwards"});
		expect(JSON.stringify(e.s.camp)).toBe(camp);
		expect(new JourneyEngine({state: e.s}).rmNow()).toBe(4);
	});

	test("resolving a past encounter requires preview and preserves the later camp roll and watch", async () => {
		const e = makeEngine();
		e.startDay();
		e.nudgeRisk(3);
		e.rollRisk(0, 9);
		e.nudgeRisk(1, "After roll");
		e.goTo("camp");
		e.toggleGuard("kaelen");
		e.toggleGuard("osric");
		const night = e.queue(2).rollRisk("camp", 7);
		const before = JSON.stringify(e.s);
		expect(e.resolveEncounter(0)).toBeNull();
		expect(e.goTo(0)).toBeNull();
		const report = e.reopen(0).preview({resolve: true});
		expect(report.steps.at(-1)).toMatchObject({index: "camp", before: 4, after: 0, risk: {total: 11, shift: 1}, projected: {range: "moderate", total: 7}});
		expect(report.after.encounters.map(x => x.at)).toEqual(["camp"]);
		expect(JSON.stringify(e.s)).toBe(before);
		await report.confirm("Played out at the bridge");
		expect(e.s.camp.risk).toEqual(night);
		expect(e.nightEvent()).toMatchObject({unresolved: true, pid: "osric"});
		expect(e.rmNow()).toBe(0);
		expect(e.reopen(0).preview({resolve: true}).error).toMatch(/flagged/);
		e.undo();
		expect(JSON.stringify(e.s)).toBe(before);
	});

	test("new forage requires the actual die and critical bonus; no randomness, weather or spend on preview", async () => {
		const noRoll = () => { throw new Error("Unexpected roll"); };
		const e = makeEngine({rng: noRoll, dice: noRoll});
		e.startDay();
		e.setSupply("rations", 12);
		e.assignNext(0, "kaelen", "forage");
		e.setTotal(0, "kaelen", 0, 7);
		e.advance();
		e.setPlayers([]);
		const draft = e.reopen(0);
		const jobs = [{pid: "kaelen", k: 0, total: 24, nat: 20}];
		expect(draft.preview({jobs}).required[0]).toMatchObject({needDie: true, needBonus: true});
		const forage = [{pid: "kaelen", slotIdx: 0, die: 5, bonus: 4}];
		expect(draft.preview({jobs, forage}).required[0].needDie).toBe(true);
		forage[0].die = 3;
		const preview = draft.preview({jobs, forage});
		expect(preview.after.rations).toMatchObject({count: 12, gained: 7, after: 19});
		expect(e.s.forageLog).toHaveLength(0);
		expect(e.s.forageFound).toBe(0);
		expect(await preview.confirm("Natural 20")).toEqual({applied: true});
		expect(e.s.supplies.items[0].count).toBe(12);
		expect(e.s.forageFound).toBe(7);
		expect(e.reopen(0).preview({jobs, forage}).error).toMatch(/nothing changed/i);
		const change = e.reopen(0).preview({jobs: [{pid: "kaelen", k: 0, total: 18, nat: null}]});
		expect(change.after.forage).toBe(3);
		await change.confirm("Not a critical success");
		expect(e.s.forageLog).toHaveLength(1);
		expect(e.s.forageFound).toBe(3);
	});

	test("a stale, replaced or cancelled preview cannot overwrite local or saved changes", async () => {
		const storage = memStorage();
		const e = closeMorning(storage);
		const draft = e.reopen(0);
		const old = draft.preview({adjustment: 1});
		const latest = draft.preview({adjustment: 2});
		expect((await old.confirm("Old preview")).error).toMatch(/changed/);
		e.setPlayers([]);
		expect((await latest.confirm("Stale supplies")).error).toMatch(/changed/);
		const fresh = draft.preview({adjustment: 2});
		e.nudgeRisk(3);
		expect((await fresh.confirm("Stale journey")).error).toMatch(/changed/);
		expect(e.rmNow()).toBe(1);
		const other = await JourneyEngine.pCreate({storage});
		const pending = e.reopen(0).preview({adjustment: 2});
		other.setSupply("rations", 17);
		const writes = storage.writes.length;
		expect((await pending.confirm("Stale save")).error).toMatch(/changed/);
		expect(storage.writes).toHaveLength(writes);
		expect(storage.data[DEFAULT_STORAGE_KEY].supplies.items[0].count).toBe(17);
	});

	test("a legacy rest without a checkpoint needs a ruling and never rolls new rations", async () => {
		const s = createJourneyState();
		s.phase = "journey";
		s.cursor = 1;
		Object.assign(s.segments[0], {
			kind: "rest",
			status: "resolved",
			slots: {kaelen: [{activity: "campfire", total: 5}, {activity: "forage", total: 30}]},
		});
		const e = makeEngine({state: s, dice: () => { throw new Error("Cannot reroll history"); }});
		const draft = e.reopen(0);
		expect(draft.preview().required).toEqual([{index: 0, before: 2, label: "Morning"}]);
		expect(draft.preview({jobs: [{pid: "kaelen", k: 0, total: 20}]}).error).toMatch(/unknown/i);
		expect(e.rmNow()).toBe(2);
		expect(e.s.forageFound).toBe(0);
		expect(e.segmentEntries(0).map(x => x.kind)).toEqual(["always", "setup", "history"]);
		await draft.preview({carry: {0: -3}}).confirm("DM notes say −3");
		expect(e.rmNow()).toBe(-3);
		expect(e.segmentEntries(0).at(-1)).toMatchObject({kind: "ruling", value: -5});
		expect(e.s.forageFound).toBe(0);
		const loaded = new JourneyEngine({state: e.s});
		expect(loaded.reopen(0).preview({carry: {0: -3}}).error).toMatch(/nothing changed/i);
		await loaded.reopen(0).preview({carry: {0: 2}}).confirm("Updated ruling");
		expect(loaded.segmentEntries(0).filter(x => x.kind === "ruling")).toHaveLength(1);
		expect(loaded.rmNow()).toBe(2);
	});

	test("without riskContext, a Scout correction preserves both projected totals but not guessed ranges or adjustment timing", async () => {
		const e = makeEngine();
		e.startDay();
		e.assignNext(0, "kaelen", "scout");
		e.setTotal(0, "kaelen", 0, 8);
		e.nudgeRisk(1);
		e.rollRisk(0, 9);
		e.advance();
		e.rollRisk(1, 11);
		e.resolveEncounter(1);
		e.advance();
		for (const step of e.s.segments) delete step.riskContext;
		const loaded = makeEngine({state: e.s});
		const draft = loaded.reopen(0);
		const jobs = [{pid: "kaelen", k: 0, total: 12}];
		expect(draft.preview({jobs, removeManual: [e.s.rmManual[0].id]}).steps[0].projected).toEqual({unknown: true});
		const plan = draft.preview({jobs});
		expect(plan.steps).toMatchObject([
			{risk: {total: 10}, projected: {rm: 0, total: 9, range: null}},
			{risk: {total: 12}, projected: {rm: 0, total: 11, range: null}, reset: {before: -1, after: 0}},
		]);
		await plan.confirm("Scout passed");
		const reloaded = makeEngine({state: loaded.s});
		expect(reloaded.seg(1).riskReview).toEqual({rm: 0, total: 11, range: null});
		expect(reloaded.seg(1).risk).toEqual(e.seg(1).risk);
		expect(reloaded.rmNow()).toBe(0);
	});

	test("missing downstream carry and old in-progress edits never resume as mutable history", async () => {
		const source = closeMorning();
		source.advance();
		source.seg(1).status = "reopened";
		source.seg(1).risk = {d12: null, rm: null, total: 11, range: "intense"};
		const e = new JourneyEngine({state: source.s});
		const before = JSON.stringify(e.s);
		expect(e.seg(1).status).toBe("resolved");
		expect(e.seg(1).history.uncertain).toMatch(/incomplete/i);
		expect(e.clearRisk(1)).toBeNull();
		const draft = e.reopen(0);
		expect(draft.preview({adjustment: 2}).required[0].index).toBe(1);
		const plan = draft.preview({adjustment: 2, carry: {1: 4}});
		expect(plan.steps[1]).toMatchObject({index: 1, after: 4, projected: {unknown: true}});
		expect(JSON.stringify(e.s)).toBe(before);
		await plan.confirm("DM confirms Midday carry");
		expect(e.rmNow()).toBe(4);
		expect(e.unresolvedEncounters()[0]).toMatchObject({index: 1, total: 11});
		expect(e.seg(1).risk).toEqual(source.seg(1).risk);
	});

	test("partial grading context keeps known deltas and cannot borrow a new area's DC", () => {
		const source = closeMorning();
		delete source.seg(0).history.baseDc;
		source.setArea({baseDc: 28});
		const loaded = new JourneyEngine({state: source.s, players: makeParty()});
		expect(loaded.rmNow()).toBe(-2);
		expect(loaded.seg(0).history.uncertain).toMatch(/incomplete/i);
		expect(loaded.reopen(0).preview({stealth: [{pid: "mirela", total: 14}]}).error).toMatch(/unknown/i);
		expect(loaded.reopen(0).preview({adjustment: 1}).required[0].index).toBe(0);
	});

	test("later adjustment removal does not regrade a saved roll; a changed pre-reset check rebalances the reset only", async () => {
		const e = makeEngine();
		e.startDay();
		e.assignNext(0, "mirela", "scout");
		e.setTotal(0, "mirela", 0, 3);
		e.nudgeRisk(1);
		e.rollRisk(0, 11);
		e.resolveEncounter(0);
		e.nudgeRisk(2);
		const id = e.s.rmManual.at(-1).id;
		e.advance();
		const after = e.reopen(0).preview({removeManual: [id]});
		expect(after.steps[0]).toMatchObject({before: 2, after: 0, review: false});
		await after.confirm("Remove late change");
		const check = e.reopen(0).preview({jobs: [{pid: "mirela", k: 0, total: 12}]});
		expect(check.steps[0]).toMatchObject({before: 0, after: 0, review: true, projected: {total: 11}, reset: {before: -1, after: 0}});
		await check.confirm("Corrected scout total");
		expect(e.rmNow()).toBe(0);
		expect(e.seg(0).risk.total).toBe(12);
		expect(e.seg(0).encounterResolved).toBe(true);
	});

	test("older saves keep cumulative checkpoints, manual/reset rows and forage without borrowing current heroes or DCs", () => {
		const s = createJourneyState();
		s.phase = "camp";
		s.day = 2;
		s.area.baseDc = 28;
		s.forageFound = 3;
		s.forageLog = [{day: 2, seg: 0, who: "kaelen", found: 3}];
		s.segments.forEach(seg => {
			delete seg.history;
			seg.cond = {pace: "slow", weather: "clear"};
			seg.status = "resolved";
		});
		s.segments[0].slots = {kaelen: [{activity: "forage", total: 12}]};
		s.segments[0].stealth = {on: true, rolls: {kaelen: 12, mirela: 12}};
		s.segments[0].risk = {d12: 11, rm: -2, total: 9, range: "moderate", by: "typed"};
		s.segments[1].risk = {d12: 12, rm: -1, total: 11, range: "intense", by: "typed"};
		s.segments[1].encounterResolved = true;
		s.rmManual = [
			{id: "a", at: "seg:1", label: "Noise", value: 1, kind: "manual"},
			{id: "b", at: "seg:1", label: "Resolved", value: 1, kind: "reset"},
			{id: "c", at: "seg:1", label: "After", value: 3, kind: "manual"},
		];
		// Older Jump saves could leave a completed step with conditions but no status change or roll.
		s.segments[2].status = "upcoming";
		s.segments[2].slots = {osric: [{activity: "scout", total: 30}]};
		const e = makeEngine({state: s});
		expect(e.rmBefore(1)).toBe(-2);
		expect(e.rmThrough(1)).toBe(3);
		expect(e.rmNow()).toBe(3);
		expect(e.ledger().filter(x => x.id).map(x => x.id)).toEqual(["a", "b", "c"]);
		expect(e.segmentEntries(2).some(x => /incomplete history/i.test(x.label))).toBe(true);
		expect(e.jobsAt(0)).toEqual([{who: "kaelen", pid: "kaelen", act: "Forage", result: null}]);
		expect(e.stealthGroup(0)).toMatchObject({count: 2, dc: null, complete: false, outcome: null});
		expect(e.outcome(2, "osric", 0)).toBeNull();
		expect(e.reopen(0).preview().required[0].index).toBe(0);
		e.load(e.s);
		e.setPlayers([]);
		expect(e.rmNow()).toBe(3);
		expect(e.s.forageFound).toBe(3);
		expect(e.daySummary().segments[0].risk.total).toBe(9);
		e.newDay({nextWeather: "clear"});
		expect(e.timelineMarkdown()).toMatch(/incomplete history/i);
	});
});

/* ---------- Dawn ---------- */

describe("Dawn sets the day's plan", () => {
	test("pace and weather set at Dawn apply to the day and freeze on each finished segment", () => {
		const e = makeEngine();
		e.setPace("fast");
		e.setWeather("rain");
		e.startDay();
		expect(e.cond(0)).toEqual({pace: "fast", weather: "rain"});
		e.advance();
		e.setWeather("clear");
		expect(e.s.segments[0].cond).toEqual({pace: "fast", weather: "rain"});
		expect(e.cond(1)).toEqual({pace: "fast", weather: "clear"});
	});

	test("Snow reduces travel speed one step without granting Slow pace benefits", () => {
		const e = makeEngine();
		const normalDistance = e.travelPlan().miles;
		e.assignNext(0, "kaelen", "forage");
		const forage = e.bonus(0, "kaelen", 0).total;
		e.setWeather("snow");
		expect(e.speedPace(0)).toBe("slow");
		expect(e.stealthAvailable(0)).toBe(false);
		expect(e.travelPlan().miles).toBeLessThan(normalDistance);
		expect(e.bonus(0, "kaelen", 0).total).toBe(forage - 2);
		e.setPace("fast");
		expect(e.speedPace(0)).toBe("normal");
		e.goTo("camp");
		e.setFireKeeper("kaelen");
		e.setFireTotal(e.fireDc().dc - 1);
		expect(e.coldHazardAt("camp")).toBe(true);
		e.setFireTotal(e.fireDc().dc);
		expect(e.coldHazardAt("camp")).toBe(false);
	});

	test("newDay lands on Dawn with tomorrow's weather, an empty ledger and the injected date", () => {
		const e = makeEngine({formatDate: (day) => `${13 + day} Leafturn`});
		e.startDay();
		e.nudgeRisk(3);
		e.advance(); e.advance(); e.advance();
		e.setFireKeeper(null);
		e.rollRisk("camp", 1);
		e.newDay({nextWeather: "blizzard", note: "Cold night"});
		expect(e.s).toMatchObject({phase: "dawn", day: 2, weather: "blizzard", pace: "normal", dateLabel: "15 Leafturn", rmManual: []});
		expect(e.cond(0).pace).toBe("slow");
		expect(e.nextAction().kind).toBe("startDay");
		expect(e.rmNow()).toBe(0);
		expect(e.ledger()).toEqual([]);
		expect(e.s.timeline[0]).toMatchObject({day: 1, note: "Cold night", rmEnd: 3});
		expect(e.s.camp.fire.none).toBe(false);
	});

	test("the Dawn route is logged when the day starts", () => {
		const e = makeEngine();
		e.setDawnRoute("To the Old Ford");
		e.startDay();
		expect(e.s.log[0].text).toMatch(/Set out — To the Old Ford/);
	});
});

/* ---------- Rest stops ---------- */

describe("rest stops", () => {
	test("planning at Dawn: every third stop drops the last travel segment (ported jt-eng-test)", () => {
		const e = makeEngine();
		expect(e.addRestStop(0)).toBe(true);
		expect(e.s.segments[0].kind).toBe("rest");
		e.addRestStop(2);
		let ri = e.restInfo();
		expect(ri).toMatchObject({count: 2, untilLoss: 1, nextLoss: "Afternoon"});
		const before = e.travelPlan();
		e.addRestStop(4);
		ri = e.restInfo();
		expect(ri.count).toBe(3);
		expect(ri.dropped).toEqual(["Afternoon"]);
		expect(ri.hoursLost).toBeCloseTo(8 / 3);
		expect(e.travelPlan().miles).toBeLessThan(before.fullMiles);
		e.removeRestStop(4);
		expect(e.s.segments.find(x => x.name === "Afternoon").dropped).toBe(false);
	});

	test("a single stop shortens the day by a third of a segment", () => {
		const e = makeEngine();
		expect(e.travelPlan()).toEqual({miles: 24, fullMiles: 24, lost: 0});
		e.addRestStop(1);
		expect(e.travelPlan()).toEqual({miles: 21, fullMiles: 24, lost: 3});
	});

	test("a dropped segment is skipped and cannot be jumped to", () => {
		const e = makeEngine();
		e.addRestStop(0); e.addRestStop(2); e.addRestStop(4);
		const aft = e.s.segments.findIndex(x => x.name === "Afternoon");
		expect(e.goTo(aft)).toBeNull();
		e.startDay();
		while (!e.isCamp) e.advance();
		expect(e.s.segments[aft].status).toBe("upcoming");
		expect(e.daySummary().segments.find(x => x.name === "Afternoon").dropped).toBe(true);
	});

	test("rest stops can't be added behind the cursor or at camp", () => {
		const e = makeEngine();
		e.startDay();
		expect(e.canAddRestAt(0)).toBe(false);
		expect(e.addRestStop(1)).toBe(true);
		expect(e.s.cursor).toBe(0);
		while (!e.isCamp) e.advance();
		expect(e.canAddRestAt(1)).toBe(false);
	});

	test("a stop's jobs, per-stop cook override, +1 fire, no Risk roll, Risk carries (ported jt-eng-test)", () => {
		const e = makeEngine();
		e.addRestStop(0);
		e.setDawnRoute("To the Old Ford");
		e.startDay();
		const i = e.s.cursor;
		expect(e.s.segments[i]).toMatchObject({kind: "rest", status: "active"});
		expect(e.nextAction().kind).toBe("advance");

		e.assignNext(i, "osric", "cook");
		expect(e.dc(i, "cook").impossible).toBe(true);
		e.setCookNoFire(true, "Heat Metal", i);
		expect(e.dc(i, "cook").impossible).toBe(false);
		expect(e.cookNoFireAt("camp").on).toBe(false);
		e.setCookNoFire(false, "", i);

		e.assignNext(i, "kaelen", "campfire");
		expect(e.dc(i, "cook").impossible).toBe(false);
		expect(e.segmentEntries(i)).toContainEqual(expect.objectContaining({label: "A fire is lit", value: 1}));

		e.assignNext(i, "mirela", "entertain");
		expect(e.actDef(i, "guard").rmOnCritFail).toBe(0);
		expect(e.actDef(i, "hideCamp")).toBeTruthy();
		expect(e.nextAction().kind).toBe("roll");
		e.rollAllRemaining(i);
		expect(e.nextAction()).toMatchObject({kind: "advance", hint: expect.stringMatching(/No Risk roll/)});

		const restRm = e.segmentEntries(i).reduce((a, x) => a + x.value, 0);
		e.advance();
		expect(e.s.segments[e.s.cursor].name).toBe("Morning");
		expect(e.rmBefore(e.s.cursor)).toBe(restRm);
		expect(JSON.stringify(e.daySummary().segments)).toMatch(/Rest stop/);
	});

	test("a stop in bad weather adds no weather Risk", () => {
		const e = makeEngine();
		e.setWeather("heavyRain");
		e.addRestStop(1);
		e.startDay();
		e.advance();
		expect(e.isRest(e.s.cursor)).toBe(true);
		expect(e.segmentEntries(e.s.cursor)).toEqual([]);
	});

	test("one job each at a stop by default: assignNext replaces it", () => {
		const e = makeEngine();
		e.addRestStop(0);
		e.startDay();
		e.assignNext(0, "kaelen", "forage");
		e.assignNext(0, "kaelen", "scout");
		expect(e.slots(0, "kaelen").map(x => x.activity)).toEqual(["scout"]);
	});
});

/* ---------- Extra actions ---------- */

describe("extra actions", () => {
	test("old saves gain empty extras and every hero keeps their usual actions", () => {
		const saved = createJourneyState();
		delete saved.extraActions;
		saved.segments.forEach(seg => delete seg.extra);
		delete saved.camp.extra;
		const e = makeEngine({state: saved});
		expect(e.s.extraActions).toEqual({});
		expect(e.s.segments.every(seg => seg.extra && !Object.keys(seg.extra).length)).toBe(true);
		expect(e.s.camp.extra).toEqual({});
		expect(e.actionsAt(0, "kaelen")).toBe(2);
		expect(e.actionsAt(0, "mirela")).toBe(1);
		expect(e.actionsAt("camp", "kaelen")).toBe(1);
	});

	test("a step extra lets a hero hold a second job, and undo takes it back", () => {
		const e = makeEngine();
		e.startDay();
		e.assignNext(0, "mirela", "navigate");
		expect(e.grantAction(0, "mirela", 1)).toBe(true); // the UI reads a falsy return as "nothing changed"
		expect(e.actionsAt(0, "mirela")).toBe(2);
		e.assignNext(0, "mirela", "scout");
		expect(e.slots(0, "mirela").map(x => x.activity)).toEqual(["navigate", "scout"]);
		expect(e.actionsAt(1, "mirela")).toBe(1);
		e.undo();
		e.undo();
		expect(e.actionsAt(0, "mirela")).toBe(1);
		expect(e.slots(0, "mirela").map(x => x.activity)).toEqual(["navigate"]);
	});

	test("step extras are clamped to 0–MAX_EXTRA; a no-op is not an undo step", () => {
		const e = makeEngine();
		e.startDay();
		expect(e.grantAction(0, "osric", -1)).toBeNull();
		for (let n = 0; n < MAX_EXTRA + 2; n++) e.grantAction(0, "osric", 1);
		expect(e.stepExtra(0, "osric")).toBe(MAX_EXTRA);
		expect(e.grantAction(0, "osric", 1)).toBeNull();
	});

	test("taking an action back drops the hero's newest job", () => {
		const e = makeEngine();
		e.startDay();
		e.grantAction(0, "osric", 1);
		e.assignNext(0, "osric", "forage");
		e.assignNext(0, "osric", "scout");
		e.grantAction(0, "osric", -1);
		expect(e.slots(0, "osric").map(x => x.activity)).toEqual(["forage"]);
	});

	test("both jobs count toward Risk", () => {
		const one = makeEngine();
		one.startDay();
		one.assignNext(0, "tamsin", "scout");
		one.setTotal(0, "tamsin", 0, 30);
		const base = one.rmNow();

		const two = makeEngine();
		two.startDay();
		two.grantAction(0, "tamsin", 1);
		two.assignNext(0, "tamsin", "scout");
		two.assignNext(0, "tamsin", "forage");
		two.setTotal(0, "tamsin", 0, 30);
		expect(two.rmNow()).toBe(base);
		two.setTotal(0, "tamsin", 1, 1, 1);
		expect(two.rmNow()).toBe(base + 1);
		expect(two.outcome(0, "tamsin", 1)).toBeTruthy();
	});

	test("standing extras apply to every road step, or every camp and rest stop, and survive a new day", () => {
		const e = makeEngine();
		e.addRestStop(1);
		expect(e.setStandingExtra("gorrik", "journey", 1)).toBe(true);
		e.setStandingExtra("osric", "camp", 2);
		e.s.segments.forEach((seg, i) => {
			expect(e.actionsAt(i, "gorrik")).toBe(e.isRest(i) ? 1 : 2);
			expect(e.actionsAt(i, "osric")).toBe(e.isRest(i) ? 3 : 1);
		});
		expect(e.actionsAt("camp", "osric")).toBe(3);
		toCamp(e);
		e.setFireKeeper(null);
		e.rollRisk("camp", 1);
		e.newDay({nextWeather: "clear"});
		expect(e.actionsAt(0, "gorrik")).toBe(2);
		expect(e.actionsAt("camp", "osric")).toBe(3);
	});

	test("lowering a standing extra trims open steps only", () => {
		const e = makeEngine();
		e.setStandingExtra("mirela", "journey", 1);
		e.startDay();
		e.assignNext(0, "mirela", "navigate");
		e.assignNext(0, "mirela", "scout");
		e.rollAllRemaining(0);
		e.rollRisk(0, 1);
		e.advance();
		e.assignNext(1, "mirela", "navigate");
		e.assignNext(1, "mirela", "scout");
		e.setStandingExtra("mirela", "journey", 0);
		expect(e.slots(0, "mirela")).toHaveLength(2);
		expect(e.slots(1, "mirela").map(x => x.activity)).toEqual(["navigate"]);
		expect(e.setStandingExtra("mirela", "journey", 0)).toBeNull();
		expect(e.s.extraActions).toEqual({});
	});

	test("building the fire uses the builder's camp action; an extra action gives them a job too", () => {
		const e = toCamp(makeEngine());
		e.assignNext("camp", "osric", "cook");
		e.setFireKeeper("osric");
		expect(e.jobCapacity("camp", "osric")).toBe(0);
		expect(e.slots("camp", "osric")).toEqual([]);
		expect(e.assignNext("camp", "osric", "cook")).toBeNull();
		e.grantAction("camp", "osric", 1);
		expect(e.jobCapacity("camp", "osric")).toBe(1);
		e.assignNext("camp", "osric", "cook");
		expect(e.slots("camp", "osric").map(x => x.activity)).toEqual(["cook"]);
		expect(e.nextAction().kind).toBe("fire");
	});

	test("carryForward copies the step's extra actions", () => {
		const e = makeEngine();
		e.startDay();
		e.grantAction(0, "mirela", 1);
		e.assignNext(0, "mirela", "navigate");
		e.assignNext(0, "mirela", "scout");
		e.rollAllRemaining(0);
		e.rollRisk(0, 1);
		e.advance();
		e.carryForward(1);
		expect(e.stepExtra(1, "mirela")).toBe(1);
		expect(e.slots(1, "mirela").map(x => x.activity)).toEqual(["navigate", "scout"]);
	});

	test("a hero with no job room does not count as idle", () => {
		const e = toCamp(makeEngine());
		e.setFireKeeper("osric");
		["kaelen", "mirela", "tamsin", "gorrik"].forEach(p => e.assignNext("camp", p, "rest"));
		expect(e.nextAction().kind).not.toBe("assign");
	});
});

/* ---------- What everyone did ---------- */

describe("who did what", () => {
	test("jobsAt lists every action in party order, with the fire first at camp", () => {
		const e = makeEngine();
		e.startDay();
		e.grantAction(0, "mirela", 1);
		e.assignNext(0, "mirela", "navigate");
		e.assignNext(0, "mirela", "scout");
		e.assignNext(0, "kaelen", "forage");
		e.setTotal(0, "mirela", 0, 30);
		expect(e.jobsAt(0)).toEqual([
			{pid: "kaelen", who: "Kaelen", act: expect.any(String), result: null},
			{pid: "mirela", who: "Mirela", act: expect.any(String), result: expect.any(String)},
			{pid: "mirela", who: "Mirela", act: expect.any(String), result: null},
		]);
		toCamp(e);
		e.setFireKeeper("gorrik");
		e.assignNext("camp", "kaelen", "scout");
		expect(e.jobsAt("camp").map(j => [j.who, j.act])[0]).toEqual(["Gorrik", "Campfire"]);
	});

	test("the fire summary is past tense, so an unrolled fire is not an instruction", () => {
		const e = toCamp(makeEngine());
		expect(e.fireSummary()).toBe("No campfire chosen");
		e.setFireKeeper("osric");
		expect(e.fireSummary()).toBe("Osric built the fire — not rolled");
		e.setFireTotal(25);
		expect(e.fireSummary()).toBe(e.fireState().text);
		e.setFireKeeper(null);
		expect(e.fireSummary()).toMatch(/no campfire/i);
	});

	test("jobsText groups one hero's jobs together", () => {
		expect(jobsText([
			{who: "Bo", act: "Navigate", result: "success"},
			{who: "Lyra", act: "Forage", result: null},
			{who: "Bo", act: "Scout", result: null},
		])).toMatch(/^Bo: Navigate \(.+\), Scout · Lyra: Forage$/);
		expect(jobsText([])).toBe("");
	});

	test("the day summary, the timeline and the Markdown export keep every job", () => {
		const e = makeEngine();
		e.startDay();
		e.grantAction(0, "mirela", 1);
		e.assignNext(0, "mirela", "navigate");
		e.assignNext(0, "mirela", "scout");
		e.advance(); e.advance(); e.advance();
		e.setFireKeeper("osric");
		e.grantAction("camp", "osric", 1);
		e.assignNext("camp", "osric", "cook");
		expect(e.daySummary().segments[0].jobs).toHaveLength(2);
		expect(e.daySummary().campJobs.map(j => j.act)).toEqual(["Campfire", expect.any(String)]);
		expect(e.daySummary().fire).toBe("Osric built the fire — not rolled");
		e.rollRisk("camp", 1);
		e.newDay({nextWeather: "clear"});
		const d = e.s.timeline[0];
		expect(d.segments[0].jobs).toEqual([expect.objectContaining({who: "Mirela"}), expect.objectContaining({who: "Mirela"})]);
		expect(d.segments[0].jobs[0].pid).toBeUndefined();
		expect(d.campJobs).toHaveLength(2);
		expect(d.fire).toMatch(/Osric built the fire/);
		const md = e.timelineMarkdown();
		expect(md).toMatch(/\n {2}- Mirela: [^\n]+, [^\n]+/);
		expect(md).toMatch(/- \*\*Camp\*\* · Osric built the fire — not rolled · /);
		expect(md).toMatch(/\n {2}- Osric: Campfire, /);
		// The new day starts with no step extras.
		expect(e.stepExtra(0, "mirela")).toBe(0);
	});
});

/* ---------- Travel segments ---------- */

describe("travel segments", () => {
	test("carryForward copies jobs but not rolls; foraged rations are logged on advance", () => {
		const e = makeEngine();
		e.startDay();
		e.assignNext(0, "osric", "forage");
		e.setTotal(0, "osric", 0, 30);
		e.queue(3).advance();
		expect(e.s.forageFound).toBe(3);
		e.carryForward(1);
		expect(e.slots(1, "osric")).toEqual([expect.objectContaining({activity: "forage", total: null})]);
	});

	test("a two-action hero fills both actions before replacing", () => {
		const e = makeEngine();
		e.startDay();
		e.assignNext(0, "kaelen", "navigate");
		e.assignNext(0, "kaelen", "scout");
		e.assignNext(0, "kaelen", "map");
		expect(e.slots(0, "kaelen").map(x => x.activity)).toEqual(["navigate", "map"]);
	});
});

/* ---------- Undo, batch, subscribe ---------- */

describe("undo", () => {
	test("undo restores the previous state and returns its label", () => {
		const e = makeEngine();
		e.startDay();
		e.assignNext(0, "kaelen", "navigate");
		expect(e.undoLabel()).toBe("Kaelen → Navigate");
		expect(e.undo()).toBe("Kaelen → Navigate");
		expect(e.slots(0, "kaelen")).toEqual([]);
		e.undo();
		expect(e.isDawn).toBe(true);
		expect(e.undo()).toBeNull();
	});

	test("keeps the last 60 steps", () => {
		const e = makeEngine();
		for (let n = 0; n < 61; n++) e.setSite(`site ${n}`);
		expect(e.undoDepth()).toBe(60);
		while (e.canUndo()) e.undo();
		expect(e.s.camp.site).toBe("site 0");
	});

	test("batch is one undo step and one notification", () => {
		const e = makeEngine();
		const seen = [];
		e.subscribe(s => seen.push(s.phase));
		e.batch("Start and assign", (eng) => {
			eng.startDay();
			eng.assignNext(0, "kaelen", "navigate");
			eng.assignNext(0, "mirela", "map");
		});
		expect(seen).toEqual(["journey"]);
		expect(e.undoDepth()).toBe(1);
		expect(e.undo()).toBe("Start and assign");
		expect(e.isDawn).toBe(true);
	});

	test("setPlayers is not an undo step and survives undo", () => {
		const e = makeEngine();
		e.setSite("Ford");
		e.setPlayers(makeParty().slice(0, 2), {source: "partyRoster.v1"});
		expect(e.undoDepth()).toBe(1);
		e.undo();
		expect(e.players.map(p => p.id)).toEqual(["kaelen", "mirela"]);
		expect(e.s.party.source).toBe("partyRoster.v1");
		expect(e.s.party.syncedAt).toEqual(expect.any(Number));
	});

	test("load replaces the state and clears undo", () => {
		const e = makeEngine();
		e.setSite("Ford");
		e.load(createJourneyState({journeyName: "Other"}));
		expect(e.s.journeyName).toBe("Other");
		expect(e.canUndo()).toBe(false);
	});
});

describe("subscribe", () => {
	test("listeners hear every change until they unsubscribe", () => {
		const e = makeEngine();
		let n = 0;
		const off = e.subscribe(() => n++);
		e.setSite("A");
		e.setSite("B");
		off();
		e.setSite("C");
		expect(n).toBe(2);
	});
});

/* ---------- Storage ---------- */

describe("storage adapter", () => {
	test("every change is written under journeyTracker.v1 as a v1 plain object", () => {
		const storage = memStorage();
		const e = new JourneyEngine({storage, players: makeParty()});
		e.setSite("Ford");
		expect(storage.writes).toHaveLength(1);
		const [key, value] = storage.writes[0];
		expect(key).toBe(DEFAULT_STORAGE_KEY);
		expect(value).toMatchObject({v: 1, camp: {site: "Ford"}});
		expect(value).not.toBe(e.s);
		expect(value.party.roster).toBeUndefined();
	});

	test("a saved journey is restored, and a custom key is honoured", () => {
		const saved = createJourneyState({journeyName: "Saved"});
		saved.day = 4;
		const e = new JourneyEngine({storage: memStorage({jt: saved}), key: "jt"});
		expect(e.s).toMatchObject({journeyName: "Saved", day: 4});
	});

	test("an unknown version starts a fresh journey", () => {
		const e = new JourneyEngine({storage: memStorage({[DEFAULT_STORAGE_KEY]: {v: 0, day: 9}})});
		expect(e.s).toMatchObject({v: 1, day: 1, phase: "dawn"});
	});

	test("older v1 saves gain the fields they lack", () => {
		const saved = createJourneyState();
		delete saved.dawn;
		delete saved.camp.cookNoFire;
		saved.party.roster = [{id: "x"}];
		const e = new JourneyEngine({state: saved});
		expect(e.dawn).toEqual({route: ""});
		expect(e.s.camp.cookNoFire).toEqual({on: false, reason: ""});
		expect(e.s.party.roster).toBeUndefined();
	});

	test("pCreate waits for an async backend", async () => {
		const saved = createJourneyState({journeyName: "Async"});
		const writes = [];
		const storage = {get: async () => saved, set: async (k, v) => { writes.push(v); }};
		const e = await JourneyEngine.pCreate({storage});
		expect(e.s.journeyName).toBe("Async");
		e.setSite("Hill");
		expect(writes[0].camp.site).toBe("Hill");
	});

	test("storage errors are reported, not thrown", () => {
		const errors = [];
		const storage = {get: () => { throw new Error("read"); }, set: () => { throw new Error("write"); }};
		const e = new JourneyEngine({storage, onStorageError: (err) => errors.push(err.message)});
		e.setSite("Ford");
		expect(errors).toEqual(["read", "write"]);
		expect(e.s.camp.site).toBe("Ford");
	});
});

/* ---------- Supplies + day summary ---------- */

describe("supplies and day summary", () => {
	test("daily needs scale with the party; Extreme Heat doubles water; newDay depletes", () => {
		const e = makeEngine();
		e.setSupply("rations", 20);
		e.setSupply("water", 20);
		const water = e.s.supplies.items.find(x => x.id === "water");
		expect(e.dailyNeed(water)).toBe(5);
		e.setWeather("extremeHeat");
		expect(e.dailyNeed(water)).toBe(10);
		e.setWeather("clear");
		toCamp(e);
		e.setFireKeeper(null);
		e.rollRisk("camp", 1);
		e.newDay({nextWeather: "clear"});
		expect(e.s.supplies.items.find(x => x.id === "rations").count).toBe(15);
		expect(e.s.timeline[0].used).toMatchObject({rations: 5, water: 5, torches: 2});
	});
});

/* ---------- Setup drawer: journey, area and weather settings ---------- */

describe("journey, area and weather settings", () => {
	test("setArea clamps the DC and renames only today's segments that have not started", () => {
		const e = makeEngine();
		e.startDay();
		e.advance(); // Morning done, Midday active
		e.setArea({name: "  Saltmarsh  ", baseDc: 99, segmentNames: ["Dawn road", "", "Ridge"]});
		expect(e.s.area).toMatchObject({name: "Saltmarsh", baseDc: 30, segmentNames: ["Dawn road", "Segment 2", "Ridge"]});
		expect(e.s.segments.map(s => s.name)).toEqual(["Morning", "Midday", "Ridge"]);
		e.setArea({baseDc: "nonsense"});
		expect(e.s.area.baseDc).toBe(10);
		e.undo();
		e.undo();
		expect(e.s.area.name).not.toBe("Saltmarsh");
	});

	test("setJourneyName trims and is undoable", () => {
		const e = makeEngine();
		e.setJourneyName("  The Long Road ");
		expect(e.s.journeyName).toBe("The Long Road");
		e.undo();
		expect(e.s.journeyName).toBe("Road to Vel Anor");
	});

	test("a preset table replaces hand-edited rows; edited rows drop unknown weather and clamp weights", () => {
		const e = makeEngine();
		e.setWeatherTable([{weatherKey: "rain", weight: 500}, {weatherKey: "nope", weight: 3}, {weatherKey: "fog", weight: -2}]);
		expect(e.s.area.weatherTable).toEqual([{weatherKey: "rain", weight: 99}, {weatherKey: "fog", weight: 0}]);
		expect(e.weatherTable()).toEqual([{weatherKey: "rain", weight: 99}]);
		expect(e.rollWeatherKey()).toBe("rain");
		e.setWeatherPreset("desert");
		expect(e.s.area).not.toHaveProperty("weatherTable");
		expect(e.weatherTable()).toBe(R.WEATHER_TABLE_PRESETS.desert.table);
		e.setWeatherPreset("atlantis");
		expect(e.s.area.weatherTablePreset).toBe("desert");
		e.setWeatherTable([]);
		expect(e.s.area).not.toHaveProperty("weatherTable");
	});

	test("custom weather: saved, rollable, editable, and removing it falls back to Clear", () => {
		const e = makeEngine();
		expect(e.saveCustomWeather({label: "  "})).toBeNull();
		const key = e.saveCustomWeather({label: "Ash fall", dcMod: 40, rmMod: 2, paceRestrict: "slow", effects: ["Lungs burn", " "]});
		expect(e.wx(key)).toMatchObject({label: "Ash fall", dcMod: 10, rmMod: 2, paceRestrict: "slow", effects: ["Lungs burn"], custom: true});
		expect(e.saveCustomWeather({key: "rain", label: "Not rain"})).not.toBe("rain");
		expect(e.wx("rain").label).toBe("Rain");
		e.saveCustomWeather({key, label: "Ash storm"});
		expect(e.s.customWeather.filter(w => w.key === key)).toHaveLength(1);
		expect(e.wx(key).label).toBe("Ash storm");
		e.setWeatherTable([{weatherKey: key, weight: 5}]);
		e.setWeather(key);
		e.removeCustomWeather(key);
		expect(e.s.weather).toBe("clear");
		expect(e.s.area).not.toHaveProperty("weatherTable");
		expect(e.wx(key).label).toBe("Clear");
		e.undo();
		expect(e.wx(key).label).toBe("Ash storm");
	});
});

/* ---------- Primary & Secondary (helpers) ---------- */

describe("Primary and helpers", () => {
	/** Morning (DC 12, Clear, Normal pace) with the given heroes on one job, in order. */
	const onJob = (actId, pids, e = makeEngine()) => { e.startDay(); pids.forEach(p => e.assignNext(0, p, actId)); return e; };

	test("the first hero assigned leads; the job stays pending until every helper has rolled", () => {
		const e = onJob("navigate", ["kaelen", "gorrik"]);
		expect(e.primaryOf(0, "navigate").pid).toBe("kaelen");
		expect(e.isHelper(0, "gorrik", 0)).toBe(true);
		expect(e.assistDcFor(0, "navigate")).toMatchObject({dc: 7, base: 7, override: null});
		e.setTotal(0, "kaelen", 0, 9);
		expect(e.outcome(0, "kaelen", 0)).toBeNull();
		expect(e.nextAction()).toMatchObject({kind: "roll", pid: "gorrik"});
		e.setTotal(0, "gorrik", 0, 7); // exactly the helper DC; Gorrik is proficient in Survival → +4
		expect(e.helperResult(0, "gorrik", 0)).toMatchObject({kind: "success", mod: 4, tier: 1, dc: 7});
		expect(e.outcome(0, "kaelen", 0)).toMatchObject({key: "success", total: 13, mod: 4});
		expect(e.outcome(0, "gorrik", 0)).toBeNull();
	});

	test("a helper's natural 1 subtracts even when their total meets the helper DC", () => {
		const e = onJob("navigate", ["kaelen", "gorrik"]);
		e.setTotal(0, "kaelen", 0, 13);
		e.setTotal(0, "gorrik", 0, 15, 1);
		expect(e.helperResult(0, "gorrik", 0)).toMatchObject({kind: "critFail", mod: -4});
		expect(e.outcome(0, "kaelen", 0)).toMatchObject({key: "fail", total: 9});
	});

	test("modifiers by tier stack on the Primary's total; each helper picks their own skill", () => {
		const e = onJob("forage", ["gorrik", "kaelen", "osric", "mirela"]);
		e.setSkill(0, "kaelen", 0, "nature"); // proficient → +4
		e.setSkill(0, "mirela", 0, "nature"); // not proficient → +2 / −6
		expect(e.helperResult(0, "kaelen", 0).skill).toBe("nature");
		expect(e.helperResult(0, "osric", 0).skill).toBe("survival");
		e.setTotal(0, "gorrik", 0, 6);
		e.setTotal(0, "kaelen", 0, 8);
		e.setTotal(0, "osric", 0, 3); // miss → ±0
		e.setTotal(0, "mirela", 0, 4, 1); // nat 1, not proficient → −6
		expect(e.resolved(0, "forage")).toMatchObject({pending: false, mod: -2, total: 4, key: "fail"});
	});

	test("expertise gives +6 / −2; a natural 20 that misses gives no bonus", () => {
		const e = onJob("hideTracks", ["kaelen", "tamsin", "mirela"]);
		e.setSkill(0, "tamsin", 0, "stealth");
		e.setSkill(0, "mirela", 0, "stealth");
		e.setTotal(0, "kaelen", 0, 10);
		e.setTotal(0, "tamsin", 0, 8);
		e.setTotal(0, "mirela", 0, 6, 20);
		expect(e.helperResult(0, "tamsin", 0)).toMatchObject({tier: 2, mod: 6});
		expect(e.helperResult(0, "mirela", 0)).toMatchObject({kind: "miss", mod: 0});
		e.setTotal(0, "tamsin", 0, 15, 1);
		expect(e.helperResult(0, "tamsin", 0).mod).toBe(-2);
	});

	test("the DM's helper DC replaces DC − 5; undo restores it", () => {
		const e = onJob("navigate", ["kaelen", "gorrik"]);
		e.setAssistDc(0, "navigate", 15);
		expect(e.assistDcFor(0, "navigate")).toMatchObject({dc: 15, base: 7, override: 15});
		e.setTotal(0, "kaelen", 0, 12);
		e.setTotal(0, "gorrik", 0, 14);
		expect(e.helperResult(0, "gorrik", 0)).toMatchObject({kind: "miss", mod: 0});
		e.undo(); e.undo(); e.undo();
		expect(e.assistDcFor(0, "navigate").override).toBeNull();
		expect(e.setAssistDc(0, "navigate", null)).toBeNull();
	});

	test("the Primary's own die decides critical results on the final total", () => {
		const e = onJob("scout", ["kaelen", "mirela", "tamsin"]);
		e.setTotal(0, "kaelen", 0, 9, 20); // fails alone, but helpers lift it to a pass
		e.setTotal(0, "mirela", 0, 10);
		e.setTotal(0, "tamsin", 0, 10);
		expect(e.outcome(0, "kaelen", 0)).toMatchObject({key: "critSuccess", total: 17});
		const rolls = e.segmentEntries(0).filter(x => x.kind === "roll");
		expect(rolls).toHaveLength(1);
		expect(rolls[0].value).toBe(-3); // −1 per hero on the Scout job
		expect(rolls[0].label).toMatch(/Critical success \(2 helpers \+8\)/);
	});

	test("Risk comes from the single resolved job, once — no interim helper entries", () => {
		const e = onJob("hideTracks", ["kaelen", "gorrik"]);
		e.setTotal(0, "gorrik", 0, 20);
		expect(e.segmentEntries(0).filter(x => x.kind === "roll")).toEqual([]);
		e.setTotal(0, "kaelen", 0, 9);
		expect(e.segmentEntries(0).filter(x => x.kind === "roll").map(x => x.value)).toEqual([-1]);
	});

	test("forage rations are found once, for the Primary", () => {
		const e = onJob("forage", ["kaelen", "gorrik"]);
		e.setTotal(0, "kaelen", 0, 12);
		e.setTotal(0, "gorrik", 0, 9);
		e.queue(3).advance();
		expect(e.s.forageFound).toBe(3);
		expect(e.s.forageLog).toEqual([{day: 1, seg: 0, who: "kaelen", slotIdx: 0, found: 3}]);
	});

	test("always-on Risk still counts per hero (Entertain noise)", () => {
		const e = onJob("entertain", ["mirela", "osric"]);
		expect(e.segmentEntries(0).filter(x => x.kind === "always")).toHaveLength(2);
	});

	test("tracking: helper modifiers raise the degree of success", () => {
		const e = makeEngine();
		e.setPace("slow");
		onJob("track", ["kaelen", "gorrik"], e);
		expect(e.assistDcFor(0, "track").dc).toBe(10); // Common terrain 15 − 5
		e.setTotal(0, "kaelen", 0, 16);
		e.setTotal(0, "gorrik", 0, 11);
		expect(e.outcome(0, "kaelen", 0).tracking.key).toBe("solid"); // 16 + 4 = 20, margin 5
	});

	test("solo and no-roll jobs are unchanged", () => {
		const e = onJob("navigate", ["kaelen"]);
		e.setTotal(0, "kaelen", 0, 12, 20);
		expect(e.outcome(0, "kaelen", 0).key).toBe("critSuccess");
		e.assignNext(0, "osric", "custom");
		e.assignNext(0, "gorrik", "custom");
		expect(e.helperResult(0, "gorrik", 0)).toBeNull();
		expect(e.assistMode(0, "custom")).toBe(false);
	});

	test("setPrimary swaps who leads; undo puts it back", () => {
		const e = onJob("navigate", ["kaelen", "gorrik"]);
		e.setPrimary(0, "gorrik", 0);
		expect(e.primaryOf(0, "navigate").pid).toBe("gorrik");
		expect(e.isHelper(0, "kaelen", 0)).toBe(true);
		expect(e.setPrimary(0, "gorrik", 0)).toBeNull();
		e.undo();
		expect(e.primaryOf(0, "navigate").pid).toBe("kaelen");
	});

	test("who did what names helpers and their modifier", () => {
		const e = onJob("navigate", ["kaelen", "gorrik"]);
		e.setTotal(0, "kaelen", 0, 10);
		e.setTotal(0, "gorrik", 0, 8);
		expect(jobsText(e.jobsAt(0))).toBe("Kaelen: Navigate (Pass) · Gorrik: Navigate, helping Kaelen (+4)");
	});

	test("party stealth stays one group check; Hide Tracks with Stealth takes helpers", () => {
		const e = makeEngine();
		e.setPace("slow");
		onJob("hideTracks", ["kaelen", "tamsin"], e);
		e.setSkill(0, "tamsin", 0, "stealth");
		expect(e.assistMode(0, "hideTracks")).toBe(true);
		e.toggleStealth(0);
		["kaelen", "mirela", "osric", "tamsin", "gorrik"].forEach((p, n) => e.setStealthRoll(0, p, n < 2 ? 15 : 3));
		expect(e.stealthGroup(0)).toMatchObject({complete: true, outcome: "fail", rm: 0, passes: 2});
	});

	test("camp: helpers on the fire, resolved once with the builder's die", () => {
		const e = toCamp(makeEngine());
		e.setFireKeeper("osric");
		expect(e.toggleFireHelper("osric")).toBeNull();
		e.toggleFireHelper("kaelen");
		expect(e.slots("camp", "kaelen")[0].activity).toBe("campfire");
		e.setFireTotal(8);
		expect(e.fireOutcome()).toBeNull();
		expect(e.nextAction()).toMatchObject({kind: "roll", pid: "kaelen"});
		e.setTotal("camp", "kaelen", 0, 7);
		expect(e.fireOutcome()).toMatchObject({key: "success", total: 12});
		expect(e.segmentEntries("camp").map(x => x.label)).toEqual(["Campfire is lit"]);

		e.setFireTotal(5, 1);
		expect(e.fireOutcome().key).toBe("critFail"); // 5 + 4 = 9 < 12 and the builder's natural 1
		expect(e.segmentEntries("camp").map(x => x.value)).toEqual([2]);

		e.setFireKeeper(null);
		expect(e.slots("camp", "kaelen")).toEqual([]);
	});

	test("rest stop: Campfire is a job with helpers, the lookout keeps its group check", () => {
		const e = makeEngine();
		e.addRestStop(1);
		e.startDay(); e.advance();
		expect(e.isRest(1)).toBe(true);
		e.assignNext(1, "kaelen", "campfire");
		e.assignNext(1, "gorrik", "campfire");
		e.assignNext(1, "tamsin", "guard");
		e.assignNext(1, "mirela", "guard");
		expect(e.assistMode(1, "campfire")).toBe(true);
		expect(e.assistMode(1, "guard")).toBe(false);
		e.setTotal(1, "kaelen", 0, 3, 1);
		e.setTotal(1, "gorrik", 0, 9);
		expect(e.fireAt(1)).toMatchObject({set: true, lit: false, pid: "kaelen"}); // 3 + 4 = 7, natural 1
	});
});

describe("helper rolls across history and roster changes", () => {
	test("an extra action added before the leader in roster order does not take over or allow self-help", () => {
		const e = makeEngine();
		e.startDay();
		e.assignNext(0, "kaelen", "map");
		e.assignNext(0, "mirela", "scout");
		e.assignNext(0, "kaelen", "scout");
		expect(e.primaryOf(0, "scout").pid).toBe("mirela");
		e.setTotal(0, "mirela", 0, 8);
		e.setTotal(0, "kaelen", 1, 12);
		e.advance();
		const draft = e.reopen(0);
		expect(draft.preview({jobs: [{pid: "kaelen", k: 0, activity: "scout", total: 10}]}).error).toMatch(/only once/);
		const jobs = [{pid: "kaelen", k: 0, activity: "scout", total: 7}, {pid: "kaelen", k: 1, activity: null}];
		expect(draft.preview({jobs}).required).toMatchObject([{pid: "kaelen", slotIdx: 0, skills: ["perception", "survival"]}]);
		const plan = draft.preview({jobs, helpers: [{pid: "kaelen", slotIdx: 0, skill: "survival", tier: 2}]});
		expect(plan.after.history.checks.mirela[0]).toMatchObject({result: "success", assisted: {total: 14, mod: 6}});
	});

	test("a typed Scout and automatic helper keep the original dice, tier, DC, names and one corrected result", async () => {
		const e = makeEngine();
		e.setWeather("rain");
		e.startDay();
		e.assignNext(0, "mirela", "scout");
		e.assignNext(0, "kaelen", "scout");
		e.setPrimary(0, "kaelen", 0);
		e.setAssistDc(0, "scout", 9);
		e.setTotal(0, "kaelen", 0, 9, 20);
		e.queue(7).rollAllRemaining(0);
		const helper = e.slots(0, "mirela")[0];
		expect(helper).toMatchObject({total: 9, dice: [7], appliedBonus: {skill: "perception", weatherBonus: -2}});
		expect(e.rollRisk(0, 11)).toMatchObject({rm: -2, total: 9});
		e.advance();
		const reversed = makeParty().reverse().map(p => ({...p, short: "Today", skillProficiencies: {survival: 2}}));
		const loaded = makeEngine({state: e.s, players: reversed, dice: () => { throw new Error("No rerolls"); }});
		loaded.setArea({baseDc: 29});
		expect(loaded.helperResult(0, "mirela", 0)).toMatchObject({skill: "perception", tier: 1, mod: 4, dc: 9});
		expect(loaded.resolved(0, "scout")).toMatchObject({total: 13, key: "critSuccess"});
		expect(jobsText(loaded.jobsAt(0))).toContain("Mirela: Scout, helping Kaelen (+4)");
		expect(loaded.setPrimary(0, "mirela", 0)).toBeNull();
		expect(loaded.setAssistDc(0, "scout", 40)).toBeNull();
		expect(loaded.reopen(0).preview().error).toMatch(/nothing changed/i);
		const plan = loaded.reopen(0).preview({jobs: [{pid: "kaelen", k: 0, total: 7}]});
		expect(plan.after.risk).toBe(0);
		expect(plan.after.history.entries).toEqual([expect.objectContaining({label: expect.stringContaining("Kaelen & Mirela"), value: 0})]);
		await plan.confirm("Recheck the leader");
		expect(loaded.slots(0, "mirela")[0]).toEqual(helper);
		expect(loaded.seg(0)).toMatchObject({risk: {d12: 11, rm: -2, total: 9}, riskReview: {rm: 0, total: 11}});
		loaded.undo();
		expect(loaded.rmNow()).toBe(-2);
	});

	test("typed helpers keep their tier even if they leave; forage is earned and spent once across corrections", async () => {
		const e = makeEngine();
		e.startDay();
		e.assignNext(0, "osric", "forage");
		e.assignNext(0, "kaelen", "forage");
		e.setSkill(0, "kaelen", 0, "nature");
		e.setTotal(0, "kaelen", 0, 7);
		e.setTotal(0, "osric", 0, 8);
		e.setPlayers(makeParty().slice(1));
		e.queue(4, 2).advance();
		expect(e.s.forageFound).toBe(4);
		const loaded = makeEngine({state: e.s, players: [], dice: () => { throw new Error("No rerolls"); }});
		expect(loaded.helperResult(0, "kaelen", 0)).toMatchObject({skill: "nature", tier: 1, mod: 4});
		const plan = loaded.reopen(0).preview({jobs: [{pid: "kaelen", k: 0, total: 17, nat: 1}]});
		expect(plan.after.jobs.find(x => x.pid === "kaelen").result).toBe("−4");
		expect(plan.after.forage).toBe(0);
		await plan.confirm("Natural one");
		expect(loaded.s.forageLog).toEqual([]);
		loaded.undo();
		loaded.newDay({nextWeather: "clear"});
		expect(loaded.s.supplies.items.find(it => it.id === "rations").count).toBe(4);
		expect(loaded.s.forageLog).toHaveLength(1);
	});

	test("a published v1 helper step with no tiers uses its checkpoint and recorded forage, never the replacement roster", () => {
		const s = createJourneyState({area: AREA});
		s.phase = "journey";
		s.cursor = 1;
		s.segments[0] = {name: "Morning",
			status: "resolved",
			assist: true,
			assistDc: {scout: 7},
			cond: {pace: "normal", weather: "clear"},
			risk: {d12: 10, rm: -1, total: 9, range: "moderate", by: "typed"},
			slots: {kaelen: [{activity: "scout", mode: "typed", total: 9, lead: true}, {activity: "forage", total: 12}],
				mirela: [{activity: "scout", mode: "auto", skill: "perception", d20: 4, dice: [4], total: 8}]}};
		s.segments[1].status = "active";
		s.forageLog = [{day: 1, seg: 0, who: "kaelen", found: 3}];
		s.forageFound = 3;
		const e = makeEngine({state: s});
		expect(e.seg(0).history.uncertain).toMatch(/incomplete/i);
		expect(e.helperResult(0, "mirela", 0)).toBeNull();
		expect(e.resolved(0, "scout")).toBeNull();
		expect(e.jobsAt(0).every(j => j.result == null)).toBe(true);
		expect(e.rmNow()).toBe(-1);
		e.setPlayers([]);
		e.load(e.s);
		expect(e.rmNow()).toBe(-1);
		expect(e.s.forageFound).toBe(3);
		expect(e.slots(0, "mirela")[0].dice).toEqual([4]);
		expect(e.reopen(0).preview({jobs: [{pid: "kaelen", k: 0, total: 10}]}).error).toMatch(/unknown check DCs/i);
	});

	test("one assisted rainy fire spends one action each and charges smoke and weather only after all rolls", () => {
		const e = toCamp(makeEngine());
		e.setWeather("rain");
		e.setFireKeeper("kaelen");
		e.assignNext("camp", "mirela", "pray");
		expect(e.toggleFireHelper("mirela")).toBeNull();
		expect(e.slots("camp", "mirela")[0].activity).toBe("pray");
		e.toggleFireHelper("gorrik");
		e.setFireTotal(16, 1);
		expect(e.jobCapacity("camp", "kaelen")).toBe(0);
		expect(e.rollContext("camp", "gorrik", 0).difficulty.dc).toBe(9);
		expect(e.fireOutcome()).toBeNull();
		expect(e.segmentEntries("camp").filter(x => x.kind === "roll" || x.kind === "weather")).toEqual([]);
		e.setTotal("camp", "gorrik", 0, 21, 1);
		expect(e.fireOutcome()).toMatchObject({key: "critFail", total: 12, mod: -4});
		expect(e.segmentEntries("camp").map(x => x.value)).toEqual([1, 2]);
		e.setFireKeeper("gorrik");
		expect(e.slots("camp", "gorrik")).toEqual([]);
	});
});

describe("guards sharing a watch", () => {
	const twoWatches = () => {
		const e = toCamp(makeEngine());
		e.setFireKeeper(null);
		e.toggleGuard("tamsin");
		e.joinWatch("mirela", "tamsin");
		e.toggleGuard("gorrik");
		return e;
	};

	test("a shared watch adds no time slot and plays both guards before the next watch", () => {
		const e = twoWatches();
		expect(e.s.camp.guards).toEqual(["tamsin", "gorrik"]);
		expect(e.watches().map(w => w.pids)).toEqual([["tamsin", "mirela"], ["gorrik"]]);
		expect(e.isGuard("mirela")).toBe(true);
		e.queue(2).rollRisk("camp", 6);
		expect(e.s.camp.risk.shiftDie).toBe(2);
		const order = [];
		for (let n = 0; n < 10 && e.nextAction().kind !== "newday"; n++) {
			const a = e.nextAction();
			order.push(a.kind === "guard" ? `guard:${a.pid}` : a.kind);
			if (a.kind === "guard") e.setGuardTotal(a.pid, 15);
			else if (a.kind === "watch") e.nextWatch();
		}
		expect(order).toEqual(["guard:tamsin", "guard:mirela", "watch", "guard:gorrik", "watch"]);
	});

	test.each([
		[[15, 15], "critSuccess"],
		[[15, 3], "success"],
		[[3, 3], "critFail"],
	])("rolls %j make the watch a %s", (totals, key) => {
		const e = twoWatches();
		e.rollRisk("camp", 6);
		e.setNightShift(0);
		expect(e.watchOutcome("tamsin")).toBeNull();
		e.setGuardTotal("tamsin", totals[0]);
		expect(e.nightEvent().pending).toBe(true);
		e.setGuardTotal("mirela", totals[1]);
		expect(e.watchOutcome("tamsin").key).toBe(key);
		expect(e.nightEvent().outcome.key).toBe(key);
	});

	test("three on a watch with one pass is a failure; a separate solo watch is unchanged", () => {
		const e = twoWatches();
		e.joinWatch("osric", "tamsin");
		["tamsin", "mirela", "osric"].forEach((p, n) => e.setGuardTotal(p, n ? 3 : 15));
		expect(e.watchOutcome("tamsin").key).toBe("fail");
		e.setGuardTotal("gorrik", 25, 20);
		expect(e.watchOutcome("gorrik").key).toBe("critSuccess");
	});

	test("taking the first guard off keeps the watch for the next one", () => {
		const e = twoWatches();
		e.toggleGuard("tamsin");
		expect(e.s.camp.guards).toEqual(["mirela", "gorrik"]);
		expect(e.s.camp.watchMates).toEqual({});
		e.toggleGuard("tamsin");
		expect(e.s.camp.guards).toEqual(["mirela", "gorrik", "tamsin"]);
	});

	test("finishNight rolls every guard on the remaining watches", () => {
		const e = twoWatches();
		e.rollRisk("camp", 1);
		expect(e.finishNight()).toBe(3);
	});

	test("a published mid-watch save waits for the mate, keeps the die and never spends Risk again", () => {
		const e = twoWatches();
		e.setWeather("rain");
		e.queue(1).rollRisk("camp", 6);
		e.setGuardTotal("tamsin", 13);
		const saved = JSON.parse(JSON.stringify(e.s));
		delete saved.camp.riskContext;
		delete saved.camp.history;
		const loaded = makeEngine({state: saved});
		expect(loaded.nightEvent()).toMatchObject({pending: true, outcome: null, die: 2});
		expect(loaded.nextAction()).toMatchObject({kind: "guard", pid: "mirela"});
		loaded.setGuardTotal("mirela", 4);
		expect(loaded.nightEvent()).toMatchObject({pending: false, outcome: {key: "success", passes: 1, of: 2}});
		expect(loaded.rmNow()).toBe(0);
		expect(loaded.s.camp.risk).toEqual(saved.camp.risk);
		loaded.nextWatch();
		expect(loaded.curWatch().pids).toEqual(["gorrik"]);
	});
});

describe("saves from before Primary and helpers", () => {
	test("a step with recorded rolls keeps its group check; an unrolled one switches to helpers", () => {
		const s = createJourneyState({area: AREA});
		for (const seg of [...s.segments, s.camp]) { delete seg.assist; delete seg.assistDc; }
		delete s.camp.watchMates;
		s.phase = "journey";
		s.segments[0].status = "active";
		s.segments[0].slots = {
			kaelen: [{activity: "scout", skill: null, mode: "typed", total: 15, nat: null}],
			tamsin: [{activity: "scout", skill: null, mode: "typed", total: 15, nat: null}],
		};
		s.segments[1].slots = {kaelen: [{activity: "scout", skill: null, total: null, nat: null}]};
		s.camp.guards = ["tamsin"];
		const store = memStorage({[DEFAULT_STORAGE_KEY]: s});
		const e = new JourneyEngine({storage: store, players: makeParty()});
		expect(e.s.segments[0].assist).toBe(false);
		expect(e.s.segments[1].assist).toBe(true);
		expect(e.s.camp.watchMates).toEqual({});
		expect(e.watches()[0].pids).toEqual(["tamsin"]);
		expect(e.segmentEntries(0).filter(x => x.kind === "roll").map(x => x.value)).toEqual([-2]); // old group crit, −1 per scout
		e.nudgeRisk(1);
		const reloaded = new JourneyEngine({storage: store, players: makeParty()});
		expect(reloaded.s.segments[0].assist).toBe(false);
		expect(reloaded.rmNow()).toBe(-1);
	});

	test("Primary marks, helper DCs and shared watches survive save and reload", () => {
		const store = memStorage();
		const e = makeEngine({storage: store});
		e.startDay();
		e.assignNext(0, "kaelen", "navigate");
		e.assignNext(0, "gorrik", "navigate");
		e.setPrimary(0, "gorrik", 0);
		e.setAssistDc(0, "navigate", 9);
		e.s.camp.guards.push("tamsin");
		e.joinWatch("mirela", "tamsin");
		const r = new JourneyEngine({storage: store, players: makeParty()});
		expect(r.primaryOf(0, "navigate").pid).toBe("gorrik");
		expect(r.assistDcFor(0, "navigate").dc).toBe(9);
		expect(r.watchPids("tamsin")).toEqual(["tamsin", "mirela"]);
	});
});
