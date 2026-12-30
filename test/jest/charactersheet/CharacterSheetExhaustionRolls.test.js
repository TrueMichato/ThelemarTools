import {jest} from "@jest/globals";
import {readFileSync} from "node:fs";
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
			if (!children.has(selector)) children.set(selector, globalThis.e_());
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

test("a raw check explains the chosen aggregate and retains all opposing sources", async () => {
	state.addNamedModifier({type: "check:dex", name: "Training", value: 1});
	state.addNamedModifier({type: "check:dex", name: "Balance", conditional: "on deck", advantage: true, value: 2});
	state.addCondition({name: "Poisoned", source: "PHB"});
	const before = structuredClone(state._data);
	for (const accept of [false, true, false]) {
		picked(accept);
		dice(12, 2);
		await checks.ability({ctrlKey: true});
		expectRoll(accept ? "normal" : "disadvantage", accept ? 17 : 5);
		const {rollType, explanation} = page._showDiceResult.mock.lastCall[5];
		expect(rollType).toBe("ABILITY");
		expect(explanation).toContain("Base +2: DEX modifier +2");
		expect(explanation).toContain(accept ? "Now +5: Training +1, Balance +2" : "Now +3: Training +1");
		expect(explanation.includes("Balance")).toBe(accept);
		expect(explanation.includes("Advantage and disadvantage cancel")).toBe(accept);
		const disadvantage = explanation.split("\n").find(line => line.startsWith("Disadvantage:"));
		for (const name of ["Poisoned", "Ctrl", "Exhaustion 3 (2014)"]) expect(disadvantage).toContain(name);
	}
	expect(state._data).toEqual(before);
});

test.each([
	...Object.entries(checks).map(([name, run]) => [name, run, "check:dex"]),
	["initiative only", checks.initiative, "initiative"],
	["combat initiative only", checks.combatInitiative, "initiative"],
	["save", () => page._rollSavingThrow("dex"), "save:dex"],
	["all saves", () => page._rollSavingThrow("dex"), "save:all"],
])("%s: a flat-only choice is offered and paid only for the selected roll", async (name, run, type) => {
	state.setExhaustion(0);
	await run();
	expectRoll("normal", 14);
	state.addNamedModifier({type, name: "Shelter", value: 2, conditional: "inside"});
	for (const accept of [false, true, false]) {
		dice(12);
		picked(accept);
		await run();
		expectRoll("normal", accept ? 16 : 14);
		expect(page._pPickConditionalModifiers).toHaveBeenCalledWith(expect.objectContaining({
			conditionalsAvailable: [expect.objectContaining({sourceName: "Shelter", bonus: 2})],
		}));
		const note = page.showDiceResult.mock.lastCall?.[0].resultNote ?? page._showDiceResult.mock.lastCall?.[4] ?? "";
		expect(note.includes("+2 from Shelter inside")).toBe(accept);
	}
	expect(state.getAbilityCheckBreakdown("dex").total).toBe(2);
	expect(state.getSaveBreakdown("dex").total).toBe(2);
	expect(state.getInitiativeBreakdown().total).toBe(2);
});

test("old conditional caches are not standing bonuses or legacy initiative adjustments after reload", () => {
	state.setExhaustion(0);
	state.addNamedModifier({type: "d20:all", name: "Training", value: 1});
	state.addNamedModifier({type: "d20:all", name: "Shelter", value: 2, conditional: "inside"});
	const saved = state.toJson();
	delete saved.customModifiers.initiativeAdjustment;
	saved.customModifiers.initiative = 6; // +3 manual, +1 standing, +2 previously leaked
	saved.customModifiers.abilityChecks.dex = 3;
	saved.customModifiers.savingThrows.dex = 3;
	for (let i = 0; i < 2; ++i) {
		const restored = new CharacterSheetState({isDetached: true});
		restored.loadFromJson(i ? state.toJson() : saved);
		expect(restored.getSkillMod("stealth")).toBe(3);
		expect(restored.getSaveMod("dex")).toBe(3);
		expect(restored.getInitiative()).toBe(6);
		expect(restored.getInitiativeBreakdown().total).toBe(6);
		expect(restored.aggregateModifiers("check:dex").conditionalsAvailable).toHaveLength(1);
		state = restored;
	}
});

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

