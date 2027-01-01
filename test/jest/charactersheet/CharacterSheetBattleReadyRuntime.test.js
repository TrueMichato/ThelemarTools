import {jest} from "@jest/globals";
import {readFileSync} from "node:fs";
import {dirname, resolve} from "node:path";
import {fileURLToPath} from "node:url";

import "./setup.js";
import "../../../js/charactersheet/charactersheet-class-utils.js";
import "../../../js/charactersheet/charactersheet-state.js";
import "../../../js/charactersheet/charactersheet-combat.js";
import "../../../js/charactersheet/charactersheet-upgrades.js";
import {CharacterSheetItemUtils} from "../../../js/charactersheet/charactersheet-item-utils.js";
import {CharacterSheetPlayMode} from "../../../js/charactersheet/charactersheet-playmode.js";

const CharacterSheetState = globalThis.CharacterSheetState;
const CharacterSheetCombat = globalThis.CharacterSheetCombat;
let CharacterSheetPage;
const __dirname = dirname(fileURLToPath(import.meta.url));

let savedWindow;
let savedDocument;
let savedRenderer;
let pageRenderer;

beforeAll(async () => {
	savedWindow = globalThis.window;
	savedDocument = globalThis.document;
	savedRenderer = globalThis.Renderer;
	pageRenderer = {
		...savedRenderer,
		dice: {
			...savedRenderer?.dice,
			parseRandomise2: (...args) => savedRenderer?.dice?.parseRandomise2?.(...args) ?? 0,
		},
	};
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
	globalThis.Renderer = pageRenderer;
	await import("../../../js/charactersheet/charactersheet.js");
	CharacterSheetPage = globalThis.CharacterSheetPage;
});

afterEach(() => {
	jest.restoreAllMocks();
});

afterAll(() => {
	globalThis.window = savedWindow;
	globalThis.document = savedDocument;
	globalThis.Renderer = savedRenderer;
});

const MAGIC_LONGSWORD = Object.freeze({
	name: "Magic Longsword",
	source: "TST",
	type: "M",
	weapon: true,
	weaponCategory: "martial",
	dmg1: "1d8",
	dmgType: "S",
	property: [],
	rarity: "uncommon",
});
const MUNDANE_FORCE_WEAPON = Object.freeze({
	name: "Force Pike",
	source: "TST",
	type: "M",
	weapon: true,
	weaponCategory: "martial",
	dmg1: "1d8",
	dmgType: "O",
	property: [],
	rarity: "none",
});

function makeBattleSmithState ({
	source = "EFA",
	subclassSource = source,
	str = 10,
	dex = 14,
	int = 18,
} = {}) {
	const state = new CharacterSheetState();
	state.setAbilityBase("str", str);
	state.setAbilityBase("dex", dex);
	state.setAbilityBase("int", int);
	state.addClass({
		name: "Artificer",
		source,
		level: 3,
		subclass: {
			name: "Battle Smith",
			shortName: "Battle Smith",
			source: subclassSource,
		},
	});
	state.applyClassFeatureEffects();
	return state;
}

function makeAttack (item, abilityMod = "str") {
	return {
		id: `auto_${item.id || "weapon"}`,
		name: item.name,
		isMelee: true,
		abilityMod,
		damage: item.dmg1 || "1d8",
		damageType: "slashing",
		sourceItem: item,
	};
}

