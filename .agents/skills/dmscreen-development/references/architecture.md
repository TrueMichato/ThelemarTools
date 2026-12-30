# DM Screen Architecture Reference

Compressed reference for the DM Screen panel structure, class hierarchy, and data flow, with the read-only Party Tracker panel as the worked example.

> **The Party Tracker is no longer edited on the DM Screen.** It is the standalone `partytracker.html` page — see [party-tracker.md](./party-tracker.md), `docs/partytracker/` and `.github/instructions/partytracker.instructions.md`. The DM Screen panel only shows the shared `partyRoster.v1` roster.

> **The Journey Tracker is no longer a DM Screen panel.** It is the standalone `journeytracker.html` page — see [journey-tracker.md](./journey-tracker.md) and `docs/journeytracker/`. The old panel type is now a signpost card (below).

## Panel Registration

```
dmscreen-panels.js:
  PanelContentManager_PartyTracker  → creates PartyTracker panel app
  PanelContentManager_JourneyTracker → JourneyTrackerSignpost (retired panel; link card only,
                                       not in the add menu; getState() returns the saved state unchanged)
```

Panel apps extend `DmScreenPanelAppBase` which provides:
- `_getPanelElement(board, state)` → build DOM, return root element
- `getState()` → return saveable state object
- `onBoardEvent({type})` → receive board-level events

Optional `onDestroy()` (not on the base class; called only if the app defines it) → release subscriptions/listeners. `js/dmscreen/dmscreen-panel.js` calls it when the panel is destroyed **and** when one of its tabs is closed.

Test fixtures: only **tabbed** panels may carry `r` in a seeded DM Screen save; an `r` on a plain panel crashes `_doHandleTabRenamed` (`js/dmscreen/panels/dmscreen-panels.js`) and the failed load wipes the board.

## Class Hierarchy

```
DmScreenPanelAppBase
├── PartyTracker                    (js/dmscreen/partytracker/dmscreen-partytracker.js — read-only roster view;
│                                    view model/HTML in dmscreen-partytracker-view.js)
│
└── JourneyTrackerSignpost          (js/dmscreen/dmscreen-journeytracker-signpost.js — retired JT panel)
```

## Party Tracker State

The panel saves nothing of its own. `getState()` returns the legacy `{settings, characters}` it was loaded with, unchanged, so the page's first-run migration (`js/partytracker/partytracker-migrate.js`) can read it:

```javascript
{
  settings: { et, tcw, tj, tlb, tcr, exr },     // compressed setting keys
  characters: [ { id, n, r, cl, ab, … } ]        // PartyTrackerCharacterSerializer format
}
```

The page wraps those compressed fields in `{v: 1, revision, settings, characters}` under StorageUtil `PARTY_TRACKER_STORAGE`. Neither the legacy board nor the shared `partyRoster.v1` projection carries that revision. See [Party storage](./party-tracker.md#store-partytrackerstore).

## Journey Tracker State

Not stored on the DM Screen any more. Old boards keep their type-23 panel state untouched so the Journey Tracker page can import it (`js/journeytracker/journeytracker-migrate.js`). The page's own state shape is in `docs/journeytracker/01-journey-tracker.md`.

## Data Flow

```
[Party Tracker panel — read-only]
  PartyRosterStore.subscribe(envelope)
    → PartyTracker._onRosterChange → re-render
      → board.fireBoardEvent({type: "partyTrackerUpdate", payload: {roster}})   (once per change per board; no listener today)
  getState() → the legacy saved state, unchanged (read by the page's first-launch migration)
```

## DOM Toolkit

DM Screen panels use the 5etools vanilla DOM toolkit:
- `ee\`<div>...\`` — tagged template for element creation
- `.appendTo(parent)` — append to parent
- `.empty()` — clear children
- `.onn("event", handler)` — add event listener
- `.toggleClass(cls, bool)` — toggle CSS class
- `.val()` / `.val(v)` — get/set input value
- `.prop(name)` / `.prop(name, v)` — get/set property
- `.attr(name, v)` — set attribute
- `.css({...})` — set inline styles
- `.txt(str)` — set text content (alias for textContent)
- **`.text()` DOES NOT WORK** — always use `.textContent` or `.txt()`

## Rendering Pattern

The read-only Party Tracker panel builds its HTML in a pure module (`dmscreen-partytracker-view.js`: `getRosterPanelModel(envelope, {legacyCount})` → `getRosterPanelHtml(model)`) and replaces the panel body on each roster change. Other panels follow the same imperative pattern: clear a section → rebuild → append. No reactive binding — all UI updates are imperative.

## Event System

Only one board event exists currently:

```javascript
board.fireBoardEvent({type: "partyTrackerUpdate"})
// Fired by: the read-only Party Tracker panel on each roster change, payload {roster}
// Consumed by: nothing today (the retired Journey Tracker panel used to sync from it).
// The shared `partyRoster.v1` roster (written only by partytracker.html's PartyTrackerStore) is read by
// the DM Screen panel, the Encounter Workspace and the Journey Tracker page — see docs/partytracker/05-roster-and-store.md.
```

Access party data from other panels:
```javascript
DmScreenUtil.getPartyTrackerCharacters({board}) → roster characters; legacy panel characters only when there is no roster
```
