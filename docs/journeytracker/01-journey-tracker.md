# Journey Tracker — Page & Engine

The Journey Tracker runs one day of overland travel at a time. The DM plans the day at **Dawn**, plays three travel segments (with optional rest stops between them), sets up **Camp**, plays the **night** one watch at a time, and closes the day at **Day's end**. A single **Next** button (key <kbd>N</kbd>) always shows the next sensible step, and every change can be undone (<kbd>Z</kbd>).

The page is system-neutral: it never checks TGTT settings itself. It only uses whatever bonuses the party data gives it.

## Architecture

The page uses a **Board + Spotlight** design:

- **The board** shows the whole party's plan for the current step: a token per hero (one per journey action) on job "stations".
- **The spotlight** is one big card that slides in above the board whenever rolls are needed and walks through them one hero at a time (DC, bonus, advantage, the number they need). The DM types the total called out at the table, or presses <kbd>Space</kbd> to let the tracker roll.
- **The Risk column** (right) always shows the current Risk, the range bar with odds, the **Roll Risk** button (<kbd>R</kbd>), adjustments and the ledger breakdown.
- **Drawers:** Setup, Timeline, Help. **Popovers:** Look (day/night + palette), Journeys (switcher).

On first visit an inline tip points to Setup and **?**. At Dawn, **Example party · 4 heroes** beside **Start the day** means you are using the four generated heroes. Choose **Setup** there to edit them, or start immediately. The cue disappears when you use a saved manual party or a live roster. The full guide and shortcut list open only on request. Press <kbd>Esc</kbd> to return to the opener.

**On phones and narrow windows (up to 899px)** the sticky strip keeps the current step and one Next action in reach. At Dawn, edit shortages by selecting a supply name, check the party, then set the route, pace and weather. The pace/weather summary jumps to those controls. **Rest stops** expands today's itinerary and shows the distance cost. Once underway, **Itinerary** opens the step controls, pace, weather and full day rail, including completed steps for [corrections](#correcting-a-finished-step). Travel numbering (e.g. **Morning · 1 of 3**) excludes rest stops and lost segments. Wider windows keep the full rail in view above the board.

An **Estimated** label on a linked hero is shown only when the party adapter explicitly marks that import as estimated. No label is not a verification of the hero's stats.

### Layers

```
js/journeytracker.js            entry: storage, journey index, export/import, DM Screen import, party wiring, boot
  └─ JourneyEngine              js/journeytracker/journeytracker-engine.js — pure, no DOM
       └─ rules                 js/journeytracker/journeytracker-rules.js — data + pure helpers, no dependencies
  └─ party adapter              js/journeytracker/journeytracker-party.js — roster → engine players
  └─ migrate                    js/journeytracker/journeytracker-migrate.js — pure DM Screen converter
  └─ UI                         js/journeytracker/journeytracker-ui-*.js — `ui` state + views drawn with h()
```

- **Engine** (`JourneyEngine`): owns the saved state and every rule of the day. Storage, dice, RNG, the clock and date formatting are **injected**, so tests force exact rolls. `JourneyEngine.pCreate(...)` loads from async storage. `setPlayers()` updates the live party and sync notice and notifies subscribers **without saving the journey or taking an undo step**. Undo keeps the latest party. Player documents are never saved. Each journey edit goes through `_do(label, fn)` and is one undo step (60 steps kept); `batch()` groups several into one.
- **Rules**: activity/pace/weather/tracking tables and pure functions (`computeEffectiveDc`, `computeActivityBonus`, `evaluateGroupCheck`, `classifyRiskRange`, …). It has **no imports and no site globals** (not even `CryptUtil`), so it can be unit-tested in isolation.
- **UI**: `journeytracker-ui-core.js` holds the local `ui` state (selection, open spotlight, drawer, popover, flash…) and every action. Views rebuild whole regions with the `h()` hyperscript helper (`journeytracker-ui-dom.js`) — never `ee` templates, never `innerHTML` for user text. Rendering is manual: actions call `schedule()` (one microtask-batched render). Focus survives re-renders because every focusable element carries a unique `data-fk` key; set `ui.focusNext` to move focus after a render.

### Page shell