describe("shared magic-item classification", () => {
	it("recognizes explicit canonical magic facts without guessing from damage type or name", () => {
		expect(CharacterSheetItemUtils.isMagicWeapon(MAGIC_LONGSWORD)).toBe(true);
		expect(CharacterSheetItemUtils.isMagicWeapon({...MAGIC_LONGSWORD, rarity: "none", bonusWeapon: "+1"})).toBe(true);
		expect(CharacterSheetItemUtils.isMagicWeapon({...MAGIC_LONGSWORD, rarity: "none", _variantName: "Flame Tongue"})).toBe(true);
		expect(CharacterSheetItemUtils.isMagicWeapon({...MAGIC_LONGSWORD, rarity: "none", _isMagicWeapon: true})).toBe(true);
		expect(CharacterSheetItemUtils.isMagicWeapon(MUNDANE_FORCE_WEAPON)).toBe(false);
		expect(CharacterSheetItemUtils.isMagicWeapon({name: "Magic Sword", source: "TST", type: "M", rarity: "none"})).toBe(false);
		expect(CharacterSheetItemUtils.isMagicWeapon({name: "Rare Amulet", source: "TST", type: "W", rarity: "rare"})).toBe(false);
	});

	it("does not treat resistance-bypassing attacks as proof that a weapon is a magic item", () => {
		const weapon = {...MUNDANE_FORCE_WEAPON, countsAsMagical: true};
		const state = makeBattleSmithState();

		expect(CharacterSheetItemUtils.isMagicWeapon(weapon)).toBe(false);
		expect(state.isMagicWeapon(weapon)).toBe(false);
		expect(state.getWeaponAbilityResolution(makeAttack(weapon))).toMatchObject({
			modifier: 0,
			ability: "str",
			source: null,
		});
	});

	it("routes normalized catalog magic facts through the shared classifier", () => {
		const state = new CharacterSheetState();
		const normalized = CharacterSheetItemUtils.getNormalizedCatalogItem({
			state,
			item: {...MAGIC_LONGSWORD, countsAsMagical: true, _variantSource: "TST"},
		});

		expect(normalized).toMatchObject({
			magical: false,
			countsAsMagical: true,
			_variantSource: "TST",
		});
		expect(state.isMagicWeapon(normalized)).toBe(true);
	});
});

