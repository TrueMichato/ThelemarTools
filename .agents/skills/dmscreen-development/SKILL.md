---
name: dmscreen-development
description: "Develop, debug, and extend the standalone Party Tracker page (partytracker.html, js/partytracker/ — engine, store, partyRoster.v1 roster contract, table/lenses, check bar, glance band, drawer, themes), its read-only DM Screen panel (js/dmscreen/partytracker/), and the standalone Journey Tracker page (journeytracker.html, js/journeytracker/ — formerly a DM Screen panel, now a signpost). Covers character data model, ability calculations, carry capacity, jump distances, exhaustion rules, DC probability engine, group checks, Risk system, journey/camp/rest-stop activities, Next-driven day flow, night watches, travel pace, risk rolls, area configuration, weather system (rolling, custom types, area weather tables), supply tracking, day timeline, journey switcher/import, Party roster contract, page themes, tool proficiency detection, HP tracking, character sheet import, TGTT/Thelemar homebrew settings, SCSS styling, night mode. Use for any task mentioning DM Screen, dmscreen, party tracker, partytracker, party roster, journey tracker, journeytracker, DC calculator, risk modifier, journey activities, camp activities, carry capacity, group check, stealth rolls, travel pace, weather system, supply tracker, or day timeline."
---

# Party Tracker Page, DM Screen & Journey Tracker Page

## System Overview

- **Party Tracker** — a **standalone page** (`partytracker.html`, `js/partytracker.js` + `js/partytracker/`, Design A "Command Table"): pure engine, single-writer store, five lenses over one party table, check bar, glance band, drawer, Character Sheet import, shared themes, TGTT homebrew. It is the **only writer** of the shared `partyRoster.v1` roster. Read [Party Tracker](./references/party-tracker.md), `docs/partytracker/` and `.github/instructions/partytracker.instructions.md` before touching it.
- **DM Screen Party Tracker panel** (type 22) — a **read-only** view of that roster with an "Open Party Tracker" link (`js/dmscreen/partytracker/dmscreen-partytracker.js` + `-view.js`). Fires a `partyTrackerUpdate` board event (no listener today).
- **Journey Tracker** — a **standalone page** (`journeytracker.html`, `js/journeytracker.js` + `js/journeytracker/`), not a DM Screen panel. The old panel type 23 renders a signpost card (`js/dmscreen/dmscreen-journeytracker-signpost.js`) and keeps its saved state for the page's "Import from DM Screen…". The page has its own engine, Jest + Playwright tests, styles and themes — read [Journey Tracker](./references/journey-tracker.md) and `.github/instructions/journeytracker.instructions.md` before touching it.

### Party Tracker Key Facts

- **Engine** (`partytracker-engine.js`, `PartyTrackerEngine`) is pure — every rule (skills, passives, carry/load, jump, speed, exhaustion, d20 odds, TGTT crits, group-check DP) lives there. Ability checks and saves are never clamped to 5–95%.
- **Store** (`PartyTrackerStore`): one editor under a Web Lock. Compare and verify the full revisioned `PARTY_TRACKER_STORAGE` record before sharing its projection (250 ms debounce; saved empty clears the roster). Only the editor may import a missing party from the DM Screen; never change the board.
- **Roster readers**: DM Screen panel, `DmScreenUtil.getPartyTrackerCharacters` (Initiative Tracker), Encounter Workspace, Journey Tracker (via `PartyRosterStore`). Keep character ids and `characterSheetId` stable — the Encounter Workspace links members by them.
- **Views** re-render with `morphHtml` keyed by `data-fk` (focus and caret survive); new areas plug in via `registerArea`; one capture-phase keydown map in `js/partytracker.js`.
- **Styling**: `--pt-f-*` px type scale (site root is 10px); seven shared themes via `data-pt-theme` on `#pt-root`, default Lamp-lit; character names use the UI font.
- **DM Screen panel**: renders the roster via the pure `dmscreen-partytracker-view.js`; unsubscribes in `onDestroy()` (called on tab close too); `getState()` passes the legacy save through unchanged. Vanilla DOM (`ee`, `.onn()`, `.empty()`); **`.text()` does NOT work** — use `.textContent` or `.txt()`.
- Tests: `npm run test:unit -- test/jest/partytracker/`; Playwright `test/e2e/specs/party-tracker-shell.spec.ts`, `partytracker*.spec.ts`.

### Journey Tracker Key Facts

