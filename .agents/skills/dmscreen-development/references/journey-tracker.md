# Journey Tracker Reference

Compressed agent reference for the **standalone Journey Tracker page** (`journeytracker.html`). It is **not** a DM Screen panel any more: the old panel (`PANEL_TYP_JOURNEY_TRACKER` = 23) only renders a signpost card (`js/dmscreen/dmscreen-journeytracker-signpost.js`) and keeps its saved state untouched for import.

Narrative docs (source of truth for humans): `docs/journeytracker/README.md`, `01-journey-tracker.md` (page & engine), `02-journey-activities.md` (every job), `03-party-integration.md` (roster, manual party, migration). Rules for edits: `.github/instructions/journeytracker.instructions.md`. **If this file and the code disagree, the code wins.**

## Module Map

| File | Role |
|---|---|
| `journeytracker.html` | Page shell: `#jt-root` (hidden until the palette is applied) → `#jt-app` |
| `js/journeytracker.js` | Entry: StorageUtil wiring, journey index/switcher, export/import JSON, DM Screen import (offered once + on demand), party adapter, boot on `load` |
| `js/journeytracker/journeytracker-store.js` | Verified v1 record saves, index and shared preference writes under `js/shared/record-control.js` grants |
| `js/journeytracker/journeytracker-engine.js` | `JourneyEngine` — pure state machine: `createJourneyState()`, `normaliseState()`, `_do(label, fn)` undo steps (60 kept), `batch()`, `nextAction()`, Risk ledger (`rmNow`, `rmThrough`), supplies, timeline, `timelineMarkdown()`. Storage, rng, dice, clock injected |
| `js/journeytracker/journeytracker-rules.js` | Data + pure helpers: `JOURNEY_ACTIVITIES`, `CAMP_ACTIVITIES`, weather presets/tables, pace, tracking, `computeEffectiveDc`, `computeActivityBonus`, `evaluateGroupCheck`, `classifyRiskRange`. **No imports, no site globals** |
| `js/journeytracker/journeytracker-party.js` | `createPartyAdapter` — the only reader of `partyRoster.v1`, via `PartyRosterStore` (injectable `rosterStore`); `mapRoster`, manual party (`defaultManualParty`: Hero 1–4) |
| `js/journeytracker/journeytracker-migrate.js` | Pure DM Screen converter: `extractDmScreenJourneys`, `migrateJourney`, `planImport`, `reconcileImportedRisk`, `adoptManualPlayers` |
| `js/journeytracker/journeytracker-ui-core.js` | `ui` state, every action, `doNext`, `schedule()`, `themeModel`, `HELP_SEEN_KEY`, `PARTY_TRACKER_HREF` |
| `js/journeytracker/journeytracker-ui-correction.js` | Reopen a finished step, preview consequences, confirm or discard |
| `js/journeytracker/journeytracker-ui-dom.js` | `h(tag, attrs, ...kids)` — the only DOM builder |
| `js/journeytracker/journeytracker-ui-{render,board,spot,risk,dawn,dayend,setup,look,copy,import}.js` | Views: chrome/drawers/popovers, board & stations, spotlight rolls, Risk column, Dawn plan, Day's end, Setup drawer, Look popover, UI copy, import picker |
| `js/shared/page-themes.js` + `scss/includes/_page-themes.scss` | 7 shared palettes (default, thelemar, parchment, forest, arcane, forge, contrast) |
| `scss/journeytracker.scss` + `scss/includes/journeytracker-*.scss` | Styles → `css/journeytracker.css` |

## Storage

`#jt-root[data-jt-role]` and `#jt-status` report per-journey control. A viewer follows saved changes and can inspect/export or ask the editor to approve a handoff. Use the load's editing token for new actions, the owner signal to drain accepted writes. `?journey=<id>` pins a tab; never derive active ownership from `index.current`. Acquire inactive record grants before the short index lock. Hand off only after `pFlush()` and a fresh load. No locks or durable storage means no writes or migration. A site restore excludes editors.

`journeytracker.js` requests a `beforeunload` warning for pending writes, failed drafts and unfinished input. A rendered choice is not a save acknowledgement; check the persisted value before testing a reload.

