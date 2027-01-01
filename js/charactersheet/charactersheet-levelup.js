/**
 * Character Sheet Level Up
 * Handles level up process including class features, ability score improvements, subclass selection
 */

import {CharacterSheetModal} from "./charactersheet-modal.js";
import {CharacterSheetPowerPicker} from "./charactersheet-power-picker.js";
import {CharacterSheetArtificerPlanPicker} from "./charactersheet-artificer-plan-picker.js";
import {CharacterSheetProgressionReview} from "./charactersheet-progression-review.js";

// Project globals — destructured from globalThis so the TypeScript checkJs
// language service has typed names to reference. Zero runtime impact.

const {e_, ee, Parser, Renderer, JqueryUtil, UiUtil, InputUiUtil, MiscUtil, UrlUtil, CharacterSheetClassUtils} = /** @type {*} */ (globalThis);

class CharacterSheetLevelUp {
	/**
	 * @param {*} page
	 */
	constructor (page, {state = page.getState()} = {}) {
		/** @type {*} */ this._page = page;
		/** @type {*} */ this._state = state;
		/** @type {Object<string, *>} */ this._selectedFeatureSkillChoices = {};
		/** @type {*} */ this._selectedClass = null; // For specialty features that require skill/expertise choices
	}

	getArtificerPlanOpportunities ({classEntry, newLevel}) {
		return CharacterSheetArtificerPlanPicker.getOpportunitiesForLevels({
			levels: [{
				characterLevel: this._state.getTotalLevel() + 1,
				className: classEntry.name,
				classSource: classEntry.source,
				classLevel: newLevel,
				subclassShortName: classEntry.subclass?.shortName || classEntry.subclass?.name || null,
				subclassSource: classEntry.subclass?.source || null,
			}],
		});
	}

	/**
	 * Show level up dialog for a specific class
	 * @param {?string} [className] - The class to level up (optional, prompts if multiple classes)
	 */
	async showLevelUp (className = null) {
		const context = this._page.getCharacterCommitContext();
		const classes = context.state.getClasses();

		if (!classes.length) {
			JqueryUtil.doToast({type: "warning", content: "Create a character first before leveling up."});
			return;
		}

		// If character has multiple classes and no class specified, prompt to choose
		let targetClass = null;
		if (className) {
			targetClass = classes.find((/** @type {*} */ c) => c.name === className);
		} else if (classes.length === 1) {
			targetClass = classes[0];
		} else {
			// Prompt user to select which class to level
			const classChoice = await InputUiUtil.pGetUserEnum({
				title: "Level Up",
				fnDisplay: (/** @type {*} */ c) => `${c.name} (Level ${c.level})`,
				values: classes,
				isResolveItem: true,
			});
			if (!classChoice) return;
			targetClass = classChoice;
		}

		if (!targetClass) {
			JqueryUtil.doToast({type: "warning", content: "Class not found."});
			return;
		}

		if (!context.isCurrent()) {
			JqueryUtil.doToast({type: "warning", content: "The character changed. Reopen Level Up."});
			return;
		}

		// Picker reads can reconcile state. Keep those, and each wizard's skill choices,
		// separate from both the live actor and the fresh candidate used for Finish.
		const state = this._page.createCharacterCandidate(context);
		const wizard = new CharacterSheetLevelUp(this._page, {state});
		const entry = state.getClasses().find(cls => cls.name === targetClass.name && cls.source === targetClass.source);
		await wizard._doLevelUp(entry, {context});
	}

	/** @param {*} classEntry */

	async _doLevelUp (/** @type {*} */ classEntry, draft) {
		const classData = this._page.getClasses().find((/** @type {*} */ c) => c.name === classEntry.name && c.source === classEntry.source);
		if (!classData) {
			JqueryUtil.doToast({type: "danger", content: "Class data not found."});
			return;
		}

		const currentLevel = classEntry.level;
		const newLevel = currentLevel + 1;

		if (newLevel > 20) {
			JqueryUtil.doToast({type: "warning", content: "Maximum level (20) reached for this class."});
			return;
		}

		// Check total level cap
		const totalLevel = this._state.getTotalLevel();
		if (totalLevel >= 20) {
			JqueryUtil.doToast({type: "warning", content: "Character has reached maximum total level (20)."});
			return;
		}

		// Look up full subclass data if we have a saved subclass reference
		let fullSubclassData = null;
		if (classEntry.subclass && classData.subclasses) {
			fullSubclassData = classData.subclasses.find((/** @type {*} */ sc) =>
				sc.name === classEntry.subclass.name
				&& (sc.source === classEntry.subclass.source || !classEntry.subclass.source),
			);
		}

		// Get features for the new level
		const newFeatures = CharacterSheetClassUtils.getLevelFeatures(classData, newLevel, fullSubclassData, this._page.getClassFeatures(), this._page.getSubclassFeatures());

		const improvement = CharacterSheetClassUtils.getImprovementOpportunity(classData, newLevel, {
			grantBoth: this._state.shouldGrantBothAsiAndFeat(totalLevel + 1),
			classFeatures: this._page.getClassFeatures(),
		});
		const hasAsi = !!improvement;

		// Check if this level grants a subclass (usually level 3 for most classes)
		const needsSubclass = CharacterSheetClassUtils.levelGrantsSubclass(classData, newLevel) && !classEntry.subclass;

		// Build the level up modal
		await this._pShowLevelUpModal({
			draft,
			classData,
			classEntry,
			newLevel,
			newFeatures,
			hasAsi,
			improvement,
			needsSubclass,
			fullSubclassData,
		});
	}

	/** @param {*} arg */

