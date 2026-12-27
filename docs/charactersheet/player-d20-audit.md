# Player d20 audit — exhaustion

**Scope:** standalone Sheet, from the skill correction `65439acf9` through
`e98c3c394`. This is a roll-path audit, not certification of every class,
modifier, effect, table ruling or shortcut. No change to Party, Journey,
Hub, permanent modifiers, save format or the E4 skill handler.

## Reproduce a changed result

Load a saved Ranger with Wisdom 14 and no save proficiency in Wisdom. Set
2014 exhaustion 2. In a disposable browser profile set
`charSheet._state.setD20RollSequence([12, 2])` before **each** roll and
press Enter on the Wisdom save. At level 2 it is **14**. At exhaustion 3
it used to stay 14; now it shows `2d20kl (12, 2) → 2 + 2`, total **4**.
Shift cancels the disadvantage, returning to 14. At 0 HP the same pair
marks a failed death save, not a success. Reload to check the mark. The
queue is runtime-only; reload or `setD20RollSource(null)` to clear it.

The shared UI adapter is `js/charactersheet/charactersheet-d20.js`.
It maps Sheet `2014` explicitly to the Party engine's `EXHAUSTION_RULES.PHB`
(`standard`), **not** its unknown-key fallback. It combines applicable
advantage/disadvantage, keys and removals before resolving the mode once.
Any number of opposing sources cancel to one die. `getInitiativeRollMode`
and `getDeathSaveRollMode` are standing reads, not complete player rolls.
`CharacterSheetState._getExhaustionD20Penalty()` remains the flat source.
Never subtract from a displayed standing bonus and then again at the roll.

## Dice and outcomes

No extra effects in this matrix. **N** means one face 12, keep 12;
**D** means faces 12 and 2, keep 2. Numbers are final totals, not bonuses.
2014 has **zero** flat adjustment: checks use D at level 1+, saves and
attacks at 3+. 2024 level 2 uses N and subtracts 4; Thelemar level 2 uses
N and subtracts 2. Thelemar DC reduction is separate. Natural effects use
the kept face, never the total or a discarded die.

| Player family (standing bonus) | 2014 before tier | 2014 at tier | 2024 L2 | Thelemar L2 | Downstream evidence |
|---|---:|---:|---:|---:|---|
| Survival (+5, E4) | N 17 | D 7 | N 13 | N 15 | DC 10 fails only on 7 |
| Raw Dex, untrained Dex tool, initiative (+2) | N 14 | D 4 | N 10 | N 12 | Receipt and dice; Combat initiative value; cancelling the picker draws nothing and skips recovery |
| Scroll Intelligence (Arcana) (+5) | N 17 | D 7 | N 13 | N 15 | DC 14: 7 and 13 now fail instead of casting. Success and failure consume one; cancel consumes none |
| CON save, concentration (+2) | N 14 | D 4 | N 10 | N 12 | DC 10: 4 breaks concentration on close. A disrupted conditional cast spends no slot. War Caster cancels D |
| Death save (+0) | N 12 | D 2 | N 8 | N 10 | Success, failure, failure, success. On 20/1 the kept 1 marks two failures; a lone natural 20 restores 1 HP even with a penalty |
| Strength of the Grave (+6) | N 18 | D 8 | N 14 | N 16 | DC 15: HP 1, 0, 0, 1. Previously 18 in all cases; roll history matches the transaction |
| Weapon, both spell badges, cast, feature attack (+5) | N 17 | D 7 | N 13 | N 15 | To-hit only. Cast history and class badge previously gave 17 in all cases. Combat stores the resolved mode and total |
| Flurry, Whirlpool (+5) | — | D 7 | N 13 | N 15 | Each of two strikes/targets; separate damage untouched |
| Force Ballista (+7) | N 19 | D 9 | N 15 | N 17 | Each ranged spell attack originates at a cannon. Single and dual activation use one Bonus Action, one save |

Other controls in `CharacterSheetExhaustionRolls.test.js`:

- Dance of the Country and Bloodlust use **2024 level 3** (−6) rather
  than level 2: +2 gives 14 / 4 / 8 / 12 in the column order above.
  Dance DC 10 adds one exhaustion on 4 or 8; Bloodlust DC 8 fails only
  on 4. Bloodlust's automatic failure and a paralyzed Dex save use no dice.
  The Bloodlust test supplies its trigger; it does not build the subclass.
- Gem Empowerment keeps its own natural override: 20/1 under disadvantage
  destroys the gem even at DC 1; dismissing the conditional picker leaves
  the gem and button intact. A paired proficient tool and skill at +5
  cancel D for 17; tool-specific advantage removal restores 7.
- Opposed sources, repeated declines around an acceptance, cancelled
  pickers, Shift, Ctrl/Command, removal effects, Poisoned, broad active
  targets and armor scope are independent controls. A shifted Overview or
  favorite attack now gets 17, not 7. Reckless melee advantage does not
  cancel a spell's disadvantage. A 2014 tier is a source, not a key override.

