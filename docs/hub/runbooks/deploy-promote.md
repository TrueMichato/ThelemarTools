# Runbook: deploy and promote

> **Status:** Oracle one-command release and live induced-failure drill verified for r7; current deployed
> release `hub-staging-2026-11-30-r18` at `eaa97da2a52a56b4a2fdc1272557780263220ee0` (2026-12-04, protocol 7,
> migrations `0001`–`0016`, active fallback C; evidence `20261204T111149Z-hub-staging-2026-11-30-r18-411965`).
> r15.2 is the previous protocol-6 release and must never be restarted against schema `0015` or later.
> **Owner:** Campaign Hub operator

## Preconditions

- reviewed commit reachable from `origin/multiplayer-hub` and an immutable annotated `hub-*` tag;
- deployment root `/home/ubuntu/ThelemarTools` is clean and the current release also has an annotated rollback tag;
- `.env.hub` is mode 0600, has an absolute `HUB_BACKUP_DIR`, and explicitly maps the Oracle `ubuntu`
  account with `HUB_BACKUP_UID=1001` and `HUB_BACKUP_GID=1001`;
- Hub, migration, container, security, and documentation gates passed;
- backup age <26h and last restore drill <35d;
- the host is dedicated to the Hub, and the rendered Compose model contains only the named Hub services;
- at least 4 GiB free on the release filesystem and 1 GiB on the backup filesystem.

## Prepare the tag on the local machine

Before requesting approval to create a release tag, check the local checkout against the actual remote head
and check the effective tagger (repository-local Git identity overrides the global identity):

```bash
git status --short --branch
git rev-parse HEAD
git ls-remote --heads origin refs/heads/multiplayer-hub
git config --show-origin --get user.name
git config --show-origin --get user.email
git ls-remote --tags origin 'refs/tags/<proposed-tag>*'
```

Stop if the intended commit is not the reviewed remote head, the tag name is occupied, or the effective
identity is a test placeholder. Do not tag from a stale or dirty checkout or discard existing edits to make
it clean. Use a separate clean worktree detached at the exact reviewed commit, or safely fast-forward the
checkout only after checking that no local edits or untracked paths overlap incoming files. Obtain explicit
approval for the exact new tag and commit; never move an existing tag or force-push it. After pushing, verify
that the remote tag object is annotated and its peeled commit is the approved SHA with
`git ls-remote --tags origin 'refs/tags/<proposed-tag>' 'refs/tags/<proposed-tag>^{}'`.
Tagging does not authorize a shared-host dry run or promotion.

## A7 release-engine maintenance transition

This is the only tag-policy exception to the ordinary reviewed-head rule. It exists because the then-deployed r11f
engine executes its own in-memory release helper; checking out a candidate does not make the candidate engine
execute the first transition.

> **Historical transition.** The D -> E -> M identities are recorded by annotated tags
> `hub-maintenance-2026-10-30` (E at `aef1090ea871eb46cdf550db3944ca5305c07fce`) and
> `hub-staging-2026-10-30-r12` (M at `3867e67049ca204898788a09c833bba96011ef2b`). Later releases such as
> `hub-staging-2026-11-27-r13` through `hub-staging-2026-11-29-r15.2` are ordinary reviewed-head promotions and do not use this exception.

Let **D** be deployed r11f at `4578c8671a7b05066fb9a19411cb8a31cdd753ef`, **A** the existing A7 line beginning
at `5b6c1a7dff2ae96ff23c82b491c0189979d07487`, **E** a narrowly reviewed engine-maintenance commit, and **M**
the later normal merge containing both A7 and E. Build E in a separate clean worktree based on exact D. The six
operational source assets in this preparation boundary are:

1. `deploy/hub/release.sh`;
2. `deploy/hub/release-helper.py`;
3. `compose.hub.release.yml`, limited to the reviewed three-line `services.maintenance.image` binding;
4. `compose.hub.recovery-mode.yml`;
5. `deploy/hub/systemd/thelemar-hub-backup.service`; and
6. `deploy/hub/systemd/thelemar-hub-maintenance.service`.

Keep all five required release-image `${...:?}` bindings and `backup.build: !reset null` intact. The only
permitted hunk in `compose.hub.release.yml` is the reviewed three-line maintenance-image binding:

```yaml
services:
  maintenance:
    image: ${HUB_RELEASE_BFF_IMAGE:-thelemartools-hub-bff}
```

The test-source portion of the preparation allowlist is:

7. `test/jest/hub/HubReleaseAutomation.test.js`;
8. `test/jest/hub/HubReleaseHelper.test.js`; and
9. `test/jest/hub/git-test-utils.js`.

`git-test-utils.js` is a test-only dependency, not a production or package dependency. The documentation
portion is:

10. `docs/hub/runbooks/deploy-promote.md`;
11. `docs/hub/runbooks/oracle-operations.md`; and
12. `docs/hub/runbooks/rollback.md`.

The additional test-only CI contract closure is:

13. `test/jest/hub/HubDeploymentContract.test.js`; and
14. `test/jest/hub/HubFirstRelease.test.js`.

These fourteen paths are the complete D-to-E source-preparation allowlist; they do not authorize construction,
tagging, or release. All other D paths must remain byte- and mode-identical. In particular, preserve D's
`deploy/hub/migration-policy.json` and migration files 0001-0009 byte-for-byte; they are fixed profile inputs,
not E deltas. Do not add A7 product behavior, runtime code, package/dependency or lockfile changes, or
migrations to E.

The release tests identify the actual checked-out tree from its protocol declaration, required migration
version, policy bytes, and migration files; no environment variable selects a profile. The D/E-compatible
profile is protocol 5, required migration 0009, the exact D policy, and exact D migration bytes 0001-0009.
The current A7 engineering M profile is protocol 6, required migration 0014, files 0001-0014, and migration
0011's schema-before-use policy with its irreversible usage-marker and marker-aware rollback checks.
The M+0015 profile is the same protocol 6 tree with required migration 0015, files and policy keys 0001-0015,
and migration 0015's provider-label consent expansion declared `previousAppCompatible: false` (ADR 0022).
The M+0015+0016/p7 profile is protocol 7 with required migration 0016, files and policy keys 0001-0016,
migration 0015 as above, and migration 0016's semantic-operation version expansion (it replaces
`semantic_operations_version_check` with `semantic_operations_version_contract_check` for ADR 0023 named-modifier
v2 rows), declared expand-phase and `previousAppCompatible: false`. The profile also requires `release.sh` to
name the named-modifier-v2-aware protocol-7 fallback requirement described below.
Unsupported or mismatched combinations fail closed. These are test-source profiles only: the M, M+0015 and
M+0015+0016/p7 profiles do not select a release target, approve migrations 0015 or 0016 or establish an E
commit.
The M-only marker checker, its npm command, and migration-0010-through-0014 rollback examples in `rollback.md`
are for a later M/qualified-image context; they are not available in E's inherited D package.

The recovery overlay and units are operational assets because fallback returns the checkout to E while the
qualified B application and scheduled-job images remain active.
The systemd units use a root-owned overlay installed under `/etc/thelemar-hub`, outside the source checkout,
so it remains available after the checkout returns to E. Their job-state precheck rejects incomplete,
starting, blocked, or explicitly fenced fallback state; install the overlay and revised units only through
the separately authorized `oracle-operations.md` procedure. Merge E normally into A; do not
publish an r11f application-tree downgrade or rewrite reviewed history. Re-review M's exact tree to prove both
A7 content and E's release-engine delta are present.

