/**
 * Cross-surface exhaustion parity (D4): the Character Sheet, the DM Screen Party Tracker and the
 * Campaign Hub server projection must agree on the exhaustion system in effect, the death level,
 * how a stored level is read, and the d20 / save-DC / Speed penalties. Every surface routes through
 * `js/rules/rules-exhaustion.js`; this file checks the surfaces against an INDEPENDENT table of
 * the rules text rather than against that module, so a regression in the module fails here too.
 *
 * Rules text (data/conditionsdiseases.json, homebrew/TravelersGuidetoThelemar.json):
 * - 2024 (XPHB): d20 Tests −2×level, Speed −5 ft×level, death at 6.
 * - 2014 (PHB): tiers, death at 6; no flat numeric penalty is modelled.
 * - Thelemar (TGTT): d20 Tests −level, save DCs −level, death at 10. A TGTT rule, so it is inert
 *   while the TGTT master is off and 2024 applies instead (D0-F1). A missing master counts as on.
 *
 * Vocabulary (D0-F3): legacy `standard` / `classic` read as 2014. Default (D0-F5): a missing or
 * unknown value reads as 2024 on every surface. Stored levels above the effective cap are read as
 * the cap and never rewritten.
 *
 * Brute force: every system value × master (on / off / missing) × stored level 0..12.
 */

import "../charactersheet/setup.js";
import {jest} from "@jest/globals";
import {PartyTrackerCharacter} from "../../../js/dmscreen/partytracker/dmscreen-partytracker-character.js";
import {PartyTrackerDcCalc} from "../../../js/dmscreen/partytracker/dmscreen-partytracker-dccalc.js";
import {getCampaignRuleSettingExplanations} from "../../../js/hub/hub-campaign-rule-explanation.js";
import * as carryBasis from "../../../server/src/carry-basis.js";
import {getDerivedStats} from "../../../server/src/character-derived-stats.js";

let CharacterSheetState;
let rules = null;

beforeAll(async () => {
	await import("../../../js/charactersheet/charactersheet-state.js");
	CharacterSheetState = globalThis.CharacterSheetState;
	try {
		rules = await import("../../../js/rules/rules-exhaustion.js");
	} catch {
		rules = null;
	}
});

const MISSING = Symbol("missing");
const SYSTEM_VALUES = ["2014", "2024", "thelemar", "standard", "classic", MISSING, "bogus", ""];
const MASTER_VALUES = [true, false, MISSING];
const LEVELS = Array.from({length: 13}, (_, i) => i);

const label = value => (value === MISSING ? "missing" : JSON.stringify(value));

const buildSettings = (system, master) => {
	const settings = {};
	if (system !== MISSING) settings.exhaustionRules = system;
	if (master !== MISSING) settings.enableTgtt = master;
	return settings;
};

/** The rules text, independent of the shared module. */
const expected = (system, master, level) => {
	let effective = system === "standard" || system === "classic" ? "2014"
		: ["2014", "2024", "thelemar"].includes(system) ? system
			: "2024";
	if (effective === "thelemar" && master === false) effective = "2024";
	const max = effective === "thelemar" ? 10 : 6;
	const clamped = Math.max(0, Math.min(max, level));
	return {
		effective,
		max,
		clamped,
		isDead: level >= max,
		d20: effective === "2024" ? 2 * clamped : effective === "thelemar" ? clamped : 0,
		dc: effective === "thelemar" ? clamped : 0,
		speed: effective === "2024" ? 5 * clamped : 0,
	};
};

const CASES = SYSTEM_VALUES.flatMap(system => MASTER_VALUES.map(master => [label(system), label(master), system, master]));

const makeSheet = (settings, level) => {
	const state = new CharacterSheetState();
	state._data.settings = {...settings};
	state._data.exhaustion = level;
	return state;
};

