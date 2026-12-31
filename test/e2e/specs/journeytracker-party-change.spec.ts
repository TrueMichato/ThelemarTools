import {expect, test} from "@playwright/test";
import {JourneyRollsPage} from "../pages/JourneyRollsPage";
import {backup, closeMorning, damage, fk, holdJourneyWrite, journeyPlayer, JT, openJourney, openLegacyPair, readJourney, replacePartyOutOfBand} from "../utils/partyJourney";
import {openTracker, PT_STORAGE, seed, watchErrors} from "../utils/partyTracker";

test.beforeEach(async ({context}) => {
	await context.route("**/homebrew/index.json", route => route.fulfill({json: {toImport: []}}));
});

test("Setup stays editable while a manual write is pending and the next edit includes the first", async ({page}) => {
	await openJourney(page);
	await fk(page, "next-btn").click();
	const finish = await holdJourneyWrite(page, "manualParty");
	await fk(page, "open-setup").click();
	await fk(page, "set-p-name-m1").fill("Finch");
	await fk(page, "set-p-name-m1").press("Tab");
	await expect(page.getByText(/Saving manual party/)).toBeVisible();
	await fk(page, "set-p-name-m2").fill("Hazel");
	await fk(page, "set-p-name-m2").press("Tab");
	await page.keyboard.press("Escape");
	await expect(fk(page, "tok-m1-0")).toContainText("Hero 1");
	await expect(fk(page, "tok-m2-0")).toContainText("Hero 2");
	finish(null);
	await expect(fk(page, "tok-m2-0")).toContainText("Hazel");
	await page.reload();
	await expect(fk(page, "tok-m1-0")).toContainText("Finch");
	await expect(fk(page, "tok-m2-0")).toContainText("Hazel");
});

test("manual removal stays off the board until saved; rejected writes keep the draft for retry", async ({page}) => {
	const errors = watchErrors(page);
	await openJourney(page);
	await fk(page, "next-btn").click();
	const finish = await holdJourneyWrite(page, "manualParty");
	await fk(page, "open-setup").click();
	await fk(page, "set-p-del-m4").click();
	await expect(page.getByText(/Saving manual party/)).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(fk(page, "tok-m4-0")).toBeVisible();
	await expect(page.getByText(/Removed Hero 4/)).toHaveCount(0);
	finish("No space left");
	await expect(page.getByRole("alert").filter({hasText: "Manual party not saved"})).toContainText("No space left");
	await expect(fk(page, "tok-m4-0")).toBeVisible();
	await expect(page.getByText(/Removed Hero 4/)).toHaveCount(0);
	await fk(page, "manual-retry").click();
	await expect(fk(page, "sync-btn")).toContainText("Manual party · 3");
	await page.reload();
	await expect(fk(page, "sync-btn")).toContainText("Manual party · 3");
	await expect(fk(page, "tok-m4-0")).toHaveCount(0);
	expect(errors).toEqual([]);
});

test("display names stay off the board after a failed save and persist on retry", async ({page}) => {
	const errors = watchErrors(page);
	await openJourney(page);
	await fk(page, "next-btn").click();
	const finish = await holdJourneyWrite(page, "displayNames");
	await fk(page, "open-setup").click();
	await fk(page, "set-p-display-m1").fill("Finch");
	await fk(page, "set-p-display-m1").press("Tab");
	await expect(page.getByText(/Saving display names/)).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(fk(page, "tok-m1-0")).toContainText("Hero 1");
	finish("No space left");
	await expect(page.getByRole("alert").filter({hasText: "Display name not saved"})).toContainText("No space left");
	await expect(fk(page, "tok-m1-0")).toContainText("Hero 1");
	await fk(page, "display-retry").click();
	await expect(fk(page, "tok-m1-0")).toContainText("Finch");
	await page.reload();
	await expect(fk(page, "tok-m1-0")).toContainText("Finch");
	expect(errors).toEqual([]);
});

