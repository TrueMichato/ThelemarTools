/**
 * PartyTrackerStore (js/partytracker/partytracker-store.js): the single writer — persistence round-trip,
 * undo for destructive actions, change events, debounced roster publishing, first-run migration from
 * the DM Screen panels (with the injectable chooser), and Character Sheet import de-duplication.
 */

import {jest} from "@jest/globals";
import "../../../js/parser.js";
import "../../../js/utils.js";
import {PartyTrackerStore, PARTY_TRACKER_LOCK, PARTY_TRACKER_STORAGE} from "../../../js/partytracker/partytracker-store.js";
import {createPartyRosterStore, ROSTER_KEY} from "../../../js/partytracker/partytracker-roster.js";
import {PartyTrackerCharacterSerializer as Ser} from "../../../js/dmscreen/partytracker/dmscreen-partytracker-serial.js";

/* ---------- fakes ---------- */

class FakeStorageUtil {
	constructor (init = {}) {
		this.map = new Map(Object.entries(init).map(([k, v]) => [k, JSON.stringify(v)]));
		this.sets = 0;
	}
	async pGet (k) { return this.map.has(k) ? JSON.parse(this.map.get(k)) : null; }
	async pSet (k, v) { this.sets++; this.map.set(k, JSON.stringify(v)); }
	raw (k) { return this.map.has(k) ? JSON.parse(this.map.get(k)) : undefined; }
}
class FakeLs {
	constructor () { this.map = new Map(); this.writes = 0; }
	getItem (k) { return this.map.has(k) ? this.map.get(k) : null; }
	setItem (k, v) { this.writes++; this.map.set(k, `${v}`); }
	removeItem (k) { this.map.delete(k); }
}

const PT = 22;
const ptPanel = (characters, settings = {et: true, exr: "thelemar"}) => ({t: PT, r: "Party Tracker", s: {settings, characters}});
const dmSave = (...panels) => ({sla: "1", sls: {1: {n: "Main", ps: panels, ex: []}}});

const csExport = (over = {}) => ({
	id: "cs-1",
	name: "Kira",
	race: {name: "Elf"},
	classes: [{name: "Ranger", level: 5, source: "XPHB"}],
	abilities: {str: 12, dex: 16, con: 14, int: 10, wis: 14, cha: 8},
	hp: {current: 30, max: 40, temp: 0},
	skillProficiencies: {survival: 1},
	...over,
});

class FakeLocks {
	_tail = Promise.resolve();
	request = jest.fn((name, {mode}, fn) => {
		const result = this._tail.then(() => fn({name, mode}));
		this._tail = result.catch(() => {});
		return result;
	});
}

const mkStore = ({storage = new FakeStorageUtil(), ls = new FakeLs(), locks = new FakeLocks(), chooseParty, publishDelayMs = 50, getOwnerLock} = {}) => {
	const roster = createPartyRosterStore({localStorage: ls, BroadcastChannel: null, win: null});
	const store = new PartyTrackerStore({storage, roster, locks, getOwnerLock, chooseParty, publishDelayMs, now: () => 1_700_000_000_000});
	return {store, storage, roster, ls, locks};
};

const party = () => ({
	v: 1,
	settings: {},
	characters: [{id: "a", n: "Rowan", hp: {c: 54, m: 54}}, {id: "b", n: "Mira", hp: {c: 31, m: 31}}],
});
const mkParty = () => mkStore({storage: new FakeStorageUtil({[PARTY_TRACKER_STORAGE]: party()})});
const durableHp = storage => storage.raw(PARTY_TRACKER_STORAGE).characters.map(c => c.hp.c);
const sharedHp = roster => roster.get()?.characters.map(c => c.hp.current);

afterEach(() => jest.useRealTimers());

