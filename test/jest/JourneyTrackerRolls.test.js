import {jest} from "@jest/globals";
import {JourneyEngine} from "../../js/journeytracker/journeytracker-engine.js";
import {mapManual, mapRoster} from "../../js/journeytracker/journeytracker-party.js";
import {getRollOdds} from "../../js/partytracker/partytracker-engine.js";
import {buildEnvelope} from "../../js/partytracker/partytracker-roster.js";

const settings = {exhaustionRules: "2024", enableTgtt: false};
const hero = (fields = {}) => ({id: "a", name: "Ana", overrides: {skillBonuses: {survival: 5, stealth: 5}}, ...fields});
const poisoned = {conditions: [{name: "Poisoned"}]};
const players = (chars, rules = settings) => mapRoster(buildEnvelope(chars, rules));

let calls;
beforeAll(async () => {
	const old = globalThis.matchMedia;
	globalThis.matchMedia = () => ({matches: true});
	try { calls = await import("../../js/journeytracker/journeytracker-ui-core.js"); } finally {
		if (old) globalThis.matchMedia = old;
		else delete globalThis.matchMedia;
	}
});

const explain = key => calls.explainCall(calls.callModel(key));

function start (party, dice, pace = "normal") {
	const e = new JourneyEngine({players: party, dice});
	e.setPace(pace);
	e.startDay();
	return e;
}

