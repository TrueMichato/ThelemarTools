# Combat System

This document details the combat management system in the character sheet.

## Overview

The `CharacterSheetCombat` module handles all combat-related functionality:
- Attack management (create, edit, delete, roll)
- Initiative rolling
- Death saves
- Condition tracking
- Combat Methods (TGTT stamina system)

**File**: `js/charactersheet/charactersheet-combat.js`  
**Lines**: ~3,028

---

## Core Classes

### Illrigger seal recovery and True Name

The Combat tab's **Interdiction** panel provides **Regain 1 (manual)** for
recovery granted by a rule or the DM. It restores only the available pool,
up to its maximum; existing placements and the placement turn gate stay intact.
Superior Interdict retains its separate, limited bonus-action recovery.

Equipped, attuned **True Name** weapons from *The Illrigger Revised* are
recognized across weapon types, not only swords. A natural 18–20 with that
weapon offers an optional second seal in the attack follow-up, spending two
available seals total. The +1/+2/+3 variants add 1d6/2d6/3d6 to each seal's
damage; multiple variants do not stack.

The +2/+3 variants also expose **True Name recovery** after confirming that
you reduced an enemy to 0 HP. They regain one/two seals, respectively; +3 also
grants temporary HP equal to Illrigger level without replacing a larger pool.
Each weapon's use persists through saving/loading and rests until the following
dusk. **Recharge at dusk** asks for confirmation before resetting that weapon;
the State `onDusk()` event resets all eligible weapons.

Source-qualified raw weapon types (for example `M|XPHB`) also remain eligible
when an older export lacks the enriched weapon category. Native catalog
expansion and the normalized inventory path are covered separately from
hand-authored fixtures. A correctly saved, equipped, attuned +2 True Name
longsword already uses the existing seal mechanics; no re-add is required.
Legacy `Custom` rows can also qualify if their exact saved variant marker,
native enchantment bonus, and Illrigger-only attunement requirement agree.
The display name alone never qualifies. True Name adds dice to burned seals,
not to the weapon's ordinary attack or damage; its natural 18–20 trigger is
separate from the weapon's critical range.

### Warning weapons and Eyes of the Eagle

The **DMG Weapon of Warning** grants its attuned bearer initiative advantage
while carried, without requiring the weapon to be wielded. Its surprise
protection is read live by the condition picker and `addCondition()`, and
stops while incapacitated or downed. Other sources of immunity remain
independent. Natural-sleep awakening and its exception require DM adjudication:
the sheet does not distinguish natural from magical sleep.

The **XDMG Weapon of Warning** instead offers **Supernatural Readiness** in
the initiative roll's conditional-modifier picker. Select it when the attuned
weapon is within reach; inventory membership alone cannot establish that.
It does **not** grant the older edition's surprise immunity. Both editions'
alarm and nearby-companion benefits remain source-text reminders, not
automatic changes to other characters. Generic saved Warning items and
expanded weapon variants are recognized by source-qualified identity.

**Eyes of the Eagle** offers advantage only when a Perception roll's
**when relying on sight** choice is selected. It never gives unconditional
Perception advantage or a standing +5 passive bonus. Equip the lenses;
the DMG version also requires attunement, while XDMG does not. Exceptional
distance detail in clear visibility is descriptive, not a numeric range bonus.

Old saved items rebuild their derived passive effects on load, preserving
authored effects and avoiding duplicate modifiers. This also repairs missing
initiative effects on saved Sentinel Shields and Helms of Awareness; it is
not a claim that every property of those items is automated.
Normalized attunement waivers remain authoritative over raw source requirements,
so a bonded Ioun Blade keeps its typed effects without occupying an attunement slot.

### Sentinel, Spellguard and Displacement defenses

Holding an equipped **Sentinel Shield** grants Perception advantage as well as
initiative advantage (DMG and XDMG). Unlike Eyes of the Eagle, this Perception
benefit is unconditional, so it also raises passive Perception by 5.

An equipped, attuned **Spellguard Shield** puts **Spell Attacks Against You**
under the Combat tab's incoming-disadvantage effects. Its separate
magic-save advantage remains a conditional choice on saving throws. It never
imposes disadvantage on the wielder's own attacks.

An equipped, attuned **Cloak of Displacement** puts **Attacks Against You**
in that same readout. Actual damage recorded through the sheet suppresses it,
including damage absorbed by temporary HP; zero or immune damage does not.
The next native turn boundary (Start Combat or Next Round) clears that damage
suppression. If turns are tracked elsewhere, **My turn starts: restore
displacement** declares just this boundary without advancing rounds or granting
other turn-start benefits. The restore button stays in **Active Combat Effects**
even when no other effect is active. Unequipping or reloading does not erase
the damage timer.

DMG's cloak is also suppressed by incapacitation, Restrained, or inability to
move; XDMG's cloak instead uses its Speed-is-0 rule, not incapacitation alone.
Known movement and conditions are checked live. Use the labeled external-effect
checkbox for a restriction the sheet cannot know. Clearing that checkbox does
not override a recorded condition or the damage timer.

These are player-facing incoming-defense controls: tell the attacker which
effects apply, resolving any opposing advantage normally. The sheet does not
silently change another creature's dice.

### Dwarven armor reaction

DMG **Dwarven Plate** and the generated XDMG **Dwarven Plate Armor** and
**Dwarven Half Plate Armor** provide **Reduce Forced Movement** in Inventory
and Combat. While wearing the armor, enter a positive distance in feet and
confirm involuntary movement along the ground. The result prevents at most
10 feet, never more than the declared distance. During combat it consumes the
same Reaction used by the rest of the sheet, and becomes available again at
the next turn reset. Incapacitation and a spent Reaction block use; cancelling
either prompt commits nothing.

The result is a distance for the table to apply, not automatic token movement
or passive forced-movement immunity. It does not spend the character's own
movement. The existing +2 AC remains independent of using the reaction.

