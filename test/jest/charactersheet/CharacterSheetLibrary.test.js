/** @jest-environment jsdom */

import {jest} from "@jest/globals";
import {CharacterSheetLibrary} from "../../../js/charactersheet/charactersheet-library.js";
import {CharacterSheetModal} from "../../../js/charactersheet/charactersheet-modal.js";

const get = selector => document.querySelector(selector);
const action = (name, parent = document) => parent.querySelector(`[data-action="${name}"]`);
const visibleRows = () => [...document.querySelectorAll("li:not([hidden])")];
const search = value => {
	const input = get("input[type=search]");
	input.value = value;
	input.dispatchEvent(new Event("input", {bubbles: true}));
};

// Keep the real CharacterSheetModal keyboard and focus behavior. Only stand in for the site shell.
beforeEach(() => {
	document.body.innerHTML = `<button id="opener">Characters</button>`;
	get("#opener").focus();
	globalThis.ee = strings => {
		const template = document.createElement("template");
		template.innerHTML = strings[0];
		return template.content.firstElementChild;
	};
	globalThis.EventUtil = {isInInput: event => event.target instanceof HTMLInputElement};
	globalThis.UiUtil = {
		pGetShowModal: async opts => {
			const eleModal = document.createElement("div");
			const eleModalInner = document.createElement("div");
			const title = document.createElement("h4");
			title.textContent = opts.title;
			eleModal.append(title, opts.eleTitleSplit, eleModalInner);
			document.body.append(eleModal);
			const {promise, resolve} = Promise.withResolvers();
			return {
				eleModal,
				eleModalInner,
				doClose: async (...args) => {
					if (opts.fnCanClose?.() === false) return false;
					await opts.cbClose(...args);
					eleModal.remove();
					resolve(args);
				},
				pGetResolved: () => promise,
			};
		},
	};
});

afterEach(() => {
	document.body.replaceChildren();
	delete window.matchMedia;
});

async function show (overrides = {}, pRun = jest.fn()) {
	const view = {savedCharacters: [], rosterStatus: "ready", reopen: true, ...overrides};
	const getView = jest.fn(() => view);
	const modal = await CharacterSheetLibrary.pShow({getView, pRun});
	return {modal, view, getView, pRun};
}

