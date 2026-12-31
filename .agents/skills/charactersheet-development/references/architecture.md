# Architecture Reference

## Contents
- Module Map
- Data Flow (Initialization, Update Cycle, Event Communication, Module Init Order)
- CSS Conventions
- Modals
- Data Validation Patterns
- State Serialization
- Key Integration Points
- Parsers
- FeatureEffectRegistry
- Global Dependencies
- Console Logging Convention

## Module Map

The Spells service supports `new CharacterSheetSpells(actorPage, {isHeadless:
true})` for detached actors. Gameplay hooks bind to `actorPage.getState()`,
but player document listeners, spell-panel rendering, slot recalculation on
render, and shared spell-view preferences are suppressed. Supply catalogs
with `setSpells()` and keep the actor page adapter's state-sensitive callbacks,
rendering, and persistence isolated; this option is not a license to reuse
the player's page or swap its `_state`.

Spell rarity/legality comes from the site's `TgttFilter.computeSpellMetadata()`,
not a second sheet dictionary or `SourceUtil` filter groups. `getFilteredSpellData()`
applies it after source filtering and subclass augmentation. The Spells module
imports `tgtt-filter.js` for its metadata; the sheet is excluded from that file's
site-wide toggle/observer initialization. Preserve unrelated subschools and
normalize metadata-only tags for the sheet's exact-value filter predicates.
With `thelemar_spellRarity` enabled, read-time projection resolves each spell's
trimmed, case-insensitive `name|source` against the full raw `_allSpells` catalog,
not the source-filtered picker pool. Stored metadata tags are a cache, not
authority over an exact catalog match. Unresolved identities use the incoming
spell's metadata; never borrow a same-name spell from another source. Projection
does not mutate saved spells or the catalog, and disabling the setting leaves
incoming tags untouched. Page `getSpellHoverLink()` projects before choosing
custom hover rendering. Native site headers read the same metadata helper
directly, keeping metadata tags separate from rendered school/ritual text.

Page owns Lore presentation and the shared condition picker. Lore rows consume
`getSkillBreakdown()` and `_formatModWithEffective(canonical ?? total, total)`;
`getSkillMod()` is not an intrinsic-only display shortcut. Passives come from
`getPassiveScore()`, not UI arithmetic. Keep temporary modifiers out of the
stored Lore bonus.

Page `_onAddCondition()` uses the native modal footer with list-only scrolling.
Overview and Combat pass the launching button as `focusRestoreTarget` because
touch activation may leave focus elsewhere. Calls without a button use the modal's fallback.
Guard optional Priority controls, reconcile selected conditions immediately
after filtering, and revalidate visibility/immunity at Apply. State refusal and
failed application remain visible; a repeat guard admits only one mutation.
Close cleanup belongs to the modal's close callback so Cancel, Escape and other
close paths all remove listeners and restore focus.

`CharacterSheetSimulacrum` owns the shared desktop/Play Mode actor card and
manager. Its creation preview only stages data; the spell transaction owns
payment/replacement/commit. Actor-backed records must never fall through to
generic editable HP, partial creature renderers or fabricated bestiary links.
The manager hydrates the persisted actor and lazily loads the actor bridge
after Page/Spells/Combat are available. Corrupt snapshots surface diagnostics,
not an original-character fallback; destroyed snapshots remain dismissible.

Companion controls are controller-owned presentation; canonical State remains
the statistics source, Rules parses supported formulas, and runtime owns actor
mutations. No record/schema changes. Public `showDiceResult({rollType, ...})`
transports a known Roll History type through the private result options to
`addRoll`; companion handlers supply their actual kind instead of classifying
arbitrary names. Omitted metadata preserves legacy title-based classification.

Page `_createCompanionRollControls` is shared by ordinary/grouped sheet cards,
Simulacrum cards/managers and the Play Mode drawer. Checks/damage are read-only
and must not rebuild casting DOM nodes. Manager mutations may rebuild
presentation but restore exact pool/target choices, search, disclosures, scroll
and keyed focus. Unavailable old choices remain explicit disabled placeholders,
not silent fallback choices. Preferences remain transient, not persisted schema.
Grouped sheet/drawer cards share individual and bulk HP controls; ordinary
Play Mode readiness is composed once and replaced on edits, not accumulated.

`CharacterSheetSimulacrumCast` wraps only the shared player `_castSpell`
Simulacrum route; Play Mode delegates that spell to the same entrypoint. Resolve
all prompts before recording synchronous payment/replacement deltas, then await
guarded owner persistence before publishing/refreshing. Journal scopes must not
cross an `await`: that would attribute unrelated concurrent edits to the cast.
Compensation targets captured raw data and ID-keyed records, never a State swap
or full-owner rollback. Page's narrow compensation hook repairs rescue/canonical
storage after failure, including a selection switch during the async write.
Laboratory repair reuses that hook with an exact `repairTransactionId` applied-
write predicate and field-scoped compensation on detached persisted data.
Do not treat an existing companion ID or actor revision as a payment receipt.
Gambler-sourced creation is explicitly refused before payment/receipt creation.

`CharacterSheetCompanionActor` is the explicit actor-page adapter. Hydrate it
with `{ownerPage, companionId}`, invoke its cast methods or `run(operation)`,
and await commit/persistence. It allowlists actor-bound Page helpers rather
than delegating unknown mutable callbacks to the owner. Combat also accepts
`{isHeadless: true}` to omit listener installation; the bridge suppresses its
player-facing renderers. Managed ally effects use a separate `targetState`
parameter on the shared effect application path, never a State swap.

```
CharacterSheetPage (charactersheet.js, ~6,500 lines)
│   Entry point & orchestrator. Loads all data, initializes modules,
│   manages save/load, routes events.
│
├── CharacterSheetState (charactersheet-state.js, ~23,400 lines)
│   Single source of truth. All character data + computed values.
│   Contains: parsers, FeatureEffectRegistry, ACTIVE_STATE_TYPES,
│   getFeatureCalculations(), all getter/setter pairs.
│
├── CharacterSheetBuilder (charactersheet-builder.js, ~6,500 lines)
│   Character creation wizard (multi-step): race, class, abilities,
│   background, feats, proficiencies, spells.
│   Uses: ClassUtils, SpellPicker
│
├── CharacterSheetLevelUp (charactersheet-levelup.js, ~4,000 lines)
│   Single-level advancement. HP, ASI/feat, subclass, spells,
│   optional features, expertise, languages.
│   Uses: ClassUtils, SpellPicker
│   NOTE: Active refactor — helpers being extracted to ClassUtils.
│
├── CharacterSheetQuickBuild (charactersheet-quickbuild.js, ~3,000 lines)
│   Ordered multi-level advancement from Builder or the header.
│   Uses: ClassUtils, SpellPicker, LevelUp, ProgressionReview, Page commit
│
├── CharacterSheetCombat (charactersheet-combat.js, ~3,900 lines)
│   Attacks, damage, initiative, death saves, conditions,
│   concentration, combat methods (Thelemar), turn action tracking.
│   `_getAttackDamageExpression()` selects the badge/roller's common base
│   expression, including live hands/shield, Monk and upgrade substitution.
│   State's auto-attack builder remains a descriptor: NPC export applies its
│   own upgrade step. Preserve explicit/custom damage expressions.
│
├── CharacterSheetSpells (charactersheet-spells.js, ~3,300 lines)
│   Spell slots, known/prepared/cantrip tracking, casting,
│   ritual casting, spell rarity (Thelemar).
│
├── CharacterSheetPowers (charactersheet-powers.js, ~800 lines)
│   The Powers tab for psionic manifesters (MCDM Talent). Manifesting
│   stats, strain tracker, active manifestations, learning tracker, the
│   powers list grouped by order, and the manifest dialog (order stepper,
│   mode, Psionic Exertion, auto-derived manifestation score). Reads the
│   `getKnownPowers()` projection; never writes the pick list, which the
│   shared optional-feature picker owns. Tab self-hides for non-psions.
│
├── CharacterSheetInventory (charactersheet-inventory.js, ~2,300 lines)
│   Items, equipment, attunement (max 3), encumbrance, currency,
│   charges, consumables, pagination. Create/Modify takes an initial
│   rendered form snapshot, diffs rebuilt fields, and merges only those
│   differences into `getItemRaw()`; catalog clones copy the normalized
│   raw entity first. Keep operational power IDs and attached-spell-derived
│   powers in sync, without copying wrapper links or generated identities.
│   Explicit reference-only powers stay inert even with charges or uses;
│   missing flags and prose-derived powers retain legacy resource inference.
│   The modal's Save path awaits persistence before success feedback; failed
│   writes restore the pre-edit state and rescue mirror while retaining the draft.
│
├── CharacterSheetFeatures (charactersheet-features.js, ~1,600 lines)
│   Feature display, resource pip tracking, feat picker,
│   description lookup. `_getFeatureDisplayType()` classifies the class list,
│   Overview summary and expanded modal consistently. Explicit species,
│   background, feat and unrelated/manual categories take precedence;
│   untyped class rows require provenance, never a level alone. Stored
│   descriptions precede entries and an unambiguous source/owner catalog
│   match. Display merging happens before summary caps/counts, not in state.
│
├── CharacterSheetRest (charactersheet-rest.js, ~630 lines)
│   Short rest (hit dice spending), long rest (full recovery),
│   condition removal, spell slot restoration.
│
├── CharacterSheetCustomAbilities (charactersheet-customabilities.js, ~800 lines)
│   Custom homebrew abilities with icons, categories, effects.
│
├── CharacterSheetMaterials (charactersheet-materials.js, ~700 lines)
│   Thelemar item materials — the fourth item-shaping axis, orthogonal to
│   Upgrades / Crafting / Custom items. 72 `itemMaterial` entities, six
│   tri-state axes, 33 structured effect types, an 11-step damage die
│   ladder, density-derived weight and per-pound value. Stored as a
│   non-destructive {name, source} ref; resolved at read time by
│   `projectItemMaterial()` inside `getItems()`. Use `getItemRaw()` for
│   unprojected reads. See docs/charactersheet/21-item-materials.md.
│
├── CharacterSheetNpcExporter (charactersheet-npc-exporter.js, ~1,500 lines, all static)
│   Convert character to 5etools monster statblock JSON.
│
├── CharacterSheetExport (charactersheet-export.js, ~320 lines)
│   JSON import/export, print/PDF entry points, delegates to NpcExporter.
│   Import requests `{isMinHeight0:true, hasFooter:true}`: eleModalInner
│   scrolls the form and eleModalFooter holds confirmation actions. Keep
│   charsheet__import-* styles isolated; canonical import/persistence is unchanged.
│
├── CharacterSheetPdf (charactersheet-pdf.js)
│   Print-optimized self-contained HTML (browser Save as PDF). Notes,
│   appearance/portrait, resources, custom abilities, TGTT, companions.
│
├── CharacterSheetProgression (charactersheet-progression.js)
│   Shared progression manifest + versioned decision-ledger contract. Discovers
│   skipped opportunities, validates choices, preserves semantic identity across
│   timeline reorder, and projects decisions to legacy `choices`. Every decision
│   type must have a `DECISION_ADAPTERS` entry declaring discovery, editor,
│   validation, mechanics, and projection; manifest construction rejects missing
│   adapters so new progression families cannot become silently read-only.
│
├── CharacterSheetArtificerPlans / CharacterSheetArtificerPlanPicker
│   Authoritative EFA Replicate Magic Item plan-table parser, stable plan-slot
│   projection, validation/receipt contract, and shared searchable picker.
│   These modules own plan decisions only and never mutate inventory.
│
├── CharacterSheetRespecEngine (charactersheet-respec-engine.js)
│   Isolated candidate transaction: validate, review, guarded Apply,
│   Cancel, and one-step Undo.
│
├── CharacterSheetRespec (charactersheet-respec.js)
│   Draft workspace for level/base decisions, historical class reassignment,
│   cascade repair, permanent spell choices, and responsive review/apply UI.
│   See docs/charactersheet/22-respec.md.
│
├── CharacterSheetLayout (charactersheet-layout.js, ~800 lines)
│   Drag-drop section reordering, layout persistence.
│
├── CharacterSheetNotes (charactersheet-notes.js, ~500 lines)
│   Sticky notes per entity and per tab (5 colors).
│
├── CharacterSheetPlayMode (charactersheet-playmode.js, ~1,860 lines)
│   Intent-based alternative UI for gameplay. Togglable view mode.
│   Status bar, character panel, actions hub, 6 drawers,
│   favorites, action economy, smart damage flow, upcast picker,
│   rest preview, activity feed, combat tracker, concentration checks.
│   Reads from same state, delegates all mutations to existing modules.
│
├── CharacterSheetSpellPicker (charactersheet-spell-picker.js, ~1,200 lines, all static)
│   Reusable spell selection UI for Builder, LevelUp, QuickBuild.
│
├── Spawner (charactersheet-spawn.js / -prompts.js / -autofill.js / -drivers.js)
│   Builds a complete character from a spec string ("cleric/tempest/9/dwarf")
│   by driving the REAL Builder + Quick Build engines — no parallel build path.
│   Surfaces: right-click New Character, ?spawn= URL, charSheet.spawn(),
│   `npm run spawn`. See docs/charactersheet/15-spawn-test-characters.md.
│
├── charactersheet-buffpicker-helpers.js (~170 lines, pure functions)
│   No-DOM helpers backing the Apply Buff modal: categorise, chip,
│   duration format, active-detection. Imported by charactersheet.js.
│
└── CharacterSheetClassUtils (charactersheet-class-utils.js, ~1,800 lines, all static)
    Shared helpers: ASI levels, subclass levels, hit die, spell ability,
    feature options, expertise parsing, language grants.
    Growing as methods are extracted from LevelUp.
```