### CharacterSheetCombat

Main combat controller that manages all combat interactions.

```javascript
class CharacterSheetCombat {
    constructor(page) {
        this._page = page;           // CharacterSheetPage reference
        this._state = page.getState(); // CharacterSheetState
        this._allItems = [];         // Weapons from item data
        this._cachedAttacks = [];    // Computed attack list
    }
}
```

---

## Attacks

### Attack Data Structure

Generated weapon attacks show and roll the same damage expression across
Combat, Overview, and Play Mode. The expression uses the active grip, material
projection, any Martial Arts die substitution, then damage-die upgrades.
An explicit damage override still wins. An equipped shield forces 1H for
versatile attacks: the 2H control is unavailable until you unequip the shield.
Equipping a shield temporarily masks a saved 2H preference rather than erasing it.

The Illrigger's **Lies** mastery uses the chosen melee weapon's base type.
For example, choosing a named longsword also covers other longswords, but
never a shortsword with a similar name or a ranged attack. Charisma replaces
the ordinary weapon ability when better; it is not added on top of Strength
or Dexterity.

```javascript
{
    id: "attack-1234",           // Unique identifier
    name: "Longsword",           // Display name
    attackBonus: 5,              // Total attack modifier
    damage: "1d8",               // Damage dice
    damageType: "slashing",      // Damage type
    damageBonus: 3,              // Bonus to damage
    range: "5 ft",               // Range string
    properties: ["versatile"],   // Weapon properties
    isMelee: true,               // Melee vs ranged
    abilityMod: "str",           // Ability for attack/damage
    source: "weapon",            // weapon, spell, feature
    isNaturalWeapon: false,      // From race/class feature
    sourceFeature: null,         // Feature name if applicable
}
```

### Creating Attacks

The attack creator modal allows manual creation or selection from equipment:

```javascript
async _pShowAttackModal(existingAttack = null) {
    const {$modalInner, doClose} = await UiUtil.pGetShowModal({
        title: isEdit ? "Edit Attack" : "Add Attack",
    });
    
    // Form fields:
    // - Name
    // - Type (melee/ranged)
    // - Ability modifier
    // - Attack bonus
    // - Damage dice
    // - Damage type
    // - Range
    // - Properties
}
```

### Channeling Blade Cantrips

The per-weapon **Channel** button and the Spells-tab cast picker share channel
eligibility. Booming Blade and Green-Flame Blade can use a melee weapon's melee
attack even when the item also lists an optional thrown range, such as a
Dagger or Dwarven Thrower. A `20/60` range on the item does not by itself make
that attack ranged. Explicit ranged/thrown attack modes, ranged weapons, spell
attacks, Unarmed Strikes, and natural weapons cannot channel these cantrips.
The button appears only when a blade cantrip is known.

Channeling rolls the ordinary weapon attack, retaining the weapon's magic
attack and damage bonuses, then arms the cantrip's on-hit rider for the next
matching damage roll. The rider is consumed once. Green-Flame Blade uses the
same route with its fire rider.

`_canChannelSpellThroughAttack()` preserves legacy/manual melee attack shapes
and uses the shared attack classification to recognize melee mode on
thrown-capable weapons. Doubleshot retains its separate, existing interpretation
of thrown-range attacks; changing channel eligibility does not change that
combat method.

### Quick Weapon Selection

Players can quickly add attacks from their equipped weapons:

```javascript
_renderWeaponQuickSelect($container) {
    const weapons = this._state.getEquippedWeapons();
    
    weapons.forEach(weapon => {
        const attackBonus = this._calculateWeaponAttackBonus(weapon);
        const damage = this._getWeaponDamage(weapon);
        
        // Create button to add weapon as attack
    });
}
```

### Feature-Granted Attacks

`renderAttacks()` also merges `state.getFeatureGrantedAttacks()` into the
canonical attack list. These descriptors come from feature calculations and
are marked as feature-owned, so they use the normal attack/damage roll path but
cannot be edited or removed independently. The descriptor's `damage` is the
final die expression after class substitutions; for example, Radiant Sun
Bolt's radiant damage tracks the Monk's current Martial Arts die. Astral Arms
uses the same path for a force attack using the best permitted STR/DEX/WIS
modifier and carries
`reachBonus: 5`/`reachCondition: "onYourTurn"` so only that row gains reach,
and only during the Monk's turn.

Feature attacks configure their ability through `abilityMod`. Their
`attackBonus` and `damageBonus` fields contain only additional bonuses; the
normal renderer and roller add the configured ability modifier and proficiency
bonus.

### Per-Hit Target Context and Chained Outcomes

Features whose result depends on the struck target collect transient context
inside the canonical damage roll; they do not create a parallel encounter
model. Path of the Juggernaut's Demolishing Might asks whether a melee weapon
hit targets a creature, construct, object, or structure. Construct damage adds
a crit-compatible `1d8`; object/structure damage doubles the final total.

Raging Juggernaut melee hits then surface Thunderous Blows as a resolved
post-hit choice (distance, direction, target size, and the Huge+ Strength
save). At level 10, a successful push can chain Hurricane Strike, consume the
character's reaction, resolve the shared Strength save against Prone, and
record the ally reaction opportunity in the attack result.

The transient Attack-action tracker records attack provenance separately from
bonus-action, reaction, and spell attacks. Astral Barrage consults that record
to permit a third Astral Arms attack only while the current Attack action
contains exclusively Astral Arms attacks. Empowered Arms uses the shared
once-per-turn damage-rider path and is scoped to the same feature-owned row.

TGTT Path of the Chained Fury uses a reminder-first on-hit flow. By default,
Spectral Chains choices show the resolved grapple/method DC and the authored
grapple, shove, restraint, or reposition reminder without asking the player to
maintain creature records. The optional **Remember chained creatures** toggle
adds a compact name plus failed/succeeded outcome form for grapple, Chain
Imprisonment, and Chain Control; ordinary shove remains reminder-only.