Before any candidate migration or traffic change, E's engine checks the actual M Compose rendering after
checking out M. Its private binding includes only the normalized campaign/provider fields; full rendered
Compose output is streamed to the helper and must never be persisted in release evidence. A failed binding
stops before migration and traffic. At fallback activation, the engine pins B's BFF/static/operations image
IDs and matching maintenance/backup references in the private state/environment pair. A durable transition
marker keeps scheduled jobs fenced until both files are committed and B has passed readiness; if state,
environment, tag, or marker operations fail, the release must report the failure and may not claim complete
recovery. On fallback failure, quiesce B and restore E before recording the blocked job state. Do not claim
jobs remain fenced unless the blocked state is confirmed.

Only after a fresh remote read identifies M as the reviewed `multiplayer-hub` head may an explicitly approved,
annotated `hub-maintenance-*` tag point to exact E. The private preparation record must bind E and M SHAs,
ancestry, the exact annotated tag object and peeled SHA, E's CI and operational qualification evidence hashes,
and the human approval. E must be a reachable ancestor of M; it is not represented as the remote head. The
existing release engine still enforces the exact remote tag object, peeled SHA, branch reachability, and normal
deployment checks. Never override `HUB_RELEASE_EXPECTED_BRANCH`, tag A or M as the maintenance exception, or
use an unqualified `first-release.sh`/process-substitution handoff. If E is not reachable from fresh M, its
r11f equivalence is not proven, or any evidence/approval is missing, stop without tagging.

The first transition is executed by D's already-running in-memory release engine/helper; checking out E does
not replace the process executing that transition. D's engine executes E once using the ordinary release path.
Its existing evidence predates explicit
release-engine fields, so independently bind this invocation to the deployed D release record and verify the
engine/helper bytes against D's exact source tree; do not infer its identity from candidate E. After
independent verification that E is now the installed source and its release engine is present, E's engine
must execute M/A7. New release records bind the executing engine's source commit/tree and the SHA-256 digests
of its `release.sh` and helper. The helper snapshot is made before candidate checkout; therefore E-to-M/A7
evidence identifies E's engine, not the M candidate. Before E-to-M/A7, verify a fresh invocation records E as
its engine source and the reviewed E script/helper digests. A candidate SHA or image revision label is not
release-engine identity. The maintenance-tag exception does not weaken the ordinary A7 release rule: the A7
tag must still identify the reviewed remote head exactly. No tag, shared-host dry run, or promotion is
authorized by this procedure text.

## r18 release-engine transition

The second use of the maintenance-tag exception above, with the same rules. It must complete before step 8 of
[r18 qualification and release order](#r18-qualification-and-release-order-fallback-c). No tag, shared-host dry
run, or promotion is authorized by this text. Never override `HUB_RELEASE_EXPECTED_BRANCH`. A human types every
confirmation; never use `--yes`.

> **Executed 2026-12-04.** Hop 1 released `hub-maintenance-2026-12-04-r18` (E18) under r15.2's engine, bound
> to fallback B, with no migrations (evidence `20261204T110513Z-hub-maintenance-2026-12-04-r18-404724`). Hop 2
> released r18 as a forward fix under E18's engine, bound to fallback C, applying `0015` and `0016` after a
> verified pre-release backup (evidence `20261204T111149Z-hub-staging-2026-11-30-r18-411965`); `/api/meta`
> reports protocol 7, the containers are healthy and no fallback is active. The text below is the procedure as
> it was run. E18 and r15.2 must never be restarted against schema `0015` or later.

### Why r15.2 cannot promote r18 directly

`release.sh` derives `ROOT` from its own location (`SCRIPT_DIR/../..`) and requires it to be
`/home/ubuntu/ThelemarTools`. The engine that runs a release is therefore always the deployed checkout's engine,
which before this transition was r15.2's. That engine cannot promote r18:

- it has no `--accept-forward-fix` option. `parse_arguments` fails `unknown option: --accept-forward-fix=…`
  before taking the lock or writing evidence. The exit status is 1, not the `exit 2` in the source, because
  `fail` returns 1 under `set -e`.
- its `validate_recovery_fallback` fails `protocol 7 requires a newly qualified full-workflow fallback` for any
  candidate protocol other than 6.

r18's engine cannot be run from another checkout either. Its recovery mode requires the executing engine's
source commit and tree to equal `CONTROL_SHA`, the deployed checkout's `HEAD`. So r18's engine must first become
the deployed checkout's engine, through a release that changes nothing else.

### Identities

| Name | Identity |
|---|---|
| **D** (deployed before the transition) | `hub-staging-2026-11-29-r15.2`, annotated object `19044975e92cef9d4e85e0d777b0c6b298b4cfd9`, commit `d60b1a9a03d71c47306c06934e8e9d501ea92006`; protocol 6, migrations `0001`–`0014` |
| **E18** (engine maintenance) | commit `0efbf7c5fb8ea81f11183dc3d9a444442886e5fc`, sole parent D |
| **R** (candidate) | `hub-staging-2026-11-30-r18`, annotated object `874003fc5fd898f701eb9745c807fb3ca18d3151`, commit `eaa97da2a52a56b4a2fdc1272557780263220ee0`; protocol 7, pending `0015` and `0016` (`previousAppCompatible: false`) |
| **Merge** | `306449e28f83603b95da1e594be06f92b014fc45`, parents `5c2725a74ee44b4c65a0880457c993405487807c` and E18; its tree equals `5c2725a74`'s tree, and it makes E18 reachable from `multiplayer-hub` |

E18 is D plus exactly two paths. Both are byte- and mode-identical (`100755`) to R and to the `multiplayer-hub`
tip:

1. `deploy/hub/release.sh` (sha256 `4bc739e60831a6ce306dcbec933c02941bb46d054f277e555723497bec71491a`); and
2. `deploy/hub/release-helper.py` (sha256 `94027b1793eadcaa39b992fa30b5677bac717ff61205ca012fe5266421bf4544`).

Every other D path is byte- and mode-identical in E18. That includes `deploy/hub/migration-policy.json`,
`compose.hub.yml` and the other Compose files, `server/`, `js/`, migrations `0001`–`0014`, `package.json` and
`package-lock.json`, and the protocol-6 / migration-`0014` declarations. E18 carries no application, runtime,
migration, policy, or protocol change. Its BFF and static images are rebuilt from D's application tree.
`deploy/hub/recovery-driver.sh` is an operator tool that `release.sh` never invokes, so it is not in E18; it
arrives with R.

E18's own tree is not a test baseline. Five D-era `HubReleaseAutomation.test.js` cases assert r15.2 engine
internals and fail against r18's engine. Their r18 replacements need non-test sources (r18's recovery checker,
`server/src/recovery-fallback-template-contracts.json` and the `0015`/`0016` plan), which E18 must not carry. The
merge's tree is the tested tip.

The proposed maintenance tag is **`hub-maintenance-2026-12-04-r18`**. It is annotated and points at exact E18.
The operator creates it only after review and explicit approval, and only after a fresh remote read shows the
merge reachable from `origin/multiplayer-hub`.

### Fallback manifest sequence

D's engine binds every protocol-6 candidate, E18 included, to a qualified protocol-6 fallback. E18's engine binds
R to protocol-7 fallback C. Only one manifest pair is active at a time, in `~/.local/state/thelemar-hub/recovery/`
as `qualified-fallback.json` and `qualified-fallback-evidence.json`, both mode `0600`.

| Fallback | Tag | Source | Manifest sha256 | Evidence sha256 |
|---|---|---|---|---|
| **B** (protocol 6) | `hub-fallback-2026-10-30` | `2c03c17a26fcecf5f1f53abbefef471741b938b0` | `139659427afca8361a1936a6fed03d6204d587d0baf3c3234a230d6244bc6f16` | `45d66f70296364d2508db071586d283084521e44849788bb2aba1b2f21dcc8c0` |
| **C** (protocol 7) | `hub-fallback-2026-11-30` | `7d690301b6ce66eada8c3930ed6cbc13dadadd69` | `892bc030642476c4930a5252d7422c9e2b0a2acc7101339c7e4bd9bd471accc1` | `db6e5cf6d2b7a7534a89d3b3bf8f24bce3be246718d49c398f2bc9c6809549d0` |

