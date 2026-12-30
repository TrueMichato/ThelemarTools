import "./setup.js";
import {jest} from "@jest/globals";
import "../../../js/charactersheet/charactersheet-materials.js";
import "../../../js/charactersheet/charactersheet-state.js";
import "../../../js/charactersheet/charactersheet-respec-engine.js";

const CharacterSheetState = globalThis.CharacterSheetState;
const CharacterSheetRespecEngine = globalThis.CharacterSheetRespecEngine;
const CharacterSheetMaterials = globalThis.CharacterSheetMaterials;

describe("CharacterSheetRespecEngine", () => {
	const classData = {
		name: "Fighter",
		source: "XPHB",
		hd: {number: 1, faces: 10},
		startingProficiencies: {
			skills: [{choose: {from: ["athletics", "perception"], count: 1}}],
		},
		classFeatures: [],
	};

	let state;
	let page;
	let engine;

	beforeEach(() => {
		state = new CharacterSheetState();
		state.addClass({name: "Fighter", source: "XPHB", level: 1});
		state.recordLevelChoice({
			level: 1,
			class: {name: "Fighter", source: "XPHB"},
			choices: {skills: ["athletics"]},
		});
		page = {
			getClasses: () => [classData],
			getSpells: () => [],
			getClassFeatures: () => [],
			getSubclassFeatures: () => [],
			getOptionalFeatures: () => [],
			saveCharacter: jest.fn().mockResolvedValue(true),
			renderCharacter: jest.fn(),
		};
		engine = new CharacterSheetRespecEngine({page, state});
	});

	it("isolates draft mutations and cancels without changing live state", () => {
		engine.begin();
		engine.state.updateLevelChoice(1, {skills: ["perception"]});
		engine.markDirty();

		expect(state.getLevelHistoryEntry(1).choices.skills).toEqual(["athletics"]);
		expect(engine.state.getLevelHistoryEntry(1).choices.skills).toEqual(["perception"]);

		engine.cancel();
		expect(state.getLevelHistoryEntry(1).choices.skills).toEqual(["athletics"]);
	});

	it("installs runtime material catalogs before loading the isolated draft", () => {
		const iounSand = {
			name: "Ioun Sand",
			source: "TGTT",
			appliesTo: ["weapon", "armor", "shield", "other"],
			effects: [{type: "doubleNumericProperties"}],
		};
		state.setItemMaterialCatalog([iounSand]);
		state.setDraconicResonanceCatalog([{name: "Wyrm Echo", source: "TGTT"}]);
		state.addItem({name: "Sand Torc", source: "HB", type: "W"});
		const host = state.getItems().at(-1);
		state.setItemMaterial(host.id, iounSand, {quantity: 1});
		state.addItem({name: "Ioun Stone, Leadership", source: "DMG", type: "W", ability: {cha: 2}});
		const stone = state.getItems().at(-1);
		state.setItemAttuned(stone.id, true);
		state.setIounStone(host.id, stone.id);

		CharacterSheetMaterials.clearUnresolvedReferences();
		engine.begin();

		expect(engine.state.getItemMaterialCatalog()).toEqual([iounSand]);
		expect(engine.state.getDraconicResonanceCatalog()).toEqual([{name: "Wyrm Echo", source: "TGTT"}]);
		expect(engine.state.getItemRaw(stone.id).ability.cha).toBe(4);
		expect(CharacterSheetMaterials.getUnresolvedReferences()).toEqual([]);
	});

	it("installs class and spell catalogs before reconciling Words of Creation in the draft", () => {
		const wordsSpells = [
			{name: "Power Word Heal", source: "XPHB", level: 9, school: "E"},
			{name: "Power Word Kill", source: "XPHB", level: 9, school: "E"},
		];
		const wordsBard = {
			name: "Bard",
			source: "TGTT",
			additionalSpells: [{prepared: {20: ["power word heal|xphb", "power word kill|xphb"]}}],
			classFeatures: [],
		};
		state = new CharacterSheetState();
		state.setSpellData(wordsSpells);
		state.setClassCatalog([wordsBard]);
		state._data.classes = [{name: "Bard", source: "TGTT", level: 19, subclass: null}];
		page = {
			getClasses: () => [wordsBard],
			getSpells: () => wordsSpells,
			getClassFeatures: () => [],
			getSubclassFeatures: () => [],
			getOptionalFeatures: () => [],
			saveCharacter: jest.fn().mockResolvedValue(undefined),
			renderCharacter: jest.fn(),
		};
		engine = new CharacterSheetRespecEngine({page, state});
		engine.begin();
		expect(engine.state.getSpellsKnown()).toHaveLength(0);

		engine.state._data.classes[0].level = 20;
		engine.state.applyClassFeatureEffects();
		expect(engine.state.getSpellsKnown()).toEqual(expect.arrayContaining([
			expect.objectContaining({name: "Power Word Heal", source: "XPHB", level: 9, alwaysPrepared: true}),
			expect.objectContaining({name: "Power Word Kill", source: "XPHB", level: 9, alwaysPrepared: true}),
		]));

		engine.state._data.classes[0].level = 19;
		engine.state.applyClassFeatureEffects();
		expect(engine.state.getSpellsKnown()).toHaveLength(0);
	});

	it("a 20 to 19 Respec removes only Words-owned grants and restores a manual copy", () => {
		const wordsSpells = [
			{name: "Power Word Heal", source: "XPHB", level: 9, school: "E"},
			{name: "Power Word Kill", source: "XPHB", level: 9, school: "E"},
		];
		const wordsBard = {
			name: "Bard",
			source: "XPHB",
			additionalSpells: [{prepared: {20: ["power word heal|xphb", "power word kill|xphb"]}}],
			classFeatures: [],
		};
		state = new CharacterSheetState();
		state.setSpellData(wordsSpells);
		state._data.classes = [{name: "Bard", source: "XPHB", level: 20, subclass: null}];
		state.addSpell({
			name: "Power Word Heal",
			source: "XPHB",
			level: 9,
			school: "E",
			sourceFeature: "Spells Prepared",
			sourceClass: "Bard",
		}, true);
		state.setClassCatalog([wordsBard]);
		state.applyClassFeatureEffects();
		page = {
			getClasses: () => [wordsBard],
			getSpells: () => wordsSpells,
			getClassFeatures: () => [],
			getSubclassFeatures: () => [],
			getOptionalFeatures: () => [],
			saveCharacter: jest.fn().mockResolvedValue(undefined),
			renderCharacter: jest.fn(),
		};
		engine = new CharacterSheetRespecEngine({page, state});
		engine.begin();

		engine.state._data.classes[0].level = 19;
		engine.state.applyClassFeatureEffects();

		expect(engine.state.getSpellsKnown()).toEqual([
			expect.objectContaining({
				name: "Power Word Heal",
				source: "XPHB",
				prepared: true,
				alwaysPrepared: false,
				grantedByClass: false,
				sourceFeature: "Spells Prepared",
				sourceClass: "Bard",
			}),
		]);
		expect(engine.state.getSpellsKnown()[0].classGrantOwners).toBeUndefined();
		expect(engine.state.getSpellsKnown()[0].classGrantOriginalMetadata).toBeUndefined();
	});

	it("rolls back a legacy staged mutation when its mechanics callback fails", async () => {
		engine.begin();
		const before = engine.state.toJson();
		await expect(engine.stageCandidateMutation(({state: candidate}) => {
			candidate.updateLevelChoice(1, {skills: ["perception"]});
			candidate.addSkillProficiency("perception");
			throw new Error("legacy editor failed");
		})).rejects.toThrow("legacy editor failed");
		expect(engine.state.toJson()).toEqual(before);
		expect(engine.manifest).toEqual(expect.any(Object));
	});

	it("awaits graph mechanics and restores candidate state and manifest when they reject", async () => {
		engine.begin();
		const decision = engine.manifest.decisions.find(item => item.type === "skills");
		const beforeState = engine.state.toJson();
		const beforeManifest = JSON.parse(JSON.stringify(engine.manifest));
		let releaseApply;
		const applyGate = new Promise(resolve => { releaseApply = resolve; });

		const mutation = engine.stageGraphMutation(decision.id, ["perception"], {
			reverseParent: true,
			apply: async ({state: candidate}) => {
				candidate.updateLevelChoice(1, {skills: ["perception"]});
				await applyGate;
				candidate.addSkillProficiency("perception");
				throw new Error("async graph mechanics failed");
			},
		});

		expect(mutation).toEqual(expect.any(Promise));
		releaseApply();
		await expect(mutation).rejects.toThrow("async graph mechanics failed");
		expect(engine.state.toJson()).toEqual(beforeState);
		expect(engine.manifest).toEqual(beforeManifest);
		expect(engine.isDirty).toBe(false);
	});

	it("persists a staged graph choice when its mechanics normalize the level history", () => {
		engine.begin();
		const decision = engine.manifest.decisions.find(item => item.type === "skills");
		const liveBefore = state.toJson();

		engine.stageGraphMutation(decision.id, ["perception"], {
			apply: ({state: candidate}) => candidate.updateLevelChoice(1, {note: "Choice staged"}),
		});

		expect(engine.manifest.decisions.find(item => item.id === decision.id)).toMatchObject({
			selection: ["perception"],
			status: "resolved",
		});
		expect(engine.state.getLevelHistoryEntry(1).choices.skills).toEqual(["perception"]);
		expect(state.toJson()).toEqual(liveBefore);
	});

	it("rolls back if mechanics remove the staged decision instead of replacing its row", () => {
		engine.begin();
		const decision = engine.manifest.decisions.find(item => item.type === "skills");
		const beforeState = engine.state.toJson();
		const beforeManifest = JSON.parse(JSON.stringify(engine.manifest));

		expect(() => engine.stageGraphMutation(decision.id, ["perception"], {
			apply: ({state: candidate}) => {
				const entry = candidate.getLevelHistoryEntry(1);
				entry.decisions = entry.decisions.filter(item => item.semanticKey !== decision.semanticKey);
			},
		})).toThrow("staged progression decision is no longer available");
		expect(engine.state.toJson()).toEqual(beforeState);
		expect(engine.manifest).toEqual(beforeManifest);
		expect(engine.isDirty).toBe(false);
	});

	it("applies a valid candidate atomically and supports one-step undo", async () => {
		engine.begin();
		engine.state.updateLevelChoice(1, {skills: ["perception"]});
		engine.markDirty();

		await engine.apply();
		expect(state.getLevelHistoryEntry(1).choices.skills).toEqual(["perception"]);
		expect(page.saveCharacter).toHaveBeenCalledTimes(1);
		expect(page.renderCharacter).toHaveBeenCalledTimes(1);

		await engine.undo();
		expect(state.getLevelHistoryEntry(1).choices.skills).toEqual(["athletics"]);
		expect(engine.canUndo).toBe(false);
	});

	it("rolls live state back if persistence fails", async () => {
		page.saveCharacter.mockRejectedValueOnce(new Error("save failed"));
		engine.begin();
		engine.state.updateLevelChoice(1, {skills: ["perception"]});
		engine.markDirty();

		await expect(engine.apply()).rejects.toThrow("save failed");
		expect(state.getLevelHistoryEntry(1).choices.skills).toEqual(["athletics"]);
	});

	it.each([false, undefined])("does not publish a draft or consume safe Undo on save status %s", async status => {
		engine.begin();
		await engine.stageCandidateMutation(({state: candidate}) => candidate.setName("First edit"));
		await engine.apply();
		engine.begin();
		await engine.stageCandidateMutation(({state: candidate}) => candidate.setName("Second edit"));
		const draft = engine.state;
		const live = state._data;
		page.saveCharacter.mockResolvedValueOnce(status);
		await expect(engine.apply()).rejects.toThrow(/sav/i);
		expect(state._data).toBe(live);
		expect(state.getName()).toBe("First edit");
		expect(engine.state).toBe(draft);
		expect(engine.state.getName()).toBe("Second edit");
		expect(engine.isDirty).toBe(true);
		expect(page.renderCharacter).toHaveBeenCalledTimes(1);
		engine.cancel();
		expect(engine.canUndo).toBe(true);
		page.saveCharacter.mockResolvedValueOnce(status);
		await expect(engine.undo()).rejects.toThrow(/sav/i);
		expect(engine.canUndo).toBe(true);
		expect(state._data).toBe(live);
		expect(await engine.undo()).toBe(true);
		expect(state.getName()).not.toBe("First edit");
	});

	it("does not reconcile the live actor or replace the global sheet handle when opening or checking a draft", async () => {
		state._data.hp.temp = -2;
		const original = structuredClone(state._data);
		engine.begin();
		expect(globalThis.__csState).toBe(state);
		expect(engine.syncCleanDraft()).toBe(false);
		await engine.stageCandidateMutation(({state: candidate}) => candidate.setName("Staged"));
		state._data._pendingZeroHpIntervention = {id: "needs-a-decision"};
		await expect(engine.apply()).rejects.toThrow(/character changed/i);
		expect(state._data).toEqual({...original, _pendingZeroHpIntervention: {id: "needs-a-decision"}});
		expect(page.saveCharacter).not.toHaveBeenCalled();
	});

	it("Undo restores exact original raw resources instead of accepting migration loss", async () => {
		state._data.resources.push({id: "old-resource", name: "Second Wind", max: 1, current: 1, recharge: "short", featureId: "legacy-feature"});
		const original = structuredClone(state._data);
		engine.begin();
		await engine.stageCandidateMutation(({state: candidate}) => candidate.setName("Background repair"));
		await engine.apply();
		await engine.undo();
		expect(state._data).toEqual(original);
		expect(state._data.resources).toContainEqual(expect.objectContaining({id: "old-resource", current: 1}));
	});

	it("refuses to overwrite live changes made while the draft was open", async () => {
		engine.begin();
		engine.state.updateLevelChoice(1, {skills: ["perception"]});
		engine.markDirty();
		state.setCurrentHp(3);

		await expect(engine.apply()).rejects.toThrow("live character changed");
		expect(state.getCurrentHp()).toBe(3);
		expect(page.saveCharacter).not.toHaveBeenCalled();
	});

	it("refreshes an untouched draft after the live character changes", () => {
		engine.begin();
		state.updateLevelChoice(1, {skills: []});

		expect(engine.syncCleanDraft()).toBe(true);
		expect(engine.manifest.decisions.find(decision => decision.type === "skills")?.status).toBe("missing");
	});

	it("keeps an unchanged clean draft and never replaces a dirty draft", () => {
		engine.begin();
		const cleanDraft = engine.state;
		expect(engine.syncCleanDraft()).toBe(false);
		expect(engine.state).toBe(cleanDraft);

		engine.markDirty();
		const dirtyDraft = engine.state;
		state.updateLevelChoice(1, {skills: []});
		expect(engine.syncCleanDraft()).toBe(false);
		expect(engine.state).toBe(dirtyDraft);
	});

	it("keeps an in-flight edit on its own draft when the live sheet refreshes", async () => {
		engine.begin();
		const draft = engine.state;
		let finish;
		const pending = engine.stageCandidateMutation(async ({state: candidate}) => {
			await new Promise(resolve => { finish = resolve; });
			candidate.updateLevelChoice(1, {skills: ["perception"]});
		});
		state.setCurrentHp(3);
		const refreshed = engine.syncCleanDraft();
		finish();
		await pending;
		expect(refreshed).toBe(false);
		expect(engine.state).toBe(draft);
		expect(engine.state.getLevelHistoryEntry(1).choices.skills).toEqual(["perception"]);
		await expect(engine.apply()).rejects.toThrow("live character changed");
		expect(page.saveCharacter).not.toHaveBeenCalled();
		expect(state.getCurrentHp()).toBe(3);
	});

	it("warns for legacy unknown pending choices and rolls back newly created ones", async () => {
		state._data.pendingFeatureChoices = [{
			id: "legacy-pending",
			featureName: "Legacy Feature",
			kind: "skill",
			options: ["arcana", "history"],
			count: 1,
		}];
		engine.begin();
		expect(engine.getValidation().warnings).toEqual(expect.arrayContaining([
			expect.objectContaining({code: "unknown-pending-choice"}),
		]));

		const before = engine.state.toJson();
		await expect(engine.stageCandidateMutation(({state: candidate}) => {
			candidate._data.pendingFeatureChoices.push({
				id: "new-pending",
				featureName: "New Unsupported Feature",
				kind: "skill",
				options: ["arcana", "history"],
				count: 1,
			});
		})).rejects.toThrow(/unrepresented pending choice/i);
		expect(engine.state.toJson()).toEqual(before);
		expect(engine.isDirty).toBe(false);
	});

	it("preserves ledger ownership through an incomplete-to-complete manifest transition", async () => {
		state.addSkillProficiency("athletics");
		const skillDecision = state.getLevelHistoryEntry(1).decisions.find(decision => decision.type === "skills");
		state.claimProgressionOwnership("skills", "athletics", skillDecision.semanticKey);
		state._data.progressionOwnership.initialized = true;
		expect(state.loadFromJson(state.toJson())).not.toBe(false);
		const originalSnapshot = state.toJson();
		page.getClasses = () => [];

		engine.begin();
		engine.refreshManifest();

		expect(engine.manifest.issues).toEqual(expect.arrayContaining([
			expect.objectContaining({code: "missing-class-data"}),
		]));
		expect(engine.state.toJson()).toEqual(originalSnapshot);
		expect(engine.state.getSkillProficiency("athletics")).toBe(1);

		page.getClasses = () => [classData];
		engine.refreshManifest();
		await engine.apply();

		expect(state.getSkillProficiency("athletics")).toBe(1);
		expect(state.getLevelHistoryEntry(1)).toMatchObject({
			choices: {skills: ["athletics"]},
			manifestComplete: true,
			decisions: expect.arrayContaining([
				expect.objectContaining({type: "skills", status: "resolved", selection: ["athletics"]}),
			]),
		});
	});

	it("retains staged receipts through reconciliation and a single persistence pass", async () => {
		engine.begin();
		const decision = engine.manifest.decisions.find(item => item.type === "skills");
		const refreshSpy = jest.spyOn(engine, "refreshManifest");
		const persistSpy = jest.spyOn(engine, "_persistManifest");
		await engine.stageGraphMutation(decision.id, ["perception"], {
			reverseParent: true,
			apply: ({state: candidate}) => {
				candidate.addSkillProficiency("perception");
				candidate.claimProgressionOwnership("skills", "perception", decision.semanticKey);
			},
		});
		const next = engine.manifest.decisions.find(item => item.semanticKey === decision.semanticKey);
		expect(next.receipt).toMatchObject({
			sourceDecisionKey: decision.semanticKey,
			effects: expect.arrayContaining([
				expect.objectContaining({type: "ownership"}),
			]),
		});
		expect(refreshSpy).toHaveBeenCalledTimes(1);
		expect(persistSpy).toHaveBeenCalledTimes(1);
	});
});
