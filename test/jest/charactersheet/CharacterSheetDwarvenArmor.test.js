/** @jest-environment jsdom */
import {jest} from "@jest/globals";
import {readFileSync} from "node:fs";
import "./setup.js";

window.matchMedia = () => ({matches: false, addEventListener () {}, removeEventListener () {}});
await import("../../../js/parser.js");
await import("../../../js/utils.js");
await import("../../../js/utils-config.js");
await import("../../../js/render.js");
JqueryUtil.initEnhancements();
globalThis.e_ = ({tag = "div", clazz, txt, outer, ...attributes} = {}) => {
	if (outer) {
		const template = document.createElement("template");
		template.innerHTML = outer;
		return template.content.firstElementChild;
	}
	const element = document.createElement(tag);
	if (clazz) element.className = clazz;
	if (txt != null) element.textContent = txt;
	for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
	return element;
};
globalThis.ee = (parts, ...args) => globalThis.e_({
	outer: parts.reduce((html, part, index) => `${html}${part}${args[index] ?? ""}`, ""),
});
await import("../../../js/charactersheet/charactersheet-class-utils.js");
await import("../../../js/charactersheet/charactersheet-materials.js");
const {CharacterSheetState: State} = await import("../../../js/charactersheet/charactersheet-state.js");
const {CharacterSheetInventory: Inventory} = await import("../../../js/charactersheet/charactersheet-inventory.js");
const {CharacterSheetCombat: Combat} = await import("../../../js/charactersheet/charactersheet-combat.js");
const catalog = JSON.parse(readFileSync(new URL("../../../data/items.json", import.meta.url))).item;
const variants = JSON.parse(readFileSync(new URL("../../../data/magicvariants.json", import.meta.url))).magicvariant;
const bases = JSON.parse(readFileSync(new URL("../../../data/items-base.json", import.meta.url))).baseitem;
const materials = JSON.parse(readFileSync(new URL("../../../homebrew/TravelersGuidetoThelemar.json", import.meta.url))).itemMaterial;
const armor = (source, baseName) => source === "DMG"
	? MiscUtil.copyFast(catalog.find(item => item.name === "Dwarven Plate" && item.source === source))
	: Renderer.item._createSpecificVariants_createSpecificVariant(
		MiscUtil.copyFast(bases.find(item => item.name === baseName && item.source === "XPHB")),
		MiscUtil.copyFast(variants.find(item => item.name === "Dwarven Plate" && item.inherits.source === source)), {});

function setup (source = "DMG", baseName = "Plate Armor") {
	const state = new State();
	state.setItemMaterialCatalog(materials);
	state.addClass({name: "Fighter", source: "PHB", level: 5});
	state.setAbilityBase("dex", 14);
	state.setAbilityBase("str", 16);
	const page = {getState: () => state, saveCharacter: jest.fn().mockResolvedValue(true), renderCharacter: jest.fn()};
	const inventory = new Inventory(page);
	inventory._renderItemList = jest.fn();
	inventory._updateEncumbrance = jest.fn();
	inventory._addItem(armor(source, baseName));
	const id = state.getItems().at(-1).id;
	state.equip(id);
	inventory.syncItemDerivedState();
	page._inventory = inventory;
	const combat = page._combat = new Combat(page, {isHeadless: true});
	const power = () => state.getItemPowers().find(item => item.itemId === id && item.effectType === "forcedMovementReduction");
	return {state, page, inventory, combat, id, power};
}

afterEach(() => {
	jest.restoreAllMocks();
	document.body.replaceChildren();
});

