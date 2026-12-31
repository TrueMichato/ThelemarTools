# Journey Tracker

The Journey Tracker is a standalone page (`journeytracker.html`) for running overland travel: who does what on the road, the rolls, the **Risk** number that decides whether something happens, camp and the night watches, weather, supplies, and a day-by-day timeline.

**One tab edits each journey.** A second tab can follow saved changes, inspect and export, or ask the editor to hand over control. Different journeys can be edited at the same time. See [Editing in more than one tab](./01-journey-tracker.md#editing-in-more-than-one-tab).

The retired DM Screen panel links here. **Review import** lets you copy old trips without leaving the one you opened. You can also choose **Not now** and return through **Journeys → Import from DM Screen…** (see [Party integration & migration](./03-party-integration.md#migrating-from-the-dm-screen-panel)).

## Quick Navigation

| Document | What it covers |
|---|---|
| [Journey Tracker](./01-journey-tracker.md) | Page architecture, module map, engine state, storage keys, the day flow, Risk, weather, supplies, timeline, themes, testing |
| [Journey Activities](./02-journey-activities.md) | All 8 journey + 11 camp activities, Risk changes, DCs, pace and weather interactions, Primary and helpers, shared watches, legacy group checks, tool bonuses, tracking |
| [Party integration & migration](./03-party-integration.md) | The Party Tracker roster contract (`partyRoster.v1` + BroadcastChannel), the manual party, importing old DM Screen journeys, the signpost |

## The System at a Glance

```
   Party Tracker page (writes)                        DM Screen save (read-only)
   localStorage "partyRoster.v1" + BroadcastChannel     old Journey Tracker panels
                    │ "party-roster"                              │
                    ▼                                             ▼
   journeytracker-party.js ── players ──▶ JourneyEngine ◀── journeytracker-migrate.js
   (manual party when there is no roster)  (pure state,         (one-time offer + "Import
                                            Risk ledger, undo)    from DM Screen…")
                                                 │
                                   StorageUtil "journeyTracker.v1[.<id>]"
                                                 │
                                                 ▼
             journeytracker-ui-* views  ──  Board + Spotlight, one "Next" button
             Dawn → Morning → Midday → Afternoon (+ rest stops) → Camp → Night watches → Day's end
```

## File Layout

| Path | Contains |
|---|---|
| `journeytracker.html` | Page template: `#jt-root` (themed root, hidden until the theme is applied) › `#jt-app` (the board) |
| `js/journeytracker.js` | Entry point: storage, journey index/switcher, export/import, DM Screen import, party adapter wiring, boot |
| `js/journeytracker/journeytracker-store.js` | Per-load accepted save, verified write queue, shared index and preference updates |
| `js/shared/record-control.js` | Browser editing grant, viewer notifications, consent and site restore exclusion |
| `js/journeytracker/journeytracker-engine.js` | `JourneyEngine` — pure state + rules of the day (no DOM): Risk ledger, rolls, rest stops, camp, night, day end, undo |
| `js/journeytracker/journeytracker-rules.js` | Activity, pace, weather, tracking data + pure rule helpers. **No dependencies at all** (not even site globals) |
| `js/journeytracker/journeytracker-party.js` | Party adapter: reads the Party Tracker roster, manual party fallback |
| `js/journeytracker/journeytracker-migrate.js` | Pure converter for old DM Screen panel journeys |
| `js/journeytracker/journeytracker-ui-core.js` | UI state (`ui`), `schedule()` render, `nextStep()`/`doNext()`, actions, themes, drawers, `PARTY_TRACKER_HREF` |
| `js/journeytracker/journeytracker-ui-dom.js` | `h(tag, attrs, ...kids)` hyperscript helper (the only DOM builder) |
| `js/journeytracker/journeytracker-ui-render.js` | Render loop, focus restore by `data-fk`, keyboard map, drawer/popover chrome |
| `js/journeytracker/journeytracker-ui-board.js` | Header, rail, beat strip, board stations, camp setup, night bar, stealth, supplies |
| `js/journeytracker/journeytracker-ui-spot.js` | The spotlight (one roll at a time) and the night-event card |
| `js/journeytracker/journeytracker-ui-risk.js` | Risk column: number, range bar and odds, Roll Risk, adjustments, breakdown |
| `js/journeytracker/journeytracker-ui-correction.js` | Reopen a finished step, preview changes and confirm one correction without rerolling history |
| `js/journeytracker/journeytracker-ui-dawn.js` / `-ui-dayend.js` | Dawn plan and Day's-end summary |
| `js/journeytracker/journeytracker-ui-setup.js` | Setup drawer (area, weather, manual party) and the Journeys popover |
| `js/journeytracker/journeytracker-ui-look.js` / `-ui-copy.js` / `-ui-import.js` | Look popover (day/night + palette), Help copy + keyboard map, DM Screen import picker + report |
| `js/shared/page-themes.js` + `scss/includes/_page-themes.scss` | Shared 7-palette theme set (also used by the Encounter Workspace) |
| `scss/journeytracker.scss` + `scss/includes/journeytracker-*.scss` | Styles (`shell`, `base`, `board`, `spotlight`, `refine`, `night`, `setup`) → `css/journeytracker.css` |
| `fonts/Cinzel-Variable.woff2` (+ `Cinzel-OFL.txt`) | Display font (OFL), page-scoped `@font-face`, used only for the title, hero names and big numerals |
| `js/dmscreen/dmscreen-journeytracker-signpost.js` | The DM Screen's retired panel: a signpost card linking to this page |
| `test/jest/JourneyTracker*.test.js` | Unit tests |
| `test/e2e/specs/journey*.spec.ts`, `test/e2e/specs/partytracker-journey.spec.ts` | Playwright: DM Screen import, full-day run, corrections, live rolls and roster handoffs |

## Known Gaps

- **Weather exposure is adjudicated at the table.** The tracker applies weather to checks, pace and Risk, but does not know who is under full cover, how long an individual was exposed, or what gear they carried.
- **Live means this browser.** At Dawn a missing Party Tracker roster falls back to manual heroes. During travel or camp the DM must [confirm a replacement](./03-party-integration.md#live-behaviour). If the old party is no longer available after reload, play pauses until the DM restores it or chooses another.
- **Suggested Risk** (`rmMod`) is optional. The tracker separately applies [explicit weather rules](./01-journey-tracker.md#weather) for travel, failed fires and missed water.
- **Most activity outcomes are text.** Only Risk changes, forage rations, Cook's fire requirement, guard surprise and tracking degrees are mechanised; Navigate/Map/Tend/Pray/Research results are for the DM to apply.
- **Camp forage is not added to supplies** — only foraging on travel segments and rest stops adds rations (when the step finishes).
- **Night guards never change Risk, by design.** `GUARD_DEF.rmOnCritFail: 2` in the rules is unused at night: a watch's Perception roll only decides surprise (the night card says so). Rest-stop guards use `REST_GUARD_DEF` with `rmOnCritFail: 0`.
- Map's "advantage on the next Navigation check" and Track's circumstance modifiers are advisory — the DM applies them.
