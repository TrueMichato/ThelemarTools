#!/usr/bin/env node
/* eslint-disable no-console */
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import {parseArgs} from "node:util";
import {chromium} from "playwright";
import {collectLogicalLists, installInstrumentation, prepareChromiumPage} from "./browser-harness.mjs";
import {observeErrors} from "./errors.mjs";
import {measureInteractions} from "./interactions.mjs";
import {compactLogicalLists, digest} from "./results.mjs";
import {REPO_ROOT, startLocalServer} from "./server.mjs";
import {localFixtures} from "./sheet-fixtures.mjs";
import {readSavedHp} from "./sheet-probe.mjs";
import {noiseRule, stats} from "./sheet-results.mjs";
import {checkCatalog, installMirror, siteFixtures} from "./site-fixtures.mjs";
import {installSiteProbe, readDocument, readSearch} from "./site-probe.mjs";

const {values: options} = parseArgs({options: {
	out: {type: "string"},
	catalog: {type: "string"},
	compare: {type: "string"},
	pages: {type: "string"},
	runs: {type: "string", default: "1"},
	channel: {type: "string", default: "chrome"},
	profile: {type: "boolean"},
	direct: {type: "boolean"},
	revisit: {type: "boolean"},
	history: {type: "string"},
	interactions: {type: "boolean"},
	controls: {type: "boolean"},
	touch: {type: "boolean"},
}});
const pages = options.pages?.split(",") ?? (options.controls ? ["index"] : [
	"index", "items", "spells", "bestiary", "classes", ...options.catalog ? ["crafting"] : [], "actions", "charactersheet",
]);
const runs = Number(options.runs);
assert.ok(options.out && Number.isSafeInteger(runs) && runs > 0, "Specify --out file and positive --runs");
assert.ok(["chrome", "chromium"].includes(options.channel));
assert.ok(!options.history || ["enabled", "disabled"].includes(options.history), "Use --history enabled|disabled");
assert.ok(!options.revisit || (!options.direct && !options.history && pages.every(it => !["index", "charactersheet"].includes(it))), "Use --revisit with reference-page menu loads only");
const queries = ["fireball", "shield", "dragon", "in:sp fire", "sword", "in:itm", "magic missile", "fireball source:xphb", "longsword", "zznosuchspell", "fireball"];
const fixture = siteFixtures(options.catalog, {interrupt: options.controls});
const server = await startLocalServer({before: [fixture.serve, localFixtures("present")]});
const device = {viewport: options.touch ? {width: 390, height: 844} : {width: 1440, height: 1000}, hasTouch: !!options.touch, deviceScaleFactor: 1, serviceWorkers: "block"};
const timeoutMs = 30000;
const browser = await chromium.launch({
	channel: options.channel === "chrome" ? "chrome" : undefined,
	args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"],
	ignoreDefaultArgs: options.history === "enabled" ? ["--disable-back-forward-cache"] : [],
});
const {out, catalog, compare, ...flags} = options;
const report = {
	config: {
		series: "site-trusted-v1",
		pages,
		device,
		browser: browser.version(),
		flags,
		headless: true,
		cpuThrottle: 1,
		host: [os.platform(), os.release(), os.arch(), os.cpus()[0].model],
		queries,
		catalog: catalog ? "public-mirror" : "lean",
		fixture: fixture.digest,
		search: fixture.search,
	},
	revision: execFileSync("git", ["rev-parse", "HEAD"], {encoding: "utf8"}).trim(),
	samples: [],
};

function summarize (samples) {
	const groups = new Map();
	function add (operation, ms, tasks) {
		if (!groups.has(operation)) groups.set(operation, []);
		groups.get(operation).push({ms, tasks});
	}
	for (const sample of samples) {
		if (sample.responseMs == null) continue;
		add(sample.operation, sample.responseMs, sample.longTasks);
		if (sample.usableMs != null) add(`${sample.operation}:usable`, sample.usableMs, sample.usableLongTasks);
		for (const scenario of sample.interactions?.scenarios || []) {
			if (!scenario.skipped) add(`${sample.operation}:${scenario.name}`, scenario.responseMs, scenario.longTaskTotalMs);
		}
	}
	return Object.fromEntries([...groups].map(([operation, entries]) => {
		const values = entries.map(it => it.ms);
		const noise = noiseRule(values);
		const {n, median, p75} = stats(values);
		const isOpening = /^(direct|result|menu|revisit-menu):[^:]+(:usable)?$/.test(operation);
		const threshold = noise ? Math.max(isOpening ? 100 : 1000 / 60, 0.1 * median, 2 * noise.noiseMs) : null;
		const worst = Math.max(...values);
		const taskMedian = stats(entries.map(it => it.tasks)).median;
		console.log(`${operation}: n=${n} median=${Math.round(median)} p75=${Math.round(p75)} worst=${Math.round(worst)} long-task median=${Math.round(taskMedian)} ms${!noise ? " (screen only)" : noise.repeat ? " (repeat: >20% spread)" : ""}`);
		return [operation, {n, median, p75, worst, taskMedian, threshold, repeat: noise?.repeat ?? null}];
	}));
}

