/** @jest-environment jsdom */
import {jest} from "@jest/globals";
import "./setup.js";
import {grantSheetEditor} from "./sheetControlFixture.js";

globalThis.e_ = ({outer, tag = "div", clazz, txt, val} = {}) => {
	if (outer) {
		const template = document.createElement("template");
		template.innerHTML = outer.trim();
		return template.content.firstElementChild;
	}
	const el = document.createElement(tag);
	if (clazz) el.className = clazz;
	if (txt) el.textContent = txt;
	if (val != null) el.value = val;
	return el;
};
globalThis.ee = (strings, ...values) => {
	const el = e_({outer: String.raw({raw: strings}, ...values.map((value, i) => value instanceof Node ? `<slot data-i="${i}"></slot>` : value))});
	el.querySelectorAll("slot[data-i]").forEach(slot => slot.replaceWith(values[slot.dataset.i]));
	return el;
};
HTMLElement.prototype.scrollIntoView = jest.fn();
MiscUtil.pDelay = async () => {};

const {CharacterSheetState} = await import("../../../js/charactersheet/charactersheet-state.js");
await import("../../../js/charactersheet/charactersheet-companion-rules.js");
const boot = jest.spyOn(window, "addEventListener").mockImplementation(() => {});
const {CharacterSheetPage} = await import("../../../js/charactersheet/charactersheet.js");
boot.mockRestore();
const {CharacterSheetLevelUp} = await import("../../../js/charactersheet/charactersheet-levelup.js");
const {CharacterSheetSpells} = await import("../../../js/charactersheet/charactersheet-spells.js");
const {CharacterSheetModal} = await import("../../../js/charactersheet/charactersheet-modal.js");
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const button = id => document.querySelector(`[data-testid="levelup-${id}"]`);
const reviewText = () => document.querySelector(".charsheet__progression-review")?.textContent;
const addCon = () => document.querySelector(".asi-plus[data-ability=con]").click();
const spell = {name: "Spark", level: 1, school: "V", source: "PHB"};
const pool = (actor, name) => actor.getResourcePoolSnapshot().filter(row => row.name === name);
const deferred = () => {
	let resolve;
	const promise = new Promise(done => { resolve = done; });
	return {resolve, promise};
};

function setup ({source = "XPHB", current = 1, level = 3, name = "Fighter"} = {}) {
	const page = new CharacterSheetPage();
	const state = new CharacterSheetState();
	const cls = {name, source};
	const classData = {...cls, classFeatures: [], hd: {number: 1, faces: name === "Fighter" ? 10 : 6}};
	state.setId("hero");
	state.setSetting("thelemar_asiFeat", false);
	state.addClass({...cls, level});
	for (let i = 1; i <= level; ++i) state.recordLevelChoice({level: i, class: cls, classLevel: i});
	if (name === "Fighter") {
		state.addFeature({name: "Second Wind", className: name, classSource: source, source, level: 1});
		state.setSecondWindUsesRemaining(current);
	}
	state.addResource({name: "Unrelated", max: 5, current: 2, recharge: "short"});
	state.recalculateHp({syncCurrent: true});
	state.setCurrentHp(7);
	const roster = [state.toJson()];
	Object.assign(page, {
		_state: state,
		_classes: [classData],
		_currentCharacterId: state.getId(),
		_savedCharacters: MiscUtil.copyFast(roster),
		_readActiveCharacterMirror: () => null,
		_readCharacterDeletionMarker: () => null,
		_updateCharacterDropdown: jest.fn(),
		_updateSaveIndicator: jest.fn(),
		_setCharacterUrl: jest.fn(),
		getFilteredSpellData: () => [spell],
		saveCharacter: jest.fn(async () => false),
		renderCharacter: jest.fn(),
		showDiceResult: jest.fn(),
		pAnimateDamageDice: jest.fn(async () => {}),
	});
	grantSheetEditor(page);
	page._spells = new CharacterSheetSpells(page, {isHeadless: true});
	page._spells._renderSpellList = jest.fn();
	StorageUtil.pGet = jest.fn(async () => MiscUtil.copyFast(roster));
	StorageUtil.pSet = jest.fn(async (key, value) => {
		expect(key).toBe("charsheet-characters");
		roster[0] = MiscUtil.copyFast(value[0]);
	});
	RollerUtil.randomise = jest.fn(() => 9);
	jest.spyOn(JqueryUtil, "doToast");
	jest.spyOn(InputUiUtil, "pGetUserBoolean");
	jest.spyOn(CharacterSheetModal, "pGetShow").mockImplementation(async opts => {
		const closed = deferred();
		const eleModalInner = e_();
		const eleModalFooter = e_();
		document.body.append(eleModalInner, eleModalFooter);
		const doClose = accepted => {
			opts.cbClose?.(accepted);
			closed.resolve([accepted]);
			eleModalInner.remove();
			eleModalFooter.remove();
		};
		return {eleModalInner, eleModalFooter, doClose, pGetResolved: () => closed.promise};
	});
	const levelUp = new CharacterSheetLevelUp(page);
	const choices = {classEntry: state.getClasses()[0], classData, newLevel: level + 1, asiChoices: {con: 2}, newFeatures: [], hpMethod: "average"};
	return {page, state, roster, levelUp, choices};
}

afterEach(() => {
	document.body.replaceChildren();
	document.body.className = "";
	jest.restoreAllMocks();
});

