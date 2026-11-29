# Campaign Hub realtime protocol

> **Status:** Current private-V1 wire protocol
> **Protocol version:** `7`
> **Last verified:** 2026-09-17
> **Owner:** Campaign Hub maintainers

## Connection

```text
GET /ws/campaign/{campaignId}?v=7
Origin: <exact HUB_APP_ORIGIN>
Cookie: __Host-hub_session=...
```

Upgrade requires:

- UUID campaign id;
- query protocol `v=7`;
- exact Origin;
- valid signed/unexpired session;
- active campaign membership.

The service worker does not intercept WebSocket traffic.

The server sends a WebSocket protocol ping every 25 seconds. Standards-compliant browser clients reply with
pong automatically. A connection which misses one complete heartbeat interval is terminated and recovers
through the normal reconnect/resync path. Heartbeats are control frames, not JSON messages, and do not count
against the 20-message client rate limit.

## Initial server message

```json
{
  "type": "subscribed",
  "campaignId": "uuid",
  "membershipId": "uuid",
  "role": "player",
  "connectedAt": "ISO-8601"
}
```

The server then broadcasts current presence.

## Client messages

### Presence

```json
{
  "type": "presence",
  "activity": "editing_character",
  "targetId": "character-or-workspace-id"
}
```

Allowed activities:

- `idle`;
- `viewing_character`;
- `editing_character`;
- `viewing_dm_screen`.

Unknown activity becomes `idle`. `targetId` is optional and limited to 200 characters.

### Resync

```json
{
  "type": "resync",
  "afterSequence": 42
}
```

Response:

```json
{
  "type": "resync_complete",
  "cursor": {"campaignId": "uuid", "lastSequence": 42},
  "campaign": {},
  "membership": {},
  "characterRefs": [{"id": "uuid", "revision": 8, "projectionRevision": 3, "operationWatermark": 41}],
  "events": [],
  "replay": {"scannedThroughSequence": 42, "hasMore": false}
}
```

Resync carries **no character document and no peer profile**
([ADR 0011](adr/0011-authorization-scoped-character-projections.md)). `characterRefs` supplies only the ids and
revisions a client needs to invalidate its caches; the projections themselves are fetched over the
authorization-scoped HTTP projector (`GET /api/campaigns/:campaignId/character-projections`). A ref carries
`operationWatermark` only when the requester may read that character's canonical truth: its owner or a
DM/co-DM. Peer refs never carry it, because a changing hidden sequence would disclose unseen operations.
Events are ordered, visibility-filtered, sequence-greater than the requested value, and capped at 500. Each store
read examines at most 500 raw campaign-sequence rows plus one lookahead row before applying audience and
projection-privacy filtering, so a page can be short or empty even when later visible events exist. While
`replay.hasMore` is true, the client sends another `resync` with
`afterSequence = replay.scannedThroughSequence`; it must not infer exhaustion from `events.length`. The scanned
sequence is authoritative and advances across events evaluated but not disclosed, preventing a hidden character
event from stranding a later visible semantic lifecycle event.
Only the exact next scanned sequence issued to that live connection receives a replay-continuation rate-limit
exemption, and the server consumes that step before reading the next page. Replayed, forged, or cross-connection
markers remain ordinary `resync` messages subject to the 20-message-per-second burst limit. A reconnect starts a
new connection but resumes from the client's last server-issued scanned sequence. The client treats all
continuation pages as one replay chain: it buffers live events until the final page, emits recovered and live
events once in campaign-sequence order, and does not start a periodic resync while that chain is active. If a
server `error` frame arrives while a replay chain is active, the client closes that socket and resumes the
preserved chain through reconnect backoff rather than leaving live delivery buffered indefinitely.

`operationWatermark` is optional owner/DM truth metadata. When present, it is `0` or the campaign sequence of
the latest applied semantic operation already reflected in that canonical character truth. It is never added
to a peer-only ref. Clients still deliver ordered semantic-operation events at or below the watermark; the
Character Sheet reconciliation layer uses the watermark to avoid transforming an already-covered base.

