/**
 * TGTT Linguistics on the Character Sheet (r17-D3).
 *
 *  - B2: duplicate languages (trim / case-insensitive) count once.
 *  - L5: switching the rule off never deletes the auto-created Linguistics row; the row is hidden
 *        while the rule is off, so its proficiency and ability pin survive off → on. A user-made
 *        (untagged) "Linguistics" row is never hidden or removed.
 *  - L6: the auto row is WIS-based and tagged `autoSource: "tgtt-linguistics"`; legacy saves'
 *        untagged `{name: "Linguistics", ability: "int"}` row is migrated on load only when the
 *        stored personal setting is on (otherwise it was user-made and stays an INT user row).
 *  - L7: auto-creation reads the effective (campaign-overlay-aware) gate.
 */

import fs from "node:fs";
import {jest} from "@jest/globals";
import "./setup.js";
import "../../../js/charactersheet/charactersheet-class-utils.js";
import "../../../js/charactersheet/charactersheet-state.js";

const CharacterSheetState = globalThis.CharacterSheetState;
const CHARACTERSHEET_SOURCE = fs.readFileSync(
	new URL("../../../js/charactersheet/charactersheet.js", import.meta.url),
	"utf8",
);

const TGTT_ON = {enableTgtt: true, thelemar_linguisticsBonus: true};
const TGTT_LING_OFF = {enableTgtt: true, thelemar_linguisticsBonus: false};

let CharacterSheetPage;
let savedWindow;
let savedDocument;

beforeAll(async () => {
	savedWindow = globalThis.window;
	savedDocument = globalThis.document;
	globalThis.window = {
		addEventListener: () => {},
		dispatchEvent: () => {},
		location: {search: ""},
		matchMedia: () => ({matches: false, addEventListener: () => {}}),
	};
	globalThis.document = {
		querySelector: () => null,
		querySelectorAll: () => [],
		getElementById: () => null,
		addEventListener: () => {},
		body: {classList: {add () {}, remove () {}}},
	};
	await import("../../../js/charactersheet/charactersheet.js");
	CharacterSheetPage = globalThis.CharacterSheetPage;
});

afterEach(() => {
	jest.restoreAllMocks();
});

afterAll(() => {
	globalThis.window = savedWindow;
	globalThis.document = savedDocument;
});

const makeState = (settings = TGTT_ON) => {
	const state = new CharacterSheetState();
	state._data.settings = {...settings};
	return state;
};

const makePage = state => {
	const page = Object.create(CharacterSheetPage.prototype);
	page._state = state;
	page._skillsData = [];
	page._renderSkills = jest.fn();
	return page;
};

const linguisticsRows = state => state.getCustomSkills().filter(s => s.name.toLowerCase() === "linguistics");
const listNames = page => page.getSkillsList().map(s => s.name);

describe("B2 — duplicate languages count once", () => {
	test("trimmed, case-insensitive duplicates earn a single +1", () => {
		const state = makeState();
		state._data.languages = ["Common", "Elvish", "elvish ", "ELVISH", "Dwarvish"];
		expect(state._getSkillFeatureBonus("linguistics")).toBe(2);
		expect(state._getDynamicSkillFeatureComponents("linguistics"))
			.toContainEqual({name: "Linguistics (languages known)", value: 2});
	});

	test("blank entries never count", () => {
		const state = makeState();
		state._data.languages = ["", "  ", "Giant"];
		expect(state._getSkillFeatureBonus("linguistics")).toBe(1);
	});
});

describe("L6 — the auto row is WIS-based and tagged", () => {
	test("auto-creation stores ability wis and the tgtt-linguistics origin tag", () => {
		const state = makeState();
		makePage(state)._ensureLinguisticsSkillIfNeeded();
		expect(linguisticsRows(state)).toEqual([{name: "Linguistics", ability: "wis", autoSource: "tgtt-linguistics"}]);
	});

	test("loading a legacy untagged INT row tags it and moves it to WIS", () => {
		const state = new CharacterSheetState();
		state.loadFromJson({name: "Old", settings: {...TGTT_ON}, customSkills: [{name: "Linguistics", ability: "int"}]});
		expect(linguisticsRows(state)).toEqual([{name: "Linguistics", ability: "wis", autoSource: "tgtt-linguistics"}]);
	});

	test("the migration leaves a user pin in place, and the pin still wins", () => {
		const state = new CharacterSheetState();
		state.loadFromJson({
			name: "Pinned",
			settings: {...TGTT_ON},
			customSkills: [{name: "Linguistics", ability: "int"}],
			skillAbilityOverrides: {linguistics: "int"},
		});
		expect(state.getSkillAbility("linguistics")).toBe("int");
		expect(state._data.skillAbilityOverrides.linguistics).toBe("int");
	});

	test("a legacy INT row on a save whose personal setting is off stays a visible user row", () => {
		// Old code only auto-created the row while the personal setting was on, and removed it
		// when switched off — so an untagged INT row on an "off" save was made by the user.
		const state = new CharacterSheetState();
		state.loadFromJson({
			name: "Scholar",
			settings: {...TGTT_LING_OFF},
			customSkills: [{name: "Linguistics", ability: "int"}],
			skillProficiencies: {linguistics: 1},
		});
		expect(linguisticsRows(state)).toEqual([{name: "Linguistics", ability: "int"}]);
		expect(state.isCustomSkillHidden(linguisticsRows(state)[0])).toBe(false);
		expect(listNames(makePage(state))).toContain("Linguistics");
		expect(state._data.skillProficiencies.linguistics).toBe(1);
	});

	test("the migration reads the stored personal setting, not a campaign overlay", () => {
		const overlaidOn = new CharacterSheetState();
		overlaidOn.setCampaignSettingsOverlay({enableTgtt: true, thelemar_linguisticsBonus: true});
		overlaidOn.loadFromJson({name: "Off", settings: {...TGTT_LING_OFF}, customSkills: [{name: "Linguistics", ability: "int"}]});
		expect(linguisticsRows(overlaidOn)).toEqual([{name: "Linguistics", ability: "int"}]);

		const overlaidOff = new CharacterSheetState();
		overlaidOff.setCampaignSettingsOverlay({enableTgtt: true, thelemar_linguisticsBonus: false});
		overlaidOff.loadFromJson({name: "On", settings: {...TGTT_ON}, customSkills: [{name: "Linguistics", ability: "int"}]});
		expect(linguisticsRows(overlaidOff)).toEqual([{name: "Linguistics", ability: "wis", autoSource: "tgtt-linguistics"}]);
	});

	test("a user row that does not match the old auto signature is left untagged", () => {
		const state = new CharacterSheetState();
		state.loadFromJson({name: "Mine", settings: {...TGTT_ON}, customSkills: [{name: "Linguistics", ability: "cha"}]});
		expect(linguisticsRows(state)).toEqual([{name: "Linguistics", ability: "cha"}]);
	});
});