const makePt = (settings, level) => new PartyTrackerCharacter({
	name: "Probe",
	abilities: {str: 14, dex: 12, con: 10, int: 10, wis: 10, cha: 10},
	classes: [{name: "Fighter", level: 5}],
	skillProficiencies: {athletics: 1},
	saveProficiencies: {str: true},
	exhaustionLevel: level,
}, settings);

/** The bonus the PT DC calculator feeds into its success probability, read at the call site. */
const getPtDcCalcBonus = (settings, level, checkType, key) => {
	const calc = new PartyTrackerDcCalc({getCharacters: () => [makePt(settings, level).data], getSettings: () => settings});
	calc._checkType = checkType;
	calc._selectedSkillOrAbility = key;
	calc._dc = 15;
	calc._wrpResults = {empty () {}, append () {}};
	const spy = jest.spyOn(calc, "_calcSuccessPercent");
	// The server modules below load the real utils.js, whose `ee` needs a DOM; rows are not under test.
	const realEe = globalThis.ee;
	globalThis.ee = () => ({appendTo () {}});
	try {
		calc._renderResults();
	} finally {
		globalThis.ee = realEe;
	}
	expect(spy).toHaveBeenCalledTimes(1);
	const bonus = spy.mock.calls[0][1];
	spy.mockRestore();
	return bonus;
};

const neg = n => (n === 0 ? 0 : -n);

describe("shared module", () => {
	test("is importable from Node", () => {
		expect(rules).not.toBeNull();
	});

	test.each(CASES)("system %s, master %s", (_s, _m, system, master) => {
		const settings = buildSettings(system, master);
		const before = structuredClone(settings);
		for (const level of LEVELS) {
			const e = expected(system, master, level);
			expect(rules.getEffectiveExhaustionSystem(settings)).toBe(e.effective);
			expect(rules.getExhaustionMaxLevel(settings)).toBe(e.max);
			expect(rules.clampExhaustionLevel(level, settings)).toBe(e.clamped);
			expect(rules.getExhaustionD20Penalty(level, settings)).toBe(e.d20);
			expect(rules.getExhaustionDcPenalty(level, settings)).toBe(e.dc);
			expect(rules.getExhaustionSpeedPenalty(level, settings)).toBe(e.speed);
		}
		expect(settings).toEqual(before);
	});
});

describe("Character Sheet (personal settings)", () => {
	test.each(CASES)("system %s, master %s", (_s, _m, system, master) => {
		const settings = buildSettings(system, master);
		for (const level of LEVELS) {
			const e = expected(system, master, level);
			const state = makeSheet(settings, level);
			expect(state.getExhaustionRules()).toBe(e.effective);
			expect(state.getMaxExhaustion()).toBe(e.max);
			expect(state._getExhaustionD20Penalty()).toBe(e.d20);
			expect(state._getExhaustionDcPenalty()).toBe(e.dc);
			expect(state._getExhaustionSpeedPenalty()).toBe(e.speed);
			expect(state.isDead()).toBe(e.isDead);
			// Reading never rewrites the stored level or the stored setting.
			expect(state.getExhaustion()).toBe(level);
			expect(state._data.settings).toEqual(settings);

			state.setExhaustion(level);
			expect(state.getExhaustion()).toBe(e.clamped);
		}
	});

	test.each(CASES)("system %s, master %s: setExhaustion / addExhaustion clamp to an integer in [0, max]", (_s, _m, system, master) => {
		const settings = buildSettings(system, master);
		const {max} = expected(system, master, 0);
		const state = makeSheet(settings, 0);
		for (const [input, out] of [[-3, 0], [7.9, Math.min(7, max)], [NaN, 0], [Infinity, 0], [max + 4, max]]) {
			state.setExhaustion(input);
			expect(state.getExhaustion()).toBe(out);
		}
		state.setExhaustion(0);
		for (let i = 0; i < 12; i++) state.addExhaustion();
		expect(state.getExhaustion()).toBe(max);
	});

	test("a save without exhaustionRules loads as 2024, whatever the master", () => {
		for (const enableTgtt of [true, false, undefined]) {
			const state = new CharacterSheetState();
			const json = state.toJson();
			json.settings = enableTgtt === undefined ? {} : {enableTgtt};
			const loaded = new CharacterSheetState();
			loaded.loadFromJson(json);
			expect(loaded.getExhaustionRules()).toBe("2024");
			expect(loaded._data.settings.exhaustionRules).toBeUndefined();
		}
	});

	test("Thelemar 8, then TGTT off: read as 2024 level 6 (dead); the stored 8 is kept", () => {
		const state = makeSheet({exhaustionRules: "thelemar", enableTgtt: true}, 8);
		expect(state.isDead()).toBe(false);
		state.setSetting("enableTgtt", false);
		expect(state.getExhaustionRules()).toBe("2024");
		expect(state.getMaxExhaustion()).toBe(6);
		expect(state._getExhaustionD20Penalty()).toBe(12);
		expect(state._getExhaustionDcPenalty()).toBe(0);
		expect(state.isDead()).toBe(true);
		expect(state.getExhaustion()).toBe(8);
		state.setSetting("enableTgtt", true);
		expect(state.isDead()).toBe(false);
		expect(state._getExhaustionD20Penalty()).toBe(8);
	});
});

