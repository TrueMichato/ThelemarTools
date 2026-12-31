# Party Integration & Migration

How the Journey Tracker gets its heroes (the Party Tracker roster, or a manual party), and how journeys from the retired DM Screen panel get onto the page.

Source of truth: `js/journeytracker/journeytracker-party.js` (party adapter), `js/journeytracker/journeytracker-migrate.js` (converter), the import flow in `js/journeytracker.js` (`pImportDmScreen`), and `js/dmscreen/dmscreen-journeytracker-signpost.js`.

## The Party Roster Contract

The Party Tracker page (`partytracker.html`) **writes** a roster and the Journey Tracker **reads** it. The two pages share nothing else. The Encounter Workspace is another reader of the same roster. The full contract, including the writer's rules and every reader, is in [Roster & store](../partytracker/05-roster-and-store.md). A [site restore](../partytracker/05-roster-and-store.md#restoring-a-site-backup) that removes a tracked party sends the same clear as a saved empty party; it never imports a roster from the file.

| | |
|---|---|
| Storage | Raw `localStorage` key **`partyRoster.v1`** — JSON, synchronous (not `StorageUtil`) |
| Envelope | `{v: 1, updatedAt, settings: {enableTgtt, exhaustionRules}, characters: […]}` — anything that isn't `v: 1` with a `characters` array is ignored |
| Live updates | `BroadcastChannel("party-roster")` messages `{type: "roster", envelope}`; the window `storage` event on that key is the fallback (it also catches the key being removed) |

All roster-field access lives in `journeytracker-party.js`. The engine and the views only ever see the engine's player shape.

The page does not implement this transport itself. It reads the roster through the Party Tracker's own reader, `PartyRosterStore` (`js/partytracker/partytracker-roster.js`): `get()` for the current envelope and `subscribe()` for live changes. `journeytracker-party.js` imports it (and re-exports its `ROSTER_KEY` / `ROSTER_CHANNEL`), so both pages share one transport and one set of constants. The adapter still runs every envelope it receives through its own `parseEnvelope`, so a bad value is "no roster" here too. The Party Tracker's tests parse every published envelope with this file's `parseEnvelope` and `mapRoster`.

`createPartyAdapter` takes a `rosterStore` option (default `PartyRosterStore`). Tests pass a fake (`{get, subscribe}`) or `createPartyRosterStore({localStorage, BroadcastChannel, win})` with injected globals.

### Fields the Journey Tracker reads

