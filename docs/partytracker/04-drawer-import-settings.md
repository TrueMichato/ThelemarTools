# Drawer, Import & Settings

← [Party Tracker docs](./README.md)

## Edit drawer (`partytracker-view-drawer.js`)

The drawer shows one character's details, in short sections, beside the table (`aside#pt-drawer`, `role="dialog"`). It is registered with `registerArea(AREAS.drawer, mountDrawer)`.

- **Opening.** Click a row's name, or press E or Enter on a row. Add character opens the new character with `{isNew: true}`, which focuses and selects its name.
- **View only.** Open the same drawer to inspect details and notes. Its fields and changes are disabled; new saves update the open drawer. If a field has uncommitted input, finish or cancel it in the editing tab, then try taking over again.
- **Focus.** Otherwise focus moves to the drawer title, an `h2.display` in the display face.
- **Open row.** The open row is marked `.is-open`. Opening another character first commits the field that has focus.
- **Layout.** The stage gets `.has-drawer`. At 1079px and below the drawer floats over the table instead of sitting beside it.

### Sections

| Section | Fields |
|---|---|
| **Attendance** | Present / Absent, with **Mark absent** or **Mark present**. Temporary absence keeps all details and past history; each change is undoable. |
| **Summary** | HP (`current / max · +temp`) with the HP state, then AC, Prof, Init (Dex mod + imported sheet bonus + initiative bonus), Speed, and CM DC (TGTT) |
| **Identity** | Name, Player, Race / species, and the classes: name, level 1–20 and, with TGTT, a source (PHB/TGTT). Up to 6 classes, with Add class and per-class × |
| **Vitals** | Current, Max and Temp HP, AC, Exhaustion (0–the variant's max), Journey activities (1–4), Carried weight (with the capacity as a hint), the five speeds, and **Powerful Build** (capacity × 2) |
| **Senses** | Darkvision, Blindsight, Tremorsense, Truesight (ft) |
| **Ability scores** | 1–30, with the live modifier |
| **Saving throw proficiencies** | Six toggles, each showing the save bonus |
| **Skills** | Each click cycles not proficient → proficient → expertise. TGTT skills are tagged. |
| **Languages & tools** | Comma-separated lists |
| **Thelemar** (TGTT only) | The Combat Method DC with its formula, and combat tradition toggles (`PartyTrackerCharacterSerializer.COMBAT_TRADITIONS`) |
| **Adjustments** (collapsed `<details>`) | Flat bonuses for initiative, saves, passives (Perception, Investigation, Insight) and skills. The summary counts how many are set. **Initiative bonus** (`bonuses.initiative`, −99 to 99; blank or 0 clears it) is added to the Dex modifier (and any imported sheet bonus) everywhere initiative is shown. |
| **Notes** | Free text |
| **Remove from party** | Removes the character, with an Undo toast. Focus moves to the next row, or to the empty state. |

### Editing

- **Attendance.** Absentees leave the active table and its calculations, but stay in a compact **Absent** section below it. Their names still open the drawer; **Mark present** returns them and focuses their active name. Esc after marking absent focuses their name in the absent section. If everyone is absent, an intentional empty-active-party message replaces the table, not the saved party. Viewers may inspect absentees but cannot change attendance. Re-import keeps existing attendance.
- **Armor Class.** An imported AC is an editable copy, not a live link. For example, a calculated import made while *Shield* raises AC from 19 to 24 stays at 24 when the spell expires on the sheet. Edit AC in Vitals or re-import a fresh export. Editing Party's AC never changes the original sheet.
- **Commits.** Each field commits on `change`, and on Enter (which then selects the text) through `store.updateCharacter` or the dedicated store methods.
- **Invalid input.** Invalid input puts the stored value back.
- **Store changes.** The drawer re-renders on store changes with `morphHtml`, so the focused field, its caret and the scroll position survive. The Adjustments `<details>` remembers whether it was open.
- **Deleted character.** If the open character is deleted elsewhere, the drawer closes.
- **Closing.** Esc or × closes the drawer and returns focus to the control that opened it (looked up by its `data-fk` in the row), or to the row itself.
- **Escape priority.** The drawer's `handleEscape` stands down while Settings is open, or while another dialog has focus.

## Character Sheet import (`partytracker-view-import.js`)

`createImporter({store, table, toasts, chooseReimport, hasPendingInput, pDerive, getEditToken})` handles `importFile`, `importJson` and `retryCalculation`. `pDerive` defaults to `pDeriveSheetValues` (`partytracker-cs-derive.js`); tests inject a stub. The page captures the editing token when opening either file picker or receiving a drop. If control changes during selection, reading, derivation or confirmation, that operation cannot commit, even if the tab has since regained control.

Imports can come from:

- the empty state's file input;
- Settings › Party › **Import from Character Sheet (JSON)**;
- a drop anywhere on the page.

The import goes through these steps:

1. **Read and parse.** Files over 20 MB, empty files, non-JSON and non-Character-Sheet JSON each get a plain-language error toast (`IMPORT_ERRORS`), never a stack trace.
2. **Ask the Character Sheet.** `pDeriveSheetValues(json)` lazily imports `js/charactersheet/charactersheet-state.js`, loads a copy of the export into a detached `CharacterSheetState` (exhaustion and conditions cleared, since the Party Tracker tracks those itself) and reads the sheet's own totals: AC, max HP, the five speeds, abilities, initiative, skills, saves and passives. If the module or export fails to load or a total is missing, it logs a warning and returns `null` for the static estimate below.
3. **Match.** `store.findImportMatch(json, {derived})` checks `characterSheetId` first. Two different sheet IDs never match. If either ID is missing, a case-insensitive name match is only a suggestion.
4. **Review.** A name match or conflicting combat values open [the comparison](#review-a-re-import). An exact ID with matching combat values updates without a prompt. An estimate **cannot replace a calculated or unclassified character**. A blocked update returns `kept` without editing, saving or adding an undo entry.
5. **Import.** `store.importCharacterSheet(json, {expectedMatch, replaceNameMatch, replaceCombat, reduceHp, derived})` matches again before writing. If the member, link or combat values no longer match the preview, nothing is imported; select the file again. A successful import closes Settings and focuses the row, or refreshes the open drawer for that character. Estimates get a warning and stay marked **Estimated** on the row and in the drawer.

### Review a re-import

The comparison (`partytracker-view-reimport.js`) shows **Party now** and **File** side by side: current, maximum and temporary HP, exhaustion and conditions. The file's max HP is the **calculated build value** when available, not necessarily the number stored in the export.

- **Update build, keep current combat** is recommended and selected for a matching sheet ID. It refreshes the build, including max HP, without healing, removing conditions or changing temporary HP or exhaustion.
- **Replace from file** also takes current and temporary HP, exhaustion and conditions from the file.
- **Add as new** is the default for a name-only match. It leaves the existing row untouched. Choosing an update instead links the file's ID to the existing row, or retains its existing link if the file has no ID.
- **Cancel** or **Esc** returns to the previous control without adding, updating, saving or changing Undo. Arrow keys switch choices; Enter submits. Finish any uncommitted edit before importing. While the dialog is open it blocks further drops, page shortcuts and editing takeover.

If the chosen current HP exceeds the new maximum, the update is disabled until you explicitly confirm the displayed reduction or choose a different source that fits. Switching choices clears that confirmation. Both updates keep the roster ID, player, notes, counters, DM bonuses, overrides, death saves, diseases, Powerful Build and journey actions. Each confirmed change has **one Undo**.

For example, if Kira is **23/40 HP, Poisoned** and an older file says **30/40 HP, no conditions**, the recommended update keeps her at 23/40 and Poisoned. Replacing from the file gives her 30/40 and clears Poisoned. Undo restores 23/40 and Poisoned.

The mapping itself is `PartyTrackerImporter.mapCharacterSheetData` (`js/dmscreen/partytracker/dmscreen-partytracker-import.js`). It keeps the sheet's `characterSheetId`, which is what makes a re-import update in place.

**What comes from the Character Sheet.** An export stores inputs (armor, ability scores, feats, items, modifiers), not finished totals. So `mapCharacterSheetData(json, {derived, settings})` works in two ways:

- **With `derived`** (the normal case on the page): AC, max HP and speeds are the sheet's numbers. For initiative, skills, saves and passives, whatever the sheet adds beyond the Party Tracker's own maths (ability mod + proficiency × PB, under the current Party Tracker settings) is stored as `sheetBonuses` (`{initiative, skills{}, saves{}, passives{}}`, serializer key `sb`). The engine adds `sheetBonuses` to its formulas, so the totals match the sheet: feat, item, feature and Jack of All Trades bonuses all come through.
- **Without `derived`** (the sheet could not load): a static estimate. AC follows the sheet's rules (worn armor + Dex up to the armor's cap + shield + `itemBonus` + `bonuses`, or the best AC formula such as Unarmored Defense, or a Monk's 10 + Dex + Wis without a shield). Initiative takes `customModifiers.initiative` (±99) into `sheetBonuses.initiative`. Feature-derived skill and save bonuses are missed.

Skill proficiency keys are normalised from the sheet's spelling (`sleightofhand`, `animal handling`, …) to the Party Tracker's camelCase keys; unknown keys (custom lore skills) are dropped.

`sheetBonuses` is separate from the DM's own `bonuses` (the drawer's Adjustments), so the two never overwrite each other. Overrides still win over both. On **re-import**, `sheetBonuses` is replaced with the new sheet values and the DM's `bonuses` are kept. One migration: a linked character imported before `sheetBonuses` existed had its sheet initiative stored in `bonuses.initiative`; when such a character is re-imported with a nonzero sheet initiative, that old `bonuses.initiative` is dropped so it isn't counted twice. Linking a manual character by name does not remove the DM's initiative bonus.

**Limits.** The sheet values are frozen at import: changing a Party Tracker setting later (the Linguistics bonus, a proficiency-bonus override) moves the totals without asking the sheet again. Active states saved in the export (Rage, Mage Armor, …) count as the sheet showed them. Re-import to refresh.

### Retry an estimate

Choose **Estimated · Retry calculation** under the character's name. Speeds and bonuses may be missing until the calculation succeeds. If the module failed to load, the next attempt uses a fresh module URL because browsers can remember failed imports. If it still fails, the row stays estimated and nothing is replaced. Check your connection or reload and retry.

Keep the **original JSON export**. Only the editing tab holds it in memory, and only while needed for an estimate. After reload, handoff or undoing a successful retry, select that file again. The save contains a checksum, not the export. A different snapshot, even with the same sheet id, won't work as a retry.

Retry goes straight to `store.retryCalculation` without a combat preview. It updates the sheet bonuses and only those AC, max HP, ability and speed values that still match the estimate. It never lowers max HP below current HP. Current and temporary HP, conditions, exhaustion, death saves, ids, notes, DM adjustments, overrides, counters and all other table edits stay in place. **Undo** restores the estimate.

### Drop zone and the capture-phase gotcha

`installDropZone({root, onFile, toasts, isBlocked})` accepts a file dropped anywhere on the page. While a file is dragged over the page it shows a full-page overlay: "Drop a Character Sheet export".

- Drags that carry no files (text, links) are ignored.
- Dropping more than one file shows "Drop one file at a time".
- While a modal (`.dlg-scrim`) is open, before initialization and in view-only tabs, the drop is blocked. It still cannot reach the site's homebrew loader.

The listeners sit on `document` in the **capture phase** and stop propagation for file drags. The site's shared homebrew loader (`js/utils-brew/utils-brew-base.js`) adds its own `drop` and `dragover` handlers to `document.body`. Without the capture-phase stop, a dropped Character Sheet export would *also* be installed as homebrew. Keep the capture phase if you touch this.

## Import from the DM Screen

This button is in Settings › Party and in the empty state.

1. `store.pGetLegacyParties()` reads the DM Screen save. It never writes to it.
2. With no parties, the toast says "No Party Tracker panels found on your DM Screen".
3. With more than one, the chooser dialog asks "Import which party?".
4. `store.importLegacyParty(candidate)` then replaces the current characters and settings.
   - If there was a party before, it's undoable, with an Undo toast.
   - Otherwise a toast says "Imported N characters from the DM Screen".

The read and chooser must finish under the original editing token. Aborting a chooser on page exit does not count as choosing **Start empty**. The automatic first-run migration is described in [Roster & store](./05-roster-and-store.md#first-run-migration).

## Settings

`#pt-settings` is opened from the header. **Export party** downloads the full readable party as JSON, including notes and settings. **Export draft** downloads the in-memory version when there are unsaved edits. This is a recovery copy for reference, not a Character Sheet import or proof of a save. Export and the [theme picker](./07-themes-and-keyboard.md#themes) also work in view-only tabs. `mountSettings({store, mount, canEdit, onImportFile, onImportDmScreen})` appends three editor-only sections. Rules write through `store.setSettings(patch)` and sync in place from `settings`, `load` and `undo` events, preserving focus and scroll.

| Section | Controls |
|---|---|
| **Thelemar (TGTT) homebrew** | **Use TGTT rules** (`enableTgtt`). It turns on the Thelemar skills, Combat Method DC, combat traditions and the sub-rules. The sub-rules are disabled while it is off: Might-based carrying (`thelemar_carryWeight`, capacity = passive Might × 10), Athletics-based jumping (`thelemar_jumping`), Languages boost Linguistics (`thelemar_linguisticsBonus`, +1 per known language beyond Common), and Critical checks (`thelemar_criticalRolls`, natural 20 counts +5 and natural 1 counts −5). |
| **Exhaustion** | Rules variant: 2014 (`standard`, six levels with escalating effects), 2024 (`2024`, −2 per level to d20 tests) or Thelemar (`thelemar`, ten levels, −1 per level). The hint gives the maximum level. Switching variant leaves every character's current level as it is. |
| **Party** | Import from Character Sheet (JSON), Import from the DM Screen, and a hint about drag and drop |

The settings live with the party in `PARTY_TRACKER_STORAGE`, and are published in the roster as `settings.enableTgtt` and `settings.exhaustionRules`.
