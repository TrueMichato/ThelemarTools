# ADR 0023: typed direct named-modifier operations

Status: Accepted bounded product and storage contract, amended with curated effect groups; released in `hub-staging-2026-11-30-r18`, deployed 2026-12-04, which applied the schema (migration 0016) with the counter pack dark; the counter-pack DM UI and operable switch shipped in `hub-staging-2026-12-04-r19`, deployed 2026-12-04, and the capability was enabled in production on 2026-12-05 (physical DM acceptance outstanding); predecessor compatibility and operator review pending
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

## Curated effect groups (amendment, unreleased)

This amendment keeps the same operation version 2, protocol 7, capability, and migration 0016 (amended in place
before any application). It adds three more closed direct kinds, `effect_group.apply`, `effect_group.remove` and
`hp.temp_grant`, to `SEMANTIC_MODIFIER_OPERATION_KINDS`; the release helper and the protocol-7 fences read that
one list.

- **Server-built contents.** `js/hub/hub-effect-groups.js` holds a closed, versioned table
  (`mechanicsVersion` `hub-effect-mechanics-v1`). A DM submits only `{group: {kind, ref: {name, source}},
  mechanicsVersion}`. The shared normalizer expands the row into a disease marker and typed named modifiers
  using the ordinary named-modifier normalizer, so a group can express nothing `named_modifier.add` cannot.
  Member ids are `<operationId>:<n>` and each member carries `effectGroup {key, kind, operationId,
  mechanicsVersion}`. A submission that includes `modifiers`, `marker`, `hpCurrentDelta`, `choice` or a `key`
  different from the server expansion is rejected (`400` at the BFF schema, `OPERATION_INVALID` in the
  normalizer). Stored rows are re-normalized and must stable-equal a fresh expansion, so a forged or stale row
  fails closed. Unknown rows return `422 OPERATION_EFFECT_UNSUPPORTED`. The BFF schema admits only the server's
  current mechanics version (`400` otherwise); the shared normalizer reports any other unknown version as
  `409 OPERATION_MECHANICS_VERSION_MISMATCH`. Changing a row requires a new mechanics version, and older tables
  must stay readable for replay.
- **Diseases.** The table curates the six PHB diseases whose mechanical effects map to existing Sheet
  consumers: Blinding Sickness, Filth Fever, Flesh Rot, Mindfire, Seizure, and Slimy Doom. Each becomes the
  existing v1 disease marker (`conditions[]`) plus disadvantage modifiers on the matching checks/saves. Prose the
  Sheet cannot compute (blindness, vulnerability, confusion, stun-on-damage, Str/Dex attack disadvantage) stays
  in each member's note for the table to adjudicate.
- **Apply.** The marker and every member are added in one canonical write or not at all. Applying a group whose
  key already has members is an accepted no-op (`changed:false`; as for every direct operation the ordering
  revision/watermark still advances). An existing v1 marker for the same disease is adopted rather than
  duplicated. A member id collision with different data aborts the whole apply with
  `409 OPERATION_MODIFIER_ID_CONFLICT`.
- **Remove.** `effect_group.remove {group, mechanicsVersion}` removes every linked member and the marker
  atomically. Members the owner already removed locally are tolerated; removing an absent group is a no-op.
- **Member immutability.** `named_modifier.update` and `named_modifier.remove` on a member with `effectGroup`
  return `403 OPERATION_MODIFIER_GROUPED`; the DM uses `effect_group.remove`.
- **Version-1 orphan decision.** A v1 `condition.remove` of a disease marker that still has linked members is
  **rejected** with `409 OPERATION_EFFECT_GROUP_LINKED` ("remove the curated effect instead"). We chose
  rejection over atomic removal through the v1 kind because the v1 catalog is frozen and visible to protocol-6
  clients: letting a v1 operation silently mutate `namedModifiers` would change its accepted meaning and would
  produce a protocol-6-readable event with v2-only effects. Linked state can only exist after a v2 operation, so
  no pre-amendment v1 history changes meaning. A disease marker without linked members still removes through v1
  exactly as before. The DM UI pre-checks the projection and routes the DM to "Remove curated effect".
