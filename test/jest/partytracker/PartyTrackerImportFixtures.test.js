/**
 * Character Sheet → Party Tracker import against real Character Sheet exports: every value the Party Tracker shows
 * for an imported character must equal what the Character Sheet itself shows for that export.
 */

import {jest} from "@jest/globals";
import "../charactersheet/setup.js";
import {readFileSync, readdirSync} from "fs";
import "../../../js/charactersheet/charactersheet-state.js";
import {PartyTrackerImporter as Imp} from "../../../js/dmscreen/partytracker/dmscreen-partytracker-import.js";
import {PartyTrackerCharacterSerializer as Serial} from "../../../js/dmscreen/partytracker/dmscreen-partytracker-serial.js";
import * as E from "../../../js/partytracker/partytracker-engine.js";
import {pDeriveSheetValues} from "../../../js/partytracker/partytracker-cs-derive.js";

const CharacterSheetState = globalThis.CharacterSheetState;
const FIXTURE_DIR = "test/jest/charactersheet/fixtures";
const ABILITIES = ["str", "dex", "con", "int", "wis", "cha"];
const ALL_SKILLS = [...E.STANDARD_SKILLS, ...E.TGTT_SKILLS];
const SETTINGS = {enableTgtt: true, thelemar_linguisticsBonus: true};

const readFixture = name => JSON.parse(readFileSync(`${FIXTURE_DIR}/${name}`, "utf8"));
const fixtureNames = [...readdirSync(FIXTURE_DIR)].filter(f => f.endsWith(".json") && Imp.validate(readFixture(f)).valid);

const loadSheet = json => {
	const st = new CharacterSheetState({isDetached: true});
	st.loadFromJson(JSON.parse(JSON.stringify({...json, exhaustion: 0, conditions: []})));
	return st;
};
const derive = json => pDeriveSheetValues(json, {pLoadState: async () => CharacterSheetState});
/** As the store keeps it: the importer's output round-tripped through the saved format. */
const importChar = (json, derived) => Serial.deserialize(Serial.serialize(Imp.mapCharacterSheetData(json, {derived, settings: SETTINGS})));

describe("Character Sheet import matches the Character Sheet (real exports)", () => {
	test("the fixture set includes the exports this covers", () => {
		expect(fixtureNames).toEqual(expect.arrayContaining(["D_kaios_Petri_2_v2.json", "lorian-tempest-cleric.json", "r21-hochling-illrigger-l10.json"]));
	});

	test.each(fixtureNames)("%s", async (name) => {
		const json = readFixture(name);
		const sheet = loadSheet(json);
		const derived = await derive(json);
		expect(derived).not.toBeNull();
		const c = importChar(json, derived);
		expect(c.importStatus).toBe("calculated");

		const got = {
			ac: c.ac,
			hpMax: c.hp.max,
			initiative: E.getInitiativeBonus(c),
			speed: {...c.speed},
			abilities: {...c.abilities},
			saves: Object.fromEntries(ABILITIES.map(a => [a, E.getSaveBonus(c, a)])),
			skills: Object.fromEntries(ALL_SKILLS.map(s => [s, E.getSkillBonus(c, SETTINGS, s)])),
			passives: Object.fromEntries(ALL_SKILLS.map(s => [s, E.getPassiveScore(c, SETTINGS, s)])),
		};
		const want = {
			ac: sheet.getAc(),
			hpMax: sheet.getMaxHp(),
			initiative: sheet.getInitiative(),
			speed: Object.fromEntries(Object.keys(c.speed).map(t => [t, sheet.getSpeedByType(t)])),
			abilities: Object.fromEntries(ABILITIES.map(a => [a, sheet.getAbilityScore(a)])),
			saves: Object.fromEntries(ABILITIES.map(a => [a, sheet.getSaveMod(a)])),
			skills: Object.fromEntries(ALL_SKILLS.map(s => [s, sheet.getSkillMod(s.toLowerCase())])),
			passives: Object.fromEntries(ALL_SKILLS.map(s => [s, sheet.getPassiveScore(s.toLowerCase())])),
		};
		expect(got).toEqual(want);
	});

	test("spot values: worn armor + Dex, Agile-style skill extras and climb speed are no longer lost", async () => {
		const petri = importChar(readFixture("D_kaios_Petri_2_v2.json"), await derive(readFixture("D_kaios_Petri_2_v2.json")));
		expect(petri.ac).toBe(17);

		const lorianJson = readFixture("lorian-tempest-cleric.json");
		const lorian = importChar(lorianJson, await derive(lorianJson));
		expect(lorian.ac).toBe(12);
		expect(lorian.speed.climb).toBe(30);
		expect(E.getSkillBonus(lorian, SETTINGS, "sleightOfHand")).toBe(6);
		expect(E.getSkillBonus(lorian, SETTINGS, "religion")).toBe(9);
	});
});

