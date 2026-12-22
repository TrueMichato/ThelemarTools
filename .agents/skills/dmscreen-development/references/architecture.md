# DM Screen Architecture Reference

Compressed reference for the Party Tracker module structure, class hierarchy, and data flow.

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

## Class Hierarchy

```
DmScreenPanelAppBase
├── PartyTracker                    (js/dmscreen/partytracker/dmscreen-partytracker.js — read-only roster view;
│                                    view model/HTML in dmscreen-partytracker-view.js)
│
└── JourneyTrackerSignpost          (js/dmscreen/dmscreen-journeytracker-signpost.js — retired JT panel)
```

## Party Tracker State

```javascript
getSaveableState() → {
  settings: { et, tcw, tj, tlb, tcr, exr },    // compressed setting keys
  characters: [                                  // array of compressed characters
    { id, n, r, cl, ab, sv, sp, tp, lng, ac, spd, sns, ct, exh, cw, ov, bon, ja, nt, cnd, dis, ctr }
  ]
}
```

Full settings:
```javascript
{ enableTgtt, thelemar_carryWeight, thelemar_jumping,
  thelemar_linguisticsBonus, thelemar_criticalRolls, exhaustionRules }
```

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

The Party Tracker uses the 5etools vanilla DOM toolkit:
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

The Party Tracker follows this pattern:
1. `render(eleParent)` — builds full DOM tree, appends to parent
2. Section-level re-render: clear section → rebuild → append
3. `_refreshAll()` — full re-render of entire panel
4. `_renderSummaryRow()` / `_renderExpandedForm()` — Per-character toggle

No reactive binding — all UI updates are imperative.

## Event System

Only one board event exists currently:

```javascript
board.fireBoardEvent({type: "partyTrackerUpdate"})
// Fired by: the read-only Party Tracker panel on each roster change, payload {roster}
// Consumed by: nothing today (the retired Journey Tracker panel used to sync from it).
// The Journey Tracker page reads the shared `partyRoster.v1` roster instead
// (docs/journeytracker/03-party-integration.md); the DM Screen panel only reads it.
```

Access party data from other panels:
```javascript
DmScreenUtil.getPartyTrackerCharacters({board}) → roster characters; legacy panel characters only when there is no roster
```
