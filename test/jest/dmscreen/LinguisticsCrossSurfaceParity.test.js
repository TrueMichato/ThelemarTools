/**
 * Cross-surface TGTT Linguistics parity: the Character Sheet and the DM Screen Party Tracker must
 * report the same Linguistics modifier for the same character. Both route through
 * `js/rules/rules-linguistics.js`; before that the PT kept its own copy which counted duplicate
 * languages twice and read a missing TGTT master as off while the Sheet read it as on.
 */

import "../charactersheet/setup.js";
import {PartyTrackerCharacter} from "../../../js/dmscreen/partytracker/dmscreen-partytracker-character.js";

let CharacterSheetState;

beforeAll(async () => {
	CharacterSheetState = (await import("../../../js/charactersheet/charactersheet-state.js")).CharacterSheetState;
});

const SETTINGS = [
	{name: "on", settings: {enableTgtt: true, thelemar_linguisticsBonus: true}},
	{name: "missing master", settings: {thelemar_linguisticsBonus: true}},
	{name: "master off", settings: {enableTgtt: false, thelemar_linguisticsBonus: true}},
	{name: "subrule off", settings: {enableTgtt: true, thelemar_linguisticsBonus: false}},
];

const LANGUAGE_SETS = [
	{name: "none", languages: []},
	{name: "Common only", languages: ["Common"]},
	{name: "three", languages: ["Common", "Elvish", "Dwarvish", "Giant"]},
	{name: "duplicates", languages: ["Common", "Elvish", "elvish ", "ELVISH", "Dwarvish"]},
	{name: "blank entries", languages: ["", "  ", "Draconic"]},
];

const makeSheet = ({wis, prof, level, languages, settings}) => {
	const state = new CharacterSheetState();
	state._data.classes = [{name: "Fighter", source: "PHB", level}];
	state.setAbilityBase("wis", wis);
	state.setSkillProficiency("linguistics", prof);
	state._data.languages = [...languages];
	state._data.settings = {...settings};
	return state;
};

const makePt = ({wis, prof, level, languages, settings}) => new PartyTrackerCharacter(
	{abilities: {wis}, classes: [{name: "Fighter", level}], skillProficiencies: {linguistics: prof}, languages: [...languages]},
	{...settings},
);

describe("Linguistics parity: Character Sheet ↔ Party Tracker", () => {
	const cases = [];
	for (const s of SETTINGS) {
		for (const l of LANGUAGE_SETS) {
			for (const [wis, prof, level] of [[10, 0, 1], [14, 1, 5], [8, 2, 9]]) {
				cases.push({label: `${s.name} / ${l.name}`, settings: s.settings, languages: l.languages, wis, prof, level});
			}
		}
	}

	test.each(cases)("$label (WIS $wis, prof ×$prof, level $level)", (input) => {
		expect(makePt(input).getSkillBonus("linguistics")).toBe(makeSheet(input).getSkillMod("linguistics"));
	});

	test("duplicate languages count once on both surfaces (B2)", () => {
		const input = {wis: 10, prof: 0, level: 1, settings: SETTINGS[0].settings, languages: ["Common", "Elvish", "elvish ", "Elvish"]};
		expect(makeSheet(input).getSkillMod("linguistics")).toBe(1);
		expect(makePt(input).getSkillBonus("linguistics")).toBe(1);
	});

	test("a missing TGTT master counts as on in the Party Tracker, as on the Sheet (L4)", () => {
		const input = {wis: 10, prof: 0, level: 1, settings: {thelemar_linguisticsBonus: true}, languages: ["Common", "Elvish", "Dwarvish"]};
		expect(makePt(input).getSkillBonus("linguistics")).toBe(2);
		expect(makeSheet(input).getSkillMod("linguistics")).toBe(2);
	});

	test("the Sheet breakdown keeps its label and shows the deduped count", () => {
		const state = makeSheet({wis: 10, prof: 0, level: 1, settings: SETTINGS[0].settings, languages: ["Common", "Elvish", "elvish", "Giant"]});
		const line = state._getDynamicSkillFeatureComponents("linguistics").find(it => it.name === "Linguistics (languages known)");
		expect(line).toEqual({name: "Linguistics (languages known)", value: 2});
	});
});
