// SOURCE ONLY: unrun. These injected-I/O checks do not qualify PostgreSQL or an installed browser.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import test from "node:test";
import {
	assertOriginalConstraints,
	baselineQuery,
	runBaseline,
	validateBaselineSnapshot,
} from "../../server/scripts/restore-drill-baseline.mjs";
import {
	bffClientAddressSql,
	readBffDatabaseRole,
	readInput,
	validateReadbackInput,
	withReadbackResources,
} from "../../server/scripts/restore-drill-readback.mjs";
import {R11F_MIGRATION_LEDGER_SHA256} from "../../server/src/recovery-evidence.js";

console.info("QUALIFICATION: unit/injected I/O only; no real PostgreSQL, SDK/browser, serving pair, session continuity, or restore proof.");

const ledger = JSON.parse(fs.readFileSync(new URL("./fixtures/d-ledger.json", import.meta.url), "utf8"));
const goodConstraints = () => ({
	allValidated: true,
	unvalidatedCount: 0,
	requiredFound: 6,
	requiredValid: 6,
	activeGrantIndexValid: true,
});
const snapshot = () => ({
	serverVersion: "17.6",
	serverVersionNum: "170006",
	migrations: structuredClone(ledger),
	migration0009AppliedAt: "2026-01-01T00:00:00.000000Z",
	fixtureCollision: false,
	constraints: goodConstraints(),
	entitlements: {
		invalidCount: 0,
		activeCreateGrantCount: 0,
		activePlatformOperatorCount: 1,
		activeDuplicateCount: 0,
		backfillInvalidCount: 0,
		backfillRowCount: 0,
	},
	applicationSessionCount: 0,
	counts: {accounts: 2, campaigns: 1, entitlements: 1},
});

test("exact immutable ledger fixture matches the production constant", () => {
	assert.equal(crypto.createHash("sha256").update(JSON.stringify(ledger)).digest("hex"), R11F_MIGRATION_LEDGER_SHA256);
});

test("original state permits empty historical backfill and no active create grants", () => {
	const result = validateBaselineSnapshot({snapshot: snapshot(), phase: "original"});
	assert.equal(result.status, "ready");
	assert.equal(result.entitlements.activeCreateGrantCount, 0);
	assert.equal(result.entitlements.backfillRowCount, 0);
});

for (const [label, change, error] of [
	["ledger filename", s => { s.migrations[8].filename = "0009_other.sql"; }, /filenames\/checksums/],
	["ledger checksum", s => { s.migrations[8].checksum = "0".repeat(64); }, /filenames\/checksums/],
	["ledger versions", s => { s.migrations.pop(); }, /0001-0009/],
	["ledger timestamp", s => { s.migration0009AppliedAt = null; }, /ledger timestamp/],
	["PG major", s => { s.serverVersion = "16.6"; }, /PostgreSQL 17/],
	["invalid entitlement refs", s => { s.entitlements.invalidCount = 1; }, /inconsistent/],
	["active duplicates", s => { s.entitlements.activeDuplicateCount = 1; }, /inconsistent/],
	["inconsistent backfill", s => { s.entitlements.backfillInvalidCount = 1; }, /inconsistent/],
	["no original active operator", s => { s.entitlements.activePlatformOperatorCount = 0; }, /inconsistent/],
	["fixture collision", s => { s.fixtureCollision = true; }, /fixed D harness identities/],
	["connected runtime", s => { s.applicationSessionCount = 1; }, /database role was connected/],
]) {
	test(`original-state gate still rejects ${label}`, () => {
		const value = snapshot();
		change(value);
		assert.throws(() => validateBaselineSnapshot({snapshot: value, phase: "original"}), error);
	});
}

