/** @jest-environment jsdom */
import {jest} from "@jest/globals";
import fs from "node:fs";
import "./setup.js";
import {grantSheetEditor} from "./sheetControlFixture.js";

MiscUtil.debounce = fn => fn;
globalThis.e_ = ({outer, tag = "div", clazz, txt} = {}) => {
	if (outer) {
		const template = document.createElement("template");
		template.innerHTML = outer.trim();
		return template.content.firstElementChild;
	}
	const el = document.createElement(tag);
	if (clazz) el.className = clazz;
	if (txt) el.textContent = txt;
	return el;
};
const {CharacterSheetState} = await import("../../../js/charactersheet/charactersheet-state.js");
const boot = jest.spyOn(window, "addEventListener").mockImplementation(() => {});
const {CharacterSheetPage} = await import("../../../js/charactersheet/charactersheet.js");
boot.mockRestore();
const {CharacterSheetQuickBuild} = await import("../../../js/charactersheet/charactersheet-quickbuild.js");
const {CharacterSheetBuilder} = await import("../../../js/charactersheet/charactersheet-builder.js");
const {CharacterSheetSpells} = await import("../../../js/charactersheet/charactersheet-spells.js");
const {CharacterSheetLevelUp} = await import("../../../js/charactersheet/charactersheet-levelup.js");
const {CharacterSheetClassUtils} = await import("../../../js/charactersheet/charactersheet-class-utils.js");
const reviewText = () => document.querySelector(".charsheet__progression-review")?.textContent;
const batchPicks = champion => ({
	subclasses: {Fighter_XPHB: champion},
	asi: {Fighter_4: {mode: "asi", abilityChoices: {con: 2}}},
	hpMethod: "roll",
	hpRolls: {Fighter_2: 9, Fighter_3: 7, Fighter_4: 8, Fighter_5: 3},
});
class FixtureBuilder extends CharacterSheetBuilder {
	_init () {}
	_renderCurrentStep () {}
	_goToStep () {}
}

function setup ({level = 1, legacy = false} = {}) {
	const page = new CharacterSheetPage();
	const state = page.getState();
	const cls = {name: "Fighter", source: "XPHB"};
	const champion = {name: "Champion", shortName: "Champion", source: "XPHB", className: "Fighter", classSource: "XPHB", subclassFeatures: []};
	const fighter = {
		...cls,
		hd: {number: 1, faces: 10},
		subclasses: [champion],
		classFeatures: [
			"Second Wind|Fighter|XPHB|1", "Action Surge|Fighter|XPHB|2",
			{classFeature: "Fighter Subclass|Fighter|XPHB|3", gainSubclassFeature: true},
			"Ability Score Improvement|Fighter|XPHB|4", "Extra Attack|Fighter|XPHB|5",
		],
	};
	const roster = [];
	state.setSetting("thelemar_asiFeat", false);
	if (level) {
		state.setId("hero");
		state.addClass({...cls, level, subclass: level >= 3 ? champion : null});
		if (!legacy) for (let i = 1; i <= level; ++i) state.recordLevelChoice({level: i, class: cls, classLevel: i});
		state.addFeature({name: "Second Wind", className: cls.name, classSource: cls.source, source: cls.source, level: 1});
		state.setSecondWindUsesRemaining(1);
		state.addResource({name: "Unrelated", max: 5, current: 2, recharge: "short"});
		state.recalculateHp({syncCurrent: true});
		state.setCurrentHp(7);
		roster.push(state.toJson());
	}
	Object.assign(page, {
		_classes: [fighter],
		_subclasses: [champion],
		_classFeatures: [],
		_subclassFeatures: [],
		_currentCharacterId: level ? state.getId() : null,
		_savedCharacters: MiscUtil.copyFast(roster),
		_readActiveCharacterMirror: () => null,
		_readCharacterDeletionMarker: () => null,
		_writeActiveCharacterMirror: jest.fn(),
		_clearActiveCharacterMirror: jest.fn(),
		_updateCharacterDropdown: jest.fn(),
		_updateSaveIndicator: jest.fn(),
		_setCharacterUrl: jest.fn(),
		_updateTabVisibility: jest.fn(),
		_renderCharacter: jest.fn(),
		_rememberCharacter: jest.fn(),
		_pLoadCharacters: jest.fn(),
		switchToTab: jest.fn(),
		getFilteredSpellData: () => [],
		filterByAllowedSources: rows => rows,
		getFeats: () => [{name: "Alert", source: "PHB", entries: []}],
		getRaces: () => [{name: "Dwarf", source: "PHB"}],
		getBackgrounds: () => [{name: "Outlander", source: "PHB"}],
	});
	grantSheetEditor(page);
	page._activeCharacterRecord = page._savedCharacters[0];
	page._spells = new CharacterSheetSpells(page, {isHeadless: true});
	page._quickBuild = new CharacterSheetQuickBuild(page);
	page._builder = new FixtureBuilder(page);
	StorageUtil.pGet = jest.fn(async () => MiscUtil.copyFast(roster));
	StorageUtil.pSet = jest.fn(async (key, value) => {
		expect(key).toBe("charsheet-characters");
		roster.splice(0, roster.length, ...MiscUtil.copyFast(value));
	});
	jest.spyOn(JqueryUtil, "doToast");
	jest.spyOn(InputUiUtil, "pGetUserBoolean");
	jest.spyOn(page, "renderCharacter");
	RollerUtil.randomise = jest.fn();
	return {page, state, roster, fighter, champion, qb: page._quickBuild};
}

