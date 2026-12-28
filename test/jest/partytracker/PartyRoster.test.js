/**
 * PartyRosterStore (js/partytracker/partytracker-roster.js): the `partyRoster.v1` contract — projection
 * of every field, TGTT skill gating, `get()` validation, and live delivery over BroadcastChannel and the
 * `storage` event. The Journey Tracker's own reader parses what we write.
 */

import {jest} from "@jest/globals";
import {
	PartyRosterStore,
	createPartyRosterStore,
	toRosterCharacter,
	buildEnvelope,
	ROSTER_KEY,
	ROSTER_CHANNEL,
} from "../../../js/partytracker/partytracker-roster.js";
import {PartyTrackerCharacterSerializer as Ser} from "../../../js/dmscreen/partytracker/dmscreen-partytracker-serial.js";
import E from "../../../js/partytracker/partytracker-engine.js";
import {parseEnvelope as jtParseEnvelope, mapRoster as jtMapRoster} from "../../../js/journeytracker/journeytracker-party.js";

/* ---------- fakes (literals, so arrays live in the test realm) ---------- */

class FakeStorage {
	constructor (init = {}) { this.map = new Map(Object.entries(init)); }
	getItem (k) { return this.map.has(k) ? this.map.get(k) : null; }
	setItem (k, v) { this.map.set(k, `${v}`); }
	removeItem (k) { this.map.delete(k); }
}
const makeBC = () => {
	const chans = new Map();
	return class FakeBC {
		constructor (name) { this.name = name; (chans.get(name) || chans.set(name, new Set()).get(name)).add(this); this.onmessage = null; }
		postMessage (data) { chans.get(this.name).forEach(c => { if (c !== this) c.onmessage?.({data: JSON.parse(JSON.stringify(data))}); }); }
		close () { chans.get(this.name).delete(this); }
	};
};
class FakeWin {
	constructor () { this.ls = new Set(); }
	addEventListener (t, fn) { if (t === "storage") this.ls.add(fn); }
	removeEventListener (t, fn) { if (t === "storage") this.ls.delete(fn); }
	fire (key) { this.ls.forEach(fn => fn({key})); }
}

const STD = Ser.deserializeSettings({et: false, exr: "2024"});
const TGTT = Ser.deserializeSettings({et: true, exr: "thelemar"});

/** Kira: level 5 Ranger. Dex 14, Wis 16, Str 15, expertise Survival, proficient Perception, +1 initiative. */
const kira = () => Ser.deserialize({
	id: "pt-kira",
	n: "Kira Ashvale",
	cl: [{n: "Ranger", l: 5, s: "XPHB"}],
	ab: {str: 15, dex: 14, con: 12, int: 10, wis: 16, cha: 8},
	sp: {survival: 2, perception: 1, might: 1},
	tp: ["Cartographer's Tools"],
	lng: ["Common", "Elvish", "Sylvan"],
	ac: 15,
	hp: {c: 31, m: 44, t: 5},
	spd: {walk: 30, fly: 60},
	exh: 2,
	cw: 61,
	ja: 2,
	cnd: [{n: "Poisoned", s: "XPHB"}],
	bon: {initiative: 1, passives: {perception: 2}},
	csid: "cs-kira-123",
});
const bram = () => Ser.deserialize({id: "pt-bram", n: "Bram", cl: [{n: "Fighter", l: 3}], ab: {dex: 9}});

const CONTRACT_FIELDS = [
	"id", "name", "classes", "abilities", "skillProficiencies", "toolProficiencies", "journeyActions",
	"abilityMods", "profBonus", "skillBonuses", "passives",
	"hp", "conditions", "exhaustion",
	"speed", "currentWeight", "carryCapacity",
	"ac", "initiativeBonus", "characterSheetId", "importStatus", "isPresent",
];

