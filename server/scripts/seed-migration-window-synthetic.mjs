import {parseArgs} from "node:util";
import pg from "pg";
import {
	assertIsolatedMigrationWindowTarget,
	getMigrationLedgerSha256,
	MigrationWindowRefusal,
	sanitizePgError,
	SOURCE_0009_MIGRATION_LEDGER_SHA256,
} from "../src/migration-window-measurement.js";

// Seeds deterministic synthetic semantic-operation history into an EMPTY Hub
// database at migration 0009 on a loopback disposable server, so the 0010-0014
// migration window can be measured at chosen scales. Never for restored copies.

const USAGE = `Usage: HUB_MIGRATION_WINDOW_DATABASE_URL=postgresql://...@127.0.0.1:<port>/<db> \\
  node server/scripts/seed-migration-window-synthetic.mjs --synthetic-disposable \\
  --operations <n> [--operations-per-campaign 500] [--argument-bytes 768] [--event-payload-bytes 256]`;

const ROLE_NAMES = {runtimeRole: "hub_runtime", backupRole: "hub_backup", operationsRole: "hub_operations"};

function getPositiveInteger (value, label, {min = 1, max = 50_000_000} = {}) {
	const number = Number(value);
	if (!Number.isInteger(number) || number < min || number > max) throw new MigrationWindowRefusal("ARGUMENT_INVALID", `${label} must be an integer between ${min} and ${max}.`);
	return number;
}

async function pAssertEmptyAt0009 (client) {
	const ledger = await client.query(`SELECT version, filename, checksum FROM hub.schema_migrations ORDER BY version`);
	if (getMigrationLedgerSha256(ledger.rows) !== SOURCE_0009_MIGRATION_LEDGER_SHA256) {
		throw new MigrationWindowRefusal("LEDGER_NOT_0009", "Seed target must be exactly at migrations 0001-0009.");
	}
	const counts = await client.query(`
		SELECT
			(SELECT count(*) FROM hub.accounts)::int AS accounts,
			(SELECT count(*) FROM hub.campaigns)::int AS campaigns,
			(SELECT count(*) FROM hub.semantic_operations)::int AS operations
	`);
	const row = counts.rows[0];
	if (row.accounts || row.campaigns || row.operations) {
		throw new MigrationWindowRefusal("TARGET_NOT_EMPTY", "Seed target must be an empty disposable database.");
	}
}

async function pEnsureSyntheticRoles (client) {
	for (const role of Object.values(ROLE_NAMES)) {
		await client.query(`DO $role$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${role}') THEN CREATE ROLE ${role} NOLOGIN; END IF; END $role$`);
	}
	// The grant surface production holds at 0009 (r11f database-roles.js). The
	// current pGrantHubDatabaseRoles names a 0011 table, so it cannot run here.
	const {runtimeRole, backupRole, operationsRole} = ROLE_NAMES;
	for (const statement of [
		`REVOKE CREATE ON SCHEMA hub FROM PUBLIC`,
		`GRANT USAGE ON SCHEMA hub TO ${runtimeRole}`,
		`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA hub TO ${runtimeRole}`,
		`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA hub TO ${runtimeRole}`,
		`REVOKE CREATE ON SCHEMA hub FROM ${runtimeRole}`,
		`ALTER DEFAULT PRIVILEGES IN SCHEMA hub GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${runtimeRole}`,
		`ALTER DEFAULT PRIVILEGES IN SCHEMA hub GRANT USAGE, SELECT ON SEQUENCES TO ${runtimeRole}`,
		`GRANT USAGE ON SCHEMA hub TO ${backupRole}`,
		`GRANT SELECT ON ALL TABLES IN SCHEMA hub TO ${backupRole}`,
		`GRANT SELECT ON ALL SEQUENCES IN SCHEMA hub TO ${backupRole}`,
		`REVOKE CREATE ON SCHEMA hub FROM ${backupRole}`,
		`ALTER DEFAULT PRIVILEGES IN SCHEMA hub GRANT SELECT ON TABLES TO ${backupRole}`,
		`ALTER DEFAULT PRIVILEGES IN SCHEMA hub GRANT SELECT ON SEQUENCES TO ${backupRole}`,
		`GRANT USAGE ON SCHEMA hub TO ${operationsRole}`,
		`GRANT SELECT, INSERT ON hub.operational_runs TO ${operationsRole}`,
		`REVOKE CREATE ON SCHEMA hub FROM ${operationsRole}`,
	]) await client.query(statement);
}

