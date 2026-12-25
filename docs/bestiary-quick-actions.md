# Bestiary Quick Actions

Bestiary Quick Actions apply temporary, non-destructive changes to a creature statblock. The same override is visible in the Bestiary, DM Screen statblock panels, and the Initiative Tracker creature viewer.

## Workflow

Open the pencil button beside a creature's name to:

- convert the current statblock to or from a Flee, Mortals! Minion;
- add loaded Flee, Mortals! area traits individually or by environment;
- preview and attach lair actions or regional effects from an existing legendary group;
- apply a magic item's structured bonuses and editable Trait, Action, Bonus Action, or Reaction entries;
- edit core combat fields and import Actions, Bonus Actions, Reactions, or Traits from other creatures; or
- stack source-qualified creature templates or playable species, with an explicit before/after statblock preview.

The workspace lists each operation separately. Removing an operation rebuilds the creature from its source data and replays the remaining operations in order. Bestiary-only filter metadata is excluded from the editable statblock copy; the source entry and its filters remain untouched.

## Creature transformations

Open **Templates** in Bestiary Quick Actions or Encounter Workspace. **Templates** lists executable catalog recipes; **Species** lists playable site, prerelease, and installed-homebrew race/species recipes separately. These are not the static Bestiary `monsterTemplate` data. The source-book picker shows full book names and abbreviations when installed or known, with the source code as a fallback for unknown homebrew. Search instantly matches names, full source names, abbreviations, and codes; the result count and empty state reflect the chosen category and book. Select a source-qualified recipe from the filtered list. Different same-name, same-source species definitions are numbered variants rather than merged; versioned species also retain distinct IDs. Changing any filter clears an existing preview and Apply action. Options and acknowledgements remain only while the selected recipe still matches; hiding it clears the selection and details. The selected recipe's full source, code, edition, and verified page (or unverified status) remain in its details.

Choose all required options, acknowledge narrative prerequisites, and explicitly approve DM-gated candidates. The editor lists base and selected-option eligibility and manual-review items; the latter remain **DM tasks**, not automatically applied mechanics.

**Preview transformation** shows the current and proposed rendered statblocks plus a field/entry diff. Stacking recipes is supported; every overlapping change from an earlier recipe must have an explicit **keep existing** or **use incoming** decision before the Apply button is available. Confirm that the remaining manual-review tasks will be adjudicated separately. A recipe can contain only review tasks; a zero-diff preview does not claim its prose was mechanically applied. The source statblock stays untouched. Bestiary changes remain local overrides until you choose **Save to Homebrew**.

Loading a candidate list fails visibly if catalog, site races, prerelease, or homebrew cannot load. A malformed individual recipe is instead excluded as a whole, with its source-qualified identity and reason shown in the editor and logged to the console. Healthy recipes remain available in both Bestiary and Encounter Workspace; no partial template effects are applied. If all candidates are invalid, the editor explains that none remain usable. Apply refreshes the warnings while rechecking the live catalog. Missing copy parents, unrelated resolver faults, and invalid saved operations are not silently ignored. A stale history or changed candidate is rejected instead of applying an outdated preview.

Area traits use an explicit Flee, Mortals! mechanics catalog. Representable effects such as defenses, condition immunities, speeds, senses, size and Hit Dice changes, granted bonus actions, and melee damage riders update the statblock; prose-only effects remain rendered rules. Choice-bearing traits request all required options before a single or environment-wide add.

Flee, Mortals! `PB` expressions in applied traits and lair actions resolve against the creature's final proficiency bonus. This includes fixed DCs, `PBdN` damage, numeric PB bonuses, and PB multiplication.

Magic items always appear as hoverable links under one **Special Equipment** trait. Their rule blocks are automatically classified and remain editable before applying. Activated AC and speed changes preserve the base value and add a labeled alternate state instead of permanently replacing it.

## Guided Quick Edit

### Layout and the draft bar

Quick Edit is one draft that is applied in a single atomic save. A sticky **draft bar** stays at the top while you scroll. It shows whether the draft has unsaved changes and holds **Discard changes** and **Apply Quick Edit**. **Apply Quick Edit** stays the first primary button, so the Encounter Workspace shortcut Ctrl/Cmd+Enter still applies it. Save errors appear inline in the bar, and the draft is kept so you can retry.

