/** @jest-environment jsdom */
import "./setup.js";
import {jest} from "@jest/globals";
import {readFileSync} from "node:fs";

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

await import("../../../js/charactersheet/charactersheet-class-utils.js");
const {CharacterSheetState} = await import("../../../js/charactersheet/charactersheet-state.js");
const {CharacterSheetCombat} = await import("../../../js/charactersheet/charactersheet-combat.js");
const {CharacterSheetInventory} = await import("../../../js/charactersheet/charactersheet-inventory.js");
const {CharacterSheetSpells} = await import("../../../js/charactersheet/charactersheet-spells.js");
const {CharacterSheetModal} = await import("../../../js/charactersheet/charactersheet-modal.js");
const catalog = JSON.parse(readFileSync(new URL("../../../data/items.json", import.meta.url))).item;
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

function setup (name, source, {caster = "Wizard", level = 9} = {}) {
	const state = new CharacterSheetState();
	state.addClass({name: caster, source: "PHB", level});
	state.calculateSpellSlots();
	const page = {
		getState: () => state,
		saveCharacter: jest.fn().mockResolvedValue(true),
		renderCharacter: jest.fn(),
	};
	const inventory = new CharacterSheetInventory(page);
	inventory._renderItemList = jest.fn();
	inventory._updateEncumbrance = jest.fn();
	inventory._addItem(MiscUtil.copyFast(catalog.find(item => item.name === name && item.source === source)));
	const itemId = state.getItems().at(-1).id;
	state.setItemEquipped(itemId, true);
	state.setItemAttuned(itemId, true);
	inventory.syncItemDerivedState();
	const power = () => state.getItemPowers().find(item => item.itemId === itemId && item.effectType === (name === "Pearl of Power" ? "slotRecovery" : "modifySpeed"));
	const use = (options = {}) => state.invokeItemPower(itemId, power()?.id, options);
	const sync = () => inventory.syncItemDerivedState();
	return {state, page, inventory, itemId, power, use, sync};
}

afterEach(() => {
	jest.restoreAllMocks();
	delete RollerUtil.randomise;
	document.body.replaceChildren();
});

test.each(["Pearl of Power", "Winged Boots"])("%s does not acquire source-specific automation from its name alone", name => {
	const state = new CharacterSheetState();
	state.addItem({...MiscUtil.copyFast(catalog.find(item => item.name === name && item.source === "DMG")), source: "Custom"}, 1, true, true);
	expect(state.getItemPowers().some(power => power.slotRecovery || power.timeBank || power.durationMinutes)).toBe(false);
});

test("a suppressed cloak keeps its restore control when it is the only combat effect", () => {
	const {state, page, itemId} = setup("Cloak of Displacement", "DMG");
	document.body.innerHTML = `<section class="charsheet__section"><div id="charsheet-combat-effects"></div></section>`;
	const combat = new CharacterSheetCombat(page, {isHeadless: true});
	const panel = document.getElementById("charsheet-combat-effects");
	state.setHp(20, 20, 5);
	state.takeDamage(5);
	combat.renderCombatEffects();

	expect(panel.textContent).toContain("Suppressed - Damage taken");
	expect(panel.closest(".charsheet__section--combat-empty")).toBeNull();
	panel.querySelector("[data-item-combat-turn-start]").click();
	expect(panel.textContent).toContain("Cloak of Displacement: Active");
	expect(state.getItemCombatEffects()).toContainEqual(expect.objectContaining({target: "attacksAgainst"}));

	state.unequip(itemId);
	combat.renderCombatEffects();
	expect(panel.textContent).toContain("No active effects");
	expect(panel.closest(".charsheet__section--combat-empty")).not.toBeNull();
});

