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
		expect(e.s.forageLog).toEqual([{day: 1, seg: 0, who: "kaelen", found: 3}]);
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