B is preserved at `~/.local/state/thelemar-hub/recovery-b-hub-fallback-2026-10-30/`. The order is:

1. Copy C aside to `recovery-c-hub-fallback-2026-11-30/`.
2. Install B for the D → E18 release.
3. Reinstall C before the E18 → R dry run.

Swap only with `install -m 600` copies, verify both sha256 digests after every swap, and never edit a manifest.
`active-fallback.tsv` must not exist at any point; stop if it, `active-fallback.env`, or `active-fallback.blocked`
is present.

### Operator sequence

Run D → E18 and E18 → R back to back in the same maintenance window. E18 is not a restore-drill target in
`server/src/restore-drill-targets.js`. The restore-drill credit is age-based (`hub_last_restore_drill_age_seconds`
in `monitor-host.sh`), so it must stay unexpired across the whole window. Each mutating or shared-host step below
needs its own explicit authorization.

1. **Read-only preflight.** Confirm all of the following, and stop on any mismatch:
   - the checkout is clean, at D, and `git describe --tags --exact-match` returns
     `hub-staging-2026-11-29-r15.2`;
   - the Hub is healthy;
   - a fresh `git fetch` shows the merge and R reachable from `origin/multiplayer-hub`;
   - the remote `hub-maintenance-2026-12-04-r18` tag object peels to E18, and the r18 tag object and commit match
     the table above;
   - B's and C's images are present locally;
   - C is the active manifest pair (sha256 above), B's preserved pair matches its digests, and no
     `active-fallback.*` file exists.

   ```bash
   cd /home/ubuntu/ThelemarTools && git status --porcelain && git rev-parse HEAD
   git fetch origin --tags
   git merge-base --is-ancestor 0efbf7c5fb8ea81f11183dc3d9a444442886e5fc origin/multiplayer-hub
   git rev-parse 'hub-maintenance-2026-12-04-r18^{commit}' 'hub-staging-2026-11-30-r18^{commit}'
   ls -la ~/.local/state/thelemar-hub/recovery/
   sha256sum ~/.local/state/thelemar-hub/recovery/qualified-fallback{,-evidence}.json \
     ~/.local/state/thelemar-hub/recovery-b-hub-fallback-2026-10-30/qualified-fallback{,-evidence}.json
   ```

2. **Preserve C, then install B.** Stop unless the active pair reports B's two digests.

   ```bash
   S=~/.local/state/thelemar-hub
   install -d -m 700 "$S/recovery-c-hub-fallback-2026-11-30"
   install -m 600 "$S/recovery/qualified-fallback.json" "$S/recovery-c-hub-fallback-2026-11-30/qualified-fallback.json"
   install -m 600 "$S/recovery/qualified-fallback-evidence.json" "$S/recovery-c-hub-fallback-2026-11-30/qualified-fallback-evidence.json"
   sha256sum "$S"/recovery-c-hub-fallback-2026-11-30/qualified-fallback{,-evidence}.json   # must equal C's digests
   install -m 600 "$S/recovery-b-hub-fallback-2026-10-30/qualified-fallback.json" "$S/recovery/qualified-fallback.json"
   install -m 600 "$S/recovery-b-hub-fallback-2026-10-30/qualified-fallback-evidence.json" "$S/recovery/qualified-fallback-evidence.json"
   sha256sum "$S"/recovery/qualified-fallback{,-evidence}.json   # must equal B's digests
   ```

