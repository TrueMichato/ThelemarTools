# State Management Deep Dive

This document provides an in-depth exploration of `CharacterSheetState`, the heart of the character sheet system.

## XP progress within a level

Total XP remains an absolute saved value. The sheet's progress bar and
“XP this level” label measure only the interval between the current total
character level's threshold and the next threshold. For example, level 5
starts at 6,500 XP: 10,250 XP is halfway through its 7,500-XP interval.
The bar clamps at zero below the current threshold and fills when ready to
level up or at level 20; multiclass characters use their combined level.

## Overview

`CharacterSheetState` is the largest module in the character sheet system (~16,315 lines). It serves as both the **data store** and **calculation engine** for all character mechanics.

## Character drafts, roster persistence, and deletion

The Page controller owns character identity and the saved roster; State owns the
character's content. Choosing **New draft** creates an unsaved draft,
not a saved-list entry. Merely displaying the dropdown never creates a record.
An untouched draft is discarded when you choose New or switch characters and is
not mirrored on unload. An edited draft is saved before leaving. Explicit Save
and ordinary mutation handlers remain valid even for unnamed, incomplete, or
defaults-only characters; there is no name/class-content validity filter.
Existing saved characters are never retroactively treated as empty drafts.

### Running more than one character

Each saved character gets one editing tab **per ID**, not per name or per
player. To run two heroes, open the Sheet twice. If both tabs reopen Rowan,
use **Characters → Open** in the second tab to choose Mira. Both are editable,
even if they have the same display name.

A second copy of the same hero says **View only**. Browse the sheet, inspect
Respec, export the last readable JSON, or choose **Take over editing**. The
editor can **Keep editing** or **Allow takeover**. Dismissing, cancelling or
ignoring the request does not give up control. Finish typing, close open
dialogs and resolve failed saves before approving a handoff. A viewer follows
verified saves; it does not collect transfers, save repairs or consume Undo.
The new editor starts from a fresh read, not the other tab's Undo history.
If the editor closed, choose **Take over editing** again.

If browser locks or durable storage are unavailable, the Sheet cannot safely
accept edits. Enable storage and use a supported browser on HTTPS, then
**Retry**. Export unsaved edits before leaving a failed or conflicting editor.
For a site restore, finish or export edits and close editing tabs (including
Party and Journey), then load the file from Home. Before upgrading, back up
and close old tabs: older code does not honor these locks.

### Local character library

**Characters** opens the local library next to the quick selector, including on
the collapsed phone header. Search by name or class. The current sheet appears
first, even when it is an unsaved draft. Each saved row shows its level, classes
and local save time when available. If two rows still look alike, compare their
IDs. Clearing the search shows the full list again. Searching never saves.

**Open** saves edits before switching. **New** starts the builder and **Import**
opens the existing file/JSON dialog. **Duplicate** adds a separately saved copy
without switching sheets. **Export** downloads JSON. For the current sheet these
two actions use live content in an editor. For an inactive character they use
the saved record or the **Recovery copy** named in the list, including fields this version
doesn't recognize. They don't load class rules, change the original or collect
items and spells waiting for that character. An interrupted first save can also
appear as a recovery copy without a saved row.

While a save is pending, wait for it to finish. If it fails, use **Retry save**
or **Export** the current sheet. If the list can't be read, use **Retry**; a
failed read doesn't mean the library is empty.

**Reopen my last character** is on by default. A plain visit opens the last
saved character you successfully opened in this browser. You can turn it off
in **Characters**, on the start screen or under **More → Settings → This browser** without closing
the current sheet. This forgets the ID, not the character. Turning it back on
while viewing a saved character remembers that character. Reloading a link
with `?id=…` still follows the link. A spawn link also takes precedence, even
when invalid. No link or failed load falls back to another saved character.

With no remembered ID, the start screen still offers **Resume** for the most
recent local save. That's a different choice: a background save in another tab
can change **Resume**, but cannot change which character opens automatically
or switch the sheet you're using. A new draft or duplicate becomes eligible
only after its first successful save, even without a name or class. The two
browser preferences (`charsheet-reopen-last-character`, `charsheet-last-character-id`)
are raw localStorage values, not character data or part of a site backup.
An ID absent from both the roster and recovery storage is forgotten. A storage
error or missing rules leave the ID intact. Restore access, then **Retry in new
tab**, or choose a different character or blank sheet.

`charsheet-characters` is the canonical IndexedDB roster. The dropdown uses the
Page's canonical roster cache, not State's `getAllCharacters()` singleton. All
writers require a record grant and a shared site-restore gate. They hold the
separate `charsheet-characters` Web Lock only during short roster operations.
Saves capture their target and payload before awaiting, compare the entire
target row to the accepted base under that lock, preserve every other row
from the fresh read and verify the result before reporting success.

Respec, Level Up and Add Class use `getCharacterCommitContext()` to pin the raw actor and the whole
row actually loaded or saved (not a subsequent library refresh).
`createCharacterCandidate(context)` gives editors a detached State. The
awaited `pCommitCharacterCandidate({context, candidate, isCurrent})` rechecks the
draft predicate, actor, row, deletion marker and recovery copy under the Page
lock. Only a real first save may insert an absent row. The candidate does not
become an unload mirror. Page rereads the stamped row even on a write error;
only a match returns `committed: true`. Render only when `published` is true
and `after.isCurrent()` still holds. Surface `warning` without rolling back.
An unverified write or conflict pauses further saves for that actor until
reload; export unsaved live edits before leaving.

Level Up and Add Class pin the context before class selection. The wizard and each award
calculation use separate detached States. Pass `{state: candidate, isCurrent}`
through pending spell (including scribing) and feature pickers, and the same
options plus `allowPrompt: true` to companion reconciliation. These calls
must not render or save intermediate choices. A closed wizard, changed draft
or changed actor invalidates the pending operation. Recheck after each await,
sync the canonical ledger before recalculating HP, and commit the reviewed
candidate once. An accepted save with a warning is not a retry.

Add Class carries the original context from the selector into Level 1
Choices, not a new snapshot taken after the prerequisite prompt. Both paths
use `_applyLevelUp` with `isMulticlass: true`. `_awardMulticlass` appends
class level 1 at the next **character** level, never overwriting an existing
history row. It reads `multiclassing.proficienciesGained` rather than
starting proficiencies and records reversible grants. An existing tool
is not a new reversible grant. Use `getClassSpellcastingModel` for spell
ownership: a `preparedSpellsProgression` table can also size a known list.

Recent edits have a synchronous per-character rescue mirror
(`charsheet-active-mirror__<id>`). An untouched or viewing tab never stamps a
fresh copy on exit. `_savedAt` and `_saveRevision` alone cannot prove which
record a rescue supersedes. `_recoveryBases` exists only in recovery storage:
it identifies the exact accepted row and, during overlapping writes, the row
that may already have landed. Recovery of an interrupted first save accepts an
absent row if no deletion marker exists. A verified write clears only the
matching mirror, not a newer queued edit.

An older backup with no base evidence cannot replace a different saved row
automatically. Use **Download recovery…** to save the alternative, then confirm
**Keep saved character** only after checking your download. Import that file
as another character to compare the copies. Cancelling leaves both untouched.
Recovery is best-effort: large characters or limited browser space can prevent
the synchronous copy from being written. Keep exported backups.

New/switch/load generations invalidate
older asynchronous character loads; load-time transfers stay isolated until the
selected character can still be safely activated.

Rest Undo is a conditional replacement, not an ordinary edit. It passes
`expectedRecordJson` to `_saveCurrentCharacter`. Under the roster lock the
writer checks the full expected row, absence of another rescue, and the live
owner and data before staging its own mirror. An unsuccessful write clears
only that attempt's matching mirror, so a failed Undo cannot win on reload.
Compensating a failed or cancelled rest uses the same locked comparison,
allowing only the exact failed attempt's rescue if present. A failed
compensation retains its own pre-rest rescue without clearing a later edit.
Ordinary edits still stage their rescue synchronously before waiting for the
lock and keep it on failure.

### Saved public books

The standalone Sheet saves a copy automatically after the configured books
download, their inherited rules resolve and the Sheet builds its catalog.
On later visits the Sheet can use that copy even when the **public book
servers** aren't reachable. The site, its two local index files, local books
and core data must still load. This is not a general offline mode. A copy is
specific to this browser and site path; private browsing and storage eviction
can remove it.

**Settings → This browser → Clear public book cache** removes only these
copies, including pending updates. The size shown is the raw file size,
counting shared files once, not browser database overhead. Clearing does not
remove installed books, characters or edits. It leaves open sheets alone.
Next time, connect to the book servers to download a new set. Neither
character export nor **Save State** includes this cache.

Each open sheet keeps its own rules. A background check uses normal HTTP
freshness and downloads changes for the **next open**. A candidate must
still pass the real merge and Sheet catalog checks before it can replace the
verified set. If a check fails, read **Book loading → Details** for any known
file or required source. **Retry** never replaces an open character's rules.
After a successful retry, save any edits and reopen. Without a usable saved
set, the loader can retry the merge once without books that depend on an
unavailable source. It never saves this partial result. If it can't identify
the affected books safely, the combined catalog stays unavailable.

The cache covers public JSON under the default homebrew and prerelease
repositories, not custom repositories, uploaded books, local files, fonts
or images. Changing the ordered index, local book contents or installed
books prevents replay under the old configuration. When a publisher forbids
storage or the browser lacks room, usable downloads still work in this tab.

**Class rules unavailable.** Before loading even a temporary State, the Sheet
checks the winning raw save (including a newer rescue) against its loaded classes
and their attached subclasses. A different book's same-named choice is not a
replacement. A saved short name such as `Life` can identify `Life Domain` only
when it resolves uniquely for that parent class, edition and subclass source.
When a homebrew class offers both an official subclass and its adaptation
for another edition, an exact full name and book can select the unique
original if neither printing targets that homebrew class directly.
If an older save has no subclass selected, the check also considers the subclass
that migration would recover from its owned features, never from history alone.
An owned subclass feature without `subclassSource` uses its own `source`, then
the class source, in the same order as migration.
A missing named, source-qualified choice needs corroboration from
the character's matching level history, owned features or a book declaring that
source. An unresolved copy missing its feature list is also unavailable. Failed
URLs alone, old history without a current choice, manual/custom entries and
unidentified legacy entries do not block a sheet.

The affected character stays unopened rather than recalculating features, spell
grants or resource limits. The roster, rescue and queued transfers stay intact.
The previous sheet stays selected, or startup offers a separate unsaved draft.
**Download original JSON** saves the selected raw snapshot without repairs.
Restore the indicated books, using **Retry** where offered. A download does not
update this tab's rules: use **Retry in new tab** (also works for a rescue with
no roster row), or save other edits, reload and select the character again.
The Import dialog and Play Mode accept a flat character, `{character: ...}` or
the Sheet's `{version, data}` format. Both check the character inside the file,
not the wrapper, before loading. The dialog keeps the entered JSON for retry.
Play Mode uses **Replace current character**: a successful import keeps the
current ID and saves the replacement. A rejected file leaves the current sheet
and saved copy alone and can be selected again.
If a live sheet loses required rules,
save and live transfers stop and unload won't overwrite its rescue. Export edits
before reloading. This check does not audit individual grants, spells, items,
or other character content.

**Delete** asks about one character. **Bulk delete…** is separate, below the
unfiltered list when there are multiple saves. Review the selection and confirm;
three or more require typing `DELETE`. If any selected save or recovery copy
changes before confirmation finishes, the whole deletion stops. Review the
refreshed list before trying again.

Normal and bulk deletion share one exact-ID transaction. A changed editing
session invalidates confirmation. If any target is being edited elsewhere,
the entire deletion stops before staging even one marker.
Deletion of the active target opens a pristine draft and removes the URL's `id`;
deletion of an inactive target preserves the current survivor. Bulk deletion
rereads the roster after confirmation rather than writing its dialog snapshot.

Before removing canonical rows, deletion stages compact localStorage evidence
at `charsheet-deleted__<id>`. A marker **and an absent canonical row** block
mirror-only recovery and stale-tab/queued-write resurrection. A still-present
canonical row means an interrupted or failed deletion, not an invalid character.
Failed staging rolls back every marker from that attempt; a failed canonical
write retains the character and its rescue. Markers contain no character payload
and are retained until site storage is explicitly cleared: automatic expiry could
allow an old, still-open tab to resurrect a deleted ID. If evidence cannot be
stored, deletion stops rather than weakening this guarantee. If readback
fails after a deletion write, markers remain until the result can be checked.

Save failures block navigation, keep the current sheet available, and show
retry/export guidance. Import dialogs remain open with the entered JSON; explicit
Save/Import never show success after Page returns failure. If transfer-queue
cleanup fails **after** canonical deletion, the message states that the characters
were deleted but cleanup failed. Reloading is safe because deletion evidence
still blocks recovery.

A failed duplicate remains the visible copy, with a rescue-capable URL and an
ordinary Save retry; the original row is retained. If a new import is admitted
but its final repair save fails, retrying that open import dialog updates the
same exact imported ID rather than appending another copy. An import committed
after another navigation remains saved but inactive and does not auto-save the
unrelated new selection.

## Core Data Structure (`_data`)

All character information is stored in a private `_data` object. Understanding this structure is essential for working with the state.

### Inspecting stored resource pools

Use `state.getResourcePoolSnapshot()` for a read-only view, or
`CharacterSheetState.projectResourcePools({resources, features, spellcasting})`
for an already-normalized detached actor. Unlike `getResources()`, neither
repairs grants, creates rows or projects gemstone and synthetic counters.
Each stored row yields a detached `id`, `name`, `current`, `max`, `recharge`,
`shortRestRecovery`, `featureId`, `linkedInnateSpellId`, `kind` and `issues`.