async function profile (cdp, action) {
	if (!options.profile) return action();
	await cdp.send("Profiler.enable");
	await cdp.send("Profiler.start");
	const result = await action();
	const {profile} = await cdp.send("Profiler.stop");
	const frames = new Map(profile.nodes.map(({id, callFrame: f}) => [id, `${f.functionName} ${f.url.replace(server.origin, "")}:${f.lineNumber + 1}`]));
	const self = new Map();
	profile.samples.forEach((id, i) => {
		const key = frames.get(id);
		self.set(key, (self.get(key) || 0) + profile.timeDeltas[i] / 1000);
	});
	result.profile = [...self].sort((a, b) => b[1] - a[1]).slice(0, 35);
	return result;
}

async function sampleSearch (page, cdp, term) {
	const input = page.locator(".omni__input");
	await input.focus();
	await input.selectText();
	await page.evaluate(() => {
		globalThis.__site.keys = [];
		globalThis.__site.search = null;
	});
	await input.pressSequentially(term);
	await page.waitForFunction(term => globalThis.__site.search?.term === term && globalThis.__site.search.paint, term);
	const {identities, hrefs, ...timing} = await page.evaluate(readSearch);
	const nodes = await cdp.send("Memory.getDOMCounters");
	const heap = await cdp.send("Runtime.getHeapUsage");
	const content = {term, count: identities.length, ordered: digest(identities), hrefs};
	if (term === "fireball") assert.equal(hrefs[0], "spells.html#fireball_xphb");
	if (term === "zznosuchspell") assert.equal(identities.length, 0);
	else assert.ok(identities.length, `No results for ${term}`);
	return {...timing, nodes, heap: heap.usedSize, content};
}

async function verifySearchControls (page, cdp) {
	const baseline = await sampleSearch(page, cdp, "shield");
	await page.evaluate(() => {
		const backing = globalThis.OmnisearchBacking;
		const original = backing.pGetResults;
		backing.pGetResults = async function (...args) {
			const results = await original.apply(this, args);
			await new Promise(resolve => setTimeout(resolve, 250));
			return results;
		};
	});
	const delayed = await sampleSearch(page, cdp, "shield");
	assert.deepEqual(delayed.content, baseline.content);
	assert.ok(delayed.responseMs - baseline.responseMs > 200, "Handler delay not observed");
	await page.evaluate(() => document.querySelector(".omni__lnk-name").textContent = "wrong");
	await assert.rejects(page.evaluate(readSearch), /Wrong or hidden/);
	return {handlerDelayMs: delayed.responseMs - baseline.responseMs, wrongResultRejected: true};
}

async function logicalState (page) {
	const logical = compactLogicalLists(await page.evaluate(collectLogicalLists));
	assert.deepEqual(logical.errors, []);
	assert.ok(logical.counter.ok && logical.lists.length);
	const {loadedDigest, matchingDigest, sourceConfiguration} = logical;
	return {loadedDigest, matchingDigest, sourceConfiguration, counts: logical.lists.map(list => [list.loadedCount, list.matchingCount])};
}

