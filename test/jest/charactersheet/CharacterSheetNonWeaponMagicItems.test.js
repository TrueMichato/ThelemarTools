import {readFileSync} from "node:fs";
import {jest} from "@jest/globals";
import "../../../js/parser.js";
import "../../../js/utils.js";
import "../../../js/utils-config.js";
import "../../../js/render.js";
import "./setup.js";
import "../../../js/charactersheet/charactersheet-state.js";
import "../../../js/charactersheet/charactersheet-inventory.js";

const State = globalThis.CharacterSheetState;
const Inventory = globalThis.CharacterSheetInventory;
const catalog = path => JSON.parse(readFileSync(new URL(path, import.meta.url))).item;
const official = catalog("../../../data/items.json");
const moor = catalog("../../../homebrew/Moorchlyne Ioun Stones.json");
const item = (name, source) => JSON.parse(JSON.stringify([...official, ...moor].find(row => row.name === name && row.source === source)));
const add = (state, data, equipped = true, attuned = false) => {
	state.addItem(data, 1, equipped, attuned);
	return state.getItems().at(-1).id;
};
const reload = state => {
	const restored = new State();
	restored.loadFromJson(state.toJson());
	return restored;
};
const power = (state, id, predicate = () => true) => state.getItemPowers().find(it => it.itemId === id && predicate(it));