`mirrored` means a matching feature use counter (even without a mirror flag)
or a reciprocally linked innate spell. Count the balance once. An owner
without uses or a pool with no feature ID can be `independent`. Never join by
name. For `unresolved` rows, withhold the affected calculation and inspect
`issues`: links can be missing or ambiguous, counters or recovery metadata
can disagree, and `feat-link-unchecked` requires a separate feat check.
The snapshot reports stored values, not grant validity or a recovery decision.
Recheck the actor and live balance before using the existing writer.

**Single-use features.** Proficiency or an ability modifier can change an
effect without adding uses. For example, a Gnoll's Thrill of the Hunt lasts
more hours as proficiency increases, but the mark stays spent until a long
rest. Healing Hands and Celestial Revelation also recover on a long rest.
Sacred Protection and Enthralling Performance recover on either rest.
Unstable Poison tracks one brew per rest, not the bonus to tool checks.
For features with an alternative payment, the counter tracks the free use.

On load and recalculation the sheet checks the feature and its `featureId`-linked
pool. A full legacy pool becomes 1/1; if either counter records a spent use,
both stay at 0/1 until the appropriate rest. A separate counter with the same
name is not evidence of use. Spell preparation and infusion duration do not
grant charges. Genuine scaling counts, such as Chronological Interference,
still grow with proficiency.

For these grants, a second pool with the same owner but a different purpose
(such as salve doses) is independent. Only the matching activation name or
an explicit mirror identifies the use counter. Repair skips custom grants
and ambiguous links rather than guessing which balance to overwrite.

### Rest recovery calculation

`state.getRestRecovery("short" | "long")` reads the current actor without
grant repairs, time advancement, rolling, saving or creating an Undo point.
It returns `{restType, available, duration, rows}` (a forbidden actor instead
gets `available: false`, a reason and no rows). A row identifies its `kind`
and `id`, current balance and maximum. A level-2 ordinary slot and level-2
Pact slots are separate rows. `fixed` includes the capped `change` and `next`;
`full` and `unchanged` cost nothing. `expires` identifies an above-cap slot
that returns to its limit. `roll` supplies only the pending `formula`;
`unresolved` withholds the amount. Neither is a promise of a refill.

Resource rows start with `getResourcePoolSnapshot()`. Linked uses appear once,
including older features without a mirror flag. Feat ownership requires
`CharacterSheetState.isFeatUsePool`, not just a matching feat ID. A registry
grant or triggered die can be a separate balance. The calculation projects
legacy Fighter limits without mutating them. Stale Channel Divinity metadata,
an expiring Tinker Drain cap, ambiguous links and unsupported formulas are
examples where a definite amount is withheld.

This is the automatic counter and charge calculation, **not** a simulated
rest. Conditional choices (including Arcane/Natural Recovery), special class
effects such as Sorcerous Restoration, companions, item powers and gemstone
runtime retain their own operations. `projectDialogHitDice` marks a short
rest spend as a `choice` and computes long-rest recovery by die type. The
direct State path retains its different total-allocation rule. Likewise,
the dialog's legacy long-rest fallback for nonstandard resource and feature
triggers is not a rule for direct State calls. Such rules are not forecast.

Sheet and Play use the Rest dialogs. The separate elixir transaction,
`completeLongRest()` after its interruption check, and eligible companion
actors use the State path. Both call the same slot, counter and item recovery
helpers; never call a full `onShortRest()` or `onLongRest()` in addition to
dialog confirmation. Apply via the existing writers against current values,
not by writing back preview rows. Passive previews never use
`rechargeItemCharges({commit:false})`: that is an explicit manual roll.

### Resource mutations and manual rendering

Overview, Features, and Combat read the same canonical resource state; their
counters are not separate balances. Generic pools use `setResourceCurrent`,
synthetic Fighter pips use `setSyntheticCombatResourceRemaining`, Stamina uses
`setStaminaCurrent`, and custom limited abilities use their own use/restore APIs.
Limited custom abilities and paid toggles route linked pool changes by ID
through `setResourceCurrent`, so the feature and any linked innate spell keep
the same balance. A feat's own pool updates its card by matching `featId`
and name, never by name alone. Separate registry grants and triggered dice
do not change the feat's uses. Activation pays the full cost or nothing. Deactivating is
free, and a manual **+1** restores one point, not the cost of the last use.

On opening a Fighter, class reconciliation prepares Second Wind and Action
Surge before Overview renders. Second Wind uses belong to the feature. The
loader keeps its explicitly linked mirror ID so favorites and custom abilities
survive a reload, but still removes stale independent Fighter counters.

The Page's resource actions capture the actor, raw data, character ID and load
generation. A second submission of the same pending action is ignored; a new
load can act immediately. Recheck the chosen grant and price after each choice.
For example, changing a Bard's uses while choosing an Inspiration rider cancels
the old choice, even if the new balance would still cover it. A pool with a
duplicate ID or conflicting mirrored counts cannot authorize payment. Combat
pips remain manual corrections, not an invitation to apply a rider.

`Page._pFinishResourceAction()` refreshes the committed change and requests
the result of a guarded save. The transient result shows the pool before and
after payment. **Not saved** means the spend is already on the sheet. Retry
saving or export a backup; do not use the ability again to save it. If the
character changed during storage, inspect the original character first.
There is no separate transaction log or automatic refund on a save failure.

`Page._refreshResourceDisplays()` is the shared, render-only path. It updates the
Overview and Features rows, activation availability, Combat resource/Fighter/
action displays, Stamina number, feature and feat Use buttons, Overview
favourites, custom-ability panel, and the active Play Mode view. It does not
spend, save, or recursively call the full character renderer. Invalid pips
and clamped Stamina adjustments do neither.

Do not replace this targeted refresh with `Combat.render()`: that full renderer
clears an armed spell rider and can dismiss a pending post-attack offer. Resource
corrections must preserve the ongoing attack flow. Augmented resource Use still
goes through the existing resource-use transaction and feature activation path;
cancellation spends and saves nothing. Pending state-end saves retain their
separate resolution, persistence, and full-render lifecycle.

**Scope:** Overview favourites use the same exact-ID payment paths as the
corresponding cards. Play Mode's separate quick-feature, menu, ability and
favourite shortcuts still call `useFeature` directly; they do not inherit
these guarantees. Bespoke class handlers continue to own their own rules.

### Progression History

`levelHistory` is a versioned decision ledger, not only a list of sparse receipts.
Each chronological level records its class assignment, compatibility `choices`,
and normalized `decisions`. The shared `CharacterSheetProgression` manifest
regenerates every expected opportunity from the loaded catalogs, including
choices which were skipped and therefore never appeared in older history.
Legal option catalogs remain runtime-only and are not serialized into character
saves. Structural history completeness means every character level has a row;
decision validity is checked separately by the Respec manifest.

Decision semantic keys contain class identity, class level, decision type,
source feature, and slot, but not character level. This lets choices follow their
class-level opportunity when multiclass order changes.

`progressionOwnership` tracks overlapping progression sources for skills, tools,
languages, expertise, and permanent spells. Respec detaches only the source being
changed and keeps the mechanical value if another decision or a preserved
import/manual origin still owns it. Cascades prune removed semantic sources and
delete only values which no surviving or preserved source requires. See
[22-respec.md](./22-respec.md).

### Feat ability alternatives and effect ownership

`CharacterSheetClassUtils.getFeatAbilityOptions` preserves every authored
`ability.choose` alternative. `resolveFeatAbilityChoice` validates one
exclusive selection and returns its full ability allocation; acquisition
and candidate editors use the same resolver as the shared picker.
Scalar legacy `choices.ability` selects a compatible one-score option.
Multi-score choices reuse ordinary ASI allocation maps, with
`choices.abilityOption` recording the alternative index.

`applyFeatBonuses` applies only the resolved allocation and records actual
capped changes in the owned feat's `appliedEffects.abilityDeltas`. Each
repeatable acquisition retains its separate feat ID and source decision
key. Progression child receipts derive each delta from that feat receipt,
including a zero grant at the cap; they do not reconstruct the authored
amount when an exact modern receipt is available. Respec updates both the
saved allocation and its receipt, and teardown reverses every split delta
once without touching another acquisition. Legacy scalar evidence adoption
remains supported for old saves with empty receipts.

### Generated class summons

Feature-created deployables use the existing `_data.companions[]` store with
`type: "class_summon"`. New generated records add a reusable
`generatedClassSummon` ownership envelope containing exact source-qualified
template/class/subclass/feature UIDs, a generated slot, and a generation
version. `generatedClassSummonRevisions` persists only the latest revision
cursor per ownership slot so a retired deployable can be recreated with a
monotonically newer identity after save/load.

The record stores mutable runtime state only. For the EFA Eldritch Cannon this
is form, size, placement, mobility, owner distance, current HP, remaining game
minutes, payment metadata, optional creation-tool receipt, and instance
revision. The receipt is a stable reference to the equipped, positive-quantity,
proficient Smith's Tools or Woodcarver's Tools wrapper used at creation; legacy
records may omit it, and removing the tool later does not retire the cannon.
AC, maximum HP, immunities, and current attack/save/form calculations are
projected at read time from `data/objects.json` and the exact `Artificer|EFA`
owner level. Generated summons are never inventory items.

`reconcileClassSummons()` is the load/import and owner-change boundary. It
returns explicit kept/clamped/retired results and reasons while enforcing
template/source identity, owner/subclass eligibility, slot ceilings, legal
runtime values, deduplication, zero-HP/duration retirement, and HP clamping
without healing.

Generic companion access (`getCompanions()`, `getActiveCompanions()`,
`getCompanion()`, generic render controls, and generic removal) excludes
generated records. Those APIs require the full legacy companion shape and
would otherwise expose unsupported controls or persist fake derived fields.
Dedicated class-summon APIs remain the only read/mutation surface, while
`toJson()` continues to serialize the compact record from `_data.companions[]`.

EFA cannon creation is a higher-level transaction over that compact lifecycle.
`pCreateEfaEldritchCannons()` validates one request or, at level 15, two
requests before spending anything. Two-cannon creation is available only when
both slots are empty. One Magic Action creates the batch; the free Long Rest
use pays for either one or both cannons, while spell-slot creation spends one
explicit normal/Pact slot per cannon after aggregating every requested pool.
`pCreateEfaEldritchCannon()` remains the compatible one-cannon delegate. The
callback-backed persistence commit is atomic: a failed save restores the full
pre-request state, including action economy, resource/slot counts, summon
revisions, and both companion records, then attempts to persist the rollback.
Resource-less Milestone 2 saves initialize the use as spent only when a
surviving exact-owner cannon records `createdWith: "freeUse"`; explicit
resources remain authoritative.

Base operation remains on dedicated EFA APIs:
`validateEfaEldritchCannonActivation()` /
`activateEfaEldritchCannon()` enforce the 60-foot owner range, optional
15-foot movement, form target ranges, and the canonical Bonus Action slot in
combat. Position, HP damage/healing, `mending`, Magic Action dismissal, and
explicit duration-ending each have source-specific methods. Protector applies
the ordinary temporary-HP replacement rule to self only; another creature's
rolled result is reported without mutating another character.

At level 15, `validateEfaEldritchCannonActivations()` /
`activateEfaEldritchCannons()` prevalidate both request/roll pairs and commit
both activations with one canonical Bonus Action. A failed request spends
nothing. Finishing a 60-minute Short Rest or 480-minute Long Rest retires every
active EFA cannon through the duration-expiry path; the Rest UI captures its
full snapshot before that mutation, so Undo restores records, HP, duration,
revision cursors, cover, and resources.

After surviving damage at level 9, an in-combat cannon within 60 feet may arm
one transient `pendingEfaCannonDetonation` trigger while the Reaction is
available. Decline clears it without spending or retiring anything.
`pDetonateEfaEldritchCannon()` spends the canonical Reaction, retires the exact
revision as `detonated`, and reports `3d10` force damage in a 20-foot radius
against the owner's spell-save DC (Dexterity, half on success). Its rollback
snapshot is intentionally post-damage: a persistence failure restores the
Reaction and damaged cannon without undoing the damage that created the
opportunity. Pending triggers are never trusted across load, reconciliation,
owner removal, new damage, or action-economy reset.

Cover is a reusable projection rather than an Artillerist AC special case.
`getCoverProjections()` gathers active cover effects and generated-cannon
sources; `getCoverProjection()` applies only the highest grade once while
retaining all equal-grade sources for AC/save breakdowns. Half Cover therefore
adds +2 AC and +2 Dexterity saves whether one or several sources apply. Smite of
Protection, Cover of Darkness, and EFA Shimmering Field Projection all use this
primitive. Only the EFA owner is mutated for cannon cover; allies within 10 feet
are reported by the Combat UI.

### Basic Information

```javascript
this._data = {
    // Identity
    name: "",                        // Character name
    race: null,                      // Race object from 5etools
    subrace: null,                   // Subrace if applicable
    background: null,                // Background object
    alignment: "",                   // Alignment string
    
    // Appearance & Personality
    appearance: "",
    personality: "",
    ideals: "",
    bonds: "",
    flaws: "",
}
```

### Class Structure

Classes are stored as an array, supporting multiclassing:

