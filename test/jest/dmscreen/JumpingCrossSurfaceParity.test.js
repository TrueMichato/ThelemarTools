/**
 * Cross-surface jump parity: the Character Sheet, its PDF export and the DM Screen Party
 * Tracker must report the same jump distances for the same character. All three now route
 * through `js/rules/rules-jumping.js`; before that the PT never clamped a negative high jump
 * (and halved the unclamped value for standing jumps), and the PDF skipped Stalker's Prowess
 * and floored before multiplying, so it disagreed with the Sheet whenever a jump multiplier
 * or prowess bonus was in play.
 *
 * Gates are kept at each call site (Sheet/PDF: `enableTgtt !== false && thelemar_jumping`;
 * PT: truthy `enableTgtt && thelemar_jumping`). These cases set both keys explicitly so the
 * two gate expressions agree and only the arithmetic is compared.
 */

import "../charactersheet/setup.js";
import {computeJumpDistances, getCharacterSheetJumpInputs} from "../../../js/rules/rules-jumping.js";
import {PartyTrackerCharacter} from "../../../js/dmscreen/partytracker/dmscreen-partytracker-character.js";

let CharacterSheetState;
let CharacterSheetPdf;

beforeAll(async () => {
	CharacterSheetState = (await import("../../../js/charactersheet/charactersheet-state.js")).CharacterSheetState;
	CharacterSheetPdf = (await import("../../../js/charactersheet/charactersheet-pdf.js")).CharacterSheetPdf;
});

const SYSTEMS = [
	{name: "standard", settings: {enableTgtt: false, thelemar_jumping: false}},
	{name: "Thelemar", settings: {enableTgtt: true, thelemar_jumping: true}},
];

const makeSheet = ({str, athleticsProf, level, settings}) => {
	const state = new CharacterSheetState();
	state._data.classes = [{name: "Fighter", source: "PHB", level}];
	state.setAbilityBase("str", str);
	state.setSkillProficiency("athletics", athleticsProf);
	for (const [k, v] of Object.entries(settings)) state.setSetting(k, v);
	return state;
};

/** Exactly what `CharacterSheetPage` renders, including its gate expression. */
const sheetJump = state => {
	const settings = state.getSettings();
	const isThelemar = !!(settings?.enableTgtt !== false && settings?.thelemar_jumping);
	return computeJumpDistances(getCharacterSheetJumpInputs(state, {isThelemar}));
};

const pdfJump = state => {
	const m = /Long Jump (-?\d+) ft\. \u00B7 High Jump (-?\d+) ft\./.exec(new CharacterSheetPdf(state)._getJumpString());
	return {longRunning: Number(m[1]), highRunning: Number(m[2])};
};

const makePt = ({str, athleticsProf, level, settings}) => new PartyTrackerCharacter(
	{abilities: {str}, classes: [{name: "Fighter", level}], skillProficiencies: {athletics: athleticsProf}},
	settings,
);

const pick = r => ({longRunning: r.longRunning, longStanding: r.longStanding, highRunning: r.highRunning, highStanding: r.highStanding});

describe("jump parity: Character Sheet ↔ Party Tracker ↔ PDF", () => {
	const cases = [];
	for (const system of SYSTEMS) {
		for (const str of [1, 3, 8, 10, 15, 20]) {
			for (const athleticsProf of [0, 1, 2]) {
				for (const level of [1, 9]) cases.push({system: system.name, settings: system.settings, str, athleticsProf, level});
			}
		}
	}

	test.each(cases)("$system STR $str, Athletics prof ×$athleticsProf, level $level", (input) => {
		const sheet = sheetJump(makeSheet(input));
		const pt = makePt(input).getJumpDistances();

		expect(pick(pt)).toEqual(pick(sheet));
		expect(pdfJump(makeSheet(input))).toEqual({longRunning: sheet.longRunning, highRunning: sheet.highRunning});
		expect(pt.system).toBe(sheet.system);
	});

	test("a negative high jump is clamped to 0 on both surfaces (standard, STR 1)", () => {
		const input = {settings: SYSTEMS[0].settings, str: 1, athleticsProf: 0, level: 1};
		expect(pick(makePt(input).getJumpDistances())).toEqual({longRunning: 1, longStanding: 0, highRunning: 0, highStanding: 0});
		expect(pick(sheetJump(makeSheet(input)))).toEqual({longRunning: 1, longStanding: 0, highRunning: 0, highStanding: 0});
	});

	test("a negative high jump is clamped to 0 on both surfaces (Thelemar, Athletics -5)", () => {
		const input = {settings: SYSTEMS[1].settings, str: 1, athleticsProf: 0, level: 1};
		expect(pick(makePt(input).getJumpDistances())).toEqual({longRunning: 3, longStanding: 1, highRunning: 0, highStanding: 0});
		expect(pick(sheetJump(makeSheet(input)))).toEqual({longRunning: 3, longStanding: 1, highRunning: 0, highStanding: 0});
	});
});

describe("PDF jump uses the Sheet's inputs", () => {
	test("applies a jump multiplier in the Sheet's floor order (Thelemar)", () => {
		// Athletics +5 (STR 14, proficient at level 5): high floor(2 + 2.5) = 4 → × 2 = 8 (old PDF: floor(4.5 × 2) = 9)
		const state = makeSheet({str: 14, athleticsProf: 1, level: 5, settings: SYSTEMS[1].settings});
		state.getJumpMultiplierFromStates = () => 2;
		expect(state.getSkillMod("athletics")).toBe(5);
		expect(sheetJump(state)).toMatchObject({longRunning: 26, highRunning: 8});
		expect(pdfJump(state)).toEqual({longRunning: 26, highRunning: 8});
	});

	test("includes Stalker's Prowess like the Sheet", () => {
		const state = makeSheet({str: 14, athleticsProf: 0, level: 3, settings: SYSTEMS[0].settings});
		const calc = state.getFeatureCalculations();
		state.getFeatureCalculations = () => ({...calc, hasStalkersProwess: true, longJumpBonus: 10, highJumpBonus: 3});
		expect(pdfJump(state)).toEqual({longRunning: 24, highRunning: 8});
		expect(sheetJump(state)).toMatchObject({longRunning: 24, highRunning: 8});
	});
});

describe("Party Tracker jump inputs", () => {
	test("Thelemar jumping uses the Athletics bonus the tracker displays (overrides and flat bonuses included)", () => {
		const settings = SYSTEMS[1].settings;
		const withBonus = new PartyTrackerCharacter(
			{abilities: {str: 10}, classes: [{level: 1}], skillProficiencies: {athletics: 0}, bonuses: {skills: {athletics: 2}}},
			settings,
		);
		expect(withBonus.getSkillBonus("athletics")).toBe(2);
		expect(withBonus.getJumpDistances().longRunning).toBe(10);

		const withOverride = new PartyTrackerCharacter(
			{abilities: {str: 10}, classes: [{level: 1}], overrides: {skillBonuses: {athletics: 7}}},
			settings,
		);
		expect(withOverride.getJumpDistances()).toMatchObject({longRunning: 15, highRunning: 5});
	});
});
