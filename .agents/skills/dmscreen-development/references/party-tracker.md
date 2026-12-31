# Party Tracker Reference

Compressed reference for the Party Tracker: the standalone page `partytracker.html`, its data shape, engine, store and the `partyRoster.v1` roster contract, plus the read-only DM Screen panel. Full docs: `docs/partytracker/` (page) and `docs/dmscreen/01-party-tracker.md` (panel). Page rules: `.github/instructions/partytracker.instructions.md`.

## Where things live

| Layer | File | Notes |
|---|---|---|
| Page entry | `js/partytracker.js` | Theme first, store `pInit()`, shell, views; `AREAS` + `registerArea(name, mount)`; the capture-phase keydown map |
| Engine | `js/partytracker/partytracker-engine.js` | `PartyTrackerEngine` — pure, no DOM. Every rule below |
| Store | `js/partytracker/partytracker-store.js` | `PartyTrackerStore` — the single writer: persistence, undo, change events, debounced roster publish, first-run migration |
| Control | `js/partytracker/partytracker-control.js` | `createPartyControl` — exclusive editor, full-save viewers, takeover and recovery |
| Roster | `js/partytracker/partytracker-roster.js` | `PartyRosterStore` — the `partyRoster.v1` contract |
| Migration | `js/partytracker/partytracker-migrate.js` | `findLegacyParties` — read-only walk of the DM Screen save |
| Views | `js/partytracker/partytracker-view-*.js` | table, columns, checkbar, glance, drawer, import, settings, hover, popover, tooltip, toasts, chooser |
| Helpers | `partytracker-shell.js`, `-morph.js`, `-dom.js`, `-glance.js`, `-skill-info.js`, `-theme-model.js` | Shell/mounts, `morphHtml` keyed by `data-fk`, glance facts, skill hover text, themes |
| Serializer | `js/dmscreen/partytracker/dmscreen-partytracker-serial.js` | `PartyTrackerCharacterSerializer` — reused by the store |
| Importer | `js/dmscreen/partytracker/dmscreen-partytracker-import.js` | `PartyTrackerImporter` — Character Sheet JSON → character; reused by the store |
| DM Screen panel | `js/dmscreen/partytracker/dmscreen-partytracker.js` + `-view.js` | Read-only roster view (below) |
| Styles | `scss/partytracker.scss` + `scss/includes/partytracker-*.scss` → `css/partytracker.css` | Page. The panel keeps `scss/includes/dmscreen-party-tracker.scss` (`.dm-party__*`) |
| Tests | `test/jest/partytracker/`; `test/e2e/specs/party-tracker-shell.spec.ts`, `partytracker*.spec.ts` | `npm run test:unit -- test/jest/partytracker/` |

## Character Data Shape

The store keeps characters as `PartyTrackerCharacterSerializer.deserialize()` produces them:

```javascript
{
  id, name, race, player: string,
  classes: [{ name, level (1-20), source }],
  abilities: { str, dex, con, int, wis, cha },       // default 10
  saveProficiencies: { str..cha: boolean },
  skillProficiencies: { [skill]: 0|1|2 },             // all 25 keys; 2 = expertise
  toolProficiencies: string[], languages: string[],
  ac: number,                                          // default 10
  hp: { current, max, temp },                          // max 0 = HP not tracked
  deathSaves: { success, fail },                       // 0-3 each
  speed: { walk, fly, swim, climb, burrow },           // walk 30, others 0
  senses: { darkvision, blindsight, tremorsense, truesight },
  combatTraditions: string[],                          // TGTT codes
  exhaustionLevel, currentWeight: number, powerfulBuild: boolean,
  journeyActions: number,                              // 1-4
  overrides: { proficiencyBonus, skillBonuses, saveBonuses, carryCapacity, combatMethodDc },  // null = calculate
  bonuses: { skills, saves, passives, initiative },    // DM's flat extras (initiative = drawer's Initiative bonus)
  sheetBonuses: { initiative, skills, saves, passives } | null, // imported sheet's extras beyond PT maths; replaced on re-import
  notes: string,
  conditions: [{ name, source }], diseases: [{ name, source }],
  counters: [{ name, current, max }],
  characterSheetId: string|null,
}
```

## Serialization Keys

| Full | Short | Full | Short |
|------|-------|------|-------|
| name | n | abilities | ab |
| race | r | saveProficiencies | sv |
| classes | cl (`{n, l, s}`) | skillProficiencies | sp |
| toolProficiencies | tp | languages | lng |
| speed | spd | senses | sns |
| combatTraditions | ct | exhaustionLevel | exh |
| currentWeight | cw | powerfulBuild | pb |
| overrides | ov | bonuses | bon |
| journeyActions | ja | notes | nt |
| hp | hp (`{c, m, t}`) | deathSaves | ds (`{s, f}`) |
| conditions | cnd (`{n, s}`) | diseases | dis (`{n, s}`) |
| counters | ctr | characterSheetId | csid |
| sheetBonuses | sb | | |
| player | pl | | |

