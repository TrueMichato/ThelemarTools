# Browser performance harness

See [Reference-list rendering](../../docs/list-virtualization.md) for the virtual
row lifecycle, compatibility option, rollout boundary, and measured results.

- **`measure.mjs`** measures load/interaction response and checks logical content.
- **`measure-site.mjs`** follows real menu clicks and global search across documents.
- **`measure-sheet.mjs`** measures actual Sheet input and verifies independent durable readback (below). It does not use list readiness.
- **`profile.mjs`** ranks sampled CPU self time during a real page load.

Requires the existing `playwright` and `http-server` development dependencies and Playwright
Chromium. Run benchmarks sequentially, without other browser tests or CPU-heavy jobs.

## Site navigation and global search: `site-trusted-v1`

```bash
node scripts/perf/measure-site.mjs --catalog "$PUBLIC_MANIFEST" --pages index,items,actions --runs 3 --out "$OUT/site.json"
```

Use installed headless Chrome (1440×1000, 1× CPU) or `--channel chromium --touch`
for emulation. The public manifest needs its sibling `r5-indexed/` response directory;
omit `--catalog` for a lean run with no auto books (excludes Crafting). This isolated
loopback run mirrors fetch/XHR, blocks external DNS and service workers, and stubs
remote fonts/images and missing `/img`. Never use personal data. `index` types a
primer and ten queries, opens the XPHB Fireball result and searches again in Spells.
Other destinations use Home menu clicks or `--direct`. Times cover clicks across time
origins or final input through a two-frame opportunity, not INP or persistence.
For Items and the blank Sheet, `:usable` is a **separate** measurement from
the same start through the selected detail or a real +1 temporary HP edit.
It includes intervening automation and checks. A second document verifies the
blank character's ID and HP in IndexedDB outside that timing window.
Use `--interactions` for Items/Spells list controls, `--history enabled|disabled`
for restoration, and `--profile` separately. On reference pages `--revisit` returns
to Home in the same context and repeats the menu click in a new document, checking
the same catalog, order and selected detail. It is distinct from history restoration.
`heap` is used JS heap in bytes after opening, without forcing garbage collection.
Items profile phases include the source passes, variant construction and enhancement;
their times can overlap and should not be added. Compare ordered outcomes and configuration
with `--compare FILE` using the same driver. Run `--controls` without the catalog for
delayed/wrong results and with it for a missing book.

## Repeated Sheet actions: `sheet-actions-v1`

```bash
# Use the same runner on both revisions. Keep outputs outside the checkout.
node scripts/perf/measure-sheet-actions.mjs --cycles 11 --out "$OUT/before.json"
node scripts/perf/measure-sheet-actions.mjs --cycles 11 --compare "$OUT/before.json" --out "$OUT/after.json"
node scripts/perf/measure-sheet-actions.mjs --channel chromium --device narrow --cycles 11 --out "$OUT/touch.json"
node scripts/perf/measure-sheet-actions.mjs --profile --cycles 1 --sessions 1 --out "$OUT/phases.json"
```

This is installed headless Chrome by default. `measure-sheet.mjs` below also accepts
`--channel chrome` but still defaults to bundled Chromium. No silent fallback. Use
`--rows 3` for the lean inventory, `--flow gear` or `--flow pickers` to isolate a path.
The default is three fresh contexts with the synthetic complex character, a namesake,
40 real catalog items, and the B1P pack. The font route disables HTTP caching; no
public library, service worker, network latency, personal save or physical phone is modeled.

Time a trusted click/tap or last input through two consecutive correct frames. Check
the active ID, visible pane content, summary row, AC, Constitution save, weapon attack,
and an independent IndexedDB read (polling upper bound, not write duration). Check
focus on Add Item / Add Spell, search, clear and reopen; the shared spell section is
mounted directly and a real spell selection verified, not a timed whole wizard.
Digests cover rendered query rows, not offscreen virtual results. `inputFramesMs`
measures each input to the next animation callback, not native key queuing or INP.
DOM/listener/heap samples follow forced collection outside actions. Profile phases are
synchronous, nested and overlapping; never add them or compare to clean samples.
`selfMs` excludes time in other instrumented synchronous calls, not uninstrumented
callees or asynchronous work. `state` and `draft` distinguish live and detached reads.

