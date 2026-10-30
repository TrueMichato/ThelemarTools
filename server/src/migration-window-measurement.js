import crypto from "node:crypto";
import net from "node:net";

// Aggregate-only measurement helpers for applying pending Hub migrations to an
// isolated restored copy. Nothing here may emit row identifiers or content.

export const MIGRATION_WINDOW_RESULT_SCHEMA = "hub-migration-window-measurement/v1";
export const MIGRATION_WINDOW_APPLICATION_PREFIX = "hub-mw-";
export const BFF_QUERY_TIMEOUT_MS = 10_000;
// Source-derived logical ledger digest of migrations 0001-0009 (the r11f/D
// production schema). The `R11F_MIGRATION_LEDGER_SHA256` constant exported by
// recovery-evidence.js at this source is an inherited incorrect value; the
// recovery tooling branch replaces it with this digest.
export const SOURCE_0009_MIGRATION_LEDGER_SHA256 = "6149200af5c833099bf21bf240630e3722404c8bf15c2d5ed42af1fc156bbab6";
export const BASELINE_MIGRATION_VERSION = "0009";

// Every table 0010-0014 alters, creates, indexes, or references by foreign key,
// plus `memberships` as an untouched control.
export const DEFAULT_PROBE_TABLES = Object.freeze([
	"semantic_operations",
	"semantic_operation_targets",
	"semantic_operation_finalizations",
	"semantic_multi_target_usage",
	"semantic_operation_commands",
	"domain_events",
	"campaigns",
	"characters",
	"accounts",
	"rules_versions",
	"memberships",
]);
export const CONTROL_PROBE_TABLE = "memberships";

export const EVENT_REFERENCE_COLUMNS = Object.freeze({
	semantic_operations: Object.freeze([
		"created_event_id",
		"applied_event_id",
		"terminal_event_id",
		"source_cost_event_id",
		"ready_event_id",
		"finalized_event_id",
	]),
	semantic_operation_targets: Object.freeze([
		"invitation_event_id",
		"response_event_id",
		"lifecycle_event_id",
		"leg_event_id",
	]),
	semantic_operation_finalizations: Object.freeze([
		"source_event_id",
		"terminal_event_id",
	]),
});

const ISOLATED_ALIAS_RE = /^hub-(?:restore-db(?:-[a-z0-9][a-z0-9-]{0,62})?|mw-[a-z0-9][a-z0-9-]{0,62})$/;
const TABLE_NAME_RE = /^[a-z_][a-z0-9_]{0,62}$/;

// PostgreSQL relation lock modes, weakest first, with the modes each conflicts with.
const LOCK_MODES = Object.freeze([
	"AccessShareLock",
	"RowShareLock",
	"RowExclusiveLock",
	"ShareUpdateExclusiveLock",
	"ShareLock",
	"ShareRowExclusiveLock",
	"ExclusiveLock",
	"AccessExclusiveLock",
]);
const LOCK_CONFLICTS = Object.freeze({
	AccessShareLock: ["AccessExclusiveLock"],
	RowShareLock: ["ExclusiveLock", "AccessExclusiveLock"],
	RowExclusiveLock: ["ShareLock", "ShareRowExclusiveLock", "ExclusiveLock", "AccessExclusiveLock"],
	ShareUpdateExclusiveLock: ["ShareUpdateExclusiveLock", "ShareLock", "ShareRowExclusiveLock", "ExclusiveLock", "AccessExclusiveLock"],
	ShareLock: ["RowExclusiveLock", "ShareUpdateExclusiveLock", "ShareRowExclusiveLock", "ExclusiveLock", "AccessExclusiveLock"],
	ShareRowExclusiveLock: ["RowExclusiveLock", "ShareUpdateExclusiveLock", "ShareLock", "ShareRowExclusiveLock", "ExclusiveLock", "AccessExclusiveLock"],
	ExclusiveLock: ["RowShareLock", "RowExclusiveLock", "ShareUpdateExclusiveLock", "ShareLock", "ShareRowExclusiveLock", "ExclusiveLock", "AccessExclusiveLock"],
	AccessExclusiveLock: LOCK_MODES,
});

export class MigrationWindowRefusal extends Error {
	constructor (code, message) {
		super(message);
		this.name = "MigrationWindowRefusal";
		this.code = code;
	}
}

function isLoopbackHost (hostname) {
	if (hostname === "localhost") return true;
	const bare = hostname.replace(/^\[|\]$/g, "");
	if (net.isIPv4(bare)) return bare.startsWith("127.");
	if (net.isIPv6(bare)) return bare === "::1";
	return false;
}

