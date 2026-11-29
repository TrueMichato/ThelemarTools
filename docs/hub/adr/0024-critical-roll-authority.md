# ADR 0024: Critical-roll authority model

Status: Accepted (r17) for tier 1 (policy + one shared calculation); tiers 2 and 3 Not planned (recorded; revisit
only if the table asks for anti-tampering). Crits remain **Advisory**.

## Context

Traveler's Guide to Thelemar (TGTT, p.38) changes what a natural 1 or 20 does:

- On **non-attack** d20 rolls, a natural 20 gives +5 and a natural 1 gives −5.
- On **attack** rolls, a natural 20 hits and a natural 1 misses.

The Character Sheet and the DM Screen gate this rule through `thelemar_criticalRolls` under the TGTT master switch.
Campaign Hub can overlay that setting from a DM-selected rules version (ADR 0015, catalog id `tgtt.critical-rolls`),
and the rule-surface matrix lists it as **Advisory**.

Before r17:

1. **The calculation was duplicated.** The Sheet's `_rollD20` applied ±5 after choosing the kept face, four separate
   helpers rebuilt the `" + 5 [Nat 20]"` string, the fortune-intervention path recomputed ±5 without the rule gate,
   and the Party Tracker DC calculator reproduced the order in probability space. Nothing held them together (D0-F8).
2. **Some saves bypassed the rule.** Concentration checks (the Sheet modal `_promptConcentrationCheck`, the Combat
   tab "Conc. Save" button and its Focused Spell reroll, and Play Mode `_doConcentrationCheck` / the Focused Spell
   reroll) and end-of-state saves (`_pResolveStateEndSave`) rolled a d20
   directly, so the same Constitution save was governed or not depending on which button rolled it.
3. **The dice are not authoritative.** Every d20 comes from the browser's random-number generator. Roll History
   (`character.roll_history.v1`) stores a client-supplied `formula`, `total` and free-text `detail`, and reads keep
   only four truncated text fields (`projectRollHistoryEvent`). No event records the natural face, the roll class or
   the rules version.
4. **Release constraint.** r17 stays on protocol 6 with no SQL migration. Any change to the roll event shape or route
   schema needs a protocol bump (`docs/hub/realtime-protocol.md`, Protocol evolution).

ADR 0015 already says roll outcomes are not server-enforced. This ADR records how far authority goes now and what
would have to be true before it goes further.

## Decision owner answers

| Question | Answer |
|---|---|
| Q-D5-1 Which d20s are governed? | (a) Every non-attack, non-death-save d20, including concentration checks and end-of-state saves. |
| Q-D5-2 Attacks and death saves? | (a) Attacks keep auto-hit / auto-miss only; death saves keep the 5e nat-1 / nat-20 rules. Neither gets ±5. |
| Q-D5-3 Roll History label? | (a) No change; the breakdown text stays exactly `" + 5 [Nat 20]"` / `" - 5 [Nat 1]"`. |
| Q-D5-4 Authority? | (a) Crits stay Advisory with browser dice. Tier 1 is accepted; tiers 2 and 3 are not planned. |

## Decision

### 1. Three authority tiers

| Tier | Name | Server knows | Status |
|---|---|---|---|
| 1 | Policy + calculation | Whether the rule is on for the campaign; all clients compute the adjustment identically | **Accepted, implemented (r17)** |
| 2 | Structured roll evidence | Natural faces, kept face, roll class, crit adjustment, rules-version id; it checks internal consistency of the claimed total | Not planned |
| 3 | Authoritative dice | The server produces or commits the dice; the browser cannot choose them | Not planned |

The matrix row for crits stays **Advisory**. Neither code nor docs may call crits "Enforced" before tier 3.

### 2. Tier 1 contract

- **Policy.** The existing boolean `thelemar_criticalRolls`, resolved at each call site. A missing TGTT master
  counts as on on every surface, as for Linguistics (D3); only an explicit `enableTgtt: false` turns the rule off.
  The Sheet uses `CharacterSheetState.isTgttSubruleEffective("thelemar_criticalRolls")` (overlay-aware; saves that
  predate the flag keep the rule); the Party Tracker DC calculator uses the shared
  `isCriticalRollsRuleEffective(settings)` from `js/rules/rules-critical-rolls.js`, which wraps
  `isTgttSubruleEffective(settings, "thelemar_criticalRolls", {isMissingMasterOn: true})`. New Party Tracker
  workspaces still write `enableTgtt: false` explicitly, so a vanilla DM gets no TGTT crits. (The r17 D5 text had the
  PT read a missing master as off; the r18 integration reconciled it with D3.) No new rule parameters, no
  catalog-version bump, no evaluator-version bump.
