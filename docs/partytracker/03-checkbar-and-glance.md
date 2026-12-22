# Check Bar & Glance Band

← [Party Tracker docs](./README.md)

## Check bar (`partytracker-view-checkbar.js`)

The bar answers one question: **who should roll this?** It sits under the header in `#pt-checkbar`, and is hidden while the party is empty. Once a DC is set, every character's chance shows in a **Chance** column at the end of the table, and the party's result shows in the bar's readout.

### Fields

| Field | Values |
|---|---|
| **Roll** | Skill · Ability · Save · **Method** (Method appears only while TGTT is on) |
| **Skill / Ability / Saving throw / Target's save** | A select. Skills come in a "Core" group, plus a "Thelemar (homebrew)" group with TGTT on. Each skill shows its ability, for example "Athletics (STR)". |
| **DC** (Method: **Target save bonus**) | A number with − / + steppers. The DC runs 1–40 and a target save bonus runs −5 to +20. Typed values are clamped, and the clamped number shows once focus leaves. The first step starts from 10 (DC) or 0 (bonus). |
| **Roll mode** | Normal · Adv · Dis |
| **Group check** | A switch, "Half must pass". It is disabled for Method ("n/a for methods"). |
| **×** | Clear the check (Esc does the same) |

Each roll type starts with its own default (skill Athletics, ability STR, save DEX, Method CON), and the bar remembers the last pick for each. With no DC yet, the readout prompts "Set a DC to see everyone's odds /", or "Enter the target's save bonus" for Method.

The **table owns the active check**: `table.getCheck()`, `setCheck()` and `onCheckChange()` hold `{kind, key, dc, mode, group}` or `null`. Two other controls set it too:

- a Skills-lens header click;
- the skill hover's **Check this skill**.

When either of them sets a check without a DC, the bar's current DC, mode and group fill in (`setCheckDefaults`). A Method check's `dc` field holds the *target's save bonus*, so the bar keeps the DC and the target bonus as separate drafts, and switching between Method and the other kinds never mixes them.

**Clearing** drops only the number. Kind, key, mode and group stay for next time. Clearing happens on Esc, the ×, or picking the active skill again.

If TGTT is switched off under a Method check or a Thelemar skill, the bar falls back to a core skill.

`/` or `D` (outside a text field) jumps to the DC input and selects it.

### Per-character odds

`evaluateRow` decides each character's cell:

- **Dead**, or dead from exhaustion: the cell reads "Dead".
- **Downed**: "Down · not rolling". Downed characters don't count toward the group.
- **Skill / Ability / Save**: `getRollOdds`, with conditions and exhaustion applied ([engine](./06-engine.md#d20-odds)).
- **Method**: the chance the target *fails* its save against this character's Combat Method DC, that is `1 − pD20Success(methodDc, targetBonus, {kind: "save"})`. A character without a Method DC shows "— · No Combat Method DC".

Each cell shows the bonus, a meter, the percentage and a **Best** tag for the best roller. It also shows at most one note, in this order of priority:

1. **Auto-fails · Paralyzed.** STR/DEX saves while Paralyzed, Petrified, Stunned or Unconscious.
2. **Disadvantage · Poisoned, Exhaustion 2.** This reads "Adv cancelled · …" when Advantage was picked. Disadvantage on ability checks comes from Poisoned or Frightened, on DEX saves from Restrained, and from 2014 exhaustion (checks at level 1+, saves at 3+).
3. **"−4 exhaustion".** The flat d20 penalty under the 2024 or Thelemar variant.

The best roller is the highest chance above 0 that isn't an automatic failure. Their row gets `.is-best`.

The Chance column is sortable, and its header names the check, for example "Odds vs DC 15 / Athletics · Adv". Under Method the header reads "Lands vs +3".

### Readout

| Check | Readout |
|---|---|
| Single roll | **Best · Name** (their chance) and **Anyone passes** (`1 − P(all fail)`) |
| Group check | **k of n pass** (`k = ceil(n/2)` of those rolling) with a sparkline of the 0…n distribution (bars at or above k are accent-coloured), and **All pass / All fail** |
| Method | **Best · Name lands** and **Anyone lands** |
| No one can roll | "No one is conscious to roll", "No one conscious has a Combat Method DC", or (TGTT off) "Combat Methods need TGTT enabled in Settings" |

The readout is an `aria-live="polite"` region, and the DC input points to it with `aria-describedby`.

The group check uses exact dynamic programming over each character's own odds (`groupCheckDistribution`), not a binomial.

### Compact layouts

| Width | Change |
|---|---|
| ≤ 1359px | Short labels ("Group" instead of "Group check", short empty prompts), the switch text hides, and the sparkline hides |
| ≤ 1279px | The select and readout stats narrow |
| ≤ 1099px | The Chance column drops its meter (the percentage stays) and wraps its notes, so the table's fit logic can keep it on screen |

## Glance band (`partytracker-glance.js` + `partytracker-view-glance.js`)

The band under the table (`#pt-glance`) shows a few facts about the party for the current lens. `glanceFacts(chars, settings, lens)` is pure and DOM-free. It returns plain facts, and the view renders and morphs them. Each lens leads with what the DM acts on, and puts the party's weakest link second.

Who counts:

- `live`: everyone who isn't dead.
- `up`: the live characters who aren't downed. Only they can be "best" at anything; if no one is up, a "best" fact says "No one is standing".
- `standing`: `up`, or `live` when everyone is down. It's used for "slowest", because a downed character's 0 ft would otherwise always set the pace.

Ties name every tied character.

| Lens | Facts |
|---|---|
| **Combat** | **Initiative order** (`getInitiativeBonus`: Dex mod + `bonuses.initiative`; ties broken by Dex score, then name) · **Concentrating** · **Lowest AC** |
| **Exploration** | **Best passives**: Perception, Investigation and Insight, each with the lowest when it differs · **Darkvision**: who has it, and "Needs light:" for who doesn't; shown only if someone's senses list darkvision · **Slowest walker** |
| **Social** | **Best voices**: Insight, Persuasion and Deception · **Languages**: the shared ones marked "everyone", then the rest by how many speak them |
| **Travel** | **Sets the pace** (slowest walker) · **Party load**: total carried / capacity, % and level, with a stacked bar of who carries what · **Closest to limit** (hidden when nobody carries anything) · **Exhaustion**, by level, with the d20 penalty |
| **Skills** | **Party coverage**: core skills with someone trained, out of the total, plus Thelemar skills with TGTT on, and the "Nobody trained:" gaps · **Most versatile** (most trained skills) · **Expertise** (who has expertise in what) |

### Linking

- **Person chips.** Hovering or focusing a person chip highlights that character's table row (`table.highlight(id)`, which dims the others). Clicking scrolls to the row, flashes it and focuses it (`table.showRow`).
- **Gap skills.** Each gap skill under Party coverage is a button. Clicking it sets the check to that skill (`table.pickSkill`), so the next question can be "who has the best odds untrained?". Hovering or focusing one shows the skill hover window.

The band re-renders on store changes, lens changes and table renders, since the Skills filter lives in the table. It fades in on a lens change, unless reduced motion is on. Under forced colours the chips keep visible borders.

Initiative has one formula, `getInitiativeBonus` (Dex mod + the imported Character Sheet's extra, `sheetBonuses.initiative`, + the drawer's **Initiative bonus**, `bonuses.initiative`). The glance band's order, the Combat lens column, the drawer's "Init" and the roster's `initiativeBonus` all call it, so they always show the same number. The band's label says so: "Initiative order · Dex + bonus".