Settings: `et`=enableTgtt, `tcw`=thelemar_carryWeight, `tj`=thelemar_jumping, `tlb`=thelemar_linguisticsBonus, `tcr`=thelemar_criticalRolls, `exr`=exhaustionRules (default `"thelemar"`; the four `thelemar_*` default `true`).

**New fields need a `serialize()` key and a `deserialize()` default** — the store round-trips every character through the serializer, so a field without one is dropped.

Re-import: match `characterSheetId` first. Name-only defaults to **Add as new**. Pass the detached `expectedMatch` back to the store after the decision and recheck the original editor token. `mergeReimport` takes the new build and max HP but keeps current combat unless `replaceCombat` was confirmed. Lowering current HP to a new max requires `reduceHp`. Both choices preserve stable IDs and DM-owned fields. See `docs/partytracker/04-drawer-import-settings.md`.

Import derive: the page calls `pDeriveSheetValues(json)` (`js/partytracker/partytracker-cs-derive.js`), which lazily imports `charactersheet-state.js`, loads the export into a detached `CharacterSheetState` (exhaustion/conditions cleared) and reads its getters (AC, max HP, speeds, initiative, skills, saves, passives). `mapCharacterSheetData(json, {derived, settings})` takes AC/HP/speeds verbatim and stores the rest as deltas over PT maths in `sheetBonuses`. `derived = null` (load failed, console.warn) → static estimate: `_computeAc` mirrors the sheet's `getAc` (armor + capped Dex + shield + itemBonus + bonuses, or best AC formula), `customModifiers.initiative` → `sheetBonuses.initiative`. Sheet skill keys are normalised to camelCase; unknown ones dropped.

## Calculation Formulas

All in `PartyTrackerEngine`; views and the roster call it. Change maths there, with a test in `test/jest/partytracker/`. Full tables: `docs/partytracker/06-engine.md`.

```
getTotalLevel         = sum(classes[].level) || 1
getProficiencyBonus   = overrides.proficiencyBonus ?? floor((level - 1) / 4) + 2
getAbilityMod(ab)     = floor((score - 10) / 2)          // missing score = 10
getSkillBonus(skill)  = overrides.skillBonuses[skill] ?? (mod + profLevel × PB
                        + linguistics bonus (TGTT + thelemar_linguisticsBonus: +1 per non-Common language)
                        + sheetBonuses.skills[skill] + bonuses.skills[skill])
getSaveBonus(ab)      = overrides.saveBonuses[ab] ?? (mod + (prof ? PB : 0) + sheetBonuses.saves[ab] + bonuses.saves[ab])
getPassiveScore(sk)   = 10 + getSkillBonus(sk) + sheetBonuses.passives[sk] + bonuses.passives[sk]
getInitiativeBonus    = DEX mod + sheetBonuses.initiative + bonuses.initiative   // the ONLY initiative formula: table, drawer, glance, roster
```

Skill and save bonuses EXCLUDE exhaustion — it applies to the roll (`getRollOdds`).

- **Carry**: `overrides.carryCapacity`, else TGTT (`thelemar_carryWeight`) passive Might × 10, else STR × 15; Powerful Build doubles either. Load level `"warn"` > 75%, `"danger"` > 100% (strictly greater, on the rounded pct).
- **Jump** (standing = floor(running / 2)): 5e long = STR score, high = 3 + STR mod; TGTT (`thelemar_jumping`, raw Athletics A) long = 8 + A, high = floor(2 + A × 0.5).
- **TGTT**: `getCombatMethodDc` = `overrides.combatMethodDc` ?? 8 + PB + max(STR, DEX mod) + exhaustion DC penalty (null with TGTT off); `getStaminaMax` = 2 × PB.
- **Speed** `getSpeedInfo` → `{base, effective, isStopped, reasons}`: 2024 flat −5 ft × level → multipliers (2014 exhaustion 2+ halves, TGTT Slowed halves) → stops (2014 exhaustion 5+ or death, a speed-0 condition, 0 HP while HP is tracked). Speed-0 conditions follow the condition's own source ruleset; Stunned stops movement under 2014/TGTT, not 2024.

## Exhaustion Rules