test("Finish keeps the actor and inputs intact on failed storage; retry uses the same HP die once", async () => {
	const {page, state, roster, levelUp} = setup();
	const original = JSON.stringify(state._data);
	StorageUtil.pSet.mockRejectedValueOnce(new Error("quota"));
	await levelUp.showLevelUp();
	expect(reviewText()).toContain("HP 7/22 → 28/28");
	button("finish").click();
	expect(document.activeElement.closest("[data-accordion-id=asi]")).not.toBeNull();
	expect(StorageUtil.pSet).not.toHaveBeenCalled();
	addCon();
	addCon();
	await tick();
	expect(reviewText()).toContain("HP 7/22 → 32/32");
	expect(reviewText()).not.toContain("Strength stays");
	button("hp-roll").click();
	await tick();
	expect(reviewText()).toContain("1d10 + 1 CON");
	expect(reviewText()).not.toContain("32/32");
	expect(RollerUtil.randomise).not.toHaveBeenCalled();
	button("finish").click();
	await tick();
	expect(JqueryUtil.doToast).not.toHaveBeenCalledWith(expect.objectContaining({type: "success"}));
	expect(RollerUtil.randomise).toHaveBeenCalledTimes(1);
	expect(JSON.stringify(state._data)).toBe(original);
	expect(button("finish")?.disabled).toBe(false);
	expect(page.renderCharacter).not.toHaveBeenCalled();
	expect(reviewText()).toContain("35/35");
	button("finish").click();
	button("finish")?.click();
	await tick();
	expect(RollerUtil.randomise).toHaveBeenCalledTimes(1);
	expect(StorageUtil.pSet).toHaveBeenCalledTimes(2);
	expect(roster[0].levelHistory).toHaveLength(4);
	expect(roster[0].levelHistory[3].choices.hpRoll).toBe(9);
	expect(state.getHp()).toMatchObject({current: 35, max: 35});
	expect(button("finish")).toBeNull();
	expect(page.renderCharacter).toHaveBeenCalledTimes(1);
	expect(InputUiUtil.pGetUserBoolean).not.toHaveBeenCalled();
});

test.each([
	["XPHB", 1, 2, 1, 3],
	["TGTT", 1, 2, 1, 3],
	["XPHB", 2, 2, 3, 3],
	["PHB", 1, 1, 1, 1],
])("%s Fighter 3 with %s uses left: review, stored owner, next use and recovery agree", async (source, current, oldMax, next, max) => {
	const {levelUp, state, roster} = setup({source, current});
	const original = JSON.stringify(state._data);
	await levelUp.showLevelUp();
	addCon();
	addCon();
	await tick();
	expect(JSON.stringify(state._data)).toBe(original);
	expect(globalThis.__csState).toBe(state);
	if (max !== oldMax) expect(reviewText()).toContain(`Second Wind ${current}/${oldMax} → ${next}/${max}`);
	expect(reviewText()).toContain("Unrelated stays 2/5");
	button("finish").click();
	await tick();
	expect(InputUiUtil.pGetUserBoolean).not.toHaveBeenCalled();
	expect(roster[0].features.find(row => row.name === "Second Wind").uses).toMatchObject({current: next, max});
	const loaded = CharacterSheetState.deserialize(JSON.stringify(roster[0]));
	for (const actor of [state, loaded]) {
		expect(pool(actor, "Second Wind")).toEqual([expect.objectContaining({current: next, max})]);
		expect(pool(actor, "Unrelated")[0].current).toBe(2);
		expect(actor.useSecondWind()).toBe(true);
		expect(pool(actor, "Second Wind")[0].current).toBe(next - 1);
		actor.recoverResources("short");
		expect(pool(actor, "Second Wind")[0].current).toBe(next);
		expect(actor.getFeature("Second Wind").uses.current).toBe(next);
	}
});

test.each([false, true])("HP uses the ledger reload sees (remaining inconsistent rows: %s)", async inconsistent => {
	const {levelUp, state, roster} = setup();
	state.getLevelHistory().splice(1, 1);
	if (inconsistent) state.getLevelHistory().push({...state.getLevelHistory()[0]});
	await levelUp.showLevelUp();
	addCon();
	addCon();
	button("hp-roll").click();
	await tick();
	if (inconsistent) expect(reviewText()).toContain("32/32 (average: incomplete history)");
	else expect(reviewText()).toContain("Missing earlier levels");
	expect(RollerUtil.randomise).not.toHaveBeenCalled();
	button("finish").click();
	await tick();
	expect(roster[0].levelHistory.at(-1).choices.hpRoll).toBe(9);
	const expected = inconsistent ? 32 : 35;
	expect(roster[0].hp).toMatchObject({current: expected, max: expected});
	expect(roster[0].levelHistory.find(row => row.level === 2).choices.hpRoll).toBeUndefined();
	expect(state.getHp()).toMatchObject({current: expected, max: expected});
	expect(CharacterSheetState.deserialize(JSON.stringify(roster[0])).getHp()).toMatchObject({current: expected, max: expected});
});

test("late spell, scribing and feature picks never write or render the intermediate actor", async () => {
	const {page, state, levelUp, choices} = setup();
	state.addPendingSpellChoice({featureName: "Study", filter: "level=1"});
	state.setScribingClass("Wizard");
	state.setPendingScribingPicks(1);
	state.addPendingFeatureChoice({featureName: "Training", kind: "skill", options: ["history", "arcana"]});
	page._spells.showFilteredSpellPicker = jest.fn(async (choice, pick) => pick(spell));
	page._spells._pShowScribingSpellPicker = jest.fn(async () => ({...spell, name: "Glow"}));
	page._pPickFeatureChoice = jest.fn(async () => "history");
	await levelUp._applyLevelUp(choices);
	expect(page.saveCharacter).not.toHaveBeenCalled();
	expect(page._spells._renderSpellList).not.toHaveBeenCalled();
	expect(StorageUtil.pSet).toHaveBeenCalledTimes(1);
	expect(page.renderCharacter).toHaveBeenCalledTimes(1);
	expect(state.getSpells().map(row => row.name)).toContain("Spark");
	expect(state.getScribingSpellbook().map(row => row.name)).toEqual(["Glow"]);
	expect(state.getSkillProficiency("history")).toBe(1);
});

test("a late subfeature's own cantrip and spell pickers run before commit without re-prompting deferred choices", async () => {
	const {page, state, levelUp, choices} = setup();
	const training = {name: "Study", source: "XPHB", className: "Fighter", entries: ["You know one extra cantrip from the Cleric spell list."]};
	page._classFeatures = [{...training, level: 4, additionalSpells: [{known: {"_": [{choose: "level=1|class=Cleric"}]}}]}];
	state.addPendingFeatureChoice({featureName: "Unfinished", kind: "skill", options: ["history", "arcana"]});
	state.addPendingFeatureChoice({featureName: "Paths", kind: "subfeature", options: [training, {name: "Other"}], level: 4});
	page.getFilteredSpellData = () => ["Flare", "Glow"].map(name => ({name, source: "XPHB", level: 0, classes: {fromClassList: [{name: "Cleric", source: "XPHB"}]}}));
	page._pPickFeatureChoice = jest.fn(async choice => choice.kind === "skill" ? null : choice.options[0]);
	page._spells.showFilteredSpellPicker = jest.fn(async (choice, pick) => pick(spell));
	await levelUp._applyLevelUp(choices);
	expect(page._pPickFeatureChoice.mock.calls.map(([choice]) => choice.kind)).toEqual(["skill", "subfeature", "cantrip"]);
	expect(state.getCantripsKnown().map(row => row.name)).toContain("Flare");
	expect(state.getSpells().map(row => row.name)).toContain("Spark");
	expect(state.getPendingFeatureChoices().map(row => row.featureName)).toEqual(["Unfinished"]);
	expect(StorageUtil.pSet).toHaveBeenCalledTimes(1);
});