For improvement slots, `getImprovementOpportunity` receives the resolved
`classFeatures` catalog to verify TGTT 2024 classes' authored cross-source
PHB and XPHB references by exact name, class, class source, feature source and
level. Owner-source equality or an XPHB-only exception is insufficient:
TGTT Sorcerer intentionally references PHB improvements. Level Up and Quick
Build share this discovery path, including special Fighter/Rogue slots and
level-19 Epic Boon precedence.
`getImprovementFeatDecisionKey` gives repeatable feats a stable
per-class-level owner matching the progression manifest; Level Up and Quick
Build pass it into `addFeat`. Stored feat effects and Respec removal use the
specific feat ID, not a name/source-only match.
The Features-tab picker matches known feats by name and source, retains the
Add action for repeatable feats, and gives each manual repeat its own unplaced
decision key so it cannot collide with a level-granted copy.

`applyClassAsi()` is the shared ordinary-ASI writer. Fresh tracking-feature
insertion gates the base-score writes; the existing decision receipt records
actual capped `before`, `after` and `amount`, including zero. Both wizards
persist that returned decision, and replay retains its original receipt.
Respec reverses these actual deltas, not the authored allocation. Unproven
legacy ordinary replacements refuse only that targeted operation with
recovery guidance; unrelated edits remain available.

Score provenance is not roll-modifier math. `getAbilityScoreBreakdown()` reads
existing receipts and each exact feat wrapper's applied deltas, separates
acquisitions, and reconciles numeric components to the current score without
mutating history. An own numeric zero is evidence; an empty map is not.
Unproven gains remain `null` and render separately under Sources with unrecorded
amounts; proven zero renders `+0`, with evidenced cap context when available.
Score before recorded increases is the current stored base minus verified
increases, not a proved original allocation. Saved bonus (history incomplete)
identifies an unattributed live bonus. The shared incomplete-history note is
visible for either label. Starting score
requires Builder's actual creation snapshot to reconcile with every proven
base acquisition. Builder passes ephemeral actual origin observations to
canonical sync; fixed/chosen/Tasha/subrace/background writes become
`abilityBonusDelta` effects in existing origin receipts. Observed root receipts
cover the current allocation and supersede retained child mirrors only for the
read-side projection. Feat transitions capture actual before/after and the
writer-supplied request/maximum, never final-score subtraction. Shared exact
owner resolution permits unique unkeyed parent matches but never guesses a
repeat's level; independently proven own amounts remain numeric when placement
is unrecorded. Optional item-source metadata comes from inventory's
existing eligibility/precedence pass: name actual additive contributors and
only an effective static winner, without rescanning inventory or changing
math. Manager and Play Mode share this projection. Whole-block hover/focus
(score-summary/result wrappers in hero/edit views) opens one popover, while
only the existing score button pins/unpins. Native titles within that area
are removed; card/modifier rolls and independent save/skill controls remain.
On native popover closing, suppress focus-triggered reopening for the restoration
microtask only. Close/Escape must remain dismissed when the browser returns focus
to the score; subsequent intentional focus, hover, and pinning still work.

The score, bonus breakdown and effective maximum share
`_getPrimalChampionDescriptor()`: exact PHB24, XPHB25, and TGTT's inherited
XPHB25. Positive cap-off grants never lower an already-over-cap score; cap-on
preserves the raw +4/item/static/global-clamp/active-state/damage order.
Unresolved source evidence retains provisional compatibility numbers and
recovery guidance, never an inferred edition. This does not recurse through
`getFeatureCalculations()`.

Feat ability discovery, rendering, completion and mechanics share ClassUtils'
`getFeatAbilityOptions()`, `resolveFeatAbilityChoice()` and
`renderFeatAbilityChoices()`. Authored alternatives are exclusive; the XPHB ASI
supports either +2 to one score or +1 to two distinct scores. Legacy scalar
`choices.ability` remains valid; multi-picks use the ordinary ASI allocation
map with `abilityOption` identifying the authored alternative. Changing modes
clears prior picks. Progression and Respec use the acquisition's actual capped
ability deltas, including zero, rather than reversing the authored amount.
An entirely unpicked staged feat can retain an unresolved required child, but
cannot be applied until that choice is complete.

## Data Flow

### Initialization
1. `charactersheet.html` loaded
2. `CharacterSheetPage.pInit()` fires
3. Parallel data load from 12+ JSON sources (races, classes, spells, items, feats, backgrounds, optional features, etc.)
4. Brew data merged into `this._classes` / `this._subclasses` / etc. (`_mergeBrewData`)
5. **`_copy` resolution and class-catalog registration**: every entry in `this._subclasses` and `this._classes` that carries a `_copy` block is merged in place via `DataUtil.subclass.pMergeCopy` / `DataUtil.class.pMergeCopy`. The fully merged class list is then registered on `CharacterSheetState` before Builder can mutate it, so base-class `additionalSpells` grants work on the first build-time effect pass rather than only after save/reload reconciliation. This also gives TGTT subclasses like Chronurgy Magic and Divine Soul their inherited `additionalSpells` blocks — without this step, spell pickers silently miss subclass-granted spells (Gift of Alacrity, Guidance, etc.). Runs AFTER brew merge so brew-added entities are included, BEFORE state setup so progression code sees fully merged data. As defense-in-depth, `globalThis._charSheetSubclassMergePool` is set to `this._subclasses` immediately after the eager merge so `CharacterSheetClassUtils.resolveFullSubclass` can lazy-merge any entry that still arrives with an unresolved `_copy` at picker call time; the recovery is announced via a single `[CharSheet][Phase7]` console.warn so the silent failure surfaces.
6. Sub-modules instantiated with error isolation (try/catch per module)
7. The fully merged spell and class catalogs are injected into `CharacterSheetState` before any URL character load, spawn, Builder, Level Up, or Quick Build flow. Base-class `additionalSpells` reconciliation requires both catalogs: class data identifies the grant and spell data supplies canonical source/level metadata. `CharacterSheetRespecEngine.begin()` mirrors both catalogs into its isolated candidate before loading the draft snapshot.
8. The URL-selected character, if any, is loaded from IndexedDB
9. UI rendered
   - After the async character load commits, the saved-character selector's
     value must be set to the loaded ID (not just its displayed name); a
     mirror-recovered character missing from the initial list needs an option.
10. The page-wide active tab is restored from synchronous page-scoped storage after
   character-dependent tab visibility is finalized. Missing or hidden saved tabs
   fall back to Overview; tab preference is never serialized into character data.

### Verified public books (standalone Sheet)

