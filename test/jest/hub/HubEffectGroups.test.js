import fs from "node:fs";
import "../charactersheet/setup.js";
import "../../../js/charactersheet/charactersheet-state.js";
import {
	applySemanticOperationWithResult,
	isProtocol7OperationEvent,
	isProtocol7OperationKind,
	normalizeSemanticOperation,
} from "../../../js/hub/hub-semantic-operations.js";
import {
	EFFECT_GROUP_MECHANICS_VERSION,
	getCuratedEffectGroupRows,
	getEffectGroupCapability,
	getStableEffectJson,
} from "../../../js/hub/hub-effect-groups.js";
import {getCampaignConditionCatalog} from "../../../js/hub/hub-condition-catalog.js";

const CharacterSheetState = globalThis.CharacterSheetState;
const TARGET_ID = "character-effect-group-target";
const FILTH_FEVER = {kind: "disease", ref: {name: "Filth Fever", source: "PHB"}};

function makeState (data = null) {
	const state = new CharacterSheetState();
	state.setAbilityBase("str", 14);
	if (data) state.loadFromJson(JSON.stringify(data));
	return state;
}

function applyGroup (data, {operationId = "effect-apply-1", group = FILTH_FEVER, ...rest} = {}) {
	return applySemanticOperationWithResult({
		data,
		operation: {
			operationId,
			targetCharacterId: TARGET_ID,
			kind: "effect_group.apply",
			version: 2,
			arguments: {group, mechanicsVersion: EFFECT_GROUP_MECHANICS_VERSION, ...rest},
		},
	});
}

function removeGroup (data, {group = FILTH_FEVER} = {}) {
	return applySemanticOperationWithResult({
		data,
		operation: {
			operationId: "effect-remove-1",
			targetCharacterId: TARGET_ID,
			kind: "effect_group.remove",
			version: 2,
			arguments: {group, mechanicsVersion: EFFECT_GROUP_MECHANICS_VERSION},
		},
	});
}

function hasStrSaveDisadvantage (data) {
	return makeState(data).aggregateModifiers("save:str").disadvantage === true;
}