async function openDestination (page, name, method) {
	const url = `${server.origin}/${name}.html`;
	if (method === "direct") await page.goto(url);
	else {
		if (method === "menu") {
			if (options.touch) await page.locator(".page__btn-toggle-nav").click();
			await page.locator("#navbar > .dropdown--navbar").filter({has: page.locator(`a[href="${name}.html"]`)}).locator(":scope > a").click();
		}
		await page.evaluate(() => globalThis.__site.navigation = true);
		const target = method === "menu" ? `#navbar a[href="${name}.html"]` : ".omni__row-result a[href='spells.html#fireball_xphb']";
		// Keyboard activation avoids starting a hover-only detail request which
		// would be cancelled by the very navigation we are testing.
		if (method === "result") await page.locator(target).first().press("Enter");
		else await page.locator(target).first().click();
		await page.waitForURL(`${url}*`);
	}
	const sheet = name === "charactersheet";
	await page.waitForFunction(({sheet, method}) => {
		if (sheet) return globalThis.__site.loaded && !document.querySelector("#charsheet-loading-overlay") && document.querySelector("[data-mobile-first-run-action='blank']")?.getClientRects().length;
		if (!globalThis.__perfHarness?.listReadyMs || !document.querySelector("#listcontainer .ve-lst__row a, #list .ve-lst__row a")?.getClientRects().length) return false;
		return method !== "result" || (location.hash === "#fireball_xphb" && document.querySelector("#pagecontent")?.innerText.includes("Fireball"));
	}, {sheet, method});
	const timing = await page.evaluate(async method => {
		const click = method === "direct" ? null : JSON.parse(sessionStorage.getItem("perf-click"));
		const paint = await globalThis.__site.paint();
		return {click, paint, responseMs: paint + (click ? performance.timeOrigin - click.start : 0), hash: location.hash};
	}, method);
	if (method !== "direct") assert.equal(timing.click.href, method === "menu" ? `${name}.html` : "spells.html#fireball_xphb");
	if (method === "result") {
		assert.equal(timing.hash, "#fireball_xphb");
		await page.locator("#pagecontent").getByText("Fireball", {exact: true}).first().waitFor();
	}
	return timing;
}

async function visit (page, cdp, name, method) {
	const timing = await profile(cdp, () => openDestination(page, name, method));
	const {usedSize: heap} = await cdp.send("Runtime.getHeapUsage");
	checkCatalog(await page.evaluate(() => globalThis.BrewUtil2.getLocalBrewLoadStatus()), fixture.sources);
	const document = await page.evaluate(readDocument);
	if (method !== "direct") assert.ok(document.cacheHits, "No hits in primed HTTP cache");
	const content = {hash: timing.hash, merged: document.merged};
	let draftId;
	if (name !== "charactersheet") {
		content.logical = await logicalState(page);
		const row = page.locator("#listcontainer .ve-lst__row a, #list .ve-lst__row a").nth(1);
		const href = await row.getAttribute("href");
		assert.ok(href && href !== timing.hash);
		const oldDetail = await page.locator("#pagecontent").innerText();
		await row.click();
		await page.waitForFunction(({href, oldDetail, name}) => {
			const text = document.querySelector("#pagecontent")?.innerText;
			return location.hash === href && text?.trim() && text !== oldDetail && (name === "classes"
				|| globalThis.__perfHarness.getLists().some(list => list.visibleItems.some(item =>
					item.ix === globalThis.Hist.lastLoadedId && `#${item.data.hashCurr ?? item.data.hash ?? item.values.hash}` === href)));
		}, {href, oldDetail, name});
		content.selected = href;
		if (name === "items") {
			await page.waitForFunction(href => {
				const item = dbg_page._dataList[Hist.lastLoadedId];
				const header = document.querySelector("#pagecontent th.ve-stats__th-name");
				const title = header?.querySelector(".ve-stats__h-name");
				return item && dbg_page._lastRender?.entity === item && title?.getClientRects().length
					&& title.innerText.trim() === (item._displayName || item.name)
					&& header.dataset.source === item.source && `#${header.dataset.hash}` === href
					&& document.querySelector(".ve-itm__btn-add-character")?.getClientRects().length;
			}, href);
		}
	} else {
		await page.locator("[data-mobile-first-run-action='blank']").click();
		const field = page.locator("#charsheet-ipt-hp-temp");
		await field.click();
		draftId = await page.evaluate(() => charSheet.getState().getId());
		assert.ok(draftId && await field.inputValue() === "0", "Expected a pristine blank character");
		await field.press("ArrowUp");
		await page.waitForFunction(id => charSheet._currentCharacterId === id && charSheet.getState().getId() === id
			&& charSheet.getState().getTempHp() === 1 && document.querySelector("[data-charsheet-combat-hp-temp]")?.textContent === "+1 temp", draftId);
		content.tempHp = 1;
	}
	const sample = {operation: `${method}:${name}`, ...timing, heap, document, content};
	if (name === "items" || name === "charactersheet") {
		const end = await page.evaluate(() => globalThis.__site.paint());
		sample.usableMs = timing.responseMs + end - timing.paint;
		sample.usableLongTasks = await page.evaluate(end => globalThis.__site.tasks
			.filter(task => task.startTime < end).reduce((ms, task) => ms + task.duration, 0), end);
	}
	if (draftId) {
		const reader = await page.context().newPage();
		try {
			await reader.goto(`${server.origin}/perf-store`);
			await reader.addScriptTag({path: `${REPO_ROOT}/lib/localforage.js`});
			const {saved} = await reader.evaluate(readSavedHp, {id: draftId, hp: {field: "temp", value: 1}});
			assert.equal(saved.length, 1, "Unexpected additional character");
			await page.waitForFunction(id => !charSheet._readActiveCharacterMirror(id), draftId);
		} finally { await reader.close(); }
	}
	if (options.history && method === "menu" && name !== "charactersheet") {
		// Restored documents fire pageshow again, not load.
		await page.goBack({waitUntil: "commit"});
		await page.waitForURL(`${server.origin}/${name}.html${timing.hash}`, {waitUntil: "commit"});
		await page.goBack({waitUntil: "commit"});
		await page.waitForURL(`${server.origin}/index.html`, {waitUntil: "commit"});
		await page.locator(".omni__input").waitFor();
		await page.waitForFunction(() => globalThis.BrewUtil2?.getLocalBrewLoadStatus()?.processing === "merged");
		checkCatalog(await page.evaluate(() => globalThis.BrewUtil2.getLocalBrewLoadStatus()), fixture.sources);
		await page.evaluate(() => globalThis.__site.paint());
		sample.back = await page.evaluate(() => globalThis.__site.shows.at(-1));
		await page.goForward({waitUntil: "commit"});
		await page.waitForFunction(() => globalThis.__perfHarness?.listReadyMs != null);
		sample.forward = await page.evaluate(() => globalThis.__site.shows.at(-1));
		assert.deepEqual(await logicalState(page), content.logical);
		checkCatalog(await page.evaluate(() => globalThis.BrewUtil2.getLocalBrewLoadStatus()), fixture.sources);
		console.log("History pageshow.persisted:", sample.back.persisted, sample.forward.persisted);
	}
	if (options.interactions && ["items", "spells"].includes(name)) {
		if (options.profile) {
			await page.evaluate(() => {
				const filter = globalThis.dbg_page._pageFilter;
				const original = filter.toDisplay;
				const values = new Set();
				const input = document.querySelector("#lst__search");
				globalThis.__site.filters = {};
				filter.toDisplay = function (...args) {
					values.add(args[0]);
					const key = `${values.size}:${input.value || "(clear)"}`;
					const phase = globalThis.__site.filters[key] ??= {calls: 0, ms: 0};
					const start = performance.now();
					phase.calls++;
					try { return original.apply(this, args); } finally { phase.ms += performance.now() - start; }
				};
			});
		}
		sample.interactions = await measureInteractions(page, {pageName: name, timeoutMs});
		if (options.profile) sample.filters = await page.evaluate(() => globalThis.__site.filters);
		for (const scenario of sample.interactions.scenarios) if (scenario.skipped) console.warn(`${scenario.name}: ${scenario.skipped}`);
		content.interactions = sample.interactions.scenarios.map(({name, skipped, logical}) => [name, skipped ?? null, logical?.matchingDigest ?? null]);
	}
	return sample;
}

