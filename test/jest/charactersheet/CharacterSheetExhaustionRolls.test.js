import {jest} from "@jest/globals";
import "./setup.js";
import {CharacterSheetState} from "../../../js/charactersheet/charactersheet-state.js";
import {CharacterSheetModal} from "../../../js/charactersheet/charactersheet-modal.js";

let Page, state, page, combat, nextInt;
const previous = {window: globalThis.window, document: globalThis.document, e_: globalThis.e_, RollerUtil: globalThis.RollerUtil};
const initiative = {};

beforeAll(async () => {
	globalThis.RollerUtil = {...previous.RollerUtil, randomise: () => 12};
	globalThis.e_ = opts => {
		const element = previous.e_(opts);
		const children = new Map();
		element.querySelector = selector => {
			if (!children.has(selector)) children.set(selector, previous.e_());
			return children.get(selector);
		};
		return element;
	};
	globalThis.window = {addEventListener () {}};
	globalThis.document = {
		getElementById: id => id === "charsheet-initiative-value" ? initiative : null,
		querySelector: () => null,
		querySelectorAll: () => [],
	};
	({CharacterSheetPage: Page} = await import("../../../js/charactersheet/charactersheet.js"));
});
afterAll(() => Object.assign(globalThis, previous));
afterEach(() => jest.restoreAllMocks());

function dice (...faces) {
	nextInt = jest.fn(() => {
		if (!faces.length) throw new Error("Unexpected extra d20");
		return faces.shift();
	});
	state.setD20RollSource({nextInt});
}

function picked (accept) {
	page._pPickConditionalModifiers = jest.fn(async ({conditionalsAvailable}) => {
		const applied = accept ? conditionalsAvailable : [];
		return {applied, appliedConditionalIds: new Set(applied.map(it => it.id))};
	});
}

beforeEach(() => {
	state = new CharacterSheetState({isDetached: true});
	state.addClass({name: "Wizard", source: "PHB", level: 5});
	for (const ability of ["dex", "con", "int", "wis"]) state.setAbilityBase(ability, 14);
	state.setSpellcastingAbility("int");
	state.setExhaustionRules("2014");
	state.setExhaustion(3);
	dice(12, 2);
	page = Object.assign(Object.create(Page.prototype), {
		_state: state,
		pAnimateD20: jest.fn(),
		_showDiceResult: jest.fn(),
		showDiceResult: jest.fn(),
		_saveCurrentCharacter: jest.fn(),
		saveCharacter: jest.fn(),
		_renderHp: jest.fn(),
		_renderDeathSaves: jest.fn(),
		_renderConditions: jest.fn(),
		_renderResources: jest.fn(),
		_renderCharacter: jest.fn(),
		renderCharacter: jest.fn(),
		_rollHistory: {addRoll: jest.fn()},
	});
	combat = Object.assign(Object.create(globalThis.CharacterSheetCombat.prototype), {
		_page: page, _state: state, _triggerInitiativeRecovery: jest.fn(), renderDeathSaves: jest.fn(),
	});
});

function expectRoll (mode, total) {
	const lower = mode === "disadvantage";
	expect(nextInt).toHaveBeenCalledTimes(mode === "normal" ? 1 : 2);
	expect(page.pAnimateD20).toHaveBeenLastCalledWith(expect.objectContaining({
		mode, roll1: 12, roll2: mode === "normal" ? null : 2, roll: lower ? 2 : 12,
	}));
	const result = page.showDiceResult.mock.lastCall?.[0];
	expect(result?.total ?? page._showDiceResult.mock.lastCall[1]).toBe(total);
	expect(result?.subtitle ?? page._showDiceResult.mock.lastCall[2]).toContain(
		lower ? "2d20kl (12, 2)" : mode === "advantage" ? "2d20kh (12, 2)" : "1d20 (12)",
	);
}

const checks = {
	ability: event => page._rollAbilityCheck("dex", event),
	tool: event => page._rollToolCheck({toolName: "Thieves' Tools", ability: "dex", event}),
	initiative: event => page._rollInitiative(event),
	combatInitiative: event => combat._rollInitiative(event),
};

