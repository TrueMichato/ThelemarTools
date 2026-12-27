import {expect, test, type Page} from "@playwright/test";
import {focusKey, openTracker, row, seed, watchErrors} from "../utils/partyTracker";

/*
 * Party Tracker check bar (Phase 5): typing a DC adds an odds column to the table; the group switch turns the
 * readout into a threshold with All pass / All fail; conditions and exhaustion annotate each cell; downed rows
 * don't roll; Thelemar Combat Methods invert the question; skill headers and the skill hover drive the bar.
 */

const PARTY = [
	{name: "Ann", hp: {current: 20, max: 20, temp: 0}, skillProficiencies: {perception: 2}, abilities: {str: 10, dex: 10, con: 10, int: 10, wis: 16, cha: 10}},
	{name: "Bo", hp: {current: 20, max: 20, temp: 0}, conditions: [{name: "Poisoned"}]},
	{name: "Cy", hp: {current: 20, max: 20, temp: 0}, exhaustionLevel: 2},
	{name: "Dee", hp: {current: 0, max: 20, temp: 0}},
	{name: "Eve", hp: {current: 20, max: 20, temp: 0}, conditions: [{name: "Paralyzed"}]},
];

const cell = (page: Page, id: string) => row(page, id).locator("td.c-check");
const sum = (page: Page) => page.locator("#pt-ck-sum");