Optional post-attack decisions appear in one compact side offer rather than
opening a modal automatically. It lists each eligible effect with an **Open**
control and keeps the triggering natural roll, total, and breakdown readable
while the dice toast is present and after it expires. The offer persists through
the damage roll; **Dismiss offers**, the next committed attack, or switching
characters removes it.
The roll context is highlighted separately from the available-effect list and
the dismiss action in both day and night mode; the panel remains nonblocking
and scrollable on a small screen.
Cancelling a pre-roll choice leaves the old offer intact. An opened choice still
uses the roll-aware full modal, but cancelling it does not spend a resource or
remove its offer. Other **Open** controls pause until that choice closes.
Applying an effect removes only that choice for that roll.
Eligibility is checked again on Open: for example, Cruel's critical-hit
temporary-HP die is no longer available if its once-per-turn die was spent on
damage first. Roll-changing fortune interventions remain blocking because later
critical-hit and on-hit decisions depend on their outcome.

### Barbarian Brutal Strike (XPHB and TGTT)

At Barbarian 9+, a qualifying Strength-based weapon or Unarmed Strike row has a
**Brutal Strike** control. On your turn, choose it to use Reckless Attack but
give up **all** sources of Advantage on that one attack. A Disadvantage source,
including Ctrl/Meta-click, disqualifies the choice even if Reckless would cancel
the roll to normal; Shift cannot restore Advantage after committing the choice.
An ineligible or already-used button press warns the player without rolling
or changing Reckless Attack. Use the separate **Reckless** button for an
ordinary Reckless attack instead.
The sheet asks you to confirm it is your turn because it does not track the
active creature in the encounter. Cancelling before the roll spends nothing.
After commitment the attack rolls one normal d20, the source-qualified use is
spent for this turn even on a miss, and attackers retain Advantage against you
until the start of your next turn. The receipt survives save/load and resets
at your next turn; an older active Reckless state alone is not another use.
Outside combat the same once-per-turn limit applies: open **Play Mode** and
click **Reset turn** when your next turn begins, without starting combat. This
reset saves the cleared turn receipt so a reload does not restore the spent use.
Forgone Advantage does not satisfy Sneak Attack or other follow-ups that
require an advantaged roll; another independent Sneak Attack trigger still can.

Click **Damage** for that same attack and confirm the hit before choosing the
target name and effect. A miss rolls no damage; closing the hit prompt leaves
the pending attack available for a retry. A confirmed hit adds 1d10 at
Barbarian 9-16 or 2d10 at 17+ of the attack's selected weapon/Unarmed damage
type. A critical hit doubles these extra dice. Choose Forceful or Hamstring at
9+, add Staggering and Sundering to the choices at 13+, or pick **two different**
effects at 17+. The result names the target and gives the effect's actual
duration/next-roll conditions. Forceful shows half the current walking Speed
in feet (rounded down); move the character and target manually. Track Speed
changes, saving throws,
and the next **other creature's** attack manually. The sheet does not create
or update enemy records, and the pending on-hit bonus is never saved: a later
attack, next turn, character switch, or reload cannot revive it. Ordinary PHB
Reckless remains limited to Strength melee *weapon* attacks; PHB Barbarians
use Brutal Critical, not this control.

Combat and Play Mode render the same opted-in records as a creature name,
Grappled/Restrained badges, the recurring force-damage reminder, chain capacity,
and Release. They deliberately do not expose size, distance, coordinates,
movement budgets, escape-roll resolution, or repeat-damage controls.
`CharacterSheetState` owns save/load and cleanup, while attack and damage math
stay identical with tracking on or off.

### Attack Bonus Calculation

```javascript
const attack = state.buildAutoAttackFromWeapon(weapon);
const breakdown = state.getAttackBonusBreakdown(attack);
const total = breakdown.total;
```

`CharacterSheetState.getWeaponAbilityResolution(attack)` is the shared ability
authority for attack cards, attack rolls, damage cards, and damage rolls. It
first resolves the normal weapon ability (`STR`, `DEX`, finesse, or another
explicit mode), then considers eligible alternate abilities. An alternate wins
only when its modifier is strictly higher; the result includes the selected
ability plus `source`, `sourceFeatureUid`, and a display attribution such as
`INT via Battle Ready`. `getWeaponAbilityMod(attack)` is the numeric wrapper.

EFA and TCE Battle Smith both publish a generic `attackAbility` effect for
magic weapons, but their exact source-qualified feature UIDs remain separate.
Battle Ready uses the shared `CharacterSheetItemUtils.isMagicWeapon` classifier,
so meaningful rarity/flags/bonuses, composed magic facts, and exact valid
Replicate Magic Item provenance qualify. A magical damage type alone does not.
Generated feature items fail closed when provenance is stale, malformed, or
owned by another feature. Removing the feature or magic fact therefore changes
the next display and roll immediately; no resolved ability is persisted.

```text
total = resolvedAbilityMod + profBonus + weaponBonus + featureAttackBonus + stateAttackBonus
```

`buildAutoAttackFromWeapon()` owns the canonical inventory-to-attack conversion.
Its `attackBonus` is **intrinsic/local only**: the source weapon's effective
magic bonus, upgrades, projected material effects, and custom flat bonus.

`getAttackBonusBreakdown()` then adds the character-facing layers exactly once:

- base ability, with finesse resolved before alternate-ability choices;
- the single best eligible substitution (for example, Lies or Bladesong);
- proficiency;
- unconditional feature modifiers;
- active-state modifiers;
- equipped non-weapon item bonuses whose authored scope matches the attack.

