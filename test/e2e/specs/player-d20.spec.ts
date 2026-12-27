import {expect, test} from "@playwright/test";
import {PlayerD20Page} from "../pages/PlayerD20Page";

test.use({reducedMotion: "reduce"});

test("a saved flat bonus is optional on every skill, save and initiative roll", async ({page}) => {
	const sheet = new PlayerD20Page(page);
	await sheet.openSavedRanger();
	await sheet.saveTrailBonuses();
	for (const action of ["save", "initiative", "skill"] as const) {
		const standing = action === "skill" ? 5 : 2;
		for (const accept of [false, true, false]) {
			const receipt = await sheet.rollOnTrail(action, accept);
			expect(receipt.total).toBe(String(12 + standing + (accept ? 2 : 0)));
			expect(receipt.notes.join("").includes("+2 from Compass on trails")).toBe(accept);
			if (action === "skill") expect(receipt.why.join("").includes("Now +7: Compass +2")).toBe(accept);
		}
	}
	await sheet.expectTrailRollHistory();
});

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

	test("quick actions roll initiative and death saves at night", async ({page}) => {
		const sheet = new PlayerD20Page(page);
		await sheet.openSavedRanger();
		await sheet.enableNightMode();
		expect((await sheet.roll("initiative", 1, {quick: true})).breakdown).toContain("2d20kl (12, 2)");
		expect(await sheet.roll("death", 3, {quick: true})).toMatchObject({total: "2", breakdown: expect.stringContaining("2d20kl (12, 2)")});
	});
});
