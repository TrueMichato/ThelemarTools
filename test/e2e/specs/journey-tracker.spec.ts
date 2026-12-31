import {expect, test, type Locator, type Page} from "@playwright/test";
import {createJourneyState} from "../../../js/journeytracker/journeytracker-engine.js";
import {holdJourneyWrite, JT, readJourney, restore, warnsBeforeLeaving} from "../utils/partyJourney";

/*
 * Journey Tracker page (journeytracker.html) — one full day through the real UI, driven by the Next button the way a
 * DM would: Dawn (supplies + a rest stop) → Morning → rest stop → Midday → Afternoon → Camp (fire, guards, jobs) →
 * an Intense Night Risk at a chosen watch → each guard's Perception → step past the unresolved encounter → Day's end →
 * Day 2's Dawn. Asserts outcomes, not just presence: Risk moves and resets, typed d12 totals, the guard roll's
 * result, supplies dropping at day end, the timeline entry, and the theme + journey surviving a reload.
 *
 * Math.random is seeded so the tracker's own rolls (hero checks, guard Perception) are repeatable; every roll that an
 * assertion depends on is typed instead (d12 faces, the watch the event falls on).
 */

type Win = typeof globalThis & {StorageUtil: {pGet: (key: string) => Promise<unknown>}};

const fk = (page: Page, key: string): Locator => page.locator(`[data-fk='${key}']`);
const nextBtn = (page: Page) => fk(page, "next-btn");
const nextText = async (page: Page) => (await nextBtn(page).innerText()).replace(/\s+/g, " ");
const boardHead = (page: Page) => page.locator("#board-h");
const riskNow = (page: Page) => page.locator(".risk__num");
/** #jt-root's background once its 600ms colour fade has settled. */
const settledBg = (root: Locator) => root.evaluate(async el => {
	await Promise.all(el.getAnimations().map(a => a.finished.catch(() => null)));
	return getComputedStyle(el).backgroundColor;
});

/** Page errors and console errors, minus known noise. */
const watchErrors = (page: Page) => {
	const errs: string[] = [];
	const known = (msg: string) => /sw-injector|Failed to load resource/.test(msg)
		// GrimHollowPG24 itemMastery loader error — fixed by #414, which may not be on this branch yet.
		|| /GrimHollowPG24/.test(msg);
	page.on("pageerror", e => { if (!known(e.message)) errs.push(`pageerror: ${e.message}`); });
	page.on("console", m => { if (m.type() === "error" && !known(m.text())) errs.push(`console: ${m.text()}`); });
	return errs;
};

const boot = async (page: Page) => {
	await page.addInitScript(() => {
		localStorage.setItem("jt-help-seen", "1");
		let s = 7;
		Math.random = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
	});
	await page.goto("/journeytracker.html");
	await expect(nextBtn(page)).toBeVisible();
};

const prepareArchive = async (page: Page) => {
	await page.route("**/homebrew/index.json", route => route.fulfill({json: {toImport: []}}));
	await page.goto("/index.html");
};

/** Give every idle hero on the active board a job: click the hero token, then a job. */
const assignJobs = async (page: Page) => {
	const jobs = await page.locator("[data-fk^='add-']:visible").evaluateAll(els => els.map(e => (e as HTMLElement).dataset.fk!)
		.filter(k => !/custom|track|map/.test(k)));
	const toks = await page.locator("[data-fk^='tok-']:visible").evaluateAll(els => els.map(e => (e as HTMLElement).dataset.fk!));
	expect(jobs.length, "the board offers jobs").toBeGreaterThan(0);
	for (const [i, tok] of toks.entries()) {
		const t = fk(page, tok);
		if (!await t.isVisible()) continue;
		await t.click();
		await fk(page, jobs[i % jobs.length]).click();
	}
};

const setSupply = async (page: Page, id: string, n: number) => {
	await fk(page, `dw-sup-${id}`).click();
	await fk(page, "sup-in").fill(String(n));
	await fk(page, "sup-in").press("Enter");
	await fk(page, "pop-done").click();
};

const typeD12 = async (page: Page, face: number) => {
	await fk(page, "d12-in").fill(String(face));
	await fk(page, "d12-in").press("Enter");
};

/** Press Next through the current travel segment until its Risk roll is due, assigning jobs on the way. */
const toRiskRoll = async (page: Page) => {
	for (let n = 0; n < 20; n++) {
		const t = await nextText(page);
		if (/^Roll Risk/.test(t)) return;
		if (/idle hero/.test(t)) await assignJobs(page);
		else await nextBtn(page).click();
	}
	throw new Error(`Risk roll never came due (Next: "${await nextText(page)}")`);
};

/** Nudge Risk up (with the Adjust Risk control) until a typed d12 of 12 lands Intense, whatever the job rolls did. */
const riskForIntense = async (page: Page) => {
	for (let n = 0; n < 6 && 12 + Number(await riskNow(page).getAttribute("data-risk")) < 11; n++) {
		const r = await riskNow(page).getAttribute("data-risk");
		await fk(page, "adj-up").click();
		await expect(riskNow(page)).not.toHaveAttribute("data-risk", r!);
	}
};

test("custom weather inherits a rules template and preferred names survive reload", async ({page}) => {
	const errs = watchErrors(page);
	await page.setViewportSize({width: 390, height: 844});
	await boot(page);
	await fk(page, "open-setup").click();
	await fk(page, "set-cw-new").click();
	await fk(page, "set-cw-template").selectOption("acidRain");
	await expect(fk(page, "set-cw-label")).toHaveValue("Acid Rain");
	await fk(page, "set-cw-label").fill("Green Rain");
	await fk(page, "set-cw-save").click();
	await fk(page, "set-p-display-m1").fill("Silver");
	await fk(page, "set-p-display-m1").press("Tab");
	await page.keyboard.press("Escape");
	await expect.poll(() => warnsBeforeLeaving(page)).toBe(false);
	const finish = await holdJourneyWrite(page);
	await fk(page, "dw-wx").selectOption({label: "🌧️ Green Rain · Extreme"});
	await expect(page.locator("#dw-wx-h").locator("..")).toContainText(/Campfire DC \+2.*1d6 acid damage/);
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
	const weather = await fk(page, "dw-wx").inputValue();
	expect(await warnsBeforeLeaving(page)).toBe(true);
	finish(null);
	await expect.poll(() => readJourney(page)).toMatchObject({weather});
	await expect.poll(() => warnsBeforeLeaving(page)).toBe(false);
	await page.reload();
	await nextBtn(page).click();
	await expect(fk(page, "tok-m1-0")).toContainText("Silver");
	await expect(page.locator(".boardhead")).toContainText("Green Rain · Extreme");
	expect(errs).toEqual([]);
});

