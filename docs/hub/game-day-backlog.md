# Campaign Hub game-day backlog and delivery plan

> **Status:** Prioritized follow-up; private-pilot expansion is **NO-GO**
> **Last reviewed:** 2026-12-07
> **Owner:** Campaign Hub maintainers

This is the sanitized repository tracking record for the 2026-09-28 r10 physical game day and its
relationship to the next gameplay waves. The facilitator's private report is the evidence of record for
observations and the decision; it is not committed here because it includes campaign-specific information.
Keep finding IDs stable when revising this backlog. Do not copy campaign URLs, character data, account
identifiers, provider subjects, tokens, or private evidence into Git.

## Current boundary

- **Deployed:** annotated `hub-staging-2026-12-04-r19`, tag object
  `5235295629b93f10af31e5570f7ba009c2d1b97e` at `fcad68d86ba027e0b7e411080809d4ba4daa7dfe`, deployed 2026-12-04 by
  r18's engine with DM typed actions off (evidence `20261204T134532Z-hub-staging-2026-12-04-r19-470361`) and
  switched to DM typed actions on 2026-12-05 by a same-tag r19 redeploy (evidence
  `20261205T172932Z-hub-staging-2026-12-04-r19-987473`; see the
  [r19 release order](runbooks/deploy-promote.md#r19-release-order-dm-typed-actions)); protocol 7, migrations
  through `0016`, no fallback active, with fallback C (`hub-fallback-2026-11-30`) as the bound qualified fallback.
  r19 adds no migration. The previous release is annotated `hub-staging-2026-11-30-r18`, tag object
  `874003fc5fd898f701eb9745c807fb3ca18d3151` at `eaa97da2a52a56b4a2fdc1272557780263220ee0`, deployed 2026-12-04
  through the two-hop [release-engine transition](runbooks/deploy-promote.md#r18-release-engine-transition)
  (evidence `20261204T111149Z-hub-staging-2026-11-30-r18-411965`) and the application-only rollback target. The
  r16 and r17 work ships inside r18.
  `hub-staging-2026-11-29-r15.2` (`d60b1a9a03d71c47306c06934e8e9d501ea92006`) is the previous protocol-6 release
  and must never be restarted against schema `0015` or later. Release line since r13 (`f5ea711ab`, the
  2026-11-26 play-test release, promoted 2026-11-27 06:19Z): r14 (tagged, never deployed: HIGH libzstd1 CVE) →
  r14b → r15 → r15.1 (tagged, never deployed) → r15.2 → r18 → r19. Multi-target operations are enrolled only for
  campaign `0c149cf8…`, since 2026-11-04. The r18 release changed no capability; party-stash self-service
  withdrawals were enabled 2026-12-04 and DM typed actions (`character.dm_typed_actions.v1`) on 2026-12-05. No physical game day has been recorded since
  r13; private-launch acceptance remains **NO-GO**.
- **GD-FIND-016 (fix deployed, physical retest open):** an r13 play-test report said Mass Healing Word can be
  chosen and cast but no HP is regained, and Lay on Hands may still be broken. The fix lane (`31a9cf0b4`)
  shipped in r14b and is carried by r15.2, r18 and the deployed r19: the source may finalize a multi-target operation as soon as one
  leg is approved, the Sheet makes the Apply step prominent, and the favourites Lay on Hands **Use** goes
  through Hub healing (see the [findings table](#prioritized-findings)). Physical retest remains open, and
  neither this finding nor the healing fixes below are physically closed.
- **Recovery obligation:** the latest isolated restore drill is `20261204T101555Z-5cc4d2`, credited
  2026-12-04 10:25Z (RTO 325 s, RPO 28,391 s), with the DRILL-REPIN r18 forward-copy leg passed.
  `deploy/hub/monitor-host.sh`, which `release.sh` also runs, fails once restore-drill age exceeds 35 days, so the
  next drill is due by 2027-01-08, or earlier after a material recovery-path change such as a new migration. The
  registry's default target is still r18 (fallback C rollback leg, pinned in the repository; the host pin checkout
  update and recovery-driver rebuild are pending); r19 is deployed but has no registry entry, and an r19
  post-deploy repin has not been decided or done. The same day's first attempt failed on intermittent Playwright
  latency races, tracked in the [findings table](#prioritized-findings) (not fixed in r19).
- **Previous deployments (historical):** genuine-provenance `hub-staging-2026-10-12-r11f`, annotated tag object
  `33a9a3722c16aa5230b2f3b332304014b3b58cce` at
  `4578c8671a7b05066fb9a19411cb8a31cdd753ef`, protocol 5, migrations `0001`-`0009`, passed exact-head CI,
  the authorized dry run, human-confirmed promotion, independent runtime/static checks, healthy monitoring,
  and matching release-time off-machine encrypted backup. Another physical game day was waived for r11f
  engineering continuation, not reported as private-launch acceptance.
- **Physical result:** final **NO-GO** at 2026-09-28T20:02:31Z. GD-FIND-014 is a confirmed P1
  refresh-persistent local/campaign Character Sheet divergence. GD-FIND-012 records that the
  campaign's player-targeting rollout was disabled. Several scenarios lack participant/device evidence.
- **2026-11-26 play-test fixes (released and deployed as r13):** the healing, character-onboarding
  and Sheet refresh-churn lanes, plus two cross-lane follow-ups, are merged together on integration branch
  `truemichato-hub-playtest-fixes-integration`, a release candidate on top of `hub-staging-2026-10-30-r12`
  at `3867e67049ca204898788a09c833bba96011ef2b`. It covers Healing Word/Mass Healing Word explaining an
  unprepared-spell rejection, Lay on Hands legacy-pool adoption and XPHB/TGTT Paladin hosts, GD-FIND-015,
  GD-FIND-004 (B2), GD-FIND-011 (A1) and Sheet resync churn, with no protocol or migration change (protocol 6,
  schema `0014`). It was released as `hub-staging-2026-11-27-r13` and deployed on 2026-11-27; physical
  retest remains required, and no finding is physically closed.
- **Deployed in r18 (2026-12-04):** the GD-FIND-010 disease-marker subset and GD-FIND-002 provider-label
  consent (ADR 0022, migration `0015`) were first merged onto the r13 line on a local branch (2026-11-27), then
  onto the r18 integration line over the r15.2 base, and ship in `hub-staging-2026-11-30-r18`. ADR 0023
  named-modifier operations and migration `0016` ship there too. The r18 release applied `0015` and `0016`
  (protocol 7); `0015` is `previousAppCompatible: false`. Physical acceptance remains open and private launch
  remains **NO-GO**.
- **R11b physical retest:** browser service worker matched r11b; initial owner and DM campaign views agreed
  on the same character ID and revision, and the Local copy was clearly separate. Campaign -> Local ->
  **Return to campaign character** reached the same canonical ID but advanced its revision with no user edit.
  Owner/DM visible fields still agreed after return; no data loss was observed. This is a new **P1
  read-only route-write/convergence stop**, not evidence that the original data was overwritten.
  BFCache/new-tab/two-device and targeting retests were stopped pending command/audit correlation and a
  stable-revision fix.
- **R11c physical retest:** current browser worker and owner/DM canonical views matched. The first
  Campaign -> Open Local action was blocked by a false `OPERATION_HISTORY_UNAVAILABLE` save guard; it
  never left Campaign mode. Bounded read-only Oracle metadata confirmed no lease, PATCH, domain event,
  or revision change. The server retains the applied effect at its operation watermark, so this is a
  browser reconciliation failure rather than missing server history. No Return/BFCache/two-device
  check ran; the **P1 HARD NO-GO remains**.
- **R11d physical retest:** verified current browser workers and owner/DM canonical views agreed at the
  starting revision. The first Campaign -> Open Local action showed Local authority and a valid Return
  control, but the DM then observed canonical revision **23 -> 24** before Return or any user edit.
  Bounded Oracle metadata found exactly one lease, one `character.patch`, and one projection
  invalidation, with no semantic operation. The patch was a top-level array replacement classified
  as derived-modifier repair; no private values or character body were examined. **HARD NO-GO**:
  Return, BFCache, two-device and targeting retests did not run.
- **R11e physical retest (partial):** fresh owner/DM tabs checked the controlling worker and public
  Character Sheet assets against r11e. Independent, time-bounded server metadata showed that both
  Campaign -> Local and Return to the same canonical character caused **zero lease updates, PATCH
  receipts/events, projection invalidations, or semantic operations**, with stable revision, lease epoch,
  and campaign sequence. Back -> Local -> Forward -> Campaign also made no write, but the browser
  reloaded: BFCache restoration was **not** observed. Opening the character in another owner tab left
  durable revision/events unchanged, proving no canonical write; its observer ran more than 51 hours
  after the approved 20-minute window, so transient lease acquisition is **unproven**. The decision
  owner accepted this specific evidence gap to continue testing; it is **not** a measured no-lease PASS.
  The decision owner reports that the original two-device test succeeded and elected not to repeat it;
  the r10 worksheet did not record the exact offline/concurrent-edit scenario, so this does not close
  historical finding #20. BFCache and the remaining physical game-day gates remain open.
- **R11e Campaign A targeting canary:** separate real GitHub-signed-in caster, target-owner, and DM
  profiles reported XPHB pending/reject/cancel/accept, PHB pending/accept, and self-target pending/accept
  as expected: no cost or heal before consent, none on reject/cancel, and exactly one slot plus one heal
  on acceptance. Self-target advanced one revision, DM truth agreed, and the picker omitted private,
  out-of-campaign, and DM-only characters. These are participant-reported UI observations, not
  independently quantified character/operation database evidence. Natural expiry was **not physically
  tested** (automated coverage only). A bounded post-canary host-health check passed; recheck the newest
  off-machine backup before any later live scenario.
- **Next source correction, deployed and partially physically proven:** r11d's earlier coverage fix addressed two client gaps:
  loading a character cleared the newly fetched live coverage while detaching the previous subscription,
  and canonical projection reads dropped their envelope's operation watermark. The narrow correction
  preserves the freshly fetched coverage, clears only the previous character on switch, and retains
  the authorized watermark without writing it into character data. A separate full-stack transfer
  retry interleaving exposed a successful proposal response discarded after an authorization-generation
  change, leaving a false "outcome not confirmed" state; control restoration could also apply a
  pending-draft snapshot after that draft settled. The client now defers definite confirmation until
  the current projection is authorized and reads proposal state when restoring controls, while
  preserving unconfirmed auto-resolution. Red-first route/transfer tests and the full local Hub and
  Character Sheet Jest suites pass; the complete disposable stack passed 59/59 PostgreSQL checks
  and 47/47 browser journeys on the candidate. Exact-head CI run `36841354346` passed
  migration/roles and affected regressions but stopped before real-stack E2E when a newly
  disclosed high-severity Fastify advisory failed the production dependency audit. The
  follow-up pins the fixed `fastify@5.12.5`; local production audit reports zero vulnerabilities.
  The entitlement browser probe now honors a server-supplied bounded `Retry-After` when other
  serial journeys exhaust the shared IP's campaign-creation quota, without relaxing the 201/403
  authorization assertions or the server limit. The full dependency-updated local stack passes
  59/59 PostgreSQL checks and 47/47 browser journeys. Exact-source CI run `36843468676`
  passed all four jobs at `a247865bf47c8d324a1d808d99e968af54ae9c88`, including
  59/59 PostgreSQL checks and 47/47 real-stack browser journeys. Independent review and
  another separately authorized release remain pending; passing CI did not reverse the
  physical P1 HARD NO-GO. A bounded read-only comparison in the affected DM view found three
  mechanically identical class-feature modifiers whose IDs all drifted after the late
  class-effect reapply. Synthetic red-first tests now preserve exact IDs across late class
  and Divine Favor reapplication, but mint new IDs for changed effects. A separate synthetic
  browser regression exposed `undefined` fields in derived arrays being diffed even though
  JSON transport omits them; Hub snapshots now compare the actual wire shape. Focused
  repository/Character Sheet tests and the real-stack subclass route pass with **zero lease,
  zero PATCH, and a stable revision**. Exact-head CI `36884099946` passed all four jobs at
  `cf9b09f1a8df99e47167528aa37aa2cdfe766e9f`; r11e deployed that commit with no migrations.
  Additional three-profile, PostgreSQL metadata and privacy assertions were verified locally after
  deployment but are not part of the immutable r11e tag. The bounded first-leg and Return observations above
  supply physical evidence; later scenarios retain separate gates.
- **R11b-to-r11c history:** read-only audit confirmed one ordinary character PATCH at
  the route transition (revision 22 -> 23). Synthetic red-first tests found that Fighter's synthetic
  Second Wind pool was re-minting a generic `resources[]` row, while source-managed modifier IDs also
  drifted on load. The r11c source fix prevents the duplicate and reuses exactly matching derived
  IDs; transfer refresh also retains in-flight currency input and explains an uncertain retry.
  Exact-head CI run `36707653142` passed all four jobs, including 47/47 real-stack browser journeys.
  These gates did not include the now-observed older-effect/ordinary-patch load interleaving.
- **P1 remediation deployed, not physically proven:** [PR #331](https://github.com/TrueMichato/ThelemarTools/pull/331)
  fixes local/campaign route and repository-authority restoration. Its reviewed head
  `7f6c5d37dd7e7bee47b6ca39040eaf607f484179` passed all four CI jobs, including real-stack E2E;
  it merged into `multiplayer-hub` as `df9e0b0a6aba82c19ee4e146209725f6c8ee18e2`.
  Exact-merge review found a retained Party Inventory BFCache generation fence; the normal descendant
  `dd1522955c86a6cbbccf651da5d8e2fcc855f63a` restores attachment and refresh after an authorized
  Back navigation, with red-first unit and real-stack regressions.
  Its r11b release includes the BFCache fix. Local same-ID and real-stack tests did not reproduce a
  canonical Hub overwrite; they cannot establish what happened to the original live character or
  replace the pending physical comparison.
- **Related sharing UX in code, not on Oracle:**
  [PR #289](https://github.com/TrueMichato/ThelemarTools/pull/289) adds an accessible outer sharing
  disclosure. Its exact head `2048973d37198da04681ec86d5a7fb82af49ca1b` passed all four CI jobs,
  including the full projection-privacy journey, but remains an unmerged draft. It does **not**
  implement the nested/advanced disclosure requested in GD-FIND-005.
- **Wave A engineering is published:** A0-A6 implementation, independent review, integration and publication
  completed at `4d9a722075e74a5f48ac1500f4f1cb756ad4bf21`. All four jobs passed in
  [CI run 38420205764](https://github.com/TrueMichato/ThelemarTools/actions/runs/38420205764), with 57 first-attempt
  browser passes and one Cure Wounds retry pass. Migration 0014 closed the original 100,000-row cleanup failure
  without larger budgets. A controlled local follow-up reproduces the picker failure during held context
  installation and waits for the existing installed-authority/recovery barrier before casting; no safety
  fence is relaxed. Combined follow-up review/publication remains separate from that historical CI result.
  [#285](https://github.com/TrueMichato/ThelemarTools/pull/285) (ADR 0020) ->
  [#286](https://github.com/TrueMichato/ThelemarTools/pull/286) (DM effects) ->
  [#287](https://github.com/TrueMichato/ThelemarTools/pull/287) (source costs, migration 0010) ->
  [#288](https://github.com/TrueMichato/ThelemarTools/pull/288) (multi-target server, migration 0011)
  describe the original stack. #285 is merged; #286-#288 remain open drafts awaiting disposition even though
  reviewed descendants are integrated/published on `multiplayer-hub`. New gameplay remains undeployed and
  default-off. A7 live migrations, deployment, enrollment and smoke still require separate approvals.
- **Release safety status:** the first r11 attempt was interrupted after traffic changed; its evidence
  records exit 130 in deploy, successful compatible rollback to r10, and no schema migration. Its
  placeholder-provenance tag remains immutable and unused. The separately approved, genuinely tagged
  r11b, r11c, r11d and r11e releases passed their exact-head CI, dry run, human-confirmed promotion, and independent
  post-release checks without rollback. DB/BFF/static/edge are healthy, one BFF serves, the ledger is unchanged,
  outbox/dispatcher are clear, and the deployed static/service-worker hashes match the public assets.
  The r11e release-time encrypted prerelease archive matched off-machine by filename, size, and SHA-256
  at post-release verification; newer scheduled backups require a fresh comparison.
  The later same-tag targeting canary redeploy passed exact runtime/rollout and off-machine backup checks.
  **Campaign A alone is enabled; the tested physical targeting paths passed, but private-launch GO
  and the untested paths remain open.**
- **Targeting canary decision:** the decision owner chose a single-campaign safety canary for the
  existing PHB/XPHB Cure Wounds slice, followed by a supported campaign-level targeting policy rather
  than a permanent operator-managed allowlist. The separately authorized same-tag dry run and
  human-confirmed redeploy passed; the live BFF advertises the enabled contract for only the intended
  Campaign A, while the other active campaign remains disabled. The live pre-cutover campaign-readiness
  check passed for exactly one campaign; the dry run alone did not execute it. PHB/XPHB and self-target
  proposals have now been exercised physically, but natural expiry has not. Disabling after this
  configuration-only redeploy requires separately approved
  config reversal and redeploy; application image rollback alone would not remove the allowlist.
- **DEC-TARGET-POLICY — campaign-level targeting policy:** **implemented locally, unreleased** on branch
  `truemichato-hub-targeting-policy`; **not merged, not deployed, not enabled**.
  - A DM/co-DM On (default) / Off switch for peer targeting, with two authoring surfaces:
    - the always-on Hub campaign rules form, as the schema-1 `peerTargeting` key stored only when Off;
    - the env-gated rules-policy manager, as `peer-targeting.enabled` at catalog 2, stored only when Off. Catalog 2
      is the unified catalog also defining ADR 0021's optional stash self-service rule.
  - The switch is ANDed with the operator allowlists and can never enroll a campaign. Absent means On, which
    preserves current eligibility.
  - Off rejects new proposals with `CAPABILITY_UNAVAILABLE`. Pending acceptances and finalizations fail terminally
    with no source-cost spend.
  - Protocol stays 6 and migration stays 0014.
  - Open before release:
    - review/merge;
    - Hub E2E on the docker stack: **added locally** as `test/e2e/hub/peer-targeting-policy.spec.ts`. It covers
      default On, Off withdrawal and refusal, pending-request invalidation without spend, and restoration through
      both the manager and legacy surfaces ([testing](testing.md)). It is not yet CI or release evidence;
    - accepting that the switch is unreadable after a rollback to `hub-fallback-2026-10-30` (see the
      [runbook mitigation](runbooks/peer-source-cost-rollout.md#dm-campaign-targeting-switch));
    - a physical DM/player check.

Implemented, merged, tagged, deployed, enabled for a specific campaign, and physically proven are distinct
states. A green PR is not a new game-day release. The repository's GitHub Issues feature is disabled; use
this indexed document for actionable tracking until maintainers choose another tracker.

## R11f correction release preparation — 2026-10-12

The decision owner requested committing, releasing and deploying the game-day corrections as **r11f**,
then continuing the remaining plan without another physical game-day retest. Record that as an explicit
physical-retest waiver, not a measured PASS or private-launch GO. Automated exact-commit CI and fresh
operational release/backup/health checks still apply.

The published correction commit `661b138ea91c3ad4e99b73439a6bac7eaca554b8` includes
GD-FIND-003/006/007/009/013, the previously pushed supply-chain fixes, and the subsequently corrected
account-action startup race. Exact-source CI run `38217301747` passed all four jobs.
GD-FIND-014's core route correction
and GD-FIND-012's narrow Campaign A targeting canary remain in r11e; their unmeasured physical residuals
are retained under the waiver. Local candidate evidence passed 1,642 Hub tests, 17,392 Character Sheet
tests, 77 PostgreSQL checks, and 52 browser journeys. These totals describe the verified local overlay,
not a deployed r11f.

Decision B2 (merged into the play-test integration candidate and deployed in r13) answers the play-test report that
players want to create characters directly from the campaign. The campaign page's primary entry is now **Create character in this campaign** for
players, co-DMs and DMs of an active campaign; spectators and archived campaigns do not see it, and the server
still enforces role, rules version and content on `POST /api/characters`. It opens the Sheet builder under
campaign authority (`hubAction=create`), which stays closed while the campaign context is not installed. Finishing
the build saves once to the campaign through the existing repository create intent and lands on the cloud
character. A one-time, un-synced local backup labelled "Backup of <name> (<campaign>)" is written before the POST
without campaign overlays or carry authority, so a rejected create (shown with the GD-FIND-015 actionable
message) still leaves the player their character. Explicit-local Create/Open/Import and Add cloud copy move behind
**Bring an existing character**; Add cloud copy now pre-flights the local character against the campaign content
policy and names the blocking content before sending, while the server remains authoritative.

The follow-up r11f source also corrects GD-FIND-004/005 without changing authority: the Campaign
manifest offers explicit-local Create, Open and Import routes, and the shared Sheet sharing UI has
basic, advanced, per-field and saved-preview disclosures. Unsaved values, open states and keyboard focus
survive rerender; toggling or editing a draft does not save policy or change the peer projection.
The complete disposable stack passed 77 PostgreSQL checks and 54 browser journeys. A subsequent
visual inspection caught Bootstrap's global `summary { display: block }` suppressing native disclosure
markers; a red-first browser assertion now requires native closed/open markers, restored by scoped CSS.
The complete follow-up was published as `4578c8671a7b05066fb9a19411cb8a31cdd753ef`.
Its exact-source CI `38223244640` passed all four jobs and 54 browser journeys with no flaky,
unexpected or skipped cases, separately from the earlier commit's evidence.

GD-FIND-002/008/010/011's privacy/custody/DM-authority/content-publication decisions remain in the
continuation plan; do not report every backlog row as solved. Draft #289's outer disclosure and held
Wave A remain excluded, with no protocol change, no migration after 0009, and no additional campaign
enrollment. The P3 follow-up supersedes the initial conservative scope exclusion after the decision
owner requested continued autonomous completion; it does not lift gameplay holds or invent authority.

R11f is now tagged and deployed. Its annotated tag object is
`33a9a3722c16aa5230b2f3b332304014b3b58cce`, peeled source
`4578c8671a7b05066fb9a19411cb8a31cdd753ef`. The separately approved shared-host dry run restored
r11e source and all five old mutable image tags. The first promotion stopped on a mismatched human
confirmation before traffic/schema mutation; independent checks verified healthy restored r11e.
The separately approved, human-confirmed retry completed at 2026-10-12T10:53:06Z with no migration.
Independent post-release checks verified exact source/pinned images, one BFF, actual least-privilege
runtime role, protocol/capability, operational bounds, all 14 changed served browser assets and generated
worker consistency. The new encrypted prerelease archive matches the trusted off-machine copy.
Detailed redacted evidence remains private; served hashes do not prove preexisting browser cache state.
Correction delivery is complete. Continue held Wave A engineering without inferring a hold lift,
private-launch GO or another campaign's enrollment.

## M14/E first-delivery source and local qualification — 2026-10-17

> **Historical record.** M was later tagged `hub-staging-2026-10-30-r12` at
> `3867e67049ca204898788a09c833bba96011ef2b` and is carried by r13, r15.2, r18 and the deployed r19. The statements below are dated
> 2026-10-17 and no longer describe the deployment.

The decision owner selected the protocol-6/schema-0014 A7 application plus E release-engine path as the
first delivery. The local lineage is D `4578c8671a7b05066fb9a19411cb8a31cdd753ef` -> E base
`4172b926e66764542e9017b96c7a292e0f94b59e` -> E test follow-up
`055a285ea9cc576dab8ff4b0aac4a3a5d3736d41` -> E test-only correction
`aef1090ea871eb46cdf550db3944ca5305c07fce` (parent `055a285`, one Auto test);
A7 component `035e838ad28455d5d70b8ee06989edc65709913b` -> M merge
`b9fea164a75952c6b4d196a142f312c9b2f519ca` (ordered parents A7 then E base) -> test-only repair
`a35af555a1d1cd25e2ba9d2d98b11677ca5917c3` -> records commit
`b835e9c8cbc4a5c5439bb44a35afdfa105561467` -> integrated M
`fbc91bbe33d00b9af48644cac9eb3e5e2bd663d4` -> docs commit
`6d8c71070f4fb16a9955d3013a7fa8471029920c` -> selected B/M source
`2c03c17a26fcecf5f1f53abbefef471741b938b0` (ordered parents `6d8c710`, `aef1090`).
M remains protocol 6, required migration 0014, migrations 0001-0014. A separate docs-only M descendant
is approved; it will not change B's selected source SHA.

The original E 12-path standalone 71-test result remains a narrow historical sample. The later 14-path
D-to-E gates ran on E base plus four exact follow-up working changes later committed unchanged as
`055a285`: full Hub 1,683 passed/71 skipped; affected 17 selectors/471 passed; focused target set/28
passed; normal hook 3 suites/92 passed. They were not rerun after `055a285` or the later one-test E
correction `aef1090`. Source-preservation checks fenced the earlier batch before and after execution,
not after each command. Per-command times are recoverable only at whole-second UTC precision.

The first exact-source E publication CI run `39053045735`, at published E `055a285`, failed its source
secret scan on the synthetic `HUB_COOKIE_SECRET` canary alias in the release-automation test. Affected
regressions and migration/roles passed; the dependent stack job was skipped, and missing-files artifact
upload was secondary. A separate later local M scan found the environment-derived missing-database URL
and two password-free fake-`psql` URL fixtures in M-only tests; those were not findings from that E CI
run. Neither sample exposed a live credential or required rotation, and the fake `psql` never connected.
Preserve the two failed samples separately. Corrected E `aef1090` passed
local ESLint, full-source secret scan (3,435 text and 101 binary inputs), four suites/83 tests, and its
normal one-suite/64-test hook. The earlier E `055a285` and M `6d8c710` sources were published;
corrected E `aef1090` and M `2c03c17a` remain local, with no qualified release image or deployment.
Corrected publication and serial new CI are approved but have not run.

The integrated M merge `fbc91b` passed its five-suite gate/106 tests and normal merge hook/one suite/
64 tests. Selected M/B source `2c03c17a` adds only the Auto, recovery-compatibility PostgreSQL, and
recovery-evidence tests to its first parent. Its local three-file ESLint and full-source secret scan
passed; the eight-suite gate passed 116 tests with one skipped (the PostgreSQL test), and its pure
non-database URL regression ran. Its normal commit hook passed three related suites/69 tests with one
skipped. This is not real-PostgreSQL proof or a fresh full-Hub run on `2c03c17a`; earlier M full-Hub
evidence (125 suites/2,049 passed; 8 optional PostgreSQL suites/287 skipped) and affected-17 result/481
passed belong to earlier candidates. The earlier three-failure sample remains separate, as does b9's
empty merge hook, which ran no substantive checks. PostgreSQL skips do not establish SQL/ACK proof.

The decision owner superseded B source selection `a35af555a1d1cd25e2ba9d2d98b11677ca5917c3` and
selected `2c03c17a26fcecf5f1f53abbefef471741b938b0` as B. It represents intended M gameplay, not a
gameplay-regression hedge; B remains unqualified with no tag, image, drill, or fallback evidence.
Static labels, exact-B authorization, Linux entry path, full recovery matrix, SQL/ACK, scheduled-job
compatibility, and next-release path remain open. This docs refresh will be a distinct M descendant
of B. Separate Q source-only work covers seven paths and remains under review; Q has no accepted
executable qualification or evidence export, and no full configuration mapping is accepted.
An isolated-fixture profile cannot qualify a different intended deployment's exact five-field
configuration merely through an identifier mapping. No Q, E or B production
change is implied.

This source/test record does not refresh the live environment. The last recorded live observation remains
r11f/protocol 5/schema 9, dated 2026-10-15; no fresh host inspection was made and newer host evidence may
exist. As of 2026-10-17, the recorded off-machine backup/RPO and restore evidence have exceeded their
24-hour and 35-day freshness thresholds. M image, exact-source remote CI, real PostgreSQL/roles/SQL-ACK,
migration-0014 transactional index window, complete B-aware recovery/static-image-label driver,
fresh backup/restore, provider, operator, immutable-tag, publication and enablement gates remain **OPEN**.
Separate promotion preconditions from post-deployment campaign enablement and hands-on provider/device
acceptance; do not make those later checks a circular prerequisite to deployment. Private-pilot expansion
remains **NO-GO**, all GD-FIND records/dependencies remain in force, and the first-delivery decision does
not cancel later Brew, privacy-15, named-modifier-16, B3/B4, Wave D, physical-game-day or decision-owner
work.

## Prioritized findings

**P1** blocks further writes to the affected live character until an owner and DM compare the refreshed
Campaign Hub character/revision with the DM-authoritative view and the local copy, read-only. **P2** defaults
to NO-GO at the next private-launch gate unless the decision owner explicitly accepts a bounded workaround
and owner. **P3** may follow after launch-blocking regressions. Design feedback needs an authority/privacy
decision before implementation. "Open" means neither a code PR nor a passing CI run has closed the physical
finding.

| Priority | Finding | Observation and current disposition | Next acceptance evidence / lane |
|---|---|---|---|
| P1 | **GD-FIND-014** | R11e's physical Campaign -> Local -> Return and Back/Forward reload each passed bounded no-lease/no-PATCH/stable-revision checks. A fresh owner tab made no canonical write, but the >51-hour observer delay leaves no-lease unproven; the decision owner accepted this gap for continued testing, not as a measured PASS. Actual BFCache restoration was not observed. | Preserve the core route PASS without claiming full closure. BFCache, the missing fresh-tab lease evidence, and the exact historical offline two-device sequence remain unproven; any new divergence restores a hard stop. |
| P2 | **GD-FIND-012** | The absent selector was a disabled rollout, not a missing spell template. Exact Campaign A-only enrollment and real-profile physical XPHB reject/cancel/accept, PHB accept, self-target accept, and picker privacy now pass by participant report; no early cost or duplicate effect observed. | Record the narrow capability as exercised, not broad targeting. Natural expiry remains automated-only and PHB reject/cancel were not repeated physically; decide whether that residual evidence is acceptable before any private-launch GO. Other campaigns remain disabled. |
| P2, deployed r11f | **GD-FIND-003** | A disposable multi-user browser test reproduced the shared-profile disclosure closing when an ordinary realtime roll triggered an authorized roster refetch: `renderPartyRoster` replaced the open `<details>` node and lost its state/focus. The correction keeps the same authorized character's disclosure open and summary focused on ordinary refresh; hiding identity closes it. Local full Hub Jest (1,629) and disposable PostgreSQL/browser stack (62/49) passed after the integrated P2 changes. | Exact-source CI/release complete; physical recheck waived, not measured PASS. **Overview UX**. |
| P2, deployed r11f | **GD-FIND-006** | Inventory **Share** began a second step in a lower sheet panel without moving focus, scrolling to, or announcing it. The correction labels Share as a multi-step action, moves focus and viewport to Quantity, and announces that no item has moved. Cancel returns focus to Share; red-first browser evidence, affected Sheet Jest (202), full Hub Jest (1,629), and disposable PostgreSQL/browser stack (62/49) passed. | Exact-source CI/release complete; physical recheck waived, not measured PASS. No asset loss was reported. **B0/B2**. |
| P2, deployed r11f | **GD-FIND-007** | Recipients previously had to visit Campaign Hub to discover and resolve a player transfer. The Sheet correction adds an owner-scoped notice near the sheet header with item/source summary and inline Accept/Reject through the existing server-authorized transfer API. Pending state arrives live and survives reload; identity concealment removes old details before refetch, lost responses use one bounded authoritative retry/read before claiming a terminal outcome, and access loss fences late actions. Red-first browser evidence, affected Sheet Jest (202), full Hub Jest (1,629), and disposable PostgreSQL/browser stack (62/49) passed after integration. | Exact-source CI/release complete; physical recipient recheck waived, not measured PASS. **B1/B2**. |
| P2, deployed r11f | **GD-FIND-009** | After one of two requests for the same stash item was approved, the losing request stayed visibly pending for manual rejection. The correction atomically cancels only definitively insufficient proposed losers on an approved/direct stash debit or stash-backed award, preserving affordable requests and adding `source_insufficient` reason/event/audit. The losing player's open Sheet announces the outcome and the DM inbox clears without manual rejection. Red-first Memory/PostgreSQL and multi-user browser tests pass, including concurrent approvals; integrated full Hub Jest (1,629), affected Sheet Jest (202), and disposable PostgreSQL/browser stack (62/49) pass. | Exact-source CI/release complete; physical contention/reconnect recheck waived, not measured PASS. Preserve conservation, event audience and no duplicate asset. **B4**: conservation, audience parity, no duplicate asset, PostgreSQL contention and a two-user no-reload journey are now locally proven ([evidence](testing.md#b4-inventory-acceptance-local-evidence)); the physical recheck is still waived, not measured. |
| P2, deployed r11f | **GD-FIND-013** | Confirmed continuation contract: latest 200 own authorized rolls for the current character owner, live across devices and after reload. The implementation reads existing domain events with a protocol-5 capability, bounded detail, exact-command lost-response recovery, and explicit device-only offline states; it does not acquire an editor lease or PATCH the character. | Bundled with GD-FIND-003/006/007/009; exact-source CI/release complete and capability advertised. Physical owner-device/audience/reconnect recheck waived. No migration/index; finite sparse-load evidence is not unbounded-growth proof. **Roll-history UX**. |
| P3, deployed r11f; addressed by B2, deployed in r13; physical retest open | **GD-FIND-004** | The manifest now offers Create local character, Open local sheet and Import character JSON separately from Add cloud copy. All three routes force explicit local authority and delegate to existing Sheet flows; the multi-user journey observes zero character writes and an unchanged DM snapshot. | Exact-source CI/release complete; physical retest waived, not measured PASS. **Character entry UX**. Play-test follow-up: "players want to create characters directly from the campaign". Decision B2 adds a primary **Create character in this campaign** action (campaign-authority builder under the installed content policy, saved once to the campaign, plus a labelled one-time local backup written before the POST) and moves the explicit-local routes and Add cloud copy, now with a client pre-flight that names blocking content in GD-FIND-015 wording, behind **Bring an existing character**. The explicit-local routes keep forcing local authority; the backup is an explicit labelled local copy the Sheet announces. Needs exact-source CI, release and physical retest. |
| P3, deployed r11f | **GD-FIND-005** | Shared sharing controls now separate Basic sharing, closed-by-default Advanced field overrides, individual field disclosures and Saved player preview. Keyboard close/reopen and parent rerender retain draft values, open state and focus on both campaign and ordinary entry; saved policy and the full peer projection remain unchanged until Save. PR #289 remains a separate outer-disclosure draft. | Exact-source CI/release complete; phone/desktop day/night artifacts and native-marker regression cover presentation. Physical retest waived, not measured PASS. **Sharing UX**. |
| Shipped in `hub-staging-2026-11-30-r18`, deployed 2026-12-04 (migration `0015` applied); per-membership opt-in, default off | **GD-FIND-002** | Separate per-membership opt-in for linked sign-in provider labels, hidden by default and visible only to current DM/co-DM, is independently reviewed and locally merged at `82ed1e76b18fdbf4b8b3fe1ce92b55db4bfaf80e`. Character sharing remains separate. [Automated qualification](testing.md#provider-label-privacy-local-integration--2026-10-15) includes withdrawal, lifetime reset, current-authority replay and stale-response concealment. [ADR 0022](adr/0022-member-provider-disclosure-consent.md) and migration `0015` (`800966d432f828aa62300534d951653975bdaa4d`) implement this boundary with Memory/PostgreSQL, realtime and browser proof; the 2026-11-27 local merge carries it onto the deployed r13 protocol-6/schema-0014 line (origin `15027ab1df73cdfe9907d6a69325c36432cd7209`, a test-only descendant of r13 `f5ea711ab1a6645090e6bb431e785ce95d1475f5`) and raises the required migration to `0015`. | No handles, email, provider identifiers, credentials, peer exposure or cross-campaign carryover. At the time of the 2026-11-27 local merge, migration `0015` was proposed, unapplied, unpublished and undeployed, with `previousAppCompatible: false`: the then-deployed r13 application was not declared compatible with schema 0015, so delivery needed an expand release and maintenance window. That has since happened: r18 applied `0015` and was deployed on 2026-12-04, with the label opt-in per membership and off by default. Real-provider/device DM/player physical acceptance remains open ([private game-day](runbooks/private-game-day.md) core block CORE-10). |
| Decision defined; implemented (capability default off) and shipped in r15, carried by r15.2, r18 and deployed r19 (r15/r15.2 Compose did not pass the switch through; r18 passes it through, default `false`); **operator switch enabled in production on 2026-12-04** by a same-tag r18 redeploy (`party_stash.self_service_withdraw.v1` advertised), each campaign off until its DM opts in | **GD-FIND-008** | The decision owner selected self-service for all shared items and currency, behind a DM/co-DM campaign opt-in. Existing campaigns keep approval required; table history may show player name/quantities while character sharing remains authoritative. | [ADR 0021](adr/0021-opted-in-self-service-stash-withdrawals.md) defines owned-character custody, atomic debit/credit, contention, exact recovery, compatibility and minimal activity. The original condition was to implement and prove both stores/protocol/UI before enablement (the B1-B4 authority work, not a live change at the time). That work shipped in r15, and the operator switch was enabled in production on 2026-12-04, with each campaign off until its DM opts in. Physical acceptance is pending ([private game-day](runbooks/private-game-day.md) core block CORE-09). |
| Partial implementation (disease-marker subset deployed in r18 on 2026-12-04; counter pack deployed in r19 on 2026-12-04 and enabled 2026-12-05, physical DM acceptance outstanding); broader work pending | **GD-FIND-010** | The decision owner requested existing-item editing through the full supported item editor, conditions, damage, exhaustion, resistances/immunities/vulnerabilities, diseases, supported spell effects and custom modifiers. Explicit reversible suppression of innate defenses is included; deleting their underlying features is not. Spell-list editing is excluded. Ability-score damage must reuse the reported `character-sheet-wip` implementation after branch integration. | The disease-marker catalog/UI subset is locally integrated at `8e498cc2909f0e11ea9e8e689fe5f4479215dcce` and [qualified](testing.md#disease-marker-local-qualification--2026-10-15), using existing condition commands without status/prose-derived disease mechanics, and is merged onto the protocol-6/schema-0014 play-test line (origin `15027ab1df73cdfe9907d6a69325c36432cd7209`) by the 2026-11-27 local merge with ADR 0022. **Counter pack: backend frozen in r18; DM UI and operable switch deployed in r19 (2026-12-04) and enabled in production 2026-12-05.** Ten DM-direct v2 counter kinds (temporary HP set, inspiration, exhaustion adjust, feature/item resource spend/restore, pact slots, hit dice with no healing on spend, and death saves) are frozen in migration 0016 and the shared catalog, with owner notices and Sheet rebase. Admission is behind the `character.dm_typed_actions.v1` capability (ADR 0023 "Counter pack (r18)"), default off. r19 (`hub-staging-2026-12-04-r19`) adds a DM **Counters** group to the campaign page, shown only when that capability is advertised, and passes `HUB_DM_TYPED_ACTIONS_ENABLED` from `.env.hub` (default off); production set it `true` by a same-tag r19 redeploy on 2026-12-05 (evidence `20261205T172932Z-hub-staging-2026-12-04-r19-987473`), so `/api/meta` advertises the capability ([operations](operations.md#dm-typed-actions-switch)); the exhaustion cap depends on D4-EXHAUSTION. Finish the other selected commands, current Sheet mechanics, player notices and authority/reconciliation proof. Track the post-merge ability-damage adapter explicitly; do not reimplement it, bypass leases or introduce arbitrary document writes. **Counter slice deployed and enabled but not physically accepted (a physical DM game-day acceptance of the Counters UI is outstanding); broader typed-DM work remains open**. |
| Decision A1 deployed in r13; physical retest open | **GD-FIND-011** | A condition installed only as personal/site homebrew was unavailable in campaign authority, as designed. Play-test follow-up: "managing homebrew through the campaign management is really not clear". | Decision A1: the campaign page's **Campaign content** panel shows what is always available (official books and site-served brew), the active campaign homebrew by source with version history, Activate and Remove, and what the rules allow. DMs/co-DMs get **Add homebrew from my browser**, an explicit reviewed picker (source names and entity counts, site-served sources marked as not needing publication) that publishes the selection through the existing create + activate routes; JSON upload remains. Personal brew is never silently imported and campaign brew never reaches personal brew. New list and remove routes have memory/PostgreSQL parity, mutation coverage and a production-stack journey (ADR 0003/0015 amendments). Needs exact-source CI, release and physical retest. **Content publication**. |
| P1, fix deployed in r13; physical retest open | **GD-FIND-015** | Play-test: characters "sometimes" could not be brought into the campaign although they used no homebrew the campaign lacked; production logged 6 of 8 `POST /api/characters` as 409 (bodies not logged). Local replay of 63 real/synthetic builds against an unrestricted campaign rejected 48. Causes: (1) the site content catalog kept only local `homebrew/index.json` entries and silently dropped the 49 remote URL brews every visitor auto-loads (Blood Hunter, Valda's, Grim Hollow, Humblewood, Arcadia, ...) -> `CONTENT_SOURCE_UNKNOWN`; (2) player-authored custom items/backgrounds (`source: "Custom"`) were treated as unknown sources; (3) `Human\|PHB` was missing because nameless-subrace races contributed no bare name; (4) the campaign page's local upload posted raw carry, which a rules-v2 campaign rejects as `POLICY_VERSION_STALE`. All rejections showed a generic message naming nothing. After the fix 1 of 63 is rejected (a stale export with retired `GHPG` spells, a true positive). Personal brew outside the index and the campaign bundle is still rejected (GD-FIND-011 preserved). | Fixed in the integration candidate: catalog generated from every index entry with a fetch cache and a committed manifest; narrow `_isCustom` item/background exemption; bare species names; prepared upload data; actionable messages naming the blocking content and the fix. Needs exact-source CI, release, and a physical re-run of the failed imports; capture the 409 body (`details.report` codes) if any remain. Rejection messages now link to the **Campaign content** panel (GD-FIND-011 A1), telling players to ask their DM to add the homebrew there and DMs to add it there. **Character entry / content policy**. |
| Reported against r13; fix shipped in r14b and deployed (carried by r15.2, r18 and the current r19); physical retest open; priority unassigned | **GD-FIND-016** | Play-test report against r13: Mass Healing Word lets the caster choose targets and cast, but no HP is regained; Lay on Hands may still be broken. Cause for MHW: finalize was allowed only in `awaiting_source_selection`, which needed every invitation to resolve or the 10-minute collection window to close, so one silent owner meant nothing healed. Fix lane `31a9cf0b4`, shipped in r14b: (1) the source may finalize while `collecting_responses` once at least one leg is approved; that early close expires still-pending legs and marks the parent ready inside the finalize transaction (Memory/PostgreSQL parity, no protocol or migration change; [ADR 0020](adr/0020-consented-multi-target-operations.md) amendment); (2) the caster's Sheet request card becomes a prominent "Choose recipients, then apply" prompt with an "Apply … to N selected" button as soon as `canFinalize` is advertised, the cast toast says nothing heals and no slot is spent until apply, late approvers join the default selection, and blocked apply clicks explain why; (3) the favourites Lay on Hands **Use** routes through Hub healing instead of silently decrementing the pool, and binding-repair detection ignores PostgreSQL jsonb key order, so a Paladin is no longer re-saved on every load. Memory/PostgreSQL tests prove a repaired TGTT Paladin L1 legacy save heals another player's character exactly once, and a real-stack journey does the same from the Combat tab with the spend surviving reload. Multi-target operations are enrolled only for campaign `0c149cf8…`. | Released (r14b) and deployed (r15.2 current); remaining: a physical retest of HW/MHW/LoH HP application, including MHW with one silent owner. **Healing workflow**. |
| Review finding; fixed in r15, carried by r15.2, r18 and deployed r19 | **Rules activation replays before its role check** | An exact-command replay (same actor and idempotency key) of a rules mutation returned the stored receipt before checking the caller's current membership, so a DM or co-DM who had since been demoted or removed, or any caller once the campaign was archived, could retrieve the stored outcome. Over HTTP the route's `requireCampaignRole` guard already refused demoted and removed callers; it does not check campaign status, so the archived-campaign replay returned the stored `201` receipt where a fresh request gets `404`. The guard also leaves a check-then-act gap and direct store callers. Fixed in both stores for legacy create/activate, policy publish (including its resumed-receipt path) and policy rollback activation: receipt lookup, then current authority, then disclosure, matching the brew and transfer-resolution fixes. A still-authorized exact retry keeps the original outcome. | Memory/PostgreSQL/HTTP red-first regressions in `HubRulesPolicyPostgres` and `HubRulesPolicyApi`; 9 role-before-replay mutants in `test-hub-rules-policy-mutations.mjs`. Released in r15. **Campaign rules**. |
| Open; was targeted for r19, but r19 shipped without a fix; priority unassigned | **Restore-drill Playwright latency races** | Intermittent r15.2 latency races in the restore drill's production-derived Playwright step, the same class as the r14b drill `20261128T192634Z-27c72d` Playwright failures. They recurred in drill `20261204T100908Z-e74f71` (attempt 1 of 2026-12-04), which passed 7 of 9: `character-sheet-party-inventory.spec.ts:243` (share-confirmation timing) and `private-v1-character-campaigns.spec.ts:219` (a console 404 on `/api/characters/<id>/projection-policy` after a terminal-delete race). A diagnostic rerun passed the inventory spec 2/2 and the delete-race spec 1/2. The attempt was marked `playwright-failed`, cleaned up with production unchanged, and not credited (failure evidence SHA-256 prefix `930062a4`); attempt 2, `20261204T101555Z-5cc4d2`, passed 9/9 and was credited. Each recurrence costs a full drill rerun inside the 35-day credit window. | r19: find whether each race is test timing or product behavior, fix it with a red-first regression, and show repeated runs of both specs at drill-like latency without failure; the next credited drill should pass on its first attempt. |
| Resolved at r11f verification; recheck each operation | **GD-FIND-001** | R11f's prerelease encrypted archive matched the trusted second machine by filename, size and SHA-256 after a separately authorized pull. Earlier r11e copies matched at their checks but later fell behind and blocked further operations until refreshed. | Preserve bounded release/backup evidence; recheck newest host/off-machine copy and restore age before each later scenario or promotion. **Operations**. |

The 2026-09-13 game-day findings are historical, not silently closed by this list. R10 reproduced earlier
entry-path finding #3 and rollout finding #18; its P1 is a *separate convergence-class recurrence*
related to #20, not proof that #20's exact offline/two-device sequence was rerun. Other historical findings
remain untested or insufficiently evidenced unless the private report explicitly says otherwise.

## Release and re-entry plan

1. **Establish live truth without writing.** Compare the affected character's sanitized ID/revision and a
   non-private field summary from refreshed owner Campaign Hub view and DM-authoritative view with the
   separate local view. Record which authority held each value. If canonical data is altered or the
   difference is still unexplained, stop and triage recovery under the current runbook; never copy a local
   document over Hub truth as an ad hoc repair.
2. **Prepare the focused correction candidate.** P1 routing PR #331 is merged into `multiplayer-hub`.
   PR #289 is useful but not required for the P1/targeting retest; keep its separate
   draft hold unless deliberately included. If integrated together, resolve their shared CSS, Character
   Sheet campaign test and campaign-context browser spec with normal descendant commits, no history rewrite.
   Rerun route/convergence and, if included, disclosure/projection-privacy journeys on the *integrated*
   head, plus full Hub, affected Character Sheet, relevant mutation and real-stack gates. The nested
   GD-FIND-005 nested correction is deployed in the separate r11f follow-up; it does not require #289.
3. **Keep release identity separate from game-day acceptance.** The r11b, r11c, r11d and r11e corrections were
   deployed from reviewed, immutable annotated tags; the initial r11 attempt rolled back and is not
   a deployment, and its tag remains immutable and unused. R11e's runtime and backup evidence passed
   and its bounded physical core-route checks found no writes; later BFCache and fresh-tab lease evidence
   remain incomplete as described above. R11f correction delivery is complete under the explicit
   physical-retest waiver. Every *future*
   promotion still requires its own immutable tag, fresh operational preflight, dry run, human-confirmed
   `deploy/hub/release.sh` invocation, and post-release checks. Do not treat a merge or this document as
   authorization for another release.
4. **Enable only the intended targeting slice.** The r10 one-target PHB/XPHB Cure Wounds flow already has a
   separate campaign-ID-gated rollout. Check its current exact release and rules prerequisites; use
   [peer source-cost rollout](runbooks/peer-source-cost-rollout.md) for a separately authorized, exact-campaign
   preflight and enablement. The presence of code or a deployed image does not enroll a campaign.
5. **Keep private-launch acceptance separate.** R11f's physical retest is waived for engineering
   continuation. Before a future private-launch decision, on the actual release and devices, rerun GD-R10-03/06/10 plus incomplete
   GD-R10-01/02/04/07/08/09/11/12 checks, including roles/devices/browsers, privacy, inventory contention,
   offline convergence, and the previously reported P2 findings. Record each result or explicit skip and
   refresh operational preflight. Only the decision owner can replace the final NO-GO with a new GO.
6. **Runbook for the rerun (2026-12-07, restructured 2026-12-24).** The
   [private game-day runbook](runbooks/private-game-day.md) was refreshed in place for the deployed
   `hub-staging-2026-12-04-r19` and then restructured into a focused retest. Its core run (about two hours)
   retests only the findings still open physically, P1 first, and the capabilities nobody has used physically
   (DM Counters for GD-FIND-010, stash self-service for GD-FIND-008, provider labels for GD-FIND-002,
   multi-target healing for GD-FIND-016). The remaining scenarios sit in an optional regression appendix; its
   retest matrix maps every finding above to a core block or appendix scenario and maps the r10 `GD-R10-NN`
   checks to its scenarios by subject. A private-launch GO still needs item 5's checks, either by running the
   appendix scenarios or by the decision owner recording explicit skips. New findings from the rerun continue at
   `GD-FIND-017`.

The original A0-A6 integration/publication hold was lifted by subsequent explicit decisions; engineering
completion does not lift A7's live gates. To physically test **new** Wave A capabilities, first qualify the
exact reviewed release, migrations 0010-0014 and the transactional index-build window, protocol 6, rollback
before/after the irreversible first-use marker, and default-off deployment. Exact-campaign enrollment and
the three-account smoke are later separately approved steps. Do not reinterpret r11f's bounded physical-retest
waiver as permission to skip new-capability smoke or expand the private pilot.

## Forward delivery sequence

R11f correction delivery and Wave A engineering/publication are complete. The decision owner selected
Cure Wounds reliability closeout and outer-sharing integration before inventory Wave B; rules Wave D follows
reviewed B integration. A7 readiness and separately authorized delivery can proceed independently, without
claiming that published gameplay reached the live campaign.

| Wave | Planned scope | Prerequisite / proof |
|---|---|---|
| **A0-A6 engineering** | Consent model, typed DM effects, source costs, protocol-6 multi-target authority, shared Sheet workflow and reviewed HW/MHW/LoH healing; review/integration/publication complete. | Preserve exact source/privacy/recovery/resource contracts. Historical green CI retains the first-attempt Cure Wounds caveat. |
| **Reliability and sharing** | Close the picker readiness counterexample and compose #289's outer disclosure with r11f's nested controls, drafts and focus. | Red-first regression, both entry paths, unchanged saved policy/peer projection, exact combined-candidate review. Local follow-up is not deployed or PR disposition. |
| **A7 delivery** | Exact reviewed release, migrations 0010-0014, default-off deployment, later exact-campaign enrollment and three-account smoke. Delivered through r12 and carried by r15.2, r18 and the deployed r19; campaign `0c149cf8…` enrolled since 2026-11-04; the GD-FIND-016 healing report (fix deployed, physical retest open) blocks claiming hands-on acceptance. | Fresh backup/restore/role/health evidence, independently qualified rollback and index-build window, separate human tag/dry-run/promotion/enablement approvals. |
| **B0-B4** | Shared inventory vocabulary; Hub party inventory home; one player Sheet composer; atomic DM award/stash modes; repeated-use, contention and uncertain-outcome recovery. GD-FIND-006/007/009 feed these slices. | Wave A integration is satisfied; complete the selected reliability/sharing milestone first. Memory/PG conservation and audience parity, two-user real stack, no refresh requirement. Do not wait for an unrelated A7 operator window. **B4 locally proven** on `truemichato-hub-b3-awards-and-stash` and shipped in r15, carried by r15.2, r18 and the deployed r19 ([evidence](testing.md#b4-inventory-acceptance-local-evidence)); self-service withdrawal is not enabled; physical acceptance not measured. |
| **D0-D5** | Rule authority matrix; TGTT dependency evaluator; shared jumping, linguistics and exhaustion calculations; critical-roll contract last. Existing source/species/edition and carry policies stay enforced; other rules are not silently relabeled. | Integrate reviewed B before broad rule/UI changes, not necessarily its live release; prove policy/calculation/mutation/roll authority separately. Reserve the next available ADR only if structured roll authority changes. |

B0 is published. B1/B2 are now a locally committed, independently reviewed implementation candidate over the
existing ledger: searchable role-adaptive shared supplies and owned-Sheet Deposit/Request/Pass,
including denomination-preserving currency. Review found and closed expired terminal-recovery
recursion and a fresh-send connection race during the pre-transfer save. Integrated real-stack
qualification passed all 75 browser tests and the selected runtime-role authority phase, without retries.
Normal local commit `281b505b48a5405092cec26d823e31fad80c8de7` preserves the qualified files without
including unrelated edits. The controlled positive-ACK/projection-revalidation interleaving is independently closed; see
[local qualification](testing.md#b1b2-local-qualification--2026-10-15). No new stash-withdrawal authority, publication, release, campaign
opt-in or physical finding closure is implied; B3, broader B4 and D remain pending.

The separately approved publication subsequently landed documentation descendant
`5b6c1a7dff2ae96ff23c82b491c0189979d07487`, and all four manually dispatched exact-source CI jobs
passed. This completes B1/B2 publication, not B3 proof, release, self-service authority or physical acceptance.

The detailed implementation handoffs and verification matrix remain in the coordinating session's private
artifacts; this document is the repository-visible priority/acceptance map. Do not convert a design row into
implementation without its decision, or mark a physical finding closed from synthetic tests alone.

## Program decisions — 2026-10-15

The full continuation program remains open. These decisions define intended behavior, not implementation,
publication, live mutation permission or acceptance evidence. Where the prioritized findings table above records a
later decision or delivery (for example GD-FIND-011's Decision A1, deployed in r13), that later record supersedes
this dated table:

| Area | Selected boundary | Remaining work |
|---|---|---|
| Provider context (GD-FIND-002) | Separate member opt-in per campaign membership to linked provider labels for DM/co-DM only, hidden by default; no peer disclosure, cross-campaign carryover, handles, email, provider identifiers or credentials. | Contract/implementation independently reviewed and locally integrated; publication, compatibility, operator/release delivery and participant acceptance remain open. |
| Broader DM controls (GD-FIND-010) | Full supported item editor; conditions, damage, exhaustion, defenses, diseases, supported spell effects and custom modifiers; explicit reversible innate-defense suppression. Spell-list editing is excluded. | Disease catalog/UI admission is locally integrated through the existing source-qualified condition-marker lane, not delivered or physically accepted. On the unreleased DM-MODIFIERS branch, ADR 0023's curated `effect_group.apply/remove` adds server-built disadvantage modifiers linked to six PHB disease markers, DM-direct Bless, Shield of Faith and Aid spell groups, and a max-of `hp.temp_grant` (protocol 7, migration 0016 amended, unapplied; no timers or concentration automation). The r18 counter pack, covering temporary HP set, inspiration, exhaustion, resources, pact slots, hit dice and death saves, is backend frozen dark, with its DM UI and operable switch on the local, unreleased r19 candidate; exhaustion diseases (Cackle Fever, Sewer Plague), Sight Rot, peer/multi-target effect templates, player-cast spell templates, Bardic Inspiration (no recipient-held die on the Sheet), Heroism per-turn temporary HP, durations/timers, Bless on Sheet spell attacks and death saves, a caster-ends-concentration operation and Sheet group badges remain deferred. Finish the other selected closed operations, owner notices and reconciliation without arbitrary document writes. |
| Ability-score damage | Reuse the existing Sheet implementation after approved `character-sheet-wip` integration; add an explicit post-merge DM-editing todo. | Verify the integrated contract before adapting; no duplicate implementation or implied branch merge. |
| Campaign content (GD-FIND-011) | Select supported entries plus required dependencies, review, then explicitly publish a campaign snapshot. | Selection/dependency validation and publication UI over existing campaign authority. |
| Campaign targeting policy | DM/co-DM controls on/off only; targeting-family selection remains operator-owned. Initial live rollout remains separately approved. | Compatible immutable policy, server prerequisites and stale-command/readiness proof. |
| A7 singular eligibility | Singular PHB/XPHB Healing Word and XPHB heal-only Lay on Hands may be eligible in the existing enrolled campaign after deployment. Blank multi-target enrollment still holds MHW/multi-target. | Exact singular readiness and physical smoke; no deployment or enrollment approval is implied. |
| A7 recovery | Require a verified HW/LoH-aware fallback and reviewed executing release/rollback path. R11f's marker absence does not prove support for these new singular workflows. | Qualify exact binary/history compatibility, the first release-engine transition, and migration-0014 operating window before promotion. |
| First restore-tooling claim | Structural restoration and exact-image authenticated workflows on new collision-free test fixtures may be built first. | Existing restored-account/real-provider continuity remains explicitly unproven and open; import success, ciphertext equality and new-fixture results are not full restore acceptance. |

No new singular-template gate is requested. The r11f physical waiver remains scoped to r11f; it does not
waive new-capability smoke, the remaining restored-account evidence, broader B/D acceptance or private-launch GO.
