# Item Pack Workspace

Use **Utilities → Item Pack Workspace** (`itempack.html`) over HTTPS or localhost to edit a local JSON file without installing it. This is separate from **Homebrew Builder**. The workspace has no account, upload, autosave, character integration or site backup. Work stays in the tab. **Download master** and check your browser's downloads before closing it.

## Try one item

1. Use **Open JSON file** or drop the [Road Token example](../packages/thelemar-content/examples/road-token.json) anywhere on the page. An ordinary import creates a format 1 master with new record IDs. Opening that master again keeps its IDs and format.
2. Select `Road Token|DemoSample`. The name after `|` is the source. Edit **Entries** as a JSON array, for example `["Point toward the road."]`. The editor shows literal tags, not rendered HTML or calculated stats.
3. **Apply changes** checks a copy. **Discard draft** returns to the applied version. Selecting another record or opening a replacement asks before discarding edits. Your browser may also warn on leaving, but closing a mobile tab can lose work without warning.
4. Choose **Download master**. Check that the complete native file was saved, then choose **I saved this master**. The workspace cannot tell if a download was blocked or cancelled. It keeps warning before replacement or navigation until you confirm. A new edit restores the warning. Downloading a portable file or companion does not count as saving the master. The input is never written back.

Ordinary files need `_meta` and a nonempty `item` list. The only optional root lists are `itemMaterial` and `combatMethod`. A mixed book, unsupported version or bad pair is not partially opened. Keep the original and prepare an item-only copy separately. A format 1 file with broken or ambiguous identities may be inspectable but cannot be safely edited until the original links are repaired.

## What the controls change

Add items or material definitions and choose from the file's declared sources. The editor updates incoming local links on a checked rename. A linked record cannot be reassigned directly: choose **None**, apply, then choose another definition. Removing a material removes its assignment, including its role and quantity. Remove a linked resonance first. Copy recipes with modifications keep their original link; simple local copies can be assigned or cleared. Portable copies also require `item` in `_meta.internalCopies`.

The form changes only the fields shown. Source metadata and revisions, provenance, IDs, `_copy._mod`, `_versions`, unknown properties, combat methods, mechanical material fields, upgrades and sockets are not regenerated from the form. Inspect **Applied record and source metadata** before editing. Inline references in prose are not rewritten or checked.

**Convert a copy to format 2** adds pinned local links and editable resonance definitions. Save format 1 first if you need the portable route. There is no downgrade. In format 2 add a resonance with a name, source, kind, domain and at least one string entry, then assign it to an item's material. A link can resolve even when the material grants no resonance slot. This does not activate any rules.

## Review and restore

**Native structure**, **Dependencies**, **5etools schema**, **Target display** and **Gameplay** answer different questions. A valid schema does not prove display or gameplay. Expand **References** for source-qualified endpoints and **Field outcomes** for paths, reasons and remedies. Format 1 paths refer to the source book; format 2 paths refer to the master. Exact means unchanged data. Unsupported mechanics are not turned into text or bonuses.

Without the [pinned local schemas](../packages/thelemar-content/README.md#target-and-offline-operation), the schema verdict is **unverified**. For verification, choose the `brew` folder under `node_modules/5etools-utils/schema` and the separate, unmodified scenes `shared.json` in **Verify with local schemas**. No schemas or embedded URLs are fetched. If folder selection is unsupported, use another browser for verification.

Only supported **format 1** files can produce a pair. Review each omission and approve only if you want those details kept solely in the companion. Road Token omits the Iron definition and the focus assignment. Any new draft or schema selection clears the decision. Download both files separately:

- **Portable** is the ordinary brew. Only this file belongs in 5etools.
- **Companion** holds the identities and omitted data. Keep it with the portable file and the master.

Use **Restore a portable file and companion** to recover the original master even if the portable items changed order. A changed base, changed metadata, missing file or mismatched pair cannot restore it. Opening the portable file alone starts a new import without the old IDs or native content.

## Local checks

Regenerate with `npm run gen:pages` and `npx sass --style=compressed --no-source-map scss/itempack.scss css/itempack.css`. The page deliberately omits the ordinary navbar bootstrap, which loads installed brew. Its engine import starts only on a file action. The standard site service worker's build-wide precache policy is unchanged.

Run `THELEMAR_SCENES_SCHEMA=/path/to/shared.json PW_PORT=52367 npx playwright test test/e2e/specs/itempack.spec.ts --workers=1 --reporter=list` on an unused port. Without the external schema the successful portable pair case skips; the unverified and rejection checks still run.