/**
 * Static target guard. Only loopback (local disposable containers) or the
 * isolated restore-drill aliases are accepted; anything that could be the
 * production database (the Compose `db` host, a public name or address, the
 * Hub public domain, or any host mentioning prod) is refused. Never echoes the
 * URL, host, or credentials.
 */
export function assertIsolatedMigrationWindowTarget ({databaseUrl, publicDomain = null}) {
	if (typeof databaseUrl !== "string" || !databaseUrl.trim()) {
		throw new MigrationWindowRefusal("TARGET_URL_MISSING", "HUB_MIGRATION_WINDOW_DATABASE_URL is required.");
	}
	let url;
	try {
		url = new URL(databaseUrl);
	} catch {
		throw new MigrationWindowRefusal("TARGET_URL_INVALID", "Target database URL is not a valid URL.");
	}
	if (!["postgres:", "postgresql:"].includes(url.protocol)) {
		throw new MigrationWindowRefusal("TARGET_URL_INVALID", "Target database URL must use postgres:// or postgresql://.");
	}
	for (const key of url.searchParams.keys()) {
		if (["host", "hostaddr", "service", "port"].includes(key.toLowerCase())) {
			throw new MigrationWindowRefusal("TARGET_HOST_OVERRIDE", "Target database URL must not override the host through query parameters.");
		}
	}
	const hostname = decodeURIComponent(url.hostname || "").toLowerCase();
	if (!hostname) throw new MigrationWindowRefusal("TARGET_HOST_MISSING", "Target database URL must name an explicit host.");
	if (hostname.includes(",")) throw new MigrationWindowRefusal("TARGET_HOST_MULTIPLE", "Target database URL must name exactly one host.");
	if (hostname === "db" || hostname.startsWith("db.")) {
		throw new MigrationWindowRefusal("TARGET_LOOKS_PRODUCTION", "Refusing the production Compose database host.");
	}
	if (/prod/.test(hostname) || /prod/.test(decodeURIComponent(url.pathname || "").toLowerCase())) {
		throw new MigrationWindowRefusal("TARGET_LOOKS_PRODUCTION", "Refusing a target that names production.");
	}
	const domain = typeof publicDomain === "string" ? publicDomain.trim().toLowerCase().replace(/\.$/, "") : "";
	if (domain && (hostname === domain || hostname.endsWith(`.${domain}`))) {
		throw new MigrationWindowRefusal("TARGET_LOOKS_PRODUCTION", "Refusing the Hub public domain.");
	}
	if (isLoopbackHost(hostname)) return {hostClass: "loopback"};
	if (ISOLATED_ALIAS_RE.test(hostname)) return {hostClass: "isolated-alias"};
	throw new MigrationWindowRefusal(
		"TARGET_NOT_ISOLATED",
		"Target host must be loopback or an isolated restore alias (hub-restore-db[-<id>] or hub-mw-<name>).",
	);
}

export function assertProbeTableName (name) {
	if (typeof name !== "string" || !TABLE_NAME_RE.test(name)) {
		throw new MigrationWindowRefusal("PROBE_TABLE_INVALID", "Probe table names must be lowercase PostgreSQL identifiers.");
	}
	return name;
}

export function getMigrationLedgerSha256 (rows) {
	const normalized = rows.map(row => ({version: row.version, filename: row.filename, checksum: row.checksum}));
	return crypto.createHash("sha256").update(JSON.stringify(normalized)).digest("hex");
}

function roundMs (value) {
	return value == null || !Number.isFinite(value) ? null : Math.round(value * 10) / 10;
}

function getPercentile (sorted, percentile) {
	if (!sorted.length) return null;
	const rank = Math.ceil((percentile / 100) * sorted.length);
	return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1];
}

export function summarizeLatencies (values) {
	const finite = values.filter(value => Number.isFinite(value)).sort((a, b) => a - b);
	if (!finite.length) return {count: 0, p50Ms: null, p95Ms: null, p99Ms: null, maxMs: null, meanMs: null};
	return {
		count: finite.length,
		p50Ms: roundMs(getPercentile(finite, 50)),
		p95Ms: roundMs(getPercentile(finite, 95)),
		p99Ms: roundMs(getPercentile(finite, 99)),
		maxMs: roundMs(finite[finite.length - 1]),
		meanMs: roundMs(finite.reduce((sum, value) => sum + value, 0) / finite.length),
	};
}

