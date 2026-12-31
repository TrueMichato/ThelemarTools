# Spellcasting System

This document details the spellcasting management system in the character sheet.

## Overview

The `CharacterSheetSpells` module handles all spellcasting functionality:
- Spell slot tracking
- Per-class spell & cantrip tracking (multiclass-aware; see below)
- Pact magic (Warlock)
- Spell casting and concentration
- Ritual casting
- Durable additions sent from the Spells reference page

**File**: `js/charactersheet/charactersheet-spells.js`  
**Lines**: ~2,661

## Pearl of Power recovery

Inventory's **Recover slot** control restores an eligible expended slot through
the normal slot writers and spends the pearl's use in the same synchronous
operation. Ordinary and Pact pools stay distinct. The XDMG pearl accepts only
levels 1-3; the DMG pearl can instead convert a higher expended slot into one
ordinary level-3 slot without refilling the high-level pool. A converted deficit
cannot be claimed again by a second pearl. Full recovery clears this accounting.

Converted slots can exceed the normal level-3 maximum, including on a pure
Warlock. They remain visible, selectable for casting, and individually spendable
after recalculation and save/reload; unused above-cap slots expire at long rest.
The pearl still requires attunement, an on-person declaration, and permission to
recover slots (a recovery-forbidden companion cannot use it). Cancellation,
stale selections, and invalid or full pools consume nothing. Restore the pearl
with **Declare dawn**, not merely by resting.

## Feywild Shard and cantrips

An attuned Feywild Shard is an opt-in option on a **metamagic** cast, including
a cantrip. Both the casting-options menu and **Cast w/ Metamagic** dialog offer
it. Applying a metamagic with the option enabled rolls the PHB Wild Magic Surge
table and records the result; a plain cast or **Cast without metamagic** does not.

## Player Simulacrum creation

The Spells tab, Overview/favorites quick casts, and Play Mode route Simulacrum
through `CharacterSheetSpells._castSpell(id, options)`. This opens
`CharacterSheetSimulacrum.pPrepareCreation({ownerPage, spellSource})` before
spending. The own-character statblock preview is mandatory; Specific creature
is unavailable. The prepared, item-free build is frozen at confirmation, with
independent full initial pools and the exact casting spell's PHB/XPHB policy.

Result and material choices finish before any slot, metamagic, component or
casting-economy expenditure. The shared engine then pays the selected casting
vehicle and metamagic, consumes the selected component, adds the prepared
record, destroys prior active copies with the same creator, and applies normal
on-cast state triggers. Replacement uses exact actor-owned effect/summon
cleanup, not a blanket break of the original's unrelated concentration.
Normal Simulacrum's twelve-hour casting time does not consume an action pip.

The priced material is **Powdered Ruby (1500 gp)**, available in **Inventory →
Add Item → Components** (search for Simulacrum). One added row represents a
1,500 gp supply, not a generic gemstone. Multiple qualifying supplies require
a selection; cancelling that selection cancels creation. A brooch, another
gemstone, or the snow/hair named in PHB's description is not powdered ruby.
Selecting a variant component still uses the shared substitution rules.
Missing supplies offer the explicit, per-cast DM-permission override described
below; declining it spends nothing. Creation never separately deducts another
1,500 gp from currency.

Creation awaits `_saveCurrentCharacter({isReturnStatus: true,
expectedCharacterId, expectedLoadGeneration})` before publishing a committed
cast or refreshing the companion UI. A per-State lock excludes duplicate
simultaneous creation. Raw-data identity, selected character, and load-generation
guards reject stale prompts. `CharacterSheetSimulacrumCast` journals only
synchronous creation-owned writes; failure in payment, projection, replacement
or persistence reverses those field/row deltas, preserving unrelated concurrent
notes, currency, inventory rows and resource edits. It never swaps live State or
restores an entire owner snapshot. The narrow Page compensation hook also fixes
the rescue mirror and a verified old-owner canonical write while the original
grant is still held. A later grant, even for the same ID, is not permission to
compensate a previous transaction.
Conflicting newer creation-owned records surface a recovery error rather than
being silently overwritten.

Gambler-sourced Simulacrum creation is explicitly unsupported (including delayed
and failed Gambling Table outcomes) and refused before spending or rolling a
receipt. A PHB duplicate is a Construct and cannot duplicate itself; XPHB's
authoritative no-Simulacrum policy also blocks the cast. Specific-creature
targeting remains unavailable. These limitations are not success-shaped casts.

`CharacterSheetSimulacrumCreation.test.js` runs the real State, NPC exporter,
Spells transaction and guarded Page storage path, replacing only interactive
preview/picker boundaries. It covers payment/replacement, cancellation, stale
owners, concurrent edits, projection/save failures and write-time switching.

## Required materials and the Components picker

