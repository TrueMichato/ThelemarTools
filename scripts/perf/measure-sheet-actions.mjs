#!/usr/bin/env node
/* eslint-disable no-console */
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {parseArgs} from "node:util";
import {chromium} from "playwright";
import {observeErrors} from "./errors.mjs";
import {digest} from "./results.mjs";
import {REPO_ROOT, startLocalServer} from "./server.mjs";
import {DEVICES, localFixtures, roster, TARGET} from "./sheet-fixtures.mjs";
import {CATALOGS, stats} from "./sheet-results.mjs";

const {values: opts} = parseArgs({options: {
	out: {type: "string"},
	compare: {type: "string"},
	device: {type: "string", default: "desktop"},
	channel: {type: "string", default: "chrome"},
	cycles: {type: "string", default: "10"},
	sessions: {type: "string", default: "3"},
	rows: {type: "string", default: "40"},
	flow: {type: "string", default: "all"},
	profile: {type: "boolean"},
}});
const cycles = Number(opts.cycles);
const sessions = Number(opts.sessions);
const rows = Number(opts.rows);
assert.ok(opts.out && Object.hasOwn(DEVICES, opts.device) && ["chrome", "chromium"].includes(opts.channel), "Specify --out FILE, --device desktop|narrow and --channel chrome|chromium");
assert.ok([cycles, sessions, rows].every(n => Number.isSafeInteger(n) && n > 0) && rows >= 3, "Use positive cycles and sessions and at least three inventory rows");
assert.ok(["all", "gear", "pickers"].includes(opts.flow), "Use --flow all|gear|pickers");
const actors = roster("complex");
actors[0].name = actors[1].name;
const report = {
	version: "sheet-actions-v1",
	revision: execFileSync("git", ["rev-parse", "HEAD"], {cwd: REPO_ROOT, encoding: "utf8"}).trim(),
	startedAt: new Date().toISOString(),
	platform: `${process.platform}/${process.arch}`,
	channel: opts.channel,
	device: opts.device,
	viewport: DEVICES[opts.device],
	cpuThrottle: 1,
	storage: "fresh context, routed font, worker blocked, synthetic B1P",
	cycles,
	sessions,
	rows,
	flow: opts.flow,
	profile: !!opts.profile,
	fixtureDigest: digest(actors),
	samples: [],
	errors: [],
};

// Use the catalog's real normalization, but only for setup, never for the timed edit.
function setup ({target, rows, profile, catalogKeys}) {
	const cs = window.charSheet;
	const state = cs.getState();
	const brew = BrewUtil2.getLocalBrewLoadStatus();
	if (brew.processing !== "merged" || brew.failed.length || !brew.loaded.some(entry => entry.sources.includes("B1P"))) throw new Error("Missing fixture pack");
	const catalog = Object.fromEntries(catalogKeys.map(key => [key, cs[key].length]));
	const ids = {};
	for (const [key, name, source] of [["shield", "Shield", "PHB"], ["ring", "Ring of Protection", "DMG"], ["weapon", "Longsword", "PHB"]]) {
		const item = cs._itemsData.find(i => i.name === name && i.source === source);
		if (!item) throw new Error(`Missing ${name}`);
		state.addItem({...CharacterSheetItemUtils.getNormalizedCatalogItem({item, state}), equipped: key === "ring"});
		ids[key] = state.getItems().at(-1).id;
	}
	const gear = cs._itemsData.filter(i => i.source === "PHB" && i.type === "G" && i.name);
	for (let i = 3; i < rows; i++) {
		const item = gear[(i - 3) % gear.length];
		state.addItem(CharacterSheetItemUtils.getNormalizedCatalogItem({item, state}));
	}
	cs.renderCharacter();
	const probe = window.__actionProbe = {target, phases: {}, tasks: []};
	new PerformanceObserver(list => {
		for (const entry of list.getEntries()) probe.tasks.push([entry.startTime, entry.duration]);
	}).observe({type: "longtask"});
	if (profile) {
		for (const [label, obj, methods] of [
			["sheet", cs, ["_renderCharacter", "_saveCurrentCharacter", "_writeActiveCharacterMirror", "_renderAttacks", "_renderResources", "_renderActiveStates", "switchToTab"]],
			["inventory", cs._inventory, ["_syncArmorState", "_rehydrateInventoryItemEffects", "_updateItemBonuses", "_renderItemList", "_renderItemRow", "_renderEquippedItems", "render"]],
			["respec", cs._respec._engine, ["syncCleanDraft", "begin", "getValidation"]],
			["state", state, ["getItems", "getFeatureCalculations", "getItemPowers", "getEfaArtificerTinkerOptions", "_getEfaTinkersMagicCatalogOptions", "toJson", "syncEquippedAcState", "setItemEquipped", "setItemAttuned"]],
			...["_combat", "_spells", "_features", "_respec"].map(name => [name, cs[name], ["render"]]),
		]) {
			for (const method of methods) {
				const original = obj[method];
				if (typeof original !== "function") throw new Error(`No ${label}.${method}`);
				obj[method] = function (...args) {
					const phase = probe.phases[`${label}.${method}`] ??= {calls: 0, ms: 0};
					phase.calls++;
					const start = performance.now();
					try { return original.apply(this, args); } finally { phase.ms += performance.now() - start; }
				};
			}
		}
	}
	return cs.saveCharacter().then(saved => {
		if (!saved) throw new Error("Setup not saved");
		return {ids, ac: state.getAc(), save: state.getSaveMod("con"), count: state.getItems().length, catalog};
	});
}

