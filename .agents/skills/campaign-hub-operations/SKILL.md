---
name: campaign-hub-operations
description: "Operate, release, recover, and review the live or staged Campaign Hub deployment in TrueMichato/ThelemarTools. Use for Oracle Always Free A1 work, deploy/hub/release.sh, immutable release tags, Hub-only Compose/service isolation, release-time migrations/roles, backups, isolated restores, rollback, timers, monitoring, staging, V1 evidence/game days, break glass, secret/session rotation, allowlist/provider enablement, and determining what is deployed or enabled. Lifecycle terms trigger this skill only for executing or reviewing deployed operator work: bounded account purge, live member-removal incident/runbook verification, or explicitly authorized one-off ownership recovery. Also use for changes to Hub release/backup/restore/operator automation. Do not use for account-deletion, member-removal, or ownership-transfer/recovery endpoint/store/UI/test implementation; that is campaign-hub-development. Do not use for unrelated Docker/OCI/OAuth work."
---

# Campaign Hub Operations

This skill protects an irreplaceable reused, Hub-only Oracle host. Default to read-only inspection, exact
identity, and fail-closed stops. A working-looking ad hoc command is not an acceptable release or recovery
procedure.

"Irreplaceable" is literal, not rhetorical: 317 provisioning attempts over more than 24 hours failed to obtain
Always Free A1 capacity, so this instance was repurposed from a retired Foundry host and very likely cannot be
replaced if it is lost. [Host history and operator experience](./references/host-history-and-operator-experience.md)
explains that, and how to write procedures the operator can actually follow.

## Start here

Read the reference matching the task:

| Work | Reference |
|---|---|
| Why the host cannot be rebuilt, writing runbooks and operator scripts, plan/evidence discipline | [Host history and operator experience](./references/host-history-and-operator-experience.md) |
| Oracle host, Hub service isolation, exact tag promotion, release automation, rollback decision | [Oracle safety and release](./references/oracle-safety-and-release.md) |
| Migrations, roles, backups, isolated restore | [Recovery, migrations and roles](./references/recovery-migrations-and-roles.md) |
| Timers, monitoring, lifecycle/incident recovery, staging/game-day gates, runbook routing and evidence | [Evidence and runbooks](./references/evidence-and-runbooks.md) |

Always verify current `docs/hub/roadmap.md`, `implementation-status.md`, `operations.md`, `staging-plan.md`,
`security.md`, the relevant runbook, and the exact scripts before proposing commands.

## Human authorization boundary

Perform read-only repository and host preflight first. Stop for explicit human authorization before any step
that mutates an external system or could affect availability, data, credentials, access, billing, networking, or
recovery state, including:

- creating or moving a release tag;
- running `release.sh --dry-run` on the shared host, because it temporarily checks out source, builds images,
  takes the release lock, writes evidence, and queries the live database even though it does not mutate service
  or database state;
- running mutating `release.sh`;
- applying migrations or grants outside disposable test infrastructure;
- changing OCI, DNS, firewall, Caddy, systemd, secrets, allowlists, OAuth configuration, or account access;
- starting a production backup/restore, switching databases, rollback, or break-glass action;
- deleting a drill resource or operational evidence.

Authorization for one bounded action does not authorize later destructive or external steps. Present the exact
target, command, expected effect, stop conditions, and recovery path before asking.

## Hard stops

- **Never Stop, power off, halt, recreate, terminate, shape-resize, or detach/attach the Oracle A1 instance or
  boot volume.** `sudo reboot`, OCI **Reboot**, or OCI **Reset** are allowed only when the current runbook directs
  them and the human explicitly approves the exact action.
- **Online boot-volume expansion is not shape resize.** It is allowed only when the runbook directs it and the
  human explicitly approves it; identify the real root device, use OCI's documented online rescan/grow
  procedure, verify filesystem growth, and never detach the volume. The current 100 GB volume does not need it.
- **Keep release automation scoped to the Hub.** The host is Hub-only, but release and rollback may recreate only
  the named Hub application services, may stop only the Hub BFF on the incompatible failure path, and must never
  use Compose `down`, remove services or volumes, or perform host-wide cleanup.
