/**
 * PartyTrackerImporter re-import identity (js/dmscreen/partytracker/dmscreen-partytracker-import.js) and
 * DmScreenUtil.getPartyTrackerCharacters' preference for the shared roster over legacy panels.
 */

import {PartyTrackerImporter as Imp} from "../../../js/dmscreen/partytracker/dmscreen-partytracker-import.js";
import {DmScreenUtil} from "../../../js/dmscreen/dmscreen-util.js";
import {PANEL_TYP_PARTY_TRACKER} from "../../../js/dmscreen/dmscreen-consts.js";

let uidN = 0;
globalThis.CryptUtil = {uid: () => `uid-${++uidN}`};

const cs = (over = {}) => ({
	id: "cs-1",
	name: "Kira",
	classes: [{name: "Ranger", level: 5, source: "XPHB"}],
	abilities: {str: 12, dex: 16, con: 14, int: 10, wis: 14, cha: 8},
	hp: {current: 30, max: 40, temp: 0},
	...over,
});

describe("PartyTrackerImporter — characterSheetId", () => {
	test("the Character Sheet id is kept; a sheet without one maps to null", () => {
		expect(Imp.mapCharacterSheetData(cs()).characterSheetId).toBe("cs-1");
		expect(Imp.mapCharacterSheetData(cs({id: undefined})).characterSheetId).toBeNull();
		expect(Imp.mapCharacterSheetData(cs({id: 42})).characterSheetId).toBeNull();
	});

	test("findReimportMatch: the id wins over an earlier name match; name is the fallback", () => {
		const party = [
			{id: "p1", name: "Kira", characterSheetId: null},
			{id: "p2", name: "Someone else", characterSheetId: "cs-1"},
		];
		const incoming = Imp.mapCharacterSheetData(cs());
		expect(Imp.findReimportMatch(party, incoming)).toEqual({index: 1, matchedBy: "characterSheetId"});
		expect(Imp.findReimportMatch([party[0]], incoming)).toEqual({index: 0, matchedBy: "name"});
		// A same-named member that belongs to a *different* sheet is not this one.
		expect(Imp.findReimportMatch([{id: "p3", name: "KIRA", characterSheetId: "cs-other"}], incoming)).toBeNull();
		// No id on the incoming sheet: name matching is all there is.
		expect(Imp.findReimportMatch([{id: "p3", name: "kira", characterSheetId: "cs-other"}], Imp.mapCharacterSheetData(cs({id: undefined}))))
			.toEqual({index: 0, matchedBy: "name"});
		expect(Imp.findReimportMatch([], incoming)).toBeNull();
	});

	test("mergeReimport: replacement uses file HP only when requested, Party Tracker fields survive", () => {
		const old = {
			...Imp.mapCharacterSheetData(cs()),
			id: "roster-id",
			name: "Kira",
			counters: [{name: "Luck", current: 1, max: 3}],
			notes: "Owes Bram 5 gp",
			bonuses: {skills: {stealth: 1}, saves: {}, passives: {}},
			overrides: {passivePerception: 20},
			journeyActions: ["scout"],
			diseases: [{name: "Sewer Plague"}],
		};
		const incoming = Imp.mapCharacterSheetData(cs({name: "Kira Ashvale", hp: {current: 5, max: 45, temp: 0}}));
		expect(Imp.mergeReimport(old, incoming).hp).toEqual({current: 30, max: 45, temp: 0});
		const merged = Imp.mergeReimport(old, incoming, {replaceCombat: true});
		expect(merged).toMatchObject({
			id: "roster-id",
			name: "Kira Ashvale",
			hp: {current: 5, max: 45},
			counters: old.counters,
			notes: old.notes,
			bonuses: old.bonuses,
			overrides: old.overrides,
			journeyActions: ["scout"],
			diseases: old.diseases,
			characterSheetId: "cs-1",
		});
	});
});