The returned buckets are used by Overview, Combat, Play Mode, PDF export, and
NPC export. Consumers must not re-read `bonusWeapon`, upgrades, or material
bonuses from `sourceItem`, because those values are already folded into the
attack descriptor. Roll-only conditionals, ammunition, tactical toggles,
one-shot bonuses, and exhaustion remain outside the standing total.

Signed string bonuses such as `"+2"` are normalized to numbers at the state
boundary. A non-weapon item that repeats one bonus through both structured fields
and `effects[]` contributes only once. Weapon-local bonuses never leak to another
weapon, while broadly authored equipment such as an Ioun Stone can contribute
through the external-item bucket.

### Attack Reach

`getAttackRangeProjection(attack, {meleeReach, isOwnTurn})` is the shared display
projection. A structured weapon reach is combined with the character's reach
above the normal 5-foot baseline, then with attack-local reach. An
`onYourTurn` local bonus is omitted off-turn. The Reach property adds 5 feet only
when the attack has no authored structured reach.

Thrown uses retain their thrown range and return no melee reach. An attack-local
reach value therefore cannot leak to another weapon; a character-wide boon still
adds to each eligible melee attack independently. Spell attacks, including
ranged spells with a distance such as "60 ft." and melee spell attacks with
touch range, keep their authored range even when an equipped item grants
additional melee reach.

TGTT's Rope Dart remains a martial melee weapon in the item catalog, but its
Special rule requires **every** attack (even at 5 feet) to use the Thrown property.
Equipping it builds a ranged, thrown attack with a 15/30-foot range and Finesse
(the better of STR/DEX); ordinary thrown melee weapons still default to melee.
The sheet shows the rope-retrieval rule as an attack reminder, without tracking
where the blade lands or automatically retrieving it. Its Entangling mastery
references `Entangling|GrimHollowPG24` from the external Grim Hollow Player's
Guide (2024) brew in `homebrew/index.json`. The mastery is linked only when
that source is loaded; otherwise its name stays visible without a broken hover.
The sheet does not substitute another mastery effect or automate Entangling.

### EFA Battle Smith Arcane Jolt

Arcane Jolt is one source-qualified post-hit transaction shared by the
summoner's attacks and Steel Defender operations. Combat registers one
`efaArcaneJolt` entry in `_getPostAttackHooks()`. Its predicate accepts only a
live inventory attack whose exact `sourceItem.id` resolves to a magic weapon
through `CharacterSheetState.isMagicWeapon()`. Spell attacks, mundane weapons,
removed items, and generated rows with stale, malformed, or wrong-owner
provenance fail closed. Because the sheet does not know the target's AC, the
handler first asks whether the attack hit; a miss never opens or spends Arcane
Jolt.

The defender route begins only after
`CharacterSheetPage.pUseCompanionOperation()` returns a committed,
hit-confirmed `forceEmpoweredRend` result for the exact owned EFA Steel
Defender. Desktop and Play Mode already delegate to that Page method, so both
routes call the same `pOfferEfaArcaneJolt()` modal rather than maintaining
renderer-specific decisions.

The compact modal shows remaining uses and the once-per-turn status, then
offers **Skip**, **Destructive**, and **Restorative**:

- **Destructive Energy** rolls `2d6` Force damage, or `4d6` at EFA Artificer
  15, against the target hit by the originating attack. It returns a separate
  damage result and never edits or rerolls the base hit.
- **Restorative Energy** requires an explicit character, companion, object, or
  external target; visibility confirmation; and a distance of at most 30 feet
  measured from the attack target. Character/companion/object HP is mutated and
  clamped atomically. External creatures/objects return a manual-application
  result. Dead or vanished companions are rejected; Arcane Jolt never revives
  or changes lifecycle state.

The modal uses the shared `CharacterSheetModal` keyboard contract: focus starts
on the attack-target field, stays trapped, Escape/Skip resolve as an explicit
no-spend cancellation, and close restores focus to the invoking attack or
companion control. Because the underlying renderer may refresh before Jolt
opens or closes, both routes also provide a stable replacement-target getter.
Resource/busy updates use a polite atomic status; validation and transaction
errors keep the dialog open and focus an assertive error region. The existing
combat-target mobile classes stack controls into one column with 44px action
targets.

`CharacterSheetState.pUseEfaArcaneJolt()` preflights the effect, trigger,
target acknowledgement, roll, exact resource, and shared per-turn receipt
before mutation. It commits one use and one receipt. A later modeled-HP or
publication failure restores the resource snapshot, target HP snapshot, and
exact receipt and returns the explicit rollback outcomes. Both trigger sources
use the same key, so a summoner Jolt blocks a defender Jolt and vice versa until
`resetTurnEconomy()`; changing `combatRound` does nothing.

### Rolling Attacks

Shift adds advantage; Ctrl or Command adds disadvantage. A key does not
override another source. The Sheet combines eligible effects, keys and the
2014 attack tier (exhaustion 3+), applies removals, then rolls once. Any
advantage and any disadvantage together mean one die. Attack rolls never
receive the optional Thelemar natural-face adjustment. For the individual
callers, rerolls and exceptions see the [player d20 audit](player-d20-audit.md).

### Critical Hit Detection

Accounts for features like Champion's Improved/Superior Critical — **scoped
to weapon and Unarmed Strike attacks only**, so spell attacks never inherit
a widened crit range:

```javascript
const critRange = state.getCriticalRange({attack});
const isCritical = roll >= critRange;
```

`getCriticalRange({attack, kind, includeItemThreshold})` lives on
`CharacterSheetState` and is the single source of truth for "what beats a
natural 20 for this specific attack." Item thresholds are read only from that
attack's source weapon. Champion-style features, active states, and stance
effects are then composed according to their authored weapon/range scope, with
any stated minimum threshold enforced. Spell attacks pass `{kind: "spell"}` and
never inherit weapon-only critical ranges, including when rolled directly from
the Spells tab or while casting.

