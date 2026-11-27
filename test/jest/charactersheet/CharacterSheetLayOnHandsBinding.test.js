import {jest} from "@jest/globals";
import fs from "node:fs";
import "./setup.js";
import "../../../js/charactersheet/charactersheet-state.js";
import "../../../js/charactersheet/charactersheet-builder.js";
import {applySourceCost, resolveSourceCost} from "../../../js/hub/hub-source-costs.js";
import {createSemanticOperationRegistry} from "../../../server/src/semantic-operation-registry.js";

const State = globalThis.CharacterSheetState;
const ClassUtils = globalThis.CharacterSheetClassUtils;
const data = JSON.parse(fs.readFileSync("data/class/class-paladin.json", "utf8"));
const paladin = data.class.find(entry => entry.name === "Paladin" && entry.source === "XPHB");

function acquire (level = 1, priorResources = []) {
	const state = new State();
	for (const resource of priorResources) state.addResource(resource);
	state.addClass({name: "Paladin", source: "XPHB", level});
	const cls = state.getClasses()[0];
	ClassUtils.updateClassResources(state, cls, level, paladin);
	ClassUtils.reconcileClassFeatures(state, {getClassData: () => paladin, classFeatures: data.classFeature});
	return state;
}

function derive (data, amount = 1) {
	return createSemanticOperationRegistry().derive({
		sourceCharacter: {id: "source", data},
		targetCharacter: {id: "target", targetRef: "target-ref", data: {hp: {current: 1, max: 100}}},
		targetRef: "target-ref",
		sourceEntity: {type: "ability", uid: "lay on hands|xphb", version: "xphb-2024-v1"},
		effectTemplateId: "ability.lay-on-hands.heal",
		choice: {amount},
	});
}

// Pre-A5 sheets: the real builder `_addClassResources` minted the Paladin pool by name, before
// the feature/resource link existed. This reproduces that exact persisted shape.
function preA5XphbPaladin (level = 1, spent = 0) {
	const state = acquire(level);
	const {feature, resource} = binding(state);
	const legacy = state.toJson();
	legacy.resources = legacy.resources.filter(entry => entry.id !== resource.id);
	const storedFeature = legacy.features.find(entry => entry.id === feature.id);
	delete storedFeature.resourceId;
	delete storedFeature.uses;
	const minting = new State();
	minting.addClass({name: "Paladin", source: "XPHB", level});
	const builder = Object.create(globalThis.CharacterSheetBuilder.prototype);
	builder._state = minting;
	builder._addClassResources({name: "Paladin", source: "XPHB"}, level);
	const pool = minting.toJson().resources.find(entry => entry.name === "Lay on Hands");
	expect(Object.keys(pool).sort()).toEqual(["current", "id", "max", "name", "recharge"]);
	pool.current -= spent;
	legacy.resources.push(pool);
	return {legacy, pool, featureId: feature.id};
}

function binding (state, amount = 1) {
	const feature = state.getFeatures().find(entry => entry.name === "Lay on Hands" && entry.source === "XPHB");
	const resource = state.getResources().find(entry => entry.featureId === feature.id);
	expect(resource).toBeDefined();
	expect(feature.resourceId).toBe(resource.id);
	expect(resource.featureRef).toEqual({uid: "lay on hands|xphb"});
	expect(feature.uses).toMatchObject({current: resource.current, max: resource.max, recharge: "long"});
	const sourceCost = {version: 1, components: [{kind: "feature_use", resourceId: resource.id, featureRef: resource.featureRef, amount}]};
	resolveSourceCost({data: state.toJson(), sourceCost});
	return {feature, resource, sourceCost};
}

