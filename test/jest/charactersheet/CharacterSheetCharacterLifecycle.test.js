import "./setup.js";
import {grantSheetEditor} from "./sheetControlFixture.js";
import {readFileSync} from "node:fs";
import {jest} from "@jest/globals";
import {CharacterSheetItemTransfer} from "../../../js/charactersheet/charactersheet-item-transfer.js";
import {CharacterSheetLibrary} from "../../../js/charactersheet/charactersheet-library.js";

let CharacterSheetPage;
let CharacterSheetState;
let CharacterSheetExport;
let CharacterSheetModal;
let CharacterSheetSpawner;
let CharacterSheetSpawnBuilderDriver;
let dialogElements = [];
let backend;
let restoreGlobals;
const lastIdKey = "charsheet-last-character-id";
const reopenKey = "charsheet-reopen-last-character";

const clone = value => value == null ? value : JSON.parse(JSON.stringify(value));
const deferred = () => {
	let resolve;
	const promise = new Promise(res => { resolve = res; });
	return {promise, resolve};
};
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
if (!String.prototype.escapeQuotes) {
	String.prototype.escapeQuotes = function () { return this.replace(/'/g, "&#39;").replace(/"/g, "&quot;"); };
}

function makeSelect () {
	let value = "";
	let options = [];
	return {
		get value () { return value; },
		set value (next) { value = options.some(option => option.value === next) ? next : ""; },
		get options () { return options; },
		set innerHTML (_html) { options = []; value = ""; },
		insertAdjacentHTML (_position, html) {
			const match = html.match(/<option(?: value="([^"]*)")?([^>]*)>(.*?)<\/option>/);
			options.push({value: match[1] ?? match[3], textContent: match[3], disabled: match[2].includes("disabled")});
		},
	};
}

function makePage () {
	const page = grantSheetEditor(new CharacterSheetPage());
	const reset = page._createNewCharacter.bind(page);
	page._createNewCharacter = opts => {
		reset(opts);
		if (!opts?.id) grantSheetEditor(page);
	};
	page._selCharacter = makeSelect();
	page._renderCharacter = jest.fn();
	page._updateSaveIndicator = jest.fn();
	page._reconcileClassFeatures = jest.fn(() => ({added: 0, backfilled: 0}));
	page._ensureLinguisticsSkillIfNeeded = jest.fn();
	page._applyBackgroundTheme = jest.fn();
	page._updateThemePickerSelection = jest.fn();
	page._showTab = jest.fn();
	page.switchToTab = jest.fn();
	page._builder = {resetSelections: jest.fn(), _goToStep: jest.fn()};
	return page;
}

function makeStartupPage (query = "") {
	window.location = new URL(`http://test/charactersheet.html${query}`);
	const page = makePage();
	page._pInitLoadingTip = jest.fn(async () => {});
	page._pLoadData = jest.fn(async () => {});
	for (const method of ["_installHoverNormalizationHook", "_initUi", "_initEventListeners", "_initModules", "_initItemTransferListener", "_updateTabVisibility", "_restoreActiveTab"]) {
		page[method] = jest.fn();
	}
	return page;
}

async function seed (page, {id = "a", name = "A", note = "Keep this", hp = 11} = {}) {
	const state = new CharacterSheetState();
	state.setId(id);
	state.setName(name);
	state.setNote("backstory", note);
	state.addClass({name: "Fighter", source: "PHB", level: 3, hd: {number: 1, faces: 10}});
	state.setHp(hp, state.getMaxHp(), 3);
	const record = state.toJson();
	backend.roster.push(clone(record));
	await page._pLoadCharacters();
	await page._pLoadCharacter(id);
	return clone(record);
}

async function makePlayImport (page) {
	const {CharacterSheetPlayMode} = await import("../../../js/charactersheet/charactersheet-playmode.js");
	page._export = new CharacterSheetExport(page);
	const play = new CharacterSheetPlayMode(page);
	play._ce = tag => e_({tag});
	play._makeToolBtn = () => e_({tag: "button"});
	play.render = jest.fn();
	play._logActivity = jest.fn();
	play._renderStatusTools(e_({}));
	return play;
}

beforeAll(async () => {
	const baseElement = globalThis.e_;
	globalThis.BrewUtil2 = {getLocalBrewLoadStatus: () => null};
	globalThis.PrereleaseUtil = {getLocalBrewLoadStatus: () => null};
	globalThis.DataUtil = {userDownload: jest.fn(), getCleanFilename: name => name.replace(/[^-_a-zA-Z0-9]/g, "_")};
	globalThis.e_ = opts => {
		const element = baseElement(opts);
		if (opts?.click) element.addEventListener("click", opts.click);
		dialogElements.push(element);
		return element;
	};
	globalThis.window = {
		addEventListener: jest.fn(),
		location: new URL("http://test/charactersheet.html"),
		history: {replaceState: jest.fn((_state, _title, url) => { window.location = new URL(url); })},
	};
	globalThis.document = {
		body: e_({}),
		getElementById: () => null,
		querySelector: () => null,
		querySelectorAll: () => [],
		addEventListener: jest.fn(),
	};
	({CharacterSheetState} = await import("../../../js/charactersheet/charactersheet-state.js"));
	({CharacterSheetPage} = await import("../../../js/charactersheet/charactersheet.js"));
	await import("../../../js/charactersheet/charactersheet-respec.js");
	({CharacterSheetExport} = await import("../../../js/charactersheet/charactersheet-export.js"));
	({CharacterSheetModal} = await import("../../../js/charactersheet/charactersheet-modal.js"));
	({CharacterSheetSpawner, CharacterSheetSpawnBuilderDriver} = await import("../../../js/charactersheet/charactersheet-spawn-drivers.js"));
	globalThis.e_ = baseElement;
});

beforeEach(() => {
	backend = {roster: [], sync: new Map(), async: new Map(), device: new Map()};
	window.localStorage = {
		getItem: jest.fn(key => backend.device.get(key) ?? null),
		setItem: jest.fn((key, value) => backend.device.set(key, value)),
		removeItem: jest.fn(key => backend.device.delete(key)),
	};
	dialogElements = [];
	window.location = new URL("http://test/charactersheet.html");
	const replacements = [
		[StorageUtil, "isSyncFake", jest.fn(() => false)],
		[StorageUtil, "pIsAsyncFake", jest.fn(async () => false)],
		[StorageUtil, "pGet", jest.fn(async key => clone(key === "charsheet-characters" ? backend.roster : backend.async.get(key) ?? null))],
		[StorageUtil, "pSet", jest.fn(async (key, value) => {
			if (key === "charsheet-characters") backend.roster = clone(value);
			else backend.async.set(key, clone(value));
		})],
		[StorageUtil, "syncGet", jest.fn(key => clone(backend.sync.get(key) ?? null))],
		[StorageUtil, "_syncGetPresentKeys", () => [...backend.sync.keys()]],
		[StorageUtil, "syncSet", jest.fn((key, value) => backend.sync.set(key, clone(value)))],
		[StorageUtil, "syncRemove", jest.fn(key => backend.sync.delete(key))],
		[InputUiUtil, "pGetUserBoolean", jest.fn(async () => true)],
		[InputUiUtil, "pGetUserMultipleChoice", jest.fn(async () => [])],
		[InputUiUtil, "pGetUserString", jest.fn(async () => "DELETE")],
		[JqueryUtil, "doToast", jest.fn()],
	];
	const originals = replacements.map(([target, key, value]) => {
		const original = target[key];
		target[key] = value;
		return [target, key, original];
	});
	restoreGlobals = () => originals.forEach(([target, key, value]) => { target[key] = value; });
});

afterEach(() => {
	restoreGlobals();
	jest.restoreAllMocks();
});

describe("Respec through Page storage", () => {
	const fighter = {
		name: "Fighter",
		source: "XPHB",
		hd: {number: 1, faces: 10},
		classFeatures: [],
		startingProficiencies: {skills: [{choose: {from: ["athletics", "perception"], count: 1}}]},
	};

	async function stage ({firstSave = false} = {}) {
		const page = makePage();
		page._classes = [fighter];
		page._createNewCharacter();
		const state = page.getState();
		const id = state.getId();
		state.addClass({name: "Fighter", source: "XPHB", level: 1});
		state.recordLevelChoice({level: 1, class: {name: "Fighter", source: "XPHB"}, choices: {skills: ["athletics"]}});
		state.addSkillProficiency("athletics");
		const key = state.getLevelHistoryEntry(1).decisions.find(item => item.type === "skills").semanticKey;
		state.claimProgressionOwnership("skills", "athletics", key);
		state._data.progressionOwnership.initialized = true;
		state.setCurrentHp(8);
		state.advanceGameTimeMinutes(17);
		state._data.pendingFeatureChoices = [{id: "old", featureName: "Old", kind: "skill", options: ["history"], count: 1}];
		if (!firstSave) expect(await page.saveCharacter()).toBe(true);
		const sibling = {...state.toJson(), id: "sibling"};
		backend.roster.push(clone(sibling));
		const respec = new globalThis.CharacterSheetRespec({page, state});
		const engine = respec._engine;
		respec._state = engine.begin();
		const decision = engine.manifest.decisions.find(row => row.type === "skills");
		await engine.stageGraphMutation(decision.id, ["perception"], {
			reverseParent: true,
			apply: ({state: candidate}) => respec._applyManifestSelectionMechanics(decision, ["perception"], decision.options, candidate),
		});
		expect(engine.getValidation().canApply).toBe(true);
		expect(engine.state.getSkillProficiency("perception")).toBe(1);
		expect(engine.state.getSkillProficiency("athletics")).toBe(0);
		page._renderCharacter.mockClear();
		StorageUtil.pSet.mockClear();
		StorageUtil.syncSet.mockClear();
		JqueryUtil.doToast.mockClear();
		return {page, state, id, respec, engine, key: {athletics: key, perception: decision.semanticKey}, sibling};
	}

	function checkSkills (state, skill, key) {
		const other = skill === "athletics" ? "perception" : "athletics";
		expect(state.getSkillProficiency(skill)).toBe(1);
		expect(state.getSkillProficiency(other)).toBe(0);
		expect(state.getSkillBreakdown(skill).components).toContainEqual(expect.objectContaining({type: "proficiency", value: 2}));
		expect(state._data.progressionOwnership.values.skills[skill].sources).toEqual([key[skill]]);
		expect(state.getGameTimeMinutes()).toBe(17);
		expect(state._data.pendingFeatureChoices).toContainEqual(expect.objectContaining({id: "old"}));
	}

	test.each([true, false])("Apply and Undo publish only after acceptance, once per click pair (first save: %s)", async firstSave => {
		const {page, state, respec, engine, id, key, sibling} = await stage({firstSave});
		for (const undo of [false, true]) {
			const original = clone(state._data);
			const entered = deferred();
			const finish = deferred();
			const write = StorageUtil.pSet.getMockImplementation();
			StorageUtil.pSet.mockClear().mockImplementationOnce(async (...args) => {
				entered.resolve();
				await finish.promise;
				return write(...args);
			});
			const submit = () => undo ? respec._onUndo() : respec._onApplyDraft();
			const pending = submit();
			await entered.promise;
			const duplicate = submit();
			const during = clone(state._data);
			const mirror = page._readActiveCharacterMirror(id);
			finish.resolve();
			await Promise.all([pending, duplicate]);
			expect(during).toEqual(original);
			expect(mirror).toBeNull();
			expect(StorageUtil.pSet).toHaveBeenCalledTimes(1);
			expect(page._draftCharacter).toBeNull();
			expect(backend.roster).toHaveLength(2);
			expect(backend.roster.find(row => row.id === "sibling")).toEqual(sibling);
			expect(engine.canUndo).toBe(!undo);
			const reloaded = makePage();
			reloaded._classes = [fighter];
			await reloaded._pLoadCharacter(id);
			for (const actor of [state, reloaded.getState()]) checkSkills(actor, undo ? "athletics" : "perception", key);
		}
	});

	test.each(["Apply", "Undo"])("a rejected %s keeps the same live actor and a retryable transaction", async action => {
		const {page, state, respec, engine, id, key} = await stage();
		if (action === "Undo") await engine.apply();
		const before = clone(backend.roster);
		const live = state._data;
		const draft = engine.state;
		const submit = () => action === "Undo" ? respec._onUndo() : respec._onApplyDraft();
		jest.spyOn(console, "error").mockImplementation(() => {});
		StorageUtil.pSet.mockRejectedValueOnce(new Error("Unavailable"));
		await submit();
		expect(backend.roster).toEqual(before);
		expect(page._readActiveCharacterMirror(id)).toBeNull();
		expect(state._data).toBe(live);
		expect(engine.state).toBe(draft);
		expect(engine.isDirty).toBe(action === "Apply");
		expect(engine.canUndo).toBe(action === "Undo");
		expect(JqueryUtil.doToast).toHaveBeenLastCalledWith(expect.objectContaining({type: "danger"}));
		await submit();
		checkSkills(state, action === "Apply" ? "perception" : "athletics", key);
	});

	test.each(["damage", "clock", "pending", "generation", "reload", "switch"])("Undo refuses an independent %s change", async action => {
		const {page, state, respec, engine} = await stage();
		await engine.apply();
		if (action === "damage") state.setCurrentHp(4);
		if (action === "clock") state.advanceGameTimeMinutes(1);
		if (action === "pending") state._data._pendingZeroHpIntervention = {id: "decision"};
		if (action === "generation") page._beginCharacterNavigation();
		if (action === "reload") state._data = clone(state._data);
		if (action === "switch") page._currentCharacterId = "sibling";
		const before = clone(state._data);
		const saved = clone(backend.roster);
		StorageUtil.pSet.mockClear();
		await respec._onUndo();
		expect(StorageUtil.pSet).not.toHaveBeenCalled();
		expect(backend.roster).toEqual(saved);
		expect(clone(state._data)).toEqual(before);
		expect(engine.canUndo).toBe(false);
		expect(JqueryUtil.doToast).toHaveBeenLastCalledWith(expect.objectContaining({content: expect.stringMatching(/changed.*[Uu]ndo|[Uu]ndo.*changed/)}));
	});

	test.each(["row", "rescue", "deletion", "reload", "draft"].flatMap(target => ["Apply", "Undo"].map(action => [action, target])))("%s checks %s under the Page write lock", async (action, target) => {
		const {page, state, id, engine, respec} = await stage();
		if (action === "Undo") await engine.apply();
		const replacement = clone(backend.roster[0]);
		replacement.notes.backstory = "Independent edit with identical stamp";
		const read = page._pReadCharacterRoster.bind(page);
		jest.spyOn(page, "_pReadCharacterRoster").mockImplementationOnce(() => {
			if (target === "row") backend.roster[0] = replacement;
			if (target === "rescue") page._writeActiveCharacterMirror(replacement);
			if (target === "deletion") backend.roster.shift();
			if (target === "reload") state._data = clone(state._data);
			if (target === "draft") {
				if (action === "Undo") state.setCurrentHp(4);
				else engine.state.setName("Unreviewed");
			}
			return read();
		});
		StorageUtil.pSet.mockClear();
		await (action === "Undo" ? respec._onUndo() : respec._onApplyDraft());
		expect(page._pReadCharacterRoster).toHaveBeenCalled();
		expect(StorageUtil.pSet).not.toHaveBeenCalled();
		expect(page._readActiveCharacterMirror(id)).toEqual(target === "rescue" ? replacement : null);
		if (target === "row") expect(backend.roster[0]).toEqual(replacement);
		if (target === "deletion") expect(backend.roster.some(row => row.id === id)).toBe(false);
		expect(state.getSkillProficiency("perception")).toBe(action === "Undo" ? 1 : 0);
		expect(JqueryUtil.doToast).toHaveBeenLastCalledWith(expect.objectContaining({type: "danger"}));
	});

	test.each(["Apply", "Undo"])("a display error after %s does not roll back an accepted write or invite replay", async action => {
		const {page, state, respec, engine, key} = await stage();
		if (action === "Undo") await engine.apply();
		page._renderCharacter.mockImplementationOnce(() => { throw new Error("Paint failed"); });
		await (action === "Undo" ? respec._onUndo() : respec._onApplyDraft());
		checkSkills(state, action === "Undo" ? "athletics" : "perception", key);
		expect(engine.isDirty).toBe(false);
		expect(engine.canUndo).toBe(action === "Apply");
		expect(JqueryUtil.doToast).toHaveBeenLastCalledWith(expect.objectContaining({type: "warning", content: expect.stringMatching(/refresh/i)}));
	});

	test.each(["interrupted", "accepted", "unknown", "late edit", "late rescue"])("readback distinguishes a write that was %s", async action => {
		const {page, state, id, engine, respec} = await stage();
		const write = StorageUtil.pSet.getMockImplementation();
		const rescue = {...clone(backend.roster[0]), name: "Newer rescue", _savedAt: Date.now() + 10000};
		StorageUtil.pSet.mockImplementationOnce(async (...args) => {
			if (action === "interrupted") return false;
			await write(...args);
			if (action === "late edit") {
				state.setCurrentHp(4);
				page._mirrorCurrentCharacterOnUnload();
			}
			if (action === "late rescue") page._writeActiveCharacterMirror(rescue);
			if (action === "unknown") StorageUtil.pGet.mockRejectedValueOnce(new Error("Readback unavailable"));
			throw new Error("Write interrupted");
		});
		await respec._onApplyDraft();
		const saved = clone(backend.roster);
		expect(saved[0].skillProficiencies.perception || 0).toBe(action === "interrupted" ? 0 : 1);
		expect(state.getSkillProficiency("perception")).toBe(action === "accepted" ? 1 : 0);
		expect(state.getCurrentHp()).toBe(action === "late edit" ? 4 : 8);
		expect(engine.canUndo).toBe(action === "accepted");
		expect(JqueryUtil.doToast).toHaveBeenLastCalledWith(expect.objectContaining({
			type: ["unknown", "interrupted"].includes(action) ? "danger" : "warning",
		}));
		if (!["interrupted", "accepted"].includes(action)) {
			await respec._onApplyDraft();
			expect(await page.saveCharacter()).toBe(false);
			page._mirrorCurrentCharacterOnUnload();
			expect(backend.roster).toEqual(saved);
			expect(StorageUtil.pSet).toHaveBeenCalledTimes(1);
		}
		expect(page._readActiveCharacterMirror(id)).toEqual(action === "late rescue" ? rescue : null);
	});

	test("a real first save cannot replace a colliding row, even after the library refreshes", async () => {
		const {page, state, id, respec} = await stage({firstSave: true});
		const collision = {...state.toJson(), name: "Another actor", id};
		backend.roster.push(clone(collision));
		await page._pLoadCharacters();
		await respec._onApplyDraft();
		expect(StorageUtil.pSet).not.toHaveBeenCalled();
		expect(backend.roster.find(row => row.id === id)).toEqual(collision);
		expect(page._draftCharacter.id).toBe(id);
	});

	test("the reusable Page candidate is detached; a pending zero-HP decision cannot disappear on serialization", async () => {
		const {page, state} = await stage();
		state._data._pendingZeroHpIntervention = {id: "resolve-me"};
		const context = page.getCharacterCommitContext();
		const candidate = page.createCharacterCandidate(context);
		candidate.setCurrentHp(2);
		expect(globalThis.__csState).toBe(state);
		expect(state.getCurrentHp()).toBe(8);
		await expect(page.pCommitCharacterCandidate({context, candidate, isCurrent: () => true})).rejects.toThrow(/pending zero-HP/);
		expect(state._data._pendingZeroHpIntervention).toEqual({id: "resolve-me"});
		expect(StorageUtil.pSet).not.toHaveBeenCalled();
	});
});

describe("Rest Undo through Page storage", () => {
	async function finishRest () {
		const page = makePage();
		await seed(page, {hp: 3});
		const rest = new globalThis.CharacterSheetRest(page);
		jest.spyOn(CharacterSheetModal, "pGetShow").mockResolvedValue({eleModalInner: e_({}), doClose: jest.fn()});
		await rest._showLongRestDialog();
		await dialogElements.find(el => el.textContent === "🌙 Finish Long Rest")._handlers.click();
		expect(backend.roster[0].hp.current).toBe(page.getState().getMaxHp());
		expect(backend.roster[0].hp.current).toBeGreaterThan(3);
		return {page, rest};
	}

	test("failed Undo does not leave a winning rescue copy; retry restores the saved HP on reload", async () => {
		const {page, rest} = await finishRest();
		const saved = clone(backend.roster);
		StorageUtil.pSet.mockRejectedValueOnce(new Error("IndexedDB unavailable"));
		jest.spyOn(console, "error").mockImplementation(() => {});
		expect(await rest._onUndoRest()).toBe(false);
		expect(backend.roster).toEqual(saved);
		expect(page._readActiveCharacterMirror("a")).toBeNull();
		expect(page.getState().getCurrentHp()).toBe(saved[0].hp.current);
		expect(await rest._onUndoRest()).toBe(true);
		expect(await rest._onUndoRest()).toBe(false);
		const reloaded = makePage();
		await reloaded._pLoadCharacter("a");
		expect(reloaded.getState().getCurrentHp()).toBe(3);
		expect(reloaded.getState().getGameTimeMinutes()).toBe(0);
	});

	test.each(["roster", "mirror"])("a replacement in the %s is not overwritten by Undo", async store => {
		const {page, rest} = await finishRest();
		const next = clone(backend.roster[0]);
		next.notes.backstory = "Independent edit";
		if (store === "mirror") page._writeActiveCharacterMirror({...next, _savedAt: next._savedAt + 1});
		else backend.roster[0] = next;
		const before = page._getCharacterSnapshot("a", clone(backend.roster[0]));
		const writes = StorageUtil.pSet.mock.calls.length;
		expect(await rest._onUndoRest()).toBe(false);
		expect(StorageUtil.pSet).toHaveBeenCalledTimes(writes);
		expect(page._getCharacterSnapshot("a", backend.roster[0])).toEqual(before);
		expect(page.getState().getGameTimeMinutes()).toBe(480);
	});

	test.each(["roster", "mirror"])("a queued Undo rechecks the %s inside the write lock before staging recovery", async store => {
		const {page, rest} = await finishRest();
		const saved = clone(backend.roster[0]);
		const replacement = {...saved, notes: {...saved.notes, backstory: "Another tab"}};
		const writer = page._saveCurrentCharacter.bind(page);
		const read = page._pReadCharacterRoster.bind(page);
		let readStarted;
		jest.spyOn(page, "_saveCurrentCharacter").mockImplementation(opts => {
			jest.spyOn(page, "_pReadCharacterRoster").mockImplementationOnce(() => {
				readStarted = true;
				if (store === "roster") backend.roster[0] = replacement;
				else page._writeActiveCharacterMirror(replacement);
				return read();
			});
			return writer(opts);
		});
		StorageUtil.syncSet.mockClear();
		StorageUtil.pSet.mockClear();
		expect(await rest._onUndoRest()).toBe(false);
		expect(readStarted).toBe(true);
		expect(StorageUtil.pSet).not.toHaveBeenCalled();
		expect(StorageUtil.syncSet).toHaveBeenCalledTimes(store === "roster" ? 0 : 1);
		expect(backend.roster[0]).toEqual(store === "roster" ? replacement : saved);
		expect(page._readActiveCharacterMirror("a")).toEqual(store === "mirror" ? replacement : null);
		expect(page.getState().getGameTimeMinutes()).toBe(480);
	});

	test("a queued Undo updates just the matching owner, preserving another row's in-flight edit", async () => {
		const {page, rest} = await finishRest();
		const other = {...clone(backend.roster[0]), id: "b", name: "Second"};
		backend.roster.push(clone(other));
		expect(await rest._onUndoRest()).toBe(true);
		expect(backend.roster[0].hp.current).toBe(3);
		expect(backend.roster[1]).toEqual(other);
		expect(page._readActiveCharacterMirror("a")).toBeNull();
	});

	test("a failed Undo cannot clear a later rescue or undo an edit made during IndexedDB persistence", async () => {
		const {page, rest} = await finishRest();
		jest.spyOn(console, "error").mockImplementation(() => {});
		const staged = deferred();
		const finish = deferred();
		StorageUtil.pSet.mockImplementationOnce(async () => {
			staged.resolve();
			await finish.promise;
			throw new Error("Interrupted");
		});
		const pending = rest._onUndoRest();
		await staged.promise;
		expect(page._readActiveCharacterMirror("a").hp.current).toBe(3);
		page.getState().setNote("backstory", "Keep the new draft");
		page._mirrorCurrentCharacterOnUnload();
		const newer = page._readActiveCharacterMirror("a");
		finish.resolve();
		expect(await pending).toBe(false);
		expect(page._readActiveCharacterMirror("a")).toEqual(newer);
		expect(page.getState().getNote("backstory")).toBe("Keep the new draft");
		expect(await rest._onUndoRest()).toBe(false);
	});

	test("a rejected rest cannot retry over a changed row or leave the rejected rest as a rescue", async () => {
		const page = makePage();
		await seed(page, {hp: 3});
		const rest = new globalThis.CharacterSheetRest(page);
		jest.spyOn(CharacterSheetModal, "pGetShow").mockResolvedValue({eleModalInner: e_({}), doClose: jest.fn()});
		jest.spyOn(console, "error").mockImplementation(() => {});
		await rest._showLongRestDialog();
		StorageUtil.pSet.mockClear().mockImplementationOnce(async () => {
			backend.roster[0].notes.backstory = "A newer rescue was restored";
			throw new Error("Write unavailable");
		});
		await dialogElements.find(el => el.textContent === "🌙 Finish Long Rest")._handlers.click();
		expect(backend.roster[0].notes.backstory).toBe("A newer rescue was restored");
		expect(page._readActiveCharacterMirror("a")).toBeNull();
		expect(page.getState().getGameTimeMinutes()).toBe(0);
		expect(StorageUtil.pSet).toHaveBeenCalledTimes(1);
	});

	test.each(["roster", "mirror", "unchanged"])("rollback compares the failed attempt under the write lock: %s", async target => {
		const page = makePage();
		await seed(page, {hp: 3});
		const rest = new globalThis.CharacterSheetRest(page);
		jest.spyOn(CharacterSheetModal, "pGetShow").mockResolvedValue({eleModalInner: e_({}), doClose: jest.fn()});
		jest.spyOn(console, "error").mockImplementation(() => {});
		await rest._showLongRestDialog();
		const replacement = clone(backend.roster[0]);
		replacement.notes.backstory = "Changed after preflight";
		const writer = page._saveCurrentCharacter.bind(page);
		let writes = 0;
		jest.spyOn(page, "_saveCurrentCharacter").mockImplementation(opts => {
			if (++writes === 2) {
				if (target === "mirror") page._writeActiveCharacterMirror(replacement);
				if (target === "roster") backend.roster[0] = clone(replacement);
			}
			return writer(opts);
		});
		StorageUtil.pSet.mockClear().mockRejectedValueOnce(new Error("Write unavailable"));
		await dialogElements.find(el => el.textContent === "🌙 Finish Long Rest")._handlers.click();
		expect(writes).toBe(2);
		expect(StorageUtil.pSet).toHaveBeenCalledTimes(target === "unchanged" ? 2 : 1);
		expect(page._readActiveCharacterMirror("a")).toEqual(target === "mirror" ? replacement : null);
		if (target === "roster") expect(backend.roster[0]).toEqual(replacement);
		expect(backend.roster[0].hp.current).toBe(3);
		expect(page.getState().getGameTimeMinutes()).toBe(0);
		expect(rest.hasRestUndoAvailable()).toBe(false);
	});
});

describe("device-local character reopening", () => {
	let sheet;
	let start;
	let toggle;
	let retry;
	let resume;

	beforeEach(() => {
		sheet = e_({});
		start = e_({});
		toggle = e_({});
		retry = e_({});
		retry.hidden = true;
		resume = e_({});
		start.querySelector = selector => ({
			"#charsheet-reopen-last": toggle,
			"#charsheet-retry-open": retry,
			"[data-mobile-first-run-action=\"resume\"]": resume,
			"#charsheet-resume-source": e_({}),
		})[selector];
		jest.spyOn(document, "querySelector").mockImplementation(selector => selector === ".charsheet-page" ? sheet : null);
		jest.spyOn(document, "getElementById").mockImplementation(id => ({"charsheet-first-run": start, "charsheet-reopen-last": toggle})[id]);
	});

	test("no remembered ID keeps manual Resume, even with a saved roster; opting out never saves the draft", async () => {
		backend.roster = [{id: "a", _savedAt: 1}, {id: "b", _savedAt: 2}];
		const page = makeStartupPage();
		await page.pInit();
		expect(page._elFirstRun).toBe(start);
		expect(resume.value).toBe("b");
		expect(toggle.checked).toBe(true);
		toggle.checked = false;
		toggle._handlers.change();
		expect(backend.device.get(reopenKey)).toBe("false");
		expect(StorageUtil.pSet).not.toHaveBeenCalled();
		await page._onCharacterSelect("a");
		expect(page._currentCharacterId).toBe("a");
		expect(backend.device.has(lastIdKey)).toBe(false);
		const next = makeStartupPage();
		await next.pInit();
		expect(next._elFirstRun).toBe(start);
		expect(toggle.checked).toBe(false);
		const linked = makeStartupPage("?id=b");
		await linked.pInit();
		expect(linked._currentCharacterId).toBe("b");
		const settings = e_({});
		linked._bindReopenPreference(settings);
		settings.checked = true;
		settings._handlers.change();
		expect(backend.device.get(lastIdKey)).toBe("b");
		settings.checked = false;
		settings._handlers.change();
		expect(backend.device.has(lastIdKey)).toBe(false);
		expect(linked._currentCharacterId).toBe("b");
		expect(window.location.searchParams.get("id")).toBe("b");
	});

	test.each([false, true])("Resume waits for pending writes and yields to draft input (typed: %s)", async typed => {
		const content = e_({});
		document.querySelector.mockImplementation(selector => selector === ".charsheet-page .tab-content" ? content : null);
		backend.roster = [{id: "a", name: "Saved"}];
		const page = makeStartupPage();
		await page.pInit();
		page._selCharacter.focus = jest.fn();
		const draftId = page._currentCharacterId;
		const write = deferred();
		page._editing.track(write.promise);
		resume.dataset.mobileFirstRunAction = "resume";
		const pending = start._handlers.click({target: {closest: () => resume}});
		if (typed) content._handlers.input();
		write.resolve();
		await pending;
		expect(page._currentCharacterId).toBe(typed ? draftId : "a");
		expect(page._selCharacter.value).toBe(typed ? "" : "a");
		expect(page._selCharacter.focus).toHaveBeenCalledTimes(typed ? 0 : 1);
		expect(backend.roster).toEqual([{id: "a", name: "Saved"}]);
	});

	test("closing Settings after only a browser preference change leaves the start draft pristine", async () => {
		const page = makeStartupPage();
		await page.pInit();
		const body = e_({});
		const preference = e_({});
		body.querySelector = selector => selector === "#settings-reopen-last" ? preference : e_({});
		const modal = jest.spyOn(CharacterSheetModal, "pGetShow").mockResolvedValue({eleModalInner: body});
		page._getAvailableSources = () => [];
		await page._showSettingsModal();
		preference.checked = false;
		preference._handlers.change();
		body.children[0]._handlers.change({target: preference});
		modal.mock.calls[0][0].cbClose();
		expect(toggle.checked).toBe(false);
		expect(backend.device.get(reopenKey)).toBe("false");
		expect(page._isPristineCharacterDraft()).toBe(true);
		expect(page._readActiveCharacterMirror(page._currentCharacterId)).toBeNull();
	});

	test("using A, then saving same-named B in an older tab, reopens only A without a temporary draft", async () => {
		const other = makePage();
		await seed(other, {id: "b", name: "Twin", note: "B"});
		await seed(makePage(), {name: "Twin", note: "A"});
		other._state.setNote("backstory", "Later save of B");
		await other.saveCharacter();
		expect(backend.roster[0]._savedAt).toBeGreaterThan(backend.roster[1]._savedAt || 0);
		expect([...backend.device]).toEqual([[lastIdKey, "a"]]);
		expect(backend.sync.has(lastIdKey)).toBe(false);
		const page = makeStartupPage();
		jest.spyOn(page, "_createNewCharacter");
		await page.pInit();
		expect(page._createNewCharacter).not.toHaveBeenCalled();
		expect(page._selCharacter.value).toBe("a");
		expect(window.location.searchParams.get("id")).toBe("a");
		expect(page._state.getNote("backstory")).toBe("A");
		const linked = makeStartupPage("?id=b");
		await linked.pInit();
		expect(backend.device.get(lastIdKey)).toBe("b");
		expect(linked._state.getNote("backstory")).toBe("Later save of B");
		expect(page._currentCharacterId).toBe("a");
	});

	test("a failed first save does not replace A; retry admits a defaults-only, unnamed level-zero sheet", async () => {
		jest.spyOn(console, "error").mockImplementation(() => {});
		const page = makePage();
		await seed(page);
		page._createNewCharacter();
		const id = page._currentCharacterId;
		StorageUtil.pSet.mockRejectedValueOnce(new Error("Quota"));
		expect(await page.saveCharacter()).toBe(false);
		expect(backend.device.get(lastIdKey)).toBe("a");
		expect(await page.saveCharacter()).toBe(true);
		const reopened = makeStartupPage();
		await reopened.pInit();
		expect(reopened._currentCharacterId).toBe(id);
		expect(reopened._selCharacter.value).toBe(id);
		expect(reopened._elFirstRun).toBeNull();
		expect(backend.roster).toHaveLength(2);
	});

	test("a late first write may save the previous draft but cannot change the new selection or remembered ID", async () => {
		const page = makePage();
		await seed(page);
		page._createNewCharacter();
		const savingId = page._currentCharacterId;
		const started = deferred();
		const release = deferred();
		StorageUtil.pSet.mockImplementationOnce(async (_key, data) => {
			started.resolve();
			await release.promise;
			backend.roster = clone(data);
		});
		const pending = page.saveCharacter();
		await started.promise;
		page._createNewCharacter();
		const visibleId = page._currentCharacterId;
		release.resolve();
		await pending;
		expect(backend.roster.map(c => c.id)).toEqual(["a", savingId]);
		expect(page._currentCharacterId).toBe(visibleId);
		expect(page._isPristineCharacterDraft()).toBe(true);
		expect(backend.device.get(lastIdKey)).toBe("a");
	});

	test("a preference write failure restores the real setting without turning a successful load into a storage failure", async () => {
		jest.spyOn(console, "error").mockImplementation(() => {});
		window.localStorage.setItem.mockImplementation(() => { throw new Error("Quota"); });
		const page = makeStartupPage();
		await page.pInit();
		toggle.checked = false;
		toggle._handlers.change();
		expect(toggle.checked).toBe(true);
		expect(JqueryUtil.doToast).toHaveBeenCalledWith(expect.objectContaining({content: expect.stringContaining("reopen preference")}));
		await seed(page);
		expect(page._selCharacter.value).toBe("a");
		expect(window.location.searchParams.get("id")).toBe("a");
		expect(backend.device.size).toBe(0);
		expect(StorageUtil.pSet).not.toHaveBeenCalled();
	});

	test.each(["?id=missing", "?id=", "?spawn=", "?spawnJson=", "?spawn=%7B", "?spawnJson=%7B"])("%s never substitutes the remembered character", async query => {
		await seed(makePage());
		jest.spyOn(console, "error").mockImplementation(() => {});
		const page = makeStartupPage(query);
		await page.pInit();
		expect(page._elFirstRun).toBe(start);
		expect(page._isPristineCharacterDraft()).toBe(true);
		expect(page._currentCharacterId).not.toBe("a");
		expect(backend.device.get(lastIdKey)).toBe("a");
		expect(StorageUtil.pSet).not.toHaveBeenCalled();
	});

	test.each(["deleted", "absent"])("a %s ID retires without choosing a survivor or reviving a deleted rescue", async status => {
		const page = makeStartupPage();
		backend.device.set(lastIdKey, "a");
		backend.roster = [{id: "b", name: "Survivor"}];
		if (status === "deleted") {
			backend.sync.set(page._getCharacterDeletionKey("a"), {version: 1});
			backend.sync.set(page._getActiveMirrorKey("a"), {id: "a", name: "Stale", _savedAt: 999});
		}
		await page.pInit();
		expect(page._elFirstRun).toBe(start);
		expect(page._selCharacter.value).toBe("");
		expect(backend.device.has(lastIdKey)).toBe(false);
		expect(StorageUtil.pSet).not.toHaveBeenCalled();
	});

	test.each(["roster", "mirror", "mismatched ID", "temporary", "blocked"])("%s storage failure keeps the pointer and does not open or rewrite a character", async failure => {
		jest.spyOn(console, "error").mockImplementation(() => {});
		const page = makeStartupPage();
		backend.device.set(lastIdKey, "a");
		backend.roster = [{id: "a", name: "Older"}, {id: "b", name: "Other"}];
		page._writeActiveCharacterMirror({id: "a", name: "Recovery", _savedAt: 10});
		if (failure === "mismatched ID") backend.sync.get(page._getActiveMirrorKey("a")).id = "b";
		if (failure === "roster") StorageUtil.pGet.mockRejectedValueOnce(new Error("Unavailable"));
		if (failure === "mirror") {
			StorageUtil.syncGet.mockImplementation(key => {
				if (key === page._getActiveMirrorKey("a")) throw new Error("Unreadable");
				return null;
			});
		}
		if (failure === "temporary") StorageUtil.pIsAsyncFake.mockResolvedValue(true);
		if (failure === "blocked") window.localStorage.getItem.mockImplementation(() => { throw new Error("Disabled"); });
		await page.pInit();
		if (failure === "roster") {
			expect(page._currentCharacterId).toBeNull();
			expect(page._characterRosterStatus).toBe("error");
		} else expect(page._elFirstRun).toBe(start);
		expect(backend.device.get(lastIdKey)).toBe("a");
		expect(backend.sync.get(page._getActiveMirrorKey("a")).name).toBe("Recovery");
		expect(StorageUtil.pSet).not.toHaveBeenCalled();
		if (failure === "blocked") expect(toggle.disabled).toBe(true);
		if (failure === "mirror") expect(retry).toMatchObject({hidden: false, href: "?id=a"});
	});

	test("a newer rescue with missing subclass rules stays intact, then wins on a healthy revisit", async () => {
		const page = makeStartupPage();
		const original = await seed(makePage());
		const cls = {name: "Fighter", source: "PHB"};
		const subclass = {name: "Champion", source: "TEST"};
		const rescue = {...original, name: "Latest", classes: [{...cls, level: 3, subclass}], levelHistory: [{level: 3, class: cls, choices: {subclass}}], _savedAt: 10};
		page._writeActiveCharacterMirror({...rescue, _recoveryBases: [original]});
		page._classes = [cls];
		jest.spyOn(page, "pShowMissingClassRules").mockResolvedValue();
		await page.pInit();
		expect(page.pShowMissingClassRules).toHaveBeenCalledWith(rescue, ["Fighter: Champion (TEST)"], {charId: "a"});
		expect(page._elFirstRun).toBe(start);
		expect(page._readActiveCharacterMirror("a")).toEqual({...rescue, _recoveryBases: [original]});
		expect(backend.roster).toEqual([original]);
		const next = makeStartupPage();
		next._classes = [{...cls, subclasses: [subclass]}];
		await next.pInit();
		expect(next._state.getName()).toBe("Latest");
		expect(backend.roster[0].name).toBe("Latest");
		expect(next._readActiveCharacterMirror("a")).toBeNull();
	});

	test("an edit committed before event binding survives the initial catalog wait and saves separately", async () => {
		await seed(makePage());
		const page = makeStartupPage();
		const catalog = deferred();
		page._pLoadData = () => catalog.promise;
		const field = {value: "Typed early", closest: selector => selector === ".tab-content"};
		page._renderCharacter.mockImplementation(() => { field.value = page._state.getName(); });
		let save;
		page._initEventListeners = () => {
			field.dispatchEvent = event => {
				if (event.type !== "change") return;
				page._state.setName(field.value);
				save = page.saveCharacter();
			};
		};
		const pending = page.pInit();
		sheet._handlers.change({target: field, type: "change"});
		catalog.resolve();
		await pending;
		await save;
		expect(field.value).toBe("Typed early");
		expect(backend.roster.map(row => row.name)).toEqual(["A", "Typed early"]);
		expect(backend.device.get(lastIdKey)).toBe(backend.roster[1].id);
	});

	test.each(["new", "input", "import", "library", "other tab"])("delayed automatic reopen yields to %s", async intent => {
		await seed(makePage());
		const page = makeStartupPage();
		const started = deferred();
		const release = deferred();
		page._pApplyPendingCharacterTransfers = async () => {
			started.resolve();
			await release.promise;
			return [];
		};
		const pending = page.pInit();
		await started.promise;
		const field = {value: "In progress", closest: selector => selector.includes(intent === "import" ? "#charsheet-btn-import" : ".tab-content")};
		if (intent === "new") await page._onNewCharacter();
		if (intent === "input") {
			page._renderCharacter.mockImplementation(() => { field.value = page._state.getName(); });
			await sheet._handlers.input({target: field, type: "input"});
		}
		if (intent === "import") await sheet._handlers.click({target: field, type: "click"});
		if (intent === "library") await sheet._handlers.click({target: {closest: selector => selector.includes("#charsheet-btn-characters")}, type: "click"});
		if (intent === "other tab") backend.device.set(lastIdKey, "b");
		const manualId = page._currentCharacterId;
		release.resolve();
		await pending;
		if (intent !== "other tab") expect(page._currentCharacterId).toBe(manualId);
		if (intent === "library") expect(page._isPristineCharacterDraft()).toBe(true);
		expect(page._currentCharacterId).not.toBe("a");
		expect(field.value).toBe("In progress");
		expect(backend.device.get(lastIdKey)).toBe(intent === "other tab" ? "b" : "a");
		expect(StorageUtil.pSet).not.toHaveBeenCalled();
	});
});

describe("Character library Page integration", () => {
	test("the hand-authored Sheet maps its controller and library under the site's subpath", () => {
		const html = readFileSync(new URL("../../../charactersheet.html", import.meta.url), "utf8");
		const base = "https://example.test/tools/charactersheet.html";
		const {imports} = JSON.parse(html.match(/<script type="importmap">([\s\S]+?)<\/script>/)[1]);
		const entries = new Map(Object.entries(imports).map(([key, value]) => [new URL(key, base).href, new URL(value, base)]));
		const entry = new URL(html.match(/src="([^"]*\/charactersheet\.js[^"]*)"/)[1], base);
		expect(entries.get(new URL("./js/charactersheet/charactersheet.js", base).href).href).toBe(entry.href);
		const library = entries.get(new URL("./charactersheet-library.js", entry).href);
		expect(library.pathname).toBe("/tools/js/charactersheet/charactersheet-library.js");
		expect(library.search).toBe(entry.search);
	});

	test("the controller connects a cached roster, the shared preference and external save updates for the modal lifetime only", async () => {
		const page = makePage();
		await seed(page);
		delete page._updateSaveIndicator;
		const closed = deferred();
		const render = jest.fn();
		const show = jest.spyOn(CharacterSheetLibrary, "pShow").mockResolvedValue({render, pGetResolved: () => closed.promise});
		StorageUtil.pGet.mockClear();
		const opening = page._pShowCharacterLibrary(e_({}));
		await tick();
		const {getView, pRun} = show.mock.calls[0][0];
		expect(getView().savedCharacters).toBe(page._savedCharacters);
		expect(getView().active).toMatchObject({id: "a", name: "A"});
		await pRun({action: "reopen", enabled: false});
		expect(getView().reopen).toBe(false);
		expect(backend.device.has(lastIdKey)).toBe(false);
		await pRun({action: "reopen", enabled: true});
		expect(backend.device.get(lastIdKey)).toBe("a");
		expect(StorageUtil.pGet).not.toHaveBeenCalled();
		expect(StorageUtil.pSet).not.toHaveBeenCalled();
		const save = page.saveCharacter();
		expect(getView().saveStatus).toBe("saving");
		await save;
		expect(getView().saveStatus).toBe("saved");
		expect(render).toHaveBeenCalled();
		closed.resolve([false]);
		await opening;
		render.mockClear();
		await page.saveCharacter();
		expect(render).not.toHaveBeenCalled();
	});

	test.each(["saved", "recovery"])("exports and duplicates the original %s JSON without loading it or consuming a pending transfer", async source => {
		const page = makePage();
		const active = await seed(page, {name: "Twin"});
		const record = {id: "b", name: "Twin", classes: [{name: "Lost class", source: "LOST", level: 3}], _savedAt: 5, _saveRevision: "old", future: {data: ["original"]}};
		const rescue = {...record, _savedAt: 9, _saveRevision: "new", future: {data: ["recent"]}};
		backend.roster.push(clone(record));
		if (source === "recovery") page._writeActiveCharacterMirror(rescue);
		await page._pLoadCharacters();
		const transfer = await CharacterSheetItemTransfer.pQueue({characterId: "b", item: {name: "Rope", source: "PHB", type: "G"}});
		const load = jest.spyOn(page, "_pLoadCharacter");
		const hydrate = jest.spyOn(page, "_getIsolatedCharacterTransferState");
		const {savedCharacters, recoveryCharacters} = page._getCharacterLibraryView();
		const expected = source === "recovery" ? recoveryCharacters[0] : savedCharacters[1];
		const winner = source === "recovery" ? rescue : record;
		expect(expected).toEqual(winner);
		const target = {id: "b", expected, source};
		StorageUtil.pSet.mockClear();
		DataUtil.userDownload.mockClear();
		const exported = await page._pRunCharacterLibraryCommand({...target, action: "export"});
		expect(exported.message).toContain(`${source} copy`);
		expect(DataUtil.userDownload).toHaveBeenCalledWith("Twin", winner, {isSkipAdditionalMetadata: true});
		expect(StorageUtil.pSet).not.toHaveBeenCalled();
		const duplicated = await page._pRunCharacterLibraryCommand({...target, action: "duplicate"});
		expect(duplicated.message).toContain(`${source} copy`);
		expect(backend.roster).toHaveLength(3);
		const copy = backend.roster[2];
		expect(copy).toEqual({...winner, name: "Twin (Copy)", id: expect.any(String), _savedAt: expect.any(Number), _saveRevision: expect.any(String)});
		expect(["a", "b"]).not.toContain(copy.id);
		expect(copy._saveRevision).not.toBe(winner._saveRevision);
		expect(backend.roster.slice(0, 2)).toEqual([active, record]);
		expect(backend.async.get(CharacterSheetItemTransfer.STORAGE_KEY)).toEqual([transfer]);
		expect(page._readActiveCharacterMirror("b")).toEqual(source === "recovery" ? rescue : null);
		expect(load).not.toHaveBeenCalled();
		expect(hydrate).not.toHaveBeenCalled();
		expect(page._currentCharacterId).toBe("a");
		expect(page._selCharacter.value).toBe("a");
		expect(window.location.searchParams.get("id")).toBe("a");
		expect(backend.device.get(lastIdKey)).toBe("a");
	});

	test("exposes a mirror-only first save but not a tombstoned rescue, then opens the recoverable character", async () => {
		const page = makePage();
		page._createNewCharacter();
		const saved = {id: "recover", name: "Draft", _savedAt: 55, classes: []};
		page._writeActiveCharacterMirror(saved);
		page._writeActiveCharacterMirror({...saved, id: "deleted"});
		StorageUtil.syncSet(page._getCharacterDeletionKey("deleted"), {version: 1});
		await page._pLoadCharacters();
		expect(page._getCharacterLibraryView().recoveryCharacters).toEqual([saved]);
		expect(backend.roster).toEqual([]);
		expect(await page._pRunCharacterLibraryCommand({action: "open", id: saved.id, source: "recovery", expected: saved})).toEqual({isClose: true});
		expect(page._currentCharacterId).toBe(saved.id);
		expect(backend.roster.map(c => c.id)).toEqual([saved.id]);
		expect(backend.device.get(lastIdKey)).toBe(saved.id);
	});

	test("a failed save before Open preserves the draft, and a later replacement cannot be opened under the old row", async () => {
		const page = makePage();
		const record = await seed(page);
		page._createNewCharacter();
		const draftId = page._currentCharacterId;
		page._state.setName("Keep this draft");
		jest.spyOn(console, "error").mockImplementation(() => {});
		StorageUtil.pSet.mockRejectedValueOnce(new Error("Quota exceeded"));
		const command = {action: "open", id: "a", source: "saved", expected: record};
		expect((await page._pRunCharacterLibraryCommand(command)).error).toBeTruthy();
		expect(page._currentCharacterId).toBe(draftId);
		expect(page._readActiveCharacterMirror(draftId).name).toBe("Keep this draft");
		backend.roster[0].name = "Restored later";
		expect((await page._pRunCharacterLibraryCommand(command)).error).toBeTruthy();
		expect(page._currentCharacterId).toBe(draftId);
		expect(page._state.getName()).toBe("Keep this draft");
		expect(page._savedCharacters[0].name).toBe("Restored later");
	});

	test("deleting the current library row clears only that ID and leaves a pristine draft", async () => {
		const page = makePage();
		const survivor = await seed(page, {id: "b"});
		const expected = await seed(page);
		const result = await page._pRunCharacterLibraryCommand({action: "delete", id: "a", source: "current", expected});
		expect(result.message).toContain("Deleted 1");
		expect(page._isPristineCharacterDraft()).toBe(true);
		expect(backend.roster).toEqual([survivor]);
		expect(backend.device.has(lastIdKey)).toBe(false);
		expect(window.location.searchParams.has("id")).toBe(false);
	});
});

describe("CharacterSheetPage real character lifecycle", () => {
	test("a downloaded but unmerged class cannot replace the current sheet, consume transfers or rewrite the winning rescue", async () => {
		const page = makePage();
		page._classes = [{name: "Fighter", source: "PHB"}];
		await seed(page);
		const original = {id: "b", name: "Other", classes: [{name: "Fighter", source: "TGTT", level: 3}], _savedAt: 1};
		const rescue = {...original, _savedAt: 2, name: "Rescued", levelHistory: [{level: 1, choices: {raceUserChoices: {skill: "Arcana"}}}]};
		backend.roster.push(clone(original));
		page._writeActiveCharacterMirror({...rescue, _recoveryBases: [original]});
		const transfer = await CharacterSheetItemTransfer.pQueue({characterId: "b", item: {name: "Rope", source: "PHB", type: "G"}});
		await page._pLoadCharacters();
		const status = {processing: "failed", loaded: [{sources: ["TGTT"]}], failed: []};
		jest.spyOn(BrewUtil2, "getLocalBrewLoadStatus").mockReturnValue(status);
		const body = e_({});
		jest.spyOn(CharacterSheetModal, "pGetShow").mockResolvedValue({eleModalInner: body, doClose: jest.fn()});
		const stage = jest.spyOn(page, "_getIsolatedCharacterTransferState");
		page._reconcileClassFeatures.mockClear();
		page._selCharacter.value = "b";
		await page._onCharacterSelect();
		page._mirrorCurrentCharacterOnUnload();
		expect(page._selCharacter.value).toBe("a");
		expect(page._currentCharacterId).toBe("a");
		expect(window.location.searchParams.get("id")).toBe("a");
		expect(page._state.getName()).toBe("A");
		expect(body.children.map(el => el.textContent).join(" ")).toMatch(/Fighter.*TGTT/);
		dialogElements.find(el => el.textContent === "Download original JSON").click();
		expect(DataUtil.userDownload).toHaveBeenCalledWith(expect.any(String), rescue, {isSkipAdditionalMetadata: true});

		// Retrying downloads, even a later successful merge, does not replace the page's catalog.
		status.processing = "merged";
		await expect(page._pLoadCharacter("b")).resolves.toBe(false);
		expect(stage).not.toHaveBeenCalled();
		expect(backend.async.get(CharacterSheetItemTransfer.STORAGE_KEY)).toEqual([transfer]);
		expect(page._reconcileClassFeatures).not.toHaveBeenCalled();
		expect(backend.roster[1]).toEqual(original);
		expect(page._readActiveCharacterMirror("b")).toEqual({...rescue, _recoveryBases: [original]});

		page._classes.push({name: "Fighter", source: "TGTT"});
		await page._onCharacterSelect("b");
		expect(page._state.getName()).toBe("Rescued");
		expect(backend.roster[1].inventory).toMatchObject([{item: {name: "Rope", source: "PHB"}, quantity: 1}]);
		expect(backend.async.get(CharacterSheetItemTransfer.STORAGE_KEY)).toEqual([]);
		expect(page._reconcileClassFeatures).toHaveBeenCalledTimes(1);
		expect(backend.roster[1].name).toBe("Rescued");
		expect(page._readActiveCharacterMirror("b")).toBeNull();
	});

	test("only a current, corroborated subclass on the chosen parent counts, even with a skipped index", async () => {
		const page = makePage();
		const cls = {name: "Fighter", source: "PHB"};
		const subclass = {name: "Champion", source: "EXTRA"};
		page._classes = [
			{...cls, subclasses: [{...subclass, source: "PHB"}]},
			{name: "Other", source: "EXTRA", subclasses: [subclass]},
		];
		const record = {id: "b", name: "Hero", classes: [{...cls, level: 3, subclass}], levelHistory: [{level: 3, class: cls, choices: {subclass}}]};
		backend.roster.push(clone(record));
		jest.spyOn(CharacterSheetModal, "pGetShow").mockResolvedValue({eleModalInner: e_({}), doClose: jest.fn()});
		await expect(page._pLoadCharacter("b")).resolves.toBe(false);
		expect(page._currentCharacterId).toBeNull();
		expect(backend.roster).toEqual([record]);
		expect(backend.sync.size).toBe(0);
		await page._onNewCharacter();
		page._state.setName("Separate draft");
		expect(await page.saveCharacter()).toBe(true);
		expect(backend.roster).toEqual([record, expect.objectContaining({name: "Separate draft", classes: []})]);
		page._classes[0].subclasses.push({...subclass, _copy: {name: "Champion", source: "PHB"}});
		await expect(page._pLoadCharacter("b")).resolves.toBe(false);
		expect(page._state.getName()).toBe("Separate draft");
		page._classes[0].subclasses.pop();
		page._classes[0].subclasses.push(subclass);
		await page._pLoadCharacter("b");
		expect(page._state.getClasses()[0].subclass).toEqual(subclass);
	});

	test("a saved PHB Cleric with Life in the name field reconciles the level-one domain, not the XPHB adaptation", async () => {
		const page = makePage();
		const catalog = JSON.parse(readFileSync("data/class/class-cleric.json", "utf8"));
		const cls = {name: "Cleric", source: "PHB"};
		const subclass = {name: "Life", source: "PHB"};
		const record = {id: "life", name: "Dawn", classes: [{...cls, level: 1, subclass}], levelHistory: [{level: 1, class: cls, choices: {subclass}}]};
		backend.roster.push(clone(record));
		const subclasses = catalog.subclass.filter(sc => sc.shortName === "Life").reverse();
		page._classes = [{...catalog.class.find(c => c.source === "PHB"), subclasses}];
		page._classFeatures = catalog.classFeature;
		page._subclassFeatures = catalog.subclassFeature;
		delete page._reconcileClassFeatures;
		jest.spyOn(page, "pShowMissingClassRules").mockResolvedValue();
		await page._pLoadCharacter(record.id);
		expect(page._state.getName()).toBe("Dawn");
		expect(page._state.getFeatures()).toContainEqual(expect.objectContaining({name: "Disciple of Life", level: 1, subclassSource: "PHB"}));
		expect(await page.saveCharacter()).toBe(true);
		expect(backend.roster[0].classes[0].subclass).toEqual(subclass);
		expect(page.pShowMissingClassRules).not.toHaveBeenCalled();
	});

	test("a homebrew class can persist an exact official subclass alongside its compatibility copy", async () => {
		const page = makePage();
		const cls = {name: "Warlock", source: "TGTT"};
		const subclass = {name: "The Fiend", shortName: "Fiend", source: "PHB"};
		const record = {id: "fiend", name: "Ash", classes: [{...cls, level: 3, subclass}], levelHistory: [{level: 3, class: cls, choices: {subclass}}]};
		const catalog = JSON.parse(readFileSync("data/class/class-warlock.json", "utf8"));
		const subclasses = catalog.subclass.filter(sc => sc.name === subclass.name && sc.source === subclass.source).reverse();
		page._classes = [{...cls, subclasses}];
		backend.roster.push(clone(record));
		jest.spyOn(page, "pShowMissingClassRules").mockResolvedValue();
		await page._pLoadCharacter(record.id);
		expect(page._state.getName()).toBe("Ash");
		page._state.setNote("backstory", "Return to town");
		expect(await page.saveCharacter()).toBe(true);
		expect(backend.roster[0].classes[0].subclass).toEqual(subclass);
		expect(page.pShowMissingClassRules).not.toHaveBeenCalled();
	});

	test("a short name cannot borrow another parent, edition, unresolved copy or ambiguous definition", () => {
		const page = makePage();
		const cls = {name: "Cleric", source: "PHB"};
		const subclass = {name: "Life", source: "PHB"};
		const life = {name: "Life Domain", shortName: "Life", source: "PHB", className: "Cleric", classSource: "PHB"};
		const record = {classes: [{...cls, level: 1, subclass}], levelHistory: [{level: 1, class: cls, choices: {subclass: {shortName: "Life", source: "PHB"}}}]};
		for (const subclasses of [
			[{...life, className: "Other"}],
			[{...life, classSource: "XPHB"}],
			[{...life, source: "XPHB"}],
			[{...life, _copy: {name: "Missing"}}],
			[life, {...life, name: "Other Life Domain"}],
		]) {
			page._classes = [{...cls, subclasses}, {name: "Other", source: "PHB", subclasses: [life]}];
			expect(page.getMissingClassRules(record)).toEqual(["Cleric: Life (PHB)"]);
		}
	});

	test.each(["subclassSource", "source"])("a legacy subclass restored from an owned feature's %s is checked before opening or replacing", async sourceKey => {
		const page = makePage();
		const original = await seed(page);
		const before = page._state.toJson();
		const cls = {name: "Fighter", source: "PHB"};
		const subclass = {name: "Champion", shortName: "Champion", source: "XQ"};
		const feature = {name: "Improved Critical", level: 3, isSubclassFeature: true, className: cls.name, classSource: cls.source, subclassName: subclass.name, subclassShortName: subclass.shortName, [sourceKey]: subclass.source};
		const record = {id: "b", name: "Legacy", classes: [{...cls, level: 3, subclass: null}], features: [feature]};
		backend.roster.push(clone(record));
		page._classes = [{...cls, subclasses: [{...subclass, source: "PHB"}]}];
		const show = jest.spyOn(page, "pShowMissingClassRules").mockResolvedValue();
		const load = jest.spyOn(CharacterSheetState.prototype, "loadFromJson");
		await expect(page._pLoadCharacter("b")).resolves.toBe(false);
		await expect(new CharacterSheetExport(page)._importCharacterData(record, {replaceExisting: true})).resolves.toBeNull();
		expect(show).toHaveBeenLastCalledWith(record, ["Fighter: Champion (XQ)"]);
		expect(load).not.toHaveBeenCalled();
		expect(page._state.toJson()).toEqual(before);
		expect(backend.roster).toEqual([original, record]);
		expect(backend.sync.size).toBe(0);
		expect(page.getMissingClassRules({...record, features: [], levelHistory: [{level: 3, class: cls, choices: {subclass}}]})).toEqual([]);
		expect(page.getMissingClassRules({...record, features: [feature, {...feature, subclassShortName: "Knight"}]})).toEqual([]);
		page._classes[0].subclasses.push(subclass);
		await page._pLoadCharacter("b");
		expect(page._state.getClasses()[0].subclass).toEqual(subclass);
		expect(await page.saveCharacter()).toBe(true);
	});

	test("unrelated failures do not block saved manual, historical or resolved choices", async () => {
		const page = makePage();
		page._classes = [{name: "Fighter", source: "PHB", subclasses: [{name: "Champion", source: "PHB"}]}];
		jest.spyOn(PrereleaseUtil, "getLocalBrewLoadStatus").mockReturnValue({processing: "failed", loaded: [{sources: ["OTHER"]}], failed: [{url: "old.json"}]});
		for (const classes of [
			[],
			[{name: "Unpublished"}],
			[{name: "Old", source: "OLD"}],
			[{name: "Fighter", source: "Custom"}],
			[{name: "Former", source: "OTHER", isManual: true}],
			[{name: "Fighter", source: "PHB", subclass: {name: "Champion", source: "PHB"}}],
		]) {
			const record = {id: "a", name: "Manual", classes: classes.map(c => ({...c, level: 1})), levelHistory: [{level: 1, class: {name: "Former", source: "OTHER"}}]};
			backend.roster = [clone(record)];
			await expect(page._pLoadCharacter("a")).resolves.toBeUndefined();
			expect(await page.saveCharacter()).toBe(true);
			expect(backend.roster[0].classes).toMatchObject(record.classes);
		}
	});

	test.each([false, true])("a missing prerelease subclass rejects import before deserialization (replace: %s)", async replaceExisting => {
		const page = makePage();
		const original = await seed(page);
		page._classes = [{name: "Fighter", source: "PHB", subclasses: []}];
		jest.spyOn(PrereleaseUtil, "getLocalBrewLoadStatus").mockReturnValue({processing: "pending", loaded: [{sources: ["UA"]}], failed: []});
		const exporter = new CharacterSheetExport(page);
		const data = {...original, name: "Do not overwrite", classes: [{...original.classes[0], subclass: {name: "Knight", source: "UA"}}]};
		jest.spyOn(CharacterSheetModal, "pGetShow").mockResolvedValue({eleModalInner: e_({}), doClose: jest.fn()});
		const load = jest.spyOn(CharacterSheetState.prototype, "loadFromJson");
		await expect(exporter._importCharacterData({character: data}, {replaceExisting})).resolves.toBeNull();
		expect(load).not.toHaveBeenCalled();
		expect(page._state.getName()).toBe("A");
		expect(backend.roster).toEqual([original]);
		expect(backend.sync.size).toBe(0);
	});

	test.each([
		["flat", data => data],
		["character-wrapped", data => ({character: data})],
		["versioned", data => ({version: 1, data})],
	])("Play Mode guards the %s character before unload and allows retry when the rules return", async (_format, wrap) => {
		const page = makePage();
		const original = await seed(page);
		const before = page._state.toJson();
		const cls = {name: "Fighter", source: "PHB"};
		const subclass = {name: "Champion", source: "XQ"};
		const data = {id: "foreign", name: "Imported", classes: [{...cls, level: 3, subclass}], levelHistory: [{level: 3, class: cls, choices: {subclass}}]};
		page._classes = [{...cls, subclasses: [{...subclass, source: "PHB"}]}];
		const show = jest.spyOn(page, "pShowMissingClassRules").mockResolvedValue();
		const load = jest.spyOn(page._state, "loadFromJson");
		const play = await makePlayImport(page);
		const input = play._elImportInput;
		input.files = [{name: "hero.json", text: async () => JSON.stringify(wrap(data))}];
		input.value = "hero.json";
		await input._handlers.change({target: input});
		expect(show).toHaveBeenCalledWith(data, ["Fighter: Champion (XQ)"]);
		expect(load).not.toHaveBeenCalled();
		expect(page._state.toJson()).toEqual(before);
		expect(backend.roster).toEqual([original]);
		expect(backend.sync.size).toBe(0);
		expect(input.value).toBe("");
		expect(play.render).not.toHaveBeenCalled();
		expect(play._logActivity).not.toHaveBeenCalled();
		expect(JqueryUtil.doToast).not.toHaveBeenCalledWith(expect.objectContaining({type: "success"}));

		page._mirrorCurrentCharacterOnUnload();
		const reopened = makePage();
		reopened._classes = page._classes;
		await reopened._pLoadCharacter(original.id);
		const survivor = {id: original.id, name: original.name, classes: original.classes, hp: original.hp, notes: original.notes};
		expect(reopened._state.toJson()).toMatchObject(survivor);
		expect(backend.roster).toMatchObject([survivor]);

		page._classes[0].subclasses.push(subclass);
		input.value = "hero.json";
		await input._handlers.change({target: input});
		expect(page._state.getName()).toBe("Imported");
		expect(page._state.getClasses()[0].subclass).toEqual(subclass);
		expect(backend.roster).toMatchObject([{id: original.id, name: "Imported", classes: [{subclass}]}]);
		expect(input.value).toBe("");
		expect(play.render).toHaveBeenCalledTimes(1);
		expect(play._logActivity).toHaveBeenCalledTimes(1);
		expect(JqueryUtil.doToast).toHaveBeenCalledWith(expect.objectContaining({type: "success"}));
	});

	test("Play Mode also blocks missing parent rules before touching the active character", async () => {
		const page = makePage();
		const original = await seed(page);
		page._classes = [{name: "Fighter", source: "PHB"}];
		const cls = {name: "Fighter", source: "TGTT"};
		const data = {name: "Imported", classes: [{...cls, level: 1}], levelHistory: [{level: 1, class: cls}]};
		const show = jest.spyOn(page, "pShowMissingClassRules").mockResolvedValue();
		const input = (await makePlayImport(page))._elImportInput;
		input.files = [{name: "hero.json", text: async () => JSON.stringify(data)}];
		await input._handlers.change({target: input});
		expect(show).toHaveBeenCalledWith(data, ["Fighter (TGTT)"]);
		expect(page._state.getName()).toBe(original.name);
		expect(backend.roster).toEqual([original]);
	});

	test("malformed imports never replace a saved character or leave a blank rescue in Play Mode", async () => {
		const page = makePage();
		const original = await seed(page);
		const before = page._state.toJson();
		const play = await makePlayImport(page);
		const input = play._elImportInput;
		const load = jest.spyOn(page._state, "loadFromJson");
		for (const data of [{}, {race: true}, {character: {}}, {name: "Envelope", character: null}, {version: 1, data: []}, {name: "Broken", classes: [null]}, {name: "Broken migration", features: [null]}]) {
			input.files = [{name: "bad.json", text: async () => JSON.stringify(data)}];
			input.value = "bad.json";
			await input._handlers.change({target: input});
			expect(input.value).toBe("");
			expect(JqueryUtil.doToast).toHaveBeenLastCalledWith(expect.objectContaining({type: "danger"}));
			await expect(page._export._importCharacterData(data, {replaceExisting: true})).rejects.toThrow();
		}
		expect(load).not.toHaveBeenCalled();
		expect(play._logActivity).not.toHaveBeenCalled();
		expect(page._state.toJson()).toEqual(before);
		expect(backend.roster).toEqual([original]);
		expect(backend.sync.size).toBe(0);
	});

	test("loss of an active class definition blocks live transfers, saves and unload mirroring until restored", async () => {
		const page = makePage();
		const cls = {name: "Fighter", source: "PHB"};
		page._classes = [cls];
		const original = await seed(page);
		page._state.setNote("backstory", "Edited");
		page._state.addFeature({name: "Second Wind", className: cls.name, classSource: cls.source, level: 1});
		page._classes = [{name: "Fighter", source: "XPHB"}];
		const apply = jest.spyOn(page, "_pApplyPendingCharacterTransfers");
		await page._pApplyLiveCharacterTransfers();
		expect(apply).not.toHaveBeenCalled();
		expect(await page.saveCharacter()).toBe(false);
		expect(page._updateSaveIndicator).toHaveBeenLastCalledWith("error");
		page._mirrorCurrentCharacterOnUnload();
		expect(backend.roster).toEqual([original]);
		expect(backend.sync.size).toBe(0);
		page._classes = [cls];
		expect(await page.saveCharacter()).toBe(true);
		expect(backend.roster[0].notes.backstory).toBe("Edited");
	});

	test.each(["pristine", "edited", "failed"])("Spawner entry preserves the previous %s draft without accidental admission or failure reset", async mode => {
		const page = makePage();
		await page._pLoadCharacters();
		page._classes = [{name: "Fighter", source: "PHB", hd: {number: 1, faces: 10}}];
		page._createNewCharacter();
		const previousId = page._currentCharacterId;
		if (mode !== "pristine") page._state.setNote("backstory", "Keep the previous draft");
		const build = jest.spyOn(CharacterSheetSpawnBuilderDriver.prototype, "run").mockImplementation(async function () {
			this._page._state.setName("Spawned");
			this._page._state.addClass({name: "Fighter", source: "PHB", level: 1, hd: {number: 1, faces: 10}});
			await this._page.saveCharacter();
			return null;
		});
		if (mode === "failed") StorageUtil.pSet.mockRejectedValue(new Error("Roster unavailable"));
		const spawn = new CharacterSheetSpawner(page).spawn("fighter/1", {seed: "lifecycle-entry"});
		if (mode === "failed") {
			await expect(spawn).rejects.toThrow(/previous character/i);
			expect(build).not.toHaveBeenCalled();
			expect(page._currentCharacterId).toBe(previousId);
			expect(page._state.getNote("backstory")).toBe("Keep the previous draft");
			expect(backend.roster).toEqual([]);
			expect(page._readActiveCharacterMirror(previousId).notes.backstory).toBe("Keep the previous draft");
			return;
		}
		await spawn;
		expect(backend.roster.filter(record => record.name === "Spawned")).toHaveLength(1);
		expect(backend.roster).toHaveLength(mode === "pristine" ? 1 : 2);
		if (mode === "edited") expect(backend.roster.find(record => record.id === previousId).notes.backstory).toBe("Keep the previous draft");
		else expect(backend.roster.some(record => record.id === previousId)).toBe(false);
	});

	test("repeated New and empty-option selection do not admit untouched drafts", async () => {
		const page = makePage();
		await page._pLoadCharacters();
		for (let i = 0; i < 3; ++i) {
			await page._onNewCharacter();
			page._selCharacter.value = "";
			await page._onCharacterSelect();
		}
		expect(backend.roster).toEqual([]);
		expect(backend.sync.size).toBe(0);
		expect(page._selCharacter.options.filter(option => !option.disabled)).toHaveLength(1);
	});

	test("a no-argument dropdown refresh retains the saved roster, not the active draft", async () => {
		const page = makePage();
		await seed(page);
		page._createNewCharacter();
		page._updateCharacterDropdown();
		expect(page._selCharacter.options.filter(option => !option.disabled).map(option => option.value)).toEqual(["", "a"]);
		expect(backend.roster.map(record => record.id)).toEqual(["a"]);
	});

	test.each(["normal", "bulk"])("%s deletion leaves a pristine draft and preserves surviving data through New/reload", async mode => {
		const page = makePage();
		const survivor = await seed(page, {id: "b", name: "Survivor", hp: 7});
		await seed(page);
		if (mode === "bulk") InputUiUtil.pGetUserMultipleChoice.mockResolvedValue([backend.roster.find(record => record.id === "a")]);
		await page[mode === "bulk" ? "_onManageCharacters" : "_onDeleteCharacter"]();
		expect(backend.roster).toEqual([survivor]);
		expect(backend.device.has(lastIdKey)).toBe(false);
		expect(window.location.searchParams.has("id")).toBe(false);
		await page._onNewCharacter();
		page._selCharacter.value = "b";
		await page._onCharacterSelect();
		const reloaded = makePage();
		await reloaded._pLoadCharacters();
		await reloaded._pLoadCharacter("b");
		expect(backend.roster).toEqual([survivor]);
		expect(reloaded._state.getCurrentHp()).toBe(7);
		expect(reloaded._state.getTempHp()).toBe(3);
		expect(reloaded._state.getNote("backstory")).toBe("Keep this");
	});

	test.each(["normal", "bulk"])("%s deletion removes a real rescue and cannot recover the deleted URL", async mode => {
		const page = makePage();
		await seed(page);
		const mirror = {...page._state.toJson(), id: "a", _savedAt: Date.now() + 100};
		page._writeActiveCharacterMirror(mirror);
		if (mode === "bulk") InputUiUtil.pGetUserMultipleChoice.mockResolvedValue([backend.roster[0]]);
		await page[mode === "bulk" ? "_onManageCharacters" : "_onDeleteCharacter"]();
		expect(page._readActiveCharacterMirror("a")).toBeNull();
		const reloaded = makePage();
		await reloaded._pLoadCharacters();
		await reloaded._pLoadCharacter("a");
		expect(backend.roster).toEqual([]);
		expect(reloaded._state.getName()).toBe("");
		expect(window.location.searchParams.has("id")).toBe(false);
	});

	test("explicit defaults-only saves remain valid and are not discarded on New", async () => {
		const page = makePage();
		page._createNewCharacter();
		const id = page._currentCharacterId;
		expect(await page.saveCharacter()).toBe(true);
		await page._onNewCharacter();
		expect(backend.roster).toHaveLength(1);
		expect(backend.roster[0]).toMatchObject({id, name: "", classes: []});
	});

	test("an unnamed manual edit and a partially built draft save before leaving", async () => {
		const page = makePage();
		await seed(page, {id: "b"});
		page._createNewCharacter();
		const manualId = page._currentCharacterId;
		page._state.setNote("backstory", "Unnamed but intentional");
		page._selCharacter.value = "b";
		await page._onCharacterSelect();
		expect(backend.roster.find(record => record.id === manualId).notes.backstory).toBe("Unnamed but intentional");
		page._createNewCharacter();
		const partialId = page._currentCharacterId;
		page._state.setAbilityBase("str", 13);
		await page._onNewCharacter();
		const partial = backend.roster.find(record => record.id === partialId);
		expect(partial).toMatchObject({name: "", classes: [], abilities: {str: 13}});
	});

	test("a confirmation from a previous editing session cannot delete either character", async () => {
		const page = makePage();
		const survivor = await seed(page, {id: "b", name: "B", hp: 8});
		const original = await seed(page);
		InputUiUtil.pGetUserBoolean.mockImplementation(async () => {
			await page._pLoadCharacter("b");
			return true;
		});
		await page._onDeleteCharacter();
		expect(backend.roster).toEqual([survivor, original]);
		expect(page._currentCharacterId).toBe("b");
		expect(page._state.getCurrentHp()).toBe(8);
		expect(page._selCharacter.value).toBe("b");
	});

	test("bulk confirmation rereads fresh survivors and additions instead of overwriting its dialog snapshot", async () => {
		const page = makePage();
		await seed(page);
		await seed(page, {id: "b"});
		InputUiUtil.pGetUserMultipleChoice.mockResolvedValue([backend.roster[0]]);
		InputUiUtil.pGetUserBoolean.mockImplementation(async () => {
			backend.roster[1].notes.backstory = "Edited while confirming";
			backend.roster.push({id: "c", name: "Arrived while confirming", classes: []});
			return true;
		});
		await page._onManageCharacters();
		expect(backend.roster.map(record => record.id)).toEqual(["b", "c"]);
		expect(backend.roster[0].notes.backstory).toBe("Edited while confirming");
	});

	test("a save already writing before deletion cannot resurrect its target", async () => {
		const page = makePage();
		await seed(page);
		const started = deferred();
		const release = deferred();
		const originalSet = StorageUtil.pSet;
		let blocked = false;
		StorageUtil.pSet = jest.fn(async (key, value) => {
			if (key === "charsheet-characters" && !blocked) {
				blocked = true;
				started.resolve();
				await release.promise;
			}
			return originalSet(key, value);
		});
		const save = page.saveCharacter();
		await started.promise;
		const deletion = page._onDeleteCharacter();
		await tick();
		release.resolve();
		await Promise.all([save, deletion]);
		expect(backend.roster).toEqual([]);
	});

	test("a stale controller cannot save or mirror a deleted character after deletion commits", async () => {
		const page = makePage();
		await seed(page);
		const stale = makePage();
		await stale._pLoadCharacters();
		await stale._pLoadCharacter("a");
		await page._onDeleteCharacter();
		stale._state.setNote("backstory", "Stale tab");
		expect(await stale.saveCharacter()).toBe(false);
		expect(stale._readActiveCharacterMirror("a")).toBeNull();
		expect(backend.roster).toEqual([]);
	});

	test("an untouched saved character does not create a rescue or rewrite its row on navigation", async () => {
		const page = makePage();
		const original = await seed(page);
		page._mirrorCurrentCharacterOnUnload();
		await page._onNewCharacter();
		expect(backend.roster).toEqual([original]);
		expect(backend.sync.size).toBe(0);
		expect(StorageUtil.pSet).not.toHaveBeenCalled();
	});

	test("an approved editor cannot overwrite a same-stamp restore; the draft stays exportable", async () => {
		const page = makePage();
		const original = await seed(page);
		backend.roster[0].hp.current = 4;
		const notify = jest.spyOn(page._editing.active, "notifySaved");
		jest.spyOn(console, "error").mockImplementation(() => {});
		page._state.setCurrentHp(8);
		expect(await page.saveCharacter()).toBe(false);
		expect(page.getCharacterExportData().hp.current).toBe(8);
		expect(page._editing.token()).toBeFalsy();
		expect(backend.roster[0].hp.current).toBe(4);
		const rescue = page._readActiveCharacterMirror("a");
		expect(rescue._recoveryBases).toEqual([original]);
		expect(page._reconcilePersistedCharacter(backend.roster[0], rescue).chosen.hp.current).toBe(4);
		expect(StorageUtil.pSet).not.toHaveBeenCalled();
		expect(notify).not.toHaveBeenCalled();
	});

	test("a save revoked under the roster lock cannot write through a new grant for the same ID", async () => {
		const page = makePage();
		const original = await seed(page);
		const read = page._pReadCharacterRoster.bind(page);
		jest.spyOn(page, "_pReadCharacterRoster").mockImplementationOnce(async () => {
			await page._editing.active.stop();
			grantSheetEditor(page);
			return read();
		});
		page._state.setCurrentHp(5);
		expect(await page.saveCharacter()).toBe(false);
		expect(backend.roster).toEqual([original]);
		expect(StorageUtil.pSet).not.toHaveBeenCalled();
	});

	test("a write without a matching readback cannot publish or discard its rescue", async () => {
		const page = makePage();
		const original = await seed(page);
		const notify = jest.spyOn(page._editing.active, "notifySaved");
		jest.spyOn(console, "error").mockImplementation(() => {});
		StorageUtil.pSet.mockResolvedValueOnce();
		page._state.setCurrentHp(8);
		expect(await page.saveCharacter()).toBe(false);
		expect(notify).not.toHaveBeenCalled();
		expect(backend.roster).toEqual([original]);
		expect(page._readActiveCharacterMirror("a").hp.current).toBe(8);
		expect(await page.saveCharacter()).toBe(true);
		expect(notify).toHaveBeenCalledTimes(1);
		expect(backend.roster[0].hp.current).toBe(8);
		expect(page._readActiveCharacterMirror("a")).toBeNull();
	});

	test("unverified deletion retains the tombstone even when the write itself landed", async () => {
		const page = makePage();
		await seed(page);
		const save = StorageUtil.pSet.getMockImplementation();
		StorageUtil.pSet.mockImplementationOnce(async (...args) => {
			await save(...args);
			StorageUtil.pGet.mockRejectedValueOnce(new Error("Readback failed"));
		});
		jest.spyOn(console, "error").mockImplementation(() => {});
		expect((await page._pConfirmCharacterDeletion("a")).error).toMatch(/could not verify/i);
		expect(backend.roster).toEqual([]);
		expect(page._readCharacterDeletionMarker("a")).toBeTruthy();
	});

	test("the first save cannot clear the newer rescue while a second save waits", async () => {
		const page = makePage();
		await seed(page);
		const firstStarted = deferred();
		const releaseFirst = deferred();
		const secondStarted = deferred();
		const releaseSecond = deferred();
		const originalSet = StorageUtil.pSet;
		let count = 0;
		StorageUtil.pSet = jest.fn(async (key, value) => {
			if (key === "charsheet-characters") {
				const write = ++count;
				if (write === 1) { firstStarted.resolve(); await releaseFirst.promise; }
				if (write === 2) { secondStarted.resolve(); await releaseSecond.promise; }
			}
			return originalSet(key, value);
		});
		jest.spyOn(Date, "now").mockReturnValue(1000);
		page._state.setNote("backstory", "First");
		const first = page.saveCharacter();
		await firstStarted.promise;
		page._state.setNote("backstory", "Latest");
		const second = page.saveCharacter();
		releaseFirst.resolve();
		await first;
		await secondStarted.promise;
		const mirror = page._readActiveCharacterMirror("a");
		releaseSecond.resolve();
		await second;
		expect(mirror?.notes.backstory).toBe("Latest");
		expect(backend.roster[0].notes.backstory).toBe("Latest");
	});

	test("New invalidates a delayed load before its isolated transfer state can publish", async () => {
		const page = makePage();
		await seed(page);
		const started = deferred();
		const release = deferred();
		page._pApplyPendingCharacterTransfers = jest.fn(async () => {
			started.resolve();
			await release.promise;
			return [];
		});
		const loading = page._pLoadCharacter("a");
		await started.promise;
		page._createNewCharacter();
		const draftId = page._currentCharacterId;
		release.resolve();
		await loading;
		expect(page._currentCharacterId).toBe(draftId);
		expect(page._state.getName()).toBe("");
	});

	test("failed save blocks New and preserves current state and rescue for retry", async () => {
		const page = makePage();
		await seed(page);
		page._state.setNote("backstory", "Unsaved edit");
		const error = jest.spyOn(console, "error").mockImplementation(() => {});
		StorageUtil.pSet.mockRejectedValue(new Error("IndexedDB unavailable"));
		await page._onNewCharacter();
		expect(page._currentCharacterId).toBe("a");
		expect(page._state.getNote("backstory")).toBe("Unsaved edit");
		expect(page._readActiveCharacterMirror("a").notes.backstory).toBe("Unsaved edit");
		expect(JqueryUtil.doToast).toHaveBeenCalledWith(expect.objectContaining({type: "danger"}));
		expect(error).toHaveBeenCalled();
	});

	test("failed save blocks a dropdown switch and restores its selection", async () => {
		const page = makePage();
		await seed(page, {id: "b"});
		await seed(page);
		page._state.setNote("backstory", "Unsaved edit");
		jest.spyOn(console, "error").mockImplementation(() => {});
		StorageUtil.pSet.mockRejectedValue(new Error("IndexedDB unavailable"));
		page._selCharacter.value = "b";
		await page._onCharacterSelect();
		expect(page._currentCharacterId).toBe("a");
		expect(page._selCharacter.value).toBe("a");
		expect(page._state.getNote("backstory")).toBe("Unsaved edit");
		expect(backend.device.get(lastIdKey)).toBe("a");
	});

	test("canonical deletion failure retains the character and its rescue without success", async () => {
		const page = makePage();
		const original = await seed(page);
		page._writeActiveCharacterMirror({...original, _savedAt: 100});
		jest.spyOn(console, "error").mockImplementation(() => {});
		StorageUtil.pSet.mockRejectedValue(new Error("IndexedDB unavailable"));
		await expect(page._onDeleteCharacter()).resolves.toBeUndefined();
		expect(page._currentCharacterId).toBe("a");
		expect(backend.roster).toEqual([original]);
		expect(page._readActiveCharacterMirror("a")).toMatchObject({id: "a"});
		expect(backend.device.get(lastIdKey)).toBe("a");
		expect(JqueryUtil.doToast).toHaveBeenCalledWith(expect.objectContaining({type: "danger"}));
		expect(JqueryUtil.doToast).not.toHaveBeenCalledWith(expect.objectContaining({type: "success"}));
	});

	test("bulk marker-stage failure rolls back earlier markers and does not change canonical data", async () => {
		const page = makePage();
		await seed(page);
		await seed(page, {id: "b"});
		const original = clone(backend.roster);
		InputUiUtil.pGetUserMultipleChoice.mockResolvedValue(original);
		const originalSet = StorageUtil.syncSet;
		let staged = 0;
		StorageUtil.syncSet = jest.fn((key, value) => {
			if (key.startsWith("charsheet-deleted__") && ++staged === 2) throw new Error("Quota exceeded");
			return originalSet(key, value);
		});
		jest.spyOn(console, "error").mockImplementation(() => {});
		await page._onManageCharacters();
		expect(backend.roster).toEqual(original);
		expect([...backend.sync.keys()].filter(key => key.startsWith("charsheet-deleted__"))).toEqual([]);
		expect(JqueryUtil.doToast).toHaveBeenCalledWith(expect.objectContaining({type: "danger"}));
	});

	test("a genuine nondeleted mirror-only character still recovers and persists", async () => {
		const page = makePage();
		const state = new CharacterSheetState();
		state.setId("recover");
		state.setNote("backstory", "Recent partial draft");
		page._writeActiveCharacterMirror({...state.toJson(), _savedAt: Date.now()});
		await page._pLoadCharacter("recover");
		expect(page._currentCharacterId).toBe("recover");
		expect(backend.roster).toHaveLength(1);
		expect(backend.roster[0].notes.backstory).toBe("Recent partial draft");
	});

	test("untouched draft unload produces no mirror, but an edited partial draft recovers after reload", async () => {
		const page = makePage();
		page._createNewCharacter();
		const id = page._currentCharacterId;
		page._mirrorCurrentCharacterOnUnload();
		expect(backend.sync.size).toBe(0);
		page._state.setNote("backstory", "Partial at unload");
		page._mirrorCurrentCharacterOnUnload();
		const reloaded = makePage();
		await reloaded._pLoadCharacter(id);
		expect(reloaded._state.getNote("backstory")).toBe("Partial at unload");
		expect(backend.roster.map(record => record.id)).toEqual([id]);
	});

	test("an unresolved URL opens a pristine draft and clears the stale id", async () => {
		window.location = new URL("http://test/charactersheet.html?id=missing");
		const page = makePage();
		await page._pLoadCharacter("missing");
		expect(page._currentCharacterId).toBeTruthy();
		expect(page._isPristineCharacterDraft()).toBe(true);
		expect(window.location.searchParams.has("id")).toBe(false);
		await page._onNewCharacter();
		expect(backend.roster).toEqual([]);
	});

	test("deletion during a delayed load prevents its publication or queued transfers from resurrecting the target", async () => {
		const page = makePage();
		await seed(page);
		const started = deferred();
		const release = deferred();
		page._pApplyPendingCharacterTransfers = jest.fn(async () => {
			started.resolve();
			await release.promise;
			return [];
		});
		const loading = page._pLoadCharacter("a");
		await started.promise;
		await page._onDeleteCharacter();
		const draftId = page._currentCharacterId;
		release.resolve();
		await loading;
		expect(page._currentCharacterId).toBe(draftId);
		expect(backend.roster).toEqual([]);
	});

	test("a pending load re-reads a survivor changed during transfer I/O", async () => {
		const page = makePage();
		await seed(page);
		const started = deferred();
		const release = deferred();
		let first = true;
		page._pApplyPendingCharacterTransfers = jest.fn(async () => {
			if (first) {
				first = false;
				started.resolve();
				await release.promise;
			}
			return [];
		});
		const loading = page._pLoadCharacter("a");
		await started.promise;
		backend.roster[0].notes.backstory = "Saved during load";
		release.resolve();
		await loading;
		expect(page._state.getNote("backstory")).toBe("Saved during load");
		expect(backend.roster[0].notes.backstory).toBe("Saved during load");
	});

	test("a last edit arriving during save-before-New is included before leaving", async () => {
		const page = makePage();
		await seed(page);
		page._state.setNote("backstory", "First unsaved edit");
		const originalSet = StorageUtil.pSet;
		let first = true;
		StorageUtil.pSet = jest.fn(async (key, value) => {
			if (key === "charsheet-characters" && first) {
				first = false;
				page._state.setNote("backstory", "Edit during save");
			}
			return originalSet(key, value);
		});
		await page._onNewCharacter();
		expect(backend.roster[0].notes.backstory).toBe("Edit during save");
		expect(page._isPristineCharacterDraft()).toBe(true);
	});

	test("an aborted deletion marker never hides a valid canonical character", async () => {
		const page = makePage();
		await seed(page);
		backend.sync.set(page._getCharacterDeletionKey("a"), {version: 1});
		await page._pLoadCharacter("a");
		page._state.setNote("backstory", "Still valid");
		expect(await page.saveCharacter()).toBe(true);
		expect(backend.roster[0].notes.backstory).toBe("Still valid");
		expect(backend.sync.has(page._getCharacterDeletionKey("a"))).toBe(false);
	});

	test("transfer cleanup failure reports committed deletion accurately without a success toast", async () => {
		const page = makePage();
		await seed(page);
		InputUiUtil.pGetUserMultipleChoice.mockResolvedValue([backend.roster[0]]);
		page._getCharacterTransferTypes = () => [{Transfer: {pRemoveForCharacters: async () => { throw new Error("Queue unavailable"); }}}];
		jest.spyOn(console, "error").mockImplementation(() => {});
		await page._onManageCharacters();
		expect(backend.roster).toEqual([]);
		expect(page._isPristineCharacterDraft()).toBe(true);
		expect(JqueryUtil.doToast).toHaveBeenCalledWith(expect.objectContaining({type: "danger", content: expect.stringContaining("were deleted")}));
		expect(JqueryUtil.doToast).not.toHaveBeenCalledWith(expect.objectContaining({type: "success"}));
	});

	test("malformed canonical storage is an error, not permission to overwrite the roster", async () => {
		const page = makePage();
		page._createNewCharacter();
		backend.roster = {broken: "Keep the evidence"};
		jest.spyOn(console, "error").mockImplementation(() => {});
		expect(await page.saveCharacter()).toBe(false);
		expect(backend.roster).toEqual({broken: "Keep the evidence"});
		expect(JqueryUtil.doToast).toHaveBeenCalledWith(expect.objectContaining({type: "danger"}));
	});

	test("failed explicit Export save has one Page error and no success notification", async () => {
		const page = makePage();
		await seed(page);
		const exporter = new CharacterSheetExport(page);
		jest.spyOn(console, "error").mockImplementation(() => {});
		StorageUtil.pSet.mockRejectedValue(new Error("Storage unavailable"));
		await exporter._saveCharacter();
		expect(JqueryUtil.doToast.mock.calls.map(([toast]) => toast.type)).toEqual(["danger"]);
	});

	test("a failed duplicate save renders its retryable copy without changing the original roster", async () => {
		const page = makePage();
		await seed(page);
		const originalSet = StorageUtil.pSet;
		let writes = 0;
		StorageUtil.pSet = jest.fn(async (key, value) => {
			if (key === "charsheet-characters" && ++writes === 1) throw new Error("Copy save unavailable");
			return originalSet(key, value);
		});
		jest.spyOn(console, "error").mockImplementation(() => {});
		page._renderCharacter.mockClear();
		await page._onDuplicateCharacter();
		expect(page._state.getName()).toBe("A (Copy)");
		expect(page._currentCharacterId).not.toBe("a");
		expect(page._renderCharacter).toHaveBeenCalled();
		expect(page._selCharacter.value).toBe("");
		expect(window.location.searchParams.get("id")).toBe(page._currentCharacterId);
		expect(backend.roster.map(record => record.name)).toEqual(["A"]);
		expect(backend.device.get(lastIdKey)).toBe("a");
		expect(await page.saveCharacter()).toBe(true);
		expect(backend.roster.map(record => record.name)).toEqual(["A", "A (Copy)"]);
		expect(backend.device.get(lastIdKey)).toBe(page._currentCharacterId);
	});

	test("retrying an import after its final save failed updates the admitted import instead of adding a second copy", async () => {
		const page = makePage();
		await page._pLoadCharacters();
		page._createNewCharacter();
		const exporter = new CharacterSheetExport(page);
		const data = {...page._state.toJson(), name: "Imported once"};
		const originalSet = StorageUtil.pSet;
		let writes = 0;
		StorageUtil.pSet = jest.fn(async (key, value) => {
			if (key === "charsheet-characters" && ++writes === 2) throw new Error("Final import save unavailable");
			return originalSet(key, value);
		});
		jest.spyOn(console, "error").mockImplementation(() => {});
		expect(await exporter._importCharacterData(data)).toBeNull();
		const importedId = page._currentCharacterId;
		expect(backend.roster.map(record => record.name)).toEqual(["Imported once"]);
		expect(await exporter._importCharacterData({...data, name: "Retried import"})).not.toBeNull();
		expect(page._currentCharacterId).toBe(importedId);
		expect(backend.device.get(lastIdKey)).toBe(importedId);
		expect(backend.roster.map(record => record.name)).toEqual(["Retried import"]);
	});

	test("an import committed after New does not save or activate the new untouched selection", async () => {
		const page = makePage();
		await page._pLoadCharacters();
		page._createNewCharacter();
		const exporter = new CharacterSheetExport(page);
		const data = {...page._state.toJson(), name: "Background import"};
		const started = deferred();
		const release = deferred();
		const originalSet = StorageUtil.pSet;
		let first = true;
		StorageUtil.pSet = jest.fn(async (key, value) => {
			if (key === "charsheet-characters" && first) {
				first = false;
				started.resolve();
				await release.promise;
			}
			return originalSet(key, value);
		});
		const importing = exporter._importCharacterData(data);
		await started.promise;
		page._createNewCharacter();
		const draftId = page._currentCharacterId;
		release.resolve();
		const imported = await importing;
		expect(imported.getId()).toBe(backend.roster[0].id);
		expect(page._currentCharacterId).toBe(draftId);
		expect(page._isPristineCharacterDraft()).toBe(true);
		expect(backend.roster.map(record => record.name)).toEqual(["Background import"]);
		expect(backend.device.has(lastIdKey)).toBe(false);
	});

	test.each([false, true])("import dialog keeps its draft and avoids success/Invalid JSON after a failed %s replacement", async replaceExisting => {
		const page = makePage();
		const original = await seed(page);
		const exporter = new CharacterSheetExport(page);
		const close = jest.fn();
		jest.spyOn(CharacterSheetModal, "pGetShow").mockResolvedValue({eleModalInner: e_({}), eleModalFooter: e_({}), doClose: close});
		jest.spyOn(console, "error").mockImplementation(() => {});
		await exporter._showImportDialog();
		const textarea = dialogElements.find(element => element.tag === "textarea");
		const checkbox = dialogElements.find(element => element.type === "checkbox");
		const button = dialogElements.find(element => element.textContent === "Import");
		textarea.value = JSON.stringify({...original, name: "Imported retry"});
		checkbox.checked = replaceExisting;
		const originalSet = StorageUtil.pSet;
		StorageUtil.pSet = jest.fn(async () => { throw new Error("Storage unavailable"); });
		await button._handlers.click();
		expect(close).not.toHaveBeenCalled();
		expect(JqueryUtil.doToast.mock.calls.map(([toast]) => toast.type)).toEqual(["danger"]);
		expect(textarea.value).toContain("Imported retry");
		expect(backend.roster[0].name).toBe("A");
		expect(page._state.getName()).toBe(replaceExisting ? "Imported retry" : "A");
		StorageUtil.pSet = originalSet;
		await button._handlers.click();
		expect(close).toHaveBeenCalledWith(true);
		expect(page._state.getName()).toBe("Imported retry");
	});

	test("genuine invalid JSON still receives import validation feedback", async () => {
		const page = makePage();
		const exporter = new CharacterSheetExport(page);
		const close = jest.fn();
		jest.spyOn(CharacterSheetModal, "pGetShow").mockResolvedValue({eleModalInner: e_({}), eleModalFooter: e_({}), doClose: close});
		jest.spyOn(console, "error").mockImplementation(() => {});
		await exporter._showImportDialog();
		dialogElements.find(element => element.tag === "textarea").value = "{broken";
		await dialogElements.find(element => element.textContent === "Import")._handlers.click();
		expect(close).not.toHaveBeenCalled();
		expect(JqueryUtil.doToast).toHaveBeenCalledWith({type: "danger", content: "Failed to import: Invalid JSON data."});
	});

	test.each([
		[false, data => ({character: data})],
		[true, data => ({character: data})],
		[false, data => ({version: 1, data})],
		[true, data => ({version: 1, data})],
	])("pasted wrapped JSON preserves canonical persistence with replacement %s (case %#)", async (replaceExisting, wrap) => {
		const page = makePage();
		const original = await seed(page);
		const exporter = new CharacterSheetExport(page);
		const close = jest.fn();
		jest.spyOn(CharacterSheetModal, "pGetShow").mockResolvedValue({eleModalInner: e_({}), eleModalFooter: e_({}), doClose: close});
		await exporter._showImportDialog();
		dialogElements.find(element => element.tag === "textarea").value = JSON.stringify(wrap({...original, name: "Pasted import", notes: {...original.notes, backstory: "Imported note"}}));
		dialogElements.find(element => element.type === "checkbox").checked = replaceExisting;
		await dialogElements.find(element => element.textContent === "Import")._handlers.click();

		expect(close).toHaveBeenCalledWith(true);
		expect(page._currentCharacterId === original.id).toBe(replaceExisting);
		expect(backend.roster).toHaveLength(replaceExisting ? 1 : 2);
		const imported = backend.roster.find(record => record.id === page._currentCharacterId);
		const reloaded = new CharacterSheetState();
		reloaded.fromJSON(imported);
		expect(reloaded.getName()).toBe("Pasted import");
		expect(reloaded.getNote("backstory")).toBe("Imported note");
		if (!replaceExisting) expect(backend.roster.find(record => record.id === original.id)).toEqual(original);
	});

	test("empty confirmation and cancelling a filled import leave the original roster untouched", async () => {
		const page = makePage();
		const original = await seed(page);
		const exporter = new CharacterSheetExport(page);
		const close = jest.fn();
		jest.spyOn(CharacterSheetModal, "pGetShow").mockResolvedValue({eleModalInner: e_({}), eleModalFooter: e_({}), doClose: close});
		await exporter._showImportDialog();
		await dialogElements.find(element => element.textContent === "Import")._handlers.click();
		expect(close).not.toHaveBeenCalled();
		expect(JqueryUtil.doToast).toHaveBeenCalledWith({type: "warning", content: "Please provide character data to import."});
		dialogElements.find(element => element.tag === "textarea").value = JSON.stringify({...original, name: "Do not import"});
		await dialogElements.find(element => element.textContent === "Cancel")._handlers.click();
		expect(close).toHaveBeenCalledWith(false);
		expect(page._currentCharacterId).toBe(original.id);
		expect(page._state.getName()).toBe("A");
		expect(backend.roster).toEqual([original]);
	});
});