describe("toRosterCharacter — every contract field", () => {
	test("standard rules: identity, derived values, state, movement, combat", () => {
		const rc = toRosterCharacter(kira(), STD);
		expect(Object.keys(rc).sort()).toEqual([...CONTRACT_FIELDS].sort());

		expect(rc.id).toBe("pt-kira");
		expect(rc.name).toBe("Kira Ashvale");
		expect(rc.classes).toEqual([{name: "Ranger", source: "XPHB", level: 5}]);
		expect(rc.abilities).toEqual({str: 15, dex: 14, con: 12, int: 10, wis: 16, cha: 8});
		expect(rc.toolProficiencies).toEqual(["Cartographer's Tools"]);
		expect(rc.journeyActions).toBe(2);

		expect(rc.abilityMods).toEqual({str: 2, dex: 2, con: 1, int: 0, wis: 3, cha: -1});
		expect(rc.profBonus).toBe(3);
		expect(rc.skillProficiencies.survival).toBe(2);
		expect(rc.skillProficiencies.perception).toBe(1);
		expect(rc.skillProficiencies.athletics).toBe(0);
		expect(rc.skillBonuses.survival).toBe(9); // Wis 3 + 2 × PB 3
		expect(rc.skillBonuses.perception).toBe(6);
		expect(rc.passives.perception).toBe(18); // 10 + 6 + 2 passive bonus
		expect(rc.passives.insight).toBe(13);

		expect(rc.hp).toEqual({current: 31, max: 44, temp: 5});
		expect(rc.conditions).toEqual([{name: "Poisoned", source: "XPHB"}]);
		expect(rc.exhaustion).toBe(2);

		// 2024 exhaustion 2 → −10 ft on every mode the character has.
		expect(rc.speed).toEqual({walk: 20, fly: 50, swim: 0, climb: 0, burrow: 0});
		expect(rc.currentWeight).toBe(61);
		expect(rc.carryCapacity).toBe(225); // Str 15 × 15

		expect(rc.ac).toBe(15);
		expect(rc.initiativeBonus).toBe(3); // Dex 2 + stored +1
		expect(rc.characterSheetId).toBe("cs-kira-123");
		expect(rc.importStatus).toBe("unknown");
	});

	test("the 18 core skill keys only while TGTT is off; derived maps share them", () => {
		const rc = toRosterCharacter(kira(), STD);
		const keys = [...E.STANDARD_SKILLS].sort();
		expect(keys).toHaveLength(18);
		for (const m of ["skillProficiencies", "skillBonuses", "passives"]) expect(Object.keys(rc[m]).sort()).toEqual(keys);
		for (const k of E.TGTT_SKILLS) expect(rc.skillBonuses).not.toHaveProperty(k);
	});

	test("TGTT on: the 7 TGTT skills appear, with Linguistics and carry rules from the engine", () => {
		const rc = toRosterCharacter(kira(), TGTT);
		expect(Object.keys(rc).sort()).toEqual([...CONTRACT_FIELDS].sort());
		const keys = [...E.STANDARD_SKILLS, ...E.TGTT_SKILLS].sort();
		expect(keys).toHaveLength(25);
		for (const m of ["skillProficiencies", "skillBonuses", "passives"]) expect(Object.keys(rc[m]).sort()).toEqual(keys);
		expect(rc.skillProficiencies.might).toBe(1);
		expect(rc.skillBonuses.linguistics).toBe(5); // Wis 3 + 2 non-Common languages
		expect(rc.carryCapacity).toBe(E.getCarryCapacity(kira(), TGTT));
		expect(rc.carryCapacity).toBe((10 + 2 + 3) * 10); // passive Might (Str 2 + PB 3) × 10
		// Thelemar exhaustion is not the 2024 flat penalty.
		expect(rc.speed).toEqual(E.getEffectiveSpeeds(kira(), TGTT));
	});

	test("defaults: no initiative bonus → Dex mod; no sheet id → null; downed → speed 0", () => {
		const rc = toRosterCharacter(bram(), STD);
		expect(rc.initiativeBonus).toBe(-1);
		expect(rc.characterSheetId).toBeNull();
		expect(rc.ac).toBe(10);
		expect(rc.classes).toEqual([{name: "Fighter", source: null, level: 3}]);

		const downed = Ser.deserialize({id: "d", n: "D", hp: {c: 0, m: 20}});
		expect(toRosterCharacter(downed, STD).speed.walk).toBe(0);
	});
});

describe("buildEnvelope + the Journey Tracker reader", () => {
	test("v1 envelope, settings projection, parses with Journey's parseEnvelope/mapRoster", () => {
		const env = buildEnvelope([kira(), bram()], TGTT, {now: 1_700_000_000_000});
		expect(env).toMatchObject({v: 1, updatedAt: 1_700_000_000_000, settings: {enableTgtt: true, exhaustionRules: "thelemar"}});
		expect(env.characters).toHaveLength(2);

		const parsed = jtParseEnvelope(JSON.stringify(env));
		expect(parsed).not.toBeNull();
		const [p] = jtMapRoster(parsed);
		expect(p).toMatchObject({
			id: "pt-kira",
			name: "Kira Ashvale",
			journeyActions: 2,
			profBonus: 3,
			passivePerception: 18,
			status: {hp: {current: 31, max: 44, temp: 5}, exhaustion: 2, conditions: ["Poisoned"]},
		});
		expect(p.overrides.skillBonuses.linguistics).toBe(5);
	});

	test("exhaustion rules are normalized to the contract's three values", () => {
		expect(buildEnvelope([], {exhaustionRules: "standard"}).settings.exhaustionRules).toBe("standard");
		expect(buildEnvelope([], {exhaustionRules: "2024"}).settings.exhaustionRules).toBe("2024");
		expect(buildEnvelope([], {exhaustionRules: "bogus"}).settings.exhaustionRules).toBe("thelemar");
		expect(buildEnvelope([], {}).settings).toEqual({enableTgtt: false, exhaustionRules: "thelemar"});
	});
});

