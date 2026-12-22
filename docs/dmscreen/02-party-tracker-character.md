# Party Tracker — Character Model

`PartyTrackerCharacter` is the data model and UI renderer for individual characters in the Party Tracker. It stores all character fields, exposes derived values (ability mods, skill bonuses, carry capacity, jump distances, speeds), and renders both collapsed summary rows and expanded editing forms.

The derived-value methods below are thin wrappers: the maths lives in the pure, DOM-free **Party Tracker engine**, `js/partytracker/partytracker-engine.js` (`PartyTrackerEngine`; ES module, also on `globalThis`). Each method `getX()` calls `PartyTrackerEngine.getX(this._data, this._settings, ...)`. New calculations belong in the engine, with a test in `test/jest/partytracker/`.

## Character Data Shape

```javascript
{
  id: string,                     // UUID (auto-generated)
  name: string,                   // Character name
  race: string,                   // Race/species
  classes: [                      // Multiclass support
    { name: string, level: number (1-20), source: string|null }
  ],
  abilities: {                    // Base ability scores (1-30, default 10)
    str, dex, con, int, wis, cha: number
  },
  saveProficiencies: {            // Boolean per ability
    str, dex, con, int, wis, cha: boolean
  },
  skillProficiencies: {           // 0=none, 1=proficient, 2=expertise
    athletics, acrobatics, sleightOfHand, stealth,
    arcana, history, investigation, nature, religion,
    animalHandling, insight, medicine, perception, survival,
    deception, intimidation, performance, persuasion,
    // TGTT skills (always present, ignored if TGTT disabled)
    cooking, culture, endurance, engineering, harvesting, linguistics, might: number
  },
  toolProficiencies: string[],    // Free-text tool names
  languages: string[],            // Free-text language names
  ac: number,                     // Armor class (default 10)
  speed: {                        // Movement speeds in feet
    walk: 30, fly: 0, swim: 0, climb: 0, burrow: 0
  },
  senses: {                       // Sense ranges in feet
    darkvision: 0, blindsight: 0, tremorsense: 0, truesight: 0
  },
  combatTraditions: string[],     // TGTT combat tradition codes (e.g. "AM", "BZ")
  exhaustionLevel: number,        // 0 to maxExhaustion
  currentWeight: number,          // Currently carried weight in pounds
  journeyActions: number,         // Number of journey activity slots (1-4, default 1)
  overrides: {                    // Manual overrides (null = use calculated)
    proficiencyBonus: number|null,
    skillBonuses: { [skill]: number },
    saveBonuses: { [ability]: number },
    carryCapacity: number|null,
    combatMethodDc: number|null
  },
  bonuses: {                      // Flat bonuses that stack on top of calculations
    skills: { [skill]: number },
    saves: { [ability]: number },
    passives: { [skill]: number }
  },
  notes: string,                  // Free-text notes
  conditions: [{ name: string, source: string|null }],
  diseases: [{ name: string, source: string|null }],
  counters: [{ name: string, current: number, max: number }]
}
```

## Serialization Format

`PartyTrackerCharacterSerializer` compresses keys for localStorage storage:

| Full Key | Compressed | Type | Notes |
|----------|-----------|------|-------|
| `id` | `id` | string | UUID |
| `name` | `n` | string | |
| `race` | `r` | string | |
| `classes` | `cl` | array | Each: `{n: name, l: level, s: source}` |
| `abilities` | `ab` | object | `{str, dex, con, int, wis, cha}` |
| `saveProficiencies` | `sv` | object | |
| `skillProficiencies` | `sp` | object | |
| `toolProficiencies` | `tp` | array | |
| `languages` | `lng` | array | |
| `ac` | `ac` | number | |
| `speed` | `spd` | object | |
| `senses` | `sns` | object | |
| `combatTraditions` | `ct` | array | |
| `exhaustionLevel` | `exh` | number | |
| `currentWeight` | `cw` | number | |
| `overrides` | `ov` | object | |
| `bonuses` | `bon` | object | |
| `journeyActions` | `ja` | number | |
| `notes` | `nt` | string | |
| `conditions` | `cnd` | array | Each: `{n: name, s: source}` |
| `diseases` | `dis` | array | Each: `{n: name, s: source}` |
| `counters` | `ctr` | array | |
| `characterSheetId` | `csid` | string\|null | The Character Sheet's own `id` when imported from a sheet export; omitted when `null`. Re-importing the same sheet updates this character instead of adding a duplicate. |

