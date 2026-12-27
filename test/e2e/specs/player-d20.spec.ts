import {expect, test} from "@playwright/test";
import {PlayerD20Page} from "../pages/PlayerD20Page";

test.use({reducedMotion: "reduce"});

test("2014 initiative, keyboard saves and persisted death failure use their own tiers", async ({page}) => {
	const sheet = new PlayerD20Page(page);
	await sheet.openSavedRanger();
	expect((await sheet.roll("initiative", 1)).breakdown).toContain("2d20kl (12, 2)");
	expect((await sheet.roll("initiative", 1, {shift: true})).breakdown).toContain("1d20 (12)");
	expect(await sheet.roll("save", 2)).toMatchObject({total: "14", breakdown: expect.stringContaining("1d20 (12)")});
	expect(await sheet.roll("save", 3)).toMatchObject({total: "4", breakdown: expect.stringContaining("2d20kl (12, 2)")});
	expect(await sheet.roll("death", 3)).toMatchObject({total: "2", breakdown: expect.stringContaining("2d20kl (12, 2)")});
	await sheet.verifyDeathSaveAfterReload();
});

test.describe("phone", () => {
	test.use({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true});

	for (const largeText of [true, false]) test(`quick actions roll initiative and death saves at night (${largeText ? 200 : 100}%)`, async ({page}) => {
		const sheet = new PlayerD20Page(page);
		await sheet.openSavedRanger({largeText});
		await sheet.enableNightMode();
		await sheet.expectQuickActionsClear();
		expect((await sheet.roll("initiative", 1, {quick: true})).breakdown).toContain("2d20kl (12, 2)");
		await page.setViewportSize({width: 320, height: 640});
		await sheet.expectQuickActionsClear();
		expect(await sheet.roll("death", 3, {quick: true})).toMatchObject({total: "2", breakdown: expect.stringContaining("2d20kl (12, 2)")});
		await sheet.openStatusArmorClass();
	});
});