async function review ({qb}, target, selections = {}) {
	await qb.showQuickBuild();
	qb._targetLevel = target;
	qb._updateClassAllocations();
	Object.assign(qb._selections, selections);
	await qb._nextStep();
	qb._goToStep(qb._steps.findIndex(step => step.id === "review"));
}

afterEach(() => {
	document.body.replaceChildren();
	document.body.className = "";
	jest.restoreAllMocks();
});

test("an earned class feat can require the feature from this level, not a future feature or another class's style", () => {
	const {page, qb, state} = setup();
	page.getFeats = () => [
		{name: "Archery", source: "XPHB", category: "FS", prerequisite: [{feature: ["Fighting Style"]}]},
		{name: "Future", source: "TST", category: "FS", prerequisite: [{feature: ["Extra Attack"]}]},
		{name: "Restricted", source: "TST", category: "FS", prerequisite: [{feature: ["Fighting Style"], level: 7}]},
		{name: "Other Class", source: "TST", category: "FS:P"},
	];
	jest.spyOn(CharacterSheetPage, "getHoverLink").mockImplementation((page, name) => name);
	const content = document.createElement("div");
	const grant = {progressionName: "Fighting Style", category: ["FS", "FS:R"], count: 1};
	qb._renderClassFeatProgressionStep(content, [{
		className: "Ranger",
		classSource: "XPHB",
		classLevel: 2,
		characterLevel: 3,
		features: [{name: "Fighting Style"}],
		classFeatProgressionGains: [grant],
	}]);
	expect([...content.querySelectorAll(".charsheet__quickbuild-option strong")].map(el => el.textContent)).toEqual(["Archery"]);
	content.querySelector(".charsheet__quickbuild-option").click();
	expect(qb._selections.classFeatProgression.Ranger_2[0].feat.name).toBe("Archery");
	expect(state.hasFeature("Fighting Style")).toBe(false);
	expect(state.getFeats()).toHaveLength(0);
});

test("the shared Builder and Level Up class picker respects explicitly listed subcategories", () => {
	const {page} = setup();
	page.getFeats = () => [
		{name: "Archery", source: "XPHB", category: "FS"},
		{name: "Blessed Warrior", source: "XPHB", category: "FS:P"},
		{name: "Druidic Warrior", source: "XPHB", category: "FS:R"},
	];
	const levelUp = new CharacterSheetLevelUp(page);
	const offered = category => {
		const host = document.createElement("div");
		levelUp._renderOptFeatureFeatProgressionPicker({_isClassFeatProgression: true, _progressionFeats: []}, [
			{progressionName: "Fighting Style", category, count: 1},
		], host);
		return [...host.querySelectorAll("option")].map(el => el.value).filter(Boolean);
	};
	expect(offered(["FS"])).toEqual(["Archery|XPHB"]);
	expect(offered(["FS", "FS:R"])).toEqual(["Archery|XPHB", "Druidic Warrior|XPHB"]);
});

