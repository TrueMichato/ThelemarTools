# Campaign Hub migration guide

> **Status:** Deployed/applied schema is migrations 0001-0016 since the r18 release (2026-12-04); 0015 and 0016 are not previous-app compatible, so no protocol-6 application may run against them
> **Last verified:** 2026-11-27 (source records only; no database application)
> **Owner:** Campaign Hub maintainers

## Invariants

- `0001_hub_core.sql` is immutable after checkpoint commit `83047210`.
- Every later schema change uses the next numbered SQL file.
- Migration files after 0001 do not contain `BEGIN`, `COMMIT`, or `ROLLBACK`; the runner owns transactions.
- Applied filename/checksum changes fail closed.
- Only the migration owner runs schema migrations and default-privilege grants.
- The BFF runtime role cannot create/alter schema.
- Rollback means compatible application rollback plus PITR/restore, not a destructive down migration.

## Commands

```bash
# Show applied and pending migrations without changing the database
DATABASE_URL=... HUB_DATABASE_SSL=true npm run hub:migrate:status

# Show whether pending versions will be applied or 0001 will be baselined
DATABASE_URL=... HUB_DATABASE_SSL=true npm run hub:migrate:plan

# Acquire the migration advisory lock and apply pending work
DATABASE_URL=... HUB_DATABASE_SSL=true npm run hub:migrate
```

The runner reads `server/migrations/*.sql`, ordered by four-digit version.

## Ledger

`hub.schema_migrations` records:

- `version`;
- immutable `filename`;
- SHA-256 `checksum`;
- applying app/package version;
- database application timestamp.

The runner holds a session-level PostgreSQL advisory lock while planning/applying so concurrent deploys cannot
race.

## Fresh database

1. Plan reports `0001` as `apply`.
2. The self-transactional 0001 file creates the schema.
3. The runner creates the ledger and records 0001.
4. Later migrations run one transaction each and record their ledger row in that transaction.
5. Rerun reports no pending work.

The runner reports 0001 in `appliedNow` for a fresh database.

## Existing pre-ledger database

For a database created by the Phase 0-5 script:

1. Plan detects `hub.accounts` and no ledger.
2. It verifies the complete baseline table set, critical columns, and tenant triggers.
3. Plan reports 0001 as `baseline`, never replay.
4. Apply creates the ledger and records the current frozen 0001 checksum.
5. Later migrations apply normally.

If the fingerprint is incomplete, baselining fails. Do not force-insert a ledger row.

## Authoring migration 0002+

1. Choose the next four-digit version and descriptive lowercase filename.
2. Do not edit older files.
3. Make statements safe inside one PostgreSQL transaction.
4. Add constraints/indexes only after proving existing rows satisfy them.
5. For large/rewrite operations, document lock/runtime impact and use a phased migration if needed.
6. Update:
   - `HUB_REQUIRED_MIGRATION_VERSION`;
   - domain/data-lifecycle/API references;
   - migration tests for fresh and upgrade paths;
   - backup/restore and rollback runbooks;
   - traceability/risk/status.
7. Test against:
   - fresh database;
   - current checkpoint database;
   - already-upgraded database;
   - intentional failure;
   - checksum mismatch;
   - concurrent runners;
   - restored database.

Current migrations:

- 0001 canonical Hub schema;
- 0002 lifecycle administration and deletion-safe foreign keys;
- 0003 operational maintenance/backup/restore evidence.
- 0004 additive character projection policy/revision columns; existing rows adopt the `table` preset.
- 0005 semantic operations/commands, stable lifecycle-event linkage, random character target references,
  owner/DM operation watermarks, bounded proposal expiry, and terminalization of legacy arbitrary proposals.
- 0006 provider-neutral identity metadata, session identity provenance, deferred last-identity protection, and
  durable one-time OAuth transaction bindings/cleanup.
- 0007 atomic peer source-cost bindings, deterministic derivation pins, source-result/event linkage, terminal
  `failed` state, and source/target revision observations for protocol-4 operation legs.
- 0008 short-lived invite admission contexts, hash-only browser/retry correlation, their one-to-one OAuth
  transaction binding, and bounded terminal account/session/membership outcome evidence.
- 0009 provider-neutral account entitlements, one-time current-owner creator backfill, nullable actor
  provenance, active-row indexes, and deferred last-operator protection.
- 0010 source-cost ABA identity normalization aligned with the shared resolver: trim all ids, lowercase UUIDs
  only, preserve non-UUID case, and retain every matching resource plus feature/innate mirror in the binding
  snapshot so duplicate cardinality cannot disappear behind `LIMIT 1`.
