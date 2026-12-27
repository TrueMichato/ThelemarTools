import {jest} from "@jest/globals";
import "./setup.js";
import "../../../js/charactersheet/charactersheet-class-utils.js";
import {CharacterSheetState} from "../../../js/charactersheet/charactersheet-state.js";
import {CharacterSheetModal} from "../../../js/charactersheet/charactersheet-modal.js";

let Rest;
const elements = [];
const routes = [["short", 60], ["long", 480]];

beforeAll(async () => {
	const createElement = globalThis.e_;
	globalThis.e_ = opts => {
		const element = createElement(opts);
		if (opts.click) element._handlers.click = opts.click;
		elements.push(element);
		return element;
	};
	Rest = (await import("../../../js/charactersheet/charactersheet-rest.js")).CharacterSheetRest;
	globalThis.e_ = createElement;
});

beforeEach(() => {
	jest.spyOn(JqueryUtil, "doToast").mockImplementation(() => {});
});

afterEach(() => {
	elements.length = 0;
	jest.restoreAllMocks();
});

function sheet () {
	const state = new CharacterSheetState();
	state.setId("rest-test");
	state.addClass({name: "Fighter", source: "PHB", level: 3, hd: {number: 1, faces: 10}});
	state.setHp(4, state.getMaxHp(), 0);
	const page = {
		_currentCharacterId: state.getId(),
		_characterLoadGeneration: 7,
		getState: () => state,
		_saveCurrentCharacter: jest.fn(async () => true),
		renderCharacter: jest.fn(),
		rollDice: jest.fn(() => 3),
	};
	page.saveCharacter = () => page._saveCurrentCharacter({isReturnStatus: true});
	const rest = Object.assign(Object.create(Rest.prototype), {_state: state, _page: page});
	return {rest, page, state};
}

async function open (rest, kind) {
	const doClose = jest.fn();
	jest.spyOn(CharacterSheetModal, "pGetShow").mockImplementationOnce(async ({cbClose}) => {
		doClose.mockImplementation(cbClose);
		return {eleModalInner: e_({}), doClose};
	});
	elements.length = 0;
	if (kind === "short") await rest._showShortRestDialog();
	else await rest._showLongRestDialog();
	const click = text => elements.find(el => el.tag === "button" && el.textContent.includes(text))._handlers.click;
	return {finish: click("Finish "), cancel: click("Cancel"), roll: kind === "short" ? click("🎲 Roll") : null, doClose};
}

const visibleText = el => typeof el === "string" ? el : [el.textContent, ...el.children.map(visibleText)].filter(Boolean).join(" ");
const savedResult = () => JqueryUtil.doToast.mock.calls.map(([{content}]) => content).find(content => content?._clazz === "charsheet__rest-result");

