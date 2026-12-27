# Spending and recovery: deployed baseline

Trace at `49ec65ab3`, before the [cast changes](07-spellcasting.md#casting-spells).
Paths below are in `js/charactersheet/`. A counter in a view is not necessarily
the owner. **Control** means a synthetic call through the named operation, not
a browser click or proof of disk persistence. Other paths are code traces only.

| Entry and choices | Owner and commitment | Completion, cancellation and correction |
|---|---|---|
| Spells Cast/menu; Page quick spells and favorites; Combat; Play `_executeCast` | `_castSpell` → `_pCastSpell`: source-qualified spell ID. Quick cast prefers base level, then first legal option; explicit level **and** Pact flag select exactly. Constraints, components, focus and metamagic precede action/SP and `setSpellSlots(...,{isExpenditure:true})` or `setPactSlotsCurrent`. | Result cancellation refunds; ordinary receipt checks revisions. Material payment then concentration/triggers, optional `pPublishCommittedSpellCast`, render and Page save. Correct via slot pips. **Control:** level-1 XPHB Cleric Guiding Bolt 2→1, one hook/save call; simultaneous repeat 2→0, two hooks/saves. Manually draining the chosen slot during setup still fired a hook and save. Same-level Warlock Pact 1→0 left ordinary 2→2. |
| Cantrip, either ritual entry, Mastery, Signature, no-slot, innate, Cartographer | Cantrips/rituals and Mastery cost no slot; Signature has its own use. `setResourceCurrent(resourceId)` pays a no-slot grant, `useInnateSpell(id)` may mirror a pool. `commitFeatureSpellCast(grant.id)` pays action and grant, with its own rollback receipt. | Setup cancellation precedes supply consumption. Cartographer does **not** publish the ordinary hook. Innate, signature and resource counters are separate from slot pips. Failed TGTT constraint checks disrupt before costs. Simulacrum creation uses a separate journal; detached companion casts commit via `CharacterSheetCompanionActor.run`, not its in-operation save stub. |
| Overview, Combat and Features; resource/rider picker, feature Use, manual pips | Page `_pUseResource` → `spendResourceUse(resource.id,{augmentFeatureId})` checks base and rider before spending. `setResourceCurrent` syncs `featureId` and `linkedInnateSpellId`; `setFeatureUses` syncs the first linked pool. `gem:<instance>:<key>` writes gem runtime. Synthetic Fighter IDs dispatch by kind, not independent balances. | Cancel picker/DC before payment. Activation or Page save plus `_refreshResourceDisplays` updates dependent views. Deferred damage maximization pays on an eligible damage roll, not on arm. Standalone feat uses are not automatically mirrored. `getResources()` runs repairs; inspect normalized inputs, not that getter, for previews. |
| Custom Abilities and Combat `_useCustomAbility` | `useCustomAbility(id)` pays own limited uses, linked row ID or Stamina; Combat checks and consumes the action. | Module saves and renders, Combat refreshes resource displays. Manual restore is `restoreCustomAbilityUse`. **Control:** cost 1 on linked row at 3 left resource/feature 2/3 vs 2/2 via `spendResourceUse`; TGTT Stamina cost 2 at 3 left 1 and rejected repeat. |
| Inventory/Combat powers, Play charge buttons, consumables | Inventory `_pInvokeItemPower` → `invokeItemPower(itemId,powerId)` checks availability, confirmed destruction, exact chosen charges, uses and linked pool. Deferred spell result/effects precede debit; pending hook follows it. `useItemCharge` in Play and `setItemCharges` in Inventory are separate manual paths. `_useConsumable` pays quantity via `consumeItem`; even a **failed** confirmed scroll check consumes it. | Decline destructive/scroll prompt before use. Inventory refresh and save; use charge +/- or quantity editing for manual correction. **Control:** fixed cost 2 at 1 refused and left 1; at 3 left 1. Deferred spell failure after effects and stale item choices unverified. |

## Rest paths

Sheet and Play open `CharacterSheetRest._showShortRestDialog` /
`_showLongRestDialog`. Confirmation captures one Undo snapshot, advances time,
applies choices, runs `_restoreResources`, restores Pact (also ordinary on long),
then saves and renders. Hit Dice, optional recovery slots, concentration,
conditions, exhaustion and class choices are not equivalent to a direct rest.
The separate long-rest elixir transaction uses State `onLongRest`. Simulacrum
also delegates to State; Page `_onShortRest`/`_onLongRest` have no direct JS
callers located. Do not run a second rest on top of the dialog.

**Control:** separate raw clones, dialog **helper** vs full State `on*Rest`,
not the enclosing dialogs or Undo. XPHB Fighter 5 Second Wind from zero
recovered 1 on short, 3 on long in both. An unmarked `featureId` link with
partial +1 recovered 2 vs 1 on short (`mirrorsFeatureUses` vs recovered ID
set); reachability of this synthetic legacy shape is unverified. A standalone
short-rest feat and innate use stayed at 0 vs 1 for either rest. Self-contained
custom uses stayed at 0 in both. Two `restShort` items at 4/5 (fixed 1 and
`1d6` rolling 3 once) each reached 5 on short and stayed at 4 on long.
`itemRechargesOnRest` treats restLong/dawn/dusk/midnight as long-rest triggers;
separate clock triggers still exist. These differences do not establish a new
table rule.