test("old Risk checkpoints show the linked heroes and saved nicknames before and after moving on", async ({page: pt, context}) => {
	const page = await context.newPage();
	const risk = {by: "typed", d12: 7, rm: 3, total: 10, range: "intense"};
	await openLegacyPair(pt, {
		[JT]: {
			v: 1, day: 2, phase: "journey", cursor: 0, pace: "slow", weather: "clear", party: {source: "roster"},
			area: {baseDc: 15, segmentNames: ["Morning"], riskRanges: {mild: {min: 1, max: 1}, moderate: {min: 2, max: 6}, intense: {min: 7, max: 99}}},
			segments: [{
				name: "Morning", status: "active", cond: {pace: "slow", weather: "clear"}, risk, encounterResolved: false,
				slots: {rowan: [{activity: "scout", total: 20}], mira: [{activity: "entertain", total: 17}]},
				stealth: {on: true, rolls: {rowan: 18, mira: 11}},
			}],
		},
		[`${JT}.displayNames`]: {"roster:mira": "Finch"},
	});
	await openJourney(page);
	const expectCheckpoint = async () => {
		await expect(fk(page, "tok-rowan-0")).toContainText("Rowan");
		await expect(fk(page, "tok-mira-0")).toHaveAccessibleName(/^Finch, on Entertain/);
		await expect(page.getByText(/Party stealth · DC and party size unknown/)).toContainText("Rowan: 18 · Finch: 11");
		const jt = new JourneyRollsPage(page);
		await jt.checkWhy(/Rowan.*DC unknown.*Recorded total 20.*Roll details not recorded/, "rp-slot:0:rowan:0");
		await expect(page.locator(".banner--warn")).toHaveCount(0);
		await expect(page.locator(".rres__f")).toHaveText("d12 7 + Risk 3 · typed");
	};
	await expectCheckpoint();
	await expect(fk(page, "enc-resolve")).toBeVisible();
	const ledger = page.locator("#ledger-body");
	await expect(ledger).toBeVisible();
	await expect(ledger).toContainText("Finch · Entertain (always)");
	const note = ledger.getByText(/Incomplete history/);
	await expect(note).toBeHidden();
	await ledger.getByLabel("Saved Risk details for Morning").press("Enter");
	await expect(note).toBeVisible();
	await expect(note).toContainText("Risk reconciled to the saved roll");
	await fk(page, "next-alt").click();
	await expect.poll(() => readJourney(page)).toMatchObject({phase: "camp", segments: [{risk, encounterResolved: false}]});
	await page.reload();
	await fk(page, "rail-0").click();
	await expectCheckpoint();
	await fk(page, "reopen").click();
	await expect(page.getByRole("dialog", {name: /Reopen · Morning/})).toContainText("Incomplete history");
	await expect(fk(page, "correct-total-rowan-0")).toHaveCount(0);
});

test("a legacy Risk roll missing its die still calls for review", async ({page: pt, context}) => {
	const page = await context.newPage();
	await openLegacyPair(pt, {
		[JT]: {
			v: 1, day: 2, phase: "journey", cursor: 0, pace: "normal", weather: "clear", party: {source: "roster", ids: ["rowan", "mira"]},
			area: {baseDc: 10, segmentNames: ["Morning"], riskRanges: {mild: {min: 1}, moderate: {min: 5}, intense: {min: 11}}},
			segments: [{name: "Morning", status: "active", cond: {pace: "normal", weather: "clear"}, risk: {total: 8, range: "moderate"}}],
		},
	});
	await openJourney(page);
	await expect(page.locator(".banner--warn")).toContainText("Incomplete history");
	await expect(page.locator(".rres__f")).toContainText("roll details unknown");
});

