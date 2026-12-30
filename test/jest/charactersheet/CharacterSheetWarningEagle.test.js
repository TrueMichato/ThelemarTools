import {jest} from "@jest/globals";
import {readFileSync} from "node:fs";
import "../../../js/parser.js";
import "../../../js/utils.js";
import "../../../js/utils-config.js";
import "../../../js/render.js";
import "./setup.js";
import "../../../js/charactersheet/charactersheet-state.js";
import {CharacterSheetItemUtils} from "../../../js/charactersheet/charactersheet-item-utils.js";

const State = globalThis.CharacterSheetState;
const items = JSON.parse(readFileSync(new URL("../../../data/items.json", import.meta.url))).item;
const variants = JSON.parse(readFileSync(new URL("../../../data/magicvariants.json", import.meta.url))).magicvariant;
const bases = JSON.parse(readFileSync(new URL("../../../data/items-base.json", import.meta.url))).baseitem;
const copy = value => JSON.parse(JSON.stringify(value));
const eyes = source => copy(items.find(item => item.name === "Eyes of the Eagle" && item.source === source));
const warning = source => Renderer.item._createSpecificVariants_createSpecificVariant(
	copy(bases.find(item => item.name === "Longsword" && item.source === "XPHB")),
	copy(variants.find(item => item.name === "Weapon of Warning" && item.inherits.source === source)),
	{},
);
const add = (state, item, {equipped = false, attuned = false} = {}) => {
	state.addItem(item, 1, equipped, attuned);
	return state.getItems().at(-1).id;
};

let Page;
const previous = {window: globalThis.window, document: globalThis.document, e_: globalThis.e_};
beforeAll(async () => {
	globalThis.e_ = opts => {
		const element = previous.e_(opts);
		element.querySelector = () => previous.e_();
		return element;
	};
	globalThis.window = {addEventListener () {}};
	globalThis.document = {
		getElementById: () => null,
		querySelector: () => null,
		querySelectorAll: () => [],
	};
	({CharacterSheetPage: Page} = await import("../../../js/charactersheet/charactersheet.js"));
});
afterAll(() => Object.assign(globalThis, previous));
afterEach(() => jest.restoreAllMocks());

function harness (state, accept = false) {
	const nextInt = jest.fn()
		.mockReturnValueOnce(4)
		.mockReturnValueOnce(17);
	state.setD20RollSource({nextInt});
	const page = Object.assign(Object.create(Page.prototype), {
		_state: state,
		pAnimateD20: jest.fn(),
		_showDiceResult: jest.fn(),
		showDiceResult: jest.fn(),
		saveCharacter: jest.fn(),
		_rollHistory: {addRoll: jest.fn()},
		_pPickConditionalModifiers: jest.fn(async ({conditionalsAvailable}) => ({
			applied: accept ? conditionalsAvailable : [],
			appliedConditionalIds: new Set(accept ? conditionalsAvailable.map(row => row.id) : []),
		})),
	});
	return {page, nextInt};
}

