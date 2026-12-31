import {readFileSync} from "node:fs";
import "./setup.js";
import "../../../js/parser.js";
import "../../../js/utils.js";
import "../../../js/hist.js";
import {CharacterSheetState} from "../../../js/charactersheet/charactersheet-state.js";
import {CharacterSheetClassUtils} from "../../../js/charactersheet/charactersheet-class-utils.js";
import {CharacterSheetLevelUp} from "../../../js/charactersheet/charactersheet-levelup.js";
import {CharacterSheetQuickBuild} from "../../../js/charactersheet/charactersheet-quickbuild.js";
import "../../../js/charactersheet/charactersheet-respec-engine.js";
import "../../../js/charactersheet/charactersheet-respec.js";
import {CharacterSheetExport} from "../../../js/charactersheet/charactersheet-export.js";

const read = file => JSON.parse(readFileSync(file, "utf8"));
const book = read("homebrew/TravelersGuidetoThelemar.json");
const spells = ["phb", "xphb", "tce"].flatMap(source => read(`data/spells/spells-${source}.json`).spell).concat(book.spell);
const spellLists = read("data/generated/gendata-spell-source-lookup.json").xphb;
const isDispel = spell => spell.name.toLowerCase() === "dispel magic";
const dispels = state => state.getSpellsKnown().filter(isDispel);
const actor = (classes, pool = spells) => {
	const state = new CharacterSheetState();
	state.setClassCatalog(classes);
	state.setSpellData(pool);
	return state;
};
const reload = (state, classes, pool) => {
	const exported = CharacterSheetExport.prototype._getCharacterExportData.call({_page: {getState: () => state}, _state: state});
	const loaded = actor(classes, pool);
	loaded.fromJSON(JSON.parse(JSON.stringify(exported)));
	return loaded;
};
const cases = [
	["Paladin", "Oath of Inquisition", "innate", 9],
	["Sorcerer", "Clockwork Sorcery", "prepared", 5],
	["Wizard", "Abjurer", "prepared", 10],
];

async function catalog (name, sub) {
	const site = read(`data/class/class-${name.toLowerCase()}.json`);
	const child = MiscUtil.copyFast(book.subclass.find(sc => sc.className === name && sc.classSource === "TGTT"
		&& sc.source === "TGTT" && (sc.name || sc._copy?.name) === sub));
	const subclasses = [...site.subclass, child];
	if (child._copy) {
		expect(child._copy.source).toBe("XPHB");
		await DataUtil.subclass.pMergeCopy(subclasses, child, {brewContext: {copyCaches: new Map()}});
	}
	expect(child).toMatchObject({name: sub, className: name, source: "TGTT", classSource: "TGTT"});
	const cls = {...book.class.find(c => c.name === name && c.source === "TGTT"), subclasses};
	return {cls, child};
}

function pageFor (state, cls, picks = []) {
	// The State catalog stays complete; the progression picker only needs
	// both printings and the other selections it validates.
	const options = [...picks, ...spells.filter(s => isDispel(s) && !picks.some(p => isDispel(p) && p.source === s.source))];
	return {
		getState: () => state,
		getClasses: () => [cls],
		getClassFeatures: () => book.classFeature,
		getSubclassFeatures: () => book.subclassFeature,
		getOptionalFeatures: () => [],
		getSpells: () => spells,
		getFilteredSpellData: () => options,
		filterByAllowedSources: rows => rows,
		saveCharacter: async () => true,
		renderCharacter: () => {},
	};
}

