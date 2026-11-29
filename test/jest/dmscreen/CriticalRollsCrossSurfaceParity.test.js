/**
 * Cross-surface TGTT Critical Rolls parity (ADR 0024 tier 1, r17-D5): the Character Sheet's
 * `_rollD20` and the DM Screen Party Tracker's DC calculator must agree on which d20 outcomes
 * succeed. Both now route the kept natural face and the ±5 through `js/rules/rules-critical-rolls.js`.
 *
 * The comparison is brute force: every (roll1, roll2) pair, every mode, a modifier range and a DC
 * range wide enough to cross the ±5 edges. The Sheet side is the REAL `CharacterSheetPage._rollD20`
 * with `RollerUtil.randomise` mocked; the PT side is the real `_calcSuccess*` × 20 (normal, which
 * only reads roll1) or × 400 (advantage/disadvantage).
 *
 * Exact parity is asserted only for the TGTT face-by-face path. With the PT gate off the PT
 * deliberately clamps to 5–95% (a nat-1/nat-20 house approximation the Sheet does not roll), so
 * that path is not comparable by design. Gate decisions are compared separately and agree for
 * every setting combo: a MISSING TGTT master counts as on for both surfaces, as for Linguistics
 * (D3). The PT gate is read from the real `_renderResults` call site, not re-derived here. New PT
 * workspaces still write `enableTgtt: false` explicitly, so a vanilla DM gets no TGTT crits.
 *
 * Negative controls: the Journey Tracker nat-20/nat-1 classification is a different mechanic and
 * ignores TGTT crits, and death saves / attacks never get the ±5.
 */

import "../charactersheet/setup.js";
import {jest} from "@jest/globals";
import {readFileSync} from "fs";
import {fileURLToPath} from "url";
import {CRIT_ROLL_CLASS} from "../../../js/rules/rules-critical-rolls.js";
import {PartyTrackerDcCalc} from "../../../js/dmscreen/partytracker/dmscreen-partytracker-dccalc.js";
import {PartyTrackerRoot} from "../../../js/dmscreen/partytracker/dmscreen-partytracker.js";
import {classifySingleRoll} from "../../../js/dmscreen/dmscreen-journeytracker-consts.js";

const JT_CONSTS_PATH = fileURLToPath(new URL("../../../js/dmscreen/dmscreen-journeytracker-consts.js", import.meta.url));

let CharacterSheetPage;
let CharacterSheetCombat;
let originalCopyFast;
let originalRandomise;

beforeAll(async () => {
	globalThis.window = globalThis.window || {
		addEventListener: () => {},
		removeEventListener: () => {},
		location: {search: "", href: "http://localhost/charactersheet.html"},
	};
	originalCopyFast = globalThis.MiscUtil.copyFast;
	globalThis.MiscUtil.copyFast = value => (value === undefined ? undefined : originalCopyFast(value));
	({CharacterSheetPage} = await import("../../../js/charactersheet/charactersheet.js"));
	({CharacterSheetCombat} = await import("../../../js/charactersheet/charactersheet-combat.js"));
});

afterAll(() => {
	globalThis.MiscUtil.copyFast = originalCopyFast;
});

beforeEach(() => { originalRandomise = globalThis.RollerUtil.randomise; });
afterEach(() => {
	globalThis.RollerUtil.randomise = originalRandomise;
	jest.restoreAllMocks();
});

const setDice = (roll1, roll2) => {
	let n = 0;
	globalThis.RollerUtil.randomise = () => (n++ === 0 ? roll1 : roll2);
};

/** A real Sheet page whose raw settings are exactly `settings` (keys absent = missing). */
const makePage = settings => {
	const page = new CharacterSheetPage({characterRepository: {}});
	page._state._data.settings = {exhaustionRules: "2024", ...settings};
	return page;
};

const MODES = [
	{mode: "normal", ptMode: "normal", denominator: 20},
	{mode: "advantage", ptMode: "advantage", denominator: 400},
	{mode: "disadvantage", ptMode: "disadvantage", denominator: 400},
];
const MODIFIERS = Array.from({length: 21}, (_, i) => i - 5); // -5..+15
const DCS = Array.from({length: 41}, (_, i) => i - 5); // -5..35

/**
 * Sheet success counts per (modifier, DC): the real `_rollD20` total for every die pair. In normal
 * mode only roll1 is kept, so roll2 is fixed and the count is out of 20, matching the PT.
 */