async function openHome (page) {
	await page.goto(`${server.origin}/index.html`);
	await page.waitForFunction(() => ["merged", "failed"].includes(globalThis.BrewUtil2?.getLocalBrewLoadStatus()?.processing));
	return page.evaluate(() => globalThis.BrewUtil2.getLocalBrewLoadStatus());
}

async function session (name) {
	const context = await browser.newContext(device);
	try {
		await context.addInitScript(installMirror, fixture.redirects);
		await context.addInitScript(installSiteProbe, {profile: !!options.profile});
		await context.addInitScript({content: `if (!/\\/(index|charactersheet)\\.html$/.test(location.pathname)) (${installInstrumentation})();`});
		const page = await context.newPage();
		page.setDefaultTimeout(timeoutMs);
		const observed = observeErrors(page, {isLocal: true});
		const cdp = await prepareChromiumPage(page, {isClearCache: true});
		const font = fs.readFileSync(`${REPO_ROOT}/fonts/Cinzel-Variable.woff2`, "base64");
		const image = fs.readFileSync(`${REPO_ROOT}/favicon-16x16.png`, "base64");
		await cdp.send("Fetch.enable", {patterns: [
			{urlPattern: "https://fonts.googleapis.com/*"},
			{urlPattern: "https://raw.githubusercontent.com/*", resourceType: "Font"},
			{urlPattern: "https://raw.githubusercontent.com/*", resourceType: "Image"},
			{urlPattern: `${server.origin}/img/*`, resourceType: "Image"},
		]});
		cdp.on("Fetch.requestPaused", ({requestId, resourceType}) => cdp.send("Fetch.fulfillRequest", {
			requestId,
			responseCode: 200,
			responseHeaders: [
				{name: "Content-Type", value: resourceType === "Font" ? "font/woff2" : resourceType === "Image" ? "image/png" : "text/css"},
				{name: "Access-Control-Allow-Origin", value: "*"},
			],
			body: resourceType === "Font" ? font : resourceType === "Image" ? image : "",
		}));
		const samples = [];
		if (!options.direct || name === "index") {
			const status = await openHome(page);
			if (options.controls && catalog) {
				assert.ok(status.failed.length && observed.requestErrors.includes(`503 ${server.origin}/perf-public/0.json`));
				assert.throws(() => checkCatalog(status, fixture.sources), /Incomplete catalog/);
				return [{operation: "interrupted", content: {rejected: true, failed: status.failed.length}}];
			}
			checkCatalog(status, fixture.sources);
		}
		if (name === "index") {
			assert.ok(await page.evaluate(() => !globalThis.OmnisearchBacking._searchIndex), "Eager index construction");
			await page.evaluate(() => globalThis.__site.watchSearch());
			for (const [i, term] of queries.entries()) {
				const sample = await profile(cdp, () => sampleSearch(page, cdp, term));
				samples.push({operation: i ? `repeat:${term}` : "first:fireball", ...sample});
			}
			samples[0].document = await page.evaluate(readDocument);
			samples[0].content.merged = samples[0].document.merged;
			if (options.controls) samples[0].controls = await verifySearchControls(page, cdp);
			else {
				samples.push(await visit(page, cdp, "spells", "result"));
				await page.evaluate(() => globalThis.__site.watchSearch());
				const revisit = await sampleSearch(page, cdp, "fireball");
				assert.equal(revisit.content.ordered, samples[0].content.ordered, "Result order changed across pages");
				samples.push({operation: "revisit:fireball", ...revisit, document: await page.evaluate(readDocument)});
			}
		} else {
			samples.push(await visit(page, cdp, name, options.direct ? "direct" : "menu"));
			if (options.revisit) {
				checkCatalog(await openHome(page), fixture.sources);
				const revisit = await visit(page, cdp, name, "menu");
				revisit.operation = `revisit-menu:${name}`;
				assert.deepEqual(revisit.content, samples[0].content, "Warm menu revisit changed page content");
				samples.push(revisit);
			}
		}
		await page.waitForTimeout(80);
		// Rapid history traversal can cancel Chrome's own favicon fetch.
		if (options.history) {
			const aborted = `${server.origin}/favicon.svg: net::ERR_ABORTED`;
			for (const failure of observed.requestErrors.filter(it => it === aborted)) {
				observed.warnings.push(failure);
				console.warn(failure);
			}
			observed.requestErrors = observed.requestErrors.filter(it => it !== aborted);
		}
		assert.deepEqual(observed.requestErrors, []);
		assert.deepEqual(observed.consoleErrors, []);
		for (const sample of samples) {
			const {tasks} = sample.document ?? samples[0].document;
			const start = sample.input ?? 0;
			sample.longTasks = tasks.filter(task => task.startTime < sample.paint && task.startTime + task.duration > start)
				.reduce((total, task) => total + task.duration, 0);
		}
		samples[0].warnings = observed.warnings;
		return samples;
	} finally { await context.close(); }
}

