/**
 * Character Sheet — Combat-tab consumable "Use" dispatch + two-button (Bonus/Action) use (Bug 2)
 *
 * Regression coverage for two defects:
 *   (a) SILENT NO-OP: the combat consumables panel lists items via the broad `_isConsumable`
 *       (type prefix / poison / name), but `_useConsumable` used to dispatch with a STRICT
 *       `item.type === "P"`/`"SC"` check — so a Potion of Healing stored as name-matched,
 *       lowercase, or source-suffixed (`"P|DMG"`) never reached `_usePotion` and nothing happened.
 *       The fix routes every listed consumable to a use path via shared detection helpers.
 *   (b) MAX-ROLL GATING: `_usePotion` used to take the MAXIMUM whenever the global
 *       `thelemar_itemUtilization` setting was on (maxing EVERY use). The TGTT item-utilization
 *       rule instead only maxes when the item is used as an ACTION. This is now driven by a
 *       `maximize` flag threaded from the button, not the global setting.
 */

import "./setup.js";
import {jest} from "@jest/globals";

if (typeof globalThis.document === "undefined") {
	globalThis.document = {
		addEventListener () {},
		getElementById () { return null; },
		querySelector () { return null; },
		querySelectorAll () { return []; },
	};
}

if (typeof globalThis.CharacterSheetUpgrades === "undefined") {
	globalThis.CharacterSheetUpgrades = {
		isWeapon: () => false,
		isArmor: () => false,
		isShield: () => false,
		getUpgradeEffects: () => ({tags: [], notes: []}),
		getGemstoneSummary: () => "",
	};
}

import "../../../js/charactersheet/charactersheet-state.js";
import "../../../js/charactersheet/charactersheet-inventory.js";

const CharacterSheetState = globalThis.CharacterSheetState;
const CharacterSheetInventory = globalThis.CharacterSheetInventory;

function makeInventory (state) {
	const inv = new CharacterSheetInventory({getState: () => state});
	inv._page = {
		getState: () => state,
		renderCharacter: () => {},
		saveCharacter: () => {},
	};
	inv.setItems([]);
	return inv;
}

function newState () {
	const state = new CharacterSheetState();
	state.addClass({name: "Fighter", source: "PHB", level: 5});
	state.setAbilityBase("con", 14);
	// Pin a large max so healing never caps — lets us observe the exact HP delta.
	state.setHp(1, 200);
	return state;
}

/** Add a potion, return its inventory id. */
function addPotion (state, itemProps, quantity = 1) {
	state.addItem({...itemProps, quantity});
	const items = state.getItems();
	return items[items.length - 1].id;
}

// The three storage shapes that previously broke the strict dispatch: a canonical `type:"P"`,
// a NAME-matched potion with a source-suffixed `type:"P|DMG"`, and a NAME-matched potion with
// no `type` at all. All should heal via `_useConsumable`.
const POTION_SHAPES = [
	{label: "strict type:'P'", props: {name: "Potion of Healing", source: "PHB", type: "P"}},
	{label: "name-matched type:'P|DMG'", props: {name: "Potion of Healing", source: "DMG", type: "P|DMG", _isCustom: true}},
	{label: "name-matched, type undefined", props: {name: "Potion of Healing", source: "Homebrew", _isCustom: true}},
];

describe("Bug 2 — consumable detection routes every listed potion to a use path", () => {
	test.each(POTION_SHAPES)("_isConsumable + dispatch helpers accept $label", ({props}) => {
		const state = newState();
		const inv = makeInventory(state);
		const id = addPotion(state, props);
		const item = state.getItems().find(i => i.id === id);

		// Listed by the combat panel...
		expect(inv._isConsumable(item)).toBe(true);
		// ...and actually routed to the potion path (the previously-broken half).
		expect(inv._isPotionConsumable(item)).toBe(true);
		expect(inv._isScrollConsumable(item)).toBe(false);
	});

	test("getItemHealingEffect fallback still resolves 2d4+2 for a bare Potion of Healing", () => {
		const state = newState();
		const inv = makeInventory(state);
		const id = addPotion(state, {name: "Potion of Healing", source: "Homebrew", _isCustom: true});
		expect(inv).toBeDefined();
		expect(state.getItemHealingEffect(id)).toEqual({dice: "2d4+2"});
	});
});

