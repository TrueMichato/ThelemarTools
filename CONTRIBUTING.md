# Contributing to ThelemarTools

The [standalone site](https://truemichato.github.io/ThelemarTools/) is maintained on [`character-sheet-wip`](https://github.com/TrueMichato/ThelemarTools/tree/character-sheet-wip), not `main` or the upstream 5etools repository. Start with the [local setup and tool guides](README.md#run-a-local-copy) and [product brief](PRODUCT.md). The private Campaign Hub is separate. Local play must not depend on an account or a running Hub.

## Changes and feedback

GitHub Issues and Discussions are disabled, and there is no public ThelemarTools support or feature-request channel. Do not send fork-specific reports to upstream maintainers.

For a code or documentation change, branch from `character-sheet-wip` and target that branch in **TrueMichato/ThelemarTools** for review. Keep the change focused. Describe the steps to reproduce the old behavior, the new result and the checks you ran. Use fictional examples, not real players' saves or campaign data.

- Preserve existing URLs, deep links, save keys, import formats and source identifiers. Keep Thelemar-specific rules distinct from the base rules.
- Change generator inputs, not just their outputs. For the homepage these are [the page config](node/generate-pages/generate-pages-page-generator-config.js) and [the index template](node/generate-pages/template/page/template-page-index.hbs). `npm run gen:pages` writes **all** generated pages; review the diff and include only intended outputs.
- Run the relevant tests, for example `npm run test:unit -- --runInBand test/jest/HomepageCharacterSheetTile.test.js`. For UI changes check keyboard access, day/night modes and narrow and wide screens. Update the affected guide.

## Homebrew and attribution

Thelemar homebrew is part of this product. See the [Thelemar guide](docs/charactersheet/13-tgtt-thelemar-homebrew.md) and [homebrew index](homebrew/index.json). Identify the source and edition, respect existing optional-rule settings, and check what happens without the pack. For upstream-only changes, follow the [upstream project's own guidance](https://github.com/5etools-mirror-3/5etools-src/blob/main/CONTRIBUTING.md).

Preserve the [MIT notice](LICENSE.md) and [third-party credits and trademark notice](README.md#credits-and-licenses). Only contribute content you have permission to distribute, including in generated files.

## Git Hooks

This fork installs pre-commit and pre-push git hooks via Husky to keep regressions out of the character sheet, DM Screen, and TGTT/Thelemar homebrew surfaces. The hooks are wired up automatically by `npm install`. See [`docs/contributing/git-hooks.md`](docs/contributing/git-hooks.md) for what each hook runs, how to opt into Playwright E2E (`RUN_E2E=1 git push`), and how to bypass when necessary.

---

## Developer Notes

### Data Sources and Versioning

For the inherited reference data, follow the rules as written for the identified source. Preserve edition distinctions and older identifiers used by saved characters. The conventions below describe this reference layer, not an exclusion of homebrew from ThelemarTools.

The primary source for an entity should be that under which it was first released. Exceptions to this rule include:
- The entity was originally released in a "partial" or "pre-release" form. For example, races from WGE were later re-released in ERLW.
- The entity was originally released in a published adventure, but was later re-printed in a generic supplement. For example, the demon lords in OotA were re-printed in MTF, or the Haunted One background in CoS was re-printed in VRGR.

#### Page-Specific Notes

*Languages page.* As there is no well-defined RAW format for language data, the languages page collects together information from several disjoint places. A priority list of sources to be considered is:
- The "Languages" section on PHB p123
- official sources, in order of:
    - PHB > (DMG) > MM
    - Other "official" (i.e. published) products in release-date order
    - "Unofficial" products (i.e. Unearthed Arcana; Plane Shift) in release-date order

Within this ordering, the following prioritisation should be made:
- text that directly refers to or describes a language, in order of first appearance in the product (i.e. if a language is mentioned on page 2 and 10 of a book, the entry on page 2 should be taken as the primary source)
- text that is given for player use (e.g. the "Druidic" feature of the Druid class) (the text of which may have to be adapted to fit a reference format; i.e. changing "You can understand..." to "A speaker of X language can understand...).

*Bestiary.* "Subrace"-style creature-type tags should generally be hidden. For example, an NPC which is a "drow **assassin**" should be type "Humanoid (Elf)", and not type "Humanoid (Drow Elf)". This is consistent with how statblocks are most commonly presented across all sources.

Examples include:

- Drow Elite Warrior (MM, p128; '14 rules)
- Drow Elite Warrior of Lolth (FRAiF, p260; '24 rules)

Exceptions include:

- NPCs from old adventures;
  - Dralmorrer Borngray (HotDQ, p90; '14 rules) -- typed as "Humanoid (High-Elf)" (not the additional inclusion of a non-standard "-")
  - Drannin Splithelm (PotA, p209; '14 rules) -- typed as "Humanoid (Shield Dwarf)"
  - For-player-usage NPCs from SKT's "Special NPCs" appendix (SKT, p247-256; '14 rules)
  - "Adventuring Rivals" from CRCotN (CRCotN, p188-p194; '14 rules)

### Target JavaScript Version

Any language feature which is available in both main-line Chrome and main-line Firefox, and has been available for at least six months, may be used.

### Style Guidelines

#### Code

- Use tabs over spaces.

#### CSS

- The [BEM](http://getbem.com/) ("Block Element Modifier") naming strategy should be used where possible.

#### Data/Text

- Format JSON to match the default output of JavaScript's `JSON.stringify` (using tabs for indentation), i.e. one line per bracket and one line per value. JSON files programmatically generated from other JSON files (i.e. those stored in `data/generated`) should be minified, however.

- When "tagging" references in data (e.g. `{@creature goblin}`), the following rules apply:
    - Only tag references which are _intended as references_. For example, the Wizard class in `You gain one cantrip of your choice from the wizard spell list` should be tagged, whereas the Wizard class in `Together, a group of seven powerful wizards sought to contain the demon` should not be tagged. One is a reference to the mechanical class, one is merely the casual usage of the word "wizard."
    - In a similar vein, never tag anything within a `quote`-type block. Even if the quote directly refers to a specific creature, we can assume the quote is from a universe/perspective in which (for example) stat blocks don't exist, and therefore the tag should be omitted to maintain the flavor of the quote.
    - Within data from a source, avoid referencing content from a source printed after the publication of that source. For example, MTF content might reference SCAG deities, but SCAG deities should refrain from referencing MTF content.

- When referring to an entity via "UID" (usually a sequence of strings joined with "|"s), the following casing convention is expected:
  - As part of a `{@tag ...}` in a renderable entry:
    - Display names are cased according to the needs of the text (i.e., match the original document). For example: `{@spell Fireball|PHB|This is fireball display text, with Mixed Casing.}`.
    - Names are title-cased if a display name is also used, or if a display name is not used, are cased according to the needs of the text. For example: `The goblin casts {@spell fireball|PHB}`.
    - Source identifiers are cased to match their definition. For example: `{@spell Fireball|PHB}`; `{@spell Iceball|MyHomebrewSource}`.
  - As a freestanding UID in data: all-lowercase. For example: `{"additionalSpells": [{"innate": {"3": [ "fireball|phb" ]}}]}`; `{"startingEquipment": [{"a": [ "dagger|phb" ]}]}`

### Inclusion of `_copy` Entities

Only entities which are meaningfully different in crunch, or have unique art, should be included as `_copy`s.

For example, for creatures (`"monster"`):

Insufficient in isolation (though should be applied if the `_copy` is to be created):

- Size
- Creature type
- Alignment
- Hit points

Sufficient in isolation:

- Gaining/losing traits; actions
- Gaining/losing spellcasting
- Changes to damage types
- Immunities, resistances, etc.
- Unique, official, art/token
- etc.

### JSON Cleaning

#### Trailing commas

To remove trailing commas in JSON:

Find: `(.*?)(,)(:?\s*]|\s*})`

Replace: `$1$3`

#### Character replacement

- `’` should be replaced with `'`
- `“` and `”` should be replaced with `"`
- `—` (em dash) should be replaced with `\u2014` (Unicode for em dash)
- `–` should be replaced with `\u2013` (Unicode for en dash)
- `−` should be replaced with `\u2212` (Unicode for minus sign)
- `•` should not be used unless the JSON in question is not yet covered by the entryRenderer, i.e. should be encoded as a list
- the only Unicode escape sequences allowed are `\u2014`, `\u2013`, and `\u2212`; all other characters (unless noted above) should be stored as-is

#### Convention for dashes

- `-` (hyphen) should **only** be used to hyphenate words, e.g. `60-foot` and `18th-level`
- `\u2014` should be used for parenthetical dash pairs, or for marking empty table rows.
- `\u2013` should be used for joining numerical ranges, e.g. `1-5` should become `1\u20135`.
- `\u2212` should be used for unary minus signs, in the case of penalties. For example, `"You have a -5 penalty to..."` should become `"You have a \u22125 penalty to..."`.
- any whitespace on any side of a `\u2014` should be removed

#### Convention for measurement

- Adjectives: a hyphen and the full name of the unit of measure should be used, e.g. dragon exhales acid in a `60-foot line`
- Nouns: a space and the short name of the unit of measure (including the trailing period) should be used, e.g. `blindsight 60 ft.`, `darkvision 120 ft.`
- Time: a slash, `/`, with no spaces on either side followed by the capitalised unit of time, e.g. `2/Turn`, `3/Day`

#### Convention for Dice

Dice should be written as `[X]dY[ <+|-|×> Z]`, i.e. with a space between dice and operator, and a space between operator and modifier. Some examples of acceptable formatting are: `d6`, `2d6`, or `2d6 + 1`.

#### Convention for Item Names

Item names should be title-case, with the exception of units in parentheses, which should be sentence-case. Items whose volume or amount is specified by container (e.g. `(vial)`) treat the container as a unit.

### Mouse/Keyboard Events

Avoid binding ALT-modified events, as these are not available under macOS or various Linux flavors. Binding SHIFT-/CTRL-modified events is preferred. SHIFT is used for primary and/or "positive" modifiers, and CTRL is used for secondary and/or "negative" modifiers.

### Dev Server

Do `npm run serve:dev` to launch a local dev server that serves the project files on [`http://localhost:5050/index.html`](http://localhost:5050/index.html).

### Versions

Inherited 5etools version numbers are not standalone release identifiers. Do not bump versions or push upstream tags as part of a contribution. Use the [product branch history](https://github.com/TrueMichato/ThelemarTools/commits/character-sheet-wip/) to identify the revision you worked on.

### Service Worker

The service worker--which adds a client-side network caching layer, improving performance and allowing offline use--is not committed to the repository, and so must (optionally) be built locally. This can be done using either:

- `npm run build:sw`, to build a development version which outputs useful log messages
- `npm run build:sw:prod`, to build a production version

Both versions handle caching for the same files, which is an index of your local files on disk.

Note that building the service worker is optional.

Note that while using the service worker, some files are served cache-first (see the comments in the service worker files for more information). Care should be taken to either disable or work around the service worker when developing locally, as local changes may not otherwise be visible when refreshing a page.

### Images

Images are generally stored as `.webp` at 85% quality. Token images, and a handful of other small images (for example, UI elements), are stored as lossless `.webp`.