describe("Hub effect groups", () => {
	it("expands a curated disease deterministically on the server and fences it to protocol 7", () => {
		const normalize = () => normalizeSemanticOperation({
			operationId: "effect-apply-1",
			targetCharacterId: TARGET_ID,
			kind: "effect_group.apply",
			version: 2,
			arguments: {group: {kind: "disease", ref: {name: "filth fever", source: "phb"}}, mechanicsVersion: EFFECT_GROUP_MECHANICS_VERSION},
		});
		const normalized = normalize();
		expect(normalize()).toEqual(normalized);
		expect(normalized.arguments).toEqual({
			group: {kind: "disease", ref: {name: "Filth Fever", source: "PHB"}, key: "disease:filth fever|phb"},
			mechanicsVersion: EFFECT_GROUP_MECHANICS_VERSION,
			marker: {name: "Filth Fever", source: "PHB"},
			modifiers: [
				expect.objectContaining({
					id: "effect-apply-1:1",
					name: "Filth Fever (disease)",
					type: "check:str",
					value: 0,
					disadvantage: true,
					enabled: true,
					note: expect.stringContaining("Str-based attacks"),
					effectGroup: {key: "disease:filth fever|phb", kind: "disease", operationId: "effect-apply-1", mechanicsVersion: EFFECT_GROUP_MECHANICS_VERSION},
				}),
				expect.objectContaining({id: "effect-apply-1:2", name: "Filth Fever (disease) 2", type: "save:str", disadvantage: true}),
			],
		});
		expect(isProtocol7OperationKind("effect_group.apply")).toBe(true);
		expect(isProtocol7OperationKind("effect_group.remove")).toBe(true);
		expect(isProtocol7OperationKind("condition.add")).toBe(false);
		expect(isProtocol7OperationEvent({type: "character.operation.applied", payload: {operation: {version: 2, kind: "effect_group.remove"}}})).toBe(true);
		expect(isProtocol7OperationEvent({event_type: "character.operation.applied", payload: {operation: {version: 2, kind: "effect_group.apply"}}})).toBe(true);
		expect(isProtocol7OperationEvent({type: "character.operation.applied", payload: {operation: {version: 1, kind: "condition.add"}}})).toBe(false);
	});

	it("rejects client-authored contents, unknown refs, foreign mechanics versions and malformed choices", () => {
		const normalized = normalizeSemanticOperation({
			operationId: "effect-apply-1",
			targetCharacterId: TARGET_ID,
			kind: "effect_group.apply",
			version: 2,
			arguments: {group: FILTH_FEVER, mechanicsVersion: EFFECT_GROUP_MECHANICS_VERSION},
		});
		const tamperedModifiers = structuredClone(normalized.arguments.modifiers);
		tamperedModifiers[0].disadvantage = false;
		tamperedModifiers[0].advantage = true;
		const cases = [
			[{modifiers: tamperedModifiers}, "OPERATION_INVALID"],
			[{modifiers: [{name: "Free AC", type: "ac", value: 10}]}, "OPERATION_INVALID"],
			[{marker: {name: "Blinded", source: "PHB"}}, "OPERATION_INVALID"],
			[{hpCurrentDelta: 5}, "OPERATION_INVALID"],
			[{group: {...FILTH_FEVER, key: "disease:slimy doom|phb"}}, "OPERATION_INVALID"],
			[{choice: {castLevel: 2}}, "OPERATION_INVALID"],
			[{extra: true}, "OPERATION_INVALID"],
			[{group: {kind: "disease", ref: {name: "Sight Rot", source: "DMG"}}}, "OPERATION_EFFECT_UNSUPPORTED"],
			[{group: {kind: "disease", ref: {name: "Cackle Fever", source: "DMG"}}}, "OPERATION_EFFECT_UNSUPPORTED"],
			[{group: {kind: "curse", ref: {name: "Filth Fever", source: "PHB"}}}, "OPERATION_INVALID"],
			[{mechanicsVersion: "hub-effect-mechanics-v0"}, "OPERATION_MECHANICS_VERSION_MISMATCH"],
			[{mechanicsVersion: 1}, "OPERATION_INVALID"],
		];
		for (const [patch, code] of cases) {
			expect(() => normalizeSemanticOperation({
				operationId: "effect-apply-1",
				targetCharacterId: TARGET_ID,
				kind: "effect_group.apply",
				version: 2,
				arguments: {group: FILTH_FEVER, mechanicsVersion: EFFECT_GROUP_MECHANICS_VERSION, ...patch},
			})).toThrow(expect.objectContaining({code}));
		}
		expect(() => normalizeSemanticOperation({
			targetCharacterId: TARGET_ID,
			kind: "effect_group.apply",
			version: 2,
			arguments: {group: FILTH_FEVER, mechanicsVersion: EFFECT_GROUP_MECHANICS_VERSION},
		})).toThrow(expect.objectContaining({code: "OPERATION_INVALID"}));
		expect(() => normalizeSemanticOperation({
			operationId: "effect-apply-1",
			targetCharacterId: TARGET_ID,
			kind: "effect_group.apply",
			version: 1,
			arguments: {group: FILTH_FEVER, mechanicsVersion: EFFECT_GROUP_MECHANICS_VERSION},
		})).toThrow(expect.objectContaining({code: "OPERATION_VERSION_UNSUPPORTED"}));
		expect(() => normalizeSemanticOperation({
			targetCharacterId: TARGET_ID,
			kind: "effect_group.remove",
			version: 2,
			arguments: {group: FILTH_FEVER, mechanicsVersion: EFFECT_GROUP_MECHANICS_VERSION, modifiers: []},
		})).toThrow(expect.objectContaining({code: "OPERATION_INVALID"}));
	});

	it("re-normalizes stored canonical arguments even after jsonb reorders their keys", () => {
		const normalized = normalizeSemanticOperation({
			operationId: "effect-apply-1",
			targetCharacterId: TARGET_ID,
			kind: "effect_group.apply",
			version: 2,
			arguments: {group: FILTH_FEVER, mechanicsVersion: EFFECT_GROUP_MECHANICS_VERSION},
		});
		const reorder = value => Array.isArray(value)
			? value.map(reorder)
			: value && typeof value === "object"
				? Object.fromEntries(Object.keys(value).reverse().map(key => [key, reorder(value[key])]))
				: value;
		const stored = reorder(normalized.arguments);
		expect(JSON.stringify(stored)).not.toBe(JSON.stringify(normalized.arguments));
		expect(getStableEffectJson(stored)).toBe(getStableEffectJson(normalized.arguments));
		expect(normalizeSemanticOperation({...normalized, arguments: stored})).toEqual(normalized);
	});

	it("applies the marker and every linked modifier atomically, ignores a repeat, and removes them together", () => {
		const baseline = makeState().toJson();
		expect(hasStrSaveDisadvantage(baseline)).toBe(false);

		const applied = applyGroup(baseline);
		expect(applied.changed).toBe(true);
		expect(applied.data.conditions).toContainEqual({name: "Filth Fever", source: "PHB"});
		expect(applied.data.namedModifiers.filter(modifier => modifier.effectGroup?.key === "disease:filth fever|phb")).toHaveLength(2);
		expect(applied.data._hubNamedModifierProtocolVersion).toBe(2);
		expect(hasStrSaveDisadvantage(applied.data)).toBe(true);
		expect(makeState(applied.data).aggregateModifiers("check:str").disadvantage).toBe(true);
		// The Sheet keeps provenance through its own save/load.
		expect(makeState(applied.data).toJson().namedModifiers.map(modifier => modifier.effectGroup?.operationId)).toEqual(["effect-apply-1", "effect-apply-1"]);

		const repeat = applyGroup(applied.data, {operationId: "effect-apply-2"});
		expect(repeat.changed).toBe(false);
		expect(repeat.data).toEqual(applied.data);

		const other = applyGroup(applied.data, {operationId: "effect-apply-3", group: {kind: "disease", ref: {name: "Slimy Doom", source: "PHB"}}});
		expect(other.data.namedModifiers).toHaveLength(4);

		const removed = removeGroup(other.data);
		expect(removed.changed).toBe(true);
		expect(removed.data.conditions).not.toContainEqual({name: "Filth Fever", source: "PHB"});
		expect(removed.data.conditions).toContainEqual({name: "Slimy Doom", source: "PHB"});
		expect(removed.data.namedModifiers.map(modifier => modifier.effectGroup.key)).toEqual(["disease:slimy doom|phb", "disease:slimy doom|phb"]);
		expect(hasStrSaveDisadvantage(removed.data)).toBe(false);

		const absent = removeGroup(removed.data);
		expect(absent.changed).toBe(false);
		expect(absent.data).toEqual(removed.data);
	});

	it("adopts a pre-existing v1 marker and tolerates members the owner already removed", () => {
		const baseline = {...makeState().toJson(), conditions: [{name: "Filth Fever", source: "PHB"}]};
		const applied = applyGroup(baseline);
		expect(applied.data.conditions.filter(condition => condition.name === "Filth Fever")).toHaveLength(1);

		const ownerEdited = structuredClone(applied.data);
		ownerEdited.namedModifiers = ownerEdited.namedModifiers.filter(modifier => modifier.id !== "effect-apply-1:1");
		const removed = removeGroup(ownerEdited);
		expect(removed.data.namedModifiers).toEqual([]);
		expect(removed.data.conditions).toEqual([]);
	});

	it("aborts the whole apply when a member identity already exists with different data", () => {
		const baseline = makeState().toJson();
		baseline.namedModifiers = [{id: "effect-apply-1:2", name: "Squatter", type: "ac", value: 1, note: "", enabled: true}];
		expect(() => applyGroup(baseline)).toThrow(expect.objectContaining({code: "OPERATION_MODIFIER_ID_CONFLICT", status: 409}));
		expect(baseline.conditions || []).toEqual([]);
		expect(baseline.namedModifiers).toHaveLength(1);
	});

	it("locks group members against individual DM edits and rejects a v1 marker removal that would orphan them", () => {
		const applied = applyGroup(makeState().toJson()).data;
		for (const operation of [
			{kind: "named_modifier.update", arguments: {modifierId: "effect-apply-1:1", updates: {disadvantage: false}}},
			{kind: "named_modifier.remove", arguments: {modifierId: "effect-apply-1:2"}},
		]) {
			expect(() => applySemanticOperationWithResult({
				data: applied,
				operation: {operationId: "modifier-edit", targetCharacterId: TARGET_ID, version: 2, ...operation},
			})).toThrow(expect.objectContaining({code: "OPERATION_MODIFIER_GROUPED", status: 403}));
		}
		expect(() => applySemanticOperationWithResult({
			data: applied,
			operation: {
				operationId: "condition-remove",
				targetCharacterId: TARGET_ID,
				kind: "condition.remove",
				version: 1,
				arguments: {condition: {name: "filth fever", source: "phb"}},
			},
		})).toThrow(expect.objectContaining({code: "OPERATION_EFFECT_GROUP_LINKED", status: 409}));

		// An unlinked marker still removes through v1 exactly as before.
		const unlinked = applySemanticOperationWithResult({
			data: {conditions: [{name: "Filth Fever", source: "PHB"}], namedModifiers: []},
			operation: {
				operationId: "condition-remove-unlinked",
				targetCharacterId: TARGET_ID,
				kind: "condition.remove",
				version: 1,
				arguments: {condition: {name: "Filth Fever", source: "PHB"}},
			},
		});
		expect(unlinked.data.conditions).toEqual([]);
	});

	it("fails closed without the Character Sheet mechanics", () => {
		const CharacterSheetStateGlobal = globalThis.CharacterSheetState;
		try {
			delete globalThis.CharacterSheetState;
			expect(() => applyGroup({hp: {current: 1, max: 1, temp: 0}})).toThrow(expect.objectContaining({code: "OPERATION_MECHANICS_UNAVAILABLE", status: 503}));
		} finally {
			globalThis.CharacterSheetState = CharacterSheetStateGlobal;
		}
	});

	it("only curates diseases that exist in the site data and the campaign condition catalog", () => {
		const siteData = JSON.parse(fs.readFileSync(new URL("../../../data/conditionsdiseases.json", import.meta.url), "utf8"));
		const catalog = getCampaignConditionCatalog({siteData});
		const diseases = getCuratedEffectGroupRows("disease");
		expect(diseases.length).toBeGreaterThan(0);
		for (const disease of diseases) {
			expect(siteData.disease).toContainEqual(expect.objectContaining(disease));
			expect(catalog).toContainEqual(disease);
		}
		expect(getEffectGroupCapability().groups.filter(group => group.kind === "disease")).toEqual(diseases.map(({name, source}) => ({
			kind: "disease",
			name,
			source,
			key: `disease:${name}|${source}`.toLowerCase(),
		})));
	});

	it("drops malformed provenance on Sheet load instead of trusting it", () => {
		const state = makeState({
			...makeState().toJson(),
			namedModifiers: [
				{id: "a", name: "A", type: "ac", value: 1, enabled: true, effectGroup: {key: "spell:bless|phb", kind: "spell"}},
				{id: "b", name: "B", type: "ac", value: 1, enabled: true, effectGroup: {mechanicsVersion: "v", operationId: "o", kind: "spell", key: "k", extra: "x"}},
			],
		});
		const [a, b] = state.toJson().namedModifiers;
		expect(a).not.toHaveProperty("effectGroup");
		expect(Object.entries(b.effectGroup)).toEqual([["key", "k"], ["kind", "spell"], ["operationId", "o"], ["mechanicsVersion", "v"]]);
	});
});