- **One transformer.** The pure ESM module `js/rules/rules-critical-rolls.js` owns the roll-class taxonomy
  (`CRIT_ROLL_CLASS`, `GOVERNED_ROLL_CLASSES`, `EXCLUDED_ROLL_CLASSES` with reasons), `resolveKeptFace`,
  `getCritAdjustment` (an unknown class throws, so there is no silent bypass) and `formatCritBreakdown`, and documents
  the canonical order:
  `mode resolution → kept face → crit adjustment (governed classes only) → minimum-roll / fortune effects → modifiers and exhaustion`.
  The Sheet roller (`_rollD20` with a `rollClass`), the former bypass paths and the Party Tracker DC calculator all
  import it. The module also exports the gate `isCriticalRollsRuleEffective`, but each call site evaluates it and
  passes the answer in as `isRuleActive`; the module is pure.
- **Governed classes:** ability checks, saving throws (including concentration checks and end-of-state saves), skill
  and tool checks, initiative, and generic non-attack d20 rolls. Governed d20 tests that roll outside `_rollD20`
  apply the module themselves: the scroll Arcana check (`_useScroll`, skill), the zero-HP intervention save
  (`applyZeroHpIntervention`, save; a caller-supplied `total` is taken as final) and the gem empowerment check
  (`_showCraftingRollModal`, skill; the gem's own nat-20 success / nat-1 failure still decides those faces, the ±5
  moves only the total). Companion d20 tests do the same: the stat-block save buttons (`_showCompanionStatBlock`,
  save), `_rollCompanionSkillCheck` (skill) and `_rollCompanionInitiative` (initiative). Gambler Extra Luck recomputes the adjustment from the new natural face, like every fortune
  intervention.
- **Excluded classes**, each tagged with its reason at the call site:
  - attack rolls: a natural 20 hits and a natural 1 misses, with no ±5;
  - death saves: 5e rules (nat 1 = two failures, nat 20 = regain 1 HP), with no ±5;
  - table rolls (`table`): a d20 used as a random table or threshold roll, not a d20 test, so no ±5. Call sites: the
    staff last-charge destruction roll and the variant-component Wild Magic surge threshold.
  - `CharacterSheetState.executeSpellCast` rolls a spell attack and is tagged `attack`, as are both companion attack
    rolls (`_rollCompanionAttack` and `_showCompanionAttackOptions`). Play Mode's `_rollD20` is a
    bare RNG helper; its callers apply the module.
- **Unrelated mechanic.** The Journey Tracker's natural-20 / natural-1 risk classification (`classifySingleRoll`) is
  not governed by this rule and stays unchanged when the setting flips.
- **Roll History.** No route, payload or event change. The existing breakdown text is the only record.
- **Tests:** `test/jest/rules/RulesCriticalRolls.test.js` (mode × face × class × setting, master missing vs off,
  campaign overlay over the personal setting), `test/jest/dmscreen/CriticalRollsCrossSurfaceParity.test.js`
  (brute-force Sheet⇄Party Tracker parity with the master on and missing, gate agreement for every master/subrule
  combination read from the PT's real `_renderResults`, the explicit `enableTgtt: false` workspace default,
  death-save / attack / Journey Tracker negative controls) and
  `test/jest/charactersheet/CharacterSheetCriticalRollsBypass.test.js` (the former bypass paths, including the
  scroll, zero-HP intervention, gem empowerment, companion save / skill / initiative and Extra Luck paths, and the
  companion attacks as excluded).

### 3. What tier 2 would require (recorded, not planned)

1. A protocol bump (≥ 7) with a versioned `roll.logged` payload: `naturalFaces[]`, `keptFace`, `mode`, `rollClass`,
   `critAdjustment`, `rulesVersionId`, updating the event catalog, route schema, client projector and tests together.
2. The server recomputes `critAdjustment` with the same transformer and the effective settings of `rulesVersionId`,
   rejecting mismatches with a stable, non-enumerating error and a stale `rulesVersionId` like the carry write fence.