describe.each(Object.entries(checks))("%s check", (name, run) => {
	test.each([
		["2014", 0, "normal", 14],
		["2014", 1, "disadvantage", 4],
		["2014", 3, "disadvantage", 4],
		["2024", 2, "normal", 10],
		["thelemar", 2, "normal", 12],
	])("%s level %i", async (rules, level, mode, total) => {
		state.setExhaustionRules(rules);
		state.setExhaustion(level);
		await run();
		expectRoll(mode, total);
		if (name === "combatInitiative") expect(initiative.textContent).toBe(total);
	});

	test("the Dex picker is per-roll, cancellation has no effect, keys precede removals", async () => {
		state.addActiveState("custom", {name: "Balance", customEffects: [{type: "advantage", target: "check:dex", conditional: "on deck"}]});
		for (const accept of [false, true, false]) {
			dice(12, 2);
			picked(accept);
			await run();
			expect(page._pPickConditionalModifiers).toHaveBeenCalledTimes(1);
			expectRoll(accept ? "normal" : "disadvantage", accept ? 14 : 4);
		}
		dice();
		page._pPickConditionalModifiers = async () => ({cancelled: true});
		await run();
		expect(nextInt).not.toHaveBeenCalled();
		expect(page.pAnimateD20).toHaveBeenCalledTimes(3);
		if (name === "combatInitiative") expect(combat._triggerInitiativeRecovery).toHaveBeenCalledTimes(3);
		picked(false);
		dice(12);
		await run({shiftKey: true});
		expectRoll("normal", 14);
		state.addNamedModifier({name: "Sure footed", type: "check:dex", removeDisadvantage: true});
		dice(12, 2);
		await run({shiftKey: true, metaKey: true});
		expectRoll("advantage", 14);
	});
});

test("accepting a mixed initiative effect applies advantage without a second flat bonus", async () => {
	state.addNamedModifier({type: "initiative", name: "Quick", value: 2, advantage: true, conditional: "at dawn"});
	picked(true);
	await page._rollInitiative();
	expectRoll("normal", 16);
});

test("a tool's paired proficiency cancels the tier, until tool-specific removal", async () => {
	state.addToolProficiency("Thieves' Tools");
	state.setSkillProficiency("investigation", 1);
	const run = () => page._rollToolCheck({toolName: "Thieves' Tools", ability: "dex", skillKey: "investigation"});
	expect(await run()).toMatchObject({mode: "normal", total: 17});
	state.addNamedModifier({type: "tool:thievestools", name: "Unfamiliar lock", removeAdvantage: true});
	dice(12, 2);
	expect(await run()).toMatchObject({mode: "disadvantage", total: 7});
});

test("initiative does not re-enable a declined active effect or lose a cancelled pair", async () => {
	state.addActiveState("custom", {name: "Quick", customEffects: [{type: "advantage", target: "initiative", conditional: "at dawn"}]});
	picked(false);
	await page._rollInitiative();
	expectRoll("disadvantage", 4);
	state.addActiveState("custom", {name: "Both", customEffects: [{type: "advantage", target: "initiative"}, {type: "disadvantage", target: "initiative"}]});
	dice(12);
	await page._rollInitiative({ctrlKey: true});
	expectRoll("normal", 14);
});

