import {readFileSync} from "node:fs";
import {expect, test} from "@playwright/test";
import {CharacterSheetPage} from "../pages/CharacterSheetPage";
import {dropFile, flush, focusKey, getChars, getPublishedParty, openTracker, row, sheetExport, watchErrors} from "../utils/partyTracker";

/*
 * Party Tracker page (partytracker.html), core table flows: adding a character, HP editing (focus stays put),
 * conditions with the rules hover, lenses, the Travel load editor, themes, undo, and importing Character Sheet
 * exports by file picker and by drag-and-drop. Check bar, glance band, drawer/settings and DM Screen interplay
 * live in their own partytracker-*.spec.ts files.
 */

const fixture = (name: string) => ({name, mimeType: "application/json", buffer: readFileSync(`test/jest/charactersheet/fixtures/${name}`)});
const cleric = fixture("lorian-tempest-cleric.json");
const sheetModule = /\/js\/charactersheet\/charactersheet-state\.js(?:\?.*)?$/;
const calculated = {importStatus: "calculated", speed: {climb: 30}, skillBonuses: {arcana: 5, athletics: 3}};

test.describe("Party Tracker page: core table", () => {
	test("add, HP edit keeps focus, damage toast undo and Ctrl/Cmd+Z", async ({page}) => {
		const errs = watchErrors(page);
		const [id] = await openTracker(page, {chars: [{name: "Brianna", hp: {current: 30, max: 30, temp: 0}}]});
		await expect(page.locator("#pt-meta")).toContainText("1 character");

		// Add from the header: a new row appears and the drawer opens on it.
		await page.locator("#pt-add-btn").click();
		await expect(page.locator("tr.row")).toHaveCount(2);
		await expect(page.locator("#pt-drawer")).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(page.locator("#pt-drawer")).toBeHidden();

		// Click HP → typed number is damage → Enter commits and focus returns to the same HP button.
		const hpBtn = row(page, id).locator(`[data-fk="hp:${id}"]`);
		await hpBtn.click();
		const hpInput = page.locator(`[data-fk="hp-input:${id}"]`);
		await expect(hpInput).toBeFocused();
		await hpInput.fill("7");
		await hpInput.press("Enter");
		await expect(row(page, id).locator(`[data-fk="hp:${id}"]`)).toHaveAttribute("aria-label", /HP 23 of 30/);
		expect(await focusKey(page)).toBe(`hp:${id}`);

		const toast = page.locator("#pt-toasts .toast").filter({hasText: "7 damage to Brianna"});
		await expect(toast).toBeVisible();
		await toast.locator('[data-t="undo"]').click();
		await expect(row(page, id).locator(`[data-fk="hp:${id}"]`)).toHaveAttribute("aria-label", /HP 30 of 30/);

		// Quick buttons, then the global undo key.
		// Quick ±1/±5 buttons only show on wide screens (≥1600px) without an active check.
		await page.setViewportSize({width: 1680, height: 900});
		await row(page, id).hover();
		await page.locator(`[data-fk="hp-q:${id}:-5"]`).click();
		await expect(row(page, id).locator(`[data-fk="hp:${id}"]`)).toHaveAttribute("aria-label", /HP 25 of 30/);
		await page.keyboard.press("ControlOrMeta+z");
		await expect(row(page, id).locator(`[data-fk="hp:${id}"]`)).toHaveAttribute("aria-label", /HP 30 of 30/);
		expect((await getChars(page)).find(c => c.id === id).hp.current).toBe(30);

		// Healing ("+N") gets the same Undo toast as damage.
		const hpAt = (n: number) => expect(row(page, id).locator(`[data-fk="hp:${id}"]`)).toHaveAttribute("aria-label", new RegExp(`HP ${n} of 30`));
		for (const v of ["10", "+4"]) {
			await row(page, id).locator(`[data-fk="hp:${id}"]`).click();
			await page.locator(`[data-fk="hp-input:${id}"]`).fill(v);
			await page.locator(`[data-fk="hp-input:${id}"]`).press("Enter");
		}
		await hpAt(24);
		const healToast = page.locator("#pt-toasts .toast").filter({hasText: "4 healing to Brianna"});
		await expect(healToast).toBeVisible();
		await healToast.locator('[data-t="undo"]').click();
		await hpAt(20);
		await page.keyboard.press("ControlOrMeta+z");
		await hpAt(30);

		expect(errs).toEqual([]);
	});

	test("conditions: popover toggles, chip hover shows the rules, chip remove", async ({page}) => {
		const errs = watchErrors(page);
		const [id] = await openTracker(page, {chars: [{name: "Brianna", hp: {current: 30, max: 30, temp: 0}}]});

		await page.locator(`[data-fk="cond-add:${id}"]`).click();
		const pop = page.locator("#pt-pop");
		await expect(pop).toBeVisible();
		await page.locator("#pt-pop-q").fill("pois");
		const item = pop.locator('.pi[data-name="Poisoned"]');
		await item.click();
		await expect(item).toHaveAttribute("aria-pressed", "true");
		await page.keyboard.press("Escape");
		await expect(pop).toBeHidden();

		const tip = row(page, id).locator(`[data-fk="cond-tip:${id}:Poisoned"]`);
		await expect(tip).toBeVisible();
		await tip.hover();
		const hw = page.locator(".ve-hwin").filter({hasText: "Poisoned"});
		await expect(hw).toBeVisible();
		await expect(hw).toContainText(/disadvantage on attack rolls/i);
		await page.mouse.move(5, 5);
		await page.keyboard.press("Escape");

		await row(page, id).locator(`[data-fk="cond-rm:${id}:Poisoned"]`).click();
		await expect(tip).toHaveCount(0);
		expect((await getChars(page)).find(c => c.id === id).conditions).toEqual([]);

		expect(errs).toEqual([]);
	});

	test("lens keys, Travel load editor and a theme switch", async ({page}) => {
		const errs = watchErrors(page);
		const [id] = await openTracker(page, {chars: [{name: "Brianna", currentWeight: 40, abilities: {str: 14, dex: 10, con: 10, int: 10, wis: 10, cha: 10}}]});
		const root = page.locator("#pt-root");

		for (const [key, lens] of [["2", "exploration"], ["3", "social"], ["5", "skills"], ["1", "combat"], ["4", "travel"]]) {
			await page.keyboard.press(key);
			await expect(root).toHaveAttribute("data-pt-lens", lens);
		}

		// Travel: the load cell edits the carried weight (a number sets, +N adds, −N drops).
		await page.locator(`[data-fk="load:${id}"]`).click();
		const input = page.locator(`[data-fk="load-input:${id}"]`);
		await expect(input).toBeFocused();
		await input.fill("+10");
		await page.locator(`[data-fk="load-go:${id}"]`).click();
		await expect.poll(async () => (await getChars(page)).find(c => c.id === id).currentWeight).toBe(50);
		await expect(row(page, id).locator(`[data-fk="load:${id}"]`)).toContainText("50");

		// Lamp-lit is the default (no attribute); Settings switches the theme on the root.
		await expect(root).not.toHaveAttribute("data-pt-theme", /.+/);
		await page.locator("#pt-settings-btn").click();
		await page.locator("#pt-settings").getByRole("radio", {name: /Forge/}).click();
		await expect(root).toHaveAttribute("data-pt-theme", "forge");
		await page.keyboard.press("Escape");

		expect(errs).toEqual([]);
	});

	test("import from the file picker: added, updated with undo, and bad files", async ({page}) => {
		const errs = watchErrors(page);
		await openTracker(page);
		const kira = sheetExport();
		const file = (name: string, text: string) => ({name, mimeType: "application/json", buffer: Buffer.from(text)});

		await page.locator("#pt-settings-btn").click();
		await page.locator("#pt-set-import-file").setInputFiles(file("kira.json", JSON.stringify(kira)));
		await expect(page.locator("#pt-toasts")).toContainText("Added Kira");
		await expect(page.locator("tr.row")).toHaveCount(1);

		// Same sheet id → updated in place, with an undo.
		await page.locator("#pt-set-import-file").setInputFiles(file("kira.json", JSON.stringify({...kira, hp: {current: 12, max: 40, temp: 0}})));
		const upd = page.locator("#pt-toasts .toast").filter({hasText: "Updated Kira"});
		await expect(upd).toBeVisible();
		await expect(page.locator("tr.row")).toHaveCount(1);
		expect((await getChars(page))[0].hp.current).toBe(12);
		await upd.locator('[data-t="undo"]').click();
		await expect.poll(async () => (await getChars(page))[0].hp.current).toBe(30);

		await page.locator("#pt-set-import-file").setInputFiles(file("junk.json", "{not json"));
		await expect(page.locator("#pt-toasts")).toContainText("Couldn't read junk.json");
		await page.locator("#pt-set-import-file").setInputFiles(file("brew.json", JSON.stringify({_meta: {sources: []}, monster: []})));
		await expect(page.locator("#pt-toasts")).toContainText("brew.json isn't a Character Sheet export");
		await expect(page.locator("tr.row")).toHaveCount(1);

		expect(errs).toEqual([]);
	});

	test("real Character Sheet exports import with the sheet's own AC, speeds and skill totals", async ({page}) => {
		const errs = watchErrors(page);
		const warnings: string[] = [];
		page.on("console", m => { if (m.type() === "warning" && /Party Tracker/.test(m.text())) warnings.push(m.text()); });
		await openTracker(page);

		await page.locator("#pt-settings-btn").click();
		await page.locator("#pt-set-import-file").setInputFiles(fixture("D_kaios_Petri_2_v2.json"));
		await expect(page.locator("#pt-toasts")).toContainText("Added");
		await page.locator("#pt-set-import-file").setInputFiles(cleric);
		await expect(page.locator("tr.row")).toHaveCount(2);

		const chars = await getChars(page);
		const petri = chars.find(c => /Petri/i.test(c.name));
		const lorian = chars.find(c => /Lorian/i.test(c.name));
		// Studded leather (12) + Dex 20: the importer used to give every character AC 10.
		expect(petri.ac).toBe(17);
		expect(lorian.ac).toBe(12);
		// Only the Character Sheet's own maths gives these (climb from a feature, skill extras from feats/items).
		expect(lorian.speed.climb).toBe(30);
		expect(lorian.sheetBonuses.skills).toMatchObject({athletics: 4, arcana: 5, religion: 5});
		expect(warnings).toEqual([]);

		const roster = await getPublishedParty(page);
		expect(roster.find(c => /Petri/i.test(c.name))).toMatchObject({ac: 17, importStatus: "calculated"});
		expect(roster.find(c => /Lorian/i.test(c.name))).toMatchObject(calculated);
		await expect(page.getByRole("button", {name: /Retry calculation/})).toHaveCount(0);

		expect(errs).toEqual([]);
	});

	test("Rowan's downloaded Champion sheet keeps AC 12 and 54 HP through the roster", async ({page}) => {
		await page.route("**/homebrew/index.json", route => route.fulfill({json: {toImport: []}}));
		const sheet = new CharacterSheetPage(page);
		await sheet.goto();
		await sheet.spawnCharacter(JSON.stringify({name: "Rowan", race: "Human", seed: "rowan", classes: ["fighter/champion/5"]}));
		expect(await sheet.getAC()).toBe(12);
		expect(await sheet.getMaxHp()).toBe(54);
		if ((await page.locator("#charsheet-header-secondary").getAttribute("class"))?.includes("charsheet__header-row--collapsed")) {
			await page.locator("#charsheet-btn-more").click();
		}
		await sheet.btnExport.click({timeout: 5000});
		const pending = page.waitForEvent("download");
		await page.getByRole("dialog", {name: /Export Character$/}).getByRole("button", {name: "Download"}).click();
		const file = await pending;
		await openTracker(page);
		await dropFile(page, {name: file.suggestedFilename(), text: readFileSync(await file.path(), "utf8")});
		await expect(page.locator("tr.row")).toHaveCount(1);
		const expected = {name: "Rowan", importStatus: "calculated", ac: 12, hp: {current: 54, max: 54}};
		expect(await getChars(page)).toMatchObject([expected]);
		expect(await getPublishedParty(page)).toMatchObject([expected]);
	});

	test("blocked sheet module: mark estimates, retry a failed load and retain live damage", async ({page}) => {
		const errs = watchErrors(page);
		const requests: string[] = [];
		await page.route(sheetModule, route => {
			requests.push(route.request().url());
			return route.abort();
		});
		await openTracker(page);
		await dropFile(page, {name: cleric.name, text: cleric.buffer.toString()});
		await expect(page.locator("tr.row")).toHaveCount(1);
		const [before] = await getPublishedParty(page);
		expect(before).toMatchObject({speed: {climb: 0}, skillBonuses: {arcana: 0, athletics: -1}});
		expect(requests).toHaveLength(1);
		const member = row(page, before.id);
		await expect(member).toContainText("Estimated");
		await expect(page.locator("#pt-toasts .toast--warn")).toContainText("Estimated");
		expect(before.importStatus).toBe("estimated");
		const retry = member.getByRole("button", {name: /Retry calculation/});
		await retry.click();
		await expect(page.locator("#pt-toasts")).toContainText("Still estimated");
		expect(requests).toHaveLength(2);
		expect(await getPublishedParty(page)).toEqual([before]);
		await page.unroute(sheetModule);

		await page.setViewportSize({width: 375, height: 760});
		await member.locator("[data-act=hp]").click();
		const input = member.locator(`[data-fk="hp-input:${before.id}"]`);
		await input.fill("7");
		await input.press("Enter");
		await expect(retry).toBeInViewport();
		await retry.press("Enter");
		await expect(retry).toHaveCount(0);
		await expect(member).not.toContainText("Estimated");
		expect(await getPublishedParty(page)).toMatchObject([{...calculated, id: before.id, characterSheetId: before.characterSheetId, hp: {current: 92}}]);
		expect(errs).toEqual([]);
	});

	test("after reload, retry requires the original export; a failed re-import cannot downgrade it", async ({page}) => {
		const errs = watchErrors(page);
		await page.route(sheetModule, route => route.abort());
		await openTracker(page);
		await dropFile(page, {name: cleric.name, text: cleric.buffer.toString()});
		await expect(page.locator("tr.row")).toHaveCount(1);
		await flush(page);
		await page.unroute(sheetModule);
		await page.reload();
		await expect(page.locator("#pt-add-btn")).toBeEnabled();
		await page.keyboard.press("5");
		await expect(page.locator("#pt-root")).toHaveAttribute("data-pt-lens", "skills");
		const retry = page.getByRole("button", {name: /Retry calculation/});
		await expect(retry).toBeEnabled();
		// The sticky Skills name column must not squeeze the action into a vertical strip.
		const box = await retry.boundingBox();
		expect(box?.width).toBeGreaterThan(95);
		expect(box?.height).toBeLessThan(60);
		const [before] = await getPublishedParty(page);
		expect(before.importStatus).toBe("estimated");
		const choose = async (file: typeof cleric) => {
			const picker = page.waitForEvent("filechooser");
			await retry.click();
			await (await picker).setFiles(file);
		};
		await choose({...cleric, buffer: Buffer.from(JSON.stringify({...JSON.parse(cleric.buffer.toString()), name: "Different snapshot"}))});
		await expect(page.locator("#pt-toasts")).toContainText("original export");
		expect(await getPublishedParty(page)).toEqual([before]);
		await choose(cleric);
		await expect(retry).toHaveCount(0);
		const after = await getPublishedParty(page);
		expect(after).toMatchObject([{id: before.id, ...calculated}]);
		await page.route(sheetModule, route => route.abort());
		await page.reload();
		await expect(page.locator("#pt-add-btn")).toBeEnabled();
		await dropFile(page, {name: cleric.name, text: cleric.buffer.toString()});
		await expect(page.locator("#pt-toasts")).toContainText("Kept Lorian");
		expect(await getPublishedParty(page)).toEqual(after);
		expect(errs).toEqual([]);
	});

	test("retry started before a takeover cannot commit even after taking control back", async ({page, context}) => {
		const errs = watchErrors(page);
		await page.route(sheetModule, route => route.abort());
		await openTracker(page);
		await dropFile(page, {name: cleric.name, text: cleric.buffer.toString()});
		const retry = page.getByRole("button", {name: /Retry calculation/});
		await expect(retry).toBeEnabled();
		const before = await getPublishedParty(page);
		const other = await context.newPage();
		await openTracker(other);
		await expect(other.getByRole("button", {name: /Retry calculation/})).toBeDisabled();
		await page.unroute(sheetModule);
		const hold = Promise.withResolvers<void>();
		await page.route(sheetModule, async route => { await hold.promise; await route.continue(); });
		const request = page.waitForRequest(sheetModule);
		await retry.click();
		await request;
		await other.getByRole("button", {name: "Take over editing"}).click();
		await expect(other.locator("#pt-add-btn")).toBeEnabled();
		await page.getByRole("button", {name: "Take over editing"}).click();
		await expect(page.locator("#pt-add-btn")).toBeEnabled();
		hold.resolve();
		await expect(page.locator("#pt-toasts")).toContainText("Editing control changed");
		await expect(retry).toBeEnabled();
		expect(await getPublishedParty(page)).toEqual(before);
		expect(errs).toEqual([]);
	});

	test("drag-and-drop reaches the importer, not the site's homebrew loader", async ({page}) => {
		const errs = watchErrors(page);
		await openTracker(page);
		// The site-wide BrewUtil drop handler sits on document.body and would install a dropped JSON as homebrew
		// (and reload). The page's capture-phase listener on document must win.
		await page.evaluate(() => {
			(window as any).__ptNoReload = true;
			(globalThis as any).BrewUtil2?._initSharedDragDrop?.();
			(globalThis as any).PrereleaseUtil?._initSharedDragDrop?.();
		});
		const brewBefore = await page.evaluate(async () => JSON.stringify(await (globalThis as any).StorageUtil.pGet("HOMEBREW_2_STORAGE")));

		await dropFile(page, {name: "kira.json", text: JSON.stringify(sheetExport())});
		await expect(page.locator("#pt-toasts")).toContainText("Added Kira");
		await expect(page.locator("tr.row")).toHaveCount(1);

		await page.waitForTimeout(500);
		expect(await page.evaluate(() => (window as any).__ptNoReload)).toBe(true);
		expect(await page.evaluate(async () => JSON.stringify(await (globalThis as any).StorageUtil.pGet("HOMEBREW_2_STORAGE")))).toBe(brewBefore);
		await expect(page.locator(".pt-drop")).toBeHidden();

		expect(errs).toEqual([]);
	});
});
