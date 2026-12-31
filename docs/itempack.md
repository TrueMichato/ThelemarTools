# Item Pack Workspace

Use **Utilities → Item Pack Workspace** (`itempack.html`) over HTTPS or localhost to edit a local JSON file without installing it. This is separate from **Homebrew Builder**. The workspace has no account, upload, autosave, character integration or site backup. Work stays in the tab. **Download master** and check your browser's downloads before closing it.

## Inspect a book

1. Choose **Inspect a book** → **Book JSON**. Choose the original 5etools book, not a site backup, item master or companion. **Open JSON file** and drag-and-drop still use the item editor. You can inspect a book with no master open, or while keeping an unfinished draft.
2. Optionally choose reference files for **Spell**, **Subclass**, **Species**, **Item** or **Class**. A parent is the original definition named in a record's `_copy`. Select all files for each kind together; choosing again replaces only that selection. Check the file count and size below each picker. **Local schemas for this report** is separate: choose the [pinned brew folder and scenes file](../packages/thelemar-content/README.md#target-and-offline-operation) there for a schema verdict. None of these choices affects **Verify with local schemas** in the export preview. The browser may call folder selection an upload, but the files stay local.
3. Choose **Run inspection**. The verdict covers the whole book's structure only. Without both matching inputs it is **unverified**. With just the matching brew folder, some diagnostics are still available, but missing scene definitions can cause extra errors. Inventory and local composition checks work without either input.
4. Expand **Collections** for all counts. A **blocked** record needs review, not deletion. An **unknown** record has not been proved compatible. The workspace separately flags the first repeated source ID; this warning is not part of the CLI verdict or totals.
5. **Search findings** by name, source, path, reference file or diagnostic text. Combine this with **Collection**, **Finding category** and **Disposition**. These filter findings, not the verdict or totals above. One record can have several findings. **Whole book (no record)** includes the schema profile, metadata and collection-level issues; these count as findings but not individual records. **Reset filters** restores all findings without rereading files. Expand a group and a path for its source, reason and next step. **Next** and **Previous** page through 15 matches at a time.

For example, TGTT’s **Goodberry** needs the `XPHB` spell, not the one in `PHB`. With only `spells-phb.json`, the source is **not supplied**. Add `spells-xphb.json` to the selection and run again: the match shows its filename and `/spell/164` within that file. A supplied source can still be missing the named spell. Duplicates, self-references and incomplete identities need review. A match never proves that inheritance, nested copies, modifications or rules work. **Remove spell references** and run again to return to the original unchecked copies.

**Species**, **Item** and **Class** also match by name and source, ignoring case and surrounding spaces. Choose files with a `race`, `item` or `class` list respectively. A `subrace`, `baseitem` or `subclass` is not a substitute. If a file contains both classes and subclasses, select it in both places to check both. Item files only check external parents. They cannot replace a same-book match, repair a local conflict or supply a missing material.

Try TGTT with `data/races.json` and `data/items.json`. Filter by **Matched species parents** and search for **Tengu**. Its parent is **Aarakocra** from `MPMM`, at `/race/2` in `races.json`. **Remove species references** and rerun: the two DMG item matches remain. If the workspace says the cached engine cannot inspect your files, save any editor work before reloading, then reselect the files.

For subclasses, select local class or book files with a `subclass` list. The inspector compares the requested full name, short name, source, class and class source, ignoring case and surrounding spaces. **Only one exact match counts.** A class file without subclasses, such as `class-sidekick.json`, shows zero definitions. **Remove subclass references** leaves the spell selection intact.

Try TGTT with `class-sorcerer.json`. Filter by **Subclass fields differ** and search for either **Draconic Bloodline** or **Draconic Sorcery**. Expand `/subclass/41/_copy`: the requested full name differs from the one found at `/subclass/20` in the selected file. The inspector shows up to two examples from the requested source. Compare the fields in the original files; the report neither chooses a substitute nor changes the book. A difference blocks this link for review, not the whole-book schema check.

Inspection does not fetch dependencies, read installed books or site storage, extract items, convert files or enable downloads. Changing or cancelling a file choice clears old findings. **Clear inspection** also releases the selected files. Neither action changes the editor's draft, approval choices or master download confirmation.

