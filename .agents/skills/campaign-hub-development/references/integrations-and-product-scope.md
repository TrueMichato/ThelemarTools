# Integrations and product scope

## Active campaign context

The stored selection is an account-bound, device-local preference hint, not authorization.

Precedence is resource-pinned campaign, explicit URL, stored selection, then local mode. `?local=1` is an
explicit local route. Character Sheet and DM Screen resources stay pinned while open; another tab may update
the future default but must not silently rebind the current character or workspace.

Teardown is ordered:

1. advance generation and cancel pending work;
2. stop realtime;
3. remove projections/private state;
4. clear campaign rules;
5. clear temporary campaign brew;
6. activate the next verified context.

Never expose old private state under a new context. Primary sources:
`docs/hub/active-campaign-context.md`, ADR 0013, and the `hub-active-campaign-*` modules.

## Character Sheet

- Repository selection is explicit; local/signed-out sheets retain existing local persistence.
- Local-to-campaign is a non-destructive copy. Save local first and do not add Hub ownership metadata to local
  JSON.
- Clone creates an independent character. Move preserves identity, requires compatibility review, saves first,
  releases only this browser's lease, and is idempotent. Another device's lease blocks the move.
- Character-scoped async workflows revalidate their captured character after every await and before lease,
  realtime, reconciliation, feedback, or navigation side effects; a stale completion never acts on a replacement.
- Campaign rules/brew are runtime overlays and serialization strips them.
- Cloud writes, semantic reconciliation, party inventory, and peer targeting must go through the HTTP repository
  mutation queue; do not mutate two authoritative documents in the browser.
- Route-only Campaign -> Local -> Return, Back/Forward and fresh-tab checks must not acquire a new cloud lease
  or PATCH, nor advance canonical revision or create patch receipt/event rows. Compare an observer's authorized
  server state, not only unchanged DOM. Load-time derived-modifier repair and JSON-wire normalization have caused
  real no-edit writes; inspect accepted-versus-live dirty tracking and late repair callbacks before suppressing
  saves. Keep genuine user edits and pending recovery intact. Back/Forward reload is not proof of BFCache.
- Staged character operations must isolate state, module/page delegates, saves, roll logs, renders and deferred
  callbacks until final scope approval. Rebinding only `_state` can leave a captured live save or callback
  mutating a replacement character. Commit/adopt coherently, then bind live-owned feedback; a post-commit paint
  failure must not masquerade as a rolled-back server mutation.

Primary seams: `js/charactersheet/charactersheet.js`, `charactersheet-campaign.js`,
`charactersheet-party-inventory.js`, `charactersheet-peer-targeting.js`, and
`js/hub/hub-http-character-repository.js`.

When changing Character Sheet internals, also use `charactersheet-development` and its instruction file.

## DM Screen

- Only active DM/co-DM membership may load a campaign workspace.
- One private Board blob belongs to one membership and uses the same revision/lease/fencing model.
- Live Party Tracker projections are read-only and stay outside serialized Board state.
- Shared stash detail is not copied into the Board; only the authorized in-memory summary is exposed.
- Access loss first fences saves and conceals projections/private workspace state, then clears rules/brew.
- DM truth uses one `dm_readonly` mode across native and custom keyboard controls, including late renders. Capture
  guards cover context-menu/drag/long-press entry, and body-portaled spell, attack, ability, and mobile callbacks
  recheck access before acting. Manual sticky-note movement is character/load/access-fenced, and every
  Character Sheet-owned synchronous, asynchronous, and `InputUiUtil` modal is synchronously concealed and closed
  on character or authority transition; stale controls/callbacks cannot mutate the replacement projection. Export
  and Print remain reachable through More; recipient notices remain owner-only while invalidations stay live.
- Projection invalidations are payload-free campaign control events sent explicitly to active accounts currently
  authorized for any projected field. Policy changes use the old/new audience union; ordinary mutations use the
  current audience. Identity-hidden peers therefore still refetch shared HP/conditions without receiving character
  identity in the event.
- Journey Tracker consumes the existing Party Tracker projection and remains system-neutral.

Primary seams: `js/dmscreen/dmscreen-hub-controller.js`, `js/dmscreen.js`,
`js/dmscreen/partytracker/`, and Hub DM/Party Tracker tests. Also use `dmscreen-development`.