test.describe("Journey Tracker — a full day", () => {
	test("Dawn never infers unfinished encounters from an older day or an Intense roll", async ({page}) => {
		await prepareArchive(page);
		const older = {day: 1, segments: [], rmEnd: 0, encounters: 1, unresolved: [{where: "Old ford"}]};
		const yesterday = {day: 2, segments: [{name: "Morning", range: "intense", total: 12}], rmEnd: 0, encounters: 1};
		for (const timeline of [[older], [older, yesterday], [older, {...yesterday, unresolved: []}]]) {
			if (page.url().includes("journeytracker.html")) await page.goto("/index.html");
			await restore(page, {[JT]: {...createJourneyState(), day: 3, timeline}});
			await page.goto("/journeytracker.html");
			await expect(page.getByRole("heading", {name: "Dawn · Day 3"})).toBeVisible();
			await expect(page.getByRole("button", {name: "View yesterday"})).toHaveCount(0);
			await expect(page.locator(".dawn")).not.toContainText("unfinished");
			await fk(page, "open-timeline").click();
			await expect(page.locator(".tl__day")).toHaveCount(timeline.length);
			await expect(page.locator(".tl__day").last()).toContainText("Left flagged: Old ford");
		}
	});

	test("dawn → travel + rest stop → camp → Intense night → day end → next dawn", async ({page}) => {
		test.setTimeout(120_000);
		const errs = watchErrors(page);
		await boot(page);

		/* ---- Dawn: stock supplies and add a rest stop after the Morning. ---- */
		await expect(page.getByRole("heading", {name: /Dawn · Day 1/i})).toBeVisible();
		const yesterday = page.getByRole("button", {name: "View yesterday"});
		await expect(yesterday).toHaveCount(0);
		await setSupply(page, "rations", 10);
		await setSupply(page, "water", 10);
		await expect(page.locator("tr", {has: fk(page, "dw-sup-rations")})).toContainText("10");
		await fk(page, "dw-rest-1").click();
		await expect(page.locator(".rail")).toContainText(/Rest/);

		await nextBtn(page).click(); // Start the day
		await expect(boardHead(page)).toHaveText(/Morning/);

		/* ---- Morning: jobs, rolls, then a manual Risk nudge and a typed d12. ---- */
		await toRiskRoll(page);
		const r0 = Number(await riskNow(page).getAttribute("data-risk"));
		await fk(page, "adj-why").fill("Tracks of a big cat");
		await fk(page, "adj-up").click();
		await expect(riskNow(page)).toHaveAttribute("data-risk", String(r0 + 1));
		await typeD12(page, 1);
		const res = page.locator(".rres");
		await expect(res.locator(".rres__num")).toHaveText(String(1 + r0 + 1));
		await expect(res.locator(".rres__f")).toContainText("d12 1");
		await expect(res).toContainText("typed");

		/* ---- Rest stop: no Risk roll, then on to the Midday. ---- */
		await nextBtn(page).click();
		await expect(boardHead(page)).toHaveText(/Rest stop/);
		await expect(page.locator(".rroll__h")).toHaveText("No Risk roll here");
		await nextBtn(page).click();
		await expect(boardHead(page)).toHaveText(/Midday/);

		/* ---- Midday: an Intense roll, resolved — Risk resets to 0. ---- */
		await toRiskRoll(page);
		await riskForIntense(page);
		await typeD12(page, 12);
		await expect(res.locator(".rres__range")).toContainText("Intense");
		await fk(page, "enc-resolve").click();
		await expect(riskNow(page)).toHaveAttribute("data-risk", "0");
		await expect(page.locator(".enc-done")).toContainText("Risk reset to 0");
		await nextBtn(page).click();
		await expect(boardHead(page)).toHaveText(/Afternoon/);

		/* ---- Afternoon: a Quiet-or-Mild typed roll, then Camp. ---- */
		await toRiskRoll(page);
		await typeD12(page, 1);
		await expect(res.locator(".rres__num")).not.toHaveText("");
		await nextBtn(page).click();
		await expect(boardHead(page)).toHaveText(/Camp/);

		/* ---- Camp: a fire-builder, three guards, camp jobs, rolls. ---- */
		await expect(nextBtn(page)).toContainText("fire-builder");
		await fk(page, "fire-m2").click();
		for (const g of ["g-add-m1", "g-add-m2", "g-add-m3"]) await fk(page, g).click();
		await expect(page.locator(".watch")).toHaveCount(3);
		await toRiskRoll(page).catch(async () => { /* camp says "On to Night Risk" instead of "Roll Risk" */ });
		for (let n = 0; n < 20 && !await fk(page, "d12-in").isVisible(); n++) {
			if (/idle hero/.test(await nextText(page))) await assignJobs(page);
			else await nextBtn(page).click();
		}

		/* ---- Night Risk: a typed 12 is Intense; put it on watch 2. ---- */
		await riskForIntense(page);
		await typeD12(page, 12);
		await expect(res.locator(".rres__range")).toContainText("Intense");
		await expect(fk(page, "night-card")).toBeVisible();
		await fk(page, "shift-in").fill("2");
		await fk(page, "shift-in").press("Enter");
		await expect(fk(page, "night-card")).toContainText("watch 2 of 3");

		/* ---- The night: each guard rolls Perception in turn; their result replaces the DC pill. ---- */
		const watch1 = page.locator(".watch").nth(0);
		await expect(watch1.locator(".watch__res")).toContainText("Perception · DC");
		for (let n = 0; n < 6 && !/Encounter resolved/.test(await nextText(page)); n++) await nextBtn(page).click();
		await expect(watch1.locator(".watch__res")).not.toContainText("Perception · DC");
		await expect(watch1.locator(".watch__res")).toContainText(/initiative|surprised|Asleep/i);
		await expect(fk(page, "night-card")).toContainText(/party is (not )?surprised|initiative|asleep/i);

		/* ---- Step past the encounter: it stays flagged. ---- */
		await expect(fk(page, "next-alt")).toContainText("Step past");
		await fk(page, "next-alt").click();
		for (let n = 0; n < 8 && !/Start Day 2/.test(await nextText(page)); n++) await nextBtn(page).click();
		await expect(nextBtn(page)).toContainText("Start Day 2");

		/* ---- Day's end: the flag and the supplies the day will use (4 heroes × 1). ---- */
		await expect(page.getByText("Encounter left flagged")).toBeVisible();
		const supRow = (name: string) => page.getByRole("listitem").filter({hasText: new RegExp(`^${name}\\s*\\d`)});
		// 4 used; foragers may add some back, so the rations left is read from the sheet.
		await expect(supRow("Rations")).toHaveText(/^Rations\s*10\s*→\s*\d+\b.*−4 used/);
		await expect(supRow("Water")).toHaveText(/^Water\s*10\s*→\s*\d+\b.*−4 used/);
		const rationsLeft = (await supRow("Rations").innerText()).match(/→\s*(\d+)/)![1];

		await nextBtn(page).click(); // Start Day 2
		await expect(page.getByRole("heading", {name: /Dawn · Day 2/i})).toBeVisible();
		await expect(riskNow(page)).toHaveAttribute("data-risk", "0");
		await expect(page.locator("tr", {has: fk(page, "dw-sup-rations")})).toContainText(rationsLeft);

		/* ---- Only the unfinished second watch, not the resolved Midday encounter. ---- */
		await expect.poll(() => readJourney(page)).toMatchObject({day: 2, timeline: [{unresolved: [{where: "Camp", watch: 1}]}]});
		const archived = await readJourney(page);
		await expect(page.locator(".dawn")).toContainText("1 encounter left unfinished yesterday: Camp, watch 2");
		await yesterday.press("Enter");
		const day1 = page.locator(".tl__day").filter({has: page.locator(".tl__dh", {hasText: /^Day 1/})});
		await expect(day1.locator(".tl__dh")).toBeFocused();
		await expect(day1).toContainText("Rest stop");
		await expect(day1.locator(".tl__segs > li", {hasText: "Camp"})).toContainText("Intense");
		await expect(day1.locator(".tl__meta").first()).toContainText("Encounters 2");
		await expect(day1.locator(".tl__meta").nth(1)).toContainText("Left flagged: Camp, watch 2");
		await page.keyboard.press("Escape");
		await expect(yesterday).toBeFocused();
		expect(await readJourney(page)).toEqual(archived);

		/* ---- Reviewing the archive hasn't taken the rollover's Undo step. ---- */
		await fk(page, "undo-btn").click();
		await expect(yesterday).toHaveCount(0);
		await expect(page.getByText("Encounter left flagged")).toBeVisible();
		await expect.poll(() => readJourney(page)).toMatchObject({day: 1, phase: "camp", timeline: [], camp: {encounterResolved: false}});
		await nextBtn(page).click();
		await expect(yesterday).toBeVisible();

		/* ---- It all survives a reload. ---- */
		await expect.poll(() => readJourney(page)).toMatchObject({day: 2, timeline: [{unresolved: [{where: "Camp", watch: 1}]}]});
		await page.reload();
		await expect(page.getByRole("heading", {name: /Dawn · Day 2/i})).toBeVisible();
		await expect(page.locator(".dawn")).toContainText("1 encounter left unfinished yesterday: Camp, watch 2");
		await fk(page, "open-timeline").click();
		await expect(fk(page, "drawer-close")).toBeFocused();
		await expect(page.locator(".tl__day .tl__dh", {hasText: /^Day 1/})).toBeVisible();

		expect(errs).toEqual([]);
	});

	test("palette and night mode persist across a reload", async ({page}) => {
		const errs = watchErrors(page);
		await boot(page);
		const root = page.locator("#jt-root");
		await expect(root).not.toHaveAttribute("data-jt-theme", /./); // the default palette sets no attribute
		const bgBefore = await settledBg(root);

		await fk(page, "theme-btn").click();
		await fk(page, "pal-forest").click();
		await expect(root).toHaveAttribute("data-jt-theme", "forest");
		expect(await settledBg(root)).not.toBe(bgBefore);
		await fk(page, "look-night").click();
		await expect(page.locator("html")).toHaveClass(/ve-night-mode/);
		const bgForestNight = await settledBg(root);

		await page.reload();
		await expect(nextBtn(page)).toBeVisible();
		await expect(root).toHaveAttribute("data-jt-theme", "forest");
		await expect(page.locator("html")).toHaveClass(/ve-night-mode/);
		expect(await settledBg(root)).toBe(bgForestNight);
		await fk(page, "theme-btn").click();
		await expect(fk(page, "pal-forest")).toHaveAttribute("aria-checked", "true");

		expect(errs).toEqual([]);
	});
});