`charactersheet.js` opts into `BrewPublicCache` **before** navigation calls
both shared loaders' `pInit()`. Their preparation is shared. Keep the scoped
`brewContext` through `DataUtil.pLoadByMeta` for dependencies, includes and
other sources, including nested parents. Resolve site first, then existing
prerelease, prerelease index, existing brew, brew index. Preserve installed
before index order. Direct download counts alone never prove a working merge.

`js/utils-brew/utils-brew-public-cache.js` owns the base-path-scoped IndexedDB,
separate from `StorageUtil`. Only immutable, credential-free public response
text and manifests go there. A compatibility digest covers ordered URLs and
the actual local/installed inputs. The active and staged manifests share
SHA-256-addressed bodies. Revision checks, pruning and publication share one
transaction; clear advances the revision too. Keep save headroom and never
evict other data. No service worker is required.

The refresh only downloads/checks raw inputs (four requests at a time,
15 seconds per file, 60 seconds overall). It must not run the live merge or
extend blocklists. Verify updates on a fresh open. A failed staged projection
restarts before UI or character activation, skipping the rejected revision
so no mutated renderer state survives. Only `pAcceptSheetCatalog` authorizes
publication; a failed merge can return independent books for this tab but
still reports `processing: "failed"`.

Inspect `BrewUtil2.getPublicBookCacheStatus()` after `window.charSheet`:
`source` is pinned (`network` / `active` / `staged`); `phase` can progress
through `loading`, `saving`, `checking` to `ready`, `staged`, `failed`,
`cleared` or `disabled`. `recovered` is a successful cold retry probe, **not**
a saved set. `files` counts active responses; `bytes` counts distinct stored
response bytes across both sets. Check `reason`, `failedSource`, `failedFile`
and both utilities' `getLocalBrewLoadStatus()` for failures. Regression:
`test/e2e/specs/character-public-books.spec.ts` uses a fresh Chromium context,
intercepted public responses, no HTTP cache and blocked service workers.

### Update Cycle
```
User action → Module event handler → state.setX() → module.render() → page.saveCharacter()
```

No reactive system — renders are explicit. Related modules re-render together (e.g., adding a feature triggers combat + features re-render).

Page resource controls use `_pRunResourceAction` for per-load duplicate
suppression. Check `owner.isCurrent()` and the original price after choices;
mutate through the existing exact-ID writer, then await `_pFinishResourceAction`.
It does the synchronous follow-up and guarded save, reporting the original
balance change separately from persistence. A `handledByPage` result requires
no second action charge, refresh or save in Combat. Detached companion roll
hooks stage changes for the owning actor operation, never the player's save.

`page._refreshResourceDisplays()` is render-only. It synchronizes Overview,
Features, Combat resources/actions, stamina and dependent custom counters, plus
active Play Mode. Do not substitute `_renderCharacter()` or `Combat.render()`:
full Combat rendering clears an armed blade-cantrip rider and post-attack offer.
Keep persistence outside the helper so existing transactions do not save twice.

For inspection only, `state.getResourcePoolSnapshot()` delegates to
`CharacterSheetState.projectResourcePools(rawActor)` without grant repairs.
Count matching linked counters once, never join by name, and withhold
`unresolved` rows. This is stored evidence only, not a substitute for
`getResources()` in grant reconciliation or for spend/recovery eligibility.

Blade-cantrip buttons and the Spells cast bridge share Combat's
`_canChannelSpellThroughAttack()`. It accepts canonical melee mode even when the
weapon also lists a thrown range, while preserving legacy manual rows and
excluding actual ranged/spell/unarmed/natural attacks. Doubleshot retains its
separate existing `_isMeleeWeaponAttack()` interpretation.

### Sheet interaction costs

Class feature cards and Combat's action economy each resolve activatable
entries once per synchronous list pass. Pass those entries to Page's
`_getActivatableAbilityForFeature`; never retain them for the next render
or a click. Resource ownership and availability can change between events.

`_initDicePicker` warms Web Audio on the first gesture only if animated
dice and their sound are enabled, matching `pAnimateDiceSpec`. Enabling
them later warms audio on the settings change. Avoid allocating an audio
context on an unrelated tab or keyboard gesture for silent rolls.

Add Item and Add Spell bind search and popover listeners through
`FilterPickerHelpers.bindPickerEvents` with a modal-local `AbortSignal`.
Abort on close; queued frames must not redraw a detached or reopened picker.
Measure the resulting view **and** independent persistence where applicable
with `scripts/perf/measure-sheet-actions.mjs` (see `scripts/perf/README.md`).

### Page-owned character lifecycle

`CharacterSheetControl` adapts `createRecordControl({kind: "sheet", id})`.
One editor per stable ID, never per browser or display name. Use `_editing.token()`
to admit an action and recheck that token plus load generation after waits.
Only already admitted writes and editor startup may use `_editing.owns(signal, id)`
while loading or draining. Track pending writes through `_editing.track()`.
Never queue a prospective editor, apply transfers or repairs from a viewer,
or serialize a viewer in place of the raw `_readableRecord` for JSON export.
For a newly generated ID, enter `_pCreateNewCharacter` before resetting State.
Staged switches retain the old grant until the new actor can be published.

Page alone remembers the last successful saved activation. Plain startup
uses `_pLoadCharacter()` with the original navigation generation and checks
the remembered ID again before publication. A present `id`, `spawn` or
`spawnJson` parameter (including an empty one) suppresses automatic selection.
`_guardPendingReopen()` yields to manual input; never create a predecessor
draft just to load a saved character. Keep `charsheet-reopen-last-character`
(`"false"` opts out) and `charsheet-last-character-id` (raw ID) outside
`StorageUtil`, exports and State. Only an active draft/copy's **first**
accepted save counts as activation; a failed write invalidates its pristine
signature, not its draft identity. Later autosaves never move the pointer.
Committed deletion and confirmed absence retire only a matching pointer.

`CharacterSheetLibrary.pShow()` renders the Page's `_getCharacterLibraryView()`
without loading State per row. The device toggle calls `_setReopenPreference()`,
shared with start and Settings. Rendering reads `_savedCharacters`, live identity,
and exportable mirrors (including tracked mirror-only first saves); search only
filters DOM rows. `_pRunCharacterLibraryCommand()` rechecks the displayed ID,
source and snapshot. Inactive export/duplicate use locked raw data, **not**
`_pLoadCharacter()` or `addCharacter()`; those would activate, migrate or
consume queued transfers. The copy gets a fresh ID and save revision. Both
delete flows compare the canonical and mirror snapshots inside the lock after
confirmation, before staging any marker. Keep the header trigger outside the
mobile-collapsed icon group and the Sheet's relative import map in sync.

New/no-character initialization and unresolved URL IDs open a pristine,
ID-bearing draft. Page tracks its normalized reset/render snapshot in memory;
only automatic preservation paths (New/switch/unload and pre-duplicate,
import or spawn) may skip that unchanged draft.
All normal mutation saves and explicit `saveCharacter()` requests remain real
writes, including unnamed, partial and defaults-only characters. The saved
dropdown comes from `_savedCharacters`, never State's current-only
`getAllCharacters()`. Builder reset reuses `resetSelections()` and its existing
step render. Blank drafts clear the URL's `id`.

`_pWithCharacterStorageLock()` serializes Page roster reads/writes using the
`charsheet-characters` Web Lock. An in-process queue is not write authority.
Acquire grants for inactive targets before taking this short lock. Compare
the targeted row to `_activeCharacterRecord`, preserve fresh sibling rows,
check deletion markers, reread the write and only then notify viewers.
Never trust a timestamp or revision alone. Only the sync mirror carries
`_recoveryBases` (the accepted and possibly in-flight payloads); check an
exact base before promotion, keep ambiguous copies exportable, and never
clear a later queued rescue. Save-before-leaving rechecks concurrent edits before switching
and stops with feedback if the character keeps changing.

Normal/bulk deletion use `_pDeleteCharacters()` with the confirmed exact ID set
and a fresh locked roster. Compact `charsheet-deleted__<id>` markers are staged
before canonical removal; staging/canonical failure rolls them back without
removing existing rescues. Marker plus absent canonical row prevents
resurrection; marker plus surviving row is an interrupted deletion and does not
invalidate that character. Markers are intentionally retained until explicit
site-storage clearing, without a TTL that could unblock a stale open tab.
Queue cleanup failure after deletion is an explicit partial outcome.

Navigation generations start before save awaits. New/reset, import/duplicate
and committed deletion invalidate older loads. Load stages transfers into an
isolated State, then rechecks identity/deletion and the canonical/mirror snapshot
under the roster lock before publication; changed records are reread with a
bounded retry. Never hold this lock across a modal or a nested save. Failed
saves keep the sheet/selection and block navigation. Export/Import callers check
Page's false result before closing a dialog or announcing success.

Check `getMissingClassRules()` on the raw winning snapshot or import **before**
`loadFromJson()` (even isolated transfer State migrates and recalculates).
The dialog and Play Mode share `CharacterSheetExport._importCharacterData()`:
unwrap flat, `character` or `version`/`data` input once, check the inner character
and stage migrations off the live sheet. Use `getSubclassFromFeatures()` to
predict missing-field repairs and `findSubclassForReconciliation()` for the same
source-qualified catalog lookup as feature reconciliation. Only a unique alias
on the matching parent edition counts, never a name-only picker fallback or a
loader success flag. An exact full name and source on a homebrew parent can
select the unique original among other-edition copies. A blocked load never becomes active. Recheck
on each attempt, live transfer, save and unload; don't cache a failure by ID.

The Spawner's pre-build preservation uses `_pSaveBeforeLeavingCharacter()` and
aborts on failure; its Builder/final saves remain explicit. Failed duplicates
render the copy before persistence so the visible sheet matches the retryable
State. `addCharacter()` assigns the committed new ID to an isolated imported
State even if navigation prevents activation. Export checks that exact ID before
its final save and retains it for a failed-save retry within the same dialog,
without re-adding the import or saving an unrelated selection.

### Cross-Page Entity Transfers

