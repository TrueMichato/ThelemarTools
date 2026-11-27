import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {parseArgs} from "node:util";
import pg from "pg";
import {pGrantHubDatabaseRoles} from "../src/database-roles.js";
import {getMigrationFiles, pRunMigrations} from "../src/migration-runner.js";
import {
	assertIsolatedMigrationWindowTarget,
	assertProbeTableName,
	attributeIndexBuilds,
	BASELINE_MIGRATION_VERSION,
	BFF_QUERY_TIMEOUT_MS,
	buildWindowRecommendation,
	CONTROL_PROBE_TABLE,
	DEFAULT_PROBE_TABLES,
	EVENT_REFERENCE_COLUMNS,
	getExpectedSchemaObjects,
	getLockImpact,
	getMigrationLedgerSha256,
	getStrongestLockMode,
	MIGRATION_WINDOW_RESULT_SCHEMA,
	MigrationWindowRefusal,
	parseCreateIndexStatements,
	sanitizePgError,
	segmentIndexProgressSamples,
	SOURCE_0009_MIGRATION_LEDGER_SHA256,
	summarizeLatencies,
} from "../src/migration-window-measurement.js";

// Applies the pending Hub migrations (0010-0014 at this source) to an ISOLATED
// copy at 0009 through the real migration runner, while a monitor samples the
// migrating backend's relation locks and CREATE INDEX progress and per-table
// probes measure the lock wait a concurrent reader/writer would see. Emits
// aggregate-only JSON: counts, sizes, durations, lock modes, schema object names.
// Never prints the URL, host, credentials, row identifiers, or row content.

const MIGRATIONS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../migrations");
const SAMPLE_THRESHOLDS_MS = [100, 1_000, BFF_QUERY_TIMEOUT_MS];
const USAGE = `Usage: HUB_MIGRATION_WINDOW_DATABASE_URL=postgresql://<owner>@<loopback|hub-restore-db[-id]|hub-mw-name>/<db> \\
  node server/scripts/measure-migration-window.mjs --isolated-copy \\
  [--label <scale-label>] [--output <file>] [--hardware-factor 1] \\
  [--monitor-interval-ms 10] [--probe-interval-ms 25] [--baseline-ms 2000] [--tail-ms 1000]

The target must be an isolated, otherwise idle copy at migration 0009 that is not
production. Role names come from HUB_RUNTIME_DB_ROLE / HUB_BACKUP_DB_ROLE /
HUB_OPERATIONS_DB_ROLE (default hub_runtime / hub_backup / hub_operations) and
must already exist; no passwords are read or set.`;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const round = value => value == null || !Number.isFinite(value) ? null : Math.round(value * 10) / 10;

function getNumberOption (value, label, {min, max, integer = true}) {
	const number = Number(value);
	if (!Number.isFinite(number) || number < min || number > max || (integer && !Number.isInteger(number))) {
		throw new MigrationWindowRefusal("ARGUMENT_INVALID", `${label} must be ${integer ? "an integer" : "a number"} between ${min} and ${max}.`);
	}
	return number;
}

function getOptions () {
	const {values} = parseArgs({
		options: {
			"isolated-copy": {type: "boolean", default: false},
			"label": {type: "string", default: "unlabelled"},
			"output": {type: "string"},
			"hardware-factor": {type: "string", default: "1"},
			"monitor-interval-ms": {type: "string", default: "10"},
			"probe-interval-ms": {type: "string", default: "25"},
			"baseline-ms": {type: "string", default: "2000"},
			"tail-ms": {type: "string", default: "1000"},
			"help": {type: "boolean", default: false},
		},
		strict: true,
	});
	if (values.help) return {help: true};
	if (!values["isolated-copy"]) throw new MigrationWindowRefusal("CONFIRMATION_REQUIRED", `--isolated-copy is required.\n${USAGE}`);
	if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(values.label)) throw new MigrationWindowRefusal("ARGUMENT_INVALID", "--label must match [a-z0-9][a-z0-9-]{0,39}.");
	return {
		label: values.label,
		output: values.output ? path.resolve(values.output) : null,
		hardwareFactor: getNumberOption(values["hardware-factor"], "--hardware-factor", {min: 0.1, max: 100, integer: false}),
		monitorIntervalMs: getNumberOption(values["monitor-interval-ms"], "--monitor-interval-ms", {min: 1, max: 1_000}),
		probeIntervalMs: getNumberOption(values["probe-interval-ms"], "--probe-interval-ms", {min: 1, max: 5_000}),
		baselineMs: getNumberOption(values["baseline-ms"], "--baseline-ms", {min: 0, max: 600_000}),
		tailMs: getNumberOption(values["tail-ms"], "--tail-ms", {min: 0, max: 600_000}),
	};
}