test.describe("Journey Tracker — correct a finished step", () => {
	const morning = async (page: Page, job: string, face = 8) => {
		await boot(page);
		await nextBtn(page).click();
		await fk(page, "tok-m1-0").click();
		await fk(page, `add-${job}`).click();
		await fk(page, "rp-slot:0:m1:0").click();
		await fk(page, "spot-input").fill("8");
		await fk(page, "spot-input").press("Enter");
		await expect(fk(page, "rp-slot:0:m1:0")).toContainText("Failure");
		await fk(page, "adj-why").fill("Tracks");
		await fk(page, "adj-up").click();
		await typeD12(page, face);
		await nextBtn(page).click();
		await expect(boardHead(page)).toContainText("Midday");
	};

	test("canceling a correction from the Risk breakdown returns focus to that adjustment", async ({page}) => {
		await morning(page, "scout");
		const adjustment = page.getByRole("button", {name: "Reopen Morning to edit “Tracks”"});
		if (!await adjustment.isVisible()) await fk(page, "ledger-toggle").click();
		await adjustment.click();
		await fk(page, "correct-cancel").click();
		await expect(adjustment).toBeFocused();
		await expect(boardHead(page)).toContainText("Midday");
	});

	test("missing roll context shows known totals separately from unknown ranges and timing", async ({page}) => {
		await morning(page, "scout", 9);
		await typeD12(page, 11);
		await fk(page, "enc-resolve").click();
		await nextBtn(page).click();
		await expect.poll(() => readJourney(page)).toMatchObject({cursor: 2});
		const saved = await readJourney(page);
		if (!saved) throw new Error("Expected a saved journey");
		for (const step of saved.segments) if (step && typeof step === "object") Reflect.deleteProperty(step, "riskContext");
		await page.goto("/index.html");
		await restore(page, {[JT]: saved});
		await page.goto("/journeytracker.html");
		await fk(page, "rail-0").click();
		await fk(page, "reopen").click();
		const dialog = page.getByRole("dialog", {name: /Morning/});
		await fk(page, "correct-total-m1-0").fill("12");
		const remove = dialog.getByRole("checkbox", {name: /Remove Tracks/});
		await remove.check();
		await fk(page, "correct-submit").click();
		await expect(dialog).toContainText("With corrected Risk: original roll details or timing unknown");
		await fk(page, "correct-edit").click();
		await remove.uncheck();
		await fk(page, "correct-submit").click();
		await expect(dialog).toContainText("With corrected Risk: 9 (±0 Risk, range unknown)");
		await expect(dialog).toContainText("With corrected Risk: 11 (±0 Risk, range unknown)");
		await fk(page, "correct-reason").fill("Scout passed");
		await fk(page, "correct-submit").click();
		await expect(dialog).toHaveCount(0);
		await fk(page, "rail-1").click();
		await expect(page.locator(".rres__num")).toHaveText("12");
		await expect(page.locator(".rroll")).toContainText("With corrected Risk: 11 (±0 Risk, range unknown). The recorded result stands.");
	});

	test("review the changed carry through a resolved encounter, cancel, confirm, undo and reload", async ({page}) => {
		const errs = watchErrors(page);
		await morning(page, "scout");
		await typeD12(page, 10);
		await fk(page, "enc-resolve").click();
		await fk(page, "adj-up").click();
		await nextBtn(page).click();
		await expect(boardHead(page)).toContainText("Afternoon");
		await fk(page, "open-setup").click();
		await fk(page, "set-area-dc").fill("18");
		await fk(page, "set-area-dc").press("Tab");
		await fk(page, "set-p-del-m1").click();
		await page.keyboard.press("Escape");
		await expect(page.getByRole("button", {name: "Remove “Tracks”"})).toHaveCount(0);
		await fk(page, "rail-0").click();
		await expect(fk(page, "why-scout")).toContainText("DC 10");
		await expect(fk(page, "tok-m1-0")).toContainText("Hero 1");
		await expect(fk(page, "rp-slot:0:m1:0")).toContainText("Failure");
		const dialog = page.getByRole("dialog", {name: /Morning/});
		const preview = async () => {
			await fk(page, "reopen").click();
			await expect(dialog).toContainText("Recorded DC 10");
			await fk(page, "correct-total-m1-0").fill("12");
			await fk(page, "correct-submit").click();
			await expect(dialog).toContainText("Hero 1: Scout 12 vs DC 10 · Success");
			await expect(dialog).toContainText("Keep d12 10 · Intense 11 · resolved");
			await expect(dialog).toContainText("With corrected Risk: Moderate 10");
			await expect(dialog).toContainText("Risk reset: −1 → ±0");
			await expect(dialog).toContainText("Risk now: +1");
			await expect(fk(page, "correct-submit")).toHaveText("Confirm correction");
		};
		const confirm = async () => {
			await fk(page, "correct-reason").fill("Misheard the scout");
			await fk(page, "correct-submit").click();
			await expect(dialog).toHaveCount(0);
			await expect(boardHead(page)).toContainText("Afternoon");
			await expect(fk(page, "rail-1")).toContainText("Intense 11 · resolved · review");
			await expect(riskNow(page)).toHaveAttribute("data-risk", "1");
		};
		await preview();
		await page.keyboard.press("Escape");
		await expect(fk(page, "reopen")).toBeFocused();
		await expect(fk(page, "rp-slot:0:m1:0")).toContainText("Failure");
		await expect(fk(page, "rail-1")).not.toContainText("review");
		await preview();
		await confirm();
		await fk(page, "undo-btn").click();
		await fk(page, "rail-0").click();
		await expect(fk(page, "rp-slot:0:m1:0")).toContainText("Failure");
		await preview();
		await confirm();
		await page.reload();
		await fk(page, "rail-0").click();
		await expect(fk(page, "rp-slot:0:m1:0")).toContainText("Success");
		await expect(page.locator(".rres")).toContainText("Moderate");
		await nextBtn(page).click(); // "Back" must not invoke the current step's action.
		await expect(boardHead(page)).toContainText("Afternoon");
		await expect(fk(page, "tok-m2-0")).toHaveAttribute("aria-pressed", "false");
		await fk(page, "open-timeline").click();
		await expect(page.locator(".tl__log")).toContainText("Misheard the scout");
		expect(errs).toEqual([]);
	});

	test("new Forage success needs a table die and previews the actual supply impact on a phone", async ({page}) => {
		const errs = watchErrors(page);
		await morning(page, "forage");
		await page.setViewportSize({width: 390, height: 844});
		await fk(page, "itinerary-btn").click();
		await fk(page, "rail-0").click();
		await fk(page, "reopen").click();
		await fk(page, "correct-total-m1-0").fill("15");
		await fk(page, "correct-submit").click();
		const die = fk(page, "correct-die-m1-0");
		await expect(die).toHaveValue("");
		await die.fill("3");
		await fk(page, "correct-submit").click();
		const dialog = page.getByRole("dialog", {name: /Preview correction/});
		await expect(dialog).toContainText("Rations found today: 0 → 3");
		await expect(dialog).toContainText("Projected at day's end: 0 rations (4 needed)");
		expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
		await fk(page, "correct-cancel").click();
		await expect(page.locator(".supplies__note")).toHaveCount(0);
		await page.reload();
		await fk(page, "itinerary-btn").click();
		await fk(page, "rail-0").click();
		await expect(fk(page, "rp-slot:0:m1:0")).toContainText("Failure");
		expect(errs).toEqual([]);
	});

	test("the original two Stealth rolls stay editable after a third hero joins and the DC changes", async ({page}) => {
		const errs = watchErrors(page);
		await boot(page);
		await fk(page, "open-setup").click();
		await fk(page, "set-p-del-m4").click();
		await fk(page, "set-p-del-m3").click();
		await page.keyboard.press("Escape");
		await fk(page, "pace-slow").click();
		await nextBtn(page).click();
		await fk(page, "beat-stealth").click();
		await fk(page, "stealth-yes").click();
		for (const pid of ["m1", "m2"]) {
			await fk(page, `rp-stealth:0:${pid}`).click();
			await fk(page, "spot-input").fill("12");
			await fk(page, "spot-input").press("Enter");
		}
		await typeD12(page, 11);
		await nextBtn(page).click();
		await fk(page, "open-setup").click();
		await fk(page, "set-p-add").click();
		await fk(page, "set-area-dc").fill("15");
		await fk(page, "set-area-dc").press("Tab");
		await page.keyboard.press("Escape");
		await expect(fk(page, "sync-btn")).toContainText("Manual party · 3");
		await fk(page, "rail-0").click();
		await expect(page.locator(".sneak__item")).toHaveCount(2);
		await expect(page.locator(".tally__count")).toContainText("2 pass");
		await fk(page, "reopen").click();
		const dialog = page.getByRole("dialog", {name: /Morning/});
		await expect(dialog).toContainText("Party stealth · DC 10 · 2 heroes");
		await fk(page, "correct-stealth-m2").fill("7");
		await fk(page, "correct-submit").click();
		await expect(dialog).toContainText("Stealth · 1/2 pass · Success · −1 Risk");
		await expect(dialog).toContainText("Keep d12 11 · Moderate 9");
		await fk(page, "correct-reason").fill("Misheard the second total");
		await fk(page, "correct-submit").click();
		await expect(boardHead(page)).toContainText("Midday");
		await expect(riskNow(page)).toHaveAttribute("data-risk", "-1");
		await expect(fk(page, "rail-0")).toContainText("Moderate 9 · review");
		expect(errs).toEqual([]);
	});
});