describe("accepted party snapshots", () => {
	test("attendance saves and publishes every identity, survives reload, and undo/return keep all details", async () => {
		const {store, storage, roster} = mkParty();
		await store.pInit();
		store.updateCharacter("a", {notes: "Keep this", characterSheetId: "sheet-a", counters: [{name: "Arrows", current: 7, max: 20}]});
		await store.pFlush();
		const before = store.getCharacter("a");
		expect(before.isPresent).toBe(true);
		expect(store.setAttendance("a", false)).toBe(true);
		expect(store.setAttendance("a", false)).toBe(false);
		expect(store.getPresentCharacters().map(c => c.id)).toEqual(["b"]);
		expect(await store.pFlush()).toMatchObject({save: "saved", share: "shared"});
		expect(storage.raw(PARTY_TRACKER_STORAGE).characters[0].pr).toBe(false);
		expect(roster.get().characters[0]).toMatchObject({id: "a", characterSheetId: "sheet-a", isPresent: false});
		store.undo();
		expect(store.getCharacter("a")).toEqual(before);
		store.setAttendance("a", false);
		store.setAttendance("b", false);
		await store.pFlush();
		expect(roster.get()).not.toBeNull();
		expect(roster.get().characters.every(c => c.isPresent === false)).toBe(true);
		await store.pInit();
		expect(store.getPresentCharacters()).toEqual([]);
		expect(store.getCharacter("a")).toEqual({...before, isPresent: false});
		store.setAttendance("a", true);
		await store.pFlush();
		expect(store.getCharacter("a")).toEqual(before);
	});

	test("re-import cannot reactivate an absent member, even when replacing combat", async () => {
		const {store} = mkParty();
		await store.pInit();
		const {id} = store.importCharacterSheet(csExport());
		store.setAttendance(id, false);
		const before = store.getCharacter(id);
		const result = store.importCharacterSheet(csExport({hp: {current: 20, max: 40, temp: 0}}), {replaceCombat: true});
		expect(result).toMatchObject({id, status: "updated"});
		expect(store.getCharacter(id)).toMatchObject({id, characterSheetId: before.characterSheetId, isPresent: false, hp: {current: 20}});
	});

	test("attendance obeys editor ownership and failed saves never publish the draft", async () => {
		const {store, storage, roster} = mkParty();
		await store.pInit();
		jest.spyOn(storage, "pSet").mockRejectedValueOnce(new Error("quota"));
		store.setAttendance("a", false);
		expect(await store.pFlush()).toMatchObject({save: "failed", dirty: true});
		expect(roster.get().characters[0].isPresent).toBe(true);
		await store.pRetry();
		expect(roster.get().characters[0].isPresent).toBe(false);
		const viewer = mkStore({storage, getOwnerLock: () => null}).store;
		await viewer.pInit();
		expect(() => viewer.setAttendance("a", true)).toThrow();
	});

	test("a stale second tab cannot undo Rowan's damage while damaging Mira", async () => {
		const a = mkParty();
		const b = mkStore(a);
		await a.store.pInit();
		await b.store.pInit();
		a.store.applyDamage("a", 7);
		await a.store.pFlush();
		expect(durableHp(a.storage)).toEqual([47, 31]);
		b.store.applyDamage("b", 5);
		const result = await b.store.pFlush();
		expect(durableHp(a.storage)).toEqual([47, 31]);
		expect(sharedHp(a.roster)).toEqual([47, 31]);
		expect(result).toMatchObject({save: "conflict", dirty: true, canEdit: false});
		expect(b.store.getCharacter("b").hp.current).toBe(26); // unsaved draft, not silently discarded
		await b.store.pInit();
		b.store.applyDamage("b", 5);
		await b.store.pFlush();
		expect(durableHp(a.storage)).toEqual([47, 26]);
		expect(sharedHp(a.roster)).toEqual([47, 26]);
	});

	test("a rejected save cannot publish; explicit retry saves the draft before sharing", async () => {
		const {store, storage, roster} = mkParty();
		await store.pInit();
		const error = new Error("quota");
		jest.spyOn(storage, "pSet").mockRejectedValueOnce(error);
		store.applyDamage("a", 7);
		const result = await store.pFlush();
		expect(durableHp(storage)).toEqual([54, 31]);
		expect(sharedHp(roster)).toEqual([54, 31]);
		expect(result).toMatchObject({save: "failed", dirty: true, error});
		expect(await store.pRetry()).toMatchObject({save: "saved", share: "shared", dirty: false, revision: 1});
		expect(durableHp(storage)).toEqual([47, 31]);
		expect(sharedHp(roster)).toEqual([47, 31]);
	});

	test("a rejected read is not a first run and cannot clear a good roster", async () => {
		const {store, storage, roster} = mkParty();
		roster.publish([Ser.deserialize(party().characters[0])], {});
		const get = jest.spyOn(storage, "pGet").mockRejectedValueOnce(new Error("blocked"));
		await expect(store.pInit()).rejects.toMatchObject({code: "unavailable"});
		await store.pFlush();
		expect(sharedHp(roster)).toEqual([54]);
		expect(get).toHaveBeenCalledTimes(1);
		expect(storage.sets).toBe(0);
		expect(store.isLoaded).toBe(false);
		expect(store.getPersistenceStatus()).toMatchObject({save: "unavailable", canEdit: false});
		await store.pInit();
		expect(sharedHp(roster)).toEqual([54, 31]);
	});

	test.each([
		["unknown version", {...party(), v: 2}],
		["malformed revision", {...party(), revision: -1}],
		["missing characters", {v: 1}],
		["invalid character", {characters: [null]}],
		["undecodable character", {characters: [{id: "a", cl: "bad"}]}],
		["bad settings", {...party(), settings: []}],
		["primitive", false],
	])("%s is invalid, not a missing party", async (label, value) => {
		const storage = new FakeStorageUtil({[PARTY_TRACKER_STORAGE]: value, DMSCREEN_STORAGE: dmSave(ptPanel([{n: "Old"}]))});
		const {store, roster} = mkStore({storage});
		const previous = roster.publish([Ser.deserialize(party().characters[0])], {});
		await expect(store.pInit()).rejects.toMatchObject({code: "invalid"});
		expect(store.getPersistenceStatus()).toMatchObject({save: "invalid", canEdit: false});
		expect(() => store.addCharacter()).toThrow();
		expect(storage.sets).toBe(0);
		expect(roster.get()).toEqual(previous);
	});

	test("temporary StorageUtil and unavailable Web Locks cannot save, migrate, or publish", async () => {
		const {store, storage, roster, ls} = mkParty();
		storage.pIsAsyncFake = jest.fn().mockResolvedValue(true);
		await expect(store.pInit()).rejects.toMatchObject({code: "fake"});
		expect(store.getPersistenceStatus()).toMatchObject({save: "fake", canEdit: false});
		storage.pIsAsyncFake.mockResolvedValue(false);
		const unsupported = mkStore({storage, ls, locks: null, getOwnerLock: () => null}).store;
		await unsupported.pInit();
		expect(unsupported.getCharacters()).toHaveLength(2);
		expect(unsupported.canEdit).toBe(false);
		expect(() => unsupported.applyDamage("a", 7)).toThrow();
		const standalone = mkStore({storage, ls, locks: null}).store;
		await standalone.pInit();
		expect(standalone.getPersistenceStatus()).toMatchObject({save: "unavailable", share: "idle", canEdit: false});
		expect(() => standalone.applyDamage("a", 7)).toThrow();
		expect(storage.sets).toBe(0);
		expect(roster.get()).toBeNull();
	});

	describe("editing grant", () => {
		const grant = () => ({name: PARTY_TRACKER_LOCK, mode: "exclusive"});

		test("followers only read, and a fresh owner reloads before editing without a nested request", async () => {
			let owner = null;
			const storage = new FakeStorageUtil({DMSCREEN_STORAGE: dmSave(ptPanel([{id: "a", n: "Old"}]))});
			const {store, roster, locks} = mkStore({storage, getOwnerLock: () => owner});
			const get = jest.spyOn(storage, "pGet");
			await store.pInit();
			expect(get.mock.calls).toEqual([[PARTY_TRACKER_STORAGE]]);
			expect(store.canEdit).toBe(false);
			expect(() => store.importLegacyParty(party())).toThrow();
			await storage.pSet(PARTY_TRACKER_STORAGE, party());
			await store.pInit();
			expect(store.getCharacters()).toHaveLength(2);
			expect(roster.get()).toBeNull();
			expect(() => store.applyDamage("a", 7)).toThrow();
			owner = grant();
			expect(store.canEdit).toBe(false);
			await store.pInit();
			expect(store.canEdit).toBe(true);
			store.applyDamage("a", 7);
			expect(await store.pFlush()).toMatchObject({save: "saved", share: "shared", revision: 1});
			expect(sharedHp(roster)).toEqual([47, 31]);
			expect(locks.request).not.toHaveBeenCalled();
		});

		test("replacing a grant while a comparison is pending fences the old callback", async () => {
			let owner = grant();
			const {store, storage, roster} = mkStore({...mkParty(), getOwnerLock: () => owner});
			await store.pInit();
			const read = Promise.withResolvers();
			const started = Promise.withResolvers();
			jest.spyOn(storage, "pGet").mockImplementationOnce(() => { started.resolve(); return read.promise; });
			store.applyDamage("a", 7);
			await started.promise;
			owner = grant();
			read.resolve(party());
			expect(await store.pFlush()).toMatchObject({save: "notOwner", dirty: true, canEdit: false});
			expect(storage.sets).toBe(0);
			expect(sharedHp(roster)).toEqual([54, 31]);
			expect(() => store.undo()).toThrow();
		});

		test("loss of ownership between acceptance and debounce prevents an old share", async () => {
			jest.useFakeTimers();
			let owner = grant();
			const {store, storage, roster} = mkStore({...mkParty(), getOwnerLock: () => owner});
			await store.pInit();
			store.applyDamage("a", 7);
			await jest.advanceTimersByTimeAsync(1);
			expect(durableHp(storage)).toEqual([47, 31]);
			owner = null;
			await jest.advanceTimersByTimeAsync(100);
			expect(sharedHp(roster)).toEqual([54, 31]);
			expect(store.getPersistenceStatus()).toMatchObject({save: "notOwner", dirty: false, canEdit: false});
			await store.pInit();
			expect(store.getCharacter("a").hp.current).toBe(47);
			expect(sharedHp(roster)).toEqual([54, 31]);
		});
	});

	test("simultaneous writers serialize the compare, write and verification inside the same lock", async () => {
		const a = mkParty();
		const b = mkStore(a);
		await Promise.all([a.store.pInit(), b.store.pInit()]);
		const calls = [];
		const get = a.storage.pGet.bind(a.storage);
		const set = a.storage.pSet.bind(a.storage);
		let held = false;
		const request = a.locks.request.getMockImplementation();
		a.locks.request.mockImplementation((name, options, fn) => request(name, options, async () => {
			held = true;
			try { return await fn(); } finally { held = false; calls.push("release"); }
		}));
		a.storage.pGet = k => { calls.push(held ? "read" : "unlocked"); return get(k); };
		a.storage.pSet = (k, v) => { calls.push(held ? "write" : "unlocked"); return set(k, v); };
		a.store.applyDamage("a", 7);
		b.store.applyDamage("b", 5);
		const results = await Promise.all([a.store.pFlush(), b.store.pFlush()]);
		expect(results.map(r => r.save).sort()).toEqual(["conflict", "saved"]);
		expect(calls.slice(0, 4)).toEqual(["read", "write", "read", "release"]);
		expect(calls).not.toContain("unlocked");
		expect(a.locks.request).toHaveBeenCalledWith(PARTY_TRACKER_LOCK, {mode: "exclusive"}, expect.any(Function));
		expect(a.storage.sets).toBe(1);
		expect(sharedHp(a.roster)).toEqual(durableHp(a.storage));
	});

	test.each(["replace", "remove"])("a dump can %s a revision without authorizing a stale save", async action => {
		const saved = {...party(), revision: 12};
		const {store, storage, roster} = mkStore({storage: new FakeStorageUtil({[PARTY_TRACKER_STORAGE]: saved})});
		await store.pInit();
		expect(store.getPersistenceStatus().revision).toBe(12);
		if (action === "remove") storage.map.delete(PARTY_TRACKER_STORAGE);
		else storage.map.set(PARTY_TRACKER_STORAGE, JSON.stringify({...saved, settings: {et: true}}));
		store.applyDamage("a", 7);
		expect(await store.pFlush()).toMatchObject({save: "conflict"});
		expect(await store.pRetry()).toMatchObject({save: "conflict"});
		expect(storage.sets).toBe(0);
		expect(sharedHp(roster)).toEqual([54, 31]);
	});

	test("a resolved write is not acceptance if the read-back differs at the same revision", async () => {
		const {store, storage, roster} = mkParty();
		await store.pInit();
		jest.spyOn(storage, "pSet").mockImplementationOnce(async (key, value) => {
			value.characters[0].hp.c = 90;
			storage.map.set(key, JSON.stringify(value));
		});
		store.applyDamage("a", 7);
		expect(await store.pFlush()).toMatchObject({save: "failed", dirty: true, revision: 0});
		expect(sharedHp(roster)).toEqual([54, 31]);
		expect(await store.pRetry()).toMatchObject({save: "conflict"});
		expect(durableHp(storage)).toEqual([90, 31]);
	});

	test("changing to temporary storage mid-session blocks save and clear; retry rechecks the durable base", async () => {
		const {store, storage, roster} = mkParty();
		await store.pInit();
		storage.pIsAsyncFake = jest.fn().mockResolvedValueOnce(true).mockResolvedValue(false);
		store.removeCharacter("a");
		store.removeCharacter("b");
		expect(await store.pFlush()).toMatchObject({save: "fake", dirty: true, canEdit: false});
		expect(storage.sets).toBe(0);
		expect(sharedHp(roster)).toEqual([54, 31]);
		expect(await store.pRetry()).toMatchObject({save: "saved", share: "shared", dirty: false});
		expect(durableHp(storage)).toEqual([]);
		expect(roster.get()).toBeNull();
	});

	test("flush waits through in-flight edits and debounce; only the last accepted state is shared", async () => {
		jest.useFakeTimers();
		const {store, storage, roster, ls} = mkParty();
		await store.pInit();
		const started = Promise.withResolvers();
		const finish = Promise.withResolvers();
		const set = storage.pSet.bind(storage);
		jest.spyOn(storage, "pSet").mockImplementationOnce(async (k, value) => {
			started.resolve(value);
			await finish.promise;
			await set(k, value);
		});
		store.applyDamage("a", 7);
		const flushing = store.pFlush();
		const first = await started.promise;
		store.applyDamage("b", 5);
		await jest.advanceTimersByTimeAsync(500);
		expect(first.characters.map(c => c.hp.c)).toEqual([47, 31]);
		expect(sharedHp(roster)).toEqual([54, 31]);
		expect(store.getPersistenceStatus()).toMatchObject({save: "saving", dirty: true});
		finish.resolve();
		expect(await flushing).toMatchObject({save: "saved", revision: 2, share: "shared"});
		expect(sharedHp(roster)).toEqual([47, 26]);
		expect(durableHp(storage)).toEqual([47, 26]);
		await jest.advanceTimersByTimeAsync(500);
		expect(ls.writes).toBe(2);
	});

	test("a delayed clear cannot erase another writer's newer party", async () => {
		jest.useFakeTimers();
		const a = mkParty();
		await a.store.pInit();
		a.store.removeCharacter("a");
		a.store.removeCharacter("b");
		await jest.advanceTimersByTimeAsync(1);
		expect(durableHp(a.storage)).toEqual([]);
		const b = mkStore(a);
		await b.store.pInit();
		b.store.addCharacter({name: "New", hp: {current: 20, max: 20}});
		await b.store.pFlush();
		await jest.advanceTimersByTimeAsync(100);
		expect(sharedHp(a.roster)).toEqual([20]);
		expect(a.store.getPersistenceStatus()).toMatchObject({save: "conflict", dirty: false});
	});
});

