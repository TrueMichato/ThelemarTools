# ADR 0021: Opted-in self-service party stash withdrawals

Status: Accepted (2026-10-14); implemented, capability default off; shipped in r15, deployed in r18 (2026-12-04) and enabled in production on 2026-12-04 by a same-tag r18 redeploy; each campaign stays on approval until its DM opts in

## Context

GD-FIND-008 requests fewer routine stash approvals, transparent withdrawals and clear custody.
Current player withdrawals are non-debiting `proposed` requests requiring DM approval. Both stores already
implement a separate direct `committed` transfer path that changes both containers atomically for existing
server-authorized callers. This decision extends that architecture; it does not implement or enable it.

The decision owner confirmed:

- self-service applies to all shared stash items and all currency, not DM-marked subsets;
- a DM/co-DM controls campaign-wide opt-in;
- existing campaigns retain approval-required behavior until explicitly enabled;
- the table sees the withdrawing player's name and quantities, while character sharing remains authoritative.

## Decision

### Custody

An active player may withdraw only into an active character they currently own in that same active campaign.
Transfers to another player's character keep their existing recipient-consent contract. Deposits, arbitrary
DM edits, unsafe linked-item movement and the existing ledger remain unchanged.

Withdrawal moves actual inventory/coin custody from the shared stash to the owned character. Stash weight
remains a shared informational total; it is not silently allocated to a character. The target's current
content/carry admission applies. Do not add coin conversion or infer hidden recipient capacity.

Preserve current safe integer/bounded quantities, denominations, stack identity, complete metadata and
whole/partial-stack eligibility. One bounded mixed item/currency withdrawal is all-or-nothing.

### Immutable policy and compatible intent

Prefer the existing immutable campaign-policy publish/activate/rollback machinery rather than a parallel
mutable setting. A separately identified inventory rule defaults to approval required and is independent of
the TGTT master. Inventory authority stays campaign metadata, never a personal character setting or export.

Implementation must preserve existing schema-1/catalog-1 policy identities and content/carry behavior.
Missing inventory policy means approval required. Current strict catalog equality and historical-rule
requirements need an explicit compatible version path; do not rewrite old rules versions or make unknown
catalogs permissive. No database migration is presumed: policy bodies are already JSONB. A demonstrated
persistence requirement must receive its own reservation, compatibility review and release policy.

Advertise supported self-service authority separately from the campaign's enabled state. A new client must
have the supported capability, installed current policy and an explicit Withdraw intent, bound with the
policy version to the actor/body-scoped idempotency command.

Extend the existing transfer command with a closed, explicit self-service intent only after its protocol/
capability/schema contract is proven. A legacy or persisted request without that intent remains an approval
request even after the campaign opts in. Never turn a previously queued Request into an immediate withdrawal.
An older or disabled server must reject/hide the unsupported new action, not silently reinterpret it.

Disabling or rolling back policy fences new withdrawals; it does not undo completed transfers. Successful
exact retries preserve the original outcome/identities under current authorization and privacy shaping.

### One atomic transaction

Reuse the existing direct `pProposeTransfer` path in both stores. Do not implement withdrawal as a browser
proposal followed by another acceptance call, impersonate a DM, or introduce a second asset ledger.

Within the authoritative command, recheck current membership, ownership, campaign/character lifecycle,
policy pin, source stock/currency, transfer eligibility, target content/carry admission and document bounds.
Preserve receipt-first serialization and stable sorted participant locks; do not introduce lock upgrades
after asynchronous work. Memory must revalidate after asynchronous policy/content loading before publication.

Source debit, destination credit, terminal transfer, required audit/events/outbox and receipt commit together.
Insufficient stock, unsafe metadata, stale policy or an invalid target changes neither container and produces
no partial workflow evidence. Exact body changes under a used key fail rather than becoming another debit.

### Contention and recovery

- Two withdrawals for the last unit cannot both commit. The winner gets that unit; the loser receives the
  bounded insufficient-source result with no negative balance or partial mixed-payload movement.
- Withdrawal, DM approval and stash-backed awards conserve the same canonical source under the existing
  participant locks.
- Reuse insufficient-stash-request terminalization after direct debit. Cancel only pending requests that the
  remaining source definitively cannot fund; affordable requests stay pending.
- Lost-response recovery uses the original request/key and current authorized reads. Expired recovery never
  blindly creates a replacement withdrawal.
- Policy disable, ownership/membership changes, archive and move must fence an uncommitted command under the
  existing lifecycle/locking contract. Already committed outcomes remain historical and privacy-shaped.
- Open Sheets use the serialized repository/reconciliation path. Do not bypass owner leases, introduce
  simultaneous co-editing or overwrite unrelated queued edits.
- A confirmed commit followed by refresh failure remains a confirmed commit. Apply the shared B0 feedback
  contract; refresh recovery is not another proposal.

### Transparent, privacy-minimized activity

The table's withdrawal record shows the actor's already-authorized member display name and the shared
item/coin quantities. Use bounded server-derived display data and stable committed command/event identity.

Do not broaden existing private transfer events wholesale. If necessary, add a distinct minimal stash-
activity projection. It must not expose the destination's canonical identifier, hidden character identity/
ownership, HP/carry, private metadata/notes, provider subjects or unrelated inventories.

