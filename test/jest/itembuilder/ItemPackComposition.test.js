import "../charactersheet/setup.js";
import {readFileSync} from "node:fs";
import {ItemBuilderCore} from "../../../js/itembuilder/itembuilder-core.js";
import {resetItemUpgradeCatalog, setItemUpgradeCatalog} from "../../../js/itembuilder/itembuilder-upgrade-rules.js";
import {fitIssue, prerequisiteNote, projectComposition, slotIssue} from "../../../js/itempack/itempack-composition.js";
import {getDataWithoutItemComposition} from "../../../packages/thelemar-content/composition.js";

const {item: [blade], itemMaterial: [material], itemUpgrade: [sight, edge, gem, namesake, lining, prose]} = JSON.parse(readFileSync("packages/thelemar-content/examples/beacon-blade.json", "utf8"));
const [item] = getDataWithoutItemComposition({item: [blade]}).data.item;
const selection = {item, material, upgrades: [sight, edge], gemstone: gem};

afterEach(resetItemUpgradeCatalog);

test("local effects match Item Builder once, not a same-name installed definition or the previous projection", () => {
	const original = structuredClone(selection);
	const catalogs = {materials: [material], upgrades: [namesake, gem, edge, sight]};
	const builder = ItemBuilderCore.projectForPreview(ItemBuilderCore.fromItem(blade), catalogs);
	expect(builder).toMatchObject({dmg1: "1d8", bonusWeaponAttack: 1, bonusWeaponDamage: 2, effects: [{type: "speedBonus", speed: "walk", value: 5}]});
	const expected = [
		{key: "dmg1", before: "1d6", after: builder.dmg1},
		{key: "bonusWeaponAttack", before: 0, after: builder.bonusWeaponAttack},
		{key: "bonusWeaponDamage", before: 0, after: builder.bonusWeaponDamage},
		{key: "walk", after: builder.effects[0].value},
	];
	expect(projectComposition(selection)).toEqual(expected);
	setItemUpgradeCatalog([{...sight, bonusWeaponAttack: 19}]);
	expect(projectComposition(selection)).toEqual(expected);
	expect(projectComposition({...selection, upgrades: [namesake]})).toContainEqual({key: "bonusWeaponAttack", before: 0, after: 4});
	expect(selection).toEqual(original);
});

test("host restrictions, unverified prerequisites and unsupported mechanics stay distinct and inert", () => {
	const conditional = {...sight, prerequisite: [{item: ["a silver weapon"]}]};
	expect(fitIssue(item, "upgrade", conditional)).toBeUndefined();
	expect(prerequisiteNote(conditional)).toContain("a silver weapon");
	expect(fitIssue(item, "upgrade", lining)).toMatch(/armor/);
	expect(fitIssue({type: "G"}, "gemstone", gem)).toMatch(/weapon/);
	expect(fitIssue({type: "S"}, "upgrade", lining)).toBeUndefined();
	expect(fitIssue({type: "LA"}, "material", material)).toBeTruthy();
	expect(fitIssue({_copy: blade}, "material", material)).toMatch(/Unknown/);
	expect(projectComposition({
		item,
		upgrades: [conditional, {...lining, bonusAc: 1}, prose, {...edge, bonusWeaponDamage: "2d6", itemPowers: [null]}],
		gemstone: {...gem, effects: [{...gem.effects[0], conditional: "at sea"}]},
	})).toEqual([]);
	expect(slotIssue(item, material, "focus")).toBeUndefined();
	expect(slotIssue(item, material, "protectiveLayer")).toMatch(/role/);
	for (const slot of [{count: 0}, {count: "1"}, {appliesTo: ["armor"]}]) {
		expect(slotIssue(item, {...material, effects: [{type: "draconicResonanceSlot", ...slot}]})).toMatch(/no active/);
	}
});

test("the file editor offers only local host matches seen by the Item Builder", () => {
	const upgrades = [sight, gem, namesake, lining];
	setItemUpgradeCatalog(upgrades);
	for (const type of ["M", "R", "LA", "HA", "S", "G"]) {
		const draft = {item: {type}};
		expect(ItemBuilderCore.getEligibleUpgrades({draft})).toEqual([]);
		expect(ItemBuilderCore.getEligibleGemstones({draft})).toEqual([]);
		expect(ItemBuilderCore.getEligibleMaterials({draft, materials: [material]})).toEqual(fitIssue(draft.item, "material", material) ? [] : [material]);
		expect(ItemBuilderCore.getEligibleUpgrades({draft, upgrades})).toEqual([sight, namesake, lining].filter(value => !fitIssue(draft.item, "upgrade", value)));
		expect(ItemBuilderCore.getEligibleGemstones({draft, upgrades})).toEqual(fitIssue(draft.item, "gemstone", gem) ? [] : [gem]);
	}
});

test("reference-only materials are excluded without excluding older unrestricted definitions", () => {
	const reference = {name: "Quicksilver", source: "TGTT", appliesTo: [], damage: 2};
	const unrestricted = {name: "Legacy Alloy", source: "Demo", damage: 1};
	for (const type of ["M", "HA", "S", "G"]) {
		const item = {type, dmg1: "1d6"};
		expect(ItemBuilderCore.getEligibleMaterials({draft: {item}, materials: [reference, unrestricted]})).toEqual([unrestricted]);
		expect(fitIssue(item, "material", reference)).toMatch(/Reference only/);
		expect(fitIssue(item, "material", unrestricted)).toBeUndefined();
		expect(projectComposition({item, material: reference})).toEqual([]);
	}
});

test("the file fallback follows the Sheet ladder and applies material before upgrade steps", () => {
	const upgrade = {...edge, damageDieIncrease: 1};
	const host = {type: "M", dmg1: "2d4", dmg2: "3d6", bonusWeaponDamage: "+1"};
	const builder = ItemBuilderCore.projectForPreview({item: host, material, upgrades: [upgrade]}, {materials: [material], upgrades: [upgrade]});
	expect(builder).toMatchObject({dmg1: "2d8", dmg2: "3d10", bonusWeaponDamage: 3});
	expect(projectComposition({item: host, material, upgrades: [upgrade]})).toEqual([
		{key: "dmg1", before: "2d4", after: builder.dmg1},
		{key: "dmg2", before: "3d6", after: builder.dmg2},
		{key: "bonusWeaponDamage", before: "+1", after: builder.bonusWeaponDamage},
	]);
});

test("previews the shield AC contribution rather than replacing its base with Protection", () => {
	const shield = {type: "S|XPHB", ac: 2, bonusAc: 1};
	const alloy = {name: "Alloy", source: "Demo", protection: 21, damage: 1, critical: 2, appliesTo: ["shield"]};
	expect(projectComposition({item: shield, material: alloy})).toEqual([{key: "shieldAc", before: 2, after: 4}]);
	expect(projectComposition({item: shield, material: {...alloy, shieldFlexible: true}})).toEqual([]);
});
