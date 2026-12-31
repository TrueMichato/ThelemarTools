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
	DISPLAY_NAMES_KEY,
} from "../../js/journeytracker/journeytracker-party.js";
import {jest} from "@jest/globals";
import {JourneyEngine, createJourneyState, DEFAULT_STORAGE_KEY} from "../../js/journeytracker/journeytracker-engine.js";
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

test("explicit attendance retains source identity through all-absent, return and reload without changing closed history", async () => {
	const {e, party, broadcast} = await setup({roster: envelope([kira(), bram()])});
	e.startDay();
	e.assign(0, "c-kira", 0, "navigate");
	e.setTotal(0, "c-kira", 0, 18);
	e.advance();
	const history = JSON.stringify(e.s.segments[0]);
	e.assign(1, "c-kira", 0, "navigate");
	e.assign(1, "c-bram", 0, "forage");
	e.setTotal(1, "c-bram", 0, 18);
	broadcast(envelope([{...kira(), isPresent: false}, {...bram(), isPresent: false}]));
	expect(e.players).toEqual([]);
	expect(e.s.party).toMatchObject({source: "roster", ids: ["c-kira", "c-bram"]});
	expect(party.choice()).toMatchObject({pending: false, paused: false});
	expect(e.slots(1, "c-kira")[0]).toBeNull();
	expect(e.participants(1, "navigate")).toEqual([]);
	expect(e.participants(1, "forage")[0].slot.total).toBe(18);
	expect(e.participantsAt(1).map(p => p.id)).toEqual(["c-bram"]);
	expect(e.rollAllRemaining(1)).toBe(0);
	expect(e.rollFor(1, "c-kira", 0)).toBeNull();
	expect(e.actionsAt(1, "c-kira")).toBe(0);
	expect(JSON.stringify(e.s.segments[0])).toBe(history);
	const reloaded = new JourneyEngine({state: JSON.parse(JSON.stringify(e.s))});
	party.setEngine(reloaded);
	expect(reloaded.players).toEqual([]);
	expect(party.choice().paused).toBe(false);
	broadcast(envelope([kira(), bram()]));
	expect(reloaded.players.map(p => p.id)).toEqual(["c-kira", "c-bram"]);
	expect(reloaded.slots(1, "c-kira")[0].activity).toBe("navigate");
	expect(JSON.stringify(reloaded.s.segments[0])).toBe(history);
	party.stop();
});

