import fs from "node:fs";
import {jest} from "@jest/globals";
import "./setup.js";
import "../../../js/charactersheet/charactersheet-class-utils.js";
import "../../../js/charactersheet/charactersheet-state.js";
import "../../../js/charactersheet/charactersheet-combat.js";
import {CharacterSheetModal} from "../../../js/charactersheet/charactersheet-modal.js";

const ROOT = new URL("../../../", import.meta.url);
const HTML = fs.readFileSync(new URL("charactersheet.html", ROOT), "utf8");
const JS = fs.readFileSync(new URL("js/charactersheet/charactersheet.js", ROOT), "utf8");
const MOBILE_JS = fs.readFileSync(new URL("js/charactersheet/charactersheet-mobile.js", ROOT), "utf8");
const CSS = fs.readFileSync(new URL("css/charactersheet.css", ROOT), "utf8");
const ARTIFICER_DATA = JSON.parse(fs.readFileSync(new URL("data/class/class-artificer.json", ROOT), "utf8"));
const DISPLACEMENT_CLOAK = JSON.parse(fs.readFileSync(new URL("data/items.json", ROOT), "utf8"))
	.item.find(item => item.name === "Cloak of Displacement" && item.source === "DMG");
const FULL_EFA_ARTIFICER = {
	...ARTIFICER_DATA.class.find(cls => cls.name === "Artificer" && cls.source === "EFA"),
	subclasses: ARTIFICER_DATA.subclass.filter(sc => sc.className === "Artificer" && sc.classSource === "EFA"),
};

const CharacterSheetState = globalThis.CharacterSheetState;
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

afterEach(() => jest.restoreAllMocks());

afterAll(() => {
	globalThis.window = savedWindow;
	globalThis.document = savedDocument;
});

function makePage (state = new CharacterSheetState()) {
	const page = Object.create(CharacterSheetPage.prototype);
	page._state = state;
	page._currentCharacterId = "character-a";
	page._lastDamageType = null;
	page._damageIntakeAmount = 0;
	page._damageIntakePreviewIntent = "damage";
	page._lastHpChange = null;
	page._lastHpOutcome = null;
	page._saveCurrentCharacter = jest.fn();
	page._renderHp = jest.fn();
	page._renderConditions = jest.fn();
	page._renderActiveStates = jest.fn();
	page._updateAllCalculations = jest.fn();
	page._renderCharacter = jest.fn();
	page._showDiceResult = jest.fn();
	page._flashHpBar = jest.fn();
	page._pOfferZeroHpIntervention = jest.fn();
	page._pOfferMaterialDamageReactions = jest.fn();
	page._promptConcentrationCheck = jest.fn();
	page._syncDamageIntakeControls = jest.fn();
	return page;
}

function makeCartographer () {
	const state = new CharacterSheetState();
	state.setClassCatalog([FULL_EFA_ARTIFICER]);
	state.addClass({
		name: "Artificer",
		source: "EFA",
		level: 5,
		subclass: {name: "Cartographer", shortName: "Cartographer", source: "EFA"},
	});
	state.setAbilityBase("int", 16);
	state.setHp(30, 30, 0);
	return state;
}