describe("persistence", () => {
	test("empty store, nothing to migrate → status empty, nothing written", async () => {
		const {store, storage, ls} = mkStore();
		expect(await store.pInit()).toEqual({status: "empty"});
		expect(await store.pFlush()).toMatchObject({save: "missing", revision: null, share: "idle"});
		expect(storage.raw(PARTY_TRACKER_STORAGE)).toBeUndefined();
		expect(ls.getItem(ROSTER_KEY)).toBeNull();
	});

	test("an ordinary missing save is not permission to clear the last shared roster", async () => {
		const {store, roster} = mkStore();
		const previous = roster.publish([Ser.deserialize(party().characters[0])], {});
		await store.pInit();
		expect(await store.pFlush()).toMatchObject({save: "missing", share: "idle"});
		expect(roster.get()).toEqual(previous);
	});

	test("round-trip: what one store saves, a fresh store loads (compressed panel format)", async () => {
		const {store, storage} = mkStore();
		await store.pInit();
		const id = store.addCharacter({name: "Aria", abilities: {dex: 16}, hp: {current: 20, max: 20, temp: 0}, characterSheetId: "cs-a"});
		store.addCondition(id, {name: "Poisoned", source: "XPHB"});
		store.setExhaustion(id, 3);
		store.setSettings({enableTgtt: true, exhaustionRules: "2024"});
		await store.pFlush();

		const saved = storage.raw(PARTY_TRACKER_STORAGE);
		expect(saved).toMatchObject({v: 1, settings: {et: true, exr: "2024"}});
		expect(saved.characters[0]).toMatchObject({id, n: "Aria", exh: 3, csid: "cs-a", cnd: [{n: "Poisoned", s: "XPHB"}]});

		const {store: again} = mkStore({storage});
		expect(await again.pInit()).toEqual({status: "loaded"});
		expect(again.getCharacters()).toEqual(store.getCharacters());
		expect(again.getSettings()).toMatchObject({enableTgtt: true, exhaustionRules: "2024"});
	});

	test("the initiative bonus survives a save and a reload (serializer round trip)", async () => {
		const {store, storage} = mkStore();
		await store.pInit();
		const id = store.addCharacter({name: "Aria", abilities: {dex: 16}});
		store.updateCharacter(id, {bonuses: {...store.getCharacter(id).bonuses, initiative: 4}});
		await store.pFlush();
		expect(storage.raw(PARTY_TRACKER_STORAGE).characters[0].bon).toMatchObject({initiative: 4});

		const {store: again} = mkStore({storage});
		await again.pInit();
		expect(again.getCharacter(id).bonuses).toMatchObject({initiative: 4, skills: {}, saves: {}, passives: {}});
		expect(Ser.deserialize(Ser.serialize(again.getCharacter(id))).bonuses.initiative).toBe(4);
	});

	test("loads an old panel-shaped save (no v, no csid) with defaults", async () => {
		const storage = new FakeStorageUtil({[PARTY_TRACKER_STORAGE]: {settings: {et: false}, characters: [{id: "x", n: "Old"}, {id: "x", n: "Dup id"}]}});
		const {store} = mkStore({storage});
		await store.pInit();
		const [a, b] = store.getCharacters();
		expect(a).toMatchObject({id: "x", name: "Old", characterSheetId: null, ac: 10});
		expect(b.id).not.toBe("x"); // duplicate ids are re-issued
		expect(storage.raw(PARTY_TRACKER_STORAGE).characters[1].id).toBe(b.id);
		await store.pInit();
		expect(store.getCharacters()[1].id).toBe(b.id);
		expect(storage.sets).toBe(1);
	});

	test("reads are copies", async () => {
		const {store} = mkStore();
		await store.pInit();
		const id = store.addCharacter({name: "A"});
		store.getCharacter(id).name = "Mutated";
		store.getCharacters()[0].hp.current = 99;
		expect(store.getCharacter(id)).toMatchObject({name: "A", hp: {current: 0}});
	});

	test("saves coalesce: many changes in a row, the last state is stored", async () => {
		const {store, storage} = mkStore();
		await store.pInit();
		const id = store.addCharacter({name: "A", hp: {current: 10, max: 10, temp: 0}});
		for (let i = 0; i < 5; i++) store.applyDamage(id, 1);
		await store.pFlush();
		expect(storage.sets).toBeLessThanOrEqual(2);
		expect(storage.raw(PARTY_TRACKER_STORAGE).characters[0].hp.c).toBe(5);
	});
});