// The start and the second frame are recorded in the document. Neither Playwright's
// locator polling nor the independent storage check is the user-facing endpoint.
function arm (goal) {
	const probe = window.__actionProbe;
	const cs = window.charSheet;
	probe.phases = {};
	const event = goal.query == null ? "click" : "input";
	probe.result = null;
	const inputFramesMs = [];
	const resolve = value => probe.result = value;
	const start = e => {
		if (!e.isTrusted) return;
		if (event === "input") requestAnimationFrame(() => inputFramesMs.push(performance.now() - e.timeStamp));
		if (goal.query != null && e.target.value !== goal.query) return;
		window.removeEventListener(event, start, true);
		const at = e.timeStamp;
		const visible = el => el?.getClientRects().length && !el.disabled;
		const ready = () => {
			if (cs._currentCharacterId !== probe.target || cs.getState().getId() !== probe.target) return false;
			if (goal.tab) {
				return visible(document.querySelector(`#charsheet-tab-${goal.tab}.ve-active ${goal.control}`))
				&& !!document.querySelector(`#charsheet-tabs .ve-active a[href="#charsheet-tab-${goal.tab}"]`);
			}
			if (goal.picker === "shared") {
				const section = document.querySelector("#action-known-spells");
				const row = section.querySelector(".charsheet__spell-picker-item");
				return section.querySelector("input").value === goal.query && visible(row?.querySelector(".spell-toggle"))
					&& (goal.query ? row.textContent.toLowerCase().includes(goal.query) : section.querySelectorAll(".charsheet__spell-picker-item").length === goal.initial);
			}
			if (goal.picker) {
				const input = document.querySelector(".ve-ui-modal__inner .charsheet__modal-search input");
				const list = document.querySelector(".ve-ui-modal__inner .charsheet__modal-list");
				if (!list || !visible(input)) return false;
				if (goal.query == null) return document.activeElement === input && visible(list.querySelector(".charsheet__modal-list-item"));
				const row = list.querySelector(".charsheet__modal-list-item");
				if (input.value !== goal.query || !visible(row)) return false;
				const count = document.querySelector(".ve-ui-modal__inner .charsheet__modal-results-count")?.textContent;
				if (!count) return false;
				if (!goal.query) return count === goal.initial;
				return row.textContent.toLowerCase().includes(goal.query) && visible(row.querySelector(`.${goal.picker}-picker-add`));
			}
			const row = document.querySelector(`#charsheet-inventory-list [data-item-id="${goal.id}"]`);
			const summary = document.querySelector(`#charsheet-${goal.field}-list [data-item-id="${goal.id}"]`);
			return visible(row?.querySelector(goal.button)) && !!summary === goal.active
				&& document.getElementById("charsheet-disp-ac").textContent === String(goal.ac);
		};
		let seen = false;
		const frame = () => {
			const now = performance.now();
			const correct = ready();
			if (seen && correct) return resolve({at, responseMs: now - at, phases: probe.phases, inputFramesMs});
			if (now - at > 8000) return resolve({error: "Expected view never became usable", goal});
			seen = correct;
			requestAnimationFrame(frame);
		};
		requestAnimationFrame(frame);
	};
	window.addEventListener(event, start, true);
}

