import {expect, test, type Page} from "@playwright/test";
import {DM_PARTY_PANEL, DM_STORAGE, ROSTER_KEY, getChars, openTracker, watchErrors} from "../utils/partyTracker";

/*
 * The Party Tracker page and the DM Screen (Phases 2 and 8). The DM Screen's Party Tracker panel is now a read-only
 * view of the shared `partyRoster.v1` roster, linking out to partytracker.html. Its old saved state is kept untouched
 * so the page can bring the party over: automatically on first open, or on demand from Settings.
 *
 * Fixture gotcha: a DM Screen panel without tabs must not carry `r` (tab state), or the board rejects the save.
 */

const legacySave = (characters: Record<string, unknown>[]) => ({
	mv: 1,
	sla: "1",
	sls: {1: {n: "Board", ps: [{x: 0, y: 0, w: 2, h: 2, t: DM_PARTY_PANEL, s: {characters, settings: {enableTgtt: true}}}], ex: []}},
});
const LEGACY_PARTY = [
	{id: "a1", n: "Aria", hp: {c: 10, m: 20, t: 0}, ac: 15},
	{id: "b2", n: "Bram", hp: {c: 0, m: 12, t: 0}, ac: 12},
];

const PANEL = ".dm-party__root--ro";

/** Open the DM Screen with `save` as its stored board. */
const openDmScreen = async (page: Page, save: object) => {
	await page.goto("/dmscreen.html");
	await page.waitForFunction(() => typeof (globalThis as any).StorageUtil?.pSet === "function");
	await page.evaluate(async ({key, save}) => { await (globalThis as any).StorageUtil.pSet(key, save); }, {key: DM_STORAGE, save});
	await page.reload();
	// The DM Screen loads every data index before building the board.
	await expect(page.locator(PANEL)).toBeVisible({timeout: 60_000});
};

const readDmSave = (page: Page) => page.evaluate(async key => JSON.stringify(await (globalThis as any).StorageUtil.pGet(key)), DM_STORAGE);

test.describe("Party Tracker page and the DM Screen", () => {
	test.setTimeout(120_000);

	test("legacy panel → page migrates the party → panel follows the live roster", async ({context}) => {
		const dm = await context.newPage();
		const dmErrs = watchErrors(dm);
		await openDmScreen(dm, legacySave(LEGACY_PARTY));

		// Before the page has run: the panel says where the party went, and its characters are safe.
		const panel = dm.locator(PANEL);
		await expect(panel).toContainText("The Party Tracker has moved to its own page");
		await expect(panel).toContainText("This panel's 2 characters are imported automatically");
		const link = panel.locator('a[href*="partytracker.html"]').first();
		await expect(link).toHaveAttribute("target", "_blank");
		const saveBefore = await readDmSave(dm);

		// First open of the page brings the party over and leaves the DM Screen's save byte-identical.
		const pt = await context.newPage();
		const ptErrs = watchErrors(pt);
		await openTracker(pt);
		await expect(pt.locator("#pt-toasts")).toContainText("Brought 2 characters over from your DM Screen");
		await expect(pt.locator("#pt-meta")).toContainText("2 characters");
		expect((await getChars(pt)).map(c => c.name)).toEqual(["Aria", "Bram"]);
		expect(await readDmSave(pt)).toBe(saveBefore);

		// The page publishes the roster; the open DM Screen picks it up without a reload.
		await expect(panel.locator(".dm-party__summary")).toContainText("2 characters", {timeout: 10_000});
		await expect(panel.locator(".dm-party__ro-row")).toHaveCount(2);
		await expect(panel.locator('a[href*="partytracker.html"]').first()).toBeVisible();

		await pt.evaluate(async () => {
			const m = await import("/js/partytracker.js");
			m.store.addCharacter({name: "Cole", hp: {current: 10, max: 10, temp: 0}});
			await m.store.pFlush();
		});
		await expect(panel.locator(".dm-party__summary")).toContainText("3 characters · HP 20/42 · 1 down", {timeout: 10_000});
		await expect(panel.locator(".dm-party__ro-row")).toHaveCount(3);
		await expect(panel).toContainText("Cole");

		// Reopening the page doesn't migrate twice.
		await pt.reload();
		await expect(pt.locator("#pt-meta")).toContainText("3 characters");
		await expect(pt.locator("#pt-toasts")).not.toContainText("Brought");

		expect(await readDmSave(dm)).toBe(saveBefore);
		expect(dmErrs).toEqual([]);
		expect(ptErrs).toEqual([]);
	});

	test("empty DM panel fills in live once the page has a party", async ({context}) => {
		const dm = await context.newPage();
		const dmErrs = watchErrors(dm);
		await openDmScreen(dm, legacySave([]));
		const panel = dm.locator(PANEL);
		await expect(panel).toContainText("No party yet");
		await expect(panel.locator('.dm-party__ro-empty a[href*="partytracker.html"]')).toHaveText(/Open Party Tracker/);
		expect(await dm.evaluate(k => localStorage.getItem(k), ROSTER_KEY)).toBeNull();

		const pt = await context.newPage();
		await openTracker(pt, {chars: [{name: "Dara", hp: {current: 7, max: 9, temp: 0}}]});
		await pt.evaluate(async () => { const m = await import("/js/partytracker.js"); await m.store.pFlush(); });

		await expect(panel.locator(".dm-party__summary")).toContainText("1 character", {timeout: 10_000});
		await expect(panel.locator(".dm-party__ro-row")).toHaveCount(1);
		await expect(panel).toContainText("Dara");
		expect(dmErrs).toEqual([]);
	});

	test("Settings → Import from the DM Screen replaces the party, with Undo", async ({page}) => {
		const errs = watchErrors(page);
		await openTracker(page, {chars: [{name: "Zed"}]});
		await page.evaluate(async ({key, save}) => { await (globalThis as any).StorageUtil.pSet(key, save); }, {key: DM_STORAGE, save: legacySave(LEGACY_PARTY)});

		await page.locator("#pt-settings-btn").click();
		await page.locator('[data-setting="import-dm"]').click();
		await expect.poll(async () => (await getChars(page)).map(c => c.name)).toEqual(["Aria", "Bram"]);
		await expect(page.locator("#pt-meta")).toContainText("2 characters");

		await page.keyboard.press("Escape");
		const toast = page.locator("#pt-toasts .toast").filter({has: page.locator('[data-t="undo"]')}).last();
		await toast.locator('[data-t="undo"]').click();
		await expect.poll(async () => (await getChars(page)).map(c => c.name)).toEqual(["Zed"]);
		expect(errs).toEqual([]);
	});
});