function stripSqlComments (sql) {
	return sql.replace(/--[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
}

function stripDollarQuoted (sql) {
	return sql.replace(/\$([a-z_]*)\$[\s\S]*?\$\1\$/gi, "$$");
}

/** Index-creating CREATE INDEX statements in file order (not CONCURRENTLY-aware on purpose: the runner is transactional). */
export function parseCreateIndexStatements (sql) {
	const text = stripDollarQuoted(stripSqlComments(sql));
	const re = /CREATE\s+(UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z_][a-z0-9_]*)\s+ON\s+(?:ONLY\s+)?(?:hub\.)?([a-z_][a-z0-9_]*)/gi;
	return [...text.matchAll(re)].map(match => ({
		name: match[2].toLowerCase(),
		table: match[3].toLowerCase(),
		unique: Boolean(match[1]),
	}));
}

/** Tables whose index builds can be attributed by order: only plain CREATE INDEX statements create indexes on them. */
export function getNameableIndexTables (sql) {
	const text = stripDollarQuoted(stripSqlComments(sql));
	const unnameable = new Set();
	for (const match of text.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:hub\.)?([a-z_][a-z0-9_]*)/gi)) unnameable.add(match[1].toLowerCase());
	for (const match of text.matchAll(/ALTER\s+TABLE\s+(?:ONLY\s+)?(?:hub\.)?([a-z_][a-z0-9_]*)([\s\S]*?);/gi)) {
		if (/\b(UNIQUE|PRIMARY\s+KEY|EXCLUDE)\b/i.test(match[2])) unnameable.add(match[1].toLowerCase());
	}
	const tables = new Set(parseCreateIndexStatements(sql).map(statement => statement.table));
	return new Set([...tables].filter(table => !unnameable.has(table)));
}

/** Constraint and index names a migration sequence should leave behind (ADD/CREATE minus later DROP). */
export function getExpectedSchemaObjects (migrations) {
	const constraints = new Set();
	const indexes = new Set();
	for (const migration of migrations) {
		const text = stripDollarQuoted(stripSqlComments(migration.sql));
		const re = /\b(ADD|DROP)\s+CONSTRAINT\s+(?:IF\s+EXISTS\s+)?([a-z_][a-z0-9_]*)|CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z_][a-z0-9_]*)|DROP\s+INDEX\s+(?:IF\s+EXISTS\s+)?(?:hub\.)?([a-z_][a-z0-9_]*)/gi;
		for (const match of text.matchAll(re)) {
			if (match[2]) {
				if (match[1].toUpperCase() === "ADD") constraints.add(match[2].toLowerCase());
				else constraints.delete(match[2].toLowerCase());
			} else if (match[3]) {
				indexes.add(match[3].toLowerCase());
			} else if (match[4]) {
				indexes.delete(match[4].toLowerCase());
			}
		}
	}
	return {constraints: [...constraints].sort(), indexes: [...indexes].sort()};
}

export function getStrongestLockMode (modes) {
	let strongest = null;
	for (const mode of modes) {
		const index = LOCK_MODES.indexOf(mode);
		if (index < 0) continue;
		if (strongest == null || index > LOCK_MODES.indexOf(strongest)) strongest = mode;
	}
	return strongest;
}

export function doesLockModeBlock (heldMode, requestedMode) {
	return Boolean(LOCK_CONFLICTS[heldMode]?.includes(requestedMode));
}

/** Probe writes take RowExclusiveLock; probe reads take AccessShareLock. */
export function getLockImpact (mode) {
	return {
		blocksWrites: doesLockModeBlock(mode, "RowExclusiveLock"),
		blocksReads: doesLockModeBlock(mode, "AccessShareLock"),
	};
}

const INDEX_PHASE_ORDER = Object.freeze([
	"initializing",
	"waiting for writers before build",
	"building index",
	"waiting for writers before validation",
	"index validation: scanning index",
	"index validation: sorting tuples",
	"index validation: scanning table",
	"waiting for old snapshots",
	"waiting for readers before marking dead",
	"waiting for readers before dropping",
]);

function getIndexPhaseRank (phase) {
	if (typeof phase !== "string") return -1;
	const exact = INDEX_PHASE_ORDER.indexOf(phase);
	if (exact >= 0) return exact * 100;
	if (phase.startsWith("building index")) {
		// Access-method sub-phases ("building index: scanning table", "...: sorting live tuples", ...).
		const sub = ["scanning table", "sorting live tuples", "sorting dead tuples", "loading tuples in tree"]
			.findIndex(name => phase.endsWith(name));
		return INDEX_PHASE_ORDER.indexOf("building index") * 100 + 1 + Math.max(sub, 0);
	}
	return -1;
}

