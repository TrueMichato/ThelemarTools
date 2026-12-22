# Styling Guide

The DM Screen's Party Tracker panel uses SCSS with BEM-like `.dm-party__*` names inside `@layer vetools`. This document lists the panel's classes, its colour conventions and its night-mode overrides.

> **The Party Tracker page has its own styles.** `partytracker.html` is styled by `scss/partytracker.scss` + `scss/includes/partytracker-*.scss` → `css/partytracker.css` (`.pt-*` classes, shared themes). See [Themes & keyboard](../partytracker/07-themes-and-keyboard.md#themes). The old editable panel's classes (expanded card, settings dropdown, DC calculator) were removed with that panel.

> The Journey Tracker is no longer a DM Screen panel, and its old `.dm-journey__*` styles (`scss/includes/dmscreen-journey-tracker.scss`) were deleted. The standalone page is styled by `scss/journeytracker.scss` + `scss/includes/journeytracker-*.scss` → `css/journeytracker.css`; see [the Journey Tracker docs](../journeytracker/01-journey-tracker.md#themes-and-daynight). The DM Screen signpost card has no stylesheet of its own (site utility classes only).

## File Locations

| File | Prefix | Scope |
|------|--------|-------|
| `scss/includes/dmscreen-party-tracker.scss` | `.dm-party__` | Read-only Party Tracker panel |

It is `@use`-imported by `scss/dmscreen.scss` and compiled to `css/dmscreen.css`. The markup comes from `js/dmscreen/partytracker/dmscreen-partytracker-view.js` (root: `dmscreen-partytracker.js`).

## Party Tracker Panel Classes

### Layout

| Class | Purpose |
|-------|---------|
| `.dm-party__root` | Panel root (flex column) |
| `.dm-party__root--ro` | Read-only variant |
| `.dm-party__toolbar` | Top bar: summary and the "Open Party Tracker" link. Right padding clears the panel control bar |
| `.dm-party__summary` | Summary text (characters, total HP, down count) |
| `.dm-party__body` | Scrollable list of rows |
| `.dm-party__ro-empty` | Centred empty-state card |

### Character Rows

| Class | Purpose |
|-------|---------|
| `.dm-party__char-row-wrap` | One character: the row plus its HP bar |
| `.dm-party__ro-row` | Read-only row wrapper (rows wrap on narrow panels) |
| `.dm-party__ro-row--down` | Character at 0 HP: the name is struck through |
| `.dm-party__char-row` | Row container (flexbox) |
| `.dm-party__char-name` | Character name (truncated) |
| `.dm-party__char-meta` | Class line |
| `.dm-party__char-stat` | Stat chip (HP, AC, exhaustion) |
| `.dm-party__char-stat--danger` | Red chip: exhaustion, "Down" |
| `.dm-party__ro-temp` | Temp HP figure (`+N`) |
| `.dm-party__conditions-summary` | Condition pills container |
| `.dm-party__condition-pill` | One condition pill (grey by default; standard conditions get an inline colour from `Parser.CONDITION_TO_COLOR`) |
| `.dm-party__ro-cond` | Condition pill hook. With `[data-pt-cond]` it shows the help cursor and the Conditions & Diseases hover |

### Hit Points

| Class | Purpose |
|-------|---------|
| `.dm-party__hp-stat--green` / `--yellow` / `--orange` / `--red` | HP tier on the HP chip and on the bar fill |
| `.dm-party__hp-bar` | 3px track under the row |
| `.dm-party__hp-bar-fill` | Fill, width = HP % |

## Color Conventions

HP tiers come from `getHpTier()` in the view module:

| Tier | HP % | Fill (day) | Fill (night) |
|------|------|-----------|--------------|
| Green | above 50 | `#28a745` | `#4caf50` |
| Yellow | above 25 | `#ffc107` | `#ffc107` |
| Orange | above 10 | `#fd7e14` | `#fd7e14` |
| Red | 10 or less | `#dc3545` | `#ff6b6b` |

`--danger` chips use `rgb(220 53 69 / 12%)` on `#dc3545` by day, and `rgb(255 107 107 / 20%)` on `#ff6b6b` at night.

## Night Mode

Night overrides sit under `.ve-night-mode`, in one block at the bottom of the file. They lighten the summary, meta and stat text, tint the hover, the toolbar rule and the HP track, and brighten the HP tiers and the temp HP colour.

Under `prefers-reduced-motion: reduce`, the row and HP bar transitions are switched off.

## Build

```bash
npx sass scss/dmscreen.scss css/dmscreen.css
```
