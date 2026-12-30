import {expect, test} from "@playwright/test";
import {JourneyRollsPage} from "../pages/JourneyRollsPage";
import {openTracker, watchErrors} from "../utils/partyTracker";
import {fk, journeyPlayer, readJourney, status} from "../utils/partyJourney";

const overrides = {skillBonuses: {survival: 5, stealth: 5}};
const settings = {enableTgtt: false, exhaustionRules: "2024"};
const chars = [
	{name: "Ana", overrides, hp: {current: 0, max: 0}},
	{name: "Bea", overrides, exhaustionLevel: 2},
	{name: "Cal", overrides, conditions: [{name: "Poisoned", source: "XPHB"}]},
	{name: "Dan", overrides, hp: {current: 0, max: 12}},
];

test.beforeEach(async ({context}) => {
	// Both tabs use the local roster. Optional book downloads can race the history reload.
	await context.route("**/homebrew/index.json", route => route.fulfill({json: {toImport: []}}));
});

test("Party bonuses reach the DC 10 preview and the dice; Roll all leaves 0 HP for the DM", async ({context, page}) => {
	const errors = watchErrors(page);
	const pt = await context.newPage();
	const [ana, bea, cal, dan] = await openTracker(pt, {settings, chars});
	await expect(status(pt)).toContainText("Saved here · Shared");
	const jt = new JourneyRollsPage(page);
	await jt.start();
	for (const id of [ana, bea, cal, dan]) await jt.assign(id, id === cal ? "scout" : "navigate");
	await expect(jt.fk("roll-all")).toContainText("(3)");
	await jt.fk("next-btn").click();
	await expect(jt.facts).toContainText("80%");
	await expect(jt.formula).toHaveText("d20 + 5");
	await jt.fk("spot-nextbtn").click();
	await expect(jt.facts).toContainText("Helper DC: the job's DC 10 − 5");
	await expect(jt.facts).toContainText("85%");
	await jt.fk("spot-close").click();
	await jt.fk("hdc-navigate").fill("10");
	await jt.fk("hdc-navigate").press("Enter");
	await jt.fk(`rp-slot:0:${bea}:0`).click();
	await expect(jt.facts).toContainText("Helper DC set by the DM (usually 5)");
	await expect(jt.facts).toContainText("60%");
	await expect(jt.facts).toContainText("Survival +5 · −4 Exhaustion 2 (2024)");
	await expect(jt.formula).toHaveText("d20 + 1");
	await jt.checkWhy(/helper DC 10.*60% to help.*set by the DM.*Survival \+5.*Exhaustion 2 \(2024\) −4.*Current modifier \+1/);
	await jt.fk("spot-nextbtn").click();
	await expect(jt.facts).toContainText("64%");
	await expect(jt.facts).toContainText("Poisoned");
	await expect(jt.formula).toHaveText("2d20 keep lower + 5");
	await jt.fk("spot-rollall").click();
	await expect(jt.facts).toContainText("0 HP");
	await jt.checkWhy(/0 HP.*final total/);
	await expect(jt.fk("spot-roll")).toHaveCount(0);
	await jt.fk("spot-input").press("Space");
	await expect(jt.fk("next-btn")).toContainText("Enter Dan's total");
	await jt.typeTotal(14);
	await expect(jt.fk(`rp-slot:0:${dan}:0`)).toContainText("14");
	await jt.expectRoll(`slot:0:${ana}:0`, 5);
	await jt.expectRoll(`slot:0:${bea}:0`, 1);
	await jt.expectRoll(`slot:0:${cal}:0`, 5, true);
	expect(errors).toEqual([]);
});

