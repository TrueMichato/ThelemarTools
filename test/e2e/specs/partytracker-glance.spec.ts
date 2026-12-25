import {expect, test, type Page} from "@playwright/test";
import {focusKey, openTracker, row, seed, watchErrors} from "../utils/partyTracker";

/*
 * Party Tracker glance band (Phase 6): per-lens party facts above the table. Downed characters never count as
 * "best" (they can't act) but still count for coverage; person chips link to their table row on hover/focus and
 * jump to it on click; coverage gaps start a skill check. The band stays put while the table scrolls.
 */

const PARTY = [
	{name: "Ann", hp: {current: 20, max: 20, temp: 0}, ac: 15, abilities: {str: 10, dex: 14, con: 10, int: 10, wis: 16, cha: 10}, skillProficiencies: {perception: 2, stealth: 1, insight: 1}, senses: {darkvision: 60}, speed: {walk: 30}, languages: ["Common", "Elvish"], conditions: [{name: "Concentrating"}], currentWeight: 50},
	{name: "Bo", hp: {current: 20, max: 20, temp: 0}, ac: 12, abilities: {str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 16}, skillProficiencies: {persuasion: 1}, speed: {walk: 25}, languages: ["Common"], exhaustionLevel: 1, currentWeight: 140},
	// Downed, with the best raw numbers on the table: must never be "best".
	{name: "Dee", hp: {current: 0, max: 20, temp: 0}, ac: 18, abilities: {str: 10, dex: 10, con: 10, int: 20, wis: 20, cha: 20}, skillProficiencies: {perception: 2, persuasion: 2, deception: 2, insight: 2, arcana: 1, history: 1, investigation: 1, religion: 1, nature: 1}, speed: {walk: 20}, languages: ["Common"]},
];

const fact = (page: Page, id: string) => page.locator(`#pt-glance .gf[data-gf="${id}"]`);
const squash = (s: string) => s.replace(/\s+/g, " ").trim();
const factText = async (page: Page, id: string) => squash(await fact(page, id).innerText());

