import fs from "node:fs";
import {jest} from "@jest/globals";
import "./setup.js";
import "../../../js/charactersheet/charactersheet-class-utils.js";
import "../../../js/charactersheet/charactersheet-state.js";
import {CharacterSheetModal} from "../../../js/charactersheet/charactersheet-modal.js";

const State = globalThis.CharacterSheetState;
const feats = JSON.parse(fs.readFileSync(new URL("../../../data/feats.json", import.meta.url), "utf8")).feat;
const brew = JSON.parse(fs.readFileSync(new URL("../../../homebrew/TravelersGuidetoThelemar.json", import.meta.url), "utf8"));
const originalE = globalThis.e_;
const originals = {window: globalThis.window, document: globalThis.document, ee: globalThis.ee, getShowModal: UiUtil.getShowModal, escapeQuotes: String.prototype.escapeQuotes, rendererDice: Renderer.dice};
let Page;
let Combat;
let PlayMode;
let elements;
let modals;
let nodes;

function element (opts = {}) {
	const el = originalE(opts);
	el.value = opts.outer?.match(/\bvalue="([^"]*)"/)?.[1] || el.value;
	el.empty = () => { el.replaceChildren(); return el; };
	if (opts.click) el.addEventListener("click", opts.click);
	const controls = new Map();
	el.querySelector = selector => {
		if (!controls.has(selector)) controls.set(selector, element());
		return controls.get(selector);
	};
	let checkboxes;
	el.querySelectorAll = selector => {
		if (selector !== ".charsheet__cond-pick-cb") return [];
		checkboxes ||= [...el.innerHTML.matchAll(/class="charsheet__cond-pick-cb" data-idx="(\d+)"/g)]
			.map(match => ({checked: false, getAttribute: () => match[1]}));
		return checkboxes;
	};
	elements.push(el);
	return el;
}

function modal (opts) {
	const root = element();
	const close = () => opts.cbClose?.();
	modals.push({title: opts.title, root, close});
	return {eleModalInner: root, doClose: close};
}