async function measure (page, reader, session) {
	const {ids, ac, save, count, catalog} = await page.evaluate(setup, {target: TARGET, rows, profile: opts.profile, catalogKeys: Object.keys(CATALOGS)});
	assert.equal(count, rows);
	assert.deepEqual(catalog, {...CATALOGS, _classes: CATALOGS._classes + 1, _classFeatures: CATALOGS._classFeatures + 1});
	const cdp = await page.context().newCDPSession(page);
	const memory = [];
	const snapshot = async () => {
		await cdp.send("HeapProfiler.collectGarbage");
		memory.push({...await cdp.send("Memory.getDOMCounters"), bytes: (await cdp.send("Runtime.getHeapUsage")).usedSize});
	};
	const click = el => opts.device === "narrow" ? el.tap() : el.click();
	const samples = [];
	const run = async (name, goal, action) => {
		await page.evaluate(arm, goal);
		await action();
		await page.waitForFunction(() => !!window.__actionProbe.result, null, {timeout: 10000});
		const sample = {name, ...await page.evaluate(() => window.__actionProbe.result)};
		if (sample.error) console.error(sample);
		assert.ok(!sample.error, `${name}: ${sample.error}`);
		samples.push(sample);
		return sample;
	};
	const tab = async name => {
		const href = `#charsheet-tab-${name}`;
		let el = page.locator(`#charsheet-tabs a[href="${href}"]`);
		if (!await el.isVisible()) {
			await click(page.locator(".charsheet-mobile__tab-more > a"));
			el = page.locator(`[data-href="${href}"]`);
		}
		const control = {
			inventory: "#charsheet-btn-add-item",
			combat: "[data-charsheet-dmg-role=amount]",
			spells: "#charsheet-btn-add-spell",
			overview: "#charsheet-ipt-hp-current",
			features: "#charsheet-class-features",
			respec: "#charsheet-level-timeline > *",
		}[name];
		await run(`tab:${name}`, {tab: name, control}, () => click(el));
	};
	const timeOrigin = await page.evaluate(() => performance.timeOrigin);
	const change = async (key, active, delta) => {
		const id = ids[key];
		const field = key === "ring" ? "attuned" : "equipped";
		const button = field === "attuned" ? ".charsheet__item-attune" : ".charsheet__item-equip";
		const goal = {id, active, field, button, ac: ac + delta};
		const el = page.locator(`#charsheet-inventory-list [data-item-id="${id}"] ${button}`);
		const name = `${key}:${active ? "on" : "off"}`;
		const [sample, saved] = await Promise.all([
			run(name, goal, () => click(el)),
			reader.evaluate(async ({target, goal}) => {
				const limit = performance.now() + 10000;
				do {
					const roster = await localforage.getItem("charsheet-characters");
					const actor = roster.find(r => r.id === target);
					if (actor.inventory.find(row => row.id === goal.id)?.[goal.field] === goal.active) {
						return {at: performance.timeOrigin + performance.now(), sibling: roster.find(r => r.id !== target)};
					}
					await new Promise(resolve => setTimeout(resolve, 20));
				} while (performance.now() < limit);
				throw new Error("Equipment not saved");
			}, {target: TARGET, goal}),
		]);
		sample.durableMs = saved.at - timeOrigin - sample.at;
		assert.ok(sample.durableMs >= 0);
		assert.deepEqual(saved.sibling, actors[0]);
		await page.waitForFunction(id => !window.charSheet._readActiveCharacterMirror(id), TARGET);
		const actual = await page.evaluate(id => {
			const state = window.charSheet.getState();
			return {ac: state.getAc(), save: state.getSaveMod("con"), attack: !!document.querySelector(`[data-attack-id="auto_${id}"]`)};
		}, ids.weapon);
		assert.equal(actual.ac, goal.ac);
		assert.equal(actual.save, save + Number(key === "ring" && active));
		assert.equal(actual.attack, key === "weapon" && active);
	};
	await tab("inventory");
	await snapshot();
	for (let i = 0; opts.flow !== "pickers" && i < cycles; i++) {
		await change("shield", true, 2);
		await tab("combat");
		await tab("inventory");
		await change("shield", false, 0);
		await change("ring", true, 1);
		await change("ring", false, 0);
		await change("weapon", true, 0);
		await change("weapon", false, 0);
		await tab("spells");
		await tab("features");
		await tab("respec");
		await tab("overview");
		await tab("inventory");
		if (!i || i === cycles - 1) await snapshot();
	}
	for (const [picker, queries] of [["item", ["longsword", "dagger"]], ["spell", ["fireball", "magic missile"]]]) {
		if (opts.flow === "gear") break;
		if (picker === "spell") await tab("spells");
		for (let i = 0; i < 2; i++) {
			await run(`open:${picker}`, {picker}, () => click(page.locator(`#charsheet-btn-add-${picker}`)));
			const search = page.locator(".ve-ui-modal__inner .charsheet__modal-search input");
			const initial = await page.locator(".ve-ui-modal__inner .charsheet__modal-results-count").textContent();
			assert.match(initial, /[0-9]+ (items|spells) found/i);
			for (let j = 0; j < cycles; j++) {
				const query = queries[j % 2];
				const sample = await run(`search:${picker}`, {picker, query}, async () => {
					await search.selectText();
					await search.pressSequentially(query);
				});
				const result = await page.locator(".ve-ui-modal__inner .charsheet__modal-list-item").evaluateAll(els => els.map(el => [el.dataset.spellName, el.dataset.spellSource, el.textContent.trim(), el.querySelector("a")?.hash]));
				assert.ok(result.length && result.every(([, , text]) => text.toLowerCase().includes(query)));
				sample.query = query;
				sample.resultDigest = digest(result);
			}
			await run(`clear:${picker}`, {picker, query: "", initial}, () => search.fill(""));
			await page.keyboard.press("Escape");
			await search.waitFor({state: "hidden"});
		}
	}
	if (opts.flow !== "gear") {
		// Mount the real shared Level Up section without timing construction of a whole wizard.
		await page.evaluate(() => {
			const section = CharacterSheetSpellPicker.renderKnownSpellPicker({
				className: "Sorcerer",
				classSource: "PHB",
				spellCount: 1,
				cantripCount: 0,
				maxSpellLevel: 3,
				allSpells: window.charSheet._spellsData,
				onSelect: spells => { window.__actionProbe.selected = spells; },
			});
			section.id = "action-known-spells";
			document.querySelector("#charsheet-tab-spells").prepend(section);
		});
		const section = page.locator("#action-known-spells");
		const search = section.locator(".charsheet__spell-picker-search");
		const initial = await section.locator(".charsheet__spell-picker-item").count();
		assert.ok(initial > 50);
		for (let i = 0; i < cycles; i++) {
			const query = i % 2 ? "magic missile" : "fireball";
			const sample = await run("search:shared", {picker: "shared", query}, () => search.pressSequentially(query));
			const names = await section.locator(".charsheet__spell-picker-item").evaluateAll(els => els.map(el => [
				el.querySelector(".charsheet__spell-picker-item-name").textContent,
				el.querySelector(".charsheet__spell-picker-item-source").textContent,
			]));
			assert.ok(names.length && names.every(([name]) => name.toLowerCase().includes(query)));
			sample.query = query;
			sample.resultDigest = digest(names);
			if (i === cycles - 1) {
				await click(section.locator(".spell-toggle").first());
				const selection = await page.evaluate(() => window.__actionProbe.selected.map(s => [s.name, Parser.sourceJsonToAbv(s.source)]));
				assert.deepEqual(selection, [names[0]]);
			}
			await run("clear:shared", {picker: "shared", query: "", initial}, () => search.fill(""));
		}
		await section.evaluate(el => el.remove());
	}
	await snapshot();
	const tasks = await page.evaluate(() => window.__actionProbe.tasks);
	for (const s of samples) {
		s.longestTaskMs = Math.max(0, ...tasks.filter(([at, ms]) => at < s.at + s.responseMs && at + ms > s.at).map(([, ms]) => ms));
	}
	report.samples.push({session, catalog, samples, memory});
	for (const name of new Set(samples.map(s => s.name))) {
		const values = samples.filter(s => s.name === name);
		const summary = stats(values.map(v => v.responseMs));
		const durable = stats(values.map(v => v.durableMs));
		console.log(session, name, `n=${summary.n} first=${Math.round(values[0].responseMs)} median=${Math.round(summary.median)} p75=${Math.round(summary.p75)} worst=${Math.round(Math.max(...values.map(v => v.responseMs)))}ms`, durable ? `durable median=${Math.round(durable.median)}ms` : "");
	}
}

