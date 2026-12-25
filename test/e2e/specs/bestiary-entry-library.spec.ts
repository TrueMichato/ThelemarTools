import {expect, test} from "@playwright/test";
import {CreatureEntryLibraryPage} from "../pages/CreatureEntryLibraryPage";
import {EncounterLairPage} from "../pages/EncounterLairPage";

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

test("cockpit library and lair drafts save and undo together without changing source or tracked HP", async ({page}) => {
	test.setTimeout(120000);
	const library = new CreatureEntryLibraryPage(page);
	const lair = new EncounterLairPage(page);
	await library.openCockpit();
	await library.assertServedSources();
	const before = await lair.creature("one");
	await library.choose({kind: "actions", query: "Owlbear", creature: "Owlbear", entry: "Beak"});
	await library.add("actions");
	await lair.choose(library.modal, "red dragon|mm");
	await library.roundTripModes();
	await library.save();
	await expect.poll(() => lair.creature("one")).toMatchObject({
		operations: ["patch", "setLegendaryGroup"],
		group: {name: "Red Dragon", source: "MM"},
		action: expect.arrayContaining([expect.objectContaining({name: "Beak"})]),
		trackedHp: before.trackedHp,
		snapshot: before.snapshot,
		legendary: before.legendary,
	});
	await lair.closeEditor();
	await lair.assertRendered("Lair Actions");
	await lair.assertRendered("Regional Effects");
	await lair.undo();
	await expect.poll(() => lair.creature("one")).toMatchObject({operations: [], group: before.group, action: before.action, trackedHp: before.trackedHp});
	await lair.redo();
	await expect.poll(() => lair.creature("one")).toMatchObject({operations: ["patch", "setLegendaryGroup"], action: expect.arrayContaining([expect.objectContaining({name: "Beak"})])});
	await lair.reload();
	await expect.poll(() => lair.creature("one")).toMatchObject({group: {name: "Red Dragon", source: "MM"}, action: expect.arrayContaining([expect.objectContaining({name: "Beak"})]), trackedHp: before.trackedHp});
	expect(library.errors).toEqual([]);
	expect(lair.errors).toEqual([]);
});
