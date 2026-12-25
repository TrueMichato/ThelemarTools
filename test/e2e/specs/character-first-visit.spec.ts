import {expect, test} from "@playwright/test";
import {CharacterFirstVisitPage} from "../pages/CharacterFirstVisitPage";

test.describe("local first visit on a phone", () => {
	test.use({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true});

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
});

test("desktop keeps its sheet and keyboard access to the guided builder", async ({page}) => {
	const sheet = new CharacterFirstVisitPage(page);
	await sheet.open();
	await expect(sheet.indicator).toHaveText("Not saved yet");
	await expect(sheet.tabs).toBeVisible();
	await expect(sheet.name).toBeVisible();
	await sheet.create.press("Enter");
	await expect(sheet.builderName).toBeFocused();
	await expect(sheet.start).toBeHidden();
});
