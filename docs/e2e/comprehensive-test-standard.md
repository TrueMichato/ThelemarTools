# Comprehensive E2E Character Test Standard

This document is a reader-facing pointer.  The authoritative content
lives in the
[`e2e-character-tests`](../../.agents/skills/e2e-character-tests/) skill
so that AI agents pick it up automatically when writing or extending
Playwright character-build specs.

## No blind spots (contract)

Every `tgtt-*.spec.ts` must include **explicit** checks for every:

- **feature picked** (class, subclass, race, feat, optional-feature),
- **milestone hit** (Extra Attack, slot table change, prof bump, capstone),
- **loadout change** (gear that should move AC / attack / DC),
- **signature toggle** (Rage, Bladesong, Hybrid Transformation, … — a
  standing *stance*; Channel Divinity and Wild Shape are counter-examples,
  see the skill's "Which surface a toggle lives on"),
- **specialty pick** (TGTT class-feature `Specialties` pool),
- **mastery pick** (XPHB Weapon Mastery for martials), and
- **battle-tactic pick** (Fighter Battle Tactics, plus the parallel
  Metamagic / Invocation / Jester Act / Trickster Trick / Precise
  Strike / Pact Boon / Dreamwalker pickers).

**Use the `build*Checks` helpers** in
[`test/e2e/utils/tgttFeaturePools.ts`](../../test/e2e/utils/tgttFeaturePools.ts)
— they are the canonical DRY surface for picker-shaped coverage.
They emit the right `featuresMatrix` rows AND attach
`pickedFeatureGrants` effect probes for the auto-picker's first
choice, so existence + effect verification land together. Don't
open-code pools or per-pick effect probes when a helper exists.

"Coverage gap stays visible" still applies: when a check genuinely
doesn't apply, `{skip: true}` with a one-line reason — don't drop the
field.

### EFA Artificer base assets

The EFA Artificer chassis has reusable, source-safe E2E assets:

- `buildEfaArtificerPreset()` in
  [`characterBuilder.ts`](../../test/e2e/utils/characterBuilder.ts) pins
  `Artificer|EFA`, EFA source priority, INT-first abilities, deterministic
  skills/tools, and spell essentials. It requires an explicit subclass name
  and source.
- `buildEfaArtificerBaseChecks()` and
  `EFA_ARTIFICER_BASE_FEATURE_UIDS` in
  [`efaArtificerBase.ts`](../../test/e2e/utils/efaArtificerBase.ts) publish
  the source-qualified L1–20 base-feature matrix, including persisted
  Ability Score Improvement choices and generic state transaction probes for
  the M1–M6 mechanics.
- `LevelUpPage.selectRequiredEfaArtificerPlans()` drives the shared plan modal
  for required gains while preserving optional replacement choices.

These helpers are **assets for a future accepted subclass spec**, not permission
to publish a subclass-free comprehensive Artificer build. The consuming spec
must spread the base rows into its `featuresMatrix`, add every subclass feature
at L3/L5/L9/L15 with real effects, and satisfy the rest of this standard. The
base Epic Boon row intentionally records an `effectReason`; the consuming spec
owns the mechanics of the exact boon it selects.

## Post-test JSON export (automatic)

Presets use `classSource` for the wizard's visible abbreviation. When that
differs from the JSON key, independently declare `canonicalClassSource`
(`PHB'24` -> `XPHB`, `TAP` -> `TalPsi`). The round-trip test checks the exact
class name, canonical source, and level both before and after import, against
that configured expectation; it never derives the expected source from the
character's own export.

Every generated test (single-class L1/L3/L5/L5-loadout/MEGA/USE/round-trip
plus the multiclass plan test) dumps `cs._state.toJson()` to:

```
test-results/exports-for-validation/<display-slug>/<test-title-slug>--<status>.json
```

on both pass and fail. The drop is wired in
[`characterSpecFactory.ts`](../../test/e2e/utils/characterSpecFactory.ts)
(`_exportCharacterForValidation`) as a Playwright `afterEach` and is
transparent to spec authors — no spec change required, no extra cost
beyond a few KB of disk per test.

Use the exports to manually load a build into the live character sheet
and sanity-check anything the suite couldn't probe directly (rendering
quirks, layout, art, fluff). `test-results/` is already gitignored.

## Why a standard?

