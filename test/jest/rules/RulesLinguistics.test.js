/**
 * The single TGTT Linguistics bonus definition shared by the Character Sheet, the DM Screen
 * Party Tracker and the Campaign Hub projection: +1 per distinct known language other than
 * Common, gated by the TGTT master and `thelemar_linguisticsBonus` (a missing master = on).
 */

import {
	LINGUISTICS_AUTO_SOURCE,
	LINGUISTICS_SKILL_ABILITY,
	countLinguisticsLanguages,
	getLinguisticsBonus,
	isLinguisticsAutoSkill,
	isLinguisticsRuleEffective,
	normalizeLinguisticsLanguages,
} from "../../../js/rules/rules-linguistics.js";

describe("normalizeLinguisticsLanguages", () => {
	test("trims, lowercases and dedupes, excluding Common", () => {
		expect(normalizeLinguisticsLanguages(["Common", "Elvish", " elvish ", "ELVISH", "Dwarvish", "common "]))
			.toEqual(["elvish", "dwarvish"]);
	});

	test("ignores empty and non-string entries", () => {
		expect(normalizeLinguisticsLanguages(["", "   ", null, undefined, 3, {name: "Elvish"}, "Giant"])).toEqual(["giant"]);
	});

	test("collapses inner whitespace so spacing variants count once", () => {
		expect(normalizeLinguisticsLanguages(["Deep Speech", "deep  speech"])).toEqual(["deep speech"]);
	});

	test("tolerates a missing or non-array list", () => {
		expect(normalizeLinguisticsLanguages(undefined)).toEqual([]);
		expect(normalizeLinguisticsLanguages(null)).toEqual([]);
		expect(normalizeLinguisticsLanguages("Elvish")).toEqual([]);
	});
});

describe("countLinguisticsLanguages", () => {
	test("counts every distinct language except Common", () => {
		expect(countLinguisticsLanguages(["Common", "Elvish", "Dwarvish", "Giant"])).toBe(3);
	});

	test("duplicates count once (B2)", () => {
		expect(countLinguisticsLanguages(["Elvish", "elvish ", "Elvish"])).toBe(1);
	});

	test("Common alone (any case/spacing) earns nothing", () => {
		expect(countLinguisticsLanguages([" COMMON "])).toBe(0);
		expect(countLinguisticsLanguages([])).toBe(0);
	});
});

describe("isLinguisticsRuleEffective", () => {
	test.each([
		[{enableTgtt: true, thelemar_linguisticsBonus: true}, true],
		[{thelemar_linguisticsBonus: true}, true],
		[{enableTgtt: null, thelemar_linguisticsBonus: true}, true],
		[{enableTgtt: false, thelemar_linguisticsBonus: true}, false],
		[{enableTgtt: 0, thelemar_linguisticsBonus: true}, false],
		[{enableTgtt: true, thelemar_linguisticsBonus: false}, false],
		[{enableTgtt: true}, false],
		[null, false],
		[undefined, false],
	])("%j → %s", (settings, expected) => {
		expect(isLinguisticsRuleEffective(settings)).toBe(expected);
	});
});

describe("getLinguisticsBonus", () => {
	const languages = ["Common", "Elvish", "elvish", "Dwarvish"];

	test("is the distinct non-Common count while the rule is effective", () => {
		expect(getLinguisticsBonus({languages, settings: {enableTgtt: true, thelemar_linguisticsBonus: true}})).toBe(2);
	});

	test("is 0 while the rule is off", () => {
		expect(getLinguisticsBonus({languages, settings: {enableTgtt: false, thelemar_linguisticsBonus: true}})).toBe(0);
		expect(getLinguisticsBonus({languages, settings: {enableTgtt: true, thelemar_linguisticsBonus: false}})).toBe(0);
	});

	test("defaults safely when called without arguments", () => {
		expect(getLinguisticsBonus()).toBe(0);
	});
});

describe("auto-created Linguistics skill row", () => {
	test("is WIS-based and tagged with its origin", () => {
		expect(LINGUISTICS_SKILL_ABILITY).toBe("wis");
		expect(LINGUISTICS_AUTO_SOURCE).toBe("tgtt-linguistics");
	});

	test("isLinguisticsAutoSkill only recognises the tagged row", () => {
		expect(isLinguisticsAutoSkill({name: "Linguistics", ability: "wis", autoSource: LINGUISTICS_AUTO_SOURCE})).toBe(true);
		expect(isLinguisticsAutoSkill({name: "Linguistics", ability: "wis"})).toBe(false);
		expect(isLinguisticsAutoSkill(null)).toBe(false);
	});
});