describe("Party → Journey: Survival and Stealth checks", () => {
	test("a retained call cannot write to a new grant with the same hero and job", () => {
		let owned = true;
		const dice = jest.fn(() => 12);
		const original = new JourneyEngine({players: players([hero()]), dice, canEdit: () => owned});
		original.startDay();
		original.assignNext(0, "a", "navigate");
		calls.setEngine(original);
		const stale = calls.callModel("slot:0:a:0");
		owned = false;
		const reopened = new JourneyEngine({state: original.s, players: original.players, dice});
		calls.setEngine(reopened);
		stale.auto();
		stale.commit(19);
		stale.clear();
		expect(dice).not.toHaveBeenCalled();
		expect(reopened.undoDepth()).toBe(0);
		expect(original.undoDepth()).toBe(2);
	});

	test.each([
		["healthy", {}, "navigate", 5, 0.8, 1],
		["exhaustion 2", {exhaustionLevel: 2}, "navigate", 1, 0.6, 1],
		["Poisoned", poisoned, "scout", 5, 0.64, 2],
	])("%s: DC 10 matches Party for every die pair, not just the preview", (_name, fields, job, bonus, p, n) => {
		const char = hero(fields);
		const odds = getRollOdds(char, settings, {kind: "skill", key: "survival", dc: 10});
		expect(odds.p).toBeCloseTo(p, 10);
		expect(odds.rollBonus).toBe(bonus);
		let dice;
		const e = start(players([char]), () => dice.shift());
		e.assignNext(0, "a", job);
		e.setSkill(0, "a", 0, "survival");
		calls.setEngine(e);
		const preview = explain("slot:0:a:0");
		expect(preview).toMatchObject({kind: "check", dc: 10, effective: bonus, base: 5, recorded: false});
		expect(preview.p).toBeCloseTo(p, 10);
		let passes = 0;
		for (let a = 1; a <= 20; ++a) {
			for (let b = 1; b <= 20; ++b) {
				dice = [a, b];
				e.rollFor(0, "a", 0);
				const sl = e.slots(0, "a")[0];
				if (sl.total >= 10) ++passes;
				expect(sl.dice).toHaveLength(n);
				expect(sl.total - sl.d20).toBe(bonus);
			}
		}
		expect(passes / 400).toBeCloseTo(odds.p, 10);
		expect(e.player("a").overrides.skillBonuses.survival).toBe(5);
	});

	test("the visible call reads each hero's tools and helper tier once; recorded facts survive a different roster", () => {
		const dice = jest.fn(() => 8);
		const e = start(players([
			hero({toolProficiencies: ["Navigator's tools"], exhaustionLevel: 2, importStatus: "estimated"}),
			hero({id: "b", name: "Bea", skillProficiencies: {survival: 1}, toolProficiencies: ["Navigator's tools"]}),
		]), dice);
		for (const p of e.players) e.assignNext(0, p.id, "navigate");
		e.setAssistDc(0, "navigate", 12);
		calls.setEngine(e);
		const lead = "slot:0:a:0"; const helper = "slot:0:b:0";
		expect(explain(lead)).toMatchObject({provenance: "estimated", adjustments: [{value: 2}, {value: -4}], effective: 3});
		expect(explain(helper)).toMatchObject({base: 5, adjustments: [], effective: 5, dc: 12});
		e.rollFor(0, "a", 0);
		e.setTotal(0, "b", 0, 13);
		e.rollRisk(0, 6);
		e.advance();
		e.setArea({baseDc: 30});
		e.setPlayers(players([hero({overrides: {skillBonuses: {survival: 17}}}), hero({id: "b", skillProficiencies: {survival: 2}})]));
		const raw = () => structuredClone([e.players, e.s, e.undoDepth()]);
		const before = raw();
		const expected = {kind: "check", recorded: true, total: 11, base: 5, effective: 3, dc: 10, p: null, provenance: "estimated"};
		expect(explain(lead)).toMatchObject(expected);
		expect(calls.callModel(lead).assist).toMatchObject({mod: 4, total: 15});
		expect(explain(helper)).toEqual({view: "journey", skill: "survival", recorded: true, kind: "typed", total: 13});
		expect(calls.callModel(helper)).toMatchObject({dc: 12, assist: {role: "helper", tier: 1}});
		expect(explain(lead)).toMatchObject(expected);
		expect(raw()).toEqual(before);
		expect(dice).toHaveBeenCalledTimes(1);
		delete e.slots(0, "a")[0].appliedBonus;
		expect(explain(lead)).toMatchObject({kind: "unknown", recorded: true, total: 11});
	});

	test.each(["fog", "storm"])("Slow Scout cancels all opposing sources once in %s; Perception keeps just the travel rules", weather => {
		const dice = jest.fn(() => 9);
		const e = start(players([hero({...poisoned, exhaustionLevel: 1})], {exhaustionRules: "standard"}), dice, "slow");
		e.assignNext(0, "a", "scout");
		e.setSkill(0, "a", 0, "survival");
		e.rollFor(0, "a", 0);
		expect(e.slots(0, "a")[0]).toMatchObject({dice: [9], total: 14});
		e.setWeather(weather);
		e.rollFor(0, "a", 0);
		expect(e.slots(0, "a")[0]).toMatchObject({dice: [9], appliedBonus: {adv: {mode: null, adv: ["slow pace"], dis: expect.arrayContaining(["Poisoned", "Exhaustion 1", e.wx(weather).label])}}});
		e.toggleStealth(0);
		calls.setEngine(e);
		expect(explain("stealth:0:a")).toMatchObject({mode: "normal", cancelled: true, advantage: [e.wx(weather).label], disadvantage: ["Poisoned", "Exhaustion 1"]});
		e.rollStealthFor(0, "a");
		expect(e.seg(0).stealth.auto.a).toMatchObject({dice: [9], appliedBonus: {total: 5, adv: {mode: null, adv: [e.wx(weather).label], dis: ["Poisoned", "Exhaustion 1"]}}});
		e.setWeather("clear");
		e.setSkill(0, "a", 0, "perception");
		e.rollFor(0, "a", 0);
		expect(e.slots(0, "a")[0].dice).toEqual([9, 9]);
	});

	test("Rain adjusts Scout and Stealth exactly once alongside exhaustion, never a typed total", async () => {
		const dice = jest.fn(() => 10);
		const e = start(players([hero({exhaustionLevel: 2})]), dice, "slow");
		const key = e.saveCustomWeather({template: "rain", label: "Deluge", dcMod: 3});
		e.setWeather(key);
		e.assignNext(0, "a", "scout");
		e.setSkill(0, "a", 0, "survival");
		expect(e.rollAllRemaining(0)).toBe(1);
		expect(e.slots(0, "a")[0]).toMatchObject({dice: [10, 10], total: 9, appliedBonus: {weatherBonus: -2, penalty: -4}});
		e.toggleStealth(0);
		expect(e.rollContext(0, "a", "stealth")).toMatchObject({difficulty: {dc: 13}, appliedBonus: {total: 3}, p: 0.55});
		e.rollStealthFor(0, "a");
		expect(e.seg(0).stealth.rolls.a).toBe(13);
		e.setTotal(0, "a", 0, 13);
		e.rollRisk(0, 6);
		e.removeCustomWeather(key);
		e.advance();
		e.setArea({baseDc: 28});
		e.setPlayers([]);
		const plan = e.reopen(0).preview({stealth: [{pid: "a", total: 12}]});
		expect(plan.before).toMatchObject({risk: -3, history: {stealth: {dc: 13, passes: 1}}});
		expect(plan.after).toMatchObject({risk: 1, history: {stealth: {dc: 13, passes: 0}}, stealth: {rolls: {a: 12}}});
		expect(plan.after.history.checks.a[0]).toMatchObject({difficulty: {dc: 13}, result: "success"});
		await plan.confirm("Typed table total");
		expect(e.seg(0).stealth.auto.a).toBeUndefined();
		expect(e.seg(0).risk).toMatchObject({total: 3, rm: -3});
		expect(e.seg(0).riskReview).toMatchObject({total: 7, rm: 1});
		expect(dice).toHaveBeenCalledTimes(3);
	});

	test("batch respects chosen skills, tools, typed results, eligibility and impossible activities", () => {
		const dice = jest.fn(() => 8);
		const e = start(players([
			hero({exhaustionLevel: 2, toolProficiencies: ["Navigator's tools"]}),
			hero({id: "b", ...poisoned}),
			hero({id: "c", exhaustionLevel: 6}),
			hero({id: "d", hp: {current: 0, max: 15}}),
			hero({id: "e", exhaustionLevel: 2}),
			hero({id: "f"}),
		]), dice, "fast");
		for (const p of e.players) e.assignNext(0, p.id, "navigate");
		e.assignNext(0, "b", "hideTracks");
		e.setSkill(0, "b", 0, "stealth");
		e.setTotal(0, "e", 0, 13, 20);
		e.assignNext(0, "f", "forage");
		for (const id of ["c", "d", "f"]) expect(e.rollFor(0, id, 0)).toBeNull();
		expect(e.rollAllRemaining(0)).toBe(2);
		expect(dice).toHaveBeenCalledTimes(3);
		expect(e.slots(0, "a")[0]).toMatchObject({total: 11, appliedBonus: {skillBonus: 5, toolBonus: 2, total: 3}});
		expect(e.slots(0, "b")[0]).toMatchObject({total: 13, dice: [8, 8]});
		expect(e.slots(0, "e")[0]).toMatchObject({total: 13, mode: "typed", nat: 20, d20: null});
	});

	test.each([
		[{exhaustionRules: "standard"}, 13, 2],
		[{exhaustionRules: "thelemar", enableTgtt: true}, 11, 1],
		[{exhaustionRules: "thelemar", enableTgtt: false}, 11, 1],
		[{exhaustionRules: "2024", enableTgtt: true}, 9, 1],
		[undefined, 11, 1],
	])("roster settings %j apply once to a Survival fire, not to Nature", (rules, total, count) => {
		const dice = jest.fn(() => 8);
		const e = start(mapRoster({settings: rules, characters: [{id: "a", name: "Ana", exhaustion: 2, skillBonuses: {survival: 5}}]}), dice);
		e.goTo("camp");
		e.setFireKeeper("a");
		calls.setEngine(e);
		expect(explain("fire")).toMatchObject({kind: "check", skill: "survival", effective: total - 8});
		e.rollFire();
		expect(e.s.camp.fire.roll.total).toBe(total);
		expect(dice).toHaveBeenCalledTimes(count);
		e.setPlayers(players([hero({exhaustionLevel: 2, overrides: {skillBonuses: {nature: 8}}})]));
		expect(explain("fire")).toMatchObject({recorded: true, skill: "survival", total});
		e.rollFire();
		expect(e.s.camp.fire.roll.total).toBe(16);
	});

	test("Stealth keeps the lower die and the applied bonus; a typed correction cannot inherit either", async () => {
		const dice = [18, 7, 8];
		const e = start(players([hero(poisoned), hero({id: "b", exhaustionLevel: 2})]), () => dice.shift(), "slow");
		e.toggleStealth(0);
		e.rollStealthFor(0, "a");
		e.rollStealthFor(0, "b");
		calls.setEngine(e);
		expect(explain("stealth:0:a")).toMatchObject({recorded: true, effective: 5, disadvantage: ["Poisoned"], total: 12});
		expect(e.seg(0).stealth).toMatchObject({d20s: {a: 7, b: 8}, rolls: {a: 12, b: 9}});
		expect(e.stealthGroup(0)).toMatchObject({passes: 1, rm: -1});
		e.advance();
		const saved = JSON.stringify(e.seg(0));
		e.setPlayers(players([hero({exhaustionLevel: 6})]));
		expect(explain("stealth:0:b")).toMatchObject({recorded: true, effective: 1, total: 9, dc: 10});
		expect(e.rollStealthFor(0, "a")).toBeNull();
		const preview = e.reopen(0).preview({stealth: [{pid: "b", total: 10}]});
		expect(preview.after.history.stealth).toMatchObject({passes: 2, of: 2, rm: -2});
		expect(JSON.stringify(e.seg(0))).toBe(saved);
		await preview.confirm("Check the table total");
		expect(e.seg(0).stealth.d20s).toEqual({a: 7});
		expect(e.seg(0).stealth.auto.b).toBeUndefined();
		expect(e.seg(0).stealth.rolls.b).toBe(10);
	});

	test("manual heroes still use their entered bonus and typed totals stay final", () => {
		const e = start([mapManual({id: "m", name: "Mel", skillBonuses: {stealth: 7}})], () => 4, "slow");
		e.toggleStealth(0);
		calls.setEngine(e);
		expect(explain("stealth:0:m")).toMatchObject({provenance: "manual", effective: 7});
		e.rollStealthFor(0, "m");
		expect(e.seg(0).stealth.rolls.m).toBe(11);
		e.setStealthRoll(0, "m", 9);
		expect(explain("stealth:0:m")).toMatchObject({kind: "typed", total: 9});
		expect(e.stealthGroup(0)).toMatchObject({passes: 0, rm: 2});
	});

	test("a rules refresh changes the next roll, never the recorded bonus or a typed replacement", () => {
		const char = hero({exhaustionLevel: 2});
		const e = start(players([char]), () => 8);
		e.assignNext(0, "a", "navigate");
		e.rollFor(0, "a", 0);
		e.setPlayers(players([char], {exhaustionRules: "standard"}));
		expect(e.slots(0, "a")[0]).toMatchObject({total: 9, dice: [8], appliedBonus: {total: 1, penalty: -4}});
		e.rollFor(0, "a", 0);
		expect(e.slots(0, "a")[0]).toMatchObject({total: 13, dice: [8, 8], appliedBonus: {total: 5}});
		e.setTotal(0, "a", 0, 10);
		e.advance();
		const loaded = new JourneyEngine({state: e.s, players: players([hero({exhaustionLevel: 6})])});
		expect(loaded.outcome(0, "a", 0).key).toBe("success");
		expect(loaded.slots(0, "a")[0]).not.toHaveProperty("appliedBonus");
		expect(loaded.rollContext(0, "a", 0)).toMatchObject({eligible: false, p: null, appliedBonus: {total: null}});
	});

	test("an old raw die and missing DC are not evidence of a roll with today's modifier", () => {
		const e = start(players([hero()]), () => 8);
		e.assignNext(0, "a", "navigate");
		e.advance();
		e.slots(0, "a")[0].d20 = 13;
		delete e.seg(0).history.checks.a[0];
		e.setArea({baseDc: 25});
		calls.setEngine(e);
		const model = calls.callModel("slot:0:a:0");
		expect(model).toMatchObject({dc: null, d20: 13, total: null});
		expect(calls.explainCall(model)).toMatchObject({kind: "unknown", recorded: true});
		expect(calls.explainCall(model)).not.toHaveProperty("total");
	});

	test("a legal 0% check can still roll and fail; a blocked one consumes neither dice nor undo", () => {
		const dice = jest.fn(() => 20);
		const e = start(players([hero({hp: {current: 0, max: 0}})]), dice);
		e.setArea({baseDc: 26});
		e.assignNext(0, "a", "navigate");
		expect(e.rollContext(0, "a", 0)).toMatchObject({eligible: true, p: 0});
		e.rollFor(0, "a", 0);
		expect(e.outcome(0, "a", 0).key).toBe("fail");
		e.setPlayers(players([hero({hp: {current: 0, max: 5}})]));
		const depth = e.undoDepth();
		expect(e.rollFor(0, "a", 0)).toBeNull();
		expect(e.rollStealthFor(0, "a")).toBeNull();
		expect(e.undoDepth()).toBe(depth);
		expect(dice).toHaveBeenCalledTimes(1);
		expect(e.slots(0, "a")[0].total).toBe(25);
	});
});