	async _pShowLevelUpModal ({draft, classData, classEntry, newLevel, newFeatures, hasAsi, improvement = null, needsSubclass, fullSubclassData = null}) {
		const {eleModalInner: modalInner, eleModalFooter: modalFooter, doClose} = await CharacterSheetModal.pGetShow({
			title: `🎉 Level Up: ${classEntry.name} → Level ${newLevel}`,
			isMinHeight0: true,
			isWidth100: true,
			isUncappedWidth: true,
			isUncappedHeight: true,
			hasFooter: true,
			cbClose: () => {
				draft.closed = true;
				document.body.classList.remove("has-levelup-wizard");
			},
		});
		if (!draft.context.isCurrent()) {
			doClose(false);
			JqueryUtil.doToast({type: "warning", content: "The character changed. Reopen Level Up."});
			return;
		}

		document.body.classList.add("has-levelup-wizard");

		// ========== STATE TRACKING ==========
		let asiChoices = {str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0};
		/** @type {*} */ let selectedFeat = null;
		// Resolve `classEntry.subclass` (a shallow `{name, source}` ref from state)
		// to the canonical full subclass object once. Picker call sites use
		// `selectedSubclass || fullClassSubclassData` so they always see the full
		// entity (with `additionalSpells`, `subclassFeatures`, etc.) — without
		// this, filter-based spell inclusion (Chronurgy expanded spells, Divine
		// Soul list, etc.) silently fails because `additionalSpells` is undefined.
		const fullClassSubclassData = CharacterSheetClassUtils.resolveFullSubclass(classEntry.subclass, classData);
		// Seed with the previously-resolved full subclass (when the character already
		// has one). `fullSubclassData` is what `_doLevelUp` computed and passed in.
		/** @type {*} */ let selectedSubclass = fullSubclassData || null;
		let selectedSubclassChoice = this._state.getSubclassChoice?.(classEntry.name) || null;
		let hpMethod = "average";
		let currentFeatures = newFeatures;
		/** @type {Object<string, *>} */ let selectedOptionalFeatures = {};
		/** @type {*} */ let selectedCombatTraditions = null;
		/** @type {Object<string, *>} */ let selectedFeatureOptions = {};
		/** @type {*} */ let featureOptionGroups = [];
		// Assigned when the Feature Options section is built (below); invoked again from the
		// subclass-selection callback, which can introduce new option groups. See CS-BUG-157.
		/** @type {(() => void)|null} */ let buildFeatOptionsSection = null;
		this._selectedFeatureSkillChoices = {};
		/** @type {Object<string, *>} */ let selectedExpertise = {};
		let expertiseGrants = CharacterSheetClassUtils.getExpertiseGrantsForLevel(currentFeatures);
		/** @type {Object<string, *>} */ let selectedLanguages = {};
		let languageGrants = CharacterSheetClassUtils.getLanguageGrantsForLevel(currentFeatures);
		// Illrigger Forked Tongue Improvement (level 9): one additional swappable spoken language.
		// Detected by class name + level crossing (mirrors the state-layer signal); the feature
		// prose lives in external homebrew and won't match the generic language-grant regex.
		const forkedTongueGrant = CharacterSheetClassUtils.getForkedTongueSwappableGrant(classEntry.name, classEntry.level, newLevel);
		/** @type {string|null} */ let forkedTongueLevelUpPick = null;
		/** @type {*} */ let selectedScholarSkill = null;
		// Class-level featProgression feat picks (e.g. 2024/TGTT Fighting Style at L2).
		// Each entry is a synthetic "opt" carrying `_progressionFeats[]` so the existing
		// feat-progression picker UI + apply/cascade machinery can be reused verbatim.
		/** @type {*[]} */ let selectedClassFeatProgression = [];
		/** @type {*} */ let selectedSpellbookSpells = [];
		/** @type {*} */ let selectedSpellMasterySpells = [];
		/** @type {*} */ let selectedSignatureSpells = [];
		const artificerPlanOpportunities = this.getArtificerPlanOpportunities({classEntry, newLevel});
		/** @type {*[]|null} */ let selectedArtificerPlanDecisions = null;
		let rerenderWizardCapstones = null;
		// Subclass-granted combat traditions (pre-seeded during subclass selection)
		let subclassGrantedTraditionCodes = /** @type {*[]} */ ([]);

		// Bug #12: weapon-mastery picker. Some classes first grant (or increase) their
		// weapon-mastery allotment on level-up (e.g. an Illrigger gains 2 masteries at L2
		// via the appended TGTT "Weapon Mastery" feature). Builder/QuickBuild already offer
		// the picker; the level-up flow did not. Detect the grant for this exact crossing
		// and seed the selection with any masteries the character already chose so a
		// re-pick (on a later scaling level) keeps them.
		const weaponMasteryGain = CharacterSheetClassUtils.getWeaponMasteryGainForLevelUp(
			classData,
			classEntry.level,
			newLevel,
			this._page.getClassFeatures(),
		);
		/** @type {string[]} */ let selectedWeaponMasteries = [...(this._state.getWeaponMasteries?.() || [])];

		// ========== DETERMINE WHAT SECTIONS ARE NEEDED ==========
		const isBothAsiAndFeat = improvement?.kind === "asiAndFeat";
		const isEpicBoonLevel = improvement?.kind === "feat" && improvement?.categories?.includes("EB");
		// Subclass-aware: at L7/10/15/18 the subclass already exists on classEntry, so its
		// optionalfeatureProgression (e.g. Arcane Shot) is resolved here. At the subclass-
		// granting level (L3) it is null until chosen, then recomputed in the picker below.
		let optionalFeatureGains = CharacterSheetClassUtils.getOptionalFeatureGains(classData, classEntry.level, newLevel, this._state, fullClassSubclassData);
		// Class-level featProgression (2024/TGTT Fighting Style etc.); excludes Epic Boon (handled by ASI flow).
		// Includes the SUBCLASS's own featProgression too (e.g. XPHB Champion Fighter's
		// Additional Fighting Style at L7) via `fullClassSubclassData` — by the level the
		// subclass grants an additional feat progression, the subclass itself was already
		// chosen (at an earlier level), so `fullClassSubclassData` is populated here without
		// needing the subclass-selection-callback recompute that `optionalFeatureGains` uses.
		const classFeatProgressionGains = CharacterSheetClassUtils.getClassFeatProgressionGains(classData, classEntry.level, newLevel, fullClassSubclassData);
		featureOptionGroups = CharacterSheetClassUtils.getFeatureOptionsForLevel(currentFeatures, newLevel, this._page.getClassFeatures())
			// Filter out option groups where ALL options are optional features — those are
			// handled by optionalfeatureProgression in the Class Options step (e.g. Metamagic)
			.filter((/** @type {*} */ optGroup) => !optGroup.options.every((/** @type {*} */ opt) => opt.type === "optionalfeature"));

		// Scholar expertise (Wizard XPHB/TGTT level 2)
		const existingScholarExpertise = this._state.getScholarExpertise();
		const isWizard2024 = classEntry.name === "Wizard" && CharacterSheetClassUtils.is2024Source(classEntry.source);
		const needsScholarChoice = isWizard2024 && newLevel === 2 && !existingScholarExpertise;

		// Wizard spellbook
		const isWizard = classEntry.name === "Wizard";
		const wizardSpellCount = 2;
		const maxSpellLevel = Math.min(9, Math.ceil(newLevel / 2));

		// Known-spell caster detection (Sorcerer, Bard, Ranger, Warlock, etc.)
		let knownSpellsGain = 0;
		let knownCantripsGain = 0;
		let knownMaxSpellLevel = 0;
		let isKnownCaster = false;

		const spellsKnownProg = classData.spellsKnownProgression;
		const cantripProg = classData.cantripProgression;
		const casterProg = classData.casterProgression;
		const spellModel = CharacterSheetClassUtils.getClassSpellcastingModel({
			name: classEntry.name,
			source: classEntry.source,
			classData,
		});

		// Fallback tables for 2014 casters
		const spellsKnownTables = {
			"Bard": [4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 15, 15, 16, 18, 19, 19, 20, 22, 22, 22],
			"Sorcerer": [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 12, 13, 13, 14, 14, 15, 15, 15, 15],
			"Warlock": [2, 3, 4, 5, 6, 7, 8, 9, 10, 10, 11, 11, 12, 12, 13, 13, 14, 14, 15, 15],
			"Ranger": [0, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11],
		};
		const cantripTables = {
			"Bard": [2, 2, 2, 3, 3, 3, 3, 3, 3, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4],
			"Sorcerer": [4, 4, 4, 5, 5, 5, 5, 5, 5, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6],
			"Warlock": [2, 2, 2, 3, 3, 3, 3, 3, 3, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4],
		};

		if (!isWizard && spellModel === "known") {
			const prog = spellsKnownProg || classData.preparedSpellsProgression || (/** @type {*} */ (spellsKnownTables))[classEntry.name];
			if (prog) {
				isKnownCaster = true;
				const currentKnown = prog[newLevel - 2] || 0; // Previous level
				const newKnown = prog[newLevel - 1] || 0;
				knownSpellsGain = Math.max(0, newKnown - currentKnown);

				// Cantrip gains
				const cProg = cantripProg || (/** @type {*} */ (cantripTables))[classEntry.name];
				if (cProg) {
					const currentCantrips = cProg[newLevel - 2] || 0;
					const newCantrips = cProg[newLevel - 1] || 0;
					knownCantripsGain = Math.max(0, newCantrips - currentCantrips);
				}

				knownMaxSpellLevel = CharacterSheetClassUtils.getMaxSpellLevelFromProgression(casterProg, newLevel);
			}
		}

		/** @type {*} */ let selectedKnownSpells = [];
		/** @type {*} */ let selectedKnownCantrips = [];

		// Prepared casters have a separate progression model from 2024 known casters.
		let isPreparedCaster = false;
		let preparedSpellsGain = 0;
		let preparedCantripsGain = 0;
		let preparedMaxSpellLevel = 0;

		if (!isWizard && spellModel === "prepared" && classData.preparedSpellsProgression) {
			isPreparedCaster = true;
			const prog = classData.preparedSpellsProgression;
			const currentPrepared = prog[newLevel - 2] || 0;
			const newPrepared = prog[newLevel - 1] || 0;
			preparedSpellsGain = Math.max(0, newPrepared - currentPrepared);

			const cProg = cantripProg || (/** @type {*} */ (cantripTables))[classEntry.name];
			if (cProg) {
				const currentCantrips = cProg[newLevel - 2] || 0;
				const newCantrips = cProg[newLevel - 1] || 0;
				preparedCantripsGain = Math.max(0, newCantrips - currentCantrips);
			}

			preparedMaxSpellLevel = CharacterSheetClassUtils.getMaxSpellLevelFromProgression(casterProg, newLevel);
		}

		/** @type {*} */ let selectedPreparedSpells = [];
		/** @type {*} */ let selectedPreparedCantrips = [];

		const getKnownSpellListClasses = (subclass, subclassChoice) => ({
			additionalClassNames: CharacterSheetClassUtils.getAdditionalSpellListClasses({
				className: classEntry.name,
				subclass,
				subclassChoice,
			}),
			additionalLeveledClassNames: CharacterSheetClassUtils.getProgressionAdditionalSpellListClassNames({
				className: classEntry.name,
				classSource: classEntry.source,
				classLevel: newLevel,
				subclass,
				subclassChoice,
			}),
		});

		// ========== FILTER ASI FEATURES ==========
		const filterAsiFeatures = (/** @type {*} */ features) => {
			if (!hasAsi) return features;
			// Use the shared ASI-name predicate to avoid the historical
			// `includes("asi")` substring trap (matched "evasion", etc.).
			// "feat" is kept as a substring check — the wizard intentionally
			// hides feat-grant placeholders here when the ASI step handles them.
			return features.filter((/** @type {*} */ f) => {
				const nameLower = f.name.toLowerCase();
				if (CharacterSheetClassUtils._isAsiPlaceholderName(nameLower)) return false;
				if (nameLower.includes("feat")) return false;
				return true;
			});
		};

		// ========== BUILD WIZARD LAYOUT ==========
		const wizard = e_({tag: "div", clazz: "charsheet__levelup-wizard"});
		modalInner.append(wizard);

		// ========== SIDEBAR ==========
		const sidebar = e_({tag: "div", clazz: "charsheet__levelup-sidebar"});
		wizard.append(sidebar);

		// Sidebar Header
		sidebar.append(ee`<div class="charsheet__levelup-sidebar-header">
			<div class="level-badge">${newLevel}</div>
			<h4>${classEntry.name}</h4>
		</div>`);

		// Progress Bar
		const progress = e_({outer: `
			<div class="charsheet__levelup-progress">
				<div class="charsheet__levelup-progress-bar">
					<div class="charsheet__levelup-progress-fill" style="width: 0%"></div>
				</div>
				<div class="charsheet__levelup-progress-text">0% complete</div>
			</div>
		`});
		sidebar.append(progress);

		// Summary items container
		const summaryItems = e_({tag: "div", clazz: "charsheet__levelup-summary-items"});
		sidebar.append(summaryItems);

		// ========== MAIN CONTENT ==========
		const main = e_({tag: "div", clazz: "charsheet__levelup-main"});
		wizard.append(main);

		// ========== ACCORDION HELPER ==========
		/** @type {Object<string, *>} */ const accordions = {};
		const createAccordion = (/** @type {*} */ id, /** @type {*} */ icon, /** @type {*} */ title, /** @type {*} */ content, {required = false, startExpanded = false} = {}) => {
			const accordion = e_({outer: `
				<div class="charsheet__levelup-accordion ${startExpanded ? "expanded" : ""}" data-accordion-id="${id}">
					<div class="charsheet__levelup-accordion-header">
						<span class="charsheet__levelup-accordion-icon">${icon}</span>
						<span class="charsheet__levelup-accordion-title">${title}</span>
						<span class="charsheet__levelup-accordion-badge ${required ? "badge-pending" : "badge-info"}">
							${required ? "⚠️ Required" : "ℹ️ Info"}
						</span>
						<span class="charsheet__levelup-accordion-chevron glyphicon glyphicon-chevron-down"></span>
					</div>
					<div class="charsheet__levelup-accordion-body"></div>
				</div>
			`});

			accordion.querySelector(".charsheet__levelup-accordion-body").append(content);
			accordion.querySelector(".charsheet__levelup-accordion-header").addEventListener("click", () => {
				const isExpanded = accordion.classList.contains("expanded");
				// Collapse all others
				main.querySelectorAll(".charsheet__levelup-accordion").forEach((/** @type {*} */ el) => el.classList.remove("expanded"));
				// Toggle this one
				if (!isExpanded) accordion.classList.add("expanded");
				updateActiveSummary(isExpanded ? null : id);
			});

			accordions[id] = {
				el: accordion,
				required,
				setComplete: (/** @type {*} */ complete, /** @type {*} */ summary = "") => {
					const badge = accordion.querySelector(".charsheet__levelup-accordion-badge");
					if (complete) {
						badge.classList.remove("badge-pending", "badge-info");
						badge.classList.add("badge-complete");
						badge.innerHTML = `✓ ${summary || "Done"}`;
						accordion.classList.add("completed");
					} else if (required) {
						badge.classList.remove("badge-complete", "badge-info");
						badge.classList.add("badge-pending");
						badge.innerHTML = "⚠️ Required";
						accordion.classList.remove("completed");
					} else {
						badge.classList.remove("badge-complete", "badge-pending");
						badge.classList.add("badge-info");
						badge.innerHTML = `ℹ️ ${summary || "Info"}`;
						accordion.classList.remove("completed");
					}
					updateProgress();
					if (id !== "hp") draft.scheduleReview?.();
				},
			};

			return accordion;
		};

		// ========== SUMMARY ITEM HELPER ==========
		/** @type {Object<string, *>} */ const summaryItemEls = {};
		const createSummaryItem = (/** @type {*} */ id, /** @type {*} */ icon, /** @type {*} */ label, {required = false} = {}) => {
			const item = e_({outer: `
				<div class="charsheet__levelup-summary-item ${required ? "warning" : ""}" data-summary-id="${id}">
					<span class="charsheet__levelup-summary-icon ${required ? "status-pending" : "status-info"}">${icon}</span>
					<div class="charsheet__levelup-summary-content">
						<div class="charsheet__levelup-summary-label">${label}</div>
						<div class="charsheet__levelup-summary-value">Not selected</div>
					</div>
				</div>
			`});

			item.addEventListener("click", () => {
				// Expand corresponding accordion
				const accordion = main.querySelector(`[data-accordion-id="${id}"]`);
				if (accordion) {
					main.querySelectorAll(".charsheet__levelup-accordion").forEach((/** @type {*} */ el) => el.classList.remove("expanded"));
					accordion.classList.add("expanded");
					accordion.scrollIntoView({behavior: "smooth", block: "start"});
					updateActiveSummary(id);
				}
			});

			summaryItemEls[id] = {
				el: item,
				required,
				setStatus: (/** @type {*} */ complete, /** @type {*} */ value = "") => {
					const iconEl = item.querySelector(".charsheet__levelup-summary-icon");
					const valueEl = item.querySelector(".charsheet__levelup-summary-value");

					if (complete) {
						item.classList.remove("warning");
						item.classList.add("completed");
						iconEl.classList.remove("status-pending", "status-info");
						iconEl.classList.add("status-complete");
						iconEl.textContent = "✓";
						valueEl.textContent = value || "Done";
					} else if (required) {
						item.classList.remove("completed");
						item.classList.add("warning");
						iconEl.classList.remove("status-complete", "status-info");
						iconEl.classList.add("status-pending");
						iconEl.textContent = "⚠️";
						valueEl.textContent = "Not selected";
					} else {
						item.classList.remove("completed", "warning");
						iconEl.classList.remove("status-complete", "status-pending");
						iconEl.classList.add("status-info");
						iconEl.textContent = icon;
						valueEl.textContent = value || "—";
					}
				},
			};

			return item;
		};

		const updateActiveSummary = (/** @type {*} */ activeId) => {
			summaryItems.querySelectorAll(".charsheet__levelup-summary-item").forEach((/** @type {*} */ el) => el.classList.remove("active"));
			if (activeId) {
				const activeEl = summaryItems.querySelector(`[data-summary-id="${activeId}"]`);
				if (activeEl) activeEl.classList.add("active");
			}
		};

		const updateProgress = () => {
			const requiredIds = Object.keys(summaryItemEls).filter((/** @type {*} */ id) => summaryItemEls[id].required);
			const completedCount = requiredIds.filter((/** @type {*} */ id) => summaryItemEls[id].el.classList.contains("completed")).length;
			const totalRequired = requiredIds.length;
			const percent = totalRequired > 0 ? Math.round((completedCount / totalRequired) * 100) : 100;

			progress.querySelector(".charsheet__levelup-progress-fill").style.width = `${percent}%`;
			progress.querySelector(".charsheet__levelup-progress-text").textContent =
				percent === 100 ? "✓ Ready to level up!" : `${percent}% complete`;
		};

		// ========== REPLICATE MAGIC ITEM PLANS ==========
		if (artificerPlanOpportunities.length) {
			const requiredPlanCount = artificerPlanOpportunities.filter(opportunity => opportunity.required).length;
			summaryItems.append(createSummaryItem("artificer-plans", "🛠️", "Magic Item Plans", {required: requiredPlanCount > 0}));
			const content = e_({tag: "div", clazz: "charsheet__levelup-choice-section"});
			const summary = e_({tag: "div", clazz: "ve-muted mb-2"});
			const choose = e_({tag: "button", clazz: "ve-btn ve-btn-primary", txt: "Choose or Replace Plans"});
			choose.type = "button";
			const updatePlanSummary = () => {
				const selectedById = new Map((selectedArtificerPlanDecisions || []).map(decision => [decision.opportunityId, decision.selection]));
				const selectedRequired = artificerPlanOpportunities.filter(opportunity =>
					opportunity.required && selectedById.get(opportunity.opportunityId),
				).length;
				const replacement = artificerPlanOpportunities.find(opportunity =>
					opportunity.kind === "replacement" && selectedById.get(opportunity.opportunityId),
				);
				summary.textContent = `${selectedRequired}/${requiredPlanCount} required selected${replacement ? "; optional replacement staged" : "; keeping current plans"}.`;
				const complete = selectedRequired === requiredPlanCount;
				accordions["artificer-plans"]?.setComplete(complete, complete ? `${selectedRequired} selected` : "");
				summaryItemEls["artificer-plans"]?.setStatus(complete, complete ? summary.textContent : "");
			};
			choose.addEventListener("click", async () => {
				const initialSelections = Object.fromEntries((selectedArtificerPlanDecisions || [])
					.filter(decision => decision.selection)
					.map(decision => [decision.opportunityId, decision.selection]));
				const result = await CharacterSheetArtificerPlanPicker.pGetUserDecisions({
					page: this._page,
					state: this._state,
					opportunities: artificerPlanOpportunities,
					initialSelections,
					title: `Artificer Level ${newLevel}: Magic Item Plans`,
				});
				if (result == null) return;
				selectedArtificerPlanDecisions = result;
				updatePlanSummary();
			});
			content.append(summary, choose);
			main.append(createAccordion(
				"artificer-plans",
				"🛠️",
				"Replicate Magic Item Plans",
				content,
				{required: requiredPlanCount > 0, startExpanded: requiredPlanCount > 0},
			));
			updatePlanSummary();
		}

		// ========== 1. SUBCLASS SECTION ==========
		const renderBranch = (container, subclass) => {
			container.querySelector(".charsheet__levelup-named-subclass-choice")?.remove();
			const prompt = CharacterSheetClassUtils.getNamedSubclassChoicePrompt(subclass);
			const options = CharacterSheetClassUtils.getNamedSubclassChoiceOptions(subclass);
			const select = e_({tag: "select", clazz: "form-control input-sm"});
			select.append(e_({tag: "option", val: "", txt: `Choose ${prompt?.title || "Subclass Path"}...`}));
			for (const option of options) select.append(e_({tag: "option", val: option.key, txt: option.name}));
			select.value = selectedSubclassChoice?.key || "";
			const update = () => {
				selectedSubclassChoice = options.find(option => option.key === select.value) || null;
				summaryItemEls.subclass.setStatus(!!selectedSubclassChoice, selectedSubclassChoice?.name);
				accordions.subclass.setComplete(!!selectedSubclassChoice, selectedSubclassChoice?.name);
			};
			select.addEventListener("change", update);
			const label = e_({tag: "label", clazz: "charsheet__levelup-named-subclass-choice ve-flex-col mt-2"});
			label.append(
				e_({tag: "strong", txt: prompt?.title || "Subclass Choice"}),
				e_({tag: "span", clazz: "ve-muted ve-small mb-1", txt: prompt?.description || "Choose your subclass path."}),
				select,
			);
			container.append(label);
			update();
		};
		if (needsSubclass) {
			summaryItems.append(createSummaryItem("subclass", "📚", classData.subclassTitle || "Subclass", {required: true}));

			const subclassContent = this._renderSubclassSelectionCompact(classData, async (/** @type {*} */ subclass) => {
				subclass = CharacterSheetClassUtils.resolveFullSubclass(subclass, classData) || subclass;
				if (selectedSubclass !== subclass) {
					selectedSubclassChoice = null;
					subclassContent.querySelector(".charsheet__levelup-named-subclass-choice")?.remove();
				}
				selectedSubclass = subclass;
				currentFeatures = CharacterSheetClassUtils.getLevelFeatures(classData, newLevel, subclass, this._page.getClassFeatures(), this._page.getSubclassFeatures());

				// Recompute optional-feature gains now that the subclass is known, so its
				// optionalfeatureProgression (e.g. Arcane Archer "Arcane Shots") surfaces a
				// picker. This fully replaces the array (CTM augmentation below re-applies),
				// avoiding duplicate gains across repeated subclass selections.
				optionalFeatureGains = CharacterSheetClassUtils.getOptionalFeatureGains(classData, classEntry.level, newLevel, this._state, subclass);

				// Update dependent sections
				featureOptionGroups = CharacterSheetClassUtils.getFeatureOptionsForLevel(currentFeatures, newLevel, this._page.getClassFeatures())
					.filter((/** @type {*} */ optGroup) => !optGroup.options.every((/** @type {*} */ opt) => opt.type === "optionalfeature"));
				// Selections keyed to the previous subclass's groups no longer apply.
				selectedFeatureOptions = {};
				buildFeatOptionsSection?.();
				expertiseGrants = CharacterSheetClassUtils.getExpertiseGrantsForLevel(currentFeatures);
				languageGrants = CharacterSheetClassUtils.getLanguageGrantsForLevel(currentFeatures);

				// Detect subclass-granted combat traditions (e.g. Mercy → Sanguine Knot)
				const grantedTraditions = CharacterSheetClassUtils.getSubclassGrantedTraditions(subclass, classEntry.source);
				// Only pre-seed fixed traditions (skip choice-based ones without a code)
				subclassGrantedTraditionCodes = grantedTraditions
					.filter((/** @type {*} */ t) => t.code && !t.choice)
					.map((/** @type {*} */ t) => t.code);
				if (subclassGrantedTraditionCodes.length > 0) {
					// Pre-seed traditions in selectedCombatTraditions
					const existing = selectedCombatTraditions || [];
					const merged = [...new Set([...existing, ...subclassGrantedTraditionCodes])];
					selectedCombatTraditions = merged;
				}

				// Augment optionalFeatureGains with bonus methods from the subclass
				const bonusMethodCount = CharacterSheetClassUtils.getSubclassBonusMethodCount(subclass, classEntry.source);
				if (bonusMethodCount > 0) {
					const ctmGainIdx = optionalFeatureGains.findIndex((/** @type {*} */ g) => g.featureTypes?.some((/** @type {*} */ ft) => ft.startsWith("CTM:")));
					if (ctmGainIdx >= 0) {
						// Existing combat methods gain — add the bonus
						optionalFeatureGains[ctmGainIdx] = {
							...optionalFeatureGains[ctmGainIdx],
							newCount: optionalFeatureGains[ctmGainIdx].newCount + bonusMethodCount,
							totalCount: optionalFeatureGains[ctmGainIdx].totalCount + bonusMethodCount,
							_subclassBonus: bonusMethodCount,
						};
					} else {
						// No base gain at this level — create one for the subclass bonus
						const ctmProg = classData.optionalfeatureProgression?.find(
							(/** @type {*} */ p) => p.featureType?.some((/** @type {*} */ ft) => ft.startsWith("CTM:")),
						);
						if (ctmProg) {
							optionalFeatureGains.push({
								featureTypes: ctmProg.featureType,
								name: ctmProg.name || "Combat Methods",
								currentCount: 0,
								totalCount: bonusMethodCount,
								newCount: bonusMethodCount,
								required: false,
								_subclassBonus: bonusMethodCount,
							});
						}
					}
				}

				// Re-render optional features section if it exists, or create it
				// dynamically if subclass grants bonus methods
				if (optionalFeatureGains.length > 0) {
					// Preserve CTM (combat method) selections across subclass re-renders
					/** @type {Object<string, *>} */ const savedCTM = {};
					for (const [k, v] of Object.entries(selectedOptionalFeatures)) {
						if (k.includes("CTM:")) savedCTM[k] = v;
					}
					selectedOptionalFeatures = {...savedCTM};
					if (accordions.optfeatures) {
						// Re-render existing accordion body
						const body = accordions.optfeatures.el.querySelector(".charsheet__levelup-accordion-body");
						body.innerHTML = "";
						const optContent = this._renderOptionalFeaturesSelection(classData, optionalFeatureGains, createOptFeaturesOnSelect, newLevel, {subclassGrantedTraditionCodes, existingSelections: selectedOptionalFeatures, activeSubclass: selectedSubclass, levelContext: {className: classEntry.name, classSource: classEntry.source, newClassLevel: newLevel}});
						body.append(optContent);
					} else {
						// Create the accordion dynamically (wasn't needed before subclass selection)
						summaryItems.append(createSummaryItem("optfeatures", "✨", "Class Options", {required: true}));
						const optContent = this._renderOptionalFeaturesSelection(classData, optionalFeatureGains, createOptFeaturesOnSelect, newLevel, {subclassGrantedTraditionCodes, existingSelections: selectedOptionalFeatures, activeSubclass: selectedSubclass, levelContext: {className: classEntry.name, classSource: classEntry.source, newClassLevel: newLevel}});
						// Insert after subclass accordion
						const subclassAccordion = accordions.subclass?.el;
						const optAccordion = createAccordion("optfeatures", "✨", "Class Options", optContent, {required: true});
						if (subclassAccordion?.nextSibling) {
							main.insertBefore(optAccordion, subclassAccordion.nextSibling);
						} else {
							main.append(optAccordion);
						}
					}
				}

				// Update summary & accordion
				summaryItemEls.subclass.setStatus(true, subclass.name);
				accordions.subclass.setComplete(true, subclass.shortName || subclass.name);

				// Prompt for any subclass whose data defines a persisted named branch.
				if (CharacterSheetClassUtils.hasNamedSubclassChoice(subclass)) renderBranch(subclassContent, subclass);

				// Re-render known spells section if it exists (subclass may grant additional spell lists)
				if (accordions.knownspells) {
					const body = accordions.knownspells.el.querySelector(".charsheet__levelup-accordion-body");
					body.innerHTML = "";
					const knownAllSpells = this._page.getFilteredSpellData();
					const knownExistingIds = new Set([
						...(this._state.getSpells?.() || []),
						...(this._state.getCantripsKnown?.() || []),
					].map((/** @type {*} */ s) => `${s.name}|${s.source}`));
					const updatedKnownContent = CharacterSheetSpellPicker.renderKnownSpellPicker(/** @type {*} */ ({
						className: classEntry.name,
						classSource: classEntry.source,
						spellCount: knownSpellsGain,
						cantripCount: knownCantripsGain,
						maxSpellLevel: knownMaxSpellLevel,
						allSpells: knownAllSpells,
						knownSpellIds: knownExistingIds,
						getHoverLink: (/** @type {*} */ page, /** @type {*} */ name, /** @type {*} */ source) => CharacterSheetPage.getHoverLink(page, name, source),
						getSpellHoverLink: this._page.buildSpellHoverLinkFn(),
						subclass: selectedSubclass || fullClassSubclassData,
						subclassChoice: selectedSubclassChoice,
						...getKnownSpellListClasses(selectedSubclass || fullClassSubclassData, selectedSubclassChoice),
						onSelect: (/** @type {*} */ spells, /** @type {*} */ cantrips) => {
							selectedKnownSpells = spells;
							selectedKnownCantrips = cantrips;
							// Known spells/cantrips are optional at level-up — always complete.
							const parts = [];
							if (knownSpellsGain > 0) parts.push(`${spells.length}/${knownSpellsGain} spells`);
							if (knownCantripsGain > 0) parts.push(`${cantrips.length}/${knownCantripsGain} cantrips`);
							const allNames = [...cantrips, ...spells].map((/** @type {*} */ s) => s.name).join(", ");
							const summary = allNames || `${parts.join(", ")} — pick later on the Spells tab`;
							summaryItemEls.knownspells.setStatus(true, summary);
							accordions.knownspells.setComplete(true, parts.join(", "));
						},
					}));
					body.append(updatedKnownContent);
					// Clear previous spell selections since the spell list changed,
					// but keep the optional contract: section stays "complete".
					selectedKnownSpells = [];
					selectedKnownCantrips = [];
					const resetParts = [];
					if (knownSpellsGain > 0) resetParts.push(`0/${knownSpellsGain} spells`);
					if (knownCantripsGain > 0) resetParts.push(`0/${knownCantripsGain} cantrips`);
					summaryItemEls.knownspells?.setStatus(true, `${resetParts.join(", ")} — pick later on the Spells tab`);
					accordions.knownspells.setComplete(true, resetParts.join(", "));
				}

				// Update features accordion
				if (accordions.features) {
					const filtered = filterAsiFeatures(currentFeatures);
					const body = accordions.features.el.querySelector(".charsheet__levelup-accordion-body");
					body.innerHTML = "";
					body.append(this._renderFeaturesCompact(filtered));
					accordions.features.setComplete(true, `${filtered.length} feature${filtered.length !== 1 ? "s" : ""}`);
				}

				// Auto-expand next incomplete section
				if (!CharacterSheetClassUtils.hasNamedSubclassChoice(subclass)) expandNextIncomplete();
			});

			main.append(createAccordion("subclass", "📚", `Choose ${classData.subclassTitle || "Subclass"}`, subclassContent, {required: true, startExpanded: true}));
		} else if (!selectedSubclassChoice && CharacterSheetClassUtils.hasNamedSubclassChoice(selectedSubclass || fullClassSubclassData)) {
			const subclass = selectedSubclass || fullClassSubclassData;
			const content = e_({tag: "div"});
			summaryItems.append(createSummaryItem("subclass", "📚", subclass.name, {required: true}));
			main.append(createAccordion("subclass", "📚", subclass.name, content, {required: true}));
			renderBranch(content, subclass);
		}

		// ========== 2. ASI / FEAT SECTION ==========
		if (hasAsi) {
			const asiLabel = improvement?.label || (isBothAsiAndFeat ? "ASI + Feat" : "ASI / Feat");
			summaryItems.append(createSummaryItem("asi", "📈", asiLabel, {required: true}));

			const asiContent = this._renderAsiSelectionCompact(
				(/** @type {*} */ ability, /** @type {*} */ delta) => {
					(/** @type {*} */ (asiChoices))[ability] = ((/** @type {*} */ (asiChoices))[ability] || 0) + delta;
					updateAsiStatus();
				},
				(/** @type {*} */ feat) => {
					selectedFeat = feat;
					updateAsiStatus();
				},
				isBothAsiAndFeat,
				isEpicBoonLevel,
			);

			const updateAsiStatus = () => {
				const totalAsi = Object.values(asiChoices).reduce((/** @type {*} */ sum, /** @type {*} */ v) => sum + v, 0);
				const asiComplete = totalAsi === 2;
				const featComplete = selectedFeat != null;

				let complete = false;
				let summary = "";

				if (isBothAsiAndFeat) {
					complete = asiComplete && featComplete;
					const asiParts = Object.entries(asiChoices).filter(([, v]) => v > 0).map(([k, v]) => `+${v} ${k.toUpperCase()}`);
					summary = asiComplete && featComplete
						? `${asiParts.join(", ")} + ${selectedFeat.name}`
						: asiComplete ? `${asiParts.join(", ")} (+feat)`
							: featComplete ? `+${selectedFeat.name} (+ASI)` : "Incomplete";
				} else if (isEpicBoonLevel) {
					complete = featComplete;
					summary = featComplete ? selectedFeat.name : "Choose a qualifying feat";
				} else if (featComplete) {
					complete = true;
					summary = selectedFeat.name;
				} else if (asiComplete) {
					complete = true;
					const parts = Object.entries(asiChoices).filter(([, v]) => v > 0).map(([k, v]) => `+${v} ${k.toUpperCase()}`);
					summary = parts.join(", ");
				}

				summaryItemEls.asi.setStatus(complete, summary);
				accordions.asi.setComplete(complete, summary);
			};

			main.append(createAccordion("asi", "📈", asiLabel, asiContent, {required: true, startExpanded: !needsSubclass}));
		}

		// ========== 3. OPTIONAL FEATURES (Metamagic, Invocations, etc.) ==========
		const updateOptFeaturesStatus = () => {
			if (!summaryItemEls.optfeatures || !accordions.optfeatures) return;
			let allComplete = true;
			const summaries = [];

			for (const gain of optionalFeatureGains) {
				const featureKey = gain.featureTypes.join("_");
				const selected = selectedOptionalFeatures[featureKey] || [];
				if (selected.length < gain.newCount) {
					allComplete = false;
				} else if (!gain.newCount && !selected.length && gain.replacementCount) {
					summaries.push(`Optional ${gain.replacementLabel || "option"} replacement`);
				} else {
					summaries.push(`${selected.length} ${gain.name}`);
				}
			}

			summaryItemEls.optfeatures.setStatus(allComplete, summaries.join(", ") || "Select options");
			accordions.optfeatures.setComplete(allComplete, summaries.join(", "));
		};

		const createOptFeaturesOnSelect = (/** @type {*} */ featureType, /** @type {*} */ features, /** @type {*} */ meta = null) => {
			selectedOptionalFeatures[featureType] = features;
			if (meta?.combatTraditions?.length) selectedCombatTraditions = [...meta.combatTraditions];
			updateOptFeaturesStatus();
		};

		if (optionalFeatureGains.length) {
			const hasRequiredOptionalFeatureGain = optionalFeatureGains.some((/** @type {*} */ gain) => gain.newCount > 0);
			summaryItems.append(createSummaryItem("optfeatures", "✨", "Class Options", {required: hasRequiredOptionalFeatureGain}));

			// Subclass already known from earlier level — pass it through so the
			// subclass-tradition picker can render for choice-based subclasses.
			const knownActiveSubclass = fullSubclassData || classEntry.subclass || null;
			const optContent = this._renderOptionalFeaturesSelection(classData, optionalFeatureGains, createOptFeaturesOnSelect, newLevel, {activeSubclass: knownActiveSubclass, levelContext: {className: classEntry.name, classSource: classEntry.source, newClassLevel: newLevel}});

			main.append(createAccordion("optfeatures", "✨", "Class Options", optContent, {required: hasRequiredOptionalFeatureGain}));
		}

		// ========== 3b. WEAPON MASTERY (bug #4 — optional) ==========
		if (weaponMasteryGain && weaponMasteryGain.count > 0) {
			summaryItems.append(createSummaryItem("weaponmastery", "🗡️", "Weapon Mastery", {required: false}));

			const updateWeaponMasteryStatus = () => {
				if (!summaryItemEls.weaponmastery || !accordions.weaponmastery) return;
				// Choosing is optional — the section is always "complete" (never blocks submit).
				const summary = selectedWeaponMasteries
					.map((/** @type {*} */ k) => String(k).split("|")[0])
					.join(", ");
				const label = selectedWeaponMasteries.length
					? summary
					: `Optional — ${selectedWeaponMasteries.length}/${weaponMasteryGain.count}`;
				summaryItemEls.weaponmastery.setStatus(true, label);
				accordions.weaponmastery.setComplete(true, `${selectedWeaponMasteries.length}/${weaponMasteryGain.count} chosen`);
			};

			const masteryContent = this._renderWeaponMasteryLevelUp(weaponMasteryGain, selectedWeaponMasteries, updateWeaponMasteryStatus);
			main.append(createAccordion("weaponmastery", "🗡️", "Weapon Mastery", masteryContent, {required: false}));
			updateWeaponMasteryStatus();
		}

		// ========== 4. FEATURE OPTIONS (Specialties, etc.) ==========
		{
			const updateFeatOptionsStatus = () => {
				let allComplete = true;
				const summaries = [];

				// Count available options (not already chosen)
				const existingFeatures = this._state.getFeatures?.() || [];
				const existingFeatureNames = new Set(existingFeatures.map((/** @type {*} */ f) => f.name));

				for (const optGroup of featureOptionGroups) {
					const featureKey = `${optGroup.featureName}_${optGroup.featureSource || ""}`;
					const selected = selectedFeatureOptions[featureKey] || [];

					const availableCount = optGroup.options.filter((/** @type {*} */ opt) => {
						if (!existingFeatureNames.has(opt.name)) return true;
						if (opt.type === "classFeature" && opt.ref) {
							const parts = opt.ref.split("|");
							const classFeatures = this._page.getClassFeatures();
							const fullOpt = classFeatures.find((/** @type {*} */ f) => f.name === parts[0] && f.className === parts[1] && f.source === parts[2]);
							if (fullOpt?.entries) {
								const text = JSON.stringify(fullOpt.entries).toLowerCase();
								return text.includes("multiple times") || text.includes("chosen again");
							}
						}
						return false;
					}).length;

					const requiredCount = Math.min(optGroup.count, availableCount);
					if (requiredCount > 0 && selected.length < requiredCount) {
						allComplete = false;
					} else if (selected.length > 0) {
						summaries.push(selected.map((/** @type {*} */ o) => o.name).join(", "));
					}
				}

				summaryItemEls.featoptions.setStatus(allComplete, summaries.join("; ") || "Select options");
				accordions.featoptions.setComplete(allComplete, summaries.length ? `${summaries.length} chosen` : "");
			};

			// Built as a closure rather than a one-shot `if`, so the subclass-selection
			// callback can rebuild it. A subclass chosen *inside* this wizard can introduce
			// feature-option groups that did not exist when the modal first rendered — e.g.
			// BH2022 Profane Soul's "Otherworldly Patron". Previously such a group existed
			// only in the Finish validator, which refused to close the wizard while pointing
			// at an accordion that was never created, leaving the character permanently
			// unlevelable while the summary still read "Ready to level up!". See CS-BUG-157.
			//
			// (This comment previously named Pact Magic's two-attribute `abilityDc` as the
			// example and called it "a real Intelligence/Wisdom choice". The feature text
			// says otherwise — the ability is fixed at level 1 by Hunter's Bane — and the
			// prompt was inert. That is CS-BUG-161, and the group is no longer produced.)
			buildFeatOptionsSection = () => {
				if (!featureOptionGroups.length) return;

				const featOptContent = this._renderFeatureOptionsSelection(featureOptionGroups, (/** @type {*} */ featureKey, /** @type {*} */ options) => {
					selectedFeatureOptions[featureKey] = options;
					updateFeatOptionsStatus();
				});

				if (accordions.featoptions) {
					const body = accordions.featoptions.el.querySelector(".charsheet__levelup-accordion-body");
					body.innerHTML = "";
					body.append(featOptContent);
				} else {
					summaryItems.append(createSummaryItem("featoptions", "🎯", "Feature Choices", {required: true}));
					const featOptAccordion = createAccordion("featoptions", "🎯", "Feature Choices", featOptContent, {required: true});
					// Keep the wizard's section order when created late: sit beside the
					// Class Options step, falling back to the subclass step.
					const anchor = accordions.optfeatures?.el || accordions.subclass?.el;
					if (anchor?.nextSibling) main.insertBefore(featOptAccordion, anchor.nextSibling);
					else if (anchor) main.append(featOptAccordion);
					else main.append(featOptAccordion);
				}

				updateFeatOptionsStatus();
			};

			buildFeatOptionsSection();
		}

		// ========== 4b. CLASS FEAT PROGRESSION (Fighting Style, etc.) ==========
		// Class-level `featProgression` picks (2024/TGTT Fighting Style at L2, …). Reuses the
		// same feat-progression picker UI as optional-feature feat grants; Epic Boon is excluded
		// by the detection helper, so it never collides with the ASI / Epic Boon section.
		if (classFeatProgressionGains.length) {
			const classFeatsLabel = classFeatProgressionGains.length === 1 ? classFeatProgressionGains[0].progressionName : "Class Feats";
			summaryItems.append(createSummaryItem("classfeats", "⚔️", classFeatsLabel, {required: true}));

			const classFeatsContent = e_({tag: "div", clazz: "charsheet__levelup-classfeats"});

			const updateClassFeatsStatus = () => {
				if (!summaryItemEls.classfeats || !accordions.classfeats) return;
				let allComplete = true;
				/** @type {string[]} */ const names = [];
				for (const opt of selectedClassFeatProgression) {
					for (const slot of opt._progressionFeats) {
						if (!slot) continue;
						if (!slot.feat) allComplete = false;
						else names.push(slot.feat.name);
					}
				}
				summaryItemEls.classfeats.setStatus(allComplete, names.join(", ") || "Select feat");
				accordions.classfeats.setComplete(allComplete, names.join(", "));
			};

			selectedClassFeatProgression = classFeatProgressionGains.map((/** @type {*} */ gain) => {
				const opt = {
					id: CryptUtil.uid(),
					name: gain.progressionName,
					source: classEntry.source,
					_isClassFeatProgression: true,
					_progressionFeats: /** @type {*[]} */ ([]),
				};
				const picksContainer = e_({tag: "div", clazz: "mb-2"});
				this._renderOptFeatureFeatProgressionPicker(
					opt,
					[{progressionName: gain.progressionName, category: gain.category, count: gain.count}],
					picksContainer,
				);
				// Status updates when a feat is (de)selected. The picker's own change handler
				// runs first (it sets `slot.feat`), so reading state here is safe.
				picksContainer.querySelectorAll("select").forEach((/** @type {*} */ sel) => sel.addEventListener("change", updateClassFeatsStatus));
				classFeatsContent.append(picksContainer);
				return opt;
			});

			main.append(createAccordion("classfeats", "⚔️", classFeatsLabel, classFeatsContent, {required: true}));
			updateClassFeatsStatus();
		}

		// ========== 5. EXPERTISE ==========
		if (expertiseGrants.length) {
			summaryItems.append(createSummaryItem("expertise", "⭐", "Expertise", {required: true}));

			const expertiseContent = this._renderExpertiseSelectionForLevelUp(expertiseGrants, (/** @type {*} */ featureKey, /** @type {*} */ skills) => {
				selectedExpertise[featureKey] = skills;
				updateExpertiseStatus();
			});

			const updateExpertiseStatus = () => {
				let allComplete = true;
				const allSkills = [];

				for (const grant of expertiseGrants) {
					const selected = selectedExpertise[grant.featureName] || [];
					// Fixed skills are always complete
					if (grant.fixedSkills?.length > 0) {
						allSkills.push(...grant.fixedSkills.map((/** @type {*} */ s) => s.toTitleCase()));
						continue;
					}
					if (selected.length < grant.count) allComplete = false;
					allSkills.push(...selected);
				}

				summaryItemEls.expertise.setStatus(allComplete, allSkills.join(", ") || "Select skills");
				accordions.expertise.setComplete(allComplete, allSkills.join(", "));
			};

			main.append(createAccordion("expertise", "⭐", "Expertise", expertiseContent, {required: true}));

			// Run initial status update for any pre-populated fixed skills
			updateExpertiseStatus();
		}

		// ========== 6. LANGUAGES ==========
		if (languageGrants.length) {
			summaryItems.append(createSummaryItem("languages", "🗣️", "Languages", {required: true}));

			const langContent = this._renderLanguageSelectionForLevelUp(languageGrants, (/** @type {*} */ featureKey, /** @type {*} */ languages) => {
				selectedLanguages[featureKey] = languages;
				updateLanguageStatus();
			});

			const updateLanguageStatus = () => {
				let allComplete = true;
				const allLangs = [];

				for (const grant of languageGrants) {
					const selected = selectedLanguages[grant.featureName] || [];
					if (selected.length < grant.count) allComplete = false;
					allLangs.push(...selected);
				}

				summaryItemEls.languages.setStatus(allComplete, allLangs.join(", ") || "Select languages");
				accordions.languages.setComplete(allComplete, allLangs.join(", "));
			};

			main.append(createAccordion("languages", "🗣️", "Languages", langContent, {required: true}));
		}

		// ========== 6b. FORKED TONGUE (Illrigger level 9) ==========
		if (forkedTongueGrant.count > 0) {
			summaryItems.append(createSummaryItem("forkedTongue", "👅", "Forked Tongue", {required: true}));

			const ftContent = this._renderForkedTongueLevelUpSelection((/** @type {*} */ lang) => {
				forkedTongueLevelUpPick = lang || null;
				const label = forkedTongueLevelUpPick || "Select language";
				summaryItemEls.forkedTongue.setStatus(!!forkedTongueLevelUpPick, label);
				accordions.forkedTongue.setComplete(!!forkedTongueLevelUpPick, forkedTongueLevelUpPick || "");
				if (forkedTongueLevelUpPick) expandNextIncomplete();
			});

			main.append(createAccordion("forkedTongue", "👅", "Forked Tongue", ftContent, {required: true}));
		}

		// ========== 7. SCHOLAR EXPERTISE (Wizard) ==========
		if (needsScholarChoice) {
			summaryItems.append(createSummaryItem("scholar", "📖", "Scholar", {required: true}));

			const scholarContent = this._renderScholarExpertiseSelection((/** @type {*} */ skill) => {
				selectedScholarSkill = skill;
				summaryItemEls.scholar.setStatus(true, skill);
				accordions.scholar.setComplete(true, skill);
				expandNextIncomplete();
			});

			main.append(createAccordion("scholar", "📖", "Scholar Expertise", scholarContent, {required: true}));
		}

		// ========== 7b. SPELL SWAP (Known-casters only) ==========
		/** @type {*} */ let stagedSpellSwap = null; // {oldSpell, newSpell}
		const spellSwapCount = CharacterSheetClassUtils.getSpellSwapCount(classEntry.name, classEntry.source, newLevel);
		if (spellSwapCount > 0) {
			summaryItems.append(createSummaryItem("spellswap", "🔄", "Swap Spell", {required: false}));

			const swapContent = this._renderSpellSwapSection({
				classEntry,
				newLevel,
				knownMaxSpellLevel: CharacterSheetClassUtils.getMaxSpellLevelFromProgression(classData?.casterProgression, newLevel),
				selectedSubclass: () => selectedSubclass || fullClassSubclassData,
				selectedSubclassChoice: () => selectedSubclassChoice,
				onSwap: (/** @type {*} */ oldSpell, /** @type {*} */ newSpell) => {
					stagedSpellSwap = oldSpell && newSpell ? {oldSpell, newSpell} : null;
					const summary = stagedSpellSwap
						? `${oldSpell.name} → ${newSpell.name}`
						: "No swap";
					summaryItemEls.spellswap.setStatus(true, summary);
					accordions.spellswap.setComplete(true, summary);
				},
			});

			main.append(createAccordion("spellswap", "🔄", "Swap Spell (Optional)", swapContent, {required: false}));
		}

		// ========== 8. WIZARD SPELLBOOK ==========
		if (isWizard) {
			summaryItems.append(createSummaryItem("spellbook", "📕", "Spellbook", {required: false}));

			const allSpells = this._page.getFilteredSpellData();
			const knownSpellIds = new Set((this._state.getSpells?.() || []).map((/** @type {*} */ s) => `${s.name}|${s.source}`));

			const spellbookContent = CharacterSheetSpellPicker.renderWizardSpellbookPicker(/** @type {*} */ ({
				spellCount: wizardSpellCount,
				maxSpellLevel,
				allSpells,
				knownSpellIds,
				className: classEntry.name,
				subclass: selectedSubclass || fullClassSubclassData,
				getHoverLink: (/** @type {*} */ page, /** @type {*} */ name, /** @type {*} */ source) => CharacterSheetPage.getHoverLink(page, name, source),
				getSpellHoverLink: this._page.buildSpellHoverLinkFn(),
				onSelect: (/** @type {*} */ spells) => {
					selectedSpellbookSpells = spells;
					rerenderWizardCapstones?.();
					// Spellbook picks are optional at level-up — always report complete
					// so the accordion + summary stop flagging partial selections as red.
					const summary = spells.length > 0 ? spells.map((/** @type {*} */ s) => s.name).join(", ") : "None — pick later on the Spells tab";
					summaryItemEls.spellbook.setStatus(true, summary);
					accordions.spellbook.setComplete(true, `${spells.length}/${wizardSpellCount} spells`);
				},
			}));

			main.append(createAccordion("spellbook", "📕", `Spellbook (+${wizardSpellCount} Spells, optional)`, spellbookContent, {required: false}));
			// Initial state: optional section starts "complete" with no picks.
			summaryItemEls.spellbook.setStatus(true, "None — pick later on the Spells tab");
			accordions.spellbook.setComplete(true, `0/${wizardSpellCount} spells`);
		}

		const wizardCapstoneHost = e_({tag: "div"});
		rerenderWizardCapstones = () => {
			wizardCapstoneHost.innerHTML = "";
			const stagedSpellbook = [
				...this._state.getSpells(),
				...selectedSpellbookSpells.map(spell => CharacterSheetClassUtils.buildSpellStateObject(spell, {
					sourceFeature: "Wizard Spellbook",
					sourceClass: "Wizard",
					inSpellbook: true,
				})),
			];
			const uniqueSpellbook = stagedSpellbook.filter((spell, ix, arr) => arr.findIndex(it => `${it.name}|${it.source}` === `${spell.name}|${spell.source}`) === ix);
			if (isWizard && newLevel === 18) {
				const candidates = uniqueSpellbook.filter(spell =>
					[1, 2].includes(spell.level)
					&& spell.sourceClass?.toLowerCase() === "wizard"
					&& (spell.inSpellbook || spell.sourceFeature === "Wizard Spellbook")
					&& (!isWizard2024 || CharacterSheetClassUtils.spellHasActionCastingTime(spell)),
				);
				wizardCapstoneHost.append(CharacterSheetSpellPicker.renderFixedSpellPicker({
					title: "Spell Mastery",
					description: `${isWizard2024 ? "Choose action-casting-time" : "Choose"} level 1 and level 2 Wizard spells from your spellbook.`,
					slots: [{level: 1, label: "Level 1 Mastery"}, {level: 2, label: "Level 2 Mastery"}],
					spells: candidates,
					preSelectedSpells: selectedSpellMasterySpells,
					onSelect: spells => {
						selectedSpellMasterySpells = spells;
						const complete = spells.length === 2 && new Set(spells.map(s => s.level)).size === 2;
						const label = spells.map(s => s.name).join(", ") || "Select two spells";
						summaryItemEls.spellmastery.setStatus(complete, label);
						accordions.spellmastery.setComplete(complete, label);
					},
				}));
			}
			if (isWizard && newLevel === 20) {
				const candidates = uniqueSpellbook.filter(spell =>
					spell.level === 3
					&& spell.sourceClass?.toLowerCase() === "wizard"
					&& (spell.inSpellbook || spell.sourceFeature === "Wizard Spellbook"),
				);
				wizardCapstoneHost.append(CharacterSheetSpellPicker.renderFixedSpellPicker({
					title: "Signature Spells",
					description: "Choose two different level 3 Wizard spells from your spellbook.",
					slots: [{level: 3, label: "First Signature Spell"}, {level: 3, label: "Second Signature Spell"}],
					spells: candidates,
					preSelectedSpells: selectedSignatureSpells,
					onSelect: spells => {
						selectedSignatureSpells = spells;
						const complete = spells.length === 2 && new Set(spells.map(s => `${s.name}|${s.source}`)).size === 2;
						const label = spells.map(s => s.name).join(", ") || "Select two spells";
						summaryItemEls.signaturespells.setStatus(complete, label);
						accordions.signaturespells.setComplete(complete, label);
					},
				}));
			}
		};

		if (isWizard && newLevel === 18) {
			summaryItems.append(createSummaryItem("spellmastery", "✨", "Spell Mastery", {required: true}));
			main.append(createAccordion("spellmastery", "✨", "Spell Mastery", wizardCapstoneHost, {required: true}));
		}

		if (isWizard && newLevel === 20) {
			summaryItems.append(createSummaryItem("signaturespells", "🌟", "Signature Spells", {required: true}));
			main.append(createAccordion("signaturespells", "🌟", "Signature Spells", wizardCapstoneHost, {required: true}));
		}
		rerenderWizardCapstones();

		// ========== 8b. KNOWN SPELLS (Sorcerer, Bard, Ranger, Warlock, etc.) ==========
		if (isKnownCaster && (knownSpellsGain > 0 || knownCantripsGain > 0)) {
			const totalGain = knownSpellsGain + knownCantripsGain;
			summaryItems.append(createSummaryItem("knownspells", "✨", "Spells Known", {required: false}));

			const knownAllSpells = this._page.getFilteredSpellData();
			const knownExistingIds = new Set([
				...(this._state.getSpells?.() || []),
				...(this._state.getCantripsKnown?.() || []),
			].map((/** @type {*} */ s) => `${s.name}|${s.source}`));

			const knownSpellsContent = CharacterSheetSpellPicker.renderKnownSpellPicker(/** @type {*} */ ({
				className: classEntry.name,
				classSource: classEntry.source,
				spellCount: knownSpellsGain,
				cantripCount: knownCantripsGain,
				maxSpellLevel: knownMaxSpellLevel,
				allSpells: knownAllSpells,
				knownSpellIds: knownExistingIds,
				getHoverLink: (/** @type {*} */ page, /** @type {*} */ name, /** @type {*} */ source) => CharacterSheetPage.getHoverLink(page, name, source),
				getSpellHoverLink: this._page.buildSpellHoverLinkFn(),
				subclass: selectedSubclass || fullClassSubclassData,
				subclassChoice: selectedSubclassChoice,
				...getKnownSpellListClasses(selectedSubclass || fullClassSubclassData, selectedSubclassChoice),
				onSelect: (/** @type {*} */ spells, /** @type {*} */ cantrips) => {
					selectedKnownSpells = spells;
					selectedKnownCantrips = cantrips;
					// Known spells/cantrips are optional at level-up — always complete.
					const parts = [];
					if (knownSpellsGain > 0) parts.push(`${spells.length}/${knownSpellsGain} spells`);
					if (knownCantripsGain > 0) parts.push(`${cantrips.length}/${knownCantripsGain} cantrips`);
					const allNames = [...cantrips, ...spells].map((/** @type {*} */ s) => s.name).join(", ");
					const summary = allNames || `${parts.join(", ")} — pick later on the Spells tab`;
					summaryItemEls.knownspells.setStatus(true, summary);
					accordions.knownspells.setComplete(true, parts.join(", "));
				},
			}));

			const sectionLabel = [];
			if (knownSpellsGain > 0) sectionLabel.push(`+${knownSpellsGain} Spell${knownSpellsGain !== 1 ? "s" : ""}`);
			if (knownCantripsGain > 0) sectionLabel.push(`+${knownCantripsGain} Cantrip${knownCantripsGain !== 1 ? "s" : ""}`);
			main.append(createAccordion("knownspells", "✨", `Spells Known (${sectionLabel.join(", ")}, optional)`, knownSpellsContent, {required: false}));
			// Initial state: optional section starts "complete" with no picks.
			const knownInitialParts = [];
			if (knownSpellsGain > 0) knownInitialParts.push(`0/${knownSpellsGain} spells`);
			if (knownCantripsGain > 0) knownInitialParts.push(`0/${knownCantripsGain} cantrips`);
			summaryItemEls.knownspells.setStatus(true, `${knownInitialParts.join(", ")} — pick later on the Spells tab`);
			accordions.knownspells.setComplete(true, knownInitialParts.join(", "));
		}

		// ========== 8c. PREPARED SPELLS ==========
		if (isPreparedCaster && (preparedSpellsGain > 0 || preparedCantripsGain > 0)) {
			const totalGain = preparedSpellsGain + preparedCantripsGain;
			summaryItems.append(createSummaryItem("preparedspells", "✨", "Prepared Spells", {required: false}));

			const prepAllSpells = this._page.getFilteredSpellData();
			const prepExistingIds = new Set([
				...(this._state.getSpells?.() || []),
				...(this._state.getCantripsKnown?.() || []),
				...(this._state.getPreparedSpells?.() || []),
			].map((/** @type {*} */ s) => `${s.name}|${s.source}`));

			const preparedContent = CharacterSheetSpellPicker.renderKnownSpellPicker(/** @type {*} */ ({
				className: classEntry.name,
				classSource: classEntry.source,
				spellCount: preparedSpellsGain,
				cantripCount: preparedCantripsGain,
				maxSpellLevel: preparedMaxSpellLevel,
				allSpells: prepAllSpells,
				knownSpellIds: prepExistingIds,
				getHoverLink: (/** @type {*} */ page, /** @type {*} */ name, /** @type {*} */ source) => CharacterSheetPage.getHoverLink(page, name, source),
				getSpellHoverLink: this._page.buildSpellHoverLinkFn(),
				subclass: selectedSubclass || fullClassSubclassData,
				subclassChoice: selectedSubclassChoice,
				additionalClassNames: CharacterSheetClassUtils.getAdditionalSpellListClasses({
					className: classEntry.name,
					subclass: selectedSubclass || fullClassSubclassData,
					subclassChoice: selectedSubclassChoice,
				}),
				onSelect: (/** @type {*} */ spells, /** @type {*} */ cantrips) => {
					selectedPreparedSpells = spells;
					selectedPreparedCantrips = cantrips;
					// Prepared spells/cantrips are optional at level-up — always complete.
					const parts = [];
					if (preparedSpellsGain > 0) parts.push(`${spells.length}/${preparedSpellsGain} spells`);
					if (preparedCantripsGain > 0) parts.push(`${cantrips.length}/${preparedCantripsGain} cantrips`);
					const allNames = [...cantrips, ...spells].map((/** @type {*} */ s) => s.name).join(", ");
					const summary = allNames || `${parts.join(", ")} — pick later on the Spells tab`;
					summaryItemEls.preparedspells.setStatus(true, summary);
					accordions.preparedspells.setComplete(true, parts.join(", "));
				},
			}));

			const sectionLabel = [];
			if (preparedSpellsGain > 0) sectionLabel.push(`+${preparedSpellsGain} Spell${preparedSpellsGain !== 1 ? "s" : ""}`);
			if (preparedCantripsGain > 0) sectionLabel.push(`+${preparedCantripsGain} Cantrip${preparedCantripsGain !== 1 ? "s" : ""}`);
			main.append(createAccordion("preparedspells", "✨", `Prepared Spells (${sectionLabel.join(", ")}, optional)`, preparedContent, {required: false}));
			// Initial state: optional section starts "complete" with no picks.
			const prepInitialParts = [];
			if (preparedSpellsGain > 0) prepInitialParts.push(`0/${preparedSpellsGain} spells`);
			if (preparedCantripsGain > 0) prepInitialParts.push(`0/${preparedCantripsGain} cantrips`);
			summaryItemEls.preparedspells.setStatus(true, `${prepInitialParts.join(", ")} — pick later on the Spells tab`);
			accordions.preparedspells.setComplete(true, prepInitialParts.join(", "));
		}

		// ========== 9. NEW FEATURES (Info Only) ==========
		const filteredFeatures = filterAsiFeatures(currentFeatures);
		if (filteredFeatures.length) {
			summaryItems.append(createSummaryItem("features", "⭐", "New Features", {required: false}));

			const featuresContent = this._renderFeaturesCompact(filteredFeatures);
			main.append(createAccordion("features", "⭐", `New Features (${filteredFeatures.length})`, featuresContent, {required: false}));

			summaryItemEls.features.setStatus(true, `${filteredFeatures.length} feature${filteredFeatures.length !== 1 ? "s" : ""}`);
			accordions.features.setComplete(true, `${filteredFeatures.length} gained`);
		}

		// ========== 10. HP ==========
		summaryItems.append(createSummaryItem("hp", "❤️", "Hit Points", {required: false}));

		const hitDie = CharacterSheetClassUtils.getClassHitDie(classData);
		const hpContent = e_({outer: `
			<div class="charsheet__levelup-hp">
				<label class="ve-flex-v-center">
					<input type="radio" name="hp-method-wizard" value="average" checked class="mr-2" data-testid="levelup-hp-average">
					<span data-hp="average"></span>
				</label>
				<label class="ve-flex-v-center">
					<input type="radio" name="hp-method-wizard" value="roll" class="mr-2" data-testid="levelup-hp-roll">
					<span data-hp="roll"></span>
				</label>
			</div>
		`});

		hpContent.addEventListener("change", (/** @type {*} */ event) => {
			hpMethod = event.target.value;
		});

		main.append(createAccordion("hp", "❤️", "Hit Points", hpContent, {required: false}));
		const updateHp = state => {
			const {average, formula} = this._getHpTerms(state, hitDie, draft.hpRollDie);
			hpContent.querySelector("[data-hp=average]").textContent = `Take average: ${average} HP`;
			hpContent.querySelector("[data-hp=roll]").textContent = `Roll: ${formula}`;
			const label = hpMethod === "average" ? `${average >= 0 ? "+" : ""}${average} (avg)` : formula;
			summaryItemEls.hp.setStatus(true, label);
			accordions.hp.setComplete(true, label);
		};
		updateHp(this._state);

		// ========== EXPAND FIRST INCOMPLETE ==========
		const expandNextIncomplete = () => {
			const firstIncomplete = Object.entries(accordions).find(([id, acc]) => acc.required && !acc.el.classList.contains("completed"));
			if (firstIncomplete) {
				main.querySelectorAll(".charsheet__levelup-accordion").forEach((/** @type {*} */ el) => el.classList.remove("expanded"));
				firstIncomplete[1].el.classList.add("expanded");
				updateActiveSummary(firstIncomplete[0]);
			}
		};

		// Initial expand
		if (!needsSubclass) expandNextIncomplete();
		updateProgress();

		// ========== FOOTER BUTTONS ==========
		const footer = ee`
			<div class="ve-flex-v-center ve-flex-h-right charsheet__levelup-footer">
				<button class="ve-btn ve-btn-default mr-2" data-testid="levelup-cancel">Cancel</button>
				<button class="ve-btn ve-btn-primary ve-btn-lg" data-testid="levelup-finish">
					<span class="glyphicon glyphicon-arrow-up"></span> Level Up to ${newLevel}
				</button>
			</div>
		`;
		modalFooter.append(footer);

		const getSelections = () => ({
			classData,
			classEntry,
			newLevel,
			asiChoices: main.querySelector("[name=asi-type][value=feat]:checked")
				? null : Object.fromEntries(Object.entries(asiChoices).filter(([, value]) => value)),
			selectedFeat,
			selectedSubclass,
			selectedSubclassChoice,
			selectedOptionalFeatures,
			selectedCombatTraditions,
			selectedWeaponMasteries,
			selectedFeatureOptions,
			selectedClassFeatProgression,
			selectedExpertise,
			selectedLanguages,
			languageGrants,
			forkedTongueLevelUpPick,
			selectedScholarSkill,
			selectedSpellbookSpells,
			selectedSpellMasterySpells,
			selectedSignatureSpells,
			selectedArtificerPlanDecisions,
			selectedKnownSpells,
			selectedKnownCantrips,
			selectedPreparedSpells,
			selectedPreparedCantrips,
			stagedSpellSwap,
			newFeatures: currentFeatures,
			hpMethod,
		});
		const reviewHost = e_({tag: "div", clazz: "charsheet__levelup-review"});
		footer.prepend(reviewHost);
		const finish = footer.querySelector(".ve-btn-primary");
		this._bindLevelReview({draft, reviewHost, getSelections, body: main, updateHp});

		const missing = (id, message, selector = null) => {
			JqueryUtil.doToast({type: "warning", content: e_({tag: "span", txt: message})});
			const section = accordions[id]?.el;
			if (!section) return;
			section.classList.add("expanded");
			updateActiveSummary(id);
			section.scrollIntoView({block: "nearest"});
			CharacterSheetModal.focusFirst(section, {preferSelector: selector});
		};
		footer.querySelector(".ve-btn-default").addEventListener("click", () => doClose(false));
		finish.addEventListener("click", async () => {
			if (draft.busy || draft.closed || draft.committed) return;
			if (!draft.context.isCurrent()) {
				JqueryUtil.doToast({type: "warning", content: "The character changed. Reopen Level Up."});
				return;
			}
			// ========== VALIDATION ==========
			const selectedPlanById = new Map((selectedArtificerPlanDecisions || []).map(decision => [decision.opportunityId, decision.selection]));
			const missingRequiredPlan = artificerPlanOpportunities.find(opportunity =>
				opportunity.required && !selectedPlanById.get(opportunity.opportunityId),
			);
			if (missingRequiredPlan) {
				return missing("artificer-plans", "Choose every required Replicate Magic Item plan before leveling up.");
			}
			if (needsSubclass && !selectedSubclass) {
				return missing("subclass", "Please select a subclass.");
			}

			const choiceSubclass = selectedSubclass || fullClassSubclassData;
			if (CharacterSheetClassUtils.hasNamedSubclassChoice(choiceSubclass) && !CharacterSheetClassUtils.normalizeSubclassChoice(selectedSubclassChoice)) {
				const choiceOptions = CharacterSheetClassUtils.getNamedSubclassChoiceOptions(choiceSubclass);
				const prompt = CharacterSheetClassUtils.getNamedSubclassChoicePrompt(choiceSubclass);
				if (!choiceOptions.length) {
					JqueryUtil.doToast({type: "warning", content: "This subclass is missing its choice options."});
					return;
				}
				return missing("subclass", `Choose ${prompt?.title || "a subclass path"} in the Subclass section before finishing.`, ".charsheet__levelup-named-subclass-choice select");
			}

			if (hasAsi) {
				const totalAsi = Object.values(asiChoices).reduce((/** @type {*} */ sum, /** @type {*} */ v) => sum + v, 0);
				if (isBothAsiAndFeat) {
					if (totalAsi !== 2) {
						return missing("asi", "Please allocate all ability score points (2 total).", ".asi-plus");
					}
					if (!selectedFeat) {
						return missing("asi", "Please select a feat (Thelemar: ASI + Feat at level 4).", "#asi-feats-container input");
					}
				} else if (isEpicBoonLevel && !selectedFeat) {
					return missing("asi", "Please select an Epic Boon or another feat whose prerequisites you meet.", "#asi-feats-container input");
				} else if (!selectedFeat && main.querySelector("[name=asi-type][value=feat]:checked")) {
					return missing("asi", "Please select a feat.", "#asi-feats-container input");
				} else if (!selectedFeat && totalAsi !== 2) {
					return missing("asi", "Please allocate all ability score points or select a feat.", ".asi-plus");
				}
			}
			if (selectedFeat && !CharacterSheetClassUtils.isFeatChoiceSpecComplete(selectedFeat, null, {state: this._state, page: this._page})) {
				return missing("asi", `Please complete all choices for ${selectedFeat.name}.`, ".charsheet__levelup-feat-choices :is(input,button,select)");
			}

			for (const gain of optionalFeatureGains) {
				const featureKey = gain.featureTypes.join("_");
				const selected = selectedOptionalFeatures[featureKey] || [];
				if (selected.length < gain.newCount) {
					return missing("optfeatures", `Please select ${gain.newCount} ${gain.name}.`);
				}
			}

			// Weapon mastery (bug #4): choosing is OPTIONAL — never block submit when the
			// user has selected fewer than the available slots. They can pick the rest after
			// a Long Rest. Existing masteries are pre-seeded and shown checked, and the apply
			// path persists whatever is selected (including an unchanged/empty set).

			// Feature options validation
			const existingFeatures = this._state.getFeatures?.() || [];
			const existingFeatureNames = new Set(existingFeatures.map((/** @type {*} */ f) => f.name));

			for (const optGroup of featureOptionGroups) {
				const featureKey = `${optGroup.featureName}_${optGroup.featureSource || ""}`;
				const selected = selectedFeatureOptions[featureKey] || [];

				const availableCount = optGroup.options.filter((/** @type {*} */ opt) => {
					if (!existingFeatureNames.has(opt.name)) return true;
					if (opt.type === "classFeature" && opt.ref) {
						const parts = opt.ref.split("|");
						const classFeatures = this._page.getClassFeatures();
						const fullOpt = classFeatures.find((/** @type {*} */ f) => f.name === parts[0] && f.className === parts[1] && f.source === parts[2]);
						if (fullOpt?.entries) {
							const text = JSON.stringify(fullOpt.entries).toLowerCase();
							return text.includes("multiple times") || text.includes("chosen again");
						}
					}
					return false;
				}).length;

				const requiredCount = Math.min(optGroup.count, availableCount);
				if (requiredCount > 0 && selected.length < requiredCount) {
					return missing("featoptions", `Please select ${requiredCount} option(s) for ${optGroup.featureName}.`);
				}
			}

			for (const grant of expertiseGrants) {
				// Skip validation for fixed expertise (auto-populated)
				if (grant.fixedSkills?.length > 0) continue;

				const selected = selectedExpertise[grant.featureName] || [];
				if (selected.length < grant.count) {
					return missing("expertise", `Please select ${grant.count} skill(s) for expertise.`);
				}
			}

			for (const grant of languageGrants) {
				const selected = selectedLanguages[grant.featureName] || [];
				if (selected.length < grant.count) {
					return missing("languages", `Please select ${grant.count} language(s).`);
				}
			}

			if (forkedTongueGrant.count > 0 && !forkedTongueLevelUpPick) {
				return missing("forkedTongue", "Please choose a language for Forked Tongue.");
			}

			if (needsScholarChoice && !selectedScholarSkill) {
				return missing("scholar", "Please select a skill for Scholar expertise.");
			}

			// Spell selections are intentionally optional at level-up: whatever the
			// player picked is applied, and any remaining unspent spell/cantrip
			// slots can be filled later from the Spells tab. We deliberately do not
			// gate Apply on under-filled spell pools.

			// Bug 8: gate Apply on optional-feature feat-progression picks
			// (e.g. an invocation that grants an Origin Feat must have its feat selected
			// AND its sub-choices filled before the level-up can proceed).
			const progressionValidation = this._validateOptFeatureFeatProgressionPicks(selectedOptionalFeatures);
			if (!progressionValidation.valid) {
				const detail = progressionValidation.missing
					.map(m => `• ${m.optName}: ${m.slot}`)
					.join(" ");
				return missing("optfeatures", `Some optional features still need a feat selection: ${detail}`);
			}

			// Class-level featProgression picks (Fighting Style, …): same gate, reusing the
			// shared validator (each synthetic opt carries `name` + `_progressionFeats`).
			if (selectedClassFeatProgression.length) {
				const classProgValidation = this._validateOptFeatureFeatProgressionPicks({classFeats: selectedClassFeatProgression});
				if (!classProgValidation.valid) {
					const detail = classProgValidation.missing
						.map(m => `• ${m.optName}: ${m.slot}`)
						.join(" ");
					return missing("classfeats", `Please finish your feat selection: ${detail}`);
				}
			}
			if (isWizard && newLevel === 18 && (selectedSpellMasterySpells.length !== 2 || new Set(selectedSpellMasterySpells.map(s => s.level)).size !== 2)) {
				return missing("spellmastery", "Choose one level 1 and one level 2 spell for Spell Mastery.");
			}
			if (isWizard && newLevel === 20 && (selectedSignatureSpells.length !== 2 || new Set(selectedSignatureSpells.map(s => `${s.name}|${s.source}`)).size !== 2)) {
				return missing("signaturespells", "Choose two different level 3 Signature Spells.");
			}

			// ========== APPLY LEVEL UP ==========
			await this._pSubmitLevel({draft, body: wizard, finish, doClose, getSelections});
		});
	}