describe.each(routes)("%s rest", (kind, minutes) => {
	test("shows changes, exceptions and choices without promising a refill; details use literal item names", async () => {
		const {rest, state} = sheet();
		state.setSpellSlots(1, 2, 0);
		state.setPactSlots({level: 1, max: 1, current: 0});
		state.addResource({id: "pool", name: "Reserve", current: 0, max: 3, recharge: "long", shortRestRecovery: 1});
		state.addResource({id: "full", name: "Ready", current: 1, max: 1, recharge: "short"});
		state._data.inventory.push(
			{id: "bad", item: {name: "Odd <wand>", charges: 5, chargesCurrent: 2, recharge: kind === "short" ? "restShort" : "dawn", rechargeAmount: "special"}},
			{id: "roll", item: {name: "Lantern", charges: 5, chargesCurrent: 4, recharge: kind === "short" ? "restShort" : "midnight", rechargeAmount: "1d6"}},
		);
		const dialog = await open(rest, kind);
		const preview = elements.find(el => el._clazz === "charsheet__rest-preview");
		const text = visibleText(preview);
		expect(text).toContain("Will recover");
		expect(text).toContain("Pact slots");
		expect(text).toContain("Level 1 slots");
		expect(text).toContain(kind === "short" ? "Reserve 0 → 1/3" : "Reserve 0 → 3/3");
		expect(text).toContain("Already full");
		expect(text).toContain("Roll 1d6 on Finish");
		expect(text).toContain("at most +1");
		expect(text).toContain("Odd <wand>");
		expect(text).toMatch(/Unsupported formula: special/);
		expect(text).not.toMatch(/all recovered|all resources restored/i);
		expect(elements.some(el => el.textContent === "Odd <wand>" && !el.innerHTML)).toBe(true);
		dialog.cancel();
		expect(savedResult()).toBeUndefined();
	});

	test("opening twice and cancelling never repairs live grants or rolls a recharge", async () => {
		const {rest, page, state} = sheet();
		state.addClass({name: "Sorcerer", level: 20, source: "PHB"});
		state._data.resources = state._data.resources.filter(r => r.name !== "Sorcery Points");
		state._data.inventory.push(
			{id: "old-chain", item: {_isChainedFuryChain: true, name: "Expired chain"}},
			{id: "wand", item: {name: "Wand", charges: 5, chargesCurrent: 4, recharge: kind === "short" ? "restShort" : "dawn", rechargeAmount: "1d6"}},
		);
		state._data.pendingFeatureChoices.push({id: "unresolved"});
		const undo = page._lastRestSnapshot = {restType: "short"};
		const before = structuredClone(state._data);
		const refs = {...state._data};
		const random = jest.spyOn(Math, "random");
		const recharge = jest.spyOn(state, "rechargeItemCharges");
		for (let i = 0; i < 2; ++i) (await open(rest, kind)).cancel();
		expect(state._data).toEqual(before);
		for (const [key, value] of Object.entries(refs)) expect(state._data[key]).toBe(value);
		expect(page._lastRestSnapshot).toBe(undo);
		expect(page._saveCurrentCharacter).not.toHaveBeenCalled();
		expect(page.rollDice).not.toHaveBeenCalled();
		expect(random).not.toHaveBeenCalled();
		expect(recharge).not.toHaveBeenCalled();
		state.getFeatureCalculations();
		expect(state._data.inventory.some(row => row.id === "old-chain")).toBe(false);
	});

	test("inspecting Ranger choices cannot initialize a missing mode on the live character", async () => {
		const {rest, state} = sheet();
		state.addClass({name: "Ranger", source: "TGTT", level: 5, subclass: {name: "Hunter", source: "TGTT"}});
		delete state._data.huntersPrey;
		delete state._data.primalFocus;
		const before = structuredClone(state._data);
		(await open(rest, kind)).cancel();
		expect(state._data).toEqual(before);
		expect(state.getHuntersPreyOption()).toBe("colossus");
		expect(state._data.huntersPrey).toBeDefined();
	});

	test("the actual dialog recovers a partial linked feature once, standalone uses and only eligible slots", async () => {
		const {rest, state} = sheet();
		const uses = {current: 0, max: 3, recharge: "long", shortRestRecovery: 1};
		state.addFeature({id: "linked", name: "Reserve", uses});
		const pool = state._data.resources.find(row => row.featureId === "linked");
		state.setResourceCurrent(pool.id, 0);
		state._data.feats.push({id: "feat", name: "Standalone", uses: {current: 0, max: 1, recharge: "short"}});
		state.addInnateSpell({name: "Spark", source: "TST", level: 1, uses: {current: 0, max: 1}, recharge: "short"});
		state.setSpellSlots(1, 2, 0);
		state.setPactSlots({current: 0, max: 1, level: 1});
		await (await open(rest, kind)).finish();
		expect(state.getGameTimeMinutes()).toBe(minutes);
		expect(state.getPactSlots().current).toBe(1);
		expect(state.getSpellSlotsCurrent(1)).toBe(kind === "long" ? 2 : 0);
		expect(pool.current).toBe(kind === "long" ? 3 : 1);
		expect(state.getFeature("Reserve").uses.current).toBe(pool.current);
		expect(state._data.feats[0].uses.current).toBe(1);
		expect(state._data.spellcasting.innateSpells[0].uses.current).toBe(1);
		expect(await rest._onUndoRest()).toBe(true);
		expect(state.getPactSlots().current).toBe(0);
		expect(state._data.feats[0].uses.current).toBe(0);
		expect(state._data.spellcasting.innateSpells[0].uses.current).toBe(0);
	});

	test("ignores a second submission both during and after the save; Undo saves once for the same load", async () => {
		const {rest, page, state} = sheet();
		const dialog = await open(rest, kind);
		const save = Promise.withResolvers();
		page._saveCurrentCharacter.mockReturnValueOnce(save.promise);
		const first = dialog.finish();
		const duplicate = dialog.finish();
		expect(state.getGameTimeMinutes()).toBe(minutes);
		expect(rest.hasRestUndoAvailable()).toBe(false);
		save.resolve(true);
		await Promise.all([first, duplicate]);
		await dialog.finish();
		expect(state.getGameTimeMinutes()).toBe(minutes);
		expect(page._saveCurrentCharacter).toHaveBeenCalledTimes(1);
		expect(await rest._onUndoRest()).toBe(true);
		expect(state.getGameTimeMinutes()).toBe(0);
		expect(await rest._onUndoRest()).toBe(false);
		expect(page._saveCurrentCharacter.mock.calls).toEqual(Array(2).fill([{
			isReturnStatus: true, expectedCharacterId: state.getId(), expectedLoadGeneration: 7,
		}]));
	});

	test.each(["cancel", "reload", "switch", "spent die", "edit"])("refuses delayed confirmation after %s", async change => {
		const {rest, page, state} = sheet();
		const dialog = await open(rest, kind);
		dialog.roll?.();
		if (change === "cancel") dialog.cancel();
		if (change === "reload") state.loadFromJson(state.toJson());
		if (change === "switch") page._currentCharacterId = "other";
		if (change === "spent die") state.adjustHitDieCurrent("d10", -1);
		if (change === "edit") state.setCurrentHp(2);
		const before = structuredClone(state._data);
		await dialog.finish();
		expect(state.getGameTimeMinutes()).toBe(0);
		expect(state._data).toEqual(before);
		expect(page._saveCurrentCharacter).not.toHaveBeenCalled();
	});

	test.each(["generation", "same ID reload", "State replacement", "other character", "notes", "pending effect"])("Undo never touches a later %s", async change => {
		const {rest, page, state} = sheet();
		await (await open(rest, kind)).finish();
		expect(state.getGameTimeMinutes()).toBe(minutes);
		if (change === "generation") page._characterLoadGeneration++;
		if (change === "same ID reload") state.loadFromJson(state.toJson());
		if (change === "State replacement") page.getState = () => new CharacterSheetState();
		if (change === "other character") {
			state.reset();
			state.setId("other");
			page._currentCharacterId = "other";
		}
		if (change === "notes") state.setNote("backstory", "After camp");
		if (change === "pending effect") state._data._pendingZeroHpIntervention = {damage: 12};
		const before = structuredClone(state._data);
		const serialize = jest.spyOn(state, "toJson");
		expect(await rest._onUndoRest()).toBe(false);
		expect(state._data).toEqual(before);
		expect(serialize).not.toHaveBeenCalled();
		expect(page._saveCurrentCharacter).toHaveBeenCalledTimes(1);
		expect(JqueryUtil.doToast).toHaveBeenLastCalledWith(expect.objectContaining({content: expect.stringMatching(/manually/i)}));
	});

	test.each([true, false])("a later edit during save (%s) is neither rolled back nor included in Undo", async accepted => {
		const {rest, page, state} = sheet();
		const save = Promise.withResolvers();
		page._saveCurrentCharacter.mockReturnValueOnce(save.promise);
		const pending = (await open(rest, kind)).finish();
		expect(state.getGameTimeMinutes()).toBe(minutes);
		state.setNote("backstory", "Keep this");
		save.resolve(accepted);
		await pending;
		expect(await rest._onUndoRest()).toBe(false);
		expect(state.getNote("backstory")).toBe("Keep this");
		expect(page._saveCurrentCharacter).toHaveBeenCalledTimes(1);
	});

	test("a failed save after a switch cannot roll back the new character", async () => {
		const {rest, page, state} = sheet();
		const save = Promise.withResolvers();
		page._saveCurrentCharacter.mockReturnValueOnce(save.promise);
		const pending = (await open(rest, kind)).finish();
		state.reset();
		page._characterLoadGeneration++;
		state.setId("new");
		page._currentCharacterId = "new";
		const before = structuredClone(state._data);
		save.resolve(false);
		await pending;
		expect(state._data).toEqual(before);
		expect(page._saveCurrentCharacter).toHaveBeenCalledTimes(1);
		expect(page.renderCharacter).not.toHaveBeenCalled();
	});

	test.each([false, undefined])("Undo waits, refuses a duplicate and retains a safe retry on %s", async status => {
		const {rest, page, state} = sheet();
		await (await open(rest, kind)).finish();
		const save = Promise.withResolvers();
		page._saveCurrentCharacter.mockReturnValueOnce(save.promise);
		JqueryUtil.doToast.mockClear();
		const pending = rest._onUndoRest();
		expect(await rest._onUndoRest()).toBe(false);
		expect(JqueryUtil.doToast).not.toHaveBeenCalledWith(expect.objectContaining({content: expect.stringMatching(/undone/i)}));
		save.resolve(status);
		expect(await pending).toBe(false);
		expect(state.getGameTimeMinutes()).toBe(minutes);
		expect(page._saveCurrentCharacter).toHaveBeenCalledTimes(2);
		expect(await rest._onUndoRest()).toBe(true);
		expect(state.getGameTimeMinutes()).toBe(0);
	});

	test("an unconfirmed save cannot publish Undo or report completion", async () => {
		const {rest, page, state} = sheet();
		page._saveCurrentCharacter.mockResolvedValueOnce(undefined);
		const {finish, doClose} = await open(rest, kind);
		await finish();
		expect(state.getGameTimeMinutes()).toBe(0);
		expect(rest.hasRestUndoAvailable()).toBe(false);
		expect(doClose).not.toHaveBeenCalledWith(true);
		expect(JqueryUtil.doToast).not.toHaveBeenCalledWith(expect.objectContaining({type: "success"}));
	});

	test("closing during the save cancels once and never reopens the old confirmation", async () => {
		const {rest, page, state} = sheet();
		const dialog = await open(rest, kind);
		const save = Promise.withResolvers();
		page._saveCurrentCharacter.mockReturnValueOnce(save.promise);
		const pending = dialog.finish();
		dialog.doClose(false);
		save.resolve(true);
		await pending;
		await dialog.finish();
		expect(state.getGameTimeMinutes()).toBe(0);
		expect(page._saveCurrentCharacter).toHaveBeenCalledTimes(2);
		expect(rest.hasRestUndoAvailable()).toBe(false);
	});

	test("an edit while the modal opens invalidates the controls", async () => {
		const {rest, state, page} = sheet();
		const opening = Promise.withResolvers();
		const doClose = jest.fn();
		jest.spyOn(CharacterSheetModal, "pGetShow").mockReturnValueOnce(opening.promise);
		const pending = kind === "short" ? rest._showShortRestDialog() : rest._showLongRestDialog();
		state.setCurrentHp(2);
		opening.resolve({eleModalInner: e_({}), doClose});
		await pending;
		expect(doClose).toHaveBeenCalledWith(false);
		expect(elements.some(el => el.textContent.includes("Finish "))).toBe(false);
		expect(page._saveCurrentCharacter).not.toHaveBeenCalled();
	});
});

