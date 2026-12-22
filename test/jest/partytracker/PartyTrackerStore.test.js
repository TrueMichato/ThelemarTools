/**
 * PartyTrackerStore (js/partytracker/partytracker-store.js): the single writer — persistence round-trip,
 * undo for destructive actions, change events, debounced roster publishing, first-run migration from
 * the DM Screen panels (with the injectable chooser), and Character Sheet import de-duplication.
 */

import {jest} from "@jest/globals";
import {PartyTrackerStore, PARTY_TRACKER_STORAGE} from "../../../js/partytracker/partytracker-store.js";
import {createPartyRosterStore, ROSTER_KEY} from "../../../js/partytracker/partytracker-roster.js";
import {PartyTrackerCharacterSerializer as Ser} from "../../../js/dmscreen/partytracker/dmscreen-partytracker-serial.js";

let uidN = 0;
globalThis.CryptUtil = {uid: () => `uid-${++uidN}`};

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

const mkStore = ({storage = new FakeStorageUtil(), chooseParty, publishDelayMs = 50} = {}) => {
	const ls = new FakeLs();
	const roster = createPartyRosterStore({localStorage: ls, BroadcastChannel: null, win: null});
	const store = new PartyTrackerStore({storage, roster, chooseParty, publishDelayMs, now: () => 1_700_000_000_000});
	return {store, storage, roster, ls};
};

afterEach(() => jest.useRealTimers());

describe("persistence", () => {
	test("empty store, nothing to migrate → status empty, nothing written", async () => {
		const {store, storage, ls} = mkStore();
		expect(await store.pInit()).toEqual({status: "empty"});
		await store.pFlush();
		expect(storage.raw(PARTY_TRACKER_STORAGE)).toBeUndefined();
		expect(ls.getItem(ROSTER_KEY)).toBeNull();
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
		jest.advanceTimersByTime(49);
		expect(ls.writes).toBe(writes);
		jest.advanceTimersByTime(1);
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
			hp: {current: 12, max: 45},
			notes: "Owes Bram 5 gp",
			counters: [{name: "Luck", current: 1, max: 3}],
			characterSheetId: "cs-1",
		});

		await store.pFlush();
		expect(roster.get().characters[0]).toMatchObject({id: first.id, characterSheetId: "cs-1", initiativeBonus: 5});

		store.undo();
		expect(store.getCharacter(first.id).name).toBe("Kira");
	});

	test("a different sheet with the same name is a new character unless a name match is confirmed", async () => {
		const {store} = mkStore();
		await store.pInit();
		store.importCharacterSheet(csExport({id: undefined}));
		expect(store.findImportMatch(csExport({id: "cs-2"}))).toMatchObject({matchedBy: "name", name: "Kira"});
		expect(store.importCharacterSheet(csExport({id: "cs-2"})).status).toBe("added");
		expect(store.getCharacters()).toHaveLength(2);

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