- `journeytracker.html` loads the usual site scripts plus `css/journeytracker.css` and `js/journeytracker.js` (module).
- The [tracker asset version and warm-cache check](../partytracker/01-overview.md#upgrading-with-a-warm-browser-cache) cover Journey's own modules and the Party engine and roster it imports. Regenerate both tracker pages together for incompatible changes.
- `#jt-root` starts `hidden`; the entry applies the stored palette to it before unhiding, so there is no flash of the wrong theme. `#jt-app` is the board (`<main>`). Boot happens on `window` `load`; a boot error is written into `#jt-app`.
- The site's root font size is 10px, so the page uses its own px type scale (`--jt-f-*` custom properties) rather than rem.
- The Cinzel display font (`fonts/Cinzel-Variable.woff2`, OFL) is declared with a page-scoped `@font-face` and used only for the title, hero names and big numerals.

## Editing in more than one tab

**Editing here** means this tab controls this particular journey in this browser. Another tab on the same journey says **View only**. It follows saved changes and can open the itinerary, inspect finished steps and roll explanations, read Timeline, and **Export** from the journey name menu without saving. Open a different journey from that menu to edit it separately, even if the two have the same name. The address keeps this tab on its own journey when you reload.

To move play, select **Take over editing** in the viewing tab. Finish or cancel any open edit in the original tab first, including a half-entered number, custom weather or correction. In the original tab, **Keep editing** or Escape declines. **Allow takeover** finishes pending saves, then the other tab gets control and reads the saved journey again. The old tab becomes a viewer. Undo and correction previews do not travel between tabs. Cancelling the request, ignoring it or running out of time does not give permission. If the editor has closed, request control again once the browser releases it.

If the browser can't provide Web Locks or durable storage, use **Export** for a readable save. Enable storage, use a supported browser over HTTPS and **Retry**. If a save fails, the draft stays in this tab. Use **Retry save** when available or **Export draft** before reloading. A conflicting replacement is never merged or overwritten. A draft export can also include `unsavedPreferences` (manual heroes or pending display names); these are for recovery, not automatically applied by journey import.

**Save State to File** is still available. To **Load State from File**, finish edits, export anything unsaved, close editing tabs for Journey, Character Sheet and Party, and retry from Home. Viewers do not need to close. Before upgrading, back up and close old tabs: an older version that does not participate in locking can still write. This protection is local to the browser, not remote collaboration.

## Storage

All journey data goes through `StorageUtil.pGet/pSet` (IndexedDB via localforage). Theme and help flags are plain `localStorage`.

| Key | Where | Contents |
|---|---|---|
| `journeyTracker.v1` | StorageUtil | The main journey's state (journey id `main`) |
| `journeyTracker.v1.<id>` | StorageUtil | Any other journey (existing ids retained; new ids use `j` plus a UUID) |
| `journeyTracker.v1.index` | StorageUtil | `{ids: [{id, name}], current}` — the journey switcher |
| `journeyTracker.v1.dmImport` | StorageUtil | `{offered, imported: {[sourcePath]: journeyId}}` — DM Screen import record |
| `journeyTracker.v1.manualParty` | StorageUtil | Manual heroes shared by journeys; the choice to use them is per journey |
| `journeyTracker.v1.displayNames` | StorageUtil | Journey Tracker display names by party source and hero ID |
| `partyRoster.v1` | localStorage (read only) | The Party Tracker roster — see [03](./03-party-integration.md) |
| `jt-theme` | localStorage | Palette id (`default` is stored as "no preference") |
| `jt-help-seen` | localStorage | Set when the first-visit tip is shown; **?** always opens full help |

The board can show a choice before IndexedDB finishes saving. The page asks the browser to warn before leaving with pending writes, unfinished edits or an unsaved draft. Cancel the navigation to let the write finish. Browsers can suppress this prompt; it cannot protect against a forced close.

`createRecordControl` holds a shared site restore gate and one exclusive grant per stable journey ID. A fresh engine and party adapter belong to each load. `index.current` is a startup preference, not authority. Normal saves serialize detached snapshots against the last accepted full record and verify readback before notifying viewers. A failed write stops the queue. Shared index, import bookkeeping, manual party and display-name changes take a brief index lock **after** any necessary record grants. Multi-key changes check each previous value and attempt to undo only their own exact writes on error; they are not a single crash-proof transaction. No lock is held on the index during a dialog.

**Export / import** (Journeys popover): export writes `{journeyTracker: 1, exportedAt, state}`; import accepts that, or a bare state with `v === 1` and a `segments` array. The current journey can't be deleted.

**Opening a journey:** `?journey=<id>` takes priority over the last selection. If that ID is missing, **Open current journey** returns to the saved choice. [DM Screen import](./03-party-integration.md#migrating-from-the-dm-screen-panel) is a separate decision. An editor can review old trips without losing the current step or Undo. Unlike **New journey** or JSON import, confirming a copy does not switch to another ID.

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
    name, status: "upcoming"|"active"|"resolved",
    cond: null | {pace, weather, weatherDef?},                  // frozen on Risk roll or when the segment finishes
    history: null | {participants, baseDc, weather, checks, stealth, entries, forage, uncertain?, labelSource?},
    slots: {[pid]: [slot]}, banter: {[pid]: …},
    extra: {[pid]: 1–3},                                         // this step only (＋ Extra action); absent = 0
    stealth: {on, rolls: {[pid]: total}, d20s?: {[pid]: face}},
    risk: null | {d12, rm, total, range, by},
    riskContext: null | {ranges, manualIds},                     // ranges and adjustments present at roll time
    riskReview: null | {rm, total, range} | {unknown: true},      // comparison only; never replaces risk
    encounterResolved,
    assist: boolean, assistDc: {[actId]: dc},                   // Primary & helpers (false = a pre-helpers step with rolls: old group checks)
    kind?: "rest", dropped?: true, plannedWeather?, cookNoFire?,
  }],
  camp: {status, campfire, site, cond, history, waterDrank: null | boolean, slots, extra, guards: [pid], watchMates: {[leaderPid]: [pid]},
         guardRolls, fire: {by, roll, none}, assist, assistDc,
         cookNoFire: {on, reason}, nightAt, risk, riskContext, riskReview, encounterResolved},
  rmManual: [{id, at: "seg:<i>"|"camp", value, label, kind: "manual"|"reset"|"ruling"}],
  supplies: {autoDeplete: true, items: [
    {id: "rations", name: "Rations", count: 0, unit: "days of food", perPerson: 1},
    {id: "water",   name: "Water",   count: 0, unit: "gallons", perPerson: 1, heatDoubles: true},
    {id: "torches", name: "Torches", count: 0, unit: "", flat: 2},
  ]},
  extraActions: {[pid]: {journey?: 1–3, camp?: 1–3}},          // standing extras for the whole journey
  forageFound: 0, forageLog: [],
  party: {source, ids, preferManual, manualDefault, syncedAt, notice},
  timeline: [], log: [],
  dawn: {route: ""},
  customWeather: [],
}
```

Both extra-action fields are optional: a journey saved before they existed loads with none (`normaliseState()` fills `extraActions: {}` and drops bad `extra` values), so `STATE_VERSION` stays 1.

A **slot** is one hero's job: `{activity, skill, mode, d20, total, nat, terrain: "common", customName, dice, appliedBonus?, forage?, lead?, assistRoll?}`. An automatic roll records the die or dice and the bonus actually used for that check, not the hero's skill list. A typed total can include a natural 20 / natural 1 flag, but has no automatic bonus to add.

`lead: true` marks the Primary; otherwise the first hero placed leads. `assistRoll` keeps the skill and proficiency tier used, including for typed checks. Fire helpers use `campfire` slots; the builder leads. `guards` lists one leader per watch; `watchMates[leader]` lists others on the same watch and `guardRolls` keeps each roll separately. The shift die counts **watches**, not people.

### Completed travel and rest steps

**Closing a step records what happened.** For example, two heroes who both pass Morning Stealth earn −2 Risk. A typed 11 stays Moderate (9) and Morning still contributes −2 if a third hero joins or the area DC changes at Midday. Midday uses the new party and DC. Camp remains live until the day ends.

`advance()`, a forward `goTo()` (including steps it skips), correction previews and day rollover share `_closeSegment(i)`. Dropped steps contribute nothing. Selecting a past step on the rail only views it; `goTo()` cannot move the live cursor back. The segment itself retains the inputs (`slots[pid][slotIndex]`, `stealth.rolls` and any raw dice), `cond`, the original `risk` roll and `encounterResolved`. Its `history` adds:

- `participantsAt(i)` returns the ordered `{id, label, actions}` identities, including absent job owners and the display names used at closure. `history.checks[pid][slotIndex]` records the effective `difficulty`, `result` and optional tracking `degree`. An assisted job has one result: the Primary's `assisted` total and modifier, with each `helper` contribution and DC on that helper's check. `baseDc` and the frozen weather rules keep corrections independent of later setup changes.
- `history.stealth` records the tally, denominator, DC, outcome and Risk. `history.entries` contains the step's **deltas**, including the actual manual adjustments and resets. The roll's `risk.rm` is the **cumulative modifier at roll time**, not another entry. A reset after an Intense roll therefore changes the running total without changing that roll.
- `history.forage` records gains by hero and slot. The earned die and any critical bonus stay with the slot even when another job is removed. Closing again replaces that step's contribution to `forageFound` and `forageLog`, without rolling again for unchanged successes.

Read completed work through `dc()`, `outcome()`, `stealthGroup()`, `jobsAt()` and `segmentEntries()`, not by matching to the live `players` list. `rmBefore()`, `rmThrough()`, `rmNow()` and `daySummary()` use those same results.

**Older v1 saves and DM Screen imports:** `restoreLegacyHistory()` uses only recorded identities, rolls, unconditional effects, ledger evidence and forage. If a step saved only a hero ID, the board, Risk breakdown, correction preview and day summary can show the matching hero's current display name. `history.labelSource` keeps roster and manual IDs separate. A recorded name always wins; without a known source and matching hero, the ID remains. Showing a name does not restore missing check details.

You can continue with a saved Risk roll without clearing it. If the saved d12 and modifier add up to the recorded total and no correction needs review, there's no history warning above the board. **Risk breakdown → Saved Risk details** explains what the earlier save didn't record. A pending Intense encounter still needs a decision.

A raw Party Tracker d20 from an earlier DM Screen step stays raw when its historical bonus is unknown; the current bonus is usable for an open step only. A saved cumulative modifier reconciles the earlier ledger and known changes up to the roll, not later resets. Old saves lack precise timing for manual changes, so the breakdown cannot always be reconstructed. With no checkpoint only known changes count. The ledger shows the unexplained difference (even zero), `history.uncertain` explains the gap, and the Markdown export repeats it. Missing check DCs, Stealth group size and outcomes stay unknown; reopening does not invent them or roll new forage.

A v1 `cond.weatherDef` preserves a custom weather template, not the missing party or DC. Saves with hydration rules keep explicit travel charges even on skipped steps. A saved Risk roll already includes those charges. If the original fire DC is unknown, a rainy rest with a total of 11 keeps its lit fire but does not assume a failure. An older `history.weather` with only a label and DC modifier uses the old grading rules: that modifier did not apply to tracking terrain or party Stealth. Corrections use the recorded Stealth DC and do not look up a new template with the same name.

An active roll from either older format keeps its checkpoint until it is cleared or the step closes, including a Night roll with watches still to play. When the original d12, Risk modifier and correction are known, the preview shows the corrected total even if the original ranges are missing (**range unknown**). It never substitutes today's ranges. Removing an adjustment without knowing whether it preceded the roll makes the projected total unknown. New timeline entries preserve `campWeather` and any drinking decision alongside the Night roll.

**Resuming a night saved before weather templates:** watches use the saved area and the old weather rules. For example, Heavy Rain at base DC 10 means DC 13 and disadvantage, unless a critical Scout cancels the disadvantage. This applies to the recorded guard total and the remaining watches without changing Risk. If the original rules can't be recovered, the tracker keeps the totals, asks for manual rolls and leaves surprise to the DM.

### Correcting a finished step

Choose a finished **travel segment or rest stop from today** on the rail, then **Reopen to edit**. Old adjustment and encounter controls lead to the same dialog (`journeytracker-ui-correction.js`). The board and editor use the recorded names, actions, conditions, DCs and Stealth group size, even for a departed hero. The current party still determines the projected daily supply need. Archived days are read-only.

1. Correct a job, total, natural roll or party Stealth result. You can remove a DM adjustment, add a new adjustment after the roll, or explicitly mark a flagged encounter resolved. **Preview correction** compares the saved and proposed results and ledger, Risk carried forward, encounters, forage and projected rations. It does not roll dice, generate weather, spend supplies, save or touch live Undo. **Back to edit** revises the proposal. **Cancel** or Escape discards it.
2. An existing Forage success keeps its d4. A new success needs the actual d4 and a new critical bonus needs the original proficiency bonus. The tracker asks for missing values before offering confirmation. It never borrows today's proficiency. Rations are credited once to the day's forage, not directly to stock.
3. A changed carry follows the ledger to the first reset or DM ruling. For example, if Morning changes by −1 and Midday reset +3 Risk to zero, the reset changes from −3 to −2; a +1 adjustment **after** that reset still leaves +1. Even a reset at zero is recorded. The preview marks affected rolls for **review**, including Camp. The original d12, result, watch and encounter stand. `riskReview` shows what the corrected Risk would imply, not a replacement roll. Old saves without `riskContext` never borrow today's ranges or assume the timing of a removed adjustment.
4. **Incomplete history** (including a v1 save made during an old in-place edit) keeps the available evidence and locks ungradable checks. If the carry is uncertain, enter the cumulative Risk to carry forward. This creates a labelled `ruling` entry, not an invented party or check. Explicitly resolving a flagged encounter sets Risk to zero.
5. Enter a reason and **Confirm correction**. The reason goes in today's log. One Undo restores the entire prior journey, including later ledger rows and forage, without rolling back the roster.

Engine API: `const draft = engine.reopen(i)`; `draft.preview({jobs, stealth, stealthOn, removeManual, adjustment, resolve, forage, carry})` builds an isolated, storage-free candidate from the original step. All edits are optional. Jobs use `{pid, k}` (original action index); supplied d4 results use `{pid, slotIdx, die, bonus}` on the proposed jobs. A preview returns `error`, `required` inputs, or `{before, after, steps, confirm}`. Only the latest proposal can commit via `await preview.confirm(reason)`. `draft.cancel()` invalidates it. A live edit, Undo, reload, intervening roster refresh after preview, lost editing grant or differing saved journey blocks a stale confirmation. Confirmation waits for pending saves and checks the result of its own save. An `unsaved` correction stays with the local draft rather than being announced as saved.

Corrections use the original skill and tier, not today's proficiency. If a correction introduces a helper with no recorded tier, supply their historical `helpers: [{pid, slotIdx, skill, tier}]` on the proposed jobs before previewing forage. A closed step from the first helper release has no recorded grading context: keep its original dice, Risk checkpoint and forage, and use the incomplete-history ruling rather than guessing the modifiers.

## The Day Flow

`nextStep()` (UI) / `nextAction()` (engine) derive one "what should the DM do now" step from state; `doNext()` performs it. The Next button shows its label; an open Intense encounter also offers an `alt` step ("Leave it flagged · …" / "Step past · …").

1. **Dawn** — if you left encounters unfinished yesterday, **View yesterday** opens [Timeline](#timeline) at that day. Plan today's pace, weather (roll from the area table or pick), rest stops, supplies, party status (HP, exhaustion, conditions from the roster) and route. Next → **Start the day**.
2. **Travel segments** (Morning → Midday → Afternoon by default). Each has beats:
   - **Plan** — put heroes on jobs: drag a token onto a station, or pick a token and then a job (or press its number <kbd>1</kbd>–<kbd>9</kbd>). Next on an empty plan only *selects* the first idle hero. **Now assigning** names the selected hero and action above the jobs. Placing one selects the next idle hero; tapping that automatic choice keeps it selected. **Cancel** or <kbd>Esc</kbd> clears the selection. On phones the list includes jobs already in play, so another hero can join without scrolling past the assigned jobs. The 💬 button adds banter.
   - For a repeat plan, **Copy jobs, not rolls** (<kbd>C</kbd>) copies the previous matching step's jobs and skills. **Roll all remaining** handles outstanding checks; each travel segment still has its own Risk roll.
   - **Rolls** — the spotlight walks every pending roll.
   - **Party stealth** — optional, slow pace only (see [Risk](#risk)).
   - **Risk roll** — `d12 + Risk`, classified by the area's ranges.
   - **Move on** — [records the completed step](#completed-travel-and-rest-steps), adds any forage, and opens the next step.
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
- reset entries and explicit rulings for uncertain carry.

**Risk roll:** `d12 + Risk` (typed or rolled). Default ranges, editable per area in Setup:

| Range | Total | Meaning |
|---|---|---|
| Quiet | ≤ 0 | Nothing notable happens |
| Mild | 1–4 | A minor event — flavour, a sign, a small obstacle |
| Moderate | 5–10 | A complication — a hazard or tense meeting |
| Intense | 11+ | An encounter |

**Intense = encounter.** Run it, then mark it resolved: Risk resets to 0 through a visible ledger entry "Encounter resolved — Risk reset" (`kind: "reset"`). An Intense result **never blocks** the day: the DM can step past it, and it stays flagged on the Day's-end summary and in the timeline as `unresolved`.

**Party stealth** (travel segments at slow pace only): everyone rolls Stealth against the area's base DC with any applicable weather modifiers; the group result counts once everyone has rolled — all pass −2, at least half −1, under half ±0, all fail +2.

While the step is open, only the current party counts. If a hero leaves, their roll stays on the step and counts again if they return before it ends. A new arrival needs their own roll. Closing fixes the group for **Reopen**, separately from any jobs or rolls retained for absent heroes. If an older saved tally contradicts that group, the original result stands and only the Stealth fields are locked.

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

- **For one step** — **＋ Extra action** on the board head opens a popover with a −/+ per hero (0–3 extra, `seg.extra[pid]`). The new token joins the idle heroes, already selected, so the next click on a job places it. The count on the button is the number of extra actions granted at this step. Step extras reset on a new day. **Copy jobs** copies step extras and the jobs that still fit the current heroes, never their rolls or forage.
- **For the whole journey** — Setup → **Extra actions**: `+ road` (travel segments) and `+ camp` (camp **and** rest stops), 0–3 each (`extraActions[pid]`). They apply to every step of that kind, every day, until changed.
- **Capacity** at a step = `journeyActions` + the standing extra for that kind + the step extra (`actionsAt(i, pid)`). **Building the fire uses the builder's camp action**, so their job capacity at camp is one less (`jobCapacity`); an extra camp action gives the fire-builder a camp job too. Guarding is not a job and costs nothing.
- **Lowering** a number drops the hero's last jobs that no longer fit — on the current step for the popover, on every step that hasn't rolled Risk yet for Setup. Finished steps keep their record. Each change is one undo step; a −/+ that changes nothing is not.
- Each token rolls on its own; Risk counts each job once, as usual — two jobs can move Risk twice (e.g. Scout −1 and a Forage crit fail +1).
- Tokens read "Hero 1 · 2nd action" to screen readers, and a small number marks which of a hero's tokens is which.

## Timeline

At Dawn a reminder counts encounters **left unfinished yesterday**, listing the recorded segment or Camp and the watch if known. It describes the end of that day, not whether the encounter is still open now. **View yesterday** focuses the archived day's heading. Close the drawer or press <kbd>Esc</kbd> to return to the reminder. Reviewing it changes neither Risk nor Undo.

Only this journey's archive for `day - 1` counts. If the day or its `unresolved` list is missing or empty, no reminder appears. An Intense roll alone is not evidence of unfinished business. Starting travel hides the reminder; earlier days remain available in Timeline.

Each **Start Day** archives the day, date, note, segments, camp roll and entries, jobs, fire, end Risk, forage, supply use, encounters and unresolved flags. Completed segments keep their history, slot and Stealth inputs, roll and resolution flag alongside the existing pace, weather, range and total. `jobs` / `campJobs` remain `[{who, act, result}]` with hero **names**; `fire` is a past-tense line ("Bo built the fire — lit"). The Timeline drawer lists the days newest first, each with a folded **Who did what**. `timelineMarkdown()` includes end Risk, rations found and one `  - Bo: Navigate (Pass), Scout · Lyra: Forage` line under each step. Days recorded before jobs were kept simply have none.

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
PW_PORT=5123 npx playwright test test/e2e/specs/journey*.spec.ts test/e2e/specs/partytracker-journey.spec.ts

# Styles
npx sass --style=compressed scss/journeytracker.scss css/journeytracker.css
```

Automation tip: on an empty plan, Next only **selects** the first idle hero ("Pick the first idle hero"). Click the hero's token, then a job station (`add-<activityId>`), before pressing Next again. At narrow widths open `itinerary-btn` before targeting a Dawn rest stop or a completed rail step.
