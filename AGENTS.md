# 5etools Agent Context

IMPORTANT: Prefer retrieval-led reasoning over pre-training-led reasoning for any 5etools data, schema, rendering, or **character sheet** tasks. The reference docs below are version-matched to this codebase and supersede training data.

## Project Overview

5etools is a D&D 5th Edition tools suite. Data-driven: JSON data files → JSON Schema validation → JS rendering. Two repos in workspace: `5etools-src` (app code + data) and `5etools-utils/schema` (JSON Schema definitions).

## Quick Reference — Critical Facts

Every entity needs `name` + `source` (2-3 letter abbreviation, e.g. `PHB`, `DMG`, `MM`).
Entity UIDs: `name|source` (case-insensitive). Tags: `{@tagName arg|arg}` — braces required.
Item `value` is in **copper pieces** (1500 cp = 15 gp). Monster `size` is an **array** `["M"]`.
AC is array of objects: `[{"ac": 15, "from": ["natural armor"]}]`.
HP needs both: `{"average": 52, "formula": "8d8 + 16"}`.
`"type": "entries"` (plural) — NOT `"entry"`.
All schemas use `additionalProperties: false` — unknown fields fail validation.
Edition: `"classic"` (2014) or `"one"` (2024). Free-content flags: `srd`, `srd52`, `basicRules`, `basicRules2024`.

## File Layout

|Path|Contains|
|---|---|
|`data/<type>-<source>.json`|Game content per source book|
|`data/bestiary/`, `data/spells/`, `data/class/`|Subdirectory-organized data|
|`data/fluff-<type>-<source>.json`|Flavor text, images, lore|
|`data/generated/`|Compiled/processed output|
|`schema/site/<type>.json`|JSON Schema (draft 2020-12)|
|`schema/brew/<type>.json`|Homebrew schema variants|
|`js/render.js`|Main entry renderer (HTML)|
|`js/render-markdown.js`|Markdown renderer|
|`js/parser.js`|Static parsing utilities|
|`js/render-<type>.js`|Type-specific renderers|
|`js/utils-dataloader.js`|DataUtil async data loading|

## Source Book Codes (Common)

PHB=Player's Handbook|DMG=Dungeon Master's Guide|MM=Monster Manual|XPHB=2024 PHB|XDMG=2024 DMG|XMM=2024 MM|TCE=Tasha's Cauldron|XGE=Xanathar's Guide|MPMM=Monsters of the Multiverse|VGM=Volo's Guide|MTF=Mordenkainen's Tome|FTD=Fizban's Treasury|SCC=Strixhaven|GGR=Guildmaster's Guide|AI=Acquisitions Inc|EGW=Explorer's Guide|MOT=Mythic Odysseys|SACoC=Spelljammer|

## Spell School Codes

A=Abjuration|C=Conjuration|D=Divination|E=Enchantment|V=Evocation|I=Illusion|N=Necromancy|T=Transmutation

## Damage Types

acid|cold|fire|force|lightning|necrotic|poison|psychic|radiant|thunder|bludgeoning|piercing|slashing

## Item Type Codes

S=shield|M=melee weapon|R=ranged weapon|A=ammunition|LA=light armor|MA=medium armor|HA=heavy armor|SCF=spellcasting focus|G=adventuring gear|P=potion|RD=rod|RG=ring|SC=scroll|WD=wand|ST=staff|W=wondrous item|GV=generic variant|$C=currency

## Caster Progression Types

full=Wizard/Cleric/Druid/Bard/Sorcerer|1/2=Paladin/Ranger|1/3=Eldritch Knight/Arcane Trickster|pact=Warlock|artificer=Artificer

## featureType Codes (Optional Features)

EI=Eldritch Invocation|MV:B=Battle Master Maneuver|MM=Metamagic|AS=Arcane Shot|AI=Artificer Infusion|ED=Elemental Discipline|PB=Pact Boon|RN=Rune Knight Rune|FS:F=Fighting Style (Fighter)|FS:R=FS (Ranger)|FS:P=FS (Paladin)|FS:B=FS (Bard)

## UID Formats

|Entity|Format|Example|
|---|---|---|
|Generic|`name\|source`|`fireball\|phb`|
|classFeature|`Name\|ClassName\|ClassSource\|Level`|`Extra Attack\|Fighter\|\|5`|
|subclassFeature|`Name\|ClassName\|ClassSource\|SubclassShortName\|SubclassSource\|Level`|`Psionic Strike\|Fighter\|PHB\|Psi Warrior\|TCE\|3`|
|Empty ClassSource = same as class source||

## @Tag Quick Reference

**Format**: `{@tagName arg|arg}` — braces REQUIRED

**Dice/Rolls**: `@dice 2d6+3`|`@damage 2d6`|`@hit +5`|`@d20 +3`|`@dc 15`|`@recharge 5`|`@chance 25`|`@scaledice`|`@scaledamage`
**Combat**: `@atk mw`(melee weapon)/`rs`(ranged spell)|`@h`(Hit:)|`@m`(Miss:)|`@actSave dex`|`@actSaveSuccess`|`@actSaveFail`|`@actTrigger`|`@actResponse`
**Format**: `@b`/`@bold`|`@i`/`@italic`|`@s`/`@strike`|`@u`/`@underline`|`@code`|`@note`|`@tip`|`@color text|hex`|`@highlight`
**Entity refs**: `@spell name|src`|`@item`|`@creature`|`@condition`|`@class`|`@subclass`|`@feat`|`@optfeature`|`@race`|`@background`|`@action`|`@deity`|`@card`|`@vehicle`|`@object`|`@trapHazard`|`@reward`|`@psionic`|`@language`|`@quickref`|`@variantrule`|`@table`
**Class features**: `{@classFeature Name|Class|Source|Level}` / `{@subclassFeature Name|Class|Source|SubSN|SubSrc|Level}`
**Nav**: `@link text|url`|`@5etools page|file.html`|`@filter terms|page.html|filters`|`@book`|`@adventure`|`@area`

