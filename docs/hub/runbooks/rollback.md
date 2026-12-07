# Runbook: application/database rollback

> **Status:** Portable procedure
> **Last drilled:** 2026-09-12 on Oracle with r6 -> r7
> **Owner:** Campaign Hub operator

## Application-only rollback

Use when the prior image supports the current schema:

The migration-0011 marker checker, its npm command, and migration-0010-through-0014 examples below belong only
to a later protocol-6 M release and a separately qualified image (the later M/qualified-image context).
They are not available in E's inherited D
package: E retains D's protocol 5, required migration 0009, exact migration policy, and migrations 0001-0009.
Do not run the M-only checker examples from E or treat their presence in this runbook as an E dependency.

Campaign rules policy switch: rollback never restores a previous `.env.hub`. A target older than r14 runs with
`HUB_CAMPAIGN_RULES_POLICY_ENABLED` off. When `release.sh` starts or restores a qualified fallback it decides the
switch from that fallback's qualified switch states (see [C vs B switches](#qualified-fallback-switches-c-vs-b)):
always off for fallback B. You do not need to edit `.env.hub` first. Campaigns with an active schema-v2 policy then show
"campaign rules unavailable" until a forward r14-or-later release. Recheck `/api/meta` afterwards. See
[operations](../operations.md#campaign-rules-policy-switch). This covers catalog-1 policies only. B and r14 reject
the catalog-2 and legacy `peerTargeting` versions r15 can write, whatever the switch says; see the
[data-history fence](#pre-rollback-data-history-fence-r15-to-fallback-b-or-r14).

Party-stash self-service withdraw switch: likewise, rollback never restores a previous `.env.hub`. A target older
than r16 runs with `HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED` off. For a qualified fallback, `release.sh`
always starts B with it off, and starts C with it on only when C was qualified with it on, `.env.hub` says exactly
`true` and the derived rules switch is on (see [C vs B switches](#qualified-fallback-switches-c-vs-b)). Recheck
`/api/meta` afterwards. Turning it off never undoes a
campaign's catalog-2 opt-in, so the data-history fence still applies. Production has run the switch on since
2026-12-04 (same-tag r18 redeploy): r18 and later pass it from `.env.hub`, and C is qualified with it on, so a
rollback to r18 or a C start keeps it on while `.env.hub` still says `true`. See
[operations](../operations.md#party-stash-self-service-withdraw-switch).

DM typed-actions switch: likewise, rollback never restores a previous `.env.hub`. r18 and every older release run
`HUB_DM_TYPED_ACTIONS_ENABLED` off (r18's `compose.hub.yml` hard-pins `"false"`), and every qualified fallback
start or restore pins it off. r19 (`hub-staging-2026-12-04-r19`) is deployed and production `.env.hub` has held
`HUB_DM_TYPED_ACTIONS_ENABLED=true` since 2026-12-05. Rolling r19 back to r18 needs no data fence: r19 adds no migration,
and counter-kind history written under r19 stays readable by r18 and by fallback C, which carry the kinds dark.
After that rollback r18's `release.sh` is the deployed engine, and it refuses `.env.hub`
`HUB_DM_TYPED_ACTIONS_ENABLED=true`: set the line to `false` or remove it before invoking it (keep
`HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED=true`). Recheck `/api/meta` afterwards: the typed-actions
capability is gone and the stash capability stays. See [operations](../operations.md#dm-typed-actions-switch).

1. Stop promotion.
2. Record incident/request/build versions.
3. Run `npm run hub:check-auth-rollback` with the exact providers supported by the target image and, only when
   that target still requires it, the optional legacy allowlist. Stop if it reports any blocked account.
4. When rolling r15 or later back to fallback B, r14 or r14b, run the
   [pre-rollback data-history fence](#pre-rollback-data-history-fence-r15-to-fallback-b-or-r14) and follow its
   decision rule.
5. Only for the later M/qualified-image profile, if schema 0011 is present, run the matching multi-target
   rollback preflight:

   ```bash
   DATABASE_URL=... \
   HUB_MULTI_TARGET_ROLLBACK_TARGET=pre-0011 \
   npm run hub:check-multi-target-rollback
   ```

   Exit status 2 blocks rollback. A present usage marker blocks a true pre-0011 target permanently, regardless
   of current parent/child/finalization counts. Nonzero normalized-history counts also fail closed as inconsistent
   with schema-before-use. The JSON result contains aggregate counts/deadlines only and never participant,
   character, invitation, operation, or campaign identities.

   Release automation first stops the candidate BFF to quiesce writes, then reruns this pre-0011 marker
   preflight immediately before any automatic post-cutover application rollback whenever the database contains
   migration 0011 and the previous image requires an older schema, including a retry where an earlier attempt
   applied 0011. The BFF remains stopped through the rollback-or-isolate decision. If quiescing fails, automation
   retries the Hub BFF stop once, then uses a bounded exact-container `docker stop --time 10` fallback and
   verifies that no Compose BFF remains running. If verification still fails, it records a critical fence
   failure and warns that the candidate may still accept writes; it does not claim isolation or start a previous
   image. If the marker appeared after cutover, automation records the
   incompatibility and keeps the quiesced BFF isolated.
   A valid exit-2 preflight records the bounded marker/history blockers. A Docker, database, timeout, script, or
   malformed-result failure is recorded separately as `multi-target-rollback-preflight-failed`; rollback remains
   forbidden, but evidence never falsely claims that the irreversible marker was observed.
6. Confirm every pending/applied migration is classified in `deploy/hub/migration-policy.json`.
7. Deploy prior immutable BFF/static digests.
8. Verify required migration compatibility before readiness.
9. Probe auth, character read/write, WebSocket, outbox, and local-only mode.
10. Monitor errors/outbox for at least the promotion window.

For a rehearsal, do not retag mutable production references or replace live containers. Start the prior
preserved BFF/static image IDs in a uniquely named isolated stack against the restored current-schema database.
Discover the preservation references from the current release evidence: the preservation tag name identifies
the release operation that created it, while its OCI revision/version labels identify the application actually
preserved.

Migration 0006 is previous-app-compatible before any currently admitted account relies solely on a provider
unsupported by the target image. Never infer rollback safety from provider row counts alone; invite-admitted
accounts are also constrained by an optional historical allowlist whenever the target image still enforces it.
Already de-admitted accounts do not make an otherwise compatible rollback less safe. The
preflight returns only a count to avoid exposing account/provider subjects in evidence.

Migration 0009 is an additive previous-app-compatible expand migration. Reverting the application leaves
`hub.account_entitlements` in place and disables enforcement; do not reverse migration 0009 or delete
entitlement rows. Before rollback, set `HUB_INVITE_ACCOUNT_ADMISSION_ENABLED=false` so a pre-entitlement image
cannot admit accounts under a policy it does not enforce.

For the later M/qualified-image profile, migration 0010 is additive and previous-app-compatible. It only
replaces the existing source-cost binding snapshot helpers with stricter identity/cardinality semantics; do not
restore the migration-0007 `LIMIT 1` function as rollback. A predecessor application can run with migration
0010 in place because the schema and persisted source-cost descriptors are unchanged.

For the later M/qualified-image profile, migration 0014 adds only partial lookup indexes for existing semantic
event foreign keys. Application rollback leaves them in place; do not drop the indexes, reverse the migration,
or change foreign-key protections to speed cleanup. The index-only expansion does not change the migration-0011
usage-marker decision below.

Migration 0016 admits only the direct named-modifier v2 family while retaining v1 rows and peer/source-cost/
multi-target shapes. It is conservatively marked previous-app-incompatible. Do not reverse the version
constraint or assume that an older application can read v2 history. Before selecting an older rollback target,
prove that no v2 operation rows/events remain or choose an exact bridge that understands v2 normalization and
operation-aware Sheet reconciliation. This source contract is not evidence that migration 0016 was applied or
that any predecessor binary has passed that proof.

After a protocol-7 (migration 0016) release, the only qualified fallback is the protocol-7
named-modifier-v2-aware fallback recorded in `qualified-fallback.json`; never fall back to a protocol-6
tag/image (not qualified to read persisted v2 named-modifier history). Migration 0016 is
`previousAppCompatible: false`, so application rollback to a protocol-6 release is unavailable once applied.

For the later M/qualified-image profile, migration 0011 is previous-app-compatible only before use. A true
pre-0011 rollback requires the preflight above to pass with an absent marker and zero normalized history. Once
`hub.semantic_multi_target_usage` exists, the
normal rollback target must be a bridge/r10+ release which understands `target_set_version`, normalized target
and finalization history, expiry, retention, explicit purge cleanup, projection filtering, and the marker.
For a bridge target, declare every template registry version it supports:

```bash
DATABASE_URL=... \
HUB_MULTI_TARGET_ROLLBACK_TARGET=bridge \
HUB_MULTI_TARGET_SUPPORTED_TEMPLATE_REGISTRY_VERSIONS=multi-target-effects-v1 \
npm run hub:check-multi-target-rollback
```

The bridge preflight reports total/live parent and child counts, pending/selected/applied-leg counts, oldest
collection/finalization/terminal deadlines, incomplete history, unsupported template counts, marker state, and
90-day cleanup readiness. It fails on incomplete history or unsupported template versions. It does not delete
history or the marker. Returning to a true pre-0011 binary after use requires a separately reviewed destructive
history/event/outbox/recovery export-and-purge procedure, backup, explicit human authorization, and marker
deletion last; that is not normal rollback and is not defined here.

### r18 recovery decision: forward-fix only

r18 (protocol 7, carrying r16 and r17) applies migrations `0015` and `0016`, both `previousAppCompatible: false`.
It ships only as an acknowledged
[forward-fix release](./deploy-promote.md#forward-fix-release-migrations-the-previous-application-cannot-run-against)
bound to a qualified protocol-7 fallback C. Evidence keeps `rollback_compatible=false`.

> **Current state (2026-12-07).** r19 (`hub-staging-2026-12-04-r19`) is deployed (evidence
> `20261204T134532Z-hub-staging-2026-12-04-r19-470361`, then the typed-actions enable redeploy
> `20261205T172932Z-hub-staging-2026-12-04-r19-987473`). r19 added no migration, so production schema is still
> `0001`–`0016` (protocol 7), and r18 is the application-only rollback target (see the DM typed-actions note
> above before running r18's engine). No fallback is active. The rest of this note and the table describe the r18
> cutover, deployed 2026-12-04 (evidence `20261204T111149Z-hub-staging-2026-11-30-r18-411965`) with `0015` and
> `0016` applied; "while r18 is healthy" now also covers r19. The first table row below is cutover history. Fallback C (`hub-fallback-2026-11-30`)
> is the bound qualified fallback and the rollback target below r18: rollback past r18 means C (see the "Later incident"
> row), never an r15.2 restart. r15.2, E18 and every other protocol-6 binary (r15, r14b, B) must never be
> restarted against schema `0015` or later.

| Situation | Recovery | Not available |
|---|---|---|
| Failure before migrate (preflight, plan, backup) | Nothing changed; r15.2 keeps serving | — |
| Failure after migrate, history preflight with C's descriptor `compatible` | Automated: quiesce the BFF, start C's pinned images (`recovery_fallback_result=succeeded`) | Restarting r15.2 or any protocol-6 image, including B |
| Failure after migrate, preflight `history-incompatible` or failed, or C fails to start | Hub stays isolated with the BFF stopped; then an operator-approved [database restore rollback](#database-restore-rollback) to the pre-release backup, losing every write since it (RPO loss), or a forward fix | App-only rollback; down migrations; editing the ledger |
| Later incident while r18 is healthy | Forward fix (a new reviewed release), or an operator-approved isolated-restore database rollback. Moving to C outside a failed cutover has no automated path; it is a separate authorized decision that must first pass C's history preflight | App-only rollback to r15.2, r15, r14b, r14 or B |

Once `0015` is applied, no protocol-6 application may run against the database. The only path back to the r15.2
application is an isolated-restore database switch to a pre-`0015` backup.

### Qualified fallback switches: C vs B

`release.sh` derives the rules-policy and stash self-service switches for a starting or restored qualified
fallback from the bound manifest (`qualified_switches`) and `.env.hub`; the full table is in
[deploy and promote](./deploy-promote.md#qualified-fallback-switches).

- **B (protocol 6), or a protocol-7 manifest without a valid switch block:** always both off
  (`recovery_fallback_switch_source=default-off`), whatever `.env.hub` says.
- **C (protocol 7):** a bound C manifest always records exactly
  `switchStatesQualified: {"rulesPolicy": [true], "stashSelfServiceWithdraw": [false, true]}` (any other value is
  refused when the manifest is bound). Each switch is on only when `.env.hub` holds exactly `true` and `true` is in
  that switch's qualified list; the stash switch additionally requires the derived rules switch on
  (`recovery_fallback_switch_source=contract`). The environment alone never turns a switch on.

Evidence records `recovery_fallback_rules_policy` and `recovery_fallback_stash_withdraw`. A plain
previous-release application rollback pins neither; that release's own Compose file decides.

- **DM typed actions (B and C):** neither fallback was qualified with `character.dm_typed_actions.v1`, so every
  start or restore of B or C pins `HUB_DM_TYPED_ACTIONS_ENABLED=false`, whatever `.env.hub` says (production says `true` since 2026-12-05), and records
  `recovery_fallback_dm_typed_actions=false`. r18's own `compose.hub.yml` hard-pins the switch to `"false"` and r18
  preflight refuses an ambient value or any `.env.hub` value other than absent or exactly `false`. r19
  (deployed 2026-12-04) passes it from `.env.hub` and accepts absent, exactly `true` or exactly `false`;
  its fallback pin is unchanged. C was qualified reading counter-kind history with the switch off: replays get the
  dark gate's `400 INVALID_REQUEST`, with no new events and unchanged state.

### Pre-rollback data-history fence (r15 to fallback B or r14)

Fallback B (`hub-fallback-2026-10-30` → `2c03c17a`) and r14 (`hub-staging-2026-11-27-r14` → `33059ad4b`) share
r15's protocol 6 and migration 0014, so no migration gate notices the data only r15 can write. r14b
(`hub-staging-2026-11-28-r14b` → `4883bde0a`) is r14 plus an image patch and a secret-scan fix; everything said
here about r14 applies to r14b too. Policy: once such data exists, fix forward; roll back only after this fence
passes. It applies to automated recovery to B and to any manual application-only rollback from r15 (or later) to
B, r14 or r14b.

**r15 release decision: forward-fix only once new history exists.** In plain terms:

1. **Deploying r15 is reversible.** Deploying r15 by itself writes nothing B, r14 or r14b cannot read. Rolling
   back to r14b or B is safe as long as no new history exists; this fence confirms that.
2. **The point of no return** is the first time either of these happens:
   - a DM turns peer targeting **Off**, which stores a rules version B, r14 and r14b cannot read;
   - anyone casts a **Group 1 spell** through the Hub, which stores a Group 1 operation row in any status.
     Group 1 spells go live on deploy in already-enrolled campaigns.

   After that, it is **forward-fix only**. B and r14b cannot load the affected campaigns (rules-policy case:
   HTTP 400 on the campaign context), and automated recovery stays isolated instead of starting B (Group 1
   case). Decision rule 2 below describes a last-resort way to clear an active rules blocker; it is not a
   rollback plan, because every affected DM must act while r15 is still serving.
3. **Keep `HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED` unset or off for r15.** If it is on and a DM turns
   stash self-service withdrawals **On**, that also stores a catalog-2 rules version: another point of no
   return. (r15's and r15.2's `compose.hub.yml` does not pass it through, so only r16 and later can turn it on;
   see [operations](../operations.md#party-stash-self-service-withdraw-switch).)

Release notes: [r15 release notes](../implementation-status.md#r15-release-notes-deployed-as-r152).

- **Rules versions B and r14 cannot read.** These are schema-2 versions stamped `catalogVersion: 2`, which r15
  writes while a DM has peer targeting Off or stash self-service withdrawals On, and legacy schema-1 versions with
  a `peerTargeting` key. Rules versions are immutable.
  - **Active version.** B and r14 fail closed on it, so that campaign's context returns 400 for every member.
  - **Historical only.** Inert on B: release automation pins rules-policy management off there, so nothing lists
    it, and activating it fails without a write. On r14 with `HUB_CAMPAIGN_RULES_POLICY_ENABLED=true`, that
    campaign's rules-version listing fails.
- **Group 1 semantic operations.** These use template ids `spell.prayer-of-healing.heal`,
  `spell.mass-cure-wounds.heal`, `spell.heal.heal`, `spell.lesser-restoration.end-{blinded,deafened,paralyzed,poisoned}`
  and `spell.greater-restoration.end-{charmed,petrified}`.
  - On B and r14, accepting a pending singular request returns 503, and finalizing a pending multi-target
    operation fails privately without spending.
  - Neither B's manifest nor the default recovery preflight covers them (see Group 1 below); only a fallback
    descriptor that declares their contracts (fallback C) reads them.
- **Stash self-service withdrawals.** Their transfers and events are tolerated by both, so no action is needed.

**Automated recovery.** `recover_to_qualified_fallback` runs the recovery preflight
(`server/scripts/check-recovery-compatibility.mjs`) in the candidate image.
- An active unsupported rules version is the blocker `UNSUPPORTED_ACTIVE_RULES_POLICY`. The preflight exits 2,
  records `recovery_fallback_result=history-incompatible` and keeps the Hub isolated.
- Historical-only versions do not block. They appear as the warning `UNSUPPORTED_HISTORICAL_RULES_POLICY` and the
  count `unsupportedHistoricalRulesVersionCount`.
- Group 1 rows block through the template-history blockers.
- Any ADR 0023 v2 row (named-modifier, effect-group or temp-HP grant, migration 0016) is the blocker
  `UNSUPPORTED_NAMED_MODIFIER_HISTORY` unless the fallback descriptor below declares its kind. B and r14 declare
  none, so the default blocks on every such row; production has none until a 0016 release is deployed.
- The output is aggregate counts only, plus the normalized fallback descriptor it judged against.

**Fallback descriptor.** The preflight judges history against what the fallback can read. With no argument it
uses fallback B (protocol 6). `release.sh` (`recover_to_qualified_fallback`) always passes the descriptor that
`release-helper.py recovery-descriptor` derives from the bound manifest, and the qualification runner passes the
source fallback's descriptor in a protocol-7 run. The protocol-6 default's normalized form (descriptor version 2)
is:

```json
{"descriptorVersion": 2, "sourceTemplateContracts": [<fallback B's eight contracts>],
 "namedModifierOperationKinds": [], "rulesCatalogVersions": [1], "legacyPeerTargetingKey": false}
```

A protocol-7 fallback C is described with
`node server/scripts/check-recovery-compatibility.mjs --fallback-descriptor '<json>'`, with exactly these keys:

- `sourceTemplateContracts`: the closed source-template contracts the fallback serves, in the recovery manifest's
  shape (`sourceEntity`, `effectTemplateId`, `choice`, `sourceCost`, `targetCount`, optional `allowTargetNoOp`).
  A singular row (`target_set_version` null) is readable only when a contract with `targetCount.maximum` 1 matches
  its template id, exact source entity, `peer-effects-v1` registry, choice range and exactly derived cost. A
  target-set parent is readable only when a contract with a larger maximum matches it on the
  `multi-target-effects-v1` registry, with `candidate_count` within that maximum and the same target no-op flag.
  Anything else is the blocker `UNSUPPORTED_SINGULAR_TEMPLATE_HISTORY` or
  `UNSUPPORTED_MULTI_TARGET_SOURCE_HISTORY`. B's eight contracts (Cure Wounds and Healing Word singular, Mass
  Healing Word for up to six, both Lay on Hands feature references) are the default; C adds the eighteen Group 1
  contracts (Prayer of Healing and Mass Cure Wounds as target sets; Heal, Lesser and Greater Restoration singular),
  so Group 1 history passes only on a fallback that declares it, and a partial declaration still blocks the rest.
- `namedModifierOperationKinds`: flat, duplicate-free list of the v2 kinds C reads. A v2 row of any other kind
  (or any other non-1 operation version) blocks. For r18 this is the sixteen-kind
  `SEMANTIC_MODIFIER_OPERATION_KINDS` list, which already includes the counter-pack kinds; a later operation
  family appends its kinds, and a fallback that does not list them blocks on their rows.
- `rulesCatalogVersions`: ascending list starting at 1 of the catalogs C reads. Only `[1]` (B) and `[1, 2]` (C)
  are valid. Catalog 3 or later is unknown to the preflight, so a descriptor naming it is refused and a rules
  version stamped with it is always unsupported (active blocks, historical warns).
- `legacyPeerTargetingKey`: `true` when C reads the legacy schema-1 `peerTargeting` key (current sources do).
  The manifest flag must equal whether C's source declares `CAMPAIGN_PEER_TARGETING_LEGACY_KEY = "peerTargeting"`;
  `true` without the declaration and `false` with it are both refused.

A version-1 descriptor (the four keys without `sourceTemplateContracts`) is still accepted and always means B's
eight contracts; version 1 with contracts, or any other version, is refused. An unknown or missing key, a contract
that is not exactly one of the two closed shapes (spell slot of the cast level, or the chosen amount of an exact
persisted feature resource), a duplicate contract, a malformed or duplicate kind, an unknown catalog, or any other
argument is refused before the database is contacted: stderr `RECOVERY_FALLBACK_DESCRIPTOR_INVALID`, exit 1, empty
stdout, which `release.sh` classifies as `recovery-preflight-failed`.

**The descriptor is bound from the qualified manifest.** Before the automated recovery preflight, `release.sh`
runs `release-helper.py recovery-descriptor` against the private `qualified-fallback.json` with the manifest
digest this release already bound. The helper fully revalidates the manifest (the same checks as
`recovery-manifest`, including C's required qualification leg phases) against those exact bytes and emits the
descriptor; `release.sh` reads the descriptor file byte-for-byte, records its digest as
`recovery_fallback_descriptor_sha256` and passes exactly those bytes as `--fallback-descriptor`, so the recorded
digest is the digest of the argument the checker received. Nothing comes from the environment.

This is the only history classification in `release.sh`: the checker runs only in `recover_to_qualified_fallback`,
whose only caller is post-cutover failure handling (`handle_failure` after traffic moved, with recovery required
and the BFF quiesced). Release preflight runs `recovery-manifest` / `recovery-state` and `rollback_application`
restores an already running fallback; neither invokes the checker. Every checker invocation therefore receives
the bound descriptor:

- a protocol-6 (B) manifest yields B's default descriptor above, so B recovery is unchanged;
- a protocol-7 (C) manifest yields its `sourceTemplateContracts`, `namedModifierHistory.operationKinds` as
  `namedModifierOperationKinds`, and `rulesPolicyHistory.catalogVersions` / `legacyPeerTargetingKey`. The helper
  accepts those only when they equal the closed declarations in C's source tree
  (`server/src/recovery-fallback-template-contracts.json`, `SEMANTIC_MODIFIER_OPERATION_KINDS`, and
  `SUPPORTED_CAMPAIGN_RULES_CATALOG_VERSIONS` / `RULE_MIN_CATALOG_VERSION` in `js/hub/hub-campaign-rules.js`), so
  a qualified C covers Group 1 and catalog-2 history exactly as far as its source declares.

If the manifest changed after binding, no longer validates, or yields an empty descriptor, recovery is refused
before the checker runs
(`recovery_fallback_result recovery-preflight-failed`) and the BFF stays quiesced. It deliberately does not fall
back to B's default: that would misjudge C's history and start a fallback whose coverage is unproven. Do not pass
a hand-written descriptor to authorize a rollback; it describes only what an exact qualified fallback was proven
to read.

**Manual rollback.** Nothing automated runs. Stop the BFF to quiesce writes, then run these read-only queries
against the live database:

```sql
-- Rules versions B and r14 cannot read: an active one blocks; historical-only ones do not.
SELECT
  count(*) FILTER (WHERE c.active_rules_version_id = rv.id) AS active_count,
  count(*) FILTER (WHERE c.active_rules_version_id IS DISTINCT FROM rv.id) AS historical_count
FROM hub.rules_versions rv
JOIN hub.campaigns c ON c.id = rv.campaign_id
WHERE rv.rules ? 'peerTargeting'
   OR (rv.rules ? 'catalogVersion' AND rv.rules->'catalogVersion' IS DISTINCT FROM '1'::jsonb);

-- Campaigns whose active version is unsupported (ids only, for contacting each DM).
SELECT c.id AS campaign_id, rv.version
FROM hub.campaigns c
JOIN hub.rules_versions rv ON rv.id = c.active_rules_version_id
WHERE rv.rules ? 'peerTargeting'
   OR (rv.rules ? 'catalogVersion' AND rv.rules->'catalogVersion' IS DISTINCT FROM '1'::jsonb);

-- Group 1 semantic-operation history, by status.
SELECT effect_template_id, status, count(*)
FROM hub.semantic_operations
WHERE effect_template_id IN ('spell.prayer-of-healing.heal', 'spell.mass-cure-wounds.heal', 'spell.heal.heal')
   OR effect_template_id LIKE 'spell.lesser-restoration.end-%'
   OR effect_template_id LIKE 'spell.greater-restoration.end-%'
GROUP BY effect_template_id, status
ORDER BY effect_template_id, status;
```

Decision rule:

1. **Any Group 1 row, in any status.** Do not roll back to B or r14. Fix r15 forward, or keep the Hub isolated.
2. **Active unsupported rules versions.** While r15 still serves, ask each listed campaign's DM to publish a clean
   version: peer targeting On and stash self-service withdrawals Off. r15 stores that as catalog 1. Then rerun
   the queries. If that is not possible, fix forward; do not roll back with an affected campaign.
3. **Historical-only unsupported rules versions.** Rollback may proceed.
   - B treats them as inert.
   - For r14 with rules-policy management on, tell the affected DMs that their rules-version history will not
     load until a forward release.
4. **Never** edit or delete `hub.rules_versions` or `hub.semantic_operations` rows, or repoint
   `active_rules_version_id`, to pass this fence.

**Fallback C and the r15 fence.** A qualified protocol-7 fallback C reads catalog-2, legacy `peerTargeting`
and Group 1 history (its bound descriptor declares them), so after r18 the catalog-2 and Group 1 points of no
return above no longer block automated recovery **to C**. They still apply, unchanged, to B, r14 and r14b; C
does not reopen rollback to them.

Interim operating rule, until a fallback that reads catalog 2 and Group 1 history is qualified (this is the
r15 release decision above, restated as operator steps):
- Keep `HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED` unset or off, so no DM can opt a campaign into stash
  self-service, which would stamp catalog 2.
- Ask DMs to leave peer targeting On for as long as rollback should stay available.
- Rollback to B, r14 or r14b is no longer available after either of these; from then on, fix forward:
  - a DM first turns peer targeting Off;
  - a Group 1 spell is first used.

### A7 full-workflow recovery

A protocol-6 A7 M release must select an independently qualified full-workflow fallback **B** before cutover.
The deployed r11f image is protocol 5 and is not B: it can reject a new Healing Word or Lay on Hands request
without spending, but it cannot provide full handler-aware replay/recovery, and its older request bound cannot
replay every candidate-valid Lay on Hands amount.

For the D-to-E maintenance transition, D's already-running release engine/helper executes the first transition;
checking out E does not replace that in-memory process. Verify E's installed engine before a later E invocation
executes M. The E/D source profile remains protocol 5 with the exact D migration policy and files 0001-0009.
This sequencing describes engineering preparation only; it does not select E or M for release, install host
assets, or authorize a host operation.

B is selected only from the private, mode-0600 qualification manifest, never from `PREVIOUS_*`, a same-image
restart, or a manually chosen image. The manifest binds a reviewed ancestor source SHA/tree, protocol 6,
schema compatibility through migration 0014, immutable BFF/static/operations image IDs and source labels, the
closed source-template/version/cost/choice/target contract, and successful isolated exact-binary evidence. It
must cover PHB/XPHB Cure Wounds and Healing Word, PHB/XPHB Mass Healing Word, and XPHB heal-only Lay on Hands
with exact replay, resource mirrors, privacy, multi-target lifecycle, and the 1/11/100 Lay on Hands cases.
B may be never-deployed; this recovery-only manifest does not authorize B as an ordinary release or relax the
annotated-tag/review requirements for promotion.

After a post-cutover failure, the executing release engine must stop and verify the A7 BFF before checking
history. Its recovery preflight checks exact source UID/version, effect template, choice bounds, registry
version, and stored cost shape for singular history; for multi-target history it also checks the exact MHW
source/version, cast level, candidate count, no-op contract, registry version, normalized history, and
permanent usage marker. Output is aggregate-only. Start B's pinned BFF/static pair only if every check passes.
Missing, malformed, unknown, incompatible, or timed-out evidence, or a failed quiescence fence, keeps the
service isolated with the database and evidence preserved. Never start r11f after protocol-6 history is
possible, never down-migrate, and do not treat a same-image restart as a predecessor-binary recovery drill.

**Group 1 reviewed peer spells.** A candidate that adds the Group 1 templates (Prayer of Healing, Mass Cure
Wounds, Heal, Lesser/Greater Restoration; [API reference](../api-reference.md#group-1-reviewed-peer-spells-prayer-of-healing-mass-cure-wounds-heal-lessergreater-restoration))
keeps registry versions `peer-effects-v1` / `multi-target-effects-v1`, protocol 6 and migration 0014, and leaves
the B manifest contract (`deploy/hub/release-helper.py`) and the recovery preflight
(`server/scripts/check-recovery-compatibility.mjs`) template contract unchanged. Those still name only the
CW/HW/MHW/LoH set. The preflight also blocks on an active catalog-2 or `peerTargeting` rules version (see the
[data-history fence](#pre-rollback-data-history-fence-r15-to-fallback-b-or-r14)). Until
any Group 1 history row exists, recovery to such a B is unaffected. After one does, the preflight classifies a
singular Group 1 row as `UNSUPPORTED_SINGULAR_TEMPLATE_HISTORY` and a Prayer of Healing / Mass Cure Wounds
operation as `UNSUPPORTED_MULTI_TARGET_SOURCE_HISTORY`, so `recover_to_qualified_fallback` fails closed with
`recovery_fallback_result=history-incompatible` and keeps the service isolated; it does not start B. Restoring
fallback after that point requires a newly qualified B whose manifest and preflight include the Group 1 contract.

After B is healthy, release automation binds a mode-0600 active-fallback record to B's annotated source tag,
exact application and operations image IDs, resolved campaign/provider configuration, and the release engine
that performed recovery. It restores the checkout to that preserved control-engine commit while B remains the
running application; maintenance and backup jobs use B's pinned images through the recovery-mode environment.
The revised job units are part of this recovery dependency: each takes the shared release-admission lock before
the per-job lock, validates the state/environment pair while holding both, and keeps them through foreground
Compose completion. The release holds the same admission lock across its transition. Install and verify this
reviewed unit/helper closure before relying on the fence; lock contention fails closed and is a failed scheduled
job, not evidence of a completed backup or maintenance run.
The next supported candidate must include both the preserved control engine and B's tagged source, normally
through the planned non-rewriting A7/engine merge, and pass the active-state identity check. The two source
lines need not be ancestors of one another before that merge. If a later candidate fails, application rollback
restores B's image catalog but keeps that same control engine checked out. A `starting` or `blocked` recovery
state is not an active release baseline: do not start a new release until the incident procedure has resolved
it.

Singular PHB/XPHB Healing Word and XPHB heal-only Lay on Hands may become eligible in the already enrolled
campaign after the separately approved A7 deployment. This is not campaign enrollment or physical-acceptance
approval. Mass Healing Word and every multi-target operation remain disabled until their separate operator
approval.

Migration 0014's transactional indexes require a measured isolated build/lock/write-latency proof and an
operator-approved maintenance window with evidence-based abort/escalation limits before promotion. Do not
guess a live lock or statement timeout, modify the immutable migration, or run a down migration.

#### Measuring the 0010-0014 window on an isolated copy

`npm run hub:migration-window:measure -- --isolated-copy --label <label> --output <mode-0600 path>` applies the
pending 0010-0014 migrations through the real migration runner, then the real role grants, to the database in
`HUB_MIGRATION_WINDOW_DATABASE_URL`. The target must be:

- a separately restored owner-role copy at the source-derived 0001-0009 ledger;
- idle (no other client backends), with the runtime, backup and operations roles already provisioned;
- on loopback or an isolated drill alias (`hub-restore-db[-<id>]` or `hub-mw-<name>`).

It refuses the Compose `db` host, the Hub public domain, any host or database name containing `prod`, other
private or public hosts, and host-override query parameters. A refusal exits 2 and a failure exits 1.

While the migrations run, a monitor connection samples the migration backend's relation locks and
`pg_stat_progress_create_index`. A per-table probe pair repeatedly takes `ROW EXCLUSIVE` (write) and
`ACCESS SHARE` (read) table locks without touching rows. The JSON records:

- aggregate row counts and table/index/TOAST sizes before and after;
- each migration's transaction, SQL and commit time;
- lock modes and hold bounds per relation, and per-index build bounds;
- probe write/read latency per phase;
- verification of the ledger, constraints, index validity and grants;
- derived planning inputs: `escalateAfterMs = max(2·T·f, T·f + 2 s)`, `abortAfterMs = max(3·T·f, T·f + 5 s)`,
  and the live-lock wait budget left under the 10 s BFF query timeout.

`T` is the measured transaction time and `f` is the `--hardware-factor` against production. The window is the sum
of `abortAfterMs` across migrations, plus the grant abort, plus operator overhead from release evidence.

The output contains no row IDs, row content, URLs or credentials. These numbers are inputs to a human-approved
window; they are not timeouts to configure. Migration 0011 also takes `ACCESS EXCLUSIVE` on `semantic_operations`,
`semantic_operation_commands` and `campaigns` (blocking reads), and write-blocking locks on its FK-referenced tables.
The window must cover it, not only 0014.

For local rehearsal only, `npm run hub:migration-window:seed-synthetic -- --synthetic-disposable --operations <n>`
seeds a loopback, empty, migrated-to-0009 database with synthetic rows.

For a drill that restores a 0009 archive (the historical r11f target), `deploy/hub/restore-drill.sh mw-expose`
publishes the validated 0009 drill copy on
`127.0.0.1:${MW_DB_PORT:-55439}` only, for a measurement run through an SSH tunnel. `mw-close passed|failed`
removes that drill database and its network and confirms the port is closed before `cleanup`. Both phases refuse
any target that restores a later archive (r13 restores `0014`).

#### Producing B's qualification evidence

`server/scripts/qualify-recovery-fallback.mjs` produces the manifest and evidence. Run it from a checkout of the
candidate M whose runtime paths are clean. It needs Docker and touches no host, archive, or production key.

1. `build-images --source-sha <B>` builds B's BFF, static and operations images from `git archive`, with the
   revision/source labels that `validate_recovery_fallback` checks. The ordinary release build does not add
   those labels to the static image, so a static image built by `release.sh` cannot pass that check.
2. `resolve-configuration --env-file <.env.hub> --out <five-field.json>` resolves the five fingerprinted,
   non-secret fields the way `compose_current config` does: a field that is unset or empty takes its
   `${VAR:-default}` from `compose.hub.yml`. It assumes the operator's shell does not export those variables.
   A resolved Compose config (`docker compose … config --format json`) can be passed to `run` directly instead.
3. `run --source-sha <B> --candidate-sha <M> --bff-image … --static-image … --operations-image …
   --configuration <five-field.json> --out <dir>` starts an isolated Postgres, and M migrates it. The run has
   two configurations:
   - **Superset**: the exact configuration plus one synthetic campaign in both campaign lists. M writes under
     it. The synthetic campaign gets every singular and multi-target workflow, including the six-target Mass
     Healing Word lifecycle and pending operations. M also creates campaigns with every real ID in the exact
     configuration and writes singular history and a pending Lay on Hands in one real-ID peer campaign. B's
     exact BFF then starts under the superset. It passes the recovery preflight, then recovers, replays and
     finishes the synthetic campaign's workflows, then passes the postflight.
   - **Exact**: B's BFF restarts under the exact configuration, which the manifest binds. The preflight and
     postflight must be `compatible` over the full history, including the multi-target rows. In the real-ID
     peer campaign, B replays M's Healing Word and Lay on Hands 11/100 commands over HTTP, takes over the
     pending Lay on Hands, and runs the Healing Word/Lay on Hands 1/11/100 matrix and the privacy checks.
     The synthetic campaign is now unenrolled, so a pending finish there must fail closed with no effect, and
     a pending cancel must still cancel. If an exact campaign is in both lists, B also finishes a pending
     operation there and runs the six-target matrix.

   The run also serves the static image and takes an encrypted backup with the operations image. It writes
   the mode-0600 `qualification-run.json`. Its `phases` record which fingerprint each phase ran under, and its
   `configurationBinding` is always the exact one. The run stops with `STOP:` if the exact
   `HUB_PEER_SOURCE_COSTS_CAMPAIGN_IDS` is empty. Without `--configuration`, it uses a fixture with one peer
   campaign and no multi-target campaigns. The host's `revalidate` rejects that fixture's fingerprint.

   **Protocol-7 fallback (C).** No extra flags: `run` reads B's protocol from `--source-sha`. When it is 7,
   `run` adds the following:
   - **Preflight, before any Docker or database work.** It reads B's `SEMANTIC_MODIFIER_OPERATION_KINDS` from
     `git show <B>:js/hub/hub-semantic-operations.js`. That must be one closed literal list with no duplicates.
     It also reads B's rules catalog from `js/hub/hub-campaign-rules.js`. The run stops, naming the kind, if a
     declared kind has no candidate writer or fallback reader in
     `server/scripts/recovery-qualification/named-modifier-kinds.mjs`. That table has rows for all 16 kinds:
     the named-modifier, effect-group and temporary-HP kinds, and the ten ADR 0023 counter-pack kinds.
     The preflight also reads B's template-contract declaration from
     `git show <B>:server/src/recovery-fallback-template-contracts.json`. It copies the declaration's
     `sourceTemplateContracts` and `effectTemplateIds` verbatim, without rebuilding or sorting them. The run
     stops, naming that path, if the file is missing, is not valid JSON, or does not declare both lists as
     non-empty arrays.
   - **Protocol-7 writes.** In a separate campaign, M writes one history row per declared kind: named
     modifiers, the Filth Fever disease group, the Bless / Shield of Faith / Aid groups, temporary HP, and each
     counter kind against its own seeded pools. The resource rows use both a feature-use binding and an item-charge
     binding. Only M's writer app turns on `isDmTypedActionsEnabled`; the fallback BFF never gets
     `HUB_DM_TYPED_ACTIONS_ENABLED`. M also writes the mandatory catalog-2 fixture:
     - catalog-1 and extra catalog-2 history;
     - a legacy `peerTargeting` row if B declares that key;
     - an active catalog-2 policy with peer targeting Off and self-service withdrawals on;
     - one self-service withdrawal and one approval-path transfer.
   - **Recovery checks.** The recovery preflight and postflight and the fallback driver receive B's fallback
     descriptor (`--fallback-descriptor`) in every phase. It is descriptor v2:
     `{descriptorVersion: 2, sourceTemplateContracts, namedModifierOperationKinds, rulesCatalogVersions,
     legacyPeerTargetingKey}`, in the key order that `release-helper.py recovery-descriptor` emits.
     `legacyPeerTargetingKey` is true exactly when B's rules module declares
     `CAMPAIGN_PEER_TARGETING_LEGACY_KEY = "peerTargeting"`.
   - **Two extra exact-configuration legs.** After the exact phase, B's BFF restarts twice under the exact
     configuration with `HUB_CAMPAIGN_RULES_POLICY_ENABLED=true`: first in `fallback-p7-stash-off` with
     `HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED=false`, then in `fallback-p7-stash-on` with `=true`. Each
     leg passes the recovery preflight and postflight. Each leg then checks:
     - v2 history per kind. For the counter kinds this includes the Sheet-visible counter values and each
       action's applied event detail;
     - exact-command replay with the original outcome and events. A counter kind is the exception while B does
       not advertise `character.dm_typed_actions.v1`, which is the exact configuration. Its replay and
       protocol-6 action attempts must then get the dark gate's `400 INVALID_REQUEST`, with no new events and
       unchanged state;
     - privacy for the owner, a peer member and the DM;
     - the protocol-6 client fence;
     - the active catalog-2 context, and historical rules reads;
     - stash replay: exact replay when the switch is on, a stable `TRANSFER_INTENT_UNSUPPORTED` refusal when it
       is off;
     - store-enforced peer targeting Off.

   The run record then also contains:
   - `contract.sourceTemplateContracts` and `contract.effectTemplateIds`, copied from B's declaration instead
     of the protocol-6 contract's eight contracts and four effect templates;
   - `contract.namedModifierHistory`: the capability, operation version, protocol marker, and B's declared
     kinds in source order;
   - `contract.rulesPolicyHistory`: catalog versions, catalog-2 rule IDs, the legacy key, the four rules
     workflows, and `switchStatesQualified` `{rulesPolicy: [true], stashSelfServiceWithdraw: [false, true]}`;
   - the eight protocol-7 workflow keys in `workflows`;
   - the two leg phases;
   - a `protocol7` block with the descriptor and per-leg observations.

   These fields are built only from the legs' passed observations. If either leg, the catalog-2 fixture, or
   the withdrawal replay is missing, the run fails instead of writing a contract. Every passing phase must run
   at least one check. A leg whose `checkCount` is not a positive integer fails the run; it is never recorded
   as `0`. `finalize` refuses any run without a positive top-level `checkCount`. It also refuses a protocol-7
   run unless both legs are bound to the exact fingerprint, each with a positive integer `checkCount`.
4. `finalize --run <dir>/qualification-run.json --tag-name hub-… --tag-object-sha <annotated tag object> --out
   <dir>` binds the run to B's annotated tag. It writes `qualified-fallback.json` and
   `qualified-fallback-evidence.json` (mode 0600), then checks them with `release-helper.py recovery-manifest`.
   Re-running finalize for a new tag does not re-qualify the images.

The manifest binds exact image IDs. Transfer the qualified images themselves to the host with `docker save` /
`docker load`, which preserves IDs and labels; do not rebuild them there. Place both files in
`~/.local/state/thelemar-hub/recovery/`. The tag must also be pushed, because `validate_recovery_fallback`
resolves it against origin.

#### Producing C's protocol-7 qualification evidence

> **Implemented, not yet run for C:** `qualify-recovery-fallback.mjs` carries the protocol-7 extension
> (descriptor-v2 preflight, protocol-7 writes, catalog-2 fixture, the two switch legs and the source-declared
> Group 1 template contracts) described under step 3 above; it is selected automatically when `--source-sha`
> names a protocol-7 tree. No C tag, qualification run, manifest or evidence exists yet, so until they are
> produced through this procedure the fallback gate refuses every protocol-7 release.

The steps are B's, with these differences:

- **C's tag.** C is the frozen r18 feature tree, tagged with an annotated `hub-fallback-…` tag and pushed. The
  r18 candidate is C plus docs-only commits and the zlib1g CVE-2026-85091 image patch to the BFF
  `server/Dockerfile` and CI (`zlib1g` at least `1:1.2.13.dfsg-1+deb12u1`), which was reviewed as changing no
  persisted shape (no `server/src`, migration, `js` or protocol change) and so does not require requalifying C.
  C's images keep `zlib1g` `1:1.2.13.dfsg-1`, which Node cannot reach, and those images run only during
  recovery. Any further code delta needs re-review and, if it changes a persisted shape, a new qualification.
  C's source must already contain the final counter-pack kinds: after the counter
  pack merges the `SEMANTIC_MODIFIER_OPERATION_KINDS` list is frozen, because the manifest's `operationKinds`
  must equal it in order and the candidate may not add a kind.
- **Protocol and schema.** `source.protocolVersion` `"7"`, `requiredMigrationVersion` `0016` or later, and
  `schemaCompatibleThrough` at or above every migration the r18 release applies (the forward-fix gate refuses
  otherwise).
- **Contract fields.** Besides B's, the contract carries `namedModifierHistory`, the source-declared
  `sourceTemplateContracts` and `effectTemplateIds` (B's eight contracts, then Group 1), and `rulesPolicyHistory`
  with `catalogVersions`, `catalog2Rules`, `legacyPeerTargetingKey` (equal to whether C's source declares the
  legacy `peerTargeting` key), four `true` workflows and `switchStatesQualified`. The exact shapes are listed under
  [Protocol-7 qualified fallback](./deploy-promote.md#protocol-7-qualified-fallback-adr-0023); the helper
  compares each against C's own source declarations.
- **Switch legs.** The run must exercise rules policy on and the stash switch both off and on, so C records
  exactly `switchStatesQualified: {"rulesPolicy": [true], "stashSelfServiceWithdraw": [false, true]}`, plus the
  catalog-2 fixture, and proves C reads candidate-written protocol-7 history across all 16 declared operation
  kinds under both stash states. A run that exercised only one stash state cannot qualify C. The run writes no
  Group 1 history rows; C instead carries its Group 1 template contracts and effect IDs verbatim from its own
  source declaration (`server/src/recovery-fallback-template-contracts.json`). That is sufficient for r18 because
  C's runtime files differ from the candidate's only by the zlib1g CVE-2026-85091 image patch to
  `server/Dockerfile`, which changes no application code or persisted shape, and
  the runner refuses to start unless the host checkout's runtime files match `--candidate-sha`.
- **Leg phases.** The evidence's `qualificationRun.phases` must contain exactly one `fallback-p7-stash-off` and
  one `fallback-p7-stash-on` phase, each with `runs: "fallback"`, `configurationProfile: "exact"`,
  `configurationSha256` equal to the manifest's `configurationBinding.sha256`, `switches`
  `{"rulesPolicy": true, "stashSelfServiceWithdraw": false}` / `{… true}`, all eight named-modifier and
  rules-policy workflows literally `true`, and a positive integer `checkCount`. The full rule is under
  [Protocol-7 qualified fallback](./deploy-promote.md#protocol-7-qualified-fallback-adr-0023).
- **Check.** `release-helper.py recovery-manifest` and `recovery-descriptor` must both pass on the finalized
  files; the descriptor is what the history preflight will use during recovery.

### 2026-09-12 exact-release evidence

Release r7 evidence identified predecessor `hub-staging-2026-09-08-r6` at
`1cf2810e69156e2b197acee8acfe18481dafcb8e`. The preserved application images were:

- BFF `sha256:03261fc95615f7bc5a3df04b2989acd469f2e4dad59e8cb411d6c61d803f3101`;
- static `sha256:c7b6947294c7514245f864d360402f44d6516411fb628435865a08a868d2a481`.

The exact-r6 auth rollback preflight reported zero blocked production accounts. In the isolated restored
environment, r6 reached readiness on schema `0007` and returned authenticated session, campaign, character,
and party-inventory reads. The same environment then returned to exact r7 and repeated authenticated reads.
Production container IDs remained unchanged with zero restarts. This proves application compatibility; it does
not authorize a production rollback without a new explicit operator approval.

## Database restore rollback

Use only when data/schema crossed a boundary incompatible with the prior app:

1. Stop BFF writes and outbox dispatcher.
2. Preserve current database and logs/evidence.
3. Select provider PITR timestamp or encrypted backup tied to the intended image/migrations.
4. Restore into an isolated database first.
5. Verify migration ledger, counts/constraints, representative account/campaign/character, outbox, and
   authorization.
6. Promote restored database using provider-safe switch.
7. Deploy compatible image digest.
8. Verify RPO impact and notify affected private users.

Do not:

- delete/modify migration ledger rows;
- edit applied SQL;
- restore over production without an isolated validation;
- replay client mutations blindly after rollback.
