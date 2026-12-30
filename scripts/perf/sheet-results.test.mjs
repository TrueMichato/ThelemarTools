import assert from "node:assert/strict";
import {test} from "node:test";
import {BOOK_RESPONSES, OTHER, PARENT_BOOK, TARGET, roster} from "./sheet-fixtures.mjs";
import {controlErrors, indexedBookErrors, noiseRule, stats, summarize, verifyRoster} from "./sheet-results.mjs";

test("the indexed primer must reach the real parent and outage samples must use saved content", () => {
	const books = Object.keys(BOOK_RESPONSES).map(key => ({key, ok: true}));
	const primer = {pack: "indexed", cache: "cold", books, parentVerified: true};
	assert.deepEqual(indexedBookErrors(primer), []);
	assert.notDeepEqual(indexedBookErrors({...primer, books: books.filter(row => !row.key.endsWith("perf-parent.json"))}), []);
	const retained = {pack: "retained", cache: "primed", books: [], parentVerified: true, bookStatus: {source: "active"}};
	assert.deepEqual(indexedBookErrors(retained), []);
	assert.notDeepEqual(indexedBookErrors({...retained, books}), []);
	assert.notDeepEqual(indexedBookErrors({...retained, bookStatus: null}), []);
	assert.notDeepEqual(indexedBookErrors({...retained, parentVerified: false}), []);
	const failed = {...retained, books: [{key: books[0].key, ok: false}], bookStatus: {source: "active", phase: "failed", reason: "update"}};
	assert.notDeepEqual(indexedBookErrors(failed), []);
	assert.deepEqual(indexedBookErrors({...failed, notice: true}), []);
});

test("a cold parent refusal requires the direct file and indexes, no saved rules and an actual denial", () => {
	const books = Object.keys(BOOK_RESPONSES).map(key => ({key, ok: key !== PARENT_BOOK}));
	const bookStatus = {source: "network", phase: "failed", reason: "catalog", files: 0, failedSource: "B1Base"};
	const trial = {pack: "missing-parent", books, bookStatus, blocked: true, notice: true};
	assert.deepEqual(indexedBookErrors(trial), []);
	for (const bad of [
		{books: books.filter(row => row.ok)},
		{books: books.filter(row => !row.key.includes("index-sources"))},
		{books: [...books, {key: PARENT_BOOK, ok: true}]},
		{bookStatus: {...bookStatus, source: "active"}},
		{blocked: false},
	]) assert.notDeepEqual(indexedBookErrors({...trial, ...bad}), []);
});

test("a duplicate's edit, a second damaged row or a lost ID cannot satisfy readback", () => {
	const rows = roster("roster");
	const update = {field: "current", value: 10};
	const check = saved => verifyRoster(saved, rows, TARGET, update, "roster");
	const saved = structuredClone(rows);
	saved[0].hp = {...saved[0].hp, current: 10};
	assert.equal(check(saved), false);
	saved.at(-1).hp = {...saved.at(-1).hp, current: 10};
	assert.equal(check(saved), false);
	saved[0] = rows[0];
	assert.equal(check(saved.toReversed()), true);
	saved[1] = saved[0];
	assert.equal(check(saved), false);
});

test("correct HP cannot hide a lost local feature or override", () => {
	const rows = roster("complex");
	const saved = structuredClone(rows);
	const target = saved.at(-1);
	const check = () => verifyRoster(saved, rows, TARGET, {field: "current", value: 62}, "complex");
	target.hp.current = 62;
	assert.equal(check(), false);
	target.features = [{name: "Path Sense", classSource: "B1P"}];
	assert.equal(check(), true);
	delete target.skillAbilityOverrides;
	assert.equal(check(), false);
});

test("only valid edits count; switch latency starts at selection, blocked cases have no readiness", () => {
	const base = {path: "switch", errors: [], longTasks: [], actionMs: 1000, network: {}, modules: {requests: 4}};
	const runs = [1040, 1010, 1020, 1030].map(acceptedMs => ({...base, acceptedMs, durableMs: acceptedMs + 45}));
	const summary = summarize(runs);
	assert.deepEqual(summary.actionToAcceptedMs, {n: 4, median: 25, p75: 30});
	assert.equal(summary.acceptToDurableMs.median, 45);
	assert.deepEqual(summary.noise, noiseRule([40, 10, 20, 30]));
	const failed = summarize([...runs, {...base, acceptedMs: 1001, errors: ["wrong ID"]}]);
	assert.equal(failed.failures, 1);
	assert.equal(failed.noise, null);
	assert.deepEqual(failed.acceptedMs, summary.acceptedMs);
	const blocked = summarize([{...base, blockedMs: 1030, acceptedMs: null}]);
	assert.equal(blocked.acceptedMs, null);
	assert.equal(blocked.actionToAcceptedMs, null);
	assert.equal(blocked.actionToBlockedMs.median, 30);
});

test("noise floors protect short paths, and a large spread calls for a repeat", () => {
	assert.equal(noiseRule([10, 15]), null);
	assert.equal(noiseRule([199, 200, 201]).minimumImprovementMs, 100);
	assert.deepEqual(noiseRule([1990, 2000, 2010]), {noiseMs: 100, minimumImprovementMs: 200, repeat: false});
	assert.equal(noiseRule([1500, 2000, 2500]).repeat, true);
	assert.equal(stats([30, 10, 20]).p75, 30);
});

test("a generic error or time spent before Resume is not causal control evidence", () => {
	const wrong = {controlHits: 1, actualId: OTHER, errors: [`Wrong character: expected ${TARGET}, got ${OTHER}`]};
	const reference = {actionMs: 1000, acceptedMs: 1400, errors: []};
	const delay = {
		controlHits: 1,
		toolsLoadedMs: 900,
		actionMs: 1000,
		acceptedMs: 6400,
		phases: {_pLoadCharacter_: {firstStart: 1010, ms: 5300, lastEnd: 6310}},
		errors: [],
	};
	assert.deepEqual(controlErrors({reference, wrong, delay}, 5000), []);
	assert.equal(controlErrors({reference, wrong: {...wrong, errors: ["timeout"]}, delay}, 5000).length, 1);
	assert.equal(controlErrors({reference, wrong, delay: {...delay, actionMs: 6000}}, 5000).length, 1);
});