test("capture preserves a live zero-HP offer across serializer normalization and a safe Undo", async () => {
	const {rest, state, page} = sheet();
	state.setCurrentHp(0);
	const trigger = {damage: 11, hpBefore: 4, damageType: "fire", isCritical: false};
	state._data._pendingZeroHpIntervention = trigger;
	const saved = [];
	page._saveCurrentCharacter.mockImplementation(async () => {
		saved.push(state.toJson());
		return true;
	});
	const serialize = jest.spyOn(state, "toJson");
	const dialog = await open(rest, "long");
	expect(serialize).not.toHaveBeenCalled();
	await dialog.finish();
	expect(state.getCurrentHp()).toBeGreaterThan(0);
	expect(state._data._pendingZeroHpIntervention).toBeUndefined();
	expect(rest.hasRestUndoAvailable()).toBe(true);
	expect(await rest._onUndoRest()).toBe(true);
	expect(state.getCurrentHp()).toBe(0);
	expect(state._data._pendingZeroHpIntervention).toEqual(trigger);
	expect(serialize).toHaveBeenCalledTimes(2);
	expect(saved[1]).not.toHaveProperty("_pendingZeroHpIntervention");
});

test("a failed Long Rest keeps the last successful Short Rest, and a retry does not recover Hit Dice twice", async () => {
	const {rest, page, state} = sheet();
	state.adjustHitDieCurrent("d10", -3);
	await (await open(rest, "short")).finish();
	const previous = page._lastRestSnapshot;
	const dialog = await open(rest, "long");
	page._saveCurrentCharacter.mockRejectedValueOnce(new Error("Not saved"));
	await dialog.finish();
	expect(state.getGameTimeMinutes()).toBe(60);
	expect(page._lastRestSnapshot).toBe(previous);
	expect(rest.hasRestUndoAvailable()).toBe(true);
	expect(state.getHitDice()[0].current).toBe(0);
	await dialog.finish();
	expect(state.getGameTimeMinutes()).toBe(540);
	expect(state.getHitDice()[0].current).toBe(1);
	expect(await rest._onUndoRest()).toBe(true);
	expect(state.getGameTimeMinutes()).toBe(60);
	expect(state.getHitDice()[0].current).toBe(0);
	expect(await rest._onUndoRest()).toBe(false);
});

