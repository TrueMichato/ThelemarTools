# Table & Lenses

← [Party Tracker docs](./README.md)

The table (`createTable` in `partytracker-view-table.js`, with pure column data in `partytracker-view-columns.js`) is the page. It has one row per character, and every number on it comes from [the engine](./06-engine.md).

## Columns

In the wide table, every lens except Skills shows the same leading block:

| Column | Shows |
|---|---|
| **Character** | An HP ring token (initials, or an alert icon when downed), the name as a button (opens the drawer), and a sub-line with the class line · player. A downed character gets a Dying / Stable / Dead tag. |
| **HP** | `current/max`, `+temp`, a Bloodied (≤ ½) or Critical (≤ ¼) label, and an HP bar with temp HP stacked after it. Quick buttons −5 −1 +1 +5 appear while the character is standing. |
| **AC** | Armour class |
| **Conditions** | Condition chips, an Exhaustion chip, "+N" overflow and the "+" add button |
| **Passive Perception** | Under a "Passive" span |

The lens decides the rest. Columns marked TGTT appear only while TGTT is on.

| Lens (key) | Lens columns |
|---|---|
| **Combat** (1) | Initiative (Dex mod + imported sheet bonus + initiative bonus, `getInitiativeBonus`), Speed, Saving throws (all six; a dot marks a proficient save), Combat Method DC (TGTT) |
| **Exploration** (2) | Passive Investigation and Passive Insight (Passive Perception joins the "Passive" span), Speed, Darkvision, Stealth, Survival, Long / high jump |
| **Social** (3) | Passive Insight, Persuasion, Deception, Intimidation, Linguistics (TGTT), Languages |
| **Travel** (4) | Speed, Load (carried / capacity, editable), Endurance (TGTT), Survival, Exhaustion (`level/max`), Journey actions |
| **Skills** (5) | Replaces everything after Character with every skill, grouped under ability headers |

Stamina is not stored on the Party Tracker character, so the Combat lens leaves it out.

**Estimated · Retry calculation** appears under the name in every lens, including on phones, if the Character Sheet couldn't calculate an import. The warning survives reloads. Only the editing tab can [retry the calculation](./04-drawer-import-settings.md#retry-an-estimate).

- **Speed cells** show the effective walking speed. When it is reduced, the cell is styled `.is-slow` and its tooltip gives the reasons (exhaustion, conditions, 0 HP). Fly, swim, climb and burrow badges appear when the character has them.
- **Load cells** show a bar coloured by load level: `lv-warn` (Encumbered, over 75 %) and `lv-danger` (Over limit, over 100 %). `LOAD_THRESHOLDS` holds the two thresholds.
- **Header clicks sort.** Each click cycles first direction → the other direction → unsorted. Names and HP sort ascending first; numbers sort descending first. The sort, and the Skills filter, are saved in `localStorage["partyTracker.table"]` as `{sort: {col, dir}, skillFilter}`.

### Skills lens

