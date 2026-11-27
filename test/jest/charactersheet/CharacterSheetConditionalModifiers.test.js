/**
 * CharacterSheetConditionalModifiers — Phase A regression tests.
 *
 * Verifies the architectural fix for the "conditional advantage applies to
 * every roll" bug class (bugs.md: "Dauntless Heritage being applied to all
 * saves").
 *
 * Contract:
 *  - Modifiers with a truthy `conditional` text field are GATED OFF by
 *    default and surfaced in `result.conditionalsAvailable` for a pre-roll
 *    picker to opt in to per roll.
 *  - Registry sub-typed entries like `save:advantage:frightened` are
 *    normalized: they also surface on `save:<basic-ability>` queries with a
 *    synthesized `conditional` string, flowing through the same opt-in path.
 *  - Stable IDs (`_buildConditionalModId`) round-trip the same modifier
 *    across repeated aggregations within a roll cycle.
 *  - `getAdvantageState` and `getModifierBonus` honour the opt forwarding.
 */

import "./setup.js";
import {jest} from "@jest/globals";

let CharacterSheetState;
let CharacterSheetPage;
let CharacterSheetNpcExporter;
let s;

beforeAll(async () => {
	globalThis.window ||= {addEventListener: jest.fn()};
	CharacterSheetState = (await import("../../../js/charactersheet/charactersheet-state.js")).CharacterSheetState;
	CharacterSheetPage = (await import("../../../js/charactersheet/charactersheet.js")).CharacterSheetPage;
	CharacterSheetNpcExporter = (await import("../../../js/charactersheet/charactersheet-npc-exporter.js")).CharacterSheetNpcExporter;
});

beforeEach(() => {
	s = new CharacterSheetState();
	s.setAbilityBase("str", 14);
	s.setAbilityBase("dex", 14);
	s.setAbilityBase("con", 14);
	s.setAbilityBase("int", 10);
	s.setAbilityBase("wis", 12);
	s.setAbilityBase("cha", 10);
});

