import {expect, test} from "@playwright/test";
import {CharacterFirstVisitPage} from "../pages/CharacterFirstVisitPage";
import {SheetEditingPage} from "../pages/SheetEditingPage";

test.describe("local first visit on a phone", () => {
	test.use({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true});

	test("Characters stays reachable before the first save and on a narrow sheet with enlarged text", async ({page}) => {
		const sheet = new CharacterFirstVisitPage(page);
		await sheet.open();
		const draft = await sheet.read();
		await sheet.characters.tap();
		await expect(sheet.library).toContainText("No saved characters");
		await sheet.libraryReopen.uncheck();
		await sheet.library.getByRole("button", {name: "Import", exact: true}).tap();
		await sheet.importer.cancel.tap();
		await expect(sheet.library.getByRole("button", {name: "Import", exact: true})).toBeFocused();
		await sheet.library.getByRole("button", {name: "Close", exact: true}).tap();
		await expect(sheet.reopen).not.toBeChecked();
		expect(await sheet.read()).toEqual(draft);
		expect((await sheet.importer.roster()) ?? []).toEqual([]);

		await page.setViewportSize({width: 320, height: 720});
		await sheet.seedLibrary(150);
		await expect(sheet.characters).toBeInViewport({ratio: 1});
		const selector = await sheet.selector.boundingBox();
		const trigger = await sheet.characters.boundingBox();
		expect(selector!.width).toBeGreaterThanOrEqual(65);
		expect(Math.abs(selector!.y - trigger!.y)).toBeLessThan(5);
		await sheet.characters.tap();
		await expect(sheet.search).not.toBeFocused();
		await sheet.search.fill("wizard");
		for (const label of ["Open", "Duplicate", "Export", "Delete"] as const) {
			await sheet.expectLibraryControlReachable(sheet.libraryAction(label, "hero-1"));
		}
		await sheet.libraryAction("Open", "hero-1").tap();
		await expect(sheet.library).toBeHidden();
		await expect(sheet.selector).toHaveValue("hero-1");
		expect((await sheet.read()).id).toBe("hero-1");
		await sheet.characters.tap();
		await sheet.libraryAction("Delete", "hero-1").tap();
		await sheet.deleteDialog.getByRole("button", {name: "Delete", exact: true}).tap();
		await expect(sheet.library).toContainText("Unsaved draft");
		await expect.poll(async () => (await sheet.importer.roster()).map(c => c.id)).toEqual(["hero-0"]);
		expect((await sheet.read()).pristine).toBe(true);
	});

	test("the untouched draft offers real actions; cancelling import returns to the same draft", async ({page}) => {
		const sheet = new CharacterFirstVisitPage(page);
		await sheet.open();
		const initial = await sheet.read();
		expect(initial).toMatchObject({active: true, pristine: true, id: expect.any(String)});
		await sheet.expectPhoneStart();
		await expect(sheet.resume).toBeHidden();
		await sheet.file.press("Enter");
		await expect(sheet.importer.dialog).toBeVisible();
		await sheet.importer.cancel.tap();
		await expect(sheet.file).toBeFocused();
		await sheet.expectPhoneStart();
		expect(await sheet.read()).toEqual(initial);
		await sheet.create.tap();
		await expect(sheet.builderName).toBeVisible();
		await expect(sheet.start).toBeHidden();
		await sheet.builderName.fill("In progress");
		await page.setViewportSize({width: 1024, height: 800});
		await page.setViewportSize({width: 390, height: 844});
		await expect(sheet.builderName).toHaveValue("In progress");
		await expect(sheet.start).toBeHidden();
		await expect(sheet.indicator).toHaveText("Not saved yet");
		expect((await sheet.importer.roster()) ?? []).toEqual([]);
	});

	test("a saved level-zero sheet reopens automatically; Settings opts out without closing it", async ({page}) => {
		const sheet = new CharacterFirstVisitPage(page);
		await sheet.open();
		await expect(sheet.reopen).toBeChecked();
		const draft = await sheet.read();
		await sheet.blank.tap();
		await expect(sheet.name).toBeVisible();
		await expect(sheet.tabs).toBeVisible();
		await expect(sheet.start).toBeHidden();
		expect(await sheet.read()).toEqual(draft);
		await sheet.editName("Rowan");
		await expect(sheet.indicator).toHaveText("✓");
		expect(await sheet.importer.roster()).toMatchObject([{id: draft.id, name: "Rowan", classes: []}]);
		await sheet.visit();
		await expect(sheet.start).toBeHidden();
		await expect(sheet.selector).toHaveValue(draft.id);
		await expect(sheet.name).toHaveValue("Rowan");
		await sheet.openSettings();
		const reopen = sheet.settings.getByRole("checkbox", {name: "Reopen my last character"});
		await expect(reopen).toBeChecked();
		await reopen.uncheck();
		await sheet.settings.getByRole("button", {name: "Close", exact: true}).tap();
		await expect(sheet.name).toHaveValue("Rowan");
		await sheet.visit();
		await sheet.expectPhoneStart();
		await expect(sheet.reopen).not.toBeChecked();
		await expect(sheet.resume).toHaveAccessibleName("Resume Rowan");
		await expect(sheet.start.getByText("This browser", {exact: true})).toBeVisible();
		await sheet.resume.tap();
		await expect(sheet.start).toBeHidden();
		await expect(sheet.selector).toHaveValue(draft.id);
		await expect(sheet.name).toHaveValue("Rowan");
		await expect(sheet.indicator).toHaveText("✓");
		expect(new URL(page.url()).searchParams.get("id")).toBe(draft.id);
		await page.reload();
		await sheet.importer.waitForReady();
		await expect(sheet.start).toBeHidden();
		await expect(sheet.name).toHaveValue("Rowan");
		expect(await sheet.importer.roster()).toHaveLength(1);
	});

	test("a real import and a failed edit keep the right sheet, rescue and roster through a switch attempt", async ({page}) => {
		const sheet = new CharacterFirstVisitPage(page);
		await sheet.open();
		await sheet.file.tap();
		await sheet.importer.upload(JSON.stringify({name: "Survivor", classes: []}));
		await sheet.importer.confirm.tap();
		await expect(sheet.importer.dialog).toBeHidden();
		await expect(sheet.start).toBeHidden();
		await expect(sheet.name).toHaveValue("Survivor");
		const saved = await sheet.read();
		await sheet.selector.selectOption("");
		await expect(sheet.name).toHaveValue("");
		const active = await sheet.read();
		await sheet.rejectSaves();
		await sheet.editName("Keep this edit");
		await expect(sheet.indicator).toHaveText("Save failed");
		await sheet.selector.selectOption(saved.id);
		await expect(sheet.selector).toHaveValue("");
		await expect(sheet.indicator).toHaveText("Save failed");
		await expect(sheet.start).toBeHidden();
		await expect(sheet.name).toHaveValue("Keep this edit");
		expect(await sheet.read()).toMatchObject({id: active.id, pristine: false, rescue: "Keep this edit"});
		expect(await sheet.importer.roster()).toMatchObject([{id: saved.id, name: "Survivor"}]);
		await sheet.visit(`?id=${active.id}`);
		await expect(sheet.name).toHaveValue("Keep this edit");
		await expect(sheet.start).toBeHidden();
		await expect(sheet.indicator).toHaveText("✓");
		expect(await sheet.importer.roster()).toHaveLength(2);
	});

	test("Resume uses the newest local save, including an explicitly saved unnamed draft", async ({page}) => {
		const sheet = new CharacterFirstVisitPage(page);
		await sheet.open();
		await sheet.reopen.uncheck();
		await sheet.blank.tap();
		await sheet.editName("Earlier");
		await expect(sheet.indicator).toHaveText("✓");
		const earlier = await sheet.read();
		await sheet.selector.selectOption("");
		await expect(sheet.name).toHaveValue("");
		const unnamed = await sheet.read();
		await sheet.explicitlySaveDraft();
		await sheet.visit();
		await expect(sheet.resume).toHaveAccessibleName("Resume Unnamed Character");
		await sheet.resume.press("Enter");
		await expect(sheet.selector).toHaveValue(unnamed.id);
		await expect(sheet.start).toBeHidden();
		await expect(sheet.name).toBeVisible();
		await sheet.selector.selectOption(earlier.id);
		await expect(sheet.name).toHaveValue("Earlier");
		expect(await sheet.importer.roster()).toHaveLength(2);
	});

	test("a missing subclass protects the rescue until reload, while an unrelated book can stay offline", async ({page}) => {
		const sheet = new CharacterFirstVisitPage(page);
		const cls = {name: "Fighter", source: "PHB"};
		const subclass = {name: "Champion", shortName: "Champion", source: "TEST"};
		const book = {
			_meta: {sources: [{json: "TEST", full: "Test rules", abbreviation: "TEST"}]},
			subclass: [{...subclass, className: cls.name, classSource: cls.source, subclassFeatures: []}],
		};
		let online = true;
		await page.route("**/homebrew/index.json", route => route.fulfill({json: {toImport: ["rules.json", "other.json"]}}));
		await page.route("**/homebrew/other.json*", route => route.abort());
		await page.route("**/homebrew/rules.json*", route => online ? route.fulfill({json: book}) : route.abort());
		await sheet.visit();
		await expect(sheet.books).toContainText("1 book unavailable");
		await sheet.file.tap();
		await sheet.importer.upload(JSON.stringify({
			name: "Original", classes: [{...cls, level: 3, subclass}],
			levelHistory: [{level: 3, class: cls, choices: {subclass}}],
		}));
		await sheet.importer.confirm.tap();
		await expect(sheet.importer.dialog).toBeHidden();
		const roster = await sheet.importer.roster();
		expect(roster).toMatchObject([{name: "Original", classes: [{...cls, subclass}]}]);
		await sheet.rejectSaves();
		await sheet.editName("Latest edit");
		await expect(sheet.indicator).toHaveText("Save failed");

		online = false;
		await page.reload();
		await sheet.importer.waitForReady();
		await expect(sheet.unavailable).toContainText("Fighter: Champion (TEST)");
		await expect(sheet.unavailable).toContainText("spell grants");
		expect(await sheet.downloadOriginal()).toMatchObject({id: roster[0].id, name: "Latest edit", classes: [{...cls, subclass}]});
		await sheet.closeUnavailable.tap();
		await expect(sheet.start).toBeVisible();
		await expect(sheet.start.getByRole("link", {name: "Retry in new tab"})).toHaveAttribute("href", `?id=${roster[0].id}`);
		expect(await sheet.read()).toMatchObject({pristine: true});
		expect(await sheet.importer.roster()).toEqual(roster);
		online = true;
		await sheet.retryBooks.tap();
		await expect(sheet.books).toContainText("1 book downloaded");
		await sheet.resume.tap();
		await expect(sheet.unavailable).toBeVisible();
		await sheet.closeUnavailable.tap();
		expect(await sheet.importer.roster()).toEqual(roster);

		await page.reload();
		await sheet.importer.waitForReady();
		await expect(sheet.start).toBeHidden();
		await expect(sheet.name).toHaveValue("Latest edit");
		await expect(sheet.indicator).toHaveText("✓");
		expect(await sheet.importer.roster()).toMatchObject([{id: roster[0].id, name: "Latest edit", classes: [{...cls, subclass}]}]);
	});

	test("a seeded URL reaches the character, not the first-run actions", async ({page}) => {
		const sheet = new CharacterFirstVisitPage(page);
		await sheet.open("?spawn=fighter/champion/3/human&seed=first-visit&name=Juniper");
		await expect(sheet.start).toBeHidden();
		await expect(sheet.tabs).toBeVisible();
		await expect(sheet.name).toHaveValue("Juniper");
	});

	test("long namesakes at enlarged text keep the same start and selection across resize", async ({page}) => {
		const sheet = new CharacterFirstVisitPage(page);
		await sheet.open();
		await sheet.reopen.uncheck();
		const [, latest] = await sheet.seedLibrary(150, {openFirst: false});
		await page.setViewportSize({width: 320, height: 720});
		await sheet.visit();
		const draft = await sheet.read();
		await expect(sheet.name).toBeHidden();
		await expect(sheet.resume).toHaveAccessibleName(`Resume ${latest.name}`);
		await expect(sheet.resume).toHaveAccessibleDescription("This browser");
		await sheet.expectStartFit();
		expect((await sheet.resume.boundingBox())!.height).toBeGreaterThanOrEqual(44);
		await page.setViewportSize({width: 900, height: 850});
		await sheet.expectDesktopStartOrder({hasResume: true});
		await sheet.expectStartFit();
		expect(await sheet.read()).toEqual(draft);
		await sheet.resume.press("Enter");
		await expect(sheet.selector).toHaveValue(latest.id);
		await expect(sheet.selector).toBeFocused();
		await expect(sheet.start).toBeHidden();
		await page.setViewportSize({width: 390, height: 844});
		await expect(sheet.name).toHaveValue(latest.name);
		await expect(sheet.start).toBeHidden();
	});
});