- **Never deploy a moving branch, lightweight tag, dirty checkout, raw Compose build, or manually chosen image.**
  Promotion uses an immutable annotated `hub-*` tag and `deploy/hub/release.sh`.
- **Never pass `--yes` or type `RELEASE <tag> <sha>` on the operator's behalf.** The human operator must run the
  mutating invocation or enter the final confirmation directly.
- **Never override `HUB_RELEASE_EXPECTED_BRANCH` to make reachability checks pass.** Fix the reviewed ancestry.
- **Never run `docker compose down -v`, delete Hub volumes as rollback, reverse an applied migration, edit the
  migration ledger, or run an ad hoc down migration.**
- **Never restore over the live database.** Restore into an isolated PostgreSQL 17 target, validate it, then make
  a separate authorized switch decision.
- **Never print, copy into Git, or place in evidence** secrets, OAuth material, database URLs, backup keys,
  private campaign data, character bodies, or brew bodies.
- **Never scale beyond one BFF replica** until shared realtime fanout has a new accepted topology decision.
- **Never rewrite coordinated release history.** Use normal descendant commits and immutable release tags; do
  not rebase, amend, reset, squash, force-push, or move a reviewed tag.
- Stop on dirty source, tag/SHA drift, missing migration policy, unhealthy current service, missing/old backup or
  restore evidence, non-Hub Compose services, role mismatch, privacy regression, outbox aging, or ambiguous target.

## Operational method

1. **Identify four states separately:** merged source, immutable release candidate, deployed release, and enabled
   capabilities. Do not infer one from another.
2. **Pin identities:** exact HEAD, full tag object and peeled commit SHA, current deployed tag/SHA, protocol,
   migration ledger, Compose/image identity, and capability configuration.
3. **Read the current runbook and script:** commands in prose are secondary to checked-in automation and its
   tests. Confirm the runbook still matches the script.
4. **Run read-only preflight:** inspect current health, clean checkout, tag reachability, backup/restore age,
   disk, migrations/policy, roles, TLS/WebSocket/metrics, one-replica state, and Hub Compose service scope
   without running the release script.
5. **Stop for authorization** before the first external mutation, including a shared-host `release.sh --dry-run`.
6. **Use the narrow automated path.** Let `release.sh`, migration tools, backup scripts, or named runbook own the
   action. Do not improvise equivalent shell.
7. **Verify and record exact-head evidence:** source/tag/SHA, operator/time, versions, migrations, images,
   backup/restore identity, checks, failures, user impact, rollback state, and open waivers—redacted and private.

## Current baseline distinctions

Treat every SHA and tag below as dated history, not as current state. Establish the real deployed identity from
the host and the current records before any operation.

At skill creation baseline `a60020e2e106a1dacdd222769a80a5c199803030`, Oracle recorded `hub-staging-2026-09-01`
at `8f181712453e048f62abe53b14200886fa965c21`. Since then V1-G1 host-operations proof was completed, a later
`hub-staging-2026-09-10-r7` release was promoted, and V1-G2 — the physical one-DM/two-player game day — was run
and returned **NO-GO** with twenty findings, followed by a remediation wave. Whether the gate has since been
re-run, and what is deployed today, must come from the host and `docs/hub/roadmap.md`, not from this paragraph.

Latest repository record (the r19 deployment, not live host evidence): annotated `hub-staging-2026-12-04-r19`
(tag object `5235295629b93f10af31e5570f7ba009c2d1b97e`) at `fcad68d86ba027e0b7e411080809d4ba4daa7dfe` was released
on 2026-12-04 by r18's engine with DM typed actions off (dry run
`20261204T134409Z-hub-staging-2026-12-04-r19-467626`, live `20261204T134532Z-hub-staging-2026-12-04-r19-470361`,
succeeded; no pending migrations; fallback C bound). DM typed actions were then enabled: `.env.hub` gained
`HUB_DM_TYPED_ACTIONS_ENABLED=true` (environment sha256 prefix `37c808aea90d4a93` → `9e9b7a2abbb8d0b8`) and an r19
same-tag `--allow-redeploy` (dry run `20261204T141632Z-…-483132`, live
`20261205T172932Z-hub-staging-2026-12-04-r19-987473`, succeeded) made `/api/meta` (protocol 7) list
`character.dm_typed_actions.v1`, `party_stash.self_service_withdraw.v1` and `campaign.rules_policy.v1`. Schema stays
`0001`–`0016`, no fallback is active, and fallback C stays bound. r18 is the previous release and the
application-only rollback target; r18's engine refuses `.env.hub` `HUB_DM_TYPED_ACTIONS_ENABLED=true`, so before
any r18-engine run reset that line to `false` or remove it, keeping the stash line `true`. Physical DM game-day
acceptance of the Counters UI is outstanding, and the restore-drill registry has no r19 entry yet (its default
target is still r18; an r19 repin is not decided or done).