| Rule set | Max | Death | d20 | DC | Speed |
|---|---|---|---|---|---|
| `thelemar` (default) | 10 | > 10 | −level | −level | unaffected |
| `2024` | 6 | at 6 | −2×level | none | −5 ft × level |
| `standard` (2014) | 6 | at 6 | none — disadvantage on checks (1+), attacks & saves (3+) | none | ×½ (2+), 0 (5+); HP max ½ (4+) |

## d20 Odds & Group Checks

```
d20FaceSucceeds(face, dc, bonus, {kind, tgttCrits})
  attacks: nat 20 hits, nat 1 misses; checks/saves: no auto success/fail (never clamped to 5–95%)
  TGTT crits (enableTgtt + thelemar_criticalRolls): nat 1 counts −5, nat 20 counts +5
pD20Success: count succeeding faces → p; advantage 1 − (1−p)², disadvantage p² (exact)
combineRollModes: any advantage + any disadvantage = normal
getRollOdds(char, settings, {kind, key, dc, mode}) → {p, bonus, rollBonus, mode, exhaustion, isDead, autoFail, disadvantage[]}
  rollBonus = bonus + exhaustion d20 penalty; disadvantage from conditions or 2014 exhaustion; dead/autoFail → p = 0
getConditionRollEffects: STR/DEX saves auto-fail while Paralyzed/Petrified/Stunned/Unconscious;
  DEX saves disadvantage while Restrained; checks disadvantage while Poisoned or Frightened
Method mode (TGTT check bar): p = 1 − pD20Success(methodDc, targetSaveBonus, {kind: "save", mode})
```

Group check: `getGroupCheckThreshold(n) = ceil(n/2)`; `groupCheckDistribution(ps)` → `{n, threshold, dist, pPass, pAllPass, pAllFail}` by exact DP:

```
dp[0] = 1
for each player i: next[j+1] += dp[j] × p[i]; next[j] += dp[j] × (1 − p[i])
pPass = sum(dp[threshold..N]); pAllPass = dp[N]; pAllFail = dp[0]
```

## Checks and compact rows

- Tips open on demand (`?` or help button), not over the first-run choices. Combat ranks **Initiative bonuses**, not turns. Show **At least k of n needed** and the probability, not an outcome. Use `formatOdds` (`<1%`, `>99%`; reserve 0%/100% for certainty).
- Below 900px the check toggle expands the controls; results follow the roster. `/`, `D` or a row's odds focus the DC/target bonus. Enter there or Esc within the expanded controls folds them first, without clearing the check.
- The separate **Why?** button explains a Skill, Ability or Save using `getRollBonusSources` and the evaluated row. `explainRow` calls `explainSkillCheck` without applying effects again. Method targets another creature and has no such breakdown.
- Compact rows (also when the board is narrower than 864px) keep name, HP and condition count together. Odds below the name are a separate target. **Stats** reveals the current lens's labelled values for all rows.

## Store (`PartyTrackerStore`)

- Attendance: `isPresent` (compressed `pr`), missing → present. Editor-only undoable `setAttendance`; re-import keeps it. `getCharacters` includes everyone; `getPresentCharacters` supplies active table/check/glance. Drawer toggles attendance; absent section keeps names editable and offers one-action return. All-absent is an intentional active-empty state.
- StorageUtil `PARTY_TRACKER_STORAGE` = `{v: 1, revision, settings, characters}` (compressed keys). Old save without revision → 0; missing key → no revision. Compare the **whole** loaded record under `PARTY_TRACKER_LOCK`, increment and verify by reading back. A restore may reuse a revision. Close editors before restoring; reload afterward.
- `#pt-root[data-pt-role]` settles on `editor` or `viewer`; read `#pt-status`. `partyTracker.control` (BroadcastChannel + transient localStorage key) carries handoff requests and invalidations only. Viewers reread the full save, including notes. Inspection, checks and **Export party** work; edits, imports and Undo do not.
- **Take over editing** waits for in-flight saves, then a real Web Lock grant and fresh `pInit()` (clears Undo). No locks → view only. Unfinished input or a failed draft blocks handoff. **Retry save** for a failed write; **Export draft** before reloading a conflict and reapplying the edit. **Saved here, not shared** → **Retry sharing** without rewriting the save.
- Site restore requests the Party lock, then exclusive `VeCt.STORAGE_RECORD_EDITORS` (both nonwaiting), then storage metadata. Any Party, Sheet or Journey editor prevents restore. Sheet and Journey require original-tab confirmation to hand off a record; Party keeps its own clean-save handoff.
- Events via `addChangeListener(fn)`: `load`, `add`, `update`, `remove`, `move`, `settings`, `import`, `undo`, `saveError`.
- Undoable (stack of 50): delete, damage, healing (undo also restores reset death saves), lowering current or temp HP via `setHp`, condition removal, re-import, DM Screen party import.
- First run (missing key only): editor reads type-22 panels via `findLegacyParties`, never writes the board. One party imports; several open a chooser. A deliberate decline saves an empty party.