Section tabs in the draft bar split the editor into **Stats**, **Traits**, **Spellcasting**, **Actions**, **Bonus Actions**, **Reactions**, **Legendary** and **Mythic**. Every tab is always shown, even for an empty section, with its entry count, so you can reach any section without scrolling past the statistics. An empty section still offers its **Add new** and **Add from library** buttons. The tabs support Arrow, Home and End keys. They wrap into a grid on small screens instead of a clipped scrolling strip. The chosen tab survives Discard and other rerenders. Switching tabs only changes what is shown: one Apply still saves the whole draft.

The **Stats** tab groups core statistics into fieldsets:

- defense, speed and challenge;
- ability scores, with a live modifier under each score;
- saving throws and skills;
- damage and condition defenses;
- senses and languages.

### Saving throws, skills and defenses

You pick saving throws and skills from a list instead of typing abbreviations. **Add saving throw…** lists the six abilities and **Add skill…** lists every skill, each showing only the options not yet used. A newly added row is prefilled with the suggested bonus: the governing ability modifier plus the proficiency bonus for the creature's CR. You can edit it, and a bare number gets a "+" sign. Each row has a labelled remove button. An empty bonus is an Apply error rather than a silent drop. Values that are not a plain bonus, such as `+2 plus PB`, stay editable text. Structured skill groups such as "One of: Arcana +7, History +7" are shown read-only and can be removed.

Damage vulnerabilities, resistances and immunities, and condition immunities are toggle chips for each known damage type or condition. A selected chip is filled and marked with a ✓. Qualified or structured existing entries, such as "Bludgeoning, piercing, slashing from nonmagical attacks", appear as removable pills and are kept exactly as stored. **Add a qualified or custom entry** offers the common nonmagical bludgeoning/piercing/slashing preset and a free-text box; text starting with `{` is read as a JSON defense object.

Unchanged saves, skills and defenses are saved exactly as they were, so a stats-only edit never rewrites them.

Entry cards (spellcasting, legendary, mythic and ordinary entries) are collapsed by default. Each card's summary shows a one-line snippet of the entry. Cards stay open across rerenders, and cards you add (new, library or spellcasting) open automatically. Reordering uses arrow icon buttons that have accessible labels.

While the draft has unsaved changes, closing the modal (Escape, the backdrop, ×, Done) or switching to another Quick Actions section shows an inline confirmation instead of silently dropping the draft. The confirmation offers **Keep editing** or a discard action. Escape typed inside an input does not close the modal.

### Guided and Advanced JSON

Quick Edit has two synchronized modes for complex statblock sections:

- **Guided** provides spellcasting trait cards with display location, casting ability, header/footer entries, frequency and spell-level groups, reordering, and rendered previews. Legendary and mythic cards provide introduction text, action counts, legendary action costs, reordering, and previews. Actions, Bonus Actions, Reactions, and Traits have their own editable cards and **Add from library** controls.
- **Advanced JSON** exposes the complete `trait`, `action`, `bonus`, `reaction`, `legendary`, `mythic`, and `spellcasting` arrays; each array appears under its own section tab. It remains the lossless fallback for unusual nested entries or fields that the guided controls do not own.

Switching from Advanced JSON back to Guided mode requires every editor to contain a valid JSON array. Invalid content remains in place with an inline error and never overwrites the last valid guided draft.

### Creature entry library

Each ordinary section searches the full indexed site bestiary plus currently installed, processed prerelease and homebrew creatures. Filter by section and source, search creature or entry names, and page through 50 results at a time. Preview an entry before adding it. Source-loading failures are visible and retryable; malformed or unnamed catalog entries are reported as unavailable, never silently renamed. Existing unnamed entries in the edited creature are preserved.

An imported entry is a separate, editable snapshot. Nested lists, tables, tags and entry metadata remain intact; the picker does not rewrite mechanics or tag sources. Catalog provenance is displayed separately and is not inserted into the stored entry JSON. A same-name collision requires **Add separate copy** or cancellation, not an implicit overwrite. Cancelling the picker leaves other edits intact.

