# Party Tracker Panel (read-only)

The Party Tracker is a standalone page, `partytracker.html`. It owns the party and is the only writer of the shared roster `partyRoster.v1`. See the [Party Tracker docs](../partytracker/README.md) for the page, the roster contract and the rules engine.

The DM Screen keeps a **"Party Tracker" panel** (`PANEL_TYP_PARTY_TRACKER = 22`). It is a compact, **read-only** view of that roster, with a link to the page. Nothing is editable on the DM Screen.

## Module Map

| File | Export | Role |
|------|--------|------|
| `js/dmscreen/partytracker/dmscreen-partytracker.js` | `PartyTracker` (extends `DmScreenPanelAppBase`) | The panel: subscribes to the roster, renders it, fires the board event, passes the legacy save through |
| `js/dmscreen/partytracker/dmscreen-partytracker-view.js` | `getRosterPanelModel`, `getRosterPanelHtml`, `getHpTier` | Pure, DOM-free view model and HTML |
| `js/dmscreen/partytracker/dmscreen-partytracker-serial.js` | `PartyTrackerCharacterSerializer` | The saved (compressed) character format and its constants. Used here to read legacy state, and reused by the page's store |
| `js/dmscreen/partytracker/dmscreen-partytracker-import.js` | `PartyTrackerImporter` | Character Sheet JSON → Party Tracker character. Used by the page's store, not by the panel |
| `scss/includes/dmscreen-party-tracker.scss` | | Panel styles (`.dm-party__*`) |

The panel is unit-tested in `test/jest/partytracker/` (`npm run test:unit -- test/jest/partytracker/`).

## Data flow

```
partytracker.html ── PartyTrackerStore (debounced publish) ──► localStorage "partyRoster.v1"
                                                              + BroadcastChannel("party-roster")
                                                                     │
                                 PartyRosterStore.subscribe ◄────────┘
                                          │
                                          ▼
               PartyTracker._onRosterChange ──► re-render
                                          └──► board.fireBoardEvent({type: "partyTrackerUpdate", payload: {roster}})
```

## What it shows

- **Summary line.** For example "4 characters · HP 87/120 · 1 down" (party HP current/max, and the down count when any).
- **One row per character:**
  - name and class line;
  - **Estimated** when the Character Sheet couldn't calculate the import. Retry on the [Party Tracker page](../partytracker/04-drawer-import-settings.md#retry-an-estimate), not in this read-only panel;
  - HP `current/max`, with `+temp`;
  - AC;
  - an exhaustion marker;
  - condition pills, which keep the site's Conditions & Diseases hover;
  - an HP bar coloured by tier: green above 50 %, yellow above 25 %, orange above 10 %, red otherwise.
- **"Down" badge** on a character at 0 HP.
- **"Open Party Tracker".** A link in the toolbar and in every empty state. It opens `partytracker.html` in a new tab.

### Empty states

| Situation | Message |
|---|---|
| No roster | "No party yet", with the link |
| No roster, but the panel holds an old party | "The Party Tracker has moved to its own page": how many characters it holds, that the page imports them the first time it opens, and that nothing was deleted |
| A roster with no characters | "The party is empty" |

The page clears the roster when its party is empty, so in practice a reader sees "No party yet" for an empty party.

## Live updates and teardown

The panel subscribes to `PartyRosterStore` when it is built (`_getPanelElement`). The subscription does not fire on subscribe, so the panel calls `get()` once for its first render.

`onDestroy()` unsubscribes. The DM Screen calls it when the panel goes away, **and when the panel's tab is closed**. In `js/dmscreen/dmscreen-panel.js`, deleting a tab calls that tab's `panelApp?.onDestroy?.()` once, guarded by `isDeleted`. Before that change, a Party Tracker in a closed tab kept its roster subscription until the whole panel was destroyed.

## Legacy saved state is passed through

The old, editable panel saved `{settings, characters}` in the DM Screen save (`DMSCREEN_STORAGE`). The page's first-run migration reads those characters (see [First-run migration](../partytracker/05-roster-and-store.md#first-run-migration)). Old panel data is never deleted.

So the read-only panel's `getState()` returns the state it was loaded with, **unchanged**. A board save writes the old characters back exactly as they were. A new panel saves `{}`.

`getLegacyCharacterCount()` and `getLegacyCharacters()` expose that state read-only, deserialized with `PartyTrackerCharacterSerializer`.

## Board event

`partyTrackerUpdate` fires whenever the roster changes, with `payload: {roster}`. `roster` is the envelope, or `null` when the roster is cleared.

- It fires **once per change per board**. Several panels, or the BroadcastChannel and the `storage` event reporting the same write, are de-duplicated by the envelope's `updatedAt`.
- Building a panel does not fire it.
- Nothing in the codebase listens to it today.

## Other panels

`DmScreenUtil.getPartyTrackerCharacters({board, roster = PartyRosterStore})` (`js/dmscreen/dmscreen-util.js`) returns the party for other panels.

- **A roster exists** (even an empty one): it returns `PartyRosterStore.get().characters`. The roster is the source of truth.
- **No roster**: it falls back to the legacy characters saved in the board's Party Tracker panels (`getLegacyCharacters()`).

The Initiative Tracker's "Import from Party Tracker" reads only `name`, so it works with either shape.

## Test fixture gotcha

When seeding `DMSCREEN_STORAGE` for a test, only a **tabbed** panel's saved state may carry `r` (the renamed tab title).

`_PanelContentManager.pLoadState` calls `_doHandleTabRenamed` (`js/dmscreen/panels/dmscreen-panels.js`), which writes `this._panel.tabDatas[ixTab].tabRenamed`. A plain panel has no `ixTab`, so an `r` on it throws. The failed load then wipes the seeded board, and the test sees an empty DM Screen rather than an error.
