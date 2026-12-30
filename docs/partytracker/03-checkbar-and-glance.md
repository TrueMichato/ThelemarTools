# Check Bar & Glance Band

← [Party Tracker docs](./README.md)

## Check bar (`partytracker-view-checkbar.js`)

The bar answers one question: **what are the party's chances?** It sits under the header in `#pt-checkbar`, and is hidden while the party is empty. Once a DC is set, each character's chance shows in the **Chance** column, or below their name in a compact row. The readout gives the party's odds, not a roll result.

### Fields

| Field | Values |
|---|---|
| **Roll** | Skill · Ability · Save · **Method** (Method appears only while TGTT is on) |
| **Skill / Ability / Saving throw / Target's save** | A select. Skills come in a "Core" group, plus a "Thelemar (homebrew)" group with TGTT on. Each skill shows its ability, for example "Athletics (STR)". |
| **DC** (Method: **Target save bonus**) | A number with − / + steppers. The DC runs 1–40 and a target save bonus runs −5 to +20. Typed values are clamped, and the clamped number shows once focus leaves. The first step starts from 10 (DC) or 0 (bonus). |
| **Roll mode** | Normal · Adv · Dis |
| **Group check** | A switch, "At least half must pass". It is disabled for Method ("n/a for methods"). |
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

**Why?** beside a Skill, Ability or Save opens that hero's breakdown. Tap it or use Tab and Enter; Close or Escape returns to the button without clearing the check. The compact odds target still edits the DC. The breakdown follows the current row, including all sources of disadvantage, the check bar's choice, cancellation, the exhaustion setting and any automatic failure. A downed hero is excluded, not a 0% roll. Method is a target's save, not this hero's roll.

An imported sheet is a snapshot, not a live effect clock. **Sheet extra** is the stored difference, not a list of features. **Estimated** means some bonuses may be missing. Manual values and older imports without evidence of their origin can't always be distinguished. **Manual bonus** adds to the standing value; **Manual override** replaces it. Current conditions and exhaustion still apply.

### Readout

| Check | Readout |
|---|---|
| Single roll | **Best · Name** (their chance) and **Anyone passes** (`1 − P(all fail)`) |
| Group check | **At least k of n needed** (`k = ceil(n/2)` of those rolling), the chance of meeting that threshold, a sparkline of the 0…n distribution (bars at or above k are accent-coloured), and **All pass / All fail** |
| Method | **Best · Name lands** and **Anyone lands** |
| No one can roll | "No one is conscious to roll", "No one conscious has a Combat Method DC", or (TGTT off) "Combat Methods need TGTT enabled in Settings" |

The single readout is an atomic `aria-live="polite"` region, and the DC input points to it with `aria-describedby`.

The group check uses exact dynamic programming over each character's own odds (`groupCheckDistribution`), not a binomial. For example, at DC 15 Athletics, chances of 55%, 30%, 30% and 9% give **At least 2 of 4 needed · 36% chance**. All four passing is possible (0.4455%), so **All pass** reads **&lt;1%**.

`formatOdds` in `partytracker-view-columns.js` is shared by the readout, row, skill hover and accessible labels (including the distribution). It shows **&lt;1%** and **&gt;99%** for probabilities strictly between the boundaries and certainty. Only impossible and guaranteed outcomes get **0%** and **100%**. The display never rounds the inputs to the group calculation.

### Compact layouts

| Width | Change |
|---|---|
| ≤ 1359px | Short labels ("Group" instead of "Group check", short empty prompts), the switch text hides, and the sparkline hides |
| ≤ 1279px | The select and readout stats narrow |
| ≤ 1099px | The Chance column drops its meter (the percentage stays) and wraps its notes, so the table's fit logic can keep it on screen |
| < 900px | A button such as **Athletics · DC 15 · Group** expands the controls. The check readout follows the last character, then the glance band. Neither reserves space above the rows. |

Tap the button again (**Done**) or press Enter in the DC field to fold the controls. `/`, `D` and tapping a [compact row's odds](./02-table-and-lenses.md#phones-and-narrow-boards) open the controls and focus the number. Escape inside the expanded bar folds it first; clearing the check is a separate action.

## Glance band (`partytracker-glance.js` + `partytracker-view-glance.js`)

The band under the table (`#pt-glance`) shows a few facts about the party for the current lens. `glanceFacts(chars, settings, lens)` is pure and DOM-free. It returns plain facts, and the view renders and morphs them. Each lens leads with what the DM acts on, and puts the party's weakest link second.

Who counts:

- `live`: everyone who isn't dead.
- `up`: the live characters who aren't downed. Only they can be "best" at anything; if no one is up, a "best" fact says "No one is standing".
- `standing`: `up`, or `live` when everyone is down. It's used for "slowest", because a downed character's 0 ft would otherwise always set the pace.

Ties name every tied character.

| Lens | Facts |
|---|---|
| **Combat** | **Initiative bonuses** (highest first; ties broken by Dex score, then name) · **Concentrating** · **Lowest AC** |
| **Exploration** | **Best passives**: Perception, Investigation and Insight, each with the lowest when it differs · **Darkvision**: who has it, and "Needs light:" for who doesn't; shown only if someone's senses list darkvision · **Slowest walker** |
| **Social** | **Best voices**: Insight, Persuasion and Deception · **Languages**: the shared ones marked "everyone", then the rest by how many speak them |
| **Travel** | **Sets the pace** (slowest walker) · **Party load**: total carried / capacity, % and level, with a stacked bar of who carries what · **Closest to limit** (hidden when nobody carries anything) · **Exhaustion**, by level, with the d20 penalty |
| **Skills** | **Party coverage**: core skills with someone trained, out of the total, plus Thelemar skills with TGTT on, and the "Nobody trained:" gaps · **Most versatile** (most trained skills) · **Expertise** (who has expertise in what) |

### Linking

- **Continue journey.** Press **4** for Travel. With a party, the first item opens [Journey Tracker](../../journeytracker.html) in a new tab. The count includes everyone in Party Tracker, not just those setting the pace. **Live in this browser** means Journey reads the shared roster, not a copy in the link. It does not mean every rule or inventory item transfers. While saving or sharing, or if either fails, the count is labelled **here**: Journey can still see the last shared roster or its manual party. Check the save status and retry in the editing tab before relying on a change.
- **Person chips.** Hovering or focusing a person chip highlights that character's table row (`table.highlight(id)`, which dims the others). Clicking scrolls to the row, flashes it and focuses it (`table.showRow`).
- **Gap skills.** Each gap skill under Party coverage is a button. Clicking it sets the check to that skill (`table.pickSkill`), so the next question can be "who has the best odds untrained?". Hovering or focusing one shows the skill hover window.

The band re-renders on store changes, lens changes and table renders, since the Skills filter lives in the table. Travel also listens for persistence changes so it only calls a saved, successfully shared roster live. It fades in on a lens change, unless reduced motion is on. Under forced colours the chips keep visible borders.

Initiative has one formula, `getInitiativeBonus` (Dex mod + the imported Character Sheet's extra, `sheetBonuses.initiative`, + the drawer's **Initiative bonus**, `bonuses.initiative`). The glance band, the Combat lens column, the drawer's "Init" and the roster's `initiativeBonus` all call it. The band ranks bonuses; it does not roll initiative or set turn order.
