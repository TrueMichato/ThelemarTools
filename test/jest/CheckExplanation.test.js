import {explainSkillCheck} from "../../js/shared/check-explanation.js";
import {getRollOdds} from "../../js/partytracker/partytracker-engine.js";
import {buildEnvelope} from "../../js/partytracker/partytracker-roster.js";
import {mapRoster} from "../../js/journeytracker/journeytracker-party.js";
import {JourneyEngine} from "../../js/journeytracker/journeytracker-engine.js";

const sheet = {
	view: "sheet",
	skill: "survival",
	exhaustionRules: "2024",
	provenance: "sheet",
	base: 5,
	sources: [{name: "WIS modifier", value: 2}, {name: "Proficiency", value: 3}],
	adjustments: [{name: "Exhaustion 2", value: -4}],
	effective: 1,
	advantage: [],
	disadvantage: [],
	mode: "normal",
};

test("a breakdown is evidence, not another penalty or an alias to the actor", () => {
	const input = structuredClone(sheet);
	const check = explainSkillCheck(input);
	expect(check).toMatchObject({...sheet, kind: "check", cancelled: false, dc: null, p: null});
	input.sources[0].value = 0;
	input.adjustments[0].name = "Changed";
	input.advantage.push("Shift");
	expect(check).toMatchObject(sheet);
	for (const bad of [
		{effective: -3}, {adjustments: [...sheet.adjustments, ...sheet.adjustments]},
		{sources: sheet.sources.slice(1)}, {base: null}, {effective: NaN},
		{exhaustionRules: "standard"}, {view: "party", exhaustionRules: "2014"},
		{mode: "disadvantage"}, {disadvantage: ["Poisoned"]}, {p: 0.6}, {dc: 10, p: 60},
	]) expect(explainSkillCheck({...sheet, ...bad})).toMatchObject({kind: "unknown", reason: expect.any(String)});
});

test("a called total and a recorded check cannot inherit live facts or odds", () => {
	const live = {...sheet, view: "journey", provenance: "estimated", dc: 10, p: 0.6};
	for (const provenance of ["estimated", "unknown", "manual", "override"]) {
		expect(explainSkillCheck({...live, provenance})).toMatchObject({kind: "check", provenance, effective: 1});
	}
	expect(explainSkillCheck({...live, unavailable: "0 HP"})).toMatchObject({kind: "unknown", reason: "0 HP"});
	const typed = explainSkillCheck({...live, typedTotal: 13});
	expect(typed).toEqual({kind: "typed", view: "journey", skill: "survival", recorded: false, total: 13});
	const previous = {
		base: 5,
		sources: [{name: "Roster", value: 5}],
		adjustments: [],
		effective: 5,
		advantage: ["slow pace"],
		disadvantage: ["Poisoned"],
		mode: "normal",
		total: 17,
	};
	const history = explainSkillCheck({...live, recorded: previous});
	expect(history).toMatchObject({...previous, kind: "check", recorded: true, cancelled: true, exhaustionRules: null, provenance: "unknown", dc: null, p: null});
	expect(explainSkillCheck({...live, recorded: {total: 7}})).toMatchObject({kind: "unknown", recorded: true, total: 7});
	expect(explainSkillCheck({...live, recorded: {typedTotal: 0}})).toMatchObject({kind: "typed", recorded: true, total: 0});
});

test.each([
	["survival", "2024", 0, false, false, 5, 320],
	["survival", "2024", 2, false, false, 1, 240],
	["survival", "standard", 2, false, false, 5, 256],
	["survival", "standard", 2, true, true, 5, 320],
	["stealth", "2024", 0, true, false, 5, 256],
])("%s: %s level %i, poison %s, slow Scout %s — Party and Journey agree over 400 ordered pairs", (skill, exhaustionRules, exhaustionLevel, poison, slow, effective, hits) => {
	const settings = {enableTgtt: false, exhaustionRules};
	const hero = {
		id: "a",
		name: "Rowan",
		overrides: {skillBonuses: {[skill]: 5}},
		exhaustionLevel,
		conditions: poison ? [{name: "Poisoned"}] : [],
	};
	const roster = buildEnvelope([hero], settings);
	let dice;
	const engine = new JourneyEngine({players: mapRoster(roster), dice: () => dice.shift()});
	engine.setPace(slow || skill === "stealth" ? "slow" : "normal");
	engine.startDay();
	const slot = skill === "stealth" ? "stealth" : 0;
	if (slot === "stealth") engine.toggleStealth(0);
	else {
		engine.assignNext(0, "a", "scout");
		engine.setSkill(0, "a", 0, skill);
	}
	const raw = () => ({hero, roster, settings, players: engine.players, state: engine.s, undo: engine.undoDepth()});
	const before = structuredClone(raw());
	const opts = {kind: "skill", key: skill, dc: 10, mode: slow ? "advantage" : "normal"};
	const preview = () => {
		const odds = getRollOdds(hero, settings, opts);
		const {difficulty, appliedBonus: b, p} = engine.rollContext(0, "a", slot);
		const common = {skill, exhaustionRules, provenance: "override"};
		return [
			explainSkillCheck({
				...common,
				view: "party",
				base: odds.bonus,
				sources: [{name: "Override", value: odds.bonus}],
				adjustments: odds.exhaustion.d20Penalty ? [{name: "Exhaustion", value: odds.exhaustion.d20Penalty}] : [],
				advantage: slow ? ["Check bar"] : [],
				disadvantage: odds.disadvantage,
				effective: odds.rollBonus,
				mode: odds.mode,
				dc: opts.dc,
				p: odds.p,
			}),
			explainSkillCheck({
				...common,
				view: "journey",
				base: b.skillBonus,
				sources: [{name: "Roster", value: b.skillBonus}],
				adjustments: b.penalty ? [{name: b.exhaustion, value: b.penalty}] : [],
				advantage: b.adv.adv,
				disadvantage: b.adv.dis,
				mode: b.adv.mode === "dis" ? "disadvantage" : "normal",
				effective: b.total,
				dc: difficulty.dc,
				p,
			}),
		];
	};
	const results = preview();
	expect(preview()).toEqual(results);
	expect(raw()).toEqual(before);
	for (const check of results) {
		expect(check).toMatchObject({kind: "check", base: 5, effective, cancelled: slow, dc: 10});
		expect(check.p).toBeCloseTo(hits / 400, 10);
		if (slow) {
			expect(check.disadvantage).toEqual(["Poisoned", "Exhaustion 2"]);
			expect(check.advantage).toEqual([check.view === "journey" ? "slow pace" : "Check bar"]);
			const {recorded, ...live} = check;
			expect(recorded).toBe(false);
			expect(explainSkillCheck({...live, advantage: []})).toMatchObject({kind: "unknown", reason: /Dice sources/});
		}
	}
	let passes = 0;
	for (let a = 1; a <= 20; ++a) {
		for (let b = 1; b <= 20; ++b) {
			dice = [a, b];
			if (slot === "stealth") engine.rollStealthFor(0, "a");
			else engine.rollFor(0, "a", slot);
			const total = slot === "stealth" ? engine.seg(0).stealth.rolls.a : engine.slots(0, "a")[slot].total;
			expect(total).toBe((results[1].mode === "disadvantage" ? Math.min(a, b) : a) + effective);
			if (total >= 10) ++passes;
		}
	}
	expect(passes).toBe(hits);
});