test("a rejected commit keeps completed late choices for retry and leaves deferred picks queued", async () => {
	const {page, state, levelUp, roster} = setup();
	state.addPendingFeatureChoice({featureName: "Training", kind: "skill", options: ["history", "arcana"]});
	state.setScribingClass("Wizard");
	state.setPendingScribingPicks(2);
	page._pPickFeatureChoice = jest.fn(async () => null);
	page._spells._pShowScribingSpellPicker = jest.fn().mockResolvedValueOnce(spell).mockResolvedValueOnce(null);
	StorageUtil.pSet.mockRejectedValueOnce(new Error("out of space"));
	await levelUp.showLevelUp();
	addCon();
	addCon();
	button("finish").click();
	await tick();
	expect(state.getScribingSpellbook()).toHaveLength(0);
	expect(state.getPendingScribingPicks()).toBe(2);
	button("finish").click();
	await tick();
	expect(page._spells._pShowScribingSpellPicker).toHaveBeenCalledTimes(2);
	expect(page._pPickFeatureChoice).toHaveBeenCalledTimes(1);
	expect(roster[0].spellcasting.scribingSpellbook).toEqual([expect.objectContaining({name: "Spark"})]);
	expect(roster[0].spellcasting.pendingScribingPicks).toBe(1);
	expect(roster[0].pendingFeatureChoices).toHaveLength(1);
});

test("switching actors during class selection never opens the next actor's wizard", async () => {
	const {page, state, levelUp} = setup();
	state.addClass({name: "Bard", level: 1, source: "PHB"});
	const selected = deferred();
	jest.spyOn(InputUiUtil, "pGetUserEnum").mockReturnValue(selected.promise);
	const opening = levelUp.showLevelUp();
	page._characterLoadGeneration++;
	selected.resolve(state.getClasses()[0]);
	await opening;
	expect(CharacterSheetModal.pGetShow).not.toHaveBeenCalled();
	expect(StorageUtil.pSet).not.toHaveBeenCalled();
});

test.each(["spell", "feature", "cancel"])("%s: stop after the pending choice if the actor or wizard changed", async phase => {
	const {page, levelUp, state} = setup();
	const selected = deferred();
	state.addPendingSpellChoice({featureName: "Study", filter: "level=1"});
	if (phase === "spell") state.addPendingSpellChoice({featureName: "Study", filter: "level=1"});
	else state.addPendingFeatureChoice({featureName: "Training", kind: "skill", options: ["history", "arcana"]});
	page._spells.showFilteredSpellPicker = jest.fn(async (choice, pick) => pick(await selected.promise));
	page._pPickFeatureChoice = jest.fn(() => selected.promise);
	const original = JSON.stringify(state._data);
	await levelUp.showLevelUp();
	addCon();
	addCon();
	button("finish").click();
	await tick();
	expect(button("finish").disabled).toBe(true);
	expect(JSON.stringify(state._data)).toBe(original);
	if (phase === "cancel") button("cancel").click();
	else page._characterLoadGeneration++;
	selected.resolve(phase === "spell" ? spell : "history");
	await tick();
	expect(page._pPickFeatureChoice).toHaveBeenCalledTimes(phase === "spell" ? 0 : 1);
	expect(page._spells.showFilteredSpellPicker).toHaveBeenCalledTimes(phase === "spell" ? 1 : 0);
	expect(JSON.stringify(state._data)).toBe(original);
	expect(StorageUtil.pSet).not.toHaveBeenCalled();
	expect(page.renderCharacter).not.toHaveBeenCalled();
});

test.each(["closed", "changed"])("guard the draft under the Page lock (%s)", async reason => {
	const {page, state, levelUp} = setup();
	const lock = deferred();
	page._pWithCharacterStorageLock = jest.fn(async fn => { await lock.promise; return fn(); });
	await levelUp.showLevelUp();
	addCon();
	addCon();
	button("finish").click();
	await tick();
	expect(page._pWithCharacterStorageLock).toHaveBeenCalledTimes(1);
	if (reason === "closed") button("cancel").click();
	else state.setCurrentHp(5);
	lock.resolve();
	await tick();
	expect(StorageUtil.pSet).not.toHaveBeenCalled();
	expect(state.getHp().current).toBe(reason === "changed" ? 5 : 7);
	expect(state.getLevelHistory()).toHaveLength(3);
});

test.each(["unpublished", "stale", "render"])("a committed %s warning closes Finish permanently without replay", async reason => {
	const {page, levelUp, state, roster} = setup();
	const persist = StorageUtil.pSet.getMockImplementation();
	if (reason === "unpublished") {
		StorageUtil.pSet.mockImplementationOnce(async (...args) => {
			await persist(...args);
			page._characterLoadGeneration++;
		});
	}
	if (reason === "stale") page._updateCharacterDropdown.mockImplementation(() => { page._characterLoadGeneration++; });
	if (reason === "render") page.renderCharacter.mockImplementation(() => { throw new Error("refresh failed"); });
	await levelUp.showLevelUp();
	addCon();
	addCon();
	const finish = button("finish");
	finish.click();
	await tick();
	expect(button("finish")).toBeNull();
	finish.click();
	await tick();
	expect(page.renderCharacter).toHaveBeenCalledTimes(reason === "render" ? 1 : 0);
	expect(StorageUtil.pSet).toHaveBeenCalledTimes(1);
	expect(roster[0].levelHistory).toHaveLength(4);
	expect(state.getAbilityScore("con")).toBe(reason === "unpublished" ? 10 : 12);
	expect(JqueryUtil.doToast).toHaveBeenCalledWith(expect.objectContaining({type: "warning", content: expect.objectContaining({textContent: expect.stringMatching(/saved/i)})}));
	expect(JqueryUtil.doToast).not.toHaveBeenCalledWith(expect.objectContaining({type: "success"}));
});

