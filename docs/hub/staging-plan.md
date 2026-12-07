# Campaign Hub staging plan

> **Status:** r19 deployed 2026-12-04 with DM typed actions enabled 2026-12-05 (protocol 7, schema `0016`, no fallback active, fallback C bound); multi-target operations enrolled for one campaign; physical retest of the r13-onward healing fixes open; private launch **NO-GO**
> **Last reviewed:** 2026-12-07
> **Owner:** Campaign Hub maintainers

The [prioritized game-day backlog](game-day-backlog.md) records the 2026-09-28 r10 findings, focused
correction release, and physical re-entry gate. Earlier r7 drills below are historical evidence, not a
claim that r7 is still deployed or that the r10 findings have been resolved. The 2026-09-29 r11
promotion was interrupted after traffic changed; its compatible application rollback restored exact
r10 with no schema migration. Genuine-provenance r11b through r11e tags were subsequently promoted.
R11e passed runtime/static checks and matching off-machine encrypted backup; its approved same-tag
redeploy enabled only Campaign A's narrow targeting canary, with post-cutover readiness/rollout and
newest off-machine backup equality verified. The r11b P1 return advanced canonical revision without
an edit; r11c stopped on a false history warning; r11d's first Open Local leg advanced revision
(23 -> 24) on a derived-modifier PATCH. On r11e, physical Campaign -> Local -> Return and
Back/Forward reload caused no lease/write and held revision stable, but actual BFCache restoration and
fresh-tab no-lease evidence remain unproven. The separate Campaign A physical targeting canary
passed participant-reported PHB/XPHB accept, XPHB reject/cancel, self-target, and picker privacy;
natural expiry was not physically tested. Private-launch GO is still blocked by other findings.

R11f subsequently deployed the reviewed game-day correction bundle, including owner Roll History and
the direct-local/nested-sharing follow-up, at `4578c8671a7b05066fb9a19411cb8a31cdd753ef`.
The approved dry run, human-confirmed promotion and independent runtime/static/recovery checks passed;
the new encrypted prerelease backup matches the trusted second machine. No migration or campaign
enrollment changed. The decision owner waived another physical game day for this bounded release,
not the historical evidence gaps, private-launch decision or held gameplay scope.

The protocol-6/schema-0014 gameplay release M was later tagged `hub-staging-2026-10-30-r12` at
`3867e67049ca204898788a09c833bba96011ef2b`. Annotated `hub-staging-2026-11-27-r13` (tag object
`e21d7bb55ca01e60d62dd852a6a1f4f1f3d3aabc`) at `f5ea711ab1a6645090e6bb431e785ce95d1475f5` was then promoted
on 2026-11-27 at 06:19Z by `deploy/hub/release.sh` with status succeeded. R13 adds the 2026-11-26 play-test
fixes (healing spells/TGTT Paladin Lay on Hands, create-in-campaign onboarding, Campaign content panel,
brew-versions routes and Sheet refresh churn) and an apt/PAM image security patch, with no protocol or
migration change. Multi-target operations are enrolled only for campaign `0c149cf8…`, since 2026-11-04.
A play-test report that Mass Healing Word regains no HP, and that Lay on Hands may still be broken, was an r13
finding (GD-FIND-016).

