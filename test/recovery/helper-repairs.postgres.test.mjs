// SOURCE ONLY: unrun. Later execution requires separate permission for a disposable fixture DB.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import test from "node:test";
import {
	assertOriginalConstraints,
	entitlementSchemaQuery,
} from "../../server/scripts/restore-drill-baseline.mjs";
import {bffClientAddressSql} from "../../server/scripts/restore-drill-readback.mjs";

console.info("QUALIFICATION: real PG17 cast/catalog fixtures only when separately executed; never restored-state, pg_stat_activity/BFF, installed SDK, session, or recovery proof. Requires separately admitted fresh/exclusive fixture ownership; catalog profile checks do not attest isolation. S1 regressions additionally create/drop only their own public routine/enum sentinels.");

const migration0009 = fs.readFileSync(new URL("./fixtures/0009_account_entitlements.sql", import.meta.url), "utf8");
const accountId = "11111111-1111-4111-8111-111111111111";
const secondAccountId = "22222222-2222-4222-8222-222222222222";

const createFixtureClient = () => {
	assert.equal(process.env.E_HELPER_PG_FIXTURE_CONFIRM, "EMPTY_DISPOSABLE_SCHEMA_FIXTURE_ONLY");
	const rawUrl = process.env.E_HELPER_PG_FIXTURE_URL;
	assert.ok(rawUrl, "An explicitly admitted empty disposable PG17 fixture URL is required; this is not a skip.");
	const url = new URL(rawUrl);
	assert.equal(url.protocol, "postgresql:");
	assert.equal(url.hostname, "127.0.0.1");
	assert.match(url.port, /^\d{1,5}$/);
	assert.match(url.pathname, /^\/e_helper_source_test_[0-9a-f]{32}$/);
	assert.equal(url.search, "");
	assert.equal(url.hash, "");
	const sourceRoot = process.env.E_HELPER_PG_DEPENDENCY_ROOT;
	assert.ok(sourceRoot && path.isAbsolute(sourceRoot), "Use a separately admitted existing dependency root; no installation.");
	const {Client} = createRequire(path.join(sourceRoot, "package.json"))("pg");
	return {databaseName: url.pathname.slice(1),
		client: new Client({
			connectionString: rawUrl,
			ssl: false,
			connectionTimeoutMillis: 5000,
			query_timeout: 10000,
			statement_timeout: 10000,
		})};
};

// Supported PG17 fixture profile: system namespaces plus an object-empty public schema.
// Schema dependencies also cover public namespace objects beyond relations, routines and types.
const assertFixtureProfile = async (client, databaseName) => {
	const identity = await client.query(`
		SELECT current_database() AS database, current_setting('server_version_num') AS version,
			(SELECT count(*) FROM pg_catalog.pg_namespace
				WHERE nspname NOT IN ('public', 'information_schema') AND left(nspname, 3) <> 'pg_') AS custom_schemas,
			(SELECT count(*) FROM pg_catalog.pg_class relation
				JOIN pg_catalog.pg_namespace namespace ON namespace.oid = relation.relnamespace
				WHERE namespace.nspname <> 'information_schema' AND left(namespace.nspname, 3) <> 'pg_') AS user_relations,
			(SELECT count(*) FROM pg_catalog.pg_proc
				WHERE pronamespace = 'public'::regnamespace) AS public_routines,
			(SELECT count(*) FROM pg_catalog.pg_type
				WHERE typnamespace = 'public'::regnamespace) AS public_types,
			(SELECT count(*) FROM pg_catalog.pg_depend
				WHERE refclassid = 'pg_catalog.pg_namespace'::regclass
					AND refobjid = 'public'::regnamespace) AS public_namespace_dependents
	`);
	assert.equal(identity.rows.length, 1);
	const state = identity.rows[0];
	assert.equal(state.database, databaseName);
	assert.match(state.version, /^17\d{4}$/);
	if (["custom_schemas", "user_relations", "public_routines", "public_types", "public_namespace_dependents"]
		.some(key => Number(state[key]) !== 0)) {
		const error = new Error("PG_FIXTURE_NOT_PRISTINE");
		error.code = "PG_FIXTURE_NOT_PRISTINE";
		throw error;
	}
};