describe("undo", () => {
	let store, a, b;
	beforeEach(async () => {
		({store} = mkStore());
		await store.pInit();
		a = store.addCharacter({name: "Aria", hp: {current: 20, max: 20, temp: 5}});
		b = store.addCharacter({name: "Bram"});
	});

	test("nothing to undo after plain edits", () => {
		store.updateCharacter(a, {notes: "hi"});
		store.applyHealing(a, 1); // already at max: no change, nothing to undo
		expect(store.canUndo()).toBe(false);
		expect(store.undo()).toBeNull();
	});

	test("healing is undoable, including the death saves it reset", () => {
		store.applyDamage(a, 25);
		store.setDeathSaves(a, {success: 1, fail: 2});
		store.applyHealing(a, 6);
		expect(store.getCharacter(a).hp.current).toBe(6);
		expect(store.getCharacter(a).deathSaves).toEqual({success: 0, fail: 0});
		expect(store.peekUndo()).toEqual({type: "heal", label: "6 healing to Aria", id: a});
		store.undo();
		expect(store.getCharacter(a).hp).toEqual({current: 0, max: 20, temp: 0});
		expect(store.getCharacter(a).deathSaves).toEqual({success: 1, fail: 2});
	});

	test("delete → undo restores the character at its position", () => {
		store.removeCharacter(a);
		expect(store.getCharacters().map(c => c.name)).toEqual(["Bram"]);
		expect(store.peekUndo()).toEqual({type: "remove", label: "Delete Aria", id: a});
		expect(store.undo()).toMatchObject({type: "remove", id: a});
		expect(store.getCharacters().map(c => c.id)).toEqual([a, b]);
	});

	test("damage: temp HP absorbs first, floors at 0, undo restores current and temp", () => {
		store.applyDamage(a, 8);
		expect(store.getCharacter(a).hp).toEqual({current: 17, max: 20, temp: 0});
		store.applyDamage(a, 50);
		expect(store.getCharacter(a).hp.current).toBe(0);
		store.undo();
		expect(store.getCharacter(a).hp).toEqual({current: 17, max: 20, temp: 0});
		store.undo();
		expect(store.getCharacter(a).hp).toEqual({current: 20, max: 20, temp: 5});
		expect(store.canUndo()).toBe(false);
	});

	test("setHp lowering HP is undoable; raising it is not", () => {
		store.setHp(a, {current: 25, max: 30});
		expect(store.canUndo()).toBe(false);
		store.setHp(a, {current: 4});
		store.undo();
		expect(store.getCharacter(a).hp).toEqual({current: 25, max: 30, temp: 5});
	});

	test("condition removal → undo puts it back in place", () => {
		store.addCondition(a, "Prone");
		store.addCondition(a, {name: "Poisoned", source: "XPHB"});
		expect(store.addCondition(a, "prone")).toBe(false);
		store.removeCondition(a, "prone");
		expect(store.getCharacter(a).conditions.map(c => c.name)).toEqual(["Poisoned"]);
		store.undo();
		expect(store.getCharacter(a).conditions).toEqual([{name: "Prone", source: null}, {name: "Poisoned", source: "XPHB"}]);
	});

	test("undo is persisted and announced", async () => {
		const events = [];
		store.addChangeListener(e => events.push(e.type));
		store.removeCharacter(b);
		store.undo();
		await store.pFlush();
		expect(events).toEqual(["remove", "undo"]);
		expect(store.getSaveableState().characters.map(c => c.n)).toEqual(["Aria", "Bram"]);
	});

	test("the stack is capped", async () => {
		const {store: s} = mkStore();
		s._undoLimit = 3;
		await s.pInit();
		const id = s.addCharacter({name: "X", hp: {current: 100, max: 100, temp: 0}});
		for (let i = 0; i < 5; i++) s.applyDamage(id, 1);
		let n = 0;
		while (s.undo()) n++;
		expect(n).toBe(3);
		expect(s.getCharacter(id).hp.current).toBe(98);
	});
});