The Components tab contains two distinct kinds of inventory items: ordinary
required spell supplies and optional Arcadia 8 enhancement components. Required
supplies are derived from the fully merged site, homebrew, and prerelease spell
catalog. Search by supply **or spell name**. Ordinary, unpriced, nonconsumed
ingredients remain covered by the existing focus/component-pouch rules.
Explicit currency prices and consumption in prose-string materials are included
too (for example, TGTT Identify's 100 gp pearl). Mixed prices/consumption and
unknown target-dependent wording remain manual-confirmation boundaries.

**Currency itself is not a catalog item.** XPHB Detect Thoughts checks for 1 cp
of wallet value without spending or exchanging anything. XPHB Gentle Repose
spends **2 cp total**. Consumed currency uses the wallet's total value with
automatic denomination exchange; the existing wallet API can represent change
as fractional gp. Galder's Speedy Courier offers **25 gp in currency OR Mineral
Goods worth 25 gp total** when both are available; only the selected source is
spent. Cancelling the selection spends nothing. Gold never replaces named
priced materials such as ruby dust, diamonds, TGTT gems, or specially qualified
coins. Components search identifies wallet-backed spells without offering new
coin products.

Priced supplies show their minimum value in gp; stored `value` remains copper
pieces (1,500 gp = 150,000 cp). Unpriced consumed supplies have no invented price.
Adding a supply creates a normal inventory row. Save/reload preserves its
requirement identity, and successful casts decrement consumed stacks through
the normal inventory API. Explicitly underpriced, empty, unrelated, or
wrong-form items do not qualify. Unambiguously named legacy custom supplies
without a recorded value retain the existing player-declaration convention.

Reusable supplies stay in inventory. Warding Bond needs **two** platinum rings,
each worth at least 50 gp, in both editions; one expensive ring is insufficient.
Clone separates consumed diamond/preparation from the reusable vessel, and
Legend Lore separates incense from four reusable ivory strips. Supplies use
actual noun/bundle labels, not generic spell-name "Material Set" labels:
Draconic Transformation needs a Dragon Statuette; Linked Glyphs needs Incense
and Powdered Diamond worth **300 gp together**, not 300 gp for each ingredient.
Bundles retain their full alternatives and qualifications in their item
details; adding one means obtaining a complete legal bundle, not just one noun
in the description. Per-creature Astral Projection supplies retain their full
price and quantity wording rather than inventing a fixed bundle price.

Existing saved whole sets remain valid; no migration silently deletes,
refunds, splits, or mints anything. Exact source-qualified old generated coin
stacks remain explicit whole-payment alternatives to the wallet. A cast never
charges both, and one saved complete bundle does not credit multiple separate
requirements. Selected sources are revalidated before payment rather than
silently switching to another inventory row or the wallet.

This catalog is not a target/material rules engine. PHB Imprisonment, per-target
Astral Projection/Create Undead supplies, planar attunement, biological
qualifications, and unfamiliar homebrew wording require explicit DM confirmation.
Unknown target-dependent prices are not advertised as fixed prices, and
target-dependent consumption remains manual. Optional consumption asks before
spending; end-of-spell consumption (such as PHB Globe of Invulnerability) remains
in inventory until the player removes it at the stated time. PHB/XPHB differences
are retained rather than inferred from the spell's display name alone.

### Missing-material override

When a normal cast lacks materials, the popup lists the spell's requirement,
missing supplies, and wallet balance. **Cancel** is initially focused; Cancel, close, and Escape
spend nothing. **Override for this cast (DM permission required)** must be chosen
explicitly and only with the DM's permission.

Permission belongs to that invocation, not the character or the next cast. It
waives only the missing supplies (including missing genuine currency): owned selected consumables are still spent,
reusable items remain, and slots, resources, armor proficiency, incapacitation,
verbal/somatic restrictions, source-specific focus requirements, and existing
cancellation rules still apply. The sheet creates neither fictitious inventory
nor a material-payment receipt and does not change the broad
`ignoreSpellcastingRestrictions` setting. Exempt innate/item casts and detached
actors retain their existing source-specific/external-supply contracts.

## Successful-cast display refresh

After effects and material commit, successful casts refresh through the existing
Page `renderCharacter()` API. Shield therefore immediately updates visible AC,
its breakdown, and Play Mode without a separate AC click or unrelated feature
trigger. Shield's existing duration lifecycle still removes its bonus normally.
Detached adapters use only their own guarded render callback; they never refresh
or borrow the owner's page. Simulacrum refresh happens only after its guarded
save succeeds.

**Shield of Faith** spends its slot on cast. Use **Apply to Self** on the
result to add +2 AC once. Cancelling a replacement keeps the spell and
costs nothing. Replacing it or choosing **End** on the Overview concentration
row removes the bonus immediately, subject to Lingering Spell. The old
button cannot reapply the bonus, even after a new cast of the same spell.
If saving the effect or ending concentration fails, retry **Save** rather
than casting again. The live change and slot payment are already in effect.

Play Mode's Cast and ordinary/pact upcast selection forward to that same engine,
not a second slot-only implementation. Ritual and no-slot/capstone choices use
the canonical chooser (`decision.chooseSlot`); cancelling it spends nothing.
The selected slot, resource, and materials are charged by Spells only once.

## Detached companion casting

`CharacterSheetCompanionActor.hydrate({ownerPage, companionId})` returns
`{ok, runtime}` using the companion's persisted actor snapshot, never the current
original's build. The runtime exposes `getState()`, `getSpells()`,
`castSpell(id, options)`, `castInnateSpell(id, options)`, `castRitual(id)`,
`takeDamage(amount, options)`, `run(async (actor, spells) => ...)`, `commit()`,
and `dispose()`. UI code must await these operations and recreate the runtime
after a revision conflict. Conversions, recovery, concentration controls, and
other actor changes belong inside `run`; do not swap a player module's State.

The adapter supplies actor-bound Page roll helpers and a headless Combat/Spells
service without player document listeners or player panel rendering.
Per-actor exclusivity and live identity/revision checks cover asynchronous
prompts and delayed effect buttons. Persistence failure rolls back only the
affected companion/target fields rather than restoring the original's entire
state. Detached actors never become selectable roster characters.

`castSpell` preserves `decision: {slotLevel, isPact}` so ordinary and Pact
slots of the same level remain separate choices. An optional `targetActorId`
selects the original's character ID or another managed actor's snapshot ID for
supported beneficial effects. Self-only spells always mean the duplicate.
Unmanaged recipients and spell effects unsupported by the existing engine
still require manual resolution; this runtime is not a new spell rules engine.

Material/focus requirements are confirmed for each applicable cast, including
their actual wording, cost and consumption. This external supply confirmation
does not create items, borrow original inventory, or grant item bonuses.
Normal player material enforcement and Spell-Storing Item holder behavior
remain unchanged.

`getManualResolutionNotice()` supplies the explanation for the companion UI:
unsupported effects, hostile-target damage, creature-type eligibility, and
external component bookkeeping remain manual. The snapshot envelope identifies
the duplicate as a Construct; its copied original race is not its creature type.
Creation is handled by the player transaction above, not by the detached actor
adapter.

### Simulacrum policy boundaries

Hydrated actors carry their envelope policy separately from serializable State.
The ordinary HP setters, healing helpers, spell healing, slot setters, recovery
conversions, and rest entrypoints enforce it. Commit independently rejects raw
unpaid HP increases, PHB slot increases, and frozen-build/learned-spell edits.
Normal non-slot resource spending/recovery, metamagic, and new temporary buffs
remain actor-local.

PHB duplicates cannot regain ordinary or Pact slots, but may take rests for
legal non-slot benefits. XPHB duplicates cannot rest or cast Simulacrum from
another edition/route; non-rest slot conversion remains legal. Both versions
restore HP only by paid repair and melt irreversibly at current or maximum HP
zero. Terminal records remain in the roster until dismissed. Destruction,
dismissal, concentration replacement, and creator-qualified replacement remove
only that actor's effects/summons, never unrelated original concentration.

The owning State exposes:

```js
owner.getSimulacrumRepairQuote(id, {
  amount, laboratoryConfirmed, ownerLongRest, withinFiveFeet,
}); // {ok:true, actualHp, costGp, revision} or {ok:false, reason, message}
owner.repairSimulacrum(id, options); // {ok:true, actualHp, costGp, revision, transactionId}
owner.destroySimulacrum(id, {reason});
owner.destroySimulacrumsByCreator(creatorActorId, {exceptCompanionId});
```

PHB repair requires a suitable laboratory confirmation. XPHB repair requires
the creator's Long Rest and proximity within 5 feet. Quotes cap the amount at
actual missing HP and check funds. Repair deducts `100 * actualHp` gp with
`deductGold`, commits the actor/projection, and restores exact original currency
denominations if projection/commit fails. The caller owns persistence and Undo
Rest. Successful repair stores `companion.repairTransactionId`, a transaction
identity only, not a second HP/currency store. Laboratory save compensation
matches this receipt in rescue/canonical snapshots before undoing payment and
HP; an existing companion ID or unrelated actor revision is not proof of an
applied repair. Newer actor spending/damage and unrelated owner edits survive.
Conflicting newer paid repairs require explicit recovery rather than an
overwrite. Repair/rest confirmations are caller assertions, not a calendar or
distance-simulation system.

## Cleric Potent Spellcasting and Damage Follow-Ups

On an XPHB or TGTT Cleric, the source-owned level-7 Blessed Strikes choice
supersedes the older domain's Potent Spellcasting or Divine Strike. Missing,
contradictory, or foreign-owner choices grant neither alternative. Potent adds
Wisdom to Cleric cantrip damage once, including when an inherited domain grant
is also present. The feature lists merge proven equivalent grants for display
only and keep both provenances; an older different alternative remains readable
but is labeled inactive. Classic PHB domain benefits are unchanged.

With the actual level-14 Improved Blessed Strikes upgrade and selected Potent,
a committed Cleric cantrip's damage roll opens a nonblocking side offer. Confirm
that a **creature actually took damage**, then choose **Gain temp HP** or **Give
temp HP**. The amount is twice the effective Wisdom modifier, not extra damage.
Self and companion choices update their real non-stacking temporary-HP pools.
Other recipients require a named, explicitly **manual handoff**; no external
sheet is updated. Another recipient must be within 60 feet of the Cleric,
not the damaged target. Out-of-range input is rejected, not clamped into range.

Each committed cast has one delivery opportunity; separate damaging cantrips
can qualify in the same turn. Canceling a picker leaves that offer pending;
dismissing it ends the opportunity. Character changes, loss of eligibility,
and reload invalidate stale offers. Weapon-channel cantrips wait for their
actual rider damage, rather than offering HP when the channel is merely armed.

Reference-tag rolls, item casts, and cantrips with unresolved casting-class
ownership do not qualify. Reattribute an imported unattributed cantrip to its
actual class rather than inferring a source from its name.

## Add from the Spells Reference Page

The Spells page's **Add to Character** action uses the same durable cross-page
transport architecture as Items. It selects a saved character, computes
class/subclass availability with `CharacterSheetClassUtils` (including
`fromSubclass` and supported `additionalSpells` expanded lists), and asks for an
attribution. A sole eligible attribution is preselected; multiple eligible
routes remain explicit. Every spellcasting class and **Other / Unattributed**
remain available as overrides.

All rules in this flow are advisory. Before queueing, it warns about off-list or
unattributed ownership, no detected eligible class, reached known/prepared or
cantrip limits, and exact `name|source` duplicates. The user may always continue.
An exact duplicate is an idempotent merge through `CharacterSheetState.addSpell`
rather than a second row.

`CharacterSheetSpellTransfer` stores the spell plus the player's resolved
`sourceFeature` / `sourceClass` / `sourceSubclass` attribution. Cantrips route to
`cantripsKnown`; leveled spells route to `spellsKnown`; Wizard-attributed leveled
spells receive spellbook ownership. Intentionally unattributed additions omit
all three provenance fields. The shared transfer core supplies stable IDs,
rollback, retry, and live `BroadcastChannel` notification. A closed sheet
consumes the queue on its next load; a live sheet applies, re-renders spell
lists/stats, saves, and only then acknowledges.

Exact-duplicate metadata merges preserve spell ownership atomically:
`sourceFeature`, `sourceClass`, and `sourceSubclass` are one provenance tuple. If
the stored spell has any ownership attribution, that tuple wins unchanged. The
incoming tuple is adopted only for a truly unattributed spell; moving a spell
between owners requires a separate explicit reattribution action.

---

## Core Class

### CharacterSheetSpells

```javascript
class CharacterSheetSpells {
    constructor(page) {
        this._page = page;
        this._state = page.getState();
        this._allSpells = [];          // All 5etools spells
        this._filteredSpells = [];     // Spells available to character
        this._spellFilter = "";        // Search filter
        this._spellLevelFilter = "all"; // Level filter
    }
}
```

---

## Spell Slots

### Data Structure

```javascript
// In CharacterSheetState._data
spellSlots: {
    1: {max: 4, current: 2},   // 1st level: 4 max, 2 remaining
    2: {max: 3, current: 3},   // 2nd level: 3 max, all remaining
    3: {max: 2, current: 0},   // 3rd level: 2 max, none remaining
    // ...
}
```

### Slot Progression

The state calculates max slots based on class levels:

```javascript
// Full casters (Bard, Cleric, Druid, Sorcerer, Wizard)
// Use full level for slot progression
const FULL_CASTER_SLOTS = {
    1: {1: 2},
    2: {1: 3},
    3: {1: 4, 2: 2},
    4: {1: 4, 2: 3},
    5: {1: 4, 2: 3, 3: 2},
    // ...up to level 20
};

// Half casters (Paladin, Ranger, Artificer)
// Use half level, rounded down, minimum 1 for spells at level 2+

// Third casters (Eldritch Knight, Arcane Trickster)
// Use level / 3, rounded up
```

### Subclass-published slot tables

A subclass may publish its **own** slot grid instead of relying on the generic
caster math above. `CharacterSheetState.getSubclassSpellSlotRow(cls)` reads
`cls.subclass.subclassTableGroups[].rowsSpellProgression[classLevel - 1]`
(the same array shape 5etools uses to render a subclass table) and, for a
**single-class** caster, `calculateSpellSlots()` uses that row verbatim.

Use this whenever a homebrew subclass's published table deviates from the
formula — the TGTT Gambler's does, at L10-12 (4 first-level + **2**
second-level slots, where `ceil(level/3)` gives 4/3). Multiclass casters still
go through the shared PHB multiclass table, as the rules require.