| Roster field | Becomes | Used for |
|---|---|---|
| `id`, `name` (required — characters without them are skipped) | `id`, `name`, `short`, `initials` | Tokens, labels |
| `isPresent` | Adapter eligibility + absent IDs | Only `false` excludes future participation; old rosters default present |
| `classes[{name, source, level}]` | `classes` | Level → proficiency bonus |
| `abilities` | `abilities` | Skill bonuses when no explicit bonus is given |
| `profBonus` | `profBonus` | Critical-forage rations, tool bonuses |
| `skillProficiencies{key: 0\|1\|2}` | `skillProficiencies` | Skill bonuses; "already proficient?" for tool bonuses; a helper's +2/+4/+6 (−6/−4/−2) tier ([02](./02-journey-activities.md#primary-and-helpers)) |
| `skillBonuses{key: total}` | `overrides.skillBonuses` | Read first — wins over computed bonuses |
| `passives.perception` | `passivePerception` | Display |
| `toolProficiencies[]` | `toolProficiencies` | Tool bonuses ([02](./02-journey-activities.md#tool-bonuses)) |
| `journeyActions` (1–4) | `journeyActions` (default 1) | Tokens per step (before the journey's own extra actions, which live in the journey, not the roster) |
| `hp{current, max, temp}`, `exhaustion`, `conditions[{name}]` | `status`, `checkStatus` | Read-only status at Dawn and live Survival/Stealth modifiers and eligibility |
| `settings.exhaustionRules` | `checkStatus.exhaustionRules` | The adapter exposes the resolved variant for [Why?](./02-journey-activities.md#why-this-roll) (default `thelemar`); do not subtract a second time from a called total |
| `importStatus` | `importStatus` | Flags estimated bonuses. Older rosters without this field are `unknown`, not verified. |

**Not read:** `abilityMods`, `speed`, `currentWeight`, `carryCapacity`, `ac`, `initiativeBonus`, `characterSheetId`. Skill keys are camelCase (`SKILL_TO_ABILITY`). The 7 TGTT skills (`might`, `harvesting`, `endurance`, `engineering`, `cooking`, `culture`, `linguistics`) are kept only while the roster says `settings.enableTgtt`; other unknown keys are dropped. A missing optional bonus stays absent — it is never read as zero.

### Live behaviour

**Live party** means read-only data from Party Tracker in this browser, not a live link to player sheets or every rule. Status affects Journey's Survival and Stealth checks; a called total is final. **Expedition stock** belongs to the journey. Foraging and daily use change that stock, never a player's inventory.

At **Dawn** Journey follows the shared roster unless you explicitly chose manual play. If Party Tracker clears the roster, Dawn falls back to the manual list. After **Start the day**, through Camp and the night's review, Journey checks before replacing the party:

| What changed | What the DM sees |
|---|---|
| Present / absent changes in the same roster | Active heroes update immediately, including **Live party · 0** when all are absent. Full roster IDs retain source continuity through reload. Unrolled assignments are suspended, not erased, and reconnect on return. Already rolled contributions and completed history stay. |
| At least one live member ID still matches | HP, conditions, bonuses, renames, arrivals and departures update automatically. A returning match reconnects a disconnected party. |
| The live party disappears, becomes empty or has no IDs in common | **Last known party** keeps the previous stats in this tab. **Keep current party** dismisses the offer. Select the party button to reconsider, or choose **Use live party** (when available) or **Use manual party**. |
| A roster arrives during manual play | The manual heroes stay on the board. **Keep manual party** keeps this journey manual across reloads and future Dawns until you select **Use live party**. |
| Opening a saved day without a matching party | **Journey paused** replaces the play controls and stops roll/advance shortcuts. Restore the original party in Party Tracker or choose a replacement. Switching journeys and exporting still work. A last-known live party is not saved, so leaving the journey can lead here. |

This is **ID overlap, not campaign identity**. Two groups sharing an ID count as continuous; identical names alone never match. A gradual turnover is automatic while each update overlaps the last. Reload compares with the last **saved** membership, so a turnover with no intervening journey edit may need confirmation. [Completed steps](./01-journey-tracker.md#completed-travel-and-rest-steps) keep their own participants, DCs, results, rolls and Risk entries, even after an explicit switch.

`createPartyAdapter({store, rosterStore, onChange})` reads the current published value on notifications, so the channel and storage event for one update do not apply it twice. `pStart(engine)` subscribes once. A replacement load stops the previous adapter, including after handoff. A cached page must revalidate control on return. `setEngine` checks the incoming journey's evidence rather than carrying over the previous board. `nameFor` remembers departed heroes for this session only.

`engine.setPlayers()` updates in-memory players and metadata **without saving or adding Undo**. A real journey edit or an explicit party decision persists the existing v1 `party` metadata plus `ids`, `preferManual` and `manualDefault` (distinguishes the generated list from edited heroes with the same IDs). No character documents or new durable storage keys. Older saves use available source and recorded participant, slot, guard or Stealth IDs from today's steps; insufficient evidence requires a choice. Decisions require [editing control](./01-journey-tracker.md#editing-in-more-than-one-tab), wait for pending journey writes, recheck the proposal and saved journey, and change the board only after a successful save. Undo does not undo a party choice.

Attendance does not edit stored slots or watch order. Unrolled jobs and fire-building by absent heroes no longer contribute or request rolls; called totals remain. An unattended watch window stays in the schedule as **Nobody on watch**, without rolling for the absentee or moving the recorded night event. Recorded guard rolls remain valid. Manual-party heroes are never excluded by a matching roster absentee.

`test/e2e/specs/partytracker-journey.spec.ts` covers ordinary live edits, handoff, restore and Dawn fallback. `test/e2e/specs/journeytracker-party-change.spec.ts` covers cross-tab replacement, disappearance, manual play, keeping or accepting, reload, switching and unchanged closed history. `partytracker-attendance.spec.ts` covers attendance, Undo, all-absent reload, return and untouched Journey/combat history.

> **Only the Party Tracker editor writes `partyRoster.v1`.** It shares a projection of the verified save, not the revisioned `PARTY_TRACKER_STORAGE` record. A genuinely empty saved party clears the roster; an all-absent party does not. If Party says **Saved here, not shared**, Journey may still show the previous party until **Retry sharing** succeeds. Party viewers follow the full save independently.

### Other readers

The Journey Tracker is not the only reader. The DM Screen panel, `DmScreenUtil.getPartyTrackerCharacters()` (the Initiative Tracker's import) and the **Encounter Workspace** read the same roster. The Encounter Workspace uses it in the Add dialog's Party member tab and for the difficulty badge's levels. See [Readers](../partytracker/05-roster-and-store.md#readers) and [the Encounter Workspace docs](../bestiary-encounter-workspace.md).

## The Manual Party

Select the party button → **Use manual party** even if a roster is available. Edit heroes in **Setup → Party**. The list is saved under `journeyTracker.v1.manualParty` (StorageUtil, shared by every journey); the choice to use it belongs to each journey.

While **Saving manual party** is visible, you can keep editing the draft. Writes run in order. The board uses the last successfully saved list, and switching the party source waits until the draft is saved. If a write fails, use **Retry save** in Setup or on the board before reloading. Different journeys share this list: if another journey has replaced it, export the draft instead of overwriting the new list. Display names for different heroes can be updated independently; two changes to the same name require review.

- Record shape: `{id, name, level, journeyActions, skillBonuses, skillTiers?}`. Level is clamped to 1–20 and sets the proficiency bonus; `journeyActions` to 1–4; only standard skill keys are kept. Passive Perception = 10 + the Perception bonus.
- `skillTiers{key: 0|1|2}` (Setup → Party → "Skill bonuses & proficiency", the —/Prof./Exp. select) is only the helper tier for Primary and helpers. It becomes `player.skillTiers` and never changes the typed bonus. A manual hero without a tier helps as "not proficient".
- First use: four placeholder heroes, **Hero 1–4** (ids `m1`–`m4`), level 1, one action each.
- New heroes get ids like `m-<time>-<seq>`.

**Display names:** in **Setup → Party**, enter the middle name, surname or nickname each hero goes by. Clear the field to restore the default. Names are shared across journeys on this browser, keyed by the selected source and hero ID: a manual hero and a live hero with the same ID can have different names. A pending replacement does not change whose name you edit. The board uses the last saved name until the write succeeds; if it fails, use **Retry save** before reloading. Finished steps keep the name recorded at closure. This does not rename the character in the Party Tracker or change their assignments.

## Migrating from the DM Screen Panel

The old Journey Tracker panel (`PANEL_TYP_JOURNEY_TRACKER`, type **23**) saved its journeys inside the DM Screen's board state. The page reads that save (`StorageUtil` key `VeCt.STORAGE_DMSCREEN`) and **never writes it**.

### When it happens

1. **Open the selected trip.** An editor sees **Review import** and **Not now** only if used panels are available and there is no earlier decision. The offer does not open a dialog, change the party or interrupt play. Ignoring it leaves it available on reload. Empty panels, viewers and browsers without editing support make no import decisions.
2. **Review the sources.** Whether there is one trip or several, choose by name, save slot, panel or tab, and day. Changing the selection updates the preview of changes to the shared manual party. **Not now** or cancelling review (including Escape) saves only the decision. Return at any time through the journey name → **Import from DM Screen…**.
3. **Confirm the copy.** The current trip stays open with its history and Undo. The exception is an unused first slot: when opening without a requested ID, with only `main` listed and no saved state, the first selection can fill that slot. A saved blank, an edited trip or another listed ID rules this out. The report identifies each source, conversion notes and anything unmapped. **Open imported journey** switches to that specific ID, even if two names match. The switcher also lists the copies.

`planImport` returns `none` or `picker`. `journeyTracker.v1.dmImport.offered` records a decision, not discovery. The `imported` map links each **source path** (for example `sls/1/ps/0/a/2` — slot, panel, tab) to its saved journey ID. A source whose copy is still listed is skipped. Older decisions remain valid.

No index lock is held during review. Confirmation takes the new IDs' editing grants and the short index lock, rechecks the current save, selected panels, party and import record, and preserves unrelated index entries and the latest selection. A changed source, stale party, competing import or failed save stops the operation. **Retry** checks again; failed writes use the [same verified rollback](./01-journey-tracker.md#storage) as other multi-key changes. A review in progress blocks handoff; a new editor checks for undecided offers after loading.

### What the converter does (`migrateJourney`)

`extractDmScreenJourneys` walks the board's slots, panels, tabs and exiled panels (and legacy saves without slots). For each journey, `migrateJourney` builds a fresh new-format state:

- **Players:** A selected live party is read, never edited. Otherwise `planManualImport` uses `adoptManualPlayers` to match heroes by ID, then by name, and add missing heroes in selection order. Existing manual heroes keep their stats. Only an unused first journey with no saved manual list can replace the example heroes; an import with no heroes never clears them.
- **Rolls:** called totals stay final. Manual heroes had no bonus, so their raw d20 is the total. A synced hero's raw d20 can use a matching live bonus on an open step; without a match it stays unmapped. Closed checks without a recorded bonus retain the die, not a guessed total, even if that hero is still in the roster.
- **Incomplete history:** earlier steps keep recorded identities (including departed job owners), rolls and Risk entries. A saved Risk modifier at the roll is a checkpoint, not another change. Unknown DCs, party size and outcomes stay unknown. [Correcting a finished step](./01-journey-tracker.md#correcting-a-finished-step) may require an explicit ruling on the Risk to carry forward.
- **Day, phase, segments, camp:** the current day carries over in the same phase. Segments beyond the area's count are not imported. Open steps drop assignments for heroes missing from the saved party. Two fire builders → the first is kept. The night's event goes on the first watch (the old tracker didn't record which).
- **Weather:** built-in weather maps directly; custom weather keeps its DC adjustment (clamped to ±10) and suggested Risk (`rmMod`, clamped to ±5). The suggestion is separate from [automatic travel, fire and hydration triggers](./01-journey-tracker.md#weather). Planned per-segment weather is kept. Weather-table rows that point at missing custom types are dropped.
- **Supplies:** old daily burns become per-person or flat amounts.
- **Timeline:** past days come over with what was used (gains on past days are not shown).
- **Risk:** `reconcileImportedRisk` adds **"Risk carried over from the DM Screen"** (id `import-dmscreen`) for any remaining difference between the recorded day total and the reconstructed ledger.

## The DM Screen Signpost

`js/dmscreen/dmscreen-journeytracker-signpost.js` (`JourneyTrackerSignpost`) replaces the old panel. It is registered as `PanelContentManager_JourneyTracker` (type 23) so saved boards still load, but it is no longer in the DM Screen's add-panel menu. It shows "The Journey Tracker has moved to its own page" and links to `journeytracker.html`. Its `getState()` returns the loaded state unchanged, so the old journey stays importable. The page is also linked from the site navigation (DM category).
