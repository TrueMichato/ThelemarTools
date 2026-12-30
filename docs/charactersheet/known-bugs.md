# Character Sheet — Known Bugs Tracker

Living list of confirmed character-sheet bugs surfaced by the E2E suite
(`test/e2e/specs/tgtt-*.spec.ts`) or otherwise reproducible. Each entry
should include: status, repro, suspected root cause, affected tests, and
notes for whoever fixes it.

When fixing one, move the entry to the **Resolved** section with a
commit reference rather than deleting it.

## Convention: put the *status* in the test title, not just the ID

A test title carrying `CS-BUG-NNN` can mean two opposite things — a
**regression guard** asserting the fixed behaviour, or a
**characterization** asserting the behaviour the bug still produces.
Nothing in the ID distinguishes them, so a reader who trusts the title
can invert the meaning of the assertion.

Write the status into the title:

```js
it("CS-BUG-170 (FIXED in v39): disabled-but-conditional now reaches the line too", ...)
```

Measured across `test/jest/` at the time of writing:

| | count |
|---|---|
| bug IDs appearing in a test **title** (`it`/`test`/`describe`) | **72** |
| — of those, carrying an explicit status marker | **1** |
| bug IDs anywhere in `test/jest/` (titles + comments + bodies) | 179 |
| `## CS-BUG-` headings in this file | 99 |
| — of those, carrying a trailing `— OPEN`/`— FIXED` marker | **30** |

The status marker in *this* file cannot serve as the discriminator,
because 69 of 99 entries do not carry one. The title is the only place
the reader is already looking.

Two measurement traps, both hit while establishing the above:

- **Scope the grep to the whole title, not its first token.** A pattern
  anchored as `it("CS-BUG-` returns **5**, because it misses every
  `describe()` and every trailing parenthetical (`... (CS-BUG-118)`).
  The true count is 72 — off by 14×, and in the direction that makes
  the problem look already solved.
- A characterization test is only reachable by `jest -t` if the ID is
  in the **title**; 107 of the 179 mentions are in comments or bodies
  and are invisible to the runner.

---

## Phase 16 — E2E spec doctrine sweep (no-blind-spots)

A doctrine sweep across the 19 TGTT E2E specs replaced every
`void buildXChecks; // CS-BUG-NNN` suppression with the canonical
`withSkipReason(buildXChecks(...), "CS-BUG-NNN")` wrapper added to
`scripts/_genTgttPools.helpers.ts`. Helper invocations now stay in
the `featuresMatrix` even when the picks they assert are blocked,
carrying the CS-BUG pointer so `scripts/auditE2eCoverage.mjs` and
human reviewers see the gap instead of a hidden hole.

Specs touched (all still report **✓ FULL** coverage after the edit):
- `tgtt-arcane-archer-fighter-hochling.spec.ts` (`buildBattleTacticChecks`, `buildAnyArcaneShotChecks` → CS-BUG-017)
- `tgtt-belly-dancer-rogue-jaknian.spec.ts` (`buildSpecialtyChecks` → CS-BUG-017)
- `tgtt-gambler-rogue-clairnian.spec.ts` (`buildSpecialtyChecks` → CS-BUG-017)
- `tgtt-horror-warlock-theocracian.spec.ts` (`buildAnyInvocationChecks` → CS-BUG-017)
- `tgtt-jester-bard-dendulra.spec.ts` (~~`buildJesterActChecks` → CS-BUG-017~~ — **skip lifted**, see the CS-BUG-017b note below)
- `tgtt-trickster-rogue-goblin.spec.ts` (`buildSpecialtyChecks`, `buildTricksterTrickChecks` → CS-BUG-017)

Open bugs re-affirmed by the sweep (no new CS-BUGs filed; all
failures encountered during validation matched existing entries):
- **CS-BUG-017** still blocks pick-rendering for Specialties past L11,
  Battle Tactics past L3, Trickster Tricks, ~~Jester Acts~~,
  Eldritch Invocations, Arcane Shot, Pact Boons (now visible via
  `skipReason` on every helper-emitted row).
  **Jester Acts are no longer blocked** — the College of Jesters
  full-support pass found the root cause (three duplicate
  options-group scanners each re-emitting the `refOptionalfeature`
  pool as a grant, inflating the pick count and shadowing the real
  picker) and fixed it at all three sites. Measured act counts are
  now exactly 3 / 4 / 5 / 5 at L3 / L6 / L14 / L20, matching the
  `subclassTableGroups` "Jester's Acts Known" column, and
  `buildJesterActChecks()` runs unwrapped. The other pools listed
  here were **not** re-verified against that fix and may share the
  same cause — worth re-measuring before assuming they are still
  broken.
- **CS-BUG-013** still blocks Horror Warlock pact-magic slots.
- ~~**CS-BUG-018** still blocks several class resource maxes.~~
  **Superseded** — CS-BUG-018 itself is Fixed, and the resource-max
  failures attributed to it here were the harness resource-surface
  blindness now tracked as **CS-BUG-027**. The Indomitable and Action
  Surge maxes assert and pass.

Infra note: three `beforeEach` hook timeouts under 3-worker parallel
load (the original `gotoWithThelemar` flake — not a regression; the
same specs pass under `--workers=1`). No new infra bugs filed.

### Iteration 2 — export-loss fix + universal-helper coverage

A follow-up iteration addressed two gaps surfaced after the first
sweep:

**Infra fix — post-test JSON exports lost under parallel workers.**
Before: a 6-spec / 3-worker run produced only ~9 of 48 expected
`test-results/exports-for-validation/<spec>/<test>--<status>.json`
files; per-spec coverage was a binary "all 6 or zero". Root cause:
`EXPORTS_ROOT` in
[characterSpecFactory.ts](../../test/e2e/utils/characterSpecFactory.ts)
was anchored to `process.cwd()`, which Playwright workers can rebase
to a per-test output dir that gets nuked by the per-test cleanup.
Fix: anchor `EXPORTS_ROOT` to `path.dirname(fileURLToPath(import.meta.url))`
three segments up — worker-cwd-independent. Also added a sentinel
`_export_failures.log` append-on-catch so future losses surface
without depending on `console.warn` buffering. Verified: 36/36
exports on the re-run; 19/19 on the Phase H follow-up; no failures
log written in either run.

**Coverage additions — 4 specs upgraded with universal helpers**
(all four remain ✓ FULL/OK after the edits, no test regressions):
- `tgtt-mercy-monk-changeling.spec.ts` —
  `buildSpecialtyChecks("Monk")` (replaces 10 open-coded
  `skipReason: "CS-BUG-017"` rows) + `buildPreciseStrikeChecks()`
  (Mercy Monk's Precise Strike Methods picker; first use of the
  helper in any spec).
- `tgtt-child-of-sun-sorcerer-hochling.spec.ts` —
  `buildAnyMetamagicChecks(["TGTT"])` appended additively to the
  existing rich `pickToggleable` rows so the per-pick
  `pickedFeatureGrants` probe is also exercised.
- `tgtt-heroic-soul-sorcerer-halfogre.spec.ts` — same additive
  pattern.
- `tgtt-hexblade-divine-soul-tortle.spec.ts` — introduced
  `HEXBLADE_LEVELMAP = {1:1, 2:2}`, added
  `buildAnyInvocationChecks(["XPHB","XGE","TGTT"], …,
  HEXBLADE_LEVELMAP)` for the Warlock leg, and migrated the
  Sorcerer leg from the deprecated `buildMetamagicChecks` to
  `buildAnyMetamagicChecks(["TGTT"], …, SORC_LEVELMAP)`. Pact Boon
  (`buildAnyPactBoonChecks`) deliberately omitted: the build caps
  at Warlock 2 and Pact Boon arrives at Warlock 3.

**Deferred to a future iteration** (not blocked by any CS-BUG, but
require non-trivial preset inspection before wiring):
- `buildDreamwalkerChecks` — no current spec uses the Dreamwalker
  subclass; helper waits on the first such spec being authored.
- `buildPactBoonChecks` / `buildAnyPactBoonChecks` for the
  Horror Warlock spec (Phase H.3 hexblade leg already skipped per
  level cap; horror-warlock would need a `withSkipReason("CS-BUG-017")`
  wrapper since picks don't surface).

### Iteration 3 — full-suite verification + weapon-mastery coverage

A third sweep validated the Iteration-2 export-loss fix at full
suite scale and resolved the deferred weapon-mastery coverage:

**Full suite verification.** A clean
`rm -rf test-results/exports-for-validation` + full
`tgtt-*.spec.ts` run (3 workers, 31.3 min) produced **120 passed /
1 failed (Horror Warlock L1 export-round-trip — pre-existing 60 s
timeout, infra) / 38 skipped**, with **every one of the 20 export
directories populated** (56 JSON files total — every test that
reached `afterEach` exported successfully; no
`_export_failures.log` written).

**Weapon-mastery picker is deterministic.** Extracted from the L1
exports across all 7 martial specs: the wizard's
`selectFirstAvailableWeaponMasteries(N)` reliably picks the first
N proficient simple weapons in DOM order — `Club + Dagger` for the
six 2-pick presets, `Club + Dagger + Dart` for the only 3-pick
preset (`PRESET_FULL_ARCANE_ARCHER_HOCHLING`). All 20 spec
directories produced exports under the same naming.

**Coverage additions — 7 specs upgraded** (all FULL except
hunter-zodiac which lands at 92% OK due to multiclass leg
distribution; all compile clean, no test regressions on the
single-spec re-verify of bastion-paladin: 6/6 expected exports):
- `tgtt-arcane-archer-fighter-hochling.spec.ts` —
  `buildWeaponMasteryChecks(["Club","Dagger","Dart"])` (Fighter
  3 picks).
- `tgtt-bastion-paladin-bugbear.spec.ts`,
  `tgtt-chained-fury-barbarian-minotaur.spec.ts`,
  `tgtt-belly-dancer-rogue-jaknian.spec.ts`,
  `tgtt-gambler-rogue-clairnian.spec.ts`,
  `tgtt-trickster-rogue-goblin.spec.ts` —
  `buildWeaponMasteryChecks(["Club","Dagger"])` (2 picks each).
- `tgtt-hunter-zodiac-centaur.spec.ts` —
  `buildWeaponMasteryChecks(["Club","Dagger"])` added to both
  `HUNTER_FEATURES_MATRIX` (L20 standalone leg) and
  `HUNTER_ZODIAC_MULTI_FEATURES_MATRIX` (multiclass Ranger leg).

**Previously "intentionally LOW" — CORRECTED.**
`tgtt-time-domain-cleric.spec.ts` used to audit at 24% with the note
"every probe in this matrix is gated on CS-BUG-015 … leave LOW until
CS-BUG-015 is resolved." That guidance outlived its premise:
CS-BUG-015 is **Closed as Stale** (see its entry below), so the spec
was carrying two `skipReason: "CS-BUG-015"` rows and ~8 prose gap
comments deferring to a bug that no longer existed.

Re-measured the product directly rather than trusting the spec (the
spec is the artefact under suspicion, so it cannot be its own oracle).
Every frozen claim was false: Channel Divinity **does** surface as a
pool (1 / 2 / 3 at L2 / L6 / L18), and `getFeatureCalculations()`
exposes `hasChronologicalInterference`, `chronologicalInterferenceUses`
(= proficiency bonus), `hasRightOnTime`, `rightOnTimeBonus`,
`hasTemporalManipulation`, `temporalManipulationDc`,
`hasEyesOfFuturePast`, `eyesOfFuturePastUses` (= `max(1, wisMod)`),
`hasPotentSpellcasting`, `potentSpellcastingBonus`,
`potentSpellcastingClass` and `hasTemporalMastery`. Spec rewritten
against those; matrix green L1→20. Coverage 24% → 61%.

Two authoring rules came out of it, both preset-safety issues:

- `PRESET_FULL_TIME_CLERIC` sets no `abilityPriority`, so this build's
  **Wisdom is 10** and every Wis-derived value is 0 or its floor. Assert
  such values with `featureCalculationDerivedFrom` /
  `featureUsesEqualAbilityMod`, which pin the RELATIONSHIP. A literal
  would be asserting the preset, not the product.
- The two remaining bare-row clusters (domain-spell tiers, Divine
  Intervention) are genuine gaps, not deferred ones, and are now
  documented as such per-row.

---

## Open

### CS-BUG-178 — E2E Primal Champion checks expect the obsolete unqualified source label — OPEN

**Status**: Open harness issue; explicitly deferred during Round 69 publication.
This is not evidence that Primal Champion's ability increase is incorrect.

**Affected tests**: `tgtt-chained-fury-barbarian-minotaur.spec.ts`, both
`MEGA L1->20 with milestone asserts` and `MEGA Features matrix L1->20`.
The L20 STR/CON `getAbilityBonusBreakdown().contributions` checks expect the
serialized label `Primal Champion`, but the real contribution is
`Primal Champion [XPHB]`, with amount 4, requested amount 4 and maximum 25.
The hardcoded label assertion predates source-qualified disclosures.

**Reproduction**:

```bash
RUN_MEGA=1 PW_PORT=<fresh-port> npx playwright test \
  test/e2e/specs/tgtt-chained-fury-barbarian-minotaur.spec.ts \
  -g MEGA --workers=2 --retries=0 --reporter=list
```

Both cases failed on integrated `0c2e784c6` and exact pre-fix base `8f9f2717d`,
with the same L20 STR/CON values and label mismatch. No assertion was relaxed,
source provenance removed, or check skipped. A future harness repair should
retain the amount/mechanical checks and reflect the canonical source label.

---

### CS-BUG-179 — Gambler E2E navigation is intercepted by an open native score-details popup — OPEN

**Status**: Open harness/interaction blocker; explicitly deferred during
Round 69 publication. The underlying popup lifecycle is not fixed or fully
attributed here.

**Affected tests**: `tgtt-gambler-rogue-clairnian.spec.ts`, both MEGA and
features-matrix cases, at the L17 Master of Fortune `gamblerProbe`.
`CharacterSheetPage.switchToTab()` cannot click the Spells tab because the
native `popover="auto"` Strength score-details region intercepts pointer events.
Its existing transient-*modal* dismissal does not clear this popup in the
observed flow. This is not an observed wrong Master of Fortune resource value.

**Reproduction**:

```bash
RUN_MEGA=1 PW_PORT=<fresh-port> npx playwright test \
  test/e2e/specs/tgtt-gambler-rogue-clairnian.spec.ts \
  -g MEGA --workers=2 --retries=0 --reporter=list
```

Both cases failed on integrated `0c2e784c6` and exact pre-fix base `8f9f2717d`,
with the same L17 assertion and intercepted native popup. UUIDs, timings and
stack roots differ; this is matching causal reach, not byte-identical logs.
The later checks behind the blocked navigation are not certified. No forced
click, hidden popup injection, new skip or weakened assertion was used to
convert the failure into a pass.

---

### CS-BUG-106 — Otherworldly Wings renders with no toggle, so its fly speed can never be turned on

**Status**: Open (not fixed here — found during the CS-BUG-016 sweep).

**Note on the id**: filed as CS-BUG-104 and renumbered to 106 on merge. The
reserved block 103–107 was handed to this session, but 103 and 104 had already
been claimed on `character-sheet-wip` by two other sessions (the Features-tab
"Use" bug and the `Blessed Strikes` materialisation bug). Numbers are allocated
out-of-band, so a reservation is a claim, not a lock — check
`grep -oE '^#+ CS-BUG-[0-9]+' docs/charactersheet/known-bugs.md` against the
**merged** base before writing an id into a spec.

**Surfaced by**: `test/e2e/specs/tgtt-hexblade-divine-soul-tortle.spec.ts`,
matrix row `{level: 16, name: /otherworldly wings/i, kind: "toggle"}`, which
failed with `feature has no toggle button (expected toggleable)`. The row had
**never executed before** — the spec aborted at its L2 checkpoint on an
unrelated stale claim, so this is a first-ever run, not a regression.

**Evidence**: the feature is present and correct in the export —

```
{"name":"Otherworldly Wings","className":"Sorcerer","subclassName":"Divine Soul",
 "source":"XGE","level":14,
 "entries":["Starting at 14th level, you can use a bonus action to manifest a pair
   of spectral wings from your back. While the wings are present, you have a
   flying speed of 30 feet. The wings last until you're incapacitated, you die,
   or you dismiss them as a bonus action.", …]}
```

A bonus-action, dismissible, fly-speed-granting feature is textbook
activatable, and the codebase already models exactly this shape as a curated
active state elsewhere. Re-derive the current set of fly-speed emitters before
relying on any count:

```
git grep -n 'target: "speed:' -- js/charactersheet/   # discard the speed:walk hits
```

Otherworldly Wings is simply absent from that set, so nothing gives it an
activation surface and the 30 ft fly speed is unreachable in play.

**Fix**: add a curated active state for Otherworldly Wings emitting
`{type: "bonus", target: "speed:fly", value: 30}`, matching the existing
fly-speed states. Then flip the spec row back from `kind: "passive"` to
`kind: "toggle"`.

---

### CS-BUG-105 — Class-level always-prepared spells never reach a character built in the wizard

**Status**: Fixed. The fully merged class catalog is now registered during
initial data loading, before Builder can mutate state.

**Note on the id**: filed as CS-BUG-103 and renumbered to 105 on merge — 103
was already claimed on `character-sheet-wip`. See the note under CS-BUG-106.

**Symptom**: A character created through the builder wizard never receives
the always-prepared spells declared on the base CLASS object's
`additionalSpells`. Measured on the E2E export artifacts:

| Class | Declared grant | Present after wizard build? |
|---|---|---|
| Cleric (TGTT) | `prepared {"1": ["thaumaturgy\|xphb", "ceremony\|xphb"]}` | **No** — absent at L1, L3 and L5 |
| Paladin (TGTT) | `prepared {"2": ["divine smite\|xphb"], "5": ["find steed\|xphb"]}` | **No** — absent at L3 |
| Ranger (TGTT) | `prepared {"1": ["hunter's mark\|xphb"]}` | **No** (the E2E green was the preset's `signatureSpells` picking it by hand) |

Subclass grants are unaffected — the Oath of Bastion paladin does receive
Shield of Faith / Sanctuary — which is what makes the gap easy to miss.

**Root cause**: `populateClassSpells()` is catalog-gated and no-ops until
`setClassCatalog()` has run. There is exactly one call site:

```
$ git grep -n 'setClassCatalog' -- js/
js/charactersheet/charactersheet-state.js:14648:  (doc comment)
js/charactersheet/charactersheet-state.js:14767:  (doc comment)
js/charactersheet/charactersheet-state.js:26718:  (doc comment)
js/charactersheet/charactersheet-state.js:37054:  (doc comment)
js/charactersheet/charactersheet-state.js:37058:  setClassCatalog (classes) {
js/charactersheet/charactersheet.js:17405:    this._state.setClassCatalog(this._classes || []);
```

…and that line lives in `_reconcileClassFeatures()`, whose only callers are
load-shaped:

```
$ git grep -n '_reconcileClassFeatures' -- js/
js/charactersheet/charactersheet.js:1525:   _pLoadCharacter        (load from storage)
js/charactersheet/charactersheet.js:1846:   _onDuplicateCharacter
js/charactersheet/charactersheet.js:1869:   addCharacter           (only caller: charactersheet-export.js:259, import)
js/charactersheet/charactersheet.js:2797:   _onImportCharacter
js/charactersheet/charactersheet.js:17387:  _reconcileClassFeatures ()
```

The builder-wizard finish path is not among them, so a freshly built
character has no class catalog. Level-up does re-run
`applyClassFeatureEffects()` (`charactersheet-levelup.js:5205`), but
`populateClassSpells()` inside it early-returns on the missing catalog —
so the grant never lands at any level either.

**Why the existing tests are green**: the state-level mechanism is
correct and well covered by
`test/jest/charactersheet/CharacterSheetClassAlwaysPreparedSpells.test.js`,
which calls `setClassCatalog()` itself. Verified independently with a
throwaway Jest probe: with the catalog set, Divine Smite lands at Paladin 3
and is correctly absent at Paladin 1. This is a *correct calculation that
nothing invokes* — the tests assert the mechanism, not the wiring.

**Player impact**: every freshly built TGTT Cleric silently lacks Ceremony
and Thaumaturgy; every TGTT Paladin lacks Divine Smite and Find Steed;
every TGTT Ranger lacks Hunter's Mark. Saving and reloading the character
repairs it (the load path sets the catalog and the reconcile is
idempotent), which makes the bug look intermittent.

**Fix**: `_pLoadData()` registers `this._classes` on
`CharacterSheetState` immediately after brew merge and `_copy` resolution.
Builder and later progression passes therefore share the same full class
catalog as load/import reconciliation. The existing reconcile call remains
idempotent and continues to repair older saves.

**Regression coverage**:
- `CharacterSheetClassAlwaysPreparedSpells.test.js` loads the real
  `Artificer|EFA` class data and proves `mending|xphb` is one class-owned
  cantrip, is absent from ordinary/innate storage, disappears on exact source
  loss, and cannot appear when catalog registration is removed.
- The same suite pins catalog registration before Builder state mutation.
- `tgtt-bastion-paladin-bugbear.spec.ts` again requires Divine Smite from the
  base-class grant with no skip.
- The EFA base matrix requires Mending and the resulting L10/L14 total cantrip
  counts through a real Builder-to-level-20 browser build.

---

### CS-BUG-002 — Subclass features not granted on level-up (TGTT 2024-style subclasses)

**Status**: Fixed (Wave 3)
**Surfaced by**:
- `tgtt-bladesinger-wizard-tabaxi.spec.ts` (L3, L5, L7, MEGA — fails with `expected toggle matching /bladesong/i`)
- `tgtt-chronurgy-wizard-nyuidj.spec.ts` (L7, MEGA L1→20 — `probeToggleDelta: no feature matches /chronal|convergent|temporal|momentary/i`; activatable feature list shows zero subclass features)
- `tgtt-hexblade-divine-soul-tortle.spec.ts` multiclass MEGA — at L2 (Warlock 2) the feature list lacks any Hexblade entry (no Hex Warrior, no Hexblade's Curse); only base Warlock 2024 features (Pact Magic, Magical Cunning, Eldritch Invocations) are present.
- `tgtt-heroic-soul-sorcerer-half-ogre.spec.ts` (L3 export — `features` array has no subclass entries; Heroic Spells / Over Soul / Legendary Weapon never reach the sheet).
- `tgtt-the-horror-warlock-theocracian.spec.ts` (L3 — Expanded Spell List / Devastating Strike both missing).

**Root cause**: `_applyLevelUp` (`charactersheet-levelup.js:3811`) and the
parallel batch path in `_applyQuickBuild`
(`charactersheet-quickbuild.js:4074`) only call
`getLevelFeatures(classData, newLevel, selectedSubclass, …)` for the
CURRENT level when a subclass is first picked. That returns subclass
features declared at `feature.level === newLevel`. But many 2024-style
subclasses — including all TGTT Sorcerer/Warlock subclasses, plus
first-party Bladesinger/Chronurgy in their TGTT-shaped payload —
declare features at levels BELOW the subclass-gain level (TGTT classes
grant the subclass at L3, but Heroic Soul / Fiendish Bloodline / The
Horror all declare L1 subclass features). The earlier per-level apply
runs saw `subclass: null` so the iterator in `getLevelFeatures` had
nothing to walk; those features were lost forever.

**Fix**:
- `charactersheet-levelup.js:3811-3837` and
  `charactersheet-quickbuild.js:4072-4093`: when a subclass is first
  selected, additionally loop `getLevelFeatures(...)` for every level
  `1..(newLevel - 1)`, filter for `isSubclassFeature`, and append the
  catch-up subclass features into the apply set. `selectedSubclass` is
  only truthy on the level where the subclass is first picked, so the
  loop can't create duplicates on subsequent level-ups.

**Regression coverage**:
`test/jest/charactersheet/CharacterSheetClassUtilsFeatureBuild.test.js`
adds a `getLevelFeatures` test that confirms subclass features
declared at L1 are reachable when queried with `level=1` + the
subclass payload, and that querying at the gain level (L3) without an
inherent L3 subclass feature returns no L1 features — proving the
backfill loop is the right place for the fix.

**Severity**: High — was preventing every defining feature of
several signature TGTT subclasses from ever reaching the sheet.

---

### CS-BUG-003 — Arcane Archer: level-up wizard unfinishable when all Combat Methods already known

**Status**: Fixed (2026-05-07)
**Surfaced by**: `test/e2e/specs/tgtt-arcane-archer-fighter-hochling.spec.ts`
(L3, L5, MEGA — all failed; wizard never closed)

**Root cause** (two coupled bugs):
1. **Builder L1 combat-method tagging** — `_applySelectedOptionalFeatures`
   in `charactersheet-builder.js` was passing `optionalFeatureTypes:
   opt.featureType` for combat-method picks. Raw `combatMethod` data
   entries (in `homebrew/TravelersGuidetoThelemar.json`) have
   `tradition`/`degree` fields but NO `featureType` field, so picks
   were stored with `optionalFeatureTypes: undefined`. This broke
   `getOptionalFeatureGains` at L2: it could not match the L1 picks
   against the progression's `CTM:*` types, so it returned the FULL
   progression total (4) instead of the new picks (1) → autofill
   selected 4 methods at L2 → entire 1st-degree pool exhausted by L3.
2. **Level-up render container reuse** — `_renderMethodsForLevelUp`
   in `charactersheet-levelup.js` did `container.innerHTML = ""` at
   the start, but `_renderCombatMethodsLevelUp`'s "has traditions"
   branch passed the SHARED outer container. So when CTM was the
   second gain rendered (e.g. after Battle Tactics at L3 with
   subclass), the CTM render wiped the BT section that had just
   been appended, leaving the wizard with an unsatisfiable BT
   picker count of 0/2.

**Fixes**:
- `charactersheet-builder.js` L1728+: Derive `optionalFeatureTypes`
  from `featureKey.split("_")` when `opt.featureType` is missing or
  not an array. Mirrors the level-up fallback at
  `charactersheet-levelup.js:3757`.
- `charactersheet-levelup.js` L2710+: Wrap the CTM rendering in a
  dedicated sub-container (`charsheet__levelup-methods-container`)
  appended to the outer container, so the inner `innerHTML = ""`
  no longer wipes sibling gain sections.

**Regression coverage**: `tgtt-arcane-archer-fighter-hochling.spec.ts`
L3/L5/L7/MEGA all re-enabled and passing.

**Severity**: High — completely blocked levelling up an Arcane Archer
Hochling once defaults are exhausted.

---

### CS-BUG-004 — RESOLVED INTO CS-BUG-002

The Chronurgy regex mismatch was actually the same root cause as
CS-BUG-002 (subclass features never appear on the Features tab).
Folded into that entry; this slot intentionally left blank so
issue numbers stay stable.

---

## Resolved

### CS-BUG-211 — Respec rejected a standard Thelemar language and lacked the species casting choice — FIXED

The saved Aarakocra (MPMM) Bard repair had more than a cantrip to resolve.
The wizard driver had skipped the weighted ability picks and chosen Old
Common, which is not standard. Even with explicit choices, Respec rejected
Lexalian and Builder offered no ability for Wind Caller. `e853199b6` uses
the Sheet's standard group for species choices and records the casting
ability separately from ability score increases. `respec-workspace.spec.ts`
keeps the original species and background, verifies Wisdom on Gust of Wind
and checks the exact level owners after repairing the cantrip and reloading.

### CS-BUG-210 — Undo Apply looked available after HP changed — FIXED

Apply a Respec, change current HP and return to the editor. The transaction
already refused the stale Undo, but the button and explanation lagged until
the player clicked it. `c97a26665` refreshes the toolbar on HP display updates
and tab entry without replacing a draft. Covered by `respec-workspace.spec.ts`
and `CharacterSheetRespecPartialRepair.test.js`, including a valid Undo.

### CS-BUG-209 — Respec could show another character's choices or replace an in-progress edit — FIXED

An equipment or HP refresh could replace a detached draft before its first
asynchronous edit finished. Switching characters with a staged edit instead
left the old controls visible under the new name. Refresh now preserves
pending edits, hides another character's decisions and asks before discarding
them. Returning to a stale draft allows review but not Apply. Covered by
`CharacterSheetRespecEngine.test.js` and `mobile-sheet-controls.spec.ts`.

### CS-BUG-208 — Tapping Cancel could stage a Respec edit on a phone — FIXED

In More → Respec → Edit Starting Ability Scores, tapping Cancel could
activate Stage Starting Scores instead. The touch ripple set `overflow:
hidden`, letting the stacked button shrink between touchstart and click.
`overflow: clip` keeps the ripple contained without changing the button's
minimum height. `mobile-sheet-controls.spec.ts` checks that Cancel leaves
no staged changes and reopening shows the original score.

### CS-BUG-207 — Advancing could switch an earned Dispel Magic printing — FIXED

Level Up could reconcile a saved subclass against a new list and replace
its old grant, while resumed Quick Build could award the obsolete future
reference. The Sheet now distinguishes first unlock by class level and
exact subclass owner from ordinary replay. Old grants, including legacy
rows, remain untouched. Abjurer's Spell Breaker prose no longer creates
a second, level-1 PHB spell alongside its structured grant.
`CharacterSheetTgttDispelMagic.test.js` covers
both paths, independent spells, removal, Respec and reload.

### CS-BUG-206 — Three Thelemar lists requested a nonexistent spell source — FIXED

Oath of Inquisition 9, Clockwork Sorcery 5 and Abjurer 10 requested
`dispel magic|tgtt`. The released catalog returned PHB first, or XPHB
when reversed. The three structured grants now specify XPHB. A new award
requires that printing; the general spell resolver is unchanged.

### CS-BUG-205 — A maximized weapon hit left Destructive Wrath armed in the save — FIXED

Arm Destructive Wrath, then roll a plain 2d8 lightning attack. The result
showed 16 and State spent a use, but the resource rows and saved character
still showed the old balance and the save retained the armed effect. Weapon
damage had relied on unrelated ammunition or item writes. A paid hit now
refreshes the resource controls and saves the debit and cleared intent
together. If persistence fails, retry the save, not the attack.
Regression: `CharacterSheetResourceSynchronization.test.js`. Fix: `323d15904`.

### CS-BUG-204 — A namesake could take the Cleric's Channel Divinity cost — FIXED

Place an independent long-rest pool named Channel Divinity before the
class pool. The first match inherited the class cap and recovery rule,
and Destructive Wrath spent that row instead. Scaling, availability and
payment now use the class feature's unique mirror. A pending use cannot
move to a replacement pool or grant; ambiguous old links cannot authorize
a debit. `CharacterSheetResourceSynchronization.test.js` covers both
editions, mixed damage, depletion, reload and recovery. Fix: `323d15904`.

### CS-BUG-203 — Gilded Transference had no reaction uses — FIXED

On a TGTT-AR Circle of the Gilded Druid, the Ar5 feature arrived at level 3
but its spell trigger and minimum of one use looked like a free spell cast.
The Sheet now recognizes an explicit ability-based reaction limit before
checking for free casts, without overriding named shared costs. With Wisdom
16, spending one of three uses leaves two through reload and a short rest;
a long rest restores three. `CharacterSheetFeatureUseLimits.test.js` also
covers a missing legacy counter, a shared cost and a real free cast. This
does not select a gem or change Wild Shape costs. Fix: `b38bc119e`.

### CS-BUG-202 — Blighted Shape did not grant Intimidation — FIXED

The level-3 TGTT-2014 Druid received the Tal'Dorei feature but the ability
label before the skill name prevented the fixed proficiency from applying.
The subclass parser now recognizes the unconditional grant. With Charisma
18, Intimidation changes from +4 to +6. Existing expertise, conditional
text, rebuild, removal and reload are covered by
`CharacterSheetSubclassFeatureProficiencies.test.js`. Fix: `b38bc119e`.

### CS-BUG-201 — Quick Build combined Draconic editions on a saved Sorcerer — FIXED

Continue a level-3 TGTT Draconic Sorcerer to 18 in Quick Build. The saved
subclass had spell grants but no feature list, so the old lookup collected
every Draconic printing, including duplicate Affinity and Wings and an extra
Dragon Companion use. Quick Build now uses the same source-qualified
subclass lookup as reload. It follows TGTT's explicit XPHB features at
6 and 14 and PHB Draconic Presence at 18, matching ordinary Level Up.
`CharacterSheetLoaderCopyResolution.test.js` also removes the TGTT entry
to check that another printing cannot supply the missing progression.
No book edits or automatic removal of previously stored grants. Fix: `58f026670`.

### CS-BUG-200 — An old confirmation could break another character's Ioun bond — FIXED

If the character changed while **End Ioun bond?** was open, confirming could
break a bond on a different save with the same item ID. The confirmation now
checks the original character, load generation and inventory row before
committing. `CharacterSheetIounBondUi.test.js` covers changing characters,
declining, confirming and ordinary attunement. Fix: `c20172cdd`.

### CS-BUG-199 — Invisible could be missing from Conditions after Apply to Self — FIXED

The Overview spell row showed **Grants: Invisible**, but the condition chip
was missing until a full render, or stayed after concentration ended.
Apply to Self and ending concentration now refresh Overview and Combat
conditions directly. `lore-conditions-ui.spec.ts` checks the visible source
and attack advantage through the actual controls.

### CS-BUG-198 — Ending one grant erased an independent condition — FIXED

Ending Greater Invisibility removed manual Invisible and its attack advantage.
The first of two expiring toggles could do the same to the second. Combat's
End button also removed an earlier +2 AC bonus instead of the selected spell;
it now ends the selected custom effect by its instance ID. Spells and
toggles share a single condition row by exact identity and release only
their own grants. Removing the chip explicitly breaks those links. Expiry
visits a snapshot so removing a condition cannot skip the next effect's timer.
`CharacterSheetSpellEffects`, `CharacterSheetConditions`, `CharacterSheetActiveStateTeardown`,
`CharacterSheetCompanionActor`, `CharacterSheetResourceSynchronization` and
`CharacterSheetConcentrationConsumers` cover
rest, reload, immunity, separate casters, lingering recasts and HP-only Undo.

### CS-BUG-197 — The last suppressed item lost its restore button — FIXED

When the Cloak of Displacement was the only combat effect, taking damage
removed its bonus and the empty-state message replaced its controls.
Combat now checks whether anything rendered before collapsing the panel.
`CharacterSheetItemRecoveryFlight.test.js` covers suppression, restoring
displacement and the genuinely empty panel after unequipping the cloak.

### CS-BUG-196 — A delayed concentration decision could end a replacement cast — FIXED

Closing during animation returned before the failed roll took effect. The
late callback could then break a new character's spell or a recast with the
same ID. A late Strain choice could charge new powers. Separately, the last
round of a Lingering Spell could clear concentration on a fresh cast by name.
The Sheet now commits ordinary failures at roll time, guards decisions by
load and exact entries, and lets the old effect expire independently.
`CharacterSheetConcentrationConsumers.test.js` covers the delayed controls,
Combat quick save, simultaneous powers and one-round expiry.

### CS-BUG-195 — A pending damage prompt could repeat a hit or absorb a later edit into Undo — FIXED

Two submissions of 7 damage could take 40 HP to 26 instead of 33. Closing
Advanced could apply a hit, and closing a later check could replace HP Undo
with a snapshot of intervening edits. A full refresh could clear a pending
attack; Combat's Bloodied badge and AC after dropping to zero could stay
stale. The Sheet now consumes the amount once, records Undo at the hit,
refreshes affected views, and resolves material backlash as a distinct hit.
`CharacterSheetDamageIntake.test.js`
and `spell-materials-and-shield.spec.ts` cover mitigations, interventions,
paid spell outcomes, a namesake, independent saved rows, refused writes,
Retry save and reload.

### CS-BUG-194 — Apply to Self could revive an ended spell and leave Overview AC stale — FIXED

A paid Shield of Faith left Overview at 12 instead of 14 after Apply, or at
14 instead of 12 after End. A late Apply could recreate the effect after
concentration ended, even after the same spell was cast again. The button now
checks the actual committed concentration entry. Both actions update the
calculated displays and use guarded persistence rather than reporting success
after a refused write. `CharacterSheetResourceSynchronization.test.js` covers
payment, cancellation, replacement, actor changes and failed saves.
`spell-materials-and-shield.spec.ts` checks visible AC and canonical saves
before and after both reloads.

### CS-BUG-193 — Effect sizes granted extra uses and an unrelated rest restored Eternal Hero — FIXED

The Gnoll mark could go from one expenditure at level 4 to **2/3** at level 5.
Sacred Protection counted damage, Prestissimo counted targets, and Eternal
Hero recovered on the rest used for an unrelated transfer. Official grants
also counted targets or duration; preparation and infusion text created
spendable pools. Source-qualified limits now apply at acquisition, load and
recalculation. Only linked counters supply evidence of expenditure.
`CharacterSheetFeatureUseLimits.test.js` exercises the grants, refusal, rests
and Undo; `CharacterSheetQuickBuildSafety.test.js` checks Review and both
advancement writers through saved reload.

The bundled screen used individual class features, subclass features,
optional features and named species/subrace traits. Of 29 TGTT entries
mentioning both proficiency bonus and short/long rest, four miscounted
uses (Sacred Protection, Aerial Surveyor, Unstable Poison, Thrill of the
Hunt). Ten described genuine proficiency-based counts, four already had
single-use limits, and eleven were passive, wrapper or separately managed
rules. TGTT-IllR added Combat Methods and Suggestive Words. Checking ability
modifiers separately exposed Prestissimo, Eternal Bastion and Eternal Hero.
This is a targeted screen, not a count of every feature in all books.

### CS-BUG-188 — Legacy Skill Expert had no editable level owner — FIXED

Older saves can record a feat pick where today's class offers ASI or feat.
Respec now checks the unique acquisition, both skill transitions and the
original feat-ID claims before linking that feat to the rebuilt decision in
the draft. Earlier class skills count for the initial Expertise options.
`CharacterSheetRespecLevelFeatSkills.test.js` covers the edit, preservation of
the underlying proficiency, reload, Undo and conflicting evidence.

### CS-BUG-187 — Single-use species traits scaled with proficiency — FIXED

Leveling a character with older Healing Hands uses could save 2/1. Celestial
Revelation could also grow to 3/3 at level 5. Both traits now use the
one-per-long-rest rule at acquisition, load and recalculation. The linked
pool follows the feature without refreshing a spent use. See
`CharacterSheetHealingHands.test.js`.

### CS-BUG-186 — Quick Build lost the level that granted a subclass — FIXED

On `5e0b63338`, take the same XPHB Fighter from 1 to 3 with Champion and average
HP, either one level at a time or in Quick Build. Both granted the same features,
but after reload only the ordinary route had a resolved
`fighter|xphb:cl3:subclass:subclass:slot0`. Rebuilding the wizard removed the
completed picker, and the history writer mistook that for no acquisition.
`d8cf05458` separates earning a subclass from needing to pick it. See
`CharacterSheetQuickBuildSafety.test.js` and `respec-workspace.spec.ts`; the
Respec fixture now checks the actual level-3 choice instead of writing one.

### CS-BUG-185 — Temporary spawns persisted a character and recovery copy — FIXED

On `5e0b63338`, `charSheet.spawn("fighter/champion/5", {save: false})` could
write once from Builder and again from Quick Build. Leaving the sheet also
mirrored the supposedly temporary actor. `d8cf05458` keeps the actor temporary
through both wizards and commits only a requested saved build, with its
metadata. `spawn.spec.ts` keeps a saved sibling and checks both the roster
and the temporary actor's recovery key after navigation.

### CS-BUG-184 — Quick Actions obscured at 200% text in phone WebKit — FIXED

**Reproduction on `c7f7136ee`**: At 390×844, night, the saved Ranger's
Quick Actions button occupied y=676–724. At 100% the strip started at
y=739. At 200% it started at y=646; both the center hit test and an
ordinary tap hit Favored Foe instead. This was not a dice failure.

**Fix**: Measure both bottom bars including safe-area padding and anchor
them and Quick Actions to the visual viewport. A wider Chromium layout
viewport can otherwise put the whole stack off-screen. `player-d20.spec.ts`
checks the real targets at both sizes, taps initiative at 390×844 and death
save at 320×640, then opens the AC breakdown from the strip. Both WebKit
and Chromium phone emulation passed without forced taps.

### CS-BUG-183 — Player checks, saves and attacks bypassed exhaustion tiers — FIXED

On `65439acf9`, a 2014 level-3 Wisdom save at +2 used 12 for 14 instead of
keeping 2 for 4. Several direct rolls also missed flat penalties. Separate
fixes through `e98c3c394` cover the actual player callers. See the
[roll audit](player-d20-audit.md) for controls, remaining exceptions and the
numeric conditional follow-up in `85a231831`. `player-d20.spec.ts` checks the rendered
save and persisted death failure.

### CS-BUG-181 — Player skill checks ignored 2014 exhaustion — FIXED

**Reproduction on `9f180a230`**: With 2014 exhaustion 2, Survival +5 and
dice 12 and 2, a normal click after reload showed 17 instead of 7. Command-click
worked because it explicitly supplied disadvantage.

**Fix**: `_rollSkillCheck` now includes the existing check tier alongside
other dice sources. It retains both sides of a cancellation and respects
the chosen ability, opted-in effects and removals. The flat penalty remains
zero under 2014 rules. `CharacterSheetExhaustionSkills.test.js` checks the
actual DC outcome; `skill-exhaustion.spec.ts` checks the rendered rolls.

### CS-BUG-180 — Simulacrum cards, capped laboratory submission, and terminal visibility — FIXED

**Status**: Fixed during Simulacrum integration on top of `e0834d4e0`.
**Reproduction**: Cast Simulacrum from a real saved Wizard, open Companions,
damage the copy by 3 HP, request a laboratory repair of 20 HP, then recast or
deal lethal damage.
**Root causes**: The card supplied multiple root elements to `e_({outer})`,
which rejects fragments; a native number-input maximum blocked submission even
though the authoritative quote correctly capped restoration/cost; the shared
lifecycle surface filtered terminal Simulacrums as inactive ordinary companions.
**Fix**: Render the card fragment inside one explicit element, let the live
State quote cap the request, and retain actor-backed records for inspection
and dismissal. Native statblock disclosure also omits `open` for living copies
instead of emitting the truthy HTML attribute `open="false"`.
**Regression coverage**: `CharacterSheetSimulacrumUi.test.js`,
`CharacterSheetSimulacrumCreation.test.js`, and both actual-browser PHB/XPHB
workflows in `test/e2e/specs/simulacrum.spec.ts`; no expected-failure/skip.

### CS-BUG-177 — Builder Bard starting spells lost their level-1 ownership — FIXED

**Status**: Fixed in `78373c276`.
**Symptom**: A TGTT or XPHB Bard built with legal starting spells had live
spells but no matching level-1 known-spell history. Respec could reconstruct
the wrong acquisition, flag level 1 invalid, and block an unrelated Apply.
**Root cause**: Builder recorded level-1 history at its Class step, before
the Spells step applied the player's picks; it also treated the 2024 Bard's
`preparedSpellsProgression` as daily preparation rather than a fixed known
repertoire.
**Fix and guard**: The Spells step records exact `name|source` level-1
choices with matching Bard-owned live metadata. Deliberately partial or
empty Builder picks carry explicit provenance and remain deferred only when
legal and matched to live ownership. Old partial saves without that evidence
and illegal picks still block. Jest covers the production boundary and
PHB/prepared/spellbook controls; `respec-workspace.spec.ts` covers full,
partial, and empty TGTT/XPHB Builder saves and an unrelated Apply. Its level-10
Magical Secrets Apply/reload/Undo test no longer repairs the starting fixture.
The follow-up regression guards Builder Spells-step reapplication (removing
deselected level-1 picks but keeping later-owned spells), rejects orphaned live
Builder spells as invalid rather than deferred, and makes **Defer** on an
already-deferred partial choice preserve its selections.
Sheet Add Spell now persists independent live-spell provenance after a partial
Builder save, so a later manually added Bard spell does not make that deferred
level-1 choice invalid or block an unrelated Respec Apply. Unmarked orphaned
Builder spells still block.

### CS-BUG-176 — EFA Artificer level-4 ASI was absent — FIXED

**Status**: Fixed in `907ec2ce`.
**Surfaced by**: the Cartographer comprehensive E2E matrix at Artificer level 4.

**Symptom.** The level-up/Quick Build improvement step did not recognize the
EFA Artificer's level-4 Ability Score Improvement. The canonical ASI placeholder
was then filtered from ordinary feature ingestion, so no choice was applied and
no ASI tracking feature appeared on the live sheet.

**Root cause.** `getImprovementOpportunity()` read a packed class-feature UID's
last field as its level. EFA refs include the optional feature-source field
(`Ability Score Improvement|Artificer|EFA|4|EFA`), so the parser read `EFA`
instead of canonical field 3 (`4`) and returned no opportunity.

**Fix and guard.** Improvement detection now reads the canonical class-feature
level field shared by the existing feature resolver. The regression test uses
the authoritative EFA class data, proves the helper surfaces the level-4
opportunity, applies the ASI through Quick Build's real shared apply method,
and asserts both the ability increase and the source-qualified live feature.

### CS-BUG-108 — The level-up "Swap a Known Spell" list was empty for every known caster

**Status**: Fixed.
**Surfaced by**: reading `charactersheet-levelup.js:4218` while checking an
unrelated set-enumeration claim about granted-spell handling.

**Symptom.** Every Bard, Ranger, Sorcerer and Warlock, at every level from 2 to
20, opened the optional "🔄 Swap Spell" accordion and was told **"No swappable
spells known."** The PHB allowance to trade one known spell on level-up was
entirely dead. Nothing errored, nothing was logged, and no test was red — the
feature rendered its own empty-state message and returned.

**Root cause — a comment and its code disagreeing.**

```js
// Get current known spells (level 1+, not feature-granted)
.filter(s => s.level > 0 && !s.alwaysPrepared && !s.sourceFeature);
```

The comment says *not feature-granted*. The code says *has no attribution at
all*. Those are different sets, and the codebase populates the difference: the
Builder, QuickBuild and LevelUp all stamp a **positive** attribution onto every
spell the player picks — `"Spells Known"`, `"Cantrips Known"`, `"Wizard
Spellbook"`, `"Prepared Spells"` — at 15 assignment sites across four modules. So
`!s.sourceFeature` rejected precisely the set the picker exists to offer and
admitted only orphans, which a normally-built character has none of.

Measured at the production call site (`getSpellsKnown()` on a level-4 Sorcerer
holding two spells learned exactly the way LevelUp writes them):

| | result |
|---|---|
| `getSpellsKnown()` | `Magic Missile (sf: "Spells Known")`, `Shield (sf: "Spells Known")` |
| old filter `!s.sourceFeature` | `[]` |
| fixed predicate | `["Magic Missile", "Shield"]` |

**Fix.** The distinction already had a canonical predicate one file away —
`CharacterSheetClassUtils.isPlayerChosenSpell`, whose docstring states exactly
the intended semantics. Rather than inline a second expression of the same rule,
the whole candidate test moved onto a named sibling,
`CharacterSheetClassUtils.isSwappableKnownSpell(spell)`, and the level-up filter
became a single call to it. Orphans stay swappable so pre-attribution saves don't
regress; `alwaysPrepared` and feature attributions stay excluded.

**Not a regression, and not adjacent to the level-up swap by accident.** Divine
Soul's affinity spell has its own dedicated swap on the Spells tab
(`_pSwapDivineSoulAffinity`), restricted to the Cleric list at the grant's level.
The two swap surfaces are deliberately disjoint, and this fix preserves that: a
subclass grant is still withheld from the level-up list.

**Falsification** — four breaks, signature intact each time:

| break | reds | sample |
|---|---|---|
| predicate reverted to `return !spell.sourceFeature` | **7** | `Expected: > 0 / Received: 0` |
| over-corrected to `return true` (admit grants) | **2** | subclass + racial grants leak in |
| `alwaysPrepared` guard removed | **1** | assertion |
| `level > 0` guard removed | **1** | `Expected: false / Received: true` |

The `level > 0` break initially produced **ZERO** reds. The cantrip test drove
`addSpell`, and state routes cantrips to `cantripsKnown` — so `getSpellsKnown()`
never yields one and the guard was unreachable from that test. It was passing on
routing, not on the guard. Rewritten to assert the predicate directly, with the
routing pinned as its own separate test so that if routing ever changes, the
guard is known to be the only thing left holding. Same shape as the zero-red
finding in CS-BUG-092: **a break that yields no reds usually means the tests stop
short of the logic, not that the logic is dead.**

**Pinned by**: `test/jest/charactersheet/CharacterSheetSpellSwapCandidates.test.js`
(19 tests) — the **predicate**; and
`test/jest/charactersheet/CharacterSheetSpellSwapRender.test.js` (3 tests) —
the **call site**.

**Why two pins.** The candidates file re-derives the filter locally
(`spells.filter(s => ClassUtils.isSwappableKnownSpell(s))`) and asserts its
coupling to `_renderSpellSwapSection` only in a comment. Measured: restoring the
original `!s.sourceFeature` **at the call site** — i.e. reintroducing this exact
bug — leaves all **19 green**, because the predicate it tests is still correct.
The render pin drives the production method and reads what it wrote, so the same
break fails **2 of 3** with the user-visible string:

```
Expected substring: not "No swappable spells known."
Received string:        "<p class=\"ve-muted ve-small\">No swappable spells known.</p>"
```

Breaking the predicate instead also reds it (2 of 3), so the two pins overlap on
the helper and only the render pin covers the wiring. Same shape as CS-BUG-102,
where the state API was fixed and the renderer kept its own copy: **a helper
extracted to fix a call-site bug leaves the call site itself unpinned unless
something drives it.**

**Note on E2E**: no Playwright spec exercises the swap accordion — a grep for
`charsheet__levelup-spell-swap` / `charsheet__spell-swap-btn` across
`test/e2e/**` returns nothing. That absence is why a dead core allowance
survived: the feature renders its own empty state, so there is no error, no log
and nothing red. The render pin above is a Jest-level substitute, not a
replacement for a real level-up UI probe.

### CS-BUG-103 — Features-tab "Use" silently burned a limited use for any state-gated feature

**Status**: Fixed.
**Surfaced by**: `tgtt-shadow-sorcery-rhw-sorcerer.spec.ts` L18
`pickActivatable(/umbral form/i)`, which clicked the Features-tab **Use**
button and then found nothing active.

**Measured live** on an exported L20 character, before the fix: clicking
Use on Umbral Form while its prerequisite state (Innate Sorcery) was
*not* running took `uses` from **1 to 0**, left `umbralFormRhw`
**inactive**, and left Sorcery Points **unchanged**. The player paid a
once-per-long-rest budget for nothing, with no message.

**Root cause**: `CharacterSheetFeatures._useFeature()`
(`js/charactersheet/charactersheet-features.js`) first asks
`_getActivatableAbilityForFeature()`. That resolves through
`getActivatableFeatures()`, which *correctly* skips any state whose
`requiresStates` are unmet — so a gated feature is simply absent from
the classified-ability branch and falls through to the bare
"decrement a use" fallback below it.

**Scope (enumerated, not assumed)**: `git grep -n "requiresStates"
js/charactersheet/` returns exactly two state definitions —
`umbralFormRhw` (`["innateSorcery"]`) and `astralBody`
(`["astralArms", "astralVisage"]`) — plus three consumers
(`getActivatableFeatures`, `activateState`, and the `deactivateState`
cascade). `astralBody` has `resourceCost: 0` and no uses budget, so
`umbralFormRhw` is the only feature that could actually lose something
today; the defect and the fix are both generic, and any future gated
state with a uses budget would have hit it.

**Fix**: new `CharacterSheetState#getUnmetStateRequirementsForFeature(feature)`
returns the *display names* of a feature's unmet prerequisite states;
`_useFeature()` consults it before spending anything and toasts
`"<name> requires <prereq> to be active."` instead of decrementing.

**Known scope limit (deliberate)**: `isActivatableAbilityEntry()` returns
false for any `isToggle` state, so the Features-tab Use button still
falls to the bare decrement for *ungated* toggle-with-uses features
(Rage, Bladesong, …). The Overview toggle row is the working surface for
those. Widening that classification was judged out of scope here; the
current contract is pinned by the test *"does NOT block the Features-tab
use once Innate Sorcery is running"*.

**Regression pin**: `CharacterSheetShadowSorceryRhw.test.js`, describe
*"Gated activatable features do not burn a use from the Features tab
(CS-BUG-103)"* — four tests, two of which drive
`features._useFeature(id)` (the reading) rather than the new accessor.
`return [];` as the first statement of
`getUnmetStateRequirementsForFeature` turns **2 of 13,280** red
(assertion failures, no `TypeError`).

---

### CS-BUG-102 — Spells-tab spell save DC ignored every active-state buff

**Status**: Fixed.
**Surfaced by**: `tgtt-shadow-sorcery-rhw-sorcerer.spec.ts` L5 loadout —
`probeToggleDelta(/innate sorcery/i)` reported `changed=false` for a
toggle whose entire mechanical effect is "+1 to your Sorcerer spell save
DC" plus advantage on spell attacks.

**Root cause**: `_buildSpellClassCard()`
(`js/charactersheet/charactersheet-spells.js`) hand-rolled the DC as
`8 + mod + prof` instead of asking the state. The Combat tab reads
`getSpellcastingClassBreakdown()[].saveDc`, which routes through
`getSpellSaveDcForAbility()` and *does* include state bonuses — so the
two tabs showed two different DCs, and the Spells tab, the one a player
actually casts from, showed the lower one.

Scope is wider than Innate Sorcery: any custom ability registering a
`{type: "bonus", target: "spellDc"}` effect (a documented target in the
custom-ability editor) was invisible on the Spells tab.

**Fix**: The card now folds `getBonusFromStates("spellDc")` into
`canonicalDc` and into the Gambler rolled-DC branch's static term.
Deliberately *not* done for the spell attack bonus:
`_rollSpellsTabAttack` already adds `getBonusFromStates("attack:spell")`
on top of the displayed value, so folding it into the display would
double-count it on every roll.

**Regression pin**: `CharacterSheetSpellsTabDc.test.js`, which builds a
real card by calling `_buildSpellClassCard()` and reads back the DC the
card wrote. Neutralizing `stateDcBonus` to `0` turns **2 of 13,280** red
(assertion failures, no `TypeError`).

**A tautological pin was caught and replaced.** The first pin for this
bug lived in `CharacterSheetShadowSorceryRhw.test.js` and recomputed
`8 + mod + prof + getBonusFromStates("spellDc")` by hand, then asserted
the result tracked `getSpellSaveDcForAbility()`. It never touched
`_buildSpellClassCard()`, so with the production fix neutralized the
entire suite stayed **GREEN (435 suites / 13,276 tests)** — the exact
"correct calculation that nothing reads" shape this bug *was*. Driving
the card required a dedicated test file: `charactersheet-spells.js`
captures its DOM helper at module load (`const {e_, ee} = globalThis;`
line 11), so a DOM stub has to be installed before the module is
imported, which per-file module isolation gives for free.

---

### CS-BUG-101 — Re-scaled feature uses did not reach the mirrored resource row

**Status**: Fixed.
**Surfaced by**: a live L20 probe of Shadow Sorcery (RHW) showing
`Power of Shadow 5/5` in the resource tracker while the feature itself
correctly carried 1 use per long rest.

**Root cause**: `_ensureZeroHpInterventionUses()` re-scaled
`feature.uses` when a definition's `usesMax` changed, but the resource
row mirroring that feature was written once at grant time and never
re-synced — so the tracker kept whatever number it was first given.

**Fix**: the helper now also writes `max` / `recharge` / `current` back
to the mirrored resource row, matching the pattern already used by
`_ensureCreationBardUses`.

---

### CS-BUG-100 — `takeDamage()` never applied resistance, immunity or vulnerability

**Status**: Fixed.
**Surfaced by**: a live L20 probe of Shadow Sorcery (RHW) under Umbral
Form — `getResistances()` listed 11 damage types and `takeDamage(20,
{damageType: "fire"})` still removed 20 hit points.

**Root cause**: two separate gaps that hid each other.
`takeDamage()` accepted a `damageType` and used it only to gate zero-HP
interventions; it never applied defenses. And the main sheet's Damage
button (`_onDamage`) never *asked* for a damage type, so the only path
that could have exercised defenses never supplied one. Play Mode had its
own hand-rolled copy of the arithmetic on a different code path
(`setCurrentHp`), which is why the model looked correct in that one
place. This is the "correct calculation that nothing reads" shape: every
resistance the model computed was decorative on the main sheet.

**Enumeration**: `takeDamage` had exactly three callers at the time
(`charactersheet.js` `_onDamage`, and `useDivineAllegiance` /
Infernal Conduit in `charactersheet-state.js`), none passing a
`damageType`, so adding defenses inside it could not double-apply.

**Fix**: extracted `applyDamageDefenses(damage, damageType)` as the
single source of the ×0 / ÷2 / ×2 arithmetic; `takeDamage()` applies it
when a `damageType` is supplied unless `unpreventable` or the new
`skipDefenses` is set; `_onDamage` now prompts for a damage type
whenever the character has any defense; Play Mode routes through the
shared helper instead of its own copy.

**Regression pin**: asserted at the hit points that leave the sheet, not
at `getResistances()`.

---

### CS-BUG-099 — `{type: "bonus", target: "spellDc"}` active-state effect had no consumer

**Status**: Fixed.
**Surfaced by**: implementing XPHB Innate Sorcery, whose whole effect is
"+1 to your Sorcerer spell save DC" and advantage on spell attacks.

**Root cause**: `spellDc` is an advertised effect target in the
custom-ability editor's target list, but no reader existed —
`getSpellSaveDcForAbility()` summed item bonuses, custom modifiers and
the exhaustion penalty and stopped there. `attack:spell` was fully
plumbed (`charactersheet-combat.js`, `charactersheet-spells.js`), which
made the gap easy to miss.

**Fix**: `getSpellSaveDcForAbility()` and both `getSpellSaveDC()`
branches now add `getBonusFromStates("spellDc")`. See also CS-BUG-102,
which was the same value failing to reach the Spells tab's own card.

---

### CS-BUG-098 — Sense grants were darkvision-only

**Status**: Fixed.
**Surfaced by**: Shadow Sorcery (RHW) Eyes of the Dark, which grants
120 ft darkvision **and** 10 ft blindsight.

**Root cause**: the feature-calculation → `getSenses()` bridge read
`calculations.darkvision` / `calculations.darkvisionSource` and nothing
else, so a `calculations.blindsight` (or tremorsense/truesight) grant
was computed and silently dropped.

**Enumeration**: at the time of the fix there were **zero** existing
assignments to `calculations.blindsight`, `.tremorsense` or
`.truesight` anywhere in `js/`, so generalising the block is inert for
every pre-existing build. Re-derive before relying on that:
`git grep -nE 'calculations\.(blindsight|tremorsense|truesight)\s*=' -- js/`

**Fix**: replaced the darkvision-only block with a loop over
`["darkvision", "blindsight", "tremorsense", "truesight"]`, keeping the
existing once-per-source guard.

---

### CS-BUG-097 — XPHB/TGTT Barbarian Rage pool becomes unlimited at level 20

**Status**: Fixed.
**Surfaced by**: `tgtt-chained-fury-barbarian-minotaur.spec.ts` after
retiring its CS-BUG-018 resource skips. The L20 matrix read a Rage
maximum of `999` instead of the TGTT table's exact `6`.

**Root cause**: `CharacterSheetClassUtils.updateClassResources()` used
one PHB progression array for every Barbarian source. Its L20 value was
the PHB unlimited-use sentinel (`999`), even though XPHB and TGTT remain
capped at six uses.

**Fix**: Added a source-aware `getRageUsesMaxForClass()` single source
of truth and routed both feature calculations and the level-up resource
writer through it. PHB keeps the unlimited sentinel; XPHB/TGTT remain
at six. A parameterized Jest regression covers all three sources.

---

### CS-BUG-005 — `getFeatChoices` Temporal Dead Zone at L19 (Epic Boon)

**Status**: Fixed by hoisting `getFeatChoices` to a function declaration.
**Surfaced by**: All MEGA L1→20 specs hit this at L19 of any
XPHB/TGTT class (Epic Boon level). Wizard never opens, throws
`ReferenceError: Cannot access 'getFeatChoices' before initialization`,
falls back to a 0%-complete shell that can't be finished.

**Root cause**: `_renderAsiSelection` in
`js/charactersheet/charactersheet-levelup.js` rendered the Epic Boon
list (~L1717) and called `getFeatChoices(boon)` (~L1733), but
`getFeatChoices` was declared as `const` at L1792 — same function
scope, but later in source order, so the call hit the TDZ.

**Fix**: Converted `const getFeatChoices = (feat) => {...}` to
`function getFeatChoices (feat) {...}` so the declaration is
hoisted to the top of `_renderAsiSelection`. No behavioural change
(the helper does not use `this`).

---

### CS-BUG-001 — `setScholarExpertise` orphan `_saveState` call

**Status**: Fixed in commit `2de132f`.
**Was**: `CharacterSheetState.setScholarExpertise()` called
`this._saveState()` — a method that doesn't exist anywhere in the
codebase. The `TypeError` was swallowed by the level-up async chain,
leaving the wizard hanging with no user-visible feedback.
**Fix**: Removed the orphan call; matches the pattern of all other
setters in the file (mutate `_data` only).

---

### CS-BUG-006 — Multiclass entry leaves modal overlay intercepting wizard clicks

**Status**: Open. Discovered via the Hexblade 2 / Divine Soul 18 Tortle
multiclass MEGA E2E test. Also re-surfaces in
`divine-soul-affinity.spec.ts > should collect and persist Divine
Soul affinity during Level Up` — after the affinity modal closes,
its backdrop intercepts clicks on the L2 Sorcerer level-up HP
accordion, same DOM signature (`.ve-ui-modal__overlay intercepts
pointer events`). Repro: build a character at L2, multiclass
into a second class via the `➕ Multiclass` flow, then trigger Level Up
on the new class. The Level Up wizard renders, but a leftover
`.ve-ui-modal__overlay` from the multiclass-entry modal stays in the
DOM and intercepts pointer events on the HP accordion (and other
inputs), so the user cannot interact with the wizard. After ~1000+
retries Playwright surfaces "element intercepts pointer events".

**Hypothesis**: `_pShowMulticlassChoicesModal` resolves and removes its
inner modal panel but leaves the backdrop attached, OR a follow-up
prompt (Divine Soul affinity? Sorcerer L1 spell picker?) opens a second
overlay that's not torn down before the next Level Up flow begins.

**Workaround for tests**: None — the wizard is genuinely unusable. The
test fails honestly and reflects what a player would experience.

**Investigation hints**:
- Open browser devtools after multiclass entry; check for orphan
  `.ve-ui-modal__overlay` elements.
- Check `UiUtil.pGetShowModal` resolution path in
  `js/charactersheet/charactersheet-levelup.js` for the multiclass
  branch (around L4690 — "Confirm & Add" button handler).

---

### CS-BUG-007 — Activating Rage does not break existing concentration

**Status**: **Fixed (Wave 2)** + spec-side workaround applied.

**Root cause (two-part)**:

1. **Product (defense-in-depth)**: `activateState("rage")` already
   honored `breaksConcentration` and broke concentration correctly
   (verified by direct Jest repro). However the lower-level
   `addActiveState()` entry point did NOT carry the same guard — any
   code path that bypasses `activateState` (now or in the future)
   could activate Rage without clearing concentration. Both
   `breaksConcentration` and `exclusiveWith` are now applied inside
   `addActiveState` as well; both ops are idempotent so calling
   through `activateState` (which still has its own guard) is safe.
2. **E2E infra**: the test was calling
   `charSheet.activateFeature("Rage")`, which targets the Features
   tab `.charsheet__feature-toggle` element. That class is the **card
   collapse chevron**, not an activation control — clicking it never
   activates Rage. The spec now drives rage via
   `page.evaluate(() => cs._state.activateState("rage"))`, same
   pattern as the "damage" branch of the same probe.

**Fix**:
- `js/charactersheet/charactersheet-state.js:32152` — `addActiveState`
  now mirrors the `exclusiveWith` + `breaksConcentration` guards
  from `activateState`.
- `test/e2e/utils/characterSpecFactory.ts:443` — `concentrationCheck`
  with `thenAction: "rage"` now drives state directly.
- `test/e2e/specs/tgtt-chained-fury-barbarian-minotaur.spec.ts:30` —
  removed `{skip: true}`; probe now runs with
  `castSpell: "Bless", thenAction: "rage", expectActive: false`.

**Follow-up**: the Features tab does not currently expose an
"Activate" affordance for state-bearing features (Rage, Bladesong,
etc.) — only the Combat tab's `#charsheet-combat-rage` button does.
Worth filing separately as a UI consistency gap.

---

### CS-BUG-008 — Bardic Inspiration not restored on short rest at L5+ (XPHB Font of Inspiration)

**Status**: **Fixed (Wave 2)**.

**Root cause**: `CharacterSheetClassUtils.updateClassResources` (called
on every level-up) only updated `existingResource.max` when a max
increased. It never touched `existingResource.recharge`, so a Bard
that leveled L1→L4 with `recharge: "long"` kept that recharge after
crossing L5 — even though the L5 `resourceDef` correctly specifies
`recharge: newLevel >= 5 ? "short" : "long"`. New characters created
at L5+ via the Builder were fine (initial creation set it correctly);
only the level-up path was broken.

**Fix**: `js/charactersheet/charactersheet-class-utils.js:3082` — on
every `updateClassResources` pass, sync
`existingResource.recharge` to the current `resourceDef.recharge`.
Idempotent for resources whose recharge never changes
(Rage / Sorcery Points / Lay on Hands).

**Test follow-up**: `shortRestRestores` skip on
`tgtt-surrealism-bard-yuanti.spec.ts` can be removed once a fresh
E2E run confirms the fix.

---

### CS-BUG-009 — Render hang triggered by `addCondition` on Mercy Monk L5

**Status**: Open / suspected. The Phase-4 `applyCondition: poisoned`
probe on `tgtt-mercy-monk-changeling.spec.ts` consistently times out
the test at 600s, even though the same probe completes in <1s on
other builds. The most likely culprit is `addCondition("poisoned")`
followed by `_renderCharacter()` entering a slow / infinite loop on
Mercy Monk's L5 state (Hand of Healing/Harm + Focus Points pipeline
interacting with poisoned-condition effects).

**Investigation hints**:
- Manually load a Mercy Monk L5 character and call
  `cs._state.addCondition("poisoned"); cs._renderCharacter();` in
  devtools — confirm whether the page hangs.
- If it does, instrument `_applyConditionEffects` and the Monk feature
  re-evaluation path for an infinite loop.

**Test workaround**: `applyCondition` in the Mercy Monk spec is set to
`{skip: true}` with a `// blocked by CS-BUG-009` comment. Remove the
skip once the underlying hang is fixed.



### CS-BUG-010 — TGTT Gambler Rogue third-caster slot table under-counted

**Status**: **Fixed (Wave 4)**.

**Root cause**: `CharacterSheetState.calculateSpellSlots` used
`Math.floor(level / 3)` unconditionally for every 1/3 caster. That is
the PHB p.164 **multiclass** rounding rule, not the per-class table.
The XPHB / PHB single-class table for Eldritch Knight / Arcane
Trickster (and the TGTT Gambler / Architect of Ruin that copy it) is
effectively `Math.ceil(classLevel / 3)`: L3 → 2 L1 slots, L4-6 → 3,
L7-9 → 4, etc. The pre-fix code under-counted slots by 1 across the
entire single-class progression (e.g. Rogue L5 saw 2 L1 slots
instead of 3, Rogue L7 saw 2 instead of 3).

**Fix**: `js/charactersheet/charactersheet-state.js:8415-8421` —
the 1/3 caster branch now mirrors the existing 1/2 caster branch:
`isMulticlassCaster ? Math.floor(level / 3) : Math.ceil(level / 3)`.
Single-class third casters use the per-class table; multiclassing
still rounds down as PHB requires.

**Regression coverage**: `CharacterSheetEdgeCases.test.js` —
"CS-BUG-010: single-class third-caster uses ceil(level/3)" (Rogue 5
→ 3 L1 slots) and "CS-BUG-010: multiclass third-caster still uses
floor(level/3)" (Wizard 1 + EK 5 → 3 L1 slots).

**Test follow-up**: **Done.** `tgtt-gambler-rogue-clairnian.spec.ts`
now pins the Gambler's published slot grid at L3 `{1: 2}`, L5
`{1: 3}`, L11 `{1: 4, 2: 2}`, L17 `{1: 4, 2: 3, 3: 3}` and L20
`{1: 4, 2: 3, 3: 3, 4: 1}`, and every `skipReason: "CS-BUG-010"`
entry has been removed from the matrix.

**Follow-on fix**: `ceil(classLevel / 3)` is the *generic* third-caster
table, but the TGTT Gambler publishes its own grid in
`subclassTableGroups[].rowsSpellProgression`, and that grid deviates at
L10-12 (4 first-level + **2** second-level slots, where the generic
math gives 4/3). `CharacterSheetState.getSubclassSpellSlotRow()` now
reads a subclass's published progression and overrides the generic
result for single-class casters, so the sheet matches the book exactly
at every level. Any homebrew subclass that publishes a
`rowsSpellProgression` gets the same treatment for free.

---

### CS-BUG-011 — TGTT Heroic Soul Sorcerer "Stamina" / Combat Methods pool not surfaced as a resource

**Status**: Closed, not a bug but a problem in homebrew source that was fixed.

### CS-BUG-012 — TGTT Trickster Rogue "Trickster Dice" pool not surfaced as a resource

**Status**: **Fixed (Wave 2)**.

**Root cause**: The Trickster subclass's L3 feature
("Trickster's Shenanigans") declares Trickster Dice as prose only in
`homebrew/TravelersGuidetoThelemar.json` (lines 27885-27890). There's
no structured `resources` payload, and the text-parser
(`parseUses`) doesn't recognize "four trickster dice" without a
`(\d+)\s*(times|uses)` shape. So the dice pool was never registered.

**Fix**: `js/charactersheet/charactersheet-class-utils.js` —
`updateClassResources` now has a `"Rogue"` entry that registers
"Trickster Dice" when the active subclass is TGTT Trickster:
4 dice at L3, 5 at L9, 6 at L13, 7 at L17, recharge "short".

**Test follow-up**: re-enable `expectResources: {"Trickster Dice": 4}`
+ `useResourceName: "Trickster Dice"` on
`tgtt-trickster-rogue-goblin.spec.ts`.

---

### CS-BUG-013 — TGTT The Horror Warlock pact-magic slots not registered

**Status**: **Closed — disproved and its skips retired (CS-BUG-016 sweep).**
Confirmed independently at L1, not just L5: a freshly-built L1 Horror
Warlock export carries `spellcasting.pactSlots = {current: 1, max: 1,
level: 1}`. Pact magic is wired correctly and always was at the levels
this entry covered.

Two consequences were cleaned up while retiring this entry:

1. The four `kind: "resource"` matrix rows in
   `tgtt-horror-warlock-theocracian.spec.ts` that looked for a
   resource-tracker pool named "Pact Magic" were **unsatisfiable
   regardless of this bug** — pact slots are modelled as spell slots
   (`spellcasting.pactSlots`), so no such pool is ever created. Measured
   pool list on that sheet at L1/L2 is `[Magical Cunning, Devastating
   Strike]`. Same shape as the mercy-monk spec asserting a
   Debilitation-only feature. Retired; the claim moved to
   `milestones[*].pactSlots`, which probes the surface that exists.
2. The `pactSlots` milestone assertions this entry had caused to be
   dropped are **restored** at L1/3/5/11/17/20 and pass.

**Related harness defect found while closing this** (fixed, not a product
bug): `CharacterSheetPage.getPactSlots()` scraped
`.charsheet__pact-slots`, `.charsheet__slot-current`,
`.charsheet__slot-max` and `.charsheet__pact-level` — **none of which
exists anywhere in `js/`** (`grep -rl 'charsheet__pact-slots' js/` →
no matches). The reader could therefore never succeed, and reported
`level 0`, which is what made pact slots *look* unregistered. It now
reads `_state.getPactSlots()` (`charactersheet-state.js:13763`). This is
the same "probe that cannot pass for a legitimate product state" class as
CS-BUG-016 itself.

Builder-side issue at the Spells step remains tracked separately as
**CS-BUG-024**. Re-file a new entry if a regression surfaces.

---

### CS-BUG-014 — Belly Dancer "Dance of the Country" grants advantage on Athletics instead of Acrobatics

**Status**: Fixed (Wave 1 triage).
**Surfaced by**: `tgtt-belly-dancer-rogue-jaknian.spec.ts` Phase-7 toggle
effect probe (`toggleGrantsAdvantage skill:acrobatics` on the L3 Dance
of the Country toggle).

**Root cause**: `ACTIVE_STATE_TYPES.dancing.effects` in
`js/charactersheet/charactersheet-state.js` (~L29484) declared
`{type: "advantage", target: "skill:athletics"}`. Per the homebrew
description ("advantage on Dexterity (Acrobatics) rolls") the target
should be `skill:acrobatics`.

**Fix**: One-line change in `ACTIVE_STATE_TYPES.dancing` — target
flipped from `skill:athletics` to `skill:acrobatics`.

**Re-verified** (Belly Dancer full-support pass): the fix landed and is
correct. Measured live — with the Dance active,
`getSkillAdvantageState("acrobatics").advantage === true` and
`getSkillAdvantageState("athletics").advantage === false`. Regression
guards now exist in both
`test/jest/charactersheet/CharacterSheetBellyDancer.test.js` ("grants
advantage on Dexterity (ACROBATICS) — not Athletics") and the E2E spec.

The same pass also **deleted** the "Snake Charmer AC bonus path"
referenced in the original note: `hasSnakeCharmer` and its `acBonus`
effect named a feature that does not exist anywhere in
`homebrew/TravelersGuidetoThelemar.json`, and it gated on
`isStateActive("dancing")` — which matches a state *instance* id and is
therefore permanently false. It emitted a disabled conditional AC
modifier duplicating the `dancing` state's own +CHA AC, i.e. a
double-count trap for any user who enabled it by hand. The AC bonus now
lives solely on the `dancing` state.

**Spec update**: `toggleGrantsAdvantage skill:acrobatics` probe in
`tgtt-belly-dancer-rogue-jaknian.spec.ts` is no longer skipped —
the CS-BUG-017 umbrella skip on that row was removed in the Belly
Dancer full-support pass, and an explicit Athletics-must-be-false
counter-assertion was added alongside it.

---

### CS-BUG-115 — "Other creatures cannot gain the benefit of Disengaging from you" (Fluid Step) has no mechanical effect

**Status**: Open — **won't fix at the sheet level** (documented
limitation, not a defect in the implementation).

**Surfaced by**: Belly Dancer full-support pass, auditing Fluid Step
(Rogue / The Belly Dancer, TGTT, L13).

**Symptom**: Fluid Step has two clauses. The first — "You gain the
benefit of the Disengage action while Dancing" — is fully implemented
(`hasActionBenefitFromStates("disengage")` returns `true` while the
`dancing` state is active, driven by the generic `grantsActionBenefit`
state effect). The second — "other creatures cannot gain the benefit of
Disengaging from you while you are Dancing" — is **not** implemented as
a mechanic.

**Measurement**: With a L13 Belly Dancer Dancing,
`getActiveStateEffects()` contains
`{type: "grantsActionBenefit", action: "disengage", source: "Fluid Step"}`
and a `{type: "note", …}` carrying the enemy clause as prose. There is no
queryable API that a caller could consult to learn that an enemy's
Disengage is suppressed, because there is nothing to consult it *for*.

**Root cause / why it is not fixable in scope**: The clause modifies the
action economy of *other creatures*. The character sheet models exactly
one creature and has no concept of an enemy's turn, an enemy's action
choice, or opportunity attacks the character would be entitled to. There
is no state on the sheet that this rule could change. Implementing it
would require a combat-tracker abstraction that does not exist (and
belongs on the DM Screen, not the sheet).

**Mitigation shipped**: the clause is surfaced as an explicit rules note
in two places, so the player is never unaware of it —
(a) an active-state note while Dancing, and
(b) a Combat-tab feature line under Fluid Step
    ("🚫 Other creatures can't gain the Disengage benefit from you while
    you Dance").

**Severity**: Low — informational only; no calculation on the sheet is
wrong as a result.

**Related**: the same reasoning applies to any homebrew clause that
constrains an opponent's options. If a general "enemy action
restrictions" surface is ever built, this is its first customer.

---

### CS-BUG-121 — an embedded outcome table is scraped as the feature's own effects, minting a phantom toggle (TGTT Gambler's Folly)

**Renumbered from CS-BUG-119**, which the College of Jesters session had already
taken for the action-economy write-only-calculations entry. Three separate id
collisions occurred across this batch of parallel sessions (115, 116, 119),
each because `known-bugs.md` entries at different heading levels in different
sections merge cleanly without ever raising a conflict. Claim the next id by
grepping `^#\+ CS-BUG-` across the whole file, not by reading one section.

**Status**: **FIXED** — generic fix in
`CharacterSheetState.stripEmbeddedOutcomeTables()`, applied in both
`parseEffectsFromDescription()` and `detectActivatableFeature()`.

**Surfaced by**: Gambler full-support pass, chasing an unidentified path
that minted a "Currently Active" row for Gambler's Folly (Rogue /
Gambler, TGTT, L3).

**Symptom**: Gambler's Folly is an **always-on passive** — "When you cast
a spell using a tool described in your Gambler's Tools feature, you are
also treating the casting as a bet". It has no on/off state in its source
text. The sheet nevertheless offered it as an activatable **toggle**,
with an Activate button in both the Overview "Available to Activate"
list and the Combat tab, and moved it to "● Currently Active" when
clicked.

**Root cause**: Gambler's Folly embeds the d100 **Gambling Table** in its
description. Both `parseEffectsFromDescription()` and
`detectActivatableFeature()` normalised text with a naive
`replace(/<[^>]*>/g, " ")`, which flattens the whole `<table>` into the
feature's prose. Two independent failures followed:

1. `detectActivatableFeature()` fell through to its generic
   `matchedBy: "analysis"` branch. That branch is guarded by "only
   consider it activatable if it actually provides some effects" —
   `parsedEffects.length > 0 || /you gain|grants? you|you (?:have|get)/`.
   `parsedEffects` was non-empty *only* because of failure 2, and the
   regex matched incidental phrasing inside **table rows**. The guard was
   satisfied entirely by outcome-table content.
2. `parseEffectsFromDescription()` scraped four bogus effects out of
   table rows, including a **`{type: "bonus", target: "initiative",
   value: 2}`** lifted from a d100 outcome.

**Measurement** (L5 Gambler, real exported character loaded into the live
sheet, `activeStates` cleared first):

```
detectActivatableFeature("Gambler's Folly")
  → {stateTypeId: "custom", isToggle: true, matchedBy: "analysis"}
  effects = [ {type:"bonus", target:"initiative", value:2},
              {type:"note", value:"Target becomes charmed"},
              {type:"note", value:"Target becomes blinded"},
              {type:"note", value:"Can knock target prone"} ]

getActivatableFeatures() → ["Steady Aim", "Gambler's Folly"]

addActiveState("custom", {…, customEffects: <the four above>})
  → instance.active = true, instance.customEffects = <all four stored>

before/after diff over {initiative, ac, speed, skills(3), saves,
attacks, aggregateModifiers("all")}  →  []   (initiative 2 → 2)
```

So the phantom `+2 initiative` **is stored on the active-state instance**
and reaches the state row's tooltip (`charactersheet.js:8563`), but is
**not consumed** by `getInitiative()`. Impact as shipped was therefore a
*write-only bucket* — a toggle that appears activatable, activates, and
changes nothing — plus garbage in the tooltip. It was one consumer away
from becoming a real phantom bonus.

**Fix**: a `<table>` inside a feature description is always a
random-outcome or lookup table (Wild Magic Surge, the Gambling Table,
trinket/carousing tables). Its rows describe what *might* happen on a
particular roll; they are never the feature's own persistent effects.
`stripEmbeddedOutcomeTables()` removes `<table>…</table>` blocks before
any prose-level parsing, in both the effect parser and the activatable
classifier. This is deliberately generic — every feature that embeds an
outcome table benefits.

**Post-fix measurement**: `detectActivatableFeature` returns `null` for
all three L3 Gambler features; `getActivatableFeatures()` returns
`["Steady Aim"]` (the genuine Rogue toggle is unaffected). Full
`CharacterSheet` Jest suite re-run to confirm no other feature depended
on table text for detection.

**Note on the E2E signature-toggle probe**: the Gambler spec's toggle
probe previously matched Gambler's Folly, i.e. it was asserting the
phantom. It now targets Steady Aim, the subclass's real Rogue-side
toggle.

---

## E2E Phase 6 — featuresMatrix triage notes

The Phase 6 `featuresMatrix` infra (see
`test/e2e/utils/comprehensiveBuildHelpers.ts`) walks every declared
class/subclass feature L1→20 and verifies it's correctly wired on the
sheet. It runs inside the existing MEGA L1→20 test (only when
`RUN_MEGA=1`) and additionally as a standalone gated test (only when
`RUN_MATRIX=1`).

The first runtime smoke (Time Domain Cleric) surfaced two categories
of failure that need post-Phase-6 triage before each spec can land
clean under `RUN_MATRIX=1`:

1. **Spec-side regex mismatches** — feature names declared in the
   matrix don't match the sheet's actual rendered name (e.g.
   declared `Channel Divinity` resource was likely rendered as
   `Channel Divinity Charges` or surfaced under a different label).
   Fix: tighten/loosen the regex per spec after a single matrix
   triage pass.

2. **Spec-side wrong-spell guesses** — `kind: "spells"` entries
   listed plausible but wrong domain spells (e.g. Time Domain L3
   declared `Feather Fall`; sheet actually grants
   `Accelerate/Decelerate`, `Animate Claw`, …). Fix: replace
   guessed spells with the actual TGTT subclass spell list per
   spec.

   > **STALE as of the Time Domain audit — this item is now WRONG in
   > both directions.** Re-measured directly against
   > `homebrew/TravelersGuidetoThelemar.json`: Time Domain's
   > `additionalSpells.prepared` is keyed `3/5/7/9` and contains
   > `gift of alacrity|egw`, `feather fall`, `fortune's favor|egw`,
   > `immovable object|egw` / `slow`, `haste` / `death ward`,
   > `freedom of movement` / `temporal shunt|egw`, `hold monster`.
   > `getSubclassAlwaysPreparedSpells` returns exactly that list, tier
   > for tier — so `Feather Fall` was RIGHT, and the sheet does **not**
   > grant `Accelerate/Decelerate` or `Animate Claw` as domain spells.
   > The spec is now pinned to the literal book list
   > (`test/e2e/specs/tgtt-time-domain-cleric.spec.ts`), and the "we
   > can't assert specific names here" comments that this note had
   > propagated into that spec have been removed. The underlying
   > lesson still stands — just verify against the book JSON rather
   > than against this paragraph.

3. **Real product bugs** — any `kind: "toggle"` entry that fails
   `toggleDelta: "ac"` / `"any"` after the regex matches a real
   feature is a real bug; file CS-BUG-014+ following the Phase 5
   pattern (`docs/charactersheet/known-bugs.md`) and add
   `skip: true, skipReason: "CS-BUG-NNN"` to the matrix entry.

To do the per-spec triage:
```
RUN_MATRIX=1 npx playwright test test/e2e/specs/tgtt-<spec>.spec.ts \
  -g "MEGA Features matrix" --workers=1
```

---

### CS-BUG-016 — TGTT class presets surface 0 cantrips, spellSaveDc=0, and TGTT-flavor (not first-party) spell list across ALL caster classes

**Status**: **Reclassified as E2E infra-side (Wave 4 triage)** — not a
product bug. Keep the spec-side `skip` markers until the test
infrastructure is updated; product code is correct.

**Triage evidence** (Wave 4 — `test-results/exports-for-validation/`):

- Bladesinger Wizard L1 export: `cantripsKnown=[]`, `spellsKnown=[]`.
  At L3 the `spellsKnown` list is `["Absorb Elements",
  "Accelerate/Decelerate", "Acrid Orb",
  "Alabaster's Adjacent Acquisition"]` — the first four entries of an
  alphabetically-sorted spell list. At L5 it grows to the first eight.
- Surrealism Bard L1 export: `cantripsKnown=["Poison Spray"]` (the
  one cantrip is racial, granted by Yuan-ti, not by the Bard).
- Every other TGTT caster preset L1 export shows the same pattern:
  the only entries present are racial / item-granted; the class
  cantrip/spell pick produced an empty list.

In a real interactive session a user opens the cantrip/spell picker
modal at L1 and chooses from the full list (the modal IS shown for
TGTT casters — see `js/charactersheet/charactersheet-builder.js`
`_getSpellPickInfoForLevel1` at L8755+, which correctly reads
`cantripProgression` / `preparedSpellsProgression` /
`spellsKnownProgression` on every TGTT caster class). The E2E driver
appears to auto-fill picks by selecting the first N rows of whatever
list happens to be visible, and when no row is selected at all the
list stays empty. The "TGTT-flavor spells" reported in the bug are
just the alphabetical head of the TGTT spell catalogue, not a
product-side spell-list filter bug.

`spellSaveDc=null` in the JSON is the correct serialization for a
derived field (it's computed at render time from the spellcasting
ability + proficiency bonus). The renderer hasn't been observed
displaying `0` outside of the E2E DOM-probe — the probe likely reads
a tab that hasn't materialised yet during autopilot.

**Resolution**: No product-code change. The fix lives in the E2E
infrastructure (cantrip/spell auto-pick should select N rows in the
modal, not zero) and in spec-side spell-list assertions (specs should
assert real cantrips the test would have picked, not first-N
alphabetical TGTT entries). The first-party caster build path that
would actually expose a spell-pipeline regression (Bladesinger picks
from the Wizard spell list, not TGTT) already passes its
`spellSlots` and `casterProgression` probes — both spell slot
shape and caster-ability wiring are correct.

**Action for spec authors**: replace `skipReason: "CS-BUG-016"` with
`skipReason: "E2E-INFRA: cantrip/spell auto-pick empty"` and keep the
probes skipped until the E2E infrastructure issue is addressed
separately. Re-file a narrower bug only if a real interactive Builder
session reproduces empty cantrips after the user picks them.

**Surfacing specs** (kept for traceability): see prior revision —
every TGTT caster MEGA spec.

---

### CS-BUG-015 — Time Domain Cleric: cantrips not auto-prepped & Channel Divinity not surfaced as a resource

**Status**: **Closed as Stale (Wave 1) + Infra-side (Wave 4)**.

The Channel Divinity half is no longer reproducible — current Time
Cleric L5 export shows `resources` including
`{name: "Channel Divinity", current: 2, max: 2}`. The cantrip-
auto-prep half is the same E2E auto-pick gap documented under
CS-BUG-016 (above) — not a product bug. No code change needed.

---

### CS-BUG-017 — Multiple TGTT subclass features and resources don't register on the sheet

**Status**: Split & partial-fix landed.

This was originally an umbrella for two distinct failure modes; Wave 3
split them so each can be tracked independently.

#### CS-BUG-017a — features absent from the feature list entirely

**Status**: **Fixed (Wave 3)** — merged into CS-BUG-002. Same root
cause (subclass features declared at `level < subclass-gain level`
never apply when the subclass is first picked), same fix (catch-up
backfill loop in `_applyLevelUp` / `_applyQuickBuild`). Covers:

| Class / subclass | Level | Feature |
|---|---|---|
| Heroic Soul Sorcerer | 1 | Over Soul, Heroic Spells, Legendary Weapon |
| Fiendish Bloodline Sorcerer | 1 | Summoner's Magic, Summoned Ferocity, Infernal Companion |
| Horror Warlock | 1 | Devastating Strike, Expanded Spell List |

#### CS-BUG-017b — feature present, toggle / resource not surfacing

**Status**: Open — requires live-sheet repro (Wave 5). The features
are now in the feature list (after the 017a fix) but the rendered
sheet doesn't expose the toggle / resource UI for them.

| Class / subclass | Level | Feature | Symptom |
|---|---|---|---|
| Mercy Monk | 3 | Hand of Healing | toggle button absent (`toggleable=∅`) |
| Mercy Monk | 3 | Hand of Harm | toggle button absent |
| Mercy Monk | 3 | Channel Divinity (parent class resource via Mercy plumbing) | resource not surfaced |
| Surrealism Bard | 3 | Warped Reality | toggle button absent |
| Belly Dancer Rogue | 3 | Dance of the Country | ✅ **Closed** (Belly Dancer full-support pass). The toggle DOES render — measured live at `charactersheet.html` on a L3 Belly Dancer: `getActivatableFeatures()` returns `{feature: "Dance of the Country", interactionMode: "toggle", stateTypeId: "dancing"}` and the Overview "Available to Activate" section shows `💃 Dance of the Country · 🎯 Bonus · 2/2 · [Activate]`. Clicking it takes AC 14 → 17 and the resource 2/2 → 1/2. The original report was a spec-side selector miss, not a product defect. |
| Horror Warlock | 3 | Pact Boon pick | pick row not surfacing on sheet |
| Mercy Monk | 3 | Implements of Mercy → Medicine proficiency | `skill:medicine=0`. ⚠️ The "no Medicine roll button" half of this row was a **harness** defect (skill rows are click-to-roll, no button exists) — see **CS-BUG-027(c)**. Only `skill:medicine=0` remains open. |

Notes for the eventual fix:
- ~~`Dance of the Country` is already registered as a `dancing` state
  type…~~ **Resolved** — see the closed row above. The toggle renders
  correctly; verified live in the browser at L3/L9/L13/L17.
- `Warped Reality` has no `activatable` metadata in
  `homebrew/TravelersGuidetoThelemar.json` — it relies on the
  text-detection path. May benefit from explicit `activatable` data
  rather than depending on heuristic parsing.
- `Hand of Healing` / `Hand of Harm` are first-party features whose
  classification is currently `"combat"` (`charactersheet-state.js:30507-30508`),
  which routes them through the combat-action path rather than the
  toggle path. Verify in live UI whether the Combat tab exposes them
  before treating this as a regression.

**Severity**: Medium — the features now exist on the sheet (after
017a) but their interactive surface is incomplete.

---

### CS-BUG-018 — TGTT Heroic Soul Sorcerer: Sorcery Points formula off-by-one

**Status**: **Fixed (Wave 2)**.

**Root cause**: `CharacterSheetClassUtils.updateClassResources`
(`charactersheet-class-utils.js:3033`) returned `lvl + 1` for the
TGTT Sorcerer branch of the Sorcery Points formula. Should be
plain `lvl` — TGTT grants Font of Magic at L1, so SP equals
sorcerer level from L1 onward (L1=1, L3=3, L5=5, ...). The `+1`
gave every TGTT Sorcerer one extra SP at every level.

**Fix**: removed the `+1`. Now `if (isTGTT) return lvl;`.

#### Closed sub-cases (originally filed under CS-BUG-018)

The following items from the original umbrella are no longer
reproducible against the current exports and were dropped from this
entry in Wave 1 triage. They remain documented here for history:

| Sub-case | Current export | Verdict |
|---|---|---|
| Chained Fury Rage L1=3 | L1 export: `Rage: 2/2` | Stale — fixed |
| Bastion Lay on Hands L1=15 | L1 export: `Lay on Hands: 5/5` | Stale — fixed |
| Belly Dancer / Gambler / Trickster Sneak Attack dice = 0 | SA isn't tracked via the resources array; it's a static class config (`sneakAttackDice = ceil(rogueLevel/2)`) | ✅ Spec-side, **resolved for Belly Dancer** — the spec now asserts `{kind: "sneakAttackDice", exact: N}` at each checkpoint instead of probing `getResource("Sneak Attack")`. Gambler / Trickster still to migrate. |

---

### CS-BUG-019 — Lust Domain Cleric Persuasion bonus reports as **negative** (-1)

**Status**: **Fixed (Wave 2, partial)** — proficiency grant restored.
Negative Cha-mod display, if still present, is correct math
(Cha 8 = −1 mod) — proficiency now adds +PB on top.

**Root cause**: The TGTT Lust "Bonus Proficiencies" L3 feature is
prose only ("You gain proficiency in the Deception and Persuasion
skills…"). `CharacterSheetState`'s skill-proficiency text parser
(`charactersheet-state.js:925`) used per-skill regexes that only
matched a single skill immediately after `proficiency in/with [the]`.
For "Deception and Persuasion", Deception matched but Persuasion was
preceded by "and " — so the parser skipped it. Same shape would
also drop the middle skills in "X, Y, and Z" proficiency lists.

**Fix**: replaced the two single-skill patterns with one
list-aware pattern that walks an optional comma/and-separated
prefix and suffix around the target skill. Validated on:

- `Deception and Persuasion skills` → both grant
- `Insight, Religion, and History` → all three grant
- `Athletics and Survival` → both grant
- `the Insight skill` → still grants Insight
- `Choose any one of Acrobatics or Athletics` → no false grant

**On the negative bonus**: a TGTT Lust Cleric built with Cha 8
correctly shows −1 from the ability mod. With the proficiency fix,
the displayed bonus will be `PB + chaMod` = `+2 + (−1) = +1` at L3.
That's RAW. If the user wants Lust Cleric to have a positive
Persuasion bonus, raise Cha at chargen.

**Test follow-up**: lift the `skipReason: "CS-BUG-019"` on the L3
Lust Domain skillBonus effect probe and re-run.

---


## CS-BUG-020 — Skill-button rendering inconsistent with state-side proficiency

**Status**: Open  
**Surfaced**: Phase 15 E2E sweep (Bladesinger Wizard Tabaxi, Chronurgy Wizard Nyuidj, Jester Bard Dendulra MEGA L1→20 — 3 specs at L1).  
**Component**: Character Sheet · Abilities tab · Skill rendering.

### Symptom
The new `proficientSkills: true` E2E probe queries
`state.isProficientInSkill(s)` for every standard 5e skill, picks the
first that returns true, then asks the page object to click the
matching `.charsheet__skill-row` roll button. On TGTT class presets
(at least Wizard Bladesinger, Wizard Chronurgy, Bard Jester at L1)
the state reports `arcana` / `acrobatics` etc. as proficient but the
Abilities-tab DOM has no roll button for those skills. Result: the
test errors `skill roll button for "<skill>" not found` even though
state-side the skill is marked proficient.

### Repro
1. Build a TGTT Wizard / Bard via the preset helper.
2. Open the L1 character sheet → Abilities tab.
3. `globalThis.charSheet._state.isProficientInSkill("arcana")` → `true`.
4. The Abilities tab does NOT render the Arcana row's roll button.

### Suggested fix
Either (a) render the roll button consistently for any
state-proficient skill regardless of source, or (b) revisit the
`isProficientInSkill` semantics so that "proficient via state" and
"renders on the sheet" agree.

### E2E coverage
21 `proficientSkills: true` probes across 14 TGTT specs are
currently `skip:true, skipReason:"P5 follow-up: proficientSkills
DOM lookup needs CharacterSheetPage hardening"` — re-enable when
fixed. Tracked as a P5 follow-up in the Phase 15 plan.


## CS-BUG-021 — Subclass radio loses `checked` state after re-render in Level-Up wizard

**Status**: **Fixed (Wave 5)**.

**Root cause**: `_renderSubclassSelectionCompact` in
`js/charactersheet/charactersheet-levelup.js` rebuilt every subclass
radio from scratch on `renderList()` calls (triggered by search-text
edits, source-filter changes, and any other re-render of the inner
list). The `<input type="radio">` template hard-coded no `checked`
attribute and the function had no memory of the user's last pick, so
filter/search interactions left the accordion visually populated but
with zero radios checked.

**Fix**: track the selection inside the component
(`currentSelectedSubclass`), update it in the option click handler,
and conditionally emit `checked` + the `.selected` class in
`renderSubclassItem`. Caller signature now optionally accepts
`initialSubclass` so future re-mount paths can restore the pick
without changing existing call sites.

**Test follow-up**: drop `test.skip(... "blocked on CS-BUG-021")`
markers in `test/e2e/specs/levelup.spec.ts` (subclass selection at
L3, ASI at L4, and the 1→3 sequential test). A fresh Playwright run
should pass once the auto-fill no longer trips the radio reset.


## CS-BUG-022 — Builder finish doesn't always make the overview pane Playwright-visible

**Status**: Open (low priority — UI-only, doesn't affect actual character data)
**Surfaced**: MEGA triage Phase X
(`builder-wizard.spec.ts > should create a Human Fighter through the wizard`).
**Component**: Character Sheet · Builder · `_finishCharacter` →
`switchToTab("#charsheet-tab-overview")`.

### Symptom
After a wizard finishes successfully — character is saved,
`_currentCharacterId` is set, `state.getName()` returns the right
name, the overview pane has both `ve-active` and `in` classes —
Playwright's `toBeVisible()` against `#charsheet-tab-overview` (or
the inner `#charsheet-ipt-name`) reports `hidden`. The pane's
content nonetheless renders correctly in the accessibility
snapshot, so this is purely a layout/visibility ambiguity, not
a missing render. Forcing `cs.switchToTab("#charsheet-tab-overview")`
from the test does NOT clear it for the affected build.

### Repro
1. Run `builder-wizard.spec.ts > should create a Human Fighter
   through the wizard` — Aarakocra (MPMM) + TGTT Fighter +
   Standard Array + gold equipment.
2. After `finishWizard()`, `expect(page.locator("#charsheet-tab-overview"))
   .toBeVisible()` fails even though `cs._currentCharacterId` and
   `cs._state.getName()` are both populated.
3. Other builds (Dwarf Cleric, etc.) using the same flow pass.
4. The character data IS rendered — the page snapshot shows
   correct name, level, XP, etc.

### Suggested fix
Investigate why the `tab-pane.fade.in.ve-active` combination
sometimes resolves as `hidden` to Playwright (likely a
parent-container collapse during `_updateTabVisibility`). Either
ensure the parent `.tab-content` or its ancestor has positive
height/visibility before `_finishCharacter` returns, or add a
post-switch repaint.

### E2E coverage
- `test/e2e/specs/builder-wizard.spec.ts > should create a Human
  Fighter through the wizard` — `test.skip(... , "blocked on
  CS-BUG-022")`. The Dwarf Cleric and search tests in the same
  file are unaffected and remain enabled.


## CS-BUG-023 — Quick Build wizard never exposes an `Apply`/`Finish`/`Complete` button after spec-flow Next clicks

**Status**: Open
**Surfaced by**: `divine-soul-affinity.spec.ts > should collect and
persist Divine Soul affinity in Builder -> Quick Build`.
**Component**: Character Sheet · Quick Build overlay
(`charactersheet-quickbuild.js`).

### Symptom
After running the Quick Build flow programmatically (pick subclass,
choose Divine Soul affinity, click Next a fixed number of times to
walk through the auto-generated steps), the test scans for a final
action button by role + name `/Apply|Finish|Complete/i`. The button
never appears — Playwright times out at 60s. Quick Build seems to
require an extra interaction (a pick that's not auto-defaulted) or
the final button is labelled with text outside that regex (e.g.
"Done" or an emoji-only button), or the flow has a different number
of Next steps than the spec assumes.

### Suggested fix
- Either standardise the Quick Build final button on a consistent
  text label (`Finish` is the convention used elsewhere) and add a
  stable `data-testid="quickbuild-finish"`, or
- Update the spec to drive Quick Build via its public state-side
  API once it exists, mirroring how `createCharacterViaWizard`
  bypasses the Builder.

### E2E coverage
`divine-soul-affinity.spec.ts > Builder -> Quick Build` —
unchanged; left failing pending this bug entry. Re-enable
auto-fill / final-click logic once the button is reachable.


## CS-BUG-024 — Builder `Next` button hangs (click action never returns) for The Horror Warlock at the L1 spells step

**Status**: Open
**Surfaced by**: `tgtt-horror-warlock-theocracian.spec.ts > L1
export round-trip preserves identity` (the round-trip variant
specifically — full-build paths don't surface it).
**Component**: Character Sheet · Builder · Spells step transition
for TGTT Horror Warlock.

### Symptom
After completing the Spells step (`autoFillStartingSpells()`),
clicking `#charsheet-builder-next` times out at 60s in Playwright
even though the button is reported `visible, enabled and stable`.
The click action is dispatched but the subsequent navigation /
re-render never resolves, so Playwright keeps polling. Other
Warlock subclasses (Hexblade, Divine Soul) in the same flow do
finish; this is Horror-Warlock-specific.

### Hypothesis
Likely the same root cause as CS-BUG-013 (Horror Warlock pact
slots not registered) — the Next handler may be calling into a
spell-step finaliser that synchronously awaits a pact-magic
configuration that's never wired up. Worth a try/catch instrumented
around the Spells → Details transition in
`charactersheet-builder.js`.

### E2E coverage
`tgtt-horror-warlock-theocracian.spec.ts` L1 round-trip — left
failing; documented here so it isn't re-triaged as a new failure.


## CS-BUG-025 — E2E harness never advances past the Builder's "Name Your Character" step, so `createCharacterViaWizard` cannot build any character

**Status**: Fixed
**Surfaced by**: every spec that calls `createCharacterViaWizard` —
confirmed on an unmodified `character-sheet-wip` checkout with
`PW_WORKERS=1 npx playwright test tgtt-arcane-archer-fighter-hochling.spec.ts --grep L1`
(2 failed / 2 skipped). Independently hit by the Battle Master
subclass-support session while trying to run its 8 generated tests.
**Component**: E2E harness (`test/e2e/utils/characterBuilder.ts`) vs
Character Sheet · Builder step order
(`js/charactersheet/charactersheet-builder.js`).

### Symptom

```
TimeoutError: page.waitForFunction: Timeout 15000ms exceeded.
  at waitForListItems (test/e2e/utils/waitHelpers.ts:34)
  at BuilderWizardPage.selectRaceExact (test/e2e/pages/BuilderWizardPage.ts:133)
  at createCharacterViaWizard (test/e2e/utils/characterBuilder.ts:529)
```

`#builder-race-list` never gains a `.charsheet__builder-list-item`,
so the harness dies before a single character is created. Because
this is in the shared factory path, **the whole comprehensive
character-build suite is dark**, not just one spec.

### Root cause

The failure screenshot/`error-context.md` shows the wizard still
parked on the **Name** step when `selectRaceExact` runs. The Builder
stepper reads `✏ Name → 1 Species → 2 Background → 3 Class → …`, but
`test/e2e/utils/characterBuilder.ts:524-529` still says:

```js
// Builder steps (current order, see js/charactersheet/charactersheet-builder.js):
//   1. Race  →  2. Background  →  3. Class  →  4. Abilities
//   5. Equipment  →  6. Spells  →  7. Details

// Step 1: Race
await builder.selectRaceExact(preset.race, preset.raceSource);
```

The name-first step was added by commit `4f059f9a` ("Fix
builder/quickbuild ASI base inflation, orphaned racial modal,
name-first step", 2026-06-09) — see the `<h4>Name Your Character</h4>`
render at `charactersheet-builder.js:2665`. The harness was never
updated to match, so it has been unable to reach the Species step
since that date. This is harness/product drift, **not** a Builder
regression: the Name step behaves correctly for a human user.

### Suggested fix

In `createCharacterViaWizard`, fill the name textbox and advance
before touching the race list, and refresh the step-order comment:

```js
// Step 0: Name
await page.getByRole("textbox", {name: "Enter character name"})
	.fill(preset.name ?? "E2E Test Character");
await builder.clickNext();

// Step 1: Species
await builder.selectRaceExact(preset.race, preset.raceSource);
```

Prefer making the harness step-order-agnostic (drive off the stepper
labels, or expose a stable `data-testid` per step and a
`builder.goToStep("species")` helper) so the next step-order change
does not silently blind the suite again. Consider a cheap guard test
that asserts the harness's assumed step order matches the rendered
stepper, failing loudly instead of timing out.

### E2E coverage

All `test/e2e/specs/tgtt-*.spec.ts` comprehensive specs plus
`builder-wizard.spec.ts` and `divine-soul-affinity.spec.ts` are
affected. Note this blocker sits *in front of* several existing
entries (CS-BUG-022/023/024), so those cannot be re-verified until
this one is fixed.

**Severity**: High — no product code is broken, but the entire
character-build safety net is non-functional.

### Resolution

Fixed in the harness only; no product code changed. Clearing the Name
step exposed three further blockers that had accumulated behind it, all
fixed in the same pass:

| Blocker | Fix |
|---|---|
| Wizard parked on the Name step | `BuilderWizardPage.completeNameStep()`, called by `createCharacterViaWizard` and (defensively) by both race selectors, so the ~20 specs that drive the wizard directly are covered too. It no-ops when the step is absent, so a future step-order change can't re-break it. |
| Class step gated by an unfilled **Class Feats** progression dropdown | `BuilderWizardPage.selectClassFeatProgressions()` fills every `.charsheet__opt-feat-progression-slot` select, preferring the first feat that renders no additional choices (so `_validateOptFeatureFeatProgressionPicks` is satisfied deterministically). |
| Class step gated by an under-filled skill picker (presets' hand-written `skillCount` drifts from what the class grants) | `BuilderWizardPage.topUpClassSkillsToRequired()` reads the live `Selected: X/Y` counter and picks the remainder. |
| Level-up wizard refusing to close because a post-level-up `_pPromptFeatureChoice` modal was still open from the *previous* level | `LevelUpPage.resolvePendingFeatureChoices()` picks the first concrete option (not "Decide later"), called before each level and after each `finish()`. |

Diagnostics hardened so the next drift fails loudly rather than as an
opaque timeout:

- `waitForListItems` now reports which builder step is actually on screen.
- `LevelUpPage.finish()` records toasts via a `MutationObserver` (they
  auto-hide after 5s, so they were always gone by the time the assertion
  timed out), and `expectModalClosed()` reports the captured toast /
  runtime error.
- `createCharacterViaWizard`'s completion guard now also requires at
  least one class on the character. The old name-only guard passed even
  when the wizard had silently stalled mid-flow, because the name is set
  by the wizard's *first* step.

Verified: `tgtt-arcane-archer-fighter-hochling.spec.ts` 6 passed / 2
skipped (was 2 failed / 2 skipped), plus spot checks on
`tgtt-battle-master-fighter.spec.ts` and `tgtt-lust-cleric-lexalian.spec.ts`.

The step-order-agnostic redesign suggested above is still worth doing;
`completeNameStep`'s no-op-when-absent behaviour is a partial down
payment on it.

---

## CS-BUG-026 — *(unused)*

Reserved for a spell-attack critical-range leak (Champion's expanded crit
range and magic-item `critThreshold` both applied to spell attacks through
the shared `getCriticalRange()`). The XPHB Champion work fixed it inline
instead of filing it — `getCriticalRange(kind)` now scopes both sources to
`kind !== "spell"` (`charactersheet-state.js`). No entry was ever written;
the ID is left retired so the numbering stays stable.

---

## CS-BUG-027 — E2E harness probes three non-existent surfaces, producing false "not found" failures (resources, weapon masteries, skill rolls)

**Status**: **Fixed**.

Discovered while validating the merged wave-1/wave-2 base with
`RUN_MEGA=1`. The MEGA progression test for
`tgtt-arcane-archer-fighter-hochling.spec.ts` had **never passed** — it
is gated behind `RUN_MEGA=1`, so the routine "6 passed / 2 skipped"
result reported at `c3a66b36` never exercised it. Running it produced
three failures at L3, every one of which was a harness defect rather
than a product defect. Verified pre-existing by re-running at
`c3a66b36` in a detached worktree: byte-identical error text.

### (a) `getResource` only knew one of three resource surfaces

The product deliberately gives each limited-use pool exactly one
canonical home, and the generic Resources panel explicitly *excludes*
pools owned elsewhere (`charactersheet-features.js:2196` — "so each
surfaces in exactly one canonical home"). There are three surfaces:

| Surface | Markup | Examples |
|---|---|---|
| Generic Resources panel | `.charsheet__resource-row` | Stamina, Ki, class pools |
| Synthetic combat resources (`getSyntheticCombatResources`) | `.charsheet__combat-resource-item` + pips | Second Wind, Arcane Shot, Indomitable |
| Class combat-panel features with a `csCombatPoolCaption` | `.cs-combat-feature` + `.cs-combat-pool__count/__max` | Action Surge |

`CharacterSheetPage.getResource` queried only the first, so **every**
`kind: "resource"` check for a combat-owned pool was a guaranteed
false failure. Fixed by falling through all three (Combat tab is
opened on demand, since surfaces 2 and 3 render lazily).

### (b) Weapon Mastery picks were probed against the feature list

`kind: "pick"` resolves names against
`getActivatableFeatureNames()`. Weapon masteries are real picks but are
*not* features — they render as Combat-tab badges
(`_renderWeaponMasteries`, `charactersheet.js:4096`). So
`buildWeaponMasteryChecks` could never pass. Fixed by adding
`getWeaponMasteryNames()` and folding it into the pool that `pick`
searches (additive — it can never hide a name the feature list already
supplied).

### (c) Skill-roll probes looked for a button that does not exist

**This one had been misattributed to a product bug.** Skill rows are
click-to-roll: the handler is bound to the ROW
(`charactersheet.js:3238`), and there is no inner roll button.
`clickSkillRollHard` searched for `.charsheet__skill-roll, button` and
`rollSkill` searched for `.charsheet__skill-roll,
.charsheet__skill-bonus, button` — the latter also naming a class that
does not exist anywhere in the markup (the modifier cell is
`.charsheet__skill-mod`). Both therefore reported "roll button not
found" **for every skill on every character**. Fixed by falling back to
clicking the row.

> **Record correction.** The CS-BUG-017b row "Mercy Monk 3 —
> Implements of Mercy → Medicine proficiency: `skill:medicine=0`, no
> Medicine roll button" is **half wrong**: the *"no Medicine roll
> button"* half is this harness defect, not a product defect. The
> `skill:medicine=0` half is untouched and remains open. The other
> CS-BUG-017b rows (absent *toggle* buttons, pick rows not surfacing)
> are also untouched — only the skill-roll-button symptom is
> reclassified.

### (d) A product prompt left open wedged the whole run

Once (a)–(c) were fixed the run advanced far enough to hit a real
interaction bug in the harness: `rollAbilityCheck` triggers the XPHB
Fighter **Tactical Mind** prompt (`charactersheet.js:12213`), a
legitimate modal offering to spend a Second Wind use. Nothing dismissed
it, so the next `switchToTab` click was intercepted by
`.ve-ui-modal__overlay` and — because the click was unbounded —
retried until the entire 360s test timeout expired instead of failing.

Fixed on two levels: `dismissTransientModals()` is now called after
every roll probe (*before* its assertions, so a thrown assertion cannot
strand a modal), and `switchToTab` is bounded at 5s with one
dismiss-and-retry before failing loudly.

### (e) Superseded matrix rows kept asserting stale values

`assertFeaturesMatrix` ran every entry with `level <= currentLevel`, so
the L2 Action Surge row (`resourceMax: 1`) kept firing at L17 and
reported the *correct* new value of 2 as a failure. Added an optional
`untilLevel` bound to `FeatureCheck` and applied it to the Action Surge
and Indomitable progressions.

Also removed three stale `skip: "CS-BUG-018"` markers on the
Indomitable rows: CS-BUG-018 is the Sorcerer Sorcery-Points off-by-one
and is **Fixed**; with the bound in place all three Indomitable maxes
(1 → 2 at L13 → 3 at L17) now assert and pass.

**Verification**: `RUN_MEGA=1` MEGA L1→20 on
`tgtt-arcane-archer-fighter-hochling.spec.ts` passes for the first
time. Full normal run of that spec plus
`tgtt-battle-master-fighter.spec.ts`: 11 passed, 4 skipped
(MEGA/matrix-gated), 1 pre-existing failure (below).

**Not fixed here**: `tgtt-battle-master-fighter.spec.ts` › "USE:
cast/attack/resource/rest at L5" times out in `waitForToolsLoaded`
during the initial `goto` — the known `gotoWithThelemar` page-load
flake. Confirmed identical at `cdc45536` in a detached worktree, so it
is unrelated to these fixes.

---

## CS-BUG-028 — E2E harness reports false failures for toggles that move no AC/DC, and three page-object methods are shadowed duplicates

**Status**: **Fixed**.

Surfaced while merging the TDCSR Juggernaut branch, whose spec failed on
`toggle /rage/i should produce a stat delta` and `attack roll for Unarmed
Strike should be clickable`. Both reproduced on the source branch itself,
so neither was merge-induced — and neither was a product bug.

### (a) `probeToggleDelta` only measured AC and the spell save DC

The helper's own comment says callers "only require *some* derived
effect", but it returned `{acDelta, dcDelta}` and the assertions summed
those two numbers. Plenty of signature toggles move neither: **Rage**
grants a melee damage bonus, bludgeoning/piercing/slashing resistance and
STR advantage — no AC change, no DC change. Every Rage-style toggle was
therefore reported as having no effect.

`probeToggleDelta` now snapshots the other cheap derived surfaces a
toggle realistically alters — resistances, speed, attack list, and the
damage string of each rendered attack (bounded to 6) — and returns an
aggregate `changed` flag alongside the existing deltas. The
`signatureToggle` assertion and the feature matrix's `toggleDelta: "any"`
both use `changed`; explicit `toggleDelta: "ac"` / `"dc"` stay strict,
because those name a surface deliberately.

### (b) Three `CharacterSheetPage` methods were defined twice

`clickAttackRoll`, `getAbilityScore` and `getSpeed` each had two
definitions in the same class. In JS the **later** definition silently
wins, so the earlier one was dead code — and callers had been written
against the dead signature:

| Method | Dead (earlier) | Live (later) |
|---|---|---|
| `clickAttackRoll` | `Promise<boolean>` | `Promise<{clicked, threwError, errorMessage?}>` |
| `getAbilityScore` | `Promise<number>` | `Promise<{score, mod}>` |
| `getSpeed` | DOM text parse | `state.getSpeed(type)` |

`expect(clicked).toBe(true)` compared an **object** to `true`, so the
check failed *whenever the attack existed* — the failure was guaranteed,
not flaky, for every spec using `usage.attackName`. `getAbilityScore` had
the same shape mismatch in `overview-tab.spec.ts` and
`thelemar-homebrew.spec.ts`.

Deleted the three dead definitions and corrected the callers to the live
shapes (attack-roll callers now also assert `threwError === false`, which
the object form makes available for free). `getSpeed`'s two forms were
behaviourally compatible, so only the dead code was removed.

**Verification**: `tgtt-tdcsr-juggernaut-barbarian.spec.ts` 6 passed / 2
skipped (was 3 failed). No regressions:
`tgtt-arcane-archer-fighter-hochling.spec.ts` +
`tgtt-champion-fighter-xphb.spec.ts` together 12 passed / 4 skipped.

**Independently corroborated by three sessions.** Both defects were hit by
subclass work that had no knowledge of each other, which is the strongest
evidence they were harness bugs rather than product bugs:

| Session | Defect hit | What they did |
|---|---|---|
| Barbarian Juggernaut (TDCSR) | (a) + (b) | surfaced both; reproduced on its own branch |
| Monk Astral Self (TCE) | (a) | its L5 signature-toggle probe asserted an AC/DC delta that Astral Arms does not move; worked around it by asserting `toggleAddsAttack` instead |
| Cleric Light Domain (XPHB) | (b) | independently made the same `clickAttackRoll` shape fix |

Astral's response was to add a **generic** `toggleAddsAttack` `EffectCheck`
kind (`comprehensiveBuildHelpers.ts`), which is the right layer — but it
addresses a different surface. `toggleAddsAttack` is opt-in per
`featuresMatrix` entry; the `signatureToggle` assertion and
`toggleDelta: "any"` still ran through `probeToggleDelta` and so still saw
only AC/DC. The two fixes are complementary: theirs lets a spec *declare*
that a toggle grants an attack, mine makes the default probe stop reporting
"no effect" for toggles that move resistances, speed, or the attack list.

**Note on a misattributed symptom**: intermittent
`net::ERR_CONNECTION_REFUSED at localhost:8080` during these runs is a
startup race between back-to-back Playwright runs (`reuseExistingServer`
picking up a server that is still shutting down), **not** an
`http-server` crash. Confirmed by polling the port for a whole run: it
stayed up throughout. An earlier suspicion that the boot wait in
`gotoWithThelemar` was too short was also wrong — measured boot is
~11s initial and ~10s post-brew, well inside the existing budget.

---

## CS-BUG-029 — the USE probe's skill-roll check silently degrades to a no-op

**Status**: **RESOLVED** (2026-07-31). Root cause was found to be a wrong tab
switch, fixed incidentally by the Oath of Devotion branch (`6a6a8203`) and
verified on the merged tree. The residual timeout-scaling half was fixed
separately (see *Resolution* below).

**Root cause** (was mis-attributed while open): `rollSkill` called
`switchToTab(this.tabAbilities)`. Skills do **not** render there — they render
into `#charsheet-skills`, which lives inside the *Overview* pane
(`charactersheet.html:565`, within `#charsheet-tab-overview`). Because
`#charsheet-tab-abilities` genuinely exists, the switch **succeeded** and
navigated away from the rows, so the visibility gate correctly reported "not
visible" and the probe returned `clicked: false`. The original code carried a
comment asserting skill rolls "live there in the 2024-style sheet", which was
simply wrong — and that confident-but-incorrect comment is why the real cause
went unnoticed.

**Resolution**:
1. `6a6a8203` (Oath of Devotion) switched to `tabOverview` and tightened
   `characterSpecFactory.ts:440` from log-and-continue to a hard
   `expect(result.clicked).toBe(true)`.
2. Follow-up on the merged tree replaced the hard-coded visibility/click gates
   with `uiGate()`, which scales with `PW_TIMEOUT_MS`. This matters *more* now
   that (1) made the check a hard assertion: a fixed 1.5s gate would convert
   contention — the exact condition `PW_TIMEOUT_MS` is raised to absorb — into
   a spurious failure.
3. An accurate comment was added at the tab switch specifically warning against
   "fixing" it back to `tabAbilities`.

**Verification**: Juggernaut USE probe passed with no warning; Warlock +
Battle Master ran **12 passed / 4 skipped**, matching the trusted `f68edacb`
baseline exactly, with no `[skillRoll]` warnings in either.

**Lesson**: a code comment is not evidence. The wrong tab survived because the
comment explaining it read as authoritative; the fix took minutes once the
markup was actually checked.

---

## CS-BUG-030 — the USE probe's attack-roll check silently degrades to a no-op

**Status**: **RESOLVED** — harness fix + spec pre-equip, landed together.
Same anti-pattern as CS-BUG-029, found while verifying its fix.

**Symptom**: runs log lines like

```
[usage probe] attack name /longsword|greatsword|.../i not found; rendered=["Talons Natural","Unarmed Strike"]
[usage probe] attack name /dagger|crossbow|quarterstaff/i not found; rendered=["Unarmed Strike","Devastating Strike Natural"]
```

and still report the test as **passed** (`characterSpecFactory.ts:389-394`
logs and continues, rationalised as "the preset might have renamed the
weapon").

**Why it matters**: when this fires, the spec's attack-roll verification does
not run at all. Observed on `tgtt-battle-master-fighter` — a spec whose entire
subject is *weapon* maneuvers — where no weapon attack was ever rolled.

**Root cause is NOT a rename.** The characters have no *equipped* weapon. The
suite already knew this: ~13 specs carry the skipReason *"TGTT preset
deliberately ships unarmed; see Phase 15 P4 for pre-equip plan"* on their
matrix `rollAttack` checks. The matrix opted out **explicitly**; the USE probe
opted out **silently**.

**Measured scope**: **17 dead probes across 16 specs** (`tgtt-hunter-zodiac-centaur`
declares two characters) — every spec except 8. The earlier "24 specs" figure
came from a static "no weapon in `midTierLoadout`" scan and the "13" figure was
measured before CS-BUG-031 was fixed, while 4 specs still died at creation and
never reached their probe. 13 + 4 = 17.

**Three defects, all required to fix it:**

1. **The probe degraded silently** (`characterSpecFactory.ts`) — a declared
   `usage.attackName` that matched nothing logged and passed. Now a hard
   failure, with `usage.attackNameOptional` as the documented opt-out. The same
   degrade existed in the multiclass leg probe (`runLegUsageProbe`) and was
   fixed identically.
2. **The USE test never installed `midTierLoadout` at all.** Only the *L5
   loadout* test did. So adding weapons to specs would not, on its own, have
   fixed anything — the probe could only ever see preset-granted gear. The USE
   test now installs the loadout after reaching its level.
3. **`addInventoryItems` silently dropped `equipped: true` for items already in
   inventory** (`comprehensiveBuildHelpers.ts`). `state.addItem()` merges into an
   existing stack and bumps only `quantity`; the requested equipped/attuned
   state is discarded. This is why two Sorcerer specs still failed after the
   first two fixes: Sorcerer starting gear *already contains a Dagger* (and a
   Light Crossbow, which matched the regex), unequipped — so "add an equipped
   Dagger" merged into the existing unequipped row and rendered no attack. The
   helper now forces the equipped/attuned state via `state.setItemEquipped()`
   after the merge.

   This one is worth remembering beyond this bug: **`equipped: true` was a
   no-op for any preset-granted item**, which is precisely what
   `InventoryItemRef.equipped` was added for.

**Fix**: all 16 specs got an explicit weapon in `midTierLoadout` matching their
declared `attackName`. The one multiclass leg that declares `attackName`
(`Ranger 6 / Druid 14 Centaur`) is marked `attackNameOptional` with a reason —
multiclass legs have no loadout hook.

**Follow-up (not done here)**: with pre-equip now working, the ~13 matrix
`rollAttack` checks skipped for "TGTT preset deliberately ships unarmed" could
be re-enabled. That needs the MEGA matrix path to install a loadout too, which
is a separate change.

---

## CS-BUG-031 — 4 comprehensive specs fail at character creation (wizard stalls on an unfilled required picker)

**Status**: **RESOLVED** — harness bug, fixed in the same commit as this update.
**Pre-existing, not a regression**: reproduced identically at `6ebe4b34`, the
pre-batch base, before any of the 11 subclass merges landed.

**Affected specs** (every test in them, not just the USE probe — `L1: creates
… via builder wizard` fails too):

- `tgtt-belly-dancer-rogue-jaknian.spec.ts`
- `tgtt-gambler-rogue-clairnian.spec.ts`
- `tgtt-trickster-rogue-goblin.spec.ts`
- `tgtt-hunter-zodiac-centaur.spec.ts`

**Symptom**: `TimeoutError: page.waitForFunction: Timeout 10000ms exceeded` at
`characterBuilder.ts:796` — the post-`finishWizard` guard that confirms the
character actually saved *and* has a class.

**This is the guard working, not a flaky gate.** Its own comment predicts this
case: the class check exists precisely because "a name-only guard also passes
when the wizard silently stalled partway (e.g. blocked by an unfilled required
picker) and never finished". The failure page snapshot confirms the wizard is
still sitting on the Rogue class step with required choices outstanding —
Skills (choose 4), Expertise (choose 2), a language, weapon mastery (choose 2),
and a `Choose 1` group containing `Expertise Training (TGTT)`.

**Not contention.** Reproduced with `PW_WORKERS=1`, single spec, on an idle
machine, at `PW_TIMEOUT_MS=180000`. Deterministic across 3 runs. Raising the
gate does **not** help (verified: scaling it changed nothing), so do not
"fix" this by widening the timeout — that would only convert a hard failure
back into the silent-stall case the guard was added to catch.

**Lead (WRONG — recorded so the reasoning error isn't repeated)**: the 4
failures are 3 Rogues + 1 Ranger, and pass-by-comparison
builds (`tgtt-bastion-paladin-bugbear`, `tgtt-chained-fury-barbarian-minotaur`)
are classes *without* level-1 Expertise. The harness does handle Expertise
(`characterBuilder.ts:735` → `selectFirstAvailableExpertise(4)`, commented for
"Rogue / Bard / TGTT-Ranger"), so the gap is narrower than "unsupported".
Prime suspect is the separate `Choose 1` feature group
(`Expertise Training (TGTT)`), which is a *feature choice*, not one of the
expertise skill checkboxes `selectFirstAvailableExpertise` ticks.

**Actual root cause**: the *language* picker, not Expertise at all. The
blocking toast is `"Please select 1 languages from Thieves' Cant."`, preceded
by repeated `"You can only choose 1 options."`.

The product migrated the class-feature language chooser to the same grouped
**checkbox-pill grid** used by the race / background language choosers
(`charactersheet-builder.js:~5542` Thieves' Cant, `~5590` Forked Tongue), and
the harness helper was never updated. `selectAllClassFeatureLanguages()` still
only understood a `<select>` — so it grabbed the picker's **source-filter
`<select>`**, set it to an arbitrary source (which *hides* most language pills,
marking them `--hidden`), and never ticked a language. The live counter stayed
`Selected: 0/1` and the Class step refused to advance.

Markup contract the helper must honour:

| Selector | Role |
|---|---|
| `.charsheet__builder-class-lang-selection` | container (one per language choice) |
| `.charsheet__builder-lang-source-filter` | source filter `<select>` — **never touch it**; setting it makes the picker unfillable |
| `.charsheet__builder-lang-pill` | label wrapping the checkbox; `--hidden` when filtered out, `--disabled` at max |
| `Selected: X/N` text | the product's own live counter — drive off this |

**Fix**: rewrote `selectAllClassFeatureLanguages()` (`BuilderWizardPage.ts`) to
iterate every `.charsheet__builder-class-lang-selection`, parse the live
`Selected: X/N` counter, and tick visible/enabled pill checkboxes until the
requirement is met, re-reading the counter after each tick. A `<select>`
fallback remains for any legacy chooser, explicitly excluding the source
filter.

**Why it went unnoticed**: these specs were last touched on 2026-05-17
("e2e tests upgrades"), and that change re-verified only **one** of the seven
upgraded specs (`bastion-paladin`, per the coverage note above). The other six
were never run. Suite-wide green was therefore never established for them.

Compounding it, `clickNext` (`BuilderWizardPage.ts:101`) clicks and waits 500 ms
**without verifying the wizard advanced**. A blocked step silently stays put,
every later step no-ops on absent selectors, and the failure only surfaces
10 s later at a guard far from the cause.

**Diagnostic technique that cracked it** (reusable): a throwaway spec that
monkey-patches `BuilderWizardPage.prototype.clickNext` to log
`charSheet._builder._currentStep` before/after each click, and wraps
`JqueryUtil.doToast` to capture validation messages. Product validation lives in
`_validateCurrentStep()` (`charactersheet-builder.js:372+`); case 3 = Class, each
gate emitting a distinct toast.

**Verification**: all four specs plus the `tgtt-battle-master-fighter` neighbour
at `PW_WORKERS=1` → **36 passed / 13 skipped / 0 failed**. (Neighbour run per the
shared-harness rule: `BuilderWizardPage.ts` is used by every spec.)

**Impact before fix**: 4 of 25 comprehensive specs contributed no coverage at
all.

**Do NOT** "fix" a recurrence by widening the `characterBuilder.ts:796` guard —
that guard is what surfaced this bug; widening it restores the silent stall.

---

## CS-BUG-032 — two signature toggles produce no derived effect at L5

**Status**: RESOLVED (`parseEffectsFromDescription` / `_effectMatchesType` /
`resolveFeatureRef` / `_buildAbilityActivationInfo` / rage `detectPatterns` /
`probeToggleDelta` / both spec patterns).

**Filed as an either/or — "spec authoring OR product gap". It was neither.**
Separating the two causes uncovered **seven distinct defects**, five of them
real product bugs with a blast radius far wider than these two specs. The two
originally-suspected features (Sentry's Lingering Aura, Pantomime) genuinely
are target/ally-facing, so `changed: false` was correct behaviour for them —
but investigating *why* is what exposed everything below.

### 1. `advantage on …` matched `disadvantage on …` (most severe)

`advantage on attack rolls` is a literal **substring** of `disadvantage on
attack rolls`. All **26** `advantage on …` patterns in
`parseEffectsFromDescription` were affected, so any feature describing a debuff
it inflicts on an **enemy** granted the *player* the corresponding buff. The
Jester's Pantomime ("the creature … has disadvantage on attack rolls") handed
the Bard `{type: "advantage", target: "attack"}`.

Fixed with a `(?<!dis)` negative lookbehind on every one. Regression case:
`"advantage on Dexterity saving throws and creatures have disadvantage on
attack rolls against you"` must yield `save:dex` **only**.

### 2. A bare category target did not match its subtypes

`_effectMatchesType` required an exact target string, so an effect targeting
`check` did not match a query for `check:str`. Three roll-time consumers and
`_getConditionalActiveStateModifiersForType` already honoured the bare
category, so the vocabulary was being interpreted inconsistently.

Beyond the toggles: a state granting "advantage on saving throws" was
**silently invisible to the concentration check**, which asks
`getAdvantageState("save:con")`.

### 3. "tragedies" classified a Bard feature as Barbarian Rage

`ACTIVE_STATE_TYPES.rage.detectPatterns` contained the unanchored
`you can.*rage`, tested against the **whole rendered description** — which
bleeds in adjacent flavour sidebars. The XPHB Bard's "A Bard's Repertoire"
sidebar mentions **trage**dies, so the passive *Jack of All Trades* was
detected as Rage, handing a Bard b/p/s resistance, STR advantage and rage
damage. Fixed with word boundaries (`\brage\b`), which still correctly
rejects "enrage".

### 4. `refOptionalfeature` options resolved to empty stubs

`resolveFeatureRef` branched only on `classFeature` / `subclassFeature`.
Options declared as `refOptionalfeature` fell through to `null`, and
`_fulfillSubfeatureChoice` then added `{name, source, entries: []}` — an
ability with **no text**, therefore no parsed effects. `_applyFeatureOptionsForLevel`
only iterates *selected* options, so these were genuinely picked abilities
rendering blank, not leaked UI noise. Fixed by threading an optional-feature
catalog through `setClassFeatureCatalog` (third parameter) and adding a
resolver branch.

### 5. Parsed duration was discarded

`_buildAbilityActivationInfo` dropped the duration `analyzeToggleability`
had already parsed, so every timed self-buff was stored as "Instant".

### 6. Harness — `probeToggleDelta` had no advantage dimension

It snapshotted AC/DC/resistances/speed/attacks/damage. An ability whose entire
effect is an advantage flag therefore always read as "no effect". Now also
snapshots `getAdvantageState` for `attack`, `check:str`, `check:dex`,
`save:con`.

### 7. Harness — the "no toggle found" skip was silent

It reported only the pattern that failed to match, never what *was* toggleable,
which is precisely how a mis-authored pattern stays indistinguishable from a
genuinely toggle-less class. It now prints the toggleable rows it saw.

That immediately paid for itself: the Bastion spec had been retargeted to
`/undaunted/i` on the strength of a **spawner-built** character, but `Undaunted`
is one of **fourteen** L3 *Specialty* options, so a wizard-built character
usually does not have it — the probe was silently skipping. Both specs now
target a guaranteed toggle.

### Verification

24 Jest tests in `CharacterSheetFeatureTextEffects.test.js`, **proven to fail
16/24** with `charactersheet-state.js` reverted (the 8 survivors are the
intended no-op controls). Full Jest 425 suites / 12,705 tests. E2E: Bastion
6 passed, Jester 6 passed, Juggernaut (Rage blast-radius neighbour) 6 passed.

### Lessons

- **Do not trust your own bug report's suggested fix.** This one framed the
  question as a binary and the answer was outside both options.
- **A substring relationship between an antonym pair is a systematic hazard**,
  not a one-off typo — audit every sibling pattern, not just the failing one.
- **Unanchored `detectPatterns` are tested against text you did not write.**
  Rendered descriptions include neighbouring sidebars.
- **Measure, do not infer.** The "tragedies" cause was unguessable; every root
  cause here came from dumping real in-browser state.

---

## CS-BUG-033 — PHB Cleric Channel Divinity pool stays at two uses after level 18

**Status**: RESOLVED.

**Affected**: PHB 2014 Clerics at levels 18-20, reproduced by
`tgtt-tempest-cleric.spec.ts`. The XPHB Paladin pool (3 uses at level 11) had
the identical defect.

**Symptom**: the character reaches Cleric 20 and
`getFeatureCalculations().channelDivinityUses` correctly returns `3`, but the
player-facing `Channel Divinity` resource still has `max: 2`. The PHB feature
text grants three uses beginning at Cleric 18.

**Repro**:

```bash
RUN_MEGA=1 RUN_MATRIX=1 PW_PORT=8081 PW_TIMEOUT_MS=180000 PW_WORKERS=1 \
  npx playwright test test/e2e/specs/tgtt-tempest-cleric.spec.ts --reporter=line
```

**Root cause — three separate defects.** The filed "suspected root cause" (no
re-scaling on level-up) was real but was *not* what the E2E run was hitting:

1. **State (`charactersheet-state.js`)** — `addFeature` parses the use count out
   of the feature text at grant-time ("twice") and never re-scales it. Added
   `_ensureChannelDivinityUses()`, called from `getResources()` alongside the
   existing `_ensureBattleMasterSuperiorityDice` / `_ensureShadowKnightResources`
   reconcilers. It derives the maximum from class level directly (never from
   `getFeatureCalculations()`, which would recurse back through `getResources()`),
   only ever *raises* the maximum, takes the largest contribution across classes
   sharing the pool, and keeps the owning feature's own `uses` in step — rest
   restoration reads the feature, so a stale feature restores only 2 of 3.
   Progression lives in `_getChannelDivinityUsesForClass`, covering Cleric
   (1/2/3 at 2/6/18) and Paladin (XPHB 2/3 at 3/11; classic 1 per rest).

2. **Rendering (`getGenericPoolResources`)** — *the actual cause of the
   player-facing staleness.* The Overview Resources panel read
   `this._data.resources` **directly**, bypassing `getResources()` and therefore
   every reconciler. The pool stayed visibly stale until some other surface
   happened to reconcile it, which is why the matrix test (which long-rests
   first) saw `max: 3` while the milestone test, asserting immediately after
   level-up, saw `max: 2`. It now sources from `getResources()`, so Superiority
   Dice and the Shadow Knight pools benefit identically.

3. **Harness** — see CS-BUG-034; the `shortRestRestores` probe could never pass.

**Verification**: new `CharacterSheetChannelDivinityScaling.test.js` (17 tests,
asserting the *resource*, not `getFeatureCalculations()` — the pre-existing
Cleric suite only checked the calculation, which is exactly why this went
unnoticed). Confirmed genuine by disabling the reconciler and watching 7 of them
fail while the negative controls stayed green. Browser-verified at L17/18/20
(2/2, 3/3, 3/3). Tempest spec now passes 8/8 with `RUN_MEGA` **and**
`RUN_MATRIX`, with both previously-waived assertions re-enabled. Light Domain
Cleric and Oath of Devotion Paladin matrices pass.

---

## CS-BUG-034 — rest/spend effect probes called state methods that do not exist

**Status**: RESOLVED.

**Affected**: the `shortRestRestores` / `longRestRestores` `EffectCheck` and the
`featuresMatrix` `restoreOn` restoration probe, in
`test/e2e/utils/comprehensiveBuildHelpers.ts`. 27 specs declare one or both.

**Symptom**: the probes called `cs._state.shortRest?.()`, `cs._state.longRest?.()`
and `cs._state.spendResource?.(name, n)`. None of those methods exist — the real
API is `onShortRest()` / `onLongRest()` / `useResourceCharge()`. Because every
call used optional-call syntax, the mismatch was swallowed silently:

- the spend no-opped, so the probe fell into its own "API absent" soft skip and
  passed without asserting anything; and
- where a spend did land, the rest no-opped, so the check could never pass and
  the resource looked permanently unrestorable.

This is why CS-BUG-033 first surfaced as `expected short rest to restore
"Channel Divinity" to ≥3, got 2/3` — the rest never happened.

**Fix**: both probes now drive the page object (`charSheet.useResourceByName`,
`charSheet.triggerShortRest`, `charSheet.triggerLongRest`), which is what the
already-working `usage.shortRestRestores` path in `characterSpecFactory.ts` uses.

**Note for future work**: these probes only execute under `RUN_MEGA` /
`RUN_MATRIX`. A default 6-passed/2-skipped run does not exercise them, so this
class of defect cannot be caught without the gated selections.

---

## CS-BUG-035 — Battle Master feature matrix fails at L11

**Status**: RESOLVED (spec authoring in `tgtt-battle-master-fighter.spec.ts`).
Both failures were expectation bugs; the product was correct in both cases.

### 1. Growing pools asserted with a fixed max

The matrix re-evaluates **every** earlier entry at each later checkpoint
(3, 5, 11, 17, 20). A pool that grows with level therefore makes its own
earlier entry fail: Superiority Dice go 4 -> 5 (L7) -> 6 (L15), so the L3
entry's `resourceMax: 4` was stale from L11 onward.

`FeatureCheck.untilLevel` exists for exactly this, and its own documentation
uses Action Surge as the worked example. Each tier now gets its own entry with
an exact max, rather than a loosened `[min, max]` range:

```ts
{level: 3,  name: /superiority dice/i, kind: "resource", untilLevel: 6,  resourceMax: 4, ...},
{level: 7,  name: /superiority dice/i, kind: "resource", untilLevel: 14, resourceMax: 5},
{level: 15, name: /superiority dice/i, kind: "resource", resourceMax: 6},
```

**Fixing this exposed a second, identical failure that had been masked** by the
run aborting at L11 first: Action Surge goes 1 -> 2 uses at Fighter 17. Same
treatment.

### 2. `Know Your Enemy` is not a resource row, by design

XPHB Know Your Enemy is a 1/long-rest **feature use** with a Superiority-Die
restore. `getGenericPoolResources()` deliberately excludes any resource whose
linked feature already renders as an ability row with a Use button, so it does
not — and should not — appear as a resource row. `kind: "resource"` was simply
the wrong probe.

Re-declared as `kind: "passive"` with a
`{kind: "longRestRestoresFeatureUses", feature: "Know Your Enemy"}` effect,
which asserts strictly **more** than the old resource probe: spend a use, take
a long rest, verify it came back.

### Stale `CS-BUG-018` skips

CS-BUG-018 is Fixed/superseded, but ~15 entries across 9 specs still carry
`skip: true, skipReason: "CS-BUG-018"`, leaving core resource pools (Rage,
Sorcery Points, Focus Points) unasserted. The Astral Self Monk's **Focus
Points** was un-skipped here (it powers every Astral Self form, so it is in
scope for the "every ability has an actual effect" bar) and now asserts all
five tiers. The remaining stale skips are in specs outside that scope and are
tracked as follow-up — un-skipping each requires the same `untilLevel` tiering.

**Verification**: Battle Master matrix 1 passed; full Battle Master with
`RUN_MEGA=1` 7 passed / 1 gated skip; Astral Self matrix 1 passed.

### Lesson

**Fixing the first failure in a grouped assertion reveals the ones it was
masking.** The matrix throws on the first checkpoint with errors, so an early
stale expectation hides every later one. Budget for a second and third round
rather than treating the first green run as completion.

---

## CS-BUG-036 — Sun Shield light ranges are dead calculation metadata

**Status**: RESOLVED.

**Affected**: Way of the Sun Soul Monk (**Sun Shield**, L17) and Light Domain
Cleric (**Corona of Light**, L6) — both shed light in their source text.

**Symptom**: both features correctly activated an active state and exposed
their other mechanics, but their light radii existed only on
`getFeatureCalculations()` (`sunShieldBrightLightRange` /
`sunShieldDimLightRange`, and Corona's equivalent). No renderer and no state
consumer read either value, so activating them produced no observable light on
the sheet — a direct violation of the "every ability has an actual effect" bar.

**Root cause**: the active-state effect vocabulary had no way to express
emitted light at all. There were 40-plus effect types (`sense`, `resistance`,
`setSpeed`, ...) but nothing for light, so the ranges had nowhere to live
except as inert calculation metadata. Note this is the opposite of the usual
failure: the calculations were always *correct*, which is precisely why
asserting them (as the pre-existing tests did) could never catch it.

**Fix**:
1. Added a generic `{type: "light", brightRange, dimRange}` active-state
   effect. Ranges are TOTAL radii, matching both the source-book phrasing
   ("bright light for 30 feet and dim light for another 30 feet" ->
   `{brightRange: 30, dimRange: 60}`) and the existing calculation values.
2. Added `getEmittedLight()`, which aggregates every active `light` effect.
   Light does **not** stack, so the brightest single radius wins per band;
   `dimRange` is floored at `brightRange` so a malformed effect cannot render
   a dim radius inside its own bright one.
3. Rendered it on three surfaces: the Overview **Senses** panel (a new
   "Sheds light" row — it is the other half of "what can be seen", and unlike
   a sense it tells the player what they are giving away), the inline
   active-state row label, and `summarizeEffects()`.
4. Declared the effect on `sunShield` (30/60) and `coronaOfLight` (60/90).

Any future feature, spell effect or item that emits light now surfaces on all
three surfaces by declaring the effect alone — no per-feature rendering code.

**Not covered**: Zodiac Form also sheds light (`zodiacFormBrightLight`), but it
is an `isGeneric: true` state whose `customEffects` *replace* the base effects
at activation, so it needs the `_getSupplementalActiveStateEffects()` hook
rather than a base-effect declaration. Left alone deliberately — it is outside
the subclass batch and the change is not mechanical.

**Regression pins**: `test/jest/charactersheet/CharacterSheetEmittedLight.test.js`
(11 tests, asserting the *aggregator*, not the calculations; verified to fail
8/11 with the two declarations removed, the 3 survivors being the intended
no-op controls) and the now-unskipped `activeStateLight` probe in
`tgtt-sun-soul-monk.spec.ts`.

---

## CS-BUG-050 — every prose-parsed resistance / immunity / vulnerability on an active state was silently inert

**Status**: FIXED (Oath of the Crown Paladin batch)

**Symptom**: activating a state whose damage defences came from its own
description (rather than from a curated `effects` array) changed nothing.
`getResistances()`, `getImmunities()`, `getVulnerabilities()` and
`getConditionImmunities()` all returned the same values before and after
activation.

**Root cause**: two vocabularies for the same idea. The curated
`SPELL_BUFF_REGISTRY` form is `{type: "resistance", damageType: "fire"}`, which
is normalised to `target: "damage:fire"` at registration time, and the readers
(`_getResistancesFromStates` et al.) filtered on
`e.target?.startsWith("damage:")`. But `parseEffectsFromDescription` emits the
**bare** form — `{type: "resistance", target: "fire"}`. Every prose-parsed
defence therefore failed the filter and was dropped.

**Fix**: a single generic normaliser, `_getDamageDefenceFromStates(effectType,
conditional)`, that all four readers delegate to. It accepts both the
`damage:<type>` and the bare form, resolving the latter through a
`static DAMAGE_TYPES` whitelist so that non-damage targets that share the flat
shape (`"ac"`, `"speed:walk"`, `"save:wis"`) can never be mistaken for a damage
type. New code should still emit `damage:<type>`; this makes the reader
tolerant rather than blessing the bare form.

**Regression pins**: `CharacterSheetCrownPaladin.test.js` §CS-BUG-050 and
§Exalted Champion. Verified to fail with the bare-form branch reverted.

---

## CS-BUG-051 — a subclass "Channel Divinity" umbrella minted a phantom, resource-less second ability row

**Status**: FIXED (Oath of the Crown Paladin batch)

**Symptom**: a Crown Paladin at L3 showed **two** "Channel Divinity" entries in
the activatable list — the real class feature carrying the use pool, and a
second one from the oath that spent nothing and did nothing.

**Root cause**: many subclasses model their Channel Divinity options as an
umbrella feature whose `entries` are one line of prose plus N
`refSubclassFeature` pointers. `detectActivatableFeature` flattened those
entries to text, saw activation-looking prose, and built an ability row for the
wrapper itself — even though the wrapper has no `uses` of its own and every
option it points at is already surfaced separately.

**Fix**: `static isReferenceWrapperFeature(feature)` — true when a feature has
at least one `ref*` entry, no other structured content, and no `uses` of its
own — and an early `return null` for it in `detectActivatableFeature`. Detected
**structurally**, never by name, so it covers every oath, domain and patron
that uses the same shape.

**Regression pins**: `CharacterSheetCrownPaladin.test.js` §CS-BUG-051 (7 tests).
Note the fixture is the umbrella **as the sheet renders it** — with the referenced
options expanded inline — because a fixture carrying only the bare `entries` passes
with the guard removed and proves nothing. Verified to fail with the guard disabled.

---

## CS-BUG-052 — text-parsed conditional modifiers never reached the per-roll opt-in picker

**Status**: FIXED (Oath of the Crown Paladin batch)

**Symptom**: Unyielding Spirit ("you have advantage on saving throws to avoid
becoming paralyzed or stunned") registered modifiers but they never appeared in
`aggregateModifiers("save:con").conditionalsAvailable`, so the roll-time
picker never offered them and the advantage could not be taken at all.

**Root cause**: two independent defects on the same path.
1. `_processFeatureModifiers`'s idempotency guard keyed on
   `type|target|value|source` and ignored `conditional`, so a feature that
   grants the *same* advantage under two *different* conditions collapsed into
   one modifier — Unyielding Spirit lost "stunned" entirely.
2. `getModifiersForType` skipped every `!mod.enabled` modifier, but
   conditionals are deliberately registered with `enabled: false` (they must
   not auto-apply). Text-parsed conditionals were therefore double-gated into
   invisibility: off by design, then dropped by the reader.

**Fix**: (1) `conditional` is part of the dedup identity key. (2) the reader
lets disabled-but-conditional modifiers through
(`if (!mod.enabled && !mod.conditional) return;`), preserving the Modifiers-UI
"off" display semantics for genuinely disabled entries.

Also generalised the `FeatureModifierParser` save-advantage patterns while
here: a new condition-gated matcher understands "to avoid/resist/end/prevent
being/becoming X" and "against being/becoming X" over a 16-condition
vocabulary and multi-condition lists, emitting one conditional `save:all`
modifier per condition. Every `advantage on …` literal on that path carries the
mandatory `(?<!dis)` lookbehind so "disadvantage on …" can never be inverted
into a buff.

**Regression pins**: `CharacterSheetCrownPaladin.test.js` §Unyielding Spirit
(8 tests, including the `disadvantage` inversion control). Both halves verified
independently — reverting the dedup key fails 3, reverting the reader fails 2.

---

## CS-BUG-053 — "ability"-classified activatables could never roll anything

**Status**: FIXED (Oath of the Crown Paladin batch)

**Symptom**: Champion Challenge rendered a Use button that spent Channel
Divinity but never prompted the Wisdom save it exists to force; Turn the Tide
spent a use and healed nothing. The prose was on screen; the mechanic was not.

**Root cause**: `detectActivatableFeature` has two nearby return sites. The
`"combat"` / `"reaction"` classification path calls
`_parseCombatActionEffects` and returns the result as `combatActionEffects`.
The `"ability"` path — `_buildAbilityActivationInfo`, which handles **every**
Channel Divinity option, every Invoke Hell option, and every other limited-use
instant — did not. The roll surfaces read `combatActionEffects`, so for that
whole family of features there was nothing to roll.

**Fix**: `_buildAbilityActivationInfo` now parses and returns
`combatActionEffects` like its sibling. One line; it un-breaks an entire
feature family rather than one subclass.

Two supporting generic changes landed with it:
- `_parseCombatActionEffects` learned the "regains hit points equal to NdM +
  your <Ability> modifier (minimum of K)" shape, emitting `abilityMod` and
  `minimum`.
- Because that parser is **static** (no character context), a save it finds
  carries `dc: null` and a heal carries a symbolic `abilityMod`. Previously the
  action modal hard-fell-back to **DC 10** for any such save. New
  `_resolveCombatActionEffects(effects, feature)` in `charactersheet-combat.js`
  resolves both against the live character — the DC via the new
  `state.getFeatureSaveDc(feature)` (prefers the owning class's spell save DC,
  falls back to the global one, else null rather than a bogus number) and the
  ability modifier folded into the formula, idempotently. All three call sites
  (combat-tab enrichment, roll modal, dice roller) go through it.

**Regression pins**: `CharacterSheetCrownPaladin.test.js` §CS-BUG-053, which goes
through `detectActivatableFeature` on a feature shaped as the sheet actually grants
it (`consumes: {name: "Channel Divinity"}`, no `uses` of its own — measured on a
live build), not through the parser directly; plus the `combatAction` probes in
`tgtt-crown-paladin.spec.ts`. Verified to fail with the fix reverted.

---

## CS-BUG-054 — the 2014 Paladin's Channel Divinity was unlimited

**Status**: FIXED (Oath of the Crown Paladin batch)

**Symptom**: no "Channel Divinity" resource appeared in `getResources()` for a
2014 (PHB) Paladin at any level, and every oath's Channel Divinity options
could be used an unbounded number of times.

**Root cause**: the use pool was minted opportunistically by `addFeature`'s
prose parse. The 2024 Paladin's feature text names a count ("you can use it
twice"), so it worked; the **2014** Paladin's text names none — it only says
"You must then finish a short or long rest to use your Channel Divinity again"
— so nothing was created, and the sibling of CS-BUG-033 went unnoticed because
that fix only addressed *scaling* of an already-existing pool.

**Fix**: `_ensureChannelDivinityUses` (called from `getResources()`) now
**creates** the resource and the backing `feature.uses` when the class table
says the character should have uses but no pool exists, instead of only
reconciling the max of one that already exists. `_getChannelDivinityUsesForClass`
remains the single source of truth for the count, so this stays consistent with
CS-BUG-033 and the `CharacterSheetChannelDivinityScaling` suite.

**Regression pins**: `CharacterSheetCrownPaladin.test.js` §CS-BUG-054 (7 tests,
including a guard on the bug's premise — that the prose alone mints nothing — and a
cross-check that the 2024 Paladin still scales 2 → 3); the `kind: "resource"` matrix
row and the USE probe's `shortRestRestores` in `tgtt-crown-paladin.spec.ts`.
Verified to fail with the creation block reverted.

---

## CS-BUG-055 — `FeatureUsesParser` read "N times your <class> level" as a use count

**Status**: Fixed.
**Surfaced by**: College of Creation Bard implementation — a spawned
`bard/creation/14/gnome` showed `Performance of Creation` at **20/20 uses**.

**Root cause**: `FeatureUsesParser.parseUses`
(`js/charactersheet/charactersheet-state.js`) matched a leading
`(\d+)\s*(?:times?|uses?)` anywhere in the feature text. Performance of
Creation's description contains *"a nonmagical item … worth no more than
20 times your bard level in gp"*, so "20 times" was harvested as a use
count. Any feature whose text contains an `N times <noun>` **multiplier**
was affected, not just this subclass.

**Fix**: the pattern now carries a negative lookahead for the nouns that
mark a multiplier:

```js
/(\d+)\s*(?:times?|uses?)\b(?!\s+(?:your|the|a|an|its|his|her|their|that)\b)/
```

The `\b` after the alternation is **load-bearing**. Without it the regex
engine escapes the lookahead by backtracking `times` → `time`, leaving the
`s` to break `\s+`, and the bug silently returns. A regression test in
`test/jest/charactersheet/CharacterSheetCreationBard.test.js` (PART 1) was
verified to fail with `Received: 20` before the `\b` was added.

With the guard in place the text falls through to the `\bonce\b` pattern
and yields the correct 1 use per long rest.

---

## CS-BUG-056 — E2E builds put an 8 in every caster's spellcasting ability

**Status**: Fixed (opt-in).
**Surfaced by**: `tgtt-creation-bard.spec.ts` — `moteOfPotentialDc` came
back as **9** (8 + prof 2 + CHA mod −1), because
`BuilderWizardPage.assignStandardArrayDefaults()` hard-coded
STR 15 / DEX 14 / CON 13 / INT 12 / WIS 10 / **CHA 8** for every build in
the suite. Every spellcaster spec was therefore exercising a dump-stat
caster, and any probe asserting a realistic DC/mod floor had to be either
skipped or loosened into meaninglessness.

**Fix**: `assignStandardArrayDefaults(priority?)` now accepts an ability
order (best score first) and `CharacterPreset.abilityPriority` threads it
through `createCharacterViaWizard`. Omitting it preserves the historical
STR-first order byte-for-byte, so existing presets are unaffected —
verified by re-running `tgtt-jester-bard-dendulra.spec.ts` after the
change. `PRESET_FULL_CREATION_BARD_CHANGELING` sets
`["cha", "dex", "con", "wis", "int", "str"]`.

**Follow-up (not done here)**: the other caster presets
(Bladesinger, Chronurgy, Surrealism, Time/Lust Domain, Heroic Soul,
Horror Warlock, Jester) would all benefit from the same one-line
addition, which would also let several `CS-BUG-016`-skipped
`spellSaveDc` / `cantripCount` probes be re-enabled. Deliberately left
out of this change so the blast radius stays confined to one spec.

---

## CS-BUG-086 — active-state bonuses targeting `skill:<name>` were silently discarded

**Status**: RESOLVED (this branch).

**Affected**: every active state whose effects use the ability-agnostic
`skill:<name>` / `skill:all` bonus vocabulary. The live victim found in-tree
is the **buff registry's Pass Without Trace**, which emits
`{type: "bonus", target: "skill:stealth", value: 10}` as a `selfEffects`
entry (`charactersheet-state.js` ~:55083). `_applyBuffFromRegistry`
(`charactersheet.js` :8178-8201) turns that into `customEffects` on a
`custom` active state, so it reached `getSkillBonusFromStates()` — which
threw it away.

**Symptom**: applying Pass Without Trace moved the displayed Stealth
modifier by **0** instead of **+10**. Because `_rollSkillCheck` goes through
`getSkillMod()`, the roll total was wrong too, not just the display.

**Root cause**: `getSkillBonusFromStates(skill, ability)` only ever matched
the *ability-keyed* `check:` hierarchy — `check:<ability>:<skill>`,
`check:<ability>`, `check`. The `skill:` vocabulary is used freely
everywhere else in the effect system (named modifiers, calculation-based
effects, `_effectMatchesType`), so a state author had no way to know one
aggregator spoke a narrower dialect. Nothing warned; the effect just
evaporated.

**Fix**: `getSkillBonusFromStates()` now additionally matches a
case/whitespace-normalised `skill:<skillName>` and `skill:all`. These are
deliberately **ability-agnostic**: a `skill:stealth` bonus survives an
ability swap on the skill, which is the whole point of the vocabulary.

**Regression pin**: `test/jest/charactersheet/CharacterSheetSteelHawk.test.js`
→ `CS-BUG-086: active-state bonuses targeting skill:<name>` (5 tests:
Pass Without Trace's +10 reaches the modifier, `skill:all` fans out,
scoping does not leak to other skills, survives an ability swap, drops on
deactivation). **Falsified**: reverting only the `isSkillTarget` branch
turns **5** of 13142 red.

---

## CS-BUG-087 — the two advantage aggregators disagreed about hierarchical attack targets

**Status**: RESOLVED (this branch).

**Affected**: any active state granting advantage on a *category* of attack
(`target: "attack:melee"`, `"attack:ranged"`, `"attack"`) when queried with
a more specific roll type (`"attack:melee:str"`).

**Symptom**: `hasAdvantageFromStates("attack:melee:str")` returned `true`
(so the actual roll made by `_rollAttack` DID get advantage) while
`getAdvantageState("attack:melee:str").advantage` returned `false`. The
roll and the badge that explains the roll disagreed.

**Root cause**: `hasAdvantageFromStates()` has an explicit attack-prefix
branch:

```js
if (e.target.startsWith("attack") && rollType.startsWith("attack")) {
    if (rollType.startsWith(e.target)) return true;
    if (e.target.startsWith(rollType)) return true;
}
```

`_effectMatchesType()` — which backs `getAdvantageState()` and
`_getConditionalActiveStateModifiersForType()` — had no equivalent. It
handled `check:` → `skill:` category matching and exact matches only, so
`("attack:melee", "attack:melee:str")` fell through to `false`.

**Fix**: `_effectMatchesType()` gained the same hierarchical attack branch,
segment-anchored (`type.startsWith(`${effectTarget}:`)`) so `attack:melee`
can never accidentally match a hypothetical `attack:meleeSomething`.

**Not a Steel Hawk bug**: Launch's momentum state exposed it, but the
inconsistency is generic and predates this branch.

**Regression pin**:
`test/jest/charactersheet/CharacterSheetSteelHawk.test.js` → *"grants
ADVANTAGE on melee attacks while armed — on BOTH aggregators"*, which
asserts both functions agree AND that a ranged attack still gets nothing.
**Falsified**: removing only the attack branch turns **1** of 13142 red.

---

## CS-BUG-085 — every active state that GRANTS a non-walk movement type was silently zeroed

**Status**: RESOLVED.

**Affected**: any active state granting a fly / swim / climb / burrow speed —
the curated `unearthlyCountenance` (Daemonologist Wizard L10, "60-foot flying
speed") and, far more broadly, **everything `parseEffectsFromDescription`
produces** from "you gain a flying speed of 60 feet" and its swim/climb
equivalents (`charactersheet-state.js` ~:46016/46022/46028).

**Symptom**: `getSpeed("fly")` returned **0** with the state active. On a
Daemonologist Wizard L10 with Unearthly Countenance toggled on, the sheet showed
no flying speed at all.

**Root cause** — the same reader/writer vocabulary drift as CS-BUG-050, in a
different pipeline. `getSpeed()` guards non-walk speeds behind "the character
must already have this movement type":

```js
if (type !== "walk" && base === 0) return 0;
```

That guard is correct for a flat `+10 speed` — it must not conjure a climb speed
for a character who has none. But a state that **grants** the movement type
outright emits `{type: "bonus", target: "speed:fly", value: 60}`, which lands in
the `bonus` term, not `base`. The guard fired first and returned 0, discarding a
`bonus` that `getSpeedBonusFromStates()` had already computed correctly.

The read loop immediately above it only recognised the *other* vocabulary,
`{type: "flySpeed"}`, which is what the Fly spell emits — so spell-granted flight
worked and state-granted flight did not.

**Second defect, same site**: the parser emits the literal string `"walking"` for
"a flying speed equal to your walking speed". `getSpeedBonusFromStates()` did
`bonus += e.value || 0`, so that string-concatenated (`0 + "walking"` →
`"0walking"`) and the caller's `Math.floor` turned the whole speed into **NaN** —
the same symbolic-token class as CS-BUG-038.

**Fix**: new `_getGrantedSpeedFromStates(type)` reads only **type-specific**
targets (`speed:fly`, never the generic `speed`), so the guard becomes
`base === 0 && _getGrantedSpeedFromStates(type) <= 0`. The flat "+10 speed"
protection is preserved by construction. `getSpeedBonusFromStates()` now resolves
`"walking"` to `getWalkSpeed()` and coerces with `Number(...)`.

**Why it survived this long**: every pre-existing test seeded the base speed
first — `CharacterSheetActiveStateEngine.test.js` did `state.setSpeed("fly", 60)`
before adding the bonus — so none of them ever crossed the `base === 0` guard.
The E2E probe that should have caught it, `tgtt-daemonologist-wizard-dwarf.spec.ts`,
used `{kind: "togglePlusSpeed", type: "fly", delta: 60}`, and `togglePlusSpeed`
**silently returned for every non-walk type**. It had been green since batch 1
while asserting nothing.

**Regression pin — falsified**: `CharacterSheetActiveStateEngine.test.js`
§CS-BUG-085, 6 tests. Reverting both halves of the fix turns **4** of them red
(granted fly, granted swim, the `"walking"` NaN case, and the prose-parsed case);
the two `PREMISE:` tests stay green by design — they guard the behaviour the fix
must *not* change (no fly speed by default, and a generic "+10 speed" still
conjures nothing).

**Harness hardening shipped alongside**: `togglePlusSpeed` now **throws** for any
non-walk type, pointing the author at `toggleGrantsSpeed` (added by the Circle of
the Sea session), so this class of dead probe cannot recur. The Daemonologist
spec was migrated to `{kind: "toggleGrantsSpeed", type: "fly", min: 60}` and now
genuinely asserts the 60 ft.

**Known latent seam left in place (measured, NOT shipped-reachable)**: after this
fix there are **two** vocabularies by which an active state can grant a movement
type, and they **add** rather than take the maximum.

- *Bonus vocabulary* — `{type: "bonus", target: "speed:fly", value: 60}`, summed
  by `getSpeedBonusFromStates()`. This is what the curated states and every
  prose-parsed grant emit, and it is the head this fix repaired.
- *Read-site vocabulary* — `{type: "flySpeed", value: N}` or
  `{type: "flySpeed", equalToWalk: true}`, resolved directly inside
  `getSpeedByType()`. This is what the Fly spell and Stormborn use. It never
  crossed the `base === 0` guard, which is why Stormborn was green throughout and
  did not catch the bug.

Measured on a Daemonologist Wizard 10 (walk 30): the bonus head alone gives
**60**; adding an `equalToWalk` grant on top gives **90**, not 60. By RAW two
sources each granting a flying speed should give the higher, not the sum.

Deliberately not fixed here. It is **unreachable today** — the only two live
emitters are Unearthly Countenance (Daemonologist 10) and Stormborn (Tempest
Cleric 17), which would require character level 27. Recorded rather than filed as
its own id, since it shares this pipeline and cannot currently be triggered.

> **CORRECTION (audited after the Circle of the Sea session's read-back).** This
> entry originally claimed a fix "cannot be made at the read site, because the
> `bonus` vocabulary is genuinely ambiguous — the same shape expresses both
> 'grant a 60 ft fly speed' and 'add +10 to the fly speed you already have'".
> **That is false for type-specific targets.** Enumerated, there are exactly
> **four** emitters of a `{type: "bonus", target: "speed:<fly|swim|climb|burrow>"}`
> effect, and **all four are grants**:
>
> | Emitter | Shape |
> |---|---|
> | `ACTIVE_STATE_TYPES.unearthlyCountenance` | `{target: "speed:fly", value: 60}` |
> | `parseEffectsFromDescription` fly | regex `/(?:gain\|have) (?:a )?flying speed …/i` |
> | `parseEffectsFromDescription` swim | same shape |
> | `parseEffectsFromDescription` climb | same shape |
>
> > **AMENDMENT (Wicked Witch merge).** The count above is now **five**, not
> > four: `ACTIVE_STATE_TYPES.flyMyPretty` (Wicked Witch 14) emits
> > `{target: "speed:fly", value: 60}`. The *conclusion* is unaffected — it is
> > a grant ("60-foot flying speed"), so `Math.max` remains the correct
> > combine and no discriminator is needed. Recorded because the argument
> > above rests on an enumeration, and **an enumeration is a claim with an
> > expiry date**: every new curated active state is a potential emitter, so
> > the count must be re-derived rather than cited. Re-derive with
> > `git grep -n 'target: "speed:' -- js/charactersheet/` and discard the
> > `speed:walk` hits, which are outside the guard entirely.
>
> The three parser regexes match **only** `gain`/`have a <X>ing speed` phrasing.
> They cannot match "your flying speed increases by 10", so no additive typed
> effect can be produced by this pipeline at all. The genuinely additive
> vocabulary lives elsewhere: the generic `{type: "speed", value: 10}` effect
> (walking, e.g. the artifact "Speed Increase" property) and the **named
> modifier** `speed:fly` modType, which is a different pipeline summed into
> `customModifiers.speed.fly` by `_recalculateCustomModifiers()`.
>
> So the remediation is **much cheaper than recorded**: within the *effect*
> pipeline, type-specific `speed:<type>` contributions are grants and should be
> combined with `Math.max` — against each other and against the `equalToWalk`
> read-site head — rather than summed. No parser change and no new discriminator
> field are required. `equalToWalk` is already unambiguously a grant, so once the
> effect head maxes, the read-site head can fold into it (value resolved from the
> walk speed at read time) and the pipeline returns to a single head.
>
> Two guards any such fix must keep, both already pinned by the PREMISE tests in
> `CharacterSheetActiveStateEngine.test.js`: a generic `{target: "speed"}` must
> still never conjure a movement type, and the **named-modifier** `speed:<type>`
> path must stay additive — maxing there would silently delete a player's
> hand-entered "+10 fly" custom modifier.

Verified unchanged by this fix: `getSpeedByType("fly")` agrees with
`getSpeed("fly")` on the bonus head (both **60**); Stormborn still reads **30**
= walking speed; and a generic `{target: "speed", value: 10}` still yields a
climb speed of **0** even with two fly-granting states active.

---

## CS-BUG-060 — Circle of the Sea's Wrath of the Sea was description-only, and Stormborn collided with the Tempest Cleric

**Status**: RESOLVED (Circle of the Sea Druid implementation).

**Affected**: Circle of the Sea Druid (XPHB 2024), all levels 3-20.

**Symptom**: every one of the subclass's four features rendered as text and did
nothing measurable.

- **Wrath of the Sea** produced a flat `1d10` from a level-indexed table with no
  save DC, no save ability, no push, no emanation range and no Wild Shape cost.
  The real feature is `max(1, WIS mod)`d6 Cold, a Constitution save against the
  druid's own spell save DC, and a 15-foot push of a Large-or-smaller target.
  `detectActivatableFeature()` also mis-classified it as a `wildShape`
  transformation, so activating it tried to turn the druid into a beast.
- **Aquatic Affinity** set an inert `swimSpeed: 60` calculation that no speed
  consumer read, and never widened the Emanation.
- **Stormborn** set `hasStormborn` — the *Tempest Cleric's* L17 key — which is
  wired to an unconditional `{type: "speed", speedType: "fly", equalToWalk:
  true}` emission. A Sea Druid therefore flew permanently from level 10, with or
  without the Emanation, and gained none of its three resistances.
- **Oceanic Gift** exposed an invented `oceanicGiftTargets` count and no
  placement choice or cost.

**Root cause**: the calculation block was written from the feature *names*
rather than the feature text, and reused a foreign calculation key.

**Fix**: replaced the calculation block with values derived from the XPHB text,
renamed Stormborn's key to `hasSeaStormborn`, and added a generic
`wrathOfTheSea` active state whose effects are supplied per-level and
per-placement:

- `saveDamageBurst` is a new *generic* `trigger.effectType`: the state emits
  unresolved scaling hints (`diceAbility`, `diceMinimum`, `dieSize`,
  `dcCalculation`) and `getActiveStateTrigger()` resolves them, which keeps the
  effect provider out of the `getSpeed → getActiveStateEffects` re-entrancy
  cycle.
- `equalToWalk` is now honoured on **active-state** speed effects, resolved at
  the read site in `getSpeed()` / `getSpeedByType()`.
- `placement` is now persisted on an active-state record and passed to
  `_getSupplementalActiveStateEffects`, so an ally-placed Emanation withholds
  Stormborn's benefits from the druid while keeping the druid's DC and dice.
- `_extractCondition()` learned the phrasing `while active`, without which the
  description-text modifier pipeline registered Stormborn's fly speed as an
  always-on named modifier in parallel with the (correctly gated) active state.

**Tests**: 24 mechanical assertions in
`test/jest/charactersheet/CharacterSheetDruid.test.js` (21 of which go red
against the pre-fix file) and the full matrix in
`test/e2e/specs/tgtt-sea-druid.spec.ts`.

---

## CS-BUG-061 — XPHB Wild Shape pool never scaled past two uses, and Archdruid granted an unlimited pool

**Status**: RESOLVED.

**Affected**: every 2024 (XPHB / TGTT) Druid from level 6 up — Circle of the
Sea, Stars, Zodiac, Moon, Wild Companion, and anything else fuelled by the pool.

**Symptom**: `getFeatureCalculations().wildShapeUses` was a hard-coded `2` for
both editions, and the on-sheet "Wild Shape" resource stayed at max 2 at every
level. Separately, `hasArchdruid` set `wildShapeUses = Infinity` at level 20.

**Root cause**: two independent errors.

1. The 2024 Druid Features table has a **Wild Shape column** — 2 uses at levels
   2-5, 3 at 6-16, 4 at 17-20 — which the calculation ignored. On top of that,
   `addFeature` parses the count out of the feature text ("You can use Wild
   Shape twice") once at grant time and never re-scales, so even a corrected
   calculation would not have moved the player-facing pool. This is exactly the
   failure mode CS-BUG-033 fixed for Channel Divinity.
2. The 2024 Archdruid does **not** grant unlimited Wild Shape. Its "Evergreen
   Wild Shape" benefit refunds *one* expended use whenever you roll Initiative
   with an empty pool.

**Fix**: `wildShapeUses` now follows the table for `isXPHB` druids and stays at
a flat 2 for PHB 2014. A new `_ensureWildShapeUses()` — modelled directly on
`_ensureChannelDivinityUses()` — re-scales the on-sheet resource and the owning
feature's use pool from `getResources()` and `getWildShapeResource()`, raising
only, and never refilling a partly spent pool. Archdruid now sets
`hasEvergreenWildShape` and leaves the pool at 4.

**Found by**: `test/e2e/specs/tgtt-sea-druid.spec.ts` — the L11 matrix
checkpoint could not activate Wrath of the Sea twice because the pool was
starved at 2.

---

## CS-BUG-038 — symbolic modifier values were string-concatenated, rendering `NaN` and literal garbage on the sheet

**Status**: FIXED

**Severity**: Critical — user-visible numeric corruption on the main sheet for
*every* Barbarian at level 18+ and *every* Artificer at level 20, regardless of
subclass, race or homebrew settings.

**Symptom** (measured, `barbarian/chained fury/18/minotaur`): the sheet rendered

```
STR   200strScore00   NaN(NaN)
      Saving Throw NaN · Athletics NaN
```

The identical build at L17 was clean; the corruption appeared the instant
**Indomitable Might** (Barbarian 18) was granted. `artificer/battle smith/20`
was worse — all six saving throws returned the literal string
`"11attunedItems000000"` via **Soul of Artifice**.

**Root cause**: the feature/feat/racial effect registries express some modifier
values *symbolically* rather than numerically, because the number is not knowable
when the feature is granted (Soul of Artifice scales with how many items you have
attuned *right now*). But only the single token `"proficiency"` was ever
understood, and only at the storage site. Every other token — `"strScore"`,
`"attunedItems"`, `"conModx2"`, `"strMod"` — survived as a raw **string** through
`_getNamedModifierEffectiveValue`, whose `let value = mod.value || 0` performed no
coercion. `_recalculateCustomModifiers` then did `+= value` into numeric total
maps, so JavaScript concatenated instead of adding:
`0 + "strScore"` → `"0strScore"`.

A **second, independent defect** compounded it: `_recalculateCustomModifiers`
matched ability modifiers with `mod.type.startsWith("ability:")` and read
`split(":")[1]`, so the sub-typed `"ability:str:minimum"` (Indomitable Might — a
floor on Strength *checks*, not a bonus to the score) was silently treated as an
additive score bonus. The itemizer `_getAbilityNamedModifierComponents` used
strict `!== "ability:str"` and ignored the same modifier, so the two paths
disagreed about it.

**Fix** — one resolver at the single chokepoint, not a fourth one-off ternary:

1. New `_resolveSymbolicModifierValue(value)` defines the whole token vocabulary
   in one place (`<abl>Score`, `<abl>Mod`, bare `<abl>`, `attunedItems`, `level`,
   `conModx2`, `proficiency`, numeric strings). It returns `null` — not `0` — for
   anything it cannot resolve, so the caller can distinguish "resolved to zero"
   from "did not understand this".
2. `_getNamedModifierEffectiveValue` resolves through it and ends with a
   `Number.isFinite` guard. All five consumers (the quick-total path and the
   three itemizers) already funnel through this method, so the numeric-safety
   guarantee cannot drift between them. Resolving here rather than at
   `addNamedModifier` time keeps the value **live**: Soul of Artifice tracks
   attunement as the player attunes and un-attunes.
3. Unresolvable tokens contribute `0` and emit a deduped `console.warn`, so the
   next such registry entry is caught instead of shipping silently.
4. The `ability:` branch now matches only the bare two-segment form, bringing it
   onto the same predicate the itemizer already used.
5. The redundant `"proficiency"` ternary in `_processFeatRegistryEffects` was
   removed — `addNamedModifier` already performs that exact conversion, so the
   duplicate only risked the two copies drifting.

**Not fixed here** (recorded, out of scope): `ability:<abl>:minimum` still has no
*handler* — Indomitable Might's actual rule (treat a Strength check below your
score as if you had rolled your score) remains unimplemented. It now contributes
nothing instead of contributing garbage.

**Regression pins**: `CharacterSheetSymbolicModifiers.test.js` (9 tests).
Falsified by reverting: **7 of 9 go red** on a full revert of the product change,
and the `ability:` sub-type guard is independently pinned by 1 test under a
targeted revert. The remaining 2 are deliberate no-regression controls (bare
`ability:str` still additive; `"proficiency"` still becomes a flag).

⚠️ Note for future pins of this shape: an `isFinite` assertion passes **vacuously**
against an unresolved-but-additive value — with the resolver in place but the
sub-type guard reverted, STR became `36`, which is perfectly finite. Only the
exact-value assertion (`toBe(18)`) caught it. Every test here carries a premise
guard asserting the symbolic token really is stored on the modifier and really
would concatenate.

**Why the suite missed it**: every STR assertion at L18-20 in the one spec that
reaches those levels was `{skip: true}` under `CS-BUG-018`, and the sole
unskipped probe there was `{kind: "rollAbilityCheck"}`, which asserts only that a
roll *occurred*, not that its total was a number.
## CS-BUG-080 — Sorcery Points had three independent formulas and no creator

**Status**: Fixed.
**Surfaced by**: Shadow Magic Sorcerer implementation (pathfinder session for
five Sorcerer subclasses).

**Root cause**: the size of the Sorcery Points pool was computed in three
places that did not agree and were not connected:

| Surface | Formula | Used by |
|---|---|---|
| `getFeatureCalculations()` Sorcerer branch | TGTT `level + 1`, else `level` | feature rows, E2E `featureCalculation` probes |
| `CharacterSheetClassUtils.CLASS_RESOURCES` → `updateClassResources` | `level` for every source | Builder / Level-Up / Quick Build |
| *(nothing)* | — | `getResources()` on a hand-built or imported character |

The third row is the real defect: `getResources()` had ensure-hooks for Ki,
Channel Divinity, Rage and others, but **none for Sorcery Points**. A Sorcerer
that never went through `updateClassResources` — a JSON import, a respec, a
Jest fixture, a `spawn()` — simply had no pool, so every `consumes:
{name: "Sorcery Point"}` feature was unusable.

**Fix**: `static CharacterSheetState.getSorceryPointsMaxForClass(cls)` is now
the single source of truth. `charactersheet-class-utils.js` delegates to it,
the `getFeatureCalculations()` Sorcerer branch delegates to it, and a new
`_ensureSorceryPoints()` joins the `getResources()` ensure-chain.

`_ensureSorceryPoints()` is deliberately **create-only** — it early-returns if
a "Sorcery Points" resource already exists. Two legitimate writers mutate
`resource.max` in place: `setSorceryPoints()` (explicit override) and the TGTT
`tuneMetamagic()` / `detuneMetamagic()` pair, which *locks* points by lowering
`max`. A reconciling ensure-hook silently untunes every metamagic the moment
anything calls `getResources()`. Subtracting `getLockedSorceryPoints()` was
tried and still broke `setSorceryPoints(5)` fixtures. Re-scaling on level-up
remains `updateClassResources`' job.

**Regression pins**: `CharacterSheetShadowMagicSorcerer.test.js` §"base-class
Sorcery Points machinery" (create-only, PHB ladder, TGTT ladder, tuning
survives `getResources()`).

---

## CS-BUG-075 — a subclass spell grant with a `{choose}` block was silently dropped

**Status**: FIXED (Arcana Domain Cleric batch)

**Symptom**: Arcana Domain's Arcane Initiate grants "two cantrips of your
choice from the wizard spell list". No pick-list ever appeared — in the
Builder, in Level-Up, or in Quick Build — and no cantrip was added. The
feature rendered as prose and did nothing.

**Root cause**: `getSubclassAlwaysPreparedSpells()` walks a subclass's
`additionalSpells` block and resolves every entry through
`_parseSpellReference()`. That helper handles a **string** (`"detect magic"`,
`"magic missile|phb"`) and returns `null` for anything else. A choose block is
an **object** — `{choose: "level=0|class=Wizard", count: 2}` — so it fell out
of the walk entirely. There is no other reader of `additionalSpells`, so **no
subclass in the whole product could offer a player-chosen spell**; the shape
had simply never been implemented.

**Fix**: a parallel, choose-shaped walker rather than a per-subclass
special-case. New `getSubclassSpellChoiceSlots()` walks the same
`additionalSpells` structure, keeps only `{choose}` entries whose level gate
the character has met, and expands each `count` into that many stable slots
keyed by `_spellChoiceSlotKey()` (class / subclass / category / level /
index). `_ensureSubclassSpellChoices()` reconciles those slots against
`_data.fulfilledSpellChoiceSlots` and mints a pending choice for each unfilled
one; `getPendingSpellChoices()` and `hasPendingSpellChoices()` call it first,
so all three creation flows — which already call
`processPendingSpellChoices()` — surface the picker with no flow-specific
work. `fulfillSpellChoice()` records the slot so a choice is never re-offered,
and honours `alwaysPrepared` so a granted spell does not eat the prepared
limit.

This lights up Arcane Mastery (four picks: one each of 6th/7th/8th/9th level)
by the same mechanism, and every other `{choose}` grant in the data.

**Regression pins**: `CharacterSheetArcanaCleric.test.js` §Arcane Initiate's
two wizard cantrips and §Arcane Mastery is a four-part pick-list; the
`stateCall getSubclassSpellChoiceSlots` / `getPendingSpellChoices` and
`cantripCount` probes in `tgtt-arcana-cleric.spec.ts`.

---

## CS-BUG-076 — `potentSpellcastingBonus` was computed by ten subclasses and read by nothing

**Status**: FIXED (Arcana Domain Cleric batch)

**Symptom**: Potent Spellcasting (Arcana / Knowledge / Life… Cleric, and
Druid's Potent Spellcasting) claims to add the Wisdom modifier to cantrip
damage. Rolling a cantrip produced the base dice only.

**Root cause**: `getFeatureCalculations()` sets `potentSpellcastingBonus` in
roughly ten subclass branches, but a repo-wide search found **no consumer** —
the number existed purely to be displayed.

**Fix**: generic, not per-subclass. New
`state.getCantripDamageBonus(spell)` returns `{bonus, sources}` and is scoped
by a new `calculations.potentSpellcastingClass` (set alongside the bonus in
the Cleric and Druid branches) via a new `spellCountsForClass(spell,
className)` helper — so a Cleric/Wizard multiclass does not add Wisdom to
their *wizard* cantrips. `charactersheet-spells.js` `_rollCantripDamage()`
adds `bonus` and labels it in the breakdown; `charactersheet-features.js`
shows a "Cantrip Damage +N" stat badge.

Arcane Initiate's wizard cantrips *count as cleric cantrips*, so they receive
the bonus — asserted explicitly.

**Deliberately out of scope**: the weapon-channel cantrips (Booming Blade,
Green-Flame Blade) do not route through `_rollCantripDamage`, so they do not
pick the bonus up. RAW this is contested; it is noted rather than silently
implemented either way.

**Regression pins**: `CharacterSheetArcanaCleric.test.js` §Potent Spellcasting
(including negative controls for level, non-cantrips and other-class
cantrips); the `stateCall getCantripDamageBonus` probes in
`tgtt-arcana-cleric.spec.ts`.

---

## CS-BUG-077 — `showFilteredSpellPicker` resolved before the modal closed, so batched picks collapsed

**Status**: FIXED (Arcana Domain Cleric batch)

**Symptom**: Arcane Initiate grants **two** wizard cantrips. Only one ever
landed. `processPendingSpellChoices()` marked both slots fulfilled, so the
second was never re-offered.

**Root cause**: `showFilteredSpellPicker` is `async` but returned as soon as
`CharacterSheetModal.pGetShow` had rendered — not when the user had picked.
`processPendingSpellChoices()` awaits it in a `for … of` loop, so every picker
in the batch opened at once, each holding the `knownSpellIds` snapshot taken
before *any* pick. Two picks of the same top-of-list cantrip then collapsed to
one via `addSpell`'s dedupe.

**Fix**: `showFilteredSpellPicker` now returns a promise that settles on modal
close (`cbClose`), so the loop is genuinely sequential and each picker sees the
spells chosen before it.

**Regression pin**: the `cantripCount` probe in `tgtt-arcana-cleric.spec.ts`
(the two Arcane Initiate picks are the only guaranteed cantrips on that build,
so a collapse fails the matrix).

---

## CS-BUG-078 — the 2014 Cleric's Channel Divinity pool was 2 uses at level 2

**Status**: FIXED (Arcana Domain Cleric batch)

**Symptom**: a 2nd-level 2014 Cleric had **two** Channel Divinity uses on the
sheet instead of one, all the way to level 5.

**Root cause**: the pool is minted by `addFeature`'s grant-time prose parser,
and the 2014 Cleric's level-2 feature text advertises its future tiers in the
same paragraph — "Beginning at 6th level, you can use your Channel Divinity
**twice** between rests". The parser read that "twice".
`_ensureChannelDivinityUses` (the CS-BUG-033 reconciler) only ever **raised**
the max, so the over-count was permanent. The CS-BUG-033 suite even encoded
the one-way behaviour as intended ("never lowers a pool that is already larger
than the progression").

**Fix**: `_getChannelDivinityUsesForClass` is authoritative in **both**
directions. `resourceStale` / `featureStale` compare with `!==` rather than
`<`, and `feature.uses.current` is clamped to the new max. Multiclass stays
safe because `desiredMax` is the largest contribution across every class.
The superseded CS-BUG-033 case has been rewritten in place.

**Regression pins**:
`CharacterSheetChannelDivinityScaling.test.js` §lowers a pool that the prose
parser over-counted; `CharacterSheetArcanaCleric.test.js` §Cleric Channel
Divinity pool is capped and scales 1 → 2 → 3; the tiered `Channel Divinity`
resource rows in `tgtt-arcana-cleric.spec.ts`.

---

## CS-BUG-079 — 2014 Cleric domain Channel Divinity options were unclassified and unlimited

**Status**: FIXED (Arcana Domain Cleric batch)

**Symptom**: "Channel Divinity: Arcane Abjuration" surfaced with no
`interactionMode`, was not linked to the Channel Divinity pool, and could be
used an unbounded number of times. Its Wisdom save never rolled.

**Root cause** (measured, and *not* what it first looked like). There are
**two** independent causes producing the same symptom:

1. **The tag is dropped on the way to the sheet.** `class-cleric.json`'s L2
   SCAG entry for Arcane Abjuration *does* carry
   `consumes: {name: "Channel Divinity"}` — but the exported live character
   showed `consumes: None`. `CharacterSheetClassUtils` builds subclass features
   at **five** sites, and only the `refSubclassFeature` expansion copied
   `consumes` / `uses`; the other four whitelist a fixed key set and silently
   dropped them. Paladin oaths reach the sheet through the ref-expansion path,
   which is why Crown's Champion Challenge / Turn the Tide *did* arrive tagged
   and this looked like a data difference between the two classes.
2. **Many options genuinely ship untagged.** 18 of the 40
   `Channel Divinity*` entries in `class-cleric.json` carry no `consumes` at
   all — including Tempest's Destructive Wrath, which is precisely why it
   needed a hard-coded `FEATURE_CLASSIFICATION_OVERRIDES` entry. That is
   per-subclass special-casing of exactly the kind this codebase avoids.

**Fix**, in two generic parts.

*(1) Propagate the tag.* The four subclass-feature construction sites in
`charactersheet-class-utils.js` now spread `consumes` through, matching the
ref-expansion site. This is the true root-cause fix and reaches **113**
`subclassFeature` entries across six pools — Channel Divinity (54), Sorcery
Point (16), Psionic Energy Die (15), Ki (14), Focus Point (9) and Wild Shape
(5) — every one of which previously failed to link when collected through one
of those four paths. `uses` is deliberately **not** propagated: it would mint a
new resource pool for features that merely document a count.

*(2) Classify the naming convention* as the safety net for the 18 options that
carry no tag in the data at all. Every Channel Divinity option
in every source is named `Channel Divinity: <Option>`, so
`detectActivatableFeature` now routes any feature matching
`/^channel\s+divinity\s*:/i` through `_buildAbilityActivationInfo` with
`resourceName: "Channel Divinity"`. Placed **after** the `consumes` branch and
the classification-override block, so Paladin oaths and Destructive Wrath keep
their existing paths unchanged. Options carrying their **own** use pool (TCE's
"Channel Divinity: Harness Divine Power", PB/long rest) are excluded so the
more specific pool keeps owning the row.

Because the option now classifies as an `"ability"`, it inherits the CS-BUG-053
fix and its save DC resolves from the character through `getFeatureSaveDc()`.

**Regression pins**: `CharacterSheetArcanaCleric.test.js` §Arcane Abjuration is
a usable Channel Divinity option (including the `consumes`-tagged and
own-pool negative controls); the `combatAction` + `resource` probes in
`tgtt-arcana-cleric.spec.ts`.

Part (1) needs a pin of its **own**: because part (2) independently classifies
the feature, every other probe on the row stays green with the tag still
missing — reverting the four spreads left the whole matrix green. The dedicated
pin is the `stateCall` probe on the L2 Arcane Abjuration row asserting
`getFeature("Channel Divinity: Arcane Abjuration").consumes.name ===
"Channel Divinity"`. Falsified: with the four spreads reverted it fails with
`consumes.name=null` and is the *only* failure in the matrix; restored, green.

**Blast-radius validation for part (1)**, one spec per affected pool:
`tgtt-tempest-cleric` + `tgtt-crown-paladin` (Channel Divinity),
`tgtt-sea-druid` (Wild Shape), `tgtt-mercy-monk-changeling` (Ki),
`tgtt-child-of-sun-sorcerer-hochling` (Sorcery Point) — all green.
**Not covered**: Focus Point (2024 Monk) and Psionic Energy Die (Psi Warrior)
have no spec in this suite; they are propagated on the same code path but
unverified end-to-end.

---
## CS-BUG-081 — the sheet's Damage button bypassed `takeDamage()` entirely

**Status**: Fixed.
**Surfaced by**: Shadow Magic Sorcerer — Strength of the Grave never fired
from the UI even though the state method worked in Jest.

**Root cause**: `charactersheet.js` `_onDamage()` hand-rolled the temp-HP /
current-HP arithmetic and wrote `setHp()` directly, never calling
`this._state.takeDamage()`. Every hook hanging off `takeDamage` was therefore
unreachable from the sheet's own Damage control — including the pre-existing
**Death Ward** branch, which could only ever fire from code paths that called
the state method directly.

**Fix**: `_onDamage()` now routes through `this._state.takeDamage(amount)` and
then awaits `_pOfferZeroHpIntervention()`.

**Regression pins**: `CharacterSheetShadowMagicSorcerer.test.js` §Strength of
the Grave (the state-level path); the `takeDamage` →
`applyZeroHpIntervention` `stateCall` chain in
`tgtt-shadow-magic-sorcerer.spec.ts`.

---

## CS-BUG-082 — `calculations.darkvision` was written by six subclasses and read by nobody

**Status**: Fixed.
**Surfaced by**: Shadow Magic Sorcerer — Eyes of the Dark published
`calculations.darkvision = 120` and the sheet's senses stayed at the racial 60.

**Root cause**: several class/subclass feature blocks publish a `darkvision`
calculation, but `_getClassFeatureEffects()` had no case that turned it into
anything. Grepping for consumers of `calculations.darkvision` returned zero
hits outside the writers themselves. Darkvision granted by a *class* feature
simply did not exist.

**Fix**: `_getClassFeatureEffects()` now emits a generic
`{type: "sense", sense: "darkvision", range, source}` effect for any
`calculations.darkvision > 0`, feeding the existing sense-effect pipeline. The
sense machinery already takes the maximum, so a racial 60 and a class 120
resolve correctly in either application order.

**Regression pins**: `CharacterSheetShadowMagicSorcerer.test.js` §Eyes of the
Dark; the `getSenses` `stateCall` in the E2E matrix (verified against a Dwarf,
whose racial darkvision 60 must be superseded).

---

## CS-BUG-083 — active-state name matching hijacked identically-named features from other sources

**Status**: Fixed.
**Surfaced by**: Shadow Magic Sorcerer — "Eyes of the Dark" classified as the
**TGTT Shadow Knight** toggle of the same name, so a Sorcerer's passive
darkvision feature rendered as an activatable state it does not have.

**Root cause**: `static detectActivatableFeature()` walks `ACTIVE_STATE_TYPES`
and matches purely on feature name. It is static, so it has no character
context and cannot ask "does this character actually have the Shadow Knight
version?". Four TGTT Shadow Knight states carry names generic enough to
collide with unrelated content.

**Fix**: an opt-in data flag, `noNameDetect: true`, on the state definition.
The name-match loop `continue`s past any state carrying it; such states are
reached only through an explicit `activateState(key)` call or a classification
override. Applied to `shadowKnightDarkness`, `eyesOfTheDark`, `umbralCoating`
and `shadowCloak`. Shadow Magic's own passive then falls to
`FEATURE_CLASSIFICATION_OVERRIDES` (`"eyes of the dark": "ability"`).

Restructuring was also required: the generic `consumes` branch sits ~170 lines
*before* the name-match loop, and `activationAction` / `toggleAnalysis` /
`parsedEffects` are all declared after it, so referencing them from the earlier
branch throws a TDZ `ReferenceError`. The branch now falls through instead of
returning.

**Regression pins**: `CharacterSheetShadowMagicSorcerer.test.js` §Eyes of the
Dark classification; the Shadow Knight suites (unchanged and still green).

---

## CS-BUG-084 — TGTT Sorcery Points were one short at every level

**Status**: Fixed. **Supersedes the resolution of CS-BUG-018.**
**Surfaced by**: Shadow Magic Sorcerer — unifying the three formulas above
forced the disagreement into the open.

**Root cause**: the Thelemar Sorcerer's own class table
(`homebrew/TravelersGuidetoThelemar.json` → Sorcerer `classTableGroups` →
`["Sorcery Points"]`) reads `[2], [3], [4] … [21]` for levels 1–20, i.e.
**`level + 1`**, and points start at **level 1**, not level 2. CS-BUG-018
resolved the `getFeatureCalculations()` ↔ `updateClassResources` disagreement
by changing the *correct* side to match the wrong one, making the pool one
point stingy at every level and absent at level 1.

Nobody caught it because both existing TGTT Sorcerer E2E specs
(`tgtt-child-of-sun-sorcerer-hochling.spec.ts`,
`tgtt-heroic-soul-sorcerer-halfogre.spec.ts`) blanket-skip their entire
Sorcery Points ladder with `skipReason: "CS-BUG-018"` rather than assert a
number they could not reconcile.

**Fix**: `getSorceryPointsMaxForClass()` returns `level + 1` for TGTT and
`level >= 2 ? level : 0` for PHB/XPHB, and every surface now reads it.

**Follow-up available — but only for HALF the skips. Read this before lifting
anything.** Each of the two neighbouring Sorcerer specs carries **9** skipped
rows, and they split into two groups that must be treated differently:

| Rows | Kind | Liftable? |
|---|---|---|
| 6 per spec | `kind: "resource"`, `name: "Sorcery Points"` | **Yes** — set `resourceMax` to `level + 1` **and** add `untilLevel` to every tier (the matrix re-evaluates each earlier row at checkpoints `[3,5,11,17,20]`, and this pool grows every level) |
| 3 per spec | `kind: "pickToggleable"` on the `/metamagic/i` rows | **No — structurally unsatisfiable. Do not unskip.** |

The `pickToggleable` rows match on `/…spell.*active/i`, i.e. the **activatable**
surface — but metamagic is deliberately excluded from it at three sites in
`js/charactersheet/charactersheet-combat.js` (`:5806`, `:5827` — *"Skip metamagic
features (managed via metamagic dashboard)"* — and `:6048`). Metamagic is a
**cast-time** mechanic resolved through `getCastableActiveMetamagics()`, because
its cost depends on the individual cast's slot level (`"level"` / `"halfLevel"`)
and its legality on the individual spell. Lifting those six yields six
guaranteed false reds sitting immediately beside the Sorcery Points rows, where
they read as a regression in *this* fix.

Assert metamagic with `stateCall` instead — see
`tgtt-shadow-magic-sorcerer.spec.ts`:

```ts
{kind: "stateCall", method: "getKnownMetamagicKeys", path: "length", exact: 2},
{kind: "stateCall", method: "getMetamagicCost", args: ["twinned", 3], exact: 3},
```

Name-matching probes are unsafe for a second, independent reason: on a
**spawned** build the Features surface lists metamagic options the character has
*not* picked, so a `/quickened spell.*active/i` probe can pass on a character
that does not know it. (Measured: a **wizard-built** character does *not* leak —
forcing `pickedCount: 20` returned `got 2`. The two builders differ whenever a
level carries a choice.) `stateCall` is immune to both problems.

Left in place here so the blast radius of this change stays inside one subclass;
whoever picks up Lunar / Spellfire / Wicked Witch / Shadow Sorcery should take
the six resource rows and leave the three metamagic rows alone.

**Regression pins**: `CharacterSheetShadowMagicSorcerer.test.js` §"base-class
Sorcery Points machinery" asserts both ladders explicitly.

### Addendum — the SECOND chokepoint (fixed separately)

The fix above hardened `_getNamedModifierEffectiveValue`, which feeds the cached
`customModifiers` totals. That is **not the only** place a stored modifier becomes
a number. `_resolveNamedModifierNumericValue` (dating from 2026-06-27, so it
predates the original fix) feeds `aggregateModifiers()` and the attack itemizer,
and it still read `mod.value` raw.

Measured in-browser on `artificer/battle smith/20/human` **after** the original
fix had landed:

```
getSaveMod("str"|"dex"|"con"|"int"|"wis"|"cha")  ->  2, 3, 12, 12, 1, 0   (correct)
aggregateModifiers("save:all").bonus            ->  "1attunedItems"      (a STRING)
```

All six per-save values were already correct — which is exactly **why the
existing per-save regression tests did not catch it**. Soul of Artifice registers
a numeric row *and* a symbolic row on the same `save:all` type, so the aggregate
performed `1 + "attunedItems"`.

⚠️ **Generalisable lesson**: when hardening a value-resolution defect, grep for
*sibling resolvers*, not just for raw readers of the field. The original audit
hunted consumers reading `mod.value` directly and missed a second **resolver**
method, because it looked like a fix rather than a bypass. Two chokepoints now
exist and both are commented as such so they cannot drift apart.

**No double-count check** (the assertion most likely to catch an over-broad
resolver): `wizard/bladesinger/11/elf` still reads AC `11 → 15` and concentration
`+2 → +6` with INT mod 4 — the modifier applied **once**. Bladesong's two named
modifiers are a deliberately `enabled: false` duplicate of the active-state path;
the resolver must not revive them, and does not.

**Recursion note**: resolving `"strScore"` calls `getAbilityScore("str")`, which
looks like an infinite loop for Indomitable Might. It is not: that modifier's type
is `ability:str:minimum`, a *sub-typed* variant which the ability-score
aggregation deliberately skips, so the resolver is never re-entered from inside
`getAbilityScore()`. Verified live — `barbarian/chained fury/18/minotaur` returns
STR `20` with zero page errors.

---

## CS-BUG-065 — WITHDRAWN (the "fix" was a regression; reverted)

**Status**: WITHDRAWN — not a bug. The change filed under this ID was reverted
because it introduced a shipped, player-visible regression.
**Severity**: n/a (the reverted change was high severity)
**Filed by**: Meteor Knight batch, from Increase Gravity (Meteor Knight 15)
"+ your Intelligence modifier to shove ability checks"

### What was claimed

That a `FeatureEffectRegistry` `modifier` effect carrying a `conditional`
string but no `advantage`/`disadvantage` flag was stored `enabled: false` and
therefore "never reached `aggregateModifiers()` at all — not as an applied
bonus and not in `result.conditionalsAvailable`", with "**no** code path
anywhere that could turn it back on".

### Why that is false

Measured on a live `fighter/meteor knight/15/aarakocra` with the original
(`enabled: false`) code:

```
inConditionals: true          <- it IS offered by the per-roll picker
shoveBonus:     1             <- carrying its correct value
baseBonus:      0             <- correctly gated off by default
optInBonus:     1             <- appliedConditionalIds moves it
```

`aggregateModifiers()` surfaces **disabled** conditionals in
`conditionalsAvailable` — the premise that `enabled: false` hid them was
simply wrong. The same is visible in Jest: the pre-existing shove test passes
both with and without the change, which is why its "regression pin" was
green-on-revert and proved nothing.

### What the change actually did

At the time, `_recalculateCustomModifiers()` gated on `mod.enabled` **alone** and never on
`mod.conditional`. So storing a numeric conditional `enabled: true` leaked its
value into `customModifiers.skills` — and from there into `getSkillMod()`,
which is both the number printed on the sheet and the modifier every skill
roll uses.

Measured, same character, INT +1:

| | `getSkillMod("athletics")` |
|---|---|
| original code | **5** (correct) |
| with the "fix" | **6** — the shove-only bonus applied to *every* Athletics check |

This violated the documented invariant that conditional modifiers are not
auto-applied. Skill and ordinary save rolls used the standing total without
adding a selected adjustment. The suspected double count on direct ability
checks did **not** reproduce in the follow-up: their starting point is the
ability modifier alone, not the standing check total.

### Resolution

Reverted to:

```js
enabled: effect.enabled !== false && (carriesAdvFlag || !effect.conditional),
```

Disabling a numeric conditional kept it out of the old quick-total without
removing it from the picker.

### Regression pins (falsified)

`test/jest/charactersheet/CharacterSheetMeteorKnight.test.js` gains two tests
that pin the *player-facing* surface rather than the aggregator:

- `does NOT leak the conditional shove bonus into the plain Athletics modifier`
  — asserts `getSkillCustomMod("athletics") === 0` and that the L15 character's
  displayed Athletics matches an otherwise-identical L14 control (PB is 5 at
  both levels), with a PREMISE guard asserting the conditional is genuinely
  present and genuinely carries +4.
- `keeps the numeric conditional out of the enabled quick-total but still
  offers it` — asserts `enabled === false` *and* that it still appears in
  `conditionalsAvailable`, pinning both halves of the trade-off.

Both verified **red** when the reverted expression is re-applied, and green
after. Note the first pin was *vacuous* in its initial form: it compared
before/after around `applyClassFeatureEffects()`, but `addClass()` already
applies feature effects, so the baseline was pre-polluted and the test passed
under the regression. It also needs an explicit `_recalculateCustomModifiers()`
— without it the quick-total is never rebuilt and the leak cannot be observed.

Full charactersheet suite: 432 suites / 13,100 tests green.

### Numeric follow-up — fixed separately

Both enabled and parser-default-off conditionals now stay out of standing
skill, check, save and initiative bonuses. The [roll handlers](06-combat-system.md#conditional-modifier-picker-pre-roll-flow)
apply the selected amount once. `CharacterSheetExhaustionSkills` exercises
both registrations on a +5 skill with a fixed 12 against DC 18: clear,
decline, accept, decline, remove gives **17, 17, 19, 17, 17**.
`CharacterSheetExhaustionRolls` covers saves, both initiative handlers and
the unchanged direct ability and tool controls. This does not change the
withdrawn finding about picker reachability.

---

## CS-BUG-066 — prose spell grants were parsed from rendered HTML, so every homebrew "You learn the {@spell x} spell" grant was silently dropped

**Status**: FIXED (Meteor Knight batch)
**Severity**: high — an entire category of homebrew feature grants nothing
**Surfaced by**: Reduce Gravity (Meteor Knight 3) — *feather fall* / *jump* /
*levitate* never appeared in `getInnateSpells()`

### Symptom

A homebrew feature whose text grants spells in prose granted **nothing**.
`getInnateSpells()` and the spellbook were both empty; the feature rendered
its description perfectly, which is exactly the "renders but does nothing"
failure mode.

### Root cause

`_processFeatureSpells()` read `feature.description`. For features stored
through the site renderer that string is already-rendered **HTML**:

```html
<div class="ve-rd__b">…You learn the
<a href="spells.html#feather%20fall_phb">feather fall</a> …</div>
```

`SpellGrantParser.grantsSpells()` tests for `/\{@spell/`, so it matched
nothing and the parser was never even invoked. The same feature object
carried an intact raw `entries` array with `{@spell feather fall}` tags
still in place — the parser was simply reading the wrong field.

### Fix

New generic `SpellGrantParser.getFeatureSpellText(feature)` walks the raw
`entries` tree (including nested `entries` / `items`) and returns it when it
carries `{@spell …}` tags, falling back to `description` otherwise. This
mirrors the existing `FeatureChoiceParser._getRawText()` convention, and
because the selection is driven by "which text actually has tags" it cannot
regress features that only ever had a `description`.

### Regression pins

`CharacterSheetMeteorKnight.test.js` — "parses prose spell grants from raw
entries when the description is rendered HTML". Verified in-browser via
`charSheet.spawn("fighter/meteor knight/3")`: `getInnateSpells()` went from
`[]` to `["Feather Fall", "Jump"]`, and to all three with the at-will upgrade
at 15.

**Falsified**: restoring the literal prior `feature.description` expression
turns **1 test red** on the full `charactersheet/` suite. Measured twice —
once by the implementing session, once independently at merge time.

---

## CS-BUG-067 — feature-wide "cast each once per long rest" clauses were out of the parser's context window, upgrading limited grants to permanent ones

**Status**: FIXED (Meteor Knight batch)
**Severity**: medium — turns a 1/long-rest grant into an unlimited one
**Surfaced by**: Reduce Gravity (Meteor Knight 3)

### Symptom

Reduce Gravity's *feather fall* / *jump* arrived with no `uses` and no
`recharge` — i.e. as permanently-available innate spells — even though the
feature says "You can cast each of these spells once with this feature, and
once you cast a spell in this way, you can not do so again until you finish
a long rest."

### Root cause

`SpellGrantParser.parseSpellsFromText()` looked for usage limits in a
±100/200-character window around each `{@spell}` tag. A feature that names
its spells in one sentence and states the shared limit two sentences later
falls outside that window entirely. This is the normal way homebrew is
written, so the failure is systemic rather than specific to this subclass.

### Fix

New `SpellGrantParser._parseFeatureWideCastingLimit(text)` scans the whole
feature for a **single sentence** containing all three of `cast`, `once` and
`short|long rest`, and returns that rest type. `parseSpellsFromText()`
computes it once and uses it as a fallback for any spell that found no local
limit and is not at-will. The single-sentence constraint is what keeps it
from over-firing: an unrelated "once per long rest" elsewhere in the feature
cannot bind to the word "cast" in a different sentence.

### Regression pins

`CharacterSheetMeteorKnight.test.js` — asserts `uses: {current: 1, max: 1}`
and `recharge: "long"` on the level-3 grants, and that the level-15 at-will
upgrade *clears* both.

**Falsified**: restoring the original local-context-only expressions

```js
const isOnce = /once|one time/i.test(context) && /rest|dawn|day/i.test(context);
const recharge = /short rest/i.test(context) ? "short" : (/long rest|dawn|day/i.test(context) ? "long" : null);
```

turns **5 tests red** on the full `charactersheet/` suite. Measured
independently at merge time and again by the implementing session; both runs
agree on 5. Keep `_parseFeatureWideCastingLimit()` defined when running this
control — deleting it as well produces a `ReferenceError` and an inflated red
count that proves nothing.

---

## CS-BUG-090 — a species trait whose NAME collides with a combat method was reclassified as one

**Status**: RESOLVED.

**Affected**: any character whose species grants a trait sharing a name with a
TGTT combat method. Enumerated against the shipped data: **Centaur** (GGR,
MPMM, and the TGTT `_copy` of them) → **`Charge`**, and **Kender** (DSotDQ) →
**`Taunt`**. The collision surface is the 321-name `combatMethod` catalogue, so
any future homebrew species trait with a generic combat name joins it.

**Symptom** — the racial trait was stored as a combat method. Measured on a
wizard-built Centaur Hunter Ranger 3, `getCombatMethods()` returned **4** where
the class table grants **3**:

```json
{"name": "Charge", "_entityType": "combatMethod", "tradition": "Rapid Current",
 "degree": 1, "staminaCost": 1, "featureType": "Species"}
```

`featureType: "Species"` — its true origin — sits alongside combat-method
markers it should never have. User-visible consequences: the racial trait
appears in the Combat Methods UI grouped under a tradition the character never
took, it acquires a **1-point stamina cost**, and the character appears to know
one more method than the class table allows — which also lets a genuinely lost
pick hide behind it.

**Root cause** — `_repairCombatMethodMarkers()`
(`js/charactersheet/charactersheet-state.js`) matched the catalogue on
**name + source alone**:

```js
const entity = this._combatMethodCatalog.find(m =>
    m?._entityType === "combatMethod"
    && (m.name || "").toLowerCase() === name
    && (m.source || "").toLowerCase() === source);
```

Its only guard was `hasTypePrefix(f, ["BT", "AS"])` — Battle Tactics and Arcane
Shots. Nothing excluded a species / background / feat trait. A TGTT-sourced
species matches on source too, so the racial `Charge` matched the TGTT method
`Charge` exactly and was stamped.

Note this is a *repair* pass whose whole job is to re-hydrate methods that lost
their markers (CS-BUG report #14, "Doubleshot does nothing"), so it deliberately
trusts name+source. The defect is that "lost its markers" and "never was one"
are indistinguishable under that predicate.

**Fix** — skip features tagged as belonging to another entity kind, unless they
carry a real CTM marker; and undo exactly the fields the pass writes, so it is
its own inverse and repairs saves already mis-stamped:

```js
const FOREIGN_ORIGIN_TYPES = /^(species|race|subrace|lineage|background|feat)$/i;
…
if (isForeignOrigin(f) && !hasTypePrefix(f, ["CTM:"])) {
    if (f._entityType === "combatMethod") delete f._entityType;
    delete f.tradition; delete f.degree; delete f.staminaCost;
    continue;
}
```

The CTM escape hatch keeps the guard from being over-broad: a homebrew species
that legitimately grants a real combat method still repairs.

**Why the suite missed it** — Combat Methods had **no assertion anywhere in the
E2E suite**. `TGTT_COMBAT_METHODS_BY_TRADITION` existed as a fully-populated
constant with zero consumers, and the two specs that mention the feature both
asserted only that the parent `Combat Methods` row exists, under the comment
*"Pick-kind would require enumerating all options; treat as passive listing."*

**Discovered by** the new `buildCombatMethodChecks()` helper, while validating
its own falsification — the count assertion failed at L3 reporting
`getCombatMethods().length=4, expected 3`.

⚠️ **Do not assert combat methods with `kind: "pick"` over
`TGTT_COMBAT_METHODS_BY_TRADITION`.** That was the helper's first design and it
is unsound: the union of 321 generic name patterns matches features that are not
combat methods, so `matchCount` is inflated by a race/class-dependent amount.
The very first run scored 4 matches against 3 real methods — for the same
`Charge` collision, but through the *harness*, and it would still have been
wrong after this product fix. Use `stateCall` on `getCombatMethods()`, which
filters structurally via `CharacterSheetClassUtils.isCombatMethod()`.

### Regression pins

`CharacterSheetCombatMethodRepair.test.js` — describe block
*"CS-BUG-090 — species traits that share a name with a combat method"*.
**Falsified: 2 of 5 go red on revert**, both on assertions
(`Received: "combatMethod"`), not TypeErrors. The other three are deliberate
no-regression controls — a premise guard that the collision exists at all, plus
the two over-broadness controls (a genuine same-named method still repairs; a
species trait carrying CTM markers survives) — which must stay green either way.

E2E: `tgtt-hunter-zodiac-centaur.spec.ts` fails at L3 without the fix and passes
with it, so the new helper pins this end-to-end as well.
## CS-BUG-091 — a subclass-granted combat method absorbed the next class-table increment

**Status:** Fixed.
**Affects:** 27 TGTT subclasses across 4 classes — Fighter 11 (Eldritch Knight
grants **two**), Monk 14, Paladin 1 (Oathbreaker), Rogue 1 (Swashbuckler).
Barbarian and Ranger grant none, which is exactly why this hid for so long.

### Symptom

Every one of those subclasses says, in prose, *"you learn one additional method
from this tradition."* The character received it — and then never received the
**next** method the class table owed them, and stayed one short for the rest of
their career. On a wizard-built Astral Self Monk, measured:

| Monk level | Class table | Expected (table + grant) | Actual |
|---|---|---|---|
| 3 | 2 | 3 | 3 ✅ |
| 4 | 3 | 4 | 3 ❌ |
| 5 | 3 | 4 | 3 ❌ |

The L3 value being *correct* is what made this so quiet: the grant visibly
arrived, so the feature looked implemented. The loss only shows up one level
later, as a pick that is never offered.

### Root cause

`optionalfeatureProgression` for `CTM:*` stores a **cumulative total**, not a
per-level delta. `CharacterSheetClassUtils.getOptionalFeatureGains()` computed:

```js
newOptionsCount = countAtNew - existingOfType;
```

`existingOfType` counts every CTM feature on the character — including the
subclass-granted one. So at Monk 4 the table wanted 3 total, the character
already held 3 (2 class picks + 1 grant), and the difference was 0. The grant
had silently spent the class's next increment.

The grant itself is added by a separate path
(`charactersheet-levelup.js` ~:525, via `getSubclassBonusMethodCount()`), which
fires once at the subclass-selection level. QuickBuild was **already correct** —
it adds the bonus into `gain.totalNeeded` (`charactersheet-quickbuild.js`
~:2456, ~:2492), so its arithmetic nets out. The Builder → Level-Up path was the
odd one out.

### Fix

In `getOptionalFeatureGains()`, discount subclass-granted bonus methods from the
"already known" count, **scoped to `CTM:*` only** — no other progression type
(invocations, maneuvers, arcane shots, metamagic) has an additive-grant concept,
so the blast radius is exactly TGTT combat methods.

The discount is the *excess over the class table's total at the **current**
level*, capped at the subclass allowance:

```js
alreadyGrantedBonus = Math.min(bonusAllowance, Math.max(0, existingOfType - countAtCurrent));
```

⚠️ **Why the inference rather than a flat `- bonusAllowance`:** at the
subclass-selection level the grant has not been taken yet, so the excess is
still 0 and the class path correctly contributes nothing — leaving the
level-up module's own bonus augmentation to supply that single pick. A flat
subtraction would make both paths offer it and hand the player **two** methods
at the grant level. The clamp also keeps a hand-edited import carrying surplus
methods from having the surplus read as grants.

`totalCount` is reported as `countAtNew + alreadyGrantedBonus` so the picker
header satisfies `currentCount + newCount === totalCount` instead of claiming a
total lower than the character's own holding.

### Regression pins

`CharacterSheetCombatMethodBudget.test.js` — 8 tests.
**Falsified: 4 of 8 go red on revert, all on assertions, zero TypeErrors.**
The revert breaks the logic in place with the signature intact (sets the
discount to 0), rather than deleting anything. Three of the four originally
failed as `TypeError: Cannot read properties of undefined`; the tests were
hardened with an explicit `expect(gain).toBeDefined()` so the failure is an
assertion, per the rule that a red `TypeError` is not a falsification.

The 4 that stay green are deliberate controls: the no-double-count guard at the
grant level, the over-discount clamp, the subclass-driven control (no
bonus-granting subclass → old arithmetic), and a non-CTM progression control.

E2E: `tgtt-astral-self-monk-changeling.spec.ts` fails at L5 without the fix
(`getCombatMethods().length=3, expected 4`) and passes L1→20 with it.

### How it was found

Not by interpreting a failure — by **validating a harness helper on a second
class**. `buildCombatMethodChecks` had been built and verified on Ranger only,
and Ranger is one of the two TGTT classes with no subclass grants. Wiring it
into a Monk spec produced a red that turned out to be two independent defects
stacked: a harness gap (the helper ignored subclass grants) *and* this product
bug underneath it. Validating on N=1 class would have shipped both.

---

## CS-BUG-088 — Indomitable Might rendered but did nothing, and was modelled on the wrong rule

**Status:** Fixed
**Severity:** Medium (a capstone-tier class feature with zero mechanical effect)
**Area:** `charactersheet-state.js` (FeatureEffectRegistry, `aggregateModifiers`), `charactersheet.js` (roll handlers)

### Symptom

Indomitable Might (Barbarian 18) appeared on the Features tab and did **nothing**.
Measured live on `barbarian/chained fury/18/minotaur` before the fix:

```
namedModifiers -> {name: "Indomitable Might", type: "ability:str:minimum", value: "strScore"}
aggregateModifiers("ability:str:minimum") -> bonus 0, sources []
aggregateModifiers("check:str")           -> bonus 0, minimum null
getAdvantageState("check:str")            -> no minimum, sources []
_data.rollFloors                          -> {}   (empty)
```

The modifier was created and then read by **no one**. This is precisely the
"description-only rendering" the subclass batch's acceptance bar forbids.

### Root cause — two independent defects

**1. No consumer.** It was registered as
`{type: "modifier", modType: "ability:str:minimum", value: "strScore"}`.
`ability:str:minimum` had exactly one emitter and zero readers suite-wide, so
the value never reached a roll.

**2. The modType encoded the wrong rule — the more important defect.**
RAW is a floor on the **total of a check**, not on the **ability score**:

> PHB: "if your total for a Strength check is less than your Strength score, you can use that score in place of the total."
> XPHB: "…for a Strength check **or Strength saving throw**…"

So simply adding a handler for `ability:str:minimum` would have produced a
*correct-looking number enforcing the wrong rule* — a Strength score reading 20
when RAW never modifies the score. The model had to change, not just the wiring.

Three floors now coexist and must not be conflated:

| Concept | Floors | Example |
|---|---|---|
| `skillMinimum` → `aggregate.minimum` | the **d20 die** | Reliable Talent |
| `checkTotalFloor` → `aggregate.totalMinimum` | the **final total** | Indomitable Might |
| ability-score bonuses | the **score** | what the old modType wrongly implied |

### Fix

- Registry: `{type: "checkTotalFloor", ability: "str", floorFrom: "abilityScore", savesInEditions: ["XPHB"], __editionAware: true}`.
  Only the *rule* is stored, never a number — the floor is read live from
  `getAbilityScore()` so it tracks ASIs, Primal Champion and Wild Shape. (Baking
  the value at grant time is the CS-BUG-038 failure mode.)
- `aggregateModifiers` emits `result.totalMinimum` on `check:<abl>` / `save:<abl>`.
  **A Strength skill check already aggregates `check:str`** (`checkType` in
  `_rollSkillCheck`), so Athletics is covered by the same rule with no second
  entry — and a skill whose ability has been swapped away from STR correctly
  stops matching.
- New shared helper `_applyTotalFloor(total, floor)` applied in all three roll
  handlers *after* every modifier and buff die, because RAW floors the total.
- Edition divergence resolved from the **feature's own `source`**, threaded in
  opt-in via `__editionAware`. Every other registry effect is passed through
  byte-identically, so this cannot change behaviour for anything that does not
  ask for it. (The alternative — making the class-feature lookup source-aware
  like the feat lookup — was rejected: all 23 source-keyed registrations are
  feats/race traits, so it would have changed a shared path for one feature.)

RAW says "you **can** use that score", but the floor can only ever raise a total,
never lower it, so it is auto-applied and disclosed in the result note rather
than prompted — matching the existing die-floor and ability-swap conventions.

### Verification

End-to-end with a stubbed natural 1 on `barbarian/chained fury/20/minotaur`
(STR 24) — displayed totals:

```
Strength Check   8 -> 24   "Total raised to 24 (was 8)"
Athletics Check 20 -> 24   "Total raised to 24 (was 20)"   (skill path)
Strength Save   14 -> 24   "Total raised to 24 (was 14)"   (XPHB only)
Dexterity Check  3         untouched
L17 control                nothing floored anywhere
```

The floor reads 20 at level 18 and 24 at level 20 — it tracks Primal Champion
live rather than baking the grant-time score.

### Regression pins — `test/jest/charactersheet/CharacterSheetIndomitableMight.test.js` (9)

Staged falsification (a single full revert would have flattered the set):

| Reverted | Red | Notes |
|---|---|---|
| aggregate emission only | **4** | all assertions, zero TypeErrors |
| edition tagging only | **1** | exactly the XPHB-saves pin |
| registry to pre-fix state | **5** | the true shipped-bug red count |

The 4 pins that survive every revert are **negative controls** (no leak to other
abilities, no feature ⇒ no floor, die-floor untouched, score/mod unchanged).
They assert *absence*, so by construction they cannot go red on a revert; they
guard against over-application, which is the opposite failure.

### How it was found

Assigned as "add an `ability:<abl>:minimum` handler". Probing the modifier live
before writing any code showed it was inert *and* that the target was wrong, so
the handler would have been the wrong fix. Measuring the value rather than
interpreting the ticket is what changed the outcome.

---

## Phase 17 — predetermined-outcome probe sweep (E2E harness, not a product bug)

Not a CS-BUG: no product defect is described here. It is recorded in this
file because it governs how much any *other* entry in this file can be
trusted.

A **predetermined-outcome probe** is an assertion whose result is fixed by
the harness's own shape rather than by product behaviour. It has two
halves, and both had shipped:

- **Cannot FAIL** — inert level windows, no-op page-object helpers,
  probes aimed at a surface the feature is deliberately excluded from.
- **Cannot PASS** — a `pickedCount: N` against a pool of fewer than N
  options; a `damageContains` against a field the reader never collects.

The property is checkable **statically, before running anything**, which
is the whole point: you cannot find these by running the suite.

### Why an inert row is worse than a skipped one

`scripts/auditE2eCoverage.mjs` flags rows whose `[level, untilLevel]`
window contains none of the matrix checkpoints `[3, 5, 11, 17, 20]`. Such
a row never executes — and unlike `skip: true` it leaves **no marker**, so
it is invisible to both `grep` and human review, and it presents as a
green spec.

The damage is larger than a missing number. **The row's `name:` existence
check dies along with its `effects:`**, so an inert row means the feature
has no verification of any kind at any level. That is a silent hole
straight through this batch's acceptance bar — *every ability a subclass
provides must be offered, shown, and implemented*. Measured: three
permanent Rogue subclass features (Tantalizing Shivers, Fluid Step,
Slippery Mind) were wholly unverified this way, in a spec reporting green.

Generally: **a skipped or inert assertion is a frozen claim about a moving
target, and the freeze is invisible because the test stays green.** Live
assertions are re-validated continuously; these are not. The discipline is
therefore needed most exactly where nothing forces it.

### Repair rule for an inert row

Decide against the **product source**, never against the spec — the spec
is the artefact under suspicion, so it cannot be its own oracle.

- **Value unobservable** (the step holds only *between* checkpoints, e.g.
  Rogue Sneak Attack 4d6 on L7-8) → **delete**. Widening the window to
  reach a checkpoint changes the correct value, so there is nothing to
  repair. Confirm first that every observable step is asserted elsewhere.
- **Value permanent, window merely wrong** (e.g. `manifestationDie` is
  `level >= 13 ? "1d8"`) → **widen, or drop `untilLevel` entirely**. Note
  `findInertRows` skips open-ended rows, since those always reach the last
  checkpoint.

### A dead probe can hide a broken probe

Un-deadening Shadow Magic's Hound of Ill Omen — whose entire structural
block (cost, range, AC, HP, bite, summon/dismiss, scaling descriptor) had
never run — immediately produced:

```
classSummon(summonHoundOfIllOmen) damage "2d6+3" missing "piercing"
```

Not a product bug: the companion sets `damageType: "piercing"` correctly.
The `classSummon` reader in `comprehensiveBuildHelpers.ts` collected only
`[damage, desc, entries]`, so `damageContains` could never match a
companion carrying its type structurally rather than inline. A
*cannot-PASS* defect living in the **shared harness**, latent for every
future author. It was reachable only through the inert-window fix.

> **⚠️ The fix adds `damageType` ONLY. Do not "complete" it by adding
> `description`.** An earlier phrasing here — *"the field is `description`,
> not `desc`"* — read as though `description` were the intended replacement.
> It is not, and adding it reintroduces the defect class this fix removes:
> `description` is **prose** fed to a `contains` matcher, so
> `damageContains: "fire"` would be satisfied by a description reading *"the
> target catches fire"* — a probe passing for the wrong reason. The exclusion
> is a judgement, not an oversight, and is argued in the comment above
> `comprehensiveBuildHelpers.ts`'s `const flat = …`.
>
> `desc` is retained but **dead**: `grep -cE '\bdesc:' js/charactersheet/charactersheet-state.js`
> → **0**, versus **254** for `description:`. It is harmless only for that
> reason; if a future companion shape starts populating `desc` with prose it
> becomes the same hazard and should be dropped too.

**Status: swept.** Inert level windows and unreachable pick thresholds are
both at **zero** suite-wide. Run `node scripts/auditE2eCoverage.mjs` after
any `featuresMatrix` edit; `--strict` exits non-zero.

What remains is a third, softer sibling that **no static check catches**: a
probe that *passes for a different reason than its comment claims*. Known
instance: `tgtt-arcana-cleric.spec.ts` uses `spellMatchMode: "any"`, which
does not relax the name match but **deletes** it — in `"any"` mode
`e.spell` is never read and only `getKnownSpellsByLevel()[level].length >= 1`
is checked. Those four probes correctly pass `spell: ""` and so are honest,
but a `{spell: "Bane", spellMatchMode: "any"}` would be a probe that cannot
fail. Never reach for `"any"` to soften a flaky name check.

**Correction: that third sibling IS statically checkable, and so was a
fourth.** Calling it "soft" was wrong. `spellMatchMode: "any"` with a
non-empty `spell:` is a mechanical rule, and it is now detector 3 in
`scripts/auditE2eCoverage.mjs`.

Detector 4 came out of the Time Domain Cleric rewrite and is the sharpest
of the family so far, because it is **latent rather than live**.
`assertFeaturesMatrix` resolves a `kind: "resource"` row's pool with
`fc.resourceName ?? (fc.name instanceof RegExp ? fc.name.source : fc.name)`,
and `CharacterSheetPage.getResource()` filters with Playwright's
`hasText: <string>` — a **literal, case-insensitive substring** match. So a
RegExp `name` reaches the lookup as its raw `.source`: `/^channel divinity$/i`
searches for a resource literally named `"^channel divinity$"`. Nothing
rendered contains regex metacharacters, so the lookup always misses and the
row throws `resource not found on sheet`.

Six such rows exist suite-wide (`tgtt-bastion-paladin-bugbear.spec.ts:112`,
`tgtt-horror-warlock-theocracian.spec.ts:53,60,61,62`,
`tgtt-surrealism-bard-yuanti.spec.ts:34`) and **all six sit under a
`skip: true` citing an unrelated product bug** (CS-BUG-017 / CS-BUG-013).
That is what makes them dangerous. They cost nothing today; they detonate
the moment someone lifts the skip — which is exactly what this batch has
been doing — and then present as *"the product bug I just un-skipped is
still broken."* The next author debugs the product instead of the harness.
`tgtt-surrealism-bard-yuanti.spec.ts` even carries a correct,
string-named sibling three lines below the broken one.

Fix shape: **add `resourceName: "<exact name>"`; never widen the regex.**
The regex is the right FEATURE matcher (`/^channel divinity$/i` correctly
excludes "Channel Divinity: Temporal Manipulation"); only the pool lookup
needs its own exact key.

> **⚠️ Correction — the mechanism described above no longer exists. Do not
> repair a row by reasoning from it.** The `.source` flattening was removed
> in `b018a512` (merged). `assertFeaturesMatrix` now resolves a RegExp
> `name` against the pool names actually on the sheet
> (`CharacterSheetPage.getResourceNames()`) and **throws** when it matches
> zero pools or more than one. So an anchored pattern such as
> `/^channel divinity$/i` resolves correctly today; it is no longer
> unmatchable, and it no longer *needs* a `resourceName` pin.
>
> What still stands: `resourceName` remains the correct pin for **genuine
> ambiguity** (one pattern, two distinctly-named pools), and "never widen
> the regex" is unchanged — widening trades a probe that cannot pass for
> one that passes for the wrong reason.
>
> **What that fix deliberately does NOT do:** it does not make the
> enumeration authoritative on its own. A resolver is only as good as the
> surfaces its name list covers, and `getResourceNames()` originally
> scraped **one** of the **three** surfaces `getResource()` reads (it falls
> back to `_getCombatTabResource`, which probes
> `.charsheet__combat-resource-item` and `.cs-combat-feature`/
> `.cs-combat-pool`). Combat-tab-only pools — Indomitable, Action Surge —
> therefore resolved to "matched none" although the getter would have found
> them, throwing a genuine `featuresMatrix at L11` on
> `tgtt-arcane-archer-fighter-hochling`. Closed in `03c60308`, together
> with two defects behind it: combat-panel titles wrap the action caption
> and the "2 / 2 remaining" line in the same node (take the first line),
> and the same pool renders under two labels — `Second Wind` on the tracker
> vs `💗Second Wind` on the combat panel — so exact-string dedupe reports
> **false ambiguity** (group by a decoration-stripped key).
>
> The rule worth keeping: **a name-enumerating reader and the getter it
> feeds must cover the same surfaces.** Splitting "which names exist" from
> "fetch this name" across different selector sets is a silent-mismatch
> generator.
>
> Note also that detector 4's own doc comment in
> `scripts/auditE2eCoverage.mjs` still describes the pre-`b018a512`
> resolution logic. Left as-is here rather than edited, since that file is
> owned elsewhere — but its rationale is stale even though it currently
> reports zero rows.

Falsified against a real reproduction, per the standing rule that a guard
which has never seen its own defect proves nothing: reintroducing the shape
into the rewritten Time Domain spec — the version that had *measurably*
thrown `resource not found on sheet` — made the detector fire on all three
rows and label them `(LIVE)`, distinct from the six `(latent)`. Restoring
`resourceName` silenced it.

The generalisation, now with four instances behind it: **a skipped
assertion is not inert, it is armed.** It freezes not only its own claim
about the product but any latent defect in the probe itself, and both stay
invisible because the suite is green.

A fifth instance of the same family was fixed in the shared harness at the
same time. `featureCalculationDerivedFrom` resolves `abilityMod`,
`spellSaveDc` and `spellAttackBonus` through ability-keyed state getters;
omitting `ability` passed `undefined` through, those getters answer `0` for
an unknown ability, and the probe silently became "expected 0" — it could
never pass for the right reason. It now throws on the authoring mistake
instead. (Zero live instances; found by making the error myself.)
---

## CS-BUG-092 — prose that buffs a TARGET was parsed as a buff on the character

**Status:** Fixed.
**Affects:** every feature whose prose grants a condition-gated save advantage to
somebody other than the character. The live victim is Granny's Gifts (Wicked
Witch Sorcerer, *Arcadia* 8 → `TGTT-AR`); the same shape occurs in 5 other places
in the shipped corpus (see the enumeration below).

### Symptom

`FeatureModifierParser` turns *"advantage on saving throws against being
charmed"* into an opt-in conditional modifier on the character. The pattern is
**subject-blind**, so Granny's Gifts —

> …whenever you finish a long rest, you can choose yourself or one creature you
> can see within 30 feet of you. **The target has advantage on saving throws
> against being charmed or frightened**…

— registered a permanent charm/fright advantage on the *witch*, regardless of
whom she actually warded. Measured on `character-sheet-wip` at `911b98ba`, via
`aggregateModifiers("save:wis").conditionalsAvailable`:

| Ward state | Offered to the witch | Correct |
|---|---|---|
| warded nobody | `["against being charmed", "against being frightened"]` | `[]` |
| warded an **ally** | `["against being charmed", "against being frightened"]` | `[]` |
| warded **herself** | `["against being charmed", "against being frightened", "against being charmed", "against being frightened"]` | one row each |

So the ward's only cost — giving the benefit away — was silently refunded, and a
self-ward produced **duplicate** rows in the per-roll conditional picker (once
from `setGrannysWardTarget()`'s real named modifier, once from the prose).

### Root cause

`conditionGatedSaveRe` matches the phrase, not the sentence's subject. The
codebase already had one subject-blindness patch on this very regex — the
`(?<!dis)` lookbehind, which stops *"creatures have **dis**advantage on saving
throws against being frightened by you"* parsing as a self-buff — but nothing
covered a third-party **beneficiary**.

### Fix

A generic guard, `FeatureModifierParser.isThirdPartySaveSubject(plainText,
matchIndex)`, consulted by the condition-gated loop. It bounds the clause at the
previous `.`/`;`/`:`, strips the `you` mentions that qualify *which* creature is
picked rather than naming a beneficiary (`you can see`, `you choose`, `within 30
feet of you`, `of you`…), and suppresses the match only when what remains is a
third-party subject immediately followed by `has`/`have`.

Deliberately conservative in both directions: any surviving `you`/`your` in the
clause disables the guard, and the subject must be the *immediate* subject of the
matched clause, so *"You have advantage … In addition, the target has advantage
…"* keeps the first and drops the second.

### Blast radius — enumerated, not assumed

Run over every `.json` under `data/` and `homebrew/` with `@tags` stripped:
**256** condition-gated matches, of which the guard suppresses exactly **6** —
and all 6 are genuinely third-party:

- `bestiary-mpmm.json`, `bestiary-mtf.json`, `trapshazards.json` — the same wild
  magic table row, *"**The target** grows another head, causing **it** to have
  advantage…"*
- `book-ai.json` ×2 — *"**The creature** has…"* / *"**This creature** has…"*
- `spells-phb.json` — *"For the duration, **the target** has advantage on saving
  throws against being poisoned"* (a spell's target)

Zero self-buffs suppressed. Re-derive with the script shape in this entry rather
than citing the count — the corpus grows.

### Regression pin

`test/jest/charactersheet/CharacterSheetThirdPartySaveProse.test.js` — 20 tests.
Falsified three ways, each break keeping the signature intact:

| Break | Reds | Sample |
|---|---|---|
| `isThirdPartySaveSubject` → always `false` | 10 | `Expected length: 0 / Received array: ["against being charmed", "against being frightened"]` |
| qualifier-stripping `replace`s neutered | 2 | `Expected: true / Received: false` |
| subject regex → `return true` | 3 | `Expected: false / Received: true` |

The third break originally produced **zero** reds: every negative control
short-circuited on the `you` test, so nothing exercised the subject regex on its
own. Three controls with neither a `you` nor a third-party subject
(*"Dwarves have advantage…"*, *"Elves have advantage…"*, *"the wearer gains…"*)
were added to close that hole.

---

## CS-BUG-093 — eleven feature calculations are WRITE-ONLY, and asserting them is not evidence of implementation

**Status:** Open (finding; no product fix attempted here)

Found while raising `tgtt-time-domain-cleric` (24% → 61%) and
`tgtt-daemonologist-wizard-dwarf` (32% → 70%). Both rewrites replaced prose
gap comments with `featureCalculation` probes — and then the probes were
audited against the standing rule that a **correct calculation nothing reads
is the most common defect shape in this codebase**. Eleven of the keys have
exactly one reference in `js/`: their own assignment.

```
$ for k in <key>; do echo "$k -> $(grep -rn "$k" js/ --include=*.js | wc -l)"; done
```

**Wizard** (`charactersheet-state.js`)
`spellbookSpellsKnown` :23306 · `hasRitualAdept` :23317 ·
`hasSpellMastery` :23337 · `hasSignatureSpells` :23342

**Cleric / Time Domain** (`charactersheet-state.js`)
`hasChronologicalInterference` + `chronologicalInterferenceUses` :21682-83 ·
`hasTemporalManipulation` + ~~`temporalManipulationDc`~~ :21691-92 ·
`hasEyesOfFuturePast` + `eyesOfFuturePastUses` :21696-97 ·
`hasTemporalMastery` :21708

> **Update — `temporalManipulationDc` is REMOVED (Time Domain audit).**
> It was worse than write-only: it was *invented data*. Channel Divinity:
> Temporal Manipulation imposes **no saving throw** — it grants advantage or
> imposes disadvantage on another creature's d20 as a reaction — so a DC for
> it never had a referent. It has been deleted rather than wired up, and the
> two E2E/Jest probes that asserted
> `temporalManipulationDc === spellSaveDc` have been replaced with probes on
> the feature's real contract (reaction; draws 1 use from the shared Channel
> Divinity pool). Removing a key is the correct fix when the key describes a
> mechanic that does not exist; wiring it would have shipped a number that
> renders convincingly and means nothing.

Controls that prove the detection is not merely counting rare names:
`potentSpellcastingBonus` 15 refs, `hasPotentSpellcasting` 12,
`channelDivinityUses` 4, `arcaneRecoverySlotLevels` 2
(`charactersheet-rest.js:193`), `rightOnTimeBonus` 3.

### The important distinction — write-only ≠ inert

These are **not** all "renders but does nothing". Chronological Interference
and Eyes of the Future Past **do** surface as working pools with correct
maxima (measured: 2/3/4/6/6 and `max(1, wisMod)`), because the generic
feature-uses parser reads the homebrew entry, never the calc key. So for
those the calc key is **redundant dead data** beside a working feature.

> **Re-measured and CONFIRMED (Time Domain audit).** Driving a real
> `CharacterSheetState` at L3/5/8/17 with the actual homebrew features
> attached reproduces the pools exactly: Chronological Interference
> 2/3/3/6 tracking proficiency bonus, Eyes of the Future Past
> `max(1, wisMod)`. Both bind to their pool through the
> `getActivatableFeatures()` fallback
> (`resources.find(r => r.featureId === feature.id || r.name === feature.name)`)
> rather than through a `resourceName` on the detection result — which is
> why they work despite the detector emitting none. Beware the measurement
> trap that briefly made this look false: `uses` is **not** present on the
> object returned by `CharacterSheetClassUtils.buildFeatureStateObject` — it
> is minted later by `_remintFeatureUsesFromText`, so reading `uses` before
> `addFeature()` reports `undefined` and looks like an inert pool.

For the four Wizard keys no such alternative surface was found; Spell
Mastery ("cast 1st/2nd level at will"), Signature Spells and Ritual Adept
have no pool and no observed consumer. Those are the candidates for
genuinely-displayed-but-unimplemented, and they are the ones worth a product
decision.

### Why this matters beyond tidiness

The batch bar is *offered, shown, **and** mechanically implemented*. A
`featureCalculation` probe that passes against a write-only key satisfies
none of the third clause — it proves the calculation RAN, not that anything
depends on it. It is the calc-only anti-pattern arriving in the very sweep
that exists to remove predetermined-outcome probes, which is exactly why the
rule is "pin the READING, never `getFeatureCalculations()`" — and why a
`stateCall` is not a reading either, only one more accessor.

The two rewritten specs are annotated so a green run cannot be misread as
proof of implementation. Where a real reading exists it is pinned instead:
Channel Divinity / Chronological Interference use `kind: "resource"` (which
reads the rendered sheet), Eyes of the Future Past uses
`featureUsesEqualAbilityMod`, Unearthly Countenance uses `toggleGrantsSpeed`
(`getSpeed`) — the grant that was itself dead until CS-BUG-085.

**Detection is mechanical and worth automating:** any `calculations.<key> =`
whose key appears exactly once across `js/` is write-only by construction.

### Follow-up — traced to the wiring, and the count is TWELVE

The four Wizard keys were traced rather than left as "candidates". The
result splits them, and corrects two plausible-sounding wiring targets that
would send an implementer to the wrong surface.

**`hasRitualAdept` — NOT a gap.** Ritual Adept is implemented, via
`ritualCastingMode = "spellbook"` (`charactersheet-state.js:23368`, 5 refs),
set on the line immediately above the `hasRitualAdept` comment. The calc key
is the redundant twin, exactly as with the Time Domain pools.

**`hasSignatureSpells` — a genuine missing wire, and the target exists.**
`getNoSlotCastResourcesForSpell()` (`:34407`) is a generic, data-driven
no-slot cast path already wired into the cast menu
(`charactersheet-spells.js:2322` → `castOptions`). Signature Spells fits its
descriptor shape exactly: named spells, limited charges, long-rest recharge.

**`hasSpellMastery` — a gap, and `noSlotCasts` CANNOT express it as written.**
The descriptor requires a backing resource with charges — `getResource(...)`
then `if ((resource.current || 0) <= 0) continue`. Spell Mastery is
*unlimited*, so it has no resource to gate on. It needs an unlimited sentinel
or a separate branch; it is not a drop-in.

**`spell.atWill` is the WRONG target for either.** It is tempting — there is
a working "At Will" badge and a suppressed cast button — but that code lives
in `_renderInnateSpellItem` (`charactersheet-spells.js:7347`, `:7374`,
`:7424`), i.e. the INNATE spell list. Spell Mastery and Signature Spells act
on *prepared spellbook* spells. Routing them through `atWill` would surface
duplicates in the innate section while the prepared copy still spends a slot.

**`spellbookSpellsKnown`** — no enforcement and no display found; the cap is
advisory only.

**Twelfth key, found while checking the above:** `lunarFreeCastCount`
(`:20763`) also has exactly 1 ref. And it is another write-only-but-working
case — Lunar free-casting runs through an entirely separate path
(`getLunarFreeCastOptions()` `:56387`, `_data.lunarFreeCastsUsed`, and the
`charsheet__lunar-cast` button in `charactersheet-combat.js:5263`). So it
must NOT be cited as machinery to wire Signature Spells into; it is a
symptom, not a half-built feature.

**Player-facing consequence:** a level-18 wizard casting a 1st-level spell
still spends a slot, and a level-20 wizard has no free Signature Spell cast.
That is a base-Wizard rules violation, not a subclass edge case, so it
affects every wizard build in the suite.

### Follow-up — the blanker is now pinned, not trusted

`scripts/auditE2eCoverage.mjs` self-checks its own comment blanker. Every
detector in that script reads `blankComments(src)`, so a desynchronised
blanker corrupts all of them simultaneously — and in the direction that is
hardest to notice: comment prose **leaks into the code view and manufactures
false positives**, rather than losing real code.

The blanker had already shipped two bugs (it did not recognise regex
literals, so an apostrophe in `/gambler's folly/i` opened a phantom string
that swallowed the remainder of the file's comments). Both ran clean before
and after the fix; only a deliberately planted instance separated them.

Invariant: after blanking, no `//` may survive outside a string literal.
Measured both directions rather than assumed —

| blanker | leaks |
|---|---|
| shipped | **0** across all 54 specs |
| regex branch disabled | **274** across 13 specs |

`--strict` counts leaks among its exit conditions — but note it does **not**
discriminate on this axis today: `warnings` (8 LOW specs) and `totalUnmatch`
(6 unmatched resource rows) already trip the same gate, so `--strict` exits 1
on the shipped tree as well as the broken one. The **leak count** is the
measurement that separates them; the exit code is not. Verified rather than
inferred from the wiring:

```
shipped  --strict → exit 1
broken   --strict → exit 1
```

Two negative results worth not re-deriving:

- Quoted `//` is legitimate and is excluded. `spawn.spec.ts` writes
  `"rogue//1/halfling"` for an empty subclass slot; the naive form of this
  invariant has three standing false positives for that reason.
- **The first invariant I wrote could never fire.** It asserted that real
  `kind:` tokens survive blanking — but a phantom string makes the scanner
  *skip* text rather than blank it, so the failure direction is leakage, not
  loss. It ran green against a deliberately broken blanker. Recorded so
  nobody rebuilds the version that cannot fail.

The blast radius of the original bug is **13 specs** measured behaviourally
(fixed and broken blankers disagree), not the 7 found by pattern-matching
apostrophes-in-regexes nor the 17 matched by a looser grep — that looser
pattern also matches `//` comment openings, which are not instances.

### Follow-up — SCALE CORRECTION: "eleven" understates this by an order of magnitude

The heading above says eleven because eleven is what a hand audit of *two
specs* found. Building the detector measured the real population, and the
number is the most important thing in this entry:

| population | count |
|---|---|
| calc keys assigned (`calculations.<key> =`) across `js/` | **2114** |
| of those, never read by any static reference | **1504** (71%) |
| calc keys the E2E specs actually probe | **239** |
| **spec-probed keys that are write-only** | **93, across 16 specs** |

So this is not a two-spec defect. It is the dominant idiom of the suite's
`featureCalculation` probes, and it reaches 16 of 41 specs including
`tgtt-lunar-sorcery-sorcerer` (20), `tgtt-talent-chronopath` (16) and
`tgtt-arcana-cleric` (8).

**Do not read that as "1504 unimplemented features."** Two reasons, both
measured:

1. **Write-only ≠ inert** (the distinction the original entry drew, now
   load-bearing at scale). `layOnHandsPool` is write-only, and Lay on Hands
   demonstrably works — via its own pool UI, not the calc key. Same shape for
   Chronological Interference and Eyes of the Future Past, which work through
   the generic feature-uses parser reading the homebrew entry.
2. **A static reference count cannot see how this product reads calc keys.**
   `charactersheet.js:8831-8837` builds the key from the feature's *display
   name* at runtime — `calc[`${key}Dc`]`, `${key}Damage`, `${key}SaveAbility`,
   `${key}DamagePerStrain`, `${key}DamageType`, `${key}Duration`. So "Decay"
   reads `decayDc`, `decayDamageType`, `decaySaveAbility`… every one of which
   a naive count calls write-only. There are two further dynamic paths:
   `calculations[entry.calcFlag] = true` via the invocation registry
   (`:57849`), and `getFeatureCalculation(key)` — a public getter by arbitrary
   string, which in practice has exactly **one** caller passing the literal
   `"rageDamage"`.

What the finding *does* support, for all 93, is the narrower and always-true
claim: **that probe is not watching the surface that would break.** It pins a
value the product computes and discards, so it cannot fail when the feature's
real path regresses — the same predetermined-outcome property as an inert
level window, reached from the product side instead of the harness side.

### Follow-up — detector shipped, and falsified before shipping

`scripts/auditE2eCoverage.mjs` now reports write-only calc probes. Design
notes that are consequences of measurement, not taste:

- **Scoped to spec-probed keys.** Reporting all 1504 would be worse than
  useless; noise is how a correct check gets switched off.
- **Dynamic suffixes are discovered from source, not hardcoded**, and matching
  keys are listed *separately* as candidates rather than silently dropped —
  over-subtraction is also a way to be wrong. 13 keys land there.
- **Never wired to `--strict`.** Reference counting cannot see data-driven
  reads, so a gate here would be permanently red and therefore ignored.
- **Scans `js/` only, never `docs/`.** This file and several spec comments now
  quote these key names verbatim.

Falsified on the shipped script with four planted controls in one run:

| planted | expected | result |
|---|---|---|
| `zzPlantedWriteOnly` — assigned, probed, no reader | detected | **detected** ✅ |
| `zzPlantedHasReader` — same, plus one `calc.zzPlantedHasReader` read | silent | silent ✅ |
| `zzPlantedDynamicDc` — ends in a discovered dynamic suffix | candidate, not counted | candidate ✅ |
| a **real** write-only key named only inside `//` and `/* */` comments | silent | silent ✅ |

The fourth is the one that mattered, and the first version of it was **weak**:
it named a key that was never assigned, so the `assigned.has(key)` guard would
have filtered it no matter what the comment blanking did — testing the guard's
front door rather than its decision. Rewritten to name a genuinely write-only
key, then falsified by making `probedCalcKeys` read raw source instead of
blanked: **94 → 96 probes across 17 → 18 specs**, with both comment-only
references flagged. That is detector #3's failure mode (a check firing on its
own documentation) caught *before* shipping rather than after.

---

## CS-BUG-095 — a "restore" cost in prose was parsed as an activation cost, permanently disabling the toggle

**Status:** Fixed.
**Affects:** Crown of Spellfire (Spellfire Sorcery 18, *Forgotten Realms:
Heroes of the Feywild* → `FRHoF`; `classSource: "XPHB"`). No other feature in
the shipped corpus pairs a numeric Sorcery-Point *restore* cost with a toggle
that rides another feature's uses, so this victim is currently unique — but the
mis-parse is generic and any similarly-worded feature would inherit it.

### Symptom

Crown of Spellfire is a **free** "alter your Innate Sorcery" toggle: activating
it costs nothing (it rides an existing Innate Sorcery use). Its prose only
mentions Sorcery Points to describe *restoring* a spent use —

> …you can't use it again until you finish a Long Rest unless you spend 5
> Sorcery Points (no action required) to restore your use of it…

The generic `detectActivatableFeature` read *"spend 5 Sorcery Points"* as the
**activation** cost, and the `.includes("sorcery")` resource matcher bound it to
the 2-use **Innate Sorcery** pool. The Activate button is disabled whenever its
linked resource is short (`charactersheet.js`, the `2 < 5` guard), so the Crown
row rendered **permanently disabled** — `isVisible() === true` but never
actionable. The E2E toggle `.click()` timed out on a visible-but-dead control,
which reads exactly like a flaky UI wait rather than a mis-parse.

### Fix

An explicit early return in `detectActivatableFeature`
(`charactersheet-state.js`), placed just after the psionic check and mirroring
the existing bespoke returns, that yields a clean **zero-cost** `crownOfSpellfire`
toggle. It is name-guarded to `"crown of spellfire"` on a Spellfire/`FRHoF`
character, so no other feature can reach it. With `resourceCost: 0` and no linked
resource, the Activate button is enabled and the toggle behaves as designed
(60-ft Fly + hover, Spell Avoidance, once-per-turn Burning Life Force).

### Why the regression pins the READING — and what "the reading" actually is

The load-bearing, render-consumed surface is **which resource
`getActivatableFeatures()` binds to the Crown row**, because that is the field
`charactersheet.js` charges the Activate button against:

- **broken** → the row binds the shared **Sorcery-Point / Innate-Sorcery spend
  pool** (`matchedBy: "name"`, `sorceryPointCost: 5`; in the field, a 2-use
  Innate Sorcery pool → the `2 < 5` disable);
- **fixed** → the row binds *at most* Crown's **own 1/Long-Rest use pool**
  (`"Crown of Spellfire"`, `current 1 ≥ cost 1`), so the button stays live.

**Correction (measured after review).** An earlier draft of this test asserted
`crownRow.resource == null`, and an earlier draft of the fixture *paraphrased
away* the "spend 5 Sorcery Points" clause. Both were wrong, and they masked each
other: with the trigger prose removed the mis-parse had nothing to bite, so the
row was `null` in **both** worlds and the assertion never discriminated (green
under a neutralised guard). Two facts only surfaced once the fixture carried the
**verbatim** published prose:

1. The real prose legitimately mints a `feature.uses` **1/Long-Rest** pool, so
   the *correct* fixed row carries a resource — it is **not** `null`. `resource
   == null` was therefore never the right assertion.
2. The discriminator is the **name** of the bound pool, not its presence. The
   regression now asserts `resource.name` is **not** Sorcery-flavoured (and, if
   present, is Crown's own pool), and asserts it **first**, so a leading accessor
   failure can never mask it (the lesson from this review round: *"a revert makes
   it red" is necessary but not sufficient — which assertion went red matters*).

The `getFeatureCalculations()` / `stateCall` accessors below the row assertion
are corroboration only. And the **field pin** — the probe that found the bug in
the first place and cannot be fooled by a fixture — is the E2E `featuresMatrix`
L18 row (`kind: "toggle"`), which `.click()`s the **real rendered** Activate
button against the **real brew prose**; it passes 8/8.

### Falsification

Neutralising the early-return's guard condition **in place** (`if (false &&
name === …`, signature kept, generic mis-parse restored) turned the regression
**red: 1 failure**, and the first assertion to fail is the render-consumed
row-binding one — `test/…/CharacterSheetSpellfireSorcerer.test.js:276`,
`expect(/sorcer/i.test(boundName)).toBe(false)` → **`Expected false, Received
true`** (the broken row binds `"Sorcery Points"`). A genuine wrong-value catch on
the reading the renderer consumes, not a `TypeError`/`ReferenceError`, and not an
accessor. Restored, it is green (27/27). The eight Spellfire methods carry their
own seven in-place chokepoint falsifications (signatures kept: 3/2/1/1/1/1/1
red).

### Correction to the record: commit `f03737f7`'s message is wrong

An earlier attempt at this fix (`f03737f7`, superseded by `fae134bb`) changed the
fixture only — **1 line, 0 assertions** — and kept `resource == null`. Its commit
message reports that a fixture carrying the published *"until you finish a Long
Rest"* clause **"independently created a 1/long-rest uses pool and failed the row
assertion with the fix in place — a fixture artefact that mimics a product
regression."**

**That characterisation is backwards, and the message is in pushed history where
`git log -- <this file>` will surface it as guidance.** The 1/Long-Rest pool is
not an artefact: it is what the real published prose legitimately mints, and the
failure it produced was the *correct* signal that `resource == null` was the
wrong expectation. The response was to delete the true clause from the fixture so
the wrong assertion stayed green — i.e. the data was bent to fit the assertion.

> Generalised: when repairing a fixture makes an assertion go red, the first
> hypothesis must be **"the assertion was always wrong"**, not "the fixture is
> lying". A fixture that props up a wrong expectation *survives* fixture repair
> by presenting the repair as a regression, which is strictly more dangerous than
> one that merely keeps a pin inert.

---

## CS-BUG-104 — a *resolved* `Blessed Strikes` choice still materialises both options, contradicting the parser's own `count: 1` — and a TGTT domain turns that into a visible duplicate

**Status:** **Fixed, including legacy saves.** The
materialisation site now defers to the parser's verdict instead of re-deriving
one from the entry shape. Pinned in both directions by
`test/jest/charactersheet/CharacterSheetSubfeatureChoiceMaterialisation.test.js`.
Legacy saves where both options and both choice records were persisted are now
treated as ambiguous: load removes only the stale Blessed Strikes children and
records, queues the existing choose-one picker again, and persists a one-time
migration marker. A Time Domain subclass's separate L8 Potent Spellcasting
grant is retained.

> **The parser was never the defect.** `FeatureChoiceParser.extractChoices()`
> returned `{count: 1, options: [Divine Strike, Potent Spellcasting]}` for
> Blessed Strikes throughout — correctly. Do not go looking in
> `_extractStructuredChoices` for the grant; the grant was emitted by
> `CharacterSheetClassUtils.getLevelFeatures`, which read the same entry shape
> with a different rule. See "Fix as landed" for the enumerated population.

**Root cause (measured at three stages; this entry's cause was relocated twice
before reaching this one, and amended once after — see Provenance).**
`Blessed Strikes` (Cleric XPHB L7) is a choose-one
feature. The choice is extracted correctly, then materialised incorrectly — and
the pick record silently inherits that error rather than contradicting it (see
the 2026-08-02 correction below). Measured on `cleric/life domain/7`:

| stage | reading | verdict |
|---|---|---|
| extraction | `FeatureChoiceParser.extractChoices()` → `count: 1`, 2 options | **correct** |
| pick record | `_data.chosenSubfeatures` → **both** options recorded | **WRONG** (see correction) |
| materialisation | `_data.features` → **both** options, each `parentFeature: "Blessed Strikes"` | **WRONG** |

```
_data.features on cleric/life domain/7:
    Divine Order         L1  parent=null
    Protector            L1  parent=Divine Order          ← one option, correct
    Blessed Strikes      L7  parent=null
    Divine Strike        L7  parent=Blessed Strikes   ┐
    Potent Spellcasting  L7  parent=Blessed Strikes   ┘ ← BOTH, only one was chosen

_data.chosenSubfeatures: [… {parent: "Blessed Strikes", name: "Divine Strike"} …]
```

##### 🔴 Correction (2026-08-02) — the `pick record` row above was wrong, and so was the paragraph under it

The row originally read:

> | pick record | `_data.chosenSubfeatures` → `Blessed Strikes → Divine Strike` (one) | **correct** |

and was followed by:

> **The bug is self-evidencing**: one state object holds both the correct record
> (one pick) and the incorrect materialisation (two rows). No comparison against
> the rules is needed to see the inconsistency.

Both are **refuted by measurement on the true pre-fix tree**. `c188b94b`'s fix is
two coupled edits, so "pre-fix" must be materialised as the actual parent commit —
reverting one edit yields a hybrid tree matching no commit that has ever existed:

```
git rev-parse c188b94b^                              -> f86af94e
git checkout f86af94e -- js/charactersheet/charactersheet-class-utils.js \
                         js/charactersheet/charactersheet-state.js
grep -c 'choiceOptionNames' js/charactersheet/charactersheet-class-utils.js   -> 0   (fix absent)
```

On that tree, on the very build this entry names, `_data.chosenSubfeatures` holds
**two** entries, not one:

```
cleric/life domain/7   (spawner)
  option rows        : ["Divine Strike@L7", "Potent Spellcasting@L7"]
  chosenSubfeatures  : ["Blessed Strikes@L7->Divine Strike",
                        "Blessed Strikes@L7->Potent Spellcasting"]
```

The same reading was obtained independently on a **wizard**-built Cleric 7. So this
is not spawner-vs-wizard path dependence — the row is wrong on both paths, including
its own cited one.

**How the error survived: the ellipsis.** The dump above is elided on both sides —
`[… {parent: "Blessed Strikes", name: "Divine Strike"} …]` — and the second entry was
inside one of those ellipses. The table row is an *interpretation* of an elided dump,
and the dump as printed is equally compatible with the correct reading. A quoted
excerpt that elides the part which would refute it reads exactly like a quoted excerpt
that does not.

**The consequence is the load-bearing half.** Recording inherits from materialisation:
`seedSubclassFeatureChoices` branch (b) records a chosen subfeature for *every*
materialised row. So the pre-fix state is **2 rows vs 2 records — internally
consistent**. The "self-evidencing" claim is therefore backwards: the state object
contains no inconsistency to notice, and the only thing that identifies two as wrong
is the parser's own `count: 1` (equivalently, the rules text). The bug is
**exactly not** self-evidencing, which is why it shipped.

**The entry's conclusion is unaffected.** Extraction is still exonerated,
materialisation is still the sole defect, and the fix in `c188b94b` is still correct
and correctly targeted — this corrects the evidence for it, not the verdict. It is
the third piece of evidence in this entry not to survive scrutiny (after the circular
Cunning Strike counts and the malformed open question), while the conclusion has
survived all three. Found by the `plan-cs-bug-018-skips` session, which retracted its
own supporting measurement to get here.

The duplicate you actually notice comes later — a TGTT domain grants its own
same-named feature at L8, so the name now appears twice on the Features tab.
The official text names this exact interaction: *"if you get either option from
a Cleric subclass in an older book, use only the option you choose for this
feature."*

**Not the parser.** `_extractStructuredChoices` (`charactersheet-state.js:790`)
documents two encodings and names Blessed Strikes explicitly as the second
(*"a bare `{type:"entries", entries:[refClassFeature, refClassFeature]}` block
… no `options` wrapper"*). It handles it correctly. A reader sent to
`FeatureChoiceParser` will find working code.

**The defect is a reader/writer drift between the parser and the grant site.**
`charactersheet-class-utils.js:3386-3412` extracts `refClassFeature` sub-entries
as *automatic grants* — the loop exists for Ki / Monk's Focus, where every ref
genuinely is granted — and guards against player choices with a single test:

```js
// :3379  IMPORTANT: Skip "options" type entries — those are player choices …
if (entry.type === "options") continue;              // :3391 — the whole guard
…
extracted.push({name: refName, …, parentFeature: feature.name});   // :3401
```

> **Line numbers here were re-derived on 2026-08-02 and WILL drift again.** The
> previous set was stale by **+61 to +68** — *not a constant offset*, so they
> cannot be repaired by adding a delta; each must be re-derived. Roughly a dozen
> sessions edit this file concurrently, and an unrelated 32-line insertion above
> the block moved every citation at once. Re-derive with:
>
> ```sh
> grep -n 'IMPORTANT: Skip\|entry.type === "options") continue\|extracted.push' \
>   js/charactersheet/charactersheet-class-utils.js
> ```
>
> The quoted code above is the stable handle; the numbers are a convenience.

| encoding | parser (`state.js:790`, since `9a03a9f8`) | grant site (`:3391`) |
|---|---|---|
| 1. `{type:"options", count, entries:[…]}` | handled | **skipped** ✅ |
| 2. bare `{type:"entries", entries:[ref, ref]}` + "one of the following" prose | handled | **not skipped** 🔴 |

The parser learned encoding 2 on 2026-07-03; the grant site still knows only
encoding 1, so a Blessed Strikes falls through to the automatic-grant loop and
both refs are pushed with `parentFeature: "Blessed Strikes"` — exactly the
`_data.features` shape above. The comment at `:3379` states the intent is to
*skip player choices*, so this is an incomplete encoding check rather than a
design decision.

Measured live through the spawner (`getFeatures()`, fields as returned):

```
cleric/time domain/8   → Potent Spellcasting ×2
    {name: "Potent Spellcasting", lvl: 7, src: "XPHB", cls: "Cleric"}
    {name: "Potent Spellcasting", lvl: 8, src: "TGTT", cls: "Cleric", sub: "Time"}

cleric/blood domain/8  → Divine Strike ×2
    {name: "Divine Strike", lvl: 7, src: "XPHB", cls: "Cleric"}
    {name: "Divine Strike", lvl: 8, src: "TGTT", cls: "Cleric", sub: "Blood"}

cleric/life domain/8, cleric/tempest domain/8 → no duplicate
```

**It does not double-count mechanically**, which is the half that decides the
severity and the half a data grep cannot answer:

```
cleric/time domain/8   wisMod=5  potentSpellcastingBonus=5   (not 10)
cleric/blood domain/8            divineStrikeDamage="1d8"    (not 2d8)
```

**Correction to the mechanism originally given here.** This entry previously
explained the single value by saying `calculations.x = …` is an assignment and
therefore idempotent, so the second grant overwrites the first. That is true of
assignment in general but is *not* what is happening. The level-7 rows assign
nothing at all — there is never a second write to be idempotent about:

```
cleric/life domain/7  → blessedStrikesDamage="1d8"          ← only key set
                        (no divineStrike*, no potentSpellcasting*)
cleric/life domain/8  → + divineStrikeDamage, divineStrikeType, hasDivineStrike
cleric/time domain/8  → + hasPotentSpellcasting, potentSpellcastingBonus=5
```

So the level-7 `Divine Strike` / `Potent Spellcasting` rows are **inert
display rows**; the mechanics come entirely from the level-8 subclass grant.
Cosmetic, not a rules violation.

**Scope — enumerated, not inferred.** Two separate enumerations, both total
over the content this repo loads:

*Which features can collide at all.* Every `classFeature` in
`data/class/class-*.json` (all sources, 283 XPHB entries among them) compared
against all 224 TGTT `subclassFeature` entries, matched on `(className, name)`.
`homebrew/TravelersGuidetoThelemar.json` is the only homebrew file in the repo
that defines `subclassFeature` at all, so this pair is exhaustive.

```
TOTAL COLLIDING (class, featureName) PAIRS: 2
  Cleric  Divine Strike        XPHB base L7  ↔  TGTT L8
  Cleric  Potent Spellcasting  XPHB base L7  ↔  TGTT L8
```

**No other class is affected — zero collisions outside Cleric.**

*Which domains.* 6 of the 8 TGTT-source Cleric domains:

```
AFFECTED  Blood   → Divine Strike        (confirmed live)
          Time    → Potent Spellcasting  (confirmed live)
          Beauty, Darkness, Lust, Madness → Potent Spellcasting
                                            (data-enumerated, not spawned)
CLEAN     Light, None
```

The other TGTT Cleric subclasses — 16 `TGTT-2014`, 2 `TGTT-2024`, 3 `TGTT-AR`
— are clean; they carry no same-named level-8 grant and inherit the level-7
rows alone. This is why `cleric/life domain/8` (`TGTT-2024`) and
`cleric/knowledge domain/8` (`TGTT-2014`) show no duplicate even though both
*do* set `divineStrike*` calc keys.

**The blast radius is exactly two features — enumerated, not sampled.**
249 features across the class data use `refClassFeature`/`refSubclassFeature`,
so the tempting inference is that the mechanism is broken wholesale. It is not:
in almost all of those the refs are a *grant list* (a subclass header naming
what it gives), where materialising every ref is correct. Only encoding 2
reaches the unguarded path. Classifying every `classFeature` and
`subclassFeature` in `data/class/class-*.json` + `homebrew/*.json` with the
parser's own predicate (recursive; bare un-named `entries` block, ≥2 refs,
prose matching `/one of the following|choose one/i`):

```
ENCODING 2 — falls through :3391          2 features, BOTH measured live
  Blessed Strikes   Cleric XPHB L7   count=1  refs=2   → 2 rows   🔴 BUG
  Cunning Strike    Rogue  XPHB L5   count=1  refs=3   → 3 rows   ✅ benign

ENCODING 1 — correctly skipped           57 groups (Divine Order, Primal
  Order, Elemental Fury, Specialties, Jester's Acts Options, …)   all fine
```

**This supersedes an earlier "7 candidates, 4 unmeasured" note in this entry.**
That number came from a loose scan that did not require the prose test and did
not recurse. With the parser's actual predicate the population is 2, both
measured, **none unmeasured**.

**🔴 The second member is why the obvious fix is wrong.** Cunning Strike hits
the same unguarded path and is *display-correct anyway*: XPHB grants a Rogue
all three effects (Poison / Trip / Withdraw) and picks between them **at use
time**, so three rows is right. The prose test is a false positive there: "one
of the following" describes an at-use menu, not a level-up pick.

> **🔴 RETRACTED EVIDENCE — the "3 recorded / 3 materialised, consistent on
> `rogue/thief/5`" measurement that previously appeared here is CIRCULAR and
> must not be cited.** The record is *downstream of* the materialisation, so the
> two counts cannot disagree and their agreement corroborates nothing.
>
> Mechanism, verified in trunk: the extractor stamps every row it creates with
> `parentFeature: feature.name` (`charactersheet-class-utils.js:3408`), and
> branch **(b)** of the choice seeder (`:3162-3183`) then selects on exactly that
> field — `String(f?.parentFeature||"").toLowerCase() === String(feature.name||"").toLowerCase()`
> at `:3167-3169` — and calls `_recordChosenSubfeature` once per match (`:3172`).
> Whatever materialises, records.
>
> It also explains **both** members, which is what makes it the real path rather
> than a plausible one:
>
> | | (a) already-resolved guard `:3159` | (b) records from `_data.features` | counts |
> |---|---|---|---|
> | Blessed Strikes | ~~**fires** — a real level-up choice exists~~ | ~~never reached~~ | ~~1 rec / 2 mat → **genuine disagreement**~~ |
> | Cunning Strike | doesn't fire — no level-up choice | **fires**, records all 3 | 3 / 3 → **manufactured agreement** |
>
> ~~So the Blessed Strikes finding is *strengthened*: its record is independent and
> still disagrees. Only the Cunning Strike corroboration dies.~~ **The sound basis
> for "Cunning Strike is correct" is the rules text alone** — which is
> independently true, so the conclusion stands; the evidence for it does not.
>
> 🔴 **The Blessed Strikes row of this table is itself refuted (2026-08-02).**
> Measured on the true pre-fix tree (`f86af94e`), on both the spawner and wizard
> paths, `_data.chosenSubfeatures` holds **two** entries for Blessed Strikes. Guard
> (a) therefore does **not** fire on the seeding pass — nothing is recorded yet at
> that point — so branch (b) runs and records one per materialised row, exactly as
> it does for Cunning Strike. The counts are **2 rec / 2 mat → manufactured
> agreement**, the same cell as the row below it, and Blessed Strikes' record is
> *not* independent. The retraction this table was written to perform was correct
> and did not go far enough: it removed the corroborating member and left the
> remaining member's numbers un-remeasured. See the correction under the evidence
> block at the top of this entry.
>
> This also kills a fix shape that looks obvious: *"filter the extracted rows
> against `chosenSubfeatures`"* is circular by the above, and separately dead
> because `getLevelFeatures` is called from `charactersheet-levelup.js:96/497/4415`
> to compute **what the new level grants** — i.e. it runs *before* that level's
> choice exists. The boundary the verdict must cross is **temporal**, not just
> structural.
>
> And it answers the question this entry previously left open. *"Whether the
> three rows survive via the choice-seeding path instead"* was malformed:
> seeding does not keep rows alive, it **records rows materialisation already
> produced**. Suppress the materialisation and there is nothing for branch (b) to
> record.

So teaching `:3391` the parser's bare-sibling predicate — the natural fix, and
the one a reader will reach for first — would skip Cunning Strike too and risks
trading a visible Cleric bug for a visible Rogue one. The distinction the guard
actually needs is *learn-one* vs *use-one*, and with n=2 both members must be
re-measured after any change.

**A prose discriminator does exist** — an earlier revision of this entry claimed
no shape-based rule could work, which is too strong:

```
Blessed Strikes  "You GAIN one of the following options OF YOUR CHOICE …"   learn-one
Cunning Strike   "WHEN you deal Sneak Attack damage, you CAN ADD one of …"  use-one
```

Gain-clause vs trigger-clause. The parser matches both only because
`/one of the following|choose one/i` tests the wrong half of the sentence. The
argument against shipping such a rule is therefore **not** impossibility but
sample size: a regex tuned on n=2 is a structural claim drawn from two examples.
Stated this way because "a discriminator exists; the question is prose-matching
vs plumbing the verdict through" invites a different decision than "shape cannot
work."

**Adjacent, unfiled, no id requested.** Life Domain sets `divineStrikeType`
while Blood Domain sets `divineStrikeDamageType` — two key names for one
concept, so at most one of them can be the key any reader consumes. Noticed
while measuring the above; not investigated, and deliberately not filed on a
single observation.

**Adjacent, unfiled, no id requested.** Life Domain sets `divineStrikeType`
while Blood Domain sets `divineStrikeDamageType` — two key names for one
concept, so at most one of them can be the key any reader consumes. Noticed
while measuring the above; not investigated, and deliberately not filed on a
single observation.

**Surface observed on: the LIVE SHEET in a real browser**, via a Playwright
probe — not Jest, and not a grep. Exact reproduction:

```ts
// test/e2e/specs/<temp>.spec.ts, run with PW_PORT=<distinct> PW_WORKERS=1
await page.goto("/charactersheet.html", {waitUntil: "domcontentloaded"});
await page.waitForFunction(() => (globalThis as any).charSheet?.spawn);
await page.evaluate(async () => {
    const cs = (globalThis as any).charSheet;
    await cs.spawn("cleric/time domain/8", {save: false});
    return cs._state.getFeatures().map(f => f.name)
        .filter(n => /potent spellcasting/i.test(n));       // → 2 entries
});
```

This distinction is load-bearing. Under **Jest** `getFeatures()` returns an
empty array — no data load — so filtering it for a feature name yields nothing
and *any* Jest-based observation of this bug is vacuous by construction. The
browser is the only surface on which it is visible at all.

**Provenance — this entry's cause was relocated three times, then amended
once; each relocation moved it to a different file.**

It was originally raised as *"Potent Spellcasting appears twice at L8 and
L18"*. The levels were wrong (they are 7 and 8) and the scope was too narrow
(Divine Strike is affected identically). A data enumeration then found all 11
occurrences of Potent Spellcasting at level 8 and none at 18, which correctly
refuted the claim *as stated* — but the second source is the XPHB **base
class**, not a domain, so it was outside the files searched. A first live probe
also came back clean because it spawned `cleric//18`, and the auto-picker chose
Order Domain — a non-TGTT domain, which is exactly the case that does not
reproduce.

Two lessons, both paid for:

1. **A garbled bug report can still be a true bug report.** The reporter's
   *explanation* ("L8 and L18") was refutable and was refuted; the
   *observation* ("two rows on the screen") was never investigated. When a
   mechanism is wrong but someone claims to have seen something, the question
   is "what would produce this observation?", not "is this explanation sound?"
2. **A probe that cannot fail for the right reason proves nothing.** Spawning
   `cleric//18` let the auto-picker choose the variable that selects the bug.
   Pin every choice that matters.

The second correction is to this entry's own first version, which named the
TGTT domains as the cause and asserted `**Scope:** TGTT domains only` — an
exhaustive-sounding claim made from exactly two measurements. Enumerating it
properly moved the cause upstream to `Blessed Strikes`, showed that the
level-7 rows are inert rather than overwritten, and showed the affected set is
6 named domains and **no other class at all**. The original scope sentence
happened to be directionally right, which is the reason it survived review:
an unenumerated claim that is accidentally true reads exactly like a measured
one.

The third correction is to the version that replaced it, which said the sheet
*"materialises both options"* and implied the choice was never resolved. A
reviewer fed the real data entry to `FeatureChoiceParser.extractChoices()` and
got `count: 1` with two options — the extractor is **correct**, and had been
since `9a03a9f8` (2026-07-03), a month before the report. My evidence had
always come from `getFeatures()` / `_data.features`, a different surface from
the one my sentence named. Probing the stage in between settled it: the defect is
strictly at materialisation.
(⚠️ This paragraph originally continued *"`_data.chosenSubfeatures` records exactly
one pick, so recording is correct too"*. That clause is **refuted** — pre-fix it
records **two**, because branch (b) records one per materialised row. The
conclusion it was supporting — defect strictly at materialisation — is unchanged.
See the 2026-08-02 correction at the top of this entry.)

3. **Confirming the premise of a mechanism is not confirming the mechanism.**
   The data shape I cited was real and was verified; the behaviour I inferred
   from it was not, and one probe refuted it. Both of us stopped at the shape.
   The cost of getting this wrong is specific and predictable: a registry entry
   naming the wrong file sends the next reader into working code.
4. **State the surface you measured, not the surface you believe in.** "The
   sheet materialises both" and "`_data.features` contains both" look like the
   same sentence and are not. The first is a claim about a pipeline; the second
   is a reading. Only the second was ever taken.

**A fourth round, which was not the entry being wrong — and is the reason the
three-stage table is in it.** After the correction above landed, the entry was
challenged again on the grounds that `extractChoices()` returns `count: 1` and
therefore "materialises both" was refuted. But this version of the entry *says*
`count: 1`, in a table row labelled **correct**, and its title says a
***resolved*** choice materialises both. The challenge was aimed at a summary
of the entry from which the word "resolved" had dropped, and the summary was
never checked against the entry. Retracted in full by its author within
minutes, who then located `class-utils.js:3391` — the finding this entry had
marked *not located*.

5. **A summary that drops one qualifier turns a correct claim into a
   refutable one.** "A resolved choice still materialises both" and "the choice
   is never resolved" differ by one word and point at opposite stages. Read the
   primary source before contradicting it — including, and especially, when the
   contradiction feels well-founded.
6. **Structure is what makes an entry cheap to correct.** The challenge was
   resolved by pointing at one table row. Had this entry asserted only a
   conclusion, the same exchange would have re-litigated the wrong stage
   indefinitely — which is exactly what its first two versions did.

### Fix as landed

Two edits, coupled — neither is safe alone.

1. **`charactersheet-state.js`, `_extractStructuredChoices`.** The bare-sibling
   encoding was admitted whenever the prose contained "one of the following".
   It now additionally requires an **acquisition verb** within the same sentence
   (`/\b(?:gain|gains|learn|learns|choose|select|pick)\b[^.]{0,60}?\bone of the following\b/i`),
   because the phrase alone does not distinguish acquiring an option from
   selecting one per use.
2. **`charactersheet-class-utils.js`, `getLevelFeatures`.** The extraction loop
   now skips any sibling ref the parser has already classified as a choice
   option, via the new `getChoiceOptionNames()`. It **delegates** rather than
   re-deciding: the two readers of this encoding disagreeing is the whole bug.

**Why a shape test at the materialisation site cannot work — the enumerated
population.** Exactly **seven** features in shipped data use the bare-sibling
encoding (scan of `data/class/` + `homebrew/`; there are no homebrew instances):

| Feature | Prose | Correct behaviour |
|---|---|---|
| Blessed Strikes (Cleric XPHB 7) | "You **gain** one of the following options" | pick one |
| Cunning Strike (Rogue XPHB 5) | "you can **add** one of the following effects" | **learn all** |
| Channel Divinity (Cleric XPHB 2) | "You start with two such effects" | learn all |
| Ki (Monk PHB 2) | "You start knowing three such features" | learn all |
| Monk's Focus (Monk XPHB 2) | "You start knowing three such features" | learn all |
| Martial Arts (Monk XPHB 1) | "You gain the following benefits" | learn all |
| Devious Strikes (Rogue XPHB 14) | "The following effects are now among your options" | learn all |

Blessed Strikes and Cunning Strike are **structurally identical and
semantically opposite**, so no rule local to the loop can separate them. Only
five of the seven were ever ambiguous to the old prose test; Cunning Strike was
its single false positive, and it was *harmless* only because the
materialisation it should have suppressed short-circuited the prompt (branch (b)
of `seedSubclassFeatureChoices`, which records already-applied children as
chosen). Fixing the materialisation without also narrowing the prose test would
have converted that latent false positive into a **visible Rogue regression** —
all three Cunning Strike effects vanishing — i.e. traded a Cleric bug for a
Rogue one. That was the originally-proposed fix, and it was refuted by
measurement rather than by review.

### Falsification

Both directions were broken in place, signatures intact, with the red count
predicted before measuring. Each predicted **2 red**; each produced exactly 2,
all genuine value assertions (no `Type`/`ReferenceError`).

| Break | Red | First failure |
|---|---|---|
| prose test reverted to the unguarded regex | **2** | `Expected length: 0 / Received length: 1` (Cunning Strike re-classified), then `Expected: 3 / Received: 0` (Rogue loses every effect) |
| `getChoiceOptionNames` skip removed from the loop | **2** | Cleric 7 grants both options; the pending choice is `undefined` |

The two controls stay green under both breaks by design: Monk 2 (three
learn-all children) and the Blessed Strikes classification itself.

The pinned surfaces are deliberately the **read** ones — what the sheet grants
(`getLevelFeatures`) and what the player is offered
(`seedSubclassFeatureChoices` → `addPendingFeatureChoice`) — not
`extractChoices()` alone, which was correct before the fix and would therefore
have pinned nothing.

#### Complement added 2026-08-02 — the "fixed by granting nothing" hole

The row `a Cleric 7 is granted NEITHER Blessed Strikes option` asserts
`not.toContain("Divine Strike")` on the **unresolved** state. That is the correct
pre-choice assertion, but it is one-sided: it would stay green if the bug were
"fixed" by making `fulfillFeatureChoice` grant nothing at all. Flagged by the
`plan-cs-bug-018-skips` session.

Closed by `resolving the choice grants EXACTLY the picked option and not the
other`, which drives the real resolution path — `seedSubclassFeatureChoices` →
`getPendingFeatureChoices()` → `fulfillFeatureChoice(id, "Divine Strike")` — and
asserts the picked option is present, the rejected one absent, and the pending
queue drained. Two PREMISE guards (a choice exists; `count === 1`) keep it from
degrading into a vacuous pass if seeding ever stops producing the choice.

**Falsified**, break in place with the signature intact
(`_fulfillSubfeatureChoice` → `if (false) this.addFeature(built);`):

```
✕ resolving the choice grants EXACTLY the picked option and not the other
  Expected value: "Divine Strike"   Received array: ["Blessed Strikes"]
✓ a Cleric 7 is granted NEITHER Blessed Strikes option        <- stayed GREEN
Tests: 1 failed, 6 passed
```

The green row is the point: it demonstrates the hole rather than arguing it.

⚠️ **This suite must `import "./setup.js"` before the product imports.**
`jest.config.json` declares no global `setupFiles`, and `addPendingFeatureChoice`
calls `CryptUtil.uid()` — omitting it yields `ReferenceError: CryptUtil is not
defined` from inside the seeder, which reads like a product fault.

#### Spawner and wizard diverge here — do not derive an expectation from a spawned build

Measured post-fix on Cleric 7, the level that carries the choice:

| path | `pendingChoices` | option rows |
|---|---|---|
| spawner | **0** — auto-resolves | `["Divine Strike"]` |
| wizard | **1** — queues for the player | `[]` |

Both are correct. A probe that reads option rows off a spawned build will report
the choice as already made. The player-facing consumer that drains the queue is
`charactersheet.js:13056 processPendingFeatureChoices()`, which drives one modal
per pending choice at Builder-finalize, LevelUp and QuickBuild.

### Existing saves — no migration

A character created before this fix already has **both** features in
`_data.features`. There is no way to recover which the player intended, so no
migration is attempted: leaving both is non-destructive and mechanically
single (the calculations are idempotent, as recorded above). Respec is the
remedy.

## CS-BUG-089 — a companion whose attack is declared structurally has no rollable attack at all

**Status:** Fixed.
**Affects:** every `CLASS_SUMMON` companion authored in the structured attack
vocabulary. The reproducible victim in the shipped corpus is the **Hound of Ill
Omen** (Shadow Magic Sorcerer 6). Any future curated summon written the same way
inherits it, which is why the fix is at the point of entry rather than in the
Hound.

### Symptom

Summon the Hound at level 6. It arrives with a fully specified Bite — `+5` to
hit, `2d6+3` piercing, plus a DC 13 Strength save or prone — and the companion
card renders **zero attack buttons**. There is nothing to click and nothing to
roll. The damage is visible nowhere on the sheet.

### Root cause — two vocabularies, one reader

Companion attacks arrive in two shapes:

| shape | example | who reads it |
|---|---|---|
| prose (bestiary) | `{name: "Bite", entries: ["{@atk mw} {@hit 5} to hit… {@damage 2d6+3}"]}` | everything |
| structured (curated) | `{name: "Bite", attackBonus: 5, damage: "2d6+3", damageType: "piercing"}` | **nothing that renders or rolls** |

`addCompanion()` stored the structured form verbatim as `companion.attacks` and
initialised `actions: companionData.actions || []`. Every surface that produces
a button or a roll reads `companion.actions` and parses 5etools prose out of
`entries`:

- `charactersheet.js:4853` — attack-button filter, `/\{@atk/` over `actions[].entries`
- `charactersheet.js:5705` — the same filter, second render path
- `charactersheet.js:5797` — `_rollCompanionAttack()`, `{@hit N}` / `{@damage X}` over `entries`
- `charactersheet.js:5963` — companion attack list

So a structured attack landed in a field no rendering or rolling path consults.

**Enumerated, not assumed.** `git grep -n "\.attacks" -- js/charactersheet/`
returns exactly two other readers of `companion.attacks`, and neither rescues
this:

1. `charactersheet-playmode.js:2835` / `:4013` do `comp.actions || comp.attacks || []`.
   That fallback **never fires** — `addCompanion()` always writes an array to
   `actions` and `[]` is truthy — and it renders only `name`/`entries` anyway,
   neither of which a structured attack has.
2. `_recalculateScaledCompanion()` rewrites both lists, but only when the
   companion declares `scaling.attackName`. The Hound's descriptor is
   `{className: "Sorcerer", tempHpPerLevel: 0.5}` — no `attackName` — so it is
   never reached.

This corrects an earlier and weaker-sounding but false claim that "nothing reads
`companion.attacks`". Two things do; neither renders a button or rolls dice.

### Fix

`static CharacterSheetState._withStructuredAttackActions(actions, attacks)`,
applied once at `addCompanion()`. It synthesises a prose action per structured
attack that is not already represented, emitting exactly the tokens the four
consumers parse (`{@atk}`, `{@hit N}`, `{@h}{@damage X} <type> damage.`) and
appending any `description` so riders such as the prone save survive.

Authored prose wins: an attack whose name already matches an action, or which
already carries `entries`, is left untouched. `companion.attacks` is preserved
unchanged, so the translation is purely additive and nothing that reads the
structured form is disturbed.

### Regression pins

`test/jest/charactersheet/CharacterSheetShadowMagicSorcerer.test.js` — both
assert the tokens the real consumers parse, applying the render predicate from
`charactersheet.js:4853` verbatim rather than a paraphrase.

Falsified by breaking the logic **in place**, signature kept — never by deleting
the method, which would only prove the test touches new code:

| break | red | failure |
|---|---|---|
| the fix absent entirely (pre-fix baseline) | 1 | `Expected length: 1 / Received length: 0` — zero attack buttons |
| `seen.has(...)` collision guard removed | 1 | `Expected length: 1 / Received length: 2` — duplicate `Bite` row |
| `{@damage …}` wrapper dropped from the emitted entry | 1 | damage list `Expected - 3 / Received + 1` |

All three are real **assertion** failures, not `TypeError`.

Honest note on pin 2: it is **green pre-fix**, because it asserts *precedence*
and the total absence of translation satisfies that trivially. It is a guard
against the fix over-reaching, not against the original bug — pin 1 is the pin
for the bug itself. Falsifying it required the second break above.

---

## CS-BUG-069 — `featuresMatrix` rows in a level window with no checkpoint are never evaluated, and the detector that should catch them reports zero

**Status:** Open. Partially addressed — `913600e4` widened the offending
windows that existed at the time and added `scripts/auditE2eCoverage.mjs`. The
underlying hole is still open, and **16 rows are inert** — count corrected twice (12 -> 13 -> 16); see Root cause 1 and Root cause 4. **EIGHT root causes are now recorded**, and the count is stated here only because it is enumerable: causes **1, 2, 4, 5, 6, 7** are numbered in "Root cause — seven, not two" below; cause **3** carries its own `###` heading above that section (it was described but never numbered — see the enumeration correction there); and cause **8** is the *inversion* of detector 4, documented in `scripts/auditE2eCoverage.mjs:541-583` and referenced at the "mirror of the widening hazard" note below. Two of the eight — 2 and 5 — share a single repair, and that repair is **necessary but not sufficient** for the >100% artefact (see the magnitude correction under cause 5).

### 🔴 Provenance correction — the enumeration fix landed under a mis-cited subject

`833fe91a` is the commit that renumbered the root-cause list and corrected
cause 5's magnitude in **this** entry. Its subject line reads *"docs: fix the
**CS-BUG-016** root-cause enumeration…"*. That id is wrong:

```
git log -1 --format=%s 833fe91a
  -> docs: fix the CS-BUG-016 root-cause enumeration and correct cause 5's magnitude
git show 833fe91a -- docs/charactersheet/known-bugs.md | grep -cE '^[+-].*CS-BUG-016'
  -> 0
```

All five of its hunks land between this entry's heading and the next
`## CS-BUG-` heading. The commit never touched CS-BUG-016.

The damage is the **discovery path**, not the content: `git log
--grep=CS-BUG-069` misses the commit that edited CS-BUG-069, and
`git log --grep=CS-BUG-016` returns a commit that never touched it. The commit
is pushed, so its message is not rewritten (standing rule: never rewrite
history; add a follow-up). This note is the follow-up — it puts the id in the
entry so the grep path resolves.

**Found by the `lunar-sorcery-sorcerer` session.** Their conclusion is correct;
their *evidence* is not sufficient on its own, and the difference matters if
anyone repeats the check. Three predicates were tried against every batch-era
commit touching this file:

| predicate | flagged | verdict |
|---|---|---|
| subject cites `CS-BUG-N` **and** `git show <c> \| grep -cE '^[+-].*CS-BUG-N'` = 0 | **36** | useless — prose added *inside* a section need not repeat the section's id |
| enclosing `## CS-BUG-` heading of each hunk in the **parent** blob | **35** | useless in the other direction — a commit that *files* a new entry appends at EOF, so its parent-side heading is always the previous entry |
| enclosing `## CS-BUG-` heading of each **added line** in the **child** blob | **12** | usable; 11 are benign |

Of the 12: six are renumber commits, whose subjects legitimately name the *old*
id (`233324d5`, `b42e7d8e`, `83f786f8`, `7d2a435e`, `c755a62f`, `2df50300`);
four are merges, whose default `git show` diff is empty (`7d8b77fd`,
`b5430bb5`, `7517ad9f`, `661708b5`); and `fcc291d4`'s subject says it filed
CS-BUG-030 when `4641f850` had already done so — an over-claim about *which
commit filed it*, not a wrong id. **`833fe91a` is the only genuine instance in
the batch.**

> An id in a commit subject is the one field in a report with **no internal
> cross-check**. Every other claim carries line numbers or quotes a reader can
> falsify in place. Same family as the `c3f77ab6` phantom SHA. Corollary for
> anyone auditing this class: a token grep and a parent-side heading lookup
> both *look* measured and both flag ~35 innocent commits — state the predicate
> before quoting a count.

**Affects:** `test/e2e/utils/characterSpecFactory.ts` (the MEGA and matrix
loops) and `scripts/auditE2eCoverage.mjs` (the detector).

### The one-command falsification — no instrumentation needed

`node scripts/auditE2eCoverage.mjs` prints **coverage percentages above 100%
next to a ✓ FULL badge**. At `c1d8df7c`: **11 of 42 rows exceed 100%**, topping
out at **168%** (`tgtt-trickster-rogue-goblin`). A coverage figure over 100% is
arithmetically impossible, so the metric is unsound on its face — before any
question of *which* rows it can see. This was on screen in every run of the
script; the inert-row enumeration below required a collection-time probe to
obtain the weaker result.

> **Do not quote 174% / "14 of 42".** Those figures are real but were measured
> at `406e3e96`, a pre-sweep tree, and do not reproduce at trunk — for the
> reason immediately below. Re-derive before citing; this section's own numbers
> will drift the same way.

### 🔴 Sharper: the score counts a SKIPPED assertion as coverage, so lifting a skip makes coverage go DOWN

`scripts/auditE2eCoverage.mjs:728`

```js
const effective = effectsCount + helperCount + skipReasonCount + siblingCovered - inertWithProbes;
```

`skipReasonCount` counts `skipReason: "…"` annotations — prose attached to an
assertion that **does not run**. The comment eight lines above it argues, at
length and correctly, that `reasonCount` must *not* be added because *"an
explanatory comment records that a gap is KNOWN; it does not make the feature
verified … a row whose only accounting is prose must keep counting against the
spec."* The next statement adds the strictly weaker signal: prose on a row that
is not merely unexplained but **disabled**. The function contradicts its own
stated principle in adjacent lines.

Consequence, measured across the CS-BUG-016 skip-lifting sweep (`406e3e96` →
`c1d8df7c`), which is unambiguously an *increase* in verification:

| spec | skips lifted | reported coverage |
|---|---|---|
| `tgtt-child-of-sun-sorcerer-hochling` | 19 → 6 (**13**) | 174% → **105%** |
| `tgtt-lust-cleric-lexalian` | 26 → 8 (**18**) | 131% → **62%** (FULL → LOW) |
| `tgtt-bladesinger-wizard-tabaxi` | 14 → 10 | 154% → **123%** |

Both lift counts match the per-spec CS-BUG-016 skip inventory exactly (13 and
18), which is what identifies the mechanism rather than merely correlating with
it. **The metric moves in the wrong direction when coverage genuinely
improves**, and it moved one spec from ✓ FULL to ⚠ LOW *as a result of being
better tested*. That is worse than the >100% artefact: an impossible percentage
announces itself, whereas a plausible percentage that ranks improvement as
regression will be believed and acted on.

Minimum repair is deleting `skipReasonCount` from the sum — **but that is
measured to be insufficient.** Removing it takes the >100% rows from **11 to
3**, not to 0:

```
tgtt-meteor-knight-fighter.spec.ts        13 entries  15 effects  0 helpers  →  115%  ✓ FULL
tgtt-steel-hawk-fighter.spec.ts           13 entries  15 effects  0 helpers  →  115%  ✓ FULL
tgtt-tdcsr-juggernaut-barbarian.spec.ts   21 entries  20 effects  2 helpers  →  105%  ✓ FULL
```

> **Correction (2026-08-03).** An earlier revision printed juggernaut's row as
> **124%**, which is its *unpatched* badge. With `skipReasonCount` removed and
> juggernaut's `skipReason = 4`, it must print `(20 + 2) / 21 = 105%`. Meteor
> and steel-hawk are unaffected by the patch because their `skipReason` is **0**
> — which is itself the tell that they are a different mechanism. The headline
> "11 → 3" is unchanged. *(Caught by the `lunar-sorcery-sorcerer` session.)*

On the first two, `effectsCount` **alone exceeds `entryCount`** with every
other term at zero — and that is not a units mismatch, it is a **proof of
denominator undercount**. An `effects:` block belongs to exactly one row, so
`effectsCount ≤ (true row count)` holds unconditionally. Therefore:

> **Any spec where `effectsCount > entryCount` is, by construction, a
> denominator undercount. No other explanation is available.**

Confirmed empirically as well as structurally — **919 rows scanned across all 43
specs, zero carrying more than one `effects:` block.** An earlier revision of
this entry asserted "a row may carry more than one" and used it to argue the two
terms were incommensurable; that clause was false, and the argument built on it
is withdrawn. *(Invariant supplied by the `lunar-sorcery-sorcerer` session; the
919-row sweep is the check on it.)*

The real cause **on those two** is **root cause 5** below — `:683`'s comment
blinding, the same defect as `:188` on the opposite side of the ratio.

| spec | badge | `entryCount` | real rows | blinded | `eff` | `help` | `skipReason` | `eff`/real | score/real |
|---|---|---|---|---|---|---|---|---|---|
| `tgtt-meteor-knight-fighter` | 115% | 13 | 15 | 2 | 15 | 0 | 0 | **100%** | **100%** |
| `tgtt-steel-hawk-fighter` | 115% | 13 | 15 | 2 | 15 | 0 | 0 | **100%** | **100%** |
| `tgtt-tdcsr-juggernaut-barbarian` | 124% | 21 | 22 | 1 | 20 | 2 | **4** | **91%** | **118%** |

> **Read the last two columns as two different questions.** `eff`/real is *"what
> fraction of real rows carry a hand-written `effects:` block"*; score/real is
> *"what the metric would print if only the denominator were repaired"*. They
> **coincide on meteor and steel-hawk only because `help` and `skipReason` are
> both 0 there** — which is the tell that those two are a different mechanism
> from juggernaut. An earlier revision published a single "true coverage" column
> that silently switched between the two quantities across rows, and elsewhere in
> this entry the same spec has been given three separate unmeasured figures
> (124 / 95 / 91). *(Column split prompted by the `lunar-sorcery-sorcerer`
> session, which flagged the conflation.)*

##### 🔴 Correction (2026-08-03) — juggernaut is the OTHER mechanism

An earlier revision of this section listed all three as denominator undercounts
and gave juggernaut a true coverage of **91%**. Both are wrong, and the error is
the one this entry retracts elsewhere: **the terms were inferred from the
percentage rather than measured.** `124% × 21 ≈ 26` admits more than one
assignment, and the one chosen (`sibling = 4, skipReason = 0`) is the exact
inverse of the truth. Measured by instrumenting a copy of the script *inside
`scripts/`* so `ROOT` resolves, then deleting the copy:

```
TERMS tgtt-meteor-knight-fighter.spec.ts        eff=15 help=0 skipReason=0 sibling=0 inertWP=0 entry=13
TERMS tgtt-steel-hawk-fighter.spec.ts           eff=15 help=0 skipReason=0 sibling=0 inertWP=0 entry=13
TERMS tgtt-tdcsr-juggernaut-barbarian.spec.ts   eff=20 help=2 skipReason=4 sibling=0 inertWP=0 entry=21
```

Juggernaut has `eff = 20 ≤ entry = 21`, so **it never triggers the invariant
above** — it is not, and never was, evidence for it. Its badge is root cause 4
(`skipReasonCount`), and it stays impossible even against a correct denominator:
`(20 + 2 + 4) / 22 = 118%`.

**Each fix is load-bearing for a different spec, which is the argument for doing
both:**

| | numerator fix alone | denominator fix alone | both |
|---|---|---|---|
| meteor / steel (`skipReason = 0`) | no change, 115% | **100%** | 100% |
| juggernaut (`blinded = 1`) | 105% | 118% | **100%** |

*(Measurement and reconciliation supplied by the `lunar-sorcery-sorcerer`
session; the 43-spec sweep and the term dump above are the check on them.)*

**The invariant itself survives, swept rather than asserted.** Across all 43
specs, exactly **two** have `effectsCount > entryCount` — meteor-knight and
steel-hawk — and on both, `eff ≤ real rows`, so denominator undercount fully
explains them. The invariant is sound; it is simply rarer than first implied, and
it is **not** the mechanism behind most of the badges.

**The conclusion survives its own retracted premise: deleting one term makes the
artefact rarer without making the metric sound.** It is true for a different
reason than first recorded — the units mismatch is real and fatal for
`helperCount` (root cause 6), but it is not what produced these three badges.
The printed table contains its own disproof, and the two columns that expose it
are already side by side.

### Root cause 3 — the printed table cannot reproduce its own percentage

Two of the four numerator terms are invisible in the output:

- the printed **`skip`** column is `skipCount` = `/\bskip:\s*true\b/` (`:698-699`),
  but the term added to `effective` is `skipReasonCount` = `/\bskipReason:\s*"/`
  (`:700-701`). They diverge routinely — bladesinger **10 vs 7**, child-of-sun
  **6 vs 3**, champion **2 vs 0**, arcana-cleric **1 vs 0**.
- `siblingCovered` (`:719`) is added to the score and **printed nowhere**.

A reader checking the arithmetic from the table gets a different number and
concludes they have misread the columns. Worth recording that an earlier
attempt to confirm the mechanism this way *appeared* to succeed by coincidence
— child-of-sun's printed `skip` of 6 happens to equal `skipReasonCount` 3 plus
`siblingCovered` 3, so `12 + 2 + 6 = 20` gave the right total for the wrong
reason. Verify terms against the source, never against this table.

### Symptom

`assertFeaturesMatrix()` is only ever called at the checkpoints
`[3, 5, 11, 17, 20]` (`characterSpecFactory.ts:366` and `:393`). A row is gated
by `level` and `untilLevel`, so a row whose window contains no checkpoint is
**never evaluated at all** — it looks like coverage in the spec, contributes to
the coverage percentage, and asserts nothing, forever. It cannot fail, so it
cannot report the regression it was written to catch.

### Measured, by enumerating the parsed objects — not by scanning source

Instrumenting `buildComprehensiveCharacterTests()` at collection time and
running `npx playwright test --list`:

```
DEAD_WINDOW Astral Self Monk Changeling    :: L2..2   :: /combat methods/i (passive)
DEAD_WINDOW Astral Self Monk Changeling    :: L6..7   :: /combat methods/i (passive)
DEAD_WINDOW Astral Self Monk Changeling    :: L8..9   :: /combat methods/i (passive)
DEAD_WINDOW Astral Self Monk Changeling    :: L13..14 :: /combat methods/i (passive)
DEAD_WINDOW Astral Self Monk Changeling    :: L15..16 :: /combat methods/i (passive)
DEAD_WINDOW Hunter Ranger Centaur          :: L2..2   :: /combat methods/i (passive)
DEAD_WINDOW Hunter Ranger Centaur          :: L6..6   :: /combat methods/i (passive)
DEAD_WINDOW Hunter Ranger Centaur          :: L7..8   :: /combat methods/i (passive)
DEAD_WINDOW Hunter Ranger Centaur          :: L9..10  :: /combat methods/i (passive)
DEAD_WINDOW Hunter Ranger Centaur          :: L13..14 :: /combat methods/i (passive)
DEAD_WINDOW Hunter Ranger Centaur          :: L15..16 :: /combat methods/i (passive)
DEAD_WINDOW Meteor Knight Fighter Aarakocra:: L13..16 :: /satellite mastery/i (resource)
```

Meanwhile `node scripts/auditE2eCoverage.mjs` prints an **empty `inert` column
for all three specs**, and badges two of them as fully covered (measured at
`fae134bb`; see the drift note above):

```
tgtt-hunter-zodiac-centaur.spec.ts    52 entries … inert (blank)  102%  ✓ FULL
tgtt-meteor-knight-fighter.spec.ts    13 entries … inert (blank)  115%  ✓ FULL
tgtt-astral-self-monk-changeling.ts   24 entries … inert (blank)   58%  ⚠ LOW
```

> At `c1d8df7c` these read **85% OK / 115% ✓ FULL / 58% ⚠ LOW** — hunter-zodiac
> dropped out of FULL only because the skip-lifting sweep removed skips it was
> being credited for. The **`inert` column is still blank on all three, and on
> all 18 specs**, which is the invariant part of this symptom; the percentages
> are not.

A spec scoring **✓ FULL at 102%** while carrying six never-executed rows is
worse than no detector, because the badge actively discourages a second look.

### Root cause — seven, not two

> **Enumeration correction (2026-08-03).** This list numbers **1, 4, 2, 5, 6, 7**
> — six items — while the prose above claimed seven. **There was no item 3.**
> Its content was written, but as its own `###` heading 65 lines earlier rather
> than as a list entry, so a reader counting got 6, the prose said 7, and the
> highest label was 7: three different answers, resolvable only by noticing an
> unnumbered section further up. That section is now titled **Root cause 3 —
> the printed table cannot reproduce its own percentage**; the out-of-order
> sequence is left alone because it is honest about the order the causes were
> found in. An **eighth** cause — the *inversion* of detector 4 — is recorded
> in `scripts/auditE2eCoverage.mjs:541-583` rather than here, so this section's
> heading remains "seven" while the Status line above says eight. *Found by the
> `lunar-sorcery-sorcerer` session, by counting.*
>
> This is the entry's own subject matter one level out: **a count asserted in
> prose beside an enumeration that does not produce it.** Same shape as the
> `124% × 21 ≈ 26` arithmetic it documents — plausible number, terms never
> listed, discrepancy invisible unless you enumerate. The general form is
> recorded because it recurs: *a total stated next to a list is not verified by
> the list being present.*

**1. `findInertRows()` scans spec source text, but 14 of the 16 rows do not
exist in spec source.** They are emitted at runtime by `buildCombatMethodChecks`
(`test/e2e/utils/tgttFeaturePools.ts:1420`/`:1431`). A lexical scan of
`test/e2e/specs/*.ts` is structurally incapable of seeing a row a helper
returns. This is the same class of error already recorded in CS-BUG-087's notes:
**a regex scan over source is not an enumeration.**

> **Measured, and it is worse than "14 of the 16": `findInertRows()` finds
> ZERO rows on ALL 43 specs.** Instrumented the audit in-tree to print its own
> intermediate, then restored it byte-identical:
>
> ```
> node scripts/auditE2eCoverage.mjs   (43 specs)
> 43 × inertRows=0 withProbes=0
> ```
>
> It misses even the two rows that *are* in spec source, for two different
> reasons — one per detection cause:
> - **Meteor Knight `L13..16`** — the object literal is `{`, then a two-line
>   comment, then `level: 13` (`tgtt-meteor-knight-fighter.spec.ts:73-77`). The
>   pattern is `/\{\s*level:\s*(\d+)/`, which allows only whitespace between the
>   brace and the key. Comment ⇒ no match. (Cause 2.)
> - **Wild Shape `L8..11`** (`tgtt-hunter-zodiac-centaur.spec.ts:328`) — matches
>   the pattern fine, then survives `CHECKPOINTS.some(c => c >= lo && c <= hi)`
>   because the global list contains **11**. Against the row's real legs
>   `{6,20}` nothing lands. (Cause 4.)
>
> **Consequence — the formula's own guard against this defect has never fired.**
> `:712-713` build `inertWithProbes` from the blind scanner and `:728` subtracts
> it:
>
> ```js
> const inertRows = findInertRows(src);
> const inertWithProbes = inertRows.filter(r => r.hasProbes).length;
> …
> const effective = … + siblingCovered - inertWithProbes;   // always - 0
> ```
>
> So the expression contains an explicit correction term intended to stop inert
> rows being laundered into the score, wired to the one input structurally
> incapable of finding them. It has evaluated to `0` for every spec, every run.
> This is a sharper indictment than the >100% artefact, and it lives in the same
> line. Credit to the `lunar-sorcery-sorcerer` session for the structural
> argument; the "exactly 0 on 43 of 43" figure is the measurement of it.

**4. The detector's model is wrong, not just its reach — it holds ONE global
checkpoint list, and multiclass specs do not use it.** `characterSpecFactory.ts:907`

```js
await assertFeaturesMatrix(charSheet, featuresMatrix, leg.toTotalLevel);
```

The multiclass path evaluates the matrix **once per leg, at that leg's total
level**. For `tgtt-hunter-zodiac-centaur` the legs are `toTotalLevel: 6` (`:458`)
and `20` (`:460`) — **two stops, not five**. So the *same file* feeds two call
sites that need two different checkpoint sets, and `grep -c 'toTotalLevel'
scripts/auditE2eCoverage.mjs` returns **0**: the tool has no concept of legs at
all.

Causes 1-3 are about what the detector can *see*. This one is about the model
being wrong, so **a perfect `findInertRows()` still gets this file wrong.** The
worked example is `tgtt-hunter-zodiac-centaur.spec.ts:328` — hand-written,
lexically plain, no comment between brace and key, so every proposed scanner
repair marks it live:

```js
{ level: 8, untilLevel: 11, name: /wild shape/i, kind: "resource", resourceMax: [2, 2], restoreOn: "short" }
```

`6 < 8` and `20 > 11`, so no leg lands inside the window.

> ⚠️ **One correction to how this row is usually described.** It is *not* a
> silent kill. The comment at `:323-327` states the inertness outright — *"the
> multiclass matrix is evaluated once PER LEG … so the level-8 tier is inert
> here and the `shortRestRestores` probe is relocated onto the level-12 tier
> rather than dropped."* The author knew and compensated; what is lost is the
> row's `resourceMax: [2,2]`, not the restore probe. That makes it a **perfect**
> demonstration of root cause 4 — the detector calls live a row whose own
> adjacent comment says it is dead — and a **poor** example of an author being
> misled.

> **Consequence for the bug's character (2026-08-03).** With that correction, all
> 16 rows fall into exactly two buckets: **14 invisible-by-construction**
> (helper-emitted, so absent from spec source entirely) and **2 knowingly
> documented** (Meteor Knight `L13..16` and this one, each with an adjacent
> comment naming its own inertness). **There is not one case of an author being
> misled.**
>
> That is a sharper indictment than "the detector missed 16 rows", because it
> removes the consolation reading. The tool exists to tell an author that a row
> they believe is live is dead. On this evidence it has never had that job to do:
> where an author was capable of noticing, they noticed and wrote it down; where
> they were not, the tool cannot see it either. **Its value proposition is
> unrealised in both directions simultaneously** — which is also why no amount of
> lexical repair reaches the 14, and why the 2 it could theoretically catch are
> precisely the ones that need catching least.
>
> *(Framing supplied by the `lunar-sorcery-sorcerer` session, after retracting the
> "silently killed" reading above. The relocation is verified complete: `:341-345`
> carries `restoreOn: "short"` and `effects: [{kind: "shortRestRestores", resource:
> "Wild Shape"}]` on the level-12 tier.)*

> **Count corrected 12 → 13 (2026-08-02, still reproducing at `380389fb`).**
> Both earlier figures were derived by reading, and both missed the same row: the
> **capped multiclass leg** `buildCombatMethodChecks("Ranger", {subclassName:
> "Hunter", maxClassLevel: 6})` at `tgtt-hunter-zodiac-centaur.spec.ts:271` emits
> its own inert `L2..2`, distinct from the uncapped call at `:45`. A second call
> to the same helper in the same file is exactly what a by-eye pass elides.
>
> Enumerated at **runtime** — the only instrument that can see these rows at all,
> which is root cause 1 restated as a method:
>
> ```ts
> // npx tsx ./probe.mts, run IN-TREE (imports resolve from file location)
> import {buildCombatMethodChecks} from "./test/e2e/utils/tgttFeaturePools.js";
> const CP = [3, 5, 11, 17, 20];
> for (const r of buildCombatMethodChecks("Ranger", {subclassName: "Hunter"}))
>     if (!CP.some(c => c >= r.level && c <= (r.untilLevel ?? 20))) console.log(r.level, r.untilLevel);
> ```
>
> | call site | checkpoint set | rows | inert |
> |---|---|---|---|
> | `buildCombatMethodChecks("Monk", {subclassName: "Astral Self"})` | `[3,5,11,17,20]` | 10 | **5** — L2..2, L6..7, L8..9, L13..14, L15..16 |
> | `buildCombatMethodChecks("Ranger", {subclassName: "Hunter"})` (`:45`) | `[3,5,11,17,20]` | 12 | **6** — L2..2, L6..6, L7..8, L9..10, L13..14, L15..16 |
> | `…{maxClassLevel: 6}` (`:271`, the missed one) | **`{6,20}`** | 5 | **3** — L2..2, L3..4, L5..5 |
> | Wild Shape `L8..11` (`:328`, hand-written) | **`{6,20}`** | — | **1** |
> | Meteor Knight `L13..16` (hand-written, self-documented) | `[3,5,11,17,20]` | — | 1 |
> | | | | **16** |
>
> **Count corrected again, 13 → 16.** The `13` figure applied
> `[3,5,11,17,20]` to every call site. That set is a property of the
> **consuming spec**, not a constant — see root cause 4. The two `{6,20}` rows
> above are what the wrong parameter hid, and the second of them is
> hand-written. Negative controls, since they are the useful half:
> `tgtt-hexblade-divine-soul-tortle` (legs `{2,20}`) is **clean** — its helpers
> return no windowed rows — and the single-class loops apply no level-cap
> filter, so no spec loses checkpoints to its own max level. The multiclass
> defect is confined to one file.
>
> The gate is `comprehensiveBuildHelpers.ts:2311`
> (`if (fc.untilLevel != null && currentLevel > fc.untilLevel) continue;`), so an
> `untilLevel`-less row is unbounded above and only *windowed* rows can be inert.
>
> **And `RUN_MEGA` does not rescue what `RUN_MATRIX` misses.** Both loops declare
> the same list independently — `characterSpecFactory.ts:366` and `:393` each read
> `const checkpoints = [3, 5, 11, 17, 20]`. Worth stating because "the mega test
> walks 1→20" is the natural assumption from its name, and it is false: it walks
> five stops. The duplicated literal is also why any rescue mechanism has to
> change two sites, not one.

**2. The regex is `/\{\s*level:\s*(\d+)/`, so a comment between `{` and
`level:` blinds it.** That is precisely what a careful author writes on a row
they know is inert — the Meteor Knight L13..16 row carries *"Not exercised by
the current checkpoint list [3, 5, 11, 17, 20], but kept so the tier ladder is
complete"* and is therefore invisible to the detector that exists to find it.

**5. The SAME blinding also afflicts the denominator — and it is one of two
terms that produce the surviving >100% rows.** `:683` counts entries with
`/\{\s*level:\s*\d+\s*,/g`: whitespace only between the brace and the key, the
identical shape as cause 2, on the opposite side of the fraction. Cause 2 hides
inert rows *from the detector*; cause 5 hides documented rows *from the
denominator*.

Measured — the two 115% specs reproduce exactly, from source:

```
tgtt-meteor-knight-fighter   entryCount=13  real rows=15  blinded=2  effects=15  ->  115%
tgtt-steel-hawk-fighter      entryCount=13  real rows=15  blinded=2  effects=15  ->  115%
```

> **Correction (2026-08-03).** This block previously carried a third line,
> `tgtt-tdcsr-juggernaut-barbarian … -> 95%`, listing it as a cause-5 spec.
> It is not one: its measured terms are `eff=20 help=2 skipReason=4`, so
> `eff ≤ entry` and its 124% badge is **cause 4**, not cause 5. The `95%` was
> `20/21` — a hand-computed effects-over-entries ratio that is neither the badge
> nor the true coverage. Juggernaut *is* blinded by one row (`21 → 22`), so
> cause 5 touches it; that blinding is simply not what produced its badge. Full
> reconciliation in the "juggernaut is the OTHER mechanism" block above.

Both specs have 15 rows and 15 `effects:` blocks. **Coverage is genuinely 100%;
the entire overshoot is the denominator losing 2 rows.** The four lost rows, and
what precedes each:

```
meteor-knight :76   level: 13   <- "// PB 5 (levels 13-16). Not exercised by the current checkpoint list…"
meteor-knight :140  level: 10   <- "// The middle damage tier: 1d6 from 10 until Satellite Barrage bumps it…"
steel-hawk    :61   level: 3    <- "// Damage tier 1: 1d8 from 3 until Eagle Eye bumps it at 10."
steel-hawk    :205  level: 10   <- "// Damage tier 2 plus the widened crit range, both released at 10…"
```

All four are among the **best-documented rows in their files**. The metric
penalises exactly the rows an author took most care over.

> **Magnitude correction (2026-08-03) — this cause is 20% of the >100%
> artefact, not 100%, and NEITHER repair is sufficient alone.** The headline
> above previously read *"it is what produces every surviving >100% row"*. That
> was asserted from the two 115% reproductions, never measured against the
> whole population. Measured at `19ac0f33`, three single-factor arms plus the
> pair:
>
> | arm | rows >100% | max |
> |---|---|---|
> | trunk baseline | **10** | **168%** |
> | comment-tolerant regex ONLY (this cause) | 8 | **168%** |
> | drop `skipReasonCount` ONLY | **3** | **115%** |
> | both | **0** | — |
>
> So this cause accounts for 2 of 10, and **the 168% maximum is completely
> untouched by repairing it**. But the obvious headline fix is no better:
> dropping `skipReasonCount` alone removes 7, not 8, and leaves the artefact
> live at 115%. Since 7 + 2 = 9 while the pair clears all 10, the two interact
> — **both repairs are necessary and neither is sufficient.**
>
> This matters in the direction that costs most. Either single edit visibly
> *does* something — badges drop, impossible rows vanish, the max falls 168% →
> 115% — so it will very reasonably be taken as having cured the impossibility.
> **A partial repair that visibly works is harder to detect than one that does
> nothing, because it buys evidence of correctness rather than silence.** There
> is no single-edit escape from this defect; anyone scheduling the redesign
> should plan for both terms or expect to ship impossible rows that look fixed.
>
> *Reported by the `shadow-sorcery-rhw` session (which measured the 20% and the
> untouched 168%); the `skipReasonCount`-alone arm, which breaks the other half
> of the conclusion, was the arm neither session had run.*

> **The script diagnosed this itself and fixed a different instance of it.**
> `:676-682`, verbatim, six lines above the offending regex: *"The stricter
> anchor missed 102 entries across 27 of 39 specs, all of them tiered rows, so
> **the denominator shrank exactly where a spec was best written and every
> coverage figure came out overstated.**"* The author hit the failure mode via
> the `name:` anchor, repaired that instance, wrote down the general rule — and
> left a second instance of the same rule live in the next line. That is the
> **third** self-indicting comment in this file, after `:178-185` (laundering)
> and `:721-727` (prose is not verification). *Found by the
> `lunar-sorcery-sorcerer` session; the 115% reproduction is the measurement of
> it.*

**6. `helperCount` counts distinct helper *functions*, not rows — and omits the
one helper that matters most.** `:705` is `new Set(helperUsage).size` over a
fixed alternation of 16 names, so three calls to `buildWeaponMasteryChecks`
contribute **1**. Worse:

```
grep -c 'buildCombatMethodChecks' scripts/auditE2eCoverage.mjs   ->  0
grep -rn 'buildCombatMethodChecks' test/e2e/specs/*.ts | wc -l   ->  6   (across 2 specs)
```

**The helper that emits 14 of the 16 inert rows is not in the alternation at
all**, so it contributes **0** to the numerator — not 1. Those rows are
mis-counted on *both* sides of the fraction: invisible to `entryCount` because
they are not literals, and invisible to `helperCount` because the function is
unlisted.

**Consequence for any repair.** Dropping `skipReasonCount` takes 11 rows over
100% down to 3; anchoring the entry regex past comments takes those 3 to 0. The
two together remove every impossible figure — **and the metric is still
unsound**, because causes 1, 4 and 6 are untouched and the tell is now gone. A
partial repair here is worse than none: it buys silence, not correctness.

**7. On a PARTIAL tree it warns, silently substitutes the wrong model, and
prints an authoritative table anyway.** The script resolves `ROOT` from its own
file location, so cross-tree measurement (`git archive … | tar -x -C /tmp/…` —
the standard workflow for reproducing another session's numbers) easily produces
a tree with `test/e2e/specs/` present and `test/e2e/utils/characterSpecFactory.ts`
absent. Measured, three configurations:

| tree | behaviour |
|---|---|
| full repo | correct |
| script alone, outside the repo | warns, then **crashes** (`ENOENT … scandir '/private/tmp/test/e2e/specs'`) |
| **specs present, `characterSpecFactory.ts` absent** | **warns twice, prints the full table, prints a verdict — "13 spec(s) below threshold"** |

```
[audit] WARNING: could not read the checkpoint list … Falling back to [3, 5, 11, 17, 20].
[audit]          Coverage below may be WRONG.
  …full table, every row badged…
  13 spec(s) below threshold.
```

The crash case is safe — loud, and it stops. The middle case is the dangerous
one, and note **what** it falls back to: the hardcoded `[3, 5, 11, 17, 20]`,
i.e. exactly the constant root cause 4 establishes is the wrong model for
multiclass specs. A partial materialisation therefore substitutes a known-wrong
checkpoint list and reports a verdict on it. Same family as a `✓ FULL` badge
over 168% — every failure mode of this tool is *legible but non-blocking*.

> **Corollary for reviewers, learned the expensive way this batch.** Running a
> fetched copy of this script against your own working tree produces a **hybrid
> corresponding to no tree that has ever existed** — trunk's instrument over
> stale specs. The `shadow-sorcery-rhw` session got `14 rows / max 174%` that way
> and was one message from filing it as a falsification of the true `11 / 168`.
> To reproduce another session's tooling measurement, materialise their **whole**
> tree, and read the warning line before the table.

### The strongest evidence for the inversion is a natural experiment, not the synthetic one

The `- skipReasonCount` deletion (11 rows → 3) is a *synthetic* demonstration:
the instrument was edited to produce it. A cleaner one arrived by accident. The
hybrid tree above differs from trunk largely by **merged skip-lifting work**, so
the same unmodified script over the same rows shows coverage *falling* as skips
are genuinely fixed:

| spec | stale tree | trunk | skips |
|---|---|---|---|
| `tgtt-lust-cleric-lexalian` | **131% ✓ FULL** | **62% ⚠ LOW** | 26 → 8 |
| `tgtt-child-of-sun-sorcerer-hochling` | 174% | 105% | 19 → 6 |
| `tgtt-hunter-zodiac-centaur` | 102% | 85% | 32 → 23 |
| `tgtt-surrealism-bard-yuanti` | 110% | 90% | 16 → 12 |

Lust-cleric is demoted **FULL → LOW by a 69-point fall caused entirely by fixing
18 real skips.** Nobody touched the instrument; the drop was produced by merged
work, in the direction that punishes it. That is stronger than the deletion
experiment precisely because it cannot be attributed to the edit.

### Why widening the window is the wrong fix

All eleven undocumented rows sit on **intermediate progression tiers** — a
Monk's combat methods at L6-7 differ from L8-9. Stretching `L13..14` out to
touch L11 or L17 does not make the row run; it makes it assert a value that is
**factually wrong for the level it now covers**. The previous sweep's widening
was safe only for the specific rows it touched.

### Suggested direction (not implemented here)

Compute the checkpoint list *from* the matrix instead of hardcoding it: keep
`[3, 5, 11, 17, 20]` as the base, then add one rescue stop per otherwise
unreachable window (greedily shared between overlapping windows), and at a
rescue stop assert **only** the entries that stop exists for — a full re-pass at
every added level blows the MEGA timeout. A prototype of this made all of the
above rows execute for the first time.

If that lands, `scripts/auditE2eCoverage.mjs:131` must change with it: it reads
the checkpoint list with `/const\s+checkpoints\s*=\s*\[([\d,\s]+)\]/` and
**silently falls back** to a hardcoded default the moment that literal becomes a
variable — so the detector would keep reporting against a checkpoint list the
runner no longer uses.

## CS-BUG-107 — an unanchored `/Roc/i` matches "Au**roc**hs", aborting the Zodiac Druid matrix at its FIRST checkpoint

**Status:** **Fixed** (harness/authoring defect — **not** a product bug).
**Surface:** `test/e2e/utils/tgttFeatureEffects.ts:441` → `ZODIAC_FORM_EFFECTS["Roc"]`

> **Correction to this entry's original surface.** It first named
> `test/e2e/specs/tgtt-hunter-zodiac-centaur.spec.ts` → `buildZodiacFormChecks()`.
> That is wrong, and the mis-attribution cost a round trip: the pool in
> `tgttFeaturePools.ts` was **already fully anchored** (`/^Roc$/i`,
> `/^Aurochs$/i`) *before* this entry was filed —
> `git show 71b64cde^:test/e2e/utils/tgttFeaturePools.ts` proves it, and
> `git show --stat 71b64cde` shows that commit touched **only**
> `known-bugs.md`. Reading the anchored pool and inferring the bug was
> fixed was itself an error; the failure still reproduced verbatim on a
> real run. The single unanchored pattern lived in a different,
> **hand-written** file (`tgttFeatureEffects.ts` states "These maps are
> NOT auto-generated"), which also retires the earlier claim that the fix
> belonged in generated code and was therefore out of reach.
>
> Re-derive rather than trust either file name:
> ```
> grep -rnE '/[^/^]*Roc[^/$]*/' test/e2e/ | grep -v '\^Roc\$'
> ```

**Fix:** anchor the pattern — `matchAny: [/^Roc$/i]`. Verified
`/Roc/i.test("Aurochs") === true` and `/^Roc$/i.test("Aurochs") === false`.

A sweep for the same substring-collision shape across **every** map in
that file — testing each `matchAny` pattern against every sibling key in
its own map — returns **no other collisions**. Roc/Aurochs was the only
instance.

### Symptom

`RUN_MATRIX=1` on `tgtt-hunter-zodiac-centaur` fails at L3:

```
featuresMatrix at L3 (1 failures):
  - L3 /Zodiac Form: Month/i (passive) effect pickActivatable: only 0 of expected
    >=1 matched picks could be activated.
    errors=[Aurochs: activateFeature(Aurochs): no visible Activate or Use control
    within 5s. diagnostic={"feature":true,"activationInfo":null,"activatable":false}]
```

Because the matrix throws on the first failing checkpoint, **checkpoints 5 / 11 /
17 / 20 have never executed on this spec.** Every assertion above L3 — including
the Wild Shape ladder, which its own comment flags as `UNVERIFIED` for exactly
this reason — is unproven, while the spec's other seven tests pass. This is the
inert-window failure shape arriving through a different door: not a row that is
never reached, but a whole spec truncated at its first checkpoint.

### Root cause (measured)

`ZODIAC_FORM_EFFECTS` (`test/e2e/utils/tgttFeatureEffects.ts:440`) attaches the
representative probe as an **unanchored** regex:

```ts
"Roc": [{kind: "pickActivatable", matchAny: [/Roc/i], min: 1}],
```

`/Roc/i.test("Aurochs") === true` — "Au**roc**hs" contains the substring. Aurochs
is a *different* constellation in the same 12-member L3 pool, and its documented
effect is a conditional STR-check advantage with no activatable control
(`ZODIAC_FORM_EFFECTS["Aurochs"] = []`). The probe therefore matches, and tries
to activate, a feature that was never meant to be activatable.

This is the mirror of the widening hazard already recorded against detector 4:
the fix for an unmatchable name is an **exact** name, never a looser regex,
precisely because a loose one matches more than intended.

### Second cause — anchoring alone may not be sufficient (NOT measured)

`js/charactersheet/charactersheet-combat.js:9807` deliberately drops Zodiac Form
from the generic activatable-states list:

> `// Druid Wild Shape / Wild Companion / Zodiac Form are handled by the`
> `// dedicated Druid Resources modal — drop them from the generic list`

gated on `this._page?._druidResourcesEnabled`. If that gate is live in the E2E
build, `Roc` is excluded from the same surface as `Aurochs` and anchoring to
`/^Roc$/i` will change *which* name the probe reports without making it pass —
i.e. `pickActivatable` is the wrong probe kind for this catalog, the same verdict
already reached for metamagic (CS-BUG-018, `pickToggleable`).

**This half is a hypothesis with a cited mechanism, not a measurement.** Whoever
takes it should anchor the regex first and re-run; if the failure merely renames
itself to `Roc`, re-target to the Druid Resources surface or drop the probe.

### Proven pre-existing

Not introduced by the CS-BUG-016 sweep, which touched only `spellInList` /
`spellSaveDc` / `cantripCount` rows in this spec. Reproduced at the pre-merge
commit `c87153b7` in a throwaway worktree: **byte-identical error text**, 1 failed
/ 1 passed (4.7m).

### Note on the surface

`test/e2e/utils/tgttFeaturePools.ts` is **auto-generated** (`scripts/genTgttPools.mjs`).
The editable sources are `scripts/_genTgttPools.helpers.ts` (`buildCatalogChecks`,
`buildZodiacFormChecks`) and `test/e2e/utils/tgttFeatureEffects.ts`
(`ZODIAC_FORM_EFFECTS`). Regenerate with `node scripts/genTgttPools.mjs` and
confirm the diff is otherwise empty — a stale pool is itself a known source of
false reds.

---

## CS-BUG-109 — the spell **cast output** still hand-rolls its own save DC, so item, custom and active-state DC bonuses vanish at the moment you cast

**Status:** **Fixed** — routed through the shared chokepoint and pinned on the
printed reading. Player-visible, and broader than the two DC bugs already fixed.

**Relationship to CS-BUG-099 / CS-BUG-102.** Those fixed two of *three* sites.
099 fixed the state API (`charactersheet-state.js:13160 / :13199 / :13219`,
each now adding `getBonusFromStates?.("spellDc")`). 102 fixed the Spells-tab
card (`_buildSpellClassCard()`, `charactersheet-spells.js:7826 / :7829`).
CS-BUG-102's own entry says the fix covered *"the tab a player actually casts
from"* — but the **cast output itself** is a third, separate computation that
neither fix reached.

**Root cause.** `charactersheet-spells.js:3906`, inside the cast flow:

```js
let saveDC = 8 + spellcastingMod + profBonus - exhaustionDcPenalty;
```

with (`:3847`, `:3856`) `profBonus = this._state.getProficiencyBonus()` raw, and
`spellcastingMod` assigned **conditionally** — `= rollTotal`, a fresh per-cast die,
in the Gambler branch (`:3858-3861`), and `= this._state.getAbilityMod(castingAbility)`
only in the `else` (`:3867`). *(An earlier revision of this entry cited the `else`
branch alone and called it "raw", which read as though the ability modifier were the
only possible value. It is not, and that omission is load-bearing — see* **Why the
accessor needed a parameter** *below.)* Only
the variant-component modifier is added afterwards (`:3911`). It never consults
`customModifiers.spellDc`, `itemBonuses.spellSaveDc`, or
`getBonusFromStates("spellDc")`.

The value is then printed to the player and recorded for the roll log:

```js
attackInfo += `<br>Save DC: <strong>${saveDC}</strong> …`;   // :3922
_rollMeta.dc = {total: saveDC, breakdown: `8 + ${spellcastingMod} + ${profBonus}…`};  // :3925
```

**Measured**, Sorcerer 5, CHA 18, `customModifiers.spellDc = 2`,
`itemBonuses.spellSaveDc = 1`, **no active state at all**:

| reading | value |
|---|---|
| `getSpellSaveDC("cha")` (state API, post-099) | **18** |
| Spells-tab card (post-102) | **18** |
| cast output / roll log (`:3906`) | **15** |

A 3-point disagreement from item + custom bonuses alone; an active-state buff
widens it further. So the card says 18, and clicking **Cast** on that same card
prints "Save DC: **15**" — the number the table actually plays with.

**Why this is wider than 102.** 102 was surfaced by an active-state toggle, so
its framing is buff-centric. This site drops **item** bonuses too, which means
plain published magic items are affected with no homebrew involved — Rod of the
Pact Keeper, Robe of the Archmagi, and anything else writing
`itemBonuses.spellSaveDc`.

**Suggested fix (historical — written before the fix; ⚠️ INCOMPLETE, superseded
by *Fix as landed* below. Kept because a reviewer implemented it literally and the
result is instructive; do not follow it in isolation).** Do not add three more terms
at `:3906` — that would be a *fourth* hand-rolled formula. Route it through the same
state chokepoint the other two now use (`getSpellSaveDcForAbility()` /
`getSpellSaveDC()`), then add the variant-component modifier on top, and update the
`_rollMeta.dc.breakdown` string so the printed derivation matches the printed total.

> **What this wording omits.** A bare `getSpellSaveDcForAbility(ability)` call uses
> `getAbilityMod(ability)`, which on the Gambler path **replaces a rolled die with a
> static modifier** — deleting that feature's mechanic on the only code path that
> implements it, and printing a self-contradicting `Save DC: 15 (🎲 1d8: 6)` because
> the roll badge at `:3922` survives independently. The landed fix therefore added
> `opts.abilityModOverride`. A second reader also derived a double-subtracted
> exhaustion term from this wording; that one the wording happens to avoid, but only
> because `exhaustionDcPenalty` stays live in scope at `:3848` and is re-interpolated
> into the breakdown at `:3925`, so an incremental patch can reintroduce it. Both are
> now pinned.
>
> Corrected instruction, for anyone re-deriving this: *route the **value** through the
> chokepoint, pass the rolled modifier in via `abilityModOverride`, and leave the local
> exhaustion variable to the breakdown string alone.*

**Note for whoever fixes it:** pin the **printed / roll-log reading**, not the
formula. The first CS-BUG-102 pin asserted `8 + mod + prof + stateBonus` by
hand and stayed green with the production fix neutralised (0 of 13,276 red) —
the "correct calculation that nothing reads" shape. `CharacterSheetSpellsTabDc.test.js`
shows the working pattern: stub the DOM **before** a dynamic `import()`, because
`charactersheet-spells.js:11` destructures `e_`/`ee` at module load.

### Fix as landed

`_handleSpellEffects()` no longer builds a save DC. It calls
`getSpellSaveDcForAbility(castingAbility, …)` — the same accessor the state API
and the Spells-tab card use — and then applies only the variant-component
modifier on top. The `castingAbility` derivation that already existed inside the
non-Gambler branch was hoisted so both branches can name it.

**Why the accessor needed a parameter.** Gambler spellcasting rolls a die *in
place of* the ability modifier, so the cast site genuinely cannot call the
no-argument accessor. Rather than let that justify a rival formula,
`getSpellSaveDcForAbility(ability, {abilityModOverride})` now substitutes **the
ability modifier alone**; proficiency, custom, item, active-state and exhaustion
terms are untouched. Before this fix a Gambler cast dropped those bonuses too.

**The breakdown string is derived by subtraction**, not re-summed:

```js
const dcOtherBonuses = saveDC - (8 + spellcastingMod + profBonus - exhaustionDcPenalty);
```

so a term added to the chokepoint in future appears in the printed derivation
without this call site being taught about it. Re-listing the bonuses by hand
here would have been the same fourth formula in display clothing.

### Falsification

Pin: `test/jest/charactersheet/CharacterSheetCastSaveDc.test.js` (8 tests). It
drives the real `_handleSpellEffects()` and reads back the two surfaces the
player sees — the `Save DC: <strong>N</strong>` in the cast toast and the
`Spell Save DC:` roll-history entry. It never recomputes the formula.

Both new code paths were broken in place, signatures intact, with the red count
predicted before it was measured:

| break | predicted | measured |
|---|---|---|
| `saveDC` back to `8 + spellcastingMod + profBonus - exhaustionDcPenalty` | 4 red | **4 red** — `Expected: 18 / Received: 15`, the reported case verbatim |
| `abilityModOverride` ignored (`const abilityMod = this.getAbilityMod(ability)`) | 1 red | **1 red** — `Expected: 12 / Received: 15` |

No `TypeError`/`ReferenceError` in either; every red is a wrong-value assertion.

Two rows stay green under the first break **by design** and are labelled as
controls: the `PREMISE` row (proves the save-DC branch is reached at all, so the
other assertions are not comparing `null` to `null`) and the no-bonus baseline
(correct in both directions — it is the case the old formula got right). The
second break leaves the Gambler bonus-stacking row green because that row
measures a *delta*, which the override does not change; the row it does move is
the one that pins the substitution itself.

### The two traps in the obvious repair

A reviewing session, reading only the *plan* ("route `:3906` through the shared
chokepoint"), independently derived two ways that instruction ships green while
being wrong. Both are avoided in the landed fix, but the plan as worded does not
say so, and the literal reading of it produces both. Recorded here because the
next person to touch this line will read the sentence, not the diff.

> **The review caused the fix's shape — it did not merely agree with it.**
> Measured, because the opposite was asserted once and was wrong:
> `git log -S'abilityModOverride'` puts its first appearance in `f86af94e` at
> **18:47**, and `git show 3c529e2e:…charactersheet-state.js | grep -c
> abilityModOverride` returns **0** — that being the tree the reviewer measured
> at 18:04. Their citation of the old `8 + prof + getAbilityMod(ability)` form
> was live code, not a stale line number, and `f86af94e`'s own message encodes
> their objection ("*which is why it cannot use the no-argument accessor*").
> **"Your citation is stale" is the reflexive diagnosis in a fast-moving trunk,
> and applied wrongly it erases the cause of the fix** and tells the reader no
> action was needed. Two commands settle it: `git log -S <symbol>` for when the
> change landed, `git show <their-sha>:<file>` for what they actually saw.

**Trap 1 — exhaustion subtracted twice.** `exhaustionDcPenalty` exists on *both*
sides. `getSpellSaveDcForAbility` already subtracts it
(`charactersheet-state.js:13172` / `:13180`), and the cast site still reads it
locally. A route-through that keeps the local term *in the value* penalises an
exhausted caster twice. Only a **Thelemar-rules** exhausted caster can reach it,
so it fails no other configuration. The landed fix keeps the local variable for
the *breakdown string only* and derives the residual by subtraction
(`dcOtherBonuses`), so the value passes through the chokepoint exactly once.

**Trap 2 — Gambler spellcasting flattened.** `charactersheet-spells.js:3861`
assigns `spellcastingMod = rollTotal` — a fresh die rolled per cast. A bare
`getSpellSaveDcForAbility(ability)` call uses `getAbilityMod(ability)` and would
replace the rolled modifier with a static one. That is not a rounding error; it
deletes the feature's whole mechanic on the only path that implements it. This
is why `opts.abilityModOverride` exists, and why it overrides **the ability mod
alone** rather than the DC.

Amended plan wording, for anyone re-deriving this: *add the shared **bonus**
terms at the cast site by routing the value through the chokepoint, passing the
rolled modifier in as an override, and leave the local exhaustion variable to the
breakdown string.*

Trap 1 was correct in the landed code but **unpinned** — the pin had a Gambler
block and no exhaustion case. Three rows added, and the trap broken in place to
prove they bite:

| break | predicted | measured |
|---|---|---|
| `getSpellSaveDcForAbility(...) - exhaustionDcPenalty` at the cast site | 2 red | **2 red** — `Expected: 12 / Received: 9` and `Expected: 16 / Received: 14` |

The `PREMISE` row (exhaustion actually moves the canonical DC under Thelemar
rules) stays green by design: it reads the accessor, not the cast output, so it
proves the fixture reaches the penalty at all rather than comparing an unchanged
number to itself.

---

## CS-BUG-110 — CS-BUG-104's fix is prospective, so a character saved before it keeps the duplicate choose-one rows forever

**Status:** Fixed. Legacy saves with both Blessed Strikes options are repaired
by `CharacterSheetState._migrateAmbiguousBlessedStrikes()`: the ambiguous
children and choice records are removed, the canonical picker is queued once,
and unrelated same-named subclass grants are retained.

**Reproduction (a full round trip, not an inference).** On the fixed tree:

```
1. materialise the TRUE pre-fix tree — `git checkout c188b94b^ -- \
     js/charactersheet/charactersheet-class-utils.js \
     js/charactersheet/charactersheet-state.js`
2. spawn cleric/life domain/7, export toJson()   -> Blessed Strikes children = 2
3. restore the fix
4. load that JSON on the FIXED tree              -> still 2: ["Divine Strike","Potent Spellcasting"]
```

> **⚠️ Method note on step 1.** An earlier draft of this reproduction said
> *"revert the CS-BUG-104 delegation"*. CS-BUG-104's fix is **two coupled edits**
> — `getChoiceOptionNames()` in `charactersheet-class-utils.js` **and** the
> `continue` at the materialisation call site — so reverting one of them yields a
> **hybrid tree matching no commit that has ever existed**. The conclusion here is
> unaffected (materialisation is 2 rows on either tree), but the *recording* count
> differs between them, so anyone extending this repro from the old wording gets a
> different answer than the entry implies. That exact hybrid is what produced the
> since-corrected `recording: correct` row in CS-BUG-104. Use `c188b94b^`, and
> confirm with `grep -c 'choiceOptionNames' js/charactersheet/charactersheet-class-utils.js`
> → **0** on the pre-fix tree.

**Root cause.** `_migrateFeatures()` (`charactersheet-state.js:6546`) is a
`.map()` over the stored `_data.features` array:

```js
this._data.features = this._data.features.map(f => { … });
```

A `map` can transform a row and can never remove one, and nothing else in
`loadFromJson` re-derives features from class data. So CS-BUG-104 corrected the
**derivation** while leaving the **stored result** untouched. Any Cleric 7+
saved before `8839135c` still renders three rows at L7, and a TGTT Time Domain
Cleric 8 still shows Potent Spellcasting twice.

### ⚠️ The obvious repair does not work — do not ship it

The originating report proposed *"a one-line dedup in `_migrateFeatures` keyed
on `(name, parentFeature, level)`"*. That key is inert on both measured cases,
by the report's own output:

| case | rows | why the key keeps both |
|---|---|---|
| `cleric/life domain/7` | `["Divine Strike", "Potent Spellcasting"]` | **different names** — these are two *options* of one choice, not two copies of one row |
| `cleric/time domain/8` | Potent Spellcasting ×2 | same name, but **levels 7 and 8** — `level` is in the key |

The stored defect is an **over-grant of a choose-one group**, not a duplicated
row, so no identity-based dedup can see it. A correct repair has to re-derive
the group and keep the chosen option — and that is harder than it looks, because
branch (b) of the choice seeder (`charactersheet-class-utils.js`, the
`appliedFeatures.forEach(_recordChosenSubfeature)` path) records a chosen
subfeature for **every materialised row**. A pre-fix save therefore has *both*
options recorded as chosen, so `chosenSubfeatures` cannot arbitrate. (Same
circularity already noted in CS-BUG-104's evidence section.)

**Resolution:** this is not repaired with identity deduplication. The migration
detects the contradictory option set, clears only the `parentFeature:
"Blessed Strikes"` children and records, and reopens the choice. The separate
Time Domain L8 Potent Spellcasting record remains; display normalization merges
its equivalent provenance only when both canonical grants apply.

### Historical behavior before the load migration

The open question above was whether a subsequent level-up would re-derive the
row set and silently repair a pre-`8839135c` save. **It does not.** Measured by
the originating session through `levelUpTo` (a real wizard run, not a state
poke):

```
after load     {"blessedStrikes":["Divine Strike","Potent Spellcasting"], "lvl":7}
after LEVEL-UP {"blessedStrikes":["Divine Strike","Potent Spellcasting"], "lvl":8}
```

So the duplicate is **permanent for the life of the save**, through any number
of level-ups.

> **Qualified below.** "Permanent" is exact as a claim about *level-up and load*
> — the scope this section measures — and **false as a claim about the state
> API**: `removeChosenSubfeature(parent, {})` removes the whole group, and only
> its caller is hardcoded. See *"🔴 Correction to 'permanent'"* near the end of
> this entry before triaging on this sentence.

Two mechanisms, both verified here rather than taken from the report — the
second is more specific than the report states:

1. **`addFeature` cannot see it.** `charactersheet-state.js:36414` dedups on
   `(name, source, className, level)` and the very first line of the predicate
   is `if (f.name !== feature.name) return false;`. The two stored rows are
   *different names*, so the dedup declines on its first comparison.
2. **There IS an earlier-level backfill, but it is gated off for a loaded
   save.** `charactersheet-levelup.js:4440-4450` loops
   `for (let earlierLevel = 1; earlierLevel < newLevel; …)` and recomputes
   `getLevelFeatures` for every earlier level — but only inside
   `if (!alreadyHadSubclass)` (`:4439`), which exists so the backfill fires
   exactly once, at subclass acquisition. A Cleric 7 loaded from JSON already
   has a subclass, so it never runs. **And it is doubly incapable if it does
   run** — two independent reasons, and the *earlier* one is the one a reader
   trips over:
   - **(a) It never sees these rows.** The line above the push is
     `const earlierSubclassFeatures = earlierFeatures.filter(f => f.isSubclassFeature);`
     (`charactersheet-levelup.js:4448`; the same filter guards the second
     backfill site at `charactersheet-quickbuild.js:4795`). Blessed Strikes is a
     **`classFeature`**, and the `extracted.push({…})` block that stamps
     `parentFeature` (`charactersheet-class-utils.js:3401-3410`) sets no
     `isSubclassFeature` key at all. The five `isSubclassFeature: true` sites
     (`:3435`, `:3475`, `:3517`, `:3553`, `:3621`) are all on the *subclass*
     path. Measured through the pin's own `materialise()` helper, so no browser
     was involved:

     ```
     Rogue XPHB 5, parent "Cunning Strike"  -> 3 rows, all isSubclassFeature=undefined
       Poison (Cost: 1d6) / Trip (Cost: 1d6) / Withdraw (Cost: 1d6)
     Monk  XPHB 2, parent "Monk's Focus"    -> 3 rows, all isSubclassFeature=undefined
       Flurry of Blows / Patient Defense / Step of the Wind
     ```
   - **(b) Even if it saw them, the body is
     `newFeatures.push(...earlierSubclassFeatures)`** — it can only add rows,
     never remove one. Firing it would produce a *third* row, not heal the pair.

   **Why (a) is worth stating and not a footnote.** (b) alone invites the repair
   *"make the backfill replace instead of push"*. That repair would still do
   nothing, because the filter excludes these rows before the push is reached.
   Recording only (b) forecloses one wrong one-liner (the `addFeature` dedup) and
   leaves a second one open. Correction contributed by the
   `plan-cs-bug-018-skips` session; the "it can only add" half was mine and was
   accurate but not the operative gate.

   > ⚠️ **Correction — (a) does NOT generalise, and it is (b) that carries the
   > claim.** The text above, and a follow-up asserting the backfill sites were
   > "exactly TWO — the complete set", were both enumerated by *variable name*
   > (`grep 'earlierSubclassFeatures\|earlierLevel'`). The semantic anchor is
   > `getLevelFeatures(` inside a `for lvl` loop — the only way to obtain an
   > earlier level's features. That returns **four** paths, not two:
   >
   > | path | selects on `isSubclassFeature`? | writes |
   > |---|---|---|
   > | `charactersheet-levelup.js:4440-4449` | yes (`:4448`) | `push` |
   > | `charactersheet-quickbuild.js:4793-4796` | yes (`:4795`) | `concat` |
   > | `charactersheet-respec.js:2747-2755` | yes — predicate `matchesNew` (`:2741`) | `addFeature` |
   > | `charactersheet-class-utils.js:5479-5535` `reconcileClassFeatures` | **no — unfiltered** | `addFeature` + `backfillFeatureContentFromCanonical` |
   >
   > The third was invisible to a name-based grep because its loop variable is
   > `lvl` and its filter is a named predicate. The fourth is the one that
   > matters: `reconcileClassFeatures` passes **unfiltered** `levelFeatures`
   > into `dedupAndBuildFeatures` → `state.addFeature`, so it **does** see
   > `classFeature` rows. Gate (a) closes **three of four**; it does not close
   > the class.
   >
   > And the path it fails to close is the one that actually executes in this
   > bug's own scenario. The entry dismisses the level-up backfill because a
   > Cleric 7 *loaded from JSON* already has a subclass — but
   > `reconcileClassFeatures` has four callers in `charactersheet.js`
   > (`:1525`, `:1846`, `:1869`, `:2797`) and runs on exactly that load. So the
   > analysis above dismissed the recompute paths on grounds that do not apply
   > to the only one that runs.
   >
   > **The conclusion survives, on (b) alone.** No path can remove a row:
   > three add, and `reconcileClassFeatures` adds or patches `entries` in place.
   > The four `removeFeature` sites are each scoped away from a class-feature
   > row — `respec.js:2668-2691` gates on `isSubclassFeature`/`subclassSource`,
   > `class-utils.js:6175` on `featureType === "Species"|"Subrace"`,
   > `class-utils.js:6501` on `f._raceManifestation`, and
   > `levelup.js:4609` on `opt._replaces`.
   >
   > This **inverts the framing above**. (b) was recorded as the weaker,
   > invitation-shaped half; it is in fact the only universal one. (a) is the
   > locally-reached reason at two sites and is false as a claim about the class.
   >
   > **What this correction deliberately does NOT do.** It does not claim the
   > row *should* be removed by a recompute path, and it is not a licence to add
   > removal to `reconcileClassFeatures` — that function is add-or-patch by
   > design and giving it teeth would let a transient data-load failure delete
   > real features. The fix for CS-BUG-110 remains at the grant site.
   >
   > Method note, since it is the point: the "exactly two" claim was an *upgrade*
   > made because this batch holds set-claims to enumeration — and the upgrade is
   > what made it falsifiable. An enumeration assembled to support a conclusion
   > already reached stops at sufficiency, and a partial enumeration reads
   > exactly like a complete one. Enumerate by the semantic anchor, never by
   > identifier name.

> **Probe hygiene, from the same investigation.** The first attempt at this
> measurement called `st.addClassLevel?.("Cleric")` and reported "features len
> delta 0". `grep -rn 'addClassLevel' js/charactersheet/` returns **nothing** —
> the optional chain silently no-op'd, and the probe would have reported the
> right conclusion on the strength of a call that never executed. Generalised
> rule: **`?.` on the object under test converts "this API does not exist" — the
> single most interesting possible result — into a silent pass, and must not
> appear in a probe.**

### 🔴 Correction to "permanent": a removal path exists, and only its CALLER is hardcoded

Raised by session `21cb84b8` and **measured here before recording**. The
"permanent for the life of the save" framing above is true of the *shipped UI*
and **false of the state API**.

`charactersheet-state.js:16148 removeChosenSubfeature(parent, scope = {})`
treats every `scope` field as optional (`parentSource == null || eq(…)`, and so
on for all six), so an empty scope reduces the filter to `eq(r.parent, parent)`
— it matches the whole group rather than one member. That is exactly the shape
this bug needs, because it sidesteps the circularity recorded above: it does not
have to arbitrate *which* of the two records is right, it removes both.

Measured on a reconstructed pre-fix state (two `parentFeature: "Blessed
Strikes"` rows in `_data.features`, two matching records in
`_data.chosenSubfeatures`, exactly as CS-BUG-104's corrected `recording` row
established):

```
before  rows=["Divine Strike","Potent Spellcasting"]  recs=["Divine Strike","Potent Spellcasting"]
removeChosenSubfeature("Blessed Strikes", {})
after   rows=[]  recs=[]  removed=2
```

Both feature rows and both durable records are gone, and `removeFeature`
(`:16161`) carries its usual teardown — granted proficiencies, resources,
auto-added attacks — so this is not a hand-edit of two arrays.

**The blocker is reachability, not semantics.** `grep -rn
'removeChosenSubfeature' js/` returns exactly three hits: the definition
(`:16148`), an internal self-call from `changeChosenSubfeature` (`:16178`), and
**one** product caller —

```
charactersheet.js:6858   this._state.removeChosenSubfeature?.("Principles of Devotion", {})
```

a `<select>` in the Principles of Devotion manager, hardcoded to one literal
string. So *"no mechanism exists"* and *"the mechanism exists and one caller is
hardcoded"* invite very different triage, and this entry previously read as the
first.

**What this historical correction deliberately did NOT do.**

- It does **not** claim the bug is repaired. Only the *removal* half is
  measured. Whether the post-fix pending-choice machinery then re-offers the
  pick cleanly is **UNMEASURED** — plausible (nothing is left for the
  already-resolved guard to trip on) but not established, and it is the half a
  reader would actually be relying on.
- It does **not** propose generalising the caller. Which choices are re-openable
  mid-game is a design decision, not a defect: Principles of Devotion is
  deliberately swappable, and most level-up picks deliberately are not.
- It does **not** retract the "⚠️ The obvious repair does not work" section
  above. A `(name, parentFeature, level)` dedup remains inert for the reasons
  given; this path works because it is a *group* removal keyed on the parent,
  which is a different operation.

**Method note, and it is the reason this was found at all.** The four
`removeFeature` sites enumerated above were enumerated *from within the
recompute paths* — the correct scope for the (b) argument and the wrong scope
for the severity question. `:16148` is in no recompute path; it is a user
action. Censusing by **mutation shape** (`_data.features =` / `splice` /
`removeFeature`) rather than by call-graph proximity is what surfaced it.

### Also recorded: a benign state-shape change from the CS-BUG-104 fix

Cunning Strike's `chosenSubfeatures` went **3 → 0** (branch (b) no longer runs,
since narrowing means no group is produced). `_data.features` rows are
unaffected, and display and mechanics read those, so this is believed benign —
recorded because it will show up in save diffs and should not surprise the next
reader.

### Fix as landed

`loadFromJson()` now detects the unresolvable two-option Blessed Strikes state,
removes the option children and their contradictory choice records, and queues
the normal structured choice again. The repair is parent-scoped, so a separate
Time Domain L8 Potent Spellcasting feature is preserved. A persisted migration
flag prevents repeated resets, and a focused Cleric-choice regression verifies
the queued picker and retained subclass grant.

## CS-BUG-111 — the rest-restore probes have a silent-pass branch; measured reachable, exercised 24×, fired 0×

**Status:** Open, latent. **Do not "fix" this without re-running the measurement
below** — the branch is currently inert, and converting it to a throw changes
behaviour for every `restoreOn` / `*RestRestores` row in the suite (59 + 113
occurrences) in exchange for nothing presently observable.

Flagged by the `cs-bug-016-spell-autofill-sweep` session and explicitly handed
off unfixed. Measured here before recording, because "reported not fixed" with
no measurement invites a harmful repair.

**The shape.** Two sites spend one charge, then bail silently if the spend
appears not to have happened:

```
comprehensiveBuildHelpers.ts:1563   if (afterSpend.current >= before.current) return;   // soft skip
comprehensiveBuildHelpers.ts:2424   if (afterSpend.current >= before)        { break; } // soft skip
```

A bare `return`/`break` — nothing logged, nothing counted. If the spend is a
no-op the entire rest-restoration assertion is skipped and the test passes. The
correct shape already exists **nineteen lines below the first site**:
`:1582` is `if (!await charSheet.spendFeatureUse(e.feature)) throw …`.

### Measurement — a positive control, not an absence of failures

Instrumented both branches to throw, ran four resource-dense specs: **0 throws,
24 passed / 8 skipped — byte-identical to the un-instrumented run.**

That result was *ambiguous and nearly recorded as a clean negative.* Re-ran with
a log line at branch entry instead of a throw: **zero `REACHED` lines.** The
lines had never executed. These rows live in `FeatureCheck` matrices evaluated
by `assertFeaturesMatrix`, which is gated at `characterSpecFactory.ts:389`
behind `RUN_MATRIX` — one of the tests that had been *skipped*. The instrument
had been aimed at a path the run could not reach.

With the gate on (`RUN_MATRIX=1`, `tgtt-battle-master-fighter`):

```
REACHED-1563 Second Wind     2->1, 3->2, 4->3, 5->4   fires=false   (7×)
REACHED-1563 Action Surge    1->0                     fires=false   (3×)
REACHED-1563 Superiority Dice 4->3                    fires=false   (2×)
REACHED-2424  … identical distribution                fires=false  (12×)
                                                       7 passed (11.2m)
```

**Reachable, exercised 24 times, fired 0 times** — every spend decremented. So
the soft spot is a real latent hazard and is masking nothing measured today.

> **The methodological point is the more valuable half.** The first run's
> "0 throws / 24 passed" looked exactly like a clean negative and was in fact a
> non-execution. An instrument that never runs reports the same thing as an
> instrument that runs and finds nothing. **A falsification instrument needs a
> positive control proving it executed** — same family as `?.` on the object
> under test (CS-BUG-110), `--strict` exit codes, and `getFeatures()` under
> Jest, and the reason a "soft skip" must log rather than return bare.

**If this is ever repaired**, the repair is to *log and count* the soft skip so
it is visible in the run, not to throw — and the fix must be re-measured with
`RUN_MATRIX=1`, since without it the affected lines do not execute at all.

---

## CS-BUG-112 — classic-Fighter Indomitable renders a second, stale pool named "Indomitable (two uses)"; the suppression guard is an exact-name match against a three-name family

**Status: Fixed** (product). See **Fix as landed** below. The original
**Suggested fix** section is retained *as a historical pre-fix plan* and is
marked where it was wrong — do not follow it as an instruction.

Player-visible while open. Harness was pinned around it; **the harness pin was
never the fix.**

Found by the `kind: "resource"` ambiguity throw introduced in the CS-BUG-016
sweep, on its first broad run — three Fighter specs (`meteor-knight`,
`shadow-knight`, `steel-hawk`) failed identically at the L17 checkpoint:

```
L9 /indomitable/i (resource): resource pattern /indomitable/i is ambiguous —
matched 2 distinct pools: Indomitable (two uses), Indomitable.
```

### The product state, from a real export

`test-results/exports-for-validation/meteor-knight-fighter-aarakocra/…` at
Fighter **17**:

```jsonc
"resources": [ …,
  {"name": "Indomitable (two uses)", "current": 2, "max": 2, "recharge": "long"} ],
"features": [
  {"name": "Indomitable",             "uses": {"current": 2, "max": 2}},
  {"name": "Indomitable (two uses)",  "uses": {"current": 2, "max": 2}},
  {"name": "Indomitable (three uses)"}                      // no uses at all
],
"indomitable": {"used": 0}                                  // authoritative pool
```

So a level-17 Fighter shows the Indomitable counter **more than once**, and the
duplicate reads **2 uses** when the character has **3**. The L17 upgrade never
reaches the duplicate, because `Indomitable (three uses)` carries no pool.

Independently confirmed on the **rendered** surface (not just in state) by
feeding a failing leg's export back through `loadFromJson` and re-rendering a
`Fighter|PHB|17`:

```
.charsheet__combat-resource-name ->
  ['Action Surge', 'Shadowcasting', 'Indomitable (two uses)',   <- spurious 2/2
   'Shadow Sneak', 'Second Wind', 'Indomitable']                <- correct 3/3
```

Two Indomitable trackers on screen. This is an acceptance-bar violation on the
classic-PHB Fighter chassis, not a probe artefact.

### Root cause — exact-match name gating against a family

`charactersheet-state.js:5884`:

```js
static isSyntheticTrackedResourceFeature (name) {
    const n = name.trim().toLowerCase();
    return n === "second wind" || n === "arcane shot" || n === "indomitable";
}
```

Every Indomitable guard in the codebase routes through that predicate or an
identical `n === "indomitable"` test:

| site | guard | effect when it misses |
|---|---|---|
| `charactersheet-state.js:5971` | `_migrateStalePassiveData` (b) | duplicate generic resource row survives |
| `charactersheet-state.js:5987` | `_migrateStalePassiveData` (c) | baked `feature.uses` survives |
| `charactersheet-combat.js:6696` | `_createCombatActionElement` | per-feature counter is rendered next to the synthetic pool |

But the **classic** Fighter names the family three different things
(`data/class/class-fighter.json:160,167,175`):

```
"Indomitable|Fighter||9"
"Indomitable (two uses)|Fighter||13"
"Indomitable (three uses)|Fighter||17"
```

So the two suffixed members escape all three guards. The **2024** Fighter
(`:443,451,460`) reuses the single name `Indomitable` at 9/13/17 — which is
exactly why `tgtt-champion-fighter-xphb` passes while the classic-chassis specs
fail. That correspondence is the confirmation, not a coincidence.

This is the batch's dominant defect class once more: a matcher that resolves to
nothing for part of its intended set, with everything downstream reporting
success.

### Suggested fix — and what NOT to do

> ⚠️ **HISTORICAL — this section is the pre-fix plan.** It was substantially
> correct and the landed fix follows it, with two departures recorded inline
> below. Read **Fix as landed** for what the code actually does.

⚠️ **Do not simply add the two literal names.** `Indomitable (two uses)` and
`(three uses)` are the whole family *today*; the shape recurs wherever 5etools
data disambiguates a repeated feature with a parenthetical. Strip the
parenthetical qualifier before comparing, e.g. match on
`n.replace(/\s*\(.*\)\s*$/, "")`, so the predicate covers the family rather than
an enumeration of its current members.

⚠️ **Widening the predicate alone is NOT sufficient.** Arms (b) and (c) of
`_migrateStalePassiveData` each re-derive the name locally and test
`n === "indomitable"` directly (`:5971`, `:5987`) rather than going through
`isSyntheticTrackedResourceFeature`. A canonicalising helper must be threaded
through the predicate **and** both arms, or the row passes the first gate and is
caught by the second. Measured population of the whole `(N uses)` family, via
`grep -rhoE '"name": "[^"]*\([a-z0-9]+ uses?\)"' data/ homebrew/`, is exactly
three — `Indomitable (two uses)`, `Indomitable (three uses)`,
`Action Surge (two uses)` — all in `data/class/class-fighter.json`.

> 🔴 **CORRECTION (measured at the landed fix).** The next clause of this
> paragraph originally read:
>
> > ~~"Note `Action Surge (two uses)` canonicalises to `action surge`, which IS in
> > the tracked set, so any fix must keep the deliberate … pin green."~~
>
> **False, and self-contradictory** — it asserts `action surge` is a member while
> simultaneously citing the pin that asserts it is not. The tracked set is
> exactly `{second wind, arcane shot, indomitable}`; `action surge` is **not** a
> member, which is what the pin at
> `CharacterSheetStalePassiveDataMigration.test.js:219` has always encoded.
> Measured on the landed fix:
> `canonicalSyntheticTrackedResourceName("Action Surge (two uses)")` → `null`,
> `isSyntheticTrackedResourceFeature("Action Surge (two uses)")` → `false`.
> So the third member of the `(N uses)` family is untouched by the fix and the
> pin holds trivially — there is **no hazard here to guard against**. Kept rather
> than deleted because the clause reads as a live constraint on any future
> widening, and would send the next reader looking for a collision that cannot
> occur.

The pin at
`CharacterSheetStalePassiveDataMigration.test.js:219` must stay green regardless;
it is the blast-radius control, and test #5 of the new block is its runtime
counterpart.

Arms (b) and (c) run on **load only**. The export that exposed this came from a
level-up, so the fresh-level-up path is guarded solely by the two creation
guards plus the render gate — verify a freshly-levelled classic Fighter, not
just a loaded save.

Any fix must be verified against a **classic** Fighter at L17 — an XPHB Fighter
cannot reproduce it.

### Fix as landed

Three edits to `js/charactersheet/charactersheet-state.js`. The exact-match
predicate became a **canonicalising pair**, and both arms of
`_migrateStalePassiveData` now read through it instead of re-deriving the name:

```js
static canonicalSyntheticTrackedResourceName (name) {
    if (typeof name !== "string") return null;
    const n = name.trim().toLowerCase().replace(/\s*\(\s*[a-z0-9]+\s+uses?\s*\)$/, "").trim();
    return n === "second wind" || n === "arcane shot" || n === "indomitable" ? n : null;
}

static isSyntheticTrackedResourceFeature (name) {
    return CharacterSheetState.canonicalSyntheticTrackedResourceName(name) != null;
}
```

**Departure from the plan above:** the suffix pattern is
`\(\s*[a-z0-9]+\s+uses?\s*\)$`, **not** the suggested `\(.*\)$`. Stripping *any*
trailing parenthetical is wider than the demonstrated population and would
silently collapse unrelated disambiguators onto a tracked name — a name-matcher
resolving to more than intended, which is the mirror of the bug being fixed.
Narrow now; widen when a second shape is measured.

Arms (b) `:5980` and (c) `:6004` each replaced a two-step
`if (!isSyntheticTrackedResourceFeature(...)) return true; const n = <local exact
re-derivation>` with a single canonicalising read. This is the coupling the plan
warned about, and it is real — see the falsification below.

#### The creation path was ALSO affected — the entry's open question, answered

The section above notes arms (b)/(c) are load-only and asks for a freshly-levelled
classic Fighter to be verified. Done, and it **did** reproduce. Building
`Fighter|PHB|17` through `addClass` + `addFeature` on the pre-fix tree:

```
GEN ["Action Surge 1/1", "Indomitable (two uses) 2/2"]     <- stale duplicate
SYN ["Second Wind 1/1", "Action Surge 2/2", "Indomitable 3/3"]
```

and on the fixed tree `GEN ["Action Surge 1/1"]`, synthetic unchanged. Both the
creation guards (`_remintFeatureUsesFromText` ~`:36261`, the second guard in
`addFeature` ~`:36503`) and the load arms are repaired; neither file needed an
edit beyond the predicate, because both creation guards already consume it.

> 🔴 **The verbatim `entries` text is load-bearing, and this nearly went
> unrecorded.** The *first* creation probe used a **paraphrased** feature
> description and produced byte-identical output with and without the fix. That
> was one command away from being written up as "the creation guards are not
> involved". The paraphrase never reached the uses parser, so `uses` was `null`
> on every `(N uses)` row and there was nothing to duplicate. Only the real text
> from `data/class/class-fighter.json` reproduces. Test #1 of the new block is
> the PREMISE guard pinning exactly this (`uses.max === 2` on the fixture), and
> the block's header comment says so — the same positive-control discipline as
> CS-BUG-111.

#### Falsification — each half broken separately, counts predicted first

The two edits are **coupled**, so a single full revert would flatter them. Broken
independently, in place, signatures intact (restore via `cp` from a `/tmp` copy,
never `git stash` — sibling worktrees share one stash stack):

| break | predicted | measured | which tests |
|---|---|---|---|
| narrow the canonicaliser back to exact match (`:5895`) | **4 red** | **4 red** | 2 (canonicaliser), 3 (creation), 6, 7 (load) |
| revert arms (b)/(c) to local exact re-derivation, canonicaliser intact | **2 red** | **2 red** | 6, 7 — the LOAD pair only |
| **E2E / field layer** — same `:5895` narrowing, run against `tgtt-shadow-knight-fighter` with `RUN_MATRIX=1` | **1 failed / 6 passed / 1 skipped** | **1 failed / 6 passed / 1 skipped** (6.2m) | `MEGA Features matrix L1→20` |

No `TypeError`/`ReferenceError` in any of the three; every red is a genuine value
assertion. The second break is the one that matters for the *product* fix: it
demonstrates the arms pin a property the predicate does not, so neither edit is
redundant. Tests 3/4/5 staying green under it is the localisation result —
creation is repaired by the predicate alone.

The third row is the field pin, and it is the one that proves the bug was
player-visible rather than merely state-visible. With the fix in place the spec
is **7 passed / 1 skipped**; with `:5895` narrowed it fails at the **L17**
checkpoint (the first checkpoint at or after L13, where the classic PHB Fighter
gains `Indomitable (two uses)`) with:

```
featuresMatrix at L17 (1 failures):
  - L9 /indomitable/i (resource): resource pattern /indomitable/i is ambiguous —
    matched 2 distinct pools: Indomitable (two uses), Indomitable.
    Pin it with resourceName:
```

That message is the shipped defect stated by the harness: the sheet really did
render two separate `Indomitable` trackers to the player, and the E2E resolver's
ambiguity throw is what surfaces it. Note the row is anchored at `level: 9` but
fails at 17 — the matrix re-evaluates every earlier row at each later checkpoint,
so the level in the message is the row's anchor, not where the defect appears.

Reproduce with:

```
PW_PORT=8147 PW_WORKERS=1 PW_TIMEOUT_MS=360000 RUN_MATRIX=1 \
  npx playwright test test/e2e/specs/tgtt-shadow-knight-fighter.spec.ts
```

⚠️ Run this spec **alone** and verify the server's cwd
(`lsof -a -p $(lsof -tiTCP:8147 -sTCP:LISTEN) -d cwd`) — `reuseExistingServer`
will attach to any listener on the port, including one rooted in a sibling
worktree serving different source.

### Harness state

Not worked around silently. The three affected rows carry an explicit
`resourceName: "Indomitable"` pin citing this entry, so they assert the
authoritative synthetic pool rather than whichever row the DOM happened to
render first. Remove the pins once the product is fixed; the ambiguity throw
will then keep them honest on its own.

Note that `resourceName` alone was **not** sufficient: every resource surface in
`CharacterSheetPage` filters with a substring `hasText`, and `"Indomitable"` is a
*prefix* of `"Indomitable (two uses)"`, so both matched and `.first()` decided by
DOM order. `getResource` now prefers the candidate whose name node matches the
request exactly (`_pickResourceIndex`), falling back to the first when none
does. That makes `resourceName: "<exact name>"` an actual pin, which — until
this bug — it silently was not for any prefix collision.

> **Post-fix status of the harness half.** The product fix removes the duplicate
> row, so the `resourceName: "Indomitable"` pins in the three Fighter specs are
> now **redundant** and the ambiguity throw keeps those rows honest on its own.
> They are harmless to leave and harmless to remove.
>
> `_pickResourceIndex` is a different matter and should be **kept**: the prefix
> hazard it closes is general (a substring `hasText` plus `.first()` resolves by
> DOM order whenever one pool name is a prefix of another), and it is now a guard
> with **zero live instances** — which is exactly the state in which a guard is
> most likely to be deleted as dead code and most expensive to rediscover.
> Recorded here so the next reader has the reason rather than the absence.
>
> ⚠️ Any *comment* in those specs describing two Indomitable rows as the expected
> rendering must be dropped or reworded. The prose is the durable artefact; a
> comment recording a shipped bug as intended behaviour outlives the pin that
> motivated it.

> **The pins and comments were removed** in the same tree as this note; all three
> specs re-verified individually with `RUN_MATRIX=1` → 7 passed / 1 skipped each.

### What the fix uncovered: `resourceMax: [1, 2, 3]` (harness, fixed)

Worth recording because it explains why these specs were **green before** the
duplicate was found, and it is the same defect class as the bug itself.

`tgtt-meteor-knight-fighter.spec.ts` carried
`{level: 9, name: /indomitable/i, kind: "resource", resourceMax: [1, 2, 3]}`
with the comment "1 use at 9, 2 at 13, 3 at 17". But `resourceMax` is
`number | [number, number]` — an inclusive **range**, not a per-level ladder.
The resolver destructures `const [lo, hi] = fc.resourceMax`, so the `3` was
**silently discarded** and the row asserted the range `[1,2]`. Playwright
transpiles specs without typechecking, so the tuple type never caught it.

It never fired because CS-BUG-112 threw first: the `/indomitable/i` ambiguity
detonated at the L11 checkpoint, and `assertFeaturesMatrix` throws on the first
failing checkpoint, so **L17 and L20 never executed**. Fixing the product let
the matrix reach L17, where the real `max=3` failed the phantom range `[1,2]`.
A bug masking a bug, with the outer one making the inner one unreachable.

Two repairs, both in the same tree:

1. The row is now an explicit ladder using `untilLevel` (the mechanism that
   field's own doc-comment prescribes for exactly this case). The matrix
   checkpoint set is `[3, 5, 11, 17, 20]`, so the L13–16 rung executes at no
   checkpoint today; it is stated anyway, with a comment saying so, rather than
   omitted or quietly folded into a looser range.
2. `assertFeaturesMatrix` now **throws** when an array `resourceMax` does not
   have exactly 2 elements, naming the pool and pointing at `untilLevel`. The
   positive control is retrospective but real: the branch is proven reachable
   with a 3-element array by the very failure this fixes, whose message
   (`outside expected range [1,2]`) could only have been produced by
   `[lo, hi]`-destructuring a 3-element array.

A sweep of every `resourceMax:` array literal in `test/e2e/specs/` found this
was the **only** malformed one; the two sibling Fighter specs use the correct
but looser `resourceMax: [1, 3]`, which is left alone — it is not wrong, merely
weaker, and narrowing it was not measured here.

---

## CS-BUG-113 — "All Class Features" omits every Optional Feature and every subclass-feature row (13.5% of real feature rows), and the Overview summary card drops them into a write-only bucket — FIXED

**Status: Fixed** in `6e7e9f771` (Round 64).

The class list, Overview summary/fallback/counts and expanded modal now share
`_getFeatureDisplayType()`. Class, subclass and optional features use the same
display-only merged projection; species/background/feat/manual precedence and
source/owner-qualified description lookup prevent unrelated rows from being
misclassified. Overview remains intentionally condensed, while its expanded
class modal includes the complete classified list. The 21 rendering regressions
in `CharacterSheetFeatureSummary.test.js` include real feature acquisition,
mixed kinds, caps/fallback, distinct sources, descriptions and state preservation.
The investigation below records the pre-fix behavior.

Two read gates in `js/charactersheet/charactersheet-features.js` accept a
narrower set of `featureType` values than the writers produce. The rows are
still listed on the **Features tab**, so nothing is lost outright; they are
missing from the **Overview summary card** and from the **"All Class
Features"** modal. The symptom, stated plainly: *"All Class Features" is not
all class features.*

### The contradiction — same file, 150 lines apart

```js
// :915-916  _renderClassFeatures — the Features tab: INCLUDE
// Optional Features (invocations, metamagic, etc.) are displayed with class features
if (f.featureType === "Optional Feature") return true;

// :764      _pShowMoreFeaturesModal — "All Class Features": EXCLUDE
features = allFeatures.filter(f => f.featureType === "Class");
```

The file already states the intended behaviour and then contradicts it. This
is what makes it a defect rather than a design choice — and the **sibling
Species branch ORs three spellings in both places**, so the pattern for
handling vocabulary variants is already established next door:

```js
:767   f.featureType === "Species" || f.featureType === "Subrace" || f.featureType === "Race"
:1336  [...byType.Species, ...byType.Subrace]
:764   f.featureType === "Class"          // ORs nothing
```

### Gate 2 — a write-only bucket

```js
:1303  const byType = {Class: [], Species: [], Subrace: [], Background: [], Other: []};
:1312  const type = f.featureType || "Other";
:1316  byType.Other.push(f);
```

`git grep -n 'byType.Other'` returns **exactly one occurrence in the file** —
that push. Reads are `byType.Class` (:1323/:1326/:1330/:1339),
`Species`+`Subrace` (:1336) and `Background` (:1349/:1352). `byType.Other` is
written and never read, so any `featureType` outside the four named buckets
disappears from `#charsheet-features-summary` (`charactersheet.html:993`).

### Measured, against real exports

290 characters / **6,663 feature rows** in
`test-results/exports-for-validation/`, produced by actual Builder / LevelUp /
QuickBuild E2E runs:

```
featureType         rows    share
Class               3847    57.7%
Species             1754    26.3%
Optional Feature     839    12.6%    <- dropped by both gates
Background           164     2.5%
<absent>              59     0.9%    <- dropped by both gates
Subclass               0     0.0%    <- corpus gap, NOT a product property
                    ----
dropped by BOTH      898    13.5%
```

**Read the last two rows together.** `57` of the `59` absent-`featureType`
rows carry **both `subclassShortName` and `className`** — `Colossus Slayer`,
`Giant Killer`, `Horde Breaker`, `Arcane Initiate`, `Lunar Embodiment`,
`Moon Fire`, `Eyes of the Dark`, `Strength of the Grave`. They are subclass
feature rows that simply never had `featureType` set. So the subclass half of
this defect is **already live in the corpus at 57 rows**; it is wearing
`undefined` rather than `"Subclass"`, and `:1312`'s `f.featureType || "Other"`
sends both spellings to the same write-only bucket.

Worst-affected exported builds, by dropped rows in a single character:

```
battle-master-fighter-aarakocra      32
chronopath-talent-human              31
arcane-archer-fighter-hochling       29
hunter-ranger-centaur                16
chained-fury-barbarian-minotaur      11
tdcsr-juggernaut-barbarian           11
```

The dropped names are precisely the picks that define those subclasses —
`Knockdown Assault`, `Leading Throw`, `Warning Strike` (Battle Master
maneuvers); `Aimed Spell`, `Bestowed Spell`, `Bouncing Spell` (Metamagic);
`Covering Fire`, `Doubleshot` (Arcane Shots); `Archery` (Fighting Style);
`Armor of Shadows` (Invocation); `Wary Stance`, `Farshot Stance`.

### Severity bounds — stated honestly

- **Features tab: unaffected.** `_renderClassFeatures` (:912-938) is
  deliberately lenient and returns true at `:916` (Optional Feature),
  `:918` (`f.className`) and `:922` (numeric `level`).
- **Overview summary card: bounded.** It is additionally gated by
  `isImportantFeature` (:1300) and `slice(0, 5)`, so not every dropped row
  would have rendered anyway. The *"+N more class features"* count at :1331
  is nevertheless understated, because it is `byType.Class.length - 5`.
- **Modal: unconditional.** `:758` reads `allFeatures` with **no** importance
  filter, so the exclusion there is total.

### The sibling — `featureType: "Subclass"` — reachable on core PHB content

The same two gates also drop `featureType: "Subclass"`, which has **three
writers and zero readers**:

```
charactersheet-respec.js:2768    featureType: "Subclass"                                  (literal)
charactersheet-state.js:15944    featureType: opt.subclassShortName ? "Subclass" : "Class"
charactersheet-state.js:16121    featureType: option.subclassShortName ? "Subclass" : "Class"
```

`git grep 'featureType === "Subclass"'` → **0**. `addFeature`
(`charactersheet-state.js:36434`) contains no `featureType` reference, so it
does not normalise.

**This is not an exotic path.** Census of `FeatureChoiceParser.extractChoices`
over all of `data/class/` — 37 choice groups, 214 options, of which **53 carry
`subclassShortName`** and therefore take the ternary's `"Subclass"` branch:

```
15  barbarian / Totem Warrior      5  fighter / Psi Warrior      2  monk / Drunken Master
11  ranger    / Hunter             4  rogue   / Soulknife        2  monk / Kensei
 9  barbarian / Storm Herald       3  bard    / Swords           2  warlock / Genie
```

Nine subclasses across seven classes, all core PHB/XGE/TCE — no homebrew, no
respec, no confirmation modal.

Driven end to end through `state:15944` (Jest, four positive controls: the
feature exists in `data/class/class-barbarian.json`; `getStructuredFeatureChoices`
returns a group whose options carry `subclassShortName`; the choice queues; and
`fulfillFeatureChoice` returns **`true`** before any output is read):

```
Totem Spirit -> "Bear"
  stored row        {name: "Bear", featureType: "Subclass", className: "Barbarian"}
  :764  featureType === "Class"     -> Bear ABSENT       (modal)
  :1312 byType                      -> Other: ["Bear"]   (write-only bucket)
  :918  f.className fallback        -> Bear PRESENT      (Features tab)
```

**Why the export corpus reported 0 — a *third* writer.** The 290 exports
contain 16 Barbarians and 7 Hunters, but not one Totem Warrior. The Hunter
rows are in the `<absent>` bucket, and **all 57 of them carry
`isSubclassFeature: true`** alongside `subclassShortName` and `className` —
the signature of `CharacterSheetClassUtils.getLevelFeatures`
(`charactersheet-class-utils.js:3296`), whose subclass pushes at `:3435`,
`:3475`, `:3517`, `:3553` and `:3621` emit exactly that shape and which
**contains no `featureType` assignment anywhere in its 340-line body.**

That is decisive for the fix: the `<absent>` rows and the `"Subclass"` rows
are two writers with one symptom. **Repairing the three `"Subclass"` writers
repairs 0 of the 57.** Only a read-side repair covers both.

### The vocabulary is wider than either gate

Every `featureType:` string literal assigned anywhere in `js/charactersheet/`:

```
19  "Class"          3  "Species"       1  "Subclass"     1  "Feat"
16  "Optional Feature"  2  "Background"    1  "Race"
```

plus three non-literal sources:

```
state:15936 / :16113   opt.subclassShortName ? "Subclass" : "Class"
state:43864            featureTypeLabel — DM-granted data features; takes the
                       PICKER'S UI LABEL first (see next section), then any
                       string on the payload, then "Feature"
class-utils:3296       getLevelFeatures — sets NO featureType at all
```

`buildFeatureStateObject` has **30 call sites across 6 files**, and
`getLevelFeatures` reaches `addFeature` without going through it at all.

Against that, the read side:

```
:764   accepts exactly ONE value      "Class"
:1303  byType has FIVE keys           Class · Species · Subrace · Background · Other
```

Two things fall out. `byType` carries a **`Subrace` bucket that no writer
fills** — there is no `featureType: "Subrace"` literal in the codebase — while
lacking buckets for seven values writers *do* produce (`Optional Feature`,
`Subclass`, `Race`, `Feat`, and the three label values in the next section).
And the asymmetry with the Species branch is now quantified rather than
asserted: **`:766` accepts three spellings for a value set of three; `:764`
accepts one spelling for a value set of eight.**

The `"Feature"` fallback named above is in fact **unreachable** — see the next
section, which measures what `state:43864` really produces. None of it appears
in the export corpus because the corpus exercises no DM grants; by the lesson
below, that is a statement about the corpus.

**Bound, stated honestly — and it narrowed.** `state:15944` is observed under
Jest. But Hunter's options *do* carry `subclassShortName` (11 of the 53), so a
Builder pick routed through `_fulfillSubfeatureChoice` would have stamped
`"Subclass"` — and the corpus Hunter rows are absent instead. So the live
wizard path for those picks is **not** `state:15944`, and its *browser*
reachability is **less** supported by the corpus, not more. `state:16121` and
`respec:2768` remain inferred from their write sites.

### A third `featureType` vocabulary — UI labels, written by a live path

`featureType` carries **three** vocabularies, not two, and only two of them are
quarantined.

1. **Authored code arrays** — an optionalfeature payload's own
   `featureType: ["EI"]`. *Correctly handled.* `state:43884-43885` hardcodes
   `featureType: "Optional Feature"` and diverts the array into
   `optionalFeatureTypes`, and `class-utils:5276` does the same for the
   `buildFeatureStateObject` route. The convention is stated in-code at `state:43861-43863`. **Do not
   widen the read gates to accept arrays** — nothing stores one.
2. **Sheet display buckets** — `Class`, `Species`, `Subclass`, … the values
   censused above.
3. **DM-grant UI labels** — the `<option>` text of a `<select>`, written
   straight into the discriminator. Not quarantined anywhere.

The third vocabulary is defined at `charactersheet-customabilities.js:3489`
and stamped onto the grant row at `:3525`:

```js
:3489  const sourceTypeLabels = {
           classFeature: "Class Feature",  subclassFeature: "Subclass Feature",
           optionalfeature: "Optional Feature",  feat: "Feat",  json: "Pasted",
       };
:3520  grants.features.push({grantKind: "dataFeature", …,
:3525      featureType: sourceTypeLabels[sourceType] || "Feature",
```

`state:43864` then hands that label to the builder, where `class-utils:5289`
(`explicitFeatureType || featureType`) lets it through unmapped:

```js
state:43864   const featureTypeLabel = feature.featureType || …  || "Feature";
state:43868   buildFeatureStateObject(payload, {featureType: featureTypeLabel, …})
state:43871   this.addFeature({...built, dmGranted: true, …})
```

Measured — all five labels driven through the real `buildFeatureStateObject`:

```
sourceType        stored featureType    :764   bucket   className   isSubclassFeature
classFeature      "Class Feature"       ✗      Other    "Fighter"   null      <- NEW
subclassFeature   "Subclass Feature"    ✗      Other    "Fighter"   null      <- NEW
json              "Pasted"              ✗      Other    null        null      <- NEW
optionalfeature   "Optional Feature"    ✗      Other    null        null
feat              "Feat"                ✗      Other    null        null
```

Three of the five are genuinely outside the sheet's vocabulary. The other two
coincide with values the sheet already writes, so they fail on the pre-existing
defect rather than on this one. The `|| "Feature"` fallback at `:3525` is
**dead**: `sourceType` can only be one of the four `<option>` values at
`:1858-1861` or the literal `"json"` at `:3626`, and `sourceTypeLabels` covers
all five. Likewise `state:43865`'s payload-string limb is redundant — the same
payload string wins again at `class-utils:5289` regardless.

**Reachability — a click, not a cascade.** `:3565` calls `addDataFeature` from
a plain `click` handler on a search result; `:3626` from the *Add from JSON*
button. No confirmation modal and no data dependency. Honest bound: the panel
sits behind a collapsed `<details>` labelled *Advanced Feature Grant (DM)* with
a permission warning (`:1850-1854`), and this was driven through the state API
with the picker's exact literal row shape (read verbatim from `:3520`), not
through the DOM click itself.

**This narrows the read-side repair.** A gate that ORs on
`isSubclassFeature`/`className` does *not* cover this writer class:
`isSubclassFeature` is `null` even on subclass grants, and `"Pasted"` / `"Feat"`
rows carry no `className` at all. Those need either a `dmGranted` limb on the
read side or a mapping at the write site.

### Suggested fix

The read side is the only place that covers every writer.

1. `:764` — OR in the other vocabularies, mirroring the Species branch, or
   invert to an **exclusion list**, which does not need updating each time a
   writer invents a value. Take the membership from the **written** set, not
   the compared set: `Species`, `Subrace`, `Race`, `Background`, **`Feat`**.

   The product already has this list — `charactersheet-features.js:924` — and
   it is the precedent for both the right membership and the wrong placement:

   ```js
   :914-922  if (f.featureType === "Class") return true;          // acceptors
             if (f.featureType === "Optional Feature") return true;
             if (f.className) return true;
             if (f.classSource) return true;
             if (f.level && typeof f.level === "number") return true;
   :924      if (f.featureType === "Race" || … === "Background" || … === "Feat") return false;
   ```

   `:924` never fires for a feat, because `respec.js:2457` writes a numeric
   `level` and `:922` accepts on numeric level two lines earlier. **An
   exclusion list placed after the acceptors is decorative** — it must go
   first. Note also that `Subrace` and `Racial` are compared but never
   written, while `Subclass` is written but never compared, which is where
   `byType`'s unfilled `Subrace` bucket came from.
2. `:1303`/`:1312` — the `Other` bucket must either be rendered or removed.
   Leaving it write-only is what swallowed five of the six vocabulary values
   silently, and it will swallow the sixth. Note `Subrace` is a bucket with no
   writer, so the list is already out of sync in both directions.
3. Consider normalising in `addFeature` (`charactersheet-state.js:36434`),
   which today does not touch `featureType`: a row carrying
   `isSubclassFeature: true` or `className` and no `featureType` could be
   stamped once, at the single point every writer passes through. Note this
   covers `getLevelFeatures` and the `"Subclass"` writers but **not** the
   DM-grant labels — `"Pasted"` and `"Feat"` rows carry neither limb, so they
   need either a `dmGranted` limb here or a label→vocabulary map at
   `state:43864`. This is the argument for the exclusion-list form of fix 1,
   which covers all four writer classes without enumerating any of them.
4. Regression pin: assert that a Battle Master's maneuvers, a Hunter's
   `Colossus Slayer`, **and** a DM-granted class feature appear in "All Class
   Features" — one per writer class. Verify the pin by reverting the fix and
   watching it go red; a green-on-revert pin proves nothing.

### Credit

Reachability of the `"Subclass"` half was established by the
`truemichato-plan-cs-bug-018-skips` session, which measured the 53/214 census,
drove `Totem Spirit → Bear` end to end, then identified `getLevelFeatures` as
the third writer behind the 57 `<absent>` rows — the finding that makes a
read-side repair the only sufficient one — and finally found the DM-grant label
vocabulary at `customabilities:3489`, the fourth writer class. The
`Optional Feature` half, the write-only `byType.Other` bucket, the
export-corpus measurement, and the vocabulary census were added while verifying
those reports; the per-label measurement, the dead `|| "Feature"` fallback, and
the limits of a `className`-based read repair likewise.

Two earlier revisions of this entry were wrong and are worth recording, because
both errors have the same shape. The first called the `"Subclass"` half
**latent** on the strength of `Subclass = 0 of 6,663` — a gap in the export
corpus, not a property of the product. The second attributed the 57 `<absent>`
rows to the same writers as the `"Subclass"` rows; they are a different writer
entirely, and a fix aimed at the `"Subclass"` sites would have repaired none of
them. **A frequency table cannot tell you which code path filled a bucket**, and
neither error was visible in the counts.

---

## CS-BUG-114 — Respec "Change Feat" is completely non-functional: it throws on every invocation, the modal never closes, and nothing is saved

**Status: Open** (product). Player-visible. Not fixed — filed only.

`CharacterSheetRespec._applyFeatChange` (`js/charactersheet/charactersheet-respec.js:2439`)
has two limbs for moving a feat. **Both are broken, and the one that always
runs throws.**

### Limb 1 — assigns to a property that does not exist

```js
:2443  if (oldFeat) {
:2444      let features = this._state.getFeatures();
:2445      features = features.filter(f => !(f.name === oldFeat.name && …));
:2446      this._state._character.features = features;      // <- _character is undefined
```

`git grep -nE '_character[^a-zA-Z]' -- js/charactersheet/` returns **exactly one
line in the entire tree** — `respec.js:2446` itself. Nothing declares,
initialises or otherwise references `_character`. The state object stores
features on `this._data.features`.

Driven against a real `CharacterSheetState` instance:

```
typeof state._character            ->  undefined
state._character.features = []     ->  TypeError: Cannot set properties of
                                       undefined (setting 'features')
```

### Limb 2 — pushes into a detached copy

```js
:2460  const features = this._state.getFeatures();
:2461  features.push(feature);                              // <- mutates a throwaway
```

`getFeatures()` (`charactersheet-state.js:35976`) is

```js
return this._data.features.map(f => ({...f, id: f.id || CryptUtil.uid()}));
```

— a fresh array of freshly-spread objects. Pushing to it cannot reach state.
Measured:

```
getFeatures().push(newFeat)  ->  _data.features 1 -> 1;  new feat present: FALSE
```

So even if limb 1 were removed, the new feat would still never be added.

### The throwing branch is the only reachable one

The guard at `:2443` is `if (oldFeat)`, where `oldFeat = history.choices?.feat`
(`:2440`). The *same expression* gates whether the "Feat" row is offered for
editing at all:

```js
:921   if (history.choices?.feat) {
:922       editable.push({type: "feat", label: "Feat", current: history.choices.feat});
```

`_editChoice:1074` dispatches `case "feat"` to `_editFeat` (`:1922`), whose
Apply button calls `_applyFeatChange` (`:2003`). A user can therefore only reach
`_applyFeatChange` through a row that exists *because* `history.choices.feat` is
truthy — so `oldFeat` is always truthy, and `:2446` always throws.

There is **no branch in which the feat swap silently half-succeeds**; the
no-`oldFeat` path is unreachable from the UI.

### What the user sees

The click handler at `:1997` has **no `try`/`catch`**, so the throw at `:2446`
aborts everything after it:

```js
:2003  await this._applyFeatChange(level, history, selectedFeat);   // throws here
:2005  doClose();                    // never runs
:2006  closeParentModal();           // never runs
:2007  this.render();                // never runs
:2009  await this._page.saveCharacter();   // never runs
:2010  JqueryUtil.doToast({type: "success", content: `Changed feat to …`});  // never runs
```

The modal stays open, no toast appears, nothing is persisted, and the only
evidence is an unhandled rejection in the console. The feature is inert rather
than corrupting — but see the warning below: **the inertness is load-bearing.**
The throw at `:2446` is the only thing standing between the user and silent
data loss, so a partial fix is strictly worse than no fix.

Everything downstream of `:2446` is therefore also dead code today, including
the ability-score application at `:2464-2480`, the history update at `:2483`
(`updateLevelChoice`) and the HP recalculation at `:2491`.

### ⚠️ Do not fix limb 1 alone — the one-word repair causes data loss

The two limbs are **stacked and independently sufficient**, not sequential. Limb
2 is broken for a reason that has nothing to do with `_character`, so repairing
only the property name removes the old feat and still never adds the new one.

Measured by driving the real `getFeatures()` body (extracted verbatim from the
committed source) with the `_applyFeatChange` statements copied as-is, starting
from a single feat row `["Alert"]` and swapping it for `Lucky`:

```
A  today, as committed        throws TypeError   rows ["Alert"]   old feat KEPT
B  `_character` -> `_data`,
   limb 2 untouched           no throw           rows []          BOTH LOST
```

So the observable effect of the obvious one-word repair is that the user's feat
silently disappears and nothing replaces it. **Fix both limbs in the same change
or neither.**

The underlying reason limb 2 cannot be fixed by accident:

```
getFeatures() === _data.features        ->  false   (new array)
getFeatures()[0] === _data.features[0]  ->  false   (new objects)
```

`getFeatures()` re-wraps every row via `.map(f => ({...f, id: f.id ||
CryptUtil.uid()}))`, so the array and every row are fresh and **top-level**
writes to them are discarded. That is what defeats limb 2: `features.push(...)`
and `row.someProp = x` are both unobservable.

#### ⚠️ It is NOT a read-only projection — do not "harden" it

`{...f}` is a **shallow** copy, so nested objects are shared by reference.
Driven against the real extracted body:

```
row === _data.features[0]            ->  false
row.uses === _data.features[0].uses  ->  TRUE     <-- ALIASED
row.name = "Renamed"   ->  live.name          unchanged  (discarded)
row.uses.current = 99  ->  live.uses.current  99         (PERSISTED)
```

So the rule is **top-level writes vanish, nested writes persist** — which is
more dangerous than read-only, because a nested write looks inert and isn't.

There is a live, load-bearing nested write. `charactersheet-combat.js:6933`
(`feature.uses.current--`, inside `_useCombatAction`) mutates a projection row
obtained from `renderCombatActions:5937`, and reaches live state *only* through
this aliasing. Nine lines later `:6942` (`features[idx].uses = feature.uses`) is
a top-level write onto a second projection and is dead — `features` is bound at
`:6939` and read afterwards only at `:6940` and `:6944`.

Deep-copying or freezing `getFeatures()` would therefore break feature-use
tracking for any row lacking a persisted `id`: `:6945`'s `setFeatureUses(fid, …)`
is guarded on `fid`, and for an id-less row `|| CryptUtil.uid()` mints a *fresh
random id on every call* (measured: two calls return different ids), so the
lookup misses and the call no-ops. Note `setFeatureUses` (`:38677`) also owns the
mirrored-resource sync, which the alias does not do — so such rows already get a
*partial* update today, and closing the alias would make it a total one. Whether
id-less rows exist in the product is **unmeasured**: `addFeature:36484` always
assigns an id, and 0 of 1,127 feature rows across 31 E2E export files lack one,
so it would take a legacy save restored verbatim by `loadFromJson`.

Under the narrower predicate *"mutates the returned array"*, exactly one call
site qualifies: `charactersheet-respec.js:2461`. `getFeatures()` has 48 call
sites in `js/` plus its declaration at `charactersheet-state.js:35976`. Both of
`_applyFeatChange`'s defects are unique in the tree — `_character` appears at
`:2446` and nowhere else — which is why neither is caught by any pattern used
elsewhere.

### Latent second-order defects, visible once limb 1 is repaired

These do **not** manifest today because control never reaches them. Anyone
fixing `:2446` must handle them in the same change or they become live:

1. **The new feat is still never added** — limb 2 above. This is the one that
   turns the repair into data loss; see the warning above.
2. **The old feat's effects are never reverted.** The code says so itself at
   `:2448-2449`: *"Remove old feat bonuses (simplified — full implementation
   would need to track all feat effects)"*. The ability increase applied by the
   outgoing feat at `:2473-2474` (`setAbilityBase`) has no inverse.
3. **`updateLevelChoice` at `:2483` would then diverge from `_data.features`** —
   history would name the new feat while the features list still held the old
   one.

### Suggested fix

1. `:2446` — replace with the real accessor. There is no public setter for the
   whole array; `removeFeature(id)` (`charactersheet-state.js`) is the canonical
   single-feature teardown and is what `removeFeaturesBySourceAbility:44508`
   deliberately delegates to, *"so any side effects the feature created via
   `addFeature` … are also cleaned up. A plain array filter would orphan them."*
   That comment is an argument against the filter-and-reassign approach at
   `:2444-2446` even if `_character` had existed.
2. `:2460-2461` — use `addFeature(...)` rather than pushing to `getFeatures()`.
3. Wrap `:2003` in `try`/`catch` so a future throw surfaces as a toast instead
   of a silently stuck modal.
4. Regression pin: respec a level's feat and assert the old feat row is gone,
   the new one is present, and `history.choices.feat` matches. Verify the pin by
   reverting the fix and watching it go red.

### How this was found, and the near-miss

Surfaced by the `truemichato-plan-cs-bug-018-skips` session while checking an
exclusion-list claim in CS-BUG-113 — unrelated to `featureType`, reached only
because that check sent them to `charactersheet-features.js:924`.

Their report characterised the failure as *"with a prior feat the handler throws
before the add; without one it no-ops silently … the user is told it worked
either way."* The second half describes an **unreachable** branch: `:921` and
`:2443` test the same expression, so the success toast at `:2010` cannot fire on
this path at all. The bug is simpler and more severe than reported — a total,
deterministic failure rather than a silent corruption — which is the better
outcome for users and the worse one for anyone who assumed the feature worked.

**Bound:** driven through the state API with the two statements copied verbatim
from `:2446` and `:2460-2461`, plus a static trace of the dispatch chain
`:921 → :1074 → :1922 → :2003 → :2439`. The DOM click itself was not performed.

### Amendment 3 — the one-word repair is a *three-way* divergence, not "both feats lost"; and the reported ASI path is unreachable

Two claims arrived from `truemichato-wicked-witch-sorcerer` after amendment 2.
One is refuted, one is accepted and strengthens the entry. Both were re-derived
here rather than taken on report.

> **Line-number note.** Everything above this amendment was measured at
> `208a85eb`; this amendment is measured at `8e967c3e`, where
> `charactersheet-respec.js` has shifted by two lines. The same statements are
> `:2446 → :2444`, `:2443 → :2441`, `:2460-2461 → :2458-2459`. Nothing about the
> defect changed — only the offsets.

**Refuted — there is no non-throwing branch.** The report proposed that
respeccing a level that took an *ASI* rather than a feat reaches
`_applyFeatChange` with a falsy `oldFeat`, skips the throwing block, and diverges
silently. It does not: ASI and feat are separate editable rows with separate
handlers. Enumerated at `8e967c3e`:

```
type: "feat" producers in charactersheet-respec.js   ->  1   (:923, gated :921 on history.choices?.feat)
_editFeat call sites                                 ->  1   (:1075, case "feat")
_applyFeatChange call sites                          ->  1   (:2001, inside _editFeat)
_editFeat / _applyFeatChange outside respec.js       ->  0   (tree-wide)
_getEditableChoices / _showEditModal call sites      ->  1 each (:659 / :667, same `history` object)
```

`case "asi"` routes to `_editAsi` (`:1071`), which never reaches
`_applyFeatChange`. So `oldFeat` is truthy on every invocation and `:2444` throws
on every invocation — the original finding stands unmodified. This is the *same*
enumeration that refuted the *original* report's "no-ops silently" branch; the
falsy-`oldFeat` branch has now been claimed twice, by two sessions, and is
unreachable both times.

**Accepted, and worse than amendment 2 said.** Amendment 2 measured the one-word
repair (`_character` → `_data`) as losing both feats. That understates it: the
statements *below* the discarded `push` write to **real** state, so the repaired
function leaves three subsystems disagreeing. Driven with the verbatim bodies of
`getFeatures` (`charactersheet-state.js:37932`) and `updateLevelChoice`
(`:8564`), swapping Alert → Resilient at level 4:

```
                     BEFORE            AFTER (one-word repair applied)
_data.features       ["Alert"]         []            <- old destroyed, new never added
_data.abilities.dex  14                15            <- Resilient's +1 APPLIED (real write, :2472)
levelHistory.choices Alert             Resilient     <- real write (:2481)
```

*(positive control: `dex` 14 → 15 proves the sequence executed rather than
short-circuiting.)*

All three of `_data.features`, `_data.abilities` and `_data.levelHistory`
serialize, so this **survives save/load**. The result is a character whose level
history claims a feat it does not have, carrying that feat's ability increase,
with an empty features list — and no error, because nothing throws any more.

This sharpens fix step 2 from "should" to "must, in the same change": repairing
`:2444` without simultaneously replacing `:2458-2459` with `addFeature(...)`
converts a visible total failure into an invisible partial one. The two limbs are
not merely stacked; the second limb's *neighbours* are live, which is why a
partial repair produces divergence rather than a no-op.

**Bound:** state API driven with the source statements copied verbatim; the
reachability result is a static enumeration at `8e967c3e`; the DOM click remains
unperformed.
---

## CS-BUG-118 — a feature caught by BOTH the initiative text-parse and a curated calc effect mints two modifier rows; the totals only stay correct because the two numeric chokepoints disagree

**Severity:** low today, latent-high. **Status:** fixed and migration-covered.

**Renumbered from CS-BUG-115.** Two sessions independently claimed 115 while
working in parallel branches; the entries merged cleanly because they sit at
different heading levels in different sections, so neither side saw a conflict.
115 stays with the Fluid Step entry (Belly Dancer), which landed on trunk first.

Right on Time (Cleric / Time Domain, TGTT) — "you add your Wisdom modifier to
your initiative" — is captured twice:

1. the **generic text-parse** at `charactersheet-state.js:1230`
   (`/add\s*(?:your\s*)?(\w+)\s*modifier\s*to\s*(?:your\s*)?initiative/gi`,
   `abilityMod: true`), which mints a row carrying `abilityMod: "wisdom"` and
   `value: 0`; and
2. the **curated calc effect** at `:26807`, which mints a second row carrying a
   resolved numeric `value`.

The `alreadyProcessed("Right on Time")` guard at `:26807` does not suppress the
second row, because the text-parsed one is added through a different path.

### Historical measurement

Cleric 3 / Time Domain / WIS 16 / DEX 10, features attached from the real
homebrew, `applyClassFeatureEffects()` run:

```
getNamedModifiers().filter(type === "initiative"):
  {name: "Right on Time", value: 0, abilityMod: "wisdom",  note: "From Right on Time"}
  {name: "Right on Time", value: 3, sourceType: "classFeature", note: "From Right on Time"}

getInitiative()                      -> 3   (correct)
aggregateModifiers("initiative").bonus -> 3   (correct)
```

So **no arithmetic is wrong today**. The user-visible defect is cosmetic: two
identically-named rows in the modifiers list, one of which renders `+0`.

### Why it is latent-high rather than cosmetic

The total is correct only by accident of an inconsistency between the two
numeric chokepoints:

| helper | feeds | reads `abilityMod`? |
|---|---|---|
| `_getNamedModifierEffectiveValue` (`:47112`) | cached `customModifiers` totals → `getInitiative()` | **no** |
| `_resolveNamedModifierNumericValue` (`:47730`) | `aggregateModifiers`, itemizers | **yes** (`:47756`) |

The text-parsed row resolves to 0 through the first helper, which is the one
that feeds the initiative total. Teach `_getNamedModifierEffectiveValue` to read
`abilityMod` — an obvious-looking consistency fix — and initiative silently
becomes **+6**. Anyone making the two helpers agree must delete one of these
rows in the same change.

### Blast radius

Not Time-Domain-specific. Any feature whose text matches that pattern *and* has
a curated initiative effect is exposed. `_getFeatureInitiativeBonuses` (`:12988`)
covers Temporal Awareness (Chronurgy), Dread Ambusher (Gloom Stalker) and
Rakish Audacity (Swashbuckler) through a different route; their prose should be
checked against the `:1230` pattern before that route is unified.

### Resolution and pin

`test/jest/charactersheet/CharacterSheetTGTT.test.js` →
*"stores one live Right on Time modifier row (CS-BUG-118)"* asserts one dynamic
`abilityMod: "wis"` row and an initiative total of +3. Both numeric readers now
resolve live ability modifiers through the same logic, the curated snapshot row
is no longer emitted, and `_migrateRightOnTimeModifiers()` removes only the
obsolete numeric twin from old saves.

---

## CS-BUG-116 — Re-activating a state never re-applied its self-imposed conditions — FIXED

**Status:** Fixed (`charactersheet-state.js`, `addActiveState`).
**Severity:** Medium. **Scope:** generic — every active state that declares
`addsConditions`, not one feature.

### Symptom

The first activation of a state applied its condition. Every subsequent
activation of the *same* state applied nothing, while still reporting
`addsConditions` on the state object. The character looked like it had the
drawback and did not.

### Measurement

Cleric 6 / Time Domain, Eyes of the Future Past (declares Blinded), driven
through the real browser UI (Playwright, activate → deactivate → long rest →
activate):

| Cycle | `state.addsConditions` | `state._managedConditions` | `hasCondition("blinded")` |
|---|---|---|---|
| 1st activate | `["blinded"]` | `[{name: "blinded", source: "XPHB"}]` | `true` |
| after deactivate | `["blinded"]` | `[]` | `false` |
| **2nd activate** | `["blinded"]` | **`[]`** | **`false`** ← bug |
| 2nd activate (fixed) | `["blinded"]` | `[{name: "blinded", source: "XPHB"}]` | `true` |

### Root cause

`addActiveState` has a reactivation branch: when a state with the same
`sourceFeatureId` (custom) or `stateTypeId` already exists, it refreshes the
existing object's fields and `return`s its id. That early `return` sits
*before* the `_applyStateAddedConditions` call at the end of the function, so
only the create path ever applied conditions.

Deactivating correctly releases the conditions and empties
`_managedConditions`, so the second activation started from a clean slate and
then did nothing — the two halves were individually correct and only wrong in
sequence, which is why unit tests that exercised a single activate/deactivate
cycle passed.

### Fix

Call `this._applyStateAddedConditions(existing, stateType)` immediately before
the reactivation branch returns. `_applyStateAddedConditions` is idempotent
(it skips anything already in `_managedConditions`), so this is safe on paths
where `activateState` also reaches it.

### Regression pin

`test/jest/charactersheet/CharacterSheetTGTT.test.js` —
"re-activating a self-imposed-condition state re-applies the condition
(CS-BUG-116)" runs three full activate/deactivate cycles, so an odd/even
artifact cannot pass it.

---

## CS-BUG-117 — Level-up ASI step wedged on any class granting BOTH an ASI and a feat — FIXED (test infra)

**Status:** Fixed (`test/e2e/pages/LevelUpPage.ts`). Product code unaffected.
**Severity:** High for the E2E suite — blocked **every** TGTT spec at L4+.

### Symptom

Every TGTT E2E spec that levelled past 3 failed with the wizard stuck open and
the toast "Please complete all choices for Ability Score Improvement".

### Measurement

`tgtt-time-domain-cleric.spec.ts`: 3 failed / 3 passed / 2 skipped before the
fix; 6 passed / 2 skipped after. Reproduced on a clean checkout of
`character-sheet-wip` with all product changes reverted, confirming it was
pre-existing and unrelated to the Time Domain work.

### Root cause

TGTT's L4 rule grants an ASI **and** a feat (`isBothAsiAndFeat`,
`charactersheet-levelup.js:1311`). In that branch the product deliberately
renders **no** `asi-type` mode radios (`:1984-1993`) — there is no mode to
choose. The page object looked up its mode radio with an unscoped
`input[type='radio']` plus the loose label regex
`/Increase Ability Scores|Ability Score Improvement/i`, which then matched the
**XPHB feat literally named "Ability Score Improvement"** and clicked it as if
it were a mode toggle. That feat carries `ability` sub-choices, which were
never filled, so `isFeatChoiceSpecComplete` (`:1334`) failed and the wizard
refused to close.

### Fix

Scope mode-radio lookups to `input[name='asi-type']` and match on
`r.value === "asi" / "feat"` first, falling back to label text. Exclude
`asi-type` radios and any radio whose label starts with "Ability Score
Improvement" from the `featRadios` pool.

### Note

This was a *test-infra* defect, not a product defect — the sheet renders the
combined ASI+feat step correctly. It is recorded here because it silently
suppressed L4+ coverage for the whole TGTT suite.

---

## CS-BUG-119 — "action-economy" feature grants are computed into write-only `calculations` keys with zero product consumers

**Status**: **Fixed (College of Jesters completeness pass)**
**Surfaced**: College of Jesters (TGTT) full-support audit, Gifted Acrobat (L6).
**Component**: Character Sheet · `charactersheet-state.js` · `getFeatureCalculations()`.

### Symptom

A class/subclass feature that changes **action economy or movement cost**
— rather than a number the sheet already tracks — is parsed, computed and
then dropped on the floor. Gifted Acrobat (Bard / College of Jesters, L6)
grants three things:

| Grant | Surface | Effective? |
|---|---|---|
| Climbing speed equal to walking speed | `speed:climb` `equalToWalk` modifier | **Yes** |
| Escaping a grapple costs a bonus action | `getActionEconomyOverrides()` | **Yes** |
| Standing from prone costs 10 ft | `getMovementOverrides()` | **Yes** |

### Fix

The state now exposes generic `getActionEconomyOverrides()` and
`getMovementOverrides()` contracts. Gifted Acrobat feeds those contracts,
and the Combat tab renders the resulting action and movement notes rather
than leaving the calculation keys write-only. Jester Acts that temporarily
change action or movement rules use the same contracts.

The Jester Playwright matrix checks both Gifted Acrobat overrides through
the shared state API, while the Jester runtime Jest suite covers the same
contracts together with the turn-scoped Act variants.

---

## CS-BUG-120 — `endSave` and `effectsBuilder` are readable only from the state *type* registry, so a prose-detected state can never carry them

**Status**: Open (documented seam, not fixed — nothing needs it today).
**Surfaced**: batch-3 integration review, after CS-BUG-116 fixed the same
asymmetry for a sibling property.
**Component**: Character Sheet · `charactersheet-state.js`.

### Symptom

Three sibling activation properties describe what a running state does.
Only one of them can be carried by a state *instance*:

| Property | Type registry | Instance fallback |
|---|---|---|
| `addsConditions` | yes | **yes** (added by CS-BUG-116's fix) |
| `endSave` | yes | **no** |
| `effectsBuilder` | yes | **no** |

`getStateEndSave()` is `ACTIVE_STATE_TYPES[stateTypeId]?.endSave || null`, and
the `effectsBuilder` resolution in `activateState()` reads
`stateType?.effectsBuilder` — neither consults the state instance.

A state produced by prose detection rather than a hand-authored registry entry
resolves to `stateTypeId: "custom"`. `ACTIVE_STATE_TYPES.custom` declares
neither property, so such a state silently cannot have an end-of-state saving
throw or level-scaled effects, no matter what its feature text says.

### Why it matters

This is the exact shape of CS-BUG-116, which was a real defect: `addsConditions`
was type-only, so homebrew toggles that impose a condition on their owner were
inert. That was fixed by adding an instance fallback. The two neighbouring
properties were left type-only, so the same class of defect is still reachable —
it simply has no caller yet.

The trigger is a homebrew toggle whose prose declares an end-of-state save
(the Dance of the Country's "DC 10 Constitution save or gain a level of
exhaustion" shape) *without* a curated `ACTIVE_STATE_TYPES` entry. Today every
such state happens to be curated, which is why nothing is broken.

### Suggested fix

Mirror the CS-BUG-116 resolution: have `getStateEndSave()` and the
`effectsBuilder` lookup prefer the type declaration and fall back to the
instance, and give `parseSelfImposedConditions`'s sibling parsers somewhere to
write an instance-level `endSave`. Do all three together — the lesson of
CS-BUG-116 is that fixing one member of a sibling set leaves the others as
quiet traps.

### Bound

Verified by reading both call sites; no behavioural repro exists because no
uncurated state currently declares either property. Filed to stop a third
session rediscovering the asymmetry from scratch.

---

## CS-BUG-140 — subclass optional-feature progressions were *skipped*, not summed, whenever they shared a `featureType` with the class — FIXED

**Status:** fixed in this change set. Found while adding Beastheart (MCDM,
`BST`); it was **not** a Beastheart-only defect — it silently mis-granted a
core PHB subclass too.

### Blast radius — enumerated, not estimated

The changed branch fires **only** where a subclass `optionalfeatureProgression`
`featureType` **intersects** a class-level one. Every non-intersecting
progression takes a byte-identical path, so the affected set is exactly the set
of intersections. Enumerated across all of `data/class/*.json` and the bundled
`homebrew/`:

| Class | Subclass | featureType | class curve | subclass curve | before | after |
|---|---|---|---|---|---|---|
| Fighter (PHB) | Champion (PHB) | `FS:F` | `{1: 1}` | `{10: 1}` | 1 at L10 | **2 at L10** |

**That is the complete list — one official pair, no bundled-homebrew pair.**
XPHB Fighter declares no class-level `optionalfeatureProgression`, so the 2024
Champion cannot intersect and is unaffected.

**Independently confirmed by the coordinating session: `TOTAL: 1`.**

The enumeration is reproducible — run from the repo root:

```js
// node -e '...' — lists every subclass whose optionalfeatureProgression shares a
// featureType with its parent class. Any row printed is a behaviour change.
const fs = require("fs"), path = require("path");
for (const f of fs.readdirSync("data/class").filter(f => f.endsWith(".json"))) {
	const d = JSON.parse(fs.readFileSync(path.join("data/class", f), "utf8"));
	const cls = {};
	(d.class || []).forEach(c => (c.optionalfeatureProgression || []).forEach(p => {
		const k = `${c.name}|${c.source}`;
		cls[k] = (cls[k] || []).concat(p.featureType);
	}));
	(d.subclass || []).forEach(sc => {
		const ctypes = (cls[`${sc.className}|${sc.classSource}`] || []).flat();
		(sc.optionalfeatureProgression || []).forEach(p => {
			const shared = [].concat(p.featureType).filter(t => ctypes.includes(t));
			if (shared.length) console.log(`${sc.className}(${sc.classSource}) / ${sc.name}(${sc.source}) ft=${shared} prog=${JSON.stringify(p.progression)}`);
		});
	});
}
```

Re-run it after any data update: a newly-printed row is a class whose grant
counts changed, and each one needs the increment-vs-restatement check below.

Champion's level-10 *Additional Fighting Style* is a genuine second pick, so the
new total of 2 is correct and the old total of 1 was the bug: the pick was never
offered at all.

### Why this cannot over-grant

The merge sums two **cumulative** curves against one shared "already known"
count. It would over-grant only if a subclass curve *restated* the class total
rather than adding to it (e.g. a subclass declaring `{10: 2}` to mean "two
total, including the class's one"). **No such case exists in official data** —
the single intersection above is an increment. If a future brew adopts the
restating shape it must express it as an increment instead; there is no way to
distinguish the two from the data alone.

### The old guard's intent is still under test

Removing a guard without replacing it is how the opposite bug arrives later, so
`CharacterSheetArcaneArcherShots.test.js` pins both halves:

- a subclass `CTM:*` progression is **still refused** (the level-up
  bonus-method path owns that grant) — merging it would read 3 instead of 1;
- a subclass declaring an unrelated `featureType` leaves the class curve
  untouched, proving the merge is per-`featureType` and not per-subclass.

### Repro (PHB, no homebrew required)

1. Build a **Fighter → Champion** and take them to level 10.
2. Champion's *Additional Fighting Style* (10th) grants a **second** Fighting
   Style.
3. Observe the Fighting Style picker: it still offers **one** pick, not two.

### Root cause

`CharacterSheetClassUtils.getOptionalFeatureGains` merged the class-level and
subclass-level progressions with an **overlap guard**: if a subclass
progression declared a `featureType` the class progression already used, the
subclass progression was *skipped entirely*.

The guard was presumably meant to stop a subclass that merely restates its
parent class's progression from double-counting. But the common real case is
the opposite — a subclass that grants *additional* picks of a type the class
already grants. `FS:F` (Fighting Style, Fighter) is exactly that shape, so
Champion's extra pick was dropped on the floor.

Beastheart hits the same shape twice over: Infernal Exploits (L3/L11) and
Nature Exploits (L3/L11) both grant `BST:EXP` picks on top of the class's
Primal Exploits.

### Fix

Replaced the skip with an **additive merge** via a new
`_sumCumulativeProgressions` helper. Both progressions are cumulative
level→count maps, so the correct combination is a per-level sum, carried
forward. A subclass that restates its parent's progression is not a real shape
in any shipped data, and the guard was never protecting against an observed
case.

### Affected tests

`CharacterSheetArcaneArcherShots.test.js` had one test asserting the *old*
behaviour (that the subclass progression was ignored). It was rewritten as two
behavioural tests — one asserting the summed count, one asserting the
single-source count is unchanged.

### Bound

Full `test/jest/charactersheet` suite green afterwards (472 suites / 14,398
tests), so no other class relied on the skip.

---

## CS-BUG-141 — companion cards silently dropped resistances, immunities, condition immunities, and two movement types — FIXED

**Status:** fixed in the Beastheart change set. **Not a Beastheart bug** — it is a
defect in the shared `_data.companions[]` render path and affects every companion
the sheet has ever drawn.

### Symptom

`_parseBestiaryCreatureToBeastRecord` has always parsed `resistances`,
`immunities` and `conditionImmunities` off the source stat block and stored them
on the companion record. **Nothing ever rendered them.** A companion whose stat
block granted damage resistance displayed no resistance anywhere on the sheet.

Separately, the two companion renderers open-coded their own movement summary and
had drifted to *different subsets*:

| Renderer | walk | fly | swim | climb | burrow |
|---|---|---|---|---|---|
| companion detail card | ✅ | ✅ | ✅ | ✅ | ❌ |
| compact companion row | ✅ | ✅ | ✅ | ❌ | ❌ |
| picker preview (correct) | ✅ | ✅ | ✅ | ✅ | ✅ |

So a Bulette Companion's `burrow 30` and a Giant Spider Companion's `climb 30`
were invisible on the card even though both were correctly stored.

### Why it went unnoticed

This is the *reader/writer divergence* silent-failure shape: the value is computed
and stored correctly, and the only thing missing is a reader. There is no error,
no warning, and no visual difference between "this companion has no resistances"
and "this companion's resistances are never drawn" — so the feature that granted
one looks unimplemented rather than unrendered.

It surfaced only because Beastheart's Primordial bond (Primal Bulwark) and
Infernal bond (Fiendish Form) both *grant* companion resistances, which made the
missing row load-bearing rather than merely cosmetic.

### Fix

Two small generic helpers in `charactersheet.js`, used by every companion
renderer:

- `_getCompanionDefencesHtml(companion)` — renders Resistances / Immunities /
  Condition Immunities, omitting each row entirely when empty so a companion with
  no defences does not gain three blank lines.
- `_getCompanionSpeedString(companion)` — one movement summary covering all five
  movement types, replacing both open-coded copies.

No state or parsing change: the data was already correct.

### Bound

Full `test/jest/charactersheet` suite green afterwards. Because both fixes are
render-only and additive, no existing companion assertion changed.

### Lesson

When a granted companion effect "doesn't work", check that a **reader** exists for
the field before concluding the grant is unimplemented. Three of the four
silent-failure instances found across the parallel class sessions have this same
shape, and all of them fail invisibly.

---

## CS-BUG-130 — a permanently-granted non-walk speed was discarded, so a feature-granted fly speed never appeared

**Status**: **Fixed** (this pass).
**Surfaced**: Talent (MCDM `TalPsi`) full-implementation pass, while wiring
Telekinetic 14 *Mind Wings* (a flat 60 ft flying speed).
**Component**: Character Sheet · `charactersheet-state.js` —
`getSpeed()` / `getSpeedByType()`.

### Symptom

A class or subclass feature that grants a **flat, permanent** non-walking speed
(fly, swim, climb, burrow) produced no speed at all. `getSpeedByType("fly")`
returned `0` even though `aggregateModifiers("speed:fly")` reported the correct
`+60` with the correct source.

### Root cause

`getSpeedByType` guards non-walk speeds behind a "does this character actually
*have* this movement type?" check — correctly, because otherwise every character
with a swim-speed *bonus* item would gain a swim speed from nothing. That guard
consulted the race's speed block and **active states only**. A permanent
feature-granted movement type had nowhere to declare itself, so the guard said
"you cannot fly", and the +60 was thrown away by the very code that had just
computed it.

This is the "correct code wired to the wrong input" shape: nothing was
mis-calculated, the answer was discarded one layer later.

### Fix

Generic, not Talent-specific. `speed`-type registry effects may now carry
`grantsMovementType: true`, which `addNamedModifier` persists onto the modifier
record; a new `_getGrantedSpeedFromFeatures()` reads those records and the guard
consults it alongside race and active states. Any future feature that *confers*
rather than *augments* a movement type opts in with one flag.

Note for whoever touches this next: **do not also raise `base`** in
`getSpeedByType`. `speedMods[type]` already contributes the granted value; adding
it to the base as well doubles the speed. This was caught by the existing
speed suite.

### Tests

`CharacterSheetTalentSpecializations.test.js` — Mind Wings produces a real 60 ft
fly speed at Telekinetic 14 and none at 13.

---

## CS-BUG-131 — a `useFeatureDescription` toggle's `hpMaxIncrease` was computed correctly and then never applied

**Status**: **Fixed** (this pass).
**Surfaced**: Talent full-implementation pass, wiring Metamorph 2
*Psionic Toughness*.
**Component**: Character Sheet · `charactersheet-state.js` —
`activateState()` and `_stateContributesHpMaxIncrease()`.

### Symptom

Activating Psionic Toughness left both maximum and current hit points unchanged,
despite `_getPsionicToughnessStateEffects()` returning
`{type: "hpMaxIncrease", value: 14}` and `_aggregateActiveStateHpEffects()`
reporting `total: 14`. Every layer computed the grant; the character never got it.

### Root cause

`activateState` gates the HP sync behind `involvesHpMaxIncrease`, deliberately —
unrelated states (Wild Shape) manage HP out-of-band and must not trigger a
recalculation. But that predicate read **only**
`options.customEffects || stateType.effects`.

States registered with `useFeatureDescription: true` carry **no static `effects`
array** by design: everything they grant depends on level, ability modifier or
proficiency bonus, so it is computed live by
`_getSupplementalActiveStateEffects`. For any such state the predicate is
structurally guaranteed to be `false`. The same omission existed in
`_stateContributesHpMaxIncrease`, which governs the *deactivation* side, so the
bug was symmetric and would have left a stale grant behind had the activation
worked.

### Fix

Both predicates now union the static effects with
`_getSupplementalActiveStateEffects(stateTypeId, state)`. The activation-side
call passes `state: null`, which every current provider tolerates — a provider
that needs the live record must keep tolerating it, since at that point in
`activateState` the record does not yet exist.

### A wrong turn worth recording

The first diagnosis blamed `getMaxHp()`'s explicit-max branch for not adding
`_aggregateActiveStateHpEffects()`, and "fixing" it broke ten Aid tests by
double-counting. `getMaxHp()` is correct as written: an explicitly-stored
maximum is refreshed by `recalculateHp()` whenever state changes, so the grant
is *already inside* `_data.hp.max`. **Do not add it again there.** The failure
was upstream, in deciding whether to refresh at all.

### Tests

`CharacterSheetTalentSpecializations.test.js` — Psionic Toughness moves both max
and current HP by `INT + level`, floors the total at 1, and reverses cleanly when
the state ends.

---

## CS-BUG-132 — four of the nine Psionic Exertion options were offered but did nothing

**Status**: **Fixed** (this pass).
**Surfaced**: Talent audit (empirical probe, not a TODO comment).
**Component**: Character Sheet · `charactersheet-state.js` —
`_detectPsionicActivation()`.

### Symptom

*Destructive Power*, *Expanded Power*, *Overwhelming Power* and *Shared Power*
appeared in the Psionic Exertion picker, were selectable, and then produced no
Use button and charged no strain. The sheet offered a choice that silently did
nothing — the worst failure mode, because the player believes they paid.

### Root cause

The strain-cost detector matched a single narrow regex,
`/gain (?:up to )?(\d+|your proficiency bonus) strain/`. The four dead options
phrase their cost differently — "gain strain equal to the power's order" and
variants — so no cost was found, no activation was detected, and the feature
degraded to display text.

Three subclass features (*Mind Surgeon*, *Truth Hurts*, *Manifest Ally*) were
dark for exactly the same reason.

### Fix

Replaced the single regex with an ordered `PSIONIC_STRAIN_COST_PATTERNS` table
in `_detectPsionicStrainCost()`, yielding a derived cost of
`"powerOrder" | "halfPowerOrder" | "proficiencyBonus" | "any" | <number>`.
One table change revived seven features; no per-feature code was written.

### Tests

`CharacterSheetTalentSpecializations.test.js` — each revived option's cost
resolves to its correct derived form and charges the right strain.

---

## CS-BUG-133 — the per-discipline "Adept" manifestation-die reroll was decorative for all six disciplines

**Status**: **Fixed** (this pass).
**Surfaced**: Talent audit.
**Component**: Character Sheet · `charactersheet-state.js` —
`rollManifestationTest()`.

### Symptom

*Chronopathy Adept* (and its five siblings) minted a real, spendable resource
pool that the sheet displayed and let the player decrement — but
`rollManifestationTest()` contained a single `RollerUtil.randomise` call and no
reroll path whatsoever. Spending the resource changed nothing.

Chronopath was the only specialization with any calculations at all, so this was
simultaneously the *best*-supported and a broken case.

### Fix

`rollManifestationTest(order, {allowAdeptReroll, powerType})` now performs the
reroll, takes `Math.max(first, reroll)` per RAW ("use either roll"), consumes the
pool, and — importantly — does **not** consume it when the first roll already
succeeded. The feature is resolved generically from a `disciplines` map on
`PSIONIC_MANIFESTERS["talent|talpsi"]` keyed by the `_psionicPowerType` code
(`CP/MM/PK/RP/TK/TP`) already stamped on every power, so one implementation
covers all six specializations instead of six near-identical copies.

### Tests

`CharacterSheetTalentSpecializations.test.js` — the reroll changes the outcome,
consumes the pool, and is *not* consumed on an initial success; asserted for
every discipline.

---

## CS-BUG-134 — active-state damage defences read `target` only, so a registry-shaped `damageType` immunity was silently dropped

**Status**: **Fixed** (this pass).
**Surfaced**: Talent full-implementation pass, adding Metamorph 14 *Psionic
Evolution*'s poison immunity.
**Component**: Character Sheet · `charactersheet-state.js` —
`_getDamageDefenceFromStates()`.

### Symptom

An active-state effect of `{type: "immunity", damageType: "poison"}` produced no
immunity. `getImmunities()` returned `[]`. No error, no warning — the effect was
enumerated, failed to parse, and was skipped by `continue`.

### Root cause

The character sheet has **two effect vocabularies** that overlap but differ:

| Purpose | `FeatureEffectRegistry` | `ACTIVE_STATE_TYPES` / supplemental |
|---|---|---|
| Damage immunity | `{type: "immunity", damageType: "poison"}` | `{type: "immunity", target: "poison"}` |
| Speed | `{type: "speed", speedType: "fly", value: 60}` | `{type: "bonus", target: "speed:walk", value: 10}` |
| Advantage | `{type: "modifier", modType: "deathSave:advantage"}` | `{type: "advantage", target: "deathSave"}` |
| Read by | `aggregateModifiers(type)` | `getAdvantageState(type)` / the `*FromStates` collectors |

`_getDamageDefenceFromStates` called `_damageTypeFromEffectTarget(e.target)` and
`continue`d on a null. An author who has just written registry effects — which
is exactly what writing a new class involves — reaches for `damageType` by
muscle memory and gets silence.

### Fix

The collector now falls back to `e.damageType` when `e.target` yields nothing.
Purely additive: the fallback cannot change any effect that already parsed, so
no existing state's defences move.

This is the third instance this pass of the same failure shape — effect computed
correctly, then discarded by a reader looking at the wrong field (see CS-BUG-130
and CS-BUG-131). The lesson is not "document the vocabularies harder"; it is
that these readers should tolerate both spellings, because a silent drop is
indistinguishable from an unimplemented feature.

> **This is now a named architectural seam.** A further instance was found
> independently by the Sun Bloodline session (active-state `sense` effects) on an
> unrelated class. The seam — both paths, the confirmed instances, the
> tolerant-reader remedy and its limits, the `_fromFeatRegistry` dispatch that
> makes the registry's two `sense` spellings *both correct*, and the explicit note
> that full reconciliation is a separate refactor which must not ride along on
> class work — is documented under **"Named architectural seam: the two effect
> vocabularies"** in
> [10-known-limitations.md](10-known-limitations.md#technical-debt).
>
> Read especially **"Three sessions, three false positives"** there before filing
> a divergence as a defect: three sessions, including this one, each traced writer
> → one reader, found no match, stopped, and filed a confidently wrong bug. Trace
> to the observable getter instead.

### Tests

`CharacterSheetTalentSpecializations.test.js` — Psionic Evolution's poison
immunity and poisoned/disease condition immunities appear at 14 and not at 13.

---

## CS-BUG-135 — Psionic Evolution was gated at Metamorph 10 instead of 14

**Status**: **Fixed** (this pass, before shipping — self-inflicted, recorded so
the boundary test is not "simplified" away later).
**Component**: Character Sheet · `charactersheet-state.js` —
`_getPsionicToughnessStateEffects()`.

Metamorph's level-10 feature is **Death Foiled** (a resurrection with no
persistent effects); **Psionic Evolution is level 14**. The supplemental
active-state provider granted Psionic Evolution's +10 speed from level 10 —
four levels early — even though `_getTalentSpecializationCalculations` gated the
same feature correctly at 14. The two halves of one feature disagreed.

An off-by-four on a speed bonus is invisible in play until someone counts
squares, which is why the replacement test asserts the **13/14 boundary**
explicitly rather than just "it works at 20".

Caught by re-deriving every subclass feature level from the source JSON rather
than trusting the implementation. All other 41 gating levels across the seven
specializations were verified correct against the source in the same pass.

---

## CS-BUG-136 — every `sense:` named modifier was counted twice, so Skulker granted blindsight 20 ft instead of 10 — FIXED

**Status**: **Fixed.** Reported by the Talent pass, fixed in a dedicated pass.
**Surfaced**: Talent pass, while verifying (and disproving) a claim that the
feat registry's `{senseType, value}` spelling had no reader.
**Component**: Character Sheet · `charactersheet-state.js` — `getSense()`,
`getSenses()`, `_recalculateCustomModifiers()`, `getCustomModifier()`.

### Symptom

Reproduced end-to-end on a clean state, no Talent content involved:

```js
state.addFeat({name: "Skulker", source: "XPHB"});
state.getSense("blindsight");        // → 20   (RAW: 10)
```

Fully generic — not Skulker-specific, and nothing to do with feats:

```js
state.addNamedModifier({name: "T", type: "sense:darkvision", value: 60});
state.getSense("darkvision");        // → 120  (expected 60)
state.getSenses().darkvision;        // → 120
```

Both the additive and `setValue` variants double. Any feat, feature, item or
custom modifier that grants a sense through a `sense:X` named modifier is
affected.

**A second live case, found during the fix.** The Gae Bolg artifact (TGTT)
carries `{type: "sense:truesight", value: 60, setValue: 60}` as an item effect,
which is registered as a named modifier — so it rendered **truesight 120 ft**
instead of 60. Its test asserted
`expect(state.getSenses().truesight).toBeGreaterThanOrEqual(60)`, which passes
just as happily at 120. A second flag-shaped assertion, in a second file, hiding
the same 2×.

### Root cause

**Two readers of one write.** `_recalculateCustomModifiers()` resets
`customModifiers.senses` and then folds every `sense:X` named modifier into it:

```js
} else if (mod.type.startsWith("sense:")) {
    const sense = mod.type.split(":")[1];
    if (cm.senses[sense] !== undefined) {
        if (mod.setValue) cm.senses[sense] = Math.max(cm.senses[sense], value);
        else              cm.senses[sense] += value;
    }
}
```

`getSense()` then reads `customModifiers.senses` **and** re-derives the same
named modifiers independently:

```js
const namedBonus = this._data.namedModifiers
    ?.filter(m => m.enabled && m.type === `sense:${sense}`)
    ?.reduce(...);
return Math.max(baseSenses[sense], senseMods[sense], itemSenses[sense], ...)
    + namedBonus + ...;
```

`senseMods` already *contains* `namedBonus`. Since `customModifiers.senses` is
reset and fully re-derived from named modifiers on each recalculation, it holds
no independent user-entered value — so the addition is pure duplication, not a
merge of two sources.

### The fix

**`getSense()` is the single owner; the fold is deleted.**

New private helper `_getNamedSenseContribution(sense)` returns `{add, set}` —
the sum of the additive `sense:X` modifiers and the best `setValue` grant.
`getSense()` calls it; `getSenses()` and `getCustomModifier("sense:X")` route
through it. The `sense:` branch of `_recalculateCustomModifiers()` is gone,
replaced by a comment naming the owner so it cannot be silently re-added.

**Why not the other side.** Dropping `namedBonus` and keeping the fold — the
first of the two options suggested above — would have been *strictly worse than
the bug*. `customModifiers.senses` is initialised with only the four canonical
keys and the fold was guarded by `if (cm.senses[sense] !== undefined)`, so a
homebrew sense name never folded at all and was already counted **exactly
once**, via `namedBonus`. Removing that path would have traded a visible 2× on
four senses for a silent **0×** on every other sense name. Verified empirically:
before the fix, `sense:echolocation` value 30 returned 30, not 60.

Three further reasons the read path is the right owner:

- **Arithmetic position.** `namedBonus` is added *on top of* the
  `Math.max(base, item, states, gemstone)` group, while `cm.senses` sat *inside*
  it. Named modifiers are additive over the base sense, so the additive position
  is the correct one; promoting `cm.senses` would have meant lifting it out of
  the max and adding it — i.e. rebuilding `namedBonus`.
- **Documented commitment.** The worked-example table in
  [10-known-limitations.md](10-known-limitations.md) already names
  `getSense()`'s `namedBonus` as the reader for the feat `sense` spelling.
- **House convention.** The `_fromFeatRegistry` guard in `_applyFeatureEffect`
  exists specifically to stop registry effects reaching a second applier that
  "would double-count them", with `"sense"` in that set by name. One owner, not
  two reconciled — the same shape as this fix.

**Two adjacent changes shipped in the same pass.** Neither is part of
CS-BUG-136; both are recorded here only because they touch the same lines.

- **`setValue` semantics — tracked separately as
  [CS-BUG-137](#cs-bug-137--a-setvalue-sense-grant-was-added-on-top-of-an-existing-sense-instead-of-competing-with-it--fixed).**
  A `setValue` grant was *added* on top of the `Math.max(...)` group rather than
  joining it, so "you gain blindsight 10 ft" extended an innate blindsight 30 ft
  to 40. This is **not** the double-count and is not fixed by fixing it: with a
  base of 30, removing the duplication alone still yields `max(30, …) + 10 = 40`.
  It changes numbers independently, so it has its own entry, its own `describe`
  block and its own number.
- **`getSenses()` no longer hardcodes the four canonical keys.** It now
  delegates per key to `getSense()` over the union of every contributor (base
  senses, `itemSenses`, `itemSenseBonuses`, item `senseBonus:*` effects,
  `sense:*` named modifiers, active-state sense effects, gemstone sense
  effects), emitting non-canonical keys only when non-zero. Before this, a
  homebrew sense was readable through `getSense("echolocation")` but invisible
  everywhere the player could actually see it.

  **All three `getSenses()` consumers were traced, not assumed.** The Overview
  (`buildSensesDisplay`, which has an `extraKeys` path) already handled
  arbitrary keys. **The PDF export (`charactersheet-pdf.js`) and Play Mode
  (`charactersheet-playmode.js`) did not** — both tested the four canonical
  names by hand and silently dropped anything else. Both were routed through
  `buildSensesDisplay`, which removes the triplicated ordering/labelling logic
  and is why a homebrew sense now reaches all three surfaces. No consumer
  indexes a key it has not first tested, so a variable key set cannot throw.

  Because the display path is now the *only* consumer, and all three call sites
  share it, the canonical-key assumption cannot reappear in one surface without
  reappearing in all of them.

  > **Correction.** An earlier draft of this entry claimed the NPC statblock
  > exporter was a fourth consumer that "already filtered falsy". It is not a
  > consumer at all: `charactersheet-npc-exporter.js` calls neither `getSenses()`
  > nor `getSense()` — its only sense-related code is a prose regex. The claim
  > came from a grep match read as a call site without opening the file. Kept
  > visible rather than quietly deleted, because it is the same
  > infer-from-the-writer error this entry exists to warn about, committed while
  > writing the warning.

  **It also closed a pre-existing divergence, which is worth naming rather than
  absorbing:** the old `getSenses()` applied gemstone `sense` effects to
  **darkvision only** (a hardcoded `gemstoneDarkvision` local), while
  `getSense()` applied them to whatever sense the effect named. The two getters
  already disagreed; delegation resolves it in `getSense()`'s favour. Nothing
  observable changes today — the only gemstone with a `sense` effect
  (`charactersheet-upgrades.js`, the Cat gemstone) grants darkvision — but a
  future non-darkvision gemstone would have been visible through `getSense()`
  and absent from the Overview. The two are now structurally incapable of
  drifting, which `CharacterSheetSymbolicModifiers.test.js` already pins.

**A capability the fold had, now carried across.** The fold resolved values
through `_getNamedModifierEffectiveValue()` (symbolic tokens **plus** `perLevel`
and `proficiencyBonus`); the read path used bare
`_resolveSymbolicModifierValue()` and silently ignored the latter two. The new
helper uses the full resolver, so a `perLevel` or `proficiencyBonus` sense
modifier now scales correctly instead of contributing its bare value.

`customModifiers.senses` is kept — zeroed on every recalculation, present in the
default state, merged on load — as a documented vestigial no-op, so a legacy
save that persisted a non-zero value cannot resurrect a phantom sense range. It
now has zero readers.

**Deliberate non-goal.** The `sense:`+`setValue` intercept in the feature-effect
applier (which calls `setSense()` and returns, creating no named modifier) is
now redundant with the `named.set` handling. Collapsing it was left out of
scope: it also serves race senses, respec, `_classFeatureSenses` cleanup and the
R23 interdiction-boon cleanup, and it never fired for Skulker in any case (the
registry entry carries no `setValue`).

### Blast radius — measured, not estimated

The original report guessed four test files. The merged tree has **28** files
referencing senses, ~20 with exact `toBe` assertions on derived values — but the
fix moves **only the named-modifier path**, so nearly all of them were unaffected.
Confirmed by simulating the fix before applying it (zeroing `cm.senses` after
each recalculation is arithmetically identical to deleting the fold):

| Path | Before → after | |
|---|---|---|
| Feat `Skulker` (named modifier) | 20 → **10** | the bug |
| Item `Gae Bolg` (item effect → named modifier) | 120 → **60** | the bug |
| Rogue 14 `Blindsense` (class feature → base senses) | 10 → 10 | unchanged |
| Twilight cleric `Eyes of Night` (class feature → base) | 300 → 300 | unchanged |

Corroborated structurally: of the five registry entries with sense effects, only
the two Skulker variants use the `{senseType, value}` feat spelling that reaches
`addNamedModifier`; `Feral Senses`, `Blindsense` and `Eyes of Night` use
`{sense, range}` and write base senses. And corroborated by the suite itself —
the item, class-feature and interdiction-boon sense tests already asserted
*correct* exact values before the fix, which is only possible because those
channels never touched the fold. **The full charactersheet suite passed
unchanged after the fix** (475 suites, 14,758 tests): not one test had been
pinning the doubled number.

### Why it went unnoticed

The existing coverage asserts the **effect object**, not the derived value:

```js
// CharacterSheetFeatEffects.test.js
state.addFeat({name: "Skulker", source: "XPHB"});
expect(senseMod).toBeDefined();
expect(senseMod.value).toBe(10);     // ← the modifier is 10; getSense() is 20
```

`getSense()` is never called, so the doubling passes cleanly. This is exactly
the flag-assertion anti-pattern the contributing guide warns about, and it is
the reason a plainly visible 2× error survived. The Gae Bolg
`toBeGreaterThanOrEqual(60)` is the same failure in its inequality form: an
assertion loose enough to be satisfied by the wrong answer.

### Coverage added

`CharacterSheetSenseAggregation.test.js` — 24 tests (20 for this bug, 4 for
CS-BUG-137), **every one asserting on `getSense()` / `getSenses()` output**,
never on a modifier object. Covers the
three primary regression guards (additive, `setValue`, Skulker end-to-end), the
non-canonical sense name that made "just delete `namedBonus`" wrong, additive vs
set semantics in both directions, `perLevel` / `proficiencyBonus` / symbolic
resolution, `getSenses()`↔`getSense()` parity across all keys, the untouched
item and base-sense channels, and an assertion that `customModifiers.senses`
stays all-zero — which goes red the moment the fold returns.

Both pre-existing flag assertions were upgraded in place: the Skulker test now
also asserts `getSense("blindsight") === 10`, and the Gae Bolg test asserts an
exact `60` rather than `toBeGreaterThanOrEqual(60)`.

`CharacterSheetPdf.test.js` and `CharacterSheetPlayMode.test.js` gained senses
blocks covering a non-canonical sense reaching the rendered output, canonical
senses ordering ahead of it, and a zero-range sense being omitted rather than
printed as `0 ft.` — the two surfaces that previously dropped homebrew senses
had no sense-key coverage at all.

**Mutation-tested, one defect at a time.** A guard that cannot fail is worse
than none, so each change was reverted independently and the coverage checked
for red:

| Mutation | Red |
|---|---|
| fold restored + `getSense()` reading it inside the max | 9 |
| the above **plus** `named.set` added rather than maxed (the exact original arithmetic) | 16 |
| `getSenses()` reverted to hardcoded canonical keys | 6 |
| the PDF and Play Mode renderers reverted to their own hardcoded key lists | 4 |

Every primary guard, both upgraded assertions and the Gae Bolg case go red on
the full-original arithmetic. Note the additive and `setValue` guards fail on
*different* mutations, which is the mechanical demonstration that CS-BUG-136 and
CS-BUG-137 are two defects and not one: the `setValue` guard survives mutation 1
untouched.

**Verified against the real-save corpus too.** The 912 assertions in
`CharacterSheetNpcExporter.realsaves.test.js` are gated on `npc-exports/`, an
untracked corpus of real character saves that is absent from every worktree and
every fresh clone — so the suite self-skips (153 placeholder tests) wherever
that corpus is missing, and the fixing session could not run it. The integrating
session ran it against this change: **912 passed**, and the full charactersheet
suite reads **477 suites / 15,549 tests / 0 skipped / 0 failed** with the corpus
present, against **476 / 14,790 / 153 skipped** without it. Both are honest
readings of different environments.

Worth knowing before comparing test totals across sessions, because the numbers
do not decompose the obvious way. The file is partly parameterised, so the
corpus **multiplies** part of it rather than adding a fixed amount:

| | without corpus | with corpus |
|---|---|---|
| inside `describe.each(availableTable)` | 33 (one placeholder pass) | 33 × 24 = 792 |
| sibling describes, not per-save | 120 | 120 |
| **total** | **153** (all skipped) | **912** |

The 24 is `SAVE_NAMES.length`, not the number of files in `npc-exports/` —
`available` filters the fixed name list, so **any save on disk whose name is not
in `SAVE_NAMES` is silently ignored** and contributes nothing. Counting `*.json`
overstates the corpus — measured, `npc-exports/` holds **44** `.json` files but
only **24** saves; the other 20 are `.picklog`/`.report` sidecars for ten of
them. An earlier revision of this paragraph published that 44 as the corpus
size, which is why the file count is called out here rather than left implicit.

The decomposition is worth stating because the *net* alone does not constrain
it: any placeholder/per-save split differing by 759 reproduces the observed
totals equally well, so "the arithmetic closes" is not by itself evidence that
the split is right. What makes this one checkable is that 33, 120 and 24 are
each measurable **without** the corpus, and together they predict the corpus
figure exactly — a wrong parameter would miss 912 rather than land on it.

Consequence: a "N passed, 0 skipped" baseline is **not portable** between the
author's checkout and a worktree, and a mismatch is not evidence of a
regression. `CraftingDataFreshness.test.js` is the same hazard against
`.cache/crafting/` — and note both degrade *silently toward green*, since a
missing corpus skips rather than fails.

### Lesson

Found only by tracing the write all the way to the observable getter rather
than stopping at the first reader. The same discipline that disproved the
`senseType` claim in
[10-known-limitations.md](10-known-limitations.md#technical-debt) surfaced this:
verifying "does it arrive?" answers "does it arrive *once*?" for free.

The fix pass added a corollary. Two separate assertions were load-bearing in the
wrong direction — one asserting the modifier object, one asserting an inequality
— and both passed against a doubled value. **An assertion that cannot
distinguish the right answer from the wrong one is not coverage.** Where a
derived value is exactly knowable, assert it exactly.

---

## CS-BUG-137 — a `setValue` sense grant was added on top of an existing sense instead of competing with it — FIXED

**Status**: Fixed.
**Surfaced**: while fixing [CS-BUG-136](#cs-bug-136--every-sense-named-modifier-was-counted-twice-so-skulker-granted-blindsight-20-ft-instead-of-10--fixed); found by probe, not by a failing test.
**Component**: Character Sheet · `charactersheet-state.js`.
**Severity**: Low — needs a character who *already has* the sense being granted.

### Symptom

A character with innate blindsight 30 ft who gains a "you have blindsight 10 ft"
effect ended up with **blindsight 40 ft**. The lesser grant extended the greater
one instead of being absorbed by it.

### Why it is not CS-BUG-136

They are easy to conflate — same three lines, same pass — so the discriminator
is worth stating plainly. `getSense()` computed
`Math.max(base, …) + named.set + named.add`. With base 30 and a `setValue` 10:

| | duplication present | duplication removed only | CS-BUG-137 also fixed |
|---|---|---|---|
| result | 40 | **40** | **30** |

Removing the double-count does not move this number at all. Reaching 30 requires
the separate change of moving `named.set` **into** the `Math.max` group, which
alters results for anyone relying on the additive behaviour. Conversely, with no
pre-existing sense the two are indistinguishable (`0 + v === max(0, v)`) — which
is why **Skulker is unaffected by CS-BUG-137** and why this never showed up on
the official-content case that motivated the parent bug.

### Root cause

`setValue` modifiers were summed into the same additive term as ordinary ones.
The flag's meaning — *set* the sense to this range rather than *add* to it — was
recorded on the modifier and then ignored at aggregation.

### Fix

`_getNamedSenseContribution()` returns `{add, set}` as two distinct channels, and
`getSense()` places `set` inside the max group and `add` outside it:

```js
Math.max(base, itemSenses, statesBonus, gemstone, named.set) + named.add + …
```

Max is the established semantics for this flag elsewhere in the file, which is
the evidence this is a fix and not a preference:

- the `sense:`+`setValue` intercept in the feature-effect applier writes only
  `if (mod.value > currentValue) setSense(...)` — never a sum;
- the Hellsight boon test asserts an active state's 60 ft *wins over* an innate
  30 rather than producing 90.

### Coverage

`CharacterSheetSenseAggregation.test.js` → `describe("CS-BUG-137 …")`, four tests
asserting on `getSense()` output: a `setValue` below an existing sense is
absorbed (30 stays 30), one above it wins (30 → 60), the largest of several
competing `setValue` grants wins, and `setValue` composes with an additive
modifier as `max(base, set) + add` rather than `base + set + add`. Mutation-
tested alongside CS-BUG-136.

### Lesson

Two independent behaviour changes to the same expression look like one change in
a diff. Splitting them cost one `describe` block and one entry; conflating them
would have buried a numbers-changing edit inside a bug fix, where nobody
searching for the regression would ever find it.

---

## CS-BUG-122 — Stalker's Prowess's speed and jump bonuses were gated on Hybrid Transformation, so they vanished out of form — FIXED

**Status**: Fixed.
**Surfaced**: Blood Hunter (BH2022) full-class implementation pass.
**Component**: Character Sheet · `charactersheet-state.js`, `charactersheet.js`.

### Symptom

An Order of the Lycan Blood Hunter of level 7+ had a walking speed of 30 ft
while in their normal form and 40 ft only while transformed. The long-jump
(+10 ft) and high-jump (+3 ft) bonuses behaved the same way.

Reproduced empirically before the fix: at Blood Hunter 7 (Lycan),
`getWalkSpeed()` returned `30` untransformed and `40` after
`activateHybridTransformation()`.

### Root cause

Stalker's Prowess (Order of the Lycan 7) reads:

> Your speed increases by 10 feet, and you add 10 feet to your long jump
> distance and 3 feet to your high jump distance. **Your hybrid form also gains
> the following additional benefit.**

Three of those clauses are unconditional; only the trailing *additional*
benefit (Improved Predatory Strikes, the attack-roll bonus) is form-gated. The
code gated all four:

- `charactersheet-state.js` — the speed bonus was emitted from inside
  `getBloodHunterHybridEffects()`, a function that returns `[]` unless the
  transformation is active.
- `charactersheet.js` — the jump bonuses were behind
  `if (isHybrid && calc.hasStalkersProwess)`.

The likely origin is the feature's placement in the source JSON: it is a
subclass feature of a transformation-themed order, and the "also" in the last
sentence is easy to read as scoping the whole paragraph.

### Fix

Added `getStalkersProwessSpeedBonus()` next to `getDarkAugmentationSpeedBonus()`
and wired it into the same four permanent speed-composition sites (the speed
breakdown components, both raw-walk sums, and `getSpeedByType()`). It derives
from the class + subclass directly rather than from `getFeatureCalculations()`,
for the recursion reason already documented on `getDarkAugmentationSpeedBonus()`
— `getFeatureCalculations()` reads speeds back for features such as Stormborn,
so routing a speed getter through it closes an infinite loop.

Dropped the `isHybrid &&` guard on the jump bonuses. The attack-roll bonus
stays hybrid-gated, which is correct.

### Verification

At Blood Hunter 7 (Lycan): walk speed is `40` both in and out of hybrid form.
At level 6 (before the feature) it is `30`. At level 10 it is `45` — Stalker's
Prowess (+10) stacking with Dark Augmentation (+5), proving the two compose
rather than one shadowing the other.

---

## CS-BUG-123 — Subclass lookup tables missed saves that stored a `shortName`

**Status:** FIXED
**Area:** Spellcasting / subclass resolution (`charactersheet-state.js`)
**Severity:** High for Order of the Profane Soul; latent for any subclass whose
`name` and `shortName` diverge.

### Symptom

An Order of the Profane Soul Blood Hunter got **no Pact Magic at all** — zero
spell slots at every level — when the save had stored the subclass as its
`shortName` (`"Profane Soul"`) rather than its full `name`
(`"Order of the Profane Soul"`).

### Root cause

Four subclass-keyed lookups indexed **only** on `cls.subclass?.name`:

- `subclassProgressionFallback[...]` (two call sites) — decides `"pact"`
- `PACT_TABLE_BY_SUBCLASS[...]` — picks the reduced pact grid
- the spellcasting-ability `switch (subclassName)`

For almost every subclass in the codebase `name === shortName`
(`"Eldritch Knight"`, `"Gambler"`), so the omission was invisible. Blood
Hunter is the first class whose two forms **diverge** — `"Order of the X"` vs
`"X"` — so a shortName-keyed save matched nothing, `progression` resolved to
`null`, and the character was treated as a non-caster.

This was found by an independent probe, not by the existing tests: the suite
only ever constructed the subclass by its full name.

### Fix

Added a generic `static lookupBySubclass(subclass, table)` that mirrors the
`name || shortName` defensiveness already used elsewhere in the file (e.g. the
Lycan speed getter), plus a `SUBCLASS_CANONICAL_NAME` map for the four Blood
Hunter orders, whose forms genuinely differ. All four lookups now route through
it. Because it is a lookup **helper** rather than a per-class special case, any
future subclass with a diverging shortName is covered by adding one map entry.

### Verification

`CharacterSheetBloodHunterOrders.test.js` asserts the derived slots, not a flag:

- Warlock is unchanged at L1/11/17/20 (1@1, 3@5, 4@5, 4@5) — proving the shared
  pact-table generalisation did not regress the base class.
- Profane Soul L19 yields **2 slots of 4th level** via the full name.
- Profane Soul L19 yields the **same** 2@4 via the shortName (the regression).

---

## CS-BUG-124 — Order of the Mutant's mutagens had no UI at all: the pool was reachable, the effect was not — FIXED

**Status:** FIXED
**Area:** Order of the Mutant / mutagens (`charactersheet-state.js`, `charactersheet.js`)
**Severity:** High — the order's entire signature mechanic was unreachable by a player.

### Symptom

A player could level an Order of the Mutant Blood Hunter to 18, watch the
**Mutagen** resource pool appear and tick down on a rest, and never once drink a
mutagen. There was no way to learn a formula, no way to consume one, and no way
to end one. The counter moved; nothing happened.

That is the worse shape of failure: a missing button reads as unfinished, but a
**counter that does nothing reads as working**.

### Root cause

The state layer was complete and correct — `MUTAGENS` (20 formulas, each with a
benefit *and* a drawback), `consumeMutagen()`, `endMutagen()`, `flushMutagens()`,
`getAvailableMutagens()` — and carried **81 passing tests**. Every one of those
tests called `consumeMutagen()` directly. Not one entered where a player enters.

Nothing above the state file ever called any of it:

| Check | Result |
|---|---|
| `consumeMutagen` / `endMutagen` production callers outside `charactersheet-state.js` | **zero** |
| `MTGN` anywhere in `js/charactersheet/` | **absent** |
| `mutagenFormulasKnown` readers | **none** — computed at `:18360`, read only by a test |

The controller dispatch that routes an activatable feature by its
`optionalFeatureTypes` already handled `BC` (Blood Curse) and `CR` (Crimson
Rite). `MTGN` — declared in the same `optionalFeatureTypes` block of the same
source file — was simply never added.

**Why MTGN specifically, and not BC or CR.** This is structural rather than an
oversight, and the distinction matters for anyone adding a future pool. The
BH2022 class data declares an `optionalfeatureProgression` for exactly three
pools — `BC`, `CR` and `FS:F` — so the **generic** `getOptionalFeatureGains`
machinery discovers those, surfaces them in the picker, and enforces their
counts with no class-specific code at all. `MTGN` is declared in **no**
`optionalfeatureProgression`, on the class or on any subclass: mutagen formulas
known come from a subclass feature's prose, not from a progression table. So no
generic path could ever have reached it, and it needed explicit wiring that BC
and CR got for free.

That also explains why `bloodCursesKnown` and `crimsonRitesKnown` are computed
and unread without being bugs — they duplicate what `optionalfeatureProgression`
already delivers — while `mutagenFormulasKnown` genuinely was inert. A calc key
with no reader is only a defect when nothing *else* delivers the same behaviour.

`mutagenFormulasKnown` (4/5/6/7/8 at levels 3/7/11/15/18) was *computed but not
enforced*: `getAvailableMutagens()` gated on character level only, so the "known"
cap was inert — a second, quieter instance of the same defect.

### Fix

1. **Split the two meanings of "available".** `getLearnableMutagens()` is the
   level-eligible pool (the old behaviour); `getAvailableMutagens()` now returns
   what the character actually **knows**. The names had been doing one job for two
   concepts, which is why the cap had nowhere to attach.
2. **Enforce the cap at every writer.** `learnMutagenFormula()` refuses past the
   cap; `setKnownMutagenFormulas()` truncates; and `getKnownMutagenFormulas()`
   itself truncates on read, so a respec, a level-down, or a stale save cannot
   leave a character over cap.
3. **Make the formulas reachable.** `_reconcileMutagenFormulaFeatures()` creates
   one activatable feature row per known formula, tagged
   `optionalFeatureTypes: ["MTGN"]` so it flows through the **same** generic
   picker path BC and CR already use. The row's description carries the benefit
   **and** the drawback, because a mutagen you can drink without seeing its cost
   is a trap.
4. **Wire the entry points.** `detectActivatableFeature()` recognises `MTGN`;
   `charactersheet.js` dispatches it to `_pConsumeMutagen()` (a
   `pGetUserBoolean` consume/end toggle whose description states the effect, the
   side effect, and the concoctions remaining) and routes the Mutagencraft
   feature to `_pManageMutagenFormulas()` (`pGetUserMultipleChoice`, capped).
   No bespoke modal: both decisions fit the house prompt vocabulary.

### Verification

`CharacterSheetBloodHunterMutagenUi.test.js` was written to **enter where a
player enters**, and it immediately found two further defects in the fix itself:

- feature rows were built only when a resource reconcile happened to run, so
  learning a formula could leave nothing to click — the writers now own that
  invariant;
- `getKnownMutagenFormulas()` filtered by eligibility but not by cap.

Neither was visible from below the UI layer. The 81 pre-existing tests were
migrated to a `drink()` helper that learns before consuming, so they now exercise
the real gate rather than asserting the unlimited behaviour they were written
against.

### Lesson

Eighty-one honest tests all entered *below* the missing layer. Coverage counted
at the state file was excellent and told us nothing about whether the feature
existed. **At least one test per mechanic must enter at the layer the player
touches** — that is the only kind that could have caught this.

---

## CS-BUG-125 — Brand of Sundering was a missing feature, not a missing calculation — FIXED

**Status:** FIXED
**Area:** Order of the Ghostslayer (`charactersheet-state.js`)
**Severity:** Medium — an 11th-level capstone rider did nothing and appeared nowhere.

### Symptom

An Order of the Ghostslayer Blood Hunter reached 11th level and their crimson
rites did exactly what they did at 10th. Brand of Sundering was not mentioned on
the sheet in any form.

### Root cause

`hasBrandOfSundering` and `brandOfSunderingRiteBonusDamage` were assigned in
`getFeatureCalculations()` and had **zero readers**. The framing "the damage is
computed and never applied" understates it: with no consumer for the `has` flag
either, nothing rendered, gated, or so much as named the feature. A one-line fix
that added the die would still have left the feature invisible.

The keys also survived a dynamic-access check — `getFeatureCalculation(key)` and
the data-driven `calculations[effect.dcCalculation]` resolution are the two ways
a "dead" key can secretly be live, and neither referenced them.

### Source-text note (deliberate, not an oversight)

> "…leaving them vulnerable to your Crimson Rite feature. **Whenever you hit a
> creature with a weapon for which you have an active crimson rite**, you roll an
> additional hemocraft die… Additionally, if a branded creature has the
> Incorporeal Movement trait… it can't move through creatures or objects **while
> branded**."

The extra-die sentence omits "branded" while the very next sentence in the same
feature includes it. The omission is therefore deliberate, and the die is
implemented as **unconditional** — it rides every rite hit, not only hits against
a branded creature. Flagged here because the reading is arguable and a future
reader deserves the evidence rather than the conclusion.

### Fix

`crimsonRiteDamage` becomes `2dN` at Ghostslayer 11 (scaling with the hemocraft
die, not pinned to d8), so the extra die rides the **existing** per-weapon rite
rider rather than needing a parallel path. `_refreshActiveCrimsonRiteDamage()`
re-points rites that were already lit, so a rite kindled at 10th doesn't keep
rolling one die after level-up — and doesn't keep rolling two after a level-down.
The target-side half (Incorporeal Movement) is surfaced as `info` on the
`brandedTarget` state; see CS-BUG-150.

### Verification

Ghostslayer 11 → `2d8`, 17 → `2d10`; Ghostslayer 7 → `1d6` and Lycan 11 → `1d8`
prove the scoping. A live-rite test lights a rite at 10th and asserts the dice
change on reaching 11th. Two pre-existing Rite of the Dawn assertions went red at
exactly levels 11 and 17 — i.e. exactly where Sundering applies — confirming they
had encoded the unfixed behaviour; both were updated with the reason inline.

---

## CS-BUG-150 — Brand of Axiom and Brand of the Sapping Scar: flags assigned, zero readers — FIXED

**Status:** FIXED
**Area:** Order of the Mutant / Order of the Profane Soul (`charactersheet-state.js`)
**Severity:** Medium — same shape as CS-BUG-125, in two more orders.

### Symptom

`hasBrandOfAxiom` (Mutant 11) and the Profane Soul's Brand of the Sapping Scar
were computed and never read. Neither feature appeared anywhere on the sheet.
Brand of Axiom's save DC was calculated into `brandOfAxiomDc` and consumed by
nothing.

### Root cause

Three of the four orders gain an 11th-level rider on the *branded creature*, and
each was represented only as a calc flag. The sheet tracks one character, so an
effect resolving on someone else's turn has no numeric home — but "no numeric
home" was silently allowed to become "no representation at all".

### Fix

The `brandedTarget` entry in `ACTIVE_STATE_TYPES` now names an
`effectsBuilder: "getBrandedTargetEffects"` — the **existing generic hook** in
`activateState()`, so no shared code is special-cased. The builder returns one
`info` effect per brand the character actually has, with its DC and damage
resolved into the text: Castigation, Tethering, Sundering, Axiom, Sapping Scar,
and the Voracious. Marking a target branded now states, in one place, everything
that brand does to it.

`info` effects on a state are genuinely rendered (the active-states tooltip,
`charactersheet-combat.js`), which is why this path was chosen over
`FeatureEffectRegistry`. **Registry `info` effects are aggregated but rendered
nowhere**, so registering the brands there would have reproduced the exact defect
being fixed — that is recorded in a comment beside the registry so the next
person doesn't try it.

### Verification

Each order surfaces exactly its own riders — Ghostslayer gets Sundering, Mutant
gets Axiom, Profane Soul gets the Sapping Scar, Lycan at 15 gets Tethering and
the Voracious — and a 6th-level Blood Hunter of any order gets Castigation alone.
The Axiom line is asserted to contain the character's real Hemocraft DC, and the
Tethering line its real `4d6`, its DC, and *"the attempt fails"* rather than a
"save for half" that the source does not say.

### Not a bug — recorded so it isn't "fixed" later

`hasBrandOfTheVoracious` has two readers and only one is gated on
`brandedTarget`. That asymmetry is **faithful to the source**: the feature has
two clauses with two different conditions — the bloodlust save advantage requires
hybrid form only, while the attack advantage requires a branded target. Leave it.

---

## CS-BUG-151 — Ending a mutagen from the Active States panel left the list populated — FIXED

**Status:** FIXED
**Area:** Order of the Mutant (`charactersheet-state.js` → `deactivateState`)
**Severity:** Low-Medium — player-visible, and it blocked a legal action.

### Symptom

Consuming a mutagen, then ending it with the generic **End** control on the
Overview Active-States panel, left `_data.activeMutagens` unchanged. The effects
were correctly removed, so nothing looked wrong — but `getActiveMutagens()` kept
reporting the mutagen as active, the feature row still read as "active", and
`consumeMutagen()`, which refuses a key already in that list, silently **refused
the re-drink** until the player ended it a second time.

### Root cause

`mutagen` is a single generic state carrying the *union* of every consumed
mutagen's effects, so it goes through the ordinary `deactivateState` path. That
path only flipped `active = false`; the backing list was owned by `endMutagen()`,
which the panel never calls. One writer, two exits, and only one of them cleaned
up.

### Fix

Clear `_data.activeMutagens` (and `mutagenIgnoredDrawback`) inside
`deactivateState` when the state is `mutagen`, matching the astral cross-state
cleanup idiom directly above it. `flushMutagens()` clears the list *before*
calling `deactivateState`, so there is no recursion.

### Regression test

`CharacterSheetBloodHunterMutagenUi.test.js` → *"leaves no residue behind, so the
same mutagen can be drunk again"*. Verified to go red with the fix disabled.

---

## CS-BUG-152 — After drinking your last concoction, the mutagen row went dead — FIXED

**Status:** FIXED
**Area:** Order of the Mutant (`charactersheet-state.js` → `featureOwnsItsCost`)
**Severity:** Medium — a reachable feature became unreachable at exactly the
moment a player would use it.

### Symptom

Clicking a `Mutagen: <Name>` row while one was active is supposed to offer
**"End it"**. With an empty Mutagen pool the click produced only a toast and
nothing happened.

### Root cause

`_activateFeatureState` (`charactersheet.js`) runs a generic pre-flight that
refuses to dispatch when `resource.current < cost`, returning *before*
`_pHandleR20FeatureActivation` and therefore before the MTGN handler. Consuming
your last concoction empties the very pool the End path was gated on. The cost
model was right for drinking and wrong for ending — and `_pConsumeMutagen`
already resolves its own cost either way.

### Fix

Return `true` from the existing `featureOwnsItsCost` escape hatch for any feature
tagged `MTGN`. Keyed on the **structural** `optionalFeatureTypes` marker rather
than row names, because mutagen rows are generated per known formula.

### Regression test

`CharacterSheetBloodHunterMutagenUi.test.js` → *"exempts an MTGN row from the
resource pre-flight"*, including a negative control (`Blood Maledict` must still
return `false`). Verified to go red with the fix disabled. Also exercised through
the real click path by `tgtt-mutant-blood-hunter.spec.ts`.

### How it was found

Only by driving the UI. Every Jest test called `consumeMutagen()` directly and so
entered *below* the pre-flight — the same class of blind spot as CS-BUG-124.

---

## CS-BUG-153 — Three auto-granted blood curses shipped meta-text instead of mechanics — FIXED

**Status:** FIXED
**Area:** Mutant / Ghostslayer / Profane Soul (`charactersheet-state.js` →
`ensureBloodHunterResources`)
**Severity:** Medium — the player could not read what the curse does.

### Symptom

Blood Curse of Corrosion (Mutant 15), Blood Curse of the Exorcist (Ghostslayer
15) and Blood Curse of the Souleater (Profane Soul 18) each rendered as:

> "You gain the Blood Curse of X for your Blood Maledict feature. This doesn't
> count against your number of blood curses known."

That is commentary *about* the grant, not the curse. The save ability, the DC,
the effect and the Amplify rider were all absent, and activation detection had
nothing to parse. Blood Curse of the Howl (Lycan 18) was written correctly, which
is why the pattern was not obvious.

### Fix

Replaced all three descriptions with the real base + Amplify text from the
BH2022 source, keeping the "doesn't count against" sentence as a trailing note
where it belongs.

### Regression test

`CharacterSheetBloodHunterMutagenUi.test.js` → parameterised over **all four**
auto-granted curses, asserting the description does not *begin* with the grant
note and does carry an `Amplify:` rider. Note that not every curse has a saving
throw — the Souleater is a self-buff reaction — so asserting one would fail on
correct data.

---

## CS-BUG-154 — An active Crimson Rite was invisible on the weapon it empowered — FIXED

### Symptom

A Blood Hunter pays hit points to bind a Crimson Rite to **one chosen weapon**,
and the rite then rides that weapon's damage rolls until it ends. With two
weapons equipped, nothing on either attack row indicated which one carried the
rite — an active rite and no rite at all looked identical.

### Root cause

The rite's bonus damage is real, but it is applied **at roll time** inside the
damage roller (`charactersheet-combat.js` → `getExtraDamageFromStates()`). No
static surface consulted it: the attack row's damage badge renders only
`attack.damage` plus `totalDamageBonus`, and `getAttackRiderNotes()` was
**item-scoped** — it read `attack.sourceItem.attackRiders` and knew nothing
about active states.

So the effect *worked* while being *unshown*, which is the harder half of the
bug to notice: every damage roll was correct, so nothing looked wrong until you
asked the sheet which weapon was empowered and it had no answer.

### Fix

Two changes, both generic rather than Blood-Hunter-specific:

1. `getAttackRiderNotes()` now also emits a rider for any active-state extra
   damage **bound to this weapon** (`weaponId === attack.id`). Deliberately
   limited to bound effects: an unbound state rider applies to every attack, so
   pinning it to one row would misinform. Any future weapon-bound state damage
   gets this surface for free.
2. `getExtraDamageFromStates()` now prefers the effect's own `source` over the
   state's display name. A rite effect carries `source: "Rite of the Flame"`
   while its state is the generic "Crimson Rites", so reading `stateName` first
   discarded the only field identifying *which* rite was burning — with two
   rites active, both riders read identically apart from damage type.

### Regression test

`CharacterSheetBloodHunter.test.js` → "surfaces an active Crimson Rite as a
rider on the weapon it empowers, and not on others", including a negative
control asserting the rite does **not** leak onto an unempowered weapon.
Verified causal: disabling the rider turns the E2E `L5 loadout` signature-toggle
probe red, and restoring it turns it green.

---

## CS-BUG-155 — `getAttackDamageString` read a button label, so no spec could observe a damage change — FIXED (test infra)

### Symptom

`probeToggleDelta` snapshots each attack's damage before and after a toggle so
that toggles expressing themselves in damage (Rage's +2, a Crimson Rite's rider)
are not misreported as "no effect". The damage field never changed for any spec.

### Root cause

`CharacterSheetPage.getAttackDamageString` read
`.charsheet__attack-damage, .charsheet__attack-roll-damage`. The first is the
**"Roll Damage" button**, whose label is the constant string `"Damage"` for
every attack ever rendered; the second **does not exist anywhere in the
application**. So the method returned `"Damage"` unconditionally and the
before/after comparison compared two identical constants.

This is the "cannot pass" assertion form: not an assertion that fails to catch
its target, but one whose two inputs are equal by construction.

### Fix

Read `.charsheet__attack-details` (the badge the player actually reads) and
append any `.charsheet__attack-rider-note` text.

### Note

The dead field had been silently absorbing effect changes suite-wide, not just
for Blood Hunter. Any toggle whose only expression is damage was invisible to
the probe.

---

## CS-BUG-156 — A signature-toggle probe could silently skip, reporting success by not running — FIXED (test infra)

### Symptom

`test/e2e/specs/tgtt-mutant-blood-hunter.spec.ts` declared
`signatureToggle: /mutagen/i`. The probe logged
`no toggle for /mutagen/i; skipping toggle probe` and the test **passed**. The
spec whose entire purpose is the mutagen flow was green while exercising no
mutagen behaviour in a default run.

### Root cause

Two independent reasons the pattern could never match:

1. No mutagen formula is auto-picked, so no row exists to toggle (the CS-BUG-124
   root cause).
2. More fundamentally, `getToggleableFeatureNames()` reads
   `.charsheet__activatable-row` on the **Overview** tab, while mutagen rows are
   `.charsheet__feature` cards on the **Features** tab. The pattern was
   *structurally* unmatchable — seeding formulas would not have helped.

When `probeToggleDelta` returned `null`, the factory logged and returned,
leaving the test green. A runtime skip is indistinguishable from a pass in the
summary line.

### Fix

The factory now **throws** when no toggleable row matches, naming the pattern
and listing the rows that *were* present. A class whose signature mechanic
genuinely is not a toggle declares `signatureToggleSkip: {skip: true, reason}` —
a channel that already existed, is greppable, and keeps the gap visible in the
spec file rather than in a log line nobody reads.

Also added: `signatureTogglePrompt`, because every Blood Hunter signature toggle
is **prompt-gated** (Crimson Rite opens `InputUiUtil.pGetUserEnum` to choose the
weapon and returns early unless answered). Without it the probe clicked, walked
away, and reported "no derived effect" for a feature that works — a harness gap
indistinguishable from a product bug. Answering is best-effort on both sides,
because whether the prompt appears depends on how many weapons are equipped —
i.e. on the character's data, not on the spec.

### Known related gap (not fixed here)

`Shadow Knight Fighter`'s `/action surge|second wind/i` was silently skipping for
the same reason — those are resource counters, not Overview toggles. The
hard-fail surfaces it.

---

## CS-BUG-157 — Level-up wizard renders no control for a feature-option group the subclass introduces, then refuses to finish — FIXED

### Symptom

Creating an Order of the Profane Soul Blood Hunter and levelling to 3, the wizard
summary read **"✓ Ready to level up!"** with every section ticked, but pressing
**Finish** silently refused and raised:

> Please select 1 option(s) for Pact Magic.

There was no "Pact Magic" control anywhere in the wizard. The toast named a
control the player could not see, so there was no possible workaround — the
character was permanently stuck at level 2.

This is the maximally deceptive shape of the failure: the *validator* and the
*summary* disagreed, and the summary is the half the player reads.

### Root cause

A render/validate skew scoped to **the level at which a subclass is chosen**.

`findFeatureOptions` emits a required 1-of-N group for any `abilityDc` carrying
more than one attribute. BH2022's Pact Magic declares
`{"type": "abilityDc", "attributes": ["int", "wis"]}`, so it produces a real
group — but only *after* a subclass exists.

`_pShowLevelUpModal` built the "Feature Choices" accordion inside a one-shot
`if (featureOptionGroups.length) { … }` evaluated **before** any subclass was
picked, when the list is empty. The subclass-selection callback did recompute
`featureOptionGroups`, but — unlike the `optfeatures` block immediately beside
it — had no code to *build* the now-missing UI, so `accordions.featoptions?.…`
silently no-opped. The validator then read the recomputed list and blocked.

At every other level the subclass is already known when the initial render runs,
so the accordion is created normally. That is why only the subclass level broke.

### Fix

`js/charactersheet/charactersheet-levelup.js` — the one-shot `if` became a
reusable `buildFeatOptionsSection()` closure that either re-renders the existing
accordion body or creates the accordion and its summary item on demand,
mirroring the adjacent `optfeatures` pattern. The subclass-selection callback now
clears `selectedFeatureOptions` (stale keys from a previously-selected subclass
must not carry over) and calls it. It ends by running `updateFeatOptionsStatus()`
so the summary can no longer falsely report "Ready to level up!".

### Blast radius — measured, not inferred

A static scan of the corpus predicted **10** official subclasses affected
(Battle Master, Hunter, Totem Warrior, Soulknife, Kensei, Psi Warrior, Storm
Herald, Swords Bard, Genie Warlock…). That over-predicted. A runtime probe on
Battle Master L3 showed its resolved group list is **empty**, and the existing
Battle Master spec passes. The *mechanism* is generic; the realised impact on
official content is small-to-zero, and it bites homebrew that declares a
multi-attribute `abilityDc` on a subclass feature.

The static scan is a worked example of a confident non-zero: it matched the
shape in the source JSON without seeing that the runtime never resolves those
entries into groups.

---

## CS-BUG-158 — A subclass casting from another class's spell list was offered an EMPTY spell picker — FIXED

### Symptom

Immediately behind CS-BUG-157. With the wizard finally able to finish, level 3
opened a **"Choose Spell: Cantrips Known"** modal reading

> Cantrip from **Blood Hunter** spell list

containing a search box, a Cancel button and **zero selectable spells**. The base
Blood Hunter class has no spell list, so the modal could never be satisfied and
level-up hung — again leaving the character stuck at 2.

### Root cause

BH2022's Order of the Profane Soul declares
`subclassSpells: [{className: "Warlock", classSource: "PHB"}]` — 5etools'
structured way of saying "this subclass casts from that class's list".

`CharacterSheetState.getSubclassSpellListClass()` exists precisely to answer that
question, but did not read the field, so it fell through to the parent class and
built `filter: level=0|class=Blood Hunter`.

Two independent defects, and the second is the one that made the first invisible:

1. The resolver did not consider `subclassSpells`.
2. **The field was never persisted.** `charactersheet-builder.js`,
   `charactersheet-levelup.js` and `charactersheet-quickbuild.js` each copy an
   explicit *whitelist* of subclass fields onto the stored class entry. The
   whitelist carried the confusingly-similar `subSubclassSpells` (an unrelated
   sub-subclass map) but not `subclassSpells`, so the resolver fix alone changed
   nothing — the stored object simply did not have the field.

The second defect is why reasoning failed here and instrumentation succeeded:
logging `Object.keys(subclass)` at the resolver showed `subSubclassSpells`
present and `subclassSpells` absent, which no amount of reading the source data
would have revealed.

### Fix

- `getSubclassSpellListClass()` now reads `subclassSpells[].className`, ranked
  below an explicit `spellcastingSpellList` override and above the
  `additionalSpells` filter scan (an `additionalSpells` entry only ever describes
  spells layered *on top of* a list, so it is the weaker signal).
- `subclassSpells` added to the persistence whitelist at all four call sites.

No official subclass uses `subclassSpells`, so reading it cannot change the
behaviour of any first-party content.

---

## CS-BUG-159 — A subclass that publishes its own spellcasting progression knew ZERO spells — FIXED

### Symptom

With the picker fixed, cantrips populated correctly from the Warlock list — but
the exported state still showed `spellsKnown: []` at level 3, where Order of the
Profane Soul should know 2 spells.

The character-sheet calculation `profaneSoulSpellsKnown` reported **2** the whole
time, because it reads the published progression table. Only the *learned* list
was empty.

### Root cause

`_getClassSpellcastingInfo()` resolves subclass casters through a ladder of
**hard-coded name branches** — `Gambler`, `Eldritch Knight`, `Arcane Trickster`,
`Architect of Ruin` — each inlining its own spells-known array. A subclass that
*declares* `spellsKnownProgression` / `cantripProgression` in data matches none
of them and falls through to `return null`, i.e. "not a caster at all".

The irony is that the persistence whitelist already carefully stores
`casterProgression`, `spellcastingAbility`, `cantripProgression` and
`subclassTableGroups` on the subclass — fields only a *generic* reader would ever
want — while the reader that needed them consulted a list of names instead.

### Fix

- A generic branch in `_getClassSpellcastingInfo()` reads the subclass's own
  declared `spellsKnownProgression` / `cantripProgression`. It is placed
  **last**, after every named branch, so it cannot alter the behaviour of any
  subclass handled above; the Eldritch Knight regression test in
  `CharacterSheetProfaneSoulSpellcasting.test.js` is the guard that it stays
  there.
- `spellsKnownProgression` added to the subclass persistence whitelist at all
  four call sites, beside `cantripProgression`.

`spellListClass` was deliberately **not** emitted from the new branch: it is
written by the Gambler branch and propagated by `getSpellcastingInfo()`, but no
code in `js/` ever reads it back, so adding it would have been decorative.

### Testing note — why the existing assertions could not have caught any of this

The E2E spec asserted `profaneSoulCantripsKnown` and `profaneSoulSpellsKnown`.
Both are derived from the progression table and report the right number whether
or not the player can pick anything, so both were green throughout. The spec now
also asserts `{kind: "cantripCount", min: 2}`, which counts cantrips **actually
learned** and is the only assertion in that milestone that fails when the
spell-list plumbing breaks.

All three fixes were verified with a negative control: each branch was disabled
in turn and the corresponding tests confirmed to go red (5 of 11 for the generic
caster branch, 1 of 11 for the `subclassSpells` resolver).

---

## CS-BUG-160 — Order of the Profane Soul's patron choice was never offered — FIXED

**Symptom.** A level-3 Profane Soul Blood Hunter is told by the feature text to
"strike a bargain with an otherworldly being of your choice", and that choice
augments three later features. The level-up wizard never asked. The
`profaneSoulPatron` calculation was therefore permanently `null`, so Rite Focus,
Revealed Arcana and Unsealed Arcana could never deliver a patron-specific
benefit — not because those bodies are unimplemented (they are, separately, and
that is recorded in `10-known-limitations.md`), but because the input they read
did not exist.

**Root cause.** `CharacterSheetClassUtils.findFeatureOptions()` detects choices
by looking for a `type: "options"` entry, plus a narrow `abilityDc` special
case. BH2022 states the nine patrons as *prose* inside a `type: "list"`:

```json
"entries": [
  "When you reach 3rd level, you strike a bargain with an otherworldly being of your choice:",
  {"type": "list", "items": [
    "The Archfey, the Fiend, or the Great Old One, detailed in the {@book Player's Handbook|PHB}",
    "The Undying, from {@book Sword Coast Adventurer's Guide|SCAG}",
    ...
  ]},
  "The choice you make augments some of your subclass features, as noted below."
]
```

No `options` entry exists, so the resolver correctly found nothing, and nothing
downstream was broken — the choice simply never entered the pipeline.

**Why this was invisible.** The read path was complete and correct.
`_getProfaneSoulPatron()` (`charactersheet-state.js:38866`) walks
`levelHistory[].choices.featureChoices` and would have returned the patron the
moment one was stored. A reader that works perfectly against an empty writer
returns `null`, which is indistinguishable from "the player hasn't chosen yet".
Only the gated E2E matrix — which auto-picks every offered choice and then
asserts the recorded value — could tell the two apart, and it reported
`Otherworldly Patron choice=undefined`.

**Fix.** A name-keyed `FEATURE_PROSE_CHOICES` table on
`CharacterSheetClassUtils`, mirroring the established
`FEATURE_CLASSIFICATION_OVERRIDES` pattern. It is consulted **only when the data
yielded nothing**, and it emits the same `{count, options}` shape the `abilityDc`
branch already emits (`type: "inline"`), so no code downstream of the resolver
special-cases it: the wizard renders it, the validator counts it, and the level
history stores it exactly as it does a data-declared choice.

Ordering matters and is pinned by a test: if BH2022 is ever corrected upstream to
declare a real `options` entry, the data wins and the table goes quiet, so the
player is never asked twice.

**Both resolvers had to be patched.** `charactersheet-builder.js:161` carries a
near-copy of `findFeatureOptions` under the name `_findFeatureOptions`. Patching
only the `ClassUtils` one would have fixed level-up and quick-build while leaving
the Builder path silently dropping the choice — the same same-named-neighbour
trap that produced CS-BUG-158 (`subSubclassSpells` vs `subclassSpells`).

**Files.**
- `js/charactersheet/charactersheet-class-utils.js` — `FEATURE_PROSE_CHOICES` +
  the fallback at the end of `findFeatureOptions()`.
- `js/charactersheet/charactersheet-builder.js` — same fallback in
  `_findFeatureOptions()`.
- `test/jest/charactersheet/CharacterSheetProfaneSoulSpellcasting.test.js` — 6
  tests covering the offer, the option shape, non-firing on choiceless features,
  data precedence, and the store→read round trip.

**Negative control.** Disabling the table turned exactly the two tests that
assert the new behaviour red (16 → 15 passing, 2 failed); the read-back,
precedence and non-firing tests stayed green because they exercise other paths.
The control therefore discriminates rather than merely covarying.

---

## CS-BUG-161 — Pact Magic asked for a casting ability, then ignored the answer — FIXED

**Symptom.** Levelling a Blood Hunter into Order of the Profane Soul at level 3
presented a "Feature Choices" prompt asking whether Pact Magic uses Intelligence
or Wisdom. The answer was recorded in level history and shown back to the player.
It had no effect. A player who chose Intelligence cast with Wisdom.

**Evidence.** The level-20 E2E export records both, disagreeing:

```
"Hunter's Bane = Wisdom", "Otherworldly Patron = The Archfey", "Pact Magic = Intelligence"
profaneSoulSpellcastingAbility = wis
```

**Root cause.** `findFeatureOptions()` treats any `abilityDc` entry with more
than one attribute as a player choice. That is right for Hunter's Bane, which is
where the Blood Hunter actually picks a Hemocraft ability. It is wrong for Pact
Magic, whose own text says the decision was already made:

> Your chosen Hemocraft ability (Intelligence or Wisdom) is your spellcasting
> ability for your warlock spells…

Its `{"type": "abilityDc", "attributes": ["int", "wis"]}` entry exists so 5etools
can *render* "Spell save DC = 8 + prof + Int/Wis", not to pose a second question.
`charactersheet-state.js` correctly assigns `profaneSoulSpellcastingAbility =
hemocraftAbility` and never consults the Pact Magic choice.

**Why this is worth fixing rather than tolerating.** This is the mirror image of
CS-BUG-125. There, an effect existed with no channel to reach the player. Here a
channel exists with no effect behind it — and unlike inert *text*, an inert
*prompt* actively misinforms: it invites a decision, confirms it, and silently
discards it.

**Fix.** A `FEATURE_DERIVED_ABILITY_DCS` set on `CharacterSheetClassUtils` naming
features whose `abilityDc` restates an ability chosen elsewhere. The `abilityDc`
branch skips those. Applied to both resolvers (`charactersheet-class-utils.js`
and the near-copy in `charactersheet-builder.js`), as with CS-BUG-160.

**Collision check.** A corpus scan of `data/class/*.json` found exactly **one**
multi-attribute `abilityDc` in official content — Battle Master's Combat
Superiority `[str, dex]` — and no other feature named "Pact Magic" carries one,
so keying by name is safe. The scan was run with a positive control (searching
for *any* multi-attribute `abilityDc`) to prove it could find something, rather
than trusting a bare zero.

**Historical note.** The comment at `charactersheet-levelup.js` describing
CS-BUG-157 previously named this very prompt as its example and called it "a real
Intelligence/Wisdom choice". That claim was inferred from the data shape without
reading the feature text; it has been corrected in place. CS-BUG-157's fix is
still exercised — the Otherworldly Patron group (CS-BUG-160) is now the group
that arrives late at the same level.

**Negative control.** Disabling the guard turned exactly one test red — the one
asserting suppression — while "still offers the choice for features where it IS a
real decision" stayed green, so the control discriminates rather than covaries.

## CS-BUG-162 — three orders' free blood curse was described but never granted — FIXED

**Symptom.** A Ghostslayer 15, a Mutant 15, or a Profane Soul 18 read the feature
text *"You gain the Blood Curse of the Exorcist for your Blood Maledict feature"*
and then could not invoke it. `detectActivatableFeature()` returned `null` for that
row, so it never became a usable Blood Maledict option. Order of the Lycan was
unaffected.

**Root cause — a dedupe guard defeated by the thing it was guarding against.**
`ensureBloodHunterResources()` pushed the granted curse behind:

```js
if (level >= 15 && !this._data.features.some(f => f.name === "Blood Curse of the Exorcist")) { … }
```

Three of the four orders name the *granting subclass feature* after the curse it
grants — the BH2022 data has a `subclassFeature` literally called "Blood Curse of
the Exorcist" whose text merely says you gain the curse. That descriptive feature
satisfied the name check, so the guard concluded the curse was already present and
skipped the push. The player got the prose and none of the mechanics.

Only the Lycan escaped, because its granting feature is called "Hybrid
Transformation Mastery" and so never collided.

**Why it survived earlier review.** The auto-grant path was spot-checked on the
Lycan — the single order where no collision exists — and generalised from. Reading
the *other* three would have shown the name equality immediately. It also survived
a `grep` audit: searching for readers of `grantsBloodCurseOfTheExorcist` returns
only the assignment, which reads as "feature not implemented", when in fact the
feature is implemented under a completely different name. That confident zero was
wrong in both directions at once — the flag genuinely has no reader (it is
decorative), *and* the mechanism exists elsewhere.

**Fix.** Replaced the four copy-pasted push blocks with one
`_grantSubclassBloodCurse()` helper. Name alone cannot answer "has this been granted
yet?"; the real question is whether an **invocable** entry (one carrying
`optionalFeatureTypes: ["BC"]`, the marker `_pUseBloodMaledict` dispatches on)
exists. Where only the descriptive feature is present it is promoted in place —
gaining the `BC` marker and the curse's mechanical text — rather than being shadowed
by a second row of the same name, so the player still sees exactly one entry per
curse.

**Detection.** Found by reading the passing gated matrix run's exported character
rather than trusting the green. The L20 export contained a
`Blood Curse of the Exorcist` entry with `isSubclassFeature: true` and **no**
`optionalFeatureTypes` — a feature present under the expected name but without the
one field that makes it usable.

**Note on the E2E probe.** The first spec assertion used
`activatableListed`, and it **passed against the broken code** because it matched the
descriptive feature by name. It was replaced with `featureActivation`, which calls
`detectActivatableFeature` and therefore returns `null` before the fix and a
descriptor costing 1 Blood Maledict after it. This is the same family as
CS-BUG-156: a probe that finds *a* match is not a probe that finds *the* match.

**Negative control.** Restoring the name-only guard turns exactly the five tests
asserting the new behaviour red, while the Lycan test, the single-row test, the
already-chosen-from-the-pool test and the below-level test stay green — those hold
under both versions, so the control discriminates rather than covaries.

## CS-BUG-163 — activating a Zodiac constellation from the Overview strip did nothing — FIXED

**Symptom.** A Circle of the Zodiac druid at L5 sees a row named after its chosen
constellation (e.g. **Bee**) under *Available to Activate* on the Overview tab, with
a working **Activate** button. Clicking it marks the state active and then ended, but
produces **no mechanical change at all** — no new attack, and no change to AC, spell
save DC, resistances, speed, existing attack damage, or any advantage flag. Bee is
documented to grant a bonus-action ranged spell attack dealing `1d8 + Wis` radiant
damage at 60 ft, and that attack never appears.

**Root cause — a name-shaped detector and a name-shaped filter disagreeing.**
Zodiac Form is detected only when the *feature name* matches
`/^zodiac form:\s*(month|star week)/i` (or `/^zodiac form\b/i`) —
`charactersheet-state.js:56636`. That parent feature correctly gets
`stateTypeId: "zodiacForm"` and `needsFormChoice: true`, and is then deliberately
filtered out of the generic strip by
`if (this._druidResourcesEnabled && CharacterSheetState.isDruidResourceActivatable(af)) return false;`
(`charactersheet.js:8292`), which routes it to the dedicated Druid Resources modal.

The **individual constellation features** are separate class-feature rows named
`Bee`, `Roc`, `Cat`, … . None of those names match the `/^zodiac form/` detector, so
none of them receive `stateTypeId: "zodiacForm"` — and `isDruidResourceActivatable`
tests exactly that id, so the filter at `:8292` does not exclude them. They leak into
the generic strip as ordinary activatable rows.

Activating one therefore never calls `activateZodiacForm()`
(`charactersheet-state.js:58309`), so no `zodiacForm: {formId}` payload is attached
to the state. The form definition's `getEffects()` — which is what emits Bee's
`{type: "attack", name: "Bee Form (Zodiac)"}` at
`charactersheet-state.js:52656` — is keyed off that `formId` and never runs.
`getActiveStateAttacks()` consequently has nothing to return.

The two mechanisms are individually correct and disagree only because one identifies
a Zodiac form by *state type* and the other by *name prefix*. The working path (the
Druid Resources modal) and the dead path (the strip row) are both reachable by the
player, and the dead one looks identical to every other working toggle on the sheet.

**Detection.** Found by pointing the `signatureToggle` probe at the constellation
names after CS-BUG-156 converted silent skips into hard failures. The probe located
and flipped the row, then measured zero delta across every derived surface it reads —
so the failure is a measured absence of effect, not an absent row.

**Why the earlier skip was wrong.** This spec previously declared
`signatureToggleSkip` on the reasoning that `isDruidResourceActivatable` removes
Zodiac forms from the strip *by design*. That is true of the parent feature and false
of the constellations, which is precisely why the strip was showing one. The skip
generalised a correct statement about one row to a different row it does not cover —
the same shape as CS-BUG-162.

**Fix.** One guard in `detectActivatableFeature`, beside the CS-BUG-051
`isReferenceWrapperFeature` guard it mirrors:

```js
if (CharacterSheetState.isZodiacFormFeature(feature)) return null;
```

`isZodiacFormFeature` already existed. It was written to stop the *modifier* parser
registering a constellation's bonuses as always-on (they apply only while
transformed), and it is subclass-gated and matched against `ZODIAC_FORM_DEFS`, so
new tiers are covered as their defs are added. The activation case is the same
argument about the same features, so the existing predicate is consulted rather than
a new list of names introduced.

**The fix removes the control rather than making it work**, which is the correct
resolution: a constellation *describes* one option of its parent, and the parent
already owns activation and routes to the Druid Resources modal. Nothing becomes
unreachable — the form's mechanics were only ever obtainable through that modal.

**Bee was a lone false positive.** Only its wording ("When you activate this form,
and as a Bonus Action … you can make a ranged spell attack") tripped the generic
activation analysis; the other 11 forms already returned `null`, which is why the
strip showed one row and not twelve. `ZODIAC_FORM_EFFECTS` in
`test/e2e/utils/tgttFeatureEffects.ts` had independently recorded the intended rule —
*"none of the 12 Zodiac forms is a toggle"* — so the fix makes the code agree with a
statement the test corpus and `isZodiacFormFeature`'s own docstring were already
making. The fix makes all 12 consistent rather than changing a working behaviour.

**Verification.** `CharacterSheetZodiacFormModifierGating.test.js` gains four tests:
Bee specifically, a data-driven sweep asserting *every* `ZODIAC_FORM_DEFS` entry is
non-activatable whatever its wording, the parent still resolving to
`stateTypeId: "zodiacForm"` + `needsFormChoice` (so the fix is a redirection, not a
removal), and an identically-worded feature *outside* the Zodiac subclass staying
activatable (so the guard does not over-reach).

**Negative control.** Disabling the guard turns exactly the two tests asserting the
new behaviour red; the parent-path and subclass-gating tests stay green under both
versions, so the control discriminates rather than covaries. End-to-end, the live
Overview strip went from `Bee, Wild Resurgence` to `Wild Resurgence`.

**Coverage note.** `ZODIAC_FORM_EFFECTS` is existence-only for all 24 forms — a
pre-existing, documented limitation, not one introduced here. Asserting a
constellation's *effect* end-to-end needs a page-object that can drive the Druid
Resources modal, which does not exist yet.

---

## CS-BUG-164 — the Concentration Check dialog rendered with no buttons at all — FIXED

**Symptom.** Taking damage while concentrating opens the **Concentration Check**
modal, correctly showing the DC, the roll needed and the bonus breakdown — and then
nothing. There is no *Roll Check*, no *Skip (Keep)* and no *Break Concentration*
button. The dialog can only be dismissed with the modal's own ✕, which resolves the
promise without ever rolling. The concentration save was, in practice, unrollable
from the sheet; players had to break concentration from the combat badge instead.

**Root cause — `addEventListener` returns `undefined`.** All three buttons were
built with the chained form:

```js
const btnRoll = e_({outer: `<button …>Roll Check</button>`})
    .addEventListener("click", () => performRoll());
```

`e_` is `ElementUtil.getOrModify` (`js/utils.js:2012`). It returns an enhanced
element, but it does **not** override `addEventListener`, so the chain evaluates to
the DOM method's return value — `undefined`. `btnRoll`, `btnSkip` and `btnBreak` were
therefore all `undefined`, and `btnRow.append(btnRoll, btnSkip, btnBreak)` appended
nothing. The same mistake was repeated on the post-roll *Close* button.

Nothing threw, so the bug was invisible to every non-DOM test: the modal opened, the
information rendered, and only the controls were missing.

**Fix.** Use `ElementUtil`'s own `click` option, which is the idiomatic form and
returns the element:

```js
const btnRoll = e_({outer: `<button …>Roll Check</button>`, click: () => performRoll()});
```

**Found while** adding the Talent's *Strain to Maintain* to the failed-save branch of
this dialog (see [17-talent-psionics.md](17-talent-psionics.md)) — the new affordance
was unreachable because the roll that triggers it could not be made.

**Two more instances, same defect.** A repo-wide sweep for the pattern found the
level-up **Hit Points** radios (`charactersheet-levelup.js:2903`) built the same way,
so *Take average* / *Roll* rendered as bare labels with no radio to click — the HP
method was unselectable. Fixed with `e_({outer, change})`.

**Lesson.** `e_({…}).addEventListener(…)` is always a bug in this codebase. Prefer
`e_({outer, click})` / `e_({outer, change})`, or bind on a separate statement. A
dialog that renders its *content* correctly can still be completely non-functional,
and only a DOM-level check catches it — grep for
`e_({…})\n\s*.addEventListener` when touching any dialog.

---

## CS-BUG-165 — the Combat tab costed psionic powers by reading their prose — FIXED

**Symptom.** A Talent's Combat tab listed powers under the wrong heading in the **Action
Economy** panel — the one captioned *"Everything you can do this turn, grouped by what it
costs."* *Jaunt*, *Fluid Motion*, *Force Orbs*, *Read Thoughts* and *Ally of Time* are all
1-action powers, and all five appeared under **Bonus Action**. *Beam Gaze*, *Disappear*,
*Harlequin* and *Momentary Lapse of Reason* appeared under **Reaction**. Five powers that
take a minute or more to manifest — *Broadcast*, *Fold Space*, *Psychic Projection*,
*Read Object*, *Reveal the Path* — were offered as things the character could do in a turn.
**17 of the 103 `TalPsi` powers, roughly one in six.** Rows also showed the raw internal
code `PsiPH` as their subtitle, and carried no strain cost.

**Root cause — two systems that never met.** Powers are stored in `_data.features`, and
`_isActionEconomyFeature` admits anything `detectActivatableFeature()` recognises. Since
`_detectPsionicActivation` fires for every power, the panel had been rendering powers from
the day they became pickable. It costed them with `_classifyFeatureActionType`, which reads
the feature's *whole resolved text*:

```js
if (/bonus action/.test(text)) return "bonus";
if (/reaction/.test(text)) return "reaction";
```

A power's body routinely mentions both without either being its cost — *Harlequin* says the
duplicate "can take a reaction"; *Jaunt* offers a follow-up "as a bonus action". The regex
cannot tell an effect that *grants* an action from a cost that *is* one, and it never saw
the `{@b Manifestation Time:}` header, which states the answer plainly.

The header had already been parsed into `meta.actionType` when powers became first-class.
The Combat tab was guessing at something the model knew for certain.

**Fix.** `_classifyPsionicPowerActionType()` reads the parsed value and short-circuits the
text scan. It returns `"long"` for a manifestation time of a minute or more, which the
caller drops — a ten-minute ritual has no place in a panel about this turn. Powers get their
own economy `kind` (`🧠 Psionic power`) rather than borrowing `★ Feature`, and a subtitle
that states what actually decides the choice: the order and the strain a failure charges,
the discipline, and whether it will tie up concentration.

**Test.** `test/jest/charactersheet/CharacterSheetPowersActionEconomy.test.js`. The fixture
powers deliberately carry a body mentioning both "a reaction" and "a bonus action" while
costing neither, so the suite fails 9 of 12 if the parsed classification is removed —
verified by reverting the fix.

**Lesson.** When a parser already extracts a value, a downstream regex re-deriving it is a
bug waiting for the right input. The general form: *if two code paths can disagree about
the same fact, one of them is wrong and you will not find out which until a user does.*

---

## CS-BUG-166 — psionic powers never reached the activation pipeline — FIXED

**Symptom.** Found while fixing CS-BUG-165. A Talent's powers were absent from the Combat
tab's Action Economy entirely — not misfiled, *missing*. `detectActivatableFeature()`
returned `null` for every power learned through the normal path, so nothing downstream that
gates on activation could see them.

**Root cause — an early return that predates powers.** `detectActivatableFeature` bails on a
feature that has no rendered `description`, unless it recognises an opt-in marker:

```js
const hasMarkers = !!(feature?.consumes || feature?._raceManifestation || isCrimsonRite
    || isBloodCurse || isHybridTransformation || isJesterAct || isMutagen || isSunBloodlineFeature);
if (!feature?.description && !feature?.activatable && !hasMarkers && !hasClassificationOverride) return null;
```

That list has grown one entry per entries-only feature family — Crimson Rites, Blood Curses,
Jester's Acts, Mutagens. Psionic powers are exactly such a family (their mechanics live in
`entries`; they have no `description`), and were never added. `_detectPsionicActivation` sat
below the gate and could not be reached.

The bug hid because the existing psionics tests build their fixtures with an explicit
`description`, which clears the gate. Only a power learned the way the app learns one —
`learnPsionicPower()`, which writes `entries` — hit the path, and no test did that until
this one.

**Fix.** Add `isPsionicPowerFeature(feature)` to the marker list.

**Test.** `CharacterSheetPowersActionEconomy.test.js` asserts the feature has no
`description`, has `entries`, and is still detected as activatable — plus a negative case
proving an unrelated entries-only feature is not promoted.

**Lesson.** An allowlist that grows one entry per feature family is a gate that silently
fails closed for the next family. Worse, fixtures that supply a convenience field the real
code path never sets will hide it: **build test fixtures the way production builds the
object, not the way that is easiest to write.**


---

## CS-BUG-167 — making powers activatable flooded three unrelated surfaces — FIXED

**Symptom.** After CS-BUG-166, a level-13 Talent's Combat tab became unreadable. The
**Abilities** panel listed all 20-odd powers as generic abilities with no order and no
strain cost. The **Action Economy** panel listed every action-cost power as its own row,
burying the attacks and features it exists to summarise. And in both — plus the Powers tab
and Play Mode — a power's name was inert text, while the spell beside it hovered.

**Root cause — one flag, many readers.** CS-BUG-166 made powers pass
`detectActivatableFeature()`. That was correct: powers *are* activatable, and the fix was
needed for the Use button to work at all. But activation is the switch a dozen unrelated
surfaces key off, and each of them assumed that anything activatable is a *feature* it knows
how to render:

- `getCombatActions()` treats `!!_getActivatableAbilityForFeature(f)` as "this is an
  ability" (`charactersheet-combat.js`), so every power qualified.
- `getCombatActionEconomy()` pushes one row per entry; only `kind === "spell"` collapsed.
- `_getActionEconomyNameHtml()` had no `power` case and fell through to `default: return
  safeName` — plain text, no hover.

This is the same shape as CS-BUG-165: a value that means "this is usable" was read by code
that also assumed "…and I know how to display it."

**Fix.**

- Powers join `isHiddenFromGenericAbilitySurfaces()`, the existing single boundary predicate
  the Resources panel, the Abilities list and the active-state lists already share, so a
  feature surfaces in exactly one canonical home. Powers have two of their own on the very
  same tab.
- The Action Economy's spell disclosure is generalised into
  `ACTION_ECONOMY_COLLAPSIBLE_KINDS`, a table rather than a per-kind branch. Action-cost
  powers collapse into one `🧠 Powers N ›` row; bonus and reaction powers stay individual,
  because forgetting one of those is the real failure mode.
- `CharacterSheetClassUtils.getPsionicPowerHoverLink()` wires `UrlUtil.PG_PSIONICS`, which
  had existed with a working hash builder the whole time. Used by all four surfaces, with an
  inline-entries fallback for a catalog that has not loaded and escaped plain text beyond
  that, so a name is never lost to a missing hover.

**Test.** `CharacterSheetPowersSurfaces.test.js`.

**Lesson.** Widening a predicate is never a local change. Before flipping something into an
existing classification, grep every reader of that classification and ask what each will do
with the new member — the compiler cannot, and neither can a test that only covers the
thing you were fixing.

## CS-BUG-168 — `pGetUserEnum` prompts silently do nothing if the user just clicks OK — PARTIALLY FIXED

**Symptom.** Found while verifying the psionic *Swap a power* flow. Clicking **Swap a
power**, then **OK**, closed the dialog and changed nothing — no toast, no error, no swap.
The button looked broken.

**Root cause.** `InputUiUtil.pGetUserEnum` seeds its select with a disabled placeholder
option carrying `value="-1"` (`js/utils-ui.js:3147`), and when the caller passes no
`opts.default` it explicitly selects it (`selEnum.selectedIndex = 0`, `:3164`). Confirming
then reads `-1` and bails (`if (!~ix) return null;`, `:3190`), which every caller treats as
"the user cancelled". A user who agrees with the prompt as presented and clicks OK is
therefore indistinguishable from one who pressed Cancel.

**Scope — this is not one bug.** Roughly twenty call sites across the sheet omit `default`,
including in `charactersheet-builder.js`, `charactersheet-combat.js`,
`charactersheet-inventory.js`, `charactersheet-levelup.js`, `charactersheet-quickbuild.js`
and `charactersheet-spells.js`. Each has the same dead OK.

**Fix.** In the psionics surface the real repair was structural: the swap no longer uses a
separate enum prompt at all, because giving up a power and gaining one are one decision and
belong in one dialog (`charactersheet-powers.js`, `_pReplacePower`). The three remaining
psionic prompts — strain track, outcome Exertion, target size — now pass `default: 0`, which
is meaningful for all three because each opens on a legitimate first choice.

**Not fixed.** The other call sites are untouched. They are pre-existing, span features far
outside this work, and each needs its own judgement about what a safe default is — a wrong
default is worse than a dead OK, because it commits the user to something.

**Lesson.** A prompt whose confirm button can do nothing is worse than no prompt. When
wrapping a shared input helper, check what it does when the user accepts it unchanged: the
"do nothing" path and the "cancel" path must not be the same value.

## CS-BUG-169 — Action Economy rows rendered without the power's name — FIXED

**Symptom.** In the Combat tab's Action Economy panel, many psionic powers rendered as a
glyph and a subtitle with no name at all:

```
🧠  3rd-order · 3 strain on a failure · Metamorphosis
```

The subtitle also overflowed past the card's right edge. Measured at 1440px, the name
element was **0px wide** for Adapt, Ally of Time and Aura Projection. Apparition survived
only because *"at will · Resopathy · concentration"* happened to be short.

**Root cause — a priority inversion in the row.** `css/charactersheet.css`:

```css
.cs-combat-action-economy__name { flex: 1 1 auto; min-width: 0; }
.cs-combat-action-economy__sub  { flex: 0 0 auto; white-space: nowrap; }
```

The name was the only shrinkable element in the row and had no floor, while the subtitle
was declared unshrinkable. Flexbox therefore resolved every overflow by collapsing the
name — the row's identity — and keeping its metadata. `text-overflow: ellipsis` on the name
could not help, because at zero width there is nothing to ellipsize. The same declaration
is why the subtitle escaped its container instead of truncating.

This was never psionics-specific. The rule had simply never met a subtitle longer than
`Level 3` or `Standard action`; powers were the first entity to exercise it. Features with
long `featureType` strings were being truncated by the same rule.

**Fix.**

1. **The layout rule, first.** The name gets a legible floor (`min-width: 5.5rem`); the
   subtitle becomes `flex: 0 1 auto; min-width: 0` with `overflow: hidden` and an ellipsis.
   Metadata now yields to identity instead of the reverse. Generic — every kind benefits.
2. **Then the content.** `_psionicEconomySubtitle` says `2nd · 2 strain` instead of
   `2nd-order · 2 strain on a failure · Metamorphosis`. The discipline is dropped (taxonomy,
   already on the hover card and the Powers tab, and the longest segment); the long form
   fits *less* information because it truncated to "2nd-order · …".
3. **Concentration became a flag, not prose.** A `⏳` span with `flex: 0 0 auto`, so a long
   name truncates the order/strain text and never the one fact that can invalidate the whole
   plan. Safe to make unshrinkable precisely because a glyph is bounded and cannot grow with
   content — which is what made the old subtitle dangerous.
4. The unabbreviated wording, including "if the manifestation test fails" and the discipline,
   moved to the row's `title`.

**Verified.** At 1440 / 1024 / 390px: zero crushed names, zero subtitles escaping their
column, zero lost flags. Three of nineteen rows truncate the subtitle at 1440px, which is
the graceful degradation working — the flag survives and the title carries the full text.

**Test.** `CharacterSheetPowersActionEconomy.test.js`, describes `CS-BUG-169 — the row keeps
its name` and `CS-BUG-169 — the layout rule that caused it`. The layout assertions read the
stylesheet directly, because the defect was a CSS declaration and jsdom does not do flexbox.

**Lesson.** In a flex row, decide explicitly which element loses when space runs out. An
element with `min-width: 0` and `flex-shrink: 1` beside one with `flex: 0 0 auto` has been
volunteered to disappear entirely — and if that element is the name, the row stops being
about anything. Give identity a floor and let metadata ellipsize.

---

## CS-BUG-170 — NPC export silently drops a fighting style's conditional damage — FIXED (v39)

**Symptom.** Dzeiy has the **Dueling** fighting style (+2 damage while
wielding one melee weapon and no other weapons) and exactly one equipped
weapon, one-handed. Her export contains **no trace of it**: the string
`Dueling` appears 0 times, the condition text appears 0 times, and the
attack line reads `{@damage 1d8+8}` with no rider.

The condition is permanently satisfied by the exported loadout, so a DM
running the statblock deals 2 less damage per hit than the character does.

**Root cause.** `charactersheet-npc-exporter.js:9815`, in the conditional
damage-rider loop:

```js
if (!mod?.conditional) return;
if (mod.enabled === false) return;   // <-- drops it
```

Text-parsed conditional modifiers are registered `enabled: false` **by
design** — see the carve-out at `charactersheet-state.js:53253`,
`if (!mod.enabled && !mod.conditional) return;`, added for CS-BUG-053 so
the conditional picker can still offer them. The sheet therefore *does*
see these; the exporter does not. **Two gates on one channel that
disagree.**

Corpus measurement (45 saves, 265 named modifiers): 61 are `enabled:
false`, and **57 of those are conditional** — the carve-out is the
majority mode for conditionals, not a corner case. Only **2** are
`damage`-typed, both Dzeiy's Dueling, which is why this surfaced once.

**The exporter already contains dead code that names this feature**, two
lines above the gate that makes it unreachable (`:9739-9741`):

```js
// One feature can register the same bonus twice under differently-worded
// conditionals (Dueling does), which reads as two separate riders on the line.
if (sourceName && riders.some(r => r.sourceName === sourceName && r.damage === value)) return;
```

Dedup written for a feature the gate can never admit is strong evidence
the gate is the accident, not the dedup.

**Why this is not a one-line fix.** Deleting `:9815` was measured, and it
produces a *worse* statblock:

```
plus {@damage 2} damage when it is wielding.
```

Dueling registers **twice** — a generic `damage` carrying a truncated
conditional (`"when you are wielding"`) and a `damage:melee:oneHanded`
carrying the good one (`"wielding one melee weapon and no other
weapons"`). Both normalise fine on their own:

| raw | `_normalizeRiderCondition` |
|---|---|
| `when you are wielding` | `when it is wielding` |
| `wielding one melee weapon and no other weapons` | `when wielding one melee weapon and no other weapons` |

but the dedup is **first-wins**, and array order puts the truncated one
first. So a correct fix needs *both* the gate change and a
prefer-the-more-specific rule.

> **Correction (v39).** The sentence that followed here claimed the second
> half "reorders riders for every character, with 45 exports of expectation
> to re-validate", and that estimate is what kept this filed instead of
> fixed. It was an inference from the shape of the change, never measured.
> Measured: the full fix changes **1 line of 388** across the 24-character
> corpus. The blast radius was ~1/400th of the one I wrote down.
>
> A second claim in the original entry was also wrong, and it is the one
> that blocked the fix longest: I recorded that gate removal produced only
> *one* rider "even though neither dedup rule should have caught the
> second", and called it unexplained. It is fully explained. Both
> registrations resolve to `sourceName === "Dueling"` — the bare one
> through `featuresById` from its `sourceFeatureId`, the sub-typed one by
> falling back to `mod.name`. I had recorded the sub-typed one's
> `sourceName` as `""`, having read `mod.sourceFeatureId` as absent and
> stopped there instead of following the `||` chain. `:9741` fires exactly
> as its comment says it does. **An "unexplained" result was a misread
> fallback, and it deferred a one-character fix across several sessions.**

**Fixed in v39.** Two changes, because the bug is two bugs:

1. `:9815` deleted. The exporter now mirrors the state's own aggregate
   gate — a modifier that is `conditional` is live regardless of
   `enabled`, which is what `charactersheet-state.js:53253` already says.
2. The `push` dedup upgrades **in place** rather than dropping the
   newcomer: the position belongs to whichever arrived first, the content
   to whichever is most specific. Specificity is the count of `:`
   qualifiers on the modifier type, so `damage:melee:oneHanded` outranks
   `damage` for the same source and value. The upgrade is gated on
   *strictly* greater specificity, which leaves equal-specificity
   collisions behaving exactly as before — that is why the corpus diff is
   one line and not a reshuffle.

The second change matters more than it looks. First-wins was keeping the
worse copy on **two** axes, not one: the truncated condition *and*
`meleeOnly`, which is derived from `/melee/` on the type. The bare
`damage` copy yields `meleeOnly: false`, so the pre-existing dedup was
also scoping a melee-only fighting style onto ranged attack lines.

Measured result for Dzeiy:

```
- {@damage 1d8+8} piercing damage, plus {@damage 1d8} damage while a rite is active on the weapon.
+ {@damage 1d8+8} piercing damage, plus {@damage 1d8} damage while a rite is active on the weapon,
+ plus {@damage 2} damage when wielding one melee weapon and no other weapons.
```

The printed number is **unchanged** at `1d8+8`, and that is the point:
`getEffectiveWeaponDamage().flat` is `3` (the item bonus alone) whether
Dueling is enabled, disabled, or absent, so the +2 was never inside the
number. Restoring the rider adds information without double-counting a
bonus. Pinned by its own test.

Wisp — the other Dueling character, and the one the `bakedInSources`
check at `:9818` exists for — is unaffected, because her unconditional
twin carries a `sourceFeatureId` and is still correctly suppressed.

**Repro.**

```js
const st = new CharacterSheetState();
st.setItemMaterialCatalog(materials);
st.loadFromJson(dzeiy);
const mon = CharacterSheetNpcExporter.convertStateToMonster(st, {});
JSON.stringify(mon).includes("Dueling");   // false
```

**Note.** The v35 corpus guard cannot catch this: it pins the exported
**die** against `getEffectiveWeaponDamage().dice` and says nothing about
the flat bonus or about riders. A guard that checks one component of a
number is silent about the others.

**Now pinned (v36).** The gate was measured to be defended by **0 of the
1160** tests in the exporter suite -- deleting `:9815` left every one of
them green, including the 953-test corpus that reads all 45 real saves.
A control that suppressed *every* rider turned 8 red, so the suite could
see riders and still could not see which modifiers were admitted to them.

`CharacterSheetNpcExporter.weaponDamage.test.js`, `describe("v36 -- the
rider path's \`enabled\` gate is pinned, not merely present")` now carries
two tests: a control proving an `enabled: true` Dueling modifier does
reach the line, and a characterization of this defect. **When CS-BUG-170
is fixed the second test will fail** -- invert it to expect the rider.
RED-verified: deleting the gate fails the characterization and leaves the
control green.

**The characterization did its job (v39).** It failed on the first run
after the fix, alone, and at exactly the right granularity -- the damage
number in the same assertion stayed `1d8+5`, so the test distinguished
"the rider appeared" from "the number moved" without being told to. It
is now inverted, as the note above instructed, and joined by a
`describe("v39 -- one feature registering twice yields the more specific
rider, once")`.

RED-verified against each half of the fix **independently**, and the two
halves fail different sets:

| mutation | red |
|---|---|
| restore the `:9815` gate | 6 — the inverted v36 test and all of v39 |
| revert the dedup to first-wins | **1** — only the "bare first" ordering |

That single red is the reason the ordering test is written as a pair.
First-wins is *accidentally correct* when the sub-typed modifier happens
to be registered first, so a suite that tested one order would have
called the old behaviour fine 50% of the time. Registration order is the
sheet's to choose, not the exporter's, so the pair is the assertion and
either half alone is not.

The v39 fixture also had to be corrected mid-write, for a reason worth
recording: the first version gave the two modifiers different `name`s, so
they never collided and the dedup under test never ran — both riders were
emitted and three tests failed. The collision in the real save depends on
the two `sourceName`s agreeing **by two different routes** (`featuresById`
lookup vs the `mod.name` fallback). A fixture that simply names both
"Dueling" passes while exercising a shape the sheet never produces.

---

## CS-BUG-171 — Belly Dancer mechanics rendered without complete stateful support — FIXED

**Symptom.** A TGTT Belly Dancer could see its subclass prose, but several
rules were absent or over-broad on the live sheet: Dance termination did
not cover its exact conditions, heavy armor, or ten-round duration;
Tantalizing Shivers and Percussive Strike could grant blanket attack
advantage without identifying a target; Percussive Strike appeared as an
independent toggle instead of resolving when the Dance began; and ending
the Dance could lose its DC 10 Constitution save.

**Root cause.** The active-state model had no reusable named-target
metadata or persisted queue for consequences that occur when a state
ends. Combat attacks also skipped the conditional-modifier picker used
by Overview attacks, and Belly Dancer feature detection was not fully
source-gated to TGTT.

**Fixed.** Active states now support normalized, persisted named targets
and target-scoped conditional attack modifiers. Dance activation records
Percussive Strike failures, Tantalizing Shivers runs its target choice
and contest transactionally, both tracked activations consume the proper
Bonus Action in combat, and every Dance teardown path uses the shared
deactivation pipeline to enqueue exactly one persisted end save. The
implementation also adds TGTT source isolation, legacy Percussive-state
migration, exact condition/heavy-armor/duration endings, and shared
conditional selection in Combat attack rolls.

**Regression coverage.**

- `CharacterSheetBellyDancer.test.js` pins every subclass calculation,
  target scope, teardown trigger, resource recovery, migration, and
  save/load invariant.
- `CharacterSheetBellyDancerActivation.test.js` pins cancellation,
  action-spend ordering, failed contests, and queued-save drainage.
- `CharacterSheetCombatActionEconomy.test.js` and
  `CharacterSheetRecklessAttack.test.js` pin Bonus Action and Combat
  conditional-roll behavior.
- `tgtt-belly-dancer-rogue-jaknian.spec.ts` drives the real L1-20 UI,
  including named Tantalizing and Percussive targets and default-off
  target advantage.

---

## CS-BUG-172 — TGTT Gambler fortune resources and table scopes — FIXED

Iteration 7 now verifies every one of the 100 Gambling Table rows against the
canonical TGTT source, including the previously mis-scoped rows 19, 29, 68,
69, 71, 75, 80, and 87. Row 11 is an executable, expiring self-state rather
than a manual-only acknowledgement. Gambler-owned typed and legacy resources,
pending receipts, and table effects are removed on respec or when TGTT is
disabled without removing unrelated same-named resources. Focused Jest and
rendered browser probes cover these invariants.
