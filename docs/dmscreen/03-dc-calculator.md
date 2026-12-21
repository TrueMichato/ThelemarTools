# DC Calculator

`PartyTrackerDcCalc` is the Party Tracker panel that shows each character's success chance against a given DC. It supports skill checks, saving throws, combat DC checks (TGTT), advantage/disadvantage, Thelemar critical roll rules, and group check mode.

## Architecture

```
PartyTrackerDcCalc
  ├─ Controls bar (DC input, check type, skill/ability selector, roll mode, group toggle)
  ├─ Results grid (per-character rows with bonus, %, colored bar)
  └─ Summary row (average or group check probabilities)
```

The DC Calculator is instantiated by `PartyTrackerRoot._renderDcCalcSection()` and receives a `getCharacters()` and `getSettings()` callback pair. It reads the latest character data on every render and does no maths itself: every bonus, probability and group-check distribution comes from the pure **Party Tracker engine**, `js/partytracker/partytracker-engine.js` (`PartyTrackerEngine`, unit-tested in `test/jest/partytracker/`).

## State

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `_dc` | number | `10` | Target Difficulty Class (1–40) |
| `_checkType` | string | `"skill"` | One of: `"skill"`, `"save"`, `"combatDc"` (TGTT only) |
| `_selectedSkillOrAbility` | string\|number | `"perception"` | Selected skill/ability key, or numeric save bonus for combatDc mode |
| `_rollMode` | string | `"normal"` | `"normal"`, `"advantage"`, or `"disadvantage"` |
| `_groupCheckMode` | boolean | `false` | When true, shows group check summary instead of individual summary |

The DC Calculator does not persist its own state — it resets on panel re-render.

## Controls

### Check Type Selector

| Type | Selector Shows | Bonus Source |
|------|---------------|-------------|
| `skill` | Dropdown of all skills (18 std + 7 TGTT if enabled) | `PartyTrackerCharacter.getSkillBonus()` |
| `save` | Dropdown of 6 abilities (STR–CHA) | `PartyTrackerCharacter.getSaveBonus()` |
| `combatDc` | Numeric input for target's save bonus | `PartyTrackerCharacter.getCombatMethodDc()` (inverted — shows fail % for target) |

When the check type changes, the skill/ability selector rebuilds. If the previously selected skill/ability is no longer valid, it defaults to `"perception"` (skill) or `"dex"` (save).

### Roll Mode

| Mode | Label | Effect |
|------|-------|--------|
| `normal` | Normal | Standard d20 roll |
| `advantage` | Adv | Roll 2d20, take higher |
| `disadvantage` | Dis | Roll 2d20, take lower |

## Probability Math

All odds come from `PartyTrackerEngine.pD20Success(dc, bonus, {mode, kind, tgttCrits})`; per-character rows use `PartyTrackerEngine.getRollOdds(char, settings, {kind, key, dc, mode})`, which also applies exhaustion (below).

### Normal roll

A face succeeds when `face + bonus ≥ DC`, so:

```
target = DC - bonus
p = clamp((21 - target) / 20, 0, 1)
```

**Ability checks and saving throws are not clamped to 5%/95%.** A natural 1 or 20 has no special meaning for them in 5e — a +10 bonus against DC 5 is a certain success (100%), and a +0 bonus against DC 25 is impossible (0%). Only **attack rolls** (`kind: "attack"`) treat a natural 20 as an automatic hit and a natural 1 as an automatic miss.

### Advantage / disadvantage

```
successAdv = 1 - (1 - p)²
successDis = p²
```

These are exact because success is monotone in the die face (a higher face never turns a success into a failure), including under the TGTT critical rule.

### TGTT Critical Roll Rules

When `enableTgtt` and `thelemar_criticalRolls` are both enabled, a natural 20 counts as `+5` and a natural 1 counts as `−5` on checks and saves:

| d20 Face | Effective Total |
|----------|----------------|
| Nat 1 | `1 - 5 + bonus = bonus - 4` |
| Nat 20 | `20 + 5 + bonus = bonus + 25` |
| Others | `face + bonus` |

