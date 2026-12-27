# Development Status

Current state of the character sheet system — what's stable, what's in progress, what's known-broken.

## Contents
- Active Refactoring Efforts (LevelUp→ClassUtils, Builder/LevelUp/QuickBuild, Respec, State Modularization)
- XPHB 2024 Coverage (implemented, partial, not implemented)
- Save/Load Migrations
- Known Bugs
- Test Audit Status
- Missing Features (core, combat, resources)
- Homebrew Integration Points
- Code Style Notes

## Active Refactoring Efforts

### LevelUp → ClassUtils Extraction
**Status**: In progress  
**Tracking**: `LEVELUP_REFACTOR_MAP.md` at project root

Methods are being extracted from `charactersheet-levelup.js` (~4,000 lines) into `charactersheet-class-utils.js` to eliminate duplication with `charactersheet-quickbuild.js` and `charactersheet-builder.js`.

**Categories being extracted**:
1. Feature data extraction (`findFeatureOptions`, `getClassFeatureByRef`, `getFeatureOptionsForLevel`)
2. Expertise helpers (`getExpertiseGrantsForLevel`, `findExpertiseInFeature`, `parseExpertiseEntries`)
3. Language grant helpers (`getLanguageGrantsForLevel`, `findLanguageGrantsInEntries`)
4. Level feature analysis (`getLevelFeatures`, `levelGrantsAsi`, `levelGrantsSubclass`)
5. Combat tradition helpers — TGTT (`getKnownCombatTraditions`, `getMaxMethodDegree`, `getTraditionName`)
6. Spell selection helpers (partially implemented)

**Impact**: When modifying level-up or quick-build logic, check `LEVELUP_REFACTOR_MAP.md` for whether the method you need is already in ClassUtils. Use the ClassUtils version when available.

### Builder vs. LevelUp vs. QuickBuild

Three modules handle character progression with overlapping concerns:

| | Builder | LevelUp | QuickBuild |
|---|---------|---------|------------|
| **Purpose** | Create level-1 character | Single level-up | Multi-level build (1→N) |
| **Scope** | Single class | Single class, single level | N classes, levels 1-20 |
| **Apply** | Immediate per step | Level Up and Add Class: detached preview and verified Finish | Detached ordered batch, one verified Finish |
| **Spells** | Known/cantrip selection | Per-level spell selection | Batched spell selection |
| **Entry point** | New character button | Level up button | From Builder or header |

**Why this matters**: Duplicate logic across all three was the motivation for the ClassUtils refactor. If you fix a bug in LevelUp's feature parsing, check if QuickBuild/Builder have the same bug.

Improvement discovery verifies authored TGTT cross-source PHB/XPHB references
against the loaded catalog rather than assuming the referenced class source
equals the chassis source. Ordinary acquisitions now share `applyClassAsi()`
and retain actual capped gains, including zero, in existing decision receipts.
Repeatable feats retain independent source-qualified acquisition owners.
Score disclosures itemize this evidence without inventing missing legacy
history. Builder now observes real creation/origin writes in existing receipt
metadata; feat recording retains real transitions and writer-supplied caps.
Score before recorded increases, Saved bonus (history incomplete), and
source-only unknown amounts are distinct from verified starting scores and
numeric gains. Source-qualified Champion corrects XPHB and
TGTT's inherited maximum to25 while retaining PHB24 and existing stage order;
unresolved sources retain visibly provisional compatibility reads. The focused
regression gate exercises the genuine affected export and actual Builder,
Level Up/Quick Build controls, receipt persistence and shared disclosures, not
only summary headings or synthetic opportunities.

### Respec Progression Workspace
**Status**: Implemented; continued parity hardening

Respec now derives a complete progression manifest instead of displaying only
properties already present in sparse `levelHistory`. Its versioned ledger covers
skills, tools, expertise, languages, subclasses, feature/optional-feature
choices, ASIs, feats, masteries, permanent spell acquisition/replacement, HP,
and historical class assignment.

