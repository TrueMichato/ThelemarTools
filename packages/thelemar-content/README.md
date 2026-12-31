# Thelemar content

This private package has a read-only whole-book report, a [reversible format-1 item route](#reversible-item-pilot), a [format-2 native master](#format-2-native-master) and a [format-3 composition master](#format-3-composition-master). None contacts a server, installs content or writes files.

## Whole-book compatibility report

The CLI and `createCompatibilityReporter` read **one complete JSON book**. They inventory the original fields and check the unmodified document against a specific 5etools **brew** schema. They do not convert content or tell you whether a site can load the book or automate its rules.

From the repository root, use the dependencies from `npm ci`:

```sh
node packages/thelemar-content/cli.js homebrew/TravelersGuidetoThelemar.json > report.json
```

Without the external schema this produces an **unverified** report (exit 2). Redirect only to a new output file, never to the input. To get a structural verdict, supply the exact local dependency described below:

```sh
node packages/thelemar-content/cli.js homebrew/TravelersGuidetoThelemar.json --scenes /path/to/shared.json > report.json
node -e 'const r = require("./report.json"); console.log(r.schemaStatus, r.caveats, r.summary)'
```

For a completed report, exit 2 means the target could not be verified, 1 means a pinned schema rejection or blocked link, and 0 means no such blocker was detected. A structurally valid file with unverified dependencies also returns 2. Read `schemaStatus` separately from the findings. Invalid input or execution errors fail without a report.

## Target and offline operation

`BREW_TARGET` pins `5etools-utils@0.16.43`, `schema/brew/homebrew.json` version `1.14.1`, and the entire installed brew schema set. The digest covers all 101 JSON files in sorted order, each encoded as slash-separated relative path, NUL, original bytes, NUL. A missing or changed installation disables brew validation and root classification; the inventory remains available.

`brew/entry.json` references `wallArray` and `lightArray` on `plutonium-scenes/main`. **The tool never fetches `main`.** Where permitted, obtain the unmodified [shared.json at commit 52c8c8538b721044a7445ac8eee7414800cea7fc](https://raw.githubusercontent.com/TheGiddyLimit/plutonium-scenes/52c8c8538b721044a7445ac8eee7414800cea7fc/test/schema/shared.json) separately. Keep it outside the repository. Its SHA-256 is `67dc3712f36630c92abbd294503654543d06b4b4029312eb4e4c5f4834c4762a`; its own references are internal. Only matching bytes are registered at the upstream reference URL. With a missing or mismatched file, the two scene definitions reject all values **for diagnostics only**. This can produce extra errors on scene data. Even a scene-free control cannot earn a valid verdict in that mode.

## API and interpretation

```js
import {createCompatibilityReporter} from "./packages/thelemar-content/index.js";

const inspect = await createCompatibilityReporter({scenesPath: "/path/to/shared.json"});
const report = inspect(book); // parsed JSON; reuse inspect for subsequent whole books
const issues = report.findings.filter(it => it.entity === "/item/5");
```

For the browser, import `createBrowserCompatibilityReporter` and `readJsonFile` from the self-contained `js/itempack/itempack-engine.js` bundle. `await createBrowserCompatibilityReporter({brewFiles, scenesFile})` accepts the local `brew` folder's `FileList` and a separate scenes `File`. Call the returned function on `await readJsonFile(bookFile)`. It uses the same reporter and composition checks as Node, independent of the editable item converter. Missing or changed brew files still allow inventory and local link checks, not a schema verdict.

- `schemaStatus` is `valid`, `invalid` or `unverified` **for the whole brew structure only**. `target` records the expected pins. `caveats` travel with the report.
- `summary` separates record counts from diagnostic counts. `brewDiagnosticsByPath` groups numeric pointer segments as `*`. Alternative-schema errors at a path are grouped, not independent loss estimates.
- `entities` is keyed by JSON Pointer. Each record includes its available identity context, including class, subclass and level where authored, plus `copyOf` when applicable. `fields` lists nested pointers, even under rejected collections. Pointers identify locations in this input, **not** durable IDs for rejoining edited files.
- `findings` give the owning `entity` pointer (`""` for the book), field `path`, `target`, `code`, `disposition`, `reason` and `remedy`. `blocked` means do not send that structure or link as-is. `unknown` means no fidelity claim, including for fields without diagnostics. A failed schema alternative does not by itself prove a field is forbidden in every alternative.
- Native composition is checked separately with `getItemComposition` and `schema/site/item-composition.json`, **without stripping it from brew validation**. Material, resonance, upgrade, gemstone and item/baseitem `_copy` links require a unique case-insensitive name and source in the corresponding collection. `matched-reference` proves only that identity match. Missing or ambiguous component links block; by default external copy bases, non-item copies and declared book dependencies remain unverified. No tag resolution, inheritance expansion, effect mapping or conversion is performed.

At source revision `eaa301412`, TGTT has 1,658 records. The closed root excludes `combatMethod` (321), `itemMaterial` (128), `itemUpgrade` (58), `draconicResonance` (18) and `divineFavor` (4): **529 records to classify, not 529 losses**. The pinned whole document is invalid independently of those collections: see `/_meta/itemUpgradeTypes`, `/_meta/sources/0/json` (`TGTT` fails the minimum-length and legacy alternatives), 15 `/item/*/variantComponent` paths, and `/race/1/traitTags/0`. Without reference files, 572 records are blocked. Counting all blocked `entities` gives 573 because `/_meta` is not a record.

Run the focused tests offline with `npm run test:unit -- --runInBand packages/thelemar-content/test/compatibility.test.js`. Set `THELEMAR_SCENES_SCHEMA=/path/to/shared.json` for the pinned run, including the ordinary item and positive/negative scene controls. This variable is **test-only**; the CLI requires `--scenes`.

### Direct spell parents

Optionally pass **each** local reference explicitly. For the 24 spell copies in TGTT:

```sh
node packages/thelemar-content/cli.js homebrew/TravelersGuidetoThelemar.json \
  --spell-reference data/spells/spells-phb.json \
  --spell-reference data/spells/spells-xphb.json \
  --spell-reference data/spells/spells-ai.json \
  --spell-reference data/spells/spells-xge.json \
  --spell-reference data/spells/spells-tce.json \
  --spell-reference data/spells/spells-llk.json
```

Use `createCompatibilityReporter({spellReferencePaths: [path, ...]})` in Node or `createBrowserCompatibilityReporter({spellReferenceFiles: fileList})` in the browser, alongside any schema options. Without these files the default report is unchanged. Never pass a site backup as the book or a reference. References must have a top-level `spell` array (with or without other book fields), each spell with a nonblank string name and source. The selection can contain up to 16 files sharing 5 MiB, 100 root arrays, 5,000 records and 125,000 fields, with a maximum nesting depth of 50 per file. Invalid inputs fail the entire check.

Only direct `/spell/<index>/_copy` links are checked. Both name and source must match after trimming and lowercasing; `PHB` and `XPHB` are distinct. `summary.spellReferenceFiles` lists filenames, spell counts and normalized sources found in spell rows or declared in `_meta.sources`, never inferred from filenames or dependencies. No search of installed content, network, cache or adjacent files occurs.

- `matched-spell-parent` gives `matchedFile`, `matchedFileNumber` (selection order, starting at 1) and `matchedPath` (JSON Pointer in that file). This is an **identity check only**; disposition stays `unknown`. The six files above yield 24 unique matches and 185 remaining `unverified-copy` findings.
- `unverified-spell-source` means no file covered the requested source. `missing-spell-parent` means the source was supplied but the named spell was not found in the selection. Only the latter blocks the link.
- `ambiguous-spell-parent` counts every matching definition, including duplicate files, and shows the first two locations. `self-spell-parent` and `incomplete-spell-parent` flag self-links and missing identity fields on the spell or its `_copy`. All three block the link.

The reference files are not merged into the book or validated as brew. The reporter does not follow a parent’s own `_copy`, execute `_mod`, verify declared dependencies or change `schemaStatus`. Item masters, exports and approvals never use these files.

### Direct subclass parents

Pass `--subclass-reference` once per local file, `subclassReferencePaths` in Node or `subclassReferenceFiles` in the browser. These are independent of the spell selection and schema profile. For example, to check only the ranger and sorcerer definitions:

```sh
node packages/thelemar-content/cli.js homebrew/TravelersGuidetoThelemar.json \
  --subclass-reference data/class/class-ranger.json \
  --subclass-reference data/class/class-sorcerer.json
```

Select raw class or book JSON files with a `subclass` array. Every definition needs five nonblank strings: `name`, `shortName`, `source`, `className` and `classSource`. A class file with named, source-qualified `class` rows and a `classFeature` array can omit `subclass` (as in `class-sidekick.json`); it counts against the limits but supplies **zero** definitions or subclass sources. A malformed `subclass` property is never treated as absent.

The selection shares **24 files, 8 MiB, 200 root collections, 5,000 records and 160,000 fields**. Each file is still limited to 5 MiB, 100 collections, 5,000 records, 125,000 fields and nesting depth 50. All content counts, including metadata, unrelated collections and array elements. Invalid or excessive selections fail the inspection with no partial report. The inspector indexes identities and locations, not the books' rules.

Only `/subclass/<index>/_copy` is checked. The five fields come from the **target** even when the child has a different class or omits names. Comparison trims and lowercases each string. `summary.subclassReferenceFiles` lists basenames, definition counts and normalized sources from subclass rows and `_meta.sources` in selection order. Without this selection, subclass copies remain `unverified-copy`.

| Finding | Interpretation |
|---|---|
| `matched-subclass-parent` | Exactly one definition matches all five fields. `matchedFileNumber` (1-based), `matchedFile` and `matchedPath` locate it. Disposition stays `unknown`: identity does not prove inheritance or gameplay. |
| `unverified-subclass-source` | The selected files did not supply the requested **subclass** source. `unknown`, not evidence of a missing definition. |
| `missing-subclass-parent` | Source supplied, but neither name nor short name was found there. |
| `near-subclass-parent` | No exact match. At least one definition in the same source shares the name or short name. Compare `reference` with `examples[].identity` and `differingFields`. A different edition is never substituted. |
| `ambiguous-subclass-parent` | Multiple exact definitions, including repeated selections. No first-match preference. |
| `incomplete-subclass-parent` / `self-subclass-parent` | Incomplete target or a direct reference to the record's own five-field identity. |

The last four rows block the link, not the schema verdict. Ambiguous and near findings give `candidateCount` and at most two example locations (`fileNumber`, `file`, `path`), not a winner. No parent expansion, `_mod`, runtime hash lookup, source repair, export or installed content is involved.

At `eaa301412`, selecting all 15 files listed in `data/class/index.json` for TGTT yields 137 unique matches, one name difference and 29 links to eight sources not supplied. An additional local sample of eight public books gives 161 matches and six differences: one `name` (XPHB), four `classSource` (Tal'Dorei) and one `classSource` (Ar5). These are observations about these inputs, not runtime failures. With the six spell files as well, 24 spell parents match separately; 18 other copies and 38 dependency declarations remain unverified. The pinned book remains invalid with 112 schema findings. The six additional blocked links change the blocked record count from 572 to 578, not the schema results.

### Direct species, item and class parents

Select each kind independently. Repeat its CLI flag for additional files, or supply an array of paths in Node or a `FileList` in the browser. The browser option name is also the field in `summary` listing files, record counts and sources in selection order.

| Picker | Required array | CLI | Node | Browser |
|---|---|---|---|---|
| Species | `race` | `--race-reference` | `raceReferencePaths` | `raceReferenceFiles` |
| Item | `item` | `--item-reference` | `itemReferencePaths` | `itemReferenceFiles` |
| Class | `class` | `--class-reference` | `classReferencePaths` | `classReferenceFiles` |

```sh
node packages/thelemar-content/cli.js homebrew/TravelersGuidetoThelemar.json \
  --race-reference data/races.json --item-reference data/items.json \
  --class-reference /path/to/IllriggerRevised.json
```

Each kind has its **own** spell-sized allowance: 16 files sharing 5 MiB, 100 root arrays, 5,000 records and 125,000 fields, maximum depth 50 per file. All collections count, but only the requested array supplies definitions. Both `name` and `source` must be nonblank strings. A malformed or oversized selection stops the whole inspection. Omit a kind to keep its original checks.

Only direct `_copy` targets are compared, ignoring case and surrounding spaces. A `subrace`, `baseitem`, `subclass` or different edition cannot substitute. For items, only an external `unverified-copy` goes to the selected files. A local match, ambiguity, self-link, incomplete target or missing item from a source declared by the inspected book keeps its same-book verdict. Composition links still use the inspected book alone.

The [spell finding codes](#direct-spell-parents) use `race`, `item` or `class` in place of `spell`. For example, `matched-race-parent` gives the exact filename, 1-based file number and JSON Pointer, not approval. `unverified-class-source` means the source was not supplied. `missing-class-parent` means the source was supplied but the target was not. Ambiguity blocks the link and lists up to two candidate locations.

The example with the local `IllriggerRevised` sample identifies 15 species, two items and one class. These 18 matches leave 191 unchecked copies when run alone. With spell and subclass selections they account for the remaining 18 copies above. All 38 dependency declarations remain unverified; no references are installed, expanded or used for export.

## Reversible item pilot

`@thelemar/content` exports `createItemConverter` for a small **item slice**, not a TGTT book or a save. The target is stock **5etools 2.35.0** with the [pinned brew profile](#target-and-offline-operation) above. The [synthetic example](examples/road-token.json) includes an ordinary item, Road Token with an Iron focus, and a copy that appends one entry.

```js
import {readFileSync} from "node:fs";
import {createItemConverter} from "./packages/thelemar-content/index.js";

const converter = await createItemConverter({scenesPath: "/path/to/shared.json"});
const input = JSON.parse(readFileSync("packages/thelemar-content/examples/road-token.json", "utf8"));
const pack = converter.importItems(input); // save this as the editable master
const preview = converter.exportItems(pack);
console.table(preview.report.findings);

// For this example only, after reviewing the two omissions:
const approvedOmissions = preview.report.findings
    .filter(it => it.code === "approval-required" && ["/item/1/material", "/itemMaterial/0"].includes(it.path))
    .map(it => it.approval);
const result = converter.exportItems(pack, {approvedOmissions});
if (result.report.blocked) throw new Error(JSON.stringify(result.report.findings));
const {portable, companion} = result; // separate JSON files; only portable goes to 5etools
const restored = converter.restoreItems(portable, companion);
```

**What is editable.** `importItems` copies parsed JSON without mutating the input. It accepts `_meta`, a nonempty `item` list and optionally nonempty `itemMaterial` and `combatMethod` lists. Other roots fail rather than being discarded. A format-1 `thelemar.item-pack` keeps `_meta` (including edition, source revisions and named external dependencies), the target, and original input format and canonical SHA-256 in `provenance`. Importing creates fresh IDs; keep them through edits. Each item has one `base` and, if needed, one `native` composition. Native definitions have their own IDs under `pack.native`. No second copy of the book is stored. The pack can retain invalid drafts: unrecognized fields, `_versions`, structured entries, inline tags and `_copy._mod` remain as authored, never expanded or executed here.

**What can leave.** `exportItems` uses the existing reporter on the reconstructed source for composition and links, and separately on the complete portable candidate for `schemaStatus`. Missing pins, target rejections (including item `_versions`), unresolved or ambiguous links, and unapproved omissions return **only** `{report}`. A valid structure can still be blocked. `report.dependencies` names the referenced kind, source and name, with stable endpoint IDs when matched. Only unique same-slice material references and direct item copies are supported. Copies require `_meta.internalCopies: ["item"]`; the only supported modification is `appendArr` on `entries`. External dependencies, includes and structured links such as `baseItem` and `attachedSpells` are not resolved. Inline tags are preserved, not checked for working links.

The pilot also blocks `reprintedAs` links, even when the UID is schema-valid: it cannot verify the reprinted item.

`report.fields` uses original JSON Pointers and stable IDs. `exact` means unchanged data, not equivalent rules. `preserved-outside` means the companion holds some or all of that field. `blocked` needs intervention; see `report.findings` for the reason and remedy. `unverified` is not proof of exportability. Only a simple material assignment and its name/source definition can be omitted with explicit approval bound to the **entire current master** (including its target) and row ID. Discard previous approvals after any edit; even extra stale tokens block the pair. **Iron focus rules do not run on the portable Road Token.** No bonuses are baked in. Combat methods, mechanical material fields, upgrades, sockets and resonances have no pilot mapping, not even a text fallback. No approval overrides those blockers.

**Returning from another editor.** A format-1 `thelemar.item-companion` contains native details, provenance, IDs, qualified identities and comparison digests, not the standard bases or metadata. `restoreItems` matches by source and name plus the entire base digest, never by position. Object key order and portable item order may change; nested array order matters. It restores master order and verifies the reconstructed pack digest. These are change detectors, not signatures. A changed base, edited metadata, missing/extra records, duplicate identity, missing companion or unfamiliar format/target throws instead of returning a partial pack. Compare edits against the saved master and re-export. With only `portable`, `importItems` starts a **new** base-only pack; it cannot recover the previous IDs or material. Malformed envelopes or duplicate ownership also throw.

```sh
THELEMAR_SCENES_SCHEMA=/path/to/shared.json npm run test:unit -- --runInBand --runTestsByPath packages/thelemar-content/test/items.test.js packages/thelemar-content/test/compatibility.test.js
```

Without that file the successful export/restore tests skip; the offline blocker checks still run. The independent site check is **not** a Jest or schema result. For this pilot, an unmodified local archive of upstream `v2.35.0` (`302acbe2a868b830f9f2d827048bc16ec40d437d`) was opened in a fresh Chromium profile. Only the serialized `portable` was passed to `BrewUtil2.pAddBrewsFromFiles([{name: "demo.json", json: portable}])` on `items.html`. After reload, the stock item links displayed Road Token without Iron, Brass Token with its formatted text and die, and Bright Token with the inherited text and exactly one extra mark. Remote source-index requests were blocked and the stock loader logged its offline network errors. This checks local import and display for that example, not online dependencies, legality of the focus assignment, gameplay automation or any other release.

## Format 2 native master

`openItems` accepts parsed JSON. Ordinary input still imports to format 1; a native master reopens as a detached copy with the same IDs. A mixed book, unknown version, malformed envelope or invalid format-2 link throws, never returning a partial master. Keep the original. **Only `convertToV2` creates format 2**, on a copy. There is no downgrade or format-2 companion.

```js
// Continue with the converter and Road Token input above.
const original = converter.openItems(input);
const master = converter.convertToV2(original);
const draft = structuredClone(master);
const ref = {name: "Waypost Echo", source: "DemoSample"};
draft.native.draconicResonance = [{
    id: converter.newId(),
    value: {...ref, kind: "safety", domain: "Wayfinding", entries: ["Repeat the last direction."]},
}];
draft.item[1].native.material.resonance = ref;
const edited = converter.editItems(master, draft);
const {report} = converter.exportItems(edited); // report only, never a portable pair
```

- The closed envelope in `item-format.js` adds `packId`, `rulesVersion` (`thelemar.item-material/1`) and `dependencies`. `formatVersion` governs the file, `converterVersion` identifies the reporting software, and `target` names the independent stock profile. The source revision and edition stay in `_meta` as supplied. Conversion preserves provenance, row IDs and raw values; it never expands tags, `_copy._mod` or `_versions`.
- An address is **pack ID + collection + row ID**, not a display name or index. Row IDs are unique across collections within a master. `_meta.sources[].json` is unique ignoring case and surrounding spaces. Each row names one exact declaration; qualified names are unique per collection ignoring case and surrounding spaces. Links are local `{from, kind, to}` pins: item to item (`_copy`), `itemMaterial`, or `draconicResonance`. The authored name/source references remain in their original fields. Opening re-resolves each and compares the complete set of pins independent of order. Missing, duplicate, stale, self-referencing or cyclic links fail. This detects mistakes, not deliberate edits of both the data and the pins.
- Edit a full copy, not a lossy projection. Add rows with fresh IDs. Preserve existing IDs, provenance and pins; update all incoming references when renaming. Clear a reference in a separate edit before redirecting it. `editItems` checks the old master and the new endpoints, then derives the new pins. This editing surface does not delete existing records. Composition follows the repository schema; resonance definitions are closed, with nonblank name/source/domain, `fear` or `safety`, and one or more plain string entries. Treat unknown base and material fields, combat methods, upgrades and sockets as opaque, read-only data. They are not new resolvable collections. Keep external item copies and incomplete drafts in format 1 until their local references can be verified.
- `structureStatus` concerns native shape and identities, `dependencyStatus` the checked links and declared dependencies, `schemaStatus` the projected ordinary brew, `displayStatus` actual target display, and `gameplayStatus` the separate slot check. The synthetic Iron has **no resonance slot**: Echo resolves but appears in `gameplayFindings` as illegal. Even a slot declaration cannot prove full legality or gameplay execution. Format-2 paths point into the master; format-1 paths still describe the source book. Format 2 always returns **only `{report}`**, even for bare items with valid projected brew.

## Composition inputs and limits

At `49ec65ab3`, `homebrew/TravelersGuidetoThelemar.json` contains 42 items (none assigns composition), 72 materials (four declare `draconicResonanceSlot`), 58 `itemUpgrade` definitions and 18 `draconicResonance` definitions. Names and sources are unique within each of these collections. This is an inventory, **not** a supported whole-book import.

- The 39 gemstones use `GS:C`/`GS:UC`/`GS:R`/`GS:VR`/`GS:L` (4/11/11/9/4). The other 19 upgrades use `AU`. There are no weapon upgrades in that file. All 58 carry prerequisites in prose; two have nested entries. A type match alone cannot establish those prerequisites or effects. All 18 resonances (nine fear, nine safety) have `page`, outside format 2's closed resonance shape.
- [Beacon Blade](examples/beacon-blade.json) is a synthetic item slice, not an extract. It has two weapon upgrades, a gemstone, a material with a resonance slot and a local copy. The other source's Clear Sight has a different bonus. Harbor Lining is armor-only; Wishful Edge is prose, not a damage rule. The fixture distinguishes a resolved identity from host eligibility and from supported mechanics.
- [`item-composition.json`](../../schema/site/item-composition.json) owns assignments: references contain only name and source. Material also permits role, positive integer quantity and resonance. Omit unused arrays; multiple distinct upgrades and at most one gem are allowed. Both arrays target `itemUpgrade`. Format 1 and 2 retain the references but cannot carry those definitions or verify those endpoints.

## Format 3 composition master

**Convert a copy explicitly.** `convertToV3` accepts a checked format-1 or format-2 master, or a raw slice with `_meta`, nonempty `item`, and optionally `itemMaterial`, `itemUpgrade`, `draconicResonance` and `combatMethod`. `openItems` and `importItems` do not guess that a slice should be converted. Do not pass a mixed book, companion or character save. Unsupported roots fail even if empty.

```js
const slice = JSON.parse(readFileSync("packages/thelemar-content/examples/beacon-blade.json", "utf8"));
const master3 = converter.convertToV3(slice);
const draft3 = structuredClone(master3);
draft3.native.itemUpgrade[0].value.name = "Clearer Sight";
draft3.item[0].native.appliedUpgrades.reverse();
const edited3 = converter.editItems(master3, draft3);
const reopened3 = converter.openItems(JSON.parse(JSON.stringify(edited3)));
const result3 = converter.exportItems(reopened3); // {report} only, never a portable pair
console.table(result3.report.dependencies);
```

For a file with references but missing definitions, use `convertToV3(input, {definitions: {itemUpgrade: [upgrade, gem]}, sources: [extraSource]})`. Both options are optional. `definitions` accepts raw, nonempty arrays of `itemUpgrade`, `itemMaterial` and/or `draconicResonance`. `sources` appends new `_meta.sources` declarations on the copy; omit declarations already present. This does not fetch or install a catalog. A broken format-2 pin must be corrected in the original before conversion, not filled in by guessing a new target.

- **Identity.** Each conversion assigns a fresh `packId`. Existing row IDs, order, `_meta` including edition and source revisions, target and provenance survive. For raw input the provenance hash covers the original slice, not separately supplied additions. `formatVersion: 3`, `rulesVersion: "thelemar.item-composition/1"`, the report's package `converterVersion` and the stock `target` are independent. The master stores authored bases and definitions, not projected items. Tags, `_copy._mod`, `_versions`, structured entries, page and opaque fields are retained without expansion.
- **Definitions.** `native.itemUpgrade` holds `{id, value}` rows for both upgrades and gems. Supply a name, declared source and nonempty `upgradeType` array: `WU` or `AU` (optionally suffixed, e.g. `WU:1`), or `GS:<tier>`, never both an ordinary upgrade and a gem. `gemName` is not the identity. Resonances still require name, source, domain, `fear`/`safety` and entries. Component assignments contain references only. Reusable charge limits, material degradation rules and authored effects are not character balances, paid costs, degradation stacks, runtime effects or projection caches; the latter do not belong in this file.
- **Links.** Pins are `{from, kind, role, to}`: source item ID, target collection, relationship and target ID. The roles are `copy` → `item`, `material` → `itemMaterial`, `resonance` → `draconicResonance`, and `upgrade` / `gemstone` → `itemUpgrade`. Several distinct upgrade IDs may belong to one item. The report adds `path` and `reference`; paths track the current order and are never IDs. Resolve by trimmed case-insensitive name **and** source, with no fallback. Opening and export check every pin as an unordered set, rejecting duplicates, cycles, missing and stale endpoints. As in format 2, pins are consistency checks, not signatures on externally edited files.
- **Edits.** Pass the complete draft, including the old pins. Add rows with `newId()` and use lean references in `item[i].native`; do not write the pins yourself. `editItems` updates incoming references to renamed IDs without changing prose or namesakes. Remove assignments by omitting empty fields, not by deleting definitions. Clear and apply before replacing a target in the same role or reusing an old identity. A thrown error leaves both inputs untouched. Keep the original and save successful copies separately.
- **Limits.** A resolved link is not a gameplay verdict. A gem in the upgrade array (or vice versa) is a structural error. Known incompatible host types and a missing resonance slot are separate `gameplayFindings`; no finding means **unverified**, not legal. No prerequisite inference, inherited stat calculation, projection or effect execution occurs. Stock preview reports the ordinary base's schema status separately from blocked native fields, even with all local pins supplied. Only the original format-1 route can produce a portable file and companion.

## Browser adapter

Load the single generated ESM **only in the editor**, over HTTPS or localhost (Web Crypto). The Node methods above remain synchronous after their async factory. In the browser, `newId()` and `jsonBlob(value)` are synchronous; await the other operations.

```js
import {createBrowserItemConverter, readJsonFile, jsonBlob} from "./js/itempack/itempack-engine.js";

const c = await createBrowserItemConverter();
const master = await c.openItems(await readJsonFile(selectedFile));
const {report} = await c.exportItems(master);
const download = jsonBlob(master); // Blob only; let the author initiate the download
```

No local target schemas are assumed. **Unverified means native work only**: missing or wrong pins cannot produce a portable file or companion, even with approvals. The report still lists the fields, composition errors, dependency problems and unsupported mechanics. To opt in locally, supply `createBrowserItemConverter({brewFiles, scenesFile})`, where `brewFiles` is the `FileList` from a directory input (`webkitdirectory`) selecting the installed `node_modules/5etools-utils/schema/brew` **itself** with subfolders intact, and `scenesFile` is the separate pinned `File` described above. Only exact byte sets are compiled. The upstream URL in `target` is an identifier, never fetched. Avoid using a master, companion or book as a schema file. Loading the full verified profile compiles Ajv locally and can take several seconds. The adapter does not read browser storage, upload, render, execute items or activate content.

`composition.js` owns field extraction for both the package and `test/util-item-composition-schema.js`. `item-format.js`, `native-items.js`, `items.js` and `reporter.js` share the format, resolution and report logic. `index.js` and `brew-profile.js` own Node file reads, UUIDs and synchronous SHA-256; `browser.js` uses File/Blob and Web Crypto on detached snapshots. The pinned validator uses the same `UtilAjv` configuration in both. Rebuild after source, schema or dependency changes from the repository root:

```sh
node packages/thelemar-content/build-browser.mjs
node packages/thelemar-content/build-browser.mjs --check
npm run test:item-composition
THELEMAR_SCENES_SCHEMA=/path/to/shared.json npm run test:unit -- --runInBand packages/thelemar-content/test
THELEMAR_SCENES_SCHEMA=/path/to/shared.json node packages/thelemar-content/test/browser-smoke.mjs
```

The esbuild input check allows the package, repository composition schema and reviewed validator libraries (not external content schemas or books). Notices are embedded in the generated module. Local availability does **not** establish redistribution rights for schema inputs. The last command needs installed Playwright Chromium and WebKit. It routes only a disposable local fixture and the emitted module, compares complete TGTT reports to CLI output with and without the scenes pin, checks the bundled species, item, spell and subclass inputs and exercises input failures. Append `--class-reference /path/to/IllriggerRevised.json` for the class check. Separately, to repeat the extended subclass sample, append `--subclass-reference /path/to/book.json` for each of the eight local public books (Ar1, Ar2, Ar5, Ar8, Arcadia9, Ar20, IllriggerRevised and TalDoreiCampaignSettingReborn). The smoke test reports which samples were supplied. It also checks item converter parity including canonical SHA-256, a changed scene pin, an edit during hashing and a format-3 rename/reorder with a redirected endpoint control. It does not test the workspace UI or the stock site.
