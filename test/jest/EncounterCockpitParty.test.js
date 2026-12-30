import "../../js/parser.js";
import "../../js/utils.js";
import {EncounterWorkspaceState, getEncounterEffectiveMonster} from "../../js/encounterworkspace/encounterworkspace-state.js";
import {getEncounterMonsterXp} from "../../js/encounterworkspace/encounterworkspace-assessment.js";
import {getEncounterDerived} from "../../js/encounterworkspace/encounterworkspace-derived.js";
import {
	ENCOUNTER_PARTY_DEFAULTS,
	getEncounterCombatSummary,
	getEncounterPartyFromRoster,
	getEncounterAbsentIds,
	getEncounterPresentState,
	getEncounterPartyStatsFromCharacter,
	getEncounterRosterAgeText,
	getEncounterRosterLevels,
	pGetEncounterSavedCharacters,
	withEncounterAppliedCr,
	withEncounterCombatEnded,
	withEncounterPartyMembers,
	withEncounterPartyRefreshedFromRoster,
	withoutEncounterAppliedCr,
} from "../../js/encounterworkspace/encounterworkspace-party.js";
import {buildEnvelope} from "../../js/partytracker/partytracker-roster.js";
import {byId, pGetCockpitState} from "./encounter-cockpit-fixtures.js";

// Shape of a raw `CharacterSheetState#toJson()` record as stored under "charsheet-characters".
const getCharacter = (overrides = {}) => ({
	id: "char-aria",
	_savedAt: 200,
	name: "Aria",
	classes: [{name: "Fighter", source: "XPHB", level: 4}, {name: "Rogue", source: "XPHB", level: 1}],
	abilities: {str: 16, dex: 14, con: 14, int: 10, wis: 12, cha: 8},
	abilityBonuses: {dex: 2, wis: 1},
	customModifiers: {initiative: 1, speed: {walk: 5}},
	hp: {current: 30, max: 44, temp: 3},
	ac: {base: 10, armor: {ac: 14, type: "medium"}, shield: true, bonuses: [{value: 1}], itemBonus: 0},
	speed: {walk: 30},
	skillProficiencies: {perception: 2},
	...overrides,
});

// Party Tracker characters (the deserialized store shape) → a real `partyRoster.v1` envelope, as the page publishes it.
const getPtCharacter = (overrides = {}) => ({
	id: "pc1",
	name: "Bram",
	classes: [{name: "Cleric", source: "XPHB", level: 3}, {name: "Fighter", source: "XPHB", level: 2}],
	abilities: {str: 12, dex: 14, con: 14, int: 10, wis: 16, cha: 8},
	skillProficiencies: {perception: 1},
	bonuses: {initiative: 1},
	hp: {current: 20, max: 38, temp: 2},
	ac: 18,
	characterSheetId: null,
	...overrides,
});
const getRoster = (chars, {now = 1_000_000} = {}) => buildEnvelope(chars, {enableTgtt: false}, {now});

const newIds = () => {
	let ix = 0;
	return () => `p${++ix}`;
};

