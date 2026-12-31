import {expect, test, type Page} from "@playwright/test";
import {JourneyEngine, createJourneyState} from "../../../js/journeytracker/journeytracker-engine.js";
import {defaultManualParty, mapManual} from "../../../js/journeytracker/journeytracker-party.js";
import {JourneyRollsPage} from "../pages/JourneyRollsPage";
import {fk, JT, restore} from "../utils/partyJourney";
import {DM_STORAGE as DM_KEY, flush, openTracker} from "../utils/partyTracker";

/*
 * Restore fictional saves from Home. Discovery, consent, and opening the imported ID are separate decisions.
 */

const SHOT_DIR = process.env.JT_IMPORT_SHOT_DIR || "test-results/journeytracker-dm-import";
const JT_PANEL = 23;
const RECORD = `${JT}.dmImport`;
const MANUAL = `${JT}.manualParty`;
const INDEX = `${JT}.index`;

type Win = typeof globalThis & {
	StorageUtil: {
		pGet: (key: string) => Promise<unknown>;
	};
};

const seg = () => ({activities: {}, activityGroupRm: {}, stealthSlots: [], riskRoll: null, riskRollTotal: null, riskRollOverride: null, rmAtRoll: 0, encounterResolved: false});
const oldJourney = (name: string, over: Record<string, unknown> = {}) => ({
	tab: 0,
	riskModifier: 0,
	travelPace: "normal",
	rollMode: "total",
	players: [{id: "p1", name: "Ann", isFromPartyTracker: false}, {id: "p2", name: "Bo", isFromPartyTracker: false}],
	area: {areaName: "", baseDc: 10, numSegments: 3, segmentNames: ["Morning", "Midday", "Afternoon"]},
	journey: {segments: [seg()]},
	timeline: {journeyName: name},
	...over,
});

/* (a) One panel: custom weather, a custom weather table, per-segment weather (a planned step) and a finished day. */
const ONE = {
	mv: 1,
	sla: "1",
	sls: {
		1: {
			n: "Session 4",
			ps: [{x: 0, y: 0, w: 2, h: 2, t: JT_PANEL,
				s: oldJourney("Road to Waterdeep", {
					riskModifier: 3,
					area: {areaName: "High Moor", baseDc: 12, numSegments: 3, segmentNames: ["Morning", "Midday", "Afternoon"], weatherTable: [{weatherKey: "clear", weight: 5}, {weatherKey: "custom_ash", weight: 2}]},
					weather: {current: "clear",
						perSegment: true,
						segmentWeather: ["clear", "custom_ash", "rain"],
						customTypes: [{key: "custom_ash", label: "Ashfall", icon: "🌋", dcMod: 2, rmMod: 1, paceRestrict: "slow", effects: ["Disadvantage on Perception"]}]},
					timeline: {journeyName: "Road to Waterdeep",
						currentDayIndex: 1,
						days: [{dayNumber: 1, weather: "rain", pace: "normal", riskRollResults: [], rmEnd: 1, suppliesConsumed: {}, suppliesGained: {Rations: 2}}]},
				})}],
			ex: [],
		},
	},
};

/* (b) Three panels: a whole panel, a tab of a tabbed panel and an exiled panel. */
const THREE = {
	mv: 1,
	sla: "1",
	sls: {
		1: {
			n: "Session 4",
			ps: [
				{x: 0, y: 0, w: 1, h: 1, t: JT_PANEL, s: oldJourney("Road to Waterdeep")},
				{x: 1, y: 0, w: 1, h: 1, t: 10, s: {}, a: [{t: 10, s: {}}, {t: JT_PANEL, s: oldJourney("Misty Vale", {timeline: {journeyName: "Misty Vale", currentDayIndex: 2,
					days: [{dayNumber: 1}, {dayNumber: 2, riskRollResults: [{segment: "Ford", range: "intense", total: 12}]}]}}), r: "Vale trip"}], b: 0},
			],
			ex: [{x: 0, y: 1, w: 1, h: 1, t: JT_PANEL, s: oldJourney("Sunken Pass")}],
		},
	},
};