describe("XPHB Lay on Hands ordinary acquisition and resource binding", () => {
	it.each([1, 4, 20])("derives the production heal-only template from ordinary level-%i acquisition and its actual bound pool", level => {
		const state = acquire(level);
		const {resource, sourceCost} = binding(state, 4);
		const derived = createSemanticOperationRegistry().derive({
			sourceCharacter: {id: "source", data: state.toJson()},
			targetCharacter: {id: "target", targetRef: "target-ref", data: {hp: {current: 1, max: 100}}},
			targetRef: "target-ref",
			sourceEntity: {type: "ability", uid: "lay on hands|xphb", version: "xphb-2024-v1"},
			effectTemplateId: "ability.lay-on-hands.heal",
			choice: {amount: 4},
		});
		expect(derived.operation).toMatchObject({kind: "hp.heal", arguments: {amount: 4}});
		expect(derived.sourceCost).toEqual(sourceCost);
		expect(resource).toMatchObject({max: 5 * level, current: 5 * level});
	});
	it("acquires from the real checked-in class through ordinary class-resource/feature reconciliation, then binds after round trip", () => {
		const state = acquire();
		const {feature, resource, sourceCost} = binding(state, 4);
		expect(resource).toMatchObject({max: 5, current: 5});
		expect(resource.id).not.toMatch(/^__synthetic|^gem:/);
		const spent = applySourceCost({data: state.toJson(), sourceCost});
		const loaded = new State();
		loaded.loadFromJson(spent.data);
		const restored = binding(loaded);
		expect(restored.resource.id).toBe(resource.id);
		expect(restored.feature.id).toBe(feature.id);
		expect(restored.resource).toMatchObject({current: 1, max: 5});
	});

	it("preserves spent points and exact IDs through level-up, level-down, parser recalculation and long/short rests", () => {
		const state = acquire();
		const initial = binding(state);
		state.setResourceCurrent(initial.resource.id, 2);
		state._data.classes[0].level = 5;
		ClassUtils.updateClassResources(state, state.getClasses()[0], 5, paladin);
		expect(binding(state).resource).toMatchObject({id: initial.resource.id, current: 22, max: 25});
		state.recalculateResourceMaximums();
		expect(binding(state).resource.current).toBe(22);
		state._data.classes[0].level = 4;
		state.recalculateResourceMaximums();
		expect(binding(state).resource).toMatchObject({id: initial.resource.id, current: 17, max: 20});
		state.onShortRest();
		expect(binding(state).resource.current).toBe(17);
		state.onLongRest();
		expect(binding(state).resource).toMatchObject({current: 20, max: 20});
		state.useFeature(initial.feature.id);
		expect(binding(state).resource.current).toBe(19);
		state.setFeatureUses(initial.feature.id, 18);
		expect(binding(state).resource.current).toBe(18);
	});

	it("persists the canonical mirror through actual level-up and respec level-removal APIs without relying on resource reads", () => {
		const state = acquire();
		const initial = binding(state);
		state.setResourceCurrent(initial.resource.id, 2);
		state.recordLevelChoice({level: 1, class: {name: "Paladin", source: "XPHB", level: 1}});
		for (let level = 2; level <= 5; level++) {
			expect(state.levelUp("Paladin")).toBe(true);
			state.recordLevelChoice({level, class: {name: "Paladin", source: "XPHB", level}});
			const persisted = state.toJson();
			expect(persisted.resources.find(resource => resource.id === initial.resource.id)).toMatchObject({current: 5 * level - 3, max: 5 * level});
			expect(persisted.features.find(feature => feature.id === initial.feature.id).uses).toMatchObject({current: 5 * level - 3, max: 5 * level});
		}
		expect(state.removeClassLastLevel("Paladin", "XPHB")).toMatchObject({success: true});
		const persisted = state.toJson();
		expect(persisted.resources.find(resource => resource.id === initial.resource.id)).toMatchObject({current: 17, max: 20});
		expect(persisted.features.find(feature => feature.id === initial.feature.id).uses).toMatchObject({current: 17, max: 20});
		const restored = new State();
		restored.loadFromJson(persisted);
		expect(binding(restored).resource).toMatchObject({id: initial.resource.id, current: 17, max: 20});
	});

	it("repairs an exact-source legacy unlinked ordinary pool without changing its ID or spent points", () => {
		const state = acquire();
		const {feature, resource} = binding(state);
		state.setResourceCurrent(resource.id, 2);
		const legacy = state.toJson();
		const storedResource = legacy.resources.find(entry => entry.id === resource.id);
		const storedFeature = legacy.features.find(entry => entry.id === feature.id);
		delete storedResource.featureId;
		delete storedFeature.resourceId;
		delete storedFeature.uses;
		const loaded = new State();
		loaded.loadFromJson(legacy);
		expect(binding(loaded).resource).toMatchObject({id: resource.id, current: 2, max: 5});
	});

	it("never appropriates an explicit PHB manual pool during actual XPHB acquisition and round trip", () => {
		const phbPool = {id: "phb-manual-pool", name: "Lay on Hands", source: "PHB", description: "Unrelated manually tracked PHB pool", current: 17, max: 20, recharge: "long"};
		const state = acquire(1, [phbPool]);
		expect(state.toJson().resources.find(resource => resource.id === phbPool.id)).toEqual(phbPool);
		const own = binding(state);
		expect(own.resource.id).not.toBe(phbPool.id);
		const spent = applySourceCost({data: state.toJson(), sourceCost: own.sourceCost});
		const loaded = new State();
		loaded.loadFromJson(spent.data);
		expect(loaded.toJson().resources.find(resource => resource.id === phbPool.id)).toEqual(phbPool);
		expect(binding(loaded).resource).toMatchObject({id: own.resource.id, current: 4, max: 5});
	});

	it.each([1, 7])("adopts the exact pre-A5 builder-minted name-only pool of a sole level-%i XPHB Paladin, preserving its ID and spent points", level => {
		const {legacy, pool, featureId} = preA5XphbPaladin(level, 3);
		expect(() => derive(legacy)).toThrow();
		const loaded = new State();
		loaded.loadFromJson(legacy);
		const adopted = binding(loaded, 2);
		expect(adopted.feature.id).toBe(featureId);
		expect(adopted.resource).toMatchObject({id: pool.id, current: 5 * level - 3, max: 5 * level, recharge: "long"});
		expect(loaded.consumeLayOnHandsBindingRepair()).toBe(true);
		expect(loaded.consumeLayOnHandsBindingRepair()).toBe(false);
		const persisted = loaded.toJson();
		expect(derive(persisted, 2).sourceCost).toEqual(adopted.sourceCost);
		const reloaded = new State();
		reloaded.loadFromJson(persisted);
		expect(binding(reloaded).resource).toMatchObject({id: pool.id, current: 5 * level - 3});
		expect(reloaded.consumeLayOnHandsBindingRepair()).toBe(false);
	});

	it.each(["stale-max", "extra-field", "second-paladin", "second-pool", "custom-recharge"])("keeps a name-only pool with %s unsupported and unchanged", problem => {
		const {legacy, pool} = preA5XphbPaladin(2);
		const stored = legacy.resources.find(entry => entry.id === pool.id);
		if (problem === "stale-max") stored.max = stored.current = 5;
		if (problem === "extra-field") stored.description = "Manually tracked";
		if (problem === "second-paladin") legacy.classes.push({name: "Paladin", source: "PHB", level: 1});
		if (problem === "second-pool") legacy.resources.push({...stored, id: "other-pool"});
		if (problem === "custom-recharge") stored.recharge = "short";
		const warning = jest.spyOn(console, "warn").mockImplementation(() => {});
		try {
			const loaded = new State();
			loaded.loadFromJson(legacy);
			expect(loaded.toJson().resources).toEqual(legacy.resources);
			expect(loaded.consumeLayOnHandsBindingRepair()).toBe(false);
			expect(() => derive(loaded.toJson())).toThrow();
		} finally {
			warning.mockRestore();
		}
	});

	it.each(["", "TST"])("leaves ambiguous name-only legacy ownership (source=%s) unsupported without resetting spent points or manufacturing links", source => {
		const state = acquire();
		const initial = binding(state);
		state.setResourceCurrent(initial.resource.id, 2);
		const legacy = state.toJson();
		const resource = legacy.resources.find(entry => entry.id === initial.resource.id);
		const feature = legacy.features.find(entry => entry.id === initial.feature.id);
		delete resource.featureId;
		delete resource.featureRef;
		delete feature.resourceId;
		delete feature.uses;
		resource.source = source;
		const warning = jest.spyOn(console, "warn").mockImplementation(() => {});
		try {
			const loaded = new State();
			loaded.loadFromJson(legacy);
			expect(loaded.toJson().resources).toEqual(legacy.resources);
			expect(loaded.getFeatures().find(entry => entry.id === feature.id).resourceId).toBeUndefined();
			expect(warning).toHaveBeenCalledWith(expect.stringContaining("Lay on Hands"), expect.any(String));
		} finally {
			warning.mockRestore();
		}
	});

	it.each(["duplicate-resource", "duplicate-feature", "stale-link", "mismatched-mirror", "wrong-ref", "innate-alias", "wrong-recharge", "short-rest-recovery", "PHB-resource", "other-class-resource", "duplicate-exact-ref"])("rejects %s without silently rewriting the invalid binding", problem => {
		const state = acquire();
		const {feature, resource, sourceCost} = binding(state);
		if (problem === "duplicate-resource") state._data.resources.push({...resource});
		if (problem === "duplicate-feature") state._data.features.push({...feature, uses: {...feature.uses}});
		if (problem === "stale-link") resource.featureId = "absent-feature";
		if (problem === "mismatched-mirror") state._data.features.find(entry => entry.id === feature.id).uses.current--;
		if (problem === "wrong-ref") resource.featureRef = {uid: "lay on hands|phb"};
		if (problem === "innate-alias") state._data.spellcasting.innateSpells.push({id: "unrelated-spell", resourceId: resource.id, uses: {...feature.uses}});
		if (problem === "wrong-recharge") resource.recharge = "short";
		if (problem === "short-rest-recovery") resource.shortRestRecovery = 1;
		if (problem === "PHB-resource") resource.source = "PHB";
		if (problem === "other-class-resource") resource.className = "Cleric";
		if (problem === "duplicate-exact-ref") state._data.resources.push({...resource, id: "different-resource", featureId: undefined});
		const before = JSON.stringify({features: state._data.features, resources: state._data.resources});
		const warning = jest.spyOn(console, "warn").mockImplementation(() => {});
		try {
			state.recalculateResourceMaximums();
			expect(JSON.stringify({features: state._data.features, resources: state._data.resources})).toBe(before);
			expect(warning).toHaveBeenCalledWith(expect.stringContaining("Lay on Hands"), expect.any(String));
			expect(() => createSemanticOperationRegistry().derive({
				sourceCharacter: {id: "source", data: state.toJson()},
				targetCharacter: {id: "target", targetRef: "target-ref", data: {hp: {current: 1, max: 100}}},
				targetRef: "target-ref",
				sourceEntity: {type: "ability", uid: "lay on hands|xphb", version: "xphb-2024-v1"},
				effectTemplateId: "ability.lay-on-hands.heal",
				choice: {amount: sourceCost.components[0].amount},
			})).toThrow();
		} finally {
			warning.mockRestore();
		}
	});

	it("does not repair a name-only feature or alter the ordinary PHB acquisition path", () => {
		const state = new State();
		state.addClass({name: "Paladin", source: "PHB", level: 1});
		const phb = data.class.find(entry => entry.name === "Paladin" && entry.source === "PHB");
		ClassUtils.updateClassResources(state, state.getClasses()[0], 1, phb);
		state.addFeature({name: "Lay on Hands", source: "PHB", className: "Paladin", classSource: "PHB", level: 1});
		const resource = state.getResource("Lay on Hands");
		expect(resource).toMatchObject({max: 5, current: 5});
		expect(resource.featureId).toBeUndefined();
		expect(resource.featureRef).toBeUndefined();
	});

	it.each(["resource-id-whitespace", "feature-id-whitespace", "feature-id-alias", "wrong-source", "wrong-class-source", "wrong-max", "innate-link", "brew-link", "short-recharge", "feature-alias"])("the production binder rejects %s in an actually acquired source without rewriting it", problem => {
		const state = acquire();
		const initial = binding(state);
		const source = state.toJson();
		const feature = source.features.find(entry => entry.id === initial.feature.id);
		const resource = source.resources.find(entry => entry.id === initial.resource.id);
		if (problem === "resource-id-whitespace") feature.resourceId = resource.id = ` ${resource.id}`;
		if (problem === "feature-id-whitespace") resource.featureId = feature.id = ` ${feature.id}`;
		if (problem === "feature-id-alias") source.features.push({id: feature.id.toUpperCase(), name: "Different feature", source: "PHB"});
		if (problem === "wrong-source") feature.source = "PHB";
		if (problem === "wrong-class-source") feature.classSource = "PHB";
		if (problem === "wrong-max") resource.max = feature.uses.max = 10;
		if (problem === "innate-link") source.spellcasting.innateSpells.push({id: "unrelated-spell", linkedResourceId: resource.id, uses: {...feature.uses}});
		if (problem === "brew-link") resource.brewBundleVersionId = "unreviewed-brew";
		if (problem === "short-recharge") feature.uses.recharge = "short";
		if (problem === "feature-alias") source.features.push({id: "different-feature", name: "Different feature", source: "PHB", resourceId: resource.id});
		const before = JSON.stringify(source);
		expect(() => createSemanticOperationRegistry().derive({
			sourceCharacter: {id: "source", data: source},
			targetCharacter: {id: "target", targetRef: "target-ref", data: {hp: {current: 1, max: 100}}},
			targetRef: "target-ref",
			sourceEntity: {type: "ability", uid: "lay on hands|xphb", version: "xphb-2024-v1"},
			effectTemplateId: "ability.lay-on-hands.heal",
			choice: {amount: 1},
		})).toThrow();
		expect(JSON.stringify(source)).toBe(before);
	});

	it.each([0, -1, 1.5, 6, 101, Number.NaN, Number.POSITIVE_INFINITY])("rejects selected healing amount %s against the actually acquired ordinary pool", amount => {
		const state = acquire();
		const before = state.toJson();
		expect(() => createSemanticOperationRegistry().derive({
			sourceCharacter: {id: "source", data: before},
			targetCharacter: {id: "target", targetRef: "target-ref", data: {hp: {current: 1, max: 100}}},
			targetRef: "target-ref",
			sourceEntity: {type: "ability", uid: "lay on hands|xphb", version: "xphb-2024-v1"},
			effectTemplateId: "ability.lay-on-hands.heal",
			choice: {amount},
		})).toThrow();
		expect(state.toJson()).toEqual(before);
	});
});

