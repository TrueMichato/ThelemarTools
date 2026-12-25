import {expect, test} from "@playwright/test";
import {CreatureEntryLibraryPage} from "../pages/CreatureEntryLibraryPage";

test("Bestiary pencil imports an actual donor action with rendered tags; override remains temporary", async ({page}) => {
	test.setTimeout(120000);
	const library = new CreatureEntryLibraryPage(page);
	await library.openBestiary();
	await library.choose({kind: "actions", query: "Owlbear", creature: "Owlbear", entry: "Beak"});
	await expect(library.library.locator("[data-packed-dice]").first()).toBeVisible();
	await library.capturePreview();
	await library.add("actions");
	await library.duplicateCancelThenConfirm();
	await library.save();
	await page.reload();
	await page.locator("[data-bqa-open]").first().click();
	await library.modal.locator('.bqa__nav-btn[id$="-edit"]').click();
	await expect(library.modal.locator('[data-entry-section="trait"] details')).toHaveCount(1);
	expect(library.errors).toEqual([]);
});

test("cockpit Edit statblock imports, persists after reload and removes one atomic patch", async ({page}) => {
	test.setTimeout(120000);
	const library = new CreatureEntryLibraryPage(page);
	await library.openCockpit();
	await library.choose({kind: "actions", query: "Owlbear", creature: "Owlbear", entry: "Beak"});
	await library.add("actions");
	await library.duplicateCancelThenConfirm();
	await library.save();
	expect((await library.readEncounter()).instances[0].statblockOperations).toHaveLength(1);
	await library.modal.getByRole("button", {name: "Done", exact: true}).click();
	await page.reload();
	await page.locator('#ew-cockpit[aria-busy="false"]').waitFor();
	await page.locator('.ewc-row[data-ewc-id="one"] .ewc-row__ac').click();
	await page.mouse.move(640, 4);
	await page.keyboard.press("i");
	await expect(library.modal.locator('[data-entry-section="action"]')).toContainText("Beak");
	await expect(library.modal.locator('[data-entry-section="trait"] details')).toHaveCount(2);
	await library.modal.locator(".bqa__changes").getByRole("button", {name: "Remove", exact: true}).click();
	await expect.poll(async () => (await library.readEncounter()).instances[0].statblockOperations.length).toBe(0);
	expect(library.errors).toEqual([]);
});