test.each(["check:all", "save:all"])("unconditional %s cancels the tier, conditional sources need opt-in", async target => {
	const run = () => target === "save:all" ? page._rollSavingThrow("con") : page._rollAbilityCheck("dex");
	state.addActiveState("custom", {name: "Camp", customEffects: [{type: "advantage", target, conditional: "at camp"}]});
	picked(false);
	await run();
	expectRoll("disadvantage", 4);
	dice(12);
	picked(true);
	await run();
	expectRoll("normal", 14);
	dice(12);
	picked(false);
	state.addActiveState("custom", {name: "Always", customEffects: [{type: "advantage", target}]});
	await run();
	expectRoll("normal", 14);
});

test("armor affects Dex initiative, not an Intelligence spell attack", async () => {
	state.setExhaustion(0);
	state.setArmor({name: "Plate", ac: 18, type: "heavy"});
	await combat._rollSpellAttack();
	expectRoll("normal", 17);
	dice(12, 2);
	page.showDiceResult.mockClear();
	await page._rollInitiative();
	expectRoll("disadvantage", 4);
});

describe("saving throws", () => {
	test("a proficient save names selected flats separately from the standing bonus, removals and penalty", async () => {
		state.setExhaustionRules("2024");
		state.setExhaustion(2);
		state.addSaveProficiency("dex");
		state.addNamedModifier({type: "save:dex", name: "Antidote", value: 2, conditional: "against poison"});
		state.addNamedModifier({type: "save:all", name: "Ward", removeDisadvantage: true});
		picked(true);
		await page._rollSavingThrow("dex", {shiftKey: true, metaKey: true});
		expectRoll("advantage", 15);
		const {rollType, explanation} = page._showDiceResult.mock.lastCall[5];
		expect(rollType).toBe("SAVE");
		expect(explanation).toContain("Base +5: DEX modifier +2, Proficiency +3");
		expect(explanation).toContain("Now +3: Exhaustion 2 (2024) -4, Antidote +2");
		expect(explanation).toContain("Advantage: Shift");
		expect(explanation).toContain("Disadvantage removed by Ward (Command)");
		expect(state.getSaveMod("dex")).toBe(5);
	});

	test("mismatched save evidence does not change the actual result", async () => {
		jest.spyOn(state, "getSaveBreakdown").mockReturnValue({canonical: 20, components: []});
		await page._rollSavingThrow("dex");
		expectRoll("disadvantage", 4);
		expect(page._showDiceResult.mock.lastCall[5].explanation).toContain("Breakdown unavailable");
	});

	test("a parsed default-off save bonus stacks with standing training only on the opted-in roll", async () => {
		state.addNamedModifier({type: "save:all", name: "Training", value: 1});
		state.addFeature({name: "Antidote", source: "TEST", featureType: "Feat", description: "You gain a +2 bonus to saving throws against poison."});
		expect(state.getNamedModifiers()).toContainEqual(expect.objectContaining({type: "save:all", enabled: false, conditional: expect.stringMatching(/poison/)}));
		for (const accept of [false, true]) {
			picked(accept);
			dice(12, 2);
			await page._rollSavingThrow("dex");
			expectRoll("disadvantage", accept ? 7 : 5);
			expect(page._showDiceResult.mock.lastCall[2].includes("Antidote")).toBe(accept);
		}
	});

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

	test("Indomitable keeps a selected save adjustment on the same save without changing later saves", async () => {
		state.addClass({name: "Fighter", source: "XPHB", level: 9});
		state.addNamedModifier({type: "save:con", name: "Shelter", value: 2, conditional: "inside", enabled: false});
		picked(true);
		jest.spyOn(CharacterSheetModal, "pGetUserBoolean").mockResolvedValue(true);
		dice(12, 2, 18, 4);
		await page._rollSavingThrow("con");
		expect(page._showDiceResult.mock.calls.map(call => call[1])).toEqual([6, 17]);
		expect(page._showDiceResult.mock.calls[0][5].explanation).toContain("Now +4: Shelter +2");
		expect(page._showDiceResult.mock.lastCall[5]?.explanation).toBeUndefined();
		expect(page._pPickConditionalModifiers).toHaveBeenCalledTimes(1);
		expect(state.getSaveMod("con")).toBe(2);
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
describe("attack rolls", () => {
	let attack, spells;
	const bolt = {name: "Test Bolt", level: 0, source: "PHB", duration: [{type: "instant"}], entries: ["Make a ranged spell attack."]};
	beforeEach(() => {
		state.setAbilityBase("str", 14);
		state.setSetting("thelemar_criticalRolls", true);
		attack = {id: "sword", name: "Sword", isMelee: true, abilityMod: "str", range: "melee", damage: "1d6"};
		state.addAttack(attack);
		Renderer.dice ||= {};
		Renderer.dice.parseRandomise2 ||= () => 3;
		page.pAnimateDamageDice = jest.fn();
		page.pAnimateDiceSpec = jest.fn();
		page._offerGuidedStrikePostAttack = jest.fn();
		spells = Object.assign(Object.create(globalThis.CharacterSheetSpells.prototype), {_page: page, _state: state, _allSpells: [bolt]});
		Object.assign(combat, {
			_battleTacticToggles: {},
			_runPostAttackHooks: jest.fn(async () => {}),
			_stagePostAttackOffers: jest.fn(),
			_renderSneakAttackToggle: jest.fn(),
			_isSneakAttackAvailableThisTurn: () => false,
			_consumeOnAttackStates: jest.fn(),
			_clearPendingSpellRider: jest.fn(),
		});
	});

	const run = {
		weapon: event => page._rollAttack(attack, event),
		combatWeapon: event => combat._rollAttack(attack.id, event),
		combatSpell: event => combat._rollSpellAttack(event),
		classSpell: event => spells._rollSpellsTabAttack(event, "Wizard", 5),
	};
	test.each(["weapon", "combatWeapon"])("%s offers the melee choice on a Strength attack without paying standing training twice", async name => {
		state.addNamedModifier({type: "attack:melee", name: "Training", value: 1});
		state.addNamedModifier({type: "attack:melee", name: "Mark", conditional: "against the target", advantage: true, value: 2, enabled: false});
		state.addNamedModifier({type: "attack:ranged", name: "Ranged", conditional: "at range", value: 9});
		state.addNamedModifier({type: "attack:melee:dex", name: "Dex only", conditional: "from hiding", value: 7});
		for (const accept of [false, true, false]) {
			picked(accept);
			dice(12, 2);
			await run[name]();
			expect(page._pPickConditionalModifiers).toHaveBeenCalledTimes(1);
			expect(page._pPickConditionalModifiers.mock.lastCall[0].conditionalsAvailable.map(row => row.name)).toEqual(["Mark"]);
			expectRoll(accept ? "normal" : "disadvantage", accept ? 20 : 8);
			const {rollType, explanation} = page.showDiceResult.mock.lastCall?.[0] ?? page._showDiceResult.mock.lastCall[5];
			expect(rollType).toBe("ATTACK");
			expect(explanation).toContain("Base +6: STR modifier +2, Proficiency +3, Training +1");
			expect(explanation.includes("Now +8: Mark +2")).toBe(accept);
			expect(explanation.includes("Advantage: Mark")).toBe(accept);
			expect(explanation).toContain("Disadvantage: Exhaustion 3 (2014)");
			expect(explanation.includes("Advantage and disadvantage cancel")).toBe(accept);
			expect(explanation).not.toContain("Damage");
		}
	});

	test.each(["weapon", "combatWeapon"])("%s pays the chosen die once, separate from the same die granted by a buff and from damage", async name => {
		state.setExhaustion(0);
		state.addActiveState("custom", {name: "Bless", sourceFeatureId: "bless", customEffects: [{type: "rollBonus", target: "attack", dice: "1d4"}]});
		state.addNamedModifier({type: "attack:all", name: "Aim", conditional: "in sight", bonusDie: "1d4"});
		state.addNamedModifier({type: "attack:spell", name: "Arcana", conditional: "when casting", bonusDie: "d12"});
		state.addNamedModifier({type: "damage:melee", name: "Damage only", bonusDie: "1d8"});
		const random = jest.spyOn(Renderer.dice, "parseRandomise2");
		for (const accept of [false, true, false]) {
			picked(accept);
			dice(12);
			const values = accept ? [1, 3] : [1];
			random.mockClear().mockImplementation(expr => expr === "1d6" ? 4 : values.shift());
			await run[name]();
			expect(page._pPickConditionalModifiers.mock.lastCall[0].conditionalsAvailable.map(row => row.name)).toEqual(["Aim"]);
			expectRoll("normal", accept ? 21 : 18);
			const result = page.showDiceResult.mock.lastCall?.[0];
			const breakdown = result?.subtitle ?? page._showDiceResult.mock.lastCall[2];
			expect(breakdown).toContain("+ 1 [1d4 Bless]");
			expect(breakdown.includes("+ 3 [1d4 Aim]")).toBe(accept);
			expect(random.mock.calls.flat()).toEqual(["1d4", ...(accept ? ["1d4"] : []), ...(result ? [] : ["1d6"])]);
			if (result) expect(combat._lastAttackContext.total).toBe(result.total);
			else expect(breakdown.split("Damage: ")[1]).toMatch(/^1d6\s*= 4 \+ 2 \(STR\) → 6$/);
		}
	});

	test("a duplicate picker row pays once but an independent grant of the same die stacks", async () => {
		const mark = {type: "attack:melee", name: "Mark", conditional: "on deck", value: 2, advantage: true, bonusDie: "1d4"};
		state.addNamedModifier(mark);
		state.addNamedModifier(mark);
		state.addNamedModifier({type: "d20:all", name: "Luck", conditional: "at dawn", bonusDie: "1d4"});
		picked(true);
		const random = jest.spyOn(Renderer.dice, "parseRandomise2").mockReturnValue(3);
		await run.combatWeapon();
		expectRoll("normal", 25);
		expect(page._pPickConditionalModifiers.mock.lastCall[0].conditionalsAvailable.map(row => row.name)).toEqual(["Mark", "Luck"]);
		expect(random.mock.calls).toEqual([["1d4"], ["1d4"]]);
		expect(page.showDiceResult.mock.lastCall[0]).toMatchObject({
			subtitle: "1d20 (12) + 7 + 3 [1d4 Mark] + 3 [1d4 Luck]",
			explanation: expect.stringContaining("Now +7: Mark +2"),
			resultClass: "",
		});
	});

	test.each(["weapon", "combatWeapon"])("%s does not give weapon choices or weapon dice to a stored spell attack", async name => {
		state.setExhaustion(0);
		attack.isSpell = true;
		state.updateAttack(attack);
		state.addNamedModifier({type: "attack:ranged", name: "Bow", conditional: "at range", value: 2, bonusDie: "d8"});
		state.addNamedModifier({type: "attack:all", name: "Aim", conditional: "in sight", bonusDie: "d10"});
		picked(true);
		const random = jest.spyOn(Renderer.dice, "parseRandomise2").mockReturnValue(3);
		await run[name]();
		expect(page._pPickConditionalModifiers.mock.lastCall[0].conditionalsAvailable.map(row => row.name)).toEqual(["Aim"]);
		expectRoll("normal", 17);
		expect(random.mock.calls.flat()).toEqual(name === "weapon" ? ["1d6"] : []);
	});

	test("an unavailable martial die is not credited as a roll", async () => {
		state.addNamedModifier({type: "attack:melee", name: "Discipline", conditional: "on deck", bonusDie: "martial"});
		picked(true);
		await run.combatWeapon();
		expectRoll("disadvantage", 7);
		expect(page.showDiceResult.mock.lastCall[0].explanation).toContain("Discipline: martial was not rolled");
	});

	test("Combat explains the same one-shot, tactical, and active effects used for this attack", async () => {
		state.setExhaustionRules("thelemar");
		state.setExhaustion(2);
		state.addActiveState("custom", {name: "Ambush", customEffects: [{type: "advantage", target: "attack:melee"}]});
		combat._flankingEnabled = true;
		await combat._rollAttack(attack.id, null, {extraBonus: {label: "Guided Strike", value: 10}});
		expectRoll("advantage", 27);
		expect(combat._lastAttackContext.total).toBe(27);
		const {explanation} = page.showDiceResult.mock.lastCall[0];
		expect(explanation).toContain("Advantage: Ambush");
		expect(explanation).toContain("Now +15: Flanking +2, Guided Strike +10, Exhaustion 2 (Thelemar) -2");
		expect(state.getAttackBonusBreakdown(attack).total).toBe(5);
	});

	test("a consumed rider, ammunition, buff and selected die remain distinct on a ranged attack", async () => {
		state.addAttack({id: "bow", name: "Bow", isRanged: true, abilityMod: "dex", sourceItem: {id: "longbow"}});
		state.addActiveState("custom", {name: "Ambush", sourceFeatureId: "ambush", pendingAttack: {qualifier: "nextAttackAction", advantage: true}});
		state.addActiveState("custom", {name: "Bless", sourceFeatureId: "bless", customEffects: [{type: "rollBonus", target: "attack", dice: "1d4"}]});
		state.addNamedModifier({type: "attack:ranged", name: "Aim", conditional: "at range", bonusDie: "d10"});
		picked(true);
		jest.spyOn(combat, "_getSelectedAmmoForWeapon").mockReturnValue({name: "Arrow", bonusWeapon: "+1"});
		const random = jest.spyOn(Renderer.dice, "parseRandomise2").mockReturnValue(3);
		await combat._rollAttack("bow");
		expectRoll("normal", 24);
		expect(state.getPendingAttackRiders()).toHaveLength(0);
		const {explanation, subtitle} = page.showDiceResult.mock.lastCall[0];
		expect(explanation).toContain("Advantage: Ambush");
		expect(explanation).toContain("Now +6: Arrow +1");
		expect(explanation).not.toContain("was not rolled");
		expect(subtitle).toContain("+ 3 [1d4 Bless] + 3 [d10 Aim]");
		expect(random.mock.calls).toEqual([["1d4"], ["d10"]]);
	});

	describe.each(Object.entries(run))("%s", (name, roll) => {
		test.each([
			["2014", 2, "normal", 17],
			["2014", 3, "disadvantage", 7],
			["2024", 2, "normal", 13],
			["thelemar", 2, "normal", 15],
		])("%s level %i", async (rules, level, mode, total) => {
			state.setExhaustionRules(rules);
			state.setExhaustion(level);
			await roll();
			expectRoll(mode, total);
			if (name === "combatWeapon") expect(combat._lastAttackContext).toMatchObject({mode, total});
		});

		test("Poisoned plus Shift cancels; removal beats Command, even with multiple sources", async () => {
			state.addCondition({name: "Poisoned", source: "PHB"});
			await roll({shiftKey: true});
			expectRoll("normal", 17);
			state.addNamedModifier({type: "attack:all", name: "Clear shot", removeDisadvantage: true});
			dice(12, 2);
			await roll({shiftKey: true, metaKey: true});
			expectRoll("advantage", 17);
		});
	});

	test.each(["overview", "favorite", "playFavorite"])("%s forwards Shift to cancel disadvantage at the real click boundary", async origin => {
		const event = {shiftKey: true, stopPropagation () {}};
		const roll = jest.spyOn(page, "_rollAttack");
		if (origin === "overview") {
			const container = e_();
			jest.spyOn(document, "getElementById").mockReturnValue(container);
			page._renderFavouriteStar = () => null;
			page._renderAttacks();
			container.children[0].querySelector("button")._handlers.click(event);
		} else if (origin === "favorite") {
			page._buildFavouriteActionButton({type: "attack"}, attack)._handlers.click(event);
		} else {
			const {CharacterSheetPlayMode} = await import("../../../js/charactersheet/charactersheet-playmode.js");
			state.addFavorite({id: "attack:sword", type: "attack", name: "Sword", ref: attack});
			const tile = e_();
			const play = Object.assign(Object.create(CharacterSheetPlayMode.prototype), {
				_page: page,
				_state: state,
				_makeCard: () => e_(),
				_ce: (tag, cls) => cls === "pm-favorite" ? tile : e_(),
				_setIcon: jest.fn(),
				_logActivity: jest.fn(),
			});
			play._renderFavoritesBar();
			tile._handlers.click(event);
		}
		await roll.mock.results[0].value;
		expectRoll("normal", 17);
	});

	test.each(["weapon", "combatWeapon"])("%s conditional only cancels when selected; cancel costs no roll", async name => {
		state.addActiveState("custom", {name: "Elevation", customEffects: [{type: "advantage", target: "attack", conditional: "uphill"}]});
		for (const accept of [false, true, false]) {
			picked(accept);
			dice(12, 2);
			await run[name]();
			expectRoll(accept ? "normal" : "disadvantage", accept ? 17 : 7);
		}
		page._pPickConditionalModifiers = async () => ({cancelled: true});
		dice();
		await run[name]();
		expect(page.pAnimateD20).toHaveBeenCalledTimes(3);
	});

	test.each(["combatSpell", "classSpell"])("%s accepts a conditional for this roll only", async origin => {
		state.addNamedModifier({type: "attack:spell", name: "Sight", advantage: true, conditional: "in daylight"});
		for (const accept of [false, true, false]) {
			dice(12, 2);
			picked(accept);
			await run[origin]();
			expectRoll(accept ? "normal" : "disadvantage", accept ? 17 : 7);
		}
		page._pPickConditionalModifiers = async () => ({cancelled: true});
		dice();
		await run[origin]();
		expect(page.pAnimateD20).toHaveBeenCalledTimes(3);
	});

	test("a melee-only advantage never cancels a class-card spell penalty", () => {
		state.addActiveState("custom", {name: "Melee", customEffects: [{type: "advantage", target: "attack:melee:str"}]});
		run.classSpell();
		expectRoll("disadvantage", 7);
	});

	test.each([
		["2014", 2, 17, 1],
		["2014", 3, 7, 2],
		["2024", 2, 13, 1],
		["thelemar", 2, 15, 1],
	])("cast attack %s level %i commits the kept face to history", async (rules, level, total, count) => {
		state.setExhaustionRules(rules);
		state.setExhaustion(level);
		await spells._handleSpellEffects(bolt);
		expect(page._rollHistory.addRoll).toHaveBeenCalledWith(expect.objectContaining({
			title: "Spell Attack: Test Bolt", total, breakdown: expect.stringContaining(count === 1 ? "1d20 (12)" : "2d20kl (12, 2)"),
		}));
		expect(nextInt).toHaveBeenCalledTimes(count);
	});

	test("Seeking Spell replaces one die, not the entire disadvantaged pair", async () => {
		dice(12, 2, 20);
		jest.spyOn(CharacterSheetModal, "pGetUserBoolean").mockResolvedValue(true);
		const crit = jest.spyOn(spells, "_pApplyTriggeredFeatCriticalHit");
		await spells._handleSpellEffects(bolt, 0, false, false, {appliedMetamagic: {key: "seeking", name: "Seeking Spell"}});
		expect(nextInt).toHaveBeenCalledTimes(3);
		expect(page._rollHistory.addRoll).toHaveBeenCalledWith(expect.objectContaining({total: 17, breakdown: expect.stringContaining("2d20kl (12, 20)")}));
		expect(crit).not.toHaveBeenCalled();
	});

	test.each([
		["2014", 2, 17, 1],
		["2014", 3, 7, 2],
		["2024", 2, 13, 1],
		["thelemar", 2, 15, 1],
	])("feature attack %s level %i preserves the natural crit check; target DC prompts never roll", (rules, level, total, count) => {
		state.setExhaustionRules(rules);
		state.setExhaustion(level);
		const feature = {name: "Volley"};
		combat._rollCombatActionDice(feature, {type: "save", dc: 15});
		expect(nextInt).not.toHaveBeenCalled();
		expect(combat._rollCombatActionDice(feature, {type: "attack", attackBonus: 5})).toMatchObject({total, isCritical: false});
		expect(nextInt).toHaveBeenCalledTimes(count);
	});

	test.each([["2014", 3, 4, 7], ["2024", 2, 2, 13], ["thelemar", 2, 2, 15]])("Whirlpool %s level %i applies the adjustment per target", async (rules, level, count, total) => {
		state.setExhaustionRules(rules);
		state.setExhaustion(level);
		dice(...(count === 4 ? [12, 2, 12, 2] : [12, 12]));
		const modal = e_();
		jest.spyOn(CharacterSheetModal, "pGetShow").mockResolvedValue({eleModalInner: modal, doClose: jest.fn(), pGetResolved: jest.fn()});
		await combat._showWhirlpoolStrikeModal({name: "Whirlpool"});
		modal.children.find(el => el.outerHTML.includes("Roll Attacks")).click();
		expect(nextInt).toHaveBeenCalledTimes(count);
		const table = modal.children.find(el => el._clazz === "charsheet__whirlpool-results");
		expect(table.innerHTML.split(`<td>${total}</td>`)).toHaveLength(3);
	});

	test.each([["2014", 3, 4, 7], ["2024", 2, 2, 13], ["thelemar", 2, 2, 15]])("Flurry %s level %i applies the adjustment per strike", async (rules, level, count, total) => {
		state.setExhaustionRules(rules);
		state.setExhaustion(level);
		dice(...(count === 4 ? [12, 2, 12, 2] : [12, 12]));
		jest.spyOn(state, "getUnarmedStrike").mockReturnValue({...attack, isUnarmedStrike: true});
		await combat._executeFlurryOfBlows({name: "Flurry of Blows"}, {});
		expect(nextInt).toHaveBeenCalledTimes(count);
		expect(page._showDiceResult.mock.lastCall[2].split(`${total} to hit —`)).toHaveLength(3);
	});
});

describe("Gambler post-roll interventions", () => {
	function gambler (level, id) {
		state.addClass({name: "Rogue", source: "TGTT", level, subclass: {name: "Gambler", shortName: "Gambler", source: "TGTT"}});
		const gambles = jest.fn(max => max === 100 ? 10 : 18);
		state.setGamblerRollSource({nextInt: gambles});
		page._pPromptFortuneIntervention = jest.fn(async ({offers}) => offers.find(it => it.id === id));
		return gambles;
	}

	test.each([false, true])("Master of Fortune converts a kept 1, with critical adjustment enabled=%s", async enabled => {
		gambler(17, "gamblerMasterOfFortune");
		state.setSetting("thelemar_criticalRolls", enabled);
		dice(12, 1);
		await page._rollSavingThrow("con");
		expect(state.getMasterOfFortuneUses().remaining).toBe(state.getMasterOfFortuneUses().max - 1);
		expect(page._showDiceResult.mock.lastCall[1]).toBe(enabled ? 27 : 22);
		expect(page._showDiceResult.mock.lastCall[5].explanation).toContain("Initial roll: disadvantage (12, 1), kept 1");
	});

	test.each([[12, 2], [2, 12]])("Extra Luck cancels disadvantage on %i, %i without drawing a third die", async (first, second) => {
		const gambles = gambler(9, "gamblerExtraLuck");
		const before = state.getExtraLuckUses().remaining;
		dice(first, second);
		await page._rollSavingThrow("con");
		expect(page._showDiceResult.mock.lastCall[1]).toBe(first + 2);
		expect(page._showDiceResult.mock.lastCall[5].explanation).toContain(`Initial roll: disadvantage (${first}, ${second}), kept 2`);
		expect(page._showDiceResult.mock.lastCall[4]).toContain("Extra Luck: disadvantage cancelled");
		expect(page.pAnimateD20.mock.lastCall[0]).toMatchObject({mode: "normal", roll: first, roll2: null});
		expect(gambles.mock.calls.map(([max]) => max)).toEqual([100]);
		expect(state.getExtraLuckUses().remaining).toBe(before - 1);
	});

	test("Extra Luck on a normal roll reports both actual faces", async () => {
		gambler(9, "gamblerExtraLuck");
		state.setExhaustion(0);
		state.addNamedModifier({type: "save:con", name: "Steady", setMinimum: 10});
		dice(2);
		await page._rollSavingThrow("con");
		expect(page.pAnimateD20.mock.lastCall[0]).toMatchObject({mode: "advantage", roll1: 2, roll2: 18, roll: 18});
		const [, total, breakdown, , note, {explanation}] = page._showDiceResult.mock.lastCall;
		expect(total).toBe(20);
		expect(explanation).toContain("Initial roll: normal (2), kept 2");
		expect(note).toContain("Min 10 applied (rolled 2)");
		expect(breakdown).toContain("2d20kh (2, 18) → 18 + 2");
	});

	test("an already cancelled pair cannot buy advantage again", async () => {
		const gambles = gambler(9, "gamblerExtraLuck");
		dice(2);
		await page._rollSavingThrow("con", {shiftKey: true});
		expect(page._showDiceResult.mock.lastCall[1]).toBe(4);
		expect(gambles).not.toHaveBeenCalled();
	});
});

describe("Force Ballista", () => {
	test.each([
		["2014", 2, 1, 19],
		["2014", 3, 1, 9],
		["2014", 3, 2, 9],
		["2024", 2, 2, 15],
		["thelemar", 2, 1, 17],
	])("%s level %i, %i cannon(s): each rolls the owner's spell attack, with one shared Bonus Action", async (rules, level, count, total) => {
		state._data.classes = [];
		state.setClassSummonTemplateCatalog(JSON.parse(readFileSync("data/objects.json", "utf8")).object);
		state.addClass({name: "Artificer", source: "EFA", level: 15, subclass: {name: "Artillerist", shortName: "Artillerist", source: "EFA"}});
		state.addItem({id: "cannon-tool", name: "Smith's Tools", source: "PHB", type: "AT", _isCustom: true}, 1, true);
		state.addToolProficiency("Smith's Tools");
		const request = {form: "forceBallista", size: "S", placement: "deployed", mobility: "wheels", distanceFromOwnerFt: 5, createdWith: "freeUse"};
		const created = await state.pCreateEfaEldritchCannons({requests: Array.from({length: count}, () => ({...request}))});
		expect(created.ok).toBe(true);
		state.startCombat();
		state.setExhaustionRules(rules);
		state.setExhaustion(level);
		const lower = rules === "2014" && level === 3;
		dice(...Array.from({length: count}, () => lower ? [12, 2] : [12]).flat());
		const modal = e_();
		const form = modal.querySelector(".charsheet__efa-cannon-activate-form");
		form.elements = {namedItem: name => name.endsWith("target-distance") ? {value: "15"} : null};
		jest.spyOn(CharacterSheetModal, "pGetShow").mockResolvedValue({eleModalInner: modal, doClose: jest.fn()});
		page.rollDice = () => 3;
		page.pAnimateDamageDice = jest.fn();
		combat._announceCombat = jest.fn();
		combat._refreshEfaCannonSurfaces = jest.fn();
		if (count === 1) await combat._pShowEfaEldritchCannonActivationModal(created.instanceIds[0]);
		else await combat._pShowEfaEldritchCannonsActivationModal(created.instanceIds);
		await form._handlers.submit({preventDefault () {}});
		expect(state.getActionEconomyState().bonus).toBe(false);
		expect(page._saveCurrentCharacter).toHaveBeenCalledTimes(1);
		const attacks = page.showDiceResult.mock.calls.map(([result]) => result).filter(it => it.title.endsWith("Attack"));
		expect(attacks).toHaveLength(count);
		for (const attack of attacks) expect(attack).toMatchObject({roll: lower ? 2 : 12, total});
		expect(nextInt).toHaveBeenCalledTimes(count * (lower ? 2 : 1));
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
