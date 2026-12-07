# Campaign Hub security model

> **Status:** Implemented private-V1 controls; managed deployment review pending
> **Last updated:** 2026-10-12
> **Owner:** Campaign Hub maintainers

## Trust boundaries

- Browsers and all client-supplied JSON are untrusted.
- The same-origin BFF authenticates the httpOnly session cookie and authorizes every HTTP/WebSocket action.
- PostgreSQL is canonical; client snapshots never overwrite state without revision and fencing checks.
- Campaign homebrew is DM-authored but still untrusted content.

### Protocol-7 named-modifier compatibility

Protocol 7 is required only for the new direct named-modifier v2 family. Protocol 6 continues to serve its
existing protocol-6 operations and unrelated routes. The named-modifier capability is
`character.named_modifier_actions.v2`; advertising it does not establish migration application, predecessor
binary compatibility, or operator approval. Current authorization and audience shaping precede compatibility
errors, so event/history existence is not exposed to an unauthorized viewer. Authorized protocol-6 readers are
rejected with an actionable update-required response for affected document/history/replay paths and receive an
explicit update-required WebSocket control. Accepted no-op operations are fenced as well as changed operations,
and a stale protocol-6 owner write cannot erase a v2 canonical effect. PostgreSQL named-modifier live fanout
rechecks account/session, campaign, active membership/role, and active character immediately before sending,
holding shared locks in account, session, campaign, membership, then character order through that synchronous send;
role-change, member-removal, session-revocation, and target lifecycle writers cannot commit in the check-to-send
gap. This narrow fence does not change other event families. Curated `effect_group.apply/remove` (ADR 0023
amendment) are in the same protocol-7 family through one shared predicate and follow the same fences. Their
contents are expanded server-side from a closed, versioned table; a client cannot submit modifier contents, and
a stored row that differs from a fresh expansion fails closed. Linked members cannot be edited or removed
individually, and a version-1 marker removal that would orphan them is rejected. Curated spell groups (Bless,
Shield of Faith, Aid with a closed spell level) and the DM-direct `hp.temp_grant` (integer 1–200, max-of) are
in the same family, DM/co-DM only, and an apply that would re-derive a hand-entered maximum fails closed.
The r18 counter-pack kinds (`hp.temp_set`, `inspiration.set`, `exhaustion.adjust`, `resource.spend/restore`,
`pact_slot.spend/restore`, `hit_dice.spend/restore`, `death_save.set`) are also DM/co-DM-only, protocol-7 and
frozen by exact 0016 argument checks. BFF admission is dark by default (`HUB_DM_TYPED_ACTIONS_ENABLED`, exactly
`true` only; hard-pinned off in r18, from the host `.env.hub` since r19 (set `true` in production since 2026-12-05),
never from the invoking shell, and always off on a qualified fallback): a
counter request gets the same non-enumerating `400 INVALID_REQUEST` as an unknown kind before any role or state
check. A missing or ambiguous resource binding and a malformed pool return one bounded `409
OPERATION_STATE_INVALID`, without saying which predicate failed. Owner notices name only the DM's arguments,
not binding ids or the resulting values. Spending hit dice never changes hit points.

### Owner Roll History