describe("saving throws", () => {
	test.each([["2014", 2, 18, 1], ["2014", 3, 8, 0], ["2024", 2, 14, 0], ["thelemar", 2, 16, 1]])("Strength of the Grave %s level %i resolves HP and records the same DC 15 total", async (rules, level, total, hp) => {
		state._data.classes = [{name: "Sorcerer", source: "PHB", level: 1, subclass: {name: "Shadow Magic", shortName: "Shadow", source: "XGE"}}];
		state.setAbilityBase("cha", 18);
		state.addSaveProficiency("cha");
		state.addFeature({level: 1, name: "Strength of the Grave", source: "XGE", description: "When damage reduces you to 0 hit points, make a Charisma saving throw."});
		state.applyClassFeatureEffects();
		state.setExhaustionRules(rules);
		state.setExhaustion(level);
		state.setHp(10, 40);
		state.takeDamage(10, {damageType: "cold"});
		jest.spyOn(InputUiUtil, "pGetUserBoolean").mockResolvedValueOnce(false).mockResolvedValueOnce(true);
		await page._pOfferZeroHpIntervention();
		expect(state.getCurrentHp()).toBe(hp);
		expect(page._rollHistory.addRoll).toHaveBeenCalledWith(expect.objectContaining({total, breakdown: expect.stringContaining("vs DC 15")}));
	});

	test.each([
		["2014", 2, "normal", 14],
		["2014", 3, "disadvantage", 4],
		["2024", 2, "normal", 10],
		["thelemar", 2, "normal", 12],
	])("%s level %i Constitution", async (rules, level, mode, total) => {
		state.setExhaustionRules(rules);
		state.setExhaustion(level);
		await page._rollSavingThrow("con");
		expectRoll(mode, total);
	});

	test("a declined save effect cannot cancel exhaustion; removal beats keys; auto-fail draws nothing", async () => {
		state.addActiveState("custom", {name: "Shelter", customEffects: [{type: "advantage", target: "save:con", conditional: "inside"}]});
		for (const accept of [false, true, false]) {
			picked(accept);
			dice(12, 2);
			await page._rollSavingThrow("con");
			expectRoll(accept ? "normal" : "disadvantage", accept ? 14 : 4);
		}
		state.addNamedModifier({type: "save:con", name: "Protected", removeDisadvantage: true});
		dice(12, 2);
		await page._rollSavingThrow("con", {shiftKey: true, ctrlKey: true});
		expectRoll("advantage", 14);
		state.addCondition({name: "Paralyzed", source: "PHB"});
		dice();
		await page._rollSavingThrow("dex");
		expect(page._showDiceResult.mock.lastCall[1]).toBe("FAIL");
	});

	test("Indomitable rerolls the failed save in its resolved mode and spends once", async () => {
		state.addClass({name: "Fighter", source: "XPHB", level: 9});
		jest.spyOn(CharacterSheetModal, "pGetUserBoolean").mockResolvedValue(true);
		dice(12, 2, 18, 4);
		await page._rollSavingThrow("con");
		expect(state.getIndomitableUsed()).toBe(1);
		expect(nextInt).toHaveBeenCalledTimes(4);
		expect(page._showDiceResult.mock.lastCall.slice(0, 3)).toEqual([
			expect.stringContaining("Indomitable"), 15, expect.stringContaining("2d20kl (18, 4)"),
		]);
	});

	test.each([["2014", 2, 14, 2], ["2014", 3, 4, 4], ["2024", 3, 8, 4], ["thelemar", 2, 12, 2]])("Dance of the Country %s level %i applies the actual DC consequence", async (rules, level, total, final) => {
		state.setExhaustionRules(rules);
		state.setExhaustion(level);
		await page._pResolveStateEndSave("dancing");
		expect(state.getExhaustion()).toBe(final);
		expect(page._showDiceResult.mock.lastCall[1]).toBe(total);
	});

	test.each([["2014", 2, 14], ["2014", 3, 4], ["2024", 3, 8], ["thelemar", 2, 12]])("Bloodlust %s level %i retains its own DC and auto-failure", (rules, level, total) => {
		state.setExhaustionRules(rules);
		state.setExhaustion(level);
		const check = {dc: 8, bonus: 2, advantage: false};
		jest.spyOn(state, "getHybridBloodlustCheck").mockReturnValue(check);
		combat._resolveHybridBloodlustAtTurnStart();
		expect(page.showDiceResult.mock.lastCall[0]).toMatchObject({total, resultNote: expect.stringContaining(total >= 8 ? "Success" : "Failure")});
		dice();
		check.automaticFailure = true;
		combat._resolveHybridBloodlustAtTurnStart();
		expect(nextInt).not.toHaveBeenCalled();
	});
});

