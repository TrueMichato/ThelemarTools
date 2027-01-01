# Components Reference

This document provides a detailed reference for each component in the character sheet system.

## CharacterSheetPage

**File**: `js/charactersheet/charactersheet.js`  
**Lines**: ~5,861  
**Role**: Main Controller

### Constructor

```javascript
constructor() {
    this._state = new CharacterSheetState();
    this._builder = null;
    this._combat = null;
    this._spells = null;
    this._inventory = null;
    this._features = null;
    this._rest = null;
    this._export = null;
    this._levelUp = null;
    this._layout = null;
    
    // Data caches
    this._races = [];
    this._classes = [];
    this._subclasses = [];
    // ... more caches
}
```

### Key Methods

| Method | Description |
|--------|-------------|
| `pInit()` | Async initialization - loads data, creates UI, initializes modules |
| `_pLoadData()` | Loads all 5etools JSON data files |
| `_initUi()` | Creates DOM elements for the sheet |
| `_initEventListeners()` | Binds all event handlers |
| `getState()` | Returns the CharacterSheetState instance |
| `saveCharacter()` | Persists the current character to IndexedDB with a synchronous recovery mirror |
| `_pLoadCharacter(id)` | Loads a character by ID and selects its dropdown option after async work commits |
| `renderAll()` | Re-renders entire UI |
| `rollDice(count, sides)` | Utility for dice rolling |

On startup, the saved-character list is populated before the URL character
finishes loading. `_pLoadCharacter(id)` sets the select's **value** to the
committed loaded ID after its async work, including when recovery from the
active-character mirror supplies an option absent from the initial list.
Choosing **New draft** clears the selection and starts a separate character.
Switching saves the previous character first unless it is an untouched draft.

### Standard Sheet on a phone

**Characters** opens the local library. The wrench (**More**) in the header
reveals the management tools, including **Roll Log** and **Settings**. It is
separate from **More** in the bottom tab bar, which lists additional tabs.
The header keeps its open or closed state when moving between desktop and
phone. At larger text sizes the tools wrap; scroll down, not sideways.

**Roll Log** marks unread rolls as seen. The list scrolls independently;
**Close** or Escape inside the log returns focus to its button, or to **More**
if the screen narrowed and hid the button. Roll history belongs to this tab
and clears on reload.

On Overview, edit current or temporary HP directly, or enter an amount and
choose **Damage**. If a concentration check opens, its editable DC and all
three choices stay in the dialog. The choices wrap below the explanation on
narrow screens.

### Data Caches

The page maintains caches for quick access to 5etools data:

```javascript
this._races = [];              // All races/species
this._classes = [];            // All classes
this._subclasses = [];         // All subclasses
this._classFeatures = [];      // All class features
this._subclassFeatures = [];   // All subclass features
this._backgrounds = [];        // All backgrounds
this._spellsData = [];         // All spells
this._itemsData = [];          // All items
this._featsData = [];          // All feats
this._optionalFeaturesData = []; // Invocations, maneuvers, etc.
this._skillsData = [];         // Skill definitions
this._conditionsData = [];     // Condition definitions
this._languagesData = [];      // Language definitions
```

---

## CharacterSheetState

**File**: `js/charactersheet/charactersheet-state.js`  
**Lines**: ~16,315  
**Role**: Data Model & Calculation Engine

### Data Structure

```javascript
this._data = {
    // Basic Info
    name: "",
    race: null,
    background: null,
    alignment: "",
    
    // Classes
    classes: [],  // [{name, level, subclass, source, hitDiceUsed}]
    
    // Ability Scores
    abilityScores: {
        str: {base: 10, racialBonus: 0, asiBonus: 0, miscBonus: 0},
        dex: {base: 10, racialBonus: 0, asiBonus: 0, miscBonus: 0},
        // ... con, int, wis, cha
    },
    
    // Hit Points
    hp: {current: 0, max: 0, temp: 0},
    hitDice: [],  // [{type: "Fighter", die: 10, max: 1, current: 1}]
    
    // Death Saves
    deathSaves: {successes: 0, failures: 0},
    
    // Proficiencies
    savingThrowProficiencies: [],
    skillProficiencies: [],
    toolProficiencies: [],
    languageProficiencies: [],
    weaponProficiencies: [],
    armorProficiencies: [],
    
    // Expertise
    skillExpertise: [],
    
    // Spells
    spellSlots: {},       // {1: {max: 4, current: 4}, ...}
    pactSlots: {},        // Warlock pact magic
    knownSpells: [],
    preparedSpells: [],
    
    // Inventory
    items: [],
    currency: {cp: 0, sp: 0, ep: 0, gp: 0, pp: 0},
    
    // Features
    features: [],
    feats: [],
    
    // Active States
    activeStates: [],     // Rage, Bladesong, etc.
    conditions: [],       // Blinded, Poisoned, etc.
    
    // Custom Modifiers
    customModifiers: {
        ac: 0,
        initiative: 0,
        speed: {walk: 0, fly: 0, swim: 0, climb: 0},
        // ... more
    },
    
    // Attacks
    attacks: [],
    
    // Notes
    notes: "",
    
    // Resources
    resources: [],        // Custom trackable resources
};
```

### Static Properties

#### ACTIVE_STATE_TYPES

Predefined toggle states with their effects:

```javascript
static ACTIVE_STATE_TYPES = {
    rage: {
        id: "rage",
        name: "Rage",
        icon: "💢",
        effects: [
            {type: "advantage", target: "check:str"},
            {type: "advantage", target: "save:str"},
            {type: "resistance", target: "damage:bludgeoning"},
            // ...
        ],
        duration: "1 minute",
        endConditions: ["No attack for 1 turn", "Unconscious"],
    },
    bladesong: { /* ... */ },
    combatStance: { /* ... */ },
    // ... more state types
};
```

#### CONDITION_EFFECTS

Standard D&D conditions and their mechanical effects:

```javascript
static CONDITION_EFFECTS = {
    blinded: {
        name: "Blinded",
        icon: "👁️‍🗨️",
        effects: [
            {type: "disadvantage", target: "attack"},
            {type: "advantage", target: "attacksAgainst"},
        ],
    },
    // ... more conditions
};
```

### Key Instance Methods

#### Basic Getters/Setters

```javascript
// Name
getName()
setName(name)

// Race
getRace()
setRace(race)

// Classes
getClasses()
addClass(classObj)
removeClass(className)
getTotalLevel()
getClassLevel(className)
```

#### Ability Scores

```javascript
// Get total score (base + all bonuses)
getAbilityScore(ability)  // e.g., getAbilityScore("str")

// Get modifier (Math.floor((score - 10) / 2))
getAbilityMod(ability)

// Read-only score provenance; null amounts mean applied gains are unknown.
getAbilityScoreBreakdown(ability) // {ability, total, components, provisional?, notes?}

// Set components
setAbilityBase(ability, value)
setAbilityRacialBonus(ability, value)
setAbilityAsiBonus(ability, value)
setAbilityMiscBonus(ability, value)
```

Hover the **score** (not the check modifier), focus it with the keyboard, or
tap it to inspect the same breakdown in Manager's compact grid, ability hero
cards, and Play Mode. Enter/Space pins the detail; Escape dismisses it.
Check and Save actions remain separate. The Edit Ability Scores dialog shows
the same detail, while its **stored score** input still edits the mutable base,
including acquired ASI/feat increases; live origin/item/feature bonuses are
separate.