const withFixture = async (run, observeQuery = () => {}) => {
	const {client, databaseName} = createFixtureClient();
	const query = client.query.bind(client);
	client.query = (...args) => {
		observeQuery(args[0]);
		return query(...args);
	};
	const ownedSchemas = [];
	let result;
	let mainFailed = false;
	let mainError;
	try {
		await client.connect();
		await assertFixtureProfile(client, databaseName);
		await client.query("CREATE SCHEMA hub");
		ownedSchemas.push("hub");
		await client.query("CREATE SCHEMA helper_other");
		ownedSchemas.push("helper_other");
		await client.query(`
			CREATE TABLE hub.accounts (
				id uuid PRIMARY KEY,
				status text NOT NULL DEFAULT 'active'
			);
			CREATE TABLE hub.campaigns (
				owner_account_id uuid NOT NULL REFERENCES hub.accounts(id),
				status text NOT NULL DEFAULT 'active'
			);
		`);
		await client.query(migration0009);
		result = await run(client);
	} catch (error) {
		mainFailed = true;
		mainError = error;
	}
	const cleanupErrors = [];
	for (const schema of ownedSchemas) {
		try {
			await client.query(`DROP SCHEMA ${schema} CASCADE`);
		} catch (error) {
			cleanupErrors.push(error);
		}
	}
	try {
		await client.end();
	} catch (error) {
		cleanupErrors.push(error);
	}
	if (cleanupErrors.length) {
		throw new AggregateError(mainFailed ? [mainError, ...cleanupErrors] : cleanupErrors, "PG fixture cleanup failed; do not reuse an uncertain fixture database.");
	}
	if (mainFailed) throw mainError;
	return result;
};