test("repeated Review and cancellation never roll, alter the actor, change the picks or stage a write", async () => {
	const fixture = setup();
	const {state, qb, champion, page} = fixture;
	const original = JSON.stringify(state._data);
	const picks = batchPicks(champion);
	const input = JSON.stringify(picks);
	// The test UID shim also uses Math.random; separate ID creation from HP dice.
	let id = 0;
	jest.spyOn(CryptUtil, "uid").mockImplementation(() => `generated-${++id}`);
	const random = jest.spyOn(Math, "random");
	await review(fixture, 5, picks);
	for (let i = 0; i < 2; ++i) {
		qb._renderCurrentStep();
		document.querySelector(".charsheet__progression-review summary").click();
		expect(reviewText()).toContain("HP 7/10 → 42/42");
		expect(reviewText()).toContain("Second Wind 1/2 → 1/3");
		expect(reviewText()).toContain("Unrelated stays 2/5");
		expect(reviewText()).toMatch(/Level 3: Fighter \[XPHB\] 3.*Champion \[XPHB\].*Level 4: Fighter \[XPHB\] 4.*Constitution 10 → 12.*Level 5: Fighter \[XPHB\] 5.*Gain Extra Attack/);
	}
	InputUiUtil.pGetUserBoolean.mockResolvedValueOnce(true);
	await qb._closeWizard();
	await qb._nextStep();
	expect(qb.isActive).toBe(false);
	expect(JSON.stringify(state._data)).toBe(original);
	expect(JSON.stringify(picks)).toBe(input);
	expect(globalThis.__csState).toBe(state);
	expect(RollerUtil.randomise).not.toHaveBeenCalled();
	expect(random).not.toHaveBeenCalled();
	expect(StorageUtil.pSet).not.toHaveBeenCalled();
	expect(page.renderCharacter).not.toHaveBeenCalled();
});

test("matched ordinary and batched Fighter levels retain the same grants, owners, rolls and spent pools through reload", async () => {
	const ordinary = setup();
	const {fighter, champion} = ordinary;
	const levelUp = new CharacterSheetLevelUp(ordinary.page);
	const picks = batchPicks(champion);
	for (let newLevel = 2; newLevel <= 5; ++newLevel) {
		RollerUtil.randomise.mockReturnValueOnce(picks.hpRolls[`Fighter_${newLevel}`]);
		await levelUp._applyLevelUp({
			classEntry: ordinary.state.getClasses()[0],
			classData: fighter,
			newLevel,
			newFeatures: CharacterSheetClassUtils.getLevelFeatures(fighter, newLevel, null),
			selectedSubclass: newLevel === 3 ? champion : null,
			asiChoices: newLevel === 4 ? {con: 2} : {},
			hpMethod: "roll",
		});
	}
	expect(StorageUtil.pSet).toHaveBeenCalledTimes(4);
	const project = actor => ({
		features: actor.getFeatures().map(f => CharacterSheetClassUtils.getSourceAwareFeatureOwnerUid(f)).sort(),
		history: actor.getLevelHistory().map(row => ({
			level: row.level,
			cls: row.class,
			classLevel: row.classLevel,
			roll: row.choices.hpRoll,
			owners: row.decisions.filter(d => d.status === "resolved").map(d => d.semanticKey).sort(),
		})),
		hp: actor.getHp(),
		uses: actor.getResourcePoolSnapshot().map(({name, current, max}) => ({name, current, max})),
	});
	const expected = project(ordinary.state);
	expect(expected.history[2].owners).toContain("fighter|xphb:cl3:subclass:subclass:slot0");
	expect(expected.history[3].owners).toContainEqual(expect.stringMatching(/asi/i));
	const batch = setup();
	await review(batch, 5, batchPicks(batch.champion));
	await batch.qb._nextStep();
	expect(StorageUtil.pSet).toHaveBeenCalledTimes(1);
	expect(RollerUtil.randomise).not.toHaveBeenCalled();
	for (const actor of [batch.state, CharacterSheetState.deserialize(JSON.stringify(batch.roster[0]))]) {
		expect(project(actor)).toEqual(expected);
		expect(actor.getFeatureCalculations().extraAttackCount).toBe(2);
		expect(actor.getHp()).toMatchObject({current: 42, max: 42});
		expect(actor.getFeature("Second Wind").uses).toMatchObject({current: 1, max: 3});
		expect(actor.useSecondWind()).toBe(true);
		expect(actor.useSecondWind()).toBe(false);
		actor.recoverResources("short");
		expect(actor.getFeature("Second Wind").uses.current).toBe(1);
	}
});

