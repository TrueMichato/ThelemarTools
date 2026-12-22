---
applyTo: "dmscreen.html,js/dmscreen/**/*.js,scss/*dmscreen*.scss,css/dmscreen*.css,docs/dmscreen/**/*.md"
description: "Instructions for DM Screen panel development — the read-only Party Tracker roster panel, the retired Journey Tracker signpost, other panels, and related SCSS. Emphasizes vanilla DOM patterns, state persistence, board events, and legacy-state pass-through."
---

# DM Screen Instructions

## Primary Goals

- Use the existing panel architecture (`DmScreenPanelAppBase`, board events, `doSaveStateDebounced()`) before creating new patterns.
- Maintain the vanilla DOM toolkit conventions: `ee` tagged templates, `.onn()`, `.appendTo()`, `.empty()`, `.toggleClass()`. Do NOT use `.text()` — use `.textContent` or `.txt()`.
- Preserve backward compatibility in serialized state. New fields must have defaults in `deserialize()`.
- Keep TGTT homebrew logic gated behind `settings.enableTgtt` and its sub-toggles.

## Architecture Rules

- Read the relevant reference before editing:
  - `.agents/skills/dmscreen-development/references/architecture.md`
  - `.agents/skills/dmscreen-development/references/party-tracker.md`
- Respect the save path: data change → `_doUpdate()` → `board.doSaveStateDebounced()` + `board.fireBoardEvent()`.
- New serialized fields need: `serialize()` key, `deserialize()` with default, and UI input if user-editable.
- Re-rendering is manual — after any state change, the responsible module must re-render the affected DOM section.
- State is deeply cloned on save/load to prevent reference sharing bugs.

## Party Tracker (read-only panel)

- The Party Tracker is the standalone `partytracker.html` page — see `.github/instructions/partytracker.instructions.md` and `docs/partytracker/`. Do not add party editing to the DM Screen.
- The DM Screen Party Tracker panel (type 22, `js/dmscreen/partytracker/dmscreen-partytracker.js` + `-view.js`) is a **read-only view** of the shared `partyRoster.v1` roster: it subscribes with `PartyRosterStore.subscribe` and unsubscribes in `onDestroy()`. Closing a DM Screen tab calls its app's `onDestroy()` (`js/dmscreen/dmscreen-panel.js`), so release every subscription there.
- Its `getState()` must return the legacy saved state **unchanged** — the page's first-run migration reads it and old panel data is never deleted.
- On each roster change it fires `partyTrackerUpdate` with `payload: {roster}`, once per change per board (no listener today). It never writes the roster: the only writer is `PartyTrackerStore` (`js/partytracker/partytracker-store.js`) through `PartyRosterStore`. Never write the key directly.
- `DmScreenUtil.getPartyTrackerCharacters()` is roster-first; it falls back to the panels' legacy characters only when there is no roster.
- `dmscreen-partytracker-serial.js` (`PartyTrackerCharacterSerializer`) and `dmscreen-partytracker-import.js` (`PartyTrackerImporter`) are reused by the page's store; changes to them are page changes too (follow the page instructions and its tests).
- Test fixtures: only **tabbed** panels may carry `r` in a seeded DM Screen save. An `r` on a plain panel crashes `_doHandleTabRenamed` (`js/dmscreen/panels/dmscreen-panels.js`) and the failed load wipes the seeded board.

## Journey Tracker (retired panel)

- The Journey Tracker is now the standalone `journeytracker.html` page — see `.github/instructions/journeytracker.instructions.md` and `docs/journeytracker/`. Do not add journey features to the DM Screen.
- Panel type 23 (`PANEL_TYP_JOURNEY_TRACKER`) is kept only so old boards load: `js/dmscreen/dmscreen-journeytracker-signpost.js` renders a link card and `getState()` must return the saved state **unchanged** — the page's "Import from DM Screen…" reads it.

## Styling Rules

- The Party Tracker panel uses the `.dm-party__` prefix in `scss/includes/dmscreen-party-tracker.scss`, imported via `scss/dmscreen.scss`. The page has its own styles (`scss/partytracker.scss`).
- Build with: `npx sass scss/dmscreen.scss css/dmscreen.css`
- Night mode overrides go in the `.ve-night-mode` block at the bottom of the SCSS file.
- Use the existing color conventions: green/yellow/orange/red HP tiers, the `--danger` modifier for stat highlights.

## Testing

The Party Tracker panel and its view model are unit-tested in `test/jest/partytracker/` alongside the page. Run it with `npm run test:unit -- test/jest/partytracker/` (plain `npx jest` fails on ESM). Other DM Screen panels have Jest suites under `test/jest/DmScreen*.test.js` and `test/jest/dmscreen/`. Also validate changes by:
1. Syntax check: `node --check <file.js>` (ESLint disables `no-undef`)
2. SCSS build: `npx sass scss/dmscreen.scss css/dmscreen.css`
3. Browser verification at `localhost:8080/dmscreen.html`