3. Version-1 events stay valid and display as "unverified client roll"; history is never rewritten.
4. A privacy review: natural faces of `dm_only` / `actor_and_dm` rolls follow the event's existing visibility.

Tier 2 proves consistency, not honesty: a client can still lie about its faces.

### 4. What tier 3 would require (recorded, not planned)

A separate ADR: a server roll command (or commit–reveal), idempotent receipts that may need SQL, a latency budget, a
local/offline story (local mode must keep working without the Hub), and a table decision that tamper-resistance is
worth the cost.

## Consequences

- **Positive:**
  - r17 ships tier 1 with no SQL, no protocol change and no catalog bump; older clients keep working and nothing new
    fails closed.
  - The Sheet's rolls and the DM's Party Tracker probabilities are pinned to agree by a brute-force test.
  - The same save behaves the same no matter which button rolled it.
  - The fortune-intervention recompute now respects the rule gate and the attack exclusion.
  - The authority claim stays honest: the matrix still says Advisory.
- **Negative:**
  - Roll totals remain client claims. A player can edit them, and the DM trusts them as at a physical table.
  - The former bypass paths were routed through the shared transformer, **not** through `_rollD20`, so they keep
    their own advantage logic and did **not** gain the conditional-modifier prompt. The only user-visible change is
    the ±5 on concentration checks, end-of-state saves, scroll Arcana checks, zero-HP intervention saves, gem
    empowerment checks and companion saves, skill checks and initiative when TGTT Critical Rolls is on (release
    note).
- **Neutral:** Initiative stays governed but is still not logged to Roll History (a separate product decision).

## Alternatives considered

- **Enforce now by server-side recomputation of the client total:** rejected. The server lacks the faces, so this
  needs tier-2 payloads anyway (protocol 7).
- **Make the crit rule an enum parameter (bonus size, include attacks / death saves):** rejected. It changes the catalog
  parameter shape and makes older clients fail closed.
- **Keep the duplicate calculations and add only a parity test:** rejected. It does not fix the bypass paths and keeps
  two implementations to maintain.
- **Merge the Journey Tracker natural-20 logic into the TGTT rule:** rejected. They are different mechanics.

## References

- `docs/hub/adr/0015-campaign-rules-policy.md`: the Advisory vs Enforced contract; roll outcomes not enforced.
- `docs/hub/campaign-rule-surface-matrix.md`: crits row; D0-F8.
- `js/rules/rules-critical-rolls.js`: the shared transformer.
- `js/hub/hub-campaign-rules.js`: `tgtt.critical-rolls` catalog entry and `isTgttSubruleEffective`.
- `js/hub/hub-roll-history.js`: `projectRollHistoryEvent` read projection.
- `js/charactersheet/charactersheet.js`: `_rollD20`, `_getCritAdjustment`, `_formatD20Breakdown*`,
  `_promptConcentrationCheck`, `_pResolveStateEndSave`, `_onDeathSave` (excluded); companion stat-block saves
  (`_showCompanionStatBlock`, save), `_rollCompanionSkillCheck` (skill), `_rollCompanionInitiative` (initiative);
  `_rollCompanionAttack` and `_showCompanionAttackOptions` (`attack`, excluded).
- `js/charactersheet/charactersheet-playmode.js`: `_rollConcentrationSave` (used by `_doConcentrationCheck` and the
  Focused Spell reroll).
- `js/charactersheet/charactersheet-combat.js`: `_rollDeathSave` (`rollClass: deathSave`); the Combat tab "Conc. Save"
  handler (`#charsheet-combat-conc-save` in `_initQuickStateButtons`, `concentration`, including its Focused Spell
  reroll).
- `js/charactersheet/charactersheet-inventory.js`: `_useScroll` (skill); staff last-charge roll (`table`).
- `js/charactersheet/charactersheet-state.js`: `applyZeroHpIntervention` (save); `executeSpellCast` (`attack`).
- `js/charactersheet/charactersheet-upgrades.js`: `_showCraftingRollModal` (skill).
- `js/charactersheet/charactersheet-spells.js`: `_rollVariantWildMagicSurge` (`table`).
- `js/dmscreen/partytracker/dmscreen-partytracker-dccalc.js`: `_calcFaceByFace`.
