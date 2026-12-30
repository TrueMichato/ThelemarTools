import "./setup.js";
import {readFileSync} from "fs";
import {resolve, dirname} from "path";
import {fileURLToPath} from "url";
import {jest} from "@jest/globals";

import "../../../js/charactersheet/charactersheet-class-utils.js";
import "../../../js/charactersheet/charactersheet-state.js";
import "../../../js/charactersheet/charactersheet-inventory.js";
import "../../../js/charactersheet/charactersheet-combat.js";
import "../../../js/charactersheet/charactersheet-spells.js";

if (typeof globalThis.document === "undefined") {
	globalThis.document = {
		addEventListener () {},
		getElementById () { return null; },
		querySelector () { return null; },
		querySelectorAll () { return []; },
	};
}

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "..", "..", "..");
const CharacterSheetState = globalThis.CharacterSheetState;
const CharacterSheetInventory = globalThis.CharacterSheetInventory;
const CharacterSheetSpells = globalThis.CharacterSheetSpells;
const CharacterSheetClassUtils = globalThis.CharacterSheetClassUtils;
const items = JSON.parse(readFileSync(resolve(REPO_ROOT, "data/items.json"), "utf8")).item;
const magicVariants = JSON.parse(readFileSync(resolve(REPO_ROOT, "data/magicvariants.json"), "utf8")).magicvariant;
const brewItems = JSON.parse(readFileSync(resolve(REPO_ROOT, "homebrew/TravelersGuidetoThelemar.json"), "utf8")).item;
const backupFixtures = {
	gutterang: {
		name: "Gutterang",
		source: "EdE",
		type: "RG|DMG",
		rarity: "artifact",
		reqAttune: true,
		attachedSpells: ["death ward", "far step", "fly", "mass cure wounds"],
		entries: [{
			type: "entries",
			name: "Spells",
			entries: ["Gutterang has 7 charges. You can expend charges to cast {@spell death ward} (2 charges), {@spell fly} (3 charges), {@spell mass cure wounds} (5 charges), or {@spell far step|XGE} (2 charges). Once you use the ring to cast a spell, you can't cast that spell again from it until the next dawn."],
		}],
	},
	batWings: {
		name: "Bat Wings of Flying",
		source: "GrimHollowMG24",
		rarity: "rare",
		reqAttune: true,
		wondrous: true,
		modifySpeed: {static: {fly: 40}},
		entries: ["These wings give you a fly speed of 40 feet, but they can be used once every {@dice 1d8} hours."],
	},
	arcaneMirror: {
		name: "Arcane Mirror",
		source: "24GriffonsSaddlebag1",
		type: "S|XPHB",
		rarity: "very rare",
		reqAttune: true,
		charges: 10,
		attachedSpells: ["shield|xphb"],
		entries: ["You can take a reaction when you're hit by an attack to cast {@spell Shield|XPHB} from it. You can't use this property again until you finish a short rest or long rest."],
	},
};

function addActiveCatalogItem (state, item) {
	state.addItem({
		...item,
		id: `${item.name.toLowerCase().replace(/\W+/g, "-")}-${item.source.toLowerCase()}`,
		equipped: true,
		attuned: true,
		requiresAttunement: !!item.reqAttune,
		quantity: 1,
	});
	return state.getItems().find(it => it.name === item.name && it.source === item.source);
}

function makeInventory (state) {
	const inventory = new CharacterSheetInventory({
		getState: () => state,
		renderCharacter: () => {},
		saveCharacter: () => {},
	});
	inventory._renderItemList = () => {};
	inventory._updateEncumbrance = () => {};
	return inventory;
}

function addCatalogItemViaInventory (state, inventory, item) {
	inventory._addItem(item);
	const added = state.getItems().find(it => it.name === item.name && it.source === item.source);
	state.setItemEquipped(added.id, true);
	if (added.requiresAttunement) state.setItemAttuned(added.id, true);
	return added;
}

function makePreviewElement (tagName = "div") {
	const attributes = new Map();
	const listeners = new Map();
	const classes = new Set();
	return {
		tagName: tagName.toUpperCase(),
		attributes,
		listeners,
		classList: {add: className => classes.add(className), contains: className => classes.has(className)},
		setAttribute: (name, value) => attributes.set(name, String(value)),
		getAttribute: name => attributes.get(name),
		addEventListener: (name, handler) => listeners.set(name, handler),
	};
}

function getMagicVariant (name) {
	const variant = magicVariants.find(it => it.name === name && it.inherits?.source === "DMG");
	return {
		...variant.inherits,
		name,
		source: variant.inherits.source,
		type: "M",
		weapon: true,
	};
}