test("desktop start precedes management and advancement and keeps the full sheet", async ({page}) => {
	const sheet = new CharacterFirstVisitPage(page);
	await sheet.open();
	const draft = await sheet.read();
	await expect(sheet.indicator).toHaveText("Not saved yet");
	await expect(sheet.resume).toBeHidden();
	await sheet.expectDesktopStartOrder();
	await sheet.file.press("Enter");
	await sheet.importer.cancel.press("Enter");
	await expect(sheet.file).toBeFocused();
	expect(await sheet.read()).toEqual(draft);
	await page.keyboard.press(`Shift+${sheet.tabKey}`);
	await expect(sheet.create).toBeFocused();
	await sheet.create.press("Enter");
	await expect(sheet.builderName).toBeFocused();
	await expect(sheet.start).toBeHidden();
});

test("More reports the restored toolbar state; starting blank focuses the draft name", async ({page}) => {
	const sheet = new CharacterFirstVisitPage(page);
	await sheet.open();
	await expect(sheet.headerMore).toHaveAttribute("aria-controls", "charsheet-header-secondary");
	await expect(sheet.headerMore).toHaveAttribute("aria-expanded", "false");
	await sheet.headerMore.press("Enter");
	await expect(sheet.secondary).toHaveCSS("opacity", "1");
	await expect(sheet.headerMore).toHaveAttribute("aria-expanded", "true");
	await sheet.visit();
	await expect(sheet.headerMore).toHaveAttribute("aria-expanded", "true");
	await expect(sheet.secondary).toBeVisible();
	await sheet.headerMore.press("Space");
	await expect(sheet.secondary).toBeHidden();
	await expect(sheet.headerMore).toHaveAttribute("aria-expanded", "false");
	const draft = await sheet.read();
	await sheet.blank.press("Enter");
	await expect(sheet.name).toBeFocused();
	await expect(sheet.start).toBeHidden();
	expect(await sheet.read()).toEqual(draft);
});