```javascript
classes: [
    {
        name: "Fighter",            // Class name
        source: "XPHB",             // Source book
        level: 5,                   // Levels in this class
        subclass: {                 // Subclass (null if not chosen)
            name: "Champion",
            shortName: "Champion",
            source: "XPHB"
        },
        hitDiceUsed: 2,             // Hit dice spent (for recovery)
        isStartingClass: true,      // First class taken
    },
    {
        name: "Rogue",
        source: "PHB",
        level: 3,
        subclass: {
            name: "Assassin",
            shortName: "Assassin",
            source: "PHB"
        },
        hitDiceUsed: 0,
        isStartingClass: false,
    }
]
```

### Ability Scores

Each ability score has multiple components for tracking different sources of bonuses:

```javascript
abilityScores: {
    str: {
        base: 15,              // Point-buy or rolled value
        racialBonus: 2,        // Bonus from race
        asiBonus: 0,           // From Ability Score Improvements
        miscBonus: 0,          // Items, feats, etc.
        overrideValue: null,   // Manual override (e.g., headband of intellect)
    },
    dex: {base: 14, racialBonus: 0, asiBonus: 2, miscBonus: 0, overrideValue: null},
    con: {base: 13, racialBonus: 1, asiBonus: 0, miscBonus: 0, overrideValue: null},
    int: {base: 10, racialBonus: 0, asiBonus: 0, miscBonus: 0, overrideValue: null},
    wis: {base: 12, racialBonus: 0, asiBonus: 0, miscBonus: 0, overrideValue: null},
    cha: {base: 8, racialBonus: 0, asiBonus: 0, miscBonus: 0, overrideValue: null},
}
```

### Hit Points

Temporary HP grants use `grantTempHp(amount)` or `grantOwnedTempHp(amount, owner)`,
never the replacement setter. The pool becomes the higher of its current value
and the offered amount; a lower or equal grant preserves any existing owner.
A higher unowned grant clears the previous owner. Damage consumes the shared
pool with `consumeTempHp`, retaining ownership until the pool reaches zero.
Save/load preserves the surviving pool and its valid owner.

`setTempHp` and the optional `temp` argument to `setHp` remain direct
replacement APIs for editing, clearing, and snapshot restoration. Companion
grants use `setCompanionTempHp`, which likewise retains a higher existing pool.

**Damage** uses `applyDamageDefenses` for the preview and `takeDamage` for
the actual hit. It stages a rescue and starts saving before any follow-up
choices. Later changes such as ending concentration save their own updated
snapshot. Dismissing a prompt does not write the hit again. If a write
fails, **Characters → Retry save** saves the current sheet, not the action.

The HP Undo snapshot records current HP, temporary HP and its owner at the
hit, including a successful zero-HP intervention. It applies once, only on
the same character with that exact after-state. It does not restore a slot,
an intervention use, a broken spell or its effects. Typing in an HP field
is a correction: it clears Undo and does not count as damage.

```javascript
hp: {
    current: 45,               // Current HP
    max: 45,                   // Maximum HP
    temp: 0,                   // Temporary HP
    maxModifier: 0,            // Bonus/penalty to max (e.g., from exhaustion)
},
hitDice: {
    d10: {max: 5, current: 3},
    d8: {max: 3, current: 3},
},
deathSaves: {
    successes: 0,
    failures: 0,
},
```

### Proficiencies

```javascript
// Saving Throws (array of ability abbreviations)
savingThrowProficiencies: ["str", "con"],

// Skills (array of skill names)
skillProficiencies: ["athletics", "intimidation", "perception", "stealth"],

// Expertise (double proficiency)
skillExpertise: ["stealth"],

// Tools
toolProficiencies: ["Thieves' Tools", "Gaming Set (Dice)"],

// Languages
languages: ["Common", "Dwarvish", "Thieves' Cant"],

// Weapons (strings or patterns)
weaponProficiencies: ["simple", "martial"],

// Armor
armorProficiencies: ["light", "medium", "heavy", "shields"],
```

Hit Dice are stored by die type, not by class. Overview's **Use Hit Die**
spends the only available pool directly or, for different die types, asks which
class/die pool to use. Canceling does nothing; a selected pool is checked again
before spending. Shift-click rolls that die's maximum face. The die is spent
once and rolled healing is applied once, capped at maximum HP. Short Rest
retains its own per-pool choices.

Armor categories (`light`/`Light Armor`, `shield`/`Shields`) and weapon
categories (`simple`/`Simple weapons`, `martial`/`Martial weapons`) are compared
by canonical meaning when added, including multiclass grants. Named
proficiencies (such as Longsword versus Shortsword), different tools, and
distinct languages/dialects remain separate. `getProficiencies()` returns a
de-duplicated **display copy**, including for older saves with duplicate raw
entries; it does not rewrite the saved arrays or the grant/ownership ledgers.
The Overview displays category-friendly labels, and its tool-check candidates
still use the unique tool entries. Multiclass receipts can record attempted
grants that were already owned by the first class, so reversing those receipts
must preserve that first-class grant; promoting a new first class re-applies
still-active class-feature grants afterward.

The XPHB level-3 Barbarian feature **Primal Knowledge** (also used by the
TGTT Barbarian) queues one skill proficiency from the owning class's
`startingProficiencies.skills.choose.from` list. The TGTT list includes
Endurance and Might; a PHB/TCE optional feature with the same name is
separate. The shared feature-choice picker excludes skills already proficient
and stores the chosen grant against the feature, so removing the feature
removes only that grant. A choice with no untrained skills remains pending
with a warning instead of silently claiming a new proficiency.

Class-feature reconciliation installs each resolved owner in the state class
catalog before restoring features, so an old save missing this feature can
queue the same source-correct choice even before the page's full
brew-merged catalog is available. It refreshes only the matching owner entry
and preserves other classes and editions in the catalog.

### Senses

The character sheet models the four canonical D&D 5e senses uniformly.

```javascript
senses: {
    darkvision: 0,   // range in feet
    blindsight: 0,
    tremorsense: 0,
    truesight: 0,
},
```

Race data ingestion honours **all four** senses as top-level numeric
fields on the race (and, if present, subrace) object — `race.darkvision`,
`race.blindsight`, `race.tremorsense`, `race.truesight`. The Builder,
main-sheet race application, and Respec's race-change path iterate
`CharacterSheetClassUtils.SENSE_DISPLAY_ORDER` so any new sense granted
by a race is picked up automatically without further plumbing.
Subrace values override race values when they exceed the race value
(e.g. Drow's `darkvision: 120` over the base Elf's 60). Prose-only or
conditional grants (e.g. "while submerged you gain blindsight 10 ft.")
stay in the race's `entries` block and are surfaced through the
active-state / toggle system, not through the numeric senses fields.

### Feature-Owned Companions

Feature companions remain ordinary records in `_data.companions[]`; there is no
Battle-Smith-only store. Exact ownership is carried by a full subclass-feature
UID:

```javascript
{
    id: "stable-companion-id",
    featureGrant: {
        type: "subclassFeature",
        uid: "Steel Defender|Artificer|EFA|Battle Smith|EFA|3|EFA",
        className: "Artificer",
        classSource: "EFA",
        subclassShortName: "Battle Smith",
        subclassSource: "EFA",
        level: 3,
    },
    setup: {...},        // persisted player choices
    lifecycle: {...},    // status, generation, and lifecycle timestamps
    uses: {...},         // companion-owned resources and current values
    turnUsage: {...},    // current action/reaction/feature flags
    hitDice: {...},      // die plus current/max counts
    scaling: {
        kind: "featureCompanion",
        featureUid: "...|3|EFA",
        registryFeatureUid: "...|3",
        identity: {...},
        summonerContext: {...},
        resolved: {...}, // detached JSON-safe rules output
    },
}
```

`CharacterSheetCompanionRules` is the sole formula authority.
`resolveFeatureCompanionRules(featureUid, summonerContext)` requires an exact
registered UID and an already-resolved context. Missing modules, descriptors,
or required context fields throw instead of falling back to a same-named TCE
feature.

`reconcileFeatureOwnedCompanion()` refreshes only derived identity, statistics,
actions/reactions, resource maxima, Hit Dice maximum, and the resolved scaling
overlay. It preserves the record ID, nickname/setup, arbitrary extension keys,
generation, lifecycle status/timestamps, turn usage, spent resources, spent Hit
Dice, conditions, and temporary HP. Current HP is kept exactly and is only
clamped when a new maximum is lower; a level or Intelligence increase never
heals the companion.

Whole-owner helpers (`getFeatureOwnedCompanions`,
`deactivateFeatureOwnedCompanions`, `removeFeatureOwnedCompanions`, and
`rebindFeatureOwnedCompanion`) compare the normalized full source-qualified UID.
They must not use `type`, display name, or subclass name, so EFA, TCE, and future
Reanimator companions can coexist safely. Deactivation, removal, and compatible
rebind also release only the affected companion's exact action/reaction receipt
keys, so a same-owner sibling is never refunded.

Reanimated Companion creation and lifecycle use the stricter canonical runtime
owner `Reanimated Companion|Artificer|EFA|Reanimator|RHW|3|RHW`. The six-part
registry UID remains the pure-rule lookup key, but cannot open a creation
transaction or match exact RHW teardown. Creation is exposed through
`getFeatureCompanionCreationBoundary()` and `pCreateFeatureCompanion()`:

- a versioned setup-choice transaction is derived from the pure companion rules
  before any action, payment, or tool receipt can commit;
- submitted modification options must match the transaction's exact ID, name,
  and `RHW` source, required count, uniqueness, unlock level, rules version, and
  acquisition level; stale or rejected transactions spend nothing;
- the Magic action is tracked only when combat action economy is active;
- payment is one persisted free creation per Long Rest or one selected level
  1+ spell/pact slot;
- the tool receipt comes from the shared spell-focus inventory resolver and
  must resolve immediately before the companion commit to an equipped,
  proficient `Tinker's Tools|XPHB` or another XPHB Artisan's Tool;
- action, payment, inventory, resource, and companion mutations roll back
  together when any final validation or core commit fails;
- an active exact-owner companion blocks replacement.

The free creation is a contextual `_data.resources[]` row carrying exact
`featureUid`, `classUid`, and `subclassUid` plus
`featureCompanionCreation.version`. Reconciliation preserves spent state. When
loading an exact active companion without that row, migration conservatively
infers the free use as available only when the saved creation receipt proves a
spell-slot payment; free-paid or unknown active instances infer it as spent.

An active Reanimated Companion persists a stable companion ID, generation,
current/max HP, Hit Dice, optional `setup.appearance`, exact `featureGrant`,
detached resolved rules, and `lifecycle.creationReceipt`. R4a stores the
canonical modification receipt at both
`setup.choices.modifications` and
`lifecycle.creationReceipt.setupChoices.modifications`:

```javascript
{
    version: 1,
    transactionId: "feature-companion-setup-v1|...",
    ownerUid: "Reanimated Companion|Artificer|EFA|Reanimator|RHW|3|RHW",
    rulesVersion: 2,
    acquisitionLevel: 9,
    requiredCount: 2,
    selectedOptionIds: ["arcaneConduit", "bloated"],
}
```

The acquisition level and selected IDs are immutable for that generation.
Reconciliation can change current-level HP/Hit Dice maxima, spell attack/DC,
PB/INT-derived numbers, and Improved Reanimation, but it never adds, drops, or
repicks a modification. Level 15 therefore affects an existing level-9
generation's global formulas without silently granting its third choice; a new
level-15 generation receives a fresh three-choice transaction.

The receipt also includes stable owner identity, payment before/after values,
Magic-action status, and the shared inventory wrapper/entity tool reference.
R3 deferred saves remain explicitly `legacyDeferred` rather than receiving
invented choices. They still receive current-level Improved Reanimation because
that feature scales independently of the creation choice.

All five modification effects are projected from
`CharacterSheetCompanionRules` into `companion.scaling.resolved`: Arcane
Conduit origin/range/school/INT and future turn-receipt metadata, Ferocity's
`d6`, Bloated size/push/Death Burst INT, Gaunt movement/climbing/fear aura, and
Moist swimming/squeezing/acid retaliation. The exact active snapshot is also
available at
`getFeatureCalculations().reanimatedCompanion.activeCompanion`.
Generation-scoped operation metadata receives a deterministic key containing
the exact owner UID, source UID, companion ID, lifecycle generation, and action
UID. Reconciliation and save/load reproduce the same key without creating a
turn receipt; a replacement generation receives a different key.

Lifecycle APIs are `killFeatureOwnedCompanion()`,
`pDismissFeatureOwnedCompanion()`, `handleFeatureCompanionSummonerDeath()`, and
`applyFeatureCompanionRest()`. Ordinary death leaves the record dead at 0 HP
and emits its detached Death Burst once. Early dismissal spends its Magic
action and removes the companion without a burst. Summoner death kills at 0
HP, emits once, and removes it. Short Rest changes neither companion nor
creation payment; Long Rest expires exact-owner companions and restores the
free creation. Exact subclass loss removes only the canonical RHW companion
and creation resource. Name-only, wrong-source, foreign-owner, player-created,
and unsupported provenance records are not adopted or removed.

Legacy Steel Defender migration is intentionally narrower than the generic
runtime contract. It binds only one exact `steel_defender` statblock whose
name/source match one exact-source Artificer/Battle Smith owner. Missing source,
cross-source ownership, duplicate candidates, or an already-bound owner remain
untouched. Outcomes are exposed by `getFeatureCompanionMigrationStatus()` under
`migrationFlags.featureCompanionLegacyV1`; migration never creates a companion,
heals it, or initializes resource/Hit Die current values above zero.

Acquisition/setup lives in the generic versioned
`featureCompanionSetups.records` store, keyed by the normalized full feature
owner UID. A record contains `ownerUid`, `status` (`pending` or `complete`),
`eligibility` (`active` or `inactive`), source-specific `choices`, and the
compatible `companionId` when one exists. Pending setup is never represented by
a fake companion.