test("a spent Gnoll mark stays spent in Review, single and batched advancement and the saved roster", async () => {
	const gnoll = JSON.parse(fs.readFileSync("homebrew/TravelersGuidetoThelemar.json", "utf8")).race.find(r => r.name === "Gnoll");
	for (const batch of [false, true]) {
		const fixture = setup({level: 4});
		const {state, page, fighter, qb, roster} = fixture;
		state.setRace(gnoll);
		CharacterSheetClassUtils.updateRacialFeatures(state, page);
		const mark = state.getFeature("Thrill of the Hunt");
		const pool = state.getResourcePoolSnapshot().find(r => r.featureId === mark.id);
		expect(state.spendResourceUse(pool.id).ok).toBe(true);
		roster[0] = state.toJson();
		page._savedCharacters = MiscUtil.copyFast(roster);
		page._activeCharacterRecord = page._savedCharacters[0];
		if (batch) {
			await review(fixture, 5, {hpMethod: "average"});
			expect(reviewText()).toContain("Thrill of the Hunt stays 0/1");
			expect(StorageUtil.pSet).not.toHaveBeenCalled();
			await qb._nextStep();
		} else {
			await new CharacterSheetLevelUp(page)._applyLevelUp({
				classEntry: state.getClasses()[0],
				classData: fighter,
				newLevel: 5,
				newFeatures: CharacterSheetClassUtils.getLevelFeatures(fighter, 5, null),
				hpMethod: "average",
			});
		}
		expect(StorageUtil.pSet).toHaveBeenCalledTimes(1);
		for (const actor of [state, CharacterSheetState.deserialize(JSON.stringify(roster[0]))]) {
			expect(actor.getProficiencyBonus()).toBe(3);
			expect(actor.getResourcePoolSnapshot().find(r => r.id === pool.id)).toMatchObject({featureId: mark.id, max: 1, current: 0, issues: []});
			expect(actor.spendResourceUse(pool.id).ok).toBe(false);
		}
	}
});

test("choosing Champion removes the step, not its resolved level-three owner", async () => {
	const {qb, roster} = setup();
	await qb.showQuickBuild();
	qb._targetLevel = 3;
	qb._updateClassAllocations();
	await qb._nextStep();
	document.querySelector("[name=qb-subclass-Fighter_XPHB]").click();
	await qb._nextStep();
	expect(qb._steps.some(step => step.id === "subclass")).toBe(false);
	await qb._nextStep();
	await qb._nextStep();
	const loaded = CharacterSheetState.deserialize(JSON.stringify(roster[0]));
	const owners = loaded.getLevelHistory().flatMap(row => row.decisions.filter(d => d.type === "subclass" && d.status === "resolved"));
	expect(owners).toEqual([expect.objectContaining({
		semanticKey: "fighter|xphb:cl3:subclass:subclass:slot0",
		selection: expect.objectContaining({name: "Champion", source: "XPHB"}),
	})]);
});

test("a named subclass choice is acquired once at its own class level, not at character level three or again later", async () => {
	const {page, qb, roster} = setup();
	const divine = {
		name: "Divine Soul",
		shortName: "Divine Soul",
		source: "XGE",
		className: "Sorcerer",
		classSource: "TGTT",
		subclassFeatures: [],
		additionalSpells: [{name: "Good", known: {"_": ["cure wounds|phb"]}}],
	};
	const sorcerer = {
		name: "Sorcerer",
		source: "TGTT",
		hd: {faces: 6},
		subclasses: [divine],
		classFeatures: [{classFeature: "Origin|Sorcerer|TGTT|3", gainSubclassFeature: true}, "Ability Score Improvement|Sorcerer|TGTT|4"],
	};
	page._classes.push(sorcerer);
	page._subclasses.push(divine);
	await qb.showQuickBuild();
	qb._targetLevel = 5;
	qb._classAllocations.push({className: "Sorcerer", classSource: "TGTT", classData: sorcerer, currentLevel: 0, targetLevel: 4});
	qb._selections.subclasses.Sorcerer_TGTT = divine;
	qb._selections.subclassChoices.Sorcerer_TGTT = {name: "Good", key: "good"};
	qb._selections.asi.Sorcerer_4 = {mode: "asi", abilityChoices: {cha: 2}};
	await qb._nextStep();
	qb._goToStep(qb._steps.length - 1);
	expect(reviewText()).toContain("Level 4: Sorcerer [TGTT] 3Divine Soul [XGE]: Good");
	await qb._nextStep();
	const loaded = CharacterSheetState.deserialize(JSON.stringify(roster[0]));
	const owners = loaded.getLevelHistory().flatMap(row => row.decisions.filter(d => ["subclass", "subclassChoice"].includes(d.type) && d.status === "resolved"));
	expect(owners).toHaveLength(2);
	for (const owner of owners) expect(owner).toMatchObject({characterLevel: 4, classLevel: 3, className: "Sorcerer", classSource: "TGTT"});
	expect(owners.find(d => d.type === "subclassChoice").selection).toMatchObject({key: "good"});
	expect(loaded.getLevelHistory().filter(row => row.choices.subclassChoice).map(row => row.level)).toEqual([4]);
});

