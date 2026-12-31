# Roster Contract & Store

← [Party Tracker docs](./README.md)

The party has **one writer**, `PartyTrackerStore`. The Party Tracker page creates the editor. Site-wide **Load State** also uses the store to clear a roster when it removes the saved party. Other tools read the party through the shared **`partyRoster.v1`** roster.

```
partytracker.html ── PartyTrackerStore ──(save)──► StorageUtil "PARTY_TRACKER_STORAGE"
                          │
                          └─(verified saves, 250 ms debounce)──► localStorage "partyRoster.v1"
                                                          + BroadcastChannel "party-roster"
                                                               │
       ┌───────────────────────────┬────────────────────┬──────┴─────────────────────┐
  DM Screen panel          DmScreenUtil.             Journey Tracker         Encounter Workspace
  (read-only view)   getPartyTrackerCharacters  (PartyRosterStore)       (Add dialog + difficulty badge)
```

## `partyRoster.v1` (`js/partytracker/partytracker-roster.js`)

### Transport

- **Key.** Raw `localStorage["partyRoster.v1"]`, as JSON (`ROSTER_KEY`). It is *not* `StorageUtil`, so reads stay synchronous and the `storage` event works.
- **Live updates.** Posted on `BroadcastChannel("party-roster")` (`ROSTER_CHANNEL`) as `{type: "roster", envelope}`. A clear posts `envelope: null`.
- **Fallback.** The window `storage` event on the key (or a `null` key, meaning storage was cleared) covers browsers without `BroadcastChannel`, and other tabs.

### Envelope

```js
{
	v: 1,
	updatedAt: 1735689600000,          // epoch ms
	settings: {enableTgtt: true, exhaustionRules: "thelemar"},   // "thelemar" | "2024" | "standard"
	characters: [RosterCharacter, …],
}
```

`parseEnvelope(raw)` accepts JSON text or an object. It returns `null` if the value is missing or invalid, if `v !== 1`, or if `characters` isn't an array.

### RosterCharacter

`toRosterCharacter(char, settings)` builds each character. Every field is always present, and every derived value comes from [`PartyTrackerEngine`](./06-engine.md), so the roster always agrees with the table.

| Field | Meaning |
|---|---|
| `id`, `name` | The Party Tracker id and name. The id is **stable** (see below). |
| `isPresent` | Attendance: only explicit `false` is absent. Missing fields in older rosters mean present. All saved identities remain in the envelope, even when everyone is absent. |
| `classes` | `[{name, source, level}]` |
| `abilities`, `abilityMods`, `profBonus` | Scores (default 10), modifiers, proficiency bonus |
| `skillProficiencies` | `0`/`1`/`2` per skill key |
| `skillBonuses`, `passives` | Final skill bonuses, and `10 + bonus` (plus passive bonuses), with the same keys |
| `toolProficiencies`, `journeyActions` | String list; 1–4 |
| `hp` | `{current, max, temp}` |
| `conditions` | `[{name, source}]` |
| `exhaustion` | Level |
| `speed` | `{walk, fly, swim, climb, burrow}`, **effective** (after exhaustion, conditions and 0 HP) |
| `currentWeight`, `carryCapacity` | lb |
| `ac`, `initiativeBonus` | `initiativeBonus` = `getInitiativeBonus`: Dex mod + `sheetBonuses.initiative` (from the Character Sheet import) + `bonuses.initiative` (0 when unset), the same number the page shows. The Party Tracker stores no initiative score of its own. |
| `characterSheetId` | The linked Character Sheet's id, or `null` |
| `importStatus` | `calculated` for detached sheet totals, `estimated` for the static fallback, `unknown` for manual characters and older saves. Treat a missing field in older rosters as `unknown`, not proof of calculation. |

**Skill keys.** The 18 core camelCase keys are always present. The 7 TGTT keys are added only while `settings.enableTgtt` is on.

**Compatibility.** Adding fields keeps `v: 1`. Renaming or removing a field bumps the version, and readers ignore unknown fields.