for (const [key, value] of [
	["allValidated", false],
	["unvalidatedCount", 1],
	["requiredFound", 5],
	["requiredValid", 5],
	["activeGrantIndexValid", false],
	["activeGrantIndexValid", undefined],
]) {
	test(`original schema admission rejects ${key}=${String(value)} (unit gate, not catalog proof)`, () => {
		assert.throws(() => assertOriginalConstraints({...goodConstraints(), [key]: value}), /identity is invalid/);
		const valueSnapshot = snapshot();
		valueSnapshot.constraints[key] = value;
		assert.throws(() => validateBaselineSnapshot({snapshot: valueSnapshot, phase: "original"}), /identity is invalid/);
	});
}

test("production baseline CLI seam submits the read-only query and preserves legacy output", () => {
	let calls = 0;
	const output = runBaseline({
		databaseUrl: "postgresql://fixture@127.0.0.1:5432/fixture_only",
		phase: "before",
		runPsql: (command, args, options) => {
			++calls;
			assert.equal(command, "psql");
			assert.ok(args.includes("--set=ON_ERROR_STOP=1"));
			assert.equal(options.input, baselineQuery);
			assert.match(options.input, /BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY/);
			assert.equal(options.timeout, 20_000);
			assert.equal(options.maxBuffer, 1024 * 1024);
			return {status: 0, stdout: JSON.stringify(snapshot())};
		},
	});
	assert.equal(calls, 1);
	assert.equal(output.fixtureCollisionChecked, true);
	assert.deepEqual(output.pendingMigrationVersions, []);
	assert.equal(output.unvalidatedConstraintCount, 0);
	assert.equal(output.status, "ready");
});

test("baseline seam refuses invalid CLI inputs before psql and rejects process/output failures", () => {
	const unexpected = () => assert.fail("psql must not be acquired");
	assert.throws(() => runBaseline({phase: "original", runPsql: unexpected}), /DATABASE_URL/);
	assert.throws(() => runBaseline({databaseUrl: "unused", phase: "other", runPsql: unexpected}), /Usage:/);
	assert.throws(() => validateBaselineSnapshot({snapshot: snapshot(), phase: "other"}), /Usage:/);
	for (const result of [{status: 1}, {error: new Error("spawn")}, {status: 0, stdout: "not json"}]) {
		assert.throws(() => runBaseline({
			databaseUrl: "postgresql://fixture@127.0.0.1:5432/fixture_only",
			phase: "original",
			runPsql: () => result,
		}), /Restore baseline query/);
	}
});

const streamOf = async function* (chunks) {
	for (const chunk of chunks) yield chunk;
};
const jsonBytes = text => Buffer.from(JSON.stringify(text), "utf8");

test("stdin accepts exactly 64 KiB of ASCII JSON, not 64 KiB plus one", async () => {
	const exact = jsonBytes("a".repeat(65534));
	assert.equal(exact.byteLength, 65536);
	assert.equal((await readInput(streamOf([exact]))).length, 65534);
	await assert.rejects(readInput(streamOf([Buffer.concat([exact, Buffer.from(" ")])])), {code: "INPUT_TOO_LARGE"});
});

test("stdin counts UTF-8 bytes through split multibyte chunks at the actual threshold", async () => {
	const value = "\u00e9".repeat(32767);
	const exact = jsonBytes(value);
	assert.equal(exact.byteLength, 65536);
	assert.equal(JSON.stringify(value).length, 32769);
	const chunks = [exact.subarray(0, 2), exact.subarray(2, 33), exact.subarray(33, 65535), exact.subarray(65535)];
	assert.equal(await readInput(streamOf(chunks)), value);
	await assert.rejects(readInput(streamOf([...chunks, Buffer.from(" ")])), {code: "INPUT_TOO_LARGE"});
});

test("stdin refuses overflow before requesting another chunk or reaching EOF", async () => {
	let progressedBeyondOverflow = false;
	let returned = false;
	const chunks = async function* () {
		try {
			yield Buffer.alloc(65536, 0x20);
			yield Buffer.from("x");
			progressedBeyondOverflow = true;
			throw new Error("overflow must already have stopped the reader");
		} finally {
			returned = true;
		}
	};
	await assert.rejects(readInput(chunks()), {code: "INPUT_TOO_LARGE"});
	assert.equal(progressedBeyondOverflow, false);
	assert.equal(returned, true);
});