const readSchema = async client => {
	await client.query("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
	try {
		await client.query("SET LOCAL search_path = pg_catalog");
		await client.query("SET LOCAL statement_timeout = '5s'");
		const result = await client.query(entitlementSchemaQuery);
		assert.equal(result.rows.length, 1);
		assert.equal((await client.query("SHOW transaction_read_only")).rows[0].transaction_read_only, "on");
		return result.rows[0].constraints;
	} finally {
		await client.query("ROLLBACK");
	}
};

test("REAL PG: the production address SQL crosses inet text/host boundaries without weakening equality", async () => {
	await withFixture(async client => {
		for (const [source, expected] of [["172.18.0.5", "172.18.0.5"], ["172.18.0.6/32", "172.18.0.6"]]) {
			const result = await client.query(`
				SELECT activity.client_addr::text AS inet_text,
					${bffClientAddressSql} AS client_address
				FROM (SELECT $1::inet AS client_addr) activity
			`, [source]);
			assert.equal(result.rows[0].inet_text, `${expected}/32`);
			assert.equal(result.rows[0].client_address, expected);
			assert.equal(result.rows[0].client_address === "172.18.0.5", expected === "172.18.0.5");
		}
	});
});

test("REAL PG: unchanged complete migration 0009 has the exact six constraints and enforcing index", async () => {
	await withFixture(async client => {
		const state = await readSchema(client);
		assert.deepEqual(state, {
			allValidated: true, unvalidatedCount: 0, requiredFound: 6, requiredValid: 6, activeGrantIndexValid: true,
		});
		assert.doesNotThrow(() => assertOriginalConstraints(state));
	});
});

const wrongConstraintCases = [
	["same name on wrong relation", `
		ALTER TABLE hub.account_entitlements DROP CONSTRAINT account_entitlements_source_check;
		ALTER TABLE hub.accounts ADD CONSTRAINT account_entitlements_source_check CHECK (status IS NOT NULL);
	`],
	["wrong schema", `
		ALTER TABLE hub.account_entitlements DROP CONSTRAINT account_entitlements_source_check;
		CREATE TABLE helper_other.account_entitlements (
			source text CONSTRAINT account_entitlements_source_check CHECK (length(trim(source)) BETWEEN 1 AND 100)
		);
	`],
	["wrong kind", `
		ALTER TABLE hub.account_entitlements DROP CONSTRAINT account_entitlements_source_check;
		ALTER TABLE hub.account_entitlements ADD CONSTRAINT account_entitlements_source_check UNIQUE (source);
	`],
	["CHECK true with correct name", `
		ALTER TABLE hub.account_entitlements DROP CONSTRAINT account_entitlements_source_check;
		ALTER TABLE hub.account_entitlements ADD CONSTRAINT account_entitlements_source_check CHECK (true);
	`],
	["wrong allowed entitlements", `
		ALTER TABLE hub.account_entitlements DROP CONSTRAINT account_entitlements_entitlement_name_check;
		ALTER TABLE hub.account_entitlements ADD CONSTRAINT account_entitlements_entitlement_name_check
			CHECK (entitlement_name IN ('campaign:create', 'platform:operate', 'other'));
	`],
	["wrong source length semantics", `
		ALTER TABLE hub.account_entitlements DROP CONSTRAINT account_entitlements_source_check;
		ALTER TABLE hub.account_entitlements ADD CONSTRAINT account_entitlements_source_check
			CHECK (length(source) BETWEEN 1 AND 100);
	`],
	["wrong revocation semantics", `
		ALTER TABLE hub.account_entitlements DROP CONSTRAINT account_entitlements_revocation_check;
		ALTER TABLE hub.account_entitlements ADD CONSTRAINT account_entitlements_revocation_check
			CHECK (revoked_at IS NULL OR revoked_at >= granted_at);
	`],
	["FK wrong source column", `
		ALTER TABLE hub.account_entitlements DROP CONSTRAINT account_entitlements_account_id_fkey;
		ALTER TABLE hub.account_entitlements ADD CONSTRAINT account_entitlements_account_id_fkey
			FOREIGN KEY (granted_by_account_id) REFERENCES hub.accounts(id) ON DELETE CASCADE;
	`],
	["FK wrong referenced relation", `
		CREATE TABLE hub.fake_accounts (id uuid PRIMARY KEY);
		ALTER TABLE hub.account_entitlements DROP CONSTRAINT account_entitlements_account_id_fkey;
		ALTER TABLE hub.account_entitlements ADD CONSTRAINT account_entitlements_account_id_fkey
			FOREIGN KEY (account_id) REFERENCES hub.fake_accounts(id) ON DELETE CASCADE;
	`],
	["FK wrong referenced schema", `
		CREATE TABLE helper_other.accounts (id uuid PRIMARY KEY);
		ALTER TABLE hub.account_entitlements DROP CONSTRAINT account_entitlements_account_id_fkey;
		ALTER TABLE hub.account_entitlements ADD CONSTRAINT account_entitlements_account_id_fkey
			FOREIGN KEY (account_id) REFERENCES helper_other.accounts(id) ON DELETE CASCADE;
	`],
	["FK wrong referenced column", `
		ALTER TABLE hub.accounts ADD COLUMN other_id uuid UNIQUE;
		ALTER TABLE hub.account_entitlements DROP CONSTRAINT account_entitlements_account_id_fkey;
		ALTER TABLE hub.account_entitlements ADD CONSTRAINT account_entitlements_account_id_fkey
			FOREIGN KEY (account_id) REFERENCES hub.accounts(other_id) ON DELETE CASCADE;
	`],
	["FK wrong delete action", `
		ALTER TABLE hub.account_entitlements DROP CONSTRAINT account_entitlements_granted_by_account_id_fkey;
		ALTER TABLE hub.account_entitlements ADD CONSTRAINT account_entitlements_granted_by_account_id_fkey
			FOREIGN KEY (granted_by_account_id) REFERENCES hub.accounts(id) ON DELETE CASCADE;
	`],
	["FK wrong update action", `
		ALTER TABLE hub.account_entitlements DROP CONSTRAINT account_entitlements_revoked_by_account_id_fkey;
		ALTER TABLE hub.account_entitlements ADD CONSTRAINT account_entitlements_revoked_by_account_id_fkey
			FOREIGN KEY (revoked_by_account_id) REFERENCES hub.accounts(id) ON DELETE SET NULL ON UPDATE CASCADE;
	`],
	["not validated", `
		ALTER TABLE hub.account_entitlements DROP CONSTRAINT account_entitlements_source_check;
		ALTER TABLE hub.account_entitlements ADD CONSTRAINT account_entitlements_source_check
			CHECK (length(trim(source)) BETWEEN 1 AND 100) NOT VALID;
	`],
];

for (const [label, sql] of wrongConstraintCases) {
	test(`REAL PG: reject constraint ${label} with otherwise valid empty entitlement rows`, async () => {
		await withFixture(async client => {
			await client.query(sql);
			const state = await readSchema(client);
			assert.ok(state.requiredFound < 6 || state.requiredValid < 6);
			assert.throws(() => assertOriginalConstraints(state), /identity is invalid/);
		});
	});
}

for (const [label, replacement] of [
	["absent", ""],
	["nonunique", "CREATE INDEX account_entitlements_active_key ON hub.account_entitlements (account_id, entitlement_name) WHERE revoked_at IS NULL"],
	["wrong columns", "CREATE UNIQUE INDEX account_entitlements_active_key ON hub.account_entitlements (account_id, source) WHERE revoked_at IS NULL"],
	["wrong order", "CREATE UNIQUE INDEX account_entitlements_active_key ON hub.account_entitlements (entitlement_name, account_id) WHERE revoked_at IS NULL"],
	["wrong predicate", "CREATE UNIQUE INDEX account_entitlements_active_key ON hub.account_entitlements (account_id, entitlement_name) WHERE revoked_at IS NOT NULL"],
	["no predicate", "CREATE UNIQUE INDEX account_entitlements_active_key ON hub.account_entitlements (account_id, entitlement_name)"],
	["wrong relation", "CREATE UNIQUE INDEX account_entitlements_active_key ON hub.campaigns (owner_account_id, status)"],
	["wrong identity", "CREATE UNIQUE INDEX other_active_key ON hub.account_entitlements (account_id, entitlement_name) WHERE revoked_at IS NULL"],
]) {
	test(`REAL PG: reject ${label} active-grant enforcing index even without duplicate current rows`, async () => {
		await withFixture(async client => {
			await client.query("DROP INDEX hub.account_entitlements_active_key");
			if (replacement) await client.query(replacement);
			const state = await readSchema(client);
			assert.equal(state.requiredValid, 6);
			assert.equal(state.activeGrantIndexValid, false);
			assert.throws(() => assertOriginalConstraints(state), /identity is invalid/);
		});
	});
}

test("REAL PG: reject an actually invalid same-name unique index left by a failed concurrent build", async () => {
	await withFixture(async client => {
		await client.query("DROP INDEX hub.account_entitlements_active_key");
		await client.query("INSERT INTO hub.accounts (id) VALUES ($1)", [accountId]);
		await client.query(`
			INSERT INTO hub.account_entitlements (id, account_id, entitlement_name, source)
			VALUES (gen_random_uuid(), $1, 'campaign:create', 'fixture'),
				(gen_random_uuid(), $1, 'campaign:create', 'fixture')
		`, [accountId]);
		await assert.rejects(client.query(`
			CREATE UNIQUE INDEX CONCURRENTLY account_entitlements_active_key
			ON hub.account_entitlements (account_id, entitlement_name) WHERE revoked_at IS NULL
		`), {code: "23505"});
		assert.equal((await client.query(`
			SELECT indisvalid FROM pg_catalog.pg_index
			WHERE indexrelid = 'hub.account_entitlements_active_key'::regclass
		`)).rows[0].indisvalid, false);
		// Remove the bad row so a current-row duplicate count cannot substitute for index validity.
		await client.query(`
			DELETE FROM hub.account_entitlements
			WHERE id = (SELECT id FROM hub.account_entitlements ORDER BY id LIMIT 1)
		`);
		assert.equal((await client.query("SELECT count(*) FROM hub.account_entitlements")).rows[0].count, "1");
		const state = await readSchema(client);
		assert.equal(state.activeGrantIndexValid, false);
		assert.throws(() => assertOriginalConstraints(state), /identity is invalid/);
	});
});

test("REAL PG: schema admission preserves revoked creator grants and transferred ownership", async () => {
	await withFixture(async client => {
		await client.query("INSERT INTO hub.accounts (id) VALUES ($1), ($2)", [accountId, secondAccountId]);
		await client.query("INSERT INTO hub.campaigns (owner_account_id) VALUES ($1)", [accountId]);
		await client.query(`
			INSERT INTO hub.account_entitlements (id, account_id, entitlement_name, source)
			VALUES (gen_random_uuid(), $1, 'platform:operate', 'fixture_operator'),
				(gen_random_uuid(), $1, 'campaign:create', 'fixture_create');
		`, [accountId]);
		await client.query(`
			UPDATE hub.account_entitlements SET revoked_at = clock_timestamp(), revoked_by_account_id = $1
			WHERE entitlement_name = 'campaign:create'
		`, [accountId]);
		await client.query("UPDATE hub.campaigns SET owner_account_id = $1", [secondAccountId]);
		const state = await readSchema(client);
		assert.doesNotThrow(() => assertOriginalConstraints(state));
		assert.equal((await client.query(`
			SELECT count(*) FROM hub.account_entitlements
			WHERE entitlement_name = 'campaign:create' AND revoked_at IS NULL
		`)).rows[0].count, "0");
	});
});

const sentinelCases = [
	{
		kind: "SQL routine",
		create: "CREATE FUNCTION public.e_helper_s1_routine_sentinel() RETURNS integer LANGUAGE sql AS 'SELECT 1'",
		read: `
			SELECT oid::text AS oid, prosrc, prorettype::regtype::text AS return_type
			FROM pg_catalog.pg_proc
			WHERE pronamespace = 'public'::regnamespace
				AND proname = 'e_helper_s1_routine_sentinel' AND pronargs = 0
		`,
		drop: "DROP FUNCTION public.e_helper_s1_routine_sentinel()",
	},
	{
		kind: "standalone enum type",
		create: "CREATE TYPE public.e_helper_s1_enum_sentinel AS ENUM ('owned_sentinel')",
		read: `
			SELECT type_row.oid::text AS oid, type_row.typtype, type_row.typrelid,
				ARRAY(SELECT enumlabel::text FROM pg_catalog.pg_enum
					WHERE enumtypid = type_row.oid ORDER BY enumsortorder) AS labels
			FROM pg_catalog.pg_type type_row
			WHERE type_row.typnamespace = 'public'::regnamespace
				AND type_row.typname = 'e_helper_s1_enum_sentinel'
		`,
		drop: "DROP TYPE public.e_helper_s1_enum_sentinel",
	},
];

const readSentinel = async (client, sentinel) => {
	const result = await client.query(sentinel.read);
	assert.equal(result.rows.length, 1, "Owned sentinel identity must still be present and unambiguous.");
	assert.match(result.rows[0].oid, /^\d+$/);
	return result.rows[0];
};

for (const sentinel of sentinelCases) {
	test(`REAL PG S1: refuse an existing public ${sentinel.kind} before fixture schema creation`, async () => {
		const {client, databaseName} = createFixtureClient();
		let created = false;
		let ownedState;
		let mainFailed = false;
		let mainError;
		try {
			await client.connect();
			await assertFixtureProfile(client, databaseName);
			// Future permission must separately include CREATE in public for these two exact sentinels.
			await client.query(sentinel.create);
			created = true;
			ownedState = await readSentinel(client, sentinel);
			assert.equal(Number((await client.query(`
				SELECT count(*) FROM pg_catalog.pg_class
				WHERE relnamespace = 'public'::regnamespace
			`)).rows[0].count), 0, "The sentinel must reproduce the relation-empty counterexample.");
			const attemptedQueries = [];
			await assert.rejects(withFixture(
				() => assert.fail("Nonempty fixture must be refused before setup/callback."),
				sql => attemptedQueries.push(sql),
			), {code: "PG_FIXTURE_NOT_PRISTINE"});
			assert.equal(attemptedQueries.includes("CREATE SCHEMA hub"), false);
			assert.equal(attemptedQueries.includes("CREATE SCHEMA helper_other"), false);
			assert.deepEqual((await client.query(`
				SELECT to_regnamespace('hub') AS hub, to_regnamespace('helper_other') AS helper_other
			`)).rows[0], {hub: null, helper_other: null});
			assert.deepEqual(await readSentinel(client, sentinel), ownedState, "Refusal must preserve the existing sentinel.");
		} catch (error) {
			mainFailed = true;
			mainError = error;
		}
		const cleanupErrors = [];
		if (created) {
			try {
				assert.ok(ownedState, "Do not drop a sentinel whose created identity was not captured.");
				const current = await readSentinel(client, sentinel);
				assert.equal(current.oid, ownedState.oid, "Do not drop a replaced or pre-existing object.");
				await client.query(sentinel.drop);
			} catch (error) {
				cleanupErrors.push(error);
			}
		}
		try {
			await client.end();
		} catch (error) {
			cleanupErrors.push(error);
		}
		if (cleanupErrors.length) {
			throw new AggregateError(mainFailed ? [mainError, ...cleanupErrors] : cleanupErrors,
				"S1 sentinel cleanup failed; retain the uncertain fixture for separate disposition.",
				{cause: mainFailed ? mainError : cleanupErrors[0]});
		}
		if (mainFailed) throw mainError;
	});
}
