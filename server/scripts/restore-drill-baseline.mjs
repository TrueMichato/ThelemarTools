import crypto from "node:crypto";
import {spawnSync} from "node:child_process";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {getPgEnv} from "./pg-env.mjs";
import {
	DEFAULT_RESTORE_DRILL_TARGET,
	LEGACY_RESTORE_DRILL_TARGET,
	RESTORE_DRILL_TARGET_ENV,
	resolveRestoreDrillTarget,
} from "../src/restore-drill-targets.js";

const USAGE = `Usage: node server/scripts/restore-drill-baseline.mjs <before|original|after> [--target <release-tag>]`;

const assertPhase = phase => {
	if (!["before", "original", "after"].includes(phase)) throw new Error(USAGE);
};

// The exported API (used by the source-only E recovery tooling) is pinned to the historical D/r11f target
// unless a resolved target is passed; the CLI below selects its target explicitly from the registry.
const getLegacyTarget = () => resolveRestoreDrillTarget(LEGACY_RESTORE_DRILL_TARGET);

// Finite PostgreSQL 17 deparser spellings for the unchanged D migration 0009.
const entitlementSchemaCtes = `
	required_constraints(name, kind, columns, delete_action, expression) AS (
		VALUES
			('account_entitlements_account_id_fkey', 'f', ARRAY['account_id'], 'c', NULL),
			('account_entitlements_granted_by_account_id_fkey', 'f', ARRAY['granted_by_account_id'], 'n', NULL),
			('account_entitlements_revoked_by_account_id_fkey', 'f', ARRAY['revoked_by_account_id'], 'n', NULL),
			('account_entitlements_entitlement_name_check', 'c', ARRAY['entitlement_name'], NULL,
				'(entitlement_name = ANY (ARRAY[''campaign:create''::text, ''platform:operate''::text]))'),
			('account_entitlements_source_check', 'c', ARRAY['source'], NULL,
				'((length(TRIM(BOTH FROM source)) >= 1) AND (length(TRIM(BOTH FROM source)) <= 100))'),
			('account_entitlements_revocation_check', 'c', ARRAY['granted_at', 'revoked_at', 'revoked_by_account_id'], NULL,
				'(((revoked_at IS NULL) AND (revoked_by_account_id IS NULL)) OR ((revoked_at IS NOT NULL) AND (revoked_at >= granted_at)))')
	),
	constraint_identity AS (
		SELECT expected.name, c.oid IS NOT NULL AS found,
			COALESCE(
				relation.relkind = 'r'
				AND c.contype::text = expected.kind
				AND c.convalidated
				AND NOT c.condeferrable
				AND NOT c.condeferred
				AND c.conislocal
				AND c.coninhcount = 0
				AND c.conparentid = 0
				AND ARRAY(
					SELECT attribute.attname::text
					FROM unnest(c.conkey) AS key(attnum)
					JOIN pg_catalog.pg_attribute attribute
						ON attribute.attrelid = c.conrelid AND attribute.attnum = key.attnum
					WHERE NOT attribute.attisdropped
					ORDER BY attribute.attname
				) = expected.columns
				AND CASE expected.kind
					WHEN 'f' THEN
						c.confrelid = 'hub.accounts'::regclass
						AND referenced.relkind = 'r'
						AND c.confupdtype = 'a'
						AND c.confdeltype::text = expected.delete_action
						AND c.confmatchtype = 's'
						AND ARRAY(
							SELECT attribute.attname::text
							FROM unnest(c.confkey) WITH ORDINALITY AS key(attnum, position)
							JOIN pg_catalog.pg_attribute attribute
								ON attribute.attrelid = c.confrelid AND attribute.attnum = key.attnum
							WHERE NOT attribute.attisdropped
							ORDER BY key.position
						) = ARRAY['id']
					WHEN 'c' THEN
						c.confrelid = 0
						AND pg_catalog.pg_get_expr(c.conbin, c.conrelid, false) = expected.expression
					ELSE false
				END,
				false
			) AS valid
		FROM required_constraints expected
		LEFT JOIN pg_catalog.pg_constraint c
			ON c.conname = expected.name
			AND c.connamespace = 'hub'::regnamespace
			AND c.conrelid = 'hub.account_entitlements'::regclass
		LEFT JOIN pg_catalog.pg_class relation ON relation.oid = c.conrelid
		LEFT JOIN pg_catalog.pg_class referenced ON referenced.oid = c.confrelid
	),
	constraint_state AS (
		SELECT
			COALESCE(bool_and(c.convalidated), false) AS all_validated,
			count(*) FILTER (WHERE NOT c.convalidated) AS unvalidated_count,
			(SELECT count(*) FROM constraint_identity WHERE found) AS found_required,
			(SELECT count(*) FROM constraint_identity WHERE valid) AS valid_required
		FROM pg_catalog.pg_constraint c
		WHERE c.connamespace = 'hub'::regnamespace
	),
	active_grant_index AS (
		SELECT EXISTS (
			SELECT 1
			FROM pg_catalog.pg_class index_relation
			JOIN pg_catalog.pg_index index_state ON index_state.indexrelid = index_relation.oid
			JOIN pg_catalog.pg_class relation ON relation.oid = index_state.indrelid
			JOIN pg_catalog.pg_am access_method ON access_method.oid = index_relation.relam
			WHERE index_relation.relnamespace = 'hub'::regnamespace
				AND index_relation.relname = 'account_entitlements_active_key'
				AND index_relation.relkind = 'i'
				AND relation.oid = 'hub.account_entitlements'::regclass
				AND relation.relkind = 'r'
				AND access_method.amname = 'btree'
				AND index_state.indisunique
				AND index_state.indisvalid
				AND index_state.indisready
				AND index_state.indislive
				AND index_state.indimmediate
				AND NOT index_state.indisprimary
				AND NOT index_state.indisexclusion
				AND NOT index_state.indnullsnotdistinct
				AND index_state.indnkeyatts = 2
				AND index_state.indnatts = 2
				AND index_state.indexprs IS NULL
				AND pg_catalog.pg_get_indexdef(index_relation.oid) =
					'CREATE UNIQUE INDEX account_entitlements_active_key ON hub.account_entitlements USING btree (account_id, entitlement_name) WHERE (revoked_at IS NULL)'
		) AS valid
	),
	entitlement_schema_state AS (
		SELECT json_build_object(
			'allValidated', all_validated,
			'unvalidatedCount', unvalidated_count,
			'requiredFound', found_required,
			'requiredValid', valid_required,
			'activeGrantIndexValid', (SELECT valid FROM active_grant_index)
		) AS state
		FROM constraint_state
	)
`;

