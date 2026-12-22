# Party Integration & Migration

How the Journey Tracker gets its heroes (the Party Tracker roster, or a manual party), and how journeys from the retired DM Screen panel get onto the page.

Source of truth: `js/journeytracker/journeytracker-party.js` (party adapter), `js/journeytracker/journeytracker-migrate.js` (converter), the import flow in `js/journeytracker.js` (`pImportDmScreen`), and `js/dmscreen/dmscreen-journeytracker-signpost.js`.

## The Party Roster Contract

The Party Tracker **writes** a roster and the Journey Tracker **reads** it. The two pages share nothing else.

| | |
|---|---|
| Storage | Raw `localStorage` key **`partyRoster.v1`** — JSON, synchronous (not `StorageUtil`) |
| Envelope | `{v: 1, updatedAt, settings: {enableTgtt, exhaustionRules}, characters: […]}` — anything that isn't `v: 1` with a `characters` array is ignored |
| Live updates | `BroadcastChannel("party-roster")` messages `{type: "roster", envelope}`; the window `storage` event on that key is the fallback (it also catches the key being removed) |

All roster-field access lives in `journeytracker-party.js`; the engine and views only ever see the engine's player shape. The reader is two small functions (`readRosterRaw`, `subscribeRoster`) so they can be swapped for `PartyRosterStore.get()/.subscribe()` (`js/partytracker/partytracker-roster.js`). That module now exists and implements exactly this transport, along with the writer side (`publish`, `toRosterCharacter`); see [Party Tracker: Standalone Store, Roster and Migration](../dmscreen/01-party-tracker.md#standalone-store-roster-and-migration). Its tests parse every published envelope with this file's `parseEnvelope`/`mapRoster`.

### Fields the Journey Tracker reads