test("a live replacement during Stealth must roll before the group is final and stays in Reopen", async ({page: pt, context}) => {
	const page = await context.newPage();
	const jt = new JourneyRollsPage(page);
	await openLegacyPair(pt);
	await openJourney(page);
	await jt.fk("pace-slow").click();
	await jt.fk("next-btn").click();
	await jt.fk("beat-stealth").click();
	await jt.fk("stealth-yes").click();
	await jt.typeTotal(19);
	await expect.poll(async () => (await readJourney(page))?.segments[0]).toMatchObject({stealth: {rolls: {rowan: 19}}});
	await fk(pt, "open:rowan").click();
	await fk(pt, "dr-remove").click();
	await seed(pt, {chars: [{id: "ivy", name: "Ivy", hp: {current: 20, max: 20, temp: 0}}]});
	await expect(jt.fk("rp-stealth:0:ivy")).toBeVisible();
	await expect(jt.fk("rp-stealth:0:rowan")).toHaveCount(0);
	await jt.fk("rp-stealth:0:mira").click();
	await jt.typeTotal(14);
	await expect(jt.fk("beat-stealth")).toContainText("1 of 2 rolled");
	await expect(page.getByRole("status").filter({hasText: "1 still to roll"})).toBeVisible();
	await jt.fk("rp-stealth:0:ivy").click();
	await jt.typeTotal(11);
	await expect(jt.fk("beat-stealth")).toContainText("−2 Risk");
	await jt.fk("d12-in").fill("11");
	await jt.fk("d12-in").press("Enter");
	await jt.fk("next-btn").click();
	await jt.fk("rail-0").click();
	await expect(jt.fk("rp-stealth:0:rowan")).toHaveCount(0);
	await jt.fk("reopen").click();
	const dialog = page.getByRole("dialog", {name: /Morning/});
	await expect(dialog.getByRole("spinbutton", {name: /Stealth/})).toHaveCount(2);
	await expect(jt.fk("correct-stealth-mira")).toHaveValue("14");
	await jt.fk("correct-stealth-ivy").fill("4");
	await jt.fk("correct-submit").click();
	await expect(dialog).toContainText("Stealth · 2/2 pass · Critical success · −2 Risk");
	await expect(dialog).toContainText("Stealth · 1/2 pass · Success · −1 Risk");
});

test("a different live party waits through play, a journey switch and reload without replacing Morning", async ({page: pt, context}) => {
	const jt = await context.newPage();
	const errors = [watchErrors(pt), watchErrors(jt)];
	await openLegacyPair(pt);
	await openJourney(jt);
	await closeMorning(jt);
	await expect.poll(() => readJourney(jt)).toMatchObject({cursor: 1, party: {source: "roster", ids: ["rowan", "mira"]}});
	const before = await readJourney(jt);
	const saved = await backup(pt);
	const ivy = {id: "ivy", n: "Ivy", hp: {c: 20, m: 20, t: 0}};
	saved[PT_STORAGE].characters = [ivy];
	await pt.goto("/index.html");
	await replacePartyOutOfBand(pt, saved[PT_STORAGE]);
	await openTracker(pt);
	await expect(fk(jt, "sync-btn")).toContainText("Last known party · 2");
	const prompt = jt.getByRole("region", {name: "Party change"});
	await expect(prompt).toContainText("Ivy");
	await expect(fk(jt, "tok-rowan-0")).toBeVisible();
	expect(await journeyPlayer(jt, "Ivy")).toBeNull();
	expect(await readJourney(jt)).toEqual(before);
	await fk(jt, "party-keep").click();
	await expect(prompt).toHaveCount(0);
	await fk(jt, "next-btn").click();
	await expect(fk(jt, "tok-rowan-0")).toBeFocused();
	await jt.keyboard.press("Escape");

	await fk(jt, "journey-btn").click();
	await fk(jt, "jr-new").click();
	await expect(fk(jt, "sync-btn")).toContainText("Live party · 1");
	await expect(fk(jt, "dw-sup-rations")).toHaveAccessibleName(/1 needed/);
	await fk(jt, "next-btn").click();
	await expect(fk(jt, "tok-ivy-0")).toBeVisible();
	await fk(jt, "journey-btn").click();
	await fk(jt, "jr-go-main").click();
	await expect(prompt).toContainText("Journey paused");
	await jt.reload();
	await expect(prompt).toContainText("Journey paused");
	await expect(fk(jt, "next-btn")).toHaveCount(0);
	await jt.keyboard.press("n");
	await jt.keyboard.press("r");
	expect((await readJourney(jt))?.segments).toEqual(before?.segments);
	await fk(jt, "party-roster").click();
	await expect(fk(jt, "tok-ivy-0")).toBeVisible();
	await expect.poll(() => readJourney(jt)).toMatchObject({party: {source: "roster", ids: ["ivy"]}, cursor: 1});
	await jt.reload();
	await expect(fk(jt, "tok-ivy-0")).toBeVisible();
	await damage(pt, "ivy", 3);
	await expect.poll(async () => (await journeyPlayer(jt, "Ivy"))?.status.hp.current).toBe(17);
	await expect(fk(jt, "rail-0")).toContainText("Moderate 9");
	expect((await readJourney(jt))?.segments[0]).toEqual(before?.segments[0]);
	expect(errors.flat()).toEqual([]);
});