The Items and Spells pages never rewrite a saved character document directly.
Their `CharacterSheetItemTransfer` / `CharacterSheetSpellTransfer` adapters use
the shared `CharacterSheetEntityTransfer` transport for durable queueing,
locking, `BroadcastChannel` notification, rollback, applied-ID idempotency, and
acknowledgement. The Character Sheet consumes pending operations on character
load or live notification, applies them through the appropriate state API,
re-renders, saves, and only then acknowledges newly applied transfers. Failed or
malformed operations roll state back and remain queued. Adapters retain separate
storage keys and channels, so the existing Items-page public behavior is
unchanged. Live notifications retain their target character ID through the
serialized worker and apply into an isolated state copy. If the active character
changes while transfer I/O is pending, the staged result is discarded and the
queue remains pending. Same-character edits are detected by comparing the live
state with the staging snapshot; the transfer is rebased onto the latest state
before commit, with repeated conflicts surfaced while leaving the queue intact.
Character loading uses the same isolation plus a monotonically increasing load
generation, so an older load cannot mutate, render, save, or acknowledge after a
newer load starts.

### Event Communication

- **Vanilla DOM events**: Handlers bound via `element.addEventListener("click", handler)`. Event delegation uses `e.target.closest(".selector")` pattern.
- **No pub-sub or custom events**: State changes are direct method calls (`this._state.setName(x)`)
- **Manual re-renders**: Modules call `_renderXxx()` — forgetting is a common source of stale UI bugs
- **Toast notifications**: `JqueryUtil.doToast({type: "success", content: "..."})` for user feedback (site-wide utility, not jQuery-dependent despite the name)
- **HTML generation**: `e_({outer: \`<button class="btn">...</button>\`})` for single elements, `ee\`<div>...</div>\`` tagged template for complex HTML. `insertAdjacentHTML()` for appending HTML strings.
- **Top-level tabs**: Route both click-driven and programmatic navigation through
  `CharacterSheetPage.switchToTab()`. It owns active classes, pane display, and
  page-wide persistence; mobile delegates to the same real tab controls.

### Module Init Order

Modules are initialized sequentially with try/catch isolation (one failing doesn't break others):
1. Builder (first — needs class/race data)
2. LevelUp
3. Spells (needs DataUtil for spell filtering)
4. Combat
5. Features (needs class data loaded)
6. Inventory
7. Rest
8. Custom Abilities
9. Layout, Export, Notes, Respec

### CSS Conventions

BEM-like naming: `.charsheet__element--modifier`
- Layout: `.charsheet__main-header`, `.charsheet__tab-content`
- Buttons: `.charsheet__icon-btn--danger`, `.charsheet__toggle-btn--active`
- Utility classes from 5etools: `.ve-flex-col`, `.w-100`, `.no-wrap`, `.my-0`
- Four stylesheets: `charactersheet.css` (layout/main sheet), `charactersheet-modern.css`
  (design tokens + aesthetics), `charactersheet-playmode.css` (Alt View / `pm-*`),
  `charactersheet-mobile.css` (phones — see below).

#### The mobile layer

`charactersheet-mobile.css` + `js/charactersheet/charactersheet-mobile.js` form a
**shell around the desktop sheet**, not a second sheet. Fourteen rules govern it:

1. **The gate is a posture, not a width.** Both the CSS media query and
   `CharacterSheetMobile.isMobile()` fire on
   `(max-width: 768px), (max-height: 480px) and (orientation: landscape)`
   (CSS adds `(pointer: coarse)`; JS adds a real touch check). Width alone
   excluded phones in landscape, which are 844px wide — the mobile layer used to
   switch itself off on rotation.
2. **Delegate; never reimplement.** Mobile affordances click the real controls
   (`_executeFabAction` → `#charsheet-btn-short-rest`; the tab sheet → the real
   `<a href="#charsheet-tab-…">`). No parallel resource logic, so
   `CharacterSheetState` stays the single source of truth and the existing tests
   keep covering the real path.
3. **Rearrange, never shrink.** The tab bar shows five play tabs (Overview,
   Combat, Spells, Inventory, Features) and moves the rest into a "More" bottom
   sheet. `CharacterSheetMobile.partitionTabs(hrefs)` is a pure static so the
   "no tab is dropped" invariant is testable without a DOM
   (`test/jest/charactersheet/MobileTabOverflow.test.js`).
4. **A modal is a mode.** While `body.ve-ui-modal__body-active` is set, the tab
   bar drops to `--cs-z-sticky`, and the FAB and status strip hide. Padding the
   modal scroller is not sufficient — the footer is a *sibling* of the scroller,
   so the primary action was the one thing left under the bar.
5. **The status strip is a mirror.** `#charsheet-mobile-status` pins HP, AC, the
   next spendable slot and the next available class resource above the tab bar.
   Each segment is a descriptor in `CharacterSheetMobile._STATUS_SEGMENTS` with a
   `read()` that returns a render model or `null` (→ segment hides) and an
   `activate()` that clicks the real control. Class-agnostic by construction: a
   Champion Fighter yields no Slots segment, a Warlock yields `Pact`, from the
   same scan. Policy lives in the pure statics `readVitalState()` and
   `pickSlotLevel()`, tested in
   `test/jest/charactersheet/MobileStatusStrip.test.js`. Sync is driven by one
   debounced `MutationObserver` over `.charsheet-page` plus `input`/`change`
   listeners — `.value` writes mutate a property, which the observer cannot see.
   The strip is appended to `<body>`, outside the observed subtree, so it cannot
   observe itself. A separate `ResizeObserver` measures the tab bar and strip
   border boxes into `--cs-tabbar-height` and `--cs-status-height` (safe area
   already included). Quick Actions clears both, without changing stacking.
   Keep the fixed controls within `visualViewport`: at large text sizes the
   layout viewport can be substantially larger. Teardown removes the offsets.
6. **`max-height` is a transition device, never a resting state.**
   `_initCollapsibleSections()` wraps each section's content and animates it with
   `max-height`; an expanded wrapper must rest at `none`. Pinning it to a pixel
   value clips whatever renders *later* — silently, with no scrollbar and no
   error — and most of this sheet's content renders after init. Two traps:
   inactive tab panes are `display: none` at init, so their `scrollHeight` reads
   0; and `transitionend` never fires under `prefers-reduced-motion`. Hence
   `_releaseMaxHeight(section, contentWrapper)` restores `none` on
   `transitionend` **or** after `_MAX_HEIGHT_RELEASE_MS` (400ms), whichever
   comes first, ignoring transitions bubbling from descendants and bailing if
   the section was re-collapsed meanwhile. Regression-tested in
   `test/jest/charactersheet/MobileSectionMaxHeight.test.js`.
   A related ceiling: the collapse mechanism returns early on a section with no
   `.charsheet__section-title`, so Overview's four largest blocks (HP, combat
   stats, survival, core stats — ~1,170px) structurally cannot collapse. That is
   a known limit, not a bug to route around.
7. **Touch targets are sized by neighbour distance, not by preference.** Hit
   areas expand with a transparent `::after` overlay — glyphicons own `::before`
   — and each is capped just under its control's pitch, because an oversized
   target turns a small-target problem into a *wrong-target* problem, which is
   worse. Spell-slot pips: 24px on a 25.6px pitch. Death-save checkboxes: 26px
   on a 28px pitch. Isolated icons (the section-edit pencil) get the full 44px.
   Verified with `elementFromPoint` across every tab — zero misfires. Every
   hover-only affordance touched here also carries `:focus-visible`.
8. **The long-press menu *discovers*; it does not describe.** For rows with no
   bespoke branch, `_buildRowActionItems(row, {skipSelector})` scans the row's
   own `<button>`s and builds one entry per rendered control, labelled by
   `deriveActionLabel` (`title` → `aria-label` → text → class-derived). This
   replaced hardcoded selector lists that named DOM which never existed
   (`__inventory-equip`, `__resource-reset`, `__resource-edit`, …), and it is the
   only approach that survives the two row types naming their controls
   incompatibly — inventory renders icon-only buttons carrying `title`, resources
   render `__resource-use-btn` with visible text and no `title`. It also surfaces
   `title` text a touch user can never hover to read. A nameless entry is
   *skipped* deliberately: `deriveActionLabel` returning `null` is correct, since
   an unlabelled menu row is worse than none and the button is still tappable.
   Spell rows combine both: `_buildCastOptionItems` (which knows slot levels,
   ritual and metamagic) owns casting, and discovery supplies the rest with
   `skipSelector: "[class*='charsheet__spell-cast']"`. Without that supplement a
   spell offering no cast options — an innate grant, an at-will — produced an
   *empty* menu, and an empty menu makes long-press a dead gesture on a row that
   advertises one.
9. **Every selector the mobile layer names must exist.**
   `test/jest/charactersheet/MobileSelectorIntegrity.test.js` greps every
   `.charsheet__*` class used by `charactersheet-mobile.{js,css}` and asserts it
   is authored somewhere real. It found 8 phantoms on first run, beyond the 8
   found by hand — including a horizontally-scrolling spell-slot grid that styled
   nothing on any screen. **The corpus must include `charactersheet.html`**:
   scanning only `js/` manufactures false positives, because classes such as
   `.charsheet__combat-stat--clickable` are authored in markup.
10. **Suppress the synthetic post-press click narrowly.** `touchend` is followed
    by a synthetic `click` that `preventDefault()` cannot stop, so a capture-phase
    blocker swallows it. That blocker must be scoped to the pressed row and must
    always let `.charsheet-mobile__context-menu` through. A blanket `once: true`
    listener eats whichever click arrives first within its 500ms window — on a
    phone that is usually the user's immediate tap on the menu the press just
    opened, so their first choice silently does nothing.
11. **First run is a startup decision, not an ID or level check.**
    Page calls `_initFirstRun()` for an editable startup draft after initial
    render and tab restoration. Keep its normalized signature check:
    `hasCurrentCharacter()` includes drafts, and a saved level-zero character
    is not a draft. The single `#charsheet-first-run` precedes the management
    toolbar in DOM and Tab order. Resume uses the newest local `_savedAt` and
    guarded selection by ID. Only phones hide the empty sheet. Scroll the
    mobile tab strip itself, not `scrollIntoView()` on the active tab; the
    latter can move sequential keyboard navigation past the start choices.
    Do not re-open the actions on resize, edits or failed saves. Cancelling
    Import leaves them open; starting blank does not save a record.
