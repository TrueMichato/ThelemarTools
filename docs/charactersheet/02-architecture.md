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

### Campaign Hub semantic-operation boundary

Campaign Hub protocol v3 keeps the canonical online document server-authoritative while preserving local mode.
Without `hubCampaign`, the Character Sheet uses its existing local repository and no semantic-operation network
contract is active.

For Hub characters, the server emits only the ADR 0012 lifecycle allowlist:
`character.operation.proposed`, `.applied`, `.rejected`, `.cancelled`, and `.expired`. An applied payload carries
the normalized version-1 operation and resulting canonical revision; actor identity remains in the authorized
event envelope. Owner/DM truth carries `operationWatermark`, while peers never receive that hidden sequence.

The server/store slice persists and delivers this contract, but this document does not claim that the current
sheet has implemented the later operation-aware `B/L -> R/F` live-edit reconciliation, conflict-modal
coordination, banners, or peer approval UI. Until that client slice lands, ordinary local behavior and existing
Hub repository save/rebase behavior remain unchanged.

Character-scoped asynchronous workflows capture the character ID they started with and revalidate it after every
`await` before releasing a lease, detaching or restoring realtime, navigating, reconciling inventory/effects, or
showing operation feedback. A stale completion may finish its already-issued server request, but it must not mutate
the newly selected character's client lifecycle. A completed move preview is authority-bearing state: it is bound
to the character ID, character-load generation, source campaign, and destination campaign, and character-scope
reset clears it. Partial bulk deletion uses the server-confirmed committed-prefix IDs; if the character selected
while deletion was in flight is in that prefix, the sheet conceals it instead of restoring realtime.

DM truth is one explicit `dm_readonly` access mode. Native form controls, contenteditable regions, and custom
`[role="button"]` controls are disabled before input; the capture guard blocks click, Enter/Space, context-menu,
drag/drop, and long-press activation while preserving navigation and the safe Character selector, More, Roll Log,
Export, and Print paths. Manual pointer interactions which do not use HTML drag events, including sticky-note
movement, capture character ID/load generation/access at pointer-down, recheck owner authority during movement and
completion, and restore their pre-drag DOM position when fenced. Character-scope teardown also removes Play Mode's
sticky overlay and cancels an active drag, so an owner-to-owner selector switch cannot overwrite a duplicated note
ID. `CharacterSheetModal` owns every sheet-created body modal through both its async and synchronous wrappers;
`InputUiUtil` automatically enters the same ownership seam. Character/access transitions synchronously conceal
and close those overlays, suppress stale close callbacks, convert stale generic-input completions into cancellation,
and block retained controls from firing against a replacement character. Mutating modal handlers still perform a
final current-owner check before changing state. Body-portaled spell, ability, attack, and mobile menus
likewise recheck access inside their action callbacks. Late Play Mode and other renders reapply the same access
mode. Recipient-framed award notices are owner-only in this view, while metadata-only projection/inventory
invalidations continue to refresh the authorized DM projection.

### Campaign Hub content-policy boundary

An authenticated campaign Character Sheet receives typed content-policy version 1 plus the generated site and
active campaign-brew catalog from `HubCampaignContext`. `CharacterSheetPage.filterByAllowedSources()` delegates
to the shared `js/hub/hub-content-policy.js` evaluator, so Builder, Level Up, Quick Build, supported Respec
replacement flows, and spell/feat/item/class/species pickers intersect source, canonical species UID, and
2014/2024 edition policy.

Picker filtering is not authority. Every campaign character admission and policy-sensitive server delta is
re-evaluated against the exact active rules-version ID. A loaded legacy character is evaluated as a report:
existing noncompliant identities remain playable and removable, and the campaign panel renders at most six
sorted actionable warnings. A write compares prior and candidate canonical `kind + uid` multiplicity, so
unrelated play edits remain valid while newly introduced disallowed or unknown content is rejected.

