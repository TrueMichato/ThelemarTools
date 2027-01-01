/**
 * Material rules that were prose until they were wired: the Quiverium family's stored energy,
 * Stormquiver's initiative and reaction, per-rest material powers, and Galvorline's
 * proficiency waiver.
 *
 * Every assertion reads a number the sheet reports or a transition the player triggers.
 * A material's prose was never the problem: the sheet already PRINTED "stores the damage it
 * prevents". It simply never stored anything.
 */

import {readFileSync} from "node:fs";
import {dirname, join} from "node:path";
import {fileURLToPath} from "node:url";

import "./setup.js";
import "../../../js/charactersheet/charactersheet-materials.js";
import "../../../js/charactersheet/charactersheet-state.js";

const CharacterSheetState = globalThis.CharacterSheetState;
const __dirname = dirname(fileURLToPath(import.meta.url));
const CATALOG = JSON.parse(readFileSync(join(__dirname, "../../../homebrew/TravelersGuidetoThelemar.json"), "utf8")).itemMaterial;
const getMaterial = name => CATALOG.find(it => it.name === name);

const makeState = () => {
	const state = new CharacterSheetState();
	state.setItemMaterialCatalog(CATALOG);
	return state;
};

const addItem = (state, item, {equipped = true} = {}) => {
	state.addItem({source: "HB", ...item}, 1, equipped, false);
	return state.getItems().at(-1).id;
};

const addShield = (state, materialName, opts) => addItem(state, {
	name: `${materialName} Shield`, type: "S|XPHB", ac: 2, material: {name: materialName, source: "TGTT"},
}, opts);

const addBreastplate = (state, materialName, opts) => addItem(state, {
	name: `${materialName} Breastplate`, type: "MA|XPHB", ac: 14, armor: true, material: {name: materialName, source: "TGTT"},
}, opts);

const powerOf = (state, name) => state.getItemPowers().find(power => power.name === name);

describe("Stormquiver keeps every rule it states", () => {
	it("adds +1 Initiative from a shield, not only from armour or a weapon", () => {
		const state = makeState();
		const before = state.getInitiative();
		addShield(state, "Stormquiver");
		expect(state.getMaterialInitiativeBonuses()).toEqual([{name: "Stormquiver", value: 1}]);
		expect(state.getInitiative()).toBe(before + 1);
	});

	it("grants the move-after-being-hit Reaction as a usable power", () => {
		const state = makeState();
		addShield(state, "Stormquiver");
		const surge = powerOf(state, "Stormquiver Surge");
		expect(surge).toMatchObject({actionType: "reaction", isReferenceOnly: false, isAvailable: true});
		expect(surge.description).toMatch(/10 feet/);
	});

	it("releases its store as the Lightning or Thunder damage the wearer chooses", () => {
		const state = makeState();
		const id = addShield(state, "Stormquiver");
		state.takeDamage(8, {damageType: "thunder"});
		expect(state.getMaterialEnergyStore(id).amount).toBe(3);

		expect(state.releaseMaterialEnergy(id).ok).toBe(false);
		expect(state.releaseMaterialEnergy(id, {damageType: "fire"}).ok).toBe(false);
		expect(state.releaseMaterialEnergy(id, {damageType: "lightning"})).toMatchObject({ok: true, amount: 3, damageType: "lightning"});
		expect(state.getMaterialEnergyStore(id).amount).toBe(0);
	});

	it("pairs its backlash with Stormprism's structured natural-1 trigger", () => {
		const spec = globalThis.CharacterSheetMaterials.getInstabilitySpec(getMaterial("Stormquiver"));
		expect(spec.effect).toMatchObject({type: "selfDamage", damage: "1d6", damageType: "lightning"});
	});
});