describe("Conditional modifiers in static projections", () => {
	test("legacy enabled conditional AC remains in Sheet AC and exports its negated alternate", () => {
		s.setArmor({name: "Chain Mail", ac: 16, type: "heavy"});
		const baseAc = s.getAc();
		const modifierId = s.addNamedModifier({
			id: "legacy-conditional-ac",
			name: "Shield Ward",
			type: "ac",
			value: 1,
			enabled: true,
			conditional: "while wielding a shield",
		});

		const assertConditionalAc = state => {
			expect(state.getCustomModifier("ac")).toBe(1);
			expect(state.getAc()).toBe(baseAc + 1);
			const ac = CharacterSheetNpcExporter.convertStateToMonster(state).ac;
			expect(ac[0].ac).toBe(baseAc + 1);
			expect(ac).toHaveLength(2);
			expect(ac[1]).toMatchObject({ac: baseAc});
			expect(ac[1].condition).toContain("when not wielding a shield");
		};

		assertConditionalAc(s);
		s.updateNamedModifier(modifierId, {enabled: false});
		expect(s.getAc()).toBe(baseAc);
		expect(CharacterSheetNpcExporter.convertStateToMonster(s).ac).toHaveLength(1);

		s.updateNamedModifier(modifierId, {enabled: true});
		const restored = new CharacterSheetState();
		restored.loadFromJson(JSON.stringify(s.toJson()));
		assertConditionalAc(restored);

		const twin = new CharacterSheetState();
		twin.setArmor({name: "Chain Mail", ac: 16, type: "heavy"});
		twin.addNamedModifier({
			id: "legacy-conditional-ac-twin",
			name: "Shield Ward",
			type: "ac",
			value: 1,
			enabled: true,
			conditional: "while wielding a shield",
			sourceFeatureId: "shield-ward",
		});
		twin.addNamedModifier({
			id: "legacy-unconditional-ac-twin",
			name: "Shield Ward",
			type: "ac",
			value: 1,
			enabled: true,
			sourceFeatureId: "shield-ward",
		});
		expect(CharacterSheetNpcExporter.convertStateToMonster(twin).ac).toHaveLength(1);
	});

	test("conditional numeric d20 modifiers stay out of cached totals but remain opt-in per query", () => {
		const cases = [
			{type: "attack:melee", query: "attack:melee", read: () => s.getCustomModifier("attack")},
			{type: "save:wis", query: "save:wis", read: () => s.getCustomModifier("save:wis")},
			{type: "check:str", query: "check:str", read: () => s.getCustomModifier("check:str")},
			{type: "skill:arcana", query: "skill:arcana", read: () => s.getCustomModifier("skill:arcana")},
			{type: "initiative", query: "initiative", read: () => s.getCustomModifier("initiative")},
			{type: "deathSave", query: "deathSave", read: () => s._data.customModifiers.deathSave || 0},
			{type: "concentration", query: "concentration", read: () => s._data.customModifiers.concentration || 0},
			{
				type: "d20:all",
				query: "attack",
				read: () => [
					s.getCustomModifier("attack"),
					s.getCustomModifier("initiative"),
					s.getCustomModifier("save:wis"),
					s.getCustomModifier("check:int"),
				],
			},
		];

		for (const [index, {type, query, read}] of cases.entries()) {
			const baseline = read();
			const id = `conditional-static-roll-${index}`;
			s.addNamedModifier({
				id,
				name: `Conditional ${type}`,
				type,
				value: 2,
				enabled: true,
				conditional: "while testing the roll",
			});

			expect(read()).toEqual(baseline);
			const probe = s.aggregateModifiers(query);
			expect(probe.bonus).toBe(0);
			expect(probe.conditionalsAvailable).toHaveLength(1);
			const selected = s.aggregateModifiers(query, {
				appliedConditionalIds: new Set([probe.conditionalsAvailable[0].id]),
			});
			expect(selected.bonus).toBe(2);
			expect(read()).toEqual(baseline);

			s.removeNamedModifier(id);
		}
	});

	test("legacy enabled non-d20 modifiers retain their Sheet projections and getter semantics", () => {
		s.addClass({name: "Fighter", source: "PHB", level: 3});
		s.setSpeed("walk", 30);
		s.setSpellcastingAbility("int");

		const before = {
			hp: s.getMaxHp(),
			speed: s.getWalkSpeed(),
			abilityScore: s.getAbilityScore("str"),
			spellDc: s.getSpellSaveDcForAbility("int"),
			proficiencyBonus: s.getProficiencyBonus(),
			carryFlatBonus: s.getCarryingCapacityBreakdown().flatBonus,
			passivePerception: s.getPassivePerception(),
		};

		const addConditional = (id, type, value, extra = {}) => s.addNamedModifier({
			id,
			name: id,
			type,
			value,
			enabled: true,
			conditional: "while the legacy condition is active",
			...extra,
		});

		const hpFlatId = addConditional("legacy-hp-flat", "hp", 4);
		const hpPerLevelId = addConditional("legacy-hp-per-level", "hp", 2, {perLevel: true});
		const speedId = addConditional("legacy-walk-speed", "speed:walk", 5);
		addConditional("legacy-strength-score", "ability:str", 1);
		addConditional("legacy-spell-dc", "spellDc", 1);
		addConditional("legacy-proficiency", "proficiencyBonus", 1);
		addConditional("legacy-carry-capacity", "carryCapacity", 10);
		addConditional("legacy-damage", "damage", 2);
		addConditional("legacy-darkvision", "sense:darkvision", 30);
		addConditional("legacy-passive-perception", "passive:perception", 2);

		expect(s.getMaxHp()).toBe(before.hp + 4 + 2 * 3);
		expect(s.getCustomModifier("hp")).toBe(4);
		expect(s.getCustomModifier("hpPerLevel")).toBe(2);
		expect(s.getWalkSpeed()).toBe(before.speed + 5);
		const speedBreakdown = s.getSpeedBreakdown("walk");
		expect(speedBreakdown.total).toBe(before.speed + 5);
		expect(speedBreakdown.components).toContainEqual(expect.objectContaining({name: "legacy-walk-speed", value: 5}));
		expect(s.getAbilityScore("str")).toBe(before.abilityScore + 1);
		expect(s.getSpellSaveDcForAbility("int")).toBe(before.spellDc + 2);
		expect(s.getProficiencyBonus()).toBe(before.proficiencyBonus + 1);
		expect(s.getCarryingCapacityBreakdown().flatBonus).toBe(before.carryFlatBonus + 10);
		expect(s.getCustomModifier("damage")).toBe(2);
		expect(s.getSense("darkvision")).toBe(30);
		expect(s.getPassivePerception()).toBe(before.passivePerception);
		const passive = s.aggregateModifiers("passive:perception");
		expect(passive.bonus).toBe(0);
		expect(passive.conditionalsAvailable).toHaveLength(1);

		s.updateNamedModifier(speedId, {value: 7});
		expect(s.getSpeedBreakdown("walk").total).toBe(before.speed + 7);
		s.removeNamedModifier(speedId);
		expect(s.getSpeedBreakdown("walk").total).toBe(before.speed);

		s.updateNamedModifier(hpFlatId, {value: 5});
		expect(s.getMaxHp()).toBe(before.hp + 5 + 2 * 3);
		s.removeNamedModifier(hpFlatId);
		expect(s.getMaxHp()).toBe(before.hp + 2 * 3);
		s.removeNamedModifier(hpPerLevelId);
		expect(s.getMaxHp()).toBe(before.hp);
	});

	test("conditional initiative bonus and advantage are applied exactly once after opt-in", async () => {
		s.addNamedModifier({
			id: "conditional-initiative-once",
			name: "Quickened Reflexes",
			type: "initiative",
			value: 3,
			advantage: true,
			enabled: true,
			conditional: "while alert",
		});
		const baseline = s.getInitiative();
		expect(s.getCustomModifier("initiative")).toBe(0);

		const makePage = ({isSelected}) => {
			const page = Object.create(CharacterSheetPage.prototype);
			const rollD20 = jest.fn(() => ({roll: 10, roll1: 10, roll2: 10, mode: "normal"}));
			const showDiceResult = jest.fn();
			Object.assign(page, {
				_state: s,
				_getExhaustionPenalty: () => 0,
				_pPickConditionalModifiers: async ({conditionalsAvailable}) => ({
					appliedConditionalIds: isSelected
						? new Set(conditionalsAvailable.map(modifier => modifier.id))
						: new Set(),
					applied: isSelected ? conditionalsAvailable : [],
					cancelled: false,
				}),
				_rollD20: rollD20,
				_rollStateDiceBonuses: () => null,
				_rollNamedModifierDice: () => null,
				_combat: null,
				pAnimateD20: async () => true,
				_showDiceResult: showDiceResult,
				_formatD20Breakdown: () => "",
				_getModeLabel: () => "",
			});
			return {page, rollD20, showDiceResult};
		};

		const skipped = makePage({isSelected: false});
		await skipped.page._rollInitiative(null);
		expect(skipped.showDiceResult.mock.calls[0][1]).toBe(10 + baseline);
		expect(skipped.rollD20.mock.calls[0][0]).toMatchObject({stateAdvantage: false});

		const selected = makePage({isSelected: true});
		await selected.page._rollInitiative(null);
		expect(selected.showDiceResult.mock.calls[0][1]).toBe(10 + baseline + 3);
		expect(selected.rollD20.mock.calls[0][0]).toMatchObject({stateAdvantage: true});
		expect(s.getInitiative()).toBe(baseline);
	});
});