Campaign brew is a temporary availability overlay and never mutates personal brew. Personal content absent
from the campaign bundle cannot widen policy. Context rollback, reconnect refresh, campaign switch, logout,
access loss, or explicit local navigation generation-fences pending loads and removes stale content filters and
reports. Signed-out and `?local=1` repositories retain the pre-Hub behavior.

Local and campaign authority are route-fixed and visibly labelled. Campaign-backed routes use
`hubCampaign`; explicit local routes use `local=1`. A campaign character entering Local mode carries a
separate validated `returnHubCampaign`/`returnHubCharacter` pair rather than reusing the local `id`
parameter. The current repository finishes its normal save/recovery flow before navigation, then the page
advances its character generation, fences callbacks, and suspends campaign context/realtime. The existing
pagehide lifecycle preserves those owners for BFCache or disposes them for terminal navigation. A refused
save/recovery leaves the user in the current authority. Campaign Overview and ordinary campaign-context entry
emit the same canonical route form, so both resolve the same Hub id/revision while any local copy remains an
independent document.

### 1. Initialization Flow

```
1. charactersheet.html loads
2. CharacterSheetPage.pInit() called
3. Load 5etools data files (races, classes, spells, items, feats)
4. Initialize UI elements
5. Initialize sub-modules (builder, combat, spells, etc.)
6. Load saved characters from localStorage
7. If character selected, load into state
8. Render all UI sections
```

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

### 3. Calculation Flow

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

### CharacterSheetPeerTargeting (`charactersheet-peer-targeting.js`)

**Role**: Campaign-only sender coordination for accepted peer spell/effect templates

**Responsibilities**:
- Fail closed unless the campaign advertises the exact protocol-4 source-cost capability
- Discover targets through authorization-scoped projections and submit only opaque `targetRef`
- Keep proposal/cancel command identities stable across retries
- Render source-owner pending and terminal status without target truth or source resource internals
- Refetch on reconnect/focus and fence stale responses on character switches

The independently reviewed A4 boundary also requires the separate exact protocol-6 multi-target capability and
a reviewed descriptor. Held A5 maps only PHB/XPHB Mass Healing Word through the production resolver, with a
six-candidate ceiling and minimum standard slot 3; the generic fixture ceiling stays eight. Shared
`hub-healing-word-spells.js` supplies static edition/slot/count/table-boundary descriptors used by browser and
server. Healing Word uses the existing singular manual-consent flow. Neither capability default nor enrollment
changes. Group 1 adds `hub-reviewed-peer-spells.js` for PHB/XPHB Prayer of Healing and Mass Cure Wounds (multi,
caps 6 / XPHB Prayer 5), Heal (singular HP only) and Lesser/Greater Restoration (singular; a "Choose Effect" picker
lists only the representable conditions and shows unsupported options as text). `loadFromJson()` prunes condition
active states whose condition a Hub `condition.remove` deleted. Range/sight, bonus-action/verbal eligibility and PHB undead/construct applicability are explicitly
table-adjudicated, not inferred from consent/privacy. A reviewed descriptor freezes opaque candidates without local cost;
fresh outgoing/detail drives per-character response status and source subset finalization. As soon as the server
advertises `canFinalize` (any approved leg, even while other owners are still silent) the source card becomes an
actionable "Choose recipients, then apply …" prompt with an `Apply <effect> to N selected` button, says how many
owners have not answered and that applying skips them, and the cast toast points the caster there. A candidate who
approves after the cast joins the default selection unless the caster deselected it. A finalize click during
authority revalidation or behind an unresolved cancel shows a reason (and refreshes) instead of silently doing
nothing. Source-owned candidates
are auto-approved only for this new workflow, not singular Cure Wounds or Healing Word. Account-wide incoming cards resolve exact
owned identity through fresh `owner_truth.targetRef` equality and open the corresponding shared Sheet route before
consent. HTTP receipts and realtime legs use only the existing repository delivery queue for adoption.
Character-scope projection, rules and lifecycle invalidations synchronously conceal targeting and close its picker,
even behind a save. Campaign-scope projection invalidations, which the server emits for every character write in
the campaign including the viewer's own autosaves, are refetch cues: they do not reload campaign rules or
re-render the sheet. Because a peer's sharing-policy change arrives in the same metadata-free shape, a non-echo
campaign invalidation emits `targetingRevalidate`: `revalidateProjections()` bumps the target read fence and, only
while the picker is open or a draft shows a target name, re-reads the authorized targets. A re-read that still shows
every on-screen target identically (extra newly visible targets are ignored) keeps the picker and its selection; a
removed or changed target or a failed re-read closes the picker and conceals draft target names
(`concealProjections()`) without suspending targeting, and a pick made meanwhile is held until the re-read
settles. Party Inventory re-reads `/character-projections` and hides/rechecks only when an authorization key its
view was built from (projection revision, visible name, roster target refs) is missing or the read fails; a party
read superseded by the cue is re-read rather than reported as a failed refresh. While that recheck is pending, the
inventory rows' Share buttons stay in place but are disabled with a "Rechecking sharing permissions..." title, so a
click is never silently swallowed; they re-enable when the authoritative party read restores authority. The own echo is device-scoped (same account and this page holds the fresh editor lease) and
is ignored (see the refresh churn contract in `docs/hub/realtime-protocol.md`). Peer targeting and pending effects
render only when their fingerprinted view changes, and refetch on window focus or tab restoration only while
realtime is not live, after a failed load, or while a draft awaits reconciliation. The coordinator's
`resyncTick` is the retry clock for failed reads: the sheet's authoritative reconcile, Roll History
(`onHubResyncTick`), pending effects and peer targeting (`onResyncTick`) and Party Inventory each retry only while
their own failure or pending flag is set.