function getSeedStatements ({operations, perCampaign, argumentBytes, eventPayloadBytes}) {
	const campaigns = Math.ceil(operations / perCampaign);
	const accounts = campaigns * 5;
	const account = expr => `md5('mw-account-' || (${expr}))::uuid`;
	const campaign = expr => `md5('mw-campaign-' || (${expr}))::uuid`;
	const character = (campaignExpr, slotExpr) => `md5('mw-character-' || (${campaignExpr}) || '-' || (${slotExpr}))::uuid`;
	const event = (opExpr, kind) => `md5('mw-event-' || (${opExpr}) || '-${kind}')::uuid`;
	// r = i % 20 selects the status mix: 0-9 applied direct, 10-11 proposed, 12-13 rejected,
	// 14 cancelled, 15 expired, 16 failed, 17-19 applied peer source-cost.
	return [
		`CREATE TEMP TABLE mw_plan ON COMMIT DROP AS
			SELECT
				i,
				(i - 1) / ${perCampaign} + 1 AS c,
				(i - 1) % ${perCampaign} + 1 AS j,
				i % 20 AS r,
				i % 4 + 1 AS target_slot,
				(i + 1) % 4 + 1 AS source_slot,
				now() - make_interval(secs => ${operations} - i + 60) AS at
			FROM generate_series(1, ${operations}) AS i`,
		`INSERT INTO hub.accounts (id, display_name)
			SELECT ${account("a")}, 'Synthetic account ' || a FROM generate_series(1, ${accounts}) AS a`,
		`INSERT INTO hub.external_identities (id, account_id, provider, provider_subject)
			SELECT md5('mw-identity-' || a)::uuid, ${account("a")}, 'mw-synthetic', 'subject-' || a
			FROM generate_series(1, ${accounts}) AS a`,
		`INSERT INTO hub.campaigns (id, owner_account_id, name, next_event_sequence)
			SELECT ${campaign("c")}, ${account("(c - 1) * 5 + 1")}, 'Synthetic campaign ' || c, ${perCampaign * 3 + 10}
			FROM generate_series(1, ${campaigns}) AS c`,
		`INSERT INTO hub.memberships (id, campaign_id, account_id, role)
			SELECT md5('mw-membership-' || c || '-' || m)::uuid, ${campaign("c")}, ${account("(c - 1) * 5 + m")},
				CASE WHEN m = 1 THEN 'dm' ELSE 'player' END
			FROM generate_series(1, ${campaigns}) AS c, generate_series(1, 5) AS m`,
		`INSERT INTO hub.characters (id, owner_account_id, campaign_id, schema_version, revision, data)
			SELECT ${character("c", "k")}, ${account("(c - 1) * 5 + k + 1")}, ${campaign("c")}, 1, 1,
				jsonb_build_object('synthetic', true, 'name', 'Synthetic character ' || k)
			FROM generate_series(1, ${campaigns}) AS c, generate_series(1, 4) AS k`,
		`INSERT INTO hub.rules_versions (id, campaign_id, version, schema_version, rules)
			SELECT md5('mw-rules-' || c)::uuid, ${campaign("c")}, 1, 1, '{"synthetic": true}'::jsonb
			FROM generate_series(1, ${campaigns}) AS c`,
		`INSERT INTO hub.domain_events (id, campaign_id, sequence, event_type, actor_account_id, aggregate_type, aggregate_id, visibility, payload, created_at)
			SELECT
				${event("p.i", "' || e.k || '")},
				${campaign("p.c")},
				(p.j - 1) * 3 + e.k,
				CASE e.k WHEN 1 THEN 'semantic_operation.created' WHEN 2 THEN 'semantic_operation.resolved' ELSE 'semantic_operation.source_cost' END,
				${account("(p.c - 1) * 5 + 2")},
				'semantic_operation',
				md5('mw-operation-' || p.i)::uuid,
				'all_members',
				jsonb_build_object('synthetic', true, 'pad', repeat('e', ${eventPayloadBytes})),
				p.at + make_interval(secs => e.k)
			FROM mw_plan AS p
			CROSS JOIN (VALUES (1), (2), (3)) AS e(k)
			WHERE e.k = 1
				OR (e.k = 2 AND p.r NOT IN (10, 11))
				OR (e.k = 3 AND p.r >= 17)`,
		`INSERT INTO hub.semantic_operations (
				id, campaign_id, origin_actor_account_id, source_character_id, target_character_id, target_ref,
				status, version, kind, arguments, source_entity, effect_template_id, choice,
				resulting_character_revision, expires_at, terminal_reason,
				created_event_id, applied_event_id, terminal_event_id, created_at, updated_at, resolved_at,
				target_owner_account_id_at_proposal, source_cost_version, source_cost, rules_version_id, rules_pin,
				template_registry_version, effect_resolution_seed, source_revision_observed, target_revision_observed,
				resulting_source_character_revision, source_cost_event_id, private_failure_code
			)
			SELECT
				md5('mw-operation-' || p.i)::uuid,
				${campaign("p.c")},
				${account("(p.c - 1) * 5 + 2")},
				CASE WHEN p.r >= 17 THEN ${character("p.c", "p.source_slot")} END,
				${character("p.c", "p.target_slot")},
				CASE WHEN p.r >= 17 THEN md5('mw-target-ref-' || p.i)::uuid END,
				CASE
					WHEN p.r <= 9 OR p.r >= 17 THEN 'applied'
					WHEN p.r <= 11 THEN 'proposed'
					WHEN p.r <= 13 THEN 'rejected'
					WHEN p.r = 14 THEN 'cancelled'
					WHEN p.r = 15 THEN 'expired'
					ELSE 'failed'
				END,
				1,
				'synthetic_effect',
				jsonb_build_object('synthetic', true, 'pad', repeat('a', ${argumentBytes})),
				CASE WHEN p.r >= 17 THEN '{"synthetic": true}'::jsonb END,
				CASE WHEN p.r >= 17 THEN 'mw-synthetic-template' END,
				CASE WHEN p.r >= 17 THEN '{"synthetic": true}'::jsonb END,
				CASE WHEN p.r <= 9 OR p.r >= 17 THEN p.i END,
				CASE WHEN p.r IN (10, 11) THEN p.at + interval '1 hour' END,
				CASE WHEN p.r BETWEEN 12 AND 16 THEN 'synthetic' END,
				${event("p.i", "1")},
				CASE WHEN p.r <= 9 OR p.r >= 17 THEN ${event("p.i", "2")} END,
				CASE WHEN p.r BETWEEN 12 AND 16 THEN ${event("p.i", "2")} END,
				p.at,
				p.at,
				CASE WHEN p.r NOT IN (10, 11) THEN p.at + interval '2 seconds' END,
				CASE WHEN p.r >= 17 THEN ${account("(p.c - 1) * 5 + p.target_slot + 1")} END,
				CASE WHEN p.r >= 17 THEN 1 END,
				CASE WHEN p.r >= 17 THEN '{"components": []}'::jsonb END,
				CASE WHEN p.r >= 17 THEN md5('mw-rules-' || p.c)::uuid END,
				CASE WHEN p.r >= 17 THEN '{"synthetic": true}'::jsonb END,
				CASE WHEN p.r >= 17 THEN 'mw-synthetic-registry-1' END,
				CASE WHEN p.r >= 17 THEN decode(md5('mw-seed-a-' || p.i) || md5('mw-seed-b-' || p.i), 'hex') END,
				CASE WHEN p.r >= 17 THEN 1 END,
				CASE WHEN p.r >= 17 THEN 1 END,
				CASE WHEN p.r >= 17 THEN p.i END,
				CASE WHEN p.r >= 17 THEN ${event("p.i", "3")} END,
				CASE WHEN p.r = 16 THEN 'TARGET_EFFECT_UNAVAILABLE' END
			FROM mw_plan AS p`,
		`INSERT INTO hub.semantic_operation_commands (command_id, operation_id, actor_account_id, command_type, request_hash, response, event_ids, created_at)
			SELECT
				md5('mw-command-' || p.i || '-' || n)::uuid,
				md5('mw-operation-' || p.i)::uuid,
				${account("(p.c - 1) * 5 + 2")},
				CASE
					WHEN n = 1 AND p.r <= 9 THEN 'create_direct'
					WHEN n = 1 THEN 'create_proposal'
					WHEN p.r IN (12, 13) THEN 'reject'
					WHEN p.r = 14 THEN 'cancel'
					ELSE 'accept'
				END,
				md5('mw-request-' || p.i || '-' || n),
				'{"synthetic": true}'::jsonb,
				ARRAY[${event("p.i", "' || n || '")}],
				p.at + make_interval(secs => n)
			FROM mw_plan AS p
			CROSS JOIN (VALUES (1), (2)) AS command(n)
			WHERE n = 1 OR p.r IN (12, 13, 14) OR p.r >= 17`,
	];
}