test("stdin explicitly rejects empty/truncated JSON, invalid UTF-8 and non-byte streams", async () => {
	await assert.rejects(readInput(streamOf([])), {code: "INVALID_INPUT"});
	await assert.rejects(readInput(streamOf([Buffer.from("{\"x\":")])), {code: "INVALID_INPUT"});
	for (const malformed of [Buffer.from([0x22, 0xff, 0x22]), Buffer.from([0x22, 0xc3])]) {
		await assert.rejects(readInput(streamOf([malformed])), {code: "INVALID_INPUT_UTF8"});
	}
	await assert.rejects(readInput(streamOf(["{}"])), {code: "INPUT_STREAM_NOT_BYTES"});
	const original = new Error("fixture stream failure");
	const broken = async function* () { yield Buffer.from("{"); throw original; };
	await assert.rejects(readInput(broken()), error => error.code === "INPUT_READ_FAILED" && error.cause === original);
});

const roleRow = address => ({
	current_user: "hub_runtime",
	client_address: address,
	can_login: true,
	superuser: false,
	bypass_rls: false,
	create_role: false,
	create_database: false,
	database_create: false,
	schema_create: false,
	owns_hub_tables: false,
	owner_membership: false,
});

const rolePool = rows => {
	const queries = [];
	let releases = 0;
	const client = {
		query: async sql => {
			queries.push(sql);
			return {rows: sql.includes("pg_stat_activity") ? rows : []};
		},
		release: () => ++releases,
	};
	return {pool: {connect: async () => client}, queries, releases: () => releases};
};

test("role oracle retains exact address and every privilege rejection (mock boundary only)", async () => {
	const address = "172.18.0.5";
	const good = rolePool([roleRow(address)]);
	const observed = await readBffDatabaseRole({pool: good.pool, address});
	assert.equal(observed.sourceAddressMatches, true);
	assert.equal(good.releases(), 1);
	assert.ok(good.queries.some(sql => sql.includes(`${bffClientAddressSql} AS client_address`)));
	for (const changed of [
		[],
		[roleRow("172.18.0.6")],
		[roleRow("172.18.0.5/32")],
		...Object.keys(roleRow(address)).filter(key => !["client_address"].includes(key)).map(key => [{
			...roleRow(address),
			[key]: typeof roleRow(address)[key] === "boolean" ? !roleRow(address)[key] : "not_runtime",
		}]),
		[roleRow(address), roleRow("172.18.0.6")],
	]) {
		const fixture = rolePool(changed);
		await assert.rejects(readBffDatabaseRole({pool: fixture.pool, address}), {code: "BFF_DATABASE_ROLE_PRIVILEGE_MISMATCH"});
		assert.equal(fixture.releases(), 1);
	}
});

const input = () => ({
	runId: "11111111-1111-4111-8111-111111111111",
	phase: "current-d",
	origin: "https://127.0.0.1:5443",
	metricsToken: "fixture-not-a-credential".repeat(2),
	testSourceRoot: "/unused-fixture-root",
	bffAddress: "172.18.0.5",
	auditDatabaseUrl: "postgresql://fixture@127.0.0.1:5432/hub",
	baselineOutbox: {pending: 0, failed: 0},
	sessions: ["owner", "player", "outsider"].map((role, index) => ({
		role,
		accountId: `${index + 1}1111111-1111-4111-8111-111111111111`,
		cookie: `__Host-hub_session=non-secret-fixture-${role}`,
		csrfToken: "non-secret-fixture-csrf".repeat(2),
	})),
	toolchain: {
		packageLockSha256: "0".repeat(64),
		playwrightVersion: "unused",
		browserRevision: "unused",
		nodeExecutablePath: "/unused/node",
		nodeExecutableSha256: "0".repeat(64),
		playwrightCliPath: "/unused/cli",
		playwrightCliSha256: "0".repeat(64),
		browserExecutablePath: "/unused/browser",
		browserExecutableSha256: "0".repeat(64),
	},
});