## _copy/_mod System

Entities inherit via `_copy: {name, source, _mod, _preserve, _templates}`. Direct props override copied values.

**Mod modes** — String: `replaceTxt`|`appendStr`|`replaceName`|`prefixSuffixStringProp` — Array: `appendArr`|`prependArr`|`removeArr`|`replaceArr`|`replaceOrAppendArr`|`insertArr`|`appendIfNotExistsArr`|`renameArr` — Property: `setProp`|`calculateProp`|`scalarAddProp`|`scalarMultProp` — Creature: `addSenses`|`addSaves`|`addSkills`|`addAllSaves`|`addAllSkills`|`addSpells`|`removeSpells`|`replaceSpells`|`scalarAddHit`|`scalarAddDc`|`scalarMultXp`|`maxSize`

**Context fields for _copy**: Subclass needs `shortName`/`className`/`classSource`. SubclassFeature needs `className`/`classSource`/`subclassShortName`/`subclassSource`/`level`.

## _versions System

Inline variants: simple (direct `_mod`) or parameterized (`_abstract` + `_implementations` with `{{variable}}` placeholders). Primarily used on races for 2024 variant sub-selections.

## additionalSpells Pattern

`"_"` key = always (not level-gated). Number keys = character level. `#c` suffix = cantrip. Categories: `innate` (own casting), `known` (class slots), `prepared` (always prepared). Daily keys: `"1"` = 1/day total, `"1e"` = 1/day each.

## Magic Variants

Defined in `data/magicvariants.json`. `inherits` block applied to matching base items. `{=prop}` substitution in entries text. `requires`/`excludes` filter base items.

## Detailed Reference Docs — Read Before Editing

Root: `.agents/skills/5etools-data/references/`

Before writing code or editing data, read the relevant reference file(s):

|When to read|File|
|---|---|
|Writing or reading `entries` arrays, need valid entry `type` values, nesting content|[entry-system.md](.agents/skills/5etools-data/references/entry-system.md)|
|Using `{@tag}` syntax in strings — dice, cross-refs, combat labels, formatting|[tag-syntax.md](.agents/skills/5etools-data/references/tag-syntax.md)|
|Editing or creating JSON Schema files, need `$ref` paths or `$defs`|[schema-patterns.md](.agents/skills/5etools-data/references/schema-patterns.md)|
|Need the shape of a spell, monster, item, class, feat, background, or race object|[data-types.md](.agents/skills/5etools-data/references/data-types.md)|
|Working with class/subclass features, spellcasting configs, featureType codes, UIDs|[classes-subclasses.md](.agents/skills/5etools-data/references/classes-subclasses.md)|
|Item bonuses, charges, speed mods, ability mods, magic variants, `{=prop}` syntax|[item-abilities.md](.agents/skills/5etools-data/references/item-abilities.md)|
|Using `_copy` to inherit entities, applying `_mod` operations, need mod mode syntax|[copy-mod-system.md](.agents/skills/5etools-data/references/copy-mod-system.md)|
|Using `_versions` for inline variants, parameterized `_abstract`/`_implementations`|[versions-system.md](.agents/skills/5etools-data/references/versions-system.md)|
|Race/species data: subraces, `additionalSpells`, resistances, lineage, traitTags|[races-species.md](.agents/skills/5etools-data/references/races-species.md)|
|Using Renderer, Parser, or DataUtil JS classes in code|[js-utilities.md](.agents/skills/5etools-data/references/js-utilities.md)|

## Character Sheet System — Quick Reference

The character sheet (`charactersheet.html`) is a full D&D 5e character manager **under active development**. Some subsystems are mature, others are in flux. Always read before editing.

### Architecture (Compressed)

18 modules in `js/charactersheet/` | MVC pattern, no reactive framework — all renders manual via vanilla DOM (`e_()`, `ee` tagged templates, `querySelector`, `addEventListener`)
Central state: `CharacterSheetState` (~23,400 lines) in `charactersheet-state.js` — single source of truth
65+ test files in `test/jest/charactersheet/` | 4,175+ tests | TGTT/Thelemar homebrew: 737 tests
Modules assign to `globalThis` | Tests use ES `import` then `globalThis.ClassName`

**Module map** (file → role, lines):
`charactersheet.js`(6.5K)=controller/orchestrator | `charactersheet-state.js`(23.4K)=state/model | `charactersheet-builder.js`(6.5K)=creation wizard | `charactersheet-levelup.js`(4K)=single level-up | `charactersheet-quickbuild.js`(3K)=multi-level build | `charactersheet-combat.js`(3.9K)=attacks/conditions/death saves | `charactersheet-spells.js`(3.3K)=spell slots/casting | `charactersheet-inventory.js`(2.3K)=items/equipment | `charactersheet-features.js`(1.6K)=feature display | `charactersheet-rest.js`(630)=short/long rest | `charactersheet-class-utils.js`(1.8K)=static helpers | `charactersheet-spell-picker.js`(1.2K)=reusable spell UI | `charactersheet-buffpicker-helpers.js`(170)=Apply Buff modal helpers (pure, no DOM) | `charactersheet-customabilities.js`(800)=homebrew abilities | `charactersheet-npc-exporter.js`(1.5K)=NPC statblock export | `charactersheet-export.js`(320)=import/export | `charactersheet-respec.js`(600)=level history | `charactersheet-layout.js`(800)=drag-drop layout | `charactersheet-notes.js`(500)=sticky notes