Annotated `hub-staging-2026-11-27-r14` was tagged but never deployed (a HIGH libzstd1 CVE in its BFF image);
`hub-staging-2026-11-28-r14b` carried r14 plus the image patch and the GD-FIND-016 healing fix lane.
`hub-staging-2026-11-28-r15` (`0978db25405fc26512ec5b785cd6a5bd5e5a5e61`) added party-stash B3 self-service
(capability default off) and B4, the peer-targeting policy with unified rules catalog 2, Group 1 peer spells and
a rules-replay authority fix. `hub-staging-2026-11-29-r15.1` was tagged but never deployed.
`hub-staging-2026-11-29-r15.2` (tag object `19044975e92cef9d4e85e0d777b0c6b298b4cfd9`) at
`d60b1a9a03d71c47306c06934e8e9d501ea92006` carries r15.1's browser fixes, a finalize deadlock fix and E2E/test
flake fixes, with no protocol or migration change; the credited 2026-11-29 restore drill records it as deployed
with r15 preserved as the previous release. Annotated `hub-staging-2026-11-30-r18` (tag object
`874003fc5fd898f701eb9745c807fb3ca18d3151`) at `eaa97da2a52a56b4a2fdc1272557780263220ee0`, carrying the r16 and
r17 work, was deployed on 2026-12-04 through the two-hop
[release-engine transition](runbooks/deploy-promote.md#r18-release-engine-transition); it applied migrations
`0015` and `0016` (protocol 7), so r15.2 and every other protocol-6 release must never be restarted against that
schema. The GD-FIND-016 fixes have no physical retest yet.

## Objectives

Staging must prove the provider-portable contract with real HTTPS, GitHub OAuth, PostgreSQL, WebSockets,
service workers, multiple physical devices, maintenance, monitoring, backup, and restore. It is not a demo
environment and must not use copied production characters.

## Current environment

- A reused Oracle Always Free ARM VM runs the private staging stack on Ubuntu 22.04 LTS.
- The host is Hub-only. Foundry was intentionally decommissioned and port 30000 is not a release prerequisite.
- Caddy terminates public HTTPS and keeps the static site, API, OAuth, and WebSocket routes on one origin.
- GitHub OAuth, PostgreSQL, campaign creation, and the basic deployment smoke checks pass.
- The deployed source is annotated `hub-staging-2026-12-04-r19` at
  `fcad68d86ba027e0b7e411080809d4ba4daa7dfe` (deployed 2026-12-04, evidence
  `20261204T134532Z-hub-staging-2026-12-04-r19-470361`; DM typed actions enabled 2026-12-05 by a same-tag redeploy,
  evidence `20261205T172932Z-hub-staging-2026-12-04-r19-987473`), with protocol 7 and migrations through `0016`.
  The previous release is `hub-staging-2026-11-30-r18` at `eaa97da2a52a56b4a2fdc1272557780263220ee0` (deployed
  2026-12-04; evidence `20261204T111149Z-hub-staging-2026-11-30-r18-411965`), the application-only rollback
  target. No fallback is active; fallback C (`hub-fallback-2026-11-30`) is the bound qualified fallback; r15.2 is the previous protocol-6 release and must
  never be restarted against schema `0015` or later. Multi-target operations are enrolled only for
  campaign `0c149cf8…`. Party-stash self-service withdrawals (2026-12-04) and DM typed actions (2026-12-05) are
  enabled; physical DM acceptance of the Counters UI is outstanding. Phase 6G is complete. Recheck live identity/capability before the next scenario or
  promotion.
- The latest isolated restore drill is `20261204T101555Z-5cc4d2`, credited 2026-12-04 10:25Z (RTO 325 s, RPO
  28,391 s). Because the restore-drill age limit is 35 days, the next drill is due by 2027-01-08 (earlier after
  a material recovery-path change such as a new migration); releases and monitoring fail closed after that.
- Hash-matched systemd units, manual maintenance/backup, five-minute Healthchecks.io monitoring, off-machine
  backup, authenticated isolated restore, continuous RPO/RTO, exact-r6 rollback, exact-r7 return, and cleanup
  passed on 2026-09-12.
- Genuine scheduled daily maintenance and backup executions passed on 2026-09-13 with one succeeded
  operational row each, a verified encrypted archive, successful external heartbeat, exact container identity,
  zero restarts, and unchanged migrations. V1-G1 is complete.
- The instance must not be stopped, resized, detached, or recreated while replacement ARM capacity is
  unavailable; normal guest reboots are allowed.
- The staging-baseline repair, lightweight Hub boot, Character Sheet-native campaign linking, role-aware
  campaign operation page, and human-readable interaction controls are deployed and pass Oracle smoke checks.
- The [living roadmap](roadmap.md) retains an explicit private-launch decision before pilot expansion.
  R11f's physical [game-day](runbooks/private-game-day.md) retest was waived for engineering continuation,
  without relabeling historical gaps as PASS or lifting gameplay holds; a physical retest of the r13-onward healing fixes remains open.
  On 2026-12-07 the game-day runbook was refreshed for the deployed `hub-staging-2026-12-04-r19` rerun,
  including physical DM acceptance of the Counters UI; the V1-G2 verdict stays NO-GO until that run's decision.

## Environment requirements

- Separate database, OAuth application, secrets, invite cohort, domain, backup destination, and alerts.
- Synthetic accounts/characters/campaigns only.
- Immutable BFF image digest with recorded app/protocol/migration versions.
- Same-origin static/API/auth/WebSocket routing.
- Least-privilege runtime and migration roles.
- Nightly encrypted off-machine portable backup with an isolated restore drill.
- Maintenance worker and outbox dispatcher active.
- Logs and metrics configured with redaction.
- Exactly one BFF instance; autoscaling disabled until shared realtime fanout exists.
- Provider-specific client-IP trust behavior proven against direct spoofing.
- Keep `HUB_INVITE_ACCOUNT_ADMISSION_ENABLED=false` for this foundation-only layer. Do not promote an
  admission-enabled r9 image until the stacked `campaign:create` entitlement/backfill/admin layer is reviewed.
- Keep `HUB_ACCOUNT_ENTITLEMENTS_ENABLED=false` until migration 0009, designated-operator reconciliation,
  fresh-reauth administration, last-operator protection, rollback, and restore evidence pass.
- Keep `HUB_ACCOUNT_IDENTITY_LINKING_ENABLED=false` and
  `HUB_IDENTITY_RETENTION_REQUIRED_PROVIDERS=github` until the exact-head identity suites, rollback preflight,
  and multi-browser link/sign-in/unlink journey pass. Deploying the code must not enable Discord or Google.

## Participants

- one DM;
- two players;
- one spectator where available;
- a second browser/device for one player;
- at least one desktop and one mobile physical device;
- one operator who is not relying on undocumented shell history.

## Scenario matrix

### Identity and access

- valid GitHub sign-in and session rotation;
- unknown identity without invite rejection and existing-identity sign-in without another invite;
- default-off first-account admission switch, valid invite first access, and atomic membership before redirect;
- valid, invalid, expired, revoked, and reused invite;
- co-DM/player/spectator role boundaries;
- one-session and all-other-session revocation;
- membership removal while connected;
- OAuth secret/session/CSRF rotation rehearsal.
- provider-bound reauthentication with old-session socket closure;
- account-level reauthentication, own identity listing, unknown-subject link without account creation,
  cross-account conflict, different-identity unlink, required-provider retention, and all-session/lease/socket
  rotation;
- operator grant creator -> creator creates campaign -> operator revoke -> creator receives
  `CAMPAIGN_CREATE_NOT_ENTITLED`;
- wrong-account identity, stale reauthentication, non-operator hidden route, mutual revoke, and last-operator
  deletion/revoke denials.

### Characters and content

- local-only character remains local while signed out;
- non-destructive local-to-campaign copy, canonical-id adoption, edit/save/reload;
- lease takeover and stale-writer fencing;
- detached-character Hub discovery and attachment;
- clone-by-default reuse, compatibility-gated move, another-device move refusal, retry, and idempotent replay;
- archive and campaign detachment;
- campaign brew/rules in two campaign tabs without personal-brew mutation;
- near-limit character and rejected over-limit mutation;
- DM full view versus player projection/private notes.

### DM workspace and realtime

- private workspace save/load/takeover/conflict recovery;
- Party Tracker linked rows remain read-only and unsaved;
- presence, reconnect, snapshot/resync, and 500-event replay;
- private/all-member/actor-and-DM roll visibility;
- session/membership revocation closes existing sockets.

### Actions and inventory

- online and offline structured effect;
- damage, healing, condition, informational, and spell-slot proposals with useful spell/action context;
- accept, reject, cancel, and DM override;
- XP and core/campaign-homebrew/custom item grants while owner is active;
- party inventory;
- source-aware partial/full stack selection and CP/SP/EP/GP/PP transfers without entering inventory IDs;
- empty and visibly insufficient transfer rejection before reservation;
- currency-only transfer from a character with no transferable item stacks;
- metadata-incompatible stacks;
- reject/cancel restores identity;
- linked/equipped item is refused;
- disconnect and member removal during reserved transfer.

### Lifecycle and deletion

- ownership transfer and campaign archive;
- account export;
- deletion blocked by active ownership;
- request deletion, restricted grace session, cancel;
- purge after grace in accelerated staging time;
- audit anonymization and backup-aging documentation.

### Failure/recovery

- BFF restart during reads and during a queued save;
- database restart;
- temporary database unavailability and readiness behavior;
- edge/WebSocket disconnect;
- rolling deployment overlap with old/new sockets and replay after reconnect;
- quiet WebSocket period beyond the provider idle threshold, with heartbeat where required;
- spoofed/missing provider client-IP header and rate-limit key behavior;
- outbox publish failure and retry;
- expired lease/session;
- stale service worker/protocol;
- rollback to previous image;
- restore backup to an isolated database and open representative workflows.

## Acceptance

- No unresolved P0/P1 defect.
- No tenant/private-field leak.
- No lost or duplicated inventory/currency.
- Selected RPO <=24h and RTO <=4h demonstrated.
- Logs/metrics identify induced failures without secrets/content.
- Every operator action follows a repository runbook.
- All documentation gaps found during the game day are resolved before go/no-go.

## Rollout

After a successful game day, start the private pilot with one DM and two players. Expand only after an
observation window reviews errors, outbox lag, database health, backup age, restore evidence, and participant
feedback. Public/semi-public registration remains disabled.