describe("Battle Ready shared ability resolution", () => {
	it("uses Intelligence for both attack and damage only when it improves the normal result", () => {
		const state = makeBattleSmithState();
		const attack = state.updateAttackFromWeapon(MAGIC_LONGSWORD);

		expect(attack).toMatchObject({
			abilityMod: "str",
			resolvedAbility: "int",
			abilitySource: "Battle Ready",
			abilitySourceFeatureUid: CharacterSheetState.EFA_BATTLE_SMITH_FEATURE_UIDS.BATTLE_READY,
			damage: "1d8+4",
		});
		expect(attack.attackBonus).toBe(6);
		expect(state.getWeaponAbilityResolution(attack)).toMatchObject({
			modifier: 4,
			ability: "int",
			source: "Battle Ready",
			attribution: "INT via Battle Ready",
		});

		const strongState = makeBattleSmithState({str: 20, int: 16});
		expect(strongState.getWeaponAbilityResolution(makeAttack(MAGIC_LONGSWORD))).toMatchObject({
			modifier: 5,
			ability: "str",
			source: null,
		});
	});

	it("compares Intelligence against the normal finesse result", () => {
		const rapier = {...MAGIC_LONGSWORD, name: "Magic Rapier", property: ["F"]};
		const useInt = makeBattleSmithState({str: 8, dex: 16, int: 18});
		const keepDex = makeBattleSmithState({str: 8, dex: 20, int: 18});

		expect(useInt.getWeaponAbilityResolution(makeAttack(rapier, "finesse"))).toMatchObject({
			modifier: 4,
			ability: "int",
			baseAbility: "dex",
			source: "Battle Ready",
		});
		expect(keepDex.getWeaponAbilityResolution(makeAttack(rapier, "finesse"))).toMatchObject({
			modifier: 5,
			ability: "dex",
			source: null,
		});
	});

	it("falls back immediately when the magic fact, exact feature source, or subclass is removed", () => {
		const state = makeBattleSmithState();
		const mutableWeapon = {...MAGIC_LONGSWORD};
		const attack = makeAttack(mutableWeapon);
		expect(state.getWeaponAbilityMod(attack)).toBe(4);

		mutableWeapon.rarity = "none";
		expect(state.getWeaponAbilityResolution(attack)).toMatchObject({modifier: 0, ability: "str", source: null});

		mutableWeapon.rarity = "uncommon";
		state.getClasses()[0].subclass = {name: "Alchemist", shortName: "Alchemist", source: "EFA"};
		state.applyClassFeatureEffects();
		expect(state.getWeaponAbilityResolution(attack)).toMatchObject({modifier: 0, ability: "str", source: null});

		const wrongSource = makeBattleSmithState({source: "HB", subclassSource: "HB"});
		expect(wrongSource.getWeaponAbilityResolution(makeAttack(MAGIC_LONGSWORD))).toMatchObject({
			modifier: 0,
			ability: "str",
			source: null,
		});
	});

	it("preserves exact TCE Battle Smith runtime behavior without projecting EFA metadata", () => {
		const state = makeBattleSmithState({source: "TCE"});
		const calculations = state.getFeatureCalculations();
		expect(calculations.hasBattleReady).toBe(true);
		expect(calculations.hasEfaBattleReady).toBeUndefined();
		expect(state.getWeaponAbilityResolution(makeAttack(MAGIC_LONGSWORD))).toMatchObject({
			modifier: 4,
			ability: "int",
			source: "Battle Ready",
			sourceFeatureUid: CharacterSheetState.TCE_BATTLE_READY_FEATURE_UID,
		});
	});

	it.each(["Overview", "Combat"])("%s offers melee and Battle Ready INT choices, never STR or ranged, before cancellation", async route => {
		const state = makeBattleSmithState({str: 16, dex: 10, int: 18});
		const attack = makeAttack({...MAGIC_LONGSWORD, id: "battle-ready-scoped-attack"});
		state.addAttack(attack);
		const storedAttack = state.getAttacks().find(it => it.name === attack.name);
		for (const type of ["attack:melee", "attack:melee:int", "attack:melee:str", "attack:ranged:int"]) {
			state.addNamedModifier({type, name: type, conditional: "against the marked target", bonusDie: "1d4"});
		}
		const page = Object.assign(Object.create(CharacterSheetPage.prototype), {
			_state: state,
			_pPickConditionalModifiers: jest.fn(async () => ({cancelled: true})),
			_rollD20: jest.fn(),
			_showDiceResult: jest.fn(),
		});
		const combat = Object.create(CharacterSheetCombat.prototype);
		combat._state = state;
		combat._page = page;
		const before = structuredClone(state._data);
		const random = jest.spyOn(pageRenderer.dice, "parseRandomise2");
		if (route === "Overview") await page._rollAttack(storedAttack);
		else await combat._rollAttack(storedAttack.id);
		expect(page._pPickConditionalModifiers).toHaveBeenCalledTimes(1);
		expect(page._pPickConditionalModifiers.mock.lastCall[0].conditionalsAvailable.map(row => row.name)).toEqual(["attack:melee", "attack:melee:int"]);
		expect(page._rollD20).not.toHaveBeenCalled();
		expect(random).not.toHaveBeenCalled();
		expect(page._showDiceResult).not.toHaveBeenCalled();
		expect(state._data).toEqual(before);
	});

	it("does not apply Strength-only Rage damage to an Intelligence Battle Ready attack", () => {
		const state = makeBattleSmithState({str: 16, dex: 10, int: 18});
		const attack = makeAttack({...MAGIC_LONGSWORD, id: "battle-ready-rage-attack"});
		const getRageDamageBonus = jest.spyOn(state, "getRageDamageBonus")
			.mockImplementation((_isMelee, ability) => ability === "str" ? 2 : 0);

		expect(state.getWeaponDisplayDamageBreakdown(attack).rage).toBe(0);
		expect(getRageDamageBonus).toHaveBeenCalledWith(true, "int");
	});
});