### Critical Facts

- **Ability scores ≠ bonuses**: Base in `_data.abilities.str` (default 10), racial/item bonuses in `_data.abilityBonuses.str`. Total = base + bonus. Use `getAbilityScore()` / `getAbilityMod()`, never read `_data.abilities` for total.
- **One editing tab per character ID**, not per roster. The Page holds the `js/shared/record-control.js` grant; `charsheet-characters` is only the short roster transaction lock. Viewers never save, acknowledge transfers or write an unload rescue. A live editor must approve handoff. Keep other characters editable.
- **Start actions**: reuse `#charsheet-first-run` for untouched drafts. Resume/Create, Import and Blank precede advancement in DOM order. Desktop keeps the full sheet below; do not mistake a saved level-zero sheet or a recovery choice for a new draft.
- **Spell slots keyed by level**: `_data.spellcasting.spellSlots[1].current`, not by spell name.
- **Edition detection**: `source === "XPHB"` or `edition === "one"` for 2024. PHB vs XPHB features differ (e.g., Blade Ward is concentration in XPHB only).
- **No reactive UI**: After `state.setX()`, module must call `render()` manually. Forgetting = stale UI bug.
- **Feature calculations**: `getFeatureCalculations()` returns flat object: `has{Feature}` (bool), `{feature}Damage|Dc|Uses|Bonus|Range|Count|Die`.
- **Active states**: 24 toggle types (Rage, Bladesong, etc.) in `ACTIVE_STATE_TYPES`. Mutual exclusivity: Rage ↔ Bladesong. Rage breaks concentration.
- **Test import pattern**: `import "...charactersheet-state.js"; const X = globalThis.CharacterSheetState;` — import deps BEFORE the module under test or get `ReferenceError`.
- **Anti-pattern**: `expect(state.getTotalLevel()).toBe(3)` tests nothing. Use `getFeatureCalculations()`.
- **Save migrations**: `loadFromJson()` runs `_migrateFeatures()`, `_migrateModifiers()`, `_migrateSpells()`. New fields need backward-compatible defaults.
- **TGTT everywhere**: Thelemar homebrew (combat traditions, dreamwalker, custom subclasses) gated by settings flags — don't break.
- **Conditional modifiers gate by default**: Entries with truthy `conditional` (text-parsed) or registry sub-typed `save:advantage:<sub>` / `check:disadvantage:<sub>` are NOT auto-applied. `aggregateModifiers(type, {appliedConditionalIds?})` surfaces them in `result.conditionalsAvailable`; the four roll handlers (`_rollAbilityCheck` / `_rollSavingThrow` / `_rollSkillCheck` / `_rollAttack`) show `_pPickConditionalModifiers` for per-roll opt-in. Escape hatch: `settings.skipConditionalPrompt`. No "always apply" mode by design.
- **Crafting materials are inventory items, not a parallel ledger.** Crafting consumes via `setItemQuantity`/`removeItem` — the same rows the variant-component cast picker reads — so a component spent on a craft leaves the cast picker automatically. Sheet startup uses `data/generated/gendata-item-materials.json`; `pGetCraftingCatalog()` loads the full catalog on demand and checks that the material and resonance definitions match. Harvesting is **Dex** (Arcadia 11), Cooking is **Wis**; only 19 of 456 craftables have a DC, so Craft is a commit dialog, not a roll.
- **Favorites in `_data.favorites[]`**: Cap 8. Stable IDs `"type:idSuffix"`. Resolve via `_resolveFavorite` (handles renames). Orphan cleanup is manual (`cleanupOrphanedFavorites()` / Actions-hub toast button) to protect against transient data-load failures. Items use a parallel legacy starring system.

### Active WIP — Check Before Modifying

- **LevelUp→ClassUtils refactor**: Helpers extracting from `charactersheet-levelup.js` → `charactersheet-class-utils.js`. See `LEVELUP_REFACTOR_MAP.md`.
- **XPHB 2024 parity**: Species, backgrounds, some feats still incomplete. See `docs/charactersheet/10-known-limitations.md`.
- **State modularization**: Planned split of 23.4K-line state file into focused modules (not started).
- **Respec partial**: ASI/feat/subclass/feature-choices editable; skills/expertise/spells not (too complex).

### Running Tests

```
NODE_OPTIONS='--experimental-vm-modules' npx jest CharacterSheet{Name} --no-coverage --forceExit
```

### Detailed Reference Docs — Read Before Editing Character Sheet Code

Root: `.agents/skills/charactersheet-development/references/`

|When to read|File|
|---|---|
|Module roles, data flow, event patterns, vanilla DOM API, CSS, init order|[architecture.md](.agents/skills/charactersheet-development/references/architecture.md)|
|Adding class/subclass features, `getFeatureCalculations()` patterns|[feature-calculations.md](.agents/skills/charactersheet-development/references/feature-calculations.md)|
|Writing tests, setup.js mocks, import patterns, anti-patterns|[testing-guide.md](.agents/skills/charactersheet-development/references/testing-guide.md)|
|WIP status, refactors, XPHB gaps, known bugs, Builder vs LevelUp vs QuickBuild|[development-status.md](.agents/skills/charactersheet-development/references/development-status.md)|
|Active states, combat, NPC export, rest, spell/item data shapes|[subsystem-details.md](.agents/skills/charactersheet-development/references/subsystem-details.md)|
|Toggle abilities effect types, supported states|[docs/charactersheet/08-toggle-abilities.md](docs/charactersheet/08-toggle-abilities.md)|
|Full known limitations matrix|[docs/charactersheet/10-known-limitations.md](docs/charactersheet/10-known-limitations.md)|
|Crafting, harvesting & cooking on the sheet — the three flows, the dual-role Aboleth Eye problem, the shared-stack invariant|[docs/charactersheet/16-crafting.md](docs/charactersheet/16-crafting.md)|
|Future roadmap and planned improvements|[docs/charactersheet/11-future-roadmap.md](docs/charactersheet/11-future-roadmap.md)|
|Contributing guide and coding standards|[docs/charactersheet/12-contributing-guide.md](docs/charactersheet/12-contributing-guide.md)|
|TGTT Thelemar homebrew system|[docs/charactersheet/13-tgtt-thelemar-homebrew.md](docs/charactersheet/13-tgtt-thelemar-homebrew.md)|
|Thelemar item materials — the 72 `itemMaterial` entities, six axes, read-time projection, damage die ladder, picker/custom-item/craft entry points|[docs/charactersheet/21-item-materials.md](docs/charactersheet/21-item-materials.md)|

