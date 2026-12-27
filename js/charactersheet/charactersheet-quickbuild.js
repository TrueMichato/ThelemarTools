import {CharacterSheetArtificerPlanPicker} from "./charactersheet-artificer-plan-picker.js";
import {CharacterSheetLevelUp} from "./charactersheet-levelup.js";
import {CharacterSheetProgressionReview} from "./charactersheet-progression-review.js";

/**
 * Character Sheet Quick Build
 * A guided wizard that allows players to create/level a character to any target level (1–20)
 * in one streamlined flow, collecting all leveling choices (subclass, ASIs/feats, optional features,
 * expertise, spells, HP) and batch-applying them.
 *
 * Supports:
 * - Single class and multiclass builds
 * - Entry from both the Builder (new characters) and header button (existing characters)
 * - Full interactive wizard with all choice points
 * - Average or rolled HP
 * - Batch spell selection
 */
class CharacterSheetQuickBuild {
	constructor (page) {
		this._page = page;
		this._state = page.getState();

		// Wizard navigation state
		this._currentStep = 0;
		this._steps = [];

		// Selection state
		this._targetLevel = 2;
		this._classAllocations = []; // [{classData, source, targetLevel, startLevel, order}]
		this._fromLevel = 0; // Starting character level (0 for new, >0 for existing)

		// Per-level analysis results
		this._levelAnalysis = []; // [{level, classData, classEntry, needsSubclass, hasAsi, ...}]

		// Tracks `levelKey`s whose HP roll value was edited by hand in the HP step,
		// so "Re-roll All" doesn't clobber explicit user input.
		this._hpRollsManual = new Set();

		// Collected choices
		this._selections = {
			subclasses: {}, // {className: subclassData}
			subclassChoices: {}, // {className_source: {key, name}}
			asi: {}, // {levelKey: {abilityChoices: {}, feat: null, isBoth: false}}
			optionalFeatures: {}, // {levelKey: {featureTypeKey: [optionObj, ...]}}
			classFeatProgression: {}, // {levelKey: [{progressionName, category, feat, featChoices}, ...]} — Fighting Style etc.
			featureOptions: {}, // {levelKey: {featureKey: [optionObj, ...]}}
			expertise: {}, // {levelKey: {featureName: [skill, ...]}}
			languages: {}, // {levelKey: {featureName: [language, ...]}}
			scholarSkill: null,
			spellbookSpells: [], // [{name, source, level, ...}]
			spellMasterySpells: [],
			signatureSpells: [],
			spells: [], // batch spell selections
			hpMethod: "average", // "average" or "roll"
			hpRolls: {}, // {levelKey: rollResult}
			_combatTraditions: [], // TGTT combat tradition selections (base)
			_subclassChoiceTraditions: [], // TGTT subclass-choice picks (separate cap)
			weaponMasteries: null, // XPHB weapon mastery selections (null = step not yet seeded; see _renderWeaponMasteryStep)
			artificerPlanDecisions: [],
		};

		// Modal/overlay reference
		this._overlay = null;
		this._isActive = false;
	}

	// ==========================================
	// Public API
	// ==========================================

	/**
	 * Show the Quick Build wizard for an existing character
	 * Entry point from the header "Quick Build" button
	 */
	async showQuickBuild () {
		if (this._isActive || this._isApplying) return;
		const context = this._page.getCharacterCommitContext?.();
		const totalLevel = this._state.getTotalLevel();
		if (totalLevel >= 20) {
			JqueryUtil.doToast({type: "warning", content: "Character is already at maximum level (20)."});
			return;
		}
		if (totalLevel < 1) {
			JqueryUtil.doToast({type: "warning", content: "Please create a character first using the Builder."});
			return;
		}

		this._draft = {context, save: !this._page._isTemporaryCharacter?.()};
		this._fromLevel = totalLevel;
		this._targetLevel = Math.min(20, totalLevel + 1);

		// Pre-fill class allocations from existing classes
		this._classAllocations = this._state.getClasses().map(c => ({
			className: c.name,
			classSource: c.source,
			classData: null, // Will be resolved
			currentLevel: c.level,
			targetLevel: c.level, // Start with current levels
			subclass: c.subclass || null,
		}));

		this._resetSelections();
		await this._showWizard();
	}

	/**
	 * Show the Quick Build wizard during character creation (Builder handoff)
	 * @param {Object} opts
	 * @param {Object} opts.classData - The selected class data
	 * @param {number} opts.targetLevel - Target level to build to
	 * @param {?Object} [opts.subclass] - Preselected subclass from Builder
	 * @param {?Object|string} [opts.subclassChoice] - Preselected subclass choice from Builder
	 * @param {*} [opts.context] - Starting actor pinned before the delayed handoff
	 * @param {{save?: boolean, onBuilt?: Function}} [options] - Spawner finalization
	 */
	async showFromBuilder ({classData, targetLevel, subclass = null, subclassChoice = null, context = this._page?.getCharacterCommitContext?.()}, {save = true, onBuilt = null} = {}) {
		if (this._isActive || this._isApplying) throw new Error("Quick Build is already open.");
		const draft = this._draft = {context, save, onBuilt};
		const check = () => {
			if (draft !== this._draft || (context && (context.state !== this._state || !context.isCurrent() || this._state.getTotalLevel() !== 1))) {
				throw new Error("The starting character changed. Open Quick Build again.");
			}
		};
		check();
		const classKey = `${classData.name}_${classData.source}`;
		const existingClass = this._state.getClasses().find(c => c.name === classData.name && c.source === classData.source);
		if (context && !existingClass) throw new Error("The starting class changed. Open Quick Build again.");
		let normalizedSubclassChoice = CharacterSheetClassUtils.normalizeSubclassChoice(subclassChoice)
			|| CharacterSheetClassUtils.normalizeSubclassChoice(existingClass?.subclassChoice);
		let resolvedSubclass = subclass || existingClass?.subclass || null;
		if (CharacterSheetClassUtils.hasNamedSubclassChoice(resolvedSubclass) && !normalizedSubclassChoice) {
			const options = CharacterSheetClassUtils.getNamedSubclassChoiceOptions(resolvedSubclass);
			const prompt = CharacterSheetClassUtils.getNamedSubclassChoicePrompt(resolvedSubclass);
			normalizedSubclassChoice = await InputUiUtil.pGetUserEnum({
				title: prompt?.title || "Subclass Choice",
				values: options,
				fnDisplay: opt => opt.name,
				isResolveItem: true,
				zIndex: 10002,
				htmlDescription: `<div>${prompt?.description || "Choose your subclass path."}</div>`,
			});
			check();
			// A cancelled handoff must not leave a preselected subclass whose required
			// nested choice can no longer be opened from the Quick Build subclass step.
			if (!normalizedSubclassChoice) resolvedSubclass = null;
		}

		this._fromLevel = 1; // Builder creates at level 1
		this._targetLevel = targetLevel;

		this._classAllocations = [{
			className: classData.name,
			classSource: classData.source,
			classData: classData,
			currentLevel: 1,
			targetLevel: targetLevel,
			subclass: resolvedSubclass,
		}];

		this._resetSelections();
		if (resolvedSubclass) this._selections.subclasses[classKey] = resolvedSubclass;
		if (normalizedSubclassChoice) this._selections.subclassChoices[classKey] = normalizedSubclassChoice;
		await this._showWizard();
	}

	/**
	 * Check if Quick Build is currently active
	 */
	get isActive () { return this._isActive; }

	// ==========================================
	// Selection Reset
	// ==========================================

	_resetSelections () {
		this._selections = {
			subclasses: {},
			subclassChoices: {},
			asi: {},
			optionalFeatures: {},
			classFeatProgression: {}, // {levelKey: [{progressionName, category, feat, featChoices}, ...]} — Fighting Style etc.
			featureOptions: {},
			expertise: {},
			languages: {},
			scholarSkill: null,
			spellbookSpells: [],
			spellMasterySpells: [],
			signatureSpells: [],
			knownSpells: [], // Known-caster spells (Sorcerer, Bard, etc.)
			knownCantrips: [], // Known-caster cantrips
			knownSpellsByLevel: {}, // {characterLevel: {className, classSource, classLevel, spells, cantrips}}
			preparedSpells: [], // Prepared-caster spells (XPHB Warlock, etc.)
			preparedCantrips: [], // Prepared-caster cantrips
			spells: [],
			hpMethod: "average",
			hpRolls: {},
			_combatTraditions: [],
			_subclassChoiceTraditions: [],
			weaponMasteries: null,
			artificerPlanDecisions: [],
		};
		this._levelAnalysis = [];
		this._steps = [];
		this._currentStep = 0;
		this._hpRollsManual = new Set();
		this._activeKnownSpellCharacterLevel = null;
	}

	// ==========================================
	// Level Analysis Engine
	// ==========================================

	/**
	 * Resolve class data objects from the page's loaded data
	 */
	_resolveClassData () {
		const allClasses = this._page.getClasses();
		for (const alloc of this._classAllocations) {
			if (!alloc.classData) {
				alloc.classData = allClasses.find(c => c.name === alloc.className && c.source === alloc.classSource);
			}
		}
	}

	/**
	 * Analyze all levels from current to target, determining what choices are needed at each level.
	 * Returns an array of per-level analysis objects.
	 */
	_analyzeLevels () {
		this._resolveClassData();
		this._levelAnalysis = [];

		// Build a level-by-level plan: which class gains a level at each character level
		const levelPlan = this._buildLevelPlan();

		// Track running state for analysis
		let runningOptionalFeatureCounts = {}; // {featureTypeKey: count}

		for (const planEntry of levelPlan) {
			const {characterLevel, className, classSource, classLevel, classData} = planEntry;

			if (!classData) {
				// eslint-disable-next-line no-console
				console.warn(`[QuickBuild] No class data found for ${className}`);
				continue;
			}

			// Get the subclass (may have been selected in an earlier level's choice).
			// Resolve a shallow `{name, source}` ref (from existing state or a fresh
			// selection) to the canonical full subclass so its
			// `optionalfeatureProgression` (Arcane Shot "AS", Maneuvers "MV:B") is
			// visible to `_getOptionalFeatureGains` — without this, picking a subclass
			// at L3 never surfaces its optional-feature picks in the rebuilt wizard.
			const subclassLevel = CharacterSheetClassUtils.getSubclassLevel(classData);
			const subclass = classLevel < subclassLevel ? null : this._resolveSubclassFull(
				this._getSubclassForClass(className, classSource, classLevel),
				className, classSource,
			);

			// Get features for this class level
			const features = this._getLevelFeatures(classData, classLevel, subclass);

			// A rebuild can remove the picker, never the acquisition.
			const acquiresSubclass = classLevel === subclassLevel;
			const needsSubclass = acquiresSubclass && !this._hasSubclass(className, classSource);

			const improvement = CharacterSheetClassUtils.getImprovementOpportunity(classData, classLevel, {
				grantBoth: !!this._state.shouldGrantBothAsiAndFeat?.(characterLevel),
				classFeatures: this._page.getClassFeatures(),
			});
			const hasAsi = !!improvement;

			const optionalFeatureGains = this._getOptionalFeatureGains(
				classData, classLevel, runningOptionalFeatureCounts, subclass,
			);

			// Class-level featProgression picks (2024/TGTT Fighting Style etc.); excludes
			// Epic Boon. Also includes the SUBCLASS's own featProgression (e.g. XPHB
			// Champion Fighter's Additional Fighting Style at L7) via `subclass`.
			const classFeatProgressionGains = CharacterSheetClassUtils.getClassFeatProgressionGains(classData, classLevel - 1, classLevel, subclass);

			const featureOptions = this._getFeatureOptionsForLevel(features, classLevel)
				// Filter out option groups where ALL options are optional features — those are
				// handled by optionalfeatureProgression in the Class Options step (e.g. Battle Tactics)
				.filter(optGroup => !optGroup.options.every(opt => opt.type === "optionalfeature"));
			const expertiseGrants = this._getExpertiseGrantsForLevel(features);
			const languageGrants = this._getLanguageGrantsForLevel(features);

			// Check for Wizard-specific features
			const isWizard = classData.name === "Wizard";
			const isXPHBWizard = isWizard && (CharacterSheetClassUtils.is2024Source(classSource) || CharacterSheetClassUtils.is2024Source(classData.source));
			const isScholarLevel = isXPHBWizard && classLevel === 2;
			const isSpellbookLevel = isWizard && classLevel >= 2;

			// Spellcasting model is resolved once via the shared resolver so the known/prepared
			// split agrees with the state classifier. In 2024 the canonical known casters
			// (Bard/Ranger/Sorcerer/Warlock) carry preparedSpellsProgression but remain "known".
			const spellModel = CharacterSheetClassUtils.getClassSpellcastingModel({name: className, source: classSource, classData});

			// Known-spell caster detection (Sorcerer, Bard, Ranger, Warlock, etc.)
			let isKnownCaster = false;
			let knownSpellsGainAtLevel = 0;
			let knownCantripsGainAtLevel = 0;
			let knownMaxSpellLevel = 0;

			if (!isWizard && spellModel === "known") {
				const newKnown = CharacterSheetClassUtils.getKnownSpellsAtLevel(classData, className, classLevel);
				if (newKnown !== null) {
					isKnownCaster = true;
					const prevKnown = classLevel >= 2 ? (CharacterSheetClassUtils.getKnownSpellsAtLevel(classData, className, classLevel - 1) || 0) : 0;
					knownSpellsGainAtLevel = Math.max(0, newKnown - prevKnown);

					const newCantrips = CharacterSheetClassUtils.getCantripsAtLevel(classData, className, classLevel);
					if (newCantrips !== null) {
						const prevCantrips = classLevel >= 2 ? (CharacterSheetClassUtils.getCantripsAtLevel(classData, className, classLevel - 1) || 0) : 0;
						knownCantripsGainAtLevel = Math.max(0, newCantrips - prevCantrips);
					}

					knownMaxSpellLevel = CharacterSheetClassUtils.getMaxSpellLevelFromProgression(classData.casterProgression, classLevel);
				}
			}

			// Check for weapon mastery progression
			const weaponMasteryCount = this._getWeaponMasteryCountAtLevel(classData, classLevel);

			// Prepared-spell caster detection (XPHB Warlock, etc.)
			let isPreparedCaster = false;
			let preparedSpellsGainAtLevel = 0;
			let preparedCantripsGainAtLevel = 0;
			let preparedMaxSpellLevel = 0;

			if (!isWizard && !isKnownCaster && spellModel === "prepared" && classData.preparedSpellsProgression) {
				isPreparedCaster = true;
				const prog = classData.preparedSpellsProgression;
				const newPrepared = prog[classLevel - 1] || 0;
				const prevPrepared = classLevel >= 2 ? (prog[classLevel - 2] || 0) : 0;
				preparedSpellsGainAtLevel = Math.max(0, newPrepared - prevPrepared);

				const newCantrips = CharacterSheetClassUtils.getCantripsAtLevel(classData, className, classLevel);
				if (newCantrips !== null) {
					const prevCantrips = classLevel >= 2 ? (CharacterSheetClassUtils.getCantripsAtLevel(classData, className, classLevel - 1) || 0) : 0;
					preparedCantripsGainAtLevel = Math.max(0, newCantrips - prevCantrips);
				}

				preparedMaxSpellLevel = CharacterSheetClassUtils.getMaxSpellLevelFromProgression(classData.casterProgression, classLevel);
			}

			// Update running optional feature counts
			for (const gain of optionalFeatureGains) {
				const key = gain.featureTypes.join("_");
				runningOptionalFeatureCounts[key] = (runningOptionalFeatureCounts[key] || 0) + gain.newCount;
			}

			const analysis = {
				characterLevel,
				className,
				classSource,
				classLevel,
				classData,
				subclass,
				features,
				acquiresSubclass,
				needsSubclass,
				hasAsi,
				improvement,
				optionalFeatureGains,
				classFeatProgressionGains,
				featureOptions,
				expertiseGrants,
				languageGrants,
				isScholarLevel,
				isSpellbookLevel,
				isWizard,
				isKnownCaster,
				knownSpellsGainAtLevel,
				knownCantripsGainAtLevel,
				knownMaxSpellLevel,
				isPreparedCaster,
				preparedSpellsGainAtLevel,
				preparedCantripsGainAtLevel,
				preparedMaxSpellLevel,
				weaponMasteryCount,
			};

			this._levelAnalysis.push(analysis);
		}

		return this._levelAnalysis;
	}

	/**
	 * Build a level-by-level plan determining which class gains a level at each character level.
	 * For single class: straightforward level 2→N.
	 * For multiclass: respects the user's class allocation order.
	 */
	_buildLevelPlan () {
		const plan = [];
		let characterLevel = this._fromLevel;

		// For simple single-class case
		if (this._classAllocations.length === 1) {
			const alloc = this._classAllocations[0];
			const startClassLevel = alloc.currentLevel;
			for (let cl = startClassLevel + 1; cl <= alloc.targetLevel; cl++) {
				characterLevel++;
				plan.push({
					characterLevel,
					className: alloc.className,
					classSource: alloc.classSource,
					classLevel: cl,
					classData: alloc.classData,
					isNewClass: cl === 1,
				});
			}
			return plan;
		}

		// Multiclass: iterate allocations in order
		// Each allocation specifies a class and how many levels to go up
		// First, process existing classes' additional levels, then new classes
		const classLevelTrackers = {};
		for (const alloc of this._classAllocations) {
			classLevelTrackers[`${alloc.className}_${alloc.classSource}`] = alloc.currentLevel || 0;
		}

		for (const alloc of this._classAllocations) {
			const key = `${alloc.className}_${alloc.classSource}`;
			const startAt = classLevelTrackers[key];
			for (let cl = startAt + 1; cl <= alloc.targetLevel; cl++) {
				characterLevel++;
				if (characterLevel > 20) break;
				plan.push({
					characterLevel,
					className: alloc.className,
					classSource: alloc.classSource,
					classLevel: cl,
					classData: alloc.classData,
					isNewClass: cl === 1,
				});
				classLevelTrackers[key] = cl;
			}
		}

		return plan;
	}

	// ==========================================
	// Level-Up Logic (shared via CharacterSheetClassUtils)
	// ==========================================

	_hasSubclass (className, classSource) {
		const key = `${className}_${classSource}`;
		const selected = this._selections.subclasses[key];
		if (selected) return !CharacterSheetClassUtils.hasNamedSubclassChoice(selected) || !!this._selections.subclassChoices[key];
		// Check if existing character has a subclass for this class
		const existing = this._state.getClasses().find(c => c.name === className && c.source === classSource);
		return !!existing?.subclass;
	}

	_getSubclassForClass (className, classSource, classLevel) {
		// Check quick build selection first
		const selected = this._selections.subclasses[`${className}_${classSource}`];
		if (selected) return selected;
		// Check existing character
		const existing = this._state.getClasses().find(c => c.name === className && c.source === classSource);
		return existing?.subclass || null;
	}

	/**
	 * Resolve a (possibly shallow) subclass reference to the canonical full
	 * subclass object from the loaded classData. Returns the input unchanged
	 * if classData can't be located. Cheap when called per picker.
	 * @param {object|null|undefined} subclass
	 * @param {string} className
	 * @param {string} classSource
	 * @returns {object|null}
	 */
	_resolveSubclassFull (subclass, className, classSource) {
		if (!subclass) return subclass || null;
		const classData = this._page.getClasses?.()?.find(
			c => c.name === className && c.source === classSource,
		);
		return CharacterSheetClassUtils.resolveFullSubclass(subclass, classData);
	}

	_getLevelFeatures (classData, level, subclass = null) {
		const classFeatures = this._page.getClassFeatures();
		const subclassFeatures = this._page.getSubclassFeatures?.() || [];
		return CharacterSheetClassUtils.getLevelFeatures(classData, level, subclass, classFeatures, subclassFeatures);
	}

	_getOptionalFeatureGains (classData, classLevel, runningCounts, subclassData = null) {
		const synthetic = [];
		for (const [key, count] of Object.entries(runningCounts || {})) {
			const featureTypes = key.split("_").filter(Boolean);
			for (let i = 0; i < Number(count || 0); ++i) {
				synthetic.push({
					id: `quickbuild-${key}-${i}`,
					name: `Quick Build ${key} ${i + 1}`,
					featureType: "Optional Feature",
					optionalFeatureTypes: featureTypes,
				});
			}
		}
		const stateView = {
			getFeatures: () => [...(this._state.getFeatures?.() || []), ...synthetic],
		};
		return CharacterSheetClassUtils
			.getOptionalFeatureGains(classData, 0, classLevel, stateView, subclassData)
			.filter(gain => gain.newCount > 0)
			.map(gain => ({...gain, replacementCount: 0, replacementLabel: null}));
	}

	_getFeatureOptionsForLevel (features, level) {
		const classFeatures = this._page.getClassFeatures();
		return CharacterSheetClassUtils.getFeatureOptionsForLevel(features, level, classFeatures);
	}

	_getExpertiseGrantsForLevel (features) {
		return CharacterSheetClassUtils.getExpertiseGrantsForLevel(features);
	}

	_getLanguageGrantsForLevel (features) {
		return CharacterSheetClassUtils.getLanguageGrantsForLevel(features);
	}

	/**
	 * Get weapon mastery count at a given class level.
	 *
	 * Delegates to {@link CharacterSheetClassUtils.getWeaponMasteryCountAtLevel}, which
	 * combines the table-column count with a classFeature fallback. The previous TABLE-ONLY
	 * implementation returned 0 for classes (e.g. Illrigger) that grant Weapon Mastery via a
	 * class FEATURE rather than a "Weapon Mastery" table column, so QuickBuild silently
	 * skipped the mastery-picker step that level-up and the builder both offer (R22 #1).
	 * Returns 0 if the class doesn't have a Weapon Mastery progression.
	 */
	_getWeaponMasteryCountAtLevel (classData, level) {
		return CharacterSheetClassUtils.getWeaponMasteryCountAtLevel(
			classData,
			level,
			this._page.getClassFeatures?.() || [],
		);
	}

	/**
	 * Get the ability score bonus amount from a feat with a choosable ability.
	 * @param {Object} feat - The feat object
	 * @returns {number} The ability increase amount (usually 1), or 0 if no choosable ability
	 */
	_getFeatAbilityAmount (feat) {
		if (!feat?.ability) return 0;
		for (const ab of feat.ability) {
			if (ab.choose) return ab.choose.amount || 1;
		}
		return 0;
	}

	// ==========================================
	// Wizard Step Generation
	// ==========================================

	/**
	 * Build wizard steps based on the level analysis.
	 * Steps with no applicable choices are skipped.
	 */
	_buildWizardSteps () {
		this._steps = [];

		// Step 1: Target Level & Class Allocation (always shown)
		this._steps.push({
			id: "target",
			label: "Target Level",
			icon: "🎯",
			required: true,
			render: (content) => this._renderTargetStep(content),
			validate: () => this._validateTargetStep(),
		});

		const analysis = this._analyzeLevels();
		if (analysis.length === 0) return;

		// Step 2: Subclass Selection (if any class needs one)
		const subclassLevels = analysis.filter(a => a.needsSubclass);
		if (subclassLevels.length > 0) {
			this._steps.push({
				id: "subclass",
				label: "Subclass",
				icon: "📚",
				required: true,
				data: subclassLevels,
				render: (content) => this._renderSubclassStep(content, subclassLevels),
				validate: () => this._validateSubclassStep(subclassLevels),
			});
		}

		const artificerPlanLevels = analysis.filter(a =>
			globalThis.CharacterSheetArtificerPlans?.isExactOwner?.({
				className: a.className,
				classSource: a.classSource,
			}) && Number(a.classLevel) >= 2,
		);
		if (artificerPlanLevels.length) {
			const hasRequiredArtificerPlans = this._getArtificerPlanOpportunities(artificerPlanLevels)
				.some(opportunity => opportunity.required);
			this._steps.push({
				id: "artificer-plans",
				label: "Magic Item Plans",
				icon: "🛠️",
				required: hasRequiredArtificerPlans,
				data: artificerPlanLevels,
				render: content => this._renderArtificerPlanStep(content, artificerPlanLevels),
				validate: () => this._validateArtificerPlanStep(artificerPlanLevels),
			});
		}

		// Step 3: ASI / Feat Selection (if any level grants ASI)
		const asiLevels = analysis.filter(a => a.hasAsi);
		if (asiLevels.length > 0) {
			this._steps.push({
				id: "asi",
				label: "ASI / Feats",
				icon: "📈",
				required: true,
				data: asiLevels,
				render: (content) => this._renderAsiStep(content, asiLevels),
				validate: () => this._validateAsiStep(asiLevels),
			});
		}

		// Step 4: Class Options / Optional Features (if any level has them)
		const optFeatLevels = analysis.filter(a => a.optionalFeatureGains.length > 0);
		if (optFeatLevels.length > 0) {
			this._steps.push({
				id: "optfeatures",
				label: "Class Options",
				icon: "✨",
				required: true,
				data: optFeatLevels,
				render: (content) => this._renderOptionalFeaturesStep(content, optFeatLevels),
				validate: () => this._validateOptionalFeaturesStep(optFeatLevels),
			});
		}

		// Step 4b: Class Feats (class-level featProgression — Fighting Style, etc.)
		const classFeatLevels = analysis.filter(a => (a.classFeatProgressionGains || []).length > 0);
		if (classFeatLevels.length > 0) {
			const onlyName = classFeatLevels.length === 1 && classFeatLevels[0].classFeatProgressionGains.length === 1
				? classFeatLevels[0].classFeatProgressionGains[0].progressionName
				: "Class Feats";
			this._steps.push({
				id: "classfeats",
				label: onlyName,
				icon: "⚔️",
				required: true,
				data: classFeatLevels,
				render: (content) => this._renderClassFeatProgressionStep(content, classFeatLevels),
				validate: () => this._validateClassFeatProgressionStep(classFeatLevels),
			});
		}

		// Step 5: Feature Choices (if any level has embedded options)
		const featureOptionLevels = analysis.filter(a => a.featureOptions.length > 0);
		if (featureOptionLevels.length > 0) {
			this._steps.push({
				id: "featoptions",
				label: "Feature Choices",
				icon: "🎯",
				required: true,
				data: featureOptionLevels,
				render: (content) => this._renderFeatureOptionsStep(content, featureOptionLevels),
				validate: () => this._validateFeatureOptionsStep(featureOptionLevels),
			});
		}

		// Step 5b: Weapon Masteries (if any class gains new mastery slots)
		const masteryInfo = this._getWeaponMasteryGains(analysis);
		if (masteryInfo && masteryInfo.newSlots > 0) {
			this._steps.push({
				id: "weaponmastery",
				label: "Weapon Mastery",
				icon: "⚔️",
				required: true,
				data: masteryInfo,
				render: (content) => this._renderWeaponMasteryStep(content, masteryInfo),
				validate: () => this._validateWeaponMasteryStep(masteryInfo),
			});
		}

		// Step 6: Expertise & Languages (if any level has them)
		const expertiseLevels = analysis.filter(a => a.expertiseGrants.length > 0);
		const languageLevels = analysis.filter(a => a.languageGrants.length > 0);
		const scholarLevel = analysis.find(a => a.isScholarLevel);
		if (expertiseLevels.length > 0 || languageLevels.length > 0 || scholarLevel) {
			this._steps.push({
				id: "expertise",
				label: "Expertise",
				icon: "⭐",
				required: true,
				data: {expertiseLevels, languageLevels, scholarLevel},
				render: (content) => this._renderExpertiseStep(content, {expertiseLevels, languageLevels, scholarLevel}),
				validate: () => this._validateExpertiseStep({expertiseLevels, languageLevels, scholarLevel}),
			});
		}

		// Step 7: Spells (if any class is a spellcaster or wizard with spellbook)
		const hasSpellcasting = analysis.some(a => {
			const ability = CharacterSheetClassUtils.getSpellcastingAbility(a.classData);
			return !!ability;
		});
		const spellbookLevels = analysis.filter(a => a.isSpellbookLevel);

		// Keep known-caster acquisitions grouped by their owning level.
		const knownCasterLevels = analysis.filter(a => a.isKnownCaster && (a.knownSpellsGainAtLevel > 0 || a.knownCantripsGainAtLevel > 0));
		const knownCasterInfo = knownCasterLevels.length ? {
			levels: knownCasterLevels,
			levelBreakdown: knownCasterLevels.map(a => ({
				level: a.classLevel,
				className: a.className,
				spellsGain: a.knownSpellsGainAtLevel,
				cantripsGain: a.knownCantripsGainAtLevel,
			})),
		} : null;
		this._pruneKnownSpellSelections(knownCasterLevels);

		// Aggregate prepared-spell gains across all levels (XPHB Warlock, etc.)
		const preparedCasterLevels = analysis.filter(a => a.isPreparedCaster && (a.preparedSpellsGainAtLevel > 0 || a.preparedCantripsGainAtLevel > 0));
		let totalPreparedSpellsGain = 0;
		let totalPreparedCantripsGain = 0;
		let preparedMaxSpellLevel = 0;
		let preparedCasterClassName = null;
		let preparedCasterClassSource = null;
		for (const a of preparedCasterLevels) {
			totalPreparedSpellsGain += a.preparedSpellsGainAtLevel;
			totalPreparedCantripsGain += a.preparedCantripsGainAtLevel;
			preparedMaxSpellLevel = Math.max(preparedMaxSpellLevel, a.preparedMaxSpellLevel);
			preparedCasterClassName = a.className;
			preparedCasterClassSource = a.classSource;
		}
		const preparedCasterInfo = totalPreparedSpellsGain > 0 || totalPreparedCantripsGain > 0 ? {
			className: preparedCasterClassName,
			classSource: preparedCasterClassSource,
			totalSpells: totalPreparedSpellsGain,
			totalCantrips: totalPreparedCantripsGain,
			maxSpellLevel: preparedMaxSpellLevel,
		} : null;

		if (hasSpellcasting || spellbookLevels.length > 0 || knownCasterInfo || preparedCasterInfo) {
			this._steps.push({
				id: "spells",
				label: "Spells",
				icon: "🔮",
				required: true,
				data: {hasSpellcasting, spellbookLevels, knownCasterInfo, preparedCasterInfo},
				render: (content) => this._renderSpellsStep(content, {hasSpellcasting, spellbookLevels, knownCasterInfo, preparedCasterInfo}),
				validate: () => this._validateSpellsStep({hasSpellcasting, spellbookLevels, knownCasterInfo, preparedCasterInfo}),
			});
		}

		// Step 8: HP & Hit Dice (always shown)
		this._steps.push({
			id: "hp",
			label: "Hit Points",
			icon: "❤️",
			required: true,
			render: (content) => this._renderHpStep(content),
			validate: () => this._validateHpStep(),
		});

		// Step 9: Review & Confirm (always shown)
		this._steps.push({
			id: "review",
			label: "Review",
			icon: "✅",
			required: false,
			render: (content) => this._renderReviewStep(content),
			validate: () => true,
		});
	}

	// ==========================================
	// Wizard UI (Full-Screen Overlay)
	// ==========================================

	async _showWizard () {
		this._isActive = true;

		// Build initial steps (just target step; rest built after analysis)
		this._buildWizardSteps();

		// Create overlay
		this._overlay = e_({outer: `
			<div class="charsheet__quickbuild-overlay">
				<div class="charsheet__quickbuild-container">
					<div class="charsheet__quickbuild-header">
						<h3 class="charsheet__quickbuild-title">⚡ Quick Build</h3>
						<button class="ve-btn ve-btn-default ve-btn-xs charsheet__quickbuild-close" title="Cancel">✕</button>
					</div>
					<div class="charsheet__quickbuild-steps" id="quickbuild-steps"></div>
					<div class="charsheet__quickbuild-progress">
						<div class="charsheet__quickbuild-progress-bar">
							<div class="charsheet__quickbuild-progress-fill" id="quickbuild-progress-fill" style="width: 0%"></div>
						</div>
						<div class="charsheet__quickbuild-progress-text" id="quickbuild-progress-text">0% complete</div>
					</div>
					<div class="charsheet__quickbuild-content" id="quickbuild-content"></div>
					<div class="charsheet__quickbuild-nav">
						<button class="ve-btn ve-btn-default" id="quickbuild-prev" disabled>
							<span class="glyphicon glyphicon-chevron-left"></span> Previous
						</button>
						<div class="charsheet__quickbuild-nav-info" id="quickbuild-nav-info"></div>
						<button class="ve-btn ve-btn-primary" id="quickbuild-next">
							Next <span class="glyphicon glyphicon-chevron-right"></span>
						</button>
					</div>
				</div>
			</div>
		`});

		document.body.append(this._overlay);
		document.body.classList.add("has-quickbuild-overlay");

		// Wire events
		this._overlay.querySelector(".charsheet__quickbuild-close").addEventListener("click", () => this._closeWizard());
		this._overlay.querySelector("#quickbuild-prev").addEventListener("click", () => this._prevStep());
		this._overlay.querySelector("#quickbuild-next").addEventListener("click", () => this._nextStep());

		// Escape key closes the wizard
		this._escapeHandler = (e) => { if (e.key === "Escape" && !this._isApplying) this._closeWizard(); };
		document.addEventListener("keydown", this._escapeHandler);

		// Render initial step
		this._renderStepIndicators();
		this._renderCurrentStep();
	}

