# System Architecture

## High-Level Architecture

The Character Sheet system follows a **Model-View-Controller (MVC)** pattern with event-driven communication between modules.

```
┌─────────────────────────────────────────────────────────────────────┐
│                           charactersheet.html                         │
│                              (Entry Point)                            │
└─────────────────────────────────────────────────────────────────────┘
                                    │
                                    ▼
┌─────────────────────────────────────────────────────────────────────┐
│                      CharacterSheetPage (Controller)                  │
│                         charactersheet.js                             │
│  ┌─────────────────────────────────────────────────────────────────┐│
│  │ • Orchestrates all modules                                       ││
│  │ • Loads 5etools data (races, classes, spells, items)            ││
│  │ • Manages character save/load                                    ││
│  │ • Routes events between modules                                  ││
│  └─────────────────────────────────────────────────────────────────┘│
└─────────────────────────────────────────────────────────────────────┘
           │
           ├──────────────┬──────────────┬──────────────┬─────────────┐
           ▼              ▼              ▼              ▼             ▼
┌──────────────┐ ┌──────────────┐ ┌──────────────┐ ┌──────────────┐ ┌────────────┐
│    State     │ │   Builder    │ │   Combat     │ │   Spells     │ │  Features  │
│ (Model)      │ │ (Wizard)     │ │ (Actions)    │ │ (Casting)    │ │  (Display) │
└──────────────┘ └──────────────┘ └──────────────┘ └──────────────┘ └────────────┘
           │              │              │              │             │
           ├──────────────┴──────────────┴──────────────┴─────────────┘
           ▼
┌─────────────────────────────────────────────────────────────────────┐
│                     CharacterSheetState (Model)                       │
│                      charactersheet-state.js                          │
│  ┌─────────────────────────────────────────────────────────────────┐│
│  │ • Stores all character data                                      ││
│  │ • Computes derived values (modifiers, AC, spell DC, etc.)       ││
│  │ • Provides serialization (toJson/loadFromJson)                  ││
│  │ • Class-specific calculations (getFeatureCalculations)          ││
│  └─────────────────────────────────────────────────────────────────┘│
└─────────────────────────────────────────────────────────────────────┘
```

## Module Dependency Graph

```
                    CharacterSheetPage
                          │
    ┌─────────┬───────────┼───────────┬─────────┬─────────┐
    │         │           │           │         │         │
    ▼         ▼           ▼           ▼         ▼         ▼
 Builder   Combat      Spells    Inventory  Features    Rest
    │         │           │           │         │         │
    │         ▼           ▼           ▼         ▼         │
    │    ┌────────────────────────────────────────┐       │
    │    │                                        │       │
    └───▶│        CharacterSheetState             │◀──────┘
         │                                        │
         │  • _data (raw character data)          │
         │  • getters/setters for all fields      │
         │  • computed values (modifiers, etc.)   │
         │  • getFeatureCalculations()            │
         │  • Active States (Rage, etc.)          │
         │  • Conditions & Effects                │
         │                                        │
         └────────────────────────────────────────┘
              │
              ▼
         ┌────────────────────┐
         │   Parser Helpers   │
         │                    │
         │ • FeatureUsesParser│
         │ • NaturalWeaponParser│
         │ • SpellGrantParser │
         │ • FeatureModifierParser│
         └────────────────────┘
```

## Data Flow

### 1. Initialization Flow

```
1. charactersheet.html loads
2. CharacterSheetPage.pInit() called
3. Load 5etools data files (races, classes, spells, items, feats)
4. Initialize UI elements
5. Read the canonical IndexedDB roster into the Page cache
6. Initialize sub-modules (builder, combat, spells, etc.)
7. Load an explicit or remembered character (including recovery checks), or start a pristine draft
8. Render all UI sections
```