- Engine (`journeytracker-engine.js`) is pure (no DOM; storage/rng/dice injected); rules (`journeytracker-rules.js`) are dependency-free — no `CryptUtil` or other site globals.
- UI: `h()` hyperscript + `data-fk` focus keys + manual `schedule()` re-render. One **Next** button (N) drives Dawn → segments (+ rest stops) → Camp → night watches → Day's end; Undo (Z).
- Risk roll = d12 + Risk (Quiet ≤0 · Mild 1–4 · Moderate 5–10 · Intense 11+). Weather `rmMod` is advisory; travel, failed-fire and hydration triggers are automatic ledger entries.
- Storage: StorageUtil `journeyTracker.v1` (+ `.<id>`, `.index`, `.dmImport`, `.manualParty`, `.displayNames`); localStorage `jt-theme`, `jt-help-seen`.
- Party: only `journeytracker-party.js` reads `partyRoster.v1` through `PartyRosterStore`. Dawn can fall back to manual heroes; later substitutions require confirmation. Display names follow the selected source and ID. `setPlayers()` notifies without saving. Finished steps use their recorded `history`, not the live party or DC; correct via `reopen(i)` → preview → `confirm(reason)`.
- Tests: `npm run test:unit -- test/jest/JourneyTracker*.test.js`; Playwright `test/e2e/specs/journey-tracker.spec.ts`, `journeytracker-dm-import.spec.ts`, `partytracker-journey.spec.ts` (cross-tab roster sync).

### Module Map

| File | Class(es) | Role |
|------|-----------|------|
| `js/partytracker.js` | — | Party Tracker page entry: theme, store, shell, views, `AREAS`/`registerArea`, keyboard map |
| `js/partytracker/partytracker-engine.js` | `PartyTrackerEngine` | Pure maths (no DOM) |
| `js/partytracker/partytracker-store.js` | `PartyTrackerStore` | Single writer: persistence, undo, events, roster publish, migration |
| `js/partytracker/partytracker-control.js` | `createPartyControl` | Editor grant, viewer reload, handoff and recovery |
| `js/partytracker/partytracker-roster.js` | `PartyRosterStore` | `partyRoster.v1` contract (get / subscribe / publish) |
| `js/partytracker/partytracker-migrate.js` | `findLegacyParties` | Read-only DM Screen save walker |
| `js/partytracker/partytracker-view-*.js` + helpers | — | Table, check bar, glance, drawer, import, settings, pop-ups (see reference) |
| `js/dmscreen/partytracker/dmscreen-partytracker.js` | `PartyTracker` | Read-only DM Screen panel |
| `js/dmscreen/partytracker/dmscreen-partytracker-view.js` | — | Pure panel view model + HTML |
| `js/dmscreen/partytracker/dmscreen-partytracker-serial.js` | `PartyTrackerCharacterSerializer` | Compressed character format (used by the store) |
| `js/dmscreen/partytracker/dmscreen-partytracker-import.js` | `PartyTrackerImporter` | Character Sheet JSON import (used by the store) |
| `js/dmscreen/dmscreen-journeytracker-signpost.js` | `JourneyTrackerSignpost` | Retired JT panel → link card |
| `js/dmscreen/panels/dmscreen-panels.js` | `PanelContentManager_*` | Panel registration |
| `js/dmscreen/panels/dmscreen-panelapp-base.js` | `DmScreenPanelAppBase` | Base class for panel apps |
| `js/dmscreen/dmscreen-util.js` | `DmScreenUtil` | Cross-panel utilities |
| `js/journeytracker.js` + `js/journeytracker/*.js` | `JourneyEngine`, UI modules | Journey Tracker page (see reference) |

### SCSS

| File | Prefix | Contents |
|------|--------|----------|
| `scss/partytracker.scss` + `scss/includes/partytracker-*.scss` | (page-scoped under `#pt-root`) | Party Tracker page |
| `scss/includes/dmscreen-party-tracker.scss` | `.dm-party__` | Read-only DM Screen panel |
| `scss/journeytracker.scss` + `scss/includes/journeytracker-*.scss` | (page-scoped under `#jt-root`) | Journey Tracker page |

Build: `npx sass --style=compressed --no-source-map scss/partytracker.scss css/partytracker.css` (Party Tracker) · `npx sass scss/dmscreen.scss css/dmscreen.css` (DM Screen) · `npx sass --style=compressed scss/journeytracker.scss css/journeytracker.css` (Journey Tracker)