describe("PartyTrackerImporter — initiative bonus", () => {
	test("the sheet's stored custom initiative modifier becomes sheetBonuses.initiative, not the DM's bonus", () => {
		expect(Imp.mapCharacterSheetData(cs({customModifiers: {initiative: 5}})).sheetBonuses.initiative).toBe(5);
		expect(Imp.mapCharacterSheetData(cs({customModifiers: {initiative: -1}})).sheetBonuses.initiative).toBe(-1);
		for (const over of [{}, {customModifiers: {}}, {customModifiers: {initiative: 0}}, {customModifiers: {initiative: "x"}}]) {
			const c = Imp.mapCharacterSheetData(cs(over));
			expect(c.sheetBonuses.initiative).toBe(0);
			expect(c.bonuses).toEqual({skills: {}, saves: {}, passives: {}});
		}
	});

	test("re-import: the sheet's bonus is replaced; the DM's bonus survives", () => {
		const old = {...Imp.mapCharacterSheetData(cs({customModifiers: {initiative: 3}})), id: "r", bonuses: {skills: {stealth: 1}, saves: {}, passives: {}, initiative: 2}};
		const merged = Imp.mergeReimport(old, Imp.mapCharacterSheetData(cs({customModifiers: {initiative: 5}})));
		expect(merged.bonuses).toEqual(old.bonuses);
		expect(merged.sheetBonuses.initiative).toBe(5);
		expect(Imp.mergeReimport(old, Imp.mapCharacterSheetData(cs())).sheetBonuses.initiative).toBe(0);
	});

	test("re-import of a character imported before sheetBonuses: its old sheet-sourced initiative moves out of bonuses", () => {
		const legacy = {...Imp.mapCharacterSheetData(cs()), id: "r", sheetBonuses: null, bonuses: {skills: {}, saves: {}, passives: {}, initiative: 5}};
		const merged = Imp.mergeReimport(legacy, Imp.mapCharacterSheetData(cs({customModifiers: {initiative: 5}})));
		expect(merged.bonuses).toEqual({skills: {}, saves: {}, passives: {}});
		expect(merged.sheetBonuses.initiative).toBe(5);
		// A sheet without an initiative bonus leaves the old value alone (it may be the DM's own).
		expect(Imp.mergeReimport(legacy, Imp.mapCharacterSheetData(cs())).bonuses.initiative).toBe(5);
		// A manual name match has never been linked: its initiative belongs to the DM.
		const manual = {...legacy, characterSheetId: null};
		expect(Imp.mergeReimport(manual, Imp.mapCharacterSheetData(cs({customModifiers: {initiative: 3}}))).bonuses.initiative).toBe(5);
	});
});

describe("DmScreenUtil.getPartyTrackerCharacters", () => {
	const board = apps => ({
		getPanelsByType: type => (type === PANEL_TYP_PARTY_TRACKER && apps.length
			? [{tabDatas: apps.map(panelApp => ({type, panelApp}))}]
			: []),
	});
	const roster = {get: () => ({v: 1, characters: [{id: "r1", name: "Roster Kira"}]})};

	const app = {getLegacyCharacters: () => [{id: "a", name: "Panel Aria"}]};

	test("the shared roster wins over a legacy panel on the board", () => {
		expect(DmScreenUtil.getPartyTrackerCharacters({board: board([app]), roster}).map(c => c.name)).toEqual(["Roster Kira"]);
	});

	test("Initiative import excludes absentees, including an all-absent roster, never resurrecting legacy heroes", () => {
		const active = {id: "r1", name: "Kira"};
		const absent = {id: "r2", name: "Bram", isPresent: false};
		const get = characters => DmScreenUtil.getPartyTrackerCharacters({board: board([app]), roster: {get: () => ({v: 1, characters})}});
		expect(get([active, absent])).toEqual([active]);
		expect(get([absent])).toEqual([]);
		expect(DmScreenUtil.getPartyTrackerCharacters({board: board([{getLegacyCharacters: () => [absent]}]), roster: {get: () => null}})).toEqual([]);
	});

	test("a roster with no characters still wins: the page is the source of truth", () => {
		expect(DmScreenUtil.getPartyTrackerCharacters({board: board([app]), roster: {get: () => ({v: 1, characters: []})}})).toEqual([]);
	});

	test("no roster → the legacy panels' saved characters; neither → empty", () => {
		expect(DmScreenUtil.getPartyTrackerCharacters({board: board([app]), roster: {get: () => null}}).map(c => c.name)).toEqual(["Panel Aria"]);
		expect(DmScreenUtil.getPartyTrackerCharacters({board: board([]), roster: {get: () => null}})).toEqual([]);
	});
});
