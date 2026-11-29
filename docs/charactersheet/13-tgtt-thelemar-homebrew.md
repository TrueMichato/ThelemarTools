# TGTT (Traveler's Guide to Thelemar) Homebrew Support

This document catalogs all Thelemar homebrew content implemented in the character sheet, including variant rules, classes, subclasses, races, feats, and optional features.

---

## Implementation Status Summary

| Category | Implemented | Deferred/Pending | Tests |
|----------|------------|------------------|-------|
| **Variant Rules** | 7/7 | 0 | ✅ |
| **Classes** | 2/2 | 0 | ✅ |
| **Class Variants** | 12/12 | 0 | ✅ |
| **Subclasses** | 40+ | 0 | ✅ |
| **Races** | 4+ | Minor gaps | ✅ |
| **Feats** | 4/5 | 1 narrative | ✅ |
| **Combat Methods** | 17/17 traditions | 0 | ✅ |
| **Battle Tactics** | 13/13 | 0 | ✅ |
| **Dreamwalker Abilities** | 11/11 | 0 | ✅ |
| **Divine Favor** | 2 gods (Pan, Zeus) seeded | Extensible — more gods are data-only | ✅ |
| **Item Materials** | 72/72 entities, P1 engine | P2 Magic Capacity, P3 draconic/blood/ioun, P4 durability/degradation | ✅ |
| **Gemstone Empowerment** | 39/39 descriptors; host-scoped resources, standard passives, item powers, typed riders, Chalice storage | Narrative/world-state outcomes remain DM-adjudicated | ✅ |

**Total TGTT Tests**: 737 passing

---

## Gemstone Empowerment

All 39 gemstone powers resolve through a registry in
`charactersheet-upgrades.js` and the state-owned `getGemstoneEffects()` channel.
Effects only apply while their exact socketed host is equipped and, where
required, attuned. Unsocketing removes the effect immediately but preserves the
gem's stable identity, resource balances, persistent choices, and stored
spells.

Limited-use gemstones appear in the normal Resources tracker and as native item
powers. Dawn, short-rest, long-rest, partial `1d3`, no-rest, and reset-to-zero
policies are reconciled from the descriptor rather than duplicated in UI code.
Target-type damage dice for Dragonbane, Giant Slayer, and Wolfsbane and the
once-per-turn Tempest die use Combat's typed rider pipeline and are scoped to
the attack's source item.

Chalice has a dedicated spell-storage modal. It stores at most two combined
spell levels, retains original caster/save DC/spell-attack metadata, and can
cast only while its host is equipped and attuned. Its storage is independent
of Ring of Spell Storing and host-item storage fields.

Effects that require encounter-map state, enemy spell inventories, creature
deaths, or other information the sheet does not own remain explicit
DM-adjudicated notes/actions rather than simulated outcomes.

---

## Variant Rules

All Thelemar variant rules are implemented as toggleable settings:

### ✅ Implemented