test("Slow Scout cancels Fog and Poisoned; individual and batch Stealth keep their own dice in clear weather", async ({page}) => {
	const errors = watchErrors(page);
	const jt = new JourneyRollsPage(page);
	const characters = [
		{id: "a", name: "Ana", skillBonuses: overrides.skillBonuses, conditions: ["Poisoned"], importStatus: "estimated"},
		{id: "b", name: "Bea", skillBonuses: overrides.skillBonuses, exhaustion: 2},
		{id: "c", name: "Cal", skillBonuses: overrides.skillBonuses, conditions: ["Frightened"]},
		{id: "d", name: "Dan", skillBonuses: overrides.skillBonuses, exhaustion: 6},
	];
	await jt.start({slow: true, roster: {v: 1, settings, characters, updatedAt: Date.now()}});
	await jt.fk("wx-sel").selectOption("fog");
	await jt.assign("a", "scout");
	await jt.fk("next-btn").click();
	await expect(jt.facts).toContainText("Estimated bonus");
	await expect(jt.facts).toContainText("Advantage (slow pace) and disadvantage (Fog, Poisoned) cancel out");
	await jt.checkWhy(/Next roll.*Estimated import.*slow pace.*Fog, Poisoned.*cancel/);
	await expect(jt.formula).toHaveText("d20 + 5");
	await jt.fk("spot-roll").click();
	await jt.expectRoll("slot:0:a:0", 5);
	await jt.fk("wx-sel").selectOption("clear");
	await jt.fk("spot-next").click();
	await jt.fk("stealth-yes").click();
	await expect(jt.facts).toContainText("64%");
	await jt.fk("spot-input").press("Space");
	await jt.expectRoll("stealth:0:a", 5, true);
	await jt.checkWhy(/Recorded roll.*Estimated import.*Stealth \+5.*Disadvantage: Poisoned.*d20/);
	await jt.fk("spot-next").click();
	await expect(jt.facts).toContainText("60%");
	await expect(jt.facts).not.toContainText("Estimated");
	await expect(jt.fk("spot-rollall")).toContainText("(2)");
	await jt.fk("spot-rollall").click();
	await expect(jt.facts).toContainText("Dead from exhaustion");
	await expect(jt.fk("spot-roll")).toHaveCount(0);
	await jt.typeTotal(11);
	await expect(jt.fk("rp-stealth:0:d")).toContainText("11");
	await jt.expectRoll("stealth:0:b", 1);
	await jt.expectRoll("stealth:0:c", 5, true);
	await expect(jt.facts).toContainText("Frightened");
	expect(errors).toEqual([]);
});

test("Rain changes both previews and actual rolls, including Poisoned Stealth", async ({page}) => {
	const jt = new JourneyRollsPage(page);
	const characters = [{id: "a", name: "Ana", skillBonuses: overrides.skillBonuses, conditions: ["Poisoned"]}];
	await jt.start({slow: true, rain: true, roster: {v: 1, settings, characters, updatedAt: Date.now()}});
	await jt.assign("a", "scout");
	await jt.fk("next-btn").click();
	await expect(jt.facts).toContainText("Survival +5 · −2 from Rain");
	await jt.checkWhy(/Survival \+5.*Rain −2.*Current modifier \+3.*cancel/);
	await expect(jt.formula).toHaveText("d20 + 3");
	await jt.fk("spot-roll").click();
	await jt.expectRoll("slot:0:a:0", 3);
	await jt.fk("spot-next").click();
	await jt.fk("stealth-yes").click();
	await expect(jt.facts).toContainText("Stealth +5 · +2 from Rain");
	await jt.checkWhy(/Stealth \+5.*Rain \+2.*Current modifier \+7.*Poisoned/);
	await expect(jt.formula).toHaveText("2d20 keep lower + 7");
	await jt.fk("spot-input").press("Space");
	await jt.expectRoll("stealth:0:a", 7, true);
});

test("manual totals stay final and the Spotlight distinguishes 0% from a possible natural 20", async ({page}) => {
	const errors = watchErrors(page);
	const jt = new JourneyRollsPage(page);
	await jt.start();
	await jt.fk("open-setup").click();
	await jt.fk("set-area-dc").fill("21");
	await jt.fk("set-area-dc").press("Tab");
	await page.keyboard.press("Escape");
	await jt.assign("m1", "navigate");
	await jt.fk("next-btn").click();
	await expect(jt.fk("spot")).toContainText("No synced status");
	await expect(jt.facts).toContainText("Even a natural 20 falls short");
	await jt.checkWhy(/0%.*Manual party.*No synced status/);
	await jt.typeTotal(22);
	await jt.fk("rp-slot:0:m1:0").click();
	await expect(jt.total).toHaveText("22");
	await expect(jt.facts).toContainText("Used as entered");
	expect(errors).toEqual([]);
});