- 0011 additive ADR 0020 parent extensions, normalized target/finalization history, expanded command identities,
  retention-safe constraints/indexes, and the irreversible FK-independent multi-target usage marker. This
  migration does not add runtime routes, stores, protocol 6, capability advertisement, or enablement.
- 0012 additive partial target-owner recovery index over existing migration-0011 columns. It stores no new
  authority/history and changes no protocol, capability, audience, retention, or rollback-marker semantics.
- 0013 forward-only validator replacement. It permits existing lifecycle-terminal response states for a
  source-owned candidate while another eligible leg keeps the parent live, while retaining source-only
  `approved_by_source`, invalid source `pending`/peer `approved`, peer auto-approval prohibition, and every
  selection/finalization constraint.
- 0014 partial `(campaign_id, event_id)` indexes for all twelve existing semantic parent, target and
  finalization event foreign keys. PostgreSQL must verify those references for every deleted event; without
  supporting indexes, unrelated retained workflows can turn bounded event cleanup into repeated table scans.
  Existing foreign keys, rows, grants, retention rules, usage markers, protocol and capabilities are unchanged.
  The runner builds the indexes in one transaction, not concurrently. These builds take write-blocking locks
  on the three semantic tables until commit; growth-dependent build time and a release/maintenance window
  require separate operator approval before live application.
- 0015 proposed additive per-membership provider-label consent with a false default, an opaque consent-context
  UUID, and a trigger that clears consent and rotates context on every membership status transition. Its
  volatile per-row UUID default may rewrite/lock `hub.memberships`; assess populated-table duration and the
  maintenance window before application. It adds no identity ledger, campaign event, outbox, or provider-facing
  data. The source migration is not applied or operator-approved; its previous-app compatibility classification
  is **PROPOSED** and must be independently verified before any release or application. (Superseded
  2026-12-04: the r18 forward-fix release applied it as `previousAppCompatible: false`.)
- 0016 named-modifier semantic operations. It relaxes the v1-only operation-version constraint only for applied,
  direct, closed `named_modifier.add/update/remove` v2 records with supported modifier types and closed argument
  shapes. It keeps all v1 records and peer/source-cost/multi-target forms intact. The new constraint is `NOT
  VALID` to avoid scanning retained operation history: the replaced v1 check already guarantees existing rows
  satisfy `version = 1`, and PostgreSQL enforces the new check on every subsequent insert or update. Replacing
  the check still takes a lock on `hub.semantic_operations`; measure lock duration and schedule the DDL under
  operator review. It does not edit migration 0005 or apply the schema.

Migration 0007 is additive and keeps protocol-3 cost-free rows readable while new source-cost rows require a
protocol-4 application. Migration 0006 is additive and leaves existing GitHub subjects, account ids, and old
application reads intact.
Migration 0008 is additive and ignored by the previous application. Enabling invite-based creation is a separate
application/data compatibility boundary: keep it disabled until the stacked creator-entitlement layer and
rollback procedure are reviewed.
Migration 0009 is additive and previous-application-compatible: older code ignores the new table. Application
rollback leaves it in place and turns campaign-creation enforcement off; there is no database down migration.
The deferred trigger always protects entitlement-row revocation. Its account-status branch runs only when the
current application sets the transaction-local operator guard, so an exact predecessor using the additive
schema does not receive an unknown raw constraint failure. Entitlement rows removed by an account cascade are
also exempt: current code prevents last-operator deletion before the account transition, while predecessor
request/purge remains schema-compatible.
Migration 0010 is additive and previous-application-compatible. It replaces only immutable trigger helper
functions used by the existing migration-0007 source-cost invalidation trigger; it adds no tables, columns,
routes, descriptors, or capability. Exact predecessor code continues to read and write the same schema, while
the trigger conservatively invalidates proposals whose trimmed/case-sensitive identity or duplicate cardinality
changes.
Migration 0011 is an expand migration and is previous-app-compatible only in the schema-before-use state:
multi-target capability is absent/disabled, no `target_set_version=1` history exists, and
`hub.semantic_multi_target_usage` is empty. The first accepted multi-target proposal inserts the
singleton marker transactionally. After that marker exists, normal rollback to a true pre-0011 binary is
permanently forbidden even after detailed history cleanup; use the checked-in rollback preflight and target a
marker-aware bridge/r10+ application. The same transaction writes `campaigns.multi_target_first_used_at` and
`multi_target_first_operation_id`; those per-campaign protocol markers are also never cleared by ordinary
history cleanup, so protocol 3/4/5 replay cannot reopen after detailed rows age out.
Migration-level guards freeze the live parent and candidate membership: proposal identity cannot be updated,
live parents/candidates cannot be deleted, and no candidate can be inserted after `candidate_count` is complete.
Terminal 90-day cleanup and purge may still delete history in the explicit parent-first cleanup transaction.
Migration 0015's proposed previous-app compatibility is based on predecessor membership inserts using explicit
column lists and campaign/member/context data using explicit projections; its roster mapper does not select or
serialize either added column. Its status-transition trigger resets consent and rotates the opaque context
when a predecessor changes membership lifecycle status. These are source-level compatibility claims only, not
permission to apply the migration; exact-predecessor compatibility and runtime privilege/rollback review remain
release gates.
Migration 0005 is additive apart from terminalizing legacy `structured_effect` rows still in `proposed`.
Protocol v3 never resolves those legacy bodies. Migration 0012 adds only a partial target-owner recovery index
over existing migration-0011 columns; it changes no runtime authority, protocol, capability, retention, or
rollback marker semantics. Migration 0013 replaces only the validator function; it adds no schema/data shape.
Migration 0014 is an additive, previous-application-compatible index-only expansion. Predecessor applications
retain the same read/write shapes and can leave the indexes in place on application rollback. It does not
override migration 0011's schema-before-use restriction or permit pre-0011 rollback after first use.
Migration 0016 is conservatively marked `previousAppCompatible: false`. Exact predecessor binaries and
persisted v2 history have not been qualified, and current runtime-role compatibility and operator review remain
separate release gates. A predecessor can write v1 rows under the new check, but that fact alone does not prove
it can read or reconcile v2 operation history. Rollback after v2 use requires an exact v2-aware bridge or proof
that no v2 history remains.
The disposable PostgreSQL stack applies every checked-in migration (0001-0016 in the current source), grants the
runtime role, boots the production image against the source's required version (0016), and runs semantic role/replay/
source-cost atomicity/concurrency/expiry/lifecycle persistence checks.

