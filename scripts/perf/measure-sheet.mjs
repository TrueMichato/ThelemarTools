#!/usr/bin/env node
/* eslint-disable no-console */
import fs from "node:fs";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {parseArgs, isDeepStrictEqual} from "node:util";
import {chromium} from "playwright";
import {prepareChromiumPage} from "./browser-harness.mjs";
import {observeErrors} from "./errors.mjs";
import {digest} from "./results.mjs";
import {startLocalServer, REPO_ROOT} from "./server.mjs";
import {BOOK_RESPONSES, DEVICES, PACK, PARENT_BOOK, TARGET, OTHER, localFixtures, roster} from "./sheet-fixtures.mjs";
import {installSheetProbe, collectSheetProbe} from "./sheet-probe.mjs";
import {controlErrors, probeErrors, summarize, verifyRoster} from "./sheet-results.mjs";

const {values: options} = parseArgs({options: {
	out: {type: "string"},
	runs: {type: "string", default: "3"},
	controls: {type: "boolean"},
	auto: {type: "boolean"},
	device: {type: "string"},
	pack: {type: "string"},
	fixture: {type: "string"},
	path: {type: "string"},
	cache: {type: "string"},
	channel: {type: "string", default: "chromium"},
}});
if (!["chromium", "chrome"].includes(options.channel)) throw new Error("Use --channel chromium or chrome");
const repeats = Number(options.runs);
if (!options.out || !Number.isInteger(repeats) || repeats < 1) throw new Error("Specify --out FILE and a positive integer --runs (default 3)");
if (options.auto && (options.controls || options.fixture === "empty" || options.pack === "interrupted")) throw new Error("--auto is a separate saved-character comparison with the pack present");
const indexed = ["indexed", "retained", "missing-parent"].includes(options.pack);
if (indexed && (options.controls || options.fixture !== "complex")) throw new Error("Indexed book trials require --fixture complex; run --controls separately.");
if (options.pack === "retained" && options.cache !== "primed") throw new Error("Retained trials require --cache primed to save the books before the outage.");
if (options.pack === "missing-parent" && (options.cache !== "cold" || options.auto)) throw new Error("Missing-parent trials require --cache cold and a manual or direct opening.");
const delayMs = 5000;
const storeScript = fs.readFileSync(path.join(REPO_ROOT, "lib/localforage.js"), "utf8");
const cases = {empty: ["start"], simple: ["saved", "resume", "switch"], complex: ["saved", "resume", "switch"], roster: ["saved", "resume", "switch"]};
const fixtures = choices("fixture", Object.keys(cases)).filter(key => options.auto ? key !== "empty" : !options.path || cases[key].includes(options.path));
if (!fixtures.length || (options.auto && options.path)) throw new Error("Specify a compatible --path start|saved|resume|switch or use --auto separately");
function choices (key, values) {
	if (!options[key]) return values;
	if (!values.includes(options[key])) throw new Error(`--${key} must be one of ${values.join(", ")}`);
	return [options[key]];
}

// This independent page never loads the Sheet, its StorageUtil fallback, or its rescue mirror.
async function seed (context, origin, rows) {
	const reader = await context.newPage();
	await reader.goto(`${origin}/perf-store`);
	await reader.addScriptTag({content: storeScript});
	await reader.evaluate(async ({rows, auto, target}) => {
		localStorage.clear();
		await localforage.clear();
		if (localforage.driver() !== localforage.INDEXEDDB) throw new Error("IndexedDB unavailable");
		if (auto) {
			localStorage.setItem("charsheet-last-character-id", target);
			rows[0]._savedAt = 101; // Newest is NOT the remembered ID.
		}
		if (rows.length) await localforage.setItem("charsheet-characters", rows);
	}, {rows, auto: options.auto, target: TARGET});
	return reader;
}

