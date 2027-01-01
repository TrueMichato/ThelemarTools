# The Crafting Data Generator

`node/generate-crafting-data.js` writes two committed files from one extraction:

- `data/crafting.json` — the full catalog for `crafting.html` and on-demand Sheet crafting.
- `data/generated/gendata-item-materials.json` — only the final `itemMaterial` and
  `draconicResonance` arrays, in the same order, for Character Sheet startup.

Regenerate and deploy them together. The `gendata-` prefix keeps the projection out of
generic data walks. `CraftingDataFreshness.test.js` checks exact projection contents and
both files' bytes rather than relying on an upstream schema. Workbox revisions cover both
paths; a site-wide offline install can precache the full file independently of Sheet requests.

The catalog contains typed links understood by the matching renderer. When changing the
standalone asset revision, update both hand-written shells (`crafting.html` and
`charactersheet.html`), including `data-crafting-query` on `js/utils.js`. The page,
hover loader and on-demand Sheet reader use `DataUtil.craftingMaterial.getDataUrl()`.
`DataUtil.itemMaterial.getProjectionUrl()` uses the same revision for the startup
projection. Generated pages with `_isItemBuilder` (Items, Makebrew and DM Screen)
also request the matching catalog and material rules. The worker only maps its own
revision to the precached files.

## Running it

```sh
npm run gen:crafting              # also populates missing .cache/crafting/ inputs
npm run gen:crafting -- --offline # repeat using only cached and local books
npm run gen                       # everything, including crafting
```

Flags:

| Flag | Effect |
|---|---|
| `--refresh` | Re-download the upstream homebrew books, ignoring the cache |
| `--offline` | Never hit the network; fail if a book is not cached |

Set `CRAFTING_VERBOSE=1` to print the full diagnostic lists (unresolved creatures, unresolved
ingredients, untagged entities, skipped rows) instead of just their counts.

## Source books

Remote books are resolved from the URLs already listed in `homebrew/index.json`, so the generated
data always matches what the running site actually imports. Downloads are cached in a gitignored
`.cache/crafting/`. `homebrew/complete_crafter.json` is read from the repo.

| Key | Source | Origin |
|---|---|---|
| `hamundI` | `HHHVI` | remote |
| `hamundII` | `HHHVII` | remote |
| `hamundIII` | `HHHVIII` | remote |
| `herbalism` | `HHbH` | remote |
| `arcadia8` | `Ar8` | remote |
| `arcadia11` | `Arcadia11` | remote |
| `completeCrafter` | `COMCRAF` | `homebrew/complete_crafter.json` |
| `thelemar` | `TGTT` | `homebrew/TravelersGuidetoThelemar.json` |

The generator **fails loudly** if a book cannot be fetched or if its `_meta.sources` no longer
contains the expected source code — that is the signal that an upstream shape change needs
attention rather than silent data loss.

Embedded statblock references use the committed `type`, `tag`, `source`, `name` key order.
Upstream property ordering therefore cannot create a byte-only freshness mismatch.

### References in the generated catalog

The catalog keeps each book's source ID. After extraction, a source-qualified variant rule or
skill with a matching projection links to `{@craftingRule Name|source|display}` on `crafting.html`.
The skill prefix belongs to the destination, not the visible link. Hovers check the bundled
catalog before trying optional books, even if an earlier lookup already missed that source.
Ordinary `{@variantrule}` and `{@skill}` references outside the catalog are unchanged.

Item links can use `{@craftingMaterial}` for converted spell components and food ingredients,
or `{@craftingRecipe}` for matching item UIDs whose entries are retained. A harvest-table row
with the same name is not an item. Links to unbundled equipment, tables, spells, creatures
and other entities still require their original books; a site-only check reports those links.

## Pipeline

```
load books ─┬─ extract-hamund-materials     ─┐
            ├─ extract-herbs-and-ingredients │
            ├─ extract-variant-components    ├─→ craftingMaterial
            ├─ extract-complete-crafter      ─┘
            │
            ├─ extract-recipes               ─→ craftingRecipe
            ├─ extract-rules                 ─→ craftingRule
            └─ extract-item-materials        ─→ itemMaterial, draconicResonance
                        │
                        ├─ dedupe by name|source
                        ├─ backfill crafter from the Hamund craft index
                        ├─ buildCraftingGraph   (material ↔ recipe, both directions)
                        ├─ markDuplicates       (alsoIn)
                        └─ applyFallbackTags    (needs the graph)
```

### Module responsibilities