`CharacterSheetState.SUBCLASS_SPELL_SLOT_TABLES` holds hard-coded fallbacks
(keyed `"<subclassShortName>|<source>"` lowercased) for saves whose stored
subclass predates `subclassTableGroups` persistence.

The TGTT Gambler is an important source-gating case: `CharacterSheetSpells`
accepts its third-caster progression only for a TGTT Rogue with a TGTT
Gambler subclass while TGTT is enabled. Matching the name `Gambler` alone is
not sufficient, which prevents unrelated homebrew data from acquiring the
Gambler slot grid or prepared-spell behavior.

### Multiclass Slot Calculation

```javascript
_calculateMulticlassSlots() {
    const classes = this._state.getClasses();
    let totalCasterLevel = 0;
    
    classes.forEach(cls => {
        const level = cls.level;
        const className = cls.name;
        const subclassName = cls.subclass?.name;
        
        // Full casters
        if (["Bard", "Cleric", "Druid", "Sorcerer", "Wizard"].includes(className)) {
            totalCasterLevel += level;
        }
        // Half casters (round down)
        else if (["Paladin", "Ranger"].includes(className) && level >= 2) {
            totalCasterLevel += Math.floor(level / 2);
        }
        // Third casters (round up)
        else if (["Eldritch Knight", "Arcane Trickster"].includes(subclassName) && level >= 3) {
            totalCasterLevel += Math.ceil(level / 3);
        }
        // Artificer (round up, half caster)
        else if (className === "Artificer") {
            totalCasterLevel += Math.ceil(level / 2);
        }
    });
    
    // Look up slots from multiclass table
    return MULTICLASS_SPELL_SLOTS[totalCasterLevel] || {};
}
```