	/**
	 * Render the weapon-mastery picker for the level-up flow (bug #12). Mirrors the
	 * Builder/QuickBuild pickers: base weapons that carry a `mastery` property, grouped
	 * into Simple/Martial, capped at `masteryInfo.count`. The picker mutates the shared
	 * `selected` array in place (pre-seeded with already-known masteries) and calls
	 * `onChange` after each toggle so the accordion/summary status can refresh.
	 * @param {{count: number}} masteryInfo
	 * @param {string[]} selected - selection array (mutated in place)
	 * @param {() => void} [onChange]
	 * @returns {HTMLElement}
	 */
	_renderWeaponMasteryLevelUp (/** @type {*} */ masteryInfo, /** @type {string[]} */ selected, /** @type {*} */ onChange = null) {
		const count = masteryInfo.count;
		const section = e_({outer: `
			<div class="charsheet__levelup-mastery-selection">
				<p><strong>Weapon Mastery:</strong> Choose ${count} weapon${count > 1 ? "s" : ""} to master.</p>
				<p class="ve-small ve-muted">You can use the mastery property of your chosen weapons. You can change these after a long rest.</p>
				<div class="ve-small ve-muted mb-2">Selected: <span class="mastery-count">${selected.length}</span>/${count}</div>
				<div class="charsheet__levelup-mastery-container"></div>
			</div>
		`});

		const container = /** @type {*} */ (section.querySelector(".charsheet__levelup-mastery-container"));
		const countEl = /** @type {*} */ (section.querySelector(".mastery-count"));

		const allItems = this._page.getItems?.() || [];
		const weaponsWithMastery = allItems.filter((/** @type {*} */ item) => {
			if (!item._isBaseItem) return false;
			if (!item.weaponCategory && !["M", "R", "S"].includes(item.type)) return false;
			return item.mastery?.length > 0;
		});

		const getMasteryName = (/** @type {*} */ entry) => {
			if (!entry) return "";
			if (typeof entry === "string") return entry.split("|")[0];
			if (typeof entry === "object" && entry.uid) return entry.uid.split("|")[0];
			return "";
		};

		const simpleWeapons = weaponsWithMastery
			.filter((/** @type {*} */ w) => w.weaponCategory === "simple" || w.type === "S")
			.sort((/** @type {*} */ a, /** @type {*} */ b) => a.name.localeCompare(b.name));
		const martialWeapons = weaponsWithMastery
			.filter((/** @type {*} */ w) => w.weaponCategory === "martial" || w.type === "M")
			.sort((/** @type {*} */ a, /** @type {*} */ b) => a.name.localeCompare(b.name));

		const renderGroup = (/** @type {*} */ weapons, /** @type {*} */ groupName) => {
			if (!weapons.length) return;
			const group = e_({outer: `<div class="mb-2"><strong class="ve-small">${groupName}:</strong></div>`});
			const checkboxes = e_({outer: `<div class="charsheet__levelup-mastery-checkboxes"></div>`});

			weapons.forEach((/** @type {*} */ weapon) => {
				const masteryName = getMasteryName(weapon.mastery?.[0]);
				const weaponKey = `${weapon.name}|${weapon.source}`;
				const isSelected = selected.includes(weaponKey);

				const lbl = e_({outer: `
					<label class="charsheet__levelup-skill-checkbox mr-3 mb-1" title="${masteryName ? `Mastery: ${masteryName}` : ""}">
						<input type="checkbox" value="${weaponKey}" ${isSelected ? "checked" : ""}>
						${weapon.name} ${masteryName ? `<span class="ve-small text-muted">(${masteryName})</span>` : ""}
					</label>
				`});

				lbl.querySelector("input").addEventListener("change", (/** @type {*} */ e) => {
					if (e.target.checked) {
						if (selected.length < count) {
							selected.push(weaponKey);
						} else {
							e.target.checked = false;
							JqueryUtil.doToast({type: "warning", content: `You can only choose ${count} weapon masteries.`});
						}
					} else {
						const idx = selected.indexOf(weaponKey);
						if (idx >= 0) selected.splice(idx, 1);
					}
					countEl.textContent = selected.length;
					if (onChange) onChange();
				});

				checkboxes.append(lbl);
			});

			group.append(checkboxes);
			container.append(group);
		};

		renderGroup(simpleWeapons, "Simple Weapons");
		renderGroup(martialWeapons, "Martial Weapons");

		if (!simpleWeapons.length && !martialWeapons.length) {
			container.append(e_({outer: `<p class="ve-muted">No weapons with mastery properties found.</p>`}));
		}

		return section;
	}

	/**
	 * Render compact subclass selection for wizard layout
	 */
	/**
	 * @param {*} classData
	 * @param {*} onSelect
	 */
	_renderSubclassSelectionCompact (/** @type {*} */ classData, /** @type {*} */ onSelect, /** @type {*} */ initialSubclass = null) {
		const allSubclassesRaw = classData.subclasses || [];
		// Apply source filtering
		const allSubclasses = this._page.filterByAllowedSources(allSubclassesRaw);

		const subclassTitle = classData.subclassTitle || "Subclass";
		const container = e_({tag: "div", clazz: "charsheet__levelup-subclasses"});

		// Get class source from classData
		const classSource = classData.source;

		// Group by source affinity
		const primarySubclasses = allSubclasses.filter((/** @type {*} */ sc) => {
			const scClassSource = sc.classSource || Parser.SRC_PHB;
			return scClassSource === classSource
				|| ([Parser.SRC_PHB, Parser.SRC_XPHB].includes(scClassSource)
				&& [Parser.SRC_PHB, Parser.SRC_XPHB].includes(classSource));
		}).sort((/** @type {*} */ a, /** @type {*} */ b) => a.name.localeCompare(b.name));

		const secondarySubclasses = allSubclasses.filter((/** @type {*} */ sc) => {
			const scClassSource = sc.classSource || Parser.SRC_PHB;
			if (scClassSource === classSource) return false;
			if ([Parser.SRC_PHB, Parser.SRC_XPHB].includes(scClassSource)
				&& [Parser.SRC_PHB, Parser.SRC_XPHB].includes(classSource)) return false;
			return true;
		}).sort((/** @type {*} */ a, /** @type {*} */ b) => a.name.localeCompare(b.name));

		// Build source filter options
		const availableSources = [...new Set(allSubclasses.map((/** @type {*} */ sc) => sc.source))].sort();
		const showFilters = allSubclasses.length > 6;

		let selectedSource = "";
		let textFilter = "";
		// CS-BUG-021: remember the current pick so re-renders (filter changes,
		// search, etc.) don't lose the radio's checked state.
		let currentSelectedSubclass = initialSubclass || null;

		const filterRow = showFilters ? e_({tag: "div", clazz: "ve-flex gap-2 mb-2"}) : null;
		const searchInput = showFilters
			? e_({outer: `<input type="text" class="ve-form-control ve-input-sm ve-flex-grow" placeholder="Search ${subclassTitle.toLowerCase()}s...">`})
			: null;
		const sourceFilter = showFilters && availableSources.length > 1
			? e_({outer: `
				<select class="ve-form-control ve-input-sm" style="width: auto; min-width: 100px;">
					<option value="">All Sources</option>
					${availableSources.map((/** @type {*} */ src) => `<option value="${src}">${Parser.sourceJsonToAbv(src)}</option>`).join("")}
				</select>
			`})
			: null;

		if (filterRow) {
			filterRow.append(searchInput);
			if (sourceFilter) filterRow.append(sourceFilter);
		}

		const list = e_({outer: `<div style="max-height: 300px; overflow-y: auto;"></div>`});

		const renderSubclassItem = (/** @type {*} */ subclass) => {
			const isCurrentlySelected = currentSelectedSubclass
				&& currentSelectedSubclass.name === subclass.name
				&& currentSelectedSubclass.source === subclass.source;
			const option = e_({outer: `
				<div class="charsheet__levelup-option${isCurrentlySelected ? " selected" : ""}">
					<div class="charsheet__levelup-option-header">
						<input type="radio" name="subclass-choice-wizard" value="${subclass.name}"${isCurrentlySelected ? " checked" : ""}>
						<span class="subclass-name-link"></span>
						<span class="ve-small ve-muted ml-auto">${Parser.sourceJsonToAbv(subclass.source)}</span>
					</div>
				</div>
			`});
			// Add hoverable subclass link
			const subclassLink = CharacterSheetPage.getSubclassHoverLink(subclass);
			const nameSpan = option.querySelector(".subclass-name-link");
			if (typeof subclassLink === "string") nameSpan.innerHTML = subclassLink;
			else nameSpan.append(subclassLink);

			option.addEventListener("click", () => {
				list.querySelectorAll(".charsheet__levelup-option").forEach((/** @type {*} */ el) => el.classList.remove("selected"));
				option.classList.add("selected");
				option.querySelector("input").checked = true;
				currentSelectedSubclass = subclass;
				onSelect(subclass);
			});

			return option;
		};

		// Track collapse states
		let primaryCollapsed = false;
		let secondaryCollapsed = true; // Start collapsed

		const renderList = () => {
			list.innerHTML = "";
			const filterLower = textFilter.toLowerCase();

			const filterSubclasses = (/** @type {*} */ scs) => scs.filter((/** @type {*} */ sc) => {
				if (selectedSource && sc.source !== selectedSource) return false;
				if (!textFilter) return true;
				return sc.name.toLowerCase().includes(filterLower)
					|| (sc.shortName && sc.shortName.toLowerCase().includes(filterLower));
			});

			const filteredPrimary = filterSubclasses(primarySubclasses);
			const filteredSecondary = filterSubclasses(secondarySubclasses);

			if (filteredPrimary.length === 0 && filteredSecondary.length === 0) {
				list.innerHTML = `<p class="ve-muted text-center py-2">No matching ${subclassTitle.toLowerCase()}s</p>`;
				return;
			}

			// Primary subclasses
			if (filteredPrimary.length > 0) {
				const primaryHeader = e_({outer: `
					<div class="ve-flex-v-center py-2 px-3 mb-2 clickable" 
						style="background: linear-gradient(135deg, rgba(66, 153, 225, 0.15) 0%, rgba(66, 153, 225, 0.05) 100%); border: 1px solid rgba(66, 153, 225, 0.3); border-radius: 6px; user-select: none; box-shadow: 0 1px 3px rgba(0,0,0,0.08);">
						<span class="mr-2" style="transition: transform 0.2s; font-size: 0.9em;">\u25b6</span>
						<span class="ve-bold" style="color: var(--rgb-name-blue);">\ud83c\udfaf ${Parser.sourceJsonToAbv(classSource)} ${subclassTitle}s</span>
						<span class="badge badge-primary ml-auto" style="font-size: 0.75em;">${filteredPrimary.length}</span>
					</div>
				`});
				const primaryContent = e_({outer: `<div class="mb-3 pl-2" style="border-left: 3px solid rgba(66, 153, 225, 0.3);"></div>`});
				filteredPrimary.forEach((/** @type {*} */ sc) => primaryContent.append(renderSubclassItem(sc)));

				primaryHeader.addEventListener("click", () => {
					primaryCollapsed = !primaryCollapsed;
					primaryHeader.querySelector("span").style.transform = primaryCollapsed ? "rotate(0deg)" : "rotate(90deg)";
					primaryContent.style.display = primaryCollapsed ? "none" : "";
				});

				// Apply initial state
				primaryHeader.querySelector("span").style.transform = primaryCollapsed ? "rotate(0deg)" : "rotate(90deg)";
				primaryContent.style.display = primaryCollapsed ? "none" : "";

				list.append(primaryHeader, primaryContent);
			}

			// Secondary subclasses
			if (filteredSecondary.length > 0) {
				const secondaryHeader = e_({outer: `
					<div class="ve-flex-v-center py-2 px-3 mb-2 clickable" 
						style="background: linear-gradient(135deg, rgba(128, 128, 128, 0.1) 0%, rgba(128, 128, 128, 0.03) 100%); border: 1px solid rgba(128, 128, 128, 0.2); border-radius: 6px; user-select: none;">
						<span class="mr-2" style="transition: transform 0.2s; font-size: 0.9em;">\u25b6</span>
						<span class="ve-bold ve-muted">\ud83d\udcda Other ${subclassTitle}s</span>
						<span class="badge badge-secondary ml-auto" style="font-size: 0.75em;">${filteredSecondary.length}</span>
					</div>
				`});
				const secondaryContent = e_({outer: `<div class="mb-2 pl-2" style="border-left: 3px solid rgba(128, 128, 128, 0.2);"></div>`});
				filteredSecondary.forEach((/** @type {*} */ sc) => secondaryContent.append(renderSubclassItem(sc)));

				secondaryHeader.addEventListener("click", () => {
					secondaryCollapsed = !secondaryCollapsed;
					secondaryHeader.querySelector("span").style.transform = secondaryCollapsed ? "rotate(0deg)" : "rotate(90deg)";
					secondaryContent.style.display = secondaryCollapsed ? "none" : "";
				});

				// Apply initial state
				secondaryHeader.querySelector("span").style.transform = secondaryCollapsed ? "rotate(0deg)" : "rotate(90deg)";
				secondaryContent.style.display = secondaryCollapsed ? "none" : "";

				list.append(secondaryHeader, secondaryContent);
			}
		};

		if (searchInput) {
			searchInput.addEventListener("input", () => {
				textFilter = searchInput.value;
				renderList();
			});
		}
		if (sourceFilter) {
			sourceFilter.addEventListener("change", () => {
				selectedSource = sourceFilter.value;
				renderList();
			});
		}

		if (filterRow) container.append(filterRow);
		renderList();
		container.append(list);

		return container;
	}

	/**
	 * Render compact ASI selection for wizard layout
	 */
	/**
	 * @param {*} onAsiChange
	 * @param {*} onFeatSelect
	 * @param {*} isBothAsiAndFeat
	 * @param {*} isEpicBoonLevel
	 */
	_renderAsiSelectionCompact (/** @type {*} */ onAsiChange, /** @type {*} */ onFeatSelect, /** @type {*} */ isBothAsiAndFeat, /** @type {*} */ isEpicBoonLevel) {
		const fullSection = this._renderAsiSelection(onAsiChange, onFeatSelect, isBothAsiAndFeat, isEpicBoonLevel);
		const wrapper = e_({outer: `<div class="charsheet__levelup-asi-compact"></div>`});
		[...fullSection.children].forEach((/** @type {*} */ child) => wrapper.append(child));
		return wrapper;
	}

	/**
	 * Render compact features list for wizard layout with hover links
	 */
	/**
	 * @param {*} features
	 */
	_renderFeaturesCompact (/** @type {*} */ features) {
		const container = e_({outer: `<div class="charsheet__levelup-features"></div>`});

		features.forEach((/** @type {*} */ feature) => {
			const featureEl = e_({outer: `
				<div class="charsheet__levelup-feature">
					<div class="charsheet__levelup-feature-header"></div>
					${feature.description ? `<div class="charsheet__levelup-feature-description">${feature.description.substring(0, 150)}${feature.description.length > 150 ? "..." : ""}</div>` : ""}
				</div>
			`});

			// Add feature name with hover link
			const header = featureEl.querySelector(".charsheet__levelup-feature-header");
			try {
				if (this._page?.getHoverLink && feature.source && feature.className) {
					// Use same logic as features tab for proper source handling
					const storedClass = this._state.getClasses().find((/** @type {*} */ c) => c.name?.toLowerCase() === feature.className?.toLowerCase());

					// Check if feature.source looks like a class source (official sources like PHB, XPHB)
					const officialClassSources = [Parser.SRC_PHB, Parser.SRC_XPHB, "PHB", "XPHB", "TCE", "XGE", "TGTT"];
					const isOfficialSource = (/** @type {*} */ src) => officialClassSources.includes(src?.toUpperCase?.() || src);

					let actualClassSource = feature.classSource;
					// If classSource is not set or is a homebrew source but feature.source is official, use feature.source
					if (!actualClassSource || (!isOfficialSource(actualClassSource) && isOfficialSource(feature.source))) {
						actualClassSource = feature.source;
					}
					// Final fallback to stored class or XPHB
					if (!actualClassSource) {
						actualClassSource = storedClass?.source || Parser.SRC_XPHB;
					}

					/** @type {*} */

					const hashInput = {
						name: feature.name,
						className: feature.className,
						classSource: actualClassSource,
						level: feature.level || 1,
						source: feature.source,
					};

					// Add subclass info if this is a subclass feature
					if (feature.subclassName || feature.isSubclassFeature) {
						hashInput.subclassShortName = feature.subclassShortName || feature.subclassName;
						hashInput.subclassSource = feature.subclassSource || storedClass?.subclass?.source || feature.source;
					}

					const hash = UrlUtil.URL_TO_HASH_BUILDER[UrlUtil.PG_CLASS_SUBCLASS_FEATURES](hashInput);

					// For subclass features, use subclassSource; for class features, use classSource
					const hoverSource = hashInput.subclassSource || hashInput.classSource;
					const normalizedClass = CharacterSheetClassUtils.normalizePgClassesHashInput(
						{name: feature.className, source: actualClassSource},
						{allClasses: this._page?.getClasses?.() || [], allSubclasses: this._page?.getSubclasses?.() || []},
					);
					const classHash = UrlUtil.URL_TO_HASH_BUILDER[UrlUtil.PG_CLASSES]({name: normalizedClass.name, source: normalizedClass.source});
					const classHref = `${UrlUtil.PG_CLASSES}#${classHash}`;
					const hoverLink = this._page.getHoverLink(
						UrlUtil.PG_CLASS_SUBCLASS_FEATURES,
						feature.name,
						hoverSource,
						hash,
						/** @type {*} */ (null),
						classHref,
					);
					header.innerHTML = hoverLink;
				} else if (this._page?.getHoverLink && feature.featureType) {
					// Optional feature
					const isCM = CharacterSheetClassUtils.isCombatMethod(feature);
					const hoverLink = this._page.getHoverLink(
						isCM ? UrlUtil.PG_COMBAT_METHODS : UrlUtil.PG_OPT_FEATURES,
						feature.name,
						feature.source || Parser.SRC_XPHB,
					);
					header.innerHTML = hoverLink;
				} else {
					header.textContent = feature.name;
				}
			} catch (e) {
				header.textContent = feature.name;
			}

			container.append(featureEl);
		});

		return container;
	}

	/**

	 * @param {*} classData

	 * @param {*} onSelect

	 */

	_renderSubclassSelection (/** @type {*} */ classData, /** @type {*} */ onSelect) {
		const subclasses = classData.subclasses || [];

		const section = e_({outer: `
			<div class="charsheet__levelup-section">
				<h5 class="charsheet__levelup-section-title">
					📚 Choose ${classData.subclassTitle || "Subclass"}
				</h5>
				<div class="charsheet__levelup-subclasses"></div>
			</div>
		`});

		const container = section.querySelector(".charsheet__levelup-subclasses");

		subclasses.forEach((/** @type {*} */ subclass) => {
			const option = e_({outer: `
				<div class="charsheet__levelup-option" data-subclass="${subclass.name}">
					<div class="charsheet__levelup-option-header">
						<input type="radio" name="subclass-choice" value="${subclass.name}">
						<strong>${subclass.name}</strong>
						<span class="ve-muted">(${Parser.sourceJsonToAbv(subclass.source)})</span>
					</div>
					<div class="charsheet__levelup-option-description ve-small ve-muted">
						${subclass.shortName || ""}
					</div>
				</div>
			`});

			option.addEventListener("click", () => {
				container.querySelectorAll(".charsheet__levelup-option").forEach((/** @type {*} */ el) => el.classList.remove("selected"));
				option.classList.add("selected");
				option.querySelector("input").checked = true;
				onSelect(subclass);
			});

			container.append(option);
		});

		return section;
	}

	/**

	 * @param {*} onAsiChange

	 * @param {*} onFeatSelect

	 * @param {*} isBothAsiAndFeat

	 * @param {*} isEpicBoonLevel

	 */

	_renderAsiSelection (/** @type {*} */ onAsiChange, /** @type {*} */ onFeatSelect, /** @type {*} */ isBothAsiAndFeat = false, /** @type {*} */ isEpicBoonLevel = false) {
		// When Thelemar rules give both ASI and Feat at level 4
		const sectionTitle = isEpicBoonLevel
			? "🌟 Epic Boon or Qualifying Feat"
			: isBothAsiAndFeat
				? "📈 Ability Score Improvement + Feat (Thelemar)"
				: "📈 Ability Score Improvement";

		const section = e_({outer: `
			<div class="charsheet__levelup-section">
				<h5 class="charsheet__levelup-section-title">
					${sectionTitle}
				</h5>
				${isBothAsiAndFeat ? `
					<div class="alert alert-info ve-small mb-3">
						<strong>🌍 Thelemar Rule:</strong> At level 4, you gain both an ASI <em>and</em> a feat!
					</div>
				` : isEpicBoonLevel ? `
					<div class="alert alert-info ve-small mb-3">
						This level grants a feat instead of an Ability Score Improvement. Epic Boons are recommended, but any feat whose prerequisites you meet is legal.
					</div>
				` : `
					<div class="charsheet__levelup-asi-choice mb-3">
						<label class="ve-flex-v-center mr-3">
							<input type="radio" name="asi-type" value="asi" checked class="mr-1">
							<span>Increase Ability Scores (+2 total)</span>
						</label>
						<label class="ve-flex-v-center">
							<input type="radio" name="asi-type" value="feat" class="mr-1">
							<span>Take a Feat</span>
						</label>
					</div>
				`}
				<div id="asi-abilities-container" style="${isEpicBoonLevel ? "display: none;" : ""}"></div>
				<div id="asi-feats-container" style="${isBothAsiAndFeat || isEpicBoonLevel ? "" : "display: none;"}"></div>
			</div>
		`});

		const abilitiesContainer = section.querySelector("#asi-abilities-container");
		const featsContainer = section.querySelector("#asi-feats-container");

		// Toggle between ASI and Feat (only if not both)
		if (!isBothAsiAndFeat && !isEpicBoonLevel) {
			section.querySelectorAll("input[name=\"asi-type\"]").forEach((/** @type {*} */ radio) => radio.addEventListener("change", (/** @type {*} */ e) => {
				if (e.target.value === "asi") {
					abilitiesContainer.style.display = "";
					featsContainer.style.display = "none";
					onFeatSelect(null);
				} else {
					abilitiesContainer.style.display = "none";
					featsContainer.style.display = "";
				}
			}));
		}

		// Add section labels when both are shown
		if (isBothAsiAndFeat) {
			abilitiesContainer.insertAdjacentHTML("afterbegin", `<h6 class="ve-bold mb-2">📊 Ability Score Increase (+2 points)</h6>`);
			featsContainer.insertAdjacentHTML("afterbegin", `<h6 class="ve-bold mb-2 mt-3">🎭 Select a Feat</h6>`);
		}

		// Ability score selectors
		let pointsRemaining = 2;
		const asiValues = {str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0};

		// Shared state for ASI↔Feat score synchronization (isBothAsiAndFeat mode)
		/** @type {*} */ let _currentSelectedFeat = null;
		/** @type {*} */ let _currentFeatChoices = null; // reference to getFeatChoices() result for current feat

		/**
		 * Compute effective scores including pending ASI and feat ability choices at this level.
		 * Used to keep both sections in sync when isBothAsiAndFeat is true.
		 */
		const _computePendingScores = () => {
			const scores = {};
			Parser.ABIL_ABVS.forEach((/** @type {*} */ abl) => {
				const baseScore = this._state.getAbilityScore(abl);
				let increase = (/** @type {*} */ (asiValues))[abl] || 0;
				if (_currentSelectedFeat) {
					increase += CharacterSheetClassUtils.resolveFeatAbilityChoice(
						_currentSelectedFeat, _currentSelectedFeat._featChoices,
					).increases[abl] || 0;
				}
				(/** @type {*} */ (scores))[abl] = CharacterSheetClassUtils.capAbilityIncrease(baseScore, increase, 20);
			});
			return scores;
		};

		/**
		 * Update ASI grid "new score" displays to reflect feat ability choice contributions.
		 */
		const _refreshAsiDisplays = () => {
			if (!isBothAsiAndFeat) return;
			Parser.ABIL_ABVS.forEach((/** @type {*} */ abl) => {
				const baseScore = this._state.getAbilityScore(abl);
				let featBonus = 0;
				if (_currentSelectedFeat) {
					featBonus = CharacterSheetClassUtils.resolveFeatAbilityChoice(
						_currentSelectedFeat, _currentSelectedFeat._featChoices,
					).increases[abl] || 0;
				}
				const newScore = CharacterSheetClassUtils.capAbilityIncrease(baseScore, ((/** @type {*} */ (asiValues))[abl] || 0) + featBonus, 20);
				const newEl = abilitiesContainer.querySelector(`#asi-new-${abl}`);
				if (newEl) newEl.textContent = newScore;
			});
		};

		/**
		 * Re-render feat ability choice buttons with current pending scores.
		 * Called when ASI values change to update the score display in feat ability buttons.
		 */
		const _refreshFeatAbilityChoices = () => {
			if (!isBothAsiAndFeat) return;
			if (!_currentSelectedFeat || !_currentFeatChoices?.ability) return;

			const abilityContainer = featsContainer.querySelector(".charsheet__levelup-feat-ability-choices");
			if (!abilityContainer) return;

			// Compute scores with ASI pending (but not feat choice, since we're showing "before feat" scores)
			const pendingScores = {};
			Parser.ABIL_ABVS.forEach((/** @type {*} */ abl) => {
				(/** @type {*} */ (pendingScores))[abl] = this._state.getAbilityScore(abl) + ((/** @type {*} */ (asiValues))[abl] || 0);
			});

			this._renderFeatAbilityButtons(
				_currentSelectedFeat,
				_currentFeatChoices.ability,
				abilityContainer,
				() => { _refreshAsiDisplays(); },
				pendingScores,
			);
		};

		const updatePointsDisplay = () => {
			abilitiesContainer.querySelector(".asi-points-remaining").textContent = pointsRemaining;
		};

		const abilitiesGrid = e_({outer: `
			<div class="charsheet__levelup-asi-grid">
				<div class="ve-text-center mb-2">Points remaining: <strong class="asi-points-remaining">${pointsRemaining}</strong></div>
			</div>
		`});

		Parser.ABIL_ABVS.forEach((/** @type {*} */ abl) => {
			const currentScore = this._state.getAbilityScore(abl);

			const row = e_({outer: `
				<div class="charsheet__levelup-asi-row">
					<span class="charsheet__levelup-asi-name">${Parser.attAbvToFull(abl)}</span>
					<span class="charsheet__levelup-asi-current">${currentScore}</span>
					<button class="ve-btn ve-btn-xs ve-btn-default asi-minus" data-ability="${abl}">−</button>
					<span class="charsheet__levelup-asi-bonus" id="asi-bonus-${abl}">+0</span>
					<button class="ve-btn ve-btn-xs ve-btn-default asi-plus" data-ability="${abl}">+</button>
					<span class="charsheet__levelup-asi-new" id="asi-new-${abl}">${currentScore}</span>
				</div>
			`});

			row.querySelector(".asi-minus").addEventListener("click", () => {
				if ((/** @type {*} */ (asiValues))[abl] <= 0) return;
				(/** @type {*} */ (asiValues))[abl]--;
				pointsRemaining++;
				row.querySelector(`#asi-bonus-${abl}`).textContent = (/** @type {*} */ (asiValues))[abl] > 0 ? `+${(/** @type {*} */ (asiValues))[abl]}` : "+0";
				row.querySelector(`#asi-new-${abl}`).textContent = currentScore + (/** @type {*} */ (asiValues))[abl];
				updatePointsDisplay();
				onAsiChange(abl, -1);
				_refreshFeatAbilityChoices();
				if (isBothAsiAndFeat) renderFeats(featSearch.value);
				_refreshAsiDisplays();
			});

			row.querySelector(".asi-plus").addEventListener("click", () => {
				if (pointsRemaining <= 0) return;
				if ((/** @type {*} */ (asiValues))[abl] >= 2) return; // Max +2 per ability
				if (currentScore + (/** @type {*} */ (asiValues))[abl] >= 20) return; // Cap at 20
				(/** @type {*} */ (asiValues))[abl]++;
				pointsRemaining--;
				row.querySelector(`#asi-bonus-${abl}`).textContent = `+${(/** @type {*} */ (asiValues))[abl]}`;
				row.querySelector(`#asi-new-${abl}`).textContent = currentScore + (/** @type {*} */ (asiValues))[abl];
				updatePointsDisplay();
				onAsiChange(abl, 1);
				_refreshFeatAbilityChoices();
				if (isBothAsiAndFeat) renderFeats(featSearch.value);
				_refreshAsiDisplays();
			});

			abilitiesGrid.append(row);
		});

		abilitiesContainer.append(abilitiesGrid);

		// Feats list - filtered by allowed sources; Interdict Boons (ItdBoon) are chosen via
		// the Illrigger Interdict-boon progression, never the generic feat/epic-boon slot.
		const getEligibleFeats = () => CharacterSheetClassUtils.getEligibleFeats(
			this._page.filterByAllowedSources(this._page.getFeats() || [])
				.filter((/** @type {*} */ f) => !CharacterSheetClassUtils.isInterdictBoonEntry(f)),
			this._state,
			{
				totalLevel: (this._state.getTotalLevel() || 0) + 1,
				abilityScores: isBothAsiAndFeat
					? Object.fromEntries(Parser.ABIL_ABVS.map((/** @type {*} */ ability) => [
						ability,
						this._state.getAbilityScore(ability) + ((/** @type {*} */ (asiValues))[ability] || 0),
					]))
					: null,
				featCatalog: this._page.getFeats() || [],
			},
		);
		let feats = getEligibleFeats();
		const getFeatChoices = (/** @type {*} */ feat) =>
			CharacterSheetClassUtils.buildFeatChoicesSpec(feat, {state: this._state, page: this._page});

		// Captured before `getFeatChoices` below so the Epic Boon section
		// (which calls `getFeatChoices` earlier in this function body, at
		// L19 Epic Boon levels) doesn't hit a temporal-dead-zone
		// ReferenceError on `self`. `function` declarations hoist, but a
		// `const` initializer only runs when its line is reached — the
		// Epic Boon section previously ran first and crashed the whole
		// level-up modal for any class at level 19.
		const self = this;

		// === Epic Boon section (level 19 for XPHB / TGTT classes) ===
		if (isEpicBoonLevel) {
			const epicBoons = feats.filter((/** @type {*} */ f) => f.category === "EB");
			if (epicBoons.length) {
				const epicSection = e_({outer: `<div class="charsheet__levelup-epic-boons mb-3">
					<h6 class="ve-bold mb-2">🌟 Epic Boons <span class="ve-muted ve-small">(Recommended at level 19)</span></h6>
				</div>`});

				const epicList = e_({outer: `<div class="charsheet__levelup-feats-list" style="max-height: 200px; overflow-y: auto;"></div>`});

				epicBoons.forEach((/** @type {*} */ entry) => {
					const boon = {...entry};
					// Ability bonus description
					let abilityHint = "";
					if (boon.ability?.length) {
						const ab = boon.ability[0];
						if (ab.choose) {
							abilityHint = ` — +1 to ${ab.choose.from?.map((/** @type {*} */ a) => a.toUpperCase()).join("/") || "ability"} (max ${ab.max || 30})`;
						} else {
							const entries = Object.entries(ab).filter(([k]) => Parser.ABIL_ABVS.includes(k));
							if (entries.length) {
								abilityHint = ` — +${entries[0][1]} ${entries[0][0].toUpperCase()}`;
							}
						}
					}

					// Detect choices (same logic as regular feats)
					const boonChoices = getFeatChoices(boon);
					const hasChoices = boonChoices.skills || boonChoices.languages || boonChoices.ability || boonChoices.tools || boonChoices.expertise || boonChoices.spells || boonChoices.optionalFeatures?.length;

					const boonEl = e_({outer: `
						<div class="charsheet__levelup-feat-option" data-feat="${boon.name}">
							<input type="radio" name="feat-choice" value="${boon.name}">
							<span class="ve-muted">(${Parser.sourceJsonToAbv(boon.source)})</span>
							${hasChoices ? ` <span class="badge badge-info ml-1" style="font-size: 0.65rem;">has choices</span>` : ""}
							${abilityHint ? `<span class="ve-small text-info">${abilityHint}</span>` : ""}
						</div>
					`});

					// Add hoverable name link (same pattern as regular feats)
					const boonLink = CharacterSheetPage.getHoverLink(UrlUtil.PG_FEATS, boon.name, boon.source);
					const boonNameEl = e_({outer: `<strong></strong>`});
					if (typeof boonLink === "string") boonNameEl.innerHTML = boonLink;
					else boonNameEl.append(boonLink);
					boonEl.querySelector("input").after(boonNameEl);

					boonEl.addEventListener("click", () => {
						// Deselect from both lists
						featsContainer.querySelectorAll(".charsheet__levelup-feat-option").forEach((/** @type {*} */ el) => el.classList.remove("selected"));
						boonEl.classList.add("selected");
						boonEl.querySelector("input").checked = true;

						// Track current feat for ASI↔Feat sync
						_currentSelectedFeat = boon;
						_currentFeatChoices = boonChoices;

						onFeatSelect(boon);

						// Show all boon sub-choices, including its ability increase, through
						// the canonical feat-choice UI so the selected ability is applied.
						if (hasChoices) {
							if (!boon._featChoices) {
								boon._featChoices = {skills: [], languages: [], ability: null, tools: [], expertise: [], spellList: null, cantrips: [], spells: [], optionalFeatures: []};
							}
							this._renderFeatChoicesUI(boon, boonChoices, featChoicesContainer, () => { _refreshAsiDisplays(); });
							// Re-render feat ability buttons immediately so pending ASI (set before boon selection) is reflected
							_refreshFeatAbilityChoices();
							if (featChoicesContainer.children.length) featChoicesContainer.scrollIntoView({behavior: "smooth", block: "nearest"});
						}
						_refreshAsiDisplays();
					});

					epicList.append(boonEl);
				});

				epicSection.append(epicList);
				featsContainer.append(epicSection);
				featsContainer.insertAdjacentHTML("beforeend", `<div class="ve-muted ve-text-center mb-2">— or choose another feat —</div>`);
			}
		}

		const featSearch = e_({outer: `<input type="text" class="ve-form-control mb-2" placeholder="Search feats...">`});
		const featList = e_({outer: `<div class="charsheet__levelup-feats-list"></div>`});
		const featChoicesContainer = e_({outer: `<div class="charsheet__levelup-feat-choices"></div>`});

		const renderFeats = (filter = "") => {
			feats = getEligibleFeats();
			let didClearSelection = false;
			if (_currentSelectedFeat && !feats.some((/** @type {*} */ feat) =>
				feat.name === _currentSelectedFeat.name && feat.source === _currentSelectedFeat.source,
			)) {
				_currentSelectedFeat = null;
				_currentFeatChoices = null;
				onFeatSelect(null);
				didClearSelection = true;
			}
			featList.innerHTML = "";
			if (didClearSelection) featChoicesContainer.innerHTML = "";
			const filteredFeats = feats.filter((/** @type {*} */ f) =>
				f.category !== "EB"
				&& f.name.toLowerCase().includes(filter.toLowerCase()),
			).slice(0, 50);

			filteredFeats.forEach((/** @type {*} */ entry) => {
				const isSelected = _currentSelectedFeat?.name === entry.name && _currentSelectedFeat?.source === entry.source;
				const feat = isSelected ? _currentSelectedFeat : {...entry};
				const choices = getFeatChoices(feat);
				const hasChoices = choices.skills || choices.languages || choices.ability || choices.tools || choices.expertise || choices.spells || choices.optionalFeatures?.length;

				const featEl = e_({outer: `<div class="charsheet__levelup-feat-option${isSelected ? " selected" : ""}" data-feat="${feat.name}"></div>`});
				featEl.insertAdjacentHTML("beforeend", `<input type="radio" name="feat-choice" value="${feat.name}"${isSelected ? " checked" : ""}>`);
				const featLink = CharacterSheetPage.getHoverLink(UrlUtil.PG_FEATS, feat.name, feat.source);
				const featNameEl = e_({outer: `<strong></strong>`});
				if (typeof featLink === "string") featNameEl.innerHTML = featLink;
				else featNameEl.append(featLink);
				featEl.append(featNameEl);
				featEl.insertAdjacentHTML("beforeend", ` <span class="ve-muted">(${Parser.sourceJsonToAbv(feat.source)})</span>`);
				if (feat.category) {
					const categoryFull = Parser.featCategoryToFull?.(feat.category) || feat.category;
					featEl.insertAdjacentHTML("beforeend", ` <span class="badge badge-secondary ml-1" style="font-size: 0.6rem;">${categoryFull}</span>`);
				}
				if (hasChoices) featEl.insertAdjacentHTML("beforeend", ` <span class="badge badge-info ml-1" style="font-size: 0.65rem;">has choices</span>`);

				featEl.addEventListener("click", () => {
					// Deselect from all feat lists (including epic boons)
					featsContainer.querySelectorAll(".charsheet__levelup-feat-option").forEach((/** @type {*} */ el) => el.classList.remove("selected"));
					featEl.classList.add("selected");
					featEl.querySelector("input").checked = true;

					// Initialize feat choices storage
					if (!feat._featChoices) {
						feat._featChoices = {skills: [], languages: [], ability: null, tools: [], expertise: [], spellList: null, cantrips: [], spells: [], scribingClass: null, optionalFeatures: []};
					}

					// Track current feat for ASI↔Feat sync
					_currentSelectedFeat = feat;
					_currentFeatChoices = choices;

					// Render feat choices UI if needed
					this._renderFeatChoicesUI(feat, choices, featChoicesContainer, () => { _refreshAsiDisplays(); });
					// Re-render the feat ability buttons immediately so pending ASI (set before feat selection) is reflected
					_refreshFeatAbilityChoices();
					if (featChoicesContainer.children.length) featChoicesContainer.scrollIntoView({behavior: "smooth", block: "nearest"});

					onFeatSelect(feat);
					_refreshAsiDisplays();
				});

				featList.append(featEl);
			});
		};

		featSearch.addEventListener("input", (/** @type {*} */ e) => renderFeats(e.target.value));
		renderFeats();

		featsContainer.append(featSearch, featList, featChoicesContainer);

		return section;
	}