All edits occur in an isolated candidate state. Apply waits for verified Page
persistence; Cancel discards the candidate. One-step Undo requires the exact
post-Apply actor and state. Semantic decision keys preserve still-legal choices
when class levels move to a different chronological position, while recomputed
opportunities mark missing/invalid decisions for repair.

Legacy/imported values are reconstructed conservatively. Exact history is
resolved, uncertain choices remain ambiguous, and unattributed proficiency/spell
values are preserved through the progression-ownership ledger. See
`docs/charactersheet/22-respec.md`.

Nested feature/feat/optional-feature choices now use the same linked graph as
top-level progression. The graph includes origin decisions, recurring
Specialty identity, prose-backed Arcane Archer/Thaumaturge choices,
`featProgression`, source-keyed receipts, and explicit unsupported-payload
diagnostics. The inline editor avoids stacked nested modals and all candidate
mechanics remain isolated until Apply.

Permanent spell-acquisition validation compares exact `name|source` within the
same class/source, spell model, and distinct acquisition levels. Review and
Repair share the earlier-level ownership check, while `spellSwap` removals
release a known spell for later reacquisition. Cumulative legacy repertoires,
other classes, and distinct source editions are not cross-level collisions.
Overfull one-slot Repair decisions show checked boxes until reduced to one
selection, then return to radio controls.

Safe partial repairs may leave unchanged pre-existing decision errors visible.
`getValidation().isValid` still reports those errors; `canApply` answers whether
the current transaction is safe. New, worsened, explicitly edited-still-invalid
and structural problems remain blockers. Review and Apply list carried issues,
and unresolved evidence survives save/reopen. Exact raw Undo also preserves
unrelated feature resources that a migrated reload alone could lose.

Known validation baseline: `npm run test:data` still reports unrelated missing
links in `data/crafting.json` (TGTT Identify, COMCRAF crafting material
descriptions, HHHVI materials/diseases, and Arcadia11 ingredients/skill).
This is intentionally documented rather than hidden or broadened into the
Respec change.

### State File Modularization
**Status**: Planned (medium-term)  
**Goal**: Split `charactersheet-state.js` (23,400 lines) into:
- `state/CharacterSheetState.js` — Core state class
- `state/AbilityScoreManager.js` — Ability score logic
- `state/ClassFeatureCalculator.js` — `getFeatureCalculations()`
- `state/SpellSlotCalculator.js` — Spell slot logic
- `state/CombatStatsCalculator.js` — AC, initiative, etc.
- `parsers/` — Individual parser files
- `state-types/ActiveStateTypes.js` — ACTIVE_STATE_TYPES

**Not started yet.** The file currently works as a monolith and all tests import the single file.

## XPHB 2024 Coverage

### Implemented
- Weapon Mastery (all 8 properties: Cleave, Graze, Nick, Push, Sap, Slow, Topple, Vex)
- Updated class features (most classes)
- New subclasses
- Updated spell slot progression
- Revised ASI
- Epic Boon picker at level 19
- Active state mutual exclusivity (Rage/Bladesong)
- Fighter XPHB Champion: Improved/Superior Critical (weapon/Unarmed Strike-scoped), Remarkable Athlete (L3 Initiative/Athletics advantage + post-crit move affordance), Additional Fighting Style (L7, via subclass `featProgression`), Heroic Warrior (L10 turn-start Inspiration), Survivor (L18 Defy Death + Heroic Rally) — see `subsystem-details.md`'s Turn-Start Effect Resolver / Critical Hit Range Scoping / Death Save Roll Mode sections

### Partially Implemented
- Species (formerly races) — structure supported, not all species complete
- Backgrounds — 2024 backgrounds need work
- Feats — some 2024 feats missing

### Not Implemented
- Crafting rules
- Updated tool proficiencies
- Revised conditions (exhaustion as a spectrum)
- Bastions (new subsystem)

