# Subsystem Details

Detailed reference for combat, active states, spells, items, NPC export, rest, and custom abilities.

## Contents
- Active States / Toggle Abilities (ACTIVE_STATE_TYPES, storage, mutual exclusivity, bonus aggregation, concentration cascade, Steady Aim)
- Combat System (attack bonus, sneak attack, action economy, weapon mastery, critical hit range scoping, turn-start effect resolver, death save roll mode)
- Spell Data Format (known/prepared, innate, spell slots)
- Inventory Item Format (items, item bonuses, weapon bonus fields, item materials)
- NPC Exporter (convertStateToMonster, CR estimation, custom source)
- Rest Mechanics (short rest, long rest, item charges)
- Combat Action Effects Pipeline (parsing, classification, effect schema, modals, subclass grants)
- Custom Abilities (data structure, effect routing, reapply on load)
- Gemstone Empowerment (host-scoped effects, resources, riders, Chalice storage)
- Generated Feature Items and EFA Replicate Magic Item
- EFA Tinker's Magic and Magic Item Tinker
- Stable-Key Per-Turn Receipts
- Committed Feature Uses and EFA Flash of Genius
- RHW Reanimator R2a State and Ownership
- Fixed Proficiency with Fallback Transactions
- Feature-Companion Acquisition and Setup
- Actor-Backed Companion Snapshots
- EFA Steel Defender Lifecycle Surfaces
- Feat Ability Alternatives and Owned Receipts

## Feat Ability Alternatives and Owned Receipts

Use ClassUtils `getFeatAbilityOptions`, `resolveFeatAbilityChoice`, and
`renderFeatAbilityChoices` for authored feat ability choices. The XPHB ASI
feat's entries are exclusive alternatives: scalar `choices.ability: "str"`
remains a +2 legacy pick; a new split pick is
`{ability: {str: 1, dex: 1}, abilityOption: 1}`. The allocation map is the
existing ordinary ASI representation, not another state store. Resolver and
picker enforce the same distinct count, amount, allowlist, and per-entry cap;
mode changes clear the old selection.

Each repeatable feat keeps its own ID, source decision key, and exact
`appliedEffects.abilityDeltas`. Progression `getFeatAbilityDecisionEffects`
projects its nested receipt from those actual deltas, including zero at a
cap. Historical scores and Respec reversal must never substitute authored
amounts for an exact modern receipt or reverse a sibling acquisition.
LevelUp and QuickBuild history must omit abandoned ordinary ASI allocations
in feat-only mode; retain them only for an actual ASI or ASI-and-feat grant.
Respec can stage an entirely unpicked parent with a required unresolved
child, but rejects provided invalid allocations and blocks Apply until
choices are complete. `CharacterSheetFeatAbilityChoices.test.js` covers
split grants, replay/reload, capped receipts, historical scores, both feat
decision paths, nested editing, candidate isolation, and Apply/Undo.

## Gemstone Empowerment

TGTT's 39 empowered gemstones are defined by `GEMSTONE_EFFECT_REGISTRY` in
`charactersheet-upgrades.js`. `CharacterSheetState.getGemstoneEffects()` is the
canonical runtime channel. It annotates each descriptor with `hostItemId`,
`gemInstanceId`, runtime state, and the exact host item, and applies TGTT,
equipped, and attunement gates. Consumers must query this channel rather than
adding new gemstone-name switches.

Gem-owned state lives in `_gemstoneData.runtime` while loose and in the same
gem object while socketed. Socketing and unsocketing move the stable
`gemInstanceId`, resources, choices, and stored spells together; host charges
and host `storedSpells` are never used for gemstone mechanics. Synthetic
resource IDs have the shape `gem:<gemInstanceId>:<key>` and
`setResourceCurrent()` routes them back to the gem.

Conditional damage dice use
`getGemstoneDamageRidersForAttack(attack, targetContext)`. It requires the exact
`attack.sourceItem.id` and feeds Combat's rider-parts pipeline, never the
standing flat-damage line. Chalice storage uses
`getGemstoneSpellStorage`/`storeGemstoneSpell`/`castGemstoneStoredSpell`/
`removeGemstoneStoredSpell`; its two-level capacity is gem-scoped and persists
across unsocket/resocket.

## Generated Feature Items and EFA Replicate Magic Item

Generated items remain ordinary inventory rows with exact versioned provenance;
there is no feature-specific parallel inventory. Use the existing public
surface:

```javascript
state.createGeneratedFeatureItem({
    item,
    owner,       // exact featureUid/classUid/subclassUid/featureSource
    metadata,
    catalog,     // exact plan selection + resolved catalog item
    creation,    // stable order/receipt/event/batch
    lifecycle,   // versioned state/callback metadata
    extensions,
    equipped,
    attuned,
});
state.classifyGeneratedFeatureItem(itemOrWrapper);
state.getGeneratedFeatureItemRows(owner);
state.removeGeneratedFeatureItemsByOwner(owner);
state.getGeneratedFeatureItemManagementRows();
state.reconcileGeneratedFeatureItemDeathTransition({reason?});
state.advanceGeneratedFeatureItemLifecycleDays(days);
```

Generated lifecycles consume the shared persisted game-time contract:

```javascript
state.getGameTimeMinutes();
state.advanceGameTimeMinutes(positiveWholeMinutes, {reason, identity?});
state.advanceTime(hours); // compatibility wrapper; hours must resolve to whole minutes
state.advanceRestTime("short" | "long", {identity?});
```

`gameTime: {version: 1, minute, lastLongRestMinute}` is character state, not
wall-clock time. The only normal mutation boundary is
`advanceGameTimeMinutes`; it validates the entire request before mutation and
returns one receipt with `priorMinute`, `newMinute`, `deltaMinutes`, `reason`,
`identity`, and `receiptId`. Lifecycle updates/removals are part of that same
transaction. A teardown failure restores the state snapshot and returns a
failure receipt rather than a success-shaped result. Public time APIs accept
only non-array object option bags; malformed bags return
`invalid-game-time-options` or `invalid-rest-time-options` without mutation.
Exact EFA Steel Defender due-times participate in this same transaction:
known-time dead defenders expire at death minute +61, while a pending revival
completes at its recorded due minute before dead-state expiry is considered.
There is no companion wall clock, timer pass, or subclass-owned time state.

Every generated row is custom, quantity 1, and has a unique wrapper id and
`_generatedItemId`, so it never stacks with ordinary or generated rows.
`replaceItem`, save/export/import, containers, notes, favorites, equipment,
attunement, charges, item effects, attacks, and item powers continue to use
normal inventory behavior. Removal goes through `removeItem`; deleting a
generated container therefore spills its surviving contents normally.

The persisted `_generatedItemProvenance` shape is:

```javascript
{
    version: 1,
    owner: {featureUid, classUid, subclassUid, featureSource},
    metadata: {sourceFeatureUid?, temporary?, ...},
    catalog: {
        plan: {slotId, acquisitionLevel?, lineage?, selection},
        resolvedItem: {itemUid, name, source, variantName?, baseItem?, category?},
    } | null,
    creation: {order, receiptId, event, batchId},
    lifecycle: {
        version: 1,
        state: "active" | "unresolved",
        // Backward-compatible mirrors of the death record below.
        deathExpiryDaysRemaining: null | number,
        deathExpiryAssignedReceiptId: null | string,
        expiryRecords: [{
            version: 1,
            policyId: "expire-after-1d4-days",
            trigger: "death",
            assignedReceiptId,
            roll: {formula: "1d4", result: number | null},
            assignedMinute: number,
            expiryMinute: number,
            minutesRemaining: number,
            daysRemaining: number | null,
            repairRequired?,
            repairReason?,
        }],
        callbacks: {},
        metadata: {},
    },
    extensions: [],
}
```

Load migration only upgrades rows that already carry valid exact generated
ownership. It assigns missing creation/lifecycle defaults idempotently and
never claims name-only legacy items. Unsupported provenance/lifecycle
versions, duplicate generated ids, malformed owners, legacy owners without an
exact `featureSource` (including six-part subclass feature UIDs), and missing/ambiguous
catalog identities stay in inventory and surface through
`getGeneratedFeatureItemManagementRows()` plus the inventory's **Repair
required** badge.

Death transition state is persisted once per character:

```javascript
generatedFeatureItemLifecycle: {
    version: 1,
    deathTransition: {
        version: 1,
        isFinalizedDead,
        receiptId,
    },
}
```

Only authoritative mutations reconcile that marker. Passive `isDead()`,
`getHp()`, rendering, serialization, and management getters remain pure. A
raw pending zero-HP intervention defers finalization until
`clearPendingZeroHpIntervention()` resolves success, failure, or decline.
An intervention with edition-sensitive source text may provide `featureMatch`
to require an exact stored feature and owning class in addition to `calcFlag`.
Relentless Rage uses this gate for PHB, XPHB, and TGTT's XPHB feature reference;
its persisted attempt count determines the next save DC and is reset by both
rest entry points. A failed or declined intervention at 0 HP ends states whose
rules end on incapacitation; a successful intervention retains them.
Every valid generated row whose lifecycle registers
`onDeath: "expire-after-1d4-days"` receives one persisted roll for that
finalized death receipt only when its exact owner, including `featureSource`,
matches `EFA_REPLICATE_MAGIC_ITEM_OWNER`. Reconciliation, save/load, revival,
and passive reads never reroll or reset a record; valid Replicate rows created
while the owner remains dead use the same generic creation callback. Pending
zero-HP intervention prompts are transient and are not exported or restored;
only a currently actionable live prompt defers reconciliation. Legacy valid
death-expiry mirrors migrate into one canonical expiry record without rerolling.
Legacy `daysRemaining` is anchored once at the loaded shared clock minute as an
absolute `expiryMinute`; subsequent loads preserve that due minute. The
whole-day display mirror is always `ceil(minutesRemaining / 1440)`, while exact
expiry/removal uses the absolute minute. This migration runs only after valid
generated classification and an exact Replicate owner match (including
`featureSource`); the expiry-minute migration does not normalize or update
foreign or malformed lifecycle records.
The public `serialize()`/`CharacterSheetState.deserialize()` round trip delegates
to the same `toJson()`/`loadFromJson()` path, so it cannot bypass cleanup,
migration, or authoritative death reconciliation.

Zero-HP interventions may declare a generic `selectionCost` of type
`inventoryRows`. The descriptor owns exact generated-item provenance, allowed
rarities, active/unexpired lifecycle gates, minimum count, copy, and consume
policy; the damage UI only renders that contract and contains no
Artificer-specific branch. Selection options are advisory. The state
re-resolves them at commit and rejects empty, foreign, copied/ambiguous, stale,
inactive, expired, wrong-rarity, or missing rows. Removal is one transaction:
snapshot, ordinary `removeItem()` teardown, verify every row is gone, and full
rollback on any failure. Success sets the descriptor-derived HP, resets death
saves/massive-death state, and clears the pending trigger while alive; decline
or invalid commit clears it while dead so the existing Replicate expiry
finalization still runs. Pending prompts remain runtime-only.

Lifecycle days advance only through
`advanceGeneratedFeatureItemLifecycleDays(positiveWholeDays)`. It is a
compatibility wrapper over
`advanceGameTimeMinutes(positiveWholeDays * 1440, ...)`, so it advances the
same clock rather than maintaining a parallel counter. The minute transaction
validates before mutation, updates registered pending records, and removes due
exact-owner Replicate rows through ordinary `removeItem` teardown.
Foreign generated-item owners are ignored even if malformed data copies the
same callback IDs. A long rest is not a lifecycle-day shortcut and never calls
this API; committed rests instead consume the current
`getRestRequirements()` duration (short 60, long 480 minutes) through
`advanceRestTime`. The dormant Warder's Duty `longRestHours` calculation is not
yet consumed by the rest-duration API. The Inventory tab's **Generated
Items** manager shows exact ownership, plan/resolved item, creation order,
roll/days, and repair state; **Advance Day** requires confirmation and reports
the result through an ARIA live region.

EFA Replicate Magic Item uses exact owner
`Replicate Magic Item|Artificer|EFA|2` / `Artificer|EFA`, with required,
independent `featureSource: "EFA"` included in the owner key. Its production APIs
are:

```javascript
state.getEfaReplicateMagicItemProductionOptions();
state.commitEfaReplicateMagicItemsAtLongRest({selections, extensions?});
state.getEfaReplicateMagicItemLifecycleDescriptors({extensions?});
state.getGeneratedFeatureItemCapacitySnapshot({owner, rows?, descriptors});
state.commitGeneratedFeatureItemPlanLineage({owner, removedPlan, slotId?});
state.reconcileEfaReplicateMagicItems({reason?});
```

Direct plans resolve one exact source-qualified catalog entity. A fixed generic
variant such as `+1 Weapon|XDMG` resolves the enhanced specific variants whose
`_variantName` and variant source match; the player must choose one exact
specific item. Missing or ambiguous resolution fails before inventory
mutation.

Long-rest production is optional and atomic. It requires equipped
`Tinker's Tools|XPHB`, accepts at most the EFA simultaneous-created-item
maximum, and requires a different known plan for every item in the batch. A
blank/cancelled or unresolved production request does not mutate inventory;
the surrounding long rest still commits. When the cap would be exceeded, the
oldest exact-owner rows are evicted by persisted creation order. Immediate
self-attunement is optional: requirement/cap failure is reported but does not
cancel a valid creation. Slot-exempt items use the shared attunement policy and
never consume the ordinary cap.

Capacity extensions use the same structured descriptor path as the base cap.
Overlapping constrained descriptors are assigned with maximum matching, so
capacity is independent of descriptor registration order.
Descriptors declare exact allowed owners, allowed item kinds, optional
category/generated predicates, lifecycle callback metadata, and extension
metadata. This is the reusable seam for subclass and feature consumers.

EFA Armorer Armor Replication is the first registered subclass consumer. Exact
`Artificer|EFA` + `Armorer|EFA` at level 9 contributes one descriptor owned by
`Improved Armorer|Artificer|EFA|Armorer|EFA|9|EFA`. The descriptor adds one
capacity slot which matches only canonical `armor` or `shield` item kinds. The
base cap remains unchanged; a fourth non-Armor replica therefore fails capacity
matching instead of consuming an unconstrained `+1`. Descriptor derivation is
read-only from the exact class/subclass identity, so downgrade, Respec, source
loss, save/load, and reconciliation need no persisted Armorer ledger.
Experimental Elixir and Reanimator consumers are not registered by the base
Replicate implementation.

EFA Armorer Improved Arsenal uses the ordinary generated-weapon effective-bonus
path rather than mutating the generated item. At exact EFA Armorer level 9+,
`getEffectiveItemBonuses(itemId)` adds +1 attack and +1 damage only when the
row's permanent `_efaArmorerWeaponId` matches the active model of the currently
worn, bound Arcane Armor. `_resolveGeneratedFeatureItemAttack()` consumes those
folded totals through `getEffectiveWeaponDamage()`, then composes any
player-authored `customAttackBonus`/`customDamageBonus`. Dormant model rows,
same-named user items, doffed/unbound armor, death, unresolved models,
downgrades, Respec/source loss, and TCE/mixed-source Armorers receive no bonus.
No `bonusWeapon` value or separate persisted ledger is written, so model
switches and save/load preserve wrapper IDs and customization.

Committed M2 plan replacement calls the generic plan-lineage hook; class/source
loss reconciles only the exact EFA owner. Equipped live Replicate-generated
Wands and Weapons are additional legal focuses for exact `Artificer|EFA`
casting. Spell-cast focus references preserve wrapper id, catalog item UID,
generated id, exact owner, and creation receipt.

**Operate-mode interaction brief.** The audience is a player finishing a long
rest under table-time pressure. Recovery remains the primary hierarchy;
Replicate production is a later optional fieldset showing current/capacity,
up to the exact cap of labelled native selects, optional attunement, and a live
status message. Blank rows mean "skip." Duplicate plans, unavailable catalog
rows, and missing specific variants explain that the rest will still finish
while production remains non-mutating. The controls use keyboard-native
selects/checkboxes, fieldset/legend grouping, explicit labels, an `aria-live`
status, existing Rest modal styling, and a single-column mobile layout.
Anti-goals are a nested modal, forced creation, Replicate-only inventory,
long-rest expiry, or subclass-specific mechanics.

Base Replicate rows deliberately do not expire on long rest. Death countdown
assignment and explicit lifecycle-day advancement are reserved for the
follow-up milestone; passive death/HP reads must remain mutation-free, and a
pending zero-HP intervention must defer any future death finalization until
the intervention is cleared.

## EFA Spell-Storing Item

Exact `Artificer|EFA` level 11+ characters can commit one Spell-Storing Item
choice at the end of a long rest. The selection is optional: a blank,
incomplete, cancelled, or unresolved selection leaves the existing storage
unchanged while the rest still completes. Host choices are live held Simple or
Martial weapons plus rows accepted by the existing EFA focus resolver,
including active Replicate-generated Wands and Weapons. Spell choices are
exact source-qualified EFA Artificer level 1-3 spells with an Action casting
time and no consumed Material component; preparation is irrelevant.

Storage is a versioned `_spellStorage` descriptor on the exact host item
payload, not a parallel feature ledger:

```javascript
{
    version: 1,
    storageId,
    featureUid: "Spell-Storing Item|Artificer|EFA|11|EFA",
    ownerClassUid: "Artificer|EFA",
    host: {inventoryItemId, itemUid, generatedFeatureItem?},
    spell: {uid, name, source, level, data},
    casting: {
        owner: {characterId, name, classUid: "Artificer|EFA"},
        ability: "int",
        abilityMod,
        proficiencyBonus,
        saveDc,
        attackBonus,
    },
    usesMax,
    usesCurrent,
    createdAt,
    repair: {status: "active" | "stale" | "expired", reasons, lastCheckedReason},
}
```

Use `getEfaSpellStoringItemOptions()`,
`commitEfaSpellStoringItemAtLongRest()`,
`reconcileEfaSpellStoringItem()`, `prepareEfaSpellStoringItemUse()`,
`reserveEfaSpellStoringItemUse()`,
`releaseEfaSpellStoringItemUseReservation()`, and
`commitEfaSpellStoringItemUse()`. The runtime-only reservation serializes the
exact storage/host/holder while target/effect resolution is pending, while all
holders' active reservations count against the shared remaining-use capacity.
The exact holder remains separate for per-turn receipts and effect ownership.
Reservations are released on cancellation or failure; the persisted use and
turn receipt still commit only after the effect succeeds. Reuse replaces prior
storage and prunes only its exact current-turn receipts. Host removal, host
identity replacement, or loss of exact EFA level/source ownership cleans
storage. Generated hosts must still resolve their full accepted focus
reference: generated id, exact owner, catalog item, and creation receipt.
Missing catalogs, unsupported versions, malformed owner/casting identities,
and generated identity mismatch remain visible as stale repair states and are
never guessed.

The stored effect is projected as a generic `kind: "storedSpell"` item power.
`CharacterSheetSpells.pUseEfaSpellStoringItem()` resolves the normal core spell
effect with the snapshotted Artificer modifier/DC/attack, but does not publish
a committed-class-cast receipt, run the focus gate, consume slots/components,
end cast-sensitive states, or apply/consume caster-only damage and on-cast
riders. The item use and turn receipt commit only after the effect succeeds;
cancellation spends nothing, and a resource commit failure rolls back that
exact receipt.

In combat, the accepted stable-key turn ledger gates the exact
storage/host/holder identity until that holder's next turn. Out of combat no
turn receipt is created. The Inventory prompt requires an explicit acting
holder; external holder identities own both their receipt and concentration,
so replacing one holder's concentration does not clear another holder's entry
or effects. Concentration-created states, companions, and temporary attacks can
persist `effectOwnerId`/`effectHolderUid`; teardown matches the removed
concentration entry's exact owner before falling back to legacy spell-name
matching. Self-only effects used by an external holder are reported as an
explicit external resolution and never mutate the Artificer's HP, conditions,
or active states.

**Operate-mode interaction brief.** Long Rest adds one optional fieldset with
labelled native host/spell selects and an `aria-live` status. Inventory,
Combat, and Play Mode reuse the item-power surfaces and show host, spell, uses,
DC/attack, repair/depleted state, and the disabled reason. The holder picker is
keyboard-native and requires a stable external name/ID instead of silently
assigning the Artificer. Existing single-column modal flow remains mobile-safe.

## EFA Tinker's Magic and Magic Item Tinker

The bounded base-Artificer M4 surface is owned by exact `Artificer|EFA` level
gates: Tinker's Magic at level 1 and Magic Item Tinker at level 6. Mending
remains part of normal spell progression. Feature calculations expose
`hasTinkersMagic`, `tinkersMagicUses`, and `hasMagicItemTinker`; Tinker's Magic
uses are the Intelligence modifier, minimum 1.

All four operations use one preview/commit transaction surface:

```javascript
state.getEfaArtificerTinkerOptions();
state.previewEfaArtificerTinkerTransaction(request);
state.commitEfaArtificerTinkerTransaction(request);
state.reconcileEfaArtificerTinker({reason?});
state.applyEfaArtificerTinkerLongRestTransition();
```

Requests are versioned, source-qualified, and contain only stable state
identities:

```javascript
{version: 1, operation: "tinkersMagic", itemUid}
{version: 1, operation: "charge", itemId, slotLevel, slotPool: "ordinary" | "pact"}
{version: 1, operation: "drain", itemId}
{version: 1, operation: "transmute", itemId, targetPlanSlotId, resolvedItemUid}
```

Preview is pure. Commit snapshots the complete character state, consumes an
Action or Bonus Action only while combat is active, performs the normal item
and spell-slot mutations, and restores the snapshot plus item effects on any
failure. Cancellation, stale identity, catalog resolution failure, unavailable
action economy, capacity failure, attunement failure, and item-creation failure
therefore spend nothing. Out-of-combat use never leaves a persistent Action or
Bonus Action lock.

Tinker's Magic resolves only the exact published 31-item `XPHB` list and
requires an equipped exact `Tinker's Tools|XPHB` row accepted by the existing
spell-focus/proficiency pipeline. Every creation uses
`createGeneratedFeatureItem` with exact owner
`Tinker's Magic|Artificer|EFA|1` / `Artificer|EFA` /
`featureSource: "EFA"`. Rows remain distinct, use normal inventory teardown,
and carry lifecycle callbacks `onLongRest: "remove"` and
`onOwnerRemoved: "remove"`.

Magic Item Tinker accepts only active generated rows whose owner exactly
matches base EFA Replicate Magic Item:

- **Charge** spends one available ordinary or Pact Magic slot of level 1 or
  higher and restores exactly the paid slot level, clamped to the item's
  maximum. The selected pool is explicit when both pools exist at the same
  level, and commit dispatches through `useSpellSlot()` or `usePactSlot()`. It
  never calls the item's random `rechargeItemCharges` path.
- **Drain** destroys the item through `removeItem`; Common creates one
  temporary level-1 slot, while Uncommon or Rare creates one temporary level-2
  slot. Other rarities fail before mutation. The slot uses the normal named
  modifier path with exact source feature
  `Magic Item Tinker|Artificer|EFA|6|EFA`, decision key
  `efa-magic-item-tinker:drain`, and `sourceType:
  "classFeatureTransaction"` so ordinary class-effect rebuilds do not delete a
  valid committed transaction.
- **Transmute** replaces the target with a different resolved item from another
  currently known Replicate plan. It preserves exact owner, plan metadata,
  creation order/receipt/batch, lifecycle, extensions, equipment, and valid
  attunement while assigning fresh inventory/generated-item identities. Same
  plan and same resolved item are rejected. Attunement preflight projects
  slot-exempt and slot-consuming items separately; commit creates the
  replacement unattuned, then uses normal `attune()` after teardown so any
  attunement failure rolls back the complete transaction.

Persisted state is additive and defaults safely for older saves:

```javascript
efaArtificerTinker: {
    version: 1,
    tinkersMagicUsesSpent: 0,
    drainUsed: false,
    transmuteUsed: false,
    drainSlotLevel: null, // 1 | 2 | null
    drainSlotAvailable: false,
}
```

Load normalization clamps use counts, booleans, Drain slot level, and the
temporary-slot availability marker.
Reconciliation removes Tinker's rows only on exact EFA class/source loss,
removes forged, duplicate, disabled, mismatched, or under-level Drain
modifiers, rebases stale persisted slot totals even when the modifier is
missing, and never claims other generated owners or modifiers. The availability
marker is consumed by canonical ordinary-slot decrements: cleanup subtracts the
temporary current slot only while it is still available, preserving both the
unspent `2/4 -> 3/5 -> 2/4` case and the already-spent `4/5 -> 4/4` case.
`setSpellSlots()`, `setSpellSlotCurrent()`, and `useSpellSlot()` share the same
current-slot mutation path, but genuine spends must explicitly set
`isExpenditure: true` (or call `useSpellSlot()`). Spells-tab/Play Mode casts,
manual pips, feature-use conversions, slot-to-Stamina, and
slot-to-sorcery-points use that mode. Recalculation, maximum clamping,
rest/recovery, refunds, progression, Drain cleanup, and slot creation
explicitly use the non-consuming mode, so they neither spend nor re-arm the
marker. Mutations at other slot levels leave it intact. Genuine expenditures
return an ephemeral ordinary-slot receipt; the Spells-tab cast flow uses that
receipt to restore both current and `drainSlotAvailable` after target
cancellation or a thrown result failure. The receipt pins the slot maximum,
per-level mutation revision, and exact Drain modifier IDs. Source/level cleanup
or any later same-level mutation therefore invalidates it, and a rejected
receipt never falls back to incrementing the live slot. Only the matching
receipt can re-arm the marker, so ordinary recovery/refund calls remain non-consuming. Derived
maximum recalculation separately preserves `max(0, current - oldMax)` temporary
availability (for example a Font of Magic-created slot), preventing Drain
addition or cleanup from clamping an unrelated above-max slot away.
`applyEfaArtificerTinkerLongRestTransition()` is idempotent and is called by
both `state.onLongRest()` and the active Finish Long Rest controller after its
undo snapshot. A committed long rest therefore removes all exact-owner
Tinker's rows, refills its use pool, removes the Drain slot, and resets
Drain/Transmute use state through either entry point.

Use `getEfaArtificerTinkerStatus()` for render-only availability (tools,
remaining uses, charge slots and replicas). Share it and `getItemPowers()`
only within a synchronous Inventory render, never across actions or loads.
The full `getEfaArtificerTinkerOptions()` resolves the published catalog for
item creation and preview; do not run it once per row.

**Operate-mode interaction brief.** Players need quick, exact table-time
operations rather than a second inventory manager. Inventory exposes one
level-gated Tinker's Magic toolbar action and compact Charge/Drain/Transmute
buttons only on exact live Replicate rows; Combat Actions mirrors the same four
operations. Both surfaces delegate to one protected modal and the same state
transactions. Charge labels ordinary and Pact Magic pools separately, and
Inventory/Combat enablement derives from the canonical `chargeSlots` options
rather than scanning only ordinary slots. Native labelled selects, explicit
disabled reasons, confirmation copy,
`role="status"`/`aria-live="polite"` feedback, focus restoration, Escape, and
an auto-fit single-column layout preserve keyboard and mobile use.
Anti-goals are subclass mechanics, Spell-Storing Item, levels 10/14/18/20,
random recharge, a parallel item ledger, or broad state refactors.

### Transient generated items at the NPC export boundary

NPC export must classify source-owned transient inventory before applying
ordinary equipment rules. The reusable EFA Experimental Elixir boundary is:

```javascript
CharacterSheetNpcExporter.classifyInventoryItemForNpcExport(state, itemOrWrapper);
CharacterSheetNpcExporter.getInventoryItemsForNpcExport(state, {warnings});
```

Both supported exact-owner vials and stale repair-required EFA Elixir
provenance are excluded. The same filtered inventory feeds Special Equipment,
Consumables, magic-item use blocks, and companion item bundling. Item-granted
spells are filtered only by an excluded row's exact inventory ID; name-only
spell ownership remains ambiguous and is preserved.

When companion export receives a warnings array, stale rows emit one
repository-standard validation warning rather than silently becoming
permanent gear. Ordinary same-name custom items, wrong-source compatibility
items, and unrelated generated feature items remain eligible under their
existing exporter rules.

## Stable-Key Per-Turn Receipts

Once-per-turn mechanics that need to work across multiple routes use the
serialized `turnReceipts` ledger on `CharacterSheetState`. Its `turnId` is an
opaque sequence advanced by an explicit receipt boundary; it is not a combat
round, timestamp, or UI-local flag:

```javascript
turnReceipts: {
    version: 1,
    turnId: 12, // opaque sequence; never a combat round
    receipts: {
        "<caller key>": {
            receiptVersion: 1,
            receiptId,
            key,
            ownerUid,
            sourceUid,
            actionUid,
            turnId: 12,
            metadata: {},
        },
    },
}
```

Callers supply exact stable identities. Entity UIDs must include their source;
do not key on a display label, DOM id, or `combatRound`. Public APIs are:

```javascript
state.queryTurnReceipt(key, {trackOnlyInCombat?});
state.commitTurnReceipt(
    {key, ownerUid, sourceUid, actionUid, metadata?},
    {trackOnlyInCombat?},
);
state.rollbackTurnReceipt(receipt);
state.pruneTurnReceipts({ownerUid, sourceUid, actionUid?});
state.advanceTurnReceiptBoundary();
state.resetTurnEconomy();
```

`commitTurnReceipt` returns `{ok, committed, duplicate, reason, key, turnId,
receipt}`. A duplicate returns the original receipt with
`reason: "alreadyUsed"` and does not mutate it. `rollbackTurnReceipt` accepts
the exact committed receipt: receipt id, key, owner, source, action, and turn id
must all match. A mismatch is explicit (`reason: "receiptMismatch"`) and leaves
the live receipt in place. This makes the retry rule deterministic: retry is
legal only after the matching rollback, exact owner/source prune, or
`resetTurnEconomy()`.

Brutal Strike uses an exact `Brutal Strike|Barbarian|XPHB|9` feature source
and the actual Barbarian class source in its receipt key. Commit on the
eligible *attack roll*, even if the player later confirms a miss; only roll
the weapon-typed 1d10/2d10 and offer on-hit effects after hit confirmation.
The pending bonus is bound to the attack ID, roll ID, character data object,
and turn ID and stays transient, so a fresh attack or a load cannot attach an
old bonus to another roll. Reckless exposure is a separate active state that
persists across other creatures' turns but expires on `resetTurnEconomy()`.
The receipt also gates uses outside combat; Play Mode's visible **Reset turn**
calls the same boundary and saves it without requiring start/stop combat. An
invalid Brutal button click must not roll or activate Reckless. Forceful computes half the
current `getWalkSpeed()` (rounded down) and displays it for manual movement.
Enemy-target effects are manual result text, not persisted target effects.

`pruneTurnReceipts` requires both `ownerUid` and `sourceUid`; broad owner-only
or source-only teardown is rejected. This prevents removing an unrelated
same-named feature, companion, item, or class implementation. Consumers that
commit before a later mutation must verify that mutation. On failure, return an
explicit failed result containing the matching `rollbackTurnReceipt` outcome;
never return success or silently leave a receipt committed.

With `trackOnlyInCombat: true`, an out-of-combat commit succeeds without writing
a receipt (`tracked: false`, `receipt: null`), and its matching query remains
unused. This is the policy for mechanics whose out-of-combat turn boundaries
cannot be represented durably.

`advanceTurnReceiptBoundary()` advances only the turn identity and clears
receipts. Use it for another creature's distinct turn in the same combat round;
it deliberately preserves the character's Action, Bonus Action, Reaction, and
movement usage. `resetTurnEconomy()` delegates to that boundary and additionally
resets the shared action and movement ledgers. `startCombat()`, `advanceRound()`,
`endCombat()`, rests, and Play Mode's **Reset turn** continue to use the full
reset.

Default receipts still work identically outside combat: a committed use remains
blocked until an explicit boundary or reset. Combat's `_resetTurnActionUsage()`
resets only module-local caches after these state lifecycle calls; lazy local
initialization must never restore state action slots or advance/clear the
receipt ledger.

Current consumers are:

- Authored weapon `damageRiders[]` with `conditions.oncePerTurn`, keyed by
  `item:<wrapper ID>:rider:<line ID>`. Combat checks the key before rolling,
  commits only for lines included in a successful damage result, and rolls back
  exact receipts if result display fails. These uses are combat-only; copies of
  one catalog weapon have separate wrapper-scoped keys.
- Cruel's triggered die pool, keyed by the exact
  `Cruel|TalDoreiCampaignSettingReborn` feat and stable `cruelty-die` effect id.
- Deferred spell-damage riders such as Summer's Defiant Blood, keyed by exact
  class and subclass sources. Consuming or clearing the armed rider does not
  release its receipt.
- EFA Cartographer Guided Precision, which shares one receipt across its
  Cartographer-spell and attack routes:
  - key/source: `Guided Precision|Artificer|EFA|Cartographer|EFA|5|EFA`
  - owner: `Cartographer|Artificer|EFA|EFA`
  - action: `guided-precision:damage-rider`

Guided Precision's shared receipt preserves the authored “once per turn”
ceiling while allowing a qualifying reaction on another creature's turn in the
same round. Guided Precision receipts are combat-only: out-of-combat uses do not
persist or block later casts, including after save/load. Save/load within combat
preserves the current turn and receipt. Removing the exact EFA Cartographer
source prunes the receipt.
- Registry-backed feature companions, with separate
  `Companion Action|<source-qualified companion UID>|<stable companion ID>` and
  matching Reaction receipts. The stable ID lets teardown use exact
  owner/source/action pruning without refunding a sibling; the defender
  reaction never consumes the summoner's Reaction.
- EFA Battle Smith Arcane Jolt, with one exact subclass/feature key shared by
  summoner magic-weapon hits and committed EFA Steel Defender Rend hits.
  `combatRound` is never consulted, so switching trigger source cannot bypass
  the once-per-turn gate.
- EFA Arcane Firearm's once-per-committed-cast `1d8`, keyed by the exact
  `Artillerist|Artificer|EFA|EFA` owner, source-qualified Arcane Firearm feature
  UID, stable damage action UID, and committed cast receipt ID. The receipt
  commits only after that cast used the live carved wrapper and produced a
  damage roll. Save failure rolls back that exact receipt; binding
  removal/respec prunes only that scope.

Load migration is idempotent. A current-round legacy `resourceTurnUsage`
entry becomes a receipt only when it represented the live combat turn; stale
round values remain unused. `pendingSpellDamageBonusUsedKeys` and the pending
descriptor's `oncePerRoundKey` migrate to the exact deferred-rider receipt.
`deferredFlatDamageRiderTurnUsage` likewise migrates only when it represented
the current combat turn. All legacy fields are removed after migration, so
they never remain a second source of truth.

## EFA Battle Smith Arcane Jolt

The exact runtime identities are:

```javascript
classUid = "Artificer|EFA";
subclassUid = "Battle Smith|Artificer|EFA|EFA";
featureUid = "Arcane Jolt|Artificer|EFA|Battle Smith|EFA|9|EFA";
```

`_ensureEfaArcaneJoltResource()` maintains one exact resource with a Long Rest
recharge and `max(1, INT modifier)` uses. The resource persists `spentUses`
separately from the current maximum. Reconciliation therefore preserves three
spent uses when the maximum falls below three, then restores only the
unexpended uses if the maximum later rises. Load migration derives
`spentUses` once from a legacy exact pool's `max - current`; repeated reads,
load, level changes, and Respec do not refill it. Source loss removes only this
exact pool and prunes only its receipt. Same-label TCE, RHW, and unrelated
resources remain isolated.

The public runtime surface is:

```javascript
state.getEfaArcaneJoltStatus();
state.getEfaArcaneJoltTriggerStatus(trigger);
state.canOfferEfaArcaneJoltForAttack(attack);
await state.pUseEfaArcaneJolt({
    trigger,
    effect: "destructive" | "restorative",
    target,
    cancelled?,
    rolls: {effectDice},
    publishResult?,
});
```

The player trigger is
`{type: "summonerMagicWeaponHit", hitConfirmed: true, attack}`. The attack must
carry a live exact `sourceItem.id`; State resolves the inventory row and calls
the canonical magic-weapon classifier. The defender trigger is
`{type: "steelDefenderRend", operationResult}`. State revalidates the complete
M4 contract: `ok`, `committed`, exact owner/source/operation UIDs, confirmed
attack hit, damage result, and a live exact EFA defender. Callers must not
replace either check with name or damage-type inference.

A committed result has this shape:

```javascript
{
    ok: true,
    committed: true,
    effect,
    featureUid,
    classUid,
    subclassUid,
    trigger: {type, attackId?, sourceItemId?, companionId?, operationUid?, targetName?},
    resource: {id, cost: 1, before, after, max},
    turnReceipt,
    rolls: {effect: {dice, dieRoll, total, type}},
    target,
    damage: {target, amount, dice, type: "force", originatingHit} | null,
    hp: {type, before, after, max, requested, actual, manualApplication?} | null,
    rollback: null,
    error: null,
}
```

Cancellation and preflight failures return `committed: false` and spend
nothing. The transaction commits the shared receipt and resource together,
then applies modeled healing and optional publication. A late failure returns
`reason: "transactionRolledBack"` plus explicit `rollback.resource`,
`rollback.turnReceipt`, and `rollback.hp` results. Restorative range is measured
from the attack target, not the summoner. External creature/object targets are
manual; dead/vanished modeled companions are rejected without implementing
revival.

Both trigger sources use the same `CharacterSheetPage.pOfferEfaArcaneJolt()`
dialog. It begins focus on the triggering target field, uses the shared modal
focus trap/Escape handling, and receives both the original invoker and a
replacement-target getter because the triggering operation can re-render
before the dialog closes. Skip/Escape announce that nothing was spent; errors
remain in the open dialog, focus the assertive error region, and never return a
success-shaped result. The status is polite/atomic, the resolving state is
`aria-busy`, and the shared combat-target classes provide the existing
single-column, 44px mobile controls.

Long Rest uses the existing generic resource recovery path, resetting this
exact pool's `spentUses` to zero. It does not heal/revive registry-backed Steel
Defenders. Improved Defender changes only Arcane Jolt's `2d6` to `4d6` and
preserves EFA Deflect retaliation at `1d4 + INT` Force damage; EFA gains no AC
increase, while the separate TCE rules remain unchanged.

## Committed Feature Uses and EFA Flash of Genius

Source-qualified feature follow-ups use the runtime-only committed-use API on
`CharacterSheetState`:

```javascript
const unsubscribe = state.registerCommittedFeatureUseHook(
    "Flash of Genius|Artificer|EFA",
    async committedResult => { /* subclass follow-up */ },
    {hookId: "stable-consumer-id"},
);

const committedResult = await state.pCommitFeatureUse({
    featureUid,
    classUid,
    actionType,
    resourceId,
    resourceCost,
    context,
    result,
    onCoreCommitted,
});
```

Hooks are keyed by the exact source-qualified `featureUid`, not by subclass
names. They run only after the resource cost and any combat-tracked action have
committed. Action economy is validated and consumed only while the character is
in combat; out-of-combat uses spend the resource without persisting a Reaction
lock.

`onCoreCommitted` is the generic persistence boundary. When supplied, it is
awaited after the core action/resource mutation and committed result are built,
but before any follow-up hook runs. A boundary failure remains an explicit
committed in-memory result (`commitBoundaryFailed`) and skips follow-ups rather
than rolling back the core use. Controllers should save again after hooks only
when a successful hook returns `persistentStateChanged: true`.

Cancellation, invalid context, an unavailable action, or insufficient resource
returns `{ok: false, committed: false, reason}` and invokes no hook. A hook
failure does not roll back the valid core use; the return remains
`{ok: true, committed: true}` with `followUpFailed: true` and a failed entry in
`followUps`.

The committed result fields are:

```javascript
{
    ok,
    committed,
    featureUid,
    classUid,
    actionType,
    resourceId,
    resourceName,
    resourceCost,
    remainingUses,
    context,
    result,
    followUps: [{hookId, ok, value?, error?}],
    followUpFailed,
    commitBoundaryFailed?, // true only if onCoreCommitted failed
    commitBoundaryError?,
}
```

EFA Flash of Genius uses:

- class UID `Artificer|EFA`
- feature UID `Flash of Genius|Artificer|EFA`
- `pUseFlashOfGenius({rollType, isFailed, rollTotal, targetType, targetName,
  targetVisible, distanceFeet, cancelled, context, onCoreCommitted})`

The call accepts only failed `abilityCheck` or `savingThrow` contexts. A target
is either `self` or a named creature with explicit visibility and a finite
distance from 0 through 30 feet. A valid use spends
one Reaction and one canonical Flash resource use, then returns
`result: {bonus, originalTotal, adjustedTotal, target}`. The bonus and maximum
uses are the Intelligence modifier, minimum 1.

The canonical resource is `contextualOnly`, uses the `Reaction` action label,
recharges on a Long Rest, and mirrors the EFA Flash feature's `uses` object.
Direct Features/Combat activation returns the committed result; cancelling any
prompt returns the uncommitted `cancelled` result, so outer activation paths do
not spend or double-spend the Reaction.

Advanced Artifice adds `shortRestRecovery: 1`; Magical Guidance restores the
pool fully on a committed Short Rest when the level-20 EFA Artificer has at
least one actually attuned, structurally valid magic item. Without one, the
level-14 restore-one behavior remains in force. Both `state.onShortRest()` and
the active Rest dialog use the same resource metadata followed by the
level-20 upgrade, so Flash recovers exactly once; opening/cancelling does
nothing, and the existing full-snapshot undo restores the spent value.
`efaFlashOfGeniusResourceV1` initializes an existing EFA level-7+ save at
maximum exactly once; subsequent reconciliation preserves spent uses. No
Replicate Magic Item plan is inferred by this migration.

EFA Cartographer Ingenious Movement is registered only for exact
`Artificer|EFA` + `Cartographer|EFA` level 9+ through
`registerEfaCartographerIngeniousMovementHook`. The controller registers the
one-shot hook around the canonical Flash commit and removes it immediately
afterward. The controller persists Flash through `onCoreCommitted` before
opening any Ingenious prompt. Its resolver requires the committed Flash result,
explicit target eligibility and destination confirmations, and returns an immutable
`requires-external-relocation` instruction. It never spends another Reaction or
resource, invents coordinates/line of sight, mutates another sheet, persists
movement state, or depends on Adventurer's Atlas holders. Declines return an
explicit non-failure; validation failures set `followUpFailed` without rolling
back Flash. Escape/X at any confirmation is a decline; an explicit No is the
corresponding validation failure.

## RHW Reanimator R2a State and Ownership

R2a is source-locked to `Artificer|EFA` and
`Reanimator|Artificer|EFA|RHW`. The fixed spell list uses exact XPHB identities
and the existing subclass spell-owner ledger. Ledger owners may now include an
exact `grantOwnerUid` and optional `alternateCast` metadata; their key appends
the lowercased feature owner UID to the class/subclass base key.

The `Reanimator Spells|Artificer|EFA|Reanimator|RHW|3` owner always prepares
the cumulative 3/5/9/13/17 spell tiers without consuming prepared capacity.
The `Refined Reanimation|Artificer|EFA|Reanimator|RHW|15` owner independently
adds `Raise Dead|XPHB` at level 15 as an unprepared alternate cast with zero
slot cost and ignored material components. At level 17 both owners coexist on
one spell identity, and the fixed owner keeps it prepared. Removing either
owner preserves the other; final removal restores player metadata. Wrong
sources and same-label owners are never removed by RHW teardown. Legacy
source-label pruning applies only when no owner ledger exists; once a ledger is
present, exact owner keys are authoritative.

`pUseRhwReanimatorJoltToLife()` validates exact
`Spare the Dying|XPHB` plus the exact Reanimator Spells owner before calling
`pCommitFeatureUse()`. Rejections and cancellation spend nothing. A successful
free-action commit spends one long-rest Jolt resource and returns a JSON-safe
resolution containing EFA Artificer-level healing, Dexterity save at the EFA
spell DC, 10-foot emanation, and the level-scaled Lightning dice. The resource
maximum is `max(0, current INT modifier)` with no minimum of 1.

Facilitated Revival has a separate one-use long-rest resource.
`getRhwFacilitatedRevivalBoundary()` is read-only and returns `executable: true`
only when the exact level-15 owner, an available use, and at least one equipped
proficient `AT|XPHB` inventory row are all present. It exposes the shared focus
requirement, status, and stable eligible focus references without reconciling or
mutating state.

`pUseRhwFacilitatedRevival()` validates the exact feature, class, subclass,
`Raise Dead|XPHB` owner, resource, and selected shared focus reference before
committing. The cast spends no slot, waives Material components, spends the
feature resource once, and publishes one standard committed spell-cast receipt.
The receipt carries exact EFA/RHW attribution plus stable focus wrapper/entity
IDs. Cancellation and every pre-commit rejection are byte-for-byte no-ops.
Committed spell-hook failures remain committed and are surfaced in `followUps`.
Short rests do not restore the use; long rests do.

`applyClassFeatureEffects()` owns reconciliation across add, level change,
load, subclass teardown, and Respec. Respec drafts must install the spell
catalog before `loadFromJson()` so newly unlocked grants retain canonical
levels and metadata. Reconciliation is idempotent and source-owned resources
are removed below threshold or when the exact subclass identity disappears.

The Reanimator calculation descriptor exposes the live transaction without
mutating it: exact owner UID, acquisition `mode`, `status`, fixed proficiency,
selection, and pending/resolved booleans. It never activates for
`Artificer|TCE`, a non-RHW Reanimator, or a name-only feature.
## EFA Replicate Magic Item Plan Decisions

`CharacterSheetArtificerPlans` is the shared class-catalog contract for exact
`Artificer|EFA` Replicate Magic Item plans. It recursively parses the
authoritative level-gated tables rather than duplicating plan names:

- fixed rows keep the canonical item-tag `name|source`; aliases are display
  text only;
- only the three starred filter rows are repeatable wildcard categories;
- a wildcard repetition selects a different exact source-qualified item;
- fixed and wildcard routes share exact item uniqueness;
- cumulative known-plan counts are 4/5/6/7/8 at levels 2/6/10/14/18.

Progression emits required `artificerPlan` acquisition decisions and optional
`artificerPlanReplacement` decisions at every Artificer level from 2 onward.
Selections persist acquisition level, stable slot/opportunity IDs, catalog and
category provenance, exact item UID, and replacement lineage. Receipts use the
`artificer-plan` family with `decisionLevel`, mutually exclusive
`acquisitionLevel`/`replacementLevel`, and a configuration-only effect.

Public APIs:

- `CharacterSheetArtificerPlans.parseCatalog({feature, items})`
- `isExactDecisionOwner(decision)` requires at least one complete exact
  `Artificer|EFA` owner pair and rejects any conflicting supplied top-level or
  `meta.owner` class name/source field
- `getProgressionOpportunities({className, classSource, classLevel, extensions})`
- `getEligibleCandidates({catalog, classLevel, constraints})`
- `validateDraft({catalog, decisions, initialSlots})`
- `projectDecisions({decisions, initialSlots})`
- `toHistoryChoices(decisions)`
- `getExtensionDescriptor(...)` for independently sourced future class/subclass
  consumers
- `state.getEfaArtificerPlanDecisions()`
- `state.getEfaArtificerPlanProjection()`
- `state.getEfaArtificerPlans()`

The extension descriptor keeps class, subclass, and feature sources independent;
it never assumes `subclassSource === classSource`. The shared picker is used by
Level Up, Quick Build (including Builder handoff), and Respec. Cancellation and
invalid validation paths are non-mutating. Replacements must select a different
exact plan identity; the current target is disabled in the picker and
`same-plan-replacement` is rejected by model/progression validation. Public EFA
state projections discard same-type decisions whose base owner is not exact
`Artificer|EFA`.

Acquire extensions receive stable extension-owned slot IDs. Slot constraints are
projected with the acquisition and reapplied whenever a later base replacement
targets that slot. EFA Armorer Armor Replication registers one required level-9
acquisition constrained by canonical item kinds `armor` and `shield`; both fixed
and wildcard catalog candidates are classified from item type/variant
requirements, never display names or wildcard labels. Replacing that slot at a
later Artificer level therefore remains Armor-only while **Keep Current Plans**
and same-plan rejection retain the base behavior.

This contract distinguishes a known plan from a replicated item instance.
Milestone 2 has no item creation, inventory mutation, or expiration behavior;
those effects belong to Milestone 3.
## Fixed Proficiency with Fallback Transactions

Features whose rule is "gain fixed proficiency X; if already proficient, choose
fallback Y" use the source-aware transaction registry on
`CharacterSheetState`; they must not add subclass/name branches to the prose
parser.

Register an exact owner with
`CharacterSheetState.registerFixedProficiencyFallback()`. The owner UID is:

```text
feature name|class name|class source|subclass short name|subclass source|level|feature source
```

Class, subclass, and feature sources are independent. For example,
`Reanimator's Skill Set|Artificer|EFA|Reanimator|RHW|3|RHW` is valid and must
not be normalized to an EFA subclass source.

State persists
`fixedProficiencyFallbacks: {version: 1, transactions: {<lowercase owner UID>:
transaction}}`. A transaction records the exact owner fields, fixed
proficiency, fallback catalog, acquisition mode (`fixed` or `fallback`), status
(`pending` or `resolved`), selection, exact grant source, parent decision key,
resolved decision key, feature ID, and acquisition character level.

During Level Up/Quick Build, the class level is committed before its history row
is appended. Acquisition therefore prefers an existing exact class-level history
match (replay/catch-up), then uses the current total character level when that
new row is not present yet. The source-qualified subclass parent semantic key is
deterministic from the active exact class/subclass identity and does not require
the history row to exist first.

Acquisition snapshots `hasToolProficiency(fixedProficiency)` before prose or
structured proficiency parsing. Fixed mode claims the fixed value immediately;
fallback mode queues the existing `kind: "tool"` feature-choice modal. The
fixed tool is claimed so later generic parsers cannot double-grant it.

Public integration points:

- `getFixedProficiencyFallbackTransaction(featureOrUid)`
- `getFixedProficiencyFallbackChoiceDescriptor(entity)`
- `setFixedProficiencyFallbackSelection(featureOrUid, selection, opts)`

The descriptor feeds the normal `nestedTool` progression path. Respec updates
the transaction and exact ownership ledger together. Removal deletes only the
matching owner's pending choice, decision, fixed/fallback grant, and
fulfillment marker; overlapping feature/progression/manual evidence is
preserved.

Load migration adopts only exact owner evidence. A resolved exact-owner
`nestedTool` decision is retained; accepted legacy fixed/fallback markers are
translated; a markerless save that already contains the fixed proficiency is
left as a pending fallback rather than guessing whether that proficiency was
pre-existing or feature-owned.

## Actor-Backed Companion Snapshots

Simulacrum's playable creation and shared desktop/Play Mode manager use this
State-only foundation rather than a second roster character.
`prepareSimulacrumSnapshot({spellSource, creatorActorId?, exporter?})` returns
`{ok:true, companionData}`; pass that to existing `addCompanion`. Preparation
deep-copies raw `_data` with companions/roster ID omitted before traversal,
copies runtime catalogs directly (no acquisition setters), and tears down
effects/items only on the detached copy. Never use live `toJson()` as an
immutability boundary: it reconciles.

`companion.actorSnapshot` is envelope version 1 with `revision`, `kind`,
`actorId`, `creatorActorId`, `origin`, exact `spell`, edition-specific `policy`,
`frozen:{normalMaxHp,level,proficiencyBonus}`, `lifecycle`, and authoritative
raw `state`. Summary/statblock fields are derived; do not create independent
slot/innate/resource counters. Preparation fills pools once. Hydration skips
`loadFromJson`/migrations and preserves zero. The duplicate has no roster ID.

`hydrateCompanionActor(id)` returns `{ok:true,actor,actorId,revision}`.
Mutate that actor and call `commitCompanionActor(id, {actor,revision,exporter?})`.
Success is `{ok:true,revision}` after validation/projection and atomic in-memory
replacement; the controller still awaits normal owner persistence. Stale
identity/revision is `actor-commit-conflict`; core build edits are
`actor-build-frozen`. Failures have `ok:false,reason,message,issues`. Pure
`validateCompanionActorSnapshot` never repairs or refills; load retains invalid
envelopes with `actorUnavailable` diagnostics, and roll helpers refuse fallback.

Generic companion HP/temp-HP/conditions use this bridge. Owner recalculation
and rest never rebuild/refill it. Export with `profile:"companion"` to avoid
NPC caps/compaction and retain exact numeric statistics, structured defenses,
full feature entries, and source/ordinary/Pact casting routes.

Milestone 2 adds `CharacterSheetCompanionActor.hydrate({ownerPage,companionId})`
and actor-bound headless Spells/Combat. Await `castSpell`, `castInnateSpell`,
`castRitual`, `takeDamage`, or `run((actor,spells)=>...)`; never impersonate the
original State. Normal/Pact selection uses `decision:{slotLevel,isPact}`.
Supported beneficial targets use `targetActorId`; unsupported rules remain
manual via `getManualResolutionNotice()`. Actor-owned summons live in the
owner roster, not nested snapshots. Per-actor locks and live revisions guard
prompts/callbacks; persistence failure rolls back only affected fields.

HP/slot/rest/cast APIs now enforce envelope policy. PHB cannot regain normal or
Pact slots; XPHB cannot rest/cast Simulacrum but may recover slots without rests.
Both have repair-only HP and terminal melting at current/max zero. Use
`getSimulacrumRepairQuote(id,{amount,laboratoryConfirmed,ownerLongRest,withinFiveFeet})`
and `repairSimulacrum(id,options)`; success reports `actualHp`, `costGp`, `revision`,
and `transactionId`. The companion's `repairTransactionId` is payment-write
identity metadata, not gameplay state. Laboratory rollback matches that exact
receipt before compensating persisted old-owner data; companion ID/revision
alone cannot distinguish an applied repair from an unrelated cast.
The State charges 100 gp/actual HP, atomically commits, and restores exact
currency on failure; UI/Rest owns persistence and Undo. Lifecycle APIs are
`destroySimulacrum` and `destroySimulacrumsByCreator`. Creation/management uses
`CharacterSheetSimulacrum`; payment/replacement uses its shared casting
transaction. Keep terminal actor records in the lifecycle surface so they
remain inspectable and dismissible. Underlying actor race is original; eligibility
must use envelope kind/Construct projection instead.
Full envelope, failure, and export contracts:
`docs/charactersheet/18-npc-export.md`, "Actor-backed companion foundation".

The manager's casting section precedes Rules/manual-resolution and full
statblock disclosures. Ordinary/Pact pools, innate/feature casting, rituals,
Metamagic, Font of Magic, conditions, concentration and eligible rest controls
still use the existing isolated runtime. Turn summaries read actor-local
availability. Native pending-roll buttons restore keyboard focus after
re-enabling only when focus fell to the document body, without stealing focus
from a user-selected control. No owner State substitution, new recovery policy
or actorSnapshot version is introduced. Read-only rolls retain casting nodes;
manager mutations restore valid transient choices and show invalidated choices
explicitly. See `docs/charactersheet/25-simulacrum.md` for the fast-play surfaces.

Companion roll UI is shared by Page `_createCompanionRollControls` and
`_getCompanionRollModel`; existing
`_rollCompanion{SkillCheck,SavingThrow,AbilityCheck,Initiative,Attack,Damage}`
entrypoints delegate to `_pRollCompanion`. Pure Rules helpers
`getRollStatistic`, `getRollActions`, `isRollDamageFormula` project supported
data. Runtime `spendRollAction()` uses existing run/commit
identity/lifecycle/revision/save guards; never swap owner state or route to
player resource callbacks. Preferences are transient WeakMap data, not saved
schema. Companion handlers supply explicit `rollType` metadata through the
shared result API, so names containing "Attack", "Death Save" or "Spell Damage"
cannot change the Roll Log category. Legacy callers still derive it from titles.

## Feature-Companion Acquisition and Setup

Feature-companion setup is persisted separately from `_data.companions[]` in
`_data.featureCompanionSetups = {version: 1, records: {}}`, keyed by the lower
case full source-qualified feature owner UID. This separation is load-bearing:
`Finish later` must preserve pending setup without creating an incomplete
creature record.

Use `CharacterSheetState.registerFeatureCompanionGrant()` for narrow
source-specific setup descriptors and
`state.reconcileFeatureCompanionGrants({reason})` for orchestration. Builder,
Level Up, Quick Build, load, and Respec all call the same operation. Completion
must go through `completeFeatureCompanionSetup()`, which validates registered
required fields, consumes the existing fixed-proficiency fallback transaction,
creates or reuses one stable companion, and delegates every derived statistic
to `resolveFeatureCompanionRules()` /
`reconcileFeatureOwnedCompanion()`.

For EFA Battle Smith, pending setup requires appearance, a two-leg/four-leg
choice (cosmetic only), and any unresolved alternate artisan-tool choice owned
by Tools of the Trade. Nickname is optional and absent when blank. Compatible
EFA/TCE owner changes use `rebindFeatureOwnedCompanion()`; loss of the exact
grant deactivates with lifecycle status `vanished`. Never infer setup across a
same-label source, and never claim mixed-source Reanimator companions.

Desktop and Play Mode both open pending setup through
`CharacterSheetPage.pShowFeatureCompanionSetup()`. The modal focuses the first
missing field, uses native required inputs and a body-shape
`fieldset`/`legend`, announces validation/defer/error outcomes, and restores
focus to the pending setup control or the created companion's first available
operation after re-render. Play Mode suppresses its legacy Steel Defender
summon button only when the exact EFA setup record exists; TCE and unrelated
Artificer paths remain unchanged. The remaining generic add button is itself
source-qualified: only an Artificer whose class source and exact Battle Smith
subclass source are both `TCE` may use it. EFA Battle Smith, EFA
non-Battle-Smith, unrelated Artificer, and wrong-source/name-only subclass
records never route through `_addBuiltinCompanion("steel-defender")`.

## Feature-Companion Operations

Desktop and Play Mode use `CharacterSheetPage.pUseCompanionOperation()`, which
supplies prompts/rolls and delegates one prepared payload to
`CharacterSheetState.performCompanionOperation()`. Focused State wrappers are:

```javascript
state.commandCompanionAction(options);
state.useCompanionRepair(options);
state.useCompanionReaction(options);
state.spendCompanionHitDie(options);
```

Availability is queried through
`getCompanionOperationAvailability(companionId, operation, options)`. Its
command methods come only from `CharacterSheetCompanionRules`: the defender's
default action is Dodge, normal non-default commands spend the owner's Bonus
Action, an incapacitated owner imposes no owner cost, and the EFA level-5
Attack replacement appears only for Force-Empowered Rend. Combat exposes
`getAttackActionReplacementAvailability()`,
`consumeAttackActionReplacement()`, and
`rollbackAttackActionReplacement()` over its existing Attack-action tracker;
there is no second attack counter.

`performCompanionOperation()` preflights ownership, active/alive state, target
and 5-foot acknowledgements, uses/Hit Dice, exact companion receipt, and owner
command cost before mutation. Success returns the structured family:

```javascript
{
    ok, committed, operation, actionKey, companionId,
    ownerUid, sourceUid, operationUid, commandMethod,
    costs, receipts, rolls, target, hp, riders,
    rollback: null,
    error: null,
}
```

Failure returns the same identity with `committed: false`, a stable `reason`
and player-facing `message`. A late failure rolls back the exact companion
receipt, owner Bonus Action or Combat replacement receipt, resource current,
and HP snapshot, and publishes each rollback outcome under `rollback`.

Rend uses the resolved spell attack bonus, 5-foot melee-weapon reach, and exact
source damage formula. Repair can mutate a modeled Construct's HP or return a
manual-application result for a confirmed external Construct/object; neither
path spends before target/range confirmation. Deflect commits only the
companion Reaction and returns manual disadvantage resolution plus the EFA
level-15 force retaliation roll when present. Companion Hit Dice use the
companion Constitution modifier and never touch player Hit Dice. Long rest
restores descriptor-owned `longRest` Repair uses and half the companion Hit
Dice (rounded up) without healing or resurrecting the feature companion.

Reanimated Companion Dreadful Swipe uses this same command transaction. Dodge
is the no-owner-cost default; other actions consume the companion Action plus
the owner's Bonus Action unless the exact summoner is Incapacitated. It never
offers Battle Smith's Attack replacement. Swipe uses the exact EFA spell attack
modifier, doubles only dice on a critical, and returns manual no-Opportunity-
Attack and eligible Bloated-push riders.
Registry-backed command execution first requires the descriptor's canonical
seven-part runtime owner and an exact source-qualified record, so six-part or
malformed collisions never reach the resolver. The shared non-attack action set
is Dash, Disengage, Dodge, Help, Hide, Influence, Magic, Ready, Search, Study,
and Utilize; Attack remains available only through a registered operation.

RHW Reanimated Companion uses the same generic creation boundary but has no
pending incomplete creature. `getFeatureCompanionCreationBoundary()` publishes
a versioned choice transaction derived from the pure rules; the caller returns
that transaction ID plus exact `{id,name,source}` option references.
`pCreateFeatureCompanion()` validates the transaction, count, uniqueness,
unlock level, source/name identity, and resolver output before action/payment/
tool commit. The canonical receipt is stored on the created generation:

```javascript
setup.choices.modifications = {
    version: 1,
    transactionId,
    ownerUid,
    rulesVersion,
    acquisitionLevel,
    requiredCount,
    selectedOptionIds,
}
```

The same receipt is copied into `lifecycle.creationReceipt.setupChoices`.
Reconciliation always validates selected options against the immutable
acquisition level while recalculating current HP/Hit Dice maxima, INT/PB/DC,
and the current-level Improved Reanimation feature. It preserves companion ID,
HP, Hit Dice current, uses, turn flags, payment/tool/action/lifecycle receipts,
and the selected IDs. Legacy R3 deferred generations stay explicit and are
never assigned invented options.

`scaling.resolved` is the runtime metadata surface for State execution and
later Manager/Play work.
Arcane Conduit carries its spell-origin rules and a stable per-generation
turn-receipt key with exact owner/source/action UIDs and stable companion ID +
generation components. The generic runtime projector handles any
`keyScope: "companionGeneration"` operation. R4b commits Arcane Conduit through
the canonical turn-receipt API only after exact EFA class, school, damage-roll,
range, active-generation, and user-selection validation; late roll mutation
failure rolls back only that receipt.

The bounded R4b State surface is:

```javascript
state.applyFeatureCompanionDamage(payload);
state.resolveFeatureCompanionDeathBurst(payload);
state.resolveRhwReanimatorGauntTrigger(payload);
state.resolveRhwReanimatorMoistTrigger(payload);
state.getRhwArcaneConduitSpellOriginOptions(companionId);
state.applyRhwArcaneConduitDamageRider(payload);
state.performRhwLifeTransfer(payload);
```

Lightning damage heals the exact active companion instead of damaging it;
other damage consumes temp HP/current HP and routes a zero-HP transition
through `killFeatureOwnedCompanion()`. That lifecycle persists one Death Burst
event and can attach one validated manual per-target resolution. Gaunt and
Moist are receipt-free triggered resolutions. Life Transfer consumes the
summoner Reaction only when combat action economy is tracked, heals by current
post-trigger companion HP (including a valid zero actual heal at full HP), then
kills the companion through the ordinary lifecycle. Its late failure restores
summoner HP, Reaction state, companion HP/lifecycle, and Death Burst receipt.
Summoner death prevalidates its required Death Burst resolution and removes the
companion only after the result is attached; omitted or invalid inputs preserve
the live state. Explicit range, save, damage, and trigger amounts must be actual
finite numbers, never numeric strings, booleans, arrays, objects, null, or
blank values.

Generation-scoped receipts are pruned by exact projected keys on replacement,
dismissal/removal, exact source loss, and Respec Apply. Six-part/malformed
collisions, TCE/EFA Battle Smith receipts, and foreign receipts remain
untouched. `resetTurnEconomy()` is the only turn boundary which releases an
otherwise live Arcane Conduit use.
## EFA Steel Defender Lifecycle

`CharacterSheetCompanionRules` owns the EFA lifecycle policy, including the
60-minute death window, canonical owner Action cost, one-minute return delay,
spell-slot minimum, exact replacement tool UID, and summoner-death fate. State
consumes the resolved policy and persists one lifecycle object on the existing
stable companion:

```javascript
{
    status: "alive" | "dead" | "revivalPending" | "expired" | "vanished",
    generation,
    diedAtGameMinute?,
    timingKnown?,
    revivalPending?: {startedAtGameMinute, dueAtGameMinute, deathTiming, spellSlot},
    expiredAtGameMinute?,
    vanishedAtGameMinute?,
    generationHistory?,
}
```

Unknown JSON-safe lifecycle fields survive migration, reconciliation, and
round-trip. An exact EFA legacy defender already at 0 HP but without a
trustworthy death minute becomes `dead` with `timingKnown: false`; State never
invents a timestamp or heals it. TCE, RHW, generic, name-only, and
foreign-source companions are not claimed by this migration.

Public revival APIs are:

```javascript
state.getFeatureCompanionRevivalAvailability(companionId, {
    spellSlot: {kind: "normal", level} | {kind: "pact"},
    touchConfirmed,
    deathWithinHourConfirmed?, // required in the same operation for unknown-time legacy death
});
state.beginFeatureCompanionRevival(options);
```

Revival remains legal through death minute +60. The atomic begin operation
requires the exact dead defender, explicit touch, an available owner Action,
and one selected normal or Pact Magic slot. It prevalidates every cost, records
`revivalPending` due at current minute +1, and spends nothing on cancellation
or validation failure. Only canonical time advancement returns the defender
alive at full HP. A late failure restores the exact Action, selected slot, HP,
active flag, and lifecycle and reports each rollback result.
Availability also returns authoritative read-only `deathTiming` display data
(`known`, `diedAtGameMinute`, `deadlineMinute`, and `remainingMinutes`) on
post-identity validation results. Manager and PDF surfaces consume that
projection rather than copying the one-hour deadline formula.

Ordinary `healCompanion`, Repair, Arcane Jolt restoration, companion Hit Dice,
Short Rest, and Long Rest never revive a non-alive generation. Existing
companion action/reaction/Repair/Hit Die availability reports explicit
`companionDead`, `companionRevivalPending`, `companionExpired`, or
`companionVanished` reasons. Finalized owner-death mutations use the existing
death-transition seam; actionable zero-HP interventions defer the transition.
Once finalized, only the exact EFA defender becomes persisted `vanished`,
inactive, and 0 HP, and later owner recovery does not restore that generation.

Long-rest replacement is optional and explicit:

```javascript
state.getFeatureCompanionReplacementAvailability(companionId, {
    toolItemId,
    inHandConfirmed,
});
state.replaceFeatureCompanionAfterLongRest(options);
```

It requires a completed canonical Long Rest and a positive-quantity persisted
inventory row for exact `Smith's Tools|XPHB`; proficiency, editable name-only,
wrong-source, custom, and generated rows do not qualify. One replacement may
use each completed Long Rest. Commit keeps the companion ID and setup choices,
records the prior generation as vanished, increments `generation`, restores
full HP/Repair/Hit Dice, and clears transient operation/turn/lifecycle data.
An alive defender is also eligible, and a dead owner is not.

### Lifecycle surfaces

Manager and Play Mode consume the same Page projection and coordinator:

```javascript
page.getFeatureCompanionLifecycleSurfaceCompanions();
page.getFeatureCompanionLifecyclePresentation(companion);
page.pUseFeatureCompanionLifecycle({companionId, operation: "revival" | "completeRevival"});
page.commitFeatureCompanionReplacementAfterLongRest(options);
```

The surface projection is deliberately narrower than changing
`getActiveCompanions()`: it returns ordinary active companions plus only the
exact persisted inactive `Steel Defender|EFA` owned by
`Steel Defender|Artificer|EFA|Battle Smith|EFA|3|EFA`. This preserves dead,
pending, expired, and owner-death vanished tombstones without exposing
unrelated inactive companions. Desktop and Play Mode show the same status,
generation, timing/deadline or pending-completion copy, guidance, stable focus
keys, visible disabled reasons, and lifecycle actions. Routine companion
operations remain on `pUseCompanionOperation()`.

The revival modal is a native `fieldset`/`legend` form. Its slot choices come
from State availability, and commit requires touch plus the same-operation
died-within-hour confirmation only for unknown-time migrated deaths. It shows
the Action/slot/touch cost before commit, focuses the first invalid field,
blocks close/Escape while State is resolving, returns focus to the lifecycle
control after render, and persists/logs only a `committed` result. The explicit
**Complete revival (+1 minute)** action calls
`advanceGameTimeMinutes(1, ...)`; there is no subclass timer.

The existing Long Rest dialog stages optional replacement before confirmation.
`getFeatureCompanionReplacementToolRows(companionId)` is a detached read-only
projection of eligible exact inventory rows; State remains final authority.
The selected request is committed only after canonical Long Rest time and
recovery establish `lastLongRestMinute`. Blank selection and rest cancellation
do nothing. The pre-rest full snapshot therefore covers replacement undo.

Exact EFA PDF presentation includes lifecycle status, generation, known death
minute/deadline/remaining window or unknown timing, pending completion minute,
expired/vanished notes, and revival/replacement guidance. Generic, TCE, RHW,
name-only, and wrong-source companion output must not gain these rows.

The shared Page operation also owns interaction feedback. Desktop buttons and
Play Mode controls expose the same stable operation focus key, so Arcane Jolt
can restore focus after either renderer replaces its controls. Disabled reasons
are visible and linked with `aria-describedby`; action/reaction/Hit Dice/Repair
status is non-color text in polite regions. Play Mode uses native Dodge and
other-action controls and an owner-cost selector when Rend has multiple legal
command paths, but all mutations still call `pUseCompanionOperation()`.
Cancellation explicitly reports that nothing was spent, while success
summaries name every owner/companion cost, roll/target, and modeled HP delta.
Range prompts state that the sheet cannot verify map distance.

## Exact-Owner Existing-Inventory Bindings

`inventoryItemBindings` is the generic persisted contract for a feature which
binds an existing player-owned inventory row:

```javascript
inventoryItemBindings: {
    version: 1,
    bindings: {
        "<stable binding key>": {
            version: 1,
            bindingKey,
            owner: {classUid, subclassUid, featureUid},
            sourceUid,
            inventoryItemId, // stable live wrapper ID; the only item identity
            eligibility: {anyOf: [/* serializable structural selectors */]},
            lastKnownItem: {name, source, type}, // display/recovery only
        },
    },
    statuses: {
        "<stable binding key>": {code, message, lastKnownItem},
    },
}
```

Use `setInventoryItemBinding`, `getInventoryItemBinding`,
`reconcileInventoryItemBinding`, and `clearInventoryItemBinding`. A binding
never creates a second inventory record and never re-resolves by editable name.
Reconciliation validates the exact source-qualified owner, positive quantity,
live wrapper, and structural eligibility. Missing, zero-quantity, replaced, or
source-mismatched rows clear the binding and retain an actionable status
instead of silently selecting a same-named row.

EFA Arcane Firearm is the first consumer. Its adapter accepts only `RD`, `ST`,
`WD`, or a canonically detected ranged weapon with
`weaponCategory: "martial"`. The exact
`Arcane Firearm|Artificer|EFA|Artillerist|EFA|5|EFA` owner must be present.
The binding may remain while the row is unequipped, but focus/damage use
requires that same positive-quantity wrapper to be equipped. Long Rest is the
only player-facing carve/re-carve surface; cancellation and failed persistence
restore the pre-rest snapshot, and rest undo restores the prior binding.

R5a adds the descriptor-driven Companions-tab Manager foundation. Registry
companions are summarized from `CharacterSheetCompanionRules` plus their
detached `scaling.resolved` snapshot: exact source-qualified identity,
lifecycle state, AC/HP/Hit Dice, movement/senses, immutable modifications,
tool/payment provenance, and read-only Action/Reaction availability. A record
whose exact owner, creature source, resolved identity, or modification receipt
does not match the descriptor renders an explicit invalid/setup diagnostic; do
not hide or name-adopt it.

Derive `isOverviewOnly` structurally: a registry-backed companion with no
dedicated safe `_getFeatureCompanionOperationUiModel()` must not reach the
legacy generic card's direct HP/dismiss/`usedAction` handlers. Do not key this
to `resolved.operations.command.status`; R4b replaces the deferred marker.
EFA/TCE Steel Defenders keep their supported operation card, while RHW stays
Manager-only until a dedicated safe UI exists. Name-only ordinary companions
have no descriptor and continue through the generic card.

For an executable runtime, read Manager Action/Reaction status from
`getCompanionOperationAvailability(id, "action", {actionKey: "dodge"}).status`
so canonical turn receipts outrank stale `turnUsage`. Use legacy `turnUsage`
only as an explicit R4a/deferred fallback when no executable runtime or
canonical status exists; lifecycle-invalid companions remain unavailable.

RHW creation UI must consume, never reproduce,
`getFeatureCompanionCreationBoundary()` and `pCreateFeatureCompanion()`. If the
live boundary has one tool, one payment, and zero required modification
choices, the Manager may create directly. Otherwise use one atomic review
modal containing the boundary's eligible focus references, free/spell/pact
payments, exact versioned modification transaction, optional appearance, and a
final review. Re-read the boundary with the completed payload before commit.
Cancel and validation failure never save. Use `CharacterSheetModal` for focus
trap/restoration and a polite live region for validation/result text.

The generic creation boundary does not include transient combat action
economy. Manager UI must separately consult
`isActionTypeAvailable("action", {trackOnlyInCombat: true})`: when false,
surface `actionUnavailable`, disable creation, and do not open the modal or
dispatch `pCreateFeatureCompanion()`. Repeat that shared gate in the modal's
final live validation so a turn-state change cannot close or commit the review.

Do not route this flow through Battle Smith
`completeFeatureCompanionSetup()`: Battle Smith's appearance/locomotion/Tools
of the Trade setup remains a distinct persisted acquisition transaction.
Likewise, R5a Manager status must not grow RHW command buttons or Play Mode
execution. Those operation transactions remain R4b/R5b/R6 work.

## Source-qualified Spell Focus and Committed Cast Receipts

Stored player/class/subclass spell attribution carries
`sourceClassSource` and `sourceSubclassSource` beside the existing display
names. `resolveSpellCastingClassIdentity(spell)` only returns an owner when the
class name **and** source resolve to a current class entry. Name-only legacy
rows remain ambiguous by design and do not activate source-specific casting
rules.

`getSpellCastFocusRequirement(spell, castMeta)` contributes the EFA Artificer
source-specific rule: every exact `Artificer|EFA` spell gains a material
component and requires an equipped, proficient Thieves' Tools, Tinker's Tools,
or Artisan's Tools inventory wrapper. An active EFA Armorer Arcane Armor binding
is another eligible wrapper and flows through the same focus selection and cast
receipt APIs. While exact EFA Battle Ready is active,
the same requirement OR-composes
`weapon:{category:"any", requiresProficiency:true}` and is attributed to
`efa-battle-ready-tools-or-proficient-weapon` /
`Battle Ready|Artificer|EFA|Battle Smith|EFA|3|EFA`. The canonical live wrapper,
equipped, positive-quantity, weapon, and `_isWeaponProficient` checks remain in
`getEligibleSpellCastFocusInventoryRows`; do not duplicate them in a subclass
branch. TCE Battle Smith and ambiguous name-only Artificer rows never qualify.
This applies even when the spell's source data has no `M` component.
`ignoresMaterialComponents`,
`ignoreMaterialComponents`, `waiveMaterialComponents`, or
`materialComponentsRequired: false` are explicit cast-vehicle waivers for
innate/item magic. A waiver suppresses the ordinary EFA tools requirement but
does not suppress committed exact-class receipt publication. Generic focuses,
pouches, unheld tools, and ambiguous `sourceClass: "Artificer"` rows never
satisfy or activate the EFA rule.

Cast metadata can replace the ordinary class focus rule with an exact,
source-qualified focus requirement:

```javascript
spellcastingFocusRequirement: {
    required: true,
    ruleId: "feature-focus-rule",
    sourceFeatureUid: "Feature Name|Class Name|Class Source|Level|Feature Source",
    filter: {
        itemUids: ["Alchemist's Supplies|XPHB"],
        itemTypes: ["AT"],
        itemSources: ["XPHB"],
        requiresProficiency: true,
    },
    ui: {
        title: "Choose Spellcasting Focus",
        description: "Choose the equipped focus used for this cast.",
        unavailableMessage: "This cast requires equipped Alchemist's Supplies.",
    },
}
```

`getSpellCastFocusRequirement(spell, castMeta)` is the public normalization API.
It returns a serializable descriptor with exact `ruleId`, `sourceFeatureUid`,
`classUid`, `castingClass`, `addsMaterialComponent`, normalized `filter`, and
`ui`. `sourceFeatureUid` is optional only for backward compatibility; if a
caller supplies it, it must be source-qualified (contain `|`) or the focus gate
has no eligible rows. New rules must always supply the exact owner UID.

The normalized filter supports these OR-composed selectors:

```javascript
filter: {
    inventoryItemIds: ["stable-live-wrapper-id"],
    inventoryItemIdsBypassProficiency: ["feature-authorized-wrapper-id"],
    preferredInventoryItemIds: ["stable-live-wrapper-id"],
    itemUids: ["Alchemist's Supplies|XPHB"],
    itemNames: ["Alchemist's Supplies"],
    itemTypes: ["AT"],
    itemSources: ["XPHB"],
    weapon: {
        category: "any",
        requiresProficiency: true,
    },
    requiresProficiency: true,
}
```

Every candidate is resolved from the live inventory and must still be equipped
with positive quantity. `inventoryItemIds` is for an explicitly authorized
stable wrapper; it is not a snapshot of all currently eligible inventory.
Top-level `requiresProficiency` still applies to ID/UID/name/type selectors.
When a feature structurally authorizes one exact wrapper independent of tool
proficiency, it repeats that ID in `inventoryItemIdsBypassProficiency`;
Arcane Firearm uses this narrow exception. `preferredInventoryItemIds` never
expands eligibility; it only supplies a default among already legal candidates.
`weapon.category: "any"` accepts only a real weapon which passes the canonical
`_isWeaponProficient(item)` resolver.

The override is evaluated before the material-component waiver, so a feature
can waive ordinary Material components while still requiring its named focus.
The ordinary EFA rule is owned by
`Spellcasting|Artificer|EFA|1|EFA` and continues to accept equipped,
proficient Thieves' Tools, Tinker's Tools, and Artisan's Tools.
The inventory filter can match exact `name|source` UIDs, names, or base item
types. `itemSources` narrows every match to exact sources. The wrapper must be
equipped and have positive quantity. `requiresProficiency` defaults to false.

Callers select from the live wrappers returned by
`getEligibleSpellCastFocusInventoryRows(requirement)` before any slot,
resource, metamagic, or component mutation. The cast-result metadata stores
only `getSpellCastFocusReference(wrapper)`:

```javascript
{
    inventoryItemId, // stable inventory wrapper id
    itemUid,         // exact "name|source" entity uid
    name,
    source,
}
```

After target cancellation/refund handling and all core costs have committed,
the cast path calls:

```javascript
const unsubscribe = state.registerCommittedSpellCastHook(
    "Artificer|EFA",
    async receipt => { /* exact-source consumer */ },
    {hookId: "stable-consumer-id"},
);

const receipt = await state.pPublishCommittedSpellCast({
    spell,
    spellData,
    focusInventoryRow,
    focusRequirement,
    damageEvidence,
    cast: {type, slotLevel, resourceId, itemInventoryId, itemUid},
});
```

The pre-cost selection result's normalized `focusRequirement` must be passed
unchanged to `pPublishCommittedSpellCast`. Publication normalizes it again and
revalidates the selected live wrapper after all core costs commit.

Feature-backed casts may pass an optional `pCommit` callback. The publisher
first validates and snapshots exact spell/focus identity, then runs the core
commit, then publishes the receipt and invokes spell hooks. A rejected core
commit publishes nothing; a committed core use is never rolled back for a
downstream hook failure.

The serializable receipt remains `receiptVersion: 1` and additively exposes
the exact rule owner at all stable consumer surfaces:

```javascript
{
    ruleId,
    sourceFeatureUid,
    focusRule: {ruleId, sourceFeatureUid} | null,
    cast: {
        // existing cast fields...
        ruleId,
        sourceFeatureUid,
    },
}
```

The full receipt also contains `receiptId`, `ok`, `committed`,
`castingClassUid`, parent-qualified `castingSubclassUid`, `spellEntryId`,
`spellUid`, `spell`, `castType`, `slotLevel`, `focusInventoryItemId`,
`focusItemUid`, `focus`, `materialComponentsWaived`, optional `featureCommit`,
`damageEvidence`, `followUps`, and `followUpFailed`. The `cast` record also
carries the serializable per-cast roll records used by exact committed
follow-ups. The receipt never stores a DOM node or live data object. A saved
receipt can re-resolve its live focus after export/import with
`resolveCommittedSpellCastReceiptFocus(receipt)`, which verifies both wrapper
id and item UID.

`cast.rolls` is the generic per-cast roll surface for committed follow-ups. Each
plain record carries a stable `rollId`, `kind` (`"damage"` or `"healing"`),
formula, original/working total, resolution status, and damage type where
applicable. A follow-up may annotate one record with its source UID, bonus,
original/final formula and totals, and consumed/armed/declined state. These
records belong to the receipt only; never mirror a pending per-cast modifier
into character save data.

`damageEvidence` is an optional, cast-bounded normalized payload:

```javascript
{
    version: 1,
    resolution: "confirmed" | "target-confirmation-required" | "manual" | "unavailable",
    damage: [{damageType, amount}], // final positive damage components only
    targets: [{
        targetId,                   // stable tracker id when available
        targetName,
        outcome: "damaged" | "unconfirmed" | "miss" | "noDamage",
    }],
}
```

The spell resolver publishes final post-transformation damage types and
current combat/target-tracker identities. A rolled damage formula is not proof
that a creature was hit: consumers must require `damaged`, explicitly confirm
an `unconfirmed` tracked target, or report that target evidence is unavailable.
Unknown fields, non-positive amounts, and malformed target rows are discarded
at the state boundary.

Hooks are runtime-only and keyed by exact class UID (or `"*"`). A cancelled,
blocked, refunded, or source-ambiguous cast publishes no receipt. A committed,
exactly attributed EFA cast with waived components publishes a receipt with
null focus identity and null focus-rule ownership unless an explicit focus
override selected a legal live wrapper. Hook errors are captured in
`followUps`; they leave
`ok: true, committed: true`, set `followUpFailed: true`, and never roll back the
valid cast.

EFA Alchemical Savant is the reference consumer. The spell module registers a
stable `efa-alchemical-savant` hook for an active level-5+
`Alchemist|Artificer|EFA|EFA`. At commit time it revalidates exact
`Alchemist's Supplies|XPHB`, permits one healing or Acid/Fire/Poison damage
roll, and marks the receipt before returning so a duplicate hook invocation
cannot consume a second roll. Multiple candidates use the existing enum modal
with an explicit decline option.

For exact `Artificer|EFA` casts, a live equipped Arcane Firearm binding is
added to `filter.inventoryItemIds` alongside the ordinary proficient tool
selectors. Damaging spells place it in `preferredInventoryItemIds`, so the
picker defaults to the firearm while still allowing another legal tool to
decline the bonus. Waived, TCE, ambiguous, missing, zero-quantity, or unequipped
bindings never enter the candidate list.

After receipt publication, the spell pipeline passes its single aggregate
damage result to `commitEfaArcaneFirearmDamage`. The adapter re-resolves the
receipt's focus, checks it is the same live bound wrapper, queries the exact
cast-keyed turn receipt, and adds one rolled `1d8` to the aggregate total.
Multi-projectile, multi-component, and upcast spells therefore receive one die
total per committed cast; separate qualifying casts in the same turn each
qualify. Deferred weapon-channel damage carries the same committed cast/focus
receipt into the later weapon damage roll. Spells without a real damage roll
receive none. Feedback and roll history include the die, combined total, exact
Arcane Firearm source, and selected focus.

Executable source-owned innate grants use the same contract rather than a
parallel feature-cast path. Their stored row carries exact class/subclass/feature
provenance, an explicit `spellcastingFocusRequirement`, and the linked resource
identity. `_castInnateSpell` validates that canonical live row, resolves focus
and the normal spell-result pipeline before spending, decrements the linked
innate/resource pool exactly once, then publishes the committed receipt. A
focus/target cancellation spends nothing; a post-commit hook failure stays spent
and cannot be retried. The cast refreshes the Spells, Overview Resources,
Features resources, and Combat resources surfaces immediately.

Committed-spell follow-ups that are limited per turn must use the stable-key
turn receipt APIs above. Commit only after the player accepts and target
evidence is validated, but before rolling or rendering the follow-up. Once the
follow-up begins, do not roll back that receipt when its roll, feedback, or hook
fails: the original cast remains committed, `followUpFailed` reports the
failure, and the same-turn use stays spent. Features whose out-of-combat turn
boundary cannot be proved may require explicit manual resolution instead of
writing a receipt.

EFA Alchemical Eruption is the reference damage-evidence consumer. It requires
exact `Artificer|EFA` casting ownership, the active
`Alchemist|Artificer|EFA|EFA` subclass, and positive Acid, Fire, or Poison
damage evidence for the selected target. In tracked combat it commits
`efa-alchemist:chemical-mastery:alchemical-eruption` before rolling the `2d8`
Force follow-up. Removing and re-adding the feature does not refresh the same
turn receipt. Outside tracked combat, the user must name the damaged target and
accept manual responsibility for the once-per-turn limit.

## Active States / Toggle Abilities

**AC attribution.** `getAc()` is authoritative. `getAcBreakdown()` keeps the
aggregate `state` component for non-UI readers; its `sources` capture the exact
`getBonusFromStates("ac")` contributions through `onBonus`. Only a uniquely
matched active state supplies spell identity and a live `roundsRemaining`
counter. `_getAcExplanation()` checks both sums and replaces the aggregate
with named rows for Overview (hover and modal) and Play. Don't add the
subtotal or aggregate again, infer expiry from a spell name, or treat the
Party drawer's imported AC as a live effect.

### ACTIVE_STATE_TYPES

Core states: `rage`, `resoluteStance`, `bladesong`, `sunShield`, `wildShape`, `hybridTransformation`, `crimsonRite`, `wardingFlare`, `coronaOfLight`, `dodge`, `recklessAttack`, `steadyAim`, `patientDefense`, `stepOfTheWind`, `flurryOfBlows`, `focusedAim`, `deflectMissiles`

Bladesong equipment eligibility lives in `getBladesongEquipmentIssue` and is
checked before UI resource/action spending, on state activation, on armor or
shield equip, and when loading a saved state. TCE/TGTT-2014 permits light armor
and lacks Bladework; FRHoF/TGTT-2024 requires no armor and grants Intelligence
attack/damage substitution only to proficient weapons. TGTT-2024 also inherits
FRHoF's fixed martial-melee proficiency from Training in War and Song. Combat
and Overview/Play Mode end Bladesong before rolling a two-handed weapon attack,
then refresh the sheet so AC, speed, and attack rows agree with the roll.

Astral Self states: `astralArms`, `astralVisage`, `astralBody`,
`awakenedAstralSelf`. Body uses `requiresStates`; ending a prerequisite
cascades through dependents. All four declare incapacitation/death
`endConditions`, which are enforced by the shared condition and 0-HP teardown
path.

### XPHB Light Domain

`Radiance of the Dawn` is a curated limited-use activation linked to the shared
`Channel Divinity` feature/resource; its handler spends that pool, rolls
`2d10 + Cleric level` radiant damage, and reports Constitution-save-for-half
and magical-darkness dispelling. `wardingFlare` is a one-attack
`attacksAgainst` disadvantage state backed by a Wisdom-modifier feature-use
pool. At Cleric 6 it recharges on a Short Rest and rolls `2d6 + WIS` temporary
HP. `coronaOfLight` is a one-minute, Wisdom-use aura; spell rendering calls
`getCoronaOfLightSaveDisadvantage(spell)` and only annotates saving throws for
Fire/Radiant damage spells. Radiance uses
`hasCoronaOfLightRadianceDisadvantage()` for the same target-side effect.

Each state type defines:
```javascript
{
    id: "rage",
    name: "Rage",
    icon: "💢",
    effects: [{type, target, value?, abilityMod?}],
    duration: "1 minute",        // "1 minute" = 10 rounds, "This turn" = 1 round
    endConditions: ["..."],
    resourceName: "Rage",
    resourceCost: 1,
    activationAction: "bonus",   // "bonus"|"action"|"free"|"reaction"
    trigger: {                    // Optional in-play effect control
        label: "Retaliate",
        actionType: "reaction",
        effectType: "retaliationDamage",
    },
    exclusiveWith: ["bladesong"], // Mutual exclusivity
    breaksConcentration: true,   // Rage breaks concentration on activate
    detectPatterns: ["^rage$"],  // Regex for auto-detection from feature text
    requiresClass: "barbarian",
    requiresClassLevel: 1,
}
```

### State Storage Format

`_data.activeStates[]` entries:
```javascript
{
    id: "uuid",
    stateTypeId: "rage",
    active: true,
    customEffects: null,          // Overrides stateType.effects if set
    roundsRemaining: 10,          // Decremented each round
    sourceContext: null,           // Optional exact owner/provenance snapshot
    durationTracking: null,        // Optional deterministic expiry policy
    grantsConditions: ["frightened"], // Conditions this state grants to targets
    isCondition: false,           // true = this state IS a condition
    isSpellEffect: false,         // true = from a spell (concentration-breakable)
    concentration: false,
}
```

Source-owned consumable effects can persist an exact `sourceContext` and a
`durationTracking` object alongside the ordinary active-state fields. The EFA
Experimental Elixir contract stores the consumed generated-item identity,
exact seven-part EFA feature owner, immutable creation metadata, resolved total
rounds, Short/Long Rest expiry flags, and whether remaining rounds survive a
combat boundary. Reconciliation must fail closed and remove malformed or
source-lost effects; valid inactive effects can remain as ordinary historical
state rows. Rest cleanup reads the serialized duration policy, while normal
round advancement remains the sole round-expiry mechanism.

External EFA Experimental Elixir administration does not create one of these
states. `previewEfaExperimentalElixirOtherHandoff()` is the read-only validation
and projection boundary for a later Operate-mode UI: it requires the exact live
EFA owner, supported generated-item and metadata versions, quantity one, a
nonblank named external target, and explicit within-5-feet confirmation. It
returns the exact formula or mechanics, current Intelligence modifier,
creation-snapshotted values, provenance, duration rounds, and rest-expiry policy
without spending or randomly rolling unless deterministic Healing rolls were
provided.

`consumeEfaExperimentalElixir({target: "other", confirmed: true, ...})`
revalidates that preview against live state, consumes the shared Bonus Action
only in combat and the exact vial in one full-state transaction, then returns
`result: {type: "externalHandoff", handoff}`. It never changes local HP or active
states and never claims to mutate the named creature. Failed action consumption
or item removal restores the pre-use snapshot; out-of-combat use leaves action
economy available.

### Mutual Exclusivity

Hard-coded: Rage ↔ Bladesong. Enforced in `activateState()` — activating one auto-deactivates the other.

### Bonus Aggregation

`getBonusFromStates(type)` checks effects hierarchically:
- `"check:str:athletics"` → also checks `"check:str"` → also checks `"check"`
- Returns sum of all matching `value` fields + resolved `abilityMod` fields

Random roll bonuses and penalties use the parallel dice pipeline:

- `CharacterSheetState.getRollBonusDice(rollType)` returns matching
  `rollBonus`/`rollPenalty` descriptors without rolling them.
- `CharacterSheetPage._rollStateDiceBonuses(rollType)` is the single dice
  roller/formatter. Consumers add its `total` once and append its
  source-labeled `breakdownStr`.
- Main-sheet and dedicated Combat-tab attacks pass the concrete scoped attack
  type (`attack:melee|ranged:<ability>`); the Combat quick spell attack passes
  `attack:spell`. Stored, temporary, and active-state-granted Combat attacks all
  share the same `_rollAttack` insertion point.

### Movement Read Contract

`_getSpeedCalculation(type)` is the itemized read behind `getWalkSpeed()`,
`getSpeedByType()`, formatted `getSpeed()`, and `getSpeedBreakdown()`. Signed
components always sum to the returned total. Its `beforeShared` subtotal is after
the type-specific item multiplier, before wildcard multipliers, conditions,
rounding, exhaustion, and zero clamp.
Use a missing-value fallback for intrinsic walking Speed; an explicit zero must not
become the default 30 feet or grant that default to an inherited movement type.

Walking-equality grants (enabled named `equalToWalk`, item `speedEqual`, active
`typeSpeed.equalToWalk`, and symbolic speed bonuses with `value: "walking"`) inherit
walking `beforeShared`, add destination-only bonuses, then apply the destination
item multiplier and shared finishing stages once. Do not inherit final walking
Speed and reapply general effects, or add destination bonuses after wildcard
multiplication. With walking 30, Swift Stance +5, climb-only +10, and wildcard x2,
the result is walking 70/climbing 90; another x0.5 gives 35/45.

Independent intrinsic/static/fixed-active speeds compete only after completing
their own calculation. Ordinary bonuses cannot create a missing movement type.
Active `walkMultiplier` and Volant flight (twice walking Speed) remain separate
final-walking floors; they must not multiply or reduce that finished walking value
again. General armor and exhaustion reductions are inherited once, respecting
existing immunity rules.

Only the matching Combat stance badge speed contribution is excluded by
`getSpeedBonusFromStates()` when the stance bridge supplies that same bonus.
Unrelated effects remain additive. Regression fixtures must acquire the authored
XPHB/TGTT Second-Story Work and Rapid Current Swift Stance, including the real
Combat post-payment activation seam; direct `activateStance()` alone does not
exercise the badge/bridge duplication. PHB classic has no equal-to-walk climb grant.

### Active-form feature eligibility

`state.isFeatureActiveForCurrentForm(feature)` is a read-only live eligibility
check for subclass-qualified Zodiac constellation children. Combat lists and
stale use controls must consult it; static classification alone cannot determine
whether Beaver's reaction is currently available. It uses the existing active
Zodiac descriptor, not a saved eligibility flag. Non-Zodiac features are unaffected.

### Contextual concentration calculation

`makeConcentrationCheck(damage, {appliedConditionalIds} = {})` preserves the old
single-argument call and adds transient `disadvantage`, `conditionalsAvailable`,
and `bonusDiceContributions` to the existing result. Both advantage flags are raw;
pass both to shared `rollD20` for cancellation. Sources describe applied effects,
not unselected candidates. Concentration matches `concentration`, `save:con`, and
the explicit `save:con:concentration` context. Generic CON saves remain gated.

`aggregateModifiers(type, {additionalTypes})` optionally unions queries, deduping
the same modifier ID while preserving distinct sources. Single-type behavior is
unchanged. Concentration replaces only the named-save portion genuinely cached by
`getSaveMod`, preserving manual, state and item bonuses; never add a full second
save aggregate.

`page.pGetConcentrationCheck(damage, {rollLabel} = {})` uses only the current Page
state and existing picker. Empty candidates return the probe without invoking the
picker; cancellation returns `null`, with no roll/history/mutation. Skipping
prompts selects none. Detached adapters may use their own canonical state only
when the helper is absent, never as a `??` fallback from cancellation.

Dice contributions retain the existing shape `{id, dice, source, conditional}`.
`source` is human-readable attribution, `conditional` is text or `null`, and
`dice` is the expression or existing `"martial"` sentinel. Use
`page._rollModifierDiceBonuses(check)`; its rolled `parts` add `value`. Include
existing save-state dice, exhaustion and critical modifiers once, and use the
unchanged shared formatter/animation/result methods for history and attribution.

### Damage intake and delayed decisions

`getDefenseBreakdown()` derives fixed string `resist`, `immune`, and `vulnerable`
grants from the saved species and subrace. Don't migrate those grants into flat
lists or apply object-shaped choices or conditions unconditionally. Combat,
Overview, and typed damage consume this breakdown; persistent NPC export omits
active states, not species defenses.

Overview and Combat consume the shared amount once. `_pApplyDamage` takes
the DC input from `applyDamageDefenses().damage`, not the HP delta. Keep the
editable, uncapped default (70 damage suggests 35). Save the hit and freeze
HP Undo before awaiting the zero-HP offer, material reactions or the check.
Only an accepted intervention updates that hit's Undo outcome. Backlash uses
its own `takeDamage` through `_pApplyDamage` with `isMaterialReaction: true`
to avoid recursively triggering materials.

Page `_getConcentrationContext()` pairs `_getResourceActionOwner()` with
the exact list of entry objects. Check both the load and the entries, not
just the spell ID. `_promptConcentrationCheck` commits an ordinary failure
before animation, publishes the roll once on animation completion or early
close, and defers only an affordable Strain choice. A late track selection
cannot charge after close. `_renderActiveStates` already updates Combat
states, attacks, defenses and effects; use `_refreshConcentrationDisplays`,
not `Combat.render()` (which clears an armed spell rider). Never capture a
new HP after-state or autosave on unconditional prompt completion.

### Concentration Breaking Cascade

When Rage (or any state with `breaksConcentration: true`) activates:
1. Calls `breakConcentration()`
2. Finds ALL states with `isSpellEffect && concentration`
3. Releases those states' managed conditions through `removeActiveState`, keeping independent grants
4. Disables currently-concentrating custom abilities

### Concentration Is A List

`_data.concentrations[]` is the store; `_data.concentrating` is legacy and migrates
on load. Entries are `{id, kind: "spell"|"power"|"ability", name, order, modeName, …}`.

- `getConcentration()` is a **back-compat shim** returning the first entry, so every
  pre-existing single-slot caller is untouched. Use `getConcentrations()`,
  `getConcentrationCount()`, `getPowerConcentrations()` / `getSpellConcentration()`
  for the real picture.
- `addConcentration(entry, {replaceId})` owns the rules: a spell or ability clears
  everything; a power clears any spell then respects `getPowerConcentrationMax()`
  (= proficiency bonus, psionic manifesters only); re-adding the same id replaces
  its own entry. Never write `_data.concentrations` directly.
- `breakConcentration(id?)` drops one entry or everything. With **no id** it also
  performs an unconditional sweep (dismiss companions, clear the legacy state) even
  when nothing was concentrated on — callers rely on that defensively.
- `_teardownConcentration()` removes the matching active manifestation for a power,
  so the "concentration ended ⇒ power stopped" invariant holds however it was dropped.
- Spell concentration records carry `spellSource` when the cast route knows it. Damage-only
  exceptions must use `getDamageConcentrationProtection()` from the real damage intake
  consumers; they must not alter `breakConcentration()`, replacement, incapacitation, death,
  or rest teardown. Source-specific providers fail closed for legacy source-less records.
- For a deferred player Apply to Self, `_pFinishCast` passes the new concentration
  entry to the result before presenting it. Recheck actor and object identity, not
  just `spellName` or the reusable spell ID. Apply and Overview End use guarded
  persistence with a targeted calculation refresh, not a full Combat rebuild.

See `docs/charactersheet/17-talent-psionics.md` for the psionic side.

### Deferred Flat-Damage Riders

Optional flat bonuses which resolve on a damage roll use the state-level
`getDeferredFlatDamageRiderOptions()` / `consumeDeferredFlatDamageRider()` contract.
Spell and attack consumers may own prompts for facts the sheet cannot know (such as whether
the target is affected by the caster's own spell), but state owns source qualification,
resolution-time ability modifiers, and the shared persisted turn receipt.

The receipt key is the stable source-feature UID. This is required when one feature can trigger
through multiple modules: Guided Precision's Cartographer-spell and attack routes both use
`Guided Precision|Artificer|EFA|Cartographer|EFA|5|EFA`, so accepting one blocks the other
until `resetTurnEconomy()` starts the next turn. Combat start/round advance/end and Play Mode's
Reset Turn control all use that canonical reset; save/load during the same turn preserves the
receipt. Declining or cancelling never calls the consume method and therefore never writes a
receipt. Subclass/class teardown prunes source-owned receipts.

### Cartographer Atlas Safe Haven

Superior Atlas — Safe Haven is registered in `ZERO_HP_INTERVENTIONS` as
`safeHavenEfaCartographer`; it does not add a parallel damage path. The generic
availability, validation, consumption, HP-outcome, and post-application callbacks
recheck the versioned Atlas, destroy exactly the triggering self map, set HP to
twice the current EFA Artificer level, and return an immutable placement
requirement. Massive-damage death remains blocked before the registry is armed.

External holders use
`resolveAdventurersAtlasSafeHavenForExternalHolder(holderId, confirmation)`.
That manual resolver requires an active named external holder plus explicit
confirmation that it reached 0 HP without being killed outright. It returns the
same HP and teleport-result shape without editing another character sheet or
claiming coordinates/occupancy were resolved. The teleport anchors are the
Cartographer (even for an ally-only Atlas) and other active holders, excluding
the creature whose map is consumed.

### Feature-Granted Spell Transactions and Targeting Exceptions

Feature-owned casts which are not prepared spells use immutable descriptors from
`getFeatureSpellCastGrant()` and the atomic
`commitFeatureSpellCast()` / `rollbackFeatureSpellCast()` receipt contract. The
Spells controller still resolves the canonical spell entity and owns casting
constraints, targeting/effects, concentration, and committed-cast triggers. It
commits the feature use and action before resolving the spell, then rolls both
back when targeting is cancelled or resolution throws. This keeps feature casts
distinct from spell slots while preserving the real spell's source, casting
ability, duration, and concentration. Feature casts and ordinary prepared/known
spells share the same state action transaction, so an action spell blocks another
action spell regardless of which route cast it. The Spells controller derives
the transaction from the effective casting time (including Quickened Spell),
leaves longer casting times untracked, and rolls the action back when targeting
is cancelled or resolution throws.

EFA Cartographer Mapping Magic is the first consumer. Its state is versioned in
`cartographerMappingMagic`; Long Rest resets both limited casts, and full rest
snapshot undo restores the prior uses/receipts. Portal Jump spends
`Math.floor(liveSpeed / 2)` through `spendMovement()` with a structured
destination receipt during combat, so save/load and `resetTurnEconomy()` use the
same movement ledger as every other movement feature. Positive Speed 1 has the
authored zero-foot cost and succeeds without manufacturing a receipt. Outside
combat, the same validation and structured result run without persisting a
transient turn receipt. Both its direct and Atlas-holder routes require an
explicitly confirmed visible, unoccupied destination; the holder route additionally
confirms the holder is within 30 feet and the destination is within 5 feet of them.

The exact EFA progression is data-authoritative: Mapping Magic, Portal Jump, and
Adventurer's Atlas Positioning begin at Cartographer level 3. Illuminated
Cartography tracks expended casts against the current Intelligence modifier
(minimum 1), preserving the expended count across ability changes so lowering
and later restoring Intelligence never refreshes uses without a Long Rest.

Targeting rules which waive only selected requirements use
`getTargetingExceptionDescriptors()` / `resolveTargetingException()`. Positioning
requires an active self-held Atlas map plus explicit same-plane, normal-range,
and otherwise-eligible-target confirmations. Its resolver waives sight and cover
only; range, target eligibility, components, and other casting requirements remain
intact. This targeting exception does not waive Portal Jump's destination visibility.
The sheet records adjudication facts but does not invent coordinates, line of sight,
planes, or DM Screen/Journey state.

### Subclass-Scoped State Effects

`getActiveStateEffects()` can append state-specific supplemental effects
without mutating a shared `ACTIVE_STATE_TYPES` entry. Juggernaut Rage uses this
for temporary condition, speed-reduction, and forced-movement immunities.
Condition-derived states are filtered by active `conditionImmunity` effects,
but remain persisted so their mechanics resume after the immunity ends.

### Self-Imposed Conditions on Custom Toggles (`addsConditions`)

A state can carry `addsConditions: [...]` or a spell's `grantsConditions`.
Pass timed grants to `addActiveState` without calling `addCondition` first.
`_managedConditions` on each grant records the normalized name and source
when the grant created the condition or shared another active grant's row.
An existing manual row stays unclaimed. A removed chip releases all matching
claims, so re-adding it is independent. Only a missing receipt list uses the
legacy declaration fallback; `[]` is intentional. Never remove by spell
condition name before removing the state. Iterate a snapshot during expiry:
releasing the last grant can splice the condition's own active-state row.

Declaration sources, resolved in this order by `_getDeclaredConditions`:

1. `ACTIVE_STATE_TYPES[stateTypeId].addsConditions` — hand-authored state types.
2. **Fallback:** `stateInstance.addsConditions` — for `stateTypeId: "custom"`,
   which is what every *generically detected* homebrew toggle produces. Custom
   states have no `ACTIVE_STATE_TYPES` entry, so without this fallback they
   could never impose a condition.
3. `stateInstance.grantsConditions` — names of conditions a spell grants;
   `spellSource` is the spell's printing, not the condition's source.

For custom states the array is derived from the feature text by
`CharacterSheetState.parseSelfImposedConditions(text)`: it normalizes
`{@condition X|…}` tags, matches only *self-directed* phrasings against a known
condition list, and rejects negated / immunity clauses ("you are immune to
being blinded", "you can't be blinded"). The toggle detector emits it as
`addsConditions` on the activation info, and `charactersheet.js` forwards it
into `addActiveState`.

**Prefer this over authoring a bespoke `ACTIVE_STATE_TYPES` entry** when a
homebrew feature's only extra mechanic is a condition it imposes on its owner
(e.g. Time Domain's Eyes of the Future Past → Blinded).

`_applyStateAddedConditions` is idempotent, and `addActiveState` calls it on
**both** the create path and the reactivation path — the reactivation call was
missing until CS-BUG-116, which made every activation after the first inert.

### Steady Aim Two-Phase Pattern

Steady Aim has TWO effects: `advantage` on next attack + `speedZero` (speed = 0).
After one attack, `_consumeOnAttackStates()` removes ONLY the advantage effect. The `speedZero` survives until turn end.

### Blood Hunter Runtime States

`hybridTransformation` is activated through
`state.activateHybridTransformation()`, which spends its shared short-rest pool
unless level 18 mastery makes activation free. The state stores level-scaled
custom effects so save/load preserves its Predatory Strike and defenses.
Conditional resistance effects retain their condition in
`getEffectiveDefenses().conditionalResistances`, allowing the Defenses UI to
show qualified protection without promoting it to unconditional resistance.
Predatory Strike is included in the combat module's canonical weapon picker so
Crimson Rite can scope its rider to the transformed natural weapon; its
bludgeoning and slashing attack rows share that rite identity. Combat start and
round advancement both resolve Bloodlust and regeneration, 0 HP automatically
reverts the Lycan, and rests end finite transformations but preserve level 18
mastery.
`crimsonRite` is created from a selected `CR` optional feature and stores
`weaponId` on its `extraDamage` effect; combat damage filters that rider to the
chosen weapon. Both activations use dedicated controller paths because they
also pay resources or HP before the state is created.

### Level-Dependent Effects (`effectsBuilder`)

A state type may declare `effectsBuilder: "<methodName>"`. `activateState()`
calls `this[methodName]()` whenever the caller passed no explicit
`options.customEffects`, so every activation path gets level-correct effects
without a bespoke `activateState(id, {customEffects: …})` call site. This
generalises the older `getLaunchMomentumEffects()` pattern; new features should
prefer it. Keep the literal `effects` array as a sane fallback. First customer:
`dancing` (Belly Dancer) → `getDancingEffects()`.

### Prerequisite States (`requiresStates`) and End Saves (`endSave`)

`requiresStates: ["dancing"]` hides a toggle from `getActivatableFeatures()`
until the prerequisite runs, and `deactivateState` drops dependents when it
ends — no bespoke "while Dancing" visibility logic.

`endSave: {ability, dc, onFailure: {exhaustion: 1}, label}` declares a save made
when the state ends. `getStateEndSave(id)` reads it,
`resolveStateEndSave(id, {total})` applies consequences, and
`charactersheet.js` `_pResolveStateEndSave` rolls it from the "End" button —
*after* deactivation, so the state's own bonuses don't inflate the roll.

### Contested Activation (`activationInfo.contestedCheck`)

A detected activatable feature may carry
`{skill, skillLabel, ability, opposedBy}`. `_activateFeatureState` rolls the
character's side via `_rollSkillCheck(skill, label, null, ability)` **before**
any resource deduction, then asks whether it beat the opposed roll. Losing or
cancelling costs nothing. The sheet does not model the opponent, so it rolls
honestly and asks rather than inventing the enemy's result. First customer:
Tantalizing Shivers (CHA (Performance) vs WIS (Insight)).

### Rolled Save DCs (`activationInfo.rolledSaveDc`)

`{skill, skillLabel, ability, saveAbility, range}` — for features whose save DC
is a **check result** rather than `8 + prof + mod` (*"a Wisdom saving throw, DC
equal to your Performance check result"*). Derived from prose by
`CharacterSheetState._buildRolledSaveDcInfo(text)` (no name switch) and attached
in `getActivatableFeatures()`, not `detectActivatableFeature` (many return
points). `_pResolveRolledSaveDc` rolls **before** any resource deduction, so
cancelling costs nothing, then reports the DC. Requires BOTH a check-result DC
and a named saving throw, or it returns `null` — otherwise every static-DC
feature would prompt for a roll. First customer: Jester's Privilege (TGTT Bard /
College of Jesters, L14).

### `grantsActionBenefit`

`{type: "grantsActionBenefit", action: "disengage", source}` on an active state
grants a named action's benefit for free; read via
`hasActionBenefitFromStates(action)`. First customer: Fluid Step.

## Combat System

`getAttackDamageExpression(attack)` is the read-time damage expression for
player-generated inventory weapons. It uses the live inventory row, preserving
explicit expression overrides, and folds the material-adjusted grip die,
Martial Arts substitution, and the upgrade step once. `buildAutoAttackFromWeapon`
still supplies the pre-upgrade expression for readers that already project
upgrades themselves. Use `getWeaponGrip` rather than reading stored `handsUsed`
to decide which versatile grip is effective when a shield is equipped.

### Attack Bonus Calculation
```
attack = buildAutoAttackFromWeapon(weapon)
breakdown = getAttackBonusBreakdown(attack)
total = breakdown.total
```

- `attack.attackBonus` is intrinsic/local only: effective source-weapon magic,
  upgrades, materials, and custom flat attack bonus.
- The breakdown adds base ability, the best eligible ability substitution,
  proficiency, passive feature contributions, active-state contributions, and
  scoped external-item contributions.
- Source-weapon and external-item paths are disjoint. Do not re-read the source
  item's `bonusWeapon`/`bonusWeaponAttack` in a renderer or exporter.
- Signed string bonuses are normalized numerically. Roll-only conditionals,
  ammunition, tactical toggles, one-shot bonuses, and exhaustion remain outside.
- Overview, Combat, Play Mode, PDF, and NPC export consume this same contract.

### Attack Reach Projection

`getAttackRangeProjection(attack, {meleeReach, isOwnTurn})` owns rendered range.
Structured reach adds the character-wide reach above the normal 5-foot baseline;
attack-local reach is added separately and respects `reachCondition:
"onYourTurn"`. The Reach property adds 5 feet only without structured reach.
Thrown uses preserve their ranged text and return `null` from `getAttackReach()`.
Spell attacks also return `null` regardless of their range string; an item/feature
that increases melee reach must not rewrite a spell's authored range.

### Standing Weapon Damage Display

`CharacterSheetState.getWeaponAbilityResolution(attack)` is the single
attack/damage ability resolver. It returns the normal ability result plus the
winning alternate ability's `source`, exact `sourceFeatureUid`, and
`attribution`. `getWeaponAbilityMod()` is only its numeric compatibility
wrapper. Combat, Overview, and Play Mode must consume the resolution instead of
re-implementing finesse or feature swaps; both attack and damage therefore use
the same ability and show the same attribution.

Battle Ready is represented as a generic class-feature `attackAbility` effect.
Its magic-weapon gate delegates to `CharacterSheetItemUtils.isMagicWeapon`
through state, including exact generated-item classification. EFA validates
`Battle Ready|Artificer|EFA|Battle Smith|EFA|3|EFA`; TCE validates its own UID.
Do not set legacy `hasBattleReady` for EFA, and do not persist the resolved
ability on inventory rows.

`CharacterSheetState.getWeaponDisplayDamageBonus(attack)` is the shared source for
the non-ability flat bonus shown in Combat, Overview, and Play Mode, and for the
standing-flat portion of `_rollDamage`. It includes the attack's authoritative
`damageBonus`, unconditional numeric feature modifiers, matching weapon-scoped
item contributions, active-state damage, eligible Rage damage, and eligible
Hybrid Transformation damage.

Generated attacks already cache their source weapon's ordinary magic and custom
flat bonuses in `attack.damageBonus`; custom attacks store the explicitly authored
value there. Consumers must not independently add the source item's ordinary
`bonusWeapon`/`bonusWeaponDamage`, or generated attacks will double-count it.
Conditional, manual/once-per-turn, critical-only, ammunition, spell-only, and dice
riders remain roll-time concerns and must not appear in the standing formula.

### Sneak Attack Mechanics

- **Eligibility**: Weapon must have Finesse ("F") or be ranged ("T")
- **Per-turn limit**: Tracks `_lastSneakAttackRoundUsed` — one SA per round in combat
- **Cunning Strikes**: Subtract dice BEFORE rolling (e.g., 5d6 SA - 2d6 CS cost = 3d6 damage)
- **Auto-enable**: After eligible attack when conditions met (advantage or ally adjacent), SA auto-activates
- **Advantage detection**: Checks BOTH `rollD20` mode AND `hasAdvantage`/`hasDisadvantage` flags from active states
- **State licence**: an active state carrying `{type: "sneakAttackWithoutAdvantage", meleeOnly?}` waives the trigger entirely. Read via `canSneakAttackWithoutAdvantage({isMelee})`; consumed by the auto-enable path, `_isSneakAttackTriggerSatisfied` and the toggle's condition pills. First customer: Belly Dancer's Dance of the Country (melee only)

### Action Economy Tracking

`CharacterSheetState.actionEconomyUsage` tracks `{action, bonus, reaction}`
consumption for state-owned callers such as Play Mode and feature interactions.
Use `consumeActionType`, `restoreActionType`, and `resetActionEconomy`; combat's
attack-count tracker remains separate. `commitActionEconomy` /
`rollbackActionEconomy` provide the atomic receipt-shaped contract used by spell
casting. Callers whose cost exists only within a turn pass
`{trackOnlyInCombat: true}`; outside combat the cost is validated but not written,
so save/load cannot strand an action between narrative interactions.

`movementEconomyUsage` is the parallel persisted movement ledger. It stores
source-tagged atomic receipts rather than a frozen allowance:

- `spendMovement(amount, {source, scope?, trackOnlyInCombat?})` validates against live walking Speed
  and returns a receipt which can be refunded with `refundMovement` or
  `rollbackMovement`. A zero-cost spend succeeds with `receipt: null`; a
  combat-only spend outside combat likewise returns a validated result without
  persisting a turn receipt.
- `getMovementEconomyState({scope?, trackOnlyInCombat?})` recalculates total/remaining movement from
  `getSpeed("walk")` on every read, so conditions and temporary Speed modifiers
  immediately change the allowance without rewriting receipts.
- `grantMovementAllowance` adds a Speed-relative allowance receipt. A scoped
  grant is visible only to that mechanic; Chained Fury uses scope
  `"chained-fury"` so its bonus-action doubling remains chain-only.
- `resetTurnEconomy` clears action and movement usage together. Combat start,
  round advance, and Play Mode's Reset Turn route through this shared reset.

Legacy `chainedMovementUsage` saves migrate to generic spend/allowance receipts
on load. Malformed ledgers are rejected as a unit and reset rather than
partially salvaged.

### Critical Hit Range Scoping

`CharacterSheetState#getCriticalRange({attack, kind, includeItemThreshold})` is
the single shared source of truth for "what beats a natural 20." Concrete
weapon attacks read only their own source item's `critThreshold`; the legacy
no-argument path exists for compatibility and must not be used by player-facing
renderers or rolls. Champion's Improved/Superior Critical is weapon/unarmed
only. Stance critical effects carry attack-kind/range scopes, can expand an
already-improved range, and enforce their authored floor. Broad custom-state
`critRange`/`critRange:expand` effects remain intentionally unscoped.

### Turn-Start Effect Resolver

`CharacterSheetState#getTurnStartEffects()` (pure, derives a declarative
effect list from `getFeatureCalculations()`) + `#applyTurnStartEffects()`
(applies it: grants Inspiration via `setInspiration()`, heals via the
existing capped-at-max `heal()`) are the generic "start of your turn in
combat" hook, called from both `startCombat()` and `advanceRound()` in
`charactersheet-combat.js` alongside the pre-existing
`applyHybridRegenerationAtTurnStart()`. Effects returned:
`{type: "grantInspiration"|"heal", amount?, source}`. `getLastTurnStartEffects()`
exposes the most recent run's effects afterward (non-persisted) for UI
toasts. Add a new feature to this hook by (1) setting a `calc.hasXyz` flag in
`getFeatureCalculations()`, (2) branching on it inside `getTurnStartEffects()`
— no per-class turn-start UI needs to be written elsewhere. XPHB Champion's
Heroic Warrior (L10) and Survivor's Heroic Rally (L18) are both implemented
purely through this hook.

### Death Save Roll Mode & Nat-Range Override

`CharacterSheetState#getDeathSaveRollMode()` describes standing mode. Sheet
and Combat player rolls use `rollDeathSave` in `charactersheet-d20.js` to
merge death-save and all-save sources, strain, keys and exhaustion (e.g.
XPHB Champion Survivor's Defy Death, L18, sets `advantage: true` via a
declarative `deathSave:advantage` named modifier). Separately,
`calc.hasChampionSurvivorDefyDeath` + `calc.championSurvivorDeathSaveNatRange`
(18 for Champion) widen the natural-20-only "regain 1 HP and stabilize" rule
to any roll `>= natRange` — PHB/pre-18 characters keep the strict
natural-20-only behavior via the `natRange` default of `20`. Thelemar's
generic crit-roll homebrew is suppressed on death-save rolls (`isAttack: true`)
since death saves already hardcode their own nat-1/nat-20(+widened) cases.

### Zero-HP Intervention Transactions

`CharacterSheetState.ZERO_HP_INTERVENTIONS` is the generic registry for optional
"damage reduced you to 0 HP, but not killed outright" effects. `takeDamage()`
arms a pending transaction only after Death Ward and massive-damage exclusion.
`getPendingZeroHpIntervention()` returns the live descriptors plus deterministic
`chooser.options` in registry order; consumers must commit only the selected id.

Registry entries retain the legacy save/use fields and may additionally provide:

- `availability`: callback or `{resolve}` descriptor returning
  `{available, unavailableReason?}`
- `armWhenUnavailable`: defaults to `true` so legacy consumers can inspect why
  an owned intervention is unavailable; set it to `false` for externally
  resolved features such as an ally-only Cartographer Safe Haven, which must not
  create an empty automatic prompt
- `validation`: callback or `{validate}` descriptor returning
  `{valid, cancelled?, error?}` before commit
- `consumption`: callback or `{consume}` descriptor for a custom state-owned cost;
  omitting it preserves the feature-use/resource deduction
- `hpOutcome`: number, declarative HP descriptor, callback, or `{calculate}`
- `postApplicationResult`: static structured payload, callback, or `{build}`

Validation and `cancelZeroHpIntervention()` happen before the commit point and
spend nothing. Commit snapshots `_data`, calculates the HP outcome, consumes once,
applies HP/death-save state, and builds the optional result. Any commit-phase
exception or `{ok: false}` rolls the snapshot back and throws; callers must surface
that error rather than treating it as a declined or successful intervention.

Cartographer Safe Haven always includes the Cartographer (`you`) as a legal
five-foot teleport anchor. If the Cartographer's own map triggered the
intervention, the immutable placement result represents that anchor independently
of the now-destroyed map (`holderId: null`, `isActiveMapHolder: false`); other
active holders remain additional choices. External-holder resolution uses the
same contract without mutating another sheet or inventing coordinates.

Class and subclass calculations can append attack descriptors to
`calculations.grantedAttacks`. `getFeatureGrantedAttacks()` marks them as
feature-owned, and the Combat attack assembly merges them with configured,
automatic, temporary, and active-state attacks. Keep the descriptor's
`attackBonus` and `damageBonus` limited to bonuses beyond its configured
`abilityMod`; the normal attack renderer and rollers add the ability modifier
and proficiency bonus. Radiant Sun Bolt uses this path so its `damage` tracks
the Monk's edition-aware Martial Arts die. Astral Arms uses the same path with
the best STR/DEX/WIS modifier (`finesseWis`), force damage, and attack-scoped
`reachBonus`/`reachCondition` metadata.
Damage rollers consume the assembled `attack.damage`; they never re-derive the
Monk die from an item.

### Variable Point Spending

Combat actions whose effect scales with committed Ki/Focus use
`_getVariablePointSpendConfig()` and `_pChooseVariablePointSpend()`. The
calculation layer supplies minimum and maximum spend; the chooser clamps that
range to the current shared point pool, returns the selected amount, and the
normal action pipeline performs the single canonical deduction. Searing Arc
Strike and Searing Sunburst then pass the selected amount to their computed
save/damage execution. Astral Arms uses the same chooser for its one-point
activation or two-point Arms-plus-Visage activation.

### Triggered Active-State Effects

An active-state type can define `trigger: {label, actionType, effectType}` and
a matching effect. `getActiveStateTrigger()` resolves `value + abilityMod`;
Combat renders a trigger button and consumes the configured action type when it
executes. Sun Shield uses this reusable path for its `5 + WIS` radiant
retaliation and reaction cost. Astral Visage resolves its 60/600-foot speech
choices through trigger metadata; Astral Body resolves `1d10 + WIS` Deflect
Energy and consumes the reaction.

Astral Self also uses the transient Attack-action tracker. Empowered Arms is an
Astral-Arms-only once-per-turn damage rider, while Astral Barrage permits a
third attack only when every attack recorded for that Attack action is an
Astral Arms attack; bonus-action, reaction, spell, weapon, and ordinary
unarmed attacks do not qualify.

### Target-Context Damage and Chained Hit Triggers

Per-hit target context belongs in `_rollDamage`, not persistent character
state. Demolishing Might demonstrates crit-compatible conditional rider dice
and a multiplier applied after the complete damage total. Thunderous Blows
demonstrates post-hit movement resolution; Hurricane Strike chains from its
resolved push and consumes the normal reaction tracker.

### Weapon Mastery Effects

All 8 XPHB properties tracked: Cleave, Graze, Nick, Push, Sap, Slow, Topple, Vex. Slots scale by class/level.

### XPHB Battle Master Maneuvers

- XPHB `MV:B` options use the generic optional-feature picker at cumulative
  counts 3/5/7/9 (levels 3/7/10/15), with one optional replacement whenever
  that progression grants new maneuvers.
- `battleMasterSuperiorityDice` is a persistent short-rest resource whose max
  scales 4/5/6 while preserving the number of spent dice during level changes.
- Every known maneuver is a generic limited activatable linked to that pool.
  Its descriptor defines action economy, save requirement, damage rider, and
  whether Relentless can replace the resource spend.
- Save maneuvers prompt between `maneuverSaveDcStr` and
  `maneuverSaveDcDex` per use. Damage maneuvers arm an attack-bound, crit-aware
  one-shot rider and enforce one maneuver per attack; Precision Attack adjusts
  the latest attack; Rally reports an ally-only temporary-HP result.
- Replacement snapshots preserve the maneuver they replaced so reload and
  level-down replay produce the correct known set. Feature-choice proficiency
  grants are source-tracked so Student of War tears down cleanly.
- XPHB Relentless is tracked once per turn and supplies a d8 instead of
  spending a superiority die. Turn advance resets the allowance.

## Spell Data Format

### TGTT condition-gated casting

`CharacterSheetSpells._pHandleCastingConstraints` is the shared gate for slot,
cantrip, ritual, item, and innate casts. `_checkCastingConstraints` first handles
hard bans (including Silenced, TGTT Restrained, materials and armor) and
Subtle Spell's component removal; it returns every applicable TGTT
verbal/somatic check. One automatic roll covers those checks, using
`state.makeConcentrationCheck(0)` for the default DC 10 (the condition text
does not state a DC), `page.rollD20` for dice/critical rules and advantage
resolution, and `page.showDiceResult` for visible roll history. Include
concentration-specific disadvantage (TGTT Poisoned), CON-save advantage,
concentration bonuses, save/concentration bonus dice and exhaustion. Do not call
the damage-triggered `_promptConcentrationCheck`: that flow can **end** a spell,
whereas a disrupted cast must preserve any existing concentration. Confirming replacement
concentration is only intent; `setConcentration` changes it on a committed cast.

### Known/Prepared Spells (`_data.spellcasting.spellsKnown[]`)
```javascript
{
    name: "Fireball",
    source: "PHB",         // MUST match for migration logic
    prepared: false,       // For prepared casters
    concentration: false,  // MUST be boolean (migrated on load)
    ritual: false,         // MUST be boolean
    sourceClass: "Wizard",      // attribution — which class's list this is from
    sourceSubclass: null,       // e.g. "Gambler" for subclass casters
    sourceFeature: "Wizard Spellbook", // "Spells Known"|"Cantrips Known"|"Prepared Spells"|"Wizard Spellbook" = player-chosen
}
```

**Per-class tracking (multiclass).** Counts, save DC, and spell attack are computed
**per spellcasting class** via `getSpellcastingClassBreakdown()` — never collapsed
to one aggregate. Each spell/cantrip is attributed to a class card by matching its
`sourceClass`/`sourceSubclass` against the card's lowercased `matchKeys` (class
name, subclass name, plus the `"gambler"` alias); unmatched spells go to an
"Other / Unattributed" bucket (`getUnattributedSpellCounts()`). Player-chosen
(`isPlayerChosenSpell` — `sourceFeature ∈ {Spells Known, Cantrips Known, Prepared
Spells, Spells Prepared, Wizard Spellbook}`) vs feature-granted is split so granted
spells show as `+N granted` and don't count against the cap. Each class's DC/attack
uses its own ability via `getSpellcastingAbilityForClass` /
`getSpellSaveDcForAbility` / `getSpellAttackBonusForAbility`; cast-time routing uses
`getSpellcastingAbilityForSpell(spell)`. The Spells tab shows one card per class
(`#charsheet-spellcasting-stats`) with **no** known/prepared labels or 2014/2024
badges (mechanic kept backend-only for enforcement). See
`docs/charactersheet/07-spellcasting.md` → "Per-Class Spell Tracking (Multiclass)".

**Spells-page transfer.** `CharacterSheetSpellTransfer` is the spell adapter over
the shared `CharacterSheetEntityTransfer` queue. It persists the raw spell plus
the player's chosen provenance, then applies through `state.addSpell()` so level
0 entries route to `cantripsKnown`, leveled entries route to `spellsKnown`, and
exact `name|source` duplicates merge. Eligibility, class-list membership, and
known/prepared/cantrip caps are warning-only. Transfer failures restore the state
snapshot and remain pending; successful live/load consumption renders and saves
before acknowledgement.

Duplicate merges treat `sourceFeature` / `sourceClass` / `sourceSubclass` as one
ownership tuple. An attributed stored spell keeps its complete tuple; an incoming
tuple is adopted only when the stored spell has no ownership attribution at all.
Changing ownership is an explicit reattribution operation, never a side effect of
adding the same spell again.

**Fixed subclass-grant ownership.** A fixed subclass `additionalSpells` overlay
persists `subclassSpellGrantOwners[]`, whose `key` is the exact lowercased
`class name|class source|subclass name|subclass source` identity. Exact cleanup
must build the owner with `state.getSubclassSpellGrantOwner(classEntry,
{sourceFeature})` and pass that object to `state.removeSubclassSpells(owner)`;
never remove a ledger-backed grant by the display label alone, since same-named
subclasses exist across sources. The string overload is intentionally limited to
ledger-less legacy saves, where `sourceFeature` is the only surviving provenance.

Capture `getSubclassSpellGrantLevels()` **before** a level or subclass edit
and pass `previousSubclassLevels` to the spell/effect pass. Without that
context the pass is reconciliation, not acquisition. Only TGTT Inquisition 9,
Clockwork 5 and Abjurer 10 use this distinction for Dispel Magic: first unlock
uses the current exact XPHB reference, even with an older saved future list.
An installed prior book can duplicate the bundled subclass. Check only that
tier's UID across exact class/subclass source pairs, not the whole subclass.
Do not stamp a new owner on replay or collapse an earned copy by edition.
`CharacterSheetTgttDispelMagic.test.js` covers these transitions.

### Innate Spells
```javascript
{
    name: "Misty Step",
    source: "PHB",
    innate: true,
    uses: {current: 1, max: 1},
    usesEach: false,       // "3/day each" vs "3/day total"
    recharge: "long",      // "short"|"long"
    sourceFeature: "Fey Step",  // What grants this
}
```

Respec origin choices may additionally carry an exact `grantId`.
`fulfillSpellChoice(choiceId, spell, {grantId})` forwards it to innate creation;
omitting the option preserves existing coalescing. An origin receipt must resolve
one matching grant before removing its row by ID. Never remove every same-UID
copy or reset another grant's caster/remaining uses. This reuses ordinary innate
rows and progression ownership, not a parallel spell ledger.

### Spell Slots (`_data.spellcasting.spellSlots`)
```javascript
{
    1: {current: 4, max: 4},
    2: {current: 3, max: 3},
    // ... keyed by spell level number
}
```

**Manual pip toggling (Phase 6.2).** The Spells tab renders each slot as a `.charsheet__spell-slot-pip` element with an additional `.charsheet__spell-slot-pip--used` modifier class when consumed. Clicking a pip toggles it through `_toggleSlot`: clicking an available pip calls `state.setSpellSlots(level, max, current - 1, {isExpenditure: true})`; clicking the rightmost used pip calls `state.setSpellSlots(level, max, current + 1)` in the default non-consuming mode. The selector and used-class check must use the full prefixed names (`.charsheet__spell-slot-pip` and `.charsheet__spell-slot-pip--used`) — a previous shortform regression silently broke the click handler entirely.

**Prepared capacity excludes always-prepared grants.** `CharacterSheetClassUtils.countPreparedSpells()` counts only player-prepared leveled spells. Subclass/class overlays with `alwaysPrepared: true` remain available and render as locked prepared spells, but never consume the class's preparation capacity. Preserve their exact `name|source` identity when populating, saving, loading, Quick Building, or changing a subclass in Respec.

### Divine Soul affinity spell (swappable subclass grant)

A Divine Soul Sorcerer's affinity grants ONE always-prepared spell (Good → cure wounds, etc.) that — unlike every other subclass spell — the player may swap for another **Cleric** spell. The model is generic so any future "swappable subclass grant" can reuse it:

- **Effective grant (single source of truth):** `CharacterSheetClassUtils.getEffectiveDivineSoulSpell(subclass, subclassChoice, override)` returns the per-class `classEntry.divineSoulSpellOverride` (`{name, source, level}`) if set, else the alignment default. `getDivineSoulKnownSpell` / `ensureDivineSoulKnownSpell` / `getSubclassAlwaysPreparedSpells` all read it — never re-derive per call site.
- **Tagging:** the affinity entry carries `isDivineSoulAffinity: true` (set in `_buildSubclassSpellEntry`, persisted by `addSpell`, and back-stamped onto legacy/existing entries by `populateSubclassSpells` so old saves gain the Swap button with no migration).
- **Swap:** `state.swapDivineSoulAffinitySpell(className, {name, source, level})` sets the override and does a **targeted** removal of only the current affinity entry via `_removeDivineSoulAffinityEntry` (matches the tag by name — enrichment can rewrite source PHB→XPHB — or exact `name|source` under the `"<sub> Spells"`/`"<sub> Affinity"` feature for that class). Never call `removeSubclassSpells("…")` for this — it would delete a colliding player-owned spell.
- **Cleanup:** the override + stale spell are removed when the affinity changes (`setSubclassChoice`), on switch away from Divine Soul (`setSubclass`), and on subclass removal (`removeClassLevel`).
- **UI:** `_renderSpellItem` renders an enabled **Swap** button (instead of the disabled "Locked") + a reminder for `isDivineSoulAffinity` entries; the handler `_pSwapDivineSoulAffinity` restricts the picker to `getAdditionalSpellListClasses` (→ `["Cleric"]`) at the affinity level.

### Scribable spell pool (Spell Scribing Adept)

`CharacterSheetSpells.getScribableSpells({allSpells, className, classSource, subclass, subclassChoice, maxLevel, existingIds})` builds the scribable pool via `CharacterSheetClassUtils.spellIsAvailableForClass`, so it honours expanded/granted lists (e.g. a Divine Soul Sorcerer can scribe Cleric spells). Resolve the scribing class's **full** subclass with `resolveFullSubclass` before calling so lazy `additionalSpells` are present.

## Inventory Item Format

Inventory `_pWithItemChoice` binds a pending consumable, gear, healing staff
or manual recharge to the live character, generation and stored row, not a
projected item. Recheck after prompts and before payment. Consume the stack
before healing or applying dish effects. `_pSaveItemStatus` distinguishes
the local effect from persistence. Socket buttons carry `gemInstanceId`.

### Items (`_data.inventory[]`)
```javascript
{
    item: {
        name, source, rarity,
        type,       // Coarse inventory category ("gear", "weapon", ...)
        typeCode,   // Authoritative 5etools code, including suffix ("SCF|XPHB")
        scfType, focus,
        ...
    },
    quantity: 3,
    equipped: true,
    attuned: false,
}
```

**Activated item speed.** Catalog `modifySpeed` describes the magnitude, not necessarily
the activation rule. An operational `itemPowers[]` entry with `isToggle: true` and
`effectType: "modifySpeed"` gates the modifier through persisted
`itemPowerStates[power.id].active` plus equip/attunement. Both the DMG text and the XDMG
tagged Bonus Action form of Boots of Speed derive that toggle. Inventory recomputes item
bonuses and calls the page render on a successful speed-power invocation so Overview
speed and `getSpeedBreakdown("walk")` update together. Taking off or unattuning the item
ends the toggle. Catalog rehydration adds a missing speed power to older rows even if
they already have unrelated powers, and replaces the old XDMG reference-only card.
Custom items with `modifySpeed` and no authored speed power stay passive while equipped
and attuned; never infer a toggle from a bare multiplier.
`getActiveSpeedItemPowers()` is a read-only status projection of the first
operational speed power on each exact equipped/attuned inventory wrapper. Overview,
Combat, and Play Mode render it beside real active states, never in
`_data.activeStates`; each row has only a **Manage power** button, which opens
the existing Powers modal focused on that power and restores focus to the row
or a stable tab/Full Sheet control on close. Resource unavailability does not
hide a power that is still active. Rests and save/reload preserve the item's
activation; deactivation and unequip/unattune remove the projected row.
An active operational item toggle may be turned off through its existing power
control even with no charges/uses/resources left; deactivation spends nothing.
Activation validates all costs before mutating the item's power flag, charges,
or uses, and still obeys equip/attunement and reference-only restrictions.

**Typed weapon damage dice.** `damageRiders[]` lines carry a persistent `id`,
`dice`, one `damageType` (a canonical 5e damage name), and optional
`conditions: {powerId?, criticalOnly?, oncePerTurn?, targetCreatureType?}`.
Conditions combine with AND; different lines are independent. `powerId` must
match the exact named item toggle ID; a missing, reference-only, or non-toggle
power leaves the line inert and produces a reason in
`getEffectiveItemBonuses(wrapperId).unresolvedDamageRiders`. Inactive powers,
unequipped items, and unattuned required items do not pay damage. New typed
lines with invalid dice/type/condition descriptors and duplicate line IDs
also appear as unresolved rather than rolling. Existing `requiresToggle`
lines keep the legacy toggle lookup only when no new conditions are authored;
the legacy `bonusDamageDice` pair is used only in the absence of item riders.
The effective rider ID includes the inventory wrapper ID and persisted line ID
so clone/replace/load do not conflate once-per-turn uses.

Combat rolls ordinary item dice on hits and doubles them on critical hits;
critical-only dice roll just once on a crit. The target-type choice is pooled
with materials and gemstones; **No qualifying type** excludes gated lines,
whereas cancelling aborts the roll before any damage-method or Hand of Harm
resource spending. `_showAddCustomItem` now shares the same grouped draft editor
for Create, Modify, and catalog clones. The Extra damage dice control sits
beside base weapon damage and stores independent line IDs and exact power IDs;
selecting a Damage toggle in Powers & Spells yields an operational power to
gate a line. `_validateCustomItemDraft` rejects malformed dice, duplicate IDs,
unknown damage/creature types, and unresolved power references before Save;
the draft-only summary explains combined conditions and activation. The same
form selects passive speed or creates an operational `modifySpeed` toggle with
a chosen action cost. Keep the raw-field difference overlay in
`_getCustomItemDraftPatch`; re-seeding or modifying an owned item must not
rebuild untouched catalog/nested fields from the form's flattened text.
For an actual field edit of a sparse catalog row, `_saveCustomItem` snapshots
the effective structured `entries` before source becomes Custom; no-op saves
and explicit description clears must not rehydrate it. Material and upgrade
writers mutate only their own references/receipts. Item Info renders the current
projected inventory item with effective rules text, not its catalog match;
normalized `requiresAttunement: false` overrides raw `reqAttune`.

Source-qualified Dwarven Plate (including XDMG's generated Half Plate) overlays
an operational `forcedMovementReduction: {maxFeet: 10}` Reaction power and removes
its obsolete reference-only reaction. Inventory prompts for positive feet and
involuntary ground movement, checking live ownership/availability after each
prompt. `invokeItemPower` validates the declaration before any spend and owns
the combat Reaction via `consumeActionType("reaction", {trackOnlyInCombat: true})`,
returning `actionConsumed` to prevent Combat from charging twice. It reports
clamped reduction/remaining distance without mutating ordinary movement or
granting persistent immunity. Incapacitation and spent-Reaction availability are
shared by both entry points.

**Crafting-time calculation.** `CharacterSheetCrafting.getCraftingWorkweeks(recipe, {state, items})`
is the only reusable workweek calculator: resolve the crafted item by `name|source`, calculate the
Complete Crafter baseline, then multiply by `state.getCraftingTimeMultiplier({item})`. EFA
Artillerist Tools of the Trade returns `0.5` only for the structural wand type `WD`; never infer
the benefit from display names or apply it to TCE Artillerists.

### EFA Artillerist generated Eldritch Cannon state

EFA Eldritch Cannons reuse `_data.companions[]` with
`COMPANION_TYPES.CLASS_SUMMON`; there is no cannon-specific parallel store and
no inventory row. A generated summon carries source-qualified
`generatedClassSummon` ownership metadata (`templateUid`, class/subclass/feature
UIDs, slot, and generation version) plus only the legal mutable runtime fields.
The canonical Milestone 2 identities are:

- template `Eldritch Cannon|EFA`;
- owner class `Artificer|EFA`;
- owner subclass `Artillerist|Artificer|EFA|EFA`;
- feature `Eldritch Cannon|Artificer|EFA|Artillerist|EFA|3|EFA`.

`CharacterSheetPage` installs the authoritative `data/objects.json` catalog
before save load. `getClassSummon()`/`listClassSummons()` then project AC,
maximum HP, immunities, spell attack/save values, and form calculations from the
template and current EFA Artificer level. Reconciliation runs after load and
owner class/subclass/level changes: it retires invalid/source-crossed/ownerless
records, removes stale slot 1 below level 15, deduplicates each ownership slot
by newest legal revision, and clamps HP down without healing.

Compact generated records are intentionally hidden from generic companion
listing/getter/render APIs. Generic companion controls assume a full legacy
statblock and must not expose or mutate a generated summon; lifecycle reads and
retirement go through the dedicated class-summon APIs. Serialization still
keeps the compact record in `_data.companions[]`. Carried cannons require
`mobility: null` and zero owner distance; deployed cannons require either
`"legs"` or `"wheels"`.

Duration is game time, not wall time. `advanceClassSummonGameTime(minutes)`
reduces the persisted 60-minute duration and retires at zero. Finishing either
a 60-minute Short Rest or a 480-minute Long Rest expires every EFA cannon
through the same retirement path; Rest Undo restores the full pre-rest snapshot.

Milestone 3 adds one-active-cannon creation and base operation without changing
the compact record contract:

- `pCreateEfaEldritchCannon()` validates before spending and atomically rolls
  back Action/resource/slot/revision/summon state if its persistence callback
  fails. In combat it consumes the canonical `action` slot and reports the
  "Magic Action" subtype.
- `Eldritch Cannon Creation` is a contextual, exact-feature resource with one
  Long Rest use. An explicit normal or Pact spell slot is the alternative.
  Resource-less Milestone 2 saves initialize that use as spent only when a
  surviving exact-owner cannon records `createdWith: "freeUse"`; explicit
  resources remain authoritative.
- `validateEfaEldritchCannonActivation()` /
  `activateEfaEldritchCannon()` require the owner within 60 feet, consume the
  canonical `bonus` slot only in combat, and allow a deployed cannon to move up
  to 15 feet before or after activation. Carried cannons remain at zero.
- Flamethrower, Force Ballista, and Protector read all dice, attack/DC, and
  ranges from the projection. Protector uses `max(1, INT modifier)` and only
  applies temporary-HP replacement directly when the target is self.
- Dedicated methods own position updates, HP damage/healing, `mending` (`2d6`,
  capped), Magic Action dismissal, and explicit duration ending.

Milestone 4 extends the same compact lifecycle:

- Creation requires an equipped, positive-quantity, proficient Smith's Tools or
  Woodcarver's Tools wrapper resolved through the reusable spell-focus inventory
  filter. New records store an optional stable creation-tool receipt; legacy
  records without one remain valid and later tool removal does not retire them.
- `pCreateEfaEldritchCannons()` creates one cannon in the next free slot or two
  at once when a level-15 owner has no active cannon. One free use pays for both;
  slot payment requires one selected normal/Pact slot per cannon with aggregate
  validation and full rollback. The singular API delegates compatibly.
- `activateEfaEldritchCannons()` prevalidates both requests and rolls, then
  resolves both with one canonical Bonus Action. Individual activation remains.
- Surviving in-range damage at level 9 can arm one transient Explosive Cannon
  Reaction. Accepting retires the exact revision as `detonated` and reports
  `3d10` force, 20-foot radius, Dexterity save against spell-save DC, half on
  success. The canonical Reaction is spent only while combat tracking is
  active; outside combat the operation remains legal and reports the action as
  untracked. Decline spends nothing; save failure restores both the damaged
  cannon and the immediate detonation opportunity.
- Level-15 Shimmering Field Projection uses the generic nonstacking cover
  projection shared by Smite of Protection and Cover of Darkness. Half Cover
  contributes +2 AC/+2 Dexterity saves once, exposes all equal-grade
  source/range data, and drops immediately when the last in-range cannon leaves.
  Ally cover is descriptive only.

The Combat tab owns the canonical creation, individual/dual activation, and
Explosive Cannon dialogs. Play Mode adds a compact command surface for the same
operations, but delegates every mutation and persistence boundary to Combat's
canonical handlers; it does not introduce a second cannon state or expose
compact records through generic companion APIs. The Play Mode card also reports
the exact Arcane Firearm binding and nonstacking Shimmering Field status. PDF
remains read-only. Arcane Firearm uses the exact inventory-binding and
committed-cast receipt pipeline documented above rather than any
cannon-specific state.

Short Rest is an awaited persistence transaction. It snapshots the full state
and the existing Rest Undo entry before applying rest effects and cannon expiry.
On save failure it reloads the snapshot, restores the previous undo entry,
attempts to persist that rollback, and leaves the rest dialog open for recovery.

Catalog adds preserve both type layers: inventory grouping continues to use the coarse
`type`, while rules logic reads `typeCode` first and strips any `|source` suffix.
`CharacterSheetInventory.setItems()` injects the enhanced catalog into state;
`loadFromJson()` then repairs missing `typeCode` / `scfType` / `focus` by exact,
case-insensitive `name|source`. The migration is idempotent, skips custom items, and
never overwrites metadata already present on the save.

### Feature-generated inventory items

Feature-granted equipment that players may customize must be a real inventory
row, not only a synthetic attack descriptor. Give it a stable generated ID and
feature provenance, then resolve any Combat attack from the live item by wrapper
ID so materials, upgrades, bonuses, attack notes, and edits remain
authoritative. Editable names are not ownership keys.

New transient generated items use the versioned
`CharacterSheetState.GENERATED_FEATURE_ITEM_PROVENANCE_VERSION` contract:

```javascript
{
	_isGeneratedFeatureItem: true,
	_generatedItemId: "<unique generated instance id>",
	_generatedItemProvenance: {
		version: 1,
		owner: {
			featureUid: "Feature|Class|ClassSource|Subclass|SubclassSource|Level|FeatureSource",
			featureSource: "FeatureSource",
			classUid: "Class|ClassSource",
			subclassUid: "Subclass|Class|ClassSource|SubclassSource",
		},
		metadata: {...featureSpecificData},
	},
}
```

The canonical subclass-feature identity is the seven-part source-aware UID
returned by `CharacterSheetState._getSourceAwareSubclassFeatureUid()`. Owner
UIDs are validated together, the trailing feature source is checked against an
optional `featureSource` receipt, and matching is case-insensitive over the
complete UIDs; display names or partial source matches never establish
ownership. The standard six-part 5etools subclass-feature UID is accepted only
when reading provenance written by the first generic-contract revision: it is
classified `stale`/repair-required, preserved through editing, and is never
listed or removed as an exact owner. New writes require the seven-part form.
`createGeneratedFeatureItem()` creates one `_isCustom` quantity-1 row with
separate stable wrapper and generated-instance IDs, so repeated calls never
stack. `classifyGeneratedFeatureItem()` returns `valid`, `stale`, or `ordinary`;
unsupported integer versions are `stale` with `repairRequired: true`, while
partial/malformed markers remain ordinary inventory. Exact-owner lifecycle code
uses `getGeneratedFeatureItemRows(owner)` and
`removeGeneratedFeatureItemsByOwner(owner)`. The removal API delegates to
`removeItem()` so containers, effects, bonuses, and equipment reconciliation use
the normal cleanup path. `replaceItem()` preserves valid provenance and instance
identity, and also carries unsupported-version metadata forward without trying
to interpret it. Existing fixed generated systems may retain their dedicated
legacy identities until explicitly migrated; never adopt them by name.

`CharacterSheetItemUtils.isMagicItem()` / `isMagicWeapon()` also treat generated
markers as a fail-closed provenance envelope. Only a `valid` exact
`Replicate Magic Item|Artificer|EFA|2` owner is intrinsically magic; stale,
malformed, wrong-owner, and unrelated generated rows remain nonmagical even if
their editable rarity or display name claims otherwise.

Reconciliation must be idempotent: preserve the wrapper ID and player-owned
fields, update only untouched generated/scaling fields, collapse duplicate
generated rows, and remove owned artifacts when the granting feature is lost.
Legacy name/mechanical matching is permitted only as a strict one-time adoption
path. If the equipment persists while its attack is conditional, put
`requiresState`/`requiresStates` on the generated item/attack and let Combat
hide the attack rather than deleting and recreating the inventory row. TGTT
Chained Fury's Spectral Chains are the reference implementation.

When a feature owns several mutually exclusive generated rows, give each row a
dedicated permanent metadata identity in addition to `_generatedItemId`. EFA
Armorer uses `_efaArmorerWeaponId` for Force Demolisher, Thunder Pulse, and
Lightning Launcher. All three wrappers survive model switches and preserve
player edits; `getItemAttackId()` gives the active row the same deterministic ID
in both the state-granted and Combat auto-weapon paths. The inactive wrappers
remain persistent inventory artifacts but `isItemAttackAvailable()` and the item
effect/proficiency activation gate must agree that they are mechanically inert.
Their wrapper equip state is derived rather than user-owned: only the selected
row is equipped while Arcane Armor is active and worn, while all other rows are
forced unequipped. Generic equip attempts reconcile back without changing model
activation. Inventory suppresses the generic Equip control and derives
`Active Armor Model Weapon` versus `Dormant: <Model>` from
`_efaArmorerWeaponId` plus the current binding/model.

Persist equipment bindings by inventory wrapper `id`, never by display name or a
derived AC snapshot. EFA Arcane Armor stores
`efaArmorer.arcaneArmorItemId` and routes bind, clear, load, equipment mutation,
death, and source-loss handling through `reconcileEfaArmorerState()`. Doffing
preserves the wrapper binding in a suspended status; another equipped body armor,
a missing/non-armor bound row, exact source/model loss, or death clears it.
Smith's Tools proficiency and a canonical PHB/XPHB Smith's Tools item are
binding/transformation prerequisites, not ongoing active-status requirements:
losing either does not suspend a worn, already-bound Arcane Armor.

Short and Long Rest use one `_buildEfaArmorModelSection()` staged selector. It
surfaces only for the exact `Artificer|EFA` Armorer with a canonical model, reads
the three exact level-3 EFA model definitions, and keeps the selector disabled
with prerequisite-specific text when binding or tools are missing. Doffed armor
remains switchable. A durable text preview follows the native select and updates
on change without mutating state. `apply()` revalidates, then routes through
`CharacterSheetClassUtils.replaceStructuredFeatureChoice()` with canonical
decision synchronization before save/render. The previous decision receipt is
invalidated so progression synchronization rebuilds all live receipt effects
instead of reducing them to the materialized feature. The structured outcome
drives a full old-model/new-model/bound-armor success suffix or the unchanged
stale-prerequisite warning. Because application occurs after the full pre-rest
snapshot, Undo Rest restores every durable choice store and the previously
active stable generated row.

The three EFA model rows store their level-3 weapon baseline in
`_generatedItemBase`: Force Demolisher (`1d10` Force, Reach, 10 ft.), Thunder
Pulse (`1d8` Thunder, 5 ft.), and Lightning Launcher (`1d6` Lightning, 90/300
ft.). Each is Simple and defaults to Intelligence for both attack and damage.
Reconciliation advances untouched generated fields while preserving any field
that differs from the previous base. Stable `_generatedEffectId` entries apply
Infiltrator's `speed:walk +5` and `skill:stealth` advantage through the ordinary
equipped-item effect pipeline; switching model, doffing, clearing the binding,
death, source loss, or ambiguous model evidence unregisters them immediately.
This is why armor-imposed Stealth disadvantage cancels Dampening Field instead
of being removed.

At exact EFA Armorer level 15, only the active worn/bound model row advances its
generated baseline: Force Demolisher becomes `2d6`, Thunder Pulse becomes
`1d10`, and Lightning Launcher becomes `2d6`. Model switches, doffing, binding
loss, death, and level downgrade reconcile the untouched field back to its
previous generated baseline while preserving wrapper IDs, editable names, and
any player damage override.

Model actions remain exact-source and exact-attack mechanics:

- Force Demolisher post-hit movement resolves only from
  `efa-armorer:dreadnaught:force-demolisher`, verifies the target is at least one
  size smaller, and returns a structured push/pull receipt without storing a
  fabricated target position.
- Giant Stature is a Bonus Action item power with a Long Rest resource equal to
  the Intelligence modifier (minimum 1). Its active state always grants +5-foot
  reach and grants only the size steps needed to reach Large when room allows.
  Perfected Armor upgrades that same transaction/state to +10-foot reach, a
  Large/Huge player choice, and Advantage on Strength checks and Strength saving
  throws. The chosen size is serialized with the state; level downgrade
  reprojects the live state to the level-3 Large/+5 contract rather than
  cancelling or refunding it.
  The action/resource/state transaction revalidates model and wrapper binding;
  lifecycle reconciliation removes an invalid state without refunding a valid
  committed use. The resource's `metadata.efaGiantStature.spentUses` preserves
  total spend across temporary Intelligence-maximum reductions and resets only
  when the Long Rest restores the pool.
- Thunder Pulse uses the generic owner-tagged target-effect store. Re-hitting
  the same target refreshes its disadvantage-against-others effect until the
  start of the Armorer owner's next turn.
- Defensive Field is an unlimited Bloodied-only Bonus Action. It grants owned
  temporary HP equal to exact EFA Artificer level; doff/model/source/death
  cleanup removes it only while that feature still owns the current temp HP.
- Lightning Launcher's optional `1d6` Lightning rider uses the shared
  `queryTurnReceipt` / `commitTurnReceipt` / `rollbackTurnReceipt` /
  `pruneTurnReceipts` contract. Never route it through Combat's legacy
  round-keyed `_lastRiderRoundUsed` map.
- Perfected Guardian is a Reaction item power with a dedicated exact-owned Long
  Rest resource equal to Intelligence modifier (minimum 1). Visibility,
  Huge-or-smaller size, 30-foot range, the confirmed failed Artificer spell-save
  DC Strength save, and a 0–25-foot direct pull are validated before
  `pCommitFeatureUse()`. Adjacency returns eligible melee weapon descriptors as
  an optional post-commit follow-up; selecting or failing that follow-up never
  consumes another Reaction or refunds the valid core use.
- Perfected Lightning Launcher glimmer is applied only after the exact stable
  Launcher damage path completes. Its distinct target-effect source stores
  5-foot dim light plus disadvantage on attacks against the Armorer owner,
  uses an opaque target ID (select that existing target to refresh it), expires
  through the shared turn-receipt boundary at owner-turn start, and tears down
  with model/source/binding, death, or combat loss.
- Perfected Infiltrator flight is a dedicated Bonus Action item power with its
  own Intelligence-modifier Long Rest resource. The active state grants a live
  `walkMultiplier: 2` Fly Speed so later Speed changes are reflected at the read
  site; that final walking Speed is doubled without applying global movement
  modifiers a second time. `resetTurnEconomy()` expires it at the
  end-current-turn boundary. Model/source/binding/death reconciliation remains
  authoritative.

Combat selectors must match `attackIds` against stable attack/generated-item
metadata before considering legacy `attackSourceFeature` labels. Editable names
and another weapon carrying the same display source must not qualify. The
canonical Dreadnaught/Guardian/Infiltrator level-3 subclass-feature entities are
structured model choices, so `detectActivatableFeature()` suppresses only their
exact seven-part EFA UIDs; their real actions stay on the armor row and Combat
hooks rather than appearing as inert generic toggles.

Arcane Armor lifecycle controls are synthetic `itemPowers`, not parallel state:
the real armor row exposes `Transform` as a Magic action and `Don` / `Doff` as
Utilize actions. Use distinct stable power IDs per transition so a stale Doff
button cannot become a Don after state changes. Inventory invokes directly;
Combat checks action availability first and consumes one Action only after the
state transaction commits. The bound row's visible status must distinguish
ready, blocked (with remediation), worn, and doffed/suspended using icon + text,
and must include the reference rule that the armor cannot be removed against the
player's will.

The worn binding also supplies two state-owned benefits:

- Carry the inventory wrapper `itemId` into `_data.ac.armor`; only an active
  binding with the same ID ignores that armor's Strength requirement.
- Add feature-provided spellcasting foci through a generic class-scoped
  candidate contract. Component/focus consumers pass the spell into
  `getSpellcastingFocusStatus({spell})`; EFA Arcane Armor scopes to
  `Artificer|EFA`, while ordinary foci and component pouches retain their
  existing unscoped behavior.

### Required spell supplies

`CharacterSheetSpellMaterials.getRequirements(spell)` normalizes priced and
consumed requirements; ordinary focus-covered ingredients return no dedicated
row. The array is AND; each row is an `item`, genuine `currency`, or `choice`
of complete OR routes. `getItemRequirements` visits physical leaves only.
`buildCatalog(fullyMergedSpells)` projects those source/price-aware items with
`spellComponent: {key, material, spells, summary}`. Names and summaries retain
quantity, consumption, aggregate/per-item/manual price scope and qualifications.
`CharacterSheetItemUtils` preserves metadata, and State
`getSpellMaterialCandidates(requirement)` matches physical form, explicit price
floors and positive inventory quantity. Exact source-qualified saved coin rows
and old whole sets remain whole-payment alternatives, never credit for each
new ingredient or implicit refunds. Target-dependent quantities remain manual.

`getSpellMaterialAvailability(requirement)` is pure typed availability, not
inventory-only summation. Genuine reusable currency checks total wallet value
without spending or exchange. Consumed currency uses `deductGold` with integer
copper arithmetic and the existing gp/pp/ep/sp/cp spending order and fractional-gp
change. Insufficient or nonrepresentable amounts fail without mutation. Gold
does not replace a named priced gem or a specially qualified coin.

Spells keeps missing-material permission in an invocation-local context passed
through constraints and staged consumption, never in settings or companions.
Only missing roots are waived; present consumables still decrement through
`consumeItem`. One selected complete payment route is retained and revalidated
after awaits with State/raw-data/generation/character identity; a disappeared
selection cannot silently switch to another item or wallet. Optional currency
requires explicit opt-in.

`commitSpellMaterialPayment({itemIds, costCp})` executes canonical removals then
wallet deduction on a genuinely detached State with independent mutable runtime
maps/hooks. Only successful raw-data changes publish synchronously into the
same live actor, preserving surviving ID-keyed wrappers and canonical removal
side effects. Failure has no live/global/observer/persistence effects.
Simulacrum's unchanged outer journal compensates published deltas after later
save failure without overwriting unrelated writes.
Class-specific focus gates, actor external supplies, and material-exempt casts
remain separate; detached companions never borrow owner funds. Delayed/manual
consumption is not guessed.

### Usable adventuring gear

`getUsableGear()` is the canonical read API for type-`G` items whose entries declare an
Attack/Utilize action or legacy action prose. Every activation has one explicit policy:

- `consume`: Acid, Alchemist's Fire, Holy Water, and Oil variants decrement quantity.
- `deploy-recoverable`: Ball Bearings and Caltrops remain in inventory after deployment.
- `reference-only`: ambiguous gear such as Rope requires confirmation and is never removed.

Combat renders these activations through the quick-use item surface. Derived item powers
carry a stable activation fingerprint; `getItemPowers()` suppresses a power only when its
`itemId + activationFingerprint` matches usable gear, preventing duplicate controls while
preserving unrelated powers on the same item.

### Item Bonuses (tracked separately)
```javascript
_data.itemBonuses: {
    savingThrow: 0,
    spellAttack: 0,
    spellSlots: {3: 1},  // Level → additional slot count
}
```

Raw catalog bonuses are normalized when an item enters state, including signed
strings such as `"+2"` and `reqAttune`. State-owned recalculation applies
non-armor `bonusAc` and saving-throw bonuses only while the item is equipped
and, when required, attuned. Equip, attune, remove, and load all rebuild these
totals. `syncEquippedAcState()` is the sole inventory-backed armor/shield writer:
it reads raw equipped rows, projects each material once, and folds a shield's
authored `bonusAc` plus its projected material delta into the numeric
`_data.ac.shield.bonus`. Inventory render/update flows delegate to that state
path, so a first render repairs stale saved snapshots without a migration or a
last-writer race. Armor and shield bonuses stay out of `_data.ac.itemBonus`,
which remains the Ring/Cloak-style bucket.

Magic weapon bonuses are THREE separate fields on the item:
- `bonusWeapon`: general bonus (applies to both attack and damage)
- `bonusWeaponAttack`: attack-only bonus
- `bonusWeaponDamage`: damage-only bonus

### Magic-item effects and powers

Catalog items use the existing `effects[]` lifecycle for passive mechanics. `addItem()` normalizes high-confidence prose-only passives into the same schema; item-owned alternative AC formulas use `{type: "acFormula", value, addDex, requireUnarmored}` and are registered/removed with `sourceFeatureId: "item:<inventoryId>"`.

Registration also normalizes older saved rows, merging derived effects without
replacing authored effects. Reconcile on load, equip/unequip (including aliases),
attunement and replacement. `_isItemEffectsActive(row, effect)` is per-effect:
ordinary effects require equipped plus any required attunement; explicit
`activation: "carried"` effects require possession plus any required attunement,
not wielding.
Use raw `reqAttune` only when normalized `requiresAttunement` is absent: an
explicit normalized `false` preserves materialized waivers such as the Ioun
Blade's bond-borne waiver. Never let a carried
effect activate unrelated equipped-only effects on the same item.

Item-triggered ongoing effects use ordinary custom active states. A clock
effect stores `metadata.itemEffectExpiresMinute` and expires when the
shared game clock advances; do not also convert it to combat rounds.
Prismatic Resistance instead uses the existing combat state countdown
and manual dismissal when turns are tracked externally. The item's
charge/action is committed only after the player declares the damage type
and the current action and item are revalidated. Neither path writes
directly to the cached item defense collection. Do not project unconsumed
potion defenses as worn-item traits.

The curated registry matches exact source-qualified item/variant identity.
Warning's DMG initiative effect is carried; XDMG's is additionally conditional
on the weapon being within reach. Its DMG `conditionImmunity:surprised` effect
uses `unlessIncapacitated`, so it bypasses permanent defensive-array
registration and is evaluated live by both condition display and admission.
Natural-sleep exceptions, alarm and nearby allies remain DM-adjudicated; do not
infer sleep provenance or mutate other actors. Eyes of the Eagle uses the
ordinary conditional `skill:perception` advantage pipeline, never a standing
passive adjustment. `CharacterSheetWarningEagle.test.js` drives actual catalog
expansion, raw/normalized/legacy rows and native initiative/skill/condition
consumers.

`combat:*` item effects share the live State projection
`getItemCombatEffectStatuses()` / `getItemCombatEffects()`; Inventory delegates
its combat bucket to it, and `getItemDefenses()` reads it rather than stale
cached combat effects. Typed suppression metadata (`suppressOnDamageUntilTurnStart`,
`suppressWhenImmobile`, `suppressWhileIncapacitated`, `suppressionConditions`)
keeps Cloak of Displacement's source-specific rules beside its registry entry.
Persisted `item.combatEffectStates[effectType]` separates damage suppression from
manual external-effect suppression. Actual `takeDamage()` arms the former before
temporary HP absorbs damage; native `applyTurnStartEffects()` resets it. The
explicit Combat turn-start button resets only this item state, never healing or
other feature benefits. Item eligibility is still the shared equip/attune gate.
`renderCombatEffects()` determines emptiness from the rendered panel, not
active bonuses: suppressed items still need their restore controls.

Sentinel's unconditional `skill:perception` advantage feeds normal skill rolls
and passive scores. Spellguard's `combat:disadvantage:spellAttacksAgainst` goes
only to incoming-defense readouts, never the wielder's d20 aggregates. Incoming
attacks belong to another actor, so Combat states the handoff instead of claiming
to alter its dice. `CharacterSheetItemIncomingDefenses.test.js` covers real
DMG/XDMG entries, damage/temp HP/immunity, live condition differences, reloads,
native turn reset and independent external-effect suppression.
Page `_pApplyDamage()` refreshes `renderCombatEffects()` alongside its initial
HP/condition refresh, including temp-HP-only hits. Keep this targeted refresh
when editing the intake pipeline; a full Combat render can discard pending
choices. `CharacterSheetDamageIntake.test.js` guards the canonical entry point,
not a test-only manual render after `takeDamage()`.

Active mechanics are normalized into `itemPowers[]`:

```javascript
{
	id: "spell:fireball:phb:5",
	name: "Fireball",
	kind: "spell", // "spell" | "ability"
	actionType: "action", // "action" | "bonus" | "reaction" | "onHit" | "other"
	chargesCost: 5,
	spellName: "Fireball",
	spellSource: "PHB",
	castLevel: 5,
	description: "Cast Fireball at level 5 from Staff of Power.",
	isDestructive: false,
}
```

`getItemPowers({activeOnly})` is the shared read API for Inventory, Combat, and Play Mode. It adds current charge balance and explicit unavailable reasons for unequipped, unattuned, or undercharged items. `invokeItemPower(itemId, powerId, {confirmed})` is the sole charge transaction; destructive powers require confirmation before mutation. `attachedSpells` and named entry blocks with unambiguous activation prose are derived automatically. Ambiguous bespoke prose remains reference-only rather than receiving a misleading control.

Current generic coverage includes attached spells with charge costs, action/bonus/reaction/on-hit named powers, shared item charge pools/recharge display, alternative unarmored AC, and conditional save advantage. Staff of Power, Gae Bolg, and Robe of the Archmagi are the regression fixtures in `CharacterSheetItemPowers.test.js`.

The Pearl of Power uses the source-qualified `slotRecovery` power transaction,
including on-person confirmation and ordinary/Pact selection. DMG can convert
an expended higher slot into a temporary ordinary level-3 slot; XDMG cannot.
`recoveredAsLower` counts converted deficits to prevent a second claim. Normal
casting and pip consumers spend temporary slots without clamping them away.

Winged Boots use `timeBank` (DMG) or `durationMinutes` plus charges (XDMG), not
passive flight. Timed speed is excluded from Inventory's cached speed bonuses
and merged live in State. `advanceGameTimeMinutes()` settles expiry and bank
recovery; `onDawn()` separately restores dawn uses/recharges. Inventory exposes
explicit elapsed-time and dawn declarations. Keep altitude/descent manual,
never substitute wall-clock time, and do not count rest time twice. See
`CharacterSheetItemRecoveryFlight.test.js` and the component/spellcasting docs.

### Item materials (TGTT)

An item may carry `material: {name, source}` — a **non-destructive reference** to one of the
128 `itemMaterial` entities. The base item is never mutated; `getItems()` runs
`projectItemMaterial()` for each row. For an individual weapon's damage,
project the matched inventory entry only, not the full list per weapon.

```javascript
{
	name: "Longsword",
	dmg1: "1d8",                                   // base — never rewritten
	material: {name: "Darkmetal", source: "TGTT"},
}
// getItems() -> {dmg1: "1d10", dmg2: "1d12", penetration: 2, weight: 5.95, property: ["V","H"]}
```

- **Use `state.getItemRaw(id)`** whenever you need the *unprojected* item. Previewing a
  candidate material against an already-projected item is a bug (it double-applies).
- Material effects are **structured data** (33 `type` values). Many carry an `appliesTo` gate.
  Shield Protection is an axis, not an independent `bonusAc` effect: rigid shields add
  +1 at Protection 18–20 or +2 at 21+, while `shieldFlexible` allows Bonus Action
  donning/doffing instead. Project AC without rewriting the ordinary shield bonus.
- Axes are **tri-state**: `number` / `"na"` (cannot apply) / `null` (Varies).
  `magicCapacity` also accepts `"infinity"` / `"-infinity"`.
- `CharacterSheetMaterials.stepDamageDie` uses the **11-step ladder** (`1d4 … 3d10`) with
  negative steps. Sheet upgrades delegate after extracting the bare die. Keep the fallback
  in `js/itembuilder/itembuilder-composition-rules.js` aligned with Parser: Item Pack uses
  those pure helpers without loading the Sheet, Parser or an installed catalog.
- ⚠️ `_data.ac.armor` / `_data.ac.shield` are snapshots stamped at `equip()` time.
  `_onItemMaterialChanged()` must call `_refreshEquippedAcSlots()` or an equipped item's
  material change never reaches AC / Dex cap / STR penalty.
- Gated by `settings.enableMaterials` plus five sub-toggles (`materials_weightFromDensity`,
  `materials_recomputeValue`, `materials_magicCapacity`, `materials_penetration`,
  `materials_degradation`).
- **Magic Capacity** counts magical effects against the material's MC budget:
  `countMagicalEffects` → `getMagicCapacityStatus` → `rollMagicalInterference`.
  Counting reads **`getItemRaw()`**, never the projection — a material's intrinsic
  properties are what the item *is*, not enchantments placed into it. Bonus families
  (`bonusWeapon` + `bonusWeaponAttack` + `bonusWeaponDamage`) collapse to one.
  `passed = d20 >= 15 + over`; failure rolls d8 on the interference table, and overloaded
  items are re-checked after every short/long rest via `notifyOverloadedItemsOnRest`.
  Of the five `magicCapacityRules`, only `freeEffect` and `dcRiseThreshold` are automated;
  `opposedStatesCountAsOne` and `makerForeknowledge` are advisory, with the manual ±1
  `material.mcAdjust` as the escape hatch.
- **`EFFECT_HANDLING` is the authoring↔consumption contract.** Every effect type is registered
  with a `consumer` (`projection` / `modifier` / `roll` / `power` / `reference`) and a note
  saying what actually happens. It exists because the alternative failed silently: 34 of 72
  materials once carried an effect that normalised cleanly, rendered a tidy sentence in the item
  modal, and changed no number anywhere. ⚠️ **Adding an effect type without registering it fails
  `CharacterSheetMaterialEffectHandling.test.js`**, which walks all 72 materials. `reference`
  means "deliberately a DM call" and is capped by that test — pushing past the cap forces the
  question to be argued rather than assumed.
- **`degradation` and `instability` are siblings, matched by one shared `_matchesTrigger`.**
  Degradation hurts the **item**; instability hurts the **carrier**. Same trigger vocabulary
  (`{on: "attackRoll", natural, alsoOnCriticalHit}` / `{on: "damageTaken", damageType}`), same
  `materials_degradation` sub-toggle, same offer-never-apply doctrine. Instability effects are
  `{type: "selfDamage", damage, damageType}` or `{type: "save", ability, dc, onFail}`; self-damage
  goes through `takeDamage` so the carrier's own resistances apply.
- ⚠️ **`damageTaken` triggers are fired from `charactersheet.js`, not the combat hook.** The
  post-attack hook only ever passes `attackRoll`. For a long time nothing passed `damageTaken` at
  all, so Rimeglass's authored fire degradation was matched-but-unreachable. Damage-triggered
  reactions now come from `_pOfferMaterialDamageReactions()` on the Damage flow. That flow's
  damage-type prompt is also driven by `getMaterialReactiveDamageTypes()`, not just by the
  character's resistances — otherwise a character with no defenses can never provoke one.
- ⚠️ **Raw item vs projected item is the single most common material bug.** A material's numbers
  land on the *projection* (`applyToItem`), so any accessor that reads `invItem.item || invItem`
  cannot see them. This bit `getEffectiveItemBonuses().critThreshold`, which reported 20 for an
  Orichaline katana while the projected item said 19 — on the combat tab, not just in export.
  Read the delta from `projectItemMaterial(item)` rather than re-deriving it from the axis, so
  `applyToItem`'s clamps and degradation's `zeroedAxes` come along.
- ⚠️ **Material crit and the `Critical: Spiked` upgrade are independent sources.** They must
  combine exactly once (20 − 1 − 1 = 18). Comparing them instead of summing silently drops the
  material's point whenever an upgrade already took one. Clamp after both, never inside one.
- ⚠️ **Two vocabularies describe armour category and neither is going away.** The 5etools
  catalogue uses `type: "HA" | "MA" | "LA" | "S"` (sometimes suffixed, `"HA|XPHB"`); the
  custom-item builder writes `type: "armor"` with a separate `armorType: "heavy"`. Code that
  knows only one silently ignores half the inventory — that is how Adamantine's damage reduction
  came to do nothing on every hand-built plate. Use `CharacterSheetState.getArmorCategory(item)`.
- ⚠️ **Every projection field needs a matching inverse in the item builder.** `applyToItem` writes
  numbers onto the item; `itembuilder-core.js`'s `_deprojectLegacyProjection` subtracts them back
  out. `thrownRangeDelta` shipped without one, so a Skyshard dagger gained 20 feet of thrown range
  on *every* round trip, permanently. The inverse runs in the opposite order to the projection
  (projection scales then shifts; de-projection unshifts then undivides). If the projection is
  lossy, register it in `_getLegacyDeprojectionAmbiguities` instead of reversing it.
- **`getMaterialEffects(item, material)` resolves internally now**, like `applyToItem` /
  `getMaterialNotes` / `getPenetration`. Before, a forgotten second argument returned a fully
  populated *empty* shape, indistinguishable from a material with no effects.
- ⚠️ **A test that touches materials without `setItemMaterialCatalog` does not test materials.**
  Items store a `{name, source}` *reference*; the entity lives in the catalog. With no catalog,
  `resolveMaterial` returns `null` — the same answer as "this item has no material" — so every
  effect silently evaporates and the test passes against an arbitrarily broken implementation.
  Two sessions each concluded Adamantine's damage reduction was unimplemented this way; it was
  working the whole time. `resolveMaterial` / `resolveResonance` now record unresolved references
  (`CharacterSheetMaterials.getUnresolvedReferences()`) and **`poolSize` tells you which bug you
  have**: `0` means the catalog never loaded and *every* material is dead; non-zero means this one
  reference is bad. Load the real brew from `homebrew/TravelersGuidetoThelemar.json`.
- ⚠️ **`item.attachedSpells` is a dict far more often than an array** (~343 vs ~84 in the
  shipped catalog). `will` / `other` / `ritual` hold arrays directly; `daily` / `charges` /
  `limited` / `rest` nest one level further under a use count (`{"1e": [...]}`); and a
  sibling `ability` key holds a bare **string**, not spells. `charactersheet-inventory.js`
  both copies the dict from the catalog onto matched items (`:166`) and *constructs* it for
  custom items (`:4044`). Read it via `CharacterSheetMaterials._flattenAttachedSpells`,
  which collects only strings living **inside an array** — covering every shape in one rule
  and excluding `ability` for free. Assuming an array here caused a real crash that took out
  the material picker, the inventory row render and the rest flow at once.
- **`state.getMagicCapacityStatus` is a guarded choke point.** It try/catches and returns
  `null`; all three callers (picker preview, `_renderItemRow`, `notifyOverloadedItemsOnRest`)
  already treat `null` as "no capacity to show", so one unfamiliar item costs a badge rather
  than a whole render. Don't add try/catch to the render paths instead — that hides bugs.
- An effect's authored `note` **replaces** the generated summary unless it carries
  `"noteMode": "qualifier"`, in which case it is appended. `grantsAction` is exempt.
- **`getSummary(material, item)` is item-aware — always pass the item.** It gates each axis
  by the same rule `applyToItem` uses (`Dmg`/`Crit`/`Pen` → weapon, `AC` → armour, `MC` →
  always). Omitting `item` lists everything, which reads as nonsense in a picker row: a
  longsword used to advertise `Mithril — AC 18`. `applyToItem` matches — no `critThreshold`
  is written onto armour, where nothing rolls against it.
- **The material picker is a filter-first disclosure list, not a hover preview.** 65 options
  means search leads: an auto-focused filter box matches name, category, summary **and** note
  text; each row is a native `<button>` whose expanded panel holds the diff and the *only*
  Apply button on screen. One category group is always open. Never reintroduce hover preview
  — it cannot work on touch.
- **Inventory-row chips carry an accessible name, not just a `title`.** Build them with
  `getMaterialBadgeAriaLabel(material, item)` and `getMagicCapacityAriaLabel(material,
  status)`; never let a chip's meaning live only in `title=`, which is mouse-only. The
  glyphs (`⚙ ✦ ⚠`) are `aria-hidden` — a screen reader otherwise announces "black
  four-pointed star" — and ratios are spelled "4 of 6", not "4/6".
- ⚠️ **The `✦` capacity chip is a `<button>`, not a click-handled `<span>`.** It opens the
  Magic Capacity modal, so it needs tab order, Enter/Space and a focus ring. Its UA styling
  is reset in CSS (`font: inherit; background: none`) so it sits flush with the inert chips
  beside it, and under `pointer: coarse` all three chips share a 44 px minimum.
- **Risk is derived from `degradation`, never from a material name.**
  `getRiskFlag(material)` returns `null`, `{tier: "degrades"}` or `{tier: "destroys"}` —
  `destroys` only when the authored block sets `destroys: true` (today: Ordinary Glass alone).
  It renders in the picker row *and* as the first element of the detail panel, ahead of the
  numbers that made the material tempting. Adding a sixth degrading material needs no code.
- **Every material apply and clear raises an undo toast** via `_offerMaterialUndo(itemId,
  prior, label)`. Capture `prior` **before** mutating; `null` is a legitimate value and
  reverting must restore the *absence* of a material. The host toast dismisses itself on any
  click inside it, so the Revert button can never swap itself into a "Reverted" label — fire a
  second short toast to acknowledge, or the revert lands silently.
- ⚠️ **Status colours must read `var(--cs-<sem>-text, var(--cs-<sem>, …))` and tint with
  `color-mix()` off the same token.** Semantic ink on a tint of its own hue fails silently:
  change the fill hue elsewhere and text and background move together, so the chip still looks
  deliberate while dropping under AA. `--cs-*-text` is theme-scoped in
  `charactersheet-modern.css` (darker in day, lighter in night); collapsing the chain to one
  token, or hardcoding an `rgba()` tint, reintroduces the bug.
  `CharacterSheetMaterialsContrast.test.js` reads the real tokens and guards every pair.
- **The MC breakdown must never print raw property names.** `_BONUS_KEY_LABELS`,
  `_ABILITY_KEY_LABELS` and `_SPEED_KEY_LABELS` translate them via `_labelKeys`; an unmapped
  key falls through verbatim on purpose, because hiding it would make the detail line
  unreconcilable with the count beside it.
- **A dormant condensate affinity distinguishes reachable from unreachable.** If the item kind
  can host the affinity's role it says "switch its role to claim it"; if it cannot — a
  rootstone sword, authored for a protective layer a weapon has no slot for — it says the
  affinity never applies. Never phrase an unreachable role as a condition the player could go
  and satisfy.
- **Picker sort metrics must return `null`, never a stale base number.** `getSortMetrics(item,
  material)` nulls an axis the item kind cannot express (AC on a longsword) *and* an axis the
  material cannot move — a price quoted per scale or marked `isPriceless` leaves the item's own
  value in place, so ranking on it would file every priceless material under "cheapest".
  `null` sinks to the bottom of the sort; the material stays eligible. `∞` is `Infinity` and a
  suppressor is `-Infinity`, so both sort naturally.
- **An explicit sort flattens the list.** Sorting and category grouping answer different
  questions; a "best damage" ranking split across eight collapsed headers ranks nothing.
  `getSortOptions(item)` gates which axes are even offered, on the same item-awareness rule
  `getSummary` follows.
- ⚠️ **The picker's empty state must branch on `getMaterials().length`.** "Nothing fits this
  item" and "the catalog never loaded" are indistinguishable from inside the modal, and the
  default message blames the item for what is really a homebrew-loading failure.
- ⚠️ **Picker rows need `flex-wrap`.** A row carries a name, a summary and up to two
  `white-space: nowrap` chips; at 390px they cannot share a line. Without wrapping the summary
  collapses to one word per line *and* the chips overflow the modal. The summary needs a
  flex-basis (`14ch`), not `auto`, or it is crushed instead of dropping to its own line.
- **Do not put a destructive control under the modal's ✕.** The clear-material trash used to
  sit directly beneath it; it is now a labelled `Remove` button beside the material's name,
  with a second in-context one inside the expanded detail panel.
- **The picker carries its own glossary.** `MC`, `MC ∞`, `MC −∞`, `✦`, `Pen`, `Crit` and the
  condensate roles are vocabulary this feature invents; outside the 678-line rules document the
  collapsed `<details>` at the foot of the picker is the only place they are defined. Adding a
  new abbreviation to a row means adding it there too.
- ⚠️ **Only upgrades authored `isMagical` count toward Magic Capacity.** Most upgrades are plain
  smithing — Balanced, Brutal, Sharpened, Silvered, Masterwork, the armour proofings — and
  counting all of them filled items up with craftsmanship before a single enchantment landed.
  Magicality is data on the entity, never inferred from effect shape (Balanced grants +1 attack
  and is mundane; Enchanted grants +1 spell attack and is not — the shapes are identical) and
  never a hardcoded name table (which would miss every homebrew upgrade). Flagged today: the
  three site upgrades Enchanted / Magical / Arcane, all 39 `GS:*` gemstone powers, and the four
  brew `AU` tags that grant damage resistance. *Gem Socket* is a fitting, not magic; the gem set
  into it is counted separately.
- **`applyItemUpgrade` snapshots `isMagical`, so the hot path never hits the catalog.**
  `_recalculateItemBonuses` runs on every equip toggle. Saves written before the field existed
  carry nothing, so `getMagicCapacityStatus` injects `CharacterSheetUpgrades.isUpgradeMagical`
  as a resolver — snapshot flag first, catalog second. It reads the resolver off `globalThis`
  rather than importing it, so materials keeps no hard dependency on upgrades.
- ⚠️ **Magicality fails open.** An upgrade that resolves to nothing counts as NON-magical. The
  opposite default would let a missing brew silently overload every item a character owns.
- ⚠️ **`item.damage` is a display string FROZEN at add-time.** It is written only in `_addItem`
  and in custom-item creation, and nothing rewrites it — `projectItemMaterial` writes `dmg1`. Any
  surface that reads it shows a modified weapon's *printed* damage forever. Use
  **`state.getEffectiveWeaponDamage(itemId)`** instead: it reads the projected item and folds in
  `getEffectiveItemBonuses`, so materials, die steps and flat upgrade bonuses all land. Returns
  `null` when there are no dice — render nothing rather than inventing a line.
- ✅ **`getEffectiveItemBonuses` returns NUMBERS and exposes folded totals.** Item data authors
  bonuses as signed strings — all 190 `bonusWeapon` values in the site catalogue are `"+2"`-style,
  as is every `bonusAc` and `bonusSpellAttack` — so `(eff.bonusWeapon || 0) + (eff.bonusWeaponAttack || 0)`
  used to concatenate and report `"2200"` for a +2 weapon with three upgrades. The derivation now
  coerces every numeric field (unparseable → `0`, never `NaN`).
  **Read `totalAttackBonus` / `totalDamageBonus`, not the parts:** `bonusWeapon` applies to BOTH
  axes, and twenty-one call sites across four modules each had to remember that. The per-axis
  fields remain for anything that genuinely needs one axis. An unknown id still returns `{}`, so
  `|| 0` guards and `() => ({})` test stubs hold.
- **`getEffectiveWeaponDamage().display` excludes damage riders; `displayFull` includes them.**
  The inventory row renders riders in their own warning-coloured chip and would print them twice
  otherwise. `isModified` compares against the **raw** entry, not the projected one — comparing
  against the projection makes a material's die step look standard.
- **`CharacterSheetUpgrades.getUpgradeSummary(upgrade)`** is the single one-line description of
  what an applied upgrade does (`"Balanced: +1 attack"`). Extracted from an inline builder in the
  inventory renderer because the row badge, the hover and the picker all need the same sentence.
- ⚠️ **Bootstrap's global `.badge` is a 2.5rem circular puck with no background** (`border-radius:
  50%`, `min-width: 2.5rem`, and `-warning` / `-info` / `-default` define no `background` at all).
  Multi-word labels render as stretched empty ellipses. Item-row upgrade badges therefore use
  `.charsheet__item-upgrade-badge`, not `.badge badge-warning`; the three item modals carry a
  scoped override instead. Do not "fix" the global — the rest of the site depends on it.
- ⚠️ **A materialled / upgraded / socketed item is NOT a catalog hover target.** It is no longer
  what `items.html` describes, so `isCatalogItemHoverTarget` returns false for it and it falls
  through to `buildItemInlineHoverEntry`. `_addItem` copies `entries`, so the printed prose is not
  lost. **`hasCatalogItemIdentity` is the separate predicate** for "does this resolve in a loaded
  catalog" — an item can have an identity while no longer being what that entry describes, which
  is what lets the inline entry end with an `{@item}` link back to the printed version.
- ⚠️ **A plain catalog item must keep taking the catalog path.** This is the regression to guard
  when touching hover routing: verify a pristine item side by side and confirm it still renders
  the full statblock, not the inline entry.
- ⚠️ **Never hand-roll `{@item …}` for an item name — call `buildItemHoverNameHtml`.** The Combat
  tab did, and so opted out of the whole routing above: custom weapons got a link resolving to
  nothing, modified ones got the pristine catalog entry. Only pass it something that IS an item —
  a feature or spell attack resolved against the item catalog is just a different broken link.
- **State publishes itself as `globalThis.__csState`** from its constructor. The item hover
  builders in `charactersheet-class-utils.js` are pure statics called from a dozen render sites
  with no state reference, and they need `getEffectiveWeaponDamage` / `getItemMaterialEntity`.
  Mirrors `__csMaterialCatalog` / `__csResonanceCatalog`. `window.charSheet` exists but is
  explicitly labelled a debugging handle — do not build on it.
- ⚠️ **Several upgrade `notes` are authored self-labelled** (`"Brutal: Reroll max damage dice…"`),
  so `getUpgradeSummary` strips a redundant `"<name>: "` prefix before prepending the name.
  Without it the hover read `"Brutal: Brutal: Reroll…"`.
- ✅ **Exploding dice are authored, not name-checked.** `explodingDamageDice: true` on the catalog
  entity flows descriptor → merge → aggregation → `getEffectiveItemBonuses.explodingDamageDice`,
  so homebrew can grant it without code. Boolean descriptor props merge by **OR** (a later plain
  upgrade must not revoke it), unlike the numeric props, which sum. `_explodeDamageDice` in
  combat mutates a `_parseDamage` result in place — total, animation groups and roll log all
  update for free. It touches ONLY the weapon's own roll (riders/sneak/Doubleshot are separate
  `_parseDamage` calls), skips maximized rolls (Destructive Wrath *sets* max, doesn't roll it),
  is bounded by `maxExplosions`, and refuses `sides < 2`. Crit dice are already doubled into
  `rolls` before it runs, so one pass explodes them correctly with no double-explode risk.
- ⚠️ **A single-valued picker closes on apply; a multi-valued one must not.** A material is one
  field, so `showMaterialPickerModal` closing is correct. `showUpgradePickerModal` is a *list*
  editor — a weapon takes several upgrades — so it rebuilds its body in place via `renderBody()`
  after every apply / remove / unsocket and exits only through an explicit **Done**. The
  consequence is structural: nothing in that body may be captured before the build. The eligible
  list, the applied list, `getTotalGold()` and the socketed gemstones are recomputed inside
  `renderBody()`, and the cost-bypass choice — whose checkbox is destroyed on each rebuild — is
  mirrored into an `isOverrideSticky` closure flag and re-rendered back onto the box. Bind the
  click delegation to the `content` element that `renderBody()` **empties** rather than
  replaces, or the handler dies on the first rebuild.
- **A re-rendering list cannot use zebra stripes.** Once the upgrade picker rebuilds in place, an
  alternating fill means a row changes colour merely because the list above it grew, which reads
  as a state change that did not happen. Rows separate via an inset hairline instead.
- ⚠️ **Bootstrap's global `.badge` is a 2.5rem circular puck** (`border-radius: 50%`,
  `min-width: 2.5rem`) built for single-digit counters, and `.badge-info` / `-default` /
  `-warning` / `-secondary` / `-success` define **no background at all** — white text on
  transparent. Multi-word tier labels ("1st Tier Weapon") therefore rendered as giant empty
  ellipses. The character sheet's modals scope a pill-shaped, ink-on-tint override; reuse it
  rather than reaching for the global class.
- ⚠️ **The MC headline modifier is `--overloaded` / `--suppressing`; the inventory badge's is
  `--over` / `--suppress`.** They are different elements with different vocabularies, and
  writing `.charsheet__mc-headline--over` (which matched nothing for as long as it existed)
  is the exact mistake to avoid.
- ⚠️ `addItem()` **stacks same-named items**, so a material applies to the whole stack.- **Elemental condensates** (`materialCategory: "condensate"`, 18 of them) are **role-gated**:
  the affinity's mechanics only fire while the material occupies its own role
  (`strikingSurface` / `protectiveLayer` / `focus`). Only weapons are ambiguous, so only
  weapons get a role selector. The **instability is never gated**. Override via
  `state.setMaterialRole(itemId, role)`; read the resolved one with
  `CharacterSheetMaterials.getActiveRole(item, material)`.
- **Draconic Domain Resonance**: the four dragon materials carry a `draconicResonanceSlot`
  effect; the wielder picks one of **18** resonances (9 Fear + 9 Safety) via
  `state.setDraconicResonance(itemId, {name, source})`. The choice lives at
  `item.material.resonance`, so swapping the material voids it. Once chosen it **replaces**
  the "May carry 1 …" note, typed `drawback` for Fear and `passive` for Safety. Resonances are
  shared reference data, not a browsable entity — `globalThis.__csResonanceCatalog` on the
  sheet, `globalThis.__craftingDraconicResonances` on `crafting.html`.
- **Dragon Blood's Twelve Uses are already implemented** as variant spell components in
  `charactersheet-spells.js` (`_pChooseComponentUses`), backed by the four
  `Distilled Dragon's Blood` items with `usesPerCasting` 1–4. Do not rebuild them.
- **Ioun Sand makes any item an Ioun host**, detected by the material's structured
  `doubleNumericProperties` effect (never by name). `getIounHostPolicy` applies
  `_applyIounMatrixOverlay` *on top of* its four detection layers. Matrix capacity is the
  positive whole-number `item.material.quantity`: one incorporated unit is one seat. This is
  composition data, not inventory stack quantity. Quantity-less saves migrate to one, or
  adopt a legacy positive `iounSettings` count. A matrix grants no bonus of its own —
  `perStone` is zeroed and `grants` emptied unless the base layer reported
  `isBonusDeclared`.
- **The doubling is materialised onto the stone row**, mirroring `_recomputeIounHostBonuses`:
  `_recomputeIounMatrixDoubling` captures pristine values in `stone.iounMatrixBaseBonuses`
  (with a `__hostId` key so only the responsible host unwinds it) and always reads *from* the
  capture, so it is idempotent. `getIounMatrixDoubledProps()` derives every `bonus*` channel
  from `ITEM_SCHEMA_EFFECT_ADAPTERS`, expands per-ability saves/checks, and includes
  structured `reach`; nonnumeric effects and inverse thresholds remain single.
- **Capacity reductions are previewed and confirmed.** Newest seats are displaced first;
  their stones remain bonded and functioning in orbit. Removing/swapping the material uses
  the same preflight. Reconciliation restores orphan captures, deduplicates cross-host seat
  references, and is rerun after load, late catalog arrival, and material-setting changes.
- **`CharacterSheetState.isIounFragment` is name-based and load-bearing in exactly two
  places**: a matrix never doubles a fragment, and Ioun Crystal's `freeEffect` MC rule belongs
  to fragments alone (enforced generally by
  `CharacterSheetMaterials._isMcRuleFormApplicable`, which matches a rule's `appliesTo`
  *form* against the item name). Ioun Geodes are reference prose only.
- **Degradation is declared, never named.** Five materials carry a `degradation` block
  (Stone and Flint / Obsidian / Duststone step Damage down, Rimeglass zeroes Protection and
  Critical on Fire damage, Ordinary Glass is destroyed on a nat 1 *or* a crit). The three
  `effect.type`s are `damageStepDelta`, `zeroAxes` and `destroy`.
- ⚠️ **Degradation is summed into the material's own axes before projection**, not layered
  after it: `applyToItem` adds `damageStepDelta` to `material.damage` and steps the die
  ONCE, because stepping twice rounds differently through the ladder's off-ladder rungs.
- **Nothing is auto-applied.** The `materialDegradation` post-attack hook only offers; the
  player confirms. It is scoped to `ctx.attack.sourceItem.id` (the weapon actually swung),
  excludes spell attacks, and skips already-destroyed items.
  `state.degradeItemMaterial` / `repairItemMaterial` / `getShortRestRepairableItems` are the
  state API; `offerShortRestRepairs()` is called from `charactersheet-rest.js`.
- `materials_degradation: false` suspends the **effect** but keeps the recorded stacks, so
  toggling it back on restores the degraded numbers exactly.
- **Object Durability and Magical Interference are `variantrule` entries in the brew**,
  allowlisted in `extract-rules.js`, rendered on `crafting.html` only. ⚠️ The interference
  table is a **mirror** of `CharacterSheetMaterials.MAGICAL_INTERFERENCE_TABLE`; a drift
  guard in `test/jest/CraftingItemMaterials.test.js` pins them together.

Full documentation: `docs/charactersheet/21-item-materials.md`.

## NPC Exporter

**Files**: `charactersheet-npc-exporter.js` (pure converter), `charactersheet-export.js` (dialog).  
**Docs**: `docs/charactersheet/18-npc-export.md`  
**Tests**: `CharacterSheetNpcExporter.test.js` + `.matrix.test.js` + `.materials.test.js` + `.realsaves.test.js` (contract tests against a corpus of 24 full saves in `npc-exports/`; auto-skips when those untracked fixtures are absent)

### Key Method: `convertStateToMonster(state, options)`

**Output format**: 5etools homebrew monster JSON. Key structural requirements:
- **AC**: `[{ac: 15, from: ["Chain Mail" | "Unarmored Defense (Monk)" | "natural armor", ...]}]` — from `getAcBreakdown` / equipped armor, not hard-coded `"armor"`
- **HP**: `{average: maxHp, formula}` — average is max HP; formula uses primary class hit die + CON
- **Size**: `["M"]` — array
- **Spellcasting**: class slots and/or pact magic + separate innate block (`will` / `daily`)
- **Multiattack**: synthesized when Extra Attack / attack count ≥ 2; Extra Attack trait suppressed
- **pbNote**: character proficiency (CR is advisory only)
- **save / skill / initiative**: always **effective** values (`getSaveBreakdown().total`,
  `getSkillMod`, `getInitiativeBreakdown().total`), never canonical. A save prints when
  proficient **or** when it differs from the plain ability modifier; a skill prints when
  proficient **or** bonused. Homebrew skills are keyed `"endurance|TGTT"` (hoverable via
  `Renderer.monster.getSkillsString`, knowingly outside the bestiary schema). `initiative`
  appears when its numeric bonus differs from bare DEX or it has a roll mode.

Persistent NPC defenses read `getDefenseBreakdown({includeActiveStates: false})`
so manual and source-qualified upgrade grants survive without temporary states.
The default breakdown still includes active states for existing consumers.
TGTT Blessed is registered by the shared upgrade descriptor, not exporter-only
armor-name inference. Never promote overlapping resistances to immunity.

Initiative reads canonical `getInitiativeRollMode()`, including active-state
effects. State normalizes explicit passive item advantage/disadvantage independently
of numeric initiative bonuses. Baseline wear/attunement/orbit gates are allowed;
activated powers or additional conditional gates remain nonpermanent.

Sanitize options with `getSanitizedExportOptions` (presentation, defense mode, unarmed policy, feature mode/picker, CR mode/estimator, legendary, name suffix, CR breakdown, **level signal**). Playable mechanics and the DMG-style estimator are defaults for NPCs, including preferences without a presentation mode. Explicit Complete/Compact choices and manual selections remain honored. Playable starts from complete rules: proven represented folds go to `report.reductions`, while unproven build-only acquisitions move verbatim to source/feature-attributed warnings without inferring application. Unresolved live-use grants and unique procedures stay visible. Known-caster lists use canonical class semantics rather than saved preparation flags. Companion profile defaults to Complete and bypasses NPC pruning and named-quantity targeting. Keep `crEstimator` independent of `crMode` and the retained manual value. `includeLevelSignal` defaults **false** — the out-of-fiction "Level Signal" trait is opt-in (forced on by `includeCrBreakdown`, which has nowhere else to put its note). **`includeCustomModifiers` defaults true** (smart leftover **Additional Effects**; bookkeeping filtered). List picker rows via `listExportableFeatures(state)` (features **and** feats).

Resolve casting ability through `_getExportSpellAbility`: a saved `"inherit"`
is an ownership instruction, never a schema ability or an implicit Intelligence
choice. An unresolved or rolled caster remains dynamic. Runtime companion
projection explicitly gives known cantrips level zero without modifying saved
rows, which legitimately omit that field.

Resolve `@spell` references inside complete feature/item procedures as well as
spellcasting blocks. Unique source repairs are reported; unknown or ambiguous
identities become readable unresolved references rather than dead hovers.
Traverse entry properties without replacing their parent objects: resource and
source ownership are held in WeakMaps keyed by those entry identities.

`buildExportDocument(state, options)` returns `{document, report, validation}`:
owner, linked companions, optional custom items, and source metadata. Use it for
every dialog destination; preserve `convertStateToMonster` for single-actor
runtime callers. Detach raw State/catalogs before any lazy getter. Do not call
live `toJson()` or `getCompanions()`. `getCompanionSourceUids()` uses the same
record/setup admission as assembly, so dismissed/pending companions do not load
irrelevant templates. Exact EFA/TCE/RHW descriptors supply scaling; actual source
creatures supply remaining procedures. Missing required templates fail visibly.

Preserve EFA/TCE command/lifecycle differences and shared-owner Arcane Jolt.
Retain unknown additional source actions/reactions when scaling known ones.
Missing required setup is a warning/report omission, never an invented choice.
Actor snapshots hydrate on the detached owner with frozen/spent state; invalid
or recursive envelopes fail instead of falling back. Generic records use their
stored/scaled values. Fixed HP formulas and legitimately missing companion
CR/alignment/actions are locally valid; real schema rules remain unchanged.

Assign deterministic source-qualified names with bidirectional `@creature`
links. Register every preview creature using a deep cache copy. Editable-brew
save stages metadata, all creatures, and items in one `pSetEditableBrewDoc`;
Save as copy rewrites both link directions and allocates new IDs. Repeated
overwrite reuses its own copied companion, never an unrelated collision.
Local validation explicitly reports existing non-core skill schema deviations.
Owner/defender prose must distinguish the owner's command, initiative, PB, and
death from the companion's. Foreign-subject detection cannot require an existing
`it/its`: “The defender perishes if you die” needs an explicit owner too.
Feat ASI-dependent DCs resolve from that feat's unique recorded `choices.ability`;
missing choices remain formulas with warnings, never class-stat guesses.

`presentationMode` defaults to **complete**, including legacy preferences.
Complete retains full feature entries and partial/nonnumeric riders without
the compact pipeline's importance/count/text caps. Manual selection is an
explicit restriction, has no hidden 64-ID cap, and preserves an empty selection.
Entries-only features appear in the picker. Never substitute runtime
`profile: "companion"` for complete NPC presentation.

Compact keeps shorter prose but exposes a conservative full-source recovery
report via `getExportReport(monster)`. Reports are held outside schema objects;
each row names the entity/source, reason, and complete sanitized entries.
The dialog displays every warning through disclosures, offers Copy/Download
report, and downloads the report alongside compact JSON. The Save dialog stays
open so its report remains available. Conversion/item-assembly errors prevent
copy/download/save; no stale-success fallback is allowed. Equipment lists and
nested entry objects are valid content, not inert item prose.

Compact importance filtering has no second count/ranking cutoff. Otherwise
classifying an unrelated activation can remove a passive upgrade or trigger.
`_getActivationSectionFromText()` returns `"trait"` for an explicitly free
primary rule; only `"action"`, `"bonus"`, and `"reaction"` mean paid economy.
Do not treat every truthy classifier result as an activation cost. Late
refiling uses source ownership, or the first clause for synthesized entries,
and never demotes an actual attack line because of its subordinate rules.

Voice normalization names the bearer when third-party subjects would make
`it/its` ambiguous. Project level gates before changing source pronouns.
Psionic reaction headers retain their trigger, and mode concentration metadata
retains its numeric duration. Sentence splitting preserves `vs.` and common
measurement abbreviations. A referenced class-feature option inherits a unique
DC from its source parent's resolved formula, with class/source/level identity,
not an unrelated spellcasting score.

Resource resolution indexes all same-name descriptors and prefers stable
feature/feat/resource/acquisition ownership before exact names. Canonical and
synthetic maxima/recharge precede stale `feature.uses`; never fuzzy-match a pool
to a passive feature. `_ENTRY_RESOURCES` records actual emitted pool coverage,
so deselected or filtered features cannot silently hide their pools.

`_ENTRY_FEATURES` preserves source feature ownership for progression. Resolve
class level by exact class/source or a unique class name (TGTT can acquire
PHB/XPHB definitions); absent/ambiguous ownership stays unresolved. Project
future clauses and eligible upgrade rows within authored HTML sections and
paragraphs **before** compact normalization removes level qualifiers. Never
flatten the entire HTML description early. Upgrade selection uses the latest
eligible threshold, and range/damage replacements require a unique relevant
target. Multi-benefit announcing sentences survive. Do not revive name-only
feat/Rage/Reckless templates. A still-gated automatic-success clause must not
delete an unresolved percentile procedure.

Resolve explicit DC formulas before generic injection, with feature-ID ownership.
Do not inject over an existing dynamic DC or consume the rest of a spell-save
sentence. Bearer formula resolution must preserve third-party subjects such as
target AC. `_getItemChargeLabel()` shares structured capacity/current labels
between Special Equipment and item powers; Ioun absorption uses spell-level units.

`getJesterPerformanceBonus()` delegates to canonical `getSkillMod("performance")`.
Its dependencies must not call the full feature calculator: stance skills read
`_getActiveStanceEffects()`, and Intimidation/Bond calculations share the pure
`_getFuryOfTheWiseBonus()` projection. Otherwise derived Performance from
Intimidation recurses through Jester DC calculation.

Weapon projection retains `buildAutoAttackFromWeapon()` classification, including
UI `typeCode`, and uses `getAttackAbilityBreakdown()` for saved-row damage as well
as accuracy. Mastery output requires the canonical access/selection result;
source-item metadata is not a fallback grant. Resolve a named weapon against its
selected `baseItem` when needed. The shared `getWeaponDamageDie()` honors an
occupied shield hand without mutating `handsUsed`; `getEffectiveWeaponDamageProfile()`
fills missing dice from an exact loaded base-item identity before cached display
damage, while preserving explicit custom dice. Companion-item composition reads
the same profile. Do not compare inventory-only dice against a Monk's attack:
the real Combat projection also includes Martial Arts and upgrade steps.
The inventory/hover `getEffectiveWeaponDamage()` call disables the profile's
`allowLegacyDisplay` fallback. Without canonical/base-item dice it returns null,
preserving an unstructured display's damage type and already-written bonuses
instead of treating that frozen string as a fresh composable die.
Hybrid strikes come from `getBloodHunterHybridEffects()` and carry an explicit
form condition; `_mintFormUnarmedStrike()` must never borrow another attack's hit.

Weapon actions retain nested source rules rather than treating one extracted die
as coverage of a whole procedure. Mandatory nondamaging replacements suppress base
damage and damage riders; optional effects preserve the ordinary choice. Prose
riders must be automatic and have unambiguous scope. `emittedDamageRiders` tracks
actual output before source retirement; never delete a feature merely because
a theoretical rider was constructed. `enabled: false` on a conditional modifier
does not remove the conditional rule from the statblock.

`attackActionAllowances` belongs to its source-feature attack, including required
states, not generic Extra Attack. Divine Fury is first-hit raging damage, not
an independent row. Divine Strike uses canonical `weaponDamageRiders` choices;
TGTT/XPHB acquisition resolution requires a loaded class catalog. The real-save
gate seeds that catalog so missing harness data cannot masquerade as an invalid
saved choice.

Ordinary NPC spellcasting uses canonical `getSpellcastingClassBreakdown()` cards
and `_isSpellAttributedToClass()` source-qualified attribution, including object
and UID owners. Exact spell identities and spell-specific abilities survive;
unresolved ownership is reported, not assigned a guessed best mental score.
Rolled casters retain their formulas. Native levels come from detached catalog
projections, never mutations of the save. Unique source repairs are reported;
ambiguous editions remain unresolved.

Ordinary slots are emitted once, Pact slots separately with their own recovery,
and empty upcasting pools survive. List-only levels require `slots: 0`, since
missing slots renders at will. Known access is distinct from preparation;
unprepared spellbook spells stay in a footer and rituals use the canonical
eligibility resolver. Innate routes separate ability, owner, and rest/day pools;
ritual-only grants stay ritual-only. Material waivers require explicit metadata.
Item UID `#N` cast levels are display metadata, not part of the source.

Restricted casting features are retained through the full feature projection
after compact cleanup; `_normalizeAbilityTextForNpc(..., {preserveRules: true})`
provides voice normalization without destructive rule-sentence stripping.
Respect manual scope. A spell name in a roster is not full coverage of its
source feature's costs or restrictions, nor proof that a same-name resource was
spent. Spell-block resource coverage uses `_ENTRY_RESOURCES` stable IDs.

Item source procedures are protected through compact cleanup by the scoped
`_activeItemRules` map. `_getNamedItemEntryChildren()` retains flat rules,
full nested entries, `additionalEntries`, and a named procedure's following
sibling table; it has no child-count cap. Normalize before any compact pass can
copy/fold an entry, and restore the full source afterward. Never deduplicate
independent procedures by their first sentence alone. Full weapon source rules
cover passive properties; independent actions still receive their own entries.

`getGemstoneDescriptor()` exposes the resolved catalog entity's full `entries`.
`getGemstoneEffects()` supplies the active host identity and gates. Export one
host-qualified procedure and use attack pointers, not repeated summaries.
Missing full source entries produce explicit report diagnostics in both modes.
Source-backed poison procedures preserve edition differences and delayed/save
outcomes; fallback facts are narrowly source-qualified. Consumable lists are
uncapped.

Use `_mapExportEntryStrings(..., {isContentOnly: true})` for prose normalization
of structured entries: only content branches are traversed. Rewriting metadata
such as `type: "entries"` corrupts real-schema validity.

### Runnability (v10)
The compaction passes described below apply to compact presentation.
The block is written to be *run*, not read: numbers instead of formulas, hovers wherever
a term exists, prose only where it adds something.
- `_resolveAbilityFormulas` annotates ability modifiers, proficiency bonus and their
  compounds with the resolved value. Compounds are stashed behind a `\uE000` placeholder
  before the bare rules run so an operand is never annotated twice. Never use a control
  character (`\u0001`) for a stash — ESLint's `no-control-regex` rejects it.
- `_enrichHoverTags` / `_tagCapabilityTerms` tag XPHB actions, `Opportunity Attack`,
  `Unarmed Strike`, `Difficult Terrain` (case-free, sentence casing kept as display
  text), `{@feat}` on feat trait names and `{@optfeature}` on maneuvers. **Must stay last
  in the chain** — any pass matching entries by plain-text name breaks once names are
  tagged. Each written tag is masked immediately or a shorter vocabulary entry nests
  inside it (`{@action {@action Opportunity Attack|XPHB}|XPHB|…}`).
- `_dropSupersededQuantityClaims` keeps the improved value when a base rule and a
  subclass rule state the same quantity; runs **after** `_consolidateShapeshiftEntries`.
- `_collapseParallelOptionLists` detects a menu by shape (3+ `{@b Label.}` blocks with a
  shared opening/ending and one short varying middle) and folds it into one sentence.
- `_condenseRosterClause` retains every procedural sentence; hovers do not replace
  ally reactions, rolled bonuses, durations, or costs.
- `_resolveConditionalFeatureReferences` answers "If it has its X feature…" against
  `state.getFeatures()` instead of leaving the DM to check.
- `_dropFlavourLeadSentences` drops a lead only if it has no number, no tag, no
  mechanical or duration vocabulary, **and** nothing after it reuses a noun it
  introduced, **and** the remainder does not open with "To do so". That dependency test
  is the whole safety margin — without it the pass eats real mechanics.
- `_orderTraitsForReading` sorts traits into standing passives → resource pools →
  triggered → rosters, stably.
- A new generic resolver can silently shadow an older specialised one guarded by
  `(?!\s*\()`. After adding one, re-check the specialised rules it may have pre-empted.

### Resolved numbers and one home per feature (v11)
- **The "already annotated" guard must match the annotation shape, not "any paren".**
  `(?!\s*\()` rejected `its Charisma modifier (minimum of one)`, leaving ten real
  formulas unresolved across the corpus. A trailing minimum is now merged into one
  parenthetical (`its Charisma modifier (+5, min. 1)`), never stacked.
- **A tag is only written when it can hover.** A homebrew tag always carries a source or
  stays plain text; a sourceless `@spell` is allowed because 5etools resolves it by name.
  Spell tagging requires membership in a real spell list — matching on Title Case alone
  minted `{@spell Attack Or}` out of a mangled sentence.
- **Cross-entry passes run after the merges that create their inputs.** Order in the
  chain: `_mergeSameNameEntriesAcrossSections` → `_foldImprovedEntriesIntoBase` →
  `_dropUnownedOptionClauses` → `_applyCrossEntryQuantityUpgrades` →
  `_trimNonMechanicalSentences` → `_dropSupersededProcedures` → `_refileByStatedEconomy`
  → `_dropInertItemEntries` → `_dropDuplicateItemSpellStubs` → `_tidyEntryNames` →
  `_fixImperativeVoice`.
- **Option menus and base/upgrade pairs split across separate `entries` elements.** A
  per-line pass never sees both halves; gather across the whole entry, then rebuild.
- **Trim by identifying description, not by looking for mechanics.** "It always knows the
  direction to the branded creature" has no number, no tag and no modal, and is a rule.
  `_isPureFlavourSentence` cuts appearance, DM narration and "Describe…" only, and never a
  sentence carrying a number, a tag, or duration/permission/obligation language. Roster
  lines (`{@optfeature`, `{@combatmethod`, ≥2 semicolons) are skipped — splitting a
  semicolon-delimited list into sentences silently truncates its tail.
- **A shared resource pool is not evidence of a specific feature.** Every Sorcerer has
  Sorcery Points; only a level-18 Shadow Sorcerer has Umbral Form. Toggle-derived defenses
  require the *named feature*, not a matching `resourceName`.
- **Metamagic tuning comes from `tunedMetamagics`.** Active vs Passive vs currently-tuned
  is state, not inference. Costs come from the option's own `Cost:` line, and the affected
  spells are a canonical category label — truncating the condition produced "a spell that
  deals a type of damage from the".
- **Lift resolved numbers out of parentheses before stripping nested asides**, or the
  number is destroyed with the aside.
- **`_conjugateThirdPerson` must not re-inflect.** `[aeiou]s$` exists for "gas" → "gases";
  without a `[^aeiou]es$` guard it turned "perceives" into "perceiveses". Adverbs belong
  in `_SUBJECT_ADVERBS` (so the verb after them is found), not in the keep-set.
- **A default Unarmed Strike is filler; a monk's is not.** `_getMultiattackAction` picks
  the best weapon attack unless an unarmed strike out-damages all of them.

### Weapon damage must come from the sheet's own breakdown (v21)

The exported flat on a weapon line is **`abilityMod + base + feature + item`** from
`state.getWeaponDisplayDamageBreakdown(attack)` — the same helper the combat tab, play mode
and the sheet header render from. Two rules follow, and both have tests.

- **Never fold `state` / `rage` / `hybrid` from the breakdown.** Those are situational, and
  the v15 rider system already prints them as conditional clauses on the same line (`plus 2
  damage while raging`). Folding `.total` hides the condition *and* double-counts.
- **`getWeaponDisplayDamageBreakdown` reads `sourceItem`, not `_sourceItem`.** The exporter's
  own convention is the underscored name; `_attackMatchesWeaponBaseItems` is not. Pass an
  attack shaped like combat.js's `autoAttack`: `{id, name, abilityMod, damageBonus, properties,
  range, sourceItem}` where `damageBonus = eff.totalDamageBonus + (item.customDamageBonus||0)`.

**Two traps this replaced.**

- **`CharacterSheetUpgrades.increaseDamageDie(damageDie, steps)` returns the die and nothing
  else.** `"2d6+15"` comes back as `"2d8"` — flat bonus, damage type and rider clause gone,
  silently. Extract the bare die (`/^\s*(\d+d\d+)/`) before calling it. The sheet's two
  callers already pass bare dice; the exporter was the sole misuse.
- **`state.updateAttackFromWeapon()` is legacy and the exporter is its only production
  caller.** It folds `customModifiers.damageBonus` — dead save data (`setCustomModifier` has
  zero callers in `js/`, present in 10 of 24 corpus saves) — and knows nothing about named
  `"damage"` modifiers or weapon-scoped item bonuses. Use it for `name` / `abilityMod` /
  `properties` / `range` / the base die; **never for the damage total**.

Both branches of `_getMergedAttacks` must stay in step, including reading
`eff.totalAttackBonus` / `eff.totalDamageBonus` rather than raw `eff.bonusWeapon*`. No corpus
character exercises the first branch, which is precisely why it silently drifted.

### Materials and upgrades reach the statblock (v22)

Materials and upgrades are stored as **references** and resolved at read time, so anything
that reads `getInventory()` / `_data.inventory` sees the *base* item. That was both reported
bugs: the statblock had no material awareness at all, and `buildCompanionItems` bundled an
item measurably weaker than the block was built from (Angelic Plate AC 18 vs 21, Cataclysm
`2d6` vs `2d10`).

- **Read the projection, never the store.** `getItems()` for material projection,
  `getEffectiveItemBonuses(id)` / `getEffectiveWeaponDamage(id)` for upgrade composition.
  There were 21 sites independently re-deriving a weapon's total; do not add another.
- **`CharacterSheetMaterials.getMaterialEffects(item, material)` does NOT resolve its own
  material.** Called with one argument it returns a fully-populated **empty** shape instead
  of throwing, so a forgotten `resolveMaterial(item)` is indistinguishable from a material
  with no effects. Always `getMaterialEffects(item, Materials.resolveMaterial(item))`.
  (`applyToItem`, `getMaterialNotes` and `getPenetration` *do* resolve internally — the
  inconsistency is the trap.)
- **Routing follows the standing doctrine.** Roll-affecting effects go on the **attack
  line** (penetration, crit threshold, magical/silvered tags, the damage-type *option*,
  material riders); save/check advantage folds into the `Resilience` trait with
  per-source attribution; non-roll properties go to `Armor Traits` or the bundled item's
  `entries`. `CharacterSheetMaterials.EFFECT_HANDLING` is the routing authority and an
  exporter test fails when a type has no home.
- **`requiresProperty` is a hard gate**, not an availability hint — Stout Blackwood's crit
  die exists only on a Loading weapon. `getMaterialEffects` enforces it only inside its
  `grantsAction` case, **never** for `bonusCritDamage`, so the exporter's own gate is
  load-bearing.
- **Penetration is an AC mechanic** (near-miss), *not* resistance-piercing. The in-app
  glossary at `charactersheet-materials.js:1892` said otherwise until `9dbdc5b9`; all three
  places that describe it are now pinned by tests, on both sides.
- **Bake, then describe.** Bundled items carry baked numbers and no `material` /
  `appliedUpgrades` refs — `additionalProperties: false` forbids them and a reference is
  inert (or double-applies) on a receiving instance. Provenance survives as `entries` prose.
- **Multiattack scores the rendered attack**, summing every `{@damage}` clause on the
  finished line (once-per-turn riders excluded), because `attack.damage` holds only the
  weapon's own die. Also fixes monks, whose Unarmed Strike row omits the ability modifier.

### Material riders say what they do (v23)

Three semantics the sheet pinned in `9dbdc5b9` that the exporter had guessed at. All three
were **latent** — no corpus character carries the materials or the feat involved, so the
regenerated 24-character corpus moved zero characters. Output diffing could never have
found them.

- **"One additional weapon damage die" is one die**, not another copy of the expression: a
  maul rolling `2d6` adds `1d6`. `CharacterSheetCombat._getSingleWeaponDie` is the
  authority. On 1-die weapons the wrong arithmetic gives the right answer, which is how it
  shipped and why a fixture must be chosen that can distinguish the hypotheses.
- **A die granted BY a crit is not doubled by that crit** (Brutal Critical precedent). The
  statblock has to say so, because prose that omits it reads both ways and there is nobody
  to ask.
- **`noRangedDisadvantageInMelee` is `reference` on the sheet but mechanical here.** The
  sheet has no positional model, so it can never impose the disadvantage this suppresses;
  a statblock reader knows where the creature is standing. This exporter is the effect's
  one legitimate consumer, and the same applies to the identically-shaped
  `ranged:noDisdvantageInMelee` (Crossbow Expert) — both route to one attack-line sentence.
- **A registered modifier is not a delivered modifier.** Measured: a character holding
  Crossbow Expert aggregates **nothing** for `ranged:noDisdvantageInMelee`; the effect never
  reaches `namedModifiers`. Read `globalThis.FeatureEffectRegistry.getFeatEffects(name,
  source)` instead — it keys on the same authored data, so any feature granting the effect
  is picked up rather than one hardcoded name.

### A material power's action economy is authored, not inferred (v24)

`getItemPowers()` carries an authored `actionType` on every material-granted action. Read it;
do **not** infer the economy from the power's prose.

Five of the nine `grantsAction` effects in the brew declare one (Tideglass and Stormprism
react, Smokestone is a bonus action, Sunprism an action, Ashglass reacts). None of their notes
*says* so, because the field is right there — they state the trigger instead ("When an attack
hits you..."). A prose scan therefore returns `null` for all five, and they file as traits.

- **`"special"` is filler, not data.** The accessor emits `actionType: act.actionType || "special"`,
  so `"special"` means the brew declared nothing. Fall back to prose there — that is how
  Yellowwood's Flurry still reaches the bonus-action section off its own wording.
- **`isReferenceOnly` is a statement about the *sheet*, not about the rule.** It means "no
  button can express this" (Yellowwood's Flurry rides on the Attack action). A statblock
  reader is not a button. Do not use it to suppress an economy.
- **The `requiresProperty` gate is applied upstream only for `grantsAction`.** `getMaterialEffects`
  checks it at `materials.js:513` inside that case and nowhere else, so a consumer of
  `bonusCritDamage` must check the property itself.
- **`getNamedModifiersByType("damageReduction")` is ordering-sensitive.** It returns `[]` when
  the material catalog is set *after* `loadFromJson`, and the real modifier when set before.
  Any headless probe must call `setItemMaterialCatalog` first or it will measure a phantom.

### Armour tier has two vocabularies — always resolve, never read a field (v26)

`CharacterSheetState.getArmorCategory(item)` is public and understands both shapes:

- catalogue armour — `type: "HA" | "MA" | "LA" | "S"`, usually **no** `armorType`
- item-builder armour — `type: "armor"` with `armorType: "heavy" | "medium" | "light"`

Reading either field alone mis-reads half the inventory, and each half looks correct to whoever
tests it. This produced two mirror-image bugs in the same week: the sheet's DR gate read only
`type` and dropped DR on every custom plate; the exporter read only `armorType` and printed
heavy-tier DR on catalogue *light* armour and on adamantine *weapons*.

Two rules that follow:

- **Return `null` for non-armour and treat it as a real answer.** A tier-scoped note
  ("Adamantine (heavy)") is not true of a sword. Treating "unknown" as "applies" is what put
  armour prose on a weapon.
- **Never fall back to the first entry of a tiered list.** `fx.damageReduction` is authored per
  tier (Adamantine: heavy-3, medium-2). A `|| list[0]` fallback hands light armour a reduction
  the material never grants — inventing a defence, which is worse than omitting one.

**Use the gate, do not re-derive it.** `CharacterSheetMaterials.damageReductionApplies(item,
armorType)` is the single implementation; `CharacterSheetState._materialDamageReductionApplies`
delegates to it. The sheet's *note* path was ungated until v27 and so printed every authored tier
on every item — a plate reducing by 3 *and* by 2, and a longsword reducing damage at all — while
the modifier path beside it gated correctly. One subsystem granted one number and explained
another. Any new reader of `fx.damageReduction` must call the gate rather than loop the array.

Note why it survived review: with no gate, catalogue **heavy** armour still printed the right
number, because heavy is authored first. The case anyone checks first was the one case the defect
could not touch — and no character in the 24-save corpus carries a DR-bearing material at all, so
regeneration moved nothing either. A corpus proves only what it contains.

### A drawback goes where the benefit is (v25)

When the exporter prints a conditional benefit on an attack line, the condition that removes
it must go in the same parenthetical. Emberglass's fire-damage option shipped for two versions
without its suppression clause, because that text lives on the *bundled item* — and only
custom items are bundled, so a character wielding a catalog item saw the upside and nothing
else. A statblock reader has nobody to ask, so a split conditional is indistinguishable from
an unconditional one.

Two narrow helpers, both on the attack line:

- `_getInstabilityBackfireClause(sourceItem)` — reads
  `CharacterSheetMaterials.getInstabilitySpec(material)` and emits a clause only for a
  structured `{trigger: {on: "attackRoll", natural: [...]}, effect: {type: "selfDamage"}}`.
  Damage-triggered instabilities (Magmaheart) are excluded: they are not a consequence of the
  attack being made.
- `_getAffinitySuppressionClause(sourceItem)` — reads
  `sourceItem._materialEffects.condensate.instability` (free text) and emits only when it
  matches `/\bsuppress/i` and `isActive !== false`. Most of the eighteen authored
  instabilities are table calls about the item; printing them all would bury the two that are
  combat facts.

Two traps worth carrying forward:

- **`consumer` is a category, and a category-level test passes vacuously.**
  `condensateInstability` is declared `consumer: "power"` in `EFFECT_HANDLING`, so a test
  asserting "every consumer has a home" was green while the type reached no power channel at
  all. Name the mechanism **per type**, at least for consumers where a type can be forgotten.
- **`_getSafeInlineText` output still passes through the entry normaliser**, which rewrites
  `"; "` before a capital into `". "` (exporter line ~5459). Any clause appended after a
  semicolon must start lower-case or it will be cut into its own sentence.

### Pin the mechanism that works, not the one that looks responsible (v26c)

A guard is only worth what its RED verification proves. When pinning that a material's damage
reduction is stated once, the obvious culprit was the authored-vs-derived `if`/`else` in
`_getMaterialNoteClauses`. Making it **additive** — the exact mistake being guarded — left the
count at **1**. The real protection was elsewhere: `_getArmorTraitBlock` dedupes on the lowercased
description.

Two lessons:

- **RED-verify against the mechanism you believe in.** Had the test passed without that check, it
  would have "guarded" a branch that was never load-bearing while the actual protection stayed
  untested.
- **A dedupe must key on the form it renders.** That one keyed on the raw description but rendered
  with terminal punctuation stripped, so `"...by 3"` and `"...by 3."` were two notes. Any
  normalisation applied at render time must also be applied to the key.

And state a dedupe's ceiling in a test: text-identity dedupe collapses a duplicate, **never a
paraphrase**. It cannot substitute for one derivation having one surface.

Related: a channel that returns `[]` today makes a double-report guard pass vacuously. Assert both
channels are live before asserting the count.

### A helper written while looking at the bundle will be scoped to the bundle (v27)

Three separate material defects have now had the same shape: the code path reached **custom /
bundled** items and silently skipped catalogue ones. v25 (suppression text), the provenance
warning (v27), and the tier note before v26 all failed this way.

The cause is structural, not careless. `buildCompanionItems` is where item-shaped work naturally
gets written, and it is gated three times over — `_isCompanionItem`, a `tagged.has(name)` check,
and a `!tagged.size` early return. Anything added inside it inherits all three gates whether or
not that scope was intended.

**When adding item-level logic, ask which of those three gates should apply.** If the answer is
"none", it does not belong inside that loop.

Related: `resolveMaterial` returns `null` for an unsatisfiable reference *and* for an item with no
material. Any consumer that treats a bare `null`/`[]` as "nothing to do" cannot tell a healthy item
from a broken one — read `CharacterSheetMaterials.getUnresolvedReferences()`, whose `poolSize`
separates "catalog never loaded" (0) from "bad reference" (n).

### Route an effect by what it does, not by what published it (v28)

`getItemPowers` publishes every material-granted power on one channel, with
`actionType: "special"` standing in for "the brew declared no economy". Reading a section off
the prose is a reasonable fallback, but it silently defaults to `trait`, and two of the brew's
nine granted actions are riders on the wielder's own attack rather than separate things to do.

Both landed in Traits, where an attack-affecting effect is unfindable mid-combat — and one of
them, Deathglass's "one target damaged by **this item**", was worse than misplaced: a trait
belongs to the creature, not to a weapon, so the referent pointed at nothing. Putting the
rider on the attack line resolves it for free.

Two rules worth reusing:

- **Gate a re-route on "where would this have gone otherwise?"** Claiming only powers that
  would have become traits makes the change provably unable to steal a reaction or an action.
  A predicate that asked "is this rider-shaped?" alone would have been free to hijack a
  properly-sectioned power.
- **Key suppression on emission, never on a shared predicate.** Two passes applying the same
  test will disagree the moment one of them has an extra reason to skip — here, an item that
  produces no attack line — and the item ends up described by neither. Record what was
  actually printed and skip that. Same lesson as `provenanceWarned` in v27, hit twice in
  consecutive versions, which is what makes it structural rather than incidental.

Also: `_getSafeInlineText` strips `{}` and will quietly destroy a `{@damage}` tag. Prose bound
for a statblock goes through `_prepareFeatureEntriesForNpc`.

### State a benefit and its off-switch on the same surface (v29)

An effect authored as a pair — a benefit plus the thing that suppresses it — must be
delivered as a pair. Splitting it across surfaces is worse than dropping one half: a reader
who found the benefit has positive evidence they saw the whole rule.

The trap is that the pair usually gets wired **once per surface**, and surfaces are added
over time. The NPC export stated a condensate's drawback on the attack line (v25) and in
the armour block (v26); the third surface — the affinity entry for a `focus`-role item —
had been shipping the benefit alone ever since, for four of the brew's condensates.

Two rules fell out, both reusable:

- **Attach the pair to the entry that states the benefit, not to every entry the source
  produces.** A condensate emits its granted action *and* its affinity into the same
  section; attaching the drawback to both prints the rule twice, adjacently.
- **Claim on emission, never on category.** `_getArmorTraitBlock` records the material only
  where it actually emitted a `drawback` note, and the affinity entry skips exactly those.
  Suppressing on "this is armour, so the armour block must have said it" loses the rule for
  any drawback the tier filter dropped. Third consecutive version to need this (v27, v28,
  v29), which is what makes it structural rather than incidental.

**A harness that never loads the catalog measures nothing.** A material is stored on an item
as a `{name, source}` reference; with an empty catalog every one resolves to `null` — which
is also the correct answer for an item that has no material, so the loss is indistinguishable
from a true negative. Any corpus or probe that reports "no material effects" must first prove
it can see one. Set `setItemMaterialCatalog` (and `setDraconicResonanceCatalog`) **before**
`loadFromJson`, and treat `CharacterSheetMaterials.getUnresolvedReferences()` as the check:
`poolSize: 0` means the catalog was never loaded, `poolSize: n` means that one reference is bad.

**Guard both directions.** The two failure modes are opposites — a gap and a duplicate — so
a test for only one invites the other: silence the duplicate by dropping the clause and the
gap returns. The matrix test asserts `gaps === []` *and* `dupes === []` across every
condensate and every item role.

### Two implementations of one number will drift; pin them to each other (v35)

The NPC exporter recomputes weapon damage from item + material + upgrade rather than
reading `getEffectiveWeaponDamage`. Two implementations of one number, and they had
already drifted once in history. A corpus that checks an export against literals
transcribed *from that export* cannot see this class of error at all — it records the
error as the expectation.

The fix is a cross-implementation guard: walk every character, pair each inventory weapon
with its exported action, assert the dice agree. 28 pairs across 25 saves.

Generalises past the exporter: **wherever a subsystem recomputes a value the sheet already
derives, the cheapest strong test is not "is the value right" but "do the two agree".** It
needs no literals, so it cannot record a wrong answer, and it keeps working as the data
moves underneath it.

### A walk built from silent `return`s needs a floor (v35)

The v35 walk skips non-weapons, missing sheet dice, unmatched actions and untagged damage
— four silent `continue`s. Any one accessor going wrong makes the walk measure nothing and
pass. The floor (`expect(pairs.length).toBeGreaterThanOrEqual(20)`) is what makes the
zero-result case observable, and it RED-verifies against a real mistake rather than an
invented one: `getEffectiveWeaponDamage(item)` instead of `(row.id)` returns `undefined`
silently and zeroes the entire scan.

**A filtered walk asserts two things or it asserts one: what it found, and that it looked.**

### Importing the module is half the seeding; the catalog is the other half (v34)

`getEffectiveItemBonuses` no-ops silently when `CharacterSheetMaterials` **or**
`CharacterSheetUpgrades` is undefined, so a Jest file that omits either import measures a
degraded object with no error. Less obvious, and worse: importing the module still resolves
nothing unless `setItemMaterialCatalog()` is also called. A test can import correctly, load
a real save, and still export as though the character had no materials.

The NPC-export corpus suite did exactly that for its whole life — **4 of 25 exports change**
once the catalog is seeded. The sheet emits an explicit "the material catalog is empty"
warning that a test run simply discards, which is worth remembering: **the codebase may
already be reporting the fault to a channel nobody is reading.**

Seed through **one helper**, never per call site. Eight load sites, two of which remembered
one catalog and none the other, is the predictable outcome of a convention.

### Derive a bound, or it records the day it was written (v34)

An absolute threshold in a test (`length < 400`) silently encodes the state of the world at
authoring time. When the corpus fixture was corrected, that bound failed on content the
export was *right* to have gained — and the tempting fix, raising the number, is the same
error as reclassifying a failing item into a bucket that asserts nothing.

Derive the bound from a sibling quantity whenever one exists (here: the parent attack the
replacement is a retargeting of). A derived bound survives a fixture correction; a literal
one converts every legitimate gain into a false failure and trains people to bump it.

### A classification reachable by neglect is not a classification (v33)

A completeness guard that enumerates categories can be satisfied by moving a failing item
into the category that asserts nothing. `reference` — "deliberately not delivered" — is
exactly that shape, and it needs an **inverse assertion** to survive: every `reference`
entry must be confirmed genuinely absent, so the classification keeps earning itself on
every run rather than being audited once at authoring time.

This generalises past this subsystem. Any manifest with an "intentionally not handled"
bucket has the same hole, and the fix is always the same: assert the negative.

### A minimal fixture can be minimal enough to stop testing the thing (v33)

A mutation that fails to go RED is a finding about the *fixture* at least as often as it is
a finding about the code. A `grantsAction` effect reduced to `{type, note}` lacks
`actionType`, so it is inert for reasons unrelated to the guard — the downgrade mutation had
nothing to break, and the guard passed while the real mechanism went untested.

The remedy is to replay **authored** data alongside the synthetic shape. Synthetic fixtures
isolate; authored fixtures prove the isolation still resembles production.

### Probe absences across every dimension the gate uses (v33)

Five material powers appeared unreachable because the probe swept two item slots and the
gate keys on three roles (`strikingSurface` / `protectiveLayer` / `focus`). All five were
`focus`-role and surfaced correctly once probed there. Nothing was broken.

The rule: before reporting an absence, enumerate the dimensions the gate actually reads and
sweep all of them. A probe that covers a proper subset of the gate's inputs reports false
absences with full confidence — this was the fourth failed control of the pass, all four
sharing one cause: **an instrument that could not reach the case it was judging.**

### Absence is evidence only when presence is demonstrated beside it (v32)

The NPC exporter consumes `aggregateModifiers` in exactly one place — `initiative` —
and turns its `advantage` into a shipped `{"advantageMode": "adv"}`. All other
advantage in a statblock is feature prose carried verbatim (23 of 24 corpus exports).
So a skill-scoped advantage modifier reaching initiative would be a real, visible
defect, and the sheet-side change that made `check:advantage:<skill>` reachable
touched precisely the matching code that decides what initiative also sees.

Scoping is correct: the skill-name branch is gated on `category === "skill"`, and
initiative admits only `check:dex` / `check:all`.

**The general lesson is about how to guard a negative.** Two assertions of the form
"X must not reach Y" are *both* satisfied when Y has stopped listening to everything —
so a negative guard needs a positive sibling proving the channel still carries. This
was measured, not reasoned: severing initiative from `check:all` left the "must not
leak" test **passing on a broken build**, and only the added anti-vacuity leg caught it.

Three corollaries now hold across this subsystem:

- **A guard over absence must be paired with a demonstration of presence** on the same
  channel, or it is satisfied by wholesale breakage.
- **A guard is worth most when written in a different vocabulary from the thing it
  guards.** This one queries from the consumer side (`skill:perception`, then the
  exported block) rather than from the registration string, so reverting the sheet-side
  fix fails it — something the sheet's own tests, written in the registration's
  vocabulary, structurally could not detect.
- **A probe that cannot count to one cannot count to zero.** Two successive probes here
  read "no effect" while their controls were also flat; the reading was worthless both
  times.

**Correction (v35b), and it lands on the bullet directly above.** The sentence that used to
end that bullet — that `customModifiers.skills[skill]` is the value-bearing channel and a
`namedModifiers` entry typed `skill:<name>` "is inert for numeric purposes" — **was false**,
and it was produced by exactly the flat probe the bullet warns about. The two are not
rivals: `namedModifiers` → `_recalculateCustomModifiers()` → `customModifiers.skills` →
`getSkillCustomMod` → `getSkillMod` (fold at `charactersheet-state.js:52650`, and
`getSkillMod` says so at `:11318`). `customModifiers.skills` is the **cache the named entry
writes into**, not an alternative input. ~90 `skill:<name>` registrations exist across `js/`.

A raw `.push()` is inert for **two** independent reasons, and there are **two reader
families** with different sensitivity to them. Totals read the `_recalculateCustomModifiers`
cache; aggregates walk the array directly:

| injection | `getSkillMod()` *(total)* | `getModifiersForType()` *(aggregate)* |
|---|---|---|
| `push({type, value})` | `0` — inert | `0` — inert |
| `push({type, value})` + recalc | `0` — inert | `0` — inert |
| `push({…, enabled: true})` | `0` — inert | **`1`** |
| `push({…, enabled: true})` + recalc | **`5`** | **`1`** |
| `push({…, enabled: false, conditional})` | `0` | **`1`** |
| `push({…, enabled: false, conditional})` + recalc | `0` | **`1`** |
| `addNamedModifier()` | **`5`** | **`1`** |

> **The test is the authority; this table is a transcription.** The executable copy is
> `CharacterSheetModifierReachability.test.js` &rarr; `describe("the two gates a raw
> namedModifiers push has to clear")`. `testing-guide.md` carries a second prose copy.
> If the three ever disagree, the test wins and both tables are stale.

**Correction (v35e): `enabled` is not the universal gate.** An earlier revision of this
section said it was. The two readers gate differently, and the difference is a *policy*, not
plumbing:

- **totals** need `enabled: true` **and** a recalc — `if (!mod.enabled) return;` at
  `charactersheet-state.js:52585`. A `conditional` does **not** get in, even after a recalc:
  a conditional must not silently move a printed number.
- **aggregates** gate on `enabled` **or** `conditional` — `if (!mod.enabled && !mod.conditional)
  return;` at `:53253`. Text-parsed conditionals are registered `enabled: false`, and dropping
  them here double-gated them into invisibility, so the conditional picker never offered them
  (CS-BUG-053). `aggregateModifiers` still refuses to *apply* them without an opt-in.

`addNamedModifier` sets `enabled: modifier.enabled !== false` (`:52120`) *and* recalculates,
which is why the public API works and hand-rolled injection often does not.

So the rule is **match the injection to the reader**:

- asserting a **number** → `addNamedModifier()`, or push `{enabled: true}` **and** recalc;
- asserting **reachability / conditional offering** → push `{enabled: true}` and read back;
- asserting the **conditional carve-out specifically** → push `{enabled: false, conditional}`
  and read the aggregate; expect the total to stay put, because that is the whole point.

Do *not* "fix" a bare push by adding a recalc: without `enabled` it stays inert in both
columns. All 15 raw-push sites in `test/jest/charactersheet/` carry `enabled: true` and are
sound as written — including `CharacterSheetNpcExporter.test.js:1045`
(`push({enabled: true, ...m})`). This repo's committed helpers had it right the whole time;
the ad-hoc probe forgot what the working code already knew. **A throwaway probe is a
reimplementation of a fixture you already have** — grep for an existing injection first.

**The failure mode is distinct from the three before it, and worth its own name.** A no-op
mutation normally yields a *false negative* — "no effect observed." This one went further:
the flat run was promoted into a **positive claim about how the system works**, and then
forwarded to another session as a caution. The same evidence that says *don't trust this
run* reads, if you squint, like *and here is why it was flat* — and the second reading is
unearned. A dead probe explains nothing, least of all itself.

> **A vacuous run may not report an absence; it may report a mechanism. Only the first is
> recognisable as a failure.**

Blast radius was luck, not judgement: zero `skill:<name>` registrations live in
`charactersheet-materials.js` or `-upgrades.js`, so the sibling subsystem the claim was sent
to was unaffected in fact. Had one material carried a skill bonus, the note would have had a
live effect filed as dead.

### A guard covers the sites it is *attached to*, not the family it is *described as* covering (v35d)

The sibling built a real guard for the silent-empty accessor bug: `_warnIfNotItemId`
(`charactersheet-state.js:12909`) warns once per method when an item accessor is handed the
**item** instead of its **id**, a mis-call that returns `{}` or `null` — indistinguishable from
"this character has no such item". It was attached to two lookup sites, `getEffectiveItemBonuses`
and `getItemRaw`, on the stated reasoning that *every one of the family routes through one of
them*.

Measured, with `getEffectiveItemBonuses` as a control that must warn in the same run: of 36
read-only `itemId` accessors, **6 warn and 30 are silent**. The reasoning was sound and the
premise was false.

**`getEffectiveWeaponDamage` is a third, independent lookup site.** It runs its own
`find(i => i.id === itemId)` at `:13114` and returns `null` at `:13115` — *before* it reaches
`getEffectiveItemBonuses` at `:13122`. Delegation that happens after an early return is not
delegation. It now carries the guard directly.

That accessor matters here specifically: it is what the **v35 corpus walk** reads for every
weapon, and its mis-call is one of the three false findings the guard was written to prevent.
Of those three, the guard as shipped caught **one**:

| mis-call | audible? |
|---|---|
| `getEffectiveItemBonuses(item)` | yes |
| `getEffectiveWeaponDamage(item)` | **no** — fixed here |
| `resolveMaterial(item.material)` | **no** — see below |

`resolveMaterial(item, allMaterials)` (`charactersheet-materials.js:268`) *has* a live
complaint channel — `_noteUnresolved` — and the mis-call slips past it, because
`if (!ref?.name) return null` fires first. Three-way probe: a correct call resolves silently, a
genuinely-missing material warns and records, and the mis-call returns `null` with **zero
warnings and zero records**. Left unfixed deliberately: the only cheap discriminator is
"does this look like a material reference", and crafting materials *are* inventory items, so an
item legitimately named `Mithril` would warn falsely. A guard whose false-positive rate is
non-zero is worse here than the silence it replaces.

> **When a guard is justified by "everything routes through here", that clause is a claim about
> control flow and needs measuring like any other. Enumerate the surface and probe it, with a
> control that warns in the same run.**

The RED-verify is the part worth keeping. Two mutations, each failing exactly one leg:
removing the guard call reddens only the warning leg; breaking the lookup so the accessor always
returns `null` reddens only the anti-vacuity leg — and leaves the *warning* leg green, because
the guard runs before the lookup. That second case is the silent-empty failure wearing the
guard's own clothes, and it is why a silence assertion needs a liveness clause on the same call.
**Under the first mutation the six pre-existing tests all stayed green**, which is the
demonstration that the gap was structural rather than hypothetical.

### A delegated guard is only inherited on the paths that reach the delegate (v38)

The v35d lesson above has a second, stronger instance, and it changes what a coverage audit
of a guard is worth.

The sibling later made the guard structural: every `itemId` lookup routes through one
`_findInventoryRow` (`charactersheet-state.js:12956`), so an accessor cannot resolve a row
without passing the check. Independently measured by walking the prototype for methods whose
first parameter is literally `itemId` and calling each with the item object: **84 of 93
audible.** The frame-walk that names the *entry point* rather than the delegate works --
**0 mislabelled**.

But two of the nine silent ones, `getItemDegradation` (`:30280`) and `getMagicCapacityStatus`
(`:30215`), *do* delegate to the guarded `getItemRaw`. They are silent anyway. Spied on the
delegate: it is **reached 0 times**. Both open with feature-flag early returns --
`if (!this.isMaterialDegradationEnabled()) return null;` -- which fire before the lookup.

So this is the `getEffectiveWeaponDamage` defect with a different blocker. There the early
return was on *lookup failure*; here it is on *configuration*. The general rule:

> **A guard inherited by delegation is inherited only on the paths that reach the delegate.**
> An early return of any kind -- failure, feature flag, permission, cache hit -- silently
> removes the guard from that path, and the code still reads as though it delegates.

The consequence for auditing is the sharp part, and it bit both sessions: **audibility can
depend on runtime configuration, so a coverage count is only valid for the configuration it
was measured in.** Two independent records listed these two accessors as guarded; both were
measured with materials enabled. With materials off they are silent, and *were silent before
the refactor too* -- verified by probing the pre-refactor blob rather than trusting either
record. There was no regression; there were two stale numbers that happened to agree.

When auditing guard coverage, vary the feature flags, or state the configuration in the
number. `84 of 93` is not a fact about the code; it is a fact about the code in one setting.

### An estimate that justifies not doing the work is the one to measure (v39)

CS-BUG-170 sat filed-and-open for several sessions behind two written claims, both mine,
both plausible, neither measured:

1. *"Fixing the dedup reorders riders for every character — 45 exports of expectation to
   re-validate."* Measured: the complete fix changes **1 line of 388** across the corpus.
   Wrong by roughly 400×.
2. *"Gate removal produced one rider where neither dedup rule should have caught the
   second — unexplained."* It was fully explained. Both registrations resolve to
   `sourceName === "Dueling"`: one through the `featuresById` lookup, the other through the
   `|| mod.name` fallback. I had recorded the second as `""` after reading
   `mod.sourceFeatureId` as absent and stopping there, without following the `||` chain.

The second is the ordinary version of a mistake this file already documents — reading a
control-flow claim instead of measuring it. The first is worth its own entry, because it is
the version that costs the most:

> **A cost estimate that argues against doing the work deserves the same scepticism as a
> correctness claim, and it is usually cheaper to measure than to defend.** The script that
> settled it — dump every exported line for the corpus, mutate, diff — took a few minutes
> and already existed in spirit. "The blast radius is corpus-wide" is a measurement stated
> as an intuition.

The tell is structural: an estimate that *blocks* work is never falsified by the work not
happening, so nothing in the normal course of events will correct it. A wrong correctness
claim gets caught by the next test run. A wrong cost claim compounds silently, and each
session that inherits it inherits the conclusion without the evidence.

Two secondary findings from the same fix, both narrow but reusable:

- **Order-independence is one assertion, not two tests that happen to agree.** Reverting the
  dedup half of the fix reddened **1** of the 2 ordering tests — first-wins is *accidentally
  correct* when the better copy is registered first. Testing one order would have exonerated
  the old behaviour half the time. Where the ordering of an input is chosen by another
  subsystem, both orders are the test.
- **A fixture can be too tidy to reproduce the collision it exists for.** My first v39
  fixture gave the two modifiers different `name`s, so they never collided, the dedup never
  ran, and three tests failed. The real collision depends on two `sourceName`s agreeing *by
  two different routes*. Naming both "Dueling" would have passed while exercising a shape
  the sheet never produces.

### Two ladders step the damage die, and a guard is what keeps them apart (v31)

A weapon's damage die is stepped from two independent places and the export adds them:

- a **material** steps it during the read-time projection, via the material entity's
  top-level `damage` axis (13 shipped materials do this — `Steel` +1, `Darkeline` +2, …);
- an **upgrade** steps it via `damageDieIncrease`, applied on top of the projected die.

**The disjointness is deliberate, not structural.** `getEffectiveItemBonuses` resolves the
material and holds its effects (`charactersheet-state.js:12993`) and *chooses* not to add
the step, with a comment saying why — *"damage steps … are baked into the item by the
read-time projection, so re-adding them here would count them twice."* Do not assume the
accessor "can't see" a material's damage; it can, and the double-count is one line away.
Assert `damageDieIncrease === 0` for every die-stepping material rather than trusting it.

**The two ladders differ at exactly one die.** `CharacterSheetUpgrades.increaseDamageDie`
walks `[4,6,8,10,12]` with `Math.min`; `CharacterSheetMaterials.stepDamageDie` walks the
longer Thelemar ladder. At `1d12`: material → `2d6`, upgrade → `1d12` (no-op). A +2 material
puts any d8 weapon on `1d12`, so a `Superior` upgrade there is inert. Declared behaviour,
not fixed — unifying them is a rules call and would break three pinned expectations.

**Test-design lessons, both paid for:**
- A guard filtered on a key **no data has ever used** passed vacuously for versions while
  asserting a premise that was false for 13 materials. Prove the pool is non-empty before
  asserting over it.
- Base a ladder test at `1d4`, not `1d8`. From `1d8` an erroneous extra step **clamps** at
  `1d12` and the broken build passes. The case you reach for first is the one the bug
  cannot reach.
- When a RED-verify fails to go red, suspect the *mutation* before concluding the code is
  safe. Mutating via `resolveMaterial(item.material)` silently returned `null` — the
  signature is `resolveMaterial(item, catalog)`. An unconditional mutation at the same site
  proved the guard was sensitive and the mutation was wrong.

### Bundling sheet-authored items with the export (v20)

An NPC export is a homebrew document (`{_meta, monster: [...]}`), so it may also carry
`item: [...]`. It now does — for **sheet-authored items only**.

- **Predicate**: `item._isCustom === true` (or legacy `source: "custom"`). An ordinary
  catalog add never sets `_isCustom` (`addItem` only *consults* it to suppress
  stack-merging, `charactersheet-state.js:31646`), so this fires exactly for items with no
  home to resolve against.
- **Third-party brew is never copied** — `getExternalItemSources(monster)` names it in
  `getValidationIssues().notes` instead. Copying it would launder someone else's content.
- **The bundle is derived from the finished monster.** `buildCompanionItems(monster, state)`
  harvests `{@item Name|OURSOURCE}` from the converted statblock and intersects with the
  custom inventory. Bundle↔tag set equality is a corpus-wide test. Do **not** "simplify"
  this to iterate the inventory — that reintroduces drift.
- **Items are re-sourced to the NPC's export source** via `_getItemTag`, the single choke
  point for all six tag sites. `_rebuildCompanionItemSource(safeSource)` seeds the
  per-conversion static, beside `_rebuildSpellCastingTimes`.

**Sanitizer landmines** (`_getSanitizedBrewItem`):

- The item schema is `additionalProperties: false` with **111** legal props; a real sheet
  item carries ~68, of which ~17 survive. `ITEM_SCHEMA_PROPS` is pinned against
  `node_modules/5etools-utils/schema/site/items.json` by a test.
- **`typeCode → type` must win over the incumbent `type`.** The sheet stores
  `type: "weapon"`, which the schema's enum rejects. Also renamed:
  `requiresAttunement → reqAttune`, `properties → property`, `damage → dmg1` (never
  clobbering a real `dmg1`).
- Required fields are exactly `name`, `rarity`, `source` — `rarity` defaults to `"none"`.
- **Entries split on blank lines into one array element per paragraph.** `_stripHtmlTags`
  collapses `\s+`, and `\n` means nothing to the renderer; without the split a long magic
  item renders as one wall of text.
- **Numeric `bonus*` fields serialize as strings** for the real item schema; signed
  values and existing string expressions survive. Keep meaningful non-bonus zeros.
- **Nested entries are sanitized recursively without mutating the source.**
  Unsupported `{@itemMaterial}` tags become encoded crafting links using
  `{@5etools display|crafting.html#hash}`. Putting the hash in a third tag argument
  loses the target in the current renderer; assert actual rendered `href`s.
- **Schema validation is a required gate.** `test/util-npc-export-schema.js` registers
  all schemas with canonical in-memory IDs before retrieving the item/bestiary validator.
  Missing pinned dependencies must fail the schema suite, not produce a skipped green.
- **`itemPowers` is intentionally dropped.** The NPC's usable powers are already rendered
  into the monster itself; an item's actives survive as `entries` prose + `attachedSpells`.
  Do not "fix" this.

**The preview must resolve the links the payload promises.** The dialog renders before
anything is saved, so a bundled item exists only as a JS object — the `{@item}` link
resolves against an empty cache and the hover shows **nothing, silently**.
`_registerCompanionItemHovers(items)` (in `charactersheet-export.js`) seeds the cache:

```js
DataLoader._pCache_addToCache({allDataMerged: {item: forCache}, propAllowlist: new Set(["item"])});
```

- Same house pattern as the Ar8 variant-component items and `_registerLoadedHoverEntities`
  in `charactersheet.js` (see the rationale comment there). Synchronous — no first-hover race.
- **Called from `rebuildCompanionItems()`, not once.** The export source is part of an item's
  hash and the user can change it from this dialog.
- **Cache the copy, not the payload item.** The cache wants `__prop: "item"`; the item schema
  forbids it. A test asserts the payload object keeps exactly its schema keys.
- Feature-detects `DataLoader` and swallows throws — jest and headless callers no-op cleanly.
- **Item hashes are URL-encoded** (`hecate's%20dagger_csheet`). `getFromCache` with a literal
  space silently returns undefined; that produced two false negatives while debugging this.

**`getValidationIssues` returns three buckets** — `errors`, `warnings`, `notes`. Only the
first two toast. Informational dependency notices go in `notes`, because Download and Save
both toast whenever `warnings` is non-empty and ~20 of 24 corpus characters cite external
brew.

**TDZ**: in `charactersheet-export.js`, `getCompanionItems` must be declared **above**
`renderValidation` — `pApplySourceConfig()` runs and validates before the button handlers
further down exist.

### Action economy as a superscript mark (v19)
- **Every saved spell already carries `castingTime`** (`"1 action"`, `"1 bonus"`,
  `"10 minute"` — ungrammatical, must be normalised for display). The exporter reads it
  through `_getEconomyMark`, which emits `{@sup {@tip B|Bonus Action}}`. `@sup`
  recursively renders, so nesting `@tip` inside it makes the mark **name itself on
  hover** — that is what lets the notation ship without a legend.
- **Long times print the time, not a letter**: `Ceremony ¹ʰʳ`, `Scrying ¹⁰ᵐⁱⁿ`. The glyph
  carries no space (`10min`) so a superscript cannot wrap mid-mark.
- **Every readable time is marked, including plain actions.** The invariant that buys:
  *an unmarked roster line means the casting time could not be read* — never "probably an
  action".
- **A psionic entry name filed under Bonus Actions / Reactions gets no mark** — the section
  heading already states it. An entry with a long manifestation time is marked, because it
  lands under Actions where nothing else says so.
- **The mark is presentation, never identity.** `_stripEconomyMarks` runs at the head of
  `_normalizeFeatureKey` and `_getAnchorBareName`; without it a marked name normalises to
  `stasis field sup tip 10min takes 10 minutes` and matches nothing.
- **Any pass parsing "a parenthetical directly after a tag" must skip the mark.** Use
  `ECONOMY_MARK_RE_SRC`. Missing this in `_dropSpellOnlyFeatEntries` silently resurrected a
  feat entry that eleven versions of the exporter had correctly dropped.
- **Ordering is load-bearing**: mark first, provenance paren second —
  `{@spell shield|XPHB}ᴿ (Oath Spells)`. `_pickPreferredSpellTag` treats a trailing `)` as
  "carries provenance", so the reverse order spoofs that tiebreak.
- **`RendererMarkdown` has an `@sup` case** that prints the hover title
  (`*Misty Step* (Bonus Action)`) rather than degrading to a mute `B`.

### Representing a manifester as a monster (v18)
- **The published answer already exists.** *The Talent and Psionics* ships 27 author-written
  psionic statblocks (7 disciplines x Talent/Expert/Master, plus 6 named psions CR 7-29).
  None invents a psionics subsystem: all route powers through a `spellcasting` block named
  `Powers` plus ~6 real entries. Match them rather than designing something new.
- **Strain converts to `N/Day`, and the budget is one track, not the maximum.** Manifesting
  an `n`th-order power on a `dD` costs `E[strain] = (n(n-1) + 1) / D`; the sustainable
  budget is `strainMaximum / 3`, because strain effects bite per track (5 in a track is -5
  AC or Disadvantage on saves). Snap the result to the book's three bands - `will`,
  `3/Day`, `1/Day` - because a continuous model emits 8/Day and 6/Day, which appear nowhere
  in the book.
- **A power earns an entry only if it resolves in combat** (attack roll, saving throw, or
  damage). Everything else is a `{@psionic name|source}` roster line.
- **`feature.description` on a `psionicPower` holds only the Range / Manifestation Time
  headers.** Anything reading a power's mechanics must go through `modes[]` (see
  `_getPsionicModes`). Reading `description` does not throw - it silently finds nothing,
  which is how the CR model valued a level 20 psion's whole arsenal at zero.
- **Concentration is a property of the mode, not the power.**

### Level 20, psionics and item banks (v12)
- **`modes[]` is where a psionic power's mechanics live.** A `feature._entityType ===
  "psionicPower"` carries only headers (Manifestation Time / Range / Duration) at the top
  level; without reading `modes[]` seven abilities export with zero mechanics. The
  class-rules feature's `description` is a 28KB HTML blob and must never be printed.
- **`calc.sneakAttack` is an object** — `{dice: "10d6", avgDamage: 35}`, keyed
  `sneakAttack`, *not* `sneakAttackDamage`. Other real rider keys: `smiteBaseDamage`,
  `smiteMaxDamage`, `radiantStrikesDamage`, `brutalStrikeDamage`, `rageDamage`,
  `envenomDamage`, `decayDamagePerStrain`, `timePocketDamage`.
- **A word-level guard must run on tag-reduced text.** `_isStatOnlyItemSnippet` tested
  raw text, so `{@action Magic|XPHB} action` never matched `magic action` and a real
  magic-action item was judged "stat only". Reduce `{@tag Display|SRC}` → `Display`
  first.
- **`_isRestatedSentence` returns false for any `while|when|unless`.** For *item* entries
  the "while wearing it" gate is inherent — strip it before the test, or the item's
  restatement of a resistance already on the block never drops.
- **`_getItemUseSnippet` truncates.** A rule keyed on a phrase late in the item text
  silently never fires; key on early phrases.
- **Wizard capstone spell picks are state-backed.** Spell Mastery is stored in
  `spellcasting.spellMasterySpells` and Signature Spells in
  `spellcasting.signatureSpells`; both reference canonical Wizard spellbook rows.
  NPC export may use these picks when present, but must not invent them for older
  saves. Resilient's ability can still be absent and must not be inferred.
- **A regex backreference cannot match across case.** `/\b([A-Z][a-z]{2,})\s+(\1)\b/`
  never matched `May may` — use two groups and compare lowercased.
- **CR probes must hook the real call.** Reconstructing `_estimateCr`'s arguments by hand
  reports nonsense DPR; monkey-patch `_estimateCr` and let `convertStateToMonster` supply
  them.
- **A corpus diff is the safety net for any "clever" drop rule.** Both bad drop rules in
  v12 passed lint and passed a spot check on the character they targeted, and were only
  caught by diffing all 21 exports.

### Rollable numbers, grammar and honest filing (v13)
- **A bare die is inert prose.** `_tagBareDice` runs immediately before `_enrichHoverTags`
  and wraps every `NdX` (never `d20`) in `{@damage}` or `{@dice}`. Classification reads
  what *follows* first — a unit noun (`rounds`, `Hit Points`) settles it, then a nearby
  `damage`; only then does the preceding clause vote, and a reduction verb (`reducing the
  damage`) vetoes that vote, because "roll a d12 … reducing the damage" rolls something
  that is emphatically not damage.
- **Before adding a numeric-resolution pass, read the existing `compound(…)` rules.**
  Several formula shapes are *already* summed; they were just formatted badly. A second
  summing pass for `N plus its X modifier` double-counted Tignor's Wild Shape AC to 31.
  The fix was `compound(…, {restate: true})`, which emits `18 (13 plus its Wisdom
  modifier)` instead of appending the total to the last operand — the old form asserted a
  Wisdom modifier of +18.
- **`_refileByStatedEconomy`'s action branch must exclude "take a Bonus Action".** Adding
  `takes? an? … action` without `(?!bonus\b)` moved six item entries out of Bonus Actions.
  The bonus branch needs its own `takes? a bonus action` alternative.
- **`_demoteEconomylessEntries` is gated to `{@feat …}` names and `{@item …}` bodies.**
  Class features and psionic disciplines carry authoritative economy in their metadata even
  when the prose never states it; an ungated version demoted real psionic bonus actions to
  traits. A body naming an Opportunity Attack (Sentinel) is a genuine reaction.
- **A stance body needs mechanical-sentence selection, not `_condenseRosterClause`.** The
  generic condenser keeps the *first* sentences, and stance prose always opens on flavour —
  six of thirteen corpus stances printed nothing but "heightens its senses."
  `_condenseStanceBody` strips the economy lead (bolded or plain), keeps only sentences
  carrying a tag, save, advantage, resistance, bonus, distance or extra die, drops the
  universal duration trailer, and **returns empty when nothing mechanical survives** — the
  roster above already names the stance and the name is hoverable. The duration rule is
  stated once in a `{@b Stances.}` block header.
- **Grammar repair must run late.** Subject substitution happens *after* the early prose
  compaction, so `_fixResidualGrammar` is wired both into `_tidyStatblockText` and as a
  standalone `_applyResidualGrammar` pass near the end of the chain.
  - Conjugating a coordinated verb after a finite `it <verb>s` requires refusing to fire
    when a modal or infinitive governs the span, or when the coordinator sits inside an
    **unclosed** parenthetical — otherwise every "or **take** damage" infinitive is
    corrupted.
  - The plural-subject rule (`attacks against it has` → `have`) must match through a
    closing `}`: the plural noun is often the display text of an `{@action …}` tag.
  - The doubled-word collapse must be **name-aware**. `Juen May may cast` collapsed to
    `Juen may cast`, deleting the surname and turning the sentence into a modal; the fix
    keeps the name and swaps the modal (`may` → `can`).
- **Fix a typo in this repo's own homebrew at the source.** TGTT's `methoding` was a
  botched `maneuver` → `method` rename in `homebrew/TravelersGuidetoThelemar.json`, not an
  exporter defect.

### One printing per spell, honest tags and a readable voice (v14)
- **Dedupe spells by name within a level, not by `name|source`.** The same spell arrives by
  two routes (class list, subclass/feat grant) carrying two printings, so `Fog Cloud|PHB`
  and `Fog Cloud|XPHB` both survived — 8 of 24 corpus characters printed a spell twice on
  one line. Prefer the character's edition, then the printing carrying a grant annotation.
- **`surprised` and `concentration` are `{@status}`, not `{@condition}`.** Official data
  has 260 `{@status surprised}` uses and zero condition entries for it. `_sanitizeTagKinds`
  remaps them; `_HOVERABLE_CONDITIONS` must not list them. Verify a term's *kind* in
  `data/conditionsdiseases.json` / `data/variantrules.json` before tagging it — the first
  attempt at this shipped 9 broken hovers.
- **A tag of the wrong kind must be corrected inside `_enrichHoverTags`.** Demoting one
  mid-pipeline hides the entry from passes that match on tags — an earlier version deleted
  a whole trait that way.
- **A scaling ladder is player-facing progression.** `_collapseScalingLadders` keeps the row
  that applies; the numeric resolver had been substituting the character's value into the
  ladder's own *condition* ("when its proficiency bonus **(+5) is +3**"). Runs after
  `_tagBareDice` and **entry-wide**, never per line.
- **A conditional feature gates every defence it grants.** Grouped emission
  (`{resist: [cold, lightning, thunder], note: "(Stormborn)"}`) is the correct shape; a
  test that reads `x.resist[0]` will report a false failure.
- **`_flattenOptionTables` exists because not every table is a progression.** A cost table
  (Font of Magic) or a lookup (Spellsword Technique) has every row live at once, so the
  row-selecting collapse declines it and generic tag-stripping used to destroy it — the
  sorcery-point costs were simply gone.
- **A stated die count is not a roll.** `_resolveStatedDiceAndSpeeds` turns "a number of d8s
  equal to its Wisdom modifier (5)" into `{@damage 5d8}` and "a Fly Speed equal to its
  Speed" into a distance. It takes `calculations`, so feature-derived counts (Rage Damage)
  resolve too, and it runs **before** the dice rules.
- **`_supplySubordinateClauseSubject` scans comma by comma, not by one regex.** The first
  comma is often internal to the subordinate clause, and a single match consumes the
  sentence before reaching the real boundary. Three guards, each earned from a real
  regression: a modal in the *governing prefix* (not the whole sentence) means the bare
  form is already correct; the sentence must refer to the NPC or the clause must name it;
  and a comma-separated **noun list** looks identical to a bare imperative from the left —
  "acid, cold, fire, **force**, lightning" became "it forces".
- **Four independent causes defeated coordinated-list conjugation**, each of which alone
  made the fix look inert: a clause-final adverb read as the governing verb; `it does so`
  classified as a modal when it is a pro-verb for a finite clause; imperative subjects
  supplied *last*, so the coordination lookahead inflected the earlier item in place and
  destroyed the chance to supply "it"; and the `-ly` guard swallowing `apply` in **both**
  `_conjugateThirdPerson` and the shared adverb-run regex.
- **Tag a lone action name only when a coordinated run confirms it.** Two or more action
  names in a run is the signal ("take a Bonus Action to Dash, Disengage, or Hide"); a lone
  `Hide` or `Attack` in prose is too often the ordinary English word.
- **The body uses the short name; the title carries the full one.** `_getNpcReferenceName`
  returns the given name (honorifics kept). One knock-on: the longer name had been pushing
  an item-flavour sentence past truncation, leaving a trailing `:` that a suppression rule
  caught — **an entry disappearing is not proof it was correctly suppressed.**
- **`_ensureTerminalPunctuation` runs after every trim, split and substitution.** Any of
  them can leave a line without its full stop, which reads as a truncation; it also
  collapses the `30 ft..` a resolved distance leaves at a sentence end.
- **Memoize `loadMonster` in the realsaves suite.** Corpus-wide contracts each want all 24
  characters; without a cache the suite went from ~190 s to over 15 minutes.

### Ability prose (compact + hoverable)
- Preserve `{@tags}` through strip/normalize; enrich `{@condition}` / `{@skill}`.
- `_sanitizeInboundTags` strips homebrew sources from **core** condition tags
  (`{@condition prone|TGTT}` breaks the hover) and collapses `{@quickref …|display}`.
- Some features store `description` as a **JSON string**; it is parsed and flattened
  before cleanup so raw JSON never reaches the block.
- **Third-person voice is token-based, not string substitution.** 2nd person maps to
  `§§SUBJ§§` / `§§POSS§§` / `§§REFL§§`; `_conjugateAfterSubject` (skips object position
  and `-ly` adverb runs) and `_conjugateImpliedSubjects` (guarded by modal, infinitive,
  plural-cue and `_hasBareAntecedentVerb` checks) fix agreement once; then the **name is
  emitted on first mention and `it`/`its` thereafter**, `itself` for reflexives.
  *Do not go back to name-everywhere substitution — agreement and pronoun choice become
  undecidable.*
- **Conjugation is vocabulary AND structure, deliberately.** A purely structural rewrite
  (governor test, no verb list) over-conjugated badly — "Strength**s** saving throws",
  "Long**s** Rest", "Radiant**s** damage" — because rules text is dense with verb/noun
  homographs. `_IMPLIED_SUBJECT_VERBS` bounds *what* may change; `_getClauseGovernor` +
  `_NOUN_HOMOGRAPHS` remove the false positives. Preferred failure mode: leave an unlisted
  verb in second person rather than corrupt a noun phrase.
- **`\b` does not work next to `§`.** The placeholders are non-word characters, so a
  `\b` after `§§POSS§§` never matches. Use `(?:\s|$)`. This has caused the same class of
  silent no-op guard bug more than once.
- **Global-regex lead capture is not the sentence start.** With `/g`, a `([^.!?;]*?)` lead
  group begins at `lastIndex`, so an earlier non-matching candidate can hide the clause
  governor. Compute the clause from `(offset, whole)` — that is what `_getLeadClause` is for.
- **Names match by token subset, never substring** (`_featureKeyMatches`). `"rage"` ⊂
  `"aura of courage"` under `includes`, which is how a Paladin got barbarian resistance.
- **Clause splitting is paren- and brace-aware** (`_splitIntoClauses`): `(attuned; orbiting)`
  and `{@dice …}` are single units. Splitting inside them strands unbalanced delimiters.
- **Level-progression tables arrive as rendered HTML** in `feature.description` and are
  collapsed in `_stripHtmlTags` (`_collapseLevelTables`) — list columns accumulate every
  row ≤ level, scalar columns take the latest row.
- **Tag enrichment must be a single alternation pass.** Iterating replacements over a
  sorted name list lets a short name match inside a tag emitted by a longer one
  (`{@spell Mass {@spell Cure Wounds|XPHB}|XPHB}`); one combined `replace` cannot rescan
  its own output.
- Strip level preambles in **both** ordinal (`at 5th level`) and cardinal (`at level 17`)
  form, sentence-initial and trailing; also `Rules Tip: … p166`, `Prerequisite:` (which may
  be its own **unterminated** paragraph), and use-count scaling sentences.
- **Never truncate a long feature.** `_splitFeatureDescriptionSections` splits on the
  renderer's `data-roll-name-ancestor` markers (stripping the repeated `<h3>` heading, or
  you get `{@b Switch Sides.} Switch Sides. …`), then on `<p>` boundaries; each section
  becomes its own `entries` string prefixed `{@b Label.}`. The ~900-char budget only trims
  *within* a section. The old flat 420-char cap silently ate whole sub-sections.
- `_getPlainMatchText` flattens `{@tag …}` to display text **before** classification —
  Retributive Strike's `{@action Magic|XPHB}` never matched a `\bmagic action\b` test that
  only stripped HTML.
- Permanent named-mod immunities/resists fold onto the block; **toggle** defenses (Rage,
  ACTIVE_STATE_TYPES, stances) use bestiary `{…, note, cond:true}` — on `resist`,
  `immune`, `vulnerable` **and** `conditionImmune`.
- **Stances are first-class active effects.** The stored `stanceEffects` payload is empty
  in practice, so `_parseStanceDefenseText` lifts resistances / immunities / condition
  immunities / save advantages out of the description prose and feeds them through the
  same annotation path as Rage. Keep it name-agnostic — no stance is named in code.
- `_ensureToggleAbilityIntegrity` runs after dedupe: every `while <Toggle>` annotation must
  have a defining ability, else one is synthesised from the active-state or stance
  description. A stance with parseable persistent effects is defined even when unreferenced.
- **Conditional damage riders** (`_getConditionalDamageRiders`) append Rage / Demolishing
  Might / Brutal Strike / stand-alone conditional damage to the attack lines that can gain
  them. A conditional modifier whose feature also registered an **unconditional** twin is
  skipped — that bonus is already inside the damage number (Dueling).
- **Feature-conjured weapons** (`_getFeatureWeaponActions`) become real attacks; die,
  two-handed die, damage type and finesse are parsed from prose, and the weapon's name is
  taken from the most-repeated non-generic adjective in the *whole* feature corpus (the
  granting feature says only "melee weapon"; siblings say "shadow weapon").
- **Spell provenance**: `{@spell Mage Hand|PHB} (Telekinetic)`; generic class routes
  (`Wizard Spellbook`, `Cantrips Known`, …) are not annotated. Emitted via the scoped
  static `_spellProvenanceTags`, rebuilt at the top of every `convertStateToMonster` —
  threading it through ~10 `_formatSpellTag` call sites would bury them, and conversion is
  synchronous. `_getSpellProvenanceLabel` must keep returning **plain text**, because
  `_dropRedundantSpellGrantEntries` and `_stripBlockRestatedSentences` key on it.
  `_dropRedundantSpellGrantEntries` removes a feature whose entire content was that grant —
  either because provenance names it, or because every `{@spell}` it mentions is already on
  the block (Fey Touched grants Misty Step into a wizard's spellbook, so no provenance trail
  exists) — but keeps features with real mechanics (Telekinetic's shove survives).

### v6 — attribution, compaction, spell-aware CR
- **Defence attribution**: a folded resist/immunity prints its granting feature —
  `{resist: ["poison"], note: "({@feat Poison Resilience|TGTT})"}`. `note` renders through
  `Renderer.get().render()` and **does not need `cond`** to display (`js/parser.js`,
  `_getFullImmRes_getRenderedObject`). `_getFeatureHoverTag` only tags **feats**; class /
  subclass / species features are keyed by tuples the exporter cannot rebuild, so they
  degrade to a bare name rather than a dead link. Feats reach it via
  `getFeats().map(f => ({...f, featureType: f?.featureType || "Feat"}))`.
  `_stripBlockRestatedSentences` then removes the duplicated sentence from the prose.
  *Do not extend this to spell-grant sentences* — removing "It learns the Mage Hand
  cantrip" leaves the next sentence's "it" dangling; compaction handles those instead.
- **Mode-gated defences** (`_getGatedDefenseGrants`): `While <cond>, … Resistance to <type>`
  is read from **any** feature body, emitting one conditional entry per mode so a
  shapeshifter shows both. A flat hand-entered resistance matching a gated grant is
  *converted*, not duplicated. Uses `_getPlainMatchTextCased` — the lower-casing
  `_getPlainMatchText` destroyed proper nouns in gate phrases.
- **One activation classifier.** `_classifyTextActivationSection` is gone; everything routes
  through `_getActivationSectionFromText`. The split is why "it can take a Reaction" filed
  as a trait. Do not reintroduce a second classifier.
- **Nothing is suppressed for lacking a structural home.** `advantage`/`disadvantage` are
  not in `statDerivedEffectTypes`, and a feature with labelled sub-sections is never folded
  away. Features named by a damage rider are passed as `protectedFeatureNames` and are
  **cap-exempt**, like pool owners — anything referenced elsewhere must be defined.
- **Compaction** (`_compactStatblockProse`): the prose pipeline emits **one sentence per
  entries element**, so a sentence-level rule that iterates elements silently no-ops. Flatten
  across the entry → mark dead → regroup. Kills recharge restatements, leading flavour,
  `For example…`, verbatim repeats, and build-time spellcasting bookkeeping ("…is the
  ability increased by this feat"). Also: `Rules Tip:` sub-sections dropped,
  `_stripLeadingLabelEcho` kills "{@b Forceful Blow.} Forceful Blow.",
  `_boldInlineOptionLabel` promotes `Shadowbite: …` to `{@b Shadowbite.} …`, and
  `_demoteOrphanedRider` moves a dangling shared rider below the options it qualifies.
- **Legacy spell-aware CR**: optional `spellIndex` export option, built by the dialog from
  `DataUtil.spell.pLoadAll()` via `buildSpellThreatIndex` (converter stays pure/sync).
  Damage is gated on `damageInflict` being non-empty (else *Wish*'s incidental `1d10` reads
  as artillery); control scores off `conditionInflict`; `areaTags` weights it — every tag
  except `ST` and `MT` is a real area. Scored over the DMG's three rounds spending real
  slots. Offline, a school-weighted heuristic stands in **only in Legacy**.
  The current DMG estimator and its explicit exclusions are documented below.
- **Swappable subclass spell lists**: two or more `subSubclassSpells` tables produce a
  dedicated block marking the active mode and the long-rest switch; those spells are
  excluded from the general list.
- Feats from `getFeats()` export as real BA/reaction/trait lines; `bonusAction` named-mod stubs promoted when no feat covered them. A promoted feat attack inherits the **source weapon's** to-hit/damage bonus so the block can't contradict itself.
- Uses on ability **names** as `(6/LR)` / `(2/SR)`; Class Resources is orphan-pool only, and
  `_classifyFeatureForStatblock` takes the `resourceIndex` so a pooled ability is never
  filtered out as unimportant (that bug silently dropped Indomitable).
- Magic item named `entries` children → traits/actions (Gae Bolg style); item-granted
  spells group into one entry with proper `{@spell Name|SRC}` links; stance methods expand riders.
- Dedupe same-name level upgrades; light templates for Rage / Stone’s Endurance / Reckless
  (authored in 2nd person and pushed through the same pipeline); auto feature cap 16.
- Residual **Additional Effects** bullets are dropped when their content-word fingerprint
  is ≥80% covered by an ability already on the block (`_isEffectAlreadyDescribed`).
- Attack magic qualifier reads “The attack is magical.”

### v8 — inference, consolidation, item fidelity
- **Special Equipment is inventory-wide, not equipment-wide.** The old `item.equipped`
  gate silently dropped a Driftglobe, Pearl of Power, Javelin of Lightning and Bag of
  Holding from every export. Carried items are marked `carried`; consumables collapse to
  one `{@b Consumables:}` line. `_getMagicItemUseBlocks` **keeps** the equipped gate — a
  stowed item is worth listing but grants no ability.
- **An item trait must be its benefit, never its item-class lore.** An Ioun Stone's
  `entries` are four paragraphs of shared Ioun lore plus one benefit line; taking the
  first 240 chars printed pure flavour. `_isGenericItemClassPreamble` filters preamble (a
  paragraph that *grants* something is never preamble) and `_isStatOnlyItemSnippet`
  suppresses the trait entirely when the only benefit is an ability increase already
  folded in. This path is **browser-only** — `item.activation` is populated from live item
  data, not from the saved copy, so the Node corpus looks clean.
- **Verify before suppressing.** `_stripRestatedNumericSentences` drops "+5 bonus to
  initiative" only when a matching **enabled** `initiative` modifier exists, and an item's
  AC/save restatement only when the item is credited in `ac[].from`. Talna's Necklace
  bonus is not in the modifier registry at all — `ac[].from` was the only usable signal.
- **The character's own feature text outranks derived calculations.**
  `calculations.divineStrikeType` reports `thunder` for a 2024 Blessed Strikes cleric
  whose feature says "Necrotic or Radiant". `_getFeatureStatedDamageType` reads the text
  first. Fixing the state is out of scope.
- **Rider facts must be derived inside `_getConditionalDamageRiders`.** Attack actions are
  built ~line 236, feature blocks ~line 258; mutating a rider after the feature-block step
  is too late to reach the attack line.
- **`_mergeResilienceTraits`** folds single-clause standing defences into one attributed
  `Resilience` trait. Prefix-subsumption dedupe is required — "advantage on saves against
  spells" and "…and other magical effects" are the same benefit twice.
- **`{@b Label.}` sits mid-sentence**, not at the start ("…gains the following options:
  {@b Cloak of Shadow.} …"). `_groupSentencesIntoBenefitUnits` therefore tests *contains a
  label*, never `^`. Anchoring at `^` is a silent no-op that severs a body from its label.
- **`_dropDuplicatedStanceBodies` must run LAST** in the post-processing chain, because
  `_ensureToggleAbilityIntegrity` is what *creates* the standalone stance entry it dedupes
  against. Placed earlier it is a no-op.
- **`_getDivineFavorBlock`** renders `divineFavor[].tiers[].boons[]` (each boon carries a
  ready-to-use second-person `desc`) for tiers at or below the character's favor, labelled
  once per tier; `abilityScoreBoost` boons are skipped as already folded into the scores.
  Requires `state.setDivineFavorCatalog()`; degrades to no trait when absent. The block is
  fed into `_collectDescribedEffectTexts` so the garbled residual modifiers it replaces
  are suppressed.
- **`_consolidateShapeshiftEntries`** folds `Circle Forms` / `Improved Circle Forms` /
  `Elemental Wild Shape` into the Wild Shape ability and resolves formulas to numbers.
  `_isDecapitatedClause` drops verb-less splitter debris but **exempts labelled clauses** —
  `{@b Beast Shapes.} Known Forms 8, Max CR 1` is a deliberate stat line, not debris.
  `Wild Resurgence`, `Wild Companion` and `Primal Strike` stay separate (independently
  usable; Primal Strike also applies to weapon attacks).
- **Ambiguous skill names need a check context.** `Nature`, `Insight`, `Perception`,
  `Performance`, `Medicine`, `History`, `Survival` are common nouns; blind tagging produced
  "a {@skill Nature} spirit". Tag unambiguous skills **first**, then ambiguous ones only
  next to a check/proficiency cue, a paren, or an adjacent skill tag — that ordering is
  what lets "chosen from Insight, Persuasion, or Religion" tag all three.
- **Do not delete `out.trait` when it empties** — several base tests call
  `out.trait.some(...)` unconditionally. Only non-`trait` sections may be deleted.

### v9 — new-class coverage, resolved numbers, statblock discipline
Driven by four further saves (Dzeiy blood hunter, Reggu monk, Vern battle master, Wisp
champion), taking the real-save corpus from 7 to 11.

- **A defence scan must check whose clause it is.** `immune to the <X> condition` inside
  "the creature is immune to this curse if…" is about the *target*. Reject a match whose
  clause is introduced by a foreign subject or sits inside an `if`, or every
  "the target is immune to X" phrasing becomes a self-immunity.
- **Active-state name matching is one-directional.** Every token of the *state's* name must
  appear in the *feature's* name, never the reverse — bidirectional subset matching let a
  feature literally named `Champion` unlock the level-18 `exaltedChampion` state on a
  level-13 character. Bidirectionality stays where it belongs (resource ↔ feature).
- **`getAttacks()` rows store the bare die.** The sheet adds the ability modifier at roll
  time (`charactersheet-combat.js` renders `damage + abilityMod + damageBonus`), so a
  feature attack must be tagged `_damageIncludesAbilityMod` at *collection* time and the
  formatter must honour the flag. Sniffing the formula shape is what dropped the modifier.
- **A save-detection regex needs an explicit third-party subject.** A bare `makes?`
  alternative matches "allows it to make a Dexterity saving throw" (a save the NPC *makes*)
  as readily as "the target must make a saving throw" (one it *forces*), and stamps the
  NPC's own DC on its Evasion.
- **Item text distinguishes bearer benefits from object rules by person.** Official item
  entries address the bearer as "you"; rules about the object itself ("General Ioun Stone
  Rules", "Orbiting the Stone") are written about "a creature" in the abstract. That is far
  more robust than a heading vocabulary needing extension per item.
- **A die-annotation lookahead must match a die-value paren.** `(?!\s*\()` treats "one
  Superiority Die (no action required)" as already annotated; use `(?!\s*\(\d*d\d)`.
- **A plural word that is also a verb is disambiguated by clause position.** "The spell
  attacks Onger" takes the subject as an object; "attacks Onger makes" is a reduced
  relative whose verb needs conjugating. Treat `attacks`/`hits`/`targets`/`moves`/`saves`/
  `checks`/`rolls` as nouns when they open a clause.
- **Compaction welds bulleted lists into one string**, so any per-bullet pass must split on
  `/\s*(?=•)/` first, and bullet bodies are bare noun phrases that need normalizing to
  `It gains <clause>` before a `<subject> has/gains` detector will accept them.
- **A subsumption filter that shrinks a list can trip a `length < 2` early return** — the
  guard must distinguish "only one to begin with" from "one left after folding".
- **A home-less resource pool is named after itself** (`Focus Points (13/Short Rest)`), not
  dumped into a generic `Class Resources` row.
- **Spell tags are title-cased after the outer restore.** Running the normalizer before
  `_restoreTags` sees only `§§` placeholders.

### CR Estimation Algorithm
`crEstimator: "dmg" | "legacy"` is independent of `crMode`. Missing/old
preferences select DMG; `crManual` survives switching methods. Manual mode
overrides either automatic estimate.

- **DMG default:** `_estimateDmgCr` uses `_getDmgCrTable` (all published
  HP/DPR/AC/attack/save rows), complete two-point component adjustments, and
  nearest final CR (ties upward). No level blend or free defensive spells.
- `_planDmgRounds` schedules supported action/bonus combinations over three
  rounds, spending ordinary/Pact/innate/shared feature pools without recovery.
  NPC pools start full; runtime companion pools use current values. Once-per-turn
  riders do not multiply by Extra Attack. Costs, Attack prerequisites, and the
  conservative bonus-action spell restriction are enforced.
- Exact source-qualified `.dmg` spell metadata is additive to the retained
  Legacy index fields. Only prepared/emitted legal routes are candidates.
  Initial damage, actual upcasting/scaling, two-target area assumption, and
  already-summed projectiles are distinguished. Missing sources, consumed
  materials, variable/compound costs, ongoing ticks, conditional procedures,
  item/psionic powers, reactions, and extra/legendary actions receive no
  invented contribution; the report exposes exclusions.
- `_getDmgEffectiveHp` uses broad unconditional defenses, no stacked
  resistance/immunity multipliers, and configured Legendary Resistance.
  Source-only notes remain unconditional; conditional/narrow cases are excluded
  visibly. The multiplier band comes from unmultiplied defense/offense.
- The planner's **512-state ceiling** is explicit. A hit returns a best-found
  estimate, never a certified optimum.
- **Legacy:** `_estimateCr` retains historical rider/bonus-action heuristics,
  effective-HP adjustments, school fallback when spell data is absent, and the
  75% offense/defense mean + 25% level anchor. Historical real-save CR floors
  test this method explicitly, not the new DMG default.
- `_CR_REPORTS` feeds defensive-copy `getExportReport(monster).crEstimate`,
  including arithmetic, rounds, budgets, assumptions, and limitations; no
  diagnostic fields enter the schema object. The modal shows method/limitations,
  persists choices, and downloads a separate report.
- `DataUtil.spell.pLoadAll()` returns an **array** in the real site. The dialog
  also accepts `{spell}`, merges loaded homebrew by `name|source`, and visibly
  warns on failure instead of silently indexing an empty array.

See `docs/charactersheet/18-npc-export.md` and the permanent
`CharacterSheetNpcExporter.cr.test.js` independent table/resource controls.

### Spellcasting fidelity
- Header uses NPC reference name (not `"The NPC"`)
- DC / attack from `getSpellSaveDc` / `getSpellAttackBonus` (and ability-specific variants)
- Innate from `getInnateSpells()` → second block
- Warlock: `getPactSlots()` → Pact Magic block when normal slots empty

### Legendary (optional, off by default)
`legendaryEnabled` → `legendaryActions` count + derived actions (weapon / move / signature) and optional `Legendary Resistance (N/Day)`.

### Special systems coverage
- **Class resources**: orphan pools only (covered ability names / stamina-with-methods suppressed)
- **Combat methods (TGTT)**: `getCombatMethods()` → cost groups + stance rider prose (`{@combatmethod}`)
- **Divine Favor**: a structured `Divine Favor (God)` trait built from the unlocked homebrew tiers (`_getDivineFavorBlock`); needs `setDivineFavorCatalog()`
- **Ioun stones**: every stone under Special Equipment (stowed ones marked); a stone whose only benefit is an ability increase emits no trait
- **Specialties**: important/activatable export; pure passive often omitted when already on block
- **Gemstones / armor upgrades**: state getters only (no Upgrades module load required)
- **Feats / items**: feats as action economy; item named entries + per-spell item grants
- **Residual modifiers**: smart leftover Additional Effects (default on); never dump baked-in speed/HP/skill/immunity bookkeeping

### Storage
- `charsheet-npc-export-source-config` — source meta
- `charsheet-npc-export-options` — export options (sanitized on read/write)

### Information placement: a rider rides its attack (v15)
- **Build the reference graph before removing anything.** `_buildFeatureReferenceGraph`
  finds features that *other* entries name — present in 14 of 24 corpus characters. Sneak
  Attack is a spendable currency (Cunning Strike buys effects with its dice, Assassinate
  crits with it), so printing `plus 10d6` and retiring the trait both lies and orphans
  three dependents. **Removal is available only to leaves** (`_isReferencedAnchor`).
- **Two traps the graph taught.** `Special Equipment` and `Multiattack` name every item by
  construction, so without `_STRUCTURAL_REFERRERS` every magic item became unremovable;
  and "Rage" matches inside "cou*rage*", so only multi-word names or three whitelisted
  resource words may anchor, matched with `\b…\b`, never `includes()`.
- **`calculations.sneakAttack.dice` is the rider source**; push it `named` but **not**
  `wholeFeature`, and scope it `appliesTo: "finesseOrRanged"` — Missy's Claws must not
  gain it. Item `properties` arrive as codes, sometimes suffixed (`["F|XPHB","L|XPHB"]`).
- **Item damage was never exported at all.** `item.damageRiders[]` and
  `item.conditionalBonuses[]` had no consumer; a third channel lifts on-hit damage that
  exists only in `item.itemPowers[].description` prose, guarded so an *optional* or
  daily-limited rider (Lorian's staff Lightning) and a replacement attack phrased "When
  you take the Attack action…" (Mikase's Starlight Arc) are both excluded.
- **A gate naming a different action disqualifies a rider.** Charger's `damage:charge`
  was printing `plus 5 damage after Dash + bonus action attack` on the base weapon line.
- **Residue runs before whole-feature retirement, and a surviving residue cancels it —
  but only if it still reads as a rule.** `_stripEmittedDamageClause` is clause-scoped, so
  Onger keeps "double damage to objects and structures". Divine Strike's whole sentence
  *is* the rider, leaving "…it can cause the target to."; `_isUsableRiderResidue` rejects
  that fragment so the entry is retired instead. **This is the pass that most easily
  regresses** — it reintroduced three decapitated traits on the first corpus run.
- **A fighting style is registered twice** — unconditionally (what the printed number sums)
  and again as a gated twin. `_getBakedInModifierKeys` proves the bonus is already inside
  the number. Where there is *no* unconditional twin (Dual Wielder), the gate is real and
  rides the number: `_getAcEntries` emits a second `acItem` with a `condition`.
- **Lowercasing a label breaks `_boldInlineOptionLabel`** (`(?=[A-Z"“{])` lookahead).
  `_formatProgressionCell` skips list columns and `_collapseLevelTables` emits the caption
  already bolded.
- **Lore suppression must be a ratio, not an absolute.** `_dropMechaniclessLoreEntries`
  needs ≥ 250 chars, ≤ 2 mechanical sentences **and** ratio < 0.25. A "contains no
  mechanical sentence" test flagged 16 legitimate corpus entries, and the very entry it was
  built for (`Bladesinger Styles`) contains two false-positive mechanical sentences — a
  `{@skill Stealth}` hover and a modal buried in flavour.
- **A form block is split, not trimmed.** `_splitFormBlocksIntoAlternateForm` needs ≥ 4
  string lines, a `while transformed`/`in this form` connector that is neither first nor
  last, and ≥ 2 `{@b Label.}` paragraphs after it. Dzeiy matches; Angelic Avatar does not.
- **A restated rule is deleted only where it is a whole sentence.** In the maneuver roster
  Riposte's closing sentence goes, but Trip Attack carries the same rule *mid*-sentence
  with the on-hit trigger the next clause needs, so it is joined (`…, if the target is
  Large or smaller`) instead of cut. The strip runs while bodies are still imperative, so
  match both `add` and `it adds`.
- **`_linkSpellModifiersFromSpellcasting` skips innate blocks** — Metamagic applies to the
  class's spellcasting, and an innate list is a different feature with a different ability.
- **`_foldAttackActionTrailers` merges into the previous line when the trailer owns its own
  entry**, and only fires when both cost and repeat count parse out.
- **A replacement attack is synthesised from its parent's line, not from prose.**
  `_promoteReplacementAttacks` finds the parent attack via the entry name (`Starfire
  Katana — Starlight Arc`), swaps the target clause for the stated area and appends the
  power's own die. It needs all three — parent, area, damage — or it does nothing.
- **`_annotateToggledAttackRiders` matches `{@atk mw|ms}` only.** Reggu's Radiant Sun Bolt
  is `rs` and must not gain a melee-only rider. The pass also needs a parsed damage die,
  because reach-only has no number for the line to carry.
- **`_foldCountUpgradesIntoBase` is A0.3 in miniature.** `_foldImprovedEntriesIntoBase`
  requires a body opening on "In addition/Also/The", so it refuses `Improved Cunning
  Strike`, which is an *edit* to the base's count rather than an addition to it. The count
  pass rewrites `add one of the following` → `add up to two of the following` at the anchor
  and drops the dependent. Only fires when the improvement's whole body is the count claim.

### Numbers and subsystems (v16)
- **`_mergeResilienceTraits` runs twice, and the second call is load-bearing.** At its first
  site some claims are still in first person or still carry a level preamble, so the
  subject-anchored clause regex cannot see them. The late call (just before
  `_consolidateCostedOptionMenus`) must **absorb** an existing `Resilience` entry, or it
  mints a rival one.
- **Order inside `_getStandingDefenseClause` matters.** The flavour-prefix strip
  (`^[^.]*?\bthat\s+(?=(?:it|they)\s)`) is a *fallback only*; applied first it eats the
  relative clause out of "…saving throws **that it makes** to maintain Concentration".
- **A mixed trait is split, not swallowed.** `_extractStandingDefenseResidue` merges the
  roll clause and leaves the remainder; `Umbral Warrior` and `Clearsight Sentinel` carry a
  non-roll mechanic that must survive.
- **Attribution labels can carry their own parentheses** (`Stronghold Builder (1/LR)`),
  which nests as `))` and fails the v9 balance test. Strip a trailing `(…)` from the label.
- **Never split a bullet line at `{@b`.** `_splitAtInlineBoldLabels` skips lines opening on
  `•`, otherwise the split leaves a bare bullet and fails the "never truncates mid-sentence"
  contract.
- **`getSaveMod` ≠ `getSaveBreakdown().total`.** The former folds in Dark Augmentation, auras
  and stances; the latter is a display artefact. `_explainSaveBonusesOnResilience` names the
  difference, and skips when an aura entry already states the same number.
- **Poisons are `type: "gear"`**, which is why the magic-item gate in
  `_getSpecialEquipmentBlock` had dropped every one. `_POISON_FACTS` covers 14 published
  poisons; anything else is named without invented numbers.
- **`_foldFormTraitOntoLines` splits to sentences, then splits a sentence again** on
  `, and ` when it welds an advantage claim onto an unrelated bonus — otherwise placing the
  advantage silently discards Feral Might's `+2` to melee damage. A surviving fragment
  opening on a bare pronoun gets its subject restored.
- **It runs before `_tagBareDice`**, so the unarmed-strike clause must be matched on bare
  `NdX` as well as `{@damage}`.
- **Rogue CR: measure the whole corpus.** The acceptance test for
  `_getEvasiveDefenseMultiplier` / `_estimateBurstDamageCredit` was that *no non-rogue
  moves*. Juen 11 → 15, Missy 7 → 9, everything else unchanged.
- **`base/` in the session harness predates v15.** A structural difference against it is not
  proof of a regression — confirm against `git show HEAD:…` first.

### The modifier is on its roll (v17)
- **A parenthetical list cannot hold a name ending in a parenthetical.** `(Shadow Sneak
  (1/SR), Shadowbite)` fails the v9 balance test — strip a label's uses suffix before
  listing it.
- **"Every attack" ≠ "every attack in scope".** `_foldSituationalAttackBonuses` retires a
  trait only when no *in-scope* attack was missed; counting out-of-scope attacks as misses
  keeps every scoped trait alive forever.
- **A gate longer than 60 characters stays in its trait** and is referenced by name on the
  line. An attack line is not the place for a paragraph.
- **A rider condition true of every line it prints on states nothing.**
  `_isUniversalRiderCondition` normalises `on every melee weapon hit` to no condition, which
  is what lets two same-type riders merge into `2d8`.
- **`_getItemDamageRiders` blanks `sourceName` for a self-named rider** — right when it
  stands alone, wrong once merged. `mergeLabel` carries the attribution across the merge.
- **A trigger rider is the only fold allowed to cross sections**, and only from `trait`: a
  trait is the one shape that cannot be a turn's worth of action on its own. It must carry
  its **full** name — `bare()` drops `(1/LR)` and orphans the pool.
- **`_getStandingDefenseClause` sees raw tag text.** A claim written as
  `{@variantrule Disadvantage|XPHB}` never matches a literal `disadvantage`; match against
  `_getPlainMatchText(...)`.

### Dialog actions
Close | Refresh | **Copy JSON** | Download JSON | Save to Homebrew. In-dialog validation panel; Save blocked on hard errors.

### Tests
`CharacterSheetNpcExporter.test.js` + `CharacterSheetNpcExporter.matrix.test.js` (class × special-system matrix) + `.realsaves.test.js` (932 contract tests against the 24-save corpus; auto-skips when absent; 999 across all three files).

## Rest Mechanics

### Rest commit and one-step Undo

Both dialogs and the separate elixir transaction use `CharacterSheetRest._pCommitRest`.
Bind the dialog to State, its raw `_data` object, both character IDs, navigation
generation and a raw fingerprint. Never inspect with `toJson()`; it reconciles
grants and omits the pending zero-HP offer. `_captureRestSnapshot` is a private
pre-commit copy, **not** a published Undo point. Check for changes across the
save starting just after Page's synchronous serialization, then render and
`_sealRestSnapshot` before launching independent follow-ups. Rollback/Undo
restores raw live-format fields in place, not via save-file migrations.

`await _onUndoRest()` requires the same load and post-rest fingerprint and
checks both stored copies. Page rechecks `expectedRecordJson` under the write
lock before staging the Undo rescue. Only an acknowledged save consumes a
safe Undo; never compensate for a conflict by blindly saving another snapshot.
See `CharacterSheetRestSafety`, `CharacterSheetRestUndo` and the Page storage
controls in `CharacterSheetCharacterLifecycle`.

### Passive recovery and commitment

`state.getRestRecovery(restType)` supplies detached automatic counter, slot
and charge rows. Read the [row contract and exclusions](../../../../docs/charactersheet/04-state-management.md#rest-recovery-calculation).
Never call `getResources()`, `toJson()` or a manual recharge preview to paint
the dialog. `Rest._getRestInspection()` isolates older option readers that
reconcile equipment, class choices or companion summaries. Dialog choices
must still apply against the original owner, not this inspection copy.

`recoverResources()` returns the feature IDs already credited. Pass that
set to `recoverFeatureUses()`; use `isFeatUsePool` for the exact feat link.
`restoreInnateSpells(..., {fromRest:true})` leaves resource-backed spells to
their writer. `recoverRestSlots` distinguishes the two slot pools;
`_rechargeItemsOnRest` invokes `rechargeItemCharges` once per eligible
wrapper. Keep the returned roll amount distinct from the capped `restored`.
`CharacterSheetRestRecovery` and `CharacterSheetRestSafety` cover both paths.

`_getRestPreview` renders native disclosures in place. Update the Hit Die
draft output, not the surrounding modal. Dialog confirmation requests
`includeRolls` to retain a zero-gain item roll. `_showRestResult` runs only
after persistence and publishes actual balance changes, item rolls, material
feedback and reminders before optional follow-ups. Do not report projected
amounts as gains. `test/e2e/specs/character-rest-recovery.spec.ts` exercises
the real controls, failed Undo retry and independent saved-state readback;
the character factory's direct rest shortcuts do not cover this dialog.

### Fighter Second Wind recovery

`Page._reconcileClassFeatures()` runs the Fighter ensure before Overview's
first read. Load strips stale synthetic duplicates but keeps one marked
Second Wind mirror with the exact `featureId`; do not regenerate its row ID.

`ensureFighterFeatureUses()` derives edition from the Fighter class source,
not the feature's printing. XPHB/TGTT Second Wind has `recharge: "long"` and
`shortRestRecovery: 1` on both feature uses and its mirrored resource; PHB
retains full short-rest recovery of its single use. Action Surge is unchanged.
Both State recovery and the Rest dialog normalize older metadata before
recovering. The recovered feature ID set prevents a second credit even without
`mirrorsFeatureUses: true`. Never follow the generic short-rest loop with
`restoreSecondWind()`; that method deliberately remains a full/manual reset.

### True Name and manual Illrigger recovery

`regainSeals(count)` writes through the existing seal setter without clearing
placements or resetting the placement gate. True Name's external-source
fallback recognizes source-qualified `IllriggerRevised` weapon variants,
requires equipped/attuned inventory ownership, and derives the strongest
nonstacking seal-damage bonus in `getFeatureCalculations()`. Extra placement
checks the actual attack's `sourceItem.id` and natural 18–20 in State as well
as in the Combat follow-up. It spends an additional available seal.

`regainSealsFromTrueName(id, {enemyDefeated: true})` requires confirmation and
stores its one-until-dusk counter in the existing inventory
`item.itemPowerUses.trueNameRecovery`. Missing counters default to available.
`resetTrueNameRecovery(id)`/`onDusk()` recharge it; a rest alone does not.
The Interdiction panel rerenders HP/resources after the corresponding controls.
See `CharacterSheetTrueName.test.js` for real State and Combat-handler coverage.
`CharacterSheetTrueNameCatalog.test.js` additionally expands the indexed
Illrigger variant metadata through the native Renderer and item normalizer for
melee/ranged weapons and reloads sparse source-qualified-type exports.

### Optional XPHB Simulacrum Paid Repair

Rest's `_showLongRestDialog({focusSimulacrum: companionId})` stages optional
whole-HP repair amounts and within-5-feet confirmation for active XPHB actor-backed
copies. Use State's `getSimulacrumRepairQuote`/`repairSimulacrum` with
`{amount, ownerLongRest:true, withinFiveFeet}`; never mutate summary HP or create
another resource store. Quotes enforce original creator identity and funds.
Rest also binds each staged request to actor ID/revision, checks combined cost,
and prevents stale-owner/navigation or duplicate confirmation. PHB laboratory
repair stays outside the owner's Long Rest.

Repair commits after owner recovery/time advancement but before awaited owner
persistence inside the existing whole-rest rollback. Failure restores currency
denominations and actor snapshots with the rest; Undo Rest restores both again
without replenishing any duplicate pools. Cancelling leaves all state untouched.
`CharacterSheetSimulacrumRest.test.js` exercises the real dialog and State APIs.

The PDF companion presentation validates the persisted envelope, reads raw saved
actor pools/HP/conditions/concentration and frozen level/PB, and uses the saved
statblock for numeric saves/skills and complete action/reaction/spellcasting
sections. It never hydrates or initializes the actor and prints recovery guidance
instead of original-character fallback for corrupt data. Generic/EFA presentation
is unchanged; see `CharacterSheetSimulacrumPdf.test.js`.

### Source-Owned Temporary HP

`CharacterSheetState` owns both the current pool and its optional source receipt:

```javascript
hp: {
    temp: 10,
    tempOwner: {
        id: "feature:source-shield",
        kind: "classFeature",
        name: "Source Shield",
        source: "HB",
        uid: "Source Shield|Example Class|HB|3",
    },
}
```

The receipt is generic, not feature-specific. `id` (or the input alias `key`), `kind`, and
`name` are required; `source` and `uid` are persisted as nullable identity fields. Use
`grantOwnedTempHp(value, owner)` for a source-owned grant, `grantTempHp(value)` for an
unowned grant, and `clearOwnedTempHp(owner)` for exact-owner teardown. Lower or equal grants
are no-ops and cannot steal ownership; a higher grant replaces value and owner atomically.

`setTempHp(value)` is the compatibility/manual replacement API and clears ownership whenever
it replaces the pool, even if the numeric value is unchanged. Damage must use
`consumeTempHp(value)`: partial absorption preserves the receipt, while consuming the pool to 0
clears it. `setHp(..., temp)` and reset or long-rest clear paths are replacements and therefore
cannot leave a stale receipt. Save/load normalization preserves a valid receipt only while
`temp > 0`; legacy, zero-pool, and malformed receipts load as unowned.

All grant callers must use these helpers, including spell self-effects,
combat actions, Life Stealing, and EFA Protector. Feedback must distinguish a
new pool from retaining a higher/equal pool. Companion grants use
`setCompanionTempHp`, which returns whether a finite, floored higher amount
replaced the companion's pool.

Improved Blessed Strikes' Potent branch is an instantaneous **unowned** grant,
not a source-removal expiry. A runtime committed-cantrip receipt binds exact
casting class, spell, character state, and one delivery opportunity. The
Spells controller stages the incumbent roll-side offer only after damage
evidence exists, and the recipient picker confirms actual creature damage.
Self/companion choices update real pools; external recipients are a labeled
manual handoff with caster-relative distance validation and no remote mutation.
Cancel preserves pending status; dismissal, successful delivery, eligibility
loss, character switch, and reload prevent replay. Deferred weapon-channel
casts attach their committed receipt to the actual rider-damage path.

`CharacterSheetModal.createRollSideOffer`/`removeRollSideOffer` are narrowly
opted into by existing Combat post-attack offers and these Cleric offers.
Independent panels share one scrollable sidebar, not overlapping asides.
This does not change the generic modal front door or other sheet layouts.

### Short Rest
- **Hit Dice**: d{classHitDie} + CON mod per die spent; minimum 1 HP healed
- **Overview Use Hit Die**: Different spendable die types prompt for the class/type
  before spending; cancel leaves HP and pools untouched. The selected pool is
  rechecked after the choice; Shift-click uses that die's maximum face. Overview
  adjusts the chosen pool and applies healing exactly once, while Short Rest
  retains its own independent per-pool roll/confirm flow.
- **Arcane Recovery** (Wizard): Select slot levels to recover, capped by LEVEL SUM (not count). "Max 5 levels" means any combo summing ≤5. No 6th+ slots.
- **Natural Recovery** (Land Druid): Same mechanic as Arcane Recovery
- **Sorcerous Restoration** (Sorcerer 20): Auto-applies via `state.applySorcerousRestoration()`, not manual
- **Stamina pool** (TGTT): Restores on BOTH short and long rest
- **EFA Armor Model**: Optional staged switch through the canonical structured-choice transaction; a canonical model keeps the dialog available even when no Hit Dice/HP work remains.
- **Feature companions**: `applyFeatureCompanionRest("short")` is an explicit no-op for companion lifecycle and creation payment.

### Long Rest
- Full HP + half hit dice recovered (minimum 1 per die type)
- All spell slots 1-9 restored
- Class resources with `recharge: "long"` restored
- Exhaustion reduced by 1
- `onLongRest()` preserves temp HP by default (including its owner receipt); the explicit
  house-rule clear resets both value and owner. The current long-rest dialog preselects that
  clear option. Death saves reset to 0/0.
- Concentration optionally broken
- **EFA Armor Model**: Uses the same staged/revalidated selector and transaction as Short Rest.
- **Feature companions**: `applyFeatureCompanionRest("long")` applies registry rest policies. RHW Reanimated Companion exact-owner instances expire and their persisted free-creation resource restores to maximum; foreign and same-label records are untouched.

### Transactional Long Rest Feature Drafts

EFA Experimental Elixir is the reference state/controller transaction layered
over the existing rest and undo contracts. The controller calls
`prepareEfaExperimentalElixirLongRestDraft()` before mutation, then
`await commitEfaExperimentalElixirLongRestDraft()` captures the ordinary full-state
rest snapshot, runs `state.onLongRest()`, and commits the exact-owner batch
replacement. Invalid selected production fails before the rest; later failures
use the same guarded rollback. Missing exact held
`Alchemist's Supplies|XPHB` demotes requested production to a committed empty
replacement rather than blocking the rest. A safe `await _onUndoRest()` therefore
restores the prior generated-item wrapper IDs, generated IDs, metadata, and all
other pre-rest state.

Slot-funded vial creation stays state-owned:
`commitEfaExperimentalElixirSpellSlotVial()` reuses the canonical exact-focus
filter, spell-slot ledger, action-economy API, and generated-feature-item
factory. It validates every cost before mutation, tracks the Magic action only
in combat, and restores the full state snapshot if item creation fails.

### Item Charge Restoration
Recognizes recharge types: `restLong`, `dawn`, `dusk`, `midnight` (on long rest), `restShort` (short rest only). Parses `rechargeAmount` dice notation (e.g., `"1d6 + 1"`) and rolls if present.

## Exhaustion Penalty Routing
**Flat penalties**: `CharacterSheetState._getExhaustionD20Penalty()` returns the amount to subtract: twice the level for `"2024"`, the level for `"thelemar"`, and zero for `"2014"`.

**Player d20s outside skills**: `charactersheet-d20.js` is a UI-side adapter to
the pure Party tiers. `getD20Sources` collects raw reasons and removals;
resolve once with `CharacterSheetClassUtils.resolveD20Mode`, without passing
the event a second time. Initiative is `check:dex` plus `initiative`. Page
passes `exhaustionDisadvantage` into concentration before removals; don't
infer the roll from a passive getter. An optional single-die reroll uses
`replaceLowerD20`; a whole-save reroll keeps its resolved mode. Keep raw
`rollD20()` neutral for companions and scripted effects. See
`docs/charactersheet/player-d20-audit.md` for actual entry points and limits.

**Player skill dice**: `_rollSkillCheck` maps Sheet `"2014"` explicitly to `EXHAUSTION_RULES.PHB` (`"standard"`) for the pure Party engine's `getExhaustionEffects(...).disadvantage.checks`. Do not pass `"2014"` directly: unknown settings there default to Thelemar. Pass `overrideAbility` to both skill aggregation and `getAdvantageState`; conditional active effects come through the picker, not a second ungated pass. A `cancelled` result contributes both sides. Combine them with the linked tool, check, exhaustion and keys before removals, then let `_rollD20` resolve the mode once. Do not write disadvantage into passive scores or the save.

**Skill explanations**: `_previewSkillCheck` and `_rollSkillCheck` share `_getSkillCheckProbe` and `_resolveSkillCheck`. Preview with an empty conditional-ID set, no event and `resolveD20Mode`; the receipt uses the actual IDs, keys and rolled mode. `aggregateModifiers` and `getAdvantageState` expose directional `modeSources` (`{effect, source}`); never infer direction from the mixed `sources` list. `_explainSkillCheck` compares `getSkillBreakdown(skill, {overrideAbility})` components against the real flat roll modifier via `js/shared/check-explanation.js`. The projection validates, not applies, adjustments. Only the page imports it; no state, storage or DOM in the shared module. Use `{view, skill, recorded: {...facts}}` for historical evidence and `typedTotal` for a final called total. Sheet history keeps the text from roll time, not a live reference.

**Sheet roll receipts**: Page `_explainD20` shares that validator and formatter. `getD20Sources(..., {explain: true})` collects direction from the actual state matchers, keys, strain and exhaustion before removals. Raw ability checks itemize the chosen aggregate, saves use `getSaveBreakdown` plus selected flats, and both weapon handlers pass the standing breakdown and actual paid rows to `getAttackRollReceipt`. Capture before interventions or consuming riders. Keep bonus dice out of the flat sum. Never rebuild a log entry from today's character or reuse the initial mode as a reroll explanation.

**Invariant — displayed bonuses are unaffected by exhaustion.** Display methods (`getSaveMod`, `getSkillModWithAbility`, `getInitiative`, party-tracker `getSaveBonus`/`getSkillBonus`) return the pure modifier with no exhaustion subtraction. The penalty is applied **once**, at the roll level, by `_rollAbilityCheck`, `_rollSavingThrow`, `_rollSkillCheck`, `_rollAttack`, and `_rollInitiative` — all of which read the canonical `state._getExhaustionD20Penalty()`. Do NOT add exhaustion to any new display getter or you will reintroduce the double-application bug.

**DC contract — DCs ARE reduced (Thelemar only).** Spell save DCs and feature save DCs *do* bake `_getExhaustionDcPenalty()` in at display/calc time. This is intentional and asymmetric with the d20-bonus rule above: the DC penalty getter returns 0 in `"2014"` and `"2024"` rules and returns the exhaustion level only in `"thelemar"`. Consumers of `getFeatureCalculations().spellSaveDc` / `.ekSpellSaveDc` / etc. must NOT subtract exhaustion again. Consumers of `.spellAttackBonus` / `.ekSpellAttackBonus` must NOT subtract exhaustion at all (it is applied once at roll time alongside any other d20 total). Phase 5.6.5 hygiene cleaned up 7 legacy spell-attack-bonus computations that violated this contract.

**Dual canonical/effective display (Phase 5.6 + Phase 6.5).** Five d20 breakdown methods now exist: `getSaveBreakdown`, `getSkillBreakdown`, `getAbilityCheckBreakdown` (added Phase 6.5 for the abilities grid), `getInitiativeBreakdown`, and `getSpellAttackBreakdown`. Each returns `{total, canonical, components}` where `components` is an array of `{type, name, value, icon, isCanonical?}` rows. The `total` field aggregates everything (it's the "effective"); `canonical` is the pure ability + proficiency sum (no exhaustion, no custom mods, no spell buffs). Phase 6.5 added exhaustion to the breakdowns as a non-canonical penalty component (`isCanonical: false`) so the effective number visibly drops while the canonical stays pure — matching the user-facing principle that "the d20 actually loses N to exhaustion." `getSpellDcBreakdown` is intentionally NOT a d20 breakdown — DCs are target numbers, and the existing DC-side exhaustion contract (above) handles them separately. The shared helper `_formatModWithEffective(canonical, effective, opts)` in `charactersheet.js` renders only the canonical value when the two match; otherwise it inlines the effective value in a smaller, color-coded `<span class="charsheet__mod-effective charsheet__mod-effective--{positive|negative}">…</span>`. Callers must use `.innerHTML` (not `.textContent`) when the helper may return HTML. The same display contract is used for `spellSaveDc` and `spellAttackBonus` via `_renderSpellcastingStats` in `charactersheet-spells.js`. **Roll handlers never consume `breakdown.total` for the d20** — they subtract `_getExhaustionD20Penalty()` themselves exactly once. Adding exhaustion to the breakdown affects display only.

**Named-modifier attribution in skill breakdowns.** `getSkillBreakdown` (both the normal and the lore-skill branch) itemizes the per-skill custom contribution **per named modifier** instead of emitting one anonymous "Custom Modifier" lump. The shared helper `_getSkillNamedModifierComponents(normalizedSkill)` walks the enabled named modifiers of type `skill:<skill>` / `skill:all`, computes each one's effective value through `_getNamedModifierEffectiveValue(mod)` (the SAME perLevel / proficiency-bonus / flat-value math `_recalculateCustomModifiers` uses, so totals can never drift), and returns one `{name, value}` row per source — e.g. a row literally named `"Magician (Primal Order)"` with value `+3`. A residual generic `"Custom Modifier"` row is emitted **only** when `getSkillCustomMod(skill) − Σ(itemized) ≠ 0`, which preserves the hard invariant `getSkillBreakdown(skill).total === getSkillMod(skill)`. `abilityMod`-based skill modifiers contribute value 0 here (they surface separately as the "Feature Bonus" line via `_getDynamicSkillFeatureBonus`) so they are never double-counted. This is the generic mechanism behind named feature bonuses always showing their source name.

**Named initiative attribution.** `getInitiativeBreakdown()` itemizes the existing enabled, unconditional `initiative`, `check:all` and `d20:all` named effects through `_getInitiativeNamedModifierComponents()` and the existing live-value resolver, then emits only the cached-channel residual as "Custom Modifier." Offset contributions remain visible at a zero net total. Exact feat identity supplies the source even for parser-owned rows without `sourceType`: PHB Alert is +5, XPHB Alert is live PB. This is read-side attribution only, with no new registration, bonus duplication, canonical promotion or conditional-mechanics change.

**Feat-dependent UI refresh.** Features-tab acquisition and the bound feat remove
button call `_refreshFeatDependentSections()` after mutating state. It preserves
the score/save/skill refreshes and includes combat stats, keeping Alert's initiative
value and named tooltip current without a reload. Do not repair stale UI by adding
another modifier registration or changing the initiative calculation.

**Custom modifier write contract (Phase 6.4).** `_recalculateCustomModifiers` fans a user-entered `d20:all` modifier out into the per-roll buckets that the read side consumes. `cm.abilityChecks[abl]` is set for each of the 6 abilities and is the canonical channel through which `getSkillModWithAbility` picks it up (skills *are* ability checks). The old write path **also** wrote to `cm.skills["_all"]`, which `getSkillCustomMod(skill)` reads — so a single +1 from `d20:all` ended up applied twice on every skill check (once via `abilityChecks`, once via `skills["_all"]`). Phase 6.4 dropped the `skills["_all"]` write from the `d20:all` case. The dedicated `skill:all` parser case (user-typed "+N to skill checks") still writes there and is unchanged — that is the intentional channel for skill-only modifiers. Saves and initiative were always single-channel and unaffected.

## Combat Action Effects Pipeline

The combat action effects pipeline transforms class/subclass feature text into structured combat actions displayed in the combat tab with dice rolling, effect application, and choice modals.

### Pipeline Overview

```
Feature text → _parseCombatActionEffects() → combatActionEffects object
                                                    ↓
combatActionEffects → _getFeatureSpecificContent() → modal HTML
                                                    ↓
User clicks "Use" → _useCombatAction() → _applyCombatActionEffects() → state changes
                                       → _rollCombatActionDice() → dice results
```

### Feature Classification

Features are classified into display categories via `FEATURE_CLASSIFICATION_OVERRIDES`:
- `"combat"` — Shown in combat tab with Use button (Flurry of Blows, Step of the Wind, Wall Walk, Instant Step, Whirlpool Strike, Wind Strike, Religious Training)
- `"passive"` — Applied automatically (Disciplined Survivor, Agile Acrobat)
- Toggle states remain in `ACTIVE_STATE_TYPES` (Patient Defense, Rage, Bladesong)

### Effect Schema

`_parseCombatActionEffects()` extracts from feature text:
```javascript
{
    actionType: "Action" | "Bonus Action" | "Reaction" | "Free",
    cost: { resource: "Ki Points", amount: 1 },
    damage: { die: "1d10", type: "force", scaling: "martialArtsDie" },
    bonusDamage: { die: "1d6", condition: "per subsequent hit" },
    range: "20/60 ft",
    save: { ability: "dex", dc: "combatMethodDC" },
    saveBonuses: [{ target: "save:con", value: "+proficiency" }],
    applyCondition: { name: "Invisible", duration: "until start of next turn", self: true },
    grantsAdvantage: true,
    isMultiTarget: true,
    choiceModal: true,  // Detected from "replace" wording (e.g., FoHaH replaces FoB attack)
    staminaCost: 2,
}
```

### Modal Rendering

`_getFeatureSpecificContent()` returns feature-specific HTML for the combat action modal:
- **Flurry of Blows**: Strike count (2, or 3 at L10 with Heightened Focus), healing/harm hint when `hasFlurryOfHealingAndHarm`
- **Step of the Wind**: Dash/Disengage description, jump bonus
- **Wall Walk**: Spider Climb self-cast description, duration
- **Instant Step**: Range display, invisibility condition preview
- **Wind Strike**: Ranged attack with advantage indicator, conditional bonus damage
- **Whirlpool Strike**: Multi-target creature count input, per-hit damage

`_renderModalRollSection()` adds dice roller UI when `damage` or `save` present. `_renderEffectsPreview()` shows effect badges (conditions, advantage, disadvantage).

### Choice Modals

`_showCombatActionChoiceModal()` presents branching options when `choiceModal: true`:
- **Flurry of Healing and Harm** (Mercy Monk L11): Replaces one FoB strike with Hand of Healing or Hand of Harm
- Detection: Parser finds "replace" / "in place of" wording in feature text
- Integration: FoB modal shows choice hint, clicking opens sub-modal

### Whirlpool Strike Modal

`_showWhirlpoolStrikeModal()` implements a multi-step flow:
1. User selects number of creatures (1-N)
2. For each creature, rolls attack + applies per-hit bonus damage (1d6)
3. Results displayed in aggregate

### Subclass Tradition Auto-Grants

`_subclassGrantedTraditions` maps subclass keys to combat traditions:
```javascript
_subclassGrantedTraditions: {
    "warder": ["temperedIron", "gallantHeart"],
    "tgttArcaneArcher": ["bitingZephyr"],
    "tgttMercyMonk": ["sanguineKnot"],
}
```
Applied via `combatTradition` effect type during feature calculations. Cleared and re-applied each `getFeatureCalculations()` call.

### Test Coverage

- `CharacterSheetCombatActionEffects.test.js` — 90 tests: effect pipeline, modal rendering, dice rolling, choice modals, Patient Defense preview, FoHaH choice integration
- `CharacterSheetCombatMethodsSurvey.test.js` — 81 tests: all 17 traditions parsed, stance integration, subclass grants, degree progression, DC calculation, stamina pool

### Single-use features

`_getSingleUseRecharge` matches the definition source, not just the acquiring
class (TGTT Glamour borrows XGE Enthralling Performance). `_getCuratedFeatureUses`
and `_reconcileSingleUseFeature` use it for fresh grants, load and recalculation.
Respect expenditure on either side of the exact `featureId` link. A pool tracks
the free activation or creation, not target count, yield, duration, damage or
paid repeats. Keep named shared consumers and genuine scaling separate.
For these grants, `_isFeatureUsePool` distinguishes the activation mirror from
another pool owned by the same feature. Never infer use from a separate yield.
Custom/manual copies and ambiguous links are not candidates for legacy repair.
`_isPassiveClassGrant` excludes prepared counts and infusion lifetimes. See
`CharacterSheetFeatureUseLimits.test.js` and the Gnoll Quick Build safety case.

## Custom Abilities

For a linked limited use (`resourceSource`) or toggle activation (`resourceCost`), check
the whole cost against the exact pool ID, then use `setResourceCurrent` to synchronize
feature, feat and innate spell uses. `CharacterSheetState.isFeatUsePool(resource, feat)`
identifies the matching feat's own uses, not a separately granted pool or die.
Manual restoration is one point. Stamina uses its own setter.

### Data Structure
```javascript
{
    id: "uuid",
    name: "Ability Name",
    icon: "⚔️",           // From 48+ emoji options
    category: "combat",    // combat|magic|roleplay|etc.
    description: "Free text",
    effects: [{type, target, value}],  // Same effect types as active states
    toggleable: false,     // If true, creates an active state
}
```

### Effect Routing
Custom ability effects go to different subsystems depending on type:
- **Numeric bonuses** (ac, damage, initiative): Registered as named modifiers
- **Advantage/Disadvantage**: Create active states
- **Resistances/Immunities**: Added directly to `_data`
- **Spells**: Registered as innate spell grants
- **Proficiencies**: Added via `addSkillProficiency()`
- **Toggleable**: Auto-create active state entries when toggled on

### Reapply on Load
`_reapplyCustomAbilityEffects()` runs during `loadFromJson()` to re-register all custom ability effects after deserialization.

## Favorites System
**Files**: state in `charactersheet-state.js` (~L22198–22365), UI in `charactersheet.js` (~L5837–6160).

Cross-tab "star this thing" backing the Actions hub favourites strip. `_data.favorites = [{id: "type:idSuffix", type, name, meta?}]`. Cap 8 by default.

API: `isFavorite(type, idSuffix)`, `addFavorite(favData, {max})`, `removeFavorite(id)`, `toggleFavorite(favData, {max})` (returns `"added"|"removed"|null`), `_resolveFavorite(fav)` (re-resolves entity, handles renames), `isFavoriteResolved(fav)`, `getOrphanedFavorites()`, `cleanupOrphanedFavorites()` (manual; orphans are NOT auto-pruned to protect against transient data-load failures).

Items use a parallel legacy favourites system that predates this one — don't duplicate.

### Overview "Favourite Spells" Card
**File**: `_renderQuickSpells` in `charactersheet.js` (~L7408).

The card on the overview titled "Favourite Spells" reads `state.getFavorites().filter(f => f.type === "spell")`, resolves each via `_resolveFavorite`, and renders a row per starred spell. Star buttons on rows in the **Spells tab** are the canonical way to add/remove entries. The renderer is also called from `_renderFavouriteStar` whenever a `type==="spell"` favourite toggles, so the overview refreshes immediately. No separate cap — it shares the 8-favourites cap.

## Overview "Resources" vs "Abilities" Cards
**Files**: `_renderResources` (~L5328) and `_renderOverviewAbilities` (~L5443) in `charactersheet.js`.

The two overview cards are intentionally non-overlapping:

- **Resources** = system / class-granted limited-use pools only — Channel Divinity, Rage, Ki, spell-resource pools, Stamina (TGTT combat-traditions pool), racial 1/day, etc. Sourced from `state.getResources()` + the stamina pool. **Custom abilities do NOT appear here.**
- **Abilities** = user-curated custom abilities only — surfaced from `state.getCustomAbilities()`. Each row has Use / Edit (✏️) / Star buttons; Edit opens `CharacterSheetCustomAbilities._showAbilityModal(id)` which exposes the icon picker. **Class resources do NOT appear here.**

CSS: `.charsheet__ability-name` and `.charsheet__resource-name` wrap with `overflow-wrap: anywhere; word-break: break-word;` so long names flow to a second line instead of being truncated by ellipsis. A `.charsheet__section-caption` element under each section title explains the split.

## Apply Buff Modal
**Files**: button in `charactersheet.js` (~L6411, Active States section, class `charsheet__apply-buff-btn`), helpers in `charactersheet-buffpicker-helpers.js`, effect application in `charactersheet-spells.js` (`_applyBuffEffects` ~L4318).

Lets non-casters apply party-cast buffs (Aid, Bless, Haste, Mage Armor) directly. Uses the **same** `_parseBuffs` registry as the casting flow, so an applied buff is mechanically identical to a cast one.

Helpers (pure, no DOM): `BUFF_CATEGORY_ORDER` (5 categories), `BUFF_CATEGORY_META`, `categoriseBuffEntry(spec)`, `buildBuffEffectChip(eff)`, `getBuffEffectChips(spec)`, `formatBuffDuration(duration, concentration)`, `isBuffSpellActive(displayName, activeStates)`.

Pipeline prefers `registryEffects` over parsed `buffs`; respects concentration cascade; disables already-active buffs with a badge.

## Lore Skills (TGTT)
**Files**: state in `charactersheet-state.js`, UI in `charactersheet.js::_renderLoreSkillsSection`.

TGTT variant rule: character-defined narrow knowledge skills with proficiency plus a flat per-skill bonus, without ability scaling. API: `getLoreSkills()`, `setLoreSkillBonus(name, bonus)` (floored at 0), `removeLoreSkill(name)`. Skills with `isLoreSkill: true` are filtered out of the main Skills table and rendered in their own section beneath it. Non-TGTT characters never see the section.

Rows use `getSkillBreakdown()` and `_formatModWithEffective(breakdown.canonical ?? breakdown.total, breakdown.total)` for the same intrinsic/effective display as other skills. Do not substitute `getSkillMod()` for the intrinsic number or store temporary penalties in the editable bonus. The tooltip uses the real breakdown; passives use `getPassiveScore()`, including passive modifiers, advantage/disadvantage and stance bonuses. This is presentation over existing State/roll mechanics, not a second Lore calculation.

## Conditional Modifiers (Unified Pipeline)
**Files**: helpers + aggregator in `charactersheet-state.js` (L28518–28750), picker + roll sites in `charactersheet.js` (L8960–9610), settings checkbox in `charactersheet.html` (~L256) wired in `_initDicePicker` (~L8336).

Two equivalent encodings for conditional advantage/disadvantage/bonus modifiers:
1. **Text-parsed**: `{type: "save:all", advantage: true, conditional: "against being frightened"}`
2. **Registry sub-typed**: `{type: "save:advantage:frightened"}` — sub-type slot accepts conditions, damage types, and `magic`/`disease`/`spells`

Both flow through the same gating + picker pipeline:
- `_isConditionalSaveSubtype(subtype)` classifies sub-types (returns false for ability codes/`all`/standard skills, true for conditions/damage types/keywords)
- `getModifiersForType` synthesizes a `conditional` field on registry sub-typed entries when queried via base type (e.g. `save:dex`), so both encodings appear identical to the aggregator
- `aggregateModifiers(type, {appliedConditionalIds = new Set()})` gates conditionals off by default, surfaces them in `result.conditionalsAvailable: [{id, name, conditional, advantage?, disadvantage?, bonus?, target?}]`, dedupes via `_buildConditionalModId`
- `getAdvantageState(type, opts)` / `getModifierBonus(type, opts)` forward opts unchanged
- A disabled ordinary row is off. Explicit `conditional` text still reaches the picker when `enabled: false` (parser default); neither flag state puts it into a standing check, skill, save or initiative total. `_isRollOnlyFlat` also excludes trailing qualifiers from those caches. Pre-adjustment initiative saves subtract the **old** named total to avoid turning a cached conditional into a manual grant.
- Roll handlers probe → `_pPickConditionalModifiers` modal → re-aggregate. `_resolveSkillCheck` merges selected `conditionalBonusContributions` by source ID across skill, effective check and linked tool. The receipt names selected flats in **Now**, not declined flats. `_rollSavingThrow` and both initiative handlers add only the selected-minus-probe delta; Indomitable retains the chosen save modifier. Direct ability and tool rolls already use the full aggregate instead of the cache.
- Page and Combat `_rollAttack` add the picked rows' `bonus` values to `getAttackBonusBreakdown().total`, not the full re-aggregated bonus. Use `isWeaponAttack` on both passes of the resolved `attack:melee|ranged:<ability>` query for standard weapons. Do not union an unqualified query: it can pick up other abilities. `rollAttackBonusDice` rolls active dice and selected dice by picker ID separately; Combat keeps the result in `postCtx.bonusDice` through Fortune.
- Escape hatch: `settings.skipConditionalPrompt` suppresses the picker; conditionals simply don't apply (no "always apply" mode by design — that would re-introduce the Dauntless Heritage bug)

## Initiative-triggered resource recovery
**Files**: state methods in `charactersheet-state.js`; shared trigger in `charactersheet-combat.js::_triggerInitiativeRecovery`.

Automatic initiative recovery belongs in a canonical state method, then runs through the shared combat hook before any optional prompt. This ordering prevents a cancelled Monk recovery prompt from suppressing an automatic feature.

- `restoreBardicInspirationOnInitiative()` implements Superior Inspiration through the canonical Bardic Inspiration resource and `setResourceCurrent()`, keeping the resource row and linked feature uses synchronized.
- PHB Bard unlocks Superior Inspiration at level 20 and restores an empty pool to 1.
- XPHB and TGTT Bards unlock it at level 18 and restore a pool below 2 to 2.
- Recovery is capped by the actual resource maximum, including low-Charisma characters whose maximum is 1.
- Do not represent automatic initiative recovery as an inert `resourceProperty`; the initiative hook must perform the mutation, refresh resource surfaces, and persist the character.