describe("Replicate Magic Item provenance", () => {
	function createGenerated (state, owner = CharacterSheetState.EFA_REPLICATE_MAGIC_ITEM_OWNER) {
		const result = state.createGeneratedFeatureItem({
			item: {
				name: "Replicated Longsword",
				source: "EFA",
				type: "M",
				weapon: true,
				weaponCategory: "martial",
				dmg1: "1d8",
				rarity: "none",
			},
			owner,
		});
		expect(result.ok).toBe(true);
		return state.getItems().find(item => item.id === result.itemId);
	}

	it("accepts only valid exact Replicate provenance", () => {
		const state = makeBattleSmithState();
		const weapon = createGenerated(state);
		expect(state.classifyGeneratedFeatureItem(weapon).status).toBe("valid");
		expect(state.isMagicWeapon(weapon)).toBe(true);
		expect(state.getWeaponAbilityResolution(makeAttack(weapon))).toMatchObject({
			ability: "int",
			sourceFeatureUid: CharacterSheetState.EFA_BATTLE_SMITH_FEATURE_UIDS.BATTLE_READY,
		});
	});

	it.each([
		["stale", raw => { raw._generatedItemProvenance.version += 1; }],
		["malformed", raw => { delete raw._generatedItemProvenance.owner; }],
	])("rejects %s provenance even when editable rarity claims the item is magic", (_label, mutate) => {
		const state = makeBattleSmithState();
		const weapon = createGenerated(state);
		const raw = state.getItemRaw(weapon.id);
		raw.rarity = "legendary";
		mutate(raw);

		expect(state.isMagicWeapon(state.getItems().find(item => item.id === weapon.id))).toBe(false);
	});

	it("rejects valid wrong-owner and unrelated generated feature items", () => {
		const wrongOwnerState = makeBattleSmithState();
		const wrongOwner = createGenerated(wrongOwnerState, {
			featureUid: "Right Tool for the Job|Artificer|EFA|3",
			classUid: "Artificer|EFA",
			subclassUid: null,
			featureSource: "EFA",
		});
		expect(wrongOwnerState.classifyGeneratedFeatureItem(wrongOwner).status).toBe("valid");
		expect(wrongOwnerState.isMagicWeapon(wrongOwner)).toBe(false);

		const unrelatedState = makeBattleSmithState();
		const unrelated = createGenerated(unrelatedState, {
			featureUid: "Experimental Elixir|Artificer|EFA|Alchemist|EFA|3|EFA",
			classUid: "Artificer|EFA",
			subclassUid: "Alchemist|Artificer|EFA|EFA",
			featureSource: "EFA",
		});
		expect(unrelatedState.classifyGeneratedFeatureItem(unrelated).status).toBe("valid");
		expect(unrelatedState.isMagicWeapon(unrelated)).toBe(false);
	});
});