const restored = () => {
	const manual = [{id: "m1", name: "Pine", level: 6, journeyActions: 1, skillBonuses: {stealth: 5}}];
	const trip = (name: string) => {
		const engine = new JourneyEngine();
		engine.setPlayers(manual.map(mapManual), {source: "manual"});
		engine.setJourneyName(name);
		engine.startDay();
		engine.rollRisk(0, 6);
		engine.advance();
		return engine.s;
	};
	return {
		[INDEX]: {ids: [{id: "main", name: "First ford"}, {id: "east", name: "East road"}], current: "east"},
		[JT]: trip("First ford"),
		[`${JT}.east`]: trip("East road"),
		[MANUAL]: manual,
	};
};

const boot = async (page: Page, save: unknown, dump: Record<string, unknown> = {}, query = "") => {
	await page.goto("/index.html");
	await restore(page, {...dump, [DM_KEY]: save});
	await page.goto(`/journeytracker.html${query}`);
	await new JourneyRollsPage(page).expectRole("editor");
};

const get = (page: Page, key: string) => page.evaluate(k => (globalThis as Win).StorageUtil.pGet(k), key);
const dmSaveText = async (page: Page) => JSON.stringify(await get(page, DM_KEY));
const indexIds = async (page: Page) => ((await get(page, INDEX)) as {ids: {id: string, name: string}[]} | null)?.ids ?? [];
const expectSelected = async (page: Page, id = "east") => {
	await expect(page).toHaveURL(new RegExp(`\\?journey=${id}$`));
	await expect(fk(page, "journey-btn")).toContainText(id === "east" ? "East road" : "First ford");
	await expect(page.locator("#board-h")).toContainText("Midday");
	await expect(fk(page, "rail-0")).toContainText("Moderate 6");
	expect(await get(page, INDEX)).toMatchObject({current: id});
};

const setNight = (page: Page, night: boolean) => page.evaluate(async n => {
	const cl = document.documentElement.classList;
	if (n) cl.add("ve-night-mode", "ve-night-mode--standard");
	else cl.remove("ve-night-mode", "ve-night-mode--standard");
	await new Promise(r => setTimeout(r, 700));
}, night);

/* Dev checkouts have no sw-injector.js. */
const watchErrors = (page: Page) => {
	const errors: string[] = [];
	page.on("console", m => {
		if (m.type() !== "error") return;
		if (m.location().url.endsWith("/sw-injector.js") && /404|Failed to load resource/i.test(m.text())) return;
		errors.push(m.text());
	});
	page.on("pageerror", err => errors.push(err.message));
	return errors;
};

const importFromSwitcher = async (page: Page) => {
	await page.locator("[data-fk='journey-btn']").click();
	await page.locator("[data-fk='jr-dm-import']").click();
};