export const entitlementSchemaQuery = `
	WITH ${entitlementSchemaCtes}
	SELECT state AS constraints FROM entitlement_schema_state
`;

export const baselineQuery = `
	BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
	SET LOCAL statement_timeout = '15s';
	SET LOCAL search_path = pg_catalog;
	WITH migration_rows AS (
		SELECT version, filename, checksum
		FROM hub.schema_migrations
		ORDER BY version
	),
	${entitlementSchemaCtes},
	fixture_collision AS (
		SELECT EXISTS (
			SELECT 1
			FROM hub.external_identities
			WHERE provider = 'hub-test'
				OR (provider = 'github' AND provider_subject = '101')
				OR (provider = 'discord' AND provider_subject = '202')
		) AS found
	),
	backfill_state AS (
		SELECT count(*) FILTER (
			WHERE entitlement.entitlement_name <> 'campaign:create'
				OR entitlement.granted_by_account_id IS NOT NULL
				OR entitlement.granted_at IS DISTINCT FROM ledger.applied_at
				OR entitlement.created_at IS DISTINCT FROM ledger.applied_at
		) AS invalid_count,
		count(*) AS total_count
		FROM hub.account_entitlements entitlement
		CROSS JOIN (
			SELECT applied_at
			FROM hub.schema_migrations
			WHERE version = '0009'
		) ledger
		WHERE entitlement.source = 'campaign_owner_backfill'
	),
	entitlement_state AS (
		SELECT count(*) FILTER (
			WHERE account.id IS NULL
				OR entitlement.entitlement_name NOT IN ('campaign:create', 'platform:operate')
				OR length(trim(entitlement.source)) NOT BETWEEN 1 AND 100
				OR entitlement.revoked_at IS NULL AND entitlement.revoked_by_account_id IS NOT NULL
				OR entitlement.revoked_at < entitlement.granted_at
				OR grantor.id IS NULL AND entitlement.granted_by_account_id IS NOT NULL
				OR revoker.id IS NULL AND entitlement.revoked_by_account_id IS NOT NULL
		) AS invalid_count,
		count(*) FILTER (WHERE entitlement.entitlement_name = 'campaign:create'
			AND entitlement.revoked_at IS NULL) AS active_create_grants,
		count(*) FILTER (WHERE entitlement.entitlement_name = 'platform:operate'
			AND entitlement.revoked_at IS NULL
			AND account.status = 'active') AS active_platform_operators
		FROM hub.account_entitlements entitlement
		LEFT JOIN hub.accounts account ON account.id = entitlement.account_id
		LEFT JOIN hub.accounts grantor ON grantor.id = entitlement.granted_by_account_id
		LEFT JOIN hub.accounts revoker ON revoker.id = entitlement.revoked_by_account_id
	),
	active_grant_duplicates AS (
		SELECT count(*) AS duplicate_count
		FROM (
			SELECT account_id, entitlement_name
			FROM hub.account_entitlements
			WHERE revoked_at IS NULL
			GROUP BY account_id, entitlement_name
			HAVING count(*) <> 1
		) duplicates
	),
	application_sessions AS (
		SELECT count(*) AS count
		FROM pg_catalog.pg_stat_activity
		WHERE datname = current_database()
			AND usename = 'hub_runtime'
			AND pid <> pg_backend_pid()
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
			'outboxPending', (
				SELECT count(*) FROM hub.outbox_entries
				WHERE status IN ('pending', 'publishing', 'failed')
			),
			'outboxFailed', (SELECT count(*) FROM hub.outbox_entries WHERE status = 'failed'),
			'semanticOperations', (SELECT count(*) FROM hub.semantic_operations),
			'commandReceipts', (SELECT count(*) FROM hub.command_receipts),
			'entitlements', (SELECT count(*) FROM hub.account_entitlements)
		) AS counts
	)
	SELECT json_build_object(
		'serverVersion', current_setting('server_version'),
		'serverVersionNum', current_setting('server_version_num'),
		'migrations', (
			SELECT COALESCE(json_agg(to_json(migration_rows) ORDER BY migration_rows.version), '[]'::json)
			FROM migration_rows
		),
		'migration0009AppliedAt', (
			SELECT to_char(applied_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
			FROM hub.schema_migrations
			WHERE version = '0009'
		),
		'fixtureCollision', (SELECT found FROM fixture_collision),
		'constraints', (SELECT state FROM entitlement_schema_state),
		'entitlements', json_build_object(
			'invalidCount', (SELECT invalid_count FROM entitlement_state),
			'activeCreateGrantCount', (SELECT active_create_grants FROM entitlement_state),
			'activePlatformOperatorCount', (SELECT active_platform_operators FROM entitlement_state),
			'activeDuplicateCount', (SELECT duplicate_count FROM active_grant_duplicates),
			'backfillInvalidCount', (SELECT invalid_count FROM backfill_state),
			'backfillRowCount', (SELECT total_count FROM backfill_state)
		),
		'applicationSessionCount', (SELECT count FROM application_sessions),
		'counts', (SELECT counts FROM structural)
	)::text;
	COMMIT;
`;