12. **The primary tab budget adapts by capability.** Four stable slots are
    Overview, Combat, Inventory, and Features. The fifth resolves through the
    currently available Spells, Powers, or Abilities surface; every other
    available authored tab remains in More. `resolvePrimaryTabHrefs()` and
    `partitionTabs()` are pure policy helpers, while `_syncTabOverflow()` rebuilds
    the More destinations from live visibility so no dead or dropped tab survives
    a character switch.
13. **Dense surfaces need retrieval and disclosure, not smaller controls.**
    Spells reuses `CharacterSheetSpells`' existing `_spellFilter` and
    `_spellLevelFilter` state through a visible search/level/reset row, including
    an explicit filter-empty recovery. Combat sections declare semantic
    `data-mobile-section-role` values: active play and resource surfaces remain
    open, while duplicate/reference surfaces default collapsed and retain the
    user's persisted override.
14. **Resource promotion is renderer metadata, never class logic or DOM order.**
    Shared Features, Overview, and Combat renderers publish
    `data-mobile-resource-priority`, availability, and the real action target.
    `rankResourceCandidates()` selects the highest-priority available candidate,
    skips spent/disabled rows, and delegates activation to its existing control.
    Synthetic combat resources use the same contract; the mobile module never
    branches on class, subclass, or feature names.

Form controls on mobile take a 16px **floor**
(`max(16px, calc(var(--cs-text-sm) * var(--cs-text-scale)))`) rather than a flat
16px, so Safari's one-way auto-zoom is avoided without disabling the page's own
text-size feature.

**Header and Roll Log.** Page `_toggleSecondaryHeader()` keeps More's
`aria-expanded` and `charsheet__header-row--collapsed` in sync on toggle,
forced expansion and preference restore. Read the row class
on mobile entry as well as on mutations: More can already be open on desktop
or restored from storage. The secondary row grows to its content. The closed
Roll History wrapper is inert and clips its translated child locally. Opening
focuses Close; closing returns focus to `#charsheet-btn-rolllog`, or to More
if the phone layout has since folded the launcher away. The phone log
uses the measured tab-bar height (including the safe area), not a fixed footer
estimate. Only the entry list scrolls.

For phone overflow, compare `document.documentElement.scrollWidth` with
`clientWidth` and check `visualViewport.pageLeft` and real taps. Chromium can
pan without changing `scrollX`, then retain magnification after a resize.
Do not attribute overflow to the furthest offscreen rectangle: the fixed log
can reflect a too-wide Overview. Check Jumps/Carry, Hit Dice, ability cells,
section headings and the Bloodied badge after damage. `mobile-sheet-controls.spec.ts`
exercises these paths and the desktop → phone transition at enlarged text.

#### Design tokens & light mode (Day Mode)

- All colours flow through `--cs-*` design tokens defined in `charactersheet-modern.css`.
  `:root` holds the **dark-mode** values; the sheet was originally dark-only.
- **The sheet follows the site's Day/Night toggle automatically** — there is no
  separate character-sheet theme switch. `StyleSwitcher` (`js/styleswitch.js`) adds
  `.ve-night-mode` to `<html>` for night themes; **Day mode carries no class**. So
  `:root:not(.ve-night-mode)` / `html:not(.ve-night-mode)` reliably means "site is in
  day mode" (it also resolves the "auto" theme against the OS).
- **Light mode is purely additive** — night mode must stay byte-for-byte unchanged.
  The day-mode layer lives in a `:root:not(.ve-night-mode) { … }` token block in
  `charactersheet-modern.css` (overrides `--cs-bg-*`, `--cs-text-*`, `--cs-border`,
  shadows, tints, and *deepens* solid accent tokens like `--cs-warning`/`--cs-success`
  so coloured text stays legible on a white canvas). It also defines the ~35 tokens
  that were referenced via `var(--token, fallback)` but never actually defined, so day
  mode resolves them instead of falling back to a dark-oriented colour.
- **Adding new styles:** prefer `var(--cs-*)` tokens — they get light mode for free.
  When a component hardcodes a dark-oriented value (white text on a transparent/pale
  badge, bright `#f59e0b`/`#10b981`-style accent text on a tint, a `rgba(255,255,255,…)`
  inset/border, etc.), add a **day-mode-only** override scoped with
  `:root:not(.ve-night-mode) …` rather than changing the base rule. These overrides are
  grouped in a "Light mode (Day Mode)" section at the end of each of the three
  component stylesheets. Watch specificity: `:root:not(.ve-night-mode) .x` = (0,3,0),
  and scope button-vs-text carefully when a class is reused (e.g.
  `.ve-btn.charsheet__attack-damage` for the red button, but not the damage-value text
  label that shares `.charsheet__attack-damage`).
- Verify both themes after colour changes: toggle Day/Night via the site's style switcher
  (`styleSwitcher._setActiveStyleTheme('day'|'night')`) and confirm night mode is visually
  identical to before.

#### CSS traps that fail silently

Three failure modes in this codebase produce **no console warning and no visual error** —
the rule simply does nothing. Check for them before debugging further:

1. **`var(--rgb-…)` is almost always dead.** The site defines exactly six `--rgb-*`
   custom properties, all with *double-hyphen* modifiers: `--rgb-bg`, `--rgb-bg--alt`,
   `--rgb-font`, `--rgb-font--muted`, `--rgb-name`, `--rgb-border--statblock`. Every
   single-hyphen spelling used across the character sheet (`--rgb-bg-alt`,
   `--rgb-text-dim`, `--rgb-text-muted`, `--rgb-border`, `--rgb-border-grey`,
   `--rgb-link`, …) is **undefined**, and per spec a `var()` on an undefined property
   with no fallback makes the whole declaration invalid at computed-value time — it is
   silently dropped. ~540 such references exist; ~100 were the *only* source for their
   declaration, i.e. those rules never did anything. A scoped compatibility alias block
   on `body.is-charsheet-page` in `charactersheet-modern.css` now maps every dead name
   onto its `--cs-*` equivalent. **Write `--cs-*` in new code; do not extend the alias
   block.** To check a token is live: `getComputedStyle(document.documentElement)
   .getPropertyValue('--token')` — an empty string means undefined.

2. **`.ve-flex-h-between` does not exist.** Only `.ve-flex-h-center` and
   `.ve-flex-h-right` are defined (`scss/includes/util.scss`). The `-between` variant is
   a plausible-looking invention that appears in JS-authored markup and is a pure no-op,
   collapsing "Wild Shape · 2 / 2" into "Wild Shape2 / 2". **Use `ve-split-v-center`**
   for a space-between row (it is what the modal header uses).

3. **Layered `!important` beats unlayered `!important`.** The compiled site CSS wraps
   everything in `@layer vetools`, and utilities like `.ve-muted` / `.ve-flex-col` are
   `!important` inside it. An unlayered override — even with higher specificity and its
   own `!important` — **loses**. Either wrap the override in `@layer vetools { … }` or,
   usually cleaner, stop applying the utility class in the JS that builds the markup.

#### Multi-host panels

A panel rendered into more than one column (e.g. the Metamagic dashboard, which the
Combat, Spells *and* Overview tabs all render from one code path) must adapt to its
**container**, not to its host tab. Add `.cs-adaptive-panel` to the panel root
(`container-type: inline-size; container-name: cs-panel`, defined near the top of
`charactersheet.css`) and put the narrow layout in
`@container cs-panel (max-width: 380px)`. Never branch on the tab name, and never put
`text-overflow: ellipsis` on an element that is allowed to wrap — it can't fire, and the
`overflow: hidden` it drags along will clip the content instead. See
[DESIGN.md](../../../../DESIGN.md) §5 "The Container-Adaptive Rule".

`z-index` reads from the semantic `--cs-z-*` scale in `charactersheet-modern.css`
(`base` 0 → `raised` 10 → `sticky` 100 → `overlay`/`modal` 1000/1001 → `scrim` 1039 →
`panel` 1040 → `banner` 1045 → `tabbar` 1050 → `toast` 1060 → `tooltip` 1070). A fixed
layer also owes clearance to what it covers: the mobile tab bar publishes
`--cs-tabbar-height` (with `env(safe-area-inset-bottom)`), and scrollers it can occlude
pad by that value rather than re-stacking shared site chrome.

The live roll-result element is `.charsheet__dice-result`, not the unused
`.cs-dice-result` style. It uses the toast layer and measures visible fixed tabs
and the mobile status mirror for actual clearance, including text-size growth
and safe-area padding. `_watchDiceResultPosition()` owns resize, visual-viewport
and shell observers for one active result; replacement, dismissal and external
removal release them. Mobile scrolls only the breakdown/note region, keeping the
total, close button and post-roll actions reachable. Desktop retains 20px
bottom/right placement; site modals temporarily own input above the result.

## Modals

**Never call `UiUtil.pGetShowModal` from character-sheet code.** Use
`CharacterSheetModal.pGetShow` (`js/charactersheet/charactersheet-modal.js`) — identical signature
and return shape, so migrating a call site is a rename and nothing else.

The wrapper adds what no individual dialog should have to remember:

| Adds | Why |
|---|---|
| `role="dialog"`, `aria-modal="true"`, `aria-labelledby` on the header | Otherwise a screen reader reads the page behind the modal |
| A close **X** in the header, via `eleTitleSplit` | `UiUtil` only renders one under `isFullscreenModal`, which *also* swaps in an overlay blind and fullscreen header/footer variants — far too much to opt into for a button |
| Escape that works **from inside an input** | `UiUtil`'s document-level handler bails on `EventUtil.isInInput`, and several sheet modals autofocus a search field on open |
| A Tab focus trap scoped to `eleModal` | |
| Focus restored to the element that opened the modal | Without it focus lands on `<body>` and keyboard users restart from the top of the page |
| `.cs-modal` on `eleModal` | The styling hook that gives modals the sheet's font and muted-text token — modals are portalled to `document.body`, outside `.charsheet-page` |

Escape hatch: `opts.isSkipCharacterSheetEnhancements` behaves exactly like the raw `UiUtil` call.

### Four things about it are load-bearing