	async _closeWizard ({force = false} = {}) {
		const draft = this._draft;
		if (!force && this._currentStep > 0) {
			const confirm = await InputUiUtil.pGetUserBoolean(/** @type {*} */ ({
				title: "Close Quick Build?",
				htmlDescription: "<p>You have unsaved progress. Are you sure you want to close?</p>",
				textYes: "Close",
				textNo: "Cancel",
				zIndex: 10000,
			}));
			if (!confirm || draft !== this._draft) return;
		}
		if (draft) {
			draft.closed = true;
			draft.preview = draft.prepared = draft.onBuilt = null;
		}
		this._reviewHost = null;
		if (this._escapeHandler) {
			document.removeEventListener("keydown", this._escapeHandler);
			this._escapeHandler = null;
		}
		if (this._overlay) {
			this._overlay.remove();
			this._overlay = null;
		}
		document.body.classList.remove("has-quickbuild-overlay");
		this._isActive = false;
	}

	_renderStepIndicators () {
		const stepsContainer = this._overlay.querySelector("#quickbuild-steps");
		stepsContainer.innerHTML = "";

		this._steps.forEach((step, i) => {
			const state = i === this._currentStep ? "active"
				: i < this._currentStep ? "completed"
					: "";
			const stepEl = e_({outer: `
				<div class="charsheet__builder-step ${state}" data-step="${i}">
					<span class="charsheet__builder-step-num">${step.icon || (i + 1)}</span>
					<span class="charsheet__builder-step-label">${step.label}</span>
				</div>
			`});
			stepEl.addEventListener("click", () => {
				if (i <= this._currentStep) this._goToStep(i);
			});
			stepsContainer.append(stepEl);
		});
	}

	_renderCurrentStep () {
		const content = this._overlay.querySelector("#quickbuild-content");
		content.innerHTML = "";

		if (this._currentStep < this._steps.length) {
			this._steps[this._currentStep].render(content);
		}

		// Update progress bar
		const progress = this._steps.length > 1
			? Math.round((this._currentStep / (this._steps.length - 1)) * 100)
			: 100;
		this._overlay.querySelector("#quickbuild-progress-fill").style.width = `${progress}%`;
		this._overlay.querySelector("#quickbuild-progress-text").textContent = `${progress}% complete`;

		// Update nav
		this._overlay.querySelector("#quickbuild-prev").disabled = this._currentStep <= 0;
		const nextBtn = this._overlay.querySelector("#quickbuild-next");
		if (this._currentStep >= this._steps.length - 1) {
			nextBtn.innerHTML = `<span class="glyphicon glyphicon-ok"></span> Build Character`;
			nextBtn.classList.remove("ve-btn-primary");
			nextBtn.classList.add("ve-btn-success");
		} else {
			nextBtn.innerHTML = `Next <span class="glyphicon glyphicon-chevron-right"></span>`;
			nextBtn.classList.remove("ve-btn-success");
			nextBtn.classList.add("ve-btn-primary");
		}

		// Update nav info
		const info = this._overlay.querySelector("#quickbuild-nav-info");
		info.textContent = `Step ${this._currentStep + 1} of ${this._steps.length}`;
	}

	_goToStep (step) {
		if (this._isApplying) return;
		this._currentStep = step;
		this._renderStepIndicators();
		this._renderCurrentStep();
	}

	// Canonical wizard step order. Used to navigate by step ID after a rebuild
	// that may add or remove steps (e.g. selecting a subclass removes the
	// subclass step and can add a Class Options step once the subclass's
	// optionalfeatureProgression — Arcane Shot, Maneuvers — merges in).
	static _STEP_ORDER = ["target", "subclass", "artificer-plans", "asi", "optfeatures", "classfeats", "featoptions", "weaponmastery", "expertise", "spells", "hp", "review"];

	/**
	 * After rebuilding `this._steps`, advance to the correct next step by
	 * canonical ID order rather than raw index. If a step with the same id
	 * still exists (e.g. more subclasses to pick in a multiclass build), return
	 * to it; otherwise jump to the first step whose canonical order is greater
	 * than the just-completed step's.
	 * @param {string} completedStepId
	 */
	_advanceAfterRebuild (completedStepId) {
		const order = CharacterSheetQuickBuild._STEP_ORDER;
		const completedIdx = order.indexOf(completedStepId);
		const sameIdx = this._steps.findIndex(s => s.id === completedStepId);
		if (sameIdx !== -1) { this._goToStep(sameIdx); return; }
		let targetIdx = this._steps.findIndex(s => order.indexOf(s.id) > completedIdx);
		if (targetIdx === -1) targetIdx = this._steps.length - 1;
		this._goToStep(targetIdx);
	}

	_getArtificerPlanOpportunities (levels) {
		return CharacterSheetArtificerPlanPicker.getOpportunitiesForLevels({
			levels: (levels || []).map(level => ({
				characterLevel: level.characterLevel,
				className: level.className,
				classSource: level.classSource,
				classLevel: level.classLevel,
				subclassShortName: level.subclass?.shortName || level.subclass?.name || null,
				subclassSource: level.subclass?.source || null,
			})),
		});
	}

	_renderArtificerPlanStep (content, levels) {
		const opportunities = this._getArtificerPlanOpportunities(levels);
		const selectedById = new Map((this._selections.artificerPlanDecisions || [])
			.map(decision => [decision.opportunityId, decision.selection]));
		const required = opportunities.filter(opportunity => opportunity.required);
		const selectedRequired = required.filter(opportunity => selectedById.get(opportunity.opportunityId)).length;
		content.append(
			e_({tag: "h3", txt: "Replicate Magic Item Plans"}),
			e_({
				tag: "p",
				clazz: "ve-muted",
				txt: "Choose gained plans and optionally replace one known plan at every Artificer level in this build. These are plan decisions only; Quick Build does not create any items.",
			}),
		);
		const summary = e_({
			tag: "div",
			clazz: `ve-alert ${selectedRequired === required.length ? "ve-alert-success" : "ve-alert-warning"}`,
			txt: `${selectedRequired}/${required.length} required plan choices complete.`,
		});
		const list = e_({tag: "div", clazz: "charsheet__artificer-plan-quick-summary"});
		for (const opportunity of opportunities) {
			const selection = selectedById.get(opportunity.opportunityId);
			list.append(e_({
				tag: "div",
				clazz: "charsheet__artificer-plan-quick-row",
				txt: opportunity.kind === "replacement"
					? `Artificer ${opportunity.classLevel}: ${selection ? `${selection.previousPlan?.name} → ${selection.nextPlan?.name}` : "Keep current plans"}`
					: `Artificer ${opportunity.classLevel}: ${selection ? `${selection.name} (${selection.source})` : "Plan required"}`,
			}));
		}
		const choose = e_({tag: "button", clazz: "ve-btn ve-btn-primary mt-2", txt: "Configure Magic Item Plans"});
		choose.type = "button";
		choose.addEventListener("click", async () => {
			const initialSelections = Object.fromEntries((this._selections.artificerPlanDecisions || [])
				.filter(decision => decision.selection)
				.map(decision => [decision.opportunityId, decision.selection]));
			const result = await CharacterSheetArtificerPlanPicker.pGetUserDecisions({
				page: this._page,
				state: this._state,
				opportunities,
				initialSelections,
				title: "Quick Build: Replicate Magic Item Plans",
			});
			if (result == null) return;
			this._selections.artificerPlanDecisions = result;
			this._renderCurrentStep();
		});
		content.append(summary, list, choose);
	}

	_validateArtificerPlanStep (levels) {
		const opportunities = this._getArtificerPlanOpportunities(levels);
		const selectedById = new Map((this._selections.artificerPlanDecisions || [])
			.map(decision => [decision.opportunityId, decision.selection]));
		const missing = opportunities.find(opportunity =>
			opportunity.required && !selectedById.get(opportunity.opportunityId),
		);
		if (!missing) return true;
		JqueryUtil.doToast({type: "warning", content: `Choose the required Artificer level ${missing.classLevel} magic item plan.`});
		return false;
	}

	/**
	 * Drop optional-feature / feature-option selections whose feature-type key is
	 * no longer offered by any analysed level. Keeps stale picks from a
	 * previously-chosen subclass (multiclass back-and-change) out of the apply
	 * pass and the Review summary.
	 */
	_pruneStaleOptionalFeatureSelections () {
		const offeredKeys = new Set();
		for (const a of (this._levelAnalysis || [])) {
			for (const gain of (a.optionalFeatureGains || [])) {
				offeredKeys.add(gain.featureTypes.join("_"));
			}
		}
		for (const key of Object.keys(this._selections.optionalFeatures || {})) {
			if (!offeredKeys.has(key)) delete this._selections.optionalFeatures[key];
		}
	}

	_prevStep () {
		if (this._currentStep > 0) {
			this._goToStep(this._currentStep - 1);
		}
	}

	async _nextStep () {
		if (this._isApplying || this._draft?.closed || this._draft?.committed) return;
		const currentStep = this._steps[this._currentStep];
		if (currentStep?.validate && !currentStep.validate()) return;

		// After the Target step, rebuild steps based on analysis
		if (currentStep?.id === "target") {
			this._buildWizardSteps();
			this._renderStepIndicators();
		}

		// After the Subclass step, rebuild so a freshly-selected subclass's
		// optionalfeatureProgression (Arcane Shot "AS", Maneuvers "MV:B") merges
		// into the analysis and its Class Options step appears. The subclass step
		// is removed once all subclasses are chosen, so navigate by canonical
		// step ID instead of raw index.
		if (currentStep?.id === "subclass") {
			this._buildWizardSteps();
			this._pruneStaleOptionalFeatureSelections();
			this._renderStepIndicators();
			this._advanceAfterRebuild("subclass");
			return;
		}

		if (currentStep?.id === "target" && this._steps.length === 1) {
			JqueryUtil.doToast({type: "warning", content: "Choose a higher target level and check that the class rules are loaded."});
			return;
		}
		if (currentStep?.id === "review") {
			// Final step — apply the build. Disable the Finish button for the duration so a
			// second click can't kick off a concurrent apply pass (belt-and-braces with the
			// _isApplying lock inside _applyQuickBuild).
			const nextBtn = this._overlay?.querySelector("#quickbuild-next");
			const draft = this._draft;
			if (nextBtn) nextBtn.disabled = true;
			try {
				const invalid = this._steps.findIndex(step => step.validate && !step.validate());
				if (~invalid) {
					this._goToStep(invalid);
					this._overlay.querySelector("#quickbuild-content")?.querySelector("input, select, button")?.focus();
					return;
				}
				if (await this._applyQuickBuild() && draft === this._draft) await this._closeWizard({force: true});
			} catch (error) {
				if (draft !== this._draft || draft?.closed) return;
				this._showBatchError(error).focus();
			} finally {
				if (nextBtn) nextBtn.disabled = false;
			}
		} else {
			this._goToStep(this._currentStep + 1);
		}
	}

	// ==========================================
	// Step 1: Target Level & Class Allocation
	// ==========================================

	_renderTargetStep (content) {
		const isExisting = this._fromLevel > 0;
		const classes = this._page.filterByAllowedSources(this._page.getClasses());

		const step = e_({outer: `<div class="charsheet__quickbuild-step"></div>`});

		// Title
		step.append(e_({outer: `
			<div class="charsheet__quickbuild-step-header">
				<h4>${isExisting ? "Level Up To..." : "Build Character To Level..."}</h4>
				<p class="ve-muted">Select your target level${isExisting ? ` (currently level ${this._fromLevel})` : ""} and configure your class allocation.</p>
			</div>
		`}));

		// Target level selector
		const levelSection = e_({outer: `<div class="charsheet__quickbuild-section mb-3"></div>`});
		levelSection.append(e_({outer: `<label class="ve-bold mb-1">Target Level</label>`}));
		const levelRow = e_({outer: `<div class="ve-flex-v-center gap-3"></div>`});

		const minLevel = this._fromLevel + 1;
		const levelSlider = e_({outer: `<input type="range" class="form-control-range" min="${minLevel}" max="20" value="${this._targetLevel}" style="flex: 1;">`});
		const levelDisplay = e_({outer: `<span class="charsheet__quickbuild-level-display">${this._targetLevel}</span>`});
		const levelInput = e_({outer: `<input type="number" class="ve-form-control ve-input-sm" style="max-width: 70px;" min="${minLevel}" max="20" value="${this._targetLevel}">`});

		levelSlider.addEventListener("input", () => {
			const val = parseInt(levelSlider.value);
			this._targetLevel = val;
			levelDisplay.textContent = val;
			levelInput.value = val;
			this._updateClassAllocations();
			renderAllocations();
		});

		levelInput.addEventListener("change", () => {
			let val = parseInt(levelInput.value);
			val = Math.max(minLevel, Math.min(20, val || minLevel));
			this._targetLevel = val;
			levelSlider.value = val;
			levelDisplay.textContent = val;
			levelInput.value = val;
			this._updateClassAllocations();
			renderAllocations();
		});

		levelRow.append(levelSlider, levelDisplay, levelInput);
		levelSection.append(levelRow);
		step.append(levelSection);

		// Class allocation section
		const classSection = e_({outer: `<div class="charsheet__quickbuild-section mb-3"></div>`});
		classSection.append(e_({outer: `<label class="ve-bold mb-1">Class Allocation</label>`}));
		const allocations = e_({outer: `<div id="quickbuild-class-allocations"></div>`});
		classSection.append(allocations);

		// Add class button (for multiclass)
		const addClassBtn = e_({outer: `<button class="ve-btn ve-btn-sm ve-btn-primary mt-2"><span class="glyphicon glyphicon-plus"></span> Add Class (Multiclass)</button>`});
		addClassBtn.addEventListener("click", () => {
			this._showAddClassModal(classes, () => {
				renderAllocations();
			});
		});

		// Only show add-class if total allocated < 20 and not at target
		if (this._targetLevel < 20) {
			classSection.append(addClassBtn);
		}

		step.append(classSection);

		// Level summary
		const summary = e_({outer: `<div class="charsheet__quickbuild-section" id="quickbuild-target-summary"></div>`});
		step.append(summary);

		const renderAllocations = () => {
			allocations.innerHTML = "";
			const totalAllocated = this._classAllocations.reduce((sum, a) => sum + (a.targetLevel - (a.currentLevel || 0)), 0);
			const totalNeeded = this._targetLevel - this._fromLevel;

			this._classAllocations.forEach((alloc, idx) => {
				const levelsToGain = alloc.targetLevel - (alloc.currentLevel || 0);
				const row = e_({outer: `
					<div class="charsheet__quickbuild-class-row ve-flex-v-center gap-2 mb-2 p-2" style="border: 1px solid var(--cs-border, #ddd); border-radius: 8px;">
						<div class="ve-flex-1">
							<strong>${alloc.className}</strong>
							<span class="ve-muted ve-small">(${Parser.sourceJsonToAbv(alloc.classSource)})</span>
							${alloc.currentLevel > 0 ? `<span class="ve-muted"> — currently Lv${alloc.currentLevel}</span>` : ""}
						</div>
						<div class="ve-flex-v-center gap-2">
							<label class="ve-small ve-muted mb-0">Target Lv:</label>
							<input type="number" class="ve-form-control ve-input-sm"
								style="max-width: 60px;"
								min="${alloc.currentLevel || 1}" max="20"
								value="${alloc.targetLevel}">
						</div>
						${this._classAllocations.length > 1 && !alloc.currentLevel
		? `<button class="ve-btn ve-btn-xs ve-btn-danger" title="Remove class"><span class="glyphicon glyphicon-trash"></span></button>`
		: ""}
					</div>
				`});

				// Wire level input
				row.querySelector("input[type=number]").addEventListener("change", (e) => {
					let val = parseInt(e.target.value);
					val = Math.max(alloc.currentLevel || 1, Math.min(20, val || 1));
					alloc.targetLevel = val;
					e.target.value = val;
					renderSummary();
				});

				// Wire remove button
				const removeBtn = row.querySelector(".ve-btn-danger");
				if (removeBtn) {
					removeBtn.addEventListener("click", () => {
						this._classAllocations.splice(idx, 1);
						renderAllocations();
					});
				}

				allocations.append(row);
			});

			renderSummary();
		};

		const renderSummary = () => {
			summary.innerHTML = "";

			const totalAllocated = this._classAllocations.reduce((sum, a) => sum + a.targetLevel, 0);
			const totalNew = totalAllocated - this._fromLevel;
			const targetNew = this._targetLevel - this._fromLevel;
			const isValid = totalNew === targetNew && totalAllocated <= 20;

			const summaryContent = e_({outer: `
				<div class="p-2" style="background: ${isValid ? "rgba(16, 185, 129, 0.1)" : "rgba(239, 68, 68, 0.1)"}; border-radius: 8px;">
					<strong>${isValid ? "✓" : "⚠"} Summary:</strong>
					Character Level ${this._fromLevel} → ${totalAllocated}
					(${totalNew} level${totalNew !== 1 ? "s" : ""} to gain${targetNew !== totalNew ? `, target: ${targetNew}` : ""})
					${!isValid ? `<br><span class="text-danger ve-small">Level allocation must equal target level (${this._targetLevel})</span>` : ""}
				</div>
			`});
			summary.append(summaryContent);
		};

		renderAllocations();
		content.append(step);
	}

	_updateClassAllocations () {
		// For single class, just update the target level
		if (this._classAllocations.length === 1) {
			this._classAllocations[0].targetLevel = this._targetLevel;
		}
	}

	_showAddClassModal (allClasses, onComplete) {
		// Filter out already-selected classes
		const existingNames = new Set(this._classAllocations.map(a => `${a.className}_${a.classSource}`));
		const available = allClasses.filter(c => !existingNames.has(`${c.name}_${c.source}`));

		if (available.length === 0) {
			JqueryUtil.doToast({type: "warning", content: "No more classes available to add."});
			return;
		}

		const {eleModalInner: modalInner, doClose} = UiUtil.getShowModal({
			title: "Add Multiclass",
			isMinHeight0: true,
			zIndex: 10001, // Above quickbuild overlay (z-index: 9999)
		});

		const search = e_({outer: `<input type="text" class="ve-form-control mb-2" placeholder="Search classes...">`});
		const list = e_({outer: `<div style="max-height: 300px; overflow-y: auto;"></div>`});

		const renderList = (filter = "") => {
			list.innerHTML = "";
			const filterLower = filter.toLowerCase();
			available
				.filter(c => !filter || c.name.toLowerCase().includes(filterLower))
				.sort((a, b) => a.name.localeCompare(b.name))
				.forEach(cls => {
					const item = e_({outer: `
						<div class="charsheet__builder-list-item" style="cursor: pointer;">
							<span class="charsheet__builder-list-item-name">${cls.name}</span>
							<span class="charsheet__builder-list-item-source">${Parser.sourceJsonToAbv(cls.source)}</span>
						</div>
					`});
					item.addEventListener("click", () => {
						this._classAllocations.push({
							className: cls.name,
							classSource: cls.source,
							classData: cls,
							currentLevel: 0,
							targetLevel: 1,
							subclass: null,
						});
						doClose(true);
						onComplete();
					});
					list.append(item);
				});
		};

		const renderListDebounced = MiscUtil.debounce(() => renderList(search.value), 100);
		search.addEventListener("input", renderListDebounced);
		renderList();

		modalInner.append(search, list);
	}

	_validateTargetStep () {
		const totalAllocated = this._classAllocations.reduce((sum, a) => sum + a.targetLevel, 0);
		const targetNew = this._targetLevel - this._fromLevel;
		const totalNew = totalAllocated - this._fromLevel;

		if (!Number.isInteger(this._targetLevel) || targetNew < 1 || totalAllocated > 20) {
			JqueryUtil.doToast({type: "warning", content: "Choose a higher target level, up to level 20."});
			return false;
		}

		if (totalNew !== targetNew) {
			JqueryUtil.doToast({type: "warning", content: `Class allocation levels must add up to target level ${this._targetLevel}.`});
			return false;
		}

		if (this._classAllocations.length === 0) {
			JqueryUtil.doToast({type: "warning", content: "You must have at least one class."});
			return false;
		}

		// Resolve class data
		this._resolveClassData();
		const missing = this._classAllocations.find(a => !a.classData && a.targetLevel > a.currentLevel);
		if (missing) {
			JqueryUtil.doToast({type: "warning", content: e_({tag: "span", txt: `Restore the rules for ${missing.className} [${missing.classSource}] before advancing this class.`})});
			return false;
		}
		return true;
	}

	// ==========================================
	// Step 2: Subclass Selection
	// ==========================================

	_renderSubclassStep (content, subclassLevels) {
		const step = e_({outer: `<div class="charsheet__quickbuild-step"></div>`});
		step.append(e_({outer: `
			<div class="charsheet__quickbuild-step-header">
				<h4>Choose Subclass${subclassLevels.length > 1 ? "es" : ""}</h4>
				<p class="ve-muted">Select a subclass for each class that requires one.</p>
			</div>
		`}));

		subclassLevels.forEach(analysis => {
			const {classData, className, classSource, classLevel} = analysis;
			const key = `${className}_${classSource}`;
			const subclassTitle = classData.subclassTitle || "Subclass";

			const section = e_({outer: `
				<div class="charsheet__quickbuild-section mb-3">
					<h5>${className} — ${subclassTitle} (Level ${classLevel})</h5>
				</div>
			`});

			// Get available subclasses - filter by allowed sources
			const allSubclasses = (classData.subclasses || [])
				.filter(sc => this._page.filterByAllowedSources([sc]).length > 0);

			if (allSubclasses.length === 0) {
				section.append(e_({outer: `<p class="ve-muted">No subclasses available for this class with current source settings.</p>`}));
			} else {
				// Group subclasses by source affinity
				const primarySubclasses = allSubclasses.filter(sc => {
					const scClassSource = sc.classSource || Parser.SRC_PHB;
					return scClassSource === classSource
						|| ([Parser.SRC_PHB, Parser.SRC_XPHB].includes(scClassSource)
							&& [Parser.SRC_PHB, Parser.SRC_XPHB].includes(classSource));
				}).sort((a, b) => a.name.localeCompare(b.name));

				const secondarySubclasses = allSubclasses.filter(sc => {
					const scClassSource = sc.classSource || Parser.SRC_PHB;
					if (scClassSource === classSource) return false;
					if ([Parser.SRC_PHB, Parser.SRC_XPHB].includes(scClassSource)
						&& [Parser.SRC_PHB, Parser.SRC_XPHB].includes(classSource)) return false;
					return true;
				}).sort((a, b) => a.name.localeCompare(b.name));

				// Build source filter options
				const availableSources = [...new Set(allSubclasses.map(sc => sc.source))].sort();
				const filterRow = e_({outer: `<div class="ve-flex gap-2 mb-2"></div>`});
				const search = e_({outer: `<input type="text" class="ve-form-control ve-input-sm ve-flex-grow" placeholder="Search ${subclassTitle.toLowerCase()}s...">`});
				const sourceFilter = e_({outer: `
					<select class="ve-form-control ve-input-sm" style="width: auto; min-width: 100px;">
						<option value="">All Sources</option>
						${availableSources.map(src => `<option value="${src}">${Parser.sourceJsonToAbv(src)}</option>`).join("")}
					</select>
				`});
				filterRow.append(search, sourceFilter);

				const list = e_({outer: `<div class="charsheet__quickbuild-subclass-list" style="max-height: 350px; overflow-y: auto;"></div>`});

				let selectedSource = "";

				const renderSubclassItem = (sc) => {
					const isSelected = this._selections.subclasses[key]?.name === sc.name
						&& this._selections.subclasses[key]?.source === sc.source;
					const item = e_({outer: `
						<div class="charsheet__quickbuild-option ${isSelected ? "selected" : ""}">
							<div class="ve-flex-v-center">
								<input type="radio" name="qb-subclass-${key}" ${isSelected ? "checked" : ""}>
								<span class="subclass-name-link ml-2"></span>
								<span class="ve-muted ve-small ml-2">(${Parser.sourceJsonToAbv(sc.source)})</span>
							</div>
							${sc.shortName && sc.shortName !== sc.name ? `<div class="ve-muted ve-small ml-4">${sc.shortName}</div>` : ""}
						</div>
					`});
					// Add hoverable subclass link
					const subclassLink = CharacterSheetPage.getSubclassHoverLink(sc);
					const nameSpan = item.querySelector(".subclass-name-link");
					if (typeof subclassLink === "string") nameSpan.innerHTML = subclassLink;
					else nameSpan.append(subclassLink);
					item.addEventListener("click", async () => {
						const draft = this._draft;
						let subclassChoice = null;
						if (CharacterSheetClassUtils.hasNamedSubclassChoice(sc)) {
							const choiceOptions = CharacterSheetClassUtils.getNamedSubclassChoiceOptions(sc);
							const prompt = CharacterSheetClassUtils.getNamedSubclassChoicePrompt(sc);
							subclassChoice = await InputUiUtil.pGetUserEnum({
								title: prompt?.title || "Subclass Choice",
								values: choiceOptions,
								fnDisplay: opt => opt.name,
								isResolveItem: true,
								zIndex: 10002,
								htmlDescription: `<div>${prompt?.description || "Choose your subclass path."}</div>`,
							});
							if (!subclassChoice || draft !== this._draft || draft?.closed || !item.isConnected) return;
						}

						list.querySelectorAll(".charsheet__quickbuild-option").forEach(el => el.classList.remove("selected"));
						list.querySelectorAll("input[type=radio]").forEach(el => { el.checked = false; });
						item.classList.add("selected");
						item.querySelector("input[type=radio]").checked = true;
						this._selections.subclasses[key] = sc;
						this._selections.subclassChoices[key] = CharacterSheetClassUtils.normalizeSubclassChoice(subclassChoice);
					});
					return item;
				};

				// Track collapse states
				let primaryCollapsed = false;
				let secondaryCollapsed = true; // Start collapsed

				const renderList = (textFilter = "") => {
					list.innerHTML = "";
					const filterLower = textFilter.toLowerCase();

					const filterSubclasses = (scs) => scs.filter(sc => {
						if (selectedSource && sc.source !== selectedSource) return false;
						if (!textFilter) return true;
						return sc.name.toLowerCase().includes(filterLower)
							|| (sc.shortName && sc.shortName.toLowerCase().includes(filterLower));
					});

					const filteredPrimary = filterSubclasses(primarySubclasses);
					const filteredSecondary = filterSubclasses(secondarySubclasses);

					if (filteredPrimary.length === 0 && filteredSecondary.length === 0) {
						list.append(e_({outer: `<p class="ve-muted text-center py-2">No matching ${subclassTitle.toLowerCase()}s</p>`}));
						return;
					}

					// Render primary subclasses (matching class source)
					if (filteredPrimary.length > 0) {
						const primaryHeader = e_({outer: `
							<div class="ve-flex-v-center py-2 px-3 mb-2 clickable" 
								style="background: linear-gradient(135deg, rgba(66, 153, 225, 0.15) 0%, rgba(66, 153, 225, 0.05) 100%); border: 1px solid rgba(66, 153, 225, 0.3); border-radius: 6px; user-select: none; box-shadow: 0 1px 3px rgba(0,0,0,0.08);">
								<span class="mr-2" style="transition: transform 0.2s; font-size: 0.9em;">▶</span>
								<span class="ve-bold" style="color: var(--rgb-name-blue);">🎯 ${Parser.sourceJsonToAbv(classSource)} ${subclassTitle}s</span>
								<span class="badge badge-primary ml-auto" style="font-size: 0.75em;">${filteredPrimary.length}</span>
							</div>
						`});
						const primaryContent = e_({outer: `<div class="mb-3 pl-2" style="border-left: 3px solid rgba(66, 153, 225, 0.3);"></div>`});
						filteredPrimary.forEach(sc => primaryContent.append(renderSubclassItem(sc)));

						primaryHeader.addEventListener("click", () => {
							primaryCollapsed = !primaryCollapsed;
							primaryHeader.querySelector("span:first-child").style.transform = primaryCollapsed ? "rotate(0deg)" : "rotate(90deg)";
							primaryContent.style.display = primaryCollapsed ? "none" : "";
						});

						// Apply initial state
						primaryHeader.querySelector("span:first-child").style.transform = primaryCollapsed ? "rotate(0deg)" : "rotate(90deg)";
						primaryContent.style.display = primaryCollapsed ? "none" : "";

						list.append(primaryHeader, primaryContent);
					}

					// Render secondary subclasses (other sources)
					if (filteredSecondary.length > 0) {
						const secondaryHeader = e_({outer: `
							<div class="ve-flex-v-center py-2 px-3 mb-2 clickable" 
								style="background: linear-gradient(135deg, rgba(128, 128, 128, 0.1) 0%, rgba(128, 128, 128, 0.03) 100%); border: 1px solid rgba(128, 128, 128, 0.2); border-radius: 6px; user-select: none;">
								<span class="mr-2" style="transition: transform 0.2s; font-size: 0.9em;">▶</span>
								<span class="ve-bold ve-muted">📚 Other ${subclassTitle}s</span>
								<span class="badge badge-secondary ml-auto" style="font-size: 0.75em;">${filteredSecondary.length}</span>
							</div>
						`});
						const secondaryContent = e_({outer: `<div class="mb-2 pl-2" style="border-left: 3px solid rgba(128, 128, 128, 0.2);"></div>`});
						filteredSecondary.forEach(sc => secondaryContent.append(renderSubclassItem(sc)));

						secondaryHeader.addEventListener("click", () => {
							secondaryCollapsed = !secondaryCollapsed;
							secondaryHeader.querySelector("span:first-child").style.transform = secondaryCollapsed ? "rotate(0deg)" : "rotate(90deg)";
							secondaryContent.style.display = secondaryCollapsed ? "none" : "";
						});

						// Apply initial state
						secondaryHeader.querySelector("span:first-child").style.transform = secondaryCollapsed ? "rotate(0deg)" : "rotate(90deg)";
						secondaryContent.style.display = secondaryCollapsed ? "none" : "";

						list.append(secondaryHeader, secondaryContent);
					}
				};

				const renderListDebounced = MiscUtil.debounce(() => renderList(search.value), 100);
				search.addEventListener("input", renderListDebounced);
				sourceFilter.addEventListener("change", () => {
					selectedSource = sourceFilter.value;
					renderList(search.value);
				});
				renderList();

				section.append(filterRow, list);
			}

			step.append(section);
		});

		content.append(step);
	}

	_validateSubclassStep (subclassLevels) {
		for (const analysis of subclassLevels) {
			if (!this._hasSubclass(analysis.className, analysis.classSource)) {
				JqueryUtil.doToast({type: "warning", content: `Complete the subclass selection for ${analysis.className}.`});
				return false;
			}
		}
		return true;
	}

	// ==========================================
	// Step 3: ASI / Feat Selection
	// ==========================================

	_getProjectedQuickBuildFeats ({excludeSelection = null} = {}) {
		const out = [...(this._state.getFeats?.() || [])];
		for (const selection of Object.values(this._selections.asi || {})) {
			if (selection === excludeSelection || !selection?.feat) continue;
			out.push(selection.feat);
		}
		for (const slots of Object.values(this._selections.classFeatProgression || {})) {
			for (const slot of slots || []) {
				if (slot === excludeSelection || !slot?.feat) continue;
				out.push(slot.feat);
			}
		}
		return out;
	}