- **Fences and privacy.** One shared predicate (`isProtocol7OperationKind`/`isProtocol7OperationEvent`) replaces
  the former `named_modifier.*` prefix checks in the BFF admission gate, history/document reads, WebSocket
  delivery, Memory and PostgreSQL event redaction, and the PostgreSQL protocol-7 history query. The applied event
  keeps the existing explicit owner/DM/actor recipients; ordinary peers receive no event, and the peer
  projection exposes no `effectGroup`, member ids or modifier contents. The disease marker remains an ordinary
  condition and is shared exactly as any v1 condition already is. The owner receives an operation notice naming
  the disease. Exact-command replay re-checks the current DM/co-DM role before returning the original outcome.
- **Derived maximum hit points.** Any modifier rebuild in `CharacterSheetState` re-derives a positive maximum
  from class levels and caps current hit points. Applying a group to a character whose stored maximum is not
  that derived value (a hand-entered maximum, for example a classless character) would silently collapse its
  hit points, so every `effect_group.apply` fails closed with `409 OPERATION_HP_MAX_NOT_DERIVED` unless the
  resulting maximum equals the stored maximum plus the group's own `hp` members (a stored maximum of 0 is
  accepted only for groups with no `hp` member). Removal is not guarded and follows ordinary Sheet behavior.
  The same pre-existing hazard applies to a raw `named_modifier.add` of any type on such a character; it is a
  residual of the base slice, not changed here.
- **Sheet.** `CharacterSheetState` persists `effectGroup` on named modifiers, sanitizes it on load, and drops
  malformed provenance rather than trusting it. Saves without the field load unchanged.
- **Constraint.** Migration 0016 admits the three kinds only at version 2, direct-only. `effect_group.apply`
  requires a `disease` or `spell` `group`, `mechanicsVersion` and 1–6 `modifiers` whose
  `effectGroup.operationId` equals the row id, whose key equals the group key, and whose ids are prefixed by the
  row id; disease rows require `marker = group.ref` and spell rows forbid a marker. An optional `choice` admits
  only an integer `castLevel` 1–9 and an optional `hpCurrentDelta` only an integer 1–99. `hp.temp_grant`
  admits exactly `{amount}`, an integer 1–200. Curated-table membership, Aid's minimum level and the derived
  hit-point arithmetic are enforced by the shared normalizer, not SQL.

### DM-direct spell groups and temporary hit points

The same table carries `spell` rows for PHB and XPHB Bless, Shield of Faith and Aid (`group.kind` `spell`; no
condition marker). They are DM/co-DM direct actions only, with the same server-built contents, member
immutability, atomic removal, owner notice, privacy and replay rules as diseases.

- **Bless** adds `attack` and `save:all` named modifiers with `bonusDie` `1d4`. Design question Q2 was answered
  by reading the Sheet: dice-valued named modifiers reach weapon attack rolls, saving throws, ability/skill
  checks and initiative through the shared named-modifier dice roller, but **not** the Sheet's spell-attack
  rolls (which add flat bonuses only) or death saving throws. Sheet mechanics are not widened here; each
  member's note tells the table to add the d4 to spell attacks and death saves by hand.
- **Shield of Faith** adds `ac` +2.
- **Aid** takes a closed `choice: {castLevel}`, an integer 2–9 (required). It adds an `hp` member of
  5 × (castLevel − 1) and raises current hit points by the same amount; the normalizer derives
  `hpCurrentDelta`, which clients cannot submit. Removing Aid removes the maximum increase and the Sheet caps
  current hit points at the new maximum.
- **Duplicates.** A second apply of the same spell key is an accepted no-op: Bless and Shield of Faith do not
  stack, and a higher-level Aid while one is active changes nothing until the DM removes the active one.
- **No timers or concentration automation.** Durations, concentration and the caster losing concentration are
  not tracked; the DM removes a group explicitly with `effect_group.remove`. The DM form states this.
