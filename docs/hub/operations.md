# Campaign Hub operations

> **Status:** Current portable procedures plus Oracle host installation runbook
> **Last verified:** 2026-09-13
> **Owner:** Campaign Hub maintainers

The commands below have been exercised locally against PostgreSQL 17. The reused Oracle host is now dedicated
to the Campaign Hub after Foundry was intentionally decommissioned; release automation remains scoped to the
named Hub Compose services and does not perform host-wide cleanup. The deployment uses
nightly encrypted portable backups rather than managed PITR. Installation, off-machine copying, monitoring,
and the isolated restore drill are defined in
[Oracle host operations](runbooks/oracle-operations.md). Manual operations, monitoring, off-machine copying,
authenticated recovery, and exact-release rollback passed on Oracle on 2026-09-12. Genuine scheduled daily
maintenance and backup executions passed on 2026-09-13, completing V1-G1.

## Local/initial setup

1. Copy `server/.env.example` into your secret-management system. Do not commit a populated `.env`.
2. Create the PostgreSQL database.
3. Apply the schema:

   ```bash
   DATABASE_URL=... npm run hub:migrate:plan
   DATABASE_URL=... npm run hub:migrate
   DATABASE_URL=... npm run hub:migrate:status
   ```

4. Create a GitHub OAuth application with callback
   `<HUB_APP_ORIGIN>/auth/github/callback`.
5. Set `HUB_AUTH_PROVIDERS=github`. `HUB_AUTH_EMERGENCY_DISABLED_PROVIDERS` is an incident-only kill switch;
   disabling the sole provider intentionally prevents startup.
   Set `HUB_IDENTITY_RETENTION_REQUIRED_PROVIDERS=github` and keep
   `HUB_ACCOUNT_IDENTITY_LINKING_ENABLED=false` until the layer-3 preflight is complete.
6. Apply migration 0009, configure `HUB_OPERATOR_ACCOUNT_IDS` with explicitly designated internal account UUIDs,
   and leave both `HUB_ACCOUNT_ENTITLEMENTS_ENABLED=false` and
   `HUB_INVITE_ACCOUNT_ADMISSION_ENABLED=false` until the r9 preflight passes. Startup reconciliation is
   add-only: missing configured accounts warn, new configured operators are audited, and removed configuration
   never revokes authority.
   Configure an independent `HUB_INVITE_TOKEN_SECRET`; do not reuse cookie or CSRF secrets.
   Migration 0011 is expand-first and does not enable multi-target operations. Keep
   `HUB_MULTI_TARGET_OPERATIONS_CAMPAIGN_IDS` blank until the separately reviewed canary; any later enrollment
   must use exact campaign UUIDs and pass migration/table/active-rules readiness. Verify
   `hub.semantic_multi_target_usage` remains empty until the first accepted proposal and retain the permanent
   per-campaign protocol marker thereafter.
7. Serve the static site and BFF behind the same HTTPS origin, forwarding `/api/*` and `/auth/*` to the BFF.
   Set `HUB_TRUST_PROXY` only to the exact proxy IP/CIDR list, and configure that proxy to replace incoming
   forwarded headers. Leave it empty for a directly exposed BFF.
8. Start the BFF with `npm run hub:serve`.

Layer 2 deploys Discord and Google disabled in normal production. Existing users add another provider only
through layer 3's explicit reauthentication and **Link provider** flow; linking never consumes another campaign
invite. For isolated staging acceptance only, use fresh identities, configure
`HUB_AUTH_PROVIDERS=github,discord,google`, and run:

```bash
HUB_APP_ORIGIN=https://staging.example \
HUB_METRICS_TOKEN=... \
npm run hub:check-auth-first-enable
```

The command requires both providers to be `available`, snapshots their aggregate successful sign-in plus link
counters, and passes only after a new successful sign-in or link increments each provider's total. A partial
pass, provider reset, malformed response,
or timeout blocks enablement. It emits no subject, account, profile, or OAuth material. After layer 3, use the
same paired preflight before first production enablement. Independent emergency disablement is allowed only
after admission.

The process refuses to listen until PostgreSQL is reachable and the required ledger migration exists.
`/api/health` also returns 503 if readiness fails. See [migrations.md](migrations.md).