A2's immutable migration 0010 (`0010_source_cost_binding_identity.sql`) precedes ADR 0020's additive
`0011_multi_target_semantic_operations.sql`; A3's bounded participant recovery adds
`0012_multi_target_participant_recovery.sql`, followed by validator repair
`0013_multi_target_source_owned_lifecycle.sql`. The event-reference lookup repair follows as
`0014_semantic_event_reference_indexes.sql`. Migrations 0015 and 0016 followed; the r18 release applied both to
production on 2026-12-04.
The policy phase is `expand` and `previousAppCompatible: true` describes only schema-before-use: a true pre-0011
binary is operationally compatible only while the singleton `hub.semantic_multi_target_usage` marker is absent
and normalized history counts remain zero. The first
accepted proposal inserts that marker transactionally; it has no FK to cleanable history and normal retention
never deletes it. Once present, normal rollback must target an A3-aware bridge binary which understands
`target_set_version`, normalized target history, expiry, retention, purge cleanup, and the marker. A true
pre-0011 rollback is blocked whenever the marker exists, regardless of current parent/child counts; destructive
history/event/outbox/recovery export and purge, with marker deletion last, requires separate review and is not
normal rollback. Runtime receives only SELECT/INSERT on the marker, backup receives SELECT, and restore/preflight
tests must preserve it.

## Readiness

`PostgresHubStore.pCheckHealth()` requires:

- `hub.accounts`;
- `hub.schema_migrations`;
- the version exported by `server/src/migration-version.js`.

An application newer than the database remains unready rather than serving partial behavior.

## Database roles

Create provider roles/passwords outside the repository, then run grants as the migration/schema owner:

```bash
DATABASE_URL=... \
HUB_RUNTIME_DB_ROLE=hub_runtime \
HUB_BACKUP_DB_ROLE=hub_backup \
npm run hub:grant-roles
```

Runtime role receives:

- schema usage;
- table select/insert/update/delete, except that `hub.semantic_multi_target_usage` is limited to
  `SELECT, INSERT` and cannot be updated or deleted;
- sequence usage/select;
- matching default privileges;
- explicit no schema create.

Backup role receives:

- schema usage;
- table/sequence select, including `hub.semantic_multi_target_usage`;
- matching default privileges;
- explicit no schema create.

The grant script validates role identifiers. It does not rotate existing passwords. When a validated
configured role is missing and its password environment variable is supplied, it creates the login role
transactionally before grants; this supports role additions on already-initialized databases. Run it as the
same role that will create future migration objects so default privileges apply correctly.

## Failure response

- Capture app/image, operation, migration plan, database target name, and exact error without credentials.
- Do not edit the ledger or migration file.
- A later migration failure rolls back that migration transaction.
- A crash after 0001 but before ledger creation is recovered through verified baseline detection.
- If schema/data crossed an irreversible boundary, stop the BFF and use the migration/restore runbook once
  Phase 6E completes it.