const sheetSuccessCounts = (page, mode, rollClass) => {
	const counts = new Map();
	const roll2Range = mode === "normal" ? [1] : Array.from({length: 20}, (_, i) => i + 1);
	for (let roll1 = 1; roll1 <= 20; roll1++) {
		for (const roll2 of roll2Range) {
			setDice(roll1, roll2);
			const r = page._rollD20({mode, rollClass});
			const natural = r.roll + (r.thelemar_critBonus || 0);
			for (const modifier of MODIFIERS) {
				for (const dc of DCS) {
					if (natural + modifier >= dc) {
						const key = `${modifier}|${dc}`;
						counts.set(key, (counts.get(key) || 0) + 1);
					}
				}
			}
		}
	}
	return counts;
};

const makePt = (settings, {checkType = "skill", rollMode = "normal"} = {}) => {
	const pt = new PartyTrackerDcCalc({getCharacters: () => [], getSettings: () => settings});
	pt._checkType = checkType;
	pt._rollMode = rollMode;
	return pt;
};

/**
 * The crit gate the PT DC calculator actually uses: render the results for one character and read
 * the `useTgttCrit` argument `_renderResults` passes to `_calcSuccessPercent`.
 */
const getPtGate = settings => {
	const pt = new PartyTrackerDcCalc({
		getCharacters: () => [{name: "Probe", abilities: {dex: 10, wis: 10}, classes: [{name: "Fighter", level: 1}]}],
		getSettings: () => settings,
	});
	pt._wrpResults = {empty () {}, append () {}};
	const spy = jest.spyOn(pt, "_calcSuccessPercent");
	pt._renderResults();
	expect(spy).toHaveBeenCalled();
	const gates = new Set(spy.mock.calls.map(call => call[2]));
	expect(gates.size).toBe(1);
	spy.mockRestore();
	return [...gates][0];
};

describe("TGTT crits: Sheet `_rollD20` ↔ Party Tracker DC calc brute-force parity", () => {
	const SETTINGS = [
		{name: "master on", settings: {enableTgtt: true, thelemar_criticalRolls: true}},
		{name: "master missing", settings: {thelemar_criticalRolls: true}},
	];

	test.each(SETTINGS.flatMap(s => MODES.flatMap(m => [
		{...s, ...m, rollClass: CRIT_ROLL_CLASS.skill, checkType: "skill"},
		{...s, ...m, rollClass: CRIT_ROLL_CLASS.save, checkType: "save"},
	])))("$name, $mode $rollClass: success counts equal PT probability × $denominator for every modifier and DC", ({settings, mode, ptMode, denominator, rollClass, checkType}) => {
		const page = makePage(settings);
		const pt = makePt(settings, {checkType, rollMode: ptMode});
		const useTgttCrit = getPtGate(settings);
		expect(useTgttCrit).toBe(true);
		expect(page._state.isTgttSubruleEffective("thelemar_criticalRolls")).toBe(true);

		const counts = sheetSuccessCounts(page, mode, rollClass);
		const mismatches = [];
		for (const modifier of MODIFIERS) {
			for (const dc of DCS) {
				const ptCount = Math.round(pt._calcSuccessPercent(dc, modifier, useTgttCrit) * denominator);
				const sheetCount = counts.get(`${modifier}|${dc}`) || 0;
				if (ptCount !== sheetCount) mismatches.push({modifier, dc, ptCount, sheetCount});
			}
		}
		expect(mismatches).toEqual([]);
	});

	test("the ±5 edges are actually crossed (a nat 20 beats an otherwise impossible DC, a nat 1 fails an otherwise automatic one)", () => {
		const pt = makePt(SETTINGS[0].settings);
		expect(pt._calcSuccessPercent(25, 0, true)).toBe(1 / 20); // only a nat 20: 20 + 5
		expect(pt._calcSuccessPercent(26, 0, true)).toBe(0);
		expect(pt._calcSuccessPercent(-3, 0, true)).toBe(19 / 20); // a nat 1 is 1 - 5 = -4
		expect(pt._calcSuccessPercent(-4, 0, true)).toBe(1);
		// The clamped non-TGTT path is not comparable by design.
		expect(pt._calcSuccessPercent(25, 0, false)).toBe(0.05);
		expect(pt._calcSuccessPercent(-3, 0, false)).toBe(0.95);
	});
});

describe("TGTT crits: Sheet and Party Tracker gate decisions", () => {
	const VALUES = [true, false, undefined];
	const combos = VALUES.flatMap(enableTgtt => VALUES.map(thelemar_criticalRolls => ({enableTgtt, thelemar_criticalRolls})));

	test.each(combos)("enableTgtt=$enableTgtt, thelemar_criticalRolls=$thelemar_criticalRolls", combo => {
		const settings = Object.fromEntries(Object.entries(combo).filter(([, v]) => v !== undefined));
		const page = makePage(settings);
		const sheetGate = page._state.isTgttSubruleEffective("thelemar_criticalRolls");
		const ptGate = getPtGate(settings);

		// A missing master counts as on for both surfaces; only an explicit false turns it off.
		const expected = !!combo.thelemar_criticalRolls && combo.enableTgtt !== false;
		expect(sheetGate).toBe(expected);
		expect(ptGate).toBe(expected);

		// The real `_rollD20` follows the Sheet gate.
		setDice(20, 20);
		expect(page._rollD20({rollClass: CRIT_ROLL_CLASS.abilityCheck}).thelemar_critBonus).toBe(sheetGate ? 5 : 0);
		setDice(1, 1);
		expect(page._rollD20({rollClass: CRIT_ROLL_CLASS.abilityCheck}).thelemar_critBonus).toBe(sheetGate ? -5 : 0);
	});
});