test("a spell replacement pauses only for the loss, then reuses the reviewed candidate", async () => {
	const {state, levelUp, choices, page, roster} = setup({name: "Sorcerer", source: "PHB"});
	choices.classData.casterProgression = "full";
	choices.classData.spellcastingAbility = "cha";
	state.setSpellSlots(2, 2, 1);
	state.addSpell({...spell, name: "Old"});
	const stagedSpellSwap = {oldSpell: state.getSpells().find(row => row.name === "Old"), newSpell: spell};
	const draft = {context: page.getCharacterCommitContext()};
	InputUiUtil.pGetUserBoolean.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
	const apply = () => levelUp._applyLevelUp({...choices, stagedSpellSwap}, draft);
	expect(await apply()).toBe(false);
	expect(StorageUtil.pSet).not.toHaveBeenCalled();
	expect(state.getSpells().map(row => row.name)).toContain("Old");
	expect(InputUiUtil.pGetUserBoolean.mock.calls[0][0].htmlDescription).toContain("Lose Old");
	expect(await apply()).toBe(true);
	expect(roster[0].spellcasting.spellSlots[2]).toMatchObject({current: 2, max: 3});
	expect(state.getSpells().map(row => row.name)).toContain("Spark");
	expect(state.getSpells().map(row => row.name)).not.toContain("Old");
	expect(state.useSpellSlot(2)).toBe(true);
	state.recoverRestSlots("long");
	expect(state.getSpellSlots()[2].current).toBe(3);
});

test("first subclass backfills earlier grants and resolves its late skill exactly once", async () => {
	const {state, page, levelUp, choices} = setup({level: 2});
	const subclass = {
		name: "Scout",
		shortName: "Scout",
		source: "XPHB",
		className: "Fighter",
		classSource: "XPHB",
		subclassFeatures: [[{name: "Scout Training", level: 1, entries: ["Choose one of the following skills: {@skill Insight|XPHB} or {@skill Nature|XPHB}. You have proficiency in that skill."]}]],
	};
	choices.classData.subclasses = [subclass];
	page._pPickFeatureChoice = jest.fn(async () => "nature");
	await levelUp._applyLevelUp({...choices, asiChoices: null, selectedSubclass: subclass});
	expect(state.getSkillProficiency("nature")).toBe(1);
	expect(state.getClasses()[0].subclass.name).toBe("Scout");
	await levelUp._applyLevelUp({...choices, classEntry: state.getClasses()[0], newLevel: 4, selectedSubclass: subclass});
	expect(state.getFeatures().filter(row => row.name === "Scout Training")).toHaveLength(1);
	expect(page._pPickFeatureChoice).toHaveBeenCalledTimes(1);
	expect(state.hasPendingFeatureChoices()).toBe(false);
});

test("a missing required branch on an existing subclass returns to a usable control", async () => {
	const {levelUp, state, choices} = setup({name: "Scholar", level: 1, source: "TST"});
	const subclass = {name: "Daemonologist", shortName: "Daemonologist", className: "Scholar", classSource: "TST", source: "GrimHollowPG24"};
	choices.classData.subclasses = [{...subclass, additionalSpells: [{name: "Arch Daemon"}, {name: "Arch Seraph"}]}];
	state.getClasses()[0].subclass = subclass;
	await levelUp.showLevelUp();
	button("finish").click();
	expect(JqueryUtil.doToast).toHaveBeenCalledWith(expect.objectContaining({type: "warning", content: expect.objectContaining({textContent: expect.stringMatching(/Fair and Foul/)})}));
	const select = document.querySelector(".charsheet__levelup-named-subclass-choice select");
	expect(select).not.toBeNull();
	expect(document.activeElement).toBe(select);
	expect(StorageUtil.pSet).not.toHaveBeenCalled();
	select.selectedIndex = 1;
	select.dispatchEvent(new Event("change", {bubbles: true}));
	button("finish").click();
	await tick();
	expect(StorageUtil.pSet).toHaveBeenCalledTimes(1);
	expect(state.getSubclassChoice("Scholar")).toMatchObject({name: "Arch Daemon"});
});

test.each(["create", "defer", "changed"])("first Battle Smith setup: %s touches only the detached defender until acceptance", async action => {
	const {state, page, levelUp, choices, roster} = setup({name: "Artificer", source: "EFA", level: 2});
	const subclass = {
		name: "Battle Smith",
		shortName: "Battle Smith",
		source: "EFA",
		className: "Artificer",
		classSource: "EFA",
		subclassFeatures: [[
			{name: "Tools of the Trade", level: 3, entries: ["You gain proficiency with Smith's Tools."]},
			{name: "Steel Defender", level: 3, entries: ["Build a defender."]},
		]],
	};
	choices.classData.subclasses = [subclass];
	page._announceCompanionInteraction = jest.fn();
	const operation = levelUp._applyLevelUp({...choices, asiChoices: null, selectedSubclass: subclass});
	await tick();
	expect(state.getCompanions()).toHaveLength(0);
	expect(state.getClasses()[0].subclass).toBeFalsy();
	expect(StorageUtil.pSet).not.toHaveBeenCalled();
	const form = document.querySelector(".charsheet__feature-companion-setup-modal");
	expect(form).not.toBeNull();
	form.querySelector("[data-role=appearance]").value = "Iron fox";
	form.querySelector("[value=fourLegs]").click();
	if (action === "changed") page._characterLoadGeneration++;
	form.querySelector(`[data-role=${action === "changed" ? "create" : action}]`).click();
	if (action === "changed") {
		await expect(operation).rejects.toThrow(/changed/);
		expect(StorageUtil.pSet).not.toHaveBeenCalled();
		expect(state.getCompanions()).toHaveLength(0);
		return;
	}
	await expect(operation).resolves.toBe(true);
	expect(page.saveCharacter).not.toHaveBeenCalled();
	expect(StorageUtil.pSet).toHaveBeenCalledTimes(1);
	expect(roster[0].companions).toHaveLength(action === "create" ? 1 : 0);
	const [setupRecord] = Object.values(roster[0].featureCompanionSetups.records);
	expect(setupRecord.choices.appearance).toBe("Iron fox");
});

