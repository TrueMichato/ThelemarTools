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

	function roll ({skill = "survival", event, ability = null, dice = [12, 2], dc = 10} = {}) {
		const faces = [...dice];
		nextInt = jest.fn(() => {
			if (!faces.length) throw new Error("Unexpected extra d20");
			return faces.shift();
		});
		state.setD20RollSource({nextInt});
		return page._rollSkillCheck(skill, skill.toTitleCase(), event, ability, {dc});
	}

	test.each([true, false])("a conditional check bonus changes only the accepted DC 18 roll (enabled: %s)", async enabled => {
		state.setExhaustion(0);
		state.setSetting("thelemar_criticalRolls", false);
		const baseline = await roll({dc: 18});
		const id = state.addNamedModifier({type: "check:wis", name: "Compass", value: 2, conditional: "on trails", enabled});
		const before = structuredClone(state._data);
		const preview = page._previewSkillCheck("survival");
		const rolls = [baseline];
		for (const accept of [false, true, false]) {
			page._pPickConditionalModifiers = jest.fn(async ({conditionalsAvailable}) => {
				expect(conditionalsAvailable).toEqual([expect.objectContaining({sourceName: "Compass", bonus: 2})]);
				const applied = accept ? conditionalsAvailable : [];
				return {applied, appliedConditionalIds: new Set(applied.map(it => it.id))};
			});
			rolls.push(await roll({dc: 18}));
			expect(page._pPickConditionalModifiers).toHaveBeenCalledTimes(1);
			expect(nextInt).toHaveBeenCalledTimes(1);
		}
		expect(state._data).toEqual(before);
		const standing = state.getSkillMod("survival");
		state.removeNamedModifier(id);
		rolls.push(await roll({dc: 18}));
		expect(rolls.map(it => it.total)).toEqual([17, 17, 19, 17, 17]);
		expect(rolls.map(it => it.isSuccess)).toEqual([false, false, true, false, false]);
		expect(standing).toBe(5);
		expect(preview.check).toMatchObject({base: 5, effective: 5, adjustments: []});
		expect(preview.lines).toContain("Optional when rolling: +2 from Compass on trails");
		for (const [i, [, total, breakdown, , note, {explanation}]] of page._showDiceResult.mock.calls.entries()) {
			expect(total).toBe(rolls[i].total);
			expect(note).toContain(i === 2 ? "Success vs DC 18" : "Failure vs DC 18");
			expect(breakdown.includes("Compass")).toBe(i === 2);
			expect(note.includes("Selected: +2 from Compass")).toBe(i === 2);
			expect(explanation.includes("Compass")).toBe(i === 2);
			expect(explanation.includes("Now +7: Compass +2")).toBe(i === 2);
		}
	});

	test("partial picks use live amounts and preserve a zero modifier and DC", async () => {
		state.setExhaustion(0);
		state.addNamedModifier({type: "skill:survival", name: "Study", abilityMod: "wis", conditional: "using notes"});
		state.addNamedModifier({type: "skill:survival:rain", name: "Rain", value: -5});
		expect(state.getPassiveScore("survival")).toBe(15);
		page._pPickConditionalModifiers = async ({conditionalsAvailable}) => {
			expect(conditionalsAvailable.map(c => [c.name, c.bonus])).toEqual([["Study", 2], ["Rain", -5]]);
			const applied = conditionalsAvailable.filter(c => c.name === "Rain");
			return {applied, appliedConditionalIds: new Set(applied.map(c => c.id))};
		};
		expect(await roll({dc: 0})).toMatchObject({total: 12, isSuccess: true, resultNote: expect.stringContaining("Success vs DC 0")});
		expect(page._showDiceResult.mock.lastCall[5].explanation).toContain("Now +0: Rain -5");
	});

	test("distinct choices stack once across skill, ability and global pools, even at zero", async () => {
		state.setExhaustionRules("2024");
		state.addNamedModifier({type: "skill:all", name: "Training", value: 1});
		state.addNamedModifier({type: "check:wis", name: "Compass", value: 2, conditional: "on trails"});
		state.addNamedModifier({type: "skill:all", name: "Map", value: 1, conditional: "on trails"});
		state.addNamedModifier({type: "d20:all", name: "Rain", value: -3, conditional: "outdoors"});
		state.addNamedModifier({type: "check:all", name: "Focus", value: 1, conditional: "at dawn"});
		state.addNamedModifier({type: "skill:survival", name: "Disabled", value: 10, enabled: false});
		const choices = [];
		page._pPickConditionalModifiers = async ({conditionalsAvailable}) => {
			choices.push(conditionalsAvailable.map(it => it.name).sort());
			return {applied: conditionalsAvailable, appliedConditionalIds: new Set(conditionalsAvailable.map(it => it.id))};
		};
		expect(await roll()).toMatchObject({total: 15});
		expect(await roll({ability: "int"})).toMatchObject({total: 11});
		expect(choices).toEqual([["Compass", "Focus", "Map", "Rain"], ["Focus", "Map", "Rain"]]);
		const {explanation} = page._showDiceResult.mock.lastCall[5];
		expect(explanation).toContain("Now -1:");
		expect(explanation).not.toContain("Compass");
		expect(state.getSkillBreakdown("survival")).toMatchObject({total: 2, canonical: 5});
		expect(state.getSkillBreakdown("survival").components.map(c => c.name)).not.toContain("Map");
		delete page._pPickConditionalModifiers;
		state.setSetting("skipConditionalPrompt", true);
		expect(await roll({ability: "int"})).toMatchObject({total: 12});
		expect(page._showDiceResult.mock.lastCall[2]).not.toContain("Rain");
	});

	test("a linked tool and an ability can each contribute a selected flat alongside cancellation", async () => {
		state.addCustomSkill("Pick Lock", "dex", {toolCheck: {tool: "Thieves' Tools", skill: "investigation"}});
		state.addCondition({name: "Poisoned", source: "PHB"});
		state.addNamedModifier({type: "tool:thievestools", name: "Fine pick", value: 2, conditional: "on tiny locks"});
		state.addNamedModifier({type: "check:dex", name: "Grip", value: 1, conditional: "with gloves"});
		page._pPickConditionalModifiers = async ({conditionalsAvailable}) => ({
			applied: conditionalsAvailable, appliedConditionalIds: new Set(conditionalsAvailable.map(c => c.id)),
		});
		expect(await roll({skill: "picklock", event: {shiftKey: true}})).toMatchObject({mode: "normal", total: 15});
		expect(nextInt).toHaveBeenCalledTimes(1);
		const {explanation} = page._showDiceResult.mock.lastCall[5];
		expect(explanation).toContain("Grip +1");
		expect(explanation).toContain("Fine pick +2");
		expect(explanation).toContain("Disadvantage: Poisoned, Exhaustion 2 (2014)");
	});

	test("preview uses the real breakdown and both sides of a cancellation without touching the actor or dice", () => {
		state.addCondition({name: "Poisoned", source: "PHB"});
		state.addActiveState("custom", {name: "Scout", sourceFeatureId: "scout", customEffects: [{type: "advantage", target: "skill:survival"}]});
		state.addActiveState("custom", {name: "Guidance", sourceFeatureId: "guidance", customEffects: [{type: "rollBonus", target: "check", dice: "1d4"}]});
		state.addNamedModifier({name: "Reading tracks", type: "skill:advantage:survival:tracks", value: 1});
		state.addNamedModifier({name: "Compass", type: "skill:survival", value: 1});
		const next = jest.fn();
		state.setD20RollSource({nextInt: next});
		const before = structuredClone(state._data);
		const preview = page._previewSkillCheck("survival");
		expect(preview.check).toMatchObject({
			kind: "check",
			base: 5,
			sources: [{name: "WIS modifier", value: 2}, {name: "Proficiency", value: 3}],
			adjustments: [{name: "Compass", value: 1}],
			effective: 6,
			advantage: ["Scout"],
			disadvantage: ["Poisoned", "Exhaustion 2 (2014)"],
			cancelled: true,
			mode: "normal",
		});
		expect(preview.lines.join("\n")).toContain("Reading tracks");
		expect(preview.lines).toContain("Guidance: +1d4");
		expect(page._previewSkillCheck("survival")).toEqual(preview);
		expect(state._data).toEqual(before);
		expect(next).not.toHaveBeenCalled();
		expect(page._showDiceResult).not.toHaveBeenCalled();
	});

	test("Stealth shows armor separately from the flat exhaustion penalty, and rejects contradictory totals", () => {
		state.setAbilityBase("dex", 14);
		state.setSkillProficiency("stealth", 1);
		state.setExhaustionRules("2024");
		state.setArmor({name: "Scale mail", type: "medium", stealth: true});
		state.addArmorProficiency("medium");
		const before = structuredClone(state._data);
		expect(page._previewSkillCheck("stealth").check).toMatchObject({
			base: 5,
			adjustments: [{name: "Exhaustion 2 (2024)", value: -4}],
			effective: 1,
			mode: "disadvantage",
			disadvantage: ["Armor"],
		});
		expect(state._data).toEqual(before);
		jest.spyOn(state, "getSkillMod").mockReturnValueOnce(1);
		expect(page._previewSkillCheck("stealth").check.kind).toBe("unknown");
		const actual = state.getAdvantageState("skill:stealth");
		jest.spyOn(state, "getAdvantageState").mockReturnValueOnce({...actual, modeSources: []});
		expect(page._previewSkillCheck("stealth").check.kind).toBe("unknown");
	});

	test("missing source metadata never prevents a roll or silently invents an explanation", async () => {
		const actual = state.getAdvantageState("skill:survival");
		jest.spyOn(state, "getAdvantageState").mockReturnValueOnce({...actual, modeSources: undefined});
		expect(await roll()).toMatchObject({mode: "disadvantage", total: 7});
		expect(page._showDiceResult.mock.lastCall[5].explanation).toContain("Breakdown unavailable");
	});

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
			expect.objectContaining({explanation: expect.stringContaining("Base +5: WIS modifier +2, Proficiency +3")}),
		);
		const {explanation} = page._showDiceResult.mock.lastCall[5];
		if (level) expect(explanation).toContain(`Exhaustion ${level} (${rules === "thelemar" ? "Thelemar" : rules})`);
		if (lower) expect(explanation).toContain("Disadvantage: Exhaustion");
		if (rules === "2024") expect(explanation).toContain("Now +1: Exhaustion 2 (2024) -4");
		expect(state.getSkillMod("survival")).toBe(5);
		expect(state.getSkillBreakdown("survival")).toMatchObject({canonical: 5, total: total - kept});
		expect(state.getExhaustionRules()).toBe(rules);
		expect(state.getExhaustion()).toBe(level);
	});

	test("Shift cancels, Ctrl and Command never stack, and recovery restores one die", async () => {
		expect(await roll({event: {shiftKey: true}})).toMatchObject({mode: "normal", total: 17});
		expect(nextInt).toHaveBeenCalledTimes(1);
		expect(page._showDiceResult.mock.lastCall[0]).toContain("Adv+Disadv cancel");
		expect(page._showDiceResult.mock.lastCall[5].explanation).toContain("Advantage: Shift");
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
			const {explanation} = page._showDiceResult.mock.lastCall[5];
			expect(explanation).toContain(accept ? "Advantage: Trail sense" : "Not selected: Trail sense");
			expect(explanation.includes("cancel")).toBe(accept);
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
		const {explanation} = page._showDiceResult.mock.lastCall[5];
		expect(explanation).toContain("Disadvantage removed by Clarity");
		expect(explanation).not.toContain("WIS modifier");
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
