/**
 * The single standard/Thelemar jump calculation shared by the Character Sheet, its PDF export
 * and the DM Screen Party Tracker. The Sheet's long-standing behaviour is the canonical order:
 * bonuses are added before the multiplier, each value is floored after the multiplier, the high
 * jump never drops below 0, and standing = half the (clamped) running value unless overridden.
 */

import {computeJumpDistances, formatJumpBreakdown, getCharacterSheetJumpInputs} from "../../../js/rules/rules-jumping.js";

const pick = r => [r.longRunning, r.longStanding, r.highRunning, r.highStanding];

describe("computeJumpDistances", () => {
	describe("standard rules", () => {
		test("long = STR score, high = 3 + STR mod, standing = half", () => {
			const r = computeJumpDistances({strScore: 15, strMod: 2});
			expect(r.system).toBe("standard");
			expect(pick(r)).toEqual([15, 7, 5, 2]);
			expect(r.breakdown.long).toEqual([{label: "STR score", value: 15}]);
			expect(r.breakdown.high).toEqual([{label: "Base", value: 3}, {label: "STR modifier", value: 2}]);
		});

		test("derives the STR modifier from the score when omitted", () => {
			expect(pick(computeJumpDistances({strScore: 8}))).toEqual([8, 4, 2, 1]);
		});

		test("ignores the Athletics modifier", () => {
			expect(pick(computeJumpDistances({strScore: 10, strMod: 0, athleticsMod: 9}))).toEqual([10, 5, 3, 1]);
		});
	});

	describe("Thelemar rules", () => {
		test("long = 8 + Athletics, high = 2 + floor(Athletics / 2)", () => {
			const r = computeJumpDistances({isThelemar: true, strScore: 10, athleticsMod: 5});
			expect(r.system).toBe("thelemar");
			expect(pick(r)).toEqual([13, 6, 4, 2]);
			expect(r.breakdown.long).toEqual([{label: "Base", value: 8}, {label: "Athletics", value: 5}]);
			expect(r.breakdown.high).toEqual([{label: "Base", value: 2}, {label: "½ Athletics", value: 2}]);
		});

		test("ignores STR entirely", () => {
			expect(pick(computeJumpDistances({isThelemar: true, strScore: 20, strMod: 5, athleticsMod: 0}))).toEqual([8, 4, 2, 1]);
		});

		test("rounds the half-Athletics term down for negative modifiers", () => {
			// floor(2 + -3 × 0.5) = floor(0.5) = 0
			expect(computeJumpDistances({isThelemar: true, athleticsMod: -3}).highRunning).toBe(0);
		});
	});

	describe("multiplier", () => {
		test("is applied after the bonuses and floored once, after the multiplier", () => {
			const r = computeJumpDistances({isThelemar: true, athleticsMod: 5, multiplier: 1.5, longJumpBonus: 10, highJumpBonus: 3});
			// long: floor((8 + 5 + 10) × 1.5) = floor(34.5) = 34; high: floor((2 + 2 + 3) × 1.5) = floor(10.5) = 10
			expect(pick(r)).toEqual([34, 17, 10, 5]);
			expect(r.breakdown.multiplier).toBe(1.5);
			expect(r.breakdown.longSubtotal).toBe(23);
			expect(r.breakdown.highSubtotal).toBe(7);
		});

		test("floors the Thelemar half-Athletics term before multiplying", () => {
			// floor(2 + 2.5) = 4, × 2 = 8 — not floor(4.5 × 2) = 9
			expect(computeJumpDistances({isThelemar: true, athleticsMod: 5, multiplier: 2}).highRunning).toBe(8);
		});

		test("doubles a standard jump", () => {
			expect(pick(computeJumpDistances({strScore: 15, strMod: 2, multiplier: 2}))).toEqual([30, 15, 10, 5]);
		});

		test("treats a missing or non-positive multiplier as 1", () => {
			expect(computeJumpDistances({strScore: 15, multiplier: 0}).longRunning).toBe(15);
			expect(computeJumpDistances({strScore: 15, multiplier: null}).longRunning).toBe(15);
		});
	});

	describe("flat bonuses (Stalker's Prowess)", () => {
		test("are added to both systems with their label", () => {
			const r = computeJumpDistances({strScore: 14, strMod: 2, longJumpBonus: 10, highJumpBonus: 3, bonusLabel: "Stalker's Prowess"});
			expect(pick(r)).toEqual([24, 12, 8, 4]);
			expect(r.breakdown.long.at(-1)).toEqual({label: "Stalker's Prowess", value: 10});
			expect(r.breakdown.high.at(-1)).toEqual({label: "Stalker's Prowess", value: 3});
		});

		test("zero bonuses add no breakdown terms", () => {
			const r = computeJumpDistances({strScore: 14, longJumpBonus: 0, highJumpBonus: 0});
			expect(r.breakdown.long).toHaveLength(1);
			expect(r.breakdown.high).toHaveLength(2);
		});
	});

	describe("negative high jump", () => {
		test("is clamped to 0 and standing is derived from the clamped value (standard)", () => {
			// STR 1: 3 + (-5) = -2 → 0 running, 0 standing
			const r = computeJumpDistances({strScore: 1, strMod: -5});
			expect(pick(r)).toEqual([1, 0, 0, 0]);
			expect(r.breakdown.highUnclamped).toBe(-2);
			expect(r.breakdown.notes).toContain("High jump cannot be less than 0 ft.");
		});

		test("is clamped to 0 (Thelemar)", () => {
			const r = computeJumpDistances({isThelemar: true, athleticsMod: -6});
			expect(pick(r)).toEqual([2, 1, 0, 0]);
			expect(r.breakdown.highUnclamped).toBe(-1);
		});
	});

	describe("standing overrides", () => {
		test("replace the halved standing values", () => {
			const r = computeJumpDistances({strScore: 15, strMod: 2, standingLongOverride: 30, standingHighOverride: 30, standingOverrideLabel: "walking speed (gemstone)"});
			expect(pick(r)).toEqual([15, 30, 5, 30]);
			expect(r.breakdown.standing).toEqual({long: "override", high: "override", overrideLabel: "walking speed (gemstone)"});
		});

		test("can override one dimension only", () => {
			const r = computeJumpDistances({strScore: 15, strMod: 2, standingLongOverride: 25});
			expect(pick(r)).toEqual([15, 25, 5, 2]);
			expect(r.breakdown.standing.high).toBe("half");
		});
	});
});

