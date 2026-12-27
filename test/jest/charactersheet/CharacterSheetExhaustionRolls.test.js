import {jest} from "@jest/globals";
import "./setup.js";
import {CharacterSheetState} from "../../../js/charactersheet/charactersheet-state.js";
import {CharacterSheetModal} from "../../../js/charactersheet/charactersheet-modal.js";

let Page, state, page, combat, nextInt;
const previous = {window: globalThis.window, document: globalThis.document, e_: globalThis.e_};
const initiative = {};

beforeAll(async () => {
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
