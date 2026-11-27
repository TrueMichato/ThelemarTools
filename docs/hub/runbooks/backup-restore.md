# Runbook: encrypted backup and restore drill

> **Status:** Current portable procedure
> **Last drilled:** 2026-11-02 (r11f archive; next due by 2026-12-07)
> **Owner:** Campaign Hub operator

## Next drill: r13 isolated restore drill — step-by-step operator procedure

**What is a restore drill, and why do it?** It proves that the newest encrypted nightly backup decrypts and
restores into a throwaway, isolated PostgreSQL 17 database, and that the exact deployed release (r13,
`hub-staging-2026-11-27-r13`) and the previous release (r12) work against it. Production is never touched.
`deploy/hub/monitor-host.sh` (also run by `release.sh`) fails when `hub_last_restore_drill_age_seconds`
exceeds 3024000 (35 days). The last credited drill is 2026-11-02, so this drill must be **finalized by
2026-12-07**. No r14 release is required.

**Time budget.** `preflight` starts T0 and the RTO clock. Everything through finalization must finish within
4 hours of T0, and the clock never restarts. `preflight` refuses 01:00–03:30 UTC; leave
`DRILL_ALLOW_TIMER_WINDOW` unset. The newest nightly archive must be at most 24 hours old. Background:
[Define the clocks](#define-the-clocks-before-touching-the-archive).

**Who.** *Developer* works on a Mac in the repository. *Operator* works as `ubuntu` on the Oracle host and
on their Mac for Playwright. *Human approval* means explicit sign-off for that exact action and does not
carry over to later actions.

**Needs explicit human approval:** creating the drill checkout and building the recovery-driver image on the
host; starting the drill (`preflight` and `import` onward); `cleanup`, because it deletes drill resources;
and the production `restore_drill` row write (`finalize-restore-drill.mjs --record-operational`). Never pass
`DRILL_ALLOW_TIMER_WINDOW=1`. Never type an image ID into an environment variable to get past a pin check.

**On any failure:** the script prints `STOP: …` and exits 1. Stop and do not improvise or retry around it.
Run `./restore-drill.sh status`, then run `./restore-drill.sh cleanup` (approved) for the same drill id, and
report the STOP text. `preflight` refuses to start a new drill while one is unfinished, so you never lose the
drill id.

### Go/no-go: do not run `preflight` while any ⛔ below is open

- ⛔ **Blocker A — r13 image pins.** `server/src/restore-drill-targets.json` has `null` r13
  `bffImageId`/`staticImageId`. `target`, `preflight`, the baseline and the finalizer all stop until steps
  1–2 land the pins.
- ⛔ **Blocker B — recovery-driver provenance (producer landed; review and Docker rehearsal pending).** The
  baseline and finalizer run from a never-deployed operations image built from the pin commit
  (`server/ops.Dockerfile`). `deploy/hub/recovery-driver.sh build` is the checked-in producer: from the clean
  pin-commit checkout it builds that image, proves it was never deployed, qualifies it in isolation, and writes
  the mode-0600 manifest (`type: never-deployed-recovery-driver`) and evidence
  (`qualification.type: reviewed-isolated-driver`) under `~/.local/state/thelemar-hub/recovery-driver/<sha>/`,
  then binds them with `release-helper.py recovery-driver-provenance`. `recovery-driver.sh verify` re-checks
  the binding; `preflight` requires it. `qualify-recovery-fallback.mjs` writes the different A7
  `isolated-exact-binary` pair for `recovery-manifest`, not this one. Do not hand-write either file.
- ⛔ **Blocker C — finalizer evidence JSON (assembler landed; review and Docker rehearsal pending).** `finalize-restore-drill.mjs` requires
  the schemaVersion-1 evidence validated by `server/src/recovery-evidence.js`. That evidence includes:
  - `drillId`, `operator`, `releaseTag` and `startedAt`;
  - the timestamps `restoreCompletedAt`, `fixtureStartedAt`, `workflowsCompletedAt`,
    `testServicesStoppedAt`, `exactReleaseReturnedAt` and `cleanupCompletedAt`;
  - exact `images.*` and source SHAs;
  - `preFixtureBaseline`/`postFixtureSnapshot`;
  - all 12 `checks`.

  The `hub-rto-<UTC>.json` that `cleanup` writes has a different shape and says
  `operationalFreshnessRecorded: false`. `./restore-drill.sh finalize` assembles the finalizer file with
  `deploy/hub/assemble-restore-drill-evidence.py` from the drill state, both baselines, the registry and the
  driver binding, then runs `--private-only` in the driver. `./restore-drill.sh safe-failure <phase> <code>`
  records safe failures; `DRILL_OPERATOR` names the operator at `preflight`.
- ⛔ **Blocker D — baseline hook (phases landed; review and Docker rehearsal pending).**
  `restore-drill-baseline.mjs before` must run after `validate` and before `harness`, which mints test
  sessions. `after` must run after `rollback` returns to exact r13 and before `cleanup`.
  `./restore-drill.sh baseline-before` and `baseline-after` run it in the driver image on the internal
  network `hub-restore-<drill-id>` against `hub-restore-db-<drill-id>`, with a mode-0600 env file holding
  only that database's `DATABASE_URL` (wiped on every exit), and save the snapshot mode 0600.
- ⚠️ **Conditional — r12 rollback images.** The r12 `previousRelease` image IDs are `null` too. Without a
  reviewed pin, `preflight` accepts only release.sh's preserved-image record in the r13 `state.tsv`. If
  `preflight` prints `WARN … the rollback leg will stop and report`, stop: run `cleanup` and report.

### Prerequisites checklist

- [ ] Blockers A–D closed by reviewed commits. The pin commit must contain this branch's registry commits.
- [ ] r13 is still the running release, and `release.sh` recorded it as succeeded with `dry_run=false`.
- [ ] Newest `.hub-backups/hub-YYYYMMDDTHHMMSSZ.dump.enc` is ≤24 h old, mode 0600, owned by `ubuntu`.
- [ ] `.env.hub` is mode 0600 and contains `HUB_BACKUP_ENCRYPTION_KEY`, `HUB_METRICS_TOKEN` and
      `HUB_PUBLIC_DOMAIN`.
- [ ] Host: ports 8443 and 55439 free, disk <85%. Mac: port 8443 free. A 4-hour slot outside 01:00–03:30 UTC.

### Steps

1. **Capture the r13 image IDs** (operator, host, read-only). Run the commands in
   [Capture the r13 image IDs (read-only)](#capture-the-r13-image-ids-read-only). Send the developer the two
   IDs, plus the r12 `previous_*` rows if present. *STOP* if any acceptance condition listed there fails. Do
   not pick an image yourself.
2. **Pin them** (developer, Mac). Land a reviewed commit that sets r13 `bffImageId`/`staticImageId` in
   `server/src/restore-drill-targets.json`, and optionally the r12 pair. Update the tests that assert r13
   fails closed (`HubRestoreDrillScript.test.js`, `HubRecoveryEvidence.test.js`) in the same commit. Then
   run:
   ```bash
   npm run test:unit -- test/jest/hub/HubRestoreDrillScript.test.js test/jest/hub/HubRecoveryEvidence.test.js
   ./deploy/hub/restore-drill.sh target
   ```
   *Success:* the last line is `every pin the drill and finalizer require is reviewed`.
3. **Prepare the recovery driver** (developer + operator, host, approved). From the clean pin-commit
   checkout run `./deploy/hub/recovery-driver.sh build` (Blocker B). The result must be:
   - a clean checkout of the pin commit on the host, separate from `/home/ubuntu/ThelemarTools`;
   - the driver operations image built from it, with label `org.opencontainers.image.revision` equal to the
     pin SHA and `org.opencontainers.image.source` equal to `https://github.com/TrueMichato/ThelemarTools`;
   - a mode-0600 manifest and evidence file that pass:
   ```bash
   python3 "$recovery_driver_root/deploy/hub/release-helper.py" recovery-driver-provenance \
     --manifest "$driver_manifest" --evidence "$driver_evidence" \
     --git-root "$recovery_driver_root" >"$driver_binding"
   ```
   The paths are the ones in
   [Prepare exact-version application inputs](#prepare-exact-version-application-inputs-before-t0). That
   section's r11f constants do not apply to r13. *STOP* on any `release helper failed:` output.
4. **Check the target on the host** (operator, host, read-only). From the drill checkout:
   ```bash
   cd <drill-checkout>/deploy/hub
   ./restore-drill.sh target
   ```
   *Success:* `every pin the drill and finalizer require is reviewed`.
5. **Preflight — T0** (operator, host, approved). Set the SSH target first; `preflight` saves it into the
   commands it prints later.
   ```bash
   export DRILL_SSH_TARGET=ubuntu@<oracle-host>
   export DRILL_OPERATOR=<operator-name>   # recorded in the finalizer evidence; no secrets
   ./restore-drill.sh preflight
   ```
   This step only reads release state, images, archive, disk and memory, then creates
   `~/.local/state/thelemar-hub/restore-drill/<drill-id>/`. *Success:* `drill id <drill-id> … Next: … import`,
   with no `WARN … rollback leg will stop`. Note T0 as printed.
6. **Import, then validate** (operator, host). `import` restores the archive into an isolated PostgreSQL 17.6
   with the r13 operations image. Nothing writes to production. `validate` checks:
   - the `0001`–`0014` ledger and that no migrations are pending;
   - grants and constraints;
   - exact r13 BFF/static readiness as `hub_runtime`;
   - that test auth is off.
   ```bash
   ./restore-drill.sh import      # success: "next: … validate"
   ./restore-drill.sh validate    # success: "next: … baseline-before"
   ```
7. **Baseline `before`** (operator, host). Run `./restore-drill.sh baseline-before` (Blocker D). It runs
   `node server/scripts/restore-drill-baseline.mjs before --target hub-staging-2026-11-27-r13` in the driver
   image on network `hub-restore-<drill-id>` and saves its stdout mode 0600. *STOP* on any fixture collision: a
   collision is a finding. Never delete or rename archived identities.
8. **Harness, then Playwright on the Mac** (operator). `harness` builds the test-only BFF from the exact r13
   BFF and `server/test.Dockerfile`. Run it on the host:
   ```bash
   ./restore-drill.sh harness
   ```
   On success it prints this block, quoted here from the script's source. On screen the variables are
   already filled in, so copy the commands from your terminal, not from this page:
   ```text
   Next, on the operator's Mac (never on Oracle), from a CLEAN checkout of $DRILL_SOURCE_SHA:
     1) once:      npm ci && npx playwright install chromium
     2) terminal A: ssh -N -L $DRILL_ORIGIN_PORT:127.0.0.1:$DRILL_EDGE_PORT $DRILL_SSH_TARGET
     3) terminal B: export HUB_TEST_AUTH_SECRET="\$(ssh $DRILL_SSH_TARGET cat $DIR/test-auth.secret)"
                   HUB_E2E_ORIGIN=$ORIGIN npx playwright test --config playwright.hub.config.ts \\
                     test/e2e/hub/private-v1.spec.ts \\
                     test/e2e/hub/private-v1-character-campaigns.spec.ts \\
                     test/e2e/hub/character-sheet-party-inventory.spec.ts
                   unset HUB_TEST_AUTH_SECRET
     4) on Oracle: $0 playwright-passed     (or: $0 playwright-failed)
   Mac port $DRILL_ORIGIN_PORT must be free: the app origin is $ORIGIN.
   ```
   For r13 with the defaults:
   - `$DRILL_SOURCE_SHA` is `f5ea711ab1a6645090e6bb431e785ce95d1475f5`;
   - both ports are `8443`, so `$ORIGIN` is `https://localhost:8443`;
   - `$0` is `./restore-drill.sh`.

   On screen, `\$(` and `\\` appear as `$(` and `\`. If every spec passes, run `playwright-passed`; success
   is `next: … rollback`. If any spec fails, run `playwright-failed`; the drill has then failed, so go to
   step 11.
9. **Rollback rehearsal** (operator, host). This step writes probe data and reads it with the preserved r12
   BFF/static. It confirms the schema stays at `0014`, then returns to the exact r13 images.
   ```bash
   ./restore-drill.sh rollback    # success: "next: … baseline-after"
   ```
   `mw-expose`/`mw-close` do **not** apply to r13: they are refused for a `0014` archive. Skip them.
10. **Baseline `after`** (operator, host). Run `./restore-drill.sh baseline-after` now, before cleanup
    (Blocker D).
11. **Cleanup** (operator, host, approved). This removes only resources labelled
    `thelemar.hub.drill=<drill-id>`. It confirms production containers are unchanged, wipes temporary
    credentials and cookies, and writes private RTO evidence.
    ```bash
    ./restore-drill.sh cleanup
    ```
    *Success:* `no drill containers, networks, volumes or images remain`, `production containers unchanged`,
    and `result: passed; RPO …s; continuous RTO …s`. This does **not** credit the drill.
12. **Finalize, private** (operator, host, inside 4 h of T0). Run `./restore-drill.sh finalize` (Blocker C).
    It assembles the mode-0600 evidence and runs the equivalent of this command in the driver image:
    ```bash
    docker run --rm --user "$(id -u):$(id -g)" --network none \
      --mount "type=bind,src=${evidence_file},dst=/evidence.json,readonly" \
      "$recovery_operations_image" \
      node server/scripts/finalize-restore-drill.mjs /evidence.json --private-only >"$private_summary"
    chmod 600 "$private_summary"
    ```
13. **Record freshness** (operator, host, **separately approved production write**). Run
    `./record-restore-drill.sh <drill-id>` and type the `RECORD <drill-id> <evidenceSha256>` confirmation it
    asks for. It runs `--record-operational COMPLETE /private-summary.json` in the driver image with an env
    file holding only `HUB_OPERATIONS_DATABASE_URL`, on the production operations network. If it fails or times out,
    retry only with the same summary.
14. **Verify** (operator, host, read-only).
    ```bash
    ./restore-drill.sh monitor
    ```
    *Success:* `hub_last_restore_drill_age_seconds=<n> (monitor limit 3024000 = 35 days)` and `monitor
    command succeeded`. `<n>` must be roughly the hours since step 13. Until 2026-12-07 the old 2026-11-02
    row also passes the limit, so a small age is the real proof.

**Evidence retention.** The following stay on the host, mode 0600, and are never committed or pasted:
- `~/.local/state/thelemar-hub/recovery-evidence/hub-rto-<UTC>.json`
- the drill directory `~/.local/state/thelemar-hub/restore-drill/<drill-id>/` (phases, logs, vars)
- baseline snapshots, the finalizer evidence and the private summary

Documentation records only the drill date, archive filename, RPO/RTO, and evidence filenames with their
SHA-256 values. After crediting, a developer updates the "Last drilled" headers here and in
[Oracle operations](oracle-operations.md).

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
migration-ledger SHA-256, BFF/static image IDs, and the previous release used for the rollback leg. The
operator script, `restore-drill-baseline.mjs`, and `finalize-restore-drill.mjs` all select a target explicitly
(`RESTORE_DRILL_TARGET=<release-tag>` for the script and baseline, or the baseline's `--target <release-tag>`;
`releaseTag` in the evidence for the finalizer) and stop on an unknown tag. Evidence without `releaseTag` is the historical r11f record and is
validated against the r11f entry exactly as before.

The default target is `hub-staging-2026-11-27-r13` (`f5ea711ab1a6645090e6bb431e785ce95d1475f5`, protocol 6,
migrations `0001`-`0014`; ledger SHA-256 pinned from the migration files and re-derived by a unit test). Its
BFF/static image IDs exist only on the Oracle host, so the registry leaves them `null` and every consumer fails
closed: `./restore-drill.sh target`, `preflight`, the baseline, and the finalizer stop with
`Restore drill target hub-staging-2026-11-27-r13 has no reviewed BFF image ID pin; capture it read-only (see
backup-restore.md) and land a reviewed commit.` Never type an image ID into an environment variable to get
past this: an environment value may only restate a reviewed pin.

#### Capture the r13 image IDs (read-only)

On the Oracle host, as `ubuntu`. These commands only read release state and Docker metadata:

```bash
release_dir="$(ls -d "$HOME"/.local/state/thelemar-hub/releases/*-hub-staging-2026-11-27-r13-*)"
# exactly one directory; its state must say status=succeeded, dry_run=false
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

Accept the values only if: `status=succeeded`, `dry_run=false`, `requested_tag=hub-staging-2026-11-27-r13`,
`target_sha=f5ea711ab1a6645090e6bb431e785ce95d1475f5`; `candidate_image_2` equals `deployed_bff_image_id` and the
running `bff` image; `candidate_image_3` equals `deployed_static_image_id` and the running `static` image; and the
BFF revision label is exactly `f5ea711ab1a6645090e6bb431e785ce95d1475f5` (the static image carries no revision
label). Anything else is a stop: report it, do not choose an image. The `previous_*` rows identify the preserved
r12 (`3867e67049ca204898788a09c833bba96011ef2b`) images that the rollback leg uses; they may also be pinned in
the same reviewed commit as the r12 `previousRelease` entry, otherwise the script accepts only that
release.sh preserved-image record (preserved refs resolving to the recorded IDs, BFF label = r12 SHA) and the
rollback leg stops if it is absent.

Land the two IDs (and optionally the r12 pair) as a reviewed commit to `restore-drill-targets.json`, then check
`./restore-drill.sh target` from that clean checkout prints `every pin the drill and finalizer require is
reviewed`.

#### Where the pins must be present before T0

- `restore-drill.sh` reads the registry next to it, so run it from a clean checkout of the reviewed pin commit
  (the r13 release tree predates the script and the registry).
- `restore-drill-baseline.mjs` and `finalize-restore-drill.mjs` do not run from the deployed release. They run
  from the never-deployed recovery-driver operations image described under
  [Prepare exact-version application inputs](#prepare-exact-version-application-inputs-before-t0), and the
  finalizer requires `evidenceFinalizerSourceSha` and `evidenceFinalizerImageId` to equal that image's source
  SHA and ID. The r13 release's own operations image predates the registry and cannot baseline or finalize an
  r13 drill. No new Hub release is needed, but before T0 build the recovery-driver image from the reviewed
  pin commit (or a reviewed descendant) and give it a fresh mode-0600 never-deployed manifest with reviewed
  driver qualification evidence. Otherwise the drill cannot be finalized inside its four-hour RTO.
- `mw-expose`/`mw-close` measure the `0010`-`0014` migration window on a `0009` copy. They refuse every target
  that restores a later archive, including r13.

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
`0001`-`0009`). They are kept for the record and remain valid only for that registry target. For r13, take every identity from the registry entry above, not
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

## Alerts

- backup age >26h: investigate;
- >30h: high severity;
- restore drill >35d: high severity;
- failed evidence row: inspect stable code and preserve source archive.
