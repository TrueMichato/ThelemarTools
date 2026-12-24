# Whole-book compatibility report

This private Node 24 package reads **one complete JSON book**. It inventories the original fields and checks the unmodified document against a specific 5etools **brew** schema. It does not convert content, contact a server, write files, or tell you whether a site can load the book or automate its rules.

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

- `schemaStatus` is `valid`, `invalid` or `unverified` **for the whole brew structure only**. `target` records the expected pins. `caveats` travel with the report.
- `summary` separates record counts from diagnostic counts. `brewDiagnosticsByPath` groups numeric pointer segments as `*`. Alternative-schema errors at a path are grouped, not independent loss estimates.
- `entities` is keyed by JSON Pointer. Each record includes its available identity context, including class, subclass and level where authored, plus `copyOf` when applicable. `fields` lists nested pointers, even under rejected collections. Pointers identify locations in this input, **not** durable IDs for rejoining edited files.
- `findings` give the owning `entity` pointer (`""` for the book), field `path`, `target`, `code`, `disposition`, `reason` and `remedy`. `blocked` means do not send that structure or link as-is. `unknown` means no fidelity claim, including for fields without diagnostics. A failed schema alternative does not by itself prove a field is forbidden in every alternative.
- Native composition is checked separately with `getItemComposition` and `schema/site/item-composition.json`, **without stripping it from brew validation**. Material, resonance, upgrade, gemstone and item/baseitem `_copy` links require a unique case-insensitive name and source in the corresponding collection. `matched-reference` proves only that identity match. Missing or ambiguous component links block; external copy bases, non-item copies and declared book dependencies remain unverified. No tag resolution, inheritance expansion, effect mapping or conversion is performed.

At source revision `99f79ca765d8cb2d9ceec805a5987e7b08c90c51`, TGTT has 1,601 records. The closed root excludes `combatMethod` (321), `itemMaterial` (72), `itemUpgrade` (58), `draconicResonance` (18) and `divineFavor` (4): **473 records to classify, not 473 losses**. The pinned whole document is invalid independently of those collections: see `/_meta/itemUpgradeTypes`, `/_meta/sources/0/json` (`TGTT` fails the minimum-length and legacy alternatives), 15 `/item/*/variantComponent` paths, and `/race/1/traitTags/0`.

Run the focused tests offline with `npm run test:unit -- --runInBand packages/thelemar-content/test/compatibility.test.js`. Set `THELEMAR_SCENES_SCHEMA=/path/to/shared.json` for the pinned run, including the ordinary item and positive/negative scene controls. This variable is **test-only**; the CLI requires `--scenes`.