describe("source-authored Warning variants", () => {
	it("2014: an attuned carried weapon changes the actual initiative roll, not Dex checks", async () => {
		const state = new State();
		const id = add(state, warning("DMG"), {attuned: true});
		expect(state.getInitiativeRollMode().advantage).toBe(true);
		expect(state.aggregateModifiers("check:dex").advantage).toBe(false);
		const {page, nextInt} = harness(state);
		await page._rollInitiative();
		expect(nextInt).toHaveBeenCalledTimes(2);
		expect(page.pAnimateD20).toHaveBeenCalledWith(expect.objectContaining({mode: "advantage", roll: 17}));
		state.setItemEquipped(id, true);
		state.setItemEquipped(id, false);
		expect(state.getInitiativeRollMode().advantage).toBe(true);
		state.setItemAttuned(id, false);
		expect(state.getInitiativeRollMode().advantage).toBe(false);
		state.setItemAttuned(id, true);
		state.removeItem(id);
		expect(state.getInitiativeRollMode().advantage).toBe(false);
	});

	it("2014: native condition admission respects the incapacitation exception", () => {
		const state = new State();
		const id = add(state, warning("DMG"), {attuned: true});
		expect(state.getConditionImmunities()).toContain("surprised");
		expect(state.isImmuneToCondition("Surprised")).toBe(true);
		state.addCondition({name: "Surprised", source: "PHB"});
		expect(state.hasCondition("Surprised")).toBe(false);
		state.addCondition({name: "Stunned", source: "PHB"});
		expect(state.isImmuneToCondition("Surprised")).toBe(false);
		expect(state.getConditionImmunities()).not.toContain("surprised");
		state.addCondition({name: "Surprised", source: "PHB"});
		expect(state.hasCondition("Surprised")).toBe(true);
		state.removeCondition({name: "Surprised", source: "PHB"});
		state.removeCondition({name: "Stunned", source: "PHB"});
		expect(state.isImmuneToCondition("Surprised")).toBe(true);
		state.setItemAttuned(id, false);
		expect(state.isImmuneToCondition("Surprised")).toBe(false);
	});

	it.each([false, true])("2024: reach is a per-roll choice (%s), never 2014 surprise immunity", async accept => {
		const state = new State();
		const id = add(state, warning("XDMG"), {attuned: true});
		const probe = state.aggregateModifiers("initiative");
		expect(probe.advantage).toBe(false);
		expect(probe.conditionalsAvailable).toEqual([
			expect.objectContaining({conditional: expect.stringMatching(/within your reach/i), advantage: true}),
		]);
		expect(state.isImmuneToCondition("Surprised")).toBe(false);
		const {page, nextInt} = harness(state, accept);
		await page._rollInitiative();
		expect(nextInt).toHaveBeenCalledTimes(accept ? 2 : 1);
		expect(page.pAnimateD20).toHaveBeenCalledWith(expect.objectContaining({
			mode: accept ? "advantage" : "normal", roll: accept ? 17 : 4,
		}));
		state.setItemAttuned(id, false);
		expect(state.aggregateModifiers("initiative").conditionalsAvailable).toHaveLength(0);
	});

	it("the saved generic 2024 item works when attuned without pretending it is an attack", () => {
		const state = new State();
		const variant = variants.find(item => item.name === "Weapon of Warning" && item.inherits.source === "XDMG");
		const generic = CharacterSheetItemUtils.getNormalizedCatalogItem({
			item: {name: variant.name, ...copy(variant.inherits)}, state,
		});
		const id = add(state, generic);
		expect(state.aggregateModifiers("initiative").conditionalsAvailable).toHaveLength(0);
		state.setItemAttuned(id, true);
		expect(state.aggregateModifiers("initiative").conditionalsAvailable).toHaveLength(1);
		expect(state.getEquippedWeapons().some(item => item.id === id)).toBe(false);
	});

	it("old inventory rows acquire effects once across repeated reloads", () => {
		let state = new State();
		const id = add(state, warning("DMG"), {attuned: true});
		let saved = state.toJson();
		delete saved.inventory[0].item.effects;
		saved.namedModifiers = [];
		for (let i = 0; i < 2; ++i) {
			state = new State();
			state.loadFromJson(saved);
			expect(state.getInitiativeRollMode().advantage).toBe(true);
			expect(state.getModifiersForType("initiative").filter(mod => mod.sourceFeatureId === `item:${id}`)).toHaveLength(1);
			expect(state.isImmuneToCondition("Surprised")).toBe(true);
			saved = state.toJson();
		}
	});

	it("does not grant Warning mechanics to other sources or similarly named non-weapons", () => {
		for (const item of [
			{...warning("DMG"), source: "Custom"},
			{name: "Amulet of Warning", source: "DMG", type: "W"},
		]) {
			const state = new State();
			add(state, item, {equipped: true, attuned: true});
			expect(state.getInitiativeRollMode().advantage).toBe(false);
			expect(state.isImmuneToCondition("Surprised")).toBe(false);
		}
	});

	it("carried activation never leaks a separate equipped-only effect, including aliases and replacement", () => {
		const state = new State();
		const id = add(state, {...warning("DMG"), effects: [{type: "save:wis", value: 2}]}, {attuned: true});
		expect(state.getInitiativeRollMode().advantage).toBe(true);
		expect(state.getSaveMod("wis")).toBe(0);
		state.equip(id);
		expect(state.getSaveMod("wis")).toBe(2);
		state.unequip(id);
		expect(state.getSaveMod("wis")).toBe(0);
		expect(state.getInitiativeRollMode().advantage).toBe(true);
		state.replaceItem(id, {name: "Plain Sword", source: "PHB", type: "M"});
		expect(state.getInitiativeRollMode().advantage).toBe(false);
		expect(state.isImmuneToCondition("Surprised")).toBe(false);
	});

	it("opposing initiative disadvantage still cancels carried Warning advantage", async () => {
		const state = new State();
		const id = add(state, warning("DMG"), {attuned: true});
		state.addNamedModifier({name: "Slowed reactions", type: "initiative", disadvantage: true, value: 0});
		const {page, nextInt} = harness(state);
		await page._rollInitiative();
		expect(nextInt).toHaveBeenCalledTimes(1);
		expect(page.pAnimateD20).toHaveBeenCalledWith(expect.objectContaining({mode: "normal"}));
		state.setItemQuantity(id, 0);
		expect(state.getInitiativeRollMode()).toEqual({advantage: false, disadvantage: true});
	});
});