Previous record (the 2026-12-04 r18 deployment): annotated
`hub-staging-2026-11-30-r18` at `eaa97da2a52a56b4a2fdc1272557780263220ee0` was deployed at about 11:12Z through the
two-hop release-engine transition in `docs/hub/runbooks/deploy-promote.md`: the `hub-maintenance-2026-12-04-r18`
engine hop (evidence `20261204T110513Z-hub-maintenance-2026-12-04-r18-404724`, no migrations), then the r18
forward-fix release under that engine (evidence `20261204T111149Z-hub-staging-2026-11-30-r18-411965`), which
applied migrations `0015` (ADR 0022 provider-label consent) and `0016` (ADR 0023 named modifiers). Production
therefore records protocol 7 and migrations `0001`–`0016`, and fallback C `hub-fallback-2026-11-30` is the active
qualified fallback and rollback target. `hub-staging-2026-11-29-r15.2` at
`d60b1a9a03d71c47306c06934e8e9d501ea92006` is the previous protocol-6 release: `0015` is
`previousAppCompatible: false`, so r15.2, the maintenance engine, and every other protocol-6 binary must never be
restarted against schema `0015` or later; rollback means fallback C. The release itself changed no capability
configuration: DM typed actions stayed disabled in r18, and the previously recorded single-campaign exact-UUID
`HUB_MULTI_TARGET_OPERATIONS_CAMPAIGN_IDS` allowlist was not touched. Afterwards, party-stash self-service
withdrawals were enabled: `.env.hub` gained `HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED=true` (environment
sha256 prefix `37c808aea90d4a93`) and a same-tag r18 redeploy (dry run `20261204T123708Z-…-442435`, release
evidence `20261204T123749Z-hub-staging-2026-11-30-r18-444239`, succeeded) made `/api/meta` list
`party_stash.self_service_withdraw.v1` alongside `campaign.rules_policy.v1`; fallback C stays bound and is
qualified with the stash switch on and off, and each campaign stays off until its DM opts in. Keep that line in
`.env.hub` across later releases (verify any switch on the host before relying on it).
The GD-FIND-010 disease-marker subset ships in r18 and is deployed with it. The latest credited restore drill is
`20261204T101555Z-5cc4d2` (r15.2 plus the DRILL-REPIN r18 forward-copy leg), next due by 2027-01-08; the r18
drill target is pinned in the repository, with its host pin checkout and recovery-driver rebuild pending. The
recorded private-launch verdict remains NO-GO.

Beware two staleness traps that have misled agents here: a local branch can lag its remote tip by an entire wave
of merged work, and a working tree can lag its own branch ref so that files present in the branch are missing
from disk. Confirm `git rev-parse HEAD`, the remote tip, and a clean `git status` before reasoning about what is
built, let alone what is deployed.

Reverify all of this before every operation. Do not quote historical CI/test totals as proof for a new tag.

## Routing

- Use `campaign-hub-development` for Hub endpoints, stores, realtime, product capabilities, Character Sheet/
  DM Screen integration, or lifecycle product code—including account deletion, member removal, ownership
  transfer/recovery, purge authority, browser UI/API client, events, and tests.
- Use this skill for lifecycle only when executing or reviewing the live runbook/operator action, such as the
  bounded due-account purge, live removal verification, or an authorized one-off ownership recovery.
- Use this skill as well when changing release, migration, backup, restore, timer, monitor, or operational
  evidence code—the safety contract is part of implementation review. For `server/scripts/purge-accounts.mjs`,
  load this skill for operator safety and `campaign-hub-development` for lifecycle/store authority.
- Generic Docker/OCI work with no Campaign Hub deployment context does not belong here.