**DM Screen:** `pDiscoverImports` is editor-only and read-only, including after handoff. `planImport` skips unused panels; one or many require review. **Not now** / cancel writes only `dmImport.offered`. Check selected source paths, party, record, grants and current save again on confirmation. Never write the DM Screen. Preserve existing manual heroes, Undo and selection; link each accepted copy by ID and source in the report. Reuse only the sole unsaved `main` slot without a requested ID, never a saved blank. New and JSON import still open their new ID.

| Key | Backend | Contents |
|---|---|---|
| `journeyTracker.v1` | StorageUtil | Main journey state (`v: 1`) |
| `journeyTracker.v1.<id>` | StorageUtil | Other journeys |
| `journeyTracker.v1.index` | StorageUtil | `{ids: [{id, name}], current}` |
| `journeyTracker.v1.dmImport` | StorageUtil | `{offered, imported: {[sourcePath]: journeyId}}` |
| `journeyTracker.v1.manualParty` | StorageUtil | Manual party records |
| `journeyTracker.v1.displayNames` | StorageUtil | Preferred names by selected source and hero ID; retry failed writes before reload |
| `partyRoster.v1` | localStorage (read only) | `{v:1, updatedAt, settings, characters}` |
| `jt-theme`, `jt-help-seen` | localStorage | Palette id; first-visit hint seen. Full help opens on demand with `?`. |

New state fields: default in `createJourneyState()` **and** repair in `normaliseState()`; do not bump `STATE_VERSION` (1) without a migration.

## Day Flow (one Next button — N; Undo Z)

```
Dawn (pace, weather, rest stops, supplies, route)
  → Morning → [rest stop]* → Midday → [rest stop]* → Afternoon      (each: plan → rolls → [stealth] → Risk roll → move on)
  → Camp (fire-builder, camp jobs, guards) → fire roll → job rolls → Night Risk roll → watches
  → Day's end (summary, supply depletion, next weather, note) → Start Day N+1 (timeline entry) → Dawn
```

- **Next on an empty plan only selects the first idle hero's token** ("Pick the first idle hero"). Assign a job by clicking the token, then the station `data-fk="add-<activityId>"` (or number keys 1–9). `C` copies the previous segment's jobs (no rolls).
- **Extra actions**: tokens per step = `journeyActions` + standing extra (`extraActions[pid].journey|camp`, Setup, 0–3, `camp` also covers rest stops) + step extra (`seg.extra[pid]`, board "＋ Extra action" popover `extra-btn` / `xa-plus-<pid>`, 0–3, reset each day). `actionsAt()` / `jobCapacity()` (fire-builder −1 at camp). `grantAction` / `setStandingExtra` return `true`, or `null` for a no-op (not an undo step); lowering trims jobs on steps with no Risk roll yet. Tokens `tok-<pid>-<k>`. Day's end "Who did what", timeline `jobs`/`campJobs`/`fire`, Markdown job lines.
- **Rest stops**: camp jobs + Campfire + lookout as ordinary jobs; **no Risk roll** (Risk carries into the next roll); lit fire +1; lookout crit fail adds 0; every 3 rest stops drop the last upcoming travel segment.
- **Night**: 10 pm–6 am split between guards; if the Night roll isn't Quiet, shift die `1d(max(1, guards))` picks the watch. Guard Perception decides **surprise only** (crit = advantage on initiative, pass = not surprised, fail = surprised, crit fail = asleep/free round; no guards = surprised). Shared watch: `camp.guards` = one leader per watch, extra guards in `camp.watchMates[leader]` (no extra slot, same shift die); all roll, `watchOutcome(leader)` = group check (all pass crit, all fail crit fail, ≥ half success). Guards never take helpers.

## Risk