describe("Quiverium-family energy storage", () => {
	it("stores only what its reduction actually prevented, up to its cap", () => {
		const state = makeState();
		const id = addBreastplate(state, "Quiverium");
		const hpBefore = state.getCurrentHp();

		state.takeDamage(2, {damageType: "bludgeoning"});
		expect(state.getCurrentHp()).toBe(hpBefore);
		expect(state.getMaterialEnergyStore(id).amount).toBe(2);

		state.takeDamage(10, {damageType: "slashing"});
		expect(state.getMaterialEnergyStore(id).amount).toBe(2);

		for (let i = 0; i < 10; i++) state.takeDamage(9, {damageType: "thunder"});
		expect(state.getMaterialEnergyStore(id).amount).toBe(20);
	});

	it("holds 30 in Quiverline, which also drinks Force", () => {
		const state = makeState();
		const id = addShield(state, "Quiverline");
		for (let i = 0; i < 8; i++) state.takeDamage(10, {damageType: "force"});
		expect(state.getMaterialEnergyStore(id).amount).toBe(30);
	});

	it("releases once per turn in combat, and again next turn", () => {
		const state = makeState();
		const id = addBreastplate(state, "Quiverium");
		state.startCombat();
		state.takeDamage(6, {damageType: "thunder"});
		expect(state.releaseMaterialEnergy(id)).toMatchObject({ok: true, amount: 3, damageType: "thunder"});

		state.takeDamage(6, {damageType: "thunder"});
		expect(state.releaseMaterialEnergy(id).ok).toBe(false);
		state.advanceRound();
		expect(state.releaseMaterialEnergy(id)).toMatchObject({ok: true, amount: 3});
	});

	it("fades ten rounds after its last absorption", () => {
		const state = makeState();
		const id = addBreastplate(state, "Quiverium");
		state.startCombat();
		state.takeDamage(6, {damageType: "thunder"});
		for (let i = 0; i < 9; i++) state.advanceRound();
		expect(state.getMaterialEnergyStore(id).amount).toBe(3);
		state.advanceRound();
		expect(state.getMaterialEnergyStore(id).amount).toBe(0);
	});

	it("fades once a minute of game time passes outside combat", () => {
		const state = makeState();
		const id = addBreastplate(state, "Quiverium");
		state.takeDamage(6, {damageType: "thunder"});
		expect(state.getMaterialEnergyStore(id).amount).toBe(3);
		state.advanceGameTimeMinutes(1, {reason: "test"});
		expect(state.getMaterialEnergyStore(id).amount).toBe(0);
	});

	it("surfaces the live store as a Release power that spends it", () => {
		const state = makeState();
		const id = addShield(state, "Hushmetal");
		expect(powerOf(state, "Hushmetal Stored Energy")).toMatchObject({isAvailable: false, resourceCurrent: 0, resourceMax: 20});

		for (let i = 0; i < 4; i++) state.takeDamage(5, {damageType: "bludgeoning"});
		const power = powerOf(state, "Hushmetal Stored Energy");
		expect(power).toMatchObject({isAvailable: true, resourceCurrent: 12, actionType: "onHit"});

		const result = state.invokeItemPower(id, power.id);
		expect(result.ok).toBe(true);
		expect(result.message).toMatch(/released 12 thunder damage/);
		// Hushmetal's rider only fires on a release of 10 or more.
		expect(result.message).toMatch(/spell of 3rd level or lower/);
		expect(state.getMaterialEnergyStore(id).amount).toBe(0);
	});

	it("does not store a blow another item's reduction already stopped", () => {
		const state = makeState();
		addBreastplate(state, "Adamantine");
		const id = addShield(state, "Quiverium");
		state.takeDamage(2, {damageType: "bludgeoning"});
		expect(state.getMaterialEnergyStore(id).amount).toBe(0);
	});
});

describe("Per-rest material powers", () => {
	it("spends Palladline's once-per-Long-Rest absorption and restores it", () => {
		const state = makeState();
		const id = addShield(state, "Palladline");
		const power = powerOf(state, "Palladline Absorption");
		expect(power).toMatchObject({actionType: "reaction", usesCurrent: 1, usesMax: 1, isAvailable: true});

		expect(state.invokeItemPower(id, power.id).ok).toBe(true);
		expect(powerOf(state, "Palladline Absorption")).toMatchObject({usesCurrent: 0, isAvailable: false});

		state.restoreItemPowerUses("short");
		expect(powerOf(state, "Palladline Absorption").usesCurrent).toBe(0);
		state.restoreItemPowerUses("long");
		expect(powerOf(state, "Palladline Absorption").usesCurrent).toBe(1);
	});
});

describe("Galvorline waives armour proficiency", () => {
	it("lifts the non-proficiency penalty for its own armour tier only", () => {
		const state = makeState();
		state._data.armorProficiencies = [];
		addItem(state, {name: "Galvorline Plate", type: "HA|XPHB", ac: 18, armor: true, material: {name: "Galvorline", source: "TGTT"}});
		expect(state.hasArmorProficiency("heavy")).toBe(true);
		expect(state.hasArmorProficiency("medium")).toBe(false);
	});
});
