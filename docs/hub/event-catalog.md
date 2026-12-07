# Campaign Hub event and audit catalog

> **Status:** Current protocol-v7 catalog; protocol 6 remains supported for existing lanes
> **Last verified:** 2026-09-21
> **Owner:** Campaign Hub maintainers

## Domain event envelope

| Field | Meaning |
|---|---|
| `id` | Event UUID and outbox uniqueness key |
| `campaignId` | Tenant and ordering scope |
| `sequence` | Monotonic campaign sequence |
| `type` | Stable event type |
| `actorAccountId` | Initiating account, nullable after future deletion |
| `aggregateType` / `aggregateId` | Entity affected |
| `aggregateRevision` | Canonical revision when applicable |
| `visibility` | all_members/dm_only/actor_and_dm/explicit_accounts |
| `visibleAccountIds` | Required only for explicit_accounts; `item.award_committed` is additionally fenced to its actor's current DM/co-DM membership by the event projector |
| `correlationId` | Reserved; not consistently populated in V1 |
| `payload` | Minimal client payload; never assume it is a full aggregate. Character-related events may include bounded `characterNameSnapshot`, `targetCharacterNameSnapshot`, or endpoint snapshot objects with `{version: 1, displayName}`. |
| `createdAt` | Database timestamp |

Provider-label consent is an account privacy preference, not campaign activity. A consent change creates one
minimal administrative audit entry with the generic action and existing actor/campaign/membership references
only; it records no consent value, provider list, or identity identifier and is not exposed as user-visible
history. Consent and linked-identity changes do not create campaign domain events or outbox rows. The
actor/body-bound command receipt is a short-lived retry mechanism whose response contains only a fixed
acknowledgement. A generic `roster.invalidated` WebSocket control frame is ephemeral, unsequenced, and absent
from replay/history; see [ADR 0022](adr/0022-member-provider-disclosure-consent.md).

## Current domain events

