# Party Tracker

The Party Tracker is a DM Screen panel for managing a party of D&D 5e characters. It provides at-a-glance stats, a DC success calculator, and optional Thelemar (TGTT) homebrew integration.

## Architecture

### Class Hierarchy

```
DmScreenPanelAppBase
 └─ PartyTracker              (panel app — thin wrapper)
     └─ PartyTrackerRoot      (controller — rendering, state, settings)
         ├─ PartyTrackerCharacter[]   (data model + per-character UI)
         └─ PartyTrackerDcCalc        (DC probability engine)
```

### Module Map

| File | Class | Role | Approx. Lines |
|------|-------|------|---------------|
| `dmscreen-partytracker.js` | `PartyTracker`, `PartyTrackerRoot` | Panel entry point + main controller | ~290 |
| `dmscreen-partytracker-character.js` | `PartyTrackerCharacter` | Character model, calculations, rendering | ~760 |
| `dmscreen-partytracker-serial.js` | `PartyTrackerCharacterSerializer` | Serialization, static data constants | ~260 |
| `dmscreen-partytracker-dccalc.js` | `PartyTrackerDcCalc` | Probability math, group checks | ~450 |

### Data Flow

```
User input → PartyTrackerCharacter._data → _doUpdate() callback
                                              │
                      ┌───────────────────────┤
                      ▼                       ▼
              board.doSaveStateDebounced()   board.fireBoardEvent("partyTrackerUpdate")
                      │                       │
                      ▼                       ▼
                localStorage              JourneyTracker.syncPartyCharacters()
```

1. User edits a field in the expanded character form
2. The `change` event handler updates `this._data`, then calls `this._doUpdate()` → `onUpdate()`
3. `PartyTrackerRoot` saves state and fires a board event
4. The Journey Tracker (if present) receives the event and syncs player data

## Panel Lifecycle

### Initialization

```javascript
// dmscreen-panels.js registers the panel type
class PanelContentManager_PartyTracker extends _PanelContentManager { ... }

// When the DM Screen loads the panel:
PartyTracker._getPanelElement(board, savedState)
  → new PartyTrackerRoot(board, wrpPanel)
  → root.setStateFrom(savedState)   // deserialize characters + settings
  → root.render(wrpPanel)           // build entire DOM tree
```

### Rendering

`PartyTrackerRoot.render()` builds:

1. **Toolbar** — Add Character button, DC Calc toggle, summary text, Settings gear
2. **Character list** — `<div role="list">` with one `PartyTrackerCharacter` per entry
3. **DC Calculator section** — toggled by the DC Calc button

Each character starts in collapsed (summary row) mode. Clicking the expand button renders the full editing form. Collapsing re-renders the summary row.

### State Persistence

```javascript
getSaveableState() → {
  settings: PartyTrackerCharacterSerializer.serializeSettings(this._settings),
  characters: this._characters
    .filter(c => !this._hubCharacterIds.has(c.data?.id))
    .map(c => PartyTrackerCharacterSerializer.serialize(c.getSaveableData()))
}
```

State is saved to localStorage via `board.doSaveStateDebounced()` on every character add/remove/update and every settings change.

### Hub-linked rows

Rows injected from a Campaign Hub campaign are **read-only and never persisted**: the filter above excludes
them from the saved Board blob, so a projection cannot outlive the authorization that produced it.

`setHubCharacterProjections()` receives ADR 0011 authorization envelopes and dispatches on `kind`. A
`dm_truth`/`owner_truth` envelope maps through `PartyTrackerImporter.mapCharacterSheetData()`; a `peer_profile`
maps through `PartyTrackerImporter.mapPeerProfile()`, which reads the already-projected catalog and never
treats it as a Character Sheet document. A peer profile that shares no identity produces no row at all rather
than a placeholder that would confirm the character exists.

Projections arrive only from the authorization-scoped HTTP projector
(`DmScreenHubController.pRefreshProjections()`); the realtime socket merely triggers a coalesced refetch. See
[docs/hub/adr/0011-authorization-scoped-character-projections.md](../hub/adr/0011-authorization-scoped-character-projections.md). See [Character Model](./02-party-tracker-character.md) for the full serialization format.

## Toolbar Summary

The summary line in the toolbar displays:

```
N chars · Lv X · Carry: Y/Z lb (P%)
```

- **N chars** — total character count
- **Lv X** — average level across all characters (rounded to 1 decimal)
- **Carry** — sum of `currentWeight` / sum of `getCarryCapacity()` with percentage

Calculation in `_updateSummary()` iterates all characters, instantiating temporary `PartyTrackerCharacter` objects to compute carry capacity.

## Settings

Settings are accessed via the gear icon button, which opens a positioned dropdown menu.

### Available Settings