describe("Pearl of Power: real-source recovery", () => {
	test.each(["DMG", "XDMG"])("%s restores an expended ordinary slot, not just its use counter", source => {
		const {state, itemId, power, use} = setup("Pearl of Power", source);
		state.useSpellSlot(2);
		state.setItemEquipped(itemId, false);
		expect(power()).toMatchObject({isAvailable: true, requiresEquipped: false, usesCurrent: 1});
		const before = state.getSpellSlotsCurrent(2);
		expect(use({slotRecovery: {pool: "ordinary", level: 2, onPerson: true}})).toMatchObject({ok: true, usesCurrent: 0});
		expect(state.getSpellSlotsCurrent(2)).toBe(before + 1);
		expect(use({slotRecovery: {pool: "ordinary", level: 2, onPerson: true}}).ok).toBe(false);
	});

	test.each(["DMG", "XDMG"])("%s cancellation, missing declaration, full or invalid slots spend nothing", source => {
		const {state, use, power} = setup("Pearl of Power", source);
		state.useSpellSlot(1);
		const before = state.toJson();
		for (const slotRecovery of [undefined, {pool: "ordinary", level: 1}, {pool: "ordinary", level: 2, onPerson: true}, {pool: "ordinary", level: 0, onPerson: true}, {pool: "pact", level: 1, onPerson: true}]) {
			expect(use({slotRecovery}).ok).toBe(false);
			expect(power()?.usesCurrent).toBe(1);
			expect(state.toJson()).toEqual(before);
		}
	});

	test("DMG converts a high ordinary slot into a usable level-3 slot without refilling the high slot", () => {
		const {state, use} = setup("Pearl of Power", "DMG");
		state.useSpellSlot(5);
		const high = state.getSpellSlotsCurrent(5);
		const third = state.getSpellSlotsCurrent(3);
		expect(use({slotRecovery: {pool: "ordinary", level: 5, onPerson: true}}).ok).toBe(true);
		expect(state.getSpellSlotsCurrent(5)).toBe(high);
		expect(state.getSpellSlotsCurrent(3)).toBe(third + 1);
		state.calculateSpellSlots();
		expect(state.getSpellSlotsCurrent(3)).toBe(third + 1);
		expect(state.useSpellSlot(3)).toBe(true);
		expect(state.getSpellSlotsCurrent(3)).toBe(third);
	});

	test("DMG supports a high Pact slot becoming an ordinary level-3 slot on a pure Warlock", () => {
		const {state, use} = setup("Pearl of Power", "DMG", {caster: "Warlock"});
		state.usePactSlot();
		const pact = MiscUtil.copyFast(state.getPactSlots());
		expect(use({slotRecovery: {pool: "pact", level: 5, onPerson: true}}).ok).toBe(true);
		expect(state.getPactSlots()).toMatchObject({...pact, recoveredAsLower: 1});
		expect(state.getSpellSlotsCurrent(3)).toBe(1);
		state.calculateSpellSlots();
		const reloaded = new CharacterSheetState();
		reloaded.loadFromJson(state.toJson());
		reloaded.calculateSpellSlots();
		expect(reloaded.getSpellSlotsCurrent(3)).toBe(1);
		document.body.innerHTML = "<div id='charsheet-spell-slots'></div>";
		new CharacterSheetSpells({getState: () => reloaded}).renderSlots();
		expect(document.querySelectorAll("[data-spell-level='3'] .charsheet__spell-slot-pip:not(.charsheet__spell-slot-pip--used)")).toHaveLength(1);
		expect(reloaded.useSpellSlot(3)).toBe(true);
		expect(reloaded.useSpellSlot(3)).toBe(false);
	});

	test("XDMG refuses high slots, but recovers eligible Pact slots", () => {
		const high = setup("Pearl of Power", "XDMG");
		high.state.useSpellSlot(5);
		expect(high.use({slotRecovery: {pool: "ordinary", level: 5, onPerson: true}}).ok).toBe(false);
		expect(high.power()?.usesCurrent).toBe(1);
		const low = setup("Pearl of Power", "XDMG", {caster: "Warlock", level: 5});
		low.state.usePactSlot();
		expect(low.use({slotRecovery: {pool: "pact", level: 3, onPerson: true}}).ok).toBe(true);
		expect(low.state.getPactSlots().current).toBe(low.state.getPactSlots().max);
	});

	test.each(["Wizard", "Warlock"])("DMG cannot recover the same high %s slot twice through separate pearls or reload", caster => {
		const {state, use} = setup("Pearl of Power", "DMG", {caster});
		const pool = caster === "Warlock" ? "pact" : "ordinary";
		if (pool === "pact") state.usePactSlot();
		else state.useSpellSlot(5);
		state.addItem({...MiscUtil.copyFast(catalog.find(item => item.name === "Pearl of Power" && item.source === "DMG")), id: "second-pearl", _isCustom: true, requiresAttunement: true});
		const secondId = state.getItems().at(-1).id;
		state.setItemAttuned(secondId, true);
		const slotRecovery = {pool, level: 5, onPerson: true};
		expect(use({slotRecovery}).ok).toBe(true);
		const reloaded = new CharacterSheetState();
		reloaded.loadFromJson(state.toJson());
		const power = reloaded.getItemPowers().find(it => it.itemId === secondId && it.slotRecovery);
		expect(reloaded.invokeItemPower(secondId, power.id, {slotRecovery}).ok).toBe(false);
		expect(reloaded.getItemPower(secondId, power.id).usesCurrent).toBe(1);
		reloaded.onLongRest();
		if (pool === "pact") reloaded.usePactSlot();
		else reloaded.useSpellSlot(5);
		expect(reloaded.invokeItemPower(secondId, power.id, {slotRecovery}).ok).toBe(true);
	});

	test("multiple temporary slots remain individually castable and spend one pip at a time", () => {
		const {state, use} = setup("Pearl of Power", "DMG", {caster: "Warlock"});
		state.usePactSlot();
		state.usePactSlot();
		use({slotRecovery: {pool: "pact", level: 5, onPerson: true}});
		state.onDawn();
		use({slotRecovery: {pool: "pact", level: 5, onPerson: true}});
		const spells = new CharacterSheetSpells({getState: () => state, saveCharacter: jest.fn()});
		expect(spells._getCastOptions({name: "Test", level: 3})).toContainEqual(expect.objectContaining({level: 3, current: 2, isPact: false}));
		const pip = document.createElement("span");
		spells._toggleSlot(3, pip);
		expect(state.getSpellSlotsCurrent(3)).toBe(1);
		spells._toggleSlot(3, pip);
		expect(state.getSpellSlotsCurrent(3)).toBe(0);
	});

	test.each(["DMG", "XDMG"])("%s upgrades saved reference powers without refilling spent uses or duplicating controls", source => {
		const {state, itemId, power} = setup("Pearl of Power", source);
		const raw = state.getInventory().find(row => row.id === itemId).item;
		raw.itemPowerUses = {[power().usesKey]: 0};
		raw.itemPowers = [{id: "reference:pearl-of-power:other", name: "Pearl of Power", isReferenceOnly: true}];
		const reloaded = new CharacterSheetState();
		reloaded.loadFromJson(state.toJson());
		const powers = reloaded.getItemPowers().filter(it => it.itemId === itemId);
		expect(powers).toHaveLength(1);
		expect(powers[0]).toMatchObject({effectType: "slotRecovery", usesCurrent: 0});
	});

	test.each(["DMG", "XDMG"])("%s requires attunement and slot recovery permission; dawn is not a rest", source => {
		const {state, itemId, power, use} = setup("Pearl of Power", source);
		state.useSpellSlot(1);
		state.setItemAttuned(itemId, false);
		expect(use({slotRecovery: {pool: "ordinary", level: 1, onPerson: true}}).ok).toBe(false);
		state.setItemAttuned(itemId, true);
		state._companionActorPolicy = {recovery: "no-slot-recovery"};
		jest.spyOn(state, "_isCompanionSlotRecoveryBlocked").mockReturnValue(true);
		expect(use({slotRecovery: {pool: "ordinary", level: 1, onPerson: true}}).ok).toBe(false);
		jest.restoreAllMocks();
		delete state._companionActorPolicy;
		expect(use({slotRecovery: {pool: "ordinary", level: 1, onPerson: true}}).ok).toBe(true);
		const reloaded = new CharacterSheetState();
		reloaded.loadFromJson(state.toJson());
		reloaded.onLongRest();
		expect(reloaded.getItemPower(itemId, power().id).usesCurrent).toBe(0);
		reloaded.onDawn();
		expect(reloaded.getItemPower(itemId, power().id).usesCurrent).toBe(1);
	});
});