test("switching to a feat updates the full-HP outcome and never stamps the catalog", async () => {
	const {page, state, levelUp} = setup();
	const feat = {name: "Tough", source: "PHB", entries: ["Increase maximum HP."], reprintedAs: ["Tough|XPHB"]};
	page._featsData = [feat];
	jest.spyOn(CharacterSheetPage, "getHoverLink").mockReturnValue("Tough");
	await levelUp.showLevelUp();
	document.querySelector("[name=asi-type][value=feat]").click();
	document.querySelector("[data-feat=Tough]").click();
	await tick();
	expect(reviewText()).toContain("HP 7/22 → 36/36");
	expect(feat._featChoices).toBeUndefined();
	expect(state.getFeats()).toHaveLength(0);
	button("finish").click();
	await tick();
	expect(state.getHp()).toMatchObject({current: 36, max: 36});
	expect(state.getFeats().map(row => row.name)).toEqual(["Tough"]);
});

test("a capped ASI and limited feat on the same level retain separate effects and one pool", async () => {
	const {page, state, levelUp, choices} = setup({source: "TGTT"});
	state.setSetting("thelemar_asiFeat", true);
	state.setAbilityBase("str", 19);
	const feat = {name: "Signal", source: "TGTT", uses: {max: 2, recharge: "long"}};
	page._feats = [feat];
	const draft = {context: page.getCharacterCommitContext()};
	await levelUp._applyLevelUp({...choices, asiChoices: {str: 2}, selectedFeat: feat}, draft);
	expect(draft.prepared.review.changes).toContainEqual(expect.objectContaining({kind: "ability", before: 19, after: 20}));
	expect(pool(state, "Signal")).toHaveLength(1);
	const [{id}] = pool(state, "Signal");
	state.setResourceCurrent(id, 1);
	expect(state.getFeats().find(row => row.name === "Signal").uses.current).toBe(1);
	state.recoverResources("long");
	expect(pool(state, "Signal")[0].current).toBe(2);
});