describe("Fixed species damage defenses in a loaded sheet", () => {
	function loadSpecies () {
		const state = new CharacterSheetState();
		state.loadFromJson({
			race: {name: "Test Species", source: "TEST", resist: ["poison", "necrotic"], vulnerable: ["radiant"]},
			subrace: {name: "Test Lineage", source: "TEST", immune: ["cold"]},
			resistances: ["poison"],
			vulnerabilities: [],
		});
		return state;
	}

	it("renders Radiant on the Combat and Overview cards and intake strip", () => {
		const state = loadSpecies();
		const page = makePage(state);
		const combat = Object.create(globalThis.CharacterSheetCombat.prototype);
		combat._state = state;
		const elements = new Map([
			"charsheet-vulnerabilities",
			"charsheet-overview-defenses-section",
			"charsheet-overview-vulnerabilities-row",
			"charsheet-overview-vulnerabilities",
		].map(id => [id, globalThis.e_({})]));
		jest.spyOn(document, "getElementById").mockImplementation(id => elements.get(id) || null);

		combat.renderCombatDefenses();
		page._renderOverviewDefenses();

		expect(elements.get("charsheet-vulnerabilities").innerHTML).toMatch(/badge-danger[^>]*title="Test Species">Radiant</);
		expect(elements.get("charsheet-overview-vulnerabilities-row").style.display).toBe("");
		expect(elements.get("charsheet-overview-vulnerabilities").children.map(el => el.textContent)).toEqual(["Radiant"]);
		expect(page._getDamageIntakeDefensesHtml()).toMatch(/dmg-def-chip--vuln[^>]*>.* Radiant<\/span>/);
	});

	it("previews and doubles typed damage once, and supports fixed resistance and immunity", () => {
		const state = loadSpecies();
		state.setHp(40, 40, 0);

		expect(state.applyDamageDefenses(10, "radiant")).toMatchObject({damage: 20, applied: "vulnerability"});
		expect(state.getCurrentHp()).toBe(40);
		expect(state.takeDamage(10, {damageType: "radiant"})).toBe(true);
		expect(state.getCurrentHp()).toBe(20);
		expect(state.applyDamageDefenses(11, "necrotic")).toMatchObject({damage: 5, applied: "resistance"});
		expect(state.applyDamageDefenses(10, "cold")).toMatchObject({damage: 0, applied: "immunity"});
	});

	it("keeps distinct owners without promoting choice or conditional entries or caching derived grants", () => {
		const state = loadSpecies();
		state.addManualDefense("vulnerabilities", "radiant");
		state.setItemDefenses({resist: [{type: "poison", source: "Test Item"}]});

		expect(state.getDefenseBreakdown({includeActiveStates: false})).toEqual({
			resistances: expect.arrayContaining([
				{type: "poison", source: "Test Species", ownership: "automatic", removable: false},
				{type: "necrotic", source: "Test Species", ownership: "automatic", removable: false},
				{type: "poison", source: "Test Item", ownership: "automatic", removable: false},
			]),
			immunities: [{type: "cold", source: "Test Lineage", ownership: "automatic", removable: false}],
			vulnerabilities: [
				{type: "radiant", source: "Manual", ownership: "manual", removable: true},
				{type: "radiant", source: "Test Species", ownership: "automatic", removable: false},
			],
		});
		expect(state.getDefenseBreakdown().resistances).toHaveLength(3);
		expect(state.getResistances()).toEqual(expect.arrayContaining(["poison", "necrotic"]));
		expect(state.getResistances()).toHaveLength(2);
		state.removeManualDefense("vulnerabilities", "radiant");
		expect(state.getVulnerabilities()).toEqual(["radiant"]);

		state.setRace({
			name: "Other Species",
			source: "TEST",
			resist: [{choose: {from: ["fire"], count: 1}}],
			vulnerable: [{vulnerable: ["radiant"], note: "while in sunlight"}],
		});
		expect(state.getResistances()).toEqual(["poison"]);
		expect(state.getImmunities()).toEqual([]);
		expect(state.getVulnerabilities()).toEqual([]);
	});
});