describe("change events and other edits", () => {
	test("listeners hear every change and can unsubscribe", async () => {
		const {store} = mkStore();
		await store.pInit();
		const fn = jest.fn();
		const off = store.addChangeListener(fn);
		const id = store.addCharacter({name: "A"});
		store.updateCharacter(id, c => ({...c, name: "B"}));
		store.setSettings({enableTgtt: true});
		off();
		store.removeCharacter(id);
		expect(fn.mock.calls.map(([e]) => e.type)).toEqual(["add", "update", "settings"]);
		expect(store.updateCharacter("nope", {name: "x"})).toBe(false);
	});

	test("update cannot change the id; move reorders; exhaustion clamps to the rules' max", async () => {
		const {store} = mkStore();
		await store.pInit();
		const a = store.addCharacter({name: "A"});
		const b = store.addCharacter({name: "B"});
		store.updateCharacter(a, {id: "hijack", name: "A2"});
		expect(store.getCharacter(a).name).toBe("A2");
		store.moveCharacter(b, 0);
		expect(store.getCharacters().map(c => c.name)).toEqual(["B", "A2"]);
		store.setExhaustion(a, 99);
		expect(store.getCharacter(a).exhaustionLevel).toBe(10); // Thelemar
		store.setSettings({exhaustionRules: "2024"});
		store.setExhaustion(a, 99);
		expect(store.getCharacter(a).exhaustionLevel).toBe(6);
	});
});

describe("roster publishing", () => {
	test.each(["setItem", "removeItem", "getItem"])("%s failure is a failed share, not a failed save; retry doesn't write the party", async method => {
		const {store, storage, roster, ls} = mkParty();
		await store.pInit();
		const listener = jest.fn();
		const off = store.addPersistenceListener(listener);
		jest.spyOn(ls, method).mockImplementationOnce(() => { throw new Error("blocked"); });
		if (method === "setItem") store.applyDamage("a", 7);
		else {
			store.removeCharacter("a");
			store.removeCharacter("b");
		}
		const result = await store.pFlush();
		expect(result).toMatchObject({save: "saved", share: "failed", dirty: false, revision: 1});
		expect(listener).toHaveBeenLastCalledWith(result);
		expect(sharedHp(roster)).toEqual([54, 31]);
		off();
		expect(await store.pRetry()).toMatchObject({save: "saved", share: "shared", revision: 1, error: null});
		expect(storage.sets).toBe(1);
		expect(sharedHp(roster)).toEqual(method === "setItem" ? [47, 31] : undefined);
		expect(listener).toHaveBeenLastCalledWith(result);
	});

	test("published on load, then debounced after changes", async () => {
		jest.useFakeTimers();
		const storage = new FakeStorageUtil({[PARTY_TRACKER_STORAGE]: {settings: {et: false}, characters: [{id: "a", n: "Aria", ab: {dex: 14}}]}});
		const {store, roster, ls} = mkStore({storage});
		await store.pInit();
		expect(roster.get().characters.map(c => c.name)).toEqual(["Aria"]);
		const writes = ls.writes;

		store.applyDamage("a", 1);
		store.updateCharacter("a", {name: "Aria II"});
		store.addCharacter({name: "Bram"});
		expect(ls.writes).toBe(writes); // nothing yet
		await jest.advanceTimersByTimeAsync(49);
		expect(ls.writes).toBe(writes);
		await jest.advanceTimersByTimeAsync(1);
		expect(ls.writes).toBe(writes + 1); // one publish for three changes

		const env = roster.get();
		expect(env).toMatchObject({v: 1, updatedAt: 1_700_000_000_000, settings: {enableTgtt: false}});
		expect(env.characters.map(c => c.name)).toEqual(["Aria II", "Bram"]);
		expect(env.characters[0]).toMatchObject({id: "a", initiativeBonus: 2, characterSheetId: null});
	});

	test("identical data is not re-published; pFlush publishes at once", async () => {
		const {store, ls, roster} = mkStore({publishDelayMs: 10_000});
		await store.pInit();
		const id = store.addCharacter({name: "A"});
		await store.pFlush();
		expect(roster.get().characters).toHaveLength(1);
		const writes = ls.writes;
		store.updateCharacter(id, {});
		await store.pFlush();
		expect(ls.writes).toBe(writes);
	});

	test("an empty party clears the roster (readers fall back to their own party)", async () => {
		const {store, roster} = mkStore();
		await store.pInit();
		const id = store.addCharacter({name: "A"});
		await store.pFlush();
		expect(roster.get()).not.toBeNull();
		store.removeCharacter(id);
		await store.pFlush();
		expect(roster.get()).toBeNull();
	});
});