async function exercise (page, reader, run, rows) {
	const start = run.path === "start";
	const fromLanding = start || run.path === "resume";
	const hp = start ? {field: "temp", value: 1} : {field: "current", value: rows.at(-1).hp.current - 1};
	await page.waitForFunction(() => globalThis.__sheetPerf.toolsLoadedMs != null && !document.querySelector("#charsheet-loading-overlay"));
	let id = TARGET;
	if (fromLanding) {
		const button = page.locator(`[data-mobile-first-run-action="${start ? "blank" : "resume"}"]`);
		await button.waitFor({state: "visible"});
		const landing = await button.evaluate(el => {
			const s = globalThis.charSheet;
			const actions = ["create", "import", "blank"].every(action => document.querySelector(`[data-mobile-first-run-action="${action}"]`)?.getClientRects().length);
			if (!actions || !s._isPristineCharacterDraft() || s._selCharacter.value) throw new Error("Expected the pristine start actions");
			return {draft: s._currentCharacterId, value: el.value, ms: performance.now()};
		});
		run.startMs = landing.ms;
		if (start) id = landing.draft;
		else if (landing.value !== TARGET) throw new Error("Resume points to the wrong stable ID");
		await button.click();
	} else if (run.path === "switch") {
		const select = page.locator("#charsheet-sel-character");
		const validSource = await select.evaluate((el, {other, target}) => el.value === other && globalThis.charSheet._state.getId() === other
			&& el.options[el.options.length - 1].value === target, {other: OTHER, target: TARGET});
		if (!validSource) throw new Error("Switch source or final option is incorrect");
		// Native typeahead selects the next "Test…" option, including an identical duplicate.
		await select.press("t");
	}

	if (run.blocked) {
		const dialog = page.getByRole("dialog", {name: "Class rules unavailable"});
		await dialog.waitFor({state: "visible"});
		run.blockedMs = await dialog.evaluate(el => {
			if (!el.textContent.includes("Wayfinder (B1P)")) throw new Error("Missing required pack not identified");
			return performance.now();
		});
		const saved = await reader.evaluate(() => localforage.getItem("charsheet-characters"));
		const active = await page.evaluate(() => globalThis.charSheet._state.getId());
		const sourcePreserved = run.path === "switch" ? active === OTHER : !rows.some(row => row.id === active);
		run.originalPreserved = sourcePreserved && isDeepStrictEqual(saved.find(row => row.id === TARGET), rows.at(-1));
		return;
	}

	if (["resume", "switch"].includes(run.path)) {
		await page.waitForFunction(id => globalThis.charSheet._state.getId() === id && new URL(location.href).searchParams.get("id") === id, id);
	}
	const actual = await page.evaluate(({id, hp, start, rowsCount}) => {
		const s = globalThis.charSheet;
		const state = s._state;
		if (state.getId() !== id) return state.getId();
		if (!id || s._currentCharacterId !== id || s._selCharacter.value !== (start ? "" : id)
			|| new URL(location.href).searchParams.get("id") !== (start ? null : id)
			|| s._savedCharacters.length !== rowsCount) throw new Error("Controller, roster, selection or URL mismatch");
		if ((start ? state.getTempHp() : state.getCurrentHp()) !== (start ? 0 : hp.value + 1)) throw new Error("Incorrect initial HP");
		globalThis.__sheetPerf.editId = id;
		globalThis.__sheetPerf.expectedHp = hp.value;
		return id;
	}, {id, hp, start, rowsCount: rows.length});
	if (actual !== id) {
		run.actualId = rows.some(row => row.id === actual) ? actual : "unsaved draft";
		throw new Error(`Wrong character: expected ${start ? "draft" : id}, got ${run.actualId}`);
	}
	const field = page.locator(`#charsheet-ipt-hp-${hp.field}`);
	await field.click();
	await page.keyboard.press(start ? "ArrowUp" : "ArrowDown");
	await page.waitForFunction(() => globalThis.__sheetPerf.acceptedMs != null);

	const {saved, observedAt} = await reader.evaluate(async ({id, hp}) => {
		const deadline = performance.now() + 5000;
		do {
			const saved = await localforage.getItem("charsheet-characters");
			if (saved?.find(row => row.id === id)?.hp[hp.field] === hp.value) return {saved, observedAt: performance.timeOrigin + performance.now()};
			await new Promise(resolve => setTimeout(resolve, 10));
		} while (performance.now() < deadline);
		throw new Error("HP edit absent from canonical IndexedDB");
	}, {id, hp});
	run.durableMs = observedAt - await page.evaluate(() => performance.timeOrigin);
	if (!verifyRoster(saved, rows, id, hp, run.fixture)) throw new Error("Durable roster mismatch or non-target HP changed");
	await page.waitForFunction(id => !globalThis.charSheet._readActiveCharacterMirror(id), id);
	run.outcomeVerified = await page.evaluate(({id, hp, fixture, abilities}) => {
		const s = globalThis.charSheet;
		const state = s._state;
		if (state.getId() !== id || s._currentCharacterId !== id || s._selCharacter.value !== id
			|| new URL(location.href).searchParams.get("id") !== id || document.querySelector(`#charsheet-ipt-hp-${hp.field}`).valueAsNumber !== hp.value
			|| (hp.field === "temp" ? state.getTempHp() : state.getCurrentHp()) !== hp.value) return false;
		if (fixture === "empty") return true;
		if (!Object.entries(abilities).every(([key, value]) => state.getAbilityScore(key) === value
			&& document.querySelector(`#charsheet-ability-${key}-score`)?.textContent === String(value))) return false;
		const features = state.getFeatures();
		if (!features.some(it => it.name === "Second Wind" && it.classSource === "PHB")) return false;
		if (fixture !== "complex") return true;
		const calc = state.getFeatureCalculations();
		return calc.actionSurgeUses === 1 && calc.hasArcaneRecovery && state.getSkillAbility("athletics") === "int"
			&& state.getSkillMod("athletics") === 6 && features.some(it => it.classSource === "B1P" && it.name === "Path Sense" && it.entries?.length > 0);
	}, {id, hp, fixture: run.fixture, abilities: rows.at(-1)?.abilities});
	if (indexed) {
		run.parentVerified = await page.evaluate(() => charSheet.getState().getFeatures().some(feature =>
			feature.classSource === "B1P" && feature.name === "Path Sense" && feature.entries?.includes("Follow the parent trail.")));
	}
}