### Special rolls and replacements

| Route | Evidence and rule |
|---|---|
| `_pRollForcedMarch` → `resolveForcedMarchSave` | Marathoner rerolls the **save** with the original mode. +4 at DC 10: 12/2 → 6, 18/8 → 12. One Hit Die, no added exhaustion. Previously the first 16 bypassed the decision. |
| `_rollSavingThrow` → `_pMaybeApplyIndomitable` | Reroll the save in its resolved mode. XPHB Fighter 9: 12/2 → 4, 18/4 → 4 + 2 + 9 = 15, one use. This does not replay post-save abilities. |
| `_pMaybeApplySeekingSpell` | Reroll **one die**. 12/2 → 12/20, keep 12, +5 = 17; no crit from the discarded 20. The player still decides whether the initial attack missed. |
| Combat quick concentration and Play fallback Focused Spell | Replace the lower die, retain the other face and buff dice. Play: 2/5 → 15/5, +2 and a 1 from a buff = 8, concentration ends. Previously a fresh pair could pass. Combat: 5/15 → 18/15, +2 = 17. The normal damage modal is separate. |
| `_pMaybeApplyFortuneIntervention` → `applyD20Intervention` | Extra Luck is post-roll **advantage**, not another full test. 12/2 becomes the original 12; 2/12 becomes 2. Neither draws a third d20. The Bonus Action, use and table roll remain. From normal 2, a new 18 is recorded as the second die. Master of Fortune converts a kept 1 to 20: +2 gives 22, or 27 only with Thelemar criticals enabled. |
| Reckless / Brutal Strike | Reckless delegates to the weapon path. Brutal Strike checks for a disadvantage source before committing, then explicitly forgoes advantage. `CharacterSheetBrutalStrikeCombat` and `CharacterSheetRecklessAttack` cover the special gates. |

## Call-site inventory

Paths below are under `js/charactersheet/`; the names identify stable search
anchors rather than release-dependent line numbers. A delegate was traced,
not necessarily clicked separately.

| Entry | Actual boundary |
|---|---|
| `charactersheet.js` Overview and Abilities, `-playmode.js` check rows | `_rollAbilityCheck`, `_rollSavingThrow`, `_rollSkillCheck`; alternate abilities, contests and linked tools use the skill handler. `-crafting.js` Harvest and Cook delegate with a DC. `-inventory.js` `_useScroll` now delegates with explicit INT. `-upgrades.js` `_showCraftingRollModal` delegates but grades its own natural cases. |
| Tool dialog | Unpaired goes to `_rollToolCheck`; Save & Roll creates/links the skill before `_rollSkillCheck`. Both now forward gestures. Cancelling a roll does not undo creating a skill. |
| Initiative | `#charsheet-box-initiative`, Play vital chip and mobile FAB → Page `_rollInitiative`. Combat's separate `_rollInitiative` tested directly; the legacy `charsheet-roll-initiative` control isn't in the current HTML. |
| Death | `#charsheet-btn-deathsave` and mobile FAB → `_onDeathSave`; Combat `_rollDeathSave()` also backs the Focus reroll. Both use `rollDeathSave`. Play pips and explicit Combat marks are manual. Generic critical bonuses are suppressed; Defy Death and proficiency are separate. |
| Saves with consequences | Page `_pOfferZeroHpIntervention` passes the resolved face **and** total to State. `_pResolveStateEndSave` handles queued saves. Combat `_resolveHybridBloodlustAtTurnStart` uses the feature's eligibility and auto-fail. No generic reactive prompts added to automatic saves. |
| Concentration | Page `pGetConcentrationCheck` supplies the tier before State removals. Page `_promptConcentrationCheck` (also normal Play damage), Combat `_initQuickStateButtons`, Play `_doConcentrationCheck`, and Spells `_pHandleCastingConstraints` consume that check. Skip/Break and conditional Cancel are not failed rolls. |
| Weapons | Page `_rollAttack` for Overview, favorites and ordinary Play attacks; Combat `_rollAttack` for Combat, summoned/thrown spell weapons, Reckless, replacements and follow-ups. `getAttackBonusBreakdown` stays pre-exhaustion. |
| Spell attacks | Combat `_rollSpellAttack` and Spells `_rollSpellsTabAttack` are independent quick rolls. Play/Combat spell actions can reach `_castSpell` → `_showCastResult` → `_handleSpellEffects` instead. The latter test exercises the real attack result/history branch, not every casting entry or spell parser. |
| Additional attacks | Combat `_rollCombatActionDice` (also `_renderModalRollSection` and Radiant Sun Bolt `_executeFeatureAttackVolley`), `_executeFlurryOfBlows`, `_showWhirlpoolStrikeModal`, `_pShowEfaEldritchCannonActivationModal` and plural activation. State `activateEfaEldritchCannons` applies the flat adjustment to the submitted natural face. |

### Exceptions and follow-up

