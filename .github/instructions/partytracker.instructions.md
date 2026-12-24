---
applyTo: "partytracker.html,js/partytracker.js,js/partytracker/**/*.js,scss/partytracker.scss,scss/includes/partytracker-*.scss,css/partytracker.css,test/jest/partytracker/**/*.js,test/e2e/specs/party-tracker*.spec.ts,test/e2e/specs/partytracker*.spec.ts,docs/partytracker/**/*.md"
description: "Instructions for the standalone Party Tracker page (partytracker.html) — pure engine, single-writer store, the partyRoster.v1 contract and its readers, morph/data-fk focus preservation, registerArea, the --pt-f-* type scale, shared themes, the capture-phase drop zone, and tests/docs sync."
---

# Party Tracker Page Instructions

The Party Tracker is a standalone page, **not** a DM Screen panel. The DM Screen panel (`js/dmscreen/partytracker/dmscreen-partytracker.js`) is a read-only view of the roster this page writes. Read `docs/partytracker/README.md` and the doc for the area you are changing before editing.

## Layering Rules

- **Engine (`js/partytracker/partytracker-engine.js`) is pure.** No DOM, no `window`/`document`, no site globals. All rules maths (modifiers, skills, passives, carry/load, jump, speed, exhaustion, d20 odds, TGTT crits, group-check DP) lives here, and views call it. Do not re-derive a rule in a view. `partytracker-glance.js` (glance facts) and `partytracker-migrate.js` are pure too.
- **The store is the single writer.** Every edit goes through `PartyTrackerStore` (`partytracker-store.js`): `updateCharacter`, `setHp`/`applyDamage`/`applyHealing`, conditions, `setSettings`, import. Views never mutate characters or write storage. Destructive actions push undo entries. Keep new ones undoable and give them a `label` for the toast.
- **Views re-render with `morphHtml`** (`partytracker-morph.js`), keyed by `data-fk`. Give every focusable control a stable `data-fk` (rows are `row:<id>`; controls are `<kind>:<id>`), so focus, caret and half-typed input survive store edits. Never rebuild a row with `innerHTML`.
- **New page areas plug in with `registerArea(name, mount)`** from `js/partytracker.js` (`AREAS` lists the slots). A mount returns `{handleKey?, handleEscape?, destroy?}`. Return `true` from a key handler only when you acted, so the Escape chain closes exactly one thing.
- **Keyboard**: one capture-phase `keydown` on `document` in `js/partytracker.js`. Add keys through an area's `handleKey`/`handleEscape` or a view's own handler, not another document listener. Shortcuts must stand down while typing and while a `.dlg-scrim` dialog is open.
- **Drop zone listens in the capture phase** on `document` and stops propagation, because the site homebrew loader (`js/utils-brew/utils-brew-base.js`) installs any `.json` dropped on `document.body`. Keep it that way.

## Roster Contract (`partyRoster.v1`)

- Transport: raw localStorage `partyRoster.v1` = `{v: 1, updatedAt, settings: {enableTgtt, exhaustionRules}, characters}` + `BroadcastChannel("party-roster")` `{type: "roster", envelope}`, with the `storage` event as fallback. Only `partytracker-roster.js` touches the key or the channel. Only `PartyTrackerStore` publishes.
- Readers: the DM Screen panel, `DmScreenUtil.getPartyTrackerCharacters` (Initiative Tracker), the Encounter Workspace (Add dialog Party member tab, difficulty badge) and the Journey Tracker (`createPartyAdapter` via `PartyRosterStore`; live sync covered by `test/e2e/specs/partytracker-journey.spec.ts`). A contract change must stay **backward compatible** for all of them. Add fields; never rename or drop them. Update `docs/partytracker/05-roster-and-store.md` and `docs/journeytracker/03-party-integration.md`.
- **Character ids and `characterSheetId` must stay stable.** The Encounter Workspace links a member as `characterSheetId`, or `pt:<roster id>` when there is none.
- Share only verified saves. A saved empty party clears the roster; a missing or unreadable save does not. Sharing can fail independently of saving: retry publication without rewriting the party.

## State & Storage

- `StorageUtil` `PARTY_TRACKER_STORAGE` = `{v: 1, revision, settings, characters}` in the compressed format of `PartyTrackerCharacterSerializer` (`js/dmscreen/partytracker/dmscreen-partytracker-serial.js`). New character fields need a serializer key **and** a default in `deserialize()`. Older records without a revision start at 0; a missing key has no revision. Under `PARTY_TRACKER_LOCK`, compare the entire loaded record (restores can reuse a revision), increment and verify by rereading.
- `partytracker-control.js` owns editing control. `partyTracker.control` (BroadcastChannel + transient localStorage key) carries notices, not party data or permission. Viewers reload the full save, never the reduced roster. Allow inspection, checks and export, but guard every edit including keyboard, Undo, drops and delayed callbacks. Only a real Web Lock grant plus fresh `pInit()` enables editing.
- localStorage: `partyTracker.lens`, `partyTracker.helpSeen`, `partyTracker.table`, `partyTracker.theme`. Do not rename keys.
- First-run migration only **reads** the DM Screen save (`partytracker-migrate.js`). Never write to it.
- TGTT stays gated by `settings.enableTgtt` and its sub-switches.

## Styling

- Sources: `scss/partytracker.scss` + `scss/includes/partytracker-*.scss`. Rebuild and commit the output: `npx sass --style=compressed --no-source-map scss/partytracker.scss css/partytracker.css`.
- The site root font-size is 10px. Use the `--pt-f-*` px type scale, not `rem`.
- Colours come from the theme tokens in `partytracker-themes.scss` (the seven shared ids from `js/shared/page-themes.js`, `data-pt-theme` on `#pt-root`, default **Lamp-lit**). Day and night follow the site's `.ve-night-mode`. Add a token to every theme, in both day and night; never hard-code colours.
- Character names use the UI font. Headings and big numerals use the theme's display face, `var(--a-display)` (Cinzel in Lamp-lit, Thelemar and Arcane; Inter in Forge and High contrast). Never hard-code a font family; a theme changes faces by setting `--a-display`.

## Testing

- Jest: `npm run test:unit -- test/jest/partytracker/` (plain `npx jest` fails, because the script sets the ESM flags). Engine, store, roster and migrate changes need Jest coverage. View changes need the jsdom view tests (focus survival included) kept green.
- Playwright: `PW_PORT=<fresh port> npx playwright test test/e2e/specs/party-tracker-shell.spec.ts test/e2e/specs/partytracker*.spec.ts`.
- Cross-tab checks: wait for `#pt-root[data-pt-role=editor]` / `[data-pt-role=viewer]`, `#pt-status` and the reader's rendered result. Do not force publication with `pFlush()`.

## Docs Sync

Update `docs/partytracker/*` whenever any of these change:

- lenses or columns;
- the check bar or glance rules;
- keyboard shortcuts;
- storage keys;
- the roster contract or its readers;
- themes.

Also update the Party Tracker Page section of `AGENTS.md` and `.agents/skills/dmscreen-development/references/party-tracker.md`.