1. **`UiUtil.pGetShowModal` is resolved at call time, never captured at module load.**
   `CharacterSheetSpawnPrompts` monkey-patches that method to auto-answer dialogs during `?spawn=`
   builds and E2E runs; a captured reference silently bypasses the patch and hangs the harness.
2. **`eleModal` may be absent.** The spawn harness's fallback stub returns only `eleModalInner`,
   `doClose`, `pGetResolved` and `doAutoResize`, so every enhancement is guarded by an early return.
3. **A caller's `cbClose` is composed with, never replaced** — dozens of sites use it to persist
   state. Focus restore runs *after* the caller's callback, so a follow-up modal's own trigger
   capture wins.
4. **`.cs-modal` is not `.cs-adaptive-panel`.** `container-type: inline-size` implies inline-size
   containment, and most sheet modals size to their content, so containerising the shell collapses
   it to zero width. A content root **inside** an `isWidth100` modal may opt in individually.

`CharacterSheetModal.test.js` locks the whole contract, including the missing-`eleModal` guard and
the `cbClose` composition.

### Roll follow-up prompts

A modal opened during or immediately after a roll must not force the player to remember a toast
hidden behind the backdrop. Use the stateless `CharacterSheetModal` roll-follow-up contract:

```js
const rollFollowup = CharacterSheetModal.buildRollFollowup({
	label: "Longsword Attack",
	total,
	naturalRoll: rollResult.roll, // omit for damage/d100 rolls without one canonical d20
	breakdown,
	outcome: resultNote,
});

const confirmed = await CharacterSheetModal.pGetUserBoolean({
	title: "On-hit effect",
	htmlDescription: "Apply the effect?",
	textYes: "Apply",
	textNo: "Skip",
	rollFollowup,
});
```

`buildRollFollowup` returns an immutable `{label, total, naturalRoll?, breakdown?, outcome?}` value.
There is deliberately no global "last roll": each prompt receives the exact roll that triggered it,
so an ordinary modal cannot inherit stale data. The summary is escaped and rendered as a named
semantic group with a prominent tabular total, optional natural d20, breakdown, and outcome.

Use the entry point that matches the existing prompt:

| Prompt shape | Entry point |
|---|---|
| Custom modal whose caller writes to `eleModalInner` | `CharacterSheetModal.pGetRollFollowup({...modalOpts, rollFollowup})` |
| Yes/no prompt | `CharacterSheetModal.pGetUserBoolean({...opts, rollFollowup})` |
| Choice prompt | `CharacterSheetModal.pGetUserEnum({...opts, rollFollowup})` |
| Number prompt | `CharacterSheetModal.pGetUserNumber({...opts, rollFollowup})` |

`pGetRollFollowup` mounts the summary and returns a separate nested `eleModalInner`, so later caller
rendering cannot erase the result. It delegates to `pGetShow`, preserving the same close button,
Escape behavior, focus trap, focus restoration, backdrop, and spawn-harness fallback. Standard
boolean, enum, and number wrappers keep `InputUiUtil`'s result/cancellation semantics, but opt into
`pGetShow` through `fnGetShowModal`; enum/number summaries use an `elePre` host because those
utilities do not render `htmlDescription`. Both hooks are optional in `InputUiUtil`, so every
ordinary non-roll prompt keeps its existing modal and layout behavior.

Current inventory:

| Pipeline | Follow-up prompts using the contract |
|---|---|
| Ability/skill/tool checks | Red Cant; fortune interventions; Tactical Mind (offer and refund); contested-check outcome |
| Saving throws | Fortune interventions; Blood Price; Indomitable |
| Weapon attacks | Penetrating Blow; Arcane Shot; critical weapon riders; Baleful Interdict; generic on-hit and target forms; Shadow Weapon/Shadowbite/Shadow Sneak; material degradation/instability; fortune interventions |
| Damage | Thunderous Blows/Hurricane Strike choices after weapon damage; Transmuted Spell; Empowered Spell |
| Gambling Table | Double-result choice, confirmation, and a pre-rolled table modal |

Pre-roll conditional-modifier, damage-type, component, target, and feature-choice dialogs remain
ordinary modals. Concentration checks own and display their roll inside one dialog. Zero-HP
intervention questions happen before their save. Damage-entry material reactions have no Character
Sheet roll to attach. None of these may consult or cache a previous `rollFollowup`.

Attack fortune interventions run before the remaining post-attack hooks. If they revise the natural
die, they also replace `ctx.total`, crit/fumble flags, and `ctx.rollFollowup`; later hit/critical and
material prompts therefore show and evaluate the revised roll.

`CharacterSheetRollFollowup.test.js` locks exact-value rendering, escaping, the separate content
host, representative feature adoption, and the no-stale-result invariant.

### Data Validation Patterns

- **Defensive nullish coalescing everywhere**: `spell?.name?.toLowerCase()`, `Math.max(0, Math.floor(Number(x) || 0))`
- **Guard clauses for arrays**: `if (!Array.isArray(x) || !x.length)` before accessing
- **NPC exporter validates heavily**: Type checks, array validation, regex for dice notation
- **Missing field handling in load**: Deep merge with defaults ensures all nested objects exist

### State Serialization
- `toJson()`: Deep copy of `_data` via `MiscUtil.copyFast()`
- `loadFromJson(json)`: Deep merge with defaults + migration steps + effect re-application
- Migration handles: legacy features, combat traditions, custom ability effects, unarmed strike
- Generated class summons remain ordinary `_data.companions[]` entries with
  `type: "class_summon"`, but persist only stable ownership/version metadata
  plus mutable runtime state. `charactersheet.js` loads the authoritative
  object catalog and installs it with `setClassSummonTemplateCatalog()` before
  loading a save; mechanics such as AC and maximum HP are projected from that
  catalog and the current owner class rather than serialized.
- Respec candidates must receive the same runtime-only class-summon template
  catalog before `loadFromJson()`. Class-history reconstruction runs inside
  `withClassSummonReconciliationDeferred()` so transient empty/partial class
  arrays cannot retire a legal summon before the candidate class graph is
  complete.

#### Feature-companion reconciliation

`charactersheet-state.js` imports `charactersheet-companion-rules.js` before
declaring State, so production and tests use the same browser-global rules
module. State must not duplicate a companion formula or silently substitute a
same-named source.

Public State contracts:

- `resolveFeatureCompanionRules(featureUid, summonerContext)` resolves one exact
  registry descriptor and throws for a missing module, descriptor, or invalid
  already-derived context.
- `reconcileFeatureOwnedCompanion(companionId, options)` refreshes derived
  statistics/actions/scaling in place. It keeps the stable ID, setup/custom
  metadata, lifecycle/generation, exact current HP (clamped only downward),
  spent uses/Hit Dice, and turn usage.
- `getFeatureOwnedCompanions`, `deactivateFeatureOwnedCompanions`,
  `removeFeatureOwnedCompanions`, and `rebindFeatureOwnedCompanion` compare the
  normalized full source-qualified feature UID. Never replace this with a
  `type`, display-name, or subclass-name lookup. Teardown and compatible rebind
  also release only that companion's exact action/reaction receipt keys.
- `getCompanionOperationAvailability()` and `performCompanionOperation()` are
  the shared desktop/Play Mode transaction boundary for companion actions,
  reactions, Repair, and Hit Dice. Focused wrappers (`commandCompanionAction`,
  `useCompanionRepair`, `useCompanionReaction`, and
  `spendCompanionHitDie`) delegate to the same coordinator.
- `getFeatureCompanionRevivalAvailability()` /
  `beginFeatureCompanionRevival()` and
  `getFeatureCompanionReplacementAvailability()` /
  `replaceFeatureCompanionAfterLongRest()` are the State-only lifecycle
  boundaries for the exact EFA Steel Defender. They prevalidate exact
  ownership, canonical Action/slot/tool/rest costs, return source-qualified
  identities, and publish per-mutation rollback results after any late failure.
- `migrateLegacyFeatureCompanions()` has a narrow Steel Defender recognition
  adapter but dispatches through the same registry/reconciler. It requires exact
  defender source/type/statblock identity plus exact class/subclass source,
  refuses duplicate or cross-source candidates, creates nothing, and initializes
  no free HP/resources. `getFeatureCompanionMigrationStatus()` surfaces every
  non-guessing outcome.

The resolved JSON-safe rules result lives under
`companion.scaling.resolved`; companion save/check readers consult it before
legacy proficiency projections. Unknown future feature descriptors remain
persisted and untouched until their registry entry exists.

Exact EFA lifecycle policy is also registry-owned. State persists
`alive`/`dead`/`revivalPending`/`expired`/`vanished`, preserves unknown
JSON-safe lifecycle fields and the stable companion ID, and processes expiry
and pending-revival due minutes inside the same `advanceGameTimeMinutes()`
transaction as generated-item lifecycle work. Reconciliation may change
derived maxima but never heals, revives, or erases lifecycle state. Lifecycle
UI, PDF/export, and E2E coverage remain later milestones.

## Key Integration Points

| Module A | Module B | Relationship |
|----------|----------|-------------|
| Builder | ClassUtils | Static data queries (ASI levels, hit die, etc.) |
| Builder | SpellPicker | Known spell / cantrip selection |
| LevelUp | ClassUtils | Feature extraction, expertise, languages |
| LevelUp | SpellPicker | Spell selection at level up |
| QuickBuild | ClassUtils + SpellPicker | One known-spell picker per acquisition level within a batched Spells step; prepared selections remain batched |
| Combat | State | getBonusFromStates(), conditions, AC |
| Rest | State | HP recovery, slot restoration, hit dice |
| NpcExporter | State | Read-only conversion to monster format |
| Features | State | getFeatureCalculations(), resource tracking |

