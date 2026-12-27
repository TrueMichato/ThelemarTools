import {jest} from "@jest/globals";
import "./setup.js";
import {CharacterSheetState} from "../../../js/charactersheet/charactersheet-state.js";

let CharacterSheetPage;
beforeAll(async () => {
	const previous = globalThis.window;
	globalThis.window = {addEventListener () {}};
	try {
		({CharacterSheetPage} = await import("../../../js/charactersheet/charactersheet.js"));
	} finally {
		globalThis.window = previous;
	}
});

describe("player skill rolls under exhaustion", () => {
	let state, page, nextInt;

	beforeEach(() => {
		state = new CharacterSheetState({isDetached: true});
		state.addClass({name: "Ranger", source: "PHB", level: 5});
		state.setAbilityBase("wis", 14);
		state.setSkillProficiency("survival", 1);
		state.setExhaustionRules("2014");
		state.setExhaustion(2);
		page = Object.assign(Object.create(CharacterSheetPage.prototype), {
			_state: state, pAnimateD20: jest.fn(), _showDiceResult: jest.fn(),
		});
	});

	function roll ({skill = "survival", event, ability = null, dice = [12, 2]} = {}) {
		const faces = [...dice];
		nextInt = jest.fn(() => {
			if (!faces.length) throw new Error("Unexpected extra d20");
			return faces.shift();
		});
		state.setD20RollSource({nextInt});
		return page._rollSkillCheck(skill, skill.toTitleCase(), event, ability, {dc: 10});
	}

	test.each([
		["2014", 0, "normal", 12, 17],
		["2014", 1, "disadvantage", 2, 7],
		["2014", 2, "disadvantage", 2, 7],
		["2014", 5, "disadvantage", 2, 7],
		["2024", 2, "normal", 12, 13],
		["thelemar", 2, "normal", 12, 15],
	])("%s level %i keeps the right face, grades DC 10 and leaves Survival at +5", async (rules, level, mode, kept, total) => {
		state.setExhaustionRules(rules);
		state.setExhaustion(level);
		const result = await roll();
		expect(result).toMatchObject({mode, roll: kept, total, isSuccess: total >= 10});
		const lower = mode === "disadvantage";
		expect(nextInt).toHaveBeenCalledTimes(lower ? 2 : 1);
		expect(page.pAnimateD20).toHaveBeenCalledWith(expect.objectContaining({roll1: 12, roll2: lower ? 2 : null, roll: kept, mode}));
		expect(page._showDiceResult).toHaveBeenCalledWith(
			lower ? "Survival Check (Disadvantage)" : "Survival Check", total,
			expect.stringContaining(lower ? "2d20kl (12, 2) → 2 + 5" : "1d20 (12) + 5"),
			"", total >= 10 ? "Success vs DC 10" : "Failure vs DC 10",
		);
		expect(state.getSkillMod("survival")).toBe(5);
		expect(state.getSkillBreakdown("survival")).toMatchObject({canonical: 5, total: total - kept});
		expect(state.getExhaustionRules()).toBe(rules);
		expect(state.getExhaustion()).toBe(level);
	});

	test("Shift cancels, Ctrl and Command never stack, and recovery restores one die", async () => {
		expect(await roll({event: {shiftKey: true}})).toMatchObject({mode: "normal", total: 17});
		expect(nextInt).toHaveBeenCalledTimes(1);
		expect(page._showDiceResult.mock.lastCall[0]).toContain("Adv+Disadv cancel");
		for (const event of [{ctrlKey: true}, {metaKey: true}]) {
			expect(await roll({event, dice: [2, 12]})).toMatchObject({mode: "disadvantage", roll: 2});
			expect(nextInt).toHaveBeenCalledTimes(2);
		}
		state.removeExhaustion(2);
		expect(await roll()).toMatchObject({mode: "normal", total: 17});
		expect(nextInt).toHaveBeenCalledTimes(1);
	});

	test("Thelemar critical rolls use only the kept face, independently of the exhaustion rules", async () => {
		state.setSetting("thelemar_criticalRolls", true);
		expect(await roll({skill: "perception", dice: [20, 1]})).toMatchObject({roll: 1, total: -2, isNat1: true, isNat20: false});
		state.setExhaustionRules("thelemar");
		expect(await roll({skill: "perception", dice: [20]})).toMatchObject({roll: 20, total: 25, isNat20: true});
	});

	test("Poisoned and exhaustion still cancel against one advantage, even with another disadvantage key", async () => {
		state.addCondition({name: "Poisoned", source: "PHB"});
		expect(await roll()).toMatchObject({mode: "disadvantage", total: 7});
		expect(nextInt).toHaveBeenCalledTimes(2);
		state.addActiveState("custom", {name: "Scout", sourceFeatureId: "scout", customEffects: [{type: "advantage", target: "skill:survival"}]});
		expect(state.getAdvantageState("skill:survival").cancelled).toBe(true);
		expect(await roll({event: {metaKey: true}})).toMatchObject({mode: "normal", total: 17});
		expect(nextInt).toHaveBeenCalledTimes(1);
	});

	test.each(["named", "check:wis", "check:all", "skill", "skill:survival"])("%s conditional advantage is a per-roll choice; cancelling the picker rolls nothing", async source => {
		if (source === "named") state.addNamedModifier({type: "check:wis", name: "Trail sense", advantage: true, conditional: "in forests"});
		else state.addActiveState("custom", {name: "Trail sense", customEffects: [{type: "advantage", target: source, conditional: "in forests"}]});
		for (const accept of [false, true, false]) {
			page._pPickConditionalModifiers = async ({conditionalsAvailable}) => {
				expect(conditionalsAvailable).toHaveLength(1);
				const applied = accept ? conditionalsAvailable : [];
				return {applied, appliedConditionalIds: new Set(applied.map(c => c.id))};
			};
			expect(await roll()).toMatchObject({mode: accept ? "normal" : "disadvantage", total: accept ? 17 : 7});
			expect(nextInt).toHaveBeenCalledTimes(accept ? 1 : 2);
		}
		page._pPickConditionalModifiers = async () => ({cancelled: true});
		expect(await roll()).toBeUndefined();
		expect(nextInt).not.toHaveBeenCalled();
		expect(page._showDiceResult).toHaveBeenCalledTimes(3);
	});

	test("an alternate ability's advantage and removal effects apply to that check only", async () => {
		state.addActiveState("custom", {name: "Study", customEffects: [{type: "advantage", target: "check:int"}]});
		expect(await roll({ability: "int"})).toMatchObject({mode: "normal", total: 15});
		state.addNamedModifier({type: "check:int", name: "Clarity", removeDisadvantage: true});
		expect(await roll({ability: "int", event: {ctrlKey: true}, dice: [2, 12]})).toMatchObject({mode: "advantage", total: 15});
		expect(await roll()).toMatchObject({mode: "disadvantage", total: 7});
	});

	test("the usual ability cannot silently cancel exhaustion on a different ability's roll", async () => {
		state.addNamedModifier({type: "check:wis", name: "Intuition", advantage: true});
		expect(await roll({ability: "int"})).toMatchObject({mode: "disadvantage", total: 5});
		expect(await roll()).toMatchObject({mode: "normal", total: 17});
	});

	test("a linked custom skill combines tool training, removal and exhaustion", async () => {
		state.addToolProficiency("Thieves' Tools");
		state.setSkillProficiency("investigation", 1);
		state.addCustomSkill("Pick Lock", "dex", {toolCheck: {tool: "Thieves' Tools", skill: "investigation"}});
		const skill = "picklock";
		expect(await roll({skill})).toMatchObject({mode: "normal", total: 15});
		state.addNamedModifier({type: "tool:thievestools", name: "Awkward grip", removeAdvantage: true});
		expect(await roll({skill, event: {shiftKey: true}})).toMatchObject({mode: "disadvantage", total: 5});
		state.addNamedModifier({type: `skill:${skill}`, name: "Steady hands", removeDisadvantage: true});
		expect(await roll({skill})).toMatchObject({mode: "normal", total: 15});
	});
});