`registerFeatureCompanionGrant()` registers narrow source setup descriptors,
while `reconcileFeatureCompanionGrants()` provides the shared orchestration used
by Builder, Level Up, Quick Build, load, and Respec. For the EFA Battle Smith it:

- consumes the exact `Tools of the Trade|Artificer|EFA|Battle Smith|EFA|3|EFA`
  fixed-proficiency transaction;
- persists deferred appearance/body-shape choices without inventing defaults;
- creates or reuses exactly one
  `Steel Defender|Artificer|EFA|Battle Smith|EFA|3|EFA` companion after required
  setup is complete;
- preserves the companion ID across repeated reconciliation and compatible
  EFA/TCE rebinds; and
- marks lost exact grants inactive/`vanished` instead of deleting the record.

`getFeatureCompanionSetupRecord()`,
`getFeatureCompanionSetupToolState()`,
`getFeatureCompanionSetupMissingChoices()`,
`updateFeatureCompanionSetup()`, `deferFeatureCompanionSetup()`,
`completeFeatureCompanionSetup()`, and
`getPendingFeatureCompanionSetups()` expose the persisted transaction without
copying any companion formula. `CharacterSheetCompanionRules` remains the sole
formula authority.

Both renderers open that transaction through
`CharacterSheetPage.pShowFeatureCompanionSetup()`. The setup modal uses native
required controls, focuses the first missing choice, announces validation,
defer, cancellation, and error outcomes, then restores focus to either the
still-pending setup button or the created companion after the shared render.
Play Mode suppresses the legacy summon route only for an exact EFA setup
record, so same-name TCE/RHW content is not captured.

In-play operations use one State transaction from both desktop and Play Mode:

```javascript
state.getCompanionOperationAvailability(companionId, operation, options);
state.performCompanionOperation(payload);
state.commandCompanionAction(options);
state.useCompanionRepair(options);
state.useCompanionReaction(options);
state.spendCompanionHitDie(options);
```

The transaction preflights the exact feature owner, companion state, target and
range acknowledgement, resources, companion action/reaction receipt, and owner
command method before any mutation. A later failure rolls back the exact
receipt, owner Bonus Action or canonical Combat Attack replacement, resource,
and HP snapshot. `resetTurnEconomy()` remains the only turn reset; changing or
loading `combatRound` never releases a companion action/reaction.
Registry-backed operations require the descriptor's canonical runtime owner
and an exact source-qualified companion record; compact six-part or malformed
collisions never reach the resolver. The generic non-attack action set is Dash,
Disengage, Dodge, Help, Hide, Influence, Magic, Ready, Search, Study, and
Utilize. Attack remains available only through an explicitly registered
operation such as Force-Empowered Rend or Dreadful Swipe.

The interaction layer remains shared too:
`CharacterSheetPage.pUseCompanionOperation()` supplies both desktop and Play
Mode. Controls carry stable focus keys for post-render restoration, visible
disabled reasons are connected with `aria-describedby`, and a polite live
region reports cancellations and complete success summaries. Play Mode's
native owner-cost/Dodge/other-action controls still call the Page method; they
do not mutate State or maintain a second resource store. Mobile layouts stack
the setup and command controls, preserve 44px targets, and keep primary actions
above statblock details.

EFA Force-Empowered Rend uses the rules registry's spell attack and
`1d8 + 2 + INT` force damage. Repair can heal a modeled Construct atomically or
return a manual-application amount for a confirmed external Construct/object.
Deflect Attack consumes only the defender Reaction and gains its registry-owned
level-15 retaliation. Companion Hit Dice are d8s with the companion
Constitution modifier, staged by the existing Short Rest dialog, and never
touch player Hit Dice. A long rest restores EFA Repair and half companion Hit
Dice (rounded up) without healing or resurrecting the defender.

Arcane Jolt consumes the committed Rend result through the shared
`CharacterSheetPage.pOfferEfaArcaneJolt()` post-hit flow; it does not add state
to the companion operation result or duplicate the companion receipt store.
Battle Ready weapon substitution uses the shared item classifier and attack
identity described in `06-combat-system.md`.

The print/PDF renderer recognizes the exact source-qualified EFA owner and reads
the reconciled `scaling.resolved` overlay plus public State APIs. It presents the
chosen name/appearance/body shape, resolved statistics, saves/skills, defenses,
Hit Dice, Repair, actions, reactions, command policy, Arcane Jolt tracker, and
Improved Deflection without copying companion formulas or persisted derived
values. TCE, RHW, name-only, and generic companions stay on the generic PDF path.

Death/revival/replacement transitions and E2E remain outside this milestone.
The PDF does not infer or display lifecycle state that State does not model.

The Reanimated Companion R4b boundary adds source-exact State execution while
preserving the R3/R4a creation, lifecycle, and immutable generation choices.
The generic companion operation transaction now executes default Dodge and
Dreadful Swipe command rules, including Bonus Action/incapacitated autonomy,
critical dice, Improved Reanimation, and manual Swipe riders. Dedicated
source-safe State methods execute Lightning Absorption/damage-to-zero, one-shot
Death Burst target results, Gaunt, Moist, Arcane Conduit origin plus stable
per-generation turn receipt, and Life Transfer's Reaction/heal/death rollback.
Summoner death prevalidates every required Death Burst result before mutation,
then removes the companion only after that manual result is attached; omitted
or invalid target/save/roll input leaves the companion byte-stable. Runtime
range, save, damage, and trigger amounts accept only actual finite numbers, not
numeric strings, booleans, arrays, objects, null, or blank values.

All choice-dependent runtime rules resolve from the active companion's
persisted R4a setup receipt. Arcane receipts use M1E `turnId`, survive
save/load and `combatRound` changes, and reset only through
`resetTurnEconomy()`. Exact generation keys are removed on replacement,
dismissal/removal, source loss, and Respec Apply without pruning Battle Smith,
TCE, foreign, or malformed six-part collision state. R5b consumes these
boundaries in the Companions Manager and Play Mode; E2E/export behavior remains
outside that milestone.

R5a adds the descriptor-driven Companions-tab Manager foundation. Every
registry-backed feature companion is summarized from
`CharacterSheetCompanionRules` plus its detached `scaling.resolved` snapshot:
exact source-qualified identity, lifecycle state, AC/HP/Hit Dice,
movement/senses, immutable modifications, creation tool/payment provenance,
and read-only Action/Reaction availability. Owner, creature source, resolved
identity, and modification-receipt mismatches render as explicit invalid/setup
diagnostics; the UI never name-adopts a same-label or wrong-source record.
Registry companions without a dedicated safe operation UI model are
overview-only and never fall through to the legacy generic companion card's
direct HP, dismissal, or `usedAction` handlers. This is structural rather than
keyed to a transient runtime status: EFA/TCE Steel Defenders retain their
supported operation card, while RHW remains Manager-only before and after R4b.

When an executable companion runtime exists, Manager readiness reads the
canonical status returned by
`getCompanionOperationAvailability(id, "action", {actionKey: "dodge"})`.
Deferred R4a records fall back explicitly to legacy `turnUsage`;
inactive/dead/invalid lifecycle state remains unavailable. Canonical status
takes precedence over stale legacy flags, and `resetTurnEconomy()` restores the
displayed availability.

RHW creation remains a distinct R3 transaction. It does **not** use Battle
Smith's persisted `featureCompanionSetups` record or
`completeFeatureCompanionSetup()`. The Manager reads the live
`getFeatureCompanionCreationBoundary()` result and creates directly only when
tool, payment, and modification choices are deterministic. Otherwise one
atomic review modal contains:

- the boundary's equipped, proficient XPHB Artisan's Tool references;
- free creation versus available spell/pact slots;
- the exact versioned Strange/Macabre/Superior modification transaction;
- optional appearance text; and
- a final transaction review.

The R3 boundary deliberately excludes transient combat action economy. The
Manager therefore also reads the shared
`isActionTypeAvailable("action", {trackOnlyInCombat: true})` gate. A spent
Magic action renders an explicit unavailable state, disables the surface, and
prevents both modal opening and transaction dispatch. The modal repeats this
gate beside its final live boundary validation so a later turn-state change
cannot close the review or spend anything.

Confirmation re-reads the boundary with the completed payment and setup-choice
payload before calling `pCreateFeatureCompanion()`. Cancel, stale validation,
and transaction failure do not save or re-render and report through an ARIA
live region. `CharacterSheetModal` owns focus trapping and restoration.

R5b adds one source-exact live-operation route. Manager buttons and Play Mode
buttons both call `CharacterSheetPage.pUseFeatureCompanionOperation()`, which
owns prompts, manual confirmations, persistence, result publication, and focus
restoration. Its single Page-to-State call invokes
`pDispatchFeatureCompanionOperation()`; that dispatcher supplies the immutable
RHW class/subclass/feature identities and delegates to the accepted R4b
methods. It does not add formulas, usage flags, or a parallel receipt store.

The Operate surface includes default Dodge, commanded Dreadful Swipe, typed
damage and Lightning Absorption, Gaunt, Moist, Arcane Conduit, Life Transfer,
pending Death Burst resolution, and canonical dismissal. Labels, ranges,
save DCs, modification availability, damage dice, and manual-rider copy come
from the active generation's detached descriptor result. Action, companion
Reaction, owner Magic Action, owner Bonus Action, and owner Reaction readiness
come from canonical operation/action-economy queries. Only
`resetTurnEconomy()` resets the persisted turn receipts.

Arcane Conduit registers a temporary exact `Artificer|EFA` committed-spell
hook, then uses the normal spell-casting flow. After a committed evocation or
necromancy cast, the player chooses one resolved damage roll and confirms the
companion's range; the R4b method then updates that roll and commits the
generation-qualified once-per-turn receipt. Cancelling the rider does not
spend its receipt, and save/load preserves a committed receipt.

Exact RHW feature-owned records never receive Play Mode's legacy direct HP
input, Heal/Damage buttons, dismissal handler, or `turnUsage` controls. A
source/setup mismatch suppresses those handlers and renders an explicit
diagnostic instead of name-adopting the record. Valid RHW generations use a
read-only HP display plus the shared canonical controls. Destructive controls
use the established danger semantic in both Manager and Play Mode, and each
Play button disables itself with `aria-busy` while its canonical operation is
pending so repeated activation cannot stack prompts. Dead generations remain
reachable only while Death Burst needs resolution. The collector accepts an
explicit zero target count for an empty emanation, still rolls and validates the
canonical damage dice, and persists the resolved receipt with `targets: []`.
Existing EFA/TCE Battle Smith setup, operation, lifecycle, and legacy `active`
behavior remain unchanged. R5b does not add E2E/export work or R6 surfaces.

Other feature companions still do not gain acquisition or lifecycle behavior
unless their registry policies explicitly support it.

### Spellcasting

```javascript
// Regular spell slots
spellSlots: {
    1: {max: 4, current: 2},
    2: {max: 3, current: 3},
    3: {max: 2, current: 0},
    // ...
},

// Warlock pact magic
pactSlots: {
    level: 3,                  // Pact slot spell level
    max: 2,                    // Number of pact slots
    current: 1,                // Currently available
},

// Spell lists
knownSpells: ["magic missile", "shield", "fireball"],
preparedSpells: ["magic missile", "shield"],
alwaysPreparedSpells: ["bless", "cure wounds"],  // Domain, etc.
ritualSpells: ["detect magic", "identify"],

// Top-level concentration list (not a spellcasting slot)
concentrations: [
    {id: "spell:Bless", kind: "spell", name: "Bless", spellName: "Bless",
     spellLevel: 1, spellSource: "XPHB", holderUid: "character:example", startedAt: 1234567890},
],
```

Persisted spells are object rows in `spellcasting.spellsKnown` /
`cantripsKnown`; the arrays above are the conceptual view. Base-class
`additionalSpells.prepared` grants are reconciled by
`populateClassSpells()` after the page injects the fully merged class and spell
catalogs. A row created only by the class carries `grantedByClass: true` and is
removed when its class-level requirement is lost.

If the exact `name|source` spell already belongs to the player, the reconciler
does not create or later delete a duplicate. It snapshots the row's
`alwaysPrepared`, `prepared`, `sourceFeature`, and `sourceClass` values, records
source-qualified `classGrantOwners`, and temporarily applies the class grant.
The inverse ordering is handled too: if a player or Respec decision selects a
spell that currently exists only because of a class grant, the add path converts
that row into the same reversible overlay before coalescing the selection.
Nested feat/feature spell choices use their progression-ownership claim rather
than a display-label allowlist, so their owner survives removal of the class
grant as well.
Player-chosen/orphan rows temporarily use the class source feature so the grant
does not consume a prepared/cantrip allowance; rows already owned by another
feature keep that feature's attribution so its teardown remains authoritative.
The original metadata is restored when the last class owner disappears. Respec
draft states receive the same class and spell catalogs before loading their
snapshot, so draft previews and committed characters use identical spell
identities and levels.

### Inventory

```javascript
items: [
    {
        id: "item-1234",
        name: "Longsword",
        type: "weapon",
        quantity: 1,
        weight: 3,
        equipped: true,
        attuned: false,
        charges: null,
        notes: "",
        data: { /* full 5etools item data */ },
    },
    {
        id: "item-5678",
        name: "Plate Armor",
        type: "armor",
        quantity: 1,
        weight: 65,
        equipped: true,
        attuned: false,
        charges: null,
        notes: "",
        data: { /* full 5etools item data */ },
    },
],
currency: {
    cp: 0,
    sp: 50,
    ep: 0,
    gp: 150,
    pp: 2,
},
```

