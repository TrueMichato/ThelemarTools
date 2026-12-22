# Party Tracker Reference

Compressed reference for `PartyTrackerCharacter`, `PartyTrackerCharacterSerializer`, and `PartyTrackerDcCalc`.

> **The DM Screen panel is now read-only.** `PartyTracker` renders the shared `partyRoster.v1` roster through the pure `dmscreen-partytracker-view.js` (`getRosterPanelModel` / `getRosterPanelHtml`): name, classes, HP `cur/max` + temp, AC, exhaustion, condition pills, a "Down" badge, and an "Open Party Tracker" link to `partytracker.html`. Three empty states: no roster, legacy characters awaiting import, empty party. Its `getState()` returns the legacy `{settings, characters}` unchanged so the page's migration can read it. The editing classes below (`PartyTrackerCharacter`, `PartyTrackerDcCalc`) are no longer used by the panel; the data shape and serializer still are (by `PartyTrackerStore`).

## Character Data Shape

```javascript
{
  id, name, race: string,
  classes: [{ name, level (1-20), source }],
  abilities: { str, dex, con, int, wis, cha },     // default 10
  saveProficiencies: { str..cha: boolean },
  skillProficiencies: { [skill]: 0|1|2 },           // 0=none, 1=prof, 2=expertise
  toolProficiencies: string[],
  languages: string[],
  ac: number,                                        // default 10
  speed: { walk, fly, swim, climb, burrow },         // default walk=30
  senses: { darkvision, blindsight, tremorsense, truesight }, // default 0
  combatTraditions: string[],                        // TGTT tradition codes
  exhaustionLevel: number,
  currentWeight: number,
  journeyActions: number,                            // 1-4, activity slots
  overrides: { proficiencyBonus, skillBonuses, saveBonuses, carryCapacity, combatMethodDc },
  bonuses: { skills, saves, passives },
  notes: string,
  conditions: [{ name, source }],
  diseases: [{ name, source }],
  counters: [{ name, current, max }]
}
```

## Serialization Keys

| Full | Short | Full | Short |
|------|-------|------|-------|
| name | n | abilities | ab |
| race | r | saveProficiencies | sv |
| classes | cl | skillProficiencies | sp |
| toolProficiencies | tp | languages | lng |
| speed | spd | senses | sns |
| combatTraditions | ct | exhaustionLevel | exh |
| currentWeight | cw | overrides | ov |
| bonuses | bon | journeyActions | ja |
| notes | nt | conditions | cnd |
| diseases | dis | counters | ctr |
| characterSheetId | csid | | |

`csid` = the Character Sheet export's `id` (default `null`, omitted when null). `PartyTrackerImporter.findReimportMatch(existing, incoming)` matches by `characterSheetId` first, then by case-insensitive name (only against members without a different sheet id); `mergeReimport(old, incoming)` keeps the old `id`, `counters`, `notes`, `bonuses`, `overrides`, `journeyActions`, `diseases`.

Settings: `et`=enableTgtt, `tcw`=carryWeight, `tj`=jumping, `tlb`=linguisticsBonus, `tcr`=criticalRolls, `exr`=exhaustionRules

## Calculation Formulas

All formulas live in the pure engine `js/partytracker/partytracker-engine.js` (`PartyTrackerEngine`; ES module + `globalThis`, no DOM). `PartyTrackerCharacter.getX()` wraps `PartyTrackerEngine.getX(data, settings, ...)`; `PartyTrackerDcCalc` and `_updateSummary()` call the engine directly. Add or change maths there, with a test in `test/jest/partytracker/` (`npm run test:unit -- test/jest/partytracker/`).

### Core

```
getTotalLevel()      = sum(classes[].level) || 1
getProficiencyBonus() = override ?? floor((totalLevel - 1) / 4) + 2
getAbilityMod(ab)    = floor((abilities[ab] - 10) / 2)
```

### Skill Bonus

```
getSkillBonus(skill):
  override → return
  base = abilityMod + (profLevel × profBonus)
  if linguistics + TGTT: += linguisticsBonus  (count of non-"common" languages)
  += bonuses.skills[skill]
```

Skill and save bonuses EXCLUDE exhaustion (it applies to the roll — `getRollOdds`).

### Save Bonus

```
getSaveBonus(ab):
  override → return
  base = abilityMod + (hasProficiency ? profBonus : 0)
  += bonuses.saves[ab]
```

### Passive