The reconciliation layer consumes this cursor directly: `operationWatermark` becomes the `acceptedSequence` of a
document track, and is the `afterSequence` floor used when ordered history must be replayed over
`GET /api/campaigns/:campaignId/events` to close a coverage gap without reloading the sheet. That replay obeys
the same rule as socket replay - it follows `scannedThroughSequence` while `hasMore` is true and never infers
exhaustion from `events.length`. Because coverage is tracked per document track, an event at or below the
watermark is still applied to a stale local draft that has not yet folded it in, while canonical truth that
already reflects it is left untouched.

Backward Campaign Overview history uses the HTTP route's exclusive `beforeSequence` cursor and
`history.scannedBackThroughSequence`; it is not a WebSocket replay mode. The overview merges and deduplicates
those older authorized rows with live events and keeps loading, empty-history, and privacy-filtered-window
states distinct. It seeds realtime from the HTTP snapshot sequence rather than replaying the complete campaign
history. If a character projection revision changes, the overview replaces its activity cache with a freshly
authorized page instead of retaining rows that an older sharing policy exposed.

Unknown client types receive:

```json
{"type":"error","code":"UNSUPPORTED_MESSAGE"}
```

Invalid JSON receives `INVALID_MESSAGE`. Handler failure receives `MESSAGE_FAILED`.

## Server messages

### Presence

```json
{
  "type": "presence",
  "members": [
    {
      "accountId": "uuid",
      "displayName": "Player",
      "role": "player",
      "activity": "viewing_character",
      "targetId": "uuid",
      "connectedAt": "ISO-8601"
    }
  ]
}
```

Presence is ephemeral and not written to the event log.

### Roster invalidation — source implemented; verification pending

ADR 0022 permits a generic, unsequenced `roster.invalidated` control frame on the campaign socket. Current
source emits this frame after consent or linked-identity changes. It has no
payload beyond its fixed type, is not a domain event, is not persisted or replayed, and is sent only to
currently authorized DM/co-DM connections. It is used after consent or linked-identity changes; it does not
identify the actor, affected member, provider, consent state, identity count, or changed labels.

The new browser consumer must synchronously conceal cached provider labels before refetching the current
member-list projection. It fences delayed responses against a role, membership, campaign, or request-generation
change. Socket reconnect and resynchronization both conceal labels and invalidate in-flight member reads; the
client redisplays them only after a current authorized HTTP replacement is applied. Server fanout holds the
current session, campaign, and membership authority boundary through the control-frame send, does not rewrite a
connection role from a stale read, and closes affected observers when lookup or send fails after commit. A
reconnect always obtains current authority through the existing HTTP read. The current realtime
client generically emits unknown message types without treating them as events, so legacy clients without a
listener safely ignore the additive control frame. Runtime delivery and race proof remain pending.

### Event

```json
{
  "type": "event",
  "event": {
    "id": "uuid",
    "campaignId": "uuid",
    "sequence": 43,
    "type": "character.projection.invalidated",
    "actorAccountId": "uuid",
    "aggregateType": "campaign",
    "aggregateId": "campaign-uuid",
    "aggregateRevision": null,
    "visibility": "explicit_accounts",
    "visibleAccountIds": null,
    "payload": {},
    "createdAt": "ISO-8601"
  }
}
```

Campaign-scoped `character.projection.invalidated` is a protocol-5-only envelope. Its empty payload and
explicit account audience intentionally avoid disclosing the changed character to viewers whose projection
hides identity. Protocol-3 and protocol-4 sockets are closed with `1008 Protocol update required` rather than
receiving an event shape that their clients would silently ignore. Protocol 4 remains accepted for the
source-cost event shapes it introduced.

`character.multi_operation.*` is protocol-6-only. Protocol 3/4/5 upgrades, live delivery, resync, and replay
fail closed whenever the campaign advertises multi-target authority or its permanent per-campaign usage marker
shows that a multi-target proposal was accepted. Ordinary 90-day workflow cleanup cannot reopen an older
protocol lane.