- **`hp.temp_grant {amount}`.** A DM-direct temporary hit-point grant, `amount` an integer 1–200 (strict in the
  shared normalizer; the BFF schema bounds the same range and, like v1 integer fields, coerces numeric strings
  before the normalizer runs). Temporary hit points do not stack: the new pool is `max(current temp, amount)`.
  A grant not larger than the current pool is an accepted no-op (`changed:false`). It covers a DM granting
  Heroism's or Inspiring Leader's temporary hit points once; it writes no data marker, so the protocol-7 fence
  recognizes it from persisted v2 operation history. The kind uses a single dot (`hp.temp_grant`) because the
  release helper's operation-kind grammar admits one namespace separator. The owner notice names the amount.

### Not in this slice

- Exhaustion-based diseases (Cackle Fever, Sewer Plague) and DMG Sight Rot; they return `422` until exhaustion
  and healing-item semantics are typed.
- Player-cast peer or multi-target templates for any effect group (design Slice B), which would collide with the
  Group-1 lane on `PRODUCTION_TEMPLATES` and the peer-targeting UI.
- Bardic Inspiration (the Sheet has no recipient-held die), Heroism's per-turn temporary HP ticking (only a
  one-off DM grant exists), Inspiring Leader as a peer action, timers and durations, a caster-ends-concentration operation, native-buff deduplication, and a Sheet badge/collapse UI
  for grouped modifiers.

## Counter pack (r18)

The r18 counter pack (GD-FIND-010 backend) appends ten DM-direct version-2 kinds to
`SEMANTIC_MODIFIER_OPERATION_KINDS`, after `hp.temp_grant` and in this order. Every kind is a direct DM/co-DM
action against one active target. It is applied immediately with an owner notice and no consent step, and it
writes no data marker; like `hp.temp_grant`, the protocol-7 fence recognizes it from persisted v2 history. Each
argument shape is exact (no extra keys, strict integers in the shared normalizer) and is frozen by its own
`semantic_operations_version_contract_check` branch in migration 0016.

| Kind | Arguments | Semantics |
|---|---|---|
| `hp.temp_set` | `{amount}` integer 0–200 | Sets temporary hit points to exactly `amount`; `0` clears them. Unlike `hp.temp_grant` there is no keep-larger rule. |
| `inspiration.set` | `{value}` boolean | Sets `inspiration`. |
| `exhaustion.adjust` | `{delta}` integer −10–10, not 0 | Adds `delta` to the current level read as `min(current, cap)`, then clamps to `[0, cap]`. Current exhaustion that is not a non-negative integer is `409 OPERATION_STATE_INVALID`; a stored level above the cap is clamped, not refused. |
| `resource.spend` / `resource.restore` | `{binding: {kind, id}, amount}`; `kind` is `feature_use` or `item_charge`, `id` 1–200 characters, `amount` integer 1–100 | Uses the source-cost binding identity: `feature_use` names a resource id and keeps the feature `uses` and linked innate-spell mirrors in step, and `item_charge` names an inventory entry id (`chargesCurrent ?? charges`). Spending more than is current is `409 RESOURCE_INSUFFICIENT`. A restore clamps to the maximum. A missing, ambiguous, stale-mirror or chargeless binding is one bounded `409 OPERATION_STATE_INVALID` ("The resource is unavailable."), which does not say which predicate failed. |
| `pact_slot.spend` / `pact_slot.restore` | `{amount}` integer 1–4 | Operates on `spellcasting.pactSlots.current` with `spell_slot` semantics: an insufficient spend fails, and a restore clamps to the maximum. |
| `hit_dice.spend` / `hit_dice.restore` | `{die}` `d6`/`d8`/`d10`/`d12`, `{amount}` integer 1–20 | Operates on `hitDice.<die>.current`; an insufficient spend fails, and a restore clamps. **Spending hit dice never heals.** It is a counter change only: hit points are untouched, and healing remains the player's own rest action. |
| `death_save.set` | `{successes, failures}` integers 0–3 | Sets both tallies and keeps any other `deathSaves` fields. |