describe("Catalog magic-item powers and passive normalization", () => {
	it("normalizes Staff of Power spells, Power Strike, and Retributive Strike", () => {
		const state = new CharacterSheetState();
		const staff = items.find(it => it.name === "Staff of Power" && it.source === "DMG");
		const added = addActiveCatalogItem(state, staff);
		const powers = state.getItemPowers({activeOnly: true}).filter(power => power.itemId === added.id);

		expect(powers.filter(power => power.kind === "spell")).toHaveLength(9);
		expect(powers).toEqual(expect.arrayContaining([
			expect.objectContaining({name: "Fireball", chargesCost: 5, castLevel: 5, actionType: "action"}),
			expect.objectContaining({name: "Power Strike", chargesCost: 1, actionType: "onHit"}),
			expect.objectContaining({name: "Retributive Strike", actionType: "action", isDestructive: true}),
		]));
	});

	it("atomically spends Staff of Power charges and guards destructive use", () => {
		const state = new CharacterSheetState();
		const staff = items.find(it => it.name === "Staff of Power" && it.source === "DMG");
		const added = addActiveCatalogItem(state, staff);
		const fireball = state.getItemPowers({activeOnly: true}).find(power => power.itemId === added.id && power.name === "Fireball");
		const strike = state.getItemPowers({activeOnly: true}).find(power => power.itemId === added.id && power.name === "Retributive Strike");

		expect(state.invokeItemPower(added.id, fireball.id)).toEqual(expect.objectContaining({ok: true, chargesCurrent: 15}));
		expect(state.invokeItemPower(added.id, strike.id)).toEqual(expect.objectContaining({ok: false, needsConfirmation: true}));
		expect(state.getItems().some(item => item.id === added.id)).toBe(true);
		expect(state.invokeItemPower(added.id, strike.id, {confirmed: true})).toEqual(expect.objectContaining({ok: true, destroyed: true}));
		expect(state.getItems().some(item => item.id === added.id)).toBe(false);
	});

	it("normalizes Gae Bolg's bonus-action once-per-dawn power", () => {
		const state = new CharacterSheetState();
		const gaeBolg = brewItems.find(it => it.name === "Gae Bolg" && it.source === "TGTT");
		const added = addActiveCatalogItem(state, gaeBolg);
		const power = state.getItemPowers({activeOnly: true}).find(it => it.itemId === added.id && it.name === "Enemy-Blinding Radiance");

		expect(power).toEqual(expect.objectContaining({actionType: "bonus", chargesCost: 1, chargesCurrent: 1, recharge: "dawn"}));
		expect(state.invokeItemPower(added.id, power.id)).toEqual(expect.objectContaining({ok: true, chargesCurrent: 0}));
		expect(state.getItemPower(added.id, power.id)).toEqual(expect.objectContaining({isAvailable: false}));
	});

	it("derives Robe of the Archmagi's unarmored AC and magic-save advantage", () => {
		const state = new CharacterSheetState();
		state.setAbilityBase("dex", 14);
		const robe = items.find(it => it.name === "Robe of the Archmagi" && it.source === "DMG");
		const added = addActiveCatalogItem(state, robe);

		expect(state.getArmorClass()).toBe(17);
		expect(state.getNamedModifiers()).toEqual(expect.arrayContaining([
			expect.objectContaining({type: "save:advantage:magic", sourceFeatureId: `item:${added.id}`}),
		]));

		state.setItemEquipped(added.id, false);
		expect(state.getArmorClass()).not.toBe(17);
		expect(state.getNamedModifiers().some(mod => mod.sourceFeatureId === `item:${added.id}`)).toBe(false);
	});

	it("casts an item spell through the spell result pipeline without spending a spell slot", async () => {
		const state = new CharacterSheetState();
		const spells = new CharacterSheetSpells({getState: () => state});
		spells._allSpells = [{
			name: "Fireball",
			source: "PHB",
			level: 3,
			duration: [{type: "instant"}],
		}];
		spells._pHandleCastingConstraints = jest.fn().mockResolvedValue(true);
		spells._showCastResult = jest.fn().mockResolvedValue(undefined);
		const slotsBefore = JSON.stringify(state.getSpellSlots());

		await expect(spells.pCastItemSpell({
			id: "fireball",
			itemId: "staff",
			itemName: "Staff of Power",
			spellName: "Fireball",
			spellSource: "PHB",
			castLevel: 5,
		})).resolves.toBe(true);

		expect(spells._showCastResult).toHaveBeenCalledWith(
			expect.objectContaining({name: "Fireball", level: 5, sourceItem: "Staff of Power"}),
			5,
			false,
			false,
			{sourceItem: "Staff of Power", castType: "item"},
		);
		expect(JSON.stringify(state.getSpellSlots())).toBe(slotsBefore);
	});

	describe("Inventory spell payments", () => {
		const makeStaff = () => {
			const state = new CharacterSheetState();
			state.setId("owner");
			state.addClass({name: "Wizard", source: "PHB", level: 5});
			const staff = items.find(it => it.name === "Staff of Power" && it.source === "DMG");
			const {id} = addActiveCatalogItem(state, staff);
			state.setItemCharges(id, 2);
			state.setConcentration("Detect Magic", 1);
			const power = state.getItemPowers().find(row => row.itemId === id && row.name === "Levitate");
			const inventory = makeInventory(state);
			inventory._updateItemBonuses = jest.fn();
			inventory._renderItemList = jest.fn();
			const page = Object.assign(inventory._page, {
				_currentCharacterId: state.getId(),
				_characterLoadGeneration: 1,
				_saveCurrentCharacter: jest.fn().mockResolvedValue(true),
				_rollHistory: {addRoll: jest.fn()},
			});
			const spells = page._spells = new CharacterSheetSpells(page);
			spells._allSpells = JSON.parse(readFileSync(resolve(REPO_ROOT, "data/spells/spells-phb.json"), "utf8")).spell;
			const show = jest.spyOn(spells, "_showCastResult");
			const pay = jest.spyOn(state, "invokeItemPower");
			const hook = jest.spyOn(state, "pPublishCommittedSpellCast");
			const confirm = jest.spyOn(InputUiUtil, "pGetUserBoolean").mockResolvedValue(true);
			const invoke = () => inventory._pInvokeItemPower(id, power.id);
			return {state, page, inventory, id, invoke, confirm, show, hook, pay};
		};

		afterEach(() => jest.restoreAllMocks());

		it("will not destroy a replacement staff or open two pending confirmations", async () => {
			const {state, page, inventory, id} = makeStaff();
			const strike = state.getItemPowers().find(it => it.name === "Retributive Strike");
			inventory._pConfirmDestructiveItemPower = jest.fn(async () => {
				state._data.inventory[0] = structuredClone(state._data.inventory[0]);
				return true;
			});
			const invoke = () => inventory._pInvokeItemPower(id, strike.id);
			const results = await Promise.all([invoke(), invoke()]);
			expect(state.getItemRaw(id)?.chargesCurrent).toBe(2);
			expect(results).toEqual([false, false]);
			expect(inventory._pConfirmDestructiveItemPower).toHaveBeenCalledTimes(1);
			expect(page._saveCurrentCharacter).not.toHaveBeenCalled();
		});

		it.each(["name", "id"])("rejects a linked payment with a duplicate pool %s", async collision => {
			const {state, inventory, page, pay} = makeStaff();
			const pools = ["first", "second"].map(id => state.addResource({id, name: "Battery", max: 3, recharge: "long"}));
			if (collision === "id") {
				pools[0].name = "Another grant";
				pools[1].id = pools[0].id;
			}
			const {id} = addActiveCatalogItem(state, {
				name: "Wand",
				source: "TST",
				attachedSpells: {resourceName: "Battery", resource: {"2": ["magic missile"]}},
			});
			const power = state.getItemPowers().find(it => it.itemId === id);
			expect(power.isAvailable).toBe(true);
			await inventory._pInvokeItemPower(id, power.id);
			expect(pools.map(pool => pool.current)).toEqual([3, 3]);
			expect(pay).not.toHaveBeenCalled();
			expect(page._saveCurrentCharacter).not.toHaveBeenCalled();
		});

		it.each(["confirm", "action spent", "turn changed"])("Combat saves the action and charges together: %s", async change => {
			const {state, page, inventory, id, confirm, pay} = makeStaff();
			state.startCombat();
			const power = state.getItemPowers().find(it => it.itemId === id && it.name === "Levitate");
			const combat = Object.assign(Object.create(globalThis.CharacterSheetCombat.prototype), {
				_state: state, _page: page, renderCombatItemPowers: jest.fn(), renderCombatActionEconomy: jest.fn(),
			});
			page._inventory = inventory;
			page._combat = combat;
			let saved;
			page._saveCurrentCharacter.mockImplementation(async () => {
				saved = structuredClone(state.toJson());
				return true;
			});
			confirm.mockImplementation(async () => {
				if (change === "action spent") state.consumeActionType("action");
				if (change === "turn changed") state.advanceRound();
				return true;
			});
			const accepted = change === "confirm";
			expect(await combat._pInvokeCombatItemPower(power)).toBe(accepted);
			expect(pay).toHaveBeenCalledTimes(accepted ? 1 : 0);
			if (!accepted) {
				expect(saved).toBeUndefined();
				expect(state.getItemRaw(id).chargesCurrent).toBe(2);
				expect(state.getConcentration().name).toBe("Detect Magic");
				return;
			}
			expect(page._saveCurrentCharacter).toHaveBeenCalledTimes(1);
			const reloaded = new CharacterSheetState();
			reloaded.loadFromJson(saved);
			expect(reloaded.getItemRaw(id).chargesCurrent).toBe(0);
			expect(reloaded.isActionTypeAvailable("action")).toBe(false);
		});

		it.each(["charges", "equipment", "replace", "generation", "cost", "source", "cancel"])("keeps concentration and publishes nothing when setup changes: %s", async change => {
			const {state, page, id, invoke, confirm, show, hook, pay} = makeStaff();
			confirm.mockImplementation(async () => {
				const power = state.getInventory()[0].item.itemPowers.find(row => row.name === "Levitate");
				if (change === "cost") power.chargesCost = 1;
				if (change === "source") power.spellSource = "XPHB";
				if (change === "charges") state.setItemCharges(id, 1);
				if (change === "equipment") state.setItemEquipped(id, false);
				if (change === "replace") state._data.inventory[0] = structuredClone(state._data.inventory[0]);
				if (change === "generation") page._characterLoadGeneration++;
				return change !== "cancel";
			});
			expect(await invoke()).toBe(false);
			expect(confirm).toHaveBeenCalledWith(expect.objectContaining({title: "Break Concentration?"}));
			expect(state.getItemRaw(id).chargesCurrent).toBe(change === "charges" ? 1 : 2);
			expect(state.getConcentration().name).toBe("Detect Magic");
			expect(show).not.toHaveBeenCalled();
			expect(pay).not.toHaveBeenCalled();
			expect(hook).not.toHaveBeenCalled();
			expect(page._rollHistory.addRoll).not.toHaveBeenCalled();
			expect(page._saveCurrentCharacter).not.toHaveBeenCalled();
		});

		it("spends the last two charges once before applying Levitate and never touches a slot", async () => {
			const {state, page, id, invoke, confirm, show, hook, pay} = makeStaff();
			const slots = state.getSpellSlots();
			await Promise.all([invoke(), invoke()]);
			expect(confirm).toHaveBeenCalledTimes(1);
			expect(pay).toHaveBeenCalledTimes(1);
			expect(show).toHaveBeenCalledTimes(1);
			expect(pay.mock.invocationCallOrder[0]).toBeLessThan(show.mock.invocationCallOrder[0]);
			expect(state.getItemRaw(id).chargesCurrent).toBe(0);
			expect(state.getSpellSlots()).toEqual(slots);
			expect(state.getConcentration().name).toBe("Levitate");
			expect(hook).toHaveBeenCalledTimes(1);
			expect(page._saveCurrentCharacter).toHaveBeenCalledTimes(1);
			expect(page._rollHistory.addRoll).toHaveBeenCalledTimes(1);
			expect(page._rollHistory.addRoll.mock.calls[0][0].resultNote).toMatch(/Staff of Power charges 2 → 0.*Detect Magic ended.*Levitate.*Saved/);
			expect(await invoke()).toBe(false);
			expect(pay).toHaveBeenCalledTimes(1);
			expect(show).toHaveBeenCalledTimes(1);
		});

		it("does not resolve or replace concentration when the actual charge writer refuses", async () => {
			const {state, page, id, invoke, show, hook, pay} = makeStaff();
			pay.mockReturnValueOnce({ok: false, reason: "Not enough charges"});
			expect(await invoke()).toBe(false);
			expect(pay).toHaveBeenCalledTimes(1);
			expect(show).not.toHaveBeenCalled();
			expect(hook).not.toHaveBeenCalled();
			expect(state.getItemRaw(id).chargesCurrent).toBe(2);
			expect(state.getConcentration().name).toBe("Detect Magic");
			expect(page._saveCurrentCharacter).not.toHaveBeenCalled();
		});

		it("keeps the selected charge cost through destructive re-confirmation and rolls once at the paid level", async () => {
			const {state, page, inventory, pay, show} = makeStaff();
			const power = {
				id: "burst",
				name: "Fireball",
				kind: "spell",
				spellName: "Fireball",
				spellSource: "PHB",
				isDestructive: true,
				chargesCost: 1,
				chargesCostMax: 3,
				castLevel: 3,
				isVariableChargeCast: true,
			};
			state.addItem({id: "wand", name: "Wand", source: "Custom", equipped: true, charges: 3, itemPowers: [power]});
			inventory._pConfirmDestructiveItemPower = jest.fn().mockResolvedValue(true);
			pay.mockReturnValueOnce({ok: false, needsConfirmation: true, power});
			const roll = jest.spyOn(page._spells, "_rollSpellDamage");
			const result = await inventory._pInvokeItemPower("wand", "burst", {chargesCost: 3, returnResult: true});
			expect(result).toMatchObject({ok: true});
			expect(pay.mock.calls.map(([, , options]) => options)).toEqual([{chargesCost: 3, confirmed: true}, {chargesCost: 3, confirmed: true}]);
			expect(show).toHaveBeenCalledTimes(1);
			expect(roll).toHaveBeenCalledTimes(1);
			expect(roll.mock.calls[0][1]).toBe(5);
			expect(state.getItemRaw("wand")).toBeNull();
			expect(page._rollHistory.addRoll.mock.calls[0][0].resultNote).toMatch(/Wand charges 3 → 0.*Wand destroyed/);
		});

		it("retains an accepted payment on failed storage without a second charge or slot", async () => {
			const {state, page, id, invoke, pay, hook} = makeStaff();
			page._saveCurrentCharacter.mockResolvedValueOnce(false);
			expect(await invoke()).toBeTruthy();
			expect(pay).toHaveBeenCalledTimes(1);
			expect(hook).toHaveBeenCalledTimes(1);
			expect(page._saveCurrentCharacter).toHaveBeenCalledTimes(1);
			expect(page._rollHistory.addRoll.mock.calls[0][0].resultNote).toMatch(/Staff of Power charges 2 → 0.*Not saved.*Do not cast again/);
			expect(state.getItemRaw(id).chargesCurrent).toBe(0);
			expect(state.getConcentration().name).toBe("Levitate");
		});

		it("saves the spent item but does not publish a cast or replace concentration after resolution fails", async () => {
			const {state, page, id, invoke, show, pay, hook} = makeStaff();
			show.mockRejectedValueOnce(new Error("effect failed"));
			const toast = jest.spyOn(JqueryUtil, "doToast");
			jest.spyOn(console, "error").mockImplementation(() => {});
			expect(await invoke()).toMatchObject({committed: true, followUpFailed: true});
			expect(pay).toHaveBeenCalledTimes(1);
			expect(state.getItemRaw(id).chargesCurrent).toBe(0);
			expect(state.getConcentration().name).toBe("Detect Magic");
			expect(hook).not.toHaveBeenCalled();
			expect(page._saveCurrentCharacter).toHaveBeenCalledTimes(1);
			expect(toast).toHaveBeenCalledWith(expect.objectContaining({type: "warning", content: expect.stringMatching(/Staff of Power charges 2 → 0.*Saved.*resolution failed/)}));
		});
	});

	it("tracks shared daily attached-spell uses and restores them on a long rest", () => {
		const state = new CharacterSheetState();
		const adze = items.find(it => it.name === "Adze of Annam");
		const added = addActiveCatalogItem(state, adze);
		const fabricate = state.getItemPowers({activeOnly: true}).find(power => power.itemId === added.id && power.name === "Fabricate");
		const moveEarth = state.getItemPowers({activeOnly: true}).find(power => power.itemId === added.id && power.name === "Move Earth");

		expect(fabricate).toEqual(expect.objectContaining({usesCurrent: 1, usesMax: 1, usageType: "daily"}));
		expect(fabricate.usesKey).toBe(moveEarth.usesKey);
		expect(state.invokeItemPower(added.id, fabricate.id)).toEqual(expect.objectContaining({ok: true, usesCurrent: 0}));
		expect(state.getItemPower(added.id, moveEarth.id)).toEqual(expect.objectContaining({isAvailable: false, usesCurrent: 0}));

		expect(state.restoreItemPowerUses("short")).toBe(0);
		expect(state.getItemPower(added.id, fabricate.id).isAvailable).toBe(false);
		expect(state.restoreItemPowerUses("long")).toBe(1);
		expect(state.getItemPower(added.id, moveEarth.id)).toEqual(expect.objectContaining({isAvailable: true, usesCurrent: 1}));
	});

	it("surfaces limited attached spells without incorrectly restoring them on a rest", () => {
		const state = new CharacterSheetState();
		const balloon = items.find(it => it.name === "Balloon Pack");
		const added = addActiveCatalogItem(state, balloon);
		const levitate = state.getItemPowers({activeOnly: true}).find(power => power.itemId === added.id && power.name === "Levitate");

		expect(levitate).toEqual(expect.objectContaining({usageType: "limited", usesCurrent: 1, usesMax: 1}));
		expect(state.invokeItemPower(added.id, levitate.id)).toEqual(expect.objectContaining({ok: true, usesCurrent: 0}));
		state.restoreItemPowerUses("long");
		expect(state.getItemPower(added.id, levitate.id)).toEqual(expect.objectContaining({isAvailable: false, usesCurrent: 0}));
	});

	it("rolls schema-valid formula charge maxima once and persists the numeric result", () => {
		const randomise = jest.fn().mockReturnValue(5);
		globalThis.RollerUtil.randomise = randomise;
		const state = new CharacterSheetState();
		const added = addActiveCatalogItem(state, {
			name: "Formula-Charged Weapon",
			source: "TST",
			charges: "{@dice 1d8 + 1}",
			recharge: "dawn",
			attachedSpells: {charges: {"1": ["magic missile"]}},
		});

		expect(added).toEqual(expect.objectContaining({
			charges: 6,
			chargesCurrent: 6,
			chargesFormula: "{@dice 1d8 + 1}",
			chargesMaxMode: "rolledFormula",
		}));
		expect(randomise).toHaveBeenCalledTimes(1);

		const restoredState = new CharacterSheetState();
		restoredState.loadFromJson(state.toJson());
		const restored = restoredState.getItems().find(it => it.id === added.id);
		expect(restored).toEqual(expect.objectContaining({charges: 6, chargesCurrent: 6}));
		expect(randomise).toHaveBeenCalledTimes(1);
		delete globalThis.RollerUtil.randomise;
	});

	it("uses the same formula-charge resolver for inventory catalog additions", () => {
		const randomise = jest.fn().mockReturnValue(3);
		globalThis.RollerUtil.randomise = randomise;
		const state = new CharacterSheetState();
		const inventory = makeInventory(state);
		const added = addCatalogItemViaInventory(state, inventory, {
			name: "Catalog Formula Wand",
			source: "TST",
			charges: "{@dice 1d4 - 1}",
			attachedSpells: {charges: {"1": ["magic missile"]}},
		});

		expect(added).toEqual(expect.objectContaining({
			charges: 2,
			chargesCurrent: 2,
			chargesFormula: "{@dice 1d4 - 1}",
			chargesMaxMode: "rolledFormula",
		}));
		expect(randomise).toHaveBeenCalledTimes(1);
		delete globalThis.RollerUtil.randomise;
	});

	it("derives proficiency-based charge maxima and resizes them safely", () => {
		const state = new CharacterSheetState();
		const added = addActiveCatalogItem(state, {
			name: "Proficiency-Charged Focus",
			source: "TST",
			charges: "equal to your proficiency bonus",
			attachedSpells: {charges: {"1": ["magic missile"]}},
		});

		expect(added).toEqual(expect.objectContaining({
			charges: 2,
			chargesCurrent: 2,
			chargesMaxMode: "proficiencyBonus",
		}));

		state._data.classes = [{name: "Wizard", level: 9}];
		state.syncDerivedResourceMaxes();
		expect(state.getItems().find(it => it.id === added.id)).toEqual(expect.objectContaining({charges: 4, chargesCurrent: 2}));
	});

	it("rejects invalid charge formulas instead of creating a truncated counter", () => {
		const state = new CharacterSheetState();
		const added = addActiveCatalogItem(state, {
			name: "Invalid-Charge Item",
			source: "TST",
			charges: "when the moon is full",
			attachedSpells: {charges: {"1": ["magic missile"]}},
		});

		expect(added).toEqual(expect.objectContaining({
			charges: null,
			chargesCurrent: null,
			chargesMaxMode: "invalid",
			chargesInvalidFormula: "when the moon is full",
		}));
		const power = state.getItemPowers().find(it => it.itemId === added.id);
		expect(power).toEqual(expect.objectContaining({isAvailable: false}));
	});

	it("binds resource-cast attached spells to a named resource atomically", () => {
		const state = new CharacterSheetState();
		state.addResource({name: "Arcane Battery", max: 3, current: 3, recharge: "long"});
		const added = addActiveCatalogItem(state, {
			name: "Battery Wand",
			source: "TST",
			attachedSpells: {
				resourceName: "Arcane Battery",
				resource: {"2": ["magic missile"]},
			},
		});
		const power = state.getItemPowers({activeOnly: true}).find(it => it.itemId === added.id);

		expect(power).toEqual(expect.objectContaining({
			usageType: "resource",
			resourceName: "Arcane Battery",
			resourceCost: 2,
			resourceCurrent: 3,
			isAvailable: true,
		}));
		expect(state.invokeItemPower(added.id, power.id)).toEqual(expect.objectContaining({ok: true, resourceCurrent: 1}));
		expect(state.getItemPower(added.id, power.id)).toEqual(expect.objectContaining({isAvailable: false, resourceCurrent: 1}));
		expect(state.invokeItemPower(added.id, power.id)).toEqual(expect.objectContaining({ok: false}));
		expect(state.getResource("Arcane Battery").current).toBe(1);
	});

	it("surfaces resource-cast spells as unavailable when resourceName is absent", () => {
		const state = new CharacterSheetState();
		const added = addActiveCatalogItem(state, {
			name: "Unbound Wand",
			source: "TST",
			attachedSpells: {resource: {"1": ["magic missile"]}},
		});
		const power = state.getItemPowers({activeOnly: true}).find(it => it.itemId === added.id);

		expect(power).toEqual(expect.objectContaining({
			usageType: "resource",
			isAvailable: false,
			unavailableReason: "This power has no resource name configured.",
		}));
	});

	it("normalizes a persisted spell-level item choice into a charged spell power", () => {
		const state = new CharacterSheetState();
		const added = addActiveCatalogItem(state, {
			name: "Enspelled Test Staff",
			source: "TST",
			type: "ST",
			rarity: "rare",
			charges: 6,
			spellScrollLevel: 3,
			selectedSpell: {name: "Fireball", source: "PHB", level: 3},
			entries: ["The staff has 6 charges. While holding it, you can expend 1 charge to cast its spell."],
		});
		const power = state.getItemPowers({activeOnly: true}).find(it => it.itemId === added.id);

		expect(power).toEqual(expect.objectContaining({
			kind: "spell",
			spellName: "Fireball",
			spellSource: "PHB",
			castLevel: 3,
			chargesCost: 1,
			usageType: "charges",
		}));
		expect(state.invokeItemPower(added.id, power.id)).toEqual(expect.objectContaining({ok: true, chargesCurrent: 5}));
	});

	it("keeps a selected spell-scroll choice finite and persists its identity", () => {
		const state = new CharacterSheetState();
		const selected = CharacterSheetInventory.getItemWithSelectedSpell({
			name: "Spell Scroll (Level 2)",
			source: "DMG",
			type: "SC",
			rarity: "uncommon",
			spellScrollLevel: 2,
		}, {name: "Misty Step", source: "PHB", level: 2});
		const added = addActiveCatalogItem(state, selected);
		state.setItemEquipped(added.id, false);
		const power = state.getItemPowers({activeOnly: true}).find(it => it.itemId === added.id);

		expect(added.selectedSpell).toEqual({name: "Misty Step", source: "PHB", level: 2});
		expect(power).toEqual(expect.objectContaining({
			spellName: "Misty Step",
			castLevel: 2,
			usageType: "limited",
			usesCurrent: 1,
			usesMax: 1,
		}));
		expect(state.invokeItemPower(added.id, power.id)).toEqual(expect.objectContaining({ok: true, usesCurrent: 0}));
		expect(state.getItemPower(added.id, power.id).isAvailable).toBe(false);
	});

	it("does not merge different selected spells on otherwise identical items", () => {
		const state = new CharacterSheetState();
		const base = {
			name: "Enspelled Test Staff",
			source: "TST",
			type: "ST",
			rarity: "rare",
			charges: 6,
			spellScrollLevel: 3,
		};

		state.addItem({...base, id: "fire", selectedSpell: {name: "Fireball", source: "PHB", level: 3}});
		state.addItem({...base, id: "fly", selectedSpell: {name: "Fly", source: "PHB", level: 3}});

		expect(state.getItems()).toHaveLength(2);
		expect(state.getItems().map(item => item.selectedSpell.name)).toEqual(["Fireball", "Fly"]);
	});

	it("turns structured item light into a persisted player-controlled light source", () => {
		const state = new CharacterSheetState();
		const added = addActiveCatalogItem(state, {
			name: "Test Lantern",
			source: "TST",
			light: [{bright: 20, dim: 40, shape: "cone"}],
		});
		const power = state.getItemPowers({activeOnly: true}).find(it => it.itemId === added.id && it.effectType === "light");

		expect(power).toEqual(expect.objectContaining({
			kind: "toggle",
			isToggle: true,
			light: {brightRange: 20, dimRange: 40, shape: "cone"},
		}));
		expect(state.getEmittedLight()).toEqual({brightRange: 0, dimRange: 0, sources: []});
		expect(state.invokeItemPower(added.id, power.id)).toEqual(expect.objectContaining({ok: true, isActive: true}));
		expect(state.getEmittedLight()).toEqual({brightRange: 20, dimRange: 40, sources: ["Test Lantern"]});

		const restored = new CharacterSheetState();
		restored.loadFromJson(state.toJson());
		expect(restored.getEmittedLight()).toEqual({brightRange: 20, dimRange: 40, sources: ["Test Lantern"]});
	});

	it("uses structured focus class lists in material-component validation", () => {
		const state = new CharacterSheetState();
		state._data.classes = [{name: "Wizard", level: 1}];
		addActiveCatalogItem(state, {
			name: "Wizard Orb",
			source: "TST",
			type: "OTH",
			focus: ["Wizard"],
		});

		expect(state.getSpellcastingFocusStatus()).toEqual(expect.objectContaining({
			ok: true,
			itemName: "Wizard Orb",
		}));

		const universalState = new CharacterSheetState();
		addActiveCatalogItem(universalState, {name: "Universal Focus", source: "TST", type: "OTH", focus: true});
		expect(universalState.getSpellcastingFocusStatus()).toEqual(expect.objectContaining({
			ok: true,
			itemName: "Universal Focus",
		}));
	});

	it("applies persisted structured ability choices and keeps different choices separate", () => {
		const state = new CharacterSheetState();
		const inventory = makeInventory(state);
		const base = {
			name: "Mutable Tome",
			source: "TST",
			ability: {choose: [{from: ["str", "wis"], count: 1, amount: 2}]},
		};
		addActiveCatalogItem(state, {...base, selectedAbilityChoices: [{ability: "wis", amount: 2}]});
		addActiveCatalogItem(state, {...base, selectedAbilityChoices: [{ability: "str", amount: 2}]});
		inventory._updateArmorClass();

		expect(state.getItems()).toHaveLength(2);
		expect(state.getAbilityScore("wis")).toBe(12);
		expect(state.getAbilityScore("str")).toBe(12);
	});

	it("derives fixed structured language grants and removes them when unequipped", () => {
		const state = new CharacterSheetState();
		const added = addActiveCatalogItem(state, {
			name: "Draconic Mask",
			source: "TST",
			grantsLanguage: true,
			entries: ["While wearing this mask, you can speak and understand Draconic."],
		});

		expect(state.getLanguages()).toContain("Draconic");
		state.setItemEquipped(added.id, false);
		expect(state.getLanguages()).not.toContain("Draconic");
	});

	it("uses structured weapon reach as the attack range", () => {
		const state = new CharacterSheetState();
		const attack = state.updateAttackFromWeapon({
			name: "Long Pike",
			source: "TST",
			type: "M",
			weaponCategory: "martial",
			dmg1: "1d10",
			dmgType: "P",
			reach: 15,
		});

		expect(attack.range).toBe("15 ft.");
		expect(state.getAttackReach(attack)).toBe(15);
	});

	it("persists catalog ability and language choices before adding an item", async () => {
		const state = new CharacterSheetState();
		const inventory = makeInventory(state);
		inventory._pChooseAbilitiesForItem = jest.fn().mockResolvedValue([{ability: "cha", amount: 2}]);
		inventory._pChooseLanguageForItem = jest.fn().mockResolvedValue("Celestial");

		await expect(inventory._pAddItemWithChoices({
			name: "Choice Relic",
			source: "TST",
			ability: {choose: [{from: ["int", "wis", "cha"], count: 1, amount: 2}]},
			grantsLanguage: true,
		})).resolves.toBe(true);

		expect(state.getItems()).toEqual([
			expect.objectContaining({
				selectedAbilityChoices: [{ability: "cha", amount: 2}],
				selectedLanguage: "Celestial",
				grantedLanguages: ["Celestial"],
			}),
		]);
	});

	it("applies Bracers of Defense only while unarmored and without a shield", () => {
		const state = new CharacterSheetState();
		state.setAbilityBase("dex", 14);
		const inventory = makeInventory(state);
		const bracers = items.find(it => it.name === "Bracers of Defense" && it.source === "DMG");
		addActiveCatalogItem(state, bracers);
		inventory._updateArmorClass();

		expect(state.getAc()).toBe(14);

		state.setArmor({ac: 12, type: "light", name: "Leather Armor"});
		expect(state.getAc()).toBe(14);

		state.setArmor(null);
		state.setShield({equipped: true, ac: 2, bonus: 0, name: "Shield"});
		expect(state.getAc()).toBe(14);
	});

	it.each([
		["Amulet of Health", "con", 19],
		["Headband of Intellect", "int", 19],
		["Gauntlets of Ogre Power", "str", 19],
	])("applies the catalog ability setter from %s", (name, ability, expected) => {
		const state = new CharacterSheetState();
		const inventory = makeInventory(state);
		const item = items.find(it => it.name === name && it.source === "DMG");
		addCatalogItemViaInventory(state, inventory, item);
		inventory._updateItemBonuses(state.getItems());

		expect(state.getAbilityScore(ability)).toBe(expected);
	});

	it("applies every DMG Belt of Giant Strength tier", () => {
		const belts = items.filter(it => it.source === "DMG" && /^Belt of .* Giant Strength$/.test(it.name));
		expect(belts).toHaveLength(6);

		for (const belt of belts) {
			const state = new CharacterSheetState();
			const inventory = makeInventory(state);
			addCatalogItemViaInventory(state, inventory, belt);
			inventory._updateItemBonuses(state.getItems());
			expect(state.getAbilityScore("str")).toBe(belt.ability.static.str);
		}
	});

	it("applies protection, luck, poison-proof, and magic-resistance families", () => {
		const state = new CharacterSheetState();
		const inventory = makeInventory(state);
		for (const name of [
			"Ring of Protection",
			"Stone of Good Luck",
			"Periapt of Proof against Poison",
			"Mantle of Spell Resistance",
		]) {
			const item = items.find(it => it.name === name && it.source === "DMG");
			addCatalogItemViaInventory(state, inventory, item);
		}
		inventory._updateArmorClass();

		expect(state.getAc()).toBe(11);
		expect(state.getItemBonuses()).toEqual(expect.objectContaining({savingThrow: 2, abilityCheck: 1}));
		expect(state.getImmunities()).toContain("poison");
		expect(state.getConditionImmunities()).toContain("poisoned");
		expect(state.getNamedModifiers().filter(mod => mod.type === "save:advantage:magic")).toHaveLength(1);
	});

	it("applies every DMG Ring of Resistance damage type", () => {
		const state = new CharacterSheetState();
		const inventory = makeInventory(state);
		const rings = items.filter(it => it.source === "DMG" && /^Ring of .* Resistance$/.test(it.name));
		expect(rings.length).toBeGreaterThanOrEqual(10);
		for (const ring of rings) addCatalogItemViaInventory(state, inventory, ring);
		inventory._updateItemBonuses(state.getItems());

		const expected = new Set(rings.flatMap(ring => ring.resist || []));
		expect(new Set(state.getResistances())).toEqual(expected);
	});

	it("applies structured speed and spell-focus bonus families", () => {
		const state = new CharacterSheetState();
		const inventory = makeInventory(state);
		for (const name of ["Winged Boots", "+3 Wand of the War Mage", "+3 Rod of the Pact Keeper"]) {
			const item = items.find(it => it.name === name && it.source === "DMG");
			addCatalogItemViaInventory(state, inventory, item);
		}
		const flight = state.getItemPowers().find(power => power.effectType === "modifySpeed");
		expect(state.invokeItemPower(flight.itemId, flight.id).ok).toBe(true);
		inventory._updateItemBonuses(state.getItems());

		expect(state.getSpeed("fly")).toBe(state.getSpeed("walk"));
		expect(state.getItemBonuses()).toEqual(expect.objectContaining({spellAttack: 6, spellSaveDc: 3}));
	});

	it("surfaces unresolved active prose as reference-only instead of a dead invoke control", () => {
		const state = new CharacterSheetState();
		const added = addActiveCatalogItem(state, {
			name: "Many-Choice Relic",
			source: "HB",
			entries: [{
				type: "entries",
				name: "Choose a Wonder",
				entries: ["As an action, choose one of the relic's wonders and resolve its rules."],
			}],
		});
		const power = state.getItemPowers().find(it => it.itemId === added.id);

		expect(power).toEqual(expect.objectContaining({
			name: "Choose a Wonder",
			isReferenceOnly: true,
			isAvailable: false,
			unavailableReason: "Rules reference only; resolve this effect manually.",
		}));
		expect(state.invokeItemPower(added.id, power.id)).toEqual(expect.objectContaining({ok: false}));
	});

	it.each([
		["charges", {chargesCost: 1}, {charges: 4, chargesCurrent: 4}],
		["uses", {usesMax: 2, usageType: "daily", usesKey: "manual:daily"}, {}],
	])("does not turn an explicit reference-only power with %s into an invokable action", (_label, resource, itemFields) => {
		const state = new CharacterSheetState();
		state.addItem({
			id: "manual-item",
			name: "Manual Relic",
			source: "Custom",
			_isCustom: true,
			type: "wondrous",
			equipped: true,
			itemPowers: [{
				id: "manual-power",
				name: "Manual result",
				kind: "ability",
				isReferenceOnly: true,
				...resource,
			}],
			...itemFields,
		});

		expect(state.getItemPower("manual-item", "manual-power")).toMatchObject({
			isReferenceOnly: true,
			isAvailable: false,
			unavailableReason: "Rules reference only; resolve this effect manually.",
		});
		expect(state.invokeItemPower("manual-item", "manual-power").ok).toBe(false);
		expect(state.getItemRaw("manual-item").chargesCurrent).toBe(itemFields.chargesCurrent);
		expect(state.getItemRaw("manual-item").itemPowerUses).toBeUndefined();

		state.addItem({
			id: "legacy-item",
			name: "Legacy Relic",
			source: "Custom",
			_isCustom: true,
			type: "wondrous",
			equipped: true,
			itemPowers: [{id: "legacy-power", name: "Track use", kind: "ability", ...resource}],
			...itemFields,
		});
		expect(state.getItemPower("legacy-item", "legacy-power")).toMatchObject({
			isReferenceOnly: false,
			isAvailable: true,
		});
	});

	it("normalizes prose-only daily item powers without item-name adapters", () => {
		const state = new CharacterSheetState();
		const dagger = items.find(it => it.name === "Dagger of Venom" && it.source === "DMG");
		const bag = items.find(it => it.name === "Bag of Tricks, Gray" && it.source === "DMG");
		const addedDagger = addActiveCatalogItem(state, dagger);
		const addedBag = addActiveCatalogItem(state, bag);
		const daggerPower = state.getItemPowers().find(it => it.itemId === addedDagger.id);
		const bagPower = state.getItemPowers().find(it => it.itemId === addedBag.id);

		expect(daggerPower).toEqual(expect.objectContaining({actionType: "action", usageType: "daily", usesMax: 1}));
		expect(bagPower).toEqual(expect.objectContaining({actionType: "action", usageType: "daily", usesMax: 3}));
		expect(state.invokeItemPower(addedDagger.id, daggerPower.id)).toEqual(expect.objectContaining({ok: true, usesCurrent: 0}));
		expect(state.invokeItemPower(addedBag.id, bagPower.id)).toEqual(expect.objectContaining({ok: true, usesCurrent: 2}));
		expect(state.restoreItemPowerUses("long")).toBe(2);
		expect(state.getItemPower(addedDagger.id, daggerPower.id).usesCurrent).toBe(1);
		expect(state.getItemPower(addedBag.id, bagPower.id).usesCurrent).toBe(3);
	});

	it("activates and deactivates toggleable speed items instead of applying them passively", () => {
		const state = new CharacterSheetState();
		const inventory = makeInventory(state);
		const boots = items.find(it => it.name === "Boots of Speed" && it.source === "DMG");
		const added = addCatalogItemViaInventory(state, inventory, boots);
		inventory._updateItemBonuses(state.getItems());
		const power = state.getItemPowers().find(it => it.itemId === added.id);

		expect(power).toEqual(expect.objectContaining({kind: "toggle", actionType: "bonus", isActive: false}));
		expect(state.getSpeed("walk")).toBe(30);
		expect(state.getWalkSpeed()).toBe(30);

		expect(state.invokeItemPower(added.id, power.id)).toEqual(expect.objectContaining({ok: true, isActive: true}));
		inventory._updateItemBonuses(state.getItems());
		expect(state.getSpeed("walk")).toBe(60);
		expect(state.getWalkSpeed()).toBe(60);
		expect(state.getSpeed()).toContain("60 ft.");

		const restored = new CharacterSheetState();
		restored.loadFromJson(state.toJson());
		const restoredInventory = makeInventory(restored);
		restoredInventory._updateItemBonuses(restored.getItems());
		expect(restored.getItemPower(added.id, power.id)).toEqual(expect.objectContaining({isActive: true}));
		expect(restored.getSpeed("walk")).toBe(60);
		expect(restored.getWalkSpeed()).toBe(60);

		expect(state.invokeItemPower(added.id, power.id)).toEqual(expect.objectContaining({ok: true, isActive: false}));
		inventory._updateItemBonuses(state.getItems());
		expect(state.getSpeed("walk")).toBe(30);
		expect(state.getWalkSpeed()).toBe(30);
		expect(state.getSpeed()).toContain("30 ft.");
	});

	it.each(["DMG", "XDMG"])("projects only the authoritative %s Boots speed toggle as active item status", source => {
		const state = new CharacterSheetState();
		const inventory = makeInventory(state);
		const boots = items.find(it => it.name === "Boots of Speed" && it.source === source);
		const added = addCatalogItemViaInventory(state, inventory, boots);
		inventory.syncItemDerivedState();
		const power = state.getItemPowers().find(it => it.itemId === added.id && it.effectType === "modifySpeed");
		const originalStates = state.toJson().activeStates;

		expect(state.getActiveSpeedItemPowers()).toEqual([]);
		state.invokeItemPower(added.id, power.id);
		inventory.syncItemDerivedState();
		expect(state.getWalkSpeed()).toBe(60);
		expect(state.getActiveSpeedItemPowers()).toEqual([{
			itemId: added.id,
			itemName: added.name,
			itemSource: source,
			id: power.id,
			name: power.name,
		}]);
		expect(state.toJson().activeStates).toEqual(originalStates);
		expect(state.onShortRest()).toEqual(expect.objectContaining({ok: true}));
		expect(state.onLongRest()).toEqual(expect.objectContaining({ok: true}));
		expect(state.getActiveSpeedItemPowers()).toHaveLength(1);
		inventory.syncItemDerivedState();
		expect(state.getWalkSpeed()).toBe(60);

		const reloaded = new CharacterSheetState();
		reloaded.loadFromJson(state.toJson());
		expect(reloaded.getActiveSpeedItemPowers()).toEqual(state.getActiveSpeedItemPowers());
		expect(reloaded.toJson().activeStates).toEqual(originalStates);

		state.invokeItemPower(added.id, power.id);
		inventory.syncItemDerivedState();
		expect(state.getActiveSpeedItemPowers()).toEqual([]);
		expect(state.getWalkSpeed()).toBe(30);
	});

	it("isolates identical custom speed items by wrapper and power ID", () => {
		const state = new CharacterSheetState();
		const boots = items.find(it => it.name === "Boots of Speed" && it.source === "DMG");
		for (const id of ["pair-a", "pair-b"]) state.addItem({...boots, id, source: "Custom", _isCustom: true}, 1, true, true);
		const powerA = state.getItemPowers().find(it => it.itemId === "pair-a" && it.effectType === "modifySpeed");
		const powerB = state.getItemPowers().find(it => it.itemId === "pair-b" && it.effectType === "modifySpeed");

		state.invokeItemPower("pair-a", powerA.id);
		expect(state.getActiveSpeedItemPowers()).toEqual([expect.objectContaining({itemId: "pair-a", id: powerA.id})]);
		expect(state.getActiveSpeedItemPowers().some(it => it.itemId === "pair-b")).toBe(false);
		state.invokeItemPower("pair-b", powerB.id);
		expect(state.getActiveSpeedItemPowers().map(it => it.itemId)).toEqual(["pair-a", "pair-b"]);
		state.setItemEquipped("pair-a", false);
		expect(state.getActiveSpeedItemPowers().map(it => it.itemId)).toEqual(["pair-b"]);
		state.setItemAttuned("pair-b", false);
		expect(state.getActiveSpeedItemPowers()).toEqual([]);
		expect(state.getItemRaw("pair-a").itemPowerStates[powerA.id].active).toBe(false);
		expect(state.getItemRaw("pair-b").itemPowerStates[powerB.id].active).toBe(false);
	});

	it("keeps an active speed item visible after its activation spends the last charge", () => {
		const state = new CharacterSheetState();
		const inventory = makeInventory(state);
		state.addItem({
			id: "charged-boots",
			name: "Charged Swift Boots",
			source: "Custom",
			_isCustom: true,
			modifySpeed: {multiply: {walk: 2}},
			charges: 1,
			chargesCurrent: 1,
			itemPowers: [{
				id: "speed",
				name: "Swift Step",
				kind: "toggle",
				isToggle: true,
				effectType: "modifySpeed",
				actionType: "bonus",
				isReferenceOnly: false,
				chargesCost: 1,
			}],
		}, 1, true);
		inventory.syncItemDerivedState();
		const originalStates = state.toJson().activeStates;

		expect(state.invokeItemPower("charged-boots", "speed")).toEqual(expect.objectContaining({ok: true, isActive: true, chargesCurrent: 0}));
		inventory.syncItemDerivedState();
		expect(state.getItemPower("charged-boots", "speed")).toEqual(expect.objectContaining({
			isActive: true,
			isAvailable: true,
			unavailableReason: null,
		}));
		expect(state.getWalkSpeed()).toBe(60);
		expect(state.getActiveSpeedItemPowers()).toEqual([expect.objectContaining({
			itemId: "charged-boots", id: "speed", name: "Swift Step",
		})]);
		expect(state.toJson().activeStates).toEqual(originalStates);

		const reloaded = new CharacterSheetState();
		reloaded.loadFromJson(state.toJson());
		const reloadedInventory = makeInventory(reloaded);
		reloadedInventory.syncItemDerivedState();
		expect(reloaded.getWalkSpeed()).toBe(60);
		expect(reloaded.getItemPower("charged-boots", "speed").isAvailable).toBe(true);
		expect(reloaded.invokeItemPower("charged-boots", "speed")).toEqual(expect.objectContaining({
			ok: true, isActive: false, chargesCurrent: 0, chargesCost: 0,
		}));
		reloadedInventory.syncItemDerivedState();
		expect(reloaded.getActiveSpeedItemPowers()).toEqual([]);
		expect(reloaded.getWalkSpeed()).toBe(30);
		expect(reloaded.getItemRaw("charged-boots").chargesCurrent).toBe(0);
		expect(reloaded.getItemPower("charged-boots", "speed")).toEqual(expect.objectContaining({
			isActive: false, isAvailable: false,
		}));
		expect(reloaded.invokeItemPower("charged-boots", "speed").ok).toBe(false);
		expect(reloaded.getItemRaw("charged-boots").itemPowerStates.speed.active).toBe(false);
	});

	it.each(["uses", "resource"])("can deactivate an active item toggle with exhausted %s without spending again", costType => {
		const state = new CharacterSheetState();
		if (costType === "resource") state.addResource({name: "Swift Energy", max: 1, current: 1, recharge: "long"});
		state.addItem({
			id: "costly-boots",
			name: "Costly Boots",
			source: "Custom",
			_isCustom: true,
			modifySpeed: {multiply: {walk: 2}},
			itemPowers: [{
				id: "speed",
				name: "Swift Step",
				kind: "toggle",
				isToggle: true,
				effectType: "modifySpeed",
				actionType: "bonus",
				isReferenceOnly: false,
				...(costType === "uses"
					? {usesMax: 1, usageType: "daily", usesKey: "swift:daily"}
					: {resourceName: "Swift Energy", resourceCost: 1}),
			}],
		}, 1, true);
		expect(state.invokeItemPower("costly-boots", "speed").isActive).toBe(true);
		const remaining = costType === "uses"
			? state.getItemRaw("costly-boots").itemPowerUses["swift:daily"]
			: state.getResource("Swift Energy").current;
		expect(remaining).toBe(0);
		expect(state.getItemPower("costly-boots", "speed")).toEqual(expect.objectContaining({
			isActive: true, isAvailable: true,
		}));
		expect(state.invokeItemPower("costly-boots", "speed")).toEqual(expect.objectContaining({
			ok: true, isActive: false,
		}));
		expect(costType === "uses"
			? state.getItemRaw("costly-boots").itemPowerUses["swift:daily"]
			: state.getResource("Swift Energy").current).toBe(0);
		expect(state.getItemPower("costly-boots", "speed").isAvailable).toBe(false);
		expect(state.invokeItemPower("costly-boots", "speed").ok).toBe(false);
		expect(state.getItemRaw("costly-boots").itemPowerStates.speed.active).toBe(false);
	});

	it("does not charge again when turning off a toggle that still has charges remaining", () => {
		const state = new CharacterSheetState();
		state.addItem({
			id: "reusable-boots",
			name: "Reusable Boots",
			source: "Custom",
			_isCustom: true,
			charges: 2,
			chargesCurrent: 2,
			itemPowers: [{
				id: "speed",
				name: "Swift Step",
				kind: "toggle",
				isToggle: true,
				chargesCost: 1,
				actionType: "bonus",
			}],
		}, 1, true);
		expect(state.invokeItemPower("reusable-boots", "speed")).toEqual(expect.objectContaining({
			ok: true, isActive: true, chargesCurrent: 1,
		}));
		expect(state.invokeItemPower("reusable-boots", "speed")).toEqual(expect.objectContaining({
			ok: true, isActive: false, chargesCost: 0, chargesCurrent: 1,
		}));
		expect(state.invokeItemPower("reusable-boots", "speed")).toEqual(expect.objectContaining({
			ok: true, isActive: true, chargesCurrent: 0,
		}));
		expect(state.invokeItemPower("reusable-boots", "speed")).toEqual(expect.objectContaining({
			ok: true, isActive: false, chargesCost: 0, chargesCurrent: 0,
		}));
	});

	it("validates all activation costs before changing a toggle, then spends them once", () => {
		const state = new CharacterSheetState();
		state.addResource({name: "Swift Energy", max: 1, current: 1, recharge: "long"});
		state.addItem({
			id: "triple-cost-boots",
			name: "Triple Cost Boots",
			source: "Custom",
			_isCustom: true,
			charges: 2,
			chargesCurrent: 2,
			modifySpeed: {multiply: {walk: 2}},
			itemPowers: [{
				id: "speed",
				name: "Swift Step",
				kind: "toggle",
				isToggle: true,
				effectType: "modifySpeed",
				actionType: "bonus",
				isReferenceOnly: false,
				chargesCost: 1,
				chargesCostMax: 3,
				usesMax: 1,
				usesKey: "swift:daily",
				usageType: "daily",
				resourceName: "Swift Energy",
				resourceCost: 1,
			}],
		}, 1, true);
		expect(state.invokeItemPower("triple-cost-boots", "speed", {chargesCost: 3}).ok).toBe(false);
		expect(state.getItemRaw("triple-cost-boots").chargesCurrent).toBe(2);
		expect(state.getItemRaw("triple-cost-boots").itemPowerStates?.speed?.active).not.toBe(true);
		expect(state.getItemRaw("triple-cost-boots").itemPowerUses?.["swift:daily"]).toBeUndefined();
		expect(state.getResource("Swift Energy").current).toBe(1);
		const spend = jest.spyOn(state, "useResourceCharge").mockReturnValueOnce(false);
		expect(state.invokeItemPower("triple-cost-boots", "speed", {chargesCost: 2}).ok).toBe(false);
		spend.mockRestore();
		expect(state.getItemRaw("triple-cost-boots").chargesCurrent).toBe(2);
		expect(state.getItemRaw("triple-cost-boots").itemPowerStates?.speed?.active).not.toBe(true);
		expect(state.getItemRaw("triple-cost-boots").itemPowerUses?.["swift:daily"]).toBeUndefined();
		expect(state.getResource("Swift Energy").current).toBe(1);

		expect(state.invokeItemPower("triple-cost-boots", "speed", {chargesCost: 2})).toEqual(expect.objectContaining({
			ok: true, isActive: true, chargesCurrent: 0, usesCurrent: 0, resourceCurrent: 0,
		}));
		expect(state.getItemPower("triple-cost-boots", "speed").isAvailable).toBe(true);
		expect(state.invokeItemPower("triple-cost-boots", "speed")).toEqual(expect.objectContaining({
			ok: true, isActive: false, chargesCost: 0, chargesCurrent: 0, usesCurrent: 0, resourceCurrent: 0,
		}));
		expect(state.invokeItemPower("triple-cost-boots", "speed").ok).toBe(false);
		expect(state.getItemRaw("triple-cost-boots").itemPowerStates.speed.active).toBe(false);
	});

	it("cannot bypass equipment, attunement, or reference-only rules to dismiss a stale active power", () => {
		const state = new CharacterSheetState();
		state.addItem({
			id: "restricted-boots",
			name: "Restricted Boots",
			source: "Custom",
			_isCustom: true,
			reqAttune: true,
			requiresAttunement: true,
			modifySpeed: {multiply: {walk: 2}},
			itemPowers: [{
				id: "speed",
				name: "Swift Step",
				kind: "toggle",
				isToggle: true,
				effectType: "modifySpeed",
				actionType: "bonus",
				chargesCost: 1,
			}],
			charges: 1,
			chargesCurrent: 0,
			itemPowerStates: {speed: {active: true}},
		}, 1, false, true);
		const raw = state.getItemRaw("restricted-boots");
		raw.itemPowerStates.speed.active = true;
		expect(state.getItemPower("restricted-boots", "speed").isAvailable).toBe(false);
		expect(state.invokeItemPower("restricted-boots", "speed").ok).toBe(false);
		state.setItemEquipped("restricted-boots", true);
		state.setItemAttuned("restricted-boots", false);
		raw.itemPowerStates.speed.active = true;
		expect(state.getItemPower("restricted-boots", "speed").isAvailable).toBe(false);
		expect(state.invokeItemPower("restricted-boots", "speed").ok).toBe(false);
		state.setItemAttuned("restricted-boots", true);
		raw.itemPowerStates.speed.active = true;
		raw.itemPowers[0].isReferenceOnly = true;
		expect(state.getItemPower("restricted-boots", "speed").isAvailable).toBe(false);
		expect(state.invokeItemPower("restricted-boots", "speed").ok).toBe(false);
		expect(raw.itemPowerStates.speed.active).toBe(true);
	});

	it("does not project passive or reference-only speed items, even with a stale active flag", () => {
		const state = new CharacterSheetState();
		const inventory = makeInventory(state);
		inventory._addCustomItem("Swift Boots", 1, 1, {
			type: "wondrous",
			modifySpeed: {multiply: {walk: 2}},
		});
		const passive = state.getItems().find(it => it.name === "Swift Boots");
		state.setItemEquipped(passive.id, true);
		state.addItem({
			id: "reference-boots",
			name: "Reference Boots",
			source: "Custom",
			_isCustom: true,
			modifySpeed: {multiply: {walk: 2}},
			itemPowers: [{id: "speed-reference",
				name: "Speed reference",
				kind: "toggle",
				isToggle: true,
				effectType: "modifySpeed",
				isReferenceOnly: true,
				actionType: "bonus"}],
			itemPowerStates: {"speed-reference": {active: true}},
		}, 1, true);
		inventory.syncItemDerivedState();
		expect(state.getActiveSpeedItemPowers()).toEqual([]);
		expect(state.getWalkSpeed()).toBe(60);
	});

	it("repaints Overview speed and breakdown when Boots of Speed are invoked through the inventory UI", async () => {
		const state = new CharacterSheetState();
		const boots = items.find(it => it.name === "Boots of Speed" && it.source === "DMG");
		let inventory;
		let displayed;
		const page = {
			getState: () => state,
			renderCharacter: jest.fn(() => {
				inventory.syncItemDerivedState();
				displayed = {
					speed: state.getSpeed(),
					breakdown: state.getSpeedBreakdown("walk"),
				};
			}),
			saveCharacter: jest.fn(),
			_saveCurrentCharacter: jest.fn(),
		};
		inventory = new CharacterSheetInventory(page);
		inventory._renderItemList = () => {};
		inventory._renderEquippedItems = () => {};
		inventory._renderAttunedItems = () => {};
		inventory._updateEncumbrance = () => {};

		const expectSpeed = (sheet, feet) => {
			expect(sheet.getSpeed("walk")).toBe(feet);
			expect(sheet.getWalkSpeed()).toBe(feet);
			expect(sheet.getSpeedByType("walk")).toBe(feet);
			expect(sheet.getSpeed()).toBe(`${feet} ft.`);
			const breakdown = sheet.getSpeedBreakdown("walk");
			expect(breakdown.total).toBe(feet);
			expect(breakdown.components.some(c => c.name === "Speed Multiplier (×2)")).toBe(feet === 60);
		};
		const expectOverviewSpeed = feet => {
			expect(displayed.speed).toBe(`${feet} ft.`);
			expect(displayed.breakdown.total).toBe(feet);
			expect(displayed.breakdown.components.some(c => c.name === "Speed Multiplier (×2)")).toBe(feet === 60);
		};

		// The picker passes the catalog item to this handler, which normalizes it before addItem.
		await inventory._pAddItemWithChoices(boots);
		const added = state.getItems().find(it => it.name === "Boots of Speed" && it.source === "DMG");
		inventory._toggleEquipped(added.id);
		await inventory._toggleAttuned(added.id);
		const power = state.getItemPowers().find(it => it.itemId === added.id && it.effectType === "modifySpeed");
		expect(power).toEqual(expect.objectContaining({kind: "toggle", isToggle: true, isActive: false}));
		expectSpeed(state, 30);
		expectOverviewSpeed(30);

		expect(await inventory._pInvokeItemPower(added.id, power.id, {returnResult: true})).toEqual(expect.objectContaining({ok: true, isActive: true}));
		expectSpeed(state, 60);
		expectOverviewSpeed(60);

		const restored = new CharacterSheetState();
		restored.loadFromJson(state.toJson());
		const restoredInventory = makeInventory(restored);
		restoredInventory.setItems([boots]);
		restoredInventory.syncItemDerivedState();
		expect(restored.getItemPower(added.id, power.id).isActive).toBe(true);
		expectSpeed(restored, 60);

		expect(await inventory._pInvokeItemPower(added.id, power.id, {returnResult: true})).toEqual(expect.objectContaining({ok: true, isActive: false}));
		expectSpeed(state, 30);
		expectOverviewSpeed(30);
		const restoredInactive = new CharacterSheetState();
		restoredInactive.loadFromJson(state.toJson());
		const inactiveInventory = makeInventory(restoredInactive);
		inactiveInventory.setItems([boots]);
		inactiveInventory.syncItemDerivedState();
		expect(restoredInactive.getItemPower(added.id, power.id).isActive).toBe(false);
		expectSpeed(restoredInactive, 30);

		await inventory._pInvokeItemPower(added.id, power.id);
		inventory._toggleEquipped(added.id);
		expectSpeed(state, 30);
		expectOverviewSpeed(30);
		inventory._toggleEquipped(added.id);
		expectSpeed(state, 30);
		expectOverviewSpeed(30);
		expect(state.getItemPower(added.id, power.id).isActive).toBe(false);

		await inventory._pInvokeItemPower(added.id, power.id);
		await inventory._toggleAttuned(added.id);
		expectSpeed(state, 30);
		expectOverviewSpeed(30);
		await inventory._toggleAttuned(added.id);
		expectSpeed(state, 30);
		expectOverviewSpeed(30);
		expect(state.getItemPower(added.id, power.id).isActive).toBe(false);

		await inventory._pInvokeItemPower(added.id, power.id);
		inventory._removeItem(added.id);
		expectSpeed(state, 30);
		expectOverviewSpeed(30);
	});

	it("rehydrates the missing speed toggle on saved catalog Boots with an unrelated legacy power", () => {
		const state = new CharacterSheetState();
		const boots = items.find(it => it.name === "Boots of Speed" && it.source === "DMG");
		state.addItem({
			...boots,
			requiresAttunement: true,
			equipped: true,
			attuned: true,
		});
		const saved = state.toJson();
		saved.inventory[0].item.itemPowers = [{id: "legacy-reference", name: "Legacy Rules", kind: "ability", isReferenceOnly: true}];
		saved.itemBonuses.speedMultiply = {walk: 2};
		const restored = new CharacterSheetState();
		restored.loadFromJson(saved);
		const inventory = makeInventory(restored);
		inventory.setItems([boots]);
		inventory.syncItemDerivedState();

		const added = restored.getItems().find(it => it.source === "DMG" && it.name === "Boots of Speed");
		expect(added.itemPowers).toEqual(expect.arrayContaining([
			expect.objectContaining({id: "legacy-reference"}),
			expect.objectContaining({kind: "toggle", effectType: "modifySpeed", isToggle: true}),
		]));
		expect(restored.getSpeedBreakdown("walk").total).toBe(30);
		expect(restored.getWalkSpeed()).toBe(30);
	});

	it("treats XDMG Boots of Speed with a tagged Bonus Action as an activated, not passive, multiplier", () => {
		const state = new CharacterSheetState();
		const inventory = makeInventory(state);
		const boots = items.find(it => it.name === "Boots of Speed" && it.source === "XDMG");
		const added = addCatalogItemViaInventory(state, inventory, boots);
		inventory.syncItemDerivedState();

		const power = state.getItemPowers().find(it => it.itemId === added.id && it.effectType === "modifySpeed");
		expect(power).toEqual(expect.objectContaining({
			kind: "toggle",
			actionType: "bonus",
			activationFingerprint: expect.stringMatching(/^bonus:/),
			isToggle: true,
			isActive: false,
		}));
		expect(state.getWalkSpeed()).toBe(30);
		expect(state.getSpeedBreakdown("walk").total).toBe(30);
		expect(state.invokeItemPower(added.id, power.id)).toEqual(expect.objectContaining({ok: true, isActive: true}));
		inventory.syncItemDerivedState();
		expect(state.getWalkSpeed()).toBe(60);
		expect(state.getSpeedBreakdown("walk").total).toBe(60);
	});

	it("upgrades saved XDMG Boots' obsolete reference card without leaving a duplicate power", () => {
		const boots = items.find(it => it.name === "Boots of Speed" && it.source === "XDMG");
		const state = new CharacterSheetState();
		state.addItem({...boots, requiresAttunement: true, equipped: true, attuned: true});
		const saved = state.toJson();
		saved.inventory[0].item.itemPowers = [{
			id: "reference:boots-of-speed:bonus",
			name: "Boots of Speed Power",
			kind: "ability",
			actionType: "bonus",
			isReferenceOnly: true,
		}];
		const restored = new CharacterSheetState();
		restored.loadFromJson(saved);
		const inventory = makeInventory(restored);
		inventory.setItems([boots]);
		inventory.syncItemDerivedState();

		const itemId = restored.getItems().find(it => it.source === "XDMG" && it.name === "Boots of Speed").id;
		const powers = restored.getItemPowers().filter(power => power.itemId === itemId);
		expect(powers).toEqual([
			expect.objectContaining({kind: "toggle", effectType: "modifySpeed", isToggle: true, isActive: false}),
		]);
		expect(restored.getSpeedBreakdown("walk").total).toBe(30);
	});

	it("keeps an explicitly authored custom-item speed multiplier passive without a speed toggle", () => {
		const state = new CharacterSheetState();
		const inventory = makeInventory(state);
		inventory._addCustomItem("Swift Boots", 1, 1, {
			type: "wondrous",
			requiresAttunement: true,
			modifySpeed: {multiply: {walk: 2}},
		});
		const added = state.getItems().find(it => it.name === "Swift Boots");
		state.setItemEquipped(added.id, true);
		state.setItemAttuned(added.id, true);
		inventory.syncItemDerivedState();

		expect(state.getItemPowers().some(it => it.itemId === added.id && it.effectType === "modifySpeed")).toBe(false);
		expect(state.getWalkSpeed()).toBe(60);
		expect(state.getSpeedBreakdown("walk").total).toBe(60);
	});

	it.each([
		["Wand of Magic Missiles", "Magic Missile", 1],
		["Wand of Fireballs", "Fireball", 3],
		["Wand of Lightning Bolts", "Lightning Bolt", 3],
	])("supports variable-charge upcasting for %s", (itemName, spellName, baseLevel) => {
		const state = new CharacterSheetState();
		const wand = items.find(it => it.name === itemName && it.source === "DMG");
		const added = addActiveCatalogItem(state, wand);
		const power = state.getItemPowers().find(it => it.itemId === added.id && it.name === spellName);

		expect(power).toEqual(expect.objectContaining({
			chargesCost: 1,
			chargesCostMax: 7,
			castLevel: baseLevel,
			isVariableChargeCast: true,
		}));
		expect(state.invokeItemPower(added.id, power.id, {chargesCost: 4})).toEqual(expect.objectContaining({
			ok: true,
			chargesCost: 4,
			chargesCurrent: 3,
		}));
	});

	it("derives standing, toggleable, conditional, and critical weapon riders from catalog data", () => {
		const state = new CharacterSheetState();
		const frostBrand = addActiveCatalogItem(state, getMagicVariant("Frost Brand"));
		const flameTongue = addActiveCatalogItem(state, getMagicVariant("Flame Tongue"));
		const dragonSlayer = addActiveCatalogItem(state, getMagicVariant("Dragon Slayer"));
		const vicious = addActiveCatalogItem(state, getMagicVariant("Vicious Weapon"));

		expect(state.getEffectiveItemBonuses(frostBrand.id).damageRiders).toEqual([
			expect.objectContaining({dice: "1d6", damageType: "cold"}),
		]);

		const flamePower = state.getItemPowers().find(it => it.itemId === flameTongue.id && it.kind === "toggle");
		expect(state.getEffectiveItemBonuses(flameTongue.id).damageRiders).toHaveLength(0);
		expect(state.invokeItemPower(flameTongue.id, flamePower.id)).toEqual(expect.objectContaining({ok: true, isActive: true}));
		expect(state.getEffectiveItemBonuses(flameTongue.id).damageRiders).toEqual([
			expect.objectContaining({dice: "2d6", damageType: "fire"}),
		]);

		const dragonPower = state.getItemPowers().find(it => it.itemId === dragonSlayer.id && it.actionType === "onHit");
		expect(dragonSlayer.conditionalBonuses).toEqual([
			expect.objectContaining({damage: "3d6", creatureTypes: ["dragon"]}),
		]);
		expect(dragonPower).toEqual(expect.objectContaining({isReferenceOnly: true, isAvailable: false}));

		expect(state.getCritWeaponRiders({name: vicious.name, damageType: "slashing", sourceItem: vicious})).toEqual([
			expect.objectContaining({trigger: "nat20", damageAmount: 7, damageType: "slashing"}),
		]);
	});

	it("keeps random-table and command items honest while tracking resolvable resources", () => {
		const state = new CharacterSheetState();
		const wonder = addActiveCatalogItem(state, items.find(it => it.name === "Wand of Wonder" && it.source === "DMG"));
		const horn = addActiveCatalogItem(state, items.find(it => it.name === "Horn of Blasting" && it.source === "DMG"));
		const broom = addActiveCatalogItem(state, items.find(it => it.name === "Broom of Flying" && it.source === "DMG"));
		const wonderPowers = state.getItemPowers().filter(it => it.itemId === wonder.id);
		const hornPower = state.getItemPowers().find(it => it.itemId === horn.id);
		const broomPower = state.getItemPowers().find(it => it.itemId === broom.id);

		expect(wonderPowers).toEqual([
			expect.objectContaining({name: "Wand of Wonder Random Effect", chargesCost: 1, isReferenceOnly: false}),
		]);
		expect(state.invokeItemPower(wonder.id, wonderPowers[0].id)).toEqual(expect.objectContaining({ok: true, chargesCurrent: 6}));
		expect(hornPower).toEqual(expect.objectContaining({actionType: "action", isReferenceOnly: true}));
		expect(broomPower).toEqual(expect.objectContaining({isReferenceOnly: true}));
	});

	it("normalizes major charged and stored-use catalog families", () => {
		const state = new CharacterSheetState();
		const staff = addActiveCatalogItem(state, items.find(it => it.name === "Staff of the Magi" && it.source === "DMG"));
		const necklace = addActiveCatalogItem(state, items.find(it => it.name === "Necklace of Fireballs" && it.source === "DMG"));
		const rod = addActiveCatalogItem(state, items.find(it => it.name === "+1 Rod of the Pact Keeper" && it.source === "DMG"));

		const staffPowers = state.getItemPowers().filter(it => it.itemId === staff.id);
		expect(staffPowers.some(it => it.kind === "spell" && it.chargesCost === 7)).toBe(true);
		expect(staffPowers.some(it => it.usageType === "will")).toBe(true);
		expect(state.getItemPowers().find(it => it.itemId === necklace.id && it.name === "Fireball")).toEqual(
			expect.objectContaining({usageType: "limited", usesMax: 9}),
		);
		expect(state.getItemPowers().find(it => it.itemId === rod.id)).toEqual(
			expect.objectContaining({usageType: "daily", usesMax: 1}),
		);
	});

	it("normalizes attached-spell resource prose from multiple backup homebrew documents", () => {
		const state = new CharacterSheetState();
		const gutterang = addActiveCatalogItem(state, backupFixtures.gutterang);
		const mirror = addActiveCatalogItem(state, backupFixtures.arcaneMirror);
		const deathWard = state.getItemPowers().find(it => it.itemId === gutterang.id && it.name === "Death Ward");
		const fly = state.getItemPowers().find(it => it.itemId === gutterang.id && it.name === "Fly");
		const shield = state.getItemPowers().find(it => it.itemId === mirror.id && it.name === "Shield");

		expect(deathWard).toEqual(expect.objectContaining({chargesCost: 2, usageType: "daily", usesMax: 1}));
		expect(fly).toEqual(expect.objectContaining({chargesCost: 3, usageType: "daily", usesMax: 1}));
		expect(deathWard.usesKey).not.toBe(fly.usesKey);
		expect(shield).toEqual(expect.objectContaining({actionType: "reaction", usageType: "rest", usesMax: 1}));
	});

	it("keeps cooldown-limited structured speed from becoming an always-on homebrew bonus", () => {
		const state = new CharacterSheetState();
		const inventory = makeInventory(state);
		const wings = addCatalogItemViaInventory(state, inventory, backupFixtures.batWings);
		inventory._updateItemBonuses(state.getItems());
		const power = state.getItemPowers().find(it => it.itemId === wings.id);

		expect(state.getSpeed("fly")).toBe(0);
		expect(power).toEqual(expect.objectContaining({effectType: "modifySpeed", isReferenceOnly: true}));
	});
});