- **Non-player:** `_pRollCompanion`, companion operation `attackD20` and
  actor casts use separate actor inputs. No owner tier injected. NPC export,
  target save prompts and monster rolls are not player rolls. Companion
  regression controls passed; no NPC or monster rules audit.
- **Scripted, not tests:** last-charge destruction, variant Wild Magic,
  material interference, damage expressions and the Gambling Table use
  their own dice. Stored-item casts with `suppressCastRiders` retain their
  supplied stats. Manual marks, typed totals and passive scores are not
  re-rolled or re-graded. The low-level roller intentionally has no family.
- **Unverified / not implied:** no live player caller found for Play's
  private `_rollD20` or State `executeSpellCast`. Headless no-input defaults
  in `applyZeroHpIntervention` and `activateEfaEldritchCannons` and old
  adapters without Page's concentration helper are not equivalent to the
  tested UI. No new target picker during committed casts or automatic
  features. Exhaustion coverage does not certify every optional bonus die,
  all feat interactions, the Focus button's prior-mark accounting, every
  summoned weapon, or every spell's recognition as an attack.
- **Numeric conditional follow-up (`85a231831`):** E5 found a +2 “on trails”
  bonus leaking into standing Survival, saves and initiative. After the fix,
  a 12 before / declined / accepted gives **17/17/19** for +5 Survival and
  **14/14/16** for +2 saves and initiative. Raw Dex and direct Dex tool
  already gave **14/14/16**. These checks do not verify legacy attack caches.
- **Browser reach:** Chromium and WebKit desktop, keyboard save and persisted
  death mark passed. The separate CS-BUG-184 mobile follow-up corrected the
  WebKit obstruction at 200% text. In both browsers the 100% and 200% night
  cases tap Quick Actions at 390×844 and 320×640 and open the status AC action.
  E4's Chromium 200% skill tap also passed. No physical-device trial, release,
  offline upgrade or human acceptance claim.

## Receipt follow-up (standalone Sheet)

`player-d20.spec.ts` reloads a saved Ranger, rolls a 12 through the actual
controls, changes both ability scores and exhaustion, then opens history.
Wisdom check and save (+2, selected Compass +2) retain **16**. The same
+6 weapon retains **18** on Overview without Compass and **20** on Combat
with it. Each entry keeps its original type, total, choices and explanation.

`CharacterSheetExhaustionRolls` checks opposing sources, removals, one-shot
bonuses and post-roll changes. Receipts explain the **initial** modifier,
not subsequent spends. Missing or inconsistent sources (e.g. a save bonus
absent from the breakdown) are unavailable. Damage, spell attacks and
automatic saves are outside this receipt coverage.

### Weapon picker follow-up

On `38ab65ee4`, both standard weapon handlers missed a named `attack:melee`
choice on `attack:melee:str` and instead offered a DEX-only row. Even a
reachable `attack:all` die was not rolled. `CharacterSheetExhaustionRolls`
now checks decline / accept / decline through both handlers:

- With 2014 exhaustion 3 and +6 standing, choosing melee advantage and +2
  cancels disadvantage: **8 / 20 / 8** with faces 12 and 2.
- With no exhaustion, 12 + 5 and Bless rolling 1, a separate chosen d4
  rolling 3 gives **18 / 21 / 18**, not 18 every time. Overview damage
  stays 6. The Combat Fortune control keeps both rolled bonuses on revision.

`player-d20.spec.ts` checks a saved DEX weapon: only the selected attacks
add the displayed Aim d10 to the 18 or 20 above. History retains the exact
die after ability changes. `CharacterSheetBattleReadyRuntime` checks INT
instead of STR and cancels without rolling. Only ordinary weapon picker
choices changed, not always-on dice, unarmed, summoned or spell paths,
damage, or legacy attack caches. An unavailable die is reported, not paid.

## Repeat and integrate

Run `npm run test:unit -- --runInBand --no-coverage 'CharacterSheet(Exhaustion.*|D20ModeResolution|ConcentrationConsumers|CastingConcentrationIntegration|Marathoner|RogueSpecialtyDice|BrutalStrikeCombat|RecklessAttack)\.test'`.
Use `PW_PORT=<unused-port> npx playwright test player-d20.spec.ts skill-exhaustion.spec.ts --workers=1 --reporter=list`
with the configured Chromium project; for WebKit use the same web server
with a WebKit project override. The synthetic Jest fixtures replace random
inputs, UI presentation and choices, not the d20 resolver. Compare at an
unchanged base with the added tests: a single die on the tier cases must fail.

Ship the Page, `-combat`, `-spells`, `-playmode`, `-inventory`, `-upgrades`,
`-state` and new `-d20` JavaScript together. The helper imports the existing
Party engine and ClassUtils; State adds no imports. Coordinate the Sheet
import map and asset revision with the standalone integrator; Workbox's
`js/**/*.js` includes the new path, but that is not an upgrade rehearsal.
For rollback restore a consistent pre-E5 asset set, not individual cached
files. A code rollback cannot undo an already recorded or consumed outcome.