The browser accepts up to 5 MiB, 100 root collections, 5,000 records, 125,000 nested fields (including list elements) and 50 levels of nesting per file. Spell, Species, Item and Class each have an independent allowance of that same size shared across up to 16 files per kind. Up to 24 subclass files share **8 MiB, 200 collections, 5,000 records and 160,000 fields**. All content counts. An invalid file or exceeded limit stops inspection; there is no partial report. For larger primary books use the [local CLI](../packages/thelemar-content/README.md#whole-book-compatibility-report).

## Try one item

1. Use **Open JSON file** or drop the [Road Token example](../packages/thelemar-content/examples/road-token.json) anywhere on the page. An ordinary import creates a format 1 master with new record IDs. Opening that master again keeps its IDs and format.
2. Select `Road Token|DemoSample`. The name after `|` is the source. Edit **Entries** as a JSON array, for example `["Point toward the road."]`. The editor shows literal tags, not rendered HTML or calculated stats.
3. **Apply changes** checks a copy. **Discard draft** returns to the applied version. Selecting another record or opening a replacement asks before discarding edits. Your browser may also warn on leaving, but closing a mobile tab can lose work without warning.
4. Choose **Download master**. Check that the complete native file was saved, then choose **I saved this master**. The workspace cannot tell if a download was blocked or cancelled. It keeps warning before replacement or navigation until you confirm. A new edit restores the warning. Downloading a portable file or companion does not count as saving the master. The input is never written back.

Ordinary imports need `_meta` and a nonempty `item` list. Their only optional root lists are `itemMaterial` and `combatMethod`. A file containing `itemUpgrade` or `draconicResonance` is offered for **explicit conversion**, not imported in the background. A mixed book, unsupported version or bad pair is not partially opened. Keep the original and prepare an item-only copy separately. A format 1 file with broken or ambiguous identities may be inspectable but cannot be safely edited until the original links are repaired.

## What the controls change

Add items or material definitions and choose from the file's declared sources. The editor updates incoming local links on a checked rename. A linked record cannot be reassigned directly: choose **None**, apply, then choose another definition. Removing a material removes its assignment, including its role and quantity. Remove a linked resonance first. Copy recipes with modifications keep their original link; simple local copies can be assigned or cleared. Portable copies also require `item` in `_meta.internalCopies`.

The form changes only the fields shown. Source metadata and revisions, provenance, IDs, `_copy._mod`, `_versions`, unknown properties and combat methods are not regenerated from the form. Inspect **Applied record and source metadata** before editing. Inline references in prose are not rewritten or checked.

**Convert a copy to format 2** adds pinned local links and editable resonance definitions. Save format 1 first if you need the portable route. There is no downgrade. In format 2 add a resonance with a name, source, kind, domain and at least one string entry, then assign it to an item's material. A link can resolve even when the material grants no resonance slot. This does not activate any rules.

## Build a format 3 copy

1. Download the current master first if you need its old format. Expand **Format 3: upgrades, gemstones and resonance**. Use the current format 1 or 2 master, or select **File to copy**. Try the synthetic [Beacon Blade](../packages/thelemar-content/examples/beacon-blade.json). Unlike ordinary imports, an item-only slice may also include `itemUpgrade` and `draconicResonance`. Opening or dropping such a slice selects the file for conversion, without changing the applied master.
2. Choose **Convert a copy to format 3**. The copy gets a new pack ID; existing master rows keep their IDs. If a referenced definition is missing, supply **Additional definitions** as a separate local JSON file and retry. Use the [conversion options](../packages/thelemar-content/README.md#format-3-composition-master) shape, for example `{"definitions":{"itemUpgrade":[{"name":"Fine Edge","source":"DemoSample","upgradeType":["WU"],"bonusWeaponDamage":2}]}}`. Only `itemMaterial`, `itemUpgrade` and `draconicResonance` arrays belong in `definitions`. The optional `sources` array beside it declares **new** source IDs. Do not supply a second book. A broken pin in an older master needs repair in that original, not a replacement target.
3. Use **Add material**, **Add resonance**, **Add upgrade** or **Add gemstone** to create simple definitions. Apply each before selecting another record. New items can specify a type and base damage die. More complex definitions can be supplied in the input slice. The editor preserves existing mechanics; renaming a definition updates only assignments to its ID, not a namesake, an inline tag or prose.
4. Select the weapon. Pick its material, role and an optional positive whole quantity. A resonance needs an active slot; check the domain yourself. Check distinct compatible upgrades and choose at most one gemstone. To switch targets, clear the old selection and apply first. Uncheck upgrades to remove them. Remove resonance before clearing a material. Definitions stay in the master even after their last assignment is removed.
5. **Item preview** shows changed fields, not a second stored item. Beacon Blade starts at `1d6`; the alloy moves it to `1d8`, Clear Sight adds 1 to the attack bonus, Fine Edge adds 2 to the damage bonus and Path Light adds a 5 ft. walking speed effect. `Clear Sight|OtherDemo` instead adds 4. Wishful Edge is prose only; Harbor Lining needs armor or a shield. Expand a selected definition to inspect its literal data.
6. **Apply changes**, **Download master** and confirm after checking the saved file. Use **Open JSON file** to reopen that master without converting it again. The base die is still `1d6`. Only the references, role and quantity are stored on the item, not the projected bonuses, paid costs, balances or active effects.

**What the preview can establish.** Local identity, host compatibility and supported effects are separate checks. Inherited fields are not expanded. A host match with unverified prerequisites can be recorded for manual review but contributes no stats. Material damage, protection and critical axes use the shared Item Builder rules. Structured integer upgrade bonuses, critical threshold reductions and die steps apply after the material. A simple unconditional walking speed bonus on a gemstone is shown as an effect, not a character speed. Other mechanics and resonance text are preserved, not executed. Quantity is descriptive here; the preview does not price, equip or install anything. No installed catalog or built-in effect is inferred from a name.

## Review and restore

**Native structure**, **Dependencies**, **5etools schema**, **Target display** and **Gameplay** answer different questions. A valid schema does not prove display or gameplay. Expand **References** for source-qualified endpoints and **Field outcomes** for paths, reasons and remedies. Format 1 paths refer to the source book; format 2 and 3 paths refer to the master. Exact means unchanged data. Unsupported mechanics are not turned into text or bonuses. Formats 2 and 3 are **preview only** for 5etools, even with valid local schemas.

Without the [pinned local schemas](../packages/thelemar-content/README.md#target-and-offline-operation), the schema verdict is **unverified**. For verification, choose the `brew` folder under `node_modules/5etools-utils/schema` and the separate, unmodified scenes `shared.json` in **Verify with local schemas**. No schemas or embedded URLs are fetched. If folder selection is unsupported, use another browser for verification.

Only supported **format 1** files can produce a pair. Review each omission and approve only if you want those details kept solely in the companion. Road Token omits the Iron definition and the focus assignment. Any new draft or schema selection clears the decision. Download both files separately:

- **Portable** is the ordinary brew. Only this file belongs in 5etools.
- **Companion** holds the identities and omitted data. Keep it with the portable file and the master.

Use **Restore a portable file and companion** to recover the original master even if the portable items changed order. A changed base, changed metadata, missing file or mismatched pair cannot restore it. Opening the portable file alone starts a new import without the old IDs or native content.

## Why a whole book is not an item pack

Keep the book as the original. Opening the full *Traveler's Guide to Thelemar* as an item file is deliberately refused, not a request to delete the other sections. For example, **Black Pearl** and **Pearl of Power** refer to base items in the DMG. Copying only their two rows would not bring those definitions with them.

The [read-only whole-book report](../packages/thelemar-content/README.md#whole-book-compatibility-report) and a count of the source at `eaa301412` give two different views of the same 1,658 records:

| Question | Result |
|---|---|
| Which records concern item composition? | 42 items, 128 materials, 58 upgrades (including 39 gemstones) and 18 resonances. These 246 records are candidates for review, not 246 verified imports. None of the 42 items already uses a composition field. |
| What would an item-only rewrite lose? | 321 combat methods that the workspace can preserve as read-only data, plus 1,091 records in 17 other collections, including spells and class features. Even inside the items, 21 have `effects` and five have `attachedSpells`; preserving a field does not implement it. |
| Will the unmodified book work as stock brew? | The pinned target rejects it. The reporter marks 572 records blocked and 1,086 unknown, not accepted. The blocked metadata is not an extra record. With no reference files it reports 38 unverified dependency declarations and 209 unverified copies. The [six local spell files](../packages/thelemar-content/README.md#direct-spell-parents) identify 24 of those parents, leaving 185 unverified copies and all 38 declarations unchecked. Without the pinned schemas the verdict is unverified. |
| What changes with subclass files? | The 15 bundled class files identify 137 of 167 parents. One full name differs; 29 links need sources not selected. With the [eight additional public samples](../packages/thelemar-content/README.md#direct-subclass-parents), 161 match and six differ. With the pinned schemas, those six links raise the blocked record count to 578, but the same 112 schema findings remain. |
| What about the other 18 copies? | The [three separate reference selections](../packages/thelemar-content/README.md#direct-species-item-and-class-parents) identify 15 species in `races.json`, two items in `items.json` and one class in a local `IllriggerRevised` book. These are identity matches, not 18 fixed defects. All 38 dependency declarations still need separate checks. |

Use a separate item file for authoring. Any future mixed-book editor must preserve untouched collections and metadata, verify external references before rewriting them, and compare a reopened copy with the original. The report itself never extracts, installs or overwrites a book.

## Local checks

Regenerate with `npm run gen:pages` and `npx sass --style=compressed --no-source-map scss/itempack.scss css/itempack.css`. The page deliberately omits the ordinary navbar bootstrap, which loads installed brew. Its engine import starts only on a file action. The standard site service worker's build-wide precache policy is unchanged.

The workspace has its own import map. Its editor, book inspector, preview, composition and identity helpers, lazy engine and CSS use the [coordinated standalone revision](partytracker/01-overview.md#upgrading-with-a-warm-browser-cache). The upgrade check opens the sample file after an earlier visit, so a stale converter cannot silently handle a newer file format. `js/itempack/itempack-composition.js` uses the pure `itembuilder-composition-rules.js` and explicit authored-only catalogs in `itembuilder-upgrade-rules.js`, not the Sheet-dependent `ItemBuilderCore` entry point.

Run `THELEMAR_SCENES_SCHEMA=/path/to/shared.json PW_PORT=52367 npx playwright test test/e2e/specs/itempack.spec.ts --workers=1 --reporter=list` on an unused port. Without the external schema the successful portable pair case skips; the unverified and rejection checks still run.
