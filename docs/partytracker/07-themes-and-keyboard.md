# Themes & Keyboard

← [Party Tracker docs](./README.md)

## Themes

The page uses the seven **shared page palettes** (`js/shared/page-themes.js`), as the Journey Tracker and the Encounter Workspace do. Each page keeps its own choice.

- **Binding.** `js/partytracker/partytracker-theme-model.js` binds them to the Party Tracker:
  - `PT_THEME_STORAGE_KEY` = **`partyTracker.theme`** (localStorage);
  - `themeModel` sets `data-pt-theme` on `#pt-root`;
  - `PT_THEMES` holds the picker copy and the day and night preview swatches.
- **Default.** Choosing the default removes the key, and the attribute is then absent.
- **First paint.** The entry point applies the stored theme before the first paint.
- **Colours.** The colours live in `scss/includes/partytracker-themes.scss`. Each theme has a night and a day version, with its own surfaces, rules, display face and a page-only atmosphere layer (`--pt-atmos`).
- **Day and night.** These follow the site's night mode (`.ve-night-mode` on `<html>`, from `js/styleswitch.js`). They are not part of the theme.

| Id | Name | Display face (`--a-display`) | Page title (`--a-title-wt/-tt/-ls`) |
|---|---|---|---|
| `default` | **Lamp-lit** (default): warm umber and parchment under one indigo hand | Cinzel | 700, tracking 0.02em |
| `thelemar` | Thelemar: sea-teal and gilt, with Illrigger crimson | Cinzel | 700, 0.04em |
| `parchment` | Parchment: vellum and iron-gall ink, lapis and gilt | Palatino | 700, 0.01em |
| `forest` | Forest: pine and leaf on lichen | Georgia | 700 |
| `arcane` | Arcane: grimoire violet with a teal ward-glow | Cinzel | 700, 0.03em |
| `forge` | Forge: ember on cold iron | Inter, uppercase, 800 | 800, uppercase, 0.08em |
| `contrast` | High contrast: pure grounds, heavy rules | Inter, 800 | 800, −0.01em |

- **One face per theme.** `--a-display` sets the header `h1`, the settings preview headings, the hover-window names, the drawer heading, the drawer's big HP figure, the check bar's hero figures, the glance band's big numbers and the small round numerals (AC and similar).
- `--a-title-wt/-tt/-ls` tune only the page title's weight, case and tracking. `--a-display-wt/-tt/-ls` do the same for the drawer heading. There is no separate title family.
- **No rule hard-codes a font family.** Outside `@font-face` every `font-family` is a `var(--…)` or `inherit`, and a theme changes faces by setting `--a-display`. `PartyTrackerThemeModel.test.js` enforces both.
- **Character names in the table use the UI font in every theme.** The Character Sheet's "Cinzel for names" rule does not apply here.
- Cinzel ships locally (`fonts/Cinzel-Variable.woff2`, SIL OFL), declared in `partytracker-shell.scss`.

**Theme picker.** It is the first section of Settings: a radio group of preview cards, each showing a mini header in the theme's own tokens. Arrow keys move and choose. It is saved on this device only.

## Type scale

The site's root font size is **10px**, so `rem` units are tiny. Use the px custom properties `--pt-f-xs` 12px, `--pt-f-sm` 14px, `--pt-f-base` 16px and `--pt-f-lg` 24px defined in `partytracker-shell.scss`, never `rem`.

## Keyboard

Shortcuts never fire while you are typing in a field, or while Ctrl, Cmd or Alt is held (except for undo). While a modal (`.dlg-scrim`, the party chooser) is open, the modal owns the keyboard. In view-only tabs, **H**, **C** and party Undo are disabled. **E** or **Enter** opens the drawer for inspection. Lens keys, checks, Tips and navigation still work.

### Page keys

**Skip to the party** moves focus past the site navigation. On a narrow screen, **Menu** shows or hides the site links without hiding search. Outside a text field, **Shift+F** focuses site search. When a query is present, Tab reaches **Clear search** before **Submit search**. Clearing returns focus to the search field.

| Key | Action | Handled by |
|---|---|---|
| `1`–`5` | Lens: Combat, Exploration, Social, Travel, Skills (not while Settings is open) | Shell |
| `?` | Show or hide Tips | Shell |
| `/` or `D` | Focus the check bar's DC field | Check bar `handleKey` |
| Ctrl/Cmd + Z | Undo the last undoable change (the toast names it). Ignored while typing, and with Shift or Alt held. | Page → `table.undo()` |
| Esc | Close the top-most thing (see below) | Page, then shell |

### Rows

| Key (row focused) | Action |
|---|---|
| ↑ / ↓ | Previous / next row. From a control, focus lands on the same control in the next row. |
| Home / End | First / last row |
| E or Enter | Open the edit drawer |
| H | Open the HP editor |
| C | Open the conditions popover |

The table uses a roving tabindex: Tab enters the active row, and the arrow keys move between rows. See [Table & lenses](./02-table-and-lenses.md#row-keyboard-and-focus).

### Editors and pop-ups

| Where | Keys |
|---|---|
| HP editor / load editor | Enter applies; Esc cancels and returns focus to the cell |
| Conditions popover | Enter on the filter toggles the first match; ↓ moves into the list; ↑/↓/Home/End move; typing on an item jumps back to the filter; Esc closes |
| Drawer fields | Enter commits and selects the text; Esc closes the drawer |
| Hover windows | Enter or click pins the window (Shift-click on a skill header pins it); Esc closes the hover window, then the focused or top pinned window |
| Theme picker | Arrow keys choose a theme |
| Party chooser | ↑/↓/←/→/Home/End pick; Tab cycles within the dialog; Esc cancels |

### Escape chain

A single `keydown` listener on `document`, in the **capture phase** (`js/partytracker.js`), takes Escape first. Each Escape closes exactly one thing, in this order:

1. The transient hover window (`hover.handleEscape`). Focus returns to its trigger.
2. A pinned hover window that has focus.
3. A tooltip (`tooltip.handleEscape`).
4. The top-most pinned hover window (`hover.closePinned`).
5. The conditions popover.
6. The table's HP or load editor (`table.handleEscape`).
7. The registered areas' `handleEscape`, in registration order: check bar, glance, drawer. The drawer stands down while Settings is open, or while another dialog has focus.
8. If Settings or Tips are open, the page lets the event through, and the shell's own (bubble-phase) handler closes Settings, or else Tips.
9. The active check: Esc clears it.

> With Tips open and a check set, the first Escape closes Tips and the second clears the check.

Every handler returns `true` when it acted. The page then calls `preventDefault()` and `stopPropagation()`, so a single Escape never closes two things.

**New areas** join the chain through `registerArea` by returning `handleEscape(evt)` and/or `handleKey(evt)` (see [Overview](./01-overview.md#areas-registerareaname-mount)).
