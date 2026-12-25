/**
 * @jest-environment jsdom
 */
/**
 * Party Tracker Character Sheet import (js/partytracker/partytracker-view-import.js) and the Settings rules sections
 * (js/partytracker/partytracker-view-settings.js): "Added X" vs "Updated X" with a working Undo, friendly errors for
 * bad files, the drag-and-drop zone, and settings written with the engine's variant ids, synced in place.
 */

import {jest} from "@jest/globals";
import "../../../js/parser.js";
import "../../../js/utils.js";
import {PartyTrackerStore} from "../../../js/partytracker/partytracker-store.js";
import {createPartyRosterStore} from "../../../js/partytracker/partytracker-roster.js";
import {createToasts} from "../../../js/partytracker/partytracker-view-toasts.js";
import {createImporter, installDropZone} from "../../../js/partytracker/partytracker-view-import.js";
import {mountSettings} from "../../../js/partytracker/partytracker-view-settings.js";
import {EXHAUSTION_RULES} from "../../../js/partytracker/partytracker-engine.js";

class FakeStorageUtil {
	constructor () { this.map = new Map(); }
	async pGet (k) { return this.map.has(k) ? JSON.parse(this.map.get(k)) : null; }
	async pSet (k, v) { this.map.set(k, JSON.stringify(v)); }
}
class FakeLs {
	constructor () { this.map = new Map(); }
	getItem (k) { return this.map.has(k) ? this.map.get(k) : null; }
	setItem (k, v) { this.map.set(k, `${v}`); }
	removeItem (k) { this.map.delete(k); }
}

const csExport = (over = {}) => ({
	id: "cs-1",
	name: "Kira",
	race: {name: "Elf"},
	classes: [{name: "Ranger", level: 5, source: "XPHB"}],
	abilities: {str: 12, dex: 16, con: 14, int: 10, wis: 14, cha: 8},
	hp: {current: 30, max: 40, temp: 0},
	skillProficiencies: {survival: 1},
	...over,
});

/** A File-like object; jsdom's Blob has no `text()` in every version. */
const fakeFile = (name, text) => ({name, size: text.length, text: async () => text});

const mkStore = async () => {
	const roster = createPartyRosterStore({localStorage: new FakeLs(), BroadcastChannel: null, win: null});
	const store = new PartyTrackerStore({storage: new FakeStorageUtil(), roster, publishDelayMs: 10_000});
	await store.pInit();
	return store;
};

const mkImport = async ({chooseReimport = jest.fn(async () => ({choice: "keep"})), pDerive = async () => null, getEditToken} = {}) => {
	document.body.innerHTML = `<div id="pt-root"><div id="pt-toasts"></div></div>`;
	const store = await mkStore();
	const toasts = createToasts({mount: document.getElementById("pt-toasts")});
	const table = {showRow: jest.fn(), undo: jest.fn(() => store.undo())};
	const importer = createImporter({store, table, toasts, chooseReimport, pDerive, getEditToken});
	const toastText = () => [...document.querySelectorAll("#pt-toasts .toast")].map(t => t.textContent);
	return {store, toasts, table, importer, toastText, chooseReimport};
};

afterEach(() => { document.body.innerHTML = ""; });