Held XPHB Lay on Hands routes the actual feature Use control through an amount prompt and the same singular
target/owner-consent controller. The visible pre-confirmation copy explains equal HP-point cost and the
table-adjudicated touch/bonus-action boundary. `_ensureXphbLayOnHandsResource()` binds exact checked-in class
feature evidence to one reciprocal ordinary resource, preserving IDs/spent points and current/max mirrors
through acquisition, load/save, level-up/down/respec, rest and parser recalculation. Unsupported contradictory
bindings are diagnosed, not silently normalized. A declined/failed/no-effect singular operation spends nothing;
an explicit local choice spends only the chosen points and leaves target healing to the table.
Legacy resource reconciliation needs an exact feature-ID link or exact resource `featureRef`; a name alone
never supplies ownership, except for the exact pool the Sheet minted before the binding existed (sole Paladin,
sole feature, keys exactly `{id, current, name, max, recharge}`, long rest, `max = 5 × level`), which is adopted
in place and saved on load via `consumeLayOnHandsBindingRepair()`. The host class is a sole XPHB or TGTT
Paladin (`isReviewedLayOnHandsHostClass`); the TGTT class reuses the verbatim XPHB feature. Explicit unrelated PHB manual pools are preserved byte-for-byte during new XPHB
acquisition, which creates a distinct resource ID. Anonymous/malformed legacy pools remain unsupported with
the normal diagnostic. Existing reciprocal links do not permit contradictory resource source/class/UID/brew
provenance; the server independently rechecks it before proposal and final cost.
The coordinator stamps queued semantic envelopes with an authority epoch; its immediate invalidation advances the
page context fence and pauses HTTP, realtime, pending-resync and canonical adoption until fresh authorized context.
Stale applied evidence remains in the existing ordered resync queue without committing coverage or watermark.
Durable command/no-op staging rolls back if authority changes at adoption; suspended effects cannot publish notices.
Canonical projection demand remains in the request slot during the canonical await, not just while queued.
An authority-fenced read leaves it unfinished; fresh authorized context recaptures authority/context tokens and
automatically retries. Old completion cannot erase a newer coalesced demand. The original character-load,
account, campaign, access and repository scope must still match; terminal teardown clears demand.
Recoverable reconnect refreshes attempt tokens rather than treating the realtime generation as terminal scope loss.
Unavailable-authority drains stop instead of spinning, while recoverable same-scope BFCache suspension is not
terminal teardown.
Fresh reconnect generations are not authorization. The shared operation-authority readiness barrier requires
an installed context and no pending refresh/revalidation, unavailable policy, or authority/rules hold.
Canonical scheduling/drain/attempt guards and HTTP/WebSocket/resync adoption/staging all use that barrier.
Installing the authorized context and overlays opens it before recovery resumes. Ordinary transport loss retains
exact coverage and unfinished resync evidence; terminal teardown still clears them. Recovery-storage reads are
also deferred until context installation so they cannot expose uncommitted staged command snapshots.
When a queued stale receipt first retains exact evidence after authorization is already installed, its fenced
result schedules the existing semantic resync instead of waiting for another invalidation. Recovery captures
character-load/account/campaign/access/repository scope as well as fresh attempt tokens; the microtask coalesces
the latest authorized scope and rechecks readiness. Canonical demand waits while semantic evidence is pending,
then resumes after exact-leg recovery clears the save block. Matching HP/revision alone does not prove this
handoff completed: the next ordinary save must work without another effect application or PATCH.
Fresh owner loads discard only an unprovable, settled submit cache after teardown; genuine durable drafts retain
their exact command-backed snapshot coverage. Recovery replay includes all existing tracks and starts at zero if
any track's sequence is unknown, rather than excluding an earlier changed leg behind a newer watermark.
Revisionless no-op legs add exact coverage to every ordinary/conflict/durable track, with no sheet adoption/redraw,
save, or canonical watermark advance. The actor-scoped tab-session no-op journal is bounded to 256 leg identities.