Each evidenced ASI and feat acquisition has its own source/owner/level row.
Actual capped receipts can show `+0` with evidenced requested/max context.
Unknown amounts appear under **Sources with unrecorded amounts**, not in the
arithmetic list. **Score before recorded increases** is the current stored
base minus verified increases, not a proved original allocation.
**Saved bonus (history incomplete)** identifies a live bonus with incomplete
history. **Starting score** requires an observed creation snapshot that still reconciles
with the applied acquisitions. Unplaced feats retain proven own deltas but say
**level unrecorded**. Page's `_getAbilityScoreDisclosureRows()` supplies the same
numeric rows, source notes, cap explanations and provisional-source recovery to
Manager, hero/edit disclosures and Play Mode. PHB Champion uses max24; the
XPHB feature (also inherited by TGTT) uses max25. A genuinely unresolved source
keeps compatibility reads/rolls available with a visibly provisional total.

#### Computed Values

```javascript
// Proficiency bonus based on total level
getProficiencyBonus()

// Armor Class (complex calculation)
getAc()

// Initiative modifier
getInitiativeMod()

// Spell save DC for a class
getSpellSaveDc(className)

// Spell attack bonus for a class
getSpellAttackBonus(className)

// Passive scores
getPassivePerception()
getPassiveInvestigation()
getPassiveInsight()
```

#### Feature Calculations

The most important method for class mechanics:

```javascript
getFeatureCalculations() {
    // Returns object with all computed class features:
    // - Barbarian: rageDamage, ragesPerDay, brutalCritical
    // - Monk: martialArtsDie, kiPoints, kiSaveDc
    // - Fighter: superiorityDice, secondWindHealing
    // ... etc for all classes
}
```

#### Active States

```javascript
// Add a new active state
addActiveState(stateTypeId, options)

// Remove/deactivate
removeActiveState(stateId)
deactivateStatesByType(stateTypeId)

// Query
isStateTypeActive(stateTypeId)
getActiveStates()
getActiveStateEffects()
```

### Static Utility Methods

```javascript
// Parse feature text for limited uses
static parseFeatureUses(text, getAbilityMod, getProfBonus)

// Parse effects from description
static parseEffectsFromDescription(description)

// Detect if feature is activatable
static detectActivatableFeature(feature)

// Analyze toggle-ability
static analyzeToggleability(text)

// Summarize effects for display
static summarizeEffects(effects)
```

---

## CharacterSheetBuilder

**File**: `js/charactersheet/charactersheet-builder.js`  
**Lines**: ~5,783  
**Role**: Character Creation Wizard

### Wizard Steps

| Step | Content |
|------|---------|
| 1 | Race/Species selection |
| 2 | Class selection |
| 3 | Ability score assignment |
| 4 | Background selection |
| 5 | Skills, tools, languages |
| 6 | Review and finalize |

The background catalog excludes the PHB 2014 `Custom Background` rules template;
players create custom backgrounds through the dedicated builder action instead.
The canonical data entity remains loaded so existing saves continue to render and
can be edited or replaced.