test("recorded dice and typed helper totals survive different live bonuses, DC, reload and inspection", async ({context, page}) => {
	const errors = watchErrors(page);
	const pt = await context.newPage();
	const [lead, helper] = await openTracker(pt, {settings, chars: [
		{name: "Ana", overrides, exhaustionLevel: 2, toolProficiencies: ["Navigator's tools"]},
		{name: "Bea", overrides, skillProficiencies: {survival: 1}},
	]});
	await expect(status(pt)).toContainText("Saved here · Shared");
	const jt = new JourneyRollsPage(page);
	await jt.start();
	await jt.assign(lead, "navigate");
	await jt.assign(helper, "navigate");
	await jt.fk("hdc-navigate").fill("12");
	await jt.fk("hdc-navigate").press("Enter");
	await jt.fk(`rp-slot:0:${lead}:0`).click();
	await jt.fk("spot-roll").click();
	await jt.expectRoll(`slot:0:${lead}:0`, 3);
	await jt.fk("spot-nextbtn").click();
	await jt.fk("spot-input").fill("13");
	await jt.checkWhy(/helper DC 12.*set by the DM/);
	await expect(jt.fk("spot-input")).toHaveValue("13");
	await jt.fk("spot-input").press("Enter");
	await jt.fk(`rp-slot:0:${helper}:0`).click();
	await jt.checkWhy(/Typed total 13.*Proficient.*\+4 on Ana's total.*One result/);
	await jt.fk("d12-in").fill("6");
	await jt.fk("d12-in").press("Enter");
	await jt.fk("next-btn").click();
	await jt.fk("open-setup").click();
	await jt.fk("set-area-dc").fill("25");
	await jt.fk("set-area-dc").press("Tab");
	await page.keyboard.press("Escape");
	await fk(pt, `exh:${lead}:-`).click();
	await expect.poll(async () => (await journeyPlayer(page, "Ana"))?.checkStatus?.penalty).toBe(-2);
	await expect.poll(() => readJourney(page)).toMatchObject({cursor: 1, area: {baseDc: 25}});
	await page.reload();
	await jt.fk("rail-0").click();
	const before = await readJourney(page);
	await jt.checkWhy(/Recorded DC 10.*Survival \+5.*Tool proficiency \+2.*Exhaustion 2 \(2024\) −4.*Applied modifier \+3.*d20/, `rp-slot:0:${lead}:0`);
	await jt.checkWhy(/Recorded helper DC 12.*Typed total 13.*\+4 on Ana's total.*Recorded job total: \d+, including \+4/, `rp-slot:0:${helper}:0`);
	expect(await readJourney(page)).toEqual(before);
	expect(errors).toEqual([]);
});

test.describe("phone explanations", () => {
	test.use({hasTouch: true, isMobile: true, viewport: {width: 320, height: 700}});
	test("a tap explains a roll without using the hero's action or losing a draft", async ({page}) => {
		const jt = new JourneyRollsPage(page);
		await jt.start({roster: {v: 1, settings, characters: [{id: "ana", name: "Ana", exhaustion: 2, skillBonuses: overrides.skillBonuses}]}});
		await jt.fk("theme-btn").tap();
		await jt.fk("look-night").tap();
		await page.keyboard.press("Escape");
		await jt.enlargeText();
		await jt.assign("ana", "navigate");
		await jt.fk("rp-slot:0:ana:0").tap();
		await jt.fk("spot-input").fill("13");
		await jt.fk("spot-why").tap();
		await expect(jt.why).toContainText(/DC 10.*60%.*Current modifier \+1/);
		await expect(jt.why).toBeInViewport({ratio: 1});
		await jt.fk("pop-done").tap();
		await expect(jt.fk("spot-why")).toBeFocused();
		await expect(jt.fk("spot-input")).toHaveValue("13");
		await jt.fk("spot-input").press("Enter");
		await jt.fk("rp-slot:0:ana:0").tap();
		await jt.fk("spot-why").tap();
		await expect(jt.why).toContainText(/Typed total 13.*no modifiers added/);
		await expect(jt.why).not.toContainText(/Exhaustion|Current modifier|60%/);
		await jt.fk("pop-done").tap();
		await jt.fk("spot-change").tap();
		await jt.typeTotal(11);
		await jt.fk("spot-why").tap();
		await expect(jt.why).toContainText("Typed total 11");
	});
});