test.describe("Journey Tracker — current decisions", () => {
	test.use({hasTouch: true});

	const linkedParty = async (page: Page) => {
		await page.addInitScript(() => {
			localStorage.setItem("partyRoster.v1", JSON.stringify({
				v: 1, updatedAt: Date.now(), settings: {enableTgtt: false, exhaustionRules: "standard"},
				characters: ["Rowan", "Mira", "Kenna", "Bo"].map((name, i) => ({
					id: `p${i}`, name, journeyActions: 1, skillBonuses: {perception: 4, survival: 2},
					importStatus: name === "Mira" ? "estimated" : undefined,
					hp: {current: i === 2 ? 12 : 30, max: 30, temp: 0},
					exhaustion: i === 2 ? 1 : 0, conditions: i === 2 ? [{name: "Poisoned"}] : [],
				})),
			}));
		});
		await page.goto("/journeytracker.html");
		await expect(fk(page, "sync-btn")).toContainText("Live party · 4");
		await expect(page.getByRole("button", {name: /Start the day/})).toHaveCount(1);
		await expect(page.locator(".drawer")).toHaveAttribute("inert", "");
		await expect(page.locator(".drawer")).not.toBeInViewport();
		await expect(page.locator(".top__tip")).toContainText("? for help");
	};

	const reachable = async (el: Locator) => {
		await expect(el).toBeInViewport({ratio: 1});
		await expect.poll(() => el.evaluate(node => {
			const box = node.getBoundingClientRect();
			return node.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
		}), {message: "control is not covered by a sticky row"}).toBe(true);
	};

	test("phone Dawn links only yesterday's flags, without writing or displacing Next", async ({page}) => {
		const errs = watchErrors(page);
		await page.setViewportSize({width: 320, height: 720});
		await prepareArchive(page);
		const timeline = [
			{day: 4, segments: [], rmEnd: 2, encounters: 3, unresolved: [{where: "Morning"}, {where: "High pass"}, {where: "Camp"}]},
			{day: 1, segments: [], rmEnd: 0, encounters: 1, unresolved: [{where: "Camp", watch: 0}], note: "Old log entry. ".repeat(90)},
		];
		await restore(page, {[JT]: {...createJourneyState(), day: 5, timeline}});
		await boot(page);
		const yesterday = page.getByRole("button", {name: "View yesterday"});
		await expect(page.locator(".dawn")).toContainText("3 encounters left unfinished yesterday: Morning; High pass; Camp.");
		await expect(page.locator(".dawn")).not.toContainText("watch");
		await expect(page.getByRole("button", {name: /Start the day/})).toHaveCount(1);
		await reachable(nextBtn(page));
		await reachable(yesterday);
		const before = await readJourney(page);
		const finish = await holdJourneyWrite(page);
		await yesterday.tap();
		const drawer = page.getByRole("dialog", {name: "Timeline"});
		const day4 = drawer.getByRole("heading", {name: "Day 4", exact: true});
		await expect(day4).toBeFocused();
		await reachable(day4);
		await expect(drawer.getByText(/Left flagged: Morning; High pass; Camp/)).toBeInViewport();
		await expect(drawer).toContainText("Left flagged: Camp, watch 1");
		await fk(page, "drawer-close").tap();
		await expect(yesterday).toBeFocused();
		await reachable(yesterday);
		expect(await warnsBeforeLeaving(page)).toBe(false);
		finish(null);
		expect(await readJourney(page)).toEqual(before);
		await expect(fk(page, "undo-btn")).toBeDisabled();

		await fk(page, "journey-btn").tap();
		await fk(page, "jr-new").tap();
		await expect(page.getByRole("heading", {name: "Dawn · Day 1"})).toBeVisible();
		await expect(yesterday).toHaveCount(0);
		await fk(page, "journey-btn").tap();
		await fk(page, "jr-go-main").tap();
		await expect(yesterday).toBeVisible();
		await fk(page, "dw-wx").scrollIntoViewIfNeeded();
		await expect(yesterday).not.toBeInViewport();
		await reachable(nextBtn(page));
		await nextBtn(page).tap();
		await expect(boardHead(page)).toContainText("Morning");
		await expect(yesterday).toHaveCount(0);
		for (const step of ["Morning", "Midday", "Afternoon"]) {
			await expect(boardHead(page)).toContainText(step);
			await typeD12(page, 1);
			await nextBtn(page).tap();
		}
		await fk(page, "fire-none").tap();
		await typeD12(page, 1);
		await nextBtn(page).tap();
		await nextBtn(page).tap();
		await expect(page.getByRole("heading", {name: "Dawn · Day 6"})).toBeVisible();
		await expect(yesterday).toHaveCount(0);
		await expect.poll(() => readJourney(page)).toMatchObject({day: 6, timeline: [...timeline, {day: 5, unresolved: []}]});
		expect(errs).toEqual([]);
	});

	const grantExtraAction = async (page: Page) => {
		const plus = fk(page, "xa-plus-p0");
		await expect(plus).toBeFocused();
		await reachable(plus);
		await plus.tap();
		await expect(page.locator(".xa__row", {has: plus}).locator(".xa__n")).toHaveText("2 actions");
		// WebKit blurs even native buttons on tap. Check focus restoration with a keyboard activation.
		await fk(page, "xa-minus-p0").tap();
		await expect(plus).toBeFocused();
		await page.keyboard.press("Enter");
		await expect(plus).toBeFocused();
		await expect(page.locator(".next__notice")).toContainText("Rowan gets an extra action");
	};

	test("wide Dawn keeps the full rail, labels only estimated imports and opens help on request", async ({page}) => {
		await page.setViewportSize({width: 1440, height: 900});
		await linkedParty(page);
		await expect(fk(page, "rail-2")).toBeInViewport();
		await expect(fk(page, "dw-rest-1")).toBeInViewport();
		const party = page.locator("[aria-labelledby=dw-party-h]");
		await expect(party.getByText("Estimated", {exact: true})).toHaveCount(1);
		await expect(party.getByRole("row").filter({hasText: "Mira"})).toContainText("Estimated");
		await fk(page, "open-setup").focus();
		await page.keyboard.press("?");
		await expect(page.getByRole("dialog", {name: "Shortcuts & help"})).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(fk(page, "open-setup")).toBeFocused();
		await page.keyboard.press("n");
		await expect(boardHead(page)).toHaveText(/Morning/);
		await page.keyboard.press("n");
		await expect(fk(page, "tok-p0-0")).toBeFocused();
		await page.keyboard.press("2");
		await expect(fk(page, "tok-p1-0")).toBeFocused();
		await expect(page.locator(".assigning")).toContainText("Now assigning Mira");
		await expect.poll(() => page.evaluate(() => (globalThis as Win).StorageUtil.pGet("journeyTracker.v1"))).toMatchObject({phase: "journey"});
		await page.reload();
		await expect(boardHead(page)).toHaveText(/Morning/);
		await expect(page.locator(".top__tip")).toHaveCount(0);
	});

	for (const width of [320, 390]) test(`${width}px: Dawn exceptions, touch assignment, skill, removal and independent Risk`, async ({page}) => {
		const errs = watchErrors(page);
		await page.setViewportSize({width, height: 844});
		await linkedParty(page);
		await expect(fk(page, "itinerary-btn")).toHaveAttribute("aria-expanded", "false");
		await expect(page.locator(".rplan")).not.toBeVisible();
		const rations = fk(page, "dw-sup-rations");
		await reachable(nextBtn(page));
		await reachable(rations);
		expect((await rations.boundingBox())!.y).toBeLessThan(550);
		await expect(page.locator("tr", {has: rations})).toContainText("short 4");
		await expect(page.locator("#dw-party-h")).toBeInViewport();
		await expect(page.getByRole("row").filter({hasText: "Kenna"})).toContainText(/12 \/ 30.*Exhaustion 1.*Poisoned/);
		await rations.tap();
		await fk(page, "sup-in").fill("6");
		await fk(page, "sup-in").press("Enter");
		await fk(page, "pop-done").tap();
		await expect(rations).toBeFocused();
		await expect(page.locator("tr", {has: rations})).toContainText("2 left");
		await fk(page, "itinerary-btn").tap();
		await fk(page, "dw-rest-1").tap();
		await expect(page.locator(".rplan")).toContainText("Rest stop");
		await fk(page, "dw-rest-x-1").tap();
		await page.keyboard.press("Escape");
		await expect(fk(page, "itinerary-btn")).toBeFocused();
		await fk(page, "help-btn").tap();
		await expect(fk(page, "drawer-close")).toBeFocused();
		await page.keyboard.press("Escape");
		await expect(fk(page, "help-btn")).toBeFocused();
		await nextBtn(page).tap();
		await expect(fk(page, "itinerary-btn")).toContainText("Morning · 1 of 3");
		await fk(page, "tok-p0-0").tap();
		await fk(page, "add-scout").tap();
		const selected = fk(page, "tok-p1-0");
		await expect(selected).toBeFocused();
		await selected.tap();
		await expect(selected).toHaveAttribute("aria-pressed", "true");
		await expect(page.locator(".assigning")).toContainText("Now assigning Mira");
		await reachable(selected);
		await reachable(fk(page, "add-navigate"));
		await fk(page, "add-custom").scrollIntoViewIfNeeded();
		await reachable(nextBtn(page));
		await reachable(fk(page, "cancel-assignment"));
		await page.keyboard.press("1");
		await expect(fk(page, "tok-p2-0")).toBeFocused();
		await page.keyboard.press("Escape");
		await fk(page, "extra-btn").tap();
		await grantExtraAction(page);
		await fk(page, "pop-done").tap();
		await expect(page.locator(".assigning")).toContainText("Rowan · 2nd action");
		await expect(fk(page, "tok-p0-1")).toHaveAttribute("aria-pressed", "true");
		await fk(page, "extra-btn").tap();
		await fk(page, "xa-minus-p0").tap();
		await expect(fk(page, "xa-plus-p0")).toBeFocused();
		await page.keyboard.press("Escape");
		await expect(fk(page, "extra-btn")).toBeFocused();
		const skill = fk(page, "skill-p0-0");
		await skill.selectOption("survival");
		await expect(skill).toHaveValue("survival");
		await fk(page, "x-p1-0").tap();
		await expect(selected).toBeFocused();
		await reachable(selected);
		await fk(page, "roll-all").tap();
		await expect(fk(page, "risk-roll")).toBeFocused();
		await reachable(fk(page, "risk-roll"));
		await typeD12(page, 5);
		await reachable(nextBtn(page));
		await nextBtn(page).tap();
		await expect(fk(page, "itinerary-btn")).toContainText("Midday · 2 of 3");
		await reachable(fk(page, "carry"));
		await fk(page, "carry").tap();
		await expect(skill).toHaveValue("survival");
		await expect(fk(page, "roll-all")).toContainText("(1)");
		await expect(fk(page, "d12-in")).toHaveValue("");
		await fk(page, "roll-all").tap();
		await typeD12(page, 6);
		await fk(page, "itinerary-btn").tap();
		await fk(page, "rail-0").tap();
		await expect(fk(page, "reopen")).toBeFocused();
		await expect(page.locator(".rres__f")).toContainText("d12 5");
		await nextBtn(page).tap();
		await expect(page.locator(".rres__f")).toContainText("d12 6");
		expect(errs).toEqual([]);
	});

	test("phone itinerary locks Fast Heat at Risk and a clear Camp still needs water before Night", async ({page}) => {
		const errs = watchErrors(page);
		await page.setViewportSize({width: 390, height: 844});
		await boot(page);
		await setSupply(page, "water", 10);
		await fk(page, "dw-pace-fast").tap();
		await fk(page, "dw-wx").selectOption("extremeHeat");
		await nextBtn(page).tap();
		await typeD12(page, 4);
		await fk(page, "itinerary-btn").tap();
		await expect(fk(page, "wx-sel")).toBeDisabled();
		await expect(fk(page, "pace-normal")).toBeDisabled();
		await expect(page.locator(".rres__f")).toHaveText("d12 4 + Risk 1 · typed");
		await expect(page.locator(".rres__num")).toHaveText("5");
		await fk(page, "itinerary-btn").tap();
		await nextBtn(page).tap();
		await fk(page, "itinerary-btn").tap();
		await fk(page, "wx-sel").selectOption("clear");
		await fk(page, "rail-0").tap();
		await fk(page, "reopen").tap();
		await fk(page, "correct-adjust").fill("1");
		await fk(page, "correct-submit").tap();
		const preview = page.getByRole("dialog", {name: /Preview correction/});
		await expect(preview).toContainText("Extreme Heat · Harsh");
		await expect(preview).toContainText("Extreme Heat · Fast travel: +1 Risk");
		await expect(preview).toContainText("Risk now: +1 → +2");
		await fk(page, "correct-cancel").tap();
		await nextBtn(page).tap();
		for (const step of ["Midday", "Afternoon"]) {
			await expect(boardHead(page)).toContainText(step);
			await typeD12(page, 4);
			await nextBtn(page).tap();
		}
		await expect(page.locator(".boardhead")).toContainText("Clear");
		await fk(page, "fire-none").tap();
		await nextBtn(page).tap();
		await expect(fk(page, "heat-water")).toBeFocused();
		await expect(fk(page, "risk-roll")).toBeDisabled();
		await expect(fk(page, "d12-in")).toBeDisabled();
		await fk(page, "heat-water").selectOption("no");
		await expect(riskNow(page)).toHaveAttribute("data-risk", "3");
		await typeD12(page, 4);
		await expect(page.locator(".rres__f")).toHaveText("d12 4 + Risk 3 · typed");
		await expect(page.locator(".rres__num")).toHaveText("7");
		await nextBtn(page).tap();
		await expect(page.getByText(/none was deducted/)).toBeVisible();
		await nextBtn(page).tap();
		await expect.poll(() => readJourney(page)).toMatchObject({day: 2, timeline: [{waterDrank: false, used: {water: 0}, rmEnd: 3}]});
		await expect(page.locator("tr", {has: fk(page, "dw-sup-water")})).toContainText("10");
		expect(errs).toEqual([]);
	});

	test("enlarged night text keeps the selected skill and removal target usable at 320px", async ({page}) => {
		await page.setViewportSize({width: 320, height: 844});
		await page.emulateMedia({reducedMotion: "reduce"});
		await linkedParty(page);
		await fk(page, "theme-btn").tap();
		await fk(page, "look-night").tap();
		await page.keyboard.press("Escape");
		await expect(page.locator("html")).toHaveClass(/ve-night-mode/);
		await page.locator("#jt-root").evaluate(root => {
			const styles = getComputedStyle(root);
			for (const key of Array.from(styles).filter(k => k.startsWith("--jt-f-"))) {
				root.style.setProperty(key, `${1.5 * parseFloat(styles.getPropertyValue(key))}px`);
			}
		});
		await reachable(fk(page, "dw-sup-rations"));
		await nextBtn(page).tap();
		await fk(page, "tok-p0-0").tap();
		await fk(page, "add-scout").tap();
		const skill = fk(page, "skill-p0-0");
		await skill.scrollIntoViewIfNeeded();
		await reachable(skill);
		await reachable(fk(page, "x-p0-0"));
		expect((await skill.boundingBox())!.width).toBeGreaterThan(200);
		expect((await fk(page, "x-p0-0").boundingBox())!.width).toBeGreaterThanOrEqual(44);
		expect(await page.locator(".viewport-wrapper").evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
		await fk(page, "x-p0-0").tap();
		await expect(fk(page, "tok-p0-0")).toBeFocused();
		await reachable(fk(page, "tok-p0-0"));
	});
});

test.describe("Journey Tracker — extra actions", () => {
	/** Place the hero's token `k` (clicking it if it isn't already the auto-selected one) on a job. */
	const place = async (page: Page, pid: string, k: number, act: string) => {
		await fk(page, `tok-${pid}-${k}`).click();
		await expect(fk(page, `tok-${pid}-${k}`)).toHaveAttribute("aria-pressed", "true");
		await fk(page, `add-${act}`).click();
	};
	const toNextSegment = async (page: Page) => { await toRiskRoll(page); await typeD12(page, 1); await nextBtn(page).click(); };

	test("a second road job, a camp job for the fire-builder, standing extras in Setup, and who did what", async ({page}) => {
		test.setTimeout(120_000);
		const errs = watchErrors(page);
		await boot(page);
		await nextBtn(page).click(); // Start the day
		await expect(boardHead(page)).toHaveText(/Morning/);

		/* ---- After a job is placed the next idle hero is picked for you; clicking them keeps them picked. ---- */
		await place(page, "m1", 0, "navigate");
		await expect(fk(page, "tok-m2-0")).toHaveAttribute("aria-pressed", "true");
		await fk(page, "tok-m2-0").click();
		await expect(fk(page, "tok-m2-0")).toHaveAttribute("aria-pressed", "true");

		/* ---- ＋ Extra action: Hero 1 gets a second action this Morning only. ---- */
		await fk(page, "extra-btn").click();
		const row1 = page.locator(".xa__row", {has: fk(page, "xa-plus-m1")});
		await expect(row1.locator(".xa__n")).toHaveText("1 action");
		await fk(page, "xa-plus-m1").click();
		await expect(row1.locator(".xa__n")).toHaveText("2 actions");
		await expect(page.locator(".next__notice")).toContainText("Hero 1 gets an extra action · Morning");
		await fk(page, "pop-done").click();
		await expect(fk(page, "extra-btn")).toContainText("1");
		await expect(fk(page, "tok-m1-1")).toHaveAttribute("aria-label", /2nd action, idle/);
		await place(page, "m1", 1, "scout");
		await expect(page.locator(".station", {has: fk(page, "tok-m1-1")})).toContainText("Scout");
		await expect(page.locator(".station", {has: fk(page, "tok-m1-0")})).toContainText("Navigate");
		for (const pid of ["m2", "m3", "m4"]) await place(page, pid, 0, "forage");

		await toNextSegment(page);
		await expect(boardHead(page)).toHaveText(/Midday/);
		await expect(fk(page, "tok-m1-1")).toHaveCount(0); // the extra was for the Morning only
		await toNextSegment(page);
		await toNextSegment(page);
		await expect(boardHead(page)).toHaveText(/Camp/);

		/* ---- The day's travel folds into one ledger line whose button shows its whole label. ---- */
		const unfold = fk(page, "ledger-day");
		if (!await unfold.isVisible()) await page.locator("[aria-controls='ledger-body']").click();
		await expect(unfold).toBeVisible();
		expect(await unfold.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.clientWidth > 40)).toBe(true);

		/* ---- Camp: building the fire is Hero 2's camp action; an extra action gives them a job too. ---- */
		await fk(page, "fire-m2").click();
		await expect(fk(page, "tok-m2-0")).toHaveCount(0);
		await fk(page, "extra-btn").click();
		await fk(page, "xa-plus-m2").click();
		await fk(page, "pop-done").click();
		await expect(fk(page, "tok-m2-0")).toHaveAttribute("aria-label", /2nd action/);
		await place(page, "m2", 0, "cook");
		await expect(page.locator(".station", {has: fk(page, "tok-m2-0")})).toContainText("Cook");

		/* ---- Setup: Hero 3 has an extra road action for the whole journey. ---- */
		await fk(page, "open-setup").click();
		await fk(page, "set-x-j-m3").fill("1");
		await fk(page, "set-x-j-m3").press("Tab");
		await page.keyboard.press("Escape");

		for (let n = 0; n < 30 && !/Start Day 2/.test(await nextText(page)); n++) {
			const t = await nextText(page);
			if (/idle hero/.test(t)) await assignJobs(page);
			else if (await fk(page, "d12-in").isVisible()) await typeD12(page, 1);
			else await nextBtn(page).click();
		}
		await expect(nextBtn(page)).toContainText("Start Day 2");

		/* ---- Day's end: who did what, with both of Hero 1's Morning jobs and Hero 2's fire + Cook. ---- */
		const jobs = page.locator(".sheet__jobs");
		await expect(jobs.locator("li", {hasText: "Morning"})).toContainText(/Hero 1\s*Navigate.*Scout/);
		await expect(jobs.locator("li", {hasText: "Camp"})).toContainText(/Hero 2\s*Campfire.*Cook/);

		await nextBtn(page).click(); // Start Day 2
		await nextBtn(page).click(); // Dawn → Morning
		await expect(boardHead(page)).toHaveText(/Morning/);
		await expect(fk(page, "tok-m3-1")).toBeVisible(); // the standing extra carries into Day 2
		await expect(fk(page, "tok-m1-1")).toHaveCount(0);

		/* ---- Timeline + Markdown keep the jobs. ---- */
		await fk(page, "open-timeline").click();
		const day1 = page.locator(".tl__day").filter({has: page.locator(".tl__dh", {hasText: /^Day 1/})});
		await day1.locator(".tl__jobs summary").first().click();
		await expect(day1.locator(".tl__jobs").first()).toContainText(/Hero 1: Navigate.*Scout/);
		await page.keyboard.press("Escape");
		const md = await page.evaluate(async () => (await import("/js/journeytracker/journeytracker-ui-core.js")).e.timelineMarkdown());
		expect(md).toMatch(/\n {2}- Hero 1: Navigate[^\n]*, Scout/);

		expect(errs).toEqual([]);
	});

	test("the Next bar stays on screen at 390px and compact at 1280×720", async ({page}) => {
		const errs = watchErrors(page);
		await page.setViewportSize({width: 390, height: 844});
		await boot(page);
		await nextBtn(page).click();
		await place(page, "m1", 0, "navigate");
		for (const b of await page.locator(".next .btn").all()) {
			const box = (await b.boundingBox())!;
			expect(box.x + box.width).toBeLessThanOrEqual(390);
		}
		expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

		await page.setViewportSize({width: 1280, height: 720});
		await place(page, "m2", 0, "scout"); // shows the "✓ … Undo" notice in the bar
		await expect(page.locator(".next__notice")).toBeVisible();
		const h = (await page.locator(".next").boundingBox())!.height;
		expect(h).toBeLessThan(110);
		expect(errs).toEqual([]);
	});
});