// A changed subclass changes the legal spell options. Give Respec complete,
// legal player picks rather than overriding its validation of partial saves.
function addPlayerPicks (state, cls, tier) {
	const wizard = cls.name === "Wizard";
	const [key, sourceFeature] = wizard ? ["spellbookSpells", "Wizard Spellbook"]
		: cls.spellsKnownProgression ? ["knownSpells", "Spells Known"] : ["preparedSpells", "Prepared Spells"];
	const picks = spells.filter(s => s.source === "XPHB" && s.level === 1 && spellLists[s.name.toLowerCase()]?.class?.XPHB?.[cls.name]);
	const options = [];
	for (let level = 1; level <= tier; ++level) {
		const total = wizard ? 4 + 2 * level : (cls.spellsKnownProgression || cls.preparedSpellsProgression)[level - 1];
		const chosen = picks.splice(0, total - options.length);
		if (level === tier) chosen[chosen.length - 1] = spells.find(s => isDispel(s) && s.source === "XPHB");
		if (!chosen.length) continue;
		const history = chosen.map(({name, source, level}) => ({name, source, level}));
		state.updateLevelChoice(level, {[key]: history});
		for (const spell of history) {
			state.addSpell({...spell, sourceClass: cls.name, sourceFeature, inSpellbook: wizard}, false);
			options.push({...spell, classes: {fromClassList: [{name: cls.name, source: "XPHB"}]}});
		}
	}
	return options;
}

