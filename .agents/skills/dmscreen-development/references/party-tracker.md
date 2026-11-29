# Party Tracker Reference

Compressed reference for `PartyTrackerCharacter`, `PartyTrackerCharacterSerializer`, and `PartyTrackerDcCalc`.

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

Settings: `et`=enableTgtt, `tcw`=carryWeight, `tj`=jumping, `tlb`=linguisticsBonus, `tcr`=criticalRolls, `exr`=exhaustionRules

## Calculation Formulas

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
  (exhaustion is not included; the DC calculator adds getExhaustionD20Penalty() to skill/save rows)
```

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
TGTT:       max(50, 50 + 25 × getSkillBonusRaw("might"))
Override:   overrides.carryCapacity
```

TGTT applies when `isTgttSubruleEffective(settings, "thelemar_carryWeight", {isMissingMasterOn: true})`; the house tiers
when `getTgttSubruleSetting(settings, "thelemar_encumbranceTiers")` (missing = on). See the TGTT gate rules in `SKILL.md`.

### Jump Distances

Shared with the Character Sheet + PDF: `getJumpDistances()` → `computeJumpDistances()` in `js/rules/rules-jumping.js`. Don't re-implement the formula locally.

```
Standard:
  longRunning  = STR score       highRunning  = max(0, 3 + strMod)

TGTT (isTgttSubruleEffective(settings, "thelemar_jumping", {isMissingMasterOn: true})):
  ath = getSkillBonus("athletics")   // displayed bonus incl. skill bonuses/overrides
  longRunning  = 8 + ath         highRunning  = max(0, 2 + floor(ath / 2))

Standing (both) = floor(clampedRunning / 2)
```

Sheet-only inputs (jump multiplier, Stalker's Prowess, gemstone standing override) aren't known to the Party Tracker and are not passed. Tooltips use `formatJumpBreakdown(result, "long"|"high")`. Parity test: `test/jest/dmscreen/JumpingCrossSurfaceParity.test.js`.

### TGTT-Only

```
getCombatMethodDc() = 8 + profBonus + max(strMod, dexMod) + exhaustionDcPenalty
getStaminaMax()     = 2 × profBonus
```

## Exhaustion Rules

| Rule Set | Max | D20 Penalty | DC Penalty | Speed Penalty |
|----------|-----|-------------|-----------|--------------|
| thelemar | 10 | −level | −level | none |
| 2024 | 6 | −2×level | none | −5×level ft |
| 2014 | 6 | none | none | none |

All values come from the shared `js/rules/rules-exhaustion.js` (`getEffectiveExhaustionSystem`, `getExhaustionMaxLevel`,
`clampExhaustionLevel`, `getExhaustion{D20,Dc,Speed}Penalty`; module returns magnitudes, PT getters negate them).
`thelemar` is effective only while `enableTgtt` is on (missing = on); otherwise 2024 applies. Legacy `standard`/`classic`
read as `2014`; missing/unknown read as `2024`. `setExhaustionLevel()` clamps the level input; stored levels above a
lowered cap are not rewritten. Parity: `test/jest/dmscreen/ExhaustionCrossSurfaceParity.test.js`.

## DC Calculator

### Probability (Standard)

```
normal:  target = DC - bonus → (21 - target) / 20, clamped [5%, 95%]
advantage:  1 - (1-pNormal)²
disadvantage: pNormal²
```

### Probability (TGTT Critical Rolls)

Face-by-face: Nat 1 effective = 1−5+bonus, Nat 20 effective = 20+5+bonus. No 5%/95% clamp.
Advantage: iterate 400 pairs, take max face. Disadvantage: take min face. The ±5 follows the kept face.
`_calcFaceByFace` delegates to `js/rules/rules-critical-rolls.js` (`resolveKeptFace` / `getCritAdjustment`,
class `skill` or `save`) — the same transformer the Sheet's `_rollD20` uses. Never re-inline the ±5; parity is
pinned by `test/jest/dmscreen/CriticalRollsCrossSurfaceParity.test.js` (ADR 0024). The gate is the shared
`isCriticalRollsRuleEffective(settings)`: a missing `enableTgtt` counts as on, as on the Sheet (the workspace
default still writes `et: false`).

### Group Check DP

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

**TGTT 7**: cooking(WIS) culture(INT) endurance(CON) engineering(INT) harvesting(WIS) linguistics(WIS) might(STR)

## Combat Traditions (17)

AM=Adamant Mountain, AK=Arcane Knight, BU=Beast Unity, BZ=Biting Zephyr, CJ=Comedic Jabs, EB=Eldritch Blackguard, GH=Gallant Heart, MG=Mirror's Glint, MS=Mist and Shade, RC=Rapid Current, RE=Razor's Edge, SK=Sanguine Knot, SS=Spirited Steed, TI=Tempered Iron, TC=Tooth and Claw, UW=Unending Wheel, UH=Unerring Hawk

## Collapsed Row Elements

`name | race | classes | 🛡AC | 👁PPerc | 🔍PInv | 💡PIns | 🗣PLing(TGTT) | 🏋carry(warn/danger) | 👀senses | ➡⬆jump | 💤exh(danger) | conditions | TGTT stats | remove`