`--compare` rejects mismatched configurations, incomplete baselines or different
ordered results. Inspect first use separately, then compare session medians and p75
over at least ten warm cycles in both orders. Require gains above one 60 Hz frame,
10% of the baseline and twice the run-to-run noise; repeat ranges over 20% before
drawing conclusions. Also inspect the worst pause, long tasks and durable results.

### Equipment through the next action: `sheet-sequence-v1`

```bash
node scripts/perf/measure-sheet-actions.mjs --flow play --cycles 22 --out "$OUT/play.json"
node scripts/perf/measure-sheet-actions.mjs --flow respec --cycles 22 --catalog "$PUBLIC_MANIFEST" --out "$OUT/edit.json"
node scripts/perf/measure-sheet-actions.mjs --flow respec --weapon --cycles 22 --catalog "$PUBLIC_MANIFEST" --out "$OUT/weapon.json"
```

Both flows use the same synthetic level-14 Wizard with incomplete history, real
spellbook choices, powered boots, a namesake and a 40-row inventory. Each cycle
alternates shield on/off and toggles Flanking via Combat. `play` never opens
Respec. `respec` also opens it (including More on narrow screens), checks the
current owner's gear, level, decisions and issues, opens the starting scores and
cancels via Escape. The sequence runs from the equipment gesture to usable
Flanking feedback or the settled editor, including automation between gestures.
The separate storage reader runs concurrently; its polling is not a prerequisite
for the next gesture. Forced collection and validation are outside the timed
sequence. Use the same runner and `--compare` on the second revision.

Without `--catalog`, this uses the B1P pack. With it, supply the same pinned
public manifest as `measure-site.mjs`; `PUBLIC_CATALOGS` checks the known
complete Sheet counts. A book change requires a separately verified manifest
and a new matched baseline, not relaxing the catalog check. No real character
or private book is accepted. Never compare the raw times of the two flows as
if they represented the same interaction.

`--weapon` selects the distinct `sheet-weapon-v1` series for either `play`
or `respec`. The Wizard alternates a Darkmetal longsword, with Boots of Speed
explicitly equipped and attuned (the original shield fixture only requires
that the toggle exists). Check the actual attack button and projected 1d10,
the stored 1d8 and material identity, and a final reload. In `respec` use
the real Cancel button and verify focus returns; the timed sequence still
ends at the editable scores. Separate first use for **each** on/off direction.
This is an invented stress case, not a replay of anyone's character.

## Character Sheet: `sheet-trusted-hp-v1`

```bash
# Point OUT at an existing directory outside the checkout. Run serially.
node scripts/perf/measure-sheet.mjs --controls --out "$OUT/controls.json"
node scripts/perf/measure-sheet.mjs --runs 3 --out "$OUT/baseline.json"
# Recheck a single stratum; omit any selector to include all of its values.
node scripts/perf/measure-sheet.mjs --device narrow --fixture complex --pack present --cache primed --runs 3 --out "$OUT/repeat.json"
node scripts/perf/measure-sheet.mjs --device desktop --fixture roster --path switch --runs 3 --out "$OUT/switch-repeat.json"
# B2 only: a separate comparison, expected to FAIL on unchanged Stage A.
node scripts/perf/measure-sheet.mjs --auto --runs 3 --out "$OUT/automatic.json"
```

**Decision rule before optimization:** compare only matching versions, fixture digest, browser,
machine, viewport, cache, pack, path and sample counts; no errors, failed primers, missing
coverage or changed outcomes. Use three or more observations per cell. Noise allowance is the
larger of 5% of the baseline median and 1.4826 times its median absolute deviation. A meaningful
median improvement must clear **all** of 100 ms, 10% and twice that noise, with no p75 or
other-path regression beyond that path's allowance. Repeat cells with range over 20% of
the median before drawing conclusions. `summary.noise` applies to navigation-to-acceptance
except for switches, where the comparison starts at selection. Use separate repeated baselines
to check drift. If unchanged medians differ by more than the allowance or a repeat remains
noisy, leave that comparison unresolved. Nearest-rank p75 at n=3 is the maximum, not a stable tail estimate. These are
screening thresholds, not a release SLA or evidence for a physical-device warm-resume goal.