async function measure (context, origin, scenario) {
	const rows = roster(scenario.fixture);
	const reader = await seed(context, origin, rows);
	const page = await context.newPage();
	page.setDefaultTimeout(15000);
	const observed = observeErrors(page, {isLocal: true});
	const missingParent = scenario.pack === "missing-parent";
	const run = {...scenario, blocked: missingParent || (scenario.pack === "interrupted" && scenario.fixture === "complex"), fontStubs: 0, errors: [], ...observed};
	page.on("console", msg => {
		if (msg.type() === "warning") run.warnings.push(msg.text());
	});
	try {
		const cdp = await prepareChromiumPage(page, {isClearCache: scenario.cache === "cold"});
		const patterns = [{urlPattern: "https://fonts.googleapis.com/*"}];
		if (indexed) {
			run.books = [];
			patterns.push({urlPattern: "https://raw.githubusercontent.com/*"});
		}
		cdp.on("Fetch.requestPaused", ({requestId, request}) => {
			if (request.url.startsWith("https://fonts.googleapis.com/")) {
				run.fontStubs++;
				return cdp.send("Fetch.fulfillRequest", {requestId, responseCode: 200, responseHeaders: [{name: "Content-Type", value: "text/css"}], body: ""});
			}
			const url = new URL(request.url);
			const key = url.origin + url.pathname;
			const book = BOOK_RESPONSES[key];
			if (!book) run.errors.push(`Unexpected book URL: ${key}`);
			const ok = !!book && scenario.pack !== "retained" && !(missingParent && key === PARENT_BOOK);
			run.books.push({key, ok});
			return cdp.send("Fetch.fulfillRequest", {
				requestId,
				responseCode: ok ? 200 : 503,
				responseHeaders: [
					{name: "Content-Type", value: "application/json"},
					{name: "Access-Control-Allow-Origin", value: "*"},
					{name: "Cache-Control", value: "public, max-age=0, must-revalidate"},
				],
				body: Buffer.from(JSON.stringify(ok ? book : {})).toString("base64"),
			});
		});
		await cdp.send("Fetch.enable", {patterns});
		await page.addInitScript(installSheetProbe, {control: scenario.control, target: TARGET, other: OTHER, delayMs});
		const query = scenario.path === "saved" ? `?id=${TARGET}` : scenario.path === "switch" ? `?id=${OTHER}` : "";
		await page.goto(`${origin}/charactersheet.html${query}`, {waitUntil: "commit"});
		await exercise(page, reader, run, rows);
		if (indexed) {
			// Finishing a snapshot write is required to prime a new document, not part of HP latency.
			await page.waitForFunction(() => !["loading", "saving", "checking"].includes(BrewUtil2.getPublicBookCacheStatus?.()?.phase));
			run.bookStatus = await page.evaluate(() => BrewUtil2.getPublicBookCacheStatus?.() ?? null);
		}
	} catch (error) {
		run.errors.push(error.message);
	} finally {
		// Drain observer delivery and deferred exceptions outside the measured endpoints.
		await page.waitForTimeout(100);
		Object.assign(run, await page.evaluate(collectSheetProbe));
		await page.close();
		await reader.close();
	}
	const interrupted = scenario.pack === "interrupted";
	if (interrupted && !run.requestErrors.includes(`503 ${origin}/homebrew/b1.json`)) run.errors.push("Pack interruption did not reach the loader");
	const retained = scenario.pack === "retained";
	const bookFailure = msg => (retained || missingParent) && run.books?.some(({key, ok}) => !ok && msg.split("?")[0] === `503 ${key}`);
	run.errors.push(...run.requestErrors.filter(msg => !bookFailure(msg) && (!interrupted || msg !== `503 ${origin}/homebrew/b1.json`)));
	const updateFailed = run.bookStatus?.reason === "update" && run.requestErrors.some(bookFailure);
	const parentFailed = missingParent && run.requestErrors.includes(`503 ${PARENT_BOOK}`);
	if (missingParent && !parentFailed) run.errors.push("Parent interruption did not reach the loader");
	run.errors.push(...run.consoleErrors.filter(msg => !((updateFailed || parentFailed) && /^Failed to load resource: the server responded with a status of 503 /.test(msg))
		&& (!interrupted || !/^Failed to load (?:resource: the server responded with a status of 503 |local homebrew from URL "homebrew\/b1\.json": Error: .*status=503 )/.test(msg))));
	run.errors.push(...run.warnings.filter(msg => /failed|fallback|missing|unresolved/i.test(msg) && !msg.includes("sw-injector.js")
		&& !(updateFailed && msg.startsWith("[Public books] Error: Book request failed (503)."))
		&& !(parentFailed && msg.startsWith("Could not combine books: Error: Book request failed (503)."))));
	if (!run.errors.length) run.errors.push(...probeErrors(run));
	return run;
}

