/**
 * TGTT Critical Rolls (ADR 0024 tier 1, r17-D5): every non-attack, non-death-save d20 gets the
 * natural-kept-face ±5 adjustment. These pin the d20 paths that used to roll their own die and so
 * bypassed the rule:
 * - the Sheet concentration modal (`_promptConcentrationCheck` → Roll Check),
 * - the Combat tab "Conc. Save" button (`#charsheet-combat-conc-save`) and its Focused Spell reroll,
 * - Play Mode concentration (`_doConcentrationCheck`) and its Focused Spell reroll,
 * - the end-of-state save (`_pResolveStateEndSave`),
 * - the scroll Arcana check (`CharacterSheetInventory#_useScroll`),
 * - the zero-HP intervention save (`_pOfferZeroHpIntervention` → `applyZeroHpIntervention`),
 * - the gem empowerment check (`CharacterSheetUpgrades#_showCraftingRollModal`),
 * - companion saves, skill checks and initiative (companion attacks stay excluded).
 * It also pins that a Gambler Extra Luck die recomputes the adjustment from the new natural face,
 * and that the Combat-tab Focused Spell reroll toast names the die it actually replaced.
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
let CharacterSheetInventory;
let CharacterSheetUpgrades;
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
	({CharacterSheetInventory} = await import("../../../js/charactersheet/charactersheet-inventory.js"));
	({CharacterSheetUpgrades} = await import("../../../js/charactersheet/charactersheet-upgrades.js"));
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

/** Pin a single d20 face for a path that may roll through either `RollerUtil` or `Math.random`. */
const mockSingleD20 = face => {
	globalThis.RollerUtil.randomise = jest.fn(() => face);
	jest.spyOn(Math, "random").mockReturnValue((face - 0.5) / 20);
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
const SINGLE_DIE_CASES = CASES.filter(({face}) => !face.advantage);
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

const expectCritText = ({scenario, face}, text) => {
	if (scenario.isActive && face.adjustment) {
		expect(text).toContain(face.adjustment > 0 ? " + 5 [Nat 20]" : " - 5 [Nat 1]");
	} else {
		expect(text).not.toContain("[Nat ");
	}
};

describe("Scroll Arcana check (CharacterSheetInventory#_useScroll)", () => {
	it.each(SINGLE_DIE_CASES.map(c => [caseName(c), c]))("%s", async (_name, testCase) => {
		const {scenario, face} = testCase;
		const state = new CharacterSheetState();
		scenario.apply(state);
		globalThis.document = {addEventListener: () => {}};
		const inventory = new CharacterSheetInventory({getState: () => state});
		jest.spyOn(state, "getScrollSpell").mockReturnValue({name: "Fireball", source: "PHB", level: 3});
		jest.spyOn(state, "canCastScrollWithoutCheck").mockReturnValue(false);
		jest.spyOn(state, "getScrollAbilityCheckDc").mockReturnValue(10);
		jest.spyOn(state, "getSkillMod").mockReturnValue(face.bonus);
		jest.spyOn(globalThis.InputUiUtil, "pGetUserBoolean").mockResolvedValue(true);
		mockSingleD20(face.faces[0]);

		expect(await inventory._useScroll({id: "scroll-1", name: "Spell Scroll (Fireball)"})).toBe(true);

		const toasts = globalThis.JqueryUtil.doToast.mock.calls.map(([opts]) => opts);
		const checkToast = toasts.find(t => /^Arcana check/.test(t.content));
		const expected = expectedTotal(testCase);
		expect(Number(/= (-?\d+) vs DC 10/.exec(checkToast.content)[1])).toBe(expected);
		expect(checkToast.type).toBe(expected >= 10 ? "success" : "danger");
		// A failed check crumbles the scroll; only a success goes on to cast.
		expect(toasts.some(t => /^Cast Fireball/.test(t.content))).toBe(expected >= 10);
		expectCritText(testCase, checkToast.content);
	});
});

describe("Zero-HP intervention save (_pOfferZeroHpIntervention → applyZeroHpIntervention)", () => {
	const INTERVENTION = {
		id: "strengthOfTheGrave",
		name: "Strength of the Grave",
		available: true,
		saveAbility: "cha",
		dc: 10,
		dcFormula: "5 + 5",
		usesRemaining: 1,
		usesMax: 1,
		hpOnSuccess: 1,
		excludedDamageTypes: [],
		excludeCritical: false,
	};

	const armZeroHp = (state, saveModifier) => {
		state._data.hp.current = 0;
		const pending = {damage: 5, damageType: "fire", damageTypeStated: true, isCritical: false};
		state._data._pendingZeroHpIntervention = pending;
		jest.spyOn(state, "getZeroHpInterventions").mockReturnValue([{...INTERVENTION, saveModifier}]);
		return pending;
	};

	it.each(SINGLE_DIE_CASES.map(c => [caseName(c), c]))("%s", async (_name, testCase) => {
		const {scenario, face} = testCase;
		const page = makePage();
		const state = page._state;
		scenario.apply(state);
		const pending = armZeroHp(state, face.bonus);
		jest.spyOn(state, "getPendingZeroHpIntervention").mockReturnValue({...pending, interventions: [{...INTERVENTION, saveModifier: face.bonus}]});
		jest.spyOn(globalThis.InputUiUtil, "pGetUserBoolean").mockResolvedValue(true);
		page._rollHistory = {addRoll: jest.fn()};
		page._renderHp = jest.fn();
		page._renderConditions = jest.fn();
		page._renderResources = jest.fn();
		mockDice(face.faces[0]);

		await page._pOfferZeroHpIntervention();

		const expected = expectedTotal(testCase);
		const [{total, breakdown}] = page._rollHistory.addRoll.mock.calls[0];
		expect(total).toBe(expected);
		expect(state.getCurrentHp()).toBe(expected >= 10 ? 1 : 0);
		expect(breakdown).toContain(`vs DC 10`);
		expectCritText(testCase, breakdown);
	});

	it.each([
		["a supplied natural 20", 20, -12, -12 + 20 + 5],
		["a supplied natural 1", 1, 12, 12 + 1 - 5],
		["a supplied non-crit face", 9, 0, 9],
	])("%s gets the adjustment too", (_name, roll, saveModifier, expected) => {
		const state = new CharacterSheetState();
		Object.assign(state._data.settings, {enableTgtt: true, thelemar_criticalRolls: true});
		armZeroHp(state, saveModifier);
		mockDice();

		const result = state.applyZeroHpIntervention("strengthOfTheGrave", {roll});

		expect(result).toMatchObject({applied: true, roll, total: expected, success: expected >= 10});
	});
});

describe("Gem empowerment check (CharacterSheetUpgrades#_showCraftingRollModal)", () => {
	it.each(SINGLE_DIE_CASES.map(c => [caseName(c), c]))("%s", async (_name, testCase) => {
		const {scenario, face} = testCase;
		const state = new CharacterSheetState();
		scenario.apply(state);
		const upgrades = new CharacterSheetUpgrades({getState: () => state, saveCharacter: jest.fn()});
		jest.spyOn(state, "getSkillMod").mockReturnValue(face.bonus);
		jest.spyOn(upgrades, "getGemstoneUpgrades").mockReturnValue([]);
		const applySpy = jest.spyOn(upgrades, "_applyEmpowermentToInventory").mockImplementation(() => {});
		// The modal looks its roll button, result panel and close button up by selector; the shared
		// stub's `querySelector` returns null, so hand back stable stubs that can do the same.
		const makeQueryable = el => {
			const found = {};
			el.querySelector = sel => (found[sel] ??= makeQueryable(globalThis.e_({})));
			const append = el.append.bind(el);
			el.append = (...children) => append(...children.map(child => (typeof child === "string" ? child : makeQueryable(child))));
			return el;
		};
		let content;
		const modalInner = globalThis.e_({});
		modalInner.append = el => { content = makeQueryable(el); };
		jest.spyOn(CharacterSheetModal, "pGetShow").mockResolvedValue({eleModalInner: modalInner, doClose: jest.fn()});
		mockSingleD20(face.faces[0]);

		await upgrades._showCraftingRollModal("Gem of Testing", "TGTT", 10);
		const rollBtn = content.querySelector(".charsheet__empower-roll-btn");
		const resultDiv = content.querySelector(".charsheet__empower-result");
		rollBtn._handlers.click();

		const expected = expectedTotal(testCase);
		expect(Number(/= <strong>(-?\d+)<\/strong> vs DC 10/.exec(resultDiv.innerHTML)[1])).toBe(expected);
		// The gem's own natural-roll rule decides a natural 20 / natural 1, so the ±5 only moves the total.
		const isSuccess = face.faces[0] === 20 || (face.faces[0] !== 1 && expected >= 10);
		expect(applySpy).toHaveBeenCalledTimes(isSuccess ? 1 : 0);
		expect(resultDiv.innerHTML).toContain(isSuccess ? "Success!" : "Failed");
		expectCritText(testCase, resultDiv.innerHTML);
	});
});

describe("Gambler Extra Luck recomputes the adjustment from the new natural face (_pMaybeApplyFortuneIntervention)", () => {
	it.each([
		["a natural 1 rescued to a 20 earns the +5", {rollClass: "abilityCheck", isActive: true, natural: 1, second: 20, critBonus: 5, breakdown: "2d20kh (1, 20) → 20 + 0 + 5 [Nat 20]"}],
		["a natural 1 kept on a second 1 keeps the −5", {rollClass: "save", isActive: true, natural: 1, second: 1, critBonus: -5, breakdown: "2d20kh (1, 1) → 1 + 0 - 5 [Nat 1]"}],
		["a natural 1 rescued to a 12 loses the −5", {rollClass: "skill", isActive: true, natural: 1, second: 12, critBonus: 0, breakdown: "2d20kh (1, 12) → 12 + 0"}],
		["a 4 kept over a second 1 is no fumble", {rollClass: "abilityCheck", isActive: true, natural: 4, second: 1, critBonus: 0, breakdown: "2d20kh (4, 1) → 4 + 0"}],
		["the rule off adds nothing", {rollClass: "abilityCheck", isActive: false, natural: 1, second: 20, critBonus: 0, breakdown: "2d20kh (1, 20) → 20 + 0"}],
		["an attack never gets the ±5", {rollClass: "attack", isActive: true, natural: 1, second: 20, critBonus: 0, breakdown: "2d20kh (1, 20) → 20 + 0"}],
	])("%s", async (_name, {rollClass, isActive, natural, second, critBonus, breakdown}) => {
		const page = makePage();
		const state = page._state;
		Object.assign(state._data.settings, {enableTgtt: true, thelemar_criticalRolls: isActive});
		jest.spyOn(state, "getD20InterventionOffers").mockReturnValue([{id: "gamblerExtraLuck", name: "Extra Luck", kind: "advantage", remaining: 1, max: 1, description: ""}]);
		jest.spyOn(state, "useExtraLuck").mockReturnValue(true);
		jest.spyOn(state, "getGamblerLastTableRoll").mockReturnValue(null);
		jest.spyOn(state, "getExtraLuckUses").mockReturnValue({remaining: 0, max: 1});
		page._renderResources = jest.fn();
		page._pPromptFortuneIntervention = jest.fn(async () => ({id: "gamblerExtraLuck", kind: "advantage"}));
		// The second face is the normal roll's unused die; Extra Luck rolls its own.
		mockDice(natural, 7);
		const rollResult = page._rollD20({rollClass});
		mockSingleD20(second);

		const fortune = await page._pMaybeApplyFortuneIntervention({rollResult, effectiveRoll: rollResult.roll, rollType: rollClass === "attack" ? "attack" : "check"});

		expect(fortune).toMatchObject({applied: true, naturalRoll: Math.max(natural, second)});
		expect(rollResult.thelemar_critBonus).toBe(critBonus);
		expect(page._formatD20Breakdown(rollResult, 0)).toBe(breakdown);
	});
});

/**
 * The Combat tab "Conc. Save" button (`#charsheet-combat-conc-save`, wired in
 * `CharacterSheetCombat#_initQuickStateButtons`) rolls its own concentration d20 and carries its
 * own Focused Spell reroll; both are governed concentration rolls.
 */
function makeCombatConcSaveHarness (state, faces) {
	const handlers = {};
	const elMap = {};
	const stubEl = id => ({
		style: {},
		_onclick: null,
		get onclick () { return this._onclick; },
		set onclick (fn) { this._onclick = fn; if (id) handlers[id] = fn; },
		addEventListener: jest.fn(),
		setAttribute: jest.fn(),
		getAttribute: jest.fn(),
		classList: {add: jest.fn(), remove: jest.fn(), toggle: jest.fn(), contains: jest.fn()},
		querySelector: jest.fn(() => null),
		querySelectorAll: jest.fn(() => []),
		innerHTML: "",
		firstChild: {attributes: []},
	});
	globalThis.document = {
		getElementById: jest.fn(id => (elMap[id] ??= stubEl(id))),
		createElement: jest.fn(() => stubEl()),
	};
	jest.spyOn(globalThis.InputUiUtil, "pGetUserString").mockResolvedValue("20");

	const rolls = [...faces];
	const combat = Object.create(globalThis.CharacterSheetCombat.prototype);
	combat._state = state;
	combat._page = {
		rollDice: jest.fn(() => {
			if (!rolls.length) throw new Error("Unexpected extra d20");
			return rolls.shift();
		}),
		getHoverLink: jest.fn((_page, name) => name),
		_renderActiveStates: jest.fn(),
		_saveCurrentCharacter: jest.fn(),
		_renderCharacter: jest.fn(),
	};
	combat.renderCombatStates = jest.fn();
	combat._updateQuickButtonStates = jest.fn();
	combat._initQuickStateButtons();
	return {combat, pClickConcSave: () => handlers["charsheet-combat-conc-save"]()};
}

const lastToast = () => globalThis.JqueryUtil.doToast.mock.calls.at(-1)[0];
const combatToastTotal = content => Number(/ = (-?\d+)\. /.exec(content)[1]);

describe("Combat tab concentration save (#charsheet-combat-conc-save)", () => {
	it.each(CASES.map(c => [caseName(c), c]))("%s", async (_name, testCase) => {
		const {scenario, face} = testCase;
		const state = new CharacterSheetState();
		scenario.apply(state);
		state.setConcentration("Bless", 1);
		jest.spyOn(state, "makeConcentrationCheck").mockReturnValue({dc: 10, bonus: face.bonus, advantage: face.advantage, sources: []});
		jest.spyOn(state, "canUseFocusedConcentrationReroll").mockReturnValue(false);
		const breakSpy = jest.spyOn(state, "breakConcentration");
		const {pClickConcSave} = makeCombatConcSaveHarness(state, face.faces);

		await pClickConcSave();

		const {type, content} = lastToast();
		const expected = expectedTotal(testCase);
		expect(combatToastTotal(content)).toBe(expected);
		expect(type).toBe(expected >= 10 ? "success" : "danger");
		expect(breakSpy).toHaveBeenCalledTimes(expected >= 10 ? 0 : 1);
		expectCritText(testCase, content);
	});

	/** First roll always fails DC 10; the Focused Spell reroll decides. */
	const REROLL_CASES = [
		{name: "single die rerolled into a natural 20", advantage: false, faces: [2, 20], bonus: -12, kept: 20, adjustment: 5},
		{name: "single die rerolled into a natural 1", advantage: false, faces: [2, 1], bonus: 7, kept: 1, adjustment: -5},
		{name: "advantage (2, 3): the lower die rerolls into a 20 and is kept", advantage: true, faces: [2, 3, 20], bonus: -12, kept: 20, adjustment: 5},
		{name: "advantage (3, 2): a new 1 on the lower die is not kept", advantage: true, faces: [3, 2, 1], bonus: 0, kept: 3, adjustment: 0},
		{name: "a non-crit reroll is untouched", advantage: false, faces: [2, 11], bonus: 0, kept: 11, adjustment: 0},
	];
	const REROLL_MATRIX = SETTING_SCENARIOS.flatMap(scenario => REROLL_CASES.map(face => ({scenario, face})));

	it.each(REROLL_MATRIX.map(c => [`Focused Spell reroll — ${caseName(c)}`, c]))("%s", async (_name, {scenario, face}) => {
		const state = new CharacterSheetState();
		scenario.apply(state);
		state.setConcentration("Bless", 1);
		jest.spyOn(state, "makeConcentrationCheck").mockReturnValue({dc: 10, bonus: face.bonus, advantage: face.advantage, sources: []});
		jest.spyOn(state, "canUseFocusedConcentrationReroll").mockReturnValue(true);
		const rerollSpy = jest.spyOn(state, "useFocusedConcentrationReroll").mockReturnValue(true);
		const breakSpy = jest.spyOn(state, "breakConcentration");
		const {pClickConcSave} = makeCombatConcSaveHarness(state, face.faces);

		await pClickConcSave();

		const {type, content} = lastToast();
		const expected = face.kept + face.bonus + (scenario.isActive ? face.adjustment : 0);
		expect(rerollSpy).toHaveBeenCalledTimes(1);
		expect(content).toContain("Focused Spell rerolled");
		expect(combatToastTotal(content)).toBe(expected);
		expect(type).toBe(expected >= 10 ? "success" : "danger");
		expect(breakSpy).toHaveBeenCalledTimes(expected >= 10 ? 0 : 1);
		expectCritText({scenario, face}, content);
	});
});

/**
 * Companion d20 tests roll their own die through `Renderer.dice.parseRandomise2("1d20")`:
 * the stat-block save buttons (`_showCompanionStatBlock`), `_rollCompanionSkillCheck` and
 * `_rollCompanionInitiative` are governed (save / skill / initiative); the two companion attack
 * rolls (`_rollCompanionAttack`, `_showCompanionAttackOptions`) are excluded attacks.
 */
describe("Companion d20 rolls", () => {
	const COMPANION = {
		id: "companion-1",
		name: "Wolf",
		abilities: {str: 12, dex: 15, con: 12, int: 3, wis: 12, cha: 6},
		actions: [{name: "Bite", entries: ["{@atk mw} Melee Weapon Attack: {@hit 4} to hit, reach 5 ft., one target. {@h}7 ({@damage 2d4 + 2}) piercing damage."]}],
	};

	let originalDice;
	beforeEach(() => {
		originalDice = globalThis.Renderer.dice;
	});
	afterEach(() => {
		globalThis.Renderer.dice = originalDice;
	});

	const mockCompanionD20 = face => {
		const faces = [face];
		const fn = jest.fn(expr => {
			if (expr !== "1d20" || !faces.length) throw new Error(`Unexpected roll "${expr}"`);
			return faces.shift();
		});
		globalThis.Renderer.dice = {...(originalDice || {}), parseRandomise2: fn};
		return fn;
	};

	const makeCompanionPage = scenario => {
		const page = makePage();
		scenario.apply(page._state);
		page._renderCompanions = jest.fn();
		return page;
	};

	const toastTotal = content => Number(/= <strong[^>]*>(-?\d+)<\/strong>/.exec(content)[1]);
	const lastToastContent = () => {
		const {content} = lastToast();
		return typeof content === "string" ? content : content._html;
	};

	it.each(SINGLE_DIE_CASES.map(c => [caseName(c), c]))("stat-block save — %s", async (_name, testCase) => {
		const {scenario, face} = testCase;
		const page = makeCompanionPage(scenario);
		const saveButtons = [];
		const modalInner = {
			innerHTML: "",
			querySelectorAll: sel => {
				if (sel !== ".btn-companion-save") return [];
				const btn = {dataset: {ability: "dex", mod: `${face.bonus}`}, _handlers: {}};
				btn.addEventListener = (evt, fn) => { btn._handlers[evt] = fn; };
				saveButtons.push(btn);
				return [btn];
			},
		};
		jest.spyOn(CharacterSheetModal, "pGetShow").mockResolvedValue({eleModalInner: modalInner, doClose: jest.fn()});
		mockCompanionD20(face.faces[0]);

		await page._showCompanionStatBlock(COMPANION);
		saveButtons[0]._handlers.click({currentTarget: saveButtons[0]});

		const content = lastToastContent();
		expect(content).toContain("Wolf DEX Save");
		expect(toastTotal(content)).toBe(expectedTotal(testCase));
		expectCritText(testCase, content);
	});

	it.each(SINGLE_DIE_CASES.map(c => [caseName(c), c]))("skill check — %s", (_name, testCase) => {
		const {scenario, face} = testCase;
		const page = makeCompanionPage(scenario);
		jest.spyOn(page._state, "getCompanionSkillMod").mockReturnValue(face.bonus);
		mockCompanionD20(face.faces[0]);

		page._rollCompanionSkillCheck(COMPANION, "stealth");

		const content = lastToastContent();
		expect(content).toContain("Wolf Stealth");
		expect(toastTotal(content)).toBe(expectedTotal(testCase));
		expectCritText(testCase, content);
	});

	it.each(SINGLE_DIE_CASES.map(c => [caseName(c), c]))("initiative — %s", (_name, testCase) => {
		const {scenario, face} = testCase;
		const page = makeCompanionPage(scenario);
		jest.spyOn(page._state, "getCompanionInitiative").mockReturnValue(face.bonus);
		mockCompanionD20(face.faces[0]);

		page._rollCompanionInitiative(COMPANION);

		const content = lastToastContent();
		expect(content).toContain("Wolf Initiative");
		expect(toastTotal(content)).toBe(expectedTotal(testCase));
		expectCritText(testCase, content);
	});

	const ATTACK_CASES = SETTING_SCENARIOS.filter(scenario => scenario.isActive)
		.flatMap(scenario => [20, 1].map(natural => ({scenario, natural})));
	const attackCaseName = ({scenario, natural}) => `${scenario.name} — natural ${natural}`;

	it.each(ATTACK_CASES.map(c => [attackCaseName(c), c]))("stat-block attack is never adjusted — %s", async (_name, {scenario, natural}) => {
		const page = makeCompanionPage(scenario);
		jest.spyOn(page._state, "updateCompanion").mockImplementation(() => {});
		jest.spyOn(globalThis, "setTimeout").mockImplementation(() => 0);
		mockCompanionD20(natural);

		await page._rollCompanionAttack(COMPANION, "Bite");

		const content = lastToastContent();
		expect(toastTotal(content)).toBe(natural + 4);
		expect(content).not.toContain("[Nat ");
	});

	it.each(ATTACK_CASES.map(c => [attackCaseName(c), c]))("attack picker roll is never adjusted — %s", async (_name, {scenario, natural}) => {
		const page = makeCompanionPage(scenario);
		jest.spyOn(globalThis.InputUiUtil, "pGetUserEnum").mockResolvedValue("Bite");
		mockCompanionD20(natural);

		await page._showCompanionAttackOptions(COMPANION);

		const content = lastToastContent();
		expect(content).toContain("Wolf Bite");
		expect(toastTotal(content)).toBe(natural + 4);
		expect(content).not.toContain("[Nat ");
	});
});

describe("Combat tab concentration save — Focused Spell reroll label names the replaced die", () => {
	it.each([
		["advantage (2, 3): the first, lower die is replaced", [2, 3, 20]],
		["advantage (3, 2): the second, lower die is replaced", [3, 2, 20]],
		["advantage (4, 4): a tied die is replaced", [4, 4, 20]],
	])("%s", async (_name, faces) => {
		const state = new CharacterSheetState();
		Object.assign(state._data.settings, {enableTgtt: true, thelemar_criticalRolls: false});
		state.setConcentration("Bless", 1);
		jest.spyOn(state, "makeConcentrationCheck").mockReturnValue({dc: 10, bonus: 0, advantage: true, sources: []});
		jest.spyOn(state, "canUseFocusedConcentrationReroll").mockReturnValue(true);
		jest.spyOn(state, "useFocusedConcentrationReroll").mockReturnValue(true);
		const {pClickConcSave} = makeCombatConcSaveHarness(state, faces);

		await pClickConcSave();

		const {content} = lastToast();
		expect(content).toContain("Focused Spell rerolled the lower concentration die.");
		expect(content).not.toContain("higher concentration die");
		expect(combatToastTotal(content)).toBe(20);
	});
});