test("ordered multiclass gains keep class level distinct from character level and match ordinary grants", async () => {
	const patron = {name: "Beacon", shortName: "Beacon", source: "TST", className: "Warlock", classSource: "PHB", subclassFeatures: []};
	const warlock = {
		name: "Warlock",
		source: "PHB",
		hd: {number: 1, faces: 8},
		classFeatures: [{classFeature: "Patron|Warlock|PHB|1", gainSubclassFeature: true}, "Pact Magic|Warlock|PHB|1"],
		subclasses: [patron],
		casterProgression: "pact",
		spellcastingAbility: "cha",
		proficiency: ["wis", "cha"],
		multiclassing: {proficienciesGained: {armor: ["light"], weapons: ["simple"]}},
	};
	const create = () => {
		const fixture = setup();
		fixture.page._classes.push(warlock);
		fixture.page._subclasses.push(patron);
		fixture.state.addSaveProficiency("str");
		return fixture;
	};
	const project = actor => ({
		classes: actor.getClasses().map(({name, source, level, subclass}) => [name, source, level, subclass?.name]),
		owners: actor.getLevelHistory().flatMap(row => row.decisions.filter(d => d.status === "resolved").map(d => d.semanticKey)).sort(),
		grants: actor.getFeatures().map(f => CharacterSheetClassUtils.getSourceAwareFeatureOwnerUid(f)).sort(),
		profs: actor.getLevelHistory().at(-1).choices.multiclassProficiencies,
		hp: actor.getHp(),
		pact: actor.getPactSlots(),
	});
	const ordinary = create();
	const levelUp = new CharacterSheetLevelUp(ordinary.page);
	await levelUp._applyLevelUp({
		classData: ordinary.fighter,
		classEntry: ordinary.state.getClasses()[0],
		newLevel: 2,
		newFeatures: CharacterSheetClassUtils.getLevelFeatures(ordinary.fighter, 2, null),
		hpMethod: "average",
	});
	await levelUp._applyLevelUp({classData: warlock, isMulticlass: true, selectedSubclass: patron, features: [], hpMethod: "average"});
	const expected = project(ordinary.state);
	const {qb, state, roster} = create();
	await qb.showQuickBuild();
	qb._targetLevel = 3;
	qb._classAllocations[0].targetLevel = 2;
	qb._classAllocations.push({className: "Warlock", classSource: "PHB", classData: warlock, currentLevel: 0, targetLevel: 1});
	qb._selections.subclasses.Warlock_PHB = patron;
	await qb._nextStep();
	qb._goToStep(qb._steps.length - 1);
	expect(reviewText()).toMatch(/Level 2: Fighter \[XPHB\] 2.*Level 3: Warlock \[PHB\] 1.*Beacon \[TST\].*Gain Light armor/);
	expect(reviewText()).toContain("Level 1 Pact slots none → 1/1");
	await qb._nextStep();
	expect(StorageUtil.pSet).toHaveBeenCalledTimes(1);
	expect(roster[0].levelHistory.at(-1)).toMatchObject({level: 3, classLevel: 1, class: {name: "Warlock", source: "PHB"}});
	expect(project(state)).toEqual(expected);
	expect(state.hasArmorProficiency("Light armor")).toBe(true);
	expect(state.hasSaveProficiency("str")).toBe(true);
	expect(state.hasSaveProficiency("cha")).toBe(false);
});

test("an exception at the middle award leaves the entire draft retryable; invalid picks return to their step", async () => {
	const fixture = setup();
	const {qb, champion, state} = fixture;
	const original = JSON.stringify(state._data);
	const update = CharacterSheetClassUtils.updateClassResources;
	const fault = jest.spyOn(CharacterSheetClassUtils, "updateClassResources").mockImplementation((...args) => {
		if (args[2] === 3) throw new Error("Broken level 3 rules");
		return update(...args);
	});
	await review(fixture, 5, batchPicks(champion));
	await qb._nextStep();
	expect(fault.mock.calls.map(args => args[2])).toEqual([2, 3, 2, 3]);
	expect(document.querySelector("#quickbuild-content").textContent).toContain("Level 3: Fighter [XPHB] 3: Broken level 3 rules");
	expect(qb.isActive).toBe(true);
	expect(JSON.stringify(state._data)).toBe(original);
	expect(StorageUtil.pSet).not.toHaveBeenCalled();
	fault.mockRestore();
	qb._selections.asi.Fighter_4.abilityChoices.con = 1;
	await qb._nextStep();
	expect(qb._steps[qb._currentStep].id).toBe("asi");
	expect(qb._selections.hpRolls.Fighter_4).toBe(8);
	expect(StorageUtil.pSet).not.toHaveBeenCalled();
	qb._selections.asi.Fighter_4.abilityChoices.con = 2;
	qb._goToStep(qb._steps.length - 1);
	await qb._nextStep();
	expect(state.getHp().max).toBe(42);
	expect(StorageUtil.pSet).toHaveBeenCalledTimes(1);
});

