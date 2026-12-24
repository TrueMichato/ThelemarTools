import {expect, test} from "@playwright/test";
import {getChars, openTracker, PT_STORAGE, row, watchErrors} from "../utils/partyTracker";
import {
	addCass, backup, canUndo, closeMorning, damage, expectFrozenMorning, expectIncompleteMorning, expectParty,
	expectViewerGuards, fk, heroRow, journeyPlayer, JT, openJourney, openLegacyPair, partyCard, readJourney, restore, status, watchNavigations,
} from "../utils/partyJourney";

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

test.describe("Party Tracker page and the Journey Tracker", () => {
	test.setTimeout(90_000);

	test.beforeEach(async ({context}) => {
		// These local roster fixtures need no optional books. Keep console checks independent of remote CDNs.
		await context.route("**/homebrew/index.json", route => route.fulfill({json: {toImport: []}}));
	});

	test("handoff preserves both HP edits in Party, the open Journey and a fresh tab", async ({page: a, context}) => {
		const b = await context.newPage();
		const jt = await context.newPage();
		const errors = [a, b, jt].map(watchErrors);
		await openLegacyPair(a);
		await openTracker(b);
		await expectParty(b, "viewer", 54, 31);
		await expectViewerGuards(b);
		await openJourney(jt);
		const expectDawn = async (rowan: number, mira: number) => {
			await expect(heroRow(jt, "Rowan")).toContainText(`${rowan} / 54`);
			await expect(heroRow(jt, "Mira")).toContainText(`${mira} / 31`);
		};
		await expectDawn(54, 31);
		const navigations = watchNavigations(a, b, jt);

		await damage(a, "rowan", 7);
		await expectParty(a, "editor", 47, 31);
		expect(await canUndo(a)).toBe(true);
		await expectParty(b, "viewer", 47, 31);
		await expectDawn(47, 31);
		await b.getByRole("button", {name: "Take over editing"}).click();
		await expectParty(b, "editor", 47, 31);
		await expectParty(a, "viewer", 47, 31);
		await expect.poll(() => canUndo(a)).toBe(false);
		expect(await canUndo(b)).toBe(false);
		await damage(b, "mira", 5);
		await expectParty(b, "editor", 47, 26);
		await expectParty(a, "viewer", 47, 26);
		await expectViewerGuards(a);
		await expectDawn(47, 26);
		const fresh = await context.newPage();
		errors.push(watchErrors(fresh));
		await openTracker(fresh);
		await expectParty(fresh, "viewer", 47, 26);
		expect((await backup(fresh))[PT_STORAGE]).toMatchObject({
			revision: 2, characters: [{id: "rowan", hp: {c: 47}}, {id: "mira", hp: {c: 26}}],
		});
		expect(navigations).toEqual([]);
		expect(errors.flat()).toEqual([]);
	});

	test("a live Midday arrival and DC 15 leave Morning at −2 Risk and Moderate 9 through reload", async ({page: pt, context}) => {
		const jt = await context.newPage();
		const errors = [watchErrors(pt), watchErrors(jt)];
		await openLegacyPair(pt);
		await openJourney(jt);
		await expect(fk(jt, "sync-btn")).toContainText("Party synced · 2");
		await closeMorning(jt);
		await expect.poll(() => readJourney(jt)).toMatchObject({cursor: 1});
		const closed = await readJourney(jt);
		expect(closed?.segments[0]).toMatchObject({
			status: "resolved", cond: {pace: "slow"}, stealth: {rolls: {rowan: 12, mira: 12}},
			history: {
				participants: [{id: "rowan"}, {id: "mira"}],
				stealth: {dc: 10, of: 2, passes: 2, rm: -2},
				entries: [{value: -2}],
			},
			risk: {by: "typed", d12: 11, rm: -2, total: 9, range: "moderate"},
		});
		const navigations = watchNavigations(jt);

		await addCass(pt);
		await expect(fk(jt, "sync-btn")).toContainText("Party synced · 3");
		await expectFrozenMorning(jt);
		expect(navigations).toEqual([]);
		expect(await readJourney(jt)).toEqual(closed);

		await fk(jt, "open-setup").click();
		await fk(jt, "set-area-dc").fill("15");
		await fk(jt, "set-area-dc").press("Tab");
		await jt.keyboard.press("Escape");
		await expectFrozenMorning(jt);
		await expect.poll(() => readJourney(jt)).toMatchObject({area: {baseDc: 15}});
		expect((await readJourney(jt))?.segments[0]).toEqual(closed?.segments[0]);
		await jt.reload();
		await expectFrozenMorning(jt);
		await fk(jt, "beat-stealth").click();
		await expect(jt.getByText(/Each hero rolls Stealth vs DC 15/)).toBeVisible();
		expect(errors.flat()).toEqual([]);
	});

	test("v1 backup round-trips and a same-revision restore blocks a stale draft until reload", async ({page: pt, context}) => {
		const jt = await context.newPage();
		const errors = [watchErrors(pt), watchErrors(jt)];
		const journey = {
			[JT]: {
				v: 1, journeyName: "Old road", day: 2, phase: "journey", cursor: 1, pace: "slow", weather: "clear",
				area: {baseDc: 15, segmentNames: ["Morning", "Midday"], riskRanges: {mild: {min: 1, max: 4}, moderate: {min: 5, max: 10}, intense: {min: 11, max: 99}}},
				segments: [
					{
						name: "Morning", status: "resolved", cond: {pace: "slow", weather: "clear"},
						stealth: {on: true, rolls: {rowan: 12, mira: 12}}, risk: {by: "typed", d12: 11, rm: -2, total: 9, range: "moderate"},
					},
					{name: "Midday", status: "active"},
				],
			},
			[`${JT}.index`]: {current: "main", ids: [{id: "main", name: "Old road"}]},
			[`${JT}.manualParty`]: [{id: "m1", name: "Finch", level: 4}],
			[`${JT}.dmImport`]: {offered: true, imported: {}},
		};
		await openLegacyPair(pt, journey);
		await openJourney(jt);
		await expectIncompleteMorning(jt);
		await damage(pt, "rowan", 7);
		await expectParty(pt, "editor", 47, 31);
		const rowanHp = async () => (await journeyPlayer(jt, "Rowan"))?.status.hp.current;
		await expect.poll(rowanHp).toBe(47);
		const saved = await backup(pt);
		expect(saved).toMatchObject({...journey, [PT_STORAGE]: {revision: 1}});

		// Simulate another backup reusing revision 1 while the editor still holds the original.
		const replaced = structuredClone(saved);
		replaced[PT_STORAGE].characters[0].hp.c = 41;
		await restore(pt, replaced);
		await damage(pt, "mira", 5);
		await expect(status(pt)).toContainText("Not saved. The saved party changed");
		await expect(pt.getByRole("button", {name: "Export draft"})).toBeVisible();
		await expect(fk(pt, "hp:mira")).toBeDisabled();
		expect((await backup(pt))[PT_STORAGE]).toEqual(replaced[PT_STORAGE]);
		expect(await rowanHp()).toBe(47);
		expect((await journeyPlayer(jt, "Mira"))?.status.hp.current).toBe(31);
		await pt.reload();
		await expectParty(pt, "editor", 41, 31);
		await expect.poll(rowanHp).toBe(41);
		await damage(pt, "mira", 5);
		await expectParty(pt, "editor", 41, 26);
		await expect.poll(async () => (await journeyPlayer(jt, "Mira"))?.status.hp.current).toBe(26);
		expect(await backup(jt)).toMatchObject({...journey, [PT_STORAGE]: {revision: 2}});
		expect(errors.flat()).toEqual([]);
	});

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
		const reloads = watchNavigations(jt);

		// HP: a typed number on the HP editor is damage.
		await pt.bringToFront();
		await damage(pt, ann, 7);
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
		await addCass(pt);
		await expect.poll(async () => (await getChars(pt)).map(c => c.name)).toEqual(["Ann", "Bo", "Cass"]);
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

		await expect(fk(jt, "sync-btn")).toContainText("Manual party · 4");
		await expect.poll(() => journeyPlayer(jt, "Hero 1")).toMatchObject({id: "m1"});
		await fk(jt, "sync-btn").click();
		await expect(fk(jt, "open-pt")).toHaveAttribute("href", "partytracker.html");
		expect(jtErrs).toEqual([]);
	});
});