| Module | Responsibility |
|---|---|
| `crafting-sources.js` | Locate, download, cache, and shape-check the source books |
| `crafting-utils.js` | Value/weight/DC/quantity/ingredient parsing; tag extraction; name joining |
| `crafting-effect-tags.js` | The effect-tag taxonomy, pattern matching, and fallback tagging |
| `resolve-creatures.js` | Match handbook creature names against the bestiary |
| `extract-hamund-materials.js` | The ~493 `DC / Item / Description / Value / Weight / Crafting` tables |
| `extract-herbs-and-ingredients.js` | Herbalism herbs and Arcadia 11 base ingredients |
| `extract-variant-components.js` | Arcadia 8 spell components (reads the already-converted file) |
| `extract-complete-crafter.js` | Named materials + the "Parts by Creature" tables |
| `extract-recipes.js` | Hamund craftables, Arcadia dishes, Complete Crafter items; preserves each output's existing item type for downstream taxonomy |
| `extract-rules.js` | Crafting-relevant `variantrule` / `skill` / `itemProperty` entries |
| `extract-item-materials.js` | The 128 Thelemar `itemMaterial` entities — a **pass-through**, since they are authored already-structured in the TGTT brew. See [05-item-materials.md](05-item-materials.md) |
| `build-graph.js` | Material ↔ recipe linking and duplicate marking |

## How the tricky bits work

### Identifying harvest tables

A Hamund table is a harvest table when its `colLabels` are exactly
`["DC", "Item", "Description", "Value", "Weight", "Crafting"]`, and its `name` is the creature.
Trinket tables (`"<Creature> Trinket Table"`) and rules tables have different columns and are
skipped.

### The `[Type]` placeholder

The handbooks write age-graded dragon materials as `"[Type] Dragon Tooth"` inside a table named
`"Adult Dragon"`. Left alone, all four age bands collapse onto one `name|source`. The extractor
resolves the placeholder against the table's creature —
`joinCreatureAndMaterialName("Adult Dragon", "Dragon Tooth")` → `"Adult Dragon Tooth"` — which
keeps them distinct *and* makes them match the ingredient references that name them that way.

### Creature-name resolution

`resolve-creatures.js` generates candidate spellings before giving up:

| Handbook spelling | Bestiary spelling |
|---|---|
| `Brass Dragon (Adult)` | `Adult Brass Dragon` |
| `Naga, Bone` | `Bone Naga` |
| `Succubus/Incubus` | `Succubus` |
| `Drow Favoured Consort` | `Drow Favored Consort` |
| `Galeb-Duhr` | `Galeb Duhr` |
| `Ancient Dracolich` | `Dracolich` (age qualifier dropped as a last resort) |

Genuine one-offs (`Hooked Horror` → `Hook Horror`) live in a small `NAME_ALIASES` table. Names
that describe a *category* rather than a stat block (`Dragon (any)`, `Mephit`, `Lycanthropes`) are
recognised as generic and reported separately from real misses.

The resolver's best candidate is not necessarily a safe link. The generated *Parts by
Creature* table corrects only exact cells with a single matching MM identity, separately
from harvest metadata. Do not pick an age, variant or different printing to make a
category link pass `LinkCheck`.

### Ingredient matching

Ingredient text and material names rarely agree, so `build-graph.js` indexes each material under
several keys: its exact name, its name with any parenthetical stripped
(`"Salamander Scale (large pouch)"` → `salamander scale`), a creature-prefixed form
(`"Hide"` on `"Bone Devil"` → `bone devil hide`), and singular/plural variants.

Ingredient strings themselves handle `×N`, `×N <unit>`, fractional `×1/3`, comma/semicolon lists,
and `A or B or C` alternative sets.

## Reading the report

```
craftingMaterial  1875
craftingRecipe    456
craftingRule      54
itemMaterial      128
draconicResonance 18

Effect-tag coverage  2329/2331 (99.9%)
Materials linked to a craftable  642
Recipes with ingredients         444
External craft targets (DMG/etc) 206

13 unresolved creature name(s)
63 unresolved ingredient reference(s)
2 entit(ies) with no effect tags
```

Expected residue:

- **Unresolved creatures** are MCDM creatures from *Strongholds &amp; Followers* / *Kingdoms &amp;
  Warfare*, which are not in the local bestiary. They keep their raw name and simply get no
  type/CR filter.
- **Unresolved ingredients** are mostly source typos (`"Barded Hide"` for *Barbed Devil Hide*) or
  references to materials in books we do not model.

A large jump in either number after an upstream brew update means a shape change worth
investigating.