/**
 * Split per-poll CREATE INDEX progress samples into build segments. A
 * non-concurrent CREATE INDEX reports index_relid = 0, so builds are separated
 * by a poll with no build, a relation change, a phase regression, or a block
 * counter regression within the same phase. `samples` are {atMs, build:
 * {relation, phase, tuplesTotal, blocksDone} | null} in time order.
 */
export function segmentIndexProgressSamples (samples) {
	const observations = [];
	let segment = 0;
	let previous = null;
	for (const sample of samples) {
		const build = sample.build;
		if (!build) {
			previous = null;
			continue;
		}
		const rank = getIndexPhaseRank(build.phase);
		const isNew = !previous
			|| previous.relation !== build.relation
			|| rank < previous.rank
			|| (rank === previous.rank && Number.isFinite(build.blocksDone) && Number.isFinite(previous.blocksDone) && build.blocksDone < previous.blocksDone);
		if (isNew) segment += 1;
		observations.push({
			relation: build.relation,
			buildKey: segment,
			phase: build.phase,
			tuplesTotal: build.tuplesTotal,
			atMs: sample.atMs,
		});
		previous = {relation: build.relation, rank, blocksDone: build.blocksDone};
	}
	return observations;
}

/**
 * Attribute observed CREATE INDEX progress samples to builds. `observations` are
 * {relation, buildKey, phase, tuplesTotal, atMs} rows in time order. Builds on a
 * table are named by order only when every index created on that table in the
 * migration is a plain CREATE INDEX and every expected build was observed.
 */
export function attributeIndexBuilds ({observations, sql, sqlEndMs, pollIntervalMs}) {
	const builds = [];
	const byOid = new Map();
	for (const observation of observations) {
		const key = observation.buildKey ?? observation.indexOid;
		let build = byOid.get(key);
		if (!build) {
			build = {
				table: observation.relation,
				firstSeenMs: observation.atMs,
				lastSeenMs: observation.atMs,
				phases: [],
				tuplesTotal: null,
			};
			byOid.set(key, build);
			builds.push(build);
		}
		build.lastSeenMs = observation.atMs;
		if (observation.phase && build.phases[build.phases.length - 1] !== observation.phase) build.phases.push(observation.phase);
		if (Number.isFinite(observation.tuplesTotal) && observation.tuplesTotal > 0) build.tuplesTotal = observation.tuplesTotal;
	}
	builds.forEach((build, index) => {
		const next = builds[index + 1];
		const upperEnd = next ? next.firstSeenMs : sqlEndMs;
		build.lowerBoundMs = roundMs(build.lastSeenMs - build.firstSeenMs);
		build.upperBoundMs = roundMs(Math.max(build.lastSeenMs - build.firstSeenMs, (upperEnd ?? build.lastSeenMs) - build.firstSeenMs) + pollIntervalMs);
	});

	const statements = parseCreateIndexStatements(sql);
	const nameable = getNameableIndexTables(sql);
	const result = [];
	const tables = [...new Set([...statements.map(statement => statement.table), ...builds.map(build => build.table)])];
	for (const table of tables) {
		const expected = statements.filter(statement => statement.table === table);
		const observed = builds.filter(build => build.table === table);
		const canName = nameable.has(table) && observed.length === expected.length;
		observed.forEach((build, index) => {
			result.push({
				table,
				name: canName ? expected[index].name : null,
				observed: true,
				lowerBoundMs: build.lowerBoundMs,
				upperBoundMs: build.upperBoundMs,
				firstSeenMs: roundMs(build.firstSeenMs),
				phases: build.phases,
				tuplesTotal: build.tuplesTotal,
			});
		});
		if (!observed.length) {
			for (const statement of expected) {
				result.push({
					table,
					name: statement.name,
					observed: false,
					lowerBoundMs: 0,
					upperBoundMs: roundMs(pollIntervalMs),
					note: "Completed between monitor samples.",
				});
			}
		} else if (observed.length < expected.length) {
			result.push({
				table,
				name: null,
				observed: false,
				unobservedCount: expected.length - observed.length,
				lowerBoundMs: 0,
				upperBoundMs: roundMs(pollIntervalMs),
				note: "Some builds on this table completed between monitor samples, so observed builds are not named.",
			});
		}
	}
	return result;
}