test("the last picker can cancel after skill, spell and scribing choices; a refused write reuses the finished candidate", async () => {
	const fixture = setup();
	const {page, state, qb} = fixture;
	state.addPendingFeatureChoice({featureName: "Training", kind: "skill", options: ["history", "arcana"]});
	state.addPendingSpellChoice({featureName: "Study", filter: "level=1"});
	state.setScribingClass("Wizard");
	state.setPendingScribingPicks(1);
	const original = JSON.stringify(state._data);
	const spell = {name: "Spark", source: "PHB", level: 1, school: "V"};
	page._pPickFeatureChoice = jest.fn(async () => "history");
	page._spells.showFilteredSpellPicker = jest.fn(async (choice, pick) => pick(spell));
	page._spells._pShowScribingSpellPicker = jest.fn(async () => ({...spell, name: "Glow"}));
	const seen = [];
	page.reconcileFeatureCompanionGrants = jest.fn(async ({state: candidate, onCancel}) => {
		seen.push(candidate);
		if (seen.length === 1) onCancel();
	});
	const commit = jest.spyOn(page, "pCommitCharacterCandidate");
	await review(fixture, 2, {hpMethod: "roll", hpRolls: {Fighter_2: 9}});
	await qb._nextStep();
	expect(page.reconcileFeatureCompanionGrants).toHaveBeenCalledWith(expect.objectContaining({
		state: seen[0],
		reason: "quickBuildFinalization",
		allowPrompt: true,
	}));
	expect(seen[0]).not.toBe(state);
	expect(seen[0].getSkillProficiency("history")).toBe(1);
	expect(seen[0].getSpells().map(s => s.name)).toContain("Spark");
	expect(seen[0].getScribingSpellbook().map(s => s.name)).toEqual(["Glow"]);
	expect(JSON.stringify(state._data)).toBe(original);
	expect(qb.isActive).toBe(true);
	expect(commit).not.toHaveBeenCalled();
	expect(StorageUtil.pSet).not.toHaveBeenCalled();
	StorageUtil.pSet.mockRejectedValueOnce(new Error("quota"));
	await qb._nextStep();
	expect(reviewText()).toContain("Gain History proficiency");
	expect(JSON.stringify(state._data)).toBe(original);
	await qb._nextStep();
	expect(commit).toHaveBeenCalledTimes(2);
	expect(commit.mock.calls[1][0].candidate).toBe(seen[1]);
	expect(seen).toHaveLength(2);
	expect(state.getSkillProficiency("history")).toBe(1);
	expect(state.getLevelHistory()[1].choices.hpRoll).toBe(9);
	expect(state.getHp().max).toBe(19);
});

test.each(["close", "actor", "inputs"])("a pending choice cannot commit after a change to %s", async change => {
	const fixture = setup();
	const {page, state, qb} = fixture;
	state.addPendingFeatureChoice({featureName: "Training", kind: "skill", options: ["history", "arcana"]});
	const original = JSON.stringify(state._data);
	let resolve;
	page._pPickFeatureChoice = () => new Promise(done => { resolve = done; });
	await review(fixture, 2);
	const pending = qb._nextStep();
	if (change === "close") await qb._closeWizard({force: true});
	if (change === "actor") page._characterLoadGeneration++;
	if (change === "inputs") qb._selections.hpRolls.Fighter_2 = 8;
	resolve("history");
	await pending;
	expect(JSON.stringify(state._data)).toBe(original);
	expect(StorageUtil.pSet).not.toHaveBeenCalled();
	expect(page.renderCharacter).not.toHaveBeenCalled();
	await qb._closeWizard({force: true});
});