A value that is already at its target, such as a restore at the maximum or a clamped exhaustion change, is an
accepted no-op (`changed:false`) with an "already…/unchanged" owner notice. Owner notices name only the DM's
arguments, never binding ids or the resulting hidden values. A protocol-7 Sheet with unsaved edits rebases
each kind onto its local draft:

- deltas, spends and restores apply to the local values;
- sets overwrite;
- if the local apply fails, the existing live-conflict path takes over.

**Dark admission.** BFF `/actions` admission is gated by the server option `isDmTypedActionsEnabled`. In
`server/src/index.js` it is enabled only when `HUB_DM_TYPED_ACTIONS_ENABLED=true`, and it is off by default. The
capability `character.dm_typed_actions.v1` (`HUB_CAPABILITY_DM_TYPED_ACTIONS`) is advertised in `/api/meta` and
session capabilities only when that option is on.

While the option is off, every counter kind is rejected before any role, CSRF, protocol or store check with the
same `400 INVALID_REQUEST` an unknown kind receives, and nothing is written. The stores accept the kinds when
called directly, so a later release can ship the DM controls by enabling the option, with no SQL change and no
protocol bump. r19 (`hub-staging-2026-12-04-r19`, deployed 2026-12-04; enabled in production 2026-12-05 by a
same-tag redeploy, with physical DM acceptance outstanding) does exactly that: its `compose.hub.yml` passes `HUB_DM_TYPED_ACTIONS_ENABLED` from `.env.hub` (default `false`), the
campaign page's DM effect form gains a **Counters** group shown only when the capability is advertised, and
qualified fallbacks stay pinned off. See [operations](../operations.md#dm-typed-actions-switch).
The migration requirement stays 0016 and the protocol stays 7. While enabled, the BFF also re-runs the strict
normalizer on the raw body, so schema coercion cannot turn `"true"` or `"5"` into an accepted value.

**Exhaustion cap (D4-EXHAUSTION, integrated).** The applier validates and clamps through one call,
`adjustExhaustionForSettings(settings, current, delta)`, which uses the shared `clampExhaustionLevel` from
`js/rules/rules-exhaustion.js` — the same function the Sheet and Party Tracker use:

- The settings are the character's *effective* settings: its own settings with the active campaign rules overlay
  written over them, as `getCharacterEffectiveSettings` in `server/src/carry-basis.js` builds them for the
  projection and carry digest. Both stores resolve them inside the direct-operation write (PostgreSQL in the same
  transaction) and pass them as `applySemanticOperationWithResult({..., effectiveSettings})`. A Thelemar rule set
  only in the campaign overlay therefore caps at 10 on the server, and a campaign with TGTT off caps a personal
  Thelemar choice at 6. Without effective settings (a detached character, or the browser reconciler re-applying a
  receipt) the document's own settings are used.
- Thelemar gives 10 only while the TGTT master is on (a missing master counts as on); with the master explicitly
  off it plays as 2024 and caps at 6. `2014`, `2024`, legacy `standard`/`classic`, a missing or an unknown value
  cap at 6.
- A stored level that is not a non-negative integer (fraction, `NaN`, `Infinity`, a negative, a non-number) is
  `409 OPERATION_STATE_INVALID`. A stored level above the effective cap is read as the cap before `delta` is
  applied — `clampExhaustionLevel(clampExhaustionLevel(current) + delta)` — so the change writes a level within
  the cap. That includes a positive `delta` on a level already above the cap, which lowers it to the cap.
- Only rules-dependent kinds (`exhaustion.adjust`) evaluate the campaign rules version, so a version the server
  cannot evaluate fails those closed without refusing every other kind.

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
with a constraint that admits v1 unchanged or only valid applied direct named-modifier, effect-group, temporary hit-point and r18 counter-pack v2 rows, each with its exact argument shape. It does not edit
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

This ADR approves only the named-modifier vertical, its curated DM-direct effect groups and the DM-direct
temporary hit-point grant. It does not complete the broader typed-DM programme or
authorize applying the migration.