## DM Screen — Party Tracker

The DM Screen (`dmscreen.html`) hosts panel apps for DM tools. The **Party Tracker is no longer edited on the DM Screen** — it is the standalone `partytracker.html` page (next section). The DM Screen keeps a **read-only Party Tracker panel** (type 22, `js/dmscreen/partytracker/`) that shows the shared `partyRoster.v1` roster with an "Open Party Tracker" link.

The **Journey Tracker is no longer a DM Screen panel** — it is the standalone `journeytracker.html` page. The old panel type (23) now only renders a signpost card (`js/dmscreen/dmscreen-journeytracker-signpost.js`) linking to the page; it keeps its saved state untouched so the page can import it.

### Critical Facts

- DOM via `ee` tagged templates, `.onn()`, `.appendTo()`, `.empty()`. **`.text()` does NOT work** — use `.textContent` or `.txt()`.
- Party Tracker panel = read-only roster view: subscribes to `PartyRosterStore`, unsubscribes in `onDestroy()` (closing a DM Screen tab now calls its app's `onDestroy()`, `js/dmscreen/dmscreen-panel.js`). Its `getState()` passes the old editable panel's `{settings, characters}` through unchanged — the page's first-run migration reads it; never delete it. It fires `partyTrackerUpdate` `{roster}` once per roster change per board; nothing listens. It never writes the roster.
- `PartyTrackerCharacterSerializer` (`-serial.js`, compressed keys `n`=name, `cl`=classes, `ab`=abilities…) and `PartyTrackerImporter` (`-import.js`) stay in `js/dmscreen/partytracker/` because the page's store reuses them. New fields need defaults in `deserialize()`.
- `DmScreenUtil.getPartyTrackerCharacters({board})` returns the roster's characters for other panels (e.g. Initiative Tracker). Only when there is no roster does it fall back to the panels' legacy saved characters.
- Test fixtures: only **tabbed** panels may carry `r` in a seeded DM Screen save — `r` on a plain panel crashes `_doHandleTabRenamed` (`js/dmscreen/panels/dmscreen-panels.js`) and the failed load wipes the seeded board.

### File Layout

|Path|Contains|
|---|---|
|`js/dmscreen/partytracker/dmscreen-partytracker.js`|`PartyTracker` — read-only roster panel (legacy state pass-through, board event)|
|`js/dmscreen/partytracker/dmscreen-partytracker-view.js`|Pure view model + HTML for the panel (`getRosterPanelModel`, `getRosterPanelHtml`, `getHpTier`)|
|`js/dmscreen/partytracker/dmscreen-partytracker-serial.js`|`PartyTrackerCharacterSerializer` (saved format, static data maps; reused by the page)|
|`js/dmscreen/partytracker/dmscreen-partytracker-import.js`|`PartyTrackerImporter` (character sheet JSON → Party Tracker data; keeps `characterSheetId` for re-import de-duplication; reused by the page)|
|`js/dmscreen/dmscreen-journeytracker-signpost.js`|`JourneyTrackerSignpost` — retired JT panel, now a link card to `journeytracker.html`|
|`scss/includes/dmscreen-party-tracker.scss`|Read-only panel styles (`.dm-party__*`)|

### Detailed Reference Docs — Read Before Editing DM Screen Code

Root: `.agents/skills/dmscreen-development/references/`

|When to read|File|
|---|---|
|Module roles, class hierarchy, data flow, DOM toolkit, event system|[architecture.md](.agents/skills/dmscreen-development/references/architecture.md)|
|Party Tracker panel + page at a glance, roster contract, serialization keys|[party-tracker.md](.agents/skills/dmscreen-development/references/party-tracker.md)|
|Read-only panel: empty states, live updates, legacy pass-through, fixture gotcha|[docs/dmscreen/01-party-tracker.md](docs/dmscreen/01-party-tracker.md)|
|Panel SCSS classes, HP tier colours, night mode|[docs/dmscreen/07-styling-guide.md](docs/dmscreen/07-styling-guide.md)|

## Party Tracker Page

`partytracker.html` is the standalone party tracker ("Command Table": the party is one table; a check bar above, a glance band below, an edit drawer beside). Entry `js/partytracker.js` (boot, `registerArea`/`AREAS`, page keyboard, import wiring) + ES modules in `js/partytracker/`: `-engine.js` (pure maths, no DOM), `-store.js` (single writer), `-roster.js` (`partyRoster.v1` transport), `-migrate.js` (DM Screen import), `-glance.js` (pure glance facts), `-morph.js` (keyed DOM patching), `-shell.js`, `-theme-model.js`, `-view-*.js` (table, columns, checkbar, glance, drawer, import, settings, hover, popover, tooltip, toasts, chooser). Styles `scss/partytracker.scss` + `scss/includes/partytracker-*.scss` → `css/partytracker.css`.

### Critical Facts

- **One editor**: `partytracker-control.js` holds the exclusive `PARTY_TRACKER_LOCK`. `partyTracker.control` messages prompt a full reread, never grant ownership. Viewers can inspect, check and export, not mutate or Undo. **Take over editing** waits for the grant and a fresh load (clears Undo). Check `#pt-root[data-pt-role]` (`editor`/`viewer` once settled) and `#pt-status`.
- **Save ≠ share**: `PartyTrackerStore` writes compressed `StorageUtil` `PARTY_TRACKER_STORAGE` = `{v:1, revision, settings, characters}` (old save: revision 0; missing key: no revision). Compare the whole record, including after same-revision restores; verify by rereading. Only accepted saves feed the roster (250 ms debounce; skip identical, clear on saved empty). Retry sharing separately; export a conflicting draft before reloading.
- **Site restore**: close editing tabs and load from Home. `StorageUtil.pSetFromDump` takes the Party lock and exclusive `VeCt.STORAGE_RECORD_EDITORS` without waiting before the metadata lock. A Sheet or Journey editor holds shared access; viewers do not block restore. `PartyTrackerStore.pPruneForRestore` clears the roster only after verified deletion of a tracked, present save. Never import/export the raw roster or clear on an ordinary missing or failed read.
- **Roster contract** `partyRoster.v1` = raw localStorage `{v:1, updatedAt, settings:{enableTgtt, exhaustionRules}, characters}` + `BroadcastChannel("party-roster")` `{type:"roster", envelope}` (`storage` event fallback). No contract changes without updating every reader. **Readers**: the DM Screen panel, `DmScreenUtil.getPartyTrackerCharacters` (Initiative Tracker), the **Encounter Workspace** (Add dialog's Party member tab + difficulty badge, live via `PartyRosterStore.subscribe`), and the **Journey Tracker** (`createPartyAdapter` via `PartyRosterStore.get`/`subscribe`).
- **Ids must stay stable**: an Encounter Workspace member's `characterId` is the roster character's `characterSheetId`, else `pt:<roster id>`. Changing either breaks existing encounters.
- **Attendance**: `isPresent === false` means temporarily absent; missing defaults present (`pr` in compressed saves). `setAttendance` is editor-guarded and undoable; re-import retains it. Active table/check/glance use `getPresentCharacters`, but the roster keeps every identity, including an all-absent party. All readers use shared eligibility; the cockpit's absent-linked projection is read-only, never persisted. Manual/ambiguous combatants remain independent.
- **Import status**: `RosterCharacter.importStatus` = `calculated` / `estimated` / `unknown`. Absent means unknown, never verified. An estimate can be recalculated from the original export without replacing the DM's combat edits; never publish the export or its local checksum.
- **First run**: with no saved party, the store imports the old DM Screen panel's party (chooser dialog when several); the DM Screen save is never modified. Settings → "Import from the DM Screen" re-offers it.
- **Five lenses** (keys 1–5): Combat, Exploration, Social, Travel, Skills (TGTT ◆ skills under TGTT). Rows split Needs attention / Standing. `?` opens Tips on demand, `/` or `D` focuses the DC, E/Enter opens the drawer. Editor: H HP, C conditions, Ctrl/Cmd+Z or toast Undo. One capture-phase `keydown` handles Escape; close overlays before clearing a check.
- **Below 900px**: check toggle above, readout below the roster. Enter in the DC field or Esc in the expanded bar folds it without clearing. Compact rows (also board <864px) separate HP/conditions from tappable odds; **stats** expands lens values. `formatOdds` uses `<1%` / `>99%` near certainty.
- **Why?** beside odds reads the same skill/ability/save row through `explainRow` and `js/shared/check-explanation.js`. Keep the compact Edit check target separate. Sheet extras are snapshot deltas, not individual effects.
- **Re-render = `morphHtml`** keyed by `data-fk` (rows `row:<id>`): focus, caret and typed text survive store edits. New areas plug in via `registerArea(name, mount)` returning `{handleKey?, handleEscape?}`.
- **Drop zone listens in the capture phase** on `document` — the site homebrew loader (`js/utils-brew/utils-brew-base.js`) installs any `.json` dropped on `document.body`.
- **Styling**: root font-size is 10px → use the `--pt-f-*` px scale. 7 shared palettes (`js/shared/page-themes.js`) → `data-pt-theme` on `#pt-root`, key `partyTracker.theme`; **Lamp-lit** default; day/night follows `.ve-night-mode`. Character names use the UI font (not Cinzel); headings and big numerals use the theme's `var(--a-display)`, never a hard-coded family. Rebuild: `npx sass --style=compressed --no-source-map scss/partytracker.scss css/partytracker.css`.
- **Tests**: `npm run test:unit -- test/jest/partytracker/` (plain `npx jest` fails); Playwright `test/e2e/specs/party-tracker-shell.spec.ts`, `test/e2e/specs/partytracker*.spec.ts` (use a fresh `PW_PORT`).

### Detailed Reference Docs — Read Before Editing Party Tracker Code

|When to read|File|
|---|---|
|Index, at-a-glance diagram, file layout, known gaps|[docs/partytracker/README.md](docs/partytracker/README.md)|
|Boot order, shell mounts, `registerArea`, toasts, morph|[docs/partytracker/01-overview.md](docs/partytracker/01-overview.md)|
|Lenses, columns, groups, HP editor, chips, hover windows, fit-to-width|[docs/partytracker/02-table-and-lenses.md](docs/partytracker/02-table-and-lenses.md)|
|Check bar, odds, Combat Method, glance band|[docs/partytracker/03-checkbar-and-glance.md](docs/partytracker/03-checkbar-and-glance.md)|
|Edit drawer, Character Sheet import, drop zone, Settings|[docs/partytracker/04-drawer-import-settings.md](docs/partytracker/04-drawer-import-settings.md)|
|Editing control, save conflicts, `partyRoster.v1`, readers, id stability, migration|[docs/partytracker/05-roster-and-store.md](docs/partytracker/05-roster-and-store.md)|
|Compressed agent reference|[.agents/skills/dmscreen-development/references/party-tracker.md](.agents/skills/dmscreen-development/references/party-tracker.md)|
|Engine rules: modifiers, passives, carry, jump, speed, exhaustion, d20 odds, TGTT crits, group-check DP|[docs/partytracker/06-engine.md](docs/partytracker/06-engine.md)|
|Themes, fonts, type scale, keyboard map, Escape chain|[docs/partytracker/07-themes-and-keyboard.md](docs/partytracker/07-themes-and-keyboard.md)|

## Journey Tracker Page

`journeytracker.html` is a standalone overland-travel tracker ("Board + Spotlight"). Entry `js/journeytracker.js` + ES modules in `js/journeytracker/`: `-engine.js` (pure state/dice/ledger, no DOM), `-rules.js` (activities, weather, pace data — **dependency-free**: no `CryptUtil`/site globals), `-party.js` (roster reader + manual party), `-migrate.js` (DM Screen import), `-ui-*.js` (core = UI state, `doNext` flow, `schedule()`, `PARTY_TRACKER_HREF`; dom = `h()` builder; board, spot, risk, dawn, dayend, setup, look, copy, import, render). Styles `scss/journeytracker.scss` + `scss/includes/journeytracker-*.scss` → `css/journeytracker.css`.

### Critical Facts

- **Day flow, one Next button (N; Undo Z)**: Dawn (pace, weather, rest stops, supplies, route) → Morning / Midday / Afternoon (optional rest stops between; 3 rest stops cost one segment; rest stops have no Risk roll) → Camp (campfire, camp jobs, guards → Night Risk roll → watches; shift die `1d(guards)`; guard Perception decides surprise only; several guards can share a watch → one group check, no extra slot) → Day's end (summary, supply depletion, next weather) → next Dawn.
- **Risk roll = d12 + Risk**. Default ranges Quiet ≤0, Mild 1–4, Moderate 5–10, Intense 11+. Intense = encounter; DM resolves (Risk → 0 with a ledger entry) or steps past (stays flagged unresolved).
- **Dawn reminder**: show only this journey's archived `unresolved` flags for `day - 1`. “View yesterday” focuses that day in Timeline, not a second encounter list. Never infer flags from Intense rolls or carry them into today's Risk.
- **Weather Risk is ledger-derived** for explicit travel, campfire and hydration triggers. The legacy/custom `rmMod` is still advisory. Weather can be planned per segment; finished steps keep their conditions. Camp records whether the party drank before Night Risk on a hot day.
- **Closed travel/rest steps**: read `history` via `participantsAt(i)`, `stealthGroup(i)` and `segmentEntries(i)`, not today's party or DC. `setPlayers()` notifies without saving or adding Undo. Incomplete v1/type-23 history keeps known rolls and ledger evidence, never grades old raw dice with today's bonuses.
- **Live Survival and Stealth**: the adapter derives `checkStatus` from Party's `getRollStatus`. Combine all advantage/disadvantage reasons before choosing dice; never adjust a typed total. Downed heroes and Thelemar critical adjustments need manual adjudication.
- **Why?** in the Spotlight or on a finished result uses `explainCall` and `js/shared/check-explanation.js`. Separate live `rollContext`, recorded `appliedBonus` and typed totals. Never substitute a current bonus, helper tier or DC for missing evidence.
- **Corrections** (`journeytracker-ui-correction.js`): `reopen(i)` returns a detached draft. Call `draft.preview(edits)`, then `await preview.confirm(reason)` on the latest valid preview for one undoable change. Keep the original roll and `riskContext`; `riskReview` is comparison only. Carry changes stop at the first reset or explicit DM ruling.
- **Primary & helpers**: every rolled journey / camp / rest-stop job (incl. Campfire; not party Stealth or Guard) has one Primary; helpers roll any allowed skill vs DC − 5 (DM override per job) → +2/+4/+6 by proficiency tier, natural 1 → −6/−4/−2. Resolve once. Use `slot.assistRoll` for the skill and tier at roll time; never infer a missing historical tier from today's roster. Pre-helper steps with rolls keep group checks (`seg.assist === false`).
- **Extra actions**: tokens per step = roster `journeyActions` + standing extra (Setup, `extraActions[pid].journey|camp`, `camp` also covers rest stops) + step extra (board "＋ Extra action", `seg.extra[pid]`, resets each day), each 0–3. The fire-builder's fire uses their camp action (`jobCapacity`). Day's end / timeline / Markdown export list who did what.
- **Storage** (`StorageUtil`): `journeyTracker.v1` (current journey), `journeyTracker.v1.<id>` (others), `.index`, `.dmImport`, `.manualParty`, `.displayNames` (selected party source and hero ID). localStorage `jt-theme`, `jt-help-seen`. New state fields need normalisation defaults on load.
- **One editing tab per journey ID** via `js/shared/record-control.js`. Handoff requires explicit approval, drain and fresh load. Viewer refresh must not save, migrate, change the switcher index or grant edit permission. Protect shared index and manual data separately across different journeys.
- **Party roster contract**: reads `partyRoster.v1` = `{v:1, updatedAt, settings, characters}` through the Party Tracker's `PartyRosterStore` (`get()` + `subscribe()`; localStorage + `BroadcastChannel("party-roster")`, `storage` fallback), only inside `journeytracker-party.js` (`createPartyAdapter`, injectable `rosterStore`; unsubscribed on `pagehide`). "Open Party Tracker" (`PARTY_TRACKER_HREF`) → `partytracker.html`. Only the Party editor publishes.
- **Party changes**: Dawn can fall back to manual heroes. After Dawn, match by overlapping IDs, not names. A missing or replacement roster needs a choice; pause if the last party is unavailable. `party.ids`, `preferManual` and `manualDefault` belong to the journey, not `partyRoster.v1`.
- **Journey attendance**: keep full roster `party.ids` for continuity, active players only for future jobs. Suspend unrolled slots without deleting them; preserve rolled contributions and closed history. Watch windows remain, but absent unrolled guards cannot roll and uncovered windows are unwatched. Returning reconnects jobs; manual heroes are unaffected.
- **Migration**: the editor offers **Review import** without changing journeys, even for one old type-23 panel. **Not now** leaves **Import from DM Screen…** available in Journeys. Keep the selected trip after import; only an untouched first slot with no saved trip may be filled. The DM Screen save stays read-only.
- **Example party**: use the selected manual source and `manualDefault` to label the Dawn example. Four real heroes, or heroes named like the examples, are not a default party.
- **UI**: `h(tag, attrs, ...kids)` hyperscript, `data-fk` focus keys (focus is restored across re-renders), manual `schedule()` re-render — no framework.
- **Styling**: site root font-size is 10px → use the `--jt-f-*` px type scale. 7 shared palettes (`js/shared/page-themes.js` + `scss/includes/_page-themes.scss`) → `data-jt-theme` on `#jt-root`; day/night follows site `.ve-night-mode`. Cinzel (`fonts/Cinzel-Variable.woff2`) only for title/hero names/big numerals. Rebuild: `npx sass --style=compressed scss/journeytracker.scss css/journeytracker.css`.
- **Tests**: `npm run test:unit -- test/jest/JourneyTracker*.test.js` (plain `npx jest` fails); Playwright `test/e2e/specs/journey-tracker.spec.ts`, `journeytracker-dm-import.spec.ts`, `partytracker-journey.spec.ts` (cross-tab live sync; use a fresh `PW_PORT`).

### Detailed Reference Docs — Read Before Editing Journey Tracker Code

|When to read|File|
|---|---|
|Index, at-a-glance diagram, file layout, known gaps|[docs/journeytracker/README.md](docs/journeytracker/README.md)|
|Engine, storage, day flow, history, corrections, Risk, weather, supplies, themes, testing|[docs/journeytracker/01-journey-tracker.md](docs/journeytracker/01-journey-tracker.md)|
|Every journey / camp / rest-stop job with DCs and Risk deltas, guards, pace|[docs/journeytracker/02-journey-activities.md](docs/journeytracker/02-journey-activities.md)|
|Party roster contract, manual party, DM Screen migration, signpost|[docs/journeytracker/03-party-integration.md](docs/journeytracker/03-party-integration.md)|
|Compressed agent reference|[.agents/skills/dmscreen-development/references/journey-tracker.md](.agents/skills/dmscreen-development/references/journey-tracker.md)|

## Crafting & Harvesting Hub

`crafting.html` is a single filterable reference spanning ~1,875 harvestable materials, ~456 craftables, 44 crafting rules, and the 72 Thelemar item materials, drawn from seven books (Hamund's Harvesting Handbook I/II/III, Hamund's Herbalism Handbook, Arcadia 8, Arcadia 11, The Complete Crafter, Traveler's Guide to Thelemar), plus a Harvest Lookup tool (creature → every part, merged across books) and a Crafting Planner (craftables → aggregated material shopping list).

### Critical Facts

- **`data/crafting.json` and `data/generated/gendata-item-materials.json` are generated together — never hand-edit either.** Regenerate with `npm run gen:crafting` (or `npm run gen`). Source books are fetched from the URLs in `homebrew/index.json` and cached in a gitignored `.cache/crafting/`.
- Four props on one page: `craftingMaterial` (MAT), `craftingRecipe` (CRF), `craftingRule` (RUL), `itemMaterial` (MTL).
- **`craftingMaterial` ≠ `itemMaterial`.** A bar of mithril is an input you spend (MAT); *Mithril* is a property a finished sword has (MTL). Item materials are authored already-structured in `homebrew/TravelersGuidetoThelemar.json` and merely lifted across; the extractor is a pass-through.
- **`itemMaterial` arrives from two paths** — the generated `data/crafting.json` *and* an installed TGTT brew. `CraftingPage._addData()` dedupes by `name|source`; removing it makes every material appear twice.
- **Almost all source data is prose-locked** — Hamund's materials exist only as table rows, ingredients only as free text. The generator lifts them into structured entities; that is the whole point of the page.
- **`data/items-variant-components-ar8.json` stays the character sheet's source of truth** for Arcadia 8 spell components. The generator only ever *reads* it.
- Effect tags are coarse and hybrid: pattern-matched from prose + Ar8's structured effects + fallbacks. Correct a mis-tag in `data/crafting-effect-overrides.json`, never in `data/crafting.json`.
- Values are **copper pieces**; weights are pounds. Identity key is `name|source`.
- Duplicates across books are kept separate and cross-linked via `alsoIn`, not merged.

### Detailed Reference Docs — Read Before Editing Crafting Code

|When to read|File|
|---|---|
|Page structure, entity types, filters, tools, file map|[docs/crafting/01-overview.md](docs/crafting/01-overview.md)|
|Full `craftingMaterial` / `craftingRecipe` / `craftingRule` shapes|[docs/crafting/02-data-model.md](docs/crafting/02-data-model.md)|
|Generator pipeline, source books, name resolution, ingredient matching, reading the report|[docs/crafting/03-generator.md](docs/crafting/03-generator.md)|
|Effect-tag taxonomy, how tags are assigned, correcting or adding a tag|[docs/crafting/04-effect-tags.md](docs/crafting/04-effect-tags.md)|
|The `itemMaterial` (MTL) entity — registration checklist, rendering, filters, the duplicate-entity trap|[docs/crafting/05-item-materials.md](docs/crafting/05-item-materials.md)|
|The character sheet's harvest / craft / cook flows|[docs/charactersheet/16-crafting.md](docs/charactersheet/16-crafting.md)|

## Troubleshooting — Common Errors & Fixes

When encountering bugs, errors, or unexpected behavior anywhere in the codebase, consult the troubleshooting skill. Covers test failures, state management errors, data/schema issues, parser bugs, UI/DOM gotchas, Builder/LevelUp/QuickBuild pitfalls, DM Screen patterns, TGTT homebrew gating, renderer/site code errors (unhandled tags, cross-references, dice expressions), data loading failures (missing strategies, orphan subraces), and degraded mode patterns (silent module failures, renderer fallbacks) — all sourced from real bugs and investigations.

### Detailed Reference Docs — Read When Debugging

Root: `.agents/skills/troubleshooting/references/`

|When to read|File|
|---|---|
|Any error, bug, or unexpected behavior — full catalog organized by category with root causes and fixes|[common-errors.md](.agents/skills/troubleshooting/references/common-errors.md)|

## E2E Character Tests — Comprehensive Build Suite

The Playwright suite at `test/e2e/specs/tgtt-*.spec.ts` drives full
character lifecycles (creation → level-up → loadout → in-play usage)
through the real Character Sheet UI to catch ~95% of player-facing
bugs.  Specs are thin wrappers around a shared
`characterSpecFactory` that generates a canonical 7-test set per build
plus multiclass coverage.

When writing or extending E2E character build tests, **invoke the
`e2e-character-tests` skill**.  It defines the required-checks
standard, the spec template, the page-object API, and the
infra-vs-product-bug troubleshooting heuristics.  Reader-facing entry
point: [`docs/e2e/comprehensive-test-standard.md`](docs/e2e/comprehensive-test-standard.md).

**Effect verification is a first-class requirement.**  Every
`featuresMatrix` entry that points at a feature with a measurable
derived effect (passive bonus, advantage flag, toggle delta, attack
rider, resource cost, …) must attach at least one `EffectCheck` —
existence-only assertions are insufficient (standard check #22).  Use
the per-pick `pickedFeatureGrants` mechanism (Phase 11) and the
`build*Checks` helpers in
[`test/e2e/utils/tgttFeaturePools.ts`](test/e2e/utils/tgttFeaturePools.ts)
(auto-generated by `node scripts/genTgttPools.mjs`) to verify that
specialty / Battle Tactic / Metamagic / Invocation / Jester Act /
Trickster Trick / Precise Strike / Pact Boon / Dreamwalker call /
Weapon Mastery picks not only surface but actually do what they say
they do.

**No blind spots.**  Every spec includes **explicit** checks for every
feature picked, every milestone hit, every loadout change, every
signature toggle, every specialty / mastery / battle-tactic pick (plus
the parallel Metamagic / Invocation / Jester Act / Trickster Trick /
Precise Strike / Pact Boon / Dreamwalker pickers).  The `build*Checks`
helpers in `test/e2e/utils/tgttFeaturePools.ts` are the canonical DRY
surface — spread their output into `featuresMatrix` instead of
open-coding pools or per-pick effect probes.

**Post-test JSON export (automatic).**  The factory drops the final
`cs._state.toJson()` for every generated test (pass and fail) to
`test-results/exports-for-validation/<display-slug>/<title-slug>--<status>.json`
via an `afterEach` in `characterSpecFactory.ts`
(`_exportCharacterForValidation`).  Spec authors get the artifact for
free — no plumbing required.  Use it to manually load a build into the
live character sheet for visual / rendering validation the suite can't
probe directly.

### Detailed Reference Docs — Read Before Writing or Extending E2E Specs

Root: `.agents/skills/e2e-character-tests/references/`

|When to read|File|
|---|---|
|The 22 required checks every comprehensive spec must cover (or skip with reason); effect-verification doctrine|[standard.md](.agents/skills/e2e-character-tests/references/standard.md)|
|Copy-paste template + 10-step authoring checklist + per-pick effect probe checklist|[spec-template.md](.agents/skills/e2e-character-tests/references/spec-template.md)|
|Public method reference for CharacterBuilderPage / LevelUpPage / CharacterSheetPage|[page-objects.md](.agents/skills/e2e-character-tests/references/page-objects.md)|
|How CharacterSpec and MulticlassCharacterSpec become individual tests; effect-probe dispatch|[factory-tests.md](.agents/skills/e2e-character-tests/references/factory-tests.md)|
|Decision tree: infra failure (modal race, autoFill timing, "Target page closed") vs real product bug|[troubleshooting.md](.agents/skills/e2e-character-tests/references/troubleshooting.md)|
|Catalog of every TGTT character spec with build, level scope, "what it proves"|[docs/e2e/test-suite-catalog.md](docs/e2e/test-suite-catalog.md)|
|Running list of product bugs surfaced by the suite|[docs/charactersheet/known-bugs.md](docs/charactersheet/known-bugs.md)|