// Only the errno code, exit status, and signal name: never psql output, the environment, or the database URL.
function describeQueryFailure ({error, status, signal}) {
	const errorCode = /^E[A-Z0-9]+$/.test(error?.code ?? "") ? error.code : error ? "OTHER" : "none";
	const exitStatus = Number.isInteger(status) ? status : "none";
	const signalName = /^SIG[A-Z0-9]+$/.test(signal ?? "") ? signal : signal ? "OTHER" : "none";
	return `error=${errorCode}, status=${exitStatus}, signal=${signalName}`;
}

export const runBaseline = ({databaseUrl, phase, target, runPsql = spawnSync}) => {
	if (!databaseUrl) throw new Error(`DATABASE_URL is required.`);
	assertPhase(phase);
	const resolvedTarget = target ?? getLegacyTarget();
	assertPhaseTarget(phase, resolvedTarget);
	const result = runPsql("psql", [
		"--no-psqlrc",
		"--quiet",
		"--tuples-only",
		"--no-align",
		"--set=ON_ERROR_STOP=1",
	], {
		input: baselineQuery,
		encoding: "utf8",
		timeout: 20_000,
		maxBuffer: 1024 * 1024,
		env: getPgEnv({databaseUrl}),
	});
	if (result.error || result.status !== 0) {
		throw new Error(`Restore baseline query failed (${describeQueryFailure(result)}).`);
	}
	let snapshot;
	try {
		snapshot = JSON.parse(result.stdout.trim());
	} catch {
		throw new Error(`Restore baseline query returned invalid output.`);
	}
	return validateBaselineSnapshot({snapshot, phase, target: resolvedTarget});
};

export const assertOriginalConstraints = constraints => {
	if (
		!constraints
		|| constraints.allValidated !== true
		|| Number(constraints.unvalidatedCount) !== 0
		|| Number(constraints.requiredFound) !== 6
		|| Number(constraints.requiredValid) !== 6
		|| constraints.activeGrantIndexValid !== true
	) {
		throw new Error(`Restore target required constraint or active-grant index identity is invalid.`);
	}
};