## Roster Contract (`partyRoster.v1`)

- Raw `localStorage["partyRoster.v1"]` = `{v: 1, updatedAt, settings: {enableTgtt, exhaustionRules}, characters: RosterCharacter[]}`; live on `BroadcastChannel("party-roster")` as `{type: "roster", envelope}` (`null` on clear), `storage` event fallback.
- RosterCharacter: `id, name, classes, abilities, abilityMods, profBonus, skillProficiencies, skillBonuses, passives, toolProficiencies, journeyActions, hp, conditions, exhaustion, speed (effective), currentWeight, carryCapacity, ac, initiativeBonus, characterSheetId`. 18 core skill keys always; 7 TGTT keys only with `enableTgtt`.
- **Import provenance:** `RosterCharacter.importStatus` = `calculated` / `estimated` / `unknown` (`ist` in the save). Missing means `unknown`, not verified. The estimate checksum (`ish`) stays local. `retryCalculation` needs the same export and updates unedited totals without replacing current combat. It is not a re-import.
- **Writer: `PartyTrackerStore` only**, through `PartyRosterStore.publishEnvelope` / `clear`. The roster is a projection, **not** part of a site backup. On edit, debounce 250 ms, recheck the verified record, skip identical data and clear on a saved empty party. Load State takes the Party lock (`ifAvailable`) before the metadata lock. Only verified pruning of a tracked, present save also authorizes a clear, never an ordinary missing or unreadable save.
- **Readers**: DM Screen panel (`subscribe`); `DmScreenUtil.getPartyTrackerCharacters({board})` (roster-first, legacy panels only when no roster; used by Initiative Tracker import); Encounter Workspace (Add dialog Party member tab + difficulty badge, both live via `subscribe`); Journey Tracker (`createPartyAdapter` in `journeytracker-party.js`, via `PartyRosterStore.get`/`subscribe`; unsubscribes on `pagehide`).
- **Id stability**: an Encounter Workspace member's `characterId` is the roster character's `characterSheetId`, or `pt:<roster id>`. Never regenerate ids or drop `characterSheetId`.
- **Eligibility:** roster retains every identity plus `isPresent`; all-absent never clears transport. `getPresentPartyMembers` / `isPartyMemberPresent` filter panel/Initiative imports, Journey and combat imports/refresh. The cockpit hides/skips unique absent links via a read-only projection, preserving saved instances/HP/logs. Manual, missing and ambiguous links are untouched; legacy combat snapshots stay independent.
- Compatibility: add fields under `v: 1`; renaming/removing bumps the version.

## DM Screen Panel (read-only)

`PartyTracker` renders present members through the pure `dmscreen-partytracker-view.js` (`getRosterPanelModel` / `getRosterPanelHtml`): name, classes, HP `cur/max` + temp, AC, exhaustion, condition pills, a "Down" badge, and an "Open Party Tracker" link. Empty states: no roster, legacy characters awaiting import, empty party, everyone absent. It subscribes on render and unsubscribes in `onDestroy()` (also called when its DM Screen tab closes). `getState()` returns the legacy `{settings, characters}` unchanged for the page's migration. Fires `partyTrackerUpdate` `{roster}` per change per board (no listener).

## Skills Map

**Standard 18**: athletics(STR) acrobatics(DEX) sleightOfHand(DEX) stealth(DEX) arcana(INT) history(INT) investigation(INT) nature(INT) religion(INT) animalHandling(WIS) insight(WIS) medicine(WIS) perception(WIS) survival(WIS) deception(CHA) intimidation(CHA) performance(CHA) persuasion(CHA)

**TGTT 7**: cooking(WIS) culture(WIS) endurance(CON) engineering(INT) harvesting(DEX — Arcadia 11, matches the Character Sheet) linguistics(WIS) might(STR)

## Combat Traditions (17)

AM=Adamant Mountain, AK=Arcane Knight, BU=Beast Unity, BZ=Biting Zephyr, CJ=Comedic Jabs, EB=Eldritch Blackguard, GH=Gallant Heart, MG=Mirror's Glint, MS=Mist and Shade, RC=Rapid Current, RE=Razor's Edge, SK=Sanguine Knot, SS=Spirited Steed, TI=Tempered Iron, TC=Tooth and Claw, UW=Unending Wheel, UH=Unerring Hawk
