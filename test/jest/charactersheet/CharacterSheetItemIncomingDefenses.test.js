import {readFileSync} from "node:fs";
import "../../../js/parser.js";
import "../../../js/utils.js";
import "../../../js/utils-config.js";
import "../../../js/render.js";
import "./setup.js";
import "../../../js/charactersheet/charactersheet-state.js";
import "../../../js/charactersheet/charactersheet-inventory.js";

const State = globalThis.CharacterSheetState;
const Inventory = globalThis.CharacterSheetInventory;
const catalog = JSON.parse(readFileSync(new URL("../../../data/items.json", import.meta.url))).item;
const item = (name, source) => JSON.parse(JSON.stringify(catalog.find(row => row.name === name && row.source === source)));
const add = (state, data, {equipped = true, attuned = true} = {}) => {
	state.addItem(data, 1, equipped, attuned);
	return state.getItems().at(-1).id;
};
const incoming = state => state.getEffectiveDefenses().combatEffects;
const syncInventory = state => {
	const inventory = Object.assign(Object.create(Inventory.prototype), {_state: state});
	inventory._updateItemBonuses(state.getItems());
	return inventory;
};

describe("source-authored incoming item defenses", () => {
	it.each(["DMG", "XDMG"])("%s Spellguard applies only to incoming spell attacks, never the wearer's rolls", source => {
		const state = new State();
		state.addClass({name: "Fighter", source: "PHB", level: 5});
		state.addArmorProficiency("shields");
		const id = add(state, item("Spellguard Shield", source));
		const inventory = syncInventory(state);
		expect(incoming(state)).toContainEqual(expect.objectContaining({type: "disadvantage", target: "spellAttacksAgainst", source: "Spellguard Shield"}));
		expect(inventory._getItemDefenses(state.getItems()).combatEffects).toEqual(incoming(state));
		expect(state.aggregateModifiers("attack").disadvantage).toBe(false);
		expect(state.aggregateModifiers("spellAttack").disadvantage).toBe(false);
		expect(state.aggregateModifiers("save:wis").conditionalsAvailable).toContainEqual(expect.objectContaining({advantage: true}));
		state.setItemAttuned(id, false);
		expect(incoming(state)).toHaveLength(0);
		state.setItemAttuned(id, true);
		state.unequip(id);
		expect(incoming(state)).toHaveLength(0);
	});

	it.each(["DMG", "XDMG"])("%s Sentinel's Perception advantage is separate from initiative and affects passive Perception", source => {
		const state = new State();
		const id = add(state, item("Sentinel Shield", source), {attuned: false});
		expect(state.getInitiativeRollMode().advantage).toBe(true);
		expect(state.getAdvantageState("skill:perception").advantage).toBe(true);
		expect(state.getPassiveScore("perception")).toBe(15);
		expect(state.getAdvantageState("skill:investigation").advantage).toBe(false);
		state.unequip(id);
		expect(state.getAdvantageState("skill:perception").advantage).toBe(false);
		expect(state.getPassiveScore("perception")).toBe(10);
		state.equip(id);
		const restored = new State();
		const saved = state.toJson();
		delete saved.inventory[0].item.effects;
		saved.namedModifiers = [];
		restored.loadFromJson(saved);
		expect(restored.getAdvantageState("skill:perception").advantage).toBe(true);
		expect(restored.getPassiveScore("perception")).toBe(15);
	});

	it.each(["DMG", "XDMG"])("%s Cloak suppresses on actual damage, including temporary HP, until the native next-turn boundary", source => {
		let state = new State();
		state.addClass({name: "Fighter", source: "PHB", level: 5});
		state.setHp(20, 20, 5);
		const id = add(state, item("Cloak of Displacement", source));
		syncInventory(state);
		const active = () => expect(incoming(state)).toContainEqual(expect.objectContaining({type: "disadvantage", target: "attacksAgainst"}));
		state.startCombat();
		active();
		state.takeDamage(0);
		active();
		state.addImmunity("fire");
		state.takeDamage(3, {damageType: "fire"});
		active();
		state.takeDamage(3, {damageType: "cold"});
		expect(state.getCurrentHp()).toBe(20);
		expect(incoming(state)).toHaveLength(0);
		state.unequip(id);
		state.equip(id);
		expect(incoming(state)).toHaveLength(0);
		const saved = state.toJson();
		state = new State();
		state.loadFromJson(saved);
		expect(incoming(state)).toHaveLength(0);
		state.advanceRound();
		active();
		state.takeDamage(4);
		expect(incoming(state)).toHaveLength(0);
		state.advanceRound();
		active();
		state.removeItem(id);
		expect(incoming(state)).toHaveLength(0);
	});

	it.each(["DMG", "XDMG"])("%s Cloak evaluates edition-specific incapacitation and immobility live", source => {
		const state = new State();
		const id = add(state, item("Cloak of Displacement", source));
		syncInventory(state);
		expect(incoming(state)).toHaveLength(1);
		state.addCondition({name: "Incapacitated", source: "PHB"});
		expect(incoming(state)).toHaveLength(source === "DMG" ? 0 : 1);
		state.removeCondition({name: "Incapacitated", source: "PHB"});
		state.addCondition({name: "Restrained", source: "PHB"});
		expect(incoming(state)).toHaveLength(0);
		state.startCombat();
		expect(incoming(state)).toHaveLength(0);
		state.removeCondition({name: "Restrained", source: "PHB"});
		expect(incoming(state)).toHaveLength(1);
		state.setSpeed("walk", 0);
		expect(incoming(state)).toHaveLength(0);
		state.setSpeed("walk", 30);
		expect(incoming(state)).toHaveLength(1);
		state.setItemAttuned(id, false);
		expect(incoming(state)).toHaveLength(0);
	});

	it("2014 Restrained suppression is explicit even when another feature preserves movement", () => {
		const state = new State();
		add(state, item("Cloak of Displacement", "DMG"));
		state.addActiveState("custom", {
			name: "Movement protection",
			sourceFeatureId: "test-movement-protection",
			customEffects: [{type: "speedReductionImmunity"}],
		});
		state.addCondition({name: "Restrained", source: "PHB"});
		expect(state.getWalkSpeed()).toBe(30);
		expect(incoming(state)).toHaveLength(0);
	});

	it("allows an explicit external-immobility ruling without losing the independent damage timer", () => {
		const state = new State();
		state.setHp(20, 20, 0);
		const id = add(state, item("Cloak of Displacement", "DMG"));
		const type = "combat:disadvantage:attacksAgainst";
		expect(state.setItemCombatEffectSuppressed(id, type, true)).toBe(true);
		expect(incoming(state)).toHaveLength(0);
		state.takeDamage(1);
		state.setItemCombatEffectSuppressed(id, type, false);
		expect(incoming(state)).toHaveLength(0);
		state.setItemCombatEffectSuppressed(id, type, true);
		state.resetItemCombatEffectsAtTurnStart();
		expect(incoming(state)).toHaveLength(0);
		state.setItemCombatEffectSuppressed(id, type, false);
		expect(incoming(state)).toHaveLength(1);
		expect(state.setItemCombatEffectSuppressed(id, "combat:disadvantage:spellAttacksAgainst", true)).toBe(false);
	});

	it("does not grant these mechanics to names from unrelated sources, and replacement removes them", () => {
		for (const name of ["Cloak of Displacement", "Sentinel Shield", "Spellguard Shield"]) {
			const state = new State();
			add(state, {...item(name, "DMG"), source: "Custom"});
			expect(incoming(state)).toHaveLength(0);
			expect(state.getAdvantageState("skill:perception").advantage).toBe(false);
		}
		const state = new State();
		const id = add(state, item("Cloak of Displacement", "DMG"));
		expect(incoming(state)).toHaveLength(1);
		state.replaceItem(id, {name: "Plain Cloak", source: "Custom"});
		expect(incoming(state)).toHaveLength(0);
	});
});