The `test/e2e/specs/tgtt-*.spec.ts` suite drives the full character
sheet — creation wizard, level-up wizard, loadout, in-play usage —
through real DOM.  It exists to catch ~95% of the bugs a player would
run into when picking one of the canonical TGTT character archetypes.
Without a shared standard, specs drift in coverage and we miss obvious
gaps (e.g. nobody rolls a skill, nobody short-rests a Warlock).

## The required-checks list

See **[skill standard](../../.agents/skills/e2e-character-tests/references/standard.md)**
for the canonical numbered list (currently **22 checks**).  At a glance:

1. L1 creation via builder wizard
2. L3 subclass arrival
3. L5 milestone (Extra Attack / 3rd-level slots / prof +3)
4. L5 loadout: gear changes derived stats
5. L5 signature toggle changes derived stats
6. MEGA L1→20 with milestone asserts
7. USE: cast a spell decrements a slot
8. USE: spend a class resource
9. USE: weapon attack roll button
10. USE: long rest restores spell slots
11. USE: skill roll bonus + button
12. USE: short rest restores SR-class resource
13. USE: concentration breaks on damage / Rage
14. USE: death save tracker
15. USE: condition apply / check / remove
16. USE: feat-toggle delta (when applicable)
17. L1 export round-trip preserves identity
18. Multiclass: usage probes after each leg
19. TGTT Specialties: cumulative pick coverage **+ per-pick effect** (use `buildSpecialtyChecks`)
20. Weapon Mastery: pickedFrom + rollAttack **+ per-mastery effect** (martial classes)
21. Battle Tactics / class-option pickers: pickActivatable **+ per-pick effect** (Metamagic, Invocations, Acts, Tricks, Strikes, Pact Boons, Dreamwalker)
22. **Per-feature effect coverage** *(new, applies to every entry)* — every non-cinematic `featuresMatrix` row must attach at least one `EffectCheck` (or carry a `// no measurable derived effect: <reason>` comment).  Existence-only assertions are insufficient.

### Gambler lifecycle coverage

The Gambler Rogue spec additionally needs real browser interaction coverage for
the cast/receipt boundary: click a leveled spell's rendered Cast control,
assert slot/output/resource/receipt transitions for result 49 and delayed
result 61, verify the cast-scoped modifier in rendered output, restore and
resolve a pending choice, observe automatic effect expiry, and verify source
removal cleans applied table artifacts. State APIs may seed deterministic RNG
and read durable assertions, but they must not replace the user-facing cast,
choice, apply, resume, or cleanup interactions.

Physical ability-check clicks must target the compact card's
`.charsheet__ability-mod` check control, not the whole card or score button.
The score button discloses the bonus breakdown and deliberately stops roll
propagation. The modifier control supports mouse and Enter/Space activation;
the driver must still reach the real `_rollAbilityCheck` handler and retain
the fortune offer, resource, receipt, and rendered-result assertions. Read
the rendered result before closing it, and close it before the source-cleanup
probe replaces and restores state; do not carry its live handlers across
those reloads.

### Feature activation contracts

Drive per-roll conditional prompts explicitly. An unrelated Actor advantage
does not apply to a Performance contest or rolled save DC: leave it unchecked
and choose **Roll without**, then complete the real contest or read the real
check result. Do not disable conditional prompts globally or substitute a
state-only roll.

For a resource-use augment such as Jester's Privilege, verify the intended
augment is selected, confirm the resource dialog, complete the check, and wait
for both the base resource and feature-use deductions. Its visible save DC must
equal the rendered check total, with the correct saving ability and range.
Close the result before restoring the exact in-memory character snapshot,
including owned IDs; this isolated usage probe is not an import-migration test.

One-per-turn probes advance the canonical `resetTurnEconomy()` boundary while
retaining the same-turn refusal assertion. Resource rows whose feature patterns
match multiple pools must declare an exact `resourceName`; do not weaken the
shared ambiguity guard.

Weapon-scoped effects use the equipped item's canonical attack ID. Sacred
Weapon must retain its feature owner, contribute exactly the Charisma modifier
(minimum +1), itemize the existing **Active State** label and amount, and display
the exact base-plus-effect attack total. Keep weapon qualification, nonleakage,
Radiant damage, and teardown checks; do not rerender merely to repair the UI
before reading its badge.

When resizing a desktop-built character to the mobile repair viewport, wait
for the rendered mobile navigation before opening Respec: the mobile body class,
hidden desktop Respec link, and visible **More** control must all be ready.
`setViewportSize()` alone does not await the sheet's resize initialization.
Navigate through the real More-sections dialog, not a forced or hidden-link
click.