## Save/Load Migrations

Three automatic migrations run during `loadFromJson()`:

1. **`_migrateFeatures()`**: Infers `featureType` (Class/Race/Background) for old saves that didn't store it
2. **`_migrateModifiers()`**: Re-parses feature text to extract `proficiencyBonus` flags for pre-parser saves
3. **`_migrateSpells()`**: Fixes `concentration` boolean based on spell name+source. **Critical**: Blade Ward is concentration in XPHB but NOT in PHB 2014 — migration matches BOTH name AND source to avoid incorrect conversions

When adding new state fields, always provide defaults in the load path so old saves don't break.

## Known Bugs

Active bugs are tracked in `bugs.md` at the project root. Key resolved items (for context on past issues):
- Cunning Strike / Sneak Attack UX — redesigned with toggle switches + auto-enable
- Specialty features (Observer, etc.) not applying passive skill bonuses — fixed parser
- Race ASI accumulation bug — fixed clearing logic in builder wizard steps
- Language hover errors — built dialect→parent mapping
- Epic Boon section TDZ crash (`ReferenceError: Cannot access 'self' before initialization`) — `_renderAsiSelection` in `charactersheet-levelup.js` called `getFeatChoices()` from the L19 Epic Boon block before `const self = this;` (the binding `getFeatChoices`'s closure captures) had executed on its line; fixed by hoisting the `const self = this;` declaration above the Epic Boon section. Affected ANY class reaching level 19, not just Fighter/Champion — crashed the entire level-up modal.

## Test Audit Status

Tracked in `CHARACTERSHEET_TEST_AUDIT.md`:

### Resolved
- All core class subclasses have full mechanical calculations
- Weak test patterns (`getTotalLevel()` instead of `getFeatureCalculations()`) largely converted
- TGTT homebrew fully tested (737 tests)

### Remaining Work
- XPHB 2024 feature parity tests (in progress)
- Minor edge cases in multiclass combinations
- Performance optimization (memoization of `getFeatureCalculations()`)

## Missing Features (Documented in roadmap)

### Core
| Feature | Status |
|---------|--------|
| Multiclass spell slots UI | Partial (calculation exists, UI incomplete) |
| Optional class features (TCE) | Partial |
| Custom lineages (Tasha's) | Missing |
| Sidekick classes | Missing |

### Combat
| Feature | Status |
|---------|--------|
| Cover bonuses | Missing |
| Flanking (optional rule) | Missing |
| Multi-target attacks (AoE distribution) | Partial |
| Reaction tracking (per-round) | Missing |

### Resources
| Feature | Status |
|---------|--------|
| Per-encounter recovery | Missing |
| Dawn/dusk recharge timing | Partial |

## Homebrew Integration Points

TGTT (Thelemar) content is deeply integrated throughout the codebase. It's gated by settings flags but touches:
- `charactersheet-state.js` — Feature calculations, combat traditions, dream magic
- `charactersheet-combat.js` — Stamina system, combat methods
- `charactersheet-spells.js` — Spell rarity system
- `charactersheet-builder.js` — Combat tradition selections
- `charactersheet-levelup.js` — Tradition/tactic selections at level-up

When adding official D&D content, be aware that TGTT has:
- Modified subclasses for every official class
- A prestige class (Dreamwalker, 10 levels)
- An alternate combat system (17 traditions, 5 degrees, 13 battle tactics)
- Custom variant rules (exhaustion, carry weight, linguistics, jumping)

## Code Style Notes

- **Tabs** for indentation (not spaces)
- **camelCase** for methods and variables
- **PascalCase** for classes
- **underscore prefix** for private methods (`_calculateAc()`)
- **Static methods** where no instance state needed
- **Switch-case on lowercase** for class/subclass name matching
- **No decorators, no TypeScript** — plain ES modules with globalThis