The ordinary Builder's Class step establishes the level-1 history row; its
class-feature language picks are stored in `choices.languages` with the
granting feature name. XPHB Rogue receives fixed Thieves' Cant and one
recorded extra language; PHB Rogue receives only fixed Cant. Do not derive
an older Rogue's missing language owner from the aggregate language list:
Respec requires explicit attribution of an existing language or confirmation
that unresolved languages are independent before staging a new choice, even
if a stale exact Rogue ownership key survives without its choice history.
`state.hasIndependentLanguageGrant` checks recorded non-class owners when
reversing a language choice or revisiting Builder's Class step; merely
`preserved: true` is not proof of an independent legacy Respec grant.
The Builder's Spells step writes selected source-qualified spell and cantrip
choices after applying them to live state. For TGTT/XPHB Bard, use the shared
known-caster model rather than treating `preparedSpellsProgression` as proof
of daily preparation. Explicitly underfilled starting picks retain their
Builder provenance so Respec can defer only legal, Bard-owned choices without
inventing spells or reassigning later acquisitions to level 1. Reapplying
the Spells step removes deselected Builder-owned picks, not later acquisitions
or independently owned spells; Respec's **Defer** on an already-deferred
choice leaves its partial selection in place.
The sheet's Add Spell action persists `addedFromSpellsTab` on live entries
(including cantrips); this independent provenance survives save/reload and
does not backfill Builder level-1 choices. Unmarked extra Bard-owned entries
remain contradictory rather than being guessed to be manual.

Quick Build's known-caster Spells step retains selections by character level,
then writes each `knownSpells`/`knownCantrips` choice to that level's history
row. The level selector passes the owning class level, that level's spell-slot
limit, and `getProgressionAdditionalSpellListClassNames()` for leveled spells
to the shared `CharacterSheetSpellPicker`. Ordinary subclass lists still apply
to cantrips; TGTT/XPHB Bard Magical Secrets never expand cantrip eligibility.
On reanalysis, obsolete or newly illegal picks are removed with a warning.
Respec distinguishes cumulative legacy cantrips from recorded level-specific
spells independently, so a missing Builder cantrip history cannot turn a
Quick Build level-10 spell into a cumulative repertoire decision.

The Sheet pairs `DataUtil.item.loadPrerelease({isBrewLoadedSeparately: true})`
with `loadBrew()` in the same load. Do not enable the shortcut in isolation.
Optional-feature derivation indexes the catalog only for classes or subclasses
with inline references; the lookup is scoped to that derivation.

### Progression and Respec graph

Read the filtered spell list once per `buildManifest`, never across builds.
Clean issue snapshots compare the full decision contract and ancestry as JSON
before falling back to the order-insensitive comparison. Do not compare only
IDs or retain validation across renders: options can change in place.
`syncAndValidateDraft()` can classify an issue from the contract it just
captured during a synchronous rebuild. All later renders and Apply compare
the full detached evidence again, even for an apparently untouched draft.
Keep the live commit context separate from these issue comparisons.
`syncCleanDraft()` must not replace a pending mutation or staged edit. A
different character ID hides the old timeline; a changed context (including
a switch back to the same ID) allows review but not publication. Rebuild
from live state after explicit cancellation, never by rebasing a dirty draft.

`charactersheet-progression.js` is the shared progression contract for Builder,
Level Up, Quick Build, deferred Features choices, and Respec. It emits one
manifest containing the base node, chronological level nodes, flattened
decisions, and actionable issues. Permanent nested acquisitions use stable
semantic keys with parent/root links, provenance, occurrence, pick slot, and
compact source receipts. Origin decisions are persisted in
`characterBase.decisions`; class decisions remain on level-history entries.
Builder and Respec share `CharacterSheetClassUtils.raceProvidesAbilityBonuses`:
race ability data owns its ASI regardless of class edition; otherwise a
background may own its weighted picks. Race choices are keyed by exact
`name|source` and a `count: 2` racial ability descriptor reads both
`choose_<set>_0` and `choose_<set>_1` with reversible bonus receipts. Present
owner-qualified partial picks invalidate a stale resolved base ledger; a
parent species-picker edit must not rehydrate an old child selection over
newly recorded picks. Builder persists Tasha reassignment on the later
Abilities step; Respec never reconstructs absent Tasha choices from
aggregate scores.

Use the Page's standard language group for species `anyStandard`, keeping
an older PHB standard selection in its own slot only. A single unnamed
innate-only spell block can ask for its casting ability without a spell
picker. `selectedRacialSpellAbilities[0]` is a configuration, not a score
increase. Keep the choice through level-gated grants, Respec and reload.
HP-only changes and Respec tab entry call `refreshLiveStatus()` for the
toolbar; only a full draft render should rebuild the decision list.

Starting-score editing uses engine `getStartingAbilityDistribution()` and
`stageStartingAbilityDistribution({method, scores})`, with a stable
`base:ability-scores` configuration independent of the species root. Rebase
receipt coordinates, not actual acquired deltas: a capped zero remains zero.
Incomplete creation evidence is labelled, not an editing prohibition.
Unchanged incomplete feat children retain their issue fingerprint when only
unselected alternatives change eligibility: resolved feat ancestors fingerprint
the uniquely selected legal option, while direct issue contracts remain strict.

Species and background replacements share the isolated origin-draft renderer
and staging boundary. A species draft includes newly applicable background
ability obligations. Alternative ability blocks use the shared origin
distribution selector; weighted picks retain their actual individual amounts.
Exact grouped race-language normalization repairs scalar ownership receipts and
persists its marker through rediscovery. Do not infer language removal from
species name/manifest presence alone: the exact selection and receipt must
prove ownership, and independent or unreceipted legacy evidence survives.

Structured acquisition parsing is also `findFeatureOptions`' fallback, not a
second parser. Durable Blessed Strikes evidence can supply missing compatibility
history; replacement leaves one exact-owner option and preserves domain grants.
Modern consumers call `getChosenBlessedStrikesOption({classSource})`; ambiguity
returns `null`. The unscoped no-class compatibility fallback is not an effect
eligibility contract.
Missing owner metadata and definition-source-only aliases require one Cleric
class, even on scoped reads; explicit acquisition owners remain source-scoped.

Choice discovery is catalog-backed but catalog-transient. The production census
must classify structured options, union grants, recurring pools,
`featProgression`, string/object spell filters, reviewed prose fallbacks, and
runtime/non-Respec payloads. Unsupported required persisted decision types are
preserved and reported as blocking issues.

`charactersheet-respec-engine.js` owns candidate isolation and the single
staged graph mutation boundary. The mutation snapshots candidate JSON, exact
raw data and the manifest, reverses descendants deepest-first, applies mechanics inside the
candidate, rediscoveries the graph, retains only exact legal child identities,
and persists the resulting manifest once. State ownership is source-keyed so
overlapping manual, origin, and progression grants survive unrelated edits;
materialized features, modifiers, spells, resources, and configuration are
covered by receipts.

Background replacement stages an isolated origin graph, including the selected
feat's canonical nested choices. Additional-spell discovery preserves an authored
sibling `count`; selecting a caster is configuration, not a score increase.
Spell children fulfill the existing pending slots and synchronize the owning
feat's choices. Optional `fulfillSpellChoice(choiceId, spell, {grantId})` forwarding
distinguishes exact innate copies without changing ordinary coalescing. Reversal
requires a unique receipt-qualified row before `removeInnateSpell(row.id)`;
independent same-UID spells retain their caster and remaining uses.

Ordinary ASI callbacks capture the engine-observed post-teardown baseline and
ordinary result before reapplying a retained Thelemar paired feat. The engine
validates each boundary and the exact original paired owner, canonical ability
choice, capped delta receipt and remaining score vector. Preserve incoming
ordinary-first ordering: a final score of 20 does not prove whether the ordinary
ASI gained 2 and the feat 0, or each incorrectly gained 1.

Respec distinguishes `isValid` from `canApply`. Unchanged pre-existing decision
issues may carry forward through valid edits, but touched, changed, worsened
or structural errors block Apply. Semantic source/selection/contract/lineage
fingerprints, not error counts, establish unchanged problems. Review and the
explicit Apply confirmation keep remaining issues visible; their ledger and
pending choices survive saving. Failed candidate edits and Undo use raw data;
`toJson()` both reconciles and omits fields. Never use it for a live guard.
Page `getCharacterCommitContext()` binds State, raw data, generation and the
activated row. Edit `createCharacterCandidate(context)` off-sheet, then await
`pCommitCharacterCandidate({context, candidate, isCurrent})` with a synchronous
draft guard. The Page compares both stores under its own lock and checks the
written row before publication. Render only for `published && after.isCurrent()`.
Do not retry an uncertain write or roll back on a display error. Detached
Respec test adapters must acknowledge `saveCharacter(candidate)` with `true`.

Level Up and Add Class pin this context **before** selecting the class. Never
swap a Page, module or global State for preview or late picks. The wizard and
its award worker use separate detached actors. Resolve subfeatures first
because they can grant more choices. The late-pick API is
`page.processPendingFeatureChoices({state, isCurrent})`, then
`page._spells.processPendingSpellChoices({state, isCurrent})` (including
scribing even without filter picks), and `page.reconcileFeatureCompanionGrants({state, isCurrent,
allowPrompt: true, reason})`. Use `page.getFilteredSpellData({state})` for
candidate subclass grants. Detached pickers stage only; recheck the guard
after each await. Sync the ledger before `recalculateHp({syncCurrent: true})`
for both paths; sync may fill missing rows. Preserve the bare die
across retries. See `CharacterSheetLevelUpSafety.test.js` for the guarded
Page flow, not the direct headless award fixtures.

`CharacterSheetLevelUp.pResolveLevelChoices({page, state, isCurrent, stopOnCancel: true})`
drains the above pickers in order on a detached candidate. `false` means
stop: recheck the caller's guard to distinguish stale inputs from cancellation.
Explicit **Decide later** leaves a queued pick; it is not Cancel. Do not
interpret the feature processor's boolean as consent. Add Class opts in;
ordinary Level Up retains its deferral policy. Both Add Class dialogs use
`_bindLevelReview`, `_pSubmitLevel` and `_applyLevelUp` with named selections
(`isMulticlass: true`). Keep the same context across the dialog handoff and
the prepared candidate across an unchanged retry. The positional
`_applyMulticlass` adapter is for direct callers, not a second save path.

Class `featProgression` lists exact categories (`FS` alone, or e.g. `FS` and
`FS:R`). Pass `isClassGrant` to `filterFeatsByCategory` for these slots only.
Keep generic category searches subtype-aware. Quick Build passes the current
level's `grantedFeatures` to prerequisite evaluation, not later awards.

