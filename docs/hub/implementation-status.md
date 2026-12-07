# Campaign Hub implementation status

> **Last updated:** 2026-12-07
> **Owner:** Campaign Hub maintainers

## Status

### Current deployment — r19 (2026-12-04)

Oracle runs annotated release `hub-staging-2026-12-04-r19` (tag object
`5235295629b93f10af31e5570f7ba009c2d1b97e`) at `fcad68d86ba027e0b7e411080809d4ba4daa7dfe`, the tip of
`origin/multiplayer-hub`. It was released in the two separately approved steps of the
[r19 release order](runbooks/deploy-promote.md#r19-release-order-dm-typed-actions):

1. **Release with the switch off (2026-12-04).** r18's engine (deployed checkout `eaa97da2a`) released r19 with
   the `HUB_DM_TYPED_ACTIONS_ENABLED` line absent from `.env.hub` or exactly `false` (the only values that engine
   accepts): dry run
   `20261204T134409Z-hub-staging-2026-12-04-r19-467626`, then the live release
   `20261204T134532Z-hub-staging-2026-12-04-r19-470361` (status `succeeded`, `previous_tag`
   `hub-staging-2026-11-30-r18`). There were no pending migrations, so it was a plain release, not a forward fix,
   and fallback C `hub-fallback-2026-11-30` stayed bound (manifest sha256 `892bc030…`, qualification
   `db6e5cf6…`).
2. **DM typed actions enabled (2026-12-05).** `HUB_DM_TYPED_ACTIONS_ENABLED=true` was added to `.env.hub`
   (environment-file sha256 prefix `37c808aea90d4a93` → `9e9b7a2abbb8d0b8`) and applied by r19's own engine: dry
   run `20261204T141632Z-…-483132`, then the same-tag `--allow-redeploy hub-staging-2026-12-04-r19` release
   `20261205T172932Z-hub-staging-2026-12-04-r19-987473` (status `succeeded`, `release_engine_source_sha`
   `fcad68d86…`).

Production serves realtime protocol 7 with the migration ledger `0001`–`0016` (r19 added none), and no fallback
is active. `/api/meta` lists `character.dm_typed_actions.v1`, `party_stash.self_service_withdraw.v1` and
`campaign.rules_policy.v1`, plus the earlier capabilities. DMs and co-DMs now see the **Counters** group in the
campaign page's DM effect form (see the [r19 release notes](#r19-release-notes--dm-typed-actions-deployed-2026-12-04-enabled-2026-12-05)).
Multi-target operations stay enrolled only for campaign `0c149cf8…`, and each campaign stays on DM-approved stash
Request until its DM opts in to self-service withdrawals. Verify any switch on the host (`/api/meta`), not from
this record.

**Rollback.** r18 (`hub-staging-2026-11-30-r18`) is the previous release and the application-only rollback
target (r19 adds no migration); fallback C stays the bound qualified fallback and runs DM typed actions off.
r18's `compose.hub.yml` hard-pins the switch off and r18's engine refuses `.env.hub`
`HUB_DM_TYPED_ACTIONS_ENABLED=true`, so before any r18-engine dry run, release or redeploy, reset that line to
`false` or remove it. Keep `HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED=true` and
`HUB_CAMPAIGN_RULES_POLICY_ENABLED=true`. r15.2 and every other protocol-6 binary must never be restarted against
schema `0015` or later (see [rollback](runbooks/rollback.md#r18-recovery-decision-forward-fix-only) and
[operations](operations.md#dm-typed-actions-switch)).

**Outstanding.** The Counters UI has **not** been physically accepted: a physical DM game-day acceptance is still
due, so GD-FIND-010's counter slice is deployed and enabled but not physically closed. No r19 restore-drill
target is pinned yet: the registry's default target is still r18, and an r19 post-deploy repin (as was done for
r18) has not been decided or done. The latest credited restore drill remains `20261204T101555Z-5cc4d2`, next due
by 2027-01-08. GD-FIND-016 physical retest and the private-launch GO/NO-GO (currently NO-GO) remain open.

### Current deployment — r18 (2026-12-04)

> **Historical (superseded 2026-12-04).** r19 replaced r18 at about 13:45Z the same day; see
> [Current deployment — r19](#current-deployment--r19-2026-12-04). r18 is the previous release and the
> application-only rollback target. This section describes r18 while it was deployed; the heading is kept so
> existing links resolve. Fallback C, the party-stash enablement and the credited restore drill below still hold;
> the next drill's target is an open item under r19 (see its **Outstanding** paragraph).

Oracle ran annotated release `hub-staging-2026-11-30-r18` (tag object
`874003fc5fd898f701eb9745c807fb3ca18d3151`) at `eaa97da2a52a56b4a2fdc1272557780263220ee0`, deployed at about
11:12Z on 2026-12-04 through the two-hop
[r18 release-engine transition](runbooks/deploy-promote.md#r18-release-engine-transition):

1. **Engine hop.** `hub-maintenance-2026-12-04-r18` (E18, `0efbf7c5fb8ea81f11183dc3d9a444442886e5fc`) was
   released by r15.2's engine, bound to fallback B, with no migrations (evidence
   `20261204T110513Z-hub-maintenance-2026-12-04-r18-404724`).
2. **r18 forward-fix release.** r18 was released by E18's engine (`release_engine_source_sha` `0efbf7c5…`,
   script sha256 `4bc739e6…`, helper sha256 `94027b17…`), bound to fallback C `hub-fallback-2026-11-30`
   (protocol 7, schema-compatible through `0016`), after a verified pre-release backup; it applied migrations
   `0015` and `0016` (evidence `20261204T111149Z-hub-staging-2026-11-30-r18-411965`). `/api/meta` reports
   `protocolVersion` 7, the containers are healthy and no fallback is active. BFF image
   `sha256:3474715b6017abfd846f8ad875f68205dd013af373a56b71421ca8aa4844802c`, static image
   `sha256:5fdf16a9df33379a183affa2b5cf615a175c9d034aa943c567ae2464585bc652`.

Production then served realtime protocol 7 with the migration ledger `0001`–`0016` (unchanged under r19).
Fallback C (`hub-fallback-2026-11-30`) became the active qualified fallback and rollback target (it stays the
bound qualified fallback under r19). r15.2, E18 and every
other protocol-6 binary (r15, r14b, fallback B) must never be restarted against schema `0015` or later; rollback
means fallback C, not an r15.2 restart (see the [r18 recovery decision](runbooks/rollback.md#r18-recovery-decision-forward-fix-only)).
r16 and r17 were never tagged separately; their work rides inside r18. See the
[r18 release notes](#r18-release-notes-deployed-2026-12-04).

Enabled capability is separate from deployment, and the r18 release itself changed none: multi-target operations
(ADR 0020; HW/MHW/LoH healing workflow) are enrolled only for campaign `0c149cf8…` since 2026-11-04; other
campaigns remain default-off. DM typed actions stayed dark under r18 (`character.dm_typed_actions.v1` was not
advertised); r19 made the switch operable and it was enabled on 2026-12-05 (see
[Current deployment — r19](#current-deployment--r19-2026-12-04)).

**Party-stash self-service withdrawals enabled (2026-12-04).** After the r18 deployment,
`HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED=true` was added to `.env.hub` (environment-file sha256 prefix
`37c808aea90d4a93`) and applied by a same-tag r18 redeploy (`--allow-redeploy hub-staging-2026-11-30-r18`; dry run
`20261204T123708Z-…-442435`, release evidence `20261204T123749Z-hub-staging-2026-11-30-r18-444239`, status `succeeded`). `/api/meta`
now lists `party_stash.self_service_withdraw.v1` alongside `campaign.rules_policy.v1`. Fallback C stays bound and
is qualified with the stash switch both off and on. Each campaign stays on DM-approved Request until its DM opts in
through *Campaign rules* → *Self-service stash withdrawals* (see
[operations](operations.md#party-stash-self-service-withdraw-switch)). Verify any switch on the host
(`/api/meta`), not from this record.

The GD-FIND-010 disease-marker subset ships in the r18 tag and is therefore deployed with it.

GD-FIND-016 (an r13 play-test report that Mass Healing Word could be cast but regained no HP, and that Lay on
Hands might still be broken): its fix lane (`31a9cf0b4`) shipped in r14b and is carried by r15.2, r18 and the
deployed r19. The source may finalize a multi-target operation once one leg is approved, the Sheet's Apply step is
prominent, and the favourites Lay on Hands **Use** goes through Hub healing (see the
[backlog](game-day-backlog.md#prioritized-findings)). Physical retest remains open, so the finding is not
physically closed.

The latest credited isolated restore drill is `20261204T101555Z-5cc4d2` (r15.2 with prior r15, plus the
DRILL-REPIN r18 forward-copy leg; RTO 325 s, RPO 28,391 s; acknowledged 2026-12-04 10:25Z). The next is due by
2027-01-08 under the 35-day restore-drill limit, and earlier after a material recovery-path change such as a new
migration. The post-deploy repin has pinned the r18 registry entry (default target r18, rollback leg fallback C)
in the repository; the host pin checkout update and recovery-driver rebuild are pending (see
[post-deploy repin](runbooks/backup-restore.md#post-deploy-repin-after-the-r18-schema-window-release-succeeded)).
The next drill uses the r18 target with the C rollback leg and has no forward-copy leg. Physical retest and the
private-launch GO/NO-GO (currently NO-GO) remain open.

### r19 release notes — DM typed actions (deployed 2026-12-04, enabled 2026-12-05)

Tagged `hub-staging-2026-12-04-r19` (tag object `5235295629b93f10af31e5570f7ba009c2d1b97e`, commit
`fcad68d86ba027e0b7e411080809d4ba4daa7dfe`), **deployed 2026-12-04 and enabled 2026-12-05** (see
[Current deployment — r19](#current-deployment--r19-2026-12-04)), but **not yet physically accepted**: the DM
game-day acceptance of the Counters UI is outstanding. Over r18 it adds:

- **Operable switch.** `compose.hub.yml` passes `HUB_DM_TYPED_ACTIONS_ENABLED: ${HUB_DM_TYPED_ACTIONS_ENABLED:-false}`
  from `.env.hub` instead of r18's hard-pinned `"false"`; the BFF is on only for exactly `true`. `release.sh`
  preflight (`assert_dm_typed_actions_config`) accepts the line absent, exactly `true` or exactly `false` and
  refuses anything else, and still refuses a value in the invoking shell. Qualified fallbacks B and C stay pinned
  `false` (`recovery_fallback_dm_typed_actions=false`) even when `.env.hub` says `true`.
- **Restore drill.** `restore-drill.sh` gives each BFF leg the value its own release's `compose.hub.yml` would
  (on only when it interpolates the switch and `.env.hub` says exactly `true`; r18 and every fallback leg off) and
  checks `/api/meta` per leg. A drill started under the earlier script must restart from preflight.
- **DM UI.** The campaign page's DM effect form gains a **Counters** group for all ten counter kinds, hidden and
  disabled unless `/api/meta` advertises `character.dm_typed_actions.v1`, with client bounds mirroring the
  server's, a resource picker over the target's feature uses and item charges, and exact-command retry as for
  named modifiers. A Hub Playwright spec covers a DM counter flow; the E2E test server enables the switch.
- **No SQL, route, store or protocol change.** Protocol stays `7` and the required migration stays `0016`.
- **Two-step operator sequence (done).** r18's engine (then deployed) refuses `.env.hub` `true`, so r19 was
  released first with the line absent or `false` (2026-12-04, evidence `20261204T134532Z-hub-staging-2026-12-04-r19-470361`),
  then enabled by r19's own engine with a same-tag `--allow-redeploy` (2026-12-05, evidence
  `20261205T172932Z-hub-staging-2026-12-04-r19-987473`); see [operations](operations.md#dm-typed-actions-switch)
  and [r19 release order](runbooks/deploy-promote.md#r19-release-order-dm-typed-actions).
- **Party stash stayed on.** Party-stash self-service withdrawals have been enabled in production since 2026-12-04
  (see [Current deployment — r18](#current-deployment--r18-2026-12-04)), so
  `HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED=true` (with `HUB_CAMPAIGN_RULES_POLICY_ENABLED=true`) stayed in
  `.env.hub` across the r19 release and the enable redeploy, and must stay across later releases. This changes no r19 qualification assumption: both
  engines accept that line from `.env.hub`, r19 changes no stash code, and fallback C is qualified with the stash
  switch both off and on.

### Current deployment — r15.2 (2026-11-29)

> **Historical (superseded 2026-12-04).** r18 replaced r15.2; see
> [Current deployment — r18](#current-deployment--r18-2026-12-04). r15.2 is the previous protocol-6 release and
> must never be restarted against schema `0015` or later. This section describes r15.2 while it was deployed; the
> heading is kept so existing links resolve.

Oracle ran annotated release `hub-staging-2026-11-29-r15.2` (tag object
`19044975e92cef9d4e85e0d777b0c6b298b4cfd9`) at `d60b1a9a03d71c47306c06934e8e9d501ea92006`, with
`hub-staging-2026-11-28-r15` (`0978db25405fc26512ec5b785cd6a5bd5e5a5e61`) as its preserved previous release, as
recorded by the credited 2026-11-29 restore drill. It served realtime protocol 6 with the migration ledger
through `0014`; no later migration exists on this line. r15.2 is r15 plus the r15.1 browser fixes (sign-out
fence and bfcache/failed-logout recovery, navigation-teardown error suppression, transfer-authority and balance
recovery), the multi-target finalize deadlock fix (character locks taken in id order on event replay) and E2E/test
flake fixes. Its tag-scoped Campaign Hub validation run
[46262053718](https://github.com/TrueMichato/ThelemarTools/actions/runs/46262053718) passed all four jobs.
See the [r15 release notes](#r15-release-notes-deployed-as-r152) for the r15 content and its rollback fence.

Release history since r13, all protocol 6 with no migration after `0014`:

- `hub-staging-2026-11-27-r13` (`f5ea711ab`) — deployed 2026-11-27; now historical (see below).
- `hub-staging-2026-11-27-r14` (`33059ad4b`) — tagged, **never deployed**: superseded by r14b because of a HIGH
  libzstd1 CVE in its BFF image.
- `hub-staging-2026-11-28-r14b` (`4883bde0a`) — r14 plus the libzstd1 CVE-2026-124851 image patch and a
  secret-scan false-positive fix; deployed with r13 preserved. Its restore drill `20261128T192634Z-27c72d`
  failed only in its Playwright step and was never credited.
- `hub-staging-2026-11-28-r15` (`0978db254`) — deployed; preserved as r15.2's previous release.
- `hub-staging-2026-11-29-r15.1` (`c2911260e`) — tagged, **never deployed**: superseded by r15.2.
- `hub-staging-2026-11-29-r15.2` (`d60b1a9a0`) — deployed 2026-11-29; replaced by r18 on 2026-12-04 (see
  [Current deployment — r18](#current-deployment--r18-2026-12-04)).

While r15.2 was deployed, party-stash self-service withdrawals were off: neither r15's nor r15.2's
`compose.hub.yml` passes `HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED` through.

### r18 release notes (deployed 2026-12-04)

r18's recovery fallback **C** is commit `7d690301b6ce66eada8c3930ed6cbc13dadadd69`: the frozen r18 feature tree
plus a qualification-harness-only fix, with runtime files unchanged. C is tagged `hub-fallback-2026-11-30`
(annotated object `ff21f53cb2f2a82f171a8abe5f80ef248fbbf9ba`, commit `7d690301b6ce66eada8c3930ed6cbc13dadadd69`).
Its binding protocol-7 qualification, run `hub-bq-54c49155` on candidate `6b42ababc38de8357bd89dc0e9e170f868a41b50`,
passed 1284 checks across the superset, exact, p7-stash-off and p7-stash-on legs, with a configuration binding
equal to the host's. The qualified-fallback manifest (SHA-256
`892bc030642476c4930a5252d7422c9e2b0a2acc7101339c7e4bd9bd471accc1`) and its evidence are installed on the host at
mode `600`, C's images are loaded there with matching IDs, and a read-only history preflight with C's descriptor
returned compatible (exit 0, no blockers). The credited DRILL-REPIN forward-copy drill is done
(`20261204T101555Z-5cc4d2`, 2026-12-04), and the release window (backup, dry run and release) ran on 2026-12-04
(see the [release order](runbooks/deploy-promote.md#r18-qualification-and-release-order-fallback-c)). The release
candidate is that commit plus documentation-only commits and one base-OS package patch: the zlib1g CVE-2026-85091
image patch, which makes the BFF image install `zlib1g` at least `1:1.2.13.dfsg-1+deb12u1` (HIGH finding in the
image scan), with the matching build guard in `server/Dockerfile` and CI check in `.github/workflows/hub.yml`. It
was reviewed as having no persisted-shape change (no `server/src`, migration, `js` or protocol change), so it does
not require requalifying C. Images built from C, the ones C's qualification binds, still carry `zlib1g`
`1:1.2.13.dfsg-1`: Node bundles its own zlib and does not load the system library, and those images run only
during recovery. The release candidate is tagged: annotated `hub-staging-2026-11-30-r18` (tag object
`874003fc5fd898f701eb9745c807fb3ca18d3151`, commit `eaa97da2a52a56b4a2fdc1272557780263220ee0`) is created and
pushed, and its CI run `46475354564` was green on all four jobs. It was deployed on 2026-12-04 (see
[Current deployment — r18](#current-deployment--r18-2026-12-04)); r16 and r17 have no tags of their own. r18
serves realtime protocol 7 and needs the migration ledger through `0016`. Over r15.2 it adds:

- **r16 maintenance.**
  - `compose.hub.yml` now passes `HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED` through, default `false`.
  - The restore drill checks rollback authentication without the legacy OAuth-subject allowlist by default.
  - Fixes: authority is re-checked before replays; the Character Sheet derives spells' concentration and ritual
    flags from spell data when loading a save and repairs wrongly flagged saves; expected, handled Hub states are
    no longer logged as console errors (CONSOLE-FIND-1..3).
- **r17 gameplay.**
  - **Campaign rules authority.** The DM's active rules version is applied as an overlay on every campaign
    character. Writes that change a rule-governed field must name the active rules version.
  - **Linguistics (D3).** The Thelemar Linguistics bonus follows the campaign setting.
  - **Critical rolls (D5).** Under TGTT Critical Rolls, a kept natural 20 adds +5 and a kept natural 1
    subtracts 5. This applies to ability checks, saves, skill and tool checks, concentration and end-of-state
    saves, initiative and generic d20 rolls. Attacks, death saves and table rolls are excluded. Dice are still
    rolled in the browser (advisory; [ADR 0024](adr/0024-critical-roll-authority.md)).
  - **Exhaustion (Wave D).** The Character Sheet, the Party Tracker and Hub projections share one exhaustion
    module.
- **GD-FIND-010 DM counter pack (built in, dark in r18).**
  - Migration `0016` admits ten DM-direct typed actions: `hp.temp_set`, `inspiration.set`, `exhaustion.adjust`,
    `resource.spend/restore`, `pact_slot.spend/restore`, `hit_dice.spend/restore` and `death_save.set`.
  - r18 keeps them **off**. `compose.hub.yml` hard-pins `HUB_DM_TYPED_ACTIONS_ENABLED` to `"false"`, release
    preflight refuses any other value, and `character.dm_typed_actions.v1` is not advertised.
  - The BFF answers these kinds with 400 as if they were unknown. The DM UI and an operable switch shipped in
    [r19](#r19-release-notes--dm-typed-actions-deployed-2026-12-04-enabled-2026-12-05), deployed 2026-12-04
    and enabled 2026-12-05.
- **Structured-action replay (A2).** An exact retry of a structured action (same caller, same idempotency key)
  is checked against the caller's *current* seat, role and authority before the stored result is returned. The
  replay is also shaped by that current authority, in both stores. A caller who has since lost access no longer
  gets the stored outcome.
- **Release safety.**
  - `release.sh` refuses a migration the previous application cannot run against unless the operator passes
    `--accept-forward-fix=<full sha>` bound to a qualified fallback.
  - `server/scripts/qualify-recovery-fallback.mjs` qualifies a protocol-7 fallback against every `0016` kind.
  - The recovery descriptor is version 2.
  - A fallback's rules-policy and stash switches come from its qualified switch contract. Each is on only when
    `.env.hub` enables it *and* the fallback was qualified with it on. DM typed actions are always off on a
    fallback.

**Migrations.** Both are expand-only and `previousAppCompatible: false`, so no protocol-6 application (r15.2,
r15, r14b or fallback B) can run against a database that has them:

- **`0015`** ([ADR 0022](adr/0022-member-provider-disclosure-consent.md)) adds per-membership provider-label
  consent. It adds `provider_labels_shared` (default false) and a consent context to `hub.memberships`, plus a
  trigger that resets consent when membership status changes. It may rewrite or lock `hub.memberships`.
- **`0016`** ([ADR 0023](adr/0023-typed-named-modifier-operations.md)) adds typed named-modifier operations at
  operation version 2: `named_modifier` add/update/remove, disease and spell effect groups, `hp.temp_grant`, and
  the ten counter-pack kinds. It
  replaces the semantic-operation version check with a constraint that admits version-2 rows only as applied,
  DM-direct operations.

**Rollback decision: forward-fix only.** Plainly:

1. **Before migrations run, nothing has changed.** A failure in preflight, planning or backup leaves r15.2
   serving. (This was the 2026-12-04 cutover position; r18 is now deployed with `0015`/`0016` applied.)
2. **Once `0015` is applied, there is no way back to protocol 6.** r15.2, r15, r14b and fallback B must never
   run against the migrated database again.
3. **Recovery is to qualified fallback C, not B.** If the release fails after migrating, `release.sh` stops the
   BFF and starts C's pinned images, but only if C's history preflight passes. Otherwise the Hub stays isolated
   until an operator either restores the pre-release backup, losing every write since, or ships a forward fix.
4. **The operator must acknowledge this.** Pass `--accept-forward-fix=<full sha>` and type the
   `FORWARD-FIX` confirmation; do not use `--yes`.
5. **Timing.** Release in a maintenance window (SCHEMA-WINDOW) on or before **2026-12-27**. The current drill
   credit lapses about **2027-01-08**. **The window ran on 2026-12-04:** r18 was released, `0015` and `0016` were
   applied, and fallback C is the active rollback target (see
   [Current deployment — r18](#current-deployment--r18-2026-12-04)).
   **DRILL-REPIN is complete (2026-12-04).** `restore-drill.sh`'s forward-copy leg
   (`fwd-migrate --r18-tag <tag>`, `fwd-prove`), merged at `5c2725a74`, ran in credited drill
   `20261204T101555Z-5cc4d2` of then-deployed r15.2: on the restored copy it applied exactly `0015`/`0016` from
   `hub-staging-2026-11-30-r18` with a migrate image rebuilt from the tag's source (not the image `release.sh`
   deploys), leaving semantic-operation history unchanged at version 1, and fallback C's exact images served
   protocol 7 against it with the ledger unchanged. **Post-deploy repin:** after the r18 release,
   `print-target-entry --release-tag hub-staging-2026-11-30-r18` printed the r18 target on the host, and the
   registry is pinned in the repository (repin commit: default target r18, C as `rollbackFallback`); the host pin
   checkout update and recovery-driver rebuild (recipe steps 3–4) are pending. The next drill uses the r18 target
   with the C rollback leg and no forward-copy leg.
6. **Switches after r18.** Stash self-service withdrawals stayed **off** until enabled separately: `.env.hub`, the
   rules policy on, and the DM's rule (see [operations](operations.md#party-stash-self-service-withdraw-switch)).
   The operator switch was enabled on 2026-12-04 by a same-tag r18 redeploy (release evidence
   `20261204T123749Z-hub-staging-2026-11-30-r18-444239`); each campaign still needs its DM's opt-in.
   DM typed actions stayed dark in r18; the operable switch shipped in
   [r19](#r19-release-notes--dm-typed-actions-deployed-2026-12-04-enabled-2026-12-05), and production enabled it
   on 2026-12-05.

**Player- and DM-visible caveats:**

- **Rules changes reach projected stats without a character save.** When the DM activates a rules version, the
  campaign overlay is applied to every campaign character's projected ability scores, saves, skills, AC, speed,
  senses and Linguistics. HP is not affected. For example, turning the campaign Linguistics bonus on changes a
  peer's projected Linguistics even though that peer saved nothing. The Hub page, the DM Screen and the Sheet's
  peer-targeting list refetch when rules are activated.
- **Projected speed now reflects exhaustion.** Under 2024 exhaustion, each level subtracts 5 ft from every
  speed, so a walking speed of 30 ft is projected as 10 ft at exhaustion 4. 2014 and Thelemar exhaustion do not
  reduce projected speed, and projected save and skill modifiers are not adjusted for exhaustion.
- **Thelemar exhaustion can fall back to 2024.** If the TGTT master setting is explicitly **off**, Thelemar
  exhaustion plays as 2024 and caps at 6. A *missing* TGTT master setting counts as on, so Thelemar's cap of 10
  still applies. An unknown exhaustion setting also plays as 2024.
- **Stale rules identity gets 409.** A save that changes a rule-governed field without naming the current
  rules version gets 409 `POLICY_VERSION_STALE`. Governed fields include exhaustion, languages, the TGTT and
  exhaustion settings, and the rule-created Linguistics skill. The server now checks this before the
  content-policy `RULES_VERSION_STALE` check. The Character Sheet refetches the character, rebases the change
  under the current rules and retries; a real overlapping edit appears as a normal conflict.
- **Rules catalog wording changed.** The exhaustion entry now says such writes must name the active rules
  version and that every surface clamps the level to the system's maximum. The Linguistics entry says peer
  projections derive Linguistics under the campaign value.
- **Tabs cached from r15.2 must reload.** A protocol-6 tab keeps working until it touches named-modifier
  version-2 state. Then it gets 426 `PROTOCOL_UPDATE_REQUIRED`, or its socket closes with code 4001, and the
  player must reload.
- **DM exhaustion actions were not live in r18.** The server-side `exhaustion.adjust` rules are built but dark:
  - an over-cap stored level clamps instead of failing (stored 8, +1 under 2024 gives 6);
  - campaign rules govern the cap (Thelemar from the campaign gives 10; TGTT off caps a personal Thelemar
    choice at 6);
  - an unreadable rules version refuses the action;
  - only the DM-direct path evaluates it under the campaign settings, while the browser reconciler applies the
    character's own settings.

  Players and DMs saw none of this in r18. The DM controls shipped in
  [r19](#r19-release-notes--dm-typed-actions-deployed-2026-12-04-enabled-2026-12-05) and are live in production
  since 2026-12-05 (not yet physically accepted).

Operators: see [r18 qualification and release order](runbooks/deploy-promote.md#r18-qualification-and-release-order-fallback-c),
the [forward-fix release](runbooks/deploy-promote.md#forward-fix-release-migrations-the-previous-application-cannot-run-against)
and [qualified fallback switches](runbooks/deploy-promote.md#qualified-fallback-switches) procedures,
[protocol-6 clients](runbooks/deploy-promote.md#protocol-6-clients-against-a-protocol-7-server), the
[r18 recovery decision](runbooks/rollback.md#r18-recovery-decision-forward-fix-only) and
[DRILL-REPIN](runbooks/backup-restore.md#drill-repin-for-r18-migration-0016).

### r13 deployment (historical, 2026-11-27)

Annotated release `hub-staging-2026-11-27-r13` (tag object
`e21d7bb55ca01e60d62dd852a6a1f4f1f3d3aabc`) at `f5ea711ab1a6645090e6bb431e785ce95d1475f5` was promoted
2026-11-27 06:19Z by `deploy/hub/release.sh` with status succeeded and was later replaced by r14b. It served
realtime protocol 6 with the migration ledger through `0014`. Over `hub-staging-2026-10-30-r12`
(`3867e67049ca204898788a09c833bba96011ef2b`, the protocol-6/schema-0014 M gameplay release) it added the
2026-11-26 play-test fixes — healing spells and TGTT Paladin Lay on Hands, character onboarding
(create-in-campaign), the Campaign content panel and brew-versions routes, and the Character Sheet
refresh-churn fix — plus an apt/PAM security patch to the Hub BFF image. Statements below that call r13
"deployed" are dated to that period.

### r15 release notes (deployed as r15.2)

r15 was tagged as annotated `hub-staging-2026-11-28-r15` at `0978db25405fc26512ec5b785cd6a5bd5e5a5e61` and
deployed; its content is carried by r15.2 (see [its record](#current-deployment--r152-2026-11-29)), r18 and the deployed r19.
It serves realtime protocol 6, and its migration ledger still ends at `0014`. It builds on annotated
`hub-staging-2026-11-27-r14` (`33059ad4b`) and annotated `hub-staging-2026-11-28-r14b` (`4883bde0a`). Over r14
it adds:

- r14b's content: the libzstd1 image patch (CVE-2026-124851) and the secret-scan false-positive fix;
- B3 party-stash self-service withdrawals ([ADR 0021](adr/0021-opted-in-self-service-stash-withdrawals.md)).
  They are off by default behind `HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED` and the DM's rules setting;
- the DM peer-targeting policy (rules key `peer-targeting.enabled`);
- the unified rules catalog 2;
- Group 1 reviewed peer spells: Prayer of Healing, Mass Cure Wounds, Heal, and Lesser/Greater Restoration
  ([API reference](api-reference.md#group-1-reviewed-peer-spells-prayer-of-healing-mass-cure-wounds-heal-lessergreater-restoration)).
  These need no new switch, so they go live on deploy in campaigns that are already enrolled.
- the B4 inventory acceptance work (Memory/PostgreSQL conservation and contention, uncertain-outcome recovery);
- the fix that re-checks rules authority before replaying a stored rules-mutation receipt.

**Rollback decision: forward-fix only once new history exists.** Plainly:

1. **Deploying r15 is reversible.** Deploying r15 by itself writes nothing that r14b or fallback B
   (`hub-fallback-2026-10-30` → `2c03c17a`) cannot read. Rolling back to either is safe as long as no new
   history exists.
2. **The point of no return** is the first time either of these happens:
   - a DM turns peer targeting **Off** (this stores a rules version older releases cannot read: catalog 2, or
     a legacy version with a `peerTargeting` key);
   - anyone casts a **Group 1 spell** through the Hub (this stores a Group 1 operation row, even if it stays
     pending or fails).

   After that, r15 is **forward-fix only**. B, r14 and r14b cannot load a campaign whose active rules version
   is one of those (its campaign context returns HTTP 400). After a Group 1 cast, automated recovery keeps the
   Hub isolated instead of starting B.
3. **Keep the stash self-service flag off for r15.** Leave `HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED`
   unset or off. If it were on, the first DM to turn stash self-service withdrawals **On** would also store a
   catalog-2 rules version, which is another point of no return. r15's `compose.hub.yml` does not pass the flag
   through, so it stays off in r15 and r15.2 whatever `.env.hub` says. The r16 work, which ships inside the r18
   release (`hub-staging-2026-11-30-r18`, deployed 2026-12-04), passes it through (default `false`);
   see [operations](operations.md#party-stash-self-service-withdraw-switch).

Operators: see the [deploy and promote fence](runbooks/deploy-promote.md#r15-rollback-fence-forward-fix-once-new-history-exists)
and the [pre-rollback data-history fence](runbooks/rollback.md#pre-rollback-data-history-fence-r15-to-fallback-b-or-r14).

The remaining status below is dated source and qualification history; statements there that new gameplay is
"not deployed", or only "integrated in" an r14/r15 integration candidate, predate the release that later shipped
it (see the release history above).

Wave A0-A6 implementation, independent review, chosen-branch integration and publication completed at
`4d9a722075e74a5f48ac1500f4f1cb756ad4bf21`. All four exact-source jobs passed in
[CI run 38420205764](https://github.com/TrueMichato/ThelemarTools/actions/runs/38420205764).
The historical browser report is 57 first-attempt passes and one Cure Wounds retry pass, not 58 clean
first attempts. A controlled local regression reproduces the same missing-picker failure when actual
campaign-context installation is held; the follow-up page object waits for the existing installed-context,
recovery and event-sequence barrier before casting. It changes no product authority fence.

The sharing follow-up composes draft #289's outer disclosure with r11f's nested controls,
preserving drafts, focus, both entry paths and saved peer projections. Combined independent review passed;
the follow-up was published as `339ddf24c39317312a6ae8eb91408ae7f942cf0d`. It is an ancestor of r13
(`f5ea711ab`, 2026-11-27) and of r15.2, r18 and the deployed r19, and does not change #289's PR state. The commit also bounds completed hook Jest runs with `--forceExit`, preserving test
selection and failing exit statuses after an observed open-handle pre-commit hang.
Wave B's B0 shared transfer wording and truthful terminal-outcome/failed-refresh recovery are published.
B1/B2 is locally committed at `281b505b48a5405092cec26d823e31fad80c8de7` and adds a role-adaptive Hub workspace and one owned-Sheet composer over the existing
ledger and approval rules. Independent correctness review and complete local qualification are finished,
including controlled acknowledgement/revalidation recovery. It was published in documentation descendant
`5b6c1a7dff2ae96ff23c82b491c0189979d07487`; all four exact-source jobs passed in
[CI run 38717590042](https://github.com/TrueMichato/ThelemarTools/actions/runs/38717590042).
It is an ancestor of r13 (`f5ea711ab`, 2026-11-27) and of r15.2, r18 and the deployed r19. B3 atomic award/stash extensions, ADR 0021 self-service authority and broader
B4 completion remain pending. Wave D remains unstarted.
**B4 is locally proven** on branch `truemichato-hub-b3-awards-and-stash`, on top of B3 and ADR 0021. The
proof covers:
- a seeded repeated-use conservation ledger with Memory/PostgreSQL outcome, state and audience parity;
- real PostgreSQL N-way last-unit contention;
- an uncertain-outcome recovery matrix (lost response, then nothing, an unrelated mutation, demotion,
  removal or archive);
- a two-user, second-device, no-reload real-stack journey.

Three store bugs were fixed red-first with mutants: PostgreSQL stash order, the PostgreSQL
resolve-existence oracle, and resolve key-reuse disclosure after removal in both stores. There is no
migration, and the protocol stays `"6"`. At this record nothing was published, deployed or enabled; B4 later
shipped in r15 and is carried by r15.2, r18 and the deployed r19. Physical acceptance is not measured. See [B4 evidence](testing.md#b4-inventory-acceptance-local-evidence).
B0 was published as `32e876239`; its four-job CI passed with 57 first-attempt browser passes and one Lay on
Hands acquisition retry, not 58 clean first attempts. The retained failure led to a separately reproduced
focused-name draft-loss bug: a late render erased the edit before blur could save. Source fix `54cc1fa37`
preserves that exact character/load-scoped draft; its real acquisition regression and complete local stack
pass without retry. Exact-published-head verification remains separate from this local evidence.
As of 2026-11-27 (decision-owner record) the then-deployed r13 line carries protocol 6 and requires schema `0014`, so
migrations 0010-0014 are applied on the live service; multi-target operation is enabled only for Mass Healing Word
in one named campaign (`0c149cf8…`) through the exact-UUID allowlist. Other campaign enrollment remains a
separate, per-campaign decision.

The 2026-11-26 physical play-test fixes (healing, character onboarding with GD-FIND-004/011/015, and Sheet
refresh churn) are merged together on integration branch `truemichato-hub-playtest-fixes-integration`, a
release candidate on top of `hub-staging-2026-10-30-r12` (`3867e67049ca204898788a09c833bba96011ef2b`), still
protocol 6 and schema `0014`. The candidate was released and deployed as `hub-staging-2026-11-27-r13`;
physical retest remains required. See the [backlog](game-day-backlog.md#current-boundary).

B1/B2 qualification was against the uncommitted delta on
`25df6289ce2d08d090bfa5f664755202af6dd636`, not a new release SHA. The independently reviewed 15-file
code/test/style manifest is `b44e22fa0a206fbf7ac9625b020c8a855e231464718e3b962cd95d02dad96be6`.
The final canonical stack passed its 372-check runtime-role phase and all 75 browser tests without retries;
full Hub and affected Sheet seam evidence is recorded in [testing](testing.md#b1b2-local-qualification--2026-10-15).
Earlier failed samples remain separate, and this is not remote CI or physical acceptance.
The subsequent normal local commit preserves all 26 candidate files byte-for-byte and excludes the
16 unrelated modified/untracked files. Its normal hooks passed; the separately approved publication and
manual exact-source CI completed at the documentation descendant above. This is not B3 qualification,
deployment, capability enablement or physical acceptance.

**GD-FIND-010 disease-marker subset, local only:** source commit
`70678ad9399a05fea863fed4bf199670ab465b09` was normally integrated as
`8e498cc2909f0e11ea9e8e689fe5f4479215dcce`. The existing condition picker now admits the actual site and
campaign-brew `disease[]` arrays alongside conditions. These are source-qualified markers using the existing
`condition.add/remove` contract, not new disease mechanics, status support, spellcasting or Lay on Hands
disease removal. Parent review, a real-call-site negative control, focused runtime-role PostgreSQL/browser
qualification and the integrated full Hub unit suite passed; see
[local qualification](testing.md#disease-marker-local-qualification--2026-10-15).
The seven qualified files remained byte-identical through normal source/integration hooks, with unrelated
edits excluded. This subset is not published or deployed and does not close the broader selected typed-DM
scope or its participant acceptance.

**GD-FIND-002 provider-label consent, local only:** the independently reviewed
[ADR 0022](adr/0022-member-provider-disclosure-consent.md) implementation was normally committed as
`800966d432f828aa62300534d951653975bdaa4d` and merged with the disease subset as
`82ed1e76b18fdbf4b8b3fe1ce92b55db4bfaf80e`. Consent is separate per campaign membership, hidden by
default, and exposes linked provider labels only to the current DM/co-DM, never peers or provider credentials.
Withdrawal, membership-lifetime reset, current-authority replay and stale-response concealment have bounded
automated proof, including a real guard negative control and a fresh full integrated stack; see
[qualification and its custody limitation](testing.md#provider-label-privacy-local-integration--2026-10-15).
The integrated source requires schema 0015. The 2026-11-27 local merge carries it onto the r13 line, whose
deployed ledger is `0001`-`0014` (protocol 6); migration `0015` is proposed, unapplied, unpublished and undeployed,
with `previousAppCompatible: false`.
The disease-marker and provider-label consent work (with the source-only witnessed E recovery tooling) is now
also merged onto the r18 integration line over the r15.2 base (protocol 6, ledger `0001`-`0014`); it remains
untagged and undeployed and targets r18. ADR 0023 typed named-modifier operations (protocol 7,
`character.named_modifier_actions.v2`, migration `0016`, disease/spell effect groups and `hp.temp_grant`) are
now merged onto the same r18 integration line; `0016` is likewise proposed, unapplied and undeployed, and a
qualified protocol-7/`0016` fallback is still required before release. Release automation on that line now
admits `0015`/`0016` only as an operator-acknowledged
[forward-fix release](runbooks/deploy-promote.md#forward-fix-release-migrations-the-previous-application-cannot-run-against)
bound to that fallback, and derives the fallback's switches from its
[qualified switch states](runbooks/deploy-promote.md#qualified-fallback-switches) (source and simulate tests
only). The protocol-7 qualification harness (all sixteen `0016` kinds) and the r18 counter pack below have landed
on this line. The DRILL-REPIN tooling (forward-copy leg and `rollbackFallback` drill targets) is merged at
`5c2725a74`, and its forward-copy leg passed on the host in credited drill `20261204T101555Z-5cc4d2`; the r18
restore-drill entry (added after the r18 deploy) is now pinned in the repository, with the host pin checkout
update and recovery-driver rebuild pending. (Superseded: r18 shipped this work and was deployed on 2026-12-04
with `0015` and `0016` applied; see [Current deployment — r18](#current-deployment--r18-2026-12-04).)
The r18 counter pack adds ten DM-direct v2 kinds to the same catalog and to the amended `0016`: `hp.temp_set`,
`inspiration.set`, `exhaustion.adjust`, `resource.spend/restore`, `pact_slot.spend/restore`,
`hit_dice.spend/restore` and `death_save.set`. Its BFF admission is dark (`character.dm_typed_actions.v1` is not
advertised by default); the DM UI shipped in r19 (deployed 2026-12-04; enabled in production 2026-12-05). Protocol stays 7 and the migration requirement stays `0016`.
No live migration, publication, release selection, deployment, enablement or participant acceptance is implied.
Prior-application/schema compatibility and operator evidence remain separate gates.

### M14 first-delivery source and qualification — 2026-10-17

> **Historical (2026-10-17).** The protocol-6/schema-0014 line described here has since been delivered; the
> decision owner records r13 (`f5ea711ab`) as deployed on 2026-11-27.

The decision owner selected the protocol-6/schema-0014 application plus A7/E release-engine work as the
first delivery. The local chain is D `4578c8671a7b05066fb9a19411cb8a31cdd753ef` -> E base
`4172b926e66764542e9017b96c7a292e0f94b59e` -> E test follow-up
`055a285ea9cc576dab8ff4b0aac4a3a5d3736d41` -> E test-only correction
`aef1090ea871eb46cdf550db3944ca5305c07fce` (parent `055a285`, one release-automation test);
A7 component `035e838ad28455d5d70b8ee06989edc65709913b` -> M merge
`b9fea164a75952c6b4d196a142f312c9b2f519ca` (ordered parents A7, E base) -> test repair
`a35af555a1d1cd25e2ba9d2d98b11677ca5917c3` -> records commit
`b835e9c8cbc4a5c5439bb44a35afdfa105561467` -> integrated M
`fbc91bbe33d00b9af48644cac9eb3e5e2bd663d4` -> docs commit
`6d8c71070f4fb16a9955d3013a7fa8471029920c` -> selected B source
`2c03c17a26fcecf5f1f53abbefef471741b938b0` (ordered parents `6d8c710`, `aef1090`). M remains
protocol 6 with required migration 0014; the approved docs refresh will be a separate M descendant.

E's exact-source CI run `39053045735`, at published E `055a285`, failed source scanning on the synthetic
`HUB_COOKIE_SECRET` canary alias in the release-automation test, not a live credential. Affected
regressions and migration/roles passed; the dependent stack job was skipped, with missing-files artifact
upload secondary. A separate later local M scan flagged an environment-derived missing-database URL
and two password-free fake-`psql` URL fixtures in M-only tests; the fake `psql` does not connect.
Those local M findings were not the E CI failure. Both failed samples remain recorded separately.
The E test-only correction `aef1090` passed local ESLint, full-source secret scan (3,435 text and 101
binary inputs), four suites/83 tests, and its normal one-suite/64-test hook. Earlier E full-Hub and
affected-selector runs were on E base plus four follow-up working changes later committed as `055a285`;
they were not rerun after that commit or `aef1090`.

The selected M source `2c03c17a` adds only the Auto, recovery-compatibility PostgreSQL, and recovery-
evidence test files to its first parent. Its local three-file ESLint and full-source secret scan passed;
the eight-suite gate passed 116 tests with one PostgreSQL test skipped, including the pure URL fixture
regression. The normal commit hook passed three related suites/69 tests with one skipped. No real
PostgreSQL proof or fresh full-Hub run was obtained for `2c03c17a`; earlier M full-Hub and affected-
selector results belong to prior candidates. Corrected E publication and serial new CI are approved but
not yet executed. Earlier E `055a285` and M `6d8c710` sources are published; the corrected heads
`aef1090` and `2c03c17a` remain local, without qualified release images or deployment. See the
[testing guide](testing.md#m14-non-image-local-qualification--2026-10-17).

The decision owner superseded the earlier B selection `a35af555a1d1cd25e2ba9d2d98b11677ca5917c3`
and selected `2c03c17a26fcecf5f1f53abbefef471741b938b0` as B source. It represents the intended M
gameplay, not a gameplay-regression hedge; the source remains unqualified and is not a binary, release
candidate, or rollback fallback. Static labels, exact-B authorization, Linux entry path, complete
recovery matrix, SQL/ACK, scheduled-job compatibility, and next-release path remain open. Separate
Q source-only work covers seven paths and remains under review; Q has no accepted implementation,
executable qualification, evidence export, or accepted full configuration mapping. An isolated-fixture
profile cannot qualify a different intended deployment's exact five-field configuration merely through
an identifier mapping. No Q, E or B production change is implied.

Local evidence does not refresh the last recorded r11f/protocol-5/schema-9 live observation, dated
2026-10-15; no fresh host check was made and newer evidence may exist. As of 2026-10-17, prior
off-machine backup/RPO and restore evidence exceeded the 24-hour and 35-day freshness thresholds.
M images, exact-source remote CI, real PostgreSQL/roles/SQL-ACK, migration-0014 index window, complete
B-aware recovery/static-image-label driver, fresh backup/restore, provider, operator, immutable-tag,
publication and enablement gates remain open. Keep promotion preconditions separate from post-deployment
campaign enablement and hands-on provider/participant/device acceptance. The V1 private-launch verdict
and existing game-day findings/dependencies remain NO-GO/open; other approved later work is not cancelled.

The reviewed **A4 workflow** extends the existing shared Character Sheet source-targeting and incoming-effects
controllers with fixed-set multi-target collection, independent per-character consent, deselectable source-owned
candidates, and one atomic selected-subset finalization. It consumes reviewed A3 protocol-6 DTOs without authority,
migration, or protocol changes. Exact retries acknowledge original command receipts; fresh detail/outgoing/owner
recovery establishes current workflow state. Exact opaque owned identity gates consent and canonical current
character identity gates queued adoption. All-track reconciliation includes distinct target/combined legs and
durable bounded revisionless no-op coverage. Authorization/projection invalidation conceals controls and closes
pickers before queued work completes. The bounded A4 review remediation also advances a synchronous authority epoch:
old queued HTTP/realtime/resync/canonical work cannot adopt, commit coverage or publish a success notice. Unapplied
exact evidence and canonical projection demand wait for fresh authorized context; staged durable commands/no-op
coverage roll back together if authority changes during adoption. An interrupted canonical read keeps its
unfinished scheduling demand, coalesces newer invalidations, and automatically retries with fresh authority
tokens after context recovery. Terminal teardown or character/account/campaign/access-scope changes discard
that demand; suspended drains do not spin. A shared installed-context barrier also prevents fresh-generation reconnect retries,
HTTP/WebSocket/resync delivery and recovery-storage reads from proceeding while authorization is pending.
Ordinary transport loss retains exact recovery evidence; terminal teardown remains destructive to scoped
coverage and demand. A fenced receipt retained after context installation also schedules existing semantic
recovery automatically in the same recoverable scope; pending evidence and its save block must clear before
the next save. Canonical catch-up waits behind that recovery, and scheduled scopes coalesce without letting
an old task suppress new authorized work. The exact A4 boundary independently passed review at
`82984bcf1c4a12850cc5a5317446e4e5a6c43980`; its retained worktree is preserved. It is integrated, published and deployed in r13 (2026-11-27); its capability
is enabled only for the one allowlisted campaign.

The reviewed **A5 workflow** adds PHB/XPHB Healing Word (one target, explicit singular consent) and Mass Healing
Word (one to six fixed candidates, independent consent and one selected-subset finalization). One selected
standard slot pays for one deterministic healing roll, shared by all selected MHW legs. Exact PHB/XPHB
base/upcast rules are static source-qualified definitions; neither browser nor server interprets arbitrary prose.
The user authorized a narrow table-adjudicated boundary: 60-foot range/distance, actual caster sight,
bonus-action/verbal eligibility, and PHB undead/construct applicability are **not server-enforced**. Source picker,
source status and target approval explain that sharing/consent do not establish game-rule eligibility. Identity,
source edition, known/prepared availability, one slot, target count, current membership/privacy/consent, retries
and atomic typed effects remain server-enforced. The separately authorized A5-only convention floors healing
after the casting modifier at the minimum of the selected dice expression (2d4: 2 HP; 4d4: 4 HP). It is not an
authored RAW minimum or a global spell rule; Cure Wounds and the positive-only `hp.heal` contract are unchanged.
The shared workflow discloses that convention. MHW retains revisionless full-HP no-op privacy.

The production multi-spell resolver now selects only these reviewed-data MHW shapes, behind the unchanged
default-off exact-campaign capability. Cure Wounds manual self-consent/local behavior and the reviewed A4
adoption/recovery seam are unchanged. Disposable A4 fixtures still extend, never replace, the production registry.
The third template is the authorized **XPHB Lay on Hands heal-only** singular `feature_use` flow. Ordinary
acquisition/lifecycle binds one exact source-qualified feature to one unique persisted resource, keeps current/max
mirrors and the canonical five-points-per-Paladin-level pool synchronized, and preserves spent points as the
maximum grows or shrinks. Ambiguous, malformed, innate or contradictory bindings remain unsupported with
diagnostics; no synthetic resource or display-name fallback is introduced. Play-testing found that every XPHB
Paladin created before A5 carried the Sheet's own name-only pool and so could never propose; the sheet now adopts
exactly that untouched shape (sole Paladin, sole feature, keys `{id,current,name,max,recharge}`, long rest,
`max = 5 × level`) and persists the repair on load. Other name-only pools remain unsupported. The same finding
showed TGTT Paladins (which reference the verbatim XPHB feature) could never bind; `isReviewedLayOnHandsHostClass`
now accepts exactly XPHB or TGTT Paladin hosts on both client and server. PHB (2014) Lay on Hands, which also cures
disease/poison, stays outside this template. These play-test corrections, and Healing Word/Mass Healing Word now
explaining an unprepared-spell rejection, were released and deployed in r13; an open r13 play-test report
(GD-FIND-016) says Mass Healing Word still regains no HP and Lay on Hands may still be broken. Its fix lane
`31a9cf0b4` shipped in r14b and is carried by r15.2, r18 and the deployed r19: early source finalize once any leg is
approved, a prominent Sheet Apply step, the favourites Lay on Hands **Use** routed through Hub healing, and
binding-repair detection that ignores PostgreSQL jsonb key order. Physical retest remains open.
**Group 1 reviewed peer spells** (user-approved 2026-11-27; merged into the r15 integration candidate as one
droppable merge, shipped in r15 and carried by r15.2, r18 and the deployed r19): PHB/XPHB Prayer of Healing and Mass Cure Wounds (multi-target, caps 6 / XPHB Prayer 5 / 6, shared d8 roll, Cure Wounds `max(1, …)`
floor, XPHB Prayer without modifier), Heal (singular 70 HP +10 per slot level above 6) and Lesser/Greater
Restoration (singular `condition.remove` of Blinded/Deafened/Paralyzed/Poisoned and Charmed/Petrified, one
template id per condition, derived from the target's stored condition source at application). They reuse the
existing kinds, protocol 6, migration 0014 and template registry versions. Not implemented and labelled in the
UI: disease cure (PHB Lesser Restoration/Heal), Greater Restoration exhaustion/curse/ability-score/HP-maximum
options and diamond-dust cost, Heal's condition endings, and XPHB Prayer's Short Rest benefits and
once-per-Long-Rest limit. See [API reference](api-reference.md#group-1-reviewed-peer-spells-prayer-of-healing-mass-cure-wounds-heal-lessergreater-restoration).
They need no new enrollment: any campaign already enrolled in the peer-source-cost (and, for the multi-target
spells, multi-target) allowlist can use them as soon as a BFF containing them is deployed. Once any of their
history rows exist, recovery to a qualified fallback without them fails closed (see [Operations](operations.md)).
The DEC-TARGET-POLICY DM peer-targeting switch gates them exactly like Healing Word/Cure Wounds: Off withdraws
the Sheet offer, refuses new proposals with `CAPABILITY_UNAVAILABLE` and fails pending requests without spending.
Independent A5 review found spell UID/brew provenance, name-only legacy resource acquisition,
and the singular HTTP ten-point ceiling counterexamples. The bounded remediation enforces exact stored
spell identity/provenance at proposal and final rederivation, explicit resource ownership/provenance with
unrelated PHB-pool preservation, and the existing singular amount schema bound of 100 with strict affordability.
The retained reviewer closed these fixes at `afff1ef666f67e50279d5a5e1c4f696451cfed6f`; prior green gates alone
did not establish their authority.
Touch/bonus-action eligibility is table-adjudicated; poison/disease removal and other resource exceptions remain excluded. Singular HW/LoH no-effect
acceptance privately fails without spending or changing either canonical document/revision; only MHW opts into
applied/revisionless target no-ops. A5 and the A6 composition review are complete and published.
Deployment, enrollment, enablement and live migration approvals remain separate.

The current private invite-only release is `hub-staging-2026-12-04-r19` (see
[Current deployment](#current-deployment--r19-2026-12-04)) on the reused, Hub-only Oracle Always Free ARM
instance. Before r12, the last independently verified release was `hub-staging-2026-10-12-r11f` at
`4578c8671a7b05066fb9a19411cb8a31cdd753ef`. Foundry was intentionally decommissioned and is not a release prerequisite. The same-origin HTTPS,
PostgreSQL, static site, BFF, API, WebSocket, and served service-worker checks passed r11f post-release
verification. Phase 6G deployment and V1-G1 host-operations evidence are complete. The 2026-09-28 r10
physical rerun returned **NO-GO** for a P1 Character Sheet context divergence and disabled player targeting;
r11b fixed the route identity but its physical return advanced the canonical revision without an edit. R11c
stopped safely on a false campaign-effect history save block on Open Local; no canonical write occurred.
R11d deployed the coverage correction, but its first physical Campaign -> Local leg acquired a lease and
persisted a derived-modifier repair, advancing the canonical revision from 23 to 24 without an edit.
R11e deployed late-modifier identity and JSON-wire normalization; physical Campaign -> Local -> Return and
Back/Forward reload had zero server-side writes/leases and stable revision. BFCache restoration remains
unobserved; a fresh-tab no-lease check exceeded its window, with the gap accepted to continue testing.
An approved same-tag r11e redeploy enabled only Campaign A's narrow Cure Wounds targeting canary;
independent rollout, health, and release-time off-machine backup checks passed. Separate real-profile
participant reports cover XPHB reject/cancel/accept, PHB accept, self-target accept, and picker privacy;
natural expiry was automated-only and no character/operation database payload was inspected.
The private-launch verdict is still NO-GO. See the
[prioritized backlog and re-entry plan](game-day-backlog.md). Semi-public onboarding remains disabled.

The **deployed r11f correction bundle** combines GD-FIND-003/006/007/009
with GD-FIND-013: owner-only latest-200 Roll History over existing events, live cross-device/reload
convergence, exact attempted-command recovery, and explicit offline/unconfirmed states. It adds
`character.roll_history.v1` without changing protocol 5 or migrations `0001`-`0009`. The migration-free
query has explicit 5s statement/2s lock budgets; sparse finite load evidence does not prove unbounded
growth. Exact-source review/CI, immutable tagging, approved dry run, human-confirmed promotion and
independent runtime/static/off-machine backup verification are complete; physical retest is waived.
Draft sharing #289 and held Wave A are excluded.
Independent correction review found and cleared a Roll History authorization fence: co-DM demotion
conceals formerly authorized DM-only rows before refetch and rejects delayed old-role reads while
preserving attempted commands. Verification also exposed a baseline Hub-index Delete-account startup
race. The subsequent local correction keeps account actions disabled until their handlers are ready,
settles account rendering before enabling them, and preserves deletion-callback focus. Permanent
slow-read and service-error browser probes cover the fix; see
[candidate validation evidence](testing.md#source-candidate-validation-residual).
The decision owner requested r11f and waived another physical game-day retest for that release.
The initial correction bundle was published as `661b138ea91c3ad4e99b73439a6bac7eaca554b8`;
the complete follow-up is `4578c8671a7b05066fb9a19411cb8a31cdd753ef`, with all four jobs green
in exact-source CI `38223244640`.
The r11f follow-up additionally corrects GD-FIND-004/005: explicit-local Create/Open/Import choices
separate from cloud copy, and nested basic/advanced/field/preview sharing disclosures retaining drafts,
open states and focus across parent rerender. Both Sheet entry paths preserve saved policy and peer
projection until explicit Save. R11f promotion completed at 2026-10-12T10:53:06Z; the annotated tag,
actual BFF revision and pinned images match the reviewed source, all 14 changed served browser assets
match Git/container/public hashes, and the prerelease encrypted archive matches the trusted second machine.
Existing configuration and Campaign A-only targeting remain unchanged;
design requests002/008/010/011, draft #289 and held Wave A remain outside the bundle.
This is not private-launch GO.

Phase 6A documentation/handoff, the reviewed checkpoint series, Phase 6B lifecycle administration, Phase 6C
migration management, Phase 6D portable deployment, Phase 6E operations, Phase 6F CI/real-stack integration,
and Phase 6G Oracle deployment are complete.

The original 59 planned implementation todos in the coordinating program are complete. That historical
closeout does not silently close the physical findings. R11f correction delivery is complete under the
physical-retest waiver; an explicit private-launch GO/NO-GO remains separate from continued engineering.

The first `t7-auth-providers` layer provides migration 0006, provider-neutral identity/session provenance,
durable one-time OAuth transactions, and the validated registry. Layer 2 adds production Discord OAuth and
Google OIDC adapters, bounded provider HTTP/JWKS validation, paired first-enable preflight, signed-out provider
guidance, and deterministic memory/PostgreSQL/real-stack coverage. Layer 3 adds capability-gated own-identity
listing, fresh-reauth provider linking, different-identity unlinking, required-provider retention, complete
session/lease/socket rotation, account-level security UI, linked-outcome preflight support, and Memory/PostgreSQL
parity. R10 public metadata now advertises GitHub, Discord, and Google as available and identity linking
as enabled; participant-by-participant linked-provider sign-in was not fully recorded.

The first r9 identity layer now adds ADR 0018 and migration 0008: signed-out invite links exchange the raw token
once for a five-minute server-side context bound to one durable OAuth transaction. Existing identities sign in
normally; a bound context signs an existing account in and joins the campaign atomically. When the default-off
`HUB_INVITE_ACCOUNT_ADMISSION_ENABLED` switch is enabled, an unknown identity creates account, identity,
session, and membership in that same transaction. Provider failure, replay, expiry, revoke, exhaustion, race,
or session-write failure consumes no invite and leaves no orphan authority. The provider-subject allowlist is no
longer first-account admission authority.
Transaction-specific signed OAuth cookies support multiple simultaneous starts from an empty shared cookie jar.
A failed, cancelled, or abandoned invite flow can rotate a separate five-minute opaque retry handle into a fresh
same-provider context when the old transaction cookie is present, without retaining the raw invite.

The stacked r9 entitlement layer adds migration 0009, provider-neutral `campaign:create` and
`platform:operate`, exact owner backfill, add-only designated-operator UUID reconciliation, real provider
reauthentication with session rotation, transaction-local freshness checks, hidden idempotent operator
administration, lifecycle/export protection, an ordinary-user account reauthentication/deletion flow, stable
UUID disambiguation for duplicate account names, and focused creator/operator browser states. Enforcement remains
default-off for a new installation until release preflight; r10 preflight confirmed the entitlement rollout
enabled on Oracle. The descendant account-linking layer reuses that ordinary-user account-level
reauthentication authority and adds no migration.

The Oracle deployment now has deliberate one-command release automation in `deploy/hub/release.sh`. It locks
out concurrent operators, verifies an immutable annotated tag and clean exact checkout, records rollback
identity, creates and reads an encrypted pre-release backup, enforces expand/deploy/contract migration
compatibility, applies the checked-in Compose overlays, performs complete public/runtime/static/backup checks,
and emits redacted machine/human evidence. It can automatically roll back only compatible application images;
it never reverses migrations, restores a database, changes filesystem ownership, performs destructive Compose
or volume teardown, or mutates services outside the Hub Compose project.

V2-T0 release-automation implementation is **shipped** by
[PR #219](https://github.com/TrueMichato/ThelemarTools/pull/219), and V2-T1 legible activity history is
**shipped** by [PR #218](https://github.com/TrueMichato/ThelemarTools/pull/218). The release script's live
Oracle dry run, deliberate r7 release, image preservation, and failure-path evidence are now proven external
host-operations evidence rather than unfinished T0 implementation.

V2-T2 projection/privacy is shipped: versioned authorization-scoped projections, metadata-only realtime
invalidations, owner/DM/peer views, sharing controls, and fail-closed privacy coverage are implemented.

V2-T5 whole-site campaign context is implemented: account-bound device selection, lightweight Hub/shared-nav
switchers, early temporary brew/rules activation, authorized bare Character Sheet and DM Screen defaults,
explicit local routes, pinned-resource behavior, access-loss concealment, BFCache/reconnect revalidation, and
server capability `campaign.active_context.v1`. Character Sheet routes additionally expose explicit Local or
Campaign authority, label selector scope, save/fence before cross-authority navigation, retain a validated exact
campaign-character return route through Local refresh/new-tab entry, and keep deliberate same-id local/campaign
documents isolated by repository. ADR 0015/V2-T6 now consumes its source/edition metadata and
teardown generation for content enforcement.

The focused `t2-effects-server-role` prerequisite slice established the ADR 0012 server contract without changing
the roadmap train status: protocol-v3 closed operations, immediate atomic DM/co-DM application, persistent
command/operation/event identity, owner/DM watermarks, opaque target refs, and the source-derived peer
proposal/terminal state machine. Production deliberately enables no successful `cost=none` peer template;
Cure Wounds was recognized and rejected as cost-bearing until the ADR 0016 slice below.

The held Wave A1 descendant completes that existing immediate DM/co-DM lane for all six version-1 typed
operations. Route/shared-catalog validation is parity-aligned, PostgreSQL direct-event audiences include every
active DM/co-DM, and valid heal-at-max/add-existing/remove-absent/restore-full operations return an exact
`changed:false` replay result. Under the existing migration-0005 uniqueness constraint they advance a
revision-only ordering point while leaving character JSON unchanged; they append terminal audit/applied event/
outbox/receipt evidence and deliberately omit projection invalidation. Character Sheet reconciliation advances
every tracked document in operation order, skips redundant adoption/render when a live track is unchanged, and
emits one accessible no-change notice. This does not add protocol 6, migration 0011, multi-target authority,
new templates, NPC/monster targets, offline writes, or prose-derived effects, and remains unmerged pending the
physical r10 game-day GO/NO-GO and PR #285.

The V2-T6 selection foundation and source/species/edition content-policy slice are implemented behind the default-off
`campaign.rules_policy.v1` capability. It adds a closed schema-v2 catalog, schema-v1 compatibility adapter,
atomic immutable DM/co-DM publish/rollback, privacy-safe member summaries, and an accessible searchable manager.
Source/species/edition controls are labeled **Enforced** and use content-policy version 1. The shared evaluator
additionally promotes carry-weight and encumbrance-tier calculation/projection and policy-fenced carry writes
to **Enforced** on their proven surfaces. Other selectable settings (`tgtt.enabled`, exhaustion, jumping,
linguistics, and critical rolls) remain **Advisory**. Shared browser/server evaluation filters relevant
Character Sheet choices, reports legacy violations without rewriting characters, and rejects newly disallowed
admissions/deltas, including import, move/clone, direct patch, grant/award, and transfer acceptance, across
both the content-identity and carry rule sets. Builder/level-up choice enforcement for non-carry settings
remains outside this slice.

The first V2-T7 product slice extends the ADR 0012 substrate with ADR 0016 protocol-4 source costs. A player can
cast PHB/XPHB Cure Wounds from an authenticated campaign Character Sheet, spend one selected standard spell slot,
and target one privacy-visible player-owned campaign character. The target owner explicitly accepts or rejects;
the proposer can cancel; expiry and lifecycle cancellation consume nothing. Acceptance rederives under current
locks and commits the slot decrement plus deterministic healing atomically exactly once. The spell must remain a
currently usable class spell (including preparation where required), and changing the bound slot permanently
invalidates that proposal even if the slot is later restored. Source, target, and combined self-target operation
legs reconcile through unsaved/in-flight local edits and reconnect/resync. V2-T7 remains active: NPC/monster,
player-facing party/multi-target UX/templates, generic effects, broader spell/ability/resource rollout, and
incremental partial commits are not implemented.
The capability remains default-off for every new campaign: an active immutable rules version and exact
operator-managed campaign UUID enrollment are both required. Production rejects wildcard or malformed rollout
configuration, release automation checks enrolled campaign readiness before traffic changes, and already-open
Character Sheets now clear and resynchronize targeting when authoritative campaign context changes.

Wave A2 hardens the shared source-cost version-1 authority without widening that rollout. The pure server/browser
contract keeps exactly four kinds (`spell_slot`, `item_charge`, `inventory_quantity`, and `feature_use`), resolves
all components before cloning or mutation, rejects duplicate stable ids and ambiguous feature/innate-spell
linkage, verifies campaign-brew item/feature provenance, preserves unrelated inventory metadata, and requires
resource/feature/innate-use mirrors to agree before decrementing them exactly once. Full-stack quantity removal
remains fail-closed for equipped, linked, container, ammunition, active, or custom wrapper shapes. These adapter
handlers and their Character Sheet reconciliation path are infrastructure support only: PHB/XPHB Cure Wounds with
one standard slot remains the only production template and real-stack resource fixture. Pact slots, item charges,
inventory quantities, feature uses, and mixed costs remain blocked from production template rollout until a
reviewed template supplies stable server-resolvable identities; no identity is fabricated from display text.
Wave A2 adds immutable migration 0010 only to align PostgreSQL ABA binding identity with the existing shared
version-1 resolver. It adds no protocol, capability, source-cost kind, multi-target migration 0011/state machine,
production template, or player-facing UX. Memory authority now snapshots and restores the complete source-cost
acceptance transaction on injected event, invalidation, audit, or receipt failure, preserving response/error/
event parity with PostgreSQL rollback rather than leaving a half-written deterministic test double.

Wave A0 adds [ADR 0020](adr/0020-consented-multi-target-operations.md) and an executable read-only query proof.
It accepts a future fixed 1-8 target set, opaque unique per-leg invitations, independent per-character owner
responses, source-finalization consent for source-owned legs, collection expiry, one exact ordered
source-selected subset, and one-cost/all-selected-leg atomic finalization. Reviewed multi-target healing
templates may privately record a full-HP selected leg as applied/no-change while consuming the single source
cost. Wave A3 implements migration 0011 after A2's source-cost binding migration 0010, additive migration 0012
for the bounded target-owner recovery index, and migration 0013 for source-owned lifecycle validation, protocol 6,
default-off exact-campaign capability, HTTP/event DTOs,
Memory/PostgreSQL state-machine authority, consent/finalization/cancel, lifecycle/expiry/retention, global quota
locks, permanent global/per-campaign usage markers, participant recovery, and marker-aware rollback preflight. **No multi-target
production capability is enabled:** full Character Sheet UX and production templates remain A4/A5, and the
draft remains held until the separate integration decision.

The accepted design now also fixes bounded abuse/fairness limits (3 live collections/source character,
5/source account, 50/campaign, 20 pending invitations/target owner, explicit mutation throttles, and
oldest-pending cursor pagination), intentional bounded DM/co-DM workflow observation, and protocol-3/4/5
fail-closed behavior across mutation/read/WebSocket/resync/replay. Schema is predecessor-readable before use,
with cross-campaign source-account/target-owner caps serialized by ascending seed-10 quota locks before campaign
authority. The first accepted proposal sets a permanent FK-independent usage marker; later normal rollback to a
true pre-0011 binary is forbidden even after workflow cleanup and requires an A3-aware bridge release unless a
separately reviewed destructive history/event/outbox/recovery export/purge is approved.

The post-integration cleanup repair adds migration 0014's twelve partial campaign/event indexes for the
existing semantic parent/target/finalization foreign keys. It changes no authority, data, retention,
protocol, enrollment or usage-marker behavior; application readiness requires 0014. Live transactional
index builds still require a separately approved write-blocking release/maintenance window. The original
published-head stress read passed, but its fixture DELETE timed out during FK verification before browsers ran;
that failed CI is not replaced by local diagnostic passes or treated as deployment/enablement evidence.

V2-T9 Campaign Overview is shipped by PR #243. The page is now a role-adaptive pinned session brief centered on
campaign identity, party readiness, attention, recent activity, and one role-specific next action. Existing effects,
transfers, XP, item awards, membership, homebrew, and rules capabilities remain available through progressive
disclosure. The same merge fences historical role replay against current authority, preserves archived read-only
bootstrap/event parity, closes archived mutation paths in both stores, and reads PostgreSQL cursor/snapshot authority
from one transactionally consistent view.

An unshipped GD-FIND-003 correction preserves an expanded peer shared-profile disclosure and keyboard focus
across ordinary realtime roster refetches. Authorization invalidation still clears the roster before a new
projection is shown. This local change is **not** part of the deployed r11e image or physical evidence.

A GD-FIND-006 Character Sheet improvement, deployed in r11f, makes inventory **Share...** reveal the next
Quantity/Destination step by focusing and scrolling to its composer. A live announcement explains that
nothing has moved until confirmation; Cancel restores focus to Share. This does not alter transfer authority
or other transfer authority.

A GD-FIND-007 correction, deployed in r11f, adds an owner-only incoming transfer notice and Accept/Reject controls
to the open Character Sheet, backed by the existing authorization-scoped transfer list and resolution API.
The notice refetches on realtime/reconnect, fails closed on incomplete transfer status, conceals stale
source details before projection/membership revalidation, and fences decisions when the sheet detaches.
The r11f Sheet included this recipient workflow; the later B0 wording/recovery follow-up was deployed with r12 and
is carried by r13.

A GD-FIND-009 correction, deployed in r11f, cancels pending stash requests that become definitively unfundable
when another request, direct DM stash move, or stash-backed award consumes the source. Memory/PostgreSQL
authority records one bounded cancellation reason, audit and audience-scoped event per loser in the
winning transaction; affordable requests remain pending. Open losing-player Sheets announce the terminal
outcome instead of leaving an actionable stale draft. Later inventory workspace work does not change this authority.

- Lifecycle includes invite list/revoke, owner role changes, owner/co-DM member removal, voluntary leave,
  session/device revocation, immediate socket closure, workspace archive/restore, character detachment,
  escrow/action cleanup, and seven-day deletion request/cancel/purge with blocked-id reporting.
- Migration management includes immutable/checksummed files, advisory locking, baseline detection,
  status/plan/apply, migration-aware readiness, runtime/backup role grants, migration 0002, and
  fresh/baseline/concurrent/failure/checksum/restored-database drills.
- The merged PR handoffs record the targeted Hub, Character Sheet, mutation, PostgreSQL, browser, lint, build,
  security, and supply-chain evidence summarized under [Final verification](#final-verification). Historical
  milestone totals below remain historical rather than being relabeled as a current baseline.

Phase 6D portable deployment is implemented and locally verified: non-root/read-only BFF image, reproducible
static image with release-built service workers, PostgreSQL 17, one-shot migration/role grants,
least-privilege runtime, same-origin Caddy edge, WebSocket forwarding, liveness/readiness, and graceful
restart.

Phase 6E portable operations/observability is implemented and its Oracle recovery path is proven: migration 0003 operational evidence, singleton
bounded maintenance, protected Prometheus metrics, bounded route/request correlation, query/secret-safe JSON
logs, SLO/alert catalog, AES-256-GCM backup/restore, dedicated backup/evidence roles, and executable deploy/
rollback/outage/outbox/rotation/incident runbooks. Real cleanup, singleton lock, role boundaries, tamper
failure, encrypted backup/restore, evidence-age metrics, and OAuth log sanitization were drilled. On Oracle,
manual jobs, external heartbeat/failure signaling, off-machine copying, authenticated isolated restore,
continuous RPO/RTO, exact-r6 compatibility, exact-r7 return, and exact cleanup passed on 2026-09-12. Genuine
scheduled maintenance and backup executions passed on 2026-09-13, completing V1-G1; managed PITR is
intentionally not part of the Oracle free-tier design.

Phase 6F adds a pinned-action Hub pull-request workflow, deterministic install/lint/test/migration/supply-chain
gates, exact-image export with Node/image SBOMs and provenance, production-excluded synthetic authentication
derived from the exact release image, production-entry-point smoke, and an isolated disposable same-origin
HTTPS/PostgreSQL Playwright stack. Four multi-context journeys cover the private lifecycle, real Character
Sheet loading, character detachment/copy/move recovery, six-member load, 500-event replay, near-limit
character storage, contended transfer reservation, and BFF/database restart recovery.

Phase 6G is **complete**: [ADR 0010](adr/0010-oracle-always-free-hosting.md) selects Oracle
Cloud Always Free (single ARM VM, Israel Central) at $0/month, superseding the earlier DigitalOcean proposal
in ADR 0009, which is retained as the paid upgrade path. Two deployment artefacts are added and validated
locally and on Oracle: `compose.hub.public.yml` and `deploy/hub/Caddyfile.public`, which publish 80/443 and issue Let's
Encrypt certificates for a real hostname without altering the base local stack. A click-by-click
[provisioning runbook](runbooks/oracle-provisioning.md) covers quota, capacity, the VCN/host dual-firewall
trap, DNS, the OAuth app, and first boot.

Two decisions are consequently narrowed and recorded in place: no managed PITR, so recovery is from nightly
encrypted backups with an RPO of up to 24 hours (ADR 0006); and image promotion by verified git tag rather
than registry digest, because the free tier is ARM while CI runners are x86 (ADR 0008).

The guarded `do-connecting-ip` adapter and 25-second WebSocket heartbeat are implemented and pass the full
real-stack gate; the adapter stays disabled on Oracle, where Caddy is the sole ingress. At the time of this
record, release `hub-staging-2026-10-01-r11e` at `cf9b09f1a8df99e47167528aa37aa2cdfe766e9f` was the last
verified Oracle source identity; the current deployment is r19. Genuine daily timer and recovery evidence remain recorded; the approved
Campaign A-only same-tag configuration redeploy passed independent rollout checks and its release-time
encrypted off-machine backup matched Oracle. A bounded later host check passed after the participant-reported
physical canary; the next scenario requires a fresh backup comparison. Tested physical paths do not
reverse the private-launch NO-GO. The [backlog](game-day-backlog.md) owns the re-entry work.

## Implemented

- Existing-identity OAuth sign-in, capability-gated invite first access (enabled on r10), server sessions,
  CSRF/origin checks,
  and protocol gating.
- Accounts, campaigns, roles, invites, membership, export, archive, and ownership transfer.
- Local/cloud Character Sheet repository switch, non-destructive claim, clone, move, archive, lease takeover.
- Character Sheet-native local copy, detached-character recovery, clone-by-default campaign reuse, and
  compatibility-gated explicit move with another-device lease refusal.
- Role-adaptive Campaign Overview: a pinned session brief with campaign identity, one role-specific continuation
  action, party readiness, attention, recent activity, explicit zero/one/many-character launch behavior, and
  progressive disclosure for the preserved campaign workbench and administration surfaces.
- Human-readable campaign interactions: source inventory stack selection, all five currency denominations,
  named action/transfer inbox entries, spell-slot proposals with spell/action context, and a lazy DM item
  catalog combining core and active campaign-brew items.
- Hub-owned surfaces provide a keyboard skip path, persistent semantic page heading, named main and campaign
  regions, labeled form controls, WCAG AA primary-button contrast in day/night themes, and 44 px entry targets.
- Immutable campaign brew/rules versions and early page context activation.
- Capability-gated, versioned campaign rules catalog/selection with before/after review, immutable rollback,
  schema-v1 compatibility, stale-base fencing, privacy-safe read-only member summaries, enforced
  source/species/edition content controls, and enforced carry calculation/policy-identity fencing. Other
  TGTT/exhaustion/jumping/linguistics/critical-rolls settings remain advisory.
- Campaign content policy filters Character Sheet build/level-up/respec/Quick Build and content candidates,
  blocks disallowed new admissions and authoritative deltas in memory/PostgreSQL, and shows bounded actionable
  grandfather warnings without changing existing character documents or local/personal-brew behavior.
- Whole-site active campaign selection with same-profile convergence and independent device choices; local
  Character Sheets, DM Screens, personal brew, and signed-out pages never inherit stale campaign state.
- Private per-DM workspaces using the existing Board blob and lease fencing.
- Authenticated WebSockets, presence, visibility-filtered event replay, snapshots, outbox dispatcher.
- Campaign pages consume both initial snapshots and visible events, coalesce projection invalidations into one
  authorization-scoped HTTP refetch that replaces rather than merges,
  debounce authoritative refreshes, sequence-fence stale refresh responses so newer roster state cannot
  regress, and run one bounded 10-second resync watchdog so a missed delivery cannot leave a live-looking
  roster stale indefinitely. That watchdog re-announces `cursor` and `live` only when something changed, and
  Campaign, Character Sheet, Party Inventory and DM Screen consumers fingerprint fetched payloads before rendering
  (see the refresh churn contract in `realtime-protocol.md`). This play-test churn correction is deployed in r13.
- DM full character reads plus the exact peer preview; owner-chosen peer profiles for other members with a
  sharing UI on the Character Sheet; live Party Tracker linked rows.
- Stale Character Sheet campaign URLs canonicalize before campaign rules/homebrew activation, and Hub-linked
  Party/Journey participants remain session-only rather than leaking into the private Board blob.
- Campaign DM Screen access is validated before private workspace data loads. Its persistent campaign banner
  reports live/reconnecting/stale party sync and loading/saving/saved/error/conflict workspace state, and
  closes the workspace when the session, membership, role, or campaign status no longer permits access.
- Campaign Party Trackers separate live read-only projections from private manual rows, retain the last good
  projection while reconnecting, show sync timestamps and empty states, and render linked details without
  disabled mutation controls.
- Durable roll log with semantic, bounded activity titles and selected authorized detail; character-related
  events carry privacy-safe versioned display-name snapshots so historical activity survives rename/detach/archive.
- Immediate DM/co-DM semantic character operations plus the fail-closed source-derived peer proposal/terminal
  server contract; XP/item grants, party inventory, and escrowed item/currency transfers remain domain-specific.
- Whole-item transfers preserve Character Sheet invariants, rollback identity, and metadata-safe stack merges.
- DM/co-DM item awards are one ordered atomic/idempotent batch across one to 50 active campaign characters, from
  the lazy catalog, authorized recent awards, campaign items, or one authoritative party-stash stack. Safe item
  metadata, a bounded note, advisory privacy-shaped carry previews, carry invalidation, deterministic audit/event
  ordering, stash conservation, and live Character Sheet reconciliation are implemented without changing local
  sheets.
- B3 award-to-party-stash destination (lane `196394db7`, shipped in r14b and carried by r15.2, r18 and the deployed r19): an award may instead target the authoritative campaign party inventory, merging one stack
  atomically with the same receipt/idempotency contract, source/edition content admission, metadata-only
  `party_inventory.invalidated` and an actor-only `item.award_committed` recovery fact. The browser offers it
  only when `/api/meta` and `/api/session` advertise `item_award.party_stash.v1` with `itemAwardTargets`
  version 1 ([ADR 0017](adr/0017-atomic-dm-item-awards.md)). ADR 0021 self-service withdrawals and the B4
  gate shipped later in r15 (self-service default off and not passed through by r15/r15.2 Compose; enabled in
  production on 2026-12-04 by a same-tag r18 redeploy, per-campaign DM opt-in); broader
  unified party/DM inventory UX remains pending.
- Owned cloud Character Sheets expose the server-authoritative party stash as a separate inventory section,
  including privacy-safe direct-pass destinations, escrow-backed partial transfers, reconnect/event refresh,
  repository-safe character reconciliation, accessible stateful controls, and reusable eligibility/weight
  summaries. Local and signed-out sheets remain unchanged.
- Character HTML is sanitized at the authority boundary; canonical documents are capped at 1.5 MB after
  every mutation.
- Idempotency receipts are compact, expire after 24 hours, and have bounded cleanup support.
- Backup/restore scripts and successful PostgreSQL 17 restore drills.
- Invite/member/session lifecycle administration and seven-day account deletion.
- Checksummed migration ledger, migration 0002, migration-aware readiness, and least-privilege role grants.
- Migration 0003 operational evidence, maintenance/metrics/redacted logs, and encrypted backup/restore.
- Pinned Hub CI, affected Character Sheet/DM Screen regressions, fresh PostgreSQL/role checks, SBOM/image
  evidence, secret/audit gates, and real-stack Playwright.
- Provider-gated client IPs shared by logs/rate limits/WebSocket context, plus server ping/pong heartbeat.
- Stable client-side failure classification for offline transport, unreadable responses, service/database
  outages, protocol skew, access loss, quotas, resources, transfers, leases, and revision conflicts.
- Campaign pages retain loaded data while offline, require a refresh after reconnecting, offer a direct reload
  for protocol skew, and become read-only immediately after session, membership, or permission loss.
- Archived campaigns bootstrap for authorized readers as read-only views, reject every mutation path in memory and
  PostgreSQL, preserve idempotent replay, and keep cursor/snapshot authority transactionally consistent.
- Oracle-ready systemd timers for maintenance, encrypted backup, and five-minute host checks; a host bind mount
  for encrypted archives; and a non-destructive off-machine pull script.
- Operator-triggered Oracle release automation with process locking, UID/GID 1001 backup mapping, immutable
  tag/SHA drift protection, verified pre-release backup, migration policy, compatible app-only rollback,
  protected endpoint/static asset checks, and redacted evidence.

## Final verification

The phase-specific counts below are preserved as the evidence recorded at those milestones; they are not silently
rewritten into a current whole-repository baseline. The latest merged handoffs add:

- PR #242: 93 Hub suites / 1,230 tests, 677 full Jest suites / 17,800 tests, 7/7 active-context, 6/6 rules-policy,
  and 11/11 content-policy mutants killed, plus 25 migrated runtime-role PostgreSQL tests and 24
  production-derived Chromium journeys.
- PR #243: complete Hub, mutation (7/7 active-context, 28/28 rules-policy, 12/12 content-policy), production-stack
  PostgreSQL/Chromium, JavaScript/style/build/security, and bounded desktop/mobile day/night review gates. Its
  pre-push full-Jest handoff recorded 678 passing suites plus two nested-Git fixture failures that then passed
  17/17 directly.
- PR #243 also recorded the existing `npm run test:data` LinkCheck discrepancy as 550 missing links in that
  checkout (534 from generated `data/crafting.json`, 16 elsewhere). This document does not present that
  environment-specific count as a newly verified current baseline.

- Blocker-only security/correctness review: no unresolved high-severity findings.
- Complete broad Jest gate: 601 suites and 17,495 tests passed. The Phase 6A Hub gate passes
  30 suites / 216 tests, including documentation, invite-recovery, and sanitizer regressions.
- Character Sheet: 528 suites and 16,833 tests passed.
- DM Screen targeted regression: 9 suites and 166 tests passed.
- Fresh PostgreSQL 17 migration, real grant/transfer/quota transactions, compact receipt inspection, backup,
  and single-transaction restore passed against a UTF-8 drill cluster.
- Repository JavaScript lint, Hub/DM Screen SCSS lint/build, service-worker build, and production dependency
  audit passed.
- Signed-out Hub, signed-in Hub, and DM Campaign views were checked at desktop and 390 px mobile widths with
  clean consoles, no horizontal overflow, and 44 px visible controls.
- Phase 6B/C PostgreSQL drills covered lifecycle escrow restoration/detachment/purge and fresh, baseline,
  concurrent, failed, checksum-mismatch, and restored migration paths.
- Phase 6F real-stack Playwright: 2 scenarios passed in 50.5 seconds; the harness then restarted BFF and
  PostgreSQL independently and recovered migration-aware readiness after each.
- Phase 6F cancellation drill: SIGTERM exited 143 and removed the unique test project's containers, volumes,
  and networks.
- Phase 6G preparation: 42 Hub suites / 273 tests and both real-stack journeys passed in 53.8 seconds with
  heartbeat and provider adapter included.
- Staging baseline repair: the production static image builds `sw.js` and `sw-injector.js` from the exact
  release source, serves both required ICO assets with correct content types, and omits build-only tooling.
  Real-stack Playwright renders a live campaign projection as a labeled read-only Party Tracker row; both
  lifecycle scenarios and the BFF/database restart smoke pass.
- Character-campaign readiness journey: a valid Fighter copied from local storage, detached-character Hub
  discovery and attachment, clone-by-default behavior, rules/homebrew move review, another-device lease
  refusal without an implicit takeover, direct retry, and idempotent move replay all pass.
- Role-aware campaign page: DM and player layouts were checked at desktop and 390 px mobile widths with clean
  consoles and no horizontal overflow. The real-stack journeys pass with the administration disclosures,
  explicit empty/loading/success/failure states, and permission-aware request controls.
- Campaign interaction usability: the real-stack lifecycle grants a core-catalog item, spends a spell slot
  through the structured-action form, and transfers that named item with CP/SP/EP/GP/PP through the stack
  picker. The pending inbox identifies the actor, item/source, currency, endpoints, and approval state.
- Campaign DM Screen hardening: focused contracts cover DM/co-DM admission, player/archive denial,
  realtime lifecycle and terminal policy closure, stale projection state, role-loss shutdown, observable
  workspace save/conflict recovery, and live-projection exclusion from the persisted Board blob.
- Accessibility/responsive hardening: signed-out Hub Lighthouse accessibility is 100 with zero failed audits
  in desktop/day and 390x844 mobile/night snapshots. Real-stack checks cover keyboard skip focus, semantic
  headings, accessible control names, 44 px entry targets, 390x844 portrait and 844x390 landscape reflow, and
  Character Sheet campaign-panel focus restoration.
- Final player-test readiness browser gate: four real PostgreSQL/HTTPS journeys pass in 3.0 minutes. The
  realtime scenario proves direct Character Sheet HP/initiative propagation, DM visibility, second-device
  takeover, and stale-writer fencing. The final saturation scenario covers six members, 500 rolls, large
  documents, transfer contention, accepted-transfer picker refresh, and complete transactional-outbox drainage
  before cleanup. Independent BFF and PostgreSQL restart recovery and production-entry-point smoke pass
  afterward.

## V1 limitations

- Monster/NPC structured actions are not automated.
- Multi-target semantic operations are design-only under ADR 0020; current live behavior remains the singular
  protocol-4 Cure Wounds flow.
- Campaign brew intentionally rejects raw HTML and persistent blocklists.
- Full simultaneous character/Board co-editing is not supported; one active editor holds the lease.
- Offline players can view a cached copy only; cloud mutation requires an authenticated online session.
- Semantic proposals expire after a bounded 24 hours when observed/processed. Legacy pending actions are
  terminalized by migration 0005. Transfers still remain explicit inbox work until resolved or lifecycle-cancelled.
- Semi-public moderation, self-service recovery, billing, and legal/privacy publication are not enabled.
- Private V1 supports one BFF replica and therefore no multi-replica application HA.

## V1 gates

1. **Host-operations proof — complete:** installation, manual drills, five-minute monitoring, encrypted
   off-machine backup, authenticated isolated restore, continuous RPO/RTO, exact-r6 rollback, exact-r7 return,
   exact cleanup, and the first genuine scheduled maintenance/backup executions passed by 2026-09-13.
2. **Physical game day — NO-GO on r10:** the 2026-09-28 rerun found the P1 context divergence and disabled
   targeting. Remediate the [prioritized backlog](game-day-backlog.md), then rerun the incomplete physical
   scenarios with actual providers/devices and make a new explicit go/no-go decision.

The [living roadmap](roadmap.md) owns scope, dependencies, and acceptance criteria for these gates and the
approved V2 program.
