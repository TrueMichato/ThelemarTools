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
| **Divine Favor** | 4 gods (Pan, Zeus, Horus, Thor) seeded | Extensible — more gods are data-only | ✅ |
| **Item Materials** | 128/128 entities with core projection, Magic Capacity, draconic resonance, Ioun, durability, and degradation support | No tracked implementation gaps | ✅ |
| **Armor Upgrades** | Source-qualified TGTT descriptors, persisted choices, equipment-gated effects | Narrative upgrades remain reference-only | ✅ |
| **Gemstone Empowerment** | 39/39 descriptors; host-scoped resources, standard passives, item powers, typed riders, Chalice storage | Narrative/world-state outcomes remain DM-adjudicated | ✅ |

**Total TGTT Tests**: 737 passing

### EFA Armorer level-3 armor models

The EFA Armorer is source-qualified as `Artificer|EFA` plus `Armorer|EFA`.
TCE or mixed-source collisions never activate these mechanics. The chosen
Dreadnaught, Guardian, or Infiltrator model remains in structured feature-choice
state, while the active worn Arcane Armor remains bound to its inventory wrapper
ID. Generated model weapons use stable `_efaArmorerWeaponId` identities, so
renaming or customizing a row does not break its attacks and a same-named weapon
cannot impersonate it.

- **Dreadnaught:** Force Demolisher offers a structured push/pull result only
  after an eligible hit against a smaller creature. Giant Stature is a real
  Bonus Action, lasts 1 minute, grants +5-foot reach, becomes Large when room
  allows, has Intelligence-modifier uses (minimum 1), and recharges only on a
  Long Rest.
- **Guardian:** Thunder Pulse records an owner-tagged target effect until the
  start of the Armorer's next turn. Defensive Field is an unlimited,
  Bloodied-only Bonus Action granting temporary HP equal to EFA Artificer level;
  cleanup removes only temp HP still owned by that feature.
- **Infiltrator:** Lightning Launcher can add `1d6` Lightning damage once on
  each owner turn. Its gate uses the shared exact turn-receipt API rather than a
  model-specific counter or Combat's older round map.

Model powers use the existing armor item-power and Combat surfaces. Doffing,
model/source loss, death, respec, rest, combat reset, save/load, and migration
all reconcile through the same binding/resource/active-state/target-effect
paths. The three model child entities are suppressed from generic activation so
their prose cannot create duplicate inert custom toggles.

At EFA Armorer level 9+, Improved Arsenal adds +1 attack and +1 damage only to
the active generated model weapon. The bonus follows `_efaArmorerWeaponId`,
composes with player item/custom bonuses, and moves with the canonical model
without rewriting the generated row or its wrapper identity.

### Gambler Rogue lifecycle

The TGTT Gambler is source-qualified as `Rogue|TGTT` plus
`Gambler|TGTT`; disabling TGTT or changing either source removes Gambler-only
spellcasting, resources, synthesized implements, pending receipts, and
table-owned effects. Gambling Table self effects use the shared condition,
named-modifier, and active-state expiry paths. Radius effects remain explicit
`area`/manual outcomes, and manual outcomes may be persisted as sticky notes.

---

## Armor Upgrades

Armor-upgrade mechanics resolve by exact `name|source` through the shared
item-upgrade registry. Legacy source-less/TCAH snapshots remain compatible, but
TGTT entities such as `Form Fitted|TGTT` and
`Specifically Tempered|TGTT` no longer depend on display-name-only matching.

- **Form Fitted** contributes its +3 Acrobatics modifier through the normal
  named-modifier pipeline. It appears in the skill breakdown and roll result
  only while the host armor is equipped, and disappears when the upgrade is
  removed.
- **Specifically Tempered** requires a fire, cold, lightning, or thunder choice
  before any gold is spent. The applied-upgrade snapshot persists that choice,
  exposes it for later replacement, and grants only the selected resistance
  while the host armor is active.

