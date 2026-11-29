/**
 * The single TGTT Critical Rolls definition shared by the Character Sheet (every governed d20,
 * including concentration and end-of-state saves) and the DM Screen Party Tracker DC calculator.
 * A kept natural 20 adds +5 and a kept natural 1 subtracts 5 on governed classes only; attacks
 * and death saves are excluded, as are d20 table/threshold rolls; an unknown roll class throws
 * rather than silently bypassing.
 */

import "../charactersheet/setup.js";
import {
	CRIT_ROLL_CLASS,
	EXCLUDED_ROLL_CLASSES,
	GOVERNED_ROLL_CLASSES,
	formatCritBreakdown,
	getCritAdjustment,
	isCritGovernedRollClass,
	isCriticalRollsRuleEffective,
	resolveKeptFace,
} from "../../../js/rules/rules-critical-rolls.js";

let CharacterSheetState;

beforeAll(async () => {
	CharacterSheetState = (await import("../../../js/charactersheet/charactersheet-state.js")).CharacterSheetState;
});

describe("roll classes", () => {
	test("every class is either governed or excluded, never both", () => {
		const all = Object.values(CRIT_ROLL_CLASS);
		const excluded = Object.keys(EXCLUDED_ROLL_CLASSES);
		expect([...GOVERNED_ROLL_CLASSES, ...excluded].sort()).toEqual([...all].sort());
		expect(GOVERNED_ROLL_CLASSES.filter(c => excluded.includes(c))).toEqual([]);
	});

	test("attacks, death saves and table rolls are the excluded classes, each with a reason", () => {
		expect(Object.keys(EXCLUDED_ROLL_CLASSES).sort()).toEqual(["attack", "deathSave", "table"]);
		expect(EXCLUDED_ROLL_CLASSES.attack).toMatch(/always hits.*always misses/);
		expect(EXCLUDED_ROLL_CLASSES.deathSave).toMatch(/two failures.*regains 1 hit point/);
		expect(EXCLUDED_ROLL_CLASSES.table).toMatch(/random table\/threshold roll, not a d20 test/);
	});

	test("the enums are frozen", () => {
		expect(Object.isFrozen(CRIT_ROLL_CLASS)).toBe(true);
		expect(Object.isFrozen(GOVERNED_ROLL_CLASSES)).toBe(true);
		expect(Object.isFrozen(EXCLUDED_ROLL_CLASSES)).toBe(true);
	});

	test("an unknown class throws instead of silently bypassing", () => {
		expect(() => getCritAdjustment({keptFace: 20, rollClass: "check", isRuleActive: true})).toThrow(/Unknown critical-roll class "check"/);
		expect(() => getCritAdjustment({keptFace: 11, rollClass: undefined, isRuleActive: false})).toThrow(/Unknown critical-roll class/);
		expect(() => isCritGovernedRollClass("toString")).toThrow();
	});
});

describe("resolveKeptFace", () => {
	test.each([
		["normal", 1, 20, 1],
		["normal", 20, 1, 20],
		["advantage", 1, 20, 20],
		["advantage", 20, 1, 20],
		["disadvantage", 1, 20, 1],
		["disadvantage", 20, 19, 19],
	])("%s (%i, %i) keeps %i", (mode, roll1, roll2, kept) => {
		expect(resolveKeptFace({mode, roll1, roll2})).toBe(kept);
	});

	test("a missing mode is a normal roll and ignores the second die", () => {
		expect(resolveKeptFace({roll1: 7, roll2: 20})).toBe(7);
		expect(resolveKeptFace({roll1: 7})).toBe(7);
	});
});