describe("TGTT Paladin hosting the verbatim XPHB Lay on Hands feature", () => {
	const brew = JSON.parse(fs.readFileSync("homebrew/TravelersGuidetoThelemar.json", "utf8"));
	const tgttPaladin = brew.class.find(entry => entry.name === "Paladin");

	function build (cls) {
		const state = new State();
		const builder = Object.create(globalThis.CharacterSheetBuilder.prototype);
		Object.assign(builder, {
			_state: state,
			_page: {getClassFeatures: () => [...data.classFeature, ...(brew.classFeature || [])], getSubclassFeatures: () => []},
			_selectedClass: cls,
			_selectedSubclass: null,
			_selectedSkills: [],
			_selectedExpertise: [],
			_selectedWeaponMasteries: [],
			_selectedClassFeatureLanguages: [],
			_selectedClassToolProficiencies: [],
			_getClassFeatureLanguageGrants: () => null,
		});
		state.addClass({name: cls.name, source: cls.source, level: 1});
		builder._applyClassFeatures();
		return state;
	}

	it("pins the brew: the TGTT Paladin references the XPHB feature and no TGTT content restates Lay on Hands", () => {
		expect(tgttPaladin).toMatchObject({source: "TGTT", edition: "one"});
		expect(tgttPaladin.classFeatures).toContain("Lay on Hands|Paladin|XPHB|1");
		expect(JSON.stringify(brew).match(/lay on hands/gi)).toHaveLength(1);
	});

	it("binds one linked pool through the real builder, levels it with class resources and derives the production template", () => {
		const state = build(tgttPaladin);
		const {resource, sourceCost} = binding(state, 3);
		expect(state.getResources().filter(entry => entry.name === "Lay on Hands")).toHaveLength(1);
		expect(derive(state.toJson(), 3).sourceCost).toEqual(sourceCost);
		state._data.classes[0].level = 4;
		ClassUtils.updateClassResources(state, state.getClasses()[0], 4, tgttPaladin);
		expect(state.getResources().filter(entry => entry.name === "Lay on Hands")).toHaveLength(1);
		expect(binding(state).resource).toMatchObject({id: resource.id, current: 20, max: 20});
		expect(derive(state.toJson(), 20).operation).toMatchObject({kind: "hp.heal", arguments: {amount: 20}});
	});

	it("adopts the name-only pool the builder minted for TGTT Paladins saved before host support", () => {
		const built = build(tgttPaladin);
		const {feature, resource} = binding(built);
		const saved = built.toJson();
		saved.resources = saved.resources.filter(entry => entry.id !== resource.id);
		const storedFeature = saved.features.find(entry => entry.id === feature.id);
		delete storedFeature.resourceId;
		delete storedFeature.uses;
		const minting = new State();
		minting.addClass({name: "Paladin", source: "TGTT", level: 1});
		const builder = Object.create(globalThis.CharacterSheetBuilder.prototype);
		builder._state = minting;
		builder._addClassResources(tgttPaladin, 1);
		const pool = minting.toJson().resources.find(entry => entry.name === "Lay on Hands");
		pool.current = 2;
		saved.resources.push(pool);
		expect(() => derive(saved)).toThrow();
		const loaded = new State();
		loaded.loadFromJson(saved);
		expect(binding(loaded).resource).toMatchObject({id: pool.id, current: 2, max: 5});
		expect(loaded.consumeLayOnHandsBindingRepair()).toBe(true);
		expect(derive(loaded.toJson(), 2).operation).toMatchObject({kind: "hp.heal", arguments: {amount: 2}});
		// The Combat-tab card hands only classified activatable abilities to the Features-tab
		// pipeline that owns the Hub hp.heal request; anything else takes a bare decrement.
		const activatable = loaded.getActivatableFeatures().find(entry => entry.feature?.id === feature.id);
		expect(State.isActivatableAbilityEntry(activatable)).toBe(true);
	});

	it("does not report a repair for an already-linked pool whose stored key order differs (PostgreSQL jsonb)", () => {
		const state = build(tgttPaladin);
		expect(binding(state).resource).toBeDefined();
		const reorder = value => Array.isArray(value) ? value.map(reorder)
			: value && typeof value === "object" ? Object.fromEntries(Object.keys(value).reverse().map(key => [key, reorder(value[key])])) : value;
		const loaded = new State();
		loaded.loadFromJson(reorder(state.toJson()));
		expect(binding(loaded).resource.current).toBe(5);
		expect(loaded.consumeLayOnHandsBindingRepair()).toBe(false);
	});

	it.each([["PHB", 1], ["TST", 1], ["TGTT", 2]])("keeps a %s host (Paladin classes: %i) unsupported", (source, count) => {
		const state = build(tgttPaladin);
		const json = state.toJson();
		json.classes[0].source = source;
		if (count === 2) json.classes.push({name: "Paladin", source: "XPHB", level: 1});
		expect(() => derive(json)).toThrow();
	});
});