### Slot UI

The UI displays slots as clickable pips:

```javascript
_renderSpellSlots() {
    const $container = $("#charsheet-spell-slots");
    $container.empty();
    
    for (let level = 1; level <= 9; level++) {
        const max = this._state.getSpellSlotsMax(level);
        if (max <= 0) continue;
        
        const current = this._state.getSpellSlotsCurrent(level);
        
        const $row = $(`<div class="charsheet__slot-row" data-spell-level="${level}">
            <span class="charsheet__slot-label">${level}${Parser.numberToSuperscript(level)} Level</span>
            <div class="charsheet__slot-pips"></div>
        </div>`);
        
        const $pips = $row.find(".charsheet__slot-pips");
        for (let i = 0; i < max; i++) {
            const isUsed = i >= current;
            $pips.append(`<span class="charsheet__slot-pip ${isUsed ? "used" : ""}"></span>`);
        }
        
        $container.append($row);
    }
}
```

### Toggling Slots

```javascript
_toggleSlot(level, $pip) {
    const isUsed = $pip.hasClass("used");
    
    if (isUsed) {
        // Restore slot (clicked on used pip)
        const newCurrent = this._state.getSpellSlotsCurrent(level) + 1;
        this._state.setSpellSlotsCurrent(level, newCurrent);
    } else {
        // Use slot (clicked on available pip)
        const newCurrent = this._state.getSpellSlotsCurrent(level) - 1;
        this._state.setSpellSlotsCurrent(level, newCurrent);
    }
    
    this._renderSpellSlots();
    this._page.saveCharacter();
}
```

---

## Pact Magic (Warlock)

Warlocks use separate "pact slots" that work differently from standard slots.

### Data Structure

```javascript
pactSlots: {
    level: 3,      // Pact slot spell level (scales with warlock level)
    max: 2,        // Number of pact slots
    current: 1,    // Currently available
}
```

### Pact Slot Progression

```javascript
// Warlock pact magic progression
const PACT_MAGIC_PROGRESSION = {
    1:  {slots: 1, level: 1},
    2:  {slots: 2, level: 1},
    3:  {slots: 2, level: 2},
    4:  {slots: 2, level: 2},
    5:  {slots: 2, level: 3},
    6:  {slots: 2, level: 3},
    7:  {slots: 2, level: 4},
    8:  {slots: 2, level: 4},
    9:  {slots: 2, level: 5},
    10: {slots: 2, level: 5},
    11: {slots: 3, level: 5},
    12: {slots: 3, level: 5},
    // ...
    17: {slots: 4, level: 5},
    // ...
};
```

### Rendering Pact Slots

```javascript
_renderPactSlots() {
    const warlockLevel = this._state.getClassLevel("Warlock");
    if (!warlockLevel) return;
    
    const pactInfo = PACT_MAGIC_PROGRESSION[warlockLevel];
    const current = this._state.getPactSlotsCurrent();
    
    // Display pact slots separately from regular slots
    const $container = $("#charsheet-pact-slots");
    $container.html(`
        <div class="charsheet__pact-header">
            Pact Slots (${pactInfo.level}${Parser.numberToSuperscript(pactInfo.level)} Level)
        </div>
        <div class="charsheet__pact-pips">
            ${this._renderSlotPips(pactInfo.slots, current, "pact")}
        </div>
    `);
}
```

---

## Spell Management

### Adding Spells

The spell picker shows spells available to the character's class:

```javascript
async _showSpellPicker() {
    const classes = this._state.getClasses();
    const primaryClass = classes[0];
    
    // Filter spells by class spell list
    const classSpells = this._filterSpellsByClass(primaryClass);
    
    // Filter by max spell level the character can cast
    const maxLevel = this._getMaxSpellLevel(primaryClass);
    const availableSpells = classSpells.filter(s => s.level <= maxLevel);
    
    // Show picker modal
    await this._pShowSpellPickerModal(availableSpells);
}

_filterSpellsByClass(classInfo) {
    return this._allSpells.filter(spell => {
        const fromClassList = Renderer.spell.getCombinedClasses(spell, "fromClassList");
        return fromClassList?.some(c => 
            c.name.toLowerCase() === classInfo.name.toLowerCase()
        );
    });
}
```

### Max Spell Level Calculation

```javascript
_getMaxSpellLevel(classInfo, characterLevel) {
    const className = classInfo.name;
    const subclassName = classInfo.subclass?.name;
    
    // Warlock: Pact slots max at 5th, but Mystic Arcanum grants higher
    if (className === "Warlock") {
        if (characterLevel >= 17) return 9;
        if (characterLevel >= 15) return 8;
        if (characterLevel >= 13) return 7;
        if (characterLevel >= 11) return 6;
        return Math.min(5, Math.ceil(characterLevel / 2));
    }
    
    // Full casters: (level + 1) / 2, max 9
    if (["Bard", "Cleric", "Druid", "Sorcerer", "Wizard"].includes(className)) {
        return Math.min(9, Math.ceil(characterLevel / 2));
    }
    
    // Half casters: level / 4 + 1, start at level 2
    if (["Paladin", "Ranger", "Artificer"].includes(className)) {
        if (characterLevel < 2) return 0;
        return Math.min(5, Math.floor((characterLevel + 1) / 4) + 1);
    }
    
    // Third casters: level / 6 + 1, start at level 3
    if (["Eldritch Knight", "Arcane Trickster"].includes(subclassName)) {
        if (characterLevel < 3) return 0;
        return Math.min(4, Math.floor((characterLevel - 1) / 6) + 1);
    }
    
    return 0;
}
```

### Spell Data Structure

```javascript
// Known spell entry
{
    id: "spell-1234",
    name: "Fireball",
    level: 3,
    school: "evocation",
    source: "PHB",
    prepared: true,          // For prepared casters
    alwaysPrepared: false,   // Domain spells, etc.
    isRitual: false,
    concentration: false,
    castingTime: "1 action",
    range: "150 feet",
    components: {v: true, s: true, m: "a tiny ball of bat guano"},
    duration: "Instantaneous",
    data: { /* full 5etools spell data */ },
}
```

### Source-qualified Artificer focuses