| Setting | Key | Default | Description |
|---------|-----|---------|-------------|
| Enable Thelemar (TGTT) | `enableTgtt` | `false` | Master toggle for all TGTT homebrew rules |
| Carry Weight | `thelemar_carryWeight` | `true` | Passive-Might-based carry capacity (passive Might × 10) instead of STR×15 |
| Encumbrance Tiers | `thelemar_encumbranceTiers` | `true` | House extension: encumbered at ⅓ and heavily encumbered at ⅔ of capacity. TGTT itself defines no tiers |
| Jump Distances | `thelemar_jumping` | `true` | Athletics-based jump instead of STR-based |
| Linguistics Bonus | `thelemar_linguisticsBonus` | `true` | +1 per non-Common language to Linguistics |
| Critical Rolls | `thelemar_criticalRolls` | `true` | Kept Nat 1: −5 effective, Nat 20: +5 effective (shared `js/rules/rules-critical-rolls.js`, see [DC calculator](03-dc-calculator.md)). Like Linguistics, a missing `enableTgtt` counts as on, matching the Character Sheet; new workspaces write `enableTgtt: false` explicitly |
| Exhaustion Rules | `exhaustionRules` | `"thelemar"` | Rule set: `"thelemar"` (max 10), `"2024"` (max 6), `"2014"` (max 6; legacy `"standard"` reads as 2014). Shared `js/rules/rules-exhaustion.js`; `thelemar` applies only while `enableTgtt` is on, otherwise 2024 applies (so a new workspace, which writes `enableTgtt: false`, plays 2024) |

TGTT sub-toggles are only visible when the master `enableTgtt` toggle is on. Changing any setting triggers `_refreshAll()` which re-renders the entire panel.

The Defaults column is what a **new workspace** writes (`deserializeSettings`). Every gate — carry, encumbrance tiers, jumping, Linguistics, critical rolls, exhaustion, combat-method DC, stamina, TGTT skills, the DC calculator's "Vs Combat DC" option and the settings-modal checkboxes — goes through the shared helpers in `js/hub/hub-campaign-rules.js` (`isTgttMasterEnabled` / `isTgttSubruleEffective` / `getTgttSubruleSetting` with `isMissingMasterOn: true`), the same helpers the Character Sheet uses. So a settings object that *lacks* a key plays exactly as on the Sheet: a missing master counts as on, and a missing sub-rule key takes its `TGTT_SUBRULE_MISSING_DEFAULTS` entry (encumbrance tiers on; carry, jumping, Linguistics and critical rolls off). Saved workspaces always deserialize explicit values, so they play as before. Never read `settings.enableTgtt` or a `thelemar_*` key directly; `test/jest/rules/TgttGateParity.test.js` checks the parity and scans for direct reads.

### Settings Serialization

```javascript
// Compressed keys for localStorage
serializeSettings(settings) → {
  et: enableTgtt,
  tcw: thelemar_carryWeight,
  tet: thelemar_encumbranceTiers,
  tj: thelemar_jumping,
  tlb: thelemar_linguisticsBonus,
  tcr: thelemar_criticalRolls,
  exr: exhaustionRules
}
```

## Board Events

The Party Tracker fires one event type:

```javascript
this._board.fireBoardEvent({type: "partyTrackerUpdate"});
```

This fires on: character add, character remove, character data update, and settings change. The Journey Tracker listens for this event via `onBoardEvent({type})` to synchronize its player list.

## Character List UI

### Collapsed Row (Summary)

Each character's collapsed row shows, left to right:

| Element | Description |
|---------|-------------|
| `+` button | Expand character details |
| Name | Character name or `—` |
| Race | Race/species |
| Classes | e.g. `Fighter 5/Wizard 2` |
| 🛡 AC | Armor class |
| 👁 Passive Perception | 10 + skill bonus + passive bonus |
| 🔍 Passive Investigation | Same formula |
| 💡 Passive Insight | Same formula |
| 🗣 Passive Linguistics | TGTT only — 10 + linguistics bonus + passive bonus; Hub-linked rows use the owner's projected modifier, or show "—" when skills are not shared |
| 🏋 Carry | `currentWeight/carryCapacity` with warn/danger colors |
| 👀 Senses | Non-zero senses (DV, BS, TS, TrS) |
| ➡⬆ Jump | Long (running/standing) and High (running/standing) |
| 💤 Exhaustion | Shows only if > 0, danger color |
| Condition pills | Colored pills for active conditions/diseases |
| TGTT stats | Stamina pool and Combat Method DC (TGTT only) |
| 🗑 Remove | Remove character button |

### Expanded Form

The expanded form contains sections for: Identity (name, race), Classes (multi-class rows), Ability Scores (6-grid), Derived Stats bar (carry, jump), Speed (5 types), Senses (4 types), Skills (18 standard + 7 TGTT), Saves, Tool Proficiencies, Languages, TGTT section (combat traditions, stamina, overrides), Conditions, Diseases, Counters, and Notes.

### Add Character

Clicking "Add Character" calls `PartyTrackerCharacterSerializer.getDefaultCharacter()` which returns a character with all default values (empty name, 10 in all abilities, level 1, AC 10, speed 30, etc.).

## Condition & Disease Hover/Click

Condition and disease pills in the collapsed row and expanded form support:

- **Hover** — shows a 5etools hover tooltip via `Renderer.hover.pHandleLinkMouseOver()` with the condition/disease description
- **Click** — opens the full condition/disease page in a new browser tab via `window.open(url, "_blank", "noopener,noreferrer")`

Condition/disease data is loaded asynchronously via `DataLoader.pCacheAndGetAllSite(UrlUtil.PG_CONDITIONS_DISEASES)` and cached in a static class-level property.