describe("Character Sheet (campaign overlay)", () => {
	const CAMPAIGN_CASES = ["2014", "2024", "thelemar"].flatMap(system => [true, false].map(master => [system, master]));
	const PERSONAL = [{exhaustionRules: "2014", enableTgtt: true}, {exhaustionRules: "thelemar"}, {}];

	test.each(CAMPAIGN_CASES)("campaign %s, master %p overrides every personal setting", (system, master) => {
		for (const personal of PERSONAL) {
			for (const level of LEVELS) {
				const e = expected(system, master, level);
				const state = makeSheet(personal, level);
				state.setCampaignSettingsOverlay({enableTgtt: master, exhaustionRules: system});
				expect(state.getExhaustionRules()).toBe(e.effective);
				expect(state.getMaxExhaustion()).toBe(e.max);
				expect(state._getExhaustionD20Penalty()).toBe(e.d20);
				expect(state._getExhaustionDcPenalty()).toBe(e.dc);
				expect(state._getExhaustionSpeedPenalty()).toBe(e.speed);
				expect(state.isDead()).toBe(e.isDead);
				state.clearCampaignSettingsOverlay();
				expect(state._data.settings).toEqual(personal);
			}
		}
	});
});

describe("Party Tracker", () => {
	test.each(CASES)("system %s, master %s", (_s, _m, system, master) => {
		const settings = buildSettings(system, master);
		for (const level of LEVELS) {
			const e = expected(system, master, level);
			const pt = makePt(settings, level);
			expect(pt.getMaxExhaustion()).toBe(e.max);
			// PT methods return signed values that callers add.
			expect(pt.getExhaustionD20Penalty()).toBe(neg(e.d20));
			expect(pt.getExhaustionDcPenalty()).toBe(neg(e.dc));
			expect(pt.getExhaustionSpeedPenalty()).toBe(neg(e.speed));
			expect(pt.data.exhaustionLevel).toBe(level);
		}
		for (const level of LEVELS) {
			const pt = makePt(settings, 0);
			pt.setExhaustionLevel(level);
			expect(pt.data.exhaustionLevel).toBe(expected(system, master, level).clamped);
		}
	});

	test("the level input clamps non-numeric and fractional entries", () => {
		const pt = makePt({exhaustionRules: "thelemar", enableTgtt: true}, 0);
		for (const [input, out] of [["", 0], ["abc", 0], ["7.9", 7], [-2, 0], [15, 10]]) {
			pt.setExhaustionLevel(input);
			expect(pt.data.exhaustionLevel).toBe(out);
		}
	});

	test.each(CASES)("DC calculator: system %s, master %s subtracts the d20 penalty from skill and save rolls", (_s, _m, system, master) => {
		const settings = buildSettings(system, master);
		const skill0 = getPtDcCalcBonus(settings, 0, "skill", "athletics");
		const save0 = getPtDcCalcBonus(settings, 0, "save", "str");
		for (const level of [1, 3, 6, 8]) {
			const {d20} = expected(system, master, level);
			expect(getPtDcCalcBonus(settings, level, "skill", "athletics")).toBe(skill0 - d20);
			expect(getPtDcCalcBonus(settings, level, "save", "str")).toBe(save0 - d20);
		}
	});
});