describe("PartyRosterStore transport", () => {
	let ls, BC, win, writer, reader;
	beforeEach(() => {
		ls = new FakeStorage();
		BC = makeBC();
		win = new FakeWin();
		writer = createPartyRosterStore({localStorage: ls, BroadcastChannel: BC, win: new FakeWin()});
		reader = createPartyRosterStore({localStorage: ls, BroadcastChannel: BC, win});
	});

	test("get(): null when missing, garbage or not v1", () => {
		expect(reader.get()).toBeNull();
		ls.setItem(ROSTER_KEY, "{not json");
		expect(reader.get()).toBeNull();
		ls.setItem(ROSTER_KEY, JSON.stringify({v: 2, characters: []}));
		expect(reader.get()).toBeNull();
		ls.setItem(ROSTER_KEY, JSON.stringify({v: 1}));
		expect(reader.get()).toBeNull();
	});

	test("publish writes the raw key and get() reads it back", () => {
		const env = writer.publish([kira()], STD, {now: 5});
		expect(JSON.parse(ls.getItem(ROSTER_KEY))).toEqual(env);
		expect(reader.get()).toEqual(env);
		expect(reader.get().characters[0].characterSheetId).toBe("cs-kira-123");
	});

	test("subscribe: silent on subscribe, then BroadcastChannel {type:'roster', envelope}", () => {
		const fn = jest.fn();
		const off = reader.subscribe(fn);
		expect(fn).not.toHaveBeenCalled();

		const raw = jest.fn();
		const tap = new BC(ROSTER_CHANNEL);
		tap.onmessage = ev => raw(ev.data);

		const env = writer.publish([kira()], STD, {now: 7});
		expect(fn).toHaveBeenCalledTimes(1);
		expect(fn).toHaveBeenLastCalledWith(env);
		expect(raw).toHaveBeenLastCalledWith({type: "roster", envelope: env});

		off();
		writer.publish([bram()], STD, {now: 8});
		expect(fn).toHaveBeenCalledTimes(1);
		tap.close();
	});

	test("clear removes the key and broadcasts null", () => {
		writer.publish([kira()], STD);
		const fn = jest.fn();
		reader.subscribe(fn);
		writer.clear();
		expect(ls.getItem(ROSTER_KEY)).toBeNull();
		expect(fn).toHaveBeenLastCalledWith(null);
	});

	test("failed clear keeps the previous roster and sends no false removal", () => {
		const env = writer.publish([kira()], STD);
		const fn = jest.fn();
		reader.subscribe(fn);
		jest.spyOn(ls, "removeItem").mockImplementation(() => { throw new Error("blocked"); });
		const result = writer.clear();
		expect(reader.get()).toEqual(env);
		expect(fn).not.toHaveBeenCalled();
		expect(result).toBe(false);
	});

	test("absent or silently non-writing storage cannot announce a publish or clear", () => {
		const fn = jest.fn();
		reader.subscribe(fn);
		const missing = createPartyRosterStore({localStorage: null, BroadcastChannel: BC});
		expect(missing.publish([bram()], STD)).toBeNull();
		expect(missing.clear()).toBe(false);
		jest.spyOn(ls, "setItem").mockImplementationOnce(() => {});
		expect(writer.publish([bram()], STD)).toBeNull();
		ls.setItem(ROSTER_KEY, JSON.stringify(buildEnvelope([kira()], STD)));
		jest.spyOn(ls, "removeItem").mockImplementationOnce(() => {});
		expect(writer.clear()).toBe(false);
		expect(fn).not.toHaveBeenCalled();
	});

	test("without BroadcastChannel the storage event delivers (and other keys are ignored)", () => {
		const noBcWriter = createPartyRosterStore({localStorage: ls, BroadcastChannel: null, win: new FakeWin()});
		const noBcReader = createPartyRosterStore({localStorage: ls, BroadcastChannel: null, win});
		const fn = jest.fn();
		const off = noBcReader.subscribe(fn);
		const env = noBcWriter.publish([kira()], STD, {now: 9});
		expect(fn).not.toHaveBeenCalled(); // same tab: no storage event

		win.fire("somethingElse");
		expect(fn).not.toHaveBeenCalled();
		win.fire(ROSTER_KEY);
		expect(fn).toHaveBeenLastCalledWith(env);

		off();
		win.fire(ROSTER_KEY);
		expect(fn).toHaveBeenCalledTimes(1);
	});

	test("publishEnvelope rejects a non-v1 envelope; a storage failure returns null", () => {
		expect(() => writer.publishEnvelope({v: 2, characters: []})).toThrow();
		const broken = createPartyRosterStore({localStorage: {getItem: () => null, setItem: () => { throw new Error("quota"); }}, BroadcastChannel: null});
		expect(broken.publish([kira()], STD)).toBeNull();
	});
});

describe("the shared instance", () => {
	test("is on globalThis and resolves globals at call time", () => {
		expect(globalThis.PartyRosterStore).toBe(PartyRosterStore);
		const prev = globalThis.localStorage;
		globalThis.localStorage = new FakeStorage({[ROSTER_KEY]: JSON.stringify({v: 1, updatedAt: 1, settings: {}, characters: []})});
		try {
			expect(PartyRosterStore.get()).toMatchObject({v: 1, characters: []});
		} finally {
			globalThis.localStorage = prev;
		}
	});
});
