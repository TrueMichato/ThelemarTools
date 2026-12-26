# Journey Tracker — Page & Engine

The Journey Tracker runs one day of overland travel at a time. The DM plans the day at **Dawn**, plays three travel segments (with optional rest stops between them), sets up **Camp**, plays the **night** one watch at a time, and closes the day at **Day's end**. A single **Next** button (key <kbd>N</kbd>) always shows the next sensible step, and every change can be undone (<kbd>Z</kbd>).

The page is system-neutral: it never checks TGTT settings itself. It only uses whatever bonuses the party data gives it.

## Architecture

The page uses a **Board + Spotlight** design:

- **The board** shows the whole party's plan for the current step: a token per hero (one per journey action) on job "stations".
- **The spotlight** is one big card that slides in above the board whenever rolls are needed and walks through them one hero at a time (DC, bonus, advantage, the number they need). The DM types the total called out at the table, or presses <kbd>Space</kbd> to let the tracker roll.
- **The Risk column** (right) always shows the current Risk, the range bar with odds, the **Roll Risk** button (<kbd>R</kbd>), adjustments and the ledger breakdown.
- **Drawers:** Setup, Timeline, Help. **Popovers:** Look (day/night + palette), Journeys (switcher).

### Layers

```
js/journeytracker.js            entry: storage, journey index, export/import, DM Screen import, party wiring, boot
  └─ JourneyEngine              js/journeytracker/journeytracker-engine.js — pure, no DOM
       └─ rules                 js/journeytracker/journeytracker-rules.js — data + pure helpers, no dependencies
  └─ party adapter              js/journeytracker/journeytracker-party.js — roster → engine players
  └─ migrate                    js/journeytracker/journeytracker-migrate.js — pure DM Screen converter
  └─ UI                         js/journeytracker/journeytracker-ui-*.js — `ui` state + views drawn with h()
```

- **Engine** (`JourneyEngine`): owns the saved state and every rule of the day. Storage, dice, RNG, the clock and date formatting are **injected**, so tests force exact rolls. `JourneyEngine.pCreate(...)` loads from async storage. Players are injected with `setPlayers()`; they are never saved and never part of undo. Every mutation goes through `_do(label, fn)` and is one undo step (60 steps kept); `batch()` groups several into one.
- **Rules**: activity/pace/weather/tracking tables and pure functions (`computeEffectiveDc`, `computeActivityBonus`, `evaluateGroupCheck`, `classifyRiskRange`, …). It has **no imports and no site globals** (not even `CryptUtil`), so it can be unit-tested in isolation.
- **UI**: `journeytracker-ui-core.js` holds the local `ui` state (selection, open spotlight, drawer, popover, flash…) and every action. Views rebuild whole regions with the `h()` hyperscript helper (`journeytracker-ui-dom.js`) — never `ee` templates, never `innerHTML` for user text. Rendering is manual: actions call `schedule()` (one microtask-batched render). Focus survives re-renders because every focusable element carries a unique `data-fk` key; set `ui.focusNext` to move focus after a render.

### Page shell

- `journeytracker.html` loads the usual site scripts plus `css/journeytracker.css` and `js/journeytracker.js` (module).
- `#jt-root` starts `hidden`; the entry applies the stored palette to it before unhiding, so there is no flash of the wrong theme. `#jt-app` is the board (`<main>`). Boot happens on `window` `load`; a boot error is written into `#jt-app`.
- The site's root font size is 10px, so the page uses its own px type scale (`--jt-f-*` custom properties) rather than rem.
- The Cinzel display font (`fonts/Cinzel-Variable.woff2`, OFL) is declared with a page-scoped `@font-face` and used only for the title, hero names and big numerals.

## Storage

All journey data goes through `StorageUtil.pGet/pSet` (IndexedDB via localforage). Theme and help flags are plain `localStorage`.