test("a loss after late picks pauses above Review and changing the draft invalidates the prepared result", async () => {
	const fixture = setup();
	const {page, state, qb} = fixture;
	const resource = actor => actor.getResourcePoolSnapshot().find(row => row.name === "Unrelated");
	page.reconcileFeatureCompanionGrants = jest.fn(async ({state: candidate}) => {
		candidate.setResourceCurrent(resource(candidate).id, 1);
	});
	InputUiUtil.pGetUserBoolean.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
	await review(fixture, 2);
	await qb._nextStep();
	expect(InputUiUtil.pGetUserBoolean).toHaveBeenCalledWith(expect.objectContaining({zIndex: 10002, htmlDescription: expect.stringContaining("Unrelated 2/5 → 1/5")}));
	expect(resource(state).current).toBe(2);
	expect(StorageUtil.pSet).not.toHaveBeenCalled();
	qb._selections.hpMethod = "roll";
	qb._selections.hpRolls.Fighter_2 = 8;
	qb._renderCurrentStep();
	await qb._nextStep();
	expect(page.reconcileFeatureCompanionGrants).toHaveBeenCalledTimes(2);
	expect(state.getHp().max).toBe(18);
	expect(resource(state).current).toBe(1);
	expect(StorageUtil.pSet).toHaveBeenCalledTimes(1);
});

test.each(["render", "unpublished"])("a committed %s warning closes Finish without replay", async reason => {
	const fixture = setup();
	const {page, state, qb, roster} = fixture;
	if (reason === "render") page.renderCharacter.mockImplementation(() => { throw new Error("refresh failed"); });
	else {
		const persist = StorageUtil.pSet.getMockImplementation();
		StorageUtil.pSet.mockImplementationOnce(async (...args) => {
			await persist(...args);
			page._characterLoadGeneration++;
		});
	}
	await review(fixture, 2);
	await qb._nextStep();
	await qb._nextStep();
	expect(qb.isActive).toBe(false);
	expect(StorageUtil.pSet).toHaveBeenCalledTimes(1);
	expect(roster[0].levelHistory).toHaveLength(2);
	expect(state.getTotalLevel()).toBe(reason === "render" ? 2 : 1);
	expect(JqueryUtil.doToast).toHaveBeenCalledWith(expect.objectContaining({type: "warning"}));
	expect(JqueryUtil.doToast).not.toHaveBeenCalledWith(expect.objectContaining({type: "success"}));
});

test("legacy import keeps unknown prior rolls unknown and uses the same ledger for preview and exported reload", async () => {
	const fixture = setup({level: 3, legacy: true});
	const {state, qb, champion} = fixture;
	const legacy = state.toJson();
	delete legacy.levelHistory;
	state.loadFromJson(legacy);
	await review(fixture, 5, batchPicks(champion));
	expect(reviewText()).toContain("Missing earlier levels");
	expect(reviewText()).toContain("HP 7/22 → 38/38");
	await qb._nextStep();
	const loaded = CharacterSheetState.deserialize(JSON.stringify(state.toJson()));
	expect(loaded.getLevelHistory().map(row => row.choices.hpRoll)).toEqual([undefined, undefined, undefined, 8, 3]);
	expect(loaded.getHp()).toMatchObject({current: 38, max: 38});
});

test("a refused Fighter 1 → 2 write leaves Review, live state and storage intact; retry and double Finish commit once", async () => {
	const fixture = setup();
	const {page, state, roster, qb} = fixture;
	const original = JSON.stringify(state._data);
	await review(fixture, 2);
	StorageUtil.pSet.mockRejectedValueOnce(new Error("quota"));
	await qb._nextStep();
	expect({open: qb.isActive, live: state.getTotalLevel(), stored: roster[0].classes[0].level}).toEqual({open: true, live: 1, stored: 1});
	expect(JSON.stringify(state._data)).toBe(original);
	expect(page._writeActiveCharacterMirror).not.toHaveBeenCalled();
	expect(page.renderCharacter).not.toHaveBeenCalled();
	expect(JqueryUtil.doToast).not.toHaveBeenCalledWith(expect.objectContaining({type: "success"}));
	expect(document.querySelector("#quickbuild-next").disabled).toBe(false);
	await Promise.all([qb._nextStep(), qb._nextStep()]);
	expect(qb.isActive).toBe(false);
	expect(StorageUtil.pSet).toHaveBeenCalledTimes(2);
	expect(roster[0].levelHistory).toHaveLength(2);
	expect(state.getFeature("Action Surge")).toBeTruthy();
	expect(page.renderCharacter).toHaveBeenCalledTimes(1);
});

