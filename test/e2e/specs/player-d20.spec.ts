import {expect, test} from "@playwright/test";
import {PlayerD20Page} from "../pages/PlayerD20Page";

test.use({reducedMotion: "reduce"});

test("2014 initiative, keyboard saves and persisted death failure use their own tiers", async ({page}) => {
	const sheet = new PlayerD20Page(page);
	await sheet.openSavedRanger();
	expect((await sheet.roll("initiative", 1)).breakdown).toContain("2d20kl (12, 2)");
	expect((await sheet.roll("initiative", 1, true)).breakdown).toContain("1d20 (12)");
	expect(await sheet.roll("save", 2)).toMatchObject({total: "14", breakdown: expect.stringContaining("1d20 (12)")});
	expect(await sheet.roll("save", 3)).toMatchObject({total: "4", breakdown: expect.stringContaining("2d20kl (12, 2)")});
	expect(await sheet.roll("death", 3)).toMatchObject({total: "2", breakdown: expect.stringContaining("2d20kl (12, 2)")});
	await sheet.verifyDeathSaveAfterReload();
});
