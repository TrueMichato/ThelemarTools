import fs from "node:fs";
import {PostgresHubStore} from "../../../server/src/postgres-hub-store.js";
import {SEMANTIC_MODIFIER_OPERATION_KINDS, SEMANTIC_MODIFIER_TYPES} from "../../../js/hub/hub-semantic-operations.js";
import {EFFECT_GROUP_KINDS} from "../../../js/hub/hub-effect-groups.js";

const migrationUrl = new URL("../../../server/migrations/0001_hub_core.sql", import.meta.url);
const sql = fs.readFileSync(migrationUrl, "utf8");
const lifecycleSql = fs.readFileSync(new URL("../../../server/migrations/0002_lifecycle_administration.sql", import.meta.url), "utf8");
const operationsSql = fs.readFileSync(new URL("../../../server/migrations/0003_operational_runs.sql", import.meta.url), "utf8");
const semanticOperationsSql = fs.readFileSync(new URL("../../../server/migrations/0005_semantic_character_operations.sql", import.meta.url), "utf8");
const identitySql = fs.readFileSync(new URL("../../../server/migrations/0006_multi_provider_identity.sql", import.meta.url), "utf8");
const peerSourceCostsSql = fs.readFileSync(new URL("../../../server/migrations/0007_peer_source_costs.sql", import.meta.url), "utf8");
const inviteAdmissionSql = fs.readFileSync(new URL("../../../server/migrations/0008_invite_gated_first_access.sql", import.meta.url), "utf8");
const accountEntitlementsSql = fs.readFileSync(new URL("../../../server/migrations/0009_account_entitlements.sql", import.meta.url), "utf8");
const sourceCostBindingIdentitySql = fs.readFileSync(new URL("../../../server/migrations/0010_source_cost_binding_identity.sql", import.meta.url), "utf8");
const multiTargetOperationsSql = fs.readFileSync(new URL("../../../server/migrations/0011_multi_target_semantic_operations.sql", import.meta.url), "utf8");
const multiTargetParticipantRecoverySql = fs.readFileSync(new URL("../../../server/migrations/0012_multi_target_participant_recovery.sql", import.meta.url), "utf8");
const multiTargetSourceOwnedLifecycleSql = fs.readFileSync(new URL("../../../server/migrations/0013_multi_target_source_owned_lifecycle.sql", import.meta.url), "utf8");
const semanticEventReferenceIndexesSql = fs.readFileSync(new URL("../../../server/migrations/0014_semantic_event_reference_indexes.sql", import.meta.url), "utf8");
const namedModifierOperationsSql = fs.readFileSync(new URL("../../../server/migrations/0016_named_modifier_semantic_operations.sql", import.meta.url), "utf8");
const postgresStore = fs.readFileSync(new URL("../../../server/src/postgres-hub-store.js", import.meta.url), "utf8");
const migrationPolicy = JSON.parse(fs.readFileSync(new URL("../../../deploy/hub/migration-policy.json", import.meta.url), "utf8"));
const migrationVersions = fs.readdirSync(new URL("../../../server/migrations/", import.meta.url))
	.map(filename => /^(\d{4})_.*\.sql$/.exec(filename)?.[1])
	.filter(Boolean)
	.sort();

