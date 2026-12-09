import {jest} from "@jest/globals";

import "../../../js/parser.js";
import "../../../js/utils.js";
import "../../../js/utils-config.js";
import "../../../js/render.js";
import "../../../js/render-dice.js";
import "./setup.js";
import "../../../js/charactersheet/charactersheet-class-utils.js";
import "../../../js/charactersheet/charactersheet-state.js";
import "../../../js/charactersheet/charactersheet-combat.js";
import "../../../js/charactersheet/charactersheet-spells.js";
import {CharacterSheetItemUtils} from "../../../js/charactersheet/charactersheet-item-utils.js";
import {patchLoadJson, unpatchLoadJson} from "../../../node/util.js";

const CharacterSheetState = globalThis.CharacterSheetState;
const CharacterSheetCombat = globalThis.CharacterSheetCombat;
const CharacterSheetSpells = globalThis.CharacterSheetSpells;

let itemCatalog;
let spellCatalog;
let originalDocument;
let attackList;

beforeAll(async () => {
	patchLoadJson();
	try {
		({item: itemCatalog} = await Renderer.item.pGetSiteUnresolvedRefItems());
		({spell: spellCatalog} = await DataUtil.loadJSON("data/spells/spells-tce.json"));
	} finally {
		unpatchLoadJson();
	}
});

beforeEach(() => {
	originalDocument = globalThis.document;
	attackList = e_({});
	globalThis.document = {
		getElementById: id => id === "charsheet-attacks-list" ? attackList : null,
		querySelector: () => null,
		querySelectorAll: () => [],
	};
	jest.spyOn(JqueryUtil, "doToast").mockImplementation(() => {});
	jest.spyOn(InputUiUtil, "pGetUserEnum").mockResolvedValue(0);
});

afterEach(() => {
	globalThis.document = originalDocument;
	jest.restoreAllMocks();
});

function makeHarness (spellName = "Booming Blade") {
	const state = new CharacterSheetState();
	state.setItemCatalog(itemCatalog);
	state.setSpellData(spellCatalog);
	state.addClass({name: "Wizard", source: "PHB", level: 5});
	state.setAbilityBase("str", 16);
	state.setAbilityBase("int", 16);
	state.addWeaponProficiency("martial");
	state.addWeaponProficiency("simple");
	if (spellName) state.addSpell(spellCatalog.find(it => it.name === spellName));

	const page = {
		getState: () => state,
		rollD20: () => ({roll: 10, mode: "normal"}),
		rollDice: jest.fn((_count, sides) => sides),
		getModeLabel: () => "",
		formatD20Breakdown: () => "",
		getModifierString: value => `${value >= 0 ? "+" : ""}${value}`,
		pAnimateD20: () => {},
		pAnimateDamageDice: () => {},
		showDiceResult: jest.fn(),
		saveCharacter: jest.fn(),
		pConfirmSpellSupplies: jest.fn(async () => true),
	};
	const combat = Object.create(CharacterSheetCombat.prototype);
	combat._state = state;
	combat._page = page;
	combat._cachedAttacks = [];
	combat._pendingSpellRider = null;
	combat._battleTacticToggles = {};
	combat._flankingEnabled = false;
	const spells = new CharacterSheetSpells(page, {isHeadless: true});
	spells.setSpells(spellCatalog);
	page._combat = combat;
	page._spells = spells;
	return {state, combat, spells, page};
}

function equipCatalogWeapon (harness, name, source) {
	const {state} = harness;
	const item = itemCatalog.find(it => it.name === name && it.source === source);
	expect(item).toBeDefined();
	state.addItem(CharacterSheetItemUtils.getNormalizedCatalogItem({item, state}));
	const added = state.getItems().at(-1);
	state.setItemEquipped(added.id, true);
	if (added.requiresAttunement) state.setItemAttuned(added.id, true);
	return added.id;
}

function getRenderedAttack (harness, itemId) {
	harness.combat.renderAttacks();
	const attack = harness.combat._cachedAttacks.find(it => it.sourceItem?.id === itemId);
	expect(attack).toBeDefined();
	const row = attackList.children.find(it => it.outerHTML.includes(`data-attack-id="${attack.id}"`));
	expect(row).toBeDefined();
	return {attack, html: row.outerHTML};
}