describe("Character Sheet import", () => {
	test("a failed retry keeps the estimate, a successful retry discards it, and Undo requires the file again", async () => {
		const pDerive = jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValue({ac: 17});
		const {importer, store, toastText, chooseReimport} = await mkImport({pDerive});
		const {id} = await importer.importFile(fakeFile("kira.json", JSON.stringify(csExport())));
		const before = store.getCharacter(id);
		expect(before.importStatus).toBe("estimated");
		expect(toastText().at(-1)).toMatch(/Estimated/);
		expect(await importer.retryCalculation(id)).toEqual({status: "estimated", id});
		expect(store.getCharacter(id)).toEqual(before);
		expect(store.canUndo()).toBe(false);
		expect(await importer.retryCalculation(id)).toEqual({status: "calculated", id});
		expect(chooseReimport).not.toHaveBeenCalled();
		expect(store.getCharacter(id)).toMatchObject({importStatus: "calculated", ac: 17, estimateHash: null});
		store.undo();
		expect(store.getCharacter(id)).toEqual(before);
		const pick = jest.spyOn(HTMLInputElement.prototype, "click").mockImplementation(function () { this.dispatchEvent(new Event("cancel")); });
		try {
			expect(await importer.retryCalculation(id)).toEqual({status: "cancelled"});
			expect(pick).toHaveBeenCalledTimes(1);
			expect(pDerive).toHaveBeenCalledTimes(3);
			expect(store.getCharacter(id)).toEqual(before);
		} finally { pick.mockRestore(); }
	});

	test("retry rejects an aborted grant while the reselected file is being read", async () => {
		const grant = new AbortController();
		const {importer, store} = await mkImport({getEditToken: () => grant.signal});
		const json = csExport();
		const {id} = store.importCharacterSheet(json);
		const before = store.getCharacter(id);
		const pick = jest.spyOn(HTMLInputElement.prototype, "click").mockImplementation(function () {
			Object.defineProperty(this, "files", {value: [{name: "kira.json", text: async () => { grant.abort(); return JSON.stringify(json); }}]});
			this.dispatchEvent(new Event("change"));
		});
		try {
			expect(await importer.retryCalculation(id)).toMatchObject({status: "error", reason: "control"});
			expect(store.getCharacter(id)).toEqual(before);
		} finally { pick.mockRestore(); }
	});

	test("a file started under a previous editing grant cannot commit after derivation, even after reacquiring", async () => {
		let token = {};
		const {store, importer, toastText} = await mkImport({
			getEditToken: () => token,
			pDerive: async () => { token = {}; return {ac: 18}; },
		});
		const res = await importer.importFile(fakeFile("kira.json", JSON.stringify(csExport())));
		expect(res).toMatchObject({status: "error", reason: "control"});
		expect(toastText().at(-1)).toMatch(/Editing control changed/);
		expect(store.getCharacters()).toEqual([]);
	});

	test("a new sheet is added and its row shown; the same sheet again is an update, with a working Undo", async () => {
		const {store, table, importer, toastText} = await mkImport();
		const first = await importer.importFile(fakeFile("kira.json", JSON.stringify(csExport())));
		expect(first.status).toBe("added");
		expect(toastText().at(-1)).toMatch(/^Added Kira/);
		expect(table.showRow).toHaveBeenCalledWith(first.id);

		store.updateCharacter(first.id, {notes: "Owes Bram 5 gp"});
		const again = await importer.importFile(fakeFile("kira.json", JSON.stringify(csExport({hp: {current: 12, max: 45, temp: 0}}))));
		expect(again).toEqual({status: "updated", id: first.id});
		expect(store.getCharacters()).toHaveLength(1);
		expect(store.getCharacter(first.id)).toMatchObject({notes: "Owes Bram 5 gp", hp: {max: 45}});
		const updated = [...document.querySelectorAll("#pt-toasts .toast")].at(-1);
		expect(updated.textContent).toMatch(/^Updated Kira/);

		updated.querySelector(`[data-t="undo"]`).click();
		expect(table.undo).toHaveBeenCalledTimes(1);
		expect(store.getCharacter(first.id).hp.max).toBe(40);
	});

	test("a file is read by the Character Sheet first, and its totals are what the character gets", async () => {
		const pDerive = jest.fn(async () => ({ac: 17, hpMax: 44, initiative: 6, speed: {climb: 30}}));
		const {store, importer} = await mkImport({pDerive});
		const {id} = await importer.importFile(fakeFile("kira.json", JSON.stringify(csExport())));
		expect(pDerive).toHaveBeenCalledWith(csExport());
		expect(store.getCharacter(id)).toMatchObject({ac: 17, hp: {max: 44}, speed: {climb: 30}, sheetBonuses: {initiative: 3}});
		// Not a sheet: never handed to the Character Sheet.
		await importer.importFile(fakeFile("x.json", JSON.stringify({hello: 1})));
		expect(pDerive).toHaveBeenCalledTimes(1);
	});

	test("the update's Undo does nothing once something else has been done since", async () => {
		const {store, table, importer} = await mkImport();
		const {id} = await importer.importFile(fakeFile("kira.json", JSON.stringify(csExport())));
		await importer.importFile(fakeFile("kira.json", JSON.stringify(csExport({hp: {current: 1, max: 45, temp: 0}}))));
		const undoBtn = [...document.querySelectorAll(`#pt-toasts [data-t="undo"]`)].at(-1);
		store.removeCharacter(store.addCharacter({name: "Bram"}));
		undoBtn.click();
		expect(table.undo).not.toHaveBeenCalled();
		expect(store.getCharacter(id).hp.max).toBe(45);
	});

	test("by name, Cancel, Add as new and an explicit link are different choices even without combat changes", async () => {
		const chooseReimport = jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({choice: "add"}).mockResolvedValueOnce({choice: "keep"});
		const {store, importer} = await mkImport({chooseReimport});
		const {id} = await importer.importJson(csExport({id: undefined}));
		const before = store.getCharacter(id);
		expect(await importer.importJson(csExport())).toEqual({status: "cancelled"});
		expect(store.getCharacters()).toEqual([before]);
		expect(store.canUndo()).toBe(false);
		expect((await importer.importJson(csExport())).status).toBe("added");
		expect(store.getCharacters()).toMatchObject([before, {characterSheetId: "cs-1"}]);
		store.undo();
		expect(await importer.importJson(csExport())).toEqual({id, status: "updated"});
		expect(store.getCharacters()).toMatchObject([{id, characterSheetId: "cs-1"}]);
		expect(chooseReimport).toHaveBeenCalledTimes(3);
	});

	test.each([
		["maximum HP", {hp: {current: 30, max: 44, temp: 0}}],
		["temporary HP", {hp: {current: 30, max: 40, temp: 2}}],
		["exhaustion", {exhaustionLevel: 2}],
		["conditions", {conditions: [{name: "Poisoned", source: "PHB"}]}],
	])("a difference in %s alone needs a decision; cancelling leaves the live state and Undo intact", async (_, patch) => {
		const chooseReimport = jest.fn(async () => null);
		const {store, importer, table} = await mkImport({chooseReimport});
		const {id} = store.importCharacterSheet(csExport());
		store.updateCharacter(id, patch);
		const before = store.getSaveableState();
		const change = jest.fn();
		store.addChangeListener(change);
		expect(await importer.importJson(csExport())).toEqual({status: "cancelled"});
		expect(chooseReimport).toHaveBeenCalledTimes(1);
		expect(store.getSaveableState()).toEqual(before);
		expect(store.canUndo()).toBe(false);
		expect(change).not.toHaveBeenCalled();
		expect(table.showRow).not.toHaveBeenCalled();
	});

	test.each(["combat", "member", "grant"])("a stale decision cannot replace a changed %s", async kind => {
		let grant = new AbortController();
		const choice = Promise.withResolvers();
		const chooseReimport = jest.fn(() => choice.promise);
		const {store, importer} = await mkImport({chooseReimport, getEditToken: () => grant.signal});
		const {id} = store.importCharacterSheet(csExport());
		store.addCondition(id, "Poisoned");
		const result = importer.importJson(csExport());
		expect(chooseReimport).toHaveBeenCalledWith(expect.objectContaining({id}), grant.signal);
		if (kind === "combat") store.applyDamage(id, 7);
		if (kind === "member") {
			store.removeCharacter(id);
			store.importCharacterSheet(csExport({conditions: ["Poisoned"]}));
		}
		if (kind === "grant") {
			grant.abort();
			grant = new AbortController();
		}
		const before = store.getSaveableState();
		const undo = store.peekUndo();
		choice.resolve({choice: "replace"});
		expect(await result).toEqual({status: "error", reason: kind === "grant" ? "control" : "stale"});
		expect(store.getSaveableState()).toEqual(before);
		expect(store.peekUndo()).toEqual(undo);
	});

	test("an unchanged combat snapshot updates directly; a failed calculation keeps the better member without prompting", async () => {
		const {store, importer, chooseReimport} = await mkImport();
		const {id} = store.importCharacterSheet(csExport());
		expect(await importer.importJson(csExport(), "kira.json", {derived: {ac: 18}})).toEqual({id, status: "updated"});
		store.applyDamage(id, 7);
		expect(await importer.importJson(csExport())).toMatchObject({id, status: "kept"});
		expect(store.getCharacter(id)).toMatchObject({ac: 18, hp: {current: 23}});
		expect(chooseReimport).not.toHaveBeenCalled();
	});

	test.each([
		["not JSON", fakeFile("notes.txt", "hello there"), "notJson", /^Couldn't read notes\.txt/],
		["JSON but not a sheet", fakeFile("loot.json", JSON.stringify({gold: 5})), "notSheet", /^loot\.json isn't a Character Sheet export/],
		["an empty file", fakeFile("blank.json", ""), "empty", /^blank\.json is empty/],
		["whitespace only", fakeFile("blank.json", "  \n "), "empty", /^blank\.json is empty/],
	])("%s → a friendly error toast and nothing added", async (_, file, reason, msg) => {
		const {store, importer, toastText} = await mkImport();
		const res = await importer.importFile(file);
		expect(res).toEqual({status: "error", reason});
		expect(store.getCharacters()).toHaveLength(0);
		expect(toastText().at(-1)).toMatch(msg);
		expect(document.querySelector("#pt-toasts .toast--error")?.getAttribute("role")).toBe("alert");
	});
});

describe("drag-and-drop zone", () => {
	const drag = (type, files = [], types = ["Files"]) => {
		const evt = new Event(type, {bubbles: true, cancelable: true});
		evt.dataTransfer = {types, files, dropEffect: "none"};
		document.body.dispatchEvent(evt);
		return evt;
	};

	test("shows the overlay while a file is dragged over the page and hands the dropped file over", async () => {
		const {toasts} = await mkImport();
		const onFile = jest.fn();
		const zone = installDropZone({root: document.getElementById("pt-root"), onFile, toasts});
		expect(zone.overlay.hidden).toBe(true);

		expect(drag("dragenter").defaultPrevented).toBe(true);
		expect(zone.overlay.hidden).toBe(false);
		drag("dragenter");
		drag("dragleave");
		expect(zone.overlay.hidden).toBe(false);
		drag("dragleave");
		expect(zone.overlay.hidden).toBe(true);

		drag("dragenter");
		const f = fakeFile("kira.json", "{}");
		drag("drop", [f]);
		expect(zone.overlay.hidden).toBe(true);
		expect(onFile).toHaveBeenCalledWith(f);
		zone.destroy();
		expect(document.querySelector(".pt-drop")).toBeNull();
	});

	test("a file drop never reaches the site's body-level homebrew drop handler", async () => {
		const {toasts} = await mkImport();
		const brew = jest.fn(evt => { evt.stopPropagation(); evt.preventDefault(); });
		document.body.addEventListener("drop", brew);
		document.body.addEventListener("dragover", brew);
		const onFile = jest.fn();
		const zone = installDropZone({root: document.getElementById("pt-root"), onFile, toasts});
		expect(drag("dragover").defaultPrevented).toBe(true);
		const f = fakeFile("kira.json", "{}");
		drag("drop", [f]);
		expect(onFile).toHaveBeenCalledWith(f);
		expect(brew).not.toHaveBeenCalled();
		zone.destroy();
		document.body.removeEventListener("drop", brew);
		document.body.removeEventListener("dragover", brew);
	});

	test("ignores text drags and blocked pages; several files get a one-at-a-time warning", async () => {
		const {toasts} = await mkImport();
		const onFile = jest.fn();
		let blocked = false;
		const zone = installDropZone({root: document.getElementById("pt-root"), onFile, toasts, isBlocked: () => blocked});

		expect(drag("dragenter", [], ["text/plain"]).defaultPrevented).toBe(false);
		expect(zone.overlay.hidden).toBe(true);

		drag("drop", [fakeFile("a.json", "{}"), fakeFile("b.json", "{}")]);
		expect(onFile).not.toHaveBeenCalled();
		expect(document.querySelector("#pt-toasts .toast--warn")?.textContent).toMatch(/^Drop one file at a time/);

		blocked = true;
		drag("dragenter");
		expect(zone.overlay.hidden).toBe(true);
		drag("drop", [fakeFile("a.json", "{}")]);
		expect(onFile).not.toHaveBeenCalled();
	});
});

describe("Settings rules sections", () => {
	const mkSettings = async (getEditToken) => {
		document.body.innerHTML = `<div id="pt-settings-body"></div>`;
		const store = await mkStore();
		const onImportFile = jest.fn();
		const body = document.getElementById("pt-settings-body");
		const settings = mountSettings({store, mount: body, onImportFile, getEditToken});
		const q = sel => body.querySelector(sel);
		return {store, settings, body, q, onImportFile};
	};

	test("the exhaustion select offers the engine's variant ids and writes them", async () => {
		const {store, q} = await mkSettings();
		const select = q("#pt-set-exhaustion");
		expect([...select.options].map(o => o.value).sort()).toEqual(Object.values(EXHAUSTION_RULES).sort());
		expect(select.value).toBe(store.getSettings().exhaustionRules);

		for (const v of ["standard", "2024", "thelemar"]) {
			select.value = v;
			select.dispatchEvent(new Event("change", {bubbles: true}));
			expect(store.getSettings().exhaustionRules).toBe(v);
		}
		select.value = "standard";
		select.dispatchEvent(new Event("change", {bubbles: true}));
		expect(q("#pt-set-exhaustion-d").textContent).toMatch(/up to 6 levels/);
		store.setSettings({exhaustionRules: "thelemar"});
		expect(select.value).toBe("thelemar");
		expect(q("#pt-set-exhaustion-d").textContent).toMatch(/up to 10 levels/);
	});

	test("the TGTT master switch enables the sub-rules, which write their thelemar_* keys", async () => {
		const {store, q} = await mkSettings();
		const master = q(`[data-setting="pt-set-tgtt"]`);
		const carry = q(`[data-setting="pt-set-carry"]`);
		expect(master.getAttribute("aria-checked")).toBe("false");
		expect(carry.disabled).toBe(true);
		expect(carry.closest(".set-row").classList.contains("is-off")).toBe(true);

		master.click();
		expect(store.getSettings().enableTgtt).toBe(true);
		expect(master.getAttribute("aria-checked")).toBe("true");
		expect(carry.disabled).toBe(false);

		const keys = {carry: "thelemar_carryWeight", jumping: "thelemar_jumping", linguistics: "thelemar_linguisticsBonus", criticalRolls: "thelemar_criticalRolls"};
		for (const [id, key] of Object.entries(keys)) {
			const btn = q(`[data-setting="pt-set-${id}"]`);
			const before = !!store.getSettings()[key];
			expect(btn.getAttribute("aria-checked")).toBe(String(before));
			btn.click();
			expect(store.getSettings()[key]).toBe(!before);
			expect(btn.getAttribute("aria-checked")).toBe(String(!before));
		}
	});

	test("a settings change keeps every node and the focus where it was (no rebuild)", async () => {
		const {store, body, q} = await mkSettings();
		const nodes = [...body.querySelectorAll("*")];
		const master = q(`[data-setting="pt-set-tgtt"]`);
		master.focus();
		master.click();
		store.setSettings({exhaustionRules: "2024"});
		expect(document.activeElement).toBe(master);
		expect([...body.querySelectorAll("*")]).toEqual(nodes);
	});

	test("the picker passes the original grant even if editing was lost and regained during selection", async () => {
		const original = new AbortController();
		let token = original.signal;
		const {q, onImportFile} = await mkSettings(() => token);
		const input = q("#pt-set-import-file");
		const clicked = jest.fn();
		input.addEventListener("click", clicked);
		q(`[data-setting="import-file"]`).click();
		expect(clicked).toHaveBeenCalled();
		original.abort();
		token = new AbortController().signal;
		const f = fakeFile("kira.json", "{}");
		Object.defineProperty(input, "files", {value: [f], configurable: true});
		input.dispatchEvent(new Event("change"));
		expect(onImportFile).toHaveBeenCalledWith(f, original.signal);
	});

	test("destroy removes the sections and stops listening", async () => {
		const {store, settings, body} = await mkSettings();
		settings.destroy();
		expect(body.children).toHaveLength(0);
		expect(() => store.setSettings({enableTgtt: true})).not.toThrow();
	});
});
