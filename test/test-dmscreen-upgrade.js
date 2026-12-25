// Run from the repository root with Chromium and the published commit available.
// Playwright routing disables the HTTP cache; serve the old HTML even after the new import map ships.
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {once} from "node:events";
import {readFileSync} from "node:fs";
import {after, before, test} from "node:test";
import httpServer from "http-server";
import {chromium, expect} from "@playwright/test";

const published = "f4b7bfff2c9e8ada45a488932f479624d1f05bae";
const entry = "js/dmscreen.js";
const panel = "js/dmscreen/dmscreen-panel.js";
const html = "dmscreen.html";
const old = new Map([html, entry, panel].map(file => [file, execFileSync("git", ["show", `${published}:${file}`])]));
const note = {x: 0, y: 0, w: 1, h: 1, t: 3, s: {x: "Keep this note"}};
const seed = {mv: 1, w: 1, h: 1, sla: "1", sls: {1: {ps: [note], ex: []}}};
const broken = {w: 2, h: 1, ps: [{...note, s: {x: "Partial board"}}, {...note, x: 1, t: 999}], ex: []};

let browser, base, prime;
const server = httpServer.createServer({
	root: ".",
	cache: -1,
	before: [(req, res) => {
		req.url = req.url.replace(/^\/ThelemarTools\//, "/");
		const [file, query] = req.url.slice(1).split("?");
		if (file === "homebrew/index.json" || file === "prerelease/index.json") return res.end(JSON.stringify({toImport: []}));
		const isOldHtml = file === html && ["legacy", "upgrade"].includes(query);
		if (!isOldHtml && !(prime && old.has(file))) return res.emit("next");
		res.setHeader("Content-Type", file === html ? "text/html" : "text/javascript");
		res.setHeader("Cache-Control", file === prime ? "max-age=600" : "no-store");
		res.end(old.get(file));
	}],
});
before(async () => {
	server.listen(0, "127.0.0.1");
	await once(server.server, "listening");
	base = `http://127.0.0.1:${server.server.address().port}/ThelemarTools/`;
	browser = await chromium.launch({args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"]});
});
after(async () => {
	await browser?.close();
	server.close();
});

async function openPage (t) {
	const page = await browser.newPage({serviceWorkers: "block"});
	t.after(() => page.close());
	page.setDefaultTimeout(10000);
	return page;
}

// Wait past the debounce without forcing a write which could mask the regression.
function readSaved (page) {
	return page.evaluate(async () => {
		await MiscUtil.pDelay(2 * VeCt.DUR_DEBOUNCE_SAVE);
		await DM_SCREEN._pSaveStatePending;
		return StorageUtil.pGet("DMSCREEN_STORAGE");
	});
}

for (const retained of [entry, panel]) {
	test(`old HTML with only ${retained} retained: restore, edit and reload`, async t => {
		const page = await openPage(t);
		const errors = [];
		page.on("pageerror", err => errors.push(err.message));
		const input = page.locator(".panel-content-textarea:visible");
		prime = retained;
		try {
			await page.goto(`${base}${html}?legacy#${encodeURIComponent(JSON.stringify(seed))}`);
			await expect(input).toHaveValue(note.s.x);
			await page.evaluate(() => DM_SCREEN.pDoSaveStateNow());
			await page.goto("about:blank");
		} finally {
			prime = null;
		}
		await page.goto(`${base}${html}?upgrade`);
		const resources = await page.evaluate(() => performance.getEntriesByType("resource")
			.filter(r => r.decodedBodySize > 0).map(r => ({url: r.name, cached: !r.transferSize})));
		for (const file of [entry, panel]) assert.deepEqual(resources.filter(r => r.url === base + file).map(r => r.cached), [file === retained], file);
		await page.locator(".panel-content-textarea, .ve-ui-modal__header--border").first().waitFor();
		expect((await readSaved(page)).sls[1].ps).toMatchObject([note]);
		await expect(input).toHaveValue(note.s.x);
		await page.locator(".panel-control-addtab").evaluate(button => button.click());
		await page.getByRole("button", {name: "Special", exact: true}).waitFor();
		await page.keyboard.press("Escape");
		await input.selectText();
		await input.pressSequentially(`${note.s.x}!`);
		await expect.poll(() => page.evaluate(async () => (await StorageUtil.pGet("DMSCREEN_STORAGE")).sls[1].ps[0].s.x)).toBe(`${note.s.x}!`);

		const tabs = [{t: 3, r: "First", s: note.s}, {t: 3, r: "Second", s: {x: "Active tab"}}];
		await page.evaluate(async ({note, tabs}) => {
			const next = DM_SCREEN.getSaveableState();
			next.sls[2] = {ps: [{...note, t: 0, a: tabs, b: 1}]};
			next.sla = "2";
			await DM_SCREEN.pDoLoadStateFrom(next);
		}, {note, tabs});
		await expect(input).toHaveValue("Active tab");
		await expect.poll(() => page.evaluate(async () => (await StorageUtil.pGet("DMSCREEN_STORAGE")).sls[2]?.ps[0])).toMatchObject({t: 3, a: tabs, b: 1});
		await (await page.context().newCDPSession(page)).send("Network.clearBrowserCache");
		await page.goto(base + html);
		await expect(input).toHaveValue("Active tab");
		const saved = await readSaved(page);
		assert.equal(saved.sls[1].ps[0].s.x, `${note.s.x}!`);
		assert.deepEqual(saved.sls[2].ps[0].a, tabs);
		assert.deepEqual(errors, []);
	});
}

test("failed startup keeps the original save until confirmed purge, then starts clean", async t => {
	const page = await openPage(t);
	await page.goto(base + html);
	await page.locator(".dms__start").waitFor();
	await page.evaluate(save => StorageUtil.pSet("DMSCREEN_STORAGE", save), broken);
	await page.reload();
	const purge = page.getByRole("button", {name: "Purge and Continue"});
	await purge.waitFor();
	assert.deepEqual(await readSaved(page), broken);
	const download = page.waitForEvent("download");
	await page.getByRole("button", {name: "Download Save"}).click();
	const backup = JSON.parse(readFileSync(await (await download).path(), "utf8"));
	expect(backup).toMatchObject(broken);
	assert.ok(!backup.sls);
	await purge.click();
	await page.getByRole("button", {name: /Cancel/}).click();
	await page.evaluate(() => DM_SCREEN.doSaveStateDebounced());
	assert.deepEqual(await readSaved(page), broken);
	await page.reload();
	await purge.click();
	await page.getByRole("button", {name: /Yes/}).click();
	await page.locator(".dms__start").waitFor();
	assert.equal(await page.locator(".panel-content-textarea").count(), 0);
	assert.equal(await readSaved(page), null);
	await page.getByRole("button", {name: "Run combat", exact: true}).click();
	await expect.poll(() => page.evaluate(async () => (await StorageUtil.pGet("DMSCREEN_STORAGE"))?.sls[1].ps[0]?.t)).toBe(5);
	await page.evaluate(() => DM_SCREEN.doReset());
	await expect.poll(() => page.evaluate(async () => (await StorageUtil.pGet("DMSCREEN_STORAGE")).sls[1].ps.every(p => p.t === 0))).toBe(true);
});

test("late initialization failure never commits a migrated or reset board", async t => {
	const page = await openPage(t);
	await page.goto(base + html);
	await page.locator(".dms__start").waitFor();
	const legacy = {w: 1, h: 1, ps: [note], ex: []};
	await page.evaluate(save => StorageUtil.pSet("DMSCREEN_STORAGE", save), legacy);
	await page.addInitScript(() => window.addEventListener("load", () => {
		const get = StorageUtil.pGet.bind(StorageUtil);
		StorageUtil.pGet = async key => {
			if (key !== VeCt.STORAGE_DMSCREEN_TEMP_SUBLIST) return get(key);
			await MiscUtil.pDelay(2 * VeCt.DUR_DEBOUNCE_SAVE);
			throw new Error("Temp data unavailable");
		};
	}));
	const error = page.waitForEvent("pageerror");
	await page.reload();
	assert.equal((await error).message, "Temp data unavailable");
	assert.deepEqual(await readSaved(page), legacy);
	await page.evaluate(() => DM_SCREEN.doReset());
	assert.deepEqual(await readSaved(page), legacy);
});

test("a failed slot restore cannot flush a queued, debounced or immediate save", async t => {
	const page = await openPage(t);
	const slots = {...seed, w: 2, sls: {...seed.sls, 2: {ps: broken.ps, ex: []}}};
	await page.goto(`${base}${html}#${encodeURIComponent(JSON.stringify(slots))}`);
	await page.locator(".panel-content-textarea").waitFor();
	await page.locator(".dm-screen-loading").waitFor({state: "hidden"});
	const before = await readSaved(page);
	expect(before.sls[1].ps).toContainEqual(expect.objectContaining(note));
	const {during, failure} = await page.evaluate(async () => {
		const {Panel} = await import("./js/dmscreen/dmscreen-panel.js");
		const restore = Panel.fromSavedState;
		let during;
		const {promise, resolve} = Promise.withResolvers();
		DM_SCREEN._pSaveStatePending = promise;
		DM_SCREEN.doSaveStateDebounced();
		DM_SCREEN._pDoSaveStateDebounced.flush();
		DM_SCREEN.doSaveStateDebounced();
		Panel.fromSavedState = async (board, saved) => {
			if (saved.t === 999) {
				// Release a queued write while only the first panel is ready.
				resolve();
				await MiscUtil.pDelay(2 * VeCt.DUR_DEBOUNCE_SAVE);
				await board._pSaveStatePending;
				during = await StorageUtil.pGet("DMSCREEN_STORAGE");
			}
			return restore(board, saved);
		};
		try {
			await DM_SCREEN.pHandleClick_setActiveSaveSlot("2");
		} catch (e) {
			return {during, failure: e.message};
		} finally {
			Panel.fromSavedState = restore;
			resolve();
		}
	});
	assert.match(failure, /Unhandled panel type 999/);
	assert.deepEqual(during, before);
	await expect(page.locator(".panel-content-textarea")).toHaveValue("Partial board");
	await page.evaluate(() => DM_SCREEN.doSaveStateDebounced());
	assert.deepEqual(await readSaved(page), before);
	await assert.rejects(page.evaluate(() => DM_SCREEN.pDoSaveStateNow()), /restore/i);
	await page.reload();
	await expect(page.locator(".panel-content-textarea")).toHaveValue(note.s.x);
	assert.deepEqual(await readSaved(page), before);
});