test("ordinary Builder persists its own first level; stale delayed handoffs cannot attach to another activation", async () => {
	const {page, state, fighter, roster, qb} = setup({level: 0});
	page._createNewCharacter();
	grantSheetEditor(page);
	const builder = page._builder;
	builder._selectedClass = fighter;
	builder._currentStep = 3;
	builder._quickBuildTargetLevel = 2;
	builder._selectedSkills = ["Athletics"];
	await builder._applyCurrentStep();
	const launch = await builder._finishCharacterCore();
	expect(StorageUtil.pSet).toHaveBeenCalledTimes(1);
	expect(roster[0].levelHistory[0].choices.skills).toEqual(["Athletics"]);
	page._characterLoadGeneration++;
	await expect(qb.showFromBuilder(launch)).rejects.toThrow(/starting character changed/i);
	expect(qb.isActive).toBe(false);
	await qb.showFromBuilder({...launch, context: page.getCharacterCommitContext()});
	await qb._nextStep();
	await qb._nextStep();
	await qb._nextStep();
	expect(StorageUtil.pSet).toHaveBeenCalledTimes(2);
	expect(state.getSkillProficiency("athletics")).toBe(1);
	expect(roster[0].levelHistory.map(row => row.classLevel)).toEqual([1, 2]);
	expect(roster[0].levelHistory[0].choices.skills).toEqual(["Athletics"]);
});

test("switching during the Builder save cannot hand a different Fighter to Quick Build", async () => {
	const {page, fighter} = setup();
	const builder = page._builder;
	builder._selectedClass = fighter;
	builder._quickBuildTargetLevel = 2;
	const persist = StorageUtil.pSet.getMockImplementation();
	StorageUtil.pSet.mockImplementationOnce(async (...args) => {
		await persist(...args);
		page._characterLoadGeneration++;
	});
	await builder._finishCharacter();
	expect(StorageUtil.pSet).toHaveBeenCalledTimes(1);
	expect(page.switchToTab).not.toHaveBeenCalled();
	expect(JqueryUtil.doToast).not.toHaveBeenCalledWith(expect.objectContaining({type: "success"}));
});

test.each([false, true])("spawn save:%s uses the real Builder core and Quick Build without intermediate persistence", async save => {
	const {page, state, roster} = setup({level: 0});
	document.body.append(e_({outer: `<input id="builder-name-step">`}));
	jest.spyOn(console, "log").mockImplementation(() => {});
	const report = await page.spawn({
		classes: [{name: "Fighter", source: "XPHB", level: 5, subclass: "Champion", subclassSource: "XPHB"}],
		race: "Dwarf",
		background: "Outlander",
		seed: "non-persisting-review",
	}, {save});
	expect(report.toText()).not.toMatch(/did not validate|stalled/);
	expect(report.isClean).toBe(true);
	expect(state.getFeature("Extra Attack")).toBeTruthy();
	expect(state.getNumberOfAttacks()).toBe(2);
	expect(state.getSpawnMeta().seed).toBe("non-persisting-review");
	expect(StorageUtil.pSet).toHaveBeenCalledTimes(save ? 1 : 0);
	expect(roster).toHaveLength(save ? 1 : 0);
	if (save) expect(roster[0].spawn.seed).toBe("non-persisting-review");
	else {
		page._mirrorCurrentCharacterOnUnload();
		expect(await page._pSaveBeforeLeavingCharacter()).toBe(true);
		expect(page._writeActiveCharacterMirror).not.toHaveBeenCalled();
		expect(StorageUtil.pSet).not.toHaveBeenCalled();
	}
	expect(state.getLevelHistory()[0].choices.subclass).toBeUndefined();
	expect(state.getLevelHistory()[2].choices.subclass).toMatchObject({name: "Champion", source: "XPHB"});
});

test("temporary level 1 suppresses nested saves and unload without disabling the next ordinary draft", async () => {
	const {page, roster} = setup({level: 0});
	document.body.append(e_({outer: `<input id="builder-name-step">`}));
	page.processPendingFeatureChoices = async () => {
		page._mirrorCurrentCharacterOnUnload();
		await page.saveCharacter();
	};
	await page.spawner.spawn("fighter/1", {save: false});
	expect(page._state.getSpawnMeta().totalLevel).toBe(1);
	const temporary = page._currentCharacterId;
	await page._onCharacterSelect("");
	expect(page._writeActiveCharacterMirror).not.toHaveBeenCalled();
	expect(StorageUtil.pSet).not.toHaveBeenCalled();
	expect(page._currentCharacterId).not.toBe(temporary);
	expect(await page.saveCharacter()).toBe(true);
	expect(roster.map(row => row.id)).toEqual([page._currentCharacterId]);
});