Direct `named_modifier.*`, `effect_group.*`, `hp.temp_grant` and r18 counter-pack (`hp.temp_set`, `inspiration.set`,
`exhaustion.adjust`, `resource.*`, `pact_slot.*`, `hit_dice.*`, `death_save.set`) v2 operations require protocol 7. A protocol-6 socket keeps all prior lanes, but when
an authorized event is a v2 named-modifier operation the server sends
`{type:"protocol_update_required",protocolVersion:"7"}` and closes the socket; it never silently drops the
operation envelope and advances replay coverage. Authorization-scoped HTTP history/document reads and owner
PATCHes use the corresponding update-required fence for changed and accepted-no-op operations.
A protocol-7 Sheet that receives a delivered version-2 kind it does not recognize fails closed. It does not
refetch: the owner routing marks it unsupported, the operation is `rejected` with `OPERATION_INVALID`, nothing is
adopted, saving is paused, and the owner sees "A campaign effect could not be applied (Unsupported semantic
operation.)". Non-owner Sheets ignore it.
For the live named-modifier v2 path only, the server checks the current session, active campaign membership/role,
and active target again after asynchronous redaction. PostgreSQL holds shared locks in account, session, campaign,
membership, then character order through the synchronous socket send, preventing a concurrent role change,
member removal, session revocation, or target lifecycle update from committing between authorization and
delivery. The send callback performs no asynchronous work while these locks are held; other event families keep
their existing fanout behavior.

### Character semantic-operation lifecycle

The Character Sheet allowlist is:

- `character.operation.proposed`;
- `character.operation.source_cost_consumed`;
- `character.operation.applied`;
- `character.operation.rejected`;
- `character.operation.cancelled`;
- `character.operation.expired`;
- `character.operation.failed`.

An applied event targets the character aggregate. Its `aggregateRevision` equals
`payload.resultingCharacterRevision`; the payload is
`{operation:{operationId,kind,version:1,targetCharacterId,arguments},resultingCharacterRevision}`. Proposal
and non-applied terminal events target the semantic-operation aggregate and route through
`payload.operationId` plus `payload.targetCharacterId`. There is no `character.operation.accepted` event:
target-owner acceptance emits `character.operation.applied`.

Lifecycle events use `explicit_accounts` for proposer and target owner; DM/co-DM inclusion follows the normal
visibility policy. Multi-recipient payloads contain only the frozen display snapshots and closed,
non-enumerating reason specified by the event catalog. They contain no source character id, canonical
field/path, effective delta, hidden eligibility/resource truth, or raw actor id inside the payload.

## Limits and close behavior

- Fastify WebSocket max payload: 16 KB.
- Realtime handler independently closes oversized messages with code 1009.
- More than 20 messages in one second closes with 1008.
- Expired/revoked session closes with 1008.
- Removed membership closes with 1008.
- Revoking the current session through logout closes matching sockets immediately.
- Missed heartbeat closes the underlying socket; server shutdown closes with 1001.

Shutdown sends code 1001 during the WebSocket plugin's pre-close phase, waits up to one second for close
handshakes, then terminates stragglers before the HTTP server and database pool exit.

Session and membership are rechecked:

- on each client message;
- before each event fanout;
- during each presence broadcast.

## Visibility

| Visibility | Recipient |
|---|---|
| `all_members` | every active campaign member |
| `dm_only` | DM and co-DM |
| `actor_and_dm` | actor plus DM/co-DM |
| `explicit_accounts` | listed accounts plus DM/co-DM |

Visibility is enforced during both database replay and live fanout. The client cannot widen it.

## Ordering and delivery

Each campaign has a monotonically allocated `sequence`.

1. Canonical transaction inserts event and outbox row.
2. Dispatcher claims up to 100 available rows with a claim token.
3. Claimed rows are explicitly sorted by campaign sequence before processing; SQL return order is not trusted.
4. If one campaign event fails, later claimed events for that campaign are marked failed rather than
   overtaking it.
5. Success marks the row published.
6. Failure clears claim and schedules retry after one second.
7. Stale publishing claims are reclaimable.

WebSocket delivery is at-least-once in the presence of process/network failure. Clients deduplicate by event
id (falling back to sequence/type) and track the highest sequence. Character Sheet semantic consumers also
deduplicate each lifecycle state by `type + operationId`, while allowing distinct states for the same
operation to pass in order.

