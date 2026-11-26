# Components Reference

This document provides a detailed reference for each component in the character sheet system.

## CharacterSheetPartyInventory

**File:** `js/charactersheet/charactersheet-party-inventory.js`

An owned campaign Sheet uses one composer for Deposit, approval-required Request, and Pass.
The item picker supports safe partial stacks or a currency-only command; CP/SP/EP/GP/PP remain
separate denominations without conversion. A player Request always targets the open owned character.
Existing direct DM/co-DM and same-owner moves retain server-derived authority; selecting an intent
does not grant direct withdrawal permission. Local, signed-out, detached and non-owner Sheets do not
activate this integration.

`_setDraftIntent()` explicitly resets the previous source, recipient and quantities. Ordinary
authoritative refresh retains editable raw values and focus instead of silently clamping quantities
or choosing a replacement recipient. Changed item metadata requires explicit reselection. Carry
previews use current authorized profiles and preserve lower-bound/unavailable states; they never
infer a peer's hidden capacity or allocate shared stash weight to a character.

Sent commands retain their exact body, rules pin and idempotency identity. Pending outgoing
rows reuse the authorized transfer listing and existing cancellation/recovery handler. A confirmed
commit or cancellation remains confirmed if balance refresh fails; retrying that refresh reads
authority rather than issuing another transfer. A known terminal transfer remains recoverable after
its proposal replay deadline; proposal-expiry delegation applies only while transfer identity is unknown.
Fresh commands recheck connection readiness after the awaited source save and remain unsent until
another explicit submission if transport becomes unavailable or reconnecting. Terminal changes schedule owner catch-up through
the serialized repository path. Realtime-triggered refreshes run in the background: once the stash is visible
they do not show a loading state, and a refetch whose authorized view is unchanged does not re-render or
announce. The controller refreshes on the transition to live (not on every periodic resync), and another
member's campaign-scope projection invalidation refetches without concealing; the viewer's own write echo is
ignored. Sharing-policy projection revalidation conceals peer labels and blocks submission;
membership/scope changes conceal shared details and discard editable drafts. Existing Share...
focus/scroll/announcement, return focus and incoming Accept/Reject notice remain available.

If a positive proposal acknowledgement arrives during projection revalidation, the controller retains
only same-draft read/settlement demand in `awaitingAuthorityRefresh`. Fresh authorized transfer/stash
reads and successful serialized owner catch-up must finish before the acknowledged composer closes.
Failed reads keep that demand for a later refresh; missing exact status, actual role loss, scope changes
and unresolved decisions block settlement. No automatic proposal, acceptance or save is introduced.
Temporary revalidation is explained as an authority check, not falsely reported as a role demotion.

