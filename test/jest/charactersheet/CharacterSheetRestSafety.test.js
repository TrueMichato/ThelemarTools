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
	const click = text => elements.find(el => el.textContent.includes(text))._handlers.click;
	return {finish: click("Finish "), cancel: click("Cancel"), roll: kind === "short" ? click("🎲 Roll") : null, doClose};
}

describe.each(routes)("%s rest", (kind, minutes) => {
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