describe("Winged Boots: operational flight, not static metadata", () => {
	test.each(["DMG", "XDMG"])("%s gates actual speed and active-power consumers until activation", source => {
		const {state, power, use, sync, itemId} = setup("Winged Boots", source);
		expect(state.getSpeed("fly")).toBe(0);
		expect(state.getActiveSpeedItemPowers()).toEqual([]);
		expect(power()).toMatchObject({isAvailable: true});
		expect(use()).toMatchObject({ok: true, isActive: true});
		sync();
		expect(state.getSpeed("fly")).toBe(30);
		expect(state.getActiveSpeedItemPowers()).toEqual([expect.objectContaining({itemId})]);
		state.setItemEquipped(itemId, false);
		sync();
		expect(state.getSpeed("fly")).toBe(0);
		state.setItemEquipped(itemId, true);
		sync();
		expect(state.getSpeed("fly")).toBe(0);
	});

	test("DMG spends at least one minute per flight, caps the bank, and restores 2h per 12h unused", () => {
		const {state, use, power, sync} = setup("Winged Boots", "DMG");
		expect(use().ok).toBe(true);
		expect(use()).toMatchObject({ok: true, isActive: false});
		expect(power()?.minutesRemaining).toBe(239);
		expect(use().ok).toBe(true);
		state.advanceGameTimeMinutes(119);
		expect(use().ok).toBe(true);
		expect(power()?.minutesRemaining).toBe(120);
		state.advanceGameTimeMinutes(719);
		expect(power()?.minutesRemaining).toBe(120);
		state.advanceGameTimeMinutes(1);
		expect(power()?.minutesRemaining).toBe(240);
		use();
		state.advanceGameTimeMinutes(240);
		sync();
		expect(state.getSpeed("fly")).toBe(0);
		expect(power()).toMatchObject({isActive: false, isAvailable: false, minutesRemaining: 0});
		state.advanceGameTimeMinutes(1440);
		expect(power()?.minutesRemaining).toBe(240);
	});

	test("DMG follows walking speed and exhaustion without charging time twice after reload", () => {
		const {state, use, sync, itemId, power} = setup("Winged Boots", "DMG");
		use();
		state.setSpeed("walk", 40);
		state.setExhaustion(2);
		sync();
		expect(state.getSpeed("fly")).toBe(state.getSpeed("walk"));
		state.advanceGameTimeMinutes(30);
		const reloaded = new CharacterSheetState();
		reloaded.loadFromJson(state.toJson());
		expect(reloaded.getItemPower(itemId, power().id).minutesRemaining).toBe(210);
		reloaded.setItemAttuned(itemId, false);
		expect(reloaded.getItemPower(itemId, power().id).minutesRemaining).toBe(210);
		reloaded.advanceGameTimeMinutes(720);
		expect(reloaded.getItemPower(itemId, power().id).minutesRemaining).toBe(240);
	});

	test("XDMG pays one charge per hour of flight, expires across reload, and rolls only at declared dawn", () => {
		const {state, use, itemId, power, sync} = setup("Winged Boots", "XDMG");
		state.setItemCharges(itemId, 1);
		expect(use()).toMatchObject({ok: true, chargesCurrent: 0});
		state.advanceGameTimeMinutes(59);
		sync();
		expect(state.getSpeed("fly")).toBe(30);
		expect(state.getActiveSpeedItemPowers()).toHaveLength(1);
		const reloaded = new CharacterSheetState();
		reloaded.loadFromJson(state.toJson());
		reloaded.advanceGameTimeMinutes(1);
		const page = {getState: () => reloaded};
		new CharacterSheetInventory(page).syncItemDerivedState();
		expect(reloaded.getSpeed("fly")).toBe(0);
		expect(reloaded.getItemPower(itemId, power().id)).toMatchObject({isActive: false, isAvailable: false});
		reloaded.onLongRest();
		expect(reloaded.getItemRaw(itemId).chargesCurrent).toBe(0);
		const roll = RollerUtil.randomise = jest.fn(() => 3);
		reloaded.onDawn();
		expect(roll).toHaveBeenCalledTimes(1);
		expect(roll).toHaveBeenCalledWith(4);
		expect(reloaded.getItemRaw(itemId).chargesCurrent).toBe(3);
	});

	test.each(["DMG", "XDMG"])("%s live movement expires without an Inventory refresh and keeps independent flight", source => {
		const {state, use, itemId, sync} = setup("Winged Boots", source);
		use();
		sync();
		state.advanceGameTimeMinutes(source === "DMG" ? 240 : 60);
		expect(state.getSpeed("fly")).toBe(0);
		state.setSpeed("fly", 10);
		expect(state.getSpeed("fly")).toBe(10);
		state.setItemEquipped(itemId, false);
		expect(state.getSpeed("fly")).toBe(10);
	});

	test("DMG rest time consumes active flight once; only time after exhaustion counts as unused", () => {
		const {state, use, power} = setup("Winged Boots", "DMG");
		use();
		state.onLongRest();
		expect(state.getGameTimeMinutes()).toBe(480);
		expect(state.getSpeed("fly")).toBe(0);
		expect(power()?.minutesRemaining).toBe(0);
		state.advanceGameTimeMinutes(479);
		expect(power()?.minutesRemaining).toBe(0);
		state.advanceGameTimeMinutes(1);
		expect(power()?.minutesRemaining).toBe(120);
	});

	test.each(["DMG", "XDMG"])("%s legacy boots gain usable flight without catalog metadata rehydration", source => {
		const {state, itemId} = setup("Winged Boots", source);
		const raw = state.getInventory().find(row => row.id === itemId).item;
		delete raw.itemPowers;
		delete raw.modifySpeed;
		const reloaded = new CharacterSheetState();
		reloaded.loadFromJson(state.toJson());
		const inventory = new CharacterSheetInventory({getState: () => reloaded});
		inventory.syncItemDerivedState();
		expect(reloaded.getSpeed("fly")).toBe(0);
		const power = reloaded.getItemPowers().find(it => it.itemId === itemId && it.effectType === "modifySpeed");
		expect(reloaded.invokeItemPower(itemId, power.id).ok).toBe(true);
		expect(reloaded.getSpeed("fly")).toBe(30);
		expect(reloaded.getActiveSpeedItemPowers()).toEqual([expect.objectContaining({itemId})]);
	});
});

