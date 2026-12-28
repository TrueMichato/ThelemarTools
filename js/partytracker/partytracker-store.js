/* ==============================================================================================
 * PartyTrackerStore — the single writer of the party.
 *
 * Owns the characters and settings of the standalone Party Tracker page:
 *   - persists them through StorageUtil under PARTY_TRACKER_STORAGE, in the panel's compressed
 *     serializer format ({v, revision, settings, characters});
 *   - keeps an undo stack for destructive actions (delete, damage / HP loss, condition removal,
 *     re-import);
 *   - emits change events (no UI framework — views re-render on them);
 *   - publishes the shared `partyRoster.v1` roster (debounced) from verified saves only;
 *   - on first run (store empty) imports a party from the old DM Screen panels, never touching them.
 *
 * Characters handed out and taken in use the *deserialized* Party Tracker shape
 * (`PartyTrackerCharacterSerializer.deserialize`). Reads return copies; change data only through
 * the store's methods.
 * ============================================================================================== */

import {PartyTrackerCharacterSerializer as Ser} from "../dmscreen/partytracker/dmscreen-partytracker-serial.js";
import {PartyTrackerImporter} from "../dmscreen/partytracker/dmscreen-partytracker-import.js";
import {PartyTrackerEngine as E} from "./partytracker-engine.js";
import {PartyRosterStore, buildEnvelope, getPresentPartyMembers} from "./partytracker-roster.js";
import {DMSCREEN_STORAGE_KEY, defaultChooseParty, findLegacyParties} from "./partytracker-migrate.js";

/** StorageUtil key of the standalone Party Tracker (mirrors `VeCt.STORAGE_PARTY_TRACKER`). */
export const PARTY_TRACKER_STORAGE = "PARTY_TRACKER_STORAGE";
export const PARTY_TRACKER_STORE_VERSION = 1;
export const PARTY_TRACKER_LOCK = PARTY_TRACKER_STORAGE;

const DEFAULT_PUBLISH_DELAY_MS = 250;
const DEFAULT_UNDO_LIMIT = 50;

