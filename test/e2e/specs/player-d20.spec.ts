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

test("loaded checks, saves and both weapon routes keep the original sources when history reopens", async ({page}) => {
	const sheet = new PlayerD20Page(page);
	await sheet.openSavedRanger();
	await sheet.saveTrailBonuses();
	const history = [];
	for (const [action, type, base, accepted, aim] of [
		["ability", "Ability Check", 2, true, false],
		["save", "Saving Throw", 2, true, false],
		["weapon", "Attack", 6, false, false],
		["weapon", "Attack", 6, false, true],
		["weapon", "Attack", 6, false, false],
		["combat", "Attack", 6, true, false],
		["combat", "Attack", 6, true, true],
		["combat", "Attack", 6, true, false],
	] as const) {
		const receipt = await sheet.rollOnTrail(action, accepted, aim);
		const why = receipt.why.join("");
		const dice = [...(receipt.breakdown || "").matchAll(/\+ (10|[1-9]) \[d10 Aim\]/g)];
		expect(dice).toHaveLength(aim ? 1 : 0);
		expect(receipt.total).toBe(String(12 + base + (accepted ? 2 : 0) + Number(dice[0]?.[1] ?? 0)));
		expect(why).not.toContain("was not rolled");
		expect(receipt.notes.join("").includes("+d10 from Aim in sight")).toBe(aim);
		expect(why).toContain(base === 2 ? "Base +2: WIS modifier +2" : "Base +6: DEX modifier +2, Proficiency +3, Weapon +1");
		if (accepted) {
			expect(why).toContain(`Now +${base + 2}: Compass +2`);
			expect(receipt.notes.join("")).toContain("Selected: +2 from Compass on trails");
		} else expect(why).not.toContain("Compass");
		history.unshift({type, total: receipt.total, breakdown: receipt.breakdown, note: [...receipt.notes, why].join("\n")});
	}
	expect(await sheet.readHistoryAfterAbilityChange()).toEqual(history);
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