describe("Battle Ready attribution surfaces", () => {
	it("renders the shared attribution in Combat", () => {
		const state = makeBattleSmithState();
		const combat = Object.create(CharacterSheetCombat.prototype);
		combat._state = state;
		combat._channelCantripsCache = [];
		const html = combat._renderAttackItem(makeAttack(MAGIC_LONGSWORD)).outerHTML;

		expect(html).toContain("charsheet__attack-ability-source");
		expect(html).toContain("INT via Battle Ready");
	});

	it("renders the shared attribution in Play Mode", () => {
		const state = makeBattleSmithState();
		state.addAttack(makeAttack(MAGIC_LONGSWORD));
		const playMode = new CharacterSheetPlayMode({
			getState: () => state,
			_rollAttack: () => {},
		});
		const nodes = [];
		const makeNode = cls => ({
			className: cls,
			textContent: "",
			title: "",
			classList: {add () {}},
			addEventListener () {},
			setAttribute () {},
		});
		playMode._elActionsHub = makeNode("hub");
		playMode._makeCard = () => ({querySelector: () => null});
		playMode._ce = (_tag, cls) => {
			const node = makeNode(cls);
			nodes.push(node);
			return node;
		};
		playMode._setIcon = () => {};
		playMode._makeClickable = () => {};
		playMode._getEntityNote = () => null;
		playMode._isFavorite = () => false;
		playMode._logActivity = () => {};

		playMode._renderAttacks();

		expect(nodes.find(node => node.className === "pm-attack__ability-source")?.textContent)
			.toBe("INT via Battle Ready");
	});

	it("rolls the same Battle Ready attack and damage totals shown by Overview and Play Mode", async () => {
		const state = makeBattleSmithState({str: 10, dex: 10, int: 18});
		const attack = {
			...makeAttack({...MAGIC_LONGSWORD, id: "battle-ready-page-roll"}),
			attackBonus: 1,
			damage: "1d8",
			damageBonus: 1,
			range: "5 ft.",
		};
		const page = Object.create(CharacterSheetPage.prototype);
		page._state = state;
		page._combat = null;
		page._getExhaustionPenalty = () => 0;
		page._rollD20 = () => ({roll: 10, roll1: 10, roll2: 10, mode: "normal", thelemar_critBonus: 0});
		page._pPickConditionalModifiers = async () => ({appliedConditionalIds: new Set(), applied: [], cancelled: false});
		page._pMaybeApplyRedCant = async ({effectiveRoll}) => ({effectiveRoll, applied: false, note: ""});
		page._pMaybeApplyFortuneIntervention = async ({effectiveRoll}) => ({effectiveRoll, note: ""});
		page._pMaybeApplyTacticalMind = async () => {};
		page._rollStateDiceBonuses = () => ({total: 0, breakdownStr: ""});
		page._formatAppliedConditionalsNote = () => "";
		page._getActiveStateEffectLabel = () => "";
		page._getModeLabel = () => "";
		page._formatD20Breakdown = () => "10 + 7";
		page.pAnimateD20 = async () => {};
		page._showDiceResult = jest.fn();
		pageRenderer.dice.parseRandomise2 = jest.fn(() => 5);

		await page._rollAttack(attack);

		expect(page._showDiceResult).toHaveBeenCalledWith(
			"Magic Longsword",
			17,
			expect.stringContaining("→ 10"),
			expect.any(String),
			expect.any(String),
			expect.objectContaining({rollType: "ATTACK", explanation: expect.stringContaining("INT via Battle Ready +4")}),
		);
	});

	it("keeps Overview, Combat, and Play Mode on the shared resolver and attribution field", () => {
		for (const [file, method] of [
			["charactersheet.js", "_renderAttacks ()"],
			["charactersheet-combat.js", "_renderAttackItem (attack"],
			["charactersheet-playmode.js", "_renderAttacks ()"],
		]) {
			const source = readFileSync(resolve(__dirname, `../../../js/charactersheet/${file}`), "utf8");
			const start = source.indexOf(method);
			const body = source.slice(start, start + 12000);
			expect(start).toBeGreaterThanOrEqual(0);
			expect(body).toContain("getWeaponAbilityResolution");
			expect(body).toContain("abilityResolution.attribution");
		}
	});

	it("keeps all attack and damage rolls on the shared resolver", () => {
		for (const [file, methods] of [
			["charactersheet-combat.js", ["_rollAttack (attack", "_rollDamage (attack"]],
			["charactersheet.js", ["_rollAttack (attack"]],
		]) {
			const source = readFileSync(resolve(__dirname, `../../../js/charactersheet/${file}`), "utf8");
			for (const method of methods) {
				const start = source.indexOf(method);
				const body = source.slice(start, start + 12000);
				expect(start).toBeGreaterThanOrEqual(0);
				expect(body).toContain("getWeaponAbilityResolution");
			}
		}
	});

	it("uses the upgraded two-handed expression for a generated quick roll", async () => {
		const state = makeBattleSmithState({str: 10, dex: 10, int: 18});
		const weapon = {...MAGIC_LONGSWORD, dmg2: "1d10", handsUsed: 2};
		state.addItem(weapon, 1, true);
		const item = state.getItems().at(-1);
		const effective = state.getEffectiveItemBonuses(item.id);
		jest.spyOn(state, "getEffectiveItemBonuses").mockReturnValue({...effective, damageDieIncrease: 1});
		const attack = state.buildAutoAttackFromWeapon(item);
		const page = Object.assign(Object.create(CharacterSheetPage.prototype), {
			_state: state,
			_rollD20: () => ({roll: 10, mode: "normal"}),
			pAnimateD20: async () => {},
			_showDiceResult: jest.fn(),
		});
		pageRenderer.dice.parseRandomise2 = jest.fn(() => 5);
		await page._rollAttack(attack);
		expect(pageRenderer.dice.parseRandomise2).toHaveBeenCalledWith("1d12");
		expect(page._showDiceResult).toHaveBeenCalledWith(
			weapon.name, 16, expect.stringContaining("1d12"), expect.any(String), expect.any(String), expect.any(Object),
		);
	});
});
