import {expect, test} from "@playwright/test";
import {JourneyRollsPage} from "../pages/JourneyRollsPage";
import {flush, openTracker, watchErrors} from "../utils/partyTracker";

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
	await flush(pt);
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
	await jt.fk("spot-nextbtn").click();
	await expect(jt.facts).toContainText("64%");
	await expect(jt.facts).toContainText("Poisoned");
	await expect(jt.formula).toHaveText("2d20 keep lower + 5");
	await jt.fk("spot-rollall").click();
	await expect(jt.facts).toContainText("0 HP");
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
	await expect(jt.formula).toHaveText("d20 + 5");
	await jt.fk("spot-roll").click();
	await jt.expectRoll("slot:0:a:0", 5);
	await jt.fk("wx-sel").selectOption("clear");
	await jt.fk("spot-next").click();
	await jt.fk("stealth-yes").click();
	await expect(jt.facts).toContainText("64%");
	await jt.fk("spot-input").press("Space");
	await jt.expectRoll("stealth:0:a", 5, true);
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
	await expect(jt.formula).toHaveText("d20 + 3");
	await jt.fk("spot-roll").click();
	await jt.expectRoll("slot:0:a:0", 3);
	await jt.fk("spot-next").click();
	await jt.fk("stealth-yes").click();
	await expect(jt.facts).toContainText("Stealth +5 · +2 from Rain");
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
	await jt.typeTotal(22);
	await jt.fk("rp-slot:0:m1:0").click();
	await expect(jt.total).toHaveText("22");
	await expect(jt.facts).toContainText("Used as entered");
	expect(errors).toEqual([]);
});