describe("Safe item-prose effects", () => {
	it("compiles a passive weapon critical threshold into the attack consumer", () => {
		const state = new CharacterSheetState();
		const item = addActiveCatalogItem(state, {
			name: "Champion's Longsword",
			source: "HB",
			type: "M",
			dmg1: "1d8",
			dmgType: "S",
			entries: ["Attack rolls made using this magic weapon can score a critical hit on a roll of 19 or 20 on the d20."],
		});

		expect(item.critThreshold).toBe(19);
		expect(item.effects).toContainEqual(expect.objectContaining({type: "weaponCritThreshold", value: 19}));
	});

	it("prefers a structured critical threshold over prose", () => {
		const state = new CharacterSheetState();
		const item = addActiveCatalogItem(state, {
			name: "Exacting Blade",
			source: "HB",
			type: "M",
			weapon: true,
			critThreshold: 18,
			entries: ["This weapon scores a critical hit on a roll of 19 or 20."],
		});

		expect(item.critThreshold).toBe(18);
		expect(item.effects.some(effect => effect.type === "weaponCritThreshold")).toBe(false);
	});

	it("applies attunement-gated maximum-HP bonuses per character level", () => {
		const state = new CharacterSheetState();
		const baselineHp = state.getMaxHp();
		const item = addActiveCatalogItem(state, {
			name: "Berserker Axe",
			source: "HB",
			reqAttune: true,
			entries: ["While you are attuned to this weapon, your hit point maximum increases by 1 for each level you have attained."],
		});

		expect(state.getMaxHp()).toBe(baselineHp + 1);
		state.setItemAttuned(item.id, false);
		expect(state.getMaxHp()).toBe(baselineHp);
	});

	it("consumes explicit flat maximum-HP item effects and caps current HP on removal", () => {
		const state = new CharacterSheetState();
		const baselineHp = state.getMaxHp();
		const item = addActiveCatalogItem(state, {
			name: "Healthy Charm",
			source: "HB",
			effects: [{type: "maxHpBonus", value: 10, name: "Health"}],
		});
		state.setCurrentHp(baselineHp + 10);

		expect(state.getMaxHp()).toBe(baselineHp + 10);
		state.setItemEquipped(item.id, false);
		expect(state.getMaxHp()).toBe(baselineHp);
		expect(state.getCurrentHp()).toBe(baselineHp);
	});

	it("applies only passive self-scoped carrying and jump multipliers", () => {
		const state = new CharacterSheetState();
		const baselineCarry = state.getCarryingCapacityBreakdown().total;
		const carryItem = addActiveCatalogItem(state, {
			name: "Minotaur Ring",
			source: "HB",
			entries: ["While wearing this ring, your carrying capacity is doubled."],
		});
		const jumpItem = addActiveCatalogItem(state, {
			name: "Leaping Boots",
			source: "HB",
			entries: ["While wearing these boots, your jump distance is doubled."],
		});

		expect(state.getCarryingCapacityBreakdown().total).toBe(baselineCarry * 2);
		expect(state.getJumpMultiplierFromStates()).toBe(2);
		state.setItemEquipped(carryItem.id, false);
		state.setItemEquipped(jumpItem.id, false);
		expect(state.getCarryingCapacityBreakdown().total).toBe(baselineCarry);
		expect(state.getJumpMultiplierFromStates()).toBe(1);
	});

	it("refuses target-facing and activated clauses", () => {
		const state = new CharacterSheetState();
		const item = addActiveCatalogItem(state, {
			name: "Ambiguous Charm",
			source: "HB",
			type: "M",
			weapon: true,
			entries: [
				"Attack rolls against the marked target score a critical hit on a roll of 19 or 20.",
				"As an action, double another creature's carrying capacity and jump distance.",
			],
		});

		expect(item.critThreshold).toBeUndefined();
		expect(item.effects.filter(effect => ["weaponCritThreshold", "carryCapacityMultiplier", "jumpMultiplier"].includes(effect.type))).toEqual([]);
	});

	it("does not treat a random table outcome as an always-on critical threshold", () => {
		const state = new CharacterSheetState();
		const item = addActiveCatalogItem(state, {
			name: "Runed Blade",
			source: "HB",
			type: "M",
			entries: [{
				type: "table",
				caption: "Random Properties",
				colLabels: ["d6", "Property"],
				rows: [["1", "This weapon scores a critical hit on a roll of 19 or 20."]],
			}],
		});

		expect(item.critThreshold).toBeUndefined();
	});
});