describe("Local character library", () => {
	it("shows the live sheet once, filters names and multiclass rows without rereading or writing, and restores keyboard focus", async () => {
		const longName = `Rin ${"x".repeat(120)} <b>One</b>`;
		const wizard = {id: "w", name: longName, classes: [{name: "Wizard", level: 4}, {name: "Rogue", level: 2}], _savedAt: 1777777777777};
		Object.defineProperty(wizard, "inventory", {enumerable: true, get: () => { throw new Error("The list must not read character contents."); }});
		const {modal, getView, pRun} = await show({
			active: {id: "a", name: longName, classes: [{name: "Bard", level: 3}]},
			savedCharacters: [wizard, {id: "a", name: "Old name"}, {id: "b", name: ""}],
			saveStatus: "saved",
		});
		const input = get("input[type=search]");
		expect(document.activeElement).toBe(input);
		const [current, other, unnamed] = visibleRows();
		expect(current.getAttribute("aria-current")).toBe("true");
		expect(current.textContent).toContain("Level 3 · Bard");
		expect(current.textContent).toContain(longName);
		expect(get("li b")).toBeNull();
		expect(get("ul").textContent).not.toContain("Old name");
		expect(other.textContent).toContain("Level 6 · Wizard 4 / Rogue 2");
		expect(other.textContent).toContain(new Date(wizard._savedAt).toLocaleString());
		expect(unnamed.textContent).toContain("Unnamed Character");
		expect(unnamed.textContent).toContain("Level 0");
		expect(unnamed.textContent).toContain("time unknown");
		search("  RoGUE  rin ");
		expect(visibleRows()).toEqual([other]);
		action("delete", current).click();
		search("never matches");
		expect(visibleRows()).toHaveLength(0);
		expect(get("[role=status]").textContent).toContain("No matches");
		get("[data-role=clear]").click();
		expect(visibleRows()).toHaveLength(3);
		expect(getView).toHaveBeenCalledTimes(1);
		expect(pRun).not.toHaveBeenCalled();
		input.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true}));
		await modal.pGetResolved();
		await new Promise(resolve => setTimeout(resolve, 0));
		expect(document.activeElement).toBe(get("#opener"));
	});

	it("withholds ambiguous targets without hiding the current sheet or pretending the roster is empty", async () => {
		const {view, modal, pRun} = await show({
			active: {id: "a", name: "Current"},
			savedCharacters: [{id: "b", name: "Kai"}],
			reopen: null,
		});
		search("Kai");
		view.savedCharacters.push({id: "b", name: "Not Kai"});
		modal.render();
		expect(get("[role=alert]").textContent).toContain("Retry");
		expect(get("[role=status]").textContent).not.toMatch(/No matches|No saved/);
		expect(action("delete")).toBeNull();
		expect(action("reopen").disabled).toBe(true);
		expect(visibleRows()).toHaveLength(1);
		action("export", visibleRows()[0]).click();
		expect(pRun).toHaveBeenCalledWith({action: "export", id: "a", source: "current", expected: null});
	});

	it.each(["open", "duplicate", "export", "delete"])("routes %s by displayed ID and recovery provenance, never by index or active name", async command => {
		const id = `b"]`;
		const recovery = {id, name: "Sage", classes: [{name: "Monk", level: 5}], _saveRevision: "rescued"};
		const {view, pRun} = await show({
			active: {id: "a", name: "Sage"},
			savedCharacters: [{id: "a", name: "Sage"}, {id, name: "Older copy"}],
			recoveryCharacters: [recovery, {id: "mirror-only", name: "Another rescue"}],
		});
		expect(visibleRows()).toHaveLength(3);
		search("Monk");
		const [row] = visibleRows();
		expect(row.textContent).toContain("Recovery copy");
		const button = action(command, row);
		expect(button.getAttribute("aria-label")).toContain("Sage, Level 5 · Monk, Recovery copy");
		view.savedCharacters.reverse();
		view.recoveryCharacters = [];
		button.click();
		expect(pRun).toHaveBeenCalledTimes(1);
		expect(pRun.mock.calls[0][0]).toEqual({action: command, id, source: "recovery", expected: recovery});
		expect(pRun.mock.calls[0][0].expected).toBe(recovery);
		await Promise.resolve();
		expect(get("input[type=search]").value).toBe("Monk");
		expect(visibleRows()).toHaveLength(0);
	});

	it("disambiguates identical legacy saves and never dispatches a detached row after a refresh", async () => {
		const a = {id: "id-a", name: "Kai"};
		const b = {id: "id-b", name: "Kai"};
		const {modal, view, pRun} = await show({savedCharacters: [a, b]});
		const [first, second] = visibleRows();
		expect(first.textContent).toContain(a.id);
		expect(second.textContent).toContain(b.id);
		const stale = action("delete", second);
		stale.focus();
		view.savedCharacters = [b, a];
		modal.render();
		stale.click();
		expect(pRun).not.toHaveBeenCalled();
		expect(document.activeElement).toBe(action("delete", visibleRows()[0]));
		document.activeElement.click();
		expect(pRun).toHaveBeenCalledWith({action: "delete", id: b.id, source: "saved", expected: b});
	});

	it("offers the separate bulk workflow only from the unfiltered roster", async () => {
		const {pRun} = await show({savedCharacters: [{id: "a", name: "Kai"}, {id: "b", name: "Iris"}]});
		const bulk = action("bulkDelete");
		expect(bulk.closest("li")).toBeNull();
		search("Kai");
		expect(bulk.closest("[hidden]")).not.toBeNull();
		bulk.click();
		expect(pRun).not.toHaveBeenCalled();
		search("");
		bulk.click();
		expect(pRun).toHaveBeenCalledWith({action: "bulkDelete"});
	});

	it("separates loading, read failure and empty; keeps the device preference and a live draft available", async () => {
		const {modal, view, pRun} = await show({
			active: {id: "draft", name: "Unfinished"},
			saveStatus: "draft",
			savedCharacters: [{id: "stale", name: "Stale"}],
			rosterStatus: "loading",
		});
		expect(get("[role=status]").textContent).toContain("Loading");
		expect(get("ul").textContent).not.toContain("Stale");
		expect(action("reopen").checked).toBe(true);
		view.rosterStatus = "error";
		modal.render();
		expect(get("[role=alert]").textContent).toContain("Could not read");
		expect(get("[role=status]").textContent).not.toContain("No saved");
		expect(action("new").disabled).toBe(true);
		expect(action("export").disabled).toBe(false);
		pRun.mockImplementationOnce(() => { view.rosterStatus = "ready"; view.savedCharacters = []; });
		action("retry").click();
		await Promise.resolve();
		expect(pRun).toHaveBeenCalledWith({action: "retry"});
		expect(get("[role=status]").textContent).toContain("No saved characters");
		expect(visibleRows()[0].textContent).toContain("Unsaved draft");
		expect(action("delete")).toBeNull();
		expect(action("new").disabled).toBe(false);
		expect(action("import").disabled).toBe(false);
		pRun.mockReturnValueOnce({error: "Preference could not be saved."});
		action("reopen").click();
		await Promise.resolve();
		expect(pRun).toHaveBeenLastCalledWith({action: "reopen", enabled: false});
		expect(action("reopen").checked).toBe(true);
		expect(get("[role=alert]").textContent).toContain("Preference could not be saved");
		pRun.mockImplementationOnce(({enabled}) => { view.reopen = enabled; });
		action("reopen").click();
		await Promise.resolve();
		expect(action("reopen").checked).toBe(false);
	});

	it("blocks conflicting actions during a save, then offers retry and export of the live edits on failure", async () => {
		const saved = {id: "a", name: "Iris"};
		const {modal, view, pRun} = await show({
			active: {id: "a", name: "Iris edited"},
			savedCharacters: [saved, {id: "b", name: "Kai"}],
			saveStatus: "saving",
		});
		expect(get("[role=status]").textContent).toContain("Saving");
		for (const name of ["new", "import", "open", "duplicate", "export", "delete"]) action(name).click();
		expect(pRun).not.toHaveBeenCalled();
		view.saveStatus = "error";
		modal.render();
		expect(get("[role=alert]").textContent).toContain("Save failed");
		expect(action("open").disabled).toBe(true);
		action("export").click();
		expect(pRun).toHaveBeenCalledWith({action: "export", id: "a", source: "current", expected: saved});
		await Promise.resolve();
		pRun.mockImplementationOnce(() => { view.saveStatus = "saved"; });
		action("retrySave").click();
		await Promise.resolve();
		expect(pRun).toHaveBeenLastCalledWith({action: "retrySave", id: "a"});
		expect(action("open").disabled).toBe(false);
		expect(get("[role=alert]").textContent).toBe("");
	});

	it("serializes pending commands and preserves the query and focus if a stale confirmation is refused", async () => {
		const {promise, resolve} = Promise.withResolvers();
		const {view, pRun} = await show({savedCharacters: [{id: "a", name: "Iris"}, {id: "b", name: "Kai"}]}, jest.fn(() => promise));
		search("Kai");
		const button = action("delete", visibleRows()[0]);
		button.focus();
		button.click();
		button.click();
		action("new").click();
		expect(get("ul").getAttribute("aria-busy")).toBe("true");
		expect(pRun).toHaveBeenCalledTimes(1);
		view.savedCharacters = view.savedCharacters.slice(0, 1);
		resolve({error: "That character is no longer saved."});
		await promise;
		expect(get("[role=alert]").textContent).toContain("no longer saved");
		expect(get("input[type=search]").value).toBe("Kai");
		expect(document.activeElement).toBe(get("input[type=search]"));
		expect(visibleRows()).toHaveLength(0);
		expect(action("new").disabled).toBe(false);
	});

	it("restores Import after a non-focusing tap even after the nested modal's deferred focus restore", async () => {
		const opened = Promise.withResolvers();
		await show({}, async ({focusRestoreTarget}) => {
			const modal = await CharacterSheetModal.pGetShow({title: "Import Character", focusRestoreTarget});
			CharacterSheetModal.focusFirst(modal.eleModal);
			opened.resolve(modal);
			await modal.pGetResolved();
		});
		action("reopen").focus();
		const button = action("import");
		button.click();
		const modal = await opened.promise;
		await modal.doClose(false);
		await new Promise(resolve => setTimeout(resolve, 0));
		expect(document.activeElement).toBe(button);
	});

	it.each(["new", "import"])("keeps the touch keyboard closed and closes for %s only on controller instruction", async command => {
		window.matchMedia = () => ({matches: true});
		const {modal, pRun} = await show();
		expect(document.activeElement).toBe(get(".charsheet__library"));
		const button = action(command);
		button.click();
		await Promise.resolve();
		expect(get("[role=dialog]")).not.toBeNull();
		pRun.mockReturnValueOnce({isClose: true});
		button.click();
		await expect(modal.pGetResolved()).resolves.toEqual([true, command]);
		expect(pRun).toHaveBeenLastCalledWith(command === "import" ? {action: command, focusRestoreTarget: button} : {action: command});
		expect(get("[role=dialog]")).toBeNull();
	});
});