### Rolling Damage

The Combat attack row's **Damage** button rolls normal damage on click. Hold
**Shift** while clicking it to roll critical damage: the same damage pipeline
doubles ordinary damage dice once, includes crit-only riders once, and leaves
flat bonuses unchanged. Keyboard users can press **Shift+Enter** on the focused
button. The hint above the attack list and the button's accessible label
describe the shortcut. On touch devices, long-press the attack row and choose
**Roll Critical Damage** instead. A critical damage roll is not an attack roll
and does not create critical-hit post-attack offers; those still depend on the
actual attack d20.

The Combat damage badge and damage roller share the same base damage expression.
Auto-generated weapon attacks resolve the selected hands/shield profile, Monk
Martial Arts substitution, and upgrade die increases over material-projected dice.
Explicit weapon damage overrides and custom attack expressions remain authoritative.
Inventory lists the item's own dice (including both versatile options), so it can
legitimately differ from a Monk's substituted die or an explicit attack override.
The badge shows normal damage; critical doubling and optional riders apply when rolling.

```javascript
// Combat's delegated button handler passes the gesture to the same roll path:
this._rollDamage(attackId, event.shiftKey);

// In _rollDamage, base dice and ordinary riders use isCrit:
const damageRoll = rollTypedDamage(damageExpression, weaponDamageType);
const riderRoll = this._parseDamage(rider.dice, isCrit && !criticalOnly);
}
```

---

## Initiative

### Rolling Initiative

Initiative is a Dexterity check. Overview and Combat use `getInitiativeModifiers`
to offer conditional Dex check and initiative bonuses together, including
flat-only choices. Cancelling rolls no dice and triggers no recovery.
`getInitiativeRoll` adds the selected adjustment to `state.getInitiative()` once and
keeps both sides of a cancellation until keys and removals have been applied.
The standing `getInitiativeRollMode()` (also used by NPC export) is not the
player roll. The 2014 check tier begins at exhaustion 1, not 3.

### Initiative Modifiers

`CharacterSheetState.getInitiative()` assembles the flat pre-exhaustion modifier:
the Dexterity modifier, Jack of All Trades when applicable, custom initiative
modifiers, named feature bonuses, and equipped item-material bonuses.
`getInitiativeBreakdown()` separates the intrinsic (`canonical`) portion from the
situational effective total and applies exhaustion only to that effective total.

Existing enabled, unconditional named modifiers in the cached initiative
channel are itemized through `_getInitiativeNamedModifierComponents()` using
the same live-value resolver as the producer. This includes `initiative`,
`check:all` and `d20:all`; their sum is subtracted from the cached channel to
leave only a genuine residual **Custom Modifier** row. Opposing named rows
remain visible even when their net contribution is zero.

Alert therefore names its existing bonus accurately: **PHB Alert adds +5**;
**XPHB Alert adds the current proficiency bonus**. Exact feat ownership is
resolved from the existing source-feature ID, including older parser-owned
rows without `sourceType`. No effect is registered again or added twice,
and these cached-channel contributions remain effective-only, not canonical.
Disabled ordinary modifiers do not contribute. Conditional grants are not
standing bonuses; the result names the ones the player selected.

Temporal Awareness adds the **current Intelligence modifier once**, including
zero or negative modifiers. Rakish Audacity similarly adds the current Charisma
modifier once. Both are intrinsic live bonuses, not additional cached custom
modifiers. Their exact catalog owners suppress only the duplicate parsed or
registry initiative effect; other effects and same-named homebrew remain intact.
Dread Ambusher remains an independent live Wisdom bonus.

Class-effect reconciliation removes old ability-derived copies only when their
exact source-feature ID, catalog identity, and generated signature prove ownership.
Historical full ability names such as `intelligence` are recognized alongside
`int`. Numeric or owner-less legacy amounts are not assumed to be copies: they
remain effective adjustments, with an actionable console warning when their
generated history is ambiguous. Such retained rows may still need manual review.

`customModifiers.initiativeAdjustment` preserves the initiative-only raw scalar
remainder across reconciliation and saved reloads. The existing
`setCustomModifier("initiative", value)` API still sets the cached-channel total;
its adjustment is that total minus the current standing named contributions.
Old saves without an adjustment subtract the named amounts the old cache
included, so a previously included conditional does not turn into a manual
bonus. They retain the unassigned remainder without inventing a feature
owner. A nonzero legacy remainder beside proven generated copies may
represent a user adjustment or a stale ability cache; the migration warns rather
than guessing which it was. Other custom-modifier channels are unchanged.

The Features tab calls `_refreshFeatDependentSections()` after both acquisition
and removal. Besides scores, saves, and skills, it repaints combat stats so the
initiative value and named tooltip change immediately, without a reload.
Closing the stored-score editor also repaints initiative so live INT/CHA changes
update the card and breakdown immediately.

```javascript
const breakdown = state.getInitiativeBreakdown();
// {
//   canonical, // intrinsic flat modifier
//   total,     // effective flat modifier after situational penalties
//   components: [{name, value, icon, isCanonical}],
//   diceBonuses: [{source, dice, sign}],
// }
```

The Overview initiative card formats this breakdown into the same native hover
tooltip used by skill rows. The tooltip lists every named contribution, any
roll-time bonus dice, the effective total, and the intrinsic total when those
two values differ. Clicking the card still rolls initiative.

Regression coverage uses real catalog acquisition, two save/load/reconcile
cycles, score changes, exact removal, down-level and subclass Respec. Both actual
roll handlers must match the effective breakdown total, applying exhaustion
once, before any selected adjustments or extra dice.
`initiative-feature-ownership.spec.ts` verifies the real PHB Chronurgy
Builder/LevelUp path, displayed value and tooltip, ability edits, actual roll
control and two persisted browser reloads. The existing TGTT Chronurgy matrix's
skipped, minimum-only Temporal Awareness probe does **not** certify this fix.

