/* ==============================================================================================
 * PartyTrackerStore — the single writer of the party.
 *
 * Owns the characters and settings of the standalone Party Tracker page:
 *   - persists them through StorageUtil under PARTY_TRACKER_STORAGE, in the panel's compressed
 *     serializer format ({v, settings, characters}), so any old Party Tracker data shape loads;
 *   - keeps an undo stack for destructive actions (delete, damage / HP loss, condition removal,
 *     re-import);
 *   - emits change events (no UI framework — views re-render on them);
 *   - publishes the shared `partyRoster.v1` roster (debounced) after every change;
 *   - on first run (store empty) imports a party from the old DM Screen panels, never touching them.
 *
 * Characters handed out and taken in use the *deserialized* Party Tracker shape
 * (`PartyTrackerCharacterSerializer.deserialize`). Reads return copies; change data only through
 * the store's methods.
 * ============================================================================================== */

import {PartyTrackerCharacterSerializer as Ser} from "../dmscreen/partytracker/dmscreen-partytracker-serial.js";
import {PartyTrackerImporter} from "../dmscreen/partytracker/dmscreen-partytracker-import.js";
import {PartyTrackerEngine as E} from "./partytracker-engine.js";
import {PartyRosterStore, buildEnvelope} from "./partytracker-roster.js";
import {DMSCREEN_STORAGE_KEY, defaultChooseParty, findLegacyParties} from "./partytracker-migrate.js";

/** StorageUtil key of the standalone Party Tracker (mirrors `VeCt.STORAGE_PARTY_TRACKER`). */
export const PARTY_TRACKER_STORAGE = "PARTY_TRACKER_STORAGE";
export const PARTY_TRACKER_STORE_VERSION = 1;

const DEFAULT_PUBLISH_DELAY_MS = 250;
const DEFAULT_UNDO_LIMIT = 50;