test("removing the last hero holds the phone board; manual fallback needs a decision after reload", async ({page: pt, context}) => {
	const jt = await context.newPage();
	const errors = [watchErrors(pt), watchErrors(jt)];
	const [id] = await openTracker(pt, {chars: [{name: "Reed"}]});
	await openJourney(jt);
	await jt.setViewportSize({width: 320, height: 844});
	await expect(fk(jt, "sync-btn")).toContainText("Live party · 1");
	await expect(fk(jt, "next-btn")).toBeInViewport();
	await fk(jt, "next-btn").click();
	await expect(fk(jt, `tok-${id}-0`)).toBeVisible();
	const before = await readJourney(jt);
	await fk(pt, `open:${id}`).click();
	await fk(pt, "dr-remove").click();
	const prompt = jt.getByRole("region", {name: "Party change"});
	await expect(prompt).toContainText("The live party is unavailable");
	await expect(prompt).toContainText("Hero 1, Hero 2, Hero 3, Hero 4");
	await expect(fk(jt, `tok-${id}-0`)).toBeVisible();
	await expect(fk(jt, "tok-m1-0")).toHaveCount(0);
	await expect(fk(jt, "next-btn")).toBeInViewport();
	expect(await readJourney(jt)).toEqual(before);
	await jt.reload();
	await expect(prompt).toContainText("Journey paused");
	await expect(fk(jt, "party-manual")).toBeInViewport();
	await fk(jt, "party-manual").click();
	await expect(fk(jt, "tok-m1-0")).toBeVisible();
	await expect.poll(() => readJourney(jt)).toMatchObject({party: {source: "manual", preferManual: true}});
	await jt.reload();
	await expect(fk(jt, "sync-btn")).toContainText("Manual party · 4");
	await expect(fk(jt, "next-btn")).toBeInViewport();
	expect(errors.flat()).toEqual([]);
});

test("a live arrival waits for a manual day's DM, including after keeping and editing the manual party", async ({page: jt, context}) => {
	const pt = await context.newPage();
	const errors = [watchErrors(pt), watchErrors(jt)];
	await openTracker(pt);
	await openJourney(jt);
	await fk(jt, "next-btn").click();
	await expect.poll(() => readJourney(jt)).toMatchObject({party: {source: "manual"}});
	const [id] = await seed(pt, {chars: [{name: "Cass"}]});
	await expect(fk(jt, "party-keep")).toHaveText("Keep manual party");
	await expect(fk(jt, "tok-m1-0")).toBeVisible();
	await fk(jt, "party-keep").click();
	await expect(fk(jt, "party-keep")).toHaveCount(0);
	await fk(jt, "open-setup").click();
	await fk(jt, "set-p-name-m1").fill("Finch");
	await fk(jt, "set-p-name-m1").press("Tab");
	await jt.keyboard.press("Escape");
	await expect(fk(jt, "tok-m1-0")).toContainText("Finch");
	await jt.reload();
	await expect(fk(jt, "tok-m1-0")).toContainText("Finch");
	await expect(fk(jt, "party-keep")).toHaveCount(0);
	await fk(jt, "sync-btn").click();
	await expect(jt.getByRole("dialog", {name: "Journey party"})).toContainText("Live in this browser: Cass");
	await fk(jt, "sync-roster").click();
	await expect(fk(jt, `tok-${id}-0`)).toBeVisible();
	await expect(fk(jt, "tok-m1-0")).toHaveCount(0);
	expect(errors.flat()).toEqual([]);
});