describe("Bug 2 — _useConsumable actually heals + decrements (dispatch fix)", () => {
	test.each(POTION_SHAPES)("normal use of $label heals within [4,10] and consumes one", async ({props}) => {
		const state = newState();
		const inv = makeInventory(state);
		const id = addPotion(state, props, 2);

		const before = state.getHp().current;
		await inv._useConsumable(id);
		const after = state.getHp().current;
		const delta = after - before;

		// 2d4+2 ⇒ min 4, max 10.
		expect(delta).toBeGreaterThanOrEqual(4);
		expect(delta).toBeLessThanOrEqual(10);
		// One consumed (qty 2 → 1).
		expect(state.getItems().find(i => i.id === id).quantity).toBe(1);
	});

	describe("Inventory payment decisions", () => {
		afterEach(() => jest.restoreAllMocks());

		test("a pending confirmation cannot spend a second portion or the replacement character's stack", async () => {
			const state = newState();
			const inv = makeInventory(state);
			const id = addPotion(state, {name: "Potion of Speed", type: "P", source: "DMG"}, 2);
			inv._page.saveCharacter = jest.fn();
			const prompt = jest.spyOn(InputUiUtil, "pGetUserBoolean").mockResolvedValue(true);
			await Promise.all([inv._useConsumable(id), inv._useConsumable(id)]);
			expect(prompt).toHaveBeenCalledTimes(1);
			expect(state.getItemRaw(id).quantity).toBe(1);
			expect(inv._page.saveCharacter).toHaveBeenCalledTimes(1);

			const pending = inv._useConsumable(id);
			inv._page._characterLoadGeneration = 2;
			await pending;
			expect(state.getItemRaw(id).quantity).toBe(1);
			expect(inv._page.saveCharacter).toHaveBeenCalledTimes(1);
		});

		test("a removed scroll cannot roll on another character or consume a same-ID replacement", async () => {
			const state = newState();
			const inv = makeInventory(state);
			const id = addPotion(state, {name: "Spell Scroll", type: "SC", attachedSpells: [{name: "Test spell", level: 4}]});
			inv._page._rollSkillCheck = jest.fn(async () => ({isSuccess: true}));
			inv._page.saveCharacter = jest.fn();
			jest.spyOn(InputUiUtil, "pGetUserBoolean").mockImplementation(async () => {
				state.removeItem(id);
				state.addItem({id, name: "Other Scroll", type: "SC"});
				return true;
			});
			await inv._useConsumable(id);
			expect(state.getItemRaw(id)?.name).toBe("Other Scroll");
			expect(inv._page._rollSkillCheck).not.toHaveBeenCalled();
			expect(inv._page.saveCharacter).not.toHaveBeenCalled();
		});

		test("a capped heal reports the actual change and a rejected save without consuming twice", async () => {
			const state = newState();
			const inv = makeInventory(state);
			state.setHp(19, 20);
			const id = addPotion(state, POTION_SHAPES[0].props, 2);
			const toast = jest.spyOn(JqueryUtil, "doToast");
			inv._page.saveCharacter = jest.fn(async () => false);
			await inv._useConsumable(id, {maximize: true});
			expect(state.getCurrentHp()).toBe(20);
			expect(state.getItemRaw(id).quantity).toBe(1);
			expect(toast).toHaveBeenCalledWith(expect.objectContaining({
				type: "warning", content: expect.stringMatching(/Healed 1 HP.*2 → 1.*Not saved/i),
			}));
		});

		test("manual charges change only the selected copy and refresh Combat without spending a portion", async () => {
			const state = newState();
			const inv = makeInventory(state);
			const item = {name: "Trial Wand", charges: 3, _isCustom: true};
			const first = addPotion(state, item);
			const second = addPotion(state, item);
			inv._page.saveCharacter = jest.fn(async () => true);
			inv._page._combat = {renderCombatItemPowers: jest.fn()};
			await inv._useCharge(second);
			expect(state.getItemRaw(second)).toMatchObject({chargesCurrent: 2, quantity: 1});
			expect(state.getItemRaw(first).chargesCurrent ?? item.charges).toBe(3);
			await inv._restoreCharge(second);
			await inv._restoreCharge(second);
			expect(state.getItemRaw(second)).toMatchObject({chargesCurrent: 3, quantity: 1});
			expect(inv._page._combat.renderCombatItemPowers).toHaveBeenCalledTimes(2);
			expect(inv._page.saveCharacter).toHaveBeenCalledTimes(2);
		});

		test("a rolled recharge cannot replace a later adjustment and a fresh confirmation uses a single roll", async () => {
			const state = newState();
			const inv = makeInventory(state);
			const id = addPotion(state, {name: "Trial Wand", charges: 5, chargesCurrent: 2, recharge: "dawn", rechargeAmount: "1d6"});
			inv._page.saveCharacter = jest.fn(async () => true);
			inv._page._rollHistory = {addRoll: jest.fn()};
			const random = jest.spyOn(Math, "random").mockReturnValue(0.4);
			jest.spyOn(InputUiUtil, "pGetUserBoolean").mockImplementationOnce(async () => {
				state.setItemCharges(id, 1);
				return true;
			}).mockResolvedValue(true);
			await inv._pRechargeItemCharges(id);
			expect(state.getItemRaw(id).chargesCurrent).toBe(1);
			expect(inv._page._rollHistory.addRoll).not.toHaveBeenCalled();
			expect(inv._page.saveCharacter).not.toHaveBeenCalled();
			random.mockClear();
			await inv._pRechargeItemCharges(id);
			expect(random).toHaveBeenCalledTimes(1);
			expect(state.getItemRaw(id).chargesCurrent).toBe(4);
			expect(inv._page._rollHistory.addRoll).toHaveBeenCalledWith(expect.objectContaining({total: 3, breakdown: expect.stringContaining("[3]")}));
		});
	});

	test("R47 Bug 4 — a heal refreshes the HP display (calls page._renderHp) so the regained HP is visible", async () => {
		const state = newState();
		const inv = makeInventory(state);
		let hpRenderCalls = 0;
		inv._page._renderHp = () => { hpRenderCalls++; };
		const id = addPotion(state, {name: "Potion of Healing", source: "PHB", type: "P"}, 1);

		await inv._useConsumable(id);

		// The heal mutated state, and the UI was refreshed so it is actually visible.
		expect(hpRenderCalls).toBeGreaterThanOrEqual(1);
	});

	test("maximize (used as an action) heals the MAXIMUM (10) and consumes one", async () => {
		const state = newState();
		const inv = makeInventory(state);
		const id = addPotion(state, {name: "Potion of Healing", source: "DMG", type: "P|DMG", _isCustom: true}, 2);

		const before = state.getHp().current;
		await inv._useConsumable(id, {maximize: true});
		const delta = state.getHp().current - before;

		expect(delta).toBe(10); // 2*4 + 2
		expect(state.getItems().find(i => i.id === id).quantity).toBe(1);
	});
});

