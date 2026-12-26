import {expect, test, type Locator, type Page} from "@playwright/test";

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
	await fk(page, "dw-wx").selectOption({label: "🌧️ Green Rain · Extreme"});
	await expect(page.locator("#dw-wx-h").locator("..")).toContainText(/Campfire DC \+2.*1d6 acid damage/);
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

	await page.reload();
	await nextBtn(page).click();
	await expect(fk(page, "tok-m1-0")).toContainText("Silver");
	await expect(page.locator(".boardhead")).toContainText("Green Rain · Extreme");
	expect(errs).toEqual([]);
});

test.describe("Journey Tracker — a full day", () => {
	test("dawn → travel + rest stop → camp → Intense night → day end → next dawn", async ({page}) => {
		test.setTimeout(120_000);
		const errs = watchErrors(page);
		await boot(page);

		/* ---- Dawn: stock supplies and add a rest stop after the Morning. ---- */
		await expect(page.getByRole("heading", {name: /Dawn · Day 1/i})).toBeVisible();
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

		/* ---- Timeline: Day 1 is there, with its Intense camp and the encounters. ---- */
		await fk(page, "open-timeline").click();
		const day1 = page.locator(".tl__day").filter({has: page.locator(".tl__dh", {hasText: /^Day 1/})});
		await expect(day1).toHaveCount(1);
		await expect(day1).toContainText("Rest stop");
		await expect(day1.locator(".tl__segs > li", {hasText: "Camp"})).toContainText("Intense");
		await expect(day1.locator(".tl__meta").first()).toContainText("Encounters 2");
		await expect(day1.locator(".tl__meta").nth(1)).toContainText("Left flagged: Camp");
		await page.keyboard.press("Escape");

		/* ---- It all survives a reload. ---- */
		const saved = await page.evaluate(() => (globalThis as Win).StorageUtil.pGet("journeyTracker.v1"));
		expect(JSON.stringify(saved)).toContain("\"day\":2");
		await page.reload();
		await expect(page.getByRole("heading", {name: /Dawn · Day 2/i})).toBeVisible();
		await fk(page, "open-timeline").click();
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

		for (let n = 0; n < 3; n++) { await toRiskRoll(page).catch(() => {}); if (await fk(page, "d12-in").isVisible()) await typeD12(page, 1); await nextBtn(page).click(); }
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
});
