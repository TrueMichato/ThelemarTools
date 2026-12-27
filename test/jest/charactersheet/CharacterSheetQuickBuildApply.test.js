import "./setup.js";
import {jest} from "@jest/globals";
import "../../../js/charactersheet/charactersheet-class-utils.js";
import "../../../js/charactersheet/charactersheet-quickbuild.js";

const CharacterSheetQuickBuild = globalThis.CharacterSheetQuickBuild;

describe("CharacterSheetQuickBuild _applyQuickBuild", () => {
	test("preserves a selected TGTT Chained Fury subclass for level-up analysis", () => {
		const qb = Object.create(CharacterSheetQuickBuild.prototype);
		qb._selections = {
			subclasses: {
				"Barbarian_TGTT": {name: "Path of the Chained Fury", shortName: "Chained Fury", source: "TGTT"},
			},
		};
		qb._state = {getClasses: jest.fn(() => [])};
		expect(qb._getSubclassForClass("Barbarian", "TGTT", 14)).toMatchObject({
			shortName: "Chained Fury",
			source: "TGTT",
		});
	});

	test("an empty plan cannot save stale spell or mastery picks", async () => {
		const state = {
			setWeaponMasteries: jest.fn(),
			recordLevelChoice: jest.fn(),
			setSpellMasterySpells: jest.fn(),
			setSignatureSpells: jest.fn(),
		};
		const page = {getState: () => state, saveCharacter: jest.fn()};
		const qb = new CharacterSheetQuickBuild(page);
		qb._targetLevel = 1;
		qb._fromLevel = 1;
		qb._selections.spellMasterySpells = [{name: "Shield", source: "PHB", level: 1}];
		qb._selections.signatureSpells = [{name: "Fireball", source: "PHB", level: 3}];
		qb._selections.weaponMasteries = [];
		await expect(qb._applyQuickBuild()).rejects.toThrow("Target Level");
		expect(state.recordLevelChoice).not.toHaveBeenCalled();
		expect(state.setSpellMasterySpells).not.toHaveBeenCalled();
		expect(state.setSignatureSpells).not.toHaveBeenCalled();
		expect(state.setWeaponMasteries).not.toHaveBeenCalled();
		expect(page.saveCharacter).not.toHaveBeenCalled();
	});

	test("builds spells step after resetting selections for builder quickbuild sorcerers", () => {
		const qb = Object.create(CharacterSheetQuickBuild.prototype);
		qb._state = {
			getClasses: jest.fn(() => []),
		};
		qb._page = {};
		qb._classAllocations = [{
			className: "Sorcerer",
			classSource: "TGTT",
		}];
		qb._getWeaponMasteryGains = jest.fn(() => ({newSlots: 0}));
		qb._getSubclassForClass = jest.fn(() => null);
		qb._analyzeLevels = jest.fn(() => [{
			className: "Sorcerer",
			classSource: "TGTT",
			classData: {
				name: "Sorcerer",
				source: "TGTT",
				spellcastingAbility: "cha",
				casterProgression: "full",
			},
			needsSubclass: false,
			hasAsi: false,
			optionalFeatureGains: [],
			featureOptions: [],
			expertiseGrants: [],
			languageGrants: [],
			isScholarLevel: false,
			isSpellbookLevel: false,
			isKnownCaster: true,
			knownSpellsGainAtLevel: 1,
			knownCantripsGainAtLevel: 1,
			knownMaxSpellLevel: 1,
			isPreparedCaster: false,
			preparedSpellsGainAtLevel: 0,
			preparedCantripsGainAtLevel: 0,
			preparedMaxSpellLevel: 0,
		}]);

		qb._resetSelections();

		expect(qb._selections.subclassChoices).toEqual({});
		expect(() => qb._buildWizardSteps()).not.toThrow();
		expect(qb._steps.some(step => step.id === "spells")).toBe(true);
	});

	test("showFromBuilder seeds builder subclass state before rendering the wizard", async () => {
		const qb = Object.create(CharacterSheetQuickBuild.prototype);
		const subclass = {name: "Divine Soul", source: "TGTT"};

		qb._state = {
			getClasses: jest.fn(() => []),
		};
		qb._showWizard = jest.fn(async () => {});

		await qb.showFromBuilder({
			classData: {name: "Sorcerer", source: "TGTT"},
			targetLevel: 3,
			subclass,
			subclassChoice: "Good",
		});

		expect(qb._classAllocations).toHaveLength(1);
		expect(qb._classAllocations[0].subclass).toEqual(subclass);
		expect(qb._selections.subclasses).toEqual({
			Sorcerer_TGTT: subclass,
		});
		expect(qb._selections.subclassChoices).toEqual({
			Sorcerer_TGTT: {key: "good", name: "Good"},
		});
		expect(qb._showWizard).toHaveBeenCalled();
	});

	test("rejects duplicate non-repeatable feats across Quick Build levels before applying", () => {
		const qb = Object.create(CharacterSheetQuickBuild.prototype);
		qb._state = {getFeats: () => []};
		qb._levelAnalysis = [
			{characterLevel: 4, className: "Fighter", classLevel: 4},
			{characterLevel: 8, className: "Fighter", classLevel: 8},
		];
		qb._selections = {
			asi: {
				Fighter_4: {mode: "feat", feat: {name: "Alert", source: "XPHB"}},
				Fighter_8: {mode: "feat", feat: {name: "Alert", source: "XPHB"}},
			},
			classFeatProgression: {},
		};

		expect(qb._getQuickBuildFeatSelectionIssues()).toEqual([
			expect.stringContaining("Alert"),
		]);
	});
});