test.describe("Journey Tracker — Primary and helpers", () => {
	const place = async (page: Page, pid: string, act: string) => {
		await fk(page, `tok-${pid}-0`).click();
		await expect(fk(page, `tok-${pid}-0`)).toHaveAttribute("aria-pressed", "true");
		await fk(page, `add-${act}`).click();
	};

	test("a helper joins a job, the DM sets the helper DC, one result after every roll; guards share a watch", async ({page}) => {
		test.setTimeout(120_000);
		const errs = watchErrors(page);
		await boot(page);
		await nextBtn(page).click();
		await expect(boardHead(page)).toHaveText(/Morning/);

		await place(page, "m1", "navigate");
		await place(page, "m2", "navigate");
		const panel = page.locator("[data-assist='navigate']");
		await expect(panel).toContainText("Hero 1 leads · 1 helper");
		await expect(panel).toContainText("Waiting for 2 rolls");
		const base = Number(await fk(page, "hdc-navigate").getAttribute("placeholder"));
		expect(base).toBeGreaterThan(0);
		await fk(page, "hdc-navigate").fill("9");
		await fk(page, "hdc-navigate").press("Enter");
		await expect(panel).toContainText(`set by the DM (usually ${base})`);
		await fk(page, "lead-m2-0").click();
		await expect(panel).toContainText("Hero 2 leads · 1 helper");

		await toRiskRoll(page);
		await expect(panel).not.toContainText("Waiting");
		await expect(fk(page, "assist-sum-navigate")).toContainText(new RegExp(`Hero 2.*vs DC ${base + 5}`));
		await expect(panel.locator(".chip")).toHaveCount(1); // one result for the whole job

		await page.reload();
		await expect(page.locator("[data-assist='navigate']")).toContainText("Hero 2 leads · 1 helper");
		await expect(fk(page, "hdc-navigate")).toHaveValue("9");

		for (let n = 0; n < 3; n++) {
			await toRiskRoll(page);
			await typeD12(page, 1);
			await nextBtn(page).click();
		}
		await expect(boardHead(page)).toHaveText(/Camp/);

		await fk(page, "fire-m3").click();
		await fk(page, "fire-help-m4").click();
		await expect(page.locator("[data-assist='campfire']")).toContainText("Hero 3 leads · 1 helper");
		await fk(page, "g-add-m1").click();
		await fk(page, "g-share-m1").selectOption("m2");
		await expect(page.locator(".watch")).toHaveCount(1);
		await expect(page.locator(".watch")).toContainText("Hero 1 & Hero 2");
		await expect(page.locator(".watch")).toContainText("One group check");

		for (let n = 0; n < 20 && !await fk(page, "d12-in").isVisible(); n++) await nextBtn(page).click();
		await typeD12(page, 1);
		for (let n = 0; n < 6 && !/Dawn comes|Review the day/.test(await nextText(page)); n++) await nextBtn(page).click();
		await expect(page.locator(".watch")).toContainText(/Group check: .*\(\d of 2 passed\)/);
		expect(errs).toEqual([]);
	});

	test("a correction adding a helper uses the historical skill and tier and keeps the original Risk die", async ({page}) => {
		const errs = watchErrors(page);
		await boot(page);
		await nextBtn(page).click();
		await place(page, "m1", "scout");
		await fk(page, "rp-slot:0:m1:0").click();
		await fk(page, "spot-input").fill("6");
		await fk(page, "spot-input").press("Enter");
		await expect(fk(page, "rp-slot:0:m1:0")).toContainText("Failure");
		await typeD12(page, 9);
		await nextBtn(page).click();
		await fk(page, "rail-0").click();
		await fk(page, "reopen").click();
		await fk(page, "correct-job-m2-0").selectOption("scout");
		await fk(page, "correct-total-m2-0").fill("5");
		await fk(page, "correct-submit").click();
		await fk(page, "correct-skill-m2-0").selectOption("survival");
		await fk(page, "correct-tier-m2-0").selectOption("1");
		await fk(page, "correct-submit").click();
		const dialog = page.getByRole("dialog", {name: /Preview correction/});
		await expect(dialog).toContainText("Hero 1: Scout 6 +4 = 10 vs DC 10 · Success");
		await expect(dialog).toContainText("Hero 2: Scout, helping Hero 1 5 vs DC 5 · +4");
		await expect(dialog).toContainText("Keep d12 9 · Moderate 9");
		await fk(page, "correct-reason").fill("Missed the helper");
		await fk(page, "correct-submit").click();
		await expect.poll(() => readJourney(page)).toMatchObject({cursor: 1, segments: expect.arrayContaining([
			expect.objectContaining({risk: expect.objectContaining({d12: 9, total: 9}), riskReview: expect.objectContaining({total: 8})}),
		])});
		await page.reload();
		await fk(page, "rail-0").click();
		await expect(fk(page, "assist-sum-scout")).toContainText("6 Hero 1 + 4 Hero 2 = 10 vs DC 10");
		await expect(riskNow(page)).toHaveAttribute("data-risk", "-1");
		expect(errs).toEqual([]);
	});
});
