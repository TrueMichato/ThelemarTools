import {expect, test} from "@playwright/test";
import {SkillExhaustionPage} from "../pages/SkillExhaustionPage";

test.use({reducedMotion: "reduce"});

test("keyboard inspection is read-only and the receipt remembers only this roll's choices", async ({page}) => {
	const sheet = new SkillExhaustionPage(page);
	await sheet.openSavedRanger();
	await sheet.addTrailChoice();
	expect(await sheet.inspectSurvival()).toContain("Optional when rolling: Advantage from Trail sense when following tracks");
	for (const accept of [false, true, false]) await sheet.rollWithTrailChoice(accept);
	await sheet.expectTrailHistory();
});

const disadvantaged = {
	title: "Survival Check (Disadvantage)", total: "7", breakdown: "2d20kl (12, 2) → 2 + 5",
};

test("2014 skill disadvantage survives reload, modifier keys, alternate abilities and Play", async ({page}) => {
	const sheet = new SkillExhaustionPage(page);
	await sheet.openSavedRanger();
	expect(await sheet.rollSurvival("click")).toEqual(disadvantaged);
	expect(await sheet.rollSurvival("shift")).toEqual({
		title: "Survival Check [States: Adv+Disadv cancel]", total: "17", breakdown: "1d20 (12) + 5",
	});
	expect(await sheet.rollSurvival("command")).toEqual(disadvantaged);
	expect(await sheet.rollSurvival("alternate")).toEqual({
		title: "Survival (INT) Check (Disadvantage)", total: "5", breakdown: "2d20kl (12, 2) → 2 + 3",
	});
	expect(await sheet.rollSurvival("abilities")).toEqual(disadvantaged);
	expect(await sheet.rollSurvival("play")).toEqual(disadvantaged);
});

test.describe("phone", () => {
	test.use({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true});

	test("an ordinary tap uses the lower die with large text at night", async ({page}) => {
		const sheet = new SkillExhaustionPage(page);
		await sheet.openSavedRanger({largeText: true});
		await sheet.enableNightMode();
		expect(await sheet.rollSurvival("tap")).toEqual(disadvantaged);
		await sheet.inspectSurvival(true);
	});
});
