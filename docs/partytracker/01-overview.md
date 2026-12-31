# Overview & Page Anatomy

← [Party Tracker docs](./README.md)

## Who it's for

The DM, during a session, with the party in front of them. The page is built to be operated, not read. A typical session goes:

1. Open the page, which shows the party as one table.
2. During combat, apply damage, add conditions and track death saves.
3. When a skill check comes up, set a DC and see everyone's odds.
4. Between scenes, flip the lens to see the columns that scene needs.

Data entry happens rarely, in the edit drawer, or by dropping a Character Sheet export onto the page.

## What the page publishes

One Party Tracker tab edits at a time. Other Party tabs follow the full saved party, including notes. Choose **Take over editing** to move editing to a different tab. Finish or cancel any unsubmitted input in the editing tab first. The tracker separately publishes a smaller **`partyRoster.v1`** roster after verified saves (see [Roster & store](./05-roster-and-store.md)). Other pages read the roster live:

- **Encounter Workspace.** Uses it for "Add whole party" and "Refresh HP & AC" in the Add dialog's Party member tab, and for the difficulty badge's levels.
- **DM Screen.** The read-only Party Tracker panel shows it, and the Initiative Tracker imports from it.
- **Journey Tracker.** Reads it through `PartyRosterStore` for its heroes, skills and the Dawn party status, and links back here.

Opening this page with a party is what makes those features work. An empty party clears the roster.

## Boot order (`js/partytracker.js`)

1. **Theme first.** `themeModel.apply(root, themeModel.getStored())` sets `data-pt-theme` on `#pt-root` before `root.hidden = false`, so the page never paints in the wrong theme.
2. **Store.** `PartyTrackerStore` receives the migration chooser and `getOwnerLock`, which returns the page's current exclusive Web Lock or `null`.
3. **Shell.** `createShell({root, themeModel, themes: PT_THEMES, storage, actions})` builds the header, the mounts, the Settings overlay, the Tips and the empty state. `actions` connects Add character, Import file, Import from the DM Screen and the down pill.
4. **Views.** These are created in order:
   - toasts (`createToasts`);
   - the table (`createTable`, with `hooks.onOpen`, `onConditions`, `onHideHover` and `isOpen`);
   - the importer (`createImporter`);
   - the conditions popover;
   - the tooltip;
   - the hover windows.