| Roster field | Becomes | Used for |
|---|---|---|
| `id`, `name` (required — characters without them are skipped) | `id`, `name`, `short`, `initials` | Tokens, labels |
| `classes[{name, source, level}]` | `classes` | Level → proficiency bonus |
| `abilities` | `abilities` | Skill bonuses when no explicit bonus is given |
| `profBonus` | `profBonus` | Critical-forage rations, tool bonuses |
| `skillProficiencies{key: 0\|1\|2}` | `skillProficiencies` | Skill bonuses; "already proficient?" for tool bonuses |
| `skillBonuses{key: total}` | `overrides.skillBonuses` | Read first — wins over computed bonuses |
| `passives.perception` | `passivePerception` | Display |
| `toolProficiencies[]` | `toolProficiencies` | Tool bonuses ([02](./02-journey-activities.md#tool-bonuses)) |
| `journeyActions` (1–4) | `journeyActions` (default 1) | Tokens per step |
| `hp{current, max, temp}`, `exhaustion`, `conditions[{name}]` | `status` | Read-only party status at Dawn |

**Not read:** `abilityMods`, `speed`, `currentWeight`, `carryCapacity`, `ac`, `initiativeBonus`, `characterSheetId`, `settings.exhaustionRules`. Skill keys are camelCase (`SKILL_TO_ABILITY`). The 7 TGTT skills (`might`, `harvesting`, `endurance`, `engineering`, `cooking`, `culture`, `linguistics`) are kept only while the roster says `settings.enableTgtt`; other unknown keys are dropped. A missing optional field stays absent — it is never read as zero.

### Live behaviour

- `createPartyAdapter({store, …})` loads the roster (or the manual party), subscribes, and calls `engine.setPlayers(players, {source: "roster" | "manual", notice})`. Players are never saved in the journey and are never part of undo.
- Switching journeys gives the new journey the same party (`setEngine`).
- The header's sync button shows the source. Notices: "Linked to the Party Tracker" when a roster appears; "Kira joined · Bram left the party · 2 heroes updated" for changes; "The Party Tracker's party is gone — using the manual party" when it disappears.
- The adapter remembers every hero's name for the session (`nameFor`) so a hero who left still has a name on past results.
- The "Party Tracker" link uses `PARTY_TRACKER_HREF` in `journeytracker-ui-core.js` — currently `dmscreen.html`, until a standalone Party Tracker page exists.

> **Only the standalone Party Tracker page writes `partyRoster.v1`.** `partytracker.html` creates `PartyTrackerStore` (`js/partytracker/partytracker-store.js`), which publishes the roster whenever it has a party. The DM Screen Party Tracker panel only fires its own `partyTrackerUpdate` board event, which nothing consumes. Until the DM opens that page with a party, the Journey Tracker runs on the manual party.

## The Manual Party

Used whenever there is no roster. Edited in **Setup → Party** and saved under `journeyTracker.v1.manualParty` (StorageUtil, shared by every journey).

- Record shape: `{id, name, level, journeyActions, skillBonuses}`. Level is clamped to 1–20 and sets the proficiency bonus; `journeyActions` to 1–4; only standard skill keys are kept. Passive Perception = 10 + the Perception bonus.
- First use: four placeholder heroes, **Hero 1–4** (ids `m1`–`m4`), level 1, one action each.
- New heroes get ids like `m-<time>-<seq>`.

## Migrating from the DM Screen Panel

The old Journey Tracker panel (`PANEL_TYP_JOURNEY_TRACKER`, type **23**) saved its journeys inside the DM Screen's board state. The page reads that save (`StorageUtil` key `VeCt.STORAGE_DMSCREEN`) and **never writes it**.

### When it happens

- **Automatically, once:** on load, if `journeyTracker.v1.dmImport` doesn't say `offered`, the page looks for old journeys.
- **On demand:** Journeys popover → **Import from DM Screen…**.

`planImport` decides how:

| Mode | When | What happens |
|---|---|---|
| `none` | No used panels (or all already imported) | Nothing; on demand, a toast explains why |
| `silent` | Exactly one | Imported without asking |
| `picker` | Several | A dialog lets the DM pick; "Not now" still counts as offered |

- Panels that were never used are skipped, so an empty leftover panel never triggers an import.
- Already-imported panels are remembered by their **source path** in the board (for example `sls/1/ps/0/a/2` — slot, panel, tab) in `journeyTracker.v1.dmImport.imported`, so nothing is imported twice.
- If the current journey is still pristine, the first import replaces it instead of adding a new journey.
- If a roster is live, its heroes are passed to the converter (to turn raw d20s into totals).
- A report banner lists what came over, where from, notes, and anything that couldn't be mapped.

### What the converter does (`migrateJourney`)

`extractDmScreenJourneys` walks the board's slots, panels, tabs and exiled panels (and legacy saves without slots). For each journey, `migrateJourney` builds a fresh new-format state:

- **Players:** Party Tracker heroes and manual heroes are carried over; manual ones are matched into the new manual party by id, then by name (`adoptManualPlayers`), and the untouched default party is replaced.
- **Rolls:** "total" mode rolls are kept as totals. "Raw d20" rolls get the hero's bonus from a live roster; without one they're kept as the d20 only and listed as unmapped ("enter the total again").
- **Day, phase, segments, camp:** the current day carries over in the same phase. Segments beyond the area's count are not imported. Two fire builders → the first is kept. The night's event goes on the first watch (the old tracker didn't record which). Assignments for heroes who are no longer in the party are dropped.
- **Weather:** built-in weather maps directly; custom weather is kept with DC clamped to ±10 and Risk to ±5, with a note that Risk is now a suggestion only. Planned per-segment weather is kept. Weather-table rows that point at missing custom types are dropped.
- **Supplies:** old daily burns become per-person or flat amounts.
- **Timeline:** past days come over with what was used (gains on past days are not shown).
- **Risk:** `reconcileImportedRisk` adds one ledger entry, **"Risk carried over from the DM Screen"** (id `import-dmscreen`), for any part of the old Risk Modifier that today's rolls don't explain — so Risk reads the same as it did on the DM Screen.

## The DM Screen Signpost

`js/dmscreen/dmscreen-journeytracker-signpost.js` (`JourneyTrackerSignpost`) replaces the old panel. It is registered as `PanelContentManager_JourneyTracker` (type 23) so saved boards still load, but it is no longer in the DM Screen's add-panel menu. It shows "The Journey Tracker has moved to its own page", explains that the journey will be imported automatically and nothing has been deleted, and links to `journeytracker.html`. Its `getState()` returns the loaded state unchanged, so the old journey stays importable. The page is also linked from the site navigation (DM category).