describe("Encounter Cockpit party", () => {
	it("attendance filters imports, refresh and live combat without deleting or editing saved snapshots", async () => {
		const base = await pGetCockpitState();
		const roster = getRoster([getPtCharacter(), getPtCharacter({id: "pc2", name: "Kira", characterSheetId: "sheet-kira"})]);
		const {state} = withEncounterPartyMembers(base, {members: getEncounterPartyFromRoster(roster), fnUid: newIds()});
		const before = JSON.stringify(state);
		const absent = getRoster([getPtCharacter({isPresent: false, hp: {current: 1, max: 38, temp: 0}}), getPtCharacter({id: "pc2", name: "Kira", characterSheetId: "sheet-kira"})]);
		expect(getEncounterPartyFromRoster(absent).map(p => p.characterId)).toEqual(["sheet-kira"]);
		const ids = getEncounterAbsentIds(state, absent);
		expect(ids.size).toBe(1);
		expect(getEncounterPresentState(state, absent).instances.filter(p => p.kind === "party").map(p => p.party.characterId)).toEqual(["sheet-kira"]);
		expect(withEncounterPartyRefreshedFromRoster(state, absent).updated).toEqual([]);
		expect(JSON.stringify(state)).toBe(before);
		expect(getEncounterPresentState(state, roster)).toBe(state);
		expect(getEncounterAbsentIds(state, null).size).toBe(0);
		expect(getEncounterAbsentIds(state, {...absent, characters: [...absent.characters, absent.characters[0]]}).size).toBe(0);
	});

	it("reads encounter stats from a saved character record", () => {
		const stats = getEncounterPartyStatsFromCharacter(getCharacter());
		// dex 16 (+3), wis 13 (+1), level 5 → PB 3, Perception expertise.
		expect(stats).toMatchObject({
			characterId: "char-aria",
			name: "Aria",
			level: 5,
			ac: 14 + 2 + 2 + 1,
			hpMax: 44,
			hpCurrent: 30,
			hpTemp: 3,
			speed: 35,
			initBonus: 4,
			passive: 10 + 1 + 6,
			approximate: ["ac", "initBonus", "passive"],
		});
		const live = getEncounterPartyStatsFromCharacter(getCharacter(), {derived: {ac: 20, passive: 18}});
		expect(live).toMatchObject({ac: 20, passive: 18, approximate: ["initBonus"]});
		expect(getEncounterPartyStatsFromCharacter({hp: {}}).name).toBe("Unnamed Character");
	});

	it("lists saved characters newest first and tolerates an empty store", async () => {
		const storage = {pGet: async key => key === "charsheet-characters" ? [getCharacter(), getCharacter({id: "char-b", name: "Bram", _savedAt: 900, classes: []})] : null};
		const list = await pGetEncounterSavedCharacters({storage});
		expect(list.map(it => it.label)).toEqual(["Bram", "Aria — Fighter/Rogue 5"]);
		expect(await pGetEncounterSavedCharacters({storage: {pGet: async () => null}})).toEqual([]);
		await expect(pGetEncounterSavedCharacters({storage: {pGet: async () => ({})}})).rejects.toThrow("malformed");
	});

	it("adds saved and manual party members as valid party instances, skipping duplicates", async () => {
		let state = await pGetCockpitState([["Goblin", 1]]);
		const fnUid = newIds();
		const saved = getEncounterPartyStatsFromCharacter(getCharacter());
		const result = withEncounterPartyMembers(state, {members: [saved, {name: "Guest", ac: 12, hpMax: 9, speed: 25, initBonus: 1, passive: 11}], fnUid});
		state = result.state;
		expect(result.addedIds).toEqual(["p1", "p2"]);
		const aria = byId(state, "p1");
		expect(aria).toMatchObject({
			kind: "party",
			hash: "party:char-aria",
			customGroup: "Party",
			hp: {current: 30, max: 44, temp: 3},
			party: {characterId: "char-aria", ac: 19, passive: 17, speed: 35, initBonus: 4},
		});
		expect(getEncounterEffectiveMonster(aria)).toMatchObject({name: "Aria", ac: [19], dex: 18});
		expect(byId(state, "p2")).toMatchObject({hash: "party:guest", hp: {current: 9, max: 9}, party: {characterId: null}});
		expect(state.selectedIds).toEqual(["c1"]);

		const again = withEncounterPartyMembers(state, {members: [saved, {name: "Guest", hpMax: 5}], fnUid, group: null});
		expect(again.skipped).toEqual([{name: "Aria", reason: "already in the encounter"}]);
		expect(byId(again.state, again.addedIds[0])).toMatchObject({hash: "party:guest-2", customGroup: null});
		expect(() => EncounterWorkspaceState.validate(again.state)).not.toThrow();
	});

	it("summarises combat, awards XP for defeated foes per party member and ends combat", async () => {
		let state = await pGetCockpitState([["Goblin", 3]]);
		state = withEncounterPartyMembers(state, {members: [{name: "A", hpMax: 10}, {name: "B", hpMax: 10}], fnUid: newIds()}).state;
		state = EncounterWorkspaceState.validate({
			...state,
			turn: {...state.turn, round: 3, activeId: "c3"},
			instances: state.instances.map(it => it.id === "c3" ? {...it, initiative: 12} : it.id === "c1" ? {...it, hp: {...it.hp, current: 0}} : it.id === "c2" ? {...it, defeated: true} : it.id === "p2" ? {...it, hp: {...it.hp, current: 0}} : it),
		});
		const summary = getEncounterCombatSummary(state, {labels: new Map([["c1", "Goblin 1"]])});
		expect(summary).toMatchObject({
			rounds: 3,
			xp: 100,
			perMember: 50,
			unratedCount: 0,
			remaining: ["Goblin"],
			party: [{id: "p1", down: false}, {id: "p2", down: true}],
		});
		expect(summary.defeated.map(it => [it.label, it.xp])).toEqual([["Goblin 1", 50], ["Goblin", 50]]);

		const ended = withEncounterCombatEnded(state);
		expect(ended.state.combat.status).toBe("ended");
		expect(ended.text).toBe("Combat ended after 3 rounds. 100 XP awarded — 50 each.");
		expect(withEncounterCombatEnded(state, {award: false}).text).toBe("Combat ended after 3 rounds. No XP awarded.");
	});

	it("applies an estimated CR (changing XP), replaces it on re-apply and undoes it", async () => {
		let state = await pGetCockpitState([["Goblin", 2]]);
		const xp = id => getEncounterMonsterXp(getEncounterEffectiveMonster(byId(state, id)));
		expect(xp("c1")).toBe(50);
		state = withEncounterAppliedCr(state, {ids: ["c1"], cr: "1"}).state;
		expect(xp("c1")).toBe(200);
		expect(xp("c2")).toBe(50);
		state = withEncounterAppliedCr(state, {ids: ["c1"], cr: "1/2"}).state;
		expect(xp("c1")).toBe(100);
		expect(byId(state, "c1").statblockOperations.filter(it => it.id === "apply-cr")).toHaveLength(1);
		state = withoutEncounterAppliedCr(state, {ids: ["c1"]}).state;
		expect(xp("c1")).toBe(50);
		expect(() => withEncounterAppliedCr(state, {ids: ["c1"], cr: "banana"})).toThrow("valid challenge rating");
	});

	describe("Party Tracker roster", () => {
		it("maps a published roster to encounter stats, linking by sheet id or pt:<id>", () => {
			const [bram, cara] = getEncounterPartyFromRoster(getRoster([getPtCharacter(), getPtCharacter({id: "pc2", name: "Cara", characterSheetId: "char-cara"})]));
			// dex 14 (+2) + 1 initiative bonus; passive 10 + wis 16 (+3) + PB 3 (level 5).
			expect(bram).toEqual({
				characterId: "pt:pc1",
				name: "Bram",
				level: 5,
				classLine: "Cleric 3 / Fighter 2",
				ac: 18,
				hpMax: 38,
				hpCurrent: 20,
				hpTemp: 2,
				speed: 30,
				initBonus: 3,
				passive: 16,
				isEstimated: false,
				missing: [],
			});
			expect(cara.characterId).toBe("char-cara");
		});

		it("recognises only explicit estimates and keeps import metadata out of encounter saves", async () => {
			const roster = getRoster([getPtCharacter(), getPtCharacter({id: "pc2", characterSheetId: "char-cara"}), getPtCharacter({id: "pc3"})]);
			roster.characters[0].importStatus = "unknown";
			roster.characters[1].importStatus = "estimated";
			const members = getEncounterPartyFromRoster(roster);
			expect(members.filter(it => it.isEstimated).map(it => it.characterId)).toEqual(["char-cara"]);
			const {state} = withEncounterPartyMembers(await pGetCockpitState([]), {members, fnUid: newIds()});
			expect(byId(state, "p2").party.characterId).toBe("char-cara");
			expect(byId(state, "p2").party).not.toHaveProperty("isEstimated");
		});

		it("falls back to encounter defaults for fields an old or partial roster lacks", async () => {
			const [blank, oldRoster] = getEncounterPartyFromRoster({v: 1,
				characters: [
					{id: "x", name: "  ", hp: {max: 0}},
					{id: "y", name: "Old", abilityMods: {dex: 2}, ac: 15, hp: {current: 99, max: 12}, speed: {walk: 25}, passives: {perception: 13}},
				]});
			const D = ENCOUNTER_PARTY_DEFAULTS;
			expect(blank).toMatchObject({characterId: "pt:x", name: "Unnamed Character", level: null, classLine: "", ac: D.ac, hpMax: D.hpMax, hpCurrent: null, hpTemp: 0, speed: D.speed, initBonus: D.initBonus, passive: D.passive});
			expect(blank.missing.sort()).toEqual(["ac", "hpMax", "hpTemp", "initBonus", "passive", "speed"]);
			// No `initiativeBonus` (written before it was added): the Dex modifier stands in. Current HP is clamped.
			expect(oldRoster).toMatchObject({initBonus: 2, hpCurrent: 12, hpMax: 12, speed: 25, passive: 13, missing: ["hpTemp"]});

			const added = withEncounterPartyMembers(await pGetCockpitState([]), {members: [blank, oldRoster], fnUid: newIds()});
			expect(added.addedIds).toEqual(["p1", "p2"]);
			expect(byId(added.state, "p1")).toMatchObject({hp: {current: 1, max: 1, temp: 0}, party: {characterId: "pt:x", ac: 10, passive: 10, speed: 30, initBonus: 0}});
		});

		it("is empty without a roster, and an empty roster adds nobody", () => {
			for (const envelope of [null, undefined, {}, {v: 1, characters: "junk"}, {v: 1, characters: [null, 3]}]) {
				expect(getEncounterPartyFromRoster(envelope)).toEqual([]);
				expect(getEncounterRosterLevels(envelope).size).toBe(0);
			}
		});

		it("adds the whole party as valid party instances and skips members already in the encounter", async () => {
			const roster = getRoster([getPtCharacter(), getPtCharacter({id: "pc2", name: "Cara", characterSheetId: "char-aria"})]);
			let state = await pGetCockpitState([["Goblin", 1]]);
			// Cara's sheet is already in the fight as Aria: the roster entry is the same character.
			state = withEncounterPartyMembers(state, {members: [getEncounterPartyStatsFromCharacter(getCharacter())], fnUid: () => "s1"}).state;
			const result = withEncounterPartyMembers(state, {members: getEncounterPartyFromRoster(roster), fnUid: newIds()});
			expect(result.addedIds).toEqual(["p1"]);
			expect(result.skipped).toEqual([{name: "Cara", reason: "already in the encounter"}]);
			expect(byId(result.state, "p1")).toMatchObject({
				kind: "party",
				hash: "party:pt:pc1",
				hp: {current: 20, max: 38, temp: 2},
				party: {characterId: "pt:pc1", ac: 18, passive: 16, speed: 30, initBonus: 3, classLine: "Cleric 3 / Fighter 2"},
			});
			expect(getEncounterEffectiveMonster(byId(result.state, "p1"))).toMatchObject({name: "Bram", ac: [18]});
			expect(() => EncounterWorkspaceState.validate(result.state)).not.toThrow();

			const again = withEncounterPartyMembers(result.state, {members: getEncounterPartyFromRoster(roster), fnUid: newIds()});
			expect(again.addedIds).toEqual([]);
			expect(again.skipped.map(it => it.name)).toEqual(["Bram", "Cara"]);
		});

		it("rates party levels from the roster and describes its age", () => {
			const levels = getEncounterRosterLevels(getRoster([getPtCharacter(), getPtCharacter({id: "pc2", classes: [{name: "Wizard", level: 25}]}), getPtCharacter({id: "pc3", classes: []})]));
			expect([...levels]).toEqual([["pt:pc1", 5], ["pt:pc2", 20]]);

			const now = 10 * 86_400_000;
			const ago = ms => getEncounterRosterAgeText(now - ms, {now});
			expect([ago(5_000), ago(5 * 60_000), ago(3 * 3_600_000), ago(86_400_000), ago(3 * 86_400_000)])
				.toEqual(["just now", "5 min ago", "3 h ago", "1 day ago", "3 days ago"]);
			expect(getEncounterRosterAgeText(null)).toBeNull();
			expect(getEncounterRosterAgeText(now + 60_000, {now})).toBe("just now");
		});

		it("never picks a winner for duplicate identities on either side or matches by name", async () => {
			const bram = getPtCharacter({characterSheetId: "sheet-bram"});
			const cara = getPtCharacter({id: "cara", name: "Cara"});
			const members = getEncounterPartyFromRoster(getRoster([bram, cara]));
			const {state} = withEncounterPartyMembers(await pGetCockpitState([]), {members, fnUid: newIds()});
			const changed = {...bram, ac: 21};
			const twin = {...changed, id: "other", ac: 14};
			for (const roster of [[changed, twin], [twin, changed], [{...changed, characterSheetId: "replacement"}]]) {
				const preview = withEncounterPartyRefreshedFromRoster(state, getRoster([...roster, {...cara, ac: 22}]));
				expect(preview.updated.map(it => it.id)).toEqual(["p2"]);
				expect(byId(preview.state, "p1")).toEqual(byId(state, "p1"));
			}
			const duplicate = {...byId(state, "p1"), id: "p3"};
			const fight = EncounterWorkspaceState.validate({...state, instances: [...state.instances, duplicate]});
			expect(withEncounterPartyRefreshedFromRoster(fight, getRoster([changed])).state).toBe(fight);
		});

		it("previews the exact capped values without inventing absent HP or resetting a combat copy", async () => {
			const members = getEncounterPartyFromRoster(getRoster([getPtCharacter(), getPtCharacter({id: "pc2"})]));
			const {state} = withEncounterPartyMembers(await pGetCockpitState([]), {members, fnUid: newIds()});
			const before = structuredClone(state);
			const roster = {
				v: 1,
				characters: [
					{id: "pc1", hp: {current: 99}},
					{id: "pc2", hp: {max: 12, temp: 0}},
				],
			};
			const originalRoster = structuredClone(roster);
			const result = withEncounterPartyRefreshedFromRoster(state, roster);
			expect(state).toEqual(before);
			expect(roster).toEqual(originalRoster);
			expect(result.updated.map(it => it.changes)).toEqual([
				[{key: "hpCurrent", before: 20, after: 38}],
				[{key: "hpCurrent", before: 20, after: 12}, {key: "hpMax", before: 38, after: 12}, {key: "hpTemp", before: 2, after: 0}],
			]);
			expect(result.members).toMatchObject([
				{fightId: "p1", values: {hpCurrent: 99, hpMax: null, hpTemp: null, ac: null}, isLimited: true},
				{fightId: "p2", values: {hpCurrent: null, hpMax: 12, hpTemp: 0, ac: null}, isLimited: true},
			]);
			expect(byId(result.state, "p1").hp).toEqual({current: 38, max: 38, temp: 2});
			expect(byId(result.state, "p2").hp).toEqual({current: 12, max: 12, temp: 0});
			expect(byId(result.state, "p2").party).toEqual(byId(state, "p2").party);
			const unknown = structuredClone(state);
			byId(unknown, "p1").hp.current = null;
			byId(unknown, "p2").hp.current = 42;
			expect(withEncounterPartyRefreshedFromRoster(unknown, {characters: [{id: "pc1"}, {id: "pc2"}]}).state).toBe(unknown);
			const partial = withEncounterPartyRefreshedFromRoster(unknown, {characters: [{id: "pc1", hp: {max: 15}}, {id: "pc2", ac: 17}]});
			expect(byId(partial.state, "p1").hp.current).toBeNull();
			expect(byId(partial.state, "p2").hp.current).toBe(42);
		});

		it("refreshes HP, temp HP and AC without touching initiative or combat state", async () => {
			let state = await pGetCockpitState([["Goblin", 1]]);
			state = withEncounterPartyMembers(state, {members: getEncounterPartyFromRoster(getRoster([getPtCharacter()])), fnUid: newIds()}).state;
			state = EncounterWorkspaceState.validate({
				...state,
				turn: {round: 2, activeId: "p1"},
				combat: {status: "active"},
				instances: state.instances.map(it => it.id === "p1" ? {
					...it,
					initiative: 17,
					conditions: ["Prone"],
					effects: [{id: "ward", name: "Ward", rounds: 2, mods: [{target: "ac", kind: "flat", value: 2}]}],
					deathSaves: {successes: 1, failures: 2, stable: false, dead: false},
				} : it),
			});
			const before = byId(state, "p1");

			const roster = getRoster([getPtCharacter({hp: {current: 7, max: 40, temp: 4}, ac: 20, bonuses: {initiative: 5}})]);
			const {state: next, updated} = withEncounterPartyRefreshedFromRoster(state, roster);
			expect(updated).toEqual([{id: "p1",
				name: "Bram",
				changes: [
					{key: "hpCurrent", before: 20, after: 7},
					{key: "hpMax", before: 38, after: 40},
					{key: "hpTemp", before: 2, after: 4},
					{key: "ac", before: 18, after: 20},
				]}]);
			const after = byId(next, "p1");
			expect(after.hp).toMatchObject({current: 7, max: 40, temp: 4});
			expect(after.party).toEqual({...before.party, ac: 20});
			expect(getEncounterEffectiveMonster(after).ac).toEqual([20]);
			expect(after).toMatchObject({initiative: 17, conditions: before.conditions, effects: before.effects, deathSaves: before.deathSaves});
			expect(getEncounterDerived(next, after).ac).toMatchObject({base: 20, value: 22});
			expect(next.turn).toEqual(state.turn);
			expect(next.combat).toEqual(state.combat);
			expect(byId(next, "c1")).toEqual(byId(state, "c1"));

			// Fields the roster lacks are kept; nothing to change returns the same state.
			const partial = {v: 1, characters: [{id: "pc1", name: "Bram", hp: {current: 5}}]};
			const kept = withEncounterPartyRefreshedFromRoster(next, partial);
			expect(byId(kept.state, "p1").hp).toMatchObject({current: 5, max: 40, temp: 4});
			expect(byId(kept.state, "p1").party.ac).toBe(20);
			const same = withEncounterPartyRefreshedFromRoster(kept.state, partial);
			expect(same.state).toBe(kept.state);
			expect(same.updated).toEqual([]);
			expect(same.members[0].values).toEqual({hpCurrent: 5, hpMax: null, hpTemp: null, ac: null});
			expect(withEncounterPartyRefreshedFromRoster(kept.state, null).state).toBe(kept.state);
		});
	});
});