### What the Sheet run measures

- `empty/start`: plain navigation with no saves. Time the visible start actions, then click
  Blank and add one temporary HP to that draft (its maximum HP is zero). Verify the same
  generated ID becomes a saved character. No character JSON or personal profile is needed.
- `simple`, `complex`, `roster`: direct saved `?id=`, explicit Resume on a bare URL, and
  switching from another saved character using native selector typeahead. The two-row
  fixtures target a level-one fighter or a Fighter 5 / Wizard 5 / synthetic Wayfinder 1
  with a raised Intelligence maximum and an Athletics ability pin. The 100-row fixture
  includes identical names, levels, classes and HP. Rows are deliberately lean, exercising
  load-time reconciliation rather than modeling the size of a particular player's save.
- `--auto` runs **only** the B2 bare-URL path. It seeds `charsheet-last-character-id`
  to a different row from the newest, leaves `charsheet-reopen-last-character` at its
  default, and sends no selection input. Ordinary runs clear both preferences, including
  between HTTP-primed samples. Thus explicit Resume still targets the newest `_savedAt`
  by click after B2 lands. Do not compare an automatic opening to a `?id` navigation
  as though they were the same scenario.

`startMs` and `toolsLoadedMs` are diagnostics, **not** successful character loads.
After the blocking overlay disappears, the driver checks the active state, controller,
selector and URL against the expected ID before editing. `inputMs` records a trusted
number-input arrow step (−1 current HP for saved characters). `acceptedMs` is navigation
to the bubbling trusted change after state and the second combat display agree.
`actionToAcceptedMs` starts at the trusted blank/Resume click or selector change.
These include Playwright input, actionability and scrolling, not human think time.
`durableMs` is a separate upper bound from navigation to an independent same-origin
reader observing the new value in IndexedDB. It neither asks the Sheet to save nor
reloads it, which could let unload recovery mask a failed save. The rescue mirror must
clear. All IDs and non-target HP must survive. Ability scores, class effects, local
feature entries, overrides and catalog sizes are checked before admitting a sample.

### Controls and limits

Each cell uses Chromium at 1× CPU, desktop 1440×1000 or **touch-enabled** narrow
390×844, service workers blocked, an isolated loopback server and fresh storage. Cold
explicitly clears HTTP cache; primed reuses the same context after a verified uncounted
same-path load. The runner replaces only the local brew index and serves a synthetic
dependency-free pack through the actual loader. It stubs the remote font stylesheet
with empty CSS and blocks external DNS. No default remote books, personal data, deployed
compression, live-network or physical-device timings are included.

`present` requires a successful pack merge. `interrupted` returns a non-cacheable
503 for that pack on every attempt, including primers. Its expected errors remain in
the raw log. Independent characters must still work with a book warning. The complex
character must instead show the missing-rules dialog and preserve the original target
row: report `blockedMs` (and `actionToBlockedMs` where applicable), never a fast edit.

### Indexed books and outage trials (opt in)

```bash
node scripts/perf/measure-sheet.mjs --fixture complex --pack indexed --runs 3 --out "$OUT/indexed.json"
node scripts/perf/measure-sheet.mjs --fixture complex --pack retained --cache primed --runs 3 --out "$OUT/retained.json"
node scripts/perf/measure-sheet.mjs --fixture complex --pack missing-parent --cache cold --runs 3 --out "$OUT/missing-parent.json"
```