describe("migration from the DM Screen", () => {
	test("flush waits for migration verification before the party becomes visible", async () => {
		const storage = new FakeStorageUtil({DMSCREEN_STORAGE: dmSave(ptPanel(party().characters))});
		const {store, roster} = mkStore({storage});
		const started = Promise.withResolvers();
		const finish = Promise.withResolvers();
		const set = storage.pSet.bind(storage);
		jest.spyOn(storage, "pSet").mockImplementationOnce(async (k, v) => {
			started.resolve();
			await finish.promise;
			await set(k, v);
		});
		const init = store.pInit();
		await started.promise;
		const flushing = store.pFlush();
		expect(store.getCharacters()).toEqual([]);
		expect(roster.get()).toBeNull();
		finish.resolve();
		expect(await flushing).toMatchObject({save: "saved", share: "shared", revision: 1});
		expect(await init).toMatchObject({status: "migrated"});
		expect(sharedHp(roster)).toEqual([54, 31]);
	});

	test.each(["read", "choose", "save"])("failed %s cannot save a decline, publish a migration or clear the roster", async phase => {
		const save = dmSave(ptPanel([{id: "a", n: "Aria"}]), ptPanel([{id: "c", n: "Cole"}]));
		const storage = new FakeStorageUtil({DMSCREEN_STORAGE: save});
		const chooseParty = jest.fn().mockResolvedValue("party-1");
		const {store, roster} = mkStore({storage, chooseParty});
		const previous = roster.publish([Ser.deserialize(party().characters[0])], {});
		const error = new Error("blocked");
		if (phase === "read") jest.spyOn(storage, "pGet").mockResolvedValueOnce(null).mockRejectedValueOnce(error);
		if (phase === "choose") chooseParty.mockRejectedValueOnce(error);
		if (phase === "save") jest.spyOn(storage, "pSet").mockRejectedValueOnce(error);
		await expect(store.pInit()).rejects.toThrow();
		await store.pFlush();
		expect(storage.sets).toBe(0);
		expect(roster.get()).toEqual(previous);
		expect(store.isLoaded).toBe(false);
	});

	test("a first-run choice cannot replace a party created while the chooser was open", async () => {
		const storage = new FakeStorageUtil({DMSCREEN_STORAGE: dmSave(ptPanel([{n: "Old A"}]), ptPanel([{n: "Old B"}]))});
		const chooseParty = async candidates => {
			await storage.pSet(PARTY_TRACKER_STORAGE, party());
			return candidates[0];
		};
		const {store, roster} = mkStore({storage, chooseParty});
		await expect(store.pInit()).rejects.toMatchObject({code: "conflict"});
		expect(durableHp(storage)).toEqual([54, 31]);
		expect(roster.get()).toBeNull();
	});

	test("a late chooser response after teardown cannot import or publish", async () => {
		const storage = new FakeStorageUtil({DMSCREEN_STORAGE: dmSave(ptPanel([{n: "Old A"}]), ptPanel([{n: "Old B"}]))});
		const opened = Promise.withResolvers();
		const choice = Promise.withResolvers();
		const {store, roster} = mkStore({storage, chooseParty: () => { opened.resolve(); return choice.promise; }});
		const init = store.pInit();
		await opened.promise;
		const closing = store.pDestroy();
		choice.resolve("party-1");
		await closing;
		await expect(init).rejects.toMatchObject({code: "notOwner"});
		expect(storage.sets).toBe(0);
		expect(roster.get()).toBeNull();
	});

	test("one legacy party: imported with its settings; the DM Screen save is untouched", async () => {
		const save = dmSave(ptPanel([{id: "a", n: "Aria", ab: {dex: 16}}, {id: "b", n: "Bram"}]));
		const storage = new FakeStorageUtil({DMSCREEN_STORAGE: save});
		const chooseParty = jest.fn();
		const {store, roster} = mkStore({storage, chooseParty});
		const res = await store.pInit();
		await store.pFlush();

		expect(res.status).toBe("migrated");
		expect(chooseParty).not.toHaveBeenCalled();
		expect(store.getCharacters().map(c => c.name)).toEqual(["Aria", "Bram"]);
		expect(store.getSettings()).toMatchObject({enableTgtt: true, exhaustionRules: "thelemar"});
		expect(storage.raw(PARTY_TRACKER_STORAGE).characters.map(c => c.id)).toEqual(["a", "b"]);
		expect(storage.raw("DMSCREEN_STORAGE")).toEqual(save);
		expect(roster.get().characters.map(c => c.id)).toEqual(["a", "b"]);
		expect(store.canUndo()).toBe(false);
	});

	test("several parties: the chooser decides (candidate object or id)", async () => {
		const save = dmSave(ptPanel([{id: "a", n: "Aria"}]), ptPanel([{id: "c", n: "Cole"}, {id: "d", n: "Dara"}], {et: false, exr: "2024"}));
		for (const pickId of [true, false]) {
			const storage = new FakeStorageUtil({DMSCREEN_STORAGE: save});
			const chooseParty = jest.fn(async cands => (pickId ? cands[0].id : cands[0]));
			const {store} = mkStore({storage, chooseParty});
			const res = await store.pInit();
			expect(chooseParty).toHaveBeenCalledTimes(1);
			expect(chooseParty.mock.calls[0][0].map(c => c.names)).toEqual([["Aria"], ["Cole", "Dara"]]);
			expect(res).toMatchObject({status: "migrated", candidate: {id: "party-1"}});
			expect(store.getCharacters().map(c => c.name)).toEqual(["Aria"]);
		}
	});

	test("several parties, default chooser: the largest", async () => {
		const save = dmSave(ptPanel([{id: "a", n: "Aria"}]), ptPanel([{id: "c", n: "Cole"}, {id: "d", n: "Dara"}], {et: false, exr: "2024"}));
		const {store} = mkStore({storage: new FakeStorageUtil({DMSCREEN_STORAGE: save})});
		expect((await store.pInit()).status).toBe("migrated");
		expect(store.getCharacters().map(c => c.name)).toEqual(["Cole", "Dara"]);
		expect(store.getSettings().exhaustionRules).toBe("2024");
	});

	test("declined: an empty party is stored so the question is not asked again; import on demand later", async () => {
		const save = dmSave(ptPanel([{id: "a", n: "Aria"}]), ptPanel([{id: "c", n: "Cole"}]));
		const storage = new FakeStorageUtil({DMSCREEN_STORAGE: save});
		const chooseParty = jest.fn(async () => null);
		const {store} = mkStore({storage, chooseParty});
		expect((await store.pInit()).status).toBe("declined");
		await store.pFlush();
		expect(store.getCharacters()).toEqual([]);
		expect(storage.raw(PARTY_TRACKER_STORAGE)).toMatchObject({characters: []});

		const {store: again} = mkStore({storage, chooseParty});
		expect((await again.pInit()).status).toBe("loaded");
		expect(chooseParty).toHaveBeenCalledTimes(1);

		const cands = await again.pGetLegacyParties();
		again.importLegacyParty(cands[1]);
		expect(again.getCharacters().map(c => c.name)).toEqual(["Cole"]);
		again.undo();
		expect(again.getCharacters()).toEqual([]);
		expect(storage.raw("DMSCREEN_STORAGE")).toEqual(save);
	});

	test("an existing store never migrates", async () => {
		const storage = new FakeStorageUtil({
			[PARTY_TRACKER_STORAGE]: {settings: {}, characters: []},
			DMSCREEN_STORAGE: dmSave(ptPanel([{id: "a", n: "Aria"}])),
		});
		const {store} = mkStore({storage});
		expect((await store.pInit()).status).toBe("loaded");
		expect(store.getCharacters()).toEqual([]);
	});
});