Upgrade choice data lives on the inventory item's `appliedUpgrades[]` entry, so
save/load, removal, and choice changes all use the same state-owned lifecycle.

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
| **Exhaustion** | `exhaustionRules: "thelemar"` | -1 to all d20 rolls and DCs per level, max 10 before death (vs 6 in standard, -2/-4/etc in 2024). **Speed is unaffected** in Thelemar rules. See [Exhaustion contract](#exhaustion-contract-phase-1-doctrine) below. |
| **Carry Weight** | `thelemar_carryWeight` | passive Might × 10 instead of STR × 15 |
| **Linguistics Bonus** | `thelemar_linguisticsBonus` | +1 Linguistics per known language except Common |
| **Jumping** | `thelemar_jumping` | Modified high/long jump formulas |
| **Critical Rolls** | `thelemar_criticalRolls` | Nat 1 auto-fails, nat 20 auto-succeeds (all checks) |
| **ASI + Feat** | `thelemar_asiFeat` | At **character level 4** (not class level 4), the level-up grants BOTH an ASI and a feat. Fires exactly once per character, on the level-up that brings the total character level to 4 — regardless of which class is being leveled. |
| **Item Utilization** | `thelemar_itemUtilization` | CON-based limits on consumable items |
| **Spell Rarity/Legality** | `thelemar_spellRarity` | Applies Thelemar spell rarity tags and legality rules |
| **Official Ioun Bond Parity** | `enableTgtt` | Additively extends the Moorchlyne 7-day, accelerated, slot-free bond rules to all recognized official Ioun Stones. Disabling TGTT restores RAW official attunement but never removes intrinsic bond rules from Moorchlyne stones. |

TGTT Monk borrows its 2024 ASI feature references from `Monk|XPHB`: class
levels 4, 8, 12, and 16 offer the improvement choice in Level Up, Quick Build,
and Respec. Its declared level-19 Epic Boon progression remains a feat-only
choice. The optional Thelemar ASI **plus** feat rule still applies only at
character level 4; it does not add a second feat at later Monk levels.

### Settings Location

```javascript
// In CharacterSheetState defaults
settings: {
    exhaustionRules: "thelemar",
    prioritySources: ["TGTT"],
    enableTgtt: true,
    thelemar_carryWeight: true,
    thelemar_jumping: true,
    thelemar_linguisticsBonus: true,
    thelemar_criticalRolls: true,
    thelemar_asiFeat: true,
    thelemar_itemUtilization: true,
    thelemar_spellRarity: true,
}
```

### Spell rarity display authority

When `thelemar_spellRarity` is enabled, cards, picker rows and sheet hovers use
the site's `TgttFilter.computeSpellMetadata()` rules. Exact trimmed,
case-insensitive `name|source` matches resolve against the full loaded spell
catalog, even when that source is excluded from picker choices. Saved rarity
and legality tags cannot override a resolved catalog spell.

This is a nonmutating display projection: spell IDs, preparation, uses and
unrelated tags remain unchanged. An unresolved source-qualified identity uses
the supplied spell's metadata rather than another source's same-name spell.
Disabling the setting leaves incoming metadata tags untouched; it does not
rewrite saves or promise to hide existing badges. Site headers keep rarity and
legality separate from school and ritual text.

### Exhaustion contract (Phase 1 doctrine)

The single source of truth across **all** rule sets:

| Surface | Reduced by exhaustion? | Where applied |
|---|---|---|
| d20 bonuses at **display** (saves, skills, init, attack, spell-attack) | ❌ No | Display methods return the pure modifier; the parenthetical "effective" mod injects the penalty at render time only (see [dual-mod display](#canonical-vs-effective-modifier-display) below) |
| d20 totals at **roll** time | ✅ Yes (once) | Roll handlers call `state._getExhaustionD20Penalty()` exactly once on each d20 total |
| Spell save DCs / feature DCs | ✅ Yes (Thelemar only) | DC getters subtract `state._getExhaustionDcPenalty()` directly; the value is consumed as-is by render and by the cast-time DC recompute |
| Speed | ❌ Thelemar / ❌ 2014 / ✅ 2024 (-5ft/level) | `getSpeedBreakdown` subtracts only when `exhaustionRules === "2024"` |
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

Lore rows use this same dual display. Their intrinsic contribution is
proficiency plus the stored flat Lore bonus, without an ability modifier; Page
reads `getSkillBreakdown()` for the intrinsic/effective numbers and tooltip.
Temporary exhaustion or other roll modifiers are not written back into the
editable Lore bonus. The passive column uses `getPassiveScore()`, including
passive-specific bonuses and advantage/disadvantage adjustments, rather than
adding 10 to either displayed modifier.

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

### Barbarian Specialties — permanent skill bonuses

Three Barbarian Specialties grant permanent bonuses equal to proficiency bonus:

| Specialty | Modifier targets | Scope |
|---|---|---|
| **Marathoner** | `skill:endurance` | Always on; its forced-march reroll is a separate action |
| **Lead the Pack** | `skill:athletics`, `skill:acrobatics` | Always on; its separate group-check result-sharing rider remains DM/player operated |
| **Unyielding Might** | `skill:might` | Always on; never Athletics |

TGTT defines **Might** as the Strength skill for raw-strength feats such as
breaking, bending, lifting, dragging, carrying, and forcing objects. Grapple and
shove are not part of the Might skill definition.
Marathoner instead boosts **Endurance (TGTT)** checks by the Barbarian's
proficiency bonus; it grants no bonus to Athletics, Acrobatics, or Might. Old
TGTT Barbarian Agile Sprinter choices migrate to Marathoner on load, including
stored feature picks and level-history replay, without adding another specialty.

With Marathoner selected, the **Forced March** button appears below Saving Throws.
Enter the DM's forced-march save DC, then roll the Constitution save there:
ordinary Constitution saves do not qualify. After an actual failure, the sheet
offers a reroll for **one available Hit Die** (pick the die type if multiclassed).
The reroll uses the original DC, save modifiers, situational choices, and rolled
bonus dice; it does not heal and has no daily limit beyond remaining Hit Dice.
Unconditional Constitution-save bonuses are counted once, as on an ordinary
save; opted-in situational bonuses remain in effect on both forced-march rolls.
Declining the reroll spends no die. The **final** failed result, including a
declined reroll, adds one exhaustion; a successful final result adds none.
The result reports both totals, the DC, die spent, and remaining dice.

These modifiers are prose-parsed from the explicit shape “gain a bonus to
<skill> checks. The bonus equals your proficiency bonus.” Keep that wording and
the `{@skill ...}` tags when editing the source data. The Barbarian Specialty
corpus test pins both raw-tagged and rendered-text parsing for every option in
the L1 pool. In the actual Builder, Level Up, and Quick Build selection paths,
class-feature modifiers must carry `sourceType: "classFeature"` so they can be
cleared and rebuilt on level changes or load. Saves with older feature-owned
skill modifiers are repaired against the current TGTT definitions on load and
again when the brew catalog is registered after an initial page load;
unattributed/manual modifiers are never repurposed.

### Illrigger (TGTT-IllR) and Hellspeaker

The TGTT Illrigger is a `_copy` of *The Illrigger Revised*. Seals, Interdict
boons, Infernal Conduit, Forked Tongue, Lies and the Hellspeaker's Moloch
features are tracked on the Combat tab's Interdiction panel and Features tab.

- **Invoke Hell (TGTT)** regains one use on a short rest and all uses on a long
  rest (`resource.shortRestRecovery = 1`). The upstream single-use Invoke Hell
  still refills on a short rest. Older saves are repaired on load.
- **Moloch's Interdiction** grants Red Cant, Slippery Ploy and Incontrovertible
  for free. Level Up, Quick Build and the progression picker hide them from a
  Hellspeaker's counted boon picks (`filterOptionalFeaturesForProgressionSource`
  takes an optional `{subclass}`). A save that already picked one is flagged
  "Duplicate pick — replace on level-up" (`getRedundantInterdictBoonPicks()`).
- **Forked Tongue** owes 2 languages at 1st level, +1 from Moloch's Blessing and
  +1 at 9th level. The feature summary shows "X of Y chosen — choose N more"
  (`getForkedTongueMissingCount()`), and *Use Forked Tongue* opens a learn flow
  for the missing ones before offering the once-per-long-rest swap.
- **Soul's Doom**: the Place Seal dialog offers a bonus-action Soul's Doom mark.
  Marked placements show a badge, survive Move Seals, and add +PB once to each
  burn. Damage from other sources still needs the player to add it.
- **Superior Interdict**: `burnSeals()` reports `ignoresResistance`, and the burn
  toast says so. The DM applies the bypass to the target.
- **Dis's Onslaught**: placing a seal reminds the player about the extra weapon
  attack; the attack itself is rolled normally.
- In combat, the panel's Place Seal respects the once-per-turn limit and asks
  for confirmation before placing a second seal in the same round.
- Legacy parsed "Hellish Avenger" conditional damage rows are removed on load;
  the 2d8 fire rider comes from the feature calculation only.

DM-adjudicated: Turncoat, Honey-Sweet Blades, Charm Enemy and Quid Pro Quo
outcomes, Let's Make a Deal's ally effect, the Intransigent aura, Blood Price
(spend the Hit Die manually), Suggestive Words, and the seals' 1-minute
duration. Lies matches its weapon by name; the chosen melee weapon type is not
checked against the attack's item.

---

## Subclasses

### ✅ Barbarian

| Subclass | Status | Key Features |
|----------|--------|--------------|
| **Path of the Chained Fury** | ✅ Complete | persistent generated Spectral Chains item, reminder-first `attackOnHitOptions`, optional `chainedFuryTargetTracking`, `chainDamageDie`, `chainRange`, `chainCount`, finalized `chainGrappleDc`, `chainImprisonmentSaveDc`, `chainRecurringDamage`, `chainGrappleSizeBonus`, `grappleSizeUnlimited`, `grantedAttacks`, `attackActionAllowances` |

#### Path of the Chained Fury — mechanical surface

The chains are a **rage-gated sub-state**, not an always-on grant. `manifestChains`
(`ACTIVE_STATE_TYPES`) declares `requiresStates: ["rage"]`, so it cannot be
activated outside Rage, and `deactivateState("rage")` cascades it off — which is
exactly the RAW "they vanish when your rage ends". It inherits Rage's
`breaksConcentration` and `exclusiveWith` without restating either. The player
chooses to manifest (or not) when activating Rage through Overview, Combat,
or Play Mode; that choice is part of Rage's one Bonus Action and use, not an
independent activation. Cancel makes no change, and loaded non-manifested
Rages remain non-manifested.

| Level | Feature | Implementation |
|---|---|---|
| 3 | Manifest Chains | Rage-time optional `manifestChains` state; one equipped generated Spectral Chains inventory weapon with stable feature provenance; an item-backed `grantedAttacks` descriptor (finesse, force, `requiresState: "manifestChains"`) that appears in Combat with a `✨ Feature` badge; `attackOnHitOptions` `chains-grapple` / `chains-shove`; grapple size +1 |
| 6 | Chain Imprisonment | `countsAsMagical` on the chains (renders a `✧ Magical` badge); `chains-restrain` on-hit rider with a STR save at `8 + PB + CON` and recurring damage equal to current Barbarian level |
| 10 | Chain Control | grapple size bonus → +2; `chains-control-shove` on-hit rider |
| 14 | Unchained Fury | `chainCount` 2 → 4; `attackActionAllowances` entry (3 attacks with the chains per Attack action); `grappleSizeUnlimited` (no size cap) |

Chain Imprisonment's restrain choice is part of a successful chain grapple:
resolve the separate Strength save there, with no extra action or bonus action.
It is a rider, never an independent persistent toggle. Old saved `custom`
states tied to this exact TGTT subclass feature are discarded on load without
touching another feature's state.

Target bookkeeping is optional and defaults off. With it off, all attacks and
riders still work and present concise rules reminders. With it on, only a
creature name plus explicit save outcomes are collected; successful grapples
occupy the authored two/four chain capacity and render as compact condition
rows. The UI does not manage target size, distance, movement, escape rolls, or
map positions.

`chainGrappleDc` is finalized after the generic Combat Method DC calculation,
so a higher spell save DC granted by Hexblade or Bladesinger is used correctly.
Chain Imprisonment remains separate at `8 + PB + CON`, and its recurring force
damage remains equal to Barbarian level.

Damage die and range are read from the subclass's **`subclassTableGroups`** via
`CharacterSheetClassUtils.getSubclassTableDice` / `getSubclassTableNumber`, never
hardcoded — 1d8/1d10/1d12/2d6 and 15/20/25/30 ft. A hardcoded fallback exists only
because `addClass` stores lean `{name, source}` subclass refs, so the table is
often absent at calculation time.

The generated item stores the current base damage, reach, and magical status.
Reconciliation updates untouched generated values as the Barbarian levels while
preserving player edits, materials, upgrades, bonuses, notes, equipment state,
and the inventory wrapper ID. The attack resolves from the live item, so these
changes automatically flow into Combat. Legacy canonical rows are adopted by a
strict mechanical signature once; normal ownership uses the stable generated ID
rather than the editable display name.

**Reach:** the inventory weapon carries an absolute item-specific reach, not a
global reach effect — a global one would wrongly extend the character's
greataxe too. Its authored progression is 15/20/25/30 ft. at Barbarian levels
3/6/10/14. `getAttackRangeProjection()` adds a separate character-wide reach
boon to that value (for example, 30 + 10 = 40 ft.) without copying the chain
reach onto unrelated weapons. Thrown uses return no melee reach, and
`onYourTurn` reach is omitted off-turn.

**Attack and critical projection:** the generated attack reads the live item
through `buildAutoAttackFromWeapon()`. Weapon magic, Masterwork, Sharpened, and
material effects remain intrinsic to that item; equipment such as a seated Ioun
Stone is added separately by `getAttackBonusBreakdown()`. Reconciliation across
Rage and level changes preserves the generated item ID, material, upgrades, and
Ioun relationships. Critical thresholds are attack-specific: Sharpened and an
Obsidian striking surface produce 18–20 on the chains, and Perfect Edge can
expand that to its 17–20 floor without changing an unrelated weapon's item
threshold.

**On-hit riders are never auto-applied.** They surface through the generic
`featureOnHitOptions` post-attack hook, then use the persisted target/effect
model to resolve the chosen grapple, shove, restrain, or reposition result.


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
| 6 | **Gifted Acrobat** | Climbing speed equal to walking speed (`speed:climb` `equalToWalk`), plus generic action/movement overrides for bonus-action grapple escapes and standing from prone for 10 ft; the Combat tab surfaces both |
| 6 | **Unparalleled Skill** | Expertise (doubled proficiency) in one chosen skill; the choice is prompted and applied |
| 14 | **Jester's Privilege** | 1 use / **long** rest. The Bardic Inspiration rider picker spends one Inspiration plus the feature's own use atomically. Its DC is a **rolled** value — `activationInfo.rolledSaveDc` rolls Performance at activation and reports "DC = result" rather than substituting a static DC |

**The 13 Jester's Acts.** Limited and triggered Acts have a **Use** control in
the Features area; durational Acts have **Activate/End** controls in the shared
Active States panel. Detection is **data-driven**
(`_buildJesterActActivationInfo` reads each act's own prose), so a homebrewer
adding a 14th act inherits the same runtime contracts rather than needing a
name-specific handler.

| Act | Action | BI cost | Mechanics |
|---|---|---|---|
| Pantomime | action | 0 | Reports the 30-ft WIS save and charmed outcome |
| Prankster | action | 0 | Reports the 30-ft WIS save and dazed outcome |
| Trickster's Disengagement | bonus | 0 | Stores a rest-of-turn Disengage override for up to five creatures |
| Tumbler | bonus | 0 | Stores the rest-of-turn hostile-space movement permission |
| Dazzling Disguise | special | 0 | One-hour state; Deception advantage applies only while active |
| Jester's Juggle | bonus | 0 | Reports the 30-ft hostile-creature WIS save and advantage-on-target outcome |
| Fool's Folly | BI rider | **1 total** | Uses the shared Bardic Inspiration transaction; reports the 60-ft INT save and incapacitated outcome |
| Laughing Lunge | attack | **1** | Arms advantage and `1d6` psychic damage for the next attack, then consumes once |
| Jester's Jaunt | special | **1** | Casts *mirror image* through the generic resource-cast pipeline |
| Ridiculous Ruse | special | **1** | Casts concentration *silent image* through the generic resource-cast pipeline |
| Jester's Agility | reaction | **1** | Timed active state; AC increases by proficiency bonus |
| Witty Wordplay | BI rider | **1 total** | Uses the shared Bardic Inspiration transaction and reports the 60-ft next-attack disadvantage rider |
| Jester's Jest | bonus | 0 | Reports the WIS save and loss-of-reactions outcome |

Runtime states persist their duration plus attack/action/movement descriptors.
Loading an older save backfills missing descriptors from the stored feature
without duplicating the state or altering already-persisted values.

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
| **Time** | ✅ Complete | See [Time Domain](#time-domain-full-surface) below — domain spells, turn-order swap, external-roll reaction, temporal-vision state, cantrip damage, and age handling are all player-operable mechanics |

#### Time Domain — full surface

Audited feature-by-feature against `homebrew/TravelersGuidetoThelemar.json`.
Note the domain-spell tiers are keyed **3 / 5 / 7 / 9** (TGTT clerics get their
domain at L3, not L1) plus a **17** tier added for Temporal Mastery.

| Level | Feature | Mechanical implementation |
|---|---|---|
| 3 | Time Domain | Wrapper; pulls in the three L3 features via `refSubclassFeature` |
| 3 | Chronological Interference | Bonus-action limited-use ability on a PB-scaled pool (2/3/3/6 at L3/5/8/17). The Combat tab's lightweight Turn Order roster selects two distinct creatures that have not acted, previews the result, and swaps their stored positions and initiative values only on confirmation |
| 3 | Right on Time | One dynamic `+WIS` initiative modifier, read consistently by `getInitiative()` and modifier breakdowns; legacy duplicate numeric rows are removed on load |
| 3 | Time Domain Spells | `additionalSpells.prepared` → always-prepared Cleric spells, preserving the canonical PHB/EGW sources and locked against unpreparing |
| 3 | CD: Temporal Manipulation | Reaction modal requiring a target plus Advantage/Disadvantage; confirmation spends one shared Channel Divinity use and records the external result without creating a self modifier or active state |
| 6 | Eyes of the Future Past | Curated bonus-action state on a `max(1, wisMod)` pool. Activation chooses Past/Future at one hour; each later round offers Hold/Advance; the state tracks its 10-round duration and owns the **Blinded** condition it applies and removes |
| 8 | Potent Spellcasting | `+WIS` to Cleric cantrip damage through `getCantripDamageBonus`; if the character also chose the XPHB Blessed Strikes option, the two canonical grants display as one effect with both provenances and never double the bonus |
| 17 | Temporal Mastery | Adds *time stop* and *time ravage* to the always-prepared domain list; Long Rest offers no change/younger/older age choices, and the feature card resolves magical aging as Ignore/Accept |
| 2/6/18 | Shared Channel Divinity | TGTT follows XPHB progression: 2/3/4 uses. A Short Rest restores one expended use; a Long Rest restores all |

The Turn Order roster is intentionally narrow: name, initiative, order, and
whether a creature has acted. It exists to resolve Chronological Interference
without duplicating the DM Screen's encounter-management responsibilities.

##### Convention: `addsConditions` on generically-detected toggles

A homebrew feature whose text imposes a condition **on its own owner**
("you are blinded until…") does not need a hand-written entry in
`ACTIVE_STATE_TYPES`. `CharacterSheetState.parseSelfImposedConditions(text)`
extracts the condition from the feature text, the toggle detector attaches it
to the activation info as `addsConditions`, and `addActiveState` applies and
releases it. Only self-directed phrasings match; negations and immunity
clauses ("you are immune to being blinded", "you can't be blinded") are
rejected. Prefer this over adding a bespoke state type unless the feature needs
additional persisted lifecycle data; Eyes of the Future Past is the example
exception because it stores direction, hour offset, pending round choice, and
duration.

### ✅ Ranger Conclaves

| Conclave | Status | Key Features |
|----------|--------|--------------|
| **Primal Focus** | ✅ Complete | `predatorMode` / `preyMode` toggle, mode-specific bonuses. Requires `Ranger\|TGTT`. |
| **Horizon Walker** | ✅ TGTT-compatible | TGTT-2014 copy of Horizon Walker\|XGE. Pair with `Ranger\|TGTT` (spawn `ranger[TGTT]/horizon walker`). Planar Warrior is a force `weaponDamageRiders` entry that stacks with Focused Quarry; Detect Portal, Ethereal Step, Distant Strike, Spectral Defense; Apex Focus at 20. Bonus actions are independent — the sheet does not hide Focus Switch or Quarry when Planar Warrior is present. |

### ✅ Rogue Archetypes

| Archetype | Status | Key Features |
|-----------|--------|--------------|
| **The Belly Dancer** | ✅ Complete | Source-gated `dancing` state (+CHA AC, min +1; Acrobatics advantage; melee Sneak Attack without advantage); named target tracking for Tantalizing Shivers and automatic Percussive Strike; canonical teardown with queued DC 10 CON end save; Fluid Step Disengage benefit |

#### Rogue Specialties — bonus dice and tool checks

The level-13 roll specialties are consumed through the generic named-modifier
dice pipeline rather than Rogue-specific branches. Graceful Leap, Keen Eye,
Practiced Dash, Sense Aura, and Shadow Skulk add their d10 to the named skill
roll. Skeleton Key targets canonical thieves' tools checks. Poison Expert
targets poisoner's-kit checks and offers its saving-throw d10 through the
default-off conditional picker for saves against poison.

Legacy saves are migrated on load: dice-less Specialty modifiers are enriched
from the saved feature prose, and malformed legacy tool targets are replaced by
their current canonical targets. Players do not need to remove and reselect a
Specialty.

Tool checks are operable from the Proficiencies section. The sheet follows the
2024 rule: current tool proficiency adds PB, Tool Expertise doubles PB, and a
paired proficient skill grants advantage. Paired tool+skill checks persist as
custom skills while deriving all mechanics from current state.

#### The Belly Dancer — feature-by-feature

| Lvl | Feature | Mechanical effect on the sheet |
|---|---|---|
| 3 | **Bonus Proficiency** | Performance Expertise (`getSkillProficiency("performance") === 2`); `hasConcealedWeapons` plus a **conditional** Sleight of Hand advantage ("to keep a weapon you are holding hidden"), opt-in per roll like every other conditional modifier |
| 3 | **Dance of the Country** | Tracked Bonus Action `dancing` toggle costing 1 of PB/short rest. While active: AC + CHA mod (**minimum +1**), advantage on Dex (Acrobatics), and `sneakAttackWithoutAdvantage` for **melee** attacks. Exact condition, heavy-armor, manual, and 10-round endings all use canonical teardown and enqueue exactly one **DC 10 Constitution** save; failure = 1 exhaustion |
| 9 | **Tantalizing Shivers** | Named-target state with `requiresStates: ["dancing"]`. The target is chosen before commitment; the Bonus Action is then spent and a **Charisma (Performance)** contest is rolled vs Wisdom (Insight). Winning records Charmed / Incapacitated / speed 0 reminders for one round and offers opt-in attack advantage only against that target |
| 13 | **Fluid Step** | `grantsActionBenefit: "disengage"` while Dancing → `hasActionBenefitFromStates("disengage")`. The reciprocal clause (enemies can't Disengage from you) is a rules note only — see **CS-BUG-115** |
| 17 | **Percussive Strike** | Automatic rider when Dance begins, never a standalone toggle. The activation modal shows the derived Wisdom save DC (`8 + PB + CHA`) and records zero or more failed targets on the Dance state; each target supplies its own opt-in attack-advantage modifier until the Dance ends |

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
| 1 / 3 | **Summer's Defiant Blood** | Features tab → free action | `armSummersDefiantBlood()` arms a generic `pendingSpellDamageBonus` of +CHA. The next spell damage roll consumes it **at any spell level** and names it in the breakdown. Its exact class/subclass-source receipt permits one use per turn in or out of combat; only `resetTurnEconomy()` releases it. An unspent arm lapses after your next turn in combat. |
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
the same family (`armPendingSpellDamageBonus` /
`consumePendingSpellDamageBonus`). Once-per-turn safety is not a parallel
cooldown array: the caller supplies an exact stable descriptor to
`commitTurnReceipt`, and `resetTurnEconomy()` owns the lifecycle. Consuming or
clearing the armed bonus does not release that receipt. `_getCantripDamageBonus()`
was not reusable here because it hard-returns for `level !== 0`.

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
| **Method Costs** | Authored per method; fixed, free (`0`), or a prompted range such as `1-3`. Degree never determines cost. |
| **Method DC** | Standard: `8 + proficiency + max(STR, DEX)`; TGTT Monk: `9 + proficiency + max(STR, DEX, WIS)`. Existing spellcasting-DC overrides use the higher eligible DC. |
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

#### Non-choosable method groups

These methods exist in the TGTT data under their own `tradition` names but are **not** Combat
Traditions a character can pick (they are absent from `getAllTraditions()` / the tradition picker).
They resolve through `CharacterSheetClassUtils.TRADITION_EXTRA_CODE_TO_NAME`:

| Group | Code | Notes |
|-------|------|-------|
| Basic Methods | BM | Grapple, Shove, Disarm, etc. |
| Dueling Methods | BMD | One-on-one dueling techniques |
| Blazing Starglaive | BSG | Starglaive techniques (Level Up *Voidrunner's Codex*) |
| Mindful Body | MB | Mental discipline (Level Up *Voidrunner's Codex*) |

#### Known data gaps

`Pickpocket`, `Painful Pickpocket`, `Mugging Hit` (Mist and Shade) and `Pilot's Trance Stance`
(Ace Starfighter) have truncated text. The truncation predates every copy in git history (back to
the Jan 2026 `5etools Thelemar State` import), so the original wording must be re-authored.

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
| `grantedSpell` | Cast a spell N/long rest (default 1). Optional `castingTime` overrides the catalog (e.g. Magic Circle as an action). | innate spell |
| `checkAdvantage` | Advantage on a skill check under a condition | conditional named modifier (`skill:advantage:<skill>`, opt-in) |
| `abilityScoreBoost` | +N to a chosen score **and** +N to its maximum | `customModifiers.abilityScores` + `abilityScoreMaxIncrease` |
| `narrative` | Display-only active/narrative ability | none |
| `grantedFeat` | Extra feat/epic boon (`feat` default; `boonChoices` to pick another). Stacks with a class L19 epic boon — it does not replace it. | `addFeat`, tagged `_divineFavor` so re-apply strips only the DF copy |

### Effect application

`applyDivineFavorEffects()` (state) is **imperative and idempotent**: it strips
every prior divine-favor contribution (named modifiers tagged `_divineFavor`,
reverses the `_applied` ability-score ledger, removes innate spells whose
`sourceFeature` starts `"Divine Favor:"`, removes resources tagged
`_divineFavor`, and `removeFeat`s feats tagged `_divineFavor`), then re-applies the active boons — ability boosts first, so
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
score chooser; `grantedFeat` shows an epic-boon chooser). A compact **Overview** readout (`#charsheet-divine-favor-overview`)
shows the worshipped god + favour tier. Granted spells also appear in the Spells
tab as innate spells, and limited/granted casts appear as tracked pools in the
Resources and Combat Resources panels. `_onDivineFavorChanged` (features) re-renders
the spell, ability, Resources, and Combat panels so deity/favour/boon edits update
every affected tab immediately.

### Seeded gods

- **Pan** — Devotee–Apostle only (no Champion): Animal Friendship limited-cast + Persuasion-vs-animals advantage; Conjure Animals 1/LR; Attunement to Nature; +2 WIS/CHA (`raiseMax`).
- **Zeus** — Devotee–Apostle plus **Champion (100)**: Command + Insight-vs-oaths; Call Lightning 1/LR; Aegis of Olympus; +2 STR/CHA (`raiseMax`); Champion grants Storm of Vengeance 1/LR, Skyfather's Mandate (1/day), and an extra epic boon (default {@feat Boon of Fate|XPHB}).
- **Horus** — WIS spells. Guiding Bolt + Perception (hunting the guilty); Magic Circle 1/LR **as an action**; Eye of Horus; +2 INT/WIS (`raiseMax`); Champion grants Sunburst 1/LR, Vessel of the Avenger (1/day), and an extra epic boon (default {@feat Boon of Truesight|XPHB}).
- **Thor** — CHA spells; distinct from Zeus (no Call Lightning, Command, or oaths). Thunderwave + Athletics and Might advantage (protecting others / smashing a larger foe); Thunder Step 1/LR; Storm-Born; +2 STR/CON (`raiseMax`); Champion grants Chain Lightning 1/LR, Thunderer's Champion (1/day), and an extra epic boon (default {@feat Boon of Irresistible Offense|XPHB}).

`grantedFeat` Champion boons are extra — they stack with a class L19 epic boon and do not replace it. Additional gods can still be added as data; `grantedFeat` is the new engine type Champion uses.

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
- `CharacterSheetSpellRarityConsumers.test.js` and `TgttSpellRarityRendering.test.js` — source-qualified catalog authority, nonmutating stale-cache display repair, real sheet cards/hovers and classic/2024 site headers
- `CharacterSheetDivineFavor.test.js` — Divine Favor subsystem (Pan/Zeus/Horus/Thor load, favour/malice tiers, Pan 3/10/25/50, Zeus Champion 100, grantedFeat extra epic boons, limited/granted casts, conditional advantage, Apostle +2 score & +2 max, save/load, apply/clear idempotency, Bug 4 resources, Lorian Pan favour 100)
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
- [Item Materials](./21-item-materials.md) - The 128 Thelemar `itemMaterial` entities and the read-time projection

---

## Lore Skills

TGTT variant rule: characters may have **lore skills** — narrow, character-defined knowledge skills (e.g. "Heraldry of the Northern Kingdoms", "Drow Politics"). Most Thelemar characters start with 2–3 from their background.

### Mechanics

- **Flat per-skill bonus** plus proficiency bonus on the roll. No ability modifier, no separate scaling.
- Minimum bonus is **+0** (PB is always added on top by the roll handler).
- Players add / remove lore skills freely via the **"Add Lore Skill"** button in the Skills tab.
- Each Lore skill has an optional, player-written **source note** recording what granted it. Use **Add source note** / **Edit source note** below its roll row to enter multiline plain text, save, cancel, or clear it. The note does not affect the skill's name, bonus, passive score, or rolls.

### State API

```javascript
_data.customSkills = [
    {name: "Heraldry of the Northern Kingdoms", ability: null, isLoreSkill: true, bonus: 0, note: ""},
    {name: "Drow Politics", ability: null, isLoreSkill: true, bonus: 2, note: "Granted by my background"},
];
```

| Method | Purpose |
|---|---|
| `addLoreSkill(name, bonus = 2)` | Add a Lore skill with an empty source note |
| `getLoreSkills()` | Return Lore-skill entries from `customSkills` |
| `setLoreSkillBonus(name, bonus)` | Update the extra flat bonus |
| `setLoreSkillNote(name, note)` | Update its player-written plain-text source note (blank clears it) |
| `removeLoreSkill(name)` | Delete by name |

Legacy Lore entries without a note load with `note: ""`; the earlier Lore Mastery custom-skill migration also initializes this field without guessing its source.

### UI

Rendered by `_renderLoreSkillsSection()` in `charactersheet.js`, beneath the main Skills table. The row remains click-to-roll, with −/+ bonus controls and an × delete handle. Its separate note area presents the saved text and an inline editor, so focusing or using the note never triggers a roll. Skills with `isLoreSkill: true` are filtered out of the main skills table.