3. **D → E18 dry run** (authorized shared-host dry run, executed by D's engine):

   ```bash
   ./deploy/hub/release.sh --dry-run hub-maintenance-2026-12-04-r18
   ```

   It must bind fallback B, plan no migration, and leave the checkout at D. Stop on any failure; nothing is
   mutated.

4. **D → E18 release.** Run `./deploy/hub/release.sh hub-maintenance-2026-12-04-r18`. The operator types D's
   confirmation exactly:

   ```text
   RELEASE hub-maintenance-2026-12-04-r18 0efbf7c5fb8ea81f11183dc3d9a444442886e5fc
   ```

   That is D's `local expected="RELEASE ${TAG} ${TARGET_SHA}"`, which has no forward-fix suffix.
   - A failure before cutover leaves r15.2 serving.
   - A failure after cutover does **not** restart r15.2. D's engine marks every protocol-6 candidate
     `RECOVERY_REQUIRED`, so `handle_failure` quiesces the E18 BFF and starts qualified fallback B. E18 applies no
     migration, so the schema stays at `0014`.
   - On any failure, stop the transition, keep B installed, and follow [rollback.md](./rollback.md).

5. **Verify E18 is the deployed engine.**
   - `git rev-parse HEAD` is E18, and `git describe --tags --exact-match` is `hub-maintenance-2026-12-04-r18`.
   - The release evidence records E18, and the Hub is healthy.
   - The next invocation (step 7) must record all of the following in its
     `~/.local/state/thelemar-hub/releases/<id>/state.tsv`. These must not be inferred from the candidate.
     - `release_engine_source_sha` = `0efbf7c5fb8ea81f11183dc3d9a444442886e5fc`
     - `release_engine_script_sha256` = `4bc739e60831a6ce306dcbec933c02941bb46d054f277e555723497bec71491a`
     - `release_engine_helper_sha256` = `94027b1793eadcaa39b992fa30b5677bac717ff61205ca012fe5266421bf4544`

6. **Reinstall C.** Stop unless the active pair reports C's two digests:

   ```bash
   install -m 600 "$S/recovery-c-hub-fallback-2026-11-30/qualified-fallback.json" "$S/recovery/qualified-fallback.json"
   install -m 600 "$S/recovery-c-hub-fallback-2026-11-30/qualified-fallback-evidence.json" "$S/recovery/qualified-fallback-evidence.json"
   sha256sum "$S"/recovery/qualified-fallback{,-evidence}.json   # must equal C's digests
   ```

7. **E18 → R dry run** (authorized shared-host dry run, executed by E18's engine), as step 8 of the r18 order:

   ```bash
   ./deploy/hub/release.sh --dry-run --accept-forward-fix=eaa97da2a52a56b4a2fdc1272557780263220ee0 hub-staging-2026-11-30-r18
   ```

   Check the engine identity fields from step 5. Stop on any failure or identity mismatch.

8. **E18 → R release** (step 8's mutating release, after a fresh backup). Run
   `./deploy/hub/release.sh --accept-forward-fix=eaa97da2a52a56b4a2fdc1272557780263220ee0
   hub-staging-2026-11-30-r18`. The operator types the forward-fix confirmation exactly:

   ```text
   RELEASE hub-staging-2026-11-30-r18 eaa97da2a52a56b4a2fdc1272557780263220ee0 FORWARD-FIX
   ```

   That is R's `local expected="RELEASE ${TAG} ${TARGET_SHA}"` followed by `expected="${expected} FORWARD-FIX"`.
   - A failure before the migrate step leaves `hub-maintenance-2026-12-04-r18` serving. E18 is D's application tree
     on schema `0014`. A retry is a fresh decision.
   - From the migrate step on, `0015`/`0016` may be applied, so follow
     [the forward-fix release rules](#forward-fix-release-migrations-the-previous-application-cannot-run-against).
     Recovery is fallback C under E18's engine. Here `CONTROL_SHA` is E18, which is also the executing engine's
     source. r15.2 and E18 must never be restarted against that schema.

## Protocol-7 qualified fallback (ADR 0023)

A protocol-7 candidate (named modifiers, migration 0016) is a new full-workflow fallback boundary. Before any
protocol-7 release — including a shared-host dry run, which also runs this gate — a protocol-7 fallback must be
built from an annotated `hub-*` tag, qualified as exact images in isolation, and recorded in the private
`qualified-fallback.json` manifest with its mode-0600 evidence. `release.sh` and `release-helper.py` refuse
the release otherwise. A protocol-6 qualified fallback never qualifies a protocol-7 release, even when its
manifest claims schema compatibility through 0016: a protocol-6 binary predates named-modifier v2 operations
and is not qualified to read persisted v2 history (ADR 0023 leaves that predecessor proof open), so restoring
it after the candidate wrote such rows is not a qualified fallback.

The protocol-7 qualification proves everything the protocol-6 HW/LoH-aware qualification proves (the exact
source/template contracts, Healing Word/Lay on Hands/exact replay/resource mirror/privacy/multi-target
workflows and boundary cases, pinned campaign configuration, exact tag/tree/images), and additionally:

- the fallback source and the candidate both require migration 0016 or later;
- the contract carries `namedModifierHistory` with exactly `capability:
  "character.named_modifier_actions.v2"`, integer `operationVersion: 2`, `protocolMarker:
  "_hubNamedModifierProtocolVersion"` and a non-empty, duplicate-free `operationKinds` list;
- `workflows.namedModifierV2History`, `namedModifierExactReplay`, `namedModifierPrivacy` and
  `protocol6ClientFence` are all `true` — the isolated qualification read persisted v2 history and the
  `_hubNamedModifierProtocolVersion: 2` document marker, exactly replayed a named-modifier receipt,
  confirmed the named-modifier privacy projection, and confirmed a protocol-6 client is fenced as described
  below;
- the fallback source tag declares that capability, version and marker, and its
  `SEMANTIC_MODIFIER_OPERATION_KINDS` closed literal list equals `operationKinds` exactly;
- every kind the candidate declares is in `operationKinds`. A candidate that adds a kind (for example a later
  targeted-effect kind) therefore requires a newly qualified protocol-7 fallback. A fallback may declare a
  superset of the candidate's kinds as long as its source declares that exact list in that order; a candidate
  declaring the same or fewer kinds is accepted. For r18, C and the candidate both declare the same sixteen
  kinds (the six original ADR 0023 kinds, then the ten counter-pack kinds);
- `sourceTemplateContracts` and `effectTemplateIds` equal, in order, the closed declaration in the fallback
  source's `server/src/recovery-fallback-template-contracts.json` (B's eight protocol-6 contracts first, then the
  Group 1 contracts; effect ids are the contracts' unique ids in first-appearance order). Protocol 6 keeps the
  fixed eight contracts and four effect ids;
- the contract carries `rulesPolicyHistory` with exactly `catalogVersions` (equal, in order, to the source's
  `SUPPORTED_CAMPAIGN_RULES_CATALOG_VERSIONS`), `catalog2Rules` (the source's catalog-2 rule ids in
  `RULE_MIN_CATALOG_VERSION` order), boolean `legacyPeerTargetingKey` (exactly `true` when the source declares
  `CAMPAIGN_PEER_TARGETING_LEGACY_KEY = "peerTargeting"` and exactly `false` when it does not — either mismatch is
  refused), `workflows` with exactly `activeCatalog2Context`, `historicalCatalog2Read`, `stashWithdrawReplay` and
  `peerTargetingOffEnforced`, each literally `true`, and `switchStatesQualified` equal to exactly
  `{"rulesPolicy": [true], "stashSelfServiceWithdraw": [false, true]}`. Any other value — a stash list of only
  `[false]`, a rules list containing `false`, a missing or extra switch — is refused: C must be qualified with the
  rules policy on and the stash switch both off and on. Extra or missing keys are refused at every level;
- the qualification evidence's `qualificationRun.phases` contains exactly one `fallback-p7-stash-off` and exactly
  one `fallback-p7-stash-on` phase. Each must have `runs: "fallback"`, `configurationProfile: "exact"`,
  `configurationSha256` equal to the manifest's bound `configurationBinding.sha256` (itself checked against
  `--configuration-sha256` / `--compose-config`), `switches` of exactly
  `{"rulesPolicy": true, "stashSelfServiceWithdraw": false}` or `{… true}` respectively, `workflows` with exactly
  the four named-modifier and four rules-policy workflow keys above, each literally `true`, and a positive integer
  `checkCount`. A missing, duplicated, mis-switched, failed or differently fingerprinted leg is refused. Other
  phases and extra keys inside a leg phase are the runner's own record and are not checked. Protocol 6 requires no
  leg phases.

The history preflight (`server/scripts/check-recovery-compatibility.mjs`) blocks any row the fallback cannot
read. During recovery `release.sh` feeds it the descriptor that `release-helper.py recovery-descriptor` derives
from the bound, revalidated manifest: B's default for a protocol-6 fallback, and the qualified kinds, template
contracts and rules catalogs for a protocol-7 fallback. The checker runs in exactly one place,
`recover_to_qualified_fallback` (called only from post-cutover failure handling); release preflight and
`rollback_application` validate the manifest and switch state but never classify history. `release.sh` passes the
descriptor file's exact bytes as `--fallback-descriptor` and records their digest as
`recovery_fallback_descriptor_sha256`, so the evidence digest is the digest of the argument the checker received.
If that descriptor cannot be produced or is empty, recovery is refused before the checker runs and the Hub stays
isolated (see [the data-history fence](./rollback.md#pre-rollback-data-history-fence-r15-to-fallback-b-or-r14)).
An active fallback's qualified switch states are reported by `release-helper.py recovery-state` (and
`recovery-manifest`) as `qualified_switches` (read from the bound manifest's
`rulesPolicyHistory.switchStatesQualified` for protocol 7; `{"rulesPolicy":[false],"stashSelfServiceWithdraw":[false]}`
for B). `release.sh` derives the switches it starts the fallback with from that record; see
[Qualified fallback switches](#qualified-fallback-switches).

An active protocol-7 fallback is reused only by a protocol-7 next release; recovery state for a different
protocol fails closed. Protocols without a reviewed fallback contract (8 and later) fail with “protocol N
requires a newly qualified full-workflow fallback”; extending the gate requires reviewing what that
protocol's fallback must read.

### Qualified fallback switches

Whenever `release.sh` starts a qualified fallback (`recover_to_qualified_fallback`, after a failed cutover) or
restores an active one (`rollback_application` while a fallback is the running baseline), it runs
`apply_qualified_fallback_switches` before `compose up … bff static`. It exports
`HUB_CAMPAIGN_RULES_POLICY_ENABLED` and `HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED` for that Compose call
(and always pins `HUB_DM_TYPED_ACTIONS_ENABLED=false`; see below) from two inputs only: the bound fallback's `qualified_switches` and the reviewed `.env.hub` values. An ambient value
for either switch is already refused in preflight, so nothing comes from the invoking shell.

| Bound fallback | `.env.hub` rules | `.env.hub` stash | Started with (rules / stash) | `recovery_fallback_switch_source` |
|---|---|---|---|---|
| B, or any protocol-6 manifest | any | any | `false` / `false` | `default-off` |
| Protocol 7 with a missing, unparsable or malformed `qualified_switches` (non-boolean state, missing key, extra key) | any | any | `false` / `false` | `default-off` |
| C (`rulesPolicy` `[true]`, `stashSelfServiceWithdraw` `[false, true]`) | exactly `true` | not `true` | `true` / `false` | `contract` |
| C (`rulesPolicy` `[true]`, `stashSelfServiceWithdraw` `[false, true]`) | exactly `true` | exactly `true` | `true` / `true` | `contract` |
| C, any | not `true` (unset, empty, `false`, `TRUE`, `1`) | any | `false` / `false` | `contract` |

`recovery-manifest` and `recovery-descriptor` accept only the exact C switch states above, so the bound manifest
always records C as qualified with both. `apply_qualified_fallback_switches` nevertheless keeps its general rule
for any well-formed record (a defensive record listing only `false` for a switch keeps that switch off), and
anything malformed falls back to `default-off`.

A switch is on only when `.env.hub` says exactly `true` **and** the fallback was qualified with it on; the stash
switch additionally requires the derived rules switch to be on, as the BFF does. The environment alone never
turns a switch on. Evidence records `recovery_fallback_switch_source`, `recovery_fallback_rules_policy` and
`recovery_fallback_stash_withdraw`. The plain previous-release application rollback (no qualified fallback
involved) pins neither switch: that release's own `compose.hub.yml` decides, as before.

**Production row (2026-12-04).** Since the same-tag r18 redeploy that enabled party-stash self-service withdrawals
(release evidence `20261204T123749Z-hub-staging-2026-11-30-r18-444239`), `.env.hub` says exactly `true` for both
rules and stash, so a C start or restore takes the `true` / `true` row. Verify the host's `.env.hub` and
`/api/meta` before relying on this.

**DM typed actions: from `.env.hub` on a release, always off on a fallback.** `HUB_DM_TYPED_ACTIONS_ENABLED` gates
`character.dm_typed_actions.v1`. r18 shipped it dark; r19 (`hub-staging-2026-12-04-r19`, deployed 2026-12-04)
makes it operable from `.env.hub` for the release itself, and production `.env.hub` has held exactly `true` since
the 2026-12-05 same-tag redeploy (evidence `20261205T172932Z-hub-staging-2026-12-04-r19-987473`). No qualified
fallback was qualified with it on, so every fallback path still pins it off:

| Path | `HUB_DM_TYPED_ACTIONS_ENABLED` | Evidence |
|---|---|---|
| r18 (previous release, rollback target) `compose.hub.yml` | hard-pinned `"false"` (not interpolated, so `.env.hub` cannot reach the BFF) | — |
| r18 (previous release, rollback target) preflight | refused when set in the invoking environment, or when `.env.hub` holds anything other than absent or exactly `false` (`true`, `TRUE`, `1`, empty …), naming r19 | refusal before any backup, migration or service change |
| r19 (deployed) `compose.hub.yml` | `${HUB_DM_TYPED_ACTIONS_ENABLED:-false}` from `.env.hub`; the BFF is on only for exactly `true` | `.env.hub` hash in the release evidence |
| r19 (deployed) preflight (`assert_dm_typed_actions_config`) | refused when set in the invoking environment; `.env.hub` must hold the line absent, exactly `true` or exactly `false` (`TRUE`, `1`, `yes`, empty … refused, as is an unreadable value) | refusal before any backup, migration or service change |
| Qualified fallback B or C, started or restored (any engine) | `apply_qualified_fallback_switches` always exports `false` (contract and `default-off` alike), even when `.env.hub` says `true` | `recovery_fallback_dm_typed_actions=false` |
| Plain previous-release application rollback | not pinned: that release's own `compose.hub.yml` decides (r18 hard-pins `"false"`) | — |

Because a release runs the deployed checkout's engine, r19 had to be released by r18's engine with the line
absent or `false`, and was enabled afterwards by r19's own engine; any future r18-engine run (after a rollback to
r18) again needs the line `false` or absent. See
[r19 release order](#r19-release-order-dm-typed-actions) and
[operations](../operations.md#dm-typed-actions-switch).

### Forward-fix release: migrations the previous application cannot run against

A pending migration whose policy declares `previousAppCompatible: false` (r18's `0015` and `0016`) makes
application-only rollback impossible once it is applied. `release.sh` refuses such a release unless the operator
explicitly accepts **forward-fix** recovery for that exact candidate:

```bash
./deploy/hub/release.sh --dry-run --accept-forward-fix=<full candidate commit SHA> <tag>
./deploy/hub/release.sh --accept-forward-fix=<full candidate commit SHA> <tag>
```

The SHA is the tag's peeled commit (`git rev-parse '<tag>^{commit}'`), all 40 (or 64) lowercase hex digits. The
migration-plan phase admits the release only when every one of these holds:

- a qualified recovery fallback is required for the candidate and the fallback gate (`validate_recovery_fallback`,
  which runs in preflight, before the migration plan) passed in this run;
- the bound fallback manifest's protocol equals the candidate's protocol;
- the manifest's `schemaCompatibleThrough` is at or above every pending migration;
- the acknowledgement equals the candidate commit SHA.

It is refused, before any backup, migration or service change, when:

- the flag is missing (`… do not permit the previous application; a forward-fix release requires
  --accept-forward-fix=<full candidate commit SHA> and a qualified recovery fallback, otherwise split the release`);
- the value is abbreviated or not lowercase hex, or names another commit;
- the flag is given twice or empty (argument error);
- `HUB_RELEASE_ACCEPT_FORWARD_FIX` is set in the invoking environment, whatever its value (the acknowledgement is a
  reviewed command-line decision, not ambient configuration);
- no qualified fallback passed the gate, its protocol differs, or its `schemaCompatibleThrough` is below a pending
  migration or cannot be verified;
- the flag is given but no pending migration needs forward-fix.

When admitted, the final typed confirmation changes to `RELEASE <tag> <sha> FORWARD-FIX`, and the plan prints
that failure recovery is the qualified fallback. The operator types it; an agent never does. `--yes` skips the
typed confirmation as before, so do not use it for a forward-fix release. Evidence records
`forward_fix_accepted=true`, `forward_fix_candidate_sha`, `forward_fix_fallback_tag`, `forward_fix_migrations`
(the pending `previousAppCompatible: false` list, which `release-helper.py migration --plan` reports as
`previousAppIncompatibleVersions`), `recovery_fallback_schema_compatible_through`, and `rollback_compatible=false`.

`rollback_compatible` stays `false`. A failure after migrate therefore never restarts the previous application:
the BFF is quiesced and `recover_to_qualified_fallback` starts the bound fallback (after its history preflight),
or the Hub stays isolated for an [isolated-restore database rollback](./rollback.md#database-restore-rollback).

### r18 qualification and release order (fallback C)

r18 ships migrations `0015` and `0016` with protocol 7; r16 and r17 ride inside r18 rather than shipping
separately. The order below is mandatory; each step depends on the previous ones. Steps 1 and 2 are merged on
the r18 line. Step 7 (DRILL-REPIN) was completed on 2026-12-04 with credited drill `20261204T101555Z-5cc4d2`
(see its status in [backup-restore.md](./backup-restore.md#drill-repin-for-r18-migration-0016)). Step 8 (the
release) was performed on 2026-12-04 (evidence `20261204T111149Z-hub-staging-2026-11-30-r18-411965`).

1. Merge the counter pack (its final closed `SEMANTIC_MODIFIER_OPERATION_KINDS` and final `0016` CHECK) and the
   r16/r17 work into the r18 line. *Merged:* `SEMANTIC_MODIFIER_OPERATION_KINDS` in
   `js/hub/hub-semantic-operations.js` is the sixteen-kind list (the six named-modifier, effect-group and
   `hp.temp_grant` kinds, then the ten counter-pack kinds exported as `SEMANTIC_COUNTER_OPERATION_KINDS`), and
   `server/migrations/0016_named_modifier_semantic_operations.sql` admits exactly those kinds as version-2 rows.
   The kind list is frozen from here on: any later kind change invalidates C's qualification.
2. Merge the protocol-7 qualification harness extension (catalog-2 fixture, switch legs, source-declared
   Group 1 template contracts). *Merged:* `server/scripts/qualify-recovery-fallback.mjs` runs it automatically
   when `--source-sha` has protocol 7, using `server/scripts/recovery-qualification/p7-contract.mjs`,
   `p7-workflows.mjs` and `named-modifier-kinds.mjs`; see
   [Producing C's qualification evidence](./rollback.md#producing-cs-protocol-7-qualification-evidence).
3. Freeze **fallback C** as the r18 feature tree and create its annotated `hub-fallback-…` tag (operator).
4. Run the qualification for C against the r18 candidate with rules policy on and the stash switch both off
   **and** on (`switchStatesQualified.stashSelfServiceWithdraw: [false, true]`, with one recorded
   `fallback-p7-stash-off` and one `fallback-p7-stash-on` phase under the exact configuration fingerprint),
   including the catalog-2 fixture. The run proves C reads candidate-written protocol-7 history across all
   16 declared operation kinds under both stash states. Group 1 is covered by contract, not by history rows:
   C carries its Group 1 template contracts and effect IDs verbatim from its own source declaration
   (`server/src/recovery-fallback-template-contracts.json`), and the run writes no Group 1 history. That is
   sufficient for r18 because C's runtime files differ from the candidate's only by the zlib1g CVE-2026-85091
   image patch to `server/Dockerfile`, which changes no application code or persisted shape (see step 9), and the
   runner refuses to start unless the host checkout's runtime files match
   `--candidate-sha`. Finalize the manifest and evidence (see
   [Producing C's qualification evidence](./rollback.md#producing-cs-protocol-7-qualification-evidence)).
5. Transfer C's exact images (`docker save` / `docker load`) and the mode-0600 manifest and evidence to
   `~/.local/state/thelemar-hub/recovery/` (operator).
6. Run the read-only history preflight against production with C's descriptor to confirm C can read the
   current history.
7. DRILL-REPIN, completed before the window. *Done 2026-12-04:* credited drill `20261204T101555Z-5cc4d2`; the
   current restore-drill credit expires about 2027-01-08, and release preflight refuses an expired one. It needed
   step 5 done and the annotated r18 tag already created and pushed, because the forward-copy leg builds its migrate image from that tag: tag r18, then DRILL-REPIN, then
   step 8. Follow the [DRILL-REPIN procedure](./backup-restore.md#drill-repin-for-r18-migration-0016): one
   credited drill of the then-deployed r15.2 release with the forward-copy leg (`./restore-drill.sh fwd-migrate
   --r18-tag <R18_TAG>`, then `./restore-drill.sh fwd-prove`) between its `baseline-after` and `cleanup`, so a
   fresh credit covers the window and the weeks after it, and `0016` on a restored copy has been applied from the
   r18 source and served by C's exact protocol-7 images, never a protocol-6 binary. The migrate image is a
   source-identical rebuild, not the image `release.sh` deploys. The r18 tag is `hub-staging-2026-11-30-r18`
   (annotated object `874003fc5fd898f701eb9745c807fb3ca18d3151`, commit
   `eaa97da2a52a56b4a2fdc1272557780263220ee0`): C plus documentation and the zlib1g image patch reviewed in step 9.
   After step 8 succeeds, the post-deploy repin in the same section adds the r18 drill target with C as its
   rollback leg. *Post-deploy repin:* the r18 registry entry is pinned in the repository (repin commit); the host
   pin checkout update and recovery-driver rebuild (recipe steps 3–4) are pending.
8. SCHEMA-WINDOW, on or before **2026-12-27**: fresh backup, an authorized shared-host
   `--dry-run --accept-forward-fix=<sha>`, then the mutating release. Step 8 runs only after the
   [r18 release-engine transition](#r18-release-engine-transition) has made E18 the deployed engine, in the same
   window. r15.2's engine, deployed until then, cannot parse `--accept-forward-fix` and refuses protocol 7.
   *Done 2026-12-04:* fresh backup verified, r18 released under E18's engine as a forward fix bound to fallback C,
   `0015` and `0016` applied (evidence `20261204T111149Z-hub-staging-2026-11-30-r18-411965`).
9. The r18 candidate is C plus docs-only commits and the zlib1g CVE-2026-85091 image patch: `server/Dockerfile`
   installs `zlib1g` at least `1:1.2.13.dfsg-1+deb12u1` and rejects older revisions, and
   `.github/workflows/hub.yml` independently verifies it. That patch was reviewed for persisted-shape changes and
   has none (no `server/src`, `server/migrations`, `js` or protocol change), so it does not require requalifying
   C. C's qualified fallback images still carry `zlib1g` `1:1.2.13.dfsg-1`, which Node cannot reach (it bundles
   its own zlib), and those images run only during recovery. Any further code delta between C and the candidate needs a new
   review for persisted-shape changes and, if one exists, a new qualification.

### r19 release order (DM typed actions)

r19 is a plain protocol-7 release on top of r18: no SQL, route, store or protocol change (protocol `7`, required
migration `0016`, no pending migration), so it needs no `--accept-forward-fix` (which is refused when no pending
migration needs it), keeps fallback C (`hub-fallback-2026-11-30`) as the bound protocol-7 fallback, and its
automatic post-cutover rollback target is the r18 application. It adds the operable DM typed-actions switch and
the campaign page's DM **Counters** controls. **Status: done — deployed 2026-12-04, enabled 2026-12-05.** The
annotated tag `hub-staging-2026-12-04-r19` (tag object `5235295629b93f10af31e5570f7ba009c2d1b97e`) points at
`fcad68d86ba027e0b7e411080809d4ba4daa7dfe`, the tip of `origin/multiplayer-hub`. Both steps below completed;
`/api/meta` (protocol 7) now lists `character.dm_typed_actions.v1`, `party_stash.self_service_withdraw.v1` and
`campaign.rules_policy.v1`, schema is `0016`, no fallback is active and fallback C stays bound. A physical DM
game-day acceptance of the Counters UI is outstanding. The steps are kept as the record and as the procedure for
re-enabling after a disable or a rollback to r18.

**Party stash stayed on.** Party-stash self-service withdrawals were enabled in production on 2026-12-04 by a
same-tag r18 redeploy (release evidence `20261204T123749Z-hub-staging-2026-11-30-r18-444239`). Keep
`HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED=true` and `HUB_CAMPAIGN_RULES_POLICY_ENABLED=true` in `.env.hub`
across both steps below: removing either would disable the stash for every campaign. This does not change r19's
qualification: r18's and r19's engines both accept the stash line from `.env.hub` and refuse it from the invoking
shell, r19 changes no stash code, and fallback C is qualified with the stash switch both off and on. After each
step, also verify that `/api/meta` still lists `party_stash.self_service_withdraw.v1` and `campaign.rules_policy.v1`.

The engine that runs a release is the deployed checkout's `release.sh`. Until r19 was deployed that was r18's
engine, which refuses `HUB_DM_TYPED_ACTIONS_ENABLED=true` in `.env.hub`. The order is therefore two separate,
separately approved steps:

1. **Release r19 with the switch off, on r18's engine.** Leave the line out of `.env.hub` (or set it to exactly
   `false`). With the normal preconditions (fresh backup, restore-drill credit, fallback C bound), run the dry run
   and then the live release:

   ```bash
   ./deploy/hub/release.sh --dry-run hub-staging-2026-12-04-r19
   ./deploy/hub/release.sh hub-staging-2026-12-04-r19
   ```

   The operator types `RELEASE <tag> <full-sha>`; never use `--yes`. Verify that r19 is deployed and that
   `/api/meta` reports protocol `7` and does **not** list `character.dm_typed_actions.v1`.

   **Done 2026-12-04** on r18's engine (deployed checkout `eaa97da2a`, typed-actions line absent): dry run
   `20261204T134409Z-hub-staging-2026-12-04-r19-467626`, then live
   `20261204T134532Z-hub-staging-2026-12-04-r19-470361`, succeeded; `previous_tag` `hub-staging-2026-11-30-r18`,
   no pending migrations, fallback C bound (manifest `892bc030…`, qualification `db6e5cf6…`).
2. **Enable it with r19's own engine.** After separate approval, set `HUB_DM_TYPED_ACTIONS_ENABLED=true` in
   `.env.hub` and apply it with a same-tag redeploy, dry run first. Leave every other line as it is; in particular
   `HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED=true` stays (see above):

   ```bash
   ./deploy/hub/release.sh --dry-run --allow-redeploy hub-staging-2026-12-04-r19
   ./deploy/hub/release.sh --allow-redeploy hub-staging-2026-12-04-r19
   ```

   Again the operator types the confirmation; never `--yes`. Verify that `/api/meta` lists
   `character.dm_typed_actions.v1`.

   **Done 2026-12-05** on r19's engine: `.env.hub` gained `HUB_DM_TYPED_ACTIONS_ENABLED=true` (env SHA-256 prefix
   `37c808aea90d4a93` → `9e9b7a2abbb8d0b8`); dry run `20261204T141632Z-…-483132`, then live
   `20261205T172932Z-hub-staging-2026-12-04-r19-987473`, succeeded (`release_engine_source_sha` `fcad68d86`).

To disable it, set the line to `false` (or remove it) and repeat the same-tag redeploy; verify the capability is
gone. If r19 is rolled back to r18, r18's compose runs the switch off; reset `.env.hub` to `false` or remove the
line before r18's engine is invoked again, keeping the stash line `true` (see
[rollback](./rollback.md#qualified-fallback-switches-c-vs-b) and
[operations](../operations.md#dm-typed-actions-switch)).

### Protocol-6 clients against a protocol-7 server

Static and BFF images ship together, so a protocol-7 release serves protocol-7 pages. A tab cached from the
previous release still sends `x-hub-protocol-version: 6` (and `v=6` on the realtime socket). Protocol 6 stays
accepted for existing lanes, so such a tab keeps working until it touches named-modifier v2 state:

- submitting a version-2 `named_modifier.*` operation returns 426 `PROTOCOL_UPDATE_REQUIRED` with
  `protocolVersion: "7"`;
- reading an event page containing an applied v2 named-modifier operation, or importing a document carrying
  `_hubNamedModifierProtocolVersion: 2`, returns 426 `PROTOCOL_UPDATE_REQUIRED`;
- a protocol-6 socket that would receive (or replay) such an event is sent `{type: "protocol_update_required",
  protocolVersion: "7"}` and then closed with code 4001.

ADR 0023 additionally fences protocol-6 reads of affected character documents, owner-lease acquisition,
PATCH after v2 history and exact-receipt retries after authorization; confirm those paths in the reviewed
candidate before tagging. The client must reload to protocol 7; nothing is converted or dropped.

## Procedure

### First initialized release only

Use this path only when the clean, tagged deployment predates `deploy/hub/release.sh`. Fetch the reviewed
candidate tag without changing the checkout, then execute the wrapper directly from that immutable tag:

```bash
git fetch --no-tags origin refs/tags/hub-staging-YYYY-MM-DD:refs/tags/hub-staging-YYYY-MM-DD
bash <(git show hub-staging-YYYY-MM-DD:deploy/hub/first-release.sh) \
  --dry-run hub-staging-YYYY-MM-DD
```

The wrapper holds the normal release lock, captures the legacy SHA/tag and running BFF/static/backup image IDs,
hashes the legacy Compose/Caddy tree, checks out the candidate, and hands those values to the existing release
engine. The release engine revalidates the complete handoff, pins the prerelease backup to the captured
immutable image with no build or pull path, and restores the legacy checkout on any pre-cutover failure. After
the dry run returns to the legacy tag, run the same command without `--dry-run`; the human must enter the normal
typed release confirmation.

Legacy OCI revision labels may contain either the full commit SHA or a unique Git abbreviation. Both validation
layers resolve the label through the deployment repository and require it to identify the exact rollback commit;
missing, malformed, ambiguous, or unrelated labels fail closed.

Do not use the wrapper after the first successful release. Do not copy candidate files into the legacy
checkout, run a moving branch, or check out the candidate before the wrapper captures the rollback boundary.

From the repository root, inspect the read-only path first:

```bash
./deploy/hub/release.sh --dry-run hub-staging-YYYY-MM-DD
```

The dry run locks the release path, validates the host/current deployment/tag, checks live HTTPS/WebSocket/
metrics through `monitor-host.sh`, verifies the Compose model remains confined to the Hub service allowlist,
checks out the candidate, revalidates the candidate Compose rendering, builds its exact source, and produces
the migration compatibility plan. It does not create a backup, apply migrations, grant roles, or recreate
services. Before building, it keeps every pre-build Compose image alive under a unique
`hub-release-preserve-<release-id>` tag. A dry run verifies all five preserved image identities before restoring
the first mutable tag, restores the previous checkout and all mutable image tags, then removes those temporary
preservation tags.

Run the deliberate release:

```bash
./deploy/hub/release.sh hub-staging-YYYY-MM-DD
```

The script prints the full tag/SHA, annotated tag identity, pending expand migrations, and rollback identity,
then requires `RELEASE <tag> <full-sha>` exactly before production mutation. `--yes` is reserved for an
operator-controlled non-interactive terminal and does not bypass any safety check.

Annotated tags are mandatory. Cryptographic tag-signature verification is opt-in with
`HUB_RELEASE_REQUIRE_SIGNED_TAG=1`; enable it only after the release-tag process signs tags with a key trusted
by the Oracle host.

Strict phases are: process lock; preflight/current health; rollback capture; encrypted backup plus
authentication/hash/`pg_restore --list` verification; immutable checkout; candidate build and migration plan;
operator approval; forward migration and role grants; account-entitlement reconciliation/readiness; BFF/static/
edge cutover; then complete health, TLS, WebSocket, metrics, migration, container, icon, service-worker, and
backup-age checks. JSON and text evidence are mode 0600 under
`~/.local/state/thelemar-hub/releases/`.

`compose.hub.release.yml` binds the prerelease backup to the exact current operations image and binds migration,
grant, BFF, and static services to the exact image IDs captured after the candidate build. It removes the
backup build path and uses `--pull never`; the script revalidates candidate IDs and the BFF revision label
immediately before migration, so mutable local Compose tags cannot replace reviewed images. The candidate
operations image is built with the other release images, restored to the previous tag after a dry run or
pre-cutover failure, and retained only after a successful release for subsequent backups. After a successful
release, the previous five images remain available under the unique preservation references recorded in the
release evidence, so a later application rollback does not depend on an otherwise unreferenced Docker image ID.

`--repair-backup-ids` may change only `HUB_BACKUP_UID` and `HUB_BACKUP_GID` in `.env.hub`. It never runs
`chown`. Release commands recreate only BFF, static, and edge, may stop only the Hub BFF on the incompatible
failure path, and never run Compose `down`, remove services, or delete volumes.

## Stop conditions

- lock contention, dirty source, lightweight/moved/unreachable tag, or source/tag SHA drift;
- wrong repository/root/user/UID/GID, permissive `.env.hub`, missing/relative backup path, or low disk;
- current health/TLS/WebSocket/metrics/container/backup evidence failure or a non-Hub Compose service;
- migration checksum/plan mismatch or pending migration without explicit release-policy metadata;
- any contract-phase migration;
- backup/restore evidence missing;
- readiness failure;
- BFF using owner database role;
- origin/cookie/proxy mismatch;
- privacy/authorization regression;
- missing r9 designated operator, failed account-entitlement backfill/reconciliation, or an attempt to enable
  invite admission before entitlement enforcement;
- outbox starts aging;
- a protocol-7 candidate without a qualified protocol-7 named-modifier-v2-aware fallback, or any candidate
  protocol without a reviewed fallback contract;
- a pending `previousAppCompatible: false` migration without an admitted
  [forward-fix acknowledgement](#forward-fix-release-migrations-the-previous-application-cannot-run-against), or
  any `HUB_RELEASE_ACCEPT_FORWARD_FIX` in the invoking environment.

## Configuration knobs

Operator overrides are deliberately explicit:

| Variable | Default | Purpose |
|---|---|---|
| `HUB_RELEASE_EXPECTED_REPOSITORY` | `TrueMichato/ThelemarTools` | Exact normalized GitHub origin |
| `HUB_RELEASE_EXPECTED_ROOT` | `/home/ubuntu/ThelemarTools` | Exact deployment checkout |
| `HUB_RELEASE_EXPECTED_BRANCH` | `multiplayer-hub` | Branch that must contain the tag |
| `HUB_RELEASE_EXPECTED_HOST_USER` | `ubuntu` | Required operating-system account |
| `HUB_RELEASE_EXPECTED_HOST_UID` / `HUB_RELEASE_EXPECTED_HOST_GID` | `1001` / `1001` | Required host identity |
| `HUB_RELEASE_MIN_ROOT_FREE_KB` | `4194304` | Minimum release-filesystem free space |
| `HUB_RELEASE_MIN_BACKUP_FREE_KB` | `1048576` | Minimum backup-filesystem free space |
| `HUB_RELEASE_LOCK_FILE` | `/run/lock/thelemar-hub-release.lock` | Host process lock |
| `HUB_RELEASE_EVIDENCE_DIR` | `~/.local/state/thelemar-hub/releases` | Private durable evidence root |
| `HUB_RELEASE_REQUIRE_SIGNED_TAG` | `0` | Set to `1` to require `git verify-tag` |

`HUB_RELEASE_MIGRATE_IMAGE`, `HUB_RELEASE_GRANT_ROLES_IMAGE`, `HUB_RELEASE_BFF_IMAGE`, and
`HUB_RELEASE_STATIC_IMAGE` are internal immutable IDs set by the script; operators must not preconfigure them.

The following variables are test-only seams and must never be set in an operator environment:

| Variable | Test purpose |
|---|---|
| `HUB_RELEASE_TEST_MODE` | Enables test-only behavior, including the non-Linux lock fallback |
| `HUB_RELEASE_SIMULATE` | Replaces real phases with the deterministic simulation |
| `HUB_RELEASE_TEST_HOLD_LOCK_SECONDS` | Holds the simulated preflight for lock-contention coverage |
| `HUB_RELEASE_TEST_ROLLBACK_COMPATIBLE` | Sets planned migration compatibility |
| `HUB_RELEASE_TEST_DEPLOY_ROLLBACK_COMPATIBLE` | Simulates unexpected compatibility drift at deploy |
| `HUB_RELEASE_TEST_PLANNED_MIGRATIONS` | Supplies simulated planned/applied versions |
| `HUB_RELEASE_TEST_FAIL_PHASE` | Fails one named top-level phase |
| `HUB_RELEASE_TEST_FAIL_STEP` | Fails `grant-roles` or `pre-cutover-status` inside deploy |
| `HUB_RELEASE_TEST_RECOVERY_REQUIRED` / `HUB_RELEASE_TEST_RECOVERY_QUALIFIED` | Simulates the full-workflow fallback requirement and its qualification |
| `HUB_RELEASE_TEST_TARGET_PROTOCOL` / `HUB_RELEASE_TEST_RECOVERY_QUALIFIED_PROTOCOL` | Simulates the candidate protocol (default 6) and the protocol the fallback was qualified for |
| `HUB_RELEASE_TEST_TARGET_SHA` | Simulates the candidate commit SHA the forward-fix acknowledgement must equal |
| `HUB_RELEASE_TEST_INCOMPATIBLE_MIGRATIONS` | Simulates the pending `previousAppCompatible: false` list (defaults to the planned set when `HUB_RELEASE_TEST_ROLLBACK_COMPATIBLE` is not `true`) |
| `HUB_RELEASE_TEST_RECOVERY_SCHEMA_COMPATIBLE_THROUGH` / `HUB_RELEASE_TEST_RECOVERY_TAG` | Simulates the qualified fallback's `schemaCompatibleThrough` and tag name |

Simulation is rejected unless both test mode and simulation are `1`; successful simulations emit
`status=simulated`, never production success evidence.

## Rollback

Before migration apply, failure leaves the running containers and database unchanged. Once forward migrations
complete, evidence records `schema_mutated=true` and the exact planned/applied version sets. If role grants or
the pre-cutover migration status then fails, traffic remains on the previous schema-compatible application;
the script restores the previous checkout/image tags but never reverses or restores the database.

After cutover, the script automatically rolls back only the BFF/static application images and source when
every applied migration declares the previous app compatible. It never reverses migrations and never restores
a backup automatically. Once all previous mutable image tags are restored and verified, a failure to delete a
temporary preservation tag is recorded for manual cleanup but does not prevent the previous BFF/static/edge
services from being recreated and verified.

Normal planning rejects schema-incompatible or contract migrations before apply/cutover, unless the operator
admitted an acknowledged [forward-fix release](#forward-fix-release-migrations-the-previous-application-cannot-run-against).
For such a release (r18), a failure after migrate quiesces the BFF and recovers to the bound qualified fallback,
or keeps the Hub isolated; it never restarts the previous application. Otherwise the BFF-stop and
isolated-restore instruction path is defense in depth for unexpected compatibility drift after traffic
mutation, not a normal reachable release flow. It preserves the current database, backup, and evidence. Use
[rollback.md](rollback.md) and [backup-restore.md](backup-restore.md).

### r15 rollback fence: forward-fix once new history exists

r15 is tagged `hub-staging-2026-11-28-r15` (protocol 6, migrations through `0014`) and is carried by r15.2, r18 and the
deployed r19; see its [release notes](../implementation-status.md#r15-release-notes-deployed-as-r152). The release
script cannot see this fence, because r15, r14, r14b and fallback B share the same protocol and schema.

- **Deploying r15 is reversible.** Until new history exists, rolling back to r14b or fallback B is safe.
- **The point of no return** is the first time a DM turns peer targeting **Off**, or the first Group 1 spell
  cast through the Hub. After that it is forward-fix only: B and r14b cannot load a campaign whose active rules
  are peer targeting Off (HTTP 400), and after a Group 1 cast automated recovery keeps the Hub isolated.
  Group 1 spells go live on deploy in already-enrolled campaigns, so this point can arrive soon after promotion.
- **Keep `HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED` unset or off for r15.** Turning it on lets a DM turn
  stash self-service withdrawals On, which is another point of no return. r15's and r15.2's `compose.hub.yml`
  does not pass it through, so it is off there whatever `.env.hub` says. The r16 work (shipped only inside r18,
  tagged `hub-staging-2026-11-30-r18` and deployed 2026-12-04) is the first that passes it (default `false`). Enabling it after an
  r16-or-later deployment is a separate approved decision; follow
  [operations](../operations.md#party-stash-self-service-withdraw-switch).

Before any rollback from r15, run the
[pre-rollback data-history fence](rollback.md#pre-rollback-data-history-fence-r15-to-fallback-b-or-r14).

From r18 (which carries r16 and r17), this point of no return still applies to B, r14 and r14b, but not to
recovery to a qualified fallback C, whose descriptor reads catalog-2, legacy `peerTargeting` and Group 1 history;
see [rollback.md](rollback.md#r18-recovery-decision-forward-fix-only).

## Manual break glass

Contract migrations are intentionally outside `release.sh`. First complete a successful expand release and
compatibility window. Then schedule downtime, take another verified encrypted backup, stop only the Hub BFF,
run the reviewed contract migration manually with the schema owner, and accept that automatic application
rollback is unavailable. Restore only into an isolated PostgreSQL 17 target, validate it, and switch databases
through the runbook; never restore over production, edit the ledger, or run an ad-hoc down migration.
