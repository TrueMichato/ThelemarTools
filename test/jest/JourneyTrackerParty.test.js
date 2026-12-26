/**
 * Journey Tracker party adapter (js/journeytracker/journeytracker-party.js): the Party Tracker roster, read through
 * PartyRosterStore (raw localStorage "partyRoster.v1" + BroadcastChannel "party-roster"), mapped into engine players,
 * with a manual party when there is no roster. The adapter's `rosterStore` option is the seam: most tests pass a real
 * createPartyRosterStore() bound to fake storage, channel and window; the seam tests pass a bare fake.
 */

import {
	parseEnvelope,
	mapCharacter,
	mapRoster,
	mapManual,
	distinctShorts,
	createPartyAdapter,
	ROSTER_KEY,
	ROSTER_CHANNEL,
	MANUAL_KEY,
} from "../../js/journeytracker/journeytracker-party.js";
import {jest} from "@jest/globals";
import {JourneyEngine, createJourneyState} from "../../js/journeytracker/journeytracker-engine.js";
import {createPartyRosterStore, PartyRosterStore} from "../../js/partytracker/partytracker-roster.js";

/* ---------- Fixtures (literals, so arrays live in the test realm) ---------- */

const kira = () => ({
	id: "c-kira",
	name: "Kira Ashvale",
	classes: [{name: "Ranger", source: "XPHB", level: 5}],
	abilities: {str: 12, dex: 16, con: 14, int: 10, wis: 16, cha: 8},
	abilityMods: {str: 1, dex: 3, con: 2, int: 0, wis: 3, cha: -1},
	profBonus: 3,
	skillProficiencies: {survival: 2, perception: 1, stealth: 1},
	skillBonuses: {survival: 9, perception: 6, stealth: 6, athletics: 1},
	passives: {perception: 16, insight: 13},
	toolProficiencies: ["Cartographer's Tools"],
	journeyActions: 2,
	hp: {current: 31, max: 44, temp: 5},
	conditions: [{name: "Poisoned", source: "XPHB"}],
	exhaustion: 1,
	speed: 30,
	currentWeight: 61,
	carryCapacity: 180,
	someFutureField: {anything: true},
});
const bram = () => ({id: "c-bram", name: "Bram", classes: [{name: "Fighter", level: 3}]});
const envelope = (characters, settings = {enableTgtt: false, exhaustionRules: "2024"}) => ({v: 1, updatedAt: 1_700_000_000_000, settings, characters});

class FakeStorage {
	constructor (init = {}) { this.map = new Map(Object.entries(init)); }
	getItem (k) { return this.map.has(k) ? this.map.get(k) : null; }
	setItem (k, v) { this.map.set(k, `${v}`); }
	removeItem (k) { this.map.delete(k); }
}
/** In-process BroadcastChannel: every instance on a name hears posts from the others. */
const makeBC = () => {
	const chans = new Map();
	return class FakeBC {
		constructor (name) { this.name = name; (chans.get(name) || chans.set(name, new Set()).get(name)).add(this); this.onmessage = null; }
		postMessage (data) { chans.get(this.name).forEach(c => { if (c !== this) c.onmessage?.({data}); }); }
		close () { chans.get(this.name).delete(this); }
	};
};
const makeWin = () => {
	const fns = new Set();
	return {addEventListener: (t, fn) => fns.add(fn), removeEventListener: (t, fn) => fns.delete(fn), fire: (ev) => fns.forEach(fn => fn(ev))};
};
const makeStore = (init = {}) => {
	const data = {...init};
	return {data, pGet: async (k) => data[k], pSet: async (k, v) => { data[k] = v; }};
};
const makeEngine = () => new JourneyEngine({state: createJourneyState({journeyName: "Test"}), now: () => 1_700_000_000_000});

/** An adapter with every transport faked; returns the pieces so a test can drive them. */
const setup = async ({roster = null, manual} = {}) => {
	const ls = new FakeStorage(roster ? {[ROSTER_KEY]: JSON.stringify(roster)} : {});
	const BC = makeBC();
	const win = makeWin();
	const store = makeStore(manual ? {[MANUAL_KEY]: manual} : {});
	const onChange = jest.fn();
	const rosterStore = createPartyRosterStore({localStorage: ls, win, BroadcastChannel: BC});
	const party = createPartyAdapter({store, rosterStore, onChange});
	const e = makeEngine();
	await party.pStart(e);
	const sender = new BC(ROSTER_CHANNEL);
	return {ls, BC, win, store, party, e, onChange, broadcast: (env) => sender.postMessage({type: "roster", envelope: env})};
};