Owner/DM canonical reconciliation and metadata-only projection invalidations retain their existing audiences.
Current authorization shapes history/replay; access loss conceals old rows before late reads can publish.

### Required proof

Use matching Memory and real `hub_runtime` PostgreSQL tests, plus independent player/DM browser contexts:

- default-off, historical policy reads and legacy/frozen Request intent;
- non-owner, out-of-campaign, spectator and stale-policy rejection;
- exact retry, body mismatch, lost response and expired recovery;
- last stack/coin contention, withdrawal versus approval/award and mixed-payload rollback;
- policy disable across the actual asynchronous boundary;
- move/archive/membership/ownership races and queued-save reconciliation;
- safe metadata round trips and table-activity privacy;
- current and predecessor client/application behavior without relaxing workload or timeout budgets.

## Consequences and delivery

The campaign has an explicit custody choice rather than a hidden change to every old request.
Self-service reduces routine approval while retaining conservation, explainable outcomes and table visibility.
It does not grant player-to-player write authority or broaden private-profile sharing.

Implementation must wire routes, shared policy/authority, both stores, capabilities, Hub/Sheet controls and
records together. The capability and campaign opt-in default off. Publication is not deployment, and this
decision authorizes no live migration, release, campaign activation or private-launch GO.

Reserve a different available ADR if later critical-roll authority changes; 0021 now belongs to this decision.

## Implementation record

Implemented on branch `truemichato-hub-b3-awards-and-stash` without a database migration and without a
protocol bump (protocol stays `6`). Nothing here is deployed, released or enabled for any campaign.

- **Policy version path.** Rules-policy schema 2 catalog 2 adds the `inventory.stash.self-service-withdrawals`
  rule (category `inventory`, default off, independent of `tgtt.enabled`). In the r15 integration this is the
  same unified catalog 2 that also defines DEC-TARGET-POLICY's `peer-targeting.enabled` (see the
  [ADR 0015 amendment](0015-campaign-rules-policy.md#amendment-dm-peer-targeting-switch-dec-target-policy--catalog-2));
  there is no catalog 3. Both catalog-2 rules are optional: a rule at its default is never stored, and a stored
  policy is stamped catalog 2 only while it stores stash `enabled: true` and/or peer targeting `enabled: false`.
  The evaluator accepts catalogs `[1, 2]` explicitly; an unknown catalog still fails closed. An opted-out draft
  therefore normalizes back to catalog 1 (unless it also stores peer targeting Off), so existing
  schema-1/catalog-1 identities, content and carry behavior are unchanged and stored versions are never
  rewritten. Missing inventory policy means approval required. The public context decision is evaluated
  against the catalog the policy body pins (stored rows carry no catalog column).
- **Capability.** `party_stash.self_service_withdraw.v1` is advertised in `/api/meta` and the session only when
  `HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED` is set *and* the rules-policy capability is enabled. It is
  separate from the campaign's enabled state (`rulesVersion.policySummary.inventory.selfServiceWithdrawals`).
  Without it, `GET .../rules-policy` still serves catalog 2 (for peer targeting) but omits the stash rule and its
  `inventory` category, publishing a policy that stores the stash opt-in returns `RULES_CATALOG_UNSUPPORTED`
  (an explicit default-off selection normalizes away and is accepted), and any transfer `intent` returns
  `TRANSFER_INTENT_UNSUPPORTED`. Availability is a per-rule filter, not a different catalog number.
- **Intent.** `POST .../transfers` accepts a closed optional `intent: "withdraw"` (any other value is a schema
  `400`). Intent and `rulesVersionId` are part of the actor/body-scoped idempotency body. A request without
  intent stays a `proposed` approval request even after opt-in; persisted requests are never reinterpreted.
- **Authority.** `assertStashWithdrawAuthority` (shared) requires a player, stash-to-character direction, the
  actor owning the destination, the active policy opting in, and the command's pin equal to the active rules
  version. Both stores reuse the direct `committed` path of `pProposeTransfer`: receipt first, then membership,
  sorted participant locks and a shared read of the active rules version in PostgreSQL; Memory rechecks
  membership, ownership, lifecycle, policy pin and receipt after its asynchronous content admission.
  Insufficient-request terminalization, content/carry admission and document bounds are the existing ones.
  An exact retry whose saved result expired fails with `IDEMPOTENCY_RESULT_EXPIRED` instead of debiting again.
- **Table activity.** One `party_inventory.withdrawn` campaign event (`all_members`) carries only
  `{items:[{name, quantity}], currency}`; presentation adds the actor's authorized display name. The
  destination identifier, character identity, carry/HP and private metadata never enter it.
- **Clients.** The Character Sheet offers **Withdraw** beside **Request** only with the capability and an
  installed current policy that opts in; it pins that policy version. The Hub rules editor adds the DM opt-in
  toggle; the inventory workspace explains the opted-in state. Players still withdraw from their own Sheet.

Proof: `HubStashWithdraw` (shared Memory/PostgreSQL suite), `HubStashWithdrawApi`, `HubStashWithdrawPolicy`,
rules-policy manager/workspace/Sheet suites, the 32-mutant `scripts/test-hub-stash-withdraw-mutations.mjs`
(part of `test:hub:mutations`; PostgreSQL mutants required in CI), and the real-stack
`test/e2e/hub/stash-self-service-withdraw.spec.ts` journey with independent DM, withdrawing player and observer
contexts.
