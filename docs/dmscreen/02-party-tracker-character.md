# Party Tracker — Character Model

`PartyTrackerCharacter` is the data model and UI renderer for individual characters in the Party Tracker. It stores all character fields, computes derived values (ability mods, skill bonuses, carry capacity, jump distances), and renders both collapsed summary rows and expanded editing forms.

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
  if skill === "linguistics" && isLinguisticsRuleEffective(settings) → bonus += linguisticsBonus
  bonus += bonuses.skills[skill]
  return bonus
```

**Linguistics Bonus** (TGTT): +1 per distinct non-Common language in the character's language list. The rule comes from the shared `js/rules/rules-linguistics.js`, the same module the Character Sheet uses, so a missing `enableTgtt` counts as on and duplicates count once. The workspace default for new DM workspaces is still `et: false`.

**Hub-linked peer rows** never receive the language list, which stays private. When the owner shares skills, `mapPeerProfile` stores the projected `skills.linguistics.modifier` (campaign rules applied) as `overrides.skillBonuses.linguistics`. When the owner does not share skills, the row is flagged `linguisticsShared: false` (serialized as `lgs`), and Passive Linguistics and the read-only Linguistics skill show "—" ("not shared") instead of an invented 10 + WIS. Only Linguistics uses the projected modifier; the other skills still derive locally.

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

`getCarryCapacity()` and `getCarryState()` both delegate to the shared
[carry contract](../hub/carry-contract.md); the tracker holds no capacity formula of its own.

| Rule Set | Formula |
|----------|---------|
| Standard 5e | `STR × 15` |
| TGTT (Might-based) | `getPassiveScore("might") × 10` |
| Override | Direct value from `overrides.carryCapacity` |

Both are scaled by creature `size` (Tiny ×0.5 … Gargantuan ×8) and by ×2 for Powerful Build.
Size was previously not tracked here at all, so a Large character's capacity was silently
computed as a Medium one's and disagreed with their own Character Sheet; `size` (serialized as
`sz`, default `"medium"`) now backs a select in the expanded form.

`getPassiveScore("might")` = `10 + getSkillBonus("might")` plus any passive bonuses (the raw skill bonus *without* exhaustion penalty).

`getCarryState()` returns one of three states, which the row renders distinctly:

| State | Meaning |
|---|---|
| `known` | trustworthy load and capacity |
| `indeterminate` | trustworthy, but some item weights are missing, so the load is a lower bound (`≥`) |
| `unavailable` | a Hub-linked character whose sheet has not published a current carry summary — rendered "not synced", never `0` and never "Normal" |

### Jump Distances

`getJumpDistances()` delegates to the shared `computeJumpDistances()` in `js/rules/rules-jumping.js` — the same calculation the Character Sheet and its PDF export use — and returns `{system, longRunning, longStanding, highRunning, highStanding, breakdown}`.

| Rule Set | Long Running | High Running |
|----------|-------------|-------------|
| Standard 5e | `STR score` ft | `max(0, 3 + STR mod)` ft |
| TGTT (`isTgttSubruleEffective(settings, "thelemar_jumping", {isMissingMasterOn: true})`) | `8 + athleticsMod` ft | `max(0, 2 + floor(athleticsMod / 2))` ft |

Standing = `floor(running / 2)`, taken from the **clamped** high value, so high jumps never go below 0 ft. `athleticsMod` = `getSkillBonus("athletics")` — the Athletics bonus the row displays (proficiency, `bonuses.skills`, `overrides.skillBonuses`). The Party Tracker has no jump-multiplier, Stalker's Prowess or gemstone data, so it passes none; its numbers therefore equal the Sheet's for a character without those features (proven by `test/jest/dmscreen/JumpingCrossSurfaceParity.test.js`). The row and derived-bar tooltips show `formatJumpBreakdown()` text, e.g. `Long Jump (Thelemar): 8 + Athletics (+5) = 13 ft. running, 6 ft. standing (half)`.

### Combat Method DC (TGTT only)

```javascript
getCombatMethodDc()
  if !isTgttMasterEnabled(settings, {isMissingMasterOn: true}) → return null
  if overrides.combatMethodDc != null → return override
  return 8 + proficiencyBonus + max(strMod, dexMod) + exhaustionDcPenalty
```

### Stamina Max (TGTT only)

```javascript
getStaminaMax() = 2 × proficiencyBonus
```

## Exhaustion System

Three exhaustion rule variants are supported, controlled by the `exhaustionRules` setting. All exhaustion math comes
from the shared `js/rules/rules-exhaustion.js`, the same module the Character Sheet (and so the Hub projection) uses;
`test/jest/dmscreen/ExhaustionCrossSurfaceParity.test.js` proves the surfaces agree.

- **Values:** `thelemar`, `2024`, `2014`. Legacy `standard` (older workspaces) and `classic` read as `2014`; a
  missing or unknown value reads as `2024`. New workspaces still write `thelemar`.
- **TGTT gate:** Thelemar exhaustion is a TGTT rule. When the effective `enableTgtt` is off, a configured `thelemar`
  plays as `2024` (`getEffectiveExhaustionSystem`). A missing master counts as on, as on the Sheet; new workspaces
  write `enableTgtt: false`, so their default `thelemar` plays as 2024 until the DM turns TGTT on. With a campaign
  overlay the campaign values decide, and the settings modal marks the row "inert".

### Exhaustion Penalties

| Rule Set | Max Level | D20 Penalty (per level) | DC Penalty (per level) | Speed Penalty (per level) |
|----------|-----------|------------------------|----------------------|--------------------------|
| Thelemar | 10 | −1 | −1 | None |
| 2024 | 6 | −2 | None | −5 ft |
| 2014 | 6 | None | None | None |

The getters return signed values (≤ 0) computed from the level clamped to the current maximum.

**D20 Penalty** (`getExhaustionD20Penalty()`): `−level` (Thelemar) or `−2 × level` (2024, the XPHB d20 Test rule).
It is not folded into `getSkillBonus`/`getSaveBonus`; the DC calculator adds it to skill and save rows, as the Sheet
applies it at roll time.

**DC Penalty** (`getExhaustionDcPenalty()`): Only Thelemar — subtracts exhaustion level from Combat Method DC.

**Speed Penalty** (`getExhaustionSpeedPenalty()`): Only 2024 — subtracts `5 × level` from speed.

**Level input** (`setExhaustionLevel()`): clamps to `[0, getMaxExhaustion()]` through `clampExhaustionLevel`. A stored
level above a lower cap (Thelemar 8, then TGTT off) is not rewritten; it reads as the cap until it is edited.

Note: The 2014 exhaustion system uses discrete levels with specific effects (disadvantage at level 1, halved speed at level 2, etc.) that are too complex to model numerically, so no automatic penalties are applied.

## Static Data Maps

`PartyTrackerCharacterSerializer` provides static constants:

### Skills (25 total)

**Standard 18**: athletics (STR), acrobatics (DEX), sleightOfHand (DEX), stealth (DEX), arcana (INT), history (INT), investigation (INT), nature (INT), religion (INT), animalHandling (WIS), insight (WIS), medicine (WIS), perception (WIS), survival (WIS), deception (CHA), intimidation (CHA), performance (CHA), persuasion (CHA)

**TGTT 7**: cooking (WIS), culture (INT), endurance (CON), engineering (INT), harvesting (WIS), linguistics (WIS), might (STR)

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
