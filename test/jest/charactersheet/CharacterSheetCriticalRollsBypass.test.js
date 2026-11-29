/**
 * TGTT Critical Rolls (ADR 0024 tier 1, r17-D5): every non-attack, non-death-save d20 gets the
 * natural-kept-face ±5 adjustment. These pin the d20 paths that used to roll their own die and so
 * bypassed the rule:
 * - the Sheet concentration modal (`_promptConcentrationCheck` → Roll Check),
 * - Play Mode concentration (`_doConcentrationCheck`) and its Focused Spell reroll,
 * - the end-of-state save (`_pResolveStateEndSave`).
 *
 * Each path is driven through its real method with only the dice and the DOM edges stubbed. The
 * Sheet gate treats a missing TGTT master as on (older saves predate the flag), matching `_rollD20`.
 */
import "./setup.js";
import {jest} from "@jest/globals";
import {CharacterSheetModal} from "../../../js/charactersheet/charactersheet-modal.js";
import {CharacterSheetPlayMode} from "../../../js/charactersheet/charactersheet-playmode.js";
import "../../../js/charactersheet/charactersheet-state.js";

const CharacterSheetState = globalThis.CharacterSheetState;

let CharacterSheetPage;
let originalCopyFast;
let originalE;
let originalRandomise;
let originalDocument;
let createdElements;