describe("Curated item-mechanic registry", () => {
	it("applies reusable typed templates for exact item identities", () => {
		const state = new CharacterSheetState();
		const goggles = addActiveCatalogItem(state, {
			name: "Goggles of Night",
			source: "DMG",
			entries: ["Narrative wording can change without changing the registered mechanic."],
		});
		const gloves = addActiveCatalogItem(state, {
			name: "Gloves of Thievery",
			source: "XDMG",
			entries: [],
		});
		const boots = addActiveCatalogItem(state, {
			name: "Boots of Elvenkind",
			source: "XDMG",
			entries: [],
		});

		expect(goggles.effects).toContainEqual(expect.objectContaining({type: "senseBonus:darkvision", value: 60}));
		expect(gloves.effects).toContainEqual(expect.objectContaining({type: "skill:sleightofhand", value: 5}));
		expect(boots.effects).toContainEqual(expect.objectContaining({type: "skill:stealth", advantage: true}));
		expect(state.getSenses().darkvision).toBe(60);
		expect(state.aggregateModifiers("skill:sleightofhand").bonus).toBe(5);
		expect(state.aggregateModifiers("skill:stealth").advantage).toBe(true);
	});

	it("lets explicit structured effects override the curated family default", () => {
		const state = new CharacterSheetState();
		const goggles = addActiveCatalogItem(state, {
			name: "Goggles of Night",
			source: "DMG",
			effects: [{type: "senseBonus:darkvision", value: 90, name: "Explicit Darkvision"}],
		});

		expect(goggles.effects.filter(effect => effect.type === "senseBonus:darkvision")).toEqual([
			expect.objectContaining({value: 90, name: "Explicit Darkvision"}),
		]);
		expect(state.getSenses().darkvision).toBe(90);
	});

	it("keeps source-specific conditional mechanics opt-in", () => {
		const state = new CharacterSheetState();
		addActiveCatalogItem(state, {
			name: "Boots of Elvenkind",
			source: "DMG",
			entries: [],
		});
		const aggregate = state.aggregateModifiers("skill:stealth");

		expect(aggregate.advantage).toBe(false);
		expect(aggregate.conditionalsAvailable).toContainEqual(
			expect.objectContaining({conditional: "while moving silently", advantage: true}),
		);
	});

	it("does not match an item with the same name from an unregistered source", () => {
		expect(CharacterSheetState.getItemCuratedMechanics({name: "Goggles of Night", source: "HB"})).toEqual({effects: [], powers: []});
	});
});