function getRoleNames () {
	return {
		runtimeRole: process.env.HUB_RUNTIME_DB_ROLE || "hub_runtime",
		backupRole: process.env.HUB_BACKUP_DB_ROLE || "hub_backup",
		operationsRole: process.env.HUB_OPERATIONS_DB_ROLE || "hub_operations",
	};
}

async function pConnect ({databaseUrl, applicationName}) {
	const client = new pg.Client({
		connectionString: databaseUrl,
		ssl: process.env.HUB_DATABASE_SSL === "false" ? false : {rejectUnauthorized: true},
		connectionTimeoutMillis: 5_000,
		application_name: applicationName,
	});
	client.on("error", () => {});
	await client.connect();
	return client;
}

async function pPreflight ({client, migrations, roles}) {
	const server = await client.query(`
		SELECT
			pg_is_in_recovery() AS in_recovery,
			current_setting('server_version_num')::int AS version_num,
			(
				SELECT count(*)::int FROM pg_stat_activity
				WHERE datname = current_database()
					AND backend_type = 'client backend'
					AND pid <> pg_backend_pid()
					AND coalesce(application_name, '') NOT LIKE 'hub-mw-%'
			) AS other_backends,
			(
				SELECT count(*)::int FROM pg_catalog.pg_constraint
				WHERE connamespace = 'hub'::regnamespace AND NOT convalidated
			) AS unvalidated_constraints
	`);
	const row = server.rows[0];
	if (row.in_recovery) throw new MigrationWindowRefusal("TARGET_IN_RECOVERY", "Target is a standby; measure on a writable isolated copy.");
	if (Math.floor(row.version_num / 10_000) !== 17) throw new MigrationWindowRefusal("TARGET_NOT_PG17", "Target must be PostgreSQL 17 to match production.");
	if (row.other_backends !== 0) throw new MigrationWindowRefusal("TARGET_NOT_IDLE", "Target database has other client connections; the isolated copy must be idle.");
	if (row.unvalidated_constraints !== 0) throw new MigrationWindowRefusal("TARGET_UNVALIDATED_CONSTRAINTS", "Target has unvalidated constraints before migration.");

	const baselineIndex = migrations.findIndex(migration => migration.version === BASELINE_MIGRATION_VERSION);
	const sourceBaseline = migrations.slice(0, baselineIndex + 1);
	if (getMigrationLedgerSha256(sourceBaseline) !== SOURCE_0009_MIGRATION_LEDGER_SHA256) {
		throw new MigrationWindowRefusal("SOURCE_BASELINE_CHANGED", "On-disk migrations 0001-0009 do not match the production 0009 ledger.");
	}
	const ledger = await client.query(`SELECT version, filename, checksum FROM hub.schema_migrations ORDER BY version`);
	if (getMigrationLedgerSha256(ledger.rows) !== SOURCE_0009_MIGRATION_LEDGER_SHA256) {
		throw new MigrationWindowRefusal("LEDGER_NOT_0009", "Target ledger must be exactly the source-derived 0001-0009 ledger.");
	}
	const pending = migrations.slice(baselineIndex + 1);
	if (!pending.length) throw new MigrationWindowRefusal("NOTHING_PENDING", "No pending migrations after 0009 at this source.");

	const roleRows = await client.query(`SELECT rolname FROM pg_roles WHERE rolname = ANY($1::text[])`, [Object.values(roles)]);
	const present = new Set(roleRows.rows.map(roleRow => roleRow.rolname));
	if (Object.values(roles).some(role => !present.has(role))) {
		throw new MigrationWindowRefusal("ROLES_MISSING", "Runtime, backup and operations roles must already exist on the isolated copy.");
	}
	return {
		serverVersionMajor: 17,
		otherClientBackends: 0,
		unvalidatedConstraintsBefore: 0,
		ledgerBeforeSha256: SOURCE_0009_MIGRATION_LEDGER_SHA256,
		pendingVersions: pending.map(migration => migration.version),
	};
}

