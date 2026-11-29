/**
 * The single exhaustion definition shared by the Character Sheet, the DM Screen Party Tracker and
 * the server projection (D4). Thelemar exhaustion is a TGTT rule (inert with the master off, falling
 * back to 2024); legacy `standard`/`classic` read as 2014; a missing or unknown value reads as 2024
 * on every surface; stored levels are read through the cap, never rewritten.
 */

import {
	DEFAULT_EXHAUSTION_SYSTEM,
	EXHAUSTION_TGTT_OFF_FALLBACK_SYSTEM,
	clampExhaustionLevel,
	getEffectiveExhaustionSystem,
	getExhaustionD20Penalty,
	getExhaustionDcPenalty,
	getExhaustionMaxLevel,
	getExhaustionSpeedPenalty,
	normalizeExhaustionSystem,
} from "../../../js/rules/rules-exhaustion.js";

describe("settings vocabulary", () => {
	test.each([
		["2014", "2014"],
		["2024", "2024"],
		["thelemar", "thelemar"],
		["standard", "2014"],
		["classic", "2014"],
		[undefined, "2024"],
		[null, "2024"],
		["", "2024"],
		["Thelemar", "2024"],
		["future", "2024"],
		[2024, "2024"],
	])("%p reads as %p", (value, expected) => {
		expect(normalizeExhaustionSystem(value)).toBe(expected);
	});

	test("one default for a missing key, independent of the master", () => {
		expect(DEFAULT_EXHAUSTION_SYSTEM).toBe("2024");
		for (const enableTgtt of [true, false, undefined]) {
			expect(getEffectiveExhaustionSystem({enableTgtt})).toBe("2024");
		}
		expect(getEffectiveExhaustionSystem(null)).toBe("2024");
		expect(getEffectiveExhaustionSystem(undefined)).toBe("2024");
	});
});

describe("TGTT gate", () => {
	test("Thelemar applies with the master on or missing, and falls back to 2024 with it off", () => {
		expect(getEffectiveExhaustionSystem({exhaustionRules: "thelemar", enableTgtt: true})).toBe("thelemar");
		expect(getEffectiveExhaustionSystem({exhaustionRules: "thelemar"})).toBe("thelemar");
		expect(getEffectiveExhaustionSystem({exhaustionRules: "thelemar", enableTgtt: false})).toBe(EXHAUSTION_TGTT_OFF_FALLBACK_SYSTEM);
		expect(EXHAUSTION_TGTT_OFF_FALLBACK_SYSTEM).toBe("2024");
	});

	test("2014 and 2024 are not TGTT rules and ignore the master", () => {
		for (const exhaustionRules of ["2014", "2024", "standard"]) {
			const expected = normalizeExhaustionSystem(exhaustionRules);
			expect(getEffectiveExhaustionSystem({exhaustionRules, enableTgtt: false})).toBe(expected);
			expect(getEffectiveExhaustionSystem({exhaustionRules, enableTgtt: true})).toBe(expected);
		}
	});

	test("the death level follows the effective system", () => {
		expect(getExhaustionMaxLevel({exhaustionRules: "thelemar", enableTgtt: true})).toBe(10);
		expect(getExhaustionMaxLevel({exhaustionRules: "thelemar", enableTgtt: false})).toBe(6);
		expect(getExhaustionMaxLevel({exhaustionRules: "2014"})).toBe(6);
		expect(getExhaustionMaxLevel({})).toBe(6);
	});
});

describe("clampExhaustionLevel", () => {
	const thelemar = {exhaustionRules: "thelemar", enableTgtt: true};
	const xphb = {exhaustionRules: "2024"};

	test.each([
		[NaN, 0],
		[Infinity, 0],
		[-Infinity, 0],
		[undefined, 0],
		[null, 0],
		["abc", 0],
		["3", 3],
		[-3, 0],
		[7.9, 7],
		[-0.5, 0],
		[10, 10],
		[11, 10],
	])("Thelemar: %p → %p", (level, expected) => {
		expect(clampExhaustionLevel(level, thelemar)).toBe(expected);
	});

	test("a level above a dropped cap reads as the cap without touching the stored value", () => {
		const stored = {exhaustion: 8};
		const tgttOff = {exhaustionRules: "thelemar", enableTgtt: false};
		expect(clampExhaustionLevel(stored.exhaustion, tgttOff)).toBe(6);
		expect(getExhaustionD20Penalty(stored.exhaustion, tgttOff)).toBe(12);
		expect(getExhaustionSpeedPenalty(stored.exhaustion, tgttOff)).toBe(30);
		expect(getExhaustionDcPenalty(stored.exhaustion, tgttOff)).toBe(0);
		expect(stored.exhaustion).toBe(8);
		expect(tgttOff).toEqual({exhaustionRules: "thelemar", enableTgtt: false});
		expect(clampExhaustionLevel(7.9, xphb)).toBe(6);
	});
});

describe("penalties (non-negative magnitudes)", () => {
	test.each([
		// system, level, d20, dc, speed
		["2024", 3, 6, 0, 15],
		["thelemar", 3, 3, 3, 0],
		["2014", 3, 0, 0, 0],
		["2024", 0, 0, 0, 0],
		["thelemar", 0, 0, 0, 0],
	])("%s at level %p: d20 −%p, DC −%p, speed −%p ft", (exhaustionRules, level, d20, dc, speed) => {
		const settings = {exhaustionRules, enableTgtt: true};
		expect(getExhaustionD20Penalty(level, settings)).toBe(d20);
		expect(getExhaustionDcPenalty(level, settings)).toBe(dc);
		expect(getExhaustionSpeedPenalty(level, settings)).toBe(speed);
	});

	test("Thelemar with the master off takes the 2024 penalties", () => {
		const settings = {exhaustionRules: "thelemar", enableTgtt: false};
		expect(getExhaustionD20Penalty(4, settings)).toBe(8);
		expect(getExhaustionDcPenalty(4, settings)).toBe(0);
		expect(getExhaustionSpeedPenalty(4, settings)).toBe(20);
	});
});