## Rules, content and identity

- Rules versions are immutable. Publish a new version or activate an earlier version; never rewrite history.
- Current enforced surfaces: source/species/edition admission/deltas and carry/encumbrance.
- Current advisory non-content settings: TGTT enabled, exhaustion, jumping, Linguistics bonus, critical rolls.
  Since D0-F9 a schema-v2 campaign PATCH that changes a governed field (exhaustion, languages, those settings,
  the rule-created Linguistics skill) must name the active rules version (`assertCampaignRuleGovernedWriteFence`,
  both stores; `POLICY_VERSION_STALE` otherwise). It checks identity, not values, so the rules stay advisory; do
  not add a server exhaustion range check without reading the matrix's D0-F9 section.
- Existing disallowed content is grandfathered and reported; it is not silently rewritten or deleted.
- Browser filters explain policy. The server repeats admission/delta checks under the active immutable policy
  identity inside the authoritative transaction.
- Campaign brew augments only the current campaign. Personal brew can narrow availability but cannot widen
  campaign policy, and campaign brew never persists as personal brew.
- Identity authority is `(provider, immutable subject)`. Never link or merge by email, username, login, or
  display name.

Primary sources: ADR 0003, ADR 0014, ADR 0015, `campaign-rule-enforcement.md`, rules/content authority modules,
and policy parity/mutation tests.

Use `5etools-data` when entity/source/edition/brew semantics are part of the change.

## Lifecycle product code versus live operations

Route by the artifact and authority boundary, not by lifecycle keywords:

- Product implementation and review belongs to `campaign-hub-development`: account-deletion request/cancel and
  purge authority, member-removal transactions, ownership transfer or a future supported recovery feature,
  route schemas, both stores, Hub UI/API client, realtime closure, audit/event/outbox/receipt behavior, and tests.
- Live execution and operator review belongs to `campaign-hub-operations`: running the bounded due-account purge,
  verifying a live member-removal incident, or performing an explicitly authorized one-off ownership recovery
  under the current runbook.

Normal ownership transfer is an audited product command. The current private V1 service has no unaudited
operator override; exceptional incapacitated-owner recovery is a reviewed one-off transaction preserving owner/
DM membership, audit, event, and outbox semantics. A recurring recovery need should become an authoritative
product feature rather than an accumulating runbook shortcut.

Primary sources: `docs/hub/runbooks/account-deletion.md`, `member-removal.md`,
`campaign-ownership-recovery.md`, `server/src/app.js`, both stores, `js/hub/hub-page.js`,
`js/hub/hub-api-client.js`, and the lifecycle administration/API/projection tests.

## Inventory, awards and targeting

- Transfers use authoritative escrow. Reservation removes the source; terminal accept writes the target, while
  reject/cancel restores the source exactly once.
- Whole-item transfer refuses Character Sheet-linked/equipped/attuned/container state that cannot move safely.
- Atomic DM awards apply one ordered batch to 1-50 unique targets. Every target and optional stash debit commits,
  or none do.
- Browser-supplied items are bounded safe summaries; a stash award supplies the authoritative entry id.
- Carry preview is advisory and privacy-shaped (`known`, `lower_bound`, `unavailable`, `policy_blocked`), never
  invented from hidden fields.
- Determine supported targeting from current registry/shared definitions and rollout evidence. Cure Wounds,
  HW/MHW and XPHB Lay on Hands have different consent, no-op and resource boundaries; code presence does not
  establish review completion, deployment or campaign enrollment.
- Use the approved fixed candidate set, independent consent and atomic selected-subset finalization for
  multi-target flows; do not add targets after consent or infer target state from private no-ops.
- Pact slots, arbitrary effects, metamagic/component changes and NPC/monster authority are not implied by an
  existing template. Unsupported inputs fail closed. Read
  [Semantic and reconnect review](./semantic-and-reconnect-review.md) before widening template admission,
  acquisition/resource links, rules adjudication or singular-versus-multi-target no-op behavior.

Primary sources: `docs/hub/domain-model.md`, ADR 0016, ADR 0017, `hub-inventory-contract.js`,
`hub-item-award.js`, `hub-source-costs.js`, and the relevant store/reconciliation/E2E tests.
