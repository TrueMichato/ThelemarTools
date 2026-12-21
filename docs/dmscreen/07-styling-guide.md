# Styling Guide

The Party Tracker uses SCSS with BEM-like naming under the `@layer vetools` scope. This document catalogs the CSS class hierarchy, color conventions, and night mode overrides.

> The Journey Tracker is no longer a DM Screen panel, and its old `.dm-journey__*` styles (`scss/includes/dmscreen-journey-tracker.scss`) were deleted. The standalone page is styled by `scss/journeytracker.scss` + `scss/includes/journeytracker-*.scss` → `css/journeytracker.css`; see [the Journey Tracker docs](../journeytracker/01-journey-tracker.md#themes-and-daynight). The DM Screen signpost card has no stylesheet of its own (site utility classes only).

## File Locations

| File | Prefix | Scope |
|------|--------|-------|
| `scss/includes/dmscreen-party-tracker.scss` | `.dm-party__` | Party Tracker |

It is `@use`-imported by `scss/dmscreen.scss` and compiled to `css/dmscreen.css`.

## Party Tracker Classes

### Layout & Structure

| Class | Purpose |
|-------|---------|
| `.dm-party__root` | Panel root container |
| `.dm-party__toolbar` | Top toolbar (add button, summary, settings) |
| `.dm-party__summary` | Summary text (char count, avg level, carry) |
| `.dm-party__body` | Scrollable character list container |
| `.dm-party__card` | Expanded character card |
| `.dm-party__section` | Section within expanded card |
| `.dm-party__section-title` | Section heading |
| `.dm-party__settings` | Settings dropdown panel |
| `.dm-party__settings-title` | Settings panel heading |
| `.dm-party__settings-group` | Settings sub-toggle container |
| `.dm-party__settings-row` | Individual setting row |

### Character Row (Collapsed)

| Class | Purpose |
|-------|---------|
| `.dm-party__char-row` | Collapsed row container (flexbox) |
| `.dm-party__char-name` | Character name (truncatable) |
| `.dm-party__char-meta` | Race and class info |
| `.dm-party__char-stat` | Individual stat element (AC, passives, carry, etc.) |
| `.dm-party__char-stat--warn` | Yellow warning state (carry > 75%) |
| `.dm-party__char-stat--danger` | Red danger state (carry > 100% or exhaustion) |
| `.dm-party__char-tgtt-stat` | TGTT-specific stat (stamina, combat DC) |
| `.dm-party__conditions-summary` | Condition/disease pills container |
| `.dm-party__condition-pill` | Individual condition pill |
| `.dm-party__condition-pill--disease` | Disease-specific pill variant |

### Expanded Form

| Class | Purpose |
|-------|---------|
| `.dm-party__abilities-grid` | 6-column ability score grid |
| `.dm-party__ability-item` | Individual ability cell |
| `.dm-party__ability-mod` | Modifier display below score |
| `.dm-party__skills-grid` | 2-column skill grid |
| `.dm-party__skill-name--tgtt` | TGTT skill name styling |
| `.dm-party__senses-grid` | Senses input grid |
| `.dm-party__sense-item` | Individual sense input group |
| `.dm-party__derived-bar` | Derived stats bar (carry, jump) |
| `.dm-party__field-label` | Input field label |

### DC Calculator

| Class | Purpose |
|-------|---------|
| `.dm-party__dc-calc` | DC calculator container |
| `.dm-party__dc-title` | "DC Success Calculator" heading |
| `.dm-party__dc-controls` | Controls bar (DC input, type, skill, roll mode, group) |
| `.dm-party__dc-control-group` | Individual control group |
| `.dm-party__dc-label` | Control label text |
| `.dm-party__dc-results` | Results grid container |
| `.dm-party__dc-row-header` | Header row |
| `.dm-party__dc-row` | Per-character result row |
| `.dm-party__dc-row-summary` | Summary/average row |
| `.dm-party__dc-col-name` | Name column |
| `.dm-party__dc-col-bonus` | Bonus column |
| `.dm-party__dc-col-pct` | Percentage column |
| `.dm-party__dc-bar-wrap` | Probability bar wrapper |
| `.dm-party__dc-bar` | Probability bar (inner, colored) |
| `.dm-party__dc-bar--success-high` | Green (≥ 75%) |
| `.dm-party__dc-bar--success-med` | Yellow (≥ 50%) |
| `.dm-party__dc-bar--success-low` | Orange (≥ 25%) |
| `.dm-party__dc-bar--success-fail` | Red (< 25%) |

### DC Group Check

| Class | Purpose |
|-------|---------|
| `.dm-party__dc-group-result` | Group check result container |
| `.dm-party__dc-group-row` | Group result row |
| `.dm-party__dc-group-row--main` | Main group pass row |
| `.dm-party__dc-group-row--detail` | Crit pass/fail detail row |
| `.dm-party__dc-group-label` | "Group Check (≥N/M pass)" label |
| `.dm-party__dc-group-pct` | Percentage display |
| `.dm-party__dc-group-pct--pass` | Green text (≥ 50%) |
| `.dm-party__dc-group-pct--fail` | Red text (< 50%) |
| `.dm-party__dc-group-crit` | Crit pass/fail display |
| `.dm-party__dc-group-crit--pass` | Crit pass (✨) styling |
| `.dm-party__dc-group-crit--fail` | Crit fail (💀) styling |

## Color Conventions

### Probability / Success Colors

| Level | Color | Hex (Light) | Usage |
|-------|-------|-------------|-------|
| High | Green | `#28a745` | ≥75% success, crit pass |
| Medium | Yellow | `#ffc107` | ≥50%, warn carry |
| Low | Orange | `#fd7e14` | ≥25%, approaching danger |
| Fail | Red | `#dc3545` | <25%, danger carry, crit fail |

### Stat Color Modifiers

| Class | Background | Text | Usage |
|-------|-----------|------|-------|
| `--warn` | `rgba(255,193,7,0.2)` | `#856404` | Carry > 75% capacity |
| `--danger` | `rgba(220,53,69,0.15)` | `#dc3545` | Carry > 100% or exhaustion > 0 |

## Night Mode

Night mode overrides are scoped under `.night-mode` selectors. Key changes:

| Element | Light Mode | Night Mode |
|---------|-----------|------------|
| `--warn` background | `rgba(255,193,7,0.2)` | `rgba(255,193,7,0.15)` |
| `--warn` text | `#856404` | `#ffc107` |
| `--danger` background | `rgba(220,53,69,0.15)` | `rgba(255,107,107,0.15)` |
| `--danger` text | `#dc3545` | `#ff6b6b` |
| DC bar backgrounds | Standard colors | Slightly muted variants |
| Group check text | Standard colors | Brighter variants for contrast |

The SCSS file includes explicit `.night-mode` blocks at the bottom.

## Build

```bash
npx sass scss/dmscreen.scss css/dmscreen.css
```

The Party Tracker SCSS file is included via an `@use` import in `scss/dmscreen.scss`.