describe("Conditional modifier helpers", () => {
	test("_isConditionalSaveSubtype: returns false for basic abilities and 'all'", () => {
		["str", "dex", "con", "int", "wis", "cha", "all"].forEach(k => {
			expect(CharacterSheetState._isConditionalSaveSubtype(k)).toBe(false);
		});
	});

	test("_isConditionalSaveSubtype: returns true for conditional sub-keys", () => {
		["frightened", "charmed", "poisoned", "magic", "disease", "spells", "fear"].forEach(k => {
			expect(CharacterSheetState._isConditionalSaveSubtype(k)).toBe(true);
		});
	});

	test("_isConditionalSaveSubtype: rejects standard skill names", () => {
		expect(CharacterSheetState._isConditionalSaveSubtype("stealth")).toBe(false);
		expect(CharacterSheetState._isConditionalSaveSubtype("perception")).toBe(false);
	});

	test("_buildConditionalModId: deterministic and round-trips identically", () => {
		const mod = {
			type: "save:all",
			name: "Dauntless Heritage",
			conditional: "against being frightened",
			advantage: true,
		};
		const id1 = CharacterSheetState._buildConditionalModId(mod);
		const id2 = CharacterSheetState._buildConditionalModId({...mod});
		expect(id1).toBe(id2);
		expect(id1).toContain("save:all");
		expect(id1).toContain("Dauntless Heritage");
		expect(id1).toContain("against being frightened");
	});

	test("_buildConditionalModId: strips advantage/disadvantage tokens from base type", () => {
		const id = CharacterSheetState._buildConditionalModId({
			type: "save:advantage:frightened",
			name: "Brave",
			conditional: "against being frightened",
		});
		expect(id).not.toContain(":advantage:");
		expect(id).toContain("save");
		expect(id).toContain("frightened");
	});
});