const isObj = v => v != null && typeof v === "object" && !Array.isArray(v);
const clone = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const fallbackUid = () => `pt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** Roster sameness ignores `updatedAt`, so re-publishing identical data is a no-op. */
const rosterSig = env => (env ? JSON.stringify({settings: env.settings, characters: env.characters}) : null);

const partyError = (code, message, cause) => Object.assign(new Error(message, {cause}), {code});
const conflict = () => partyError("conflict", "The saved party changed. Reload it before editing again.");
const noLocks = () => partyError("unavailable", "Web Locks are unavailable. The party cannot be saved safely.");
const isPartyLock = lock => lock?.name === PARTY_TRACKER_LOCK && lock.mode === "exclusive";
const BLOCKING_ERRORS = new Set(["conflict", "invalid", "unavailable", "fake", "notOwner"]);

/** A dump restore can replace a save with a different party at the very same revision. */
function snapshot (raw) {
	if (raw === null) return {revision: null, token: "null"};
	if (!isObj(raw)
		|| ("v" in raw && raw.v !== PARTY_TRACKER_STORE_VERSION)
		|| ("revision" in raw && (!Number.isSafeInteger(raw.revision) || raw.revision < 0))
		|| (raw.settings != null && !isObj(raw.settings))
		|| !Array.isArray(raw.characters) || !raw.characters.every(isObj)) {
		throw partyError("invalid", "The saved party is damaged or from an unsupported version. It was not changed.");
	}
	try {
		return {revision: raw.revision ?? 0, token: JSON.stringify(raw)};
	} catch (cause) {
		throw partyError("invalid", "The saved party is not valid JSON.", cause);
	}
}

function serializeParty (settings, characters) {
	return {
		v: PARTY_TRACKER_STORE_VERSION,
		settings: Ser.serializeSettings(settings),
		characters: characters.map(c => clone(Ser.serialize(c))),
	};
}

export class PartyTrackerStore {
	/** Only for a tracked omission during Load State, under both the Party and metadata locks. */
	static async pPruneForRestore (storage, lock) {
		if (!isPartyLock(lock)) throw noLocks();
		const previous = await storage.getItem(PARTY_TRACKER_STORAGE);
		if (previous == null) return;
		await storage.removeItem(PARTY_TRACKER_STORAGE);

		// Keep the tracked record as evidence for a retry. A later missing save cannot authorize a clear.
		const rollback = async error => {
			try {
				await storage.setItem(PARTY_TRACKER_STORAGE, previous);
			} catch (cause) {
				throw partyError("partyRestore", "Restore stopped. The shared roster may be stale and the previous party could not be saved again. Keep your backup and check browser storage.", new AggregateError([error, cause]));
			}
			throw error;
		};
		let current;
		try { current = await storage.getItem(PARTY_TRACKER_STORAGE); } catch (error) { return rollback(error); }
		if (current !== null) throw partyError("partyRestore", "Could not verify removal of the saved party. Check browser storage before retrying Load State.");
		if (!PartyRosterStore.clear()) return rollback(partyError("partyRestore", "Restore stopped. The shared roster could not be cleared. Other data may have changed. Check browser storage and retry Load State."));
	}

	/**
	 * @param {object} [opts]
	 * @param {{pGet: (k: string) => Promise<any>, pSet: (k: string, v: any) => Promise<void>, pIsAsyncFake?: () => Promise<boolean>}} [opts.storage]
	 *   Defaults to globalThis.StorageUtil.
	 * @param {object} [opts.roster] Defaults to the shared PartyRosterStore.
	 * @param {LockManager} [opts.locks] Defaults to navigator.locks for per-operation locking.
	 * @param {() => Lock|null} [opts.getOwnerLock] When supplied, use the page's existing exclusive
	 *   PARTY_TRACKER_LOCK grant. A null grant is a read-only follower; reload on every grant change.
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
		locks = globalThis.navigator?.locks,
		getOwnerLock = null,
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
		this._locks = locks;
		this._getOwnerLock = getOwnerLock;
		// Private adapters without a lock manager support unsaved drafts only. Never bypass the write lock.
		this._draftOnly = locks === undefined && !getOwnerLock && !!storage && storage !== globalThis.StorageUtil;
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

		this._session = null;
		this._base = null;
		this._status = {save: "idle", share: "idle", dirty: false, error: null};
		this._persistenceListeners = new Set();
		this._pSaving = null;
		this._isSaveDirty = false;
		this._pPublishing = null;
		this._publishTimer = null;
	}

	get _storage () { return this._storageOpt || globalThis.StorageUtil; }

	/* ---------- lifecycle ---------- */

	/**
	 * Reload from storage, discarding any local draft. Only an editor can migrate or publish.
	 * A failed load rejects; it is never an empty party.
	 * @returns {Promise<{status: "loaded"|"migrated"|"declined"|"empty", candidate?: object, candidates?: Array<object>}>}
	 */
	pInit () {
		const session = this._session = {owner: this._getOwnerLock?.()};
		session.ready = this._pLoad(session);
		return session.ready;
	}

	async _pLoad (session) {
		this._cancelPublish();
		this._isLoaded = false;
		this._base = null;
		this._setStatus({save: "loading", share: "idle", dirty: false, error: null});
		try {
			await Promise.all([this._pSaving, this._pPublishing]);
			const base = await this._pReadParty();
			this._checkSession(session);
			this._base = base;
			const saved = JSON.parse(base.token);
			const canWrite = this._getOwnerLock ? !!session.owner : !!this._locks?.request;
			let result = {status: saved ? "loaded" : "empty"};
			if (!saved && canWrite) result = await this._pMigrate(session);
			this._checkSession(session);
			const source = saved || result.candidate || {characters: []};
			const {characters, settings} = this._decode(source);

			// Commit a migration, an explicit decline, or repaired ids before exposing those ids to readers.
			const repaired = characters.some((c, i) => c.id !== source.characters[i].id);
			if (canWrite && (repaired || result.status === "migrated" || result.status === "declined")) {
				session.committing = true;
				await this._pCommit(session, serializeParty(settings, characters));
			}
			this._checkSession(session);
			this._characters = characters;
			this._settings = settings;
			this._undo = [];
			this._isLoaded = true;
			if (!canWrite && !this._getOwnerLock) this._saveFailed(noLocks());
			else {
				const missing = this._base.revision == null;
				this._setStatus({save: missing ? "missing" : "saved", share: !missing && canWrite && this._roster ? "pending" : "idle"});
				if (this._status.share === "pending") await this._pPublish();
			}
			this._checkSession(session);
			this._emit({type: "load", status: result.status});
			return result;
		} catch (error) {
			if (session === this._session) {
				this._isLoaded = false;
				this._saveFailed(error);
			}
			throw error;
		}
	}

	get isLoaded () { return this._isLoaded; }

	get canEdit () {
		if (!this._isLoaded) return false;
		if (this._getOwnerLock && (!this._session.owner || this._session.owner !== this._getOwnerLock())) return false;
		return this._draftOnly || !BLOCKING_ERRORS.has(this._status.save);
	}

	getPersistenceStatus () {
		return {...this._status, revision: this._base?.revision ?? null, canEdit: this.canEdit};
	}

	addPersistenceListener (fn) {
		this._persistenceListeners.add(fn);
		return () => this._persistenceListeners.delete(fn);
	}

	/** Drain saves first, including edits made during a write. A flush never retries a failed save. */
	async pFlush () {
		if (this._status.save === "loading") {
			try { await this._session.ready; } catch { return this.getPersistenceStatus(); }
		}
		while (this._pSaving || this._pPublishing || this._status.share === "pending") {
			this._cancelPublish();
			await (this._pSaving || this._pPublishing || this._pPublish());
		}
		return this.getPersistenceStatus();
	}

	/** Retry a draft against its original base, or retry just sharing an already saved party. */
	async pRetry () {
		if (!this._isLoaded || ["conflict", "notOwner"].includes(this._status.save)) return this.getPersistenceStatus();
		if (this._status.dirty && !this._pSaving) this._requestSave();
		else if (this._status.share === "failed") this._setStatus({share: "pending", error: null});
		return this.pFlush();
	}

	/** Stop timers and drop listeners (page teardown / tests). Pending work is flushed first. */
	async pDestroy () {
		const session = this._session;
		// Fence a pending read/chooser immediately, but don't abandon a dispatched migration write.
		if (this._status.save !== "loading" || session.committing) await this.pFlush();
		if (session !== this._session) return;
		this._cancelPublish();
		this._session = null;
		this._isLoaded = false;
		this._status = {...this._status, save: "idle", share: "idle"};
		this._listeners.clear();
		this._persistenceListeners.clear();
	}

	/* ---------- reads (copies) ---------- */

	getCharacters () { return clone(this._characters); }
	getPresentCharacters () { return getPresentPartyMembers(this.getCharacters()); }

	getCharacter (id) {
		const c = this._find(id);
		return c ? clone(c) : null;
	}

	getSettings () { return clone(this._settings); }

	/** A copy of the draft; revision is assigned only when committing. */
	getSaveableState () { return serializeParty(this._settings, this._characters); }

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
		this._assertEditable();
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
		this._assertEditable();
		const ix = this._indexOf(id);
		if (!~ix) return false;
		const cur = clone(this._characters[ix]);
		const next = typeof patch === "function" ? patch(cur) ?? cur : {...cur, ...clone(patch)};
		this._characters[ix] = this._normalize({...next, id: this._characters[ix].id});
		this._changed({type: "update", id});
		return true;
	}

	/** Temporarily change participation without removing saved details. Undoable. */
	setAttendance (id, isPresent) {
		this._assertEditable();
		if (typeof isPresent !== "boolean") throw new TypeError("Attendance must be present or absent.");
		const char = this._find(id);
		if (!char || char.isPresent === isPresent) return false;
		const previous = char.isPresent;
		char.isPresent = isPresent;
		this._pushUndo({
			type: "attendance",
			label: `Mark ${char.name || "character"} ${isPresent ? "present" : "absent"}`,
			id,
			revert: () => { const current = this._find(id); if (current) current.isPresent = previous; },
		});
		this._changed({type: "attendance", id});
		return true;
	}

	/** Delete a character. Undoable. */
	removeCharacter (id) {
		this._assertEditable();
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
		this._assertEditable();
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
		this._assertEditable();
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
		this._assertEditable();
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
		this._assertEditable();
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
		this._assertEditable();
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
		this._assertEditable();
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
		this._assertEditable();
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
		this._assertEditable();
		const merged = {...this._settings, ...(patch || {})};
		this._settings = Ser.deserializeSettings(Ser.serializeSettings(merged));
		this._settings.exhaustionRules = E.normalizeExhaustionRules(this._settings.exhaustionRules);
		this._changed({type: "settings"});
	}

	/* ---------- Character Sheet import ---------- */

	/** A detached comparison. Pass it back as `expectedMatch` after the DM has made a choice. */
	findImportMatch (csData, {derived = null} = {}) {
		return this._getImportMatch(this._mapImport(csData, derived));
	}

	_getImportMatch (incoming) {
		const m = PartyTrackerImporter.findReimportMatch(this._characters, incoming);
		if (!m) return null;
		const prev = this._characters[m.index];
		const combat = ({hp, exhaustionLevel, conditions}) => clone({hp, exhaustionLevel, conditions});
		const live = combat(prev);
		const file = combat(incoming);
		return {
			id: prev.id,
			name: prev.name,
			player: prev.player,
			characterSheetId: prev.characterSheetId,
			matchedBy: m.matchedBy,
			fileName: incoming.name,
			fileSheetId: incoming.characterSheetId,
			isEstimate: incoming.importStatus === "estimated",
			canUpdate: incoming.importStatus === "calculated" || prev.importStatus === "estimated",
			live,
			file,
			hasConflict: JSON.stringify(live) !== JSON.stringify(file) || live.hp.current > file.hp.max,
		};
	}

	/**
	 * Import a Character Sheet export. The same sheet (same Character Sheet id) updates its character in
	 * place, keeping the Party Tracker's own fields (id, counters, notes, bonuses, overrides, journey
	 * actions). A name-only match updates only with `replaceNameMatch`; otherwise it is added as new.
	 * An estimate never replaces a calculated or unclassified member, including a pre-provenance import.
	 * An update is undoable. Throws on an invalid export.
	 * @param {object} csData The export.
	 * @param {{replaceNameMatch?: boolean, replaceCombat?: boolean, reduceHp?: boolean, expectedMatch?: object|null, derived?: object|null}} [opts] `derived` = the Character Sheet's own
	 *   totals for this export (`pDeriveSheetValues`); without it the importer estimates them from the export.
	 * @returns {{id?: string, status: "added"|"updated"|"kept"|"stale"|"needsHpChoice", matchedBy?: "characterSheetId"|"name"|null}}
	 */
	importCharacterSheet (csData, {replaceNameMatch = false, replaceCombat = false, reduceHp = false, expectedMatch, derived = null} = {}) {
		this._assertEditable();
		const incoming = this._mapImport(csData, derived);
		const match = this._getImportMatch(incoming);
		if (expectedMatch !== undefined && JSON.stringify(match) !== JSON.stringify(expectedMatch)) return {status: "stale"};
		if (!derived) incoming.estimateHash = CryptUtil.md5(JSON.stringify(csData));
		if (match && (match.matchedBy === "characterSheetId" || replaceNameMatch)) {
			if (!match.canUpdate) return {id: match.id, status: "kept", matchedBy: match.matchedBy};
			const index = this._indexOf(match.id);
			const prev = this._characters[index];
			const updated = PartyTrackerImporter.mergeReimport(prev, incoming, {replaceCombat, reduceHp});
			if (!updated) return {status: "needsHpChoice"};
			const merged = this._normalize(updated);
			this._characters[index] = merged;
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
			return {id: merged.id, status: "updated", matchedBy: match.matchedBy};
		}
		if (match && incoming.hp.current > incoming.hp.max && !reduceHp) return {status: "needsHpChoice"};
		if (reduceHp || derived?.hpMax > 0) incoming.hp.current = Math.min(incoming.hp.current, incoming.hp.max);
		const char = this._normalize({...incoming, id: this._uid()});
		this._characters.push(char);
		if (match) {
			this._pushUndo({
				type: "addImport",
				label: `Add ${char.name} as new`,
				id: char.id,
				revert: () => {
					const ix = this._indexOf(char.id);
					if (~ix) this._characters.splice(ix, 1);
				},
			});
		}
		this._changed({type: "import", id: char.id});
		return {id: char.id, status: "added", matchedBy: null};
	}

	/** A retry is tied to this exact export, never a name match or a new snapshot of the same sheet. */
	retryCalculation (id, csData, {derived} = {}) {
		this._assertEditable();
		const ix = this._indexOf(id);
		const current = this._characters[ix];
		if (current?.importStatus !== "estimated" || current.estimateHash !== CryptUtil.md5(JSON.stringify(csData))) return {id, status: "mismatch"};
		if (!derived) return {id, status: "estimated"};

		const estimate = this._mapImport(csData);
		const calculated = this._mapImport(csData, derived);
		this._characters[ix] = this._normalize(PartyTrackerImporter.mergeCalculation(current, estimate, calculated));
		this._pushUndo({
			type: "calculation",
			label: `Recalculate ${current.name || "character"}`,
			id,
			revert: () => {
				const index = this._indexOf(id);
				if (~index) this._characters[index] = this._normalize(PartyTrackerImporter.mergeCalculation(this._characters[index], calculated, current));
			},
		});
		this._changed({type: "import", id});
		return {id, status: "calculated"};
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
		this._assertEditable();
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
	_decode (saved) {
		const seen = new Set();
		try {
			const characters = saved.characters.map(raw => {
				const c = clone(raw);
				if (!c.id || seen.has(c.id)) c.id = this._uid();
				seen.add(c.id);
				return Ser.deserialize(c);
			});
			return {characters, settings: Ser.deserializeSettings(clone(saved.settings))};
		} catch (cause) {
			throw partyError("invalid", "The saved party could not be decoded.", cause);
		}
	}

	/**
	 * First run: import a party from the DM Screen panels. A decline is stored (as an empty party) so the
	 * user is not asked again on every load; `pGetLegacyParties` / `importLegacyParty` re-offer it on demand.
	 */
	async _pMigrate (session) {
		const candidates = await this.pGetLegacyParties();
		this._checkSession(session);
		if (!candidates.length) return {status: "empty"};

		let pick = candidates[0];
		if (candidates.length > 1) {
			const choice = await this._chooseParty(candidates);
			this._checkSession(session);
			if (choice === null) return {status: "declined", candidates};
			pick = this._resolveCandidate(candidates, choice);
			if (!pick) throw partyError("invalid", "No matching DM Screen party was selected.");
		}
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
		let save = await this._pRead(this._legacyStorageKey);
		if (typeof save === "string") {
			try { save = JSON.parse(save); } catch (cause) { throw partyError("invalid", "The DM Screen save could not be decoded.", cause); }
		}
		if (save != null && !isObj(save)) throw partyError("invalid", "Invalid DM Screen save.");
		return findLegacyParties(save);
	}

	/**
	 * Replace the current party (characters and settings) with a legacy DM Screen party, from
	 * `pGetLegacyParties()`. Undoable.
	 */
	importLegacyParty (candidate) {
		this._assertEditable();
		if (!candidate || !Array.isArray(candidate.characters)) return false;
		const prevChars = this._characters;
		const prevSettings = this._settings;
		const {characters, settings} = this._decode(candidate);
		this._characters = characters;
		this._settings = settings;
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
		this._assertEditable();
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
		this._emit(evt);
	}

	_emit (evt, listeners = this._listeners) {
		for (const fn of [...listeners]) {
			try { fn(evt); } catch (e) { setTimeout(() => { throw e; }); }
		}
	}

	/* ---------- verified storage and roster publication ---------- */

	_setStatus (patch) {
		this._status = {...this._status, ...patch};
		this._emit(this.getPersistenceStatus(), this._persistenceListeners);
	}

	_saveFailed (error) {
		const save = BLOCKING_ERRORS.has(error?.code) ? error.code : "failed";
		this._setStatus({save, share: "idle", error});
		if (this._isLoaded) this._emit({type: "saveError", error});
	}

	_assertEditable () {
		if (!this.canEdit) throw partyError("notOwner", "This party is not editable. Reload it in the editing tab.");
	}

	_checkSession (session) {
		if (session !== this._session || session.owner !== this._getOwnerLock?.()
			|| (session.owner && !isPartyLock(session.owner))) {
			throw partyError("notOwner", "Party editing control changed. Reload the party.");
		}
	}

	async _pWithLock (session, fn) {
		this._checkSession(session);
		if (this._getOwnerLock) {
			if (!session.owner) throw partyError("notOwner", "Only the editing tab can save or share the party.");
			return fn();
		}
		if (!this._locks?.request) throw noLocks();
		return this._locks.request(PARTY_TRACKER_LOCK, {mode: "exclusive"}, fn);
	}

	async _pRead (key) {
		try {
			if (await this._storage.pIsAsyncFake?.()) throw partyError("fake", "Browser storage is temporary. The party was not changed.");
			return await this._storage.pGet(key);
		} catch (cause) {
			if (cause?.code === "fake") throw cause;
			throw partyError("unavailable", "Persistent browser storage could not be read.", cause);
		}
	}

	async _pReadParty () {
		return snapshot(await this._pRead(this._storageKey));
	}

	async _pCommit (session, draft) {
		const base = this._base;
		const next = snapshot({...draft, revision: (base.revision ?? 0) + 1});
		await this._pWithLock(session, async () => {
			const current = await this._pReadParty();
			this._checkSession(session);
			if (current.token !== base.token) throw conflict();
			await this._storage.pSet(this._storageKey, JSON.parse(next.token));
			const verified = await this._pReadParty();
			this._checkSession(session);
			if (verified.token !== next.token) throw partyError("failed", "Could not verify the saved party. Check storage before retrying.");
			this._base = verified;
		});
	}

	/** Coalesce edits, but never let a later edit change the snapshot being verified. */
	_requestSave () {
		const session = this._session;
		this._cancelPublish();
		this._isSaveDirty = true;
		this._pSaving ||= Promise.resolve().then(async () => {
			try {
				while (this._isSaveDirty) {
					this._isSaveDirty = false;
					this._checkSession(session);
					await this._pCommit(session, this.getSaveableState());
					this._checkSession(session);
					if (this._isSaveDirty) continue;
					if (this._roster) this._schedulePublish();
					this._setStatus({save: "saved", dirty: false, share: this._roster ? "pending" : "idle"});
				}
			} catch (error) {
				if (session === this._session) this._saveFailed(error);
			} finally {
				this._pSaving = null;
			}
		});
		if (this._status.save !== "saving") this._setStatus({save: "saving", share: "idle", dirty: true, error: null});
	}

	_cancelPublish () {
		if (this._publishTimer != null) clearTimeout(this._publishTimer);
		this._publishTimer = null;
	}

	_schedulePublish () {
		this._cancelPublish();
		const timer = this._publishTimer = setTimeout(() => {
			if (timer !== this._publishTimer) return;
			this._publishTimer = null;
			void this.pFlush();
		}, this._publishDelayMs);
	}

	/** A delayed publish must not replace a newer tab's roster, even on flush or retry. */
	_pPublish () {
		if (this._pPublishing) return this._pPublishing;
		const session = this._session;
		const base = this._base;
		const isPending = () => session === this._session && base === this._base && this._status.share === "pending";
		this._pPublishing = this._pWithLock(session, async () => {
			const current = await this._pReadParty();
			if (!isPending()) return;
			this._checkSession(session);
			if (current.token !== base.token) throw conflict();
			this._publishSnapshot(JSON.parse(base.token));
			if (isPending()) this._setStatus({share: "shared"});
		}).catch(error => {
			if (!isPending()) return;
			if (["conflict", "notOwner"].includes(error?.code)) this._saveFailed(error);
			else this._setStatus({share: "failed", error});
		}).finally(() => { this._pPublishing = null; });
		return this._pPublishing;
	}

	_publishSnapshot (saved) {
		const {envelope, isMissing} = this._roster.readForWrite();
		if (!saved.characters.length) {
			if (!isMissing && !this._roster.clear()) throw new Error("The saved party could not be cleared from the shared roster.");
			return;
		}
		const env = buildEnvelope(saved.characters.map(c => Ser.deserialize(c)), Ser.deserializeSettings(saved.settings), {now: this._now()});
		if (rosterSig(env) === rosterSig(envelope)) return;
		if (!this._roster.publishEnvelope(env)) throw new Error("The saved party could not be shared.");
	}
}

globalThis.PartyTrackerStore = PartyTrackerStore;

export default PartyTrackerStore;