const browser = await chromium.launch({channel: options.channel === "chrome" ? "chrome" : undefined, args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"]});
const report = {
	readinessVersion: "sheet-trusted-hp-v1",
	revision: execFileSync("git", ["rev-parse", "HEAD"], {cwd: REPO_ROOT, encoding: "utf8"}).trim(),
	startedAt: new Date().toISOString(),
	browser: browser.version(),
	channel: options.channel,
	platform: `${process.platform}/${process.arch}`,
	node: process.version,
	devices: DEVICES,
	cpuThrottle: 1,
	fixtureDigest: digest([indexed ? BOOK_RESPONSES : PACK, ...Object.keys(cases).map(roster)]),
	repeats,
	auto: !!options.auto,
	policy: indexed
		? "Loopback, synthetic public book + indirect parent via CDP, no SW, DNS blocked. Primed = same-origin HTTP and persistent books; retained = refuse all remote books after the primer. Missing-parent = cold refusal of only the indirect parent."
		: "Loopback, synthetic pack; Google Fonts CSS stubbed, other DNS blocked; no SW; fresh storage, primed HTTP only",
	series: {},
	errors: [],
};
const write = () => fs.writeFileSync(options.out, JSON.stringify(report, null, 2));
async function series (origin, scenario) {
	const key = Object.values(scenario).join("/");
	const group = report.series[key] = {runs: []};
	const open = () => browser.newContext({...DEVICES[scenario.device], serviceWorkers: "block"});
	const primed = scenario.cache === "primed" ? await open() : null;
	try {
		if (primed) {
			group.primer = await measure(primed, origin, {...scenario, pack: indexed ? "indexed" : scenario.pack, cache: "cold"});
			if (group.primer.errors.length) report.errors.push(`${key} primer: ${group.primer.errors.join("; ")}`);
		}
		for (let i = 0; i < repeats; i++) {
			const context = primed ?? await open();
			try {
				const run = await measure(context, origin, scenario);
				group.runs.push(run);
				if (run.errors.length) report.errors.push(`${key} #${i + 1}: ${run.errors.join("; ")}`);
			} finally {
				if (!primed) await context.close();
			}
		}
	} finally {
		await primed?.close();
	}
	group.summary = summarize(group.runs);
	const metric = scenario.path === "switch" ? group.summary.actionToAcceptedMs : group.summary.acceptedMs;
	const blocked = group.summary.blockedMs;
	const cacheReport = indexed ? ` | source: ${group.runs.map(r => r.bookStatus?.source || "unreported").join(", ")}; parent verified: ${group.runs.filter(r => r.parentVerified).length}/${repeats}; successful book requests${primed ? " after primer" : ""}: ${group.runs.flatMap(r => r.books || []).filter(r => r.ok).length}` : "";
	console.log(key, metric ? `accepted n=${metric.n} median=${Math.round(metric.median)} p75=${Math.round(metric.p75)}ms` : blocked ? `blocked n=${blocked.n}` : "no valid samples",
		`failures=${group.summary.failures}`, group.summary.noise?.repeat ? "noisy: repeat" : "", cacheReport);
	write();
}

async function controls (origin) {
	const runs = report.controls = {delayMs};
	// The first trusted click in a fresh Chromium process can itself incur a long task.
	for (const control of ["warmup", "wrong", "reference", "delay"]) {
		const context = await browser.newContext({...DEVICES.desktop, serviceWorkers: "block"});
		try {
			const path = control === "wrong" ? "saved" : "resume";
			runs[control] = await measure(context, origin, {device: "desktop", pack: "present", cache: "cold", path, fixture: "roster", control});
		} finally {
			await context.close();
		}
	}
	if (runs.warmup.errors.length) report.errors.push(`Control warmup: ${runs.warmup.errors.join("; ")}`);
	report.errors.push(...controlErrors(runs, delayMs));
	console.log("Wrong-target rejection:", runs.wrong.errors, "Required delay / navigation delta / Resume delta (ms):", delayMs,
		runs.delay.acceptedMs - runs.reference.acceptedMs, (runs.delay.acceptedMs - runs.delay.actionMs) - (runs.reference.acceptedMs - runs.reference.actionMs));
}

try {
	write();
	console.log(report.policy, "|", report.browser, "| timings are not physical device or production results.");
	console.log("Switch: trusted selection to HP; other paths: navigation to HP. Interrupted = 503, missing required class must block. See JSON for phase reach, warnings and raw samples.");
	const packs = indexed ? [options.pack] : options.controls || options.auto ? ["present"] : choices("pack", ["present", "interrupted"]);
	for (const pack of packs) {
		const server = await startLocalServer({before: [localFixtures(pack)]});
		try {
			if (options.controls) await controls(server.origin);
			else {
				for (const device of choices("device", Object.keys(DEVICES))) {
					for (const fixture of fixtures) {
						for (const path of options.auto ? ["auto"] : choices("path", cases[fixture])) {
							for (const cache of choices("cache", ["cold", "primed"])) await series(server.origin, {device, fixture, path, pack, cache});
						}
					}
				}
			}
		} finally {
			server.stop();
		}
	}
	report.finishedAt = new Date().toISOString();
	write();
	if (report.errors.length) {
		console.error(report.errors.join("\n"));
		process.exitCode = 1;
	}
} finally {
	await browser.close();
}