| Key | Where | Contents |
|---|---|---|
| `journeyTracker.v1` | StorageUtil | The main journey's state (journey id `main`) |
| `journeyTracker.v1.<id>` | StorageUtil | Any other journey (ids look like `j<base36 time>`) |
| `journeyTracker.v1.index` | StorageUtil | `{ids: [{id, name}], current}` — the journey switcher |
| `journeyTracker.v1.dmImport` | StorageUtil | `{offered, imported: {[sourcePath]: journeyId}}` — DM Screen import record |
| `journeyTracker.v1.manualParty` | StorageUtil | Manual party records (used when there is no roster) |
| `journeyTracker.v1.displayNames` | StorageUtil | Journey Tracker display names by party source and hero ID |
| `partyRoster.v1` | localStorage (read only) | The Party Tracker roster — see [03](./03-party-integration.md) |
| `jt-theme` | localStorage | Palette id (`default` is stored as "no preference") |
| `jt-help-seen` | localStorage | Set when the Help drawer has been opened; the drawer opens itself on the first visit |

**Export / import** (Journeys popover): export writes `{journeyTracker: 1, exportedAt, state}`; import accepts that, or a bare state with `v === 1` and a `segments` array. The current journey can't be deleted.

**Backward compatibility:** `STATE_VERSION` is `1`. Loading normalises missing fields (for example `forageLog`, a rest stop's `cookNoFire`), so new fields must get a default there rather than a new version.

## Engine State

`createJourneyState()` builds a fresh journey on Dawn of Day 1:

```javascript
{
  v: 1,
  journeyName, startDate, day: 1, dateLabel,
  area: {
    name: "", baseDc: 10,
    segmentNames: ["Morning", "Midday", "Afternoon"],          // up to 6
    riskRanges: {mild: {min: 1, max: 4}, moderate: {min: 5, max: 10}, intense: {min: 11, max: 99}},
    weatherTablePreset: "temperate",                            // or a custom `weatherTable`
  },
  phase: "dawn" | "journey" | "camp",
  cursor: 0,                                                    // active segment index
  pace: "normal", weather: "clear",
  segments: [{
    name, status: "upcoming"|"active"|"resolved"|"reopened",
    cond: null | {pace, weather, weatherDef?},                  // frozen on Risk roll or when the segment finishes
    slots: {[pid]: [slot]}, banter: {[pid]: …},
    extra: {[pid]: 1–3},                                         // this step only (＋ Extra action); absent = 0
    stealth: {on, rolls: {[pid]: total}},
    risk: null | {d12, rm, total, range, by},
    encounterResolved,
    assist: boolean, assistDc: {[actId]: dc},                   // Primary & helpers (false = a pre-helpers step with rolls: old group checks)
    kind?: "rest", dropped?: true, plannedWeather?, cookNoFire?,
  }],
  camp: {status, campfire, site, cond?, waterDrank: null | boolean, slots, extra, guards: [pid], watchMates: {[leaderPid]: [pid]}, guardRolls,
         fire: {by, roll, none}, assist, assistDc,
         cookNoFire: {on, reason}, nightAt, risk, encounterResolved},
  rmManual: [{id, at: "seg:<i>"|"camp", value, label, kind: "manual"|"reset"}],
  supplies: {autoDeplete: true, items: [
    {id: "rations", name: "Rations", count: 0, unit: "days of food", perPerson: 1},
    {id: "water",   name: "Water",   count: 0, unit: "gallons", perPerson: 1, heatDoubles: true},
    {id: "torches", name: "Torches", count: 0, unit: "", flat: 2},
  ]},
  extraActions: {[pid]: {journey?: 1–3, camp?: 1–3}},          // standing extras for the whole journey
  forageFound: 0, forageLog: [],
  party: {source, syncedAt, notice},
  timeline: [], log: [],
  dawn: {route: ""},
  customWeather: [],
}
```

Both extra-action fields are optional: a journey saved before they existed loads with none (`normaliseState()` fills `extraActions: {}` and drops bad `extra` values), so `STATE_VERSION` stays 1.

A **slot** is one hero's job: `{activity, skill, mode, d20, total, nat, terrain: "common", customName, dice, lead?}`. `lead: true` marks the job's Primary (otherwise the first hero placed leads); every other hero on the same job is a helper. Fire helpers are camp slots with `activity: "campfire"`. `guards` lists one leader per watch; heroes sharing a watch sit in `watchMates[leader]`, and every guard's roll is in `guardRolls`. All of `assist`, `assistDc`, `lead` and `watchMates` are optional on load: `normaliseState()` sets `assist` to `false` on any step that already has rolled jobs (so old results aren't re-scored) and `true` otherwise. A roll is either automatic (d20, or 2d20 keep high/low for advantage/disadvantage, plus the bonus) or a typed total, with an optional natural 20 / natural 1 flag.

