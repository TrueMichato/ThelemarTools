import {expect, type Page} from "@playwright/test";

/*
 * Shared helpers for the Party Tracker page specs (test/e2e/specs/partytracker-*.spec.ts). Characters are seeded
 * through the page's own store (`import("/js/partytracker.js")` → `store`), so every spec exercises the same
 * write path the UI uses, and the page re-renders from the store's change events exactly as it does for a click.
 */

export const PT_PAGE = "/partytracker.html";
export const PT_STORAGE = "PARTY_TRACKER_STORAGE";
export const DM_STORAGE = "DMSCREEN_STORAGE";
export const ROSTER_KEY = "partyRoster.v1";
export const HELP_SEEN_KEY = "partyTracker.helpSeen";
/** `PANEL_TYP_PARTY_TRACKER` in js/dmscreen/dmscreen-consts.js. */
export const DM_PARTY_PANEL = 22;

/** The file input is transparent; the label paints the button and its focus ring. */
export const emptyBoardFit = (page: Page) => page.locator("#pt-board").evaluate(board => {
	const button = board.querySelector<HTMLElement>("#pt-empty .filebtn")!;
	const style = getComputedStyle(button);
	const outline = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
	const rect = button.getBoundingClientRect();
	const left = board.getBoundingClientRect().left + board.clientLeft;
	const right = left + board.clientWidth;
	return {
		outline,
		clearance: Math.min(rect.left - Math.max(0, left), Math.min(innerWidth, right) - rect.right) - outline,
		overflow: board.scrollWidth - board.clientWidth,
	};
});

/** Collect page errors and console errors, ignoring the known static-server noise. */
export const watchErrors = (page: Page) => {
	const errs: string[] = [];
	const known = (msg: string) => /sw-injector|Failed to load resource/.test(msg) || /GrimHollowPG24/.test(msg);
	page.on("pageerror", e => { if (!known(e.message)) errs.push(`pageerror: ${e.message}`); });
	page.on("console", m => { if (m.type() === "error" && !known(m.text())) errs.push(`console: ${m.text()}`); });
	return errs;
};

export type SeedChar = Record<string, unknown> & {name: string};

/**
 * Open the page, wait for the store, then seed `settings` and `chars`. Tips open only on request.
 * Returns the new characters' ids in order.
 */
export const openTracker = async (page: Page, {chars = [], settings = null, size = {width: 1440, height: 900}, tips = false}: {chars?: SeedChar[], settings?: Record<string, unknown> | null, size?: {width: number, height: number}, tips?: boolean} = {}) => {
	await page.setViewportSize(size);
	if (!tips) await page.addInitScript(k => localStorage.setItem(k, "1"), HELP_SEEN_KEY);
	await page.goto(PT_PAGE);
	await expect(page.locator("#pt-root")).toBeVisible();
	const ids = await seed(page, {chars, settings});
	if (tips) await page.locator("#pt-help-btn").click();
	return ids;
};

/** Add characters (and optionally change settings) through the page's store. */
export const seed = (page: Page, {chars = [], settings = null}: {chars?: SeedChar[], settings?: Record<string, unknown> | null}) => page.evaluate(async ({chars, settings}) => {
	const m = await import("/js/partytracker.js");
	await m.ready;
	if (settings) m.store.setSettings(settings);
	return chars.map(c => m.store.addCharacter(c) as string);
}, {chars, settings});

/** Read the store (a fresh copy) from the page. */
export const getChars = (page: Page) => page.evaluate(async () => {
	const m = await import("/js/partytracker.js");
	await m.ready;
	return m.store.getCharacters();
});

export const getSettings = (page: Page) => page.evaluate(async () => {
	const m = await import("/js/partytracker.js");
	await m.ready;
	return m.store.getSettings();
});

/** Save and publish anything the store has pending. */
export const flush = (page: Page) => page.evaluate(async () => {
	const m = await import("/js/partytracker.js");
	await m.ready;
	await m.store.pFlush();
});

/** Read the actual public projection, not the editable draft. */
export const getPublishedParty = async (page: Page) => {
	await flush(page);
	return page.evaluate(key => JSON.parse(localStorage.getItem(key) || "null").characters, ROSTER_KEY);
};

/** The table row for a character. */
export const row = (page: Page, id: string) => page.locator(`tr.row[data-id="${id}"]`);

/** `data-fk` of the focused element (the page's focus key), or null. */
export const focusKey = (page: Page) => page.evaluate(() => document.activeElement?.getAttribute("data-fk") ?? null);

/** A minimal Character Sheet export the importer accepts. */
export const sheetExport = (over: Record<string, unknown> = {}) => ({
	id: "cs-kira",
	name: "Kira",
	race: {name: "Elf"},
	classes: [{name: "Ranger", level: 5, source: "XPHB"}],
	abilities: {str: 12, dex: 16, con: 14, int: 10, wis: 14, cha: 8},
	hp: {current: 30, max: 40, temp: 0},
	skillProficiencies: {survival: 1},
	...over,
});

/** Drag a file onto the page the way a desktop drag does: dragenter → dragover → drop on `document.body`. */
export const dropFile = (page: Page, {name, text, type = "application/json"}: {name: string, text: string, type?: string}) => page.evaluate(({name, text, type}) => {
	const dt = new DataTransfer();
	dt.items.add(new File([text], name, {type}));
	const target = document.body;
	for (const t of ["dragenter", "dragover", "drop"]) target.dispatchEvent(new DragEvent(t, {bubbles: true, cancelable: true, dataTransfer: dt}));
}, {name, text, type});