async function pInventory ({client, tables}) {
	const result = {};
	for (const table of tables) {
		assertProbeTableName(table);
		const exists = await client.query(`SELECT to_regclass($1) IS NOT NULL AS present`, [`hub.${table}`]);
		if (!exists.rows[0].present) {
			result[table] = {present: false};
			continue;
		}
		const sizes = await client.query(`
			SELECT
				(SELECT count(*) FROM hub.${table})::bigint AS rows,
				pg_total_relation_size($1::regclass) AS total_bytes,
				pg_relation_size($1::regclass) AS heap_bytes,
				pg_indexes_size($1::regclass) AS index_bytes,
				coalesce(pg_total_relation_size(NULLIF(c.reltoastrelid, 0)), 0) AS toast_bytes,
				(SELECT count(*) FROM pg_index WHERE indrelid = $1::regclass)::int AS index_count
			FROM pg_class AS c WHERE c.oid = $1::regclass
		`, [`hub.${table}`]);
		const row = sizes.rows[0];
		const entry = {
			present: true,
			rows: Number(row.rows),
			totalBytes: Number(row.total_bytes),
			heapBytes: Number(row.heap_bytes),
			indexBytes: Number(row.index_bytes),
			toastBytes: Number(row.toast_bytes),
			indexCount: row.index_count,
		};
		const columns = EVENT_REFERENCE_COLUMNS[table];
		if (columns) {
			const present = await client.query(`
				SELECT column_name FROM information_schema.columns
				WHERE table_schema = 'hub' AND table_name = $1 AND column_name = ANY($2::text[])
			`, [table, columns]);
			const names = columns.filter(name => present.rows.some(columnRow => columnRow.column_name === name));
			if (names.length) {
				const counts = await client.query(`SELECT ${names.map(name => `count(${name})::bigint AS ${name}`).join(", ")} FROM hub.${table}`);
				entry.nonNullEventReferences = Object.fromEntries(names.map(name => [name, Number(counts.rows[0][name])]));
			}
		}
		result[table] = entry;
	}
	return result;
}

function createProbe ({client, table, kind, intervalMs, clock}) {
	const lockMode = kind === "write" ? "ROW EXCLUSIVE" : "ACCESS SHARE";
	// LOCK TABLE requests exactly the relation lock an INSERT/UPDATE/DELETE
	// (ROW EXCLUSIVE) or SELECT (ACCESS SHARE) takes, without reading or writing rows.
	const sql = `BEGIN; LOCK TABLE hub.${assertProbeTableName(table)} IN ${lockMode} MODE; COMMIT`;
	const probe = {table, kind, samples: [], stopped: false};
	probe.done = (async () => {
		while (!probe.stopped) {
			const startMs = clock();
			try {
				await client.query(sql);
				probe.samples.push({startMs, ms: clock() - startMs, status: "ok"});
			} catch (error) {
				const ms = clock() - startMs;
				await client.query("ROLLBACK").catch(() => {});
				probe.samples.push({startMs, ms, status: error?.code === "42P01" ? "absent" : "error", code: error?.code});
			}
			await sleep(intervalMs);
		}
	})();
	return probe;
}

