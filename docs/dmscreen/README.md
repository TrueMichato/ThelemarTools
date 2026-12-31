# DM Screen Panel Documentation

Developer documentation for custom panels in the 5etools DM Screen (`dmscreen.html`).

## Quick Navigation

| Document | Description |
|----------|-------------|
| [Party Tracker panel](./01-party-tracker.md) | The read-only roster view, its empty states, live updates and teardown, legacy state pass-through, `getPartyTrackerCharacters()` |
| [Styling Guide](./07-styling-guide.md) | Party Tracker panel SCSS classes, HP tier colours, night mode |
| [Initiative Tracker — Multi-Select HP](./08-initiative-tracker-multi-select-hp.md) | Bulk-apply HP workflow (Fireball / save-for-half), selection state, `UiUtil.getStrNumericModified` |
| [Item Builder](./09-item-builder.md) | Build and export custom magic items from the DM Screen |
| [NPC Manager](./10-npc-manager.md) | NPC roster, roleplay detail, persistent groups, and batch rolling |
| [Bestiary Quick Actions](../bestiary-quick-actions.md) | Temporary creature overrides shared with statblock panels and the Initiative Tracker creature viewer |

> **Party Tracker has moved.** It is now a standalone page (`partytracker.html`): see [the Party Tracker docs](../partytracker/README.md). The page owns the party and writes the shared `partyRoster.v1` roster; the DM Screen's Party Tracker panel (type 22) is a read-only view of that roster. The character model and DC calculator docs (02, 03) were folded into [the engine doc](../partytracker/06-engine.md).

> **Journey Tracker has moved.** It is now a standalone page (`journeytracker.html`) — see [the Journey Tracker docs](../journeytracker/README.md). The old Journey Tracker panel (type 23) is a link card (`js/dmscreen/dmscreen-journeytracker-signpost.js`). Opening the page does not import or switch trips. Choose **Journeys → Import from DM Screen…** to review old journeys. The original panel data stays on the board. Docs 04–06 moved to `docs/journeytracker/`.

## Starting a board

On an empty board, **Run combat** puts the existing Initiative Tracker in the first cell. **Blank** dismisses the choices and focuses the first **Add panel** button. It leaves the grid editable, unlike **Special → Blank Space**, which fills a cell. **Track the party** and **Plan travel** open the standalone trackers in new tabs without changing the board.

Use **Tab** to reach a panel or tab plus, **Enter** or **Space** to open the add menu, and **Escape** to return to that cell, including from search. Each plus names its row and column. The sidebar plus still creates a save slot.

New boards always have at least one row and column. Saved dimensions take precedence over the viewport; a zero or missing axis is recovered to fit saved panels across slots. The first-board choices are not part of the save format.

## Restoring a board

If **Failed to Load** appears, **Download Save** keeps a copy of the original board before migration. Reload to retry. **Purge and Continue** deletes the saved board only after confirmation, then reloads with a clean board. Canceling leaves the save intact.

The board holds writes until startup and panel restoration finish. Reset, panel creation and the sidebar can all request saves during a restore. The board cancels the old debounce, checks again when queued writes run, and schedules a save only on success. A failed restore leaves saving paused until reload, including immediate saves from encounter imports. A normal sidebar reset still saves.

Older HTML can load the board and panel scripts from different releases. Keep the restore path compatible in both directions: the migrator repairs a tabbed panel's empty outer marker before either script can discard it. Run `node test/test-dmscreen-upgrade.js` with Playwright Chromium and Git commit `f4b7bfff2` available locally. It serves the published HTML with each script retained separately, checks actual browser cache hits and stored notes after reload, and exercises interrupted restores and confirmed purge using synthetic boards.

## System at a Glance

The Party Tracker panel is a DM Screen panel app extending `DmScreenPanelAppBase`. It reads the shared roster through `PartyRosterStore` and re-renders when the roster changes. It fires a `partyTrackerUpdate` board event once per change (nothing consumes it today). Other panels read the party through `DmScreenUtil.getPartyTrackerCharacters()` (the Initiative Tracker does).

```
partytracker.html ──▶ localStorage "partyRoster.v1" + BroadcastChannel "party-roster"
                                   │
┌──────────────────────────────────┼───────────┐
│  DM Screen (dmscreen.html)       ▼           │
│  ┌──────────────────────────────────┐        │
│  │  Party Tracker panel (read-only) │ ─ partyTrackerUpdate ─▶ (no listener)
│  │  "Open Party Tracker" link       │        │
│  └──────────────────────────────────┘        │
│  DmScreenUtil.getPartyTrackerCharacters()    │
│    └─▶ Initiative Tracker import             │
│                                              │
│  [Journey Tracker signpost] ──▶ journeytracker.html
└──────────────────────────────────────────────┘
```

The panel's own saved state is the old editable panel's `{settings, characters}`, passed through unchanged so the page can import it.

## File Layout

| Path | Contents |
|------|----------|
| `js/dmscreen/partytracker/dmscreen-partytracker.js` | `PartyTracker`: the read-only roster panel |
| `js/dmscreen/partytracker/dmscreen-partytracker-view.js` | Pure view model and HTML for the panel |
| `js/dmscreen/partytracker/dmscreen-partytracker-serial.js` | `PartyTrackerCharacterSerializer`: saved character format (reused by the page's store) |
| `js/dmscreen/partytracker/dmscreen-partytracker-import.js` | `PartyTrackerImporter`: Character Sheet JSON import (reused by the page's store) |
| `js/dmscreen/dmscreen-journeytracker-signpost.js` | `JourneyTrackerSignpost` — retired Journey Tracker panel, links to `journeytracker.html` |
| `js/dmscreen/panels/dmscreen-panels.js` | Panel registration (`PanelContentManager_PartyTracker`, `PanelContentManager_JourneyTracker` → signpost) |
| `js/dmscreen/panels/dmscreen-panelapp-base.js` | `DmScreenPanelAppBase` — parent class for panel apps |
| `js/dmscreen/dmscreen-util.js` | `DmScreenUtil` — cross-panel utilities (e.g., `getPartyTrackerCharacters()`) |
| `scss/includes/dmscreen-party-tracker.scss` | Party Tracker panel styles (`.dm-party__*`) |

## Known Gaps

- **Initiative Tracker, Time Tracker, Mapper**: other DM Screen panels are not covered by this documentation.
- **The Party Tracker panel cannot edit.** All edits happen on `partytracker.html`.