## Before You Start

Read the reference that matches your task:

| Task | Reference |
|------|-----------|
| Understanding module roles, data flow, state shapes | [Architecture](./references/architecture.md) |
| Party Tracker: editing control, storage, roster contract, compact checks, serialization, DM Screen panel | [Party Tracker](./references/party-tracker.md) |
| Journey Tracker: storage, day flow, frozen history, corrections, Risk, jobs, party roster, tests | [Journey Tracker](./references/journey-tracker.md) |

Also consult the project docs in `docs/partytracker/` (Party Tracker page), `docs/dmscreen/` (DM Screen panels) and `docs/journeytracker/` (Journey Tracker page) for narrative explanations.

## Procedure

### 1. Identify the Layer

Work falls into:
- **Party Tracker engine** (`PartyTrackerEngine`) — rules maths; Jest test required
- **Party Tracker store / roster** (`PartyTrackerStore`, `PartyRosterStore`) — data, undo, persistence, the roster contract
- **Party Tracker views** (`partytracker-view-*.js`) — table, lenses, check bar, glance, drawer, settings
- **Serialization** (`PartyTrackerCharacterSerializer`) — data shape, static maps, settings
- **DM Screen panel** (`PartyTracker` + `-view.js`) — read-only roster display
- **SCSS** — page (`partytracker-*.scss`) or panel (`dmscreen-party-tracker.scss`)
- **Journey Tracker page** — separate layering (engine / rules / party / migrate / UI); follow `references/journey-tracker.md`

### 2. Understand the Save Path

```
partytracker.html editor → PartyTrackerStore → verified save → PartyRosterStore.publishEnvelope / clear
  → partyRoster.v1
  → DM Screen PartyTracker panel (subscribe) → re-render + fireBoardEvent("partyTrackerUpdate", {roster})
```

The DM Screen panel saves nothing of its own: a board save writes back the legacy `{settings, characters}` it loaded with.

New fields must be added to: the serializer (serialize + deserialize default), the drawer if editable, and `toRosterCharacter()` only if readers need it (add, never rename).

### 3. TGTT Integration Rules

- All TGTT logic lives in the Party Tracker page, gated by `settings.enableTgtt`
- Sub-toggles: `thelemar_carryWeight`, `thelemar_jumping`, `thelemar_linguisticsBonus`, `thelemar_criticalRolls`
- Exhaustion rules: `"thelemar"` (max 10, −level to d20 & DC), `"2024"` (max 6, −2×level d20, −5 ft×level speed), `"standard"` (2014, max 6, disadvantage + speed halving/zeroing)
- All Party Tracker maths lives in the pure engine `js/partytracker/partytracker-engine.js` (`PartyTrackerEngine`), tested in `test/jest/partytracker/`. Ability checks and saves are never clamped to 5–95%
- The Journey Tracker page never checks TGTT settings itself — it maps whatever the `partyRoster.v1` roster provides (TGTT skills only when the roster's `settings.enableTgtt` is on)

### 4. Adding a New Field

1. Add to `PartyTrackerCharacterSerializer.deserialize()` with a backward-compatible default
2. Add the compressed key to `serialize()`
3. Add an editor in the drawer (`partytracker-view-drawer.js`) with a stable `data-fk`, saving through `store.updateCharacter`
4. Show it in a lens column (`partytracker-view-columns.js`) or the glance band if useful
5. Publish it in `toRosterCharacter()` only if a reader needs it; update `docs/partytracker/05-roster-and-store.md`
6. Jest tests in `test/jest/partytracker/`; rebuild `css/partytracker.css` if styles changed
7. Verify at `localhost:8080/partytracker.html`

### 5. Common Pitfalls

- **`.text()` doesn't work** — use `.textContent` or the `txt()` method
- **Re-rendering is manual** — after state change, must call render method or re-render section
- **Board save is debounced** — multiple rapid changes are batched
- **Journey Tracker page shows a manual party** — `partyRoster.v1` is only written by `partytracker.html` (its `PartyTrackerStore`); until the DM opens that page with a party, it falls back to manual heroes (4 placeholders on first use)
- **Party Tracker focus loss** — a control without a stable `data-fk`, or a re-render via `innerHTML`, loses focus on every store change
- **Dropped JSON installs as homebrew** — the page's drop zone must stay capture-phase with `stopPropagation` (the site's `utils-brew-base.js` listens on `document.body`)
