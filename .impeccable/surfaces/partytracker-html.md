---
version: 1
slug: "partytracker-html"
primary_target: "partytracker.html"
related_targets: ["js/partytracker.js","scss/partytracker.scss"]
---

# Party Tracker page — surface brief

## Scope and mode

- **Surface:** `partytracker.html`, the standalone Party Tracker (entry `js/partytracker.js`, styles `scss/partytracker.scss` + `scss/includes/partytracker-*.scss`). It does not cover the DM Screen's read-only Party Tracker panel.
- **Visitor mode: Operate.** This is a working instrument used during play, not a page to read or be persuaded by.

## Audience, job and constraints

- **Audience:** the DM at the table, mid-session, glancing at a laptop between players' turns.
- **Job:** keep the whole party in one view and answer table questions in seconds:
  - who is hurt or down;
  - who has the best passive;
  - what are everyone's odds against this DC;
  - can the group pass this check.
- **Tasks:**
  - apply damage and healing;
  - add and remove conditions;
  - set a DC and read everyone's odds;
  - switch lens (Combat, Exploration, Social, Travel, Skills);
  - edit a character in the drawer;
  - import a Character Sheet export.
- **Proof:** the party's own numbers. Every figure comes from the pure engine, and the page publishes the party roster that the DM Screen, the Encounter Workspace and the Journey Tracker read.
- **Constraints:**
  - The keyboard is first-class: 1–5 switch lens, `/` focuses the DC, Esc closes one thing at a time, Ctrl/Cmd+Z undoes.
  - Focus and half-typed input must survive every re-render (`morphHtml` keyed by `data-fk`).
  - The table body scrolls, not the page, so the glance band stays visible on short windows.
  - The site root font-size is 10px, so type uses the `--pt-f-*` px scale.
  - TGTT (Thelemar) content appears only when its setting is on.

## Chosen direction

- **Design A, "Command Table"** (round 5 mockup of record). One row per character, columns that change with the lens, a check bar for odds against a DC, a glance band of party-level facts, and a docked drawer for detailed edits. Settings opens as an overlay, so the table never reflows.
- **Themes:** the seven shared palette ids, each with a day and a night version. Day and night follow the site's night mode.
  - **Lamp-lit** is the default.
  - The other six are Thelemar, Parchment, Forest, Arcane, Forge and High contrast.
  - Each theme owns its surfaces, rules, accent, title face and a page-only atmosphere layer.
- **Title face per theme:**

  | Theme | Title face |
  |---|---|
  | Thelemar, Arcane | Cinzel |
  | Parchment | Palatino |
  | Forest | Georgia |
  | Forge | Uppercase Inter |
  | Lamp-lit, High contrast | Inter (UI font) |

- **Typography rule:** character names in the table use the body/UI font, **not Cinzel**. The character sheet's "Cinzel for names" rule does not apply here. The display face is reserved for:
  - the page title (per theme);
  - hover-window titles;
  - the drawer heading;
  - big numerals: drawer HP, check-bar hero figures, glance numbers and ring numerals.

## Memorable moment

The DM types a DC, and every row grows a live odds column. Meanwhile the check bar gives the group check: how many of the party pass, and the odds that enough do. The answer to "can we make it?" is on screen before the players finish asking.

## Unresolved decisions

1. **Display-face font.** The drawer heading and big numerals are hard-wired to Cinzel (`--pt-font-display`), even in Forge and High contrast, where the title is Inter. Decide whether they should follow the theme's `--a-display` instead.
2. **Lamp-lit's page title.** The title uses Inter, but the plan reserved the display face for it. Decide whether Lamp-lit's title should be Cinzel.
3. **Initiative.** The Combat column and the drawer show the Dex modifier only. The glance band and the roster add `bonuses.initiative`, which no UI sets. Decide between one initiative figure and an editor.