describe.each(cases)("TGTT %s / %s", (name, sub, category, tier) => {
	const owner = `${name}|TGTT|${sub}|TGTT`.toLowerCase();
	let cls, child, saved;
	beforeAll(async () => {
		({cls, child} = await catalog(name, sub));
		saved = {name: sub, shortName: child.shortName, source: "TGTT", additionalSpells: JSON.parse(JSON.stringify(child.additionalSpells))};
		const list = saved.additionalSpells[0][category][tier];
		expect(list).toContain("dispel magic|xphb");
		list[list.indexOf("dispel magic|xphb")] = "dispel magic|tgtt";
	});

	function start (level, subclass = saved, pool = spells) {
		const state = actor([cls], pool);
		state.addClass({name, source: "TGTT", level, subclass, casterProgression: cls.casterProgression, spellcastingAbility: cls.spellcastingAbility});
		for (let i = 1; i <= level; ++i) {
			state.recordLevelChoice({
				level: i, class: {name, source: "TGTT"}, classLevel: i, choices: i === 3 ? {subclass: {name: sub, source: "TGTT", shortName: child.shortName}} : {},
			});
		}
		return state;
	}

	function expectNew (state) {
		expect(dispels(state)).toEqual([expect.objectContaining({
			source: "XPHB",
			level: 3,
			prepared: true,
			alwaysPrepared: true,
			subclassSpellGrantOwners: [expect.objectContaining({key: owner})],
		})]);
		expect(CharacterSheetClassUtils.countPreparedSpells(state.getSpellsKnown()).current).toBe(0);
		if (name === "Wizard") expect(state.getSpellsKnown()).toContainEqual(expect.objectContaining({name: "Counterspell", source: "TGTT"}));
	}

	test("new awards use the book's exact printing, including a saved future list at a multiclass boundary", () => {
		for (const pool of [spells, [...spells].reverse()]) {
			expectNew(start(tier, child, pool));
			const state = reload(start(tier - 1), [cls], pool);
			state.addClass({name: "Fighter", source: "PHB", level: 1});
			expect(dispels(state)).toEqual([]);
			state.levelUp(name);
			expectNew(state);
			expectNew(reload(state, [cls], [...pool].reverse()));
			expect(state.getClasses()[0].subclass.additionalSpells).toEqual(saved.additionalSpells);
		}
	});

	test("an installed previous book cannot hide the updated tier or change an earned printing", () => {
		const installed = {...child, additionalSpells: saved.additionalSpells};
		for (const subclasses of [[installed, child], [child, installed]]) {
			const parent = {...cls, subclasses};
			const state = reload(start(tier - 1), [parent]);
			state.levelUp(name);
			expectNew(state);
			expect(state.getClasses()[0].subclass.additionalSpells).toEqual(saved.additionalSpells);
			const grant = dispels(state)[0];
			grant.source = "PHB";
			expect(dispels(reload(state, [parent]))).toEqual([grant]);
		}

		const stale = reload(start(tier - 1), [{...cls, subclasses: [installed, {...child, classSource: "XPHB"}]}]);
		expect(() => stale.levelUp(name)).toThrow(/Dispel Magic.*XPHB/);
		expect(stale.getClasses()[0].level).toBe(tier - 1);
		expect(dispels(stale)).toEqual([]);
	});

	test("resumed Quick Build and Level Up award the same tier without changing the preview's live actor", async () => {
		const state = reload(start(tier - 1), [cls]);
		const page = pageFor(state, cls);
		const batch = new CharacterSheetQuickBuild(page);
		batch._resetSelections();
		batch._fromLevel = tier - 1;
		batch._targetLevel = tier;
		batch._classAllocations = [{className: name, classSource: "TGTT", currentLevel: tier - 1, targetLevel: tier}];
		batch._analyzeLevels();
		const preview = batch._getBatch({}, batch._getBatchKey());
		expectNew(preview.candidate);
		expect(dispels(state)).toEqual([]);
		await batch._applyQuickBuild();
		expectNew(reload(state, [cls]));

		const single = reload(start(tier - 1), [cls]);
		await new CharacterSheetLevelUp(pageFor(single, cls))._applyLevelUp({
			classEntry: single.getClasses()[0], classData: cls, newLevel: tier, selectedSubclass: child, newFeatures: [], hpMethod: "average",
		});
		expectNew(reload(single, [cls]));
		if (name === "Wizard") expect(single.getFeatures()).toContainEqual(expect.objectContaining({name: "Spell Breaker", source: "TGTT"}));
	});

	test("dropping the tier releases only its exact owner; earning it again uses the updated book", () => {
		const older = MiscUtil.copyFast(saved);
		const refs = older.additionalSpells[0][category][tier];
		refs[refs.indexOf("dispel magic|tgtt")] = "Dispel Magic|TGTT";
		const state = start(tier, older);
		dispels(state)[0].source = "PHB";
		expect(state.removeClassLastLevel(name, "TGTT")).toMatchObject({success: true});
		expect(dispels(state)).toEqual([]);
		state.levelUp(name);
		expectNew(state);
	});

	test("a shared player spell is restored on removal and only a new acquisition switches editions", () => {
		const state = start(tier - 1);
		state.addSpell({name: "Dispel Magic", source: "XPHB", level: 3, sourceClass: name, sourceFeature: "Spells Known"}, false);
		const player = JSON.parse(JSON.stringify(dispels(state)));
		state.levelUp(name);
		expectNew(state);
		state.setSubclass(name, null);
		expect(dispels(state)).toEqual(player);
		state.setSubclass(name, child);
		expectNew(state);
	});

	test.each(["PHB", "TGTT", "XPHB"])("keeps an earned %s row and its independent copies through a catalog change, progression and reload", async source => {
		const state = start(tier);
		const grant = dispels(state)[0];
		grant.source = source;
		state.addSpell({name: "Dispel Magic", source: source === "PHB" ? "XPHB" : "PHB", level: 3, sourceClass: name, sourceFeature: "Spells Known"});
		const innate = state.addInnateSpell({name: "Dispel Magic", source: "XPHB", level: 3, grantId: "feat", sourceFeature: "Independent", uses: 2});
		state.useInnateSpell(innate);
		const expected = JSON.parse(JSON.stringify(dispels(state)));
		const loaded = reload(state, [cls], [...spells].reverse());
		expect(dispels(loaded)).toEqual(expected);
		loaded.recoverResources("short");
		expect(dispels(loaded)).toEqual(expected);
		await new CharacterSheetLevelUp(pageFor(loaded, cls))._applyLevelUp({
			classEntry: loaded.getClasses()[0], classData: cls, newLevel: tier + 1, selectedSubclass: child, newFeatures: [], hpMethod: "average",
		});
		const result = reload(loaded, [cls]);
		expect(dispels(result)).toEqual(expected);
		expect(result.getInnateSpells().find(s => s.id === innate)).toMatchObject({uses: {current: 1, max: 2}});
	});

	test("legacy rows without a ledger or attributable owner are not adopted, replaced or duplicated on reopen", () => {
		const state = start(tier + 1);
		const grant = dispels(state)[0];
		grant.source = "PHB";
		delete grant.subclassSpellGrantOwners;
		delete grant.subclassSpellGrantOriginalMetadata;
		for (const key of ["sourceClassSource", "sourceFeature"]) {
			delete grant[key];
			const loaded = reload(state, [cls], [...spells].reverse());
			loaded.applyClassFeatureEffects();
			expect(dispels(loaded)).toEqual([grant]);
		}
	});

	test("a partial list cannot erase its earned grant or prevent a first unlock", () => {
		const partial = {...saved, additionalSpells: [{}]};
		const state = start(tier);
		const raw = state.toJson();
		raw.classes[0].subclass = partial;
		const [grant] = raw.spellcasting.spellsKnown.filter(isDispel);
		grant.source = "PHB";
		state.loadFromJson(raw);
		expect(dispels(state)).toEqual([grant]);
		const resumed = start(tier - 1, partial);
		resumed.levelUp(name);
		expect(dispels(resumed).map(s => s.source)).toEqual(["XPHB"]);
	});

	test("an incomplete save with no matching grant is not a new award; same-label owners stay distinct", () => {
		const state = start(tier);
		const raw = state.toJson();
		const [grant] = raw.spellcasting.spellsKnown.filter(isDispel);
		grant.source = "PHB";
		const foreign = {...grant,
			id: "foreign",
			source: "XPHB",
			sourceSubclassSource: "XPHB",
			subclassSpellGrantOwners: [{...grant.subclassSpellGrantOwners[0], key: `${name}|TGTT|${sub}|XPHB`.toLowerCase(), sourceSubclassSource: "XPHB"}]};
		raw.spellcasting.spellsKnown.push(foreign);
		state.loadFromJson(raw);
		expect(dispels(state)).toEqual([grant, foreign]);
		raw.spellcasting.spellsKnown = raw.spellcasting.spellsKnown.filter(s => s.id !== grant.id);
		state.loadFromJson(raw);
		state.levelUp(name);
		expect(dispels(state)).toEqual([foreign]);
	});

	test("missing XPHB cannot promote the first same-name printing on a detached level-up", () => {
		const state = start(tier - 1, saved, spells.filter(s => !isDispel(s) || s.source !== "XPHB"));
		const levelUp = new CharacterSheetLevelUp(pageFor(state, cls));
		expect(() => levelUp._buildLevelUpCandidate({
			classEntry: state.getClasses()[0], classData: cls, newLevel: tier, selectedSubclass: child, newFeatures: [],
		}, {})).toThrow(/Dispel Magic.*XPHB/);
		expect(() => state.levelUp(name)).toThrow(/Dispel Magic.*XPHB/);
		expect(state.getClassLevel(name)).toBe(tier - 1);
		expect(dispels(state)).toEqual([]);
		state.setSpellData(spells);
		state.levelUp(name);
		expectNew(state);
		expectNew(reload(state, [cls], spells.filter(s => s.source !== "XPHB")));
	});

	test("Respec cancel and undo keep the earned grant; leaving and rejoining earns the current one", async () => {
		const old = start(tier);
		dispels(old)[0].source = "PHB";
		const options = addPlayerPicks(old, cls, tier);
		const expected = JSON.parse(JSON.stringify(dispels(old)));
		const player = expected[1];
		const state = reload(old, [cls]);
		const other = {name: "Other", shortName: "Other", source: "TGTT", className: name, classSource: "TGTT", subclassFeatures: []};
		const page = pageFor(state, {...cls, subclasses: [...cls.subclasses, other]}, options);
		const editor = new CharacterSheetRespec({page, state});
		const engine = editor._engine;
		const stage = async next => {
			editor._state = engine.begin();
			const row = engine.state.getLevelHistoryEntry(3);
			await engine.stageCandidateMutation(() => editor._applySubclassChange(3, row, row.choices.subclass, next));
			expect(engine.getValidation().blockingErrors.map(e => [e.code, e.message])).toEqual([]);
		};
		await stage(child);
		expect(dispels(engine.state)).toEqual(expected);
		engine.cancel();
		await stage(other);
		expect(dispels(engine.state)).toEqual([player]);
		engine.cancel();
		expect(dispels(state)).toEqual(expected);
		await stage(other);
		await engine.apply();
		expect(dispels(state)).toEqual([player]);
		expect(await engine.undo()).toBe(true);
		expect(dispels(reload(state, [cls]))).toEqual(expected);
		await stage(other);
		await engine.apply();
		await stage(child);
		await engine.apply();
		expectNew(reload(state, [cls]));
		expect(dispels(state)[0]).toMatchObject({id: player.id, subclassSpellGrantOriginalMetadata: {values: {sourceFeature: player.sourceFeature}}});
		expect(await engine.undo()).toBe(true);
		expect(dispels(state)).toEqual([player]);
	});
});