describe("Native inventory power controls", () => {
	async function open (inventory) {
		const inner = document.createElement("div");
		document.body.append(inner);
		jest.spyOn(CharacterSheetModal, "pGetShow").mockResolvedValue({eleModalInner: inner, doClose: () => inner.remove()});
		await inventory._showItemPowersModal(inventory._state.getItems().at(-1).id);
		return inner;
	}

	test("Pearl selects and restores a real slot, confirms on-person eligibility, refreshes and persists", async () => {
		const {state, inventory, page} = setup("Pearl of Power", "XDMG");
		state.useSpellSlot(2);
		const inner = await open(inventory);
		const select = inner.querySelector("select[aria-label='Spell slot to recover']");
		expect(select).not.toBeNull();
		expect([...select.options].map(option => option.textContent).join(" ")).toContain("Level 2");
		jest.spyOn(InputUiUtil, "pGetUserBoolean").mockResolvedValueOnce(false).mockResolvedValueOnce(true);
		const button = [...inner.querySelectorAll("button")].find(element => element.textContent === "Recover slot");
		button.click();
		await tick();
		expect(state.getSpellSlotsCurrent(2)).toBe(2);
		button.click();
		await tick();
		expect(state.getSpellSlotsCurrent(2)).toBe(3);
		expect(page.renderCharacter).toHaveBeenCalled();
		expect(page.saveCharacter).toHaveBeenCalled();
		const reloaded = new CharacterSheetState();
		reloaded.loadFromJson(state.toJson());
		expect(reloaded.getSpellSlotsCurrent(2)).toBe(3);
	});

	test("a stale recovery selection cannot spend a use or grant a full slot", async () => {
		const {state, inventory, power} = setup("Pearl of Power", "DMG");
		state.useSpellSlot(1);
		const inner = await open(inventory);
		jest.spyOn(InputUiUtil, "pGetUserBoolean").mockImplementation(async () => {
			state.setSpellSlotCurrent(1, state.getSpellSlotsMax(1));
			return true;
		});
		[...inner.querySelectorAll("button")].find(element => element.textContent === "Recover slot").click();
		await tick();
		expect(state.getSpellSlotsCurrent(1)).toBe(4);
		expect(power()?.usesCurrent).toBe(1);
	});

	test("flight controls explicitly declare shared elapsed time and dawn without hiding the limitation", async () => {
		const {state, inventory, use, sync, itemId} = setup("Winged Boots", "XDMG");
		use();
		sync();
		const inner = await open(inventory);
		expect(inner.textContent).toMatch(/declared game time/i);
		const advance = [...inner.querySelectorAll("button")].find(element => element.textContent === "Declare elapsed time");
		expect(advance).toBeDefined();
		jest.spyOn(InputUiUtil, "pGetUserNumber").mockResolvedValue(60);
		advance.click();
		await tick();
		expect(state.getGameTimeMinutes()).toBe(60);
		expect(state.getSpeed("fly")).toBe(0);
		jest.restoreAllMocks();
		const dawnInner = await open(inventory);
		jest.spyOn(InputUiUtil, "pGetUserBoolean").mockResolvedValue(true);
		RollerUtil.randomise = jest.fn(() => 1);
		[...dawnInner.querySelectorAll("button")].find(element => element.textContent === "Declare dawn").click();
		await tick();
		expect(state.getItemRaw(itemId).chargesCurrent).toBe(4);
	});

	test.each([0, -1, 0.5, Number.MAX_SAFE_INTEGER + 1])("invalid declared duration %s leaves time and flight unchanged", async minutes => {
		const {state, inventory, use, power} = setup("Winged Boots", "DMG");
		use();
		const inner = await open(inventory);
		const before = power().minutesRemaining;
		jest.spyOn(InputUiUtil, "pGetUserNumber").mockResolvedValue(minutes);
		[...inner.querySelectorAll("button")].find(element => element.textContent === "Declare elapsed time").click();
		await tick();
		expect(state.getGameTimeMinutes()).toBe(0);
		expect(power().minutesRemaining).toBe(before);
	});

	test("declared time rejects a clock changed while the prompt was open", async () => {
		const {state, inventory, use} = setup("Winged Boots", "XDMG");
		use();
		const inner = await open(inventory);
		jest.spyOn(InputUiUtil, "pGetUserNumber").mockImplementation(async () => {
			state.advanceGameTimeMinutes(1);
			return 60;
		});
		[...inner.querySelectorAll("button")].find(element => element.textContent === "Declare elapsed time").click();
		await tick();
		expect(state.getGameTimeMinutes()).toBe(1);
		expect(state.getSpeed("fly")).toBe(30);
	});

	test("declared dawn does not restore unrelated rest-limited powers", () => {
		const {state} = setup("Pearl of Power", "DMG");
		state.addItem({
			name: "Rest-limited controls",
			source: "Custom",
			equipped: true,
			itemPowers: ["rest", "daily"].map(usageType => ({
				id: usageType,
				name: usageType,
				kind: "ability",
				actionType: "action",
				isReferenceOnly: false,
				usesKey: usageType,
				usesMax: 1,
				usageType,
			})),
		});
		const id = state.getItems().at(-1).id;
		for (const powerId of ["rest", "daily"]) expect(state.invokeItemPower(id, powerId).ok).toBe(true);
		state.onDawn();
		for (const powerId of ["rest", "daily"]) expect(state.getItemPower(id, powerId).usesCurrent).toBe(0);
	});

	test("a failed save retains committed recovery and warns against repeating it", async () => {
		const {state, inventory, page, power} = setup("Pearl of Power", "XDMG");
		state.useSpellSlot(1);
		const inner = await open(inventory);
		page.saveCharacter.mockResolvedValue(false);
		jest.spyOn(JqueryUtil, "doToast").mockImplementation(() => {});
		jest.spyOn(InputUiUtil, "pGetUserBoolean").mockResolvedValue(true);
		[...inner.querySelectorAll("button")].find(element => element.textContent === "Recover slot").click();
		await tick();
		expect(state.getSpellSlotsCurrent(1)).toBe(4);
		expect(power().usesCurrent).toBe(0);
		const toast = JqueryUtil.doToast.mock.calls.at(-1)[0];
		const text = document.createElement("div");
		text.innerHTML = toast.content;
		expect(toast.type).toBe("warning");
		expect(text.textContent).toMatch(/Not saved.*Don't repeat/);
	});
});