The spell module calls this coordinator after slot and casting-option selection but before any local resource
mutation. A handled campaign proposal returns immediately; ordinary, unsupported, local, and signed-out casts
continue through the pre-existing local flow.

### CharacterSheetInventory (`charactersheet-inventory.js`)

**Role**: Item and equipment management

**Responsibilities**:
- Item storage and display
- Equipment (equip/unequip)
- Attunement management
- Currency tracking
- Encumbrance calculation
- Item charges

### CharacterSheetFeatures (`charactersheet-features.js`)

**Role**: Feature display and tracking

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
5. **Campaign Realtime Callbacks**: `CharacterSheetRealtimeCoordinator.on()` delivers connection/cursor
   metadata, projection invalidations, and semantic-operation lifecycle events for the open canonical campaign
   character.

The campaign realtime coordinator starts only after authenticated campaign activation and canonical character
load. It routes the exact `character.operation.*` allowlist through the HTTP repository's save queue and fences
callbacks on switch, detach, access loss, logout, and terminal page hide. A missing canonical cursor ref or a
matching remote archive/move event queues teardown behind already-accepted operation delivery. A persisted
`pagehide` suspends the socket; persisted `pageshow` resumes the same client with its sequence/deduplication
state intact. Applied semantic operations are reconciled live by the ADR 0012 `B/L -> R/F` layer: the accepted base becomes
`R = E(B)`, live state becomes `F = E(L)`, and the next save is naturally `diff(R, F)`, so a DM effect and an
unsaved player edit both survive. The operation is applied by the shared pure applicator
(`js/hub/hub-semantic-operations.js`), never by sheet mutators such as `addCondition()` or `takeDamage()`, whose
immunity checks, Thelemar variant remapping, `bloodied` toggling and concentration side effects would make
`F != E(L)` and cause the follow-up patch to fight canonical state. Adoption reuses the existing
`loadFromJson` -> `_reconcileClassFeatures()` -> `_renderCharacter()` path; rendering runs after the transaction
commits so a paint failure cannot roll back coherent state. Client-derived state such as `bloodied` is re-derived
on the live track only and travels to the server as an ordinary owner patch.

## Persistence Layer

Campaign-backed sheets use `HubHttpCharacterRepository`; local sheets retain the local repository below.
Realtime lifecycle payloads are memory-only callback values and never enter either persistence backend,
recovery storage, logs, or caches.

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