	/**
	 * Render (or re-render) the feat ability choice buttons into a container.
	 * Extracted to allow ASI↔Feat score synchronization — when ASI values change,
	 * this is called again to update the displayed scores in the buttons.
	 * @param {*} feat - The feat object (must have _featChoices initialized)
	 * @param {*} abilityChoiceSpec - {count, amount, from} from getFeatChoices()
	 * @param {HTMLElement} container - The container element (will have buttons replaced, label preserved)
	 * @param {Function} [onAbilityChange] - Callback fired when selection changes
	 * @param {*} [pendingScores] - Optional pre-computed scores (for QuickBuild running scores)
	 */
	_renderFeatAbilityButtons (/** @type {*} */ feat, /** @type {*} */ abilityChoiceSpec, /** @type {*} */ container, /** @type {*} */ onAbilityChange = null, /** @type {*} */ pendingScores = null) {
		CharacterSheetClassUtils.renderFeatAbilityChoices({
			feat,
			spec: abilityChoiceSpec,
			choices: feat._featChoices,
			container,
			state: this._state,
			pendingScores,
			onChange: onAbilityChange,
		});
	}

	/**
	 * Render feat choices UI for feats with skill/language/ability/tool/expertise/spell selections.
	 * @param {Function} [onAbilityChange] - Optional callback fired when a feat ability score choice changes.
	 *   Used by ASI↔Feat sync to update the ASI grid display.
	 */
	_renderFeatChoicesUI (/** @type {*} */ feat, /** @type {*} */ choices, /** @type {*} */ container, /** @type {*} */ onAbilityChange = null) {
		container.innerHTML = "";

		const hasChoices = choices.skills || choices.languages || choices.ability || choices.tools || choices.expertise || choices.spells || choices.optionalFeatures?.length;
		if (!hasChoices) return;

		container.insertAdjacentHTML("beforeend", `<div class="ve-small ve-bold mb-2 mt-2">Additional Choices for ${feat.name}:</div>`);

		// Spell list choice (for Magic Initiate-style feats)
		if (choices.spells?.list) {
			const listSection = e_({outer: `<div class="mb-2"></div>`});
			listSection.insertAdjacentHTML("beforeend", `<label class="ve-small">Choose spell list:</label>`);
			const select = e_({outer: `<select class="ve-form-control ve-input-sm mt-1"></select>`});

			const spellLists = ["Arcane", "Divine", "Primal"];
			spellLists.forEach((/** @type {*} */ list) => {
				const isSelected = feat._featChoices.spellList === list;
				select.insertAdjacentHTML("beforeend", `<option value="${list}" ${isSelected ? "selected" : ""}>${list}</option>`);
			});

			select.addEventListener("change", () => {
				feat._featChoices.spellList = select.value;
			});
			if (!feat._featChoices.spellList) {
				feat._featChoices.spellList = spellLists[0];
			}

			listSection.append(select);
			container.append(listSection);
		}

		let renderExpertise = () => {};
		// Skill choices
		if (choices.skills) {
			const skillSection = e_({outer: `<div class="mb-2"></div>`});
			skillSection.insertAdjacentHTML("beforeend", `<label class="ve-small">Choose ${choices.skills.count} skill${choices.skills.count > 1 ? "s" : ""}:</label>`);
			const skillGrid = e_({outer: `<div class="ve-flex-wrap gap-1 mt-1"></div>`});

			const availableSkills = choices.skills.from.map((/** @type {*} */ s) => s.toLowerCase().replace(/\s+/g, ""));
			const existingSkills = new Set(Object.keys(this._state.getSkillProficiencies?.() || {}).map((/** @type {*} */ s) => s.toLowerCase()));

			const renderSkills = () => {
				skillGrid.innerHTML = "";
				availableSkills.forEach((/** @type {*} */ skill) => {
					const isKnown = existingSkills.has(skill);
					const isSelected = feat._featChoices.skills.includes(skill);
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
								feat._featChoices.skills = feat._featChoices.skills.filter((/** @type {*} */ s) => s !== skill);
							} else if (feat._featChoices.skills.length < choices.skills.count) {
								feat._featChoices.skills.push(skill);
							}
							renderSkills();
							renderExpertise();
						});
					}
					skillGrid.append(btn);
				});
				skillSection.querySelector(".skill-count").textContent = `${feat._featChoices.skills.length}/${choices.skills.count}`;
			};

			skillSection.append(skillGrid);
			skillSection.insertAdjacentHTML("beforeend", `<div class="ve-small ve-muted mt-1">Selected: <span class="skill-count">${feat._featChoices.skills.length}/${choices.skills.count}</span></div>`);
			renderSkills();
			container.append(skillSection);
		}

		// Tool proficiency choices
		if (choices.tools) {
			const toolSection = e_({outer: `<div class="mb-2"></div>`});
			toolSection.insertAdjacentHTML("beforeend", `<label class="ve-small">Choose ${choices.tools.count} tool${choices.tools.count > 1 ? "s" : ""}:</label>`);
			const toolGrid = e_({outer: `<div class="ve-flex-wrap gap-1 mt-1"></div>`});

			// Get tool list - artisan tools, instruments, combined, or from specified list
			let availableTools = [];
			const artisanToolsFallback = ["Alchemist's Supplies", "Brewer's Supplies", "Calligrapher's Supplies", "Carpenter's Tools", "Cartographer's Tools", "Cobbler's Tools", "Cook's Utensils", "Glassblower's Tools", "Jeweler's Tools", "Leatherworker's Tools", "Mason's Tools", "Painter's Supplies", "Potter's Tools", "Smith's Tools", "Tinker's Tools", "Weaver's Tools", "Woodcarver's Tools"];
			const musicalInstrumentsFallback = ["Bagpipes", "Drum", "Dulcimer", "Flute", "Horn", "Lute", "Lyre", "Pan Flute", "Shawm", "Viol"];

			if (choices.tools.type === "artisan") {
				const allTools = this._page.getToolsList() || [];
				availableTools = allTools.filter((/** @type {*} */ t) => t.toolType === "artisan" || (t.name || "").toLowerCase().includes("artisan") || (t.name || "").toLowerCase().includes("tools"));
				if (availableTools.length === 0) {
					availableTools = artisanToolsFallback.map((/** @type {*} */ n) => ({name: n}));
				}
			} else if (choices.tools.type === "instrument") {
				const allTools = this._page.getToolsList() || [];
				availableTools = allTools.filter((/** @type {*} */ t) => t.toolType === "instrument" || (t.name || "").toLowerCase().includes("instrument"));
				if (availableTools.length === 0) {
					availableTools = musicalInstrumentsFallback.map((/** @type {*} */ n) => ({name: n}));
				}
			} else if (choices.tools.type === "artisanOrInstrument") {
				// Combined: both artisan tools and musical instruments
				const allTools = this._page.getToolsList() || [];
				const artisanTools = allTools.filter((/** @type {*} */ t) => t.toolType === "artisan" || (t.name || "").toLowerCase().includes("tools"));
				const instruments = allTools.filter((/** @type {*} */ t) => t.toolType === "instrument" || (t.name || "").toLowerCase().includes("instrument"));
				const artisanList = artisanTools.length > 0 ? artisanTools : artisanToolsFallback.map((/** @type {*} */ n) => ({name: n}));
				const instrumentList = instruments.length > 0 ? instruments : musicalInstrumentsFallback.map((/** @type {*} */ n) => ({name: n}));
				availableTools = [...artisanList, ...instrumentList];
			} else if (choices.tools.from?.length) {
				availableTools = choices.tools.from.map((/** @type {*} */ t) => ({name: t}));
			}

			const existingTools = new Set((this._state.getToolProficiencies?.() || []).map((/** @type {*} */ t) => (typeof t === "string" ? t : t.name || "").toLowerCase()));

			const renderTools = () => {
				toolGrid.innerHTML = "";
				availableTools.forEach((/** @type {*} */ tool) => {
					const toolName = typeof tool === "string" ? tool : tool.name;
					const isKnown = existingTools.has(toolName.toLowerCase());
					const isSelected = feat._featChoices.tools.includes(toolName);

					const btn = e_({outer: `
						<button class="ve-btn ve-btn-xs ${isSelected ? "ve-btn-primary" : "ve-btn-default"}"
							${isKnown ? "disabled title=\"Already proficient\"" : ""}
							style="${isKnown ? "opacity: 0.5;" : ""}">
							${toolName}${isKnown ? " ✓" : ""}
						</button>
					`});

					if (!isKnown) {
						btn.addEventListener("click", () => {
							if (isSelected) {
								feat._featChoices.tools = feat._featChoices.tools.filter((/** @type {*} */ t) => t !== toolName);
							} else if (feat._featChoices.tools.length < choices.tools.count) {
								feat._featChoices.tools.push(toolName);
							}
							renderTools();
						});
					}
					toolGrid.append(btn);
				});
				toolSection.querySelector(".tool-count").textContent = `${feat._featChoices.tools.length}/${choices.tools.count}`;
			};

			toolSection.append(toolGrid);
			toolSection.insertAdjacentHTML("beforeend", `<div class="ve-small ve-muted mt-1">Selected: <span class="tool-count">${feat._featChoices.tools.length}/${choices.tools.count}</span></div>`);
			renderTools();
			container.append(toolSection);
		}

		// Expertise choices
		if (choices.expertise) {
			const expertiseSection = e_({outer: `<div class="mb-2"></div>`});
			expertiseSection.insertAdjacentHTML("beforeend", `<label class="ve-small">Choose ${choices.expertise.count} skill${choices.expertise.count > 1 ? "s" : ""} for expertise:</label>`);
			const expertiseGrid = e_({outer: `<div class="ve-flex-wrap gap-1 mt-1"></div>`});

			// Keep this feat's current pick while excluding expertise from other sources.
			const existingProf = Object.keys(this._state.getSkillProficiencies?.() || {});
			const existingExpertise = new Set((this._state.getExpertise?.() || []).map((/** @type {*} */ e) => e.toLowerCase()));
			const availableForExpertise = existingProf.filter((/** @type {*} */ skill) =>
				!existingExpertise.has(skill.toLowerCase())
				|| feat._featChoices.expertise.some((/** @type {*} */ selected) => selected.toLowerCase() === skill.toLowerCase()),
			);

			// Include fixed skill proficiencies from the feat itself (e.g., Boon of Skill grants all 18 skills)
			// feat.skillProficiencies is an array of objects like [{athletics: true, acrobatics: true, ...}]
			const fixedFeatSkills = (feat.skillProficiencies || []).flatMap((/** @type {*} */ sp) =>
				Object.entries(sp)
					.filter(([k, v]) => v === true && k !== "choose" && k !== "any")
					.map(([s]) => s.toLowerCase()),
			);

			renderExpertise = () => {
				expertiseGrid.innerHTML = "";
				const validSkills = [...new Set([
					...availableForExpertise,
					...(feat._featChoices.skills || []),
					...fixedFeatSkills,
				])];
				const available = new Set(validSkills);
				[...validSkills, ...(feat._featChoices.expertise || []).filter((/** @type {*} */ skill) => !available.has(skill))]
					.forEach((/** @type {*} */ skill) => {
						const isSelected = feat._featChoices.expertise.includes(skill);
						const isInvalid = !available.has(skill);
						const displayName = skill.replace(/([A-Z])/g, " $1").trim().toTitleCase();

						const btn = e_({outer: `
						<button class="ve-btn ve-btn-xs ${isSelected ? "ve-btn-primary" : "ve-btn-default"}">
							${displayName}${isInvalid ? " (no longer proficient)" : ""}
						</button>
					`});

						btn.addEventListener("click", () => {
							if (isSelected) {
								feat._featChoices.expertise = feat._featChoices.expertise.filter((/** @type {*} */ s) => s !== skill);
							} else if (feat._featChoices.expertise.length < choices.expertise.count) {
								feat._featChoices.expertise.push(skill);
							}
							renderExpertise();
						});
						expertiseGrid.append(btn);
					});
				expertiseSection.querySelector(".expertise-count").textContent = `${feat._featChoices.expertise.length}/${choices.expertise.count}`;
			};

			expertiseSection.append(expertiseGrid);
			expertiseSection.insertAdjacentHTML("beforeend", `<div class="ve-small ve-muted mt-1">Selected: <span class="expertise-count">${feat._featChoices.expertise.length}/${choices.expertise.count}</span></div>`);
			renderExpertise();
			container.append(expertiseSection);
		}

		// Language choices
		if (choices.languages) {
			const langSection = e_({outer: `<div class="mb-2"></div>`});
			langSection.insertAdjacentHTML("beforeend", `<label class="ve-small">Choose ${choices.languages.count} language${choices.languages.count > 1 ? "s" : ""}:</label>`);

			const existingLangs = new Set((this._state.getLanguages?.() || []).map((/** @type {*} */ l) => l.toLowerCase()));
			const standardLangs = ["common", "dwarvish", "elvish", "giant", "gnomish", "goblin", "halfling", "orc"];
			const exoticLangs = ["abyssal", "celestial", "draconic", "deep speech", "infernal", "primordial", "sylvan", "undercommon"];
			const availableLangs = choices.languages.type === "standard" ? standardLangs : [...standardLangs, ...exoticLangs];

			const langGrid = e_({outer: `<div class="ve-flex-wrap gap-1 mt-1"></div>`});

			const renderLangs = () => {
				langGrid.innerHTML = "";
				availableLangs.forEach((/** @type {*} */ lang) => {
					const isKnown = existingLangs.has(lang.toLowerCase());
					const isSelected = feat._featChoices.languages.includes(lang);

					const btn = e_({outer: `
						<button class="ve-btn ve-btn-xs ${isSelected ? "ve-btn-primary" : "ve-btn-default"}"
							${isKnown ? "disabled title=\"Already known\"" : ""}
							style="${isKnown ? "opacity: 0.5;" : ""}">
							${lang.toTitleCase()}${isKnown ? " ✓" : ""}
						</button>
					`});

					if (!isKnown) {
						btn.addEventListener("click", () => {
							if (isSelected) {
								feat._featChoices.languages = feat._featChoices.languages.filter((/** @type {*} */ l) => l !== lang);
							} else if (feat._featChoices.languages.length < choices.languages.count) {
								feat._featChoices.languages.push(lang);
							}
							renderLangs();
						});
					}
					langGrid.append(btn);
				});
				langSection.querySelector(".lang-count").textContent = `${feat._featChoices.languages.length}/${choices.languages.count}`;
			};

			langSection.append(langGrid);
			langSection.insertAdjacentHTML("beforeend", `<div class="ve-small ve-muted mt-1">Selected: <span class="lang-count">${feat._featChoices.languages.length}/${choices.languages.count}</span></div>`);
			renderLangs();
			container.append(langSection);
		}

		if (choices.optionalFeatures?.length) {
			choices.optionalFeatures.forEach((/** @type {*} */ group) => {
				const section = e_({outer: `<div class="mb-2"></div>`});
				section.insertAdjacentHTML("beforeend", `<label class="ve-small">Choose ${group.count} ${group.name}:</label>`);
				const list = e_({outer: `<div class="ve-flex-col gap-1 mt-1"></div>`});
				let selectedState = feat._featChoices.optionalFeatures.find((/** @type {*} */ entry) => entry.name === group.name && entry.featureTypes.join("|") === group.featureTypes.join("|"));
				if (!selectedState) {
					selectedState = {name: group.name, featureTypes: [...group.featureTypes], picks: []};
					feat._featChoices.optionalFeatures.push(selectedState);
				}

				const renderOpts = () => {
					list.innerHTML = "";
					group.available.forEach((/** @type {*} */ opt) => {
						const isSelected = selectedState.picks.some((/** @type {*} */ p) => p.name === opt.name && p.source === opt.source);
						const isDisabled = !opt._selectable && !isSelected;
						const knownBadge = opt._alreadyKnown ? ` <span class="badge badge-success ml-1">Known${opt._timesKnown > 1 ? ` ×${opt._timesKnown}` : ""}</span>` : "";
						const repeatableBadge = opt._repeatable ? ` <span class="badge badge-info ml-1">Repeatable</span>` : "";
						const prereqBadge = !opt._meetsPrereqs && opt._prereqReasons?.length ? ` <span class="badge badge-warning ml-1">${opt._prereqReasons.join(", ")}</span>` : "";
						const item = e_({outer: `<label class="d-block mb-1${isDisabled ? " ve-muted" : ""}" style="cursor:${isDisabled ? "not-allowed" : "pointer"};"><input type="checkbox" class="mr-2" ${isSelected ? "checked" : ""} ${isDisabled ? "disabled" : ""}><span class="opt-name"></span>${knownBadge}${repeatableBadge}${prereqBadge} <span class="ve-muted ve-small">(${Parser.sourceJsonToAbv(opt.source)})</span></label>`});
						const optName = item.querySelector(".opt-name");
						try {
							const resolvedSource = this._page.resolveOptionalFeatureSource(opt.name, [opt.source, Parser.SRC_XPHB, Parser.SRC_PHB]);
							const page = CharacterSheetClassUtils.isCombatMethod(opt) ? UrlUtil.PG_COMBAT_METHODS : UrlUtil.PG_OPT_FEATURES;
							optName.innerHTML = CharacterSheetPage.getHoverLink(page, opt.name, resolvedSource);
						} catch {
							optName.innerHTML = `<strong>${opt.name}</strong>`;
						}
						item.querySelector("input").addEventListener("change", (/** @type {*} */ evt) => {
							if (evt.target.checked) {
								if (selectedState.picks.length >= group.count) {
									evt.target.checked = false;
									JqueryUtil.doToast({type: "warning", content: `You can only choose ${group.count} ${group.name}.`});
									return;
								}
								selectedState.picks.push({
									name: opt.name,
									source: this._page.resolveOptionalFeatureSource?.(opt.name, [opt.source, Parser.SRC_TGTT, Parser.SRC_XPHB, Parser.SRC_PHB]) || opt.source,
									description: opt.entries ? Renderer.get().render({type: "entries", entries: opt.entries}) : "",
									featureTypes: opt.featureType || [],
								});
							} else {
								selectedState.picks = selectedState.picks.filter((/** @type {*} */ p) => !(p.name === opt.name && p.source === opt.source));
							}
							section.querySelector(".opt-count").textContent = `${selectedState.picks.length}/${group.count}`;
						});
						list.append(item);
					});
					section.querySelector(".opt-count").textContent = `${selectedState.picks.length}/${group.count}`;
				};

				section.append(list);
				section.insertAdjacentHTML("beforeend", `<div class="ve-small ve-muted mt-1">Selected: <span class="opt-count">${selectedState.picks.length}/${group.count}</span></div>`);
				renderOpts();
				container.append(section);
			});
		}

		// Ability score choices
		if (choices.ability) {
			const abilitySection = e_({outer: `<div class="mb-2 charsheet__levelup-feat-ability-choices"></div>`});
			this._renderFeatAbilityButtons(feat, choices.ability, abilitySection, onAbilityChange);

			container.append(abilitySection);
		}

		// Spell Scribing Adept: class choice (Bard, Sorcerer, or Warlock)
		if (feat.name === "Spell Scribing Adept") {
			const scribingSection = e_({outer: `<div class="mb-2"></div>`});
			scribingSection.insertAdjacentHTML("beforeend", `<label class="ve-small">Choose class for scribing spellbook:</label>`);
			const radioContainer = e_({outer: `<div class="ve-flex-wrap gap-2 mt-1"></div>`});

			const eligibleClasses = ["Bard", "Sorcerer", "Warlock"];
			const characterClasses = (this._state.getClasses?.() || []).map((/** @type {*} */ c) => c.name);
			const available = eligibleClasses.filter((/** @type {*} */ c) => characterClasses.includes(c));

			if (available.length === 0) {
				radioContainer.insertAdjacentHTML("beforeend", `<span class="ve-muted ve-small">No eligible class (requires Bard, Sorcerer, or Warlock)</span>`);
			} else {
				available.forEach((/** @type {*} */ cls) => {
					const isSelected = feat._featChoices.scribingClass === cls;
					const label = e_({outer: `
						<label class="charsheet__levelup-skill-radio mr-3 mb-1 d-inline-block" style="cursor: pointer;">
							<input type="radio" name="scribing-class-choice" class="mr-1" value="${cls}" ${isSelected ? "checked" : ""}>
							${cls}
						</label>
					`});
					label.querySelector("input").addEventListener("change", (/** @type {*} */ e) => {
						if (e.target.checked) feat._featChoices.scribingClass = cls;
					});
					radioContainer.append(label);
				});
				// Default to first available if not set
				if (!feat._featChoices.scribingClass && available.length > 0) {
					feat._featChoices.scribingClass = available[0];
					radioContainer.querySelector("input").checked = true;
				}
			}

			scribingSection.append(radioContainer);
			container.append(scribingSection);
		}

		// Cantrip choices
		if (choices.spells?.cantrips) {
			const cantripSection = e_({outer: `<div class="mb-2"></div>`});
			cantripSection.insertAdjacentHTML("beforeend", `<label class="ve-small">Choose ${choices.spells.cantrips.count} cantrip${choices.spells.cantrips.count > 1 ? "s" : ""}:</label>`);

			const cantripList = e_({outer: `<div class="ve-flex-wrap gap-1 mt-1"></div>`});

			const renderCantrips = () => {
				cantripList.innerHTML = "";
				feat._featChoices.cantrips.forEach((/** @type {*} */ cantrip, /** @type {*} */ idx) => {
					const badge = e_({outer: `<span class="badge badge-primary mr-1">${cantrip.name} <span class="clickable" style="cursor: pointer;">×</span></span>`});
					badge.querySelector(".clickable").addEventListener("click", () => {
						feat._featChoices.cantrips.splice(idx, 1);
						renderCantrips();
					});
					cantripList.append(badge);
				});

				if (feat._featChoices.cantrips.length < choices.spells.cantrips.count) {
					const addBtn = e_({outer: `<button class="ve-btn ve-btn-xs ve-btn-default">+ Add Cantrip</button>`});
					addBtn.addEventListener("click", async () => {
						await this._showSpellPicker(choices.spells.cantrips.filter, true, (/** @type {*} */ spell) => {
							if (!feat._featChoices.cantrips.find((/** @type {*} */ s) => s.name === spell.name && s.source === spell.source)) {
								feat._featChoices.cantrips.push({name: spell.name, source: spell.source, level: 0});
								renderCantrips();
							}
						});
					});
					cantripList.append(addBtn);
				}
				cantripSection.querySelector(".cantrip-count").textContent = `${feat._featChoices.cantrips.length}/${choices.spells.cantrips.count}`;
			};

			cantripSection.append(cantripList);
			cantripSection.insertAdjacentHTML("beforeend", `<div class="ve-small ve-muted mt-1">Selected: <span class="cantrip-count">${feat._featChoices.cantrips.length}/${choices.spells.cantrips.count}</span></div>`);
			renderCantrips();
			container.append(cantripSection);
		}

		// Spell choices
		if (choices.spells?.spells) {
			const spellSection = e_({outer: `<div class="mb-2"></div>`});
			const spellType = choices.spells.spells.innate ? "innate spell" : "spell";
			spellSection.insertAdjacentHTML("beforeend", `<label class="ve-small">Choose ${choices.spells.spells.count} ${spellType}${choices.spells.spells.count > 1 ? "s" : ""}:</label>`);

			const spellList = e_({outer: `<div class="ve-flex-wrap gap-1 mt-1"></div>`});

			const renderSpells = () => {
				spellList.innerHTML = "";
				feat._featChoices.spells.forEach((/** @type {*} */ spell, /** @type {*} */ idx) => {
					const badge = e_({outer: `<span class="badge badge-primary mr-1">${spell.name} <span class="clickable" style="cursor: pointer;">×</span></span>`});
					badge.querySelector(".clickable").addEventListener("click", () => {
						feat._featChoices.spells.splice(idx, 1);
						renderSpells();
					});
					spellList.append(badge);
				});

				if (feat._featChoices.spells.length < choices.spells.spells.count) {
					const addBtn = e_({outer: `<button class="ve-btn ve-btn-xs ve-btn-default">+ Add Spell</button>`});
					addBtn.addEventListener("click", async () => {
						await this._showSpellPicker(choices.spells.spells.filter, false, (/** @type {*} */ spell) => {
							if (!feat._featChoices.spells.find((/** @type {*} */ s) => s.name === spell.name && s.source === spell.source)) {
								feat._featChoices.spells.push({
									name: spell.name,
									source: spell.source,
									level: spell.level,
									innate: choices.spells.spells.innate,
									daily: choices.spells.spells.daily,
								});
								renderSpells();
							}
						});
					});
					spellList.append(addBtn);
				}
				spellSection.querySelector(".spell-count").textContent = `${feat._featChoices.spells.length}/${choices.spells.spells.count}`;
			};

			spellSection.append(spellList);
			spellSection.insertAdjacentHTML("beforeend", `<div class="ve-small ve-muted mt-1">Selected: <span class="spell-count">${feat._featChoices.spells.length}/${choices.spells.spells.count}</span></div>`);
			renderSpells();
			container.append(spellSection);
		}
	}

	/**
	 * Show a spell picker modal filtered by the given filter string
	 * @param {string} filterStr - Filter string like "level=0|class=Wizard"
	 * @param {boolean} isCantrip - Whether we're picking cantrips (level 0)
	 * @param {function} onSelect - Callback when spell is selected
	 */
	async _showSpellPicker (/** @type {*} */ filterStr, /** @type {*} */ isCantrip, /** @type {*} */ onSelect) {
		if (!this._page._spells?.showFilteredSpellPicker) {
			JqueryUtil.doToast({type: "warning", content: "Spell picker not available"});
			return;
		}

		const choice = {
			filter: filterStr,
			featureName: isCantrip ? "Feat Cantrip" : "Feat Spell",
		};

		await this._page._spells.showFilteredSpellPicker(choice, onSelect, {state: this._state});
		this._scheduleFeatReview?.();
	}

	/**

	 * @param {*} features

	 */

	_renderNewFeatures (/** @type {*} */ features) {
		const section = e_({outer: `
			<div class="charsheet__levelup-section">
				<h5 class="charsheet__levelup-section-title">
					⭐ New Features
				</h5>
				<div class="charsheet__levelup-features"></div>
			</div>
		`});

		const container = section.querySelector(".charsheet__levelup-features");

		features.forEach((/** @type {*} */ feature) => {
			const featureEl = e_({outer: `
				<div class="charsheet__levelup-feature">
					<div class="charsheet__levelup-feature-header">
						<strong>${feature.name}</strong>
					</div>
					<div class="charsheet__levelup-feature-description ve-small">
						${Renderer.get().render({entries: feature.entries || []})}
					</div>
				</div>
			`});
			container.append(featureEl);
		});

		return section;
	}

	/**

	 * @param {*} classData

	 * @param {*} newLevel

	 * @param {*} onMethodChange

	 */

	_renderHpIncrease (/** @type {*} */ classData, /** @type {*} */ newLevel, /** @type {*} */ onMethodChange) {
		const hitDie = CharacterSheetClassUtils.getClassHitDie(classData);
		const conMod = this._state.getAbilityMod("con");
		const averageHp = Math.ceil(hitDie / 2) + 1 + conMod;

		// CS-BUG-164: `e_({…}).addEventListener(…)` evaluates to `undefined`, so these
		// radios were never appended and the HP method could not be chosen.
		const radioAverage = e_({
			outer: `<input type="radio" name="hp-method" value="average" checked class="mr-2">`,
			change: () => onMethodChange?.("average"),
		});
		const radioRoll = e_({
			outer: `<input type="radio" name="hp-method" value="roll" class="mr-2">`,
			change: () => onMethodChange?.("roll"),
		});

		const section = ee`
			<div class="charsheet__levelup-section">
				<h5 class="charsheet__levelup-section-title">
					❤️ Hit Points
				</h5>
				<div class="charsheet__levelup-hp">
					<label class="ve-flex-v-center mb-2">
						${radioAverage}
						<span>Take average: <strong>${averageHp}</strong> HP (${Math.ceil(hitDie / 2) + 1} + ${conMod} CON)</span>
					</label>
					<label class="ve-flex-v-center">
						${radioRoll}
						<span>Roll: 1d${hitDie} + ${conMod} CON</span>
					</label>
				</div>
			</div>
		`;

		return section;
	}

	/**
	 * Render optional features selection UI for level up
	 * @param {*} classData - The class data
	 * @param {Array<*>} gains - Array of feature gains from _getOptionalFeatureGains
	 * @param {Function} onSelect - Callback(featureType, selectedFeatures)
	 * @param {number} newLevel - The new level for filtering by max degree
	 */
	_renderOptionalFeaturesSelection (/** @type {*} */ classData, /** @type {*} */ gains, /** @type {*} */ onSelect, /** @type {*} */ newLevel, {subclassGrantedTraditionCodes = /** @type {*[]} */ ([]), existingSelections = /** @type {*} */ ({}), activeSubclass = /** @type {*} */ (null), levelContext = /** @type {*} */ (null)} = {}) {
		// Filter optional features by allowed sources and deduplicate by edition priority
		const allOptFeaturesRaw = this._page.filterByAllowedSources(this._page.getOptionalFeatures() || []);
		const settingsObj = this._state.getSettings() || {};
		const showAllSetting = settingsObj.showAllOptFeatureVersions || false;
		const enableTgtt = !!settingsObj.enableTgtt;
		const classSource = classData?.source || null;
		let showAll = showAllSetting;
		let allOptFeatures = CharacterSheetClassUtils.filterOptFeaturesForTgttMetamagic(
			CharacterSheetClassUtils.deduplicateOptFeaturesByEdition(allOptFeaturesRaw, {showAll, preserveFeatureTypes: ["MV:B"]}),
			{enableTgtt, classSource},
		);
		const existingOptFeatures = this._state.getFeatures().filter((/** @type {*} */ f) => f.featureType === "Optional Feature");

		const section = e_({outer: `
			<div class="charsheet__levelup-section">
				<h5 class="charsheet__levelup-section-title">
					<span class="glyphicon glyphicon-list-alt"></span> Choose Features
				</h5>
				<label class="charsheet__settings-checkbox-label ve-small ve-muted mb-2" style="cursor: pointer;">
					<input type="checkbox" class="charsheet__opt-show-all-toggle" ${showAll ? "checked" : ""}>
					<span>Show all source versions</span>
				</label>
				<div class="charsheet__levelup-opt-features"></div>
			</div>
		`});

		const toggle = section.querySelector(".charsheet__opt-show-all-toggle");
		const container = section.querySelector(".charsheet__levelup-opt-features");

		const renderFeatures = () => {
			allOptFeatures = CharacterSheetClassUtils.filterOptFeaturesForTgttMetamagic(
				CharacterSheetClassUtils.deduplicateOptFeaturesByEdition(allOptFeaturesRaw, {showAll, preserveFeatureTypes: ["MV:B"]}),
				{enableTgtt, classSource},
			);
			container.innerHTML = "";
			this._renderOptFeaturesInContainer(container, classData, gains, onSelect, newLevel, allOptFeatures, existingOptFeatures, {subclassGrantedTraditionCodes, existingSelections, activeSubclass, levelContext});
		};

		toggle.addEventListener("change", (/** @type {*} */ e) => {
			showAll = e.target.checked;
			renderFeatures();
		});

		renderFeatures();
		return section;
	}

	/**

	 * @param {*} container

	 * @param {*} classData

	 * @param {*} gains

	 * @param {*} onSelect

	 * @param {*} newLevel

	 * @param {*} allOptFeatures

	 * @param {*} existingOptFeatures

	 * @param {*} arg

	 */

	_renderOptFeaturesInContainer (/** @type {*} */ container, /** @type {*} */ classData, /** @type {*} */ gains, /** @type {*} */ onSelect, /** @type {*} */ newLevel, /** @type {*} */ allOptFeatures, /** @type {*} */ existingOptFeatures, {subclassGrantedTraditionCodes = /** @type {*[]} */ ([]), existingSelections = /** @type {*} */ ({}), activeSubclass = /** @type {*} */ (null), levelContext = /** @type {*} */ (null)} = {}) {
		gains.forEach((/** @type {*} */ gain) => {
			const featureKey = gain.featureTypes.join("_");
			const isCombatMethods = gain.featureTypes.some((/** @type {*} */ ft) => ft.startsWith("CTM:"));
			// A psionic pool is 44 options at level 1 and 90+ by level 13, across six
			// orders and six disciplines. The flat list below cannot carry that, so powers
			// branch to their own picker exactly the way Combat Methods do.
			const isPsionicPowers = gain.featureTypes.some((/** @type {*} */ ft) => typeof ft === "string" && ft.startsWith("PsiP"));

			if (isCombatMethods) {
				// Use special Combat Methods rendering with tradition filtering
				this._renderCombatMethodsLevelUp(container, classData, gain, newLevel, allOptFeatures, existingOptFeatures, onSelect, featureKey, {subclassGrantedTraditionCodes, existingSelections: existingSelections[featureKey] || [], activeSubclass});
			} else if (isPsionicPowers) {
				this._renderPsionicPowersLevelUp(container, gain, allOptFeatures, existingOptFeatures, onSelect, featureKey, levelContext);
			} else {
				// Standard optional feature rendering
				this._renderStandardOptionalFeaturesLevelUp(container, gain, allOptFeatures, existingOptFeatures, onSelect, featureKey, levelContext, activeSubclass);
			}
		});
	}

	/**
	 * Render the psionic power pool during level-up.
	 *
	 * Delegates to `CharacterSheetPowerPicker`, which is shared with the Powers tab's
	 * learn/replace flow, so a power is chosen the same way wherever the choice comes up.
	 * Rendered inline rather than in a dialog: the level-up wizard is already a modal, and
	 * a modal inside a modal is a worse answer than a section inside a wizard.
	 */
	_renderPsionicPowersLevelUp (/** @type {*} */ container, /** @type {*} */ gain, /** @type {*} */ allOptFeatures, /** @type {*} */ existingOptFeatures, /** @type {*} */ onSelect, /** @type {*} */ featureKey, /** @type {*} */ levelContext = null) {
		const known = existingOptFeatures.filter((/** @type {*} */ f) =>
			f.optionalFeatureTypes?.some((/** @type {*} */ ft) => gain.featureTypes.includes(ft)));

		// Deliberately NOT filtered by eligibility: the picker shows a power the character
		// cannot yet learn as locked, with the level that unlocks it. An absence teaches
		// nothing; "unlocks at Talent 13" tells them what they are working toward.
		const options = (allOptFeatures || []).filter((/** @type {*} */ f) =>
			f.featureType?.some?.((/** @type {*} */ ft) => gain.featureTypes.includes(ft))
			|| f.optionalFeatureTypes?.some?.((/** @type {*} */ ft) => gain.featureTypes.includes(ft)));

		const section = e_({outer: `<div class="charsheet__levelup-opt-gain mb-3"></div>`});
		CharacterSheetPowerPicker.render(section, {
			state: this._state,
			options,
			pickCount: gain.newCount,
			title: `${gain.name} — choose ${gain.newCount}`,
			known,
			page: this._page,
			onChange: (/** @type {*} */ selected) => onSelect(featureKey, selected),
		});
		container.append(section);
	}

	/**
	 * Render Combat Methods selection during level-up with tradition filtering
	 */
	_renderCombatMethodsLevelUp (/** @type {*} */ container, /** @type {*} */ classData, /** @type {*} */ gain, /** @type {*} */ newLevel, /** @type {*} */ allOptFeatures, /** @type {*} */ existingOptFeatures, /** @type {*} */ onSelect, /** @type {*} */ featureKey, {subclassGrantedTraditionCodes = /** @type {*[]} */ ([]), existingSelections = /** @type {*[]} */ ([]), activeSubclass = /** @type {*} */ (null)} = {}) {
		const selectedForType = [...existingSelections];

		// Get character's known traditions from existing Combat Methods or state
		let knownTraditions = CharacterSheetClassUtils.getKnownCombatTraditions(existingOptFeatures, this._state);

		// Merge subclass-granted traditions (e.g. Mercy → Sanguine Knot) into known
		if (subclassGrantedTraditionCodes.length > 0) {
			const merged = new Set([...knownTraditions, ...subclassGrantedTraditionCodes]);
			knownTraditions = Array.from(merged);
		}

		// Get max degree for the new level
		const maxDegree = CharacterSheetClassUtils.getMaxMethodDegree(classData, newLevel);

		// Track selected traditions during this level-up (for characters without traditions)
		let tempSelectedTraditions = [...knownTraditions];
		const classFeatures = this._page.getClassFeatures();
		const traditionCount = CharacterSheetClassUtils.getCombatTraditionSelectionCount({
			classData,
			classFeatures,
		});

		// Resolve subclass-choice tradition pool (e.g. Champion offers a CHOICE of 2
		// from [AM, GH, TI]). Only applies when activeSubclass is provided AND it
		// has an entry in SUBCLASS_TRADITION_CHOICE_POOLS — independent of the base
		// picker and rendered in its own section.
		const subclassChoicePool = CharacterSheetClassUtils.getSubclassTraditionChoicePool(
			activeSubclass,
			classData?.source,
		);
		// When the subclass choice replaces the base Fighter tradition pick, suppress
		// the base picker so the same tradition isn't offered in two flows. Falls
		// through to the "normal flow" below, which renders only the subclass picker.
		const suppressBasePicker = CharacterSheetClassUtils.shouldSuppressBaseTraditionPicker(
			activeSubclass,
			classData?.source,
		);

		// If no traditions set, allow selecting them now (retroactive fix)
		if (knownTraditions.length < traditionCount && !suppressBasePicker) {
			// Filter traditions to only those the class has access to
			const classAllowedTypes = gain.featureTypes || [];
			const availableTraditions = CharacterSheetClassUtils.getAvailableTraditionsForClass(allOptFeatures, classAllowedTypes, classData?.name, classFeatures);

			const section = e_({outer: `
				<div class="charsheet__levelup-opt-gain mb-3">
					<p><strong>${gain.name}:</strong></p>
					${CharacterSheetClassUtils.getCombatMethodsSystemSummary({className: classData?.name, classSource: classData?.source, subclassName: classData?.subclass?.name})}
					<div class="charsheet__levelup-traditions mb-3">
						<p class="ve-muted ve-small mb-2">You haven't selected Combat Traditions yet. Please choose ${traditionCount} traditions first:</p>
						<div class="charsheet__levelup-tradition-list charsheet__levelup-picker-list"></div>
						<div class="ve-small ve-muted mt-1">Selected: <span class="tradition-count">0</span>/${traditionCount}</div>
					</div>
					<div class="charsheet__levelup-subclass-tradition-container"></div>
					<div class="charsheet__levelup-methods-container"></div>
				</div>
			`});

			const traditionList = section.querySelector(".charsheet__levelup-tradition-list");
			const methodsContainer = section.querySelector(".charsheet__levelup-methods-container");
			const subclassTradContainer = section.querySelector(".charsheet__levelup-subclass-tradition-container");

			availableTraditions.forEach((/** @type {*} */ trad) => {
				const desc = CharacterSheetClassUtils.getTraditionDescription(trad.code);

				// Build hoverable tradition name linking to the Combat Traditions variant rule
				let tradNameHtml;
				try {
					tradNameHtml = CharacterSheetPage.getHoverLink(
						UrlUtil.PG_VARIANTRULES,
						"Combat Traditions",
						Parser.SRC_TGTT || "TGTT",
						/** @type {*} */ (null),
						trad.name,
					);
				} catch (e) {
					tradNameHtml = `<strong>${trad.name}</strong>`;
				}

				const item = e_({outer: `
					<label class="charsheet__builder-tradition-item charsheet__tradition-row d-block mb-1">
						<input type="checkbox" class="mr-2">
						<strong class="tradition-name-slot"></strong>
						<span class="ve-muted ve-small ml-1">(${trad.code})</span>
						${desc ? `<div class="ve-muted ve-small ml-4">${desc}</div>` : ""}
					</label>
				`});
				item.querySelector(".tradition-name-slot").innerHTML = tradNameHtml;

				item.querySelector("input").addEventListener("change", (/** @type {*} */ e) => {
					if (e.target.checked) {
						if (tempSelectedTraditions.length < traditionCount) {
							tempSelectedTraditions.push(trad.code);
						} else {
							e.target.checked = false;
							JqueryUtil.doToast({type: "warning", content: `You can only choose ${traditionCount} traditions.`});
							return;
						}
					} else {
						tempSelectedTraditions = tempSelectedTraditions.filter((/** @type {*} */ t) => t !== trad.code);
						// Remove any selected methods that belonged to the removed tradition
						const removedTrad = trad.code;
						for (let i = selectedForType.length - 1; i >= 0; i--) {
							if (CharacterSheetClassUtils.getMethodTradition(selectedForType[i]) === removedTrad) {
								selectedForType.splice(i, 1);
							}
						}
					}
					section.querySelector(".tradition-count").textContent = tempSelectedTraditions.length;
					onSelect(featureKey, [...selectedForType], {combatTraditions: [...tempSelectedTraditions]});
					// Re-render methods when traditions change
					this._renderMethodsForLevelUp(methodsContainer, classData, gain, newLevel, allOptFeatures, existingOptFeatures, onSelect, featureKey, tempSelectedTraditions, maxDegree, selectedForType);
				});

				traditionList.append(item);
			});

			// Render subclass-choice tradition picker (if applicable) below the base picker
			this._renderSubclassTraditionChoicePickerLevelUp(
				subclassTradContainer,
				subclassChoicePool,
				{
					classData,
					gain,
					newLevel,
					allOptFeatures,
					existingOptFeatures,
					onSelect,
					featureKey,
					maxDegree,
					selectedForType,
					getTraditions: () => tempSelectedTraditions,
					setTraditions: (/** @type {*} */ next) => { tempSelectedTraditions = next; },
					methodsContainer,
				},
			);

			container.append(section);
			return;
		}

		// Normal flow: has traditions, render methods directly.
		// Wrap in a dedicated sub-container so _renderMethodsForLevelUp's
		// `container.innerHTML = ""` doesn't wipe sibling gain sections
		// (e.g. Battle Tactics rendered earlier in the same parent).
		const methodsWrapper = e_({outer: `<div class="charsheet__levelup-methods-container"></div>`});
		const subclassTradWrapper = e_({outer: `<div class="charsheet__levelup-subclass-tradition-container mb-3"></div>`});
		// Render subclass-choice picker ABOVE methods so user picks subclass
		// traditions first, then sees the methods filtered by the combined pool.
		container.append(subclassTradWrapper);
		container.append(methodsWrapper);

		this._renderSubclassTraditionChoicePickerLevelUp(
			subclassTradWrapper,
			subclassChoicePool,
			{
				classData,
				gain,
				newLevel,
				allOptFeatures,
				existingOptFeatures,
				onSelect,
				featureKey,
				maxDegree,
				selectedForType,
				getTraditions: () => tempSelectedTraditions,
				setTraditions: (/** @type {*} */ next) => { tempSelectedTraditions = next; },
				methodsContainer: methodsWrapper,
			},
		);

		this._renderMethodsForLevelUp(methodsWrapper, classData, gain, newLevel, allOptFeatures, existingOptFeatures, onSelect, featureKey, knownTraditions, maxDegree, selectedForType);
	}

	/**
	 * Render the subclass-choice tradition picker (e.g. Arcane Archer offers a
	 * choice of 2 from {BZ, RE, UW, UH}). Independent of the base-class
	 * tradition picker; selections flow into the same combatTraditions list.
	 *
	 * @param {*} container - Empty container to render into (skipped if pool kind === "none")
	 * @param {*} pool - {kind, pickCount, codes} from getSubclassTraditionChoicePool
	 * @param {*} opts - Shared rendering opts (see _renderCombatMethodsLevelUp call site)
	 */
	_renderSubclassTraditionChoicePickerLevelUp (/** @type {*} */ container, /** @type {*} */ pool, /** @type {*} */ opts) {
		if (!pool || pool.kind === "none" || !pool.pickCount) return;
		if (!container) return;

		const {
			classData,
			gain,
			newLevel,
			allOptFeatures,
			existingOptFeatures,
			onSelect,
			featureKey,
			maxDegree,
			selectedForType,
			getTraditions,
			setTraditions,
			methodsContainer,
		} = opts;

		// Pool codes: restricted list OR every tradition (unrestricted, e.g. Battle Master)
		const allTraditionCodes = CharacterSheetClassUtils.getAllTraditions().map((/** @type {*} */ t) => t.code);
		const poolCodes = pool.codes || allTraditionCodes;
		// Exclude codes the character already knows from earlier levels/sources
		const knownExisting = CharacterSheetClassUtils.getKnownCombatTraditions(existingOptFeatures, this._state);
		const knownSet = new Set(knownExisting);
		const availableCodes = poolCodes.filter((/** @type {*} */ c) => !knownSet.has(c));
		if (availableCodes.length === 0) return; // Nothing left to pick

		// How many can still be chosen from this pool (capped at pool.pickCount and available)
		const tradsInPool = (/** @type {*} */ list) => list.filter((/** @type {*} */ c) => availableCodes.includes(c)).length;
		const effectivePick = Math.min(pool.pickCount, availableCodes.length);

		const subclassLabel = pool.kind === "unrestricted"
			? `${effectivePick} tradition${effectivePick === 1 ? "" : "s"} of your choice`
			: `${effectivePick} from this list`;
		const subclassName = classData?.subclass?.name || "Subclass";

		const section = e_({outer: `
			<div class="charsheet__levelup-traditions mb-3 charsheet__levelup-subclass-traditions">
				<p class="ve-muted ve-small mb-2"><strong>${subclassName} tradition${effectivePick === 1 ? "" : "s"}:</strong> Choose ${subclassLabel}.</p>
				<div class="charsheet__levelup-subclass-tradition-list charsheet__levelup-picker-list"></div>
				<div class="ve-small ve-muted mt-1">Selected: <span class="sub-tradition-count">0</span>/${effectivePick}</div>
			</div>
		`});
		const list = section.querySelector(".charsheet__levelup-subclass-tradition-list");
		const counter = section.querySelector(".sub-tradition-count");

		const allTraditionEntities = CharacterSheetClassUtils.getAllTraditions();
		const tradByCode = new Map(allTraditionEntities.map((/** @type {*} */ t) => [t.code, t]));

		availableCodes.forEach((/** @type {*} */ code) => {
			const trad = tradByCode.get(code) || {code, name: CharacterSheetClassUtils.getTraditionName(code) || code};
			const desc = CharacterSheetClassUtils.getTraditionDescription(code);

			let tradNameHtml;
			try {
				tradNameHtml = CharacterSheetPage.getHoverLink(
					UrlUtil.PG_VARIANTRULES,
					"Combat Traditions",
					Parser.SRC_TGTT || "TGTT",
					/** @type {*} */ (null),
					trad.name,
				);
			} catch (e) {
				tradNameHtml = `<strong>${trad.name}</strong>`;
			}

			const isChecked = (getTraditions() || []).includes(code);
			const item = e_({outer: `
				<label class="charsheet__builder-tradition-item charsheet__tradition-row d-block mb-1">
					<input type="checkbox" class="mr-2" ${isChecked ? "checked" : ""}>
					<strong class="tradition-name-slot"></strong>
					<span class="ve-muted ve-small ml-1">(${trad.code})</span>
					${desc ? `<div class="ve-muted ve-small ml-4">${desc}</div>` : ""}
				</label>
			`});
			item.querySelector(".tradition-name-slot").innerHTML = tradNameHtml;

			item.querySelector("input").addEventListener("change", (/** @type {*} */ e) => {
				const current = [...(getTraditions() || [])];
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
					// Remove any selected methods that belonged to the removed tradition
					for (let i = selectedForType.length - 1; i >= 0; i--) {
						if (CharacterSheetClassUtils.getMethodTradition(selectedForType[i]) === code) {
							selectedForType.splice(i, 1);
						}
					}
				}
				setTraditions(current);
				counter.textContent = String(tradsInPool(current));
				onSelect(featureKey, [...selectedForType], {combatTraditions: [...current]});
				// Re-render methods so the new tradition's methods become available
				if (methodsContainer) {
					this._renderMethodsForLevelUp(methodsContainer, classData, gain, newLevel, allOptFeatures, existingOptFeatures, onSelect, featureKey, current, maxDegree, selectedForType);
				}
			});

			list.append(item);
		});

		counter.textContent = String(tradsInPool(getTraditions() || []));
		container.append(section);
	}

	/**
	 * Render the actual method selection list (used by both flows)
	 */
	_renderMethodsForLevelUp (/** @type {*} */ container, /** @type {*} */ classData, /** @type {*} */ gain, /** @type {*} */ newLevel, /** @type {*} */ allOptFeatures, /** @type {*} */ existingOptFeatures, /** @type {*} */ onSelect, /** @type {*} */ featureKey, /** @type {*} */ knownTraditions, /** @type {*} */ maxDegree, /** @type {*} */ selectedForType) {
		container.innerHTML = "";

		if (knownTraditions.length === 0) {
			container.insertAdjacentHTML("beforeend", `<p class="ve-muted ve-small">Select traditions above to see available methods.</p>`);
			return;
		}

		// Merge combatMethod entities into the available pool
		const combatMethodEntities = this._page.getCombatMethodEntities?.() || [];
		const allMethods = [...allOptFeatures, ...combatMethodEntities];

		// Filter methods by known traditions and max degree
		const availableMethods = allMethods.filter((/** @type {*} */ opt) => {
			if (!CharacterSheetClassUtils.isCombatMethod(opt)) return false;
			const degree = CharacterSheetClassUtils.getMethodDegree(opt);
			const tradCode = CharacterSheetClassUtils.getMethodTraditionCode(opt);
			return degree > 0 && degree <= maxDegree && tradCode && knownTraditions.includes(tradCode);
		});

		// Mark as already known or available
		const processedMethods = availableMethods.map((/** @type {*} */ opt) => {
			const alreadyHas = existingOptFeatures.some(
				(/** @type {*} */ existing) => existing.name === opt.name && existing.source === opt.source,
			);
			return {
				...opt,
				_alreadyKnown: alreadyHas,
				_selectable: !alreadyHas,
				_degree: CharacterSheetClassUtils.getMethodDegree(opt),
				_tradition: CharacterSheetClassUtils.getMethodTraditionCode(opt),
			};
		});

		const gainSection = e_({outer: `
			<div class="charsheet__levelup-opt-gain mb-3">
				<p><strong>${gain.name}:</strong> Choose ${gain.newCount} new method${gain.newCount > 1 ? "s" : ""}</p>
				<p class="ve-small ve-muted">Max degree available: ${maxDegree}${CharacterSheetClassUtils.getOrdinalSuffix(maxDegree)} | Traditions: ${knownTraditions.map((/** @type {*} */ t) => CharacterSheetClassUtils.getTraditionName(t)).join(", ")}</p>
				<div class="charsheet__levelup-opt-list"></div>
				<div class="ve-small ve-muted mt-1">Selected: <span class="opt-count">${selectedForType.length}</span>/${gain.newCount}</div>
			</div>
		`});

		const list = gainSection.querySelector(".charsheet__levelup-opt-list");

		// Group by tradition
		const methodsByTradition = new Map();
		for (const method of processedMethods) {
			const trad = method._tradition;
			if (!methodsByTradition.has(trad)) {
				methodsByTradition.set(trad, []);
			}
			methodsByTradition.get(trad).push(method);
		}

		// Render grouped by tradition
		for (const tradCode of knownTraditions) {
			const methods = methodsByTradition.get(tradCode) || [];
			if (methods.length === 0) continue;

			const tradGroup = e_({outer: `
				<div class="charsheet__levelup-method-group mb-2">
					<p class="ve-small mb-1"><strong>${CharacterSheetClassUtils.getTraditionName(tradCode)}</strong></p>
				</div>
			`});

			methods.sort((/** @type {*} */ a, /** @type {*} */ b) => a._degree - b._degree || a.name.localeCompare(b.name)).forEach((/** @type {*} */ method) => {
				const isDisabled = !method._selectable;
				const knownBadge = method._alreadyKnown ? `<span class="badge badge-secondary ml-1">Known</span>` : "";
				const isSelected = selectedForType.some((/** @type {*} */ s) => s.name === method.name && s.source === method.source);

				const item = e_({outer: `
					<label class="charsheet__levelup-opt-item d-block mb-1 ml-2${isDisabled ? " charsheet__levelup-opt-item--disabled" : ""}" style="cursor: ${isDisabled ? "not-allowed" : "pointer"}; padding: 0.25rem; border-radius: 4px;${isDisabled ? " opacity: 0.6;" : ""}${isSelected ? " background: var(--rgb-link-opacity-10);" : ""}">
						<input type="checkbox" class="mr-2"${isDisabled ? " disabled" : ""}${isSelected ? " checked" : ""}>
						<span class="opt-name"></span>
						${knownBadge}
						<span class="ve-muted ve-small ml-1">(${method._degree}${CharacterSheetClassUtils.getOrdinalSuffix(method._degree)} degree)</span>
					</label>
				`});

				// Create hoverable link for the method name
				const methodName = item.querySelector(".opt-name");
				try {
					const resolvedSource = this._page.resolveOptionalFeatureSource(method.name, [
						method.source,
						this._selectedClass?.source,
						Parser.SRC_XPHB,
						Parser.SRC_PHB,
					]);
					methodName.innerHTML = CharacterSheetPage.getHoverLink(UrlUtil.PG_COMBAT_METHODS, method.name, resolvedSource);
				} catch (e) {
					methodName.innerHTML = `<strong>${method.name}</strong>`;
				}

				item.querySelector("input").addEventListener("change", (/** @type {*} */ e) => {
					if (e.target.checked) {
						if (selectedForType.length < gain.newCount) {
							selectedForType.push(method);
							item.style.background = "var(--rgb-link-opacity-10)";
						} else {
							e.target.checked = false;
							JqueryUtil.doToast({type: "warning", content: `You can only choose ${gain.newCount} methods.`});
						}
					} else {
						const idx = selectedForType.findIndex((/** @type {*} */ s) => s.name === method.name && s.source === method.source);
						if (idx >= 0) selectedForType.splice(idx, 1);
						item.style.background = "";
					}
					gainSection.querySelector(".opt-count").textContent = selectedForType.length;
					onSelect(featureKey, [...selectedForType], {combatTraditions: [...knownTraditions]});
				});

				tradGroup.append(item);
			});

			list.append(tradGroup);
		}

		if ([...list.children].length === 0) {
			list.insertAdjacentHTML("beforeend", `<div class="ve-muted">No new methods available at this level.</div>`);
		}

		container.append(gainSection);
	}

	/**
	 * Render standard optional features (non-Combat Methods) during level-up
	 */
	_renderStandardOptionalFeaturesLevelUp (/** @type {*} */ container, /** @type {*} */ gain, /** @type {*} */ allOptFeatures, /** @type {*} */ existingOptFeatures, /** @type {*} */ onSelect, /** @type {*} */ featureKey, /** @type {*} */ levelContext = null, /** @type {*} */ activeSubclass = null) {
		/** @type {*[]} */ const selectedForType = [];
		let replacementTarget = null;

		// Build prereq context and delegate to the shared eligibility filter so the
		// builder (level 1) and level-up paths agree on what counts as selectable.
		//
		// Bug #9: during level-up the new class level is NOT yet committed to state
		// (the wizard mutates `targetClass.level` only in `_applyLevelUp`). Reading the
		// live `getTotalLevel()`/`getClasses()` here yields the PRE-increment level, so a
		// feature gained AT the new level (e.g. an Illrigger Interdict Boon whose
		// prerequisite is "Illrigger level 2", offered while leveling 1→2) fails its own
		// level prerequisite and is wrongly greyed out. Build the context against the
		// POST-increment state instead: bump the total character level by one and raise
		// the leveling class to its new class level (covers both generic `{level:N}` and
		// class-scoped `{level:{level:N,class:...}}` prerequisites, single- or multiclass).
		const liveClasses = this._state.getClasses();
		const ctxClasses = levelContext
			? liveClasses.map((/** @type {*} */ c) => (
				c.name === levelContext.className && (c.source === levelContext.classSource || !levelContext.classSource)
					? {...c, level: levelContext.newClassLevel}
					: c
			))
			: liveClasses;
		if (levelContext?.isMulticlass) {
			ctxClasses.push({name: levelContext.className, source: levelContext.classSource, level: 1});
		}
		const ctxTotalLevel = levelContext
			? (this._state.getTotalLevel() || 0) + 1
			: this._state.getTotalLevel();
		const prereqContext = {
			classes: ctxClasses,
			totalLevel: ctxTotalLevel,
			existingFeatures: existingOptFeatures,
			cantrips: this._state.getCantripsKnown?.() || [],
			spells: this._state.getSpellsKnown?.() || [],
			toolProficiencies: this._state.getToolProficiencies?.() || [],
			state: this._state,
			levelPrerequisiteClassAliases: CharacterSheetClassUtils.getOptionalFeaturePrerequisiteClassAliases(activeSubclass, gain.featureTypes),
		};

		const progressionSource = this._state.getClasses()
			.find(cls => cls.name === levelContext?.className && (!levelContext?.classSource || cls.source === levelContext.classSource))
			?.subclass?.source || levelContext?.classSource;
		const progressionOptions = CharacterSheetClassUtils.filterOptionalFeaturesForProgressionSource(
			allOptFeatures,
			gain.featureTypes,
			progressionSource,
			{subclass: activeSubclass},
		);
		const availableOptions = CharacterSheetClassUtils.getEligibleOptionalFeatures(progressionOptions, {
			featureTypes: gain.featureTypes,
			prereqContext,
			alreadyKnown: existingOptFeatures,
		});

		const gainSection = e_({outer: `
			<div class="charsheet__levelup-opt-gain mb-3">
				<p><strong>${gain.name}:</strong> ${gain.newCount
	? `Choose ${gain.newCount} new option${gain.newCount > 1 ? "s" : ""}`
	: `You may replace one known ${gain.replacementLabel || "option"}`}</p>
				<div class="charsheet__levelup-opt-list"></div>
				<div class="ve-small ve-muted mt-1">Selected: <span class="opt-count">0</span>/<span class="opt-target">${gain.newCount}</span></div>
			</div>
		`});

		const list = gainSection.querySelector(".charsheet__levelup-opt-list");
		const knownForType = existingOptFeatures.filter((/** @type {*} */ feature) =>
			feature.optionalFeatureTypes?.some((/** @type {*} */ ft) => gain.featureTypes.includes(ft)),
		);
		const getMaxSelections = () => gain.newCount + (replacementTarget ? 1 : 0);
		const syncReplacement = () => {
			selectedForType.forEach((/** @type {*} */ opt) => { delete opt._replaces; });
			if (replacementTarget && selectedForType.length > gain.newCount) {
				selectedForType[gain.newCount]._replaces = {
					name: replacementTarget.name,
					source: replacementTarget.source,
				};
			}
			gainSection.querySelector(".opt-count").textContent = selectedForType.length;
			gainSection.querySelector(".opt-target").textContent = getMaxSelections();
			onSelect(featureKey, [...selectedForType]);
		};

		if (gain.replacementCount && knownForType.length) {
			const replacementLabel = gain.replacementLabel || "option";
			const replaceRow = e_({outer: `
				<div class="ve-flex-v-center mb-2 p-2" style="border: 1px solid var(--cs-border); border-radius: 4px;">
					<label class="mr-2 mb-0"><input type="checkbox" class="mr-1"> Replace one known ${replacementLabel}</label>
					<select class="form-control input-xs" disabled>
						${knownForType.map((/** @type {*} */ feature, ix) => `<option value="${ix}">${feature.name}</option>`).join("")}
					</select>
				</div>
			`});
			const cb = replaceRow.querySelector("input");
			const sel = replaceRow.querySelector("select");
			cb.addEventListener("change", () => {
				if (!cb.checked && selectedForType.length > gain.newCount) {
					cb.checked = true;
					JqueryUtil.doToast({type: "warning", content: `Unselect the replacement ${replacementLabel} before disabling the swap.`});
					return;
				}
				sel.disabled = !cb.checked;
				replacementTarget = cb.checked ? knownForType[Number(sel.value) || 0] : null;
				syncReplacement();
			});
			sel.addEventListener("change", () => {
				replacementTarget = knownForType[Number(sel.value) || 0];
				syncReplacement();
			});
			list.append(replaceRow);
		}

		const selectableOptions = availableOptions.filter((/** @type {*} */ opt) => opt._selectable);
		if (!selectableOptions.length && !availableOptions.some((/** @type {*} */ opt) => opt._alreadyKnown || !opt._meetsPrereqs)) {
			list.insertAdjacentHTML("beforeend", `<div class="ve-muted">No options available at this level.</div>`);
		} else {
			// Add legend for badges
			const hasKnownOptions = availableOptions.some((/** @type {*} */ opt) => opt._alreadyKnown);
			const hasPrereqOptions = availableOptions.some((/** @type {*} */ opt) => !opt._meetsPrereqs);
			if (hasKnownOptions || hasPrereqOptions) {
				list.insertAdjacentHTML("afterbegin", `
					<div class="ve-small ve-muted mb-2 pb-2" style="border-bottom: 1px solid var(--rgb-border-grey);">
						${hasKnownOptions ? `<span class="badge badge-success mr-1">✓ Known</span> = Already selected` : ""}
						${hasKnownOptions ? `<span class="badge badge-info ml-2 mr-1">↺ Repeatable</span> = Can be taken again` : ""}
						${hasPrereqOptions ? `<span class="badge badge-warning ml-2 mr-1">⚠ Requires</span> = Prerequisites not met` : ""}
					</div>
				`);
			}

			availableOptions.sort((/** @type {*} */ a, /** @type {*} */ b) => {
				// Selectable options first
				if (a._selectable !== b._selectable) return a._selectable ? -1 : 1;
				// Known options before prereq-blocked ones
				if (a._alreadyKnown !== b._alreadyKnown) return a._alreadyKnown ? -1 : 1;
				// Prereq-blocked at the bottom
				if (a._meetsPrereqs !== b._meetsPrereqs) return a._meetsPrereqs ? -1 : 1;
				return a.name.localeCompare(b.name);
			}).forEach((/** @type {*} */ opt) => {
				const isDisabled = !opt._selectable;
				// Show count if taken multiple times
				const knownText = opt._timesKnown > 1 ? `Known ×${opt._timesKnown}` : "Known";
				const knownBadge = opt._alreadyKnown
					? `<span class="badge badge-success ml-1" title="Already selected${opt._timesKnown > 1 ? ` (${opt._timesKnown} times)` : ""}">✓ ${knownText}</span>`
					: "";
				const repeatableBadge = opt._repeatable
					? `<span class="badge badge-info ml-1" title="Can be taken multiple times">↺ Repeatable</span>`
					: "";
				const prereqBadge = !opt._meetsPrereqs && opt._prereqReasons?.length
					? `<span class="badge badge-warning ml-1" title="Requires: ${opt._prereqReasons.join(", ")}">⚠ ${opt._prereqReasons.join(", ")}</span>`
					: "";

				const item = e_({outer: `
					<label class="charsheet__levelup-opt-item d-block mb-1${isDisabled ? " charsheet__levelup-opt-item--disabled" : ""}${opt._alreadyKnown ? " charsheet__levelup-opt-item--known" : ""}" style="cursor: ${isDisabled ? "not-allowed" : "pointer"}; padding: 0.5rem; border-radius: 4px;${isDisabled ? " opacity: 0.5;" : ""}${opt._alreadyKnown && opt._selectable ? " background: rgba(var(--rgb-success-rgb), 0.1); border-left: 3px solid var(--rgb-success);" : ""}${opt._alreadyKnown && !opt._selectable ? " background: rgba(128, 128, 128, 0.1);" : ""}${!opt._meetsPrereqs ? " background: rgba(255, 193, 7, 0.05);" : ""}">
						<input type="checkbox" class="mr-2"${isDisabled ? " disabled" : ""}>
						<span class="opt-name"></span>
						${knownBadge}${repeatableBadge}${prereqBadge}
						<span class="ve-muted ve-small ml-1">(${Parser.sourceJsonToAbv(opt.source)})</span>
					</label>
				`});

				// Sibling container (outside the <label>!) for any featProgression picker.
				// Inputs inside the label would toggle the checkbox.
				const progressionContainer = e_({outer: `<div class="charsheet__levelup-opt-feat-progression ml-4 mt-1" style="display: none;"></div>`});

				// Create hoverable link for the optional feature name
				const optName = item.querySelector(".opt-name");
				try {
					const resolvedSource = this._page.resolveOptionalFeatureSource(opt.name, [
						opt.source,
						this._selectedClass?.source,
						Parser.SRC_XPHB,
						Parser.SRC_PHB,
					]);
					const page = CharacterSheetClassUtils.isCombatMethod(opt) ? UrlUtil.PG_COMBAT_METHODS : UrlUtil.PG_OPT_FEATURES;
					optName.innerHTML = CharacterSheetPage.getHoverLink(page, opt.name, resolvedSource);
				} catch (e) {
					optName.innerHTML = `<strong>${opt.name}</strong>`;
				}

				item.querySelector("input").addEventListener("change", (/** @type {*} */ e) => {
					if (e.target.checked) {
						if (selectedForType.length < getMaxSelections()) {
							selectedForType.push(opt);
							item.style.background = "var(--rgb-link-opacity-10)";
							// Bug 8: render feat-progression picker if this opt grants any feats.
							// Stable per-instance id so the resulting feature and its granted feat
							// can be cleanly cascade-removed on respec/uncheck.
							if (!opt.id) opt.id = CryptUtil.uid();
							if (!Array.isArray(opt._progressionFeats)) opt._progressionFeats = [];
							const picks = CharacterSheetClassUtils.getOptFeatureFeatProgressionPicks(opt, (opt._timesKnown || 0) + 1);
							if (picks.length) {
								progressionContainer.style.display = "";
								this._renderOptFeatureFeatProgressionPicker(opt, picks, progressionContainer);
							}
						} else {
							e.target.checked = false;
							JqueryUtil.doToast({type: "warning", content: `You can only choose ${getMaxSelections()} ${gain.name}.`});
						}
					} else {
						const idx = selectedForType.findIndex((/** @type {*} */ s) => s.name === opt.name && s.source === opt.source);
						if (idx >= 0) selectedForType.splice(idx, 1);
						item.style.background = "";
						// Clear any progression picks so an unchecked opt doesn't carry stale data
						opt._progressionFeats = [];
						progressionContainer.style.display = "none";
						progressionContainer.innerHTML = "";
					}
					syncReplacement();
				});

				list.append(item, progressionContainer);
			});
		}

		container.append(gainSection);
	}

	/**
	 * Bug 8: Render a feat-progression picker UI attached to a selected optional feature
	 * (e.g. the "Lessons of the First Ones" invocation grants an Origin Feat).
	 *
	 * Stores each picked feat on `opt._progressionFeats[]` so the level-up apply
	 * handler can add them and `removeFeature` can cascade-clean them on uncheck/respec.
	 *
	 * @param {object} opt - The selected optional feature (already has `id` + `_progressionFeats`)
	 * @param {Array<{progressionName: string, category: string[], count: number}>} picks - From getOptFeatureFeatProgressionPicks
	 * @param {HTMLElement} container - Sibling container DOM node where the UI is rendered
	 */
	_renderOptFeatureFeatProgressionPicker (/** @type {*} */ opt, /** @type {*} */ picks, /** @type {*} */ container) {
		container.innerHTML = "";

		const allFeats = this._page.filterByAllowedSources(this._page.getFeats() || []);
		const knownFeatNames = new Set((this._state.getFeats() || []).map((/** @type {*} */ f) => `${f.name}|${f.source}`.toLowerCase()));

		picks.forEach((/** @type {*} */ pick, /** @type {*} */ pickIdx) => {
			// Pre-allocate per-pick storage so subsequent dropdown picks land in the right slot.
			for (let i = 0; i < pick.count; i++) {
				if (!opt._progressionFeats[pickIdx * 100 + i]) {
					opt._progressionFeats[pickIdx * 100 + i] = {
						progressionName: pick.progressionName,
						category: pick.category,
						feat: null,
					};
				}
			}

			for (let slotIdx = 0; slotIdx < pick.count; slotIdx++) {
				const storageIdx = pickIdx * 100 + slotIdx;
				const slot = opt._progressionFeats[storageIdx];

				const slotSection = e_({outer: `
					<div class="charsheet__opt-feat-progression-slot mb-2 p-2" style="border-left: 3px solid var(--rgb-link); background: rgba(var(--rgb-link-rgb), 0.05);">
						<div class="ve-small ve-bold mb-1">${pick.progressionName}${pick.count > 1 ? ` (${slotIdx + 1}/${pick.count})` : ""}:</div>
					</div>
				`});

				const filteredFeats = CharacterSheetClassUtils.filterFeatsByCategory(allFeats, pick.category, {isClassGrant: !!opt._isClassFeatProgression})
					.filter((/** @type {*} */ f) => !knownFeatNames.has(`${f.name}|${f.source}`.toLowerCase()))
					.sort((/** @type {*} */ a, /** @type {*} */ b) => a.name.localeCompare(b.name));

				const select = e_({outer: `<select class="ve-form-control ve-input-sm"><option value="">— Choose —</option></select>`});
				filteredFeats.forEach((/** @type {*} */ f) => {
					const key = `${f.name}|${f.source}`;
					const sel = slot.feat && slot.feat.name === f.name && slot.feat.source === f.source ? " selected" : "";
					select.insertAdjacentHTML("beforeend", `<option value="${key}"${sel}>${f.name} (${Parser.sourceJsonToAbv(f.source)})</option>`);
				});

				const featChoicesContainer = e_({outer: `<div class="charsheet__opt-feat-progression-choices mt-2"></div>`});

				const renderForFeat = (/** @type {*} */ feat) => {
					featChoicesContainer.innerHTML = "";
					if (!feat) return;
					if (!feat._featChoices) {
						feat._featChoices = {skills: [], languages: [], ability: null, tools: [], expertise: [], spellList: null, cantrips: [], spells: [], scribingClass: null, optionalFeatures: []};
					}
					const choices = CharacterSheetClassUtils.buildFeatChoicesSpec(feat, {state: this._state, page: this._page});
					this._renderFeatChoicesUI(feat, choices, featChoicesContainer);
				};

				select.addEventListener("change", () => {
					const val = select.value;
					if (!val) {
						slot.feat = null;
						featChoicesContainer.innerHTML = "";
						return;
					}
					const [name, source] = val.split("|");
					const picked = filteredFeats.find((/** @type {*} */ f) => f.name === name && f.source === source);
					if (picked) {
						// Clone to keep _featChoices isolated to this slot
						slot.feat = {...picked};
						renderForFeat(slot.feat);
					}
				});

				slotSection.append(select, featChoicesContainer);
				container.append(slotSection);

				// Re-render existing pick (e.g. after collapse/expand)
				if (slot.feat) renderForFeat(slot.feat);
			}
		});

		// Empty-state hint if pool happens to be empty
		if (!allFeats.length) {
			container.insertAdjacentHTML("beforeend", `<div class="ve-muted ve-small">No feats available.</div>`);
		}
	}

	/**
	 * Bug 8 helper: validate that every selected optional feature with a feat-progression
	 * has all its feat slots filled with valid + complete (sub-choice-complete) picks.
	 * Used as a gate before allowing the level-up apply to proceed.
	 *
	 * @param {object} selectedOptionalFeatures - Map<featureKey, opts[]>
	 * @returns {{valid: boolean, missing: Array<{optName: string, slot: string}>}}
	 */
	_validateOptFeatureFeatProgressionPicks (/** @type {*} */ selectedOptionalFeatures) {
		/** @type {*[]} */ const missing = [];
		if (!selectedOptionalFeatures) return {valid: true, missing};
		const ctx = {state: this._state, page: this._page};
		for (const opts of Object.values(selectedOptionalFeatures)) {
			if (!Array.isArray(opts)) continue;
			for (const opt of opts) {
				if (!Array.isArray(opt?._progressionFeats) || !opt._progressionFeats.length) continue;
				for (const slot of opt._progressionFeats) {
					if (!slot) continue; // sparse slot (pre-allocated but unused)
					if (!slot.feat) {
						missing.push({optName: opt.name, slot: slot.progressionName || "Feat"});
						continue;
					}
					if (!CharacterSheetClassUtils.isFeatChoiceSpecComplete(slot.feat, null, ctx)) {
						missing.push({optName: opt.name, slot: `${slot.progressionName || "Feat"} (${slot.feat.name})`});
					}
				}
			}
		}
		return {valid: !missing.length, missing};
	}

	/**
	 * Render feature options selection UI for level up (for features with embedded type: "options")
	 * @param {Array<*>} optionGroups - Array of {featureName, featureSource, count, options} objects
	 * @param {Function} onSelect - Callback(featureKey, selectedOptions)
	 */
	/**
	 * Analyze a feature's text to detect if it requires a skill/expertise choice.
	 * @param {*} opt - The option object
	 * @returns {*} - { type: "proficiency"|"expertise"|"bonus", count: number, from: "any_proficient"|string[] }
	 */
	_parseFeatureSkillChoice (/** @type {*} */ opt) {
		return CharacterSheetClassUtils.parseFeatureSkillChoice(opt, this._page.getClassFeatures());
	}

	/**
	 * Parse automatic effects from a specialty/feature that don't require user choices.
	 * Examples: "passive Perception increases by 3", "bonus equal to proficiency bonus"
	 * @param {*} opt - The option object with ref, name, type
	 * @returns {Array<*>} Array of effect objects: [{type, value, note}]
	 */
	_parseFeatureAutoEffects (/** @type {*} */ opt) {
		return CharacterSheetClassUtils.parseFeatureAutoEffects(opt, this._page.getClassFeatures());
	}

	/**
	 * Render a skill sub-choice UI below a specialty checkbox (level-up version).
	 * @param {*} choice - From _parseFeatureSkillChoice: {type, count, from}
	 * @param {string} choiceKey - Unique key for storing selections
	 * @returns {*}
	 */
	_renderFeatureSkillSubChoice (/** @type {*} */ choice, /** @type {*} */ choiceKey) {
		// Derive options from the character's ACTUAL proficiencies for "any_proficient"
		// choices so custom / Lore / Might skills (all real proficiencies) appear too;
		// a fixed `choice.from` array is returned unchanged.
		const availableSkills = CharacterSheetClassUtils.resolveFeatureSkillChoiceOptions(choice, this._state);

		const typeLabel = choice.type === "proficiency" ? "Proficiency"
			: choice.type === "expertise" ? "Expertise" : "Bonus";

		if (!this._selectedFeatureSkillChoices[choiceKey]) {
			this._selectedFeatureSkillChoices[choiceKey] = [];
		}

		const wrapper = e_({outer: `
			<div class="charsheet__levelup-feat-skill-sub-choice ml-4 mt-1 mb-1 pl-2" style="border-left: 2px solid var(--rgb-border-grey, #888);">
				<div class="ve-small"><em>Choose ${choice.count} skill${choice.count > 1 ? "s" : ""} for ${typeLabel}:</em></div>
				<div class="charsheet__levelup-feat-skill-checkboxes"></div>
				<div class="ve-small ve-muted">Selected: <span class="feat-skill-count">${this._selectedFeatureSkillChoices[choiceKey].length}</span>/${choice.count}</div>
			</div>
		`});

		const checkboxes = wrapper.querySelector(".charsheet__levelup-feat-skill-checkboxes");

		for (const skill of availableSkills) {
			const isSelected = this._selectedFeatureSkillChoices[choiceKey].includes(skill);
			const label = e_({outer: `
				<label class="mr-2 mb-1" style="display: inline-block; cursor: pointer;">
					<input type="checkbox" value="${skill}" ${isSelected ? "checked" : ""}>
					<span class="ve-small">${skill}</span>
				</label>
			`});

			label.querySelector("input").addEventListener("change", (/** @type {*} */ e) => {
				if (e.target.checked) {
					if (this._selectedFeatureSkillChoices[choiceKey].length < choice.count) {
						this._selectedFeatureSkillChoices[choiceKey].push(skill);
					} else {
						e.target.checked = false;
						JqueryUtil.doToast({type: "warning", content: `You can only choose ${choice.count} skill${choice.count > 1 ? "s" : ""}.`});
					}
				} else {
					this._selectedFeatureSkillChoices[choiceKey] = this._selectedFeatureSkillChoices[choiceKey].filter((/** @type {*} */ s) => s !== skill);
				}
				wrapper.querySelector(".feat-skill-count").textContent = this._selectedFeatureSkillChoices[choiceKey].length;
			});

			checkboxes.append(label);
		}

		return wrapper;
	}

	/**

	 * @param {*} optionGroups

	 * @param {*} onSelect

	 */

	_renderFeatureOptionsSelection (/** @type {*} */ optionGroups, /** @type {*} */ onSelect) {
		const section = e_({outer: `
			<div class="charsheet__levelup-section">
				<h5 class="charsheet__levelup-section-title">
					<span class="glyphicon glyphicon-star"></span> Feature Choices
				</h5>
				<div class="charsheet__levelup-feat-options"></div>
			</div>
		`});

		const container = section.querySelector(".charsheet__levelup-feat-options");

		optionGroups.forEach((/** @type {*} */ optGroup) => {
			const featureKey = `${optGroup.featureName}_${optGroup.featureSource || ""}`;
			/** @type {*[]} */ const selectedForGroup = [];

			const groupSection = e_({outer: `
				<div class="charsheet__levelup-feat-opt-group mb-3">
					<p><strong>${optGroup.featureName}:</strong> Choose ${optGroup.count}</p>
					<div class="charsheet__levelup-feat-opt-list charsheet__levelup-picker-list"></div>
					<div class="ve-small ve-muted mt-1">Selected: <span class="feat-opt-count">0</span>/${optGroup.count}</div>
				</div>
			`});

			const list = groupSection.querySelector(".charsheet__levelup-feat-opt-list");

			// Get already-chosen features to filter out duplicates
			const existingFeatures = this._state.getFeatures?.() || [];
			const existingFeatureNames = new Set(existingFeatures.map((/** @type {*} */ f) => f.name));

			if (!optGroup.options.length) {
				list.insertAdjacentHTML("beforeend", `<div class="ve-muted">No options available.</div>`);
			} else {
				let renderedCount = 0;
				optGroup.options.forEach((/** @type {*} */ opt) => {
					// Check if this option was already chosen (deduplication)
					const isAlreadyChosen = existingFeatureNames.has(opt.name);

					// Check if the feature can be taken multiple times
					let canRepeat = false;
					if (isAlreadyChosen && opt.type === "classFeature" && opt.ref) {
						const parts = opt.ref.split("|");
						const classFeatures = this._page.getClassFeatures();
						const fullOpt = classFeatures.find((/** @type {*} */ f) =>
							f.name === parts[0]
							&& f.className === parts[1]
							&& f.source === parts[2],
						);
						if (fullOpt?.entries) {
							const text = JSON.stringify(fullOpt.entries).toLowerCase();
							canRepeat = text.includes("multiple times") || text.includes("chosen again") || text.includes("retaken");
						}
					}

					// Skip already-chosen non-repeatable features
					if (isAlreadyChosen && !canRepeat) return;

					renderedCount++;
					const item = e_({outer: `
						<label class="charsheet__levelup-feat-opt-item d-block mb-1" style="cursor: pointer; padding: 0.25rem; border-radius: 4px;">
							<input type="checkbox" class="mr-2">
							<span class="feat-opt-name"></span>
							${opt.source ? `<span class="ve-muted ve-small ml-1">(${Parser.sourceJsonToAbv(opt.source)})</span>` : ""}
						</label>
					`});

					// Create hoverable link for the option name
					const nameSpan = item.querySelector(".feat-opt-name");
					if (opt.type === "classFeature" && opt.ref) {
						const parts = opt.ref.split("|");
						// Hash format: name, className, classSource, level, featureSource
						const featureSource = parts[2] || opt.source || "TGTT";
						const hash = UrlUtil.encodeArrayForHash(parts[0], parts[1], parts[2], parts[3], featureSource);
						try {
							const hoverAttrs = Renderer.hover.getHoverElementAttributes({page: UrlUtil.PG_CLASS_SUBCLASS_FEATURES, source: featureSource, hash});
							nameSpan.innerHTML = `<a href="${UrlUtil.PG_CLASS_SUBCLASS_FEATURES}#${hash}" ${hoverAttrs} target="_blank" rel="noopener noreferrer">${opt.name}</a>`;
						} catch (e) {
							nameSpan.textContent = opt.name;
						}
					} else if (opt.type === "optionalfeature" && opt.ref) {
						const refParts = opt.ref.split("|");
						const resolvedSource = this._page.resolveOptionalFeatureSource(refParts[0] || opt.name, [
							refParts[1],
							opt.source,
							this._selectedClass?.source,
							Parser.SRC_XPHB,
							Parser.SRC_PHB,
						]);
						try {
							const page = CharacterSheetClassUtils.isCombatMethod(opt) ? UrlUtil.PG_COMBAT_METHODS : UrlUtil.PG_OPT_FEATURES;
							nameSpan.innerHTML = CharacterSheetPage.getHoverLink(page, refParts[0], resolvedSource);
						} catch (e) {
							nameSpan.textContent = opt.name;
						}
					} else {
						nameSpan.textContent = opt.name;
					}

					item.querySelector("input").addEventListener("change", (/** @type {*} */ e) => {
						if (e.target.checked) {
							if (selectedForGroup.length < optGroup.count) {
								selectedForGroup.push(opt);
								item.style.background = "var(--rgb-link-opacity-10)";

								// Check if this option requires a skill sub-choice
								const skillChoice = this._parseFeatureSkillChoice(opt);
								if (skillChoice) {
									const choiceKey = `${featureKey}__${opt.name}__${opt.ref || ""}`;
									const subChoice = this._renderFeatureSkillSubChoice(skillChoice, choiceKey);
									item.after(subChoice);
								}
							} else {
								e.target.checked = false;
								JqueryUtil.doToast({type: "warning", content: `You can only choose ${optGroup.count} options.`});
							}
						} else {
							const idx = selectedForGroup.findIndex((/** @type {*} */ s) => s.name === opt.name && s.ref === opt.ref);
							if (idx >= 0) selectedForGroup.splice(idx, 1);
							item.style.background = "";

							// Remove skill sub-choice UI
							const choiceKey = `${featureKey}__${opt.name}__${opt.ref || ""}`;
							delete this._selectedFeatureSkillChoices[choiceKey];
							item.nextElementSibling?.classList.contains("charsheet__levelup-feat-skill-sub-choice") && item.nextElementSibling.remove();
						}
						groupSection.querySelector(".feat-opt-count").textContent = selectedForGroup.length;
						onSelect(featureKey, [...selectedForGroup]);
					});

					list.append(item);
				});

				// If all options were filtered out, show a message
				if (renderedCount === 0) {
					list.insertAdjacentHTML("beforeend", `<div class="ve-muted">All available options have already been chosen.</div>`);
				}
			}

			container.append(groupSection);
		});

		return section;
	}

	/**
	 * Render expertise selection UI for level up
	 * @param {Array<*>} expertiseGrants - Array of {featureName, count, allowTools, toolName, fixedSkills} objects
	 * @param {Function} onSelect - Callback(featureKey, selectedSkills)
	 * @returns {*} The section element
	 */
	_renderExpertiseSelectionForLevelUp (/** @type {*} */ expertiseGrants, /** @type {*} */ onSelect) {
		const section = e_({outer: `
			<div class="charsheet__levelup-section">
				<h5 class="charsheet__levelup-section-title">
					<span class="glyphicon glyphicon-star-empty"></span> Expertise
				</h5>
				<div class="charsheet__levelup-expertise-grants"></div>
			</div>
		`});

		const container = section.querySelector(".charsheet__levelup-expertise-grants");

		// Get character's current skill proficiencies
		const skillProficiencies = this._state.getSkillProficiencies();
		const existingExpertise = this._state.getExpertise() || [];

		expertiseGrants.forEach((/** @type {*} */ grant) => {
			const featureKey = grant.featureName;

			// Handle fixed expertise (e.g., "expertise in the Performance skill")
			if (grant.fixedSkills?.length > 0) {
				const grantSection = e_({outer: `
					<div class="charsheet__levelup-expertise-grant mb-3">
						<p><strong>${grant.featureName}:</strong> Grants expertise in specific skills:</p>
						<div class="charsheet__levelup-expertise-checkboxes">
							${grant.fixedSkills.map((/** @type {*} */ s) => `<span class="badge badge-info mr-1">${s.toTitleCase()}</span>`).join("")}
						</div>
						<div class="ve-small ve-muted mt-1"><span class="glyphicon glyphicon-ok"></span> Auto-applied</div>
					</div>
				`});
				container.append(grantSection);
				// Immediately report selection
				onSelect(featureKey, [...grant.fixedSkills]);
				return;
			}

			/** @type {*[]} */ const selectedForGrant = [];

			const grantSection = e_({outer: `
				<div class="charsheet__levelup-expertise-grant mb-3">
					<p><strong>${grant.featureName}:</strong> Choose ${grant.count} skill${grant.count > 1 ? "s" : ""} for expertise:</p>
					${grant.allowTools && grant.toolName ? `<p class="ve-small ve-muted">You may also choose ${grant.toolName} if you're proficient with it.</p>` : ""}
					<div class="charsheet__levelup-expertise-checkboxes"></div>
					<div class="ve-small ve-muted mt-1">Selected: <span class="expertise-count">0</span>/${grant.count}</div>
				</div>
			`});

			const checkboxes = grantSection.querySelector(".charsheet__levelup-expertise-checkboxes");

			// Get eligible skills (proficient but not already expertise)
			// Normalize case for comparison - existingExpertise may be title case
			const existingExpertiseLower = existingExpertise.map((/** @type {*} */ e) => e.toLowerCase());
			const eligibleSkills = Object.keys(skillProficiencies)
				.filter((/** @type {*} */ skill) => skillProficiencies[skill])
				.filter((/** @type {*} */ skill) => !existingExpertiseLower.includes(skill.toLowerCase()))
				.map((/** @type {*} */ skill) => skill.toTitleCase());

			// Optionally add thieves' tools
			if (grant.allowTools && grant.toolName) {
				const toolProficiencies = this._state.getToolProficiencies?.() || [];
				if (toolProficiencies.some((/** @type {*} */ t) => t.toLowerCase().includes("thieves"))) {
					if (!existingExpertise.includes(grant.toolName)) {
						eligibleSkills.push(grant.toolName);
					}
				}
			}

			if (eligibleSkills.length === 0) {
				checkboxes.insertAdjacentHTML("beforeend", `<p class="ve-muted">No eligible skills available (already have expertise in all proficient skills).</p>`);
			} else {
				eligibleSkills.forEach((/** @type {*} */ skill) => {
					const label = e_({outer: `
						<label class="charsheet__levelup-skill-checkbox mr-3 mb-1 d-inline-block" style="cursor: pointer;">
							<input type="checkbox" class="mr-1" value="${skill}">
							${skill}
						</label>
					`});

					label.querySelector("input").addEventListener("change", (/** @type {*} */ e) => {
						if (e.target.checked) {
							if (selectedForGrant.length < grant.count) {
								selectedForGrant.push(skill);
							} else {
								e.target.checked = false;
								JqueryUtil.doToast({type: "warning", content: `You can only choose ${grant.count} skills for expertise.`});
							}
						} else {
							const idx = selectedForGrant.indexOf(skill);
							if (idx >= 0) selectedForGrant.splice(idx, 1);
						}
						grantSection.querySelector(".expertise-count").textContent = selectedForGrant.length;
						onSelect(featureKey, [...selectedForGrant]);
					});

					checkboxes.append(label);
				});
			}

			container.append(grantSection);
		});

		return section;
	}

	/**
	 * Render language selection UI for level up
	 * @param {Array<*>} languageGrants - Array of {featureName, count} objects
	 * @param {Function} onSelect - Callback(featureKey, selectedLanguages)
	 * @returns {*} The section element
	 */
	_renderLanguageSelectionForLevelUp (/** @type {*} */ languageGrants, /** @type {*} */ onSelect) {
		const section = e_({outer: `
			<div class="charsheet__levelup-section">
				<h5 class="charsheet__levelup-section-title">
					<span class="glyphicon glyphicon-comment"></span> Languages
				</h5>
				<div class="charsheet__levelup-language-grants"></div>
			</div>
		`});

		const container = section.querySelector(".charsheet__levelup-language-grants");

		languageGrants.forEach((/** @type {*} */ grant) => {
			const featureKey = grant.featureName;
			/** @type {*[]} */ const selectedForGrant = [];

			const grantSection = e_({outer: `
				<div class="charsheet__levelup-language-grant mb-3">
					<p><strong>${grant.featureName}:</strong> Choose ${grant.count} language${grant.count > 1 ? "s" : ""}:</p>
					<div class="charsheet__levelup-language-selection"></div>
					<div class="ve-small ve-muted mt-1">Selected: <span class="lang-count">0</span>/${grant.count}</div>
				</div>
			`});

			const selection = grantSection.querySelector(".charsheet__levelup-language-selection");

			// Display selected languages and add button
			const selectedDisplay = e_({outer: `<div class="ve-flex ve-flex-wrap" style="gap: 8px;"></div>`});
			selection.append(selectedDisplay);
			const addBtn = e_({outer: `<button class="ve-btn ve-btn-sm ve-btn-primary" style="display: inline-flex; align-items: center; gap: 4px;">
				<span class="glyphicon glyphicon-plus"></span> Choose Language
			</button>`});

			const renderSelected = () => {
				selectedDisplay.innerHTML = "";
				selectedForGrant.forEach((/** @type {*} */ lang, /** @type {*} */ idx) => {
					const tag = e_({outer: `
						<span class="badge" style="background: rgba(var(--rgb-link-rgb), 0.15); color: var(--rgb-link); display: inline-flex; align-items: center; gap: 6px; padding: 6px 10px; font-size: 0.9em;">
							🗣️ ${lang}
							<span class="clickable" style="cursor: pointer; opacity: 0.7;" title="Remove">&times;</span>
						</span>
					`});
					tag.querySelector(".clickable").addEventListener("click", () => {
						selectedForGrant.splice(idx, 1);
						renderSelected();
						grantSection.querySelector(".lang-count").textContent = selectedForGrant.length;
						onSelect(featureKey, [...selectedForGrant]);
					});
					selectedDisplay.append(tag);
				});

				// Show add button if more languages can be selected
				if (selectedForGrant.length < grant.count) {
					selectedDisplay.append(addBtn);
				}
			};

			addBtn.addEventListener("click", async () => {
				const result = await this._page.showLanguagePicker?.({
					exclude: selectedForGrant,
					title: grant.featureName,
					count: 1,
				});
				if (result?.length) {
					selectedForGrant.push(...result);
					renderSelected();
					grantSection.querySelector(".lang-count").textContent = selectedForGrant.length;
					onSelect(featureKey, [...selectedForGrant]);
				}
			});

			renderSelected();
			container.append(grantSection);
		});

		return section;
	}

	/**
	 * Render the Illrigger Forked Tongue Improvement (level 9) swappable-language picker.
	 *
	 * Grants one additional swappable spoken language. Reuses the shared language picker modal,
	 * which already excludes the character's current languages (Mictlanian and any existing swappable
	 * spoken languages are therefore unavailable). The pick is reported via `onSelect(lang)` and the
	 * caller applies it through `state.addForkedTongueSwappableLanguage`.
	 *
	 * @param {Function} onSelect - Callback(language) when a language is chosen (or null when removed)
	 * @returns {*} The section element
	 */
	_renderForkedTongueLevelUpSelection (/** @type {*} */ onSelect) {
		const section = e_({outer: `
			<div class="charsheet__levelup-section">
				<h5 class="charsheet__levelup-section-title">
					<span class="glyphicon glyphicon-comment"></span> Forked Tongue Improvement
				</h5>
				<div class="charsheet__levelup-forked-tongue mb-3">
					<p><strong>Forked Tongue Improvement:</strong> Choose 1 additional language you can speak (it joins your swappable spoken languages and you gain advantage on Wisdom (Insight) checks to read true intentions):</p>
					<div class="charsheet__levelup-forked-tongue-selection ve-flex ve-flex-wrap" style="gap: 8px;"></div>
				</div>
			</div>
		`});

		const selection = section.querySelector(".charsheet__levelup-forked-tongue-selection");
		/** @type {string|null} */ let picked = null;

		const render = () => {
			selection.innerHTML = "";

			if (picked) {
				const tag = e_({outer: `
					<span class="badge" style="background: rgba(var(--rgb-link-rgb), 0.15); color: var(--rgb-link); display: inline-flex; align-items: center; gap: 6px; padding: 6px 10px; font-size: 0.9em;">
						👅 ${picked}
						<span class="clickable" style="cursor: pointer; opacity: 0.7;" title="Remove">&times;</span>
					</span>
				`});
				tag.querySelector(".clickable").addEventListener("click", () => {
					picked = null;
					render();
					onSelect(null);
				});
				selection.append(tag);
				return;
			}

			const addBtn = e_({outer: `<button class="ve-btn ve-btn-sm ve-btn-primary" style="display: inline-flex; align-items: center; gap: 4px;">
				<span class="glyphicon glyphicon-plus"></span> Choose Language
			</button>`});
			addBtn.addEventListener("click", async () => {
				const result = await this._page.showLanguagePicker?.({
					title: "Forked Tongue Improvement",
					count: 1,
				});
				if (result?.length) {
					picked = result[0];
					render();
					onSelect(picked);
				}
			});
			selection.append(addBtn);
		};

		render();

		return section;
	}

	/**
	 * Render Scholar expertise selection UI for level up (Wizard XPHB level 2)
	 * @param {Function} onSelect - Callback(skill) when a skill is selected
	 * @returns {*} The section element
	 */
	/**
	 * Render the spell swap section for known-casters.
	 * Shows current known spells with a swap button; clicking swap opens an inline picker for replacement.
	 * Only 1 swap allowed per level-up.
	 */
	/** @param {*} arg */
	_renderSpellSwapSection ({classEntry, newLevel, knownMaxSpellLevel, selectedSubclass, selectedSubclassChoice, onSwap}) {
		const section = e_({outer: `
			<div class="charsheet__levelup-section">
				<h5 class="charsheet__levelup-section-title">
					<span>🔄</span> Swap a Known Spell
				</h5>
				<p class="ve-small ve-muted">You may replace one spell you know with a different spell of the same class. This is optional.</p>
				<div class="charsheet__levelup-spell-swap-list"></div>
				<div class="charsheet__levelup-spell-swap-picker" style="display: none;"></div>
			</div>
		`});

		const listContainer = section.querySelector(".charsheet__levelup-spell-swap-list");
		const pickerContainer = section.querySelector(".charsheet__levelup-spell-swap-picker");

		// Get current known spells the player may trade away. The predicate is
		// deliberately NOT `!s.sourceFeature`: every spell the player picks carries a
		// positive attribution ("Spells Known", "Wizard Spellbook", …), so that test
		// excluded precisely the spells this picker exists to offer (CS-BUG-108).
		const knownSpells = (this._state.getSpellsKnown?.() || [])
			.filter((/** @type {*} */ s) => CharacterSheetClassUtils.isSwappableKnownSpell(s));

		if (knownSpells.length === 0) {
			listContainer.insertAdjacentHTML("beforeend", `<p class="ve-muted ve-small">No swappable spells known.</p>`);
			return section;
		}

		/** @type {*} */ let activeSwapSpell = null;

		const renderList = () => {
			listContainer.innerHTML = "";
			knownSpells.forEach((/** @type {*} */ spell) => {
				const isSwapped = activeSwapSpell && spell.name === activeSwapSpell.name && spell.source === activeSwapSpell.source;
				const row = e_({outer: `
					<div class="charsheet__levelup-spell-swap-row ${isSwapped ? "charsheet__levelup-spell-swap-row--swapped" : ""}" style="display: flex; align-items: center; gap: 8px; padding: 4px 8px; border-radius: 4px; ${isSwapped ? "text-decoration: line-through; opacity: 0.5;" : ""}">
						<span style="flex: 1;">${spell.name} <span class="ve-muted ve-small">(Level ${spell.level})</span></span>
						${isSwapped
		? `<button class="ve-btn ve-btn-xs ve-btn-warning charsheet__spell-swap-undo" title="Undo swap">Undo</button>`
		: `<button class="ve-btn ve-btn-xs ve-btn-default charsheet__spell-swap-btn" title="Swap this spell">🔄 Swap</button>`
}
					</div>
				`});

				const btn = row.querySelector(".charsheet__spell-swap-btn, .charsheet__spell-swap-undo");
				btn.addEventListener("click", () => {
					if (isSwapped) {
						// Undo
						activeSwapSpell = null;
						pickerContainer.style.display = "none";
						pickerContainer.innerHTML = "";
						onSwap(null, null);
						renderList();
					} else {
						// Start swap — show picker
						activeSwapSpell = spell;
						renderList();
						showReplacementPicker(spell);
					}
				});

				listContainer.append(row);
			});
		};

		const showReplacementPicker = (/** @type {*} */ oldSpell) => {
			pickerContainer.innerHTML = "";
			pickerContainer.style.display = "block";

			const allSpells = this._page.getFilteredSpellData();
			const knownIds = new Set((this._state.getSpells?.() || []).map((/** @type {*} */ s) => `${s.name}|${s.source}`));

			// Resolve current subclass/subclassChoice (may have changed during level-up)
			const currentSubclass = typeof selectedSubclass === "function" ? selectedSubclass() : selectedSubclass;
			const currentSubclassChoice = typeof selectedSubclassChoice === "function" ? selectedSubclassChoice() : selectedSubclassChoice;

			const additionalClasses = CharacterSheetClassUtils.getProgressionAdditionalSpellListClassNames({
				className: classEntry.name,
				classSource: classEntry.source,
				classLevel: newLevel,
				subclass: currentSubclass || classEntry.subclass,
				subclassChoice: currentSubclassChoice,
			});

			// Filter to valid replacements: same class, level 1..maxSpellLevel, not already known
			const validSpells = allSpells.filter((/** @type {*} */ s) => {
				if (s.level < 1 || s.level > knownMaxSpellLevel) return false;
				if (knownIds.has(`${s.name}|${s.source}`)) return false;
				return CharacterSheetClassUtils.spellIsAvailableForClass(s, {
					className: classEntry.name,
					subclass: currentSubclass || classEntry.subclass,
					subclassChoice: currentSubclassChoice,
					additionalClassNames: additionalClasses,
				});
			}).sort((/** @type {*} */ a, /** @type {*} */ b) => a.level - b.level || a.name.localeCompare(b.name));

			pickerContainer.insertAdjacentHTML("beforeend", `
				<div style="border-top: 1px solid rgba(var(--rgb-bg-text), 0.15); margin-top: 8px; padding-top: 8px;">
					<p class="ve-small"><strong>Replace ${oldSpell.name}</strong> with:</p>
					<input type="text" class="form-control form-control-sm charsheet__spell-swap-search mb-2" placeholder="Search spells...">
					<div class="charsheet__spell-swap-results" style="max-height: 200px; overflow-y: auto;"></div>
				</div>
			`);

			const searchInput = pickerContainer.querySelector(".charsheet__spell-swap-search");
			const resultsContainer = pickerContainer.querySelector(".charsheet__spell-swap-results");

			const renderResults = (filter = "") => {
				resultsContainer.innerHTML = "";
				const filtered = filter
					? validSpells.filter((/** @type {*} */ s) => s.name.toLowerCase().includes(filter.toLowerCase()))
					: validSpells;

				if (filtered.length === 0) {
					resultsContainer.insertAdjacentHTML("beforeend", `<p class="ve-muted ve-small">No matching spells found.</p>`);
					return;
				}

				filtered.slice(0, 50).forEach((/** @type {*} */ spell) => {
					const row = e_({outer: `
						<div class="charsheet__spell-swap-result-row" style="display: flex; align-items: center; gap: 8px; padding: 3px 6px; cursor: pointer; border-radius: 3px;" onmouseover="this.style.background='rgba(var(--rgb-bg-text),0.07)'" onmouseout="this.style.background=''">
							<span style="flex: 1;">${spell.name} <span class="ve-muted ve-small">(Lvl ${spell.level})</span></span>
							<button class="ve-btn ve-btn-xs ve-btn-primary">Select</button>
						</div>
					`});

					row.addEventListener("click", () => {
						onSwap(oldSpell, spell);
						pickerContainer.style.display = "none";
						pickerContainer.innerHTML = "";
						renderList();
					});

					resultsContainer.append(row);
				});

				if (filtered.length > 50) {
					resultsContainer.insertAdjacentHTML("beforeend", `<p class="ve-muted ve-small">Showing first 50 of ${filtered.length} results. Refine your search.</p>`);
				}
			};

			searchInput.addEventListener("input", () => renderResults(searchInput.value));
			renderResults();
			searchInput.focus();
		};

		renderList();
		return section;
	}

	/**

	 * @param {*} onSelect

	 */

	_renderScholarExpertiseSelection (/** @type {*} */ onSelect) {
		const section = e_({outer: `
			<div class="charsheet__levelup-section">
				<h5 class="charsheet__levelup-section-title">
					<span class="glyphicon glyphicon-education"></span> Scholar Expertise
				</h5>
				<p class="ve-small">Choose one skill from the Scholar list to gain expertise (double proficiency bonus):</p>
				<div class="charsheet__levelup-scholar-skills"></div>
			</div>
		`});

		const container = section.querySelector(".charsheet__levelup-scholar-skills");

		// Scholar skill options
		const scholarSkills = ["arcana", "history", "investigation", "medicine", "nature", "religion"];

		// Get character's current skill proficiencies
		const skillProficiencies = this._state.getSkillProficiencies();
		const existingExpertise = this._state.getExpertise() || [];

		// Get only eligible skills (must be proficient, not already expertise)
		const eligibleSkills = scholarSkills.filter((/** @type {*} */ skill) => {
			const isProficient = (skillProficiencies[skill] || 0) >= 1;
			const hasExpertise = existingExpertise.includes(skill);
			return isProficient && !hasExpertise;
		});

		if (eligibleSkills.length === 0) {
			container.insertAdjacentHTML("beforeend", `<p class="ve-muted">No eligible skills. You must be proficient in a Scholar skill (Arcana, History, Investigation, Medicine, Nature, or Religion) without already having expertise in it.</p>`);
		} else {
			let selectedSkill = null;

			eligibleSkills.forEach((/** @type {*} */ skill) => {
				const skillName = skill.toTitleCase();
				const radio = e_({outer: `
					<label class="charsheet__levelup-skill-radio mr-3 mb-1 d-inline-block" style="cursor: pointer;">
						<input type="radio" name="scholar-expertise" class="mr-1" value="${skill}">
						${skillName}
					</label>
				`});

				radio.querySelector("input").addEventListener("change", (/** @type {*} */ e) => {
					if (e.target.checked) {
						selectedSkill = skill;
						onSelect(skill);
					}
				});

				container.append(radio);
			});
		}

		return section;
	}

	_getHpTerms (state, hitDie, die) {
		const con = state.getAbilityMod("con");
		const modifier = `${con < 0 ? "−" : "+"} ${Math.abs(con)} CON`;
		return {
			average: Math.ceil(hitDie / 2) + 1 + con,
			formula: `1d${hitDie}${die == null ? "" : ` (${die})`} ${modifier}`,
		};
	}

	_bindLevelReview ({draft, reviewHost, getSelections, body, updateHp = null}) {
		draft.getKey = () => {
			const {classData, ...selections} = getSelections() || {};
			return JSON.stringify([classData?.name, classData?.source, selections, this._selectedFeatureSkillChoices]);
		};
		draft.display = ({candidate, review}) => {
			const expanded = !!reviewHost.querySelector("details")?.open;
			reviewHost.replaceChildren(CharacterSheetProgressionReview.render({review, expanded}));
			updateHp?.(candidate);
		};
		let lastKey;
		let queued = false;
		draft.scheduleReview = () => {
			if (queued || draft.busy || draft.closed) return;
			queued = true;
			queueMicrotask(() => {
				queued = false;
				if (draft.busy || draft.closed) return;
				try {
					const key = draft.getKey();
					if (key === lastKey) return;
					lastKey = key;
					draft.prepared = null;
					const choices = getSelections();
					if (!choices) {
						reviewHost.replaceChildren();
						return;
					}
					if (choices.asiChoices && Object.values(choices.asiChoices).reduce((a, b) => a + b, 0) === 1) {
						reviewHost.textContent = "Choose the remaining ability point to update the preview.";
						return;
					}
					const candidate = this._buildLevelUpCandidate(choices, draft);
					candidate.reconcileFeatureCompanionGrants?.({reason: "levelUpPreview"});
					draft.display(this._reviewLevelUp(candidate, choices, draft));
				} catch (error) {
					reviewHost.textContent = `Could not preview changes. ${error.message}`;
				}
			});
		};
		// Nested feat pickers can finish outside the wizard body.
		this._scheduleFeatReview = draft.scheduleReview;
		body.addEventListener("click", draft.scheduleReview);
		body.addEventListener("change", draft.scheduleReview);
		draft.scheduleReview();
	}

	async _pSubmitLevel ({draft, body, finish, doClose, getSelections, beforeApply = null}) {
		if (finish.disabled || draft.busy || draft.closed || draft.committed) return;
		body.inert = finish.disabled = true;
		try {
			if (beforeApply && !await beforeApply()) return;
			await this._applyLevelUp(getSelections(), draft);
		} catch (error) {
			if (!draft.closed) {
				const message = draft.committed ? `Level saved. Reload to refresh the sheet. ${error.message}` : error.message;
				JqueryUtil.doToast({type: draft.committed ? "warning" : "danger", content: e_({tag: "span", txt: message})});
			}
		} finally {
			if (!draft.closed && draft.committed) doClose(true);
			else if (!draft.closed) {
				body.inert = finish.disabled = false;
				finish.focus();
			}
		}
	}

	_buildLevelUpCandidate ({classData, classEntry, ...choices}, {context}) {
		const state = context ? this._page.createCharacterCandidate(context) : this._state.createDetachedCopy();
		const awards = new CharacterSheetLevelUp(this._page, {state});
		awards._selectedFeatureSkillChoices = this._selectedFeatureSkillChoices || {};
		if (choices.isMulticlass) {
			if (state.getTotalLevel() >= 20 || state.getClasses().some(cls => cls.name === classData.name)) {
				throw new Error("This class is no longer available. Reopen Add Class.");
			}
			const nextLevel = state.getTotalLevel() + 1;
			if (state.getLevelHistory().some(row => Number(row.level) === nextLevel)) {
				throw new Error("A recorded level would be replaced. Check the level history before adding a class.");
			}
			awards._awardMulticlass({selectedClass: classData, ...MiscUtil.copyFast(choices)});
			const added = state.getClasses().at(-1);
			if (state.getTotalLevel() !== nextLevel || added?.name !== classData.name || added.source !== classData.source || added.level !== 1) {
				throw new Error("The class could not be added at level 1. Review the character's classes.");
			}
			return state;
		}
		const target = state.getClasses().find(cls => cls.name === classEntry.name && cls.source === classEntry.source);
		if (!target || target.level + 1 !== choices.newLevel || state.getTotalLevel() >= 20) {
			throw new Error("This level is no longer available. Reopen Level Up.");
		}
		// The award helpers attach choices and stable IDs. Never stamp the picker or catalog.
		awards._awardLevelUp({...MiscUtil.copyFast(choices), classData, classEntry: target});
		return state;
	}

	_reviewLevelUp (candidate, {classData, hpMethod, isMulticlass}, {context, hpRollDie}) {
		const rolling = hpMethod === "roll";
		if (rolling && hpRollDie != null && !candidate.updateLevelChoice(candidate.getTotalLevel(), {hpRoll: hpRollDie})) {
			throw new Error("Could not record the HP roll. Reopen Level Up.");
		}
		// Sync can backfill missing rows. Use the same ledger for HP here and after reload.
		const inferred = candidate.isLegacyCharacter();
		const afterManifest = globalThis.CharacterSheetProgression.syncCanonicalDecisions({page: this._page, state: candidate});
		if (candidate.getClassLevel("Fighter")) candidate.ensureFighterFeatureUses();
		candidate.recalculateHp({syncCurrent: true});
		const {legacyFallback: fallback} = candidate.getHpBreakdown();
		const before = context?.state || this._state;
		const review = CharacterSheetProgressionReview.compare({before, after: candidate, afterManifest});
		const {average, formula} = this._getHpTerms(candidate, CharacterSheetClassUtils.getClassHitDie(classData), hpRollDie);
		let hp = review.changes.find(row => row.kind === "hp");
		if (rolling && hpRollDie == null && !fallback) {
			// The temporary average used by State is not the player's roll.
			review.changes = review.changes.filter(row => row !== hp);
			hp = {kind: "hp", summary: `${formula} on Finish, then full HP`, detail: "Roll once. Retrying this save keeps the same die."};
			review.changes.unshift(hp);
		} else if (hp) {
			const method = rolling ? formula : `${average >= 0 ? "+" : ""}${average} average`;
			hp.summary += fallback ? " (average: incomplete history)" : " (full HP)";
			hp.detail = fallback
				? `${method}. ${rolling ? "The roll is recorded, but " : ""}HP uses averages because level history is incomplete.`
				: `${method} for this level. Full HP includes changes to earlier levels. This is not a rest.`;
		}
		if (hp && inferred && !fallback) hp.detail += " Missing earlier levels use class order and average gains. Previous rolls are unknown.";
		review.changes.sort((a, b) => Number(b.kind === "hp") - Number(a.kind === "hp"));
		if (isMulticlass) {
			const added = candidate.getClasses().at(-1);
			const subclass = added.subclass ? ` · ${added.subclass.name} [${added.subclass.source}]` : "";
			review.changes.unshift({
				kind: "class",
				summary: `Add ${added.name} [${added.source}] level 1${subclass}`,
				detail: `Character level ${before.getTotalLevel()} → ${candidate.getTotalLevel()}. Your starting class stays the same.`,
			});
			const grants = candidate.getLevelHistory().find(row => row.level === candidate.getTotalLevel()).choices.multiclassProficiencies;
			const armor = grants.armor.filter(name => !before.hasArmorProficiency(name));
			const weapons = grants.weapons.filter(name => !before.hasWeaponProficiency(name));
			for (const name of [...armor, ...weapons]) {
				review.changes.push({kind: "proficiency", summary: `Gain ${name} proficiency`, detail: `${added.name} [${added.source}] level 1`});
			}
		}
		review.losses = review.changes.filter(row => row.loss);
		return {candidate, review, fallback};
	}

	/** Resolve newly granted choices on a detached actor. A deferred pick stays in its queue. */
	static async pResolveLevelChoices ({page, state, isCurrent, stopOnCancel = false, isHeadless = false, reason = "levelUpFinalization"}) {
		let cancelled = false;
		const opts = {
			state,
			isCurrent: () => !cancelled && isCurrent(),
			onCancel: stopOnCancel ? () => { cancelled = true; } : null,
		};
		if (!opts.isCurrent()) return false;
		// A subfeature can grant another feature choice or a filtered spell pick.
		if (state.hasPendingFeatureChoices()) {
			if (page.processPendingFeatureChoices) await page.processPendingFeatureChoices(opts);
			else if (!isHeadless) throw new Error("The feature picker is unavailable. Reload the sheet before leveling up.");
			if (!opts.isCurrent()) return false;
		}
		if (state.hasPendingSpellChoices() || state.getPendingScribingPicks()) {
			if (page._spells?.processPendingSpellChoices) await page._spells.processPendingSpellChoices(opts);
			else if (!isHeadless) throw new Error("The spell picker is unavailable. Reload the sheet before leveling up.");
			if (!opts.isCurrent()) return false;
		}
		await page.reconcileFeatureCompanionGrants?.({...opts, reason, allowPrompt: true});
		return opts.isCurrent();
	}

	async _applyLevelUp (choices, /** @type {*} */ draft = {context: this._page.getCharacterCommitContext?.()}) {
		if (draft.busy || draft.closed || draft.committed) return false;
		const action = choices.isMulticlass ? "Add Class" : "Level Up";
		const {context} = draft;
		if (!context && (this._page.getCharacterCommitContext || this._page._pReadCharacterRoster)) throw new Error("Reload the sheet before leveling up.");
		const key = draft.getKey?.();
		const isCurrent = () => !draft.closed && !draft.committed && (!context || context.isCurrent()) && draft.getKey?.() === key;
		const check = () => {
			if (!isCurrent()) throw new Error(`The character or choices changed. Reopen ${action}.`);
		};
		draft.busy = true;
		try {
			check();
			if (!draft.prepared || draft.prepared.key !== key) {
				const state = this._buildLevelUpCandidate(choices, draft);
				const ready = await CharacterSheetLevelUp.pResolveLevelChoices({
					page: this._page, state, isCurrent, stopOnCancel: !!context && choices.isMulticlass, isHeadless: !context,
				});
				check();
				if (!ready) return false;
				if (choices.hpMethod === "roll") draft.hpRollDie ??= RollerUtil.randomise(CharacterSheetClassUtils.getClassHitDie(choices.classData));
				draft.prepared = {key, ...this._reviewLevelUp(state, choices, draft)};
				draft.display?.(draft.prepared);
			}

			const {candidate, review} = draft.prepared;
			if (review.losses.length && !await CharacterSheetProgressionReview.pConfirm({review, action})) return false;
			check();
			if (!context) {
				// Legacy headless award callers have a void callback, not a saved Page.
				// Never report a verified commit or present a success banner for them.
				if (await this._page.saveCharacter(candidate) === false) throw new Error(`${action} was not saved.`);
				this._state.publishCharacterCandidate(candidate);
				return;
			}
			const result = await this._page.pCommitCharacterCandidate({context, candidate, isCurrent});
			if (result?.committed !== true) throw new Error(`${action} was not saved. Try again.`);
			draft.committed = true;
			this._presentLevelUp(result, choices, draft);
			return true;
		} finally {
			draft.busy = false;
		}
	}

	_presentLevelUp (result, {classEntry, newLevel, hpMethod, classData, isMulticlass}, {hpRollDie, prepared}) {
		let warning = result.warning;
		try {
			if (result.published && result.after.isCurrent()) {
				this._page.renderCharacter();
				if (hpMethod === "roll") {
					const sides = CharacterSheetClassUtils.getClassHitDie(classData);
					const {formula} = this._getHpTerms(prepared.candidate, sides, hpRollDie);
					this._page.showDiceResult({
						title: prepared.fallback ? "HP roll recorded (average used)" : "HP Roll",
						total: Math.max(1, hpRollDie + prepared.candidate.getAbilityMod("con")),
						subtitle: formula,
					});
					this._page.pAnimateDamageDice?.([{sides, values: [hpRollDie]}])?.catch(error => {
						JqueryUtil.doToast({type: "warning", content: e_({tag: "span", txt: `Level saved. HP animation failed: ${error.message}`})});
					});
				}
			} else warning ||= "Level saved, but the character changed. Check the original character before continuing.";
		} catch (error) {
			warning = `${warning || "Level saved."} Could not refresh the sheet: ${error.message}. Reload the character.`;
		}
		if (warning) JqueryUtil.doToast({type: "warning", content: e_({tag: "span", txt: warning}), isAutoHide: false});
		else if (isMulticlass) JqueryUtil.doToast({type: "success", content: e_({tag: "span", txt: `Added ${classData.name} to your character!`})});
		else JqueryUtil.doToast({type: "success", content: `Leveled up to ${classEntry.name} ${newLevel}!`});
	}

	_awardLevelUp ({classEntry, newLevel, asiChoices, selectedFeat, selectedSubclass, selectedSubclassChoice, selectedOptionalFeatures, selectedCombatTraditions, selectedWeaponMasteries, selectedFeatureOptions, selectedClassFeatProgression, selectedExpertise, selectedLanguages, languageGrants, forkedTongueLevelUpPick, selectedScholarSkill, selectedSpellbookSpells, selectedSpellMasterySpells, selectedSignatureSpells, selectedArtificerPlanDecisions, selectedKnownSpells, selectedKnownCantrips, selectedPreparedSpells, selectedPreparedCantrips, stagedSpellSwap, newFeatures, classData}) {
		const prevCombatTraditions = this._state.getCombatTraditions?.() || [];
		const prevWeaponMasteries = this._state.getWeaponMasteries?.() || [];

		// If a subclass was just selected, re-compute features to include actual subclass features
		if (selectedSubclass) {
			// Get the subclass features for this level (replacing placeholders like "Subclass Feature")
			newFeatures = CharacterSheetClassUtils.getLevelFeatures(classData, newLevel, selectedSubclass, this._page.getClassFeatures(), this._page.getSubclassFeatures());

			// CS-BUG-002 / CS-BUG-017a: Catch-up backfill. A subclass can declare
			// features at levels BELOW the subclass-gain level (e.g. TGTT Heroic Soul,
			// Fiendish Bloodline, and The Horror all declare L1 subclass features, but
			// TGTT classes don't grant the subclass until L3). Without this pass those
			// features are lost forever, because the earlier per-level apply runs saw
			// `subclass: null` and so the iterator in getLevelFeatures had nothing to
			// walk.
			//
			// CS-BUG (Round 42): this backfill must run ONLY on the level-up where the
			// subclass is FIRST gained. The original code assumed `selectedSubclass` was
			// truthy only on that level, but the wizard seeds it from `fullSubclassData`
			// (see _pShowLevelUpModal ~L140), so it is truthy on EVERY subsequent
			// level-up too. That re-listed every earlier subclass feature into
			// `newFeatures` each level, which made `seedSubclassFeatureChoices` re-offer
			// fixed-list feature choices (e.g. Moon Bard "Primal Lore" skill) on every
			// level-up. Gate on the live class NOT already having a subclass so the
			// backfill fires exactly once, at the moment of subclass acquisition.
			const liveClassPreLevel = this._state.getClasses().find((/** @type {*} */ c) => c.name === classEntry.name && c.source === classEntry.source);
			const alreadyHadSubclass = !!(liveClassPreLevel?.subclass?.name || liveClassPreLevel?.subclass?.shortName);
			if (!alreadyHadSubclass) {
				for (let earlierLevel = 1; earlierLevel < newLevel; earlierLevel++) {
					const earlierFeatures = CharacterSheetClassUtils.getLevelFeatures(
						classData,
						earlierLevel,
						selectedSubclass,
						this._page.getClassFeatures(),
						this._page.getSubclassFeatures(),
					);
					const earlierSubclassFeatures = earlierFeatures.filter((/** @type {*} */ f) => f.isSubclassFeature);
					if (earlierSubclassFeatures.length) newFeatures.push(...earlierSubclassFeatures);
				}
			}
		}

		// Update class level
		const previousSubclassLevels = this._state.getSubclassSpellGrantLevels();
		const classes = this._state.getClasses();
		const targetClass = classes.find((/** @type {*} */ c) => c.name === classEntry.name && c.source === classEntry.source);
		if (targetClass) {
			targetClass.level = newLevel;
			if (selectedSubclass) {
				// Store subclass info with caster progression for multiclass spell slot calculation
				targetClass.subclass = {
					name: selectedSubclass.name,
					shortName: selectedSubclass.shortName,
					source: selectedSubclass.source,
					casterProgression: selectedSubclass.casterProgression,
					spellcastingAbility: selectedSubclass.spellcastingAbility,
					additionalSpells: selectedSubclass.additionalSpells,
					// `subclassSpells` names the class whose spell list this subclass casts
					// from (BH2022 Profane Soul → Warlock). Unpersisted, `getSubclassSpellListClass`
					// fell back to the parent class and offered an EMPTY picker. See CS-BUG-158.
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
				// Update class-level caster progression if subclass grants spellcasting (like Eldritch Knight)
				if (selectedSubclass.casterProgression && !targetClass.casterProgression) {
					targetClass.casterProgression = selectedSubclass.casterProgression;
					targetClass.spellcastingAbility = selectedSubclass.spellcastingAbility;
				}
			}
			if (selectedSubclassChoice || CharacterSheetClassUtils.hasNamedSubclassChoice(targetClass.subclass)) {
				targetClass.subclassChoice = CharacterSheetClassUtils.normalizeSubclassChoice(selectedSubclassChoice);
			}
		}
		this._state.ensureXpMatchesLevel();

		// Populate subclass-granted always-known/always-prepared spells (domain,
		// oath, circle, sorcerer origin, patron spells, etc.). The level-up wizard
		// mutates `targetClass.level` directly instead of going through
		// `state.addClass()`/`state.levelUp()`, so `applyClassFeatureEffects()`
		// (which normally runs `populateSubclassSpells()`) is never triggered here.
		// Without this call, level-gated subclass spells (e.g. sorcerer origin
		// spells unlocked at level 3/5/7/9) are not added until the next reload.
		this._state.populateSubclassSpells({previousSubclassLevels});

		// Update unarmed strike (monk martial arts die progression)
		this._state.ensureUnarmedStrike();

		// Thelemar rule: applies at CHARACTER level 4, not per-class level 4 (matters for multiclass).
		// targetClass.level was just updated above, so getTotalLevel() already reflects the new character level.
		const isBothAsiAndFeat = this._state.shouldGrantBothAsiAndFeat(this._state.getTotalLevel() || 0);
		let asiDecision = null;
		const applyAsi = () => CharacterSheetClassUtils.applyClassAsi(this._state, {
			className: classEntry.name,
			classSource: classEntry.source,
			classLevel: newLevel,
			characterLevel: this._state.getTotalLevel(),
			asi: asiChoices,
			grantBoth: isBothAsiAndFeat,
		});
		const getSelectedFeatForAcquisition = () => {
			if (!selectedFeat?.repeatable) return selectedFeat;
			const opportunity = CharacterSheetClassUtils.getImprovementOpportunity(classData, newLevel, {
				grantBoth: isBothAsiAndFeat,
				classFeatures: this._page.getClassFeatures(),
			});
			return {
				...selectedFeat,
				sourceDecisionKey: CharacterSheetClassUtils.getImprovementFeatDecisionKey(classData, newLevel, opportunity),
			};
		};

		// Apply ASI and/or feat
		if (isBothAsiAndFeat) {
			asiDecision = applyAsi();

			// Also apply the feat
			if (selectedFeat) {
				if (selectedFeat._featChoices?.optionalFeatures?.length) {
					selectedFeat.choices = {
						...selectedFeat._featChoices,
						optionalFeaturePicks: selectedFeat._featChoices.optionalFeatures.flatMap((/** @type {*} */ group) => group.picks || []),
					};
				} else if (selectedFeat._featChoices) {
					selectedFeat.choices = {...selectedFeat._featChoices};
				}
				const featToAdd = getSelectedFeatForAcquisition();
				const featAdded = this._state.addFeat(featToAdd, {allSpells: this._page.getSpells(), skipAdditionalSpellChoices: CharacterSheetClassUtils.hasCollectedInlineSpellChoices(featToAdd)});
				if (featAdded) CharacterSheetClassUtils.applyFeatBonuses(this._state, featToAdd);
			}
		} else if (selectedFeat) {
			// Normal rules: Feat chosen instead of ASI
			if (selectedFeat._featChoices?.optionalFeatures?.length) {
				selectedFeat.choices = {
					...selectedFeat._featChoices,
					optionalFeaturePicks: selectedFeat._featChoices.optionalFeatures.flatMap((/** @type {*} */ group) => group.picks || []),
				};
			} else if (selectedFeat._featChoices) {
				selectedFeat.choices = {...selectedFeat._featChoices};
			}
			const featToAdd = getSelectedFeatForAcquisition();
			const featAdded = this._state.addFeat(featToAdd, {allSpells: this._page.getSpells(), skipAdditionalSpellChoices: CharacterSheetClassUtils.hasCollectedInlineSpellChoices(featToAdd)});
			// Apply feat bonuses only on a fresh add (applyFeatBonuses writes BASE non-idempotently)
			if (featAdded) CharacterSheetClassUtils.applyFeatBonuses(this._state, featToAdd);
		} else if (asiChoices) {
			asiDecision = applyAsi();
		}

		if (selectedCombatTraditions != null) {
			// Union with already-stored traditions so a subclass tradition choice
			// granted/picked this level never clobbers previously-known ones (bug #3).
			this._state.mergeCombatTraditions([...selectedCombatTraditions]);
		}

		// Apply weapon-mastery selections (bug #12). The picker pre-seeds with any
		// already-known masteries, so this is the full intended set; persist it whole.
		if (Array.isArray(selectedWeaponMasteries)) {
			this._state.setWeaponMasteries([...selectedWeaponMasteries]);
		}

		this._awardOptionalFeatures(selectedOptionalFeatures, classEntry, newLevel);

		// Apply class-level featProgression feat picks (Fighting Style, …). Each synthetic
		// opt carries the chosen feat(s) on `_progressionFeats[]`; add them as real feats and
		// tag them with `classFeatProgression` so respec / removal can cascade-clean.
		if (Array.isArray(selectedClassFeatProgression) && selectedClassFeatProgression.length) {
			for (const opt of selectedClassFeatProgression) {
				if (!Array.isArray(opt?._progressionFeats)) continue;
				for (const slot of opt._progressionFeats) {
					if (!slot || !slot.feat) continue;
					const grantedFeat = slot.feat;
					if (grantedFeat._featChoices?.optionalFeatures?.length) {
						grantedFeat.choices = {
							...grantedFeat._featChoices,
							optionalFeaturePicks: grantedFeat._featChoices.optionalFeatures.flatMap((/** @type {*} */ group) => group.picks || []),
						};
					} else if (grantedFeat._featChoices) {
						grantedFeat.choices = {...grantedFeat._featChoices};
					}
					const added = this._state.addFeat(grantedFeat, {
						allSpells: this._page.getSpells(),
						skipAdditionalSpellChoices: CharacterSheetClassUtils.hasCollectedInlineSpellChoices(grantedFeat),
						classFeatProgression: {
							className: classEntry.name,
							classSource: classEntry.source,
							level: newLevel,
							progressionName: slot.progressionName || opt.name,
						},
					});
					if (added) CharacterSheetClassUtils.applyFeatBonuses(this._state, grantedFeat);
				}
			}
		}

		// Apply selected feature options (specialties, etc. - features with embedded options)
		if (selectedFeatureOptions) {
			const classFeatures = this._page.getClassFeatures();
			const allOptFeatures = this._page.getOptionalFeatures();
			const subclassFeatures = this._page.getSubclassFeatures() || [];
			const optionCatalogs = {classFeatures, subclassFeatures, optionalFeatures: allOptFeatures};
			const currentSubclass = this._state.getClasses().find((/** @type {*} */ c) => c.name === classEntry.name)?.subclass;
			let choiceIndex = 0;
			Object.entries(selectedFeatureOptions).forEach(([featureKey, options]) => {
				options.forEach((/** @type {*} */ opt) => {
					if (!["classFeature", "subclassFeature", "optionalfeature"].includes(opt.type)) return;
					const parentFeature = featureKey.split("_")[0];
					CharacterSheetClassUtils.replaceStructuredFeatureChoice({
						state: this._state,
						page: this._page,
						characterLevel: this._state.getTotalLevel(),
						classLevel: newLevel,
						className: classEntry.name,
						classSource: classEntry.source,
						subclassName: currentSubclass?.name,
						subclassShortName: currentSubclass?.shortName,
						subclassSource: currentSubclass?.source,
						parentFeature,
						parentSource: featureKey.slice(parentFeature.length + 1) || null,
						choiceIndex: choiceIndex++,
						newOption: opt,
						catalogs: optionCatalogs,
						persistHistory: false,
						recalculate: false,
					});

					if (opt.type === "classFeature" && opt.ref) {
						// Apply any skill sub-choices for this specialty
						const choiceKey = `${featureKey}__${opt.name}__${opt.ref || ""}`;
						const skillSelections = this._selectedFeatureSkillChoices[choiceKey];
						if (skillSelections?.length) {
							const skillChoice = this._parseFeatureSkillChoice(opt);
							if (skillChoice) {
								skillSelections.forEach((/** @type {*} */ skill) => {
									const skillKey = skill.toLowerCase().replace(/\s+/g, "");
									if (skillChoice.type === "proficiency") {
										this._state.setSkillProficiency(skillKey, 1);
									} else if (skillChoice.type === "expertise") {
										this._state.setSkillProficiency(skillKey, 2);
									} else if (skillChoice.type === "bonus") {
										this._state.addNamedModifier({
											name: `${opt.name} (${skill})`,
											type: `skill:${skillKey}`,
											value: "proficiency",
											note: `From ${opt.name}: bonus equal to proficiency bonus`,
											enabled: true,
										});
									}
								});
							}
						}
					}
				});
			});
		}

		// Apply selected expertise from features like Deft Explorer Improvement
		if (selectedExpertise) {
			Object.entries(selectedExpertise).forEach(([featureName, skills]) => {
				skills.forEach((/** @type {*} */ skill) => {
					this._state.addExpertise(skill.toLowerCase());
				});
			});
		}

		// Apply Scholar expertise selection (Wizard XPHB level 2)
		if (selectedScholarSkill) {
			this._state.setScholarExpertise(selectedScholarSkill);
		}

		// Apply spell swap (known-casters only)
		if (stagedSpellSwap) {
			const {oldSpell, newSpell} = stagedSpellSwap;
			this._state.removeSpell(oldSpell.id || `${oldSpell.name}|${oldSpell.source}`);
			this._state.addSpell(CharacterSheetClassUtils.buildSpellStateObject(newSpell, {
				sourceFeature: "Spells Known",
				sourceClass: classEntry.name,
				sourceClassSource: classEntry.source,
			}));
		}

		// Apply wizard spellbook spell selections
		if (selectedSpellbookSpells && selectedSpellbookSpells.length > 0) {
			selectedSpellbookSpells.forEach((/** @type {*} */ spell) => {
				this._state.addSpell(CharacterSheetClassUtils.buildSpellStateObject(spell, {
					sourceFeature: "Wizard Spellbook",
					sourceClass: "Wizard",
					sourceClassSource: classEntry.source,
					inSpellbook: true,
				}));
			});
		}
		if (selectedSpellMasterySpells?.length) this._state.setSpellMasterySpells(selectedSpellMasterySpells);
		if (selectedSignatureSpells?.length) this._state.setSignatureSpells(selectedSignatureSpells);

		// Apply known-spell caster spell selections (Sorcerer, Bard, Ranger, Warlock, etc.)
		if (selectedKnownSpells && selectedKnownSpells.length > 0) {
			selectedKnownSpells.forEach((/** @type {*} */ spell) => {
				this._state.addSpell(CharacterSheetClassUtils.buildSpellStateObject(spell, {
					sourceFeature: "Spells Known",
					sourceClass: classEntry.name,
					sourceClassSource: classEntry.source,
				}));
			});
		}

		// Apply known-spell caster cantrip selections
		if (selectedKnownCantrips && selectedKnownCantrips.length > 0) {
			selectedKnownCantrips.forEach((/** @type {*} */ spell) => {
				this._state.addCantrip(CharacterSheetClassUtils.buildCantripStateObject(spell, {
					sourceFeature: "Spells Known",
					sourceClass: classEntry.name,
					sourceClassSource: classEntry.source,
				}));
			});
		}

		if (classEntry.name === "Sorcerer") {
			this._state.setSubclassChoice(classEntry.name, selectedSubclassChoice);
			this._state.ensureDivineSoulKnownSpell(classEntry.name);
		}

		// Apply prepared-spell caster spell selections (XPHB Warlock, etc.)
		if (selectedPreparedSpells && selectedPreparedSpells.length > 0) {
			selectedPreparedSpells.forEach((/** @type {*} */ spell) => {
				this._state.addSpell(CharacterSheetClassUtils.buildSpellStateObject(spell, {
					sourceFeature: "Prepared Spells",
					sourceClass: classEntry.name,
					sourceClassSource: classEntry.source,
					prepared: true,
				}));
			});
		}

		// Apply prepared-spell caster cantrip selections
		if (selectedPreparedCantrips && selectedPreparedCantrips.length > 0) {
			selectedPreparedCantrips.forEach((/** @type {*} */ spell) => {
				this._state.addCantrip(CharacterSheetClassUtils.buildCantripStateObject(spell, {
					sourceFeature: "Prepared Spells",
					sourceClass: classEntry.name,
					sourceClassSource: classEntry.source,
				}));
			});
		}

		// Apply auto-languages from features like Thieves' Cant (which grants both the language AND a choice)
		if (languageGrants && languageGrants.length > 0) {
			for (const grant of languageGrants) {
				if (grant.autoLanguages?.length > 0) {
					grant.autoLanguages.forEach((/** @type {*} */ lang) => this._state.addLanguage(lang));
				}
			}
		}

		// Apply selected languages from features like Deft Explorer Improvement
		if (selectedLanguages) {
			Object.entries(selectedLanguages).forEach(([featureName, languages]) => {
				languages.forEach((/** @type {*} */ lang) => {
					this._state.addLanguage(lang);
				});
			});
		}

		// Apply the Illrigger Forked Tongue Improvement (level 9) swappable language pick. The level
		// is already committed above, so getForkedTongueMaxSwappable() is 3 and the add succeeds; the
		// state API mirrors it into _data.languages and rejects Mictlanian/dupes/over-max.
		if (forkedTongueLevelUpPick && this._state.addForkedTongueSwappableLanguage) {
			this._state.addForkedTongueSwappableLanguage(forkedTongueLevelUpPick);
		}

		// Add new features to character. The shared helper filters placeholders and
		// repeated names while preserving source-qualified level upgrades.
		const existingClassFeatureNames = this._state.getFeatures()
			.filter((/** @type {*} */ f) => f.className === classEntry.name && !f.subclassName && !f.isSubclassFeature)
			.map((/** @type {*} */ f) => f.name.toLowerCase());

		CharacterSheetClassUtils.dedupAndBuildFeatures(
			newFeatures,
			existingClassFeatureNames,
			{
				className: classEntry.name,
				classSource: classData.source,
				level: newLevel,
			},
		).forEach((/** @type {*} */ feature) => this._state.addFeature(feature));

		// Update hit dice
		CharacterSheetClassUtils.updateHitDice(this._state, classData);

		// Update class resources (Ki Points, Rage, etc.)
		CharacterSheetClassUtils.updateClassResources(this._state, classEntry, newLevel, classData);

		// Update spell slots if applicable
		CharacterSheetClassUtils.updateSpellSlots(this._state, classEntry, newLevel, classData);

		// Check for racial spells at the new character level
		CharacterSheetClassUtils.updateRacialSpells(this._state, this._page);

		// Re-apply racial trait entries that unlock at the new character level
		// (e.g. Aasimar "Celestial Revelation" at level 3). Mirrors updateRacialSpells.
		CharacterSheetClassUtils.updateRacialFeatures(this._state, this._page);

		// Record level-up choices in history
		const totalLevel = this._state.getTotalLevel();
		/** @type {*} */ const historyEntry = {
			level: totalLevel,
			class: {
				name: classEntry.name,
				source: classEntry.source,
			},
			classLevel: newLevel,
			choices: {},
			complete: true,
			timestamp: Date.now(),
		};

		// Record feat choice (if any)
		if (selectedFeat) {
			historyEntry.choices.feat = {
				name: selectedFeat.name,
				source: selectedFeat.source,
			};
		}

		// Record ASI choice (if any) - separate from feat for Thelemar rule support
		if (asiChoices && (isBothAsiAndFeat || !selectedFeat)) {
			/** @type {Object<string, *>} */ const asiData = {};
			Parser.ABIL_ABVS.forEach((/** @type {*} */ abl) => {
				if ((/** @type {*} */ (asiChoices))[abl]) {
					asiData[abl] = (/** @type {*} */ (asiChoices))[abl];
				}
			});
			if (Object.keys(asiData).length > 0) {
				historyEntry.choices.asi = asiData;
			}
		}

		// Record subclass selection
		if (selectedSubclass) {
			historyEntry.choices.subclass = {
				name: selectedSubclass.name,
				shortName: selectedSubclass.shortName,
				source: selectedSubclass.source,
			};
		}
		if (selectedSubclassChoice) {
			historyEntry.choices.subclassChoice = CharacterSheetClassUtils.normalizeSubclassChoice(selectedSubclassChoice);
		}

		this._recordOptionalFeatures(historyEntry, selectedOptionalFeatures);

		// Record feature options (fighting styles, specialties, etc.)
		if (selectedFeatureOptions && Object.keys(selectedFeatureOptions).length > 0) {
			/** @type {*[]} */ const featureChoices = [];
			/** @type {*[]} */ const featureChoiceReplay = [];
			Object.entries(selectedFeatureOptions).forEach(([featureName, options]) => {
				const parentFeature = featureName.split("_")[0];
				options.forEach((/** @type {*} */ opt) => {
					const materialized = CharacterSheetClassUtils.materializeFeatureOption(opt, {
						className: classEntry.name,
						classSource: classEntry.source,
						acquisitionLevel: newLevel,
						parentFeature,
						catalogs: {
							classFeatures: this._page.getClassFeatures(),
							subclassFeatures: this._page.getSubclassFeatures() || [],
							optionalFeatures: this._page.getOptionalFeatures(),
						},
						subclassName: classEntry.subclass?.name,
						subclassShortName: classEntry.subclass?.shortName,
						subclassSource: classEntry.subclass?.source,
					});
					featureChoices.push({
						featureName: parentFeature,
						choice: opt.name,
						source: opt.source,
						acquisitionLevel: newLevel,
						ref: opt.ref,
						type: opt.type,
					});
					featureChoiceReplay.push(CharacterSheetClassUtils.buildHistoryFeatureSnapshot(materialized, {
						type: opt.type || "featureOption",
						parentFeature,
						includeEntries: true,
					}));
				});
			});
			if (featureChoices.length > 0) {
				historyEntry.choices.featureChoices = featureChoices;
				historyEntry.choices.replayData = historyEntry.choices.replayData || {};
				historyEntry.choices.replayData.featureChoices = featureChoiceReplay;
			}
		}

		// Record class-level featProgression feat picks (Fighting Style, …) so respec can
		// surface + edit them and re-leveling can replay them.
		if (Array.isArray(selectedClassFeatProgression) && selectedClassFeatProgression.length) {
			/** @type {*[]} */ const classFeatProgressionFeats = [];
			for (const opt of selectedClassFeatProgression) {
				if (!Array.isArray(opt?._progressionFeats)) continue;
				for (const slot of opt._progressionFeats) {
					if (!slot || !slot.feat) continue;
					classFeatProgressionFeats.push({
						progressionName: slot.progressionName || opt.name,
						name: slot.feat.name,
						source: slot.feat.source,
						category: slot.category,
					});
				}
			}
			if (classFeatProgressionFeats.length > 0) {
				historyEntry.choices.classFeatProgressionFeats = classFeatProgressionFeats;
			}
		}

		// Record expertise choices
		if (selectedExpertise && Object.keys(selectedExpertise).length > 0) {
			/** @type {*[]} */ const expertiseList = [];
			Object.values(selectedExpertise).forEach((/** @type {*} */ skills) => {
				skills.forEach((/** @type {*} */ skill) => expertiseList.push(skill.toLowerCase()));
			});
			if (expertiseList.length > 0) {
				historyEntry.choices.expertise = expertiseList;
			}
		}

		// Record language choices
		if (selectedLanguages && Object.keys(selectedLanguages).length > 0) {
			/** @type {*[]} */ const languagesList = [];
			Object.entries(selectedLanguages).forEach(([featureName, langs]) => {
				langs.forEach((/** @type {*} */ lang) => {
					languagesList.push({
						featureName,
						language: lang,
					});
				});
			});
			if (languagesList.length > 0) {
				historyEntry.choices.languages = languagesList;
			}
		}

		// Record scholar skill choice (Sage/Knowledge domain expertise)
		if (selectedScholarSkill) {
			historyEntry.choices.scholarSkill = selectedScholarSkill;
		}

		// Record the Forked Tongue Improvement (level 9) swappable-language pick
		if (forkedTongueLevelUpPick) {
			historyEntry.choices.forkedTongueLanguage = forkedTongueLevelUpPick;
		}

		// Record spellbook spell choices (Wizard)
		if (selectedSpellbookSpells && selectedSpellbookSpells.length > 0) {
			historyEntry.choices.spellbookSpells = selectedSpellbookSpells.map((/** @type {*} */ spell) => ({
				name: spell.name,
				source: spell.source,
				level: spell.level,
			}));
		}
		const toHistorySpells = (/** @type {*[]} */ spells) => (spells || []).map((/** @type {*} */ spell) => ({
			name: spell.name,
			source: spell.source,
			level: spell.level,
		}));
		if (selectedKnownSpells?.length) historyEntry.choices.knownSpells = toHistorySpells(selectedKnownSpells);
		if (selectedKnownCantrips?.length) historyEntry.choices.knownCantrips = toHistorySpells(selectedKnownCantrips);
		if (selectedPreparedSpells?.length) historyEntry.choices.preparedSpells = toHistorySpells(selectedPreparedSpells);
		if (selectedPreparedCantrips?.length) historyEntry.choices.preparedCantrips = toHistorySpells(selectedPreparedCantrips);

		// Record spell swap in history. Persist enough metadata on the *removed* spell that respec
		// can faithfully restore it on teardown (older saves only carried name+source → best-effort).
		if (stagedSpellSwap) {
			historyEntry.choices.spellSwap = {
				removed: {
					name: stagedSpellSwap.oldSpell.name,
					source: stagedSpellSwap.oldSpell.source,
					level: stagedSpellSwap.oldSpell.level,
					school: stagedSpellSwap.oldSpell.school,
					ritual: stagedSpellSwap.oldSpell.ritual || false,
					concentration: stagedSpellSwap.oldSpell.concentration || false,
					prepared: stagedSpellSwap.oldSpell.prepared || false,
				},
				added: {name: stagedSpellSwap.newSpell.name, source: stagedSpellSwap.newSpell.source},
			};
		}

		const nextCombatTraditions = this._state.getCombatTraditions?.() || [];
		if (JSON.stringify(prevCombatTraditions) !== JSON.stringify(nextCombatTraditions)) {
			historyEntry.choices.combatTraditions = [...nextCombatTraditions];
		}

		const nextWeaponMasteries = this._state.getWeaponMasteries?.() || [];
		if (JSON.stringify(prevWeaponMasteries) !== JSON.stringify(nextWeaponMasteries)) {
			historyEntry.choices.weaponMasteries = [...nextWeaponMasteries];
		}

		if (selectedSpellMasterySpells?.length) {
			historyEntry.choices.spellMasterySpells = selectedSpellMasterySpells.map(spell => ({name: spell.name, source: spell.source, level: spell.level}));
		}
		if (selectedSignatureSpells?.length) {
			historyEntry.choices.signatureSpells = selectedSignatureSpells.map(spell => ({name: spell.name, source: spell.source, level: spell.level}));
		}
		if (selectedArtificerPlanDecisions?.length) {
			Object.assign(
				historyEntry.choices,
				globalThis.CharacterSheetArtificerPlans.toHistoryChoices(selectedArtificerPlanDecisions),
			);
		}

		// Record the history entry
		if (asiDecision) historyEntry.decisions = [...(historyEntry.decisions || []), asiDecision];
		this._state.recordLevelChoice(historyEntry);
		this._finalizeLevelFeatures(newFeatures);
	}

	_awardOptionalFeatures (selectedOptionalFeatures, classEntry, newLevel) {
		for (const [featureKey, opts] of Object.entries(selectedOptionalFeatures || {})) {
			for (const opt of opts) {
				if (opt._replaces?.name) this._state.removeFeature(opt._replaces.name, opt._replaces.source);
				// The feature and any feat it grants need the same stable acquisition ID.
				if (!opt.id) opt.id = CryptUtil.uid();
				this._state.addFeature(CharacterSheetClassUtils.buildFeatureStateObject(opt, {
					className: classEntry.name,
					classSource: classEntry.source,
					level: newLevel,
					featureType: "Optional Feature",
					optionalFeatureTypes: opt.featureType || featureKey.split("_"),
				}));
				for (const slot of opt._progressionFeats || []) {
					const grantedFeat = slot?.feat;
					if (!grantedFeat) continue;
					if (grantedFeat._featChoices?.optionalFeatures?.length) {
						grantedFeat.choices = {
							...grantedFeat._featChoices,
							optionalFeaturePicks: grantedFeat._featChoices.optionalFeatures.flatMap(group => group.picks || []),
						};
					} else if (grantedFeat._featChoices) grantedFeat.choices = {...grantedFeat._featChoices};
					const added = this._state.addFeat(grantedFeat, {
						allSpells: this._page.getSpells(),
						skipAdditionalSpellChoices: CharacterSheetClassUtils.hasCollectedInlineSpellChoices(grantedFeat),
						linkedToOptFeature: {id: opt.id, name: opt.name, source: opt.source},
					});
					if (added) CharacterSheetClassUtils.applyFeatBonuses(this._state, grantedFeat);
				}
			}
		}
	}

	_recordOptionalFeatures ({choices}, selectedOptionalFeatures) {
		const picks = [];
		const replay = [];
		for (const [type, opts] of Object.entries(selectedOptionalFeatures || {})) {
			for (const opt of opts) {
				picks.push({name: opt.name, source: opt.source, type, ...(opt._replaces ? {_replaces: {...opt._replaces}} : {})});
				replay.push(CharacterSheetClassUtils.buildHistoryFeatureSnapshot(opt, {type}));
			}
		}
		if (!picks.length) return;
		choices.optionalFeatures = picks;
		choices.replayData ||= {};
		choices.replayData.optionalFeatures = replay;
	}

	_finalizeLevelFeatures (newFeatures) {
		// Expand any refSubclassFeature wrapper gained at this level before passive effects and
		// pending choices are finalized. The catalogs live on the page, while a fresh state
		// created by Builder/spawn does not necessarily inherit them.
		this._state.setClassFeatureCatalog?.(this._page._classFeatures || [], this._page._subclassFeatures || [], this._page.getOptionalFeatures?.() || []);
		this._state.reconcileSubclassFeatureEntries?.();

		// Surface passive feature effects picked this level-up (R20 #15). The wizard
		// mutates `targetClass.level` directly instead of going through
		// `state.addClass()`/`state.levelUp()`, so the registry-driven effect pipeline
		// (`applyClassFeatureEffects()` → resistances / skill-advantage / carry / save
		// modifiers) is otherwise NOT triggered until the next reload. Without this call,
		// freshly-picked specialties that grant a passive effect (e.g. Dark Resilience's
		// fire resistance, Faceless Mask's Stealth/Deception advantage) appear to "do
		// nothing" until the character is reloaded. This is idempotent (clear + reapply)
		// and mirrors what QuickBuild (`charactersheet-quickbuild.js`) and Respec already
		// do; it must run BEFORE `recalculateHp` so any `hpBonus` effects are reflected.
		this._state.applyClassFeatureEffects();

		// Seed before draining once, including choices from the last feature awarded.
		const allSpells = typeof this._page.getFilteredSpellData === "function" ? this._page.getFilteredSpellData({state: this._state}) : [];
		CharacterSheetClassUtils.seedSubclassFeatureChoices(this._state, newFeatures, {allSpells});
	}

	/**
	 * Add multiclass to character
	 */
	async showMulticlass () {
		const context = this._page.getCharacterCommitContext();
		if (!context.isCurrent() || !context.state.getClasses().length) {
			JqueryUtil.doToast({type: "warning", content: "Open a character with a starting class before adding another class."});
			return;
		}
		const wizard = new CharacterSheetLevelUp(this._page, {state: this._page.createCharacterCandidate(context)});
		await wizard._showMulticlassSelector({context});
	}

	async _showMulticlassSelector (draft) {
		const currentClasses = this._state.getClasses();

		// Restrict to allowed sources, then collapse same-named variants (e.g. XPHB Druid vs
		// TGTT Druid) to a single preferred entry so the picker doesn't show visually-identical
		// rows differing only by source — and so multiclassing resolves to the variant whose
		// class features (Specialties, Primal Order, …) actually exist.
		const settings = this._state.getSettings?.() || {};
		const sourceFilteredClasses = this._page.filterByAllowedSources(this._page.getClasses());
		const classes = CharacterSheetClassUtils.dedupeClassesBySourcePreference(sourceFilteredClasses, {
			existingClasses: currentClasses,
			enableTgtt: !!settings.enableTgtt,
		});

		// Filter out classes character already has
		const availableClasses = classes.filter((/** @type {*} */ c) => !currentClasses.some((/** @type {*} */ cc) => cc.name === c.name));

		if (!availableClasses.length) {
			JqueryUtil.doToast({type: "warning", content: "No additional classes available."});
			return;
		}

		// Check total level cap
		const totalLevel = this._state.getTotalLevel();
		if (totalLevel >= 20) {
			JqueryUtil.doToast({type: "warning", content: "Character has reached maximum total level (20)."});
			return;
		}

		// Helper to get primary ability for a class (for multiclass prerequisites)
		const getPrimaryAbility = (/** @type {*} */ classData) => {
			if (!classData.primaryAbility) return null;
			// primaryAbility is an array of ability options
			// Each option is an object like {str: true} or {str: true, dex: true} for "or" choice
			return classData.primaryAbility.map((/** @type {*} */ abilityObj) => {
				return Object.keys(abilityObj).filter((/** @type {*} */ k) => Parser.ABIL_ABVS.includes(k));
			});
		};

		// Use the historical rule checker for explicit thresholds, otherwise the existing primary-ability policy.
		const checkPrerequisites = (/** @type {*} */ newClassData) => {
			// The preferred variant for a new class need not be the one already owned.
			const owned = currentClasses.map(cls => this._page.getClasses().find(c => c.name === cls.name && c.source === cls.source));
			const failedAbilities = globalThis.CharacterSheetProgression._getMulticlassRequirementIssues({
				classData: newClassData,
				additionalClassData: owned,
				state: this._state,
				characterLevel: totalLevel + 1,
				classLevel: 1,
			});
			for (const cls of [newClassData, ...owned.filter(Boolean)]) {
				if (cls.multiclassing?.requirements) continue;
				for (const abilityOptions of getPrimaryAbility(cls) || []) {
					if (abilityOptions.some(abl => this._state.getAbilityScore(abl) >= 13)) continue;
					const abilityNames = abilityOptions.map(a => Parser.attAbvToFull(a)).join(" or ");
					failedAbilities.push(`${cls.name} requires ${abilityNames} 13+`);
				}
			}
			return {met: !failedAbilities.length, failedAbilities};
		};

		// Format prerequisite display for a class
		const formatPrerequisiteDisplay = (/** @type {*} */ classData) => {
			const abilities = getPrimaryAbility(classData);
			if (!abilities?.length) return null;

			return abilities.map((/** @type {*} */ abilityOptions) => {
				const abilityChecks = abilityOptions.map((/** @type {*} */ abl) => {
					const score = this._state.getAbilityScore(abl);
					const met = score >= 13;
					return {abl, score, met, name: Parser.attAbvToFull(abl)};
				});

				// For "or" choices, at least one needs to be met
				const groupMet = abilityChecks.some((/** @type {*} */ c) => c.met);
				return {abilityChecks, groupMet};
			});
		};

		const {eleModalInner: modalInner, doClose} = await CharacterSheetModal.pGetShow({
			title: "📚 Add New Class (Multiclass)",
			isMinHeight0: true,
			isWidth100: true,
			cbClose: () => { draft.closed = true; },
		});
		if (!draft.context.isCurrent()) {
			doClose(false);
			JqueryUtil.doToast({type: "warning", content: "The character changed. Reopen Add Class."});
			return;
		}

		/** @type {*} */ let selectedClass = null;
		let plan;
		let overrideFor;
		/** @type {*} */ let updateConfirmButton = null; // Will be assigned after button is created

		const search = e_({outer: `<input type="text" class="ve-form-control charsheet__modal-search" placeholder="🔍 Search classes...">`});
		const list = e_({outer: `<div class="charsheet__levelup-subclasses" style="max-height: min(60vh, 480px);"></div>`});

		// Selection display showing which class is chosen
		const selectionDisplay = e_({outer: `
			<div class="charsheet__multiclass-selection" style="display: none;">
				<span class="charsheet__multiclass-selection-icon">✅</span>
				<strong>Selected:</strong> <span class="charsheet__multiclass-selection-name"></span>
				<div class="charsheet__multiclass-prereq-status"></div>
			</div>
		`});

		const renderList = (filter = "") => {
			list.innerHTML = "";

			const filtered = availableClasses.filter((/** @type {*} */ c) =>
				c.name.toLowerCase().includes(filter.toLowerCase()),
			);

			if (filtered.length === 0) {
				list.insertAdjacentHTML("beforeend", `<div class="ve-muted p-2 text-center">No matching classes found</div>`);
				return;
			}

			filtered.forEach((/** @type {*} */ cls) => {
				// Get hit die info
				const hitDie = cls.hd?.faces ? `d${cls.hd.faces}` : "—";
				// Get primary ability if available
				const spellcaster = cls.spellcastingAbility
					? `✨ Spellcaster (${Parser.attAbvToFull(cls.spellcastingAbility)})`
					: "";

				// Get prerequisite info
				const prereqInfo = formatPrerequisiteDisplay(cls);
				let prereqHtml = "";
				if (prereqInfo) {
					const prereqParts = prereqInfo.map((/** @type {*} */ group) => {
						const abilityStrs = group.abilityChecks.map((/** @type {*} */ c) => {
							const icon = c.met ? "✅" : "❌";
							return `${icon} ${c.name} ${c.score}/13`;
						}).join(" or ");
						return abilityStrs;
					});
					prereqHtml = `<div class="charsheet__multiclass-prereq ve-small ve-muted">📋 Prerequisite: ${prereqParts.join(", ")}</div>`;
				}

				const item = ee`
					<div class="charsheet__levelup-option" data-class-name="${cls.name}">
						<div class="charsheet__levelup-option-header">
							<input type="radio" name="multiclass-choice" value="${cls.name}">
							<strong>${cls.name}</strong>
							<span class="ve-muted ml-1">(${Parser.sourceJsonToAbv(cls.source)})</span>
						</div>
						<div class="charsheet__levelup-option-description ve-small">
							<span class="charsheet__class-stat">❤️ Hit Die: ${hitDie}</span>
							${spellcaster ? `<span class="charsheet__class-stat">${spellcaster}</span>` : ""}
						</div>
						${prereqHtml}
					</div>
				`;

				item.addEventListener("click", () => {
					if (draft.closed || mainContent.inert) return;
					let prereqCheck;
					try {
						prereqCheck = checkPrerequisites(cls);
						plan = this._getMulticlassPlan(cls);
					} catch (error) {
						selectedClass = plan = null;
						selectionDisplay.style.display = "none";
						updateConfirmButton(null, null);
						JqueryUtil.doToast({type: "danger", content: e_({tag: "span", txt: `Could not load ${cls.name} choices. ${error.message}`})});
						return;
					}
					list.querySelectorAll(".charsheet__levelup-option").forEach((/** @type {*} */ el) => el.classList.remove("selected"));
					list.querySelectorAll("input[type='radio']").forEach((/** @type {*} */ el) => el.checked = false);
					item.classList.add("selected");
					item.querySelector("input[type='radio']").checked = true;
					selectedClass = cls;
					overrideFor = null;

					// Update selection display
					selectionDisplay.querySelector(".charsheet__multiclass-selection-name").textContent = cls.name;

					// Check and display prerequisite status
					const prereqStatus = selectionDisplay.querySelector(".charsheet__multiclass-prereq-status");
					if (prereqCheck.met) {
						prereqStatus.innerHTML = `<span class="text-success">✅ Prerequisites met</span>`;
					} else {
						prereqStatus.replaceChildren(e_({tag: "span", clazz: "text-danger", txt: `❌ ${prereqCheck.failedAbilities.join("; ")}`}));
					}
					selectionDisplay.style.display = "";

					// Update confirm button (will be set after button is created)
					if (typeof updateConfirmButton === "function") updateConfirmButton(cls, prereqCheck);
				});

				list.append(item);
			});
		};

		search.addEventListener("input", (/** @type {*} */ e) => renderList(e.target.value));
		renderList();

		const mainContent = ee`<div class="charsheet__multiclass-body">
			<div class="charsheet__modal-info-banner charsheet__modal-info-banner--info">
				<div class="charsheet__modal-info-banner-icon">📚</div>
				<div class="charsheet__modal-info-banner-content">
					<div class="ve-small">Start at level 1 in the new class — your character must meet both classes' ability prerequisites.</div>
				</div>
			</div>
			<div class="charsheet__modal-search-wrapper">
				${search}
				<span class="charsheet__modal-search-count">${availableClasses.length} classes</span>
			</div>
			${list}
			${selectionDisplay}
		</div>`;
		modalInner.append(mainContent);

		// Footer buttons
		const btnCancel = e_({outer: `<button class="ve-btn ve-btn-default">Cancel</button>`});
		btnCancel.addEventListener("click", () => doClose(false));
		const btnConfirm = e_({outer: `<button class="ve-btn ve-btn-primary" disabled><span class="btn-text">Select a Class</span></button>`});
		const reviewHost = e_({tag: "div", clazz: "charsheet__levelup-review"});
		const getSelections = () => !plan || plan.hasChoices ? null : {
			isMulticlass: true, classData: selectedClass, features: plan.features,
		};
		this._bindLevelReview({draft, reviewHost, getSelections, body: mainContent});

		/** @type {*} */ let currentPrereqCheck = null;

		// Assign update function now that button exists
		updateConfirmButton = (/** @type {*} */ cls, /** @type {*} */ prereqCheck) => {
			currentPrereqCheck = prereqCheck;
			if (cls) {
				const prereqsMet = prereqCheck?.met !== false;
				if (prereqsMet) {
					btnConfirm.querySelector(".btn-text").textContent = `Add ${cls.name} (Level 1)`;
					btnConfirm.classList.remove("ve-btn-warning"); btnConfirm.classList.add("ve-btn-primary");
				} else {
					btnConfirm.querySelector(".btn-text").textContent = `Add ${cls.name} Anyway`;
					btnConfirm.classList.remove("ve-btn-primary"); btnConfirm.classList.add("ve-btn-warning");
				}
				btnConfirm.disabled = false;
			} else {
				btnConfirm.querySelector(".btn-text").textContent = "Select a Class";
				btnConfirm.classList.remove("ve-btn-warning"); btnConfirm.classList.add("ve-btn-primary");
				btnConfirm.disabled = true;
			}
		};

		const beforeApply = async () => {
			const selected = selectedClass;
			const check = () => {
				if (!draft.context.isCurrent() || selected !== selectedClass) throw new Error("The character or selection changed. Reopen Add Class.");
			};
			check();
			if (!currentPrereqCheck.met && overrideFor !== selected) {
				const failedList = currentPrereqCheck.failedAbilities.map(a => `<li>${CharacterSheetClassUtils.escapeHtml(a)}</li>`).join("");
				const confirmAnyway = await InputUiUtil.pGetUserBoolean({
					title: "Multiclass Prerequisites Not Met",
					htmlDescription: `<p>Your character does not meet the multiclass prerequisites:</p>
						<ul>${failedList}</ul>
						<p>Add this class anyway?</p>`,
					textYes: "Add Anyway",
					textNo: "Cancel",
				});
				if (confirmAnyway !== true || draft.closed) return false;
				check();
				overrideFor = selected;
			}

			if (!plan.hasChoices) return true;
			await doClose(true);
			try {
				await this._showMulticlassChoices(selected, plan, {context: draft.context});
			} catch (error) {
				JqueryUtil.doToast({type: "danger", content: e_({tag: "span", txt: `Could not open ${selected.name} choices. Reopen Add Class. ${error.message}`})});
			}
			return false;
		};
		btnConfirm.addEventListener("click", () => this._pSubmitLevel({
			draft, body: mainContent, finish: btnConfirm, doClose, getSelections, beforeApply,
		}));

		modalInner.append(reviewHost);
		modalInner.append(ee`<div class="ve-flex-v-center ve-flex-h-right mt-3">
			${btnCancel}
			${btnConfirm}
		</div>`);
	}

	/**
	 * Compute the selectable skills for a multiclass skill grant, excluding skills
	 * the character is already proficient in.
	 *
	 * `getSkillProficiencies()` returns an OBJECT keyed by canonicalised skill ids
	 * (e.g. `animalhandling`), while grant lists use spaced/lowercase names
	 * (e.g. `"animal handling"`, or `Object.keys(Parser.SKILL_TO_ATB_ABV)` for Bard).
	 * Both sides are reduced to the same canonical form (`lowercase, spaces stripped`
	 * — matching how skills are stored when applied) before comparing.
	 *
	 * @param {*} skillGrant `{count, from: string[]}` or falsy
	 * @returns {{availableSkills: string[], effectiveCount: number}} available skill
	 *   names (original grant casing, de-duplicated, non-strings dropped) and the
	 *   number that can actually be picked (clamped to what remains), never
	 *   NaN/negative.
	 */
	_getMulticlassSkillOptions (/** @type {*} */ skillGrant) {
		if (!skillGrant || !Array.isArray(skillGrant.from)) return {availableSkills: [], effectiveCount: 0};
		const norm = (/** @type {*} */ s) => String(s).toLowerCase().replace(/\s+/g, "");
		const have = new Set(Object.keys(this._state.getSkillProficiencies?.() || {}).map(norm));
		const seen = new Set();
		const availableSkills = skillGrant.from.filter((/** @type {*} */ s) => {
			// Guard against malformed/homebrew grant lists: skip non-strings (they would
			// later throw on `.split`/`.toLowerCase` in the picker) and de-duplicate by
			// canonical id so the same skill can't be offered/required twice.
			if (typeof s !== "string" || !s.trim()) return false;
			const key = norm(s);
			if (have.has(key) || seen.has(key)) return false;
			seen.add(key);
			return true;
		});
		const requestedCount = Math.max(0, Math.floor(Number(skillGrant.count) || 0));
		return {availableSkills, effectiveCount: Math.min(requestedCount, availableSkills.length)};
	}

	_getMulticlassPlan (selectedClass) {
		// Get level 1 features
		const features = CharacterSheetClassUtils.getLevelFeatures(selectedClass, 1, undefined, this._page.getClassFeatures(), this._page.getSubclassFeatures());

		// Get optional feature gains (Fighting Style, etc.)
		const optionalFeatureGains = CharacterSheetClassUtils.getOptionalFeatureGains(selectedClass, 0, 1, this._state);

		// Get feature options (choices within features)
		const featureOptionGroups = CharacterSheetClassUtils.getFeatureOptionsForLevel(features, 1, this._page.getClassFeatures())
			// Filter out option groups where ALL options are optional features — those are
			// handled by optionalfeatureProgression in the Class Options step
			.filter((/** @type {*} */ optGroup) => !optGroup.options.every((/** @type {*} */ opt) => opt.type === "optionalfeature"));

		// Get multiclass skill grant info
		const multiclassSkillGrants = {
			"Bard": {count: 1, from: Object.keys(Parser.SKILL_TO_ATB_ABV)}, // Any skill
			"Ranger": {count: 1, from: ["animal handling", "athletics", "insight", "investigation", "nature", "perception", "stealth", "survival"]},
			"Rogue": {count: 1, from: ["acrobatics", "athletics", "deception", "insight", "intimidation", "investigation", "perception", "performance", "persuasion", "sleight of hand", "stealth"]},
		};
		const skillGrant = selectedClass.multiclassing
			? selectedClass.multiclassing.proficienciesGained?.skills?.[0]?.choose
			: (/** @type {*} */ (multiclassSkillGrants))[selectedClass.name];
		// Skills the character can still choose from this grant (already-known skills
		// are filtered out via canonical normalization). `effectiveCount` is clamped to
		// what actually remains so an all-known character is never forced to pick more
		// than is possible.
		const {availableSkills, effectiveCount: skillChoiceCount} = this._getMulticlassSkillOptions(skillGrant);
		const hasSkillChoices = skillChoiceCount > 0;

		// Multiclass tool grants (e.g. Bard: one musical instrument of your choice). Read
		// from the actual class data (`multiclassing.proficienciesGained.toolProficiencies`)
		// rather than a hardcoded table, so any class whose multiclass entry grants an
		// instrument choice surfaces one here.
		const multiclassToolGrant = this._getMulticlassInstrumentGrant(selectedClass);
		const hasToolChoices = !!multiclassToolGrant;

		// This is the size of the offer, not the casting model: some known casters
		// also store their progression in preparedSpellsProgression.
		const isWizardMulticlass = selectedClass.name === "Wizard";
		const progression = selectedClass.spellsKnownProgression || selectedClass.preparedSpellsProgression;
		const multiclassSpellGain = isWizardMulticlass ? 6 : progression?.[0] || 0;
		const multiclassCantripGain = isWizardMulticlass
			? selectedClass.cantripProgression?.[0] || 3
			: progression ? selectedClass.cantripProgression?.[0] || 0 : 0;
		const hasSpellChoices = multiclassSpellGain > 0 || multiclassCantripGain > 0;

		// Classes that gain their subclass at level 1 (2014 Cleric/Sorcerer/Warlock and
		// homebrew equivalents) must pick it now, so its level-1 features and
		// always-prepared spells (e.g. cleric domain spells) are granted on multiclass-in.
		const needsSubclass = CharacterSheetClassUtils.levelGrantsSubclass(selectedClass, 1);

		return {
			hasChoices: !!(optionalFeatureGains.length || featureOptionGroups.length || hasSkillChoices || hasSpellChoices || hasToolChoices || needsSubclass),
			features,
			optionalFeatureGains,
			featureOptionGroups,
			needsSubclass,
			skillGrant,
			availableSkills,
			skillChoiceCount,
			hasSkillChoices,
			multiclassToolGrant,
			hasToolChoices,
			isWizardMulticlass,
			multiclassSpellGain,
			multiclassCantripGain,
			hasSpellChoices,
		};
	}

	async _showMulticlassChoices (selectedClass, plan, draft) {
		const {
			features, optionalFeatureGains, featureOptionGroups, needsSubclass,
			skillGrant, availableSkills, skillChoiceCount, hasSkillChoices, multiclassToolGrant, hasToolChoices,
			isWizardMulticlass, multiclassSpellGain, multiclassCantripGain, hasSpellChoices,
		} = plan;
		const multiclassMaxSpellLevel = 1;
		this._selectedClass = selectedClass;

		/** @type {Object<string, *>} */ let selectedOptionalFeatures = {};
		/** @type {Object<string, *>} */ let selectedFeatureOptions = {};
		/** @type {*[]} */ let selectedSkills = [];
		/** @type {*[]} */ let selectedTools = [];
		/** @type {*[]} */ let selectedMulticlassSpells = [];
		/** @type {*[]} */ let selectedMulticlassCantrips = [];
		/** @type {*} */ let selectedMulticlassSubclass = null;

		const content = e_({outer: `<div></div>`});

		// Info about what choices need to be made
		const choicesList = [];
		if (needsSubclass) {
			choicesList.push(`a ${(selectedClass.subclassTitle || "subclass").toLowerCase()}`);
		}
		if (optionalFeatureGains.length) {
			optionalFeatureGains.forEach((/** @type {*} */ g) => choicesList.push(`${g.newCount} ${g.name}`));
		}
		if (featureOptionGroups.length) {
			featureOptionGroups.forEach((/** @type {*} */ g) => choicesList.push(`${g.count} option(s) for ${g.featureName}`));
		}
		if (hasSkillChoices) {
			choicesList.push(`${skillChoiceCount} skill proficienc${skillChoiceCount > 1 ? "ies" : "y"}`);
		}
		if (hasToolChoices) {
			choicesList.push(`${multiclassToolGrant.count} musical instrument${multiclassToolGrant.count > 1 ? "s" : ""}`);
		}
		if (multiclassSpellGain > 0) {
			choicesList.push(`${multiclassSpellGain} spell${multiclassSpellGain !== 1 ? "s" : ""} (optional)`);
		}
		if (multiclassCantripGain > 0) {
			choicesList.push(`${multiclassCantripGain} cantrip${multiclassCantripGain !== 1 ? "s" : ""} (optional)`);
		}

		content.insertAdjacentHTML("beforeend", `
			<div class="alert alert-info mb-3">
				<strong>🎯 Make Your Choices</strong><br>
				<span class="ve-small">As a level 1 ${selectedClass.name}, you need to select: ${choicesList.join(", ")}</span>
			</div>
		`);

		// Render subclass selection for classes that gain a subclass at level 1. Selecting
		// a subclass drives the domain-spell grant: _awardMulticlass threads it into
		// addClass, whose applyClassFeatureEffects() → populateSubclassSpells() grants the
		// subclass's always-prepared spells (level-gated). Reuses the level-up picker.
		if (needsSubclass) {
			const subclassSection = e_({outer: `<div class="charsheet__levelup-section mb-3">
				<h5>📚 ${selectedClass.subclassTitle || "Subclass"}</h5>
				<p class="ve-small ve-muted">Choose your ${(selectedClass.subclassTitle || "subclass").toLowerCase()} (gained at level 1).</p>
			</div>`});
			const subclassPicker = this._renderSubclassSelectionCompact(selectedClass, (/** @type {*} */ subclass) => {
				selectedMulticlassSubclass = subclass;
			});
			subclassSection.append(subclassPicker);
			content.append(subclassSection);
		}

		// Render skill selection for multiclass (if applicable). `availableSkills` /
		// `skillChoiceCount` were computed above from a normalized comparison against
		// the character's existing proficiencies.
		if (skillGrant) {
			const skillPrompt = hasSkillChoices
				? `Select ${skillChoiceCount} skill${skillChoiceCount > 1 ? "s" : ""} to gain proficiency in:`
				: `You are already proficient in every skill this class can grant — no skill choice needed.`;
			const skillSection = e_({outer: `<div class="charsheet__levelup-section mb-3">
				<h5>🎓 Skill Proficiency</h5>
				<p class="ve-small ve-muted">${skillPrompt}</p>
				<div class="charsheet__skill-choice-list"></div>
			</div>`});

			const skillList = skillSection.querySelector(".charsheet__skill-choice-list");
			availableSkills.forEach((/** @type {*} */ skill) => {
				const skillName = skill.split(" ").map((/** @type {*} */ w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
				const checkbox = e_({outer: `<label class="charsheet__skill-choice-item">
					<input type="checkbox" value="${skill}">
					<span>${skillName}</span>
				</label>`});

				checkbox.querySelector("input").addEventListener("change", /** @this {*} */ function () {
					const isChecked = this.checked;
					const value = this.value;

					if (isChecked) {
						if (selectedSkills.length < skillChoiceCount) {
							selectedSkills.push(value);
						} else {
							this.checked = false;
							JqueryUtil.doToast({type: "warning", content: `You can only select ${skillChoiceCount} skill${skillChoiceCount > 1 ? "s" : ""}.`});
						}
					} else {
						selectedSkills = selectedSkills.filter((/** @type {*} */ s) => s !== value);
					}
				});

				skillList.append(checkbox);
			});

			content.append(skillSection);
		}

		// Render musical-instrument selection for multiclass (e.g. Bard). Mirrors the
		// Builder's "Choose a musical instrument" dropdown so the chosen instrument is
		// applied as a tool proficiency via addToolProficiency.
		if (hasToolChoices) {
			const {count: instrumentCount, options: instrumentOptions} = multiclassToolGrant;
			selectedTools = new Array(instrumentCount).fill("");

			const toolSection = e_({outer: `<div class="charsheet__levelup-section mb-3">
				<h5>🎵 Musical Instrument</h5>
				<p class="ve-small ve-muted">Choose ${instrumentCount} musical instrument${instrumentCount > 1 ? "s" : ""} to gain proficiency in:</p>
				<div class="charsheet__tool-choice-list"></div>
			</div>`});

			const toolList = toolSection.querySelector(".charsheet__tool-choice-list");
			for (let i = 0; i < instrumentCount; ++i) {
				const selectEl = e_({outer: `<select class="ve-form-control form-control--minimal mb-1">
					<option value="">-- Select Musical Instrument --</option>
				</select>`});
				instrumentOptions.forEach((/** @type {*} */ instrument) => {
					selectEl.append(e_({outer: `<option value="${instrument}">${(/** @type {*} */ (instrument)).toTitleCase()}</option>`}));
				});
				selectEl.addEventListener("change", /** @this {*} */ function () {
					selectedTools[i] = this.value;
				});
				toolList.append(selectEl);
			}

			content.append(toolSection);
		}

		// Render optional features selection (Fighting Style, etc.)
		if (optionalFeatureGains.length) {
			const optSection = this._renderOptionalFeaturesSelection(selectedClass, optionalFeatureGains, (/** @type {*} */ featureType, /** @type {*} */ featuresList) => {
				selectedOptionalFeatures[featureType] = featuresList;
			}, 1, {existingSelections: selectedOptionalFeatures, levelContext: {className: selectedClass.name, classSource: selectedClass.source, newClassLevel: 1, isMulticlass: true}});
			content.append(optSection);
		}

		// Render feature options selection
		if (featureOptionGroups.length) {
			const featOptSection = this._renderFeatureOptionsSelection(featureOptionGroups, (/** @type {*} */ featureKey, /** @type {*} */ options) => {
				selectedFeatureOptions[featureKey] = options;
				// Druid "Magician" (Primal Order) grants one extra cantrip — re-render the
				// spell picker so the bonus pick appears/disappears as the choice changes.
				if (selectedClass.name === "Druid") renderMcSpellPicker?.();
			});
			content.append(featOptSection);
		}

		// Render spell selection for multiclass casters. The picker lives in a stable host so
		// it can be re-rendered reactively when a feature option (Druid Magician) changes the
		// cantrip budget, preserving any already-picked spells/cantrips.
		/** @type {(() => void)|null} */ let renderMcSpellPicker = null;
		if (hasSpellChoices) {
			const allSpells = this._page.getFilteredSpellData({state: this._state});
			const knownSpellIds = new Set([
				...(this._state.getSpells?.() || []),
				...(this._state.getCantripsKnown?.() || []),
			].map((/** @type {*} */ s) => `${s.name}|${s.source}`));

			const spellPickerHost = e_({outer: `<div></div>`});
			content.append(spellPickerHost);

			renderMcSpellPicker = () => {
				const magicianBonus = selectedClass.name === "Druid"
					? CharacterSheetClassUtils.getMagicianBonusCantripCount(Object.values(selectedFeatureOptions).flat())
					: 0;
				const effectiveCantripGain = multiclassCantripGain + magicianBonus;
				spellPickerHost.innerHTML = "";

				if (isWizardMulticlass) {
					const spellbookContent = CharacterSheetSpellPicker.renderWizardSpellbookPicker(/** @type {*} */ ({
						spellCount: multiclassSpellGain,
						maxSpellLevel: multiclassMaxSpellLevel,
						allSpells,
						knownSpellIds,
						className: selectedClass.name,
						subclass: null,
						getHoverLink: (/** @type {*} */ page, /** @type {*} */ name, /** @type {*} */ source) => CharacterSheetPage.getHoverLink(page, name, source),
						getSpellHoverLink: this._page.buildSpellHoverLinkFn(),
						cantripCount: effectiveCantripGain,
						onSelect: (/** @type {*} */ spells) => { selectedMulticlassSpells = spells; },
						onSelectCantrips: (/** @type {*} */ cantrips) => { selectedMulticlassCantrips = cantrips; },
						preSelectedSpells: selectedMulticlassSpells,
						preSelectedCantrips: selectedMulticlassCantrips,
					}));
					spellPickerHost.append(spellbookContent);
				} else {
					const spellPickerContent = CharacterSheetSpellPicker.renderKnownSpellPicker(/** @type {*} */ ({
						className: selectedClass.name,
						classSource: selectedClass.source,
						spellCount: multiclassSpellGain,
						cantripCount: effectiveCantripGain,
						maxSpellLevel: multiclassMaxSpellLevel,
						allSpells,
						knownSpellIds,
						getHoverLink: (/** @type {*} */ page, /** @type {*} */ name, /** @type {*} */ source) => CharacterSheetPage.getHoverLink(page, name, source),
						getSpellHoverLink: this._page.buildSpellHoverLinkFn(),
						subclass: null,
						additionalClassNames: CharacterSheetClassUtils.getAdditionalSpellListClasses({
							className: selectedClass.name,
							subclass: null,
						}),
						onSelect: (/** @type {*} */ spells, /** @type {*} */ cantrips) => {
							selectedMulticlassSpells = spells;
							selectedMulticlassCantrips = cantrips;
						},
						preSelectedSpells: selectedMulticlassSpells,
						preSelectedCantrips: selectedMulticlassCantrips,
					}));
					spellPickerHost.append(spellPickerContent);
				}
			};

			renderMcSpellPicker();
		}

		const {eleModalInner: modalInner, doClose} = await CharacterSheetModal.pGetShow({
			title: `${selectedClass.name} - Level 1 Choices`,
			isMinHeight0: true,
			isWidth100: true,
			cbClose: () => { draft.closed = true; },
		});
		if (!draft.context.isCurrent()) {
			doClose(false);
			JqueryUtil.doToast({type: "warning", content: "The character changed. Reopen Add Class."});
			return;
		}
		modalInner.append(content);
		const getSelections = () => ({
			isMulticlass: true,
			classData: selectedClass,
			features,
			selectedOptionalFeatures,
			selectedFeatureOptions,
			selectedSkills,
			selectedSpells: selectedMulticlassSpells,
			selectedCantrips: selectedMulticlassCantrips,
			selectedTools: selectedTools.filter(Boolean),
			selectedSubclass: selectedMulticlassSubclass,
		});
		const reviewHost = e_({tag: "div", clazz: "charsheet__levelup-review"});
		modalInner.append(reviewHost);
		this._bindLevelReview({draft, reviewHost, getSelections, body: content});

		// Footer buttons
		const btnCancel = e_({outer: `<button class="ve-btn ve-btn-default">Cancel</button>`});
		btnCancel.addEventListener("click", () => doClose(false));
		const btnConfirm = e_({outer: `<button class="ve-btn ve-btn-primary">Confirm & Add ${selectedClass.name}</button>`});
		const missing = (message, preferSelector) => {
			JqueryUtil.doToast({type: "warning", content: e_({tag: "span", txt: message})});
			CharacterSheetModal.focusFirst(content, {preferSelector});
		};
		btnConfirm.addEventListener("click", async () => {
			if (draft.busy || draft.closed || draft.committed) return;
			// Require a subclass selection when the class gains one at level 1.
			if (needsSubclass && !selectedMulticlassSubclass) {
				return missing(`Please select a ${(selectedClass.subclassTitle || "subclass").toLowerCase()}.`, "[name=subclass-choice-wizard]");
			}

			// Validate optional features
			for (const gain of optionalFeatureGains) {
				const featureKey = gain.featureTypes.join("_");
				const selected = selectedOptionalFeatures[featureKey] || [];
				if (selected.length < gain.newCount) {
					return missing(`Please select ${gain.newCount} ${gain.name}.`, ".charsheet__levelup-opt-list input:not(:disabled)");
				}
			}
			const [missingFeat] = this._validateOptFeatureFeatProgressionPicks(selectedOptionalFeatures).missing;
			if (missingFeat) return missing(`Please finish your feat selection: ${missingFeat.optName}: ${missingFeat.slot}.`, ".charsheet__levelup-opt-feat-progression select");

			// Validate feature options
			for (const optGroup of featureOptionGroups) {
				const featureKey = `${optGroup.featureName}_${optGroup.featureSource || ""}`;
				const selected = selectedFeatureOptions[featureKey] || [];
				if (selected.length < optGroup.count) {
					return missing(`Please select ${optGroup.count} option(s) for ${optGroup.featureName}.`, ".charsheet__levelup-feat-opt-list input");
				}
				for (const option of selected) {
					const choice = this._parseFeatureSkillChoice(option);
					if (!choice) continue;
					const available = CharacterSheetClassUtils.resolveFeatureSkillChoiceOptions(choice, this._state);
					const chosen = this._selectedFeatureSkillChoices[`${featureKey}__${option.name}__${option.ref || ""}`] || [];
					if (chosen.length < Math.min(choice.count, available.length)) {
						return missing(`Choose the remaining skills for ${option.name}.`, ".charsheet__levelup-feat-skill-sub-choice input");
					}
				}
			}

			// Validate skill selections. Gate on the clamped effective count so an
			// all-known / underflow multiclass (no legal skills left) can still confirm
			// instead of being stuck on an impossible requirement.
			if (skillGrant && selectedSkills.length < skillChoiceCount) {
				return missing(`Please select ${skillChoiceCount} skill proficienc${skillChoiceCount > 1 ? "ies" : "y"}.`, ".charsheet__skill-choice-item input");
			}

			// Validate musical-instrument selections.
			if (hasToolChoices && new Set(selectedTools.filter(Boolean)).size < multiclassToolGrant.count) {
				return missing(`Please select ${multiclassToolGrant.count} musical instrument${multiclassToolGrant.count > 1 ? "s" : ""}.`, ".charsheet__tool-choice-list select");
			}

			// Spell/cantrip selections are intentionally optional, matching the
			// regular level-up, Builder, and Quick Build flows: whatever the player
			// picked is applied, and any remaining unspent spell/cantrip slots can be
			// filled later from the Spells tab (the per-class card shows count/max
			// room). We deliberately do not gate Confirm on under-filled spell pools.

			await this._pSubmitLevel({draft, body: content, finish: btnConfirm, doClose, getSelections});
		});

		modalInner.append(ee`<div class="ve-flex-v-center ve-flex-h-right mt-3">
			${btnCancel}
			${btnConfirm}
		</div>`);
	}

	/** Positional adapter for direct award callers. Both dialogs use the same named selections. */
	async _applyMulticlass (/** @type {*} */ selectedClass, /** @type {*} */ features, /** @type {*} */ selectedOptionalFeatures, /** @type {*} */ selectedFeatureOptions, /** @type {*} */ selectedSkills = [], /** @type {*} */ selectedSpells = [], /** @type {*} */ selectedCantrips = [], /** @type {*} */ selectedTools = [], /** @type {*} */ selectedSubclass = null) {
		return this._applyLevelUp({
			isMulticlass: true,
			classData: selectedClass,
			features,
			selectedOptionalFeatures,
			selectedFeatureOptions,
			selectedSkills,
			selectedSpells,
			selectedCantrips,
			selectedTools,
			selectedSubclass,
		});
	}

	_awardMulticlass ({selectedClass, features, selectedOptionalFeatures = {}, selectedFeatureOptions = {}, selectedSkills = [], selectedSpells = [], selectedCantrips = [], selectedTools = [], selectedSubclass = null}) {
		// Resolve the picked subclass to full data (incl. additionalSpells) for classes
		// that gain their subclass at level 1. Passing additionalSpells into addClass lets
		// applyClassFeatureEffects() → populateSubclassSpells() grant the subclass's
		// always-prepared spells (e.g. cleric domain spells), level-gated by class level.
		const resolvedSubclass = selectedSubclass
			? (CharacterSheetClassUtils.resolveFullSubclass(selectedSubclass, selectedClass) || selectedSubclass)
			: null;

		// Add class at level 1 with caster info for multiclass spell slot calculation
		this._state.addClass({
			name: selectedClass.name,
			source: selectedClass.source,
			level: 1,
			subclass: resolvedSubclass ? {
				name: resolvedSubclass.name,
				shortName: resolvedSubclass.shortName,
				source: resolvedSubclass.source,
				casterProgression: resolvedSubclass.casterProgression,
				spellcastingAbility: resolvedSubclass.spellcastingAbility,
				additionalSpells: resolvedSubclass.additionalSpells,
			} : null,
			casterProgression: selectedClass.casterProgression || null,
			spellcastingAbility: selectedClass.spellcastingAbility || null,
			// Spell progression arrays for 2024/TGTT classes
			preparedSpellsProgression: selectedClass.preparedSpellsProgression,
			spellsKnownProgression: selectedClass.spellsKnownProgression,
			cantripProgression: selectedClass.cantripProgression,
		});

		// When a subclass was chosen, recompute the level-1 features WITH the subclass so
		// its subclass features are granted too; the gainSubclassFeature placeholder is
		// skipped in favour of the real subclass features (mirrors the Builder).
		const featuresToAdd = resolvedSubclass
			? CharacterSheetClassUtils.getLevelFeatures(selectedClass, 1, resolvedSubclass, this._page.getClassFeatures?.() || [], this._page.getSubclassFeatures?.() || [])
			: features;

		// Add first level features
		featuresToAdd.forEach((/** @type {*} */ f) => {
			if (resolvedSubclass && f.gainSubclassFeature) return; // placeholder replaced by real subclass feature
			this._state.addFeature(CharacterSheetClassUtils.buildFeatureStateObject(f, {
				className: f.className || selectedClass.name,
				classSource: f.classSource || selectedClass.source,
				level: f.level || 1,
				featureType: "Class",
			}));
		});

		this._awardOptionalFeatures(selectedOptionalFeatures, selectedClass, 1);

		// Add selected feature options
		for (const [featureKey, options] of Object.entries(selectedFeatureOptions)) {
			const [featureName] = featureKey.split("_");
			for (const option of options) {
				this._state.addFeature(CharacterSheetClassUtils.materializeFeatureOption(option, {
					className: selectedClass.name,
					classSource: selectedClass.source,
					acquisitionLevel: 1,
					parentFeature: featureName,
					catalogs: {
						classFeatures: this._page.getClassFeatures(),
						subclassFeatures: this._page.getSubclassFeatures() || [],
						optionalFeatures: this._page.getOptionalFeatures(),
					},
					subclassName: resolvedSubclass?.name,
					subclassShortName: resolvedSubclass?.shortName,
					subclassSource: resolvedSubclass?.source,
				}));

				// Apply any skill sub-choices for this specialty
				const choiceKey = `${featureKey}__${option.name}__${option.ref || ""}`;
				const skillSelections = this._selectedFeatureSkillChoices[choiceKey];
				if (skillSelections?.length) {
					const skillChoice = this._parseFeatureSkillChoice(option);
					if (skillChoice) {
						skillSelections.forEach((/** @type {*} */ skill) => {
							const skillKey = skill.toLowerCase().replace(/\s+/g, "");
							if (skillChoice.type === "proficiency") {
								this._state.setSkillProficiency(skillKey, 1);
							} else if (skillChoice.type === "expertise") {
								this._state.setSkillProficiency(skillKey, 2);
							} else if (skillChoice.type === "bonus") {
								this._state.addNamedModifier({
									name: `${option.name} (${skill})`,
									type: `skill:${skillKey}`,
									value: "proficiency",
									note: `From ${option.name}`,
									enabled: true,
								});
							}
						});
					}
				}
			}
		}

		// Add proficiencies from multiclass (armor/weapons); capture grants for reversal on level removal
		const grantedMulticlassProfs = this._applyMulticlassProficiencies(selectedClass);

		// Add selected skill proficiencies
		if (selectedSkills && selectedSkills.length) {
			selectedSkills.forEach((/** @type {*} */ skill) => {
				this._state.addSkillProficiency(skill.toLowerCase().replace(/\s+/g, ""));
			});
		}

		// Add selected tool proficiencies (e.g. Bard multiclass instrument). Titlecase to
		// match the Builder's storage form, and fold the applied tools into the granted
		// multiclass-prof record so level-removal reverses them (state.js reverses
		// `choices.multiclassProficiencies.tools` via removeToolProficiency).
		if (selectedTools && selectedTools.length) {
			selectedTools.forEach((/** @type {*} */ tool) => {
				if (!tool) return;
				const toolName = (/** @type {*} */ (tool)).toTitleCase();
				if (this._state.hasToolProficiency(toolName)) return;
				this._state.addToolProficiency(toolName);
				grantedMulticlassProfs.tools = grantedMulticlassProfs.tools || [];
				grantedMulticlassProfs.tools.push(toolName);
			});
		}

		// Add selected spells from multiclass
		const isWizard = selectedClass.name === "Wizard";
		const isPreparedCasterMulticlass = !isWizard && CharacterSheetClassUtils.getClassSpellcastingModel({classData: selectedClass}) === "prepared";
		if (selectedSpells && selectedSpells.length) {
			selectedSpells.forEach((/** @type {*} */ spell) => {
				this._state.addSpell(CharacterSheetClassUtils.buildSpellStateObject(spell, {
					sourceFeature: isWizard ? "Wizard Spellbook" : (isPreparedCasterMulticlass ? "Prepared Spells" : "Spells Known"),
					sourceClass: selectedClass.name,
					sourceClassSource: selectedClass.source,
					prepared: isPreparedCasterMulticlass,
					inSpellbook: isWizard,
				}));
			});
		}

		// Add selected cantrips from multiclass
		if (selectedCantrips && selectedCantrips.length) {
			selectedCantrips.forEach((/** @type {*} */ cantrip) => {
				// Use addCantrip/buildCantripStateObject: buildSpellStateObject ignores the
				// isCantrip flag and addSpell only routes level-0 spells to the cantrip list,
				// so a non-level-0-tagged cantrip would otherwise land in spellsKnown.
				this._state.addCantrip(CharacterSheetClassUtils.buildCantripStateObject(cantrip, {
					sourceFeature: "Cantrips Known",
					sourceClass: selectedClass.name,
					sourceClassSource: selectedClass.source,
				}));
			});
		}

		// Recalculate spell slots for multiclass using the proper multiclass rules
		// This is important even if the new class isn't a caster - it updates
		// the spellcasting info display to show correct multiclass caster level
		this._state.calculateSpellSlots();

		// Record the multiclass-in level in history so this class can later be peeled back like any
		// other branch (per-class removal), down to and including this first level. Captures the
		// reversible choices: optional features, feature options, and the granted multiclass profs.
		const mcTotalLevel = this._state.getTotalLevel();
		/** @type {*} */ const mcHistory = {
			level: mcTotalLevel,
			class: {name: selectedClass.name, source: selectedClass.source},
			classLevel: 1,
			choices: {multiclassProficiencies: grantedMulticlassProfs},
			complete: true,
			timestamp: Date.now(),
		};
		this._recordOptionalFeatures(mcHistory, selectedOptionalFeatures);
		// Record the level-1 subclass pick so per-class removal / replay can reverse it.
		if (resolvedSubclass) {
			mcHistory.choices.subclass = {
				name: resolvedSubclass.name,
				shortName: resolvedSubclass.shortName,
				source: resolvedSubclass.source,
			};
		}
		const mcFeatureChoices = [];
		const mcFeatureChoiceReplay = [];
		for (const [featureKey, options] of Object.entries(selectedFeatureOptions)) {
			const parentFeature = featureKey.split("_")[0];
			for (const option of (/** @type {*} */ (options))) {
				const materialized = CharacterSheetClassUtils.materializeFeatureOption(option, {
					className: selectedClass.name,
					classSource: selectedClass.source,
					acquisitionLevel: 1,
					parentFeature,
					catalogs: {
						classFeatures: this._page.getClassFeatures(),
						subclassFeatures: this._page.getSubclassFeatures() || [],
						optionalFeatures: this._page.getOptionalFeatures(),
					},
					subclassName: resolvedSubclass?.name,
					subclassShortName: resolvedSubclass?.shortName,
					subclassSource: resolvedSubclass?.source,
				});
				mcFeatureChoices.push({
					featureName: parentFeature,
					choice: option.name,
					source: option.source,
					acquisitionLevel: 1,
					ref: option.ref,
					type: option.type,
				});
				mcFeatureChoiceReplay.push(CharacterSheetClassUtils.buildHistoryFeatureSnapshot(materialized, {
					type: option.type || "featureOption",
					parentFeature,
					includeEntries: true,
				}));
			}
		}
		if (mcFeatureChoices.length) {
			mcHistory.choices.featureChoices = mcFeatureChoices;
			mcHistory.choices.replayData = mcHistory.choices.replayData || {};
			mcHistory.choices.replayData.featureChoices = mcFeatureChoiceReplay;
		}
		if (selectedSkills?.length) mcHistory.choices.skills = [...selectedSkills];
		if (selectedTools?.length) mcHistory.choices.tools = selectedTools.filter(Boolean).map((/** @type {*} */ t) => (/** @type {*} */ (t)).toTitleCase());
		const toHistorySpells = (/** @type {*[]} */ spells) => (spells || []).map((/** @type {*} */ spell) => ({
			name: spell.name,
			source: spell.source,
			level: spell.level,
		}));
		if (selectedSpells?.length) {
			if (selectedClass.name === "Wizard") mcHistory.choices.spellbookSpells = toHistorySpells(selectedSpells);
			else if (isPreparedCasterMulticlass) mcHistory.choices.preparedSpells = toHistorySpells(selectedSpells);
			else mcHistory.choices.knownSpells = toHistorySpells(selectedSpells);
		}
		if (selectedCantrips?.length) mcHistory.choices.knownCantrips = toHistorySpells(selectedCantrips);
		this._state.recordLevelChoice(mcHistory);
		this._finalizeLevelFeatures(featuresToAdd);
	}

	/**
	 * Extract a musical-instrument tool grant from a class's multiclassing entry.
	 * Reads `multiclassing.proficienciesGained.toolProficiencies` (e.g. Bard's
	 * `[{anyMusicalInstrument: 1}]`) so the choice is data-driven for both editions.
	 * @param {*} selectedClass
	 * @returns {{count:number, options:string[]}|null}
	 */
	_getMulticlassInstrumentGrant (selectedClass) {
		const tools = selectedClass?.multiclassing?.proficienciesGained?.toolProficiencies;
		if (!Array.isArray(tools)) return null;
		let count = 0;
		for (const tp of tools) {
			if (tp?.anyMusicalInstrument) count += tp.anyMusicalInstrument;
		}
		if (!count) return null;
		return {count, options: Renderer.generic.FEATURE__TOOLS_MUSICAL_INSTRUMENTS};
	}

	/** @param {*} classData */

	_applyMulticlassProficiencies (/** @type {*} */ classData) {
		// Only legacy class records without a multiclassing block need the name fallback.
		const multiclassProfs = {
			"Barbarian": {armor: ["Shields"], weapons: ["Simple weapons", "Martial weapons"]},
			"Bard": {armor: ["Light armor"], skills: 1},
			"Cleric": {armor: ["Light armor", "Medium armor", "Shields"]},
			"Druid": {armor: ["Light armor", "Medium armor", "Shields"]},
			"Fighter": {armor: ["Light armor", "Medium armor", "Shields"], weapons: ["Simple weapons", "Martial weapons"]},
			"Monk": {weapons: ["Simple weapons", "Shortswords"]},
			"Paladin": {armor: ["Light armor", "Medium armor", "Shields"], weapons: ["Simple weapons", "Martial weapons"]},
			"Ranger": {armor: ["Light armor", "Medium armor", "Shields"], weapons: ["Simple weapons", "Martial weapons"], skills: 1},
			"Rogue": {armor: ["Light armor"], skills: 1},
			"Sorcerer": {},
			"Warlock": {armor: ["Light armor"], weapons: ["Simple weapons"]},
			"Wizard": {},
		};

		const profs = classData.multiclassing
			? classData.multiclassing.proficienciesGained || {}
			: (/** @type {*} */ (multiclassProfs))[classData.name] || {};

		const labels = {light: "Light armor", medium: "Medium armor", heavy: "Heavy armor", shield: "Shields", simple: "Simple weapons", martial: "Martial weapons"};
		const names = values => (values || [])
			.map(value => typeof value === "string" ? value : value.proficiency || value.full)
			.filter(Boolean)
			.map(name => labels[name] || Renderer.stripTags(name));
		const granted = {
			armor: names(profs.armor),
			weapons: names(profs.weapons),
			// Tool reversal removes the canonical row, even if it predates this class.
			tools: globalThis.CharacterSheetProgression._getToolGrant(profs.toolProficiencies).fixed
				.filter(tool => !this._state.hasToolProficiency(tool))
				.map(tool => tool.toTitleCase()),
		};
		granted.armor.forEach(name => this._state.addArmorProficiency(name));
		granted.weapons.forEach(name => this._state.addWeaponProficiency(name));
		granted.tools.forEach(name => this._state.addToolProficiency(name));
		return granted;
	}
}

// Export for use in other modules
export {CharacterSheetLevelUp};
globalThis.CharacterSheetLevelUp = CharacterSheetLevelUp;