## The Day Flow

`nextStep()` (UI) / `nextAction()` (engine) derive one "what should the DM do now" step from state; `doNext()` performs it. The Next button shows its label; an open Intense encounter also offers an `alt` step ("Leave it flagged · …" / "Step past · …").

1. **Dawn** — plan the day: pace, weather (roll from the area table or pick), rest stops, supplies, party status (HP, exhaustion, conditions from the roster) and the route. Next → **Start the day**.
2. **Travel segments** (Morning → Midday → Afternoon by default). Each has beats:
   - **Plan** — put heroes on jobs: drag a token onto a station, or click a token and then a job (or press its number <kbd>1</kbd>–<kbd>9</kbd>). <kbd>C</kbd> copies the previous segment's jobs (activities and skills, never rolls). The 💬 button adds banter. Next on an empty plan only *selects* the first idle hero.
   - **Rolls** — the spotlight walks every pending roll.
   - **Party stealth** — optional, slow pace only (see [Risk](#risk)).
   - **Risk roll** — `d12 + Risk`, classified by the area's ranges.
   - **Move on** — freezes the segment's pace and weather (`cond`), adds any forage, and opens the next step.
3. **Rest stops** (optional, added at Dawn or with "+ rest" on the rail) — inserted before any upcoming travel segment. Heroes take camp jobs (plus Campfire and Guard as ordinary jobs, one job each). There is **no Risk roll**; their Risk changes carry into the next segment's roll. A lit fire is +1; a lookout who crit-fails adds no Risk. **Every 3 rest stops cost one travel segment** — the last upcoming one is marked `dropped`. Distance: 8 travel hours over 3 segments at 2 / 3 / 4 mph (slow / normal / fast); each rest stop costs a third of a segment.
4. **Camp** — pick the fire-builder (or "No campfire"), camp jobs, and guards on the night bar. Other heroes can help build the fire (it resolves once all of them have rolled). Order: fire roll → camp job rolls → record water consumption if the day included Extreme Heat → **Night Risk roll** → the night.
5. **The night** — 10 pm to 6 am split evenly between the guards in watch order. If the Night Risk roll isn't Quiet, a **shift die** `1d(number of guards)` picks the watch the event falls on. Each guard rolls Perception in turn ("Next watch →"). Several heroes can share a watch: they all roll, and the watch gets one group result (all pass = critical success, all fail = critical failure, at least half = success, fewer = fail) without adding a time slot. Their result decides **surprise only, never Risk**: critical success = advantage on initiative · success = not surprised · fail = surprised · critical failure = the guard fell asleep, enemies get a free round. No guards = surprised. Rain, heavy rain, acid rain, storm and fog give guards disadvantage; a critical camp Scout gives advantage.
6. **Day's end** — summary of the day, encounters still flagged, **who did what** (every hero's jobs per step, with results), supply use, tomorrow's weather (rerollable) and a note. **Start Day N+1** writes a timeline entry and opens the next Dawn.

## Risk

Risk is never a free-floating counter: it is always the **sum of visible, labelled ledger entries** for the day so far (`rmNow()`, `rmThrough(i)`):

- activity results (a Primary and their helpers resolve to one outcome, once every assigned roll is in — see [02](./02-journey-activities.md#primary-and-helpers); old steps keep their group checks), and `rmAlways` per participant (Entertain, camp Forage);
- party stealth's group result;
- the campfire (lit fire +1; a plain failure still counts as lit; a critical failure is +2 smoke and no fire) and a lit rest-stop fire (+1);
- automatic travel, fire-failure and hydration entries for the active weather rules;
- DM adjustments (`nudgeRisk`, label "DM adjustment") from **Adjust Risk**;
- reset entries.

**Risk roll:** `d12 + Risk` (typed or rolled). Default ranges, editable per area in Setup:

| Range | Total | Meaning |
|---|---|---|
| Quiet | ≤ 0 | Nothing notable happens |
| Mild | 1–4 | A minor event — flavour, a sign, a small obstacle |
| Moderate | 5–10 | A complication — a hazard or tense meeting |
| Intense | 11+ | An encounter |

**Intense = encounter.** Run it, then mark it resolved: Risk resets to 0 through a visible ledger entry "Encounter resolved — Risk reset" (`kind: "reset"`). An Intense result **never blocks** the day: the DM can step past it, and it stays flagged on the Day's-end summary and in the timeline as `unresolved`.

**Party stealth** (travel segments at slow pace only): everyone rolls Stealth against the area's base DC with any applicable weather modifiers; the group result counts once everyone has rolled — all pass −2, at least half −1, under half ±0, all fail +2.

Risk starts each new day at 0 (segments, camp and adjustments are reset).

## Weather

Weather can change between travel segments, rest stops, and Camp. **Mild** is atmospheric or minor, **Moderate** changes checks or travel, **Harsh** imposes substantial drawbacks, and **Extreme** can override normal rules. The displayed intensity describes the weather; the selected rules decide what actually happens.

| Weather | Intensity | Rules |
|---|---|---|
| Clear | Mild | No active modifiers |
| Rain | Moderate | Scout −2, Stealth +2, Track −2, Campfire DC +2; +1 Risk if the fire check fails at Camp or a rest stop |
| Storm | Harsh | Fast unavailable (an existing Fast plan runs at Normal); Scout disadvantage, Stealth advantage, Navigate DC +2; +1 Risk per travel segment, not per roll or at stops |
| Fog | Moderate | Scout disadvantage, Stealth advantage, Navigate DC +2; Track unavailable |
| Snow | Moderate | Distance uses one pace step slower, without granting the slower pace's check benefits; Forage −2; a successful campfire prevents cold hazards |
| Blizzard | Extreme | Slow only, no Map or Forage, +5 DC, campfire needed as in Snow; +2 suggested Risk |
| Extreme Heat | Harsh | Forage −5; +1 Risk per Fast travel segment; before Night Risk, record whether the party drank. If not, +2 Risk once and no water deducted |
| Acid Rain | Extreme | Rain's checks and Risk; the DM resolves 1d6 acid damage per uncovered minute and destruction after two hours of exposure for cloth and other nonmagical materials with AC below 12 |

- **Area weather tables:** weighted presets, with Storm in Temperate and Tropical. Pick Acid Rain directly or add it to a custom table. Day's end previews tomorrow's weather.
- **Custom weather:** in **Setup → Weather → New weather type**, select a **Rules template** to inherit all of a built-in's effects. Customize the name, icon, intensity, additional DC modifier (±10), optional pace restriction and notes. `rmMod` (±5 for the additional adjustment) is a suggestion, separate from automatic Risk triggers.
- **Per-segment weather:** plan a change at Dawn or change the live weather in the header before rolling Risk. Planned weather carries forward until another change. Clear the current Risk roll to revise its weather or pace; completed steps preserve their conditions.

## Supplies

Rations, Water and Torches by default. When `autoDeplete` is on, Day's end subtracts each item's daily need:

- `perPerson` items: party size × per-person amount. Water need doubles if the party encountered Extreme Heat that day, even if it clears before Camp. Reporting that the party did not drink prevents water depletion;
- `flat` items: the flat amount (Torches: 2).

Rations found by foraging on travel segments and rest stops (`forageFound`, added when the step finishes) are added back. Counts never go below 0. The board shows days left per item.

## Extra Actions

A hero normally has `journeyActions` tokens per step (1 for a manual hero; the roster's value otherwise). A feature, a spell or a DM ruling can give more:

- **For one step** — **＋ Extra action** on the board head opens a popover with a −/+ per hero (0–3 extra, `seg.extra[pid]`). The new token joins the idle heroes, already selected, so the next click on a job places it. The count on the button is the number of extra actions granted at this step. Extras for one step reset on a new day and are not copied forward.
- **For the whole journey** — Setup → **Extra actions**: `+ road` (travel segments) and `+ camp` (camp **and** rest stops), 0–3 each (`extraActions[pid]`). They apply to every step of that kind, every day, until changed.
- **Capacity** at a step = `journeyActions` + the standing extra for that kind + the step extra (`actionsAt(i, pid)`). **Building the fire uses the builder's camp action**, so their job capacity at camp is one less (`jobCapacity`); an extra camp action gives the fire-builder a camp job too. Guarding is not a job and costs nothing.
- **Lowering** a number drops the hero's last jobs that no longer fit — on the current step for the popover, on every step that hasn't rolled Risk yet for Setup. Finished steps keep their record. Each change is one undo step; a −/+ that changes nothing is not.
- Each token rolls on its own; Risk counts each job once, as usual — two jobs can move Risk twice (e.g. Scout −1 and a Forage crit fail +1).
- Tokens read "Hero 1 · 2nd action" to screen readers, and a small number marks which of a hero's tokens is which.

## Timeline

Each **Start Day** pushes `{day, date, note, segments: [{name, pace, weather, range, total, jobs, kind?, dropped?}], camp, campJobs, fire, rmEnd, used, encounters, unresolved}` onto `timeline`. `jobs` / `campJobs` are `[{who, act, result}]` with hero **names** (the party can change later); `fire` is a past-tense line ("Bo built the fire — lit"). The Timeline drawer lists the days newest first, each with a folded **Who did what**; `timelineMarkdown()` exports the whole journey as Markdown with one `  - Bo: Navigate (Pass), Scout · Lyra: Forage` line under each step. Days recorded before jobs were kept simply have none.

## Themes and Day/Night

- **Day/night** is the site's night mode (`.ve-night-mode` on `<html>`, toggled through `styleSwitcher`) — not a theme.
- **Palettes** come from the shared `js/shared/page-themes.js` (`PAGE_THEMES`: default, thelemar, parchment, forest, arcane, forge, contrast; colours in `scss/includes/_page-themes.scss`). The page binds its own model with `createPageThemeModel({storageKey: "jt-theme", datasetKey: "jtTheme"})`, which writes `data-jt-theme` on `#jt-root`. A theme is a per-device view preference: never saved with a journey, never undone.

## Keyboard

| Key | Action |
|---|---|
| <kbd>N</kbd> | Do the next step (the big button) |
| <kbd>R</kbd> | Roll Risk |
| <kbd>C</kbd> | Copy the last segment's jobs |
| <kbd>Z</kbd> / Ctrl/Cmd+<kbd>Z</kbd> | Undo |
| <kbd>Space</kbd> | Spotlight: let the tracker roll |
| <kbd>0</kbd>–<kbd>9</kbd> | Spotlight: type the total (Enter commits) |
| <kbd>←</kbd> <kbd>→</kbd> | Spotlight: previous / next roll |
| <kbd>1</kbd>–<kbd>9</kbd> | With a hero selected: place them on that job |
| <kbd>Esc</kbd> | Close the spotlight, a drawer or a popover |
| <kbd>?</kbd> | Help |

## Testing

```bash
# Unit tests (plain `npx jest` fails — use the script, it sets the VM-modules flags)
npm run test:unit -- test/jest/JourneyTrackerEngine.test.js test/jest/JourneyTrackerRules.test.js \
  test/jest/JourneyTrackerParty.test.js test/jest/JourneyTrackerMigrate.test.js

# Playwright (use a fresh PW_PORT so you don't collide with another server)
PW_PORT=5123 npx playwright test test/e2e/specs/journeytracker-dm-import.spec.ts test/e2e/specs/journey-tracker.spec.ts test/e2e/specs/partytracker-journey.spec.ts

# Styles
npx sass --style=compressed scss/journeytracker.scss css/journeytracker.css
```

Automation tip: on an empty plan, Next only **selects** the first idle hero ("Pick the first idle hero"). Click the hero's token, then a job station (`add-<activityId>`), before pressing Next again.