These are local B2 source changes, not a deployed or physically accepted inventory release.
See the [Hub transfer contract](../hub/api-reference.md#party-inventory-and-transfer-routes).

## CharacterSheetRollHistory

**File:** `js/charactersheet/charactersheet-rollhistory.js`

Local mode keeps its session-only latest-200 log and Clear control. Campaign mode uses the
`character.roll_history.v1` owner read over existing events: the owner's latest 200 authorized own
rolls persist across devices and reload; DM inspection has no personal-history access. Campaign Clear
is absent. History synchronization never saves the character or acquires its editor lease.

`activateHubScope()` binds account/campaign/character, restores attempted-command recovery, and reads
history. `receiveHubRoll()` deduplicates POST/socket/history event IDs and confirms only matching exact
commands. `pRefreshHubHistory()` replaces through the server high-water boundary while retaining newer
socket events. `pRetryHubRoll()` checks exact command history before replaying the same immutable request
inside its 23-hour deadline. `onHubConnectionState()` fences suspended callbacks and conceals/clears on
access loss; `resetCharacterScopeUi()` resets visible scope without deleting recovery on an ordinary switch.
`onHubAuthorityChanged()` immediately conceals retained events and fences old-role callbacks before
refreshing current authorization. Failed replacement keeps those events concealed while preserving
attempted-command recovery; socket arrivals during replacement require a fresh authoritative refill.

Sending, Synced, Unsynced (device-only), Checking history, and Outcome unconfirmed are distinct. Attempted
commands persist before POST in account/campaign/character-scoped session storage, independently of the
display cap. Reload and reconnect never auto-resend; failed/expired/mismatched reconciliation stays
unconfirmed. Unavailable recovery storage blocks sends explicitly. Offline rolls are not cloud queues.
Changing future-roll audience remains a deliberate owner setting save. See the
[Hub API contract](../hub/api-reference.md#owner-roll-history-source-candidate-not-deployed).

The nonmodal panel preserves keyboard focus across pending/checking/synced row replacement.
Escape closes it and returns focus to the toggle; closed controls are inert. Recovery display
values are reconstructed from the immutable request rather than mutable saved row metadata.

## CharacterSheetSharing

**File:** `js/charactersheet/charactersheet-sharing.js`

The same owner-sharing component serves campaign and ordinary Sheet entry. The whole panel starts
collapsed behind a keyboard-operable button with `aria-expanded` and `aria-controls`. Its inner Basic
sharing and Saved player preview start open; Advanced field overrides and each field start closed. Native summaries
support keyboard expansion and visible closed/open markers. Disclosure state is instance-local UI state,
not character JSON or projection policy. Closing a section does not discard its unsaved values or save
anything. The preview always describes the saved result, not the draft.
Loading errors, invalid-policy recovery and save feedback remain visible outside the collapsed form.

`render()` captures disclosure states before replacing the old tree. `getFocusRestorer()` lets
`CharacterSheetCampaign.render()` restore the active control, or the enclosing summary if it is now
closed. A collapsed outer panel restores focus to its toggle instead of a hidden control. Outer and
nested open states, drafts and focus survive parent rerenders without a policy save or character write.
Stable control IDs preserve focus across preset/mode changes; authoritative character/scope
refresh creates a new sharing instance rather than carrying a previous character's draft into it.

## CharacterSheetPage

**File**: `js/charactersheet/charactersheet.js`  
**Lines**: ~5,861  
**Role**: Main Controller

### Focused name drafts

`_renderBasicInfo()` delegates the name field to `_renderNameInput()`. An edited, focused name is retained
through late renders only for the same character and load generation. Untouched input follows canonical
updates; character/load changes, read-only access and blur restore canonical rendering. The render-scope
record is transient controller state, not character JSON, and rendering neither commits nor saves the draft.
The ordinary `change` handler still performs the actual state update/save.

### Explicit local entry actions

The Campaign manifest links to `charactersheet.html?local=1` for Open, with `localAction=create` or
`localAction=import` for the other two choices. `_pHandleLocalActionUrl()` runs after Sheet initialization,
consumes only the one-shot action parameter, and delegates to the existing New Character or Import
controller. It rejects non-local/cloud authority with visible feedback. These routes never create a
campaign copy; adding a cloud copy remains an explicit separate action.

### Create character in this campaign (`hubAction=create`)

The campaign page's primary action links to `charactersheet.html?hubCampaign=<id>&hubAction=create`
(`getCampaignCharacterCreateUrl` in `js/hub/hub-character-sheet-routes.js`). `_pHandleHubActionUrl()` consumes
the one-shot parameter after initialization and opens the builder only on a campaign page whose context is
installed and current and whose membership role is `dm`, `co_dm` or `player`; otherwise it shows why and keeps
the builder closed. While a campaign page has no installed context, `filterByAllowedSources`,
`isCampaignContentEntityAllowed` and `isCampaignContentMutationAllowed` return nothing/deny, and the builder
renders a blocking notice instead of an unfiltered step.

Until the builder finishes (`saveCharacter({isBuilderFinish: true})`), saves only refresh a one-time local
backup through `LocalCharacterRepository`; nothing reaches the campaign. The finishing save writes the backup
first (`getCampaignCreateLocalBackupData`: no campaign overlays, carry authority stripped, own local id,
`localBackup: {kind: "campaignCreate", campaignId, campaignName, createdAt}`), then creates the campaign
character once through the repository create intent and rewrites the URL to the cloud character. The local list
labels the backup "Backup of <name> (<campaign>)" (`getLocalCharacterDisplayName`); it is never synced. A rejected
create reports the actionable campaign message and where the backup is. Opening the backup on the local sheet
shows a warning in the campaign connection panel (`CharacterSheetCampaign._getLocalBackupNotice()`) that it is a
one-time local snapshot that is not synced with the campaign character. Opening the builder clears the page's
never-saved blank character without saving it (`_onNewCharacter({isSkipSaveOfBlankNew: true})`), and the
connection panel restarts an interrupted load for the new character (`resetCharacterScope()`), then refreshes to
the campaign once the create succeeds.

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
| `saveCharacter()` | Persists current character to localStorage |
| `loadCharacter(id)` | Loads a character by ID |
| `renderAll()` | Re-renders entire UI |
| `rollDice(count, sides)` | Utility for dice rolling |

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

// Set components
setAbilityBase(ability, value)
setAbilityRacialBonus(ability, value)
setAbilityAsiBonus(ability, value)
setAbilityMiscBonus(ability, value)
```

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

## CharacterSheetSpells

**File**: `js/charactersheet/charactersheet-spells.js`  
**Lines**: ~2,661  
**Role**: Spellcasting Management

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
_renderFeatures()
_getFeatureDescription(feature)
_toggleFeatureExpand(featureId)

// Feature Uses
_useFeature(featureId)
_recoverFeatureUses(featureId)
```

---

## CharacterSheetRest

**File**: `js/charactersheet/charactersheet-rest.js`  
**Lines**: ~391  
**Role**: Rest Mechanics

### Key Methods

```javascript
// Short Rest
_showShortRestDialog()
_performShortRest(hitDiceSpent)

// Long Rest
_showLongRestDialog()
_performLongRest()
```

### Short Rest Effects

1. Spend hit dice to heal
2. Recover certain class features
3. Recover Warlock pact slots

### Long Rest Effects

1. Regain all HP
2. Recover hit dice (up to half total)
3. Recover all spell slots
4. Recover all class features
5. Reset death saves

---

## CharacterSheetLevelUp

**File**: `js/charactersheet/charactersheet-levelup.js`  
**Lines**: ~3,628  
**Role**: Level Progression

### Key Methods

```javascript
// Main flow
showLevelUpDialog(className)
_applyLevelUp(choices)

// Feature options
_findFeatureOptions(feature, characterLevel)
_renderFeatureChoices(features)

// ASI/Feats
_renderASIChoice()
_applyASI(choices)
```

### Level Up Choices

- Class features automatically applied
- Subclass selection (at appropriate level)
- Ability Score Improvement or Feat
- Optional feature choices (invocations, maneuvers)
- Spell selection for casters

---

## CharacterSheetExport

**File**: `js/charactersheet/charactersheet-export.js`  
**Role**: Import/Export + print entry points + NPC export dialog

### Export Formats

1. **JSON**: Full character data for backup/transfer (download / clipboard)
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

### Print document sections

Page 1: header, abilities, saves, skills, combat, **resources**, attacks, actions, footer (defenses/senses/profs/conditions/carry)  
Later pages: features (compact), spellcasting, equipment, **custom abilities**, **character notes/appearance/portrait**, TGTT, companions, feature details appendix

### Key Methods

```javascript
_showExportDialog()
_showImportDialog()
_showNpcExportDialog()
_importJson(jsonStr)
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

- 72 `itemMaterial` entities from the TGTT brew, six numeric axes each (Density, Damage,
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

Rendered inline in the **Skills** tab via `_renderLoreSkillsSection()` (charactersheet.js ~L2849). See [TGTT Homebrew → Lore Skills](./13-tgtt-thelemar-homebrew.md#lore-skills) for the rule and state methods.

---

## Filtered picker grammar (empty / reset / disclosure / popovers)

**Helper**: `js/charactersheet/charactersheet-filter-picker-helpers.js` (`CharacterSheetFilterPickerHelpers`).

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
