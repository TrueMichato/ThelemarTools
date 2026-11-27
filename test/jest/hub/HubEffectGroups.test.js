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

	it("curates Bless, Shield of Faith and Aid as server-built spell groups with no marker", () => {
		const normalize = (ref, extra = {}) => normalizeSemanticOperation({
			operationId: "spell-apply-1",
			targetCharacterId: TARGET_ID,
			kind: "effect_group.apply",
			version: 2,
			arguments: {group: {kind: "spell", ref}, mechanicsVersion: EFFECT_GROUP_MECHANICS_VERSION, ...extra},
		}).arguments;
		const effectGroup = key => ({key, kind: "spell", operationId: "spell-apply-1", mechanicsVersion: EFFECT_GROUP_MECHANICS_VERSION});

		const bless = normalize({name: "bless", source: "phb"});
		expect(bless).not.toHaveProperty("marker");
		expect(bless).not.toHaveProperty("hpCurrentDelta");
		expect(bless.group).toEqual({kind: "spell", ref: {name: "Bless", source: "PHB"}, key: "spell:bless|phb"});
		expect(bless.modifiers).toEqual([
			expect.objectContaining({id: "spell-apply-1:1", name: "Bless (spell)", type: "attack", value: 0, bonusDie: "1d4", effectGroup: effectGroup("spell:bless|phb")}),
			expect.objectContaining({id: "spell-apply-1:2", name: "Bless (spell) 2", type: "save:all", value: 0, bonusDie: "1d4", effectGroup: effectGroup("spell:bless|phb")}),
		]);
		expect(normalize({name: "Shield of Faith", source: "XPHB"}).modifiers).toEqual([
			expect.objectContaining({id: "spell-apply-1:1", type: "ac", value: 2, effectGroup: effectGroup("spell:shield of faith|xphb")}),
		]);
		for (const [castLevel, amount] of [[2, 5], [5, 20], [9, 40]]) {
			const aid = normalize({name: "Aid", source: "PHB"}, {choice: {castLevel}});
			expect(aid.choice).toEqual({castLevel});
			expect(aid.hpCurrentDelta).toBe(amount);
			expect(aid.modifiers).toEqual([expect.objectContaining({type: "hp", value: amount, effectGroup: effectGroup("spell:aid|phb")})]);
		}
		for (const [ref, extra] of [
			[{name: "Aid", source: "XPHB"}, {}],
			[{name: "Aid", source: "XPHB"}, {choice: {}}],
			[{name: "Aid", source: "XPHB"}, {choice: {castLevel: 1}}],
			[{name: "Aid", source: "XPHB"}, {choice: {castLevel: 10}}],
			[{name: "Aid", source: "XPHB"}, {choice: {castLevel: 2.5}}],
			[{name: "Aid", source: "XPHB"}, {choice: {castLevel: 3}, hpCurrentDelta: 99}],
			[{name: "Bless", source: "XPHB"}, {choice: {castLevel: 3}}],
			[{name: "Bless", source: "XPHB"}, {marker: {name: "Bless", source: "XPHB"}}],
		]) {
			expect(() => normalize(ref, extra)).toThrow(expect.objectContaining({code: "OPERATION_INVALID"}));
		}
		for (const name of ["Heroism", "Bardic Inspiration", "Haste"]) {
			expect(() => normalize({name, source: "PHB"})).toThrow(expect.objectContaining({code: "OPERATION_EFFECT_UNSUPPORTED", status: 422}));
		}
		// A disease name is not a spell, and a spell name is not a disease.
		expect(() => normalize({name: "Filth Fever", source: "PHB"})).toThrow(expect.objectContaining({code: "OPERATION_EFFECT_UNSUPPORTED"}));
		expect(() => applyGroup(makeState().toJson(), {group: {kind: "disease", ref: {name: "Bless", source: "PHB"}}})).toThrow(expect.objectContaining({code: "OPERATION_EFFECT_UNSUPPORTED"}));
	});

	it("only curates spells that exist in the site data and advertises Aid's spell-level choice", () => {
		const spells = ["phb", "xphb"].flatMap(source => JSON.parse(fs.readFileSync(new URL(`../../../data/spells/spells-${source}.json`, import.meta.url), "utf8")).spell);
		const rows = getCuratedEffectGroupRows("spell");
		expect(rows.map(({name, source}) => `${name}|${source}`).sort()).toEqual([
			"Aid|PHB", "Aid|XPHB", "Bless|PHB", "Bless|XPHB", "Shield of Faith|PHB", "Shield of Faith|XPHB",
		]);
		for (const row of rows) expect(spells).toContainEqual(expect.objectContaining(row));
		const capabilityGroups = getEffectGroupCapability().groups.filter(group => group.kind === "spell");
		expect(capabilityGroups.filter(group => group.castLevel)).toEqual([
			{kind: "spell", name: "Aid", source: "PHB", key: "spell:aid|phb", castLevel: {min: 2, isRequired: true}},
			{kind: "spell", name: "Aid", source: "XPHB", key: "spell:aid|xphb", castLevel: {min: 2, isRequired: true}},
		]);
	});

	it("applies spell groups to real Sheet mechanics and removes them explicitly", () => {
		const baseline = makeState().toJson();
		const baseAc = makeState(baseline).getAc();

		const shield = applyGroup(baseline, {operationId: "sof-1", group: {kind: "spell", ref: {name: "Shield of Faith", source: "PHB"}}});
		expect(shield.changed).toBe(true);
		expect(shield.data.conditions || []).toEqual([]);
		expect(makeState(shield.data).getAc()).toBe(baseAc + 2);
		// A second caster's Shield of Faith does not stack.
		expect(applyGroup(shield.data, {operationId: "sof-2", group: {kind: "spell", ref: {name: "Shield of Faith", source: "PHB"}}}).changed).toBe(false);

		const bless = applyGroup(shield.data, {operationId: "bless-1", group: {kind: "spell", ref: {name: "Bless", source: "XPHB"}}});
		const blessed = makeState(bless.data);
		expect(blessed.aggregateModifiers("attack").bonusDice).toEqual(["1d4"]);
		expect(blessed.aggregateModifiers("save:dex").bonusDice).toEqual(["1d4"]);
		expect(blessed.aggregateModifiers("check:dex").bonusDice).toEqual([]);

		const unshielded = removeGroup(bless.data, {group: {kind: "spell", ref: {name: "Shield of Faith", source: "PHB"}}});
		expect(makeState(unshielded.data).getAc()).toBe(baseAc);
		expect(makeState(unshielded.data).aggregateModifiers("attack").bonusDice).toEqual(["1d4"]);
		const unblessed = removeGroup(unshielded.data, {group: {kind: "spell", ref: {name: "Bless", source: "XPHB"}}});
		expect(unblessed.data.namedModifiers).toEqual([]);

		// Rebuilding modifiers would re-derive a hand-entered maximum from (absent) class levels, so any group refuses.
		for (const group of [{kind: "spell", ref: {name: "Shield of Faith", source: "PHB"}}, {kind: "disease", ref: {name: "Filth Fever", source: "PHB"}}]) {
			expect(() => applyGroup({...baseline, hp: {current: 5, max: 20, temp: 0}}, {operationId: "hand-1", group}))
				.toThrow(expect.objectContaining({code: "OPERATION_HP_MAX_NOT_DERIVED", status: 409}));
		}
	});

	it("raises Aid's maximum and current hit points together and caps current on removal", () => {
		const state = makeState();
		state.addClass({name: "Fighter", source: "PHB", level: 3});
		state.recalculateHp({syncCurrent: true});
		const baseline = state.toJson();
		const baseMax = baseline.hp.max;
		expect(baseMax).toBeGreaterThan(10);
		const AID = {kind: "spell", ref: {name: "Aid", source: "XPHB"}};

		const aided = applyGroup(baseline, {operationId: "aid-1", group: AID, choice: {castLevel: 3}});
		expect(aided.data.hp.max).toBe(baseMax + 10);
		expect(aided.data.hp.current).toBe(baseMax + 10);
		expect(makeState(aided.data).getMaxHp()).toBe(baseMax + 10);

		const removed = removeGroup(aided.data, {group: AID});
		expect(removed.data.hp.max).toBe(baseMax);
		expect(removed.data.hp.current).toBe(baseMax);

		const wounded = {...baseline, hp: {...baseline.hp, current: 4}};
		const aidedWounded = applyGroup(wounded, {operationId: "aid-2", group: AID, choice: {castLevel: 2}});
		expect(aidedWounded.data.hp.current).toBe(9);
		expect(removeGroup(aidedWounded.data, {group: AID}).data.hp.current).toBe(9);
		// A higher-level Aid while one is active is a no-op, not a second group.
		expect(applyGroup(aidedWounded.data, {operationId: "aid-3", group: AID, choice: {castLevel: 4}}).changed).toBe(false);

		// A hand-entered maximum the Sheet would re-derive from class levels fails closed instead of shrinking.
		for (const handEntered of [{...baseline, hp: {...baseline.hp, max: baseMax + 7}}, {hp: {current: 5, max: 20, temp: 0}}]) {
			expect(() => applyGroup(handEntered, {operationId: "aid-4", group: AID, choice: {castLevel: 2}}))
				.toThrow(expect.objectContaining({code: "OPERATION_HP_MAX_NOT_DERIVED", status: 409}));
		}
	});

	it("grants DM-direct temporary hit points with max-of semantics", () => {
		const grant = (data, amount, operationId = "temp-1") => applySemanticOperationWithResult({
			data,
			operation: {operationId, targetCharacterId: TARGET_ID, kind: "hp.temp_grant", version: 2, arguments: {amount}},
		});
		const hp = {current: 12, max: 20, temp: 0, effectiveMax: 18};
		const first = grant({hp, conditions: []}, 8);
		expect(first.changed).toBe(true);
		expect(first.data.hp).toEqual({current: 12, max: 20, temp: 8, effectiveMax: 18});
		expect(first.data).not.toHaveProperty("_hubNamedModifierProtocolVersion");
		const lower = grant(first.data, 5, "temp-2");
		expect(lower.changed).toBe(false);
		expect(lower.data.hp.temp).toBe(8);
		expect(grant(first.data, 8, "temp-3").changed).toBe(false);
		expect(grant(first.data, 11, "temp-4").data.hp).toEqual({current: 12, max: 20, temp: 11, effectiveMax: 18});
		expect(grant({hp: {current: 3, max: 9}}, 4).data.hp).toEqual({current: 3, max: 9, temp: 4});
		expect(isProtocol7OperationKind("hp.temp_grant")).toBe(true);

		for (const amount of [0, -1, 201, 2.5, "5", null, Number.NaN]) {
			expect(() => grant({hp}, amount)).toThrow(expect.objectContaining({code: "OPERATION_INVALID"}));
		}
		expect(() => applySemanticOperationWithResult({
			data: {hp},
			operation: {targetCharacterId: TARGET_ID, kind: "hp.temp_grant", version: 2, arguments: {amount: 5, extra: 1}},
		})).toThrow(expect.objectContaining({code: "OPERATION_INVALID"}));
		expect(() => applySemanticOperationWithResult({
			data: {hp},
			operation: {targetCharacterId: TARGET_ID, kind: "hp.temp_grant", version: 1, arguments: {amount: 5}},
		})).toThrow(expect.objectContaining({code: "OPERATION_VERSION_UNSUPPORTED"}));
		expect(() => grant({hp: {current: 3}}, 5)).toThrow(expect.objectContaining({code: "OPERATION_STATE_INVALID"}));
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