test.describe("Party Tracker page: glance band", () => {
	for (const width of [1440, 390]) {
		test(`Travel opens Journey with the shared party, not a copy (${width}px)`, async ({page}) => {
			await openTracker(page, {chars: PARTY, size: {width, height: 844}});
			const link = page.getByRole("link", {name: /Continue journey/});
			await expect(link).toHaveCount(0);
			await page.keyboard.press("4");
			await expect(link).toHaveAccessibleDescription("3 characters · Live in this browser");
			await expect(link).toHaveAttribute("href", "journeytracker.html");
			await link.focus();
			await expect(link).toBeInViewport({ratio: 1});
			const opened = page.waitForEvent("popup");
			await page.keyboard.press("Enter");
			const journey = await opened;
			await expect(journey).toHaveURL(/\/journeytracker\.html$/);
			const roster = journey.locator('[data-fk="sync-btn"]');
			await expect(roster).toContainText("3");
			await seed(page, {chars: [{name: "Finn", hp: {current: 18, max: 18, temp: 0}}]});
			await expect(link).toHaveAccessibleDescription("4 characters · Live in this browser");
			await expect(roster).toContainText("4");
			await journey.close();
			await page.keyboard.press("5");
			await expect(link).toHaveCount(0);
		});
	}

	test("per-lens facts, downed never best", async ({page}) => {
		const errs = watchErrors(page);
		await openTracker(page, {chars: PARTY});
		const band = page.locator("#pt-glance .glance");

		// Combat
		await page.keyboard.press("1");
		await expect(band).toHaveAttribute("aria-label", "Party at a glance, Combat");
		await expect(fact(page, "init").locator("ol.gl-init > li")).toHaveCount(3);
		await expect(fact(page, "init").locator("ol.gl-init > li").first()).toContainText("Ann");
		await expect(fact(page, "conc")).toContainText("Ann");
		await expect(fact(page, "conc")).not.toContainText("Bo");
		expect(await factText(page, "ac")).toMatch(/Lowest AC 12 .*Bo/);

		// Exploration: Dee's 20 Wis would top Perception if downed characters counted.
		await page.keyboard.press("2");
		await expect(band).toHaveAttribute("aria-label", "Party at a glance, Exploration");
		expect(await factText(page, "passives")).toMatch(/Perception 17 .*Ann lowest 10 · Bo/);
		await expect(fact(page, "passives")).not.toContainText("Dee");
		expect(await factText(page, "dv")).toMatch(/Darkvision .*Ann Needs light: .*Bo .*Dee/);
		expect(await factText(page, "slow")).toMatch(/Slowest walker 25 ?ft .*Bo/);

		// Social
		await page.keyboard.press("3");
		expect(await factText(page, "voices")).toMatch(/Persuasion \+5 .*Bo/);
		await expect(fact(page, "voices")).not.toContainText("Dee");
		await expect(fact(page, "langs")).toContainText("2 known");
		await expect(fact(page, "langs")).toContainText(/Common\s*everyone/);

		// Travel
		await page.keyboard.press("4");
		expect(await factText(page, "pace")).toMatch(/Sets the pace 25 ?ft .*Bo/);
		expect(await factText(page, "load")).toMatch(/Party load 190 ?\/ 450 lb/);
		expect(await factText(page, "closest")).toMatch(/Closest to limit 93 ?% .*Bo Encumbered/);
		expect(await factText(page, "exh")).toMatch(/Bo 1/);

		// Skills: coverage counts the downed (they still know things); versatile doesn't.
		await page.keyboard.press("5");
		expect(await factText(page, "cov")).toMatch(/Party coverage 10 ?\/ 18 core/);
		await expect(fact(page, "cov")).toContainText("Nobody trained:");
		expect(await factText(page, "vers")).toMatch(/Most versatile 3 ?trained .*Ann/);
		await expect(fact(page, "vers")).not.toContainText("Dee");
		await expect(fact(page, "exp")).toContainText("Ann");
		await expect(fact(page, "exp")).toContainText("Dee");

		expect(errs).toEqual([]);
	});

	test("chips link to rows, click jumps to the row, coverage gap starts a check", async ({page}) => {
		const errs = watchErrors(page);
		const [ann, bo] = await openTracker(page, {chars: PARTY});
		await page.keyboard.press("1");

		const chip = page.locator(`#pt-glance .gl-p[data-gl="${bo}"]`).first();
		await chip.hover();
		await expect(row(page, bo)).toHaveClass(/is-linked/);
		await expect(page.locator("#pt-wrap")).toHaveClass(/is-linking/);
		await expect(row(page, ann)).not.toHaveClass(/is-linked/);

		await page.mouse.move(700, 880);
		await expect(row(page, bo)).not.toHaveClass(/is-linked/);
		await expect(page.locator("#pt-wrap")).not.toHaveClass(/is-linking/);

		await chip.click();
		await expect.poll(() => focusKey(page)).toBe(`row:${bo}`);
		await expect(row(page, bo)).toHaveClass(/flash/);

		// Skills lens: a "Nobody trained" skill starts a skill check on it.
		await page.keyboard.press("5");
		const gap = page.locator('#pt-glance .gl-sk[data-skill="athletics"]');
		await gap.click();
		await expect(page.locator('[data-ck-kind="skill"]')).toHaveAttribute("aria-pressed", "true");
		await expect(page.locator("#pt-ck-key")).toHaveValue("athletics");

		expect(errs).toEqual([]);
	});

	for (const height of [900, 700]) {
		test(`band stays in view and only the table scrolls at 1440x${height}`, async ({page}) => {
			const errs = watchErrors(page);
			const many = Array.from({length: 14}, (_, i) => ({name: `Hero ${i + 1}`, hp: {current: 10, max: 10, temp: 0}}));
			await openTracker(page, {chars: many, size: {width: 1440, height}});
			await expect(page.locator("tr.row")).toHaveCount(14);

			expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(0);
			const wrap = page.locator("#pt-wrap");
			expect(await wrap.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);

			await wrap.evaluate(el => { el.scrollTop = el.scrollHeight; });
			const band = await page.locator("#pt-glance").boundingBox();
			expect(band).not.toBeNull();
			expect(band.y).toBeGreaterThanOrEqual(0);
			expect(band.y + band.height).toBeLessThanOrEqual(height);
			expect(await page.evaluate(() => scrollY)).toBe(0);

			expect(errs).toEqual([]);
		});
	}
});
