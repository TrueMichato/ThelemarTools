# Drawer, Import & Settings

← [Party Tracker docs](./README.md)

## Edit drawer (`partytracker-view-drawer.js`)

The drawer shows one character's details, in short sections, beside the table (`aside#pt-drawer`, `role="dialog"`). It is registered with `registerArea(AREAS.drawer, mountDrawer)`.

- **Opening.** Click a row's name, or press E or Enter on a row. Add character opens the new character with `{isNew: true}`, which focuses and selects its name.
- **Focus.** Otherwise focus moves to the drawer title, an `h2.display` in the display face.
- **Open row.** The open row is marked `.is-open`. Opening another character first commits the field that has focus.
- **Layout.** The stage gets `.has-drawer`. At 1079px and below the drawer floats over the table instead of sitting beside it.

### Sections

| Section | Fields |
|---|---|
| **Summary** | HP (`current / max · +temp`) with the HP state, then AC, Prof, Init (Dex mod + initiative bonus), Speed, and CM DC (TGTT) |
| **Identity** | Name, Player, Race / species, and the classes: name, level 1–20 and, with TGTT, a source (PHB/TGTT). Up to 6 classes, with Add class and per-class × |
| **Vitals** | Current, Max and Temp HP, AC, Exhaustion (0–the variant's max), Journey activities (1–4), Carried weight (with the capacity as a hint), the five speeds, and **Powerful Build** (capacity × 2) |
| **Senses** | Darkvision, Blindsight, Tremorsense, Truesight (ft) |
| **Ability scores** | 1–30, with the live modifier |
| **Saving throw proficiencies** | Six toggles, each showing the save bonus |
| **Skills** | Each click cycles not proficient → proficient → expertise. TGTT skills are tagged. |
| **Languages & tools** | Comma-separated lists |
| **Thelemar** (TGTT only) | The Combat Method DC with its formula, and combat tradition toggles (`PartyTrackerCharacterSerializer.COMBAT_TRADITIONS`) |
| **Adjustments** (collapsed `<details>`) | Flat bonuses for initiative, saves, passives (Perception, Investigation, Insight) and skills. The summary counts how many are set. **Initiative bonus** (`bonuses.initiative`, −99 to 99; blank or 0 clears it) is added to the Dex modifier everywhere initiative is shown. |
| **Notes** | Free text |
| **Remove from party** | Removes the character, with an Undo toast. Focus moves to the next row, or to the empty state. |

### Editing

- **Commits.** Each field commits on `change`, and on Enter (which then selects the text) through `store.updateCharacter` or the dedicated store methods.
- **Invalid input.** Invalid input puts the stored value back.
- **Store changes.** The drawer re-renders on store changes with `morphHtml`, so the focused field, its caret and the scroll position survive. The Adjustments `<details>` remembers whether it was open.
- **Deleted character.** If the open character is deleted elsewhere, the drawer closes.
- **Closing.** Esc or × closes the drawer and returns focus to the control that opened it (looked up by its `data-fk` in the row), or to the row itself.
- **Escape priority.** The drawer's `handleEscape` stands down while Settings is open, or while another dialog has focus.

## Character Sheet import (`partytracker-view-import.js`)

`createImporter({store, table, toasts, confirmNameMatch})` returns `{importFile, importJson}`.

Imports can come from:

- the empty state's file input;
- Settings › Party › **Import from Character Sheet (JSON)**;
- a drop anywhere on the page.

The import goes through these steps:

1. **Read and parse.** Files over 20 MB, empty files, non-JSON and non-Character-Sheet JSON each get a plain-language error toast (`IMPORT_ERRORS`), never a stack trace.
2. **Match.** `store.findImportMatch(json)` looks for the same sheet:
   - by `characterSheetId` first;
   - else by name, in which case the page asks with `confirm()` (OK replaces; Cancel adds as new).
3. **Import.** `store.importCharacterSheet(json, {replaceNameMatch})` either:
   - **adds** a character (toast "Added X"), or
   - **updates** the match in place (toast "Updated X", sub-line "Notes, bonuses and counters are kept", with Undo). The Party Tracker's own fields (id, counters, notes, bonuses, overrides, journey actions) are kept.
4. **Show.** The row is shown, flashed and focused.

The mapping itself is `PartyTrackerImporter.mapCharacterSheetData` (`js/dmscreen/partytracker/dmscreen-partytracker-import.js`). It keeps the sheet's `characterSheetId`, which is what makes a re-import update in place.

**Initiative bonus.** The export has no computed initiative, so the importer maps only the sheet's custom initiative modifiers (`customModifiers.initiative`, clamped to ±99) into `bonuses.initiative`. With none, it leaves the bonus unset (0). Jack of All Trades, feature and item bonuses and active states are not in the export, so they are not imported. On re-import, a nonzero sheet value replaces the stored bonus. A zero value keeps the bonus you set by hand.

### Drop zone and the capture-phase gotcha

`installDropZone({root, onFile, toasts, isBlocked})` accepts a file dropped anywhere on the page. While a file is dragged over the page it shows a full-page overlay: "Drop a Character Sheet export".

- Drags that carry no files (text, links) are ignored.
- Dropping more than one file shows "Drop one file at a time".
- While a modal (`.dlg-scrim`) is open, the drop is blocked.

The listeners sit on `document` in the **capture phase** and stop propagation for file drags. The site's shared homebrew loader (`js/utils-brew/utils-brew-base.js`) adds its own `drop` and `dragover` handlers to `document.body`. Without the capture-phase stop, a dropped Character Sheet export would *also* be installed as homebrew. Keep the capture phase if you touch this.

## Import from the DM Screen

This button is in Settings › Party and in the empty state.

1. `store.pGetLegacyParties()` reads the DM Screen save. It never writes to it.
2. With no parties, the toast says "No Party Tracker panels found on your DM Screen".
3. With more than one, the chooser dialog asks "Import which party?".
4. `store.importLegacyParty(candidate)` then replaces the current characters and settings.
   - If there was a party before, it's undoable, with an Undo toast.
   - Otherwise a toast says "Imported N characters from the DM Screen".

The automatic first-run migration is described in [Roster & store](./05-roster-and-store.md#first-run-migration).

## Settings

`#pt-settings` is opened from the header. The shell builds it with the theme picker first ([Themes](./07-themes-and-keyboard.md#themes)). `mountSettings({store, mount, onImportFile, onImportDmScreen})` then appends three sections. Every control writes through `store.setSettings(patch)` and is synced in place from the store's `settings`, `load` and `undo` events. Nothing is rebuilt, so focus and scroll stay put.

| Section | Controls |
|---|---|
| **Thelemar (TGTT) homebrew** | **Use TGTT rules** (`enableTgtt`). It turns on the Thelemar skills, Combat Method DC, combat traditions and the sub-rules. The sub-rules are disabled while it is off: Might-based carrying (`thelemar_carryWeight`, capacity = passive Might × 10), Athletics-based jumping (`thelemar_jumping`), Languages boost Linguistics (`thelemar_linguisticsBonus`, +1 per known language beyond Common), and Critical checks (`thelemar_criticalRolls`, natural 20 counts +5 and natural 1 counts −5). |
| **Exhaustion** | Rules variant: 2014 (`standard`, six levels with escalating effects), 2024 (`2024`, −2 per level to d20 tests) or Thelemar (`thelemar`, ten levels, −1 per level). The hint gives the maximum level. Switching variant leaves every character's current level as it is. |
| **Party** | Import from Character Sheet (JSON), Import from the DM Screen, and a hint about drag and drop |

The settings live with the party in `PARTY_TRACKER_STORAGE`, and are published in the roster as `settings.enableTgtt` and `settings.exhaustionRules`.