| Event | Aggregate | Visibility | Payload/content | Notes |
|---|---|---|---|---|
| `campaign.created` | campaign | all_members | campaign name | First sequence allocated during campaign transaction |
| `campaign.archived` | campaign | all_members | empty | Characters already detached |
| `campaign.ownership_transferred` | campaign | all_members | target account id | Owner/roles changed atomically |
| `invite.created` | invite | dm_only | role, expiry | Raw token is never in event |
| `invite.revoked` | invite | dm_only | empty | Revoke is idempotent |
| `membership.joined` | membership | all_members | account id, role | Invite id remains audit detail, not public payload |
| `membership.role_changed` | membership | all_members | account id, role | Owner-authorized non-owner role change |
| `membership.removed` | membership | all_members | account id, detached character ids | Administrative removal completed |
| `membership.left` | membership | all_members | account id, detached character ids | Voluntary leave/account purge cleanup |
| `character.created` | character | all_members | empty | Full document not emitted; owner association is roster metadata, not an event payload |
| `character.reactivated` | character | all_members | empty | Same scoped import reactivates archived row |
| `character.patched` | character | actor_and_dm | submitted patches | Private owner/DM state event |
| `character.projection.invalidated` | campaign | explicit currently authorized projection viewers (old/new union for policy changes) | empty | Metadata-only ([ADR 0011](adr/0011-authorization-scoped-character-projections.md)). Carries no character id, field, patch, path, amount, field name or display text — including no name snapshot. Consumers refetch their authorization-scoped campaign/character view through HTTP |
| `spell.used` | character | all_members | `{spellName,spellSource,spellLevel,slotLevel,mode}` | Explicitly supplied by supported Character Sheet cast flows and committed with the authoritative save. Never inferred from patch bodies; carries no target, spell text, slot totals, component choice, resource identity, or character-name snapshot |
| `character.operation.proposed` | semantic operation | explicit proposer+target owner+DMs | Cost-bearing: `{operationId,status,targetDisplaySnapshot,effectDisplaySnapshot,expiresAt}`; cost-free legacy also carries its existing target/source snapshot fields | Cost-bearing payload omits canonical source/target ids, source entity/template/choice, source cost, seed, and derived operation; the target owner refetches its approval projection |
| `character.operation.source_cost_consumed` | source character | explicit source owner+DMs | `{operationId,leg:"source",sourceCost,resultingSourceCharacterRevision}` | Never visible to target-only peers; stable leg key is `operationId/source` |
| `character.operation.applied` | target character | explicit workflow participants+DMs | `{leg?:"target"|"combined",operation,resultingCharacterRevision,resultingSourceCharacterRevision?,changed?:false}` | Distinct target leg omits source cost; self-target combined leg includes it and uses one revision. Immediate direct no-ops carry `changed:false`, advance ordering revision/watermark, and emit no projection invalidation. Version-2 manual modifier details are visible only to the target owner and DMs/co-DMs through the existing explicit-recipient policy |
| `character.operation.rejected` | semantic operation | explicit proposer+target owner+DMs | `{operationId,status:"rejected",reason:"unavailable",targetDisplaySnapshot,effectDisplaySnapshot}` | No source or target mutation |
| `character.operation.cancelled` | semantic operation | explicit proposer+target owner+DMs | Same minimized terminal shape | No source or target mutation |
| `character.operation.expired` | semantic operation | explicit proposer+target owner+DMs | Same minimized terminal shape | No source or target mutation |
| `character.operation.failed` | semantic operation | explicit proposer+target owner+DMs | Same minimized terminal shape | Atomic acceptance could not proceed; viewer-specific HTTP status may distinguish only an authorized failure class |
| `character.cloned` | character | all_members | source campaign/character ids | New aggregate id |
| `character.moved_out` | character | all_members in source | target campaign id | Source-campaign notification |
| `character.moved` | character | all_members in target | source campaign/character ids | Same character id, new campaign |
| `character.archived` | character | all_members | empty/default | Character preserved for owner |
| `brew.activated` | brew bundle version | all_members | version | Context consumers refetch/activate |
| `brew.deactivated` | brew bundle version | all_members | version | Campaign has no active homebrew; context consumers refetch and replace the overlay, the version stays re-activatable |
| `rules.activated` | rules version | all_members | version id/number; schema/catalog version and `publish`/`rollback` operation when emitted by policy management | Context consumers refetch/activate; policy body, parameters, notes, and before/after values are never emitted |
| `roll.logged` | character or campaign | caller-selected all_members/dm_only/actor_and_dm | formula, total, context, detail, actor-only actorCommandId on new events | Cooperative evidence, not cryptographic roll authority. Activity presentation prefers bounded `detail.title` and selectively renders safe breakdown/result/advantage/critical/spell/ability/target fields. The undeployed owner-history candidate reads bounded own-event projections; other viewers never receive command correlation. Legacy events remain readable without it. |
| `xp.granted` | character | explicit DM+owner | amount, reason, resulting XP | DM/co-DM also included by visibility policy; activity and the recipient notice render the bounded reason when present |
| `item.granted` | character | explicit DM actor+owner | `{awardId,index,targetCount,sourceKind,note,entry}` | One deterministic per-target fact; `sourceKind` is the resolved `catalog`/`campaign_item` authority for catalog-like grants (`party_inventory` for stash grants; legacy records may omit it), and `entry.item` is a bounded privacy-safe summary rather than the complete authoritative inventory item. Followed by that target's projection invalidation; activity and the recipient notice render the bounded note as the award reason |
| `party_inventory.invalidated` | campaign | all_members | empty | Metadata-only shared-stash refresh signal after a stash debit, transfer, or atomic DM award-to-stash; the award audit/receipt remain the traceability authority |
| `item.award_committed` | campaign | explicit actor account | `{actorCommandId,awardId,sourceKind,target:{kind:"party_inventory"},item,quantity,note}` | Actor-only bounded recovery fact for a committed award-to-stash. Peer DMs/co-DMs never see it, and its actor loses it after demotion; Memory and PostgreSQL apply this event-type fence on live, forward-replay, and history paths while the raw scanned marker still advances. It is not a public inventory payload; absence after the replay window is unknown, not a noncommit verdict. Current DM/co-DM authorization still gates replay/recovery. |
| `party_inventory.withdrawn` | campaign | all_members | `{items:[{name,quantity}],currency}` (positive denominations only) | ADR 0021 table record of a committed self-service stash withdrawal (capability default off; shipped in r15, deployed in r18, operator switch enabled in production 2026-12-04; per-campaign DM opt-in). Presentation shows the actor's authorized display name and the shared quantities; it never carries the destination id, character identity, carry/HP or private item metadata. Owner/DM reconciliation keeps using the existing transfer events and invalidations |
| `transfer.proposed` | transfer | explicit requester+target owner; DMs see explicit events by role | source/target kinds; each non-DM sees only owned character endpoint ids | Player requested party inventory for an owned character; no asset was reserved or removed |
| `transfer.reserved` | transfer | explicit actor+target owner | source/target kinds; each non-DM sees only owned character endpoint ids | Escrow content and counterpart identities are not broadcast |
| `transfer.committed` | transfer | explicit actor+target owner | privacy-reduced source/target endpoints | Destination write complete; direct-authority proposals emit this without a preceding `transfer.reserved`, and affected owners refetch authoritative state |
| `transfer.rejected` | transfer | explicit actor+target owner | privacy-reduced source/target endpoints | Source restored; affected owners refetch authoritative state |
| `transfer.cancelled` | transfer | explicit actor+target owner | bounded lifecycle or `source_insufficient` reason plus privacy-reduced endpoints | Reserved escrow is restored on lifecycle cancellation; an unfunded competing proposed stash request is terminalized without touching the stash (GD-FIND-009, deployed r11f). Affected owners refetch authoritative state |