function createMonitor ({client, migratePid, intervalMs, clock, state}) {
	const monitor = {
		stopped: false,
		pollCount: 0,
		pollGapsMs: [],
		locksByMigration: new Map(),
		progressByMigration: new Map(),
		lockWaitSamplesByMigration: new Map(),
		unnamedRelationLocksByMigration: new Map(),
	};
	let lastAt = null;
	monitor.done = (async () => {
		while (!monitor.stopped) {
			const version = state.currentVersion;
			const result = await client.query(`
				SELECT
					(
						SELECT coalesce(json_agg(json_build_object('relation', c.relname, 'mode', l.mode, 'granted', l.granted)), '[]'::json)
						FROM pg_locks AS l
						LEFT JOIN pg_class AS c ON c.oid = l.relation
						WHERE l.pid = $1 AND l.locktype = 'relation' AND l.database = (SELECT oid FROM pg_database WHERE datname = current_database())
							AND (c.oid IS NULL OR (c.relnamespace = 'hub'::regnamespace AND c.relkind IN ('r', 'p')))
					) AS locks,
					(
						SELECT json_build_object('relation', c.relname, 'phase', p.phase, 'tuplesTotal', p.tuples_total, 'blocksDone', p.blocks_done)
						FROM pg_stat_progress_create_index AS p
						LEFT JOIN pg_class AS c ON c.oid = p.relid
						WHERE p.pid = $1
						LIMIT 1
					) AS build,
					(SELECT wait_event_type FROM pg_stat_activity WHERE pid = $1) AS wait_event_type
			`, [migratePid]);
			const atMs = clock();
			if (lastAt != null) monitor.pollGapsMs.push(atMs - lastAt);
			lastAt = atMs;
			monitor.pollCount += 1;
			if (version) {
				const row = result.rows[0];
				const locks = monitor.locksByMigration.get(version) ?? new Map();
				monitor.locksByMigration.set(version, locks);
				let unnamed = 0;
				for (const lock of row.locks) {
					if (!lock.granted) continue;
					if (!lock.relation) {
						unnamed += 1;
						continue;
					}
					const entry = locks.get(lock.relation) ?? {modes: new Set(), firstSeenMs: atMs, strongestFirstSeenMs: atMs, strongest: null};
					entry.modes.add(lock.mode);
					const strongest = getStrongestLockMode(entry.modes);
					if (strongest !== entry.strongest) {
						entry.strongest = strongest;
						entry.strongestFirstSeenMs = atMs;
					}
					locks.set(lock.relation, entry);
				}
				monitor.unnamedRelationLocksByMigration.set(version, Math.max(monitor.unnamedRelationLocksByMigration.get(version) ?? 0, unnamed));
				const progress = monitor.progressByMigration.get(version) ?? [];
				monitor.progressByMigration.set(version, progress);
				const build = row.build && {
					relation: row.build.relation ?? "(uncommitted relation)",
					phase: row.build.phase,
					tuplesTotal: Number(row.build.tuplesTotal),
					blocksDone: Number(row.build.blocksDone),
				};
				progress.push({atMs, build: build || null});
				if (row.wait_event_type === "Lock") {
					monitor.lockWaitSamplesByMigration.set(version, (monitor.lockWaitSamplesByMigration.get(version) ?? 0) + 1);
				}
			}
			await sleep(intervalMs);
		}
	})();
	return monitor;
}

/** Pool facade for the real runner: one dedicated connection whose queries are timed and classified. */
function createInstrumentedPool ({client, migrations, clock, state}) {
	const versionBySql = new Map(migrations.map(migration => [migration.sql, migration.version]));
	const timeline = [];
	let current = null;
	const facade = {
		async query (text, params) {
			const startMs = clock();
			if (text === "BEGIN") {
				current = {beginStartMs: startMs};
				timeline.push(current);
			}
			const version = typeof text === "string" ? versionBySql.get(text) : undefined;
			if (version && current) {
				current.version = version;
				current.sqlStartMs = startMs;
				state.currentVersion = version;
			}
			try {
				return await client.query(text, params);
			} finally {
				const endMs = clock();
				if (current) {
					if (version) current.sqlEndMs = endMs;
					else if (typeof text === "string" && /^\s*INSERT INTO hub\.schema_migrations/.test(text)) current.ledgerMs = endMs - startMs;
					else if (text === "COMMIT" || text === "ROLLBACK") {
						current.commitStartMs = startMs;
						current.commitEndMs = endMs;
						current.outcome = text === "COMMIT" ? "committed" : "rolled-back";
						current = null;
						state.currentVersion = null;
					}
				}
			}
		},
		release () {},
	};
	return {pool: {connect: async () => facade}, timeline};
}

function getDominantPhase (phases, sample) {
	const endMs = sample.startMs + sample.ms;
	let best = null;
	let bestOverlap = -1;
	for (const phase of phases) {
		const overlap = Math.min(endMs, phase.endMs) - Math.max(sample.startMs, phase.startMs);
		if (overlap > bestOverlap) {
			best = phase;
			bestOverlap = overlap;
		}
	}
	return best;
}

