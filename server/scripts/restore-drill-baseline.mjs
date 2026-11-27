import crypto from "node:crypto";
import {spawnSync} from "node:child_process";
import {getPgEnv} from "./pg-env.mjs";
import {
	DEFAULT_RESTORE_DRILL_TARGET,
	RESTORE_DRILL_TARGET_ENV,
	resolveRestoreDrillTarget,
} from "../src/restore-drill-targets.js";

const USAGE = `Usage: node server/scripts/restore-drill-baseline.mjs <before|after> [--target <release-tag>]`;
const args = process.argv.slice(2);
const phase = args[0];
if (!["before", "after"].includes(phase) || !(args.length === 1 || (args.length === 3 && args[1] === "--target"))) {
	throw new Error(USAGE);
}
const cliTarget = args.length === 3 ? args[2] : undefined;
const envTarget = process.env[RESTORE_DRILL_TARGET_ENV] || undefined;
if (cliTarget !== undefined && envTarget !== undefined && cliTarget !== envTarget) {
	throw new Error(`--target and ${RESTORE_DRILL_TARGET_ENV} name different restore drill targets.`);
}
// Fail closed before touching the database: unknown targets and unreviewed pins never produce a baseline.
const target = resolveRestoreDrillTarget(cliTarget ?? envTarget ?? DEFAULT_RESTORE_DRILL_TARGET);
const label = target.label;

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error(`DATABASE_URL is required.`);

const query = `
	WITH migration_rows AS (
		SELECT version, filename, checksum
		FROM hub.schema_migrations
		ORDER BY version
	),
	fixture_collision AS (
		SELECT EXISTS (
			SELECT 1
			FROM hub.external_identities
			WHERE provider = 'hub-test'
				OR (provider = 'github' AND provider_subject = '101')
				OR (provider = 'discord' AND provider_subject = '202')
		) AS found
	),
	structural AS (
		SELECT json_build_object(
			'accounts', (SELECT count(*) FROM hub.accounts),
			'campaigns', (SELECT count(*) FROM hub.campaigns),
			'memberships', (SELECT count(*) FROM hub.memberships),
			'characters', (SELECT count(*) FROM hub.characters),
			'auditEntries', (SELECT count(*) FROM hub.audit_entries),
			'domainEvents', (SELECT count(*) FROM hub.domain_events),
			'outboxEntries', (SELECT count(*) FROM hub.outbox_entries),
			'semanticOperations', (SELECT count(*) FROM hub.semantic_operations),
			'commandReceipts', (SELECT count(*) FROM hub.command_receipts)
		) AS counts
	)
	SELECT json_build_object(
		'migrations', (
			SELECT COALESCE(json_agg(to_json(migration_rows) ORDER BY migration_rows.version), '[]'::json)
			FROM migration_rows
		),
		'fixtureCollision', (SELECT found FROM fixture_collision),
		'unvalidatedConstraintCount', (
			SELECT count(*) FROM pg_catalog.pg_constraint
			WHERE connamespace = 'hub'::regnamespace AND NOT convalidated
		),
		'counts', (SELECT counts FROM structural)
	)::text;
`;

const result = spawnSync("psql", [
	"--no-psqlrc",
	"--quiet",
	"--tuples-only",
	"--no-align",
	"--set=ON_ERROR_STOP=1",
], {
	input: query,
	encoding: "utf8",
	timeout: 15_000,
	maxBuffer: 1024 * 1024,
	env: getPgEnv({databaseUrl}),
});
if (result.error || result.status !== 0) {
	throw new Error(`Restore baseline query failed (${describeQueryFailure(result)}).`);
}

// Only the errno code, exit status, and signal name: never psql output, the environment, or the database URL.
function describeQueryFailure ({error, status, signal}) {
	const errorCode = /^E[A-Z0-9]+$/.test(error?.code ?? "") ? error.code : error ? "OTHER" : "none";
	const exitStatus = Number.isInteger(status) ? status : "none";
	const signalName = /^SIG[A-Z0-9]+$/.test(signal ?? "") ? signal : signal ? "OTHER" : "none";
	return `error=${errorCode}, status=${exitStatus}, signal=${signalName}`;
}

let snapshot;
try {
	snapshot = JSON.parse(result.stdout.trim());
} catch {
	throw new Error(`Restore baseline query returned invalid output.`);
}

const versions = Array.isArray(snapshot.migrations) ? snapshot.migrations.map(row => row.version) : [];
if (JSON.stringify(versions) !== JSON.stringify(target.appliedMigrationVersions)) {
	throw new Error(`Restore target is not exactly at ${label} migrations 0001-${target.requiredMigrationVersion}.`);
}
if (Number(snapshot.unvalidatedConstraintCount) !== 0) {
	throw new Error(`Restore target has unvalidated constraints.`);
}
if (phase === "before" && snapshot.fixtureCollision === true) {
	throw new Error(`Restore target collides with fixed ${label} test fixtures.`);
}

const migrationLedgerSha256 = crypto.createHash("sha256")
	.update(JSON.stringify(snapshot.migrations))
	.digest("hex");
if (migrationLedgerSha256 !== target.migrationLedgerSha256) {
	throw new Error(`Restore target migration filenames/checksums do not match the exact ${label} source.`);
}
process.stdout.write(`${JSON.stringify({
	phase,
	status: "ready",
	releaseTag: target.releaseTag,
	capturedAt: new Date().toISOString(),
	protocolVersion: target.protocolVersion,
	appliedMigrationVersions: versions,
	pendingMigrationVersions: [],
	migrationLedgerSha256,
	fixtureCollisionChecked: phase === "before",
	fixtureCollision: snapshot.fixtureCollision === true,
	unvalidatedConstraintCount: Number(snapshot.unvalidatedConstraintCount),
	structuralCounts: snapshot.counts,
})}\n`);