Legacy pre-v3 `action.*` records may remain as history, but migration 0005 terminalizes arbitrary pending
structured effects and the protocol-v3 API cannot apply them.

Account entitlement grant/revoke and configured-operator reconciliation are deliberately absent from this
campaign domain-event catalog. They append account-scoped audit entries only and never allocate a campaign
sequence or outbox row.

### Protocol-6 multi-target events

The following [ADR 0020](adr/0020-consented-multi-target-operations.md) events are implemented by both stores
behind the default-off capability. They require protocol 6; Wave A3 ships no production template or full
Character Sheet workflow.

| Event | Audience | Minimal payload and ordering |
|---|---|---|
| `character.multi_operation.proposed` | source owner + DM/co-DM | operation id, response/finalization deadlines, candidate count, safe source/effect summary; never the complete private target set |
| `character.multi_operation.target_requested` | target owner + source owner + DM/co-DM | viewer-projected operation/invitation data; current pinned target owner may receive that own leg's opaque target ref, source sees only a current authorized/neutral label and coarse status |
| `character.multi_operation.target_responded` | target owner + source owner + DM/co-DM | viewer-projected approved/rejected/expired/revoked state; no rationale, hidden target truth, or co-target identity/decision |
| `character.multi_operation.ready` | source owner + DM/co-DM | operation id and coarse candidate statuses after every response is terminal, whether by response, deadline, or an early source finalize that expires still-pending legs first (those `expired` responses precede it in the finalize receipt) |
| `character.multi_operation.source_cost_consumed` | source owner + DM/co-DM | operation id, deterministic `operationId/source` operation-leg key, closed source cost, resulting source revision; first mutation event unless self-target is combined |
| `character.multi_operation.target_applied` | target owner + source owner + DM/co-DM | viewer-projected target/combined result; changed flag/revision and character aggregate envelope are visible only to that target owner and DM/co-DM. Source projection rewrites the envelope to `semantic_operation`/operation id/null revision and removes canonical target id, changed, and result revision; target events follow immutable proposal order |
| `character.multi_operation.finalized` | source owner + DM/co-DM | operation id, selected-count, terminal result, source/combined event identity, and no target roster or per-leg changed flags |
| `character.multi_operation.cancelled` / `.expired` / `.failed` | authorization-shaped participants | operation id, terminal state, generic reason and safe snapshots only |

Successful finalization emits a separate source-owner cost/combined event first, target events in immutable
proposal order, then one collapsed existing metadata-only `character.projection.invalidated` for the union
audience of changed projections. No event exposes the complete selected recipient list or shared roster payload.
A target-applied row retains a server-private source/target audience discriminator for the independent domain
event lifetime, so 90-day workflow cleanup cannot degrade later target-owner replay into the source projection.
Both HTTP and WebSocket projection remove that discriminator before returning any event.
A replayed target-request event also reprojects the target label from current sharing/lifecycle truth and removes
the target ref for every viewer except the currently authorized pinned owner. Proposal-time canonical names do
not reappear after identity hiding, move, archive, ref rotation, or membership loss.
A reviewed `allowTargetNoOp=true` healing leg emits its target-owner applied event with no revision and produces
no invalidation; the source event/result does not reveal which leg was full. Rejected finalization emits no
workflow, character, projection, audit, or outbox event.
Authorized result DTOs reuse each persisted event row's campaign sequence. Changed source/target/combined legs
may expose it as the character operation watermark; a revisionless allowed no-op exposes only `eventSequence`
and never claims a canonical watermark.

DM/co-DM are intentional observers for support, abuse moderation, lifecycle diagnosis, and audit. Their bounded
management projection still excludes character documents, hidden resource values, and unrelated co-target
details. Protocol 3/4/5 receives none of these events through live delivery, resync, or replay.

Source-level audiences are source owner plus DM/co-DM. Per-leg audiences are the target owner, the source owner
where coarse response status is authorized, plus DM/co-DM; payload projection prevents either owner from seeing
unauthorized co-target state.