/* ---------- Envelope ---------- */

describe("parseEnvelope", () => {
	test("accepts a v1 envelope as JSON or as an object", () => {
		const env = envelope([kira()]);
		expect(parseEnvelope(JSON.stringify(env))?.characters).toHaveLength(1);
		expect(parseEnvelope(env)).toBe(env);
	});
	test.each([
		["missing key", null],
		["not JSON", "{oops"],
		["wrong version", JSON.stringify({v: 2, characters: []})],
		["no version", JSON.stringify({characters: []})],
		["characters not an array", JSON.stringify({v: 1, characters: {}})],
		["an array", "[]"],
		["a number", "1"],
	])("ignores %s", (_label, raw) => {
		expect(parseEnvelope(raw)).toBeNull();
	});
});

/* ---------- Mapping ---------- */

describe("mapCharacter", () => {
	test("maps every field the engine uses, and nothing else", () => {
		const p = mapCharacter(kira());
		expect(p).toEqual({
			id: "c-kira",
			name: "Kira Ashvale",
			short: "Kira",
			initials: "KA",
			journeyActions: 2,
			classes: [{name: "Ranger", source: "XPHB", level: 5}],
			abilities: {str: 12, dex: 16, con: 14, int: 10, wis: 16, cha: 8},
			profBonus: 3,
			skillProficiencies: {survival: 2, perception: 1, stealth: 1},
			overrides: {skillBonuses: {survival: 9, perception: 6, stealth: 6, athletics: 1}},
			passivePerception: 16,
			toolProficiencies: ["Cartographer's Tools"],
			status: {hp: {current: 31, max: 44, temp: 5}, exhaustion: 1, conditions: ["Poisoned"]},
		});
	});

	test("the roster's final skill totals win over the engine's own calculation", () => {
		const e = makeEngine();
		const calc = mapCharacter({...kira(), skillBonuses: undefined});
		e.setPlayers([calc, {...mapCharacter(kira()), id: "k2", overrides: {skillBonuses: {survival: 20}}}]);
		e.startDay();
		e.assignNext(0, calc.id, "forage");
		e.assignNext(0, "k2", "forage");
		expect(e.bonus(0, "k2", 0).total - e.bonus(0, calc.id, 0).total).toBe(20 - 9); // WIS +3, expertise 2 × 3
	});

	test("missing optional fields stay absent (never zero)", () => {
		const p = mapCharacter(bram());
		expect(p).toEqual({id: "c-bram", name: "Bram", short: "Bram", initials: "BR", journeyActions: 1, classes: [{name: "Fighter", level: 3}]});
		for (const k of ["abilities", "profBonus", "skillProficiencies", "overrides", "passivePerception", "toolProficiencies", "status"]) expect(p).not.toHaveProperty(k);
	});

	test("an HP block without max is not shown; conditions accept plain strings", () => {
		const p = mapCharacter({...bram(), hp: {current: 3}, conditions: ["Prone", {name: "Blinded"}, {}], exhaustion: 0});
		expect(p.status).toEqual({exhaustion: 0, conditions: ["Prone", "Blinded"]});
	});

	test("clamps journeyActions to 1–4 and skips characters without id or name", () => {
		expect(mapCharacter({...bram(), journeyActions: 9}).journeyActions).toBe(4);
		expect(mapCharacter({...bram(), journeyActions: 0}).journeyActions).toBe(1);
		expect(mapCharacter({name: "No id"})).toBeNull();
		expect(mapCharacter({id: "x", name: "   "})).toBeNull();
		expect(mapCharacter("garbage")).toBeNull();
	});

	test("TGTT skill keys are kept only when the roster enables TGTT; unknown keys are dropped", () => {
		const c = {...bram(), skillBonuses: {survival: 4, cooking: 5, harvesting: 3, linguistics: 2, juggling: 7}, skillProficiencies: {cooking: 1, juggling: 1}};
		const off = mapRoster(envelope([c]))[0];
		expect(off.overrides.skillBonuses).toEqual({survival: 4});
		expect(off).not.toHaveProperty("skillProficiencies");
		const on = mapRoster(envelope([c], {enableTgtt: true, exhaustionRules: "thelemar"}))[0];
		expect(on.overrides.skillBonuses).toEqual({survival: 4, cooking: 5, harvesting: 3, linguistics: 2});
		expect(on.skillProficiencies).toEqual({cooking: 1});
	});

	test("mapRoster drops bad entries and duplicate ids", () => {
		const list = mapRoster(envelope([kira(), null, {id: "c-kira", name: "Imposter"}, bram()]));
		expect(list.map(p => p.name)).toEqual(["Kira Ashvale", "Bram"]);
	});
});