Quick Build pins the same context on entry (before Builder's delayed
handoff). `_getBatch` gives the award worker a detached actor and copied
selections; `_awardQuickBuild` records each acquisition in allocation order
and compares adjacent states. `acquiresSubclass` identifies the class level
that owns both the subclass and its named choice; `needsSubclass` only controls
picker visibility and becomes false after selection. Compare **resolved**
semantic keys after reload, not just the presence of decision slots.
`_reviewBatch` compares the final actor with
the starting sheet. Do not roll HP here: the Hit Points step owns the dice.
`_applyQuickBuildInner` resolves pending choices on a copy of the preview
through `pResolveLevelChoices({stopOnCancel: true, ...})`, then retains the
prepared candidate for a refused write with the same inputs. Keep
`_isApplying` around prompts and commit; close only after acceptance.

Spawn passes `save: false` to Builder core even for a saved spawn. The
Page's actor-scoped temporary draft blocks nested autosaves, switch saves
and unload mirrors. `onBuilt` stamps the spec onto the candidate before
the single Page commit (level 1 only: the spawner commits it directly).
An explicitly temporary spawn publishes in memory only. Never replace
the Page save methods or point the live actor at a preview.

`CharacterSheetProgressionReview.compare({before, after, beforeManifest,
afterManifest})` accepts two States and optional manifests. It reads detached
data and `getResourcePoolSnapshot()`, not the repairing `getResources()`.
`render({review})` builds a native disclosure; `pConfirm({review, issues,
action, title})` combines losses with unchanged issues. The caller still
owns validation, draft/actor guards and commit. Never pass blocking errors as
acknowledgeable issues. Respec's `getDecisionChanges()` supplies the staged
count; `getChangeReview()` compares the candidate prepared for commit.

For uninitialized legacy skill ownership, the first manifest can use earlier
resolved class skills when filtering Expertise. `adoptLegacyProgressionEvidence`
checks the original `feat:<id>` claims **before** `initializeProgressionOwnership`
rebuilds the index. Only a unique, source-qualified level and feat with both
matching rank transitions can acquire a missing parent key in the draft.

Subclass-change preview and mutation use the same exact old-subclass identity:
legacy history may have only `name|source`, while stored features identify their
owner by `subclassShortName|subclassSource`. Respec can fill the missing alias
from a matching class entry or unique catalog match; conflicts and missing
source block the change. Feature-choice skill receipts relinquish only the
outgoing owner's grant, while untracked legacy skills and independent owners
remain preserved. Do not match or delete a feature by display name alone.
New prose-derived feature skill prompts without a decision key are consumed
only when the candidate's exact catalog feature maps to one manifest child
with matching owner, level, count, legal options, and any provided parent key;
unmatched prompts block the stage, while pre-existing unknown prompts remain
untouched. Untagged "proficiency with one of the following skills of your
choice" lists must produce the same descriptor as their pending prompt;
scanning unrelated fixed proficiency or equipment prose must not invent a
skill child. Mechanics may replace the level's decisions array via
`updateLevelChoice`: stage finalization must reacquire the current decision
row, or roll back if it vanished, rather than writing to a detached row.

Exact `Artificer|EFA` Replicate Magic Item choices use the same graph. The
`artificerPlan` family creates stable acquisition slots at class levels
2/6/10/14/18; `artificerPlanReplacement` creates an optional opportunity at
every Artificer level from 2 onward and records old/new lineage. The catalog is
parsed from the loaded class feature tables and item catalog. Fixed tag aliases
are display-only, wildcard categories bind exact item UIDs, and source-less
legacy evidence remains ambiguous. Public state projections are
`getEfaArtificerPlanDecisions()`, `getEfaArtificerPlanProjection()`, and
`getEfaArtificerPlans()`. Inventory materialization is explicitly outside this
contract.

### Item Hover Routing

All character-sheet item names route through `CharacterSheetClassUtils.buildItemHoverNameHtml`.
Items use the standard `items.html` statblock hover only when their source is currently loaded
as a site, homebrew, or prerelease source. Custom, source-less, generated, and unavailable-source
items instead use a self-contained inline `entries` hover built by
`buildItemInlineHoverEntry`; they must never receive `data-vet-page="items.html"` or dispatch
`Renderer.hover.pHandleLinkMouseOver`, because no matching DataLoader entity exists.
Generated crafting materials, crafted stubs, cooked dishes, and empowered gemstones follow the
same inline route even when they retain a book source. Inline save-data entries are HTML-escaped,
and external/internal renderer links are protocol/path allowlisted before rendering.
`applyItemHoverPreview` provides the equivalent DOM wiring for item-power rows and other
already-created elements.

Required spell supplies are a local catalog projection from
`CharacterSheetSpellMaterials.buildCatalog`, appended in `_pLoadData` **after**
both spell brew merges. They carry `spellComponent` inventory metadata, not
Arcadia `variantComponent` effects. The Components picker and inventory use
escaped local names/details (no canonical `items.html` entity exists).
Only physical requirements become catalog products; genuine currency resolves
against the existing wallet. Readable names are independent of saved component
identity. Source-qualified legacy sets and coin rows remain explicit complete
alternatives without eager inventory conversion, deletion or refunds.
State's pure availability reader distinguishes item/currency/choice routes.
The synchronous payment helper runs canonical removals and wallet deduction
on a genuinely detached candidate, publishing successful changes into the same
captured live raw object while retaining surviving ID-keyed wrappers. Failed
candidates publish nothing. Existing creation journals own compensation for
later creation/save failures; no second wallet ledger or owner snapshot rollback
is introduced.
Successful Spells-owned completion calls the existing guarded Page render API
after effect/material commit; creation refresh follows guarded persistence.
Headless adapters must remain actor-local and need not expose `renderCharacter`.
Ordinary `_castSpell` uses `_pRunCast` to ignore overlapping submissions for
the same actor and spell. `_assertCastChoice` rechecks the selected source;
refund via the State expenditure receipt, never by restoring an actor snapshot.
`_pFinishCast` keeps the payment on the result and its session roll, separate
from hook publication. Only a successful guarded Page save proves storage;
the companion adapter's in-operation save is staging, not persistence.
The same completion path handles cantrips, both ritual entries, Pact,
resource and innate grants, and Cartographer's own receipt. Variant rows
use `commitSpellMaterialPayment` so all selected stacks succeed or none do.
Keep Simulacrum creation in its guarded journal; a deferred item cast belongs
to the Inventory transaction, not a second spell-slot payment.
`_pInvokeItemPower` provides the item identity check, destructive confirmation
and synchronous `invokeItemPower` callback to `pCastItemSpell`. Revalidate
before payment; only then resolve effects and publish the pending receipt.
Combat passes the original turn and its action consumer to Inventory. Pay
before saving, not on return from the spell dialog. Respect action receipts
owned by armor transactions and per-holder reservations on stored effects.
Standalone `deferCommit` retains its caller-owned publication contract.

Source-qualified registry powers also support `slotRecovery`, `timeBank`, and
`durationMinutes`. State owns eligibility, atomic payment/recovery, and persisted
`itemPowerStates` clock anchors; Inventory owns selection/confirmation and save
feedback. Timed speed grants are excluded from Inventory's cached speed bonuses
and merged live in `_getSpeedCalculation` through `mergeItemSpeedModifications`,
so expiry never depends on a render refreshing the cache. Use
`isItemSpeedPowerActive` for the active-power mirror, not a raw saved `active`.
`advanceGameTimeMinutes` settles timed powers in the existing clock transaction;
`onDawn` separately restores dawn uses and calls canonical charge recharge.
Temporary converted slots stay in the ordinary pool even at `max:0`, survive
recalculation, and use the normal casting/pip consumers. A source slot's optional
`recoveredAsLower` count prevents reclaiming the same converted deficit.

NPC exports default to Playable mechanics assembled from complete rules.
Represented folds are reductions; unproven build-only instructions become
attributed report warnings without claiming their benefits applied. Unique or
unresolved live-use rules remain visible. Explicit Complete/Compact preferences
and manual scopes are honored. NPC-only named-quantity targeting must not alter
`profile:"companion"` output or actorSnapshot gameplay.

## Parsers (in charactersheet-state.js)

Four parser classes extract mechanical data from feature description text:

| Parser | Purpose | Output |
|--------|---------|--------|
| `FeatureUsesParser` | "X times per long rest" | `{uses, per, rechargeOn}` |
| `NaturalWeaponParser` | Natural weapon stats | `{damage, type, ability, range}` |
| `SpellGrantParser` | Spells granted by features | `{spells[], level, castingAbility}` |
| `FeatureModifierParser` | Stat modifications | `{modifiers[{type, target, value}]}` |

## FeatureEffectRegistry (in charactersheet-state.js)

Maps ~150+ feature names to standardized effect objects. Used to auto-detect effects when features are added:

```javascript
FeatureEffectRegistry.getEffects("Rage") 
// → [{type: "resistance", target: "bludgeoning"}, ...]
```

Effect types: `resistance`, `immunity`, `conditionImmunity`, `saveProficiency`, `skillProficiency`, `sense`, `speed`, `language`, `acBonus`, `damageBonus`, `advantage`, `disadvantage`.

## Global Dependencies

The character sheet modules depend on these 5etools globals (mocked in tests):
- `CharacterSheetCompanionRules` — exact-source feature-companion descriptors
  and pure summoner-context resolvers; loaded by `charactersheet-state.js`
- `Parser` — ability abbreviations, spell levels, source constants
- `MiscUtil` — deep copy, property access
- `CryptUtil` — UID generation
- `Renderer` — entry rendering to HTML
- `StorageUtil` — local storage access
- `UrlUtil` — URL construction
- `RollerUtil` — crypto detection
- `e_()` / `ee` / `es()` / `em()` — vanilla DOM helpers from `js/utils.js` (element creation, querySelector wrappers)
- `JqueryUtil` — toast notifications (`doToast`) — site-wide utility, not jQuery-dependent despite the name
- `DataUtil` — async data loading for spells, items, races, classes

## Console Logging Convention

All modules use a consistent prefix pattern:
```
[CharSheet State] message
[LevelUp] Leveling Fighter from 4 to 5
[Combat] Applying sneak attack damage
```
- `console.warn()` = non-fatal (fallback works, data missing)
- `console.error()` = module-breaking failure
