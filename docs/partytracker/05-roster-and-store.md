# Roster Contract & Store

← [Party Tracker docs](./README.md)

The party has **one writer**, `PartyTrackerStore`, which only the Party Tracker page creates. Every other page reads the party through the shared **`partyRoster.v1`** roster.

```
partytracker.html ── PartyTrackerStore ──(save)──► StorageUtil "PARTY_TRACKER_STORAGE"
                          │
                          └─(publish, 250 ms debounce)──► localStorage "partyRoster.v1"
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

**Skill keys.** The 18 core camelCase keys are always present. The 7 TGTT keys are added only while `settings.enableTgtt` is on.

**Compatibility.** Adding fields keeps `v: 1`. Renaming or removing a field bumps the version, and readers ignore unknown fields.

### Id stability

Readers link to roster characters by id. The Encounter Workspace stores each party member's `characterId` as the roster character's `characterSheetId`, or `pt:<roster id>` when there is none. That id is how re-adding the party skips members already in the encounter, and how **Refresh HP & AC** finds them.

**Party Tracker character ids and `characterSheetId` must therefore stay stable.**

- The store never changes an id: `updateCharacter` keeps it, and a re-import updates in place.
- On load, the store only re-ids a character that has a missing or duplicate id.

Anything that regenerates ids, or drops `characterSheetId`, breaks the link with existing encounters.

### API (`PartyRosterStore`, also `globalThis.PartyRosterStore`)

| Method | Side | Use |
|---|---|---|
| `get()` | Reader | The current envelope, or `null` |
| `subscribe(fn)` | Reader | `fn(envelope \| null)` on every change from another tab or another module (it does not fire on subscribe). Returns an unsubscribe function. |
| `publishEnvelope(env)` / `publish(chars, settings)` | Writer | Write and broadcast. Throws on a non-v1 envelope, and returns `null` if storage fails. |
| `clear()` | Writer | Remove the key and broadcast `null` |
| `close()` | Writer | Close the writer's channel |
| `toRosterCharacter`, `buildEnvelope`, `toRosterSettings`, `parseEnvelope` | Pure | Projection helpers |

`createPartyRosterStore({localStorage, BroadcastChannel, win})` builds an instance with injected globals, for tests.

**Only `PartyTrackerStore` calls the writer methods.**

### Readers

| Reader | Reads |
|---|---|
| **DM Screen Party Tracker panel** (`js/dmscreen/partytracker/dmscreen-partytracker.js`) | A read-only table of the roster, with an "Open Party Tracker" link. It subscribes while open and unsubscribes in `onDestroy` (see [the panel doc](../dmscreen/01-party-tracker.md)). |
| **`DmScreenUtil.getPartyTrackerCharacters({board})`** (`js/dmscreen/dmscreen-util.js`) | Used by DM Screen panels such as the Initiative Tracker import. If a roster envelope exists, it returns the envelope's characters (even `[]`). Otherwise it falls back to legacy panel data. |
| **Encounter Workspace** (Phase 11, PR #427) | Two places, both live via `subscribe`: the **Party Tracker block** in the Add dialog's Party member tab, and the **difficulty badge**, which uses roster levels for members with no linked sheet. |
| **Journey Tracker** (`js/journeytracker/journeytracker-party.js`) | `createPartyAdapter` reads `PartyRosterStore.get()` and `subscribe()`, re-validates with `parseEnvelope`, and maps characters to its own player shape (heroes, skills, tools, HP, exhaustion, conditions). It unsubscribes on `pagehide`. With no roster it uses its manual party. Live cross-tab sync is covered by `test/e2e/specs/partytracker-journey.spec.ts`. See [party integration](../journeytracker/03-party-integration.md). |

### Encounter Workspace behaviour

Full details are in the [Encounter Workspace doc](../bestiary-encounter-workspace.md).

- **Add whole party** adds every roster character as a party member and skips anyone already in the encounter. Fields the roster lacks fall back to the workspace defaults: AC 10, 1 HP, speed 30, +0 initiative, Passive 10.
- **Refresh HP & AC** copies current, max and temp HP and AC only. It never touches initiative or combat state, and it is undoable.
- With no roster, **Add whole party** is disabled and an **Open Party Tracker** link is shown.

So publishing a party powers both the Journey Tracker and the Encounter Workspace.

## `PartyTrackerStore` (`js/partytracker/partytracker-store.js`)

The store owns the page's characters and settings. Reads return copies, and every change goes through a method.

### Persistence

- **Key and shape.** `StorageUtil` key `PARTY_TRACKER_STORAGE` (`VeCt.STORAGE_PARTY_TRACKER`) holds `{v: 1, settings, characters}`. Characters use the compressed keys of `PartyTrackerCharacterSerializer` (`n` = name, `cl` = classes, `ab` = abilities, …), so any old Party Tracker data shape loads.
- **Writes.** Writes are coalesced: one write is in flight at a time, and the latest state always ends up stored. A failed write emits `saveError`, which the page shows as a toast.
- **Normalising.** Every character is round-tripped through the serializer (`_normalize`), so defaults are filled in and unknown fields are dropped. **A new character field needs a default in `deserialize()`.**
- **`pFlush()`** saves and publishes immediately. **`pDestroy()`** tears the store down.

### Publishing

After every change the store schedules a roster publish, debounced to **250 ms** (`publishDelayMs`).

- `pInit()` publishes immediately once loaded.
- Identical data, ignoring `updatedAt`, is not re-published.
- An **empty party clears** the roster instead of publishing `characters: []`, so readers fall back to their own party rather than to nobody.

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
| Import | `findImportMatch(json, {derived})`; `importCharacterSheet(json, {replaceNameMatch, derived})` (↶ on update; `derived` = `pDeriveSheetValues` output or `null`); `pGetLegacyParties()`; `importLegacyParty(candidate)` ↶ |
| Undo | `canUndo()`, `peekUndo()` → `{type, label, id}`, `undo()` |

↶ = undoable. The undo stack keeps the last **50** entries (`undoLimit`), and `pInit()` clears it.

### First-run migration

When `PARTY_TRACKER_STORAGE` is empty, `pInit()` runs the migration:

1. Read the DM Screen save (`DMSCREEN_STORAGE`) through `findLegacyParties` (`partytracker-migrate.js`).
   - The read is **read-only**: the DM Screen save is never changed.
   - It walks every save slot, whole panels and tabs, and the board and exile sidebar, looking for type-22 Party Tracker panels.
   - Panels holding identical character data count as one party.
2. Pick a party:
   - None → status `empty`.
   - One → use it.
   - More than one → ask `chooseParty(candidates)`. On the page this is the chooser dialog; headless, it picks the largest party (`defaultChooseParty`).
3. The result is one of:
   - `migrated`: the page toasts "Brought N characters over from your DM Screen".
   - `declined`: an empty party is saved, so the question isn't asked on every load.
   - `empty`: nothing was found.

The DM can import again later with **Import from the DM Screen** (see [Drawer, import & settings](./04-drawer-import-settings.md#import-from-the-dm-screen)).

The DM Screen panel no longer edits anything, and it never writes the roster.