describe("Add Class", () => {
	const monk = {name: "Monk", source: "TGTT", hd: {faces: 8}, classFeatures: ["Focus|Monk|TGTT|1"]};
	const rogue = {name: "Rogue", source: "TGTT", hd: {faces: 8}, classFeatures: []};
	const action = label => [...document.querySelectorAll("button")].find(btn => label.test(btn.textContent.trim()));
	const open = async ({page, levelUp}, cls) => {
		page._classes.push(cls);
		await levelUp.showMulticlass();
		document.querySelector(`[data-class-name="${cls.name}"]`).click();
		return action(/^Add /);
	};
	const chooseSkill = () => document.querySelector(".charsheet__skill-choice-item input[value=stealth]").click();

	test("a reload during the first asynchronous modal open invalidates the original selection", async () => {
		const {levelUp, page} = setup();
		page._classes.push(monk);
		const opening = levelUp.showMulticlass();
		page._characterLoadGeneration++;
		await opening;
		expect(CharacterSheetModal.pGetShow).toHaveBeenCalledTimes(1);
		expect(document.querySelector("[data-class-name]")).toBeNull();
		expect(StorageUtil.pSet).not.toHaveBeenCalled();
	});

	test("the fast path reviews a TGTT addition and retries a failed write without healing or granting early", async () => {
		const fixture = setup({source: "TGTT"});
		const {state, page, roster} = fixture;
		state.setSetting("enableTgtt", true);
		state.useHitDie("d10");
		state.setCurrentHp(7);
		page._classes.push({...monk, source: "XPHB", classFeatures: []});
		const original = JSON.stringify(state._data);
		const add = await open(fixture, monk);
		await tick();
		const preview = reviewText();
		StorageUtil.pSet.mockRejectedValueOnce(new Error("quota"));
		add.click();
		add.click();
		await tick();
		expect(state.getClasses()).toHaveLength(1);
		expect(JSON.stringify(state._data)).toBe(original);
		expect(globalThis.__csState).toBe(state);
		expect(roster[0].levelHistory).toHaveLength(3);
		expect(page.renderCharacter).not.toHaveBeenCalled();
		expect(page.saveCharacter).not.toHaveBeenCalled();
		expect(StorageUtil.pSet).toHaveBeenCalledTimes(1);
		expect(preview).toContain("Monk [TGTT]");
		expect(preview).toContain("HP 7/22 → 27/27");
		expect(preview).toContain("Second Wind stays 1/2");
		expect(add.isConnected && !add.disabled).toBe(true);
		add.click();
		await tick();
		expect(StorageUtil.pSet).toHaveBeenCalledTimes(2);
		expect(page.renderCharacter).toHaveBeenCalledTimes(1);
		expect(add.isConnected).toBe(false);
		expect(roster[0].levelHistory.at(-1)).toMatchObject({level: 4, classLevel: 1, class: {name: "Monk", source: "TGTT"}});
		const loaded = CharacterSheetState.deserialize(JSON.stringify(roster[0]));
		for (const actor of [state, loaded]) {
			expect(actor.getHp()).toMatchObject({current: 27, max: 27});
			expect(actor.getHitDiceByType()).toMatchObject({d10: {current: 2, max: 3}, d8: {current: 1, max: 1}});
			expect(actor.getFeatures().filter(row => row.name === "Focus")).toEqual([expect.objectContaining({className: "Monk", classSource: "TGTT", level: 1})]);
			expect(pool(actor, "Second Wind")).toEqual([expect.objectContaining({current: 1, max: 2})]);
			expect(pool(actor, "Unrelated")[0].current).toBe(2);
			expect(actor.useSecondWind()).toBe(true);
			expect(actor.useSecondWind()).toBe(false);
		}
	});

	test.each(["cancel", "reload", "override"])("prerequisite warning pins the original class selection: %s", async outcome => {
		const fixture = setup();
		const {page, state, roster} = fixture;
		page._classes[0].primaryAbility = [{str: true}];
		const decision = deferred();
		InputUiUtil.pGetUserBoolean.mockReturnValueOnce(decision.promise);
		const add = await open(fixture, {...monk, primaryAbility: [{wis: true}]});
		add.click();
		const warning = InputUiUtil.pGetUserBoolean.mock.calls[0][0].htmlDescription;
		expect(warning).toContain("Fighter requires Strength");
		expect(warning).toContain("Monk requires Wisdom");
		if (outcome === "reload") page._characterLoadGeneration++;
		decision.resolve(outcome !== "cancel");
		await tick();
		expect(StorageUtil.pSet).toHaveBeenCalledTimes(outcome === "override" ? 1 : 0);
		expect(state.getClasses()).toHaveLength(outcome === "override" ? 2 : 1);
		expect(roster[0].levelHistory).toHaveLength(outcome === "override" ? 4 : 3);
		if (outcome === "cancel") expect(add.isConnected && !add.disabled).toBe(true);
	});

	test.each(["class", "choices", "last prompt"])("cancelling at %s leaves no class, skill, or history and cannot replay a stale button", async phase => {
		const fixture = setup({source: "TGTT"});
		const {state, page} = fixture;
		state.addPendingFeatureChoice({featureName: "Training", kind: "skill", options: ["history", "arcana"]});
		const original = JSON.stringify(state._data);
		const add = await open(fixture, rogue);
		if (phase !== "class") {
			add.click();
			await tick();
			chooseSkill();
		}
		if (phase === "last prompt") {
			action(/^Confirm & Add/).click();
			await tick();
			expect(document.querySelector(".charsheet__feature-choice")).not.toBeNull();
			const modal = await CharacterSheetModal.pGetShow.mock.results.at(-1).value;
			modal.doClose(false);
			await tick();
			expect(action(/^Confirm & Add/)?.disabled).toBe(false);
		}
		const stale = action(/^Confirm & Add/) || add;
		action(/^Cancel$/).click();
		stale.click();
		await tick();
		expect(JSON.stringify(state._data)).toBe(original);
		expect(page.saveCharacter).not.toHaveBeenCalled();
		expect(StorageUtil.pSet).not.toHaveBeenCalled();
		expect(page.renderCharacter).not.toHaveBeenCalled();
		expect(document.querySelector("[data-class-name], .charsheet__skill-choice-item")).toBeNull();
	});

	test("prompted choices are validated, reviewed and retained through refusal, not replayed after a render failure", async () => {
		const fixture = setup({source: "TGTT"});
		const {state, page, roster} = fixture;
		state.addPendingFeatureChoice({featureName: "Training", kind: "skill", options: ["history", "arcana"]});
		page._pPickFeatureChoice = jest.fn(async () => "history");
		const add = await open(fixture, rogue);
		add.click();
		await tick();
		const finish = action(/^Confirm & Add/);
		finish.click();
		expect(page._pPickFeatureChoice).not.toHaveBeenCalled();
		chooseSkill();
		await tick();
		const preview = reviewText();
		const commit = jest.spyOn(page, "pCommitCharacterCandidate").mockResolvedValueOnce(false);
		finish.click();
		finish.click();
		await tick();
		expect(state.getClasses()).toHaveLength(1);
		expect(state.getSkillProficiency("stealth")).toBe(0);
		expect(state.getSkillProficiency("history")).toBe(0);
		expect(preview).toContain("Gain Stealth proficiency");
		expect(reviewText()).toContain("Gain History proficiency");
		expect(commit).toHaveBeenCalledTimes(1);
		expect(finish.isConnected && !finish.disabled).toBe(true);
		expect(JqueryUtil.doToast).not.toHaveBeenCalledWith(expect.objectContaining({type: "success"}));
		page.renderCharacter.mockImplementation(() => { throw new Error("refresh failed"); });
		finish.click();
		await tick();
		finish.click();
		await tick();
		expect(finish.isConnected).toBe(false);
		expect(page._pPickFeatureChoice).toHaveBeenCalledTimes(1);
		expect(commit.mock.calls[1][0].candidate).toBe(commit.mock.calls[0][0].candidate);
		expect(StorageUtil.pSet).toHaveBeenCalledTimes(1);
		expect(roster[0].levelHistory).toHaveLength(4);
		expect(roster[0].levelHistory.at(-1)).toMatchObject({classLevel: 1, choices: {skills: ["stealth"]}});
		expect(state.getSkillProficiency("stealth")).toBe(1);
		expect(state.getSkillProficiency("history")).toBe(1);
		expect(JqueryUtil.doToast).toHaveBeenCalledWith(expect.objectContaining({type: "warning", content: expect.objectContaining({textContent: expect.stringMatching(/saved.*refresh/i)})}));
		expect(JqueryUtil.doToast).not.toHaveBeenCalledWith(expect.objectContaining({type: "success"}));
	});

	test("Wizard → Warlock requires a patron, not a full spell list; spent slots and overlapping grants stay separate", async () => {
		const fixture = setup({name: "Wizard", source: "PHB"});
		const {page, state, roster} = fixture;
		const patron = {
			name: "Beacon",
			shortName: "Beacon",
			source: "TST",
			className: "Warlock",
			classSource: "PHB",
			additionalSpells: [{prepared: {1: ["spark|phb", "glow|phb"], 3: ["later|phb"]}}],
			subclassFeatures: [[{name: "Beacon Light", level: 1, entries: ["A guiding light."]}]],
		};
		const warlock = {
			name: "Warlock",
			source: "PHB",
			hd: {faces: 8},
			casterProgression: "pact",
			spellcastingAbility: "cha",
			classFeatures: [{classFeature: "Patron|Warlock|PHB|1", gainSubclassFeature: true}],
			subclasses: [patron],
			spellsKnownProgression: [2],
			cantripProgression: [2],
			proficiency: ["wis", "cha"],
		};
		const hex = {...spell, name: "Hex", classes: {fromClassList: [{name: "Warlock", source: "PHB"}]}};
		state.setSpellData([spell, hex, {...spell, name: "Glow"}]);
		state.addSpell({...spell, sourceClass: "Wizard", sourceClassSource: "PHB", sourceFeature: "Wizard Spellbook", inSpellbook: true});
		state.addSaveProficiency("int");
		state.useSpellSlot(1);
		state.useSpellSlot(2);
		jest.spyOn(CharacterSheetPage, "getSubclassHoverLink").mockReturnValue("Beacon");
		jest.spyOn(CharacterSheetSpellPicker, "renderKnownSpellPicker").mockImplementation(({onSelect}) => {
			const select = e_({tag: "button", txt: "Learn Hex"});
			select.addEventListener("click", () => onSelect([hex], []));
			return select;
		});
		page.getFilteredSpellData = () => [spell, hex];
		(await open(fixture, warlock)).click();
		await tick();
		const finish = action(/^Confirm & Add/);
		finish.click();
		expect(StorageUtil.pSet).not.toHaveBeenCalled();
		document.querySelector("[name=subclass-choice-wizard]").click();
		action(/^Learn Hex/).click();
		await tick();
		expect(reviewText()).toContain("Level 1 Pact slots none → 1/1");
		expect(reviewText()).toContain("Beacon Light [TST]");
		expect(reviewText()).toContain("Gain Hex [PHB]");
		expect(state.getPactSlots().max).toBe(0);
		finish.click();
		await tick();
		expect(StorageUtil.pSet).toHaveBeenCalledTimes(1);
		expect(roster[0].levelHistory.at(-1)).toMatchObject({
			level: 4,
			class: {name: "Warlock", source: "PHB"},
			classLevel: 1,
			choices: {subclass: {name: "Beacon", source: "TST"}, knownSpells: [{name: "Hex", source: "PHB"}]},
		});
		const loaded = CharacterSheetState.deserialize(JSON.stringify(roster[0]));
		for (const actor of [state, loaded]) {
			expect(actor.getSpellsKnown().map(s => s.name.toLowerCase()).sort()).toEqual(["glow", "hex", "spark"]);
			expect(actor.getSpellsKnown().find(s => s.name === "Hex")).toMatchObject({sourceClass: "Warlock", sourceClassSource: "PHB"});
			expect(actor.getSpellsKnown().find(s => s.name === "Spark")).toMatchObject({inSpellbook: true, alwaysPrepared: true});
			expect(actor.hasSaveProficiency("int")).toBe(true);
			expect(actor.hasSaveProficiency("cha")).toBe(false);
			expect(actor.hasArmorProficiency("light")).toBe(true);
			expect(actor.getSpellSlots()).toMatchObject({1: {current: 3, max: 4}, 2: {current: 1, max: 2}});
			expect(actor.usePactSlot()).toBe(true);
			expect(actor.usePactSlot()).toBe(false);
			expect(actor.getSpellSlots()[1].current).toBe(3);
			actor.recoverRestSlots("short");
			expect(actor.getPactSlots().current).toBe(1);
			expect(actor.getSpellSlots()[2].current).toBe(1);
		}
	});

	test("the last spell prompt distinguishes Cancel from Decide later even when no skill remains", async () => {
		const fixture = setup();
		const {state, roster, page} = fixture;
		for (const skill of Object.keys(Parser.SKILL_TO_ATB_ABV)) state.setSkillProficiency(skill.replace(/\s/g, ""), 1);
		state.addPendingSpellChoice({featureName: "Study", filter: "level=1"});
		page.getFilteredSpellData = () => [];
		const add = await open(fixture, rogue);
		add.click();
		await tick();
		const picker = document.querySelector(".spell-choice-list");
		expect(picker).not.toBeNull();
		picker.parentElement.querySelector("button:last-child").click();
		await tick();
		expect(state.getClasses()).toHaveLength(1);
		expect(StorageUtil.pSet).not.toHaveBeenCalled();
		expect(add.isConnected && !add.disabled).toBe(true);
		add.click();
		await tick();
		action(/^Decide later/).click();
		await tick();
		expect(StorageUtil.pSet).toHaveBeenCalledTimes(1);
		expect(roster[0].pendingSpellChoices).toHaveLength(1);
		expect(roster[0].levelHistory.at(-1).choices.skills).toBeUndefined();
	});

	test("cancelling scribing after an earlier feature choice discards both; explicitly deferring keeps both queued", async () => {
		const fixture = setup({name: "Wizard", source: "PHB"});
		const {state, page, roster} = fixture;
		state.setScribingClass("Wizard");
		state.setPendingScribingPicks(1);
		state.addPendingFeatureChoice({featureName: "Training", kind: "skill", options: ["history", "arcana"]});
		page.getFilteredSpellData = () => [];
		const add = await open(fixture, monk);
		add.click();
		await tick();
		document.querySelector(".charsheet__feature-choice-opt").click();
		await tick();
		const scribing = await CharacterSheetModal.pGetShow.mock.results.at(-1).value;
		expect(scribing.eleModalInner.textContent).toContain("scribing spellbook");
		scribing.doClose(false);
		await tick();
		expect(state.getSkillProficiency("history")).toBe(0);
		expect(state.getClasses()).toHaveLength(1);
		expect(StorageUtil.pSet).not.toHaveBeenCalled();
		add.click();
		await tick();
		action(/^Decide later/).click();
		await tick();
		action(/^Decide later/).click();
		await tick();
		expect(roster[0].pendingFeatureChoices).toHaveLength(1);
		expect(roster[0].spellcasting.pendingScribingPicks).toBe(1);
		expect(StorageUtil.pSet).toHaveBeenCalledTimes(1);
	});

	test.each([
		["Warlock", "Spells Known", "knownSpells", false],
		["Druid", "Prepared Spells", "preparedSpells", true],
	])("the %s progression table does not determine spell ownership by itself", async (name, sourceFeature, historyKey, prepared) => {
		const {page, levelUp, roster} = setup({source: "TGTT"});
		const cls = {name, source: "TGTT", preparedSpellsProgression: [2], classFeatures: []};
		page._classes.push(cls);
		await levelUp._applyMulticlass(cls, [], {}, {}, [], [spell]);
		expect(roster[0].spellcasting.spellsKnown).toEqual([expect.objectContaining({name: "Spark", sourceClass: name, sourceClassSource: "TGTT", sourceFeature, prepared})]);
		expect(roster[0].levelHistory.at(-1).choices[historyKey]).toEqual([{name: "Spark", source: "PHB", level: 1}]);
	});

	test.each([false, true])("a fixed multiclass tool can be reversed without losing an existing grant (%s)", async known => {
		const fixture = setup({source: "TGTT"});
		const {state, roster} = fixture;
		if (known) state.addToolProficiency("Thieves' Tools");
		const proficienciesGained = {armor: ["light"], toolProficiencies: [{"thieves' tools": true}], skills: [{choose: {from: ["stealth"], count: 1}}]};
		(await open(fixture, {...rogue, multiclassing: {proficienciesGained}})).click();
		await tick();
		expect(document.querySelectorAll(".charsheet__skill-choice-item")).toHaveLength(1);
		chooseSkill();
		action(/^Confirm & Add/).click();
		await tick();
		expect(state.hasToolProficiency("Thieves' Tools")).toBe(true);
		const loaded = CharacterSheetState.deserialize(JSON.stringify(roster[0]));
		expect(loaded.removeClassLastLevel("Rogue", "TGTT").success).toBe(true);
		expect(loaded.hasToolProficiency("Thieves' Tools")).toBe(known);
	});

	test.each(["cancel", "damage", "selection", "roster"])("%s while waiting for the lock blocks Add Class, even with the same actor ID", async reason => {
		const fixture = setup();
		const {state, page, roster} = fixture;
		const lock = deferred();
		page._pWithCharacterStorageLock = jest.fn(async fn => { await lock.promise; return fn(); });
		(await open(fixture, rogue)).click();
		await tick();
		chooseSkill();
		action(/^Confirm & Add/).click();
		await tick();
		expect(page._pWithCharacterStorageLock).toHaveBeenCalledTimes(1);
		if (reason === "cancel") action(/^Cancel$/).click();
		if (reason === "damage") state.setCurrentHp(5);
		if (reason === "selection") chooseSkill();
		if (reason === "roster") roster[0].hp.current = 2;
		lock.resolve();
		await tick();
		expect(StorageUtil.pSet).not.toHaveBeenCalled();
		expect(state.getHp().current).toBe(reason === "damage" ? 5 : 7);
		expect(roster[0].hp.current).toBe(reason === "roster" ? 2 : 7);
		expect(state.getLevelHistory()).toHaveLength(3);
	});

	test("a third class appends after interleaved levels and uses only that edition's multiclass grants", async () => {
		const fixture = setup({name: "Wizard", source: "PHB", level: 2});
		const {page, roster, state} = fixture;
		const wizard = {name: "Wizard", source: "PHB"};
		const warlock = {name: "Warlock", source: "PHB"};
		state.applyFirstClassStartingProficiencies({...wizard, proficiency: ["int", "wis"]});
		state.addClass({...warlock, level: 2, casterProgression: "pact"});
		page._classes.push({...warlock, classFeatures: []});
		state.recordLevelChoice({level: 2, class: warlock, classLevel: 1, choices: {hpRoll: 7}});
		state.recordLevelChoice({level: 3, class: wizard, classLevel: 2, choices: {hpRoll: 4}});
		state.recordLevelChoice({level: 4, class: warlock, classLevel: 2, choices: {hpRoll: 6}});
		state.usePactSlot();
		state.useSpellSlot(1);
		const druid = {
			name: "Druid",
			source: "TGTT",
			hd: {faces: 8},
			classFeatures: [],
			startingProficiencies: {armor: ["medium"]},
			multiclassing: {proficienciesGained: {armor: ["light", "shield"]}},
		};
		(await open(fixture, druid)).click();
		await tick();
		expect(roster[0].levelHistory.map(row => [row.class.name, row.class.source, row.classLevel, row.choices.hpRoll])).toEqual([
			["Wizard", "PHB", 1, undefined],
			["Warlock", "PHB", 1, 7],
			["Wizard", "PHB", 2, 4],
			["Warlock", "PHB", 2, 6],
			["Druid", "TGTT", 1, undefined],
		]);
		expect(roster[0]._firstClassStartGrants).toMatchObject({className: "Wizard", classSource: "PHB", saves: ["int", "wis"]});
		expect(state.hasArmorProficiency("light")).toBe(true);
		expect(state.hasArmorProficiency("medium")).toBe(false);
		expect(state.hasArmorProficiency("shield")).toBe(true);
		expect(state.getPactSlots()).toMatchObject({current: 1, max: 2});
		expect(state.getSpellSlots()).toMatchObject({1: {current: 3, max: 4}, 2: {current: 2, max: 2}});
	});

	test("an explicit authored prerequisite cannot be skipped by a class without primaryAbility", async () => {
		const fixture = setup({source: "TGTT"});
		const {state} = fixture;
		const cls = {name: "Dreamwalker", source: "TGTT", classFeatures: [], multiclassing: {requirements: {con: 15}}};
		InputUiUtil.pGetUserBoolean.mockResolvedValueOnce(false);
		const add = await open(fixture, cls);
		add.click();
		await tick();
		expect(InputUiUtil.pGetUserBoolean).toHaveBeenCalledWith(expect.objectContaining({htmlDescription: expect.stringContaining("Constitution 15+")}));
		expect(StorageUtil.pSet).not.toHaveBeenCalled();
		expect(state.getClasses()).toHaveLength(1);
	});

	test("optional feature and nested feat share one acquisition and the feat affects final HP", async () => {
		const fixture = setup({name: "Wizard", source: "PHB"});
		const {page, state, roster} = fixture;
		const opt = {
			name: "Training",
			source: "XPHB",
			featureType: ["FS:F"],
			prerequisite: [{level: {level: 1, class: {name: "Fighter"}}}],
			featProgression: [{name: "Origin Feat", category: ["O"], progression: {"*": 1}}],
		};
		page._optionalFeaturesData = [opt];
		page._featsData = [{name: "Tough", source: "PHB", category: "O"}];
		const fighter = {
			name: "Fighter",
			source: "XPHB",
			hd: {faces: 10},
			classFeatures: [],
			optionalfeatureProgression: [{name: "Style", featureType: ["FS:F"], progression: {"1": 1}}],
		};
		(await open(fixture, fighter)).click();
		await tick();
		const training = document.querySelector(".charsheet__levelup-opt-item input");
		expect(training.disabled).toBe(false);
		training.click();
		const finish = action(/^Confirm & Add/);
		finish.click();
		const feat = document.querySelector(".charsheet__levelup-opt-feat-progression select");
		expect(document.activeElement).toBe(feat);
		expect(StorageUtil.pSet).not.toHaveBeenCalled();
		feat.selectedIndex = 1;
		feat.dispatchEvent(new Event("change", {bubbles: true}));
		await tick();
		expect(reviewText()).toContain("HP 7/14 → 28/28");
		finish.click();
		await tick();
		const feature = state.getFeatures().find(row => row.name === "Training");
		expect(opt.id).toBeUndefined();
		expect(feature.id).toBeTruthy();
		expect(roster[0].feats).toEqual([expect.objectContaining({name: "Tough", linkedToOptFeature: expect.objectContaining({id: feature.id})})]);
		expect(state.getHp()).toMatchObject({current: 28, max: 28});
	});
});