The exact applied payload is:

```json
{
  "operation": {
    "operationId": "uuid",
    "kind": "hp.heal",
    "version": 1,
    "targetCharacterId": "uuid",
    "arguments": {"amount": 5}
  },
  "resultingCharacterRevision": 8
}
```

Actor attribution remains in the already-authorized event envelope. Shared terminal reasons are uniformly
non-enumerating; recipient-specific diagnostics do not ride a multi-recipient lifecycle event.

There is no `character.operation.accepted` lifecycle event. A distinct target-owner acceptance command emits
`character.operation.applied`. Operation payloads expose no source character id, canonical field/path,
effective delta, hidden eligibility/resource truth, or raw actor account id. Event/outbox/idempotent command
retries preserve `eventId` and `operationId`.

Version-2 `named_modifier.add`, `named_modifier.update`, and `named_modifier.remove` use the same applied
event and operation-aware reconciliation path as the frozen version-1 catalog. Their raw manual-modifier
arguments (including user-entered note, condition, and duration metadata) are never broadcast to ordinary
campaign peers; existing explicit owner/DM recipients and character projectors remain the privacy boundary.
Conditional text is metadata for the Sheet's per-roll opt-in, not an instruction to auto-apply the modifier.
Named-modifier v2 readers require protocol 7. Older sockets receive `protocol_update_required` before close,
and older HTTP history/document readers receive `426 PROTOCOL_UPDATE_REQUIRED` after the ordinary current
authorization checks. This fence covers changed and accepted-no-op operations; no-op operations have no
projection invalidation but remain represented in operation history.
Version-2 `effect_group.apply`, `effect_group.remove` and `hp.temp_grant` share this event, recipient set and protocol-7 fence
(through the one shared protocol-7 operation predicate). The applied payload carries the server-expanded group,
marker and linked modifiers for the owner, DMs and actor only; peers receive no event and their projection
never contains `effectGroup` provenance or member contents. A disease marker is still an ordinary condition
and appears in peer projections exactly as a version-1 condition does. Spell groups have no marker, and a
temporary hit-point grant writes no data marker; both are fenced from protocol-6 readers through persisted
version-2 operation history.
The ten r18 counter-pack kinds (`hp.temp_set`, `inspiration.set`, `exhaustion.adjust`, `resource.spend`,
`resource.restore`, `pact_slot.spend`, `pact_slot.restore`, `hit_dice.spend`, `hit_dice.restore`,
`death_save.set`) use the same applied event, the owner/DM/actor recipient set and the shared protocol-7 fence.
They write no data marker. Their BFF admission stays dark until `character.dm_typed_actions.v1` is advertised,
so in r18 such events exist only when a store is called directly. r19 (deployed 2026-12-04) lets an operator
enable that capability from `.env.hub`, and production did so on 2026-12-05; the events and their shape do not
change.

## Snapshot/replay interaction

PostgreSQL replay reads hold the active membership row through event selection and redaction, so a concurrent
role downgrade cannot reuse stale DM/co-DM authority for the next replay page. Current-state character events
at/before `snapshot.lastSequence` may be omitted by the client because the
snapshot already contains their result:

- character create/clone/move/move-out/archive/reactivate;
- character projection invalidation;
- XP/item grants;
- applied semantic operation, only for a fetched canonical base whose owner/DM `operationWatermark` already
  includes the event sequence.

One metadata-only invalidation is emitted per affected character per commit by every mutation that can change
a catalog field: owner patches, item grants, applied structured effects, approval-bound transfer reservation
and resolution, both participants of an atomic direct transfer, archived-import reactivation, and a
sharing-policy write. `xp.granted` emits none because `xp` is not a catalog field.
The recipient Character Sheet therefore schedules an authorization-scoped canonical-character reconciliation
when it receives the bounded `xp.granted` notice; the notice itself is not treated as character state.

A valid immediate DM/co-DM semantic no-op emits only its explicit-recipient applied event/outbox row. It does not
emit `character.projection.invalidated`, because the projected character bytes did not change. The event remains
necessary for ordered owner reconciliation: the same operation can still transform an unsaved local track even
when it was a no-op on canonical truth.

An atomic item-award batch emits each `item.granted` and its projection invalidation in request target order,
then one `party_inventory.invalidated` if the source stash was debited. Retries replay the receipt and emit
nothing. No campaign-wide batch event exposes the complete recipient list.