	_getQuickBuildFeatSelectionIssues () {
		const seen = new Map();
		const issues = [];
		const add = (feat, label) => {
			if (!feat?.name) return;
			const uid = `${feat.name}|${feat.source || ""}`.toLowerCase();
			if (!feat.repeatable && seen.has(uid)) {
				issues.push(`${feat.name} is selected more than once (${seen.get(uid)} and ${label}).`);
				return;
			}
			if (!feat.repeatable) seen.set(uid, label);
		};

		for (const feat of this._state.getFeats?.() || []) add(feat, "the existing character");
		for (const analysis of this._levelAnalysis || []) {
			const levelKey = `${analysis.className}_${analysis.classLevel}`;
			add(this._selections.asi?.[levelKey]?.feat, `${analysis.className} level ${analysis.classLevel}`);
			for (const slot of this._selections.classFeatProgression?.[levelKey] || []) {
				add(slot.feat, `${analysis.className} level ${analysis.classLevel} ${slot.progressionName || "class feat"}`);
			}
		}
		return issues;
	}

	_renderAsiStep (content, asiLevels) {
		const step = e_({outer: `<div class="charsheet__quickbuild-step"></div>`});

		step.append(e_({outer: `
			<div class="charsheet__quickbuild-step-header">
				<h4>Ability Score Improvements & Feats</h4>
				<p class="ve-muted">${asiLevels.length} ASI level${asiLevels.length > 1 ? "s" : ""} to configure. Each grants +2 ability score points or a feat.</p>
			</div>
		`}));

		// Collect section containers for re-rendering when earlier ASI choices change
		const sectionRenderers = [];

		const computeRunningScores = (upToIdx) => {
			const scores = {};
			Parser.ABIL_ABVS.forEach(abl => {
				scores[abl] = this._state.getAbilityScore(abl);
			});
			for (let i = 0; i < upToIdx; i++) {
				const prevKey = `${asiLevels[i].className}_${asiLevels[i].classLevel}`;
				const prevSel = this._selections.asi[prevKey];
				if (!prevSel) continue;

				if (prevSel.mode === "asi" || prevSel.isBoth) {
					for (const [abl, inc] of Object.entries(prevSel.abilityChoices || {})) {
						scores[abl] = (scores[abl] || 0) + inc;
					}
				}

				if ((prevSel.mode === "feat" || prevSel.isBoth) && prevSel.feat && prevSel.featChoices?.ability) {
					const resolved = CharacterSheetClassUtils.resolveFeatAbilityChoice(prevSel.feat, prevSel.featChoices);
					for (const [ability, amount] of Object.entries(resolved.increases)) {
						scores[ability] = CharacterSheetClassUtils.capAbilityIncrease(scores[ability] || 0, amount, resolved.option.max);
					}
				}
			}
			return scores;
		};

		const reRenderFrom = (startIdx) => {
			for (let i = startIdx; i < sectionRenderers.length; i++) {
				sectionRenderers[i]();
			}
		};

		asiLevels.forEach((analysis, idx) => {
			const {characterLevel, className, classLevel, improvement} = analysis;
			const levelKey = `${className}_${classLevel}`;
			const isBoth = improvement?.kind === "asiAndFeat";
			const isFeatOnly = improvement?.kind === "feat";
			const isEpicBoon = isFeatOnly && improvement?.categories?.includes("EB");

			if (!this._selections.asi[levelKey]) {
				this._selections.asi[levelKey] = {
					mode: isFeatOnly ? "feat" : "asi",
					abilityChoices: {},
					feat: null,
					isBoth,
				};
			}
			const sel = this._selections.asi[levelKey];
			if (isFeatOnly) sel.mode = "feat";

			const section = e_({outer: `
				<div class="charsheet__quickbuild-section mb-3">
					<h5>${className} Level ${classLevel} — ${improvement?.label || "ASI / Feat"}
						${isBoth ? ` <span class="badge badge-info">ASI + Feat</span>` : ""}
					</h5>
				</div>
			`});

			if (isBoth) {
				section.append(e_({outer: `<p class="ve-small text-info">At level 4, you gain both an Ability Score Improvement and a Feat!</p>`}));
			}

			// Mode toggle (ASI vs Feat) — not shown for isBoth
			const modeRow = e_({outer: `<div class="ve-flex-v-center gap-2 mb-2"></div>`});
			if (!isBoth && !isFeatOnly) {
				const asiRadio = e_({outer: `<label class="ve-flex-v-center gap-1"><input type="radio" name="qb-asi-mode-${levelKey}" value="asi" ${sel.mode === "asi" ? "checked" : ""}> Increase Ability Scores (+2 total)</label>`});
				const featRadio = e_({outer: `<label class="ve-flex-v-center gap-1"><input type="radio" name="qb-asi-mode-${levelKey}" value="feat" ${sel.mode === "feat" ? "checked" : ""}> Take a ${isEpicBoon ? "Boon" : "Feat"}</label>`});

				asiRadio.querySelector("input").addEventListener("change", () => { sel.mode = "asi"; renderAsiContent(); reRenderFrom(idx + 1); });
				featRadio.querySelector("input").addEventListener("change", () => { sel.mode = "feat"; renderAsiContent(); reRenderFrom(idx + 1); });

				modeRow.append(asiRadio, featRadio);
			} else if (isFeatOnly) {
				modeRow.append(e_({
					tag: "p",
					clazz: "ve-small ve-muted mb-0",
					txt: "This class level grants a feat rather than an Ability Score Improvement. Epic Boons are recommended, but any feat whose prerequisites you meet is legal.",
				}));
			}
			section.append(modeRow);

			const asiContent = e_({outer: `<div class="charsheet__quickbuild-asi-content"></div>`});
			section.append(asiContent);

			const renderAsiContent = () => {
				asiContent.innerHTML = "";
				const runningScores = computeRunningScores(idx);

				if (isBoth || sel.mode === "asi") {
					// For isBoth mode: ASI changes should re-render the feat section within
					// the same level (so feat ability buttons show updated scores), then cascade
					const onAsiChanged = isBoth
						? () => { renderAsiContent(); reRenderFrom(idx + 1); }
						: () => reRenderFrom(idx + 1);
					const asiControls = this._renderAsiControls(levelKey, sel, runningScores, onAsiChanged);
					asiContent.append(asiControls);
				}

				if (isBoth || sel.mode === "feat") {
					// For isBoth mode: pass running scores that include current level's ASI choices,
					// so feat ability buttons reflect ASI increases at this level
					const featScores = isBoth ? this._computeRunningScoresWithCurrentASI(runningScores, sel) : runningScores;
					const onFeatAbilityChanged = isBoth
						? () => { renderAsiContent(); reRenderFrom(idx + 1); }
						: null;
					const featSelect = this._renderFeatSelector(
						levelKey,
						sel,
						isEpicBoon,
						featScores,
						onFeatAbilityChanged,
						null,
						{
							className,
							classSource: analysis.classSource,
							totalLevel: characterLevel,
							abilityScores: featScores,
							ownedFeats: this._getProjectedQuickBuildFeats({excludeSelection: sel}),
							featCatalog: this._page.getFeats() || [],
						},
					);
					asiContent.append(featSelect);
				}
			};

			sectionRenderers.push(renderAsiContent);
			renderAsiContent();
			step.append(section);
		});

		content.append(step);
	}

	/**
	 * Compute running scores that include the current level's ASI choices.
	 * Used in isBoth mode so the feat ability buttons reflect ASI increases at this level.
	 */
	_computeRunningScoresWithCurrentASI (runningScores, sel) {
		const scores = {...runningScores};
		if (sel.abilityChoices) {
			for (const [abl, inc] of Object.entries(sel.abilityChoices)) {
				scores[abl] = (scores[abl] || 0) + inc;
			}
		}
		return scores;
	}

	_renderAsiControls (levelKey, sel, runningScores, onChanged) {
		const container = e_({outer: `<div class="charsheet__quickbuild-asi-controls mb-2"></div>`});
		container.append(e_({outer: `<label class="ve-bold ve-small">Ability Score Increases (+2 total)</label>`}));

		let pointsRemaining = 2;
		const tempChoices = {...(sel.abilityChoices || {})};
		Object.values(tempChoices).forEach(v => { pointsRemaining -= v; });

		const points = e_({outer: `<div class="ve-small mb-1">Points remaining: <strong id="qb-asi-points-${levelKey}">${pointsRemaining}</strong></div>`});
		container.append(points);

		const grid = e_({outer: `<div class="charsheet__quickbuild-asi-grid"></div>`});
		Parser.ABIL_ABVS.forEach(abl => {
			const currentBase = runningScores[abl];
			const increase = tempChoices[abl] || 0;

			const row = e_({outer: `
				<div class="charsheet__levelup-asi-row">
					<span class="charsheet__levelup-asi-name">${Parser.attAbvToFull(abl)}</span>
					<span class="charsheet__levelup-asi-current">${currentBase}</span>
					<button class="ve-btn ve-btn-xs ve-btn-default qb-asi-minus" data-abl="${abl}">−</button>
					<span class="charsheet__levelup-asi-bonus qb-asi-val">+${increase}</span>
					<button class="ve-btn ve-btn-xs ve-btn-default qb-asi-plus" data-abl="${abl}">+</button>
					<span class="charsheet__levelup-asi-new">→ ${currentBase + increase}</span>
				</div>
			`});

			row.querySelector(".qb-asi-plus").addEventListener("click", () => {
				const currentIncrease = tempChoices[abl] || 0;
				if (pointsRemaining <= 0) return;
				if (currentIncrease >= 2) return;
				if (runningScores[abl] + currentIncrease + 1 > 20) return;

				tempChoices[abl] = currentIncrease + 1;
				sel.abilityChoices = {...tempChoices};
				pointsRemaining--;
				container.replaceWith(this._renderAsiControls(levelKey, sel, runningScores, onChanged));
				if (onChanged) onChanged();
			});

			row.querySelector(".qb-asi-minus").addEventListener("click", () => {
				const currentIncrease = tempChoices[abl] || 0;
				if (currentIncrease <= 0) return;

				tempChoices[abl] = currentIncrease - 1;
				if (tempChoices[abl] === 0) delete tempChoices[abl];
				sel.abilityChoices = {...tempChoices};
				pointsRemaining++;
				container.replaceWith(this._renderAsiControls(levelKey, sel, runningScores, onChanged));
				if (onChanged) onChanged();
			});

			grid.append(row);
		});

		container.append(grid);
		return container;
	}

	_renderFeatSelector (levelKey, sel, isEpicBoon, runningScores = null, onFeatAbilityChanged = null, categoryFilter = null, eligibilityContext = {}) {
		const container = e_({outer: `<div class="charsheet__quickbuild-feat-select mb-2"></div>`});
		container.append(e_({outer: `<label class="ve-bold ve-small">${isEpicBoon ? "Epic Boon" : "Feat"} Selection</label>`}));
		const contextClassName = eligibilityContext.className;
		const contextClassSource = eligibilityContext.classSource;
		const activeSubclass = contextClassName
			? this._resolveSubclassFull(
				this._getSubclassForClass(contextClassName, contextClassSource),
				contextClassName,
				contextClassSource,
			)
			: null;

		let feats = this._page.filterByAllowedSources(this._page.getFeats() || [])
			.filter(f => !CharacterSheetClassUtils.isInterdictBoonEntry(f));
		if (categoryFilter && categoryFilter.length) {
			// Class-level featProgression (e.g. Fighting Style): constrain to the given categories.
			feats = CharacterSheetClassUtils.filterFeatsByCategory(feats, categoryFilter, {isClassGrant: true});
		} else if (!isEpicBoon) feats = feats.filter(f => f.category !== "EB");
		feats = CharacterSheetClassUtils.getEligibleFeats(feats, this._state, {
			featCatalog: this._page.getFeats() || [],
			...eligibilityContext,
		});

		if (!sel.featChoices) {
			sel.featChoices = {skills: [], languages: [], tools: [], ability: null, expertise: [], spellList: null, cantrips: [], spells: [], optionalFeatures: []};
		}

		const search = e_({outer: `<input type="text" class="ve-form-control ve-input-sm mb-1" placeholder="Search ${isEpicBoon ? "boons" : "feats"}...">`});
		const list = e_({outer: `<div style="max-height: 200px; overflow-y: auto; border: 1px solid var(--cs-border, #ddd); border-radius: 8px;"></div>`});
		const choicesContainer = e_({outer: `<div class="charsheet__quickbuild-feat-choices mt-2"></div>`});

		// Helper to detect if feat has choices
		const getFeatChoices = (feat) => {
			const choices = {skills: null, languages: null, tools: null, ability: null, expertise: null, spells: null, optionalFeatures: null};

			// Check skill choices
			if (feat.skillProficiencies) {
				for (const sp of feat.skillProficiencies) {
					if (sp.choose) {
						choices.skills = {
							count: sp.choose.count || 1,
							from: sp.choose.from || Object.keys(Parser.SKILL_TO_ATB_ABV),
						};
						break;
					}
					if (sp.any) {
						choices.skills = {
							count: sp.any,
							from: Object.keys(Parser.SKILL_TO_ATB_ABV),
						};
						break;
					}
				}
			}

			// Check language choices
			if (feat.languageProficiencies) {
				for (const lp of feat.languageProficiencies) {
					if (lp.anyStandard) {
						choices.languages = {count: lp.anyStandard, type: "standard"};
						break;
					}
					if (lp.any) {
						choices.languages = {count: lp.any, type: "any"};
						break;
					}
					if (lp.choose) {
						choices.languages = {count: lp.choose.count || 1, from: lp.choose.from};
						break;
					}
				}
			}

			// Check tool choices
			if (feat.toolProficiencies) {
				for (const tp of feat.toolProficiencies) {
					if (tp.choose) {
						choices.tools = {count: tp.choose.count || 1, from: tp.choose.from, type: "choose"};
						break;
					}
					if (tp.any) {
						choices.tools = {count: tp.any, type: "any"};
						break;
					}
					if (tp.anyArtisansTool) {
						choices.tools = {count: tp.anyArtisansTool, type: "artisan"};
						break;
					}
				}
			}

			// Check expertise choices
			if (feat.expertise) {
				for (const exp of feat.expertise) {
					if (exp.anyProficientSkill) {
						choices.expertise = {count: exp.anyProficientSkill, type: "proficient"};
						break;
					}
					if (exp.choose) {
						choices.expertise = {count: exp.choose.count || 1, from: exp.choose.from};
						break;
					}
				}
			}

			// Check ability choices (effective array also covers uncategorized
			// feats that default to General → +1 ASI of the player's choice)
			choices.ability = CharacterSheetClassUtils.buildFeatChoicesSpec(feat).ability;

			const featOptSpecs = CharacterSheetClassUtils.getFeatOptionalFeatureChoiceSpec(feat);
			if (featOptSpecs?.length) {
				const allOptFeaturesRaw = this._page.filterByAllowedSources(this._page.getOptionalFeatures() || []);
				const settings = this._state.getSettings() || {};
				const showAll = settings.showAllOptFeatureVersions || false;
				const enableTgtt = !!settings.enableTgtt;
				const dedupedOptFeatures = CharacterSheetClassUtils.deduplicateOptFeaturesByEdition(allOptFeaturesRaw, {showAll});
				const allOptFeatures = CharacterSheetClassUtils.filterOptFeaturesForTgttMetamagic(dedupedOptFeatures, {enableTgtt});
				const alreadyKnown = this._state.getFeatures().filter(f => f.featureType === "Optional Feature");
				const prereqContext = {
					classes: this._state.getClasses(),
					totalLevel: this._state.getTotalLevel(),
					existingFeatures: alreadyKnown,
					cantrips: this._state.getCantripsKnown?.() || [],
					spells: this._state.getSpellsKnown?.() || [],
					toolProficiencies: this._state.getToolProficiencies?.() || [],
					state: this._state,
				};

				choices.optionalFeatures = featOptSpecs.map(spec => ({
					...spec,
					available: CharacterSheetClassUtils.getFeatOptionalFeatureOptions(allOptFeatures, {
						featureTypes: spec.featureTypes,
						prereqContext: {
							...prereqContext,
							levelPrerequisiteClassAliases: CharacterSheetClassUtils.getOptionalFeaturePrerequisiteClassAliases(
								activeSubclass,
								spec.featureTypes,
							),
						},
						alreadyKnown,
					}),
				}));
			}

			// Check spell choices (from additionalSpells)
			if (feat.additionalSpells) {
				choices.spells = {lists: [], cantrips: null, spells: null};

				// Check for named spell list options (Magic Initiate style)
				const namedLists = feat.additionalSpells.filter(as => as.name);
				if (namedLists.length > 1) {
					choices.spells.lists = namedLists.map(as => ({
						name: as.name,
						ability: as.ability,
					}));
				}

				// Parse the first (or only) spell list for cantrip/spell counts
				const spellList = feat.additionalSpells[0];
				if (spellList) {
					// Check for cantrip choices in 'known' block
					if (spellList.known) {
						const levelKey = Object.keys(spellList.known).find(k => k === "_" || !isNaN(/** @type {*} */ (k)));
						const spellsAtLevel = levelKey ? spellList.known[levelKey] : null;
						if (Array.isArray(spellsAtLevel)) {
							spellsAtLevel.forEach(sp => {
								if (typeof sp === "object" && sp.choose && typeof sp.choose === "string") {
									const filter = sp.choose;
									if (filter.includes("level=0") || filter.includes("level=cantrip")) {
										choices.spells.cantrips = {count: sp.count || 1, filter};
									} else {
										choices.spells.spells = {count: sp.count || 1, filter, known: true};
									}
								}
							});
						}
					}
					// Check for spell choices in 'innate' block (recursively handle nested structures)
					if (spellList.innate) {
						const parseInnateSpellChoices = (block, isDaily = false) => {
							if (Array.isArray(block)) {
								block.forEach(sp => {
									if (typeof sp === "object" && sp.choose && typeof sp.choose === "string") {
										const filter = sp.choose;
										if (filter.includes("level=0") || filter.includes("level=cantrip")) {
											choices.spells.cantrips = {count: sp.count || 1, filter};
										} else {
											choices.spells.spells = {count: sp.count || 1, filter: sp.choose, innate: true, daily: isDaily};
										}
									}
								});
							} else if (typeof block === "object" && block !== null) {
								Object.entries(block).forEach(([key, v]) => {
									parseInnateSpellChoices(v, key === "daily" || isDaily);
								});
							}
						};
						parseInnateSpellChoices(spellList.innate);
					}
					// Check for spell choices in 'prepared' block (recursively handle nested structures)
					if (spellList.prepared) {
						const parseSpellChoicesFromBlock = (block) => {
							if (Array.isArray(block)) {
								block.forEach(sp => {
									if (typeof sp === "object" && sp.choose && typeof sp.choose === "string") {
										const filter = sp.choose;
										if (filter.includes("level=0") || filter.includes("level=cantrip")) {
											choices.spells.cantrips = {count: sp.count || 1, filter};
										} else {
											choices.spells.spells = {count: sp.count || 1, filter: sp.choose, prepared: true};
										}
									}
								});
							} else if (typeof block === "object" && block !== null) {
								Object.values(block).forEach(v => parseSpellChoicesFromBlock(v));
							}
						};
						parseSpellChoicesFromBlock(spellList.prepared);
					}
				}

				// Clean up if no actual choices found
				if (!choices.spells.lists.length && !choices.spells.cantrips && !choices.spells.spells) {
					choices.spells = null;
				}
			}

			return choices;
		};

		// Render choices UI for selected feat
		const renderFeatChoices = () => {
			choicesContainer.innerHTML = "";
			if (!sel.feat) return;

			const choices = getFeatChoices(sel.feat);
			const hasChoices = choices.skills || choices.languages || choices.tools || choices.ability || choices.expertise || choices.spells || choices.optionalFeatures?.length;
			if (!hasChoices) return;

			choicesContainer.append(e_({outer: `<div class="ve-small ve-bold mb-1">Additional Choices for ${sel.feat.name}:</div>`}));

			// Spell list selection (for feats like Magic Initiate)
			if (choices.spells?.lists?.length > 1) {
				const listSection = e_({outer: `<div class="mb-2"></div>`});
				listSection.append(e_({outer: `<label class="ve-small">Choose spell list:</label>`}));
				const select = e_({outer: `<select class="ve-form-control ve-input-sm mt-1"></select>`});
				select.append(e_({outer: `<option value="">-- Select --</option>`}));
				choices.spells.lists.forEach(spList => {
					const isSelected = sel.featChoices.spellList === spList.name;
					select.append(e_({outer: `<option value="${spList.name}" ${isSelected ? "selected" : ""}>${spList.name}</option>`}));
				});
				select.addEventListener("change", () => {
					sel.featChoices.spellList = select.value || null;
					sel.featChoices.cantrips = [];
					sel.featChoices.spells = [];
					renderFeatChoices();
				});
				listSection.append(select);
				choicesContainer.append(listSection);
			}

			// Ability score choices
			if (choices.ability) {
				const abilitySection = e_({outer: `<div class="mb-2"></div>`});
				CharacterSheetClassUtils.renderFeatAbilityChoices({
					feat: sel.feat,
					spec: choices.ability,
					choices: sel.featChoices,
					container: abilitySection,
					state: this._state,
					pendingScores: runningScores,
					onChange: onFeatAbilityChanged || renderFeatChoices,
				});
				choicesContainer.append(abilitySection);
			}

			// Skill choices
			if (choices.skills) {
				const skillSection = e_({outer: `<div class="mb-2"></div>`});
				skillSection.append(e_({outer: `<label class="ve-small">Choose ${choices.skills.count} skill${choices.skills.count > 1 ? "s" : ""}:</label>`}));
				const skillGrid = e_({outer: `<div class="ve-flex-wrap gap-1 mt-1"></div>`});

				const availableSkills = choices.skills.from.map(s => s.toLowerCase().replace(/\s+/g, ""));
				const existingSkills = new Set(Object.keys(this._state.getSkillProficiencies?.() || {}).map(s => s.toLowerCase()));

				availableSkills.forEach(skill => {
					const isKnown = existingSkills.has(skill);
					const isSelected = sel.featChoices.skills.includes(skill);
					const displayName = skill.replace(/([A-Z])/g, " $1").trim().toTitleCase();

					const btn = e_({outer: `
						<button class="ve-btn ve-btn-xs ${isSelected ? "ve-btn-primary" : "ve-btn-default"}" 
							${isKnown ? "disabled title=\"Already proficient\"" : ""} 
							style="${isKnown ? "opacity: 0.5;" : ""}">
							${displayName}${isKnown ? " ✓" : ""}
						</button>
					`});

					if (!isKnown) {
						btn.addEventListener("click", () => {
							if (isSelected) {
								sel.featChoices.skills = sel.featChoices.skills.filter(s => s !== skill);
							} else if (sel.featChoices.skills.length < choices.skills.count) {
								sel.featChoices.skills.push(skill);
							}
							renderFeatChoices();
						});
					}
					skillGrid.append(btn);
				});

				skillSection.append(skillGrid);
				skillSection.append(e_({outer: `<div class="ve-small ve-muted mt-1">Selected: ${sel.featChoices.skills.length}/${choices.skills.count}</div>`}));
				choicesContainer.append(skillSection);
			}

			// Tool choices
			if (choices.tools) {
				const toolSection = e_({outer: `<div class="mb-2"></div>`});
				toolSection.append(e_({outer: `<label class="ve-small">Choose ${choices.tools.count} tool${choices.tools.count > 1 ? "s" : ""}:</label>`}));
				const toolGrid = e_({outer: `<div class="ve-flex-wrap gap-1 mt-1"></div>`});

				const allTools = this._page.getToolsList() || [];
				let availableTools = allTools;
				if (choices.tools.type === "artisan") {
					availableTools = allTools.filter(t => t.name.toLowerCase().includes("tool")
						|| ["alchemist's supplies", "brewer's supplies", "calligrapher's supplies", "carpenter's tools",
							"cartographer's tools", "cobbler's tools", "cook's utensils", "glassblower's tools",
							"jeweler's tools", "leatherworker's tools", "mason's tools", "painter's supplies",
							"potter's tools", "smith's tools", "tinker's tools", "weaver's tools", "woodcarver's tools"].some(art => t.name.toLowerCase().includes(art.toLowerCase().replace("'s tools", "").replace("'s supplies", "").replace("'s utensils", ""))));
				} else if (choices.tools.from) {
					availableTools = allTools.filter(t => choices.tools.from.some(f => t.name.toLowerCase().includes(f.toLowerCase())));
				}

				const existingTools = new Set((this._state.getToolProficiencies?.() || []).map(t => t.toLowerCase()));

				availableTools.forEach(tool => {
					const isKnown = existingTools.has(tool.name.toLowerCase());
					const isSelected = sel.featChoices.tools.includes(tool.name);

					const btn = e_({outer: `
						<button class="ve-btn ve-btn-xs ${isSelected ? "ve-btn-primary" : "ve-btn-default"}"
							${isKnown ? "disabled title=\"Already proficient\"" : ""}
							style="${isKnown ? "opacity: 0.5;" : ""}">
							${tool.name}${isKnown ? " ✓" : ""}
						</button>
					`});

					if (!isKnown) {
						btn.addEventListener("click", () => {
							if (isSelected) {
								sel.featChoices.tools = sel.featChoices.tools.filter(t => t !== tool.name);
							} else if (sel.featChoices.tools.length < choices.tools.count) {
								sel.featChoices.tools.push(tool.name);
							}
							renderFeatChoices();
						});
					}
					toolGrid.append(btn);
				});

				toolSection.append(toolGrid);
				toolSection.append(e_({outer: `<div class="ve-small ve-muted mt-1">Selected: ${sel.featChoices.tools.length}/${choices.tools.count}</div>`}));
				choicesContainer.append(toolSection);
			}

			if (choices.optionalFeatures?.length) {
				choices.optionalFeatures.forEach(group => {
					const section = e_({outer: `<div class="mb-2"></div>`});
					section.append(e_({outer: `<label class="ve-small">Choose ${group.count} ${group.name}:</label>`}));
					const listEl = e_({outer: `<div class="ve-flex-col gap-1 mt-1"></div>`});
					let groupState = sel.featChoices.optionalFeatures.find(it => it.name === group.name && it.featureTypes.join("|") === group.featureTypes.join("|"));
					if (!groupState) {
						groupState = {name: group.name, featureTypes: [...group.featureTypes], picks: []};
						sel.featChoices.optionalFeatures.push(groupState);
					}

					const renderOptGroup = () => {
						listEl.innerHTML = "";
						group.available.forEach(opt => {
							const isSelected = groupState.picks.some(p => p.name === opt.name && p.source === opt.source);
							const isDisabled = !opt._selectable && !isSelected;
							const knownBadge = opt._alreadyKnown ? ` <span class="badge badge-success ml-1">Known${opt._timesKnown > 1 ? ` ×${opt._timesKnown}` : ""}</span>` : "";
							const repeatBadge = opt._repeatable ? ` <span class="badge badge-info ml-1">Repeatable</span>` : "";
							const reqBadge = !opt._meetsPrereqs && opt._prereqReasons?.length ? ` <span class="badge badge-warning ml-1">${opt._prereqReasons.join(", ")}</span>` : "";
							const row = e_({outer: `<label class="d-block mb-1${isDisabled ? " ve-muted" : ""}" style="cursor:${isDisabled ? "not-allowed" : "pointer"};"><input type="checkbox" class="mr-2" ${isSelected ? "checked" : ""} ${isDisabled ? "disabled" : ""}><span class="opt-name"></span>${knownBadge}${repeatBadge}${reqBadge} <span class="ve-muted ve-small">(${Parser.sourceJsonToAbv(opt.source)})</span></label>`});
							const optName = row.querySelector(".opt-name");
							try {
								const resolvedSource = this._page.resolveOptionalFeatureSource(opt.name, [opt.source, Parser.SRC_TGTT, Parser.SRC_XPHB, Parser.SRC_PHB]);
								const page = CharacterSheetClassUtils.isCombatMethod(opt) ? UrlUtil.PG_COMBAT_METHODS : UrlUtil.PG_OPT_FEATURES;
								optName.innerHTML = CharacterSheetPage.getHoverLink(page, opt.name, resolvedSource);
							} catch {
								optName.innerHTML = `<strong>${opt.name}</strong>`;
							}
							row.querySelector("input")?.addEventListener("change", evt => {
								if (evt.target.checked) {
									if (groupState.picks.length >= group.count) {
										evt.target.checked = false;
										JqueryUtil.doToast({type: "warning", content: `You can only choose ${group.count} ${group.name}.`});
										return;
									}
									groupState.picks.push({
										name: opt.name,
										source: this._page.resolveOptionalFeatureSource?.(opt.name, [opt.source, Parser.SRC_TGTT, Parser.SRC_XPHB, Parser.SRC_PHB]) || opt.source,
										description: opt.entries ? Renderer.get().render({type: "entries", entries: opt.entries}) : "",
										featureTypes: opt.featureType || [],
									});
								} else {
									groupState.picks = groupState.picks.filter(p => !(p.name === opt.name && p.source === opt.source));
								}
								section.querySelector(".opt-count").textContent = `${groupState.picks.length}/${group.count}`;
							});
							listEl.append(row);
						});
						section.querySelector(".opt-count").textContent = `${groupState.picks.length}/${group.count}`;
					};

					section.append(listEl);
					section.append(e_({outer: `<div class="ve-small ve-muted mt-1">Selected: <span class="opt-count">${groupState.picks.length}/${group.count}</span></div>`}));
					renderOptGroup();
					choicesContainer.append(section);
				});
			}

			// Expertise choices
			if (choices.expertise) {
				const expSection = e_({outer: `<div class="mb-2"></div>`});
				expSection.append(e_({outer: `<label class="ve-small">Choose ${choices.expertise.count} skill${choices.expertise.count > 1 ? "s" : ""} for expertise:</label>`}));
				const expGrid = e_({outer: `<div class="ve-flex-wrap gap-1 mt-1"></div>`});

				const proficientSkills = Object.keys(this._state.getSkillProficiencies?.() || {});
				const skillsBeingAdded = sel.featChoices.skills || [];
				const fixedFeatSkills = (sel.feat?.skillProficiencies || []).flatMap(sp =>
					Object.entries(sp)
						.filter(([k, v]) => v === true && k !== "choose" && k !== "any")
						.map(([s]) => s.toLowerCase()),
				);
				const existingExpertise = new Set((this._state.getExpertise?.() || []).map(s => s.toLowerCase()));
				const availableForExpertise = [...new Set([...proficientSkills, ...skillsBeingAdded, ...fixedFeatSkills])].map(s => s.toLowerCase());

				if (availableForExpertise.length === 0) {
					expSection.append(e_({outer: `<div class="ve-small ve-muted mt-1">No proficient skills available for expertise. Add skill proficiencies first.</div>`}));
				} else {
					availableForExpertise.forEach(skill => {
						const hasExpertise = existingExpertise.has(skill);
						const isSelected = sel.featChoices.expertise.includes(skill);
						const displayName = skill.replace(/([A-Z])/g, " $1").trim().toTitleCase();

						const btn = e_({outer: `
							<button class="ve-btn ve-btn-xs ${isSelected ? "ve-btn-primary" : "ve-btn-default"}"
								${hasExpertise ? "disabled title=\"Already has expertise\"" : ""}
								style="${hasExpertise ? "opacity: 0.5;" : ""}">
								${displayName}${hasExpertise ? " ✓✓" : ""}
							</button>
						`});

						if (!hasExpertise) {
							btn.addEventListener("click", () => {
								if (isSelected) {
									sel.featChoices.expertise = sel.featChoices.expertise.filter(s => s !== skill);
								} else if (sel.featChoices.expertise.length < choices.expertise.count) {
									sel.featChoices.expertise.push(skill);
								}
								renderFeatChoices();
							});
						}
						expGrid.append(btn);
					});
				}

				expSection.append(expGrid);
				expSection.append(e_({outer: `<div class="ve-small ve-muted mt-1">Selected: ${sel.featChoices.expertise.length}/${choices.expertise.count}</div>`}));
				choicesContainer.append(expSection);
			}

			// Language choices
			if (choices.languages) {
				const langSection = e_({outer: `<div class="mb-2"></div>`});
				langSection.append(e_({outer: `<label class="ve-small">Choose ${choices.languages.count} language${choices.languages.count > 1 ? "s" : ""}:</label>`}));

				const existingLangs = new Set((this._state.getLanguages?.() || []).map(l => l.toLowerCase()));
				const standardLangs = ["common", "dwarvish", "elvish", "giant", "gnomish", "goblin", "halfling", "orc"];
				const exoticLangs = ["abyssal", "celestial", "draconic", "deep speech", "infernal", "primordial", "sylvan", "undercommon"];
				const availableLangs = choices.languages.type === "standard" ? standardLangs : [...standardLangs, ...exoticLangs];

				const langGrid = e_({outer: `<div class="ve-flex-wrap gap-1 mt-1"></div>`});
				availableLangs.forEach(lang => {
					const isKnown = existingLangs.has(lang.toLowerCase());
					const isSelected = sel.featChoices.languages.includes(lang);

					const btn = e_({outer: `
						<button class="ve-btn ve-btn-xs ${isSelected ? "ve-btn-primary" : "ve-btn-default"}"
							${isKnown ? "disabled title=\"Already known\"" : ""}
							style="${isKnown ? "opacity: 0.5;" : ""}">
							${(/** @type {*} */ (lang)).toTitleCase()}${isKnown ? " ✓" : ""}
						</button>
					`});

					if (!isKnown) {
						btn.addEventListener("click", () => {
							if (isSelected) {
								sel.featChoices.languages = sel.featChoices.languages.filter(l => l !== lang);
							} else if (sel.featChoices.languages.length < choices.languages.count) {
								sel.featChoices.languages.push(lang);
							}
							renderFeatChoices();
						});
					}
					langGrid.append(btn);
				});

				langSection.append(langGrid);
				langSection.append(e_({outer: `<div class="ve-small ve-muted mt-1">Selected: ${sel.featChoices.languages.length}/${choices.languages.count}</div>`}));
				choicesContainer.append(langSection);
			}

			// Cantrip choices
			if (choices.spells?.cantrips) {
				const cantripSection = e_({outer: `<div class="mb-2"></div>`});
				cantripSection.append(e_({outer: `<label class="ve-small">Choose ${choices.spells.cantrips.count} cantrip${choices.spells.cantrips.count > 1 ? "s" : ""}:</label>`}));

				const cantripList = e_({outer: `<div class="ve-flex-wrap gap-1 mt-1"></div>`});
				sel.featChoices.cantrips.forEach((cantrip, idx) => {
					const badge = e_({outer: `<span class="badge badge-primary mr-1">${cantrip.name} <span class="clickable" style="cursor: pointer;">×</span></span>`});
					badge.querySelector(".clickable").addEventListener("click", () => {
						sel.featChoices.cantrips.splice(idx, 1);
						renderFeatChoices();
					});
					cantripList.append(badge);
				});

				if (sel.featChoices.cantrips.length < choices.spells.cantrips.count) {
					const addBtn = e_({outer: `<button class="ve-btn ve-btn-xs ve-btn-default">+ Add Cantrip</button>`});
					addBtn.addEventListener("click", async () => {
						await this._showSpellPicker(choices.spells.cantrips.filter, true, (spell) => {
							if (!sel.featChoices.cantrips.find(s => s.name === spell.name && s.source === spell.source)) {
								sel.featChoices.cantrips.push({name: spell.name, source: spell.source, level: 0});
								renderFeatChoices();
							}
						});
					});
					cantripList.append(addBtn);
				}

				cantripSection.append(cantripList);
				cantripSection.append(e_({outer: `<div class="ve-small ve-muted mt-1">Selected: ${sel.featChoices.cantrips.length}/${choices.spells.cantrips.count}</div>`}));
				choicesContainer.append(cantripSection);
			}

			// Spell choices
			if (choices.spells?.spells) {
				const spellSection = e_({outer: `<div class="mb-2"></div>`});
				const spellType = choices.spells.spells.innate ? "innate spell" : "spell";
				spellSection.append(e_({outer: `<label class="ve-small">Choose ${choices.spells.spells.count} ${spellType}${choices.spells.spells.count > 1 ? "s" : ""}:</label>`}));

				const spellList = e_({outer: `<div class="ve-flex-wrap gap-1 mt-1"></div>`});
				sel.featChoices.spells.forEach((spell, idx) => {
					const badge = e_({outer: `<span class="badge badge-primary mr-1">${spell.name} <span class="clickable" style="cursor: pointer;">×</span></span>`});
					badge.querySelector(".clickable").addEventListener("click", () => {
						sel.featChoices.spells.splice(idx, 1);
						renderFeatChoices();
					});
					spellList.append(badge);
				});

				if (sel.featChoices.spells.length < choices.spells.spells.count) {
					const addBtn = e_({outer: `<button class="ve-btn ve-btn-xs ve-btn-default">+ Add Spell</button>`});
					addBtn.addEventListener("click", async () => {
						await this._showSpellPicker(choices.spells.spells.filter, false, (spell) => {
							if (!sel.featChoices.spells.find(s => s.name === spell.name && s.source === spell.source)) {
								sel.featChoices.spells.push({
									name: spell.name,
									source: spell.source,
									level: spell.level,
									innate: choices.spells.spells.innate,
									daily: choices.spells.spells.daily,
								});
								renderFeatChoices();
							}
						});
					});
					spellList.append(addBtn);
				}

				spellSection.append(spellList);
				spellSection.append(e_({outer: `<div class="ve-small ve-muted mt-1">Selected: ${sel.featChoices.spells.length}/${choices.spells.spells.count}</div>`}));
				choicesContainer.append(spellSection);
			}
		};

		const renderList = (filter = "") => {
			list.innerHTML = "";
			const filterLower = filter.toLowerCase();
			feats
				.filter(f => !filter || f.name.toLowerCase().includes(filterLower))
				.sort((a, b) => {
					const categoryDelta = isEpicBoon ? Number(b.category === "EB") - Number(a.category === "EB") : 0;
					return categoryDelta || a.name.localeCompare(b.name);
				})
				.slice(0, 50)
				.forEach(feat => {
					const isSelected = sel.feat?.name === feat.name && sel.feat?.source === feat.source;
					const choices = getFeatChoices(feat);
					const hasChoices = choices.skills || choices.languages || choices.tools || choices.ability || choices.expertise || choices.spells;

					const item = e_({outer: `<div class="charsheet__quickbuild-option ve-small ${isSelected ? "selected" : ""}" style="padding: 4px 8px; cursor: pointer;"></div>`});
					const featLink = CharacterSheetPage.getHoverLink(UrlUtil.PG_FEATS, feat.name, feat.source);
					const strong = e_({tag: "strong"});
					if (typeof featLink === "string") strong.innerHTML = featLink;
					else strong.append(featLink);
					item.append(strong);
					item.append(e_({outer: ` <span class="ve-muted">(${Parser.sourceJsonToAbv(feat.source)})</span>`}));
					if (feat.category) {
						const categoryFull = Parser.featCategoryToFull?.(feat.category) || feat.category;
						item.append(e_({outer: ` <span class="badge badge-secondary ml-1" style="font-size: 0.6rem;">${categoryFull}</span>`}));
					}
					if (hasChoices) item.append(e_({outer: ` <span class="badge badge-info ml-1" style="font-size: 0.65rem;">has choices</span>`}));

					item.addEventListener("click", () => {
						list.querySelectorAll(".charsheet__quickbuild-option").forEach(el => el.classList.remove("selected"));
						item.classList.add("selected");
						sel.feat = feat;
						sel.featChoices = {skills: [], languages: [], tools: [], ability: null, expertise: [], spellList: null, cantrips: [], spells: [], optionalFeatures: []};
						renderFeatChoices();
					});
					list.append(item);
				});
		};

		const renderListDebounced = MiscUtil.debounce(() => renderList(search.value), 100);
		search.addEventListener("input", renderListDebounced);
		renderList();

		container.append(search, list, choicesContainer);

		if (sel.feat) {
			container.append(e_({outer: `<div class="ve-small mt-1"><strong>Selected:</strong> ${sel.feat.name}</div>`}));
			renderFeatChoices();
		}

		return container;
	}

