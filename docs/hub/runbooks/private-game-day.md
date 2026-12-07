# Runbook: private one-DM/two-player game day

> **Status:** Ready for the V1-G2 rerun on the deployed `hub-staging-2026-12-04-r19`. This document is a
> procedure, not game-day evidence.
> **Last reviewed:** 2026-12-07 (refreshed for r19; the previous version dated 2026-10-05 predates the r10 NO-GO
> follow-ups and releases r11f–r19)
> **Owner:** Campaign Hub operator and game-day facilitator
> **Participants:** one DM and two players, using real sign-in on physical devices

This runbook is written for someone who has never run a game day. It explains the ideas first, then gives a
one-page quick start, then the detailed checks. If you only have five minutes, read
[Start here](#start-here-what-this-is-and-why-it-matters) and the [Day-of quick start](#day-of-quick-start).

Everything in angle brackets, such as `<DATE>` or `<PLAYER_A>`, is a decision only you can make. Fill these in
your private worksheet, not in this file.

## Contents

- [Start here: what this is and why it matters](#start-here-what-this-is-and-why-it-matters)
- [Day-of quick start](#day-of-quick-start)
- [People, devices and decisions to make](#people-devices-and-decisions-to-make)
- [What is deployed today](#what-is-deployed-today)
- [What is out of scope (do not report these as bugs)](#what-is-out-of-scope-do-not-report-these-as-bugs)
- [Preflight: read-only checks before anyone is invited](#preflight-read-only-checks-before-anyone-is-invited)
- [During play: no host changes](#during-play-no-host-changes)
- [Stop and escalate](#stop-and-escalate)
- [Test data and campaign layout](#test-data-and-campaign-layout)
- [Evidence rules](#evidence-rules)
- [Scenario sequence](#scenario-sequence)
- [Game-day finding retest matrix](#game-day-finding-retest-matrix)
- [Operator observation during the run](#operator-observation-during-the-run)
- [Defect severity and triage](#defect-severity-and-triage)
- [Evidence worksheet template](#evidence-worksheet-template)
- [GO/NO-GO decision](#gono-go-decision)
- [Feeding findings back into the backlog](#feeding-findings-back-into-the-backlog)
- [Cleanup](#cleanup)
- [Change history](#change-history)

## Start here: what this is and why it matters

### What a game day is

A **game day** is a rehearsed, real play session whose purpose is to test the software, not to finish an
adventure. Three real people (one Dungeon Master and two players) sit down with their own phones and computers,
sign in with their own accounts, and work through a checklist of ordinary table tasks: joining a campaign,
bringing in characters, sharing items, healing each other, losing Wi-Fi, and so on. A recorder writes down what
happened. Automated tests already prove a great deal; a game day proves what automated tests cannot: that real
people on real devices understand the screens without a developer standing behind them, and that nothing private
leaks between them.

The previous full physical game day (r10, 2026-09-28) ended **NO-GO**. Its findings, named `GD-FIND-001` onward,
are tracked in the [game-day backlog](../game-day-backlog.md). Most have since been fixed and deployed, but many
fixes were shipped with the physical retest *waived* — meaning they were proven by automated tests only. This run
is where those fixes get checked by real people.

### What the Campaign Hub and the BFF are

- **The Campaign Hub** is the online part of this site: campaign pages, invitations, shared characters, the party
  stash, and live updates between players. Without it, the Character Sheet works purely in your own browser
  ("local mode").
- **The BFF** ("backend for frontend") is the Hub's server program. It runs on one Oracle cloud computer (the
  "host") alongside a PostgreSQL database, a static web server and a Caddy web proxy. The BFF is **authoritative**:
  whenever two devices disagree, the server's copy is the truth. Browsers show a copy and ask the server to change
  it.
- **Realtime** means the server pushes changes to open pages over a WebSocket connection, so your screen updates
  without reloading.

### Campaign, local and campaign characters

- A **campaign** is the online room containing members, shared rules, characters, activity and the party stash.
- A **local character** exists only in one browser profile on one device. A **campaign character** is stored by
  the Hub and synchronizes between authorized devices.
- The **DM** (and any co-DM) manages the campaign and sees the full character view. Players see only the
  *sharing projection* each character owner chooses: a filtered, read-only view.
- An **invite** grants one account access to one campaign with one role. It is not a general registration link.
- **One active editor at a time.** When a character is open for editing on one device, that device holds a
  *lease*. A second device is fenced off until it takes over through the offered flow.

### Capabilities and switches

The server tells browsers which optional features it supports through a list of **capabilities** at the public
address `/api/meta`. A feature can be:

1. **in the code but switched off** by the operator (not advertised in `/api/meta`, so the button never appears);
2. **switched on for the whole Hub** (advertised in `/api/meta`);
3. **switched on, but only for named campaigns** (an operator allowlist of exact campaign IDs); or
4. **switched on, and additionally opted in or out by each campaign's DM** in the campaign rules.

When a tester cannot find a button, the first question is always "is that feature switched on, for this campaign,
by this DM?" — see [What is out of scope](#what-is-out-of-scope-do-not-report-these-as-bugs).

### GO and NO-GO

At the end, one named **decision owner** records exactly one verdict:

- **GO** — the Hub may be used by the private, invite-only group of real players. It does not open public
  registration or authorize any other change.
- **NO-GO** — not yet. The defects found go into the backlog, get fixed, and a later game day reruns the affected
  checks.

The current verdict is **NO-GO** (r10). Only the decision owner can replace it, and only after reviewing the
evidence from a completed physical run. The criteria are in [GO/NO-GO decision](#gono-go-decision).

### What evidence is

**Evidence** is a written, timestamped record that lets someone who was not in the room check the result later:
which check, who, which device and browser, what was expected, what actually happened, and a cropped screenshot
where it matters. Evidence is **private and redacted**: it never contains passwords, sign-in codes, cookies,
invite links, tokens, environment files, database addresses, campaign IDs beyond a short prefix, character JSON,
or private notes. It lives in a private location you choose (`<EVIDENCE_LOCATION>`), never in Git.

### Why nobody changes the host during play

The Oracle host cannot be replaced: hundreds of attempts to obtain another machine of this type failed. During
play, real people are writing real data. Restarting services, editing configuration, running database commands or
redeploying mid-session could lose that data, invalidate the evidence (you would no longer know which version
was tested), or make recovery harder. So during play the operator only **looks** (read-only checks). If something
looks wrong, the game day **stops**, and any repair follows the incident and rollback runbooks with separate,
explicit approval. See [During play: no host changes](#during-play-no-host-changes).

## Day-of quick start

Times are estimates for planning; adjust them to your table.

### The day before

1. Decide the items in [People, devices and decisions to make](#people-devices-and-decisions-to-make) and write
   them in your private worksheet (copy the [template](#evidence-worksheet-template)).
2. Confirm the date `<DATE>` is before the restore-drill credit expires (**next drill due by 2027-01-08**). If it
   is not, run and credit a drill first; see [Preflight](#preflight-read-only-checks-before-anyone-is-invited).
3. Run the [preflight](#preflight-read-only-checks-before-anyone-is-invited) once as a dress rehearsal, so
   surprises happen the day before rather than with players waiting.
4. Make sure the DM account can sign in, and send each player the sign-in page address only (not invites yet).
5. Ask participants to update their browsers, charge devices, and prepare one separate browser profile each for
   the game day.

### The morning of

1. Operator runs the full [preflight](#preflight-read-only-checks-before-anyone-is-invited) and records the
   results. **Any stop condition means no invitations today.**
2. Open `https://<HUB_PUBLIC_DOMAIN>/api/meta` and confirm the capabilities in
   [What is deployed today](#what-is-deployed-today).
3. Every participant **hard-reloads** the Hub and Character Sheet tabs (or opens fresh tabs). An old tab from
   before r18 speaks an older protocol and will be refused with a "reload" message for the newest features.
4. Brief the participants on [Evidence rules](#evidence-rules) and the
   [out-of-scope list](#what-is-out-of-scope-do-not-report-these-as-bugs) (five minutes).

### Session timeline (about 4 hours with breaks)

| Block | Approx. time | Scenarios |
|---|---|---|
| 1. Accounts and campaigns | 30 min | [GD-01](#gd-01--real-sign-in-and-separate-sessions), [GD-02](#gd-02--two-campaigns-and-invitations), [GD-03](#gd-03--role-and-permission-boundaries), [GD-19](#gd-19--sign-in-provider-labels-gd-find-002) |
| 2. Characters, content and privacy | 45 min | [GD-04](#gd-04--bringing-characters-in-and-multi-device-sync), [GD-05](#gd-05--campaign-rules-homebrew-and-local-mode-isolation), [GD-06](#gd-06--dm-visibility-and-player-privacy) |
| Break + operator check | 10 min | [Operator observation](#operator-observation-during-the-run) |
| 3. Economy | 45 min | [GD-07](#gd-07--xp-and-item-awards), [GD-08](#gd-08--shared-inventory-and-transfers), [GD-17](#gd-17--party-stash-self-service-withdrawals-gd-find-008) |
| 4. DM tools and rules | 40 min | [GD-16](#gd-16--dm-counters-gd-find-010-counter-pack), [GD-18](#gd-18--campaign-rules-policy-and-peer-targeting) |
| Break + operator check | 10 min | [Operator observation](#operator-observation-during-the-run) |
| 5. Healing and targeting | 30 min | [GD-09](#gd-09--cross-character-cure-wounds), [GD-20](#gd-20--healing-word-mass-healing-word-and-lay-on-hands-gd-find-016) (only in an enrolled campaign) |
| 6. Resilience | 40 min | [GD-10](#gd-10--roll-history-and-visibility) to [GD-14](#gd-14--logout-revocation-and-expiry); [GD-15](#gd-15--mobile-and-desktop-usability) is checked throughout |

If time runs short, finish the current scenario, then skip to wrap-up. Record skipped checks as **not run**;
never mark them as passed.

### Wrap-up (30 min)

1. Operator repeats the read-only checks and records them.
2. Recorder fills the [retest matrix](#game-day-finding-retest-matrix) column and the defect list.
3. Five-minute participant feedback: what was confusing, what felt slow, what felt unsafe.
4. Decision owner records [GO or NO-GO](#gono-go-decision) (this may be done later, after reviewing evidence).
5. [Cleanup](#cleanup) and [feed findings back](#feeding-findings-back-into-the-backlog).

## People, devices and decisions to make

| Role | Person | Minimum devices | Responsibility |
|---|---|---|---|
| Operator | `<OPERATOR>` | terminal with SSH access to the host, plus a browser | runs read-only checks before, between and after blocks; never mutates the host during play |
| DM | `<DM>` | desktop or laptop (`<DEVICE_DM>`) | owns both campaigns, controls rules and homebrew, uses DM tools, resolves transfers |
| Player A | `<PLAYER_A>` | desktop/laptop plus a second browser or phone (`<DEVICE_A1>`, `<DEVICE_A2>`) | owns the spellcasting character; performs the multi-device and concurrency checks |
| Player B | `<PLAYER_B>` | phone or tablet plus a desktop-capable browser (`<DEVICE_B1>`, `<DEVICE_B2>`) | owns the target character; verifies mobile, privacy, targeting and reconnect behaviour |
| Recorder | `<RECORDER>` (may be the operator) | any | records results, screenshots, defects |
| Decision owner | `<DECISION_OWNER>` | — | records the final GO/NO-GO |

The true minimum is three people: the DM can also act as operator and recorder while play is paused between
blocks.

Decisions to record in the worksheet before the day:

- `<DATE>` and start time (UTC as well as local time).
- `<HUB_PUBLIC_DOMAIN>` — the Hub address participants use.
- `<EVIDENCE_LOCATION>` — the private place where the worksheet and screenshots will be stored.
- `<CAMPAIGN_A_NAME>` / `<CAMPAIGN_B_NAME>` — defaults below are fine.
- `<TARGETING_CAMPAIGN_DECISION>` — healing/targeting checks (GD-09, GD-20) only work in a campaign the operator
  has already enrolled; see [Test data](#test-data-and-campaign-layout). Choose one:
  1. run GD-09/GD-20 inside the already-enrolled campaign(s), or
  2. mark GD-09/GD-20 **blocked (out of scope)** for this run, or
  3. enrol a new campaign **beforehand** through a separately approved release (not on game day).
- Which sign-in provider(s) each participant uses (do not record account names).

Use separate browser profiles for each person. Private/incognito windows are acceptable if they keep cookies for
the whole scenario. Turn off password sharing and screen sharing during sign-in or invite steps.

## What is deployed today

These are the repository's records as of 2026-12-07. **Verify on the host; do not rely on this table.**

| Item | Recorded value |
|---|---|
| Release | annotated tag `hub-staging-2026-12-04-r19` (tag object `5235295629b93f10af31e5570f7ba009c2d1b97e`) at commit `fcad68d86ba027e0b7e411080809d4ba4daa7dfe` |
| Deployed | 2026-12-04 (evidence `20261204T134532Z-hub-staging-2026-12-04-r19-470361`); DM typed actions enabled 2026-12-05 by a same-tag redeploy (evidence `20261205T172932Z-hub-staging-2026-12-04-r19-987473`) |
| Realtime protocol | 7 |
| Database migrations | `0001`–`0016` |
| Qualified fallback | C, `hub-fallback-2026-11-30`, bound; no fallback active |
| Rollback target | r18 `hub-staging-2026-11-30-r18` (application-only; see [Stop and escalate](#stop-and-escalate) for the switch caveat) |
| Latest credited restore drill | `20261204T101555Z-5cc4d2`; next drill due by **2027-01-08** |
| Private-launch verdict | **NO-GO** (r10) |

Capabilities `/api/meta` should list (source: `server/src/app.js` and [operations](../operations.md)):

| Capability | Expected | What it means for testers |
|---|---|---|
| `character.roll_history.v1` | listed | Roll History on the Character Sheet |
| `item_award.party_stash.v1` | listed | DM item awards and the party stash |
| `character.named_modifier_actions.v2` | listed | DM custom modifiers, temporary-HP grant, curated effects |
| `auth.provider_registry.v1` | listed | sign-in provider list |
| `campaign.active_context.v1` | listed | campaign rules/content context on the Sheet |
| `campaign.rules_policy.v1` | listed | the **Campaign rules library** ([operations](../operations.md#campaign-rules-policy-switch)) |
| `party_stash.self_service_withdraw.v1` | listed | DMs may opt in to self-service stash withdrawals ([operations](../operations.md#party-stash-self-service-withdraw-switch)) |
| `character.dm_typed_actions.v1` | listed | the DM **Counters** group ([operations](../operations.md#dm-typed-actions-switch)) |
| `auth.invite_admission.v1` | **not** listed | invite-based account admission stays off |
| `account.entitlements.v1` | **not** listed | account entitlements stay off |
| `account.identity_linking.v1` | **not** listed | linking a second sign-in provider stays off |

If a capability marked "listed" is missing, or one marked "not listed" is present, stop: the deployment is not the
one this runbook was written for.

## What is out of scope (do not report these as bugs)

Tell participants: "If something on this list is missing, that is expected. Note it as feedback if you like, but
it is not a defect today."

**Not built yet (no code to test):**

- The rest of GD-FIND-010: editing an existing item through the full item editor, resistances/immunities/
  vulnerabilities, suppressing innate defenses, ability-score damage, disease *mechanics* (only disease markers
  exist), effect timers/durations (curated effects such as Bless stay until the DM removes them), and spell-list
  editing (excluded by decision).
- Automated monster/NPC actions.
- Simultaneous co-editing of one character; one device edits at a time by design.
- Offline editing; an offline device shows a cached, read-only copy.
- Public registration, self-service account recovery, billing.

**Built, but switched off in production (expected to be absent):**

- Invite-based account admission, account entitlements and identity linking (the three "not listed"
  capabilities above).
- Multi-target healing operations (Healing Word, Mass Healing Word, Lay on Hands on other characters) everywhere
  except the one enrolled campaign (`0c149cf8…`) — operator allowlist `HUB_MULTI_TARGET_OPERATIONS_CAMPAIGN_IDS`.
- Cross-character Cure Wounds everywhere except exactly enrolled campaigns — operator allowlist
  `HUB_PEER_SOURCE_COSTS_CAMPAIGN_IDS` plus an active rules version ([peer source-cost rollout](peer-source-cost-rollout.md)).
- More than one BFF replica.

**Built and switched on, but off per campaign until the DM opts in:**

- Self-service stash withdrawals (each campaign starts with DM-approved **Request** only). GD-17 tests the opt-in.
- Sign-in provider labels (each member opts in; hidden by default). GD-19 tests it.

**Expected wording quirks:** the server allows Healing Word / Mass Healing Word / Lay on Hands requests to wait up
to 10 minutes for owners to respond; proposals expire after 24 hours. Natural session expiry cannot be observed in
a 4-hour session and is covered by automated tests only.

## Preflight: read-only checks before anyone is invited

The operator runs these on the morning of the game day (and ideally the day before). Every command here only
**reads**. Do not run anything else on the host. In particular, `deploy/hub/release.sh --dry-run` is **not**
read-only on the shared host and is not part of this preflight.

### 1. Host health (on the Oracle host)

From [Oracle host operations §6](oracle-operations.md#6-daily-and-release-checks). Connect over SSH as usual,
then:

```bash
cd /home/ubuntu/ThelemarTools
systemctl --failed
systemctl list-timers 'thelemar-hub-*' --all
journalctl -u thelemar-hub-monitor.service --since '24 hours ago' --no-pager
ls -lh .hub-backups/ | tail
docker compose --env-file .env.hub \
  -f compose.hub.yml -f compose.hub.public.yml ps
curl -fsS "https://${HUB_PUBLIC_DOMAIN}/api/ready"
```

How to read the output:

| Command | Pass looks like | Stop if |
|---|---|---|
| `systemctl --failed` | `0 loaded units listed` | any `thelemar-hub-*` unit is listed |
| `systemctl list-timers …` | backup (02:15 UTC), maintenance (01:15 UTC) and monitor (every 5 min) timers all have a next and a recent last run | a timer is missing or has not run in the last day |
| `journalctl … monitor` | recent lines `Campaign Hub host checks passed.` | any `Campaign Hub host check failed: …` in the last hours that is not explained and resolved |
| `ls -lh .hub-backups/` | the newest archive is from today's 02:15 UTC run (or release time) | newest archive older than 30 hours |
| `docker compose … ps` | the long-running Hub services (`db`, `bff`, `static`, `edge`) up, and healthy where a health status is shown; one-shot jobs (migrate, roles, backup, maintenance) are normally not listed | a service is restarting, unhealthy, missing, or a non-Hub service appears |
| `curl … /api/ready` | a successful readiness response | an error or timeout |

If `HUB_PUBLIC_DOMAIN` is not set in your shell, type the Hub's domain in its place. Do **not** `cat`, `grep` or
print `.env.hub`; it contains secrets.

Do **not** run `deploy/hub/monitor-host.sh` by hand: it reports to external heartbeat/alert services. Its
journal (above) already tells you what it checked every five minutes: disk below 85%, at least 10% memory free,
TLS certificate valid for more than 14 days, the outbox (realtime delivery queue) oldest item no older than 60
seconds with zero failed items and zero dispatcher errors, maintenance and backup no older than 30 hours, and the
last restore drill no older than 35 days.

### 2. Off-machine backup copy

On the second trusted computer (not the host), the scheduled
[off-machine pull](oracle-operations.md#4-pull-an-off-machine-copy) (`./deploy/hub/pull-backups.sh`) prints the
newest archive's SHA-256 and refuses a collection older than 30 hours. Confirm its latest run succeeded today and
that the newest archive's filename and size match the newest file in the host's `ls -lh .hub-backups/` output.
There is no single checked-in command that compares the two hashes; if you need a hash match, follow
[backup and restore](backup-restore.md). This closes GD-FIND-001 for the day.

### 3. Restore-drill credit

Confirm `<DATE>` is **before 2027-01-08** (35 days after the latest credited drill `20261204T101555Z-5cc4d2`). The
monitor also fails once the drill is older than 35 days. If the date is later, schedule and credit a drill first
through [backup and restore](backup-restore.md); do not run a drill on game day.

### 4. Release identity and fallback

There is no game-day-specific command for this. The read-only pattern below is the one
[backup and restore — capture the r15.2 image IDs](backup-restore.md#capture-the-r152-image-ids-read-only) uses,
with the r19 release and the fallback fields substituted. It prints only chosen fields of the private release
record, never secrets. (Do not use `git describe` on the host checkout for this: the checkout holds the release
*engine*, which is not necessarily the deployed tag.)

```bash
ls -d "$HOME"/.local/state/thelemar-hub/releases/*-hub-staging-2026-12-04-r19-*
# several directories exist (dry runs and the two live runs); pick the newest one whose
# state says status=succeeded and dry_run=false (expected ...-20261205T172932Z-...-987473)
release_dir="<that directory>"
awk -F '\t' '$1 ~ /^(status|dry_run|requested_tag|target_sha|deployed_(bff|static)_image_id)$/ ||
  $1 ~ /^recovery_fallback_(source_tag|dm_typed_actions|stash_withdraw|rules_policy)$/' "$release_dir/state.tsv"
for svc in bff static; do
  docker ps --filter label=com.docker.compose.project=thelemartools-hub \
    --filter "label=com.docker.compose.service=$svc" --format '{{.ID}}' | xargs docker inspect --format '{{.Image}}'
done
```

Accept only if `status=succeeded`, `dry_run=false`, `requested_tag=hub-staging-2026-12-04-r19`,
`target_sha=fcad68d86ba027e0b7e411080809d4ba4daa7dfe`, the running `bff` and `static` images equal
`deployed_bff_image_id` and `deployed_static_image_id`, and `recovery_fallback_source_tag=hub-fallback-2026-11-30`
(fallback C bound; the `recovery_fallback_*` switch rows show which switch values the fallback would restore). If
the fallback rows are absent, record "not recorded" and ask the maintainer to confirm fallback C before inviting
anyone. Record those values in the worksheet. Anything else, or any doubt, is a stop: ask the
maintainer; do not "fix" it.

### 5. Capabilities

Open `https://<HUB_PUBLIC_DOMAIN>/api/meta` in a browser (it is public and contains no secrets). No checked-in
command exists for this; reading it in the browser is the intended check. Compare `protocolVersion` (`7`) and
`capabilities` with the table in [What is deployed today](#what-is-deployed-today).

### 6. Participants and defects

- Confirm no unresolved P0/P1 defect is open in the [backlog](../game-day-backlog.md) other than the ones this run
  retests (GD-FIND-014 is P1 by history and is retested here).
- Confirm every participant can load `https://<HUB_PUBLIC_DOMAIN>` while signed out.

### Preflight stop conditions

From [Oracle host operations — stop conditions](oracle-operations.md#stop-conditions). **Do not invite players
if:**

- the newest backup (host or off-machine) is older than 30 hours;
- no restore drill was credited within 35 days;
- disk, memory, TLS, readiness or WebSocket checks fail;
- the outbox, maintenance or dispatcher show problems;
- the previous release tag or recovery point is not recorded;
- the release identity or capabilities differ from [What is deployed today](#what-is-deployed-today).

## During play: no host changes

From the first invitation until cleanup, the host is **read-only**:

- no restarts, redeploys, `release.sh` runs (including `--dry-run`), Compose commands other than `ps`, Docker
  prune/remove, configuration or `.env.hub` edits, allowlist changes, database queries or edits, or migrations;
- no "quick fixes", even if the cause looks obvious;
- no tailing of participant payloads or dumping database rows.

The operator may repeat the read-only commands from the preflight and watch aggregate signals (see
[Operator observation](#operator-observation-during-the-run)). Anything else means the game day stops first.

## Stop and escalate

Stop the game day **immediately** for:

- any P0 or P1 (see [severity](#defect-severity-and-triage));
- doubt about campaign isolation, or any private-field leak;
- lost or duplicated items, currency, XP, spell slots, hit dice, or HP;
- repeated, unexplained stale state;
- readiness failure, database errors, failed outbox items, or a Hub container restarting or being replaced;
- a monitor failure or a stale backup.

What to do:

1. The operator says "stop". Participants stop writing, leave affected pages open just long enough to take a
   cropped screenshot, and note the time.
2. Record what happened in the worksheet (no secrets, no character bodies).
3. Follow [incident response](incident.md): declare, contain, assess. Any change to the host, Oracle, GitHub or
   configuration needs its own explicit approval.
4. If a rollback is considered, follow [rollback](rollback.md). Read these caveats first:
   - r19 added no migration, so the rollback target is **r18** (`hub-staging-2026-11-30-r18`), application-only
     ([application-only rollback](rollback.md#application-only-rollback)).
   - **r18's release engine refuses `.env.hub` `HUB_DM_TYPED_ACTIONS_ENABLED=true`.** Before any dry run, release
     or redeploy using r18's engine, that line must be reset to `false` or removed (a separately approved
     configuration edit). Keep `HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED=true` and
     `HUB_CAMPAIGN_RULES_POLICY_ENABLED=true`. See [operations](../operations.md#dm-typed-actions-switch).
   - r15.2 and every protocol-6 build must **never** run against this database (schema `0015` or later). Recovery
     beyond r18 means the qualified fallback C
     ([r18 recovery decision](rollback.md#r18-recovery-decision-forward-fix-only),
     [qualified fallback switches](rollback.md#qualified-fallback-switches-c-vs-b)).
   - Rolling back does not restore an old `.env.hub`. Recheck `/api/meta` afterwards.
5. Never improvise SQL, reverse a migration, restore over the live database, run Compose `down`, prune Docker, or
   move or delete release tags.

## Test data and campaign layout

Use synthetic data only. Do not upload real private notes, personal information, or an irreplaceable character.

- **Campaign A:** `<CAMPAIGN_A_NAME>` (default `Game Day - Red Sails`) — DM owner; Player A and Player B players.
- **Campaign B:** `<CAMPAIGN_B_NAME>` (default `Game Day - Blue Lantern`) — DM owner; Player A player; Player B
  **no membership**.
- **Aster** (Player A): can cast PHB or XPHB **Cure Wounds**, has at least two 1st-level spell slots, a class
  resource with limited uses (for example Second Wind or Channel Divinity), at least one ordinary inventory item,
  and hit dice. A Warlock multiclass or second character is useful for pact-slot counters (GD-16) but optional.
- **Bryn** (Player B): enough maximum HP to show healing, a deliberately restrictive sharing profile.
- One harmless campaign-only homebrew entry and one distinctive rule setting, with no personal information.

The two-campaign layout makes privacy visible: Player A switches between campaigns, Player B must never discover
Campaign B, and Campaign A rules/homebrew must not leak into Campaign B or local mode.

**Targeting campaigns.** Cross-character healing works only in campaigns the operator has enrolled by exact ID:
Cure Wounds through `HUB_PEER_SOURCE_COSTS_CAMPAIGN_IDS` (a campaign was enrolled for the R11e canary) and Healing
Word / Mass Healing Word / Lay on Hands through `HUB_MULTI_TARGET_OPERATIONS_CAMPAIGN_IDS` (only `0c149cf8…`).
Fresh Campaign A and B are **not** enrolled, so GD-09 and GD-20 must follow `<TARGETING_CAMPAIGN_DECISION>`.
Enrolling a campaign is a separately approved operator release and never happens on game day. Campaign B must stay
unenrolled either way.

## Evidence rules

Create one private worksheet from the [template](#evidence-worksheet-template) before starting. For every check
record:

- check ID, UTC start/end time, participant, device and browser;
- **pass**, **fail**, **blocked** (could not run because of a dependency), or **not run**;
- expected result and a one-sentence actual result;
- a cropped screenshot or short screen recording when visual or realtime behaviour matters;
- a request correlation ID only when troubleshooting needs it;
- a defect ID and severity for every unexpected result.

Never record: sign-in codes, cookies, invite links or tokens, passwords, provider account names or IDs, monitor
URLs, `.env.hub` contents, database connection strings, full API responses, character JSON, or private notes.
Crop screenshots to the relevant control and review them before sharing. Shorten campaign or character IDs to a
prefix such as `0c149cf8…`.

## Scenario sequence

Run the checks in order within each block. Do not skip ahead after a stop condition. Each scenario lists **who**
does what, the **expected** result, what counts as **FAIL**, and what **evidence** to keep. Before block 1, every
participant hard-reloads their Hub and Sheet tabs.

### GD-01 — real sign-in and separate sessions

**Who:** DM, Player A, Player B, each on their own device/profile.

1. Each person signs in through the sign-in page with their own account.
2. Each confirms the Hub shows only their own account/session.
3. Refresh each page once.

**Expected:** everyone stays signed in after refresh; no one sees another person's account data; the operator
sees no spike of sign-in errors.
**FAIL:** a session shows another person's data, or a refresh signs someone out unexpectedly.
**Evidence:** pass/fail per person, device/browser, sign-in provider type (not the account name).

### GD-02 — two campaigns and invitations

**Who:** DM creates; Player A and Player B redeem.

1. DM creates Campaign A and Campaign B (or confirms prepared ones).
2. DM creates invites: Player A to both campaigns, Player B to Campaign A only.
3. Each player redeems only their own link.
4. Try to reuse one consumed link; revoke an unused replacement invite and try it.

**Expected:** memberships appear once; consumed and revoked links fail with a clear message; Player B cannot list,
open or infer Campaign B.
**FAIL:** a duplicate membership, a reused/revoked link that works, or any sign of Campaign B for Player B.
**Evidence:** result per step; never paste the invite links.

### GD-03 — role and permission boundaries

**Who:** Player A and Player B try; DM confirms.

1. Each player opens Campaign A and looks for DM-only controls (the **Apply an effect** form under
   **Campaign actions → At-the-table actions**, XP/item grants, role changes, the **Campaign rules library**).
2. Each player tries one DM-only action by any visible route.
3. DM opens the same controls.

**Expected:** players do not see DM-only controls (the campaign page hides the effect form and DM grants for
players; the rules section shows "Your Dungeon Master manages campaign rules."); any attempt fails without
revealing hidden data; the DM's controls work.
**FAIL:** a player can apply a DM effect, change roles, or publish rules.
**Evidence:** screenshot of the player's campaign page and the DM's, cropped to the controls.

### GD-04 — bringing characters in and multi-device sync

Retests GD-FIND-004 and GD-FIND-015.

**Who:** Player A (two devices), Player B.

1. Player A, in Campaign A, uses **Create character in this campaign** to build Aster directly in the campaign.
   Confirm the Sheet announces a labelled one-time local backup and the campaign copy opens.
2. Player B creates Bryn locally first, then in Campaign A opens **Bring an existing character** and uses **Add
   cloud copy**. The local original must stay separate.
3. Under **Bring an existing character**, confirm the separate explicit-local routes (create a local character,
   open a local sheet, import character JSON) are offered and that using one does not change any campaign
   character.
4. Each player tries to bring in one previously exported character JSON that uses only official or site-served
   content (GD-FIND-015 retest; if possible, one of the builds that failed at r13).
5. Open Aster on Player A's second device. Change one safe field on device 1, save, and watch device 2. Refresh
   both.

**Expected:** characters arrive once; local originals are unchanged; device 2 receives the change; official and
site-served content imports succeed. If an import is refused, the message names the blocking content and points
to the **Campaign content** panel — that is correct behaviour for personal homebrew the campaign lacks.
**FAIL:** a duplicate character; a local original altered; a generic refusal that names nothing; a refusal for
content that is official or site-served.
**Evidence:** result per route; for any refusal, the visible message text (not the character file).

### GD-05 — campaign rules, homebrew and local-mode isolation

Retests GD-FIND-011 and part of GD-FIND-014.

**Who:** DM, Player A.

1. DM opens **Campaign content** in Campaign A. Confirm it shows what is always available (official books and
   site-served homebrew) and the campaign's active homebrew. DM uses **Add homebrew from my browser**, reviews the
   picker (source names and entity counts), and publishes one harmless entry.
2. DM changes one distinctive rule in the **Campaign rules library** (see GD-18 for the flow).
3. Player A confirms both are visible in Campaign A, then opens Campaign B and a local Character Sheet.
4. From an open Campaign A character, use the visible Local-mode route. Refresh that local page, open it in a new
   tab, then use the visible return action to reopen the same Campaign A character. Use browser Back and Forward
   once each.
5. Switch between A, B and local mode several times.

**Expected:** Campaign A content applies only in A; B keeps its own; local mode uses personal content only; the
label and character selector always say Local or Campaign; returning reopens the same character and revision;
local edits never change the campaign character; no edit lease is taken just by viewing.
**FAIL:** homebrew/rules leaking across campaigns or into local mode; returning opens a different character or an
older revision; a campaign character changes without an edit.
**Evidence:** screenshots of the authority label in each mode; for GD-FIND-014, note whether the browser restored
the page from its back/forward cache (if you can tell) and whether any "editing" indicator appeared.

### GD-06 — DM visibility and player privacy

Retests GD-FIND-003 and GD-FIND-005.

**Who:** Player B sets sharing; DM and Player A observe.

1. Player B opens Bryn's sharing controls. Use **Basic sharing** to pick a restrictive preset, then open
   **Advanced field overrides** and replace one field and hide another. Close and reopen the disclosures with the
   keyboard. Confirm **Saved player preview** does not change until **Save sharing settings** succeeds.
2. DM opens Bryn from Campaign A.
3. Player A expands Bryn's **View shared profile** row. While it is open, Player B makes an ordinary roll so the
   roster refreshes.
4. Player B edits the hidden field and saves.

**Expected:** Player B sees the true values; DM sees the authorized view; Player A sees only the shared projection,
read-only, and cannot tell whether a value was replaced. Player A's open **View shared profile** stays open and
focused when the roster refreshes (GD-FIND-003). Draft values and open state survive close/reopen (GD-FIND-005).
Nothing hidden appears in activity, targeting lists, or the Party Tracker.
**FAIL:** a hidden value visible to Player A anywhere; the disclosure collapsing on an ordinary refresh; the saved
preview changing before Save.
**Evidence:** cropped screenshots of Player A's view before and after; the result of each sub-check.

### GD-07 — XP and item awards

**Who:** DM grants; Player A and Player B observe.

1. DM grants a small XP amount to Aster.
2. DM awards a known catalog item, such as `Longsword|PHB`, to Aster and Bryn.
3. Player A changes an unrelated field before the award arrives.
4. Both players refresh.

**Expected:** XP and each item apply exactly once; the unrelated change is kept; source and quantity are correct;
activity is readable.
**FAIL:** a missing or duplicated award; the unrelated change lost.
**Evidence:** before/after counts (numbers only).

### GD-08 — shared inventory and transfers

Retests GD-FIND-006, GD-FIND-007 and GD-FIND-009. Campaign A's stash self-service opt-in must be **Off** for this
scenario (the default).

**Who:** Player A, Player B, DM.

1. Record Aster's and the **Party Stash**'s relevant item and currency counts.
2. Player A uses **Share** on an inventory item. Confirm focus moves to the Quantity field and the page says
   nothing has moved yet (GD-FIND-006). Cancel returns focus to Share. Then share one item plus a few CP/SP/GP to
   the party stash.
3. DM reviews source, item, quantities and destination, then approves.
4. Player A uses **Request** on a stash row from Aster's Sheet. Before approval, verify the stash and Aster are
   unchanged. DM approves in the Hub.
5. Player A offers an item to Bryn. Player B, **on Bryn's Sheet** (not the Hub), sees a notice near the sheet
   header with the item and source and uses the inline **Accept** (and, on a second offer, **Reject**)
   (GD-FIND-007).
6. Contention (GD-FIND-009): create two requests that together exceed a stack's remaining quantity. DM approves
   one. The losing request must be cancelled automatically as `source_insufficient`: the losing player's open
   Sheet shows that the request is no longer available, and the DM inbox clears without a manual decline.
7. Player A creates a 1 CP deposit; DM rejects it. Player A creates a 1 SP deposit and uses **Cancel** before the
   DM resolves it.
8. DM moves part of a stash stack to Bryn; it completes immediately under DM authority.
9. Use any retry or browser history to repeat one completed request.

**Expected:** every item and coin is conserved exactly; a player request reserves nothing until the DM approves;
rejected/cancelled deposits return exactly once; replay returns the existing outcome; all screens converge
without a page reload.
**FAIL:** any lost or duplicated item or coin (P1); the losing request left pending; the recipient having to visit
the Hub to accept.
**Evidence:** counts before/after each step (numbers only); screenshots of the Sheet notice and the cancelled
request notice.

### GD-09 — cross-character Cure Wounds

Retests the residual part of GD-FIND-012. **Run only in a campaign enrolled for peer source costs**, per
`<TARGETING_CAMPAIGN_DECISION>`; otherwise record **blocked (out of scope)**.

**Who:** Player A (caster), Player B (target).

1. Reduce Bryn below maximum HP with an ordinary flow (for example DM **Damage**).
2. With Aster's Sheet open, confirm the target selector is offered for Aster's exact PHB or XPHB Cure Wounds. If
   absent, reload once; if still absent, record a P2 and stop this scenario.
3. Player A targets Bryn. Before Player B responds, confirm Aster's slot is **not** spent.
4. Player B rejects once. Player A proposes again and **cancels** before Player B responds. Then propose again and
   Player B accepts.
5. Repeat with the other edition's Cure Wounds (PHB vs XPHB), using a second synthetic caster if needed.

**Expected:** reject and cancel change neither HP nor slots; acceptance spends exactly one slot and heals once;
both editions work; Bryn's private details are absent from Player A's picker.
**FAIL:** a slot spent without healing, healing without a slot, double healing, or private data in the picker.
**Evidence:** HP and slot counts before/after (numbers only). Natural 24-hour expiry is automated-only; record it
as not observed.

### GD-10 — roll history and visibility

Retests GD-FIND-013.

**Who:** Player A, Player B, DM.

1. Player A sets Roll History to **Everyone in the campaign** and makes a roll.
2. Player B sets **Only me and DMs** and makes a different roll.
3. Everyone checks recent activity, then refreshes or reconnects once.
4. Player A opens Aster on the second device and checks that Roll History shows the same recent rolls.

**Expected:** everyone sees Player A's roll; only Player B and the DM see Player B's; Roll History shows the owner's
latest rolls on both devices and after reload, without taking an edit lease; no duplicates after reconnect.
**FAIL:** Player A sees Player B's private roll; duplicates; internal IDs or raw data shown.
**Evidence:** cropped screenshots of each person's activity list.

### GD-11 — simultaneous editing and stale-writer protection

Retests part of GD-FIND-014.

**Who:** Player A (two devices).

1. Open Aster on both devices.
2. Start editing on device 1 and save a change.
3. Try an overlapping edit on device 2; use the offered takeover/recovery flow.
4. Open Aster in a **fresh** tab on device 1 without editing; check that it does not take the edit lease.

**Expected:** one device writes at a time; the other is fenced and told why; no silent overwrite; viewing alone
never takes the lease.
**FAIL:** both devices write; an edit silently disappears; a fresh view tab takes the lease.
**Evidence:** screenshot of the fenced device's message; result of step 4.

### GD-12 — reconnect and network loss

Retests the offline part of GD-FIND-014.

**Who:** Player B, DM; Player A for the two-device variant.

1. On Player B's device, turn off the network without closing the page.
2. Observe the offline/reconnecting state; try to save a change.
3. While Player B is offline, the DM changes Bryn (for example a small **Damage**).
4. Restore the network and wait for reconnect.
5. Two-device variant: Player A takes device 2 offline with Aster open, makes no edit, changes something on
   device 1, then reconnects device 2.

**Expected:** offline saves do not pretend to succeed; the page shows that it is stale/read-only; reconnect loads
the server's state without duplicates; the live indicator returns.
**FAIL:** an offline edit reported as saved; a reconnected device overwriting newer server data; divergence that
does not resolve after reconnect.
**Evidence:** screenshots of the offline and reconnected states; HP before/after.

### GD-13 — campaign isolation

**Who:** Player A (A and B in separate profiles), DM, Player B.

1. Player A opens Campaign A and Campaign B side by side.
2. DM changes a rule, a stash entry and a character in Campaign A.
3. Player B navigates directly to a copied Campaign B address.

**Expected:** Campaign B receives nothing from A; Player B gets a refusal that reveals nothing.
**FAIL:** any Campaign A change visible in B; Player B sees Campaign B's name or members.
**Evidence:** screenshot of Player B's refusal.

### GD-14 — logout, revocation and expiry

**Who:** Player A, Player B.

1. Player B signs out with a campaign page open, then uses Back and refresh.
2. Player A opens a second session and revokes it from the first device.
3. Observe the revoked device's open page and a later navigation.
4. Do **not** shorten the session lifetime or edit anything to force natural expiry.

**Expected:** sign-out and revocation clear private screens and close live updates; cached pages cannot recover
private data; later requests need sign-in. Natural expiry is recorded as covered by automated tests only.
**FAIL:** private data visible after sign-out or revocation.
**Evidence:** cropped screenshots after Back/refresh.

### GD-15 — mobile and desktop usability

**Who:** everyone, throughout the day.

On at least one phone and one desktop, check the core path: Hub list, campaign overview, opening a character, an
incoming action notice, the party stash, recent activity, and sign-out.

**Expected:** controls are reachable and labelled; tap targets are comfortable; keyboard focus is visible on
desktop; nothing needs horizontal scrolling; status and error text does not rely on colour alone.
**FAIL:** a task that cannot be completed on one form factor (P2); cosmetic issues are P3.
**Evidence:** cropped screenshots of anything awkward.

### GD-16 — DM Counters (GD-FIND-010 counter pack)

This is the **outstanding physical DM acceptance** of the r19 Counters UI. Behaviour is taken from
`campaign.html`, `js/hub/hub-page.js`, `js/hub/hub-character-view.js`, `js/hub/hub-effect-presentation.js`,
`js/hub/hub-semantic-operations.js`, [ADR 0023](../adr/0023-typed-named-modifier-operations.md) and
`test/e2e/hub/dm-counter-actions.spec.ts`.

**Where it lives.** On the campaign page, open **Campaign actions** → **At-the-table actions** → **Apply an
effect**. Choose a **Target** character, then an **Effect**. The **Counters** group in the Effect list appears only
for a DM or co-DM, and only because `/api/meta` lists `character.dm_typed_actions.v1`. There is no per-campaign
opt-in. A **Counter** section then shows the fields, and **Apply effect** submits. There is no consent step: the
change applies immediately and the owner is notified.

**Who:** DM applies on the DM's device; Player A keeps Aster's Character Sheet open on `<DEVICE_A1>`; Player B
watches from Bryn's Sheet (peers get no notice).

**Before you start:** Player A notes Aster's temporary HP, inspiration, exhaustion, one limited-use resource,
hit dice and death saves (numbers only).

| # | Effect (exact label) | DM enters | DM status message | Owner's Sheet notice | Also check |
|---|---|---|---|---|---|
| C1 | **Set temporary hit points** | "Temporary hit points (replaces any amount; 0 clears)": `7` | `Temporary hit points set to 7.` | `Temporary hit points set to 7 by the DM.` | Sheet shows temp HP 7. Repeat with `3`: replaces (not keep-larger). Repeat with `0`: "Temporary hit points cleared." / "…cleared by the DM." |
| C2 | **Give or remove inspiration** | Inspiration: **Give inspiration** | `Inspiration given.` | `Inspiration granted by the DM.` | Apply **Give** again: DM sees `No change: the character was already at that value.`, owner sees `Campaign update applied; your inspiration was already set.` Then **Remove inspiration**. |
| C3 | **Adjust exhaustion** | "Exhaustion change (negative removes levels)": `1`, later `-1` | `Exhaustion adjusted.` | `Exhaustion increased by 1 by the DM.` / `…reduced by 1…` | Level stops at the campaign's maximum (6 under 2014/2024 rules; 10 under Thelemar exhaustion). `0` is refused. |
| C4 | **Spend resource uses** | "Feature resource or charged item": pick one (shown as "Name (current/max)"); "Uses to spend": `1` | `Resource uses spent.` | `1 resource use spent by the DM.` | Try spending more than remain: DM sees `The character does not have enough of that to spend. Nothing was applied.` and nothing changes. |
| C5 | **Restore resource uses** | same resource; "Uses to restore": `1` | `Resource uses restored.` | `1 resource use restored by the DM.` | Restoring past the maximum stops at the maximum. |
| C6 | **Spend pact slots** | "Pact slots to spend": `1` (needs a Warlock; otherwise record **not run**) | `Pact slots spent.` | `1 pact slot spent by the DM.` | Overspend refused as in C4. |
| C7 | **Restore pact slots** | "Pact slots to restore": `1` | `Pact slots restored.` | `1 pact slot restored by the DM.` | Stops at maximum. |
| C8 | **Spend hit dice** | "Hit die": pick the size (shown "d8 (current/max)"); "Hit dice to spend": `1` | `Hit dice spent.` | `1 d8 hit die spent by the DM.` (size matches) | **HP does not change**: spending hit dice never heals. |
| C9 | **Restore hit dice** | same die; "Hit dice to restore": `1` | `Hit dice restored.` | `1 d8 hit die restored by the DM.` | Stops at maximum. |
| C10 | **Set death saves** | "Death-save successes": `1`, "Death-save failures": `2` | `Death saves set.` | `Death saves set to 1 success and 2 failures by the DM.` | Sheet shows 1 and 2. Then reset to 0/0. |

Plural wording changes with the amount (for example "2 resource uses"). Where this table quotes a field label, it
is the label in the code; if the screen differs, record what you see as a P3 wording note, not a failure.

**Additional checks:**

1. **Unsaved edits.** Player A starts editing an unrelated field on Aster (do not save). DM applies C1. Expected:
   the Sheet applies the DM's change and keeps Player A's unsaved edit (it "rebases").
2. **Validation.** DM enters an out-of-range value, for example temporary HP `201` or hit dice `21`. Expected: a
   clear message such as `Enter a whole number of temporary hit points from 0 to 200; 0 clears them.` and nothing
   is sent.
3. **Players cannot see Counters.** Player A and Player B confirm they have no **Apply an effect** form at all.
4. **Peers get nothing.** Player B sees no notice about Aster's counters.
5. **Stale tab.** If anyone kept a tab open from before r18, it may show a "reload" message (HTTP 426
   `PROTOCOL_UPDATE_REQUIRED` or a socket close 4001) when it touches these changes. That is expected; reload it.
   See [deploy-promote](deploy-promote.md#protocol-6-clients-against-a-protocol-7-server).
6. **Optional, r18 effects in the same list:** **Grant temporary hit points** (keeps the larger value; owner notice
   ends "your larger temporary hit points were kept." when the existing value is larger), **Add / Update / Remove
   custom modifier**, and **Apply / Remove curated effect** (six PHB diseases as markers, Bless, Shield of Faith,
   Aid). Curated effects have no timers; the DM removes them by hand.

**Expected overall:** each counter changes exactly the named value, exactly once, on the owner's open Sheet within
seconds, with the matching notice; refusals change nothing.
**FAIL:** a value changes by the wrong amount or twice (P1 if it is a spendable resource); spending hit dice heals;
a player can use Counters (P0/P1); the owner's unsaved edit is lost (P1); a peer receives the owner's notice
(privacy, P0/P1).
**Evidence:** per row C1–C10: pass/fail, before/after numbers, cropped screenshots of the DM status and owner
notice.

### GD-17 — party stash self-service withdrawals (GD-FIND-008)

Behaviour is from [ADR 0021](../adr/0021-opted-in-self-service-stash-withdrawals.md),
`js/hub/hub-campaign-rules.js`, `js/charactersheet/charactersheet-party-inventory.js` and
`test/e2e/hub/stash-self-service-withdraw.spec.ts`. The operator switch is already on (`/api/meta` lists
`party_stash.self_service_withdraw.v1`); each campaign starts **Off**.

**Who:** DM opts in/out on the DM's device; Player A and Player B on their Sheets' **Inventory** tab → **Party
Stash**. Put a few items (at least one stack of 2+, for example Rations) and some coins in the stash first.

1. **Off (default).** Player A's **Party Stash** rows offer **Request** only (button label "Request <item> for this
   character"). Using it shows "A DM must approve before anything leaves the stash." and **Send request**.
   Expected: "Request sent"; nothing moves until the DM approves. Cancel or let the DM decline it.
2. **DM opts in.** DM opens **Campaign rules** → **Campaign rules library**, finds **Self-service stash
   withdrawals** (Support: Enforced), ticks **Allow self-service withdrawals**, checks **Before and after** shows
   "Self-service stash withdrawals" Off to On, and clicks **Activate new version**. Expected status:
   "Version N is active. …".
3. **Live update.** Without reloading, Player A's open Sheet now shows **Withdraw** next to **Request** on each row
   (button label "Withdraw <item> to this character now without DM approval"), plus **Withdraw currency**.
4. **Withdraw.** Player A withdraws 2 Rations to Aster: the composer says the table sees who withdrew what and
   does not mention DM approval; click **Withdraw now**. Expected "Transfer complete"; Aster gains exactly 2; the
   stash loses exactly 2; no DM action is needed.
5. **Activity.** DM and Player B see an activity entry like "<Player A's display name> withdrew from the party
   stash." with "2 × Rations". It does **not** name the destination character.
6. **Request still works.** Player B uses **Request** after opt-in: it remains a request that the DM must approve.
7. **Contention.** Player B sends a request for the last unit of a stack; Player A then withdraws that unit.
   Expected: Player B's request is cancelled as no longer available and the DM inbox clears. Then both players try
   to withdraw the same last unit at the same moment: one succeeds, the other is refused with nothing lost. All
   screens converge without reload.
8. **Currency.** Player A withdraws a few coins with **Withdraw currency**; amounts move exactly.
9. **DM opts out.** DM unticks the rule and activates again. Expected: **Withdraw** disappears from open Sheets
   without reload; earlier withdrawals stay done; **Request** still works.

**Expected overall:** exact conservation; withdrawals only while opted in; request semantics unchanged; activity
never reveals the destination character.
**FAIL:** any lost or duplicated item/coin (P1); Withdraw available while opted out, or to a character the player
does not own (P1); destination character revealed to peers (privacy).
**Evidence:** counts before/after each step (numbers only); cropped screenshots of the row buttons in each state
and of the activity entry.

### GD-18 — campaign rules policy and peer targeting

`campaign.rules_policy.v1` is on, so DMs use the **Campaign rules library** (the older "Publish gameplay rules"
form is hidden while the library loads correctly; if the library cannot load, the page says "Rules library
unavailable. The existing rules editor remains available; no campaign settings were changed.").

**Who:** DM; Player A and Player B observe.

1. **Read-only summary.** Everyone opens **Campaign rules**. The **Campaign policy** summary lists the active rules
   (rows show "Value · Support"). Players see "Your Dungeon Master manages campaign rules." and no editing
   controls.
2. **Browse.** DM uses **Search rules**, **Category** and **Support** (Enforced / Advisory / Planned) filters.
   Each rule row has **Support and effect details**.
3. **Change and activate.** DM changes one rule (for example **Thelemar jumping** On to Off), reviews **Before and
   after**, and clicks **Activate new version**.
   Expected: "Version N is active…"; players' open Sheets update without reload.
4. **Version history.** DM picks the earlier version in **Version history → Previous version**, reviews it, and
   uses **Activate previous version**. Expected: "Version N is active again. No historical version was modified."
5. **Peer targeting Off** (only meaningful in an enrolled campaign; otherwise check steps a and d only):
   a. DM turns **Peer targeting** ("Allow peer targeting") Off and activates. The summary shows it Off.
   b. Player A starts a Cure Wounds or Healing Word request on Bryn: it is refused as unavailable; no slot is
      spent.
   c. A request created **before** the switch, still pending, fails as unavailable when accepted/finalized,
      without spending anything.
   d. DM turns it back On: new requests work again; failed ones stay failed.

**Expected:** only DMs change rules; each activation is a new immutable version; history is never edited; peer
targeting Off never spends resources and cannot enable targeting the operator has not enabled.
**FAIL:** a player can change rules; rules from Campaign A appear in B; a resource spent by a refused request.
**Evidence:** version numbers before/after; cropped screenshots of the summary.

### GD-19 — sign-in provider labels (GD-FIND-002)

Deployed in r18 (migration `0015`, [ADR 0022](../adr/0022-member-provider-disclosure-consent.md)). Hidden by
default.

**Who:** Player A opts in; DM and Player B observe.

1. In Campaign A, Player A opens **People and invitations**, finds their own member row and ticks "Let campaign DMs
   and co-DMs see my sign-in provider labels" (explanation: "Provider names only. Hidden by default; no account
   handles, email, identifiers, or sign-in details are shared.").
2. DM refreshes **People and invitations**: Player A's row shows "Sign-in providers: …" with provider names only.
3. Player B looks at Player A's row: no provider information.
4. Player A opens Campaign B: the label is not shown there unless separately opted in.
5. Player A unticks; the DM's view no longer shows it.

**Expected:** names of providers only, DM/co-DM only, per campaign, withdrawable.
**FAIL:** any handle, email, ID or provider label visible to a player or in another campaign (privacy, P0/P1).
**Evidence:** cropped screenshots of the member row (DM view, Player B view).

### GD-20 — Healing Word, Mass Healing Word and Lay on Hands (GD-FIND-016)

**Run only in the campaign enrolled for multi-target operations (`0c149cf8…`)**, per
`<TARGETING_CAMPAIGN_DECISION>`; otherwise record **blocked (out of scope)**. Behaviour is from
[ADR 0020](../adr/0020-consented-multi-target-operations.md) and the GD-FIND-016 backlog row.

**Who:** a caster (Player A), recipients (Player B and a third character owned by the DM or Player A).

1. **Healing Word** on one other character: owner approves; HP rises once; one slot spent.
2. **Mass Healing Word** on two recipients. Only Player B approves; the other owner stays silent. The caster's
   Sheet shows a prominent "Choose recipients, then apply" prompt with an "Apply … to N selected" button as soon
   as one approval arrives. Before apply, the cast message says nothing heals and no slot is spent yet. Apply.
   Expected: the approving recipient heals once, the silent one's leg expires, one slot is spent.
3. **Lay on Hands** from a Paladin's favourites **Use**: it routes through Hub healing to another character; the
   pool decreases only when the heal applies; reload keeps the spend. The Paladin's character is not re-saved on
   every load.

**FAIL:** no HP regained after apply (the original GD-FIND-016); a slot or pool spent without healing; double
healing.
**Evidence:** HP, slots and pool before/after (numbers only).

## Game-day finding retest matrix

The [backlog](../game-day-backlog.md#prioritized-findings) holds 16 numbered findings (GD-FIND-001 to 016) and
two unnumbered review rows. (The "twenty findings" sometimes quoted are the private numbering of the earlier
2026-09-13 session, which the backlog treats as historical.) Status below reflects the backlog and
[implementation status](../implementation-status.md#current-deployment--r19-2026-12-04) as of 2026-12-07.

| Finding | Status | Retested in | Expected result (summary) |
|---|---|---|---|
| GD-FIND-001 off-machine backup freshness | resolved at r11f; recheck every operation | [Preflight §2](#2-off-machine-backup-copy) | newest host and off-machine archives match and are < 30 h old |
| GD-FIND-002 provider labels | deployed r18; opt-in, default off; physical acceptance pending | [GD-19](#gd-19--sign-in-provider-labels-gd-find-002) | provider names only, DM/co-DM only, withdrawable |
| GD-FIND-003 shared-profile disclosure closing | deployed r11f; physical recheck waived | [GD-06](#gd-06--dm-visibility-and-player-privacy) step 3 | stays open and focused on refresh |
| GD-FIND-004 character entry routes | deployed r11f + r13 (B2); physical retest open | [GD-04](#gd-04--bringing-characters-in-and-multi-device-sync) | Create in campaign + Bring an existing character work |
| GD-FIND-005 sharing controls | deployed r11f; physical retest waived | [GD-06](#gd-06--dm-visibility-and-player-privacy) step 1 | Basic / Advanced / Saved preview behave |
| GD-FIND-006 Share focus | deployed r11f; physical recheck waived | [GD-08](#gd-08--shared-inventory-and-transfers) step 2 | focus moves to Quantity; "nothing moved" announced |
| GD-FIND-007 recipient notice on Sheet | deployed r11f; physical recheck waived | [GD-08](#gd-08--shared-inventory-and-transfers) step 5 | inline Accept/Reject on the Sheet |
| GD-FIND-008 self-service withdrawals | deployed; switch on 2026-12-04; per-campaign opt-in; physical pending | [GD-17](#gd-17--party-stash-self-service-withdrawals-gd-find-008) | opt-in/out, exact conservation, minimal activity |
| GD-FIND-009 losing stash request | deployed r11f; physical recheck waived | [GD-08](#gd-08--shared-inventory-and-transfers) step 6, [GD-17](#gd-17--party-stash-self-service-withdrawals-gd-find-008) step 7 | loser auto-cancelled, DM inbox clears |
| GD-FIND-010 typed DM actions | partial: disease markers (r18) and counters (r19, enabled 2026-12-05) deployed; rest not built | [GD-16](#gd-16--dm-counters-gd-find-010-counter-pack) | each counter applies exactly once with notice |
| GD-FIND-011 campaign homebrew management | deployed r13 (A1); physical retest open | [GD-05](#gd-05--campaign-rules-homebrew-and-local-mode-isolation) step 1 | Campaign content panel and picker are clear |
| GD-FIND-012 Cure Wounds selector | partially accepted (Campaign A canary) | [GD-09](#gd-09--cross-character-cure-wounds) (enrolled campaign only) | PHB reject/cancel repeated physically |
| GD-FIND-013 Roll History | deployed r11f; physical recheck waived | [GD-10](#gd-10--roll-history-and-visibility) | audiences respected; cross-device, no lease |
| GD-FIND-014 context divergence (P1) | core route passed at R11e; BFCache, fresh-tab no-lease and offline two-device unproven | [GD-05](#gd-05--campaign-rules-homebrew-and-local-mode-isolation) step 4, [GD-11](#gd-11--simultaneous-editing-and-stale-writer-protection) step 4, [GD-12](#gd-12--reconnect-and-network-loss) step 5 | no divergence; fresh tab takes no lease |
| GD-FIND-015 import refusals | fix deployed r13; physical re-run pending | [GD-04](#gd-04--bringing-characters-in-and-multi-device-sync) step 4 | official/site content accepted; refusals name the cause |
| GD-FIND-016 HW/MHW/LoH heal nothing | fix deployed r14b (carried to r19); physical retest open | [GD-20](#gd-20--healing-word-mass-healing-word-and-lay-on-hands-gd-find-016) (enrolled campaign only) | HP applies, including MHW with one silent owner |
| Rules activation replay before role check | fixed r15; review finding, automated proof | not physically retested | — |
| Restore-drill Playwright latency races | open; operations-only | out of scope for game day | — |

The backlog's [re-entry plan](../game-day-backlog.md#release-and-re-entry-plan) also asks for a rerun of the r10
checks it names GD-R10-03/06/10 and the incomplete GD-R10-01/02/04/07/08/09/11/12. This runbook assumes those are
the r10 runs of GD-03, GD-06, GD-10, and GD-01, 02, 04, 07, 08, 09, 11, 12 respectively; confirm against the
facilitator's private r10 report.

## Operator observation during the run

Between blocks, repeat the read-only preflight commands from
[step 1](#1-host-health-on-the-oracle-host) and record aggregates only:

- readiness and the Hub containers' state and restart counts (`docker compose … ps`);
- the latest monitor journal line (`Campaign Hub host checks passed.` or the failure reason);
- backup age (`ls -lh .hub-backups/ | tail`);
- anything participants report as slow or stuck, with the UTC time.

Do not tail participant payloads, dump rows, or open `.env.hub`. Use correlation IDs from on-screen errors first.

## Defect severity and triage

| Severity | Meaning | Required action |
|---|---|---|
| **P0** | tenant/private-field leak, account takeover, secret exposure, destructive data corruption, or Hub-wide outage | stop immediately; preserve evidence; [incident response](incident.md); NO-GO |
| **P1** | lost/duplicated asset, unauthorized change, unrecoverable character/campaign state, broken sign-in for a participant, or failed recovery invariant | stop the affected scenario; NO-GO until fixed and re-run |
| **P2** | a major workflow fails but data and security are safe and a clear workaround exists | record; decide explicitly whether unaffected checks continue; default NO-GO for private launch |
| **P3** | cosmetic, wording, minor layout or low-impact usability | record with screenshot; continue if it cannot hide something worse |

Each defect needs: release, check ID, role/device/browser, short steps, expected vs actual, how often it
happens, user impact, correlation ID if any, and cropped media. Never attach tokens or private data.

## Evidence worksheet template

Copy this into your private worksheet at `<EVIDENCE_LOCATION>`. Do not commit the filled copy.

```text
GAME DAY — V1-G2 rerun
Date (UTC):              <DATE>
Decision owner:          <DECISION_OWNER>
Operator / Recorder:     <OPERATOR> / <RECORDER>
DM / Player A / Player B:<DM> / <PLAYER_A> / <PLAYER_B>
Devices + browsers:      DM <DEVICE_DM>; A <DEVICE_A1>, <DEVICE_A2>; B <DEVICE_B1>, <DEVICE_B2>
Campaigns:               A <CAMPAIGN_A_NAME> (id prefix ____…), B <CAMPAIGN_B_NAME> (id prefix ____…)
Targeting decision:      <TARGETING_CAMPAIGN_DECISION>

PREFLIGHT (time UTC ____)
  Release tag / commit:          ______________ / ________   (expected r19 / fcad68d86…)
  /api/meta protocol:            ____ (expected 7)
  Capabilities as expected:      yes / no  (note differences)
  systemctl --failed:            ____
  Timers last/next OK:           yes / no
  Monitor journal last result:   ____  at ____
  Newest host backup:            name ____ size ____ age ____ h
  Off-machine newest matches:    yes / no
  Restore drill credit valid:    yes / no (due by 2027-01-08)
  Fallback C bound:              yes / no / unknown
  Hub containers + restarts:     db __ static __ bff __ edge __
  /api/ready:                    ok / fail
  Go to invitations?             yes / no (reason)

CHECKS
| Check | Start–end UTC | Who / device / browser | Result (pass/fail/blocked/not run) | Actual (one line) | Defect ID |
|-------|---------------|------------------------|-------------------------------------|-------------------|-----------|
| GD-01 |               |                        |                                     |                   |           |
| ...   |               |                        |                                     |                   |           |
| GD-16 C1..C10 (one row each)                                                                              |
| GD-20 |               |                        |                                     |                   |           |

FINDING RETESTS (copy rows from the retest matrix)
| Finding | Result | Notes |

DEFECTS
| Defect ID (GD-FIND-0NN) | Severity | Check | Device/browser | Expected | Actual | Repro (x/y) | Media ref |

OPERATOR OBSERVATIONS
| Time UTC | Ready | Containers/restarts | Monitor | Backup age | Notes |

PARTICIPANT FEEDBACK (no personal data)
- DM:
- Player A:
- Player B:

POST-RUN CHECKS (time UTC ____) — same fields as preflight

DECISION
  Verdict: GO / NO-GO      Decided by: <DECISION_OWNER>     At (UTC): ____
  Reason:
  Open P0/P1: ____         Accepted P2 workarounds (owner): ____
```

## GO/NO-GO decision

From the [roadmap V1-G2 acceptance](../roadmap.md#v1-g2--physical-one-dmtwo-player-game-day-no-go-remediation-active)
and the [staging plan acceptance](../staging-plan.md#acceptance). Record exactly one decision owner and one UTC
decision time. **GO requires every box:**

- [ ] Preflight was green before invitations, and post-run checks are green.
- [ ] Every scenario GD-01 to GD-20 is **pass**, or has an explicit, accepted disposition (for example GD-09/GD-20
      blocked by the targeting decision, with the decision owner accepting that residual).
- [ ] No unresolved P0 or P1.
- [ ] No tenant or private-field leak.
- [ ] No lost or duplicated item, currency, XP, spell slot, hit die or HP.
- [ ] No unexplained stale state; multi-device edits, reconnect, sign-out and revocation recovered visibly.
- [ ] Campaign rules, homebrew and active context stayed isolated.
- [ ] DM and player tasks (including Counters and stash withdrawals) were understandable without developer help or
      database edits.
- [ ] The release stayed healthy with unchanged identity through disconnect/reconnect, and at least one operator
      recovery has been rehearsed (the credited restore drill counts; record which).
- [ ] RPO ≤ 24 h and RTO ≤ 4 h remain demonstrated by the latest credited drill.
- [ ] Logs and metrics identified any induced failure without secrets or content.
- [ ] Every operator action followed a repository runbook.
- [ ] Documentation gaps found today are resolved (or the decision is NO-GO until they are).
- [ ] Participant feedback, defects, metrics, backup age and outbox/database health are recorded.
- [ ] Each P2 is either fixed or explicitly accepted with a named owner and workaround.

Otherwise the verdict is **NO-GO**. GO authorizes only the existing private, invite-only cohort and observation
period. It does not authorize public registration, wider rollout, more BFF replicas, or enabling any other feature.

## Feeding findings back into the backlog

After the session, the maintainer updates [the game-day backlog](../game-day-backlog.md):

1. Give each **new** defect the next ID in sequence. The highest existing ID is `GD-FIND-016`, so new findings
   start at **`GD-FIND-017`**. Never reuse or renumber IDs.
2. Add one sanitized row per finding to [Prioritized findings](../game-day-backlog.md#prioritized-findings):
   priority, finding ID, observation (no campaign data, account identifiers or character bodies), and next
   acceptance evidence.
3. For each retested finding, append the dated physical result to its existing row ("physical retest PASS on
   `<DATE>`" or the failure and new evidence). Do not delete the earlier history.
4. Record the verdict and date in the backlog's current boundary, the
   [roadmap V1-G2 section](../roadmap.md#v1-g2--physical-one-dmtwo-player-game-day-no-go-remediation-active) and
   [implementation status](../implementation-status.md), keeping earlier dated entries intact.
5. Keep the filled worksheet and media in `<EVIDENCE_LOCATION>`; the repository only links to "the facilitator's
   private report".

## Cleanup

After evidence is captured and cleanup is explicitly approved:

1. Revoke unused invites.
2. Sign out all game-day browser sessions and revoke forgotten secondary sessions.
3. DM turns any campaign opt-ins back to their intended state (stash withdrawals, peer targeting).
4. Archive the synthetic campaigns, or keep them only if a defect reproduction needs them.
5. Remove local synthetic character copies and downloaded exports from participant devices.
6. Confirm personal homebrew and local-only characters were not changed.
7. Re-run the read-only [preflight host checks](#1-host-health-on-the-oracle-host) and record them.
8. Store the worksheet and media in `<EVIDENCE_LOCATION>`.

Do not delete backups, operational rows, release evidence, or database rows as cleanup.

## Change history

- **2026-12-07:** Refreshed in place for the V1-G2 rerun on the deployed r19. Added newcomer concepts, a day-of
  quick start, exact read-only preflight commands from Oracle host operations, the out-of-scope list, the r18
  rollback switch caveat, scenarios GD-16 (DM Counters), GD-17 (stash self-service), GD-18 (rules policy and peer
  targeting), GD-19 (provider labels) and GD-20 (multi-target healing), a GD-FIND retest matrix, an evidence
  worksheet template and the finding intake rule (next ID GD-FIND-017). Replaced the V1-G1 prerequisite (V1-G1
  completed 2026-09-13) and the pre-release Campaign A enrolment step with the targeting-campaign decision; updated
  GD-08's contention step to the deployed GD-FIND-009 behaviour.
- **2026-10-05:** Previous revision (r11-era), used as the basis for the r10 rerun and R11 partial retests.