Every exact `Artificer|EFA` spell resolves its casting owner before applying the
EFA material-focus rule. The base rule accepts equipped, proficient Thieves'
Tools, Tinker's Tools, or Artisan's Tools. While exact EFA Battle Ready is
active, the same canonical requirement additionally accepts any live, equipped,
positive-quantity weapon for which `_isWeaponProficient` returns true. TCE
Battle Smith and name-only legacy Artificer attribution do not gain this rule.

The Battle Ready form uses stable rule ID
`efa-battle-ready-tools-or-proficient-weapon` and exact feature UID
`Battle Ready|Artificer|EFA|Battle Smith|EFA|3|EFA`. Focus selection and
committed-cast receipts reuse the normal focus pipeline: receipts mirror
`ruleId`, `sourceFeatureUid`, and `focusRule`, while `focusReference` records the
exact live inventory wrapper and lets cast results name the selected weapon.
Nothing is stored in a parallel focus ledger, so unequipping, consuming,
removing proficiency, or Respeccing away from Battle Ready takes effect on the
next resolution.

### Prepared Spells

For prepared casters (Cleric, Druid, Paladin, Wizard):

```javascript
_togglePrepared(spellId) {
    const spell = this._state.getKnownSpell(spellId);
    if (!spell) return;
    
    // Can't unprepare always-prepared spells
    if (spell.alwaysPrepared) {
        JqueryUtil.doToast({
            type: "info",
            content: `${spell.name} is always prepared and cannot be unprepared.`,
        });
        return;
    }
    
    // Check preparation limit
    if (!spell.prepared) {
        const preparedCount = this._state.getPreparedSpellCount();
        const maxPrepared = this._getMaxPreparedSpells();
        
        if (preparedCount >= maxPrepared) {
            JqueryUtil.doToast({
                type: "warning",
                content: `You can only prepare ${maxPrepared} spells. Unprepare another spell first.`,
            });
            return;
        }
    }
    
    this._state.toggleSpellPrepared(spellId);
    this._renderSpellList();
    this._page.saveCharacter();
}

_getMaxPreparedSpells() {
    const classes = this._state.getClasses();
    const primaryClass = classes[0];
    const level = primaryClass.level;
    
    // Wizard: INT + wizard level
    if (primaryClass.name === "Wizard") {
        return Math.max(1, this._state.getAbilityMod("int") + level);
    }
    
    // Cleric, Druid: WIS + class level
    if (["Cleric", "Druid"].includes(primaryClass.name)) {
        return Math.max(1, this._state.getAbilityMod("wis") + level);
    }
    
    // Paladin: CHA + half paladin level
    if (primaryClass.name === "Paladin") {
        return Math.max(1, this._state.getAbilityMod("cha") + Math.floor(level / 2));
    }
    
    return Infinity; // Known casters don't have a limit
}
```

### Wizard Capstone Spells

Wizard Spell Mastery and Signature Spells use canonical references to spells already
in `spellcasting.spellsKnown`; they do not create duplicate innate-spell rows.

- `spellMasterySpells` stores one level 1 and one level 2 Wizard spellbook spell.
  PHB free casting requires the normal `prepared` flag and replacement is an
  explicit 8-hour-study action. XPHB accepts only spells with a casting time of
  one action, treats both picks as always prepared, and offers replacement only
  in the Long Rest dialog.
- `signatureSpells` stores two distinct level 3 Wizard spellbook spells. Both are
  always prepared without counting against the prepared limit. Each has one free
  level-3 cast and restores that use on either a Short or Long Rest.
- `_castSpell` adds these as no-slot cast options before ordinary slots. Spell
  Mastery is unlimited at the spell's base level. A Signature cast spends only
  its own use; ordinary slot casting and higher-level casting remain available.
  A cancelled cast refunds the Signature use.

Level Up and Quick Build require these choices when Wizard level crosses 18 or
20. The Spells and Features tabs show the selected spells and remaining
Signature uses.

---

## Per-Class Spell Tracking (Multiclass)

The Spells-tab header and per-spell cast routing are **per spellcasting class**,
not collapsed into a single aggregate. This is the source of truth for what the
player sees as counts, save DC, and spell attack.

### `getSpellcastingClassBreakdown()` (state)

Returns one card object per caster class (including subclass casters — Eldritch
Knight, Arcane Trickster, Gambler, Architect of Ruin):

```javascript
{
  className, classSource, subclassName,
  displayName,        // subclass name for subclass-derived casters, else class name
  ability, abilityLabel,
  saveDc, attackBonus, // per-class (uses this class's spellcasting ability)
  mechanic,           // "known" | "prepared" | "spellbook" | "rolled"
  is2024, isRolledPrepared, preparedDice,
  spellsCount, spellsMax, spellsGranted,     // player-chosen vs cap; +granted feature spells
  cantripsCount, cantripsMax, cantripsGranted,
  matchKeys,          // lowercased class/subclass keys (incl. "gambler") for attribution
}
```

**Rolled casters** (`mechanic === "rolled"` / `isRolledPrepared`, i.e. the TGTT
Gambler) have **no** spellcasting ability, so the card reports `ability: null`,
`abilityLabel: "Rolled"`, `saveDc: null` and `attackBonus: null` rather than
inventing a Charisma-derived number. It instead carries
`saveDcFormula` (`"8 + PB + <dice>"`), `attackBonusFormula` (`"PB + <dice>"`)
and `modifierDice` (`"1d6"`, `"2d4"` from L13). Every consumer already branched
on `isRolledPrepared` before reading `saveDc`/`attackBonus`, so the nulls are
safe; renderers fall back to `abilityLabel` for the ability chip.