describe("non-weapon magic item audit", () => {
	it("registers only the Blue Cube's mental saving throw bonuses and offers madness advantage as opt-in", () => {
		const state = new State();
		const id = add(state, item("Ioun Stone #035, Blue Cube", "MECIounStones"), true, true);
		const inventory = Object.assign(Object.create(Inventory.prototype), {_state: state});
		inventory._updateItemBonuses(state.getItems());
		for (const ability of ["int", "wis", "cha"]) {
			expect(state.getSaveMod(ability)).toBe(1);
			expect(state.aggregateModifiers(`save:${ability}`).bonus).toBe(0);
		}
		expect(state.getSaveMod("con")).toBe(0);
		const save = state.aggregateModifiers("save:wis");
		expect(save.advantage).toBe(false);
		const option = save.conditionalsAvailable.find(it => /madness/i.test(it.conditional || it.name));
		expect(option).toBeDefined();
		expect(state.aggregateModifiers("save:wis", {appliedConditionalIds: new Set([option.id])}).advantage).toBe(true);
		state.unequip(id);
		expect(state.getSaveMod("wis")).toBe(0);
	});

	it("offers the belt's two specific conditions without granting standing advantage", () => {
		const state = new State();
		const id = add(state, {
			name: "Synthetic Courage Belt",
			source: "Test",
			wondrous: true,
			entries: ["While wearing this belt, you have {@variantrule Advantage|XPHB} on saving throws against the {@condition Charmed|XPHB} and {@condition Frightened|XPHB} conditions."],
		});
		const save = state.aggregateModifiers("save:wis");
		expect(save.advantage).toBe(false);
		expect(save.conditionalsAvailable.map(it => it.conditional || it.name).join(" ")).toMatch(/charmed.*frightened/i);
		state.unequip(id);
		expect(state.aggregateModifiers("save:wis").conditionalsAvailable).toHaveLength(0);
	});

	it("preserves an expended Cape use across reload and a long rest, restoring it at dawn", () => {
		let state = new State();
		const id = add(state, item("Cape of the Mountebank", "XDMG"));
		const cast = power(state, id, it => it.kind === "spell");
		expect(cast).toMatchObject({spellName: "Dimension Door", spellSource: "XPHB", usesMax: 1});
		expect(state.invokeItemPower(id, cast.id).ok).toBe(true);
		state = reload(state);
		state.restoreItemPowerUses("long");
		expect(power(state, id, it => it.id === cast.id).isAvailable).toBe(false);
		state.restoreItemPowerUses("dawn");
		expect(power(state, id, it => it.id === cast.id).isAvailable).toBe(true);
	});

	it("applies the sphere's capped Charisma increase for the actual rolled duration", () => {
		let state = new State();
		state.setAbilityBase("cha", 21);
		const id = add(state, item("Ioun Stone #518, Small Pink and Green Sphere", "MECIounStones"), true, true);
		const activate = power(state, id, it => !it.isReferenceOnly);
		expect(state.getAbilityScore("cha")).toBe(21);
		const random = jest.spyOn(Math, "random").mockReturnValue(0);
		try {
			expect(state.invokeItemPower(id, activate.id).ok).toBe(true);
		} finally {
			random.mockRestore();
		}
		expect(state.getAbilityScore("cha")).toBe(22);
		state = reload(state);
		expect(power(state, id, it => it.id === activate.id)).toMatchObject({chargesCurrent: 0, minutesRemaining: 20, isActive: true});
		state._rechargeItemsOnRest("long");
		expect(power(state, id, it => it.id === activate.id).chargesCurrent).toBe(0);
		state.advanceGameTimeMinutes(19);
		expect(state.getAbilityScore("cha")).toBe(22);
		state.advanceGameTimeMinutes(1);
		expect(state.getAbilityScore("cha")).toBe(21);
		state.onDawn();
		expect(power(state, id, it => it.id === activate.id).chargesCurrent).toBe(1);
	});

	it("gates mental protections on actual attunement without cancelling an explicit custom waiver", () => {
		const state = new State();
		const ring = item("Ring of Mind Shielding", "XDMG");
		const officialId = add(state, ring);
		expect(state.hasMentalProtection("thoughtReadingImmune")).toBe(false);
		expect(state.getSoulTrappingItems()).toHaveLength(0);
		state.setItemAttuned(officialId, true);
		expect(state.hasMentalProtection("creatureTypeDetectionImmune")).toBe(true);
		state.unequip(officialId);
		add(state, {...ring, name: "Special Ring of Mind Shielding", source: "Custom", requiresAttunement: false, _isCustom: true});
		expect(reload(state).hasMentalProtection("thoughtReadingImmune")).toBe(true);
	});

	it("requires a valid Pendant trigger, uses the Reaction, and expires only at the end of the next turn", () => {
		let state = new State();
		const id = add(state, {
			name: "Pendant of Prismatic Protection", source: "MonstersOfDrakkenheim", wondrous: true, charges: 3,
		});
		const activate = power(state, id, it => !it.isReferenceOnly);
		expect(activate).toMatchObject({actionType: "reaction", chargesCurrent: 3});
		state.startCombat();
		expect(state.invokeItemPower(id, activate.id, {damageType: "radiant"}).ok).toBe(false);
		expect(power(state, id, it => it.id === activate.id).chargesCurrent).toBe(3);
		expect(state.invokeItemPower(id, activate.id, {damageType: "fire"}).ok).toBe(true);
		expect(power(state, id, it => it.id === activate.id).chargesCurrent).toBe(2);
		expect(state.hasResistance("fire")).toBe(true);
		expect(state.hasResistance("cold")).toBe(false);
		expect(state.invokeItemPower(id, activate.id, {damageType: "cold"}).ok).toBe(false);
		state = reload(state);
		state.advanceRound();
		expect(state.hasResistance("fire")).toBe(true);
		state.advanceRound();
		expect(state.hasResistance("fire")).toBe(false);
		state._rechargeItemsOnRest("short");
		expect(power(state, id, it => it.id === activate.id).chargesCurrent).toBe(2);
		state._rechargeItemsOnRest("long");
		expect(power(state, id, it => it.id === activate.id).chargesCurrent).toBe(3);
	});

	it("gives the potion's resistance only after consumption and expires it on the game clock", async () => {
		let state = new State();
		const id = add(state, item("Potion of Radiant Resistance", "XDMG"));
		const inventory = Object.assign(Object.create(Inventory.prototype), {
			_state: state,
			_page: {},
			_pWithItemChoice: (_id, fn) => fn(() => true),
			_renderItemList: jest.fn(),
			_updateEncumbrance: jest.fn(),
			_pSaveItemResult: jest.fn(),
		});
		inventory._updateItemBonuses(state.getItems());
		expect(state.hasResistance("radiant")).toBe(false);
		const confirm = jest.spyOn(globalThis.InputUiUtil, "pGetUserBoolean").mockResolvedValueOnce(false).mockResolvedValueOnce(true);
		try {
			expect(await inventory._useConsumable(id)).toBe(false);
			expect(state.getItemRaw(id)).toBeTruthy();
			expect(state.hasResistance("radiant")).toBe(false);
			expect(await inventory._useConsumable(id)).toBe(true);
		} finally {
			confirm.mockRestore();
		}
		expect(state.getItemRaw(id)).toBeFalsy();
		expect(state.hasResistance("radiant")).toBe(true);
		state = reload(state);
		state.advanceGameTimeMinutes(59);
		expect(state.hasResistance("radiant")).toBe(true);
		state.advanceGameTimeMinutes(1);
		expect(state.hasResistance("radiant")).toBe(false);
	});
});