### Exhaustion

`getRollOdds` applies the active `exhaustionRules` variant (`PartyTrackerEngine.getExhaustionEffects`):

| Variant | Effect on the roll |
|---------|--------------------|
| Thelemar | `−level` to the d20 roll |
| 2024 | `−2 × level` to the d20 roll |
| Standard (2014) | Disadvantage on ability checks from level 1, and on saving throws from level 3 (it cancels with chosen advantage) |

A character who has died of exhaustion has a 0% chance. The **Bonus** column shows the bonus actually added to the roll (skill or save bonus plus any exhaustion penalty); hover it to see the breakdown.

### Combat DC Mode

In `combatDc` mode, the display is inverted:
- Each character row shows their **Combat Method DC** and the **target number** the opponent needs to roll
- The bar shows the **fail percentage** for the target (i.e., how likely the target is to fail the save against the character's DC, `1 − pD20Success(dc, targetSave, {kind: "save"})`); higher is better for the party, so a high fail % is green
- Characters without a combat DC (non-TGTT) show "No combat DC"

## Results Display

### Per-Character Rows

Each row shows:

| Column | Content |
|--------|---------|
| Name | Character name |
| Bonus/DC | Signed bonus (`+5`) or Combat DC |
| Percentage | Success % (or "Needs X+" in combat DC mode) |
| Bar | Color-coded probability bar |

Bar color classes:
- `--success-high` (green): ≥ 75%
- `--success-med` (yellow): ≥ 50%
- `--success-low` (orange): ≥ 25%
- `--success-fail` (red): < 25%

### Individual Summary

When group check mode is off:

```
Summary  |  | avg% | X/N likely succeed (≥50%) [Thelemar]
```

## Group Check Mode

When toggled on and there are ≥ 2 characters, the summary switches to group check probabilities.

### Group Check Rules

A group check succeeds if **at least half** of the participants succeed (ceil(N/2) for odd groups):

| Party Size | Need to Pass |
|-----------|-------------|
| 2 | 1 |
| 3 | 2 |
| 4 | 2 |
| 5 | 3 |
| 6 | 3 |

### Dynamic Programming Algorithm

`PartyTrackerEngine.groupCheckDistribution(ps)` uses exact DP (not binomial — each character has a different success probability). It returns `{n, threshold, dist, pPass, pAllPass, pAllFail}`, where `dist[k]` is the probability that exactly `k` characters pass and `threshold` is `getGroupCheckThreshold(n)` = `ceil(n / 2)`. An empty group has `dist = [1]` and all probabilities 0.

```javascript
// dp[j] = probability that exactly j characters have succeeded so far
dp = [1, 0, 0, ..., 0]   // initially 0 out of 0 have succeeded

for each character i with success probability p[i]:
  next[j+1] += dp[j] * p[i]      // character i succeeds
  next[j]   += dp[j] * (1 - p[i]) // character i fails
  dp = next

// Results:
pPass    = sum(dp[threshold..n])   // ≥ ceil(N/2) pass
pAllPass = dp[n]                   // all pass (crit success)
pAllFail = dp[0]                   // all fail (crit failure)
```

This handles heterogeneous probabilities correctly — unlike a simple binomial, each character can have a different success chance.

### Group Check Display

```
┌─────────────────────────────────────────────────┐
│ Group Check (≥2/3 pass)           67%  ████░░░  │
│ ✨ Crit Pass: 12%    💀 Crit Fail: 3%          │
└─────────────────────────────────────────────────┘
```

- **Main row**: Group pass threshold, percentage, and colored bar
- **Detail row**: Crit pass (all pass) and crit fail (all fail) with icons
- Percentage text color: green (`--pass`) if ≥ 50%, red (`--fail`) if < 50%

## Refresh

The DC Calculator exposes a `refresh()` method that re-renders results. This is called by `PartyTrackerRoot` whenever a character is added, removed, or updated, ensuring the probability display stays current.