test("absent unrolled campfire and guards are inactive, while watch windows and recorded rolls remain", async () => {
	const {e, party, broadcast} = await setup({roster: envelope([kira(), bram()])});
	e.startDay();
	e.s.phase = "camp";
	e.setFireKeeper("c-kira");
	e.s.camp.guards = ["c-kira"];
	e.s.camp.watchMates = {"c-kira": ["c-bram"]};
	e.setGuardTotal("c-bram", 18);
	broadcast(envelope([{...kira(), isPresent: false}, bram()]));
	expect(e.fireSetAt("camp")).toBe(false);
	expect(e.rollFire()).toBeNull();
	expect(e.rollGuard("c-kira")).toBeNull();
	expect(e.watchOutcome("c-kira")).toMatchObject({key: "success"});
	expect(e.watches()[0].pids).toEqual(["c-bram"]);
	broadcast(envelope([{...kira(), isPresent: false}, {...bram(), isPresent: false}]));
	expect(e.watches()[0].pids).toEqual(["c-bram"]);
	expect(e.s.camp.guardRolls["c-bram"].total).toBe(18);
	expect(e.s.camp.guards).toEqual(["c-kira"]);
	broadcast(envelope([kira(), bram()]));
	expect(e.fireSetAt("camp")).toBe(true);
	expect(e.watches()[0].pids).toEqual(["c-kira", "c-bram"]);
	party.stop();
});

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
	const broadcast = env => {
		if (env) ls.setItem(ROSTER_KEY, JSON.stringify(env));
		else ls.removeItem(ROSTER_KEY);
		sender.postMessage({type: "roster", envelope: env});
	};
	return {ls, BC, win, store, party, e, onChange, broadcast};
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
			importStatus: "unknown",
			journeyActions: 2,
			classes: [{name: "Ranger", source: "XPHB", level: 5}],
			abilities: {str: 12, dex: 16, con: 14, int: 10, wis: 16, cha: 8},
			profBonus: 3,
			skillProficiencies: {survival: 2, perception: 1, stealth: 1},
			overrides: {skillBonuses: {survival: 9, perception: 6, stealth: 6, athletics: 1}},
			passivePerception: 16,
			toolProficiencies: ["Cartographer's Tools"],
			status: {hp: {current: 31, max: 44, temp: 5}, exhaustion: 1, conditions: ["Poisoned"]},
			checkStatus: {exhaustionRules: "thelemar", penalty: -1, exhaustion: "Exhaustion 1 (Thelemar default)", disadvantage: ["Poisoned"], blocked: null},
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
		expect(p).toEqual({id: "c-bram", name: "Bram", short: "Bram", initials: "BR", journeyActions: 1, importStatus: "unknown", classes: [{name: "Fighter", level: 3}]});
		for (const k of ["abilities", "profBonus", "skillProficiencies", "overrides", "passivePerception", "toolProficiencies", "status"]) expect(p).not.toHaveProperty(k);
	});

	test("only an explicit estimate flags a bonus; older and unrecognised provenance stays unknown", () => {
		const statuses = ["calculated", "estimated", "unknown", undefined, "new"];
		const mapped = mapRoster(envelope(statuses.map((importStatus, id) => ({id, importStatus, name: "Rin"}))));
		expect(mapped.map(p => p.importStatus)).toEqual(["calculated", "estimated", "unknown", "unknown", "unknown"]);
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
		await party.setManual(list.slice(0, 2));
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

describe("party changes after Dawn", () => {
	const underway = async (roster = envelope([kira()])) => {
		const rosterStore = fakeRoster(roster);
		const store = makeStore();
		const storage = {get: store.pGet, set: jest.fn(store.pSet)};
		const party = createPartyAdapter({store, rosterStore});
		const e = new JourneyEngine({storage});
		await party.pStart(e);
		e.startDay();
		return {e, party, rosterStore, storage, store};
	};

	test("accepting shared heroes for an import never accepts a pending replacement for the current trip", async () => {
		const {e, party, rosterStore, storage} = await underway();
		rosterStore.push(envelope([bram()]));
		const proposal = party.choice();
		expect(proposal.pending).toBe(true);
		party.acceptImportedManual([{id: "m1", name: "Pine"}]);
		expect(party.choice()).toMatchObject({manual: ["Pine"], pending: true, paused: false});
		expect(party.isCurrentChoice(proposal)).toBe(false);
		expect(e.players.map(p => p.id)).toEqual(["c-kira"]);
		expect(storage.set).toHaveBeenCalledTimes(1);
	});

	test("only real edits persist the latest overlapping membership; disconnect keeps the last projection", async () => {
		const {e, party, rosterStore, storage} = await underway();
		rosterStore.push(envelope([kira(), bram()]));
		rosterStore.push(envelope([bram()]));
		expect(e.players.map(p => p.id)).toEqual(["c-bram"]);
		expect(storage.set).toHaveBeenCalledTimes(1);
		const first = storage.set.mock.calls[0][1].party;
		expect(first.ids).toEqual(["c-kira"]);
		expect(JSON.stringify(first)).not.toMatch(/skillBonuses|hp|classes|Ashvale/);
		e.setSite("Ford");
		expect(storage.set.mock.calls[1][1].party.ids).toEqual(["c-bram"]);
		rosterStore.push(null);
		expect(e.players.map(p => p.name)).toEqual(["Bram"]);
		const choice = party.choice();
		expect(choice).toMatchObject({pending: true, paused: false, roster: []});
		rosterStore.push(null);
		expect(party.choice()).toBe(choice);
		expect(storage.set).toHaveBeenCalledTimes(2);
		expect(e.undoDepth()).toBe(2);
		expect(await party.decide(choice, "keep")).toEqual({applied: true});
		rosterStore.push(envelope([]));
		expect(party.choice().kept).toBe(true);
		rosterStore.push(envelope([{...bram(), name: "Renamed", hp: {current: 5, max: 20}}]));
		expect(party.choice().pending).toBe(false);
		expect(e.player("c-bram").status.hp.current).toBe(5);
		expect(e.undoDepth()).toBe(2);
	});

	test("a new roster needs a current decision, even if names match; switching journeys invalidates the proposal", async () => {
		const {e, party, rosterStore, storage} = await underway();
		rosterStore.push(envelope([{...bram(), name: kira().name}]));
		expect(e.players.map(p => p.id)).toEqual(["c-kira"]);
		const stale = party.choice();
		rosterStore.env = envelope([{id: "third", name: "Third"}]); // write won the race with the channel
		expect(await party.decide(stale, "roster")).toHaveProperty("error");
		expect(e.players.map(p => p.id)).toEqual(["c-kira"]);
		const next = party.choice();
		party.setEngine(makeEngine());
		expect(await party.decide(next, "roster")).toHaveProperty("error");
		const loaded = await JourneyEngine.pCreate({storage});
		party.setEngine(loaded);
		expect(loaded.players).toEqual([]);
		expect(party.choice()).toMatchObject({paused: true, roster: ["Third"]});
		expect(storage.set).toHaveBeenCalledTimes(1);
		const current = party.choice();
		expect(await party.decide(current, "roster")).toEqual({applied: true});
		expect(await party.decide(current, "roster")).toHaveProperty("error");
		expect(loaded.players.map(p => p.id)).toEqual(["third"]);
		expect(storage.set).toHaveBeenCalledTimes(2);
		expect(loaded.canUndo()).toBe(false);
		const restored = await JourneyEngine.pCreate({storage});
		party.setEngine(restored);
		expect(restored.players.map(p => p.id)).toEqual(["third"]);
	});

	test("manual play can stay manual across a live arrival, edits and reload, then opt into live", async () => {
		const {e, party, rosterStore, storage} = await underway(null);
		rosterStore.push(envelope([bram()]));
		expect(e.players[0].name).toBe("Hero 1");
		expect(party.choice().pending).toBe(true);
		await party.decide(party.choice(), "keep");
		await party.setManual([{id: "m1", name: "Finch"}]);
		e.setSite("Ford");
		const loaded = await JourneyEngine.pCreate({storage});
		await party.pStart(loaded);
		expect(loaded.players.map(p => p.name)).toEqual(["Finch"]);
		expect(party.choice().pending).toBe(false);
		await party.decide(party.choice(), "roster");
		expect(loaded.players.map(p => p.name)).toEqual(["Bram"]);
		rosterStore.push(envelope([]));
		expect(loaded.players.map(p => p.name)).toEqual(["Bram"]);
		await party.decide(party.choice(), "manual");
		expect(loaded.players.map(p => p.name)).toEqual(["Finch"]);
	});

	test("a failed alias write never changes play; retry keeps manual and pending roster IDs separate through closure", async () => {
		const {e, party, rosterStore, store, storage} = await underway(null);
		rosterStore.push(envelope([{id: "m1", name: "Live hero"}]));
		const stale = party.choice();
		expect(stale.pending).toBe(true);
		store.pSet = jest.fn(store.pSet).mockRejectedValueOnce(new Error("disk full"));
		await party.setDisplayName("m1", "Paper");
		expect(party.displayStatus().error).toMatch(/disk full/);
		expect(e.player("m1").short).toBe("Hero 1");
		expect(store.data[DISPLAY_NAMES_KEY]).toBeUndefined();
		await party.retryDisplayNames();
		expect(store.data[DISPLAY_NAMES_KEY]).toEqual({"manual:m1": "Paper"});
		expect(e.player("m1")).toMatchObject({short: "Paper", name: "Hero 1"});
		expect(await party.decide(stale, "roster")).toHaveProperty("error");
		e.assignNext(0, "m1", "entertain");
		e.advance();
		expect(await party.decide(party.choice(), "roster")).toEqual({applied: true});
		expect(e.player("m1").short).toBe("Live");
		await party.setDisplayName("m1", "Steel");
		rosterStore.push(null);
		await party.setDisplayName("m1", "Iron");
		expect(e.player("m1")).toMatchObject({short: "Iron", name: "Live hero"});
		expect(store.data[DISPLAY_NAMES_KEY]).toEqual({"manual:m1": "Paper", "roster:m1": "Iron"});
		expect(await party.decide(party.choice(), "manual")).toEqual({applied: true});
		await party.setDisplayName("m1", "Ink");
		const loaded = await JourneyEngine.pCreate({storage});
		await party.pStart(loaded);
		expect(loaded.player("m1").short).toBe("Ink");
		expect(loaded.jobsAt(0)[0].who).toBe("Paper");
		expect(loaded.reopen(0).preview({adjustment: 1}).after.history.entries[0].label).toContain("Paper");
	});

	test("a replacement arriving during the choice write invalidates the saved proposal too", async () => {
		const {e, party, rosterStore, storage} = await underway();
		rosterStore.push(envelope([bram()]));
		const started = Promise.withResolvers();
		const finish = Promise.withResolvers();
		const save = storage.set.getMockImplementation();
		storage.set.mockImplementationOnce(async (key, value) => {
			started.resolve();
			await finish.promise;
			return save(key, value);
		});
		const attempt = party.decide(party.choice(), "roster");
		await started.promise;
		rosterStore.push(envelope([{id: "third", name: "Third"}]));
		finish.resolve();
		expect(await attempt).toHaveProperty("error");
		expect(e.players.map(p => p.id)).toEqual(["c-kira"]);
		expect((await JourneyEngine.pCreate({storage})).s.party.ids).toEqual(["c-kira"]);
		expect(party.choice()).toMatchObject({pending: true, roster: ["Third"]});
	});

	test("losing a saved manual list cannot silently reuse its IDs for the four placeholders", async () => {
		const {e, party, storage, store} = await underway(null);
		await party.setManual([{id: "m1", name: "Finch"}]);
		e.setSite("Road");
		delete store.data[MANUAL_KEY];
		const loaded = await JourneyEngine.pCreate({storage});
		await party.pStart(loaded);
		expect(loaded.players).toEqual([]);
		expect(party.choice().paused).toBe(true);
		expect(await party.decide(party.choice(), "manual")).toEqual({applied: true});
		expect(loaded.players.map(p => p.name)).toEqual(["Hero 1", "Hero 2", "Hero 3", "Hero 4"]);
	});

	test("a changed manual offer must be reviewed, and a duplicate decision only writes once", async () => {
		const {e, party, rosterStore, storage, store} = await underway();
		rosterStore.push(null);
		store.data[MANUAL_KEY] = [{id: "m1", name: "Finch"}];
		expect(await party.decide(party.choice(), "manual")).toHaveProperty("error");
		expect(e.players[0].name).toBe("Kira Ashvale");
		const current = party.choice();
		expect(current.manual).toEqual(["Finch"]);
		const results = await Promise.all([party.decide(current, "manual"), party.decide(current, "manual")]);
		expect(results.filter(r => r.applied)).toHaveLength(1);
		expect(e.players.map(p => p.name)).toEqual(["Finch"]);
		expect(storage.set).toHaveBeenCalledTimes(2);
	});

	test("manual edits are drafts until saved; subsequent edits build on that draft, not the visible board", async () => {
		const {e, party, rosterStore, storage, store} = await underway(null);
		const first = Promise.withResolvers();
		const second = Promise.withResolvers();
		const started = Promise.withResolvers();
		const save = store.pSet;
		store.pSet = jest.fn()
			.mockImplementationOnce(async (key, value) => {
				expect(key).toBe(MANUAL_KEY);
				started.resolve();
				await first.promise;
				return save(key, value);
			})
			.mockImplementationOnce(async (key, value) => { await second.promise; return save(key, value); });
		const list = party.manualList();
		list[0].name = "Finch";
		list[0].skillTiers = {survival: 2};
		const rename = party.setManual(list);
		await started.promise;
		expect(e.players[0].name).toBe("Hero 1");
		list[0].skillTiers.survival = 0;
		party.manualList()[0].skillTiers.survival = 1;
		expect(party.manualList()[0].skillTiers.survival).toBe(2);
		expect(e.players[0].skillTiers).toBeUndefined();
		const remove = party.setManual(party.manualList().slice(0, 3));
		expect(store.pSet).toHaveBeenCalledTimes(1);
		rosterStore.push(envelope([bram()]));
		expect(await party.decide(party.choice(), "roster")).toHaveProperty("error");
		expect(e.s.party.source).toBe("manual");
		first.resolve();
		await rename;
		expect(store.data[MANUAL_KEY][0].name).toBe("Finch");
		expect(e.players).toHaveLength(4);
		second.resolve();
		await remove;
		expect(store.data[MANUAL_KEY]).toEqual(party.manualList());
		expect(e.players.map(p => p.name)).toEqual(["Finch", "Hero 2", "Hero 3"]);
		expect(e.players[0].skillTiers.survival).toBe(2);
		expect(storage.set).toHaveBeenCalledTimes(1);
		expect(e.undoDepth()).toBe(1);
	});

	test("failed removal keeps the accepted party and offers its draft for retry", async () => {
		const {e, party, store} = await underway(null);
		store.pSet = jest.fn(store.pSet).mockRejectedValueOnce(new Error("disk full"));
		const result = await party.setManual(party.manualList().slice(1));
		expect(result.error).toMatch(/disk full/);
		expect(party.manualStatus().error).toBe(result.error);
		expect(e.players).toHaveLength(4);
		expect(store.data[MANUAL_KEY]).toBeUndefined();
		await party.retryManual();
		expect(party.manualStatus().error).toBeNull();
		expect(store.data[MANUAL_KEY]).toHaveLength(3);
		expect(e.players.map(p => p.name)).toEqual(["Hero 2", "Hero 3", "Hero 4"]);
	});

	test("the choice waits for an older journey write and only takes effect after its own successful write", async () => {
		const {e, party, storage, rosterStore} = await underway();
		const older = Promise.withResolvers();
		const decision = Promise.withResolvers();
		const started = Promise.withResolvers();
		const save = storage.set.getMockImplementation();
		storage.set.mockImplementationOnce(async (k, v) => { await older.promise; return save(k, v); })
			.mockImplementationOnce(async () => { started.resolve(); await decision.promise; });
		e.setSite("Ford");
		rosterStore.push(envelope([bram()]));
		const attempt = party.decide(party.choice(), "roster");
		older.resolve();
		await started.promise;
		expect(e.players[0].name).toBe("Kira Ashvale");
		expect(party.choice().pending).toBe(true);
		decision.reject(new Error("disk full"));
		expect((await attempt).error).toMatch(/disk full/);
		expect(e.players[0].name).toBe("Kira Ashvale");
		expect(await party.decide(party.choice(), "roster")).toEqual({applied: true});
		expect(e.players[0].name).toBe("Bram");
		expect((await JourneyEngine.pCreate({storage})).s.party.ids).toEqual(["c-bram"]);
		expect(e.undoDepth()).toBe(2);
	});

	test("play while the party choice is saving takes precedence without losing edits", async () => {
		const {e, party, rosterStore, storage} = await underway();
		const started = Promise.withResolvers();
		const finish = Promise.withResolvers();
		const save = storage.set.getMockImplementation();
		storage.set.mockImplementationOnce(async (key, value) => {
			started.resolve();
			await finish.promise;
			return save(key, value);
		});
		rosterStore.push(envelope([bram()]));
		const attempt = party.decide(party.choice(), "roster");
		await started.promise;
		e.setSite("Ford");
		e.setSupply("rations", 8);
		expect(e.s.camp.site).toBe("Ford");
		expect(e.players[0].id).toBe("c-kira");
		finish.resolve();
		expect(await attempt).toHaveProperty("error");
		const loaded = await JourneyEngine.pCreate({storage});
		expect(loaded.s.party.ids).toEqual(["c-kira"]);
		expect(loaded.s.camp.site).toBe("Ford");
		expect(loaded.s.supplies.items[0].count).toBe(8);
	});

	test("another tab's explicit choice blocks stale acceptance and a stale correction", async () => {
		const {e, party, rosterStore, storage} = await underway();
		e.advance();
		const preview = e.reopen(0).preview({adjustment: 1});
		rosterStore.push(envelope([bram()]));
		const other = createPartyAdapter({rosterStore});
		await other.pStart(await JourneyEngine.pCreate({storage}));
		expect(await other.decide(other.choice(), "roster")).toEqual({applied: true});
		expect((await party.decide(party.choice(), "keep")).error).toMatch(/saved journey changed/i);
		expect((await preview.confirm("Check")).error).toMatch(/saved journey changed/i);
		expect(e.players.map(p => p.id)).toEqual(["c-kira"]);
		expect(storage.set).toHaveBeenCalledTimes(3);
	});

	test("Dawn releases the held party; Undo cannot take the fallback into the previous camp", async () => {
		const {e, party, rosterStore, storage} = await underway();
		e.goTo("camp");
		rosterStore.push(null);
		expect(e.players.map(p => p.id)).toEqual(["c-kira"]);
		e.newDay({nextWeather: "clear"});
		expect(e.players[0].name).toBe("Hero 1");
		expect(party.choice().pending).toBe(false);
		e.undo();
		expect(e.isCamp).toBe(true);
		expect(party.choice().paused).toBe(true);
		expect(e.players).toEqual([]);
		rosterStore.push(envelope([kira()]));
		expect(e.players.map(p => p.id)).toEqual(["c-kira"]);
		expect(party.choice().pending).toBe(false);
		expect(storage.set).toHaveBeenCalledTimes(4);
	});

	test("older saves use recorded IDs, not names or guesses, and never rewrite history on attach", async () => {
		const {party, rosterStore} = await underway();
		const old = makeEngine();
		old.setPlayers([mapCharacter(bram())]);
		old.startDay();
		old.advance();
		delete old.s.party;
		const loaded = new JourneyEngine({state: old.s});
		party.setEngine(loaded);
		expect(party.choice().paused).toBe(true);
		rosterStore.push(envelope([bram()]));
		expect(loaded.players.map(p => p.id)).toEqual(["c-bram"]);
		expect(loaded.seg(0)).toEqual(old.seg(0));
		const unknown = makeEngine();
		unknown.startDay();
		unknown.s.party = {source: "roster"};
		rosterStore.push(null);
		party.setEngine(new JourneyEngine({state: unknown.s}));
		expect(party.choice().paused).toBe(true);
	});

	test("a late roster names legacy jobs by ID without supplying missing checks or overwriting recorded names", async () => {
		const state = createJourneyState();
		state.phase = "journey";
		state.cursor = 1;
		state.party = {source: "roster"};
		Object.assign(state.segments[0], {
			status: "resolved",
			slots: {"c-kira": [{activity: "entertain", total: 18}], "c-bram": [{activity: "scout", total: 21}]},
			stealth: {on: true, rolls: {"c-kira": 14, "c-bram": 15, departed: 10}},
		});
		Object.assign(state.segments[1], {
			status: "active",
			cond: {pace: "slow", weather: "clear"},
			slots: {"c-kira": [{activity: "scout", total: 17}]},
			risk: {d12: 7, rm: 3, total: 10, range: "intense"},
		});
		const saved = new JourneyEngine({state}).s;
		delete saved.segments[0].history.labelSource;
		saved.segments[0].history.participants[1].label = "Old name";
		const storage = {get: () => saved, set: jest.fn()};
		const e = await JourneyEngine.pCreate({storage});
		const before = structuredClone(e.s.segments);
		const rosterStore = fakeRoster();
		const store = makeStore({[DISPLAY_NAMES_KEY]: {"roster:c-kira": "Ash", "manual:c-kira": "Paper"}});
		const party = createPartyAdapter({store, rosterStore});
		await party.pStart(e);
		expect(party.choice().paused).toBe(true);
		rosterStore.push(envelope([bram(), kira(), {id: "new", name: "New hero"}]));
		expect(e.participantsAt(0).map(p => p.label)).toEqual(["Ash", "Old name", "departed"]);
		expect(e.jobsAt(1)).toEqual([{pid: "c-kira", who: "Ash", act: "Scout", result: null}]);
		expect(e.ledger()).toContainEqual(expect.objectContaining({label: "Ash · Entertain (always)", value: 1}));
		expect(e.stealthGroup(0)).toMatchObject({count: 3, dc: null, of: null, outcome: null});
		expect(e.rmNow()).toBe(3);
		expect(e.s.segments).toEqual(before);
		expect(e.canUndo()).toBe(false);
		expect(storage.set).not.toHaveBeenCalled();
		rosterStore.push(envelope([bram()]));
		const preview = e.reopen(0).preview({carry: {0: 1}});
		expect(preview.before.history.participants[0].label).toBe("Ash");
		expect(preview.after.history.entries[0].label).toBe("Ash · Entertain (always)");
		expect(await preview.confirm("Keep recorded Risk")).toEqual({applied: true});
		e.advance();
		e.newDay({nextWeather: "clear"});
		expect(e.timelineMarkdown()).toContain("Ash: Scout");
	});

	test("a replacement manual hero with the same ID cannot name an older roster job, even after reload", async () => {
		const state = createJourneyState();
		state.phase = "camp";
		state.party = {source: "roster"};
		state.segments[0].slots = {m1: [{activity: "navigate", total: 14}]};
		const store = makeStore({[DEFAULT_STORAGE_KEY]: state, [MANUAL_KEY]: [{id: "m1", name: "Paper"}]});
		const storage = {get: store.pGet, set: store.pSet};
		const e = await JourneyEngine.pCreate({storage});
		const party = createPartyAdapter({store, rosterStore: fakeRoster()});
		await party.pStart(e);
		expect(await party.decide(party.choice(), "manual")).toEqual({applied: true});
		const reloaded = await JourneyEngine.pCreate({storage});
		party.setEngine(reloaded);
		expect(reloaded.player("m1").short).toBe("Paper");
		expect(reloaded.jobsAt(0)[0].who).toBe("m1");
	});
});

describe("createPartyAdapter — rosterStore seam", () => {
	test("initial sync, roster changes and manual fallback notify without writing or taking undo", async () => {
		const rosterStore = fakeRoster(envelope([kira()]));
		const party = createPartyAdapter({store: makeStore(), rosterStore});
		const set = jest.fn();
		const e = new JourneyEngine({storage: {get: () => null, set}});
		const seen = [];
		e.subscribe(s => seen.push([s.party.source, e.players.length]));
		await party.pStart(e);
		rosterStore.push(envelope([kira(), bram()]));
		rosterStore.push(null);
		party.stop();
		expect(seen).toEqual([["roster", 1], ["roster", 2], ["manual", 4]]);
		expect(e.canUndo()).toBe(false);
		expect(set).not.toHaveBeenCalled();
		e.startDay();
		expect(set).toHaveBeenCalledTimes(1);
	});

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