describe.each(["Sheet", "Combat"])("%s death saves", origin => {
	const run = () => origin === "Sheet" ? page._onDeathSave() : combat._rollDeathSave();
	test.each([
		["2014", 2, 12, 1, 0],
		["2014", 3, 2, 0, 1],
		["2024", 2, 8, 0, 1],
		["thelemar", 2, 10, 1, 0],
	])("%s level %i grades the adjusted total but keeps the die natural", async (rules, level, total, successes, failures) => {
		state.setHp(0, 30);
		state.setExhaustionRules(rules);
		state.setExhaustion(level);
		await run();
		expect(state.getDeathSaves()).toEqual({successes, failures});
		expectRoll(total === 2 ? "disadvantage" : "normal", total);
	});

	test("only the kept face decides natural death outcomes; manual marks don't roll", async () => {
		state.setSetting("thelemar_criticalRolls", true);
		state.setHp(0, 30);
		dice(20, 1);
		await run();
		expect(state.getCurrentHp()).toBe(0);
		expect(state.getDeathSaves().failures).toBe(2);
		expect(page.pAnimateD20.mock.lastCall[0]).toMatchObject({roll: 1, thelemar_critBonus: 0});
		dice();
		combat._rollDeathSave(true);
		expect(state.getDeathSaves().successes).toBe(1);
		state.setExhaustionRules("2024");
		dice(20);
		await run();
		expect(state.getCurrentHp()).toBe(1);
		expect(state.getDeathSaves()).toEqual({successes: 0, failures: 0});
	});
});
describe("inventory skill checks", () => {
	function scroll (level = 4) {
		state.addItem({name: "Spell Scroll", source: "DMG", type: "SC", attachedSpells: [{name: "Test spell", level}]}, 2);
		const inventory = Object.assign(Object.create(globalThis.CharacterSheetInventory.prototype), {
			_page: page, _state: state, _renderItemList: jest.fn(), _updateEncumbrance: jest.fn(),
		});
		const {id} = state.getItems()[0];
		return () => inventory._useConsumable(id);
	}

	test.each([
		["2014", 0, 17, true],
		["2014", 1, 7, false],
		["2024", 2, 13, false],
		["thelemar", 2, 15, true],
	])("scroll DC 14: %s level %i consumes once but casts only on success", async (rules, level, total, cast) => {
		state.setSkillProficiency("arcana", 1);
		state.setExhaustionRules(rules);
		state.setExhaustion(level);
		const use = scroll();
		const toast = jest.spyOn(JqueryUtil, "doToast");
		jest.spyOn(Math, "random").mockReturnValue(0.56);
		await use();
		expect(state.getItems()[0].quantity).toBe(1);
		expect(toast.mock.calls.some(([{content}]) => content.includes("Cast Test spell"))).toBe(cast);
		expectRoll(rules === "2014" && level ? "disadvantage" : "normal", total);
	});

	test("cancelling Arcana consumes nothing, in-range scrolls don't roll", async () => {
		state.addNamedModifier({name: "Book", type: "skill:arcana", advantage: true, conditional: "spell copied"});
		page._pPickConditionalModifiers = async () => ({cancelled: true});
		await scroll()();
		expect(state.getItems()[0].quantity).toBe(2);
		expect(page.saveCharacter).not.toHaveBeenCalled();
		state.removeItem(state.getItems()[0].id);
		await scroll(0)();
		expect(state.getItems()[0].quantity).toBe(1);
		expect(nextInt).not.toHaveBeenCalled();
	});

	test("Gem Empowerment cancellation leaves the gem; only the kept natural face overrides the DC", async () => {
		state.addCustomSkill("Gem Empowerment", "int");
		state.addNamedModifier({name: "Workshop", type: "check:int", advantage: true, conditional: "at home"});
		state.addItem({name: "Ruby", source: "DMG", type: "G"}, 1);
		const upgrades = new globalThis.CharacterSheetUpgrades(page);
		const modal = e_();
		jest.spyOn(CharacterSheetModal, "pGetShow").mockResolvedValue({eleModalInner: modal, doClose: jest.fn()});
		const apply = jest.spyOn(upgrades, "_applyEmpowermentToInventory").mockImplementation(() => {});
		await upgrades._showCraftingRollModal("Glowing", "TGTT", 1, {fromInventoryGem: state.getItems()[0]});
		const button = modal.children[0].querySelector(".charsheet__empower-roll-btn");
		page._pPickConditionalModifiers = async () => ({cancelled: true});
		await button._handlers.click();
		expect(nextInt).not.toHaveBeenCalled();
		expect(state.getItems()).toHaveLength(1);
		expect(apply).not.toHaveBeenCalled();
		expect(page.saveCharacter).not.toHaveBeenCalled();
		expect(button.disabled).toBe(false);
		picked(false);
		dice(20, 1);
		await button._handlers.click();
		expect(nextInt).toHaveBeenCalledTimes(2);
		expect(state.getItems()).toHaveLength(0);
		expect(apply).not.toHaveBeenCalled();
		expect(page.saveCharacter).toHaveBeenCalledTimes(1);
	});
});