describe("aggregateModifiers — conditional gating", () => {
	test("text-parsed conditional save:all advantage does NOT apply by default to any ability save", () => {
		// Simulates Dauntless Heritage as the text parser would emit it.
		s._data.namedModifiers.push({
			enabled: true,
			type: "save:all",
			advantage: true,
			conditional: "against being frightened",
			name: "Dauntless Heritage",
		});

		["str", "dex", "con", "int", "wis", "cha"].forEach(abl => {
			const agg = s.aggregateModifiers(`save:${abl}`);
			expect(agg.advantage).toBe(false);
			expect(agg.conditionalsAvailable).toHaveLength(1);
			expect(agg.conditionalsAvailable[0].name).toBe("Dauntless Heritage");
			expect(agg.conditionalsAvailable[0].conditional).toBe("against being frightened");
			expect(agg.conditionalsAvailable[0].advantage).toBe(true);
		});
	});

	test("opting in via appliedConditionalIds DOES apply the advantage", () => {
		s._data.namedModifiers.push({
			enabled: true,
			type: "save:all",
			advantage: true,
			conditional: "against being frightened",
			name: "Dauntless Heritage",
		});
		const probe = s.aggregateModifiers("save:wis");
		const id = probe.conditionalsAvailable[0].id;
		const applied = s.aggregateModifiers("save:wis", {appliedConditionalIds: new Set([id])});
		expect(applied.advantage).toBe(true);
		expect(applied.conditionalsAvailable).toHaveLength(0);
		expect(applied.sources).toContain("Dauntless Heritage");
	});

	test("non-conditional modifiers continue to apply automatically", () => {
		s._data.namedModifiers.push({
			enabled: true,
			type: "save:all",
			advantage: true,
			name: "Aura of Protection",
		});
		const agg = s.aggregateModifiers("save:wis");
		expect(agg.advantage).toBe(true);
		expect(agg.conditionalsAvailable).toHaveLength(0);
	});

	test("registry sub-typed `save:advantage:frightened` is normalized as a conditional on save:<ability>", () => {
		// Pre-existing registry style — should now flow through the same picker.
		s._data.namedModifiers.push({
			enabled: true,
			type: "save:advantage:frightened",
			name: "Brave",
		});
		const agg = s.aggregateModifiers("save:wis");
		expect(agg.advantage).toBe(false); // gated by default
		expect(agg.conditionalsAvailable).toHaveLength(1);
		expect(agg.conditionalsAvailable[0].advantage).toBe(true);
		expect(agg.conditionalsAvailable[0].conditional).toBe("against being frightened");
	});

	test("registry sub-typed entries respect opt-in", () => {
		s._data.namedModifiers.push({
			enabled: true,
			type: "save:advantage:frightened",
			name: "Brave",
		});
		const probe = s.aggregateModifiers("save:dex");
		const id = probe.conditionalsAvailable[0].id;
		const applied = s.aggregateModifiers("save:dex", {appliedConditionalIds: new Set([id])});
		expect(applied.advantage).toBe(true);
	});

	test("conditional numeric bonus is gated and applied via opt-in", () => {
		s._data.namedModifiers.push({
			enabled: true,
			type: "save:all",
			value: 2,
			conditional: "against spells",
			name: "Gnomish Cunning",
		});
		const probe = s.aggregateModifiers("save:int");
		expect(probe.bonus).toBe(0);
		expect(probe.conditionalsAvailable).toHaveLength(1);
		expect(probe.conditionalsAvailable[0].bonus).toBe(2);
		const applied = s.aggregateModifiers("save:int", {
			appliedConditionalIds: new Set([probe.conditionalsAvailable[0].id]),
		});
		expect(applied.bonus).toBe(2);
	});

	test("deduplicates the same conditional surfaced multiple times", () => {
		// Both entries describe the same conditional advantage on int saves
		// against spells; they should collapse to one picker row by ID.
		const mod = {
			enabled: true,
			type: "save:int",
			advantage: true,
			conditional: "against spells",
			name: "Gnomish Cunning",
		};
		s._data.namedModifiers.push(mod, {...mod});
		const probe = s.aggregateModifiers("save:int");
		expect(probe.conditionalsAvailable).toHaveLength(1);
	});
});

