# Party Tracker

The Party Tracker is a standalone page (`partytracker.html`, listed under the DM category in the site navigation). The DM keeps the party in front of them at the table there: HP, conditions and death saves, the stats each kind of scene needs, and everyone's odds on a check. Its design is **"Command Table"**. The party is one table, and everything else plugs into that table: a check bar above it, a glance band below it and an edit drawer beside it.

The page owns the party. `PartyTrackerStore` is the **only writer** of the shared roster `partyRoster.v1`, including when [restoring a site backup](./05-roster-and-store.md#restoring-a-site-backup) removes a saved party. The DM Screen, the Encounter Workspace and the Journey Tracker read the roster.

**Occasional players:** open a character's drawer and choose **Mark absent**. Their details remain editable in the compact **Absent** section; **Mark present** returns them in one action. Absentees leave active rows, check/glance totals, Journey participation and new combat imports, without losing IDs, saved character details or past history. Attendance changes have Undo.

The tracker used to be a DM Screen panel. That panel is now a read-only view of the roster with an "Open Party Tracker" link (see [the DM Screen panel docs](../dmscreen/01-party-tracker.md)). The first time the page opens, it imports the old panel's party.

## Quick Navigation

| Document | What it covers |
|---|---|
| [Overview & page anatomy](./01-overview.md) | Boot order, the shell (header, lens bar, mounts, Tips, empty state, first-run chooser), `registerArea`, toasts, the summary and the down pill |
| [Table & lenses](./02-table-and-lenses.md) | The five lenses and their columns, Needs attention / Standing, the HP and load editors, chips and the conditions popover, death saves, the skill hover and pinned windows, fit-to-width, morph and `data-fk` |
| [Check bar & glance band](./03-checkbar-and-glance.md) | DC, check kinds (including Combat Method under TGTT), roll mode, group check, the odds column, condition roll effects; the glance facts per lens and how they link to the table |
| [Drawer, import & settings](./04-drawer-import-settings.md) | The edit drawer, Character Sheet import and the drop zone (the capture-phase gotcha), the Settings overlay |
| [Roster & store](./05-roster-and-store.md) | The `partyRoster.v1` contract and its readers, `PartyTrackerStore` (persistence, undo, events, import, first-run migration), the saved character format |
| [Engine](./06-engine.md) | `PartyTrackerEngine`: modifiers, skills, passives, carry/load, jump, speed, exhaustion variants, d20 odds, TGTT critical rolls, group-check DP |
| [Themes & keyboard](./07-themes-and-keyboard.md) | The seven shared palettes, title fonts, day/night, the type scale; the full keyboard map and the Escape chain |

## The System at a Glance

```
   DM Screen save (read-only, first run)          Character Sheet export (.json drop / file)
   old Party Tracker panels (type 22)                          │
                │ partytracker-migrate.js                      │ PartyTrackerImporter
                ▼                                              ▼
           PartyTrackerStore ── StorageUtil "PARTY_TRACKER_STORAGE" (party + settings; undo, events)
                │      │
                │      └─ debounced publish ─▶ localStorage "partyRoster.v1" + BroadcastChannel "party-roster"
                │                                             │
                │                   ┌─────────────────┬───────┴──────────────┬──────────────────────┐
                ▼                   ▼                 ▼                      ▼                      ▼
     partytracker.html views   DM Screen panel   DmScreenUtil.          Encounter Workspace    Journey Tracker page
     (PartyTrackerEngine)      (read-only)       getPartyTrackerChars   (Add dialog party tab, (PartyRosterStore)
                                                 (Initiative Tracker)   difficulty badge)

     #pt-root ─ header (lens 1–5, Tips, Settings, Add character)
              ├─ check bar   (AREAS.checkbar)
              ├─ stage ─ board ─ table (+ odds column while a check is set)
              │        │       └─ glance band (AREAS.glance)
              │        └─ edit drawer (AREAS.drawer)
              └─ Settings overlay · Tips · toasts
```

## File Layout

| Path | Contains |
|---|---|
| `partytracker.html` | Page template: `#pt-root` (themed root, hidden until the theme is applied) › `main#pt-app` |
| `js/partytracker.js` | Entry: theme, shell, store, table, popups, `registerArea` / `AREAS`, the page keyboard handler, import and migration wiring, boot |
| `js/partytracker/partytracker-engine.js` | `PartyTrackerEngine`: pure maths, no DOM (also on `globalThis`) |
| `js/partytracker/partytracker-store.js` | `PartyTrackerStore`: the single writer. Persistence, undo, events, roster publish, first-run migration |
| `js/partytracker/partytracker-control.js` | One editing tab, live viewers, explicit handoff and retry |
| `js/partytracker/partytracker-roster.js` | `PartyRosterStore` / `createPartyRosterStore`: the `partyRoster.v1` transport, plus `toRosterCharacter` |
| `js/partytracker/partytracker-migrate.js` | Pure, read-only walker for old Party Tracker panels in a DM Screen save (`findLegacyParties`, `defaultChooseParty`) |
| `js/partytracker/partytracker-shell.js` | `createShell`: header, lens bar, mounts, Settings overlay with the theme picker, Tips, empty state |
| `js/partytracker/partytracker-theme-model.js` | The Party Tracker's binding of the shared theme model (`partyTracker.theme`, `data-pt-theme`), with picker copy and swatches |
| `js/partytracker/partytracker-view-table.js` | The party table (`createTable`): groups, editors, chips, death saves, sort, fit, the current check, undo |
| `js/partytracker/partytracker-view-columns.js` | Per-lens column definitions, the skill filter, condition lists, the chip split |
| `js/partytracker/partytracker-view-checkbar.js` | The check bar (`AREAS.checkbar`) and the odds column |
| `js/partytracker/partytracker-glance.js` / `-view-glance.js` | Pure glance facts per lens / the glance band (`AREAS.glance`) |
| `js/partytracker/partytracker-view-drawer.js` | The edit drawer (`AREAS.drawer`) |
| `js/partytracker/partytracker-view-import.js` | `createImporter` (toasts, Undo, `IMPORT_ERRORS`) and `installDropZone` |
| `js/partytracker/partytracker-view-reimport.js` | Compare matching exports with live combat and confirm changes |
| `js/partytracker/partytracker-view-settings.js` | The Settings rows below the theme picker (`mountSettings`) |
| `js/partytracker/partytracker-view-hover.js` / `-view-popover.js` / `-view-tooltip.js` | Hover windows (skill, exhaustion, condition; pinnable), the conditions picker, text tooltips |
| `js/partytracker/partytracker-view-toasts.js` / `-view-chooser.js` | Toasts (at most 3, with Undo) / the "which party?" dialog |
| `js/partytracker/partytracker-morph.js` | `morphHtml`: keyed in-place DOM patching that keeps focus, caret and typed text |
| `js/partytracker/partytracker-dom.js` | The `h()` builder, `esc`, icons |
| `js/partytracker/partytracker-skill-info.js` | Skill rules text for the skill hover (loaded lazily) |
| `js/dmscreen/partytracker/dmscreen-partytracker-serial.js` | `PartyTrackerCharacterSerializer`: the saved (compressed) character format, reused by the store |
| `js/dmscreen/partytracker/dmscreen-partytracker-import.js` | `PartyTrackerImporter`: Character Sheet JSON → Party Tracker character, plus re-import matching |
| `js/shared/page-themes.js` | The shared seven-theme model (also used by the Journey Tracker and the Encounter Workspace) |
| `scss/partytracker.scss` + `scss/includes/partytracker-*.scss` | Styles (`shell`, `themes`, `table`, `checkbar`, `glance`, `drawer`) → `css/partytracker.css` |
| `test/jest/partytracker/*.test.js` | Unit tests: engine, store, roster, migrate, importer, shell, theme model, table, check bar, glance, drawer, import/settings, DM Screen panel |
| `test/e2e/specs/party-tracker-shell.spec.ts`, `test/e2e/specs/partytracker*.spec.ts` | Playwright |

## Testing

- **Jest:** `npm run test:unit -- test/jest/partytracker/`. Plain `npx jest` fails because the script is what sets the ESM flags.
- **Playwright:** `PW_PORT=<fresh port> npx playwright test test/e2e/specs/party-tracker-shell.spec.ts test/e2e/specs/partytracker*.spec.ts`. Pick a port nothing else is serving on, so Playwright starts its own server instead of reusing another worktree's.
- **CSS:** after any SCSS change, rebuild and commit the output: `npx sass --style=compressed --no-source-map scss/partytracker.scss css/partytracker.css`.
- The `sw-injector.js` 404 in the console on a local static server predates the page and can be ignored.

## Known Gaps

- **Imported totals are a snapshot.** Re-import to refresh the build; keeping current combat is the default for matching sheet IDs. Changes to Party Tracker settings do not recalculate the sheet's `sheetBonuses`. If the sheet can't load, the row is marked **Estimated** and may lack feature bonuses. Keep the original file for [Retry calculation](./04-drawer-import-settings.md).
- **Counters and diseases** survive in the saved format (`ctr`, `dis`) and through re-import, but the page has no UI for them.
- **The `partyTrackerUpdate` board event** still fires from the DM Screen panel, but nothing listens to it.
- **The party lives on one device.** Storage is local (`StorageUtil` and `localStorage`). There is no sync between browsers beyond Character Sheet re-import.
