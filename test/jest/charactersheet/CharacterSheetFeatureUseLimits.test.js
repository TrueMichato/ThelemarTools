import fs from "node:fs";
import "./setup.js";
import {CharacterSheetClassUtils as Classes} from "../../../js/charactersheet/charactersheet-class-utils.js";
import {CharacterSheetState as State} from "../../../js/charactersheet/charactersheet-state.js";
import {CharacterSheetRest as Rest} from "../../../js/charactersheet/charactersheet-rest.js";

const read = path => JSON.parse(fs.readFileSync(path, "utf8"));
const brew = read("homebrew/TravelersGuidetoThelemar.json");
const races = read("data/races.json").race;
const catalogs = {classFeatures: brew.classFeature, subclassFeatures: brew.subclassFeature};

function specialty (className, level, name) {
	const wrapper = brew.classFeature.find(f => f.name === "Specialties" && f.className === className && f.level === level);
	const option = Classes.getFeatureOptionsForLevel([wrapper], level, brew.classFeature).flatMap(group => group.options).find(f => f.name === name);
	return Classes.materializeFeatureOption(option, {className, classSource: "TGTT", acquisitionLevel: level, parentFeature: wrapper.name, catalogs});
}

function subclassGrant (className, shortName, level, name) {
	const parent = brew.class.find(c => c.name === className);
	const subclass = brew.subclass.find(s => s.shortName === shortName && s.className === className);
	const definitions = shortName === "Glamour" ? [...brew.subclassFeature, ...read("data/class/class-bard.json").subclassFeature] : brew.subclassFeature;
	const grant = Classes.getLevelFeatures(parent, level, subclass, brew.classFeature, definitions).find(f => f.name === name);
	return Classes.buildFeatureStateObject(grant, {className, classSource: parent.source, level});
}

function speciesGrant (race, source, name) {
	const species = (source === "TGTT" ? brew.race : races).find(r => r.name === race && r.source === source);
	return Classes.buildFeatureStateObject({...species.entries.find(e => e.name === name), source}, {featureType: "Species"});
}

function officialGrant (className, name) {
	const definition = read(`data/class/class-${className.toLowerCase()}.json`).subclassFeature.find(f => f.name === name && ["TCE", "XGE"].includes(f.source));
	return Classes.buildFeatureStateObject(definition);
}

function makeState (grant) {
	const state = new State();
	state.addClass({name: grant.className || "Fighter", source: grant.classSource || "XPHB", level: grant.level || 5});
	for (const ability of ["cha", "int", "wis", "con"]) state.setAbilityBase(ability, 16);
	expect(state.addFeature(grant)).toBeTruthy();
	return state;
}

const poolFor = (state, id) => state.getResourcePoolSnapshot().find(r => r.featureId === id);

test("CS-BUG-203 (FIXED): a spell-triggered subclass reaction has its own uses, not a free spell cast", () => {
	const grant = {
		name: "Gilded Transference",
		source: "Ar5",
		className: "Druid",
		classSource: "PHB",
		subclassShortName: "Gilded",
		subclassSource: "Ar5",
		isSubclassFeature: true,
		level: 3,
		description: "At 2nd level, you learn to react when you cast a spell. You can use these reactions a number of times equal to your Wisdom modifier (minimum of once). You regain all expended uses after a long rest.",
	};
	const state = new State();
	state.addClass({name: "Druid", source: "TGTT", level: 3, subclass: {name: "Circle of the Gilded", shortName: "Gilded", source: "TGTT-AR"}});
	state.setAbilityBase("wis", 16);
	state.addFeature(grant);
	const feature = state.getFeature(grant.name);
	const pool = poolFor(state, feature.id);
	expect(pool).toMatchObject({max: 3, current: 3, recharge: "long", issues: []});
	const legacy = state.toJson();
	delete legacy.features.find(f => f.id === feature.id).uses;
	legacy.resources = legacy.resources.filter(r => r.id !== pool.id);
	expect(poolFor(State.deserialize(JSON.stringify(legacy)), feature.id)).toMatchObject({max: 3, current: 3, issues: []});
	expect(state.spendResourceUse(pool.id)).toMatchObject({ok: true, resourceRemaining: 2});
	state.loadFromJson(state.toJson());
	state.onShortRest();
	expect(poolFor(state, feature.id)).toMatchObject({current: 2, issues: []});
	state.onLongRest();
	expect(poolFor(state, feature.id)).toMatchObject({current: 3, issues: []});

	state.addFeature({...grant, name: "Shared reaction", consumes: {name: "Wild Shape"}});
	state.addFeature({...grant, source: "Other", subclassSource: "Other", description: "At 3rd level, you learn a spell and can cast it once per long rest."});
	expect(state.getFeature("Shared reaction").uses).toBeUndefined();
	expect(state.getFeatures().find(f => f.source === "Other").uses).toBeUndefined();
});