test("a conflicting recovery offers the saved sheet and its recovery controls, not a fresh start", async ({page}) => {
	const sheet = new SheetEditingPage(page);
	await sheet.open();
	const [, other] = await sheet.seedLibrary();
	const {rescue, transfer} = await sheet.addRecoveryAndPendingItem(other.id);
	await sheet.visit(`?id=${other.id}`);
	await expect(sheet.status).toContainText("A recovery copy could not be matched");
	await expect(sheet.request).toHaveAccessibleName(/Download recovery/);
	await expect(sheet.name).toHaveValue(other.name);
	await expect(sheet.name).toBeDisabled();
	await expect(sheet.characters).toBeEnabled();
	await expect(sheet.start).toBeHidden();
	expect(await sheet.readRecoveryAndQueue(other.id)).toEqual({rescue, queue: [transfer]});
});

test("a view-only draft offers Retry and Characters instead of disabled start choices", async ({page}) => {
	const sheet = new SheetEditingPage(page);
	await sheet.noLocks();
	await sheet.open();
	await sheet.role("", "unavailable");
	await expect(sheet.request).toHaveText("Retry");
	await expect(sheet.characters).toBeEnabled();
	await expect(sheet.start).toBeHidden();
});

test("keyboard library search, export, copy and stale delete keep the active character and its focus", async ({page}) => {
	const sheet = new CharacterFirstVisitPage(page);
	await sheet.open();
	const [, wizard] = await sheet.seedLibrary();
	const before = await sheet.importer.roster();
	await sheet.characters.press("Enter");
	await expect(sheet.search).toBeFocused();
	await sheet.search.fill("missing class");
	await expect(sheet.library).toContainText("No matches");
	await sheet.search.fill("rowan wizard");
	await expect(sheet.library.getByRole("listitem")).toHaveCount(1);
	await expect(sheet.library).toContainText("Level 2 · Wizard");
	expect(await sheet.downloadFromLibrary(wizard.id)).toEqual(wizard);
	expect(await sheet.importer.roster()).toEqual(before);
	await sheet.libraryAction("Duplicate", wizard.id).press("Enter");
	await expect.poll(() => sheet.importer.roster()).toHaveLength(3);
	const [active, original, copy] = await sheet.importer.roster();
	expect([active, original]).toEqual(before);
	expect(copy).toMatchObject({name: `${wizard.name} (Copy)`, future: wizard.future});
	expect([active.id, wizard.id]).not.toContain(copy.id);
	await expect(sheet.selector).toHaveValue(active.id);
	await sheet.libraryAction("Delete", wizard.id).press("Enter");
	await expect(sheet.deleteDialog).toBeVisible();
	await sheet.replaceSavedRow(wizard.id);
	await sheet.deleteDialog.getByRole("button", {name: "Delete", exact: true}).press("Enter");
	await expect(sheet.library.getByRole("alert")).toContainText("changed or was deleted");
	expect((await sheet.importer.roster())[1]).toMatchObject({id: wizard.id, name: "Restored"});
	await sheet.libraryAction("Delete", copy.id).press("Enter");
	await sheet.deleteDialog.getByRole("button", {name: "Delete", exact: true}).press("Enter");
	await expect.poll(async () => (await sheet.importer.roster()).map(c => c.id)).toEqual([active.id, wizard.id]);
	expect((await sheet.read()).id).toBe(active.id);
	await sheet.search.press("Escape");
	await expect(sheet.characters).toBeFocused();
	await expect(sheet.selector).toHaveValue(active.id);
	await sheet.characters.press("Enter");
	await sheet.library.getByRole("button", {name: "New", exact: true}).press("Enter");
	await expect(sheet.builderName).toBeFocused();
	await expect(sheet.library).toBeHidden();
});

