# Rules Engine

← [Party Tracker docs](./README.md)

`js/partytracker/partytracker-engine.js` exports `PartyTrackerEngine`, a frozen object of pure functions, also set on `globalThis`. Every derived number the Party Tracker shows is computed here: modifiers, skills, passives, carry and load, jump, speeds, exhaustion, d20 odds and group checks.

The module:

- has **no DOM and no dependencies**, not even site globals such as `CryptUtil`;
- never mutates its inputs.

It is shared by the page, the roster projection (`toRosterCharacter`) and the DM Screen. New calculations belong here, each with a test in `test/jest/partytracker/`.

**Conventions**

- `char` is a deserialized Party Tracker character (see [Character data](#character-data)).
- `settings` is the Party Tracker settings object: `enableTgtt`, `thelemar_*`, `exhaustionRules`.
- Missing fields fall back to defaults. Probabilities are in [0, 1].

## Character data

The store keeps characters in the shape produced by `PartyTrackerCharacterSerializer.deserialize` (`js/dmscreen/partytracker/dmscreen-partytracker-serial.js`). The serializer stores them with compressed keys and fills a default for every missing field.

| Field | Key | Default / notes |
|---|---|---|
| `id` | `id` | A new uid when missing. Stable for the character's life (see [id stability](./05-roster-and-store.md#id-stability)). |
| `name`, `race`, `player` | `n`, `r`, `pl` | `""` |
| `classes` | `cl` (`{n, l, s}`) | `[{name: "", level: 1, source: null}]` |
| `abilities` | `ab` | Each score 10 |
| `saveProficiencies` | `sv` | All `false` |
| `skillProficiencies` | `sp` | `0`, `1` or `2` (expertise) for all 25 skills |
| `toolProficiencies`, `languages` | `tp`, `lng` | `[]` |
| `ac` | `ac` | 10 |
| `hp` | `hp` (`{c, m, t}`) | `{current: 0, max: 0, temp: 0}`. **Max 0 = HP not tracked.** |
| `deathSaves` | `ds` (`{s, f}`) | Success and fail, each 0–3 |
| `speed` | `spd` | `{walk: 30, fly: 0, swim: 0, climb: 0, burrow: 0}` |
| `senses` | `sns` | darkvision, blindsight, tremorsense, truesight: 0 |
| `exhaustionLevel` | `exh` | 0 |
| `currentWeight`, `powerfulBuild` | `cw`, `pb` | 0, `false` |
| `journeyActions` | `ja` | 1 (1–4) |
| `combatTraditions` | `ct` | TGTT codes, e.g. `"AM"`, `"BZ"` (`PartyTrackerCharacterSerializer.COMBAT_TRADITIONS`, 17 entries) |
| `overrides` | `ov` | `proficiencyBonus`, `skillBonuses{}`, `saveBonuses{}`, `carryCapacity`, `combatMethodDc`. `null` or missing means "calculate". |
| `bonuses` | `bon` | The DM's flat bonuses on top: `skills{}`, `saves{}`, `passives{}`, and `initiative` (the drawer's Initiative bonus). Import never writes them. |
| `sheetBonuses` | `sb` | What the imported Character Sheet adds beyond the Party Tracker's own maths: `{initiative, skills{}, saves{}, passives{}}` (nonzero integers only). `null` when not imported. Replaced on re-import. See [import](./04-drawer-import-settings.md#character-sheet-import-partytracker-view-importjs). |
| `importStatus`, `estimateHash` | `ist`, `ish` | `calculated`, `estimated` or `unknown` (default). Only estimates keep a local checksum for [retry](./04-drawer-import-settings.md#retry-an-estimate); otherwise `null`. |
| `conditions`, `diseases` | `cnd`, `dis` (`{n, s}`) | `[{name, source}]` |
| `counters` | `ctr` | `[{name, current, max}]` |
| `notes` | `nt` | `""` |
| `characterSheetId` | `csid` | The Character Sheet's id when imported, else `null` |

**New fields need a default in `deserialize()`.** Otherwise old saves, and the store's normalising round-trip, drop them.

Settings use `serializeSettings`/`deserializeSettings`:

| Setting | Key | Default |
|---|---|---|
| `enableTgtt` | `et` | `false` |
| `thelemar_carryWeight` | `tcw` | `true` |
| `thelemar_jumping` | `tj` | `true` |
| `thelemar_linguisticsBonus` | `tlb` | `true` |
| `thelemar_criticalRolls` | `tcr` | `true` |
| `exhaustionRules` | `exr` | `"thelemar"` |

## Constants

| Export | Value |
|---|---|
| `ABILITIES` | `str dex con int wis cha` |
| `SPEED_MODES` | `walk fly swim climb burrow` |
| `STANDARD_SKILLS` | The 18 core skills, in display order (camelCase keys) |
| `TGTT_SKILLS` | `cooking culture endurance engineering harvesting linguistics might` |
| `SKILL_TO_ABILITY` | The skill → ability map (TGTT skills below) |
| `EXHAUSTION_RULES` | `{THELEMAR: "thelemar", XPHB: "2024", PHB: "standard"}`. `DEFAULT_EXHAUSTION_RULES` is `"thelemar"`. |
| `LOAD_THRESHOLDS` | `{warn: 75, danger: 100}` (percent) |
| `ROLL_MODES` | `{NORMAL: "normal", ADVANTAGE: "advantage", DISADVANTAGE: "disadvantage"}` |

TGTT skill abilities:

| Ability | Skills |
|---|---|
| Wis | Cooking, Culture, Linguistics |
| Con | Endurance |
| Int | Engineering |
| **Dex** | Harvesting (per Arcadia 11, matching the Character Sheet) |
| Str | Might |

## Modifiers, skills and passives

| Function | Rule |
|---|---|
| `getTotalLevel(char)` | Sum of class levels, or 1 |
| `getProficiencyBonus(char)` | `overrides.proficiencyBonus`, else `floor((level − 1) / 4) + 2` |
| `getAbilityMod(char, ab)` | `floor((score − 10) / 2)`. A missing score counts as 10. |
| `isTgttOn(settings)` | `!!settings.enableTgtt` |
| `getSkillKeys(settings)` | The 18 core skills, plus the 7 TGTT skills when TGTT is on |
| `getSkillBonusRaw(char, skill)` | Ability mod + proficiency level × PB. No overrides, no bonuses. |
| `getSkillBonus(char, settings, skill)` | `overrides.skillBonuses[skill]` if set, else the raw bonus, plus the **Linguistics bonus** (TGTT with `thelemar_linguisticsBonus`: +1 per known language other than Common, via `getLinguisticsBonus`), `sheetBonuses.skills[skill]` and `bonuses.skills[skill]` |
| `getSaveBonus(char, ab)` | `overrides.saveBonuses[ab]` if set, else mod + PB (if proficient) + `sheetBonuses.saves[ab]` + `bonuses.saves[ab]` |
| `getPassiveScore(char, settings, skill)` | `10 + getSkillBonus + sheetBonuses.passives[skill] + bonuses.passives[skill]` |
| `getInitiativeFlatBonus(char)` | `bonuses.initiative`, rounded; 0 when unset or not a finite number |
| `getInitiativeSheetBonus(char)` | `sheetBonuses.initiative`, rounded; 0 when unset |
| `getInitiativeBonus(char)` | Dex mod + `getInitiativeSheetBonus` + `getInitiativeFlatBonus`. The **only** initiative formula: the table column, the drawer's "Init", the glance order and the roster's `initiativeBonus` all use it. |

Skill and save bonuses **exclude exhaustion**, matching the Character Sheet. Exhaustion applies to the roll instead (see [d20 odds](#d20-odds)).

`getRollBonusSources(char, settings, {kind, key})` supplies the standing components used by the skill and save getters, or the ability modifier alone. The check bar's `explainRow` projects them and the evaluated `getRollOdds` row into `js/shared/check-explanation.js`. It checks the sums and dice sources without applying the modifiers again or changing group odds.

## Carry, load and jump

| Function | Rule |
|---|---|
| `getCarryCapacity(char, settings)` | `overrides.carryCapacity` if set. Otherwise, with TGTT and `thelemar_carryWeight`, passive Might × 10; else STR score × 15. **Powerful Build doubles either rule.** |
| `getLoadLevel(pct)` | `"danger"` when > 100, `"warn"` when > 75, else `"ok"` (strictly greater) |
| `getLoadInfo(char, settings)` | `{weight, capacity, pct, level}`. `pct` is rounded (0 when capacity is 0), and `level` comes from the rounded value. |
| `getPartyLoad(chars, settings)` | The same shape, from the party's summed weight and summed capacity |
| `getJumpDistances(char, settings)` | `{longRunning, longStanding, highRunning, highStanding}` in ft, as below |

Jump distances (standing is half the running distance, floored):

| Rules | Long jump | High jump |
|---|---|---|
| 5e | STR score | 3 + STR mod |
| TGTT (`thelemar_jumping`), using the raw Athletics bonus A | 8 + A | `floor(2 + A × 0.5)` |

## Exhaustion

| Function | Returns |
|---|---|
| `normalizeExhaustionRules(v)` | The variant, or `"thelemar"` for anything unknown |
| `getExhaustionRules(v)` | `{variant, label, maxLevel, deathAt}` |
| `getExhaustionEffects(level, v)` | Everything a level does: `isDead`, `d20Penalty`, `dcPenalty`, `speedPenalty`, `speedMultiplier`, `disadvantage{checks, saves, attacks}`, `hpMaxHalved` |
| `getCharExhaustion(char, settings)` | The effects for the character's level |
| `getExhaustionD20Penalty`, `getExhaustionDcPenalty`, `getExhaustionSpeedPenalty`, `getMaxExhaustion` | Shortcuts |

| Variant | Max level | Dies at | Effects |
|---|---|---|---|
| Thelemar (`thelemar`, default) | 10 | 11 ("exceeds 10") | d20 tests −level; Combat Method (and spell) save DCs −level; speed unaffected |
| 2024 (`2024`) | 6 | 6 | d20 tests −2 × level; −5 ft × level to every speed the character has |
| 2014 (`standard`) | 6 | 6 | L1 disadvantage on checks; L2 speed halved; L3 disadvantage on attacks and saves; L4 HP max halved; L5 speed 0. No flat penalty. |

## TGTT values

| Function | Rule |
|---|---|
| `getCombatMethodDc(char, settings)` | `null` with TGTT off. Otherwise `overrides.combatMethodDc`, else 8 + PB + max(STR mod, DEX mod) + exhaustion DC penalty. |
| `getStaminaMax(char, settings)` | 2 × PB with TGTT on, else 0 |

## Speed

`getSpeedInfo(char, settings)` returns `{base, effective, isStopped, reasons[{kind, label}]}`. `getEffectiveSpeeds` returns just `effective`, and that is what the roster publishes.

Base speeds: walk defaults to 30 and every other mode to 0. A mode with base 0 stays 0. The steps, in order:

1. **2024 exhaustion:** a flat −5 ft × level penalty.
2. **Multipliers:** 2014 exhaustion halves speed from level 2, and TGTT *Slowed* halves it.
3. **Stops**, which set every speed to 0:
   - 2014 exhaustion at level 5+, or death from exhaustion;
   - a speed-0 condition;
   - 0 HP while HP is tracked (`isDowned`).

Results are floored and never negative.

A **speed-0 condition** follows the ruleset of the condition's own `source` (PHB → 2014, XPHB → 2024, TGTT → TGTT). If it has no source, the exhaustion variant's ruleset applies.

- **Every ruleset:** Grappled, Restrained, Paralyzed, Petrified and Unconscious.
- **Stunned:** stops movement under 2014 and TGTT, but **not** under 2024.
- **Never:** Incapacitated alone never stops movement, and Prone only limits it to crawling.

`reasons` holds labels such as `Exhaustion 2: -10 ft`, `Restrained: speed 0` and `0 HP: speed 0`. When walking speed is reduced, the table's speed cell shows them in its tooltip.

## d20 odds

| Function | Rule |
|---|---|
| `combineRollModes(...modes)` | Any advantage plus any disadvantage gives a normal roll, however many there are of each |
| `d20FaceSucceeds(face, dc, bonus, {kind, tgttCrits})` | **Attacks:** a natural 20 always hits and a natural 1 always misses. **Checks and saves:** no automatic success or failure, so +10 against DC 5 is certain and +0 against DC 25 is impossible. With TGTT critical rolls, a natural 1 counts −5 and a natural 20 counts +5. |
| `pD20Success(dc, bonus, {mode, kind, tgttCrits})` | Counts the succeeding faces to get p. Advantage = 1 − (1 − p)²; disadvantage = p². These are exact, because success is monotone in the kept face under every rule here. |
| `isTgttCritsOn(settings)` | TGTT on **and** `thelemar_criticalRolls` |
| `getConditionRollEffects(char, {kind, key})` | `{autoFail, disadvantage}`, each the responsible condition's name or `null`. See the list below. |
| `getRollStatus(char, settings, {kind, key})` | Exhaustion effects, automatic failure, all distinct disadvantage reasons and a `blocked` reason for downed or dead-from-exhaustion heroes. No skill bonus or roll mode is baked in. |
| `getRollOdds(char, settings, {kind, key, dc, mode})` | `{p, bonus, rollBonus, mode, exhaustion, isDead, autoFail, disadvantage[]}` for a skill check, a raw ability check or a save |

The condition rules in `getConditionRollEffects`:

- **STR and DEX saves** fail automatically while Paralyzed, Petrified, Stunned or Unconscious.
- **DEX saves** have disadvantage while Restrained.
- **Checks** have disadvantage while Poisoned or Frightened.

`getRollOdds` works the roll out like this:

1. **Bonus.** It takes the displayed bonus: the save bonus, the ability mod, or the skill bonus.
2. **Exhaustion penalty.** It adds the exhaustion d20 penalty, giving `rollBonus`.
3. **Mode.** It combines the chosen mode with any disadvantage. Disadvantage comes from a condition, or from 2014 exhaustion (checks from level 1, saves from level 3). `disadvantage[]` lists the causes, e.g. `"Poisoned"` or `"Exhaustion 3"`.
4. **Result.** A character dead from exhaustion, or failing automatically, has p = 0.

The check bar excludes downed heroes separately from calculating odds. The [Journey adapter](../journeytracker/02-journey-activities.md#survival-and-stealth) uses the same `getRollStatus` for Survival and Stealth. It keeps the roster's published skill bonuses intact so the roll can combine personal effects with tools, pace and weather once.

In the check bar's **Method** mode (TGTT), the roll is turned around. p is the chance that a target with save bonus +N fails against the character's Combat Method DC: `1 − pD20Success(methodDc, N, {kind: "save", mode})`. See [Check bar](./03-checkbar-and-glance.md).

## Group checks

`getGroupCheckThreshold(n)` = `ceil(n / 2)`: at least half the group must pass. That is 1 of 2, 2 of 3 or 4, and 3 of 5 or 6.

`groupCheckDistribution(ps)` returns `{n, threshold, dist, pPass, pAllPass, pAllFail}`.

- `dist[j]` is the probability that exactly `j` characters pass.
- Each character has their own odds, so this is an exact dynamic program, not a binomial.
- An empty group returns all-zero probabilities.

```js
let dist = [1];                       // 0 of 0 have passed
for (const p of ps) {
	const next = new Array(dist.length + 1).fill(0);
	dist.forEach((d, j) => { next[j + 1] += d * p; next[j] += d * (1 - p); });
	dist = next;
}
pPass = sum(dist[threshold..n]); pAllPass = dist[n]; pAllFail = dist[0];
```