describe("Item-power hover previews", () => {
	const originalHover = globalThis.Renderer.hover;
	const originalEncodeForHash = globalThis.UrlUtil.encodeForHash;
	const originalSpellsPage = globalThis.UrlUtil.PG_SPELLS;
	const originalItemsPage = globalThis.UrlUtil.PG_ITEMS;
	const originalSourceUtil = globalThis.SourceUtil;
	const originalBrewUtil2 = globalThis.BrewUtil2;
	const originalPrereleaseUtil = globalThis.PrereleaseUtil;

	beforeEach(() => {
		globalThis.SourceUtil = {isSiteSource: source => ["PHB", "DMG", "XPHB"].includes(source)};
		globalThis.BrewUtil2 = {hasSourceJson: () => false};
		globalThis.PrereleaseUtil = {hasSourceJson: () => false};
	});

	afterEach(() => {
		globalThis.Renderer.hover = originalHover;
		globalThis.UrlUtil.encodeForHash = originalEncodeForHash;
		globalThis.UrlUtil.PG_SPELLS = originalSpellsPage;
		globalThis.UrlUtil.PG_ITEMS = originalItemsPage;
		globalThis.SourceUtil = originalSourceUtil;
		globalThis.BrewUtil2 = originalBrewUtil2;
		globalThis.PrereleaseUtil = originalPrereleaseUtil;
	});

	it("wires spell rows to the canonical spell hover with cast-level context", () => {
		const onMouseOver = jest.fn();
		globalThis.UrlUtil.PG_SPELLS = "spells.html";
		globalThis.UrlUtil.encodeForHash = jest.fn(value => String(value).toLowerCase().replace(/\s+/g, "-"));
		globalThis.Renderer.hover = {
			pHandleLinkMouseOver: onMouseOver,
			handleLinkMouseMove: jest.fn(),
			handleLinkMouseLeave: jest.fn(),
		};
		const element = makePreviewElement();
		const preview = CharacterSheetClassUtils.applyItemPowerPreview(element, {
			kind: "spell",
			name: "Fireball",
			spellName: "Fireball",
			spellSource: "PHB",
			castLevel: 5,
			description: "Cast Fireball from the staff.",
		});

		expect(preview).toMatchObject({isSpell: true, page: "spells.html", source: "PHB"});
		expect(element.getAttribute("data-vet-page")).toBe("spells.html");
		expect(element.getAttribute("data-vet-source")).toBe("PHB");
		expect(element.getAttribute("data-vet-hash")).toContain("fireball");
		expect(element.getAttribute("data-cast-level")).toBe("5");
		expect(element.getAttribute("aria-label")).toContain("Cast at level 5");
		expect(element.title).toContain("Cast Fireball from the staff.");
		element.listeners.get("mouseover")({type: "mouseover"});
		expect(onMouseOver).toHaveBeenCalledWith(expect.any(Object), element);
	});

	it("wires non-spell ability rows on a catalog item to the same item statblock hover the Inventory uses", () => {
		const onMouseOver = jest.fn();
		globalThis.UrlUtil.PG_ITEMS = "items.html";
		globalThis.UrlUtil.encodeForHash = jest.fn(value => String(value).toLowerCase().replace(/\s+/g, "-"));
		globalThis.Renderer.hover = {
			pHandleLinkMouseOver: onMouseOver,
			handleInlineMouseOver: jest.fn(),
			handleLinkMouseMove: jest.fn(),
			handleLinkMouseLeave: jest.fn(),
		};
		const element = makePreviewElement("button");
		const description = "Expend a charge to release a burst of thunderous force.";
		const preview = CharacterSheetClassUtils.applyItemPowerPreview(element, {
			kind: "ability",
			name: "Thunder Burst",
			itemName: "Horn of Blasting",
			itemSource: "DMG",
			description,
			chargesCost: 1,
			isReferenceOnly: true,
		});

		// A non-spell power on a catalog item hovers the parent item's statblock —
		// identical to the Inventory item name — not a bespoke inline card.
		expect(preview).toMatchObject({isSpell: false, page: "items.html", source: "DMG"});
		expect(preview.isInlineHover).toBeUndefined();
		expect(element.getAttribute("data-vet-page")).toBe("items.html");
		expect(element.getAttribute("data-vet-source")).toBe("DMG");
		expect(element.getAttribute("data-vet-hash")).toContain("horn-of-blasting");
		// No bespoke inline entry when we have a real catalog item.
		expect(element.getAttribute("data-vet-entry")).toBeUndefined();
		// Native title/ARIA stay as an accessible fallback.
		expect(element.title).toContain(description);
		expect(element.getAttribute("aria-label")).toContain(description);
		// Hovering dispatches the canonical item hover, not the inline hover.
		element.listeners.get("mouseover")({type: "mouseover"});
		expect(onMouseOver).toHaveBeenCalledWith(expect.any(Object), element);
		expect(globalThis.Renderer.hover.handleInlineMouseOver).not.toHaveBeenCalled();
	});

	it.each([
		[{name: "Custom Blade", source: "Custom", _isCustom: true, damage: "1d8 slashing", entries: ["A bespoke weapon."]}, "Custom"],
		[{name: "Source-less Blade", source: "", damage: "1d6 force"}, "empty"],
		[{name: "Imported Blade", damage: "1d4 radiant"}, "undefined"],
		[{name: "Brew-labelled Custom Blade", source: "MYBREW", _isCustom: true, bonusWeapon: 1}, "homebrew custom"],
	])("wires a %s item to inline data without a catalog mouseover", (item) => {
		const onCatalogMouseOver = jest.fn();
		const onInlineMouseOver = jest.fn();
		globalThis.Renderer.hover = {
			pHandleLinkMouseOver: onCatalogMouseOver,
			handleInlineMouseOver: onInlineMouseOver,
			handleLinkMouseMove: jest.fn(),
			handleLinkMouseLeave: jest.fn(),
		};
		const element = makePreviewElement("span");

		const preview = CharacterSheetClassUtils.applyItemHoverPreview(element, item);

		expect(preview).toMatchObject({isInlineHover: true});
		expect(element.getAttribute("data-vet-entry")).toBeDefined();
		expect(element.getAttribute("data-vet-page")).toBeUndefined();
		expect(element.getAttribute("data-vet-source")).toBeUndefined();
		element.listeners.get("mouseover")({type: "mouseover"});
		expect(onInlineMouseOver).toHaveBeenCalledWith(expect.any(Object), element, preview.entry);
		expect(onCatalogMouseOver).not.toHaveBeenCalled();
	});

	it("wires a real catalog item to the item statblock hover", () => {
		const onCatalogMouseOver = jest.fn();
		globalThis.UrlUtil.PG_ITEMS = "items.html";
		globalThis.UrlUtil.encodeForHash = jest.fn(value => String(value).toLowerCase().replace(/\s+/g, "-"));
		globalThis.Renderer.hover = {
			pHandleLinkMouseOver: onCatalogMouseOver,
			handleInlineMouseOver: jest.fn(),
			handleLinkMouseMove: jest.fn(),
			handleLinkMouseLeave: jest.fn(),
		};
		const element = makePreviewElement("span");

		const preview = CharacterSheetClassUtils.applyItemHoverPreview(element, {name: "Longsword", source: "PHB"});

		expect(preview).toMatchObject({page: "items.html", source: "PHB"});
		expect(element.getAttribute("data-vet-page")).toBe("items.html");
		expect(element.getAttribute("data-vet-entry")).toBeUndefined();
		element.listeners.get("mouseover")({type: "mouseover"});
		expect(onCatalogMouseOver).toHaveBeenCalledWith(expect.any(Object), element);
		expect(globalThis.Renderer.hover.handleInlineMouseOver).not.toHaveBeenCalled();
	});

	it("uses inline stored data for an unloaded homebrew source", () => {
		const onCatalogMouseOver = jest.fn();
		const onInlineMouseOver = jest.fn();
		globalThis.Renderer.hover = {
			pHandleLinkMouseOver: onCatalogMouseOver,
			handleInlineMouseOver: onInlineMouseOver,
			handleLinkMouseMove: jest.fn(),
			handleLinkMouseLeave: jest.fn(),
		};
		const element = makePreviewElement("span");
		const item = {
			name: "Cataclysm",
			source: "Raza",
			damage: "2d6 force",
			entries: ["Stored on Arthur Chase, but the Raza brew is not loaded."],
		};

		const preview = CharacterSheetClassUtils.applyItemHoverPreview(element, item);

		expect(preview).toMatchObject({isInlineHover: true});
		expect(element.getAttribute("data-vet-entry")).toBeDefined();
		expect(element.getAttribute("data-vet-page")).toBeUndefined();
		expect(element.getAttribute("data-vet-hash")).toBeUndefined();
		element.listeners.get("mouseover")({type: "mouseover"});
		expect(onInlineMouseOver).toHaveBeenCalled();
		expect(onCatalogMouseOver).not.toHaveBeenCalled();
	});

	it("uses the parent custom item's full data for invoke-row hovers", () => {
		const state = new CharacterSheetState();
		state.addItem({
			name: "Stormglass Blade",
			source: "Custom",
			_isCustom: true,
			damage: "1d8 lightning",
			resist: ["lightning"],
			entries: ["The blade hums before a storm."],
			itemPowers: [{
				id: "storm-burst",
				name: "Storm Burst",
				kind: "ability",
				description: "Release the stored storm.",
				isReferenceOnly: true,
			}],
		});
		const power = state.getItemPowers()[0];
		const onCatalogMouseOver = jest.fn();
		globalThis.Renderer.hover = {
			pHandleLinkMouseOver: onCatalogMouseOver,
			handleInlineMouseOver: jest.fn(),
			handleLinkMouseMove: jest.fn(),
			handleLinkMouseLeave: jest.fn(),
		};
		const element = makePreviewElement("button");

		const preview = CharacterSheetClassUtils.applyItemPowerPreview(element, power);

		expect(power.itemHoverData).toMatchObject({name: "Stormglass Blade", _isCustom: true});
		expect(preview).toMatchObject({isInlineHover: true});
		const entry = JSON.parse(element.getAttribute("data-vet-entry"));
		expect(entry.name).toBe("Stormglass Blade");
		expect(JSON.stringify(entry.entries)).toContain("1d8 lightning");
		expect(JSON.stringify(entry.entries)).toContain("The blade hums before a storm.");
		expect(onCatalogMouseOver).not.toHaveBeenCalled();
	});

	it("wires non-spell ability rows on source-less items to a rich inline-entries hover", () => {
		const onInlineMouseOver = jest.fn();
		globalThis.Renderer.hover = {
			handleInlineMouseOver: onInlineMouseOver,
			handleLinkMouseMove: jest.fn(),
			handleLinkMouseLeave: jest.fn(),
		};
		const element = makePreviewElement("button");
		const description = "Choose a creature you can see; it must succeed on a DC 17 save or be blinded until the next dawn.";
		const preview = CharacterSheetClassUtils.applyItemPowerPreview(element, {
			kind: "ability",
			name: "Blinding Radiance",
			itemName: "Gae Bolg",
			description,
			chargesCost: 2,
			isReferenceOnly: true,
		});

		expect(preview).toMatchObject({isSpell: false, isInlineHover: true});
		// No fake spell-hover data on a non-spell power.
		expect(element.getAttribute("data-vet-page")).toBeUndefined();
		// The rich inline hover carries the ability's own description + resource meta.
		const entry = JSON.parse(element.getAttribute("data-vet-entry"));
		expect(entry).toMatchObject({type: "entries", name: "Gae Bolg"});
		expect(entry.entries[0]).toBe(description);
		expect(entry.entries.join(" ")).toContain("2 charges");
		expect(entry.entries.join(" ")).toContain("Rules reference");
		// Native title/ARIA stay as an accessible fallback.
		expect(element.title).toContain(description);
		expect(element.getAttribute("aria-label")).toContain(description);
		expect(element.classList.contains("charsheet__item-power--has-preview")).toBe(true);
		// Hovering dispatches the inline hover with the built entry.
		element.listeners.get("mouseover")({type: "mouseover"});
		expect(onInlineMouseOver).toHaveBeenCalledWith(expect.any(Object), element, entry);
	});

	it("falls back to native title when no inline hover handler is available", () => {
		globalThis.Renderer.hover = {handleLinkMouseMove: jest.fn(), handleLinkMouseLeave: jest.fn()};
		const element = makePreviewElement("button");
		const description = "Expend a charge to release a burst of thunderous force.";
		const preview = CharacterSheetClassUtils.applyItemPowerPreview(element, {
			kind: "ability",
			name: "Thunder Burst",
			itemName: "Horn of Blasting",
			description,
			isReferenceOnly: true,
		});

		expect(preview).toMatchObject({isSpell: false});
		expect(preview.isInlineHover).toBeUndefined();
		expect(element.getAttribute("data-vet-entry")).toBeUndefined();
		expect(element.getAttribute("data-vet-page")).toBeUndefined();
		expect(element.title).toContain(description);
		expect(element.getAttribute("aria-label")).toContain(description);
		expect(element.classList.contains("charsheet__item-power--has-preview")).toBe(true);
	});

	it("applies the shared preview helper in Inventory, Combat, and Play Mode", () => {
		for (const file of [
			"js/charactersheet/charactersheet-inventory.js",
			"js/charactersheet/charactersheet-combat.js",
			"js/charactersheet/charactersheet-playmode.js",
		]) {
			const source = readFileSync(resolve(REPO_ROOT, file), "utf8");
			expect(source).toMatch(/CharacterSheetClassUtils\.applyItemPowerPreview\?\.\(row, power\)/);
		}
	});

	it("uses the supported e_ text option for visible Combat Item Power content", () => {
		const source = readFileSync(resolve(REPO_ROOT, "js/charactersheet/charactersheet-combat.js"), "utf8");
		const start = source.indexOf("renderCombatItemPowers ()");
		const end = source.indexOf("\n\t_createCustomAbilityElement (", start);
		const body = source.slice(start, end);

		expect(body).toContain("txt: power.name");
		expect(body).toContain("txt: meta");
		expect(body).toContain("txt: power.isToggle");
		expect(body).not.toMatch(/\btext:/);
	});
});
