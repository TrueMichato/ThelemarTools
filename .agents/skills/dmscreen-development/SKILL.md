---
name: dmscreen-development
description: "Develop, debug, and extend the 5etools DM Screen Party Tracker (js/dmscreen/partytracker/) and the standalone Journey Tracker page (journeytracker.html, js/journeytracker/ — formerly a DM Screen panel, now a signpost). Covers character data model, ability calculations, carry capacity, jump distances, exhaustion rules, DC probability engine, group checks, Risk system, journey/camp/rest-stop activities, Next-driven day flow, night watches, travel pace, risk rolls, area configuration, weather system (rolling, custom types, area weather tables), supply tracking, day timeline, journey switcher/import, Party roster contract, page themes, tool proficiency detection, HP tracking, character sheet import, TGTT/Thelemar homebrew settings, SCSS styling, night mode. Use for any task mentioning DM Screen, dmscreen, party tracker, journey tracker, journeytracker, DC calculator, risk modifier, journey activities, camp activities, carry capacity, group check, stealth rolls, travel pace, weather system, supply tracker, or day timeline."
---

# DM Screen Party Tracker & Journey Tracker Page

## System Overview

- **Party Tracker** — a DM Screen panel (`dmscreen.html`): 5 modules in `js/dmscreen/partytracker/` managing character stats, HP tracking, derived calculations, DC probabilities, character sheet import, and TGTT homebrew. Extends `DmScreenPanelAppBase`, persists via `board.doSaveStateDebounced()` → localStorage. Fires a `partyTrackerUpdate` board event (no listener today).
- **Journey Tracker** — a **standalone page** (`journeytracker.html`, `js/journeytracker.js` + `js/journeytracker/`), not a DM Screen panel. The old panel type 23 renders a signpost card (`js/dmscreen/dmscreen-journeytracker-signpost.js`) and keeps its saved state for the page's "Import from DM Screen…". The page has its own engine, Jest + Playwright tests, styles and themes — read [Journey Tracker](./references/journey-tracker.md) and `.github/instructions/journeytracker.instructions.md` before touching it.

### Party Tracker Key Facts

- **The DM Screen panel is read-only** — it renders the `partyRoster.v1` roster (`dmscreen-partytracker-view.js`, pure) and links to `partytracker.html`; `getState()` passes the legacy save through unchanged. Tests: `test/jest/partytracker/`
- **No reactive framework** — vanilla DOM via `ee` tagged templates, `appendTo()`, `.onn()`, `.empty()`, `.css()`, `.val()`, `.prop()`, `.toggleClass()`
- **`.text()` does NOT work** — use `.textContent` or `.txt()` for setting text
- DOM is the output of `render()` calls; re-rendering replaces entire sections
- TGTT homebrew lives in the Party Tracker; the Journey Tracker page only uses what the roster's `settings.enableTgtt` unlocks
- Settings dropdown uses click-outside listener for dismissal
- State is deeply cloned on save/load to prevent reference sharing

### Journey Tracker Key Facts

- Engine (`journeytracker-engine.js`) is pure (no DOM; storage/rng/dice injected); rules (`journeytracker-rules.js`) are dependency-free — no `CryptUtil` or other site globals.
- UI: `h()` hyperscript + `data-fk` focus keys + manual `schedule()` re-render. One **Next** button (N) drives Dawn → segments (+ rest stops) → Camp → night watches → Day's end; Undo (Z).
- Risk roll = d12 + Risk (Quiet ≤0 · Mild 1–4 · Moderate 5–10 · Intense 11+). Weather Risk is **suggestion only**.
- Storage: StorageUtil `journeyTracker.v1` (+ `.<id>`, `.index`, `.dmImport`, `.manualParty`); localStorage `jt-theme`, `jt-help-seen`.
- Party: reads `partyRoster.v1` + `BroadcastChannel("party-roster")` only in `journeytracker-party.js`; its writer, `PartyTrackerStore` (`js/partytracker/`), isn't created by any page yet, so a manual party is the usual path.
- Tests: `npm run test:unit -- test/jest/JourneyTracker*.test.js`; Playwright `test/e2e/specs/journey-tracker.spec.ts`, `journeytracker-dm-import.spec.ts`.

### Module Map