	/**
	 * Show a spell picker modal filtered by the given filter string
	 * @param {string} filterStr - Filter string like "level=0|class=Wizard"
	 * @param {boolean} isCantrip - Whether we're picking cantrips (level 0)
	 * @param {function} onSelect - Callback when spell is selected
	 */
	async _showSpellPicker (filterStr, isCantrip, onSelect) {
		if (!this._page._spells?.showFilteredSpellPicker) {
			JqueryUtil.doToast({type: "warning", content: "Spell picker not available"});
			return;
		}

		const choice = {
			filter: filterStr,
			featureName: isCantrip ? "Feat Cantrip" : "Feat Spell",
		};

		await this._page._spells.showFilteredSpellPicker(choice, onSelect);
	}

	_validateAsiStep (asiLevels) {
		const featIssues = this._getQuickBuildFeatSelectionIssues();
		if (featIssues.length) {
			JqueryUtil.doToast({type: "warning", content: featIssues[0]});
			return false;
		}
		for (const analysis of asiLevels) {
			const levelKey = `${analysis.className}_${analysis.classLevel}`;
			const sel = this._selections.asi[levelKey];
			if (!sel) {
				JqueryUtil.doToast({type: "warning", content: `Please configure ASI for ${analysis.className} level ${analysis.classLevel}.`});
				return false;
			}

			const isBoth = !!this._state.shouldGrantBothAsiAndFeat?.(analysis.characterLevel);

			if (isBoth) {
				// Need both ASI points spent AND a feat
				const pointsUsed = Object.values(sel.abilityChoices || {}).reduce((s, v) => s + v, 0);
				if (pointsUsed !== 2) {
					JqueryUtil.doToast({type: "warning", content: `Please allocate all 2 ASI points for ${analysis.className} level ${analysis.classLevel}.`});
					return false;
				}
				if (!sel.feat) {
					JqueryUtil.doToast({type: "warning", content: `Please select a feat for ${analysis.className} level ${analysis.classLevel}.`});
					return false;
				}
			} else if (sel.mode === "asi") {
				const pointsUsed = Object.values(sel.abilityChoices || {}).reduce((s, v) => s + v, 0);
				if (pointsUsed !== 2) {
					JqueryUtil.doToast({type: "warning", content: `Please allocate all 2 ASI points for ${analysis.className} level ${analysis.classLevel}.`});
					return false;
				}
			} else if (sel.mode === "feat") {
				if (!sel.feat) {
					JqueryUtil.doToast({type: "warning", content: `Please select a feat for ${analysis.className} level ${analysis.classLevel}.`});
					return false;
				}
			}
			if (sel.feat) {
				const selectedFeat = {...sel.feat, _featChoices: sel.featChoices};
				if (!CharacterSheetClassUtils.isFeatChoiceSpecComplete(selectedFeat, null, {state: this._state, page: this._page})) {
					JqueryUtil.doToast({type: "warning", content: `Please complete all choices for ${sel.feat.name}.`});
					return false;
				}
			}
		}
		return true;
	}

	// ==========================================
	// Step 4: Optional Features (Invocations, Metamagic, etc.)
	// ==========================================

	_renderOptionalFeaturesStep (content, optFeatLevels) {
		const step = e_({outer: `<div class="charsheet__quickbuild-step"></div>`});

		// Aggregate gains by feature type across all levels
		const aggregatedGains = {};
		optFeatLevels.forEach(analysis => {
			analysis.optionalFeatureGains.forEach(gain => {
				const key = gain.featureTypes.join("_");
				if (!aggregatedGains[key]) {
					aggregatedGains[key] = {
						name: gain.name,
						featureTypes: gain.featureTypes,
						totalNeeded: 0,
						className: analysis.className,
						classSource: analysis.classSource,
						classData: analysis.classData,
						subclassSource: analysis.subclass?.source,
						maxClassLevel: analysis.classLevel,
					};
				}
				aggregatedGains[key].totalNeeded += gain.newCount;
				aggregatedGains[key].maxClassLevel = Math.max(aggregatedGains[key].maxClassLevel, analysis.classLevel);
			});
		});

		step.append(e_({outer: `
			<div class="charsheet__quickbuild-step-header">
				<h4>Class Options</h4>
				<p class="ve-muted">Select your optional class features (invocations, metamagic, etc.).</p>
			</div>
		`}));

		Object.entries(aggregatedGains).forEach(([typeKey, gain]) => {
			const isCombatMethods = gain.featureTypes.some(ft => ft.startsWith("CTM:"));

			// Add subclass bonus method count for combat methods
			if (isCombatMethods) {
				const subclass = this._getSubclassForClass(gain.className, gain.classSource, 0);
				if (subclass) {
					const bonusCount = CharacterSheetClassUtils.getSubclassBonusMethodCount(subclass, gain.classSource);
					gain.totalNeeded += bonusCount;
				}
			}

			if (isCombatMethods) {
				this._renderCombatMethodsOptFeature(step, typeKey, gain);
			} else {
				this._renderStandardOptFeature(step, typeKey, gain);
			}
		});

		content.append(step);
	}

	_validateOptionalFeaturesStep (optFeatLevels) {
		// Check all aggregated gains are met
		const aggregatedGains = {};
		optFeatLevels.forEach(analysis => {
			analysis.optionalFeatureGains.forEach(gain => {
				const key = gain.featureTypes.join("_");
				if (!aggregatedGains[key]) {
					aggregatedGains[key] = {name: gain.name, totalNeeded: 0};
				}
				aggregatedGains[key].totalNeeded += gain.newCount;
			});
		});

		for (const [key, gain] of Object.entries(aggregatedGains)) {
			// Add subclass bonus method count for combat methods
			const isCTM = key.includes("CTM:");
			if (isCTM) {
				const analysis = optFeatLevels[0];
				if (analysis) {
					const subclass = this._getSubclassForClass(analysis.className, analysis.classSource, 0);
					if (subclass) {
						gain.totalNeeded += CharacterSheetClassUtils.getSubclassBonusMethodCount(subclass, analysis.classSource);
					}
				}
			}

			const selected = this._selections.optionalFeatures[key] || [];
			if (selected.length < gain.totalNeeded) {
				JqueryUtil.doToast({type: "warning", content: `Please select ${gain.totalNeeded} ${gain.name} (currently ${selected.length}).`});
				return false;
			}
		}

		// Gate on any feat-progression grants (e.g. Lessons of the First Ones → Origin feat):
		// every selected invocation that grants a feat must have its feat slot(s) filled.
		const levelUp = this._page.getLevelUpHelper?.();
		if (levelUp && typeof levelUp._validateOptFeatureFeatProgressionPicks === "function") {
			const progValidation = levelUp._validateOptFeatureFeatProgressionPicks(this._selections.optionalFeatures);
			if (!progValidation.valid) {
				const first = progValidation.missing[0];
				JqueryUtil.doToast({type: "warning", content: `Please choose a ${first.slot} for ${first.optName}.`});
				return false;
			}
		}
		return true;
	}

	// ==========================================
	// Step 4b: Class Feats (class-level featProgression — Fighting Style, etc.)
	// ==========================================

	/**
	 * Ensure the per-level class-feat-progression selection slots exist for a given level,
	 * one slot per granted feat (count). Each slot carries the chosen feat + its sub-choices.
	 * @param {*} analysis - Level analysis entry
	 * @param {string} levelKey - `${className}_${classLevel}`
	 * @returns {*[]} The slot array for this level
	 */
	_ensureClassFeatProgressionSlots (analysis, levelKey) {
		if (!this._selections.classFeatProgression[levelKey]) {
			/** @type {*[]} */ const slots = [];
			analysis.classFeatProgressionGains.forEach((/** @type {*} */ gain) => {
				for (let i = 0; i < gain.count; i++) {
					slots.push({
						progressionName: gain.progressionName,
						category: gain.category,
						feat: null,
						featChoices: null,
					});
				}
			});
			this._selections.classFeatProgression[levelKey] = slots;
		}
		return this._selections.classFeatProgression[levelKey];
	}

	_renderClassFeatProgressionStep (content, classFeatLevels) {
		const step = e_({outer: `<div class="charsheet__quickbuild-step"></div>`});
		step.append(e_({outer: `
			<div class="charsheet__quickbuild-step-header">
				<h4>Class Feats</h4>
				<p class="ve-muted">Choose the feat(s) granted by your class features (e.g. Fighting Style).</p>
			</div>
		`}));

		classFeatLevels.forEach(analysis => {
			const levelKey = `${analysis.className}_${analysis.classLevel}`;
			const slots = this._ensureClassFeatProgressionSlots(analysis, levelKey);

			slots.forEach((slot, slotIdx) => {
				const section = e_({outer: `
					<div class="charsheet__quickbuild-section mb-3">
						<h5>${analysis.className} Level ${analysis.classLevel} — ${slot.progressionName}</h5>
					</div>
				`});
				const selector = this._renderFeatSelector(
					`${levelKey}__classfeat_${slotIdx}`,
					slot,
					false,
					null,
					null,
					slot.category,
					{
						className: analysis.className,
						classSource: analysis.classSource,
						totalLevel: analysis.characterLevel,
						// The granting feature (e.g. Fighting Style) isn't on the live sheet yet.
						grantedFeatures: analysis.features,
						ownedFeats: this._getProjectedQuickBuildFeats({excludeSelection: slot}),
						featCatalog: this._page.getFeats() || [],
					},
				);
				section.append(selector);
				step.append(section);
			});
		});

		content.append(step);
	}

	_validateClassFeatProgressionStep (classFeatLevels) {
		const featIssues = this._getQuickBuildFeatSelectionIssues();
		if (featIssues.length) {
			JqueryUtil.doToast({type: "warning", content: featIssues[0]});
			return false;
		}
		for (const analysis of classFeatLevels) {
			const levelKey = `${analysis.className}_${analysis.classLevel}`;
			const slots = this._ensureClassFeatProgressionSlots(analysis, levelKey);
			for (const slot of slots) {
				if (!slot.feat) {
					JqueryUtil.doToast({type: "warning", content: `Please choose a ${slot.progressionName} for ${analysis.className} level ${analysis.classLevel}.`});
					return false;
				}
			}
		}
		return true;
	}

	_applyClassFeatProgressionForLevel (analysis, levelKey) {
		const slots = this._selections.classFeatProgression[levelKey] || [];
		for (const slot of slots) {
			if (!slot.feat) continue;
			if (slot.featChoices) {
				slot.feat.choices = {
					...slot.featChoices,
					...(slot.featChoices.optionalFeatures?.length
						? {optionalFeaturePicks: slot.featChoices.optionalFeatures.flatMap(group => group.picks || [])}
						: {}),
				};
			}
			const added = this._state.addFeat(slot.feat, {
				allSpells: this._page.getSpells(),
				skipAdditionalSpellChoices: CharacterSheetClassUtils.hasCollectedInlineSpellChoices(slot.feat),
				classFeatProgression: {
					className: analysis.className,
					classSource: analysis.classSource,
					level: analysis.classLevel,
					progressionName: slot.progressionName,
				},
			});
			if (added) CharacterSheetClassUtils.applyFeatBonuses(this._state, slot.feat, slot.featChoices);
		}
	}

	/**
	 * Resolve the FINAL target class level for a gain's class, for prerequisite
	 * evaluation. The aggregated `gain.maxClassLevel` is only the highest level at
	 * which a gain of that feature TYPE occurs (e.g. 7 for Battle Tactics on a
	 * level-9 build) — NOT the character's final class level — so using it wrongly
	 * locks higher-level options (bug #1). Match the class's allocation by
	 * className/classSource and return its `targetLevel`; fall back to the build's
	 * overall target level. Never fall back to `gain.maxClassLevel`.
	 * @param {*} gain
	 * @returns {number}
	 */
	_resolveBuildClassLevelForGain (gain) {
		const allocs = this._classAllocations || [];
		const match = allocs.find(a =>
			a.className === gain?.className && a.classSource === gain?.classSource,
		);
		if (match?.targetLevel) return match.targetLevel;
		// No exact match: for any single-class build the overall target level IS the
		// class level (kept in sync with the lone allocation), so prefer it.
		if (this._targetLevel) return this._targetLevel;
		if (allocs.length === 1 && allocs[0]?.targetLevel) return allocs[0].targetLevel;
		// Last resort (should not happen): a sane non-zero level.
		return gain?.maxClassLevel || 1;
	}

	/**
	 * Render a standard (non-Combat-Methods) optional feature gain section.
	 */
	_renderStandardOptFeature (step, typeKey, gain) {
		if (!this._selections.optionalFeatures[typeKey]) {
			this._selections.optionalFeatures[typeKey] = [];
		}
		const selectedList = this._selections.optionalFeatures[typeKey];

		const existingOptFeatures = this._state.getFeatures().filter(f => f.featureType === "Optional Feature");

		const isRepeatable = (opt) => {
			if (!opt.entries) return false;
			const checkEntries = (entries) => {
				for (const entry of entries) {
					if (typeof entry === "string" && entry.toLowerCase().includes("repeatable")) return true;
					if (entry?.name?.toLowerCase().includes("repeatable")) return true;
					if (entry?.entries && checkEntries(entry.entries)) return true;
				}
				return false;
			};
			return checkEntries(opt.entries);
		};

		const section = e_({outer: `
			<div class="charsheet__quickbuild-section mb-3">
				<h5>${gain.name} <span class="badge badge-primary qb-opt-counter">${selectedList.length}/${gain.totalNeeded}</span></h5>
			</div>
		`});

		const allOptFeatures = this._page.getOptionalFeatures() || [];
		const filtered = allOptFeatures.filter(f => {
			const fTypes = f.featureType || [];
			return fTypes.some(ft =>
				gain.featureTypes.some(pt => ft === pt || ft.startsWith(pt)),
			);
		});

		const settings = this._state.getSettings() || {};
		const showAll = settings.showAllOptFeatureVersions || false;
		const enableTgtt = !!settings.enableTgtt;
		const classSource = gain?.classSource || gain?.classData?.source || null;
		const progressionSource = gain.subclassSource
			|| this._classAllocations.find(alloc => alloc.className === gain.className && (!classSource || alloc.classSource === classSource))?.subclass?.source
			|| this._state.getClasses()
				.find(cls => cls.name === gain.className && (!classSource || cls.source === classSource))
				?.subclass?.source || classSource;
		const activeSubclass = this._classAllocations
			.find(alloc => alloc.className === gain.className && (!classSource || alloc.classSource === classSource))
			?.subclass
			|| this._state.getClasses()
				.find(cls => cls.name === gain.className && (!classSource || cls.source === classSource))
				?.subclass;
		const editionFiltered = CharacterSheetClassUtils.filterOptFeaturesForTgttMetamagic(
			CharacterSheetClassUtils.deduplicateOptFeaturesByEdition(filtered, {showAll, preserveFeatureTypes: ["MV:B"]}),
			{enableTgtt, classSource},
		);
		const sourceFiltered = CharacterSheetClassUtils.filterOptionalFeaturesForProgressionSource(
			this._page.filterByAllowedSources(editionFiltered),
			gain.featureTypes,
			progressionSource,
		);

		const existingCountMap = new Map();
		for (const existing of existingOptFeatures) {
			const key = `${existing.name}|${existing.source}`;
			existingCountMap.set(key, (existingCountMap.get(key) || 0) + 1);
		}

		// (bug #1) Evaluate each option's own prerequisites against the build's level
		// for THIS class — NOT gain.maxClassLevel, which is only the highest level at
		// which a gain of this feature TYPE happens. When later gains fall above the
		// build cap (or the final levels grant no new gain of this type), maxClassLevel
		// is lower than the target, so higher-level options were wrongly locked: e.g. a
		// level-9 Fighter could not pick a Fighter-9 Battle Tactic because the last
		// Battle-Tactic gain is at level 7. Use the allocated target class level (via the
		// shared resolver) and the build's total target level so options unlock exactly
		// as they do at level-up.
		const buildClassLevel = this._resolveBuildClassLevelForGain(gain);
		const buildTotalLevel = Math.max(this._targetLevel || 0, buildClassLevel);
		const prereqContext = {
			classes: [{name: gain.className, source: gain.classSource, level: buildClassLevel}],
			totalLevel: buildTotalLevel,
			existingFeatures: existingOptFeatures,
			cantrips: this._state.getCantripsKnown?.() || [],
			spells: this._state.getSpellsKnown?.() || [],
			toolProficiencies: this._state.getToolProficiencies?.() || [],
			state: this._state,
			levelPrerequisiteClassAliases: CharacterSheetClassUtils.getOptionalFeaturePrerequisiteClassAliases(activeSubclass, gain.featureTypes),
		};

		const enrichedOptions = sourceFiltered.map(opt => {
			const key = `${opt.name}|${opt.source}`;
			const timesKnown = existingCountMap.get(key) || 0;
			const alreadyKnown = timesKnown > 0;
			const repeatable = isRepeatable(opt);
			const {met, reasons} = CharacterSheetClassUtils.checkPrerequisites(opt.prerequisite, prereqContext);
			return {
				...opt,
				_alreadyKnown: alreadyKnown,
				_timesKnown: timesKnown,
				_meetsPrereqs: met,
				_prereqReasons: reasons,
				_selectable: met && (!alreadyKnown || repeatable),
				_repeatable: repeatable,
			};
		});

		const hasKnownOptions = enrichedOptions.some(opt => opt._alreadyKnown);

		const search = e_({outer: `<input type="text" class="ve-form-control ve-input-sm mb-1" placeholder="Search...">`});
		const listEl = e_({outer: `<div style="max-height: 250px; overflow-y: auto; border: 1px solid var(--cs-border, #ddd); border-radius: 8px;"></div>`});

		// Sibling container for any feat-progression pickers (e.g. "Lessons of the First
		// Ones" → an Origin feat). Lives outside the constantly-rebuilt `listEl` so picks
		// survive list re-renders; reuses the level-up picker so sub-choice handling stays
		// in lockstep across flows.
		const progressionContainer = e_({outer: `<div class="charsheet__quickbuild-opt-feat-progression-wrap mt-2"></div>`});
		const levelUp = this._page.getLevelUpHelper?.();
		const renderProgressionPickers = () => {
			progressionContainer.innerHTML = "";
			if (!levelUp || typeof levelUp._renderOptFeatureFeatProgressionPicker !== "function") return;
			selectedList.forEach(opt => {
				const picks = CharacterSheetClassUtils.getOptFeatureFeatProgressionPicks(opt, (opt._timesKnown || 0) + 1);
				if (!picks.length) return;
				// Stable per-instance id + storage so the granted feat can be cascade-removed
				// when the invocation is later removed/swapped. Never reset existing picks.
				if (!opt.id) opt.id = CryptUtil.uid();
				if (!Array.isArray(opt._progressionFeats)) opt._progressionFeats = [];
				const wrap = e_({outer: `<div class="charsheet__quickbuild-opt-feat-progression mb-2 p-2" style="border-left: 3px solid var(--rgb-link); background: rgba(var(--rgb-link-rgb), 0.05); border-radius: 4px;"></div>`});
				wrap.insertAdjacentHTML("beforeend", `<div class="ve-small ve-bold mb-1">${opt.name} — feat choice:</div>`);
				const inner = e_({outer: `<div></div>`});
				wrap.append(inner);
				levelUp._renderOptFeatureFeatProgressionPicker(opt, picks, inner);
				progressionContainer.append(wrap);
			});
		};

		const renderList = (filter = "") => {
			listEl.innerHTML = "";

			const hasAnyKnownOrSelected = hasKnownOptions || selectedList.length > 0;
			if (hasAnyKnownOrSelected) {
				listEl.append(e_({outer: `
					<div class="ve-small ve-muted mb-2 pb-2 px-2 pt-1" style="border-bottom: 1px solid var(--cs-border, #ddd);">
						<span class="badge badge-success mr-1">✓ Known</span> = Already have
						<span class="badge badge-primary ml-2 mr-1">● Selected</span> = Chosen now
						<span class="badge badge-info ml-2 mr-1">↺ Repeatable</span> = Can take again
					</div>
				`}));
			}

			const filterLower = filter.toLowerCase();
			enrichedOptions
				.filter(f => !filter || f.name.toLowerCase().includes(filterLower))
				.sort((a, b) => {
					if (a._selectable !== b._selectable) return a._selectable ? -1 : 1;
					if (a._alreadyKnown !== b._alreadyKnown) return a._alreadyKnown ? -1 : 1;
					return a.name.localeCompare(b.name);
				})
				.forEach(opt => {
					const isSelected = selectedList.some(s => s.name === opt.name && s.source === opt.source);
					const isDisabled = !opt._selectable;

					const knownText = opt._timesKnown > 1 ? `Known ×${opt._timesKnown}` : "Known";
					const knownBadge = opt._alreadyKnown
						? `<span class="badge badge-success ml-1" title="Already have this${opt._timesKnown > 1 ? ` (${opt._timesKnown} times)` : ""}">✓ ${knownText}</span>`
						: "";
					const selectedBadge = isSelected && !opt._alreadyKnown
						? `<span class="badge badge-primary ml-1" title="Selected in this session">● Selected</span>`
						: "";
					const repeatableBadge = opt._repeatable
						? `<span class="badge badge-info ml-1" title="Can be taken multiple times">↺ Repeatable</span>`
						: "";
					const prereqBadge = !opt._meetsPrereqs && opt._prereqReasons?.length
						? `<span class="badge badge-warning ml-1" title="Prerequisite not met">${opt._prereqReasons.join(", ")}</span>`
						: "";

					const itemStyle = `padding: 6px 8px; cursor: ${isDisabled ? "not-allowed" : "pointer"};${isDisabled ? " opacity: 0.5;" : ""}${isSelected && !opt._alreadyKnown ? " background: rgba(13, 110, 253, 0.1); border-left: 3px solid #0d6efd;" : ""}${opt._alreadyKnown && opt._selectable ? " background: rgba(40, 167, 69, 0.1); border-left: 3px solid #28a745;" : ""}${opt._alreadyKnown && !opt._selectable ? " background: rgba(128, 128, 128, 0.1);" : ""}`;

					const item = e_({outer: `
						<div class="charsheet__quickbuild-option ve-small ${isSelected ? "selected" : ""}" style="${itemStyle}">
							<div class="ve-flex-v-center">
								<input type="checkbox" ${isSelected ? "checked" : ""}${isDisabled ? " disabled" : ""}>
								<span class="qb-opt-name ml-2"></span>
								${knownBadge}${selectedBadge}${repeatableBadge}${prereqBadge}
								<span class="ve-muted ml-1">(${Parser.sourceJsonToAbv(opt.source)})</span>
							</div>
						</div>
					`});

					const optName = item.querySelector(".qb-opt-name");
					try {
						const resolvedSource = this._page.resolveOptionalFeatureSource(opt.name, [
							opt.source,
							Parser.SRC_XPHB,
							Parser.SRC_PHB,
						]);
						const page = CharacterSheetClassUtils.isCombatMethod(opt) ? UrlUtil.PG_COMBAT_METHODS : UrlUtil.PG_OPT_FEATURES;
						const link = CharacterSheetPage.getHoverLink(page, opt.name, resolvedSource);
						if (typeof link === "string") optName.innerHTML = link;
						else optName.append(link);
					} catch (e) {
						optName.innerHTML = `<strong>${opt.name}</strong>`;
					}

					item.addEventListener("click", () => {
						if (isDisabled) return;

						if (isSelected) {
							const idx = selectedList.findIndex(s => s.name === opt.name && s.source === opt.source);
							if (idx >= 0) selectedList.splice(idx, 1);
							// Drop any in-progress feat picks so a deselected invocation doesn't
							// carry stale grants into validation/apply.
							opt._progressionFeats = [];
						} else {
							if (selectedList.length >= gain.totalNeeded) {
								JqueryUtil.doToast({type: "warning", content: `You can only select ${gain.totalNeeded} ${gain.name}.`});
								return;
							}
							selectedList.push(opt);
						}
						renderList(filter);
						section.querySelector(".qb-opt-counter").textContent = `${selectedList.length}/${gain.totalNeeded}`;
						renderProgressionPickers();
					});
					listEl.append(item);
				});
		};

		const renderListDebounced = MiscUtil.debounce(() => renderList(search.value), 100);
		search.addEventListener("input", renderListDebounced);
		renderList();
		renderProgressionPickers();

		section.append(search, listEl, progressionContainer);
		step.append(section);
	}