**Attendance eligibility.** `getPresentPartyMembers` / `isPartyMemberPresent` are the shared rule. An all-absent saved party publishes a nonempty envelope with `isPresent: false`, never a clear. This distinguishes temporary absence from a genuinely deleted party and prevents fallback heroes from reappearing. `getCharacters()` retains everyone; `getPresentCharacters()` supplies active calculations. `setAttendance(id, boolean)` respects editor ownership, uses the normal acknowledged save/share path and is undoable. The serializer stores `pr`, with old/new characters present by default; re-import preserves it.

### Id stability

Readers link to roster characters by id. The Encounter Workspace stores each party member's `characterId` as the roster character's `characterSheetId`, or `pt:<roster id>` when there is none. That id is how re-adding the party skips members already in the encounter, and how **Refresh HP & AC** finds them.

**Party Tracker character ids and `characterSheetId` must therefore stay stable.**

- The store never changes an id: `updateCharacter` keeps it, and a re-import updates in place.
- On load, the editor only re-ids a character that has a missing or duplicate id. It saves and verifies the repair before publishing it.

Anything that regenerates ids, or drops `characterSheetId`, breaks the link with existing encounters.

### API (`PartyRosterStore`, also `globalThis.PartyRosterStore`)

| Method | Side | Use |
|---|---|---|
| `get()` | Reader | The current envelope, or `null` |
| `subscribe(fn)` | Reader | `fn(envelope \| null)` on every change from another tab or another module (it does not fire on subscribe). Returns an unsubscribe function. |
| `readForWrite()` | Writer | `{envelope, isMissing}`; unlike `get()`, a blocked read throws rather than looking like a successful clear. |
| `publishEnvelope(env)` / `publish(chars, settings)` | Writer | Write, verify and broadcast. Throws on a non-v1 envelope, and returns `null` if storage fails. |
| `clear()` | Writer | Remove the key, verify removal and broadcast `null`. Returns `true` on success, `false` on failure. |
| `close()` | Writer | Close the writer's channel |
| `toRosterCharacter`, `buildEnvelope`, `toRosterSettings`, `parseEnvelope` | Pure | Projection helpers |

`createPartyRosterStore({localStorage, BroadcastChannel, win})` builds an instance with injected globals, for tests.

**Only `PartyTrackerStore` calls the writer methods.**

### Readers