The protocol-5 `character.roll_history.v1` read requires current active membership/account and ownership
of the campaign-bound character. Peer visibility and DM inspection do not grant access. Existing event
audiences still apply, and DM-authored rolls about another owner's character are excluded. Filtering happens
before the bounded latest-200 selection; the query never scans forward campaign replay to infer absence.
Only the actor sees new-event command correlation, and selected detail fields are bounded in the
PostgreSQL projection before transmission to the application. Recovery is scoped to account, campaign,
and character; access loss conceals history, clears scoped recovery, and fences delayed responses.
No history read writes a document, lease, receipt, audit, event, or outbox row. Statement/lock budget
exhaustion is an explicit 503, not hidden missing history. This capability is deployed in r11f at
`4578c8671a7b05066fb9a19411cb8a31cdd753ef`; publication/deployment evidence is recorded in
[the testing guide](testing.md#r11f-publication-and-deployment-evidence), separately from physical acceptance.

## Controls implemented

- OAuth authorization uses a validated concrete-route provider registry, PKCE according to adapter capability,
  signed browser correlation, hash-only expiring state, atomic one-time transaction consumption, exact redirect
  binding, invite-gated first-account admission, and same-origin return paths.
- Existing identities sign in by immutable `(provider, subject)`. Unknown identities are not admitted by provider
  subject: they require ADR 0018's valid five-minute campaign-invite context and the default-off new-account
  admission switch.
- The raw invite is sent once in a same-origin POST body. A random server-side context is bound to one provider,
  OAuth transaction, transaction-specific signed correlation cookie, redirect, and state. It never enters `returnTo`, OAuth
  state, cookies, referrers, logs, or browser history.
- Each concurrent start has its own cookie name and state-selected transaction, so two empty-jar starts survive
  the browser's final merged cookie jar. Failed, cancelled, or abandoned navigation may rotate a separate
  hash-only opaque retry handle into a new same-provider context only when the old transaction cookie is present;
  the original context is never rebound.
- Authentication authority is `(provider, immutable subject)`. Email and mutable profile fields are discarded
  before store lookup and cannot link, admit, merge, or select an account.
- Authorization codes and provider access/refresh tokens are never persisted. The callback-local access token is
  discarded after identity lookup; consumed state, PKCE verifier, and nonce values are cleared immediately.
- Provider HTTP uses fixed HTTPS endpoints, rejects redirects, times out after five seconds, and caps decoded
  token/profile JSON at 32 KiB and Google JWKS at 64 KiB. Google accepts only RS256 tokens with either official
  issuer, `accounts.google.com` or `https://accounts.google.com`, for the configured audience, with bounded
  `exp`/`iat`, exact nonce, and opaque `sub`; Discord retains its decimal snowflake as text.
- A failed or misconfigured adapter exposes only bounded provider status/error codes and cannot disable a healthy
  sibling. No upstream body, token, profile, subject, or credential is logged or returned.
- Sessions use random tokens stored only as SHA-256 hashes; successful reauthentication revokes the prior
  browser session. New sessions record same-account external-identity provenance without changing campaign
  authorization.
- Reauthentication starts only as an authenticated exact-Origin/CSRF/current-protocol mutation. Its OAuth
  transaction is bound to the current account, current session, operation, and concrete provider. The callback
  accepts only an identity already linked to that account, rotates the session, closes the old socket, records
  the exact identity provenance, and timestamps freshness at commit.
- The browser's reauthentication success marker is presentation-only. A provider-link retry hint is accepted
  only from short-lived same-origin `sessionStorage`, then revalidated against current available provider
  metadata and the caller's current linked identities; a crafted callback query cannot initiate linking.
- Memory and PostgreSQL revalidate transaction expiry, initiating session, account status, provider, and
  identity/account binding after awaited work and immediately before rotation. Account deletion/cancellation
  uses the same commit-time freshness rule even while creator-entitlement enforcement is disabled.
- Deletion-pending sessions may start only the reauthentication flow needed for export/cancellation. Successful
  deletion request revokes the current session, so the browser returns to sign-in rather than leaving unusable
  account controls visible.
- Account identity linking is default-off behind `account.identity_linking.v1`. Link intent creation requires
  exact Origin, CSRF, current protocol, idempotency, an active account, and commit-time fresh reauthentication.
  A link callback cannot call invite admission or create an account; cross-account ownership returns only
  `IDENTITY_ALREADY_LINKED`.
- Unlinking requires commit-time fresh reauthentication through a different linked identity, preserves at least
  one identity and one configured retention-provider identity, rotates the current session, revokes every prior
  account session and lease in the same transaction, and closes their sockets after commit. Identity audits
  contain only provider slug plus opaque Hub identity id.
- Provider-label disclosure is a separate per-campaign-member preference, false by default, and uses a fresh
  current-protocol self-consent command bound to an opaque membership-lifetime context. Only active campaigns'
  current DM/co-DM roster projections can contain fixed registry labels for opted-in active members. The
  projection reads provider slugs internally and emits labels only; non-DMs receive the unchanged roster shape,
  and opt-out/no-link states have no marker or count. Consent has a minimal administrative audit with no
  setting value or identity data and no campaign event/outbox; identity changes also produce no campaign
  history. Generic roster invalidation is DM/co-DM-only, unsequenced and payload-free. Browser concealment,
  transaction races, mixed-version behavior and real-stack parity remain unverified in this branch.
- The replacement credential for link/unlink is deterministic under the server cookie secret and exact command
  identity, but is never stored or returned outside the secure session cookie. A bounded consumed-link receipt
  or exact revoked-session/idempotency/CSRF proof can recover a lost success response without rerunning the
  mutation; ordinary revoked sessions cannot use this path.
- `campaign:create` and `platform:operate` are internal-account entitlements. Provider subject, email, handle,
  login, display name, and campaign membership role are never creator/operator authority. Sensitive store
  transactions recheck the <=5 minute freshness window and last-operator invariant under locks.
- Invite tokens are cryptographically pseudorandom under an independent versioned key ring. Derivation is bound
  to actor, campaign, idempotency key, and normalized request hash. The invite table and command receipt store no
  raw token. Exact replay tries the current key then at most three retained prior keys and returns a token only
  when its hash matches the stored invite hash; otherwise it fails closed. Invite-context and OAuth transaction
  row data are excluded from backups.
- First access commits account, identity, session, membership, invite use, account/invite audit, membership event,
  and outbox atomically. Provider failure, cancellation, expiry, revocation, exhaustion, replay, a lost max-use
  race, or session-write failure commits none of them.
- Mutations require exact Origin, CSRF HMAC, protocol version, payload schema, role permission, and
  idempotency key. Reads whose response is an authorization envelope also require the protocol version, so an
  older client is told to update rather than silently misreading a newer shape.
- Operator routes are hidden from non-operators with route-equivalent 404 responses. Entitlement changes are
  account-audit-only and never emit campaign domain events or outbox rows. Exact idempotent replays and already
  active/revoked no-ops do not duplicate audit.
- Character reads cross the trust boundary through one server-owned projector
  ([ADR 0011](adr/0011-authorization-scoped-character-projections.md)). Peer values are derived into a typed,
  closed catalog rather than copied from the document, so a new document field cannot become shared by
  accident. A policy that fails validation fails closed and is indistinguishable from `private`; the server
  never falls back to a more permissive preset.
- Projection invalidation events are metadata-only. The durable event, outbox, live fanout, replay and resync
  paths carry no character field, patch, path, amount, field name, display text or name snapshot; logging and
  metrics record projection kind, revisions and failure code only.
- No shared (`all_members`) event payload carries a canonical character name or an owner association. A durable
  event cannot be rewritten, so a name captured in one would survive an owner later choosing a narrower policy;
  shared activity derives its labels from the current peer-visible projection instead. Name snapshots remain on
  targeted events, whose audience is already authorized for that character.
- Spell-use activity is explicit, never inferred from character patches. Its closed payload contains only the
  bounded spell name/source, spell and slot levels, and a cast-mode enum; it excludes spell text, targets,
  component selections, slot totals, resource names/values, document paths, and arbitrary JSON.
- Character recovery never blindly replays that one-shot activity after the server's idempotency evidence may
  have expired. The browser persists an immutable 23-hour activity deadline with the exact command; expiry or
  missing deadline proof quarantines the complete queue behind export/use-server resolution. Canonical document
  equality never suppresses activity after revision conflict because the server checks receipts before revision.
- A poisoned PATCH for a character the server confirms no longer exists cannot silently retain or resurrect its
  private local live state. Resolution exports the complete queue first, then conceals the inaccessible character
  under a fresh local identity and clears recovery/reconciliation state; owner-scoped `clientImportId` matching
  and replacement CREATE remain create-only.
- Targeting is authorized on the server, not filtered in the browser. Semantic peers use random target
  references exposed only by an identity-visible profile. Hidden/missing/stale source, target, or eligibility
  fails as `SOURCE_OR_TARGET_UNAVAILABLE` at creation and `PROPOSAL_STALE` at apply, without identifying the
  failed predicate. Transfer targeting retains its non-enumerating not-found behavior.
- Generic semantic `kind`/`arguments` are privileged to DM/co-DM/internal authority. Player effects must resolve
  through a closed server template and explicit target-owner approval, including self-targeting. Protocol-4
  Cure Wounds binds one standard spell slot; the private seed, source-cost binding, resource ids/values, true
  target state, and failed eligibility predicate never enter target/peer projections. Source costs fail closed
  before persistence and are revalidated inside atomic acceptance. Version-1 item and feature adapters require
  one exact stable entry/resource id, canonical content identity plus campaign-brew provenance when applicable,
  and unambiguous persisted mirror linkage; display names alone never authorize a spend. Full quantity removal
  is refused when any wrapper or document linkage makes deletion unsafe.
- Semantic creation/resolution revalidates the authenticated session, active account/campaign/membership/role,
  source/target truth, template policy, and approval authority inside one transaction. Stable command ids are
  actor/body bound, and no unsupported/stale operation can partially mutate character/event/outbox state.
- [ADR 0020](adr/0020-consented-multi-target-operations.md) is the implemented default-off protocol-6 server
  boundary capped at eight fixed targets. It assigns each target leg a unique opaque invitation id,
  records one terminal response per leg,
  exposes each target owner only their request, gives the source only policy-authorized labels and coarse status,
  and gives unrelated users no private workflow data. Finalization accepts only an approved current subset and
  rechecks source, cost, policy, membership, target authorization, targetability, and applicability under one
  stable source-plus-N lock order. No cost is reserved while consent is collected; a selected batch commits one
  cost and every leg or none. A reviewed healing template may mark a full-HP selected leg applied/no-change while
  consuming the single cost; source-visible responses/events/timing cannot identify which target was full.
  DM/co-DM receive bounded workflow projections intentionally for support, abuse moderation, lifecycle diagnosis,
  and audit, but target-owner views never expose a co-target identity or decision. Migration 0010 is reserved for
  A2 source-cost binding identity; migration 0011 and protocol 6 are required before multi-target
  capability enablement, and every protocol 3/4/5 create/respond/finalize/cancel/read/
  WebSocket/resync/replay surface fails closed. Transactional source/account/campaign/target-owner caps plus
  route-level 429 throttles and oldest-pending cursor pagination bound abuse without revealing private target
  state. Wave A3 deliberately ships no production template or full Character Sheet multi-target UI.
  Source-visible target-applied projections also replace the character aggregate id/revision envelope with the
  semantic operation id and null revision, so a null no-op revision cannot be distinguished from a changed
  target or used to recover canonical target identity.
- Multi-target recovery exposes an existing opaque target ref only to the currently authorized pinned owner of
  that exact leg, for equality against fresh owner truth. Source, DM-only, co-target, and unrelated projections
  do not receive it. Current sharing/lifecycle truth re-shapes proposal labels and replay; immutable snapshots
  never restore a hidden canonical name. Inbox/outgoing membership reads are transactionally fenced against
  concurrent access loss.
- Exact command replay is reauthorized against current operation participation or current DM/co-DM authority and
  reprojects the stored historical command outcome through the current audience/privacy mask without changing
  the receipt, command, event, or leg identities. Later workflow commands never replace the original outcome.
  Withdrawn authority receives not-found rather than a stale privileged response.
- Party-stash award recovery uses a separate actor-only bounded event. It carries command correlation and the
  resolved item summary needed to identify the committed command, but never the full authoritative inventory
  document or recipient roster. A missing recovery event is treated as an unknown outcome; clients must not
  mint a replacement command merely because the event search found no result, and exact receipt replay remains
  subject to current DM/co-DM authorization after any receipt-lock wait.
- ADR 0021 self-service withdrawals (default off; shipped in r15, deployed in r18, operator switch enabled in production 2026-12-04; per-campaign DM opt-in) are fail-closed on the separately advertised
  `party_stash.self_service_withdraw.v1` capability, the campaign's current opted-in policy and an explicit
  intent bound with the policy pin into the idempotency body. Authority is rechecked inside the store
  transaction (Memory after its asynchronous content admission); membership is checked before any stored
  receipt or body mismatch is disclosed. The table record `party_inventory.withdrawn` carries only item names
  and quantities; the destination id, character identity, carry/HP and private metadata stay in the existing
  audience-scoped transfer events.
- Party-stash award controls are fail-closed on the additive `item_award.party_stash.v1` capability plus
  `itemAwardTargets` version/kind metadata. A compatibility `400` while replaying a retained uncertain stash
  command does not establish nonexecution; the exact body/key remain locked for recovery. Fresh invalid commands
  still receive their normal definitive validation result.
- PostgreSQL participant reads and replay projection acquire the seed-6 campaign advisory lock in shared mode
  before current membership and ascending character shares. Workflow/lifecycle writers use the exclusive form;
  privacy writes do not need it to append their campaign event. Readers hold no campaign row lock. This both
  linearizes parent/targets/finalization detail and breaks the character-policy/detail/member-removal lock cycle
  without catching or retrying deadlocks as success.
- Multi-target retries use the seed-9 command advisory without taking the semantic-command row lock before
  campaign authority. Account purge and bounded terminal-history cleanup take the seed-6 campaign advisory
  exclusively before deleting command or aggregate rows. This prevents command-row/campaign-advisory inversion
  and makes detail versus retention deletion linearize to a complete aggregate or not-found.
- Multi-target proposal caps which cross campaign tenants for the same account use a dedicated seed-10 quota
  advisory-lock namespace. Proposal creation locks the source account and all distinct target-owner accounts in
  ascending UUID order before campaign authority, so two campaigns cannot race past the global
  5-live/source-account or 20-pending/target-owner caps and opposite owner discovery cannot deadlock.
- WebSocket upgrades require same origin, session, active membership, and protocol version.
- Event visibility is enforced server-side (`all_members`, `dm_only`, `actor_and_dm`,
  `explicit_accounts`) before replay or broadcast. Bounded recovery facts such as
  `item.award_committed` receive an additional event-type projector fence: only the
  actor's current DM/co-DM membership may see them; they must not be implemented by
  granting every current DM access. Every PostgreSQL path that projects stored rows (history, forward replay,
  and live outbox publication) passes the stored `event_type` to the projector together with the visibility
  columns, so the fence matches Memory. Hidden rows still advance the raw scanned sequence marker.
- Item-award retries check current DM/co-DM membership before disclosing a stored outcome or a changed-body
  `IDEMPOTENCY_KEY_REUSED`. PostgreSQL keeps receipt-first locking for serialization but defers that disclosure
  until authority passes, so demoted and removed actors get the same bounded error in both stores. Archived
  campaigns admit only exact retries of an existing receipt; deleting campaigns and new keys remain closed.
- Authority precedes replay for every other role-, seat-, or owner-gated receipt-backed command as well (invites,
  member role/removal, DM workspace, campaign archive/ownership transfer, XP grants, character
  create/patch/clone/move, roll log, structured-action create/resolve), so a retained idempotency key is never a
  bearer credential for a receipt, an invite token, or a key-reuse oracle after demotion or removal. Denials reuse
  the fresh path's bounded `404`/`403` codes in both stores; PostgreSQL keeps receipt-first locking and defers
  disclosure until authority passes. Invite redemption alone resolves body mismatch first, because its receipt
  names the joined campaign, then requires still-active membership. Exact retries survive archive; PostgreSQL seat
  predicates exclude the reserved `deleting` status, which no current path sets and Memory does not model.
  Deliberately self-scoped exemptions keep their pinned outcome: `pLeaveCampaign`, `pArchiveCharacter`,
  `pRevokeAccountSession`, `pRevokeOtherSessions`, `pSetProjectionPolicy`, and an ownership-transfer replay by a
  former owner who is still an active member. Evidence: `HubReplayAuthorityOrder.test.js`.
- Multi-target create rejects a non-member (`404 CAMPAIGN_NOT_FOUND`), then a non-player (`403 FORBIDDEN`), before
  the capability gate (`409 CAPABILITY_UNAVAILABLE`) and target-ref discovery in both stores, so neither
  enrollment nor target-ref validity is observable to an outsider (`HubMultiTargetOperations`,
  `HubMultiTargetOperationsPostgres`).
- Campaign-owned semantic event linkage uses campaign-scoped foreign keys; historical operation references
  tolerate later character movement while creation/apply revalidate same-campaign truth.
- Character Sheet realtime subscribes only after signed-session campaign activation and canonical character
  load, then filters again by campaign and target character. It strips actor/visibility envelope fields from
  semantic callback values and never logs, persists, or caches lifecycle payloads.
- Socket and subscription generations are both fenced. Access-loss code 1008, character/campaign changes,
  detach, logout, remote archive/move, and non-persisted page hide invalidate queued callbacks before
  they can reach a reopened sheet. BFCache suspension resumes only the same in-memory client generation.
- XP/item recipient notices are derived only after server-side event authorization, deduplicated by event id,
  and reduced again to bounded display fields. Toasts receive text-only DOM content. XP reconciliation refetches
  owner truth; item reconciliation remains on the established inventory path.
- Projection invalidation remains metadata-only on the owner sheet: this layer performs no projection fetch,
  document replacement, operation application, save, render, or generic conflict fallback.
- Character and DM-workspace writes require aggregate revision plus a monotonic lease epoch.
- Inventory transfers reserve source value into escrow and lock source/target in deterministic order.
- Campaign archive refuses unresolved escrow and detaches characters without deleting player ownership.
- API/auth responses are `no-store` and include nosniff, frame denial, same-origin referrer, and restrictive
  permissions-policy headers.
- Database connections and queries have bounded timeouts; idle pool errors are handled.
- Structured request logs strip query strings and redact auth/cookie/CSRF/idempotency fields.
- Structured redaction also covers invite token/context field names. Auth request bodies are never logged.
- Metrics require an independent bearer token and expose aggregate bounded labels only.
- Backup archives are authenticated AES-256-GCM ciphertext; keys are separate from archives.
- Provider client identity is fail-closed: only `do-connecting-ip` can be enabled, it cannot be combined with
  `HUB_TRUST_PROXY`, and only one syntactically valid IP is accepted. The same resolved address keys logs,
  HTTP rate limits, and WebSocket context; IPv6 rate-limit keys retain the plugin's `/64` normalization. Under
  ADR 0010 this adapter stays **disabled**: Caddy is the only ingress, so `HUB_TRUST_PROXY` names its fixed
  private address and `X-Forwarded-For` is trusted from that hop alone. It is re-enabled only if a managed
  provider that injects its own header is adopted.

## Deployed in r18: provider-label disclosure

ADR 0022 permits only per-campaign-membership opt-in to fixed provider labels for current DMs/co-DMs. This
does not authorize exposing handles, display names, email, provider subjects/identifiers, identity-row ids,
tokens, credentials, provider status, account security or consent history, peer labels, or character-private
fields to campaign members. Consent defaults false; the current member may change only their own setting.
Changes receive only a minimal administrative audit entry with generic action and actor/campaign/membership
references, never user-visible history or provider details. DM authorization and membership are checked from
current state at projection time, and leave/removal transitions clear consent and rotate the opaque
membership-lifetime context used by outstanding commands.
Opt-out and no linked labels are indistinguishable in the DM roster. The source implements this on the r18
line: the self-only `PUT /api/campaigns/:campaignId/provider-label-consent` route, the own-membership consent
checkbox on the campaign member list, and migration `0015`. It ships in `hub-staging-2026-11-30-r18`, deployed
2026-12-04, which applied `0015`; consent still defaults false, and no live identity configuration changed.

## Content restrictions

Campaign brew is limited to 1 MB and 100 documents. Uploads reject persistent blocklists, unresolved
dependencies, excessive nesting, `wrappedHtml`, dangerous element strings, and event-handler attributes.
The bundle is canonicalized and content-addressed before persistence.

Character documents are limited to 1.5 MB. Existing Character Sheet feature descriptions may contain
renderer-generated HTML, so the authority sanitizes every character mutation with a fixed tag/attribute
allowlist. Scripts, images, inline styles, event handlers, unsafe URL schemes, and unknown elements are
removed or escaped before the canonical document is stored.

This is deliberately stricter than personal/local homebrew. Relaxing it requires a centralized sanitizer or
sandboxed renderer, malicious fixture corpus, and another security review.

## Accepted V1 limitations

- Client-declared rolls are cooperative evidence, not cryptographically authoritative.
- Private V1 has no public moderation/reporting/billing system.
- Direct database access is restricted to the BFF role; browser database SDKs are not used.
- A formal public-service privacy/ToS review remains a gate before semi-public onboarding.
- Core renderer behavior prevents a strict no-inline-script CSP from being the primary content boundary.
- Oracle uses portable encrypted backups rather than provider-native PITR. Scheduled operations, off-machine
  backup, isolated restore, and exact-release rollback evidence remain the V1 host-operations gate.
- Exactly one BFF replica is supported; private V1 accepts application restart/deploy downtime until shared
  realtime fanout exists.