Attribution: a spell/cantrip belongs to a card when its `sourceClass` **or**
`sourceSubclass` is in that card's `matchKeys`. Player-chosen vs feature-granted
is split by `isPlayerChosenSpell` — granted spells (subclass always-prepared like
Zodiac's Guiding Bolt, the Magician bonus cantrip) are reported as `+N granted`
and excluded from the count. Wizard spellbook classes (`mechanic === "spellbook"`)
show a capless count. Anything matching no card is summed by
`getUnattributedSpellCounts()` into an **"Other / Unattributed"** card so legacy
or mis-stamped data is never lost.

### Thelemar Dispel Magic grants

New Oath of Inquisition Paladins at **Paladin 9**, Clockwork Sorcerers at
**Sorcerer 5** and Abjurers at **Wizard 10** receive the 2024 Player's
Handbook (`XPHB`) printing. This includes characters saved before that
class level. Inquisition still uses its `innate` list; as before, the Sheet
displays the spell as always prepared, charges a spell slot and does not
count it against preparation capacity.

Already-earned copies keep their printing and owner, even when another
edition is also on the sheet. Reopening, resting or advancing further does
not switch the spell. Removing the grant and later earning it again uses
the current book. Cancel and Undo preserve the original. If an older installed
book and the current bundled book coexist, only the corrected reference for
that exact subclass and tier is used. Neither book is rewritten. If the required
printing is unavailable at unlock, reload the books and retry instead of
substituting a different edition.

### Per-class ability / DC / attack

- `getSpellcastingAbilityForClass(cls)` — EK/AT→`int`, Gambler/Architect→`cha`,
  else `cls.spellcastingAbility`, else a static class→ability map.
- `getSpellcastingAbilityForSpell(spell)` — resolves a spell's casting ability
  from its `sourceClass`/`sourceSubclass` (fallback to the global ability).
- `getSpellSaveDcForAbility(ability)` / `getSpellAttackBonusForAbility(ability)` —
  the no-arg `getSpellSaveDc()` / `getSpellAttackBonus()` delegate to these with
  the global ability (values unchanged for back-compat). DC includes item/custom
  + exhaustion; attack is exhaustion-free (penalty applied once at roll time).

Each class has its **own** save DC and spell attack; they coincide only when the
classes share a spellcasting ability with no special modifiers. The Combat tab
and Overview quick-spell headers show the shared value when all classes agree,
otherwise **"Varies"** with a per-class tooltip.

### UI (Spells tab)

`_renderSpellTrackingUI()` renders one card per breakdown entry into
`#charsheet-spellcasting-stats` (replacing the old single-ability header + four
fixed known/prepared/cantrip boxes). Each card shows Ability • Save DC • Spell
Attack and clickable **Spells**/**Cantrips** chips (`current/max`, `+N granted`,
over-limit colouring). There are **no** "known"/"prepared" labels or 2014/2024
badges in the UI — the mechanic is retained in the backend (and a subtle
tooltip) for enforcement only. Clicking a chip opens a class-scoped Add-Spell
modal; `targetClass` is threaded `_showSpellPicker → _pShowSpellPickerModal →
_addSpell → pickAddedSpellAttribution` so the new spell is stamped with the
correct `sourceClass`/`sourceFeature`. The primary card keeps the legacy
`#charsheet-spell-ability/-dc/-attack` ids; all cards carry the
`.charsheet__spell-ability/-dc/-attack` classes.

The Add-Spell modal receives the full source/edition-eligible spell pool.
Class/subclass filtering happens only at render time through
`CharacterSheetClassUtils.spellMatchesPickerClassFilter`; do not pre-restrict
the candidate pool. Filter defaults are rebuilt for every modal open. Object
and legacy string subclasses produce the same readable `"Class: Subclass"`
key, and a TGTT Gambler defaults to the Warlock class list while retaining
`"Rogue: Gambler"` as its subclass key. Selecting **All Classes** can therefore
still broaden a Gambler picker to the full pool.

Prepare controls and green prepared-row styling use the same per-spell owner
resolution. A leveled spell gets those preparation affordances only when its
`sourceClass`/`sourceSubclass` resolves to a class whose spellcasting model is
`prepared`. Known-caster rows (Bard, Ranger, Sorcerer, Warlock), incorrectly
flagged legacy rows, and unattributed rows do not turn green. Multiclass rows
are evaluated independently by attribution. Always-prepared feature grants
retain their amber badge and locked controls instead of receiving the green
prepared-row treatment. The Gambler remains a rolled prepared caster only for
spells explicitly attributed to `Gambler`; a raw Warlock-list attribution does
not gain Gambler preparation controls or green styling.

### Cast-time routing

`_castSpell`, `_applySpellEffectsToSelf`, and `_rollSpellHealing` route the
casting modifier per spell via `getSpellcastingAbilityForSpell(spell)`; the
static `calculateSpellHealing(spell, slotLevel, caster, abilityOverride)` takes
an optional `abilityOverride`. Gambler is a per-spell mode keyed on
`spell.sourceClass/sourceSubclass === "Gambler"`, and `_togglePrepared` enforces
the Gambler rolled cap on Gambler-attributed spells (so it works in multiclass).

---

## Casting Spells

### Condition checks before casting

TGTT **Frightened** and **Choked** require a concentration check for spells with
verbal components; TGTT **Grappled** requires one for somatic components. The
authored condition text does not specify a DC, so casting uses the sheet's
minimum concentration DC of **10** (no damage), with its normal Constitution
save/concentration bonus, bonus dice from saves or concentration, advantage or
disadvantage, exhaustion penalty, and enabled critical-roll rule. The sheet
rolls automatically, announces the dice, total, DC, and success/failure, and
records it in roll history. If several conditions constrain the same cast, one
check covers all of them.

The check happens **before** spending a slot, metamagic, a feature or innate
use, or a component. Failure disrupts the spell without ending any existing
concentration. A cancelled cast likewise leaves existing concentration alone;
accepting a replacement-concentration prompt does not end the old spell until
the new cast succeeds. Standard (non-TGTT) Frightened has no verbal gate.
Subtle Spell removes its verbal and somatic gates; Silenced still blocks an
ordinary verbal cast outright. Cantrips, rituals, item spells, innate spells,
and cast-menu choices use the same condition gate. Destructive item powers ask
for confirmation before casting, so declining cannot alter concentration.

### Basic casting and upcasting

**Cast · L1 slot** spends one level-1 slot without asking for an extra
confirmation. Check the label: the quick action can instead use a Pact slot,
a feature, or a higher-level slot. Right-click or long-press for alternatives.
Repeating the action while the same cast is still pending does not pay twice.
If the selected slot changes during a prompt, check the new balance and
choose again. Cancelling setup does not spend the slot or end concentration.

The result and its session roll-history entry show the actual payment, for
example **Level 1 slots 2 → 1 · Detect Magic continues · Saved**. That is not
a hit or a target's saving throw. A failed follow-up does not undo the cast.
**Not saved** means the cost was applied on this sheet but storage failed.
Retry saving or export a backup before leaving; don't cast again to retry a
save. After a character switch, check the original sheet, not the new one.
The note describes that cast; later edits and retries don't rewrite it.

Pact slots and ordinary slots of the same level are different choices. A
Signature cast, Star Map, innate spell or Cartographer grant shows its own
uses. Cantrips, rituals and Spell Mastery don't spend a slot, but can still
have other costs. A paid metamagic or variant stack appears on the same
result. Wallet totals are in copper pieces. **Keep it** proceeds without
optional consumption; closing the choice cancels the cast. DM permission
waives only missing supplies for this cast, not owned supplies or slot costs.

See the [deployed spending audit](spending-audit.md) for other entry points,
manual corrections and the differences between the rest paths.

### Casting from an item

An Inventory spell spends the selected item's charges or uses, not a spell
slot. The source is checked again after each setup decision. If it changed,
reopen the item's powers and choose again. For example, if a Staff of Power
drops from two charges to one while you are deciding whether to end Detect
Magic, Levitate won't roll or replace concentration. Declining destruction
also leaves the item untouched.

Starting an item power in Combat checks the same turn and action again at
payment. The action is included in the save with the charges, including
when you pick a charge cost in the item's dialog. If multiple pools match a
legacy resource label or share the selected ID, the sheet asks you to check
the link instead of charging the first one. Manual charge adjustments do not
spend an action.

Once the item payment is accepted, a failed follow-up or failed save is not
a refund. Check the result for the actual balance. Save again or export the
sheet rather than invoking the power twice. Spell scrolls and EFA Spell-Storing
Items use their own rules.

---

### Shadow Blade (XGE): summoned weapon

A committed cast creates an equipped, simple melee **Shadow Blade** in
Inventory and Attacks instead of applying extra damage to other weapons.
Its psychic weapon dice are 2d8 with a 2nd-level slot, 3d8 with a 3rd- or
4th-level slot, 4d8 with a 5th- or 6th-level slot, and 5d8 with a 7th-level
or higher slot. The caster is proficient with this sword; it has finesse,
light, and thrown (20/60) properties. On its attack row, toggle **Dim
target** if the target is in dim light or darkness to apply advantage to
this sword's attack roll only. **Throw** rolls a ranged attack and leaves
one damage roll available for that throw. The same controls and roll path
are available in Play Mode.

Unequipping (dropping) or throwing releases the sword: it cannot be picked
back up or used for another attack, and dissipates at the end of the turn.
While its one-minute concentration remains, use **Re-summon Shadow Blade
(Bonus Action)** in Attacks after it dissipates; this keeps the original
spell slot level and does not spend another spell slot. Recasting replaces
the old sword; ending or losing concentration removes it. Saved characters
keep the cast's sword identity, and older active Shadow Blade damage buffs
are migrated away on load. A variant component that removes concentration
cannot be used with this summoned weapon (the cast is rejected before any
resource is spent).

---

## Concentration

### Tracking Concentration

The Sheet stores `concentrations[]`. A caster normally has one spell; a
manifester can maintain several powers. `getConcentration()` returns only the
first entry. Use `getConcentrations()` for the entire list and
`getConcentrationLabel()` to describe what a failed check would end.

### Starting Concentration

Casting **Shield of Faith** spends a slot and starts concentration. **Apply to
Self** adds the spell's +2 AC to this character without paying again. Ending
the spell removes that bonus, not the armor or unrelated bonuses. Recasting
the same spell creates a different concentration entry, even though its spell
ID is the same. A decision about the earlier cast cannot end the new one.

### Concentration Checks

Enter each hit separately in **Overview** or **Combat** and choose **Damage**.
The Sheet applies defenses first. A hit reduced to zero needs no check.
Temporary HP absorbs damage but doesn't lower the DC: 27 damage against 10
temporary HP costs 10 temporary HP and 17 HP, and suggests **DC 13**. Even a
fully absorbed hit counts. An accepted material backlash is a separate hit.

The editable default is **half the damage taken, rounded down, minimum 10**
for everyone. The [2014 rule](../../data/conditionsdiseases.json#L1651) has
no upper limit; the [2024 rule](../../data/conditionsdiseases.json#L1688)
caps it at 30. For 70 damage the Sheet suggests **35**; enter **30** if
your table uses the cap. The Sheet doesn't choose a rule from the spell,
class or exhaustion setting.

With a 7-damage hit, a total of 10 keeps the spell at the suggested DC;
9 ends it. Closing **before** rolling, cancelling conditional modifiers or
choosing **Skip (Keep)** keeps the damage and concentration without recording
a check. **Break Concentration** ends it without rolling. Once rolled, the
result counts even if you close while the dice move. Eligible powers can
pay **Strain to Maintain** before closing; otherwise a failed check ends
concentration. **Lingering Spell** can leave its effect until the end of
the next turn without maintaining concentration.

Death Ward and a successful intervention can keep you above zero. If you
remain at zero HP, die or become incapacitated, concentration ends before
any damage-only protection applies. **Undo last change** restores HP only.
If the Sheet says **Save failed**, use **Characters → Retry save**, not
Damage or Cast again. The Roll Log is session-only.

Use the canonical state calculation, not a feat-name check or a second CON-save
calculation. War Caster and other acquired effects contribute through named
modifiers; concentration-only advantage does not apply to ordinary CON saves.

```javascript
const check = await page.pGetConcentrationCheck(damage);
if (check === null) return; // Cancelled: no dice, history, or concentration change.
const rolled = page.rollD20({
    stateAdvantage: check.advantage,
    stateDisadvantage: check.disadvantage,
});
const namedDice = page._rollModifierDiceBonuses(check);
// Also include the existing save-state dice, exhaustion and critical-roll
// adjustment once; format/animate/log using the shared Page roll primitives.
```

`makeConcentrationCheck(damage, {appliedConditionalIds})` returns the full flat
`bonus`, default-off `conditionalsAvailable`, named `sources`, and deduped
`bonusDiceContributions`. The Page helper offers the existing picker once and
recomputes with the selected IDs. No candidates means no picker; skipping prompts
selects none. These options/results are transient, not saved-state fields.

Advantage and disadvantage are raw booleans: both true cancel in `rollD20`.
The calculation includes the explicit concentration context
`save:con:concentration` (including TGTT Poisoned), while generic saves keep their
existing conditional gating. Do not add a second named CON/save aggregate to
`check.bonus`: that would double-count cached save modifiers.

Damage intake, normal Play Mode damage, fallback Play Mode, and the Combat quick
save use the same calculation and named attribution. Damage checks retain editable
DC, Skip (Keep), voluntary Break, and deferred failure for Strain to Maintain.
A pre-cast gate must not use that damage dialog: failure/cancellation there must
preserve the existing concentration. A detached adapter without the Page helper
uses only its own state; an existing helper returning `null` must never fall back
to a roll.

---

## Ritual Casting

```javascript
_canRitualCast(spell) {
    if (!spell.isRitual) return false;
    
    const classes = this._state.getClasses();
    
    // Wizard: Can ritual cast from spellbook (even unprepared)
    if (classes.some(c => c.name === "Wizard")) {
        return true;
    }
    
    // Cleric, Druid: Must have prepared
    if (classes.some(c => ["Cleric", "Druid"].includes(c.name))) {
        return spell.prepared || spell.alwaysPrepared;
    }
    
    // Bard: Must know the spell
    if (classes.some(c => c.name === "Bard")) {
        return true; // If they have it, they know it
    }
    
    // Ritual Caster feat
    if (this._state.hasFeat("Ritual Caster")) {
        return true; // Assuming they added it to their ritual book
    }
    
    return false;
}

_castAsRitual(spell) {
    // Rituals take 10 minutes longer but don't use a slot
    JqueryUtil.doToast({
        type: "info",
        content: `Casting ${spell.name} as a ritual (10 minutes).`,
    });
    
    // Handle concentration if applicable
    if (spell.concentration) {
        this._startConcentration(spell);
    }
    
    this._displaySpellCast(spell, null, true);
}
```

---

## Spell Display

### Spell List Rendering

```javascript
_renderSpellList() {
    const $container = $("#charsheet-spell-list");
    $container.empty();
    
    const knownSpells = this._state.getKnownSpells();
    
    // Apply filters
    let filteredSpells = knownSpells;
    if (this._spellFilter) {
        filteredSpells = filteredSpells.filter(s => 
            s.name.toLowerCase().includes(this._spellFilter)
        );
    }
    if (this._spellLevelFilter !== "all") {
        filteredSpells = filteredSpells.filter(s => 
            s.level === parseInt(this._spellLevelFilter)
        );
    }
    
    // Group by level
    const byLevel = this._groupByLevel(filteredSpells);
    
    // Render each level group
    Object.entries(byLevel)
        .sort(([a], [b]) => parseInt(a) - parseInt(b))
        .forEach(([level, spells]) => {
            this._renderSpellLevelGroup(level, spells, $container);
        });
}

_renderSpellLevelGroup(level, spells, $container) {
    const levelName = level === "0" ? "Cantrips" : `${level}${Parser.numberToSuperscript(level)} Level`;
    
    const $group = $(`
        <div class="charsheet__spell-group">
            <div class="charsheet__spell-group-header">${levelName}</div>
        </div>
    `);
    
    spells.forEach(spell => {
        $group.append(this._renderSpellItem(spell));
    });
    
    $container.append($group);
}
```

### Individual Spell Item

```javascript
_renderSpellItem(spell) {
    const isPrepared = spell.prepared || spell.alwaysPrepared;
    const isConcentration = spell.concentration;
    const isRitual = spell.isRitual;
    
    return $(`
        <div class="charsheet__spell-item ${isPrepared ? "" : "charsheet__spell-item--unprepared"}" data-spell-id="${spell.id}">
            <span class="charsheet__spell-name">
                ${spell.name}
                ${isConcentration ? '<span class="charsheet__spell-tag" title="Concentration">C</span>' : ""}
                ${isRitual ? '<span class="charsheet__spell-tag" title="Ritual">R</span>' : ""}
            </span>
            <span class="charsheet__spell-school">${spell.school}</span>
            <div class="charsheet__spell-actions">
                ${spell.level > 0 ? '<button class="charsheet__spell-cast btn btn-xs btn-primary" title="Cast">🎯</button>' : ""}
                <button class="charsheet__spell-info btn btn-xs btn-default" title="Info">ℹ️</button>
                ${!spell.alwaysPrepared ? '<button class="charsheet__spell-prepared btn btn-xs btn-default" title="Toggle Prepared">📖</button>' : ""}
                <button class="charsheet__spell-remove btn btn-xs btn-danger" title="Remove">✕</button>
            </div>
        </div>
    `);
}
```

---

## Integration Points

### With CharacterSheetState

```javascript
// Spell slots
this._state.getSpellSlotsMax(level);
this._state.getSpellSlotsCurrent(level);
this._state.setSpellSlotsCurrent(level, current);

// Pact slots
this._state.getPactSlotLevel();
this._state.getPactSlotsMax();
this._state.getPactSlotsCurrent();

// Known/prepared spells
this._state.getKnownSpells();
this._state.addKnownSpell(spell);
this._state.removeKnownSpell(spellId);
this._state.toggleSpellPrepared(spellId);

// Concentration
this._state.getConcentration();
this._state.setConcentration(info);
this._state.breakConcentration();
```

### With Combat Module

```javascript
// Combat tab shows quick-cast for combat spells
this._page._combat.renderCombatSpells();

// Concentration tracking in combat
this._page._combat.renderCombatStates();
```

---

## Apply Buff Modal (Non-Caster Buff Tracking)

The **"Apply Buff"** button in the Active States section (charactersheet.js ~L6411) opens a modal that lets non-casters — or anyone tracking buffs cast on them by the party — apply a buff spell directly, without going through the casting flow.

### Why it exists

A Barbarian whose Cleric just cast Bless still needs the +1d4 to attacks/saves tracked. Before this modal, the only way was for the caster to cast it via the character sheet, which doesn't work cross-character.

### Helper module — `charactersheet-buffpicker-helpers.js`

Pure helpers, no DOM. Categorise buffs into `defense / offense / healing / movement / utility`, render effect chips, format durations, detect already-active buffs. See [Components Reference → Apply Buff Modal](./03-components-reference.md#apply-buff-modal) for the full export list.

### Pipeline

1. Spell registry is parsed via `_parseBuffs` — **same source** the regular casting flow uses, so an applied buff is mechanically identical to a cast buff.
2. The modal groups buffs by category and renders chips for each effect.
3. Selecting a buff routes through `_applyBuffEffects()` in `charactersheet-spells.js` (~L4318), which:
   - Prefers `registryEffects` when available (more reliable)
   - Falls back to parsed `buffs` array entries
   - Respects the standard concentration cascade (taking a new concentration buff drops the previous one)
   - Skips buffs that are already active (badge "Currently active" shown in the picker)

### Buff effect → state effect mapping

The parser-to-effect mapping in `charactersheet-spells.js` (`_applyBuffEffects`, ~L4444) handles: `rollBonus`, `rollPenalty`, `extraDamage`, `resistance`, `advantage`, `formula` (set AC), `minimum` (min AC), `multiplier`/`bonus` for speed, plus generic `bonus` fallback.

### Buff dice on d20 rolls (`rollBonus` / `rollPenalty`)

`rollBonus` / `rollPenalty` effects carry a **die** (e.g. Bless `1d4`, Gift of Alacrity `1d8`), not a flat number, so they can't be folded into the canonical stat. They are surfaced generically by `CharacterSheetState.getRollBonusDiceFromStates(rollType)`, which returns `[{dice, sign, source}]` using the same hierarchical target matching as `hasAdvantageFromStates` (`initiative`, `attack[:melee:str]`, `save[:dex]`, `check[:str]`).

Every d20 roll handler (`_rollAbilityCheck`, `_rollSavingThrow`, `_rollSkillCheck`, `_rollAttack`, `_rollInitiative` in both `charactersheet.js` and `charactersheet-combat.js`) calls the page helper `_rollStateDiceBonuses(rollType)`, which rolls each die and folds the result into the roll total plus a breakdown line (e.g. `+ 6 [1d8 Gift of Alacrity]`). The initiative stat breakdown popover (`getInitiativeBreakdown().diceBonuses` → `_renderStatBreakdown`) shows the die as a `+1d8` chip while leaving the canonical/effective numbers unchanged. A generic `check`/`save`/`attack` target matches any specific roll of that family; an `initiative` target matches only the initiative roll.

---

*Previous: [Combat System](./06-combat-system.md) | Next: [Toggle Abilities](./08-toggle-abilities.md)*