	/**
	 * Render a Combat Methods optional feature gain with tradition + degree filtering.
	 */
	_renderCombatMethodsOptFeature (step, typeKey, gain) {
		if (!this._selections.optionalFeatures[typeKey]) {
			this._selections.optionalFeatures[typeKey] = [];
		}
		const selectedList = this._selections.optionalFeatures[typeKey];

		const rawOptFeatures = this._page.getOptionalFeatures() || [];
		const showAll = this._state.getSettings()?.showAllOptFeatureVersions || false;
		const editionFiltered = CharacterSheetClassUtils.deduplicateOptFeaturesByEdition(rawOptFeatures, {showAll});
		const allOptFeatures = this._page.filterByAllowedSources(editionFiltered);
		const existingOptFeatures = this._state.getFeatures().filter(f => f.featureType === "Optional Feature");

		const maxDegree = CharacterSheetClassUtils.getMaxMethodDegree(gain.classData, gain.maxClassLevel) || 1;

		let knownTraditions = CharacterSheetClassUtils.getKnownCombatTraditions(existingOptFeatures, this._state);
		const classFeatures = this._page.getClassFeatures();
		const traditionCount = CharacterSheetClassUtils.getCombatTraditionSelectionCount({
			classData: gain.classData,
			classFeatures,
		});

		// Identify subclass-granted traditions (e.g. Mercy → Sanguine Knot)
		let subclassGrantedCodes = [];
		const subclass = this._getSubclassForClass(gain.className, gain.classSource, 0);
		if (subclass) {
			const grantedTraditions = CharacterSheetClassUtils.getSubclassGrantedTraditions(subclass, gain.classSource);
			subclassGrantedCodes = grantedTraditions.filter(t => t.code && !(/** @type {*} */ (t)).choice).map(t => t.code);
		}

		// Resolve subclass-choice tradition pool (e.g. Champion: 2 from [AM, GH, TI])
		const subclassChoicePool = CharacterSheetClassUtils.getSubclassTraditionChoicePool(subclass, gain.classSource);
		// When the subclass choice replaces the base Fighter tradition pick, suppress
		// the base picker so the same tradition isn't offered in two flows.
		const suppressBasePicker = CharacterSheetClassUtils.shouldSuppressBaseTraditionPicker(subclass, gain.classSource);

		// _combatTraditions tracks only user-chosen base traditions (not subclass grants
		// and not subclass-choice picks)
		if (!this._selections._combatTraditions) {
			this._selections._combatTraditions = knownTraditions.filter(t => !subclassGrantedCodes.includes(t));
		}
		// _subclassChoiceTraditions tracks subclass-choice picks separately so they
		// can be counted against the subclass pool cap (independent of base count).
		if (!this._selections._subclassChoiceTraditions) {
			this._selections._subclassChoiceTraditions = [];
		}

		// Combined set for method filtering; user count for picker limit
		const getAllTraditions = () => [...new Set([
			...this._selections._combatTraditions,
			...this._selections._subclassChoiceTraditions,
			...subclassGrantedCodes,
		])];
		const getUserChosenCount = () => this._selections._combatTraditions.length;

		const section = e_({outer: `
			<div class="charsheet__quickbuild-section mb-3">
				<h5>${gain.name} <span class="badge badge-primary">${selectedList.length}/${gain.totalNeeded}</span></h5>
				${CharacterSheetClassUtils.getCombatMethodsSystemSummary({className: gain.className, classSource: gain.classSource, subclassName: subclass?.name})}
				<p class="ve-muted ve-small">Max degree: ${maxDegree}${CharacterSheetClassUtils.getOrdinalSuffix(maxDegree)}</p>
			</div>
		`});

		const tradContainer = e_({outer: `<div class="mb-2"></div>`});
		const subclassTradContainer = e_({outer: `<div class="mb-2"></div>`});
		const methodsContainer = e_({outer: `<div></div>`});

		if (suppressBasePicker) {
			// Base tradition picker suppressed: the subclass-choice picker below is
			// the sole tradition flow for this Fighter subclass (no double-offer).
		} else if (getUserChosenCount() < traditionCount) {
			const availableTraditions = CharacterSheetClassUtils.getAvailableTraditionsForClass(
				allOptFeatures,
				gain.featureTypes || [],
				gain.className,
				classFeatures,
			);

			tradContainer.append(e_({outer: `<div>
				<p class="ve-small ve-muted mb-1">Choose ${traditionCount} Combat Traditions:</p>
				<div class="ve-small ve-muted mb-1">Selected: <span class="qb-trad-count">${getUserChosenCount()}</span>/${traditionCount}</div>
			</div>`}));

			// Show subclass-granted traditions as non-interactive badges
			if (subclassGrantedCodes.length > 0) {
				const grantedNames = subclassGrantedCodes.map(c => CharacterSheetClassUtils.getTraditionName(c)).join(", ");
				tradContainer.append(e_({outer: `<div class="ve-small ve-muted mb-1" style="padding: 4px 6px;">Free from subclass: <strong>${grantedNames}</strong></div>`}));
			}

			const tradList = e_({outer: `<div class="charsheet__quickbuild-picker-list"></div>`});

			availableTraditions.filter(trad => !subclassGrantedCodes.includes(trad.code)).forEach(trad => {
				const isChecked = this._selections._combatTraditions.includes(trad.code);
				const desc = CharacterSheetClassUtils.getTraditionDescription(trad.code);

				// Build hoverable tradition name linking to the Combat Traditions variant rule
				let tradNameHtml;
				try {
					tradNameHtml = CharacterSheetPage.getHoverLink(
						UrlUtil.PG_VARIANTRULES,
						"Combat Traditions",
						Parser.SRC_TGTT || "TGTT",
						null,
						trad.name,
					);
				} catch (e) {
					tradNameHtml = `<strong>${trad.name}</strong>`;
				}

				const item = e_({outer: `
					<label class="charsheet__tradition-row d-block ve-small mb-1">
						<input type="checkbox" class="mr-2" ${isChecked ? "checked" : ""}>
						<strong class="tradition-name-slot"></strong>
						<span class="ve-muted ml-1">(${trad.code})</span>
						${desc ? `<div class="ve-muted" style="margin-left: 1.5rem; font-size: 0.85em;">${desc}</div>` : ""}
					</label>
				`});
				item.querySelector(".tradition-name-slot").innerHTML = tradNameHtml;

				item.querySelector("input").addEventListener("change", (e) => {
					if (e.target.checked) {
						if (getUserChosenCount() < traditionCount) {
							this._selections._combatTraditions.push(trad.code);
						} else {
							e.target.checked = false;
							JqueryUtil.doToast({type: "warning", content: `You can only choose ${traditionCount} traditions.`});
							return;
						}
					} else {
						this._selections._combatTraditions = this._selections._combatTraditions.filter(t => t !== trad.code);
						const allTraditions = getAllTraditions();
						const remaining = selectedList.filter(s => {
							const tradCode = CharacterSheetClassUtils.getMethodTraditionCode(s);
							if (!tradCode) return true;
							return allTraditions.includes(tradCode);
						});
						selectedList.length = 0;
						remaining.forEach(s => selectedList.push(s));
					}
					tradContainer.querySelector(".qb-trad-count").textContent = getUserChosenCount();
					renderMethods();
					section.querySelector(".badge").textContent = `${selectedList.length}/${gain.totalNeeded}`;
				});

				tradList.append(item);
			});

			tradContainer.append(tradList);
		} else {
			const allTraditions = getAllTraditions();
			const tradNames = allTraditions.map(t => CharacterSheetClassUtils.getTraditionName(t)).join(", ");
			tradContainer.append(e_({outer: `<p class="ve-small ve-muted">Traditions: ${tradNames}</p>`}));
		}

		const renderMethods = () => {
			methodsContainer.innerHTML = "";
			const activeTraditions = getAllTraditions();

			if (activeTraditions.length === 0) {
				methodsContainer.append(e_({outer: `<p class="ve-muted ve-small">Select traditions above to see available methods.</p>`}));
				return;
			}

			const combatMethodEntities = this._page.getCombatMethodEntities?.() || [];
			const allMethods = [...allOptFeatures, ...combatMethodEntities];

			const availableMethods = allMethods.filter(opt => {
				if (!CharacterSheetClassUtils.isCombatMethod(opt)) return false;
				const degree = CharacterSheetClassUtils.getMethodDegree(opt);
				const tradCode = CharacterSheetClassUtils.getMethodTraditionCode(opt);
				return degree > 0 && degree <= maxDegree && tradCode && activeTraditions.includes(tradCode);
			});

			const existingNames = new Set(existingOptFeatures.map(f => `${f.name}|${f.source}`));
			const newMethods = availableMethods.filter(m => !existingNames.has(`${m.name}|${m.source}`));

			const search = e_({outer: `<input type="text" class="ve-form-control ve-input-sm mb-1" placeholder="Search methods...">`});
			const list = e_({outer: `<div class="charsheet__quickbuild-picker-list charsheet__quickbuild-picker-list--methods"></div>`});

			const renderFiltered = (filter = "") => {
				list.innerHTML = "";
				const filterLower = filter.toLowerCase();

				for (const tradCode of activeTraditions) {
					const tradName = CharacterSheetClassUtils.getTraditionName(tradCode);
					const tradMethods = newMethods.filter(m => {
						if (filter && !m.name.toLowerCase().includes(filterLower)) return false;
						return CharacterSheetClassUtils.getMethodTraditionCode(m) === tradCode;
					});
					if (tradMethods.length === 0) continue;

					list.append(e_({outer: `<div class="ve-small px-2 pt-2 pb-1" style="font-weight: 600; border-bottom: 1px solid var(--cs-border, #ddd);">${tradName}</div>`}));

					tradMethods.sort((a, b) => {
						const dA = CharacterSheetClassUtils.getMethodDegree(a);
						const dB = CharacterSheetClassUtils.getMethodDegree(b);
						return dA - dB || a.name.localeCompare(b.name);
					}).forEach(opt => {
						const degree = CharacterSheetClassUtils.getMethodDegree(opt);
						const isSelected = selectedList.some(s => s.name === opt.name && s.source === opt.source);
						const item = e_({outer: `
							<div class="charsheet__quickbuild-option ve-small ${isSelected ? "selected" : ""}" style="padding: 6px 8px; cursor: pointer;">
								<div class="ve-flex-v-center">
									<input type="checkbox" ${isSelected ? "checked" : ""}>
									<span class="qb-method-name ml-2"></span>
									<span class="ve-muted ml-1">(${degree}${CharacterSheetClassUtils.getOrdinalSuffix(degree)} degree)</span>
								</div>
							</div>
						`});

						const methodName = item.querySelector(".qb-method-name");
						try {
							const resolvedSource = this._page.resolveOptionalFeatureSource(opt.name, [
								opt.source,
								Parser.SRC_XPHB,
								Parser.SRC_PHB,
							]);
							const link = CharacterSheetPage.getHoverLink(UrlUtil.PG_COMBAT_METHODS, opt.name, resolvedSource);
							if (typeof link === "string") methodName.innerHTML = link;
							else methodName.append(link);
						} catch (e) {
							methodName.innerHTML = `<strong>${opt.name}</strong>`;
						}

						item.addEventListener("click", () => {
							if (isSelected) {
								const idx = selectedList.findIndex(s => s.name === opt.name && s.source === opt.source);
								if (idx >= 0) selectedList.splice(idx, 1);
							} else {
								if (selectedList.length >= gain.totalNeeded) {
									JqueryUtil.doToast({type: "warning", content: `You can only select ${gain.totalNeeded} ${gain.name}.`});
									return;
								}
								selectedList.push(opt);
							}
							renderFiltered(filter);
							section.querySelector(".badge").textContent = `${selectedList.length}/${gain.totalNeeded}`;
						});
						list.append(item);
					});
				}

				if (list.children.length === 0) {
					list.append(e_({outer: `<div class="ve-muted ve-small p-2">No methods available.</div>`}));
				}
			};

			const renderFilteredDebounced = MiscUtil.debounce(() => renderFiltered(search.value), 100);
			search.addEventListener("input", renderFilteredDebounced);
			renderFiltered();

			methodsContainer.append(search, list);
		};

		renderMethods();

		// Render subclass-choice tradition picker (if applicable). Lives between
		// base picker and methods so the user picks subclass traditions and sees
		// the methods filtered by the combined pool.
		this._renderQuickBuildSubclassTraditionPicker(subclassTradContainer, subclassChoicePool, {
			subclass,
			existingOptFeatures,
			renderMethods,
			section,
			selectedList,
			gain,
		});

		section.append(tradContainer, subclassTradContainer, methodsContainer);
		step.append(section);
	}

	/**
	 * Render the subclass-choice tradition picker for QuickBuild (e.g. Champion
	 * lets the player pick 2 from {AM, GH, TI}). Mirror of the level-up version.
	 *
	 * @param {*} container - Empty container to render into (skipped if pool kind === "none")
	 * @param {*} pool - {kind, pickCount, codes} from getSubclassTraditionChoicePool
	 * @param {*} opts
	 */
	_renderQuickBuildSubclassTraditionPicker (container, pool, opts) {
		if (!pool || pool.kind === "none" || !pool.pickCount) return;
		if (!container) return;

		const {subclass, existingOptFeatures, renderMethods, section, selectedList, gain} = opts;
		const allTraditionCodes = CharacterSheetClassUtils.getAllTraditions().map(t => t.code);
		const poolCodes = pool.codes || allTraditionCodes;
		const knownExisting = CharacterSheetClassUtils.getKnownCombatTraditions(existingOptFeatures, this._state);
		const knownSet = new Set(knownExisting);
		// Also exclude what user already chose as base traditions
		const baseChosen = new Set(this._selections._combatTraditions || []);
		const availableCodes = poolCodes.filter(c => !knownSet.has(c) && !baseChosen.has(c));
		if (availableCodes.length === 0) return;

		const effectivePick = Math.min(pool.pickCount, availableCodes.length);
		const subclassLabel = pool.kind === "unrestricted"
			? `${effectivePick} tradition${effectivePick === 1 ? "" : "s"} of your choice`
			: `${effectivePick} from this list`;
		const subclassName = subclass?.name || "Subclass";

		const tradsInPool = list => list.filter(c => availableCodes.includes(c)).length;

		const section2 = e_({outer: `
			<div>
				<p class="ve-small ve-muted mb-1"><strong>${subclassName} tradition${effectivePick === 1 ? "" : "s"}:</strong> Choose ${subclassLabel}.</p>
				<div class="ve-small ve-muted mb-1">Selected: <span class="qb-sub-trad-count">0</span>/${effectivePick}</div>
				<div class="charsheet__quickbuild-picker-list qb-sub-trad-list"></div>
			</div>
		`});
		const list = section2.querySelector(".qb-sub-trad-list");
		const counter = section2.querySelector(".qb-sub-trad-count");

		const allTraditionEntities = CharacterSheetClassUtils.getAllTraditions();
		const tradByCode = new Map(allTraditionEntities.map(t => [t.code, t]));

		availableCodes.forEach(code => {
			const trad = tradByCode.get(code) || {code, name: CharacterSheetClassUtils.getTraditionName(code) || code};
			const desc = CharacterSheetClassUtils.getTraditionDescription(code);
			const isChecked = (this._selections._subclassChoiceTraditions || []).includes(code);

			let tradNameHtml;
			try {
				tradNameHtml = CharacterSheetPage.getHoverLink(
					UrlUtil.PG_VARIANTRULES,
					"Combat Traditions",
					Parser.SRC_TGTT || "TGTT",
					null,
					trad.name,
				);
			} catch (e) {
				tradNameHtml = `<strong>${trad.name}</strong>`;
			}

			const item = e_({outer: `
				<label class="charsheet__tradition-row d-block ve-small mb-1">
					<input type="checkbox" class="mr-2" ${isChecked ? "checked" : ""}>
					<strong class="tradition-name-slot"></strong>
					<span class="ve-muted ml-1">(${trad.code})</span>
					${desc ? `<div class="ve-muted" style="margin-left: 1.5rem; font-size: 0.85em;">${desc}</div>` : ""}
				</label>
			`});
			item.querySelector(".tradition-name-slot").innerHTML = tradNameHtml;

			item.querySelector("input").addEventListener("change", e => {
				const current = [...(this._selections._subclassChoiceTraditions || [])];
				if (e.target.checked) {
					if (tradsInPool(current) >= effectivePick) {
						e.target.checked = false;
						JqueryUtil.doToast({type: "warning", content: `You can only choose ${effectivePick} subclass tradition${effectivePick === 1 ? "" : "s"}.`});
						return;
					}
					if (!current.includes(code)) current.push(code);
				} else {
					const idx = current.indexOf(code);
					if (idx >= 0) current.splice(idx, 1);
					// Remove any selected methods that belonged to this tradition
					const remaining = selectedList.filter(s => {
						const tradCode = CharacterSheetClassUtils.getMethodTraditionCode(s);
						return tradCode !== code;
					});
					selectedList.length = 0;
					remaining.forEach(s => selectedList.push(s));
				}
				this._selections._subclassChoiceTraditions = current;
				counter.textContent = String(tradsInPool(current));
				renderMethods();
				if (section) {
					section.querySelector(".badge").textContent = `${selectedList.length}/${gain.totalNeeded}`;
				}
			});

			list.append(item);
		});

		counter.textContent = String(tradsInPool(this._selections._subclassChoiceTraditions || []));
		container.append(section2);
	}

	// ==========================================
	// Step 5b: Weapon Mastery
	// ==========================================

	/**
	 * Compute how many new weapon mastery slots the character gains during this Quick Build.
	 * Compares the mastery count at the starting level vs. the target level.
	 */
	_getWeaponMasteryGains (analysisArray) {
		// Find the highest target mastery count across all classes
		let targetTotal = 0;
		let className = null;
		let classData = null;

		for (const a of analysisArray) {
			if (a.weaponMasteryCount > targetTotal) {
				targetTotal = a.weaponMasteryCount;
				className = a.className;
				classData = a.classData;
			}
		}

		if (targetTotal === 0) return null;

		// Current mastery count = whatever the character already has set
		const currentMasteries = this._state.getWeaponMasteries() || [];
		const existingCount = currentMasteries.length;

		const newSlots = targetTotal - existingCount;
		if (newSlots <= 0) return null;

		return {
			className,
			classData,
			currentMasteries,
			existingCount,
			targetTotal,
			newSlots,
		};
	}

	/**
	 * Render the weapon mastery step: let the user fill up to the new total.
	 */
	_renderWeaponMasteryStep (content, masteryInfo) {
		const step = e_({outer: `<div class="charsheet__quickbuild-step"></div>`});
		step.append(e_({outer: `
			<div class="charsheet__quickbuild-step-header">
				<h4>Weapon Mastery</h4>
				<p class="ve-muted">Choose weapons to master. You can change these after a Long Rest.
					Your ${masteryInfo.className} now masters ${masteryInfo.targetTotal} weapon${masteryInfo.targetTotal !== 1 ? "s" : ""}
					(was ${masteryInfo.existingCount}).</p>
			</div>
		`}));

		if (!this._selections.weaponMasteries) {
			this._selections.weaponMasteries = [...masteryInfo.currentMasteries];
		}
		const selectedList = this._selections.weaponMasteries;

		const section = e_({outer: `
			<div class="charsheet__quickbuild-section mb-3">
				<h5>Weapon Masteries <span class="badge badge-primary">${selectedList.length}/${masteryInfo.targetTotal}</span></h5>
			</div>
		`});

		const allItems = this._page.getItems?.() || [];
		const weaponsWithMastery = allItems.filter(item => {
			if (!item._isBaseItem) return false;
			if (!item.weaponCategory && !["M", "R", "S"].includes(item.type)) return false;
			return item.mastery?.length > 0;
		});

		// XPHB Weapon Mastery choices are limited to weapons the character is proficient
		// with. Reuse the canonical `_isWeaponProficient` checker (the same one that grants
		// the attack proficiency bonus) so the pool stays consistent with the rest of the
		// sheet. Union it with a local token match against the character's stored weapon
		// proficiencies: 2014 named martial profs are stored as `{@item longsword|phb|...}`
		// tokens that the exact-match state checker under-includes, and hiding a weapon the
		// character genuinely IS proficient with would be the inverse of this bug. For a NEW
		// multiclass leg the class is not yet on `_state` at render time (it is added on
		// Finish), so also honour the proficiencies that leg is about to grant, derived
		// locally without mutating state. When the checker is unavailable (older/mock states)
		// fall back to the unfiltered pool so nothing breaks.
		const stateProfTokens = this._state?.getWeaponProficiencies?.() || [];
		const pendingProfTokens = this._getPendingWeaponProfTokens(masteryInfo);
		const extraProfTokens = [...stateProfTokens, ...pendingProfTokens];
		const canFilterByProficiency = typeof this._state?._isWeaponProficient === "function";
		const isProficientWeapon = (weapon) => !canFilterByProficiency
			|| this._state._isWeaponProficient(weapon)
			|| this._matchesWeaponProfTokens(weapon, extraProfTokens);
		const proficientWeapons = weaponsWithMastery.filter(isProficientWeapon);

		const getMasteryName = (entry) => {
			if (!entry) return "";
			if (typeof entry === "string") return entry.split("|")[0];
			if (typeof entry === "object" && entry.uid) return entry.uid.split("|")[0];
			return "";
		};

		// Drop any pre-seeded masteries for weapons the character is no longer proficient
		// with (e.g. a respec changed the class): they would otherwise stay selected,
		// consume a badge slot, and vanish from the filtered list, desyncing the count.
		// Prune in place so the `selectedList` reference (and the click handlers that
		// mutate it) stay bound to the same array the apply path later reads.
		const proficientKeys = new Set(proficientWeapons.map(w => `${w.name}|${w.source}`));
		if (Array.isArray(selectedList)) {
			const kept = selectedList.filter(
				sel => typeof sel !== "string" || proficientKeys.has(sel),
			);
			if (kept.length !== selectedList.length) {
				selectedList.length = 0;
				selectedList.push(...kept);
				const badge = section.querySelector(".badge");
				if (badge) badge.textContent = `${selectedList.length}/${masteryInfo.targetTotal}`;
			}
		}

		const simpleWeapons = proficientWeapons.filter(w =>
			w.weaponCategory === "simple" || w.type === "S",
		).sort((a, b) => a.name.localeCompare(b.name));

		const martialWeapons = proficientWeapons.filter(w =>
			w.weaponCategory === "martial" || w.type === "M",
		).sort((a, b) => a.name.localeCompare(b.name));

		const list = e_({outer: `<div style="max-height: 300px; overflow-y: auto; border: 1px solid var(--cs-border, #ddd); border-radius: 8px;"></div>`});

		const renderList = () => {
			list.innerHTML = "";

			const renderGroup = (weapons, groupName) => {
				if (!weapons.length) return;
				list.append(e_({outer: `<div class="ve-small px-2 pt-2 pb-1" style="font-weight: 600; border-bottom: 1px solid var(--cs-border, #ddd);">${groupName}</div>`}));
				weapons.forEach(weapon => {
					const weaponKey = `${weapon.name}|${weapon.source}`;
					const masteryProp = getMasteryName(weapon.mastery?.[0]);
					const isSelected = selectedList.includes(weaponKey);

					const item = e_({outer: `
						<div class="charsheet__quickbuild-option ve-small ${isSelected ? "selected" : ""}" style="padding: 6px 8px; cursor: pointer;">
							<div class="ve-flex-v-center">
								<input type="checkbox" ${isSelected ? "checked" : ""}>
								<strong class="ml-2">${weapon.name}</strong>
								${masteryProp ? `<span class="ve-muted ml-1">(${masteryProp})</span>` : ""}
							</div>
						</div>
					`});
					item.addEventListener("click", () => {
						if (isSelected) {
							const idx = selectedList.indexOf(weaponKey);
							if (idx >= 0) selectedList.splice(idx, 1);
						} else {
							if (selectedList.length >= masteryInfo.targetTotal) {
								JqueryUtil.doToast({type: "warning", content: `You can only master ${masteryInfo.targetTotal} weapons.`});
								return;
							}
							selectedList.push(weaponKey);
						}
						renderList();
						section.querySelector(".badge").textContent = `${selectedList.length}/${masteryInfo.targetTotal}`;
					});
					list.append(item);
				});
			};

			renderGroup(simpleWeapons, "Simple Weapons");
			renderGroup(martialWeapons, "Martial Weapons");
		};

		renderList();
		section.append(list);
		step.append(section);
		content.append(step);
	}

	/**
	 * Weapon-proficiency tokens a not-yet-applied class leg is about to grant.
	 * A brand-new multiclass leg is added to `_state` only on Finish
	 * (`_applyQuickBuildInner`), so at render time its proficiencies are not on
	 * `_state` yet. For such a leg, surface the weapons it will grant via the
	 * multiclassing table so the mastery pool matches the finished character.
	 * Returns `[]` for an already-applied class (state already knows its profs) or
	 * when the class defines no multiclass weapon grants (safe under-include).
	 * Never mutates state.
	 * @param {object} masteryInfo
	 * @returns {string[]}
	 */
	_getPendingWeaponProfTokens (masteryInfo) {
		if (!masteryInfo?.className) return [];
		const classes = this._state?.getClasses?.() || [];
		const alreadyApplied = classes.some(c => c.name === masteryInfo.className);
		if (alreadyApplied) return [];
		const weapons = masteryInfo.classData?.multiclassing?.proficienciesGained?.weapons;
		return Array.isArray(weapons) ? weapons : [];
	}

	/**
	 * Minimal fallback matcher for pending (not-yet-on-state) proficiency tokens.
	 * Handles the token shapes the multiclassing table actually uses: the category
	 * words "simple"/"martial" and specific weapon names (optionally wrapped in an
	 * `{@item name|source|display}` tag). Descriptor tokens are intentionally not
	 * resolved here — those are handled by the canonical `_isWeaponProficient` once
	 * the class is applied.
	 * @param {object} weapon - Raw base item (has `weaponCategory` + `name`).
	 * @param {string[]} tokens
	 * @returns {boolean}
	 */
	_matchesWeaponProfTokens (weapon, tokens) {
		if (!weapon || !tokens?.length) return false;
		const weaponName = (weapon.name || "").toLowerCase();
		const category = weapon.weaponCategory;
		return tokens.some(tokenRaw => {
			if (typeof tokenRaw !== "string") return false;
			// Strip an {@item name|source|display} wrapper down to the item name.
			const tagMatch = /\{@item\s+([^|}]+)/i.exec(tokenRaw);
			const token = (tagMatch ? tagMatch[1] : tokenRaw).trim().toLowerCase();
			if (token === "simple" || token === "martial") return category === token;
			return token === weaponName;
		});
	}

	_validateWeaponMasteryStep () {
		// Bug #4: choosing weapon masteries is OPTIONAL. Never block — the user may submit
		// with fewer than the available slots (or skip entirely) and fill the rest after a
		// Long Rest. Pre-seeded existing masteries remain selected; the apply path persists
		// whatever is currently selected.
		return true;
	}

	// ==========================================
	// Step 5: Feature Choices (Specialties, etc.)
	// ==========================================

	_renderFeatureOptionsStep (content, featureOptionLevels) {
		const step = e_({outer: `<div class="charsheet__quickbuild-step"></div>`});
		step.append(e_({outer: `
			<div class="charsheet__quickbuild-step-header">
				<h4>Feature Choices</h4>
				<p class="ve-muted">Select options for features that offer choices (fighting styles, specialties, etc.).</p>
			</div>
		`}));

		// Get existing features to mark "already known" options
		const existingFeatures = this._state.getFeatures() || [];
		const existingFeatureNames = new Set(existingFeatures.map(f => f.name?.toLowerCase()));

		// Collect all option groups and identify shared option pools.
		// Groups that reference the same base feature share a pool and should cross-deduplicate.
		const allSections = [];
		featureOptionLevels.forEach(analysis => {
			const {className, classLevel, featureOptions} = analysis;

			featureOptions.forEach(optGroup => {
				const levelKey = `${className}_${classLevel}_${optGroup.featureName}`;
				if (!this._selections.featureOptions[levelKey]) {
					this._selections.featureOptions[levelKey] = [];
				}
				// Pool key: groups that share the same base option list.
				// `referencedFrom` is set by _findFeatureOptions for "gain another X" refs.
				// Normalize: convert "FeatureName|ClassName|Source|Level" → "ClassName_FeatureName"
				// so that both the base feature and its "gain another" references share the same pool.
				let poolKey;
				if (optGroup.referencedFrom) {
					const refParts = optGroup.referencedFrom.split("|");
					poolKey = `${refParts[1] || className}_${refParts[0]}`;
				} else {
					poolKey = `${className}_${optGroup.featureName}`;
				}
				allSections.push({
					analysis,
					optGroup,
					levelKey,
					poolKey,
					section: null,
					list: null,
				});
			});
		});

		// Build a map of pool key → sections sharing that pool
		const poolMap = {};
		for (const sec of allSections) {
			if (!poolMap[sec.poolKey]) poolMap[sec.poolKey] = [];
			poolMap[sec.poolKey].push(sec);
		}

		// Get names already selected in OTHER sections of the same pool
		const getPoolSelectedNames = (poolKey, excludeLevelKey) => {
			const names = new Set();
			for (const sec of (poolMap[poolKey] || [])) {
				if (sec.levelKey === excludeLevelKey) continue;
				for (const s of (this._selections.featureOptions[sec.levelKey] || [])) {
					names.add(s.name);
				}
			}
			return names;
		};

		// Get which level selected a given option in this pool (returns {classLevel, className} or null)
		const getPoolSelectionLevel = (poolKey, optName, excludeLevelKey) => {
			for (const sec of (poolMap[poolKey] || [])) {
				if (sec.levelKey === excludeLevelKey) continue;
				const selections = this._selections.featureOptions[sec.levelKey] || [];
				if (selections.some(s => s.name === optName)) {
					return {classLevel: sec.analysis.classLevel, className: sec.analysis.className};
				}
			}
			return null;
		};

		// Check if a feature option is repeatable (can be taken multiple times)
		const isRepeatableOpt = (opt) => {
			if (opt.type !== "classFeature" || !opt.ref) return false;
			const parts = opt.ref.split("|");
			const classFeatures = this._page.getClassFeatures();
			const fullOpt = classFeatures.find(f =>
				f.name === parts[0]
				&& f.className === parts[1]
				&& (f.source === parts[2] || !parts[2]),
			);
			if (!fullOpt?.entries) return false;
			const text = JSON.stringify(fullOpt.entries).toLowerCase();
			return text.includes("multiple times") || text.includes("chosen again") || text.includes("retaken");
		};

		// Render a single section; callable multiple times for re-render on selection change
		const renderSection = (sec) => {
			const {optGroup, levelKey, poolKey} = sec;
			const selectedList = this._selections.featureOptions[levelKey];

			sec.list.innerHTML = "";

			const usedNames = getPoolSelectedNames(poolKey, levelKey);

			(optGroup.options || []).forEach(opt => {
				const isRepeatable = isRepeatableOpt(opt);

				const chosenElsewhere = !isRepeatable && usedNames.has(opt.name)
					? getPoolSelectionLevel(poolKey, opt.name, levelKey)
					: null;

				const isSelected = selectedList.some(s => s.name === opt.name);
				const isAlreadyKnown = existingFeatureNames.has(opt.name?.toLowerCase());

				// Build badges for known/chosen elsewhere/repeatable
				let statusBadge = "";
				if (chosenElsewhere) {
					statusBadge = `<span class="badge badge-warning ml-1" title="Chosen at ${chosenElsewhere.className} level ${chosenElsewhere.classLevel}">✓ Level ${chosenElsewhere.classLevel}</span>`;
				} else if (isAlreadyKnown) {
					statusBadge = `<span class="badge badge-success ml-1" title="Already selected">✓ Known</span>`;
				}
				const repeatableBadge = isRepeatable
					? `<span class="badge badge-info ml-1" title="Can be taken multiple times">↺ Repeatable</span>`
					: "";

				// Disable non-repeatable options that are known or chosen elsewhere
				const isDisabled = (isAlreadyKnown || chosenElsewhere) && !isRepeatable;
				const itemStyle = isDisabled ? "opacity: 0.5; cursor: not-allowed;" : "cursor: pointer;";

				const item = e_({outer: `
					<div class="charsheet__quickbuild-option ve-small ${isSelected ? "selected" : ""}" style="padding: 6px 8px; ${itemStyle}">
						<div class="ve-flex-v-center">
							<input type="${optGroup.count === 1 ? "radio" : "checkbox"}" name="qb-featopt-${levelKey}" ${isSelected ? "checked" : ""}${isDisabled ? " disabled" : ""}>
							<span class="qb-feat-opt-name ml-2"></span>
							${statusBadge}${repeatableBadge}
							${opt.source ? `<span class="ve-muted ml-1">(${Parser.sourceJsonToAbv(opt.source)})</span>` : ""}
						</div>
					</div>
				`});

				const featOptName = item.querySelector(".qb-feat-opt-name");
				if (opt.type === "classFeature" && opt.ref) {
					const parts = opt.ref.split("|");
					const featureSource = parts[2] || opt.source || "TGTT";
					const hash = UrlUtil.encodeArrayForHash(parts[0], parts[1], parts[2], parts[3], featureSource);
					try {
						const hoverAttrs = Renderer.hover.getHoverElementAttributes({page: UrlUtil.PG_CLASS_SUBCLASS_FEATURES, source: featureSource, hash});
						featOptName.innerHTML = `<a href="${UrlUtil.PG_CLASS_SUBCLASS_FEATURES}#${hash}" ${hoverAttrs} target="_blank" rel="noopener noreferrer">${opt.name}</a>`;
					} catch (e) {
						featOptName.innerHTML = `<strong>${opt.name}</strong>`;
					}
				} else if (opt.type === "optionalfeature" && opt.ref) {
					const refParts = opt.ref.split("|");
					try {
						const resolvedSource = this._page.resolveOptionalFeatureSource(refParts[0] || opt.name, [
							refParts[1],
							opt.source,
							Parser.SRC_XPHB,
							Parser.SRC_PHB,
						]);
						const page = CharacterSheetClassUtils.isCombatMethod(opt) ? UrlUtil.PG_COMBAT_METHODS : UrlUtil.PG_OPT_FEATURES;
						const link = CharacterSheetPage.getHoverLink(page, refParts[0], resolvedSource);
						if (typeof link === "string") featOptName.innerHTML = link;
						else featOptName.append(link);
					} catch (e) {
						featOptName.innerHTML = `<strong>${opt.name}</strong>`;
					}
				} else {
					featOptName.innerHTML = `<strong>${opt.name}</strong>`;
				}

				if (!isDisabled) {
					item.addEventListener("click", () => {
						if (isSelected) {
							const idx = selectedList.findIndex(s => s.name === opt.name);
							if (idx >= 0) selectedList.splice(idx, 1);
						} else {
							if (optGroup.count === 1) {
								selectedList.length = 0;
							}
							if (selectedList.length >= optGroup.count) return;
							selectedList.push(opt);
						}
						for (const poolSec of (poolMap[poolKey] || [])) {
							renderSection(poolSec);
							poolSec.section.querySelector(".badge-primary").textContent =
								`${(this._selections.featureOptions[poolSec.levelKey] || []).length}/${poolSec.optGroup.count}`;
						}
					});
				}
				sec.list.append(item);
			});
		};

		// Build DOM for each section
		for (const sec of allSections) {
			const {analysis, optGroup, levelKey} = sec;
			const selectedList = this._selections.featureOptions[levelKey];

			const sectionEl = e_({outer: `
				<div class="charsheet__quickbuild-section mb-3">
					<h5>${analysis.className} Level ${analysis.classLevel} — ${optGroup.featureName}
						<span class="badge badge-primary">${selectedList.length}/${optGroup.count}</span>
					</h5>
				</div>
			`});
			const listEl = e_({outer: `<div></div>`});

			sec.section = sectionEl;
			sec.list = listEl;

			renderSection(sec);

			sectionEl.append(listEl);
			step.append(sectionEl);
		}

		content.append(step);
	}

