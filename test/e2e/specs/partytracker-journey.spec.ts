import {expect, test, type Page} from "@playwright/test";
import {getChars, openTracker, row, watchErrors} from "../utils/partyTracker";

/*
 * The Party Tracker page and the Journey Tracker page, open side by side in one browser (Phase 10). The Journey
 * Tracker reads the shared `partyRoster.v1` roster through `PartyRosterStore`; every edit made through the
 * tracker's own UI must reach the open Journey page live — HP, conditions, skill proficiencies, adding and removing
 * a character — with no reload. The Journey page's "Open Party Tracker" link goes to partytracker.html.
 *
 * Nothing here calls `pFlush`: the tracker's 250 ms publish debounce is part of the live path under test.
 */

const ANN = {name: "Ann", ac: 15, classes: [{name: "Fighter", level: 3, source: "XPHB"}], hp: {current: 30, max: 30, temp: 0}};
const BO = {name: "Bo", hp: {current: 12, max: 12, temp: 0}};

const fk = (page: Page, key: string) => page.locator(`[data-fk='${key}']`);
const partyCard = (page: Page) => page.locator("section[aria-labelledby='dw-party-h']");
const heroRow = (page: Page, name: string) => partyCard(page).locator("tbody tr").filter({has: page.locator("th", {hasText: name})});

const openJourney = async (page: Page) => {
	await page.setViewportSize({width: 1440, height: 900});
	await page.addInitScript(() => localStorage.setItem("jt-help-seen", "1"));
	await page.goto("/journeytracker.html");
	await expect(fk(page, "next-btn")).toBeVisible();
};

/** The Journey page's own engine (the same module instance the page renders from). */
const journeyPlayer = (page: Page, name: string) => page.evaluate(async name => {
	const {e} = await import("/js/journeytracker/journeytracker-ui-core.js");
	return e.players.find(p => p.name === name) ?? null;
}, name);

test.describe("Party Tracker page and the Journey Tracker", () => {
	test.setTimeout(90_000);

	test("tracker edits reach the open Journey page live; the Journey page links to partytracker.html", async ({context}) => {
		const pt = await context.newPage();
		const ptErrs = watchErrors(pt);
		const [ann, bo] = await openTracker(pt, {chars: [ANN, BO]});

		const jt = await context.newPage();
		const jtErrs = watchErrors(jt);
		await openJourney(jt);

		// The Journey page starts on the tracker's party.
		await expect(fk(jt, "sync-btn")).toContainText("Party synced · 2");
		await expect(partyCard(jt)).toContainText("Read-only, from the Party Tracker.");
		await expect(heroRow(jt, "Ann")).toContainText("30 / 30");
		await expect(heroRow(jt, "Bo")).toContainText("12 / 12");
		const reloads: string[] = [];
		jt.on("framenavigated", f => { if (f === jt.mainFrame()) reloads.push(f.url()); });

		// HP: a typed number on the HP editor is damage.
		await pt.bringToFront();
		await row(pt, ann).locator(`[data-fk="hp:${ann}"]`).click();
		await pt.locator(`[data-fk="hp-input:${ann}"]`).fill("7");
		await pt.locator(`[data-fk="hp-input:${ann}"]`).press("Enter");
		await expect(row(pt, ann).locator(`[data-fk="hp:${ann}"]`)).toHaveAttribute("aria-label", /HP 23 of 30/);
		await expect(heroRow(jt, "Ann")).toContainText("23 / 30");

		// A condition from the conditions popover.
		await pt.locator(`[data-fk="cond-add:${bo}"]`).click();
		await pt.locator("#pt-pop-q").fill("pois");
		await pt.locator('#pt-pop .pi[data-name="Poisoned"]').click();
		await pt.keyboard.press("Escape");
		await expect(row(pt, bo).locator(`[data-fk="cond-tip:${bo}:Poisoned"]`)).toBeVisible();
		await expect(heroRow(jt, "Bo")).toContainText("Poisoned");

		// A skill proficiency from the drawer: none → proficient → expertise.
		await pt.locator(`[data-fk="open:${ann}"]`).click();
		const stealth = pt.locator('#pt-drawer .sk[data-dr="skill"][data-skill="stealth"]');
		await stealth.click();
		await expect(stealth).toHaveAttribute("data-lvl", "1");
		await expect.poll(async () => (await journeyPlayer(jt, "Ann"))?.skillProficiencies?.stealth).toBe(1);
		await stealth.click();
		await expect(stealth).toHaveAttribute("data-lvl", "2");
		await expect.poll(async () => (await journeyPlayer(jt, "Ann"))?.skillProficiencies?.stealth).toBe(2);
		await pt.keyboard.press("Escape");
		await expect(pt.locator("#pt-drawer")).toBeHidden();

		// Add a character from the header, then name them in the drawer.
		await pt.locator("#pt-add-btn").click();
		await expect(pt.locator("tr.row")).toHaveCount(3);
		await pt.locator("#pt-dr-name").fill("Cass");
		await pt.locator("#pt-dr-name").press("Enter");
		await expect.poll(async () => (await getChars(pt)).map(c => c.name)).toEqual(["Ann", "Bo", "Cass"]);
		await pt.keyboard.press("Escape");
		await expect(fk(jt, "sync-btn")).toContainText("Party synced · 3");
		await expect(heroRow(jt, "Cass")).toHaveCount(1);

		// Remove a character from the drawer.
		await pt.locator(`[data-fk="open:${bo}"]`).click();
		await pt.locator('#pt-drawer [data-dr="remove"]').click();
		await expect(row(pt, bo)).toHaveCount(0);
		await expect(fk(jt, "sync-btn")).toContainText("Party synced · 2");
		await expect(heroRow(jt, "Bo")).toHaveCount(0);
		expect(await journeyPlayer(jt, "Bo")).toBeNull();
		await expect(heroRow(jt, "Ann")).toContainText("23 / 30");

		// None of that needed the Journey page to reload.
		expect(reloads).toEqual([]);

		// The Journey page's link back goes to the Party Tracker page.
		await jt.bringToFront();
		await fk(jt, "sync-btn").click();
		await expect(fk(jt, "open-pt")).toHaveAttribute("href", "partytracker.html");

		expect(ptErrs).toEqual([]);
		expect(jtErrs).toEqual([]);
	});

	test("an emptied party puts the open Journey page back on its manual party", async ({context}) => {
		const pt = await context.newPage();
		const [ann] = await openTracker(pt, {chars: [ANN]});

		const jt = await context.newPage();
		const jtErrs = watchErrors(jt);
		await openJourney(jt);
		await expect(fk(jt, "sync-btn")).toContainText("Party synced · 1");

		await pt.locator(`[data-fk="open:${ann}"]`).click();
		await pt.locator('#pt-drawer [data-dr="remove"]').click();
		await expect(pt.locator("tr.row")).toHaveCount(0);

		await expect(fk(jt, "sync-btn")).toContainText("Manual party");
		await fk(jt, "sync-btn").click();
		await expect(fk(jt, "open-pt")).toHaveAttribute("href", "partytracker.html");
		expect(jtErrs).toEqual([]);
	});
});
