---
applyTo: "journeytracker.html,js/journeytracker.js,js/journeytracker/**/*.js,scss/journeytracker.scss,scss/includes/journeytracker-*.scss,test/jest/JourneyTracker*.test.js,test/e2e/specs/journey*.spec.ts,docs/journeytracker/**/*.md"
description: "Instructions for the standalone Journey Tracker page (journeytracker.html) — pure engine, dependency-free rules, h()/data-fk/schedule() UI, --jt-f-* type scale, shared themes, storage backward compatibility, the Party roster contract, and tests/docs sync."
---

# Journey Tracker Page Instructions

The Journey Tracker is a standalone page, **not** a DM Screen panel. The old panel is a signpost (`js/dmscreen/dmscreen-journeytracker-signpost.js`). Read `docs/journeytracker/README.md` and `docs/journeytracker/01-journey-tracker.md` before editing.

## Layering Rules

- **Engine (`js/journeytracker/journeytracker-engine.js`) is pure.** No DOM, no `window`/`document`, no site globals. Storage arrives as an injected `{get, set}` backend, dice as an injected RNG. Journey edits snapshot for undo and save; Risk changes go through the ledger. `setPlayers()` updates live input and notifies only: no save, no Undo, no player documents in journey state.
- **Rules (`journeytracker-rules.js`) are dependency-free data + pure helpers.** Do not import or reference `CryptUtil`, `StorageUtil`, `Renderer` or any other site global — Jest loads it bare and the engine imports it. A `ReferenceError: CryptUtil is not defined` means this rule was broken.
- **UI modules (`journeytracker-ui-*.js`)** build DOM only with `h(tag, attrs, ...kids)` from `journeytracker-ui-dom.js`. Give every focusable control a stable `data-fk` focus key; focus is restored by key after each re-render. Re-render with `schedule()` from `journeytracker-ui-core.js` (microtask-batched, manual — no framework).
- **The Party roster is read in one place**: `journeytracker-party.js` (`createPartyAdapter`), through the Party Tracker's `PartyRosterStore` (`get()` / `subscribe()`; inject a fake via the `rosterStore` option in tests). Do not read `partyRoster.v1`, listen on `BroadcastChannel("party-roster")` or import `PartyRosterStore` anywhere else. Keep the contract in `docs/journeytracker/03-party-integration.md` in sync if it changes.
- **Migration (`journeytracker-migrate.js`) only reads the DM Screen save** — never write to it.
- The Party Tracker link is `PARTY_TRACKER_HREF` in `journeytracker-ui-core.js`; change it there only.

## Game-Logic Rules

- Risk roll = d12 + Risk; Intense results must be resolved (Risk → 0 with a visible ledger entry) or stay flagged unresolved.
- Weather's `rmMod` remains advisory. Explicit weather triggers (`travelRisk`, `fastRisk`, `fireFailRisk`, `noWaterRisk`) are derived, labeled entries in the Risk ledger, never manual nudges or repeatable side effects.
- Read closed travel/rest steps from `history` (`participantsAt`, `stealthGroup`, `segmentEntries`), not today's party or area. Mark incomplete v1/type-23 history uncertain; never supply missing historical bonuses from live players.
- Corrections use a detached `reopen(i)` draft → `draft.preview(edits)` → `await preview.confirm(reason)` for one undoable change. Preserve the original roll and `riskContext`; `riskReview` is only a comparison. A reset or DM ruling stops a carry change.
- Use `weatherAt(i)` for step rules. Corrections use recorded weather and Stealth DCs, not the current template. Combine pace, weather and party status once in `rollContext`; typed totals are final.
- Resolve a Primary and helpers once, after all rolls. Respect `assist: false` for legacy checks, the helper DC override and the skill tier at roll time. Corrections must not consult current proficiency.
- Guards on one watch share one group check and one time slot. Perception decides surprise only; it never changes Risk. Rest stops never roll Risk.
- A hero's tokens per step come from `actionsAt()` (roster `journeyActions` + `extraActions` + `seg.extra`); never assume one job per hero. Engine mutators whose callers check the result must `return true` from the `_do` callback (no-ops return `null` so they aren't undo steps).
- Keep the tracker system-neutral apart from what the roster's `settings.enableTgtt` unlocks.

## State & Storage

- Keys (via `StorageUtil`): `journeyTracker.v1`, `journeyTracker.v1.<id>`, `journeyTracker.v1.index`, `journeyTracker.v1.dmImport`, `journeyTracker.v1.manualParty`, `journeyTracker.v1.displayNames`. localStorage: `jt-theme`, `jt-help-seen`.
- Display names follow the **selected** party source and hero ID, not a pending replacement. Keep draft names and manual edits off the board until saved.
- New state fields need a default in `createJourneyState()` **and** repair in `normaliseState()` so older saves load. Bump `STATE_VERSION` only with a migration path.
- Do not rename storage keys; existing users' journeys live there.

## Styling

- Sources: `scss/journeytracker.scss` + `scss/includes/journeytracker-*.scss`. Rebuild and commit the output: `npx sass --style=compressed scss/journeytracker.scss css/journeytracker.css`.
- The site root font-size is 10px — use the `--jt-f-*` px type scale, not `rem`.
- Colours come from the shared palettes (`js/shared/page-themes.js` + `scss/includes/_page-themes.scss`) via `data-jt-theme` on `#jt-root`; day/night follows the site's `.ve-night-mode`. Add tokens to every palette, never hard-code colours.
- Cinzel (`fonts/Cinzel-Variable.woff2`) is reserved for the title, hero names and big numerals.

## Testing

- Jest: `npm run test:unit -- test/jest/JourneyTracker*.test.js` (plain `npx jest` fails — the script sets the ESM flags).
- Playwright: `PW_PORT=<fresh port> npx playwright test test/e2e/specs/journey-tracker.spec.ts test/e2e/specs/journeytracker-dm-import.spec.ts test/e2e/specs/partytracker-journey.spec.ts` (the last one opens `partytracker.html` and `journeytracker.html` together and checks live roster sync).
- In automation, Next only selects the first idle hero's token; click the token, then the job station (`data-fk="add-<activityId>"`) to assign it.
- Engine/rules changes need Jest coverage; flow or UI changes need the Playwright spec kept green.

## Docs Sync

Update `docs/journeytracker/*` (and the Journey Tracker section of `AGENTS.md` and `.agents/skills/dmscreen-development/references/journey-tracker.md`) whenever activities, Risk rules, storage keys, the roster contract or the day flow change.