describe("formatJumpBreakdown", () => {
	test("Thelemar long and high jump", () => {
		const r = computeJumpDistances({isThelemar: true, athleticsMod: 5});
		expect(formatJumpBreakdown(r, "long")).toBe("Long Jump (Thelemar): 8 + Athletics (+5) = 13 ft. running, 6 ft. standing (half)");
		expect(formatJumpBreakdown(r, "high")).toBe("High Jump (Thelemar): 2 + ½ Athletics (+2) = 4 ft. running, 2 ft. standing (half)");
	});

	test("standard jump with bonus, multiplier and clamp", () => {
		const r = computeJumpDistances({strScore: 15, strMod: 2, longJumpBonus: 10, bonusLabel: "Stalker's Prowess", multiplier: 2});
		expect(formatJumpBreakdown(r, "long")).toBe("Long Jump (Standard): STR score (15) + Stalker's Prowess (+10) = 25 × 2 (jump multiplier) = 50 ft. running, 25 ft. standing (half)");

		const weak = computeJumpDistances({strScore: 1, strMod: -5});
		expect(formatJumpBreakdown(weak, "high")).toBe("High Jump (Standard): 3 + STR modifier (-5) = -2, minimum 0 = 0 ft. running, 0 ft. standing (half)");
	});

	test("names a standing override", () => {
		const r = computeJumpDistances({strScore: 15, standingLongOverride: 30, standingOverrideLabel: "walking speed (gemstone)"});
		expect(formatJumpBreakdown(r, "long")).toBe("Long Jump (Standard): STR score (15) = 15 ft. running, 30 ft. standing (walking speed (gemstone))");
	});

	test("never mentions the other jump kind (Sheet tooltip selectors rely on it)", () => {
		const r = computeJumpDistances({isThelemar: true, athleticsMod: 3});
		expect(formatJumpBreakdown(r, "high")).not.toContain("Long Jump");
		expect(formatJumpBreakdown(r, "long")).not.toContain("High Jump");
	});
});

describe("getCharacterSheetJumpInputs", () => {
	const makeState = ({calc = {}, gemstone = false, multiplier = 1} = {}) => ({
		getAbilityScore: () => 16,
		getAbilityMod: () => 3,
		getSkillMod: skill => skill === "athletics" ? 7 : 0,
		getFeatureCalculations: () => calc,
		getJumpMultiplierFromStates: () => multiplier,
		hasGemstoneStandingJumpSpeed: () => gemstone,
		getWalkSpeed: () => 35,
	});

	test("reads STR, Athletics and the multiplier from the state", () => {
		expect(getCharacterSheetJumpInputs(makeState({multiplier: 2}), {isThelemar: true})).toMatchObject({
			isThelemar: true,
			strScore: 16,
			strMod: 3,
			athleticsMod: 7,
			multiplier: 2,
			longJumpBonus: 0,
			highJumpBonus: 0,
			standingLongOverride: null,
			standingHighOverride: null,
		});
	});

	test("adds Stalker's Prowess only when the feature is present", () => {
		const withProwess = getCharacterSheetJumpInputs(makeState({calc: {hasStalkersProwess: true, longJumpBonus: 10, highJumpBonus: 3}}), {isThelemar: false});
		expect(withProwess).toMatchObject({longJumpBonus: 10, highJumpBonus: 3, bonusLabel: "Stalker's Prowess"});
		const stray = getCharacterSheetJumpInputs(makeState({calc: {longJumpBonus: 10, highJumpBonus: 3}}), {isThelemar: false});
		expect(stray).toMatchObject({longJumpBonus: 0, highJumpBonus: 0});
	});

	test("the gemstone trait sets both standing jumps to walking speed", () => {
		expect(getCharacterSheetJumpInputs(makeState({gemstone: true}), {isThelemar: false}))
			.toMatchObject({standingLongOverride: 35, standingHighOverride: 35});
	});

	test("a missing multiplier hook falls back to 1", () => {
		const state = makeState();
		delete state.getJumpMultiplierFromStates;
		expect(getCharacterSheetJumpInputs(state, {isThelemar: false}).multiplier).toBe(1);
	});
});