describe("L7 — auto-creation reads the effective gate", () => {
	test("creates the row when the effective gate is on although the stored settings say off", () => {
		const state = makeState(TGTT_LING_OFF);
		jest.spyOn(state, "isTgttSubruleEffective").mockImplementation(key => key === "thelemar_linguisticsBonus");
		makePage(state)._ensureLinguisticsSkillIfNeeded();
		expect(linguisticsRows(state)).toHaveLength(1);
	});

	test("follows a campaign overlay that switches the rule on", () => {
		const state = makeState(TGTT_LING_OFF);
		state.setCampaignSettingsOverlay({enableTgtt: true, thelemar_linguisticsBonus: true});
		makePage(state)._ensureLinguisticsSkillIfNeeded();
		expect(linguisticsRows(state)).toHaveLength(1);
		expect(state.toJson().settings.thelemar_linguisticsBonus).toBe(false);
	});

	test("does not create the row when a non-boolean master turns TGTT off", () => {
		const state = makeState({enableTgtt: 0, thelemar_linguisticsBonus: true});
		makePage(state)._ensureLinguisticsSkillIfNeeded();
		expect(linguisticsRows(state)).toHaveLength(0);
	});
});

describe("L5 — switching the rule off hides the auto row instead of deleting it", () => {
	test("the settings toggle never removes the Linguistics skill", () => {
		const start = CHARACTERSHEET_SOURCE.indexOf("\"#settings-thelemar-linguistics\").addEventListener");
		expect(start).toBeGreaterThan(0);
		const handler = CHARACTERSHEET_SOURCE.slice(start, CHARACTERSHEET_SOURCE.indexOf("});", start));
		expect(handler).not.toMatch(/removeCustomSkill/);
	});

	test("off → on keeps the proficiency and the ability pin", () => {
		const state = makeState();
		const page = makePage(state);
		page._ensureLinguisticsSkillIfNeeded();
		state.setSkillProficiency("linguistics", 2);
		state.setSkillAbilityOverride("linguistics", "int");

		page._setLinguisticsRule(false);
		expect(linguisticsRows(state)).toHaveLength(1);
		expect(listNames(page)).not.toContain("Linguistics");
		expect(page._renderSkills).toHaveBeenCalled();

		page._setLinguisticsRule(true);
		expect(listNames(page)).toContain("Linguistics");
		expect(state._data.skillProficiencies.linguistics).toBe(2);
		expect(state._data.skillAbilityOverrides.linguistics).toBe("int");
		expect(linguisticsRows(state)).toHaveLength(1);
	});

	test("while the rule is off the tagged row is hidden from the skills list but kept in the save", () => {
		const state = makeState(TGTT_LING_OFF);
		state._data.customSkills = [{name: "Linguistics", ability: "wis", autoSource: "tgtt-linguistics"}];
		const page = makePage(state);
		expect(listNames(page)).not.toContain("Linguistics");
		expect(state.isCustomSkillHidden(state._data.customSkills[0])).toBe(true);
		expect(state.toJson().customSkills).toEqual([{name: "Linguistics", ability: "wis", autoSource: "tgtt-linguistics"}]);

		state._data.settings.thelemar_linguisticsBonus = true;
		expect(listNames(page)).toContain("Linguistics");
	});

	test("a user-made untagged Linguistics row is never hidden", () => {
		const state = makeState(TGTT_LING_OFF);
		state.addCustomSkill("Linguistics", "cha");
		expect(listNames(makePage(state))).toContain("Linguistics");
		makePage(state)._setLinguisticsRule(false);
		expect(linguisticsRows(state)).toEqual([{name: "Linguistics", ability: "cha"}]);
	});

	test("adding a Linguistics skill by hand while the auto row is hidden adopts it as a user row", () => {
		const state = makeState(TGTT_LING_OFF);
		state._data.customSkills = [{name: "Linguistics", ability: "wis", autoSource: "tgtt-linguistics"}];
		state.setSkillProficiency("linguistics", 1);
		expect(state.addCustomSkill("Linguistics", "int")).toBe(true);
		expect(linguisticsRows(state)).toEqual([{name: "Linguistics", ability: "int"}]);
		expect(state._data.skillProficiencies.linguistics).toBe(1);
		expect(listNames(makePage(state))).toContain("Linguistics");
	});
});