test.describe("Journey Tracker — import from the DM Screen", () => {
	test.beforeEach(async ({context}) => {
		await context.route("**/homebrew/index.json", route => route.fulfill({json: {toImport: []}}));
		await context.addInitScript(() => localStorage.setItem("jt-help-seen", "1"));
	});

	test("restored trip survives decline, review, import, Undo, reload and handoff; only Open switches IDs", async ({page, context}) => {
		const dump = restored();
		const a = new JourneyRollsPage(page);
		const b = new JourneyRollsPage(await context.newPage());
		const errors = [watchErrors(page), watchErrors(b.page)];
		await boot(page, ONE, dump);
		await expect(a.fk("imp-review")).toBeVisible();
		await expectSelected(page);
		expect(await get(page, INDEX)).toEqual(dump[INDEX]);
		expect(await get(page, RECORD)).toBeNull();
		expect(await get(page, MANUAL)).toEqual(dump[MANUAL]);
		expect(await get(page, `${JT}.east`)).toEqual(dump[`${JT}.east`]);
		await page.reload();
		await a.fk("imp-later").press("Enter");
		await expect.poll(() => get(page, RECORD)).toEqual({offered: true, imported: {}});
		expect(await get(page, `${JT}.east`)).toEqual(dump[`${JT}.east`]);
		await expectSelected(page);
		await page.reload();
		await a.expectRole("editor");
		await expect(a.fk("imp-review")).toHaveCount(0);
		await a.fk("pace-slow").click();
		await expect.poll(() => get(page, `${JT}.east`)).toMatchObject({pace: "slow"});
		const edited = await get(page, `${JT}.east`);
		await importFromSwitcher(page);
		await expect(page.locator(".imp__effect")).toContainText("Your current journey will stay open.");
		await expect(page.locator(".imp__effect")).toContainText("Session 4 · panel 1: Ann, Bo");
		await a.fk("imp-go").click();
		const open = page.getByRole("button", {name: /Open imported journey: Road to Waterdeep/});
		await expect(open).toBeFocused();
		await expectSelected(page);
		expect(await get(page, `${JT}.east`)).toEqual(edited);
		const id = (await indexIds(page))[2].id;
		expect(await get(page, RECORD)).toEqual({offered: true, imported: {"sls/1/ps/0": id}});
		expect(await get(page, MANUAL)).toEqual([dump[MANUAL][0], expect.objectContaining({name: "Ann"}), expect.objectContaining({name: "Bo"})]);
		await expect(a.fk("sync-btn")).toContainText("Manual party · 3");
		await a.fk("undo-btn").click();
		await expect.poll(() => get(page, `${JT}.east`)).toMatchObject({pace: "normal"});
		await page.reload();
		await a.expectRole("editor");
		await expectSelected(page);
		await b.page.goto("/journeytracker.html");
		await b.expectRole("viewer");
		await b.fk("takeover").click();
		await a.fk("allow-takeover").click();
		await b.expectRole("editor");
		await a.expectRole("viewer");
		await expectSelected(b.page);
		await expect(b.fk("imp-review")).toHaveCount(0);
		await b.fk("journey-btn").click();
		await b.fk(`jr-go-${id}`).click();
		await expect(b.fk("journey-btn")).toContainText("Road to Waterdeep");
		expect(await get(page, `${JT}.east`)).toMatchObject({segments: dump[`${JT}.east`].segments});
		expect(await get(page, JT)).toEqual(dump[JT]);
		expect(await dmSaveText(page)).toBe(JSON.stringify(ONE));
		expect(errors.flat()).toEqual([]);
	});

	test("an explicit deep link wins; namesake reports open the chosen source, not the first name match", async ({page}) => {
		const dump = restored();
		const save = {ps: [ONE.sls[1].ps[0], {t: JT_PANEL, s: oldJourney("Road to Waterdeep")}]};
		await boot(page, save, dump, "?journey=main");
		await expect(fk(page, "imp-review")).toBeVisible();
		await expectSelected(page, "main");
		await page.setViewportSize({width: 320, height: 844});
		const a = new JourneyRollsPage(page);
		await a.enlargeText();
		await a.expectFits();
		await fk(page, "imp-review").click();
		await expect(page.locator(".imp__item")).toHaveCount(2);
		await a.expectFits();
		await fk(page, "imp-go").click();
		const links = page.getByRole("button", {name: /^Open imported journey: Road to Waterdeep/});
		await expect(links).toHaveCount(2);
		await a.expectFits();
		await page.setViewportSize({width: 1280, height: 900});
		await expectSelected(page, "main");
		const ids = await indexIds(page);
		await page.getByRole("button", {name: /Open imported journey: .*panel 2 · Day 1/}).press("Enter");
		await expect(page).toHaveURL(new RegExp(`journey=${ids[3].id}$`));
		await expect(page.getByRole("heading", {name: "Dawn · Day 1"})).toBeVisible();
		expect(await get(page, INDEX)).toMatchObject({current: ids[3].id});
		expect(await get(page, `${JT}.${ids[2].id}`)).toMatchObject({day: 2});
		expect(await get(page, JT)).toEqual(dump[JT]);
		expect(await dmSaveText(page)).toBe(JSON.stringify(save));
	});

	test("a missing explicit ID requires recovery and an unsupported browser never consumes the offer", async ({page}) => {
		const dump = restored();
		await page.goto("/index.html");
		await restore(page, {...dump, [DM_KEY]: ONE});
		await page.goto("/journeytracker.html?journey=gone");
		await expect(fk(page, "open-current")).toBeVisible();
		await expect(page.locator(".imp-offer")).toHaveCount(0);
		const a = new JourneyRollsPage(page);
		await a.disableLocks();
		await a.fk("open-current").click();
		await a.expectRole("unavailable");
		await expectSelected(page);
		await expect(page.locator(".imp-offer, dialog.imp")).toHaveCount(0);
		expect(await get(page, RECORD)).toBeNull();
		expect(await get(page, INDEX)).toEqual(dump[INDEX]);
	});

	test("a newly published live party invalidates manual consent and a fresh review keeps manual heroes unchanged", async ({page, context}) => {
		const manual = defaultManualParty();
		await boot(page, ONE, {[MANUAL]: manual});
		await fk(page, "imp-review").click();
		await expect(page.locator(".imp__effect")).toContainText("shared manual party");
		const pt = await context.newPage();
		await openTracker(pt, {chars: [{id: "p1", name: "Ann"}]});
		await flush(pt);
		await expect(fk(page, "sync-btn")).toContainText("Live party · 1");
		await fk(page, "imp-go").click();
		await expect(page.locator(".imp-offer")).toContainText("party changed");
		expect(await get(page, RECORD)).toBeNull();
		await fk(page, "imp-retry").click();
		await expect(page.locator(".imp__effect")).toContainText("Uses the live party");
		await fk(page, "imp-go").click();
		await expect(page.locator(".imp-report")).toBeVisible();
		expect(await get(page, MANUAL)).toEqual(manual);
		expect(await get(page, JT)).toMatchObject({party: {source: "roster"}});
	});

	test("a viewer cannot import; a pending picker blocks takeover and the new editor rediscovers the offer", async ({page, context}) => {
		const a = new JourneyRollsPage(page);
		const b = new JourneyRollsPage(await context.newPage());
		await boot(page, ONE, restored());
		await b.page.goto("/journeytracker.html");
		await b.expectRole("viewer");
		await expect(b.fk("imp-review")).toHaveCount(0);
		await b.fk("journey-btn").click();
		await expect(b.fk("jr-dm-import")).toBeDisabled();
		await b.page.keyboard.press("Escape");
		await a.fk("imp-review").click();
		await b.fk("takeover").click();
		await expect(b.status).toContainText("Finish or cancel");
		await expect(a.fk("imp-go")).toBeVisible();
		expect(await get(page, RECORD)).toBeNull();
		await page.reload();
		await a.expectRole("editor");
		await b.fk("takeover").click();
		await a.fk("allow-takeover").click();
		await b.expectRole("editor");
		await a.expectRole("viewer");
		await expect(b.fk("imp-review")).toBeVisible();
		await expect(a.fk("imp-review")).toHaveCount(0);
		await expectSelected(b.page);
		expect(await get(page, RECORD)).toBeNull();
	});

	test("two simultaneous reviews in different editors cannot duplicate a source or change the other selection", async ({page, context}) => {
		await boot(page, ONE, restored());
		const other = await context.newPage();
		await other.goto("/journeytracker.html?journey=main");
		await new JourneyRollsPage(other).expectRole("editor");
		for (const p of [page, other]) {
			await fk(p, "imp-review").click();
			await expect(fk(p, "imp-go")).toBeVisible();
		}
		await fk(page, "imp-go").click();
		await expect(page.locator(".imp-report")).toBeVisible();
		await fk(other, "imp-go").click();
		await expect(fk(other, "imp-retry")).toBeVisible();
		await fk(other, "imp-retry").click();
		await expect(other.locator(".next__notice")).toContainText("already here");
		await expectSelected(other, "main");
		await expect(page).toHaveURL(/\?journey=east$/);
		expect(await indexIds(page)).toHaveLength(3);
	});

	test("source, party and storage failures require a new review, never a false success or decline", async ({page}) => {
		const a = new JourneyRollsPage(page);
		const dump = restored();
		await boot(page, ONE, dump);
		await a.failNextRead(DM_KEY);
		await a.fk("imp-review").click();
		await expect(page.locator(".imp-offer")).toContainText("Read interrupted");
		await a.fk("imp-retry").click();
		await expect(a.fk("imp-go")).toBeVisible();
		// Same source path, title and day. Only the underlying roll context changes.
		const replaced = structuredClone(ONE);
		replaced.sls[1].ps[0].s.riskModifier = 7;
		await a.replaceImportInput(DM_KEY, replaced);
		await a.fk("imp-go").click();
		await expect(page.locator(".imp-offer")).toContainText("DM Screen journey changed");
		await a.fk("imp-retry").click();
		await expect(page.locator(".imp__item")).toContainText("Road to Waterdeep");
		const changed = [{...dump[MANUAL][0], name: "Elm"}];
		await a.replaceImportInput(MANUAL, changed);
		await a.fk("imp-go").click();
		await expect(a.fk("imp-retry")).toBeVisible();
		await a.fk("imp-retry").click();
		await expect(a.fk("imp-go")).toBeVisible();
		await a.failNextImportWrite();
		await a.fk("imp-go").click();
		await expect(page.locator(".imp-offer")).toContainText("No space for import");
		await expect(page.locator(".imp-report")).toHaveCount(0);
		await expectSelected(page);
		expect(await get(page, INDEX)).toEqual(dump[INDEX]);
		expect(await get(page, MANUAL)).toEqual(changed);
		expect(await get(page, RECORD)).toBeNull();
		await a.failNextImportWrite();
		await a.fk("imp-later").click();
		await expect(page.locator(".imp-offer")).toContainText("Could not save");
		expect(await get(page, RECORD)).toBeNull();
		await a.fk("imp-retry").click();
		await expect.poll(() => get(page, RECORD)).toEqual({offered: true, imported: {}});
		expect(await dmSaveText(page)).toBe(JSON.stringify(replaced));
	});

	test("a delayed offer preserves unfinished input; starting play rules out initial-slot reuse", async ({page}) => {
		const a = new JourneyRollsPage(page);
		const hold = await a.holdImportDiscovery();
		await boot(page, ONE);
		await hold.started;
		await a.fk("dawn-route").fill("North trail");
		hold.release();
		await expect(a.fk("imp-review")).toBeVisible();
		await expect(a.fk("dawn-route")).toBeFocused();
		await expect(a.fk("dawn-route")).toHaveValue("North trail");
		await a.fk("dawn-route").press("Enter");
		await a.fk("next-btn").click();
		await expect(page.locator("#board-h")).toContainText("Morning");
		await a.fk("imp-review").click();
		await expect(page.locator(".imp__effect")).toContainText("Existing heroes stay");
		await a.fk("imp-go").click();
		await expect(page.locator(".imp-report")).toBeVisible();
		await expect(page.locator("#board-h")).toContainText("Morning");
		expect(await get(page, JT)).toMatchObject({dawn: {route: "North trail"}, phase: "journey"});
		expect(await indexIds(page)).toHaveLength(2);
	});

	test("no usable panel is not a decline; a saved blank is not an unused slot", async ({page}) => {
		const blank = createJourneyState();
		await boot(page, {ps: [{t: JT_PANEL, s: {}}]}, {[JT]: blank});
		await importFromSwitcher(page);
		await expect(page.locator(".next__notice")).toContainText("no Journey Tracker journeys");
		await expect(page.locator(".imp-offer, dialog.imp")).toHaveCount(0);
		expect(await get(page, RECORD)).toBeNull();
		await new JourneyRollsPage(page).replaceImportInput(DM_KEY, ONE);
		await page.goto("/journeytracker.html");
		await fk(page, "imp-review").click();
		await fk(page, "imp-go").click();
		await expect(page.locator(".imp-report")).toBeVisible();
		expect(await get(page, JT)).toEqual(blank);
		expect(await indexIds(page)).toHaveLength(2);
	});

	test("Dawn labels only the real example party and Setup returns focus on narrow and wide screens", async ({page}) => {
		const a = new JourneyRollsPage(page);
		await page.goto("/journeytracker.html");
		await a.expectRole("editor");
		for (const width of [1280, 900, 899, 390, 360, 320]) {
			await page.setViewportSize({width, height: 844});
			await expect(page.locator(".flow")).toContainText("Example party · 4 heroes");
			await expect(a.fk("dawn-setup")).toBeInViewport();
			await expect(a.fk("next-btn")).toBeInViewport();
			await a.expectFits();
		}
		await a.enlargeText();
		await a.expectFits();
		await a.fk("dawn-setup").press("Enter");
		await expect(a.fk("drawer-close")).toBeFocused();
		await page.keyboard.press("Escape");
		await expect(a.fk("dawn-setup")).toBeFocused();
		await a.fk("dawn-setup").press("Enter");
		await a.fk("set-p-lvl-m1").fill("3");
		await a.fk("set-p-lvl-m1").press("Tab");
		await expect(a.fk("dawn-setup")).toHaveCount(0);
		await page.keyboard.press("Escape");
		await expect(a.fk("open-setup")).toBeFocused();
		await page.reload();
		await a.expectRole("editor");
		await expect(page.locator(".flow")).not.toContainText("Example party");
		await page.keyboard.press("n");
		await expect(page.locator("#board-h")).toContainText("Morning");
		expect(await get(page, RECORD)).toBeNull();
	});

	test("one old journey needs consent, fills only the unused first slot and is not imported twice", async ({page}) => {
		const errors = watchErrors(page);
		await boot(page, ONE);
		const before = JSON.stringify(ONE);

		await expect(fk(page, "imp-review")).toBeVisible();
		await expect(page.locator("dialog.imp")).toHaveCount(0);
		await expect(fk(page, "next-btn")).toBeEnabled();
		expect(await get(page, RECORD)).toBeNull();
		expect(await get(page, JT)).toBeNull();
		expect(await get(page, MANUAL)).toBeNull();
		await fk(page, "imp-review").press("Enter");
		await expect(page.locator(".imp__meta")).toHaveText("Session 4 · panel 1 · Day 2, 1 day done");
		await expect(page.locator(".imp__effect")).toContainText("replace the example party");
		await expect(page.locator(".imp__effect")).toContainText("Ann, Bo");
		await fk(page, "imp-go").press("Enter");
		const report = page.locator(".imp-report");
		await expect(report).toContainText("Imported “Road to Waterdeep” from the DM Screen.");
		await expect(report).toContainText("Your DM Screen save wasn't changed.");
		await expect(page.locator(".next__notice")).toContainText("Imported “Road to Waterdeep” from the DM Screen.");
		await expect(page.locator("dialog.imp")).toHaveCount(0);

		await report.locator("summary").click();
		const details = report.locator(".imp-report__list");
		await expect(details).toContainText("“Road to Waterdeep” came from Session 4 · panel 1 — Road to Waterdeep (Day 2).");
		await expect(details).toContainText("Added to the manual party: Ann, Bo.");
		await expect(details.locator(".imp-report__gap")).not.toHaveCount(0);

		/* Weather came across into the journey; the old heroes replaced the untouched default manual party. */
		const s = await get(page, JT) as {journeyName: string, day: number, weather: string, customWeather: {key: string, label: string}[], segments: {plannedWeather?: string}[], area: {weatherTable?: {weatherKey: string}[]}};
		expect(s.journeyName).toBe("Road to Waterdeep");
		expect(s.day).toBe(2);
		expect(s.customWeather.map(w => [w.key, w.label])).toEqual([["custom-ash", "Ashfall"]]);
		expect(s.weather).toBe("clear");
		expect(s.segments.map(sg => sg.plannedWeather ?? null)).toEqual([null, "custom-ash", "rain"]);
		expect(s.area.weatherTable?.map(r => r.weatherKey)).toEqual(["clear", "custom-ash"]);
		expect(((await get(page, `${JT}.manualParty`)) as {name: string}[]).map(p => p.name)).toEqual(["Ann", "Bo"]);
		/* The untouched first journey took the import's place: one journey, not a blank one plus the import. */
		expect(await indexIds(page)).toHaveLength(1);

		await page.screenshot({path: `${SHOT_DIR}/report-day.png`});
		await setNight(page, true);
		await page.screenshot({path: `${SHOT_DIR}/report-night.png`});
		await setNight(page, false);

		await fk(page, "pace-slow").click();
		await expect.poll(() => get(page, JT)).toMatchObject({journeyName: "Road to Waterdeep", day: 2, pace: "slow"});

		/* The offer was made: reloading doesn't import (or ask) again. */
		await page.reload();
		await page.locator("[data-fk='journey-btn']").waitFor();
		await expect(page.locator(".imp-report")).toHaveCount(0);
		expect(await indexIds(page)).toHaveLength(1);

		/* Running it again by hand brings nothing new. */
		await importFromSwitcher(page);
		await expect(page.locator(".next__notice")).toContainText("Everything from the DM Screen is already here.");
		expect(await indexIds(page)).toHaveLength(1);

		expect(await dmSaveText(page)).toBe(before);
		expect(errors).toEqual([]);
	});

	test("several journeys wait for review; Escape suppresses the offer, reruns offer only the rest", async ({page}) => {
		const errors = watchErrors(page);
		await boot(page, THREE);
		const before = JSON.stringify(THREE);

		const dlg = page.locator("dialog.imp");
		await expect(page.locator(".imp-offer")).toContainText("3 journeys");
		await expect(dlg).toHaveCount(0);
		await fk(page, "imp-review").click();
		await expect(dlg).toBeVisible();
		await expect(dlg.locator(".imp__item")).toHaveCount(3);
		await expect(dlg.locator(".imp__meta")).toHaveText([
			"Session 4 · panel 1 · Day 1",
			"Session 4 · panel 2 (tab 2) · Day 3, 2 days done",
			"Session 4 · exiled panel 1 · Day 1",
		]);
		/* Focus starts on the first choice and the dialog is modal. */
		await expect(dlg.locator(".imp__check").first()).toBeFocused();
		await expect(dlg.locator("[data-fk='imp-go']")).toHaveText("Import 3 journeys");

		await page.screenshot({path: `${SHOT_DIR}/picker-day.png`});
		await setNight(page, true);
		await page.screenshot({path: `${SHOT_DIR}/picker-night.png`});
		await setNight(page, false);

		/* Esc is "Not now": nothing imports, and the page won't ask again by itself. */
		await page.keyboard.press("Escape");
		await expect(dlg).toHaveCount(0);
		await expect.poll(() => get(page, RECORD)).toEqual({offered: true, imported: {}});
		await expect(fk(page, "journey-btn")).toBeFocused();
		expect((await indexIds(page)).length).toBeLessThanOrEqual(1);
		expect(((await get(page, JT)) as {journeyName?: string} | null)?.journeyName ?? "").toBe("");
		await page.reload();
		await page.locator("[data-fk='journey-btn']").waitFor();
		await expect(dlg).toHaveCount(0);
		await expect(page.locator(".imp-offer")).toHaveCount(0);

		/* Return without a deep link to the unused first slot. */
		await page.goto("/journeytracker.html");
		await importFromSwitcher(page);
		await expect(dlg.locator(".imp__item")).toHaveCount(3);
		await dlg.locator(".imp__item", {hasText: "Misty Vale"}).locator(".imp__check").uncheck();
		await expect(dlg.locator("[data-fk='imp-go']")).toHaveText("Import 2 journeys");
		await dlg.locator("[data-fk='imp-go']").click();
		await expect(dlg).toHaveCount(0);

		await expect(page.locator(".imp-report")).toContainText("Imported 2 journeys from the DM Screen.");
		expect((await indexIds(page)).map(j => j.name)).toEqual(["Road to Waterdeep", "Sunken Pass"]);
		/* The first imported journey is the one open. */
		await expect(page.locator("[data-fk='journey-btn']")).toContainText("Road to Waterdeep");

		/* A rerun brings over only the one left behind, without switching. */
		await importFromSwitcher(page);
		await expect(dlg.locator(".imp__item")).toHaveCount(1);
		await fk(page, "imp-go").click();
		await expect(dlg).toHaveCount(0);
		await expect(page.locator(".imp-report")).toContainText("Imported “Misty Vale” from the DM Screen.");
		expect((await indexIds(page)).map(j => j.name)).toEqual(["Road to Waterdeep", "Sunken Pass", "Misty Vale"]);
		await expect(fk(page, "journey-btn")).toContainText("Road to Waterdeep");
		await page.getByRole("button", {name: /Open imported journey: Misty Vale/}).click();
		await expect(page.locator("[data-fk='journey-btn']")).toContainText("Misty Vale");
		await expect(page.getByRole("heading", {name: "Dawn · Day 3"})).toBeVisible();
		await expect(page.getByRole("button", {name: "View yesterday"})).toHaveCount(0);
		await page.locator("[data-fk='open-timeline']").click();
		const day2 = page.locator(".tl__day").filter({hasText: "Ford"});
		await expect(day2).toContainText("Intense");
		await expect(day2).not.toContainText("Left flagged");
		await page.keyboard.press("Escape");

		await importFromSwitcher(page);
		await expect(page.locator(".next__notice")).toContainText("Everything from the DM Screen is already here.");
		await expect(dlg).toHaveCount(0);
		expect(await indexIds(page)).toHaveLength(3);

		expect(await dmSaveText(page)).toBe(before);
		expect(errors).toEqual([]);
	});
});
