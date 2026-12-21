# DM Screen Panel Documentation

Developer documentation for custom panels in the 5etools DM Screen (`dmscreen.html`).

## Quick Navigation

| Document | Description |
|----------|-------------|
| [Party Tracker](./01-party-tracker.md) | Panel architecture, classes, settings, toolbar, state persistence |
| [Character Model](./02-party-tracker-character.md) | `PartyTrackerCharacter` data shape, ability calculations, serialization, exhaustion variants, carry/jump formulas |
| [DC Calculator](./03-dc-calculator.md) | Probability engine, group check math, roll modes, TGTT critical rules |
| [Styling Guide](./07-styling-guide.md) | Party Tracker SCSS class hierarchy, color coding, night mode |
| [Initiative Tracker — Multi-Select HP](./08-initiative-tracker-multi-select-hp.md) | Bulk-apply HP workflow (Fireball / save-for-half), selection state, `UiUtil.getStrNumericModified` |
| [Item Builder](./09-item-builder.md) | Build and export custom magic items from the DM Screen |
| [NPC Manager](./10-npc-manager.md) | NPC roster, roleplay detail, persistent groups, and batch rolling |
| [Bestiary Quick Actions](../bestiary-quick-actions.md) | Temporary creature overrides shared with statblock panels and the Initiative Tracker creature viewer |

> **Journey Tracker has moved.** It is now a standalone page (`journeytracker.html`) — see [the Journey Tracker docs](../journeytracker/README.md). The DM Screen's old Journey Tracker panel (type 23) is now only a signpost card (`js/dmscreen/dmscreen-journeytracker-signpost.js`) that links to the page; boards that contain it still load, and the page imports their journeys. Docs 04–06 moved to `docs/journeytracker/`.

## System at a Glance

The Party Tracker is a DM Screen panel app extending `DmScreenPanelAppBase`. It persists state via `board.doSaveStateDebounced()` → localStorage and still fires a `partyTrackerUpdate` board event on every change (nothing consumes it since the Journey Tracker panel was retired). Other panels read its characters through `DmScreenUtil.getPartyTrackerCharacters()` (the Initiative Tracker does).

```
┌──────────────────────────────────────────────┐
│  DM Screen (dmscreen.html)                   │
│  ┌──────────────────┐                        │
│  │  Party Tracker   │ ─ partyTrackerUpdate ─▶ (no listener)
│  │  (5 JS modules)  │                        │
│  └──────────────────┘                        │
│          │                                   │
│          ▼                                   │
│  board.doSaveStateDebounced() → localStorage │
│                                              │
│  [Journey Tracker signpost] ──▶ journeytracker.html
└──────────────────────────────────────────────┘
```

## File Layout

| Path | Contents |
|------|----------|
| `js/dmscreen/partytracker/dmscreen-partytracker.js` | `PartyTracker` (panel app) + `PartyTrackerRoot` (controller) |
| `js/dmscreen/partytracker/dmscreen-partytracker-character.js` | `PartyTrackerCharacter` — data model, calculations, rendering |
| `js/dmscreen/partytracker/dmscreen-partytracker-serial.js` | `PartyTrackerCharacterSerializer` — serialize/deserialize, static data maps |
| `js/dmscreen/partytracker/dmscreen-partytracker-dccalc.js` | `PartyTrackerDcCalc` — DC probability calculator |
| `js/dmscreen/partytracker/dmscreen-partytracker-import.js` | `PartyTrackerImporter` — character sheet JSON import |
| `js/dmscreen/dmscreen-journeytracker-signpost.js` | `JourneyTrackerSignpost` — retired Journey Tracker panel, links to `journeytracker.html` |
| `js/dmscreen/panels/dmscreen-panels.js` | Panel registration (`PanelContentManager_PartyTracker`, `PanelContentManager_JourneyTracker` → signpost) |
| `js/dmscreen/panels/dmscreen-panelapp-base.js` | `DmScreenPanelAppBase` — parent class for panel apps |
| `js/dmscreen/dmscreen-util.js` | `DmScreenUtil` — cross-panel utilities (e.g., `getPartyTrackerCharacters()`) |
| `scss/includes/dmscreen-party-tracker.scss` | Party Tracker styles (`.dm-party__*`) |

## Known Gaps

- **No unit tests** for the Party Tracker panel yet — it is integration-tested manually through the browser. (The Journey Tracker page has Jest and Playwright coverage; see its docs.)
- **Initiative Tracker, Time Tracker, Mapper** — other DM Screen panels are not covered by this documentation.
- **TGTT-specific logic** lives in the Party Tracker; the Journey Tracker page is system-neutral.
- **The Party Tracker does not write the shared roster (`partyRoster.v1`) yet**, so the Journey Tracker page runs on its manual party. See [Party integration](../journeytracker/03-party-integration.md).