	_validateFeatureOptionsStep (featureOptionLevels) {
		for (const analysis of featureOptionLevels) {
			for (const optGroup of analysis.featureOptions) {
				const levelKey = `${analysis.className}_${analysis.classLevel}_${optGroup.featureName}`;
				const selected = this._selections.featureOptions[levelKey] || [];
				if (selected.length < optGroup.count) {
					JqueryUtil.doToast({type: "warning", content: `Please select ${optGroup.count} option${optGroup.count > 1 ? "s" : ""} for ${optGroup.featureName}.`});
					return false;
				}
			}
		}
		return true;
	}

	// ==========================================
	// Step 6: Expertise & Languages
	// ==========================================

	_renderExpertiseStep (content, {expertiseLevels, languageLevels, scholarLevel}) {
		const step = e_({outer: `<div class="charsheet__quickbuild-step"></div>`});
		step.append(e_({outer: `
			<div class="charsheet__quickbuild-step-header">
				<h4>Expertise, Languages & Scholar</h4>
				<p class="ve-muted">Configure skill expertise, language proficiencies, and scholar choices.</p>
			</div>
		`}));

		if (scholarLevel) {
			const section = e_({outer: `
				<div class="charsheet__quickbuild-section mb-3">
					<h5>Scholar Expertise (Wizard Level 2)</h5>
					<p class="ve-small ve-muted">Choose a skill to gain expertise in.</p>
				</div>
			`});

			const scholarSkills = ["arcana", "history", "investigation", "nature", "religion"];
			const listEl = e_({outer: `<div></div>`});
			scholarSkills.forEach(skill => {
				const isSelected = this._selections.scholarSkill === skill;
				const item = e_({outer: `
					<div class="charsheet__quickbuild-option ve-small ${isSelected ? "selected" : ""}" style="padding: 4px 8px; cursor: pointer;">
						<input type="radio" name="qb-scholar" ${isSelected ? "checked" : ""}>
						<strong class="ml-2">${(/** @type {*} */ (skill)).toTitleCase()}</strong>
					</div>
				`});
				item.addEventListener("click", () => {
					listEl.querySelectorAll(".charsheet__quickbuild-option").forEach(el => {
						el.classList.remove("selected");
						el.querySelector("input").checked = false;
					});
					item.classList.add("selected");
					item.querySelector("input").checked = true;
					this._selections.scholarSkill = skill;
				});
				listEl.append(item);
			});
			section.append(listEl);
			step.append(section);
		}

		if (expertiseLevels.length > 0) {
			expertiseLevels.forEach(analysis => {
				analysis.expertiseGrants.forEach(grant => {
					const levelKey = `${analysis.className}_${analysis.classLevel}_${grant.featureName}`;
					if (!this._selections.expertise[levelKey]) {
						this._selections.expertise[levelKey] = [];
					}

					if (grant.fixedSkills?.length > 0) {
						this._selections.expertise[levelKey] = [...grant.fixedSkills];

						const section = e_({outer: `
							<div class="charsheet__quickbuild-section mb-3">
								<h5>${analysis.className} Level ${analysis.classLevel} — ${grant.featureName} Expertise
									<span class="badge badge-success">Auto</span>
								</h5>
								<p class="ve-small ve-muted">This feature grants expertise in specific skills:</p>
								<div class="ve-small" style="padding: 4px 8px;">
									${grant.fixedSkills.map(s => `<span class="badge badge-info mr-1">${s.toTitleCase()}</span>`).join("")}
								</div>
							</div>
						`});
						step.append(section);
						return;
					}

					const section = e_({outer: `
						<div class="charsheet__quickbuild-section mb-3">
							<h5>${analysis.className} Level ${analysis.classLevel} — ${grant.featureName} Expertise
								<span class="badge badge-primary">${this._selections.expertise[levelKey].length}/${grant.count || 2}</span>
							</h5>
						</div>
					`});

					const skillProfs = this._state._data?.skillProficiencies || {};
					const proficientSkills = Object.keys(skillProfs).filter(s => skillProfs[s] >= 1);

					const listEl = e_({outer: `<div></div>`});
					proficientSkills.forEach(skill => {
						const isSelected = this._selections.expertise[levelKey].includes(skill);
						const item = e_({outer: `
							<div class="charsheet__quickbuild-option ve-small ${isSelected ? "selected" : ""}" style="padding: 4px 8px; cursor: pointer;">
								<input type="checkbox" ${isSelected ? "checked" : ""}>
								<strong class="ml-2">${(/** @type {*} */ (skill)).toTitleCase()}</strong>
							</div>
						`});
						item.addEventListener("click", () => {
							const list = this._selections.expertise[levelKey];
							const maxCount = grant.count || 2;
							if (isSelected) {
								const idx = list.indexOf(skill);
								if (idx >= 0) list.splice(idx, 1);
							} else {
								if (list.length >= maxCount) return;
								list.push(skill);
							}
							section.querySelector(".badge").textContent = `${list.length}/${maxCount}`;
							item.classList.toggle("selected");
							item.querySelector("input").checked = !isSelected;
						});
						listEl.append(item);
					});
					section.append(listEl);
					step.append(section);
				});
			});
		}

		if (languageLevels.length > 0) {
			languageLevels.forEach(analysis => {
				analysis.languageGrants.forEach(grant => {
					const levelKey = `${analysis.className}_${analysis.classLevel}_${grant.featureName}`;
					if (!this._selections.languages[levelKey]) {
						this._selections.languages[levelKey] = [];
					}

					const section = e_({outer: `
						<div class="charsheet__quickbuild-section mb-3">
							<h5>${analysis.className} Level ${analysis.classLevel} — ${grant.featureName} Languages
								<span class="badge badge-primary">${this._selections.languages[levelKey].length}/${grant.count}</span>
							</h5>
						</div>
					`});

					const allLanguages = this._page.getLanguagesList() || [];
					const knownLanguages = this._state.getLanguages().map(l => l.toLowerCase());

					const listEl = e_({outer: `<div style="max-height: 200px; overflow-y: auto;"></div>`});
					allLanguages
						.filter(l => !knownLanguages.includes(l.name?.toLowerCase()))
						.sort((a, b) => a.name.localeCompare(b.name))
						.forEach(lang => {
							const isSelected = this._selections.languages[levelKey].includes(lang.name);
							const item = e_({outer: `
								<div class="charsheet__quickbuild-option ve-small ${isSelected ? "selected" : ""}" style="padding: 4px 8px; cursor: pointer;">
									<input type="checkbox" ${isSelected ? "checked" : ""}>
									<strong class="ml-2">${lang.name}</strong>
								</div>
							`});
							item.addEventListener("click", () => {
								const list = this._selections.languages[levelKey];
								if (isSelected) {
									const idx = list.indexOf(lang.name);
									if (idx >= 0) list.splice(idx, 1);
								} else {
									if (list.length >= grant.count) return;
									list.push(lang.name);
								}
								section.querySelector(".badge").textContent = `${list.length}/${grant.count}`;
								item.classList.toggle("selected");
								item.querySelector("input").checked = !isSelected;
							});
							listEl.append(item);
						});
					section.append(listEl);
					step.append(section);
				});
			});
		}

		content.append(step);
	}

	_validateExpertiseStep ({expertiseLevels, languageLevels, scholarLevel}) {
		if (scholarLevel && !this._selections.scholarSkill) {
			JqueryUtil.doToast({type: "warning", content: "Please select a Scholar expertise skill."});
			return false;
		}

		for (const analysis of expertiseLevels) {
			for (const grant of analysis.expertiseGrants) {
				// Skip validation for fixed expertise (auto-populated)
				if (grant.fixedSkills?.length > 0) continue;

				const levelKey = `${analysis.className}_${analysis.classLevel}_${grant.featureName}`;
				const selected = this._selections.expertise[levelKey] || [];
				const needed = grant.count || 2;
				if (selected.length < needed) {
					JqueryUtil.doToast({type: "warning", content: `Please select ${needed} expertise skill${needed > 1 ? "s" : ""} for ${grant.featureName}.`});
					return false;
				}
			}
		}

		for (const analysis of languageLevels) {
			for (const grant of analysis.languageGrants) {
				const levelKey = `${analysis.className}_${analysis.classLevel}_${grant.featureName}`;
				const selected = this._selections.languages[levelKey] || [];
				if (selected.length < grant.count) {
					JqueryUtil.doToast({type: "warning", content: `Please select ${grant.count} language${grant.count > 1 ? "s" : ""} for ${grant.featureName}.`});
					return false;
				}
			}
		}

		return true;
	}

	// ==========================================
	// Step 7: Spells
	// ==========================================

	_renderSpellsStep (content, {hasSpellcasting, spellbookLevels, knownCasterInfo, preparedCasterInfo}) {
		const step = e_({outer: `<div class="charsheet__quickbuild-step"></div>`});
		step.append(e_({outer: `
			<div class="charsheet__quickbuild-step-header">
				<h4>Spell Selection</h4>
				<p class="ve-muted">Select spells gained across all levels. Spells are organized by level.</p>
			</div>
		`}));

		const crossesSpellMastery = this._levelAnalysis.some(a => a.className === "Wizard" && a.classLevel === 18);
		const crossesSignatureSpells = this._levelAnalysis.some(a => a.className === "Wizard" && a.classLevel === 20);
		const capstoneHost = e_({tag: "div", clazz: "charsheet__wizard-capstone-pickers"});
		const renderCapstonePickers = () => {
			capstoneHost.innerHTML = "";
			const wizardAlloc = this._classAllocations.find(a => a.className === "Wizard");
			const isXphb = wizardAlloc?.classSource === "XPHB";
			const spellbook = [
				...(this._state.getWizardSpellbook?.() || []),
				...(this._selections.spellbookSpells || []),
			].filter((spell, ix, arr) => arr.findIndex(it => `${it.name}|${it.source}` === `${spell.name}|${spell.source}`) === ix);
			if (crossesSpellMastery) {
				const eligible = spellbook.filter(spell => [1, 2].includes(spell.level) && (!isXphb || CharacterSheetClassUtils.spellHasActionCastingTime(spell)));
				capstoneHost.append(CharacterSheetSpellPicker.renderFixedSpellPicker({
					title: "Spell Mastery",
					description: `${isXphb ? "Choose action-casting-time" : "Choose"} level 1 and level 2 spells from the selected Wizard spellbook.`,
					slots: [{level: 1, label: "Level 1 Mastery"}, {level: 2, label: "Level 2 Mastery"}],
					spells: eligible,
					preSelectedSpells: this._selections.spellMasterySpells,
					onSelect: spells => { this._selections.spellMasterySpells = spells; },
				}));
			}
			if (crossesSignatureSpells) {
				capstoneHost.append(CharacterSheetSpellPicker.renderFixedSpellPicker({
					title: "Signature Spells",
					description: "Choose two different level 3 spells from the selected Wizard spellbook.",
					slots: [{level: 3, label: "First Signature Spell"}, {level: 3, label: "Second Signature Spell"}],
					spells: spellbook.filter(spell => spell.level === 3),
					preSelectedSpells: this._selections.signatureSpells,
					onSelect: spells => { this._selections.signatureSpells = spells; },
				}));
			}
		};

		if (spellbookLevels.length > 0) {
			const totalSpellbookSpells = spellbookLevels.length * 2;
			const maxSpellLevel = CharacterSheetClassUtils.getMaxSpellLevelForClass("Wizard", this._targetLevel);

			const existingSpellbook = this._state.getWizardSpellbook?.() || [];
			const knownSpellIds = new Set(existingSpellbook.map(s => `${s.name}|${s.source}`));

			const sourceFiltered = this._page.getFilteredSpellData();

			// Resolve the stored shallow subclass (if any) to the canonical full
			// subclass for the Wizard so spell pickers can read `additionalSpells`
			// (Chronurgy / Scribes / Bladesinger expanded spell blocks).
			const wizardClass = this._state.getClasses()?.[0];
			const resolvedWizardSubclass = this._resolveSubclassFull(
				wizardClass?.subclass,
				wizardClass?.name || "Wizard",
				wizardClass?.source,
			);

			const section = CharacterSheetSpellPicker.renderWizardSpellbookPicker({
				spellCount: totalSpellbookSpells,
				maxSpellLevel,
				allSpells: sourceFiltered,
				knownSpellIds,
				className: "Wizard",
				subclass: resolvedWizardSubclass,
				subclassChoice: wizardClass?.subclassChoice,
				additionalClassNames: CharacterSheetClassUtils.getAdditionalSpellListClasses({
					className: "Wizard",
					subclass: resolvedWizardSubclass,
					subclassChoice: wizardClass?.subclassChoice,
				}),
				onSelect: (spells) => {
					this._selections.spellbookSpells = spells;
					renderCapstonePickers();
				},
				getHoverLink: (page, name, source) => CharacterSheetPage.getHoverLink(page, name, source),
				getSpellHoverLink: this._page.buildSpellHoverLinkFn(),
				preSelectedSpells: this._selections.spellbookSpells,
			});

			step.append(section);
		}
		if (crossesSpellMastery || crossesSignatureSpells) {
			renderCapstonePickers();
			step.append(capstoneHost);
		}

		if (knownCasterInfo) {
			this._renderKnownSpellPicker(step, knownCasterInfo);
		}

		if (preparedCasterInfo) {
			this._renderPreparedSpellPicker(step, preparedCasterInfo);
		}

		if (!knownCasterInfo && !preparedCasterInfo && hasSpellcasting && spellbookLevels.length === 0) {
			step.append(e_({outer: `
				<div class="charsheet__quickbuild-section mb-3">
					<p class="ve-muted">Spell preparation and known spell management can be done from the Spells tab after building your character. Your spell slots will be automatically calculated based on your class levels.</p>
				</div>
			`}));
		}

		content.append(step);
	}

	/**
	 * Render a known-spell picker section for the Quick Build spells step.
	 * Uses the shared CharacterSheetSpellPicker component.
	 */
	_renderKnownSpellPicker (step, knownCasterInfo) {
		const {levels, levelBreakdown} = knownCasterInfo;
		if (!levels?.length) throw new Error("Quick Build known-spell levels are missing.");

		if (levelBreakdown && levelBreakdown.length > 1) {
			const breakdown = this._renderLevelBreakdownPanel(levelBreakdown);
			step.append(breakdown);
		}

		const sourceFiltered = this._page.getFilteredSpellData();
		const selectorLabel = e_({tag: "label", clazz: "ve-bold", txt: "Spells gained at class level"});
		const selector = e_({tag: "select", clazz: "ve-form-control charsheet__qb-known-level-select"});
		selector.id = "quickbuild-known-spell-level";
		selectorLabel.setAttribute("for", selector.id);
		const optionsByLevel = new Map();
		for (const level of levels) {
			const option = e_({tag: "option", txt: `${level.className} ${level.classLevel} (${level.classSource}) · Character ${level.characterLevel}`});
			option.value = String(level.characterLevel);
			selector.append(option);
			optionsByLevel.set(level.characterLevel, option);
		}
		const progress = e_({tag: "div", clazz: "charsheet__qb-known-level-progress"});
		progress.setAttribute("aria-live", "polite");
		const pickerHost = e_({tag: "div"});
		const updateProgress = () => {
			progress.innerHTML = "";
			for (const level of levels) {
				const picked = this._selections.knownSpellsByLevel[level.characterLevel];
				const counts = [];
				if (level.knownSpellsGainAtLevel) counts.push(`${picked?.spells?.length || 0}/${level.knownSpellsGainAtLevel} spells`);
				if (level.knownCantripsGainAtLevel) counts.push(`${picked?.cantrips?.length || 0}/${level.knownCantripsGainAtLevel} cantrips`);
				optionsByLevel.get(level.characterLevel).dataset.remaining = String(
					level.knownSpellsGainAtLevel + level.knownCantripsGainAtLevel
						- (picked?.spells?.length || 0) - (picked?.cantrips?.length || 0),
				);
				const item = e_({tag: "span", clazz: "charsheet__qb-known-level-count", txt: `${level.className} ${level.classLevel}: ${counts.join(", ")}`});
				item.dataset.characterLevel = String(level.characterLevel);
				progress.append(item);
			}
		};
		const renderLevel = () => {
			const level = levels.find(it => it.characterLevel === Number(this._activeKnownSpellCharacterLevel)) || levels[0];
			this._activeKnownSpellCharacterLevel = level.characterLevel;
			selector.value = String(level.characterLevel);
			pickerHost.innerHTML = "";
			const {className, classSource, classLevel, characterLevel} = level;
			const {subclass, subclassChoice, additionalClassNames, additionalLeveledClassNames} = this._getKnownSpellEligibility(level);
			const otherLevelSpells = levels
				.filter(it => it.characterLevel !== characterLevel)
				.flatMap(it => {
					const picked = this._selections.knownSpellsByLevel[it.characterLevel];
					return [...(picked?.spells || []), ...(picked?.cantrips || [])];
				});
			const knownSpellIds = new Set([
				...(this._state.getSpells?.() || []),
				...(this._state.getCantripsKnown?.() || []),
				...otherLevelSpells,
			].map(spell => `${spell.name}|${spell.source}`));
			const selected = this._selections.knownSpellsByLevel[characterLevel];
			const section = CharacterSheetSpellPicker.renderKnownSpellPicker({
				className,
				classSource,
				spellCount: level.knownSpellsGainAtLevel,
				cantripCount: level.knownCantripsGainAtLevel,
				maxSpellLevel: level.knownMaxSpellLevel,
				allSpells: sourceFiltered,
				knownSpellIds,
				subclass,
				subclassChoice,
				additionalClassNames,
				additionalLeveledClassNames,
				onSelect: (spells, cantrips) => {
					this._selections.knownSpellsByLevel[characterLevel] = {className, classSource, classLevel, spells, cantrips};
					this._syncKnownSpellSelections();
					updateProgress();
				},
				getHoverLink: (page, name, source) => CharacterSheetPage.getHoverLink(page, name, source),
				getSpellHoverLink: this._page.buildSpellHoverLinkFn(),
				preSelectedSpells: selected?.spells || [],
				preSelectedCantrips: selected?.cantrips || [],
			});
			pickerHost.append(section);
			updateProgress();
		};
		selector.addEventListener("change", () => {
			this._activeKnownSpellCharacterLevel = Number(selector.value);
			renderLevel();
		});
		step.append(selectorLabel, selector, progress, pickerHost);
		renderLevel();
	}

	_getKnownSpellSubclass (level) {
		const {className, classSource, classLevel, classData} = level;
		if (classLevel < CharacterSheetClassUtils.getSubclassLevel(classData)) return {subclass: null, subclassChoice: null};
		const key = `${className}_${classSource}`;
		const raw = this._selections.subclasses[key] || this._getSubclassForClass(className, classSource, classLevel);
		return {
			subclass: this._resolveSubclassFull(raw, className, classSource),
			subclassChoice: this._selections.subclassChoices[key]
				|| this._state.getClasses()?.find(cls => cls.name === className && cls.source === classSource)?.subclassChoice
				|| null,
		};
	}

	_getKnownSpellEligibility (level) {
		const {subclass, subclassChoice} = this._getKnownSpellSubclass(level);
		return {
			subclass,
			subclassChoice,
			additionalClassNames: CharacterSheetClassUtils.getAdditionalSpellListClasses({
				className: level.className, subclass, subclassChoice,
			}),
			additionalLeveledClassNames: CharacterSheetClassUtils.getProgressionAdditionalSpellListClassNames({
				className: level.className, classSource: level.classSource, classLevel: level.classLevel, subclass, subclassChoice,
			}),
		};
	}

	_isKnownSpellLegalAtLevel (spell, level, isCantrip, eligibility) {
		if (!spell || (isCantrip ? spell.level !== 0 : spell.level < 1 || spell.level > level.knownMaxSpellLevel)) return false;
		return CharacterSheetClassUtils.spellIsAvailableForClass(spell, {
			className: level.className,
			subclass: eligibility.subclass,
			subclassChoice: eligibility.subclassChoice,
			additionalClassNames: isCantrip ? eligibility.additionalClassNames : eligibility.additionalLeveledClassNames,
		});
	}

	_syncKnownSpellSelections () {
		const ordered = (this._levelAnalysis || []).filter(level => level.isKnownCaster);
		this._selections.knownSpells = ordered.flatMap(level => this._selections.knownSpellsByLevel[level.characterLevel]?.spells || []);
		this._selections.knownCantrips = ordered.flatMap(level => this._selections.knownSpellsByLevel[level.characterLevel]?.cantrips || []);
	}

	_getKnownSpellSelectionIssue (levels, allSpells) {
		const allowed = new Map(allSpells.map(spell => [`${spell.name}|${spell.source}`.toLowerCase(), spell]));
		const used = new Set([...(this._state.getSpells?.() || []), ...(this._state.getCantripsKnown?.() || [])]
			.map(spell => `${spell.name}|${spell.source}`.toLowerCase()));
		for (const level of levels) {
			const selected = this._selections.knownSpellsByLevel[level.characterLevel];
			if (!selected) continue;
			if (selected.className !== level.className || selected.classSource !== level.classSource || selected.classLevel !== level.classLevel) {
				return `${level.className} ${level.classLevel} spell choices belong to a different class level.`;
			}
			const eligibility = this._getKnownSpellEligibility(level);
			for (const [spells, count, isCantrip] of [
				[selected.spells || [], level.knownSpellsGainAtLevel, false],
				[selected.cantrips || [], level.knownCantripsGainAtLevel, true],
			]) {
				if (spells.length > count) return `Too many spells selected at ${level.className} ${level.classLevel}.`;
				for (const selectedSpell of spells) {
					const id = `${selectedSpell.name}|${selectedSpell.source}`.toLowerCase();
					const spell = allowed.get(id);
					if (used.has(id) || !this._isKnownSpellLegalAtLevel(spell, level, isCantrip, eligibility)) {
						return `${selectedSpell.name} (${selectedSpell.source}) is not available at ${level.className} ${level.classLevel}.`;
					}
					used.add(id);
				}
			}
		}
		return null;
	}

	_pruneKnownSpellSelections (levels) {
		const selected = this._selections.knownSpellsByLevel;
		if (!Object.keys(selected).length) return;
		const validLevels = new Set(levels.map(level => String(level.characterLevel)));
		let removed = 0;
		for (const key of Object.keys(selected)) {
			if (validLevels.has(key)) continue;
			removed += (selected[key].spells?.length || 0) + (selected[key].cantrips?.length || 0);
			delete selected[key];
		}
		const allowed = new Map(this._page.getFilteredSpellData()
			.map(spell => [`${spell.name}|${spell.source}`.toLowerCase(), spell]));
		const used = new Set([...(this._state.getSpells?.() || []), ...(this._state.getCantripsKnown?.() || [])]
			.map(spell => `${spell.name}|${spell.source}`.toLowerCase()));
		for (const level of levels) {
			const old = selected[level.characterLevel];
			if (!old) continue;
			const sameOwner = old.className === level.className && old.classSource === level.classSource && old.classLevel === level.classLevel;
			if (!sameOwner) {
				removed += (old.spells?.length || 0) + (old.cantrips?.length || 0);
				delete selected[level.characterLevel];
				continue;
			}
			const eligibility = this._getKnownSpellEligibility(level);
			for (const [field, count, isCantrip] of [
				["spells", level.knownSpellsGainAtLevel, false],
				["cantrips", level.knownCantripsGainAtLevel, true],
			]) {
				const candidates = old[field] || [];
				let kept = 0;
				old[field] = candidates.filter(spell => {
					const id = `${spell.name}|${spell.source}`.toLowerCase();
					const legal = kept < count && !used.has(id)
						&& this._isKnownSpellLegalAtLevel(allowed.get(id), level, isCantrip, eligibility);
					if (legal) { kept++; used.add(id); }
					return legal;
				});
				removed += candidates.length - old[field].length;
			}
		}
		this._syncKnownSpellSelections();
		if (removed) JqueryUtil.doToast({type: "warning", content: `${removed} Quick Build spell choice${removed === 1 ? "" : "s"} no longer fit the selected levels or spell lists and were removed. Please review your spell picks.`});
	}

	/**
	 * Render a collapsible panel showing per-level spell gain breakdown.
	 * Helps users understand where their spell budget comes from in multi-level builds.
	 */
	_renderLevelBreakdownPanel (levelBreakdown) {
		const totalSpells = levelBreakdown.reduce((sum, l) => sum + l.spellsGain, 0);
		const totalCantrips = levelBreakdown.reduce((sum, l) => sum + l.cantripsGain, 0);

		const parts = [];
		if (totalSpells > 0) parts.push(`${totalSpells} spell${totalSpells !== 1 ? "s" : ""}`);
		if (totalCantrips > 0) parts.push(`${totalCantrips} cantrip${totalCantrips !== 1 ? "s" : ""}`);

		const panel = e_({outer: `
			<div class="charsheet__qb-level-breakdown mb-3">
				<div class="charsheet__qb-level-breakdown-header">
					<span class="charsheet__qb-level-breakdown-toggle">
						<span class="charsheet__qb-level-breakdown-chevron">▶</span>
						<span class="charsheet__qb-level-breakdown-title">Level-by-Level Breakdown</span>
					</span>
					<span class="charsheet__qb-level-breakdown-summary">${parts.join(" + ")} total</span>
				</div>
				<div class="charsheet__qb-level-breakdown-body" style="display: none;"></div>
			</div>
		`});

		const toggle = panel.querySelector(".charsheet__qb-level-breakdown-toggle");
		const body = panel.querySelector(".charsheet__qb-level-breakdown-body");
		const chevron = panel.querySelector(".charsheet__qb-level-breakdown-chevron");

		toggle.addEventListener("click", () => {
			const isExpanded = body.style.display !== "none";
			body.style.display = isExpanded ? "none" : "";
			chevron.classList.toggle("charsheet__qb-level-breakdown-chevron--expanded", !isExpanded);
		});

		levelBreakdown.forEach(({level, className, spellsGain, cantripsGain}) => {
			const gains = [];
			if (spellsGain > 0) gains.push(`+${spellsGain} spell${spellsGain !== 1 ? "s" : ""}`);
			if (cantripsGain > 0) gains.push(`+${cantripsGain} cantrip${cantripsGain !== 1 ? "s" : ""}`);

			if (gains.length > 0) {
				body.append(e_({outer: `
					<div class="charsheet__qb-level-breakdown-item">
						<span class="charsheet__qb-level-breakdown-level">${className} Level ${level}</span>
						<span class="charsheet__qb-level-breakdown-gains">${gains.join(", ")}</span>
					</div>
				`}));
			}
		});

		return panel;
	}

	/**
	 * Render a prepared-spell picker section for the Quick Build spells step.
	 * Uses the shared CharacterSheetSpellPicker component (same UI as known-spell picker).
	 */
	_renderPreparedSpellPicker (step, preparedCasterInfo) {
		const {className, classSource, totalSpells, totalCantrips, maxSpellLevel} = preparedCasterInfo;

		// Druid "Magician" (Primal Order) grants one extra cantrip from the Druid list. The
		// Magician/Warden choice is made in the earlier Feature Options step, so it's available
		// here via the recorded selections; mirror the Builder so the bonus pick is offered.
		const magicianBonus = className === "Druid" ? this._getMagicianBonusCantrips() : 0;
		const cantripCount = (totalCantrips || 0) + magicianBonus;

		const knownSpells = this._state.getSpells?.() || [];
		const knownCantrips = this._state.getCantripsKnown?.() || [];
		const preparedSpells = this._state.getPreparedSpells?.() || [];
		const knownSpellIds = new Set([...knownSpells, ...knownCantrips, ...preparedSpells].map(s => `${s.name}|${s.source}`));

		const sourceFiltered = this._page.getFilteredSpellData();

		const subclassKey = `${className}_${classSource}`;
		const rawResolvedSubclass = this._selections.subclasses[subclassKey] || preparedCasterInfo.subclass;
		const resolvedSubclass = this._resolveSubclassFull(rawResolvedSubclass, className, classSource);
		const resolvedSubclassChoice = this._selections.subclassChoices[subclassKey] || preparedCasterInfo.subclassChoice;
		const additionalClassNames = CharacterSheetClassUtils.getAdditionalSpellListClasses({
			className,
			subclass: resolvedSubclass,
			subclassChoice: resolvedSubclassChoice,
		});

		const section = CharacterSheetSpellPicker.renderKnownSpellPicker({
			className,
			classSource,
			spellCount: totalSpells,
			cantripCount,
			maxSpellLevel,
			allSpells: sourceFiltered,
			knownSpellIds,
			subclass: resolvedSubclass,
			subclassChoice: resolvedSubclassChoice,
			additionalClassNames,
			onSelect: (spells, cantrips) => {
				this._selections.preparedSpells = spells;
				this._selections.preparedCantrips = cantrips;
			},
			getHoverLink: (page, name, source) => CharacterSheetPage.getHoverLink(page, name, source),
			getSpellHoverLink: this._page.buildSpellHoverLinkFn(),
			preSelectedSpells: this._selections.preparedSpells || [],
			preSelectedCantrips: this._selections.preparedCantrips || [],
		});

		step.append(section);
	}

