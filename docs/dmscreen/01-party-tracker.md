# Party Tracker

The Party Tracker manages a party of D&D 5e characters: at-a-glance stats, a DC success calculator, and optional Thelemar (TGTT) homebrew integration. It now lives on its own page, `partytracker.html`. That page owns the party and is the only writer of the shared roster, `partyRoster.v1`.

The DM Screen keeps a **"Party Tracker" panel**, but it is now a compact, read-only view of that roster (see [DM Screen panel](#dm-screen-panel-read-only)). The editing UI described further down (toolbar summary, settings, character list) is the old panel's, and moves to the page.

## Architecture

### Class Hierarchy

```
DmScreenPanelAppBase
 └─ PartyTracker              (DM Screen panel — read-only roster view)

PartyTrackerStore    (js/partytracker/partytracker-store.js — the single writer, used by the page)
PartyRosterStore     (js/partytracker/partytracker-roster.js — partyRoster.v1 transport, read by the panel)
PartyTrackerEngine   (js/partytracker/partytracker-engine.js — pure maths, no DOM)
```

### Module Map

| File | Class | Role |
|------|-------|------|
| `dmscreen-partytracker.js` | `PartyTracker` | DM Screen panel: subscribes to the roster, renders it, passes the legacy save through |
| `dmscreen-partytracker-view.js` | `getRosterPanelModel`, `getRosterPanelHtml`, `getHpTier` | Pure, DOM-free view model and HTML for the panel |
| `dmscreen-partytracker-serial.js` | `PartyTrackerCharacterSerializer` | Serialization (compressed keys), static data constants; reused by the store |
| `dmscreen-partytracker-import.js` | `PartyTrackerImporter` | Character Sheet JSON → Party Tracker data; reused by the store |
| `dmscreen-partytracker-character.js`, `dmscreen-partytracker-dccalc.js` | `PartyTrackerCharacter`, `PartyTrackerDcCalc` | The old editing panel's UI. No longer used by the panel |
| `js/partytracker/partytracker-engine.js` | `PartyTrackerEngine` | Pure calculations: modifiers, skills, passives, carry/load, jump, speed, exhaustion, d20 odds, group-check DP |

The `js/partytracker/` modules have no DOM or site-global dependencies. They are ES modules (also set on `globalThis`) and are unit-tested in `test/jest/partytracker/` (`npm run test:unit -- test/jest/partytracker/`).

## DM Screen panel (read-only)

```
partytracker.html ── PartyTrackerStore.publish ──► localStorage "partyRoster.v1"
                                                   + BroadcastChannel("party-roster")
                                                          │
                          PartyRosterStore.subscribe ◄────┘
                                   │
                                   ▼
        PartyTracker._onRosterChange ──► re-render
                                   └──► board.fireBoardEvent({type: "partyTrackerUpdate", payload: {roster}})
```

- **What it shows.** A summary line (characters, total HP, how many are down), then one row per character: name, class line, HP `current/max` with `+temp`, AC, an exhaustion marker, condition pills (with the Conditions & Diseases hover), and an HP bar coloured by tier (above 50 % green, above 25 % yellow, above 10 % orange, else red). A character at 0 HP gets a "Down" badge.
- **"Open Party Tracker".** A link in the toolbar, and in every empty state, opens `partytracker.html` in a new tab.
- **Empty states.** No roster → "No party yet". No roster but the panel holds old characters → it says how many, and that they are imported the first time the page opens. A roster with no characters → "The party is empty".
- **Live updates.** The panel subscribes to `PartyRosterStore` when it is built and unsubscribes in `onDestroy()`. The subscription does not fire on subscribe, so the panel reads `get()` once to render the first time.
- **Nothing is editable** here; all edits happen on the page.

### Legacy saved state is passed through

The old, editable panel saved `{settings, characters}` in the DM Screen save (`DMSCREEN_STORAGE`). The page's first-launch migration reads those characters (see [First-run migration](#first-run-migration)), and old panel data is never deleted. So the read-only panel's `getState()` returns the state it was loaded with, **unchanged**: a board save writes the old characters back exactly as they were. A new panel saves `{}`.

`getLegacyCharacterCount()` and `getLegacyCharacters()` (deserialized with `PartyTrackerCharacterSerializer`) expose that state read-only.

### Board event

`partyTrackerUpdate` fires whenever the roster changes, with `payload: {roster}` (the envelope, or `null` when the roster is cleared). It fires once per change per board: several panels, or the BroadcastChannel and the `storage` event reporting the same write, are de-duplicated by the envelope's `updatedAt`. Building a panel does not fire it. Nothing in the codebase listens to it today.

## Standalone Store, Roster and Migration

The Party Tracker is moving to its own page, `partytracker.html`. Its data layer lives in `js/partytracker/`. All three modules are DOM-free ES modules, also set on `globalThis`, and tested in `test/jest/partytracker/`. The page (`js/partytracker.js`) creates the store on load, so opening `partytracker.html` writes `partyRoster.v1` (see [Page views](#page-views)).

| File | Export | Role |
|------|--------|------|
| `partytracker-store.js` | `PartyTrackerStore`, `PARTY_TRACKER_STORAGE` | The **single writer**: party state, persistence, undo, change events, roster publishing, first-run migration |
| `partytracker-roster.js` | `PartyRosterStore`, `createPartyRosterStore()`, `toRosterCharacter()`, `buildEnvelope()` | The shared `partyRoster.v1` contract: transport plus the character projection |
| `partytracker-migrate.js` | `findLegacyParties()`, `defaultChooseParty()` | Reads the old Party Tracker panels out of a DM Screen save; read only |

### `PartyTrackerStore`

- **Persistence.** It saves to `StorageUtil` key `PARTY_TRACKER_STORAGE` (`VeCt.STORAGE_PARTY_TRACKER`) as `{v: 1, settings, characters}` in the panel's compressed format, so old panel-shaped data loads too. Saves coalesce: at most one write is in flight at a time, and the last state wins.
- **Reads.** `getCharacters()`, `getCharacter(id)`, `getSettings()` and `getSaveableState()` all return copies.
- **Edits.**
  - Characters: `addCharacter`, `updateCharacter(id, patch | fn)`, `removeCharacter`, `moveCharacter`.
  - HP: `setHp`, `applyDamage` (temp HP absorbs first; current HP stops at 0), `applyHealing` (capped at max).
  - Conditions: `addCondition` (de-duplicated by name), `removeCondition`.
  - Exhaustion: `setExhaustion`, clamped to the rules' maximum.
  - Settings: `setSettings(patch)`.
- **Undo.** Delete, damage (any `setHp` or `applyDamage` that lowers current or temp HP), condition removal, re-import and legacy party import are undoable. Use `canUndo()`, `peekUndo()` and `undo()`; each returns `{type, label, id}`. The stack keeps 50 entries.
- **Events.** `addChangeListener(fn)` returns an unsubscribe function. Each event has a `type`: `load`, `add`, `update`, `remove`, `move`, `settings`, `import`, `undo` or `saveError`.
- **Roster.** After every change, the roster is published, debounced by 250 ms; `pFlush()` publishes immediately. An empty party clears the key, so readers fall back to their own party. Re-publishing identical data is skipped.
- **Character Sheet import.** `importCharacterSheet(csData, {replaceNameMatch})` returns `{id, status: "added"|"updated", matchedBy}`.
  - A match on `characterSheetId` updates that member in place.
  - A name-only match updates only when `replaceNameMatch` is set; otherwise it adds a new member. `findImportMatch(csData)` lets the UI ask the user first.

### First-run migration

`pInit()` loads the store. When the store has never been saved, it looks for Party Tracker panels in `DMSCREEN_STORAGE`. It searches every save slot, board and exiled panels, and tabs.

- Panels holding the same characters count as one party. Panels with no characters are ignored.
- With **one** party, that party is imported.
- With **several**, the store awaits the injectable `chooseParty(candidates)`. It may return a candidate, a candidate `id`, or `null` to decline. The default chooser picks the largest party.
- Each candidate is `{id, label, names, count, characters, settings, panels}`.
- A decline is saved as an empty party, so the question is not asked again. `pGetLegacyParties()` and `importLegacyParty(candidate)` (undoable) offer the import later.
- The DM Screen save is **never** modified.

`pInit()` returns `{status: "loaded"|"migrated"|"declined"|"empty", candidate?, candidates?}`.

### Page views

`js/partytracker.js` wires the store to the page shell (`partytracker-shell.js`). It passes the migration chooser dialog as `chooseParty`, and connects Add, Import file, Import from DM Screen, the summary, the down pill, the toasts and Undo (toast button or Ctrl/Cmd+Z). Each view is its own module in `js/partytracker/`:

| File | Role |
|------|------|
| `partytracker-view-table.js` | The party table. It has Needs attention and Standing groups, the HP editor, chips, the death-save row and the five lenses (Skills includes the TGTT ◆ skills and the All · Core · Thelemar filter). It also holds the current check, plus `highlight` / `focusRow` / `setCheckColumn` for later phases. |
| `partytracker-view-columns.js` | Per-lens column definitions, the skill filters and the condition chip split (`chipItems`, `splitChips`) |
| `partytracker-view-popover.js`, `-hover.js`, `-tooltip.js` | Conditions picker, the skill hover ("At the table" ranking, Check / pin) and the small text tooltips. Condition names use the site's `Renderer.hover`. |
| `partytracker-view-toasts.js` | Notices, at most three, with an optional Undo |
| `partytracker-view-chooser.js` | The migration chooser dialog |
| `partytracker-morph.js` | `morphHtml`: keyed in-place DOM patching that keeps focus, caret and half-typed input across re-renders |
| `partytracker-skill-info.js` | Skill descriptions for the skill hover |
| `partytracker-view-drawer.js` | The edit drawer (`mountDrawer`), registered as `AREAS.drawer` |
| `partytracker-view-import.js` | Character Sheet import: `createImporter` (toasts, Undo, error copy in `IMPORT_ERRORS`) and `installDropZone` (page-wide drag and drop) |
| `partytracker-view-settings.js` | The Settings rows below the theme picker: TGTT switches, exhaustion variant and Import (`mountSettings`) |

Rows are keyed `data-fk="row:<id>"` and patched in place, never rebuilt. `test/jest/partytracker/PartyTrackerTable.test.js` (jsdom) checks that `document.activeElement` survives store edits.

The table fits its width in three steps. It first collapses lens columns from the end, then shows one fewer chip per row, and only then lets the chips wrap. A `ResizeObserver` re-runs the fit. The check bar, glance band and drawer plug in with `registerArea(name, mount)` from `js/partytracker.js`.

#### Edit drawer

E or Enter on a row, or a click on its name, opens the drawer beside the table. Below 1080px it floats over the table instead. Its sections are Identity (name, player, species, classes and levels), Vitals (HP, AC, speeds, carried weight), Senses, Ability scores, Saving throw proficiencies, Skills (click cycles none → proficient → expertise), Languages & tools, Thelemar and Notes. The Thelemar section only shows while TGTT is on.

Every edit is written through the store (`updateCharacter` and friends) and the drawer re-renders with `morphHtml` on every store change, so focus and half-typed input survive. Two morph quirks are handled in the drawer. A select the user has changed ignores its options' `selected` attribute, so the drawer sets `value` from `data-val` after each morph. The `<details open>` state is tracked in JS. Esc or × closes the drawer and focus returns to the row's name button. **Remove** deletes the character with an Undo toast (`table.offerUndo()`).

#### Import

Drop a Character Sheet JSON export anywhere on the page, or use Settings → Import (or the empty-state button). `store.importCharacterSheet` matches by `characterSheetId`, then by name. The toast says **Added X**, or **Updated X** with Undo. A name-only match asks before replacing. Bad files get a friendly error toast: not JSON, not a character export, more than one file, or an empty file.

The drop zone listens in the **capture phase** on `document` and stops propagation. The site's homebrew loader (`js/utils-brew/utils-brew-base.js`) has its own `drop` handler on `document.body`. That handler installs any dropped `.json` as homebrew and may reload the page, so a bubble-phase listener never sees the file. Any future page-level drop target on a site page needs the same capture-phase approach.

#### Settings

Settings writes through `store.setSettings` and patches its rows in place, so changing a setting keeps focus and scroll. TGTT has a master switch (`enableTgtt`) and four sub-switches: `thelemar_carryWeight`, `thelemar_jumping`, `thelemar_linguisticsBonus` and `thelemar_criticalRolls`. The exhaustion variant (`exhaustionRules`) uses the engine and roster ids `standard`, `2024` and `thelemar`. The first two have 6 levels; Thelemar has 10.

### Other panels

`DmScreenUtil.getPartyTrackerCharacters({board})` returns `PartyRosterStore.get().characters` whenever a roster exists, even an empty one: the roster is the source of truth. Only when there is no roster does it fall back to the legacy characters saved in the board's Party Tracker panels (`getLegacyCharacters()`). The Initiative Tracker's "Import from Party Tracker" only reads `name`, so it works with either shape.

## Legacy editing UI

The sections below describe the old, editable DM Screen panel. Its UI moves to `partytracker.html`; the settings and serialization formats still apply, because the store keeps the panel's compressed format.

### Toolbar Summary

The summary line in the toolbar displays:

```
N chars · Lv X · Carry: Y/Z lb (P%)
```

- **N chars** — total character count
- **Lv X** — average level across all characters (rounded to 1 decimal)
- **Carry** — sum of `currentWeight` / sum of `getCarryCapacity()` with percentage

Calculation in `_updateSummary()` uses `PartyTrackerEngine.getTotalLevel()` and `PartyTrackerEngine.getPartyLoad()` over the raw character data.

## Settings

Settings are accessed via the gear icon button, which opens a positioned dropdown menu.

### Available Settings

| Setting | Key | Default | Description |
|---------|-----|---------|-------------|
| Enable Thelemar (TGTT) | `enableTgtt` | `false` | Master toggle for all TGTT homebrew rules |
| Carry Weight | `thelemar_carryWeight` | `true` | Passive-Might-based carry capacity (passive Might × 10) instead of STR×15 |
| Jump Distances | `thelemar_jumping` | `true` | Athletics-based jump instead of STR-based |
| Linguistics Bonus | `thelemar_linguisticsBonus` | `true` | +1 per non-Common language to Linguistics |
| Critical Rolls | `thelemar_criticalRolls` | `true` | Nat 1: −5 effective, Nat 20: +5 effective |
| Exhaustion Rules | `exhaustionRules` | `"thelemar"` | Rule set: `"thelemar"` (max 10; −level to d20 and Combat Method DC), `"2024"` (max 6; −2 × level to d20, −5 ft × level speed), `"standard"` (2014, max 6; disadvantage and speed halving/zeroing). See [Exhaustion Effects](02-party-tracker-character.md#exhaustion-effects) |

TGTT sub-toggles are only visible when the master `enableTgtt` toggle is on. Changing any setting triggers `_refreshAll()` which re-renders the entire panel.

### Settings Serialization

```javascript
// Compressed keys for localStorage
serializeSettings(settings) → {
  et: enableTgtt,
  tcw: thelemar_carryWeight,
  tj: thelemar_jumping,
  tlb: thelemar_linguisticsBonus,
  tcr: thelemar_criticalRolls,
  exr: exhaustionRules
}
```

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
| 🗣 Passive Linguistics | TGTT only — 10 + linguistics bonus + passive bonus |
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
