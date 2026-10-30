import fs from "node:fs";
import path from "node:path";
import {getMigrationFiles} from "../../../server/src/migration-runner.js";
import {
	BASELINE_MIGRATION_VERSION,
	MigrationWindowRefusal,
	SOURCE_0009_MIGRATION_LEDGER_SHA256,
	assertIsolatedMigrationWindowTarget,
	assertProbeTableName,
	attributeIndexBuilds,
	buildWindowRecommendation,
	getExpectedSchemaObjects,
	getLockImpact,
	getMigrationLedgerSha256,
	getNameableIndexTables,
	getStrongestLockMode,
	parseCreateIndexStatements,
	sanitizePgError,
	segmentIndexProgressSamples,
	summarizeLatencies,
} from "../../../server/src/migration-window-measurement.js";

const MIGRATIONS_DIR = path.resolve("server/migrations");
const migrations = getMigrationFiles({migrationsDir: MIGRATIONS_DIR});
const getMigration = version => migrations.find(migration => migration.version === version);

function getRefusalCode (databaseUrl, publicDomain) {
	try {
		assertIsolatedMigrationWindowTarget({databaseUrl, publicDomain});
	} catch (error) {
		expect(error).toBeInstanceOf(MigrationWindowRefusal);
		expect(error.message).not.toContain("secret");
		return error.code;
	}
	return null;
}