describe("mapManual", () => {
	test("a Setup record becomes a full player with a level-based prof bonus", () => {
		const p = mapManual({id: "m1", name: "Osric Hale", level: 9, journeyActions: 2, skillBonuses: {perception: 7, nonsense: 3}});
		expect(p).toMatchObject({id: "m1", name: "Osric Hale", short: "Osric", initials: "OH", journeyActions: 2, classes: [{name: "", level: 9}], profBonus: 4, passivePerception: 17});
		expect(p.overrides.skillBonuses).toEqual({perception: 7});
	});

	test("a proficiency tier for helping is kept apart from the typed bonus", () => {
		const p = mapManual({id: "m1", name: "Osric Hale", level: 9, skillBonuses: {perception: 7}, skillTiers: {perception: 2, survival: 5, nonsense: 1}});
		expect(p.skillTiers).toEqual({perception: 2, survival: 2});
		expect(p.overrides.skillBonuses).toEqual({perception: 7});
		expect(p).not.toHaveProperty("skillProficiencies");
	});
});

describe("distinctShorts", () => {
	test("heroes sharing a first name show their full names; the rest keep the short one", () => {
		const ps = distinctShorts([mapManual({id: "a", name: "Kira Vale"}), mapManual({id: "b", name: "Kira Moss"}), mapManual({id: "c", name: "Bram Oak"})]);
		expect(ps.map(p => p.short)).toEqual(["Kira Vale", "Kira Moss", "Bram"]);
	});
});

/* ---------- Adapter ---------- */