Items may additionally carry a **material reference**, which is *never* flattened into the
item's own fields:

```javascript
{
    name: "Longsword",
    dmg1: "1d8",                                   // base value, never mutated
    material: {name: "Darkmetal", source: "TGTT"},
}
```

`getItems()` runs `projectItemMaterial()` over every item, so all downstream readers see the
projected stats (`dmg1: "1d10"`, `penetration: 2`, …). Use `getItemRaw(id)` when you need the
unprojected item — for example when previewing a *different* material. See
[21-item-materials.md](./21-item-materials.md).

#### Host-bound feature storage

Feature-owned item state belongs on the exact inventory item when the item's
identity is part of the mechanic. EFA Artificer Spell-Storing Item follows this
rule with a versioned `item._spellStorage` descriptor containing:

- exact wrapper and source-qualified item identities;
- exact source-qualified spell identity plus copied spell data;
- the owning `Artificer|EFA` class identity and snapshotted Intelligence
  modifier, proficiency bonus, spell save DC, and spell attack bonus;
- current/maximum uses; and
- repair metadata (`active`, `stale`, or `expired`).

The state reconciler validates the descriptor after load and whenever the
spell catalog, class levels, or host item changes. Host removal, host identity
replacement, and loss of exact EFA level/source ownership clean the storage.
Generated hosts additionally re-resolve the full accepted focus reference
(generated id, exact owner, catalog item, and creation receipt), so a
same-name replacement surfaces as stale. An unavailable spell catalog,
missing exact spell, unsupported storage version, or malformed owner/casting
reference also surfaces as stale instead of guessing a replacement. Saves
without `_spellStorage` need no migration.

The stored spell projects through the normal item-power API as
`kind: "storedSpell"`. Its use is an effect-first transaction with a
runtime-only pre-effect reservation for the exact storage/host/holder. A
concurrent duplicate holder returns `use-in-progress`; reservations from every
holder count against the host storage's shared remaining uses, so the final use
cannot resolve twice. Cancellation or effect failure releases only that exact
reservation. When capacity permits, different holders may resolve in parallel.
After the core effect resolves with the stored Artificer statistics, the exact
item use and in-combat holder turn receipt commit. This is an item effect, not
a class spell cast, so it does not publish committed-cast hooks, consume a
slot/component, invoke the focus gate, or apply/consume cast-sensitive damage
or on-cast riders.

The acting holder is carried into targeting. Self-only stored effects used by
an external holder return an explicit external-resolution descriptor and do
not mutate this character. Concentration-created active states, companions,
and temporary attacks may persist `effectOwnerId` and `effectHolderUid`;
holder-scoped teardown removes only artifacts owned by the concentration entry
being replaced. Older unowned effects retain spell-name fallback behavior.

#### Opening equipment packs

Catalog equipment packs expose a non-empty `packContents` array. The Inventory module resolves
every `name|source` UID against its loaded `_allItems` catalog before asking State to mutate
anything. Plain UIDs add one item, `{item, quantity}` entries add the requested count, and
`{special}` entries become custom inventory items because no catalog entity exists.

Opening is all-or-nothing. An unresolved UID or malformed entry produces an error that names the
unresolved content; no child item is added and no pack is consumed. After successful resolution,
`CharacterSheetState.openEquipmentPack()` adds the complete batch and decrements or removes exactly
one source pack under a rollback-backed transaction.

Every child payload stores `_fromPack: "Pack Name|SOURCE"`. `addItem()` includes this marker in its
stack identity: children from the same pack can merge, but they never merge into an ordinary stack
or a stack from a different pack. Special custom entries remain separate under the existing
`_isCustom` no-merge rule. Inventory rows surface the marker as a `From Pack Name` hint.

#### Wrapper-ID equipment bindings

Persistent mechanics that bind to a particular inventory row store the wrapper
`id`; they do not store the editable item name and do not infer identity from
derived equipment snapshots such as `_data.ac.armor`.

EFA Armorer's Arcane Armor binding is stored as:

```javascript
efaArmorer: {
    arcaneArmorItemId: "inventory-wrapper-id" // or null
}
```

The public state surface is:

- `getEfaArmorerModel()` — resolves the exact EFA model from structured
  `chosenSubfeatures` and level-history/canonical decision evidence.
- `getEfaArcaneArmorEligibleItems()` — returns equipped LA/MA/HA wrappers after
  source-aware Smith's Tools checks.
- `getEfaArcaneArmorTransformationStatus(id)` — returns the exact blocked
  prerequisite and player-facing remediation for one real armor row.
- `getEfaArcaneArmorBinding()` — returns the currently bound inventory row, or
  `null`.
- `getEfaArcaneArmorBindingStatus()` — reports active/suspended state and
  explicit reasons.
- `bindEfaArcaneArmor(id)` / `clearEfaArcaneArmorBinding()` — explicit result
  objects; invalid binds return an error code and message.
- `reconcileEfaArmorerState()` — the single mutation/load/death reconciliation
  path.

Smith's Tools proficiency and a canonical Smith's Tools inventory item are
transformation prerequisites, not ongoing Arcane Armor requirements. Once
bound, the armor remains Arcane Armor without the tools until another body
armor is equipped, the bound row becomes invalid, the exact EFA Armorer/model
is lost, or the character dies. Doffing only suspends worn benefits.

Dynamically generated item powers expose the lifecycle on that same inventory
row:

- `Transform` is a Magic action and revalidates every prerequisite before
  committing the wrapper binding.
- `Don` / `Doff` are Utilize actions backed by the existing equipped flag.
- Combat consumes one Action only after `invokeItemPower()` succeeds; stale or
  rejected powers spend nothing. Inventory can invoke the same powers outside
  combat without a combat-action gate.

While the exact bound row is worn and active, its AC snapshot retains the
wrapper `itemId`, allowing the speed/armor-requirement pipeline to ignore that
armor's Strength requirement without name matching. The same active wrapper ID
is added to the exact `Artificer|EFA` requirement returned by
`getSpellCastFocusRequirement()`. Focus selection and committed-cast receipts
therefore use the canonical source-qualified casting path; the armor cannot
satisfy an ambiguous, Wizard, or TCE Artificer cast, and another copy of the
same armor entity cannot replace the bound wrapper. Doffing or invalidation
removes both benefits immediately.

Doffing keeps the binding but suspends its mechanics. Equipping another body
armor, removing the wrapper, replacing it with a non-armor item, losing the exact
EFA subclass/model, or dying clears the binding. The three generated model
weapons use permanent `_efaArmorerWeaponId` values and retain their independent
wrapper IDs and customization across model switches/save-load. Only the selected
model row can expose an attack or item effect while the binding is active. Its
wrapper is derived-equipped only for that active/worn model; all other generated
rows are forced unequipped, and direct equip toggles reconcile back to this
derived state. Inventory hides the generic Equip control and labels each row
`Active Armor Model Weapon` or `Dormant: <Model>` from its stable ID.

The Short Rest and Long Rest dialogs expose one shared staged Armor Model
selector for an exact `Artificer|EFA` Armorer with a canonical model. A switch
requires an existing Arcane Armor binding, Smith's Tools proficiency, and a
canonical PHB/XPHB Smith's Tools inventory item. Those tool checks gate the
transformation only; losing the proficiency or item does not suspend an already
bound, worn Arcane Armor. Doffed bound armor can still switch models, with its
benefits remaining suspended until worn.

The selector does not mutate state until the rest is confirmed. Confirmation
revalidates the prerequisites and calls
`CharacterSheetClassUtils.replaceStructuredFeatureChoice()`, which updates the
materialized feature, `chosenSubfeatures`, level-history choice/replay data, and
the canonical decision/receipt as one rollback-backed transaction. The rest's
full pre-mutation snapshot therefore makes Undo Rest restore the prior model,
binding, and active generated row. If prerequisites become stale while the
dialog is open, the rest still completes but the model remains unchanged and a
warning names the failed prerequisite. The selector previews each model's
weapon and signature benefit in durable text as the selection changes, while
successful rest feedback names the old model, new model, and bound armor.

The active selected row supplies the EFA level-3 weapon baseline:

- Force Demolisher: Simple Melee, Reach, `1d10` Force, 10-foot normal reach.
- Thunder Pulse: Simple Melee, `1d8` Thunder, 5-foot normal reach.
- Lightning Launcher: Simple Ranged, `1d6` Lightning, 90/300-foot range.

All three default to Intelligence for attack and damage. Infiltrator's active
row also contributes Powered Steps (`+5` walking speed) and Dampening Field
(Stealth advantage) through the ordinary item-effect/named-modifier pipeline,
so armor disadvantage cancels it normally. Smith's Tools remain prerequisites
for the transformation/bind operation (and model switching), not ongoing
requirements after a binding is active.

At exact EFA Armorer level 9+, Improved Arsenal contributes +1 attack and +1
damage through `getEffectiveItemBonuses()` only for the active generated model
row whose permanent `_efaArmorerWeaponId` matches the worn, bound Arcane Armor.
The shared generated-attack resolver consumes those effective totals, so Combat
cards and rolls update without an Armorer-specific UI. The derived bonus does
not overwrite `bonusWeapon` or custom attack/damage fields; it composes with
them and disappears immediately on downgrade, doff/unbind, death, unresolved
model, Respec/source loss, or TCE/mixed-source ownership.

Generated mechanics use `_generatedItemBase` snapshots. Reconciliation updates
only fields that are absent or still equal to the previous generated base;
player renames, wrapper IDs/notes, bonuses, entries, effects, metadata, and
direct mechanical overrides survive model switches and save/load. Managed
passive effects have stable `_generatedEffectId` values so generated updates can
coexist with player-authored effects.

At exact level 15, Perfected Armor advances only the active generated row's
managed damage baseline (`2d6` Force Demolisher, `1d10` Thunder Pulse, `2d6`
Lightning Launcher). The same `_generatedItemBase` comparison moves or removes
the upgrade without replacing wrapper IDs, editable names, or player damage
overrides.

Guardian and Infiltrator each use a deterministic exact-owned Perfected Armor
resource ID. Both maxima are the Intelligence modifier (minimum 1), while
`metadata.efaPerfectedArmor.spentUses` preserves total expenditure across
Intelligence changes and model switches; Long Rest alone resets the spend.
Guardian validates the external save/pull context before the shared committed
Reaction transaction and returns adjacent melee follow-up descriptors after
commit. Infiltrator flight uses the shared active-state movement channel and
resolves twice the final live walking Speed without reapplying global movement
modifiers, then expires on `resetTurnEconomy()`. Lightning Launcher glimmer uses
opaque target IDs and the shared turn-receipt boundary to refresh a selected
existing target and expire on the canonical owner-turn reset. Its owner-only
disadvantage semantics remain distinct from Thunder Pulse's
disadvantage-against-others semantics.

Remaining Armorer work is limited to dedicated NPC/PDF export coverage and E2E
coverage. Level-9 Armor Replication uses the shared source-qualified
plan-extension and constrained generated-item-capacity contracts; it does not
add an Armorer-specific persisted ledger.
#### EFA Tinker's Magic and Magic Item Tinker

Base `Artificer|EFA` item operations reuse ordinary inventory rows and the generated-item
provenance system. They do not maintain a parallel feature ledger. The state API is:

```javascript
getEfaArtificerTinkerStatus();
getEfaArtificerTinkerOptions();
previewEfaArtificerTinkerTransaction(request);
commitEfaArtificerTinkerTransaction(request);
reconcileEfaArtificerTinker({reason});
applyEfaArtificerTinkerLongRestTransition();
```

Use `getEfaArtificerTinkerStatus()` for the toolbar, Combat and inventory
controls. Only `getEfaArtificerTinkerOptions()` resolves the creation catalog
(`tinkersMagic.itemUids` and `items`); the picker and transaction preview
still use that full, freshly resolved result.

Tinker's Magic creates distinct generated rows owned by
`Tinker's Magic|Artificer|EFA|1` with independent `featureSource: "EFA"`.
It resolves one exact item from the published 31-item `XPHB` list and uses the
existing exact focus/proficiency pipeline for equipped `Tinker's Tools|XPHB`.
Charge, Drain, and Transmute target only active rows owned by the exact
`Replicate Magic Item|Artificer|EFA|2` owner.

Every operation is previewed before commit. Commit snapshots `_data`, consumes
combat action economy only when combat is active, mutates through normal APIs,
and restores the snapshot on failure. Charge carries an explicit
`slotPool: "ordinary" | "pact"` whenever ordinary and Pact Magic slots share a
level, dispatches through `useSpellSlot()` or `usePactSlot()`, and writes a
deterministic clamped `chargesCurrent`. Drain uses `removeItem()` plus an exact
named `spellSlots:<level>` modifier. Transmute uses normal remove/create paths,
projects slot-exempt attunement correctly, creates the replacement unattuned,
and then calls normal `attune()` so an attunement failure rolls back the entire
transaction. Container spill, item-effect teardown, capacity, attunement, and
save/export behavior therefore stay shared with the rest of Inventory.

The only additional persisted record is:

```javascript
efaArtificerTinker: {
    version: 1,
    tinkersMagicUsesSpent: 0,
    drainUsed: false,
    transmuteUsed: false,
    drainSlotLevel: null,
    drainSlotAvailable: false,
}
```