describe("catalog melee weapons with optional thrown ranges", () => {
	it.each([
		["PHB", "DMG"],
		["XPHB", "XDMG"],
	])("renders both %s Warhammer and its %s Dwarven Thrower with channel controls", (baseSource, magicSource) => {
		const harness = makeHarness();
		const mundaneId = equipCatalogWeapon(harness, "Warhammer", baseSource);
		const magicId = equipCatalogWeapon(harness, "Dwarven Thrower", magicSource);
		const mundane = getRenderedAttack(harness, mundaneId);
		const magic = getRenderedAttack(harness, magicId);

		expect(magic.attack.sourceItem.baseItem.toLowerCase()).toBe(`warhammer|${baseSource.toLowerCase()}`);
		expect(mundane.attack).toMatchObject({isMelee: true, isRanged: false, attackBonus: 0, damageBonus: 0});
		expect(magic.attack).toMatchObject({isMelee: true, isRanged: false, range: "20/60", attackBonus: 3, damageBonus: 3});
		expect(harness.state.updateAttackFromWeapon(magic.attack.sourceItem)).toMatchObject({isMelee: true, range: "20/60"});
		expect(harness.state.getAttackClassification(magic.attack)).toMatchObject({kind: "weapon", isMelee: true, isThrown: true});
		expect(mundane.html).toContain("charsheet__attack-channel-spell\"");
		expect(mundane.html).toContain(">+6</span>");
		expect(magic.html).toContain(">+9</span>");
		expect(magic.html).toContain("1d8+6 Bludgeoning");
		expect(magic.html).toContain("charsheet__attack-channel-spell\"");
	});

	it.each(["Combat", "Spells"])("%s channels through the same mundane and magic weapon, retaining bonuses and a one-shot rider", async route => {
		for (const [name, source, bonus] of [["Warhammer", "PHB", 0], ["Dwarven Thrower", "DMG", 3]]) {
			const harness = makeHarness();
			const id = equipCatalogWeapon(harness, name, source);
			const {attack, html} = getRenderedAttack(harness, id);
			expect(attack).toMatchObject({attackBonus: bonus, damageBonus: bonus});
			const spell = harness.state.getSpells().find(it => it.name === "Booming Blade");

			if (route === "Combat") {
				expect(html).toContain("charsheet__attack-channel-spell\"");
				await harness.combat._onChannelSpellButton(attack.id, {});
			} else {
				harness.combat._cachedAttacks = [];
				await harness.spells._castSpell(spell.id, {withMetamagic: false});
				expect(JqueryUtil.doToast.mock.calls.filter(([toast]) => toast.type === "warning")).toEqual([]);
			}

			expect(harness.page.showDiceResult).toHaveBeenLastCalledWith(expect.objectContaining({
				modifier: 6 + bonus,
				total: 16 + bonus,
			}));
			expect(harness.combat._pendingSpellRider).toMatchObject({
				attackId: attack.id,
				spellName: "Booming Blade",
				dice: "1d8",
				damageType: "thunder",
			});
			await harness.combat._rollDamage(attack.id);
			expect(harness.page.showDiceResult).toHaveBeenLastCalledWith(expect.objectContaining({
				total: expect.stringContaining(`= ${19 + bonus}`),
				subtitle: expect.stringContaining("Booming Blade on hit 1d8"),
			}));
			expect(harness.combat._pendingSpellRider).toBeNull();
			await harness.combat._rollDamage(attack.id);
			expect(harness.page.showDiceResult).toHaveBeenLastCalledWith(expect.objectContaining({total: 11 + bonus}));
		}
	});

	it("offers the magic weapon in the real Spells cast picker and preserves Green-Flame Blade's fire rider", async () => {
		const harness = makeHarness("Green-Flame Blade");
		equipCatalogWeapon(harness, "Warhammer", "PHB");
		const magicId = equipCatalogWeapon(harness, "Dwarven Thrower", "DMG");
		const {attack} = getRenderedAttack(harness, magicId);
		InputUiUtil.pGetUserEnum.mockResolvedValue(1);
		const spell = harness.state.getSpells().find(it => it.name === "Green-Flame Blade");

		await harness.spells._castSpell(spell.id, {withMetamagic: false});

		expect(InputUiUtil.pGetUserEnum).toHaveBeenCalledWith(expect.objectContaining({
			title: "Channel Green-Flame Blade Through Which Weapon?",
			values: ["Warhammer (1d8 Bludgeoning)", "Dwarven Thrower (1d8 Bludgeoning)"],
		}));
		expect(harness.combat._pendingSpellRider).toMatchObject({attackId: attack.id, dice: "1d8", damageType: "fire"});
		await harness.combat._rollDamage(attack.id);
		expect(harness.page.showDiceResult).toHaveBeenLastCalledWith(expect.objectContaining({
			total: expect.stringContaining("= 22"),
			subtitle: expect.stringContaining("Green-Flame Blade on hit 1d8"),
		}));
	});

	it.each([
		["+1 Longsword", "DMG"],
		["Dagger", "PHB"],
	])("retains melee channeling for the catalog %s", (name, source) => {
		const harness = makeHarness();
		const {html} = getRenderedAttack(harness, equipCatalogWeapon(harness, name, source));
		expect(html).toContain("charsheet__attack-channel-spell\"");
	});

	it("keeps Doubleshot's existing thrown-range interpretation independent of channeling", () => {
		const harness = makeHarness();
		const mundaneId = equipCatalogWeapon(harness, "Warhammer", "PHB");
		const magicId = equipCatalogWeapon(harness, "Dwarven Thrower", "DMG");
		const {attack: mundane} = getRenderedAttack(harness, mundaneId);
		const {attack, html} = getRenderedAttack(harness, magicId);
		harness.combat._pendingDoubleshot = {name: "Doubleshot"};

		expect(harness.combat.getDoubleshotRiderForAttack(mundane)).toBeNull();
		expect(harness.combat.getDoubleshotRiderForAttack(attack)).toBe("1d8");
		expect(harness.combat._pendingDoubleshot).toEqual({name: "Doubleshot"});
		expect(html).toContain("charsheet__attack-channel-spell\"");
	});
});

