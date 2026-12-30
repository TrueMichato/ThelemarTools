import {expect, test} from "@playwright/test";
import {MobileRollResultPage} from "../pages/MobileRollResultPage";
import {MobileSheetControlsPage} from "../pages/MobileSheetControlsPage";

for (const [width, height] of [[320, 720], [390, 844]]) {
	test.describe(`standard Sheet at ${width}px`, () => {
		test.use({viewport: {width, height}, hasTouch: true, isMobile: true});

		test("tapping Cancel in the Respec score editor never stages the adjacent action", async ({page}) => {
			const sheet = new MobileSheetControlsPage(page);
			await sheet.open();
			await sheet.seedLibrary();
			await sheet.moreTabs.tap();
			await sheet.respecTab.tap();
			await sheet.editStartingScores.tap();
			await sheet.importer.settle(sheet.startingScores);
			await sheet.startingScores.getByRole("spinbutton", {name: "Strength starting score"}).fill("12");
			await sheet.startingScores.getByRole("button", {name: "Cancel", exact: true}).tap();
			await expect(sheet.startingScores).toBeHidden();
			await expect(sheet.cancelRespec).toBeDisabled();
			await sheet.editStartingScores.tap();
			await expect(sheet.startingScores.getByRole("spinbutton", {name: "Strength starting score"})).toHaveValue("10");
		});

		test("the enlarged header, log and settings survive a round trip through desktop", async ({page, browserName}) => {
			const sheet = new MobileSheetControlsPage(page);
			await sheet.open();
			await sheet.expectFit();
			await sheet.seedLibrary(150);
			await sheet.importer.theme(width === 390);
			if (browserName === "chromium") await new MobileRollResultPage(page).safeArea(32);
			await sheet.expectFit();
			await sheet.characters.tap();
			await sheet.library.getByRole("button", {name: "Close", exact: true}).tap();
			await sheet.more.tap();
			await sheet.expectExpanded();
			await sheet.seedRolls();
			await sheet.tapOnSheet(sheet.logButton);
			await sheet.expectLogOpen();
			await sheet.logClose.tap();
			await sheet.expectLogClosed();
			await sheet.tapOnSheet(sheet.settingsButton);
			await expect(sheet.settings).toBeVisible();
			await sheet.settings.getByRole("button", {name: "Close", exact: true}).tap();

			await page.setViewportSize({width: 1440, height: 960});
			await sheet.expectFit();
			await sheet.respec.click();
			await page.setViewportSize({width, height});
			await sheet.expectExpanded();
			await sheet.more.tap();
			await expect(sheet.logButton).toBeHidden();

			// An open desktop log can outlive the button that launched it.
			await page.setViewportSize({width: 1440, height: 960});
			await sheet.logButton.press("Enter");
			await expect(sheet.logClose).toBeFocused();
			await page.setViewportSize({width, height});
			await expect(sheet.logButton).toBeHidden();
			await sheet.logClose.tap();
			await expect(sheet.more).toBeFocused();
			await sheet.more.tap();
			await sheet.expectExpanded();
			await sheet.tapOnSheet(sheet.settingsButton);
			await sheet.settings.getByRole("button", {name: "Close", exact: true}).tap();
			await sheet.expectFit();
		});

		test("the HP inputs and all concentration actions fit without panning", async ({page}) => {
			const sheet = new MobileSheetControlsPage(page);
			await sheet.open("?spawn=fighter/champion/3/human&seed=phone&name=Juniper");
			await expect(sheet.name).toHaveValue("Juniper");
			await sheet.expectFit();
			await new MobileRollResultPage(page).scaleText(150);
			await sheet.expectFit();
			await sheet.takeDamage();
			await sheet.check.getByRole("button", {name: "Roll Check"}).tap();
			const close = sheet.check.getByRole("button", {name: "Close", exact: true});
			await expect(close).toBeVisible();
			await sheet.expectTarget(close);
			await close.tap();
			await expect(sheet.check).toBeHidden();
			await sheet.expectFit();
		});
	});
}

test("a namesake cannot edit the previous character's Respec draft", async ({page}) => {
	const sheet = new MobileSheetControlsPage(page);
	await sheet.open();
	const [first, second] = await sheet.seedLibrary();
	await sheet.respec.click();
	await sheet.editStartingScores.click();
	await sheet.startingScores.getByRole("spinbutton", {name: "Strength starting score"}).fill("12");
	await sheet.startingScores.getByRole("button", {name: "Stage Starting Scores"}).click();
	await expect(sheet.cancelRespec).toBeEnabled();
	await sheet.selector.selectOption(second.id);
	await expect(sheet.draftStatus).toContainText("Another character");
	await expect(sheet.editStartingScores).toBeHidden();
	await expect(sheet.reviewRespec).toBeDisabled();
	await expect(sheet.applyRespec).toBeDisabled();
	await sheet.cancelRespec.click();
	await sheet.keepDraft.click();
	await sheet.selector.selectOption(first.id);
	await expect(sheet.draftStatus).toContainText("The live character changed");
	await expect(sheet.applyRespec).toBeDisabled();
	await sheet.editStartingScores.click();
	await expect(sheet.startingScores.getByRole("spinbutton", {name: "Strength starting score"})).toHaveValue("12");
	await sheet.startingScores.getByRole("button", {name: "Cancel", exact: true}).click();
	await sheet.selector.selectOption(second.id);
	await expect(sheet.draftStatus).toContainText("Another character");
	await sheet.cancelRespec.click();
	await sheet.discardDraft.click();
	await expect(sheet.cancelRespec).toBeDisabled();
	await sheet.editStartingScores.click();
	await expect(sheet.startingScores.getByRole("spinbutton", {name: "Strength starting score"})).toHaveValue("10");
});

test("desktop keyboard opens and dismisses the log without leaving offscreen controls in focus", async ({page}) => {
	await page.emulateMedia({reducedMotion: "reduce"});
	const sheet = new MobileSheetControlsPage(page);
	await sheet.open();
	await sheet.seedRolls();
	await sheet.logButton.press("Enter");
	await sheet.expectLogOpen();
	await page.keyboard.press("Escape");
	await sheet.expectLogClosed();
});