`bonuses` may also hold `initiative` (a number). The shared roster's `initiativeBonus` is Dex mod + `bonuses.initiative` (0 when unset).

Deserialization provides defaults for every field, ensuring backward compatibility when new fields are added.

## Derived Calculations

### Proficiency Bonus

```javascript
getProficiencyBonus()
  if overrides.proficiencyBonus != null → return override
  return floor((totalLevel - 1) / 4) + 2     // Standard 5e formula: +2 at 1, +3 at 5, etc.
```

### Ability Modifier

```javascript
getAbilityMod(ability)
  score = abilities[ability] ?? 10
  return floor((score - 10) / 2)
```

### Skill Bonus

```javascript
getSkillBonus(skill)
  if overrides.skillBonuses[skill] != null → return override
  ability = SKILL_TO_ABILITY[skill]
  bonus = abilityMod + (proficiencyLevel × proficiencyBonus)
  if skill === "linguistics" && TGTT enabled && linguisticsBonus → bonus += linguisticsBonus
  bonus += bonuses.skills[skill]
  return bonus
```

**Linguistics Bonus** (TGTT): +1 per non-Common language in the character's language list.

Skill and save bonuses **exclude exhaustion**, matching the character sheet: exhaustion applies to the roll, and the DC Calculator adds it through `PartyTrackerEngine.getRollOdds` (see [DC Calculator](03-dc-calculator.md#exhaustion)).

### Save Bonus

```javascript
getSaveBonus(ability)
  if overrides.saveBonuses[ability] != null → return override
  bonus = abilityMod + (hasProficiency ? proficiencyBonus : 0)
  bonus += bonuses.saves[ability]
  return bonus
```

### Passive Score

```javascript
getPassiveScore(skill) = 10 + getSkillBonus(skill) + bonuses.passives[skill]
```

### Carry Capacity

| Rule Set | Formula |
|----------|---------|
| Standard 5e | `STR × 15` |
| TGTT (Might-based) | `getPassiveScore("might") × 10` |
| Override | Direct value from `overrides.carryCapacity` |

`getPassiveScore("might")` = `10 + getSkillBonus("might")` plus any passive bonuses (the raw skill bonus *without* exhaustion penalty).

### Jump Distances

| Rule Set | Long Running | Long Standing | High Running | High Standing |
|----------|-------------|---------------|-------------|---------------|
| Standard 5e | `STR score` ft | `floor(STR / 2)` ft | `3 + STR mod` ft | `floor((3 + STR mod) / 2)` ft |
| TGTT (Athletics) | `8 + athleticsMod` ft | `floor((8 + athleticsMod) / 2)` ft | `floor(2 + athleticsMod × 0.5)` ft | `floor((2 + athleticsMod × 0.5) / 2)` ft |

`athleticsMod` = `getSkillBonusRaw("athletics")` — raw modifier without exhaustion or bonuses.

### Combat Method DC (TGTT only)

```javascript
getCombatMethodDc()
  if !enableTgtt → return null
  if overrides.combatMethodDc != null → return override
  return 8 + proficiencyBonus + max(strMod, dexMod) + exhaustionDcPenalty
```

### Stamina Max (TGTT only)

```javascript
getStaminaMax() = 2 × proficiencyBonus
```

## Exhaustion System

Three exhaustion rule variants are supported, controlled by the `exhaustionRules` setting.

### Exhaustion Effects

`PartyTrackerEngine.getExhaustionEffects(level, variant)` describes everything a level does; `getExhaustionRules(variant)` gives `{maxLevel, deathAt}`.

| Rule Set | Max Level | Death | D20 Penalty | DC Penalty | Speed |
|----------|-----------|-------|-------------|------------|-------|
| Thelemar | 10 | above 10 | −level | −level (Combat Method DC) | Unaffected |
| 2024 | 6 | at 6 | −2 × level | None | −5 ft × level |
| Standard (2014) | 6 | at 6 | None (disadvantage instead) | None | Halved from level 2, 0 from level 5 |

**D20 Penalty** (`getExhaustionD20Penalty()`): applied to the d20 roll by the DC Calculator, not to the displayed skill/save bonus.

**DC Penalty** (`getExhaustionDcPenalty()`): only Thelemar — subtracts the exhaustion level from the Combat Method DC.

**Speed Penalty** (`getExhaustionSpeedPenalty()`): only 2024 — `5 × level` ft off every speed the character has.

**2014 Standard** levels are modelled as discrete effects: disadvantage on ability checks (1+), speed halved (2+), disadvantage on attacks and saves (3+), HP maximum halved (4+), speed 0 (5+), death (6). The DC Calculator turns the disadvantage into the roll mode (cancelling with chosen advantage).

### Speed

`getSpeedInfo()` → `{base, effective, isStopped, reasons}` (`PartyTrackerEngine.getSpeedInfo`). It applies, in order: the flat 2024 exhaustion penalty, multipliers (2014 exhaustion halving, TGTT *Slowed*), then anything that stops movement (2014 exhaustion 5+, speed-0 conditions, 0 HP). A mode with base 0 stays 0. Speed-0 conditions follow the condition's own `source` (PHB, XPHB, TGTT), falling back to the exhaustion variant's ruleset: Grappled, Restrained, Paralyzed, Petrified, Unconscious, and Stunned except under 2024 rules. The expanded form's speed note lists the exhaustion reasons, e.g. `(Exhaustion 2: -10 ft)` or `(Exhaustion 2: speed halved)`.

## Static Data Maps

`PartyTrackerCharacterSerializer` provides static constants:

### Skills (25 total)

**Standard 18**: athletics (STR), acrobatics (DEX), sleightOfHand (DEX), stealth (DEX), arcana (INT), history (INT), investigation (INT), nature (INT), religion (INT), animalHandling (WIS), insight (WIS), medicine (WIS), perception (WIS), survival (WIS), deception (CHA), intimidation (CHA), performance (CHA), persuasion (CHA)

**TGTT 7**: cooking (WIS), culture (INT), endurance (CON), engineering (INT), harvesting (WIS), linguistics (INT), might (STR)

### Combat Traditions (17)

| Code | Name |
|------|------|
| AM | Adamant Mountain |
| AK | Arcane Knight |
| BU | Beast Unity |
| BZ | Biting Zephyr |
| CJ | Comedic Jabs |
| EB | Eldritch Blackguard |
| GH | Gallant Heart |
| MG | Mirror's Glint |
| MS | Mist and Shade |
| RC | Rapid Current |
| RE | Razor's Edge |
| SK | Sanguine Knot |
| SS | Spirited Steed |
| TI | Tempered Iron |
| TC | Tooth and Claw |
| UW | Unending Wheel |
| UH | Unerring Hawk |

## Collapsed Row Stats

The collapsed summary row displays stats with emoji icons and color coding:

| Stat | Icon | Always Shown | Color Coding |
|------|------|-------------|-------------|
| AC | 🛡 | Yes | — |
| Passive Perception | 👁 | Yes | — |
| Passive Investigation | 🔍 | Yes | — |
| Passive Insight | 💡 | Yes | — |
| Passive Linguistics | 🗣 | TGTT only | — |
| Carry | 🏋 | Yes | `--warn` if >75%, `--danger` if >100% |
| Senses | 👀 | If any non-zero | — |
| Jump | ➡⬆ | Yes | — |
| Exhaustion | 💤 | If > 0 | `--danger` always |
| Conditions | pills | If any | Colored by condition type |
| Stamina/DC | text | TGTT only | — |