5. **Areas.** `registerArea` runs for `checkbar`, `glance` and `drawer`.
6. **Settings rows and drop zone.** `mountSettings(...)` adds the rules sections below the theme picker. `installDropZone(...)` captures file drops even when editing is blocked or a dialog is open.
7. **Keyboard.** One `keydown` listener on `document` in the **capture** phase (see [the keyboard map](./07-themes-and-keyboard.md#keyboard)).
8. **Fit.** `--pt-fit-top` is measured from `#pt-app`'s top, on load and on resize. With a party loaded, `#pt-app` fills the window below the site navbar, and the table body scrolls, so the glance band stays on screen.
9. **Editing control.** `createPartyControl` (`partytracker-control.js`) tries to acquire the lock without waiting. Both the editor and viewers await `store.pInit()` before the first party appears. Only the editor may migrate. A first-run migration toasts "Brought N characters over from your DM Screen". Load and storage problems stay visible in the status line.

The module exports `AREAS`, `store`, `shell`, `registerArea`, `ready` (the initial role and load result, including `{status: "error", error}` on load failure), `table`, `toasts`, `popover`, `hover` and `tooltip`. `ready` alone does not grant permission to edit.

### Upgrading with a warm browser cache

Party, Journey, the DM Screen and Encounter Workspace can load the same scripts. A new Party page must not get an older roster writer or serializer; a new Journey page needs the matching Party roll helpers. Keep `charactersheet-state.js` in both the Sheet and Party import maps: Party loads it lazily to calculate imported characters. Map `shared/check-explanation.js` on both trackers and the Sheet, and `charactersheet-d20.js` on the Sheet. A query on an entry script alone does **not** change its relative imports.

`_PageGeneratorStandalone` in `node/generate-pages/generate-pages-page-generator-config.js` gives both tracker pages, the home page, DM Screen and Encounter Workspace one stable `assetQuery`. Their relative import maps precede the first module and cover the entry, the tracker directories on their own pages and the listed dependencies. This also makes `import("./js/partytracker.js")` reuse the page's one store. The entry `src`, page CSS and classic scripts need explicit queries because import maps do not apply to those URLs. Keep `js/navigation.js` (Save State) and `js/utils.js` (storage) together so the handler can show incomplete-backup warnings.

For incompatible changes, bump `STANDALONE_ASSET_QUERY` in `node/standalone-assets.js`, update `_assetModules` for newly coupled dependencies and regenerate the HTML. `PARTY_RESTORE_MODULES` includes the lazy store import used when a restore removes the destination party. `ENCOUNTER_SHARED_MODULES` keeps DM Screen and Encounter on the same state and creature editor code. Keep the hand-authored `charactersheet.html` in sync, including Inventory and **both** the direct script and the import-map entry for Upgrades. Deploy HTML and assets together. This takes effect **when the new HTML loads** in a browser with import-map support. Wait for saves and close old editing tabs before switching versions. An older writer does not preserve import provenance; reverting the HTML alone is not a safe rollback. Never clear browser storage to refresh scripts.

The Sheet's resource and rest controls, history and spell-material readers must use the same revision as State. Party's lazy character import also uses the spell-material reader. The file-only Item Pack Workspace uses its own map and the same revision, without pulling in site navigation, Party or installed homebrew. Keep its on-demand converter in the map, not the initial script list. Both the Sheet and workspace import Item Builder's composition and upgrade rules. Version those on both pages, including the Sheet's direct Materials script and its import-map entry.

Keep the Sheet's Level Up, Quick Build (direct and imported), progression and review modules together with the guarded Page writer. Include the inspection module in the Item Pack map without eagerly importing the converter. The hand-written [Crafting page and Sheet](../crafting/03-generator.md) also pin the renderer, hover loader and catalog together. Keep the shared brew loader, public book cache, load notice and font helper on the same revision, including explicit font script tags. Only the Sheet opts into saving public books. A warm application shell is not proof that the books have been saved.

The common page generator uses `siteQuery` for `css/main.css`, `js/navigation.js` and the search scripts, including on the reference and SEO pages. Its import map versions the search backing and UI helpers. Update `charactersheet.html`, `crafting.html`, `combatmethods.html` and `itemupgrades.html` by hand. Keep the Sheet's picker helper in its import map and the retired Journey signpost in the DM Screen map. Only the Items, Makebrew and DM Screen pages need Item Builder's core mapping. The loader requests the bundled Thelemar book with its own revision but keeps the unversioned book identity. New local book content invalidates the Sheet's previous public-book set; retry missing sources online before reopening affected characters.

Version `shared/record-control.js` on the Sheet and Journey pages together with their respective controller/store, `utils.js` and `navigation.js`. The restore gate must agree with both editors. Keep both Simulacrum modules in the Sheet import map: the cast and any recovery must carry the same editing grant as the Page writer. Older tabs do not know about the new locks. Save, export important work and close old tabs before upgrading.

To rehearse an upgrade locally, run from the candidate repository root with Chromium installed. Use the actual previous deployment for `old/` (shown here: `tracker-14`). The check compares the Sheet, Items, material projection, bundled Thelemar book and Item Pack responses against the files under `new/`, not just their revision strings. For an unversioned control, repeat with `23cf40636b61a48f0f2dc788f3e41b605ef42da4`.

```sh
trees=$(mktemp -d)
mkdir "$trees/old"
git archive 15c81b36cdf040d122f658c6701af58a732c54e4 -- '*.html' js css lib fonts data homebrew prerelease search favicon.svg | tar -x -C "$trees/old"
ln -s "$PWD" "$trees/new"
node test/test-tracker-upgrade.js "$trees"
```

The check serves `old/` then `new/` on one fresh loopback port under `/ThelemarTools/` with ETags and a 600-second cache. It checks for a real cache hit, takes new HTML on same-page visits, and uses neither Playwright routing nor a service worker. The local server supplies an empty optional homebrew index. It covers Home, the Sheet, a selectively cached Encounter model, the coupled party refresh modules and both trackers after each of four old pages, including calculated and estimated imports, a blocked clear and a successful retry. Encounter priming uses the **old** page's import map so a cached versioned dependency is actually exercised. The two trees can also be extracted release archives.

For builds with a service worker, run `npm run build:sw:prod` in the new tree and add `--worker` to the test command. A separate browser context installs that build and goes offline. Workbox precaches bare paths; only matching revisions of JS, CSS, the crafting catalog and the bundled Thelemar book may use those bytes. The check exercises versioned URLs from ten pages and requires a different revision to miss. This does not test a hosted deployment or guarantee all optional data is available offline.

## Shell (`partytracker-shell.js`)

`createShell` builds this structure inside `main#pt-app`:

```
header#pt-top      h1 "Party" · #pt-meta (count, avg level) · #pt-down (down pill)
                   · #pt-lens (lens tabs 1–5) · #pt-help-btn · #pt-settings-btn · #pt-add-btn
.pt-control        #pt-status · takeover or recovery actions · #pt-hint
#pt-checkbar       check bar slot (hidden until mounted)
#pt-stage
  section#pt-board
    #pt-table      the table (hidden when the party is empty)
    #pt-glance     the glance band (hidden when the party is empty)
    #pt-empty      the empty state
  aside#pt-drawer  the edit drawer
aside#pt-settings  Settings overlay (role="dialog"), body #pt-settings-body
aside#pt-help      Tips
#pt-toasts         toasts (aria-live="polite")
```

`MOUNTS` maps names to these ids: `checkbar`, `board`, `table`, `glance`, `empty`, `drawer`, `settings`, `settingsBody`, `help` and `toasts`. `shell.mounts[name]` is the element.

The shell API:

- **Lens:** `getLens()`, `setLens(id)`, `onLensChange(fn)` (returns an unsubscribe function).
- **Header:** `setSummary({count, avgLevel, down})`.
- **Editing status:** `setControl(state)` updates `#pt-status`, actions and `#pt-root[data-pt-role]`. The role is `editor`, `viewer`, or a transition (`loading`, `requesting`, `releasing`).
- **Settings and Tips:** `openSettings()`, `closeSettings({restoreFocus})`, `isSettingsOpen()`, `isHelpOpen()`, `toggleHelp(show?)`.
- **Teardown:** `destroy()`.

The shell has its own `keydown` listener (bubble phase). It handles Escape for the Settings overlay and the Tips, `?` to toggle the Tips, and the lens keys `1`–`5`. Clicking outside the Settings overlay closes it, without moving focus.

### Header

- **Summary.** `#pt-meta` reads "N characters · avg level X". The average leaves out characters without a class level. With no party it reads "No characters".
- **Down pill.** "N down" (`.down-pill`) appears while anyone is at 0 HP. Clicking it scrolls to, flashes and focuses the first downed character in triage order (most failed death saves first).
- **Lens bar.** Combat 1, Exploration 2, Social 3, Travel 4, Skills 5. Each tab carries `aria-pressed` and `aria-keyshortcuts`. The lens is saved to `localStorage["partyTracker.lens"]` (default `combat`) and mirrored as `data-pt-lens` on `#pt-root`. Changing lens dispatches a `pt:lens` CustomEvent on the root.
- **Add character.** Adds "New character" and opens it in the drawer, with the name selected.

### Empty state

"No one at the table yet" has three actions:

- Add character;
- Import from Character Sheet (JSON), a file input;
- Import from the DM Screen.

The table and glance band are hidden while the party is empty, and `#pt-root` gets `.is-empty`. On narrow screens the action labels wrap and the buttons grow with the text. Tab moves from Add character to the file input, then to Import from the DM Screen. The whole file label shows the focus outline; the input itself is transparent.

### Tips

The inline hint leaves the table and first-run import choices visible. `?` or the header's help button opens `#pt-help` (`HELP_TIPS`) on demand. Closing Tips hides the hint and sets `localStorage["partyTracker.helpSeen"]`.

### Settings overlay

`#pt-settings` is a non-modal dialog that sits just below the header (`--pt-overlay-top`). It opens on the header button, with focus moving to its title. Esc or × returns focus to the opener, even in browsers that don't focus buttons on click. A click outside closes the dialog without moving focus back. The theme picker is the first section. `partytracker-view-settings.js` mounts the rules sections after it (see [Settings](./04-drawer-import-settings.md#settings)).

### First-run chooser (`partytracker-view-chooser.js`)

`chooseParty({root, candidates, title?, intro?, declineLabel?})` is a modal dialog (`.dlg-scrim` › `#pt-chooser`, `aria-modal`) with a radio list of parties and their member names. Focus is trapped inside it.

- Escape or "Start empty" resolves `null`.
- "Use this party" resolves the picked candidate.

The store calls it on first run when the DM Screen holds more than one party. The page reuses it, titled "Import which party?", for Import from the DM Screen. While a `.dlg-scrim` is in the DOM, the page keyboard handler and the drop zone stand down.

## Areas: `registerArea(name, mount)`

The check bar, glance band and drawer plug into the page in the same way.

```js
registerArea(AREAS.drawer, (ctx) => {
	// ctx = {root, store, engine, shell, table, toasts, popover, hover, tooltip, canEdit, getEditToken, mount}
	return {open(id, opts), isOpen(id), handleEscape(evt), handleKey(evt), destroy()}; // all optional
});
```

- `name` must be one of `AREAS`: `checkbar`, `glance` or `drawer`. Any other name throws.
- `ctx.mount` is the area's shell mount (`#pt-checkbar`, `#pt-glance`, `#pt-drawer`).
- Registering an area that already exists calls the old one's `destroy()` first.
- `handleEscape` and `handleKey` return `true` when they handled the key. They join the page keyboard map in registration order: check bar, glance, drawer.
- The table's `hooks.onOpen(id)` opens the drawer when the drawer area has `open`. Without it, it opens the HP editor instead.
- Registering the drawer re-renders the table, so open rows get `.is-open`.
- Guard mutations with `canEdit()`. For work that waits (a file, confirmation or animation), capture a non-null `getEditToken()` first and compare it again before committing. Returning to the same tab after a handoff is a **new** token.

## Toasts (`partytracker-view-toasts.js`)

`toasts.show({msg, sub?, kind?, onUndo?})` returns a handle, and `toasts.dismiss(handle)` removes it.

- At most three toasts show at once; the oldest goes first.
- `kind: "error"` styles an error.
- `onUndo` adds an Undo button.

The table's `offerUndo()` keeps only the newest Undo toast up, and its Undo only reverts the action it names (it checks `store.peekUndo()` first). Ctrl/Cmd+Z calls `table.undo()`, which shows "Undone: …", or "Nothing to undo" when the stack is empty.

Changing editing control clears stale Undo toasts. The status line distinguishes an unsaved draft from a saved party that could not be shared. [Recovery details](./05-roster-and-store.md#editing-control-and-recovery).

## Rows, focus and morph

Every view renders its area to markup and patches the live DOM with `morphHtml` (`partytracker-morph.js`).

- **Matching.** Children are matched by `data-key`, else `data-fk`, else by position and tag.
- **Focus.** Elements are reused, so the focused control, an input's caret and typed text, scroll positions and CSS transitions (HP bars, the HP ring) survive every store change.
- **Inputs.** A focused input keeps what the user typed.
- **Opting out.** `data-morph-keep` leaves an element's children alone.
- **Number ticks.** `onText` is called for elements marked `data-tick`, which animates the HP numbers.

Focus keys (`data-fk`) name every focusable control: `row:<id>`, `hp:<id>`, `hp-input:<id>`, `cond-add:<id>`, `ds:<id>:<kind>:<i>`, `open:<id>`, `sort:<col>`, and so on. After a change that re-renders, the view sets a pending focus key and focuses that control. If the control is gone, focus falls back to the row (`row:<id>`).

`test/jest/partytracker/PartyTrackerTable.test.js` checks that `document.activeElement` survives store edits.