```
getPassiveScore(skill) = 10 + getSkillBonus(skill) + bonuses.passives[skill]
```

### Carry Capacity

```
Standard:   STR × 15
TGTT:       getPassiveScore("might") × 10
Override:   overrides.carryCapacity
Powerful Build doubles Standard/TGTT.
Load: getLoadInfo() → {weight, capacity, pct, level}; level "warn" > 75%, "danger" > 100%
```

### Jump Distances

```
Standard:
  longRunning  = STR score       longStanding  = floor(STR / 2)
  highRunning  = 3 + strMod      highStanding  = floor((3 + strMod) / 2)

TGTT:
  ath = getSkillBonusRaw("athletics")
  longRunning  = 8 + ath         longStanding  = floor((8 + ath) / 2)
  highRunning  = floor(2 + ath×0.5)  highStanding = floor((2 + ath×0.5) / 2)
```

### TGTT-Only

```
getCombatMethodDc() = 8 + profBonus + max(strMod, dexMod) + exhaustionDcPenalty
getStaminaMax()     = 2 × profBonus
```

## Exhaustion Rules

| Rule Set | Max | Death | D20 Penalty | DC Penalty | Speed |
|----------|-----|-------|-------------|-----------|-------|
| thelemar | 10 | > 10 | −level | −level | unaffected |
| 2024 | 6 | at 6 | −2×level | none | −5×level ft |
| standard (2014) | 6 | at 6 | none — disadvantage on checks (1+), attacks & saves (3+) | none | ×½ (2+), 0 (5+); HP max ½ (4+) |

`getExhaustionEffects(level, variant)` returns all of this. `getSpeedInfo()` applies flat 2024 penalty → multipliers (2014 halving, TGTT Slowed) → stops (2014 exh 5+, speed-0 conditions, 0 HP).

## DC Calculator

### Probability (Standard)

```
pD20Success(dc, bonus, {mode, kind, tgttCrits})
normal:  target = DC - bonus → clamp((21 - target) / 20, 0, 1)
         NO 5%/95% clamp for checks/saves; only kind "attack" has nat 20 hit / nat 1 miss
advantage:  1 - (1-pNormal)²
disadvantage: pNormal²
getRollOdds(char, settings, {kind, key, dc, mode}) adds exhaustion: −level (thelemar),
  −2×level (2024), disadvantage folded into mode (2014); dead → 0
```

### Probability (TGTT Critical Rolls)

Nat 1 effective = 1−5+bonus, Nat 20 effective = 20+5+bonus. Adv/dis use the same 1−(1−p)² / p² formulas (exact: success is monotone in the face).

### Group Check DP

`groupCheckDistribution(ps)` → `{n, threshold, dist, pPass, pAllPass, pAllFail}`; `threshold = getGroupCheckThreshold(n) = ceil(n/2)`.

```
dp[0] = 1
for each player i:
  next[j+1] += dp[j] × p[i]     // success
  next[j]   += dp[j] × (1-p[i]) // failure
pPass = sum(dp[ceil(N/2)..N])
pAllPass = dp[N], pAllFail = dp[0]
```

## Skills Map

**Standard 18**: athletics(STR) acrobatics(DEX) sleightOfHand(DEX) stealth(DEX) arcana(INT) history(INT) investigation(INT) nature(INT) religion(INT) animalHandling(WIS) insight(WIS) medicine(WIS) perception(WIS) survival(WIS) deception(CHA) intimidation(CHA) performance(CHA) persuasion(CHA)

**TGTT 7**: cooking(WIS) culture(INT) endurance(CON) engineering(INT) harvesting(WIS) linguistics(INT) might(STR)

## Combat Traditions (17)

AM=Adamant Mountain, AK=Arcane Knight, BU=Beast Unity, BZ=Biting Zephyr, CJ=Comedic Jabs, EB=Eldritch Blackguard, GH=Gallant Heart, MG=Mirror's Glint, MS=Mist and Shade, RC=Rapid Current, RE=Razor's Edge, SK=Sanguine Knot, SS=Spirited Steed, TI=Tempered Iron, TC=Tooth and Claw, UW=Unending Wheel, UH=Unerring Hawk

## Collapsed Row Elements

`name | race | classes | 🛡AC | 👁PPerc | 🔍PInv | 💡PIns | 🗣PLing(TGTT) | 🏋carry(warn/danger) | 👀senses | ➡⬆jump | 💤exh(danger) | conditions | TGTT stats | remove`