describe("Static estimate (the Character Sheet can't load the export)", () => {
	test("AC: worn armor + Dex, shield, unarmored", () => {
		for (const name of ["D_kaios_Petri_2_v2.json", "lorian-tempest-cleric.json", "r21-hochling-illrigger-l10.json"]) {
			const json = readFixture(name);
			expect([name, Imp.mapCharacterSheetData(json).ac]).toEqual([name, loadSheet(json).getAc()]);
		}
	});

	const base = {name: "Kira", classes: [{name: "Fighter", level: 5}], abilities: {str: 16, dex: 14, con: 16, int: 10, wis: 16, cha: 8}};
	test.each([
		["light armor: full Dex", {ac: {armor: {ac: 12, type: "light"}}}, 14],
		["medium armor: Dex capped at 2", {abilities: {...base.abilities, dex: 18}, ac: {armor: {ac: 14, type: "medium"}}}, 16],
		["medium armor: dexterityMax", {abilities: {...base.abilities, dex: 18}, ac: {armor: {ac: 14, type: "medium", dexterityMax: 3}}}, 17],
		["heavy armor: no Dex", {ac: {armor: {ac: 18, type: "heavy"}}}, 18],
		["shield (object) + item bonus + listed bonuses + custom modifier", {ac: {armor: {ac: 18, type: "heavy"}, shield: {ac: 2, bonus: 1}, itemBonus: 1, bonuses: [{value: 1}]}, customModifiers: {ac: 1}}, 24],
		["shield (boolean true) = +2", {ac: {shield: true}}, 14],
		["unarmored: 10 + Dex", {ac: {base: 10}}, 12],
		["Barbarian Unarmored Defense", {classes: [{name: "Barbarian", level: 1}], ac: {}}, 15],
		["Monk Unarmored Defense, no shield bonus", {classes: [{name: "Monk", level: 1}], ac: {shield: true}}, 12],
		["Monk Unarmored Defense", {classes: [{name: "Monk", level: 1}], ac: {}}, 15],
		["AC formula (Draconic Resilience style)", {ac: {}, acFormulas: [{base: 13, addDex: true}]}, 15],
		["AC formula needing no armor is skipped in armor", {ac: {armor: {ac: 11, type: "light"}}, acFormulas: [{base: 13, addDex: true, requireUnarmored: true}]}, 13],
		["conditional AC formula is skipped", {ac: {}, acFormulas: [{base: 18, conditional: true}]}, 12],
		["numeric AC is kept", {ac: 19}, 19],
	])("%s", (_, over, want) => {
		expect(Imp.mapCharacterSheetData({...base, ...over}).ac).toBe(want);
	});

	test("lowercase sheet skill keys map to the Party Tracker's camelCase; unknown skills are dropped", () => {
		const c = Imp.mapCharacterSheetData({...base, skillProficiencies: {sleightofhand: 1, animalhandling: 2, "sleight of hand": 1, crime: 1}});
		expect(Object.fromEntries(Object.entries(c.skillProficiencies).filter(([, v]) => v))).toEqual({sleightOfHand: 1, animalHandling: 2});
		expect(c.skillProficiencies).not.toHaveProperty("crime");
	});
});

describe("sheetBonuses", () => {
	test("survive the saved format; a never-imported character has none", () => {
		const sb = {initiative: 2, skills: {athletics: 4}, saves: {wis: 1}, passives: {perception: 5}};
		const c = Serial.deserialize(Serial.serialize({name: "A", sheetBonuses: sb}));
		expect(c.sheetBonuses).toEqual(sb);
		expect(Serial.deserialize(Serial.serialize({name: "B"})).sheetBonuses).toBeNull();
		expect(Serial.deserialize({n: "C", sb: {initiative: "x", skills: {stealth: 0, arcana: 2.4}}}).sheetBonuses)
			.toEqual({initiative: 0, skills: {arcana: 2}, saves: {}, passives: {}});
	});

	test("re-import replaces the sheet's extras but keeps the DM's own bonuses and overrides", async () => {
		const json = readFixture("lorian-tempest-cleric.json");
		const first = {...importChar(json, await derive(json)), id: "r1", bonuses: {skills: {stealth: 2}, saves: {}, passives: {}, initiative: 1}};
		const reimport = Imp.mapCharacterSheetData(json, {derived: null, settings: SETTINGS});
		const merged = Imp.mergeReimport(first, reimport);
		expect(merged.sheetBonuses).toEqual(reimport.sheetBonuses);
		expect(merged.bonuses).toEqual(first.bonuses);
	});

	test("pDeriveSheetValues: an export the sheet can't load gives null (the static estimate is used)", async () => {
		const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
		expect(await pDeriveSheetValues({name: "X"}, {pLoadState: async () => { throw new Error("no module"); }})).toBeNull();
		warn.mockRestore();
	});

	test("a missing skill total cannot be silently published as calculated", async () => {
		const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
		try {
			const json = readFixture("lorian-tempest-cleric.json");
			class IncompleteSheet extends CharacterSheetState {
				getSkillMod (key) { return key === "arcana" ? NaN : super.getSkillMod(key); }
			}
			const derived = await pDeriveSheetValues(json, {pLoadState: async () => IncompleteSheet});
			expect(derived).toBeNull();
			expect(importChar(json, derived).importStatus).toBe("estimated");
		} finally { warn.mockRestore(); }
	});
});