describe("Bug 2 — max is driven by the button, NOT the global setting", () => {
	test("with thelemar_itemUtilization ON, a normal (bonus-action) use still ROLLS (not always max)", async () => {
		const state = newState();
		expect(state.getSettings().thelemar_itemUtilization).toBe(true); // default ON in this fork

		const inv = makeInventory(state);
		// Big stack so we can sample many normal uses.
		const id = addPotion(state, {name: "Potion of Healing", source: "PHB", type: "P"}, 200);

		const deltas = [];
		for (let i = 0; i < 60; i++) {
			state.setHp(1, 200); // reset so nothing caps
			const before = state.getHp().current;
			await inv._useConsumable(id); // no maximize ⇒ bonus-action ⇒ roll
			deltas.push(state.getHp().current - before);
		}

		// Every roll must be in range...
		expect(Math.min(...deltas)).toBeGreaterThanOrEqual(4);
		expect(Math.max(...deltas)).toBeLessThanOrEqual(10);
		// ...and at least one must be below the max, proving the old "always max when setting on"
		// behavior is gone (P(all 60 == 10) is astronomically small).
		expect(Math.min(...deltas)).toBeLessThan(10);
	});

	test("maximize path takes max regardless of setting state", async () => {
		const state = newState();
		state.setSetting("thelemar_itemUtilization", false);
		const inv = makeInventory(state);
		const id = addPotion(state, {name: "Potion of Healing", source: "PHB", type: "P"});

		const before = state.getHp().current;
		await inv._useConsumable(id, {maximize: true});
		expect(state.getHp().current - before).toBe(10);
	});
});