Older saves receive these defaults during load. Normalization rejects invalid
Drain levels; reconciliation removes invalid or source-lost exact M4 state
without touching unrelated items or modifiers. It recalculates a stale slot
maximum even when the exact Drain modifier is missing. The availability marker
tracks whether the temporary current slot remains: source/rest cleanup subtracts
it only while unspent, while an expended temporary slot preserves ordinary
class-slot current. All ordinary slot-current writes route through one mutation
helper with an explicit expenditure mode. `useSpellSlot()`, manual pips, normal
Spells-tab/Play Mode casts, feature-use conversions, slot-to-Stamina, and
slot-to-sorcery-points mark genuine downward expenditure and consume the
availability marker only at the Drain level. Recalculation, maximum clamping,
rest/recovery, refunds, progression, Drain cleanup, and slot creation use the
non-consuming mode; they neither spend nor re-arm the marker. Other slot levels
also leave it intact. A cast expenditure returns an ephemeral receipt recording
the slot maximum, per-level mutation revision, exact Drain modifier IDs, and
whether that spend cleared the marker. Target cancellation or a thrown
cast-result failure restores the numeric slot and marker only while that full
identity still matches. Source/level cleanup or any later same-level mutation
invalidates the receipt; a rejected receipt never falls back to incrementing
the live slot. Unrelated recovery/refund calls cannot re-arm it. Non-consuming maximum
recalculation also preserves `max(0, current - oldMax)` independently-created
above-max slots (such as Font of Magic), so adding/removing Drain changes only
Drain's own maximum and available slot.
Inventory and Combat Charge affordances use the canonical `chargeSlots` option
list, so a Pact-only slot remains usable. The idempotent
`applyEfaArtificerTinkerLongRestTransition()` runs from both `onLongRest()` and
the active Finish Long Rest controller after its undo snapshot. A committed
long rest therefore removes all exact-owner Tinker's creations, refills its
Intelligence-based use pool, removes the temporary Drain slot, and resets
Drain/Transmute use state through either entry point.

### Active States & Conditions

```javascript
// Toggle abilities (Rage, Bladesong, etc.)
activeStates: [
    {
        id: "rage-active-1",
        typeId: "rage",
        activatedAt: 1234567890,
        options: {
            totemSpirit: "bear",     // For Bear Totem Rage
        },
    },
],

// Chained Fury creature bookkeeping is explicitly opt-in and defaults off.
settings: {
    chainedFuryTargetTracking: false,
},

// Only successful grapple/restraint outcomes are persisted.
// Reminder-only riders do not create entries here.
targetEffects: [
    {
        id: "chain-target-...",
        source: "chained-fury",
        targetName: "Ogre",
        effectType: "restrain",
        grappled: true,
        restrained: true,
        chainIndex: 0,
        recurringDamage: {
            amount: 6,
            type: "force",
            when: "start of each of its turns",
        },
    },
],

// D&D Conditions
conditions: ["exhaustion-1", "frightened"],
exhaustionLevel: 1,

// Custom status effects
customStatuses: [
    {name: "Blessed", icon: "✨", description: "Under effects of Bless"},
],
```

---

## Computed Value Methods

The state provides many methods that calculate derived values from the raw data.

### Proficiency Bonus

```javascript
getProficiencyBonus() {
    const totalLevel = this.getTotalLevel();
    // Standard D&D proficiency bonus progression
    return Math.ceil(totalLevel / 4) + 1;
}
```

| Level | Proficiency Bonus |
|-------|-------------------|
| 1-4   | +2                |
| 5-8   | +3                |
| 9-12  | +4                |
| 13-16 | +5                |
| 17-20 | +6                |

### Speed

`getWalkSpeed()`, `getSpeedByType(type)`, formatted `getSpeed()`, and
`getSpeedBreakdown(type)` share `_getSpeedCalculation()`. Each breakdown's signed
component values sum to its exact numeric total; multiplier, rounding, exhaustion,
and zero-clamp stages remain visible rather than being hidden in a display-only fix.
An explicitly stored walking Speed of zero remains zero, including walking-equality
grants. Only a missing walking value falls back to 30 feet.

A named, item, or active-state speed **equal to walking Speed** inherits the walking
subtotal after walking-specific bonuses and its type-specific item multiplier, but
before wildcard multipliers, conditions, rounding, and exhaustion. It adds the
destination's own bonuses, then applies the destination multiplier, wildcard
multiplier, conditions, floor, exhaustion, and zero clamp once. General bonuses,
armor penalties, gemstones, materials, and other walking contributions are not
added again. Thus a 30-foot XPHB/TGTT Thief using the authored +5-foot Swift Stance
has walking/climbing speeds of 35/35, not 35/40. Adding a climb-only +10 and wildcard
doubling produces 70/90; subsequently halving movement produces 35/45.

Intrinsic, static-item, and fixed active speeds remain independent candidates with
their own applicable bonuses. Compare the completed candidates, preserving the
higher result. A bonus alone does not grant a missing movement type. Explicit active
`walkMultiplier` floors and Volant gemstone flight (twice walking Speed) instead
use final walking Speed without another general modifier pass. Disabled or removed
grants disappear from every read surface; no new persisted movement fields are
introduced.

Combat's stance badge and stance bridge can describe the same speed bonus.
`getSpeedBonusFromStates()` omits only the matching badge contribution while keeping
the bridge's walking bonus and all unrelated effects. PHB classic Second-Story Work
does not acquire the XPHB climb mechanic.

### Ability Scores & Modifiers

`getAbilityBase(ability)` reads `_data.abilities`: ordinary ASIs and feat
ability gains are already baked into that base. `getAbilityScore(ability)`
adds the origin/direct/custom channels, Primal Champion and item bonuses,
applies set-score overrides and the optional cap, then active-state bonuses
and floored ability damage. Wild Shape replaces physical scores instead.
`getAbilityMod(ability)` is `Math.floor((getAbilityScore(ability) - 10) / 2)`.

Two **read-only** breakdown contracts serve distinct consumers:

- `getAbilityBonusBreakdown(ability)` preserves
  `{ability, base, total, bonus, contributions}`. Numeric contributions sum
  to `total - base`; ASIs/feat acquisitions are not counted as bonuses again.
- `getAbilityScoreBreakdown(ability)` returns `{ability, total, components}`,
  with optional `provisional` and `notes` for an unresolved rules source.
  It itemizes each acquisition, then the live bonus/override/cap/damage stages.
  All numeric components sum to the exact current score.

Score provenance reads the existing history/base decisions and each specific
feat's `appliedEffects.abilityDeltas`, without constructing a manifest or
writing any receipt. Decision `receipt.effects` of type `abilityDelta` or
`abilityBonusDelta` require a finite actual `amount` and `before`; mirrored
effects are deduplicated by source decision key and ability. A finite numeric
own-target feat delta takes precedence over nested decision mirrors, including
an explicit `0`. A missing or nonfinite target instead uses proven linked
nested receipts; an empty or unrelated delta map never proves zero. Without
either numeric source, an evidenced target keeps a `null` applied amount. A
capped fixed-target feat whose target was not saved cannot be attributed.
Best-known source/owner/level labels distinguish repeated feats; unplaced
repeats use local instance numbers only when necessary and explicitly say
**level unrecorded**. Their independently proven own amounts stay numeric;
an ambiguous parent/mirror stays source-only. Exact IDs/decision keys take
precedence; an unkeyed instance requires a unique exact name/source parent and
consistent child provenance. Exact origin receipts
distinguish species and background contributions, even when a targeted receipt
supports the source but not an amount.

Builder observes actual creation-step writes, including fixed/chosen species,
subrace, Tasha reassignment and eligible background grants. It passes ephemeral
observations to the existing canonical receipt assembler; origin effects use
`abilityBonusDelta`, never mutable-base `abilityDelta`. The existing origin
entity decision retains `meta.creationAbilityScores`/`creationAbilityMethod`
and `originAbilityObservationVersion: 1`. That observed root receipt covers the
current origin allocation; retained older child mirrors do not add it again.
Only an explicitly observed creation transaction replaces its origin receipts,
preserving unrelated effects. Read/reload/sync without observations does not
upgrade historical wrong-channel or amount-only evidence.

Item attribution comes from the inventory's existing
`_getItemAbilityOverrides()` eligibility pass, not another inventory scan.
Its optional `sources` metadata preserves item ID, display name, source and
the signed additive contribution or winning static value alongside the
unchanged aggregate maps. Only equipped, appropriately attuned contributors
are named; a losing or ineffective static override is not credited. Legacy
aggregate-only payloads retain generic item labels. Item rows, residuals and
cap stages still reconcile to the same score.

New ordinary acquisitions use `CharacterSheetClassUtils.applyClassAsi()`.
Level Up and Quick Build persist its existing version-1 decision receipt,
including source-qualified owner, actual capped base-score `before`, `after`
and `amount`, and materialized tracking-feature identity. Replay preserves that
receipt rather than applying the gain again. The feat writer likewise retains
an own targeted zero, including fixed
abilities capped at acquisition. `appliedEffects.abilityTransitions` retains
actual before/after/amount and the request/maximum supplied by the same
`applyFeatBonuses()` write, rather than re-resolving a lean wrapper. Progression
never reconstructs a historical before from the final score minus a gain.
Same-instance transitions merge only across contiguous observations; merged
request/max context requires known requests and the same known maximum.
Discontinuous observations retain own applied deltas without a synthetic
combined transition or cap explanation.
Respec observes replacement boundaries and reverses only actual recorded
deltas; it does not subtract an authored +2 when the original gain was +1 or 0.

An evidenced ordinary ASI or feat without an actual capped receipt is still
listed by its best-known source, with a `null` amount internally and no
unproven allocation printed as a gain. Proven capped zeros remain visible as
**+0**, with actual requested/max context when available or **no increase
applied** when its cause is not recorded. Unknowns appear separately under
**Sources with unrecorded amounts**, not blank arithmetic rows. Unrecorded
creation rolls, manual adjustments and legacy gains remain in **Score before
recorded increases**: the current stored base minus verified increases, not a
proved original allocation. Unmatched live origin bonuses remain **Saved bonus
(history incomplete)**. The explanatory note remains visible when either
incomplete-history row appears. **Starting score** requires
the observed creation snapshot plus all proven base acquisitions to match the
stored base, with no unknown acquisition. Evidence stays in existing
decision/applied-effect metadata, not a parallel ability ledger. The score
disclosure re-reads this
projection on render/open, including after reload and Respec.

Primal Champion uses one source-qualified descriptor for the score, bonus
breakdown and effective maximum: PHB +4/max24; XPHB +4/max25; TGTT's authored
XPHB reference +4/max25. With global enforcement off, the positive-increase
helper never lowers an already-over-maximum score. With enforcement on,
preserve the raw feature +4, then items/static overrides, then the separate
global clamp (manual/effect maximums, hard ceiling30), followed by active bonuses
and damage. A genuine unresolved/conflicting source retains compatibility
numbers but marks the total **provisional**, never certifying the old24
candidate as a resolved rule. Load its source in Settings, review the class in
Respec, or restore/rebuild from known-good source evidence.

Overview and Play Mode open one accessible disclosure on whole-block hover
or focus. Hero and edit views use their score-summary/result wrappers, not
independent save, skill or editor controls. Only the existing score button
pins/unpins on click, touch, Enter or Space; card and modifier rolls remain
separate. Competing native information titles are removed from this area,
with check-modifier context retained in the same popover. Escape, Close and
outside interaction dismiss it, and placement stays within the viewport.
Native dismissal may restore focus into the score block. The binder suppresses
that restoration's focus-open event for one microtask, without suppressing the
next intentional hover, focus, or score activation.

### Armor Class

Open **Armor Class** on Overview or **AC** in Play to see the sources of
the current value. With Dexterity 18, Half Plate contributes 15, the armor
limits the Dexterity bonus to +2, and the equipped shield adds +2. That's
19 AC. Cast *Shield* in combat and the sheet shows the subtotal of 19,
the separate spell bonus of +5 with one round left, and **Current AC 24**.
Advancing the combat round expires the spell, leaving 19. The subtotal
describes the other contributions now, not a saved prior character or a
guarantee about the next round.

`getAc()` owns the total. The sheet checks the components from
`getAcBreakdown()` against it, including the actual medium armor cap from
`_getMediumArmorMaxDex()`. If the sources are missing, disagree with the
total, or describe the humanoid rather than a Wild Shape form, the sheet
keeps the current AC and marks the breakdown unavailable. No timer is
inferred from the name of an effect.

Inventory-backed AC is synchronized through `CharacterSheetState.syncEquippedAcState()`.
It rebuilds the armor and shield snapshots from the raw equipped inventory rows, then applies
material projection exactly once. A shield snapshot keeps the shield's base `ac` separate from
its numeric `bonus` (authored `bonusAc` plus any material delta), while `ac.itemBonus` is reserved
for non-armor items such as Rings and Cloaks of Protection. Inventory render/update flows call this
same state-owned path, so equip, unequip, material changes, and first render after loading cannot
race competing shield writers. Signed catalog values such as `"+1"` are normalized before AC
arithmetic.

### Unarmored Defense Variants

```javascript
_getUnarmoredDefenseAc() {
    const classes = this._data.classes;
    let bestAc = 10 + this.getAbilityMod("dex");
    
    // Barbarian: 10 + DEX + CON
    if (this.hasClass("Barbarian")) {
        const barbarianAc = 10 + this.getAbilityMod("dex") + this.getAbilityMod("con");
        if (barbarianAc > bestAc) bestAc = barbarianAc;
    }
    
    // Monk: 10 + DEX + WIS
    if (this.hasClass("Monk")) {
        const monkAc = 10 + this.getAbilityMod("dex") + this.getAbilityMod("wis");
        if (monkAc > bestAc) bestAc = monkAc;
    }
    
    // Draconic Sorcerer: 13 + DEX
    if (this.hasSubclass("Draconic Bloodline")) {
        const draconicAc = 13 + this.getAbilityMod("dex");
        if (draconicAc > bestAc) bestAc = draconicAc;
    }
    
    return bestAc;
}
```