try {
	console.log(report.config.series, browser.version(), report.config.catalog, "loopback; fresh contexts; external fonts/images and missing /img stubbed, workers and DNS blocked. Two-frame proxy, not INP. Usable includes automation to Items detail or a synthetic blank Sheet HP edit; readback outside timing. CPU profiles only with --profile; list flows only with --interactions.");
	if (!catalog) console.log("Lean control: no installed or public brew. Crafting requires public sources and is excluded by default.");
	const baseline = compare && JSON.parse(fs.readFileSync(compare));
	if (baseline) assert.deepEqual(report.config, baseline.config, "Incompatible site workloads");
	for (let run = 0; run < runs; run++) {
		for (const name of pages) {
			console.log(`Session ${run + 1}: ${name}`);
			const samples = await session(name);
			for (const sample of samples) {
				console.log(sample.operation, Math.round(sample.responseMs ?? 0), sample.content.count ?? sample.content.logical?.counts ?? sample.content, sample.controls ?? "");
				report.samples.push({run, ...sample});
			}
			fs.writeFileSync(out, JSON.stringify(report));
		}
	}
	if (baseline) {
		const outcomes = data => data.samples.map(({run, operation, content}) => [run, operation, content]);
		assert.deepEqual(outcomes(baseline), outcomes(report), "Changed result identities, ordering, selection, filters or coverage");
	}
	report.summary = summarize(report.samples);
	fs.writeFileSync(out, JSON.stringify(report));
} finally {
	await browser.close();
	server.stop();
}
