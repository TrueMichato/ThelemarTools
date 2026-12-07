# Campaign Hub living roadmap

> **Status:** Authoritative living roadmap
> **Last reviewed:** 2026-12-07
> **Owner:** Campaign Hub maintainers

This is the single source of truth for Campaign Hub delivery status, sequencing, dependencies, and acceptance
gates. [Implementation status](implementation-status.md) records what exists, while
[implementation history](implementation-history.md), the [private-V1 snapshot](private-v1-roadmap.md), and the
[post-V1 snapshot](post-v1-roadmap.md) preserve how earlier plans and decisions evolved.
The current physical findings, prioritized remediation, and Wave A/B/D delivery gates are tracked in the
[game-day backlog and delivery plan](game-day-backlog.md); earlier milestone evidence below remains historical.

## Status labels

| Label | Meaning |
|---|---|
| **shipped** | Implemented, merged, and supported by the train's recorded code/contract evidence |
| **active** | Approved work currently required for the next release decision |
| **next** | Approved and sequenced, but not started or not yet enabled |
| **deferred** | Explicitly outside the approved release trains; requires a new decision before implementation |

Labels apply to the scope named by each row or heading. A train may mark its implementation **shipped** while
an explicitly separate target-environment rollout gate remains **active**; that distinction must be stated
rather than inferring deployment or enablement from merged code.

## Current baseline