async function main () {
	const {values} = parseArgs({
		options: {
			"synthetic-disposable": {type: "boolean", default: false},
			"operations": {type: "string"},
			"operations-per-campaign": {type: "string", default: "500"},
			"argument-bytes": {type: "string", default: "768"},
			"event-payload-bytes": {type: "string", default: "256"},
			"help": {type: "boolean", default: false},
		},
		strict: true,
	});
	if (values.help) {
		process.stdout.write(`${USAGE}\n`);
		return;
	}
	if (!values["synthetic-disposable"]) throw new MigrationWindowRefusal("CONFIRMATION_REQUIRED", `--synthetic-disposable is required.\n${USAGE}`);
	const options = {
		operations: getPositiveInteger(values.operations, "--operations"),
		perCampaign: getPositiveInteger(values["operations-per-campaign"], "--operations-per-campaign", {max: 1_000_000}),
		argumentBytes: getPositiveInteger(values["argument-bytes"], "--argument-bytes", {min: 0, max: 1_000_000}),
		eventPayloadBytes: getPositiveInteger(values["event-payload-bytes"], "--event-payload-bytes", {min: 0, max: 1_000_000}),
	};
	const databaseUrl = process.env.HUB_MIGRATION_WINDOW_DATABASE_URL;
	const {hostClass} = assertIsolatedMigrationWindowTarget({databaseUrl, publicDomain: process.env.HUB_PUBLIC_DOMAIN});
	if (hostClass !== "loopback") throw new MigrationWindowRefusal("SEED_NOT_LOOPBACK", "Synthetic seeding is only allowed on a loopback disposable server.");

	const client = new pg.Client({
		connectionString: databaseUrl,
		ssl: process.env.HUB_DATABASE_SSL === "false" ? false : {rejectUnauthorized: true},
		connectionTimeoutMillis: 5_000,
		application_name: "hub-mw-seed",
	});
	await client.connect();
	const startedAt = performance.now();
	try {
		await pAssertEmptyAt0009(client);
		await pEnsureSyntheticRoles(client);
		await client.query("BEGIN");
		try {
			for (const statement of getSeedStatements(options)) await client.query(statement);
			await client.query("COMMIT");
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		}
		await client.query("VACUUM (ANALYZE) hub.accounts, hub.campaigns, hub.memberships, hub.characters, hub.rules_versions, hub.domain_events, hub.semantic_operations, hub.semantic_operation_commands");
		const counts = await client.query(`
			SELECT json_build_object(
				'accounts', (SELECT count(*) FROM hub.accounts),
				'campaigns', (SELECT count(*) FROM hub.campaigns),
				'characters', (SELECT count(*) FROM hub.characters),
				'domainEvents', (SELECT count(*) FROM hub.domain_events),
				'semanticOperations', (SELECT count(*) FROM hub.semantic_operations),
				'semanticOperationCommands', (SELECT count(*) FROM hub.semantic_operation_commands)
			) AS counts
		`);
		process.stdout.write(`${JSON.stringify({
			status: "seeded",
			options,
			seedMs: Math.round(performance.now() - startedAt),
			counts: counts.rows[0].counts,
		})}\n`);
	} finally {
		await client.end();
	}
}

try {
	await main();
} catch (error) {
	process.stderr.write(`${JSON.stringify({status: "refused-or-failed", error: sanitizePgError(error), message: error instanceof MigrationWindowRefusal ? error.message : undefined})}\n`);
	process.exitCode = error instanceof MigrationWindowRefusal ? 2 : 1;
}