### r9 entitlement enablement

1. Verify migration 0009 and role grants on an isolated restored database.
2. Confirm every non-deleted current campaign owner, including archived/deleting owners, has exactly one active
   `campaign:create`; confirm role-only DM/co-DM accounts were not backfilled.
3. Confirm every configured operator UUID exists and has active `platform:operate` plus `campaign:create`.
   Run `npm run hub:check-account-entitlements` with the candidate environment; it performs the same add-only
   reconciliation and fails unless an active platform operator remains.
4. Complete provider reauthentication as one designated operator, grant and revoke a synthetic creator, and
   prove the revoked account receives `CAMPAIGN_CREATE_NOT_ENTITLED` with zero campaign/audit/event/outbox
   creation side effects.
5. Set `HUB_ACCOUNT_ENTITLEMENTS_ENABLED=true`, restart through the normal release path, and verify
   `account.entitlements.v1` in `/api/meta` and entitlement arrays in `/api/session`.
6. Only after that evidence may `HUB_INVITE_ACCOUNT_ADMISSION_ENABLED=true` be considered.

Rollback is application-only: set both switches false or deploy the previous compatible application. Leave
`hub.account_entitlements` and migration 0009 in place; never down-migrate or delete entitlement rows.
Before deploying the predecessor image, current code disables creator enforcement; predecessor account-status
writes ignore migration 0009's transaction-marked status guard rather than surfacing a raw database constraint
error.

Before rolling back to a GitHub-only image, prove every active account still has a GitHub identity. Set the
legacy allowlist only when the target image still requires it:

```bash
DATABASE_URL=... \
HUB_ROLLBACK_SUPPORTED_AUTH_PROVIDERS=github \
npm run hub:check-auth-rollback
```

Optional `HUB_ALLOWED_OAUTH_SUBJECTS=github:12345678` is read only by this legacy-image rollback preflight.
When supplied because the target image still enforces that allowlist, every active account needs a supported
identity present in it, including accounts originally admitted through an invite. The running r9 BFF does not
use it for admission. Exit status 2 blocks rollback without exposing account or subject identifiers. Follow the
[authentication provider registry runbook](runbooks/auth-provider-registry.md).

### Campaign rules policy switch

`HUB_CAMPAIGN_RULES_POLICY_ENABLED` gates schema-v2 campaign rules policy: the `campaign.rules_policy.v1`
capability in `/api/meta` and the `/api/campaigns/:campaignId/rules-policy` read, publish and activate routes.
Starting with r14, `compose.hub.yml` passes it to the BFF with a default of `false`, so deploying r14 alone changes
nothing. Whether it is on in production is host state. Verify it on the host; do not infer it from merged source,
the deployed tag, or this document.

To enable it, after explicit approval:

1. On the Oracle host, edit the protected deployment environment file `/home/ubuntu/ThelemarTools/.env.hub`
   (owner-only `0600`, outside Git) and add exactly this line:

   ```text
   HUB_CAMPAIGN_RULES_POLICY_ENABLED=true
   ```

   The BFF compares the value with exactly `true`. Unset, empty, `false`, `TRUE`, `1` or any other value means off.
2. Do not set or export it in the invoking shell. `deploy/hub/release.sh` refuses an ambient
   `HUB_CAMPAIGN_RULES_POLICY_ENABLED`, because Compose interpolation would let a shell value override the reviewed
   `.env.hub`.
3. Apply it through the normal [deploy and promote](runbooks/deploy-promote.md) procedure, which recreates the
   BFF. The BFF reads the value only at startup. Use either the next immutable r14-or-later tag or, for a
   configuration-only change to the currently deployed r14-or-later tag, the approved same-tag
   `--allow-redeploy` path. Never use raw Compose.
4. Verify that `/api/meta` lists `campaign.rules_policy.v1`. Record the release evidence's environment-file hash,
   never the file contents.

To disable it, remove that line from `.env.hub` or change it to `HUB_CAMPAIGN_RULES_POLICY_ENABLED=false`. Then use
the same approved release or same-tag redeploy, and verify that `campaign.rules_policy.v1` is gone from `/api/meta`.