These use a different fixture digest. Only the public parent supplies the
Wayfinder feature text. CDP supplies synthetic responses at the configured
book, both lookup indexes and the indirect parent; no third-party network
access or service worker is needed. The ordinary local pack remains unchanged.
`indexed` keeps the four responses available. `retained` warms a fresh profile
once with the complete set, closes the Sheet, then refuses book requests with
503s. The separate saved-book database survives between visits; the character
roster and local preferences are reset. The instrumented HP edit, durable
readback and inherited rule must all pass, and retained visits must report
saved rules without a single successful public response. Inspect `books`,
`bookStatus`, `parentVerified` and the primer before comparing times. The
primer must reach all four URLs. A failure is not an offline timing sample.
These trials test a book-server outage, not a first visit without site assets.

`missing-parent` has no primer or automatic reopen. It serves the indexed
book and both lookup indexes, but returns 503 for the indirect parent alone.
The direct file must be listed as loaded, the merge must fail naming the
missing source, and the original character must remain protected. A valid
refusal reports `blockedMs`, **not** an accepted or durable edit.

`phases.prepareBooks` times the shared preparation before Sheet `pInit`,
once rather than once per waiting caller. `_pMergeBooks` is the homebrew
merge, which can run inside preparation for indexed books or later for
local-only packs. `_pGetBrewProcessed_` can consume an already prepared
result. These overlapping spans are diagnostics; don't sum them or count
a missing phase as zero work.

`--controls` first exercises an uncounted Resume click, then injects faults at
`_pLoadCharacter_` in isolated documents only. A saved
link must be rejected for actually activating its indistinguishable sibling. After a
normal Resume reference, a 5 s hold on the real activation **after** the start shell
must add at least 75% of the hold to both navigation and click-to-acceptance, with
the real edit and durable readback still passing. The command fails if either control
is insensitive. Neither controls nor primers enter baseline summaries.

`series[device/fixture/path/pack/cache]` retains `runs`, `summary` and any `primer`.
Review top-level `errors` and `finishedAt` before using a report. Network totals include
same-origin navigation and resources in a 4,096-entry buffer; module counts use script
initiators excluding classic script tags. Cache hits are zero-transfer, nonempty decoded
bodies. Raw long tasks and overlapping method spans cover the whole navigation through
verification plus a 100 ms delivery tail. `actionPhases` and `actionNetwork` isolate work
starting after the selection. `largeJsonParse` covers explicit JS `JSON.parse` calls on
strings of at least 1,024 characters, **not** all browser parsing, compilation or CPU time.
Instrumentation adds overhead. A missing expected phase, partial catalog, unexpected error,
or failed primer invalidates the run; changed data or loading contracts require review
and a new baseline. Run `node --test scripts/perf/*.test.mjs` separately from measurements.

### Stage A reference observation

On `b956bbcb9` (macOS x64, Chromium 149.0.7827.55), 80 cells × 3 observations
yielded 204 verified edits and 36 expected blocks, excluding 40 primers. With the pack
present, the narrow primed complex character took **3,548 / 3,598 ms** (median / p75)
from navigation via Resume, **1,774 / 1,804 ms** from the click. The local HTTP cache
served all 219 same-origin entries, including 135 modules. This does not isolate the
cause of the wait. Nine cells triggered the range rule. Independent repeats also showed
drift, e.g. the same narrow primed complex Resume median reached 3,836 ms, outside the
177 ms noise allowance. Re-establish a matched baseline before attributing a gain.

## Repeatable before/after measurements

```bash
# Run this BEFORE changing application code.
node scripts/perf/measure.mjs --serve --pages items,spells,feats \
  --runs 3 --label before --out perf-before-v2.json

# After the application change, use identical flags and the same machine.
node scripts/perf/measure.mjs --serve --pages items,spells,feats \
  --runs 3 --label after --baseline perf-before-v2.json --out perf-after-v2.json

# Optional interaction recipes (use the flag for BOTH baseline and candidate).
node scripts/perf/measure.mjs --serve --pages items,spells,feats \
  --runs 3 --interactions --out perf-interactions-v2.json

# CPU-throttled/narrow-viewport results form a SEPARATE comparison series.
node scripts/perf/measure.mjs --serve --pages items,spells,feats \
  --width 390 --height 844 --cpu-throttle 4 --out perf-narrow-v2.json
```