test.describe("Party Tracker page: check bar", () => {
	test("DC → odds column, group readout, condition notes, downed rows, Esc clears", async ({page}) => {
		const errs = watchErrors(page);
		const [ann, bo, cy, dee, eve] = await openTracker(page, {chars: PARTY});

		await expect(sum(page)).toContainText("Set a DC to see everyone's odds");
		await expect(page.locator("td.c-check")).toHaveCount(0);

		await page.selectOption("#pt-ck-key", "perception");
		await page.locator("#pt-ck-dc").fill("12");
		await expect(page.locator("thead")).toContainText(/Odds vs DC 12/i);
		await expect(cell(page, ann).locator(".ck")).toHaveAttribute("aria-label", "Ann: +7, 80% to pass, best");
		await expect(row(page, ann)).toHaveClass(/is-best/);
		await expect(cell(page, bo).locator(".ck__note.warn")).toContainText(/Disadvantage.*poisoned/i);
		await expect(cell(page, bo).locator(".ck")).toHaveAttribute("aria-label", /20% to pass/);
		await expect(cell(page, cy).locator(".ck__note")).toContainText("−2 exhaustion");
		// Down: no chance, and excluded from the group (4 of the 5 roll).
		await expect(cell(page, dee).locator(".ck--off")).toContainText("Down");
		await expect(cell(page, dee).locator(".ck__p")).toHaveCount(0);
		await expect(row(page, dee)).not.toHaveClass(/is-best/);

		// Group check on (the default): the number needed, not a result.
		await expect(page.locator("[data-ck-group]")).toHaveAttribute("aria-checked", "true");
		await expect(sum(page)).toContainText("At least 2 of 4 needed");
		await expect(sum(page)).toContainText("All pass");
		await expect(sum(page)).toContainText("All fail");

		// Group off: best and anyone.
		await page.locator("[data-ck-group]").click();
		await expect(page.locator("[data-ck-group]")).toHaveAttribute("aria-checked", "false");
		await expect(sum(page)).toContainText("Best · Ann");
		await expect(sum(page)).toContainText("Anyone passes");

		// A save that Paralyzed auto-fails.
		await page.locator('[data-ck-kind="save"]').click();
		await page.selectOption("#pt-ck-key", "dex");
		await page.locator("#pt-ck-dc").fill("12");
		await expect(cell(page, eve).locator(".ck__note.bad")).toHaveText("Auto-fails · Paralyzed");
		await expect(cell(page, eve).locator(".ck")).toHaveAttribute("aria-label", /0% to pass, automatically fails/);

		const why = cell(page, eve).getByRole("button", {name: /Why/});
		await why.press("Enter");
		const detail = page.getByRole("dialog", {name: /Eve.*DEX save/});
		await expect(detail).toContainText(/DC 12.*0%.*Auto-fails.*Paralyzed/);
		await page.keyboard.press("Escape");
		await expect(why).toBeFocused();
		await cell(page, dee).getByRole("button", {name: /Why/}).click();
		await expect(page.getByRole("dialog", {name: /Dee/})).toContainText(/0 HP.*not rolling/);
		await page.keyboard.press("Escape");

		// Esc (focus outside an input) clears the check and the column.
		await page.locator("#pt-ck-dc").blur();
		await page.keyboard.press("Escape");
		await expect(page.locator("td.c-check")).toHaveCount(0);
		await expect(sum(page)).toContainText("Set a DC");

		expect(errs).toEqual([]);
	});

	test("Esc with Tips open closes Tips first, then clears the check", async ({page}) => {
		const errs = watchErrors(page);
		await openTracker(page, {chars: PARTY, tips: true});
		const help = page.locator("#pt-help");
		await expect(help).toBeVisible();
		await page.locator("#pt-ck-dc").fill("12");
		await expect(page.locator("td.c-check").first()).toBeVisible();
		await page.locator("#pt-ck-dc").blur();

		await page.keyboard.press("Escape");
		await expect(help).toBeHidden();
		await expect(page.locator("td.c-check").first()).toBeVisible();

		await page.keyboard.press("Escape");
		await expect(page.locator("td.c-check")).toHaveCount(0);
		expect(errs).toEqual([]);
	});

	test("/ and d focus the DC; skill header and skill hover pick the skill", async ({page}) => {
		const errs = watchErrors(page);
		await openTracker(page, {chars: PARTY.slice(0, 2)});
		const dc = page.locator("#pt-ck-dc");

		await page.keyboard.press("/");
		await expect(dc).toBeFocused();
		await dc.blur();
		await page.keyboard.press("d");
		await expect(dc).toBeFocused();
		await dc.blur();

		// Skills lens: clicking a header's rotated label (the only part that takes the pointer) checks that skill.
		await page.keyboard.press("5");
		const stealth = page.locator('.skh[data-skill="stealth"]');
		await stealth.locator(".skh__t").click();
		await expect(stealth).toHaveAttribute("aria-pressed", "true");
		await expect(page.locator('[data-ck-kind="skill"]')).toHaveAttribute("aria-pressed", "true");
		await expect(page.locator("#pt-ck-key")).toHaveValue("stealth");

		// Skill hover → "Check this skill".
		await page.locator('.skh[data-skill="arcana"] .skh__t').hover();
		const act = page.locator('.hwin__act[data-hw-act="check"][data-skill="arcana"]');
		await expect(act).toBeVisible();
		await expect(act).toContainText("Check this skill");
		await act.click();
		await expect(page.locator("#pt-ck-key")).toHaveValue("arcana");

		expect(errs).toEqual([]);
	});

	test("skill hover distinguishes near-impossible and near-guaranteed rolls", async ({page}) => {
		await openTracker(page, {chars: PARTY.slice(0, 1)});
		await page.keyboard.press("5");
		const header = page.locator('.skh[data-skill="athletics"] .skh__t');
		const chance = page.locator("#pt-hwin td.mt-p .pt-num");
		await page.locator('[data-ck-mode="disadvantage"]').click();
		await page.locator("#pt-ck-dc").fill("20");
		await header.hover();
		await expect(chance).toHaveText("<1%");
		await page.keyboard.press("Escape");
		await page.locator('[data-ck-mode="advantage"]').click();
		await page.locator("#pt-ck-dc").fill("2");
		await header.hover();
		await expect(chance).toHaveText(">99%");
	});

	test("Thelemar Combat Methods: target save bonus, Method DC notes, group disabled", async ({page}) => {
		const errs = watchErrors(page);
		await openTracker(page);
		await expect(page.locator('[data-ck-kind="method"]')).toHaveCount(0);
		const [ann] = await seed(page, {chars: PARTY, settings: {enableTgtt: true}});

		await page.locator('[data-ck-kind="method"]').click();
		await expect(page.locator(".checkbar")).toContainText("Target save bonus");
		await page.locator("#pt-ck-dc").fill("3");
		await expect(cell(page, ann).locator(".ck__note")).toHaveText("Method DC 10");
		await expect(cell(page, ann).locator(".ck")).toHaveAttribute("aria-label", "Ann: Combat Method DC 10, target fails 30%, best");
		await expect(page.locator("[data-ck-group]")).toBeDisabled();
		await expect(page.locator("[data-ck-group]")).toContainText("n/a for methods");
		await expect(sum(page)).toContainText("Best · Ann lands");

		expect(errs).toEqual([]);
	});

	test.describe("populated phone roster", () => {
		test.use({hasTouch: true, isMobile: true});

		for (const width of [390, 320]) {
			test(`${width}px: odds, HP, conditions and lenses have separate working targets`, async ({page}) => {
				const errs = watchErrors(page);
				const chars = ["Rowan", "Mira", "Lark", "Finn"].map((name, i) => ({
					name,
					classes: [{name: "Fighter", level: 5}],
					hp: {current: [33, 40, 7, 40][i], max: 40, temp: 0},
					abilities: {str: i === 0 ? 20 : 10},
					conditions: i === 3 ? [{name: "Poisoned"}] : [],
				}));
				const [rowan, mira, lark, finn] = await openTracker(page, {chars, size: {width, height: 844}});
				const toggle = page.locator("[data-fk='ck-toggle']");
				const dc = page.locator("#pt-ck-dc");
				await toggle.tap();
				await dc.fill("15");
				await expect(dc).toBeFocused();
				await toggle.tap();
				await expect(toggle).toContainText("Athletics · DC 15 · Group");
				await expect(sum(page)).toContainText(/At least 2 of 4 needed\s+36% chance/);
				await expect(sum(page).locator(".st--pair b").first()).toHaveText("<1%");

				const hp = row(page, rowan).locator(".hp-btn");
				const odds = cell(page, rowan).getByRole("button", {name: /Edit check/});
				const why = cell(page, rowan).getByRole("button", {name: /Why/});
				await expect(odds).toContainText("55%");
				await expect(odds).toHaveAccessibleName(/Athletics.*55% to pass.*Edit check/);
				await expect(row(page, lark).locator(".hp-btn")).toContainText("Critical");
				await expect(cell(page, finn)).toContainText("9%");
				const cond = row(page, finn).locator(".chip-add");
				await expect(cond).toHaveAccessibleName(/Finn.*1 condition.*Poisoned/);
				const vitals = (await hp.boundingBox())!;
				const chance = (await odds.boundingBox())!;
				expect(chance.y).toBeGreaterThanOrEqual(vitals.y + vitals.height);
				for (const target of [hp, odds, why, cond, row(page, rowan).locator(".nm")]) {
					const box = (await target.boundingBox())!;
					expect(box.width).toBeGreaterThanOrEqual(44);
					expect(box.height).toBeGreaterThanOrEqual(44);
					expect(box.x).toBeGreaterThanOrEqual(0);
					expect(box.x + box.width).toBeLessThanOrEqual(width);
				}
				const last = (await row(page, finn).boundingBox())!;
				expect(last.y + last.height).toBeLessThanOrEqual(844);
				await expect(row(page, finn)).toBeInViewport({ratio: 1});
				expect((await sum(page).boundingBox())!.y).toBeGreaterThanOrEqual(last.y + last.height);
				expect((await page.locator("#pt-glance").boundingBox())!.y).toBeGreaterThanOrEqual(last.y + last.height);

				await why.tap();
				const detail = page.getByRole("dialog", {name: /Rowan.*Athletics/});
				await expect(detail).toContainText(/DC 15.*55%.*STR.*\+5/);
				await detail.getByRole("button", {name: /Close/}).tap();
				await expect(why).toBeFocused();
				await hp.tap();
				const editor = row(page, rowan).getByRole("textbox");
				await expect(editor).toBeFocused();
				await editor.fill("-7");
				await editor.press("Enter");
				await expect(hp).toHaveAccessibleName(/HP 26 of 40/);
				expect(await focusKey(page)).toBe(`hp:${rowan}`);
				await page.keyboard.press("ArrowDown");
				expect(await focusKey(page)).toBe(`hp:${mira}`);
				await odds.tap();
				await expect(dc).toBeFocused();
				await dc.press("Enter");
				await expect(toggle).toBeFocused();
				await cond.tap();
				await expect(page.locator("#pt-pop-title")).toContainText("Finn");
				await page.keyboard.press("Escape");
				await expect(cond).toBeFocused();

				const stats = page.locator("[data-act='stats']");
				await stats.tap();
				await expect(row(page, rowan).locator(".sv")).toBeVisible();
				for (const lens of ["exploration", "social", "travel", "skills", "combat"]) {
					const tab = page.locator(`[data-lens="${lens}"]`);
					await tab.tap();
					await expect(tab).toHaveAttribute("aria-pressed", "true");
					await expect(hp).toBeVisible();
					await expect(odds).toBeVisible();
					await expect(cond).toBeVisible();
					if (lens === "travel") await expect(row(page, rowan).locator(".ld-btn")).toBeVisible();
					if (lens === "skills") {
						await row(page, rowan).getByRole("button", {name: "Stealth"}).tap();
						await expect(toggle).toContainText("Stealth · DC 15 · Group");
					}
				}
				await stats.tap();
				await page.keyboard.press("/");
				await expect(dc).toBeFocused();
				await page.setViewportSize({width: 1440, height: 900});
				await expect(toggle).toHaveCount(0);
				await expect(dc).toBeFocused();
				await expect(page.locator("thead")).toContainText("Odds vs DC 15");
				await expect(sum(page)).toHaveCount(1);
				await expect(cell(page, rowan).locator(".meter")).toBeVisible();
				expect(errs).toEqual([]);
			});
		}
	});

	test("compact odds column at ≤1099px and no page overflow at 900px", async ({page}) => {
		const errs = watchErrors(page);
		const [ann] = await openTracker(page, {chars: PARTY.slice(0, 3)});
		await page.locator("#pt-ck-dc").fill("12");
		const width = () => cell(page, ann).evaluate(el => el.getBoundingClientRect().width);
		const wide = await width();

		await page.setViewportSize({width: 1000, height: 800});
		await expect.poll(width).toBeLessThan(wide);

		await page.setViewportSize({width: 900, height: 800});
		await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

		expect(errs).toEqual([]);
	});
});