test("address admission requires a real bare IPv4 address, not suffix stripping", () => {
	assert.doesNotThrow(() => validateReadbackInput(input()));
	for (const address of ["172.18.0.5/32", "999.18.0.5", "172.018.0.5", "::ffff:172.18.0.5"]) {
		assert.throws(() => validateReadbackInput({...input(), bffAddress: address}), {code: "INPUT_SCHEMA_INVALID"});
	}
});

const resources = failures => {
	const calls = [];
	const errors = Object.fromEntries(["launch", "pool", "main", "context-a", "context-b", "browser", "end"]
		.map(key => [key, new Error(`fixture-${key}`)]));
	const perform = key => {
		calls.push(key);
		if (failures.includes(key)) throw errors[key];
	};
	const browser = {close: async () => perform("browser")};
	const pool = {end: async () => perform("end")};
	const chromium = {launch: async options => {
		assert.deepEqual(options, {headless: true, executablePath: "/checked-fixture/browser"});
		perform("launch");
		return browser;
	}};
	const pg = {Pool: class {
		constructor (options) {
			assert.equal(options.max, 1);
			assert.equal(options.connectionString, "fixture-only");
			perform("pool");
			return pool;
		}
	}};
	const run = async ({browser: acquiredBrowser, auditPool, contexts}) => {
		assert.equal(acquiredBrowser, browser);
		assert.equal(auditPool, pool);
		contexts.push({close: async () => perform("context-a")}, {close: async () => perform("context-b")});
		perform("main");
		return "fixture-result";
	};
	return {
		calls,
		errors,
		run,
		options: {chromium, pg, browserPath: "/checked-fixture/browser", auditDatabaseUrl: "fixture-only"},
	};
};

test("resource scope uses the supplied checked executable and releases every acquired resource", async () => {
	const fixture = resources([]);
	assert.equal(await withReadbackResources(fixture.options, fixture.run), "fixture-result");
	assert.deepEqual(fixture.calls, ["launch", "pool", "main", "context-a", "context-b", "browser", "end"]);
});

for (const [failures, expectedCalls] of [
	[["launch"], ["launch"]],
	[["pool"], ["launch", "pool", "browser"]],
	[["main"], ["launch", "pool", "main", "context-a", "context-b", "browser", "end"]],
]) {
	test(`resource acquisition/main failure ${failures[0]} retains the original error`, async () => {
		const fixture = resources(failures);
		await assert.rejects(withReadbackResources(fixture.options, fixture.run), error => error === fixture.errors[failures[0]]);
		assert.deepEqual(fixture.calls, expectedCalls);
	});
}

for (const failures of [
	["browser"], ["end"], ["context-a"], ["context-a", "context-b", "browser", "end"],
	["main", "context-a", "context-b", "browser", "end"], ["pool", "browser"],
]) {
	test(`independent release preserves failures: ${failures.join(",")}`, async () => {
		const fixture = resources(failures);
		const mainKey = failures.find(key => ["main", "pool"].includes(key));
		const releaseKeys = failures.filter(key => !["main", "pool"].includes(key));
		await assert.rejects(withReadbackResources(fixture.options, fixture.run), error => {
			assert.ok(error instanceof AggregateError);
			const cleanup = mainKey ? error.errors[1] : error;
			assert.equal(cleanup.code, "READBACK_CLEANUP_FAILED");
			assert.deepEqual(cleanup.errors, releaseKeys.map(key => fixture.errors[key]));
			if (mainKey) {
				assert.equal(error.code, "READBACK_FAILED_WITH_CLEANUP_ERRORS");
				assert.equal(error.cause, fixture.errors[mainKey]);
				assert.equal(error.errors[0], fixture.errors[mainKey]);
			}
			return true;
		});
		assert.equal(fixture.calls.at(-1), mainKey === "pool" ? "browser" : "end");
	});
}