describe("TGTT crits: Party Tracker workspace default", () => {
	const makeRoot = () => new PartyTrackerRoot({
		getHubCampaignContext: () => null,
		getHubCampaignStatus: () => null,
		fireBoardEvent: () => {},
	}, null);

	test("a new workspace writes enableTgtt: false explicitly, so a vanilla DM gets no TGTT crits", () => {
		const root = makeRoot();
		expect(root.getSaveableState().settings.et).toBe(false);
		expect(root.getSettings().enableTgtt).toBe(false);
		expect(getPtGate(root.getSettings())).toBe(false);
	});

	test("a saved workspace without the master flag loads with it explicitly off", () => {
		const root = makeRoot();
		root.setStateFrom({settings: {tcr: true}});
		expect(root.getSettings()).toMatchObject({enableTgtt: false, thelemar_criticalRolls: true});
		expect(root.getSaveableState().settings.et).toBe(false);
		expect(getPtGate(root.getSettings())).toBe(false);
	});
});

describe("TGTT crits: excluded roll classes and the Journey Tracker negative control", () => {
	const settings = {enableTgtt: true, thelemar_criticalRolls: true};

	test.each([
		["attack", {rollClass: CRIT_ROLL_CLASS.attack}],
		["legacy isAttack", {isAttack: true}],
		["deathSave", {rollClass: CRIT_ROLL_CLASS.deathSave}],
	])("%s: no ±5 on a natural 20 or 1 with TGTT crits on", (_name, opts) => {
		const page = makePage(settings);
		for (const face of [1, 20]) {
			for (const mode of ["normal", "advantage", "disadvantage"]) {
				setDice(face, face);
				expect(page.rollD20({...opts, mode}).thelemar_critBonus).toBe(0);
			}
		}
	});

	test("combat death save: a natural 1 is two failures with no −5 and no [Nat 1] breakdown", () => {
		const page = makePage(settings);
		const shown = [];
		const combat = Object.create(CharacterSheetCombat.prototype);
		combat._state = page._state;
		combat._page = {
			rollD20: opts => page.rollD20(opts),
			formatD20Breakdown: (r, m, e) => page.formatD20Breakdown(r, m, e),
			getModeLabel: () => "",
			pAnimateD20: () => {},
			showDiceResult: result => { shown.push(result); },
			renderCharacter: () => {},
			saveCharacter: () => {},
		};
		combat.renderDeathSaves = () => {};
		const rollSpy = jest.spyOn(combat._page, "rollD20");
		setDice(1, 1);

		combat._rollDeathSave();

		expect(rollSpy.mock.calls[0][0].rollClass).toBe(CRIT_ROLL_CLASS.deathSave);
		expect(shown).toHaveLength(1);
		expect(shown[0].total).toBe(1);
		expect(shown[0].subtitle).not.toContain("[Nat");
		expect(page._state.getDeathSaves().failures).toBe(2);
	});

	test("Journey Tracker classifySingleRoll is unchanged whether TGTT crits are on or off", () => {
		const snapshot = () => {
			const out = [];
			for (let rollNum = 1; rollNum <= 20; rollNum++) {
				for (const modifier of [-5, 0, 5]) {
					for (const dc of [5, 10, 15, 20, 25]) {
						for (const isTotalMode of [false, true]) out.push(classifySingleRoll({rollNum, total: rollNum + modifier, dc, isTotalMode}));
					}
				}
			}
			return out;
		};
		// The JT nat-20/nat-1 outcome is its own mechanic: it takes no settings and never adds ±5.
		const before = snapshot();
		const page = makePage(settings);
		setDice(20, 20);
		expect(page._rollD20({rollClass: CRIT_ROLL_CLASS.skill}).thelemar_critBonus).toBe(5);
		expect(snapshot()).toEqual(before);
		expect(readFileSync(JT_CONSTS_PATH, "utf8")).not.toMatch(/criticalRolls|rules-critical-rolls/);
		// A natural 20 that misses the DC is a plain success, not a +5 that would clear it.
		expect(classifySingleRoll({rollNum: 20, total: 20, dc: 23})).toBe("success");
		expect(classifySingleRoll({rollNum: 1, total: 12, dc: 10})).toBe("fail");
	});
});