describe("Eyes of the Eagle uses the native conditional skill consumer", () => {
	it.each(["DMG", "XDMG"])("%s: sight only, no standing or passive inflation", async source => {
		const state = new State();
		const id = add(state, eyes(source), {equipped: true, attuned: source === "DMG"});
		expect(state.aggregateModifiers("skill:perception").advantage).toBe(false);
		expect(state.aggregateModifiers("skill:perception").conditionalsAvailable).toEqual([
			expect.objectContaining({conditional: "when relying on sight", advantage: true}),
		]);
		expect(state.aggregateModifiers("skill:investigation").conditionalsAvailable).toHaveLength(0);
		expect(state.getPassiveScore("perception")).toBe(10);
		for (const accept of [false, true]) {
			const {page, nextInt} = harness(state, accept);
			await page._rollSkillCheck("perception");
			expect(nextInt).toHaveBeenCalledTimes(accept ? 2 : 1);
			expect(page.pAnimateD20).toHaveBeenCalledWith(expect.objectContaining({mode: accept ? "advantage" : "normal"}));
		}
		state.setItemEquipped(id, false);
		expect(state.aggregateModifiers("skill:perception").conditionalsAvailable).toHaveLength(0);
		state.setItemEquipped(id, true);
		state.setItemAttuned(id, false);
		expect(state.aggregateModifiers("skill:perception").conditionalsAvailable).toHaveLength(source === "DMG" ? 0 : 1);
	});

	it("old saves retain the sight qualifier and source/attunement gates", () => {
		for (const source of ["DMG", "XDMG", "Custom"]) {
			let state = new State();
			const item = {...eyes("XDMG"), source};
			if (source === "DMG") item.reqAttune = true;
			const id = add(state, item, {equipped: true});
			let saved = state.toJson();
			delete saved.inventory[0].item.effects;
			for (let i = 0; i < 2; ++i) {
				state = new State();
				state.loadFromJson(saved);
				expect(state.aggregateModifiers("skill:perception").conditionalsAvailable).toHaveLength(source === "XDMG" ? 1 : 0);
				expect(state.getPassiveScore("perception")).toBe(10);
				state.setItemAttuned(id, true);
				expect(state.aggregateModifiers("skill:perception").conditionalsAvailable).toHaveLength(source === "Custom" ? 0 : 1);
				saved = state.toJson();
				saved.inventory[0].attuned = false;
			}
		}
	});
});

describe("legacy passive effects use the same normalization as newly added items", () => {
	it.each([
		["Sentinel Shield", "XDMG"],
		["Helm of Awareness", "EFA"],
	])("%s repairs a missing derived initiative effect without replacing authored effects", (name, source) => {
		const item = copy(items.find(row => row.name === name && row.source === source));
		let state = new State();
		add(state, item, {equipped: true});
		let saved = state.toJson();
		const id = saved.inventory[0].id;
		saved.inventory[0].item.effects = [{type: "save:wis", value: 2, name: "Authored adjustment"}];
		saved.namedModifiers = [];
		for (let i = 0; i < 2; ++i) {
			state = new State();
			state.loadFromJson(saved);
			expect(state.getInitiativeRollMode().advantage).toBe(true);
			expect(state.getSaveMod("wis")).toBe(2);
			expect(state.getItemRaw(id).effects).toContainEqual({type: "save:wis", value: 2, name: "Authored adjustment"});
			expect(state.getModifiersForType("initiative").filter(mod => mod.sourceFeatureId === `item:${id}`)).toHaveLength(1);
			saved = state.toJson();
		}
		state.setItemEquipped(id, false);
		expect(state.getInitiativeRollMode().advantage).toBe(false);
		expect(state.getSaveMod("wis")).toBe(0);
	});
});