describe("Free uses are not effect sizes", () => {
	test.each([
		[specialty("Paladin", 5, "Sacred Protection"), "short"],
		[specialty("Druid", 1, "Aerial Surveyor"), "long"],
		[specialty("Rogue", 1, "Unstable Poison"), "short"],
		[speciesGrant("Gnoll", "TGTT", "Thrill of the Hunt"), "long"],
		[subclassGrant("Bard", "Conduction", 14, "Prestissimo"), "long"],
		[subclassGrant("Sorcerer", "Heroic Soul", 18, "Eternal Hero"), "long"],
		[subclassGrant("Paladin", "Bastion", 20, "Eternal Bastion"), "long"],
		[subclassGrant("Bard", "Glamour", 3, "Enthralling Performance"), "short"],
		[speciesGrant("Lizardfolk", "VGM", "Hungry Jaws"), "short"],
		[officialGrant("Bard", "Performance of Creation"), "long"],
		[officialGrant("Bard", "Universal Speech"), "long"],
		[officialGrant("Cleric", "Eyes of Night"), "long"],
		[officialGrant("Warlock", "Accursed Specter"), "long"],
		[officialGrant("Warlock", "Bottled Respite"), "long"],
		[officialGrant("Fighter", "Bulwark of Force"), "long"],
		[officialGrant("Rogue", "Psychic Whispers"), "long"],
	].map(([grant, recharge]) => [grant.name, grant, recharge]))("%s: one spend, refusal, matching rest preview and recovery", (name, grant, recharge) => {
		const state = makeState(grant);
		const feature = state.getFeature(name);
		const pool = poolFor(state, feature.id);
		expect(pool).toMatchObject({name, max: 1, current: 1, recharge, issues: []});
		expect(state.spendResourceUse(pool.id)).toMatchObject({ok: true, resourceRemaining: 0});
		expect(state.spendResourceUse(pool.id)).toMatchObject({ok: false});
		expect(feature.uses.current).toBe(0);
		state.recalculateResourceMaximums();
		const loaded = State.deserialize(JSON.stringify(state.toJson()));
		expect(poolFor(loaded, feature.id)).toMatchObject({id: pool.id, current: 0, max: 1, issues: []});
		for (const type of ["short", "long"]) {
			const next = type === "short" && recharge === "long" ? 0 : 1;
			const rows = loaded.getRestRecovery(type).rows.filter(row => row.featureId === feature.id || row.id === feature.id);
			expect(rows).toEqual([expect.objectContaining({id: pool.id, next})]);
			if (type === "short") loaded.onShortRest();
			else loaded.onLongRest();
			expect(poolFor(loaded, feature.id)).toMatchObject({current: next, max: 1, issues: []});
		}
	});

	test("a pre-existing independent pool does not suppress the new or backfilled grant", () => {
		const grant = specialty("Druid", 1, "Aerial Surveyor");
		const state = new State();
		state.addResource({id: "other", name: grant.name, current: 4, max: 5, recharge: "short"});
		state.addFeature(grant);
		const feature = state.getFeature(grant.name);
		expect(poolFor(state, feature.id)).toMatchObject({current: 1, max: 1, issues: []});
		const save = state.toJson();
		delete save.features[0].uses;
		save.resources = save.resources.filter(r => r.id === "other");
		state.loadFromJson(save);
		const activation = state.getActivatableFeatures().find(it => it.feature.id === feature.id);
		expect(activation.resource.id).toBe(poolFor(state, feature.id).id);
		expect(state.spendResourceUse(activation.resource.id).ok).toBe(true);
		state.recalculateResourceMaximums();
		expect(state.getResourcePoolSnapshot()).toMatchObject([
			{id: "other", current: 4, max: 5, recharge: "short"},
			{featureId: feature.id, current: 0, max: 1, recharge: "long", issues: []},
		]);
	});

	test("a yield is not the once-per-rest creation, even when the grant owns both", () => {
		const state = makeState(specialty("Ranger", 1, "Healing Salves"));
		const feature = state.getFeature("Healing Salves");
		const save = state.toJson();
		const creation = save.resources.find(r => r.featureId === feature.id);
		const yieldPool = {id: "doses", featureId: feature.id, name: "Salve doses", current: 2, max: 4, recharge: "short"};
		save.resources.unshift(yieldPool);
		state.loadFromJson(save);
		state.recalculateResourceMaximums();
		expect(state.getResourcePoolSnapshot().find(row => row.id === "doses")).toMatchObject(yieldPool);
		expect(state.getFeature(feature.name).uses.current).toBe(1);
		expect(state.spendResourceUse(creation.id).ok).toBe(true);
		state.onShortRest();
		expect(state.getFeature(feature.name).uses.current).toBe(0);
		expect(state.getResourcePoolSnapshot().find(row => row.id === "doses")).toMatchObject({current: 4, max: 4});
	});

	test.each(["isCustom", "_isCustom", "_manualGranted"])("manual %s copies and their pools are not rewritten as published grants", flag => {
		const state = new State();
		const uses = {current: 2, max: 4, recharge: "short"};
		for (const grant of [
			{name: "Spellcasting", source: "PHB", className: "Cleric", level: 1},
			specialty("Druid", 1, "Aerial Surveyor"),
		]) state.addFeature({...grant, [flag]: true, uses});
		state.loadFromJson(state.toJson());
		state.recalculateResourceMaximums();
		expect(state.getResourcePoolSnapshot()).toMatchObject([uses, uses]);
	});

	test.each(["feature", "resource"])("ambiguous %s IDs are neither merged nor spent", kind => {
		const state = makeState(specialty("Druid", 1, "Aerial Surveyor"));
		const save = state.toJson();
		const [pool] = save.resources;
		const old = {current: 1, max: 3, recharge: "long"};
		Object.assign(pool, old);
		Object.assign(save.features[0].uses, old);
		if (kind === "feature") save.features.push({...save.features[0], source: "TST"});
		else save.resources.push({...pool, featureId: null, name: "Other"});
		state.loadFromJson(save);
		state.recalculateResourceMaximums();
		expect(state.spendResourceUse(pool.id).ok).toBe(false);
		expect(state.getResourcePoolSnapshot()[0]).toMatchObject({...old, kind: "unresolved"});
		expect(state.getFeature("Aerial Surveyor").uses).toMatchObject(old);
	});

	test("repair follows the exact owner, preserves a spent mirror and survives rest Undo", async () => {
		const grant = specialty("Paladin", 5, "Sacred Protection");
		const state = makeState(grant);
		const feature = state.getFeature(grant.name);
		const save = state.toJson();
		const stale = {current: 3, max: 3, recharge: "long", shortRestRecovery: 1};
		Object.assign(save.features.find(f => f.id === feature.id).uses, stale);
		Object.assign(save.resources.find(r => r.featureId === feature.id), stale, {current: 2});
		save.resources.unshift({id: "other", name: grant.name, current: 2, max: 7, recharge: "long"});
		state.loadFromJson(save);
		const checkSpent = actor => {
			expect(poolFor(actor, feature.id)).toMatchObject({current: 0, max: 1, recharge: "short", shortRestRecovery: null, issues: []});
			expect(actor.getResourcePoolSnapshot().find(r => r.id === "other")).toMatchObject({current: 2, max: 7});
		};
		checkSpent(state);
		let stored;
		const rest = Object.assign(Object.create(Rest.prototype), {_state: state,
			_page: {
				getState: () => state,
				renderCharacter () {},
				saveCharacter () { stored = JSON.stringify(state.toJson()); return true; },
			}});
		const snapshot = rest._captureRestSnapshot("short");
		state.onShortRest();
		expect(poolFor(state, feature.id).current).toBe(1);
		rest._sealRestSnapshot(snapshot);
		expect(await rest._onUndoRest()).toBe(true);
		checkSpent(State.deserialize(stored));
	});

	test("modern shared dice, unrelated namesakes and genuine PB and ability counts keep their own rules", () => {
		const state = makeState(speciesGrant("Lizardfolk", "MPMM", "Hungry Jaws"));
		const jaws = state.getFeature("Hungry Jaws");
		state.addFeature(subclassGrant("Cleric", "Time", 3, "Chronological Interference"));
		const time = state.getFeature("Chronological Interference");
		state.addFeature(Classes.buildFeatureStateObject(brew.classFeature.find(f => f.name === "Tireless")));
		const tireless = state.getFeature("Tireless");
		state.addFeature(Classes.buildFeatureStateObject(read("data/class/class-fighter.json").subclassFeature.find(f => f.name === "Bulwark of Force" && f.source === "XPHB")));
		state.addFeature({name: "Sacred Protection", classSource: "TGTT", source: "TST", uses: {max: 4, current: 2, recharge: "long"}});
		for (const f of [jaws, time, tireless]) expect(state.spendResourceUse(poolFor(state, f.id).id).ok).toBe(true);
		state.getClasses()[0].level = 9;
		state.setAbilityBase("wis", 18);
		state.recalculateResourceMaximums();
		for (const f of [jaws, time, tireless]) expect(poolFor(state, f.id)).toMatchObject({max: 4, current: 3, recharge: "long", issues: []});
		expect(state.getFeature("Bulwark of Force").uses).toBeUndefined();
		expect(state.getFeature("Sacred Protection").uses).toMatchObject({max: 4, current: 2});
	});

	test.each([
		["Cleric", "Spellcasting"], ["Paladin", "Spellcasting"], ["Druid", "Spellcasting"],
		["Artificer", "Spellcasting"], ["Artificer", "Infuse Item"],
	])("%s %s: preparation and duration are not expendable, including on old saves", (className, name) => {
		const source = className === "Artificer" ? "TCE" : "PHB";
		const data = read(`data/class/class-${className.toLowerCase()}.json`);
		const cls = data.class.find(c => c.source === source);
		const level = className === "Paladin" || name === "Infuse Item" ? 2 : 1;
		const grant = Classes.getLevelFeatures(cls, level, null, data.classFeature, data.subclassFeature).find(f => f.name === name);
		const state = makeState(Classes.buildFeatureStateObject(grant));
		const feature = state.getFeature(name);
		const save = state.toJson();
		const uses = {current: 1, max: 3, recharge: "long"};
		save.features.find(row => row.id === feature.id).uses = uses;
		save.resources.push({id: "legacy", name, featureId: feature.id, ...uses}, {id: "manual", name, ...uses});
		const loaded = State.deserialize(JSON.stringify(save));
		for (const actor of [state, loaded]) {
			actor.recalculateResourceMaximums();
			expect(actor.getFeature(name).uses).toBeUndefined();
			expect(poolFor(actor, feature.id)).toBeUndefined();
		}
		expect(loaded.getResourcePoolSnapshot().find(r => r.id === "manual")).toMatchObject(uses);
	});
});