describe("Canonical damage/heal intake structure", () => {
	it("removes the legacy buttons and keeps exactly one shared host per desktop tab", () => {
		expect(HTML).not.toMatch(/id="charsheet-btn-(?:heal|damage)"/);
		expect(HTML.match(/data-charsheet-hp-intake-host=/g)).toHaveLength(2);
		expect(HTML).toContain("data-charsheet-hp-intake-host=\"overview\"");
		expect(HTML).toContain("data-charsheet-hp-intake-host=\"combat\"");
		expect(JS).not.toMatch(/\n\t(?:async )?_onHeal \(/);
		expect(JS).not.toMatch(/\n\t(?:async )?_onDamage \(/);
	});

	it("generates Amount, Type, Damage, Heal in that order without saturated action classes", () => {
		const page = makePage();
		const markup = page._getDamageIntakeMarkup("overview");
		const positions = ["amount", "type-trigger", "damage", "heal"]
			.map(role => markup.indexOf(`data-charsheet-dmg-role="${role}"`));
		expect(positions).toEqual([...positions].sort((a, b) => a - b));
		expect(markup).not.toMatch(/ve-btn-(?:danger|success)/);
	});

	it("gates the quiet advanced affordance on nonmagical damage reduction", () => {
		const page = makePage();
		page._state.hasNonmagicalDamageReduction = () => false;
		expect(page._getDamageIntakeMarkup("overview")).not.toContain("data-charsheet-dmg-role=\"advanced\"");
		page._state.hasNonmagicalDamageReduction = () => true;
		expect(page._getDamageIntakeMarkup("overview")).toContain("data-charsheet-dmg-role=\"advanced\"");
	});

	it("keeps the type menu hidden and uses token-based neutral/tinted actions", () => {
		expect(CSS).toMatch(/\.charsheet__dmg-type-menu\[hidden\]\s*\{\s*display:\s*none;/);
		expect(CSS).toMatch(/\.charsheet__dmg-apply--damage[\s\S]*var\(--cs-primary-light\)/);
		expect(CSS).toMatch(/\.charsheet__dmg-apply--heal[\s\S]*var\(--cs-bg-elevated\)/);
		expect(CSS).toMatch(/@media \(max-width: 390px\)/);
	});

	it("routes mobile HP to the Combat intake instead of a separate tray", () => {
		expect(MOBILE_JS).not.toContain("status-tray");
		expect(MOBILE_JS).toContain("#charsheet-tabs a[href=\\\"#charsheet-tab-combat\\\"]");
		expect(MOBILE_JS).toContain("[data-charsheet-hp-intake-host=\\\"combat\\\"]");
	});
});

describe("HP outcome sentence formatter", () => {
	const outcome = ({intent = "damage", amount, current, temp = 0, max = 39, preview, after}) => {
		const page = makePage();
		return page._getHpOutcomePreview({
			intent,
			amount,
			hp: {current, temp, max},
			preview,
			after,
		}).text;
	};

	it.each([
		["normal damage", {amount: 12, current: 39, preview: {damage: 12}}, "39 → 27 HP"],
		["resistance", {amount: 12, current: 39, preview: {damage: 6, applied: "resistance"}}, "39 → 33 HP · resistance applied"],
		["immunity", {amount: 12, current: 39, preview: {damage: 0, applied: "immunity"}}, "39 → 39 HP · immune"],
		["vulnerability", {amount: 12, current: 39, preview: {damage: 24, applied: "vulnerability"}}, "39 → 15 HP · vulnerable (doubled)"],
		["flat reduction", {amount: 12, current: 39, preview: {damage: 8, reduction: 4}}, "39 → 31 HP · 4 damage reduced"],
		["combined reduction and resistance", {amount: 20, current: 39, preview: {damage: 8, reduction: 4, applied: "resistance"}}, "39 → 31 HP · 4 damage reduced · resistance applied"],
		["temp-only absorption", {amount: 12, current: 39, temp: 15, preview: {damage: 12}}, "39 HP + 15 temp → 39 HP + 3 temp · temp HP absorbed"],
		["split temp/current absorption", {amount: 12, current: 39, temp: 5, preview: {damage: 12}}, "39 HP + 5 temp → 32 HP · 5 temp absorbed"],
		["lethal damage", {amount: 30, current: 12, max: 39, preview: {damage: 30}}, "12 → 0 HP"],
		["healing", {intent: "heal", amount: 15, current: 24}, "24 → 39 HP"],
		["capped healing", {intent: "heal", amount: 15, current: 32}, "32 → 39 HP · capped at maximum"],
		["already full", {intent: "heal", amount: 15, current: 39}, "39 → 39 HP · already full"],
	])("%s", (_label, input, expected) => {
		expect(outcome(input)).toBe(expected);
	});
});

describe("One-shot HP undo", () => {
	it("updates Combat's Bloodied badge on damage and HP-only Undo without a tab switch", async () => {
		const page = makePage();
		const state = page._state;
		state.setHp(30, 30);
		const shown = [];
		page._combat = {renderCombatConditions: () => shown.push(state.hasCondition("Bloodied"))};
		await page._pApplyDamage(15);
		expect(shown.at(-1)).toBe(true);
		expect(page._onUndoLastHpChange()).toBe(true);
		expect(shown.at(-1)).toBe(false);
	});

	it.each(["hp", "owner"])("a pending prompt cannot capture a later %s edit as its own after-state", async change => {
		const page = makePage();
		const state = page._state;
		state.setConcentration("Haste");
		state.setHp(40, 40, 10, {tempHpOwner: {id: "a", name: "Ward", kind: "spell"}});
		page._promptConcentrationCheck.mockImplementation(async () => {
			if (change === "hp") state.setCurrentHp(28);
			else state.setHp(40, 40, 3, {tempHpOwner: {id: "b", name: "Ward", kind: "spell"}});
		});
		await page._pApplyDamage(7);
		expect(page._promptConcentrationCheck).toHaveBeenCalledWith(7);
		expect(page._onUndoLastHpChange()).toBe(false);
		expect(state.getCurrentHp()).toBe(change === "hp" ? 28 : 40);
		expect(state.getTempHpOwner().id).toBe(change === "hp" ? "a" : "b");
	});

	it("restores exact current and temp HP after split damage, then clears itself", async () => {
		const state = new CharacterSheetState();
		state.setHp(30, 30, 5);
		const page = makePage(state);
		await page._pApplyDamage(12, {damageType: "fire"});
		expect(state.getHp()).toMatchObject({current: 23, temp: 0});
		expect(page._lastHpChange).toBeTruthy();
		expect(page._onUndoLastHpChange()).toBe(true);
		expect(state.getHp()).toMatchObject({current: 30, temp: 5});
		expect(page._onUndoLastHpChange()).toBe(false);
		expect(page._saveCurrentCharacter).toHaveBeenCalled();
		expect(page._renderHp).toHaveBeenCalled();
		expect(page._renderConditions).toHaveBeenCalled();
	});

	it("restores healing and creates no undo for an already-full heal", () => {
		const state = new CharacterSheetState();
		state.setHp(20, 30, 4);
		const page = makePage(state);
		page._damageIntakeAmount = 8;
		page._onHealIntakeApply();
		expect(state.getCurrentHp()).toBe(28);
		expect(page._onUndoLastHpChange()).toBe(true);
		expect(state.getHp()).toMatchObject({current: 20, temp: 4});

		state.setCurrentHp(30);
		page._damageIntakeAmount = 5;
		page._onHealIntakeApply();
		expect(page._lastHpChange).toBeNull();
	});

	it("overwrites the previous snapshot and clears it on manual reset", () => {
		const page = makePage();
		page._storeLastHpChange({
			kind: "damage",
			damageType: null,
			requestedAmount: 2,
			before: {currentHp: 20, tempHp: 0},
			after: {currentHp: 18, tempHp: 0},
		});
		const first = page._lastHpChange;
		page._storeLastHpChange({
			kind: "heal",
			damageType: null,
			requestedAmount: 4,
			before: {currentHp: 18, tempHp: 0},
			after: {currentHp: 22, tempHp: 0},
		});
		expect(page._lastHpChange).not.toBe(first);
		page._clearLastHpChange();
		expect(page._lastHpChange).toBeNull();
		expect(page._lastHpOutcome).toBeNull();
	});

	it("refuses to overwrite an intervening HP change with a stale snapshot", () => {
		const state = new CharacterSheetState();
		state.setHp(20, 30, 0);
		const page = makePage(state);
		page._storeLastHpChange({
			kind: "damage",
			damageType: null,
			requestedAmount: 5,
			before: {currentHp: 25, tempHp: 0},
			after: {currentHp: 20, tempHp: 0},
		});
		state.heal(3);
		page._renderDamageIntakes = jest.fn();
		expect(page._onUndoLastHpChange()).toBe(false);
		expect(state.getCurrentHp()).toBe(23);
		expect(page._lastHpChange).toBeNull();
		expect(page._renderDamageIntakes).toHaveBeenCalled();
	});
});

describe("Damage-triggered concentration protection", () => {
	it.each([
		[27, null, 27, 23, 0, 13],
		[7, null, 7, 40, 3, 10],
		[55, "cold", 27, 23, 0, 13],
		[12, "fire", 24, 26, 0, 12],
		[70, "acid", 0, 40, 10, null],
	])("%i %s damage uses the defended hit, not lost HP, for the check", async (amount, damageType, taken, current, temp, dc) => {
		const page = makePage();
		const state = page._state;
		state.setHp(40, 40, 10);
		state.addResistance("cold");
		state.addVulnerability("fire");
		state.addImmunity("acid");
		state.setConcentration("Haste");
		const preview = await page._pApplyDamage(amount, {damageType});
		expect(preview).toMatchObject({raw: amount, damage: taken});
		expect(state.getHp()).toMatchObject({current, temp});
		expect(page._promptConcentrationCheck.mock.calls.map(([damage]) => [damage, state.makeConcentrationCheck(damage).dc]))
			.toEqual(dc ? [[taken, dc]] : []);
	});

	it("consumes Death Ward, not concentration, and refreshes its visible state before the save", async () => {
		const page = makePage();
		const state = page._state;
		state.setHp(5, 30, 0);
		state.setConcentration("Haste");
		state.activateState("custom", {name: "Death Ward", sourceFeatureId: "death-ward", customEffects: [{type: "deathWard"}], isSpellEffect: true});
		await page._pApplyDamage(7);
		expect(state.getCurrentHp()).toBe(1);
		expect(state.getActiveStates().some(it => it.name === "Death Ward")).toBe(false);
		expect(state.isConcentrating()).toBe(true);
		expect(page._promptConcentrationCheck).toHaveBeenCalledWith(7);
		expect(page._renderActiveStates.mock.invocationCallOrder[0]).toBeLessThan(page._promptConcentrationCheck.mock.invocationCallOrder[0]);
	});

	function makeShadowSorcerer () {
		const page = makePage();
		delete page._pOfferZeroHpIntervention;
		page._renderResources = jest.fn();
		const state = page._state;
		state.addClass({name: "Sorcerer", source: "PHB", level: 1, subclass: {name: "Shadow Magic", shortName: "Shadow", source: "XGE"}});
		state.addFeature({level: 1, name: "Strength of the Grave", source: "XGE", description: "When damage reduces you to 0 hit points, make a Charisma saving throw."});
		state.applyClassFeatureEffects();
		state.setHp(7, 30, 0);
		state.setConcentration("Haste");
		return page;
	}

	it.each([true, false])("resolves the real Strength of the Grave choice (%s) before an ordinary damage check", async use => {
		const page = makeShadowSorcerer();
		const state = page._state;
		state.setD20RollSequence([18]);
		const choice = jest.spyOn(InputUiUtil, "pGetUserBoolean").mockResolvedValueOnce(false).mockResolvedValueOnce(use);
		await page._pApplyDamage(7, {damageType: "cold"});
		expect(choice).toHaveBeenCalledTimes(2);
		expect(state.getPendingZeroHpIntervention()).toBeNull();
		expect(state.getCurrentHp()).toBe(use ? 1 : 0);
		expect(state.isConcentrating()).toBe(use);
		expect(page._promptConcentrationCheck).toHaveBeenCalledTimes(use ? 1 : 0);
		expect(page._onUndoLastHpChange()).toBe(true);
		expect(state.getCurrentHp()).toBe(7);
		expect(state.isConcentrating()).toBe(use);
	});

	it("a delayed zero-HP choice cannot spend the next load's identical offer", async () => {
		const page = makeShadowSorcerer();
		const next = makeShadowSorcerer()._state;
		next.takeDamage(7, {damageType: "cold"});
		const roll = jest.spyOn(next, "rollD20");
		const pending = next.getPendingZeroHpIntervention();
		expect(pending.interventions[0].available).toBe(true);
		jest.spyOn(InputUiUtil, "pGetUserBoolean").mockResolvedValueOnce(false).mockImplementationOnce(async () => {
			page._beginCharacterNavigation();
			page._state = next;
			return true;
		});
		await page._pApplyDamage(7, {damageType: "cold"});
		expect(roll).not.toHaveBeenCalled();
		expect(next.getPendingZeroHpIntervention()).toEqual(pending);
		expect(next.getCurrentHp()).toBe(0);
		expect(next.isConcentrating()).toBe(true);
	});

	it("does not offer protection or stale AC when zero HP ends a spell", async () => {
		const page = makePage(makeCartographer());
		const state = page._state;
		state.setHp(4, 30);
		state.setConcentration({name: "Faerie Fire", source: "XPHB"});
		state.addActiveState("custom", {name: "Faerie Fire", sourceFeatureId: "spell-fire", isSpellEffect: true, concentration: true, customEffects: [{type: "bonus", target: "ac", value: 2}]});
		const ac = state.getAc();
		const displayed = [];
		page._updateAllCalculations.mockImplementation(() => displayed.push(state.getAc()));
		await page._pApplyDamage(4);
		expect(displayed).toEqual([ac - 2]);
		expect(page._promptConcentrationCheck).not.toHaveBeenCalled();
	});

	it("an earlier hit cannot break the next load while a drop-to-zero choice is open", async () => {
		const page = makePage();
		page._state.setHp(7, 30, 0);
		page._state.setConcentration("Haste");
		page._pOfferZeroHpIntervention.mockImplementation(async () => {
			page._characterLoadGeneration = 2;
			page._state = new CharacterSheetState();
			page._state.setHp(0, 30, 0);
			page._state.setConcentration("Haste");
			page._clearLastHpChange();
		});
		await page._pApplyDamage(7, {damageType: "cold"});
		expect(page._state.isConcentrating()).toBe(true);
		expect(page._lastHpChange).toBeNull();
		expect(page._pOfferMaterialDamageReactions).not.toHaveBeenCalled();
	});

	it.each([false, true])("Magmaheart backlash is a separate defended hit, not a repeat of the incoming cold damage (recast during roll: %s)", async recast => {
		const page = makePage();
		const state = page._state;
		delete page._pOfferMaterialDamageReactions;
		state.setItemMaterialCatalog(JSON.parse(fs.readFileSync(new URL("homebrew/TravelersGuidetoThelemar.json", ROOT), "utf8")).itemMaterial);
		state._data.settings.enableMaterials = true;
		state.addItem({name: "Stowed Rod", type: "G", source: "TGTT", material: {name: "Magmaheart", source: "TGTT"}});
		state.setHp(40, 40, 0);
		state.setConcentration("Haste");
		state.addResistance("force");
		page._combat = Object.assign(Object.create(globalThis.CharacterSheetCombat.prototype), {_page: page, _state: state});
		const confirm = jest.spyOn(CharacterSheetModal, "pGetUserBoolean").mockResolvedValue(true);
		const originalDice = Renderer.dice;
		Renderer.dice = {pRoll2: jest.fn(async () => {
			if (recast) state.setConcentration("Haste");
			return 6;
		})};
		const hits = jest.spyOn(state, "takeDamage");
		try {
			await page._pApplyDamage(22, {damageType: "cold"});
		} finally {
			Renderer.dice = originalDice;
		}
		expect(confirm).toHaveBeenCalledTimes(1);
		expect(hits.mock.calls.map(([n, opts]) => [n, opts.damageType])).toEqual(recast ? [[22, "cold"]] : [[22, "cold"], [6, "force"]]);
		expect(state.getCurrentHp()).toBe(recast ? 18 : 15);
		expect(page._promptConcentrationCheck.mock.calls.flat().sort((a, b) => a - b)).toEqual(recast ? [] : [3, 22]);
		expect(page._renderCharacter).not.toHaveBeenCalled();
	});

	it("skips the actual damage concentration prompt for XPHB Faerie Fire and names the provider", async () => {
		const state = makeCartographer();
		state.setConcentration({name: "Faerie Fire", source: "XPHB", level: 1});
		const page = makePage(state);

		await page._pApplyDamage(5, {damageType: "fire"});

		expect(page._promptConcentrationCheck).not.toHaveBeenCalled();
		expect(page._showDiceResult).toHaveBeenNthCalledWith(
			2,
			"Concentration Protected",
			"Protected",
			expect.stringMatching(/Guided Precision.*Faerie Fire/i),
		);
	});

	it.each([
		["immunity", {damage: 0, applied: "immunity"}, {name: "Faerie Fire", source: "XPHB", level: 1}],
		["full flat reduction", {damage: 0, reduction: 9}, {name: "Call Lightning", source: "XPHB", level: 3}],
	])("does not trigger damage-only reactions or concentration handling after %s", async (_label, preview, concentration) => {
		const state = makeCartographer();
		state.setConcentration(concentration);
		jest.spyOn(state, "applyDamageDefenses").mockReturnValue(preview);
		const page = makePage(state);

		const out = await page._pApplyDamage(9, {damageType: "fire"});

		expect(out).toEqual(preview);
		expect(state.getHp()).toMatchObject({current: 30, max: 30, temp: 0});
		expect(state.isConcentrating()).toBe(true);
		expect(page._pOfferMaterialDamageReactions).not.toHaveBeenCalled();
		expect(page._promptConcentrationCheck).not.toHaveBeenCalled();
		expect(page._showDiceResult).toHaveBeenCalledTimes(1);
	});

	it.each([
		["another spell", {name: "Call Lightning", source: "XPHB", level: 3}],
		["another Faerie Fire printing", {name: "Faerie Fire", source: "PHB", level: 1}],
		["a legacy source-less concentration", {name: "Faerie Fire", level: 1}],
	])("keeps the normal damage concentration check for %s", async (_label, concentration) => {
		const state = makeCartographer();
		state.setConcentration(concentration);
		const page = makePage(state);

		await page._pApplyDamage(5);

		expect(page._promptConcentrationCheck).toHaveBeenCalledWith(5);
		expect(page._showDiceResult).toHaveBeenCalledTimes(1);
	});

	it.each([
		["no intervention", () => {}],
		["a cancelled intervention", state => state.clearPendingZeroHpIntervention()],
		["a failed intervention", state => state.setCurrentHp(0)],
	])("ends Guided Faerie Fire before protection when %s leaves the character at 0 HP", async (_label, resolveIntervention) => {
		const state = makeCartographer();
		state.setHp(5, 30, 0);
		state.setConcentration({name: "Faerie Fire", source: "XPHB", level: 1});
		const breakSpy = jest.spyOn(state, "breakConcentration");
		const page = makePage(state);
		page._pOfferZeroHpIntervention = jest.fn(async () => resolveIntervention(state));

		await page._pApplyDamage(5);

		expect(state.getCurrentHp()).toBe(0);
		expect(breakSpy).toHaveBeenCalledTimes(1);
		expect(state.isConcentrating()).toBe(false);
		expect(page._promptConcentrationCheck).not.toHaveBeenCalled();
		expect(page._showDiceResult).toHaveBeenCalledTimes(1);
	});

	it("preserves Guided Faerie Fire when an intervention restores the character to 1 HP", async () => {
		const state = makeCartographer();
		state.setHp(5, 30, 0);
		state.setConcentration({name: "Faerie Fire", source: "XPHB", level: 1});
		const page = makePage(state);
		page._pOfferZeroHpIntervention = jest.fn(async () => state.setCurrentHp(1));

		await page._pApplyDamage(5);

		expect(state.getCurrentHp()).toBe(1);
		expect(state.isConcentrating()).toBe(true);
		expect(page._promptConcentrationCheck).not.toHaveBeenCalled();
		expect(page._showDiceResult).toHaveBeenNthCalledWith(
			2,
			"Concentration Protected",
			"Protected",
			expect.stringMatching(/Guided Precision.*Faerie Fire/i),
		);
	});

	it("ends ordinary concentration at 0 HP as a non-damage ending", async () => {
		const state = makeCartographer();
		state.setHp(5, 30, 0);
		state.setConcentration({name: "Call Lightning", source: "XPHB", level: 3});
		const breakSpy = jest.spyOn(state, "breakConcentration");
		const page = makePage(state);

		await page._pApplyDamage(5);

		expect(breakSpy).toHaveBeenCalledTimes(1);
		expect(state.isConcentrating()).toBe(false);
		expect(page._promptConcentrationCheck).not.toHaveBeenCalled();
	});

	it.each([
		["dead", "isDead"],
		["incapacitated", "isIncapacitated"],
	])("ends concentration after intervention when the character is %s above 0 HP", async (_label, predicate) => {
		const state = makeCartographer();
		state.setHp(5, 30, 0);
		state.setConcentration({name: "Faerie Fire", source: "XPHB", level: 1});
		jest.spyOn(state, predicate).mockReturnValue(true);
		const page = makePage(state);
		page._pOfferZeroHpIntervention = jest.fn(async () => state.setCurrentHp(1));

		await page._pApplyDamage(5);

		expect(state.isConcentrating()).toBe(false);
		expect(page._promptConcentrationCheck).not.toHaveBeenCalled();
		expect(page._showDiceResult).toHaveBeenCalledTimes(1);
	});
});

describe("Advanced magical-damage parity", () => {
	const makeHeavyArmorMaster = () => {
		const state = new CharacterSheetState();
		state.addClass({name: "Fighter", source: "PHB", level: 5});
		state._data.ac = {...(state._data.ac || {}), armor: {type: "heavy"}};
		state._processFeatRegistryEffects({name: "Heavy Armor Master", source: "PHB", id: "feat-ham"});
		state.setHp(30, 30, 0);
		return state;
	};

	it.each(["cancel", "reload"])("aborts Advanced on %s without treating dismissal as Nonmagical", async change => {
		const page = makePage(makeHeavyArmorMaster());
		page._damageIntakeAmount = 10;
		jest.spyOn(InputUiUtil, "pGetUserBoolean").mockImplementation(async () => {
			if (change === "cancel") return null;
			page._characterLoadGeneration = 1;
			return true;
		});
		await page._onAdvancedDamageIntakeApply();
		expect(page._state.getCurrentHp()).toBe(30);
		expect(page._damageIntakeAmount).toBe(10);
		expect(page._saveCurrentCharacter).not.toHaveBeenCalled();
	});

	it.each([[3, false, 0], [27, false, 12], [27, true, 13]])("applies reduction before resistance once on %i slashing (magical %s)", async (amount, magical, damage) => {
		const state = makeHeavyArmorMaster();
		state.addResistance("slashing");
		state.setConcentration("Haste");
		const page = makePage(state);
		page._damageIntakeAmount = amount;
		page._lastDamageType = "slashing";
		const choice = jest.spyOn(InputUiUtil, "pGetUserBoolean").mockResolvedValue(magical);
		await Promise.all([page._onAdvancedDamageIntakeApply(), page._onAdvancedDamageIntakeApply()]);
		expect(choice).toHaveBeenCalledTimes(1);
		expect(state.getCurrentHp()).toBe(30 - damage);
		expect(page._promptConcentrationCheck.mock.calls).toEqual(damage ? [[damage]] : []);
		expect(page._pOfferMaterialDamageReactions).toHaveBeenCalledTimes(damage ? 1 : 0);
	});

	it("ordinary inline damage is nonmagical, while Advanced can declare magical and bypass reduction", async () => {
		const state = makeHeavyArmorMaster();
		expect(state.hasNonmagicalDamageReduction()).toBe(true);
		const page = makePage(state);
		page._pApplyDamage = jest.fn(async (amount, opts = {}) => state.takeDamage(amount, opts));
		page._damageIntakeAmount = 10;
		page._lastDamageType = "slashing";
		await page._onDamageIntakeApply();
		expect(30 - state.getCurrentHp()).toBe(7);
		expect(page._pApplyDamage).toHaveBeenLastCalledWith(10, {damageType: "slashing"});

		state.setCurrentHp(30);
		page._damageIntakeAmount = 10;
		const originalPrompt = globalThis.InputUiUtil.pGetUserBoolean;
		globalThis.InputUiUtil.pGetUserBoolean = jest.fn(async () => true);
		try {
			await page._onAdvancedDamageIntakeApply();
		} finally {
			globalThis.InputUiUtil.pGetUserBoolean = originalPrompt;
		}
		expect(30 - state.getCurrentHp()).toBe(10);
		expect(page._pApplyDamage).toHaveBeenLastCalledWith(10, {
			damageType: "slashing",
			isMagicalDamage: true,
		});
	});
});

describe("Incoming item defense refresh after canonical damage intake", () => {
	it.each([0, 5])("shows displacement suppression before the concentration check with %i temporary HP", async tempHp => {
		const state = new CharacterSheetState();
		state.setHp(30, 30, tempHp);
		state.addItem(JSON.parse(JSON.stringify(DISPLACEMENT_CLOAK)), 1, true, true);
		state.setConcentration("Shield of Faith");
		const page = makePage(state);
		let displayed;
		page._combat = {renderCombatEffects: () => { displayed = state.getItemCombatEffectStatuses()[0]; }};
		page._promptConcentrationCheck.mockImplementation(() => {
			expect(displayed).toMatchObject({active: false, damageSuppressed: true});
		});
		expect(state.getItemCombatEffectStatuses()[0]).toMatchObject({active: true, damageSuppressed: false});
		page._damageIntakeAmount = 3;
		await page._onDamageIntakeApply();
		expect(state.getCurrentHp()).toBe(tempHp ? 30 : 27);
		expect(state.getTempHp()).toBe(tempHp ? 2 : 0);
		expect(state.getItemCombatEffectStatuses()[0]).toMatchObject({active: false, damageSuppressed: true});
		expect(page._promptConcentrationCheck.mock.calls).toEqual([[3]]);
	});
});