test.each([["DMG", "Plate Armor", 20], ["XDMG", "Plate Armor", 20], ["XDMG", "Half Plate Armor", 19]])(
	"%s %s retains its AC and supplies an operational ground-movement reaction", (source, baseName, ac) => {
		const {state, id, power} = setup(source, baseName);
		expect(state.getAc()).toBe(ac);
		expect(power()).toMatchObject({isAvailable: true, actionType: "reaction", isReferenceOnly: false});
		expect(state.getItemPowers().filter(item => item.itemId === id && item.actionType === "reaction")).toHaveLength(1);
		state.startCombat();
		const position = state.getMovementEconomyState();
		expect(state.invokeItemPower(id, power()?.id, {forcedMovement: {
			distanceFeet: 25, alongGround: true, againstWill: true,
		}})).toMatchObject({ok: true, actionConsumed: true, forcedMovement: {reductionFeet: 10, remainingFeet: 15}});
		expect(state.isActionTypeAvailable("reaction")).toBe(false);
		expect(state.getMovementEconomyState()).toEqual(position);
		expect(power().isAvailable).toBe(false);
		state.resetActionEconomy();
		expect(state.invokeItemPower(id, power().id, {forcedMovement: {
			distanceFeet: 5, alongGround: true, againstWill: true,
		}})).toMatchObject({ok: true, forcedMovement: {reductionFeet: 5, remainingFeet: 0}});
	});

test("ineligible movement, missing declaration and inability to react spend nothing", () => {
	const {state, id, power} = setup();
	state.startCombat();
	for (const forcedMovement of [undefined, {distanceFeet: 20}, {distanceFeet: -1, alongGround: true, againstWill: true},
		{distanceFeet: 0, alongGround: true, againstWill: true}, {distanceFeet: NaN, alongGround: true, againstWill: true},
		{distanceFeet: 20, alongGround: false, againstWill: true}, {distanceFeet: 20, alongGround: true, againstWill: false}]) {
		const before = state.toJson();
		expect(state.invokeItemPower(id, power()?.id, {forcedMovement}).ok).toBe(false);
		expect(state.toJson()).toEqual(before);
	}
	state.addCondition({name: "Incapacitated", source: "PHB"});
	expect(power().isAvailable).toBe(false);
	expect(state.isActionTypeAvailable("reaction")).toBe(true);
	state.removeCondition({name: "Incapacitated", source: "PHB"});
	state.unequip(id);
	expect(power().isAvailable).toBe(false);
});

test("native Combat invocation confirms distance/ground and consumes the reaction once; Cancel does nothing", async () => {
	const {state, inventory, combat, power} = setup("XDMG", "Half Plate Armor");
	state.startCombat();
	jest.spyOn(InputUiUtil, "pGetUserNumber").mockResolvedValue(30);
	jest.spyOn(InputUiUtil, "pGetUserBoolean").mockResolvedValue(false);
	expect(await combat._pInvokeCombatItemPower(power())).toBe(false);
	expect(state.isActionTypeAvailable("reaction")).toBe(true);
	InputUiUtil.pGetUserBoolean.mockResolvedValue(true);
	const result = await inventory._pInvokeItemPower(power().itemId, power().id, {returnResult: true});
	expect(result).toMatchObject({ok: true, actionConsumed: true, forcedMovement: {remainingFeet: 20}});
	expect(state.isActionTypeAvailable("reaction")).toBe(false);
	expect(await combat._pInvokeCombatItemPower(power())).toBe(false);
	state.resetActionEconomy();
	const consume = jest.spyOn(state, "consumeActionType");
	expect(await combat._pInvokeCombatItemPower(power())).toBe(true);
	expect(consume).toHaveBeenCalledTimes(1);
	expect(state.isActionTypeAvailable("reaction")).toBe(false);
});

test("cancelling the distance or losing equipment during a native prompt commits nothing", async () => {
	const {state, inventory, id, power} = setup();
	state.startCombat();
	jest.spyOn(InputUiUtil, "pGetUserNumber").mockResolvedValue(null);
	const confirmation = jest.spyOn(InputUiUtil, "pGetUserBoolean");
	const before = state.toJson();
	expect(await inventory._pInvokeItemPower(id, power().id)).toBe(false);
	expect(confirmation).not.toHaveBeenCalled();
	expect(state.toJson()).toEqual(before);
	InputUiUtil.pGetUserNumber.mockImplementation(async () => {
		state.unequip(id);
		return 20;
	});
	expect(await inventory._pInvokeItemPower(id, power().id)).toBe(false);
	expect(confirmation).not.toHaveBeenCalled();
	expect(state.isActionTypeAvailable("reaction")).toBe(true);
});