| Reader | Reads |
|---|---|
| **DM Screen Party Tracker panel** (`js/dmscreen/partytracker/dmscreen-partytracker.js`) | A read-only table of the roster, with an "Open Party Tracker" link. It subscribes while open and unsubscribes in `onDestroy` (see [the panel doc](../dmscreen/01-party-tracker.md)). |
| **`DmScreenUtil.getPartyTrackerCharacters({board})`** (`js/dmscreen/dmscreen-util.js`) | Used by DM Screen panels such as the Initiative Tracker import. If a roster envelope exists, it returns present characters (even `[]`). Otherwise it falls back to present legacy panel characters. Already imported combat snapshots are not deleted. |
| **Encounter Workspace** (Phase 11, PR #427) | Two places, both live via `subscribe`: the **Party Tracker block** in the Add dialog's Party member tab, and the **difficulty badge**, which uses roster levels for members with no linked sheet. |
| **Journey Tracker** (`js/journeytracker/journeytracker-party.js`) | `createPartyAdapter` uses `PartyRosterStore.get()` and `subscribe()`, re-validates with `parseEnvelope` and unsubscribes on `pagehide`. At Dawn it can fall back to manual heroes. After Dawn a missing or entirely different party requires [a decision](../journeytracker/03-party-integration.md#live-behaviour); ordinary changes with overlapping IDs remain live. |

### Encounter Workspace behaviour

Full details are in the [Encounter Workspace doc](../bestiary-encounter-workspace.md).

- **Add whole party** adds every present roster character as a party member and skips anyone already in the encounter. Fields the roster lacks fall back to the workspace defaults: AC 10, 1 HP, speed 30, +0 initiative, Passive 10.
- **Refresh HP & AC** copies current, max and temp HP and AC only. It never touches initiative or combat state, and it is undoable.
- With no roster, **Add whole party** is disabled and an **Open Party Tracker** link is shown.
- The default combat cockpit hides explicitly absent, uniquely roster-linked combatants from its active rail, targets, difficulty and subsequent turns, retaining all saved instances, HP, effects and logs. Return reconnects the same instance. Manual, missing-link and ambiguous-link combatants stay untouched. This read-only projection must never be persisted as the encounter. The legacy workspace and existing DM Screen combat imports remain independent snapshots.

So publishing a party powers both the Journey Tracker and the Encounter Workspace.

## `PartyTrackerStore` (`js/partytracker/partytracker-store.js`)

The store owns the page's characters and settings. Reads return copies, and every change goes through a method.

### Persistence

- **Key and shape.** `StorageUtil` key `PARTY_TRACKER_STORAGE` (`VeCt.STORAGE_PARTY_TRACKER`) holds `{v: 1, revision, settings, characters}`. Characters keep the compressed keys of `PartyTrackerCharacterSerializer` (`n` = name, `cl` = classes, `ab` = abilities, …). A legacy save with no `revision` (including one without `v`) starts at revision **0**. A missing key has **no revision**. The first write is revision 1. `getSaveableState()` returns the local draft, not evidence of a successful save.
- **One write at a time.** Rapid edits coalesce. Each write captures a detached draft. Under the exclusive Party Web Lock, the store reads the current record, compares it with the exact JSON it loaded or last verified, writes through `StorageUtil.pSet`, then reads back and verifies the complete candidate, including its incremented revision. A failed check never advances the accepted base. An unsuccessful write or verification can leave a draft in memory; a failed verification does **not** prove the write was rolled back.
- **Conflicts.** For example, two tabs load Rowan/Mira at 54/31. A saves 47/31. B's attempted 54/26 is rejected, not merged. The stored party and roster stay 47/31. B can inspect its draft, reload and reapply Mira's damage to get 47/26.
- **Storage dumps.** The revision travels with the party through the normal site export/import path. Comparison includes the **whole record**, not just the revision: a restore can reuse a revision, roll it back, replace a legacy save or remove the key. A changed record forces a reload. Even a change in JSON key order may conservatively require a reload.
- **Normalising.** Every character is round-tripped through the serializer (`_normalize`), so defaults are filled in and unknown fields are dropped. **A new character field needs a default in `deserialize()`.**
- **Import provenance.** `ist` records the last import path, not whether a DM has edited the character since. Only an estimate keeps `ish`, a checksum of the parsed export for [retry](./04-drawer-import-settings.md#retry-an-estimate). Neither the original export nor the checksum is published to the roster. Older saves used `sb` for both paths, so its presence cannot distinguish them.

### Restoring a site backup

Back up the destination first. Finish saving or export any drafts, close editing tabs including Party Tracker, then use **Settings → Load State from File** on the home page. If browser storage has fallen back to temporary memory, Load State stops before replacing any settings or saves. Reload remaining tabs afterward. Reopen Party Tracker to share a restored save or migrate a legacy DM Screen panel.

`StorageUtil.pSetFromDump` requests the exclusive `PARTY_TRACKER_LOCK`, then exclusive `VeCt.STORAGE_RECORD_EDITORS`, **before** the storage metadata lock. Both requests use `ifAvailable`: an open Party, Sheet or Journey editor (including the tab loading the file) blocks restore before any sync settings or async records change. Backup creation does not need either grant. A tab opened mid-restore can only view until it gets control and rereads the save. Without Web Locks, a restore that would write or prune protected records is refused. This coordinates current writers, not older tabs or direct storage writes; the whole site restore is not an atomic transaction.

Sheet and Journey hold the second lock in **shared** mode alongside exclusive locks per record ID (`js/shared/record-control.js`). Two different characters or journeys may be edited at once. Those tools require confirmation in the original editor before a handoff. Party keeps its existing automatic release after the clean-save checks below.

The raw roster is neither exported nor imported. If the backup omits a **tracked, present** destination party, `PartyTrackerStore.pPruneForRestore` verifies its removal before clearing the roster through the usual transport. An untracked party is left alone. A missing record, even with a stale index entry, is not proof of a deletion. If the clear fails, the store tries to put back the tracked party so **Load State** can retry; it reports the failure rather than reloading as if the restore succeeded. Keep the backup: other data may already have changed.

### Editing control and recovery

`partytracker-control.js` coordinates Party tabs in the same browser storage partition:

- The first tab requests `PARTY_TRACKER_LOCK` with `ifAvailable`. Other tabs **do not queue on open**. They remain view-only and can inspect characters, compare checks, switch lenses, open Tips and export the readable party.
- **Take over editing** queues an ordinary exclusive request and asks the editor to finish. The editor refuses while a chooser, unsubmitted field or delayed condition removal needs attention. Otherwise it stops accepting edits and drains the save and publication work under its grant. A failed save keeps the draft and the grant. The viewer directs you to **Retry save** in the editor for a write failure. For a conflict, use **Export draft** in the editor, reload it and reapply your edits instead. If only sharing failed, use **Retry sharing**; the durable party is already saved.
- The waiting tab never assumes permission from a message. Only the actual grant followed by a fresh load enables editing. After five seconds without a grant, the request is cancelled, not stolen. If the owner closes or crashes, the browser frees its lock and a viewer can take over. `pagehide` starts the same drain; `pageshow` after a cached navigation rechecks control unless retaining a failed draft. A browser may terminate an unloading page before asynchronous work completes; wait for **Saved here** before closing.
- A separate `partyTracker.control` channel sends revision invalidations and handoff signals via BroadcastChannel and a transient same-name localStorage key (`storage` event). Notifications carry no party data. A viewer rereads **the full durable save**, even if a note-only change left the public roster unchanged. It also refreshes on focus if a notification was missed. Without either transport, close the editor before taking over and refocus or reload viewers to refresh.
- Without Web Locks the page can read but not edit, migrate or publish. A read error never means “empty party”: the last successfully loaded party remains visible, or on a cold start a clearly labelled last shared roster summary is shown if available. This summary is never used to populate the store. Resolve the storage problem and use **Retry load**.

Without an owner callback the store requests `PARTY_TRACKER_LOCK` (exported from `partytracker-store.js`) per operation using `navigator.locks` or the injected `locks`. No Web Locks means no migration, durable write or publication. The site store is then read-only. A private, injected in-memory adapter with no lock manager can still exercise draft edits, never persistence.

For a page holding the same exclusive lock across edits, construct `new PartyTrackerStore({getOwnerLock: () => currentLock})`. Return the **actual granted Lock object** while inside the Web Locks callback, and `null` otherwise. The store uses that grant directly, never requests it again, and checks object identity across waits. A follower's `pInit()` reads the durable party only: it never prompts, migrates, writes, publishes or clears. Refresh followers from storage, not the reduced roster. Call `await store.pInit()` on each new grant or change of role; it discards the local draft and undo stack. Mutators throw when `store.canEdit` is false.

Before releasing the grant, stop accepting input and await `store.pFlush()` **while still holding the lock**. Check the result for unsaved changes before handing off. Do not steal a lock: a write already dispatched to storage cannot be cancelled. `pDestroy()` flushes and drops listeners; the page owns release of its grant.

Read `store.getPersistenceStatus()` and use `store.addPersistenceListener(fn)` for subsequent status snapshots (returns an unsubscribe function). These notifications are separate from view change events. `pFlush()` drains pending saves before sharing and returns the same status shape; it does **not** silently retry failures.

| Field | Meaning |
|---|---|
| `save` | `idle`, `loading`, `missing`, `saving`, `saved`, `failed`, `conflict`, `notOwner`, `invalid`, `unavailable` or `fake` |
| `share` | `idle` (no publication queued), `pending`, `shared` (roster matches the accepted party, including an accepted clear) or `failed` |
| `revision` | Last accepted base revision, or `null` without a base |
| `dirty` | A local edit has not been verified. Do not automatically discard it on a remote notification. |
| `canEdit`, `error` | Current edit permission and the latest failure, or `null` for no error |

Use `await store.pRetry()` for a failed draft save (checks the original base again), or for a failed share (does **not** rewrite the party). If `save` is `conflict` or `notOwner`, preserve any needed draft information and reload instead of forcing a write. A failed `pInit()` rejects and disables editing; resolve the storage or data problem and retry `pInit()`. A rejected read (`unavailable`), invalid record (`invalid`) or temporary `StorageUtil` fallback (`fake`) is never treated as a missing party.

### Publishing

After a verified save the store schedules a roster publish, debounced to **250 ms** (`publishDelayMs`). The projection comes from the immutable accepted JSON, **not** the current draft. A delayed callback, flush or retry rechecks the durable base under the same lock before touching the roster.

- An editor's `pInit()` shares a loaded or migrated save immediately. A missing key with no migration does not authorize a roster change.
- Identical data, ignoring `updatedAt`, is not re-published.
- A **saved empty party clears** the roster instead of publishing `characters: []`, so readers fall back to their own party rather than to nobody.
- A failed roster write or clear sends no false broadcast. The party can be **saved here** but **not shared**. `shared` confirms the local roster, not delivery to every reader; the `storage` event remains the fallback when BroadcastChannel is unavailable.

### Events

`addChangeListener(fn)` calls `fn({type, id?, status?})` after every change. It returns an unsubscribe function. The event types are:

- `load`
- `add`
- `update`
- `remove`
- `move`
- `settings`
- `import`
- `undo`
- `saveError`

Views re-render on these events; there is no framework.

### Methods

| Group | Methods |
|---|---|
| Read | `getCharacters()`, `getCharacter(id)`, `getSettings()`, `getSaveableState()`, `isLoaded` (getter) |
| Characters | `addCharacter(data, {index})` → id; `updateCharacter(id, patch \| fn)` (the id never changes); `removeCharacter(id)` ↶; `moveCharacter(id, toIndex)` |
| HP | `setHp(id, {current, max, temp})` (↶ when it lowers current or temp HP); `applyDamage(id, n)` ↶ (temp HP first, stops at 0; damage at 0 HP adds a failed death save); `applyHealing(id, n)` ↶ (capped at max, and rising from 0 resets death saves; undo restores them); `setDeathSaves(id, {success, fail})` |
| Conditions | `addCondition(id, {name, source} \| name)` (no duplicates by name); `removeCondition(id, name)` ↶; `setExhaustion(id, level)` (clamped to the variant's maximum) |
| Settings | `setSettings(patch)` (`enableTgtt`, `thelemar_*`, `exhaustionRules`, normalised) |
| Import | `findImportMatch(json, {derived})` → detached preview; `importCharacterSheet(json, {expectedMatch, replaceNameMatch, replaceCombat, reduceHp, derived})` → `added`, `updated` ↶, `kept`, `stale` or `needsHpChoice`. See [combat choices](./04-drawer-import-settings.md). |
| Retry | `retryCalculation(id, json, {derived})` → `calculated` ↶, `estimated` or `mismatch`; `derived` = `pDeriveSheetValues` output or `null`. Does not replace current combat. |
| DM Screen | `pGetLegacyParties()`; `importLegacyParty(candidate)` ↶ |
| Undo | `canUndo()`, `peekUndo()` → `{type, label, id}`, `undo()` |

↶ = undoable. The undo stack keeps the last **50** entries (`undoLimit`), and `pInit()` clears it.

### First-run migration

Only when `PARTY_TRACKER_STORAGE` is genuinely missing does an editor's `pInit()` run the migration. A saved party with `characters: []` is **not** missing.

1. Read the DM Screen save (`DMSCREEN_STORAGE`) through `findLegacyParties` (`partytracker-migrate.js`).
   - The read is **read-only**: the DM Screen save is never changed.
   - It walks every save slot, whole panels and tabs, and the board and exile sidebar, looking for type-22 Party Tracker panels.
   - Panels holding identical character data count as one party.
2. Pick a party:
   - None → status `empty`.
   - One → use it.
   - More than one → ask `chooseParty(candidates)`. On the page this is the chooser dialog; headless, it picks the largest party (`defaultChooseParty`).
3. The store checks that the Party key is still missing before committing a choice. A rejected legacy read, failed chooser or failed migration write is **not** a decline. The result on success is one of:
   - `migrated`: the page toasts "Brought N characters over from your DM Screen".
   - `declined`: an empty party is saved, so the question isn't asked on every load.
   - `empty`: nothing was found.

The DM can import again later with **Import from the DM Screen** (see [Drawer, import & settings](./04-drawer-import-settings.md#import-from-the-dm-screen)).

The DM Screen panel no longer edits anything, and it never writes the roster.