### Initiative

The production APIs are `getInitiative()`, `getCustomModifier("initiative")`,
and `getInitiativeBreakdown()`. Named initiative values are resolved live from
current ability scores and proficiency, not the last modifier-cache rebuild.
The custom contribution is the explicit `customModifiers.initiativeAdjustment`
remainder plus enabled named contributions. The raw initiative setter subtracts
those current contributions before recording the remainder. Existing flat
DEX-check/check-wide/d20-wide channels count once; advantage/disadvantage
sentinels never become a numeric bonus. Ability base/bonus edits therefore
update initiative before an unrelated modifier toggle or reload, and the
canonical/effective breakdown remains consistent with the actual roll consumers.

Feature teardown removes modifiers and active states by exact
`sourceFeatureId` first. Its legacy name fallback never removes another owner's
rows and preserves unattributed `initiative` rows, including disabled ones.
Those ambiguous rows produce a warning directing the player to review
Modifiers; a matching name or amount cannot prove ownership. Truly source-owned
generated initiative is still revoked. Legacy unowned non-initiative cleanup and
the `preserveUnattributedModifiers` option retain their existing behavior.
`CharacterSheetPassiveModifierLifecycle.test.js` covers live Wisdom/proficiency,
conditional-only trait toggles, exact active/inactive removal, Respec, raw
remainders, reloads, and both initiative roll consumers.

The following is an illustrative calculation sketch, not the production API:

```javascript
getInitiativeMod() {
    let initiative = this.getAbilityMod("dex");
    
    // Feature bonuses
    const calc = this.getFeatureCalculations();
    
    // Swashbuckler: add CHA
    if (calc.hasRakishAudacity) {
        initiative += this.getAbilityMod("cha");
    }
    
    // Alert feat: +5 (PHB) or +prof (XPHB)
    if (this.hasFeat("Alert")) {
        initiative += this._isXphbAlert() ? this.getProficiencyBonus() : 5;
    }
    
    // Apply item/feature modifiers
    initiative += this._getInitiativeModifiers();
    
    return initiative;
}
```

### Spell Save DC & Attack Bonus

```javascript
getSpellSaveDc(className) {
    const cls = this._getClass(className);
    if (!cls) return 8 + this.getProficiencyBonus();
    
    const ability = this._getSpellcastingAbility(className);
    return 8 + this.getProficiencyBonus() + this.getAbilityMod(ability);
}

getSpellAttackBonus(className) {
    const cls = this._getClass(className);
    if (!cls) return this.getProficiencyBonus();
    
    const ability = this._getSpellcastingAbility(className);
    return this.getProficiencyBonus() + this.getAbilityMod(ability);
}

_getSpellcastingAbility(className) {
    const abilityMap = {
        "Wizard": "int",
        "Artificer": "int",
        "Cleric": "wis",
        "Druid": "wis",
        "Ranger": "wis",
        "Monk": "wis",
        "Sorcerer": "cha",
        "Warlock": "cha",
        "Bard": "cha",
        "Paladin": "cha",
    };
    return abilityMap[className] || "int";
}
```

---

## Feature Calculations System

The `getFeatureCalculations()` method is the most important method in the state. It computes all class-specific mechanics based on current levels and choices.

### Return Value Structure

```javascript
{
    // Barbarian
    hasRage: true,
    rageDamage: 2,
    ragesPerDay: 3,
    
    // Rogue
    sneakAttack: {dice: "3d6", avgDamage: 10},
    hasUncannyDodge: true,
    hasEvasion: true,
    
    // Monk
    kiPoints: 5,
    kiSaveDc: 14,
    martialArtsDie: "1d6",
    
    // Fighter
    superiorityDice: 4,
    superiorityDieSize: "d8",
    maneuverSaveDc: 15,
    
    // Wizard
    arcaneRecoverySlots: 3,
    
    // Warlock
    eldritchInvocationsKnown: 4,
    
    // ... all other class features
}
```

### Class-Specific Calculations

The method uses a large switch statement on class name:

```javascript
getFeatureCalculations() {
    const classes = this._data.classes || [];
    const profBonus = this.getProficiencyBonus();
    const calculations = {};

    classes.forEach(cls => {
        const className = cls.name;
        const level = cls.level || 1;
        const source = cls.source || "PHB";
        const is2024 = source === "XPHB";

        switch (className) {
            case "Barbarian":
                // Rage calculations
                calculations.hasRage = true;
                calculations.rageDamage = level >= 16 ? 4 : level >= 9 ? 3 : 2;
                calculations.ragesPerDay = level >= 20 ? Infinity : 
                    level >= 17 ? 6 : level >= 12 ? 5 : level >= 6 ? 4 : 
                    level >= 3 ? 3 : 2;
                
                // Brutal Critical
                if (level >= 9) {
                    calculations.brutalCritical = level >= 17 ? 3 : 
                        level >= 13 ? 2 : 1;
                }
                
                // Subclass features...
                break;
                
            case "Fighter":
                // Fighting Style (level 1)
                calculations.hasFightingStyle = true;
                
                // Second Wind (level 1)
                calculations.hasSecondWind = true;
                calculations.secondWindHealing = `1d10+${level}`;
                
                // Action Surge (level 2)
                if (level >= 2) {
                    calculations.hasActionSurge = true;
                    calculations.actionSurgeUses = level >= 17 ? 2 : 1;
                }
                
                // Extra Attack progression
                if (level >= 5) {
                    calculations.hasExtraAttack = true;
                    calculations.extraAttacks = level >= 20 ? 3 : 
                        level >= 11 ? 2 : 1;
                }
                
                // Indomitable (level 9)
                if (level >= 9) {
                    calculations.hasIndomitable = true;
                    calculations.indomitableUses = level >= 17 ? 3 : 
                        level >= 13 ? 2 : 1;
                }
                
                // Subclass (Champion, Battle Master, etc.)...
                break;
                
            // ... all other classes
        }
    });

    return calculations;
}
```

### 2014 vs 2024 Rules

The method handles differences between PHB (2014) and XPHB (2024):

```javascript
case "Monk":
    const is2024 = source === "XPHB";
    
    // Martial Arts die differs by edition
    if (is2024) {
        // XPHB starts at d6
        martialArtsDice = level >= 17 ? "1d12" : level >= 11 ? "1d10" : 
            level >= 5 ? "1d8" : "1d6";
    } else {
        // PHB starts at d4
        martialArtsDice = level >= 17 ? "1d10" : level >= 11 ? "1d8" : 
            level >= 5 ? "1d6" : "1d4";
    }
    
    // Feature names differ
    calculations.kiPoints = level;      // PHB name
    calculations.focusPoints = level;   // XPHB name (same value)
    
    // Some features moved to different levels
    if (is2024 && level >= 7) {
        calculations.hasReliableTalent = true;  // Moved from 11 to 7
    } else if (!is2024 && level >= 11) {
        calculations.hasReliableTalent = true;
    }
```

---

## Parser Utilities

The state module includes several parser classes for extracting information from feature text.

### FeatureUsesParser

Extracts limited-use information from feature descriptions:

```javascript
FeatureUsesParser.parseUses(
    "You can use this feature twice, and regain uses on a short rest.",
    getAbilityMod,
    getProficiencyBonus
);
// Returns: {max: 2, recharge: "short"}

FeatureUsesParser.parseUses(
    "You can use this a number of times equal to your proficiency bonus per long rest.",
    getAbilityMod,
    () => 4
);
// Returns: {max: 4, recharge: "long"}
```

### NaturalWeaponParser

Extracts natural weapon attacks from racial/class features:

```javascript
NaturalWeaponParser.parseNaturalWeapon(
    "You have talons. Your talons are natural weapons, which you can use to make unarmed strikes. When you hit with them, the strike deals 1d6 + your Strength modifier slashing damage.",
    "Talons"
);
// Returns: {
//     name: "Talons",
//     isMelee: true,
//     isNaturalWeapon: true,
//     abilityMod: "str",
//     damage: "1d6",
//     damageType: "slashing",
//     range: "5 ft",
//     properties: []
// }
```

### SpellGrantParser

Extracts spells granted by features/races/feats:

```javascript
// From structured additionalSpells data
SpellGrantParser.parseAdditionalSpells(
    [{innate: {daily: {"1": ["misty step"]}}}],
    "Fey Ancestry"
);
// Returns: [{
//     name: "Misty Step",
//     source: "PHB",
//     innate: true,
//     uses: 1,
//     recharge: "long",
//     sourceFeature: "Fey Ancestry"
// }]

// From feature text (fallback)
SpellGrantParser.parseSpellsFromText(
    "You can cast {@spell detect magic} at will.",
    "Magic Initiate"
);
```

### FeatureModifierParser

Extracts numeric modifiers from feature/item text:

```javascript
FeatureModifierParser.parseModifiers(
    "While wearing this armor, you have a +1 bonus to AC.",
    "Armor +1"
);
// Returns: [{type: "ac", value: 1, note: "Armor +1"}]

FeatureModifierParser.parseModifiers(
    "You have advantage on Strength checks and Strength saving throws.",
    "Rage"
);
// Returns: [
//     {type: "advantage", target: "check:str", note: "Rage"},
//     {type: "advantage", target: "save:str", note: "Rage"}
// ]
```

---

## State Persistence

### Saving

```javascript
toJSON() {
    return JSON.stringify(this._data, null, 2);
}

getSaveData() {
    return {
        version: CharacterSheetState.SAVE_VERSION,
        timestamp: Date.now(),
        data: this._data,
    };
}
```

### Loading

```javascript
static fromJSON(json) {
    const state = new CharacterSheetState();
    const parsed = JSON.parse(json);
    
    // Handle version migration
    const migrated = CharacterSheetState.migrate(parsed);
    
    state._data = migrated.data;
    return state;
}

static migrate(saveData) {
    let data = saveData;
    
    // Apply migrations from old versions
    if (data.version < 2) {
        data = CharacterSheetState._migrateV1ToV2(data);
    }
    if (data.version < 3) {
        data = CharacterSheetState._migrateV2ToV3(data);
    }
    // ... more migrations
    
    return data;
}
```

### Persisted monotonic game time

Character time is stored as non-negative whole in-game minutes:

```javascript
gameTime: {
    version: 1,
    minute: 0,
    lastLongRestMinute: 0,
}
```

This is never a wall-clock timestamp. Passive reads and rendering use
`getGameTimeMinutes()` and do not mutate state. The single normal mutation
boundary is:

```javascript
state.advanceGameTimeMinutes(minutes, {
    reason: "travel",
    identity: "journey-segment-7",
});
```

`minutes` must be a positive safe integer, and the optional second argument
must be a non-array object. Zero, negative, fractional, non-finite, or
non-number minute inputs return `invalid-game-time-minutes`; malformed option
bags return `invalid-game-time-options`. `advanceRestTime` applies the same
option-bag guard and returns `invalid-rest-time-options`. These failures do not
change the character. A successful receipt contains:

```javascript
{
    ok: true,
    code: "game-time-advanced",
    priorMinute,
    newMinute,
    deltaMinutes,
    reason,
    identity,
    receiptId,
    updated, // generated lifecycle rows whose derived display changed
    removed, // generated rows removed at their exact due minute
}
```

Clock advancement and registered generated-item teardown are one transaction.
If ordinary `removeItem()` cleanup throws, the full character snapshot is
restored and the API returns `game-time-advance-rolled-back`; callers must not
save or render a success state from that failure.

Compatibility APIs delegate to this same transaction:

- `advanceTime(hours)` accepts only positive hour values that convert exactly
  to whole minutes, then calls `advanceGameTimeMinutes(hours * 60, ...)`.
- `advanceGeneratedFeatureItemLifecycleDays(days)` validates positive whole
  days and delegates with `days * 1440`.
- `advanceRestTime(restType, {identity})` reads
  `getRestRequirements(restType).duration`; current effective durations are 60
  minutes for a short rest and 480 for a long rest.
- `onShortRest()`, `onLongRest()`, and the two confirmed rest dialogs consume
  `advanceRestTime`. Opening/cancelling a dialog does not advance time, and rest
  undo restores the pre-rest clock and lifecycle state from the existing full
  snapshot.

A completed long rest records `lastLongRestMinute` at the new clock minute, so
the 24-hour restriction is derived from the canonical clock rather than a
second elapsed-hours counter. The existing `lastLongRestTime` save field
migrates by converting its elapsed hours to whole minutes; saves with neither
field default idempotently to minute 0. `toJson()`/`loadFromJson()` and
`serialize()`/`deserialize()` preserve the same versioned shape.

Replicate Magic Item death expiry stores an absolute `assignedMinute` and
`expiryMinute`. `minutesRemaining` and the compatibility `daysRemaining`
display mirror are derived from the shared clock, with days calculated as
`ceil(minutesRemaining / 1440)`. Legacy records containing only
`daysRemaining` are anchored once at the clock minute on load, without rerolling
or moving that due minute on later loads. Migration first requires a valid
generated-item classification and the exact Replicate owner, including
`featureSource`; foreign and malformed lifecycle records remain byte-for-byte
unchanged. Exact checks can therefore distinguish `+59`, `+60`, and `+61`
minutes, while repeated partial rests and manual advances compose without
truncation.

**Residual duration limitation:** `getFeatureCalculations()` can expose
Warder's Duty's `longRestHours = 2`, but the current rest-duration API does not
consume that dormant calculation. This milestone intentionally preserves the
existing effective 480-minute long rest instead of activating unrelated
feature behavior.