> **Note:** Buff *dice* bonuses such as **Gift of Alacrity** (`1d8` initiative) are
> **not** added here as a flat number. Because they are a random die they can't
> collapse into the canonical modifier — instead `getRollBonusDiceFromStates("initiative")`
> surfaces them and `_rollInitiative` rolls the die into the roll total at roll
> time (see [Spellcasting → Buff dice on d20 rolls](./07-spellcasting.md#buff-dice-on-d20-rolls-rollbonus--rollpenalty)).

---

## Death Saves

### Tracking Death Saves

```javascript
// In CharacterSheetState
_data.deathSaves = {
    successes: 0,  // 0-3
    failures: 0,   // 0-3
};
```

### Rolling Death Saves

The Sheet button and mobile Quick Actions use `_onDeathSave` (only at 0 HP).
Combat's `_rollDeathSave()` also uses `rollDeathSave` in `charactersheet-d20.js`.
Explicit success/failure marks and Play pips are manual; they do not draw dice.

### Special Death Save Rules

Use the **kept face** for the natural rules: a 1 marks two failures; a 20
(18–20 with Defy Death) restores 1 HP and resets the marks. Otherwise grade
the adjusted **total** at 10. Disciplined Survivor can add proficiency. Apply
the save tier or the flat exhaustion penalty, never the generic Thelemar
natural 1/20 adjustment. Three ordinary successes are not a natural 20.

---

## Conditions

### Standard D&D Conditions

```javascript
static CONDITION_EFFECTS = {
    blinded: {
        name: "Blinded",
        icon: "👁️‍🗨️",
        effects: [
            {type: "disadvantage", target: "attack"},
            {type: "advantage", target: "attacksAgainst"},
            {type: "autoFail", target: "check:sight"},
        ],
    },
    charmed: {
        name: "Charmed",
        icon: "💕",
        effects: [
            {type: "cantAttack", target: "charmer"},
            {type: "advantage", target: "social:charmer"},
        ],
    },
    deafened: {
        name: "Deafened",
        icon: "🔇",
        effects: [
            {type: "autoFail", target: "check:hearing"},
        ],
    },
    frightened: {
        name: "Frightened",
        icon: "😨",
        effects: [
            {type: "disadvantage", target: "attack:frightener"},
            {type: "disadvantage", target: "check:frightener"},
            {type: "cantApproach", target: "frightener"},
        ],
    },
    grappled: {
        name: "Grappled",
        icon: "🤼",
        effects: [
            {type: "speed", value: 0},
        ],
    },
    incapacitated: {
        name: "Incapacitated",
        icon: "💫",
        effects: [
            {type: "cantAct", target: "actions"},
            {type: "cantAct", target: "reactions"},
        ],
    },
    invisible: {
        name: "Invisible",
        icon: "👻",
        effects: [
            {type: "advantage", target: "attack"},
            {type: "disadvantage", target: "attacksAgainst"},
        ],
    },
    paralyzed: {
        name: "Paralyzed",
        icon: "⚡",
        effects: [
            {type: "incapacitated"},
            {type: "autoFail", target: "save:str"},
            {type: "autoFail", target: "save:dex"},
            {type: "advantage", target: "attacksAgainst"},
            {type: "autoCrit", target: "hitsWithin5ft"},
        ],
    },
    petrified: {
        name: "Petrified",
        icon: "🗿",
        effects: [
            {type: "incapacitated"},
            {type: "resistance", target: "all"},
            {type: "immunity", target: "poison"},
            {type: "immunity", target: "disease"},
        ],
    },
    poisoned: {
        name: "Poisoned",
        icon: "🤢",
        effects: [
            {type: "disadvantage", target: "attack"},
            {type: "disadvantage", target: "check:all"},
        ],
    },
    prone: {
        name: "Prone",
        icon: "🛌",
        effects: [
            {type: "disadvantage", target: "attack"},
            {type: "advantage", target: "attacksWithin5ft"},
            {type: "disadvantage", target: "attacksBeyond5ft"},
        ],
    },
    restrained: {
        name: "Restrained",
        icon: "⛓️",
        effects: [
            {type: "speed", value: 0},
            {type: "disadvantage", target: "attack"},
            {type: "disadvantage", target: "save:dex"},
            {type: "advantage", target: "attacksAgainst"},
        ],
    },
    stunned: {
        name: "Stunned",
        icon: "😵",
        effects: [
            {type: "incapacitated"},
            {type: "cantMove"},
            {type: "autoFail", target: "save:str"},
            {type: "autoFail", target: "save:dex"},
            {type: "advantage", target: "attacksAgainst"},
        ],
    },
    unconscious: {
        name: "Unconscious",
        icon: "😴",
        effects: [
            {type: "incapacitated"},
            {type: "cantMove"},
            {type: "prone"},
            {type: "autoFail", target: "save:str"},
            {type: "autoFail", target: "save:dex"},
            {type: "advantage", target: "attacksAgainst"},
            {type: "autoCrit", target: "hitsWithin5ft"},
        ],
    },
};
```

### Exhaustion on player skill checks

Overview, Abilities, Play and skills rolled with a different ability all use
`_rollSkillCheck`. Exhaustion never changes the stored skill bonus. For a +5
skill at exhaustion level 2, with 12 and 2 available:

| Sheet rules | Dice and adjustment | Result against DC 10 |
|---|---|---|
| 2014 | From level 1, roll two d20s and keep the lower one. No flat penalty. | 2 + 5 = 7, failure |
| 2024 | Roll one d20 and subtract 2 per level. | 12 + 5 − 4 = 13, success |
| Thelemar | Roll one d20 and subtract 1 per level. | 12 + 5 − 2 = 15, success |

With 2014 exhaustion, Shift adds advantage and cancels disadvantage, so the
same check uses just the first die. Poisoned or Ctrl/Command does not add a
third die. Only chosen conditional effects count. The skill, the ability
actually used and any linked tool can also remove advantage or disadvantage
before the dice are rolled. This describes rolled skills, not passive scores
or separate tool checks. See the [tier table](../partytracker/06-engine.md#exhaustion)
for the full rules and the [Sheet exhaustion contract](13-tgtt-thelemar-homebrew.md#exhaustion-contract-phase-1-doctrine)
for flat penalties and DCs.

### Explaining a skill check

In **Overview → Skills**, open **Explain a skill check** and select a skill.
This does not roll, spend a resource or change proficiency. **Base** lists the
standing contributions. **Now** appears when there are adjustments, such as
an item bonus or a flat exhaustion penalty. The dice instructions describe
an ordinary click, before modifier keys or optional choices. Extra dice are
listed separately, not added to the flat modifier in advance.

Clicking the skill still rolls it. The result and **Roll History** keep the
sources for that particular roll, including modifier keys, removals, and
why advantage and disadvantage cancelled. “Selected” and “Not selected”
describe the picker decision, not extra numbers to add to the result.
Declined dice choices can explain the mode, but a flat bonus appears in the
receipt only when applied. For example, a +5 Survival check with a 12 fails
DC 18 at 17. Choosing a +2 Compass bonus makes it 19 for this check only.
The log is in memory only. A missing or inconsistent breakdown is reported
as unavailable rather than replacing the roll with a guessed value.

### Reading a check, save or weapon result

Standard ability checks, saving throws and weapon attacks (Overview and
Combat) also keep their explanations in **Roll History**. **Base** shows
the ability on a check, the ability and any proficiency on a save, or the
standing weapon bonus on an attack. **Now** is the adjusted modifier, not
another bonus. For example, with +6 to hit, choosing +2 makes **Now +8**.
A roll of 12 totals **20**, before any extra dice. **To hit** does not
explain or modify damage.

On a standard weapon attack, the picker includes matching melee or ranged
choices and uses the ability actually chosen for that weapon. A selected
bonus die is rolled once and shown next to its source, separately from
active effects such as Bless. It changes the attack total, not the standing
bonus or damage. Cancelling the picker rolls nothing.

The reasons beside the dice describe the original roll. If Extra Luck
cancels disadvantage, **Initial roll** keeps both faces and the note says
which die replaced the result. A separate reroll such as Indomitable has
its own entry. Opening the log never rerolls or spends a use.

### Managing Conditions

The Combat **Add** button delegates to Page `_onAddCondition()`, the same picker
used elsewhere on the sheet. Its **Cancel** and **Apply** actions stay in the
native modal footer; only the condition list scrolls, keeping Apply reachable on
short or narrow screens.

Search and source/category filters retain a selected condition only while it is
visible and applicable. Hidden selections clear immediately, and Apply rechecks
visibility and immunity before mutating State. The optional Priority source
control is used only when available; empty source lists do not prevent the
picker opening.

Successful application refreshes and saves the sheet. State refusal stays
visible rather than reporting success, repeated clicks cannot apply twice, and
Cancel/Escape change nothing. Every close path removes the picker's listeners
and restores focus.

---

## Combat Methods (TGTT Stamina System)

The sheet supports the "Trials & Treasures" (TGTT) combat methods system, which uses stamina points.

### Stamina Pool

```javascript
// In state
_data.stamina = {
    current: 0,
    max: 0,  // Typically = proficiency bonus
};
```

### Combat Methods

Method degree and Stamina cost are independent. The sheet uses the authored
`staminaCost` for fixed-cost methods, preserves explicit zero-cost methods, and
parses an authored range such as `1-3 Stamina Points` for methods whose effect
scales with the amount spent. Degree is never used as a payment fallback.

Normal Combat and Play Mode share the same transaction:

1. Resolve the learned method and validate focus/stance gates.
2. Ask for a variable-cost amount, if required. Cancelling changes nothing.
3. Verify Stamina or the existing Monk ki/focus fallback before rolling or applying effects.
4. Resolve any data-authored random outcome.
5. Spend the selected resource exactly once, dispatch the effect, and save the character.

Blocked actions do not spend resources, roll random outcomes, write activity,
or partially mutate method state. Random target effects such as Spell
Shattering Strike are transient reminders; they are not persisted as conditions
on the player character.

### Spending and correcting counters

Combat checks the action and the full price before use. A linked custom
ability that costs two points is unavailable with one left; **+** restores
one point. A Fighter's Second Wind result shows the roll and actual HP change
after the cap. Its pip is a correction only: it never rolls healing.

Using Bardic Inspiration can also spend an optional rider's own use. Both
balances are checked after the last choice and paid together. This differs
from arming Destructive Wrath: that reserves no Action and spends Channel
Divinity only on eligible damage. A triggered feat die likewise belongs to
the qualifying roll, not a generic Use button. See [counter ownership and
save failures](04-state-management.md#resource-mutations-and-manual-rendering).

---

## Combat Tab Rendering

The combat tab displays:

1. **Attacks Section**: All configured attacks with roll buttons
2. **Initiative**: Current initiative with roll button
3. **Active States**: Current toggles (Rage, Bladesong, etc.)
4. **Conditions**: Active conditions with effects
5. **Death Saves**: Tracker with success/failure buttons
6. **Combat Spells**: Quick access to commonly used combat spells
7. **Defenses**: AC, resistances, immunities, and vulnerabilities

```javascript
renderCombatTab() {
    this.renderAttacks();
    this.renderInitiative();
    this.renderCombatStates();
    this.renderCombatConditions();
    this.renderDeathSaves();
    this.renderCombatSpells();
    this.renderCombatDefenses();
}
```

### Editing Damage Defenses

The Defense card's **Edit** action manages only player-authored damage
resistances, immunities, and vulnerabilities. These values persist under
`manualDefenses`; class, species, feature, item, upgrade, and active-state
defenses remain in their existing automatic channels.

Fixed damage resistances, immunities, and vulnerabilities are read directly from
the saved species and subrace. They appear as named automatic sources and apply to
typed damage without re-creating the character. A legacy flat copy doesn't add a
second generic source. Species choice and conditional objects aren't applied as
fixed defenses.

`getDefenseBreakdown()` keeps every owner visible even when multiple sources
grant the same damage type. `getEffectiveDefenses()` deduplicates those entries
for rules calculations and display. Removing a manual entry therefore cannot
remove an overlapping automatic defense. Every modal mutation rerenders the
Combat, Overview, and main defense summaries and saves immediately.

---

## Integration Points

### With CharacterSheetState

```javascript
// Read attack data
const attacks = this._state.getAttacks();

// Get computed values
const ac = this._state.getAc();
const initiative = this._state.getInitiativeMod();

// Check active states
const isRaging = this._state.isStateTypeActive("rage");

// Get feature calculations
const calc = this._state.getFeatureCalculations();
```

### With CharacterSheetSpells

```javascript
// Cast combat spell
async _castCombatSpell(spellId) {
    if (this._page._spells) {
        await this._page._spells._castSpell(spellId);
        this.renderCombatSpells();
    }
}
```

### With Main Page

```javascript
// Save after changes
this._page.saveCharacter();

// Delegate condition management
this._page._onAddCondition?.();
```

---

## Conditional Modifier Picker (Pre-Roll Flow)

The following roll sites use the same pre-roll picker pattern to let the player opt in to conditional modifiers:

| Roll site | Line | Notes |
|---|---|---|
| `_rollAbilityCheck` | ~L8957 | Probes `check:<ability>` |
| `_rollSavingThrow` | save handler | Adds only selected flats to the standing save, including on an Indomitable reroll; preserves Evasion passive alert |
| `_rollInitiative` | Overview and Combat | Unions `check:dex` and `initiative` by source before bonus dice or recovery |
| `_rollSkillCheck` | skill check helper | Probes `skill:X`, `check:<effective ability>` and any linked `tool:<canonical-key>`, dedupes by ID |
| `_rollToolCheck` | current tool-check helper | Probes `tool:<canonical-key>` and `check:<ability>`; paired skill proficiency supplies advantage |
| `_rollSpellAttack`, `_rollSpellsTabAttack` | Quick-roll badges | Query `attack:spell`, not every melee and ranged effect |
| `_rollAttack` | Page and Combat | Adds picked flats to `getAttackBonusBreakdown().total`, not the entire aggregate. Standard weapons also roll selected bonus dice. |
| `pGetConcentrationCheck` | concentration helpers | Unions CON-save and concentration channels; returns selected canonical info or `null` on cancellation, without rolling or changing concentration |

### Picker UI — `_pPickConditionalModifiers({rollLabel, conditionalsAvailable})`

Defined at ~L8960. Modal with one row per available conditional:

- Checkbox + clean source name + colored chip (Advantage = green, Disadvantage = red, `+N` or `+dN` = indigo)
- Natural context sentence beneath it (`Applies against poison.`, `Applies while concentrating.`)
- "Apply all" / "Apply none" buttons
- Actions: **Cancel** (abort the roll), **Skip** (roll with zero conditionals applied), **Apply selected**

Skipped silently when `conditionalsAvailable` is empty **or** `settings.skipConditionalPrompt === true`. Returns `{appliedConditionalIds: Set<string>, applied: Array<Entry>, cancelled: boolean}`.

The picker reads `sourceName`, a display-only projection which removes only the
exact `: <condition>` suffix added by prose registration. Stored names and
conditional IDs are unchanged.

Concentration consumers display applied named sources in the modal and result
history, and pass both raw advantage/disadvantage flags to the existing shared
d20 roller. The same modifier/die reached through multiple concentration channels
is counted once; distinct sources still stack. Empty candidates take a no-modal
fast path, and skipping prompts never opts into conditional effects.

### Active-form reactions

Zodiac constellation child features are usable only in their corresponding active
form. Combat action-economy, generic ability/classification surfaces, and stale
action-use controls consult `state.isFeatureActiveForCurrentForm(feature)`.
Beaver therefore disappears while inactive or in another constellation, including
after switching, dismissal, expiry, or reload. The check is subclass-qualified;
ordinary reactions and independent same-named features are unaffected.

### Result Note Format — `_formatAppliedConditionalsNote(applied)`

Skill, ability, save and weapon receipts label picker choices **Selected** and
declined dice choices **Not selected**. For other rolls using `_formatAppliedConditionalsNote`,
each opted-in conditional contributes one line prefixed with ⚡:

```
⚡ Advantage from Dauntless Heritage against being frightened
⚡ +2 from Stout Resilience against poison
⚡ +d10 from Poison Expert against poison
```

### Settings Toggle

The dice settings dropdown (in `charactersheet.html` near L256) has a **"Skip conditional prompts"** checkbox wired to `settings.skipConditionalPrompt` (`_initDicePicker`, ~L8336). Toggled at runtime; persists with the character.

---

*Previous: [Feature Calculations](./05-feature-calculations.md) | Next: [Spellcasting](./07-spellcasting.md)*


## Data-driven attack allowances and target riders

Attack-action allowances apply to every qualifying feature attack. Chained Fury
Unchained Fury grants a third attack only while every Attack-action attack uses
Manifest Chains; mixed sequences return to the normal allowance. Chained Fury
adds target-effect metadata only while its optional tracker is enabled. Its
compact modal records identity and explicit save outcomes, and the feature
handler persists only successful grapple/restraint states. The final grapple DC
is assigned after Combat Method resolution so spellcasting-aware Hexblade and
Bladesinger overrides are respected.