beforeAll(async () => {
	globalThis.window = globalThis.window || {
		addEventListener: () => {},
		removeEventListener: () => {},
		location: {search: "", href: "http://localhost/charactersheet.html"},
	};
	// js/utils.js (not loaded under Jest) defines this; the modal's body text uses it.
	if (!String.prototype.escapeQuotes) {
		Object.defineProperty(String.prototype, "escapeQuotes", {
			configurable: true,
			writable: true,
			value: function () { return this.replace(/'/g, "&apos;").replace(/"/g, "&quot;"); },
		});
	}
	originalCopyFast = globalThis.MiscUtil.copyFast;
	globalThis.MiscUtil.copyFast = value => (value === undefined ? undefined : originalCopyFast(value));
	// charactersheet.js destructures `e_` from globalThis at module load, so the recording wrapper
	// has to be in place before the import. The shared stub ignores ElementUtil's `click` option and
	// has no `empty()`; the modal relies on both to wire and swap its buttons.
	originalE = globalThis.e_;
	globalThis.e_ = (opts = {}) => {
		const el = originalE(opts);
		if (opts.click) el._handlers.click = opts.click;
		el.empty = function () { this._children = []; return this; };
		createdElements?.push(el);
		return el;
	};
	({CharacterSheetPage} = await import("../../../js/charactersheet/charactersheet.js"));
});

afterAll(() => {
	globalThis.MiscUtil.copyFast = originalCopyFast;
	globalThis.e_ = originalE;
});

beforeEach(() => {
	originalRandomise = globalThis.RollerUtil.randomise;
	originalDocument = globalThis.document;
	createdElements = [];
	jest.spyOn(globalThis.JqueryUtil, "doToast").mockImplementation(() => {});
});

afterEach(() => {
	globalThis.RollerUtil.randomise = originalRandomise;
	globalThis.document = originalDocument;
	jest.restoreAllMocks();
});

const mockDice = (...faces) => {
	const fn = jest.fn();
	faces.forEach(face => fn.mockReturnValueOnce(face));
	fn.mockImplementation(() => { throw new Error("Unexpected extra d20"); });
	globalThis.RollerUtil.randomise = fn;
	return fn;
};

/** Settings scenarios: the adjustment (+1 = full ±5, 0 = none) each scenario must produce. */
const SETTING_SCENARIOS = [
	{name: "TGTT master and Critical Rolls on", isActive: true, apply: state => Object.assign(state._data.settings, {enableTgtt: true, thelemar_criticalRolls: true})},
	{name: "Critical Rolls subrule off", isActive: false, apply: state => Object.assign(state._data.settings, {enableTgtt: true, thelemar_criticalRolls: false})},
	{name: "TGTT master off", isActive: false, apply: state => Object.assign(state._data.settings, {enableTgtt: false, thelemar_criticalRolls: true})},
	{
		name: "TGTT master missing (Sheet default: on)",
		isActive: true,
		apply: state => {
			delete state._data.settings.enableTgtt;
			state._data.settings.thelemar_criticalRolls = true;
		},
	},
	{
		name: "campaign overlay turns Critical Rolls off over a personal on",
		isActive: false,
		apply: state => {
			Object.assign(state._data.settings, {enableTgtt: true, thelemar_criticalRolls: true});
			state.setCampaignSettingsOverlay({enableTgtt: true, thelemar_criticalRolls: false});
		},
	},
	{
		name: "campaign overlay turns Critical Rolls on over a personal off",
		isActive: true,
		apply: state => {
			Object.assign(state._data.settings, {enableTgtt: false, thelemar_criticalRolls: false});
			state.setCampaignSettingsOverlay({enableTgtt: true, thelemar_criticalRolls: true});
		},
	},
];

/**
 * Face cases. Each bonus is picked so the ±5 flips the outcome against DC 10, proving the
 * adjustment reaches success/failure and not only the displayed number.
 */
const FACE_CASES = [
	{name: "kept natural 20", advantage: false, faces: [20], bonus: -12, adjustment: 5},
	{name: "kept natural 1", advantage: false, faces: [1], bonus: 12, adjustment: -5},
	{name: "advantage (1, 20) keeps the 20", advantage: true, faces: [1, 20], bonus: -12, adjustment: 5},
	{name: "advantage (1, 1) keeps the 1", advantage: true, faces: [1, 1], bonus: 12, adjustment: -5},
	{name: "advantage (20, 1) keeps the 20", advantage: true, faces: [20, 1], bonus: -12, adjustment: 5},
	{name: "a non-crit face is untouched", advantage: false, faces: [11], bonus: 0, adjustment: 0},
];

const CASES = SETTING_SCENARIOS.flatMap(scenario => FACE_CASES.map(face => ({scenario, face})));
const caseName = ({scenario, face}) => `${scenario.name} — ${face.name}`;

const expectedTotal = ({scenario, face}) => {
	const kept = face.advantage ? Math.max(...face.faces) : face.faces[0];
	return kept + face.bonus + (scenario.isActive ? face.adjustment : 0);
};

function makePage () {
	const page = new CharacterSheetPage({characterRepository: {}});
	page.pAnimateD20 = async () => {};
	page._showDiceResult = jest.fn();
	page._saveCurrentCharacter = jest.fn();
	page._renderCharacter = jest.fn();
	page._renderActiveStates = jest.fn();
	return page;
}

describe("Sheet concentration modal (_promptConcentrationCheck)", () => {
	it.each(CASES.map(c => [caseName(c), c]))("%s", async (_name, testCase) => {
		const {scenario, face} = testCase;
		const page = makePage();
		const state = page._state;
		scenario.apply(state);
		state.setConcentration("Bless", 1);
		jest.spyOn(state, "makeConcentrationCheck").mockReturnValue({
			dc: 10,
			bonus: face.bonus,
			advantage: face.advantage,
			sources: [],
			rollNeeded: Math.max(1, Math.min(20, 10 - face.bonus)),
		});
		const breakSpy = jest.spyOn(state, "breakConcentration");
		jest.spyOn(CharacterSheetModal, "getShow").mockReturnValue({eleModalInner: globalThis.e_({}), doClose: jest.fn()});
		mockDice(...face.faces);

		void page._promptConcentrationCheck(20);
		const btnRoll = createdElements.find(el => el._html.startsWith("<button") && el._html.includes("Roll Check"));
		await btnRoll._handlers.click();

		const resultEl = createdElements.find(el => /charsheet__concentration-(success|fail)/.test(el._html));
		const total = Number(/<strong>(-?\d+)<\/strong> vs DC 10/.exec(resultEl._html)[1]);
		const expected = expectedTotal(testCase);
		expect(total).toBe(expected);
		expect(breakSpy).toHaveBeenCalledTimes(expected >= 10 ? 0 : 1);
		if (scenario.isActive && face.adjustment) {
			expect(resultEl._html).toContain(face.adjustment > 0 ? " + 5 [Nat 20]" : " - 5 [Nat 1]");
		} else {
			expect(resultEl._html).not.toContain("[Nat ");
		}
	});
});

function makePlayModeHarness () {
	const makeElement = (className = "") => ({
		className,
		children: [],
		style: {},
		_handlers: {},
		textContent: "",
		appendChild (child) { this.children.push(child); return child; },
		addEventListener (type, handler) { this._handlers[type] = handler; },
		remove () {},
		focus () {},
	});
	const elements = [];
	const playMode = Object.create(CharacterSheetPlayMode.prototype);
	playMode._ce = (tag, className, parent) => {
		const el = makeElement(className);
		if (parent) parent.appendChild(el);
		elements.push(el);
		return el;
	};
	playMode._setIconLabel = jest.fn();
	playMode._page = {pAnimateDiceSpec: jest.fn()};
	playMode._logActivity = jest.fn();
	playMode._renderStatusBar = jest.fn();
	globalThis.document = {body: {appendChild: jest.fn()}};
	return {playMode, elements};
}

const lastLoggedTotal = playMode => {
	const [, message] = playMode._logActivity.mock.calls.at(-1);
	return {message, total: Number(/= (-?\d+) vs DC 10/.exec(message)[1])};
};

describe("Play Mode concentration (_doConcentrationCheck)", () => {
	it.each(CASES.map(c => [caseName(c), c]))("%s", (_name, testCase) => {
		const {scenario, face} = testCase;
		const {playMode} = makePlayModeHarness();
		const state = new CharacterSheetState();
		scenario.apply(state);
		state.setConcentration("Bless", 1);
		jest.spyOn(state, "makeConcentrationCheck").mockReturnValue({dc: 10, bonus: face.bonus, advantage: face.advantage, sources: []});
		jest.spyOn(state, "canUseFocusedConcentrationReroll").mockReturnValue(false);
		const breakSpy = jest.spyOn(state, "breakConcentration");
		playMode._state = state;
		const rolls = [...face.faces];
		playMode._rollD20 = jest.fn(() => rolls.shift());

		playMode._doConcentrationCheck(20);

		const {message, total} = lastLoggedTotal(playMode);
		const expected = expectedTotal(testCase);
		expect(total).toBe(expected);
		expect(message).toMatch(expected >= 10 ? /succeeded/ : /failed/);
		expect(breakSpy).toHaveBeenCalledTimes(expected >= 10 ? 0 : 1);
		if (scenario.isActive && face.adjustment) {
			expect(message).toContain(face.adjustment > 0 ? " + 5 [Nat 20]" : " - 5 [Nat 1]");
		} else {
			expect(message).not.toContain("[Nat ");
		}
	});
});

describe("Play Mode Focused Spell concentration reroll (_showFocusedSpellPrompt)", () => {
	it.each(CASES.map(c => [caseName(c), c]))("%s", (_name, testCase) => {
		const {scenario, face} = testCase;
		const {playMode, elements} = makePlayModeHarness();
		const state = new CharacterSheetState();
		scenario.apply(state);
		state.setConcentration("Bless", 1);
		jest.spyOn(state, "useFocusedConcentrationReroll").mockReturnValue(true);
		const breakSpy = jest.spyOn(state, "breakConcentration");
		playMode._state = state;
		const rolls = [...face.faces];
		playMode._rollD20 = jest.fn(() => rolls.shift());

		playMode._showFocusedSpellPrompt("d20(2) + 0 = 2 vs DC 10", 10, face.bonus, face.advantage);
		const rerollBtn = elements.find(el => el.className.includes("pm-modal__btn--confirm"));
		rerollBtn._handlers.click();

		const {message, total} = lastLoggedTotal(playMode);
		const expected = expectedTotal(testCase);
		expect(message).toMatch(/Concentration reroll/);
		expect(total).toBe(expected);
		expect(breakSpy).toHaveBeenCalledTimes(expected >= 10 ? 0 : 1);
		if (scenario.isActive && face.adjustment) {
			expect(message).toContain(face.adjustment > 0 ? " + 5 [Nat 20]" : " - 5 [Nat 1]");
		} else {
			expect(message).not.toContain("[Nat ");
		}
	});
});

describe("End-of-state save (_pResolveStateEndSave)", () => {
	const SINGLE_DIE_CASES = CASES.filter(({face}) => !face.advantage);

	it.each(SINGLE_DIE_CASES.map(c => [caseName(c), c]))("%s", async (_name, testCase) => {
		const {scenario, face} = testCase;
		const page = makePage();
		const state = page._state;
		scenario.apply(state);
		jest.spyOn(state, "getStateEndSave").mockReturnValue({ability: "con", dc: 10, label: "Dance of the Country", onFailure: {exhaustion: 1}});
		jest.spyOn(state, "getSaveMod").mockReturnValue(face.bonus);
		const resolveSpy = jest.spyOn(state, "resolveStateEndSave").mockImplementation((_id, {total}) => ({success: total >= 10, dc: 10, exhaustionGained: 0}));
		mockDice(...face.faces);

		await page._pResolveStateEndSave("dancing");

		const expected = expectedTotal(testCase);
		expect(resolveSpy).toHaveBeenCalledWith("dancing", {total: expected});
		const [, shownTotal, breakdown] = page._showDiceResult.mock.calls[0];
		expect(shownTotal).toBe(expected);
		if (scenario.isActive && face.adjustment) {
			expect(breakdown).toContain(face.adjustment > 0 ? " + 5 [Nat 20]" : " - 5 [Nat 1]");
		} else {
			expect(breakdown).not.toContain("[Nat ");
		}
	});

	it("applies exhaustion after the crit adjustment (canonical order)", async () => {
		const page = makePage();
		const state = page._state;
		Object.assign(state._data.settings, {enableTgtt: true, thelemar_criticalRolls: true});
		jest.spyOn(state, "getStateEndSave").mockReturnValue({ability: "con", dc: 10, label: "Dance of the Country", onFailure: {exhaustion: 1}});
		jest.spyOn(state, "getSaveMod").mockReturnValue(1);
		jest.spyOn(page, "_getExhaustionPenalty").mockReturnValue(2);
		const resolveSpy = jest.spyOn(state, "resolveStateEndSave").mockImplementation((_id, {total}) => ({success: total >= 10, dc: 10, exhaustionGained: 0}));
		mockDice(20);

		await page._pResolveStateEndSave("dancing");

		expect(resolveSpy).toHaveBeenCalledWith("dancing", {total: 20 + 5 + 1 - 2});
	});
});