describe("Hub migration window measurement", () => {
	describe("target guard", () => {
		it.each([
			["postgresql://owner:secret@127.0.0.1:55432/hub", "loopback"],
			["postgres://owner:secret@localhost/hub", "loopback"],
			["postgresql://owner:secret@[::1]:5432/hub", "loopback"],
			["postgresql://owner:secret@hub-restore-db:5432/hub", "isolated-alias"],
			["postgresql://owner:secret@hub-restore-db-r12:5432/hub", "isolated-alias"],
			["postgresql://owner:secret@hub-mw-0014:5432/hub", "isolated-alias"],
		])("accepts isolated target %#", (databaseUrl, hostClass) => {
			expect(assertIsolatedMigrationWindowTarget({databaseUrl, publicDomain: "hub.example.org"})).toEqual({hostClass});
		});

		it.each([
			[undefined, "TARGET_URL_MISSING"],
			["not a url", "TARGET_URL_INVALID"],
			["mysql://owner:secret@127.0.0.1/hub", "TARGET_URL_INVALID"],
			["postgresql://owner:secret@db:5432/hub", "TARGET_LOOKS_PRODUCTION"],
			["postgresql://owner:secret@db.internal:5432/hub", "TARGET_LOOKS_PRODUCTION"],
			["postgresql://owner:secret@hub-prod-db:5432/hub", "TARGET_LOOKS_PRODUCTION"],
			["postgresql://owner:secret@127.0.0.1:5432/hub_production", "TARGET_LOOKS_PRODUCTION"],
			["postgresql://owner:secret@hub.example.org:5432/hub", "TARGET_LOOKS_PRODUCTION"],
			["postgresql://owner:secret@pg.hub.example.org:5432/hub", "TARGET_LOOKS_PRODUCTION"],
			["postgresql://owner:secret@127.0.0.1:5432/hub?host=db", "TARGET_HOST_OVERRIDE"],
			["postgresql://owner:secret@127.0.0.1:5432/hub?hostaddr=10.0.0.5", "TARGET_HOST_OVERRIDE"],
			["postgresql://owner:secret@10.0.0.5:5432/hub", "TARGET_NOT_ISOLATED"],
			["postgresql://owner:secret@192.168.1.10:5432/hub", "TARGET_NOT_ISOLATED"],
			["postgresql://owner:secret@hub-restore-db.example.org:5432/hub", "TARGET_NOT_ISOLATED"],
			["postgresql://owner:secret@postgres:5432/hub", "TARGET_NOT_ISOLATED"],
		])("refuses non-isolated target %#", (databaseUrl, code) => {
			expect(getRefusalCode(databaseUrl, "hub.example.org")).toBe(code);
		});

		it("validates probe table identifiers", () => {
			expect(assertProbeTableName("semantic_operations")).toBe("semantic_operations");
			expect(() => assertProbeTableName("hub.accounts; DROP")).toThrow(MigrationWindowRefusal);
		});
	});

	it("derives the source 0001-0009 ledger digest from the checked-in migration files", () => {
		const baseline = migrations.filter(migration => migration.version <= BASELINE_MIGRATION_VERSION);
		expect(baseline.map(migration => migration.version)).toEqual(["0001", "0002", "0003", "0004", "0005", "0006", "0007", "0008", "0009"]);
		expect(getMigrationLedgerSha256(baseline)).toBe(SOURCE_0009_MIGRATION_LEDGER_SHA256);
	});

	it("parses all twelve transactional 0014 index builds and their tables", () => {
		const sql = getMigration("0014").sql;
		const statements = parseCreateIndexStatements(sql);
		expect(statements).toHaveLength(12);
		expect(sql).not.toMatch(/CONCURRENTLY/i);
		const counts = statements.reduce((acc, statement) => ({...acc, [statement.table]: (acc[statement.table] ?? 0) + 1}), {});
		expect(counts).toEqual({semantic_operations: 6, semantic_operation_targets: 4, semantic_operation_finalizations: 2});
		expect([...getNameableIndexTables(sql)].sort()).toEqual(["semantic_operation_finalizations", "semantic_operation_targets", "semantic_operations"]);
	});

	it("does not name builds on tables whose indexes also come from table or constraint DDL", () => {
		const sql = getMigration("0011").sql;
		const nameable = getNameableIndexTables(sql);
		expect(nameable.has("semantic_operation_targets")).toBe(false);
		expect(nameable.has("semantic_operation_finalizations")).toBe(false);
	});

	it("lists expected 0010-0014 schema objects from the migration text", () => {
		const expected = getExpectedSchemaObjects(migrations.filter(migration => migration.version > BASELINE_MIGRATION_VERSION));
		for (const statement of parseCreateIndexStatements(getMigration("0014").sql)) expect(expected.indexes).toContain(statement.name);
		expect(expected.indexes).toContain("semantic_operation_targets_owner_recovery_idx");
		expect(getExpectedSchemaObjects([
			{sql: "ALTER TABLE hub.a ADD CONSTRAINT a_check CHECK (true); CREATE INDEX a_idx ON hub.a (x);"},
			{sql: "ALTER TABLE hub.a DROP CONSTRAINT a_check; DROP INDEX hub.a_idx; -- ADD CONSTRAINT ignored_comment"},
		])).toEqual({constraints: [], indexes: []});
	});

	it("classifies lock impact for probe writes and reads", () => {
		expect(getStrongestLockMode(["AccessShareLock", "ShareLock", "RowExclusiveLock"])).toBe("ShareLock");
		expect(getLockImpact("ShareLock")).toEqual({blocksWrites: true, blocksReads: false});
		expect(getLockImpact("ShareRowExclusiveLock")).toEqual({blocksWrites: true, blocksReads: false});
		expect(getLockImpact("AccessExclusiveLock")).toEqual({blocksWrites: true, blocksReads: true});
		expect(getLockImpact("RowExclusiveLock")).toEqual({blocksWrites: false, blocksReads: false});
	});

	it("summarizes latencies with nearest-rank percentiles", () => {
		expect(summarizeLatencies([])).toEqual({count: 0, p50Ms: null, p95Ms: null, p99Ms: null, maxMs: null, meanMs: null});
		const summary = summarizeLatencies([...Array(100).keys()].map(index => index + 1));
		expect(summary).toMatchObject({count: 100, p50Ms: 50, p95Ms: 95, p99Ms: 99, maxMs: 100, meanMs: 50.5});
	});

	it("segments consecutive non-concurrent index builds and names them in file order", () => {
		const build = (relation, phase, blocksDone) => ({relation, phase, tuplesTotal: 0, blocksDone});
		const samples = [
			{atMs: 0, build: build("semantic_operations", "building index: scanning table", 10)},
			{atMs: 10, build: build("semantic_operations", "building index: loading tuples in tree", 0)},
			{atMs: 20, build: build("semantic_operations", "building index: scanning table", 5)},
			{atMs: 30, build: null},
			{atMs: 40, build: build("semantic_operations", "building index: scanning table", 2)},
			{atMs: 50, build: build("semantic_operations", "building index: scanning table", 1)},
		];
		const observations = segmentIndexProgressSamples(samples);
		expect(observations.map(observation => observation.buildKey)).toEqual([1, 1, 2, 3, 4]);
		const sql = [
			"CREATE INDEX a_idx ON hub.semantic_operations (x);",
			"CREATE INDEX b_idx ON hub.semantic_operations (y);",
			"CREATE INDEX c_idx ON hub.semantic_operations (z);",
			"CREATE INDEX d_idx ON hub.semantic_operations (w);",
		].join("\n");
		const builds = attributeIndexBuilds({observations, sql, sqlEndMs: 60, pollIntervalMs: 10});
		expect(builds.map(row => row.name)).toEqual(["a_idx", "b_idx", "c_idx", "d_idx"]);
		expect(builds[0]).toMatchObject({observed: true, lowerBoundMs: 10, upperBoundMs: 30});
		expect(builds[3]).toMatchObject({lowerBoundMs: 0, upperBoundMs: 20});
	});

	it("reports unobserved builds without guessing names", () => {
		const observations = [{relation: "semantic_operations", buildKey: 1, phase: "building index: scanning table", atMs: 5}];
		const sql = "CREATE INDEX a_idx ON hub.semantic_operations (x); CREATE INDEX b_idx ON hub.semantic_operations (y); CREATE INDEX t_idx ON hub.semantic_operation_targets (x);";
		const builds = attributeIndexBuilds({observations, sql, sqlEndMs: 20, pollIntervalMs: 10});
		expect(builds).toEqual([
			expect.objectContaining({table: "semantic_operations", name: null, observed: true}),
			expect.objectContaining({table: "semantic_operations", name: null, observed: false, unobservedCount: 1}),
			expect.objectContaining({table: "semantic_operation_targets", name: "t_idx", observed: false, upperBoundMs: 10}),
		]);
	});

	it("derives escalate, abort, live-lock budget and window from measured times", () => {
		const recommendation = buildWindowRecommendation({
			migrations: [
				{version: "0011", transactionMs: 200, maxWriteStallMs: 190, maxReadStallMs: 180},
				{version: "0014", transactionMs: 4_000, maxWriteStallMs: 3_900, maxReadStallMs: 1},
			],
			grantMs: 10,
			hardwareFactor: 2,
		});
		expect(recommendation.perMigration).toEqual([
			expect.objectContaining({version: "0011", scaledTransactionMs: 400, escalateAfterMs: 2_400, abortAfterMs: 5_400, liveLockWaitBudgetMs: 9_620, blockedWritesExceedBffTimeout: false}),
			expect.objectContaining({version: "0014", scaledTransactionMs: 8_000, escalateAfterMs: 16_000, abortAfterMs: 24_000, liveLockWaitBudgetMs: 2_200, blockedWritesExceedBffTimeout: false}),
		]);
		expect(recommendation.grantAbortMs).toBe(5_020);
		expect(recommendation.windowBeforeOperatorOverheadMs).toBe(5_400 + 24_000 + 5_020);
		const slow = buildWindowRecommendation({migrations: [{version: "0014", transactionMs: 6_000, maxWriteStallMs: 6_000}], hardwareFactor: 2});
		expect(slow.perMigration[0]).toMatchObject({liveLockWaitBudgetMs: 0, blockedWritesExceedBffTimeout: true});
	});

	it("sanitizes PostgreSQL errors to code and schema names only", () => {
		const error = Object.assign(new Error("duplicate key value (id)=(secret-id)"), {
			code: "23505",
			severity: "ERROR",
			table: "semantic_operations",
			constraint: "semantic_operations_pkey",
			detail: "Key (id)=(secret-id) already exists.",
			where: "SQL statement with secret",
		});
		expect(sanitizePgError(error)).toEqual({code: "23505", severity: "ERROR", table: "semantic_operations", constraint: "semantic_operations_pkey"});
		expect(sanitizePgError(new MigrationWindowRefusal("X", "refused"))).toEqual({code: "X", message: "refused"});
		expect(sanitizePgError(null)).toEqual({code: "UNKNOWN"});
	});

	it("keeps the measurement scripts registered and refuse-by-default", () => {
		const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
		expect(pkg.scripts["hub:migration-window:measure"]).toBe("node server/scripts/measure-migration-window.mjs");
		expect(pkg.scripts["hub:migration-window:seed-synthetic"]).toBe("node server/scripts/seed-migration-window-synthetic.mjs");
		const measure = fs.readFileSync("server/scripts/measure-migration-window.mjs", "utf8");
		expect(measure).toContain("--isolated-copy");
		expect(measure).toContain("pRunMigrations");
		expect(measure).not.toMatch(/lock_timeout|statement_timeout/);
		const seed = fs.readFileSync("server/scripts/seed-migration-window-synthetic.mjs", "utf8");
		expect(seed).toContain("--synthetic-disposable");
	});
});