	/**
	 * Count bonus cantrips granted by chosen feature options recorded across the build (currently
	 * only the Druid "Magician" Primal Order, +1). Reads the flat list of selected feature-option
	 * objects so the spells step can offer the extra cantrip pick deterministically (the Feature
	 * Options step precedes the Spells step, so the selection is always available here).
	 * @returns {number}
	 */
	_getMagicianBonusCantrips () {
		const allSelected = Object.values(this._selections.featureOptions || {}).flat();
		return CharacterSheetClassUtils.getMagicianBonusCantripCount(allSelected);
	}

	_validateSpellsStep ({hasSpellcasting, spellbookLevels, knownCasterInfo, preparedCasterInfo}) {
		// Spell selection in Quick Build is intentionally optional: whatever the
		// player picked is applied, and any remaining unspent spell/cantrip slots
		// can be filled later from the Spells tab. We do not gate or warn on
		// under-filled spell pools — the section already shows accurate counts.
		const crossesSpellMastery = this._levelAnalysis.some(a => a.className === "Wizard" && a.classLevel === 18);
		if (crossesSpellMastery && (this._selections.spellMasterySpells.length !== 2 || new Set(this._selections.spellMasterySpells.map(s => s.level)).size !== 2)) {
			JqueryUtil.doToast({type: "warning", content: "Choose one level 1 and one level 2 spell for Spell Mastery."});
			return false;
		}
		const crossesSignatureSpells = this._levelAnalysis.some(a => a.className === "Wizard" && a.classLevel === 20);
		if (crossesSignatureSpells && (this._selections.signatureSpells.length !== 2 || new Set(this._selections.signatureSpells.map(s => `${s.name}|${s.source}`)).size !== 2)) {
			JqueryUtil.doToast({type: "warning", content: "Choose two different level 3 Signature Spells."});
			return false;
		}
		const knownLevels = knownCasterInfo?.levels || [];
		const knownIssue = knownLevels.length
			? this._getKnownSpellSelectionIssue(knownLevels, this._page.getFilteredSpellData())
			: null;
		if (knownIssue) {
			JqueryUtil.doToast({type: "warning", content: knownIssue});
			return false;
		}
		return true;
	}

	// ==========================================
	// Step 8: HP & Hit Dice
	// ==========================================

	_renderHpStep (content) {
		const step = e_({outer: `<div class="charsheet__quickbuild-step"></div>`});

		const conMod = this._state.getAbilityMod("con");
		const levelsToGain = this._targetLevel - this._fromLevel;

		step.append(e_({outer: `
			<div class="charsheet__quickbuild-step-header">
				<h4>Hit Points</h4>
				<p class="ve-muted">${levelsToGain} level${levelsToGain > 1 ? "s" : ""} to gain. Choose how to determine HP for each level.</p>
			</div>
		`}));

		const methodSection = e_({outer: `
			<div class="charsheet__quickbuild-section mb-3">
				<h5>HP Method</h5>
			</div>
		`});

		const avgRadio = e_({outer: `<label class="ve-flex-v-center gap-2 mb-1">
			<input type="radio" name="qb-hp-method" value="average" ${this._selections.hpMethod === "average" ? "checked" : ""}>
			<strong>Average HP (Recommended)</strong>
			<span class="ve-muted ve-small">— Uses the standard average value per level</span>
		</label>`});
		const rollRadio = e_({outer: `<label class="ve-flex-v-center gap-2 mb-1">
			<input type="radio" name="qb-hp-method" value="roll" ${this._selections.hpMethod === "roll" ? "checked" : ""}>
			<strong>Roll HP</strong>
			<span class="ve-muted ve-small">— Roll hit dice for each level</span>
		</label>`});

		avgRadio.querySelector("input").addEventListener("change", () => {
			this._selections.hpMethod = "average";
			// Switching out of roll mode invalidates the "manually touched" tracking;
			// users coming back in expect a fresh slate.
			this._hpRollsManual = new Set();
			renderHpDetails();
		});
		rollRadio.querySelector("input").addEventListener("change", () => {
			this._selections.hpMethod = "roll";
			this._hpRollsManual = new Set();
			renderHpDetails();
		});

		methodSection.append(avgRadio, rollRadio);
		step.append(methodSection);

		const details = e_({outer: `<div id="quickbuild-hp-details"></div>`});
		step.append(details);

		const renderHpDetails = () => {
			details.innerHTML = "";

			let totalHp = 0;
			const currentMaxHp = this._state.getMaxHp();
			const table = e_({outer: `<table class="table table-sm table-striped ve-small">
				<thead><tr><th>Level</th><th>Class</th><th>Hit Die</th><th>CON</th><th>HP Gain</th>${this._selections.hpMethod === "roll" ? "<th></th>" : ""}</tr></thead>
				<tbody></tbody>
			</table>`});
			const tbody = table.querySelector("tbody");

			for (const analysis of this._levelAnalysis) {
				const hitDie = CharacterSheetClassUtils.getClassHitDie(analysis.classData);
				const levelKey = `${analysis.className}_${analysis.classLevel}`;
				// L1 uses max hit die per RAW (`_calculateMaxHp` ignores stored hpRoll at L1).
				const isFirstLevel = analysis.characterLevel === 1;

				let hpGain;
				if (this._selections.hpMethod === "average") {
					hpGain = Math.ceil(hitDie / 2) + 1 + conMod;
				} else if (isFirstLevel) {
					// Display max hit die for L1 (matches `_calculateMaxHp` behaviour).
					hpGain = hitDie + conMod;
				} else {
					if (!this._selections.hpRolls[levelKey]) {
						// Store BARE die roll (1..hitDie); conMod is added live so CON changes flow through.
						this._selections.hpRolls[levelKey] = Math.floor(Math.random() * hitDie) + 1;
					}
					hpGain = this._selections.hpRolls[levelKey] + conMod;
				}
				hpGain = Math.max(1, hpGain);
				totalHp += hpGain;

				const row = e_({outer: `
					<tr>
						<td>${analysis.characterLevel}</td>
						<td>${analysis.className} ${analysis.classLevel}</td>
						<td>d${hitDie}</td>
						<td>${conMod >= 0 ? "+" : ""}${conMod}</td>
					</tr>
				`});

				if (this._selections.hpMethod === "roll" && !isFirstLevel) {
					// Editable bare-die input: clamped to [1, hitDie], integer-coerced.
					const dieRoll = this._selections.hpRolls[levelKey];
					const gainTd = e_({outer: `<td class="ve-flex-v-center gap-1">
						<input type="number" class="form-control input-xs text-center charsheet__quickbuild-hp-roll-input" style="width: 3.5rem;" min="1" max="${hitDie}" step="1" value="${dieRoll}" aria-label="Hit-die roll for ${analysis.className} level ${analysis.classLevel}">
						<span class="ve-muted">${conMod >= 0 ? "+" : ""}${conMod} = <strong>${hpGain}</strong></span>
					</td>`});
					const input = gainTd.querySelector("input");
					const commit = () => {
						const raw = parseInt(input.value, 10);
						const clamped = Number.isFinite(raw)
							? Math.max(1, Math.min(hitDie, raw))
							: this._selections.hpRolls[levelKey];
						this._selections.hpRolls[levelKey] = clamped;
						this._hpRollsManual.add(levelKey);
						renderHpDetails();
					};
					input.addEventListener("change", commit);
					input.addEventListener("blur", commit);
					input.addEventListener("keydown", (e) => {
						if (e.key === "Enter") { e.preventDefault(); commit(); }
					});
					row.append(gainTd);

					const rerollTd = e_({outer: `<td><button class="ve-btn ve-btn-xs ve-btn-default" title="Re-roll">🎲</button></td>`});
					rerollTd.querySelector("button").addEventListener("click", () => {
						// Per-row re-roll always wins, even over a manual entry.
						this._selections.hpRolls[levelKey] = Math.floor(Math.random() * hitDie) + 1;
						this._hpRollsManual.delete(levelKey);
						renderHpDetails();
					});
					row.append(rerollTd);
				} else {
					row.append(e_({outer: `<td class="ve-bold">${hpGain}</td>`}));
					if (this._selections.hpMethod === "roll" && isFirstLevel) {
						// L1 column placeholder so the table doesn't stagger when other rows have a 🎲 cell.
						row.append(e_({outer: `<td><span class="ve-muted ve-small" title="Level 1 always uses the maximum hit die (PHB rule).">max</span></td>`}));
					}
				}

				tbody.append(row);
			}

			const summary = e_({outer: `
				<div class="charsheet__quickbuild-section p-2" style="background: rgba(16, 185, 129, 0.1); border-radius: 8px;">
					<strong>Total HP Gain: +${totalHp}</strong>
					<span class="ve-muted ml-2">(Current ${currentMaxHp} → ${currentMaxHp + totalHp})</span>
				</div>
			`});

			details.append(table, summary);

			if (this._selections.hpMethod === "roll") {
				const rollAllBtn = e_({outer: `<button class="ve-btn ve-btn-sm ve-btn-primary mt-2" title="Re-roll all levels you haven't edited manually">🎲 Re-roll All</button>`});
				rollAllBtn.addEventListener("click", () => {
					// Skip manually-touched levels so user intent is preserved.
					for (const analysis of this._levelAnalysis) {
						if (analysis.characterLevel === 1) continue;
						const lk = `${analysis.className}_${analysis.classLevel}`;
						if (this._hpRollsManual.has(lk)) continue;
						const hd = CharacterSheetClassUtils.getClassHitDie(analysis.classData);
						this._selections.hpRolls[lk] = Math.floor(Math.random() * hd) + 1;
					}
					renderHpDetails();
				});
				details.append(rollAllBtn);
			}
		};

		renderHpDetails();
		content.append(step);
	}

	_validateHpStep () {
		if (this._selections.hpMethod !== "roll") return true;
		/** @type {string[]} */
		const offending = [];
		for (const analysis of this._levelAnalysis) {
			if (analysis.characterLevel === 1) continue; // L1 ignored — uses max hit die.
			const hitDie = CharacterSheetClassUtils.getClassHitDie(analysis.classData);
			const v = this._selections.hpRolls[`${analysis.className}_${analysis.classLevel}`];
			if (!Number.isInteger(v) || v < 1 || v > hitDie) {
				offending.push(`L${analysis.characterLevel} (${analysis.className} d${hitDie})`);
			}
		}
		if (offending.length) {
			JqueryUtil.doToast({type: "warning", content: `Invalid HP roll value at: ${offending.join(", ")}.`});
			return false;
		}
		return true;
	}

	// ==========================================
	// Step 9: Review & Confirm
	// ==========================================

	_renderReviewStep (content) {
		const step = e_({outer: `<div class="charsheet__quickbuild-step"></div>`});
		step.append(e_({outer: `
			<div class="charsheet__quickbuild-step-header">
				<h4>Review & Confirm</h4>
				<p class="ve-muted">Review your selections before building. Click "Build Character" to apply all changes.</p>
			</div>
		`}));
		this._reviewHost = e_({tag: "div", clazz: "mb-3"});
		step.append(this._reviewHost);
		try {
			this._displayBatch(this._getBatch(this._draft, this._getBatchKey()));
		} catch (error) {
			this._showBatchError(error);
			return content.append(step);
		}

		// Helper to create hoverable entity link
		const makeHoverLink = (entity, page) => {
			try {
				// For spells, use getSpellHoverLink for charsheet-aware hover
				if (page === UrlUtil.PG_SPELLS && this._page?.getSpellHoverLink) {
					return this._page.getSpellHoverLink(entity.name, entity.source || "XPHB", entity, null);
				}
				const source = entity.source || "XPHB";
				const hash = UrlUtil.URL_TO_HASH_BUILDER[page]?.(entity) || `${UrlUtil.encodeForHash(entity.name)}${HASH_PART_SEP}${UrlUtil.encodeForHash(source)}`;
				const hoverAttrs = Renderer.hover.getHoverElementAttributes({page, source, hash});
				return `<a href="${page}#${hash}" ${hoverAttrs} target="_blank" rel="noopener noreferrer">${entity.name}</a>`;
			} catch (e) {
				return entity.name;
			}
		};

		// Helper to create hoverable subclass link
		const makeSubclassHoverLink = (subclass) => {
			const allSubclasses = this._page?.getSubclasses?.() || null;
			return CharacterSheetPage.getSubclassHoverLink(subclass, allSubclasses);
		};

		// Class summary with hoverable subclass links
		const classSummary = e_({outer: `<div class="charsheet__quickbuild-section mb-3"><h5>📊 Classes</h5></div>`});
		this._classAllocations.forEach(alloc => {
			const levelsGained = alloc.targetLevel - (alloc.currentLevel || 0);
			const subclass = alloc.classData && alloc.targetLevel >= CharacterSheetClassUtils.getSubclassLevel(alloc.classData)
				? this._selections.subclasses[`${alloc.className}_${alloc.classSource}`]
				: null;
			const row = e_({outer: `<div class="ve-small mb-1"></div>`});
			const subclassHtml = subclass ? ` — <span class="text-info">${makeSubclassHoverLink(subclass)}</span>` : "";
			row.innerHTML = `
				<strong>${alloc.className}</strong> ${alloc.currentLevel || 0} → ${alloc.targetLevel}
				(+${levelsGained} level${levelsGained !== 1 ? "s" : ""})${subclassHtml}
			`;
			classSummary.append(row);
		});
		step.append(classSummary);

		// ASI / Feat summary with hoverable feat links
		const asiKeys = Object.keys(this._selections.asi);
		if (asiKeys.length > 0) {
			const asiSummary = e_({outer: `<div class="charsheet__quickbuild-section mb-3"><h5>📈 ASI / Feats</h5></div>`});
			asiKeys.forEach(key => {
				const sel = this._selections.asi[key];
				const [className, classLevel] = key.split("_");
				const increases = Object.entries(sel.abilityChoices || {})
					.filter(([_, v]) => v > 0)
					.map(([abl, v]) => `${Parser.attAbvToFull(abl)} +${v}`);

				const row = e_({outer: `<div class="ve-small mb-1"></div>`});
				let rowContent = `${className} Lv${classLevel}: `;
				if (sel.isBoth) {
					const featLink = sel.feat ? makeHoverLink(sel.feat, UrlUtil.PG_FEATS) : "none";
					row.innerHTML = `${rowContent}ASI (${increases.join(", ") || "none"}) + Feat: ${featLink}`;
				} else if (sel.mode === "feat") {
					const featLink = sel.feat ? makeHoverLink(sel.feat, UrlUtil.PG_FEATS) : "none";
					row.innerHTML = `${rowContent}Feat: ${featLink}`;
				} else {
					row.innerHTML = `${rowContent}${increases.join(", ") || "none"}`;
				}
				asiSummary.append(row);
			});
			step.append(asiSummary);
		}

		// Optional features summary with hoverable links
		const optFeatKeys = Object.keys(this._selections.optionalFeatures);
		if (optFeatKeys.length > 0) {
			const optSummary = e_({outer: `<div class="charsheet__quickbuild-section mb-3"><h5>✨ Class Options</h5></div>`});
			const byType = {};
			optFeatKeys.forEach(key => {
				const list = this._selections.optionalFeatures[key];
				if (list.length > 0) {
					const typeName = key.split("_").slice(2).join(" ") || "Options";
					if (!byType[typeName]) byType[typeName] = [];
					byType[typeName].push(...list);
				}
			});
			Object.entries(byType).forEach(([typeName, items]) => {
				const row = e_({outer: `<div class="ve-small mb-1"></div>`});
				const links = items.map(f => {
					const page = CharacterSheetClassUtils.isCombatMethod(f) ? UrlUtil.PG_COMBAT_METHODS : UrlUtil.PG_OPT_FEATURES;
					return makeHoverLink(f, page);
				}).join(", ");
				row.innerHTML = `<strong>${typeName}</strong> (${items.length}): ${links}`;
				optSummary.append(row);
			});
			step.append(optSummary);
		}

		// Feature options summary with hoverable links
		const featOptKeys = Object.keys(this._selections.featureOptions);
		if (featOptKeys.length > 0) {
			const featOptSummary = e_({outer: `<div class="charsheet__quickbuild-section mb-3"><h5>🎯 Feature Choices</h5></div>`});
			featOptKeys.forEach(key => {
				const list = this._selections.featureOptions[key];
				if (list.length > 0) {
					const parts = key.split("_");
					const className = parts[0];
					const classLevel = parts[1];
					const featureName = parts.slice(2).join("_");
					const row = e_({outer: `<div class="ve-small mb-1"><strong>${featureName}</strong> (${className} ${classLevel}): </div>`});
					const links = list.map(f => {
						if (f.featureType || f.type === "optionalfeature") {
							const page = CharacterSheetClassUtils.isCombatMethod(f) ? UrlUtil.PG_COMBAT_METHODS : UrlUtil.PG_OPT_FEATURES;
							return CharacterSheetPage.getHoverLink(page, f.name, f.source || Parser.SRC_XPHB);
						}
						if (f.type === "classFeature" && f.ref) {
							try {
								const refParts = f.ref.split("|");
								const featureSource = refParts[2] || f.source || "XPHB";
								const hash = UrlUtil.encodeArrayForHash(refParts[0], refParts[1], refParts[2], refParts[3], featureSource);
								const hoverAttrs = Renderer.hover.getHoverElementAttributes({page: UrlUtil.PG_CLASS_SUBCLASS_FEATURES, source: featureSource, hash});
								return `<a href="${UrlUtil.PG_CLASS_SUBCLASS_FEATURES}#${hash}" ${hoverAttrs} target="_blank" rel="noopener noreferrer">${f.name}</a>`;
							} catch (e) {
								return f.name;
							}
						}
						if (f.source) {
							const page = CharacterSheetClassUtils.isCombatMethod(f) ? UrlUtil.PG_COMBAT_METHODS : UrlUtil.PG_OPT_FEATURES;
							return CharacterSheetPage.getHoverLink(page, f.name, f.source);
						}
						return f.name;
					});
					links.forEach((link, i) => {
						if (i > 0) row.append(", ");
						if (typeof link === "string") {
							const span = e_({outer: `<span></span>`});
							span.innerHTML = link;
							row.append(span);
						} else {
							row.append(link);
						}
					});
					featOptSummary.append(row);
				}
			});
			step.append(featOptSummary);
		}

		// Spellbook summary with hoverable spell links
		if (this._selections.spellbookSpells.length > 0) {
			const spellSummary = e_({outer: `<div class="charsheet__quickbuild-section mb-3"><h5>📕 Spellbook Spells</h5></div>`});
			const byLevel = {};
			this._selections.spellbookSpells.forEach(s => {
				if (!byLevel[s.level]) byLevel[s.level] = [];
				byLevel[s.level].push(s);
			});
			Object.entries(byLevel).sort(([a], [b]) => Number(a) - Number(b)).forEach(([lvl, spells]) => {
				const row = e_({outer: `<div class="ve-small mb-1"></div>`});
				const links = spells.map(sp => makeHoverLink(sp, UrlUtil.PG_SPELLS)).join(", ");
				row.innerHTML = `Level ${lvl}: ${links}`;
				spellSummary.append(row);
			});
			step.append(spellSummary);
		}

		// Known spells summary with hoverable links
		if (this._selections.knownSpells.length > 0 || this._selections.knownCantrips.length > 0) {
			const knownSummary = e_({outer: `<div class="charsheet__quickbuild-section mb-3"><h5>🔮 Spells Known</h5></div>`});
			if (this._selections.knownCantrips.length > 0) {
				const row = e_({outer: `<div class="ve-small mb-1"></div>`});
				const links = this._selections.knownCantrips.map(sp => makeHoverLink(sp, UrlUtil.PG_SPELLS)).join(", ");
				row.innerHTML = `Cantrips: ${links}`;
				knownSummary.append(row);
			}
			if (this._selections.knownSpells.length > 0) {
				const byLevel = {};
				this._selections.knownSpells.forEach(s => {
					if (!byLevel[s.level]) byLevel[s.level] = [];
					byLevel[s.level].push(s);
				});
				Object.entries(byLevel).sort(([a], [b]) => Number(a) - Number(b)).forEach(([lvl, spells]) => {
					const row = e_({outer: `<div class="ve-small mb-1"></div>`});
					const links = spells.map(sp => makeHoverLink(sp, UrlUtil.PG_SPELLS)).join(", ");
					row.innerHTML = `Level ${lvl}: ${links}`;
					knownSummary.append(row);
				});
			}
			step.append(knownSummary);
		}

		// Expertise & Languages summary
		const hasExpertise = Object.keys(this._selections.expertise).some(k => this._selections.expertise[k]?.length > 0);
		const hasLanguages = Object.keys(this._selections.languages).some(k => this._selections.languages[k]?.length > 0);
		const hasScholar = this._selections.scholarSkill;

		if (hasExpertise || hasLanguages || hasScholar) {
			const expertiseSummary = e_({outer: `<div class="charsheet__quickbuild-section mb-3"><h5>🎓 Expertise & Languages</h5></div>`});

			if (hasScholar) {
				expertiseSummary.append(e_({outer: `<div class="ve-small mb-1"><strong>Scholar:</strong> ${this._selections.scholarSkill.toTitleCase()} expertise</div>`}));
			}

			Object.entries(this._selections.expertise).forEach(([key, skills]) => {
				if (skills?.length > 0) {
					const parts = key.split("_");
					const className = parts[0];
					const classLevel = parts[1];
					const featureName = parts.slice(2).join("_");
					expertiseSummary.append(e_({outer: `<div class="ve-small mb-1"><strong>${featureName}</strong> (${className} ${classLevel}): ${skills.map(s => s.toTitleCase()).join(", ")}</div>`}));
				}
			});

			const allLanguages = this._page.getLanguagesList() || [];
			Object.entries(this._selections.languages).forEach(([key, langs]) => {
				if (langs?.length > 0) {
					const parts = key.split("_");
					const className = parts[0];
					const classLevel = parts[1];
					const featureName = parts.slice(2).join("_");
					const row = e_({outer: `<div class="ve-small mb-1"><strong>${featureName}</strong> (${className} ${classLevel}): </div>`});
					const langLinks = langs.map(langName => {
						const langData = allLanguages.find(l => l.name === langName);
						if (langData) {
							return CharacterSheetPage.getHoverLink(UrlUtil.PG_LANGUAGES, langData.name, langData.source);
						}
						return langName;
					});
					langLinks.forEach((link, i) => {
						if (i > 0) row.append(", ");
						if (typeof link === "string") {
							const span = e_({outer: `<span></span>`});
							span.innerHTML = link;
							row.append(span);
						} else {
							row.append(link);
						}
					});
					expertiseSummary.append(row);
				}
			});

			step.append(expertiseSummary);
		}

		// These are rule references; the disclosure above reports actual grants.
		const featureSummary = e_({outer: `<div class="charsheet__quickbuild-section mb-3"><h5>⭐ Feature reference</h5></div>`});
		const allFeatures = [];
		const seenFeatureKeys = new Set();

		for (const analysis of this._levelAnalysis) {
			(analysis.features || []).forEach(f => {
				if (f.gainSubclassFeature) return; // Skip placeholder features
				const featureKey = `${analysis.className}|${analysis.classSource}|${analysis.classLevel}|${f.name}|${f.source || ""}`;
				if (seenFeatureKeys.has(featureKey)) return;
				seenFeatureKeys.add(featureKey);
				allFeatures.push({
					...f,
					_className: analysis.className,
					_classSource: analysis.classSource,
					_classLevel: analysis.classLevel,
				});
			});
		}

		if (allFeatures.length > 0) {
			const featureList = e_({outer: `<div class="charsheet__quickbuild-features-list"></div>`});

			allFeatures.forEach(feature => {
				const truncatedDesc = (() => {
					if (!feature.entries) return "";
					try {
						const rendered = Renderer.get().render({entries: feature.entries});
						const textOnly = rendered.replace(/<[^>]*>/g, "").substring(0, 150);
						return textOnly.length >= 150 ? `${textOnly}...` : textOnly;
					} catch (e) {
						const firstEntry = feature.entries.find(e => typeof e === "string") || "";
						return firstEntry.substring(0, 150) + (firstEntry.length >= 150 ? "..." : "");
					}
				})();

				const featureCard = e_({outer: `
					<div class="charsheet__quickbuild-feature-card" style="border-left: 3px solid #f59e0b; background: linear-gradient(90deg, rgba(245, 158, 11, 0.08), transparent); padding: 0.5rem 0.75rem; margin-bottom: 0.5rem; border-radius: 4px;">
						<div class="ve-flex-v-center ve-small">
							<span style="margin-right: 0.25rem;">⭐</span>
							<span class="qb-feature-name"></span>
							<span class="ve-muted ml-1">(${feature._className} ${feature._classLevel})</span>
						</div>
						${truncatedDesc ? `<div class="ve-muted ve-small mt-1" style="font-size: 0.75rem; line-height: 1.3;">${truncatedDesc}</div>` : ""}
					</div>
				`});

				const featureName = featureCard.querySelector(".qb-feature-name");
				try {
					const featureSource = feature.source || feature._classSource || "XPHB";
					if (feature.className || feature._className) {
						const hash = UrlUtil.encodeArrayForHash([
							feature.name,
							feature.className || feature._className,
							feature.classSource || feature._classSource,
							feature.level || feature._classLevel,
							featureSource,
						]);
						const hoverAttrs = Renderer.hover.getHoverElementAttributes({
							page: UrlUtil.PG_CLASS_SUBCLASS_FEATURES,
							source: featureSource,
							hash,
						});
						featureName.innerHTML = `<a href="${UrlUtil.PG_CLASS_SUBCLASS_FEATURES}#${hash}" ${hoverAttrs} target="_blank" rel="noopener noreferrer"><strong>${feature.name}</strong></a>`;
					} else {
						featureName.innerHTML = `<strong>${feature.name}</strong>`;
					}
				} catch (e) {
					featureName.innerHTML = `<strong>${feature.name}</strong>`;
				}

				featureList.append(featureCard);
			});

			featureSummary.append(featureList);
		} else {
			featureSummary.append(e_({outer: `<div class="ve-small ve-muted">No new features.</div>`}));
		}
		step.append(featureSummary);

		content.append(step);
	}

	// ==========================================
	// Batch Apply Engine
	// ==========================================

	/**
	 * Apply all Quick Build selections to the character state.
	 * Mirrors _applyLevelUp() from CharacterSheetLevelUp but processes multiple levels at once.
	 */
	async _applyQuickBuild () {
		// Re-entrancy guard: a double-click on Finish (or any re-trigger) must not run the
		// apply pass twice. The ASI/feat base-score writes are now idempotent on their own,
		// but a concurrent second pass could still race racial-choice/spell prompts and leave
		// orphaned modals (CS-BUG #10/#12). Hold a synchronous lock around the whole apply.
		if (this._isApplying) return;
		this._isApplying = true;
		try {
			return await this._applyQuickBuildInner();
		} finally {
			this._isApplying = false;
		}
	}

	_getBatchKey () {
		// The catalog is already pinned once per allocation, not once per level.
		const levels = this._levelAnalysis.map(({classData, subclass, ...level}) => level);
		return JSON.stringify([this._fromLevel, this._targetLevel, this._classAllocations, levels, this._selections]);
	}

	_getBatch (draft, key) {
		const {context} = draft;
		if (context && (context.state !== this._state || !context.isCurrent())) throw new Error("The character changed. Reopen Quick Build.");
		if (draft.prepared?.key === key) return draft.prepared;
		if (draft.preview?.key === key) return draft.preview;
		draft.prepared = draft.preview = null;
		if (!this._levelAnalysis.length || this._targetLevel > 20 || this._targetLevel - this._fromLevel !== this._levelAnalysis.length) {
			throw new Error("Check the class allocations and rules on Target Level. No levels were applied.");
		}
		if (this._isActive) {
			const plan = this._buildLevelPlan();
			if (plan.length !== this._levelAnalysis.length || plan.some((level, index) => {
				const row = this._levelAnalysis[index];
				return level.className !== row.className || level.classSource !== row.classSource || level.classLevel !== row.classLevel || level.classData !== row.classData;
			})) throw new Error("The class allocation changed. Return to Target Level and review your choices.");
		}
		const featIssues = this._getQuickBuildFeatSelectionIssues();
		if (featIssues.length) throw new Error(`Review ASI / Feats and Class Feats: ${featIssues[0]}`);
		const knownLevels = this._levelAnalysis.filter(level => level.isKnownCaster);
		const knownIssue = knownLevels.length
			? this._getKnownSpellSelectionIssue(knownLevels, this._page.getFilteredSpellData())
			: null;
		if (knownIssue) throw new Error(`Quick Build spell selection: ${knownIssue}`);

		const candidate = context ? this._page.createCharacterCandidate(context) : this._state.createDetachedCopy();
		if (candidate.getLevelHistory().some(row => Number(row.level) > this._fromLevel)) {
			throw new Error("A recorded level would be replaced. Check level history before using Quick Build.");
		}
		if (candidate.isLegacyCharacter()) globalThis.CharacterSheetProgression.syncCanonicalDecisions({page: this._page, state: candidate});
		// Award helpers attach IDs and choices. Don't stamp the wizard or catalog.
		const worker = Object.create(this);
		worker._state = candidate;
		worker._selections = MiscUtil.copyFast(this._selections);
		let levels;
		try {
			levels = worker._awardQuickBuild();
		} catch (error) {
			throw new Error(`Check Target Level and choices for ${worker._awardLabel}: ${error.message}`, {cause: error});
		}
		draft.preview = {key, candidate, levels, review: this._reviewBatch(candidate, levels)};
		return draft.preview;
	}

	_reviewBatch (candidate, levels) {
		candidate.recalculateAllCompanions();
		const afterManifest = globalThis.CharacterSheetProgression.syncCanonicalDecisions({page: this._page, state: candidate});
		if (candidate.getClassLevel("Fighter")) candidate.ensureFighterFeatureUses();
		candidate.recalculateHp({syncCurrent: true});
		const review = CharacterSheetProgressionReview.compare({before: this._state, after: candidate, afterManifest});
		const hp = review.changes.find(row => row.kind === "hp");
		if (hp) {
			const fallback = candidate.getHpBreakdown().legacyFallback;
			hp.summary += fallback ? " (average: incomplete history)" : " (full HP)";
			hp.detail = `${this._selections.hpMethod === "roll" ? "Rolled" : "Average"} gains. Earlier levels include any Constitution changes. This is not a rest.`;
			if (fallback) hp.detail += " HP uses averages even for recorded rolls.";
			else if (this._state.isLegacyCharacter()) hp.detail += " Missing earlier levels use class order and averages.";
		}
		review.changes.sort((a, b) => Number(b.kind === "hp") - Number(a.kind === "hp"));
		review.changes.push(...levels);
		return review;
	}

	_displayBatch ({review}) {
		if (!this._reviewHost) return;
		const expanded = !!this._reviewHost.querySelector("details")?.open;
		this._reviewHost.replaceChildren(CharacterSheetProgressionReview.render({review, expanded}));
	}

	_showBatchError (error) {
		const message = e_({tag: "div", clazz: "text-danger mb-2", txt: error.message});
		message.setAttribute("role", "alert");
		message.tabIndex = -1;
		this._reviewHost.querySelector("[role=alert]")?.remove();
		this._reviewHost.prepend(message);
		return message;
	}