| Status | Milestone | Evidence or remaining decision |
|---|---|---|
| **shipped** | Private invite-only Hub implementation through Phase 6F | Server, browser, Character Sheet, DM Screen, lifecycle, migration, operations, CI, and real-stack evidence are summarized in [implementation status](implementation-status.md) |
| **shipped** | Current Oracle deployment — r19 | Annotated `hub-staging-2026-12-04-r19` (tag object `5235295629b93f10af31e5570f7ba009c2d1b97e`) at `fcad68d86ba027e0b7e411080809d4ba4daa7dfe`, the tip of `origin/multiplayer-hub`, released in two steps of the [r19 release order](runbooks/deploy-promote.md#r19-release-order-dm-typed-actions): on 2026-12-04 by r18's engine with DM typed actions off (evidence `20261204T134532Z-hub-staging-2026-12-04-r19-470361`, `previous_tag` `hub-staging-2026-11-30-r18`, no pending migrations), then on 2026-12-05 a same-tag r19 redeploy that enabled DM typed actions (evidence `20261205T172932Z-hub-staging-2026-12-04-r19-987473`). Protocol 7, migrations through `0016` (r19 adds none), no fallback active, fallback C `hub-fallback-2026-11-30` bound as the qualified fallback; r18 is the application-only rollback target. `/api/meta` lists `character.dm_typed_actions.v1`, `party_stash.self_service_withdraw.v1` and `campaign.rules_policy.v1`. A physical DM game-day acceptance of the Counters UI is outstanding, as are an r19 restore-drill registry repin, physical retest and private-launch GO. |
| **shipped** | Previous Oracle deployment — r18 | Superseded by r19 on 2026-12-04; r18 is the application-only rollback target. Annotated `hub-staging-2026-11-30-r18` (tag object `874003fc5fd898f701eb9745c807fb3ca18d3151`) at `eaa97da2a52a56b4a2fdc1272557780263220ee0`, deployed 2026-12-04 through the two-hop [release-engine transition](runbooks/deploy-promote.md#r18-release-engine-transition) (evidence `20261204T110513Z-hub-maintenance-2026-12-04-r18-404724`, then `20261204T111149Z-hub-staging-2026-11-30-r18-411965`): protocol 7, migrations through `0016`, fallback C `hub-fallback-2026-11-30` active as the qualified fallback and rollback target. r15.2 is the previous protocol-6 release and must never be restarted against schema `0015` or later. Release line since r13: r14 (tagged, never deployed: HIGH libzstd1 CVE in its BFF image) → r14b (r14 plus the CVE-2026-124851 image patch and a secret-scan fix) → r15 (party stash B3 self-service/B4, peer-targeting policy and unified rules catalog 2, Group 1 peer spells, rules-replay authority fix) → r15.1 (tagged, never deployed) → r15.2 (r15.1 browser fixes, finalize deadlock fix, E2E/test flake fixes; deployed 2026-11-29) → r18 (r16 maintenance, r17 gameplay, GD-FIND-010 disease markers and counter pack (dark), ADR 0022 and ADR 0023; r16/r17 never tagged separately). Multi-target operations are enrolled only for campaign `0c149cf8…` (since 2026-11-04); the r18 release changed no capability. Physical retest and private-launch GO remain open. Historical: r13 (`f5ea711ab`) was promoted 2026-11-27 06:19Z. |
| **shipped** | Phase 6G Oracle deployment | Phase 6G is complete. Historical: annotated `hub-staging-2026-10-12-r11f` at `4578c8671a7b05066fb9a19411cb8a31cdd753ef` passed independent runtime/static/off-machine backup checks on protocol 5 and migrations `0001`-`0009`; it was later superseded by r12, r13 and the r14b/r15 line. |
| **shipped** | V2-T0 release automation and live promotion | [PR #219](https://github.com/TrueMichato/ThelemarTools/pull/219) implemented the release path; the r7 dry-run/promotion, immutable evidence, image preservation, and non-disruptive rollback prerequisites were proven on Oracle |
| **shipped** | V2-T1 legible activity history | [PR #218](https://github.com/TrueMichato/ThelemarTools/pull/218) merged semantic titles, privacy-safe display-name snapshots, historical fallback, and lifecycle coverage |
| **shipped** | Coordinated implementation closeout | All 59 planned implementation todos are complete. [PR #241](https://github.com/TrueMichato/ThelemarTools/pull/241) merged carry/encumbrance enforcement as `de5acaabfa6cc64ce804bb43b94b74ccf3bc2714`; [PR #242](https://github.com/TrueMichato/ThelemarTools/pull/242) integrated source/species/edition content enforcement as `168d6e9ac36c11e2c938f21a4324b803f3f2fb61`; [PR #243](https://github.com/TrueMichato/ThelemarTools/pull/243) merged the role-adaptive Campaign Overview and authority hardening as `b8d31d3416b934cc9275b859b5932db050005351` |
| **shipped** | V2-T2 projection/privacy foundation | Authorization-scoped projection storage, fetch, invalidation, sharing controls, and privacy tests are implemented |
| **shipped** | V2-T5 whole-site campaign context | Device-scoped selection, cross-tab convergence, temporary rules/brew activation, and ordered teardown are implemented |
| **shipped** | V2-T9 Campaign Overview redesign | The pinned session brief, role-specific continuation action, preserved workbench, responsive/accessibility coverage, and authority hardening are merged in PR #243 |
| **shipped** | V1 external Oracle host-operations proof | Manual and genuine scheduled maintenance/backup, five-minute external monitoring, off-machine backup, authenticated isolated restore, RPO/RTO, exact-r6 rollback, exact-r7 return, cleanup, and zero-disruption identity checks passed by 2026-09-13 |
| **active** | V1 physical game-day remediation | The 2026-09-28 r10 physical rerun ended **NO-GO** for P1 refresh-persistent Character Sheet context divergence and disabled player targeting. See the [prioritized findings and re-entry gate](game-day-backlog.md). |
| **active** | r10 game-day remediation | R11e deployed late-reapply/JSON-wire corrections; physical Campaign -> Local -> Return and Back/Forward reload made no lease/write, but actual BFCache was not observed and fresh-tab lease evidence expired (gap accepted to continue testing). Campaign A-only Cure Wounds targeting is enabled; participant-reported XPHB/PHB consent and self-target canaries passed, natural expiry remained automated-only. Private-launch NO-GO remains; [PR #289](https://github.com/TrueMichato/ThelemarTools/pull/289) is a separate draft. |
| **shipped** | R11f correction delivery | GD-FIND-003/004/005/006/007/009/013 and account-action startup/supply-chain corrections are committed, published, tagged and deployed. The decision owner's physical-retest waiver permits engineering continuation, not private-pilot expansion or gameplay hold lift. |
| **shipped** | Wave A first delivery — M14 schema 14 | Delivered: the A7/E maintenance transition is recorded by `hub-maintenance-2026-10-30` (E `aef1090e`) and gameplay release M by `hub-staging-2026-10-30-r12` (`3867e670`, protocol 6, schema `0014`); r15.2, r18 and the deployed r19 carry it. Exact-campaign multi-target enrollment is limited to campaign `0c149cf8…`; hands-on acceptance is still open (see [GD-FIND-016](game-day-backlog.md#current-boundary)). Historical source-only record: A0-A6 engineering/review/integration/publication completed at `4d9a7220`; exact-source four-job CI passed with one Cure Wounds retry caveat. The decision owner selected protocol-6/schema-0014 A7 plus E; B source is now selected at `2c03c17a`, but remains unqualified and is not a regression hedge. Corrected E/M local evidence is recorded below; corrected exact-source publication and serial CI are approved but not yet run. Images and operational gates remain open. A7 release/migrations 0010-0014 remain separately gated; campaign enrollment and hands-on acceptance follow verified deployment and remain separately gated. #285 merged; #286-#288 remain historical open drafts awaiting disposition. Other approved program work remains active or sequenced for later delivery, not cancelled. |
| **active** | V2-T4 party inventory, carry, and item awards | Player stash/direct-transfer and DM atomic-award slices are implemented, with shared carry summaries and enforced carry/content boundaries. B3 adds DM/co-DM awards **to the authoritative party stash** as an atomic, retry-safe destination behind capability `item_award.party_stash.v1` (lane `196394db7`); it shipped in r14b and is carried by r15.2, r18 and the deployed r19. ADR 0021 self-service withdrawals (capability default off) and the B4 repeated-use/recovery gate shipped in r15 and are carried by r15.2 and r18; r15/r15.2 Compose did not pass `HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED` through, and r16 (inside r18) added the pass-through, default `false`. The operator switch was **enabled in production on 2026-12-04** by a same-tag r18 redeploy (release evidence `20261204T123749Z-hub-staging-2026-11-30-r18-444239`; `/api/meta` lists `party_stash.self_service_withdraw.v1`); each campaign stays on DM-approved Request until its DM opts in. Broader unified party/DM inventory UX remains pending |
| **active** | V2-T6 campaign policy | Source/species/edition and carry/encumbrance enforcement are implemented; `tgtt.enabled`, exhaustion, jumping, linguistics, and critical-roll behavior remain Advisory |
| **active** | V2-T7 player targeting | The one-player PHB/XPHB Cure Wounds slice is implemented; Group 1 (Prayer of Healing, Mass Cure Wounds, Heal, Lesser/Greater Restoration, representable subsets only) shipped in r15 as one droppable merge and is carried by r15.2, r18 and the deployed r19; broader spells, abilities, resources, and NPC/monster targeting remain |
| **active** | Wave A3/A4/A5 healing workflow | [ADR 0020](adr/0020-consented-multi-target-operations.md), protocol-6 authority, A4 shared Sheet workflow and A5 PHB/XPHB HW/MHW plus XPHB heal-only Lay on Hands are reviewed and published. Table-adjudicated rules, exact source/pool identity and no-op privacy remain unchanged. Deployed since r12 and carried by r15.2, r18 and r19; default-off except campaign `0c149cf8…`, enrolled since 2026-11-04. An r13 play-test report (GD-FIND-016) said Mass Healing Word can be chosen and cast but regains no HP, and Lay on Hands may still be broken. Its fix lane `31a9cf0b4` (early source finalize once any leg is approved, a prominent Sheet Apply step, favourites Lay on Hands **Use** through Hub healing) shipped in r14b and is carried by r15.2, r18 and the deployed r19; physical retest remains open, so the finding is not physically closed. |
| **active** | 2026-11-26 play-test fixes — released in r13 | Healing spells/TGTT Paladin Lay on Hands, character onboarding (create-in-campaign, GD-FIND-004/011/015), the Campaign content panel, brew-versions routes and Sheet refresh-churn fixes were merged on `truemichato-hub-playtest-fixes-integration` over r12 and are deployed in r13 (protocol 6, schema `0014` unchanged). Physical retest remains; the Mass Healing Word/Lay on Hands report (GD-FIND-016, fix deployed since r14b, physical retest open) means no healing finding is physically closed. See the [backlog](game-day-backlog.md#current-boundary). |
| **active** | Remaining V2 scope | V2-T3 still requires broader Character Sheet effect implementation and enablement; the remaining T4/T7 scope and V2-T8 participant-level provider verification retain their own acceptance gates |
| **active** | Broader typed DM controls (GD-FIND-010) | The disease-marker catalog/UI subset is locally integrated at `8e498cc2909f0e11ea9e8e689fe5f4479215dcce`, with [focused and integrated qualification](testing.md#disease-marker-local-qualification--2026-10-15). It uses existing condition commands, adds no disease mechanics, and was not published/deployed before r18; on 2026-11-27 it was merged locally onto the r13 line only. It was carried onto the r18 integration line (over the r15.2 base) and ships in `hub-staging-2026-11-30-r18`, deployed 2026-12-04 (protocol 7). The DM-MODIFIERS work (also deployed in r18) adds curated, server-built disease and DM-direct spell (Bless, Shield of Faith, Aid) effect groups and a max-of temporary hit-point grant under [ADR 0023](adr/0023-typed-named-modifier-operations.md) (protocol 7, migration 0016, applied by the r18 release); see ADR 0023 "Not in this slice" for deferred effects. The r18 counter pack (temporary HP set, inspiration, exhaustion, resources, pact slots, hit dice and death saves) was backend frozen dark in r18 behind `character.dm_typed_actions.v1`; r19 (`hub-staging-2026-12-04-r19`, deployed 2026-12-04) adds its DM **Counters** UI and makes the switch operable from `.env.hub` with no SQL or protocol change, and production enabled it on 2026-12-05 (see the [implementation status](implementation-status.md#r19-release-notes--dm-typed-actions-deployed-2026-12-04-enabled-2026-12-05)). The Counters UI is not yet physically accepted (a physical DM game-day acceptance is outstanding). The remaining item, defense, modifier, spell-effect and rule-dependent controls, post-merge ability-damage adapter, and participant acceptance remain open. |
| **active** | Membership provider-label privacy (GD-FIND-002) | [ADR 0022](adr/0022-member-provider-disclosure-consent.md) is implemented and independently reviewed, normally committed as `800966d432f828aa62300534d951653975bdaa4d` and locally integrated as `82ed1e76b18fdbf4b8b3fe1ce92b55db4bfaf80e`, then merged locally onto the r13 protocol-6/schema-0014 line on 2026-11-27. [Clean integrated automated evidence](testing.md#provider-label-privacy-local-integration--2026-10-15) covers the full disposable stack. Migration 0015 has `previousAppCompatible: false`, so delivery needed an expand release. It was carried onto the r18 integration line (over the r15.2 base) and deployed in r18 on 2026-12-04, which applied migrations 0015 and `0016` (protocol 7); no protocol-6 application may run against that schema. Real-provider/device acceptance remains open; no live consent or provider configuration changed. |
| **shipped** | r9/r10 invite-gated identity | ADR 0018/migration 0008, ADR 0019/migration 0009, identity linking and r10 reauthentication UX are merged and deployed. Game-day public metadata reported GitHub/Discord/Google available, invite admission, entitlements and identity linking; full participant-by-participant identity checks remain incomplete. |
| **deferred** | Horizons A-F and other exclusions | Retained under [Deferred horizons](#deferred-horizons-a-f) and [Explicitly deferred](#explicitly-deferred) |

The deployed Oracle release is annotated `hub-staging-2026-12-04-r19` (tag object
`5235295629b93f10af31e5570f7ba009c2d1b97e`) at `fcad68d86ba027e0b7e411080809d4ba4daa7dfe`, released at about
13:45Z on 2026-12-04 by r18's engine (evidence `20261204T134532Z-hub-staging-2026-12-04-r19-470361`) and
redeployed with DM typed actions enabled on 2026-12-05 (evidence
`20261205T172932Z-hub-staging-2026-12-04-r19-987473`; see the
[r19 release order](runbooks/deploy-promote.md#r19-release-order-dm-typed-actions)). It runs realtime protocol 7
with the migration ledger through `0016`; r19 added no migration. The previous release, annotated
`hub-staging-2026-11-30-r18` (tag object `874003fc5fd898f701eb9745c807fb3ca18d3151`) at
`eaa97da2a52a56b4a2fdc1272557780263220ee0`, was deployed at about 11:12Z on 2026-12-04 through the two-hop
[r18 release-engine transition](runbooks/deploy-promote.md#r18-release-engine-transition) (`0015` and `0016`
applied by the r18 forward-fix release after a verified pre-release backup) and is the application-only rollback
target. No fallback is active; fallback C (`hub-fallback-2026-11-30`) is the bound qualified fallback;
`hub-staging-2026-11-29-r15.2` (`d60b1a9a03d71c47306c06934e8e9d501ea92006`) is the
previous protocol-6 release and, like every protocol-6 binary, must never be restarted against schema `0015` or
later. Release history since the M gameplay release `hub-staging-2026-10-30-r12`
(`3867e67049ca204898788a09c833bba96011ef2b`, whose own promotion evidence is not recorded in this repository):
r13 (`f5ea711ab`, promoted 2026-11-27 06:19Z) → r14 (tagged, never deployed: HIGH libzstd1 CVE) → r14b → r15 →
r15.1 (tagged, never deployed) → r15.2 → r18 (via the `hub-maintenance-2026-12-04-r18` engine hop) → r19. Multi-target
operations (ADR 0020) are enabled only for campaign `0c149cf8…`, enrolled through
`HUB_MULTI_TARGET_OPERATIONS_CAMPAIGN_IDS` since 2026-11-04; other campaigns remain default-off. Party-stash
self-service withdrawals were enabled on 2026-12-04 by a same-tag r18 redeploy (release evidence
`20261204T123749Z-hub-staging-2026-11-30-r18-444239`; `/api/meta` lists `party_stash.self_service_withdraw.v1`
alongside `campaign.rules_policy.v1`), with each campaign off until its DM opts in. DM typed actions (`character.dm_typed_actions.v1`) were enabled on
2026-12-05 by the same-tag r19 redeploy; the Counters UI is not yet physically accepted. Before any r18-engine
invocation (including after a rollback to r18), the `.env.hub` typed-actions line must be reset to `false` or
removed; the stash line stays `true`. Private launch remains NO-GO. Draft PRs and later
repository changes, including commits after `fcad68d86`, are not
target-environment evidence until separately reviewed, merged, tagged, approved, and promoted.
The latest recorded isolated restore drill is `20261204T101555Z-5cc4d2`, credited 2026-12-04 10:25Z (RTO 325 s,
RPO 28,391 s; see the [drill record](runbooks/backup-restore.md)), which also completed the pre-deploy DRILL-REPIN
r18 forward-copy leg. The post-deploy repin has pinned the r18 drill target (rollback leg fallback C) in the
repository; the host pin checkout update and recovery-driver rebuild are pending. The registry's default target is
still r18 (no forward-copy leg); r19 has no registry entry yet, and an r19 post-deploy repin has not been decided
or done. `deploy/hub/monitor-host.sh` fails when restore-drill
age exceeds 35 days and the [release preconditions](runbooks/deploy-promote.md#preconditions) require a drill
within 35 days, so the operator must complete the next drill by 2027-01-08, or earlier after a material recovery-path change such
as a new migration.

## Selected M14 first delivery — source-only status

> **Historical record.** M was subsequently tagged `hub-staging-2026-10-30-r12` at
> `3867e67049ca204898788a09c833bba96011ef2b` (after the `hub-maintenance-2026-10-30` E transition), and its
> protocol-6/schema-0014 gameplay is carried by r15.2, r18 and the deployed r19. The 2026-10-17 source-only status below is
> preserved as written and no longer describes the deployment.

The decision owner selected the schema-14 application with the A7/E release-engine work as the first
delivery. The local chain is D `4578c8671a7b05066fb9a19411cb8a31cdd753ef`; E base
`4172b926e66764542e9017b96c7a292e0f94b59e`; E test follow-up
`055a285ea9cc576dab8ff4b0aac4a3a5d3736d41`; and E test-only correction
`aef1090ea871eb46cdf550db3944ca5305c07fce` (parent `055a285`, one release-automation test).
A7 component `035e838ad28455d5d70b8ee06989edc65709913b` -> M merge
`b9fea164a75952c6b4d196a142f312c9b2f519ca` (ordered parents A7, E base) -> test repair
`a35af555a1d1cd25e2ba9d2d98b11677ca5917c3` -> records commit
`b835e9c8cbc4a5c5439bb44a35afdfa105561467` -> integrated M `fbc91bbe33d00b9af48644cac9eb3e5e2bd663d4`
-> docs commit `6d8c71070f4fb16a9955d3013a7fa8471029920c` -> selected B source
`2c03c17a26fcecf5f1f53abbefef471741b938b0` (ordered parents `6d8c710`, `aef1090`).
M remains protocol 6 with required migration 0014. The approved four-document update will be a separate
docs-only M descendant of selected B; it does not change B's selected source identity.

The earlier exact-source E publication run `39053045735`, at published E `055a285`, failed source
scanning on the synthetic `HUB_COOKIE_SECRET` canary alias in the release-automation test. The
affected-regression and migration/roles jobs passed; the dependent stack job was skipped, and a
missing-files artifact-upload failure was secondary. A separate later local M scan flagged an
environment-derived missing-database URL and two password-free fake-`psql` URL fixtures in M-only tests.
These were not live credentials, and the fake `psql` never connected. The E CI and local M failed
samples remain distinct. The test-only E correction `aef1090` and selected M source
`2c03c17a` subsequently passed their local scans and targeted gates, but no corrected E publication or
new serial CI has run; those steps are approved and remain pending. Earlier E `055a285` and M
`6d8c710` sources were published; the corrected heads remain local, without qualified release images
or deployment. The 12-path E preparation result remains a narrow historical sample, distinct from the later
14-path D-to-E delta and the post-`055a` correction.

The decision owner superseded the prior B selection `a35af555a1d1cd25e2ba9d2d98b11677ca5917c3` and
selected `2c03c17a26fcecf5f1f53abbefef471741b938b0` as B source. This is the same gameplay as intended M,
not a gameplay-regression hedge. B is not a qualified image, release candidate or rollback fallback:
static labels, exact-B authorization, Linux entry path, complete recovery matrix, SQL/ACK,
scheduled-job compatibility and next-release path remain open. The docs-only M descendant will be
distinct from B. Separate Q source-only work covers seven paths and remains under review; Q has no
accepted executable qualification or evidence export, and no accepted full configuration mapping.
An isolated-fixture profile cannot qualify a different intended deployment's exact five-field
configuration merely through an identifier mapping. No Q, E or B
production change is implied.

This first-delivery selection does not cancel or demote other approved program work, including later Brew,
privacy-15, named-modifier-16, B3/B4, Wave D, physical-game-day and decision-owner work. M is **not ready
for promotion**: exact-source remote CI, images, real-PostgreSQL/roles/SQL-ACK, migration-0014 index-window,
full B-aware recovery and static-image-label/driver, fresh backup/restore, provider, operator and immutable
tag gates remain open. Keep promotion preconditions separate from post-deployment exact-campaign
enablement and hands-on provider/participant/device acceptance; those later checks do not make pre-deployment
promotion circular. The V1 private-launch NO-GO and all existing game-day findings/dependencies remain
unchanged.

## V1 launch closeout

The deployed r11f correction bundle includes GD-FIND-003/006/007/009 source fixes with GD-FIND-013
owner-only retained Roll History (latest 200 own authorized rolls, live across devices and after reload).
It uses existing domain events, protocol 5, and no migration;
query/lock budgets fail explicitly, and finite load tests do not establish unbounded-growth performance.
Exact-source CI, Git publication, immutable tagging, approved shared-host dry run, human-confirmed
promotion and independent post-release/off-machine backup checks are complete. Physical retest is
waived for r11f, while the decision owner's private-launch GO/NO-GO remains separate. Subsequent explicit
approvals completed Wave A integration/publication; its release/enablement gates remain unchanged.
On 2026-10-12 the decision owner requested the correction release as r11f and waived another physical
game-day retest before continuing engineering. That changes the physical recheck requirement for this
bounded release, not its automated/operational safeguards, the measured historical evidence, a
private-launch GO, or the separately held design/gameplay scope. The r11f follow-up now also corrects
GD-FIND-004/005's explicit-local entry and nested sharing UX without changing authority; it does not
integrate draft #289's outer disclosure. The verified release completed at 2026-10-12T10:53:06Z. See the
[r11f release preparation](game-day-backlog.md#r11f-correction-release-preparation--2026-10-12).

Phase 6G and V1-G1 are complete. The 2026-09-28 r10 physical game day returned **NO-GO**. The remaining launch
gate retains an explicit private-launch GO/NO-GO and unresolved design/evidence decisions; the r11f
correction-release physical retest is waived. This rollout
gate proceeds in parallel with V2 engineering and gates expansion of the private pilot, not implementation
or merging of independently safe V2 work. Wave A's live delivery happened through r12 and is carried by r15.2, r18 and the deployed r19; any enrollment beyond
campaign `0c149cf8…` remains separately gated.

### V1-G1 — host-operations proof (**complete 2026-09-13**)

Scope:

- install, enable, and observe the checked-in maintenance, backup, and host-monitor timers;
- pull an encrypted backup to a second trusted machine without granting the staging host write access;
- restore that backup to an isolated target and prove representative Hub workflows within RPO <=24 hours and
  RTO <=4 hours;
- dry-run and deliberately promote a verified release;
- prove release operations remain confined to the named Hub Compose services and never use destructive
  environment or volume teardown;
- rehearse rollback to the prior exact release, including application,
  migration-compatibility, readiness, and WebSocket recovery checks.

Acceptance:

- timer status and bounded operational-run evidence show successful scheduled execution;
- the off-machine archive hash matches and no plaintext database backup leaves the host;
- the isolated restore is readable, migration-current, and completes within the recovery objectives;
- rollback follows the repository runbooks and restores a healthy exact-release service without ad hoc database
  edits;
- release evidence shows only Hub services were recreated or stopped, with no Compose `down`, service-wide
  cleanup, or volume deletion;
- evidence records timestamps, release, migration version, operator, duration, outcome, and follow-up issues
  without secrets or private campaign content.

Evidence completed on 2026-09-12:

- r7 deployed from annotated tag `hub-staging-2026-09-10-r7`;
- systemd maintenance, backup, and five-minute monitor timers installed and enabled from hash-matched files;
- manual maintenance and backup succeeded; Healthchecks.io failure and recovery signals were observed;
- encrypted archive `hub-20260912T092100Z.dump.enc` copied off-machine with matching SHA-256;
- authenticated isolated restore passed with RPO 3,865 seconds and continuous RTO 6,772 seconds;
- exact preserved-r6 application reads passed on schema `0007`, followed by exact-r7 return;
- every disposable recovery resource and temporary credential was removed without changing production identities.

Final scheduled evidence completed on 2026-09-13:

- the maintenance timer triggered at `01:22:40Z`; one non-skipped service invocation produced one succeeded
  operational row at `01:22:41.800835Z`;
- the backup timer triggered at `02:28:07Z`; one service invocation produced one succeeded operational row and
  `hub-20260913T022807Z.dump.enc`;
- the archive is 139,953 bytes, mode `0600`, owned by `ubuntu:ubuntu`, starts with `HUBENC1`, and has SHA-256
  `997c70f3c67e762422764203a3ab73582c2e6782a5b23ec2c4e5d51b7ca90816`;
- the next daily timer schedules were present, Healthchecks monitoring succeeded, migrations remained exactly
  `0001`-`0007`, and the exact r7 DB/BFF/static/edge containers remained running with zero restarts.

V1-G1 is complete. Continue normal scheduled observation; do not treat this evidence as permission to skip
future failures or freshness policies.

### V1-G2 — physical one-DM/two-player game day (**NO-GO; remediation active**)

V1-G1 passed on 2026-09-13. The r10 run on 2026-09-28 found a P1 convergence failure and disabled
targeting; the final decision was NO-GO. The [private game-day runbook](runbooks/private-game-day.md)
governs the next run; the [backlog](game-day-backlog.md) lists all findings, follow-ups, and re-entry evidence.

Scope:

- one DM and two players use real GitHub OAuth on physical desktop/mobile devices;
- exercise invitations, campaign context, character copy/attach/move, DM workspace, realtime projection,
  structured effects, grants, party inventory, transfers, reconnect, lease takeover, and local-mode isolation;
- observe service-worker behavior, privacy/role boundaries, operational signals, and participant-facing failure
  recovery during a real table session.

Acceptance:

- no unresolved P0/P1 defect, tenant leak, private-field leak, lost/duplicated asset, or unexplained stale state;
- DM and player tasks are understandable without developer guidance or database edits;
- the deployed release remains healthy through disconnect/reconnect and at least one rehearsed operator recovery;
- participant feedback, defects, metrics, backup age, and outbox/database health are recorded;
- maintainers record an explicit private-V1 go/no-go. Expansion remains invite-gated and private.

## V2 delivery rules

Each train below is independently releasable once its listed architecture dependencies and acceptance criteria
pass. V2 engineering does not wait for V1-G1, V1-G2, or the V1 go/no-go. A train must not wait for unrelated
V2 work, and merging a train does not silently enable it.

V2-T0's implementation is shipped and remains the first operational foundation. Its live Oracle
dry-run/release and induced-failure evidence passed during r7 qualification. Genuine scheduled daily
maintenance and backup executions passed on 2026-09-13, completing V1-G1. V2 product enablement remains
subject to each train's own acceptance criteria and the private-launch go/no-go; independently safe feature
code can still be reviewed and merged behind disabled capability gates.

Every train must:

- preserve signed-out/local-only behavior;
- define authorization, projection/privacy, idempotency, failure, reconnect, migration, rollback, telemetry, and
  accessibility behavior where applicable;
- add server-advertised capability/version metadata and fail closed when a required capability is absent;
- default new campaign capabilities off until their acceptance evidence is recorded;
- hide or explain unavailable UI and reject disabled API commands authoritatively;
- keep old clients readable where possible and require an explicit protocol upgrade where correctness or privacy
  cannot be preserved;
- update implementation status, traceability, risks, tests, runbooks, and this roadmap in the same release.

The approved decision-record sequence has landed:

| ADR | Decision | Primary trains |
|---|---|---|
| [ADR 0011](adr/0011-authorization-scoped-character-projections.md) | Authorization-scoped projections and privacy | V2-T2, T7 |
| [ADR 0012](adr/0012-idempotent-semantic-character-operations.md) | Semantic operations and reconciliation | V2-T3, T4, T7 |
| [ADR 0013](adr/0013-device-scoped-active-campaign-context.md) | Device-scoped campaign context | V2-T5 |
| [ADR 0014](adr/0014-multi-provider-identity.md) | Identity-provider registry | V2-T8 |
| [ADR 0015](adr/0015-campaign-rules-policy.md) | Campaign rules policy | V2-T6 |
| [ADR 0016](adr/0016-atomic-peer-source-costs.md) | Atomic peer source costs | V2-T7 |
| [ADR 0018](adr/0018-invite-gated-first-access.md) | Invite-gated first account access and future creator entitlement boundary | r9 identity |
| [ADR 0019](adr/0019-provider-neutral-account-entitlements.md) | Provider-neutral account entitlements and reauthentication | r9 identity |

## Approved V2 release trains

### V2-T0 — release automation (**shipped — implementation and r7 live promotion proven**)

Purpose: make the exact source-to-Oracle promotion and rollback path repeatable before increasing product scope.

Implementation shipped in [PR #219](https://github.com/TrueMichato/ThelemarTools/pull/219). The live Oracle
path subsequently promoted annotated r7, preserved the prior exact application images, and produced redacted
release evidence. Genuine daily maintenance/backup timer observations completed V1-G1 on 2026-09-13.

Deliver:

- protected, auditable promotion of an exact reviewed release artifact/tag;
- deliberate deployment initiated by an authenticated, authorized operator after review; merge/tag creation
  alone never changes the target environment;
- automated migration plan/apply, readiness, smoke, provenance, backup-age, and rollback-precondition checks;
- release evidence tying source, build, protocol, migration, tests, SBOM/provenance, deployment, and operator
  approval together;
- application auto-rollback only when the deployed and prior application versions are both compatible with the
  current schema;
- expand/contract migration sequencing for future schema changes;
- a dry-run path and a documented manual break-glass path.

Acceptance:

- one approved invocation promotes the exact reviewed release without rebuilding untracked code on the host;
- failed preconditions stop before traffic changes; partial deployment fails visibly and is recoverable;
- rollback target and migration compatibility are proven before promotion; an unhealthy schema-compatible
  application rollout may return automatically to the prior application;
- automation never reverses a migration and never restores a backup over the production/staging database;
  incompatible recovery stops mutations and requires the explicit isolated-restore/runbook decision;
- future migrations prove the expand/deploy/contract sequence, with contraction occurring only after every
  supported application version has stopped using the old shape;
- secrets are neither printed nor embedded in artifacts, commands, logs, or evidence.

### V2-T1 — legible activity log (**shipped**)

Purpose: turn durable events into a player- and DM-readable campaign history.

[PR #218](https://github.com/TrueMichato/ThelemarTools/pull/218) shipped the semantic presentation,
display-name snapshot, historical fallback, lifecycle, and production-packaging implementation.

Deliver:

- plain-language actor, action, subject, target, outcome, and time for supported campaign events;
- character display-name snapshots on every new character-related event so history survives rename, detach, and
  deletion;
- old-event fallback that uses the best authorized current name when available and a stable neutral label when
  it is not;
- `detail.title` as the primary rendered event title when present, falling back to roll category only when the
  semantic title is absent;
- role-filtered detail, pagination, reconnect-safe ordering, empty/error states, and accessible filtering;
- stable semantic event presentation rather than raw internal ids or payload dumps.

Acceptance:

- common invite, membership, character, effect, grant, inventory, transfer, and policy events are understandable
  without inspecting JSON;
- rename, detach, and deletion do not rewrite or erase the display name captured by a new event, while historical
  events without snapshots still render an explicit fallback;
- a roll with `detail.title` displays that title rather than the generic roll category;
- unauthorized/private fields never appear, including through pagination, replay, or stale clients;
- reconnect/replay produces no duplicate, missing, or reordered visible entries;
- desktop/mobile and keyboard/screen-reader checks pass.

### V2-T2 — projection and privacy foundation (**shipped**)

Purpose: establish the versioned contract all richer live campaign features use.

Shipped as [ADR 0011](adr/0011-authorization-scoped-character-projections.md): `server/src/character-projection.js`
holds the versioned catalog, presets and overrides; migration `0004` persists per-character policy;
the T2 rollout introduced protocol 2 and the current implementation has since advanced to protocol 6;
`character.projection.updated` is replaced by metadata-only
`character.projection.invalidated`; resync carries a cursor and cache-invalidation refs only; and owners
configure sharing from the Character Sheet campaign panel against a server-computed preview.

Deliver:

- realtime character events containing only character id/revision invalidation, never character fields or a
  projection payload;
- authorization-scoped projection fetches after invalidation, using one authorization path for initial load,
  refresh, and resync;
- an owner view that is canonical truth;
- a DM/co-DM view that exposes canonical truth plus an exact preview of what peers share;
- one shared peer profile for all peer viewers, rather than viewer-specific ad hoc documents;
- reviewed presets plus fixed, type-safe per-field `share`, `hide`, and `replace` overrides;
- versioned projection schemas, field-level privacy tests, safe unknown-version behavior, and a documented
  boundary between canonical private documents and derived live views.

Acceptance:

- every projected field has an owner, audience, purpose, and test;
- WebSocket payloads reveal no character data beyond the authorized character id/revision invalidation;
- owner fetches equal canonical truth, DM/co-DM fetches include truth plus the peer preview, and every peer sees
  the same shared peer profile;
- presets and fixed overrides cannot introduce unknown fields, invalid replacement types, or an audience wider
  than their declared contract;
- HTTP reads, WebSocket invalidations, logs, Party Tracker rows, targeting selectors, carry summaries, and
  inventory summaries leak no hidden/replaced field or inferable private value;
- unknown projection versions and revoked access fail closed while loaded private data is removed or made
  inaccessible;
- projection generation cannot mutate or persist the canonical character/Board document.

### V2-T3 — live semantic effects on the Character Sheet (**active — Wave A1 six-kind immediate lane published; broader Character Sheet effects remain**)

Dependency: V2-T2.

Deliver:

- DM/co-DM semantic effects auto-apply through typed Character Sheet state operations and notify the character
  owner;
- peer-originated effects derive from an actual ability/spell the peer can use and require target approval before
  application;
- stable operation ids shared across proposal, acceptance, server mutation, realtime invalidation, and local
  reconciliation;
- accepted semantic damage, healing, condition, resource, and supported modifier effects update derived sheet
  UI live and survive save/reload/reconnect;
- reconciliation that applies effect `E` to the player's current local state while advancing the accepted base
  to the server canonical state, preserving unrelated local edits;
- unsupported/custom effects remain explicit player work rather than guessed mutations;
- explicit handling for an in-flight save, reconnect/resync, lease fencing, stale editors, and access/session
  revocation;
- dedicated semantic-operation recovery when automatic reconciliation is unsafe, never blind reuse of the
  current revision-conflict modal.

Acceptance:

- each supported effect changes the authoritative state and every affected derived display exactly once;
- DM/co-DM effects apply and notify without target approval; peer effects cannot be created from arbitrary text
  or apply before the target accepts;
- duplicate delivery, refresh, reconnect, stale retries, and replayed approval cannot reapply a stable operation
  id;
- applying `E` during unsaved local work preserves those local changes and advances the accepted base to the
  canonical server result, so the next save cannot revert `E`;
- in-flight save, reconnect/resync, fencing, takeover, and revocation scenarios end in an explicit consistent
  state without opening the generic revision-conflict modal as a catch-all;
- unsupported or policy-forbidden effects do not partially mutate a character;
- local sheets and campaigns without the capability retain current behavior.

Wave A1 completes the existing immediate DM/co-DM lane for the six version-1 operations without enabling
protocol-6 multi-target authority. Valid canonical no-ops are auditable and replayable, omit projection
invalidation, and use a revision-only ordering point because migration 0005 requires a unique applied revision
and the normalized migration-0011 multi-target model remains a separate contract. A1 is independently reviewed,
integrated and published in the Wave A stack. Live delivery remains subject to A7, not an inferred launch GO.

### V2-T4 — party inventory, carry, and item awards (**active — player stash/transfer/carry and DM award slices shipped**)

Dependency: V2-T2. It reuses the existing authoritative party inventory, grant, and transfer primitives.

Deliver:

- a first-class player/DM party-inventory experience;
- rules-aware party and character carry summaries without creating a second inventory ledger;
- targeted item awards to a character or the party, with source/metadata identity preserved;
- atomic move, split, merge, accept/reject/cancel, capacity-warning, and recovery flows.

Acceptance:

- displayed quantities, denominations, weight, capacity, and ownership match authoritative state after every
  terminal outcome;
- no award or transfer duplicates, loses, or silently rewrites item metadata;
- carry rules identify their campaign policy/edition and warnings explain unsupported/custom cases;
- permission, contention, near-limit, reconnect, rollback, and mobile-accessibility tests pass.

Implemented slice:

- owned cloud Character Sheets render the authoritative party stash, support privacy-safe direct-pass
  destinations and escrow-backed partial transfers, and reconcile character truth after terminal outcomes;
- one atomic idempotent DM/co-DM batch from catalog, recent awards, campaign items, or the authoritative stash;
- ordered multi-character grants, one conserved stash debit, strict safe item summaries, bounded notes, and carry
  invalidation;
- shared eligibility/weight summaries, policy-version-fenced carry writes, and privacy-safe
  known/lower-bound/unavailable preview states;
- source/species/edition content admission is enforced for grants, awards, and accepted transfers into characters;
- memory/PostgreSQL parity, authorization/idempotency/contention/event ordering, rendered UI, and real-stack
  coverage.

The locally committed B1/B2 candidate presents searchable authorized stash stacks, all denomination balances,
informational shared weight and recent authorized inventory activity. DM/co-DM links focus the existing
move, award and approval controls; players continue from owned Sheets and spectators remain read-only.
One Sheet composer handles Deposit, approval-required Request and Pass, including currency-only commands.
Independent review and full local qualification are complete. Normal local commit
`281b505b48a5405092cec26d823e31fad80c8de7` preserves the qualified candidate; it is not
deployed. It was published in documentation descendant `5b6c1a7dff2ae96ff23c82b491c0189979d07487`,
whose four exact-source CI jobs passed. [The exact-delta evidence](testing.md#b1b2-local-qualification--2026-10-15)
retains the failed samples and subsequent clean run separately.

Remaining T4 scope includes B3 award/stash extensions, [ADR 0021](adr/0021-opted-in-self-service-stash-withdrawals.md)
self-service authority and the full B4 repeated-use/recovery acceptance gate. The B4 gate is now
**locally proven** on branch `truemichato-hub-b3-awards-and-stash`. The proof covers a Memory/PostgreSQL
conservation ledger, PostgreSQL contention, a recovery matrix and a two-user no-reload journey; see the
[evidence](testing.md#b4-inventory-acceptance-local-evidence). It is not published, deployed or enabled,
and physical acceptance is not measured. The workspace and composer
do not complete policy/capacity UX for every future move or award, authorize a withdrawal, or establish
physical acceptance. Existing campaign approval behavior stays unchanged.

### V2-T5 — whole-site campaign context per browser/device (**shipped**)

Dependency: V2-T2 for privacy-safe context summaries.

Deliver:

- an explicit active-campaign context available across the site, scoped to one browser profile/device;
- select, switch, clear, expired-access, deep-link, and multi-tab behavior;
- early rules/homebrew/projection activation without writing campaign identity into local character data.

Acceptance:

- two devices can intentionally hold different active campaigns for the same account;
- switching or losing access clears prior campaign overlays and private projections before new page data loads;
- signed-out/local-only pages remain unchanged and never inherit stale campaign state;
- tabs converge safely within a browser profile, while explicit campaign deep links remain deterministic.

Implemented slice:

- one account-bound, device-local selection coordinator shared by Hub, ordinary navigation, Character Sheet, and
  DM Screen, with `BroadcastChannel`/storage convergence and explicit `?local=1` routes;
- lightweight accessible switchers on Hub and shared navigation without importing the heavy data/render graph
  into Hub-owned shells;
- pre-data temporary brew/rules/policy activation, complete ordered teardown, generation/abort fencing, and
  capability gate `campaign.active_context.v1`;
- authorized bare Character Sheet/DM Screen defaults, deterministic pinned resources, access-loss concealment,
  BFCache/reconnect revalidation, production-stack Chromium coverage, and four killed high-risk mutants.
V2-T5 owns context transport and teardown; ADR 0015/V2-T6 now consumes that metadata for content enforcement.

### V2-T6 — enforced campaign rules/source/species/edition policy (**active — content and carry enforcement shipped; other non-content rules remain advisory**)

Dependencies: V2-T2 and V2-T5.

Deliver:

- versioned DM-configured rules, source, species, and edition policy;
- authoritative enforcement at create/import, attach/move, award, and relevant mutation boundaries;
- grandfather warnings for existing content that becomes noncompliant;
- explainable policy summaries and migration previews.

Acceptance:

- new violations are rejected consistently by API and UI with actionable reasons;
- existing characters/items are never silently deleted or rewritten; they remain usable only according to the
  documented grandfather rules and display warnings;
- policy changes identify affected entities before activation and are auditable/reversible by version;
- stale clients cannot bypass current policy.

Implemented rules slice:

- a closed, versioned catalog exposes stable rule ids, applicability, parameters, defaults, and truthful
  **Enforced**, **Advisory**, or **Planned** lifecycle labels;
- DM/co-DM management supports search/filter, before/after review, atomic immutable publication, stale-base
  fencing, and activation of an earlier version without rewriting history;
- schema-v1 TGTT/exhaustion/carry versions remain readable and project to the same legacy settings shape;
- players receive a bounded read-only summary, while authored notes and complete policy bodies stay on the
  DM management path;
- one pure browser/server evaluator capability-, protocol-, schema-, catalog-, rule-version-, surface-, and
  active-policy-pin gates effective TGTT/exhaustion settings;
- Character Sheet runtime/build flows and DM Party Tracker consume only the transient evaluated projection;
  activation, teardown, rollback, reconnect, and realtime replacement never persist campaign settings;
- policy-sensitive carry summaries are fenced by the active immutable rules-version identity in both stores.

Implemented content-policy slice:

- DM/co-DM source, species/race identity, and 2014-only/2024-only/mixed edition controls are selectable and
  published as typed content-policy version 1 inside immutable rules versions;
- campaign and personal-brew availability are separate: active campaign brew augments campaign pages without
  mutating personal brew, while absent personal sources cannot widen the campaign;
- Builder, Quick Build, Level Up, Respec, spell/feat/item/class/species candidate projection, imports, clone/
  attach/move admission, direct character deltas, grants/awards, and accepted transfers into characters fail
  closed on newly disallowed or unknown identities;
- existing campaign characters remain playable and receive bounded grandfather warnings; unrelated edits and
  removals remain valid, and policy activation/rollback never rewrites character data;
- exact active rules-version fencing, memory/PostgreSQL parity, privacy-shaped events/summaries, reconnect/
  rollback/campaign-switch teardown, production-stack Chromium, and mutation tests cover authority boundaries.

Carry-weight and encumbrance-tier settings are also **Enforced** (calculation/projection plus policy-fenced
carry writes on their proven surfaces); remaining non-content house-rule behavior (`tgtt.enabled`, exhaustion,
jumping, linguistics, and critical rolls) stays advisory.

### V2-T7 — player targeting (**first one-to-one player slice implemented; broader targeting active**)

Dependency: V2-T2. Integrations with V2-T3/T4 activate only when those capabilities are also enabled.

Implemented first slice:

- from an authenticated campaign Character Sheet, cast PHB/XPHB Cure Wounds using one selected standard spell
  slot from one player-owned source character against one privacy-visible player-owned campaign character;
- explicit target-owner accept/reject, proposer cancel, bounded expiry, lifecycle cancellation, outgoing status,
  reconnect/resync recovery, and audience-scoped activity;
- [ADR 0016](adr/0016-atomic-peer-source-costs.md) acceptance atomically consumes the source slot and applies the
  deterministic healing exactly once; self-targeting uses one combined character revision/operation leg;
- protocol/capability mismatch, stale membership/rules/character state, unavailable cost, and inapplicable healing
  fail closed without partial mutation or hidden-state disclosure.

Still to deliver before the whole track is shipped:

- multi-target and party resolution, NPC/monster targets, broader player abilities/spells and source-resource
  kinds, and supported DM target-set workflows;
- partial-resolution semantics for target sets larger than one.

Wave A0 now accepts the narrower [ADR 0020](adr/0020-consented-multi-target-operations.md) contract for the first
multi-target implementation. Protocol-6 version 1 caps the immutable proposal at 1-8 ordered unique
player-character targets because every leg has independent consent, event, lock, lifecycle, and reconciliation
work; a future measured contract version may raise that limit. Each target owner responds through a unique
opaque invitation id. Source-owned legs use source finalization as consent and remain deselectable. After all
responses are terminal or collection closes, the source submits one exact ordered approved/current subset. The
source may also finalize earlier, while collection is still open, once at least one leg is `approved` or
`approved_by_source`: under the same parent lock that finalization first closes collection exactly as the deadline
would (still-pending legs become `expired`, the parent becomes ready), and a rejected selection rolls that close
back. Without an approved leg finalization still returns `COLLECTION_NOT_READY`. This early close shipped in r14b
and is carried by r15.2, r18 and the deployed r19 (see the [ADR 0020 amendment](adr/0020-consented-multi-target-operations.md)).
Empty selection is explicit cancellation. One source cost and every selected leg then commit atomically, or none.
Reviewed healing templates may set `allowTargetNoOp=true`: a selected full-HP target records an applied no-op
without revealing that target state to the source, while the single source cost is still consumed.

Protocol-6 v1 also caps live work transactionally at 3 collections/source character, 5/source account,
50/campaign, and 20 pending invitations/target owner, with explicit mutation throttles and oldest-pending cursor
pagination. Protocol 3/4/5 fails closed on every multi-target mutation, read, WebSocket, resync, and replay
surface. DM/co-DM receive bounded workflow projections intentionally for support, abuse moderation, lifecycle
diagnosis, and audit; a target owner never sees co-target identity or decisions.

Global source-account and target-owner caps are serialized across campaigns by dedicated seed-10 quota locks
acquired in ascending account UUID order before campaign authority.

The server authority is **reviewed, integrated, published and deployed (r12, carried by r15.2, r18 and r19)**; it is enabled only
for campaign `0c149cf8…` since 2026-11-04. A2's migration 0010 precedes A3's
multi-target migration 0011, additive migration 0012 supplies only the bounded target-owner recovery index, and
migration 0013 repairs only the source-owned lifecycle validator. Migration 0014 adds event-reference lookup
indexes; the deployed migration ledger now runs through `0014`.
Protocol 6, routes, both stores, events, capability advertisement, required-version/
policy/role/backup/restore contracts, and marker-aware rollback preflight are checked in.
The reviewed A4 workflow extends the existing source/incoming controllers on the same Sheet route for Campaign
Overview and ordinary-site entry. Incoming recovery is account-wide, but consent/navigation and adoption use only
exact current-authorized `targetRef` -> `owner_truth.character.id` identity, never names or event-history scans.
Source-owned multi candidates are deselectable; singular Cure Wounds self-targets still require manual consent.
Current detail/outgoing/recovery drives readiness; historical exact-command receipts acknowledge only that command.
Revisionless no-ops cover every reconciliation track without character adoption, redraw, PATCH, or watermark
advance. An actor-scoped tab-session journal retains at most 256 exact no-op leg keys across reload; older evicted
notice identities are not an unlimited deduplication guarantee. The independently reviewed A5 workflow supplies exact
PHB/XPHB HW/MHW descriptors and XPHB LoH heal-only ordinary-resource binding under the authorized
table-adjudicated boundaries. A5 retained-reviewer closure and A6 composition review are complete; capability
defaults and live-delivery gates are unchanged. The completed engineering sequence was:

1. **A1:** DM typed effects.
2. **A2:** generalized source-cost authority.
3. **A3:** normalized migration 0011, additive recovery-index migration 0012, validator-repair migration 0013, and server state machine implemented default-off, after A2's migration 0010.
4. **A4:** Character Sheet proposal/response/finalization UX and per-leg reconciliation.
5. **A5:** Healing Word, Mass Healing Word and XPHB heal-only Lay on Hands templates.
6. **Group 1 (user-approved 2026-11-27; one droppable merge, shipped in r15 and carried by r15.2, r18 and
   the deployed r19):** PHB/XPHB Prayer of Healing and Mass Cure Wounds (multi-target), Heal (HP only) and Lesser/Greater Restoration (`condition.remove` of one listed
   condition). Same kinds, protocol 6, migration 0014 and registry versions. Disease cure, Greater Restoration
   exhaustion/curse/ability-score/HP-maximum options, Heal's condition endings, and XPHB Prayer's Short Rest and
   once-per-Long-Rest limit are **not implemented**; see the
   [API reference](api-reference.md#group-1-reviewed-peer-spells-prayer-of-healing-mass-cure-wounds-heal-lessergreater-restoration).

NPC/monster targets, arbitrary prose, damage combat resolution, offline writes, repeated partial commits,
per-target costs, and post-proposal target additions remain deferred. A0's PR merged and reviewed descendants
are published on `multiplayer-hub`; old stacked-PR disposition is not permission for a new release.

Migration 0011 is additive before use. The first accepted multi-target proposal permanently inserts an
FK-independent usage marker which normal cleanup never deletes. Once that marker exists, rollback to a true
pre-0011 binary is forbidden; rollback must use an A3-aware bridge release which understands child history/
cleanup and the marker. A pre-0011 rollback target requires the marker to be absent or a separately reviewed destructive
history/event/outbox/recovery export/purge process, with marker deletion last, outside normal rollback.

Acceptance:

- only authorized targets see private requests or details;
- target sets are fixed and auditable for each command, with explicit behavior when membership changes;
- retries cannot duplicate work and partial completion is visible and recoverable;
- the implemented Cure Wounds slice does not mark all of V2-T7 **shipped**;
- at least one peer ability/spell with a slot, charge, or use cost commits the source cost and target effect
  atomically exactly once;
- reject, cancel, and expiry consume no source cost; concurrent or unavailable cost fails without any target
  mutation;
- source-cost and target failures remain privacy-preserving and non-enumerating;
- disabled downstream capabilities cannot be targeted through API or stale UI.

### V2-T8 — Discord and Google identity-provider framework (**active — deployed; physical acceptance incomplete**)

Deliver:

- a provider-neutral OAuth/OIDC adapter contract, stable external-subject identities, and account-linking model;
- Discord and Google implementations with provider-specific configuration and claims validation;
- linking only from an authenticated Hub session after fresh reauthentication;
- safe link, unlink, collision, recovery, invite admission, session-revocation, audit, export, and deletion
  behavior across every linked identity.

Implemented:

- provider-neutral identity/session provenance, durable one-time OAuth transactions, and the validated provider
  registry;
- bounded Discord OAuth and Google OIDC adapters with provider-specific claim, PKCE/nonce, JWKS, and failure
  validation;
- capability-gated identity listing, fresh-reauth link intent/callback, different-identity unlink, last-identity
  and required-provider retention, account-level security UI, and all-session/lease/socket rotation;
- paired first-enable acceptance of successful sign-in or linked outcomes and optional-legacy-allowlist rollback
  preflight;
- deterministic memory/PostgreSQL/production-stack coverage. The r10 game-day public metadata advertised
  GitHub, Discord, and Google as available; it did not record every participant's linked-provider outcome.

Still to verify:

- participant-by-participant linked-provider sign-in, same-account/membership continuity, and reauthentication
  on the deployed release; do not infer these from public provider availability alone.

Acceptance:

- signing in through a linked provider reaches the same Hub account without duplicating ownership or membership;
- linking without both an authenticated session and successful reauthentication is rejected;
- a provider subject already owned by another Hub account can never be linked, transferred, or auto-merged;
- unlinked matching email/login strings never auto-merge accounts;
- state, PKCE/nonce where applicable, redirect, token, issuer/audience, subject, and session-rotation tests pass;
- losing one provider does not strand an account that retains another verified sign-in path;
- invite-gated admission, invite redemption, session/device revocation, audit attribution, account export, and deletion
  behave consistently regardless of which linked identity established the session;
- provider rollout is separately gated and GitHub remains available until migration evidence supports a change.

### V2-T9 — Campaign Overview critique and redesign (**shipped**)

Shipped in [PR #243](https://github.com/TrueMichato/ThelemarTools/pull/243), merged as
`b8d31d3416b934cc9275b859b5932db050005351` from final PR head
`c8d5f0333d1bd8f7867b91c7ecb7170a9838671b`. The implementation consumes the accepted T1/T2/T4/T5/T6/T7
surfaces without claiming the unfinished portions of T3, T4, T7, or T8.

Design evidence and decisions: [Campaign Overview redesign brief](campaign-overview-redesign-brief.md).

Deliver:

1. an Impeccable review of task hierarchy, information architecture, privacy cues, responsive behavior,
   accessibility, failure states, and cognitive load;
2. an evidence-backed redesign of Campaign Overview around DM/player jobs, the legible activity log, live
   capabilities, policy, inventory, targeting, and context;
3. a one-surface rollout that preserves incumbent task access and compares the redesigned route against the
   existing capability, role, state, responsive, and accessibility contracts.

Acceptance:

- critique findings map to explicit design decisions or documented deferrals before implementation;
- primary DM/player tasks require no internal ids or developer vocabulary and expose capability/policy state;
- keyboard, screen-reader, contrast, 390 px portrait, mobile landscape, loading/empty/error/offline, and long-data
  states pass;
- redesign does not weaken authorization, privacy, local mode, or operational observability.

Implemented:

- a role-adaptive pinned session brief leads with campaign identity, party readiness, attention, recent activity,
  and one role-specific next action;
- existing effects, transfers, XP, item awards, membership, homebrew, and rules capabilities remain available
  through progressive disclosure;
- zero/one/many-character launch behavior is explicit, spectators and archived campaigns remain read-only, and
  desktop/mobile day/night states retain accessible hierarchy;
- historical role replay is fenced against current authority, archived bootstrap and event parity remain readable,
  archived mutations are closed in both stores, and PostgreSQL cursor/snapshot authority is transactionally
  consistent.
- The earlier dual-surface/coexistence comparison criterion is superseded: PR #243 replaced the same
  `campaign.html` route without introducing a second implementation or feature flag. Equivalence evidence comes
  from preserved incumbent controls, static page contracts, role/launch/read-only state coverage, and
  production-stack desktop/mobile day/night screenshots. No simultaneous old/new UI or user task-completion study
  occurred or is claimed.

## Dependencies and release order

```mermaid
flowchart LR
  subgraph Rollout[V1 rollout and operations]
    G1[V1-G1 host operations] --> G2[V1-G2 physical game day]
    G2 --> GO[Private-pilot expansion decision]
  end
  subgraph Engineering[V2 engineering in parallel]
    T0[V2-T0 implementation shipped]
    T1[V2-T1 shipped]
    T2[V2-T2 shipped]
    P13[ADR 0013 shipped] --> T5[V2-T5 shipped]
    P14[ADR 0014 shipped] --> T8[V2-T8 deployed; physical verification next]
    P15[ADR 0015 shipped] --> T6[V2-T6 active; content/carry shipped]
    P16[ADR 0016 shipped] --> T7[V2-T7 active; Cure Wounds shipped]
  end
  T2 --> T3[V2-T3 active; broader effects remain]
  T2 --> T4[V2-T4 active; current slices shipped]
  T2 --> T5
  T2 --> T7
  T5 --> T6
  T2 --> T6
  T1 --> T9[V2-T9 shipped]
  T2 -. shipped contract .-> T9
  T4 -. shipped slices .-> T9
  T5 --> T9
  T6 -. shipped slices .-> T9
  T7 -. Cure Wounds slice .-> T9
  T0 --> ENABLE[Gate: enable new V2 product scope on Oracle]
  T1 -. accepted .-> ENABLE
  T2 -. accepted .-> ENABLE
  T3 -. accepted .-> ENABLE
  T4 -. accepted .-> ENABLE
  T5 -. accepted .-> ENABLE
  T6 -. accepted .-> ENABLE
  T7 -. accepted .-> ENABLE
  T8 -. accepted .-> ENABLE
  T9 -. accepted .-> ENABLE
  G1 -. live operational proof .-> ENABLE
```

V1-G1/G2 intentionally have no dependency edge into V2 engineering. They gate private-pilot expansion, not
implementation or merge. V2-T0, T1, T2, T5, and T9 are shipped. T4 has shipped player-stash/transfer/carry and
DM-award slices; T6 has shipped content/carry enforcement while its other non-content rules remain Advisory; T7 has
shipped only the narrow Cure Wounds slice. T8's adapters, account linking, and provider enablement reached r10,
but participant-level physical acceptance was not fully recorded. T0 plus V1-G1's live operational proof gate
promotion of any newly merged V2 product scope on Oracle.

## Deferred horizons A-F

These horizons are preserved from the approved post-V1 planning record. They are **deferred**, not silently
cancelled, and require discovery, threat modeling, data-model review, an ADR, and explicit approval before
implementation. Approved V2 trains take precedence where they overlap.

### Horizon A — private-campaign usability (**deferred**)

- campaign templates and guided onboarding;
- configurable retention/export packages;
- richer notifications without exposing private event content;
- support tooling that remains audited and avoids silent impersonation.

### Horizon B — encounter/NPC interactions (**deferred**)

Create a first-class encounter/NPC aggregate before targeting monsters. It must define identity, DM ownership,
hidden information, HP/condition/resource updates, undo, audit, and encounter-scoped visibility. Directly
mutating initiative-tracker blobs is rejected.

### Horizon C — offline player mutations (**deferred**)

Research an operation queue that distinguishes safe commutative edits from resource-spending commands. Queued
writes require authorization expiry, lease/fence handling, per-operation bases, explicit conflict UI, and
downloadable recovery. Blind stale snapshot replay remains forbidden.

### Horizon D — collaborative editing (**deferred**)

Evaluate bounded field ownership, semantic commands, CRDT/OT, and feature locks on a small document first.
One-editor leases remain default until collaboration is demonstrably more correct and recoverable.

### Horizon E — transport consolidation (**deferred**)

Replace remaining PeerJS initiative/player-viewer paths only after Hub transport has feature, latency, offline,
privacy, and compatibility parity. Preserve a staged coexistence window.

### Horizon F — semi-public/public service (**deferred**)

Requires registration/recovery, moderation/reporting/takedown, quotas and cost controls, privacy/terms/data
processing review, deletion SLA, support operations, tenant-scale load tests, vulnerability response, and a
fresh security assessment. Private invite-gated admission remains until every gate has an owner and evidence.

## Explicitly deferred

The approved V2 program does not include:

- structured monster/NPC actions before Horizon B's aggregate exists;
- offline cloud mutations or blind stale snapshot replay;
- simultaneous character/Board co-editing or removal of lease fencing;
- replacement of remaining PeerJS paths before transport-parity evidence;
- open registration, public campaigns, moderation, billing, public-service legal/privacy publication, or
  multi-tenant support operations;
- multi-replica BFF/high availability before shared realtime fanout and a new topology decision;
- automatic expiry of pending private-V1 actions/transfers without a separately approved lifecycle policy;
- campaign brew raw HTML or persistent blocklists;
- silent conversion, deletion, or rewriting of grandfathered characters/items when policy changes.

Moving a deferred item into an active train requires a roadmap update that records its decision, dependencies,
capability gate, acceptance criteria, migration/recovery plan, and owner.
