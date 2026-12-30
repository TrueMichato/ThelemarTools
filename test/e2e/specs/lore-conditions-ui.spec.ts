import {test} from "@playwright/test";
import {LoreConditionsPage} from "../pages/LoreConditionsPage";

for (const posture of [
	{name: "desktop", width: 1280, height: 900, mobile: false},
	{name: "short desktop", width: 1280, height: 420, mobile: false},
	{name: "portrait", width: 390, height: 640, mobile: true},
	{name: "landscape", width: 844, height: 320, mobile: true},
]) {
	for (const priority of [null, ["XPHB"]]) {
		test.describe(`${posture.name} ${priority ? "priority" : "default"}`, () => {
			test.use({viewport: {width: posture.width, height: posture.height}, hasTouch: posture.mobile, isMobile: posture.mobile});
			test("Lore totals and reachable condition Apply persist after real user interaction", async ({page}) => {
				test.setTimeout(120000);
				const sheet = new LoreConditionsPage(page);
				await sheet.fixture(priority, !!priority);
				await sheet.expectLoreLayout();
				await sheet.open();
				await sheet.cancelAndEscape();
				await sheet.expectSourceControlsReachable();
				await sheet.selectionLifecycle(priority ? "XPHB" : "PHB");
				await page.screenshot({path: test.info().outputPath("condition-apply.png")});
				await sheet.applyAndReload(priority ? "XPHB" : "PHB");
			});
		});
	}
}

test("Combat Add delegates to the same condition picker", async ({page}) => {
	test.setTimeout(120000);
	const sheet = new LoreConditionsPage(page);
	await sheet.fixture(null, false);
	await sheet.open(true);
	await sheet.choose("Poisoned", "XPHB");
	await sheet.applyAndReload("XPHB");
});

test("desktop double-click applies and persists exactly one condition", async ({page}) => {
	test.setTimeout(120000);
	const sheet = new LoreConditionsPage(page);
	await sheet.fixture(null, false);
	await sheet.open();
	await sheet.doubleClickAndReload();
});

test("End Spell preserves manual Invisible and its attack advantage through reload", async ({page}) => {
	await new LoreConditionsPage(page).spellOverlap({manual: true});
});

test("Apply to Self and ending concentration update the spell's only Invisible condition", async ({page}) => {
	await new LoreConditionsPage(page).spellOverlap({manual: false});
});