Disabling the switch does not revert a campaign whose active rules version is schema v2:

- The schema-v2 routes stop being registered.
- Legacy rules activation refuses with `409 RULES_POLICY_REQUIRED` while the active version is schema v2. The DM
  therefore cannot switch that campaign back to legacy rules until the switch is on again.
- The Character Sheet and DM Screen fail closed for that campaign ("campaign rules unavailable — refresh or update
  this page").
- Server-side enforcement of the active schema-v2 version (the carry fence and content rules) continues, because
  it does not depend on the switch.

If those campaigns must stay usable with the switch off, a DM must activate an earlier schema-v1 rules version
while the switch is still on, through the policy activation flow, before you disable it.

Rollback interacts with the switch as follows. No schema change is involved: r14 adds no migration, and
catalog-1 schema-v2 policy documents are shared by r13, fallback B and r14. r15 adds catalog 2 (DM peer targeting
Off, stash self-service withdrawals On) and the legacy schema-1 `peerTargeting` key. B and r14 reject both, so an
active version of that kind makes its campaign unloadable there. Run the
[pre-rollback data-history fence](runbooks/rollback.md#pre-rollback-data-history-fence-r15-to-fallback-b-or-r14)
before rolling r15 back to either.

- **Rollback to a release older than r14.** This includes r13 (`f5ea711ab`) and fallback B
  (`hub-fallback-2026-10-30` → `2c03c17a`). Those releases' `compose.hub.yml` does not pass the switch, so the
  rolled-back BFF runs with it off whatever `.env.hub` says. Schema-v2 campaigns then behave as described above
  for a disabled switch until a forward r14-or-later release.
- **Qualified fallback B.** Fallback B was qualified with the switch off and with schema-v1 rules only. Its server
  reads, validates and enforces r14-written schema-v2 documents unchanged. The r14-or-later release engine's own
  Compose file would otherwise pass the `.env.hub` value through. To prevent that, `release.sh` pins
  `HUB_CAMPAIGN_RULES_POLICY_ENABLED=false` whenever it starts the qualified fallback or restores an active
  fallback. You do not have to remove the line from `.env.hub` before a fallback-B recovery. Do not try to turn the
  switch on while fallback B is serving traffic; that is an unqualified configuration.
- **Qualified protocol-7 fallback C.** `release.sh` derives the switch from C's bound manifest instead of pinning
  it: on only when `.env.hub` says exactly `true` and C's `switchStatesQualified.rulesPolicy` contains `true`.
  The environment alone never turns it on, and B or a manifest without a valid switch block always gets off. See
  [qualified fallback switches](runbooks/deploy-promote.md#qualified-fallback-switches).
- **Rollback to an r14-or-later release.** That release's Compose file passes `.env.hub` through again.

Rollback never restores a previous `.env.hub`. After any rollback or recovery, recheck `/api/meta` rather than
assuming the switch state.

### Party-stash self-service withdraw switch

`HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED` is the server gate for
[ADR 0021](adr/0021-opted-in-self-service-stash-withdrawals.md) self-service party-stash withdrawals. It is on only
when the value is exactly `true` **and** `HUB_CAMPAIGN_RULES_POLICY_ENABLED` is also exactly `true`. Then
`/api/meta` and `/api/session` list `party_stash.self_service_withdraw.v1`, and the rules-policy library offers the
*Self-service stash withdrawals* rule. Without it, a withdrawal `intent` is refused with
`TRANSFER_INTENT_UNSUPPORTED`, and publishing a policy that stores the stash opt-in is refused with
`RULES_CATALOG_UNSUPPORTED`.

The switch is global for the deployment, but it enables nothing by itself. Each campaign stays on DM-approved
**Request** until its DM opts in (step 5 below).

r15 and r15.2 BFFs read the variable, but their `compose.hub.yml` does not pass it through. Production therefore
ran with it off whatever `.env.hub` said. Starting with r16, `compose.hub.yml` passes it to the BFF with a default
of `false`, so deploying r16 alone changes nothing; r16 shipped inside r18, deployed 2026-12-04 with the switch
off.

**Status: enabled in production on 2026-12-04.** After the r18 deployment, `HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED=true`
was added to `.env.hub` (environment-file sha256 prefix `37c808aea90d4a93`) and applied by a same-tag r18 redeploy
(`./deploy/hub/release.sh --allow-redeploy hub-staging-2026-11-30-r18`; dry run `20261204T123708Z-…-442435`, release evidence
`20261204T123749Z-hub-staging-2026-11-30-r18-444239`, status `succeeded`). `/api/meta` now lists `party_stash.self_service_withdraw.v1`
alongside `campaign.rules_policy.v1`. Fallback C stays bound and is qualified with the stash switch both off and
on. Each campaign stays on DM-approved **Request** until its DM opts in (step 5 below). The steps below remain the
procedure for re-enabling after a disable. Whether the switch is on now is host state: verify it on the host; do
not infer it from merged source, the deployed tag, or this document.

**Keep the line across later releases.** Rollback never restores, and a release never edits, `.env.hub`. Any later
release or same-tag redeploy (including the r19 release and its
[DM typed-actions](#dm-typed-actions-switch) enable redeploy) keeps the stash on only while
`HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED=true` stays in `.env.hub`; removing it disables the stash for every
campaign.

**Rollback fence: read this before enabling.** Once the switch is on, the first DM who turns *Self-service stash
withdrawals* On stores a catalog-2 rules version. Fallback B, r14 and r14b cannot load that campaign, so from then
on rollback to them is forward-fix only. The
[interim operating rule](runbooks/rollback.md#pre-rollback-data-history-fence-r15-to-fallback-b-or-r14) keeps
this switch off until a fallback that reads catalog 2 is qualified. Enabling it is a separate, explicitly
approved decision that accepts that fence. Deploying r16 does not imply it. That condition has been met since r18:
fallback C reads catalog 2 and is qualified with the switch on, and since r18 applied `0015` no protocol-6 release
(B, r14, r14b, r15.2) may run against production anyway. The 2026-12-04 enablement accepted the fence.

To enable it, after explicit approval and only on an r16-or-later deployment:

1. Confirm that `/api/meta` already lists `campaign.rules_policy.v1`. If it does not, enable the
   [campaign rules policy switch](#campaign-rules-policy-switch) first; the stash switch has no effect without it.
2. On the Oracle host, edit the protected deployment environment file `/home/ubuntu/ThelemarTools/.env.hub`
   (owner-only `0600`, outside Git) and add exactly this line:

   ```text
   HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED=true
   ```

   The BFF compares the value with exactly lowercase `true`. Unset, empty, `false`, `TRUE`, `1` or any other value
   means off. Do not set or export it in the invoking shell: `deploy/hub/release.sh` refuses an ambient
   `HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED`, because Compose interpolation would let a shell value override
   the reviewed `.env.hub`.
3. Apply it through the normal [deploy and promote](runbooks/deploy-promote.md) procedure, which recreates the
   BFF. The BFF reads the value only at startup. Use either the next immutable r16-or-later tag or, for a
   configuration-only change to the currently deployed r16-or-later tag, the approved same-tag
   `--allow-redeploy` path (`./deploy/hub/release.sh --allow-redeploy <deployed-tag>`, with its normal dry run
   and typed confirmation). Never use raw Compose, and never `docker compose down`.
4. Verify that `/api/meta` lists both `campaign.rules_policy.v1` and `party_stash.self_service_withdraw.v1`. Record
   the release evidence's environment-file hash, never the file contents.
5. Campaign opt-in (DM, not operator). A DM or co-DM opens the Hub campaign page → *Campaign rules* → *Campaign
   rules library*, ticks *Allow self-service withdrawals* on the *Self-service stash withdrawals* rule, reviews
   *Before and after*, and chooses *Activate new version*. That
   activates a new immutable rules version, which is the catalog-2 point of no return above. Players with an owned
   Character Sheet then see **Withdraw** beside **Request** in the party stash. Requests stay DM-approved requests.
   Each campaign, including the enrolled multi-target campaign `0c149cf8…`, opts in separately; no operator or
   environment step is per campaign.

To disable it, remove that line from `.env.hub` or change it to
`HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED=false`. Then use the same approved release or same-tag redeploy, and
verify that `party_stash.self_service_withdraw.v1` is gone from `/api/meta`. Disabling stops new self-service
withdrawals everywhere, and Sheets fall back to **Request**. It never undoes completed withdrawals. Rules versions
that already store the opt-in stay catalog 2, so disabling does not reopen rollback to B, r14 or r14b. To stop
self-service for one campaign only, its DM turns the rule Off and publishes again.

Rollback and recovery:

- **Rollback to r15.2, r15 or older.** Not available since r18 applied `0015` (2026-12-04): no protocol-6
  release may run against schema `0015` or later, and r18's rollback target is fallback C (see
  [rollback](runbooks/rollback.md#r18-recovery-decision-forward-fix-only)). Before then, those releases'
  `compose.hub.yml` did not pass the switch, so a rolled-back BFF ran with it off whatever `.env.hub` said, and
  r15 and r15.2 still read catalog-2 rules versions.
- **Rollback to B, r14 or r14b.** Blocked by the catalog-2 fence above once any campaign has opted in. Run the
  [pre-rollback data-history fence](runbooks/rollback.md#pre-rollback-data-history-fence-r15-to-fallback-b-or-r14).
- **Qualified fallback B.** B predates ADR 0021 and does not read the variable. `release.sh` still pins
  `HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED=false` (with the rules switch) whenever it starts the qualified
  fallback or restores an active fallback. You do not have to remove the line from `.env.hub` first.
- **Qualified protocol-7 fallback C.** `release.sh` starts C with the switch on only when `.env.hub` says exactly
  `true`, C's `switchStatesQualified.stashSelfServiceWithdraw` contains `true`, and the rules switch derived the
  same way is on; otherwise off. With production's `.env.hub` as recorded on 2026-12-04 (rules and stash both
  `true`), a C start runs with the stash switch on. Evidence records `recovery_fallback_rules_policy`,
  `recovery_fallback_stash_withdraw` and `recovery_fallback_switch_source`. See
  [qualified fallback switches](runbooks/deploy-promote.md#qualified-fallback-switches).
- **Restore drill.** Each drill leg runs with the value its own release's `compose.hub.yml` would give it in
  production. It checks that `/api/meta` advertises `party_stash.self_service_withdraw.v1` only when both
  switches are on.

Rollback never restores a previous `.env.hub`. After any rollback or recovery, recheck `/api/meta`.

### DM typed-actions switch

`HUB_DM_TYPED_ACTIONS_ENABLED` is the server gate for DM-direct typed actions: the ten
[ADR 0023 counter-pack](adr/0023-typed-named-modifier-operations.md#counter-pack-r18) kinds (`hp.temp_set`,
`inspiration.set`, `exhaustion.adjust`, `resource.spend/restore`, `pact_slot.spend/restore`,
`hit_dice.spend/restore`, `death_save.set`) stored as v2 rows under migration `0016`. It is on only when the value
is exactly lowercase `true`. Then `/api/meta` and `/api/session` list `character.dm_typed_actions.v1`, the BFF
admits those kinds on `/actions` for DMs/co-DMs, and the campaign page's DM effect form shows its **Counters**
group. Without it, every counter kind gets the same `400 INVALID_REQUEST` as an unknown kind before any role or
state check, nothing is written, and the Counters group stays hidden and disabled. The switch is global for the
deployment; there is no per-campaign opt-in.

**Status: enabled in production since 2026-12-05.** r18 (`hub-staging-2026-11-30-r18`, deployed 2026-12-04)
shipped the counter pack dark: its `compose.hub.yml` hard-pins `HUB_DM_TYPED_ACTIONS_ENABLED: "false"`, and its
`release.sh` refuses any `.env.hub` value other than absent or exactly `false`. r19 (`hub-staging-2026-12-04-r19`,
tag object `5235295629b93f10af31e5570f7ba009c2d1b97e`, commit `fcad68d86ba027e0b7e411080809d4ba4daa7dfe`) makes the
switch operable: its `compose.hub.yml` passes `${HUB_DM_TYPED_ACTIONS_ENABLED:-false}` from `.env.hub` (default
off), its preflight accepts the line absent, exactly `true` or exactly `false`, and the campaign page gains the
DM Counters controls. r19 changes no SQL, route, store or protocol: it stays protocol 7 with migration `0016`
required. r19 was deployed on 2026-12-04 with the switch off (release evidence
`20261204T134532Z-hub-staging-2026-12-04-r19-470361`) and enabled on 2026-12-05 by a same-tag r19 redeploy
(release evidence `20261205T172932Z-hub-staging-2026-12-04-r19-987473`; environment-file sha256 prefix
`37c808aea90d4a93` → `9e9b7a2abbb8d0b8`). `/api/meta` (protocol 7) now lists `character.dm_typed_actions.v1`
alongside `party_stash.self_service_withdraw.v1` and `campaign.rules_policy.v1`, and no fallback is active. The
Counters UI has **not** been physically accepted: a physical DM game-day acceptance is still outstanding.
Whether the switch is on is host state: verify it on the host through `/api/meta`; do not infer it from merged
source, the deployed tag or this document.

**Unlike the stash switch, enabling it adds no rollback fence.** Counter-kind rows are already frozen in `0016`
and readable by r18 and by fallback C, both of which carry the kinds dark (see Rollback and recovery below).

**Party stash stayed enabled across r19.** Party-stash self-service withdrawals have been enabled in production
since 2026-12-04 ([status](#party-stash-self-service-withdraw-switch)).
`HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED=true` (and `HUB_CAMPAIGN_RULES_POLICY_ENABLED=true`) stayed in
`.env.hub` across both the r19 release and the DM typed-actions enable redeploy, and must stay across any later
disable, re-enable or rollback: edit only the `HUB_DM_TYPED_ACTIONS_ENABLED` line. Both r18's and r19's engines
accept the stash line from `.env.hub` (and refuse it from the invoking shell), and fallback C is qualified with it
on, so it changes nothing below. After each step, `/api/meta` must still list
`party_stash.self_service_withdraw.v1` and `campaign.rules_policy.v1`.

**The first r19 release ran on r18's engine, which refuses `true` (done).** `release.sh` always runs from the
deployed checkout, so the release that deployed r19 was executed by r18's `release.sh` (deployed checkout
`eaa97da2a`). That engine refuses `HUB_DM_TYPED_ACTIONS_ENABLED=true` in `.env.hub`, so r19 was released with the
line absent, and the switch was enabled in a second, separate step run by r19's own engine (see the
[r19 release order](runbooks/deploy-promote.md#r19-release-order-dm-typed-actions) for both steps' evidence):

1. **Done 2026-12-04.** r19 was released through the normal deploy and promote procedure with the line absent
   from `.env.hub`: the dry run `./deploy/hub/release.sh --dry-run <r19-tag>`
   (`20261204T134409Z-hub-staging-2026-12-04-r19-467626`), then the live `./deploy/hub/release.sh <r19-tag>` with
   its typed confirmation (`20261204T134532Z-hub-staging-2026-12-04-r19-470361`, `succeeded`, `previous_tag`
   `hub-staging-2026-11-30-r18`). It had no pending migration, so it was a plain release, not a forward fix, and
   fallback C stayed bound.
2. **Done 2026-12-05.** After the line was added (below), r19's engine applied it: dry run
   `20261204T141632Z-…-483132`, then the same-tag redeploy `20261205T172932Z-hub-staging-2026-12-04-r19-987473`
   (`succeeded`, `release_engine_source_sha` `fcad68d86…`).

To disable it, after explicit approval:

1. On the Oracle host, remove the line from `.env.hub` or change it to `HUB_DM_TYPED_ACTIONS_ENABLED=false`. Leave
   every other line, including the stash and rules lines, as it is.
2. Apply it through the approved same-tag redeploy (`./deploy/hub/release.sh --allow-redeploy <deployed-tag>`,
   normal dry run first, human-typed confirmation; never `--yes`).
3. Verify that `character.dm_typed_actions.v1` is gone from `/api/meta` and that the stash and rules capabilities
   are still listed. Disabling stops new counter actions; it never undoes applied ones, and their events and owner
   notices stay in history.

To enable it again (as was done on 2026-12-05), after explicit approval and only on an r19-or-later deployment:

1. On the Oracle host, edit the protected deployment environment file `/home/ubuntu/ThelemarTools/.env.hub`
   (owner-only `0600`, outside Git) and add exactly this line, or change an existing `false` to it:

   ```text
   HUB_DM_TYPED_ACTIONS_ENABLED=true
   ```

   The BFF compares the value with exactly lowercase `true`. r19's preflight accepts only the line absent, exactly
   `true` or exactly `false`; any other spelling (`TRUE`, `1`, `yes`, empty) is refused rather than guessed. Do not
   set or export it in the invoking shell: `deploy/hub/release.sh` refuses an ambient
   `HUB_DM_TYPED_ACTIONS_ENABLED`, because Compose interpolation would let a shell value override the reviewed
   `.env.hub`.
2. Apply it with r19's own engine through the approved same-tag redeploy, which recreates the BFF (the BFF reads
   the value only at startup): first the normal dry run, then
   `./deploy/hub/release.sh --allow-redeploy <r19-tag>` with its human-typed confirmation. Never use `--yes`, raw
   Compose, or `docker compose down`. A later immutable r19-or-later tag also applies it.
3. Verify that `/api/meta` lists `character.dm_typed_actions.v1`. Record the release evidence's environment-file
   hash, never the file contents. A DM or co-DM then sees **Counters** in the campaign page's DM effect form.

Rollback and recovery:

- **Rollback from r19 to r18.** r19 is deployed and r18 is the previous release and application-only rollback
  target. r18's `compose.hub.yml` hard-pins the switch `false`, so the rolled-back BFF runs
  with it off and stops advertising the capability whatever `.env.hub` says. Counter-kind history written under
  r19 stays readable: r18 contains the kinds, dark. r19 adds no migration, so this is an application-only
  rollback. Whichever engine performs it, afterwards r18's checkout, and so r18's `release.sh`, is the deployed
  one, and that engine **refuses `.env.hub` `true`**. Before any later invocation of r18's `release.sh` (a dry
  run, release or redeploy), change the line back to `false` or remove it. Production's `.env.hub` holds `true`
  since 2026-12-05, so this reset is required. Keep the stash line `true`: r18 passes it through.
- **Qualified fallbacks B and C.** Neither was qualified with the capability on. `release.sh` pins
  `HUB_DM_TYPED_ACTIONS_ENABLED=false` whenever it starts the qualified fallback or restores an active fallback,
  even when `.env.hub` says `true`, and records `recovery_fallback_dm_typed_actions=false`; you do not have to
  remove the line first. Fallback C was qualified reading counter-kind history with the switch off: a replay of a
  counter command gets the dark gate's `400 INVALID_REQUEST`, with no new events and unchanged state. See
  [qualified fallback switches](runbooks/deploy-promote.md#qualified-fallback-switches).
- **Restore drill.** Each BFF leg runs with the value its own release's `compose.hub.yml` would give it in
  production: on only when that file interpolates the switch (r19 and later) and `.env.hub` says exactly `true`;
  r18's hard pin and every fallback leg run it `false`. Each leg checks that `/api/meta` advertises
  `character.dm_typed_actions.v1` exactly when its switch is on. A drill started under the earlier script has no
  recorded decision and must restart from preflight.

Rollback never restores a previous `.env.hub`. After any release, rollback or recovery, recheck `/api/meta`.

## Backup

The Oracle deployment creates encrypted portable snapshots through the `backup` Compose profile. The
unencrypted command below remains a local development reference only:

```bash
DATABASE_URL=... npm run hub:backup -- backups/hub-YYYY-MM-DD.dump
```

The command refuses to overwrite an existing file. Store backups encrypted outside the application host.

## Restore drill

Never test restores against production. Provision an empty drill database, then:

```bash
DATABASE_URL=postgresql://.../hub_restore_drill \
HUB_RESTORE_CONFIRM=RESTORE \
npm run hub:restore -- backups/hub-YYYY-MM-DD.dump
```

After restore:

1. Start the BFF against the drill database and check `/api/health`.
2. Verify account, campaign, membership, character, audit, event, outbox, normalized multi-target history, and
   `hub.semantic_multi_target_usage` counts. A marker present in the source backup must remain present after
   restore; an unused schema must restore with the marker absent.
3. Sign in with an existing test account and open a representative campaign.
4. Record the backup timestamp, restore duration, checks, and operator.
5. Destroy the drill database.

The 2026-09-12 Oracle drill met the documented objectives: RPO 3,865 seconds and continuous RTO 6,772 seconds,
with exact-r7 authenticated workflows, exact-r6 compatibility on schema `0007`, exact-r7 return, and complete
disposable cleanup. Repeat at least every 35 days and after a material recovery-path change. The latest recorded
isolated restore drill is `20261204T101555Z-5cc4d2`, credited 2026-12-04 10:25Z (RTO 325 s, RPO 28,391 s), so the
next is due by 2027-01-08; `deploy/hub/monitor-host.sh`, and
therefore `release.sh`, fails once restore-drill age exceeds 35 days.

## Retention and quotas

- Canonical character JSON is limited to 1.5 MB after every import, patch, grant, action, and transfer.
- Command receipts expire after 24 hours and character-returning receipts store only a character reference.
- Invite-creation receipts store no raw invite. The BFF reconstructs an exact retry with
  `HUB_INVITE_TOKEN_SECRET`.
- Run `PostgresHubStore.pDeleteExpiredCommandReceipts()` from the scheduled maintenance worker until it
  returns zero. The expiry index keeps this bounded cleanup efficient.
- Domain-event replay and immutable audit retention remain separate policies; do not delete audit rows as
  part of receipt cleanup.

Maintenance is a singleton advisory-locked bounded one-shot. Oracle timer units are checked in; installation,
enablement, and scheduled execution evidence passed for V1-G1:

```bash
DATABASE_URL=... HUB_MAINTENANCE_BATCH_SIZE=1000 npm run hub:maintenance
```

It removes expired receipts, old published outbox rows, expired/revoked sessions/invites, and old leases,
then processes due deletion. User-visible domain/audit/roll/action history is preserved. The result lists
both `purgedAccountIds` and `blockedAccountIds`; blocked ids are alerts.

Encrypted backup:

```bash
DATABASE_URL=... \
HUB_OPERATIONS_DATABASE_URL=... \
HUB_BACKUP_ENCRYPTION_KEY=... \
npm run hub:backup:encrypted -- /secure/path/hub-YYYY-MM-DD.dump.enc
```

See [observability.md](observability.md) and [backup/restore runbook](runbooks/backup-restore.md).

## Secret and session rotation

- Rotating `HUB_COOKIE_SECRET` invalidates all cookies.
- Rotating `HUB_CSRF_SECRET` invalidates issued CSRF tokens; clients refresh `/api/session`. Invite tokens use
  the independent invite-token secret and are unaffected.
- Rotating `HUB_INVITE_TOKEN_SECRET` prevents reconstruction of raw tokens for outstanding invite-creation
  receipt retries unless the old key remains in `HUB_INVITE_TOKEN_PREVIOUS_SECRETS`. Add the new current key,
  retain prior keys newest-first for at least 24 hours, then remove expired keys. Existing distributed invite
  links continue to validate against stored hashes. More than four total keys or duplicate/short keys fail startup.
- Rotate the GitHub client secret through the provider and deployment secret manager.
- Revoke individual browser sessions through the database/admin path; logout revokes the current token.

## Database roles

Provision role identities/passwords in the provider, then grant least privilege as the migration owner:

```bash
DATABASE_URL=... \
HUB_RUNTIME_DB_ROLE=hub_runtime \
HUB_BACKUP_DB_ROLE=hub_backup \
npm run hub:grant-roles
```

The runtime connection string used by `hub:serve` should belong to `hub_runtime`; migration and grant commands
use the schema owner. The runtime role receives only `SELECT, INSERT` on
`hub.semantic_multi_target_usage`; it must not receive `UPDATE` or `DELETE`. The backup command should use the
read-only backup role and must include the usage marker when the provider permits.

## Current launch gaps

- complete the physical [one-DM/two-player game day](runbooks/private-game-day.md) and record the explicit
  private-launch go/no-go.

See the [living roadmap](roadmap.md) and [runbooks](runbooks/README.md).