`rules.activated` invalidates the effective campaign-rule decision. Character Sheet and DM Screen clients fetch
the current context, generation-fence the response, replace the prior decision, and then recompute their transient
settings projection. An older response cannot overwrite a later activation, and a blocked decision clears the
projection rather than preserving stale rule effects.

### Semantic character operations

The lifecycle allowlist is:

- `character.operation.proposed`;
- `character.operation.applied`;
- `character.operation.rejected`;
- `character.operation.cancelled`;
- `character.operation.expired`.

Every lifecycle event includes a stable `operationId`; protocol-4 cost-bearing proposal/terminal events
intentionally omit canonical source/target character ids. They aggregate on the semantic operation and use
`explicit_accounts` for proposer plus target owner; existing visibility policy also includes DM/co-DM. The target
sheet refetches its owner-only pending projection when this minimized event arrives. Terminal payloads expose
only `reason:"unavailable"` plus immutable safe target/effect display snapshots. Distinct-character acceptance
emits a source-owner/DM-only `source` leg followed by a target `applied` leg; self-target emits one `combined` leg.

```json
{
  "leg": "target",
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

Direct DM/co-DM application emits `character.operation.applied` and the separate metadata-only
`character.projection.invalidated`. `operationWatermark` is the latest applied-operation campaign sequence
already reflected by owner/DM canonical truth. It does not suppress delivery: events at/below the watermark
still arrive for history and dirty-local reconciliation, while a clean fetched base does not apply them twice.
Because event sequences are campaign-local, moving a character to another campaign or detaching it resets the
watermark to zero before that character is exposed in the new campaign context.

If a valid direct operation leaves canonical character JSON unchanged, the applied payload additionally carries
`"changed": false`. Migration 0005 still requires a unique applied character revision, so the operation advances
a revision-only ordering point and the watermark, but emits no projection invalidation. The owner client still
processes the operation in order because it may transform dirty local state; when the live bytes are unchanged it
advances coverage without adopting or rendering and shows one no-change notice.

Protocol-4 Character Sheet clients deduplicate by `operationId/source`, `operationId/target`, or
`operationId/combined`. The source leg carries the closed source-cost descriptor only to the source owner and
DM/co-DM; the target leg never exposes source resource ids or values.

## Client resync algorithm

`HubRealtimeClient`:

1. reconnects with bounded exponential backoff;
2. fences every socket generation so messages, timers, and closes from replaced sockets are inert;
3. sends resync from last accepted sequence;
4. buffers live events while resync is in progress;
5. applies the cursor baseline and emits `cursor` with `characterRefs` for the first baseline of a socket and
   afterwards only when the stable fingerprint of cursor, campaign, membership and sorted character refs changed;
6. pages replay in batches of 500 without advancing past an unread sequence range;
7. applies replay events;
8. suppresses cursor-covered historical state events;
9. applies buffered events in order;
10. emits current presence/events to page consumers;
11. announces `live` only on a transition into `live`, and emits `resynced`
    `{isBaseline, isCursorChanged, lastSequence}` after every completed resync, including no-change ticks.

### Refresh churn contract

The 10-second periodic resync is a gap-safety net, not a refresh clock. Release M re-emitted `cursor` and `live`
on every tick, and every consumer answered with a full fan-out of authorization-scoped reads and a rebuild, so a
quiet four-hour session produced hundreds of snapshot, party-inventory, transfer, action and projection reads and
constantly interrupted players. Consumers now follow these rules:

- `resynced` is a retry clock only. Flag-guarded recovery work may run on it, and only while its failure or
  pending flag is set: a failed DM read-only refetch, a blocked rules or context refresh, a pending or failed
  authoritative reconcile, a failed Roll History, pending-effects, outgoing-targeting or Party Inventory read, a
  targeting draft awaiting authoritative reconciliation, a pending campaign-context retry or failed projection
  refetch on the DM Screen, and a failed Campaign page live refresh. It never implies new data and must not
  start a fan-out. A retried reconcile that fails again keeps the error indicator but does not re-toast.
- Missed events are replayed as ordinary events, so each consumer refetches only the resource those events
  affect: one in-flight read plus one trailing read per resource. A real reconnect (a transition out of and back
  into `live`) and, on the Campaign page, a cursor whose sequence is ahead of the last refreshed sequence still
  refresh the full view.
- Fetched payloads are compared by a stable fingerprint before rendering. An unchanged payload does not rebuild
  the DOM, does not show a loading state once data is visible, and does not announce through a live region.
- The Character Sheet no longer refetches outgoing or pending actions on every window `focus` or
  `visibilitychange` while realtime is live. That refetch remains the fallback while realtime is not live, after
  a failed load, and while a targeting draft awaits authoritative reconciliation. A failed outgoing read is the
  only message a refresh clears. The explanation of a refused or definitively rejected request (for example an
  unprepared Healing Word or Mass Healing Word) is not a load failure. It stays visible through these refreshes,
  `targetingRevalidate` and focus, until the player sends another request or targeting is suspended or reset.
- A campaign-scope `character.projection.invalidated` follows every character write in the campaign, including
  the viewer's own autosave. On the Character Sheet it is only a metadata-only refetch cue. It does not reload
  campaign rules or context. The server sends the same metadata-free shape (`payload: {}`, ADR 0011) for a
  peer's sharing-policy change, so the client cannot tell a peer's autosave from a revocation and does not try
  to: no cause or other field is added to the wire event, and no protocol or capability version changes. Any
  campaign-scope invalidation that is not this device's own echo emits `targetingRevalidate`. Peer targeting
  bumps its read fence (so earlier target reads are discarded) and, only while the target picker is open or a
  draft shows a target name, re-reads its authorized targets. If the re-read still shows every picker target and
  draft target identically (same character, name, `targetRef` and self flag; a newly visible extra target reveals
  nothing already on screen and is ignored) the picker stays open with its selection; if any shown target was
  removed or changed, or the re-read fails, the picker closes and draft names are concealed
  (`concealProjections()`), without suspending targeting authority. A pick made while that re-read is in flight
  is held until it settles. Party Inventory similarly refetches quietly and verifies its authorization keys
  (projection `id`/`kind`/`projectionRevision`/visible name plus roster `characterId`/`targetRef`/
  `ownerMembershipId`, taken from the `/snapshot` its view was built from) through a separate
  `/character-projections` read that its held stash reads cannot delay; if any key is missing from that read, or
  the read fails or is superseded four times, the panel hides and rechecks exactly as a character-scope
  invalidation does. Keys only present in the new read (a newly visible character) do not conceal. A foreign cue
  that supersedes an in-flight party read makes the refresh re-read rather than report failure, so a just
  acknowledged transfer is not shown as unrefreshed. Each foreign cue therefore costs at most one
  `/character-projections` read per verifying view (Party Inventory, plus an open picker); the two are not shared,
  because joining a read that started before the cue would accept pre-cue data as verification. A peer's sharing-policy change bumps that peer's `projectionRevision`, so
  it always conceals; an ordinary write does not. The residual exposure is one re-read round trip during which
  an already-rendered, already-authorized view stays visible; the server still re-authorizes every target and
  transfer on submit. A peer renaming its character also changes a key and briefly conceals. An own
  echo is device-scoped: same actor account *and* this page holds a fresh, unsuperseded editor lease for the open
  character (`HubHttpCharacterRepository.isLocalCharacterWriter`). A same-account second device or tab without
  that lease treats the write as foreign and reconciles. Own echoes are ignored entirely. Character-scope
  invalidations, sharing-policy cursor changes, rules and brew activation, role changes and lifecycle events
  still conceal synchronously and refetch.
- A successful autosave adopts the canonical response without reloading or re-rendering the sheet when it
  differs from the submitted document only in client-derived fields the server does not persist (item type
  aliases such as `typeCode`, `armor` and `shield`, empty upgrade/gem arrays, and top-level `carry`). Both sides
  are compared after the same normalization; a real server-side difference still reloads and re-renders.
- `test/e2e/hub/sheet-refresh-churn.spec.ts` is the real-stack guard: three idle resync ticks and the owner's own
  autosaves cost no campaign reads and no sheet re-render; a peer's write costs at most one background stash
  refetch per received stash cue, one authorization check per verifying view and cue, and one coalesced
  own-document reconcile, without moving focus, drafts, open
  disclosures, scroll position or flashing a loading notice; and a peer's autosave keeps an open peer-target
  picker open with its keyboard selection, which can then still be submitted.

Campaign roster consumers coalesce repeated `character.projection.invalidated` events and perform one
authorization-scoped HTTP fetch. The response **replaces** the previous projection rather than merging with
it, so a field an owner has just stopped sharing cannot survive from an older, broader response. Responses are
also request-sequence and attachment-generation fenced; an older or detached request cannot overwrite a newer
authorized projection. An editable
owner Character Sheet instead subscribes only after authenticated campaign activation and canonical character
load. `CharacterSheetRealtimeCoordinator` filters the open character, serializes projection invalidations and
semantic lifecycle events behind repository saves, and emits ephemeral callbacks. Targeted `xp.granted` and
`item.granted` events also produce an event-id-deduplicated `recipientNotice` callback containing only the
whitelisted amount/resulting XP/reason or item name/source/quantity/reason. XP schedules an authoritative
owner-document reconciliation outside the active delivery callback; item awards retain the Party Inventory
reconciliation signal. Neither notice carries entry ids, item bodies/metadata, account identity, arbitrary JSON,
or private character state. The coordinator itself does not fetch or mutate the owner document. The Character
Sheet page consumes a projection invalidation by asking
the repository to refetch canonical truth and perform an accepted-base/live-state three-way rebase. Disjoint
offline recovery drafts are retried after reconnect; overlapping paths open the explicit local/server recovery
dialog and remain unsaved until the player chooses. Client save timestamps do not participate in overlap
detection, and `Use Local` retains the actual local candidate rather than the server-biased inventory recovery
candidate, except for server-owned inventory and XP paths. A missing canonical ref or matching remote archive/move
event queues teardown behind already-accepted delivery. Cursor revision changes schedule this refetch
after the repository's ordered replay queue, unless the repository has already accepted exactly that revision and
has no pending recovery or resync for the character, because one reconnect window can contain both semantic operations
and ordinary document changes; operation coverage prevents the semantic leg from being applied twice.
Snapshot-covered replay rows are suppressed only for the initial baseline. Events received live after the
socket subscribed remain live even when the completing cursor advances through the same batch; replay/live
duplicates are emitted once, so a concurrent award or rules activation cannot converge state while silently
losing its semantic notification. Unseen award events recovered by periodic resync or reconnect also reach this
notice path. Persisted `pagehide` suspends the socket and persisted `pageshow` resumes the same client, sequence
cursor, partial replay chain, buffered live events, and in-memory dedupe state.

Snapshot-covered event types are suppressed only when at/before the snapshot sequence. Semantic lifecycle
events are not discarded solely because they are at/below `operationWatermark`; durable roll/operation history
may still replay because it is not fully represented by current state.
Character Sheet read-only projections additionally treat the cursor membership as the current authority
baseline: a current non-DM role ends the private surface immediately, while replayed role changes at or below the
cursor sequence cannot override a later DM/co-DM promotion. A newer live demotion still ends the surface. An
invalid authority cursor is reported through the existing realtime unavailable/delivery-error path rather than
being interpreted as a valid sequence-zero baseline.

Campaign Overview may retain its last authorized rendering while connectivity alone is unknown. Once a cursor or
newer live event confirms a role change, however, it synchronously destroys the retained campaign surfaces and
closes realtime even when an offline warning has already marked reload as required. That flag suppresses only
duplicate navigation; it never suppresses privacy teardown.

## Protocol evolution

- Header/query version mismatch fails closed.
- Old clients must not submit writes under a new incompatible protocol.
- Additive server messages still require clients to ignore unknown types safely or a protocol bump.
- Any shape/visibility/order change updates this document, event catalog, route tests, client tests, and
  `HUB_PROTOCOL_VERSION`.

The `spell.used` event, optional PATCH descriptor, backward HTTP history cursor, and local recipient-notice
projection are additive protocol-v4 behavior. They neither change a pre-existing event payload nor alter forward
replay ordering/cursors, so they require no database migration or protocol bump.