describe("getAdvantageState / getModifierBonus opt forwarding", () => {
	beforeEach(() => {
		s._data.namedModifiers.push({
			enabled: true,
			type: "save:all",
			advantage: true,
			conditional: "against being frightened",
			name: "Dauntless Heritage",
		});
	});

	describe("conditional numeric modifier roll consumer", () => {
		test("adds a selected numeric save bonus exactly once and keeps its advantage opt-in", async () => {
			s.addNamedModifier({
				id: "hub-conditional-save",
				name: "Situational ward",
				type: "save:wis",
				value: 3,
				advantage: true,
				conditional: "while resisting a spell",
			});
			const baselineSave = s.getSaveMod("wis");
			expect(baselineSave).toBe(1);

			const makePage = ({isSelected}) => {
				const page = Object.create(CharacterSheetPage.prototype);
				const rollD20 = jest.fn(() => ({roll: 10, roll1: 10, roll2: 10, mode: "normal"}));
				const showDiceResult = jest.fn();
				Object.assign(page, {
					_state: s,
					_getExhaustionPenalty: () => 0,
					_pPickConditionalModifiers: async ({conditionalsAvailable}) => ({
						appliedConditionalIds: isSelected
							? new Set(conditionalsAvailable.map(modifier => modifier.id))
							: new Set(),
						applied: isSelected ? conditionalsAvailable : [],
						cancelled: false,
					}),
					_rollD20: rollD20,
					_pMaybeApplyFortuneIntervention: async ({effectiveRoll}) => ({effectiveRoll, note: ""}),
					_rollStateDiceBonuses: () => null,
					_applyTotalFloor: total => ({total, note: ""}),
					_formatAppliedConditionalsNote: () => "",
					_getActiveStateEffectLabel: () => "",
					_getModeLabel: () => "",
					_formatD20BreakdownWithMinimum: () => "",
					pAnimateD20: async () => true,
					_showDiceResult: showDiceResult,
					_pMaybeApplyBloodPrice: async () => {},
					_pMaybeApplyIndomitable: async () => {},
				});
				return {page, rollD20, showDiceResult};
			};

			const skipped = makePage({isSelected: false});
			await skipped.page._rollSavingThrow("wis");
			expect(skipped.showDiceResult.mock.calls[0][1]).toBe(10 + baselineSave);
			expect(skipped.rollD20.mock.calls[0][0]).toMatchObject({stateAdvantage: false});

			const selected = makePage({isSelected: true});
			await selected.page._rollSavingThrow("wis");
			expect(selected.showDiceResult.mock.calls[0][1]).toBe(10 + baselineSave + 3);
			expect(selected.rollD20.mock.calls[0][0]).toMatchObject({stateAdvantage: true});
		});

		test("a conditional check modifier is opt-in and applies its numeric bonus, die, and advantage once on a skill roll", async () => {
			s.addNamedModifier({
				id: "hub-conditional-skill-check",
				name: "Arcane guidance",
				type: "check:int",
				value: 2,
				bonusDie: "d4",
				advantage: true,
				conditional: "while deciphering a spell",
			});
			s.addNamedModifier({
				id: "hub-conditional-skill-only",
				name: "Scholar's focus",
				type: "skill:arcana",
				value: 1,
				bonusDie: "d4",
				conditional: "while studying a spell",
			});
			s.addNamedModifier({
				id: "hub-conditional-d20-all",
				name: "Fortunate study",
				type: "d20:all",
				value: 1,
				bonusDie: "d6",
				conditional: "while studying a spell",
			});
			const baseline = s.getSkillModWithAbility("arcana", "int");
			const makePage = ({isSelected}) => {
				const page = Object.create(CharacterSheetPage.prototype);
				const rollD20 = jest.fn(() => ({roll: 10, roll1: 10, roll2: 10, mode: "normal"}));
				const showDiceResult = jest.fn();
				Object.assign(page, {
					_state: s,
					_getExhaustionPenalty: () => 0,
					_pPickConditionalModifiers: async ({conditionalsAvailable}) => ({
						appliedConditionalIds: isSelected
							? new Set(conditionalsAvailable.map(modifier => modifier.id))
							: new Set(),
						applied: isSelected ? conditionalsAvailable : [],
						cancelled: false,
					}),
					_rollD20: rollD20,
					_pMaybeApplyRedCant: async ({effectiveRoll}) => ({effectiveRoll, applied: false, note: ""}),
					_pMaybeApplyFortuneIntervention: async ({effectiveRoll}) => ({effectiveRoll, note: ""}),
					_rollStateDiceBonuses: () => null,
					_applyTotalFloor: total => ({total, note: ""}),
					_formatAppliedConditionalsNote: () => "",
					_getActiveStateEffectLabel: () => "",
					_getModeLabel: () => "",
					_formatD20BreakdownWithMinimum: () => "",
					pAnimateD20: async () => true,
					_showDiceResult: showDiceResult,
					_pMaybeApplyTacticalMind: async () => {},
				});
				return {page, rollD20, showDiceResult};
			};

			const skipped = makePage({isSelected: false});
			globalThis.Renderer = globalThis.Renderer || {};
			globalThis.Renderer.dice = globalThis.Renderer.dice || {};
			globalThis.Renderer.dice.parseRandomise2 ||= expression => {
				const match = /^(\d+)d(\d+)$/.exec(String(expression));
				return match ? Number(match[1]) : 0;
			};
			const parseDie = jest.spyOn(globalThis.Renderer.dice, "parseRandomise2")
				.mockImplementation(expression => expression === "1d6" ? 6 : 4);
			await skipped.page._rollSkillCheck("arcana", "Arcana", null);
			expect(skipped.showDiceResult.mock.calls[0][1]).toBe(10 + baseline);
			expect(skipped.rollD20.mock.calls[0][0]).toMatchObject({stateAdvantage: false});
			expect(parseDie).not.toHaveBeenCalled();

			const selected = makePage({isSelected: true});
			await selected.page._rollSkillCheck("arcana", "Arcana", null);
			expect(selected.showDiceResult.mock.calls[0][1]).toBe(10 + baseline + 4 + 4 + 4 + 6);
			expect(selected.rollD20.mock.calls[0][0]).toMatchObject({stateAdvantage: true});
			expect(parseDie).toHaveBeenCalledTimes(3);
			expect(parseDie.mock.calls.map(([expression]) => expression)).toEqual(["1d4", "1d4", "1d6"]);
			parseDie.mockRestore();
		});

		test("a skill roll override selects check modifiers for the effective ability only", async () => {
			s.addNamedModifier({
				id: "hub-default-ability-check",
				name: "Intellect",
				type: "check:int",
				value: 2,
				conditional: "while examining a clue",
			});
			s.addNamedModifier({
				id: "hub-effective-ability-check",
				name: "Insight",
				type: "check:wis",
				value: 3,
				conditional: "while examining a clue",
			});
			const baseline = s.getSkillModWithAbility("arcana", "wis");
			const page = Object.create(CharacterSheetPage.prototype);
			const showDiceResult = jest.fn();
			Object.assign(page, {
				_state: s,
				_getExhaustionPenalty: () => 0,
				_pPickConditionalModifiers: async ({conditionalsAvailable}) => ({
					appliedConditionalIds: new Set(conditionalsAvailable.map(modifier => modifier.id)),
					applied: conditionalsAvailable,
					cancelled: false,
				}),
				_rollD20: jest.fn(() => ({roll: 10, roll1: 10, roll2: 10, mode: "normal"})),
				_pMaybeApplyRedCant: async ({effectiveRoll}) => ({effectiveRoll, applied: false, note: ""}),
				_pMaybeApplyFortuneIntervention: async ({effectiveRoll}) => ({effectiveRoll, note: ""}),
				_rollStateDiceBonuses: () => null,
				_applyTotalFloor: total => ({total, note: ""}),
				_formatAppliedConditionalsNote: () => "",
				_getActiveStateEffectLabel: () => "",
				_getModeLabel: () => "",
				_formatD20BreakdownWithMinimum: () => "",
				pAnimateD20: async () => true,
				_showDiceResult: showDiceResult,
				_pMaybeApplyTacticalMind: async () => {},
			});

			await page._rollSkillCheck("arcana", "Arcana", null, "wis");
			expect(showDiceResult.mock.calls[0][1]).toBe(10 + baseline + 3);
		});

		test("a skill roll override does not inherit advantage from the default ability check", async () => {
			s.addNamedModifier({
				id: "hub-default-ability-advantage",
				name: "Intellect",
				type: "check:int",
				advantage: true,
			});
			const page = Object.create(CharacterSheetPage.prototype);
			const rollD20 = jest.fn(() => ({roll: 10, roll1: 10, roll2: 10, mode: "normal"}));
			Object.assign(page, {
				_state: s,
				_getExhaustionPenalty: () => 0,
				_pPickConditionalModifiers: async () => ({appliedConditionalIds: new Set(), applied: [], cancelled: false}),
				_rollD20: rollD20,
				_pMaybeApplyRedCant: async ({effectiveRoll}) => ({effectiveRoll, applied: false, note: ""}),
				_pMaybeApplyFortuneIntervention: async ({effectiveRoll}) => ({effectiveRoll, note: ""}),
				_rollStateDiceBonuses: () => null,
				_applyTotalFloor: total => ({total, note: ""}),
				_formatAppliedConditionalsNote: () => "",
				_getActiveStateEffectLabel: () => "",
				_getModeLabel: () => "",
				_formatD20BreakdownWithMinimum: () => "",
				pAnimateD20: async () => true,
				_showDiceResult: jest.fn(),
				_pMaybeApplyTacticalMind: async () => {},
			});

			await page._rollSkillCheck("arcana", "Arcana", null, "wis");

			expect(rollD20).toHaveBeenCalledWith(expect.objectContaining({
				stateAdvantage: false,
				stateDisadvantage: false,
			}));
		});
	});

	test("getAdvantageState reports no advantage by default", () => {
		const state = s.getAdvantageState("save:wis");
		expect(state.advantage).toBe(false);
	});

	test("getAdvantageState reports advantage when conditional is opted in", () => {
		const probe = s.aggregateModifiers("save:wis");
		const id = probe.conditionalsAvailable[0].id;
		const state = s.getAdvantageState("save:wis", {appliedConditionalIds: new Set([id])});
		expect(state.advantage).toBe(true);
	});

	test("getModifierBonus honours conditional opt-in for numeric bonuses", () => {
		s._data.namedModifiers.push({
			enabled: true,
			type: "save:all",
			value: 3,
			conditional: "against disease",
			name: "Hardy",
		});
		expect(s.getModifierBonus("save:con")).toBe(0);
		const probe = s.aggregateModifiers("save:con");
		const hardyEntry = probe.conditionalsAvailable.find(c => c.name === "Hardy");
		expect(hardyEntry).toBeDefined();
		const opted = s.getModifierBonus("save:con", {appliedConditionalIds: new Set([hardyEntry.id])});
		expect(opted).toBe(3);
	});
});