Roll history, `spell.used`, and non-state workflow history are not assumed to be represented by the snapshot.
Character semantic-operation lifecycle events are delivered even when their sequence is at/before the
snapshot cursor or an owner/DM character ref's `operationWatermark`. The later live-apply consumer, not the
transport, decides whether an applied operation is already represented by canonical truth.

Semantic lifecycle events are still delivered when their sequence is at/below `operationWatermark`; the
watermark says only that owner/DM canonical truth already includes the applied mutation. Clients deduplicate by
stable event id and applied operation id. Peer refs never carry this watermark.

### Character display-name snapshots

Character-related events capture the sanitized display name at the authoritative write point. The snapshot is
bounded and versioned so activity remains legible after a rename, detach, archive, or deletion. A viewer may use
the snapshot only after the event has passed the existing visibility filter; no new event visibility is granted.
Legacy events without a snapshot resolve a current authorized roster name, then an authorized account fallback, and
finally a neutral label.

Campaign Overview backward-history requests are tied to the activity authorization generation active when the
request starts. A role or projection change replaces the visible window and invalidates older in-flight pages, so
an old response cannot restore activity removed by the new policy. Projection invalidation, authority reload, and
realtime access loss advance the generation synchronously; a stale request completion cannot re-enable paging
after terminal access loss. The read-only pagination handler is installed before the archived-campaign early
return, so authorized retained history remains reachable when campaign mutations are disabled. Active campaigns
conceal cached rows and keep pagination disabled while an authorization replacement is pending; authorization
errors and realtime access loss atomically clear the rendered activity window, leave that fence latched, and
prevent an already-started refresh from restoring stale rows.

## Audit entries

Audit is distinct from domain events:

- audit is security/admin evidence;
- domain event is visibility-filtered product/replay behavior;
- outbox is delivery state.

Current audit actions include:

- `account.created` with bounded `admission:"campaign_invite"` and no provider or invite secret;
- `campaign.created`, `campaign.archived`, `campaign.ownership_transferred`;
- `invite.created`, `invite.redeemed`, `invite.revoked`;
- `membership.role_changed`, `membership.removed`, `membership.left`;
- `character.created`, `character.reactivated`, `character.cloned`, `character.moved`,
  `character.archived`, `spell.used`;
- `brew.created`, `brew.activated`, `brew.deactivated`, all with target type `brew_bundle_version` (the
  `brew.activated`/`brew.deactivated` domain events use the same aggregate type and a `{version}` payload in
  both stores). PostgreSQL `brew.activated` rows written before this alignment carry the legacy target/aggregate
  type `brew_version`; audit and event rows are append-only and are not rewritten, so readers of historical
  rows must accept either name;
- `rules.created`, `rules.activated` (target type `rules_version`);
- `dm_workspace.created`, `dm_workspace.updated`;
- `character.operation.proposed`, `.applied`, `.rejected`, `.cancelled`, `.expired`;
- `xp.granted`, compatibility `item.granted`, atomic `item.award_batch`;
- `transfer.committed`, `transfer.rejected`;
- `session.revoked`, `session.revoked_others`;
- `identity.linked`, `identity.unlinked`, containing only provider slug and opaque Hub identity id;
- `account.deletion_requested`, `account.deletion_cancelled`, `account.deletion_purged`.

Not every high-frequency product event has an audit row. Character patches, presence, roll logging, action
proposal, transfer request, and transfer reservation are represented by canonical/domain data instead. Changing audit policy
requires privacy/retention review.

Account identity link/unlink is account-scoped security administration, not campaign activity. It never appends
a campaign domain event or outbox row.

`character.projection.invalidated` remains a transport/control signal and is not rendered as campaign activity.
Legacy activity without newer optional reason or spell detail fields renders a bounded neutral fallback rather
than disappearing or exposing raw payloads.

## Outbox lifecycle

```text
pending -> publishing -> published
                  \-> failed -> publishing (retry)
publishing stale -> pending
```

- Event and outbox are inserted together.
- `claim_token` fences publishers.
- Claimed rows are sorted by campaign sequence before publication; a later event never overtakes an earlier
  event from the same campaign even if the database returns the claimed rows out of order.
- `attempt_count` increments on claim.
- `last_error` is operator diagnostics and must not contain private payloads.
- `published_at` supports planned 7-day technical cleanup.

## Adding or changing an event

Update in the same change:

1. canonical transaction and event insertion;
2. visibility and minimal payload threat review;
3. PostgreSQL and memory stores;
4. replay SQL and `canViewEvent`;
5. realtime client snapshot suppression/deduplication if relevant;
6. authorization and reconnect tests;
7. this catalog, API/realtime docs, traceability, data lifecycle, and retention;
8. operator signals if delivery failure matters.