const isObj = v => v != null && typeof v === "object" && !Array.isArray(v);
const clone = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const fallbackUid = () => `pt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** Roster sameness ignores `updatedAt`, so re-publishing identical data is a no-op. */
const rosterSig = env => (env ? JSON.stringify({settings: env.settings, characters: env.characters}) : null);

export class PartyTrackerStore {
	/**
	 * @param {object} [opts]
	 * @param {{pGet: (k: string) => Promise<any>, pSet: (k: string, v: any) => Promise<void>}} [opts.storage]
	 *   Defaults to globalThis.StorageUtil.
	 * @param {object} [opts.roster] Defaults to the shared PartyRosterStore.
	 * @param {(candidates: Array<object>) => Promise<object|string|null>} [opts.chooseParty] Picks one legacy
	 *   party when the DM Screen save holds several different ones; returns the candidate (or its id), or
	 *   null to skip migration. Defaults to the largest party.
	 * @param {number} [opts.publishDelayMs] Roster publish debounce (default 250 ms).
	 * @param {number} [opts.undoLimit] Max undo entries kept (default 50).
	 * @param {() => string} [opts.uid] Id generator for new characters (default CryptUtil.uid).
	 * @param {() => number} [opts.now] Clock for the roster's `updatedAt`.
	 * @param {string} [opts.storageKey] Defaults to PARTY_TRACKER_STORAGE.
	 * @param {string} [opts.legacyStorageKey] Defaults to the DM Screen save key.
	 */
	constructor ({
		storage = null,
		roster = PartyRosterStore,
		chooseParty = defaultChooseParty,
		publishDelayMs = DEFAULT_PUBLISH_DELAY_MS,
		undoLimit = DEFAULT_UNDO_LIMIT,
		uid = null,
		now = () => Date.now(),
		storageKey = globalThis.VeCt?.STORAGE_PARTY_TRACKER || PARTY_TRACKER_STORAGE,
		legacyStorageKey = globalThis.VeCt?.STORAGE_DMSCREEN || DMSCREEN_STORAGE_KEY,
	} = {}) {
		this._storageOpt = storage;
		this._roster = roster;
		this._chooseParty = chooseParty;
		this._publishDelayMs = publishDelayMs;
		this._undoLimit = undoLimit;
		this._uid = uid || (() => globalThis.CryptUtil?.uid?.() || fallbackUid());
		this._now = now;
		this._storageKey = storageKey;
		this._legacyStorageKey = legacyStorageKey;

		this._characters = [];
		this._settings = Ser.deserializeSettings(null);
		this._undo = [];
		this._listeners = new Set();
		this._isLoaded = false;

		this._pSaving = null;
		this._isSaveDirty = false;
		this._publishTimer = null;
	}

	get _storage () { return this._storageOpt || globalThis.StorageUtil; }

	/* ---------- lifecycle ---------- */

	/**
	 * Load the party. When nothing is stored yet, migrate from the DM Screen panels (asking `chooseParty`
	 * if they hold different parties). Publishes the roster once loaded.
	 * @returns {Promise<{status: "loaded"|"migrated"|"declined"|"empty", candidate?: object, candidates?: Array<object>}>}
	 */
	async pInit () {
		let saved = null;
		try { saved = await this._storage.pGet(this._storageKey); } catch { saved = null; }

		let result;
		if (isObj(saved)) {
			this._setFromSaveable(saved);
			result = {status: "loaded"};
		} else {
			result = await this._pMigrate();
		}

		this._undo = [];
		this._isLoaded = true;
		this._emit({type: "load", status: result.status});
		this._publishNow();
		return result;
	}

	get isLoaded () { return this._isLoaded; }

	/** Save and publish anything pending, now. */
	async pFlush () {
		this._cancelPublish();
		this._publishNow();
		while (this._pSaving) await this._pSaving;
	}

	/** Stop timers and drop listeners (page teardown / tests). Pending work is flushed first. */
	async pDestroy () {
		await this.pFlush();
		this._listeners.clear();
	}

	/* ---------- reads (copies) ---------- */

	getCharacters () { return clone(this._characters); }

	getCharacter (id) {
		const c = this._find(id);
		return c ? clone(c) : null;
	}

	getSettings () { return clone(this._settings); }

	/** The stored shape: `{v, settings, characters}` in the serializer's compressed keys. */
	getSaveableState () {
		return {
			v: PARTY_TRACKER_STORE_VERSION,
			settings: Ser.serializeSettings(this._settings),
			characters: this._characters.map(c => clone(Ser.serialize(c))),
		};
	}

	/* ---------- change events ---------- */

	/**
	 * `fn({type, id?, status?})` after every change. Types: load, add, update, remove, move, settings,
	 * import, undo, saveError.
	 * @returns {() => void} Unsubscribe.
	 */
	addChangeListener (fn) {
		this._listeners.add(fn);
		return () => this._listeners.delete(fn);
	}

	/* ---------- characters ---------- */

	/** Add a character (deserialized shape; anything missing gets the default). Returns its id. */
	addCharacter (data = {}, {index = null} = {}) {
		const char = this._normalize({...clone(data), id: data?.id && !this._find(data.id) ? data.id : this._uid()});
		const ix = index == null ? this._characters.length : Math.max(0, Math.min(this._characters.length, index));
		this._characters.splice(ix, 0, char);
		this._changed({type: "add", id: char.id});
		return char.id;
	}

	/**
	 * Change a character. `patch` is a partial (shallow-merged) or a function `(copy) => next`.
	 * The id never changes. Not undoable — use the dedicated methods for HP and conditions.
	 * @returns {boolean} False when there is no such character.
	 */
	updateCharacter (id, patch) {
		const ix = this._indexOf(id);
		if (!~ix) return false;
		const cur = clone(this._characters[ix]);
		const next = typeof patch === "function" ? patch(cur) ?? cur : {...cur, ...clone(patch)};
		this._characters[ix] = this._normalize({...next, id: this._characters[ix].id});
		this._changed({type: "update", id});
		return true;
	}

	/** Delete a character. Undoable. */
	removeCharacter (id) {
		const ix = this._indexOf(id);
		if (!~ix) return false;
		const [removed] = this._characters.splice(ix, 1);
		this._pushUndo({
			type: "remove",
			label: `Delete ${removed.name || "character"}`,
			id: removed.id,
			revert: () => {
				if (this._find(removed.id)) return;
				this._characters.splice(Math.min(ix, this._characters.length), 0, removed);
			},
		});
		this._changed({type: "remove", id});
		return true;
	}

	/** Move a character to a new position in the party order. */
	moveCharacter (id, toIndex) {
		const ix = this._indexOf(id);
		if (!~ix) return false;
		const to = Math.max(0, Math.min(this._characters.length - 1, toIndex));
		if (to === ix) return false;
		const [char] = this._characters.splice(ix, 1);
		this._characters.splice(to, 0, char);
		this._changed({type: "move", id});
		return true;
	}

	/* ---------- HP ---------- */

	/**
	 * Set any of current / max / temp HP. A change that lowers current or temp HP counts as damage and
	 * is undoable.
	 */
	setHp (id, {current, max, temp} = {}) {
		const char = this._find(id);
		if (!char) return false;
		const prev = {...char.hp};
		const next = {
			current: current ?? prev.current,
			max: max ?? prev.max,
			temp: temp ?? prev.temp,
		};
		next.max = Math.max(0, Math.round(Number(next.max) || 0));
		next.temp = Math.max(0, Math.round(Number(next.temp) || 0));
		next.current = Math.max(0, Math.round(Number(next.current) || 0));
		if (next.current === prev.current && next.max === prev.max && next.temp === prev.temp) return false;
		const prevDs = {...char.deathSaves};
		if (next.current < prev.current || next.temp < prev.temp) this._pushHpUndo(char, prev, "HP change", prevDs);
		char.hp = next;
		if (!prev.current && next.current > 0) char.deathSaves = {success: 0, fail: 0};
		this._changed({type: "update", id});
		return true;
	}

	/** Damage: temp HP absorbs first, current HP stops at 0. Undoable. */
	applyDamage (id, amount) {
		const char = this._find(id);
		const dmg = Math.max(0, Math.round(Number(amount) || 0));
		if (!char || !dmg) return false;
		const prev = {...char.hp};
		const prevDs = {...char.deathSaves};
		const fromTemp = Math.min(prev.temp || 0, dmg);
		char.hp = {...prev, temp: (prev.temp || 0) - fromTemp, current: Math.max(0, (prev.current || 0) - (dmg - fromTemp))};
		// Damage taken while already at 0 HP is a failed death save (PHB / XPHB "Damage at 0 Hit Points").
		if (!prev.current && dmg > fromTemp && char.hp.max > 0) char.deathSaves = {...prevDs, fail: Math.min(3, (prevDs.fail || 0) + 1)};
		this._pushHpUndo(char, prev, `${dmg} damage to ${char.name || "character"}`, prevDs);
		this._changed({type: "update", id});
		return true;
	}

	/** Healing: raises current HP, up to max (when max is set). Undoable. */
	applyHealing (id, amount) {
		const char = this._find(id);
		const heal = Math.max(0, Math.round(Number(amount) || 0));
		if (!char || !heal) return false;
		const cur = char.hp.current || 0;
		const next = char.hp.max > 0 ? Math.min(char.hp.max, cur + heal) : cur + heal;
		if (next === cur) return false;
		this._pushHpUndo(char, {...char.hp}, `${next - cur} healing to ${char.name || "character"}`, {...char.deathSaves}, "heal");
		char.hp = {...char.hp, current: next};
		// Back on their feet: death saves reset.
		if (!cur) char.deathSaves = {success: 0, fail: 0};
		this._changed({type: "update", id});
		return true;
	}

	/* ---------- conditions & exhaustion ---------- */

	/** Add a condition (`{name, source}` or a name). A condition already present (by name) is not added twice. */
	addCondition (id, cond) {
		const char = this._find(id);
		const c = typeof cond === "string" ? {name: cond, source: null} : {name: cond?.name || "", source: cond?.source || null};
		if (!char || !c.name) return false;
		if (char.conditions.some(x => x.name.toLowerCase() === c.name.toLowerCase())) return false;
		char.conditions.push(c);
		this._changed({type: "update", id});
		return true;
	}

	/** Remove a condition by name. Undoable. */
	removeCondition (id, name) {
		const char = this._find(id);
		if (!char) return false;
		const ix = char.conditions.findIndex(x => x.name.toLowerCase() === `${name}`.toLowerCase());
		if (!~ix) return false;
		const [removed] = char.conditions.splice(ix, 1);
		this._pushUndo({
			type: "removeCondition",
			label: `Remove ${removed.name} from ${char.name || "character"}`,
			id,
			revert: () => {
				const c = this._find(id);
				if (!c || c.conditions.some(x => x.name.toLowerCase() === removed.name.toLowerCase())) return;
				c.conditions.splice(Math.min(ix, c.conditions.length), 0, removed);
			},
		});
		this._changed({type: "update", id});
		return true;
	}

	/** Set the exhaustion level, clamped to 0…the active rules' maximum. */
	setExhaustion (id, level) {
		const char = this._find(id);
		if (!char) return false;
		const next = Math.max(0, Math.min(E.getMaxExhaustion(this._settings), Math.round(Number(level) || 0)));
		if (next === char.exhaustionLevel) return false;
		char.exhaustionLevel = next;
		this._changed({type: "update", id});
		return true;
	}

	/* ---------- settings ---------- */

	/** Merge settings (deserialized keys: enableTgtt, thelemar_*, exhaustionRules). */
	setSettings (patch) {
		const merged = {...this._settings, ...(patch || {})};
		this._settings = Ser.deserializeSettings(Ser.serializeSettings(merged));
		this._settings.exhaustionRules = E.normalizeExhaustionRules(this._settings.exhaustionRules);
		this._changed({type: "settings"});
	}

	/* ---------- Character Sheet import ---------- */

	/**
	 * Which party member a Character Sheet export would replace, without changing anything — so the page
	 * can ask before a name-only match. Throws on an invalid export.
	 * @param {object} csData The export.
	 * @param {{derived?: object|null}} [opts] As for `importCharacterSheet`.
	 * @returns {{id: string, name: string, matchedBy: "characterSheetId"|"name"}|null}
	 */
	findImportMatch (csData, {derived = null} = {}) {
		const incoming = this._mapImport(csData, derived);
		const m = PartyTrackerImporter.findReimportMatch(this._characters, incoming);
		return m ? {id: this._characters[m.index].id, name: this._characters[m.index].name, matchedBy: m.matchedBy} : null;
	}

	/**
	 * Import a Character Sheet export. The same sheet (same Character Sheet id) updates its character in
	 * place, keeping the Party Tracker's own fields (id, counters, notes, bonuses, overrides, journey
	 * actions). A name-only match updates only with `replaceNameMatch`; otherwise it is added as new.
	 * An update is undoable. Throws on an invalid export.
	 * @param {object} csData The export.
	 * @param {{replaceNameMatch?: boolean, derived?: object|null}} [opts] `derived` = the Character Sheet's own
	 *   totals for this export (`pDeriveSheetValues`); without it the importer estimates them from the export.
	 * @returns {{id: string, status: "added"|"updated", matchedBy: "characterSheetId"|"name"|null}}
	 */
	importCharacterSheet (csData, {replaceNameMatch = false, derived = null} = {}) {
		const incoming = this._mapImport(csData, derived);
		const m = PartyTrackerImporter.findReimportMatch(this._characters, incoming);
		if (m && (m.matchedBy === "characterSheetId" || replaceNameMatch)) {
			const prev = this._characters[m.index];
			const merged = this._normalize(PartyTrackerImporter.mergeReimport(prev, incoming));
			this._characters[m.index] = merged;
			this._pushUndo({
				type: "reimport",
				label: `Re-import ${merged.name || "character"}`,
				id: merged.id,
				revert: () => {
					const ix = this._indexOf(prev.id);
					if (~ix) this._characters[ix] = prev;
				},
			});
			this._changed({type: "import", id: merged.id});
			return {id: merged.id, status: "updated", matchedBy: m.matchedBy};
		}
		const char = this._normalize({...incoming, id: this._uid()});
		this._characters.push(char);
		this._changed({type: "import", id: char.id});
		return {id: char.id, status: "added", matchedBy: null};
	}

	/* ---------- undo ---------- */

	canUndo () { return this._undo.length > 0; }

	/** The next undo, as `{type, label, id}`, or null. */
	peekUndo () {
		const u = this._undo.at(-1);
		return u ? {type: u.type, label: u.label, id: u.id ?? null} : null;
	}

	/** Revert the last destructive action. Returns what was undone (`{type, label, id}`) or null. */
	undo () {
		const u = this._undo.pop();
		if (!u) return null;
		u.revert();
		this._changed({type: "undo", id: u.id ?? null}, {isUndo: true});
		return {type: u.type, label: u.label, id: u.id ?? null};
	}

	/* ---------- internals ---------- */

	_find (id) { return this._characters.find(c => c.id === id) || null; }
	_indexOf (id) { return this._characters.findIndex(c => c.id === id); }

	/** Round-trip through the serializer: fills every default and drops unknown fields. */
	_normalize (char) {
		const raw = clone(Ser.serialize(char));
		return Ser.deserialize({...raw, id: raw.id || this._uid()});
	}

	_mapImport (csData, derived = null) {
		const v = PartyTrackerImporter.validate(csData);
		if (!v.valid) throw new Error(v.reason);
		return PartyTrackerImporter.mapCharacterSheetData(csData, {derived, settings: this._settings});
	}

	/** Load a stored (compressed) state; ids are made unique. Never aliases the input. */
	_setFromSaveable (saved) {
		this._settings = Ser.deserializeSettings(isObj(saved.settings) ? clone(saved.settings) : null);
		const seen = new Set();
		this._characters = (Array.isArray(saved.characters) ? saved.characters : [])
			.filter(isObj)
			.map(raw => {
				const c = clone(raw);
				if (!c.id || seen.has(c.id)) c.id = this._uid();
				seen.add(c.id);
				return Ser.deserialize(c);
			});
	}

	/**
	 * First run: import a party from the DM Screen panels. A decline is stored (as an empty party) so the
	 * user is not asked again on every load; `pGetLegacyParties` / `importLegacyParty` re-offer it on demand.
	 */
	async _pMigrate () {
		const candidates = await this.pGetLegacyParties();
		if (!candidates.length) return {status: "empty"};

		let pick = candidates[0];
		if (candidates.length > 1) {
			try { pick = await this._chooseParty(candidates); } catch { pick = null; }
			pick = this._resolveCandidate(candidates, pick);
		}
		if (!pick) {
			this._requestSave();
			return {status: "declined", candidates};
		}

		this._setFromSaveable({settings: pick.settings, characters: pick.characters});
		this._requestSave();
		return {status: "migrated", candidate: pick, candidates};
	}

	_resolveCandidate (candidates, pick) {
		if (typeof pick === "string") return candidates.find(c => c.id === pick) || null;
		if (pick && !candidates.includes(pick)) return candidates.find(c => c.id === pick.id) || null;
		return pick || null;
	}

	/* ---------- legacy DM Screen parties (on demand) ---------- */

	/** Every distinct party held by DM Screen Party Tracker panels (read-only; the save is never changed). */
	async pGetLegacyParties () {
		let save = null;
		try { save = await this._storage.pGet(this._legacyStorageKey); } catch { save = null; }
		return findLegacyParties(save);
	}

	/**
	 * Replace the current party (characters and settings) with a legacy DM Screen party, from
	 * `pGetLegacyParties()`. Undoable.
	 */
	importLegacyParty (candidate) {
		if (!candidate || !Array.isArray(candidate.characters)) return false;
		const prevChars = this._characters;
		const prevSettings = this._settings;
		this._setFromSaveable({settings: candidate.settings, characters: candidate.characters});
		this._pushUndo({
			type: "replaceParty",
			label: "Import party from DM Screen",
			id: null,
			revert: () => {
				this._characters = prevChars;
				this._settings = prevSettings;
			},
		});
		this._changed({type: "import", id: null});
		return true;
	}

	_pushHpUndo (char, prevHp, label, prevDeathSaves = null, type = "damage") {
		const id = char.id;
		this._pushUndo({
			type,
			label,
			id,
			revert: () => {
				const c = this._find(id);
				if (!c) return;
				c.hp = {...prevHp};
				if (prevDeathSaves) c.deathSaves = {...prevDeathSaves};
			},
		});
	}

	/* ---------- death saves ---------- */

	/**
	 * Set death saves (`{success, fail}`, each clamped 0–3); omitted keys keep their value. Not undoable
	 * (a pip toggles straight back).
	 */
	setDeathSaves (id, {success, fail} = {}) {
		const char = this._find(id);
		if (!char) return false;
		const clamp = v => Math.max(0, Math.min(3, Math.round(Number(v) || 0)));
		const next = {success: clamp(success ?? char.deathSaves.success), fail: clamp(fail ?? char.deathSaves.fail)};
		if (next.success === char.deathSaves.success && next.fail === char.deathSaves.fail) return false;
		char.deathSaves = next;
		this._changed({type: "update", id});
		return true;
	}

	_pushUndo (entry) {
		this._undo.push(entry);
		if (this._undo.length > this._undoLimit) this._undo.splice(0, this._undo.length - this._undoLimit);
	}

	_changed (evt) {
		this._requestSave();
		this._schedulePublish();
		this._emit(evt);
	}

	_emit (evt) {
		for (const fn of [...this._listeners]) {
			try { fn(evt); } catch (e) { setTimeout(() => { throw e; }); }
		}
	}

	/** Coalescing save: one write in flight at a time, and the latest state always ends up stored. */
	_requestSave () {
		this._isSaveDirty = true;
		if (this._pSaving) return this._pSaving;
		this._pSaving = (async () => {
			try {
				while (this._isSaveDirty) {
					this._isSaveDirty = false;
					try {
						await this._storage.pSet(this._storageKey, this.getSaveableState());
					} catch (error) {
						this._emit({type: "saveError", error});
					}
				}
			} finally {
				this._pSaving = null;
			}
		})();
		return this._pSaving;
	}

	_cancelPublish () {
		if (this._publishTimer != null) clearTimeout(this._publishTimer);
		this._publishTimer = null;
	}

	_schedulePublish () {
		if (!this._isLoaded) return;
		this._cancelPublish();
		this._publishTimer = setTimeout(() => {
			this._publishTimer = null;
			this._publishNow();
		}, this._publishDelayMs);
	}

	/**
	 * Publish the roster now. An empty party clears it instead, so readers (e.g. the Journey Tracker) fall
	 * back to their own party rather than to nobody. Identical data is not re-published.
	 */
	_publishNow () {
		if (!this._isLoaded || !this._roster) return;
		if (!this._characters.length) {
			if (this._roster.get() != null) this._roster.clear();
			return;
		}
		const env = buildEnvelope(this._characters, this._settings, {now: this._now()});
		if (rosterSig(env) === rosterSig(this._roster.get())) return;
		this._roster.publishEnvelope(env);
	}
}

globalThis.PartyTrackerStore = PartyTrackerStore;

export default PartyTrackerStore;