`--serve` binds this checkout to an OS-assigned, unique loopback port. `--port 5099` selects a
specific port instead; an occupied port fails rather than accidentally measuring another
checkout. The server verifies that it serves this checkout's `items.html`, uses `max-age=600`,
and closes on completion. No persistent process or separate dev server is needed.

Without `--serve`, use `--origin https://example.com/tools` or a running local origin (default:
`http://localhost:5050`). `--help` lists all options. The default suite remains
`bestiary,spells,items,classes,crafting`; Classes is intentionally **not** required to virtualize.

## Readiness and schema version

Results have `schemaVersion: 2` and `readinessVersion: "toolsLoaded-logical-paint-v2"`.
**Old row-stability/threshold baselines are incompatible.** Rebaseline unchanged application
code with v2; do not compare old `listReadyMs` values to new ones.

The browser init script listens for `toolsLoaded` **before application scripts run**. It then
checks that `dbg_page.primaryLists` are initialized/not dirty, have a nonempty loaded dataset,
and keep the same logical loaded/matching arrays and counts across two animation frames.
Standard pages must also display the correct `matching/loaded` result counter.
Classes, Names and Encounter Generator have an explicitly reported custom-counter exception;
they still require the lifecycle signal and logical lists. Arbitrary custom pages without
these contracts fail instead of falling back to mounted-row stability.

Two animation-frame callbacks allow a paint between callbacks. This is a **response proxy**,
not a guaranteed presentation timestamp, INP, or another Core Web Vital. Mounted rows are
never a readiness threshold. A valid filter can produce zero matches.

## Measurements

| Field | Meaning |
|---|---|
| `firstRowMs` | First observed row, descriptive only; not a readiness/comparison gate. |
| `toolsLoadedMs` | Application lifecycle event timestamp. |
| `listReadyMs` | Lifecycle + logical/counter checks + two-frame endpoint. |
| `logicalLoadedRows` | All registered primary-list items, not every raw data entity. |
| `logicalMatchingRows` | All matching/sorted items, including unmounted matches. |
| `listRows` / `logical.lists[].mountedRows` | Mounted primary rows only; sublists excluded. |
| Per-list `renderedLogicalRows` / `isVirtualRendering` | Public renderer diagnostics where supported; `null` on legacy lists. |
| `materializedRows` / per-list `materializedElements` | Retained row trees/descendant elements, including detached trees; `null` if safely unobservable. |
| `rowBuilderMs` / `rowBuilderCalls` | Synchronous `getListItem` time/calls, **including metadata/filter work**, not just DOM. |
| `loadPhases` | Reached page loading hooks, by method name; phases may overlap other metrics. |
| `longTaskTotalMs` / `longTaskMaxMs` / `longTaskCount` | Main-thread long tasks through the load collection window. |
| `brewRawMs` / `brewProcessedMs` | Wrapped BrewUtil2 load/processing time; nested calls are not exclusive CPU time. |
| `requestCount`, `bytesTransferred`, `bytesDecoded`, `servedFromCacheCount` | Resource Timing network metrics; cross-origin timing restrictions apply. |
| `remoteBrewRequestCount` | Requests to GitHub/GitHubusercontent hosts. |
| `brewProps` | Processed homebrew counts, a correctness signal rather than a speed metric. |

Load collection includes the existing 500 ms post-readiness tail for delayed observer/task
delivery. Logical identity/materialization traversal happens **after** this timing window;
it never reads a lazy `.ele` getter. It prefers `peekEle()`; a `null` return is an
unmaterialized row, **not** permission to fall back to `.ele`. Only legacy items without
`peekEle` use eager `ele` or `_ele` own data properties.
It does not estimate cumulative DOM construction/cache eviction when no safe diagnostic
surface exists. Row-builder calls are not a substitute for materialized-tree counts.

`pages.<page>.<phase>.runs` retains every observation, instrumentation reach, warnings, errors,
source configuration and per-list correctness digests. Top-level phase timings are medians.
Viewport, Chromium version, CPU throttling, origin, storage policy and enabled scenarios are
recorded. A missing hook/call, timeout, unexpected console/page/network error, missing hash,
duplicate identity, result-counter mismatch, or inconsistent run is a failure.