test("inactive recovery export and duplicate preserve unknown content and queued items; a failed save blocks Open", async ({page}) => {
	const sheet = new CharacterFirstVisitPage(page);
	await sheet.open();
	const [active, wizard] = await sheet.seedLibrary();
	const {rescue, transfer} = await sheet.addRecoveryAndPendingItem(wizard.id);
	const before = await sheet.importer.roster();
	await sheet.characters.click();
	await expect(sheet.libraryAction("Export", wizard.id)).toHaveAccessibleName(/Rescued Rowan.*Recovery copy/);
	expect(await sheet.downloadFromLibrary(wizard.id)).toEqual(rescue);
	await expect(sheet.library.getByRole("status")).toContainText("from the recovery copy");
	await sheet.libraryAction("Duplicate", wizard.id).click();
	await expect(sheet.library.getByRole("status")).toContainText("Created Rescued Rowan (Copy) from the recovery copy");
	const after = await sheet.importer.roster();
	expect(after.slice(0, 2)).toEqual(before);
	expect(after[2]).toEqual({...rescue, name: "Rescued Rowan (Copy)", id: expect.any(String), _savedAt: expect.any(Number), _saveRevision: expect.any(String)});
	expect(await sheet.readRecoveryAndQueue(wizard.id)).toEqual({rescue, queue: [transfer]});
	await expect(sheet.selector).toHaveValue(active.id);

	await sheet.search.press("Escape");
	await sheet.rejectSaves();
	await sheet.editName("Unsaved edit");
	await expect(sheet.indicator).toHaveText("Save failed");
	await sheet.characters.click();
	await expect(sheet.library.getByRole("alert")).toContainText("Save failed");
	await expect(sheet.libraryAction("Open", wizard.id)).toBeDisabled();
	await expect(sheet.libraryAction("Export", active.id)).toBeEnabled();
	await expect(sheet.library.getByRole("button", {name: "Retry save"})).toBeEnabled();
	await expect(sheet.selector).toHaveValue(active.id);
	await expect(sheet.name).toHaveValue("Unsaved edit");
	expect(await sheet.readRecoveryAndQueue(wizard.id)).toEqual({rescue, queue: [transfer]});
	expect(await sheet.importer.roster()).toEqual(after);
});