- Risk = sum of visible ledger entries (job outcomes, `rmAlways`, stealth group, campfire, DM adjustments, resets). Resets to 0 each new day.
- **Risk roll = d12 + Risk**. Default ranges: Quiet ≤0 · Mild 1–4 · Moderate 5–10 · Intense 11+ (editable per area).
- **Intense = encounter**: resolve → ledger entry "Encounter resolved — Risk reset" (`kind: "reset"`), or step past → stays flagged `unresolved` (Day's end + timeline).
- **View yesterday**: Dawn reads only this journey's `timeline` day `s.day - 1`, never the last available day or an Intense roll. `archivedEncounterLocations(day)` formats `unresolved` for Dawn, Timeline and Markdown (zero-based `watch` displayed from 1). No save or Undo.
- **Weather Risk**: explicit travel, fire-failure and hydration triggers appear as derived ledger entries. The legacy/custom `rmMod` remains advisory. Camp records whether the party drank before Night Risk if the day included Extreme Heat.
- **Primary & helpers** (every rolled job incl. camp Campfire, Hide Tracks/Camp; not party Stealth or Guard): first hero placed (or `slot.lead`) is Primary; others help with any allowed skill vs DC − 5 (`seg.assistDc[actId]` DM override). Helper meets DC → +2/+4/+6 by tier (none/prof/exp; `assistTier`: manual `skillTiers` then `skillProficiencies`, never tools); nat 1 → −6/−4/−2 even if met; miss 0. Sum onto the Primary, resolve once (`resolveAssistedCheck`, Primary's die decides crits); pending until all rolled. Risk/forage/tracking/fire come from the one result; Scout crit still −1 per hero, `rmAlways` per hero. Steps that had rolls before the feature keep old group checks (`seg.assist === false`): all pass = crit success, ≥ ceil(n/2) = success, fewer = fail, all fail = crit fail. Party stealth (slow pace only, base DC): −2 / −1 / 0 / +2, unchanged.

## History and corrections

- `slot.assistRoll` records only the chosen skill and tier. Read frozen modifiers from `history.checks[pid][k].helper` and the Primary's combined total from `assisted`. Corrections that add helpers require their original skill and tier; published steps without historical context keep their checkpoint and never consult live proficiencies.
- Closing a travel/rest step freezes `cond` and `history` (ordered participants, actions, DCs, weather, check results, Stealth tally, ledger deltas and forage). Use `participantsAt(i)`, `stealthGroup(i)` and `segmentEntries(i)`; `risk.rm` is cumulative at roll time, **not** another delta. Keep the recorded roll, slots and dice.
- Older v1/type-23 steps without context: `restoreLegacyHistory` preserves recorded evidence, reconciles known Risk and marks `history.uncertain` (**Incomplete history**). Never regrade closed raw dice with today's party. Migration only reads the old board.
- Today's closed step: `draft = engine.reopen(i)` → `preview = draft.preview(edits)` (detached, no rolls, saves or live Undo). Resolve `error`/`required` first. Call `await preview.confirm(reason)` on the latest valid preview to commit once, as one Undo. `draft.cancel()`, intervening edits, a roster refresh after preview or a changed save invalidate confirmation. This is not a Journey tab lock.
- `riskContext` records ranges and manual adjustment IDs at roll time. `riskReview` compares corrected carry against the original roll; it never replaces the result, watch or encounter. The first `reset` or explicit DM `ruling` absorbs the difference; later adjustments stand. Ask for a cumulative ruling when carry is unknown.

## Jobs (Risk deltas: crit / success / fail / crit fail / always)

Journey: Navigate 0/0/0/0 (Fast +2 DC, Slow −2) · Scout −1 each/−1/0/+1 · Map 0 (no fast/blizzard) · Forage 0/0/0/+1 (1d4 rations; crit 1d4+PB; no fast/blizzard) · Hide Tracks −2/−1/0/+1 (+2 DC per scout/forager/entertainer) · Entertain 0/0/0/+2, **+1 each always** · Track (terrain DC 10/15/20/25, degrees +0/+5/+10/+15; normal = disadv, fast = impossible; never Risk) · Custom… (no roll).

Camp: Campfire *(setup)* crit fail +2 & no fire, lit +1 · Forage +1 crit fail, **+1 each always** · Cook (no roll; needs a lit fire unless `cookNoFire`) · Pray 0 · Tend 0 · Entertain as journey · Scout as journey (crit → guards advantage) · Research 0 · Hide Camp −2/−1/0/+1 (+2 DC with campfire) · Guard *(setup)* never Risk.

Full tables, DCs and tool keywords: `docs/journeytracker/02-journey-activities.md`.

## Weather & Supplies

- 12 built-in types + custom (`custom-<uid>`) with optional rules templates. Snow lowers travel speed only, Blizzard forces Slow and Storm caps Fast. Use `weatherAt(i)` for frozen rules, not the current table. Pre-template histories keep their old DC modifiers and recorded Stealth DC.
- Supplies (Rations, Water, Torches): with `autoDeplete`, Day's end subtracts `perPerson × party size` (Water ×2 after Extreme Heat, none if the party did not drink) or `flat` (Torches 2); foraged rations are added; never below 0.

## Party

- Attendance: only roster `isPresent: false` excludes active players. Keep full roster IDs in journey `party.ids`, so all-absent stays live through reload instead of invoking manual fallback. Suspend unrolled jobs/fire/guards without deleting assignments; keep rolled contributions and completed history. Uncovered watch windows stay scheduled as unwatched. Return reconnects slots. Manual heroes never inherit roster absence.
- Roster read only in `journeytracker-party.js`, through the Party Tracker's `PartyRosterStore` (`get()` + `subscribe()`; transport: localStorage `partyRoster.v1` + `BroadcastChannel("party-roster")` `{type:"roster", envelope}`, `storage` event fallback). Envelopes are re-validated with `parseEnvelope`. `createPartyAdapter({store, rosterStore, onChange})`; replace the adapter on a fresh load and `stop()` the old subscription. `settings.enableTgtt` unlocks TGTT skills.
- Only the Party editor shares a verified save. A saved empty party or verified deletion of a tracked party by Load State clears the roster. At Dawn a missing roster falls back to manual heroes. Later, a source switch or disjoint membership requires a choice. Keep the last party in memory or pause if unavailable. Match by ID, not name.
- `setPlayers()` notifies **without saving or taking Undo**. A journey edit or explicit decision persists `party.ids`, `preferManual` and `manualDefault`, not player documents. See `docs/journeytracker/03-party-integration.md`.
- **Live checks:** `checkStatus` for Survival and Stealth uses HP, exhaustion, conditions and `settings.exhaustionRules` (default `thelemar`). `importStatus` flags estimates (absent → `unknown`). Typed totals are final. Down/dead and TGTT critical adjustments stay manual; the crit switch is not published. Optional `stealth.auto[pid]` keeps faces/bonus alongside `d20s` until a typed correction.
- **Why?** on Spotlight and finished results: `explainCall` projects the preview or saved roll into `explainSkillCheck`. `checkPop` shows the current or recorded DC separately; use recorded `helper` and `assisted` facts after closure, never live player values.
- The Party Tracker link is `PARTY_TRACKER_HREF` = `partytracker.html`. Cross-tab E2E: `test/e2e/specs/partytracker-journey.spec.ts`.

## UI Conventions

- Below 900px, open `itinerary-btn` for the full rail and rest stops. Dawn uses `dw-pace-*` and `dw-wx`. Show Example party and `dawn-setup` beside Start only for the selected manual source with `manualDefault`, not based on names or count. Preserve the single sticky Next action and the current assignment label.
- `h()` hyperscript only (no `ee`, no `innerHTML` for user text). Unique `data-fk` on every focusable control; focus restored by key after each render (`ui.focusNext` to move it). Re-render via `schedule()` (microtask-batched).
- Site root font-size is 10px → `--jt-f-*` px type scale. `data-jt-theme` on `#jt-root` (`themeModel` bound to `{storageKey: "jt-theme", datasetKey: "jtTheme"}`); day/night follows `.ve-night-mode` on `<html>`. Cinzel only for title, hero names, big numerals.
- Rebuild CSS: `npx sass --style=compressed scss/journeytracker.scss css/journeytracker.css`.

## Tests

```bash
npm run test:unit -- test/jest/JourneyTrackerEngine.test.js test/jest/JourneyTrackerRules.test.js \
  test/jest/JourneyTrackerParty.test.js test/jest/JourneyTrackerMigrate.test.js   # plain `npx jest` fails
PW_PORT=<fresh> npx playwright test test/e2e/specs/journey-tracker.spec.ts test/e2e/specs/journeytracker-dm-import.spec.ts test/e2e/specs/partytracker-journey.spec.ts --project=chromium --workers=1
```

Common failures: see `.agents/skills/troubleshooting/references/common-errors.md` (Journey Tracker entries).