describe("Character Sheet import", () => {
	test("a retry refreshes only calculated values, preserving the live character and edits through save and undo", async () => {
		const {store, storage, roster} = mkStore();
		await store.pInit();
		const sheet = csExport({inventory: [{name: "Not in the party save", weight: 2}]});
		const {id} = store.importCharacterSheet(sheet);
		await store.pFlush();
		const saved = storage.raw(PARTY_TRACKER_STORAGE);
		expect(JSON.stringify(saved)).not.toContain("Not in the party save");
		expect(saved.characters[0]).toMatchObject({ist: "estimated", ish: expect.stringMatching(/^[a-f0-9]{32}$/)});
		expect(roster.get().characters[0]).toMatchObject({importStatus: "estimated", id, characterSheetId: sheet.id});
		expect(roster.get().characters[0]).not.toHaveProperty("estimateHash");

		await store.pInit();
		store.setHp(id, {current: 0, temp: 6});
		store.setDeathSaves(id, {success: 1, fail: 2});
		store.addCondition(id, "Poisoned");
		store.setExhaustion(id, 2);
		store.updateCharacter(id, c => ({
			...c,
			name: "Kira at the table",
			player: "P",
			notes: "Owes Bram 5 gp",
			journeyActions: 3,
			currentWeight: 17,
			powerfulBuild: true,
			bonuses: {initiative: 2, skills: {survival: 1}},
			overrides: {skillBonuses: {stealth: 8}},
			diseases: [{name: "Fever"}],
			counters: [{name: "Luck", current: 1, max: 3}],
			speed: {...c.speed, walk: 20},
			abilities: {...c.abilities, str: 18},
		}));
		const live = store.getCharacter(id);
		const derived = {ac: 18, hpMax: 46, speed: {walk: 45, climb: 30}, abilities: {str: 17, dex: 18}, skills: {arcana: 5}};
		expect(store.retryCalculation(id, sheet, {derived})).toEqual({id, status: "calculated"});
		const expected = {
			...live,
			importStatus: "calculated",
			estimateHash: null,
			ac: 18,
			hp: {...live.hp, max: 46},
			speed: {...live.speed, climb: 30},
			abilities: {...live.abilities, dex: 18},
			sheetBonuses: {...live.sheetBonuses, skills: {arcana: 5}},
		};
		expect(store.getCharacter(id)).toEqual(expected);
		await store.pFlush();
		expect(storage.raw(PARTY_TRACKER_STORAGE).characters[0]).not.toHaveProperty("ish");
		expect(roster.get().characters[0]).toMatchObject({id, characterSheetId: sheet.id, importStatus: "calculated", hp: expected.hp, skillBonuses: {arcana: 5}});
		store.updateCharacter(id, {notes: "Newer note"});
		store.undo();
		expect(store.getCharacter(id)).toEqual({...live, notes: "Newer note"});
	});

	test("a retry cannot replace another snapshot or edited AC and max HP", async () => {
		const {store} = mkStore();
		await store.pInit();
		const sheet = csExport({id: undefined});
		const {id} = store.importCharacterSheet(sheet);
		store.updateCharacter(id, {ac: 16});
		store.setHp(id, {max: 37});
		const derived = {ac: 19, hpMax: 46, speed: {climb: 30}};
		expect(store.retryCalculation(id, {...sheet, abilities: {...sheet.abilities, dex: 18}}, {derived}).status).toBe("mismatch");
		expect(store.getCharacter(id).importStatus).toBe("estimated");
		expect(store.retryCalculation(id, sheet, {derived}).status).toBe("calculated");
		expect(store.getCharacter(id)).toMatchObject({id, characterSheetId: null, ac: 16, hp: {max: 37}, speed: {climb: 30}});
	});

	test.each([undefined, "calculated", "bogus"])("a failed import cannot replace legacy or calculated data (ist: %s)", async ist => {
		const char = {id: "roster", n: "Kira", csid: "cs-1", ist, ac: 19, sb: {skills: {arcana: 5}}, hp: {c: 12, m: 40}};
		const {store, storage, roster} = mkStore({storage: new FakeStorageUtil({[PARTY_TRACKER_STORAGE]: {characters: [char]}})});
		await store.pInit();
		const before = store.getCharacter("roster");
		expect(before.importStatus).toBe(ist === "calculated" ? "calculated" : "unknown");
		expect(store.importCharacterSheet(csExport()).status).toBe("kept");
		expect(store.importCharacterSheet(csExport({id: undefined}), {replaceNameMatch: true}).status).toBe("kept");
		await store.pFlush();
		expect(store.getCharacters()).toEqual([before]);
		expect(store.canUndo()).toBe(false);
		expect(storage.sets).toBe(0);
		expect(roster.get().characters[0]).toMatchObject({importStatus: before.importStatus, ac: 19, skillBonuses: {arcana: 5}});
	});

	test("keeps the Character Sheet id; re-importing the same sheet updates in place and keeps PT fields", async () => {
		const {store, roster} = mkStore();
		await store.pInit();
		const first = store.importCharacterSheet(csExport());
		expect(first).toMatchObject({status: "added", matchedBy: null});
		expect(store.getCharacter(first.id).characterSheetId).toBe("cs-1");

		store.updateCharacter(first.id, {notes: "Owes Bram 5 gp", counters: [{name: "Luck", current: 1, max: 3}], bonuses: {skills: {}, saves: {}, passives: {}, initiative: 2}});
		const again = store.importCharacterSheet(csExport({name: "Kira Ashvale", hp: {current: 12, max: 45, temp: 0}}));
		expect(again).toEqual({id: first.id, status: "updated", matchedBy: "characterSheetId"});

		const [kira, ...rest] = store.getCharacters();
		expect(rest).toEqual([]);
		expect(kira).toMatchObject({
			id: first.id,
			name: "Kira Ashvale",
			hp: {current: 30, max: 45},
			notes: "Owes Bram 5 gp",
			counters: [{name: "Luck", current: 1, max: 3}],
			characterSheetId: "cs-1",
		});

		await store.pFlush();
		expect(roster.get().characters[0]).toMatchObject({id: first.id, characterSheetId: "cs-1", initiativeBonus: 5});

		store.undo();
		expect(store.getCharacter(first.id).name).toBe("Kira");
	});

	test.each([false, true])("a confirmed import updates the build once and preserves DM fields (replaceCombat: %s)", async replaceCombat => {
		const {store, roster, storage} = mkStore();
		await store.pInit();
		const sheet = csExport();
		const {id} = store.importCharacterSheet(sheet, {derived: {ac: 13}});
		store.updateCharacter(id, {
			hp: {current: 23, max: 40, temp: 5},
			conditions: [{name: "Poisoned", source: "PHB"}],
			exhaustionLevel: 2,
			deathSaves: {success: 1, fail: 2},
			notes: "Owes Bram 5 gp",
			player: "P",
			powerfulBuild: true,
			journeyActions: 3,
			counters: [{name: "Luck", current: 1, max: 3}],
			diseases: [{name: "Fever"}],
			bonuses: {skills: {survival: 1}, initiative: 2},
			overrides: {skillBonuses: {stealth: 8}},
		});
		await store.pFlush();
		const live = store.getCharacter(id);
		const writes = storage.sets;
		const derived = {hpMax: 46, ac: 18, initiative: 6};
		const expectedMatch = store.findImportMatch(sheet, {derived});
		expect(expectedMatch).toMatchObject({id, live: {hp: live.hp}, file: {hp: {current: 30, max: 46}}, hasConflict: true});
		expect(store.importCharacterSheet(sheet, {expectedMatch, derived, replaceCombat})).toMatchObject({id, status: "updated"});
		const expected = {
			...live,
			ac: 18,
			sheetBonuses: {...live.sheetBonuses, initiative: 3},
			hp: {...(replaceCombat ? sheet.hp : live.hp), max: 46},
			conditions: replaceCombat ? [] : live.conditions,
			exhaustionLevel: replaceCombat ? 0 : 2,
		};
		expect(store.getCharacters()).toEqual([expected]);
		await store.pFlush();
		expect(storage.sets).toBe(writes + 1);
		expect(roster.get().characters).toMatchObject([{id, hp: expected.hp, conditions: expected.conditions, exhaustion: expected.exhaustionLevel}]);
		expect(store.undo()).toMatchObject({id, type: "reimport"});
		expect(store.canUndo()).toBe(false);
		expect(store.getCharacters()).toEqual([live]);
		await store.pFlush();
		expect(roster.get().characters).toMatchObject([{id, hp: live.hp, conditions: live.conditions, exhaustion: 2}]);
	});

	test("neither current HP nor the file's HP is silently capped at a lower derived max", async () => {
		const {store, storage} = mkStore();
		await store.pInit();
		const sheet = csExport();
		const {id} = store.importCharacterSheet(sheet);
		store.updateCharacter(id, {hp: {current: 23, max: 40, temp: 4}});
		await store.pFlush();
		const before = store.getCharacter(id);
		const writes = storage.sets;
		const derived = {hpMax: 20};
		const expectedMatch = store.findImportMatch(sheet, {derived});
		expect(expectedMatch.file.hp).toEqual({current: 30, max: 20, temp: 0});
		for (const replaceCombat of [false, true]) {
			expect(store.importCharacterSheet(sheet, {derived, expectedMatch, replaceCombat}).status).toBe("needsHpChoice");
		}
		await store.pFlush();
		expect(store.getCharacter(id)).toEqual(before);
		expect(store.canUndo()).toBe(false);
		expect(storage.sets).toBe(writes);
		expect(store.importCharacterSheet(sheet, {derived, expectedMatch, reduceHp: true}).status).toBe("updated");
		expect(store.getCharacter(id).hp).toEqual({current: 20, max: 20, temp: 4});
		store.undo();
		expect(store.getCharacter(id)).toEqual(before);
	});

	test("a different sheet with the same name is a new character unless a name match is confirmed", async () => {
		const {store} = mkStore();
		await store.pInit();
		store.importCharacterSheet(csExport({id: undefined}));
		expect(store.findImportMatch(csExport({id: "cs-2"}))).toMatchObject({matchedBy: "name", name: "Kira"});
		expect(store.importCharacterSheet(csExport({id: "cs-2"})).status).toBe("added");
		expect(store.getCharacters()).toHaveLength(2);
		store.undo();
		expect(store.getCharacters()).toMatchObject([{characterSheetId: null}]);

		const {store: s2} = mkStore();
		await s2.pInit();
		s2.importCharacterSheet(csExport({id: undefined}));
		expect(s2.importCharacterSheet(csExport({id: "cs-2"}), {replaceNameMatch: true})).toMatchObject({status: "updated", matchedBy: "name"});
		expect(s2.getCharacters()).toHaveLength(1);
		expect(s2.getCharacters()[0].characterSheetId).toBe("cs-2");
	});

	test("invalid exports throw and change nothing", async () => {
		const {store} = mkStore();
		await store.pInit();
		expect(() => store.importCharacterSheet({name: "x"})).toThrow(/abilities/);
		expect(store.getCharacters()).toEqual([]);
	});
});

describe("Ser round-trip of the new key", () => {
	test("characterSheetId ↔ csid; absent → null and omitted", () => {
		expect(Ser.deserialize({id: "a"}).characterSheetId).toBeNull();
		expect(Ser.serialize(Ser.deserialize({id: "a"})).csid).toBeUndefined();
		expect(Ser.serialize(Ser.deserialize({id: "a", csid: "cs-9"})).csid).toBe("cs-9");
	});
});
