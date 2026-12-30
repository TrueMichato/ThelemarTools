# Toggle Abilities System

This document details the toggle abilities (active states) system that manages activatable features like Rage, Bladesong, and combat stances.

## Overview

Toggle abilities are features that can be activated and deactivated, providing temporary effects while active. The system handles:

- Standard D&D abilities (Rage, Wild Shape, Patient Defense)
- Wizard features (Bladesong)
- Blood Hunter hemocraft (Crimson Rite and Order of the Lycan's Hybrid Transformation)
- Way of the Astral Self manifestations (Arms, Visage, Body, and Awakened)
- XPHB Light Domain reactions and auras (Warding Flare and Corona of Light)
- Combat stances (from various homebrew sources)
- Custom/homebrew toggle abilities
- Automatic detection and categorization

**Item-power status is separate from active-state storage.** An equipped, attuned-if-required item with an active operational `modifySpeed` toggle (for example, Boots of Speed) is *displayed* in Overview, Combat, and Play Mode Active States. The display reads the exact owned inventory wrapper's `itemPowerStates[power.id].active`; it does not create an `activeStates` record or offer an independent toggle. Use **Manage power** to reach the item's existing Powers modal, which owns activation and deactivation. Its active status persists through tab changes, rests, and reloads, but ends when the power is actually deactivated or the item is unequipped/unattuned. A passive speed item or a reference-only power is never shown as an activated status.

---

## Architecture

### ACTIVE_STATE_TYPES

The core definition of all supported toggle ability types lives in `CharacterSheetState`:

```javascript
static ACTIVE_STATE_TYPES = {
    rage: {
        id: "rage",
        name: "Rage",
        icon: "💢",
        description: "Advantage on Strength checks/saves, resistance to B/P/S damage, +rage damage bonus",
        effects: [
            {type: "advantage", target: "check:str"},
            {type: "advantage", target: "save:str"},
            {type: "resistance", target: "damage:bludgeoning"},
            {type: "resistance", target: "damage:piercing"},
            {type: "resistance", target: "damage:slashing"},
            {type: "rageDamage", target: "melee:str"},
        ],
        duration: "1 minute",
        endConditions: ["No attack or damage taken for 1 turn", "Knocked unconscious", "Ended as bonus action"],
        resourceName: "Rage",
        resourceCost: 1,
        detectPatterns: ["^rage$", "enter.*rage", "you can.*rage"],
        activationAction: "bonus",
    },
    // ... more state types
};
```

### State Type Properties

| Property | Type | Description |
|----------|------|-------------|
| `id` | string | Unique identifier |
| `name` | string | Display name |
| `icon` | string | Emoji icon |
| `description` | string | Brief description |
| `effects` | array | Mechanical effects while active |
| `trigger` | object | Optional in-play control `{label, actionType, effectType}` backed by a matching active effect |
| `duration` | string | How long it lasts |
| `endConditions` | array | Ways the state can end |
| `resourceName` | string | Resource consumed (e.g., "Rage", "Ki Points") |
| `resourceCost` | number | Cost per activation |
| `detectPatterns` | array | Regex patterns for auto-detection |
| `activationAction` | string | Action type: "bonus", "action", "free", "reaction" |
| `requiresClass` | string | Class requirement (optional) |
| `requiresClassLevel` | number | Minimum level (optional) |
| `isGeneric` | boolean | If true, effects parsed from feature |
| `useFeatureDescription` | boolean | Show feature description instead of generic |
| `effectsBuilder` | string | Name of a `CharacterSheetState` method returning level-correct effects; overrides `effects` on activation |
| `requiresStates` | array | State type ids that must be active for this toggle to be offered; dropped automatically when a prerequisite ends |
| `endSave` | object | `{ability, dc, onFailure, label}` — a save rolled when the state ends |
| `endTriggers` | object | Structured automatic teardown rules, currently exact condition names, armor categories, and duration |
| `targeting` | object | Named-target capture for a state activated directly |
| `onActivateTargeting` | object | Named-target capture attached to the parent state when a rider fires as that state begins |
| `tracksActionEconomy` | boolean | Consume the declared action type when activated during tracked combat |

### Astral Self state lifecycle

The four Astral Self manifestations are separate active states. Arms and Visage
can be activated independently, Body requires both, and Awakened activates the
complete set while deducting its five-point cost only once. Dependency teardown
is bidirectional: ending Arms or Visage ends Body and Awakened, while ending
Awakened ends all three components. Their `endConditions` also route through the
generic incapacitation/0-HP teardown path.

### XPHB Light Domain states

- **Warding Flare** is a one-attack reaction state. Activating it spends one use
  from the Wisdom-sized Warding Flare pool and records disadvantage for the
  triggering attack against the Cleric. At Cleric 6, the pool recharges on a
  Short or Long Rest and activation also rolls `2d6 + Wisdom modifier` temporary
  HP, with a direct Apply to Self control.
- **Corona of Light** is an action-activated, one-minute aura with 60 feet of
  bright light plus 30 feet of dim light. It spends one use from its
  Wisdom-sized pool, can be dismissed, and marks enemy saves against Radiance
  of the Dawn and Fire/Radiant-damage spells as disadvantaged while active.

### TGTT Time Domain state

- **Eyes of the Future Past** (`eyesOfFuturePast`) is a bonus-action,
  one-minute temporal view. Activation chooses the past or future at a
  one-hour offset and applies a feature-owned Blinded condition. At each later
  round, the player can hold the current offset or advance it by one hour.
  Ending the state, reaching ten rounds, or removing the feature also removes
  the Blinded condition.

Arms uses `variablePointSpend` so the level 6+ UI can offer Arms for one
Ki/Focus point or Arms plus Visage for two. Visage and Body expose resolved
`trigger` controls for speech modes and Deflect Energy; the trigger resolver
applies ranges, ability modifiers, and action-economy costs before rendering.

---

## Effect Types

### Advantage/Disadvantage

```javascript
{type: "advantage", target: "check:str"}        // Advantage on STR checks
{type: "advantage", target: "save:dex"}         // Advantage on DEX saves
{type: "advantage", target: "attack:melee:str"} // Advantage on melee STR attacks
{type: "disadvantage", target: "attacksAgainst"} // Attackers have disadvantage
```

### Numeric Bonuses

```javascript
{type: "bonus", target: "ac", value: 2}           // +2 AC
{type: "bonus", target: "ac", abilityMod: "int"}  // +INT to AC
{type: "bonus", target: "speed:walk", value: 10}  // +10 walking speed
{type: "bonus", target: "damage:melee", value: 2} // +2 melee damage
```

### Resistances/Immunities

```javascript
{type: "resistance", target: "damage:bludgeoning"}
{type: "resistance", target: "damage:fire"}
{type: "conditionImmunity", target: "frightened"}
{type: "speedReductionImmunity"}
{type: "forcedMovementImmunity", target: "ground"}
```

> **`damage:<type>` is the house convention, but since CS-BUG-050 it is no
> longer a *correctness* requirement.** Older guidance says a bare damage type
> (`target: "fire"`) is "silently inert". That is **stale** — it describes
> pre-CS-BUG-050 behaviour. `_damageTypeFromEffectTarget()`
> (`charactersheet-state.js:41064`) now normalises **both** shapes: it strips a
> `damage:` prefix when present, and otherwise falls back to
> `DAMAGE_TYPES.has(clean)`. Its sibling's doc-comment says so explicitly —
> *"de-duplicated and normalised across both target shapes"*.
>
> Measured: rewriting Umbral Form's `target: "damage:cold"` to a bare
> `"cold"` left `getResistances()` **unchanged** (still 11 entries, still
> containing `cold`); *deleting* the entry outright is what turns the
> behavioural test red.
>
> Practical consequence for anyone writing an active state: **keep using the
> prefix** for consistency and greppability, but do not expect a behavioural
> test to catch a missing one. If you want the convention enforced, assert the
> shape directly, e.g.
> `expect(info.effects.every(e => e.target.startsWith("damage:"))).toBe(true)`.

### Special Effects

```javascript
{type: "rageDamage", target: "melee:str"}     // Uses calculated rage damage
{type: "sizeIncrease", value: 1}              // Count as one size larger
{type: "replaceStats", targets: ["str", "dex"]} // Wild Shape stat replacement
{type: "note", value: "Description text"}     // Informational note
{type: "sneakAttackWithoutAdvantage", meleeOnly: true} // Waives the SA trigger
{type: "grantsActionBenefit", action: "disengage", source: "Fluid Step"}
```

#### `sneakAttackWithoutAdvantage`

Waives the usual Sneak Attack trigger (advantage, or an ally within 5 ft.)
for as long as the state is active. Read via
`canSneakAttackWithoutAdvantage({isMelee})`; `meleeOnly: true` restricts the
licence to melee attacks. The combat panel consumes it in three places —
the post-attack auto-enable, `_isSneakAttackTriggerSatisfied` (so the "no
advantage and no adjacent ally" warning stops lying), and the Sneak Attack
toggle's condition pills, which gain a `<StateName>: no advantage needed`
row.

First customer: the Belly Dancer's Dance of the Country ("you can make a
Sneak Attack against creatures within your melee range without the need for
advantage").

#### `grantsActionBenefit`

Grants the benefit of a named action (`"disengage"`, `"dodge"`, `"dash"`, …)
without spending the action. Read via `hasActionBenefitFromStates(action)`.
First customer: Fluid Step (Belly Dancer 13).

### Named target effects

Active-state instances may carry `targets`, an array of
`{id, name, source, statuses, grantsAttackAdvantage}` records. These records
model creatures affected by a character-owned feature without pretending the
sheet owns enemy HP, turns, or conditions. Target statuses render as reminders;
they are never added to the character's own condition list.

When `grantsAttackAdvantage` is true, the state emits one conditional attack
modifier per named target. It is off by default and appears in the standard
pre-roll conditional picker as `when attacking <name>`. The player must opt in
for the matching target; activating the state never grants blanket advantage.

The Belly Dancer uses both targeting modes:

- Tantalizing Shivers records its one contested target on the
  `tantalizingShivers` state.
- Percussive Strike is not a separate toggle. The legacy registry key
  `percussiveStrike` remains non-activatable for save compatibility. At level 17, starting the
  `dancing` state records every hostile creature that failed its Wisdom save on
  that Dance instance.

### Level-dependent effects (`effectsBuilder`)

A state type's literal `effects` array is static, but many features change
what the state *does* as the character levels (the Belly Dancer's Dance
gains a Disengage benefit at 13 and a Percussive Strike rider at 17).
Rather than special-casing each one at the call site, a state type may
declare an `effectsBuilder` — the name of a `CharacterSheetState` method
that returns the effect list:

```javascript
dancing: {
    // …
    effects: [ /* safe static fallback */ ],
    effectsBuilder: "getDancingEffects",
}
```

`activateState()` calls it automatically whenever the caller did not pass an
explicit `options.customEffects`, so every activation path — the Overview
toggle, a direct `activateState()`, a save/load restore — gets the same
level-correct effects. This generalises the older bespoke
`activateState(id, {customEffects: this.getLaunchMomentumEffects()})`
pattern; new features should prefer `effectsBuilder`.

The literal `effects` array should remain a sane fallback for any caller
that reads `ACTIVE_STATE_TYPES[x].effects` without an activation.

### States that require another state (`requiresStates`)

`requiresStates: ["dancing"]` makes a toggle **invisible** in
`getActivatableFeatures()` until its prerequisite state is running, and
`deactivateState` drops dependents automatically when the prerequisite ends.
This is how "while Dancing" abilities are gated — no bespoke visibility
logic required. Tantalizing Shivers uses it:

- `tantalizingShivers` (Tantalizing Shivers, 9) — a bonus action that first
  resolves a contested check (see `contestedCheck` below), then records the
  affected target for 1 round.

It does not appear in `getActivatableFeatures()` until `dancing` is running,
and it is dropped when the Dance ends. Percussive Strike is an activation-time
rider on `dancing`, so it never enters the activatable list.

### End-of-state saving throws (`endSave`)

A state type may declare a saving throw made **when the state ends**, with
declared consequences on a failure:

```javascript
endSave: {
    ability: "con",
    dc: 10,
    onFailure: {exhaustion: 1},
    label: "Dance of the Country",
}
```

`getStateEndSave(stateTypeId)` returns the descriptor. Every active-to-inactive
path enqueues a serialized `_data.pendingStateEndSaves` entry; this includes
manual ending, prerequisite teardown, exact condition triggers, armor triggers,
and combat-round expiry. Overview, Combat, and Play Mode all use this canonical
deactivation path. The page drains that queue through
`_pResolveStateEndSave`, then `resolvePendingStateEndSave` applies the
consequence and removes the queue entry. The roll is made *after* deactivation
so the state's own bonuses cannot inflate it, and saving/reloading between the
ending and the roll cannot lose the required consequence.

### Activation-time contested checks (`activationInfo.contestedCheck`)

Some abilities only take effect if you win a contest. A detected activatable
feature may carry:

```javascript
contestedCheck: {
    skill: "performance",
    skillLabel: "Performance",
    ability: "cha",           // override ability — CHA (Performance)
    opposedBy: "Wisdom (Insight)",
}
```

`_activateFeatureState` first gathers any cancelable target input, then rolls
the character's side through `_rollSkillCheck(skill, label, null, ability)`.
Resources are not deducted for a failed contest. If the state declares
`tracksActionEconomy`, however, beginning the contest consumes its action type
even when the contest is lost (Tantalizing Shivers spends its Bonus Action).
The opposing creature is not modelled by the sheet, so the sheet rolls honestly
and asks for the outcome rather than inventing one.


### Activation-time rolled save DCs (`activationInfo.rolledSaveDc`)

A few abilities set their save DC from a check the actor rolls **at the moment
of use**, rather than the static `8 + proficiency + modifier` the sheet computes
everywhere else. The Jester's Privilege (TGTT Bard / College of Jesters, L14) is
the canonical case: *"Creatures within 60 feet … must make a Wisdom saving throw
(DC equal to your Performance check result)."*

The descriptor is derived from the feature's own prose by
`CharacterSheetState._buildRolledSaveDcInfo(text)`, so **any** feature phrased
this way inherits the behaviour with no name switch:

```javascript
rolledSaveDc: {
    skill: "performance",
    skillLabel: "Performance",
    ability: "cha",        // Performance is a Charisma skill
    saveAbility: "wis",    // what the targets roll
    range: 60,             // optional, from "within N feet"
}
```

`_pResolveRolledSaveDc` rolls the check **before** any resource is deducted
(so cancelling costs nothing) and reports the resulting DC. Returning a
descriptor rather than a number keeps the variable DC explicit instead of
silently substituting a static DC the feature never had.

Both halves of the derivation are required: prose that names a check-result DC
but no saving throw, or a saving throw against an ordinary static DC, yields
`null`. Without that guard every static-DC feature on the sheet would start
prompting for a roll.

The descriptor is attached in `getActivatableFeatures()` rather than inside
`detectActivatableFeature`, which has many return points.

#### The shared "roll before you pay" invariant

`contestedCheck`, `rolledSaveDc` and `endSave` are three descriptors of one
family, and they share a property that is **load-bearing and easy to break
silently**:

> The activation roll happens **before any resource is deducted**, so losing the
> contest — or dismissing the prompt — costs the player nothing.

`endSave` is the mirror image of the same principle: its save is rolled *after*
deactivation, so the state's own bonuses cannot inflate the roll that ends it.

Both orderings are invisible to a passing test. A refactor that moves the
resource spend above the roll, or the `endSave` roll above the teardown, leaves
every existing assertion green while quietly charging players for cancelled
activations or letting a state help its own escape. If you touch
`_pResolveContestedCheck`, `_pResolveRolledSaveDc`, `_pResolveStateEndSave` or
the ordering in `_activateFeatureState`, re-check this explicitly — the
Jester's Privilege tests pin the cancel-costs-nothing half.


### Speeds that track the walking speed

An active state can grant a speed that is *equal to* the character's walking
speed rather than a fixed number. Set `equalToWalk` instead of `value`; it is
resolved at the READ site (`getSpeed()` / `getSpeedByType()`), so a later boot
of Speed or a racial bonus is picked up automatically and the effect never
caches a stale number.

```javascript
{type: "flySpeed", equalToWalk: true}   // e.g. Circle of the Sea's Stormborn
{type: "swimSpeed", value: 30}          // a plain fixed value still works
```

> **Gotcha.** The description-text modifier pipeline is a *second, independent*
> source of speed grants: `_processFeatureModifiers` registers a `speed:<type>`
> `equalToWalk` named modifier parsed straight out of the feature's prose, and
> it is enabled unless `_extractCondition` recognises a gating phrase. A feature
> whose text reads "…confers two more benefits **while active**" needs that
> phrasing in `_extractCondition`, or the speed leaks as an always-on bonus even
> though the active state is off.

### Save-for-damage bursts (`trigger.effectType: "saveDamageBurst"`)

A state whose `trigger` declares `effectType: "saveDamageBurst"` gets a generic
"roll damage, name the save" button in the combat panel. The state's effect
descriptor may leave the scaling **unresolved** — `getActiveStateTrigger()`
resolves it — which keeps the effect provider out of the speed/calculation
re-entrancy cycle:

| Field | Meaning |
|---|---|
| `diceAbility` / `diceMinimum` / `dieSize` | `max(diceMinimum, mod(diceAbility))` dice of `dieSize` → `resolvedDamage` |
| `damage` | a literal formula, used when no `diceAbility` is given |
| `dcCalculation: "spellSaveDc"` | resolve the DC live → `resolvedDc` |
| `dc` | a literal DC, wins over `dcCalculation` |
| `saveAbility`, `damageType`, `range`, `pushDistance`, `maxPushSize` | surfaced in the roll result |

### Placement-aware states

`addActiveState` / `activateState` persist a `placement` string alongside the
other whitelisted option keys. `_getSupplementalActiveStateEffects(stateTypeId,
state)` receives the live state record, so a state can emit different effects
depending on where the player put it — Circle of the Sea's Oceanic Gift uses
this to withhold Stormborn's resistances and fly speed when the Emanation is
placed on an ally rather than on the druid.

---

## Supported Toggle Abilities

> ⚠️ **This section documents 36 of the 76 states in `ACTIVE_STATE_TYPES`.**
> The other 40 are **implemented and working** — they are merely undocumented
> here. Do not read a state's absence from this section as "unsupported"; check
> `CharacterSheetState.ACTIVE_STATE_TYPES` first, which is the only authority.
>
> This gap is machine-checked. `CharacterSheetToggleDocCoverage.test.js`
> enumerates the **runtime** object and asserts the undocumented set is exactly
> the list below, so a newly-added state cannot silently join it and a state
> that gets documented cannot silently linger. If that test fails, do not edit
> the list to make it pass without reading which direction it moved.
>
> <!-- TOGGLE_DOC_GAP:START — generated set; see CharacterSheetToggleDocCoverage.test.js -->
> `unearthlyCountenance` (Unearthly Countenance) ·
> `flyMyPretty` (Fly, My Pretty) ·
> `crimsonRite` (Crimson Rite) ·
> `shadowKnightDimLight` (Umbral Warrior: Dim Light/Darkness) ·
> `improvedShadowcastingAttack` (Improved Shadowcasting Attack) ·
> `shadowSneak` (Shadow Sneak) ·
> `defensiveStance` (Defensive Stance) ·
> `prone` (Prone) ·
> `wardingFlare` (Warding Flare) ·
> `coronaOfLight` (Corona of Light) ·
> `sacredWeapon` (Sacred Weapon) ·
> `smiteOfProtection` (Smite of Protection) ·
> `holyNimbus` (Holy Nimbus) ·
> `crownOfSpellfire` (Crown of Spellfire) ·
> `lunarPhaseFull` (Full Moon) ·
> `lunarPhaseNew` (New Moon) ·
> `lunarPhaseCrescent` (Crescent Moon) ·
> `combatStance` (Combat Stance) ·
> `zodiacForm` (Zodiac Form) ·
> `wrathOfTheSea` (Wrath of the Sea) ·
> `stepOfTheWind` (Step of the Wind) ·
> `steadyAim` (Steady Aim) ·
> `shellDefense` (Shell Defense) ·
> `fighterStance` (Combat Stance) ·
> `adamantineBull` (Adamantine Bull) ·
> `steelSerpent` (Steel Serpent) ·
> `weightlessMithral` (Weightless Mithral) ·
> `preciseStrike` (Precise Strike) ·
> `rhythmicStep` (Rhythmic Step) ·
> `craneParry` (Crane Parry) ·
> `jestersAct` (Jester's Act) ·
> `pantomime` (Pantomime) ·
> `tumbler` (Tumbler) ·
> `tricksterTrick` (Trickster's Trick) ·
> `metamagic` (Metamagic) ·
> `wardingSpell` (Warding Spell) ·
> `infernalMajesty` (Infernal Majesty) ·
> `hellishFrenzy` (Hellish Frenzy) ·
> `shadowShroud` (Shadow Shroud) ·
> `veilOfLies` (Veil of Lies) ·
> `hellsight` (Hellsight)
> <!-- TOGGLE_DOC_GAP:END -->

### Core D&D Abilities

#### Giant Stature (EFA Artificer Armorer — Dreadnaught)

`giantStature` is a one-minute, Bonus Action state activated from the bound
Arcane Armor's item-power surface. Its committed transaction spends one use
from the Intelligence-modifier-sized Long Rest pool and the Bonus Action
together. The state always contributes `{type: "reach", value: 5}`. When the
player confirms sufficient room, activation also stores the exact number of
`sizeIncrease` steps needed to become Large; choosing insufficient room omits
only that size effect. Doffing the armor, changing model, losing the exact
`Artificer|EFA` / `Armorer|EFA` source, death, or duration expiry ends the
state.

#### Perfected Armor Flight (EFA Artificer Armorer — Infiltrator)

`efaPerfectedArmorFlight` is the level-15 Infiltrator Armor Model's
Bonus Action flight state. Activation spends one use from its
Intelligence-modifier-sized Long Rest pool and the Bonus Action together, then
sets Fly Speed to twice the character's current walking Speed until the end of
the current turn. Because the effect reads current Speed, later walking-speed
bonuses and multipliers continue to update the Fly Speed while the state is
active. Resetting turn economy ends it. Losing the exact
`Artificer|EFA` / `Armorer|EFA` source, changing away from Infiltrator,
doffing the bound Arcane Armor, or dying also removes the state.

#### Rage (Barbarian)
```javascript
rage: {
    effects: [
        {type: "advantage", target: "check:str"},
        {type: "advantage", target: "save:str"},
        {type: "resistance", target: "damage:bludgeoning"},
        {type: "resistance", target: "damage:piercing"},
        {type: "resistance", target: "damage:slashing"},
        {type: "rageDamage", target: "melee:str"},
    ],
    duration: "1 minute",
    resourceCost: 1,
    activationAction: "bonus",
}
```

Rage can receive subclass-scoped supplemental effects without changing the
global `rage` definition. Path of the Juggernaut uses this path for Spirit of
the Mountain (Prone and involuntary ground-movement immunity) and Unstoppable
(Frightened, Paralyzed, Prone, and Stunned immunity plus ignored speed
reductions). Existing conditions remain stored but their active-state effects
are suppressed while the immunity applies, then resume when Rage ends.

#### Manifest Chains (Path of the Chained Fury Barbarian, TGTT)

`manifestChains` is a **rage-gated sub-state** — the reference example of
`requiresStates` on a homebrew subclass. When starting Rage (Overview,
Combat quick button, or Play Mode), choose **Rage with chains** or **Rage
without chains**. Cancel spends nothing. Either committed choice spends one
Rage use and, in combat, Rage's one Bonus Action; there is no later Manifest
Chains action. An old save with Rage but no chains remains unmanifested.

```javascript
manifestChains: {
    requiresStates: ["rage"],   // cannot activate until raging; cascades off with rage
    activationAction: "free", // internal timing; no separate player action
    resourceCost: 0,
    preferCuratedEffects: true,
    duration: "While raging",
}
```

Three consequences fall out of `requiresStates` for free (see `astralBody`):
`activateState("manifestChains")` returns `null` while not raging,
`getActivatableFeatures()` never offers a separate Chained Fury activation
row, and `deactivateState("rage")` cascades the chains off.

The subclass permanently grants one equipped **Spectral Chains** inventory
weapon. The row carries stable generated-item provenance, so renaming or editing
it cannot break ownership, and the sheet can migrate legacy characters,
deduplicate repeated reconciliation, and remove the item if the subclass is
removed. Materials, upgrades, item bonuses, attack notes, and custom edits stay
on that row.

The subclass's **base die** is 1d8 (Barbarian 3–5), 1d10 (6–9), 1d12
(10–13), or 2d6 (14+). The Inventory, Combat, Play Mode, and damage-roll
readouts show the progression from base through item material/upgrades to
the attack die. A Paradox Metal chain at level 6 therefore rolls **2d6**,
not the base 1d10; the material improves the *formula*, not the rolled
values. A player-authored attack damage override is reported separately.

The generated attack resolves from the live inventory item and is gated by
`requiresState: "manifestChains"`, so Combat hides it while the chains are not
manifested without deleting or recreating the item. Because the state is nested
inside Rage, the chains inherit Rage's `breaksConcentration` and its
`exclusiveWith: ["bladesong"]` without restating either.

Creature bookkeeping is a separate player preference,
`settings.chainedFuryTargetTracking`, and defaults off even for legacy saves.
The Combat and Play Mode Spectral Chains cards keep the toggle discoverable
without making it part of Manifest Chains activation. Turning it off clears
records immediately but does not end Rage, dismiss the chains, or alter attacks
and on-hit choices.

#### Resolute Stance (Juggernaut Barbarian)
`resoluteStance` is a free, start-of-turn state which expires at the start of
the next turn. It grants Grappled immunity, imposes disadvantage on the
Juggernaut's weapon attacks, and exposes disadvantage on attacks against the
Juggernaut through the normal defense-effect pipeline.

#### Bladesong (Bladesinger Wizard)
```javascript
bladesong: {
    effects: [
        {type: "bonus", target: "ac", abilityMod: "int", minimum: 1},
        {type: "bonus", target: "speed:walk", value: 10},
        {type: "advantage", target: "skill:acrobatics"},
        {type: "bonus", target: "concentration", abilityMod: "int"},
    ],
    duration: "1 minute",
    activationAction: "bonus",
}
```

Bladesong costs one use to activate. TCE / TGTT-2014 Bladesinging has
proficiency-bonus uses and permits light armor; FRHoF / TGTT-2024 Bladesinger
has Intelligence-modifier uses (minimum one), requires **no armor**, and gains
Bladework: a **proficient weapon** can use Intelligence instead of Strength or
Dexterity for both attack and damage. TGTT-2024 copies the FRHoF martial-melee
proficiency grant (excluding Heavy and Two-Handed weapons); TGTT-2014 does not.
Neither edition gives Bladework to unarmed strikes, natural weapons, spells, or
nonproficient weapons. Bladework changes the ability of the existing attack,
not the attack's ID or intrinsic bonuses.

Both editions grant +10 walking speed, Acrobatics advantage, at least +1
Intelligence AC, and an Intelligence bonus to concentration saves while active;
the 2014 concentration bonus has a +1 minimum, whereas the 2024 bonus uses
the actual modifier. Equipping a shield or invalid armor ends the state
immediately, including when a second armor item is marked equipped. A weapon
attack made with two hands (including a versatile weapon set to 2H) ends it
**before** attack/damage are calculated. An invalid activation shows a
remove-equipment warning and spends neither a use nor a combat action. Loaded
characters with incompatible equipped gear also shed the stale state.

#### Wild Shape (Druid)
```javascript
wildShape: {
    effects: [
        {type: "replaceStats", targets: ["str", "dex", "con"]},
        {type: "replaceHp", target: "tempHp"},
        {type: "replaceAc", target: "naturalArmor"},
    ],
    duration: "Hours based on druid level",
}
```

#### Hybrid Transformation (Blood Hunter: Order of the Lycan)

Hybrid Transformation uses a short-rest pool (one use at level 3, two at level
11, unlimited at level 18). Its state supplies Strength check/save advantage,
conditional nonsilvered nonmagical B/P/S resistance, the Predatory Strike
natural weapon, transformed walking-speed bonus, Lycan attack/damage scaling,
and the non-heavy-armor AC bonus. Conditional resistance metadata remains
qualified in the Defenses display rather than appearing as unconditional B/P/S
resistance.
Level 11 regeneration is applied when combat rounds advance while the Lycan is
below half hit points, including the first turn when combat starts. Starting a
turn below half hit points also rolls the
Bloodlust Wisdom save (with Brand of the Voracious advantage, or automatic
failure while concentrating/Raging). Finite transformations end during a rest;
level 18 mastery transformations remain active until manually ended. Any Lycan
automatically reverts at 0 HP.

Crimson Rite is a separate active state created from a selected `CR` optional
feature. Activation rolls the Hemocraft Die as an HP cost, records the selected
weapon (including Predatory Strike), and adds the rite's typed damage only to
that weapon. Predatory Strike exposes both its bludgeoning and slashing damage
choices as rollable attacks while sharing one rite-empowered weapon identity.

#### Reckless Attack (Barbarian)
```javascript
recklessAttack: {
    effects: [
        {type: "advantage", target: "attack:melee:str"},
        {type: "advantage", target: "attacksAgainst"},
    ],
    duration: "Until the start of your next turn",
    requiresClass: "barbarian",
    requiresClassLevel: 2,
}
```

The shared state grants Advantage on melee Strength attacks and exposes the
Barbarian to incoming attack Advantage until the start of their next turn.
XPHB/TGTT also grant Advantage on ranged Strength attacks (including thrown
weapons); their Unarmed Strikes qualify, while PHB Unarmed Strikes do not.
`resetTurnEconomy()` expires the state at the next own-turn boundary, not at
an intervening creature's turn. The separate **Brutal Strike** attack button
uses Reckless but deliberately forgoes *every* Advantage source on one eligible
roll. It is not another persistent toggle; its once-per-turn use is tracked
with a source-qualified turn receipt.

#### Patient Defense (Monk)
```javascript
patientDefense: {
    effects: [
        {type: "disadvantage", target: "attacksAgainst"},
        {type: "advantage", target: "save:dex"},
    ],
    duration: "Until start of next turn",
    resourceName: "Ki Points",
    resourceCost: 1,
    activationAction: "bonus",
}
```

#### Dodge (universal action)
```javascript
dodge: {
    name: "Dodging",
    effects: [
        {type: "disadvantage", target: "attacksAgainst"},
        {type: "advantage", target: "save:dex"},
    ],
    duration: "Until start of next turn",
}
```
The plain Dodge action, available to every character. Mechanically identical
to Patient Defense but with no resource cost and no bonus-action activation.
Note the distinction from the `grantsActionBenefit: "dodge"` *effect*
described above: that effect grants Dodge's benefit **without** taking the
action, whereas this state models actually having taken it.

#### Sun Shield (Sun Soul Monk)
```javascript
sunShield: {
    effects: [
        {
            type: "retaliationDamage",
            target: "meleeAttacker",
            value: 5,
            abilityMod: "wis",
            damageType: "radiant",
        },
    ],
    trigger: {
        label: "Retaliate",
        actionType: "reaction",
        effectType: "retaliationDamage",
    },
    duration: "Until extinguished",
    activationAction: "bonus",
}
```

Triggered active-state effects are resolved through
`getActiveStateTrigger()`. It adds any configured ability modifier to the
effect value, then the Combat tab renders the trigger as a real action-economy
control. Sun Shield therefore deals `5 + WIS` radiant damage and consumes the
character's reaction while combat tracking is active.

#### Exalted Champion (Oath of the Crown Paladin, L20)

```javascript
exaltedChampion: {
    preferCuratedEffects: true,
    effects: [
        {type: "resistance", target: "damage:bludgeoning"},
        {type: "resistance", target: "damage:piercing"},
        {type: "resistance", target: "damage:slashing"},
        {type: "advantage", target: "save:wis"},
    ],
    duration: "1 hour",
    activationAction: "action",
    resourceName: "Exalted Champion",
}
```

Two conventions this state exists to demonstrate:

**Damage-defence targets must be namespaced.** A `resistance` / `immunity` /
`vulnerability` effect is read through `_getDamageDefenceFromStates`, which
accepts `damage:<type>` (the canonical form — always emit this) and, since
CS-BUG-050, a bare damage type from the prose parser. Non-damage targets such
as `"ac"` or `"speed:walk"` are whitelist-rejected, so they can never be
mistaken for a damage type. Advantage, by contrast, uses the **bare** form:
`save:wis`, `check:wis`, `skill:perception`.

**`preferCuratedEffects: true`** pins the curated `effects` array in place of
whatever `parseEffectsFromDescription` extracts from the feature text. Use it
whenever the prose is lossy — here the parse duplicated bludgeoning and dropped
the "from nonmagical weapons" caveat. Without the flag, a non-empty parse wins.

#### Umbral Form (Shadow Magic Sorcerer, L18)

```javascript
umbralForm: {
    preferCuratedEffects: true,
    effects: [
        {type: "resistance", target: "damage:acid"},
        {type: "resistance", target: "damage:bludgeoning"},
        // …9 more: cold, fire, lightning, necrotic, piercing, poison,
        //          psychic, slashing, thunder — every type EXCEPT force
        //          and radiant.
    ],
    duration: "1 minute",
    activationAction: "bonus",
    resourceName: "Sorcery Points",
    resourceCost: 6,
}
```

"Resistance to all damage except force and radiant" has to be enumerated. There
is no exclusion syntax, and there deliberately isn't one — a wildcard-minus-list
form would have to be re-resolved every time the damage-type table changes, and
`_getDamageDefenceFromStates` would lose its whitelist guarantee. Eleven explicit
`damage:<type>` entries are also self-documenting at the call site and let a test
assert the exact count (11 while active), which is a stronger probe than "force
is not in the list".

`resourceCost: 6` on the state definition is what `getActivatableFeatures()`
resolves the Sorcery Point spend from; `_findResource` matches
`"Sorcery Points"` bidirectionally, so a feature declaring
`consumes: {name: "Sorcery Point"}` (singular) resolves to the same pool.

**Name collisions.** Umbral Form's sibling states in the TGTT Shadow Knight
tree (`eyesOfTheDark`, `umbralCoating`, `shadowCloak`, `shadowKnightDarkness`)
all carry `noNameDetect: true` — see CS-BUG-083. `detectActivatableFeature()`
is static and matches purely on feature name, so without the flag a Shadow
Magic Sorcerer's *passive* "Eyes of the Dark" was classified as the Shadow
Knight's activatable state of the same name. Add `noNameDetect: true` to any
state whose name is generic enough to appear in unrelated content; such states
are then reachable only through an explicit `activateState(key)` call or a
`FEATURE_CLASSIFICATION_OVERRIDES` entry.

#### Umbral Form (Shadow **Sorcery** Sorcerer, RHW, L18)

The 2024 rework shares its *name* with the XGE state above but almost none of
its mechanics, which is why it needs a second state and a source-aware way to
reach it.

```javascript
umbralFormRhw: {
    noNameDetect: true,               // the name is taken; see below
    preferCuratedEffects: true,
    effects: [
        // The same 11 curated `damage:<type>` resistances as `umbralForm` —
        // RAW excludes BOTH force and radiant in both editions.
        …,
        {type: "info", text: "Incorporeal Movement: … 1d10 Force damage …"},
    ],
    requiresStates: ["innateSorcery"], // ← the binding
    duration: "While Innate Sorcery is active",
    activationAction: "free",
    // NO resourceName / resourceCost: entering is FREE and costs one of the
    // feature's own 1/long-rest uses. 6 Sorcery Points RESTORE a use instead.
}
```

**Two mechanisms worth reusing.**

`requiresStates` makes the binding bidirectional for free: `activateState()`
returns `null` while Innate Sorcery is inactive, and `deactivateState(id)`
already cascades off every state whose `requiresStates` names it — so ending
Innate Sorcery ends Umbral Form and takes the 11 resistances with it, with no
bespoke teardown code.

**Disambiguating a name collision by SOURCE.** `noNameDetect: true` was not
enough here: `Umbral Form|RHW` needs to reach *a* state, just not the XGE one.
`detectActivatableFeature()` therefore consults a `stateBySourceOverrides` table
**before** the generic name-matching loop:

```javascript
const stateBySourceOverrides = {"umbral form": {rhw: "umbralFormRhw"}};
```

A hit returns `matchedBy: "nameAndSource"`. Prefer this over inventing a
distinct state name when the product name genuinely is shared — the player sees
"Umbral Form" on both sheets and the feature list should say so.

#### Innate Sorcery (Sorcerer, XPHB, L1)

```javascript
innateSorcery: {
    preferCuratedEffects: true,
    effects: [
        {type: "bonus", target: "spellDc", value: 1},
        {type: "advantage", target: "attack:spell"},
    ],
    duration: "1 minute",
    activationAction: "bonus",
    resourceName: "Innate Sorcery",
    resourceCost: 1,
}
```

A base-class feature, implemented alongside Shadow Sorcery because Umbral Form
hangs off it. `spellDc` was an **advertised effect target with no reader**
(CS-BUG-099), and the Spells tab's own per-class card then hand-rolled the DC
and ignored it a second time (CS-BUG-102) — so a `{type: "bonus", target:
"spellDc"}` effect is now worth checking end-to-end when you add one.

#### Bright Zenith (Child of the Sun Bloodline Sorcerer, `Ar2` / `TGTT`, L18)

```javascript
brightZenith: {
    preferCuratedEffects: true,
    effects: [
        {type: "sense", target: "blindsight", value: 100},
        {type: "info", label: "Glimpse of the Sun blinds every creature of your choice within 40 ft…"},
        {type: "info", label: "A spell that targets one creature can reach anything you perceive…"},
    ],
    duration: "1 minute",
    detectPatterns: ["^bright zenith$"],
    activationAction: "bonus",
    resourceName: "Sorcery Points",
    resourceCost: 6,
}
```

Three conventions worth copying.

**The sense effect shape for a state is `{target, value}`, not `{sense, range}`.**
`getSenseBonusFromStates()` reads `e.target` / `e.value` and feeds `getSenses()`
through `Math.max`. The *feature-effects registry* uses a different shape for the
same idea (`{sense, range}`), and a third exists (`{senseType, value}`) — writing
the registry's shape into an `ACTIVE_STATE_TYPES` entry produces a state that
activates, renders, and grants nothing.

**`detectPatterns` is anchored.** `"^bright zenith$"` cannot match inside
unrelated prose; the unanchored form is how a Bard once acquired rage
resistances.

**A state beats a `consumes` marker.** Bright Zenith carries
`consumes: {name: "Sorcery Point", amount: 6}` in the source data, which the
generic rule classifies as an *instant* spend. The explicit Sun Bloodline branch
in `detectActivatableFeature()` claims it first and returns the toggle, so the
1-minute form actually exists. Any `consumes` feature that is really a duration
toggle needs the same treatment.

**The state feeds back into `getFeatureCalculations()`.** While it runs,
`glimpseSunRange` becomes 40 and `glimpseBlindMultiTarget` becomes `true`, so the
Blinding Flare prompt widens and accepts a list of targets without a second code
path. `useBrightZenith()` / `endBrightZenith()` are the programmatic entry points.

#### Launch Momentum (Steel Hawk Fighter, `GriffonsSaddlebag2`)

```javascript
launchMomentum: {
    name: "Launch Momentum",
    icon: "🦅",
    activationAction: "bonus",
    // Armed by useLaunch(); eaten by the next melee attack.
    consumeOnAttack: true,
    // "Launch" is a generic English word — never name-detect it.
    noNameDetect: true,
}
```

The effects are supplied per-activation by `getLaunchMomentumEffects()` rather
than being fixed on the state type, because all three riders are level-scaled:

```javascript
[
    {type: "advantage", target: "attack:melee"},
    // "of the weapon's type" — left untyped so the roller reports it under the
    // weapon's own damage type instead of inventing one.
    {type: "extraDamage", value: "1d8"|"1d10"|"1d12", damageType: "", meleeOnly: true},
    {type: "critRange", value: 19},   // Eagle Eye, level 10+ only
]
```

Two conventions worth copying:

**`meleeOnly` is honoured by the damage roller.** `getExtraDamageFromStates()`
propagates the flag and `_rollDamage` filters on it, so a rider that reads "on a
melee weapon attack" cannot leak onto a ranged attack or a spell.

**`target: "attack:melee"` matches a `"attack:melee:str"` query.** Both
advantage aggregators — `hasAdvantageFromStates()` (the roll path) and
`_effectMatchesType()` (the badge path, via `getAdvantageState()`) — honour the
hierarchical attack prefix. They did not agree before CS-BUG-087.

#### Eagle Eye Sight (Steel Hawk Fighter, `GriffonsSaddlebag2`)

```javascript
eagleEyeSight: {
    name: "Eagle Eye Sight",
    icon: "👁️‍🗨️",
    activationAction: "free",
    noNameDetect: true,
}
```

A player-driven toggle rather than a passive bonus, because the doubled
proficiency applies only to **sight-based** Wisdom (Perception) checks and the
sheet cannot know which checks those are. `setEagleEyeSightActive(true)` supplies
`customEffects: [{type: "bonus", target: "skill:perception", value: …}]`, where
the value is **0** when Perception is already expertise — doubling an
already-doubled bonus is worth nothing. Note this state is why CS-BUG-086 was
found: `skill:<name>` bonus targets were being discarded outright by
`getSkillBonusFromStates()`.

### Combat Stances (TGTT/Homebrew)

#### Astral Self (Way of the Astral Self Monk)

Four cooperating states — `astralArms` (level 3), `astralVisage` (6),
`astralBody` (11) and `awakenedAstralSelf` (17). They demonstrate three
patterns worth reusing:

**State dependencies.** `astralBody` declares
`requiresStates: ["astralArms", "astralVisage"]` and cannot be activated
until both are present. It also declares `endConditions` naming its
prerequisites, so it tears down automatically when either ends.

```javascript
astralBody: {
    requiresStates: ["astralArms", "astralVisage"],
    endConditions: ["Arms or Visage ends", "You are incapacitated or die"],
    activationAction: "free",
    resourceCost: 0,
    trigger: {label: "Deflect Energy", actionType: "reaction", effectType: "damageReduction"},
}
```

**Conditional, relative reach.** Astral Arms grants an attack whose reach is
*five feet greater than normal, on your turn only* — not a flat ten feet. The
granted attack carries `reachBonus` and `reachCondition` rather than an
absolute `reach`, so it composes correctly with a Large creature, the Reach
weapon property and any other reach modifier:

```javascript
{damage: martialArtsDice, damageType: "force", abilityMod: "wis",
 reachBonus: 5, reachCondition: "onYourTurn", isMelee: true}
```

`getAttackReach(attack, {isOwnTurn})` returns `base + reachProperty +
attackReachBonus`, zeroing the bonus when `reachCondition` is `onYourTurn`
and the roll is off-turn. Prefer this shape over a hardcoded reach for any
future feature that extends reach situationally.

**Generic incapacitated/death teardown.** `_deactivateStatesForEndCondition()`
reads each state's own `endConditions` strings and deactivates every active
state whose conditions mention incapacitation, unconsciousness or death. It is
called from `setCurrentHp()`, `setHp()`, `addCondition()` and
`setConditions()`, so any state that documents such an end condition gets
correct teardown for free — no per-feature hook. This replaced a hardcoded
`deactivateState("hybridTransformation")` at 0 HP; Blood Hunter's Lycan
transformation now tears down through the same path because its
`endConditions` already listed `"Unconscious"`.

#### Branded Target (Blood Hunter)
```javascript
brandedTarget: {
    effects: [],
    duration: "Until you die, until you brand another creature, or until you dismiss it",
    endConditions: ["You brand another creature", "You dismiss the brand", "The branded creature dies", "You die"],
    activationAction: "none",
    isGeneric: true,
}
```

One shared state for **all five** Blood Hunter brands — Brand of Castigation
(6), Brand of Tethering (13), Ghostslayer's Brand of Sundering, Mutant's Brand
of Axiom, and Profane Soul's Brand of the Sapping Scar. It exists because a
brand is a fact about *the world*, not about the character, and five separate
per-brand flags would each need their own bespoke plumbing.

It carries no static `effects`, because which riders apply depends on the
character's order and level. Instead it names an
`effectsBuilder: "getBrandedTargetEffects"` — the generic hook `activateState()`
already offers — which resolves the brand's riders against the current build at
the moment a target is marked. The builder emits one `info` effect per brand the
character actually has, with damage and DCs interpolated: Castigation,
Tethering, Sundering (Ghostslayer 11), Axiom (Mutant 11), the Sapping Scar
(Profane Soul 11), and the Voracious (Lycan 15). So a Ghostslayer sees
Sundering and a Mutant sees Axiom, rather than both seeing a generic "branded"
label. (CS-BUG-150.)

`info` effects on a state are rendered in the active-states tooltip. Note that
`info` effects registered in `FeatureEffectRegistry` are **not** rendered
anywhere — they are aggregated and dropped — so a brand rider belongs here, not
there.

Most of what a brand does still resolves **on the target** (retaliation damage,
forced reverts, teleport denial), which a single-character sheet cannot apply —
see [10-known-limitations.md](10-known-limitations.md). The state's job is to
state those consequences precisely and to gate the half that lands on the Blood
Hunter: `getBloodHunterHybridEffects()` gates **Brand of the Voracious** (Lycan
15, advantage on attacks against a branded creature while transformed) on
`isStateTypeActive("brandedTarget")`, so that advantage fires only when a target
is actually branded instead of on every attack the character ever makes.

`activationAction: "none"` because marking a target branded costs nothing on its
own; the brand's action cost and use are charged by its own resource pool.

#### Mutagen (Blood Hunter: Order of the Mutant)
```javascript
mutagen: {
    effects: [],
    duration: "Until you finish a short or long rest",
    endConditions: ["Finish a short or long rest"],
    activationAction: "none",
    isGeneric: true,
}
```

A single generic state that carries the **union** of every mutagen currently
affecting an Order of the Mutant. The Mutant can have several mutagens active at
once, and each of the 20 formulas has both a **benefit** and a **drawback**, so
the state's `customEffects` are rebuilt (never hand-authored) from
`CharacterSheetState.MUTAGENS` by `_rebuildMutagenState()` whenever a mutagen is
consumed or ends. `consumeMutagen(name)` adds a mutagen, `endMutagen(name)`
removes one, and `flushMutagens()` clears them all (call it on a rest).

Because it is one shared state, resistances/vulnerabilities, ability-score
bonuses, speed changes, senses, condition immunities, and roll
advantage/disadvantage from every active mutagen all flow through the ordinary
active-state pipeline (`getResistances()`, `getVulnerabilities()`,
`getAbilityScore()`, `getSpeed()`, `getSense()`, `getConditionImmunities()`,
`getAdvantageState()`). Effects a single-character sheet cannot mechanically
resolve — an extra attack (Cruelty), a widened crit range (Precision), turn-start
regeneration (Reconstruction), the extra Blood Maledict use (Vermillion) — are
surfaced as `{type: "info"}` so nothing is silently dropped. Ability-score
bonuses (Celerity/Potency/Sagacity) are applied through
`_getAbilityScoreBonusFromStatesRaw()` **after** the ability-score cap, because a
mutagen raises the score *and* its maximum together. Strange Metabolism (7) can
suppress one mutagen's drawback via `ignoreMutagenDrawback(name)`, which
`_rebuildMutagenState()` honors by omitting that mutagen's drawback effects.

**How a player reaches it (CS-BUG-124).** All of the above shipped once with no
entry point whatsoever: `consumeMutagen()` had zero production callers and
`MTGN` appeared nowhere outside the state file, so the Mutagen pool ticked down
on rests and nothing could ever be drunk. The flow now mirrors Blood Curses and
Crimson Rites exactly rather than inventing a parallel one:

1. `_reconcileMutagenFormulaFeatures()` creates one activatable feature row per
   **known** formula, tagged `optionalFeatureTypes: ["MTGN"]`. The description
   carries the benefit **and** the drawback — a mutagen you can drink without
   seeing its cost is a trap.
2. `detectActivatableFeature()` recognises `MTGN` alongside `BC` and `CR`, so
   the row becomes clickable through the generic path.
3. `charactersheet.js` dispatches `MTGN` to `_pConsumeMutagen()` — an
   `InputUiUtil.pGetUserBoolean` consume/end toggle stating the effect, the side
   effect, and the concoctions remaining — and routes the Mutagencraft feature
   to `_pManageMutagenFormulas()` (`pGetUserMultipleChoice`, capped at
   `mutagenFormulasKnown`). Neither decision earns a bespoke modal.

`getLearnableMutagens()` is the level-eligible pool; `getAvailableMutagens()` is
what the character **knows**. The cap is enforced at every writer *and* on read,
so a respec or a stale save cannot leave a character over cap.

Note that Nighteye emits an **absolute** darkvision value (`existing + 60`, per
"or +60 feet if you already have it"), not a bonus. `getSense()` folds state
senses through `Math.max` but sums `namedBonus`, so that is correct only while
mutagen senses stay on the max side; a test pins the stacking case at 120 rather
than 180 so a future sense refactor fails loudly instead of silently doubling it.

#### Heavy Stance (Adamant Mountain)
```javascript
heavyStance: {
    effects: [
        {type: "bonus", target: "check:str:athletics", useProficiency: true},
        {type: "bonus", target: "save:resist-movement", useProficiency: true},
        {type: "note", value: "Ignore first 10 ft of difficult terrain each turn"},
    ],
    resourceName: "Stamina",
    resourceCost: 1,
    activationAction: "bonus",
}
```

#### Stand Tall Stance
```javascript
standTallStance: {
    effects: [
        {type: "sizeIncrease", value: 1},
        {type: "note", value: "Creatures smaller than you have disadvantage on saves vs your combat methods"},
    ],
    resourceName: "Stamina",
    resourceCost: 1,
}
```

#### Iron Punisher
```javascript
ironPunisher: {
    effects: [
        {type: "advantage", target: "attack:melee"},
        {type: "advantage", target: "attacksAgainst"},
    ],
    activationAction: "free",
}
```

### Talent Psionics (MCDM — `TalPsi`)

Three specialization toggles. All three are registered with
`useFeatureDescription: true` and **no static `effects` array** — every number
they grant depends on talent level, Intelligence, or proficiency bonus, so the
effects are computed live by `_getSupplementalActiveStateEffects` rather than
frozen into the registry. Read that section above before adding a fourth.

#### `psionicToughness` (Metamorph 2)

The only one of the three that emits machine-applied effects. While up:

```javascript
// _getPsionicToughnessStateEffects()
[
    {type: "hpMaxIncrease", value: Math.max(1, intMod + talentLevel)},
    {type: "advantage", target: "deathSave"},
    // Psionic Evolution (Metamorph *14* — 10 is Death Foiled, which has no
    // persistent effects) rides the same toggle, because RAW grants it to
    // "any creature that benefits from your Psionic Toughness":
    {type: "bonus", target: "speed:walk", value: 10},
    {type: "immunity", target: "poison"},
    {type: "conditionImmunity", target: "poisoned"},
    {type: "conditionImmunity", target: "disease"},
]

Note the damage immunity says `target`, **not** `damageType`. Active-state
damage defences are read by `_getDamageDefenceFromStates`, which parses `target`;
`damageType` is the *registry* spelling. Both are now tolerated (the collector
falls back), but `target` is canonical here — see the vocabulary table below.
```

The hit point grant is Aid-like: **both** the maximum and the current total
move, and both move back when the state ends. This is the state whose activation
exposed **CS-BUG-131** — `activateState` decided whether to sync HP by reading
only `customEffects`/`stateType.effects`, so a `useFeatureDescription` state's
`hpMaxIncrease` was computed correctly and then never applied. Both that check
and `_stateContributesHpMaxIncrease` now consult the supplemental provider.

The `Math.max(1, …)` floors the **total**, not the ability modifier — a Metamorph
with a penalty to Intelligence still gains at least 1 hit point.

#### `flameOn` (Pyrokinetic 2)

Sheathes the talent in psionic fire: light, a ranged fire attack, and the
Immolate / Bend Flame / Heat Seeking riders at 6/10/14. The flame count
(1/2/3/4 at L2/5/11/17), the damage die (`1d6` → `1d8` at 10), and the range
(60 → 120 ft at 10) all surface through `getFeatureCalculations()`
(`flameOnFlameCount`, `flameOnDamage`, `flameOnRange`), so the toggle itself
carries no numeric effects — it records that the flames are lit.

#### `manipulateTerrain` (Resopath 2)

Marks the shaped area as live. Its area, duration and the Nightmare Terrain
damage (flat talent level, from 14) come from the calculations
(`manipulateTerrainArea`, `nightmareTerrainDamage`); as with Flame On, the state
is a fact about the battlefield rather than a bundle of modifiers on the
character, so it emits nothing.

---

## Detection System

### How Detection Works

When features are loaded, the system analyzes them for toggle capability:

```javascript
static detectActivatableFeature(feature) {
    const name = feature.name?.toLowerCase() || "";
    const text = this._getFeatureText(feature);
    
    // Check each state type's detect patterns
    for (const [stateTypeId, stateType] of Object.entries(this.ACTIVE_STATE_TYPES)) {
        if (!stateType.detectPatterns?.length) continue;
        
        for (const pattern of stateType.detectPatterns) {
            const regex = new RegExp(pattern, "i");
            if (regex.test(name) || regex.test(text)) {
                return {stateTypeId, stateType, matchedPattern: pattern};
            }
        }
    }
    
    // Fallback: analyze text for toggle-like patterns
    return this.analyzeToggleability(text);
}
```

### Toggle Analysis

For features without explicit patterns, the system analyzes the text:

```javascript
static analyzeToggleability(text) {
    const plainText = text.replace(/<[^>]*>/g, " ").toLowerCase();
    
    // Activation phrases
    const activationPatterns = [
        /as a bonus action.*you can/i,
        /you can use.*bonus action to/i,
        /when you.*enter/i,
        /while (this|the) (effect|stance|state) is active/i,
    ];
    
    // Duration phrases
    const durationPatterns = [
        /lasts? (for )?(\d+) (minute|hour|round)/i,
        /until (the (start|end) of your (next )?turn|you (end|dismiss) it)/i,
        /for the duration/i,
    ];
    
    // Check for matches
    const hasActivation = activationPatterns.some(p => p.test(plainText));
    const hasDuration = durationPatterns.some(p => p.test(plainText));
    
    if (hasActivation || hasDuration) {
        return {
            isToggle: true,
            activationType: this._detectActivationType(plainText),
            duration: this._extractDuration(plainText),
        };
    }
    
    return {isToggle: false};
}
```

---

## Active State Management

### State Data Structure

```javascript
// In CharacterSheetState._data
activeStates: [
    {
        id: "rage_1234567890",        // Unique instance ID (typeId + timestamp)
        stateTypeId: "rage",          // Type from ACTIVE_STATE_TYPES
        name: "Rage",                 // Display name
        icon: "💢",                   // Display icon
        description: null,            // Optional feature description
        active: true,                 // Currently active?
        activatedAt: 1234567890,      // Real-world timestamp (Date.now())
        activatedAtRound: 1,          // Combat round when activated (null if outside combat)
        sourceFeatureId: null,        // Link to source feature
        resourceId: null,             // Link to resource spent
        customEffects: [],            // Additional effects from feature
        spellName: null,              // For concentration states
        spellLevel: null,             // For concentration states
        concentration: false,         // Is concentration state?
        isSpellEffect: false,         // From a spell?
        duration: "1 minute",         // Display duration string
        roundsRemaining: 10,          // Rounds left (null = indefinite, decremented by advanceRound)
        grantsConditions: null,       // Spell condition names for display and activation
        _managedConditions: [],       // Exact {name, source} grants, when tracked
        beastData: null,              // For Wild Shape beast form
    },
]
```

### When several effects grant one condition

If a spell and a toggle both grant Invisible, the Sheet shows one condition
and applies its attack advantage once. Ending one grant leaves the condition
until the last grant ends. A manually applied condition is independent: ending
the spell does not remove it. Add Condition still excludes an exact duplicate.
Removing the condition itself clears it immediately. Adding it back manually
does not give an earlier spell or toggle permission to remove it later.

The spell's book and the condition's book are separate. A bare grant uses
the usual condition rules (XPHB or the applicable TGTT variant); an explicit
PHB condition remains a separate row. Immunity prevents a new grant. These
rules do not change when a spell or toggle is supposed to end.

Older saves without `_managedConditions` cannot distinguish a manual copy
from a grant of the same condition. They retain the previous fallback to
the declared condition names. An empty list, in contrast, records no claim.

### Activating a State

```javascript
activateState(stateTypeId, options = {}) {
    const stateType = CharacterSheetState.ACTIVE_STATE_TYPES[stateTypeId];

    // Enforce mutual exclusivity (e.g., Rage vs Bladesong)
    if (stateType?.exclusiveWith?.length) {
        for (const exclusiveId of stateType.exclusiveWith) {
            this.deactivateState(exclusiveId);
        }
    }

    // States that break concentration (e.g., Rage)
    if (stateType?.breaksConcentration && this._data.concentrating) {
        this.breakConcentration();
    }

    // Reactivate existing or create new
    const existing = this._data.activeStates.find(s => s.stateTypeId === stateTypeId);
    if (existing) {
        existing.active = true;
        existing.activatedAt = Date.now();
        existing.activatedAtRound = this._data.inCombat ? this._data.combatRound : null;
        existing.roundsRemaining = this._data.inCombat
            ? CharacterSheetState.parseDurationToRounds(existing.duration) : null;
        return existing.id;
    }
    return this.addActiveState(stateTypeId, options);
}
```

### Combat Round Tracking

```javascript
// Start/end combat lifecycle
startCombat()              // Sets inCombat=true, combatRound=1, stamps activatedAtRound on active states
endCombat()                // Clears inCombat, combatRound, and all roundsRemaining/activatedAtRound

// Advance round — auto-deactivates expired states
const expired = advanceRound();  // Returns array of expired state names
// e.g. expired = ["Dodging"] after a 1-round Dodge expires

// Parse duration string to rounds
CharacterSheetState.parseDurationToRounds("1 minute")       // → 10
CharacterSheetState.parseDurationToRounds("Concentration, up to 10 minutes") // → 100
CharacterSheetState.parseDurationToRounds("Until ended")    // → null (indefinite)
```

### Deactivating States

```javascript
deactivateState(stateTypeId) {
    const state = this._data.activeStates.find(s => s.stateTypeId === stateTypeId);
    if (state) {
        state.active = false;
    }
}

removeActiveState(stateId) {
    const index = this._data.activeStates.findIndex(s => s.id === stateId);
    if (index !== -1) {
        this._data.activeStates.splice(index, 1);
    }
}
```
    
    return true;
}

deactivateStatesByType(stateTypeId) {
    const toRemove = this._data.activeStates.filter(s => s.stateTypeId === stateTypeId);
    toRemove.forEach(state => this.removeActiveState(state.id));
}
```

### Checking Active States

```javascript
isStateTypeActive(stateTypeId) {
    return this._data.activeStates.some(s => s.stateTypeId === stateTypeId);
}

getActiveStates() {
    return this._data.activeStates.map(state => ({
        ...state,
        stateType: CharacterSheetState.ACTIVE_STATE_TYPES[state.stateTypeId] ||
            CharacterSheetState.ACTIVE_STATE_TYPES.homebrewToggle,
    }));
}

getActiveStateEffects() {
    const effects = [];
    
    this._data.activeStates.forEach(state => {
        const stateType = CharacterSheetState.ACTIVE_STATE_TYPES[state.stateTypeId];
        if (!stateType) return;
        
        // Add base effects
        effects.push(...stateType.effects.map(e => ({
            ...e,
            source: state.name,
            stateId: state.id,
        })));
        
        // Add custom effects
        if (state.customEffects) {
            effects.push(...state.customEffects.map(e => ({
                ...e,
                source: state.name,
                stateId: state.id,
            })));
        }
    });
    
    return effects;
}
```

---

## Effect Application

### In AC Calculation

```javascript
getAc() {
    let ac = this._calculateBaseAc();
    
    // Apply active state effects
    const stateEffects = this.getActiveStateEffects();
    stateEffects.forEach(effect => {
        if (effect.type === "bonus" && effect.target === "ac") {
            if (effect.value) {
                ac += effect.value;
            } else if (effect.abilityMod) {
                ac += Math.max(1, this.getAbilityMod(effect.abilityMod));
            }
        }
    });
    
    return ac;
}
```

### In Attack Rolls

```javascript
_getAttackAdvantageStatus() {
    const stateEffects = this.getActiveStateEffects();
    
    let hasAdvantage = false;
    let hasDisadvantage = false;
    
    stateEffects.forEach(effect => {
        if (effect.type === "advantage" && effect.target?.startsWith("attack")) {
            hasAdvantage = true;
        }
        if (effect.type === "disadvantage" && effect.target?.startsWith("attack")) {
            hasDisadvantage = true;
        }
    });
    
    // Advantage and disadvantage cancel out
    if (hasAdvantage && hasDisadvantage) {
        return "normal";
    }
    return hasAdvantage ? "advantage" : hasDisadvantage ? "disadvantage" : "normal";
}
```

### In Damage Calculation

```javascript
_calculateMeleeDamageBonus() {
    let bonus = 0;
    
    // Check for rage damage
    if (this.isStateTypeActive("rage")) {
        const calc = this.getFeatureCalculations();
        bonus += calc.rageDamage || 0;
    }
    
    // Check other damage bonuses from active states
    const stateEffects = this.getActiveStateEffects();
    stateEffects.forEach(effect => {
        if (effect.type === "bonus" && effect.target === "damage:melee") {
            bonus += effect.value || 0;
        }
    });
    
    return bonus;
}
```

---

## UI Integration

### Toggle Controls

The UI renders toggle buttons for activatable features:

```javascript
_renderToggleControls() {
    const activatables = this._state.getActivatableFeatures();
    
    activatables.forEach(feature => {
        const isActive = this._state.isFeatureActive(feature.id);
        
        const $toggle = $(`
            <button class="charsheet__toggle ${isActive ? "active" : ""}" 
                    data-feature-id="${feature.id}"
                    data-state-type="${feature.stateTypeId}">
                <span class="charsheet__toggle-icon">${feature.icon}</span>
                <span class="charsheet__toggle-name">${feature.name}</span>
            </button>
        `);
        
        $toggle.click(() => this._onToggleClick(feature));
    });
}
```

### Active Effects Display

```javascript
_renderActiveEffects() {
    const $container = $("#charsheet-active-effects");
    $container.empty();
    
    const activeStates = this._state.getActiveStates();
    
    if (activeStates.length === 0) {
        $container.append(`<div class="charsheet__no-effects">No active effects</div>`);
        return;
    }
    
    activeStates.forEach(state => {
        const $effect = $(`
            <div class="charsheet__active-effect" data-state-id="${state.id}">
                <span class="charsheet__effect-icon">${state.stateType.icon}</span>
                <span class="charsheet__effect-name">${state.name}</span>
                <button class="charsheet__effect-remove" title="Deactivate">✕</button>
            </div>
        `);
        
        $effect.find(".charsheet__effect-remove").click(() => {
            this._state.removeActiveState(state.id);
            this._renderActiveEffects();
        });
        
        $container.append($effect);
    });
}
```

### Effect Summaries

`summarizeEffects()` produces human-readable labels from effect definitions, used in combat UI badges:

```javascript
CharacterSheetState.summarizeEffects(patientDefense.effects);
// → "Attacks against you have disadvantage; Advantage on DEX saves"
```

These labels appear in the combat panel when a state is active, providing at-a-glance visibility of mechanical effects.

### Patient Defense — Enhanced Display (Phase C/E)

Patient Defense is intentionally a **toggle state** (not a combat action) because its effects are ongoing and benefit from the state tracking system (round countdown, deactivation cleanup, effect aggregation).

**Visual feedback enhancements:**
- **Inline effect labels**: When Patient Defense is active, the combat panel shows "Attackers have disadvantage • Advantage on DEX saves"
- **`summarizeEffects()`** generates these labels from the `effects` array
- **Heightened Focus variant** (Monk XPHB L10): Also grants temp HP equal to `martialArtsDice + WIS mod` on Patient Defense activation
- **Deactivation**: `removeActiveState()` clears all effects, including temp HP if Heightened Focus granted it

**Test coverage** (in `CharacterSheetToggleAbilities.test.js`):
- State type definition shape (effects, resourceName, resourceCost, activationAction, duration)
- `summarizeEffects()` output string
- Activation via `activateState()` and `isStateTypeActive()` check
- Disadvantage on attacksAgainst present in effects array (note: `hasDisadvantageFromStates()` intentionally skips `attacksAgainst` — those affect enemies, not the player's rolls)
- Advantage on DEX saves via `hasAdvantageFromStates("save:dex")`
- Deactivation cleanup
- `analyzeToggleability()` recognition from feature text
- Heightened Focus temp HP formula

---

## Testing

The toggle abilities system has comprehensive test coverage:

### Test File Location
`test/jest/charactersheet/CharacterSheetToggleAbilities.test.js`

### Test Categories

1. **ACTIVE_STATE_TYPES validation** - Ensures all state types have required properties
2. **Detection tests** - Verifies correct identification of toggle abilities
3. **Activation/deactivation** - Tests state lifecycle management
4. **Effect application** - Verifies effects are correctly applied to calculations
5. **Resource consumption** - Tests that resources are properly consumed
6. **Class-specific tests** - Rage, Bladesong, Patient Defense, etc.

### Example Tests

```javascript
describe("Rage activation", () => {
    it("should activate rage and apply effects", () => {
        const state = createBarbarian(5);
        
        state.addActiveState("rage");
        
        expect(state.isStateTypeActive("rage")).toBe(true);
        
        const effects = state.getActiveStateEffects();
        expect(effects.some(e => e.type === "resistance" && e.target === "damage:bludgeoning")).toBe(true);
    });
    
    it("should consume a rage use", () => {
        const state = createBarbarian(5);
        const initialRages = state.getResourceCurrent("rage");
        
        state.addActiveState("rage");
        
        expect(state.getResourceCurrent("rage")).toBe(initialRages - 1);
    });
});
```

---

## What deliberately does NOT use `ACTIVE_STATE_TYPES`

`ACTIVE_STATE_TYPES` models toggles belonging to **the character**. A toggle
belonging to a *companion* does not fit it, and forcing it in produces a state
whose effects would be applied to the wrong creature.

**Beastheart (`BST`) adds no active states** for exactly this reason. Its two
toggle-shaped things — **Rampage** and **Fiendish Form** — are properties of the
companion, so they live on the companion record (`isRampaging`, and a
`fiendishFormCompanionId` marker read during the companion recalc) and are
driven by the ferocity strip inside the companion card.

The test is whose sheet the effect lands on. Rage changes *your* damage, so it
is an active state; Fiendish Form changes *your companion's* resistances, so it
is a companion-record flag. See [Beastheart](./22-beastheart.md) §2.2.

---

*Previous: [Spellcasting](./07-spellcasting.md) | Next: [Testing Strategy](./09-testing-strategy.md)*


## Chained Fury

Manifest Chains is an optional choice **as Rage begins**, not a separate
Bonus Action or a toggle offered afterward. Cancel leaves Rage and its use
unchanged; declining chains keeps their attack hidden until a future Rage.
Spectral Chains persist as one editable generated inventory weapon, while
its item-backed Combat attack is visible only during Manifest Chains.
The attack therefore inherits the backing
item's materials, upgrades, bonuses, notes, and edits without duplicating the
inventory row across toggles or reloads.

Spectral Chains on-hit riders are reminders by default. They show the live
grapple DC, the separate Chain Imprisonment DC, recurring damage, reposition
distance, and the level-14 movement benefit without requiring a target record.
Chain Imprisonment is not another toggle: choosing it as part of a successful
chain grapple requires no additional action or bonus action, and only a failed
Strength save restrains the target. Relentless Rage is likewise not a toggle
or use pool; its next-save DC is shown on its feature card and changes after
each attempted zero-HP save until a short or long rest.

If **Remember chained creatures** is enabled, grapple, Chain Imprisonment, and
Chain Control ask only for a creature name and explicit failed/succeeded save
outcomes. Successful grapples render as compact Grappled/Restrained rows with a
recurring-damage reminder and Release. Shove, size, distance, movement budgets,
escape rolls, and map positions are intentionally not managed. Ending Rage or
Manifest Chains, disabling tracking, unequipping the generated chains, or
losing the subclass clears every row while preserving the opt-in preference
across temporary Rage/gear changes.