| File | Class(es) | Lines | Role |
|------|-----------|-------|------|
| `js/partytracker/partytracker-engine.js` | `PartyTrackerEngine` | ~630 | Pure maths (no DOM): skills, passives, carry/load, jump, speed, exhaustion, d20 odds, group-check DP |
| `js/dmscreen/partytracker/dmscreen-partytracker.js` | `PartyTracker`, `PartyTrackerRoot` | ~380 | Panel app + controller |
| `js/dmscreen/partytracker/dmscreen-partytracker-character.js` | `PartyTrackerCharacter` | ~960 | Data model, engine wrappers, rendering |
| `js/dmscreen/partytracker/dmscreen-partytracker-serial.js` | `PartyTrackerCharacterSerializer` | ~190 | Serialization (skill maps alias the engine's) |
| `js/dmscreen/partytracker/dmscreen-partytracker-dccalc.js` | `PartyTrackerDcCalc` | ~280 | DC calculator UI (odds from the engine) |
| `js/dmscreen/partytracker/dmscreen-partytracker-import.js` | `PartyTrackerImporter` | ~160 | Character sheet JSON import |
| `js/dmscreen/dmscreen-journeytracker-signpost.js` | `JourneyTrackerSignpost` | — | Retired JT panel → link card |
| `js/dmscreen/panels/dmscreen-panels.js` | `PanelContentManager_*` | — | Panel registration |
| `js/dmscreen/panels/dmscreen-panelapp-base.js` | `DmScreenPanelAppBase` | — | Base class for panel apps |
| `js/dmscreen/dmscreen-util.js` | `DmScreenUtil` | — | Cross-panel utilities |
| `js/journeytracker.js` + `js/journeytracker/*.js` | `JourneyEngine`, UI modules | — | Journey Tracker page (see reference) |

### SCSS

| File | Prefix | Contents |
|------|--------|----------|
| `scss/includes/dmscreen-party-tracker.scss` | `.dm-party__` | Party Tracker + DC Calculator |
| `scss/journeytracker.scss` + `scss/includes/journeytracker-*.scss` | (page-scoped under `#jt-root`) | Journey Tracker page |

Build: `npx sass scss/dmscreen.scss css/dmscreen.css` (DM Screen) · `npx sass --style=compressed scss/journeytracker.scss css/journeytracker.css` (Journey Tracker)

## Before You Start

Read the reference that matches your task:

| Task | Reference |
|------|-----------|
| Understanding module roles, data flow, state shapes | [Architecture](./references/architecture.md) |
| Character data model, calculations, serialization | [Party Tracker](./references/party-tracker.md) |
| Journey Tracker page: modules, storage, day flow, Risk, jobs, party roster, tests | [Journey Tracker](./references/journey-tracker.md) |

Also consult the project docs in `docs/dmscreen/` (Party Tracker) and `docs/journeytracker/` (Journey Tracker page) for narrative explanations.

## Procedure

### 1. Identify the Layer

Work falls into:
- **Panel App** (`PartyTracker`) — thin wrapper, rarely edited
- **Controller** (`PartyTrackerRoot`) — rendering, state management, settings
- **Data Model** (`PartyTrackerCharacter`) — calculations, derived values
- **Serialization** (`PartyTrackerCharacterSerializer`) — data shape, static maps, settings
- **DC Calculator** (`PartyTrackerDcCalc`) — probability math
- **SCSS** — styling, colors, night mode
- **Journey Tracker page** — separate layering (engine / rules / party / migrate / UI); follow `references/journey-tracker.md`

### 2. Understand the Save Path

```
partytracker.html → PartyTrackerStore → PartyRosterStore.publish → partyRoster.v1
  → DM Screen PartyTracker panel (subscribe) → re-render + fireBoardEvent("partyTrackerUpdate", {roster})
```

The DM Screen panel saves nothing of its own: a board save writes back the legacy `{settings, characters}` it loaded with.

New fields must be added to: data model, serializer (serialize + deserialize + defaults), and any UI that displays them.

### 3. TGTT Integration Rules

- All TGTT logic lives in the Party Tracker, gated by `settings.enableTgtt`
- Sub-toggles: `thelemar_carryWeight`, `thelemar_jumping`, `thelemar_linguisticsBonus`, `thelemar_criticalRolls`
- Exhaustion rules: `"thelemar"` (max 10, −level to d20 & DC), `"2024"` (max 6, −2×level d20, −5 ft×level speed), `"standard"` (2014, max 6, disadvantage + speed halving/zeroing)
- All Party Tracker maths lives in the pure engine `js/partytracker/partytracker-engine.js` (`PartyTrackerEngine`), tested in `test/jest/partytracker/`. Ability checks and saves are never clamped to 5–95%
- The Journey Tracker page never checks TGTT settings itself — it maps whatever the `partyRoster.v1` roster provides (TGTT skills only when the roster's `settings.enableTgtt` is on)

### 4. Adding a New Field

1. Add to `PartyTrackerCharacterSerializer.deserialize()` with a backward-compatible default
2. Add compressed key to `serialize()`
3. Add UI input in `PartyTrackerCharacter._renderExpandedForm()`
4. Include in collapsed summary row if appropriate
5. Update toolbar summary if it's aggregate data
6. Build SCSS: `npx sass scss/dmscreen.scss css/dmscreen.css`
7. Verify in browser

### 5. Common Pitfalls

- **`.text()` doesn't work** — use `.textContent` or the `txt()` method
- **Re-rendering is manual** — after state change, must call render method or re-render section
- **Board save is debounced** — multiple rapid changes are batched
- **Journey Tracker page shows a manual party** — `partyRoster.v1` is only written by `partytracker.html` (its `PartyTrackerStore`); until the DM opens that page with a party, it falls back to manual heroes (4 placeholders on first use)
- **Settings dropdown needs click-outside handler** — or it stays open forever