describe("campaign hub first migration contract", () => {
	it.each([
		"accounts",
		"external_identities",
		"sessions",
		"campaigns",
		"memberships",
		"invites",
		"characters",
		"character_leases",
		"dm_workspaces",
		"dm_workspace_leases",
		"brew_bundle_versions",
		"rules_versions",
		"party_inventories",
		"inventory_entries",
		"pending_actions",
		"transfers",
		"domain_events",
		"audit_entries",
		"command_receipts",
		"outbox_entries",
	])("creates the %s table", table => {
		expect(sql).toMatch(new RegExp(`CREATE TABLE hub\\.${table}\\b`));
	});

	it("places tenant identifiers on campaign-owned data", () => {
		for (const table of [
			"memberships",
			"invites",
			"characters",
			"dm_workspaces",
			"brew_bundle_versions",
			"rules_versions",
			"party_inventories",
			"inventory_entries",
			"pending_actions",
			"transfers",
			"domain_events",
		]) {
			const tableSql = sql.match(new RegExp(`CREATE TABLE hub\\.${table} \\(([\\s\\S]*?)\\n\\);`))?.[1];
			expect(tableSql).toContain("campaign_id uuid");
		}
	});

	it("includes revision and fencing invariants before cloud writes ship", () => {
		expect(sql).toMatch(/characters[\s\S]*revision bigint NOT NULL DEFAULT 1/);
		expect(sql).toMatch(/characters[\s\S]*lease_epoch bigint NOT NULL DEFAULT 0/);
		expect(sql).toMatch(/character_leases[\s\S]*epoch bigint NOT NULL/);
		expect(sql).toMatch(/dm_workspaces[\s\S]*revision bigint NOT NULL DEFAULT 1/);
		expect(sql).toMatch(/dm_workspace_leases[\s\S]*epoch bigint NOT NULL/);
	});

	it("makes event ordering, command idempotency, and outbox delivery durable", () => {
		expect(sql).toContain("UNIQUE (campaign_id, sequence)");
		expect(sql).toContain("PRIMARY KEY (actor_account_id, idempotency_key)");
		expect(sql).toContain("command_receipts_expires_idx");
		expect(sql).toContain("expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours')");
		expect(sql).toContain("FOREIGN KEY (campaign_id, event_id)");
	});

	it("requires exactly one inventory container", () => {
		expect(sql).toContain("(character_id IS NOT NULL)::integer + (party_inventory_id IS NOT NULL)::integer = 1");
	});

	it("enforces character tenant consistency at child-row write time without blocking later moves", () => {
		expect(sql).toContain("CREATE FUNCTION hub.enforce_character_campaign_match");
		expect(sql).toContain("inventory_entries_character_campaign_check");
		expect(sql).toContain("pending_actions_character_campaign_check");
		expect(sql).toContain("transfers_character_campaign_check");
	});

	it.each([
		["invite creator", "FOREIGN KEY (campaign_id, created_by_membership_id)"],
		["active campaign brew", "FOREIGN KEY (id, active_brew_bundle_version_id)"],
		["active campaign rules", "FOREIGN KEY (id, active_rules_version_id)"],
		["DM workspace owner", "FOREIGN KEY (campaign_id, owner_membership_id)"],
		["party inventory", "FOREIGN KEY (campaign_id, party_inventory_id)"],
		["inventory brew reference", "FOREIGN KEY (campaign_id, bundle_version_id)"],
		["transfer source party inventory", "FOREIGN KEY (campaign_id, source_party_inventory_id)"],
		["transfer target party inventory", "FOREIGN KEY (campaign_id, target_party_inventory_id)"],
		["outbox event", "FOREIGN KEY (campaign_id, event_id)"],
	])("enforces tenant consistency for %s", (label, constraint) => {
		expect(sql).toContain(constraint);
	});

	it("serializes first-time identity creation and idempotent commands", () => {
		expect(postgresStore.match(/pg_advisory_xact_lock/g)?.length).toBeGreaterThanOrEqual(2);
		expect(postgresStore).toContain("[identity.provider, identity.subject]");
		expect(postgresStore).toContain("[accountId, normalized.key]");
	});

	it("stores compact expiring receipts for character-returning commands", async () => {
		const queries = [];
		const store = new PostgresHubStore({
			pool: {
				query: async () => ({rows: [], rowCount: 0}),
				connect: async () => null,
				on: () => {},
			},
		});

		await store._pSaveReceipt({
			client: {query: async (...args) => { queries.push(args); }},
			accountId: "account",
			idempotencyKey: {key: "key", requestHash: "hash"},
			commandType: "character.patch",
			response: {character: {id: "character", revision: 2, data: {notes: "large"}}},
		});
		const stored = JSON.parse(queries[0][1][4]);
		expect(stored.character).toEqual({__hubReceiptRef: "character", id: "character"});
	});

	it("adds lifecycle deletion state and safe creator/actor foreign-key behavior in migration 0002", () => {
		expect(lifecycleSql).toContain("'deletion_requested'");
		expect(lifecycleSql).toContain("accounts_deletion_due_idx");
		expect(lifecycleSql).toContain("archived_at timestamptz");
		expect(lifecycleSql).toContain("ON DELETE SET NULL (created_by_membership_id)");
		expect(lifecycleSql).toContain("pending_actions_actor_account_fk");
		expect(lifecycleSql).toContain("transfers_actor_account_fk");
		expect(lifecycleSql).toContain("domain_events_actor_account_fk");
		expect(lifecycleSql).toContain("invites_creator_membership_fk");
	});

	it("adds bounded operational run evidence in migration 0003", () => {
		expect(operationsSql).toContain("CREATE TABLE hub.operational_runs");
		expect(operationsSql).toContain("job_type IN ('maintenance', 'backup', 'restore_drill')");
		expect(operationsSql).toContain("operational_runs_job_started_idx");
	});

	it("persists semantic operations, commands, target references, and watermarks in migration 0005", () => {
		expect(semanticOperationsSql).toContain("CREATE TABLE hub.semantic_operations");
		expect(semanticOperationsSql).toContain("CREATE TABLE hub.semantic_operation_commands");
		expect(semanticOperationsSql).toContain("target_ref uuid");
		expect(semanticOperationsSql).toContain("operation_watermark bigint NOT NULL DEFAULT 0");
		expect(semanticOperationsSql).toContain("ON hub.semantic_operations (target_character_id, resulting_character_revision)");
		expect(semanticOperationsSql).toContain("command_id uuid PRIMARY KEY");
		expect(semanticOperationsSql).toContain("interval '24 hours'");
		expect(semanticOperationsSql).toContain("status = 'cancelled'");
	});

	it("adds provider-neutral identities and one-time OAuth transactions in migration 0006", () => {
		for (const required of [
			"provider_handle text",
			"provider_display_name text",
			"last_authenticated_at timestamptz",
			"UNIQUE (account_id, id)",
			"authenticated_via_identity_id uuid",
			"recent_reauthenticated_at timestamptz",
			"CREATE TABLE hub.oauth_transactions",
			"operation IN ('sign_in', 'reauthenticate', 'link')",
			"oauth_transactions_session_account_fk",
			"oauth_transactions_consumption_check",
			"oauth_transactions_expiry_idx",
			"DEFERRABLE INITIALLY DEFERRED",
		]) expect(identitySql).toContain(required);
		expect(identitySql).not.toMatch(/access_token|refresh_token|id_token/i);
		expect(identitySql).not.toMatch(/UPDATE hub\.external_identities\s+SET provider_subject/i);
	});

	it("adds constrained, retention-safe peer source-cost authority in migration 0007", () => {
		for (const required of [
			"'failed'",
			"target_owner_account_id_at_proposal uuid",
			"source_cost_version integer",
			"source_cost jsonb",
			"rules_version_id uuid",
			"rules_pin jsonb",
			"template_registry_version text",
			"effect_resolution_seed bytea",
			"octet_length(effect_resolution_seed) = 32",
			"source_revision_observed bigint",
			"target_revision_observed bigint",
			"resulting_source_character_revision bigint",
			"source_cost_event_id uuid",
			"source_cost_invalidated boolean",
			"private_failure_code text",
			"ON DELETE RESTRICT",
			"semantic_operations_source_result_check",
			"semantic_operations_live_template_idx",
			"peer_source_cost_binding_value",
			"mark_peer_source_cost_invalidated",
			"characters_peer_source_cost_invalidation",
		]) expect(peerSourceCostsSql).toContain(required);
		expect(peerSourceCostsSql).not.toMatch(/CREATE INDEX[\s\S]*source_cost\s*\)/);
	});

	it("adds one-time invite contexts bound to one OAuth transaction in migration 0008", () => {
		for (const required of [
			"CREATE TABLE hub.invite_contexts",
			"invite_id uuid NOT NULL REFERENCES hub.invites(id) ON DELETE CASCADE",
			"retry_token_hash bytea NOT NULL UNIQUE",
			"invite_contexts_expiry_check",
			"interval '5 minutes'",
			"invite_contexts_consumption_check",
			"completed_account_id uuid",
			"completed_session_id uuid",
			"completed_membership_id uuid",
			"ADD COLUMN invite_context_id uuid UNIQUE",
			"REFERENCES hub.invite_contexts(id) ON DELETE CASCADE",
			"oauth_transactions_invite_context_idx",
		]) expect(inviteAdmissionSql).toContain(required);
		expect(inviteAdmissionSql).not.toMatch(/raw_token|provider_subject|email/i);
	});

	it("adds provider-neutral account entitlements and deferred last-operator protection in migration 0009", () => {
		for (const required of [
			"CREATE TABLE hub.account_entitlements",
			"'campaign:create'",
			"'platform:operate'",
			"ON DELETE CASCADE",
			"ON DELETE SET NULL",
			"account_entitlements_active_key",
			"campaign_owner_backfill",
			"DEFERRABLE INITIALLY DEFERRED",
			"pg_try_advisory_xact_lock",
			"NEW.status IS NOT DISTINCT FROM OLD.status",
			"current_setting('hub.enforce_operator_guard', true)",
			"WHERE id = OLD.account_id",
		]) expect(accountEntitlementsSql).toContain(required);
	});

	it("aligns PostgreSQL source-cost binding identity with the shared version-1 resolver in migration 0010", () => {
		for (const required of [
			"CREATE OR REPLACE FUNCTION hub.normalize_peer_source_cost_resource_id",
			"btrim(",
			"\\0009\\000B\\000C\\0020\\00A0\\1680",
			"\\2000\\2001\\2002\\2003\\2004\\2005\\2006\\2007\\2008\\2009\\200A",
			"\\202F\\205F\\3000\\FEFF\\000A\\000D\\2028\\2029",
			"THEN lower(value)",
			"ELSE value",
			"CREATE OR REPLACE FUNCTION hub.peer_source_cost_binding_value",
			"'matches'",
			"'resources'",
			"'features'",
			"'innateSpells'",
			"WITH ORDINALITY",
			"jsonb_agg",
			"WHEN resource_entry.value->>'featureId' IS NOT NULL",
			"WHEN resource_entry.value->>'linkedInnateSpellId' IS NOT NULL",
		]) expect(sourceCostBindingIdentitySql).toContain(required);
		expect(sourceCostBindingIdentitySql).not.toContain("LIMIT 1");
	});

	it("adds normalized schema-before-use multi-target authority in migration 0011", () => {
		for (const required of [
			"ADD COLUMN target_set_version integer",
			"ADD COLUMN candidate_count smallint",
			"ADD COLUMN collection_closes_at timestamptz",
			"CREATE TABLE hub.semantic_operation_targets",
			"PRIMARY KEY (operation_id, target_character_id)",
			"invitation_id uuid NOT NULL UNIQUE",
			"UNIQUE (operation_id, ordinal)",
			"UNIQUE (operation_id, target_ref)",
			"target_owner_account_id_at_proposal uuid NOT NULL",
			"response_command_id uuid",
			"selection_index smallint",
			"leg_id uuid",
			"changed boolean",
			"ON DELETE RESTRICT",
			"CREATE TABLE hub.semantic_operation_finalizations",
			"selected_invitation_ids jsonb NOT NULL",
			"CREATE TABLE hub.semantic_multi_target_usage",
			"singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton)",
			"first_operation_id uuid NOT NULL",
			"ADD COLUMN multi_target_first_used_at timestamptz",
			"ADD COLUMN multi_target_first_operation_id uuid",
			"operation.status IN ('collecting_responses', 'awaiting_source_selection')",
			"CREATE FUNCTION hub.guard_multi_target_identity_immutable()",
			"CREATE TRIGGER semantic_operation_targets_identity_immutable",
			"multi-target invitation identity is immutable",
			"CREATE FUNCTION hub.guard_multi_target_parent_identity_immutable()",
			"CREATE TRIGGER semantic_operations_multi_target_identity_immutable",
			"BEFORE UPDATE OR DELETE ON hub.semantic_operations",
			"multi-target proposal identity is immutable",
			"live multi-target parent is immutable",
			"CREATE FUNCTION hub.guard_multi_target_candidate_membership()",
			"CREATE TRIGGER semantic_operation_targets_membership_immutable",
			"BEFORE INSERT OR DELETE ON hub.semantic_operation_targets",
			"live multi-target candidate membership is immutable",
			"multi-target candidate set is already complete",
			"has invalid source-owned consent",
			"has non-contiguous selection indexes",
			"'create_multi_target_proposal'",
			"'respond_multi_target'",
			"'finalize_multi_target'",
			"'cancel_multi_target'",
			"semantic_operations_multi_collection_idx",
			"semantic_operations_multi_finalization_idx",
			"semantic_operations_multi_source_live_idx",
			"semantic_operation_targets_inbox_idx",
			"semantic_operation_targets_lifecycle_idx",
			"semantic_operations_multi_terminal_cleanup_idx",
			"validate_multi_target_semantic_operation",
			"DEFERRABLE INITIALLY DEFERRED",
		]) expect(multiTargetOperationsSql).toContain(required);
		expect(multiTargetOperationsSql).toContain("FOREIGN KEY (target_character_id)");
		expect(multiTargetOperationsSql).toContain("REFERENCES hub.characters(id)");
		expect(multiTargetOperationsSql).not.toContain("FOREIGN KEY (campaign_id, target_character_id)");
		expect(multiTargetOperationsSql).not.toMatch(
			/CREATE (?:UNIQUE )?INDEX[^;]*\b(?:source_cost|choice|target_operation|target_display_snapshot)\b[^;]*;/,
		);
		expect(multiTargetOperationsSql).not.toMatch(/REFERENCES hub\.semantic_operations\(id\)[\s\S]*semantic_multi_target_usage/);
	});

	it("adds bounded target-owner participant recovery in migration 0012 without changing authority", () => {
		expect(multiTargetParticipantRecoverySql).toContain("semantic_operation_targets_owner_recovery_idx");
		expect(multiTargetParticipantRecoverySql).toContain("target_owner_account_id_at_proposal");
		expect(multiTargetParticipantRecoverySql).toContain("updated_at DESC");
		expect(multiTargetParticipantRecoverySql).toContain("WHERE response_state <> 'pending'");
		expect(multiTargetParticipantRecoverySql).not.toMatch(/\b(?:INSERT|UPDATE|DELETE|ALTER TABLE|CREATE TABLE)\b/);
	});

	it("repairs source-owned lifecycle validation in migration 0013 without changing schema shape", () => {
		expect(multiTargetSourceOwnedLifecycleSql).toContain("CREATE OR REPLACE FUNCTION hub.validate_multi_target_semantic_operation");
		expect(multiTargetSourceOwnedLifecycleSql).toContain("response_state NOT IN ('approved_by_source', 'rejected', 'expired', 'revoked', 'declined')");
		expect(multiTargetSourceOwnedLifecycleSql).toContain("target_owner_account_id_at_proposal <> v_parent.origin_actor_account_id");
		expect(multiTargetSourceOwnedLifecycleSql).toContain("response_state = 'approved_by_source'");
		expect(multiTargetSourceOwnedLifecycleSql).not.toMatch(/\b(?:CREATE TABLE|ALTER TABLE|CREATE INDEX|INSERT INTO|UPDATE hub\.)\b/);
	});

	it("adds only nullable-event lookup indexes in migration 0014 without weakening foreign keys", () => {
		for (const [table, columns] of [
			["semantic_operations", ["created_event_id", "applied_event_id", "terminal_event_id", "source_cost_event_id", "ready_event_id", "finalized_event_id"]],
			["semantic_operation_targets", ["invitation_event_id", "response_event_id", "lifecycle_event_id", "leg_event_id"]],
			["semantic_operation_finalizations", ["source_event_id", "terminal_event_id"]],
		]) {
			for (const column of columns) {
				expect(semanticEventReferenceIndexesSql).toContain(`ON hub.${table} (campaign_id, ${column})`);
				expect(semanticEventReferenceIndexesSql).toContain(`WHERE ${column} IS NOT NULL;`);
			}
		}
		expect(semanticEventReferenceIndexesSql.match(/CREATE INDEX /g)).toHaveLength(12);
		expect(semanticEventReferenceIndexesSql).not.toMatch(/\b(?:ALTER|DROP|UPDATE|DELETE|INSERT|GRANT|REVOKE|BEGIN|COMMIT|ROLLBACK)\b/);
	});

	it("admits only the closed direct named-modifier v2 grammar while preserving v1", () => {
		expect(namedModifierOperationsSql).toContain("DROP CONSTRAINT semantic_operations_version_check");
		expect(namedModifierOperationsSql).toContain("version = 1");
		expect(namedModifierOperationsSql).toContain("version = 2");
		expect(namedModifierOperationsSql).toContain("status = 'applied'");
		expect(namedModifierOperationsSql).toContain("source_character_id IS NULL");
		expect(namedModifierOperationsSql).toContain("target_set_version IS NULL");
		expect(namedModifierOperationsSql).toContain("source_cost_version IS NULL");
		const getKindList = pattern => [...namedModifierOperationsSql.match(pattern)?.[1].matchAll(/'([^']+)'/g) || []]
			.map(([, kind]) => kind);
		// Both the v1 exclusion and the v2 admission list name exactly the shared closed v2 kind list.
		expect(getKindList(/kind NOT IN \(([^)]*)\)/)).toEqual([...SEMANTIC_MODIFIER_OPERATION_KINDS]);
		expect(getKindList(/AND kind IN \(([^)]*)\)/)).toEqual([...SEMANTIC_MODIFIER_OPERATION_KINDS]);
		expect(namedModifierOperationsSql).toContain("NOT VALID");
		for (const operationKind of SEMANTIC_MODIFIER_OPERATION_KINDS) {
			expect(namedModifierOperationsSql).toContain(`WHEN '${operationKind}' THEN`);
		}
		const sqlGroupKinds = [...namedModifierOperationsSql.matchAll(/arguments->'group'->>'kind' IN \(([^)]*)\)/g)]
			.map(([, list]) => [...list.matchAll(/'([^']+)'/g)].map(([, kind]) => kind));
		expect(sqlGroupKinds).toEqual([[...EFFECT_GROUP_KINDS], [...EFFECT_GROUP_KINDS]]);
		const sqlTypeList = namedModifierOperationsSql.match(/arguments->'modifier'->>'type' IN \(([\s\S]*?)\)/)?.[1];
		expect(sqlTypeList).toBeDefined();
		const sqlTypes = [...sqlTypeList.matchAll(/'([^']+)'/g)].map(([, type]) => type).sort();
		expect(sqlTypes).toEqual([...SEMANTIC_MODIFIER_TYPES].sort());
		expect(namedModifierOperationsSql).not.toMatch(/\b(?:UPDATE|DELETE|INSERT INTO|GRANT|REVOKE)\b/);
	});

	it("freezes the r18 counter pack as exact v2 argument shapes in 0016", () => {
		const counterKinds = [
			"hp.temp_set",
			"inspiration.set",
			"exhaustion.adjust",
			"resource.spend",
			"resource.restore",
			"pact_slot.spend",
			"pact_slot.restore",
			"hit_dice.spend",
			"hit_dice.restore",
			"death_save.set",
		];
		expect(SEMANTIC_MODIFIER_OPERATION_KINDS.slice(-counterKinds.length)).toEqual(counterKinds);
		const getBranch = kind => {
			const start = namedModifierOperationsSql.indexOf(`WHEN '${kind}' THEN`);
			expect(start).toBeGreaterThan(-1);
			const next = namedModifierOperationsSql.slice(start + 1).search(/WHEN '[a-z_]+\.[a-z_]+' THEN|ELSE false/);
			return namedModifierOperationsSql.slice(start, start + 1 + next);
		};
		for (const kind of counterKinds) {
			const branch = getBranch(kind);
			expect(branch).toContain("jsonb_typeof(arguments) = 'object'");
			expect(branch).toMatch(/AND arguments - ARRAY\[[^\]]+\]::text\[\] = '\{\}'::jsonb/);
		}
		expect(getBranch("hit_dice.spend")).toContain("'d6', 'd8', 'd10', 'd12'");
		expect(getBranch("resource.spend")).toContain("'feature_use', 'item_charge'");
		expect(getBranch("inspiration.set")).toContain("jsonb_typeof(arguments->'value') = 'boolean'");
		expect(namedModifierOperationsSql).toContain("ADD CONSTRAINT semantic_operations_version_contract_check");
	});

	it("classifies every immutable migration for release rollback compatibility", () => {
		expect(Object.keys(migrationPolicy.migrations).sort()).toEqual(migrationVersions);
		expect(migrationPolicy.migrations["0007"]).toMatchObject({
			phase: "expand",
			previousAppCompatible: true,
		});
		expect(migrationPolicy.migrations["0008"]).toMatchObject({
			phase: "expand",
			previousAppCompatible: true,
		});
		expect(migrationPolicy.migrations["0010"]).toMatchObject({
			phase: "expand",
			previousAppCompatible: true,
		});
		expect(migrationPolicy.migrations["0011"]).toMatchObject({
			phase: "expand",
			previousAppCompatible: true,
		});
		expect(migrationPolicy.migrations["0011"].notes).toMatch(/schema-before-use only/i);
		expect(migrationPolicy.migrations["0012"]).toMatchObject({
			phase: "expand",
			previousAppCompatible: true,
		});
		expect(migrationPolicy.migrations["0013"]).toMatchObject({
			phase: "expand",
			previousAppCompatible: true,
		});
		expect(migrationPolicy.migrations["0014"]).toMatchObject({
			phase: "expand",
			previousAppCompatible: true,
		});
		expect(migrationPolicy.migrations["0014"].notes).toMatch(/block writes/i);
		expect(migrationPolicy.migrations["0015"]).toMatchObject({
			phase: "expand",
			previousAppCompatible: false,
		});
		expect(migrationPolicy.migrations["0016"]).toMatchObject({
			phase: "expand",
			previousAppCompatible: false,
		});
		expect(migrationPolicy.migrations["0016"].notes).toMatch(/predecessor code/i);
		expect(migrationPolicy.migrations["0016"].notes).toContain(
			"DM-direct hp.temp_grant v2 rows (integer amount 1-200) and the r18 DM-direct counter pack v2 rows (hp.temp_set amount 0-200, inspiration.set boolean, exhaustion.adjust non-zero delta -10..10, resource.spend/restore with an exact feature_use/item_charge binding and amount 1-100, pact_slot.spend/restore amount 1-4, hit_dice.spend/restore with die d6/d8/d10/d12 and amount 1-20, death_save.set successes/failures 0-3); v1 peer/source-cost/multi-target shapes remain valid and unchanged.",
		);
		expect(migrationPolicy.migrations["0011"].notes).toMatch(/usage marker/i);
	});
});