---

### Transient zero-HP interventions and custom selection costs

`takeDamage()` only arms the generic `ZERO_HP_INTERVENTIONS` registry; it does
not branch on a class or feature. `_pendingZeroHpIntervention` stores the
trigger context while the character remains at 0 HP and is deliberately
removed by `toJson()`. Import/load never recreates a dismissed or stale prompt.

Relentless Rage uses this transaction without a use pool: its exact PHB/XPHB
class feature and Barbarian edition are checked before offering a CON save.
The trigger records whether Rage was active when damage dropped HP to zero;
the pending offer retains that fact until a save succeeds, fails, or is declined.
`relentlessRageAttempts` persists the number of committed save attempts since
the last short or long rest. The next DC is `10 + 5 * attempts`, including
failed saves; a declined offer spends nothing. PHB success returns to 1 HP,
XPHB and TGTT success to twice the Barbarian level. Failed/declined saves leave
HP at zero and end Rage along with other states that end on incapacitation.
Both the rest dialog and direct `onShortRest()` / `onLongRest()` APIs reset the
counter after a committed rest, including a short rest at full HP with no Hit
Dice left. Load migration removes only the old Relentless Rage feature use
counter and resources linked by a valid feature ID, not unrelated resource
rows. An ID-less legacy feature still loses its spurious use counter, but
unowned resources are preserved rather than guessed from their names.

An intervention can publish a `selectionCost` descriptor. The shared
`inventoryRows` contract supplies exact generated-item ownership, allowed
rarities, lifecycle/expiry gates, minimum selections, display copy, and a
consume policy. `getZeroHpInterventions()` projects only currently eligible
rows for the generic damage modal, but the modal's list is advisory:
`applyZeroHpIntervention()` re-resolves every selected row immediately before
commit. Foreign, copied/ambiguous, stale-owner, inactive, expired, wrong-rarity,
missing, duplicate, or empty selections are rejected.

The consume-and-revive operation is atomic. It snapshots the complete live
character state, removes selected rows through ordinary `removeItem()`,
verifies every removal, and restores the snapshot if any teardown fails.
Only after all costs commit does it set HP, reset death saves/massive-death
state, and clear the pending intervention. Success therefore averts generated
item death-expiry finalization. Decline or invalid commit clears the transient
prompt and runs the existing death reconciliation, preserving M3B expiry when
the character is otherwise finalized dead.

---

## Event System

The state emits events when data changes, allowing the UI to react:

```javascript
// In state
setName(name) {
    this._data.name = name;
    this._emit("nameChanged", name);
}

addClass(classObj) {
    this._data.classes.push(classObj);
    this._emit("classAdded", classObj);
    this._emit("levelChanged", this.getTotalLevel());
}

// In UI component
state.on("levelChanged", (newLevel) => {
    this._renderProficiencyBonus();
    this._renderFeatures();
});
```

---

## Auxiliary State Slices

Beyond the core character data, `_data` holds several smaller slices that have their own getter/setter API.

### `_data.favorites[]`

User-starred features/spells/attacks/items. See [Components Reference → Favorites System](./03-components-reference.md#favorites-system) for the shape and full API (`addFavorite` / `removeFavorite` / `toggleFavorite` / `isFavorite` / `_resolveFavorite` / `getOrphanedFavorites` / `cleanupOrphanedFavorites`). Cap = 8. Stable IDs are `"type:idSuffix"`.

### `_data.loreSkills[]` (TGTT)

TGTT variant rule. Each entry: `{name: string, bonus: number}`. Flat per-skill bonus (PB is added on top by the roll handler, no ability/PB scaling otherwise).

| Method | Purpose |
|---|---|
| `getLoreSkills()` | Returns the array (may be empty) |
| `setLoreSkillBonus(name, bonus)` | Upsert; bonus floored at 0 |
| `removeLoreSkill(name)` | Delete by name |

Gated by the standard TGTT settings flag — non-TGTT characters never render the section.

### Linked tool-check custom skills

A custom skill may carry `toolCheck: {tool, toolKey, skill}`. This stores identity,
not copied mechanics:

- Roll Tool Check can pair **any relevant skill**, including an unproficient one.
  Older tool guidance places suggested skills first; the tool's default ability
  remains selected unless the player changes it.
- `getEffectiveSkillProficiency()` uses the higher current tool or paired-skill
  proficiency (including either side's expertise), never their sum. If the
  tool is untrained but the skill is proficient, the skill's PB still applies.
- `hasToolSkillAdvantage()` grants advantage only while both the linked tool and
  linked skill are currently proficient. Pairing an unproficient skill never
  grants advantage by itself.
- Mind strain suppresses the paired skill's proficiency, not the tool's.
  Proficiency-gated roll floors use whichever side is still proficient.
- `_rollSkillCheck()` merges the custom skill, underlying ability check, and
  `tool:<toolKey>` modifier pools by stable contribution identity.

This keeps saved combinations such as `Thieves' Tools + Investigation` live:
changes to either proficiency update the effective PB and advantage without
a migration. Removing the tool proficiency removes advantage but preserves
skill proficiency when present; tool-specific bonuses remain tied to the
tool's modifier source.

### `settings.skipConditionalPrompt`

When `true`, the conditional-modifier picker is suppressed and no conditional modifiers auto-apply. Roll handlers still aggregate non-conditional modifiers normally. Toggled from the dice settings dropdown.

## Modifier Aggregation API

`aggregateModifiers(type, {appliedConditionalIds?} = {})` is the canonical entry point for combining all bonuses of a given `type` (e.g. `"save:dex"`, `"skill:perception"`, `"ac"`).

### Return shape

```javascript
{
    bonus,                  // Combined numeric bonus (deterministic)
    standingBonusContributions, // Nonconditional {name, value} rows in this aggregate, not an extra payment
    conditionalBonusContributions, // Selected nonzero flats: {id, name, value}, already included in bonus
    advantage,              // True if any non-conditional source grants advantage
    disadvantage,           // True if any non-conditional source grants disadvantage
    minimum,                // Floor (e.g. Silver Tongue "minimum 10")
    maximum,                // Cap
    bonusDice,              // Compatibility array of die expressions
    bonusDiceContributions, // Stable {id, dice, source, conditional} entries
    conditionalsAvailable: [ // Surfaced for the pre-roll picker
        {id, name, sourceName, conditional, advantage?, disadvantage?, bonus?, bonusDie?, target?},
    ],
}
```

`name` preserves the stored modifier identity used by stable conditional IDs.
`sourceName` is display-only: prose-parsed modifiers append `: <condition>` to
their stored name, and this field removes only that exact suffix so prompts and
roll results can say `Advantage from Dauntless Heritage against being
frightened` without changing save compatibility.

Roll handlers merge `bonusDiceContributions` by `id`, not by die text. Two
different features which each grant `d10` therefore stack, while one logical
modifier reached through both a skill and its underlying ability is rolled once.
On load, feature prose is re-parsed for bonus-die metadata so saves created before
`bonusDie` and canonical tool names were persisted are repaired in place.

### `appliedConditionalIds`

A `Set<string>` of conditional modifier IDs (from `_buildConditionalModId`) that the caller has opted in. Only those are folded into `bonus` / `advantage` / `disadvantage`; the rest still surface in `conditionalsAvailable` for inspection. **Default is empty** — conditionals are gated off by default to prevent the "Dauntless Heritage applies to every save" class of bug.

`getAdvantageState(type, opts)` and `getModifierBonus(type, opts)` forward `opts` unchanged.

**Standing vs. selected bonuses.** A disabled ordinary modifier is ignored.
A modifier with explicit `conditional` text is offered even if registered
`enabled: false` (the text parser's default). Enabling it does not make it
permanent. The skill, ability-check, save and initiative totals exclude those
named bonuses and trailing circumstance qualifiers, including on reload.
The picker shows the resolved flat amount, not a raw value or a mode sentinel.

`_resolveSkillCheck` merges `conditionalBonusContributions` by source ID across
the skill, effective ability and linked tool. It adds only these rows to the
standing modifier. Saves and initiative add the difference between the selected
and unselected aggregates; initiative queries Dexterity and initiative together.
Direct ability and tool checks already use the aggregate, not the standing cache.
Do not add selected amounts a second time or store picker choices on the actor.

### Registration vocabulary vs. query vocabulary

A modifier is **registered** with one string (`modType`) and **read** with another (the roll type a caller passes). These are different vocabularies, and `getModifiersForType` is the only thing that connects them:

| Registered | Read from | Connected by |
|---|---|---|
| `check:dex` | `skill:stealth` | the skill's ability |
| `save:advantage:frightened` | `save:wis` | `_isConditionalSaveSubtype` → synthesized conditional |
| `check:advantage:perception` | `skill:perception` | `_normalizeSkillKey` name match |
| `skill:might` | `skill:might` | exact custom-skill selector match |
| `skill:perception:senses` | `skill:perception` | exact selector + trailing conditional qualifier |
| `d20:all` | any d20 roll | explicit category list |

**A registration with no path is silent.** It parses, stores, renders in the feature list, and never reaches a roll. `check:advantage:perception` (Keen Senses) and `check:advantage:stealth` (Synchronized Stealth) sat in exactly that state: the ability branch compares sub-types against `"wis"`/`"dex"`, and `_isConditionalSaveSubtype` deliberately excludes standard skill names because a skill is a *selector*, not a condition. Both rules are correct in isolation; together they left skill-selected modifiers with no route at all.

The selector rule applies equally to built-in and custom skills. A modifier
registered as `skill:might` affects Might only; it must never be synthesized as
an `against might` condition on Athletics, Acrobatics, or another skill. Skill
conditions are represented separately as `skill:<target>:<qualifier>` or with
an explicit `conditional` field. Save/check registry sub-types retain their
category-wide synthesized-condition behavior.

Two consequences worth carrying:

- **Never test a modifier by querying its own registration string.** `aggregateModifiers("check:advantage:stealth")` exact-matches by construction, so it passes whether or not any roll can reach the modifier. Query the roll type the feature actually affects (`skill:stealth`). The tautological form of this test existed and passed for the entire life of the bug — see `CharacterSheetBeastheartFeatures.test.js`, where both variants now sit side by side.
- **Assert reachability per type, not per category.** `check:*` had a home the whole time; `check:advantage:perception` reached it through nothing. `CharacterSheetModifierReachability.test.js` walks all 18 standard skills so the next skill-selected modifier cannot be born dead.

`_normalizeSkillKey` is the single spelling rule shared by the match branch and `_isConditionalSaveSubtype`. Routing both through it is what stops a two-word skill (`"Animal Handling"`) from being a selector to one and a condition to the other.

### The consumption manifest

`EFFECT_HANDLING` (materials) exists because an effect nothing consumes is invisible rather than loud. Feature modifiers now have the equivalent: `MODIFIER_CONSUMERS` in `CharacterSheetModifierReachability.test.js` classifies **every** registered `modType`.

| Class | Count | Meaning |
|---|---|---|
| `roll` | 42 | Reachable from at least one roll query via `getModifiersForType`. |
| `named` | 6 | Read by a dedicated consumer (`carryCapacity`, `ac:mediumArmorMaxDex`, `armor:medium:noStealthDisadvantage`, `reach:melee:bonus`, `reroll:1:attack`, `ranged:noDisdvantageInMelee`). |
| `reference` | 26 | Deliberately **not** delivered — shown to the player, adjudicated by the DM. Ignoring cover, ritual casting, charge riders and the like depend on positional or narrative state the sheet does not model. |

Four guards keep it honest, and each RED-verifies independently:

- every registered type is classified (a new registration fails until someone decides what it is);
- nothing is declared that is no longer registered;
- every `roll` type is *behaviourally* reachable — probed, not asserted;
- every `reference` type is genuinely **not** reachable.

That last one is the load-bearing one. Without it, a failure could be silenced by downgrading a type to `reference`, which is how a bug becomes a documented feature. **`reference` is a decision that has to be recorded, not an absence that can be reached by neglect.**

The extractor deliberately skips comment lines: the JSDoc for the modifier shape carries a `modType: "ac|attack|damage|..."` placeholder, and an extractor that cannot tell documentation from registration reports a type that does not exist.

---

*Previous: [Components Reference](./03-components-reference.md) | Next: [Feature Calculations](./05-feature-calculations.md)*


## Chained Fury target effects

`settings.chainedFuryTargetTracking` is read with strict `=== true`, so both new
characters and older saves with no key start with tracking off. Spectral Chains
attacks and every on-hit rider remain available in that mode; the sheet shows
the live save DC and player-facing rule reminder without creating a target
record.

When the player opts in, the rider form records only a creature name and
explicit failed/succeeded save outcomes. Missing outcomes never imply failure.
Only successful grapples consume one of the two chains (four from Barbarian
level 14); ordinary shove, resisted saves, and the removed target-only route do
not persist records. Chain Imprisonment keeps its separate
`8 + PB + CON` Strength save and recurring force-damage reminder. The restrain
choice is resolved in the successful chain grapple, not by spending a separate
bonus action or leaving an active-state toggle behind. Older custom toggles
owned by the exact TGTT Chain Imprisonment feature are removed on load; foreign
same-named states and Rage/Manifest Chains are preserved. An ID-less legacy
feature cannot prove toggle ownership, so unowned same-named states are kept.

Legacy size, distance, movement, and shove-position fields remain load-compatible
but are not authored or rendered by the current flow. Disabling tracking,
ending Rage or Manifest Chains, unequipping/removing the generated chain item,
losing the subclass, reducing capacity, or serializing an invalid state removes
stale Chained Fury records and resets legacy movement bookkeeping.