describe("getCritAdjustment (mode × face × class × setting)", () => {
	const MODES = ["normal", "advantage", "disadvantage"];

	test("governed classes: kept 20 → +5, kept 1 → −5, anything else → 0, only while the rule is active", () => {
		for (const rollClass of GOVERNED_ROLL_CLASSES) {
			for (const mode of MODES) {
				for (let roll1 = 1; roll1 <= 20; ++roll1) {
					for (let roll2 = 1; roll2 <= 20; ++roll2) {
						const keptFace = resolveKeptFace({mode, roll1, roll2});
						const expected = keptFace === 20 ? 5 : keptFace === 1 ? -5 : 0;
						expect(getCritAdjustment({keptFace, rollClass, isRuleActive: true})).toBe(expected);
						expect(getCritAdjustment({keptFace, rollClass, isRuleActive: false})).toBe(0);
					}
				}
			}
		}
	});

	test.each(Object.keys(EXCLUDED_ROLL_CLASSES))("%s never gets the adjustment", rollClass => {
		for (const keptFace of [1, 2, 19, 20]) {
			expect(getCritAdjustment({keptFace, rollClass, isRuleActive: true})).toBe(0);
		}
	});

	test("the kept face decides, not either die", () => {
		const adv = resolveKeptFace({mode: "advantage", roll1: 1, roll2: 20});
		const dis = resolveKeptFace({mode: "disadvantage", roll1: 1, roll2: 20});
		expect(getCritAdjustment({keptFace: adv, rollClass: CRIT_ROLL_CLASS.save, isRuleActive: true})).toBe(5);
		expect(getCritAdjustment({keptFace: dis, rollClass: CRIT_ROLL_CLASS.save, isRuleActive: true})).toBe(-5);
	});
});

describe("formatCritBreakdown", () => {
	test("matches the Roll History text exactly", () => {
		expect(formatCritBreakdown(5)).toBe(" + 5 [Nat 20]");
		expect(formatCritBreakdown(-5)).toBe(" - 5 [Nat 1]");
		expect(formatCritBreakdown(0)).toBe("");
		expect(formatCritBreakdown(undefined)).toBe("");
	});
});

describe("rule gate feeding isRuleActive", () => {
	const KEY = "thelemar_criticalRolls";
	const adj = isRuleActive => getCritAdjustment({keptFace: 20, rollClass: CRIT_ROLL_CLASS.abilityCheck, isRuleActive});

	test.each([
		[{enableTgtt: true, thelemar_criticalRolls: true}, true],
		[{thelemar_criticalRolls: true}, true],
		[{enableTgtt: null, thelemar_criticalRolls: true}, true],
		[{enableTgtt: false, thelemar_criticalRolls: true}, false],
		[{enableTgtt: true, thelemar_criticalRolls: false}, false],
		[{enableTgtt: true}, false],
		[{}, false],
		[undefined, false],
	])("isCriticalRollsRuleEffective(%o) is %s", (settings, expected) => {
		expect(isCriticalRollsRuleEffective(settings)).toBe(expected);
	});

	test("a missing master counts as on for the shared gate (Party Tracker) and the Sheet", () => {
		const settings = {thelemar_criticalRolls: true};
		expect(adj(isCriticalRollsRuleEffective(settings))).toBe(5);

		const state = new CharacterSheetState();
		delete state._data.settings.enableTgtt;
		state._data.settings.thelemar_criticalRolls = true;
		expect(adj(state.isTgttSubruleEffective(KEY))).toBe(5);
	});

	test("an explicit master off disables the rule on both surfaces", () => {
		const settings = {enableTgtt: false, thelemar_criticalRolls: true};
		expect(adj(isCriticalRollsRuleEffective(settings))).toBe(0);

		const state = new CharacterSheetState();
		Object.assign(state._data.settings, settings);
		expect(adj(state.isTgttSubruleEffective(KEY))).toBe(0);
	});

	test.each([
		["off over a personal on", {enableTgtt: true, thelemar_criticalRolls: true}, {enableTgtt: true, thelemar_criticalRolls: false}, 0, 5],
		["on over a personal off", {enableTgtt: false, thelemar_criticalRolls: false}, {enableTgtt: true, thelemar_criticalRolls: true}, 5, 0],
	])("a campaign overlay turning the rule %s wins until cleared", (_name, personal, overlay, whileOverlaid, afterClear) => {
		const state = new CharacterSheetState();
		Object.assign(state._data.settings, personal);
		state.setCampaignSettingsOverlay(overlay);
		expect(adj(state.isTgttSubruleEffective(KEY))).toBe(whileOverlaid);
		expect(adj(isCriticalRollsRuleEffective(overlay))).toBe(whileOverlaid);

		state.clearCampaignSettingsOverlay();
		expect(adj(state.isTgttSubruleEffective(KEY))).toBe(afterClear);
	});
});
