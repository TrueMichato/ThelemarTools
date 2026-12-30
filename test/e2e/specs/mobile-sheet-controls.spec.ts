import {expect, test} from "@playwright/test";
import {MobileRollResultPage} from "../pages/MobileRollResultPage";
import {MobileSheetControlsPage} from "../pages/MobileSheetControlsPage";

for (const [width, height] of [[320, 720], [390, 844]]) {
	test.describe(`standard Sheet at ${width}px`, () => {
		test.use({viewport: {width, height}, hasTouch: true, isMobile: true});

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