Persistence probes wait for the exact active character ID to exist in the
canonical async store before reloading; the wizard's in-memory name and class
can already be present while its first save is still pending. Observe that save
without issuing another one. After reload, wait for the published `charSheet`
controller, which follows completed initialization and saved-tab restoration,
before reading or selecting the exact saved ID. Static Overview visibility is
not readiness: it can appear before initialization or remain hidden when Respec
is legitimately restored. Keep exact-ID, ownership, and persisted-edit checks.

For item editor and active-power checks that save, reject a write or reload,
start with `CharacterSheetPage.spawnSavedCharacter`. `spawnCharacter` uses
`save: false`: that temporary actor cannot persist an item or exercise the
real write-failure path.

The PHB Fighter fixtures for background parity and partial repairs declare
`optFeatCount: 1`, matching the authored one-style picker. In the existing
wizard driver, `0` invokes a five-pick fallback rather than disabling that
picker; attempts beyond its cap can click reference links and open extra pages.
At the builder boundary, assert the exact `Archery|PHB` acquisition in the
level-1 `Fighter|PHB` history and owned feature state, plus a single context page
and no popup creation. Do not close spawned tabs to conceal an incorrect fixture.

> **Effect verification is a first-class requirement.**  When a feature
> grants advantage on a save, prove the advantage flag flips.  When a
> toggle adds INT to AC, snapshot AC, toggle, assert the delta.  When a
> metamagic option boosts spell damage, assert the rendered damage
> changes.  See the
> [Effect verification doctrine](../../.agents/skills/e2e-character-tests/references/standard.md#effect-verification-every-feature-should-do-something)
> for the decision tree and canonical examples.

Every spec lists every check, even when skipping (use `{skip: true}` with
a one-line reason — coverage gaps stay visible).

## Suite catalog

See [`test-suite-catalog.md`](./test-suite-catalog.md) for the full
list of TGTT character specs — build, level scope, and the one-line
"what it proves" hook for each.

## Authoring a new character spec

1. Open the `e2e-character-tests` skill.
2. Copy the template from
   [`spec-template.md`](../../.agents/skills/e2e-character-tests/references/spec-template.md).
3. Walk the 10-step authoring checklist.
4. Run the spec locally (with and without `RUN_MEGA=1`) before pushing.

## Running the suite

```bash
# Full suite with MEGA L1→20 paths (~45 min on --workers=2):
RUN_MEGA=1 npx playwright test test/e2e/specs/tgtt-*.spec.ts \
  --reporter=list --workers=2

# Single spec:
npx playwright test test/e2e/specs/tgtt-mercy-monk-changeling.spec.ts

# Open last HTML report:
npx playwright show-report
```

## Pointers

- Skill root: [`.agents/skills/e2e-character-tests/`](../../.agents/skills/e2e-character-tests/)
- Standard: [`references/standard.md`](../../.agents/skills/e2e-character-tests/references/standard.md)
- Spec template + checklist: [`references/spec-template.md`](../../.agents/skills/e2e-character-tests/references/spec-template.md)
- Page-object API: [`references/page-objects.md`](../../.agents/skills/e2e-character-tests/references/page-objects.md)
- Factory test map: [`references/factory-tests.md`](../../.agents/skills/e2e-character-tests/references/factory-tests.md)
- Troubleshooting infra vs product: [`references/troubleshooting.md`](../../.agents/skills/e2e-character-tests/references/troubleshooting.md)
- Known product bugs surfaced by the suite: [`docs/charactersheet/known-bugs.md`](../charactersheet/known-bugs.md)

## Pre-PR coverage check

Run the audit before opening a PR:

```sh
node scripts/auditE2eCoverage.mjs
```

The script reports per-spec EffectCheck coverage (effects + helpers +
reason-comments) and flags specs below 80%. Either backfill effects
or add `// no measurable derived effect: <reason>` comments.

## Receipt-driven subclass mechanics

Subclasses with deferred outcomes must test the persisted state transition,
not only the feature label. For TGTT Gambler this includes a deterministic
cast
receipt, the slot transaction (including result 49 preservation), Master of
Fortune choice/confirmation, cancellation, save/load restoration, and the
real effect or durable manual acknowledgement for the selected table row. The
browser probe also confirms the rendered Respec surface is available before
loading source-removed and wrong-source save variants through the normal
deserialization/reconciliation path; focused Respec Jest owns the modal's
subclass-change transaction itself.