// `original` admission checks D-specific state (the 0009 entitlement backfill and fixed D harness identities), so
// it stays pinned to the legacy r11f/D target; `before`/`after` follow the selected registry target.
const assertPhaseTarget = (phase, target) => {
	if (phase === "original" && target.releaseTag !== LEGACY_RESTORE_DRILL_TARGET) {
		throw new Error(`Original restore admission is pinned to ${LEGACY_RESTORE_DRILL_TARGET}; ${target.releaseTag} is not supported.`);
	}
};

export const validateBaselineSnapshot = ({snapshot, phase, target = getLegacyTarget()}) => {
	assertPhase(phase);
	assertPhaseTarget(phase, target);
	const label = target.label;
	const versions = Array.isArray(snapshot.migrations) ? snapshot.migrations.map(row => row.version) : [];
	if (JSON.stringify(versions) !== JSON.stringify(target.appliedMigrationVersions)) {
		throw new Error(`Restore target is not exactly at ${label} migrations 0001-${target.requiredMigrationVersion}.`);
	}
	if (!snapshot.migration0009AppliedAt || typeof snapshot.migration0009AppliedAt !== "string") {
		throw new Error(`Restore target is missing the exact migration 0009 ledger timestamp.`);
	}
	if (!/^17\./.test(snapshot.serverVersion || "") || !/^17\d{4}$/.test(snapshot.serverVersionNum || "")) {
		throw new Error(`Restore target is not PostgreSQL 17.`);
	}
	const migrationLedgerSha256 = crypto.createHash("sha256")
		.update(JSON.stringify(snapshot.migrations))
		.digest("hex");
	if (migrationLedgerSha256 !== target.migrationLedgerSha256) {
		throw new Error(`Restore target migration filenames/checksums do not match the exact ${label} source.`);
	}

	const {constraints, entitlements} = snapshot;
	let legacyOutput;
	if (phase === "original") {
		assertOriginalConstraints(constraints);
		if (
			!entitlements
			|| Number(entitlements.invalidCount) !== 0
			|| Number(entitlements.activeDuplicateCount) !== 0
			|| Number(entitlements.backfillInvalidCount) !== 0
			|| Number(entitlements.activePlatformOperatorCount) < 1
		) {
			throw new Error(`Original restore entitlement references or migration backfill rows are inconsistent.`);
		}
		if (snapshot.fixtureCollision === true) {
			throw new Error(`Original restore state collides with fixed D harness identities.`);
		}
		if (Number(snapshot.applicationSessionCount) !== 0) {
			throw new Error(`Original restore state was captured while the application database role was connected.`);
		}
	} else {
		if (Number(constraints?.unvalidatedCount) !== 0) {
			throw new Error(`Restore target has unvalidated constraints.`);
		}
		if (phase === "before" && snapshot.fixtureCollision === true) {
			throw new Error(`Restore target collides with fixed ${label} test fixtures.`);
		}
		legacyOutput = {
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
			unvalidatedConstraintCount: Number(constraints?.unvalidatedCount),
			structuralCounts: snapshot.counts,
		};
	}

	const output = {
		phase,
		status: "ready",
		protocolVersion: target.protocolVersion,
		appliedMigrationVersions: versions,
		migration0009AppliedAt: snapshot.migration0009AppliedAt,
		serverVersion: snapshot.serverVersion,
		serverVersionNum: snapshot.serverVersionNum,
		migrationLedgerSha256,
		fixtureCollision: snapshot.fixtureCollision === true,
		constraints,
		entitlements,
		applicationSessionCount: Number(snapshot.applicationSessionCount),
		structuralCounts: snapshot.counts,
	};
	return legacyOutput ?? output;
};

const runCli = () => {
	const args = process.argv.slice(2);
	const phase = args[0];
	if (!(args.length === 1 || (args.length === 3 && args[1] === "--target"))) throw new Error(USAGE);
	assertPhase(phase);
	const cliTarget = args.length === 3 ? args[2] : undefined;
	const envTarget = process.env[RESTORE_DRILL_TARGET_ENV] || undefined;
	if (cliTarget !== undefined && envTarget !== undefined && cliTarget !== envTarget) {
		throw new Error(`--target and ${RESTORE_DRILL_TARGET_ENV} name different restore drill targets.`);
	}
	// Fail closed before touching the database: unknown targets and unreviewed pins never produce a baseline.
	// New drills default to the deployed release; `original` admission defaults to its only supported D target.
	const defaultTarget = phase === "original" ? LEGACY_RESTORE_DRILL_TARGET : DEFAULT_RESTORE_DRILL_TARGET;
	const target = resolveRestoreDrillTarget(cliTarget ?? envTarget ?? defaultTarget);
	const output = runBaseline({databaseUrl: process.env.DATABASE_URL, phase, target});
	process.stdout.write(`${JSON.stringify(output)}\n`);
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) runCli();