	async _applyQuickBuildInner () {
		const draft = this._draft ??= {context: this._page.getCharacterCommitContext?.()};
		if (draft.closed || draft.committed) return false;
		const {context, save, onBuilt} = draft;
		if (!context && (this._page.getCharacterCommitContext || this._page._pReadCharacterRoster)) throw new Error("Reopen Quick Build to review this character.");
		const key = this._getBatchKey();
		const isCurrent = () => this._draft === draft && !draft.closed && !draft.committed && draft.context === context && draft.save === save
			&& (!context || context.isCurrent()) && this._getBatchKey() === key;
		const check = () => {
			if (!isCurrent()) throw new Error("The character or choices changed. Review Quick Build again.");
		};
		check();
		const batch = this._getBatch(draft, key);
		if (!draft.prepared) {
			const candidate = batch.candidate.createDetachedCopy();
			const ready = await CharacterSheetLevelUp.pResolveLevelChoices({
				page: this._page, state: candidate, isCurrent, stopOnCancel: true, isHeadless: !context, reason: "quickBuildFinalization",
			});
			check();
			if (!ready) return false;
			onBuilt?.(candidate);
			draft.prepared = {...batch, candidate, review: this._reviewBatch(candidate, batch.levels)};
			this._displayBatch(draft.prepared);
		}
		const {candidate, review} = draft.prepared;
		if (review.losses.length && !await CharacterSheetProgressionReview.pConfirm({review, action: "Quick Build", zIndex: 10002})) return false;
		check();
		if (!context) {
			// Headless award callers have no Page roster or success UI.
			if (await this._page.saveCharacter(candidate) === false) throw new Error("Quick Build was not saved.");
			check();
			this._state.publishCharacterCandidate(candidate);
			draft.committed = true;
			return true;
		}
		let result;
		if (save === false) {
			if (!this._page._isTemporaryCharacter()) throw new Error("The temporary character changed. Start the build again.");
			context.state.publishCharacterCandidate(candidate);
			result = {published: true, after: this._page.getCharacterCommitContext()};
		} else {
			result = await this._page.pCommitCharacterCandidate({context, candidate, isCurrent});
			if (result?.committed !== true) throw new Error("Quick Build was not saved. Try again.");
		}
		draft.committed = true;
		draft.published = result.published;
		this._presentBatch(result);
		return true;
	}

	_presentBatch (result) {
		let warning = result.warning;
		try {
			if (result.published && result.after.isCurrent()) {
				this._page.renderCharacter();
				this._page._updateTabVisibility();
			} else warning ||= "Build saved, but the character changed. Check the original character before continuing.";
		} catch (error) {
			warning = `${warning || (result.committed ? "Build saved." : "Temporary build applied.")} Could not refresh the sheet: ${error.message}. Do not build again.`;
		}
		if (warning) JqueryUtil.doToast({type: "warning", content: e_({tag: "span", txt: warning}), isAutoHide: false});
		else JqueryUtil.doToast({type: "success", content: `Quick Build complete! Now level ${this._targetLevel}.`});
	}

	_awardQuickBuild () {
		const levels = [];
		const awards = new CharacterSheetLevelUp(this._page, {state: this._state});

		// Process each level in order
		for (const analysis of this._levelAnalysis) {
			const {characterLevel, className, classSource, classLevel, classData, features} = analysis;
			const levelKey = `${className}_${classLevel}`;
			const existing = this._state.getClasses().find(c => c.name === className && c.source === classSource);
			const label = this._awardLabel = `Level ${characterLevel}: ${className} [${classSource}] ${classLevel}`;
			if (characterLevel !== this._state.getTotalLevel() + 1 || classLevel !== (existing?.level || 0) + 1
				|| className !== classData.name || classSource !== classData.source
				|| this._state.getLevelHistory().some(row => Number(row.level) === characterLevel)) {
				throw new Error("This would skip or replace a level. Check level history.");
			}
			const before = this._state.createDetachedCopy();

			// Reanalysis hides the picker once chosen, but the grant still belongs here.
			const gainsSubclass = !existing?.subclass && (analysis.acquiresSubclass ?? analysis.needsSubclass);
			const selectedSubclass = gainsSubclass ? this._selections.subclasses[`${className}_${classSource}`] : null;
			if (this._isActive && gainsSubclass && !selectedSubclass) throw new Error("Return to Target Level and select a subclass.");
			const subclassChoice = selectedSubclass ? CharacterSheetClassUtils.normalizeSubclassChoice(this._selections.subclassChoices[`${className}_${classSource}`]) : null;
			if (CharacterSheetClassUtils.hasNamedSubclassChoice(selectedSubclass) && !subclassChoice) throw new Error("Complete the named subclass choice on the Subclass step.");

			// Re-compute features with subclass if just selected
			let levelFeatures = features;
			if (selectedSubclass) {
				levelFeatures = this._getLevelFeatures(classData, classLevel, selectedSubclass);

				// CS-BUG-002 / CS-BUG-017a: Catch-up backfill — see the parallel
				// fix in CharacterSheetLevelUp._applyLevelUp. Subclass payloads can
				// declare features at levels BELOW the subclass-gain level (e.g.
				// TGTT Heroic Soul / Fiendish Bloodline / The Horror at L1); the
				// earlier per-level passes saw `subclass: null` so those features
				// were never queried. `selectedSubclass` is only set on the level
				// where the subclass is first chosen, so we won't double-apply on
				// later levels.
				for (let earlierLevel = 1; earlierLevel < classLevel; earlierLevel++) {
					const earlierFeatures = this._getLevelFeatures(classData, earlierLevel, selectedSubclass);
					const earlierSubclassFeatures = (earlierFeatures || []).filter(f => f.isSubclassFeature);
					if (earlierSubclassFeatures.length) levelFeatures = levelFeatures.concat(earlierSubclassFeatures);
				}
			}

			// 2. Update class level
			const targetClass = existing;

			if (targetClass) {
				targetClass.level = classLevel;
				if (selectedSubclass) {
					targetClass.subclass = {
						name: selectedSubclass.name,
						shortName: selectedSubclass.shortName,
						source: selectedSubclass.source,
						casterProgression: selectedSubclass.casterProgression,
						spellcastingAbility: selectedSubclass.spellcastingAbility,
						additionalSpells: selectedSubclass.additionalSpells,
						// Class whose spell list this subclass casts from. See CS-BUG-158.
						subclassSpells: selectedSubclass.subclassSpells,
						subSubclassSpells: selectedSubclass.subSubclassSpells,
						optionalfeatureProgression: selectedSubclass.optionalfeatureProgression,
						// Subclass-declared spell-slot / cantrip progression tables. Persisted so
						// `calculateSpellSlots` can honour a homebrew subclass's exact published
						// slot table (see CharacterSheetState.getSubclassSpellSlotRow) after reload.
						subclassTableGroups: selectedSubclass.subclassTableGroups,
						// Subclass-derived casters (Eldritch Knight, Arcane Trickster, TGTT
						// Gambler) declare their cantrip table on the SUBCLASS. Persisted so
						// `getSubclassCantripChoiceSlots` can prompt for those picks.
						cantripProgression: selectedSubclass.cantripProgression,
						// Likewise their spells-known table. Without this the subclass falls through
						// every branch of `_getClassSpellcastingInfo` and knows ZERO spells. CS-BUG-159.
						spellsKnownProgression: selectedSubclass.spellsKnownProgression,
					};
					if (selectedSubclass.casterProgression && !targetClass.casterProgression) {
						targetClass.casterProgression = selectedSubclass.casterProgression;
						targetClass.spellcastingAbility = selectedSubclass.spellcastingAbility;
					}
					targetClass.subclassChoice = subclassChoice;
				}
			} else if (classLevel === 1) {
				// New multiclass — add to state. Classes that pick their subclass at
				// level 1 (2014 Cleric / Sorcerer / Warlock, several TGTT classes)
				// land here on the very level the subclass is chosen, so the
				// selection has to be carried through — writing `null` silently
				// dropped it and produced a subclass-less multiclass leg.
				this._state.addClass({
					name: className,
					source: classSource,
					level: 1,
					subclass: selectedSubclass
						? {
							name: selectedSubclass.name,
							shortName: selectedSubclass.shortName,
							source: selectedSubclass.source,
							casterProgression: selectedSubclass.casterProgression,
							spellcastingAbility: selectedSubclass.spellcastingAbility,
							additionalSpells: selectedSubclass.additionalSpells,
							// Class whose spell list this subclass casts from. See CS-BUG-158.
							subclassSpells: selectedSubclass.subclassSpells,
							subSubclassSpells: selectedSubclass.subSubclassSpells,
							optionalfeatureProgression: selectedSubclass.optionalfeatureProgression,
							subclassTableGroups: selectedSubclass.subclassTableGroups,
							// Subclass-derived casters (Eldritch Knight, Arcane Trickster, TGTT
							// Gambler) declare their cantrip table on the SUBCLASS. Persisted so
							// `getSubclassCantripChoiceSlots` can prompt for those picks.
							cantripProgression: selectedSubclass.cantripProgression,
							// Likewise their spells-known table. Without this the subclass falls through
							// every branch of `_getClassSpellcastingInfo` and knows ZERO spells. CS-BUG-159.
							spellsKnownProgression: selectedSubclass.spellsKnownProgression,
						}
						: null,
					subclassChoice,
					casterProgression: classData.casterProgression || selectedSubclass?.casterProgression,
					spellcastingAbility: classData.spellcastingAbility || selectedSubclass?.spellcastingAbility,
					// Spell progression arrays for 2024/TGTT classes
					preparedSpellsProgression: classData.preparedSpellsProgression,
					spellsKnownProgression: classData.spellsKnownProgression,
					cantripProgression: classData.cantripProgression,
				});
			}

			this._state.ensureXpMatchesLevel();
			this._state.ensureUnarmedStrike();

			// 3. Apply ASI / Feat
			let asiDecision = null;
			if (analysis.hasAsi) {
				const asiSel = this._selections.asi[levelKey];
				if (asiSel) {
					const classEntry = {name: className, source: classSource};
					asiDecision = this._applyAsiOrFeat(asiSel, classEntry, classLevel, classData);
				}
			}

			// 4. Apply Optional Features for this level
			if (analysis.optionalFeatureGains.length > 0) {
				this._applyOptionalFeaturesForLevel(analysis, levelKey);
			}

			// 5. Apply Feature Options for this level
			if (analysis.featureOptions.length > 0) {
				this._applyFeatureOptionsForLevel(analysis);
			}

			// 5b. Apply class-level featProgression feats (Fighting Style, etc.)
			if ((analysis.classFeatProgressionGains || []).length > 0) {
				this._applyClassFeatProgressionForLevel(analysis, levelKey);
			}

			// 6. Apply Expertise
			if (analysis.expertiseGrants.length > 0) {
				for (const grant of analysis.expertiseGrants) {
					const expKey = `${className}_${classLevel}_${grant.featureName}`;
					const skills = this._selections.expertise[expKey] || [];
					skills.forEach(skill => this._state.addExpertise(skill.toLowerCase()));
				}
			}

			// 7. Apply Scholar
			if (analysis.isScholarLevel && this._selections.scholarSkill) {
				this._state.setScholarExpertise(this._selections.scholarSkill);
			}

			// 8. Apply Languages
			if (analysis.languageGrants.length > 0) {
				for (const grant of analysis.languageGrants) {
					// First add any auto-languages (like Thieves' Cant)
					if (grant.autoLanguages?.length > 0) {
						grant.autoLanguages.forEach(lang => this._state.addLanguage(lang));
					}
					// Then add user-selected languages
					const langKey = `${className}_${classLevel}_${grant.featureName}`;
					const langs = this._selections.languages[langKey] || [];
					langs.forEach(lang => this._state.addLanguage(lang));
				}
			}

			// 10. Add features
			const existingClassFeatureNames = this._state.getFeatures()
				.filter(f => f.className === className && (!f.classSource || f.classSource === classSource) && !f.subclassName && !f.isSubclassFeature)
				.map(f => f.name.toLowerCase());

			CharacterSheetClassUtils.dedupAndBuildFeatures(levelFeatures, existingClassFeatureNames, {
				className,
				classSource: classData.source,
				level: classLevel,
			}).forEach(feature => this._state.addFeature(feature));

			// 11. Update hit dice
			CharacterSheetClassUtils.updateHitDice(this._state, classData);

			// 12. Update class resources and slots
			const classEntry = this._state.getClasses().find(c => c.name === className && c.source === classSource);
			if (classEntry?.level !== classLevel || this._state.getTotalLevel() !== characterLevel) throw new Error("The class could not be advanced.");
			CharacterSheetClassUtils.updateClassResources(this._state, classEntry, classLevel, classData);
			CharacterSheetClassUtils.updateSpellSlots(this._state, classEntry, classLevel, classData);

			// Record the exact acquisition before advancing the next class.
			const historyEntry = this._buildHistoryEntry(analysis, levelKey, !!selectedSubclass);
			if (!existing && characterLevel > 1) historyEntry.choices.multiclassProficiencies = awards._applyMulticlassProficiencies(classData);
			if (asiDecision) historyEntry.decisions = [...(historyEntry.decisions || []), asiDecision];
			this._state.recordLevelChoice(historyEntry);
			this._applyLevelSpells(analysis);
			if (CharacterSheetClassUtils.isDivineSoulSubclass(selectedSubclass)) this._state.ensureDivineSoulKnownSpell(className);
			CharacterSheetClassUtils.updateRacialSpells(this._state, this._page);
			CharacterSheetClassUtils.updateRacialFeatures(this._state, this._page);
			awards._finalizeLevelFeatures(levelFeatures);
			if (this._state.getClassLevel("Fighter")) this._state.ensureFighterFeatureUses();
			this._state.calculateSpellSlots();
			this._state.recalculateHp({syncCurrent: true});
			const {changes} = CharacterSheetProgressionReview.compare({before, after: this._state});
			const effects = changes.filter(row => !row.unchanged).map(row => row.summary);
			const profs = historyEntry.choices.multiclassProficiencies;
			if (profs) {
				for (const name of profs.armor) if (!before.hasArmorProficiency(name)) effects.push(`Gain ${name}`);
				for (const name of profs.weapons) if (!before.hasWeaponProficiency(name)) effects.push(`Gain ${name}`);
			}
			if (selectedSubclass) effects.unshift(`${selectedSubclass.name} [${selectedSubclass.source}]${subclassChoice ? `: ${subclassChoice.name}` : ""}`);
			if (historyEntry.choices.hpRoll) effects.unshift(`HP die: ${historyEntry.choices.hpRoll}`);
			levels.push({kind: "level", summary: label, detail: effects.join(" · ")});
		}

		// Post-loop finalizations

		// Apply weapon masteries (bug #4). Persist whenever the mastery step ran (selection is
		// an array — possibly empty, which legitimately CLEARS prior masteries). A null value
		// means the step never ran, so existing masteries are left untouched.
		if (Array.isArray(this._selections.weaponMasteries)) {
			this._state.setWeaponMasteries([...this._selections.weaponMasteries]);
		}

		// Apply combat traditions (if selected during QB). Normalize the base picks
		// and subclass-choice picks to code STRINGS (defensive: avoids any
		// object/string mix defeating dedup) and union them with any
		// already-stored traditions so existing picks are never clobbered (bug #3).
		if (this._selections._combatTraditions != null || this._selections._subclassChoiceTraditions != null) {
			const toCode = t => (typeof t === "string" ? t : t?.code);
			const merged = [...new Set([
				...(this._selections._combatTraditions || []),
				...(this._selections._subclassChoiceTraditions || []),
			].map(toCode).filter(Boolean))];
			this._state.mergeCombatTraditions(merged);
		}

		// Enrich history with replay-critical global choices at selection-relevant levels
		const finalCombatTraditions = this._state.getCombatTraditions?.() || [];
		if (finalCombatTraditions.length > 0) {
			const firstCtmLevel = this._levelAnalysis
				.find(a => a.optionalFeatureGains?.some(g => (g.featureTypes || []).some(ft => ft.startsWith("CTM:"))))
				?.characterLevel;

			if (firstCtmLevel != null) {
				this._state.updateLevelChoice(firstCtmLevel, {
					combatTraditions: [...finalCombatTraditions],
				});
			}
		}

		// Record the final mastery loadout into level history. Run whenever the mastery
		// step was actually shown (selections is an array, even if emptied) so that a user
		// clearing all pre-seeded masteries clears stale history too, not just live state.
		if (Array.isArray(this._selections.weaponMasteries)) {
			const finalWeaponMasteries = this._state.getWeaponMasteries?.() || [];
			let lastCount = 0;
			let lastMasteryGainLevel = null;
			this._levelAnalysis.forEach(a => {
				const currentCount = a.weaponMasteryCount || 0;
				if (currentCount > lastCount) {
					lastMasteryGainLevel = a.characterLevel;
				}
				lastCount = Math.max(lastCount, currentCount);
			});

			if (lastMasteryGainLevel != null) {
				this._state.updateLevelChoice(lastMasteryGainLevel, {
					weaponMasteries: [...finalWeaponMasteries],
				});
			}
		}

		if (this._selections.spellMasterySpells.length) this._state.setSpellMasterySpells(this._selections.spellMasterySpells);
		if (this._selections.signatureSpells.length) this._state.setSignatureSpells(this._selections.signatureSpells);

		this._state.applyClassFeatureEffects();
		this._state.calculateSpellSlots();
		return levels;
	}

	_applyLevelSpells (analysis) {
		const owner = {sourceClass: analysis.className, sourceClassSource: analysis.classSource};
		const picks = this._getLevelSpells(analysis);
		const learn = (spells, sourceFeature, opts = {}) => {
			for (const spell of spells || []) this._state.addSpell(CharacterSheetClassUtils.buildSpellStateObject(spell, {...owner, sourceFeature, ...opts}));
		};
		const learnCantrips = (spells, sourceFeature) => {
			for (const spell of spells || []) this._state.addCantrip(CharacterSheetClassUtils.buildCantripStateObject(spell, {...owner, sourceFeature}));
		};
		learn(picks.spellbookSpells, "Wizard Spellbook", {inSpellbook: true});
		learn(picks.knownSpells, "Spells Known");
		learnCantrips(picks.knownCantrips, "Cantrips Known");
		learn(picks.preparedSpells, "Prepared Spells", {prepared: true});
		learnCantrips(picks.preparedCantrips, "Prepared Spells");
	}

	// ==========================================
	// Apply Helpers
	// ==========================================

	_applyAsiOrFeat (asiSel, classEntry, classLevel, classData) {
		const applyFeatChoices = () => {
			if (!asiSel.featChoices) return;
			asiSel.feat.choices = {
				...asiSel.featChoices,
				...(asiSel.featChoices.optionalFeatures?.length
					? {optionalFeaturePicks: asiSel.featChoices.optionalFeatures.flatMap(group => group.picks || [])}
					: {}),
			};
		};

		const applyAsi = () => CharacterSheetClassUtils.applyClassAsi(this._state, {
			className: classEntry.name,
			classSource: classEntry.source,
			classLevel,
			characterLevel: this._state.getTotalLevel(),
			asi: asiSel.abilityChoices,
			grantBoth: asiSel.isBoth,
		});

		// Apply the feat portion idempotently. `applyFeatBonuses` writes BASE ability
		// scores non-idempotently; `addFeat` dedupes by name+source and returns whether a
		// NEW feat was recorded. Only apply the bonuses on a fresh add so a re-run is a
		// no-op (mirrors the granted-feat path in CharacterSheetLevelUp).
		const applyFeat = () => {
			if (!asiSel.feat) return;
			applyFeatChoices();
			const opportunity = asiSel.feat.repeatable
				? CharacterSheetClassUtils.getImprovementOpportunity(classData, classLevel, {
					grantBoth: asiSel.isBoth,
					classFeatures: this._page.getClassFeatures(),
				})
				: null;
			const featToAdd = opportunity
				? {
					...asiSel.feat,
					sourceDecisionKey: CharacterSheetClassUtils.getImprovementFeatDecisionKey(classData, classLevel, opportunity),
				}
				: asiSel.feat;
			const added = this._state.addFeat(featToAdd, {allSpells: this._page.getSpells(), skipAdditionalSpellChoices: CharacterSheetClassUtils.hasCollectedInlineSpellChoices(featToAdd)});
			if (added) CharacterSheetClassUtils.applyFeatBonuses(this._state, featToAdd, asiSel.featChoices);
		};

		if (asiSel.isBoth) {
			const decision = applyAsi();
			applyFeat();
			return decision;
		} else if (asiSel.mode === "feat" && asiSel.feat) {
			applyFeat();
		} else if (asiSel.mode === "asi") {
			return applyAsi();
		}
		return null;
	}

	_applyOptionalFeaturesForLevel (analysis, levelKey) {
		// Distribute selected optional features to this level
		analysis.optionalFeatureGains.forEach(gain => {
			const key = gain.featureTypes.join("_");
			const allSelected = this._selections.optionalFeatures[key] || [];
			// Take the next N unassigned
			const alreadyAssigned = this._levelAnalysis
				.filter(a => a !== analysis)
				.reduce((count, a) => {
					return count + a.optionalFeatureGains
						.filter(g => g.featureTypes.join("_") === key)
						.reduce((s, g) => s + g.newCount, 0);
				}, 0);

			// This is simplified — just assign features from the pool in order
			const startIdx = this._getOptionalFeatureStartIndex(key, analysis);
			const endIdx = startIdx + gain.newCount;
			const assigned = allSelected.slice(startIdx, endIdx);

			assigned.forEach(opt => {
				// Stable id shared between the optional feature and any feat it grants, so
				// `removeFeature` can cascade-remove the linked feat (and its effects).
				if (!opt.id) opt.id = CryptUtil.uid();
				this._state.addFeature(CharacterSheetClassUtils.buildFeatureStateObject(opt, {
					className: analysis.className,
					classSource: analysis.classSource,
					level: analysis.classLevel,
					featureType: "Optional Feature",
					optionalFeatureTypes: opt.featureType || gain.featureTypes,
				}));

				// Cascade-add any feats granted by this invocation via featProgression
				// (e.g. "Lessons of the First Ones" → the Origin feat the player picked).
				if (Array.isArray(opt._progressionFeats) && opt._progressionFeats.length) {
					for (const slot of opt._progressionFeats) {
						if (!slot || !slot.feat) continue;
						const grantedFeat = slot.feat;
						if (grantedFeat._featChoices?.optionalFeatures?.length) {
							grantedFeat.choices = {
								...grantedFeat._featChoices,
								optionalFeaturePicks: grantedFeat._featChoices.optionalFeatures.flatMap(group => group.picks || []),
							};
						} else if (grantedFeat._featChoices) {
							grantedFeat.choices = {...grantedFeat._featChoices};
						}
						const added = this._state.addFeat(grantedFeat, {
							allSpells: this._page.getSpells(),
							skipAdditionalSpellChoices: CharacterSheetClassUtils.hasCollectedInlineSpellChoices(grantedFeat),
							linkedToOptFeature: {id: opt.id, name: opt.name, source: opt.source},
						});
						if (added) CharacterSheetClassUtils.applyFeatBonuses(this._state, grantedFeat, grantedFeat._featChoices);
					}
				}
			});
		});
	}

	_getOptionalFeatureStartIndex (typeKey, targetAnalysis) {
		let idx = 0;
		for (const analysis of this._levelAnalysis) {
			if (analysis === targetAnalysis) break;
			for (const gain of analysis.optionalFeatureGains) {
				if (gain.featureTypes.join("_") === typeKey) {
					idx += gain.newCount;
				}
			}
		}
		return idx;
	}

	_applyFeatureOptionsForLevel (analysis) {
		let choiceIndex = 0;
		analysis.featureOptions.forEach(optGroup => {
			const levelKey = `${analysis.className}_${analysis.classLevel}_${optGroup.featureName}`;
			const selected = this._selections.featureOptions[levelKey] || [];

			selected.forEach(opt => {
				if (!["classFeature", "subclassFeature", "optionalfeature"].includes(opt.type)) return;
				const subclass = this._getSubclassForClass(analysis.className, analysis.classSource, analysis.classLevel);
				CharacterSheetClassUtils.replaceStructuredFeatureChoice({
					state: this._state,
					page: this._page,
					characterLevel: analysis.characterLevel,
					classLevel: analysis.classLevel,
					className: analysis.className,
					classSource: analysis.classSource,
					subclassName: subclass?.name,
					subclassShortName: subclass?.shortName,
					subclassSource: subclass?.source,
					parentFeature: optGroup.featureName,
					parentSource: optGroup.featureSource || null,
					choiceIndex: choiceIndex++,
					newOption: opt,
					catalogs: {
						classFeatures: this._page.getClassFeatures(),
						subclassFeatures: this._page.getSubclassFeatures() || [],
						optionalFeatures: this._page.getOptionalFeatures(),
					},
					persistHistory: false,
					recalculate: false,
				});
			});
		});
	}

	_buildHistoryEntry (analysis, levelKey, acquiredSubclass = analysis.acquiresSubclass ?? analysis.needsSubclass) {
		const entry = {
			level: analysis.characterLevel,
			class: {name: analysis.className, source: analysis.classSource},
			classLevel: analysis.classLevel,
			choices: {},
			complete: true,
			timestamp: Date.now(),
		};

		// HP roll (bare die value, no conMod). Only persisted in "roll" mode and only above L1
		// (L1 always uses max hit die per RAW; _calculateMaxHp ignores hpRoll at the first level).
		if (this._selections.hpMethod === "roll"
			&& analysis.characterLevel > 1
			&& typeof this._selections.hpRolls[levelKey] === "number") {
			entry.choices.hpRoll = this._selections.hpRolls[levelKey];
		}
		if (analysis.className === "Wizard" && analysis.classLevel === 18 && this._selections.spellMasterySpells.length) {
			entry.choices.spellMasterySpells = this._selections.spellMasterySpells.map(spell => ({name: spell.name, source: spell.source, level: spell.level}));
		}
		if (analysis.className === "Wizard" && analysis.classLevel === 20 && this._selections.signatureSpells.length) {
			entry.choices.signatureSpells = this._selections.signatureSpells.map(spell => ({name: spell.name, source: spell.source, level: spell.level}));
		}
		const artificerPlanDecisions = (this._selections.artificerPlanDecisions || []).filter(decision =>
			decision.className === analysis.className
				&& decision.classSource === analysis.classSource
				&& Number(decision.classLevel) === Number(analysis.classLevel)
				&& decision.selection,
		);
		Object.assign(
			entry.choices,
			globalThis.CharacterSheetArtificerPlans.toHistoryChoices(artificerPlanDecisions),
		);

		// ASI / Feat
		const asiSel = this._selections.asi[levelKey];
		if (asiSel) {
			if (asiSel.feat) {
				entry.choices.feat = {name: asiSel.feat.name, source: asiSel.feat.source};
			}
			const asiData = {};
			Parser.ABIL_ABVS.forEach(abl => {
				if (asiSel.abilityChoices?.[abl]) asiData[abl] = asiSel.abilityChoices[abl];
			});
			if ((asiSel.mode === "asi" || asiSel.isBoth) && Object.keys(asiData).length > 0) entry.choices.asi = asiData;
		}

		// Subclass
		const subclass = this._selections.subclasses[`${analysis.className}_${analysis.classSource}`];
		if (acquiredSubclass && subclass) {
			entry.choices.subclass = {name: subclass.name, shortName: subclass.shortName, source: subclass.source};
			const subclassChoice = this._selections.subclassChoices[`${analysis.className}_${analysis.classSource}`];
			if (subclassChoice) entry.choices.subclassChoice = CharacterSheetClassUtils.normalizeSubclassChoice(subclassChoice);
		}

		// Optional features
		const optFeatures = [];
		const optFeatureReplay = [];
		analysis.optionalFeatureGains.forEach(gain => {
			const key = gain.featureTypes.join("_");
			const startIdx = this._getOptionalFeatureStartIndex(key, analysis);
			const allSelected = this._selections.optionalFeatures[key] || [];
			const assigned = allSelected.slice(startIdx, startIdx + gain.newCount);
			assigned.forEach(opt => {
				optFeatures.push({name: opt.name, source: opt.source, type: key});
				optFeatureReplay.push(CharacterSheetClassUtils.buildHistoryFeatureSnapshot(opt, {
					type: key,
				}));
			});
		});
		if (optFeatures.length > 0) {
			entry.choices.optionalFeatures = optFeatures;
			entry.choices.replayData = entry.choices.replayData || {};
			entry.choices.replayData.optionalFeatures = optFeatureReplay;
		}

		// Feature options
		const featureChoices = [];
		const featureChoiceReplay = [];
		analysis.featureOptions.forEach(optGroup => {
			const selKey = `${analysis.className}_${analysis.classLevel}_${optGroup.featureName}`;
			const selected = this._selections.featureOptions[selKey] || [];
			selected.forEach(opt => {
				const subclass = this._getSubclassForClass(analysis.className, analysis.classSource, analysis.classLevel);
				const materialized = CharacterSheetClassUtils.materializeFeatureOption(opt, {
					className: analysis.className,
					classSource: analysis.classSource,
					acquisitionLevel: analysis.classLevel,
					parentFeature: optGroup.featureName,
					catalogs: {
						classFeatures: this._page.getClassFeatures(),
						subclassFeatures: this._page.getSubclassFeatures() || [],
						optionalFeatures: this._page.getOptionalFeatures(),
					},
					subclassName: subclass?.name,
					subclassShortName: subclass?.shortName,
					subclassSource: subclass?.source,
				});
				featureChoices.push({
					featureName: optGroup.featureName,
					choice: opt.name,
					source: opt.source,
					acquisitionLevel: analysis.classLevel,
					ref: opt.ref,
					type: opt.type,
				});
				featureChoiceReplay.push(CharacterSheetClassUtils.buildHistoryFeatureSnapshot(materialized, {
					type: opt.type || "featureOption",
					parentFeature: optGroup.featureName,
					includeEntries: true,
				}));
			});
		});
		if (featureChoices.length > 0) {
			entry.choices.featureChoices = featureChoices;
			entry.choices.replayData = entry.choices.replayData || {};
			entry.choices.replayData.featureChoices = featureChoiceReplay;
		}

		// Class-level featProgression feats (Fighting Style, etc.)
		const classFeatProgressionFeats = [];
		(this._selections.classFeatProgression[levelKey] || []).forEach(slot => {
			if (!slot.feat) return;
			classFeatProgressionFeats.push({
				progressionName: slot.progressionName,
				name: slot.feat.name,
				source: slot.feat.source,
				category: slot.category,
			});
		});
		if (classFeatProgressionFeats.length > 0) {
			entry.choices.classFeatProgressionFeats = classFeatProgressionFeats;
		}

		// Expertise
		analysis.expertiseGrants.forEach(grant => {
			const expKey = `${analysis.className}_${analysis.classLevel}_${grant.featureName}`;
			const skills = this._selections.expertise[expKey] || [];
			if (skills.length > 0) entry.choices.expertise = skills.map(s => s.toLowerCase());
		});

		// Languages
		analysis.languageGrants.forEach(grant => {
			const langKey = `${analysis.className}_${analysis.classLevel}_${grant.featureName}`;
			const langs = this._selections.languages[langKey] || [];
			if (langs.length > 0) {
				entry.choices.languages = langs.map(l => ({featureName: grant.featureName, language: l}));
			}
		});

		// Scholar
		if (analysis.isScholarLevel && this._selections.scholarSkill) {
			entry.choices.scholarSkill = this._selections.scholarSkill;
		}

		for (const [field, picks] of Object.entries(this._getLevelSpells(analysis))) {
			if (picks?.length) entry.choices[field] = picks.map(({name, source, level}) => ({name, source, level}));
		}
		return entry;
	}

	_getLevelSpells (analysis) {
		const picks = {};
		const takeProgressionSelections = ({field, gainField, getCount = null, matches}) => {
			const countFor = candidate => getCount ? getCount(candidate) : (candidate[gainField] || 0);
			const offset = this._levelAnalysis
				.filter(candidate => candidate.characterLevel < analysis.characterLevel && matches(candidate))
				.reduce((sum, candidate) => sum + countFor(candidate), 0);
			const count = countFor(analysis);
			return (this._selections[field] || []).slice(offset, offset + count);
		};

		if (analysis.isSpellbookLevel) {
			picks.spellbookSpells = takeProgressionSelections({
				field: "spellbookSpells",
				getCount: () => 2,
				matches: candidate => candidate.isSpellbookLevel,
			});
		}
		if (analysis.isKnownCaster) {
			const selected = this._selections.knownSpellsByLevel[analysis.characterLevel];
			picks.knownSpells = selected?.spells;
			picks.knownCantrips = selected?.cantrips;
		}
		if (analysis.isPreparedCaster) {
			picks.preparedSpells = takeProgressionSelections({
				field: "preparedSpells",
				gainField: "preparedSpellsGainAtLevel",
				matches: candidate => candidate.isPreparedCaster,
			});
			picks.preparedCantrips = takeProgressionSelections({
				field: "preparedCantrips",
				getCount: level => (level.preparedCantripsGainAtLevel || 0)
					+ (level.className === "Druid" && level.classLevel === 1 ? this._getMagicianBonusCantrips() : 0),
				matches: candidate => candidate.isPreparedCaster,
			});
		}
		return picks;
	}
}

// Export
export {CharacterSheetQuickBuild};
globalThis.CharacterSheetQuickBuild = CharacterSheetQuickBuild;
