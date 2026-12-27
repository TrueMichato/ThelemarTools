import {expect, test, type Page} from "@playwright/test";

/*
 * Journey Tracker page (journeytracker.html) — bringing journeys over from the DM Screen's old Journey Tracker panel.
 * One old journey imports on first load without asking, with a report banner; several open a picker. The DM Screen
 * save is only ever read (byte-identical afterwards), the offer is made once, and "Import from DM Screen…" in the
 * journey switcher brings over only what isn't here yet. Screenshots of the report and the picker, day and night.
 */

const SHOT_DIR = process.env.JT_IMPORT_SHOT_DIR || "test-results/journeytracker-dm-import";
const DM_KEY = "DMSCREEN_STORAGE";
const JT = "journeyTracker.v1";
const JT_PANEL = 23;

type Win = typeof globalThis & {
	StorageUtil: {
		pGet: (key: string) => Promise<unknown>;
		pSet: (key: string, value: unknown) => Promise<void>;
		pRemove: (key: string) => Promise<void>;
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

/** Fresh page whose DM Screen save is `save`, as if the Journey Tracker page had never been opened. */
const boot = async (page: Page, save: unknown) => {
	// The migration reads a saved DM Screen, not the site's optional remote books.
	await page.route("**/homebrew/index.json", route => route.fulfill({json: {toImport: []}}));
	await page.addInitScript(() => localStorage.setItem("jt-help-seen", "1"));
	await page.goto("/journeytracker.html");
	await page.locator("[data-fk='journey-btn']").waitFor();
	/* The first, empty load makes the (empty) offer; wait for it so it can't race the seed below. */
	await expect.poll(() => page.evaluate(k => (globalThis as Win).StorageUtil.pGet(k), `${JT}.dmImport`)).toBeTruthy();
	await page.evaluate(async ({save, dmKey, jt}) => {
		const S = (globalThis as Win).StorageUtil;
		await S.pSet(dmKey, save);
		for (const k of [`${jt}.dmImport`, `${jt}.index`, jt, `${jt}.manualParty`]) await S.pRemove(k);
	}, {save, dmKey: DM_KEY, jt: JT});
	await page.reload();
	await page.locator("[data-fk='journey-btn']").waitFor();
};

const get = (page: Page, key: string) => page.evaluate(k => (globalThis as Win).StorageUtil.pGet(k), key);
const dmSaveText = async (page: Page) => JSON.stringify(await get(page, DM_KEY));
const indexIds = async (page: Page) => ((await get(page, `${JT}.index`)) as {ids: {id: string, name: string}[]} | null)?.ids ?? [];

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
	test("one old journey imports silently, reports where it came from, and is not imported twice", async ({page}) => {
		const errors = watchErrors(page);
		await boot(page, ONE);
		const before = JSON.stringify(ONE);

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

		await page.screenshot({path: `${SHOT_DIR}/silent-day.png`});
		await setNight(page, true);
		await page.screenshot({path: `${SHOT_DIR}/silent-night.png`});
		await setNight(page, false);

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

	test("several old journeys open a picker; the chosen ones import, reruns offer only the rest", async ({page}) => {
		const errors = watchErrors(page);
		await boot(page, THREE);
		const before = JSON.stringify(THREE);

		const dlg = page.locator("dialog.imp");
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
		expect((await indexIds(page)).length).toBeLessThanOrEqual(1);
		expect(((await get(page, JT)) as {journeyName?: string} | null)?.journeyName ?? "").toBe("");
		await page.reload();
		await page.locator("[data-fk='journey-btn']").waitFor();
		await expect(dlg).toHaveCount(0);

		/* "Import from DM Screen…" asks again; import two of the three. */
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

		/* A rerun brings over only the one left behind — just one, so it comes straight across. */
		await importFromSwitcher(page);
		await expect(dlg).toHaveCount(0);
		await expect(page.locator(".imp-report")).toContainText("Imported “Misty Vale” from the DM Screen.");
		expect((await indexIds(page)).map(j => j.name)).toEqual(["Road to Waterdeep", "Sunken Pass", "Misty Vale"]);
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