test("copied TGTT Trickery and the original 2014 list retain their authored grants", async () => {
	const {cls, child} = await catalog("Cleric", "Trickery Domain");
	const state = actor([cls]);
	state.addClass({name: "Cleric", source: "TGTT", level: 5, subclass: child});
	expect(state.getSpellsKnown()).toEqual(expect.arrayContaining([
		expect.objectContaining({name: "Hypnotic Pattern", source: "XPHB"}),
		expect.objectContaining({name: "Nondetection", source: "TGTT"}),
	]));
	const classic = actor([], [...spells].reverse());
	classic.addClass({name: "Cleric", source: "PHB", level: 5, subclass: cls.subclasses.find(s => s.name === child.name && s.source === "PHB")});
	expect(dispels(classic)).toEqual([expect.objectContaining({source: "PHB"})]);
});

test("reconciling Spell Breaker does not grant a second printing or remove a previous prose grant or Wizard choice", async () => {
	const {cls, child} = await catalog("Wizard", "Abjurer");
	const state = actor([cls]);
	state.addClass({name: "Wizard", source: "TGTT", level: 9, subclass: child});
	const pick = state.getPendingSpellChoices().find(choice => choice.featureName === "Abjurer Spells" && choice.slotKey);
	state.fulfillSpellChoice(pick.id, spells.find(spell => spell.name === "Shield" && spell.source === "XPHB"));
	const remaining = state.getPendingSpellChoices().map(choice => choice.slotKey);
	state.levelUp("Wizard");
	const reconcile = target => CharacterSheetClassUtils.reconcileClassFeatures(target, {
		getClassData: () => cls,
		classFeatures: book.classFeature,
		subclassFeatures: book.subclassFeature,
	});
	const legacy = state.createDetachedCopy();
	legacy.addSpell({name: "Dispel Magic", source: "PHB", level: 1, sourceFeature: "Spell Breaker"});
	const oldSpells = JSON.parse(JSON.stringify(dispels(legacy)));
	reconcile(legacy);
	expect(dispels(reload(legacy, [cls]))).toEqual(oldSpells);

	reconcile(state);
	const loaded = reload(state, [cls]);
	expect(loaded.getFeatures()).toContainEqual(expect.objectContaining({name: "Spell Breaker", source: "TGTT"}));
	expect(dispels(loaded).map(spell => spell.source)).toEqual(["XPHB"]);
	expect(loaded.getSpellsKnown()).toContainEqual(expect.objectContaining({name: "Shield", source: "XPHB"}));
	expect(loaded.getPendingSpellChoices().map(choice => choice.slotKey)).toEqual(remaining);
});