describe("createPartyAdapter", () => {
	test("with a roster: players come from it, source is roster", async () => {
		const {e, party} = await setup({roster: envelope([kira(), bram()])});
		expect(e.players.map(p => p.id)).toEqual(["c-kira", "c-bram"]);
		expect(e.s.party.source).toBe("roster");
		expect(party.status()).toMatchObject({source: "roster", count: 2});
	});

	test("no roster: a manual party (four placeholder heroes on first use)", async () => {
		const {e, party} = await setup();
		expect(e.s.party.source).toBe("manual");
		expect(party.status().source).toBe("manual");
		expect(e.players.map(p => p.name)).toEqual(["Hero 1", "Hero 2", "Hero 3", "Hero 4"]);
		expect(e.players.map(p => p.short)).toEqual(["Hero 1", "Hero 2", "Hero 3", "Hero 4"]);
	});

	test("an invalid roster is ignored in favour of the saved manual party", async () => {
		const ls = new FakeStorage({[ROSTER_KEY]: JSON.stringify({v: 2, characters: [kira()]})});
		const store = makeStore({[MANUAL_KEY]: [{id: "m1", name: "Solo", level: 3, journeyActions: 1}]});
		const party = createPartyAdapter({store, rosterStore: createPartyRosterStore({localStorage: ls, win: makeWin(), BroadcastChannel: makeBC()})});
		const e = makeEngine();
		await party.pStart(e);
		expect(e.players.map(p => p.name)).toEqual(["Solo"]);
		expect(e.s.party.source).toBe("manual");
	});

	test("editing the manual party saves it and updates the players", async () => {
		const {e, party, store} = await setup();
		const list = party.manualList();
		list[0].name = "Wren Ashby";
		party.setManual(list.slice(0, 2));
		expect(e.players.map(p => p.name)).toEqual(["Wren Ashby", "Hero 2"]);
		expect(store.data[MANUAL_KEY]).toHaveLength(2);
		expect(party.newManualId()).not.toBe(party.newManualId());
	});

	test("a preferred name follows a synced hero by ID across roster updates and reloads", async () => {
		const {e, party, broadcast, store} = await setup({roster: envelope([kira()])});
		await party.setDisplayName("c-kira", "  Captain Vale  ");
		expect(e.player("c-kira")).toMatchObject({short: "Captain Vale", initials: "CV"});
		broadcast(envelope([{...kira(), name: "Kira Silver Vale"}]));
		expect(e.player("c-kira")).toMatchObject({name: "Kira Silver Vale", short: "Captain Vale"});
		const next = makeEngine();
		const reloaded = createPartyAdapter({store, rosterStore: {get: () => envelope([kira()]), subscribe: () => () => {}}});
		await reloaded.pStart(next);
		expect(next.player("c-kira").short).toBe("Captain Vale");
		await reloaded.setDisplayName("c-kira", "");
		expect(next.player("c-kira").short).toBe("Kira");
	});

	test("manual preferred names disambiguate repeated nicknames without changing party names", async () => {
		const {e, party} = await setup();
		await party.setDisplayName("m1", "Ace");
		await party.setDisplayName("m2", "ace");
		expect(e.player("m1")).toMatchObject({name: "Hero 1", short: "Ace (Hero 1)"});
		expect(e.player("m2")).toMatchObject({name: "Hero 2", short: "ace (Hero 2)"});
	});

	test("a live roster arriving over BroadcastChannel replaces the manual party", async () => {
		const {e, broadcast, onChange} = await setup();
		broadcast(envelope([kira()]));
		expect(e.s.party.source).toBe("roster");
		expect(e.players.map(p => p.id)).toEqual(["c-kira"]);
		expect(e.s.party.notice).toBe("Linked to the Party Tracker");
		expect(onChange).toHaveBeenCalled();
	});

	test("the storage event is the fallback transport", async () => {
		const {e, ls, win} = await setup();
		ls.setItem(ROSTER_KEY, JSON.stringify(envelope([bram()])));
		win.fire({key: ROSTER_KEY});
		expect(e.players.map(p => p.id)).toEqual(["c-bram"]);
		ls.removeItem(ROSTER_KEY);
		win.fire({key: ROSTER_KEY});
		expect(e.s.party.source).toBe("manual");
		expect(e.s.party.notice).toMatch(/manual party/);
	});

	test("garbage broadcasts drop back to manual instead of breaking", async () => {
		const {e, broadcast} = await setup({roster: envelope([kira()])});
		broadcast({v: 7});
		expect(e.s.party.source).toBe("manual");
		expect(e.players.length).toBe(4);
	});

	test("a hero removed while on a job: the job stays, their roll stays, their name is remembered", async () => {
		const {e, party, broadcast} = await setup({roster: envelope([kira(), bram()])});
		e.startDay();
		e.assignNext(0, "c-bram", "forage");
		e.setTotal(0, "c-bram", 0, 14);
		broadcast(envelope([kira()]));
		expect(e.player("c-bram")).toBeFalsy();
		expect(e.slots(0, "c-bram")[0]).toMatchObject({activity: "forage", total: 14});
		expect(party.nameFor("c-bram")).toBe("Bram");
		expect(e.s.party.notice).toBe("Bram left the party");
	});

	test("new bonuses apply from the next roll; rolls already made keep their totals", async () => {
		const {e, broadcast} = await setup({roster: envelope([kira()])});
		e.startDay();
		e.assignNext(0, "c-kira", "forage");
		e.assignNext(0, "c-kira", "navigate");
		e.setTotal(0, "c-kira", 0, 12);
		const before = e.bonus(0, "c-kira", 1).total;
		broadcast(envelope([{...kira(), skillBonuses: {...kira().skillBonuses, survival: 15}}]));
		expect(e.slots(0, "c-kira")[0].total).toBe(12);
		expect(e.bonus(0, "c-kira", 1).total).toBe(before + 6);
		expect(e.s.party.notice).toBe("Kira updated");
	});

	test("setEngine hands the same party to another journey; stop unsubscribes", async () => {
		const {party, broadcast} = await setup({roster: envelope([kira()])});
		const e2 = makeEngine();
		party.setEngine(e2);
		expect(e2.players.map(p => p.id)).toEqual(["c-kira"]);
		party.stop();
		broadcast(envelope([bram()]));
		expect(e2.players.map(p => p.id)).toEqual(["c-kira"]);
	});
});

/* ---------- The rosterStore seam ---------- */