The one development-resource exception is a missing local `/sw-injector.js`, a generated
optional service-worker bootstrap. Its 404/aborted request/resource-console error are retained
as warnings. Data failures and JavaScript exceptions are **never** covered by this exception.
Service workers are blocked in both tools for controlled cache behavior.

## Content correctness

The harness uses each registered row's **actual page hash**, entity `__prop` discriminator,
and optional `customHashId`, rather than assuming `name|source` uniquely identifies everything.
It SHA-256 hashes ordered loaded and matching identity arrays per list and across primary
lists. Duplicate identities and matching objects absent from loaded items are rejected.

Within a phase, every run must have identical identities/order, homebrew counts and source
configuration. Before/after comparisons also check these values and interaction outcomes.
A digest detects a dropped/duplicated/reordered row; it does not prove the complete underlying
entity payload or exported content is unchanged. Export/selection behavior needs separate
functional tests. Dataset changes upstream require investigation and a new controlled baseline,
not acceptance as a performance improvement.

## Optional interaction scenarios

`--interactions` currently has tested recipes for Items, Spells and Feats. Other pages remain
in the load suite with an explicit interaction skip. Each recipe uses actual browser input:

1. Type `longsword`, `fireball`, or `alert`; require a nonempty narrower logical result and an
   observed logical update.
2. Click the clear-search control; require exact restoration of ordered matching identities.
3. Click Name sort for each primary list; require direction/order change with unchanged counts.
4. Click an included **real source mini-pill** associated with matching entities; verify source
   state and logical results change. If none is visible, report a skip, never a made-up timing.
5. Wheel each scrollable primary list; require scroll position movement. Non-scrollable lists skip.
6. Establish a first-row deep link, then press `k` to wrap to a far result; require the actual
   target hash and a mounted row intersecting the list viewport.

Scenarios report trusted-input-to-two-frame `responseMs`, logical update count, long-task
total/max, and full-result digests separately from initial loading. They never call internal
search/sort/filter setters to manufacture a successful input result. Deep-link setup and final
UI Reset are untimed; Reset verifies/restores initial matching identities before the next warm
run. These are single repeatable responses, **not** a sustained scroll/jank benchmark or
proof of bounded caching over a full-dataset traversal.

## Cache policy and comparison caveats

- Each cold run gets fresh origin storage and an explicit Chromium HTTP-cache clear.
- Warm runs share a context after one unmeasured priming load; origin storage and HTTP cache
  are warm. Priming errors fail the phase. No personal browser profile/storage is imported.
- Site defaults may automatically load remote homebrew. Source configuration and homebrew
  counts make this visible; this is not implicitly a site-data-only benchmark.
- Only compare the same configuration and browser version. Two harness-owned fresh loopback
  servers may differ in port; other cross-origin comparisons are refused.
- Local `http-server` does not gzip like production. Do not compare local byte counts with
  deployed transfers. Remote timing restrictions can hide transfer sizes.
- Default noise threshold is 5%; use at least three runs and repeat noisy results.
- A nonzero exit means validation/comparison failure or a regression beyond the threshold.
  A small DOM or a lower load time cannot override a failed correctness check.

## CPU profiling and harness tests

```bash
node scripts/perf/profile.mjs --serve --page items --top 30
node scripts/perf/profile.mjs --url https://example.com/tools/bestiary.html
node --test scripts/perf/*.test.mjs
npx eslint scripts/perf/*.mjs
```

The profiler shares lifecycle readiness, viewport/CPU flags, identity checks and error
instrumentation. It prints loaded/matching/mounted counts plus the matching digest.
High **self time** identifies candidate functions; `(program)` includes native work such as
JSON parsing/compilation/GC, while `(idle)` is waiting. Sampling overhead means profile spans
are not directly comparable with measurement load times. Method instrumentation itself also
adds overhead; before and after runs must use the same harness.