test("a hit die stays a draft until confirmation and pays once after a failed save", async () => {
	const {rest, page, state} = sheet();
	const {roll, finish} = await open(rest, "short");
	roll();
	expect(state.getCurrentHp()).toBe(4);
	expect(state.getHitDice()[0].current).toBe(3);
	page._saveCurrentCharacter.mockResolvedValueOnce(false);
	await finish();
	expect(state.getCurrentHp()).toBe(4);
	expect(state.getHitDice()[0].current).toBe(3);
	await finish();
	expect(state.getCurrentHp()).toBe(7);
	expect(state.getHitDice()[0].current).toBe(2);
	expect(page.rollDice).toHaveBeenCalledTimes(1);
});

test("depleted Pact slots alone keep Short Rest available at full HP and no Hit Dice", async () => {
	const {rest, state} = sheet();
	state.setCurrentHp(state.getMaxHp());
	state.adjustHitDieCurrent("d10", -3);
	state.setSpellSlots(1, 2, 0);
	state.setPactSlots({level: 1, max: 1, current: 0});
	const {finish} = await open(rest, "short");
	await finish();
	expect(state.getSpellSlotsCurrent(1)).toBe(0);
	expect(state.getPactSlots().current).toBe(1);
});

test("the dialog rolls a pending recharge once, even on repeated confirmation, and honors the next trigger", async () => {
	const {rest, state, page} = sheet();
	const first = {name: "Twin", charges: 5, chargesCurrent: 4, recharge: "restShort", rechargeAmount: "1d6"};
	const second = {...first, recharge: "dusk"};
	state._data.inventory.push({id: "first", item: first}, {id: "second", item: second});
	const original = RollerUtil.randomise;
	const roll = RollerUtil.randomise = jest.fn(() => 3);
	page._rollHistory = {addRoll: jest.fn()};
	try {
		const dialog = await open(rest, "short");
		expect(roll).not.toHaveBeenCalled();
		await Promise.all([dialog.finish(), dialog.finish()]);
		expect([first.chargesCurrent, second.chargesCurrent]).toEqual([5, 4]);
		expect(roll).toHaveBeenCalledTimes(1);
		const text = visibleText(savedResult());
		expect(text).toContain("Saved");
		expect(text).toMatch(/Twin.*1d6.*rolled 3.*\+1.*4 → 5\/5/);
		expect(page._rollHistory.addRoll).toHaveBeenCalledWith(expect.objectContaining({total: 1, breakdown: expect.stringContaining("[3]")}));
		const next = await open(rest, "long");
		expect(roll).toHaveBeenCalledTimes(1);
		await next.finish();
		expect([first.chargesCurrent, second.chargesCurrent]).toEqual([5, 5]);
		expect(roll).toHaveBeenCalledTimes(2);
		expect(state.getGameTimeMinutes()).toBe(540);
	} finally {
		if (original === undefined) delete RollerUtil.randomise;
		else RollerUtil.randomise = original;
	}
});

