---
applyTo: "dmscreen.html,js/dmscreen/**/*.js,scss/*dmscreen*.scss,css/dmscreen*.css,docs/dmscreen/**/*.md"
description: "Instructions for DM Screen panel development — Party Tracker, DC Calculator, the retired Journey Tracker signpost, and related SCSS. Emphasizes vanilla DOM patterns, state persistence, board events, and TGTT homebrew integration."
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

## Party Tracker Specifics

- `PartyTrackerCharacter` is both data model and renderer. Derived values use `get*()` methods — do not store computed values in `_data`.
- Calculations support overrides (`overrides.{field} != null → return override`) — preserve this pattern for new calculations.
- Collapsed row stats should be brief (emoji + compact value), with full details in the tooltip (`title` attribute).
- TGTT skills (7) are always present in `skillProficiencies` but only rendered when `enableTgtt` is true.

## Journey Tracker (retired panel)

- The Journey Tracker is now the standalone `journeytracker.html` page — see `.github/instructions/journeytracker.instructions.md` and `docs/journeytracker/`. Do not add journey features to the DM Screen.
- Panel type 23 (`PANEL_TYP_JOURNEY_TRACKER`) is kept only so old boards load: `js/dmscreen/dmscreen-journeytracker-signpost.js` renders a link card and `getState()` must return the saved state **unchanged** — the page's "Import from DM Screen…" reads it.
- The DM Screen Party Tracker panel is a **read-only view** of the shared `partyRoster.v1` roster (`PartyRosterStore.subscribe`, unsubscribed in `onDestroy`); editing lives on `partytracker.html`. Its `getState()` must return the legacy saved state unchanged — the page's first-launch migration reads it and old panel data is never deleted. On each roster change it fires `partyTrackerUpdate` with `payload: {roster}` (no listener today). The Journey Tracker page reads the same roster. Its only writer is `PartyTrackerStore` (`js/partytracker/partytracker-store.js`), through `PartyRosterStore` (`partytracker-roster.js`). Never write the key directly, and keep the contract fields in `toRosterCharacter()` matching `docs/journeytracker/03-party-integration.md`. `DmScreenUtil.getPartyTrackerCharacters()` is roster-first; it falls back to the panels' legacy characters only when there is no roster.

## Styling Rules

- Party Tracker uses the `.dm-party__` prefix in `scss/includes/dmscreen-party-tracker.scss`, imported via `scss/dmscreen.scss`.
- Build with: `npx sass scss/dmscreen.scss css/dmscreen.css`
- Night mode overrides go in `.night-mode` blocks at the bottom of the SCSS file.
- Use the existing color conventions: green/yellow/orange/red for success tiers, `--warn`/`--danger` modifiers for stat highlights.

## Testing

Party Tracker maths lives in the pure engine `js/partytracker/partytracker-engine.js` and is unit-tested in `test/jest/partytracker/` — any change to a calculation needs a test there. Run it with `npm run test:unit -- test/jest/partytracker/` (plain `npx jest` fails on ESM). Other DM Screen panels have Jest suites under `test/jest/DmScreen*.test.js` and `test/jest/dmscreen/`. Also validate changes by:
1. Syntax check: `node --check <file.js>` (ESLint disables `no-undef`)
2. SCSS build: `npx sass scss/dmscreen.scss css/dmscreen.css`
3. Browser verification at `localhost:8080/dmscreen.html`