describe("Campaign Hub projection and explanation", () => {
	const legacyRulesVersion = (exhaustionRules, enableTgtt) => ({
		id: "legacy-1", version: 1, schemaVersion: 1, catalogVersion: 1, rules: {enableTgtt, exhaustionRules},
	});

	const storedDocument = level => {
		const state = new CharacterSheetState();
		Object.assign(state._data, {
			abilities: {str: 14, dex: 12, con: 10, int: 10, wis: 10, cha: 10},
			classes: [{name: "Fighter", source: "PHB", level: 5}],
		});
		state._data.settings.exhaustionRules = "2014";
		state._data.exhaustion = level;
		return JSON.parse(JSON.stringify(state.toJson()));
	};

	test.each(["2014", "2024", "thelemar"].flatMap(system => [true, false].map(master => [system, master])))(
		"campaign %s, master %p: the server's overlaid state and the explanation agree with the rules text",
		(system, master) => {
			const rulesVersion = legacyRulesVersion(system, master);
			const explanation = getCampaignRuleSettingExplanations(rulesVersion)
				.settings.find(row => row.settingKey === "exhaustionRules");
			expect(explanation.effective).toBe(expected(system, master, 0).effective);

			for (const level of LEVELS) {
				const e = expected(system, master, level);
				const data = storedDocument(level);
				const {campaignSettingsOverlay} = carryBasis.getCharacterProjectionContext({
					character: {id: "c1", campaignId: "campaign", data},
					rulesVersion,
				});
				// Exactly what the server's derivation does (character-derived-stats.js getLoadedState).
				const state = new CharacterSheetState();
				state.loadFromJson(data);
				state.setCampaignSettingsOverlay(campaignSettingsOverlay);
				expect(state.getExhaustionRules()).toBe(e.effective);
				expect(state.getMaxExhaustion()).toBe(e.max);
				expect(state._getExhaustionD20Penalty()).toBe(e.d20);
				expect(state._getExhaustionDcPenalty()).toBe(e.dc);
				expect(state._getExhaustionSpeedPenalty()).toBe(e.speed);
				expect(state.getExhaustion()).toBe(level);
			}
		},
	);

	test("projected save and skill modifiers are the baseline, never exhaustion-adjusted", () => {
		const rulesVersion = legacyRulesVersion("2024", true);
		const derive = level => {
			const data = storedDocument(level);
			const {campaignSettingsOverlay} = carryBasis.getCharacterProjectionContext({
				character: {id: "c1", campaignId: "campaign", data},
				rulesVersion,
			});
			return getDerivedStats({characterData: data, abilityKeys: ["str", "dex"], skillKeys: ["athletics"], campaignSettingsOverlay});
		};
		const {speed: restedSpeed, ...rested} = derive(0);
		expect(rested.saves).not.toBeNull();
		const {speed: exhaustedSpeed, ...exhausted} = derive(4);
		expect(exhausted).toEqual(rested);
		// Projected speed is read through the Sheet's getSpeedByType (ADR 0023 typed-modifier derivation), so it
		// carries the effective system's speed penalty: 2024, level 4 = −20 ft walking.
		expect(exhaustedSpeed).toEqual({...restedSpeed, walk: restedSpeed.walk - 20});
	});
});