### Legendary groups and lair actions

A **legendary group** supplies lair actions and regional effects; it is not the creature's `legendary` action array or its resource count. Choose an existing source-qualified group in the Legendary section, inspect its content, or stage **Remove group**. The group draft survives Guided/Advanced switches and ordinary-card rerenders. Applying ordinary edits and a group change saves them together; invalid entries or failed persistence retain both drafts without publishing a partial result.

Removing a group explicitly suppresses even an original source group. Deleting that removal from history instead restores the earlier group; these are different operations. Reselecting an unchanged resolved group does not add another operation.

Encounter Workspace additionally offers a separate **initiative-20 lair reminder**, losing initiative ties. Attaching a group does not add that reminder automatically, and the reminder does not execute lair actions. Jumping to a turn does not trigger the crossing reminder.

## Minion reference

The Minion action explains exactly what conversion changes in the statblock and includes a collapsed encounter reference for shared turns, the Minion trait, overkill attacks, group attacks, and the optional group-saving-throw and tough-minion rules. The converter changes only the displayed statblock; scheduling and damage handling are separate [Encounter Workspace](bestiary-encounter-workspace.md) workflows.

Standard area-trait, lair-action, and magic-item hover windows are elevated above Quick Actions while its modal is open. Closing the modal restores the site's normal hover layering.

## Lifetime and identity

Overrides live only in `BESTIARY_QUICK_ACTIONS_REGISTRY`. They are not written to URLs, data-loader caches, DM Screen state, or local storage, and a page refresh clears them.

Encounter Workspace instead uses its persistent, per-instance adapter. Imported entry and selected group snapshots save as statblock operations, survive reload, and replay without reopening either catalog.

Registry keys use `name|source` plus a scaling context. Base, scaled-CR, spell-summon-level, and class-summon-level statblocks therefore have independent overrides.

## Saving to homebrew

**Save to Homebrew** materializes the currently displayed override as a clean monster copy in an editable homebrew source. The user chooses the source and name and can overwrite a matching editable creature or save a uniquely named copy. Lair actions or regional effects are saved as a companion legendary group, including regional-only groups. A changed group does not overwrite a companion shared by another creature. Saving never changes the source creature.

On the Bestiary page, a saved creature is inserted into the current list immediately. Other already-open creature catalogs show a persistent success message explaining that they must be refreshed before the saved copy appears.

## Implementation

- `js/bestiary/bestiary-quick-actions-engine.js` owns immutable operation replay and the in-memory registry.
- `js/bestiary/bestiary-creature-transformation.js` provides the pure, loader-free resolved-recipe preview/replay core. `bestiary-transformation-catalog-adapter.js` validates and translates the catalog's `op` changes to replay's `type` changes; never pass catalog steps directly to replay. `bestiary-transformation-workflow.js` previews individual targets and fences their history, and `bestiary-transformation-editor.js` renders the shared Bestiary/Encounter controls.
- The operation stores the resolved changes, selected options, provenance, prerequisite acknowledgements, conflict decisions, and manual-review items as plain data. Replay requires no catalog lookup; unsupported edits, ambiguous named entries, changed conflicts, and oversized payloads fail explicitly. Removing or reordering operations rebuilds from the immutable source and may require re-preview if a saved conflict decision no longer fits.
- Every base and selected-option eligibility clause must match the **current effective creature before each transformation**, not the original source chassis. Zero-foot speed grants are valid (they do not lower an existing speed), and optional damage replacements skip a missing named entry rather than rejecting an otherwise valid recipe. Resolved recipes and saved operation payloads must be JSON data; undefined properties are rejected rather than silently disappearing when history is serialized.
- `js/bestiary/bestiary-quick-actions-ui.js` owns the shared modal workflow.
- `js/bestiary/bestiary-entry-library.js` produces detached ordinary-entry catalog snapshots; provenance stays outside the saved entries. Quick Edit keeps its seven-array `getValues()` contract and a separate `getLegendaryGroupDraft()` channel, combining both only at application.
- `scss/includes/bestiary-quick-actions.scss` contains shared Bestiary and DM Screen styles.