/** A bare roster reader: `get()` returns `env`; `push(env)` plays a live update to every subscriber. */
const fakeRoster = (env = null) => {
	const subs = new Set();
	const r = {
		env,
		get: jest.fn(() => r.env),
		subscribe: jest.fn((fn) => { subs.add(fn); return jest.fn(() => subs.delete(fn)); }),
		push (next) { r.env = next; subs.forEach(fn => fn(next)); },
		get listeners () { return subs.size; },
	};
	return r;
};
const startWith = async (rosterStore, manual) => {
	const party = createPartyAdapter({store: makeStore(manual ? {[MANUAL_KEY]: manual} : {}), rosterStore});
	const e = makeEngine();
	await party.pStart(e);
	return {party, e};
};

describe("createPartyAdapter — rosterStore seam", () => {
	test("defaults to the Party Tracker's PartyRosterStore", async () => {
		const get = jest.spyOn(PartyRosterStore, "get").mockReturnValue(envelope([bram()]));
		const off = jest.fn();
		const sub = jest.spyOn(PartyRosterStore, "subscribe").mockReturnValue(off);
		try {
			const {party, e} = await startWith(undefined);
			expect(get).toHaveBeenCalled();
			expect(sub).toHaveBeenCalledTimes(1);
			expect(e.players.map(p => p.id)).toEqual(["c-bram"]);
			party.stop();
			expect(off).toHaveBeenCalledTimes(1);
		} finally {
			get.mockRestore();
			sub.mockRestore();
		}
	});

	test("initial get: the store's envelope becomes the party", async () => {
		const roster = fakeRoster(envelope([kira(), bram()]));
		const {e, party} = await startWith(roster);
		expect(roster.get).toHaveBeenCalledTimes(1);
		expect(e.players.map(p => p.id)).toEqual(["c-kira", "c-bram"]);
		expect(party.status()).toEqual({source: "roster", count: 2, updatedAt: 1_700_000_000_000});
	});

	test("a subscribe update replaces the party live, with a notice", async () => {
		const roster = fakeRoster(envelope([kira()]));
		const {e} = await startWith(roster);
		expect(roster.subscribe).toHaveBeenCalledTimes(1);
		roster.push(envelope([{...kira(), hp: {current: 3, max: 44, temp: 0}}, bram()]));
		expect(e.players.map(p => p.id)).toEqual(["c-kira", "c-bram"]);
		expect(e.player("c-kira").status.hp).toEqual({current: 3, max: 44, temp: 0});
		expect(e.s.party.notice).toBe("Bram joined · Kira updated");
	});

	test("a null roster means the manual party, before and after a live roster", async () => {
		const roster = fakeRoster(null);
		const {e, party} = await startWith(roster, [{id: "m1", name: "Solo", level: 2}]);
		expect(e.players.map(p => p.name)).toEqual(["Solo"]);
		expect(party.status().source).toBe("manual");
		roster.push(envelope([kira()]));
		expect(party.status().source).toBe("roster");
		roster.push(null);
		expect(e.players.map(p => p.name)).toEqual(["Solo"]);
		expect(e.s.party.notice).toBe("The Party Tracker's party is gone — using the manual party");
	});

	test("an envelope with no characters is still the roster (an empty party), not the manual one", async () => {
		const {e, party} = await startWith(fakeRoster(envelope([])));
		expect(party.status()).toMatchObject({source: "roster", count: 0});
		expect(e.players).toEqual([]);
	});

	test("whatever the store hands over is validated again: a non-v1 value is no roster", async () => {
		const roster = fakeRoster({v: 2, characters: [kira()]});
		const {party} = await startWith(roster);
		expect(party.status().source).toBe("manual");
		roster.push({v: 1, characters: "nope"});
		expect(party.status().source).toBe("manual");
	});

	test("teardown unsubscribes once; pStart again resumes from a fresh get", async () => {
		const roster = fakeRoster(envelope([kira()]));
		const {e, party} = await startWith(roster);
		const off = roster.subscribe.mock.results[0].value;
		expect(roster.listeners).toBe(1);
		party.stop();
		party.stop();
		expect(off).toHaveBeenCalledTimes(1);
		expect(roster.listeners).toBe(0);
		roster.push(envelope([bram()]));
		expect(e.players.map(p => p.id)).toEqual(["c-kira"]);
		await party.pStart(e);
		expect(roster.listeners).toBe(1);
		expect(e.players.map(p => p.id)).toEqual(["c-bram"]);
	});

	test("starting twice subscribes once", async () => {
		const roster = fakeRoster(envelope([kira()]));
		const {e, party} = await startWith(roster);
		await party.pStart(e);
		expect(roster.subscribe).toHaveBeenCalledTimes(1);
	});
});