Respec background replacement uses an isolated origin-choice graph, including
selectable skills, tools, languages, ability distributions, origin feats, and
the chosen feat's nested choices. Fixed grants are shown read-only; changing a
parent clears its previous child choices. Authored fixed ability alternatives
require an explicit mode only when the background owns abilities; origin feat
children synchronize canonical choices and exact owned deltas, including zero
at a cap. Spell children fulfill all authored slots with their chosen caster,
count and uses; exact innate-grant receipts preserve independent same-UID copies.
Cancel leaves the character and main
Respec draft unchanged. See [Respec](22-respec.md#nested-decisions).
Unchanged pre-existing issues can remain during a partial repair: Review and
Apply confirmation explicitly list them, and the saved decisions remain
repairable. New or edited unresolved choices still block Apply.

### Key State Properties

```javascript
this._currentStep = 1;
this._selectedRace = null;
this._selectedSubrace = null;
this._selectedClass = null;
this._selectedSubclass = null;
this._selectedBackground = null;
this._abilityMethod = "standard";  // "standard", "pointbuy", "manual"
this._abilityScores = {str: null, dex: null, con: null, int: null, wis: null, cha: null};
this._selectedSkills = [];
this._selectedExpertise = [];
this._useTashasRules = false;
```

### Key Methods

```javascript
show()           // Open the builder modal
_renderStep(n)   // Render step n content
_nextStep()      // Advance to next step
_prevStep()      // Go back to previous step
_finalize()      // Apply choices and create character
```

> **Feature-choice parity (Bug #6):** `_finishCharacter()` runs the SAME
> `CharacterSheetClassUtils.seedSubclassFeatureChoices(...)` +
> `processPendingFeatureChoices()` seed/drain pipeline that QuickBuild uses, so
> racial/subclass FIXED feature-choices queued by `addFeature` (e.g. the
> Theocracian subrace's prose "Pillars of Society" skill pick) are surfaced during a
> pure-Builder creation instead of being silently dropped. Generic across any
> race/subclass; the pending queue de-dupes and the drain holds a single-owner lock,
> so structured in-wizard choices are never double-offered.

---

## CharacterSheetCombat

**File**: `js/charactersheet/charactersheet-combat.js`  
**Lines**: ~3,028  
**Role**: Combat Actions & Tracking

### Key Methods

```javascript
// Attacks
_showAttackCreator()
_addAttack(attackData)
_rollAttack(attackId, event)  // event for advantage/disadvantage keys
_rollDamage(attackId)
_getAttackDamageExpression(attack) // Common base expression for badge and roller

// Initiative
_rollInitiative(event)

// Death Saves
_rollDeathSave(isSuccess)
_resetDeathSaves()

// Conditions
_onAddCondition()
renderCombatConditions()

// Combat Methods (TGTT stamina system)
_useMethod(methodId)
_modifyStamina(delta)
```

### Attack Data Structure

The Combat badge and roller read `_getAttackDamageExpression()`, which resolves
auto weapons through current hands/shield, Monk and upgrade rules. Explicit
weapon overrides and custom expressions remain authoritative.
`State.buildAutoAttackFromWeapon()` remains a descriptor, not the finalized
upgrade-adjusted expression; NPC export already applies its own upgrade step.
Inventory can legitimately show different dice for a hand choice, Monk
substitution or explicit attack override.

```javascript
{
    id: "unique-id",
    name: "Longsword",
    attackBonus: 5,
    damage: "1d8+3",
    damageType: "slashing",
    properties: ["versatile"],
    range: "5 ft",
    notes: "",
}
```

---

## CharacterSheetSimulacrum

**File**: `js/charactersheet/charactersheet-simulacrum.js`

**Role**: Shared actor-backed companion UI

Desktop and Play Mode route Simulacrum records to `renderCard()` and `pShow()`,
not to generic editable companion HP or partial statblock dialogs. The manager
reads the duplicate's current actor state and offers source-qualified ordinary,
Pact, innate and ritual casting; per-spell slot selection preserves same-level
ordinary/Pact identity. Conditions, concentration, feature pools and Font of
Magic use the actor runtime, never the player's mutable action handlers.
Start combat / next turn / end combat use the actor's existing combat clock,
so timed effects expire without advancing the original's turn. PHB actors
can take their own rests to recover eligible non-slot uses; neither HP nor
ordinary/Pact slots recover. XPHB actors have no rest controls. The manager
also shows the runtime's explicit manual-resolution/component warning.

### Direct companion rolls

The Companions tab exposes Initiative, six saves, a skill/ability selector and
supported attack/damage controls directly on ordinary, grouped, feature-managed
and Simulacrum cards. The statblock dialog and active Simulacrum manager reuse
the same panel. Normal/Advantage/Disadvantage works by touch or keyboard;
selections survive companion refreshes. Results use the shared dice display/Roll
Log and include the companion's name. Grouped clicks roll for one creature;
existing record-level Action tracking is unchanged.

Ordinary checks prefer resolved scaling/exact statistics through the canonical
companion readers. Structured attacks use State's existing normalization;
nested prose supports signed/display-tag hit bonuses and additive compound
damage. Critical damage doubles dice, not flat modifiers. Missing, dynamic,
alternative, save-conditional or otherwise ambiguous effects remain visibly
unavailable/manual. Historical defaulted ability/PB provenance cannot be
reconstructed; no current owner modifiers are substituted.

Simulacrum rolls read the isolated current actor, including automatic/passive
bonuses, bonus dice, modes, floors, conditions and exhaustion. Optional class
resources, conditional effects, rerolls, extra attacks and riders are manual.
Basic rolls/damage do not spend resources or increment snapshot revision.
Attack consumes only the duplicate's Action through guarded persistence, with
failure rollback before success feedback. Registry-backed feature
attacks/damage keep their existing command transactions. Read-only manager
rolls preserve spell/slot/target controls.

Explicit roll-type metadata keeps Roll Log categories independent of companion
names (for example, an "Attack Cat" Survival roll remains a skill check).
Legacy callers without metadata retain title-based classification.

### Fast-play presentation

Sheet cards and the Play Mode companion drawer share native direct-roll
controls. Grouped companions use the same living/total and individual-HP
surface in both views, not a scalar HP editor. Feature commands, ferocity
and diagnostics remain actionable; setup provenance uses a native disclosure.
Source-qualified commands remain on their existing roster or manager surface.

The Simulacrum manager puts casting before long rules, with desktop
casting/utilities columns and narrow-screen Cast/Rolls/Manage jumps to the
same nodes. Read-only rolls preserve the actual casting nodes and selections.
Manager mutations restore still-valid pool/target choices, search, disclosures,
scroll and keyed focus; unavailable choices remain explicit rather than
silently switching routes. See [25-simulacrum.md](25-simulacrum.md).

### Creation and repair

`pPrepareCreation()` is a pure, cancellable preview: it returns staged companion
data and replacement identities without adding a companion, spending a slot,
destroying an existing copy or saving. The casting transaction owns that commit.
Changing the original or switching characters invalidates the preview.
Specific-creature targeting remains visibly disabled.

`pRepair()` uses the authoritative State quote/payment APIs. PHB repair requires
laboratory confirmation and awaits persistence; XPHB repair opens the owner's
Long Rest staging flow. Failed laboratory saves compensate captured raw fields
and persisted old-owner snapshots using the exact repair transaction receipt,
not the pre-existing companion ID. Newer unrelated edits are preserved; an
irreconcilable newer repair produces explicit backup/recovery guidance.
Destroyed copies remain viewable and dismissible but
cannot act or be repaired. Corrupt envelopes show explicit unavailable/backup
recovery guidance rather than falling back to the original character.

The companion runtime module is loaded lazily at the first live interaction,
after Page, Spells and Combat are initialized. All writes still require the
selected owner/generation to match.
Closing a manager during an in-flight actor save defers runtime disposal until
the operation finishes. PHB repair compensates only its HP/payment on save
failure, preserving unrelated notes, newer slot spending and subsequent damage.

---

## CharacterSheetSpells

**File**: `js/charactersheet/charactersheet-spells.js`  
**Lines**: ~2,661  
**Role**: Spellcasting Management

`new CharacterSheetSpells(actorPage, {isHeadless: true})` reuses casting and
actor-owned committed-cast hooks without installing the player's delegated
listeners, reading/writing their saved spell view, or rendering into their
spell panels. The caller must supply an isolated actor page adapter and its
own rendering/persistence; headless construction alone does not isolate a
page adapter that still reads the original character. `setSpells(catalog)`
supplies the same source-qualified catalog used by ordinary casting.

### Required materials and currency

`CharacterSheetSpellMaterials.getRequirements(spell)` returns AND requirements
with explicit `item`, genuine `currency`, or `choice` (one complete OR route)
kinds. `getItemRequirements` traverses physical catalog leaves; `describe`
retains quantity, consumption, price scope and qualifications. A named ingredient
worth gold is still an inventory supply, not a wallet payment.

State `getSpellMaterialAvailability(requirement)` is read-only.
`commitSpellMaterialPayment({itemIds, costCp})` stages canonical item removal and
wallet deduction on a detached candidate, then publishes only successful
payment changes into the same live raw actor. Costs are integer copper pieces;
consumed currency may exchange denominations, while reusable currency only
checks total wallet value. Selected routes and actor identity are revalidated
after prompts. Saved source-qualified coin stacks and whole sets remain
explicit alternatives, never refunds or credit for multiple branches.
Absent or reusable-only requirements still validate actor and supply identity,
but do not enter a payment transaction. Only genuine currency routes read the
wallet; physical ingredient validation does not depend on wallet APIs.

### Key Methods

```javascript
// Spell Slots
_toggleSlot(level, $pip)
_recoverSlots(level, amount)

// Spell Management
_showSpellPicker()
_addSpell(spell)
_removeSpell(spellId)
_togglePrepared(spellId)

// Casting
_castSpell(spellId)
_showCastingDialog(spell)

// Rendering
renderSpellSlots()
_renderSpellList()
```

### Spell Data Structure

```javascript
{
    id: "unique-id",
    name: "Fireball",
    level: 3,
    school: "evocation",
    castingTime: "1 action",
    range: "150 feet",
    components: {v: true, s: true, m: "a tiny ball of bat guano"},
    duration: "Instantaneous",
    description: "...",
    source: "PHB",
    classes: ["sorcerer", "wizard"],
    prepared: true,  // for prepared casters
    alwaysPrepared: false,  // domain spells, etc.
}
```

---

## CharacterSheetInventory

**File**: `js/charactersheet/charactersheet-inventory.js`  
**Lines**: ~2,008  
**Role**: Items & Equipment

**Using items.** Inventory and Combat share one pending choice per inventory
row. Closing a prompt, switching characters, replacing the item or changing
its quantity, charges, equipment or attunement invalidates the choice.
A cancelled scroll check costs nothing; a completed failed check consumes
the scroll. Healing reports HP actually gained, not the uncapped roll.
Staff healing still goes to the chosen recipient; **Apply to Self** works
only on the original character. A manual recharge reuses the displayed roll.
Gemstone buttons spend or restore the socket's uses, not the host's charges.
If the result says **Not saved**, retry Save or export a backup instead of
repeating the action.

**Dwarven armor.** DMG Dwarven Plate and XDMG Dwarven Plate/Half Plate retain
their +2 AC and provide **Reduce movement** in the item powers controls.
Enter the forced movement distance and confirm that it is against your will
and along the ground. The sheet prevents up to 10 feet, reports the remaining
distance and spends the shared Reaction during combat. Cancel spends nothing;
incapacitation or an already-used Reaction blocks the power. Move the token
manually: forced movement does not consume your ordinary movement budget.

**Editing magic items.** Modify overlays changed fields onto the raw owned item;
it does not replace the whole item or bake in material-projected statistics.
Rules, powers, remaining charges, upgrades and material references survive an
unrelated edit and save/load. For older catalog rows without stored rules text,
the original structured description is captured before an actual field edit
detaches the item from the catalog. A no-op stays a no-op and explicitly clearing
the description stays cleared. Item Info displays the owned item's current
rules, magic armor bonus and upgrades instead of stale catalog statistics.
Normalized attunement waivers stay authoritative in both Modify and Item Info.

**Pearl of Power and Winged Boots.** Their source-qualified powers use the
same guarded item controls as other equipment. Pearl recovery asks for an
expended ordinary or Pact slot and confirms the attuned pearl is physically
on your person; it need not be equipped. The DMG pearl can convert a higher
slot to a temporary ordinary level-3 slot, whereas XDMG only restores slots
of level 3 or lower. A rest does not restore either pearl's daily use.

Winged Boots grant no passive flight. DMG boots have a 240-minute bank,
consume at least one minute per flight, fly at walking speed, and recover
120 minutes per 720 minutes unused. XDMG boots spend one of four charges per
activation for 60 minutes of 30-foot flight, with `1d4` charges restored at dawn.
Unequipping or ending attunement ends active flight, not the bank's recharge.

The powers dialog shows remaining time and offers **Declare elapsed time**
and **Declare dawn**. Time means shared, declared game minutes, not elapsed
wall-clock time; rests already advance that clock. Stop flight before
declaring unused time. Dawn is a separately confirmed event affecting every
dawn-recharging item; do not declare the same dawn twice. The sheet does not
track altitude or adjudicate the boots' 30-foot-per-round descent.

**Cape of the Mountebank (XDMG).** Wear the cape and invoke **Dimension
Door** from Item Powers. It is an XPHB Magic action, uses no spell slot, and
returns at declared dawn, not on a long rest. The table handles teleport
placement and the smoke left behind.

**Prismatic protection and resistance potions.** Before recording eligible
damage, open the equipped Pendant's **Prismatic Resistance** power and
choose the triggering type: acid, cold, fire, lightning, or poison. It
spends one charge and your Reaction, then applies resistance to that type,
including to the triggering damage if you record the damage afterward.
With the sheet tracking combat, it expires after the end of your next turn
(two **Next Round** advances from activation). If the table tracks turns
elsewhere, dismiss the effect at that boundary in Active Combat Effects.
The Pendant restores its charges on a long rest, not at dawn or on a short
rest. Resistance potions do not protect you while carried or equipped.
Confirming **Use** on a recognized potion consumes one dose and tracks its
resistance on the game clock (60 minutes for the Potion of Radiant Resistance).

**Save bonuses and protections.** The +2 Ring of Protection requires
both wearing and attunement for its +2 to AC and saves. Hjartarydi's Belt
offers Charmed and Frightened advantage choices on saving throws, not
standing advantage. Ring of Mind Shielding protections require wearing
and any attunement specified by the owned item, including an explicit
custom waiver. Telepathy with consent, making the ring imperceptible,
and handling a soul in the ring are table rulings, not damage immunities.

### Key Methods

```javascript
// Items
_showItemPicker()
_addItem(item)
_removeItem(itemId)
_changeQuantity(itemId, delta)

// Equipment
_toggleEquipped(itemId)
_toggleAttuned(itemId)

// Charges
_useCharge(itemId)
_restoreCharge(itemId)

// Currency
_updateCurrency(type, value)

// Encumbrance
_calculateEncumbrance()
```

The Add Item picker keeps its other facets intact while applying an explicit
three-state attunement filter: **All**, **Requires Attunement**, or
**No Attunement**. Conditional requirements such as “by a wizard” count as
requiring attunement; Reset Filters restores **All**.

The **Components** tab includes required priced/consumed spell materials as well
as optional Arcadia 8 enhancements. Required supplies are derived after site,
prerelease, and homebrew spell merging, searchable by item or spell name, and
marked **required supply** rather than **enhancement**. Their details show full
requirements, quantities, consume/reuse timing, and any DM-qualified handling.
Price tiers are separate items; a Powdered Ruby (1500 gp) supply is an ordinary
inventory row, not currency or an Arcadia effect. Normalization preserves its
`spellComponent: {key, material, spells}` metadata through add/save/load. Generated
supplies display local details instead of unresolved canonical item links.

### Item Data Structure

```javascript
{
    id: "unique-id",
    name: "Plate Armor",
    type: "armor",
    weight: 65,
    value: "1500 gp",
    quantity: 1,
    equipped: true,
    attuned: false,
    charges: {current: 0, max: 0},
    properties: [],
    ac: 18,
    notes: "",
    appliedUpgrades: [],     // [{name, source, upgradeType, entries, tier, costPaid}]
    socketedGemstones: [],   // [{name, source, gemName, entries, charges: {current, max}}]
}
```

---

## CharacterSheetFeatures

**File**: `js/charactersheet/charactersheet-features.js`  
**Lines**: ~1,585  
**Role**: Feature Display & Tracking

### Key Methods

```javascript
// Feats
_showFeatPicker()
_addFeat(feat)
_removeFeat(featId)

// Features
render()
_getFeatureDescription(feature)
_toggleFeatureExpansion(featureElement)

// Feature Uses
_useFeature(featureId)
_recoverFeatureUses(featureId)
```

Feature and feat cards share a button disclosure. The button's
`aria-expanded`, `aria-controls`, and right/down chevron follow the same
expanded state as its body on mouse click, Enter/Space, and re-render. Clicking
the non-interactive header area also toggles the corresponding card.

The feat picker identifies known feats by exact name and source. A repeatable
feat remains selectable, including Ability Score Improvement (XPHB); each
manual acquisition has its own ID, decision owner, choices, and applied-effects
receipt. Scalar +2 and split +1/+1 choices use the authored alternatives. Capped
targets retain an explicit zero in the existing ability-delta receipt rather
than losing evidence of which ability the player selected.

The Features tab's class list, Overview feature summary, and **All Class
Features** modal share `_getFeatureDisplayType()`. Class, subclass, and optional
features (including invocations, metamagic, and subclass choices) belong to the
class display. Untyped legacy rows need class/subclass metadata, an unambiguous
name-and-source catalog match, or the source attribution supported by old-save
migration; a level alone does not make a manual feature a class feature.
Species, legacy Race, and Subrace remain in the species category; backgrounds
and feats remain separate. Explicit unrelated/manual categories are not
reclassified by incidental class or level fields.

Overview keeps its importance filter and caps of five class, three species,
and two background rows. If none qualify, it samples up to three class, two
species, and two background rows instead. Both paths use the same classification
and display-only `mergeEquivalentFeaturesForDisplay()` projection for their
counts; capped class/species lists link to their complete expanded modal,
including less-important rows. Stored descriptions take precedence, followed by
stored entries and an unambiguous source-qualified class/subclass/optional
catalog description. Display grouping, description lookup, and equivalent-row
merging never change stored rows, source identity, ownership, or resource uses.

---

## CharacterSheetRest

**File**: `js/charactersheet/charactersheet-rest.js`  
**Role**: Rest Mechanics

### Key Methods

```javascript
_showShortRestDialog()
_showLongRestDialog({focusAdventurersAtlas = false, focusSimulacrum = null} = {})
await _onUndoRest()
```

### Confirming and undoing a rest

**Will recover** shows automatic changes. An item at 4/5 charges with a
`1d6` recharge shows the formula and a maximum gain of one, without rolling.
Expand **Won’t recover / expires** to check full counters, other recharge
times and expirations. **Check manually** flags unclear balances or unsupported
formulas instead of promising a refill. **Your choices** keeps the existing
controls for Hit Dice, effects and other options. Expanding details does not
reset a draft.

Only **Finish** applies a rest. A rolled Hit Die stays in the dialog until
confirmation. A repeated click cannot spend it or advance the clock twice.
If the character changes while the dialog is open, reopen the rest and check
the current HP, dice and choices. A failed save normally restores the sheet
and leaves the previous Undo intact. If the sheet changed during the save,
no older snapshot is applied; check the original character before retrying.

After a successful save, the **Saved** notification shows actual changes,
with extra rows available on demand. If that item rolled 3, it reports the
roll separately from **+1 (4 → 5/5)**. A roll that restored nothing still
appears in Roll History. The Hit Die preview and saved HP reflect the HP cap,
not just the sum of rolls.

**Undo Short Rest** or **Undo Long Rest** in Quick Actions restores the last
completed rest once, in this session only. Use it before making other edits.
Switching or reloading the character, changing the saved copy, or applying a
follow-up such as an item repair can make Undo unsafe. Instead of losing those
changes, correct the affected HP, Hit Dice, slots, counters and time manually.
If Undo fails to save and nothing else has changed, the rested state is
restored and Undo can be retried. A failed optional prompt never reverses a
saved rest.

### Short Rest Effects

1. Optionally spend Hit Dice to heal.
2. Recover eligible counters, including standalone feat and innate spell uses.
   A shared feature and resource recover once, even on a partial refill.
3. Refill Pact slots. Ordinary spell slots need a separate eligible recovery choice.
4. Recharge items marked for short rests, not time-of-day items.

### Long Rest Effects

1. Regain all HP and reset death saves.
2. Recover half the dice of each type, rounded down (minimum one, capped at maximum).
3. Refill ordinary and Pact slots and recover eligible counters.
4. Recharge items marked for long rests, dawn, dusk or midnight. A short-rest-only
   item does not recharge here. Rolled recharges are capped by the missing charges.

See the [recovery calculation](04-state-management.md#rest-recovery-calculation)
for direct State differences and the boundaries of the projection.

### XPHB Simulacrum repair during the owner's Long Rest

The optional **Simulacrum - Optional Paid Repair** fieldset stages an HP amount
and confirmation that each active XPHB copy is within 5 feet. Zero skips repair;
opening, editing, or cancelling the dialog changes neither HP nor gold. The live
State quote caps healing at missing HP and charges **100 gp per HP actually
restored**. Missing proximity, invalid amounts, insufficient combined funds,
foreign creator identity, and changed actor revisions prevent confirmation.

`focusSimulacrum` is a companion ID, not an actor State. The parent repair action
opens this ordinary owner Long Rest dialog and focuses that copy's amount input.
PHB copies use their separate alchemical laboratory repair flow, not this fieldset.
The owner's recovery completes first, then `repairSimulacrum` commits only paid HP
before the normal awaited owner save. The copy never rests or refills its pools.
Payment/projection/save failures use the same guarded rollback; **Undo Rest**
restores pre-rest companion snapshots and the exact currency denominations together.
Duplicate confirmation and stale character identity/navigation are guarded.

Focused coverage: `CharacterSheetSimulacrumRest.test.js` drives the actual dialog
confirmation with real State snapshot/repair APIs; it does not substitute a
second repair implementation.

---

## CharacterSheetLevelUp

**File**: `js/charactersheet/charactersheet-levelup.js`  
**Role**: Level Progression

### Key Methods

```javascript
showLevelUp(className)
showMulticlass()
_buildLevelUpCandidate(choices, draft)
_reviewLevelUp(candidate, choices, draft)
_applyLevelUp(choices, draft)
```

**Ordinary Level Up** adds one level to an existing class. Expand **What
changes** beside Finish to compare actual gains, losses and remaining uses.
Missing required choices return to the relevant section. Unfilled spell or
weapon mastery slots are optional; a deferred feature or companion setup
remains pending. Only a material loss adds a confirmation.

The preview does not roll dice. Finish collects the late choices, rolls HP
once if requested and records the bare die. A rejected save keeps the wizard
open; retrying with the same selections reuses the completed choices and
die. Changing the selections rebuilds the candidate, not the die. HP returns
to the recalculated maximum, including earlier levels affected by Constitution
or a feat. The calculation uses the same level history as reload. Missing
earlier levels use inferred class order and averages, not invented rolls. If
the resulting history is still inconsistent, State uses averages even though
the new die is recorded.

This is not a rest. For example, leveling an XPHB or TGTT Fighter from 3 to 4
changes a partly used Second Wind from 1/2 to 1/3 and a full one from 2/2 to
3/3. PHB retains one use. Spell slots and other pools keep their own scaling
rules.

**Add Class** adds the first level of a different class. If there are no
level-one choices, **What changes** appears in the class list. Otherwise
it appears beside **Confirm & Add** in Level 1 Choices. The review shows
the class and source, character level, recalculated HP, grants and changes
to slots and uses. Pact slots stay separate from ordinary spell slots.
The original starting class and its saving throws do not change.

**Add Anyway** overrides only the listed ability prerequisites. Required
choices still have to be made, but a skill already learned does not count
as an available pick. Spells and cantrips can be left for the Spells tab.
**Decide later** keeps a queued choice pending. Cancelling a late picker
returns to the last dialog without applying the class. A refused save keeps
the choices for retry; after a confirmed save, a refresh warning means
reload the character, not add the class again.

**Quick Build** advances an existing character or continues after Builder
has created and saved level 1. In **Review & Confirm**, expand **What
changes** to see the net result and each level in class allocation order.
The character level and the level in that class are separate. For example,
after Fighter 2, the next row can be **Level 3: Warlock [PHB] 1**. Feature
reference cards describe rules; the disclosure reports what the sheet gains
or loses, including remaining uses and the recalculated full HP.

Quick Build uses the dice entered or rolled on **Hit Points**; opening
Review doesn't roll them again. Unlike advancing one level at a time,
the spellbook and prepared-spell pickers collect a batch, and weapon
masteries are a final loadout. Known spells retain their individual level
owners. Matching choices and dice use the same class rules; a batch is not
a sequence of rests.

**Build Character** collects outstanding feature, spell, scribing and
companion choices, asks about material losses, then saves the batch once.
Cancel a late choice to return to Review without applying any levels.
Invalid choices return to their step. A refused save keeps the choices
and dice for retry. If a save succeeded but the sheet couldn't refresh,
reload the saved character rather than submitting the build again.

### Level Up Choices

- Class features automatically applied
- Subclass selection (at appropriate level)
- Ability Score Improvement or Feat
- Optional feature choices (invocations, maneuvers)
- Spell selection for casters

Level Up and Quick Build share `getImprovementOpportunity()`: authored
class-feature references determine the slots, including Fighter 6/14 and Rogue
10. TGTT's 2024 classes may intentionally reference PHB or XPHB features, but
cross-source discovery requires an exact catalog match for class, class source,
feature source, name, and level. Complete feature data does not silently fall
back to standard levels. Level-19 Epic Boons retain their separate feat policy.

For class-granted feats, the class lists the permitted categories explicitly:
`FS` alone does not grant `FS:R` or `FS:P`. Quick Build checks prerequisites
against the feature gained at that level as well as the existing sheet. A
Ranger can choose a Fighting Style at level 2 without first saving that level.

Both wizards use canonical feat eligibility, so an already-owned repeatable ASI
remains available at another improvement opportunity even when saved feat
metadata is shallow. Thelemar's enabled level-4 ASI-and-feat policy keeps its
separate ordinary ASI and feat decisions.

Ordinary ASIs use `applyClassAsi()` to capture actual capped base-score changes
at acquisition time in the existing progression decision receipt. The receipt
records each targeted ability's before/after and actual delta, including zero,
plus its tracking feature identity. Replaying an acquisition preserves the
original receipt without applying or recording the increase again. Respec
reverses those actual amounts, preserving later independent acquisitions. A
legacy ASI with only authored allocations cannot prove how much survived the
cap: only that replacement is refused, with guidance to keep the original save
and repair/rebuild from evidenced history. Other Respec choices remain available.

---

## CharacterSheetExport

**File**: `js/charactersheet/charactersheet-export.js`  
**Role**: Import/Export + print entry points + NPC export dialog

### Export Formats

1. **JSON**: **Preview raw data** and **Copy to Clipboard** use the same serialized character. The read-only textarea receives its `.value` directly so encoded dice attributes and markup in notes stay literal. The download adds `fileType` and `siteVersion` and uses different indentation.
2. **Print/PDF**: Opens a self-contained print-optimized HTML document via `CharacterSheetPdf` (browser “Save as PDF”). Not a binary PDF file generator.
3. **NPC / bestiary**: Converts the live sheet to a 5etools homebrew monster via `CharacterSheetNpcExporter` (preview, Copy JSON, Download, Save to Homebrew).

### Print/PDF pipeline

```
Print button / Export dialog "Print / PDF"
  → CharacterSheetExport._openPdfPrintView()
    → new CharacterSheetPdf(state, {skillsList})
    → generate() self-contained HTML + CSS
    → window.open + document.write
    → screen toolbar (Print / Close) + auto window.print()
```

### Character import layout

`_showImportDialog()` uses
`CharacterSheetModal.pGetShow({isMinHeight0: true, hasFooter: true})`.
`eleModalInner` scrolls the file/JSON form; `eleModalFooter` holds nonshrinking
Cancel/Import actions. Only `charsheet__import-*` selectors own this layout;
other dialogs retain their existing behavior. Files populate the editable
JSON preview. The dialog and Play Mode both use `_importCharacterData()` to
unwrap the file, check class rules and stage the character before changing the
live sheet. Play Mode uses the replacement path and reports success only after
the save succeeds.

### NPC export pipeline

```
Toolbar / Play mode "NPC Export"
  → CharacterSheetExport._showNpcExportDialog()
    → options + source meta (StorageUtil)
    → CharacterSheetNpcExporter.convertStateToMonster(state, options)
    → Renderer.monster compact preview + validation panel
    → Copy JSON | Download | Save to Homebrew
```

See [18-npc-export.md](./18-npc-export.md).

NPC presentation defaults to **Playable mechanics**, projected from complete
rules rather than the lossy legacy Compact filter. Proven represented benefits
are recorded in `report.reductions`; unproven build-only acquisitions move
verbatim to attributed report warnings without inferring their application.
Unresolved live-use benefits remain visible. Explicit Complete/Compact
preferences and manual selections persist. Known-caster availability uses
canonical class semantics, not an unqualified saved `prepared` flag.
Neither presentation pruning nor NPC quantity targeting applies to the
authoritative `profile:"companion"` snapshot projection.

### Print document sections

Page 1: header, abilities, saves, skills, combat, **resources**, attacks, actions, footer (defenses/senses/profs/conditions/carry)  
Later pages: features (compact), spellcasting, equipment, **custom abilities**, **character notes/appearance/portrait**, TGTT, companions, feature details appendix

Companion statblocks share one presentation path for identity, core statistics,
abilities, traits, actions, and a distinct reactions section. The exact
source-qualified EFA Steel Defender adds a rules-backed presentation from its
reconciled companion overlay and State APIs: setup choices, saves/skills,
senses/immunities/languages, Hit Dice, Repair, command policy, Arcane Jolt, and
Improved Deflection. Name-only, TCE, RHW, and generic companions do not enter
the EFA-specific path.

Actor-backed Simulacra instead validate their saved envelope and read current
HP, ordinary/Pact slots, innate and limited-use counters, conditions and
concentration from `actorSnapshot.state`. Frozen level/PB and saved statblock
saves/skills, actions, bonus actions, reactions and source-qualified spellcasting
are printed with PHB/XPHB recovery/repair restrictions and active/destroyed
lifecycle. PDF generation does not hydrate, initialize, or refill the actor, and
never substitutes the original character's current statistics. Invalid snapshots
or a missing statblock print an explicit unavailable/backup-recovery message.
`CharacterSheetSimulacrumPdf.test.js` covers this saved-actor path alongside the
unchanged generic/EFA controls in `CharacterSheetPdf.test.js`.

### Key Methods

```javascript
_showExportDialog()
_showImportDialog()
_showNpcExportDialog()
_importCharacterData(rawData, {replaceExisting})
_openPdfPrintView()
_printCharacter() // live UI quick print (not parchment layout)
```

### Related modules

- `js/charactersheet/charactersheet-npc-exporter.js` — pure `CharacterSheetNpcExporter`
- `js/charactersheet/charactersheet-pdf.js` — `CharacterSheetPdf` HTML/CSS generator
- Tests: `CharacterSheetNpcExporter.test.js`, `CharacterSheetPdf.test.js`

---

## CharacterSheetLayout

**File**: `js/charactersheet/charactersheet-layout.js`  
**Lines**: ~618  
**Role**: UI Customization

### Features

- Drag-and-drop section reordering
- Per-character layout persistence
- Reset to default layout
- Edit mode toggle

### Key Methods

```javascript
_initDragDrop(container)
_saveLayoutForTab(tabId)
_loadLayoutForTab(tabId)
_resetLayout()
toggleEditMode()
```

---

## CharacterSheetUpgrades

**File**: `js/charactersheet/charactersheet-upgrades.js`  
**Lines**: ~560  
**Role**: Item Upgrades, Gemstone Empowerment & Socketing

### Features

- Upgrade picker modal: browse eligible upgrades by tier, show prerequisites and costs
- **The picker stays open across a whole multi-pick session.** An item takes many upgrades, so applying, removing or unsocketing rebuilds the modal body in place (`renderBody()`) instead of closing it. Every derived value — the eligible list, the applied list, the gold total, the socketed gemstones — is recomputed per rebuild rather than captured once and closed over, so nothing goes stale mid-session. An explicit **Done** button is the deliberate way out. (Contrast the materials picker, which *is* single-valued and rightly closes on apply.)
- **The cost-bypass choice outlives its checkbox.** The bypass box is destroyed on every rebuild, so the ticked state lives in a closure flag (`isOverrideSticky`) outside the DOM and is re-rendered back onto the box.
- **Rules-reference hover header** in the picker — links the governing TCAH variant rule (Upgrading Armor for armor/shields, Weapon Upgrade Comparison for weapons) so players can hover for the source text.
- Gold deduction with multi-denomination conversion
- **Refund-on-remove flow**: removing an applied upgrade prompts for No / Full / Half refund of the originally paid cost via `state.addGold()`.
- Gemstone empowerment modal: crafting roll (proficiency + CHA/WIS vs DC)
- Gemstone socketing: socket/unsocket with 1-gem-per-item limit
- Mechanical effect calculation from applied upgrades
- Upgrade badges on item rows
- **Three named empty states**, never one generic blank: nothing eligible for this item *kind*; nothing eligible at this *tier*; and everything this item can take is *already applied*.

### Key Methods

```javascript
// Modals
showUpgradePickerModal(itemId)
showEmpowermentModal()
showGemstoneSocketModal(itemId)

// Type detection (static)
static isWeapon(item)
static isArmor(item)
static isShield(item)
static isSocketable(item)

// Effects (static)
static getUpgradeEffects(item)      // {bonusWeaponAttack, bonusWeaponDamage, critThresholdReduction, ...}
static getGemstoneEffects(item)     // [{name, entries, charges, ...}]
static increaseDamageDie(die, steps) // "1d6" -> "1d8"

// Cost helpers (static) — accept legacy string OR structured {gp, isBase?, note?}
static parseGoldCost(cost)          // "1,000 gp (base)" or {gp:1000, isBase:true} -> 1000
static formatCostDisplay(cost)      // -> "1,000 gp (base)"
static isBaseCost(cost)             // true if cost is a per-upgrade base cost (DM may scale)

// Rules reference (static)
static getRulesReference(item)      // -> {name, source, label} | null
```

### State Methods (on CharacterSheetState)

```javascript
applyItemUpgrade(itemId, upgrade, costPaid)
removeItemUpgrade(itemId, name, source)
getItemUpgrades(itemId)
hasItemUpgrade(itemId, name)
getItemWeaponUpgradeTier(itemId)
socketGemstone(itemId, gemstone)
unsocketGemstone(itemId, name)
getSocketedGemstones(itemId)
useGemstoneCharge(itemId, name)
restoreGemstoneCharges(itemId, name, amount)
rechargeAllGemstones()
getUpgradedItems()
deductGold(gpCost)
addGold(gpAmount)                   // refunds, accepts fractional amounts
getEffectiveItemBonuses(itemId)
```

### Data Schema

`itemUpgrade` entities are validated by [`schema/site/itemupgrades.json`](https://github.com/5etools-mirror-3/5etools-utils/blob/master/schema/site/itemupgrades.json) and [`schema/brew/itemupgrades.json`](https://github.com/5etools-mirror-3/5etools-utils/blob/master/schema/brew/itemupgrades.json). The `cost` field accepts either a legacy string (e.g. `"100 gp (base)"`) or a structured object `{gp: number, isBase?: boolean, note?: string}`. Site data restricts `upgradeType` to `WU`, `WU:1`, `WU:2`, `WU:3`, `AU`; brew may declare additional codes (e.g. `GS:C`) via `_meta.itemUpgradeTypes`.

---

## CharacterSheetMaterials

**File**: `js/charactersheet/charactersheet-materials.js`
**Lines**: ~700
**Role**: Thelemar item materials — what an item is *made of*

The fourth item-shaping axis, orthogonal to Upgrades / Crafting / Custom items. A material
is stored as a non-destructive `{name, source}` reference on the item and resolved at
**read time** by a projection inside `getItems()`, so the base item is never mutated.

Full documentation: [21-item-materials.md](./21-item-materials.md).

### Features

- 128 `itemMaterial` entities from the TGTT brew, six numeric axes each (Density, Damage,
  Protection, Critical, Penetration, Magic Capacity), all tri-state (`number` / `"na"` / `null`)
- **Material picker modal** — categorised by `materialCategory`, eligibility-filtered by
  `appliesTo`, with a live hover/focus before-after preview
- 33 **structured effect types** declared as data, never hardcoded per material name
- 11-step damage die ladder with **negative** steps (`1d4 … 3d10`)
- Density-derived weight and price-per-pound value recomputation
- `Pen N` on attack rows + a post-attack *Penetrating Blow* prompt
- Entry points in the item info modal, Create/Modify Custom Item, and the Craft workbench

### Key Methods

```javascript
// Modals
showMaterialPickerModal(itemId)
showMagicCapacityModal(itemId)
notifyOverloadedItemsOnRest(restKind)      // "short" | "long"

// Pure (static)
static stepDamageDie(die, steps)          // "1d8", +1 -> "1d10"; supports negatives
static isEligible(item, material)
static getEligibleMaterials(item, materials)
static getMaterialEffects(item, material)
static applyToItem(item, material)        // -> projected clone
static getEffectiveWeight(item, material)
static getEffectiveValue(item, material)  // copper
static getPenetration(item, material)
static getPreviewRows(item, material)     // before/after rows for the picker
static getMaterialNotes(item, material)   // display-ready, authored notes override
static countMagicalEffects(item, opts)    // -> {total, breakdown}; counts the RAW item
static getMagicCapacityStatus(item, material, opts)
static rollMagicalInterference(dc, rollFn) // rollFn injectable for tests
```

### State Methods (on CharacterSheetState)

```javascript
setItemMaterial(itemId, material)
clearItemMaterial(itemId)
getItemRaw(itemId)                  // unprojected — use for previews
setItemMaterialCatalog(materials)   // called by the loader
getItemMaterialEntity(item)         // takes the ITEM, not the material ref
projectItemMaterial(itemData)       // applied inside getItems()
getMagicCapacityStatus(itemId)      // null when disabled or MC is "na"
getMagicCapacityAdjust(itemId)
setMagicCapacityAdjust(itemId, delta)  // persists as material.mcAdjust; 0 deletes
getOverloadedMaterialItems()        // -> [{id, name, status}] for the rest re-check
```

> ⚠️ `_data.ac.armor` / `_data.ac.shield` are snapshots stamped at `equip()` time.
> `_onItemMaterialChanged()` calls `_refreshEquippedAcSlots()` to re-stamp them; any future
> feature that mutates an equipped item's derived stats must do the same.

> ⚠️ Magic Capacity counts against **`getItemRaw()`**, never the projection — a material's own
> intrinsic properties are what the item *is*, not enchantments placed into it.

### Settings

`enableMaterials` (master), `materials_weightFromDensity`, `materials_recomputeValue`,
`materials_magicCapacity`, `materials_penetration`, `materials_degradation` — all default
`true`, migrated by `_migrateMaterialSettingsDefaults()`.

---

## Favorites System

**Files**: state in `charactersheet-state.js` (~L22198–22365), UI in `charactersheet.js` (~L5837–6160, Actions hub).

Lightweight cross-tab "star this thing" surface. Any feature/spell/attack/item/resource/ability can be favourited and surfaces in the Actions hub favourites strip.

### State Shape

```javascript
_data.favorites = [
    {
        id: "feature:Rage",      // "type:idSuffix" — stable across renders
        type: "feature",          // feature | spell | attack | item | resource | ability
        name: "Rage",             // Display name (may be re-resolved on load)
        meta: { ... },             // Optional payload (spell level, attack id, …)
    },
];
```

### Public API

| Method | Purpose |
|---|---|
| `isFavorite(type, idSuffix)` | Cheap membership check (used by star icons) |
| `addFavorite(favData, {max = 8})` | Adds; returns `true` if added, `false` if at cap |
| `removeFavorite(id)` | Removes by full `id`; returns `true` if removed |
| `toggleFavorite(favData, {max = 8})` | Returns `"added"`, `"removed"`, or `null` (cap hit) |
| `_resolveFavorite(fav)` | Re-resolves the entity (handles renames, source migrations) — returns `{found, entity, …}` |
| `isFavoriteResolved(fav)` | Bool wrapper around `_resolveFavorite` |
| `getOrphanedFavorites()` | Returns favourites whose source entity no longer exists |
| `cleanupOrphanedFavorites()` | Removes orphans in-place; returns removed count |

### Invariants

- **Cap = 8 favourites** by default (configurable per call).
- **Stable IDs**: `id` is the canonical key. `name` may drift; resolution falls back to the entity lookup.
- **Orphan handling is opt-in**: the page surfaces a "Remove N orphans" toast button rather than auto-pruning, to protect against transient data-load failures.
- **Items use a parallel legacy favourites system** (item starring predates this one) — `_data.favorites` does not duplicate it.

---

## Apply Buff Modal

**Files**: button in `charactersheet.js` (~L6411, Active States section), helpers in `js/charactersheet/charactersheet-buffpicker-helpers.js`.

A modal for **non-casters** (and anyone tracking party buffs) to apply a buff spell cast on them — Aid, Bless, Haste, Mage Armor, etc. — without having to know spellcasting mechanics. Activated via the **"Apply Buff"** button in the Active States section.

### Helper Module (`charactersheet-buffpicker-helpers.js`)

Pure helpers, ~170 lines, no DOM dependencies — safe to unit-test.

| Export | Purpose |
|---|---|
| `BUFF_CATEGORY_ORDER` | Display order: `["defense", "offense", "healing", "movement", "utility"]` |
| `BUFF_CATEGORY_META` | Per-category `{label, icon, colorClass}` |
| `categoriseBuffEntry(spec)` | Classifies a buff spec into one of the 5 categories |
| `buildBuffEffectChip(eff)` | Renders one effect as a compact chip (e.g. `+1 AC`, `+1d4 attack`) |
| `getBuffEffectChips(spec)` | Flattens a buff spec into an array of chip descriptors |
| `formatBuffDuration(duration, concentration)` | Human-readable duration string |
| `isBuffSpellActive(displayName, activeStates)` | True if the buff is already in `_data.activeStates` |

### Behaviour

- Buff specs come from the spell registry (`_parseBuffs`) — same source the casting flow uses, so a buff applied via this modal matches one cast normally.
- Concentration buffs respect the existing concentration cascade (taking a new one drops the old).
- Already-active buffs are shown disabled with a "Currently active" badge.

---

## Lore Skills (TGTT)

Rendered inline in the **Skills** tab via `_renderLoreSkillsSection()` in `charactersheet.js`. Each Lore-skill roll row has a separate **Add/Edit source note** action with an inline plain-text editor; notes are stored on that skill's `customSkills` entry, with blank defaults for older saves. See [TGTT Homebrew → Lore Skills](./13-tgtt-thelemar-homebrew.md#lore-skills) for the rule and state methods.

---

## Filtered picker grammar (empty / reset / disclosure / popovers)

**Helper**: `js/charactersheet/charactersheet-filter-picker-helpers.js` (`CharacterSheetFilterPickerHelpers`).

Add Item and Add Spell call `bindPickerEvents` after building their initial
results. It focuses search immediately and paints the latest typed value at
most once per animation frame. Each modal aborts its own listeners and pending
frame on close. Filter buttons still act immediately. Add Item still groups
the first 150 sorted matches; Add Spell still virtualizes the full result.

Shared UX for Add Spell / Item / Feat, conditions source filter, builder spell pickers, and custom-abilities search:

| Control | Meaning |
|--------|---------|
| **Select none** | Empty the multiselect (was Clear All / Clear / None) |
| **Reset filters** | Restore that modal's **open defaults** (e.g. My Classes), clear search + quick chips — not "select every option" |
| Empty canvas | Real empty state + primary Reset when filters/search are dirty |
| Chip pressed | `.active` + `aria-pressed` via `setPressed` (not bare `ve-active`) |
| Progressive disclosure | Item: tabs + collapsed **Filters** + nested facet sections (weapon/armor/props). Spell: primary Class/Level/Source row + collapsed **More filters** (school, components, …) |
| Type-aware facets | `shouldShowTypeFamily(selectedTypes, "weapon"|"armor")` — empty Set = all types; `__NONE__` hides |
| Multiselect menus | `placeAnchoredPopover` / `createExclusivePopoverController` — `position:fixed` so modal overflow cannot clip menus |

Use `shouldShowFilteredEmpty(arr)` instead of `if (!filtered)` — arrays are always truthy. Multiselect All/Clear must call `syncMultiselectChecks` so every row updates. Do **not** migrate these pickers to site `ModalFilterBase` without a dedicated architecture pass.

Add Spell uses `TgttFilter.computeSpellMetadata()` from `js/tgtt-filter.js`,
the same rarity dictionary as the main Spells page. Source IDs resolve through
their displayed abbreviations (for example, `BookOfEbonTides` → `BoET` → Rare).
Explicit subschool rarity/legality markers override source defaults;
`tgttRarity` / `tgttLegality` properties take highest priority. The sheet
normalizes these markers for its multiselects without changing the source
spell or enabling the site's floating TGTT filter.

Class and expanded-subclass selections combine with **OR**; level, school,
rarity, legality, other tags, source, search, and component/ritual/concentration
filters further narrow that union. Virtualization does not limit the logical
result set: all matching spells remain reachable by scrolling.

---

## Custom Abilities

**Files**: UI in `js/charactersheet/charactersheet-customabilities.js` (~3.6K lines), state in `charactersheet-state.js` (`addCustomAbility` / `_registerCustomAbilityGrants` / `removeFeaturesBySourceAbility`).

A homebrew authoring surface for passive / toggleable / limited-use abilities with a rich effect + grant catalog (spells, proficiencies, defensive traits, and features). Grants are applied generically through the same engine real features use: `_registerCustomAbilityGrants` iterates `grants.features` and calls `state.addFeature(...)`, tagged `sourceAbilityId` for teardown.

### Advanced DM Feature Grant (Bug #11)

An **Advanced, DM-gated** path in the ability modal's Grants area lets a player grant a **real feature from any data source** — a class feature, subclass feature, optional feature, feat, or a **pasted** statblock trait / boon / reward JSON. It is applied exactly like a normal feature: `_registerCustomAbilityGrants` routes it through `CharacterSheetClassUtils.buildFeatureStateObject(...)` → `state.addFeature(...)`, so its `uses`/resources/modifiers/effects/choices are parsed automatically (no duplicated parser).

- **Grant shape** (stored in `grants.features`, round-trips through save/load):
  ```javascript
  {
    grantKind: "dataFeature",
    name, source,
    dmGranted: true,
    origin: { sourceType, name, source },  // provenance
    data: { /* full feature payload */ },
  }
  ```
- **UI**: a prominent DM-permission warning banner ("⚠️ Advanced — DM permission required"), a source-type + search picker across the loaded pools (`getClassFeatures` / `getSubclassFeatures` / `getOptionalFeatures` / `getFeats`), and a paste-JSON box for anything not loaded (monster traits, boons, rewards).
- **Provenance / badge**: granted features carry `dmGranted` + `origin`; ability cards show a **👑 DM-granted** badge so the grant stays visible and auditable.
- **Teardown**: removing the ability calls `removeFeaturesBySourceAbility`, which delegates to the canonical `removeFeature(id)` so mirrored resources/modifiers are fully cleaned up.
- **Backward compatible**: legacy optional-feature grants (no `grantKind`) keep their original behavior.

---

*Previous: [Architecture](./02-architecture.md) | Next: [State Management](./04-state-management.md)*