function summarizeProbes ({probes, phases}) {
	const byTable = {};
	for (const probe of probes) {
		const table = byTable[probe.table] ?? {};
		byTable[probe.table] = table;
		const perPhase = {};
		for (const phase of phases) {
			// A sample belongs to the phase its [start, end] interval overlaps most, so a probe that
			// started just before a migration and then blocked on it is counted against that migration.
			const inPhase = probe.samples.filter(sample => getDominantPhase(phases, sample) === phase);
			const ok = inPhase.filter(sample => sample.status === "ok").map(sample => sample.ms);
			const errors = inPhase.filter(sample => sample.status === "error");
			const summary = {
				...summarizeLatencies(ok),
				absentCount: inPhase.filter(sample => sample.status === "absent").length,
				errorCount: errors.length,
			};
			if (errors.length) summary.errorCodes = [...new Set(errors.map(sample => sample.code ?? "UNKNOWN"))].sort();
			for (const threshold of SAMPLE_THRESHOLDS_MS) summary[`over${threshold}Ms`] = ok.filter(ms => ms > threshold).length;
			perPhase[phase.name] = summary;
		}
		table[probe.kind] = perPhase;
	}
	return byTable;
}

async function pVerifyAfter ({client, migrations, pendingMigrations, roles}) {
	const ledger = await client.query(`SELECT version, filename, checksum FROM hub.schema_migrations ORDER BY version`);
	const ledgerSha256 = getMigrationLedgerSha256(ledger.rows);
	const expectedLedgerSha256 = getMigrationLedgerSha256(migrations);
	const expected = getExpectedSchemaObjects(pendingMigrations);
	const constraints = await client.query(`SELECT conname, convalidated FROM pg_constraint WHERE connamespace = 'hub'::regnamespace AND conname = ANY($1::text[])`, [expected.constraints]);
	const indexes = await client.query(`
		SELECT c.relname, i.indisvalid, i.indisready
		FROM pg_index AS i JOIN pg_class AS c ON c.oid = i.indexrelid
		WHERE c.relnamespace = 'hub'::regnamespace AND c.relname = ANY($1::text[])
	`, [expected.indexes]);
	const unvalidated = await client.query(`SELECT count(*)::int AS count FROM pg_constraint WHERE connamespace = 'hub'::regnamespace AND NOT convalidated`);
	const foundConstraints = new Set(constraints.rows.map(row => row.conname));
	const foundIndexes = new Map(indexes.rows.map(row => [row.relname, row]));
	const lastVersion = migrations[migrations.length - 1].version;
	const lastIndexes = parseCreateIndexStatements(migrations[migrations.length - 1].sql).map(statement => statement.name);

	const grants = await client.query(`
		WITH tables AS (
			SELECT c.oid, c.relname FROM pg_class AS c
			WHERE c.relnamespace = 'hub'::regnamespace AND c.relkind IN ('r', 'p')
		)
		SELECT
			(SELECT count(*)::int FROM tables) AS table_count,
			(SELECT count(*)::int FROM tables WHERE relname <> 'semantic_multi_target_usage'
				AND NOT (has_table_privilege($1, oid, 'SELECT') AND has_table_privilege($1, oid, 'INSERT')
					AND has_table_privilege($1, oid, 'UPDATE') AND has_table_privilege($1, oid, 'DELETE'))) AS runtime_missing_dml,
			(SELECT count(*)::int FROM tables WHERE relname = 'semantic_multi_target_usage'
				AND has_table_privilege($1, oid, 'SELECT') AND has_table_privilege($1, oid, 'INSERT')
				AND NOT has_table_privilege($1, oid, 'UPDATE') AND NOT has_table_privilege($1, oid, 'DELETE')) AS runtime_usage_append_only,
			has_schema_privilege($1, 'hub', 'CREATE') AS runtime_can_create,
			(SELECT count(*)::int FROM tables WHERE NOT has_table_privilege($2, oid, 'SELECT')) AS backup_missing_select,
			has_schema_privilege($2, 'hub', 'CREATE') AS backup_can_create,
			(has_table_privilege($3, 'hub.operational_runs', 'SELECT') AND has_table_privilege($3, 'hub.operational_runs', 'INSERT')) AS operations_runs_ok,
			has_schema_privilege($3, 'hub', 'CREATE') AS operations_can_create
	`, [roles.runtimeRole, roles.backupRole, roles.operationsRole]);
	const grantRow = grants.rows[0];

	const checks = {
		ledgerExact: ledgerSha256 === expectedLedgerSha256 && ledger.rows.length === migrations.length,
		unvalidatedConstraintCount: unvalidated.rows[0].count,
		expectedConstraintsMissing: expected.constraints.filter(name => !foundConstraints.has(name)),
		expectedConstraintsUnvalidated: constraints.rows.filter(row => !row.convalidated).map(row => row.conname).sort(),
		expectedIndexesMissing: expected.indexes.filter(name => !foundIndexes.has(name)),
		expectedIndexesInvalid: expected.indexes.filter(name => foundIndexes.has(name) && !(foundIndexes.get(name).indisvalid && foundIndexes.get(name).indisready)),
		lastMigrationIndexesValid: lastIndexes.length > 0 && lastIndexes.every(name => foundIndexes.get(name)?.indisvalid && foundIndexes.get(name)?.indisready),
		grants: {
			tableCount: grantRow.table_count,
			runtimeTablesMissingDml: grantRow.runtime_missing_dml,
			runtimeMultiTargetUsageAppendOnly: grantRow.runtime_usage_append_only === 1,
			runtimeCanCreateInSchema: grantRow.runtime_can_create,
			backupTablesMissingSelect: grantRow.backup_missing_select,
			backupCanCreateInSchema: grantRow.backup_can_create,
			operationsRunsSelectInsert: grantRow.operations_runs_ok,
			operationsCanCreateInSchema: grantRow.operations_can_create,
		},
	};
	const grantsOk = checks.grants.runtimeTablesMissingDml === 0
		&& checks.grants.runtimeMultiTargetUsageAppendOnly
		&& !checks.grants.runtimeCanCreateInSchema
		&& checks.grants.backupTablesMissingSelect === 0
		&& !checks.grants.backupCanCreateInSchema
		&& checks.grants.operationsRunsSelectInsert
		&& !checks.grants.operationsCanCreateInSchema;
	const ok = checks.ledgerExact
		&& checks.unvalidatedConstraintCount === 0
		&& !checks.expectedConstraintsMissing.length
		&& !checks.expectedConstraintsUnvalidated.length
		&& !checks.expectedIndexesMissing.length
		&& !checks.expectedIndexesInvalid.length
		&& checks.lastMigrationIndexesValid
		&& grantsOk;
	return {
		ok,
		ledgerAfterSha256: ledgerSha256,
		ledgerAfterVersions: ledger.rows.map(row => row.version),
		lastVersion,
		expectedConstraintCount: expected.constraints.length,
		expectedIndexCount: expected.indexes.length,
		checks,
	};
}