describe("channel eligibility boundaries", () => {
	it.each([["Longbow", "PHB"], ["Dart", "PHB"]])("excludes the catalog %s from both the row and cast bridge", async (name, source) => {
		const harness = makeHarness();
		const {html} = getRenderedAttack(harness, equipCatalogWeapon(harness, name, source));
		const choice = harness.spells.getKnownWeaponChannelCantrips()[0];

		expect(html).not.toContain("charsheet__attack-channel-spell\"");
		expect(await harness.combat.pChannelSpellFromCast(choice)).toBe(false);
		expect(harness.page.showDiceResult).not.toHaveBeenCalled();
		expect(harness.combat._pendingSpellRider).toBeNull();
	});

	it.each([
		["thrown mode", {isMelee: false, isRanged: true, isThrown: true, range: "20/60"}],
		["spell", {isSpell: true}],
		["spell attack", {isSpellAttack: true}],
		["spellcasting ability", {abilityMod: "spellcasting"}],
		["unarmed", {isUnarmedStrike: true}],
		["natural", {isNaturalWeapon: true}],
	])("excludes %s attacks without arming a rider", async (_label, mode) => {
		const harness = makeHarness();
		const {attack} = getRenderedAttack(harness, equipCatalogWeapon(harness, "Warhammer", "PHB"));
		const excluded = {...attack, ...mode};
		harness.combat._cachedAttacks = [excluded];

		expect(harness.combat._renderChannelSpellButton(excluded)).toBe("");
		expect(await harness.combat.pChannelSpellFromCast(harness.spells.getKnownWeaponChannelCantrips()[0])).toBe(false);
		expect(harness.page.showDiceResult).not.toHaveBeenCalled();
		expect(harness.combat._pendingSpellRider).toBeNull();
	});

	it.each(["", "5 ft."])("keeps legacy manual attacks with range %j eligible", range => {
		const harness = makeHarness();
		harness.combat._channelCantripsCache = harness.spells.getKnownWeaponChannelCantrips();
		expect(harness.combat._renderChannelSpellButton({range})).toContain("charsheet__attack-channel-spell\"");
	});

	it("does not render a channel control without a known blade cantrip", () => {
		const harness = makeHarness(null);
		const {html} = getRenderedAttack(harness, equipCatalogWeapon(harness, "Dwarven Thrower", "DMG"));
		expect(html).not.toContain("charsheet__attack-channel-spell\"");
	});
});