| Rule | Setting Key | Description |
|------|-------------|-------------|
| **Exhaustion** | `exhaustionRules: "thelemar"` | -1 to all d20 rolls and DCs per level, max 10 before death (vs 6 in 2014/2024; 2024 is -2 per level to d20 Tests and -5 ft speed per level). **Speed is unaffected** in Thelemar rules. Effective only while `enableTgtt` is on; otherwise 2024 applies. See [Exhaustion contract](#exhaustion-contract-phase-1-doctrine) below. |
| **Carry Weight** | `thelemar_carryWeight` | passive Might × 10 instead of STR × 15 |
| **Encumbrance Tiers** | `thelemar_encumbranceTiers` | **House extension.** TGTT publishes a carrying-capacity maximum but no encumbered / heavily-encumbered tiers, so these mirror the RAW proportions (⅓ and ⅔ of capacity). Off leaves only TGTT's stated consequence: exceeding your maximum. See [carry contract](../hub/carry-contract.md) |
| **Linguistics Bonus** | `thelemar_linguisticsBonus` | +1 Linguistics per distinct known language except Common |
| **Jumping** | `thelemar_jumping` | Long jump = 8 + Athletics, high jump = 2 + ½ Athletics (rounded down) instead of STR score / 3 + STR mod. One shared calculation in `js/rules/rules-jumping.js` (`computeJumpDistances`) serves the Sheet, PDF export and Party Tracker: bonuses → × jump multiplier → floor; high jump ≥ 0 ft; standing = half (or gemstone walking-speed override). Tooltips show the term-by-term breakdown |
| **Critical Rolls** | `thelemar_criticalRolls` | On every non-attack, non-death-save d20 (ability checks, saves including concentration, end-of-state and zero-HP intervention saves, skills including the scroll Arcana and gem empowerment checks, tools, initiative, and companion saves, skill checks and initiative), the kept natural face gives +5 on a 20 and −5 on a 1 (shown as ` + 5 [Nat 20]` / ` - 5 [Nat 1]`). Fortune interventions such as Gambler Extra Luck recompute it from the new natural face; gem empowerment keeps its own nat-20 success / nat-1 failure. Attacks (companion attacks included) keep auto-hit / auto-miss only; death saves keep the 5e nat-1 / nat-20 rules; d20 table/threshold rolls (staff last charge, variant Wild Magic surge) are not d20 tests and get no ±5. One shared calculation in `js/rules/rules-critical-rolls.js` serves the Sheet and the Party Tracker DC calculator; pass a `rollClass` to `_rollD20`. Both surfaces count a missing `enableTgtt` as on (the PT via the shared `isCriticalRollsRuleEffective`). Advisory: dice stay client-side ([ADR 0024](../hub/adr/0024-critical-roll-authority.md)) |
| **ASI + Feat** | `thelemar_asiFeat` | At **character level 4** (not class level 4), the level-up grants BOTH an ASI and a feat. Fires exactly once per character, on the level-up that brings the total character level to 4 — regardless of which class is being leveled. |
| **Item Utilization** | `thelemar_itemUtilization` | CON-based limits on consumable items |
| **Spell Rarity/Legality** | `thelemar_spellRarity` | Applies Thelemar spell rarity tags and legality rules |
| **Official Ioun Bond Parity** | `enableTgtt` | Additively extends the Moorchlyne 7-day, accelerated, slot-free bond rules to all recognized official Ioun Stones. Disabling TGTT restores RAW official attunement but never removes intrinsic bond rules from Moorchlyne stones. |

### Settings Location

```javascript
// In CharacterSheetState defaults
settings: {
    exhaustionRules: "thelemar",
    prioritySources: ["TGTT"],
    enableTgtt: true,
    thelemar_carryWeight: true,
    thelemar_encumbranceTiers: true,
    thelemar_jumping: true,
    thelemar_linguisticsBonus: true,
    thelemar_criticalRolls: true,
    thelemar_asiFeat: true,
    thelemar_itemUtilization: true,
    thelemar_spellRarity: true,
}
```

The carry, encumbrance-tier, jumping, Linguistics and critical-roll rules apply only when both the `enableTgtt` master and the sub-toggle are on. Check this with `state.isTgttSubruleEffective(key)`, and the master alone with `state.isTgttMasterEnabled()`; both wrap the shared helpers in `js/hub/hub-campaign-rules.js`. Code that has only a settings object (builder, level-up, quick build, class utils) calls `isTgttMasterEnabled(settings, {isMissingMasterOn: true})` directly. Never read `settings.enableTgtt` or a `thelemar_*` sub-rule key directly: `test/jest/rules/TgttGateParity.test.js` scans for it, and the Party Tracker uses the same helpers, so both surfaces agree.

- A missing master (`undefined`/`null`) counts as on (and `loadFromJson` backfills `true`).
- A missing sub-toggle takes its entry in the frozen `TGTT_SUBRULE_MISSING_DEFAULTS`: encumbrance tiers **on** (opt-out; only an explicit `false` turns them off), carry, jumping, Linguistics and critical rolls **off**. Older saves are not backfilled, and the settings modal and play-mode drawer show these values through `getSheetRuleSettingsModel()`. New characters write every key as `true`, so the table matters only for saves that lack a key.
- `thelemar_asiFeat`, `thelemar_itemUtilization` and `thelemar_spellRarity` are content options read directly and are not gated by the master.

### Linguistics bonus

`js/rules/rules-linguistics.js` is the single definition used by the Sheet, the DM Screen Party Tracker and the Hub server projection. `getLinguisticsBonus({languages, settings})` counts distinct known languages other than Common, comparing them after trimming, collapsing whitespace and lowercasing, so "Elvish" and " elvish " count once. Empty and non-string entries never count. The gate is `isLinguisticsRuleEffective(settings)`, where a missing master counts as on. On the Sheet, `state.getLinguisticsLanguageBonus()` passes the overlay-aware `getSettings()`; the breakdown line is "Linguistics (languages known)".

The book excludes the character's *native* language. The tools deliberately simplify this to Common, because no surface records which language is native.

While the rule is in effect, `state.ensureLinguisticsAutoSkill()` creates a custom row `{name: "Linguistics", ability: "wis", autoSource: "tgtt-linguistics"}`. It reads the effective (campaign-overlay-aware) gate, runs on load and when the toggle is switched on, and never runs when an overlay merely changes. Linguistics is a WIS skill.

Switching the rule off **hides** the tagged row and never deletes it:
- `isCustomSkillHidden()` and `getVisibleCustomSkills()` drive the skills list, the pickers and the PDF.
- The row stays in the save, so its proficiency and any ability pin return when the rule does.
- A user-made, untagged "Linguistics" row is never hidden or removed.
- Adding a skill by hand with the same name while the row is hidden adopts the row as the user's.

The load migration `_migrateLinguisticsAutoSkill()` tags the legacy untagged `{name: "Linguistics", ability: "int"}` row and moves it to WIS — but only when the save's stored personal `thelemar_linguisticsBonus` is on. Older code auto-created that row only while the personal setting was on and removed it when switched off, so the same row on a save whose personal setting is off was made by the user: it stays untagged (never hidden) and keeps INT and its proficiency. The migration reads the stored personal value beneath any campaign overlay, because it asks where the row came from, not whether the rule applies now. A user pin in `skillAbilityOverrides` is untouched and still wins.

The settings modal reads these values through `getSheetRuleSettingsModel()` in `charactersheet-settings-model.js`. When a campaign rules overlay is installed, the governed controls are read-only, and a "Campaign rules" block shows each setting's effective value, its configured value when different, and the reason. Overlay values are never saved to the character.

### Exhaustion contract (Phase 1 doctrine)

**Rules module (D4).** All exhaustion semantics come from the shared pure module `js/rules/rules-exhaustion.js`, which
the Sheet, the Party Tracker, the Hub projection (it runs `CharacterSheetState`) and the campaign-rules explanation
all use. The state helpers `getExhaustionRules()`, `getMaxExhaustion()`, `_getExhaustionD20Penalty()`,
`_getExhaustionDcPenalty()` and `_getExhaustionSpeedPenalty()` delegate to it, and so do the controller's DC
helper, the PDF, play mode and the settings model.

- **Effective system** (`getEffectiveExhaustionSystem(settings)`): `thelemar` only while the TGTT master is on
  (`isTgttMasterEnabled`, a missing master counts as on). With the master off — personal or campaign — a configured
  `thelemar` plays as `2024`. The stored value is not changed, so turning TGTT back on restores Thelemar exhaustion.
- **Vocabulary:** `2014`, `2024`, `thelemar`. Legacy `standard` and `classic` read as `2014`. A missing or unknown
  value reads as `2024` (`DEFAULT_EXHAUSTION_SYSTEM`), which is what saves without the key have always played; new
  characters still write `thelemar`.
- **Penalties** (module magnitudes; the state helpers return the same magnitudes):

  | System | Death at | d20 Tests | Own DCs | Speed |
  |---|---|---|---|---|
  | `thelemar` | 10 | −level | −level | — |
  | `2024` | 6 | −2 × level | — | −5 ft × level |
  | `2014` | 6 | — (tiers not modelled) | — | — (halving is display-only) |

- **Level:** `setExhaustion`/`addExhaustion` clamp through `clampExhaustionLevel` to `[0, max]`. A stored level
  above a lowered cap (Thelemar 8, then TGTT off) is not rewritten; penalties use the cap and `isDead()` is true
  until the level changes.
- Parity across the Sheet, Party Tracker, projection and explanation is proven by
  `test/jest/dmscreen/ExhaustionCrossSurfaceParity.test.js`.

How each surface consumes the penalty, across **all** rule sets:

| Surface | Reduced by exhaustion? | Where applied |
|---|---|---|
| d20 bonuses at **display** (saves, skills, init, attack, spell-attack) | ❌ No | Display methods return the pure modifier; the parenthetical "effective" mod injects the penalty at render time only (see [dual-mod display](#canonical-vs-effective-modifier-display) below) |
| d20 totals at **roll** time | ✅ Yes (once) | Roll handlers call `state._getExhaustionD20Penalty()` exactly once on each d20 total |
| Spell save DCs / feature DCs | ✅ Yes (Thelemar only) | DC getters subtract `state._getExhaustionDcPenalty()` directly; the value is consumed as-is by render and by the cast-time DC recompute |
| Speed | ❌ Thelemar / ❌ 2014 / ✅ 2024 (-5ft/level) | `getSpeedBreakdown` subtracts `_getExhaustionSpeedPenalty()`, non-zero only when the effective system is `2024` |
| Passive perception | ❌ No (it is a static value, not a roll) | `getPassivePerception` returns the pure value |

`getFeatureCalculations()` honours the same contract: `.spellSaveDc` / `.ekSpellSaveDc` etc. **do** subtract `_getExhaustionDcPenalty()`; `.spellAttackBonus` / `.ekSpellAttackBonus` **do not** subtract anything (Phase 5.6.5 hygiene cleaned up 7 legacy sites that had baked the penalty in).

Roll handlers must consume `calculations.spellAttackBonus` as-is (no further subtraction) and then apply `_getExhaustionD20Penalty()` once at the d20 total. Display code must consume `calculations.spellSaveDc` as-is (already exhaustion-reduced — do not subtract again).

### Canonical vs effective modifier display

Phase 5.6 introduced a dual display for every d20-rolling modifier slot:

- **Canonical** = pure ability mod + proficiency (no buffs, no nerfs).
- **Effective** = canonical + every applicable modifier (exhaustion penalty, custom modifiers, spell buffs like Bless, active-state deltas, feat passives).
- When `canonical === effective`, only the canonical number renders (no clutter for the common case).
- When they differ, the effective value renders inline in parentheses, smaller font, color-coded `.--positive` (green) when better than canonical or `.--negative` (red) when worse.

The shared helper is `_formatModWithEffective(canonical, effective, opts)` in `charactersheet.js`. Each of the 5 breakdown methods (`getSaveModBreakdown`, `getSkillModBreakdown`, `getAbilityCheckModBreakdown`, `getInitiativeBreakdown`, `getAttackBonusBreakdown`) exposes both `canonical` and `effective` values plus an `isCanonical` flag on each contribution.

---

## Classes

### Dreamwalker (Prestige Class)

A 10-level prestige class that manipulates the Dreamtime.

#### ✅ Core Features

| Feature | Level | Implementation |
|---------|-------|----------------|
| **Focus Pool** | 1 | `focusPool = level + WIS mod` |
| **Focus Die** | 1-10 | d6 → d8 (L3) → d10 (L6) → d12 (L10) |
| **Focus Save DC** | 1 | `8 + proficiency + WIS mod` |
| **Dreamwalker Abilities** | 1 | 2 abilities via DW:C / DW:S optional features |
| **Dream Touched** | 2 | Walking rest/meditation |
| **Lucid Mind** | 4 | Advantage vs frightened |
| **Shaper** | 5 | Dreamtime manipulation |
| **Sight Beyond Sight** | 7 | True sight capabilities |
| **Dream Within a Dream** | 8 | Nested dream access |
| **Awakened** | 10 | Capstone - full dream mastery |

#### ✅ Dreamwalker Abilities (11 total)

All abilities tracked with prerequisite validation:

| Ability | Type | Effects Tracked |
|---------|------|-----------------|
| **Dreamwalk** | DW:C | Travel through dreams |
| **Dreamwatch** | DW:C | Monitor sleepers |
| **Dreambend** | DW:C | Minor reality alterations |
| **Dreamstep** | DW:C | Short-range teleport |
| **Nightmare** | DW:S | Inflict psychic damage |
| **Dreamshape** | DW:S | Alter dream environment |
| **Dreamfortify** | DW:S | Protection in dreams |
| **Dreamlock** | DW:S | Trap in dreams |
| **Dreamjump** | DW:S | Long-range teleport |
| **Dreamshatter** | DW:S | Destroy dreamscapes |
| **Dreamweave** | DW:S | Create permanent effects |

### The Warder (Fighter Variant)

TGTT's Fighter class variant with focus on stamina and combat traditions.

#### ✅ Core Features

| Feature | Level | Implementation |
|---------|-------|----------------|
| **Combat Traditions** | 1 | Selectable tradition + methods |
| **Stamina Pool** | 1 | Uses per rest resource |
| **Specialties** | 1, 5, 9, 13, 17 | Feature choice selections |
| **Battle Tactics** | Various | See Battle Tactics section |
| **Auto-Grant Traditions** | 3 (Warder) | Tempered Iron + Gallant Heart via `_subclassGrantedTraditions` |

### ✅ Subclass Tradition Auto-Granting (Phase D)

Subclasses that grant combat traditions automatically when selected:

| Subclass | Tradition(s) Granted | Condition |
|----------|---------------------|-----------|
| **Warder** (Fighter) | Tempered Iron, Gallant Heart | TGTT source, level 3+ |
| **Arcane Archer** (Fighter) | Biting Zephyr | TGTT source, level 3+ |
| **Way of Mercy** (Monk) | Sanguine Knot | TGTT source, level 3+ |

Generic `_subclassGrantedTraditions` pattern feeds into `combatTradition` effect type via `_aggregateCalculationBasedEffects()`. Traditions clear/re-apply on class change.

---

## Subclasses

### ✅ Barbarian

| Subclass | Status | Key Features |
|----------|--------|--------------|
| **Path of the Chained Fury** | ✅ Complete | `chainDamageDie`, `chainRange`, `chainCount`, `chainRestrainDc`, `chainRestrainDamage`, `chainGrappleSizeBonus`, `grappleSizeUnlimited`, `grantedAttacks`, `attackOnHitOptions`, `attackActionAllowances` |

#### Path of the Chained Fury — mechanical surface

The chains are a **rage-gated sub-state**, not an always-on grant. `manifestChains`
(`ACTIVE_STATE_TYPES`) declares `requiresStates: ["rage"]`, so it cannot be
activated outside Rage, and `deactivateState("rage")` cascades it off — which is
exactly the RAW "they vanish when your rage ends". It inherits Rage's
`breaksConcentration` and `exclusiveWith` without restating either.

| Level | Feature | Implementation |
|---|---|---|
| 3 | Manifest Chains | `manifestChains` toggle; a `grantedAttacks` descriptor (`Spectral Chains`, finesse, force, `reachBonus`, `requiresState: "manifestChains"`) that appears in the Combat attack list with a `✨ Feature` badge; `attackOnHitOptions` `chains-grapple` / `chains-shove`; grapple size +1 |
| 6 | Chain Imprisonment | `countsAsMagical` on the chains (renders a `✧ Magical` badge); `chains-restrain` on-hit rider with a STR save at `8 + PB + STR` and recurring damage |
| 10 | Chain Control | grapple size bonus → +2; `chains-control-shove` on-hit rider |
| 14 | Unchained Fury | `chainCount` 2 → 4; `attackActionAllowances` entry (3 attacks with the chains per Attack action); `grappleSizeUnlimited` (no size cap) |

Damage die and range are read from the subclass's **`subclassTableGroups`** via
`CharacterSheetClassUtils.getSubclassTableDice` / `getSubclassTableNumber`, never
hardcoded — 1d8/1d10/1d12/2d6 and 15/20/25/30 ft. A hardcoded fallback exists only
because `addClass` stores lean `{name, source}` subclass refs, so the table is
often absent at calculation time.

**Reach:** the chains contribute a per-attack `reachBonus`, *not* a global reach
effect — a global one would wrongly extend the character's greataxe too. See
`getReachContributions()` / `getAttackReach()`.

**On-hit riders are never auto-applied.** Whether the attack hit, and whether the
player wants to spend the rider, are facts the sheet cannot know (there is no
target model). They surface through the generic `featureOnHitOptions` post-attack
hook as a confirm-then-pick prompt.


### ✅ Bard Colleges

| College | Status | Key Features |
|---------|--------|--------------|
| **Conduction** | ✅ Complete | `batteryDice`, `amplifiedEffectBonus`, `conductorAuraRange` |
| **Jesters** | ✅ Complete | 13 Jester's Acts (3/4/5 known at L3/L6/L14), act DC, `getJesterAct()` — see below |
| **Surrealism** | ✅ Complete | `surrealistInspirationDie`, `dreamLogicUses` |

#### College of Jesters — feature-by-feature

| Lvl | Feature | Mechanical effect on the sheet |
|---|---|---|
| 3 | **Bonus Proficiencies** | Performance auto-granted; one further skill prompted at creation / Quick Build / level-up (the "proficiency in between …" phrasing needed a new `FeatureChoiceParser` pattern) |
| 3 | **Jester's Acts** | The wrapper. Classified `passive` via `FEATURE_CLASSIFICATION_OVERRIDES`; the acts themselves carry the mechanics. Act save DC = `8 + your Performance skill bonus` (**not** the usual 8 + PB + CHA) via `getJesterActDc()` |
| 3 | **Jester's Acts Options** | The pick pool (13 acts, `featureType: "JA"`). Count comes from the subclass's own **"Jester's Acts Known"** table column via `getSubclassTableNumber` — 3 at L3, 4 at L6, 5 at L14 |
| 6 | **Gifted Acrobat** | Climbing speed equal to walking speed (`speed:climb` `equalToWalk`). The bonus-action grapple escape and 10-ft stand-from-prone have **no** generic surface — see **CS-BUG-119** |
| 6 | **Unparalleled Skill** | Expertise (doubled proficiency) in one chosen skill; the choice is prompted and applied |
| 14 | **Jester's Privilege** | 1 use / **long** rest. DC is a **rolled** value — `activationInfo.rolledSaveDc` rolls Performance at activation and reports "DC = result" rather than substituting a static DC |

**The 13 Jester's Acts.** Each is a discrete row with its own Use button in the
generic "Available to Activate" list. Detection is **data-driven**
(`_buildJesterActActivationInfo` reads each act's own prose), so a homebrewer
adding a 14th act inherits the behaviour for free.

| Act | Action | BI cost | Mechanics |
|---|---|---|---|
| Jester's Pantomime | action | 0 | WIS save, 30 ft, **charmed** |
| Jester's Prankster | action | 0 | WIS save, 30 ft, **dazed** |
| Trickster's Disengagement | bonus | 0 | Disengage |
| Jester's Tumbler | bonus | 0 | toggle, "rest of the turn" |
| Dazzling Disguise | special | 0 | toggle 1 hour + conditional Deception advantage |
| Jester's Juggle | bonus | 0 | WIS save, 30 ft |
| Fool's Folly | special | **1** | INT save, 60 ft, incapacitated |
| Laughing Lunge | attack | **1** | attack-timing rider |
| Jester's Jaunt | special | **1** | grants *mirror image* |
| Ridiculous Ruse | special | **1** | grants *silent image* |
| Jester's Agility | reaction | **1** | toggle, AC bonus = proficiency bonus |
| Witty Wordplay | special | 0 | 60 ft |
| Jester's Jest | bonus | 0 | WIS save |

> **`consumes` beats prose for the Bardic Inspiration cost.** Five acts declare
> `consumes` in the homebrew and that is authoritative. The prose fallback must
> also match *"requires the expenditure of one use of Bardic Inspiration"* — an
> earlier regex missed that phrasing and left **Laughing Lunge** and **Jester's
> Agility** free to use.

> **An options group whose children are all `refOptionalfeature` is pool
> DOCUMENTATION, not a grant.** Three independent scanners
> (`FeatureChoiceParser._extractStructuredChoices`,
> `CharacterSheetClassUtils.findFeatureOptions`,
> `CharacterSheetBuilder._findFeatureOptions`) each re-emitted the pool as a
> grant, inflating the Jester's Acts count to 4/4/6/6 and shadowing the real
> picker. All 22 such groups in the repo pair with an
> `optionalfeatureProgression` or a `subclassTableGroups` column that owns the
> count. Fixing one scanner is not enough.

> **The browser stores a RENDERED description.** `feature.description` has
> already had `{@condition …}` / `{@spell …}` expanded into links, so tag-only
> regexes silently return `null` in production while passing in Jest (where
> features are built from `entries`). Act condition/spell derivation carries
> prose fallbacks for exactly this reason.

### ✅ Cleric Domains

| Domain | Status | Key Features |
|--------|--------|--------------|
| **Beauty** | ✅ Complete | `beautifySelfUses`, `distractingBeautyDc` |
| **Blood** | ✅ Complete | `bloodChannelDamageDice`, `sanguineRecovery` |
| **Darkness** | ✅ Complete | `darknessChannelRange`, `umbralStrikeDamage` |
| **Lust** | ✅ Complete | `charmingPresenceDc`, `seductiveAuraRange` |
| **Madness** | ✅ Complete | `maddingTouchDamage`, `contagiousMadnessRange` |
| **Time** | ✅ Complete | See [Time Domain](#time-domain-full-surface) below — implemented as real mechanics (domain spells, initiative modifier, resource pools, cantrip damage, self-imposed condition), not calc keys |

#### Time Domain — full surface

Audited feature-by-feature against `homebrew/TravelersGuidetoThelemar.json`.
Note the domain-spell tiers are keyed **3 / 5 / 7 / 9** (TGTT clerics get their
domain at L3, not L1) plus a **17** tier added for Temporal Mastery.

| Level | Feature | Mechanical implementation |
|---|---|---|
| 3 | Time Domain | Wrapper; pulls in the three L3 features via `refSubclassFeature` |
| 3 | Chronological Interference | Bonus-action limited-use ability on a PB-scaled pool (2/3/3/6 at L3/5/8/17). The initiative *swap* itself is DM-side — the sheet spends the use |
| 3 | Right on Time | `+WIS` initiative modifier, read by `getInitiative()` |
| 3 | Time Domain Spells | `additionalSpells.prepared` → always-prepared, via the generic subclass path |
| 3 | CD: Temporal Manipulation | Reaction; surfaced by the generic `"Channel Divinity: <Option>"` handler and bound to the shared Channel Divinity pool |
| 6 | Eyes of the Future Past | Bonus-action toggle on a `max(1, wisMod)` pool that applies **Blinded** to its own owner while active and releases it on end (see `addsConditions` below) |
| 8 | Potent Spellcasting | `+WIS` to cleric cantrip damage, read by `getCantripDamageBonus` |
| 17 | Temporal Mastery | Adds *time stop* and *time ravage* to the always-prepared domain list (data-driven, the `"17"` tier) |

Deliberately **not** modelled: Chronological Interference's swap of two
creatures' initiative order, because the sheet does not track other creatures'
initiative. Only the use-spend is implemented.

##### Convention: `addsConditions` on generically-detected toggles

A homebrew feature whose text imposes a condition **on its own owner**
("you are blinded until…") does not need a hand-written entry in
`ACTIVE_STATE_TYPES`. `CharacterSheetState.parseSelfImposedConditions(text)`
extracts the condition from the feature text, the toggle detector attaches it
to the activation info as `addsConditions`, and `addActiveState` applies and
releases it. Only self-directed phrasings match; negations and immunity
clauses ("you are immune to being blinded", "you can't be blinded") are
rejected. Prefer this over adding a bespoke state type.

### ✅ Ranger Conclaves

| Conclave | Status | Key Features |
|----------|--------|--------------|
| **Primal Focus** | ✅ Complete | `predatorMode` / `preyMode` toggle, mode-specific bonuses |

### ✅ Rogue Archetypes

| Archetype | Status | Key Features |
|-----------|--------|--------------|
| **The Belly Dancer** | ✅ Complete | `dancing` toggle state (+CHA AC, min +1; Acrobatics advantage; melee Sneak Attack without advantage; DC 10 CON save on end or gain 1 exhaustion); `hasConcealedWeapons`, `danceEndSaveDc`; gated `tantalizingShivers` + `percussiveStrike` states; Fluid Step Disengage benefit |

#### The Belly Dancer — feature-by-feature

| Lvl | Feature | Mechanical effect on the sheet |
|---|---|---|
| 3 | **Bonus Proficiency** | Performance Expertise (`getSkillProficiency("performance") === 2`); `hasConcealedWeapons` plus a **conditional** Sleight of Hand advantage ("to keep a weapon you are holding hidden"), opt-in per roll like every other conditional modifier |
| 3 | **Dance of the Country** | Bonus-action `dancing` toggle costing 1 of PB/short rest. While active: AC + CHA mod (**minimum +1**), advantage on Dex (Acrobatics), and `sneakAttackWithoutAdvantage` for **melee** attacks. Ends on Incapacitated / Paralyzed / Restrained / donning heavy armor / 1 minute; ending triggers a **DC 10 Constitution** save, failure = 1 exhaustion |
| 9 | **Tantalizing Shivers** | Separate toggle, `requiresStates: ["dancing"]`. Activation rolls a **Charisma (Performance)** contest vs the target's Wisdom (Insight) *before* spending anything; winning grants advantage on attacks for 1 round |
| 13 | **Fluid Step** | `grantsActionBenefit: "disengage"` while Dancing → `hasActionBenefitFromStates("disengage")`. The reciprocal clause (enemies can't Disengage from you) is a rules note only — see **CS-BUG-115** |
| 17 | **Percussive Strike** | Free-action toggle, `requiresStates: ["dancing"]`, DC = `8 + PB + CHA` via `getPercussiveStrikeDc()`, surfaced in the Combat tab; grants advantage on attacks and lasts as long as the Dance |

> **Dance of the Country is a toggle, not a choice.** The homebrew text reads
> "you can start Dancing, and can stop doing so at will" — there is no list of
> dances to pick from. A regression test in
> `test/jest/charactersheet/CharacterSheetBellyDancer.test.js` asserts this
> against the live homebrew JSON so a future "dance selector" is not built on a
> misreading.

> **There is no "Snake Charmer" feature.** An earlier implementation carried a
> `hasSnakeCharmer` calculation and an `acBonus` effect under that name; no such
> feature exists in `homebrew/TravelersGuidetoThelemar.json`. It gated on
> `isStateActive("dancing")` (an *instance*-id lookup, permanently false) and
> duplicated the Dance's own AC bonus. Both are removed and guarded by a
> regression test.

### ✅ Sorcerer Origins

| Origin | Status | Key Features |
|--------|--------|--------------|
| **Heroic Soul** | ✅ Complete | `heroicMomentUses`, `inspireAllyBonus`, `legendaryResistanceUses` |
| **Fiendish Bloodline** | ✅ Complete | `darkVisionFromFiend`, `fiendishResistance`, `demonic/devilishFormDamage` |
| **Sun Bloodline** | ✅ Complete | See the feature-by-feature contract below |

#### Child of the Sun Bloodline — feature-by-feature contract

Two chassis, one implementation. `Ar2` (Arcadia Issue 2) is the 2014 original and
puts the subclass at **level 1**; `TGTT` re-levels it to the 2024 layout at
**level 3** and adds the `Sun Spells` progression. The gate is derived, not
hard-coded per source:

```javascript
const subclassLevel = is2024 ? 3 : 1;          // is2024 === XPHB || TGTT
const hasSunSpellsTable = cls.subclass?.source === "TGTT" || cls.source === "TGTT";
```

Ar2 is **not** vendored into `homebrew/` — support is source-driven, so a
side-loaded Ar2 brew works on the same code path. Jest covers it with a fixture
built from the real Ar2 text.

| Level | Feature | Surfaced where | Mechanical effect |
|---|---|---|---|
| 1 / 3 | **Child of the Sun Bloodline** | Spells tab | `light` cantrip granted by `populateSubclassSpells()`, **outside** the counted picks. The builder's spell pickers now receive it in `knownSpellIds`, so it cannot also be picked manually and eat a choice. |
| 1 / 3 | **Glimpse of the Sun** | Features tab → **Action**, 1 Sorcery Point | `useGlimpseOfTheSunFlare({targets})` spends the point and returns `{dc, saveAbility: "dex", range, condition: "blinded", duration, multiTarget}`. `glimpseBlindSaveDc` resolves from your spell save DC (it was `null` before). Gated at character level 3 per the prose. |
| 1 / 3 | **Summer's Defiant Blood** | Features tab → free action | `armSummersDefiantBlood()` arms a generic `pendingSpellDamageBonus` of +CHA. The next spell damage roll consumes it **at any spell level** and names it in the breakdown. Once per round, released by `applyTurnStartEffects()`; an unspent arm lapses after your next turn. |
| 3 (TGTT only) | **Sun Spells** | Spells tab | `additionalSpells.known` at sorcerer 3/5/7/9 lands as `alwaysPrepared: true` with `sourceFeature: "Child of the Sun Bloodline Spells"`. Removed by `removeSubclassSpells()` on respec / subclass change. |
| 6 | **Sunlit Path** | Speed readout · Resistances · Speed breakdown modal | +15 ft walking speed and `radiant` resistance (both were already live). The overland-travel clause is now rendered too — a secondary total in the speed modal driven by the generic `getTravelPaceBonus()` descriptor. Classified `passive` via `FEATURE_CLASSIFICATION_OVERRIDES`. |
| 14 | **Grasping the Sun** | Features tab → **Reaction** | `useGraspingTheSun({damage, fromMeleeAttack})` returns `{reduction, damageTaken, radiantDamage}`; reduction and retaliation both equal your sorcerer level, clamped at 0. Previously returned `null` from detection and was completely invisible. |
| 18 | **Bright Zenith** | Active-states strip → **Bonus action**, 6 Sorcery Points | An `ACTIVE_STATE_TYPES` toggle lasting 1 minute. Grants blindsight 100 ft, and feeds back into `getFeatureCalculations()` so `glimpseSunRange` becomes 40 and `glimpseBlindMultiTarget` becomes `true`. See [08-toggle-abilities.md](08-toggle-abilities.md#bright-zenith-child-of-the-sun-bloodline-sorcerer-ar2--tgtt-l18). |

Two things this subclass taught the shared machinery, both worth reusing:

**`detectActivatableFeature()`'s early return drops entries-only features.** It
requires a `description`, an `activatable` flag, one of a short list of markers,
or a classification override. Sun Bloodline features carry only `entries`, so
`Summer's Defiant Blood` and `Grasping the Sun` never reached their branches.
Adding a marker fixes that — but it also exposes the subclass's *passive*
features to the generic analyzer, which promoted `Sunlit Path` into a bogus
bonus-action toggle. **A marker and a `FEATURE_CLASSIFICATION_OVERRIDES` entry
for each passive are a pair; adding one without the other trades an invisible
feature for a wrong one.**

**`pendingDamageMaximization` generalised into `pendingSpellDamageBonus`.** Any
"add X to the damage of your next spell" rider can now arm and consume through
the same family (`armPendingSpellDamageBonus` / `consumePendingSpellDamageBonus`
/ `resetPendingSpellDamageBonusCooldowns`) instead of growing a third bespoke
flag. `_getCantripDamageBonus()` was not reusable here because it hard-returns
for `level !== 0`.

### ✅ Warlock Patrons

| Patron | Status | Key Features |
|--------|--------|--------------|
| **The Horror** | ✅ Complete | `devastatingStrikeDamage` (scales by level), `devastatingStrikeAc` (temporary AC during strike), L6: `fearsomePresenceDc`, `feedOnFearHealing` |

### ✅ Rogue Archetypes

| Archetype | Status | Key Features |
|-----------|--------|--------------|
| **Gambler** | ✅ Complete | Published slot table, injected implement weapons, rolled spellcasting, `extraLuckUses`, `masterOfFortuneUses`, d20 fortune interventions |

#### Gambler — feature-by-feature contract

| Level | Feature | Surfaced where | Mechanical effect |
|-------|---------|----------------|-------------------|
| 3 | **Gambler's Tools** | Features tab; Inventory (3 equipped weapons); Combat → Attacks | Grants playing-card + dice-set tool proficiency. Injects **Gambler's Coins** (1d4 piercing, finesse/thrown 60/100), **Gambler's Dice** (1d6 bludgeoning, finesse/thrown 60/200) and **Gambler's Cards** (1d8 slashing, finesse/light/thrown 30/60) as *equipped* inventory so `renderAttacks` auto-generates rollable rows. The coins carry an attack rider — *"Ricochet: ignores half cover"* — rendered as a badge on the attack row and appended to the roll toast. |
| 3 | **Gambler's Folly** | Features tab; toast + Gambling Table modal on every implement cast | Casting through an implement is a bet. Odds scale with the slot: 1st/2nd → 3-in-4 (d4, lose on 4), 3rd → 2-in-3 (d6, lose on 5-6), 4th → 1-in-2 (coin flip). A loss rolls d100 on the 100-row Gambling Table. |
| 3 | **Gambler's Spellcasting** | Features tab; Spells tab (class card + slot rows); cantrip picker in Builder / Level-Up / Quick Build / Features | Cantrips are chosen from the **warlock** list (3, rising to 4 at L10) via ordinary pending spell choices. Slots come from the subclass's *published* table, not generic third-caster math. The Gambler has **no spellcasting ability**: each cast rolls a **Gambling Modifier** (1d6, 2d4 from L13); DC = `8 + PB + Gambling`, attack = `PB + Gambling`. The class card reports `ability: null` / `abilityLabel: "Rolled"` and exposes `saveDcFormula` / `attackBonusFormula` rather than inventing a static number. Prepared spells are re-rolled (2d4, 3d6 from L13) each long rest. |
| 9 | **Extra Luck** | Features tab; **Resources** (PB uses, long rest); post-roll fortune prompt | A real spendable resource. Offered by `getD20InterventionOffers()` after a low d20 on an attack, ability check, skill check or saving throw; applying it re-rolls the die, keeps the better result and rolls on the Gambling Table. |
| 13 | **Versatile Gambler** | Features tab; Spells tab dice display | `gamblerSpellsPreparedDice` → `3d6`, `gamblerModifierDice` → `2d4`. Both feed the live DC / attack formulas. |
| 17 | **Master of Fortune** | Features tab; **Resources** (PB uses, long rest); Gambling Table modal; post-roll fortune prompt | Every Gambling Table roll produces **two** results with a real "choose" UI in the modal. Separately, PB times per day a natural 1 on an attack, check or save can be treated as a natural 20 via the fortune-intervention prompt. |

---

## Generic mechanisms introduced for the Gambler

These were added as *general* sheet capabilities, not Gambler special cases —
other subclasses (including first-party ones) already benefit.

### Data-driven subclass spell-slot tables

`CharacterSheetState.getSubclassSpellSlotRow(cls)` reads
`cls.subclass.subclassTableGroups[].rowsSpellProgression[classLevel - 1]` and,
for a single-class caster, `calculateSpellSlots()` uses that row verbatim
instead of the generic caster math. Any homebrew subclass that publishes its
own progression now gets an exact slot grid for free.

This matters because the Gambler's published grid is **not** `ceil(level/3)`:
at L10-12 the book gives 4 first-level + **2** second-level slots where the
generic formula gives 4/3.

A hard-coded fallback lives in `CharacterSheetState.SUBCLASS_SPELL_SLOT_TABLES`
(keyed `"gambler|tgtt"`) for saves whose stored subclass predates
`subclassTableGroups` persistence.

### Post-roll d20 "fortune intervention" API

```js
state.getD20InterventionOffers({naturalRoll, effectiveRoll, isAdvantage, rollType})
// → [{id, name, kind, description, remaining}]
state.applyD20Intervention(id, {naturalRoll, effectiveRoll})
// → {applied, naturalRoll, effectiveRoll, secondDie?, tableRoll?, remaining}
```

Offer `kind` is `"advantage"` (re-roll, keep the better die) or
`"natOneToTwenty"` (a natural 1 becomes a natural 20). The page layer
(`_pPromptFortuneIntervention`) is wired into `_rollAbilityCheck`,
`_rollSkillCheck`, `_rollSavingThrow` and the combat `_rollAttack` post-hooks,
so any future "you may improve a roll after seeing it" feature only needs to
register an offer.

Prompt spam is bounded: an advantage-style offer is only surfaced when the die
came up at or below `CharacterSheetState.GAMBLER_LUCK_PROMPT_THRESHOLD` (10),
overridable per character with `settings.gamblerLuckPromptThreshold`. The whole
prompt can be disabled with `settings.skipFortuneInterventionPrompt`.

### Attack rider notes

`state.getAttackRiderNotes(attack)` returns
`[{id, icon, label, description}]` for an attack, unioning structured
`sourceItem.attackRiders[]` with feature-derived riders. Rendered as a badge in
`_renderAttackItem` and appended to the dice-toast title in `_rollAttack`. Use
this for any "attacks with this weapon also …" clause that isn't damage.

### Subclass-derived cantrip choices

`getSubclassCantripChoiceSlots()` mints ordinary pending spell choices
(`featureName: "Cantrips Known"`) from a subclass's `cantripProgression`, and
`getSubclassSpellListClass()` resolves which class list they are drawn from via
the subclass's `additionalSpells` (`class=Warlock` for the Gambler). Because
`_ensureSubclassSpellChoices()` is drained by Builder, Level-Up, Quick Build
**and** the Features tab, this surfaces the picker in all four flows with no new
UI. Eldritch Knight and Arcane Trickster had the same gap and are fixed by the
same change.

---

## Combat Methods System

The stamina-based combat system is fully implemented.

### ✅ Core Mechanics

| Feature | Implementation |
|---------|----------------|
| **Stamina Pool** | `staminaPool = 2 × proficiency bonus` |
| **Stamina Recovery** | Full on long rest, half (rounded up) on short rest |
| **Method Costs** | 1-3 stamina per method |
| **Method DC** | `8 + proficiency + STR or DEX` |
| **Stance System** | One active stance at a time, stance speed bonus wired into `getSpeedBonusFromStates()` |

### ✅ Combat Traditions (17 total)

All traditions with 5 degrees of methods each:

| Tradition | Code | Theme |
|-----------|------|-------|
| Adamant Mountain | AM | Defensive, strength |
| Arcane Knight | AK | Magic-martial hybrid |
| Beast Unity | BU | Animal companion |
| Biting Zephyr | BZ | Speed, mobility |
| Comedic Jabs | CJ | Distraction, humor |
| Eldritch Blackguard | EB | Dark magic combat |
| Gallant Heart | GH | Protective, noble |
| Mirror's Glint | MG | Deception, illusion |
| Mist and Shade | MS | Stealth, shadow |
| Rapid Current | RC | Flow, adaptation |
| Razor's Edge | RE | Precision, critical |
| Sanguine Knot | SK | Blood magic |
| Spirited Steed | SS | Mounted combat |
| Tempered Iron | TI | Endurance, resilience |
| Tooth and Claw | TC | Natural weapons |
| Unending Wheel | UW | Momentum, chains |
| Unerring Hawk | UH | Ranged, accuracy |
| Ace Starfighter | AS | Space combat variant |

### ✅ Method Effects Tracked

```javascript
// Example method calculation
calculations.combatMethods = {
    traditions: ["AM", "RC"],
    knownMethods: [...],
    activeStance: "Mountain's Base",
    stanceEffects: {
        acBonus: 2,
        movementPenalty: -10,
    },
    methodDc: 15,
}
```

---

## Battle Tactics

### ✅ All 13 Tactics Implemented

| Tactic | Prerequisite | Effect |
|--------|--------------|--------|
| **Blitz** | L5 Martial | +10 ft movement on turn with attack |
| **Cleaving Strike** | L7 Martial | Hit multiple adjacent enemies |
| **Combat Dash** | L5 Martial | Dash as bonus action |
| **Commander's Strike** | L7 Martial | Ally attacks as reaction |
| **Defensive Stance** | L5 Martial | +2 AC, -10 ft movement |
| **Disarming Strike** | L7 Martial | Force enemy to drop weapon |
| **Distracting Strike** | L5 Martial | Ally gains advantage |
| **Flurry** | L5 Martial | Additional attack at -5 |
| **Grappling Strike** | L5 Martial | Free grapple on hit |
| **Lunging Strike** | L5 Martial | +5 ft reach on attack |
| **Menacing Attack** | L7 Martial | Frighten on hit |
| **Power Attack** | L9 Martial | -5 to hit, +10 damage |
| **Trip Attack** | L5 Martial | Knock prone on hit |

---

## Race Features

### ✅ Implemented

| Race | Feature | Implementation |
|------|---------|----------------|
| **Half-Ogre** | Enraged | `enragedCritRange: 19-20`, `enragedUses`, `enragedDurationRounds: 10`, `enragedExhaustionCost: 1`, `enragedEligible` (HP check) |
| **Gnoll** | Thrill of the Hunt | `thrillMarkDuration: "1 minute"`, `thrillMarkRange: 60`, `thrillMarkUses` |
| **Gnoll** | Rampage | `rampageMoveDistance: 15`, `rampageBiteDamage: "1d6"`, `rampageBiteBonus` |
| **Tiefling (Asmodeus)** | Infernal Luck | `infernalLuckUses` |

### ⚠️ Partial/Narrative

| Race | Feature | Status |
|------|---------|--------|
| **Dendulra** | Bubbling Energy | Stub - requires 4-hour rest tracking |
| **Descathi** | Shadow Affinity | Stub - requires hide condition tracking |

---

## Feats

### ✅ Implemented

| Feat | Implementation |
|------|----------------|
| **Lore Mastery** | `loreMasterySkillBonus`, `loreMasteryFields` (chosen lore skills) |
| **Spellsword Technique** | `spellswordTechniqueAc` (+2 when holding melee weapon + arcane focus) |
| **Whip Master** | `whipMasterReachBonus`, `whipMasterDisarmDc` |
| **Dreamer** | Grants 1 Dreamwalker ability (DW:C or DW:S), tracked in `dreamwalkerAbilities` |
| **Spell Scribing Adept** | Spells-tab "Scribe" picker respects max scribing level (½ Bard/Sorcerer/Warlock level, rounded up); scribe modal offers Pay / Skip cost / Cancel and deducts 50 gp × level from the character's currency on Pay (cross-denomination conversion). |

### ⚠️ Stub Only

| Feat | Notes |
|------|-------|
| _(none currently)_ | |

---

## Metamagic System

The TGTT Sorcerer metamagic supports the full progression and cost model, plus cast-time selection for active metamagics. Runtime automation now covers `Quickened Spell`, `Subtle Spell`, `Bestowed Spell`, `Heightened Spell`, `Seeking Spell`, `Focused Spell`, `Lingering Spell`, `Aimed Spell`, `Overcharged Spell`, and `Vampiric Spell`; `Twinned Spell` and `Bouncing Spell` still need deeper effect automation.

### ✅ Progression

| Level | Known | Source |
|-------|-------|--------|
| 2 | 2 | TGTT/PHB |
| 3 | 3 | TGTT variation |
| 6 | 4 | |
| 10 | 5 | |
| 13 | 6 | |
| 17 | 7 | |

### ✅ Costs & Descriptions

| Metamagic | Cost | Effect |
|-----------|------|--------|
| Careful Spell | 1 | Auto-succeed saves for WIS mod creatures |
| Distant Spell | 1 | Double range / touch → 30 ft |
| Empowered Spell | 1 | Reroll CHA mod damage dice |
| Extended Spell | 1 | Double duration |
| Heightened Spell | 3 | Impose disadvantage on save |
| Quickened Spell | 2 | Bonus action casting |
| Seeking Spell | 2 | Reroll miss, ignore cover |
| Subtle Spell | 1 | No V/S components |
| Transmuted Spell | 1 | Change damage type |
| Twinned Spell | Varies | Target two creatures |
| Aimed Spell | 2 | Add 1d6 to a spell attack roll |
| Bestowed Spell | Varies | Change self-range spell to touch |
| Bouncing Spell | 3 | Bounce on successful save |
| Focused Spell | Varies | Reroll one concentration save die |
| Lingering Spell | Varies | Concentration effects linger briefly after breaking |
| Overcharged Spell | 4 | Maximize spell damage dice |
| Resonant Spell | 2 | Passive: counter/dispel attempts have disadvantage |
| Split Spell | 1 | Passive: split qualifying AoEs between two points |
| Supple Spell | 2 | Passive: resize qualifying AoEs |
| Vampiric Spell | Half spell level | Heal equal to spell damage dealt |
| Warding Spell | 2 | Passive: +1 AC while concentrating |

### Current Automation Status

- Passive metamagic tuning, sorcery-point locking, and history replay are supported.
- Active metamagic cast-time selection, legality checks, and SP spending are supported.
- Automated active effects currently supported: `Quickened Spell`, `Subtle Spell`, `Bestowed Spell`, `Heightened Spell`, `Seeking Spell`, `Focused Spell`, `Lingering Spell`, `Aimed Spell`, `Overcharged Spell`, `Vampiric Spell`.
- Remaining active effects still pending deeper runtime automation: `Twinned Spell`, `Bouncing Spell`.

---

## Conditions

TGTT-specific conditions are auto-registered when Thelemar rules are enabled:

| Condition | Effects |
|-----------|---------|
| **Dazed** | Limited actions |
| **Choked** | Can't speak/breathe |
| **Slowed** | Reduced speed/reactions |
| **Hidden** | TGTT stealth mechanics |
| **Undetected** | Enhanced hidden state |
| **Modified Grappled** | TGTT grapple rules |
| **Modified Restrained** | TGTT restrain rules |
| **Modified Petrified** | TGTT petrify rules |
| **Modified Stunned** | TGTT stun rules |

---

## Divine Favor (Relationships with Deities)

A data-driven adaptation of the official Piety system for Thelemar gods. A
character picks a deity and tracks a **favour** score (0–100) and a **malice**
score (0–100); reaching a favour threshold unlocks that tier's boons, which are
applied automatically. See rules in `homebrew/TravelersGuidetoThelemar.json`
("Relationships with Deities").

### Favour / Malice tiers

| Track | Thresholds |
|-------|-----------|
| **Favour** | Devotee (3) · Votary (10) · Disciple (25) · Apostle (50) · Champion (100) |
| **Malice** | Divine Disfavour (5) · Divine Displeasure (20) · Divine Ire (45) · Divine Fury (75) · Divine Wrath (100) |

Malice tiers are surfaced for display; malice banes are narrative
(DM-adjudicated) in this implementation.

### Data format

Gods live in a new top-level `divineFavor` array in the homebrew (loaded like
`combatMethod` — merged in `_mergeBrewData`, catalog set via
`setDivineFavorCatalog`). The per-god schema is extensible:

```jsonc
{
  "name": "Pan", "source": "TGTT",
  "alignment": "…", "domains": ["…"],   // optional, display-only
  "expectedActs": ["…"],                  // raise favour (guidance)
  "malicedActs": ["…"],                   // raise malice (guidance)
  "tiers": [
    { "favor": 3, "name": "Devotee", "boons": [ <boon>, … ] },
    …
  ]
}
```

Boons use a `type` discriminator (each maps to an existing effect channel, so
the format scales to many gods):

| Boon `type` | Effect | Channel |
|-------------|--------|---------|
| `limitedCastSpell` | Cast a spell `max(1, abilityMod)` / long rest, fixed spellcasting ability, optionally without material components | innate spell (`addInnateSpell`, `recharge:"long"`) |
| `grantedSpell` | Cast a spell N/long rest (default 1) | innate spell |
| `checkAdvantage` | Advantage on a skill check under a condition | conditional named modifier (`skill:advantage:<skill>`, opt-in) |
| `abilityScoreBoost` | +N to a chosen score **and** +N to its maximum | `customModifiers.abilityScores` + `abilityScoreMaxIncrease` |
| `narrative` | Display-only active/narrative ability | none |

### Effect application

`applyDivineFavorEffects()` (state) is **imperative and idempotent**: it strips
every prior divine-favor contribution (named modifiers tagged `_divineFavor`,
reverses the `_applied` ability-score ledger, removes innate spells whose
`sourceFeature` starts `"Divine Favor:"`, and removes resources tagged
`_divineFavor`), then re-applies the active boons — ability boosts first, so
limited-cast use counts reflect the boosted modifier. Spent uses are preserved
across re-application (keyed by spell uid). The controller re-runs it after load
(`_reconcileClassFeatures`), once the god catalog is available.

Each `limitedCastSpell`/`grantedSpell` boon mints **both** an innate spell (Spells
tab) **and** a tracked resource named `Divine Favor: <Spell>` (`_divineFavor: true`)
so it also surfaces in the Overview **Resources** panel and the Combat **Combat
Resources** panel (both read `getGenericPoolResources()`). The two are the same
logical tracker, cross-linked via `resource.linkedInnateSpellId` /
`innateSpell.linkedResourceId`: `useInnateSpell()` (Spells-tab cast) mirrors onto the
resource and `setResourceCurrent()` (Resources/Combat pips) mirrors back onto the
innate spell, so spend/restore stays in lockstep with no parallel counter. On a long
rest both `recoverResources("long")` and `restoreInnateSpells("long")` recharge them.

### UI

Gated behind `enableTgtt` (+ a loaded god catalog). A **Features-tab** panel
(`#charsheet-divine-favor`) offers a deity picker, favour/malice inputs, the
current tier display, devotion/transgression guidance, and the active boons
(limited-cast spells surface as Cast/restore rows; `abilityScoreBoost` shows a
score chooser). A compact **Overview** readout (`#charsheet-divine-favor-overview`)
shows the worshipped god + favour tier. Granted spells also appear in the Spells
tab as innate spells, and limited/granted casts appear as tracked pools in the
Resources and Combat Resources panels. `_onDivineFavorChanged` (features) re-renders
the spell, ability, Resources, and Combat panels so deity/favour/boon edits update
every affected tab immediately.

### Seeded gods

- **Pan** — full seed: Devotee (Animal Friendship limited-cast + Persuasion-vs-animals
  advantage), Votary (Conjure Animals 1/long-rest), Disciple (nature-sense
  narrative), Apostle (+2 WIS/CHA & +2 to its max).
- **Zeus** — full seed: Devotee (Command limited-cast + Insight-vs-oaths
  advantage), Votary (Call Lightning 1/long-rest), Disciple (Aegis of Olympus
  narrative), Apostle (+2 STR/CHA & +2 to its max). Domains: Tempest, Sky,
  Order, Kingship, Hospitality.

Additional gods can be added purely as data (no code changes).

---

## Celtic / Demon Door Artifacts

Artifact and legendary items from the Celtic/Demon Door set live in
`homebrew/TravelersGuidetoThelemar.json` (`source: TGTT`). Passive that the sheet can
automate uses standard item fields plus the shared catalog `effects[]` pipeline
(same as custom items):

| Item | Structured automation on the sheet |
|------|-------------------------------------|
| **Gae Bolg** | `+4` weapon; truesight 60; initiative + PB; `conditionImmune: surprised`; charges 1/dawn **Enemy-Blinding Radiance**; combat notes for blaze |
| **Spear of Lugh** | `+4` weapon; `bonusDamageDice` **4d12 radiant** auto on hit; ally attack/save advantage combat effect; battle-cannot-be-lost notes |
| **Sword of Nauda** | `+4` weapon; **3d10 radiant** on hit; Flawless Guard / mark notes |
| **Spears of Morrigan** | `+3` weapon pair; inevitable-hit / head rider notes |
| **Trident of Mac Lir** | `+3` weapon; Drink-the-Sea max-HP drain note |
| **Retaliator, Sword of Mac Lir** | `+3` weapon; Final Retaliation / Answer the Blow notes |
| **Wooden Mallet of Silvanus** | `+3` weapon; charges 1/dawn **Worldroot Blow**; structure damage notes |
| **Staff of Brigit** | fire-ignition combat notes |
| **Staff of Dagda** | charges + recharge dice; Circle of Death / Raise Dead; fate-end notes |
| **Rod of Math** | charges + Control Water will; Dissolve into Water note |
| **Necklace of Goibhnie** | +3 AC, +2 all saves, +3 spell attack/DC; save adv vs magic; `resistance:spell`; enemy spell-attack disadv; `spellImmunitySlots` (5, swap 1 on SR); charges 1/dawn **Stone-Caught Magic** |
| **Ring of Human Influence** | CHA set 22 (+ max); conditional CHA adv vs humanoids; charges 1/dawn **Command Allegiance** |
| **Ring of Greater Regeneration** | `regeneration: 1` HP/turn (turn-start heal); body-part/death notes |
| **Silver Hand of Nauda** | STR set 30 (+ max); `+4` force fist; charges 1/dawn **Dancing Hand** |
| **Lia Fail** | CHA set 30 (+ max); charges 3/dawn **Royal Command** |
| **Torc of the Gods** | Polymorph / Shapechange at will; form-retention notes |
| **Cauldron of Dagda** | Endless Provision / Heroes' Feast notes |
| **Armor of Brigit** | AC/resists; Furnace aura + Melt the Unworthy notes |
| **Plate of Silvanus** | AC/resists; `regeneration: 20` while on natural ground (turn-start + combat badge); Wild Reclaims note |
| **Fetters of Oghma** | bind true-name / anti-teleport notes |
| **Rite of the Wild Hunt** | charge **Name the Quarry** (special/full moon); hunt notes |

**Catalog plumbing:** adding an item from the picker copies `effects[]`, charges,
`spellImmunitySlots`, `bonusDamageDice`/`damageRiders`, `regeneration`, and
`conditionImmune`. Missing or partial catalog fields are rehydrated onto inventory
rows on every character render (`syncItemDerivedState` → `_rehydrateInventoryItemEffects`),
not only at catalog init — so older saves pick up Gae Bolg initiative (+ PB) / Necklace
defenses / Spear of Lugh riders without re-adding the item. Rehydration also merges
missing effect types/flags into a partial `effects[]` list.

**Generic item combat / heal plumbing:**
- `combat:disadvantage:*Against` / `combat:advantage:*` → Combat → Effects (and Magic Item Defenses)
- `combat:note` → short-named badges with full text in the tooltip
- `resistance:spell` → **Spell damage** resistance
- `bonusDamageDice` (+ type) or `damageRiders[]` → automatic extra damage on weapon hits (crit-doubled)
- `regeneration` → combat badge + `getTurnStartEffects` / `applyTurnStartEffects` heal while HP ≥ 1
- `spellImmunitySlots` + picker; short/long rest toasts for swap/rechoose
- Inventory rows show extra damage, regen, charges, and spellward counts

Still mostly prose/manual (complex actives beyond charges + notes): Fetters prison
bookkeeping, full Wild Hunt resolution, Sword Flawless Guard miss-counter, Trident % max
HP necrotic math, auto-crit death riders, vampiric ring mode toggle, shapechange form
selection UI.

---

## Deferred / Not Yet Implemented


### Low Priority - Narrative Features

These features have minimal mechanical benefit and are tracked as stubs:

| Feature | Reason |
|---------|--------|
| **Bubbling Energy** (Dendulra) | Requires 4-hour rest interval tracking - narrative flavor |
| **Shadow Affinity** (Descathi) | Requires persistent hide state tracking - mainly narrative |

### System-Level Requirements

These would require broader system changes:

| Feature | Required System |
|---------|-----------------|
| Mark active state tracking | Global mark/concentration system |
| Spell rarity enforcement | Spell selection filtering in builder |
| Combat method chaining | Real-time combat tracker integration |
| Dream travel tracking | Dreamtime session management |

---

## Testing Coverage

### Test Files

- `CharacterSheetTGTT.test.js` — 737 tests (core TGTT systems)
- `CharacterSheetCombatMethodsSurvey.test.js` — 81 tests (Phase D: tradition parsing, stance integration, subclass tradition grants, edge cases, degree progression, DC calculation, stamina pool)
- `CharacterSheetRumorSpell.test.js` — Rumor spell (level/school/components/duration, class availability, `rarity:rare`/`legality:illegal-II` tags, higher-level durations)
- `CharacterSheetDivineFavor.test.js` — Divine Favor subsystem (Pan load, favour/malice tier computation, boon grants at favour 3/10/25/50, limited/granted casts, conditional advantage, Apostle +2 score & +2 max, save/load round-trip, apply/clear idempotency, and Bug 4: limited/granted casts minting tracked resources cross-linked to their innate spell — spend/restore sync across Spells/Resources/Combat, resource idempotency, and a real-character (Lorian, Pan favour 100) load check)
- `CharacterSheetItemEffects.test.js` — TGTT Celtic artifact coverage (Gae Bolg init/truesight/surprised, Necklace spellward/resist/combat disadv, Spear/Sword damage riders, regen turn-start, combat notes, Ring CHA 22, Silver Hand STR 30, catalog field copy + rehydration)

### Test Categories

| Category | Tests |
|----------|-------|
| Variant Rules | ~50 |
| Dreamwalker Class | ~120 |
| Dreamwalker Abilities | ~80 |
| Combat Methods | ~150 + 81 (survey) |
| Battle Tactics | ~80 |
| Subclasses | ~200 |
| Races | ~40 |
| Feats | ~17 |

### Running Tests

```bash
# All TGTT tests
NODE_OPTIONS='--experimental-vm-modules' npx jest CharacterSheetTGTT --no-coverage

# Specific category
NODE_OPTIONS='--experimental-vm-modules' npx jest CharacterSheetTGTT --no-coverage \
  --testNamePattern='Dreamwalker'
```

---

## Contributing TGTT Features

### Adding a New Subclass

1. Find the class section in `getFeatureCalculations()` in `charactersheet-state.js`
2. Add a case for the subclass name (case-insensitive)
3. Implement level-gated calculations
4. Add tests in `CharacterSheetTGTT.test.js`

```javascript
case "New Subclass":
case "new subclass": {
    // Level 1 feature
    calculations.hasSubclassFeature = true;
    
    // Level 6 feature
    if (level >= 6) {
        calculations.featureBonus = this.getAbilityMod("cha");
    }
    
    // Level 14 feature
    if (level >= 14) {
        calculations.featureDamage = `${Math.ceil(level / 2)}d6`;
    }
    break;
}
```

### Adding a Race Feature

Race features go in the `TGTT RACE FEATURES` section:

```javascript
// Check race name pattern
if (raceName?.toLowerCase()?.includes("newrace") || 
    fullRaceName?.toLowerCase()?.includes("newrace")) {
    calculations.hasRaceFeature = true;
    calculations.raceFeatureUses = Math.max(1, this.getAbilityMod("con"));
}
```

---

## Version History

| Date | Changes |
|------|---------|
| 2024-02 | Initial TGTT support - variant rules |
| 2024-06 | Combat Methods system |
| 2024-08 | Battle Tactics, Dreamwalker |
| 2024-10 | Subclass audit and fixes |
| 2024-02-13 | Race features, Sun Bloodline L6/14/18, Horror fixes |

---

## Related Documentation

- [Feature Calculations](./05-feature-calculations.md) - How getFeatureCalculations() works
- [Toggle Abilities](./08-toggle-abilities.md) - Combat stances and modes
- [Combat System](./06-combat-system.md) - Stamina and methods
- [Testing Strategy](./09-testing-strategy.md) - Test patterns
- [Item Materials](./21-item-materials.md) - The 72 Thelemar `itemMaterial` entities and the read-time projection

---

## Lore Skills

TGTT variant rule: characters may have **lore skills** — narrow, character-defined knowledge skills (e.g. "Heraldry of the Northern Kingdoms", "Drow Politics"). Most Thelemar characters start with 2–3 from their background.

### Mechanics

- **Flat per-skill bonus** plus proficiency bonus on the roll. No ability modifier, no separate scaling.
- Minimum bonus is **+0** (PB is always added on top by the roll handler).
- Players add / remove lore skills freely via the **"Add Lore Skill"** button in the Skills tab.

### State API

```javascript
_data.loreSkills = [
    {name: "Heraldry of the Northern Kingdoms", bonus: 0},
    {name: "Drow Politics", bonus: 2},
];
```

| Method | Purpose |
|---|---|
| `getLoreSkills()` | Returns the array |
| `setLoreSkillBonus(name, bonus)` | Upsert; bonus floored at 0 |
| `removeLoreSkill(name)` | Delete by name |

### UI

Rendered by `_renderLoreSkillsSection()` in `charactersheet.js` (~L2849), positioned beneath the main Skills table. Each row exposes −/+ buttons (bonus increment) and an × delete handle. Skills with `isLoreSkill: true` are filtered out of the main table by the standard renderer (charactersheet.js L2754–2755).

Non-TGTT characters never see the section — it's gated by the standard TGTT settings flag.