function describeMigrationLocks ({monitor, version, commitEndMs, pollMs}) {
	const locks = monitor.locksByMigration.get(version) ?? new Map();
	return [...locks.entries()].map(([relation, entry]) => {
		const impact = getLockImpact(entry.strongest);
		return {
			relation,
			strongestMode: entry.strongest,
			modes: [...entry.modes].sort(),
			blocksWrites: impact.blocksWrites,
			blocksReads: impact.blocksReads,
			holdLowerBoundMs: round(commitEndMs - entry.strongestFirstSeenMs),
			holdUpperBoundMs: round(commitEndMs - entry.strongestFirstSeenMs + pollMs),
		};
	}).sort((a, b) => (b.holdLowerBoundMs ?? 0) - (a.holdLowerBoundMs ?? 0) || a.relation.localeCompare(b.relation));
}

async function main () {
	const options = getOptions();
	if (options.help) {
		process.stdout.write(`${USAGE}\n`);
		return 0;
	}
	const databaseUrl = process.env.HUB_MIGRATION_WINDOW_DATABASE_URL;
	const {hostClass} = assertIsolatedMigrationWindowTarget({databaseUrl, publicDomain: process.env.HUB_PUBLIC_DOMAIN});
	const roles = getRoleNames();
	const migrations = getMigrationFiles({migrationsDir: MIGRATIONS_DIR});
	const t0 = performance.now();
	const clock = () => performance.now() - t0;
	const startedAt = new Date().toISOString();

	const clients = [];
	const workers = [];
	const connect = async applicationName => {
		const client = await pConnect({databaseUrl, applicationName});
		clients.push(client);
		return client;
	};
	const result = {
		schema: MIGRATION_WINDOW_RESULT_SCHEMA,
		label: options.label,
		startedAt,
		target: {hostClass},
		sourceMigrationLedgerSha256: getMigrationLedgerSha256(migrations),
		settings: {
			hardwareFactor: options.hardwareFactor,
			monitorIntervalMs: options.monitorIntervalMs,
			probeIntervalMs: options.probeIntervalMs,
			baselineMs: options.baselineMs,
			tailMs: options.tailMs,
			probeTables: DEFAULT_PROBE_TABLES,
			controlProbeTable: CONTROL_PROBE_TABLE,
			probeMethod: "BEGIN; LOCK TABLE hub.<table> IN ROW EXCLUSIVE|ACCESS SHARE MODE; COMMIT (no rows read or written)",
		},
	};
	let status = "failed";
	try {
		const control = await connect("hub-mw-control");
		result.preflight = await pPreflight({client: control, migrations, roles});
		const pendingMigrations = migrations.filter(migration => result.preflight.pendingVersions.includes(migration.version));
		const inventoryTables = [...DEFAULT_PROBE_TABLES];
		result.inventoryBefore = await pInventory({client: control, tables: inventoryTables});

		const migrateClient = await connect("hub-mw-migrate");
		const migratePid = (await migrateClient.query(`SELECT pg_backend_pid() AS pid`)).rows[0].pid;
		const monitorClient = await connect("hub-mw-monitor");
		const state = {currentVersion: null};
		const monitor = createMonitor({client: monitorClient, migratePid, intervalMs: options.monitorIntervalMs, clock, state});
		workers.push(monitor);
		const probes = [];
		for (const table of DEFAULT_PROBE_TABLES) {
			for (const kind of ["write", "read"]) {
				const client = await connect(`hub-mw-probe:${table}:${kind}`.slice(0, 63));
				const probe = createProbe({client, table, kind, intervalMs: options.probeIntervalMs, clock});
				probes.push(probe);
				workers.push(probe);
			}
		}

		const baselineStartMs = clock();
		await sleep(options.baselineMs);
		const {pool, timeline} = createInstrumentedPool({client: migrateClient, migrations: pendingMigrations, clock, state});
		const migrateStartMs = clock();
		let migrationError = null;
		try {
			await pRunMigrations({pool, migrationsDir: MIGRATIONS_DIR, operation: "apply", appVersion: `migration-window-measurement:${options.label}`});
		} catch (error) {
			migrationError = error;
		}
		const migrateEndMs = clock();

		let grantStartMs = null;
		let grantEndMs = null;
		let grantError = null;
		if (!migrationError) {
			const grantClient = await connect("hub-mw-grant");
			grantStartMs = clock();
			try {
				await pGrantHubDatabaseRoles({client: grantClient, ...roles});
			} catch (error) {
				grantError = error;
			}
			grantEndMs = clock();
		}
		const tailStartMs = clock();
		await sleep(options.tailMs);
		const tailEndMs = clock();
		for (const worker of workers) worker.stopped = true;
		await Promise.all(workers.map(worker => worker.done));

		const pollGaps = summarizeLatencies(monitor.pollGapsMs);
		const pollMs = pollGaps.p99Ms ?? options.monitorIntervalMs;
		const phases = [{name: "baseline", startMs: baselineStartMs, endMs: migrateStartMs}];
		for (const entry of timeline) {
			if (entry.version) phases.push({name: `migration:${entry.version}`, startMs: entry.beginStartMs, endMs: entry.commitEndMs ?? migrateEndMs});
		}
		if (grantStartMs != null) phases.push({name: "grants", startMs: grantStartMs, endMs: grantEndMs});
		phases.push({name: "tail", startMs: tailStartMs, endMs: tailEndMs});

		result.monitor = {
			pollCount: monitor.pollCount,
			pollGapMs: pollGaps,
			note: "Lock holds and index build times are bounded by the monitor's actual poll gap; holdUpperBoundMs adds the p99 gap.",
		};
		result.runner = {
			startMs: round(migrateStartMs),
			endMs: round(migrateEndMs),
			totalMs: round(migrateEndMs - migrateStartMs),
			error: migrationError ? sanitizePgError(migrationError) : null,
		};
		result.migrations = timeline.filter(entry => entry.version).map(entry => {
			const migration = pendingMigrations.find(candidate => candidate.version === entry.version);
			const commitEndMs = entry.commitEndMs ?? migrateEndMs;
			return {
				version: entry.version,
				filename: migration.filename,
				outcome: entry.outcome ?? "unfinished",
				transactionMs: round(commitEndMs - entry.beginStartMs),
				sqlMs: round((entry.sqlEndMs ?? commitEndMs) - entry.sqlStartMs),
				ledgerInsertMs: round(entry.ledgerMs),
				commitMs: round(entry.commitEndMs != null ? entry.commitEndMs - entry.commitStartMs : null),
				migrateBackendLockWaitSamples: monitor.lockWaitSamplesByMigration.get(entry.version) ?? 0,
				maxUnnamedRelationLocks: monitor.unnamedRelationLocksByMigration.get(entry.version) ?? 0,
				relationLocks: describeMigrationLocks({monitor, version: entry.version, commitEndMs, pollMs}),
				indexBuilds: attributeIndexBuilds({
					observations: segmentIndexProgressSamples(monitor.progressByMigration.get(entry.version) ?? []),
					sql: migration.sql,
					sqlEndMs: entry.sqlEndMs ?? commitEndMs,
					pollIntervalMs: pollMs,
				}).map(({firstSeenMs: _firstSeenMs, ...build}) => build),
			};
		});
		result.grants = grantStartMs == null ? {ran: false} : {
			ran: true,
			ms: round(grantEndMs - grantStartMs),
			error: grantError ? sanitizePgError(grantError) : null,
		};
		result.probes = summarizeProbes({probes, phases});

		const maxStall = (version, kind) => {
			let max = 0;
			for (const [table, perKind] of Object.entries(result.probes)) {
				if (table === CONTROL_PROBE_TABLE) continue;
				const summary = perKind[kind]?.[`migration:${version}`];
				if (summary?.maxMs != null) max = Math.max(max, summary.maxMs);
			}
			return max;
		};
		result.recommendation = buildWindowRecommendation({
			migrations: result.migrations.map(migration => ({
				version: migration.version,
				transactionMs: migration.transactionMs,
				maxWriteStallMs: maxStall(migration.version, "write"),
				maxReadStallMs: maxStall(migration.version, "read"),
			})),
			grantMs: result.grants.ms ?? null,
			hardwareFactor: options.hardwareFactor,
		});

		result.inventoryAfter = await pInventory({client: control, tables: inventoryTables});
		if (!migrationError && !grantError) {
			result.verification = await pVerifyAfter({client: control, migrations, pendingMigrations, roles});
			status = result.verification.ok ? "measured" : "verification-failed";
		} else {
			status = migrationError ? "migration-failed" : "grant-failed";
		}
	} catch (error) {
		result.error = sanitizePgError(error);
		status = error instanceof MigrationWindowRefusal ? "refused" : "failed";
	} finally {
		for (const worker of workers) worker.stopped = true;
		await Promise.allSettled(workers.map(worker => worker.done));
		await Promise.all(clients.map(client => client.end().catch(() => {})));
	}
	result.status = status;
	result.finishedAt = new Date().toISOString();
	const json = `${JSON.stringify(result, null, 2)}\n`;
	if (options.output) {
		fs.writeFileSync(options.output, json, {mode: 0o600});
	}
	process.stdout.write(json);
	if (status === "measured") return 0;
	return status === "refused" ? 2 : 1;
}

try {
	process.exitCode = await main();
} catch (error) {
	process.stderr.write(`${JSON.stringify({status: error instanceof MigrationWindowRefusal ? "refused" : "failed", error: sanitizePgError(error)})}\n`);
	process.exitCode = error instanceof MigrationWindowRefusal ? 2 : 1;
}