test("a rolled Hit Die remains a draft and the saved result reports only HP actually regained", async () => {
	const {rest, state, page} = sheet();
	state.setCurrentHp(state.getMaxHp() - 1);
	const previous = state.getCurrentHp();
	const dialog = await open(rest, "short");
	dialog.roll();
	const draft = elements.find(el => el._clazz === "charsheet__rest-healing-value");
	expect(draft.textContent).toContain("+1 HP");
	expect(draft.textContent).toContain(`${previous} → ${previous + 1}`);
	expect(state.getCurrentHp()).toBe(previous);
	const save = Promise.withResolvers();
	page._saveCurrentCharacter.mockReturnValueOnce(save.promise);
	const saving = dialog.finish();
	expect(savedResult()).toBeUndefined();
	save.resolve(true);
	await saving;
	const text = visibleText(savedResult());
	expect(text).toContain(`HP ${previous} → ${previous + 1}`);
	expect(text).toMatch(/d10.*3 → 2/);
	expect(text).not.toMatch(/Recovered 3 HP/);
});

test("a rolled recharge that restores zero remains visible, but a failed save records no gain", async () => {
	const {rest, state, page} = sheet();
	state._data.inventory.push({id: "wand", item: {name: "Cooling Wand", chargesCurrent: 2, charges: 5, recharge: "restShort", rechargeAmount: "1d6-3"}});
	const original = RollerUtil.randomise;
	RollerUtil.randomise = jest.fn(() => 3);
	page._rollHistory = {addRoll: jest.fn()};
	try {
		const dialog = await open(rest, "short");
		page._saveCurrentCharacter.mockResolvedValueOnce(false);
		await dialog.finish();
		expect(page._rollHistory.addRoll).not.toHaveBeenCalled();
		expect(savedResult()).toBeUndefined();
		await dialog.finish();
		expect(visibleText(savedResult())).toMatch(/Cooling Wand.*1d6-3.*rolled 3.*\+0.*2 → 2\/5/);
		expect(page._rollHistory.addRoll).toHaveBeenCalledTimes(1);
	} finally {
		if (original === undefined) delete RollerUtil.randomise;
		else RollerUtil.randomise = original;
	}
});

