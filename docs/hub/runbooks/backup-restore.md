# Runbook: encrypted backup and restore drill

> **Status:** Current portable procedure; the E-only tooling section below is an unqualified source candidate
> **Last drilled:** 2026-12-04 (drill 20261204T101555Z-5cc4d2, r15.2 with prior r15 + r18 forward-copy; next due by 2027-01-08)
> **Owner:** Campaign Hub operator

## Next drill: r15.2 isolated restore drill — step-by-step operator procedure

> **Superseded as the next drill (2026-12-04).** r18 (`hub-staging-2026-11-30-r18`,
> `eaa97da2a52a56b4a2fdc1272557780263220ee0`) is now deployed with `0015` and `0016` applied, and fallback C
> (`hub-fallback-2026-11-30`) is the active rollback target. The r15.2 procedure below is the record of credited
> drill `20261204T101555Z-5cc4d2`; r15.2 must never be restarted against schema `0015` or later. The next drill
> uses the r18 target with the C rollback leg and no forward-copy leg, once the
> [post-deploy repin](#post-deploy-repin-after-the-r18-schema-window-release-succeeded) host steps 3–4 are done:
> the registry entry is pinned in the repository (repin commit); the host pin checkout update and recovery-driver
> rebuild are pending. It is due by 2027-01-08.

> **Start here once r15.2 is deployed.** This procedure assumes `hub-staging-2026-11-29-r15.2`
> (`d60b1a9a03d71c47306c06934e8e9d501ea92006`) has been promoted with `release.sh` and is the running release,
> so r15 (`hub-staging-2026-11-28-r15`, `0978db25405fc26512ec5b785cd6a5bd5e5a5e61`) is its preserved previous
> release. If r15.2 is not deployed, do not start: step 1 will not find an r15.2 release record. Ask the developer. The registry keeps
> the pinned `hub-staging-2026-11-28-r14b` target (r13 preserved) and the unpinned `hub-staging-2026-11-27-r13`
> target (r12 preserved) selectable with `RESTORE_DRILL_TARGET=<release-tag>`, and their procedures are in this
> file's Git history, but neither is the running release any more.
>
> **The previous attempt.** The r14b drill `20261128T192634Z-27c72d` failed only in its Playwright step, on
> product and test bugs that r15.1 and r15.2 fixed. It was never credited, and it does not change this procedure.
>
> **r15.1 was never deployed: never pin it.** `hub-staging-2026-11-29-r15.1`
> (`c2911260e6c672a61dc4a6037037044b4258cf06`) was tagged but superseded by r15.2 before deployment. r15.2 is
> r15.1 plus the finalize deadlock fix and test-flake fixes. The registry has no r15.1 target, and an r15.1 release
> record or image must never be captured, pinned or drilled. The same holds for the superseded
> `hub-staging-2026-11-27-r14` (`33059ad4bf031d910f9e758fc16f8f2e8a116bac`).

This section is written for someone who has never run a drill before. Each stage starts with a short
explanation of what it does and why. Then come numbered steps, each with commands to copy and paste, the
output you should expect, what to do if a step fails, and what to send back to the agent or developer.

### What a restore drill is, and why this one is urgent

**The idea.** A backup is only useful if it can be restored. Each night the Hub writes an encrypted database
archive to `/home/ubuntu/ThelemarTools/.hub-backups/`. A restore drill takes the newest archive and decrypts
it into a **throwaway, isolated** PostgreSQL 17 container on a private Docker network. It then runs the exact
deployed application (r15.2) against that copy and proves real user workflows work. Next it proves the previous
release (r15) can still read the data, which is the rollback leg, and returns to r15.2. Finally it deletes
everything it created. The live database and the running Hub are never touched: the drill only *reads* the
archive and *inspects* production containers to prove they did not change.

**Why now.** Release preflight (`deploy/hub/monitor-host.sh`, also run by `release.sh`) refuses when the
metric `hub_last_restore_drill_age_seconds` is above `3024000` (35 days). The last credited drill was
2026-12-04 (`20261204T101555Z-5cc4d2`, this r15.2 procedure plus the DRILL-REPIN forward-copy leg), so the
credit expires about **2027-01-08**. After that, no release can ship until a drill is recorded.

**What is being proved.** The target is the deployed release `hub-staging-2026-11-29-r15.2` at
`d60b1a9a03d71c47306c06934e8e9d501ea92006`, with protocol 6 and migrations `0001`–`0014`. r15 and r15.2 (like
r14b) added no migrations and kept `compose.hub.yml` unchanged, so their migration ledger is the same as r13's
and r14b's. The rollback leg uses the r15 images that `release.sh` preserved when it deployed r15.2
(`hub-staging-2026-11-28-r15` at `0978db25405fc26512ec5b785cd6a5bd5e5a5e61`) and then returns to those exact
r15.2 images.

**The campaign-rules-policy switch.** Both r15.2's and r15's `compose.hub.yml` (unchanged since r14) pass
`HUB_CAMPAIGN_RULES_POLICY_ENABLED` from `.env.hub` to the BFF (default `false`; only exactly `true` turns it on).
So production r15.2, and `release.sh`'s rollback to r15, both run with the `.env.hub` value. This differs from the
r14b drill, whose r13 rollback leg always ran with the switch off because r13's `compose.hub.yml` does not pass the
variable through. The drill copies this per leg, keyed on whether each release's `compose.hub.yml` passes the
variable through (not on a tag): here the r15.2 BFF **and** the r15 rollback BFF run with the `.env.hub` value, and
each leg checks `/api/meta` advertises `campaign.rules_policy.v1` exactly when its switch is on.

**The party-stash self-service withdraw switch.** The drill treats `HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED`
the same way, per leg. Neither r15.2's nor r15's `compose.hub.yml` passes it through (r16 is the first that does),
so both legs run it off whatever `.env.hub` says. Each leg checks `/api/meta` advertises
`party_stash.self_service_withdraw.v1` only when both this switch and the rules-policy switch are on. See
[operations](../operations.md#party-stash-self-service-withdraw-switch).
Both legs are ordinary releases, so `stash_withdraw_for` in `restore-drill.sh` (Compose pass-through ∧ `.env.hub`)
is the right rule for them. The drill has no qualified-fallback leg today. Any future fallback leg must instead
use the contract-derived decision `release.sh` applies when it starts a qualified fallback (B always off; C on
only when qualified with the switch on, `.env.hub` says exactly `true`, and, for the stash switch, the derived
rules switch is on); see [rollback](rollback.md#qualified-fallback-switches-c-vs-b).
Since 2026-12-04 production `.env.hub` has the stash switch `true` (enabled by a same-tag r18 redeploy), so a drill
of the r18 target runs its r18 legs with it on, and its fallback C rollback leg (the r18 target's `rollbackFallback`)
with it on as well, because C is qualified with it on and the rules switch is on.

**The DM typed-actions switch (r19 drill script).** `restore-drill.sh` treats
`HUB_DM_TYPED_ACTIONS_ENABLED` per leg too. `dm_typed_actions_for` gives a BFF leg `true` only when that release's
`compose.hub.yml` interpolates `${HUB_DM_TYPED_ACTIONS_ENABLED` (r19, deployed 2026-12-04, and later) **and**
`.env.hub` says exactly `true`; r18 hard-pins it `"false"`, older releases do not interpolate it, and every
qualified fallback leg (including fallback C in `fwd-prove`) runs it `false`. Preflight prints and records the decision for
the release and rollback legs, and each leg checks that `/api/meta` advertises `character.dm_typed_actions.v1`
exactly when its switch is on (`ok … /api/meta: character.dm_typed_actions.v1 advertised|not advertised …`). A
drill started under the earlier script has no recorded decision (`no recorded HUB_DM_TYPED_ACTIONS_ENABLED
decision …; start a new drill from preflight`) and must restart from preflight. See
[operations](../operations.md#dm-typed-actions-switch).

**No release is needed.** The drill tooling does not ship in a Hub release. It runs from a clean host checkout
of one reviewed **pin commit**: the drill tooling plus the r15.2 image-ID pins, fetched from any pushed branch.
Two programs need code newer than r15.2: the pre/post-fixture baseline and the private finalizer. Both run in a
**never-deployed recovery-driver image** that `recovery-driver.sh build` creates from that same checkout.

**Earlier blockers, now resolved.** The previous version of this section listed four ⛔ blockers:

| Earlier blocker | Now |
|---|---|
| A — r15.2 image pins are `null` in `server/src/restore-drill-targets.json` | Resolved by steps 1–2: the read-only capture accepted the r15.2 and preserved r15 images, and the pin commit landed all four IDs. Push and the drill itself (step 3 onward) still need you. |
| B — recovery-driver provenance | Resolved by `deploy/hub/recovery-driver.sh build` / `verify` (step 6). |
| C — finalizer evidence JSON | Resolved by `./restore-drill.sh finalize` with `deploy/hub/assemble-restore-drill-evidence.py` (step 17). |
| D — baseline hook | Resolved by `./restore-drill.sh baseline-before` / `baseline-after` (steps 11 and 15). |

### Flow at a glance

```mermaid
flowchart TD
  subgraph prep["Before drill day: no clock running"]
    S1["1. Capture r15.2/r15 image IDs<br/>host, read-only"] --> S2["2. Pin commit<br/>developer, Mac"] --> S3["3. Push pin branch"]
    S3 --> S4["4. Mac Playwright checkout"]
    S3 --> S5["5. Host pin checkout"] --> S6["6. Build + verify recovery driver"] --> S7["7. target + readiness check"]
  end
  subgraph drill["Drill day: 4-hour clock from T0"]
    P8["8. preflight = T0"] --> P9["9. import"] --> P10["10. validate"] --> P11["11. baseline-before"]
    P11 --> P12["12. harness"] --> P13["13. Playwright on Mac<br/>then playwright-passed"] --> P14["14. rollback"]
    P14 --> P15["15. baseline-after"] --> P16["16. cleanup"] --> P17["17. finalize"]
  end
  subgraph credit["Credit: separately approved"]
    C18["18. record-restore-drill.sh<br/>(one production row)"] --> C19["19. monitor"] --> C20["20. report"]
  end
  S7 --> P8
  P17 --> C18
```

The `restore-drill.sh` phases, in the exact order the script's dispatcher and usage text name them:

`target` → `preflight` → `import` → `validate` → `baseline-before` → `harness` → *(Mac Playwright)* →
`playwright-passed` (or `playwright-failed`) → `rollback` → `baseline-after` → `cleanup` → `finalize`

Two more script entry points come after these. First, `record-restore-drill.sh <drill-id>` (a separate
script) writes the production row. Then `./restore-drill.sh monitor` checks the metric. `status` and
`safe-failure <phase> <code>` can be used at any time. `mw-expose`/`mw-close` exist only for `0009` archives
and are **refused for r15.2**: skip them.

### Roles, authorization and absolute rules

- **Developer** works in the repository on a Mac: pin commit, tests, review.
- **Operator** is the repo owner. They work as `ubuntu` on the Oracle host and on their own Mac for Playwright.
- **The agent** reads code, prepares commits and checks the output you paste back. The agent has no SSH access.
  It will **not** run any host step, will **not** type any confirmation, and will **never** pass `--yes`
  (no drill script has a `--yes`).

Each action below carries one of three labels:

- 🟢 **read-only**: safe at any time.
- 🟠 **approved drill action**: needs your explicit go-ahead for that exact step. It only creates or deletes
  drill-labelled resources, the pin checkout or private evidence files.
- 🔴 **production write**: a separate, explicit approval for the one `restore_drill` row.

Approval for one step does not carry over to the next.

Never:

- restore over, migrate or write to the live database. `record-restore-drill.sh` is the only production write,
  and it writes a single operations row;
- print, paste or send `.env.hub` contents, passwords, tokens, database URLs, the backup key or the
  test-auth secret;
- set `DRILL_ALLOW_TIMER_WINDOW=1`;
- type an image ID into an environment variable (`BFF_IMAGE`, `PRIOR_BFF_ID`, …) to get past a pin check;
- `docker pull`, `docker rm` or `docker compose` anything by hand during the drill;
- edit, `git pull` or switch branches in the pin checkout once `preflight` has run.

### Time budget and prerequisites

- **The 4-hour clock.** `preflight` records T0 when it starts. `finalize` refuses if more than 14400 s
  (4 h) have passed since T0 (`finalization is …s after T0 (limit 14400s): this drill cannot be credited`).
  The clock never restarts for a drill. If `preflight` itself STOPs, no drill is created, so you can fix the
  problem and rerun it with a fresh T0. Recording (step 18) is not inside the 4 hours, but do it the same day.
- **RPO.** The newest nightly archive must be at most 86400 s (24 h) old at T0.
- **Window.** `preflight` refuses between 01:00 and 03:30 UTC, the nightly backup and maintenance timers.
  Start between 03:30 and about 20:30 UTC so the whole drill ends before 01:00 UTC.
- **How long.** The September drill took about 1 h 53 min from T0 to cleanup. Do steps 1–7 on an earlier day,
  so drill day is only steps 8–17.
- **Tooling.** The pin commit must contain this branch's reviewed drill tooling: `restore-drill.sh`,
  `recovery-driver.sh`, `record-restore-drill.sh`, `assemble-restore-drill-evidence.py`, the baseline and
  finalizer scripts and the registry. Its local Docker rehearsal must have passed.
- **Host.** r15.2 is the running release, recorded by `release.sh` as succeeded with `dry_run=false`.
  `.env.hub` is mode 0600 and contains `HUB_BACKUP_ENCRYPTION_KEY`, `HUB_METRICS_TOKEN`, `HUB_PUBLIC_DOMAIN`
  and (for step 18) `HUB_OPERATIONS_DB_PASSWORD`. Ports 8443 and 55439 are free. Root disk is below 85%.
- **Mac.** Port 8443 is free. Node/npm work. You can `ssh ubuntu@<oracle-host>`.

---

### Part 1 — before drill day (no clock running)

#### Step 1 — ⛔ Operator step A: capture the r15.2 (and r15) image IDs · operator · host · 🟢 read-only

*Why:* the drill must use exactly the images that are running now, and the repository cannot know their Docker
IDs: they exist only on the host. You read them from three independent places and accept them only if all
three agree:

- the `release.sh` record (`state.tsv`);
- the running containers;
- the image's revision label.

The same block also reads the preserved r15 images for the rollback leg. Nothing is changed.

SSH to the host as `ubuntu`, paste this whole block and press Enter. It runs in a sub-shell, reads only
release state and Docker metadata, and prints only image IDs, tags and commit SHAs: no secrets.

```bash
bash <<'CAPTURE'
TAG=hub-staging-2026-11-29-r15.2
R15_2=d60b1a9a03d71c47306c06934e8e9d501ea92006
R15=0978db25405fc26512ec5b785cd6a5bd5e5a5e61
img_id () { docker image inspect --format '{{.Id}}' "$1" 2>/dev/null || echo "<not-on-host>"; }
img_rev () { docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$1" 2>/dev/null || echo "<not-on-host>"; }
running () { docker ps --filter label=com.docker.compose.project=thelemartools-hub \
  --filter "label=com.docker.compose.service=$1" --format '{{.ID}}' | while read -r c; do docker inspect --format '{{.Image}}' "$c"; done; }
hex='^sha256:[0-9a-f]{64}$'
n=0
echo "capture_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
for d in "$HOME"/.local/state/thelemar-hub/releases/*-"$TAG"-*; do
  s="$d/state.tsv"; [ -f "$s" ] || continue
  v () { awk -F '\t' -v k="$1" '$1 == k {print $2}' "$s"; }
  echo "== release_dir=$(basename "$d") state_mode=$(stat -c %a "$s")"
  for k in status dry_run requested_tag target_sha candidate_image_2 candidate_image_3 \
           deployed_bff_image_id deployed_static_image_id previous_tag previous_sha previous_images_preserved \
           previous_image_2_id previous_image_3_id previous_image_2_preservation_ref previous_image_3_preservation_ref; do
    echo "$k=$(v "$k")"
  done
  if [ "$(v status)" != succeeded ] || [ "$(v dry_run)" != false ]; then echo "(not a succeeded real release: ignored)"; continue; fi
  n=$((n + 1))
  B="$(v candidate_image_2)"; S="$(v candidate_image_3)"; PB="$(v previous_image_2_id)"; PS="$(v previous_image_3_id)"
  RB="$(running bff)"; RS="$(running static)"
  echo "running_bff_image=$RB"
  echo "running_static_image=$RS"
  echo "bff_revision_label=$(img_rev "$B")"
  echo "r15_bff_ref_resolves_to=$(img_id "$(v previous_image_2_preservation_ref)")"
  echo "r15_static_ref_resolves_to=$(img_id "$(v previous_image_3_preservation_ref)")"
  echo "r15_bff_revision_label=$(img_rev "$PB")"
  pins=ACCEPT
  [ "$(stat -c %a "$s")" = 600 ] || pins=REJECT
  [ "$(v requested_tag)" = "$TAG" ] && [ "$(v target_sha)" = "$R15_2" ] || pins=REJECT
  [[ "$B" =~ $hex ]] && [[ "$S" =~ $hex ]] || pins=REJECT
  [ "$B" = "$(v deployed_bff_image_id)" ] && [ "$B" = "$RB" ] && [ "$(img_id "$B")" = "$B" ] || pins=REJECT
  [ "$S" = "$(v deployed_static_image_id)" ] && [ "$S" = "$RS" ] && [ "$(img_id "$S")" = "$S" ] || pins=REJECT
  [ "$(img_rev "$B")" = "$R15_2" ] || pins=REJECT
  prior=ACCEPT
  [ "$(v previous_sha)" = "$R15" ] && [ "$(v previous_images_preserved)" = true ] || prior=REJECT
  [[ "$PB" =~ $hex ]] && [[ "$PS" =~ $hex ]] || prior=REJECT
  [ "$(img_id "$(v previous_image_2_preservation_ref)")" = "$PB" ] && [ "$(img_id "$(v previous_image_3_preservation_ref)")" = "$PS" ] || prior=REJECT
  [ "$(img_rev "$PB")" = "$R15" ] || prior=REJECT
  echo "VERDICT r15_2_pins=$pins r15_rollback_images=$prior"
done
echo "qualifying_release_dirs=$n (must be 1)"
CAPTURE
```

*Expected output.* One qualifying `== release_dir=…-hub-staging-2026-11-29-r15.2-…` block with these values:

- `state_mode=600`, `status=succeeded`, `dry_run=false`, `requested_tag=hub-staging-2026-11-29-r15.2`;
- `target_sha=d60b1a9a03d71c47306c06934e8e9d501ea92006`;
- `previous_tag=hub-staging-2026-11-28-r15`, `previous_sha=0978db25405fc26512ec5b785cd6a5bd5e5a5e61`;
- every image field is a `sha256:` followed by 64 hex characters.

A `release.sh --dry-run` of r15.2 also left a release directory. It prints `status=dry-run`, `dry_run=true` and
`(not a succeeded real release: ignored)`, and is not counted. The last two lines must be:

```text
VERDICT r15_2_pins=ACCEPT r15_rollback_images=ACCEPT
qualifying_release_dirs=1 (must be 1)
```

The verdict is only a convenience. These are the rules it applies:

- **r15.2 pins.** `candidate_image_2` = `deployed_bff_image_id` = `running_bff_image`. `candidate_image_3` =
  `deployed_static_image_id` = `running_static_image`. `bff_revision_label` = the r15.2 SHA. The static image
  carries no revision label, so only the BFF label is checked.
- **r15 images.** `previous_sha` = the r15 SHA and `previous_images_preserved=true`. Both preservation refs
  resolve to `previous_image_2_id` / `previous_image_3_id`, and `r15_bff_revision_label` = the r15 SHA.

*Send back:* the **entire output** of the block, which contains no secrets.

*If this fails:*

- **`r15_2_pins=REJECT`, or `qualifying_release_dirs` ≠ 1.** STOP. Do not pick an image yourself. Send the
  output; it means the running service and the release record disagree, which needs investigation first.
- **`running_bff_image` shows two IDs, or is empty.** The Hub is not running exactly one BFF. STOP and send
  the output.
- **`r15_rollback_images=REJECT`.** You can pin r15.2 and run steps 2–7, but the drill can **not** be credited:
  `preflight` will only WARN, and the `rollback` phase will STOP. Send the output; the developer decides
  before any drill is started.
- **`<not-on-host>` anywhere.** Treat it as a REJECT for that release.

The same checks are explained in prose under
[Capture the r15.2 image IDs (read-only)](#capture-the-r152-image-ids-read-only).

#### Step 2 — Land the pin commit · developer (or agent) · Mac · repository only

*Why:* every consumer reads image IDs only from the reviewed registry: `restore-drill.sh`, the baseline and
the finalizer. An unreviewed value can never get in. Until the r15.2 IDs are pinned, all of them STOP with
`Restore drill target hub-staging-2026-11-29-r15.2 has no reviewed BFF image ID pin; capture it read-only (see
backup-restore.md) and land a reviewed commit.`

On a branch that contains the reviewed drill tooling, edit the `hub-staging-2026-11-29-r15.2` entry in
`server/src/restore-drill-targets.json`. Change only these four fields, each set to the exact `sha256:…`
value from step 1:

```jsonc
{
  "releaseTag": "hub-staging-2026-11-29-r15.2",
  // … releaseSourceSha, protocolVersion, migrations and ledger unchanged …
  "bffImageId": "<candidate_image_2 from step 1>",
  "staticImageId": "<candidate_image_3 from step 1>",
  "previousRelease": {
    "releaseTag": "hub-staging-2026-11-28-r15",
    "label": "r15",
    "releaseSourceSha": "0978db25405fc26512ec5b785cd6a5bd5e5a5e61",
    "bffImageId": "<previous_image_2_id from step 1>",
    "staticImageId": "<previous_image_3_id from step 1>"
  }
}
```

The r15.2 pair is required. The r15 pair is optional but recommended when step 1 printed
`r15_rollback_images=ACCEPT`:

- **Pinned:** `preflight` uses the reviewed r15 IDs. It still checks that they are on the host and carry the
  r15 label.
- **Left `null`:** `preflight` falls back to the `release.sh` preserved-image record in `state.tsv`.

The finalizer needs only the r15.2 pair.

In the same commit, update the tests that assert r15.2 fails closed while unpinned:

- `test/jest/hub/HubRestoreDrillScript.test.js`: "defaults to the reviewed r15.2 registry target (r15
  preserved) and fails closed while its image IDs are unpinned";
- `test/jest/hub/HubRecoveryEvidence.test.js`: the reviewed-registry "hub-staging-2026-11-29-r15.2 has no
  reviewed BFF image ID pin" expectations (validation, the baseline refusal table and the assembler's
  reviewed-registry case), and the r15.2 `bffImageId: null` / `staticImageId: null` assertions in "defaults new
  drills to r15.2 (r15 preserved), keeps r14b and r13 selectable and legacy evidence pinned to r11f".

Replace those assertions with assertions that the pinned target is accepted. Do not delete the fail-closed
coverage: keep it for another unpinned or fixture target. Then run:

```bash
npm run test:hub
./deploy/hub/restore-drill.sh target
```

*Expected:* the tests pass, and `target` prints:

```text
[drill HH:MM:SSZ] restore drill target hub-staging-2026-11-29-r15.2 (r15.2) from …/server/src/restore-drill-targets.json (sha256 …)
  ok   source d60b1a9a03d71c47306c06934e8e9d501ea92006, protocol 6, migrations 0001..0014
  ok   migration ledger sha256 a601320884c4e777782f296e05882281f8340a2efe63cd3d31f6f71b50d2f618
  ok   BFF image sha256:…; static image sha256:…
  ok   previous release hub-staging-2026-11-28-r15 (0978db25405fc26512ec5b785cd6a5bd5e5a5e61): BFF sha256:…, static sha256:…
  ok   every pin the drill and finalizer require is reviewed
```

If r15 was not pinned, the previous-release line shows `<from release.sh preserved-image record>`, which is
fine. Commit as a normal commit. The commit's full SHA is `<PIN_SHA>`.

*If this fails:* any `STOP:` from `target` means a pin is missing or malformed: it must be `sha256:` plus 64
lowercase hex characters. Fix the JSON. Never work around it with environment variables.

#### Step 3 — Push the pin branch · operator · Mac

*Why:* the host fetches the pin commit from GitHub. Any branch works: it is not a release and nothing deploys
from it.

```bash
git push origin HEAD:<PIN_BRANCH>      # <PIN_BRANCH>: a new branch name, e.g. hub-restore-drill-r15-2-pins
git rev-parse HEAD                      # this is <PIN_SHA>
```

*Send back:* `<PIN_BRANCH>` and `<PIN_SHA>`.

#### Step 4 — Prepare the Mac Playwright checkout · operator · Mac · 🟢

*Why:* during the drill, your Mac runs the r15.2 browser tests against the drill copy through an SSH tunnel. The
tests must come from a clean checkout of exactly r15.2 (`d60b1a9a03d71c47306c06934e8e9d501ea92006`), not of the
pin commit or any other release: the r14b drill failed on Playwright bugs that only r15.1 and r15.2 fixed.
Installing them takes a while, so do it now rather than with the clock running.

```bash
git clone https://github.com/TrueMichato/ThelemarTools.git ~/thelemar-r15-2-playwright
cd ~/thelemar-r15-2-playwright
git checkout --detach d60b1a9a03d71c47306c06934e8e9d501ea92006
npm ci && npx playwright install chromium
git rev-parse HEAD                                 # must print exactly d60b1a9a03d71c47306c06934e8e9d501ea92006
git status --porcelain --untracked-files=all       # must print nothing
```

*If this fails:* if `git rev-parse HEAD` prints anything else, or `git status` lists files, start again with a
fresh clone. If `npm ci` fails, send the error text to the developer.

#### Step 5 — Create the host pin checkout · operator · host · 🟠 approved

*Why:* the scripts read the registry next to them and refuse a dirty checkout or the production checkout. A
separate clean checkout at `<PIN_SHA>` keeps `/home/ubuntu/ThelemarTools` untouched. The clone below only
*reads* the production repository's objects to save download time.

```bash
PIN_BRANCH=<PIN_BRANCH>
PIN_SHA=<PIN_SHA>
df -h /                                                  # note the Use% (must stay < 85%)
git clone --no-checkout /home/ubuntu/ThelemarTools ~/hub-drill-pin
cd ~/hub-drill-pin
git remote set-url origin https://github.com/TrueMichato/ThelemarTools.git
git fetch origin "$PIN_BRANCH"
git checkout --detach "$PIN_SHA"
git rev-parse HEAD                                       # must equal <PIN_SHA>
git merge-base --is-ancestor "$PIN_SHA" FETCH_HEAD && echo "pin is on $PIN_BRANCH"
git status --porcelain --untracked-files=all             # must print nothing
df -h /                                                  # Use% still < 85%
```

Never run `npm`, never edit files and never `git pull` in `~/hub-drill-pin`. Any change makes it dirty, and
the driver and registry checks will STOP.

*If this fails:*

- **`destination path … already exists`.** Reuse it: `cd ~/hub-drill-pin && git fetch origin "$PIN_BRANCH"
  && git checkout --detach "$PIN_SHA"`, then rerun the three checks.
- **`git checkout` says the commit is unknown.** The push in step 3 did not happen, or the SHA is wrong.

*Send back:* the `git rev-parse HEAD` line, the "pin is on" line, and both `df` Use% values.

#### Step 6 — Build and verify the recovery driver · operator · host · 🟠 approved

*Why:* the baseline and finalizer must run from code that matches the pin commit and has **never** been
deployed. `recovery-driver.sh build` does five things:

- builds `server/ops.Dockerfile` from the clean checkout without pulling (`--pull=false`);
- proves the image is not in any release state or production container;
- qualifies it with `--network none` runs;
- writes `manifest.json`, `evidence.json` and `binding.tsv`, all mode 0600, under
  `~/.local/state/thelemar-hub/recovery-driver/<PIN_SHA>/`;
- binds them with `release-helper.py recovery-driver-provenance`.

You never write those files by hand. This is done once per pin commit.

```bash
cd ~/hub-drill-pin/deploy/hub
docker image inspect --format '{{.Id}}' node:24.7.0-bookworm-slim postgres:17.6-bookworm   # two sha256 lines
./recovery-driver.sh build
./recovery-driver.sh verify
```

*Expected:* progress lines prefixed `[recovery-driver]` and `  ok   …`, ending with:

```text
  ok   provenance pair accepted by release-helper.py recovery-driver-provenance
[recovery-driver] driver sha256:… for <PIN_SHA> recorded in /home/ubuntu/.local/state/thelemar-hub/recovery-driver/<PIN_SHA> (manifest.json, evidence.json, binding.tsv; all 0600)
```

`verify` prints one line: `sha256:<driver image id>` then a TAB, then `<PIN_SHA>`.

*If this fails:*

- **The `docker image inspect` line errors.** A base image is missing. The build cannot pull it, by design.
  STOP and report: pulling exactly that tag is a separate approved action.
- **`checkout … is not clean`, or `is the production checkout`.** Go back to step 5.
- **`a recovery driver for <sha> already exists …; run '…verify'`.** It was already built: just run `verify`.
- **Any other `STOP:`.** Send the STOP line and the last 20 lines. Do not delete anything under
  `recovery-driver/`.

*Send back:* the final `[recovery-driver] driver …` line and the `verify` line. Image IDs and SHAs are not
secret.

#### Step 7 — Check the target and readiness on the host · operator · host · 🟢 read-only

*Why:* this confirms the host checkout sees the same reviewed pins. It also catches simple problems such as a
missing key, an old archive, a full disk or a busy port before you start the clock.

```bash
cd ~/hub-drill-pin/deploy/hub
./restore-drill.sh target
stat -c '%a %U %n' /home/ubuntu/ThelemarTools/.env.hub          # 600 ubuntu …
sed -n 's/^\(HUB_[A-Z_]*\)=.*/\1/p' /home/ubuntu/ThelemarTools/.env.hub \
  | grep -xE 'HUB_BACKUP_ENCRYPTION_KEY|HUB_METRICS_TOKEN|HUB_PUBLIC_DOMAIN|HUB_OPERATIONS_DB_PASSWORD' | sort
ls -l --time-style=+%FT%TZ /home/ubuntu/ThelemarTools/.hub-backups/ | grep -E 'hub-[0-9]{8}T[0-9]{6}Z\.dump\.enc$' | tail -n 1
df -h / ; ss -ltn '( sport = :8443 or sport = :55439 )'
docker image inspect --format '{{.Id}}' caddy:2.8.4-alpine
```

The `sed` line prints **key names only**, never values.

*Expected:*

- `target` ends with `  ok   every pin the drill and finalizer require is reviewed`;
- `.env.hub` is `600 ubuntu`;
- the four key names are listed;
- the newest archive is `-rw------- … ubuntu …` and from the last nightly run;
- disk is below 85%;
- `ss` prints only its header line, meaning no listener;
- the caddy image prints a `sha256:` ID.

*If this fails:* fix nothing on production yourself. Send the failing line. A missing
`HUB_OPERATIONS_DB_PASSWORD` blocks only step 18, but report it now.

*Send back:* the whole output. It contains key names, IDs and file metadata only.

---

### Part 2 — drill day (the 4-hour clock)

Before you start, all of the following must be true:

- steps 1–7 succeeded;
- it is between 03:30 and about 20:30 UTC;
- you have about 3 hours available;
- the agent or developer is reachable;
- you have said "go" for steps 8–17.

Run each phase **once**, in order, from `~/hub-drill-pin/deploy/hub`.

How to read the output:

- `  ok   …` means a check passed.
- `  WARN …` goes to stderr.
- `[drill HH:MM:SSZ] next: ./restore-drill.sh <phase>` names the next phase.
- `STOP: …` means the phase failed and the script exited with status 1.

**On any STOP during steps 9–17:** do not retry, do not improvise. Go to
[If anything fails](#if-anything-fails-during-the-drill).

#### Step 8 — `preflight`, which starts T0 · operator · host · 🟠 approved

*Why:* this is a long read-only checklist. It confirms everything the drill depends on is exactly as reviewed
*before* creating anything:

- the pins and the verified recovery driver;
- the r15.2 release record and images;
- the r15 preserved images;
- the production database network;
- PostgreSQL 17.6 and the caddy image;
- free ports, disk and memory;
- the newest archive (age, mode 0600, owner, `HUBENC1` header).

Only then does it create the drill directory and snapshot the production containers, so that `cleanup` can
later prove nothing changed. Set the SSH target first: it is saved and printed back in the step 12 commands.

```bash
cd ~/hub-drill-pin/deploy/hub
export DRILL_SSH_TARGET=ubuntu@<oracle-host>     # the exact ssh target you use from your Mac
export DRILL_OPERATOR="<your name or handle>"     # 1-100 chars: letters, digits, space, . _ @ -
./restore-drill.sh preflight
```

*Expected:*

- First line: `[drill …] preflight (read-only). T0=<UTC time>`. **Write T0 down.** Finalize must happen
  within 4 h of it.
- Then a series of `ok` lines, including:
  - `recovery driver sha256:… (never deployed; source <PIN_SHA>) verified …`;
  - `released r15.2 images present …`;
  - `previous r15 images from the release.sh preserved-image record …` (only when r15 is not pinned in
    the registry);
  - `preserved prior r15 BFF/static present (BFF label 0978db2…)`;
  - `archive hub-…dump.enc: … RPO <n>s`;
  - `archive sha256 …`.
- Seven `  env  KEY=value` lines for non-secret rollout settings: campaign ID lists, provider names,
  `HUB_CAMPAIGN_RULES_POLICY_ENABLED` and `HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED`.
- `ok r15.2 BFF legs: HUB_CAMPAIGN_RULES_POLICY_ENABLED=<true|false> (as its compose.hub.yml runs it with …/.env.hub)`
  and `ok r15 rollback leg: HUB_CAMPAIGN_RULES_POLICY_ENABLED=<true|false> (as its compose.hub.yml runs it)`.
  Both show the **same** value: `false` when `.env.hub` does not set it to exactly `true`. Different values
  mean a leg is not running as production would: STOP and report.
- `ok r15.2 BFF legs: HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED=false (…)` and
  `ok r15 rollback leg: HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED=false (…)`. Both are `false` for this
  target even if `.env.hub` sets it to `true`, because neither release's `compose.hub.yml` passes it through.
- `ok rollback auth preflight: no OAuth subject allowlist (no ROLLBACK_AUTH_ALLOWED_SUBJECTS override)`. The
  drill never passes production's legacy `HUB_ALLOWED_OAUTH_SUBJECTS` (still in `.env.hub`) to the step 10 auth
  rollback check: no reviewed rollback target since r9 enforces it. Only for a pre-r9 rollback target that does,
  `export ROLLBACK_AUTH_ALLOWED_SUBJECTS=<that target's exact allowlist>` before `preflight`; the line then reads
  `ok rollback auth preflight: ROLLBACK_AUTH_ALLOWED_SUBJECTS override set (value not printed; private 0600 file)`.
  The subjects are sensitive: preflight keeps them in a private file that `validate` wipes after use, and only
  whether the override was set is recorded. `unset ROLLBACK_AUTH_ALLOWED_SUBJECTS` afterwards.
- Last line: `[drill …] drill id <drill-id> (state: /home/ubuntu/.local/state/thelemar-hub/restore-drill/<drill-id>). Next: ./restore-drill.sh import`.

*If this fails:*

- **Any `STOP:`.** No drill was created. Read the message: it names the exact problem (outside window,
  archive too old, port in use, pin mismatch, …). Send it. Rerun only after the cause is fixed.
- **`drill … is still in progress`.** An earlier drill was never cleaned up. Run `./restore-drill.sh status`
  and send it; the usual next step is `cleanup` of that drill.
- **`WARN no exact r15 images … the rollback leg will stop and report`, `WARN preserved r15 … NOT on this
  host`, or `WARN cannot read compose.hub.yml of r15 …`.** A drill now exists but cannot be credited. Do
  **not** continue: run `./restore-drill.sh cleanup`
  (step 16) and report.
- **`WARN containers from an earlier drill exist: …`.** Send it before continuing.

*Send back:* the whole output, including the drill id and T0.

#### Step 9 — `import` · operator · host · 🟠

*Why:* this creates an **internal** Docker network `hub-restore-<drill-id>`, which has no route out. On it, it
creates an empty PostgreSQL 17.6 container `hub-restore-db-<drill-id>` (1 CPU, 768 MiB) with drill-only
credentials, then decrypts and restores the archive into it using the r15.2 operations image. Production is not
involved.

```bash
./restore-drill.sh import
```

*Expected:*

- `ok internal network … (no external route)`;
- `ok drill-only credentials generated (…, 0600)`;
- `ok empty PostgreSQL …`;
- either `ok runner exit … 'HUB_OPERATIONS_DATABASE_URL is required' after a committed restore` or
  `ok runner exit 0 with archive-import-only output …`;
- `ok restored database has hub.schema_migrations …`;
- finally `next: ./restore-drill.sh validate`.

*If this fails:* the details are in `…/<drill-id>/logs/import.log` (private, do not paste it). Record the
safe failure:

- `./restore-drill.sh safe-failure restore RESTORE_FAILED`, or
- `./restore-drill.sh safe-failure archive DECRYPTION_FAILED` if the message is about decryption.

Then go to cleanup (step 16).

#### Step 10 — `validate` · operator · host · 🟠

*Why:* this proves the restored copy is structurally sound and that the exact r15.2 application can serve it.
It checks:

- the migration ledger is `0001`–`0014` with nothing pending;
- every constraint is validated, and per-table row counts (aggregate numbers only);
- platform operator and `0009` invariants hold;
- the released migrate and grant jobs work;
- the auth-provider rollback check, run with the providers production enables and, by default, no OAuth subject
  allowlist;
- the r15.2 BFF/static start ready, connected as `hub_runtime`, with test authentication **off**;
- `/api/meta` advertises `campaign.rules_policy.v1` exactly as production r15.2 does (the `.env.hub` switch),
  and does not advertise `party_stash.self_service_withdraw.v1` (r15.2 runs that switch off).

```bash
./restore-drill.sh validate
```

*Expected:* many `ok` lines, ending with `next: ./restore-drill.sh baseline-before`. They include
`ok auth rollback preflight to providers [<providers>] with no OAuth subject allowlist: 0 blocked accounts`, and the
RTO record later shows `"authRollbackBlockedAccounts": "0"` and `"authRollbackAllowlistOverride": false`. Drills
before this change passed the legacy allowlist and so WARNed `5 accounts would be blocked by a rollback …`; that
count described no real rollback target (every `hub-*` tag back to `hub-fallback-2026-10-30` supports Google).
Any non-zero count now, without the override, is a real rollback blocker: send it.

*If this fails:* record the matching safe failure, then go to cleanup:

- ledger message: `./restore-drill.sh safe-failure restore MIGRATION_LEDGER_MISMATCH`;
- constraint message: `./restore-drill.sh safe-failure restore CONSTRAINT_VALIDATION_FAILED`;
- anything else: `./restore-drill.sh safe-failure restore OTHER_SAFE_FAILURE`.

#### Step 11 — `baseline-before` · operator · host · 🟠

*Why:* the workflow tests in the next steps create fixed test accounts and campaigns. This snapshot proves
those fixtures were **absent** from the restored data beforehand, so a test cannot pass by reading real data.
It also records the ledger and constraint state. It runs `restore-drill-baseline.mjs before` in the recovery
driver with `--read-only --pull never`, on the drill network only. It connects as `hub_backup` through a
mode-0600 env file that is wiped on exit. It can run only once, and only before `harness`.

```bash
./restore-drill.sh baseline-before
```

*Expected:* `ok baseline-before snapshot …/baseline-before.json (0600) captured <time>, sha256 <hex>`, then
`next: ./restore-drill.sh harness`.

*If this fails:* the script itself records the safe failure (`baseline` with `FIXTURE_COLLISION`,
`MIGRATION_LEDGER_MISMATCH`, `CONSTRAINT_VALIDATION_FAILED` or `OTHER_SAFE_FAILURE`) and says `do not continue
the drill; run './restore-drill.sh cleanup'`. A fixture collision is a **finding**: never delete or rename
restored identities to make it pass.

#### Step 12 — `harness` · operator · host · 🟠

*Why:* the browser tests need a way to sign in without real OAuth. `harness` does four things:

- builds a test-only image `hub-restore-testbff:<drill-id>` that is the exact r15.2 BFF layers plus the test
  server, and checks those layers and the r15.2 revision label;
- starts it with a random test-auth secret saved to `…/<drill-id>/test-auth.secret` (0600);
- proves the test login works **only** on this test image;
- prints the commands for your Mac.

```bash
./restore-drill.sh harness
```

*Expected:* `ok test image … = exact r15.2 BFF layers + test-server.mjs`, then `ok test authentication works on
the test image only`. Next comes a block starting `Next, on the operator's Mac (never on Oracle), from a CLEAN
checkout of d60b1a9a03d71c47306c06934e8e9d501ea92006:`. Copy the commands **from your terminal**, not from
this page: they contain your real drill directory and SSH target.

*If this fails:* run `./restore-drill.sh safe-failure test-harness TEST_HARNESS_START_FAILED`, then go to
cleanup.

#### Step 13 — Playwright on the Mac, then `playwright-passed` · operator · Mac + host · 🟠

*Why:* this is the real user-workflow proof against restored data. It covers:

- sign-in and authorization denial;
- campaign, character and inventory reads and writes;
- the **cross-character effect** check.

The cross-character effect check is credited **only** by this Playwright run: the rollback probes do not
cover it. So the drill can only be credited if every Playwright spec passes.

Step 4 already did the harness block's "once" line (`npm ci && npx playwright install chromium`). On the Mac,
check that port 8443 is free:

```bash
lsof -nP -iTCP:8443 -sTCP:LISTEN     # must print nothing
```

**Terminal A** (leave it open; it prints nothing while the tunnel is up):

```bash
ssh -N -L 8443:127.0.0.1:8443 ubuntu@<oracle-host>
```

**Terminal B**, in `~/thelemar-r15-2-playwright`: first confirm `git rev-parse HEAD` prints exactly
`d60b1a9a03d71c47306c06934e8e9d501ea92006` and `git status --porcelain --untracked-files=all` prints nothing. Then paste the
three lines printed by `harness`. With the
defaults they look like this:

```bash
export HUB_TEST_AUTH_SECRET="$(ssh ubuntu@<oracle-host> cat /home/ubuntu/.local/state/thelemar-hub/restore-drill/<drill-id>/test-auth.secret)"
HUB_E2E_ORIGIN=https://localhost:8443 npx playwright test --config playwright.hub.config.ts \
  test/e2e/hub/private-v1.spec.ts \
  test/e2e/hub/private-v1-character-campaigns.spec.ts \
  test/e2e/hub/character-sheet-party-inventory.spec.ts
unset HUB_TEST_AUTH_SECRET
```

The secret goes straight into an environment variable and is never shown. Do not `echo` it.

*Expected:* Playwright ends with `<n> passed` and no `failed` and no `flaky` lines. Close terminal A
(Ctrl-C). Then, on the host:

```bash
./restore-drill.sh playwright-passed     # expected: next: ./restore-drill.sh rollback
```

*If this fails:*

- **Any spec failed.** Run `./restore-drill.sh playwright-failed` on the host. It records `workflows
  WORKFLOW_FAILED` and prints `STOP: Playwright failed: the drill has failed. Run … cleanup …`. Then go to
  cleanup.
- **Result is `flaky`, or the tunnel or the secret fetch failed.** Do not mark anything yet. Send the
  Playwright summary lines, which contain no secrets, and wait for a decision. The clock keeps running, so
  stay within the 4 hours.

*Send back:* the Playwright summary lines (`… passed`/`failed`).

#### Step 14 — `rollback` · operator · host · 🟠

*Why:* this proves you could roll back to r15 after restoring this data. It works in four stages:

1. Writes a probe campaign and character through the r15.2 test BFF, then reads them back.
2. Stops and removes the test BFF, so the test-auth image never serves again.
3. Starts the **exact preserved r15** BFF/static with the campaign-rules-policy switch set to the `.env.hub`
   value, as production r15 runs (its `compose.hub.yml` passes it through). It checks `/api/meta` advertises
   `campaign.rules_policy.v1` exactly when that switch is `true`, reads the probe data as an authenticated
   user, and confirms the schema stayed at `0014`.
4. Returns to the **exact r15.2** images.

```bash
./restore-drill.sh rollback
```

*Expected:*

- `ok test BFF … stopped and removed`;
- `ok prior r15 BFF /api/meta: campaign.rules_policy.v1 advertised (switch true, as in production)` (or
  `not advertised (switch false, …)`: the same switch value `preflight` printed for both legs);
- `ok prior r15 BFF /api/meta: party_stash.self_service_withdraw.v1 not advertised (stash switch false, …)`;
- `ok r15 left the schema at 0014`;
- `next: ./restore-drill.sh baseline-after`.

*If this fails:*

- **`… image IDs are unknown …`, `preserved r15 images are not on this host …`, or `preflight could not
  determine how production runs r15's HUB_CAMPAIGN_RULES_POLICY_ENABLED` (or
  `…HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED`).** Do not substitute any image or
  value: report it.
- **`… advertises campaign.rules_policy.v1=…, but production runs it with …`** or **`… advertises
  party_stash.self_service_withdraw.v1=…, but production runs it with …`.** A leg is not running as
  production would. Report it.
- **Anything about returning to r15.2.** Run `./restore-drill.sh safe-failure exact-release-return
  EXACT_RELEASE_RETURN_FAILED`.

In both cases go to cleanup afterwards.

#### Step 15 — `baseline-after` · operator · host · 🟠

*Why:* this is the second snapshot, taken on the exact r15.2 application after all test writes. The finalizer
compares it with the first to prove the fixtures appeared only where expected and constraints stayed
validated. It must run after `rollback` and **before** `cleanup`, because cleanup deletes the database.

```bash
./restore-drill.sh baseline-after
```

*Expected:* `ok baseline-after snapshot …/baseline-after.json (0600) …`, then `next: ./restore-drill.sh
cleanup`.

*If this fails:* same as step 11. Then go to cleanup; the drill cannot be credited.

#### Step 16 — `cleanup` · operator · host · 🟠 approved (deletes drill resources)

*Why:* this removes everything the drill created, proves production was not disturbed, and writes the private
RTO record.

- **What it deletes.** Only resources labelled `thelemar.hub.drill=<drill-id>`: the drill containers, network,
  volumes, the test image and temporary tags.
- **The production check.** It compares production container IDs, restart counts, status and start times with
  the `preflight` snapshot.
- **What it wipes.** Credentials, env files and session cookies.

It runs once, and also after a failure. A failed drill always ends here.

```bash
./restore-drill.sh cleanup
```

*Expected:*

```text
  ok   no drill containers, networks, volumes or images remain
  ok   production containers unchanged (IDs, restart counts, status, start times)
  ok   temporary credentials, env files and session cookies deleted
[drill …] evidence /home/ubuntu/.local/state/thelemar-hub/recovery-evidence/hub-rto-<UTC>.json (0600) sha256 <hex>
[drill …] result: passed; RPO <n>s; continuous RTO <n>s
[drill …] next: ./restore-drill.sh finalize   (within 4 h of T0)
```

This does **not** credit the drill.

*If this fails:*

- **`WARN labelled drill resources remain`, or `WARN credential files remain`.** Cleanup is incomplete and
  `CLEANUP_FAILED` is recorded. Send the output. Do not remove anything by hand without a decision.
- **`WARN production container snapshot changed during the drill:` followed by a diff.** STOP and report
  immediately: the drill cannot be credited, and production needs a look.
- **`result: failed`, or `WARN this drill is not creditable …`.** Do not finalize or record. Report it.

*Send back:* everything from the three `ok` lines through `next:`.

#### Step 17 — `finalize` (private) · operator · host · 🟠 · within 4 h of T0

*Why:* this turns the drill state into the single evidence file the production finalizer accepts. First,
`assemble-restore-drill-evidence.py` reads the drill state, both baselines, the registry (whose sha256 must be
unchanged since `preflight`) and the driver binding. It writes `recovery-evidence/hub-restore-drill-<drill-id>.json`
(0600), including all 12 required checks. Then `finalize-restore-drill.mjs --private-only` validates that file
inside the recovery driver, with `--network none --read-only --pull never`, and writes a private summary. No
database is touched.

```bash
./restore-drill.sh finalize
```

*Expected:*

- one JSON line `{"evidenceSha256": "…", "checksNotPassed": [], "safeFailures": 0}` (the list **must** be
  empty);
- `ok finalizer input … (0600) sha256 <hex>`;
- then:

  ```text
    status: private-evidence-finalized
    evidenceSha256: <64 hex>
    operationalRunId: <id>
    completedAt: <time>
    rtoSeconds: <n>
    rpoSeconds: <n>
  ```

- `next (separately approved production write): …/record-restore-drill.sh <drill-id>; then ./restore-drill.sh monitor`.

*If this fails:*

- **`finalization is …s after T0 …`.** The 4 hours have passed and this drill cannot be credited. A new drill
  is needed.
- **`finalizer input assembly failed`, or `the finalizer rejected the evidence`.** `FINALIZATION_FAILED` is
  recorded. The private log is `…/<drill-id>/logs/finalize.log`. Do not paste it; tell the developer it
  exists. A non-empty `checksNotPassed` names the failed checks: send that list.

*Send back:* the six summary lines and the drill id.

---

### Part 3 — crediting the drill (separately approved)

#### Step 18 — Record the drill · operator · host · 🔴 production write, separately approved

*Why:* this is the **only** production write of the whole procedure. It inserts one `hub.operational_runs`
row (`job_type restore_drill`, `status succeeded`), which resets `hub_last_restore_drill_age_seconds`. Before
writing, it re-verifies:

- `finalize` and `cleanup` are ok;
- the evidence and summary are 0600, owned by you, and bound to each other;
- no acknowledgement exists yet;
- the recovery driver is the same one that finalized.

It connects as role `hub_operations` to `db:5432/hub` on the production private network. It builds the
password into a 0600 env file that is wiped on exit, and never shows it. There is no `--yes`: you must type
the confirmation yourself on an interactive terminal. Run it from the **same** pin checkout.

```bash
cd ~/hub-drill-pin/deploy/hub
./record-restore-drill.sh <drill-id>
```

*Expected:*

- `ok evidence … bound by the private summary`;
- `ok recovery driver …`;
- `ok production operations target: role hub_operations on db:5432/hub via <network> (password from …/.env.hub, not shown)`;
- an explanation ending in `To proceed type exactly:  RECORD <drill-id> <evidenceSha256>` and a `>` prompt.

Type that exact line. On success it prints:

- `status: operational-evidence-acknowledged`;
- `drillId`, `operationalRunId`, `drillCompletedAt`, `acknowledgedAt`, `rtoSeconds` and `rpoSeconds`;
- `acknowledgement …-acknowledgement.json (0600). next: restore-drill.sh monitor`.

*If this fails:*

- **`confirmation did not match; nothing was written`.** Safe: rerun and type it exactly.
- **`HUB_OPERATIONS_DB_PASSWORD is not set …`.** Nothing was written. Report it.
- **`no operational acknowledgement … Retry only with this same summary …`.** The write may or may not have
  happened. With your approval, rerun the same command once; it reuses the same summary and run ID, so it
  cannot create a second row. If it still fails, STOP: resolving it needs a separately authorized read-back.
  The private log is `…/<drill-id>/logs/record.log`; do not paste it.
- **`already has an operational acknowledgement`.** It is already recorded. Go to step 19.

*Send back:* the success lines (no secrets are printed).

#### Step 19 — Verify the metric · operator · host · 🟢 (may ask for your sudo password)

*Why:* this proves the release gate now sees a fresh drill. It reads the metric with the metrics token, which
is kept in a temporary file and never shown. Then it starts the regular host monitor once (`sudo systemctl
start thelemar-hub-monitor.service`) and shows its last log lines.

```bash
cd ~/hub-drill-pin/deploy/hub
./restore-drill.sh monitor
```

*Expected:* `ok hub_last_restore_drill_age_seconds=<n> (monitor limit 3024000 = 35 days)`, the monitor's log
lines, then `ok monitor command succeeded`. `<n>` must be roughly "now minus `completedAt` from step 17",
measured in minutes or hours. Until the previous credited row is 35 days old it also passes the limit, so **a
small `<n>` is the real proof**.

*If this fails:*

- **`metrics returned HTTP …`, or a large `<n>`.** Send the line.
- **`monitor command failed`.** Send the monitor's log lines; it names the failing check.

#### Step 20 — Report and update the docs · operator → developer

*Send back:*

- the drill id and archive filename;
- RPO, continuous RTO and `rtoSeconds`;
- the `evidenceSha256` and the `hub-rto-<UTC>.json` sha256;
- the operational run id;
- the metric line.

The developer then updates the "Last drilled" headers here and in [Oracle operations](oracle-operations.md),
and the R-05 row in `docs/hub/risk-register.md`. They record names and SHA-256 values only, never file
contents. After that, `~/hub-drill-pin` may be kept for the next drill or removed. The driver directory
under `recovery-driver/` and all evidence files stay.

---

### If anything fails during the drill

1. **Stop typing phase commands.** Do not rerun the failed phase: phases run once. Do not fix it by hand, and
   do not start a new `preflight`, which refuses while this drill is unfinished.
2. Run `./restore-drill.sh status` and send its output: the drill id, the `phase=result` lines and any
   remaining drill containers.
3. If the failing phase did not record a safe failure itself, record one with
   `./restore-drill.sh safe-failure <phase> <code>`. The values are checked against `recovery-evidence.js`:
   - phases: `archive restore baseline test-harness workflows exact-release-return cleanup finalization`;
   - codes: `ARCHIVE_SELECTION_FAILED ARCHIVE_HASH_MISMATCH DECRYPTION_FAILED RESTORE_FAILED
     MIGRATION_LEDGER_MISMATCH CONSTRAINT_VALIDATION_FAILED FIXTURE_COLLISION TEST_HARNESS_START_FAILED
     WORKFLOW_FAILED EXACT_RELEASE_RETURN_FAILED CLEANUP_FAILED FINALIZATION_FAILED OTHER_SAFE_FAILURE`.

   The script records these automatically: `baseline-*` failures, `playwright-failed`, incomplete cleanup and
   finalization failures. Step-specific suggestions are given above.
4. Run `./restore-drill.sh cleanup` (step 16). A failed phase leaves its resources in place for inspection
   until then.

**Cleanup guarantees.** Cleanup touches only Docker objects labelled `thelemar.hub.drill=<drill-id>`. It never
touches production containers, volumes, networks, timers or the database, and it proves this with the
before/after snapshot. A failed drill is recorded locally as `result: failed` and is never credited. The next
attempt is a fresh `preflight` with a new T0.

### Stop conditions

Stop, do not continue, and report if any of these happen:

- step 1 shows anything but `VERDICT r15_2_pins=ACCEPT r15_rollback_images=ACCEPT` and
  `qualifying_release_dirs=1`;
- any `STOP:` line, from any script;
- `preflight` WARNs that the r15 rollback images are missing or unknown, or that earlier drill containers
  exist;
- a fixture collision, a non-`0014` ledger, or unvalidated constraints;
- any Playwright spec fails or is flaky;
- `cleanup` reports remaining resources, remaining credentials or a changed production snapshot;
- `finalize` reports a non-empty `checksNotPassed`, or the 4 hours have passed;
- the Hub's public site misbehaves at any point during the drill;
- you are unsure what a message means.

### Files the drill leaves behind

All of these are private and stay on the host: never commit or paste their contents. Only names and SHA-256
values go into documentation. `$STATE` below is `~/.local/state/thelemar-hub`.

| File | Written by | Mode |
|---|---|---|
| `$STATE/recovery-driver/<PIN_SHA>/manifest.json`, `evidence.json`, `binding.tsv` | step 6 | 0600 |
| `$STATE/restore-drill/<drill-id>/`: `vars`, `phases`, `safe-failures`, `prod-snapshot*.txt`, `logs/` | steps 8–17 | directory 0700 |
| `$STATE/restore-drill/<drill-id>/rollback-auth.env` (only with the `ROLLBACK_AUTH_ALLOWED_SUBJECTS` override) | step 8; wiped by step 10 or cleanup | 0600 |
| `$STATE/restore-drill/<drill-id>/test-auth.secret` | step 12; deleted by cleanup | 0600 |
| `$STATE/restore-drill/<drill-id>/baseline-before.json`, `baseline-after.json` (+ `logs/baseline-*.log`) | steps 11 and 15 | 0600 |
| `$STATE/recovery-evidence/hub-rto-<UTC>.json` (RTO record, *not* the finalizer input) | step 16 | 0600 |
| `$STATE/recovery-evidence/hub-restore-drill-<drill-id>.json` (finalizer input) | step 17 | 0600 |
| `$STATE/recovery-evidence/hub-restore-drill-<drill-id>-summary.json` (private summary) | step 17 | 0600 |
| `$STATE/recovery-evidence/hub-restore-drill-<drill-id>-acknowledgement.json` | step 18 | 0600 |

## E-only recovery tooling: source candidate, not operational admission

The reviewed recovery helpers and witnessed-recording modules are integrated here for source review only.
They are never-deployed tooling, not a selected E release, a qualified operations image, or permission to
execute a drill or write freshness evidence. The portable commands below do not constitute an admitted
E-only method. In particular, legacy component finalization alone cannot establish whole-run completion.
No actual modified-tool source commit, image, method/input/qualification fingerprint, or operational
material is admitted by this integration, which merged it as source only; it remains unqualified and
never-deployed. M/FULL-B, activation, physical acceptance, and private-launch holds remain unchanged;
programme OPEN / private-launch NO-GO.

This tooling describes no current deployment state and is merged on the r18 integration line as source only;
it is not part of any tagged or deployed release. The drill procedure above targets the protocol-6 r15.2
release (ledger `0001`-`0014`); r18 (protocol 7, ledger `0001`-`0016`) was deployed on 2026-12-04 and r19 (same protocol and ledger) replaced it
the same day.
Confirm the real deployed identity on the host before any operation.

The tooling's pinned application boundary is the historical D/r11f source
`4578c8671a7b05066fb9a19411cb8a31cdd753ef`, protocol 5, required migration `0009`, and the BFF/static
image pair specified below. That pin is intentional and is not any protocol-6 release (r13, r14b or r15.2).
`original` admission and the exported baseline API the tooling imports reject any restore whose ledger is not
exactly `0001`-`0009`, so they cannot admit a `0014` (or later) restore. The `before`/`after` CLI phases used by
the drill procedure above instead select their target from `server/src/restore-drill-targets.json` (default
r15.2); migration `0015` existing in source does not change any pinned historical ledger.
Both baseline and legacy validation accept only the source-derived logical
`0001`-`0009` ledger digest
`6149200af5c833099bf21bf240630e3722404c8bf15c2d5ed42af1fc156bbab6`.
The inherited `336970aa629b4dbbdfe5bc001068d05a5a2b6e6fea8d5ba78c54bba1d0e3a747` expectation is
incorrect, not an alternate accepted ledger. It came from a 65-character typo in the 0009 test checksum
(`7894877510e44…`; the real checksum is `789487751e44…`). `HubRecoveryEvidence` now recomputes the digest
from the actual `server/migrations/0001`-`0009` files, so a reintroduced typo fails `test:unit`. The r11f
entry in `server/src/restore-drill-targets.json` carries the same corrected digest; no drill could have passed
against the inherited value, so this corrects a pin rather than rewriting recorded drill evidence.
No migration or restored ledger row is repaired by this change.
Source migrations 0015 and 0016 are unapplied proposals outside this tooling's pinned boundary. A future
restore whose exact released migration set includes 0016 must verify its named-modifier operation-version
constraint, preserve v1 history, and treat any persisted v2 direct named-modifier operation as a rollback
compatibility boundary ([ADR 0023](../adr/0023-typed-named-modifier-operations.md)) rather than assuming an
older application can replay it.
Restores of a 0016+ database must be validated with the protocol-7 application; a protocol-6 binary must not
be pointed at a restored database containing v2 named-modifier rows or `_hubNamedModifierProtocolVersion: 2`
documents.

| Source surface | Bounded responsibility |
|---|---|
| `server/scripts/restore-drill-baseline.mjs` | Preserves legacy `before`/`after` output; adds `original` admission for untouched restored state before reconciliation, fixtures, repair, or application startup. Checks exact ledger, PG17 schema/index identity, entitlement consistency, an original active operator, no fixed-identity collision and no connected application role. |
| `server/scripts/restore-drill-readback.mjs` | Exact-pair `r11e`/`current-d` readback using the same supplied owner/player/outsider sessions and pinned installed toolchain; bounded input, actual BFF database address/role checks, and explicit cleanup errors. Not a new session issuer or acquisition mechanism. |
| `server/src/recovery-evidence.js` and unchanged `server/scripts/finalize-restore-drill.mjs` | Strict corrected ledger validation and existing legacy component output. The unchanged finalizer file can propagate honestly modified tool identities; its corrected dependency graph is not unchanged M3867. |
| `server/scripts/e-witnessed-completion.mjs` | Pure `prepareWitnessedCompletion` and `validateWitnessedOperationalReadback` APIs; control/terminal/preparation schema 2, strict independent tool admission, original clocks and complete whole-record-v2 equality. Preparation is not recording. |
| `server/scripts/e-witnessed-recording.mjs` and `recording-transport.mjs` | `recordWitnessedRun` API with independently acquired context, format-2 private journal, original UUID/payload binding, read-first retry and complete actual-row confirmation through the stock writer. No standalone acquisition CLI is supplied. |

`control.admission.recoveryTools` requires exactly `evidenceFinalizerSourceSha`,
`recoveryOperationsSourceSha`, and `recoveryOperationsImageId`. The two actual lowercase 40-hex source
identities must agree; the exact image is `sha256:` plus 64 hex. Independent admission must bind them,
the exact method/input/qualification fingerprint, and the complete source/tool/image/cap manifests outside
the candidate bundle. Matching producer strings, a file digest, an old M label, or a truncated manifest hash
cannot supply that admission. Stock `operations-evidence.mjs`, `pg-env.mjs`, and the finalizer file remain
unchanged. The existing operations Dockerfile requests the scripts and shared validator at build time.
The inherited Dockerfile-specific ignore omitted the validator; the source correction admits only its
`server/src` parent and `server/src/recovery-evidence.js`, not all of `server/src`. The permission smoke now
copies those same rules as `server/ops.Dockerfile.dockerignore` beside the actual `server/ops.Dockerfile`
used in its temporary build context. These are unexecuted packaging-source corrections, not a successful
normal-context build, qualified image or evidence that an existing deployed image lacks the validator.
A real normal-context build and the permission smoke still require separate approval and qualification.

The pending recorder cleanup refactor preserves its primary failure while independently attempting both
owned descriptor closes. Any release/close failure refuses a successful terminal return and surfaces safe
coded failures in the `AggregateError` cause of `OWNED_LOCK_RELEASE_FAILED`. Unresolved primary
writer/custody errors retain an existing lock rather than stealing or recreating it; a failure after
successful unlink still refuses success without pretending the lock remains. This new source/test delta
is not covered by earlier unit results and requires retained review and separate execution approval.

### Approved E-only timing term; actual method remains unadmitted

The E-only endpoint decision is made: one continuous clock starts before archive selection/access and ends
only after authenticated isolated restore, untouched original-state/operator/rights checks, exact D roles
and authenticated fixture workflows, genuine preserved-r11e probes and exact D return, owned resource/
temporary credential/session cleanup, legacy finalizer exit, complete output capture, and durable storage
of **all required run evidence/output**. Whole-run completion is independently observed after those actions.
Original backup RPO must be <=24 hours and the included continuous RTO <=4 hours, checked in milliseconds.

Subsequent observer completion-receipt issuance/persistence, deterministic record preparation and later
database acknowledgement are explicitly outside that four-hour interval. They are nevertheless mandatory
before the refresh is accepted. A delayed or failed receipt/ACK can leave an under-four-hour recovery
unaccepted. Preserve the SAME original run ID, whole completion timestamp/duration and original evidence;
never reset a clock, substitute ACK-time freshness, reclassify required output, rerun finalization to get a
replacement UUID, or upgrade an old summary, journal or component-only row into whole-run evidence.
This endpoint choice does not admit an actual method, input, fingerprint, source/image, or operation.

The chosen boundary relies on a trusted independent attestor/control plane, not native equivalence or
hostile-writer proof. Actual authenticated acquisition, original trace/late-UUID custody, source-to-serving
tool/image qualification, registry/filesystem/process assumptions, complete resource-graph caps, restored
nine-migration database, paired actual-image/same-session workflows, drill cleanup, full-row SQL ACK and
monitor/release-consumer admission remain required. Do not start a new verifier/controller/issuer framework
to fill missing material. See [the dedicated recovery gates](../testing.md#isolated-e-only-recovery-source-gates)
for narrowly attributed private qualification and separately authorized future repository commands.

## Backup

Requirements:

- read-only backup database role;
- separate operations-evidence role;
- base64 32-byte encryption key from secret manager;
- destination outside application runtime/host in production.

Local reference:

```bash
HUB_BACKUP_ENCRYPTION_KEY="$(openssl rand -base64 32)" \
docker compose --env-file .env.hub -f compose.hub.yml --profile backup \
  run --interactive=false -T --rm --no-deps --pull never backup
```

The script:

1. writes a temporary custom-format `pg_dump`;
2. encrypts via AES-256-GCM with random 12-byte IV;
3. writes mode 0600 with `HUBENC1` envelope and authentication tag;
4. deletes plaintext temporary data;
5. prints filename/size/SHA-256;
6. records successful/failed bounded evidence through `hub_operations`.

Store the encryption key separately from backup archives.

## Restore drill

`deploy/hub/restore-drill.sh` scripts the isolated phases of this drill on the Oracle host (target, preflight,
import, validate, harness, rollback, optional migration-window exposure, cleanup). It labels and removes only its
own drill resources and writes private RTO evidence. It never writes the production `restore_drill` row: freshness
is still recorded only through the finalizer path under [Prove the restored service](#prove-the-restored-service).

### Restore drill targets

Every exact identity a drill is checked against lives in one reviewed registry,
`server/src/restore-drill-targets.json`: per release tag, the source SHA, protocol, required/applied migrations,
migration-ledger SHA-256, BFF/static image IDs, and the rollback leg: the previous release (`previousRelease`)
for protocol-6 targets, or the protocol-7 qualified fallback (`rollbackFallback`) for protocol-7 / `0015`+
targets (see [post-deploy repin](#post-deploy-repin-after-the-r18-schema-window-release-succeeded)). The
operator script, `restore-drill-baseline.mjs`, and `finalize-restore-drill.mjs` all select a target explicitly
(`RESTORE_DRILL_TARGET=<release-tag>` for the script and baseline, or the baseline's `--target <release-tag>`;
`releaseTag` in the evidence for the finalizer) and stop on an unknown tag. Evidence without `releaseTag` is the historical r11f record and is
validated against the r11f entry exactly as before.

> **Post-deploy repin (2026-12-04).** r18 was deployed. The r18 entry printed on the host by
> `./restore-drill.sh print-target-entry --release-tag hub-staging-2026-11-30-r18` is pinned in the registry in
> the repository (repin commit), with `defaultTarget` r18 and `rollbackFallback` fallback C
> (`hub-fallback-2026-11-30`); the host pin checkout update and recovery-driver rebuild (recipe steps 3–4) are
> pending. The r15.2 paragraph below describes the default before that repin.
>
> **r19 (2026-12-04).** r19 (`hub-staging-2026-12-04-r19`) is deployed (typed actions enabled 2026-12-05), but the
> registry has no r19 entry and `defaultTarget` is still r18. An r19 post-deploy repin has not been decided or
> done; until it is, the next drill (due by 2027-01-08) targets r18 unless this decision is made first.

The default target was `hub-staging-2026-11-29-r15.2` (`d60b1a9a03d71c47306c06934e8e9d501ea92006`, protocol 6,
migrations `0001`-`0014`; ledger SHA-256 pinned from the migration files and re-derived by a unit test). Its
BFF/static image IDs exist only on the Oracle host, so they were captured read-only (step 1) and landed in a
reviewed pin commit (step 2), together with the r15 (`hub-staging-2026-11-28-r15`,
`0978db25405fc26512ec5b785cd6a5bd5e5a5e61`) BFF/static images `release.sh` preserved for the rollback leg. A
target whose image IDs are still `null` fails closed in every consumer: `./restore-drill.sh target`,
`preflight`, the baseline, and the finalizer stop with
`Restore drill target <release-tag> has no reviewed BFF image ID pin; capture it read-only (see
backup-restore.md) and land a reviewed commit.` Never type an image ID into an environment variable to get
past this: an environment value may only restate a reviewed pin.

The previous default, `hub-staging-2026-11-28-r14b` (`4883bde0a79fa3afa72a386f9df0136d87643923`, r13 preserved,
same ledger), stays in the registry with its reviewed pins, and `hub-staging-2026-11-27-r13`
(`f5ea711ab1a6645090e6bb431e785ce95d1475f5`, r12 preserved, same ledger) stays unpinned and failing closed. Either
is selectable with `RESTORE_DRILL_TARGET=<release-tag>`, but only for a drill while that release is the running
one, which neither has been since r15.2 was deployed.

`hub-staging-2026-11-29-r15.1` (`c2911260e6c672a61dc4a6037037044b4258cf06`) is **not** a target: it was tagged but
superseded by r15.2 before deployment. `hub-staging-2026-11-27-r14` (`33059ad4bf031d910f9e758fc16f8f2e8a116bac`)
is not one either: it was superseded by r14b before deployment (HIGH CVE in its BFF image). The registry has
neither, and every consumer stops with `Unknown restore drill target`. Never add or pin them.

#### Capture the r15.2 image IDs (read-only)

On the Oracle host, as `ubuntu`. These commands only read release state and Docker metadata:

```bash
ls -d "$HOME"/.local/state/thelemar-hub/releases/*-hub-staging-2026-11-29-r15.2-*
# a dry-run directory (status=dry-run, dry_run=true) may also exist: ignore it
release_dir="<the one directory whose state says status=succeeded, dry_run=false>"
awk -F '\t' '$1 ~ /^(status|dry_run|requested_tag|target_sha|candidate_image_[23]|deployed_(bff|static)_image_id)$/ ||
  $1 ~ /^previous_(sha|tag|image_[23]_id|image_[23]_preservation_ref|images_preserved)$/' "$release_dir/state.tsv"
# the running Hub services must be on the same images
for svc in bff static; do
  docker ps --filter label=com.docker.compose.project=thelemartools-hub \
    --filter "label=com.docker.compose.service=$svc" --format '{{.ID}}' | xargs docker inspect --format '{{.Image}}'
done
docker image inspect --format '{{.Id}} {{index .Config.Labels "org.opencontainers.image.revision"}}' \
  "<candidate_image_2 from state.tsv>"
```

Accept the values only if: `status=succeeded`, `dry_run=false`, `requested_tag=hub-staging-2026-11-29-r15.2`,
`target_sha=d60b1a9a03d71c47306c06934e8e9d501ea92006`; `candidate_image_2` equals `deployed_bff_image_id` and the
running `bff` image; `candidate_image_3` equals `deployed_static_image_id` and the running `static` image; and the
BFF revision label is exactly `d60b1a9a03d71c47306c06934e8e9d501ea92006` (the static image carries no revision
label). Anything else is a stop: report it, do not choose an image. The `previous_*` rows identify the preserved
r15 (`0978db25405fc26512ec5b785cd6a5bd5e5a5e61`) images that the rollback leg uses; they may also be pinned in
the same reviewed commit as the r15 `previousRelease` entry, otherwise the script accepts only that
release.sh preserved-image record (preserved refs resolving to the recorded IDs, BFF label = r15 SHA) and the
rollback leg stops if it is absent.

Land the two IDs (and optionally the r15 pair) as a reviewed commit to `restore-drill-targets.json`, then check
`./restore-drill.sh target` from that clean checkout prints `every pin the drill and finalizer require is
reviewed`.

#### Where the pins must be present before T0

- `restore-drill.sh` reads the registry next to it, so run it from a clean checkout of the reviewed pin commit
  (the r15.2 release tree carries an older copy of both, whose registry has no r15.2 target).
- `restore-drill-baseline.mjs` and `finalize-restore-drill.mjs` do not run from the deployed release. They run
  from the never-deployed recovery-driver operations image described under
  [Prepare exact-version application inputs](#prepare-exact-version-application-inputs-before-t0), and the
  finalizer requires `evidenceFinalizerSourceSha` and `evidenceFinalizerImageId` to equal that image's source
  SHA and ID. The r15.2 release's own operations image carries that older registry (no r15.2 target) and cannot
  baseline or finalize an r15.2 drill. No new Hub release is needed, but before T0 build the recovery-driver
  image from the reviewed pin commit (or a reviewed descendant) and give it a fresh mode-0600 never-deployed manifest with reviewed
  driver qualification evidence. Otherwise the drill cannot be finalized inside its four-hour RTO.
- `mw-expose`/`mw-close` measure the `0010`-`0014` migration window on a `0009` copy. They refuse every target
  that restores a later archive, including r15.2.
- DRILL-REPIN's forward-copy leg (`fwd-migrate`/`fwd-prove`) additionally needs, before T0: the annotated r18
  tag fetched into the production checkout's refs, its Dockerfile base image present locally, and fallback C's
  exact images with the mode-0600 `qualified-fallback.json` (see
  [DRILL-REPIN](#drill-repin-for-r18-migration-0016)).

### DRILL-REPIN for r18 (migration 0016)

> **Status: pre-deploy DRILL-REPIN completed 2026-12-04.** Credited drill `20261204T101555Z-5cc4d2` (deployed
> r15.2, recovery driver built from pin `5c2725a74`) passed Playwright 9/9 and the r15 rollback leg, and its
> forward-copy leg passed: `fwd-migrate` applied exactly `0015` and `0016` from `hub-staging-2026-11-30-r18`
> (ledger `0001`-`0016` SHA-256 `8dfeb6c9…1ba6`, semantic-operation history unchanged, all version 1) and
> `fwd-prove` served protocol 7 from fallback C's exact images with the ledger unchanged. Credit expires about
> **2027-01-08**; see the [2026-12-04 evidence](#2026-12-04-oracle-evidence-r152-drill-with-drill-repin). The
> r18 was deployed on 2026-12-04 (evidence `20261204T111149Z-hub-staging-2026-11-30-r18-411965`). For the
> [post-deploy repin](#post-deploy-repin-after-the-r18-schema-window-release-succeeded), the registry entry is
> pinned in the repository (repin commit); the host pin checkout update and recovery-driver rebuild (recipe
> steps 3–4) are **pending**. The procedure below is kept as the reusable recipe for any rerun.

r18 applies migrations `0015` and `0016` (protocol 7) as a
[forward-fix release](deploy-promote.md#forward-fix-release-migrations-the-previous-application-cannot-run-against)
in a SCHEMA-WINDOW on or before **2026-12-27**. Release preflight refuses a drill older than 35 days, so
DRILL-REPIN had to be completed and credited **before 2026-12-27**, not after the release; the current credit
(`20261204T101555Z-5cc4d2`) expires about **2027-01-08**.

What DRILL-REPIN must prove:

1. **A fresh credit.** A credited isolated restore drill of the deployed release, using the procedure above, late
   enough that its 35-day credit covers the window and the period until the first post-r18 drill.
2. **`0016` validated with a protocol-7 application.** On the isolated restored copy only, migrations `0015` and
   `0016` are applied by a migrate image built from the r18 tag's source (a source-identical rebuild, see
   [provenance](#what-fwd-migrate-and-fwd-prove-do)), and the restored service is proved with fallback C's
   exact protocol-7 images: the named-modifier
   operation-version constraint holds, v1 history is preserved, and persisted v2 history and
   `_hubNamedModifierProtocolVersion: 2` documents are read only by protocol-7 binaries.
3. **Never a protocol-6 binary against a `0015`+ copy.** No leg may point r15.2, r15, r14b, B or any other
   protocol-6 image at a restored database at schema `0015` or later. After r18, a drill's rollback leg must be a
   protocol-7 binary (the qualified fallback C, with the contract-derived switches), not the protocol-6 previous
   release.

Status: **pre-deploy leg performed and credited; post-deploy repin registry pinned, host steps pending.**
`restore-drill.sh` carries the
forward-copy leg (`fwd-migrate`, `fwd-prove`), the `rollbackFallback` registry shape and the read-only
`print-target-entry` described below, with unit tests. That tooling is merged and pushed at `5c2725a74`, and its
forward-copy leg ran on the Oracle host in credited drill `20261204T101555Z-5cc4d2`. After the 2026-12-04 r18
release, `print-target-entry` ran on the host and produced the r18 entry, which is pinned in the registry in the
repository (repin commit); the host pin checkout update and recovery-driver rebuild (recipe steps 3–4) are
pending. Any rerun needs a reviewed,
pushed pin commit (`<PIN_SHA>` below) and explicit operator approval. Do not improvise any part of it with raw
Compose, `docker run` or an ad hoc migration command.

#### Order and timing

The order is: tag r18 → DRILL-REPIN (pre-deploy) → SCHEMA-WINDOW release → post-deploy repin.

- **The r18 tag first.** `fwd-migrate` builds the migrate image from the r18 tag, so the annotated r18 tag must
  already exist and be pushed. It is **not** necessarily the commit the r18 qualification ran on: it is whatever
  reviewed descendant of fallback C is tagged. For r18 that is `hub-staging-2026-11-30-r18` (annotated object
  `874003fc5fd898f701eb9745c807fb3ca18d3151`, commit `eaa97da2a52a56b4a2fdc1272557780263220ee0`): C plus docs and
  the `server/Dockerfile` `zlib1g` security patch. The tool hard-codes no SHA. It resolves the tag you give it, requires C's source SHA (read from the
  qualified-fallback manifest) to be an ancestor of the tag's commit, and requires that commit's
  `server/migrations` to be exactly `0001`-`0016` with the ledger SHA-256 equal to
  `SOURCE_0016_MIGRATION_LEDGER_SHA256` in `server/src/restore-drill-targets.js` (re-derived from the migration
  files by a unit test).
- **Fallback C on the host first.** [deploy-promote step 5](deploy-promote.md#r18-qualification-and-release-order-fallback-c)
  (C's exact images and the mode-0600 `qualified-fallback.json` in `~/.local/state/thelemar-hub/recovery/`) must be
  done. `fwd-migrate` and `fwd-prove` stop without them.
- **DRILL-REPIN is deploy-promote step 7.** It is one **credited** drill of the then-deployed r15.2 target (protocol 6,
  `0001`-`0014`), run with the [step-by-step procedure](#next-drill-r152-isolated-restore-drill--step-by-step-operator-procedure),
  credited **before 2026-12-27** and late enough that its 35-day credit covers the window and the weeks until the
  first post-r18 drill. The forward-copy leg is inserted between step 15 (`baseline-after`) and step 16
  (`cleanup`).

#### Why the forward-copy leg sits between `baseline-after` and `cleanup`

The credited drill's own legs (validate, harness, Playwright, rollback to r15 and back to r15.2, both baselines)
are complete and recorded by then, so nothing the forward copy does can alter the credited phases, vars,
baselines or finalizer input: the finalizer reads only those, and the forward copy writes its own private
`fwd-copy-evidence.json` (mode 0600) in the drill directory. A forward-copy failure therefore does not change the
credited result; it means DRILL-REPIN's `0016` proof failed and must be rerun on a new credited drill. Before
`cleanup`, the restored copy still exists, so no second restore is needed. The extra phases use the same
four-hour RTO budget (T0 → `finalize`); `fwd-migrate` includes an image build, so budget about 30 minutes for both
phases and do not start them if less than an hour remains. `fwd-migrate` refuses after `cleanup`, after
`mw-expose`, on any target other than the registry's `defaultTarget`, and on anything but a protocol-6 `0014` copy.

#### What `fwd-migrate` and `fwd-prove` do

`./restore-drill.sh fwd-migrate --r18-tag <R18_TAG>`:

1. Read-only checks first (a STOP here leaves the drill unchanged and the phase may be retried): the
   qualified-fallback manifest (mode 0600, protocol 7, `schemaCompatibleThrough` at least `0016`, exact image IDs,
   its tag/tree matching the production checkout's objects), C's contract-derived switches from C's own
   `compose.hub.yml`, the r18 tag (annotated `hub-*`, C is an ancestor, migrations exactly `0001`-`0016` with the
   pinned ledger), and the copy's ledger equals the credited `0014` ledger.
2. Builds the migrate image from a clean `git archive` of the tag's commit (never a working tree) with the tag's
   own `server/Dockerfile`, `--pull=false`, and the build arguments `release.sh` passes through
   `compose.hub.yml` (`VERSION`, `VCS_REF`, `NPM_REGISTRY` from `.env.hub`; the registry value is never printed).
   Because it uses the tag's `server/Dockerfile`, the image includes whatever that Dockerfile carries, for example
   the `zlib1g` patch.
3. Stops every drill BFF, static and edge container, checks that only the drill database is still running, and
   writes the private marker `<drill dir>/schema-forwarded`. From here every phase that would start a protocol-6
   image or touch the copy (`import`, `validate`, `harness`, `rollback`, `baseline-*`, `mw-expose`,
   `fwd-migrate`) refuses; `cleanup` still works.
4. Runs `migrate.mjs plan` (must list exactly `0015,0016` pending), `migrate.mjs apply` (must apply exactly those)
   and `grant-roles.mjs` with that image, as the drill's own validate leg does.
5. Proves the ledger is exactly `0001`-`0016` and equals `SOURCE_0016_MIGRATION_LEDGER_SHA256`;
   `semantic_operations_version_contract_check` exists and the v1-only check is gone; every pre-existing row
   satisfies the new check (`VALIDATE CONSTRAINT` inside a transaction that is rolled back, so the copy stays
   `NOT VALID` exactly as `release.sh` leaves production); semantic-operation counts per version are unchanged and
   all version 1; no character document carries `_hubNamedModifierProtocolVersion: 2`.

`./restore-drill.sh fwd-prove` then starts fallback C's **exact** BFF and static images from
`qualified-fallback.json` (refusing if they are missing, or if the manifest changed since `fwd-migrate`) against
the forwarded copy, with C's contract-derived rules-policy and stash switches and DM typed actions off, exactly
as `release.sh`'s qualified-fallback recovery would. It checks readiness, exact images, test-auth off, both
switches, the static page, `/api/meta` `protocolVersion: "7"`, that the credited drill's probe campaign and
character are present, and that the ledger did not move. It then stops C and writes
`fwd-copy-evidence.json`. The proof is unauthenticated: the drill's signed test sessions were wiped at the end
of `rollback`, and production images cannot mint new ones. Authenticated protocol-7 reads are covered by C's
qualification (deploy-promote step 4).

**Migrate-image provenance (do not overclaim).** The evidence records
`migrateImageProvenance: "source-identical-rebuild"` and says so in plain words, and both phases print the same
caveat. The image is built from the same source as r18, but it is **not** the image `release.sh` will deploy:
`release.sh` builds its own images later on the host with `compose build` from its checkout, at a different
time, with no `SOURCE_DATE_EPOCH`, so the image IDs are not guaranteed to be equal and the tool never asserts
that they are. What DRILL-REPIN proves is that the r18 source's migrations apply cleanly to a restored copy of
production data, and that C serves the result.

#### Procedure (pre-deploy, deploy-promote step 7)

Before drill day (with steps 1-7 of the [step-by-step procedure](#next-drill-r152-isolated-restore-drill--step-by-step-operator-procedure)):

1. **Developer, Mac.** The DRILL-REPIN tooling commit is reviewed and pushed to a pin branch; that commit is
   `<PIN_SHA>` for steps 3, 5 and 6 of the step-by-step procedure (it must still carry the reviewed r15.2 pins).
2. **Operator, host, 🟠 approved.** Create the host pin checkout `~/hub-drill-pin` at `<PIN_SHA>` (step 5; never
   run anything from `/home/ubuntu/ThelemarTools`) and rebuild the recovery driver from it (step 6). Then:

   ```bash
   R18_TAG=hub-staging-2026-11-30-r18
   # same ref-only fetch release.sh performs; it changes no working-tree file
   git -C /home/ubuntu/ThelemarTools fetch --no-tags origin "refs/tags/$R18_TAG:refs/tags/$R18_TAG"
   git -C /home/ubuntu/ThelemarTools cat-file -t "refs/tags/$R18_TAG"           # tag
   git -C /home/ubuntu/ThelemarTools rev-parse "refs/tags/$R18_TAG"             # 874003fc5fd898f701eb9745c807fb3ca18d3151
   git -C /home/ubuntu/ThelemarTools rev-parse "refs/tags/$R18_TAG^{commit}"    # eaa97da2a52a56b4a2fdc1272557780263220ee0
   stat -c '%a %n' ~/.local/state/thelemar-hub/recovery/qualified-fallback.json  # 600 …
   git -C /home/ubuntu/ThelemarTools show "refs/tags/$R18_TAG:server/Dockerfile" | grep -m1 '^FROM'
   docker image inspect --format '{{.Id}}' <that FROM image>                     # present: the build never pulls
   cd ~/hub-drill-pin/deploy/hub && ./restore-drill.sh target                    # pins OK, as in step 7
   ```

   *Send back:* every line. If the tag is not annotated, the base image is missing, or the manifest is missing
   or not `600`, STOP: do not schedule the drill.

On drill day, run steps 8-15 exactly as written. Then, between step 15 and step 16:

3. **Operator, host, 🟠 approved.** Forward the copy:

   ```bash
   cd ~/hub-drill-pin/deploy/hub
   ./restore-drill.sh fwd-migrate --r18-tag "$R18_TAG"
   ```

   *Expected:* `ok` lines for the manifest, the tag (`… peels to …, descends from fallback …, migrations exactly
   0001-0016`), the migrate image (with the "NOT the image release.sh will deploy" caveat), the marker, `planned
   and applied exactly 0015,0016`, `grant-roles completed`, the `0001-0016` ledger, the version-contract check and
   the unchanged v1 history, then `next: ./restore-drill.sh fwd-prove`.
4. **Operator, host, 🟠 approved.** Prove C against it:

   ```bash
   ./restore-drill.sh fwd-prove
   ```

   *Expected:* `ok` lines for C's exact images, switches, test-auth off, static, `/api/meta: protocolVersion 7`,
   probe records, `left the ledger at 0001-0016`, then `forward-copy evidence: …/fwd-copy-evidence.json` and
   `next: ./restore-drill.sh cleanup`.
5. Continue with step 16 (`cleanup`), step 17 (`finalize`) and Part 3 (crediting) exactly as written. Send back
   the drill ID, the `fwd-migrate`/`fwd-prove` output and `stat -c '%a %n' <drill dir>/fwd-copy-evidence.json`.
   The evidence file itself stays on the host.

**If `fwd-migrate` or `fwd-prove` stops.** Stop. Do not retry a phase that got past its read-only checks, do not
start any image by hand, and do not edit the marker or the drill directory. Run `./restore-drill.sh cleanup`
(step 16), then `finalize` if the credited legs passed: the credited result stands, but DRILL-REPIN's `0016`
proof did not complete. Send the STOP line and the last 30 lines of the phase output to the developer; a rerun
needs a new credited drill. A STOP before the marker (`schema-forwarded marker written` not yet printed) changed
nothing and may be retried once the reported problem is fixed.

#### Post-deploy repin (after the r18 SCHEMA-WINDOW release succeeded)

After r18 is the running release, the registry gets its r18 target. Its rollback leg is the protocol-7 qualified
fallback C (`rollbackFallback`), never the protocol-6 previous release.

> **Status (2026-12-04).** r18 is the running release. Steps 1 and 2 are done: the entry printed on the host is
> pinned in the repository (repin commit) with `defaultTarget` r18 and `rollbackFallback` fallback C. Steps 3–4
> (push, host pin checkout update and recovery-driver rebuild) are pending.

The registry rules:

- A protocol-7 or `0015`+ target **must** have `rollbackFallback` (`kind: "qualified-fallback"`, C's tag, label,
  source SHA, protocol 7, BFF/static image IDs) and **must not** have `previousRelease`; older targets the
  reverse. Unknown keys and `null` pins fail closed.
- `preflight` and `rollback` take the rollback images from those registry pins, which must equal
  `qualified-fallback.json`; they never read `release.sh`'s `previous_image_*` records for such a target, and a
  protocol-6 binary is never started against a `0015`+ copy.

Steps:

1. **Operator, host, 🟢 read-only.** From the pin checkout (any clean checkout of a commit carrying this tooling):

   ```bash
   cd ~/hub-drill-pin/deploy/hub
   ./restore-drill.sh print-target-entry --release-tag "$R18_TAG" > ~/r18-target-entry.json
   ```

   It reads exactly one succeeded, non-dry-run `release.sh` state for that tag (deployed BFF/static IDs must
   equal the candidate IDs), checks the tag, the `0001`-`0016` migration set and ledger, and the protocol-7
   qualified-fallback manifest, and prints the registry entry as JSON. Any inconsistency is a STOP. *Send back:*
   the JSON (image IDs and SHAs are not secret).
2. **Developer, Mac.** In a pin commit, add that entry verbatim to `server/src/restore-drill-targets.json` and set
   `defaultTarget` to the r18 tag; update any test that pins the default target; run
   `npm run test:unit -- test/jest/hub/HubRecoveryEvidence.test.js test/jest/hub/HubRestoreDrillScript.test.js`.
   Never type an image ID by hand or supply one through the environment.
3. **Operator, Mac.** Push the pin branch (step 3 of the step-by-step procedure).
4. **Operator, host, 🟠 approved.** Update the host pin checkout to the new `<PIN_SHA>` and rebuild the recovery
   driver from it (steps 5 and 6), then `./restore-drill.sh target` must end with `every pin the drill and
   finalizer require is reviewed` and show `rollback fallback <C tag> (…, protocol 7, qualified fallback)`.
5. The next drill uses the r18 target with the C rollback leg. Its procedure is the step-by-step one with r18 in
   place of r15.2 and C in place of r15; it has no forward-copy leg.

### Define the clocks before touching the archive

- **RPO** measures data age: `drill T0 - selected backup timestamp`. It must be at most 24 hours.
- **Continuous RTO** begins immediately before archive selection/access and ends only after restore, migrations,
  isolated application readiness, authenticated workflow validation, exact-image return, cleanup, and redacted
  private evidence finalization. It must be at most four hours. Do not pause or restart either clock for an
  approval wait, failed attempt, retry, fixture collision, or cleanup delay.

`server/scripts/restore-encrypted.mjs` is an **archive-import-only** helper. It does not write operational
evidence and its successful exit is not a successful restore drill. Use the reviewed recovery-driver
operations image that contains the import-only helper and finalizer; use the target release's exact BFF/static
images and matching test harness for application validation. These are distinct source/image identities and must
be recorded separately.

Do not reset the RTO clock after a failed attempt. Record each safe failure in the private evidence file as
`{ "phase": "<phase>", "code": "<allowed code>", "at": "<ISO timestamp>" }` under `safeFailures`; use an
empty array when there were none; at most 100 records are accepted. Phases are `archive`, `restore`,
`baseline`, `test-harness`, `workflows`, `exact-release-return`, `cleanup`, and `finalization`. Codes are
`ARCHIVE_SELECTION_FAILED`,
`ARCHIVE_HASH_MISMATCH`, `DECRYPTION_FAILED`, `RESTORE_FAILED`, `MIGRATION_LEDGER_MISMATCH`,
`CONSTRAINT_VALIDATION_FAILED`, `FIXTURE_COLLISION`, `TEST_HARNESS_START_FAILED`, `WORKFLOW_FAILED`,
`EXACT_RELEASE_RETURN_FAILED`, `CLEANUP_FAILED`, `FINALIZATION_FAILED`, and `OTHER_SAFE_FAILURE`.
Never include raw error text, credentials, IDs, or restored content. Finalization preserves this bounded list
in the private summary and optional operational evidence details.

### Historical: exact r11f drill (2026-11-02)

The subsections from here through [Prove the restored service](#prove-the-restored-service) record the procedure
used for the exact r11f drill credited on 2026-11-02 (`hub-staging-2026-10-12-r11f`, protocol 5, migrations
`0001`-`0009`). They are kept for the record and remain valid only for that registry target. For r15.2 (and r15), take every identity from the registry entry above, not
from the r11f constants below.

### Prepare exact-version application inputs before T0

Set the source paths to clean reviewed checkouts before the drill. The recovery-driver image is pinned by a
separately reviewed, mode-0600 `never-deployed-recovery-driver` manifest and evidence pair; it is not read from
a release `state.tsv` and must not have a successful deployment record. The r11f checkout must be exactly
`4578c8671a7b05066fb9a19411cb8a31cdd753ef`; Playwright page objects/specs and the test server are run from
that checkout. Use the exact BFF/static IDs below and a separately verified immutable Caddy image ID. Build
the test harness from the exact BFF image and r11f tree; record its resulting image ID. The driver provenance
binds the clean source/tree, operations Dockerfile, lockfile, isolated build result, image ID, and reviewed
driver qualification. These checks/builds are preparation, not restored-workflow evidence.

```bash
drill_id="<drill-id>"
recovery_driver_root="<clean reviewed recovery-driver source checkout>"
driver_manifest="$HOME/.local/state/thelemar-hub/recovery-driver/manifest.json"
driver_evidence="$HOME/.local/state/thelemar-hub/recovery-driver/evidence.json"
driver_binding="$HOME/.local/state/thelemar-hub/recovery-driver/verified-binding.tsv"
r11f_source_root="<clean r11f source checkout>"
r11f_source_sha=4578c8671a7b05066fb9a19411cb8a31cdd753ef
r11f_bff_image="sha256:7dc84ccefba2d58f6f0dc8fc3a47551d0ba8bcd75f847b9742a90cb769aac231"
r11f_static_image="sha256:6318106691636a821735b0b025478846d4fdce1827e5078ea4566dee6fdc3254"
r11f_edge_image="<verified immutable Caddy image ID>"

test "$(stat -c '%a' "$driver_manifest")" = "600"
test "$(stat -c '%a' "$driver_evidence")" = "600"
python3 "$recovery_driver_root/deploy/hub/release-helper.py" recovery-driver-provenance \
  --manifest "$driver_manifest" --evidence "$driver_evidence" \
  --git-root "$recovery_driver_root" >"$driver_binding"
chmod 600 "$driver_binding"
recovery_operations_image="$(awk -F '\t' '$1 == "image_id" {print $2}' "$driver_binding")"
recovery_source_sha="$(awk -F '\t' '$1 == "source_sha" {print $2}' "$driver_binding")"
test "$(git -C "$recovery_driver_root" rev-parse HEAD)" = "$recovery_source_sha"
test "$(git -C "$r11f_source_root" rev-parse HEAD)" = "$r11f_source_sha"
test -z "$(git -C "$r11f_source_root" status --porcelain)"
test "$(docker image inspect --format '{{.Id}}' "$r11f_bff_image")" = "$r11f_bff_image"
test "$(docker image inspect --format '{{.Id}}' "$r11f_static_image")" = "$r11f_static_image"
test "$(docker image inspect --format '{{.Id}}' "$r11f_edge_image")" = "$r11f_edge_image"
test "$(docker image inspect --format '{{.Id}}' "$recovery_operations_image")" = "$recovery_operations_image"
test "$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' \
  "$recovery_operations_image")" = "$recovery_source_sha"
test "$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.source"}}' \
  "$recovery_operations_image")" = "https://github.com/TrueMichato/ThelemarTools"
test_harness_tag="hub-restore-test-${drill_id}"
docker build --pull=false \
  --build-arg "HUB_TEST_BASE_IMAGE=$r11f_bff_image" \
  --file "$r11f_source_root/server/test.Dockerfile" \
  --tag "$test_harness_tag" "$r11f_source_root"
test_harness_image="$(docker image inspect --format '{{.Id}}' "$test_harness_tag")"
test "$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' \
  "$test_harness_image")" = "$r11f_source_sha"
```

### Restore safely

1. Record T0, then select the newest archive by modification time and verify its filename, size, SHA-256, mode,
   owner, and `HUBENC1` header.
2. Provision a unique Docker internal network (`docker network create --internal "$drill_network"`), named volume,
   and empty PostgreSQL 17.6 target. Give the database the
   network alias `hub-restore-db`; the restore-drill Compose project deliberately has no database service.
   Never use production as the restore target and never attach the restored database itself to the production
   network.
3. Generate temporary database passwords with a URL-safe alphabet such as `openssl rand -hex 24`. Do not place
   unescaped Base64 passwords in connection URLs.
4. Obtain the encryption key through approved secret access without printing it. The host archive is mode
   `0600`; because the operations image runs as `postgres`, stage a hash-verified encrypted copy in a drill-only
   volume owned by that user rather than loosening the source file.
5. Verify the exact recovery-driver operations image ID/source SHA from the separate never-deployed provenance
   manifest and reviewed evidence prepared above; do not require or fabricate a successful release record.
   Separately read the exact r11f BFF/static IDs and source SHA from the successful r11f release record
   `20261012T104617Z-hub-staging-2026-10-12-r11f-2096971` (source
   `4578c8671a7b05066fb9a19411cb8a31cdd753ef`). The finalizer is pinned to that source and the exact BFF/static
   image IDs below. Put the test-only BFF image ID, exact static/Caddy image IDs, `HUB_R11F_SOURCE_ROOT`,
   `HUB_TEST_AUTH_ENABLED=true`, test auth secret, restored runtime-role password, and unique network/project
   values in a separate mode-0600 test environment file. Keep `HUB_BACKUP_ENCRYPTION_KEY` only in the separate
   import environment file. Do **not**
   configure `HUB_OPERATIONS_DATABASE_URL` for import or attach the import runner to any production network.
   The r11f BFF image is `sha256:7dc84ccefba2d58f6f0dc8fc3a47551d0ba8bcd75f847b9742a90cb769aac231`;
   the r11f static image is `sha256:6318106691636a821735b0b025478846d4fdce1827e5078ea4566dee6fdc3254`.
   Use the clean exact r11f checkout, its `server/test.Dockerfile`, page objects, and specs prepared before T0.
   The test environment may set `HUB_PEER_SOURCE_COSTS_CAMPAIGN_IDS=*` only for the unchanged isolated
   test-harness configuration; the production return environment must use explicit campaign IDs (empty is
   valid when this drill only verifies boot/readiness) and never a wildcard. Both environments set
   `HUB_AUTH_PROVIDERS=github` and `HUB_IDENTITY_RETENTION_REQUIRED_PROVIDERS=github`, with drill-only nonempty
   GitHub credential placeholders. The test harness may keep GitHub emergency-disabled because its synthetic
   auth path is supplied by the matching test image. The production return must set
   `HUB_AUTH_EMERGENCY_DISABLED_PROVIDERS=` explicitly empty: exact r11f requires one available adapter at
   startup, and disabling its only configured provider prevents boot. This is a production-legal boot
   configuration, not real-provider continuity: keep the restore network Docker-internal with no egress, make
   no OAuth/provider-flow attempt, and record provider authentication as untested. The placeholder credentials
   are not real provider credentials. Pin the test harness and Caddy by immutable image ID in both environment
   files, and record those IDs privately. The test harness is not an exact release BFF image.

```bash
drill_env="$HOME/.local/state/thelemar-hub/restore-drill/${drill_id}.env"
drill_network="hub-restore-${drill_id}"
archive_volume="hub-restore-archive-${drill_id}"
archive_name="hub-YYYYMMDDTHHMMSSZ.dump.enc"
restore_runner="hub-restore-runner-${drill_id}"

test "$(stat -c '%a' "$drill_env")" = "600"
test "$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' \
  "$recovery_operations_image")" = "$recovery_source_sha"
docker network inspect "$drill_network" >/dev/null
docker volume inspect "$archive_volume" >/dev/null
! docker container inspect "$restore_runner" >/dev/null 2>&1

docker create \
  --name "$restore_runner" \
  --network "$drill_network" \
  --env-file "$drill_env" \
  --env HUB_RESTORE_CONFIRM=RESTORE \
  --mount "type=volume,src=${archive_volume},dst=/secure,readonly" \
  "$recovery_operations_image" \
  node server/scripts/restore-encrypted.mjs "/secure/$archive_name"
docker start --attach "$restore_runner"
test "$(docker inspect --format '{{.State.ExitCode}}' "$restore_runner")" = "0"
```

Do not replace this with `npm run` from the host checkout; that would execute checkout code rather than the
reviewed recovery-driver image. The runner joins only the isolated network for the restore target. Preserve it
on failure until safe exit metadata and logs are saved; remove it and the drill environment file during
separately approved exact cleanup. Authentication failure/tampering must leave no plaintext output. The
command's `archive-import-only` output must never be copied into freshness evidence as a completed drill.

Provision the isolated database roles and grants with the exact r11f grant script after restore and before
baseline or application startup. `pg_restore --no-owner --no-privileges` does not create cluster roles or
restore grants. Keep the owner credential in a separate mode-0600 file; the BFF receives only the newly
provisioned runtime credential. Do not run the current checkout's grant script against the r11f schema.

```bash
role_admin_env="$HOME/.local/state/thelemar-hub/restore-drill/${drill_id}-role-admin.env"
runtime_env="$HOME/.local/state/thelemar-hub/restore-drill/${drill_id}-runtime.env"
test "$(stat -c '%a' "$role_admin_env")" = "600"
test "$(stat -c '%a' "$runtime_env")" = "600"
docker run --rm --network "$drill_network" --env-file "$role_admin_env" \
  --entrypoint node "$r11f_bff_image" server/scripts/grant-roles.mjs
docker run --rm --network "$drill_network" --env-file "$runtime_env" \
  --entrypoint node "$r11f_bff_image" --input-type=module -e '
    import pg from "pg";
    const pool = new pg.Pool({connectionString: process.env.DATABASE_URL, ssl: false});
    try {
      const identity = await pool.query("SELECT current_user");
      if (identity.rows[0].current_user !== "hub_runtime") process.exitCode = 2;
      await pool.query("SELECT count(*) FROM hub.accounts");
      try {
        await pool.query("CREATE TABLE hub.__restore_role_probe (id integer)");
        await pool.query("DROP TABLE hub.__restore_role_probe");
        process.exitCode = 3;
      } catch (error) {
        if (error.code !== "42501") throw error;
      }
    } finally {
      await pool.end();
    }
  '
```

The probe must exit zero: the isolated runtime role can read Hub data but cannot alter the schema. Remove the
role-admin environment file with the other temporary credentials during final cleanup.

### Prove the restored service

Before creating the test BFF, capture the exact-r11f structural baseline and collision preflight. The baseline
tool reads aggregate counts, migration checksums, constraint readiness, and whether fixed test identities
already exist; it emits no identity, account, campaign, character, or content fields. Use a mode-0600
environment file containing only the restored target `DATABASE_URL`:

```bash
umask 077
baseline_env="$HOME/.local/state/thelemar-hub/restore-drill/<drill-id>-baseline.env"
baseline_file="$HOME/.local/state/thelemar-hub/restore-drill/<drill-id>-before.json"
test "$(stat -c '%a' "$baseline_env")" = "600"
docker run --rm --network "$drill_network" --env-file "$baseline_env" \
  "$recovery_operations_image" node server/scripts/restore-drill-baseline.mjs before \
  >"$baseline_file"
chmod 600 "$baseline_file"
```

The baseline command rejects any ledger other than the exact r11f `0001`-`0009` filenames and checksums,
unvalidated constraints, or a collision with the r11f harness's fixed `github:101`, `discord:202`, or
`hub-test` identities. A collision is a stop condition, not permission to delete, rename, or namespace an
archived identity.

For the pinned r11f record, do not run newer migration, grant, or schema tooling against this restored target;
the only role-grant operation is the exact-r11f grant script above.
Start the isolated test-only stack from `compose.hub.restore-drill.yml`, using only the exact r11f
static image, a test BFF derived from its exact BFF image, the pinned Caddy image, the pre-checked external
restore network, and the restored target database. This file deliberately declares no database, migration, or
role-grant service. Verify that the exact r11f test BFF reaches readiness as `hub_runtime` and that the source
archive remains unchanged. Use only the unchanged matching r11f Playwright page objects and
`private-v1.spec.ts`, `private-v1-character-campaigns.spec.ts`, and
`character-sheet-party-inventory.spec.ts`; do **not** run
`server/scripts/run-hub-e2e.mjs` or `npm run test:hub:e2e:stack`, because those launchers create, migrate, and
tear down their own fresh database.

```bash
test_env="$HOME/.local/state/thelemar-hub/restore-drill/${drill_id}-test.env"
test "$(stat -c '%a' "$test_env")" = "600"
helper="$recovery_driver_root/deploy/hub/release-helper.py"
restore_project="$("$helper" env --file "$test_env" --key HUB_RESTORE_PROJECT_NAME)"
restore_network="$("$helper" env --file "$test_env" --key HUB_RESTORE_NETWORK)"
edge_port="$("$helper" env --file "$test_env" --key HUB_RESTORE_EDGE_PORT)"
test "$("$helper" env --file "$test_env" --key HUB_R11F_SOURCE_ROOT)" = "$r11f_source_root"
test "$restore_network" = "$drill_network"
test "$("$helper" env --file "$test_env" --key HUB_RESTORE_BFF_IMAGE)" = "$test_harness_image"
test "$("$helper" env --file "$test_env" --key HUB_RESTORE_STATIC_IMAGE)" = "$r11f_static_image"
test "$("$helper" env --file "$test_env" --key HUB_RESTORE_EDGE_IMAGE)" = "$r11f_edge_image"
test "$("$helper" env --file "$test_env" --key HUB_RESTORE_NODE_ENV)" = "test"
test "$("$helper" env --file "$test_env" --key HUB_TEST_AUTH_ENABLED)" = "true"
test "$("$helper" env --file "$test_env" --key HUB_PEER_SOURCE_COSTS_CAMPAIGN_IDS)" = "*"
test "$("$helper" env --file "$test_env" --key HUB_MULTI_TARGET_OPERATIONS_CAMPAIGN_IDS)" = ""
compose=(docker compose --project-name "$restore_project" --env-file "$test_env" \
  -f "$recovery_driver_root/compose.hub.restore-drill.yml")
"${compose[@]}" up --pull never -d
curl --fail --silent --show-error --insecure \
  "https://localhost:${edge_port}/api/ready" >/dev/null
export HUB_TEST_AUTH_SECRET="$("$helper" env --file "$test_env" --key HUB_TEST_AUTH_SECRET)"
(cd "$r11f_source_root" && \
  HUB_E2E_ORIGIN="https://localhost:${edge_port}" \
  npx playwright test --config playwright.hub.config.ts \
    test/e2e/hub/private-v1.spec.ts \
    test/e2e/hub/private-v1-character-campaigns.spec.ts \
    test/e2e/hub/character-sheet-party-inventory.spec.ts)
```

`test_env` contains only drill credentials, the restored runtime-role password, unique Compose/network names,
and the pinned image IDs. It contains no archive key, real provider credential, or production database URL.
After workflow completion, verify the image IDs again and remove only the three named services from this
unique Compose project; do not use `compose down`:

```bash
test "$(docker inspect --format '{{.Image}}' "$("${compose[@]}" ps -q bff)")" = "$test_harness_image"
test "$(docker inspect --format '{{.Image}}' "$("${compose[@]}" ps -q static)")" = "$r11f_static_image"
"${compose[@]}" rm --stop --force bff static edge
```

Run authenticated session, campaign read/write, character state read/write, inventory/shared interaction,
cross-character effect, and authorization-denial checks through the supported exact-version test harness.
After the suite stops, record `testServicesStoppedAt`, then return to the exact r11f BFF/static IDs before
capturing the after snapshot. Use a second
mode-0600 environment file with `HUB_RESTORE_BFF_IMAGE` set to `r11f_bff_image`,
`HUB_RESTORE_STATIC_IMAGE` and `HUB_RESTORE_EDGE_IMAGE` set to the pinned IDs,
`HUB_RESTORE_NODE_ENV=production`, and `HUB_TEST_AUTH_ENABLED=false`; omit `HUB_TEST_AUTH_SECRET`. Recreate
only the named services with this file and `--pull never`, then verify readiness and exact BFF/static image
IDs. A test-harness image derived from the same source SHA is not an exact release image.

```bash
return_env="$HOME/.local/state/thelemar-hub/restore-drill/${drill_id}-return.env"
test "$(stat -c '%a' "$return_env")" = "600"
test "$("$helper" env --file "$return_env" --key HUB_RESTORE_PROJECT_NAME)" = "$restore_project"
test "$("$helper" env --file "$return_env" --key HUB_RESTORE_NETWORK)" = "$drill_network"
test "$("$helper" env --file "$return_env" --key HUB_RESTORE_EDGE_PORT)" = "$edge_port"
test "$("$helper" env --file "$return_env" --key HUB_R11F_SOURCE_ROOT)" = "$r11f_source_root"
test "$("$helper" env --file "$return_env" --key HUB_RESTORE_NODE_ENV)" = "production"
test "$("$helper" env --file "$return_env" --key HUB_TEST_AUTH_ENABLED)" = "false"
! grep -q '^HUB_TEST_AUTH_SECRET=' "$return_env"
test "$("$helper" env --file "$return_env" --key HUB_RESTORE_BFF_IMAGE)" = "$r11f_bff_image"
test "$("$helper" env --file "$return_env" --key HUB_RESTORE_STATIC_IMAGE)" = "$r11f_static_image"
test "$("$helper" env --file "$return_env" --key HUB_RESTORE_EDGE_IMAGE)" = "$r11f_edge_image"
test "$("$helper" env --file "$return_env" --key HUB_PEER_SOURCE_COSTS_CAMPAIGN_IDS)" = ""
test "$("$helper" env --file "$return_env" --key HUB_MULTI_TARGET_OPERATIONS_CAMPAIGN_IDS)" = ""
test "$("$helper" env --file "$return_env" --key HUB_AUTH_PROVIDERS)" = "github"
test "$("$helper" env --file "$return_env" --key HUB_AUTH_EMERGENCY_DISABLED_PROVIDERS)" = ""
test "$("$helper" env --file "$return_env" --key HUB_IDENTITY_RETENTION_REQUIRED_PROVIDERS)" = "github"
test "$("$helper" env --file "$return_env" --key GITHUB_CLIENT_ID)" = "drill-only-restore-placeholder"
test "$("$helper" env --file "$return_env" --key GITHUB_CLIENT_SECRET)" = "drill-only-restore-placeholder"
return_compose=(docker compose --project-name "$restore_project" --env-file "$return_env" \
  -f "$recovery_driver_root/compose.hub.restore-drill.yml")
"${return_compose[@]}" up --pull never -d --force-recreate bff static edge
curl --fail --silent --show-error --insecure \
  "https://localhost:${edge_port}/api/ready" >/dev/null
return_bff_container="$("${return_compose[@]}" ps -q bff)"
return_static_container="$("${return_compose[@]}" ps -q static)"
test "$(docker inspect --format '{{.Image}}' "$return_bff_container")" = "$r11f_bff_image"
test "$(docker inspect --format '{{.Image}}' "$return_static_container")" = "$r11f_static_image"
```

Record `exactReleaseReturnedAt` after readiness. While the restored DB, network, and runtime credential still
exist, capture the after snapshot. Then stop the exact-r11f services and remove only the named drill container,
volumes, network, and temporary credential files. The after snapshot deliberately precedes final teardown;
`cleanupCompletedAt` is recorded only after that teardown succeeds. This keeps the snapshot query runnable
without claiming that credentials or infrastructure have already been removed.

```bash
after_snapshot="$HOME/.local/state/thelemar-hub/restore-drill/${drill_id}-after.json"
restore_db="hub-restore-db-${drill_id}"
restore_volume="hub-restore-data-${drill_id}"
test "$(stat -c '%a' "$runtime_env")" = "600"
docker run --rm --network "$drill_network" --env-file "$runtime_env" \
  "$recovery_operations_image" node server/scripts/restore-drill-baseline.mjs after \
  >"$after_snapshot"
chmod 600 "$after_snapshot"
"${return_compose[@]}" rm --stop --force bff static edge
docker rm --force "$restore_db"
docker volume rm "$restore_volume" "$archive_volume"
docker network rm "$drill_network"
rm -f -- "$role_admin_env" "$runtime_env" "$baseline_env" "$test_env" "$return_env" "$drill_env"
```

Preserve the before and after snapshots in the private drill evidence; the finalizer verifies the unchanged
migration ledger and constraints and records each table-count delta as fixture-mutation evidence. This is an
exact-version return, not a predecessor-binary compatibility
drill and not evidence of A7 HW/LoH fallback. A7 full-workflow fallback qualification remains a separate
exact-binary gate in [rollback](rollback.md).

Do not use the fresh-stack launcher against the restored database; it creates, migrates, and cleans its own
database. Do not alter the old test authentication harness or namespace its identities. If a fixed fixture
already exists in the archive, stop before startup and record the collision; do not delete or rewrite it.

### Legacy component finalization (not E whole-run acceptance)

The following legacy component commands do not implement the E-only witnessed endpoint or whole-record
admission above. A component-only operational row is insufficient for E freshness acceptance.

After cleanup, use the independently reviewed never-deployed recovery-driver operations image to validate and
finalize the mode-0600 evidence file:

```bash
private_summary="$HOME/.local/state/thelemar-hub/restore-drill/<drill-id>-summary.json"
test "$(stat -c '%a' "$evidence_file")" = "600"
docker run --rm --user "$(id -u):$(id -g)" --network none \
  --mount "type=bind,src=${evidence_file},dst=/evidence.json,readonly" \
  "$recovery_operations_image" \
  node server/scripts/finalize-restore-drill.mjs /evidence.json --private-only \
  >"$private_summary"
chmod 600 "$private_summary"
```

The finalizer checks exact image/source identities, unchanged authentication-harness source, protocol 5 and
the exact r11f `0001`-`0009` migration ledger filenames/checksums, before/after structural snapshots ordered
around workflows, service stop, and exact-image return, the pre-start fixture collision check, each
authenticated check, completed teardown, redacted safe-failure records, millisecond-exact RPO <=24h, and
continuous RTO <=4h. Its private summary records the actual completion time and a stable operational run ID;
the later database acknowledgement is not substituted for the drill completion time. A slow or lost database
acknowledgement produces no success output. Retry only with the same private summary; the stable run ID makes
an already committed write idempotent. Restored-account or real-provider continuity remains **OPEN**.
Import-only output cannot be finalized.

Updating the production `restore_drill` freshness row is a separate, explicitly approved evidence write after
the private summary passes. It records the private completion timestamp, not the later acknowledgement time.
If approved, use the exact recovery-driver operations image and a separate
mode-0600 environment file containing only `HUB_OPERATIONS_DATABASE_URL`; attach that one-shot finalizer to
the named production operations network, mount the same evidence read-only, and run
`node server/scripts/finalize-restore-drill.mjs /evidence.json --record-operational COMPLETE /private-summary.json`.
The private summary is the mode-0600 output from the earlier `--private-only` run. Do not connect the archive
importer, test server, or restored target to production. If that final evidence write fails or times out, retain
the isolated evidence and report no operational acknowledgement; retrying the same summary must not create a
second run. A separate authorized readback may be used to resolve an uncertain acknowledgement.

### 2026-09-12 Oracle evidence

- release: `hub-staging-2026-09-10-r7`, commit
  `77d955c053dcdfe949235620db93f7eba477af34`;
- archive: `hub-20260912T092100Z.dump.enc`, 139,651 bytes, SHA-256
  `a7737d5bb752805221020f295bd8efef71e9cd8fd496afd9dfc87f804ee80273`;
- schema: migrations `0001`-`0008`, zero unvalidated constraints;
- authenticated validation: four production-derived Playwright scenarios passed;
- rollback: exact preserved-r6 BFF/static authenticated reads passed on schema `0007`, followed by exact-r7
  readiness and authenticated reads;
- RPO: 3,865 seconds; continuous RTO: 6,772 seconds;
- cleanup: all drill containers, networks, volumes, temporary images, credentials, and session cookies removed;
- production: container identities unchanged, services healthy/running, restart counts zero;
- redacted host evidence:
  `~/.local/state/thelemar-hub/recovery-evidence/hub-rto-20260912T102525Z.json`, mode `0600`, SHA-256
  `f5d20e6ac3b3af5c2613dcd93086e52fdc260ea2678dd5abc35b43f9421fad00`.

### 2026-11-29 Oracle evidence (r15.2 drill)

- drill: `20261129T134005Z-838f35`;
- target: `hub-staging-2026-11-29-r15.2`, commit `d60b1a9a03d71c47306c06934e8e9d501ea92006`, protocol 6,
  migrations `0001`-`0014`; rollback leg: preserved `hub-staging-2026-11-28-r15`, commit
  `0978db25405fc26512ec5b785cd6a5bd5e5a5e61`;
- archive: `hub-20261129T021941Z.dump.enc`;
- T0 `2026-11-29T13:40:05Z`; finalized (`completedAt`) `2026-11-29T13:45:25.017Z`; operational acknowledgement
  recorded `2026-11-29T14:04:22Z`, operational run `ac8d7323-337e-4709-b00c-5a887213398f`;
- authenticated validation: Playwright 9 passed, 0 failed, 0 flaky, run at exactly `d60b1a9a0`;
  `checksNotPassed` empty; zero safe failures;
- RPO: 40,824 seconds; RTO (`rtoSeconds`): 321 seconds;
- evidence SHA-256 (`evidenceSha256`): `cb0e53361d04420b4a4e64b60733e2c505478c6d0906df8cc6cb4eb20cb798ee`;
- post-record monitor: ok, `hub_last_restore_drill_age_seconds=1161` (limit 35 days); next drill due by
  2027-01-03.

### 2026-12-04 Oracle evidence (r15.2 drill with DRILL-REPIN)

- drill: `20261204T101555Z-5cc4d2` (attempt 2 of the day);
- target: `hub-staging-2026-11-29-r15.2`, commit `d60b1a9a03d71c47306c06934e8e9d501ea92006`, protocol 6,
  migrations `0001`-`0014`; rollback leg: preserved `hub-staging-2026-11-28-r15` (schema stayed `0014`), then
  return to r15.2;
- recovery driver: `sha256:8315314a5aa2f6c4bf5332873b06a1a8c95b74b0a3be5fa3894c43cf8e0dbb60`, built from drill pin
  `5c2725a74`;
- T0 `2026-12-04T10:09:08Z` for attempt 1 and `2026-12-04T10:15:55Z` for this attempt; finalized (`completedAt`)
  `2026-12-04T10:21:19.942Z`; operational acknowledgement recorded by the human operator `2026-12-04T10:25:41Z`,
  operational run `a0408e40-ffcd-4e0a-ac98-0d53983c3313`;
- authenticated validation: Playwright 9 passed, 0 failed; `checksNotPassed` empty; cleanup passed, production
  unchanged;
- DRILL-REPIN forward-copy leg: `fwd-migrate` applied exactly `0015` and `0016` from `hub-staging-2026-11-30-r18`
  (ledger `0001`-`0016` SHA-256 `8dfeb6c9137561d82cda3e0a263be1ae04e8be9d4b0082c4872e72b001b91ba6`,
  semantic-operation history unchanged, all version 1); `fwd-prove` served protocol 7 from fallback C
  (`hub-fallback-2026-11-30`) exact images with the ledger unchanged;
- RPO: 28,391 seconds; RTO (`rtoSeconds`): 325 seconds;
- evidence SHA-256 (`evidenceSha256`): `13fb605156065bb725631255cbcd74c5eb58dff82932081ac8dbd1a75c5006e3`;
- post-record monitor: host checks passed, drill age about 421 seconds (limit 35 days); next drill due by
  2027-01-08;
- attempt 1, drill `20261204T100908Z-e74f71`, was **not creditable**: preflight, import, validate,
  `baseline-before` and harness passed, but Playwright passed 7 of 9 on intermittent r15.2 latency races
  (`character-sheet-party-inventory.spec.ts:243`, share-confirmation timing;
  `private-v1-character-campaigns.spec.ts:219`, a console 404 on `/api/characters/<id>/projection-policy` after
  a terminal-delete race). A diagnostic rerun passed the inventory spec 2/2 and the delete-race spec 1/2. It was
  marked `playwright-failed`, cleaned up with production unchanged, and its failure evidence SHA-256 begins
  `930062a4`. Tracked for r19, which shipped without a fix, in the [backlog](../game-day-backlog.md#prioritized-findings).

## Alerts

- backup age >26h: investigate;
- >30h: high severity;
- restore drill >35d: high severity;
- failed evidence row: inspect stable code and preserve source archive.