const browser = await chromium.launch({channel: opts.channel === "chrome" ? "chrome" : undefined, args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1", "--disable-background-networking"]});
const server = await startLocalServer({before: [localFixtures("present")]});
try {
	report.browser = browser.version();
	console.log(opts.channel, report.browser, opts.device, opts.flow, "Headless, 1x CPU, synthetic Sheet on loopback, no worker or HTTP cache. Click or last input to two frames; not INP. Shared picker is mounted without the full wizard.", opts.profile ? "Instrumented: synchronous phases overlap." : "");
	for (let i = 0; i < sessions; i++) {
		const context = await browser.newContext({...DEVICES[opts.device], serviceWorkers: "block"});
		try {
			const reader = await context.newPage();
			await reader.goto(`${server.origin}/perf-store`);
			await reader.addScriptTag({path: path.join(REPO_ROOT, "lib/localforage.js")});
			await reader.evaluate(async actors => {
				await localforage.setItem("charsheet-characters", actors);
				if (localforage.driver() !== localforage.INDEXEDDB) throw new Error("IndexedDB unavailable");
			}, actors);
			const page = await context.newPage();
			const errors = observeErrors(page, {isLocal: true});
			await page.route("https://fonts.googleapis.com/**", route => route.fulfill({contentType: "text/css", body: ""}));
			await page.goto(`${server.origin}/charactersheet.html?id=${TARGET}`);
			await page.waitForFunction(id => window.charSheet?._currentCharacterId === id && !document.querySelector("#charsheet-loading-overlay"), TARGET);
			await measure(page, reader, i);
			assert.deepEqual([...errors.consoleErrors, ...errors.requestErrors], []);
		} finally { await context.close(); }
		fs.writeFileSync(opts.out, JSON.stringify(report));
	}
	if (opts.compare) {
		const baseline = JSON.parse(fs.readFileSync(opts.compare, "utf8"));
		assert.ok(baseline.finishedAt && !baseline.errors.length);
		for (const key of ["version", "browser", "channel", "platform", "device", "viewport", "cpuThrottle", "storage", "cycles", "sessions", "rows", "flow", "profile", "fixtureDigest"]) {
			assert.deepEqual(report[key], baseline[key], `Unmatched ${key}`);
		}
		const outcomes = r => r.samples.map(({catalog, samples}) => [catalog, samples.map(s => [s.name, s.query, s.resultDigest, Number.isFinite(s.durableMs)])]);
		assert.deepEqual(outcomes(report), outcomes(baseline), "Action coverage or ordered results changed");
	}
	report.finishedAt = new Date().toISOString();
} catch (err) {
	report.errors.push(err.message);
	throw err;
} finally {
	fs.writeFileSync(opts.out, JSON.stringify(report));
	server.stop();
	await browser.close();
}
