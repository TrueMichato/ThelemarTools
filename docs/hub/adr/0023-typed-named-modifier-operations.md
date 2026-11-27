# ADR 0023: typed direct named-modifier operations

Status: Accepted bounded product and storage contract; schema authored, not applied; predecessor compatibility and operator review pending
- **Date:** 2026-10-15
- **Owner:** Campaign Hub maintainers

## Context

The Character Sheet already stores manually authored modifiers in `namedModifiers` and applies them through its
existing calculation consumers. DM/co-DM updates need to change that canonical character document without
using an owner document patch, inventing a parallel effect ledger, or interpreting rules prose. ADR 0012's
version-1 semantic catalog is accepted and immutable; extending its six-kind grammar in place would silently
change a frozen contract.

## Decision

- Add a separate operation version, version 2, for exactly `named_modifier.add`, `named_modifier.update`, and
  `named_modifier.remove`. Version 1 retains its six existing operations and all existing peer and
  multi-target history. Unknown version-2 kinds and these three kinds at any other version fail closed.
- These operations are direct DM/co-DM actions only. They require an active campaign, current DM/co-DM role,
  current active target, normal session/origin/CSRF/protocol/schema checks, and the existing actor/body/key-bound
  durable command path. They do not create peer proposals, source costs, multi-target candidates, or owner
  document-edit leases.
- The only mutable state is a manual entry in the target's existing `namedModifiers` array. Add uses the
  server-issued operation id as the stable modifier id. Update and remove address that id and reject
  feature- and item-sourced entries; they never remove or rewrite underlying feature/item grants. Removing an
  already-absent modifier is idempotent. Updates are closed partial field changes, with null/empty values used
  only to clear the optional fields supported by the current Sheet contract.
- Modifier types and fields are an explicit allowlist in the shared normalizer and BFF schema. The allowlist is
  based on live Sheet consumers, not every label in the legacy editor: it excludes `attack:weapon`,
  `attack:spell`, damage subtypes, `deathSave`, and `hp:max`; HP uses `hp`. `attack:melee` and `attack:ranged`
  are numeric-only, conditional/roll fields require a target read by the per-roll aggregation, ability-modifier
  scaling is skill-only, damage modifiers are flat-only, and per-level HP cannot also use proficiency scaling.
  Non-walk speed bonuses require that movement type to already exist; these actions do not grant a new speed.
  Update checks evaluate the merged modifier, because the wire update is a partial patch. The PostgreSQL
  constraint independently limits v2 to the same operation kinds, direct-only provenance, canonical type
  allowlist, and closed argument/field shapes; context-dependent merged-field checks remain in the shared
  application normalizer. Existing operation
  `version=1` rows remain valid without rewriting their kind, arguments, or lifecycle shape.
- Application uses the existing pure semantic operation transformer, then the normal canonical character
  write, audit, event, outbox, watermark, and exact-command receipt transaction. The owner Sheet consumes the
  applied event through ADR 0012's operation-aware reconciliation for accepted, latest-submitted, live, and
  durable tracks; it does not acquire or bypass the owner's edit lease.
- The operation describes only manual modifier state. It does not evaluate arbitrary prose, introduce timers,
  bypass conditional per-roll opt-in, alter stacking/deduplication, adjudicate exhaustion/disease/defense
  suppression, or add ability-score damage, item/currency/award, or spell-casting/source-cost semantics.
- The client exposes the controls only when the server advertises the named-modifier capability. A client
  without the capability or current protocol fails with an actionable update-required response and retains
  unrelated local work.

## Protocol and read compatibility

The capability is `character.named_modifier_actions.v2`; v2 submissions require Hub protocol 7. Protocol 6
remains accepted for existing protocol-6 operations and unrelated lanes. This is a scoped evolution for the new
operation family, not a global forced upgrade.

The protocol-7 fence covers affected full-document and import reads, HTTP event history/replay, live WebSocket
delivery, and owner lease acquisition, document writes, and exact receipt retries. Changed canonical documents carry a protocol marker; accepted no-op
operations are also recognized from persisted operation history. An authorized protocol-6 request receives
`426 PROTOCOL_UPDATE_REQUIRED`, and an authorized protocol-6 socket receives a `protocol_update_required`
control message before close. Current role, ownership, campaign, and event-audience checks happen before the
compatibility result, so private event existence is not an unauthorized oracle. A stale protocol-6 owner PATCH
cannot overwrite a changed v2 effect. Protocol-7 clients continue to read the existing v1 history and
operation forms.

For live named-modifier v2 fanout, PostgreSQL rechecks the current session, active campaign membership, role,
and active target immediately before delivery. It holds shared authority locks in account, session, campaign,
membership, then character order through the synchronous socket send, so a concurrent role change, removal,
session revocation, or target lifecycle write cannot commit between the final check and delivery. The callback
performs no asynchronous work while those locks are held; other event families keep their existing fanout path.
The Memory store uses the same final authorization result and synchronous publication callback.

| Client | Existing protocol-6/v1 lanes | Submit named-modifier v2 | Read affected v2 document/history | Acquire owner lease or PATCH after v2 history |
|---|---|---|---|---|
| Protocol 6 | Supported | `426 PROTOCOL_UPDATE_REQUIRED` | `426 PROTOCOL_UPDATE_REQUIRED` after current authorization | `426 PROTOCOL_UPDATE_REQUIRED` after current authorization, including a receipt retry |
| Protocol 7 | Supported | Supported when capability is advertised | Supported | Supported |

The exact predecessor is protocol 6. This source contract does not prove that a released protocol-6 binary can
read persisted v2 history or recover its queued local work. Exact predecessor runtime/storage proof,
previousAppCompatible approval, migration-role review, and rollback/operator approval remain open.

## Schema and compatibility

Migration `0016_named_modifier_semantic_operations.sql` replaces the v1-only semantic-operation version check
with a constraint that admits v1 unchanged or only valid applied direct named-modifier v2 rows. It does not edit
an applied migration, relabel v2 records as v1, or change peer/multi-target records. The migration is additive
at the schema-contract level but is marked `previousAppCompatible: false`: no exact predecessor binary/history
readback or runtime-role compatibility evidence has established rollback safety for persisted v2 rows.

The required migration version is 0016 so an application cannot become ready against a database that still
rejects v2 rows. Migration 0015 and ADR 0022 remain independent privacy work and are not altered by this
decision. This source record does not claim migration application, release, deployment, campaign enrollment,
or operator approval. Before application, the migration owner must review runtime grants and exact predecessor
behavior; before rollback, the operator must prove that no v2 operation history exists or select a v2-aware
bridge.

## Consequences

The Sheet remains the single source of truth and continues to own modifier calculation semantics. The shared
v2 catalog, BFF schema, database constraint, DM capability surface, and owner reconciliation must stay in
parity. Memory-store tests do not establish PostgreSQL constraint behavior; disposable PostgreSQL acceptance,
old/new protocol compatibility, multi-user browser convergence, mutation coverage, and operational review
remain separate verification gates.

This ADR approves only the named-modifier vertical. It does not complete the broader typed-DM programme or
authorize applying the migration.