test("follow-up failure cannot reverse a saved rest, and follow-up edits are not owned by Undo", async () => {
	const {rest, page, state} = sheet();
	page.getMaterialsModule = () => ({
		notifyOverloadedItemsOnRest () {},
		offerShortRestRepairs () {
			state.setNote("backstory", "After the save");
			throw new Error("Repair unavailable");
		},
	});
	await (await open(rest, "short")).finish();
	expect(state.getGameTimeMinutes()).toBe(60);
	expect(JqueryUtil.doToast).toHaveBeenLastCalledWith(expect.objectContaining({type: "warning", content: expect.stringMatching(/saved/i)}));
	expect(await rest._onUndoRest()).toBe(false);
	expect(state.getNote("backstory")).toBe("After the save");
	expect(page._saveCurrentCharacter).toHaveBeenCalledTimes(1);
});

test.each(["switch", "undo", "failed save"])("a delayed scribing choice is independent of the rest: %s", async change => {
	const {rest, state, page} = sheet();
	await (await open(rest, "long")).finish();
	jest.spyOn(state, "getScribingSpellbook").mockReturnValue([{id: "first", name: "First", level: 1}]);
	jest.spyOn(state, "getScribingMemorizedSpell").mockReturnValue(null);
	jest.spyOn(state, "getScribingMaxSpellLevel").mockReturnValue(1);
	const clear = jest.spyOn(state, "clearScribingMemorizedSpell");
	jest.spyOn(CharacterSheetModal, "pGetShow").mockResolvedValueOnce({eleModalInner: e_({}), doClose: jest.fn()});
	await rest._showScribingMemorizeModal(page._lastRestSnapshot);
	const confirm = elements.find(el => el.textContent === "📖 Memorize");
	if (change === "switch") page._characterLoadGeneration++;
	if (change === "undo") expect(await rest._onUndoRest()).toBe(true);
	if (change === "failed save") page._saveCurrentCharacter.mockResolvedValueOnce(false);
	JqueryUtil.doToast.mockClear();
	await confirm._handlers.click();
	await confirm._handlers.click();
	expect(clear).toHaveBeenCalledTimes(change === "failed save" ? 1 : 0);
	expect(state.getGameTimeMinutes()).toBe(change === "undo" ? 0 : 480);
	expect(JqueryUtil.doToast).not.toHaveBeenCalledWith(expect.objectContaining({type: "success"}));
	if (change === "failed save") expect(JqueryUtil.doToast).toHaveBeenCalledWith(expect.objectContaining({content: expect.stringMatching(/follow-up was not saved/i)}));
});

test("a failed Undo cannot compensate over an edit made while it was saving", async () => {
	const {rest, page, state} = sheet();
	await (await open(rest, "long")).finish();
	const save = Promise.withResolvers();
	page._saveCurrentCharacter.mockReturnValueOnce(save.promise);
	const pending = rest._onUndoRest();
	state.setNote("backstory", "New input");
	const before = structuredClone(state._data);
	save.resolve(false);
	expect(await pending).toBe(false);
	expect(state._data).toEqual(before);
	expect(page._saveCurrentCharacter).toHaveBeenCalledTimes(2);
	expect(rest.hasRestUndoAvailable()).toBe(false);
});