test("the reaction survives legacy load, renaming, upgrades and material swaps without acquiring passive immunity", () => {
	const {state, inventory, id, power} = setup("XDMG", "Half Plate Armor");
	const powerId = power()?.id;
	const legacy = state.toJson();
	legacy.inventory[0].item.itemPowers = [];
	const legacyRestored = new State();
	legacyRestored.loadFromJson(legacy);
	expect(legacyRestored.getItemPower(id, powerId)).toMatchObject({isReferenceOnly: false, isAvailable: true});
	const before = state.getItemRaw(id);
	const baseline = inventory._seedOptionsFromItem(before);
	inventory._saveCustomItem("My Dwarven Half Plate", baseline.quantity, baseline.weight, baseline.options, id, {baseline});
	state.applyItemUpgrade(id, {name: "Kept upgrade", source: "TCAH"});
	state.setItemMaterial(id, {name: "Steel", source: "TGTT"});
	const saved = state.toJson();
	const restored = new State();
	restored.setItemMaterialCatalog(materials);
	restored.loadFromJson(saved);
	expect(restored.getItemPower(id, powerId)).toMatchObject({isReferenceOnly: false, isAvailable: true});
	expect(restored.getItemRaw(id)).toMatchObject({entries: before.entries,
		bonusAc: 2,
		appliedUpgrades: [{name: "Kept upgrade"}],
		material: {name: "Steel", source: "TGTT"}});
	expect(restored.getActiveStateEffects().some(effect => effect.type === "forcedMovementImmunity")).toBe(false);
});

test("unrelated-source lookalikes do not receive the Dwarven reaction", () => {
	const state = new State();
	state.addItem({...armor("DMG"), source: "Custom"}, 1, true);
	expect(state.getItemPowers().some(power => power.effectType === "forcedMovementReduction")).toBe(false);
});

test("real material changes preserve the raw +2 armor and reaction across upgrades and removal", () => {
	const {state, id, power} = setup("XDMG", "Half Plate Armor");
	const before = state.getItemRaw(id);
	state.applyItemUpgrade(id, {name: "Kept upgrade", source: "TCAH"});
	for (const name of ["Steel", "Mithril"]) {
		expect(state.setItemMaterial(id, {name, source: "TGTT"})).toBe(true);
		expect(state.getItemRaw(id)).toMatchObject({ac: 15, bonusAc: 2, rarity: before.rarity, entries: before.entries});
		expect(power()).toMatchObject({isReferenceOnly: false, isAvailable: true});
	}
	expect(state.getAc()).toBe(22);
	expect(state.clearItemMaterial(id)).toBe(true);
	expect(state.removeItemUpgrade(id, "Kept upgrade", "TCAH")).toBe(true);
	expect(state.getAc()).toBe(19);
	expect(state.getItemRaw(id).entries).toEqual(before.entries);
});

test.each(["DMG", "Custom"])("Item Info shows owned magic armor rules and stats, not the %s catalog fallback", async source => {
	const {state, inventory, id} = setup();
	inventory.setItems([armor("DMG")]);
	state.replaceItem(id, {...state.getItemRaw(id),
		source,
		weight: 7,
		ac: 19,
		entries: ["My retained armor rules."],
		appliedUpgrades: [{name: "Kept upgrade", source: "TCAH"}]});
	const inner = document.createElement("div");
	jest.spyOn(CharacterSheetModal, "pGetShow").mockResolvedValue({eleModalInner: inner, doClose: jest.fn()});
	await inventory._showItemInfo(id);
	expect(inner.textContent).toContain("My retained armor rules.");
	expect(inner.textContent).toContain("Weight: 7 lb.");
	expect(inner.textContent).toContain("AC: 21");
	expect(inner.textContent).toContain("Kept upgrade");
});

test("normalized Item Info keeps its type label and honors an explicit attunement waiver", () => {
	const {inventory} = setup();
	const html = inventory._renderItemDetails({name: "Waived Ring",
		type: "ring",
		rarity: "uncommon",
		requiresAttunement: false,
		reqAttune: true,
		entries: ["Retained rules."]});
	expect(html).toContain("Ring, Uncommon");
	expect(html).toContain("Retained rules.");
	expect(html).not.toContain("Requires Attunement");
});