beforeAll(async () => {
	elements = [];
	globalThis.e_ = element;
	UiUtil.getShowModal = modal;
	String.prototype.escapeQuotes ||= function () { return this.replace(/"/g, "&quot;"); };
	Renderer.dice ||= {parseRandomise2: () => 0};
	globalThis.ee = (strings, ...children) => {
		const el = element();
		el.append(...children.filter(child => typeof child === "object"));
		return el;
	};
	globalThis.window = {addEventListener () {}, location: {search: ""}, matchMedia: () => ({matches: false})};
	globalThis.document = {
		querySelector: () => null,
		querySelectorAll: () => [],
		addEventListener () {},
		getElementById: id => {
			if (!nodes.has(id)) nodes.set(id, element());
			return nodes.get(id);
		},
		createElement: () => ({innerHTML: "", firstChild: {attributes: []}}),
		body: {append () {}, appendChild () {}, classList: {add () {}, remove () {}}},
	};
	await import("../../../js/charactersheet/charactersheet.js");
	Page = globalThis.CharacterSheetPage;
	Combat = globalThis.CharacterSheetCombat;
	PlayMode = (await import("../../../js/charactersheet/charactersheet-playmode.js")).CharacterSheetPlayMode;
});

beforeEach(() => {
	elements = [];
	modals = [];
	nodes = new Map();
	jest.spyOn(UiUtil, "getShowModal").mockImplementation(modal);
	jest.spyOn(CharacterSheetModal, "pGetShow").mockImplementation(async opts => modal(opts));
	jest.spyOn(JqueryUtil, "doToast").mockImplementation(() => {});
});

afterEach(() => jest.restoreAllMocks());
afterAll(() => {
	globalThis.e_ = originalE;
	globalThis.ee = originals.ee;
	globalThis.window = originals.window;
	globalThis.document = originals.document;
	if (originals.getShowModal) UiUtil.getShowModal = originals.getShowModal;
	else delete UiUtil.getShowModal;
	if (originals.escapeQuotes) String.prototype.escapeQuotes = originals.escapeQuotes;
	else delete String.prototype.escapeQuotes;
	Renderer.dice = originals.rendererDice;
});

function makePage ({warCaster = false, conditional = false} = {}) {
	const state = new State();
	state.setAbilityBase("con", 14);
	state.setConcentration("Haste", 3);
	if (warCaster) state.addFeat(feats.find(it => it.name === "War Caster" && it.source === "PHB"));
	if (conditional) {
		const feature = brew.classFeature.find(it => it.name === "Path of Lean Winters");
		state.addFeature({...feature, description: Renderer.stripTags(JSON.stringify(feature.entries))});
	}
	state.setHp(40, 40, 0);
	const page = Object.create(Page.prototype);
	page._state = state;
	page._currentCharacterId = "concentration-test";
	page._lastHpChange = null;
	page._lastDamageType = null;
	page._damageIntakeAmount = 0;
	page._damageIntakePreviewIntent = "damage";
	page._rollHistory = {addRoll: jest.fn()};
	page._updateAllCalculations = jest.fn();
	for (const name of ["_saveCurrentCharacter", "_renderHp", "_renderConditions", "_renderActiveStates", "_renderCharacter", "_flashHpBar", "_syncDamageIntakeControls", "_dismissDiceResult", "_watchDiceResultPosition", "_scheduleDiceResultDismiss"]) page[name] = jest.fn();
	page._pOfferZeroHpIntervention = jest.fn();
	page._pOfferMaterialDamageReactions = jest.fn();
	page.pAnimateD20 = jest.fn(async () => {});
	return {page, state};
}

const settle = () => new Promise(resolve => setImmediate(resolve));
const button = text => elements.find(el => el._handlers.click && el.outerHTML.includes(`>${text}</button>`));
const click = el => el._handlers.click();

async function rollModal (page) {
	const flow = page._promptConcentrationCheck(12);
	await settle();
	await click(button("Roll Check"));
	await click(button("Close"));
	await flow;
}

describe("Concentration actual picker, modal, dice and history", () => {
	it.each([
		["2014", 2, false, "normal", 14],
		["2014", 3, false, "disadvantage", 4],
		["2014", 3, true, "normal", 14],
		["2024", 2, false, "normal", 10],
		["thelemar", 2, false, "normal", 12],
	])("%s level %i concentration (War Caster %s) grades the kept die once", async (rules, level, warCaster, mode, total) => {
		const {page, state} = makePage({warCaster});
		state.setExhaustionRules(rules);
		state.setExhaustion(level);
		state.setD20RollSequence([12, 2]);
		const dice = jest.spyOn(state, "rollD20");
		await rollModal(page);
		expect(dice).toHaveBeenCalledTimes(mode === "normal" ? 1 : 2);
		expect(page.pAnimateD20.mock.lastCall[0]).toMatchObject({mode, roll: mode === "normal" ? 12 : 2});
		expect(page._rollHistory.addRoll.mock.lastCall[0].total).toBe(total);
		expect(state.isConcentrating()).toBe(total >= 10);
	});

	it("concentration-specific removal suppresses 2014 exhaustion on the shared check", async () => {
		const {page, state} = makePage({warCaster: true});
		state.setExhaustionRules("2014");
		state.setExhaustion(3);
		state.addNamedModifier({name: "Ward", type: "concentration", removeDisadvantage: true});
		const info = await page.pGetConcentrationCheck(12);
		expect(info).toMatchObject({advantage: true, disadvantage: false});
	});

	it("uses actual War Caster producer attribution and two real d20 draws in the normal modal/history", async () => {
		const {page, state} = makePage({warCaster: true});
		const dice = jest.spyOn(state, "rollD20").mockReturnValueOnce(4).mockReturnValueOnce(17);
		const picker = jest.spyOn(page, "_pPickConditionalModifiers");
		await rollModal(page);
		expect(picker).not.toHaveBeenCalled();
		expect(modals[0].root.innerHTML).toContain("War Caster");
		expect(modals[0].root.innerHTML).toContain("advantage");
		expect(dice).toHaveBeenCalledTimes(2);
		expect(page.pAnimateD20).toHaveBeenCalledWith(expect.objectContaining({roll1: 4, roll2: 17, roll: 17, mode: "advantage"}));
		expect(page._rollHistory.addRoll).toHaveBeenCalledWith(expect.objectContaining({total: 19, breakdown: expect.stringContaining("2d20kh"), resultNote: expect.stringContaining("War Caster")}));
		expect(state.isConcentrating()).toBe(true);
	});

	it("offers the actual text-produced context and propagates selected IDs to actual dice/history", async () => {
		const {page, state} = makePage({conditional: true});
		const dice = jest.spyOn(state, "rollD20").mockReturnValueOnce(3).mockReturnValueOnce(16);
		const flow = page._promptConcentrationCheck(12);
		await settle();
		const picker = modals[0].root;
		expect(picker.innerHTML).toContain("<strong>Path of Lean Winters</strong>");
		expect(picker.innerHTML).toContain("Applies against cold weather.");
		picker.querySelectorAll(".charsheet__cond-pick-cb")[0].checked = true;
		picker.querySelector(`[data-act="confirm"]`)._handlers.click();
		await settle();
		await click(button("Roll Check"));
		await click(button("Close"));
		await flow;
		expect(dice).toHaveBeenCalledTimes(2);
		expect(modals[1].root.innerHTML).toContain("Path of Lean Winters");
		expect(page._rollHistory.addRoll).toHaveBeenCalledWith(expect.objectContaining({total: 18, breakdown: expect.stringContaining("2d20kh"), resultNote: expect.stringContaining("Path of Lean Winters")}));
	});

	it.each(["skip", "confirm"])("rolls without an unselected contextual effect using picker %s", async action => {
		const {page, state} = makePage({conditional: true});
		const dice = jest.spyOn(state, "rollD20").mockReturnValue(13);
		const pending = page.pGetConcentrationCheck(12);
		await settle();
		modals[0].root.querySelector(`[data-act="${action}"]`)._handlers.click();
		const check = await pending;
		expect(check.advantage).toBe(false);
		page.rollD20({stateAdvantage: check.advantage, stateDisadvantage: check.disadvantage});
		expect(dice).toHaveBeenCalledTimes(1);
	});

	it.each(["cancel", "close"])("cancels the roll without fallback, dice/history or concentration mutation via %s", async action => {
		const {page, state} = makePage({conditional: true});
		const dice = jest.spyOn(state, "rollD20");
		const flow = page._promptConcentrationCheck(12);
		await settle();
		if (action === "close") modals[0].close();
		else modals[0].root.querySelector(`[data-act="cancel"]`)._handlers.click();
		await flow;
		expect(modals).toHaveLength(1);
		expect(dice).not.toHaveBeenCalled();
		expect(page._rollHistory.addRoll).not.toHaveBeenCalled();
		expect(state.isConcentrating()).toBe(true);
	});

	it("skipConditionalPrompt selects none and does not open a picker", async () => {
		const {page, state} = makePage({conditional: true});
		state._data.settings.skipConditionalPrompt = true;
		const check = await page.pGetConcentrationCheck(12);
		expect(check.advantage).toBe(false);
		expect(modals).toHaveLength(0);
	});

	it("cancels actual War Caster with real TGTT Poisoned into a single d20", async () => {
		const {page, state} = makePage({warCaster: true});
		state.addCondition({name: "Poisoned", source: "TGTT"});
		const dice = jest.spyOn(state, "rollD20").mockReturnValue(12);
		await rollModal(page);
		expect(dice).toHaveBeenCalledTimes(1);
		expect(modals[0].root.innerHTML).toContain("cancel");
		expect(page._rollHistory.addRoll).toHaveBeenCalledWith(expect.objectContaining({total: 14, breakdown: expect.stringContaining("1d20"), resultNote: expect.stringMatching(/War Caster.*Poisoned/i)}));
	});

	it("retains DC editing, state and distinct named dice, exhaustion and failed-save break", async () => {
		const {page, state} = makePage();
		jest.spyOn(state, "rollD20").mockReturnValue(6);
		state.setExhaustion(1);
		state.activateState("custom", {name: "Bless", customEffects: [{type: "rollBonus", target: "save", dice: "1d4"}]});
		state.addNamedModifier({name: "Extra focus", type: "concentration", bonusDie: "1d4", value: 0, enabled: true});
		jest.spyOn(Renderer.dice, "parseRandomise2").mockReturnValue(3);
		const flow = page._promptConcentrationCheck(12);
		await settle();
		elements.find(el => el.outerHTML.startsWith("<input type=\"number\"")).value = "20";
		await click(button("Roll Check"));
		await click(button("Close"));
		await flow;
		expect(page._rollHistory.addRoll).toHaveBeenCalledWith(expect.objectContaining({total: 13, breakdown: expect.stringContaining("vs DC 20")}));
		expect(state.isConcentrating()).toBe(false);
	});

	it.each(["Skip (Keep)", "Break Concentration"])("preserves the modal's %s action without rolling", async text => {
		const {page, state} = makePage();
		const dice = jest.spyOn(state, "rollD20");
		const flow = page._promptConcentrationCheck(12);
		await settle();
		await click(button(text));
		await flow;
		expect(dice).not.toHaveBeenCalled();
		expect(page._rollHistory.addRoll).not.toHaveBeenCalled();
		expect(state.isConcentrating()).toBe(text === "Skip (Keep)");
	});

	it("defers a power's failed-save break until close so Strain to Maintain remains available", async () => {
		const {page, state} = makePage();
		state.addClass({name: "Talent", source: "TalPsi", level: 5});
		state.breakConcentration();
		state.addConcentration({id: "power:Apparition|TalPsi", kind: "power", name: "Apparition", order: 2});
		jest.spyOn(state, "rollD20").mockReturnValue(2);
		const flow = page._promptConcentrationCheck(12);
		await settle();
		await click(button("Roll Check"));
		expect(state.isConcentrating()).toBe(true);
		expect(elements.some(el => el.innerHTML.includes("Strain to Maintain:"))).toBe(true);
		await click(button("Close"));
		await flow;
		expect(state.isConcentrating()).toBe(false);
	});
});

describe("Damage check ownership and roll commitment", () => {
	it.each(["PHB", "XPHB"])("still suggests an editable DC 35 for 70 damage on a %s spell", async source => {
		const {page, state} = makePage();
		state.setHp(100, 100);
		state.setConcentration({name: "Shield of Faith", source});
		const flow = page._pApplyDamage(70);
		await settle();
		expect(elements.find(el => el.outerHTML.startsWith("<input type=\"number\"")).value).toBe("35");
		modals[0].close();
		await flow;
		expect(state.getCurrentHp()).toBe(30);
		expect(state.isConcentrating()).toBe(true);
	});

	it.each([["pass", 8, true], ["fail", 7, false]])("closing during animation still commits one %s on the hit character", async (_label, die, retained) => {
		const {page, state} = makePage();
		const animation = Promise.withResolvers();
		page.pAnimateD20.mockReturnValue(animation.promise);
		state.setD20RollSequence([die]);
		const breaks = jest.spyOn(state, "breakConcentration");
		const flow = page._pApplyDamage(7);
		await settle();
		const roll = click(button("Roll Check"));
		modals[0].close();
		await flow;
		expect(state.getCurrentHp()).toBe(33);
		expect(state.isConcentrating()).toBe(retained);
		expect(page._rollHistory.addRoll.mock.calls.map(([r]) => [r.title, r.total])).toEqual([["Damage", 7], ["Concentration Check", die + 2]]);
		state.setConcentration("Haste", 3);
		const replacement = state.getConcentration();
		const writes = page._saveCurrentCharacter.mock.calls.length;
		animation.resolve();
		await roll;
		expect(state.getConcentration()).toBe(replacement);
		expect(breaks).toHaveBeenCalledTimes(retained ? 0 : 1);
		expect(page._saveCurrentCharacter).toHaveBeenCalledTimes(writes);
		expect(page._rollHistory.addRoll).toHaveBeenCalledTimes(2);
	});

	it.each(["switch", "switch back", "reload", "recast"])("a failed roll cannot end a replacement during animation: %s", async change => {
		const {page, state} = makePage();
		const animation = Promise.withResolvers();
		page.pAnimateD20.mockReturnValue(animation.promise);
		state.setD20RollSequence([3]);
		const flow = page._pApplyDamage(7);
		await settle();
		const roll = click(button("Roll Check"));
		if (change === "switch") {
			page._currentCharacterId = "other";
			page._state = new State();
		} else if (change === "switch back") page._characterLoadGeneration = 2;
		else if (change === "reload") state.loadFromJson(state.toJson());
		page._state.setConcentration("Haste", 3);
		const replacement = page._state.getConcentration();
		const writes = page._saveCurrentCharacter.mock.calls.length;
		animation.resolve();
		await roll;
		modals[0].close();
		await flow;
		expect(page._state.getConcentration()).toBe(replacement);
		expect(page._saveCurrentCharacter).toHaveBeenCalledTimes(writes);
		expect(page._renderCharacter).not.toHaveBeenCalled();
	});

	it.each([["Roll Check", "recast"], ["Break Concentration", "recast"], ["Roll Check", "switch back"], ["Break Concentration", "reload"]])("a stale %s is inert after %s", async (action, change) => {
		const {page, state} = makePage();
		const dice = jest.spyOn(state, "rollD20");
		const flow = page._promptConcentrationCheck(7);
		await settle();
		if (change === "switch back") {
			page._beginCharacterNavigation();
			page._beginCharacterNavigation();
		} else if (change === "reload") state.loadFromJson(state.toJson());
		else state.setConcentration("Haste", 3);
		const replacement = state.getConcentration();
		await click(button(action));
		modals[0].close();
		await flow;
		expect(state.getConcentration()).toBe(replacement);
		expect(dice).not.toHaveBeenCalled();
		expect(page._rollHistory.addRoll).not.toHaveBeenCalled();
		expect(page._saveCurrentCharacter).not.toHaveBeenCalled();
	});

	it("a conditional decision cannot open a check for a recast", async () => {
		const {page, state} = makePage({conditional: true});
		const flow = page._pApplyDamage(7);
		await settle();
		state.setConcentration("Haste", 3);
		modals[0].root.querySelector(`[data-act="confirm"]`)._handlers.click();
		await settle();
		expect(modals).toHaveLength(1);
		await flow;
		expect(page._rollHistory.addRoll).toHaveBeenCalledTimes(1);
	});

	it("repeated inputs and detached buttons cannot double-hit, repeat the die or override a pass", async () => {
		const {page, state} = makePage();
		state.setD20RollSequence([8, 3]);
		const dice = jest.spyOn(state, "rollD20");
		page._damageIntakeAmount = 7;
		const hits = [page._onDamageIntakeApply(), page._onDamageIntakeApply()];
		await settle();
		expect(state.getCurrentHp()).toBe(33);
		expect(modals).toHaveLength(1);
		const first = click(button("Roll Check"));
		await click(button("Roll Check"));
		await first;
		await click(button("Break Concentration"));
		modals[0].close();
		await Promise.all(hits);
		expect(dice).toHaveBeenCalledTimes(1);
		expect(state.isConcentrating()).toBe(true);
		expect(page._rollHistory.addRoll).toHaveBeenCalledTimes(2);
	});

	it("two independent hits get their own DCs; a late first prompt cannot undo the second", async () => {
		const {page, state} = makePage();
		state.setHp(70, 70, 10);
		state.setD20RollSequence([11, 9]);
		const first = page._pApplyDamage(27);
		await settle();
		const oldBreak = button("Break Concentration");
		await click(button("Roll Check"));
		const next = page._pApplyDamage(22);
		await settle();
		const rolls = elements.filter(el => el._handlers.click && el.outerHTML.includes(">Roll Check</button>"));
		await click(rolls[1]);
		modals[1].close();
		await next;
		await click(oldBreak);
		modals[0].close();
		await first;
		expect(page._rollHistory.addRoll.mock.calls.map(([r]) => r.breakdown)).toEqual([
			"Took 27 damage", "1d20 (11) + 2 = 13 vs DC 13", "Took 22 damage", "1d20 (9) + 2 = 11 vs DC 11",
		]);
		expect(state.isConcentrating()).toBe(true);
		expect(page._onUndoLastHpChange()).toBe(true);
		expect(state.getHp()).toMatchObject({current: 53, temp: 0});
	});

	it("a failed roll drops a legacy linked condition once but preserves unrelated effects and HP-only undo", async () => {
		const {page, state} = makePage();
		const owner = {id: "temporary", kind: "feature", name: "Temporary ward"};
		state.addCondition("Invisible");
		state.addCondition({name: "Invisible", source: "PHB"});
		// Old spell rows named their grants but recorded no ownership receipts.
		const json = state.toJson();
		json.activeStates.push({id: "legacy", stateTypeId: "custom", active: true, name: "Haste", sourceFeatureId: "spell-haste", isSpellEffect: true, concentration: true, grantsConditions: ["Invisible"]});
		state.loadFromJson(json);
		state.setHp(40, 40, 10, {tempHpOwner: owner});
		state.setD20RollSequence([2]);
		const remove = jest.spyOn(state, "removeCondition");
		const flow = page._pApplyDamage(27);
		await settle();
		await click(button("Roll Check"));
		await click(button("Close"));
		await flow;
		expect(state.getHp()).toMatchObject({current: 23, temp: 0});
		expect(state.hasConditionExact("Invisible", "XPHB")).toBe(false);
		expect(state.hasConditionExact("Invisible", "PHB")).toBe(true);
		expect(remove.mock.calls.filter(([name]) => name === "Invisible")).toHaveLength(1);
		expect(page._onUndoLastHpChange()).toBe(true);
		expect(state.getHp()).toMatchObject({current: 40, temp: 10});
		expect(state.isTempHpOwnedBy(owner)).toBe(true);
		expect(state.isConcentrating()).toBe(false);
		expect(state.hasConditionExact("Invisible", "XPHB")).toBe(false);
		expect(page._renderCharacter).not.toHaveBeenCalled();
	});

	it("a failed roll and HP Undo both preserve manual Invisible under a new grant", async () => {
		const {page, state} = makePage();
		state.addCondition("Invisible");
		state.setConcentration("Greater Invisibility", 4);
		state.addActiveState("custom", {
			name: "Greater Invisibility", sourceFeatureId: "spell_1", isSpellEffect: true, concentration: true, grantsConditions: ["Invisible"],
		});
		state.setD20RollSequence([2]);
		const flow = page._pApplyDamage(7);
		await settle();
		await click(button("Roll Check"));
		await click(button("Close"));
		await flow;
		expect(state.isConcentrating()).toBe(false);
		expect(state.getAdvantageState("attack").sources).toEqual(["Invisible"]);
		expect(page._onUndoLastHpChange()).toBe(true);
		expect(state.getCurrentHp()).toBe(40);
		expect(state.isConcentrating()).toBe(false);
		expect(state.getAdvantageState("attack").sources).toEqual(["Invisible"]);
	});

	it("a detached End Spell cannot remove or save a recast's condition", async () => {
		const {page, state} = makePage();
		const grant = () => state.addActiveState("custom", {
			name: "Greater Invisibility", sourceFeatureId: "spell_1", isSpellEffect: true, concentration: true, grantsConditions: ["Invisible"],
		});
		state.setConcentration("Greater Invisibility", 4);
		const row = page._renderActiveStateRow(state.getActiveState(grant()), null, true);
		state.setConcentration("Greater Invisibility", 4);
		grant();
		await click(row.querySelector(".charsheet__end-state-btn"));
		expect(state.getAdvantageState("attack").sources).toEqual(["Invisible"]);
		expect(page._saveCurrentCharacter).not.toHaveBeenCalled();
	});

	it("a failed Lingering Spell lasts one round, then expires without ending the recast", async () => {
		const {page, state} = makePage();
		state.startCombat();
		state.setConcentration({name: "Fly", level: 3, appliedMetamagic: {key: "lingering"}});
		const old = state.addActiveState("custom", {name: "Fly", sourceFeatureId: "old", isSpellEffect: true, concentration: true, duration: "10 minutes"});
		state.setD20RollSequence([2]);
		await rollModal(page);
		expect(state.isConcentrating()).toBe(false);
		expect(state.getActiveStates().find(s => s.id === old)).toMatchObject({active: true, concentration: false, roundsRemaining: 1});
		state.setConcentration("Fly", 3);
		const recast = state.getConcentration();
		const fresh = state.addActiveState("custom", {name: "Fly", sourceFeatureId: "new", isSpellEffect: true, concentration: true, duration: "10 minutes"});
		expect(state.advanceRound()).toContain("Fly");
		expect(state.getActiveStates().find(s => s.id === old).active).toBe(false);
		expect(state.getActiveStates().find(s => s.id === fresh).active).toBe(true);
		expect(state.getConcentration()).toBe(recast);
	});

	it("payment holds the exact list of powers once, even when the button is clicked twice", async () => {
		const {page, state} = makePage();
		state.addClass({name: "Talent", source: "TalPsi", level: 5});
		state.addConcentration({id: "power:first", kind: "power", name: "First", order: 1});
		state.addConcentration({id: "power:second", kind: "power", name: "Second", order: 2});
		state.setD20RollSequence([2]);
		page._pPickStrainTrack = jest.fn(async () => "mind");
		const flow = page._promptConcentrationCheck(7);
		await settle();
		await click(button("Roll Check"));
		const pay = elements.find(el => el.innerHTML.includes("Strain to Maintain:")).querySelector("#charsheet-strain-maintain");
		await Promise.all([click(pay), click(pay)]);
		modals[0].close();
		await flow;
		expect(page._pPickStrainTrack).toHaveBeenCalledTimes(1);
		expect(state.getTotalStrain()).toBe(3);
		expect(state.getPowerConcentrations().map(p => p.name)).toEqual(["First", "Second"]);
		expect(page._renderCharacter).not.toHaveBeenCalled();
	});

	it("the Combat quick save cannot break a new spell during dice animation", async () => {
		const {page, state} = makePage();
		state.setD20RollSequence([2]);
		const combat = Object.assign(Object.create(Combat.prototype), {_page: page, _state: state, _updateQuickButtonStates: jest.fn(), renderCombatStates: jest.fn()});
		jest.spyOn(InputUiUtil, "pGetUserString").mockResolvedValue("7");
		jest.spyOn(console, "warn").mockImplementation(() => {});
		combat._initQuickStateButtons();
		const animation = Promise.withResolvers();
		page.pAnimateD20.mockReturnValue(animation.promise);
		const flow = nodes.get("charsheet-combat-conc-save").onclick();
		await settle();
		expect(page.pAnimateD20).toHaveBeenCalledTimes(1);
		state.setConcentration("Haste", 3);
		const replacement = state.getConcentration();
		animation.resolve();
		await flow;
		expect(state.getConcentration()).toBe(replacement);
		expect(page._renderCharacter).not.toHaveBeenCalled();
	});

	it("a late Strain track choice cannot charge replacement powers", async () => {
		const {page, state} = makePage();
		state.addClass({name: "Talent", source: "TalPsi", level: 5});
		const power = {id: "power:Apparition|TalPsi", kind: "power", name: "Apparition", order: 2};
		state.addConcentration(power);
		state.setD20RollSequence([2]);
		const track = Promise.withResolvers();
		page._pPickStrainTrack = jest.fn(() => track.promise);
		const flow = page._promptConcentrationCheck(7);
		await settle();
		await click(button("Roll Check"));
		const result = elements.find(el => el.innerHTML.includes("Strain to Maintain:"));
		const payment = click(result.querySelector("#charsheet-strain-maintain"));
		modals[0].close();
		await flow;
		expect(state.isConcentrating()).toBe(false);
		state.addConcentration(power);
		track.resolve("mind");
		await payment;
		expect(state.getTotalStrain()).toBe(0);
		expect(state.isConcentrating()).toBe(true);
	});
});

describe("Play Mode and Combat concentration consumers", () => {
	function playMode (page, state) {
		const pm = Object.create(PlayMode.prototype);
		pm._state = state;
		pm._page = page;
		pm._logActivity = jest.fn();
		pm._renderStatusBar = jest.fn();
		pm._setIconLabel = (el, _icon, label) => { el.textContent = label; };
		pm._ce = (tag, clazz, parent) => { const el = element({tag, clazz}); parent?.append(el); return el; };
		return pm;
	}

	it("normal Play Mode damage reaches the actual Page concentration modal", async () => {
		const {page, state} = makePage({warCaster: true});
		const pm = playMode(page, state);
		jest.spyOn(state, "rollD20").mockReturnValueOnce(2).mockReturnValueOnce(15);
		const fallback = jest.spyOn(pm, "_doConcentrationCheck");
		const pending = pm._applyHpChange("damage", 12);
		await settle();
		expect(modals[0].title).toBe("Concentration Check");
		await click(button("Roll Check"));
		await click(button("Close"));
		await pending;
		expect(fallback).not.toHaveBeenCalled();
		expect(state.getCurrentHp()).toBe(28);
		expect(page._rollHistory.addRoll).toHaveBeenCalledWith(expect.objectContaining({total: 17, resultNote: expect.stringContaining("War Caster")}));
	});

	it("fallback Play Mode uses only actor-local canonical state when the helper is absent", async () => {
		const {page, state} = makePage({warCaster: true});
		page.pGetConcentrationCheck = undefined;
		const pm = playMode(page, state);
		const dice = jest.spyOn(state, "rollD20").mockReturnValueOnce(2).mockReturnValueOnce(16);
		await pm._doConcentrationCheck(12);
		expect(dice).toHaveBeenCalledTimes(2);
		expect(pm._logActivity).toHaveBeenCalledWith("concentration", expect.stringContaining("War Caster"));
		expect(page._rollHistory.addRoll).toHaveBeenCalledWith(expect.objectContaining({total: 18}));
	});

	it("never falls back from an existing helper's cancellation", async () => {
		const {page, state} = makePage();
		page.pGetConcentrationCheck = jest.fn(async () => null);
		const canonical = jest.spyOn(state, "makeConcentrationCheck");
		const dice = jest.spyOn(state, "rollD20");
		await playMode(page, state)._doConcentrationCheck(12);
		expect(canonical).not.toHaveBeenCalled();
		expect(dice).not.toHaveBeenCalled();
		expect(state.isConcentrating()).toBe(true);
	});

	it("Focused Spell fallback reroll retains the canonical mode and source", async () => {
		const {page, state} = makePage({warCaster: true});
		state.setConcentration({name: "Haste", level: 3, appliedMetamagic: {key: "focused", name: "Focused Spell", cost: 1}});
		const pm = playMode(page, state);
		const dice = jest.spyOn(state, "rollD20").mockReturnValueOnce(2).mockReturnValueOnce(3).mockReturnValueOnce(12).mockReturnValueOnce(17);
		await pm._doConcentrationCheck(12);
		await elements.find(el => el.textContent === " Reroll")._handlers.click();
		expect(state.isConcentrating()).toBe(true);
		expect(state.canUseFocusedConcentrationReroll()).toBe(false);
		expect(dice).toHaveBeenCalledTimes(3);
		expect(page._rollHistory.addRoll).toHaveBeenLastCalledWith(expect.objectContaining({total: 14, resultNote: expect.stringContaining("War Caster")}));
	});

	it("Focused Spell retains the other die and the buff die under 2014 exhaustion", async () => {
		const {page, state} = makePage();
		state.setExhaustionRules("2014");
		state.setExhaustion(3);
		state.setConcentration({name: "Haste", level: 3, appliedMetamagic: {key: "focused", name: "Focused Spell", cost: 3}});
		state.addNamedModifier({name: "Focus", type: "concentration", bonusDie: "1d4"});
		const bonus = jest.spyOn(Renderer.dice, "parseRandomise2").mockReturnValue(1);
		const dice = jest.spyOn(state, "rollD20").mockReturnValueOnce(2).mockReturnValueOnce(5).mockReturnValueOnce(15).mockReturnValueOnce(17);
		await playMode(page, state)._doConcentrationCheck(12);
		await elements.find(el => el.textContent === " Reroll")._handlers.click();
		expect(state.isConcentrating()).toBe(false);
		expect(page._rollHistory.addRoll.mock.lastCall[0]).toMatchObject({total: 8, breakdown: expect.stringContaining("2d20kl (15, 5)")});
		expect(dice).toHaveBeenCalledTimes(3);
		expect(bonus).toHaveBeenCalledTimes(1);
	});

	it.each([false, true])("quick-save records cancel-aware dice and sources (poisoned=%s)", async poisoned => {
		const {page, state} = makePage({warCaster: true});
		if (poisoned) state.addCondition({name: "Poisoned", source: "TGTT"});
		const dice = jest.spyOn(state, "rollD20").mockReturnValueOnce(12).mockReturnValueOnce(17);
		const combat = Object.create(Combat.prototype);
		combat._state = state;
		combat._page = page;
		combat._updateQuickButtonStates = jest.fn();
		jest.spyOn(InputUiUtil, "pGetUserString").mockResolvedValue("12");
		jest.spyOn(console, "warn").mockImplementation(() => {});
		combat._initQuickStateButtons();
		await nodes.get("charsheet-combat-conc-save").onclick();
		expect(dice).toHaveBeenCalledTimes(poisoned ? 1 : 2);
		expect(page._rollHistory.addRoll).toHaveBeenCalledWith(expect.objectContaining({total: poisoned ? 14 : 19, resultNote: expect.stringContaining("War Caster")}));
	});

	it("quick-save Focused Spell rerolls the smaller die under disadvantage, not the discarded larger die", async () => {
		const {page, state} = makePage();
		state.setConcentration({name: "Haste", level: 3, appliedMetamagic: {key: "focused", name: "Focused Spell", cost: 1}});
		state.addCondition({name: "Poisoned", source: "TGTT"});
		jest.spyOn(state, "rollD20").mockReturnValueOnce(5).mockReturnValueOnce(15);
		jest.spyOn(page, "rollDice").mockReturnValueOnce(18);
		const combat = Object.create(Combat.prototype);
		combat._state = state;
		combat._page = page;
		combat._updateQuickButtonStates = jest.fn();
		jest.spyOn(InputUiUtil, "pGetUserString").mockResolvedValue("30");
		jest.spyOn(console, "warn").mockImplementation(() => {});
		combat._initQuickStateButtons();
		await nodes.get("charsheet-combat-conc-save").onclick();
		expect(page.pAnimateD20).toHaveBeenCalledWith(expect.objectContaining({roll1: 18, roll2: 15, roll: 15, mode: "disadvantage"}));
		expect(page._rollHistory.addRoll).toHaveBeenCalledWith(expect.objectContaining({total: 17}));
		expect(state.isConcentrating()).toBe(true);
		expect(state.canUseFocusedConcentrationReroll()).toBe(false);
	});
});