/**
 * Turn measured per-migration durations into human inputs for a maintenance
 * window. These are derived planning numbers, not configured timeouts.
 */
export function buildWindowRecommendation ({
	migrations,
	grantMs = null,
	hardwareFactor = 1,
	bffQueryTimeoutMs = BFF_QUERY_TIMEOUT_MS,
	abortMultiplier = 3,
	abortFloorMs = 5_000,
	escalateMultiplier = 2,
	escalateFloorMs = 2_000,
}) {
	const factor = Number.isFinite(hardwareFactor) && hardwareFactor > 0 ? hardwareFactor : 1;
	const perMigration = migrations.map(migration => {
		const measuredMs = migration.transactionMs ?? 0;
		const scaledMs = measuredMs * factor;
		const writeStallMs = migration.maxWriteStallMs ?? 0;
		const readStallMs = migration.maxReadStallMs ?? 0;
		return {
			version: migration.version,
			measuredTransactionMs: roundMs(measuredMs),
			scaledTransactionMs: roundMs(scaledMs),
			escalateAfterMs: Math.ceil(Math.max(escalateMultiplier * scaledMs, scaledMs + escalateFloorMs)),
			abortAfterMs: Math.ceil(Math.max(abortMultiplier * scaledMs, scaledMs + abortFloorMs)),
			maxWriteStallMs: roundMs(writeStallMs * factor),
			maxReadStallMs: roundMs(readStallMs * factor),
			liveLockWaitBudgetMs: Math.max(0, Math.floor(bffQueryTimeoutMs - writeStallMs * factor)),
			blockedWritesExceedBffTimeout: writeStallMs * factor >= bffQueryTimeoutMs,
			blockedReadsExceedBffTimeout: readStallMs * factor >= bffQueryTimeoutMs,
		};
	});
	const migrationAbortSumMs = perMigration.reduce((sum, row) => sum + row.abortAfterMs, 0);
	const measuredSumMs = perMigration.reduce((sum, row) => sum + (row.scaledTransactionMs ?? 0), 0);
	const scaledGrantMs = grantMs == null ? null : grantMs * factor;
	const grantAbortMs = scaledGrantMs == null ? null : Math.ceil(Math.max(abortMultiplier * scaledGrantMs, scaledGrantMs + abortFloorMs));
	return {
		hardwareFactor: factor,
		bffQueryTimeoutMs,
		formula: {
			escalateAfterMs: `max(${escalateMultiplier} * T * hardwareFactor, T * hardwareFactor + ${escalateFloorMs})`,
			abortAfterMs: `max(${abortMultiplier} * T * hardwareFactor, T * hardwareFactor + ${abortFloorMs})`,
			liveLockWaitBudgetMs: "bffQueryTimeoutMs - maxWriteStallMs * hardwareFactor (floor 0); a live lock wait adds directly to user-visible write stall",
			maintenanceWindowMs: "sum(abortAfterMs over migrations) + grantAbortMs + operator overhead (status, entitlement check, cutover, readiness) taken from release evidence",
		},
		perMigration,
		measuredMigrationSumMs: roundMs(measuredSumMs),
		migrationAbortSumMs,
		grantMeasuredMs: roundMs(scaledGrantMs),
		grantAbortMs,
		windowBeforeOperatorOverheadMs: migrationAbortSumMs + (grantAbortMs ?? 0),
		notes: [
			"T is the measured migration transaction time (BEGIN through COMMIT) on the isolated copy; set hardwareFactor from a comparison of restore-copy and production hardware.",
			"Cancelling a running migration rolls back only that migration; earlier migrations stay committed. deploy/hub/migration-policy.json marks 0010-0014 expand/previousAppCompatible (0011 only while multi-target capability stays disabled and its usage marker is empty).",
			"A blocked BFF write fails once it exceeds the BFF statement timeout; stalls below it surface as latency, above it as errors.",
			"These are planning inputs for a human-approved window, not lock_timeout or statement_timeout settings.",
		],
	};
}

/** Error shape safe for evidence: code/class and schema object names only, never detail/where/values. */
export function sanitizePgError (error) {
	if (error instanceof MigrationWindowRefusal) return {code: error.code, message: error.message};
	const safe = {code: typeof error?.code === "string" ? error.code : "UNKNOWN"};
	for (const key of ["severity", "table", "constraint", "routine"]) {
		if (typeof error?.[key] === "string" && /^[A-Za-z0-9_ ]{1,80}$/.test(error[key])) safe[key] = error[key];
	}
	return safe;
}