- Every skill appears as a column, grouped by ability. Within a group the TGTT skills sort alphabetically among the core ones, as on a TGTT sheet, and are marked ◆ (`HB_MARK`).
- Each cell shows the bonus and a proficiency mark (`pm--1` proficient, `pm--2` expertise).
- The party's best bonus for each skill is marked `.is-top` ("party best"). Downed characters don't compete, and there's no marker when fewer than two characters are standing.
- With TGTT on, a filter appears above the name column: **All · Core · Thelemar** (`skillFilter`). With TGTT off, the filter is always Core.
- The Skills lens is the only one allowed to scroll sideways.
- **Skill headers.**
  - A click sets a skill check for that skill, or clears it if it's already the current check.
  - Hovering or focusing a header opens the skill hover window (see [Hover windows](#hover-windows)).
  - Shift-click, or Enter on the hover, pins the window.
- Focusing a skill cell lights its whole column.

## Groups: Needs attention / Standing

Rows run in **triage order** (`triageOrder`).

- **Needs attention.** Downed characters (HP max > 0 and current ≤ 0) come first, in their own `<tbody aria-label="Needs attention">`, with the most failed death saves first. Each downed row is followed by a detail row:
  - **Death-save pips.** Three successes (circle + check) and three failures (rounded square + cross), so shape, colour and label all differ. Clicking a pip sets that count; clicking the current top pip lowers the count by one.
  - **A heal box.** A number + Heal. It sits under the HP column when there is one; otherwise it sits with the pips.
  - **A state message**, plus **Mark stable** while dying. Mark stable sets three successes.
- **Standing.** Everyone else, sorted by the current sort or kept in party order.

The HP states (`hpState`) are:

- healthy;
- bloodied (≤ ½ of max);
- critical (≤ ¼);
- down;
- stable (0 HP with 3 successes);
- dead (3 failures).

Untracked HP (max 0) counts as healthy and never as downed.

When a character drops to 0 HP, their row flashes (`.flash`, 1.2 s). The down pill in the header then counts them.

## HP editor

Click the HP cell, or press **H** on a row, to open the inline editor. Focus moves into its input.

| Input | Effect |
|---|---|
| `7` (a bare number) | 7 damage. Temp HP absorbs damage first, and current HP stops at 0. |
| `-7` / `−7` | 7 damage |
| `+5` | Heal 5 (capped at max) |
| `t6` / `temp 6` | Set temp HP to 6 |

- The − and + buttons beside the input force the sign.
- **Enter** applies and **Escape** closes. Either way, focus returns to the HP button.
- Clicking away closes the editor without applying.
- A bad entry keeps the editor open with an error hint ("Try 7, −7, +5 or t6").
- **Damage and healing are undoable.** An Undo toast appears, and Ctrl/Cmd+Z works too.
- Quick buttons apply −5/−1/+1/+5 directly and keep focus on the button.

The editor survives store changes from elsewhere (another view, a re-import), because the table re-renders with `morphHtml` and the focused input keeps its typed text.

### Load editor (Travel)

The Load cell opens the same kind of editor:

- `62` sets the carried weight;
- `+10` and `−10` adjust it;
- a trailing `lb`/`lbs`/`pounds` is ignored;
- the result is clamped at 0 and rounded to 0.1 lb.

## Conditions

### Chips

Chips are ordered by priority:

1. Incapacitating conditions (Unconscious, Paralyzed, Petrified, Stunned, Incapacitated), coloured red.
2. The Exhaustion chip, coloured gold, with − and + steppers. + is disabled at the variant's maximum.
3. The rest, in the order they were added. Concentrating gets the accent colour.

At most **two** chips show inline, followed by "+N". Overflow never shows "+1", so three chips show as three. The tooltip on "+N" lists the hidden chips.

- A chip's × removes the condition, with an Undo toast. Focus moves to the next chip, or to "+" if there is none.
- New chips animate in (`chip--in`), and removed chips animate out first. Both are skipped under reduced motion.
- A chip's name opens its rules hover. With the pointer, standard conditions use the site's own `Renderer.hover` window. Keyboard focus, and the extra statuses, use the page's window.

### Conditions popover (`partytracker-view-popover.js`)

The popover opens from "+", from "+N", or with **C** on a row. It is a non-modal, filterable list:

- the 14 standard conditions;
- "More": Concentrating, Hidden, Surprised, Bleeding, Burning and Dazed;
- an exhaustion stepper in the footer.

Each condition has a one-line summary (`CONDITION_RULES`), and toggling one adds or removes it.

A new standard condition is stored with source `PHB` under the 2014 exhaustion rules, and `XPHB` otherwise. That source decides which speed rules apply to it (see [Speed](./06-engine.md#speed)).

Clicking elsewhere, or moving focus out, closes the popover. Escape closes it and returns focus to "+".

## Hover windows

`partytracker-view-hover.js` handles `[data-hw]` triggers. A window shows **150 ms** after hover or keyboard focus. It has a **220 ms** grace on leave, so the pointer can travel into it.

| Trigger | Window |
|---|---|
| `skill:<key>` (Skills headers) | The skill's rules text (`partytracker-skill-info.js`, loaded lazily), plus "At the table": everyone ranked by bonus with their passive and, while a check is set, their chance against its DC. A **Check this skill** button sets the check. |
| `exh:<id>` | Exhaustion under the current variant, with the character's level marked |
| `cond:<id>:<name>` | The condition's rules |

**Pinning.** Click, Enter, or Shift-click on a skill header pins a copy of the window.

- Pinned windows can be dragged by their title bar.
- They stay live as the party changes.
- Pinning the same thing again reuses the existing window.
- Escape closes the transient window first, then the top pinned window.

`partytracker-view-tooltip.js` shows small text tooltips for `[data-tip-text]` and for "+N" chips (`[data-tip="more:…"]`).

- They appear 150 ms after hover, or on `:focus-visible`.
- They are centred below the target, or flipped above it near the bottom of the window.
- Scrolling hides them.

## Phones and narrow boards

Below 900px viewport width, or when the board itself is narrower than 864px (for example beside a docked drawer), the same keyed rows use a compact layout. The first line keeps **name, HP and condition count** together in every lens, including Skills. Tap the name to edit the character, HP for the inline editor, or the count to change conditions. Exhaustion counts as one effect regardless of level. The count's accessible name lists the effects.

An active check gets its **own button below the name**. It shows the check, modifier, chance and any roll note. Tapping it focuses the check bar's DC or target bonus, never the HP editor. The HP editor opens on its own line.

Use the lens tabs or keys 1–5, then the **stats** button above the rows to show or hide that lens's labelled values for everyone. In Skills, tap a skill name to set or clear the check. The compact sort controls cover name, HP and (when active) chance. The stats disclosure is temporary; it does not change saved settings.

On phones the page scrolls through the whole roster before the check readout and the glance band. On wider screens the table body scrolls independently.

## Fit to width

Above the compact threshold, the table never scrolls sideways except in the Skills lens. `render()` fits it in three steps.

1. **Fold lens columns.** It re-renders with 0, 1, 2… trailing lens columns hidden until the table fits. A "+N" marker appears in the lens group header, with a tooltip "Hidden to fit: …. Widen the window to see them."
2. **Show fewer chips.** If it still overflows with every lens column folded, rows show one fewer chip inline.
3. **Wrap chips.** If it still overflows, the wrapper gets `.is-tight` and the chips wrap.

A `ResizeObserver` on the wrapper re-runs the fit whenever its width actually changes. The fit also re-runs when the drawer opens and when fonts or CSS load late. The scroll position is kept across fits.

## Row keyboard and focus

Rows use a roving tabindex. The active row (and its controls) has `tabindex="0"`; every other row has `-1`.

| Key (row focused) | Action |
|---|---|
| ↑ / ↓ | Previous / next row. From a control, focus lands on the same control in that row (for example down the HP column). |
| Home / End | First / last row (from the row itself) |
| E or Enter | Open the drawer (`hooks.onOpen`; the HP editor if there is no drawer) |
| H | Open the HP editor |
| C | Open the conditions popover |

The page-level keys are listed in [Themes & keyboard](./07-themes-and-keyboard.md#keyboard).

## Table API (for other views)

| Method | Use |
|---|---|
| `render()` | Re-render (morph) and fit |
| `setCheckColumn({title, header, cell, sortVal, rowClass, onEdit})` | Install the odds column and the compact row's check-edit action ([check bar](./03-checkbar-and-glance.md)) |
| `setCheck(next)` / `getCheck()` / `onCheckChange(fn)` / `setCheckDefaults({mode, group, dc})` | The current check, `{kind, key, dc, mode, group}`, or `null` |
| `highlight(id)` | Light one row and dim the rest (glance band links). `null` clears it. |
| `showRow(id)` / `focusRow(id, {fk, scroll})` | Scroll to a row, flash it and focus it / focus a row or one of its controls |
| `openHpEditor(id)` | Open the HP editor |
| `offerUndo()` / `undo()` | Show an Undo toast for the store's top undo entry / undo it |
| `handleEscape()` | Close the HP or load editor (part of the Escape chain) |