The quick selector and [Characters library](04-state-management.md#character-drafts-roster-persistence-and-deletion)
use the same Page roster. `CharacterSheetLibrary` owns only the modal and filtering.
The Page resolves stable IDs against fresh storage before acting. Opening a character
can apply pending transfers; copying or exporting an inactive character never does.

### 2. User Action Flow

```
User Action (e.g., "Add Class")
        │
        ▼
┌──────────────────┐
│ Event Handler    │  (in appropriate module)
│ e.g., _onAddClass│
└────────┬─────────┘
         │
         ▼
┌──────────────────┐
│ State Mutation   │  this._state.addClass(...)
└────────┬─────────┘
         │
         ▼
┌──────────────────┐
│ Recalculation    │  Derived values updated automatically
└────────┬─────────┘
         │
         ▼
┌──────────────────┐
│ UI Re-render     │  this._page.renderAll() or specific render
└────────┬─────────┘
         │
         ▼
┌──────────────────┐
│ Auto-save        │  this._page.saveCharacter()
└──────────────────┘
```

### 3. Cross-Page Entity Transfers

`items.html` and `spells.html` can send the currently viewed entity to a saved
character without rewriting the character document directly:

```
ItemsPage / SpellsPage
  → CharacterSheetItemTransfer / CharacterSheetSpellTransfer
  → CharacterSheetEntityTransfer (shared transport)
  → durable per-character transfer record
  → CharacterSheetPage editor-only load/live notification
  → entity adapter normalization
  → CharacterSheetState.addItem() / addSpell()
  → save character
  → acknowledge transfer
```

The queue is intentional. Character saves are whole documents, so directly
editing `charsheet-characters` from another page could be overwritten by an
already-open sheet with older in-memory state. Transfer IDs are recorded on the
character until acknowledgement, making consumption idempotent across refreshes,
retries, and interrupted saves.

`CharacterSheetControl` binds the Page to `js/shared/record-control.js` for
one character ID at a time. Viewers load a projection only. The editor checks
its grant and load generation after transfer I/O and again before acknowledging
the queue. A handoff starts from a fresh read; changing the device's last-opened
ID never changes the authority of an existing tab.

`CharacterSheetEntityTransfer` owns locking, persisted queue mutation,
`BroadcastChannel` notification, snapshot rollback, applied-ID tracking,
acknowledgement, and target cleanup. Entity adapters keep their own storage
keys/channels and validate/apply their payloads. This preserves the public item
transfer contract while avoiding a second copy of the transport lifecycle for
spells. The sheet consumes all registered transfer types together, renders once,
saves once, and only then acknowledges newly applied operations. Malformed or
failed operations remain queued for retry. Live notification processing carries
the notified character ID through the serialized worker and stages changes in an
isolated state copy. It rechecks both character ownership and the load generation
before commit, render, save, and acknowledgement, so switching or reloading leaves
the original queue pending. If the same character is edited while transfer I/O is
pending, the staged snapshot is rejected and the operation is replayed against the
latest state. Repeated conflicts are surfaced and remain queued rather than being
silently dropped. Load-time transfers are also staged against the loaded character
and committed only while that load's generation is still current.

### 4. Calculation Flow

When a derived value is needed (e.g., spell save DC):

```
getSpellSaveDc(className)
        │
        ├─── Get proficiency bonus (getProficiencyBonus)
        │           │
        │           └─── Calculate from total level
        │
        ├─── Get spellcasting ability for class
        │           │
        │           └─── Look up in class data
        │
        ├─── Get ability modifier (getAbilityMod)
        │           │
        │           ├─── Base score
        │           ├─── + Racial bonuses
        │           ├─── + ASI bonuses
        │           ├─── + Item bonuses
        │           └─── Calculate modifier
        │
        ├─── Get custom modifiers
        │
        └─── Return 8 + proficiency + ability mod + custom
```

## Module Responsibilities

### CharacterSheetPage (`charactersheet.js`)

**Role**: Main controller / orchestrator

**Responsibilities**:
- Initialize all sub-modules
- Load and cache 5etools data
- Manage character persistence (localStorage)
- Route events between modules
- Coordinate UI rendering

**Key Methods**:
```javascript
pInit()              // Initialize everything
_pLoadData()         // Load 5etools JSON files
saveCharacter()      // Persist to localStorage
renderAll()          // Update entire UI
getState()           // Return CharacterSheetState instance
```

### CharacterSheetState (`charactersheet-state.js`)

**Role**: Data model / calculation engine

**Responsibilities**:
- Store all character data
- Compute derived values (modifiers, AC, DC, etc.)
- Class/race/subclass feature calculations
- Active state management (Rage, conditions)
- Serialization/deserialization

**Key Methods**:
```javascript
// Basic info
getName(), setName()
getRace(), setRace()
getClasses(), addClass(), removeClass()

// Ability scores
getAbilityScore(), getAbilityMod()
setAbilityBase(), setAbilityRacialBonus()

// Computed values
getAc()
getProficiencyBonus()
getSpellSaveDc()
getFeatureCalculations()  // Class-specific mechanics

// Active states
addActiveState(), removeActiveState()
isStateTypeActive()

// Serialization
toJson(), loadFromJson()
```

### Item Transfer Helpers

- `charactersheet-item-utils.js` is the shared catalog-item normalization seam.
  Both the Character Sheet inventory picker and cross-page transfers must use it.
- `charactersheet-item-transfer.js` owns saved-character labels, the durable
  transfer queue, live-tab notification, idempotent state application, and
  acknowledgement.
- A transfer is acknowledged only after the receiving character saves
  successfully. Failed or interrupted operations remain queued for retry.

### CharacterSheetBuilder (`charactersheet-builder.js`)

**Role**: Character creation wizard

**Responsibilities**:
- Step-by-step character creation UI
- Race/class/background selection
- Ability score assignment (standard array, point buy, manual)
- Skill/tool/language proficiency selection
- Apply choices to state

**Steps**:
1. Race selection
2. Class selection
3. Ability scores
4. Background selection
5. Skills & proficiencies
6. Review & create

### CharacterSheetCombat (`charactersheet-combat.js`)

**Role**: Combat actions and tracking

**Responsibilities**:
- Attack creation and management
- Attack/damage rolling
- Initiative rolling
- Death save tracking
- Condition management
- Combat spell casting
- Stamina point tracking (for TGTT)

### CharacterSheetSpells (`charactersheet-spells.js`)

**Role**: Spellcasting management

**Responsibilities**:
- Spell slot tracking
- Known/prepared spells
- Spell casting (with slot consumption)
- Pact magic (Warlock)
- Ritual casting
- Concentration tracking

### CharacterSheetInventory (`charactersheet-inventory.js`)

**Role**: Item and equipment management

**Responsibilities**:
- Item storage and display
- Equipment (equip/unequip)
- Attunement management
- Currency tracking
- Encumbrance calculation
- Item charges

Equipping and attuning use one full `renderCharacter()` before saving. Page
synchronizes item effects before painting dependent stats; do not first rebuild
the list or summaries from the pre-sync state. One synchronous list pass shares
the current powers and Tinker status across rows. Recompute them on the next
pass, including filter-only refreshes. A pending Ioun bond confirmation belongs
to the original character generation and inventory row.

### CharacterSheetFeatures (`charactersheet-features.js`)

**Role**: Feature display and tracking

Class cards share one list of activatable abilities per render, as does
Combat's action economy. Clicking Use still resolves the ability and its
resource against the current character, not against the rendered list.

**Responsibilities**:
- Display class/race features
- Feat management
- Feature use tracking
- Optional feature choices
- Feature description lookup

### CharacterSheetRest (`charactersheet-rest.js`)

**Role**: Rest mechanics

**Responsibilities**:
- Short rest (hit dice spending)
- Long rest (full recovery)
- Feature use recovery
- Spell slot recovery

### CharacterSheetLevelUp (`charactersheet-levelup.js`)

**Role**: Level progression

**Responsibilities**:
- Level up workflow
- New feature acquisition
- Ability Score Improvements
- Subclass selection (at appropriate levels)
- Multiclassing

### CharacterSheetExport (`charactersheet-export.js`)

**Role**: Data import/export

**Responsibilities**:
- JSON export
- JSON import
- Print/PDF generation via `CharacterSheetPdf` (print-optimized HTML → browser Save as PDF)

### CharacterSheetLayout (`charactersheet-layout.js`)

**Role**: UI customization

**Responsibilities**:
- Section reordering via drag-and-drop
- Layout persistence per character
- Edit mode toggle

## Event Communication

Modules communicate through:

1. **Direct Method Calls**: `this._page.saveCharacter()`
2. **State Updates**: `this._state.setHp(...)` triggers recalculation
3. **jQuery Events**: DOM event handlers for user interactions
4. **Render Callbacks**: `this._page.renderAll()` or specific `render*()` methods

## Persistence Layer

Character documents are persisted separately from page-wide UI preferences. The
active top-level tab is a page preference: every successful tab activation writes
its pane selector through `StorageUtil.syncSetForPage()`, and initialization
restores it only after the loaded character has finalized conditional tab
visibility. If the stored tab no longer exists or is hidden for the current
character/settings, the controller activates and stores Overview instead.

```
localStorage
    │
    ├── "5etools-charsheet-characters"
    │       │
    │       └── JSON array of character objects
    │               │
    │               ├── id: unique identifier
    │               ├── name: character name
    │               ├── data: full character state (from toJson())
    │               └── lastModified: timestamp
    │
    └── "5etools-charsheet-current"
            │
            └── ID of currently selected character
```

---

*Previous: [Overview & Goals](./01-overview-and-goals.md) | Next: [Components Reference](./03-components-reference.md)*
