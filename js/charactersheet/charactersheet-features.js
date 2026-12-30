/**
 * Character Sheet Features Manager
 * Handles class features, racial traits, feats, and other abilities
 */
import {CharacterSheetModal} from "./charactersheet-modal.js";
import {CharacterSheetEfaExperimentalElixirUi} from "./charactersheet-efa-experimental-elixir-ui.js";
import * as FilterPickerHelpers from "./charactersheet-filter-picker-helpers.js";

const {e_, ee} = /** @type {*} */ (globalThis);

class CharacterSheetFeatures {
	constructor (page) {
		this._page = page;
		this._state = page.getState();
		this._allFeats = [];
		this._expandedFeatures = new Set();

		this._init();
	}

	_init () {
		this._initEventListeners();
	}

	setFeats (feats) {
		this._allFeats = feats;
	}

	/**
	 * (#7) For a Thelemar (TGTT) character, promote bare `{@condition X}` tags in a
	 * feature's entries to their Thelemar variants before rendering, so the
	 * description links/hovers the Thelemar condition rather than the 2014/2024 one.
	 * Non-mutating and a no-op for non-Thelemar characters / conditions without a
	 * Thelemar variant.
	 * @param {*} entries
	 * @returns {*}
	 */
	_thelemarizeEntries (entries) {
		if (!this._state?._usesThelemarConditions?.()) return entries;
		return CharacterSheetState.thelemarizeConditionTags(entries);
	}

	/**
	 * Look up a class feature's description from loaded data
	 */
	_getClassFeatureDescription (feature) {
		const classFeatures = this._page.getClassFeatures();
		if (!classFeatures?.length) return null;

		const match = classFeatures.find(f =>
			f.name === feature.name
			&& f.className === feature.className
			&& f.level === feature.level,
		);

		if (match?.entries) {
			return Renderer.get().render({entries: this._thelemarizeEntries?.(match.entries) ?? match.entries});
		}
		return null;
	}

	/**
	 * Look up a subclass feature's description from loaded data
	 */
	_getSubclassFeatureDescription (feature) {
		const subclassFeatures = this._page.getSubclassFeatures();
		if (!subclassFeatures?.length) return null;

		const match = subclassFeatures.find(f =>
			f.name === feature.name
			&& f.className === feature.className
			&& f.subclassShortName === (feature.subclassShortName || feature.subclassName)
			&& f.level === feature.level,
		);

		if (match?.entries) {
			return Renderer.get().render({entries: this._thelemarizeEntries?.(match.entries) ?? match.entries});
		}
		return null;
	}

	/**
	 * Look up a feat's description from loaded data
	 */
	_getFeatDescription (feat) {
		const allFeats = this._allFeats;
		if (!allFeats?.length) return null;

		const match = allFeats.find(f =>
			f.name === feat.name
			&& f.source === feat.source,
		);

		if (match?.entries) {
			return Renderer.get().render({type: "entries", entries: this._thelemarizeEntries?.(match.entries) ?? match.entries});
		}
		return null;
	}

	/**
	 * Get the description for a feature, looking it up if not stored
	 */
	_getFeatureDescription (feature) {
		// If description is already stored, use it
		if (feature.description) return feature.description;

		// Try to look up the description based on feature type
		if (feature.featureType === "Class" && feature.className) {
			if (feature.isSubclassFeature || feature.subclassName) {
				return this._getSubclassFeatureDescription(feature);
			}
			return this._getClassFeatureDescription(feature);
		}

		// Combat methods (e.g. auto-granted Singular Focus / Groundshatter) ship with
		// `entries` but no rendered `description`; render them so the body isn't blank.
		if (CharacterSheetClassUtils.isCombatMethod(feature) && Array.isArray(feature.entries) && feature.entries.length) {
			try {
				return Renderer.get().render({type: "entries", entries: this._thelemarizeEntries?.(feature.entries) ?? feature.entries});
			} catch (e) {
				// eslint-disable-next-line no-console
				console.error("[CharSheet Features] Error rendering combat method entries:", e);
			}
		}

		return null;
	}

	_initEventListeners () {
		document.addEventListener("click", (/** @type {*} */ e) => {
			// Add feat button
			if (e.target.closest("#charsheet-add-feat")) {
				this._showFeatPicker();
				return;
			}

			// Toggle the disclosure button (or the non-interactive header area).
			const featureToggle = e.target.closest(".charsheet__feature-toggle");
			if (featureToggle) {
				e.stopPropagation();
				this._toggleFeatureExpansion(featureToggle.closest(".charsheet__feature"));
				return;
			}

			// Remove feature
			const featureRemove = e.target.closest(".charsheet__feature-remove");
			if (featureRemove) {
				e.stopPropagation();
				const featureId = featureRemove.closest(".charsheet__feature")?.dataset.featureId;
				this._removeFeature(featureId);
				return;
			}

			// Use feature (for features with limited uses)
			const featureUse = e.target.closest(".charsheet__feature-use");
			if (featureUse) {
				e.stopPropagation();
				const featureId = featureUse.closest(".charsheet__feature")?.dataset.featureId;
				this._useFeature(featureId);
				return;
			}

			// Feature note button
			const featureNote = e.target.closest(".charsheet__feature-note");
			if (featureNote) {
				e.stopPropagation();
				const featureEl = featureNote.closest(".charsheet__feature");
				const featureId = featureEl?.dataset.featureId;
				const feature = this._state.getFeatures().find(f => f.id === featureId);
				if (!feature) return;
				const renderFn = () => this.render();
				this._page.getNotes()?.showNoteModal(
					"feature",
					featureId,
					feature.name,
					renderFn,
				);
				return;
			}

			// Feat note button
			const featNote = e.target.closest(".charsheet__feat-note");
			if (featNote) {
				e.stopPropagation();
				const featEl = featNote.closest(".charsheet__feat");
				const featId = featEl?.dataset.featId;
				const feat = this._state.getFeats().find(f => f.id === featId);
				if (!feat) return;
				const renderFn = () => this.render();
				this._page.getNotes()?.showNoteModal(
					"feat",
					featId,
					feat.name,
					renderFn,
				);
				return;
			}

			// Resource management
			const resourcePip = e.target.closest(".charsheet__resource-pip");
			if (resourcePip) {
				const resourceId = resourcePip.closest(".charsheet__resource")?.dataset.resourceId;
				this._toggleResourcePip(resourceId, resourcePip);
				return;
			}

			// "+X more features" modal trigger
			const summaryMore = e.target.closest(".charsheet__feature-summary-more");
			if (summaryMore) {
				const featureType = summaryMore.dataset.featureType;
				this._pShowMoreFeaturesModal(featureType);
				return;
			}

			const wizardCapstone = e.target.closest(".charsheet__feature-wizard-capstone");
			if (wizardCapstone) {
				e.stopPropagation();
				this._page._spells?.pConfigureWizardCapstone?.(wizardCapstone.dataset.feature);
				return;
			}

			// Also toggle on header click, but not if clicking a link
			const featureHeader = e.target.closest(".charsheet__feature-header");
			if (featureHeader) {
				if (e.target.closest("a, button, .charsheet__feature-actions")) return;
				this._toggleFeatureExpansion(featureHeader.closest(".charsheet__feature"));
			}
		});
	}

	_prepareFeatureDisclosure (featureEl, {id, name}) {
		const body = featureEl.querySelector(".charsheet__feature-body");
		const toggle = featureEl.querySelector(".charsheet__feature-toggle");
		body.id = id;
		toggle.setAttribute("aria-controls", id);
		toggle.setAttribute("aria-label", `Toggle details for ${name}`);
	}

	_toggleFeatureExpansion (featureEl) {
		const featureId = featureEl?.dataset.featureId
			|| (featureEl?.dataset.featId ? `feat-${featureEl.dataset.featId}` : null);
		if (!featureId) return;
		const body = featureEl.querySelector(".charsheet__feature-body");
		const toggle = featureEl.querySelector(".charsheet__feature-toggle");
		const isExpanded = !this._expandedFeatures.has(featureId);

		if (isExpanded) this._expandedFeatures.add(featureId);
		else this._expandedFeatures.delete(featureId);
		body.style.display = isExpanded ? "block" : "none";
		toggle.setAttribute("aria-expanded", String(isExpanded));
		toggle.classList.toggle("glyphicon-chevron-down", isExpanded);
		toggle.classList.toggle("glyphicon-chevron-right", !isExpanded);
	}

	async _showFeatPicker () {
		await this._pShowFeatPickerModal();
	}

	_getFeatPickerAvailability (feat) {
		const uid = `${String(feat.name).toLowerCase()}|${String(feat.source).toLowerCase()}`;
		const isKnown = this._state.getFeats().some(owned =>
			`${String(owned.name).toLowerCase()}|${String(owned.source).toLowerCase()}` === uid,
		);
		return {isKnown, canAdd: !isKnown || feat.repeatable === true};
	}

	async _pShowFeatPickerModal () {
		const {eleModalInner: modalInner, doClose} = await CharacterSheetModal.pGetShow({
			title: "🎖️ Add Feat",
			isMinHeight0: true,
			isWidth100: true,
		});

		// Filter feats by allowed sources
		const sourceFilteredFeats = this._page.filterByAllowedSources(this._allFeats);

		// Unique sources from feats
		const uniqueSources = [...new Set(sourceFilteredFeats.map(f => f.source))].sort((a, b) => {
			const priority = ["PHB", "XGE", "TCE", "FTD", "XPHB"];
			const aIdx = priority.indexOf(a);
			const bIdx = priority.indexOf(b);
			if (aIdx !== -1 && bIdx !== -1) return aIdx - bIdx;
			if (aIdx !== -1) return -1;
			if (bIdx !== -1) return 1;
			return a.localeCompare(b);
		});

		// Get unique categories from feats
		const categories = [...new Set(sourceFilteredFeats.map(f => f.category || "General"))].sort();

		// Intro text
		modalInner.append(e_({outer: `
			<p class="ve-small ve-muted mb-3">
				Browse and add feats to your character. Click a feat to view details, or click <strong>+ Add</strong> to add it directly.
			</p>
		`}));

		// Build enhanced filter UI (matching spell picker)
		const filterContainer = e_({tag: "div", clazz: "charsheet__modal-filter"});
		modalInner.append(filterContainer);

		// Helper function to position dropdown towards center of modal
		const positionDropdown = (dropdown, btn) => {
			const btnRect = btn.getBoundingClientRect();
			const modalRect = modalInner.getBoundingClientRect();
			const btnCenterX = btnRect.left + btnRect.width / 2;
			const modalCenterX = modalRect.left + modalRect.width / 2;

			if (btnCenterX < modalCenterX) {
				dropdown.classList.add("open-right");
				dropdown.classList.remove("open-left");
			} else {
				dropdown.classList.remove("open-right");
				dropdown.classList.add("open-left");
			}
		};

		// Search input with icon
		const searchWrapper = e_({tag: "div", clazz: "charsheet__modal-search"});
		filterContainer.append(searchWrapper);
		const search = e_({tag: "input", clazz: "ve-form-control"});
		search.type = "text";
		search.placeholder = "🔍 Search feats by name...";
		searchWrapper.append(search);

		// Category filter
		let selectedCategories = new Set(); // Empty = all
		const categoryDropdown = e_({outer: `
			<div class="charsheet__source-multiselect charsheet__category-multiselect">
				<button class="charsheet__source-multiselect-btn">
					<span class="charsheet__source-multiselect-icon">📂</span>
					<span class="charsheet__source-multiselect-text">All Categories</span>
					<span class="charsheet__source-multiselect-arrow">▼</span>
				</button>
				<div class="charsheet__source-multiselect-dropdown">
					<div class="charsheet__source-multiselect-actions">
						<button class="charsheet__source-action-btn" data-action="all">Select All</button>
						<button class="charsheet__source-action-btn" data-action="none">Clear All</button>
					</div>
					<div class="charsheet__source-multiselect-list">
						${categories.map(c => `
							<label class="charsheet__source-multiselect-item">
								<input type="checkbox" value="${c}" checked>
								<span class="charsheet__source-multiselect-check">✓</span>
								<span class="charsheet__source-multiselect-label">${c}</span>
							</label>
						`).join("")}
					</div>
				</div>
			</div>
		`});
		filterContainer.append(categoryDropdown);

		// Category dropdown behavior
		const categoryBtn = categoryDropdown.querySelector(".charsheet__source-multiselect-btn");
		const categoryDropdownMenu = categoryDropdown.querySelector(".charsheet__source-multiselect-dropdown");
		const categoryText = categoryDropdown.querySelector(".charsheet__source-multiselect-text");

		categoryBtn.addEventListener("click", (e) => {
			e.stopPropagation();
			positionDropdown(categoryDropdownMenu, categoryBtn);
			categoryDropdownMenu.classList.toggle("open");
			sourceDropdownMenu?.classList.remove("open");
		});

		const updateCategoryText = () => {
			const checked = [...categoryDropdown.querySelectorAll("input:checked")];
			if (checked.length === 0) {
				categoryText.textContent = "No Categories";
				selectedCategories = new Set(["__NONE__"]);
			} else if (checked.length === categories.length) {
				categoryText.textContent = "All Categories";
				selectedCategories = new Set();
			} else if (checked.length <= 2) {
				categoryText.textContent = checked.map(el => el.value).join(", ");
				selectedCategories = new Set(checked.map(el => el.value));
			} else {
				categoryText.textContent = `${checked.length} Categories`;
				selectedCategories = new Set(checked.map(el => el.value));
			}
			renderList();
		};

		categoryDropdown.querySelectorAll("input[type=checkbox]").forEach(cb => cb.addEventListener("change", updateCategoryText));
		categoryDropdown.querySelector("[data-action=all]").addEventListener("click", () => {
			categoryDropdown.querySelectorAll("input").forEach(el => { el.checked = true; });
			updateCategoryText();
		});
		categoryDropdown.querySelector("[data-action=none]").addEventListener("click", () => {
			categoryDropdown.querySelectorAll("input").forEach(el => { el.checked = false; });
			updateCategoryText();
		});
		categoryDropdownMenu.addEventListener("click", (e) => e.stopPropagation());

		// Spacer to push source filter to the right
		const spacer = e_({tag: "div", clazz: "charsheet__filter-spacer"});
		spacer.style.flex = "1";
		filterContainer.append(spacer);

		// Source filter (on the right)
		let selectedSources = new Set(); // Empty = all
		const sourceDropdown = e_({outer: `
			<div class="charsheet__source-multiselect">
				<button class="charsheet__source-multiselect-btn">
					<span class="charsheet__source-multiselect-icon">📖</span>
					<span class="charsheet__source-multiselect-text">All Sources</span>
					<span class="charsheet__source-multiselect-arrow">▼</span>
				</button>
				<div class="charsheet__source-multiselect-dropdown charsheet__source-dropdown--right">
					<div class="charsheet__source-multiselect-actions">
						<button class="charsheet__source-action-btn" data-action="all">Select All</button>
						<button class="charsheet__source-action-btn" data-action="none">Clear All</button>
						<button class="charsheet__source-action-btn" data-action="official">Official</button>
					</div>
					<div class="charsheet__source-multiselect-list">
						${uniqueSources.map(s => `
							<label class="charsheet__source-multiselect-item">
								<input type="checkbox" value="${s}" checked>
								<span class="charsheet__source-multiselect-check">✓</span>
								<span class="charsheet__source-multiselect-label">${Parser.sourceJsonToAbv(s)}</span>
								<span class="charsheet__source-multiselect-full">${Parser.sourceJsonToFull(s)}</span>
							</label>
						`).join("")}
					</div>
				</div>
			</div>
		`});
		filterContainer.append(sourceDropdown);

		// Source dropdown behavior
		const sourceBtn = sourceDropdown.querySelector(".charsheet__source-multiselect-btn");
		const sourceDropdownMenu = sourceDropdown.querySelector(".charsheet__source-multiselect-dropdown");
		const sourceText = sourceDropdown.querySelector(".charsheet__source-multiselect-text");

		sourceBtn.addEventListener("click", (e) => {
			e.stopPropagation();
			positionDropdown(sourceDropdownMenu, sourceBtn);
			sourceDropdownMenu.classList.toggle("open");
			categoryDropdownMenu.classList.remove("open");
		});

		const featSourceFilterHandler = () => {
			categoryDropdownMenu.classList.remove("open");
			sourceDropdownMenu.classList.remove("open");
		};
		document.addEventListener("click", featSourceFilterHandler);
		sourceDropdownMenu.addEventListener("click", (e) => e.stopPropagation());

		const updateSourceText = () => {
			const checked = [...sourceDropdown.querySelectorAll("input:checked")];
			if (checked.length === 0) {
				sourceText.textContent = "No Sources";
				selectedSources = new Set(["__NONE__"]);
			} else if (checked.length === uniqueSources.length) {
				sourceText.textContent = "All Sources";
				selectedSources = new Set();
			} else if (checked.length <= 2) {
				sourceText.textContent = checked.map(el => Parser.sourceJsonToAbv(el.value)).join(", ");
				selectedSources = new Set(checked.map(el => el.value));
			} else {
				sourceText.textContent = `${checked.length} Sources`;
				selectedSources = new Set(checked.map(el => el.value));
			}
			renderList();
		};

		sourceDropdown.querySelectorAll("input[type=checkbox]").forEach(cb => cb.addEventListener("change", updateSourceText));
		sourceDropdown.querySelector("[data-action=all]").addEventListener("click", () => {
			sourceDropdown.querySelectorAll("input").forEach(el => { el.checked = true; });
			updateSourceText();
		});
		sourceDropdown.querySelector("[data-action=none]").addEventListener("click", () => {
			sourceDropdown.querySelectorAll("input").forEach(el => { el.checked = false; });
			updateSourceText();
		});
		sourceDropdown.querySelector("[data-action=official]").addEventListener("click", () => {
			const official = ["PHB", "XGE", "TCE", "FTD", "XPHB"];
			sourceDropdown.querySelectorAll("input").forEach(el => {
				el.checked = official.includes(el.value);
			});
			updateSourceText();
		});

		// Quick filter: Prerequisites
		const quickFilters = e_({tag: "div", clazz: "charsheet__modal-quick-filters"});
		modalInner.append(quickFilters);
		let filterNoPrereq = false;
		const noPrereqBtn = e_({tag: "button", clazz: "charsheet__modal-filter-btn", txt: "🆓 No Prerequisites"});
		quickFilters.append(noPrereqBtn);

		// Results count
		const resultsCount = e_({tag: "div", clazz: "charsheet__modal-results-count charsheet__modal-results-toolbar"});
		modalInner.append(resultsCount);

		// Feat list
		const list = e_({tag: "div", clazz: "charsheet__modal-list"});
		modalInner.append(list);

		FilterPickerHelpers.relabelSelectNoneButtons(modalInner);

		const _snapshotChecks = (root) => [...(root?.querySelectorAll("input[type=checkbox]") || [])].map(el => ({value: el.value, checked: !!el.checked}));
		const _restoreChecks = (root, snap) => {
			if (!root || !snap) return;
			const byVal = new Map(snap.map(s => [s.value, s.checked]));
			root.querySelectorAll("input[type=checkbox]").forEach(el => {
				if (byVal.has(el.value)) el.checked = byVal.get(el.value);
			});
		};
		const defaultFeatChecks = {
			category: _snapshotChecks(categoryDropdown),
			source: _snapshotChecks(sourceDropdown),
		};
		const defaultFeatSelected = {
			categories: new Set(selectedCategories),
			sources: new Set(selectedSources),
		};

		const isFeatFiltersDirty = () => FilterPickerHelpers.isFilterDirty({
			search: search.value,
			defaultSearch: "",
			dimensions: [
				{current: selectedCategories, default: defaultFeatSelected.categories},
				{current: selectedSources, default: defaultFeatSelected.sources},
			],
			flags: [{current: filterNoPrereq, default: false}],
		});

		const resetFeatFilters = () => {
			search.value = "";
			_restoreChecks(categoryDropdown, defaultFeatChecks.category);
			_restoreChecks(sourceDropdown, defaultFeatChecks.source);
			updateCategoryText();
			updateSourceText();
			filterNoPrereq = false;
			FilterPickerHelpers.setPressed(noPrereqBtn, false);
			renderList();
		};

		const renderList = () => {
			list.innerHTML = "";
			const searchTerm = search.value.toLowerCase();

			const filtered = sourceFilteredFeats.filter(feat => {
				if (searchTerm && !feat.name.toLowerCase().includes(searchTerm)) return false;
				// Category filter
				if (selectedCategories.has("__NONE__")) return false;
				const featCategory = feat.category || "General";
				if (selectedCategories.size > 0 && !selectedCategories.has(featCategory)) return false;
				// Source filter
				if (selectedSources.has("__NONE__")) return false;
				if (selectedSources.size > 0 && !selectedSources.has(feat.source)) return false;
				// No prereq filter
				if (filterNoPrereq && feat.prerequisite?.length) return false;
				return true;
			});

			const knownCount = filtered.filter(feat => this._getFeatPickerAvailability(feat).isKnown).length;
			const countHtml = `<span>${filtered.length} feat${filtered.length !== 1 ? "s" : ""} found</span>${knownCount > 0 ? `<span class="ml-2" style="color: var(--cs-success);">(${knownCount} already known)</span>` : ""}`;
			const dirty = isFeatFiltersDirty();
			FilterPickerHelpers.renderResultsToolbar(resultsCount, {
				countContent: countHtml,
				isDirty: dirty,
				onReset: resetFeatFilters,
			});

			if (FilterPickerHelpers.shouldShowFilteredEmpty(filtered)) {
				list.append(FilterPickerHelpers.buildEmptyState({
					icon: "🎖️",
					title: FilterPickerHelpers.LABELS.emptyFilteredTitle,
					detail: FilterPickerHelpers.LABELS.emptyFilteredDetail,
					onReset: dirty ? resetFeatFilters : null,
				}));
				return;
			}

			// Group by category
			const grouped = {};
			filtered.forEach(feat => {
				const category = feat.category || "General";
				if (!grouped[category]) grouped[category] = [];
				grouped[category].push(feat);
			});

			Object.entries(grouped).sort((a, b) => a[0].localeCompare(b[0])).forEach(([category, categoryFeats]) => {
				const section = e_({tag: "div", clazz: "charsheet__modal-section"});
				list.append(section);
				section.append(e_({outer: `<div class="charsheet__modal-section-title">📂 ${category} <span style="opacity: 0.6;">(${categoryFeats.length})</span></div>`}));

				categoryFeats.forEach(feat => {
					const {isKnown, canAdd} = this._getFeatPickerAvailability(feat);
					const prereqStr = feat.prerequisite ? this._formatPrerequisite(feat.prerequisite) : "";
					const featLink = this._page?.getHoverLink ? this._page.getHoverLink(UrlUtil.PG_FEATS, feat.name, feat.source) : feat.name;

					const item = e_({outer: `
						<div class="charsheet__modal-list-item ${!canAdd ? "ve-muted" : ""}">
							<div class="charsheet__modal-list-item-icon">🎖️</div>
							<div class="charsheet__modal-list-item-content">
								<div class="charsheet__modal-list-item-title">${featLink}</div>
								<div class="charsheet__modal-list-item-subtitle">${prereqStr ? `Prereq: ${prereqStr} • ` : ""}${Parser.sourceJsonToAbv(feat.source)}</div>
							</div>
							${isKnown
		? `<span class="charsheet__modal-list-item-badge charsheet__modal-list-item-badge--known">✓ Known${feat.repeatable ? " · Repeatable" : ""}</span>`
		: ""}
							${canAdd ? `<button class="ve-btn ve-btn-primary ve-btn-xs feat-picker-add">+ Add</button>` : ""}
						</div>
					`});

					if (canAdd) {
						const addBtn = item.querySelector(".feat-picker-add");
						addBtn.addEventListener("click", async (e) => {
							e.stopPropagation();
							addBtn.disabled = true;
							try {
								const choices = this._getFeatChoices(feat);
								let featChoices = null;
								if (choices) {
									featChoices = await this._pShowFeatChoicesModal(feat, choices);
									if (!featChoices) return; // User cancelled
								}
								if (!await this._addFeat(feat, featChoices)) return;
								const scrollTop = list.scrollTop;
								renderList();
								list.scrollTop = scrollTop;
								search.focus();
								JqueryUtil.doToast({type: "success", content: `Added ${feat.name}`});
							} finally {
								addBtn.disabled = false;
							}
						});

						item.addEventListener("click", (e) => {
							if (!e.target.matches("button")) {
								this._showFeatInfo(feat);
							}
						});
					}

					section.append(item);
				});
			});
		};

		// Toggle quick filter button
		noPrereqBtn.addEventListener("click", () => {
			filterNoPrereq = !filterNoPrereq;
			FilterPickerHelpers.setPressed(noPrereqBtn, filterNoPrereq);
			renderList();
		});

		search.addEventListener("input", MiscUtil.debounce(() => renderList(), 150));
		renderList();

		// Close button
		const closeWrapper = ee`<div class="ve-flex-v-center ve-flex-h-right mt-3">
			<button class="ve-btn ve-btn-default">Close</button>
		</div>`;
		modalInner.append(closeWrapper);
		closeWrapper.querySelector("button").addEventListener("click", () => {
			document.removeEventListener("click", featSourceFilterHandler);
			doClose(false);
		});
	}

	_formatPrerequisite (prereq) {
		if (!prereq?.length) return "";

		return prereq.map(p => {
			const parts = [];
			if (p.ability) {
				p.ability.forEach(a => {
					Object.entries(a).forEach(([abi, score]) => {
						parts.push(`${Parser.attAbvToFull(abi)} ${score}+`);
					});
				});
			}
			if (p.spellcasting) parts.push("Spellcasting");
			if (p.proficiency) {
				p.proficiency.forEach(prof => {
					if (prof.armor) parts.push(`${prof.armor} armor proficiency`);
					if (prof.weapon) parts.push(`${prof.weapon} weapon proficiency`);
				});
			}
			if (p.race) {
				p.race.forEach(r => parts.push(r.name));
			}
			if (p.level) {
				const levelNum = typeof p.level === "object" ? p.level.level : p.level;
				parts.push(`Level ${levelNum}+`);
			}
			return parts.join(", ");
		}).join("; ");
	}

	async _addFeat (feat, featChoices = null) {
		if (!this._getFeatPickerAvailability(feat).canAdd) {
			JqueryUtil.doToast({type: "warning", content: `${feat.name} is already selected.`});
			return false;
		}
		// TGTT Lore Mastery: prompt for the RAW choice (increase 2 existing OR grant 2 new)
		// before constructing the feat payload so picks are processed by addFeat.
		let loreSkillPicks = null;
		if (feat.name === "Lore Mastery" && this._page._showLoreMasteryChoiceModal) {
			loreSkillPicks = await this._page._showLoreMasteryChoiceModal();
			if (!loreSkillPicks) return false; // user cancelled
		}

		const sourceDecisionKey = feat.repeatable
			? `${globalThis.CharacterSheetProgression.getUnplacedFeatSemanticKey(feat)}:manual:${CryptUtil.uid()}`
			: null;
		const abilityChoice = CharacterSheetClassUtils.resolveFeatAbilityChoice(feat, featChoices || {});
		if (!abilityChoice.valid) {
			JqueryUtil.doToast({type: "danger", content: abilityChoice.error});
			return false;
		}
		const abilityAmount = typeof featChoices?.ability === "string" ? abilityChoice.option.amount : null;
		const newFeat = {
			name: feat.name,
			source: feat.source,
			category: feat.category,
			repeatable: feat.repeatable === true,
			...(sourceDecisionKey ? {sourceDecisionKey} : {}),
			description: feat.entries ? Renderer.get().render({type: "entries", entries: feat.entries}) : "",
			additionalSpells: feat.additionalSpells, // Preserve for spell processing
			choices: featChoices
				? {
					...featChoices,
					...(abilityAmount ? {amount: abilityAmount} : {}),
					...(featChoices.optionalFeatures?.length
						? {optionalFeaturePicks: featChoices.optionalFeatures.flatMap(group => group.picks || [])}
						: {}),
				}
				: null,
			...(loreSkillPicks ? {loreSkillPicks} : {}),
		};

		const added = this._state.addFeat(newFeat, {allSpells: this._page.getSpells()});
		if (!added) {
			JqueryUtil.doToast({type: "warning", content: `${feat.name} is already selected.`});
			return false;
		}
		CharacterSheetClassUtils.applyFeatBonuses(this._state, {...feat, sourceDecisionKey}, featChoices);
		this.render();
		this._refreshFeatDependentSections();
		// The Features tab is also an acquisition boundary. Persist the
		// deterministic child ledger before any deferred picker is shown, then
		// synchronize it again after the picker drains its compatibility queue.
		globalThis.CharacterSheetProgression?.syncCanonicalDecisions?.({
			page: this._page,
			state: this._state,
		});
		this._page.saveCharacter();
		// State has been mutated; refresh the Spells tab so fixed (non-choice)
		// granted cantrips/innate spells appear immediately without a reload.
		this._page._spells?.render();

		// Check for pending spell choices and trigger the picker
		if (this._state.hasPendingSpellChoices()) {
			// Give UI time to update before showing modal
			await MiscUtil.pDelay(100);
			if (this._page._spells) {
				await this._page._spells.processPendingSpellChoices();
				this.render(); // Re-render after spell selection
			}
		}

		// Check for pending prose "either A or B" feature choices (e.g. Arcane Archer Lore)
		if (this._state.hasPendingFeatureChoices?.()) {
			await MiscUtil.pDelay(100);
			if (this._page.processPendingFeatureChoices) {
				await this._page.processPendingFeatureChoices();
				this.render();
			}
		}
		globalThis.CharacterSheetProgression?.syncCanonicalDecisions?.({
			page: this._page,
			state: this._state,
		});
		this._page.saveCharacter();
		return true;
	}

	_refreshFeatDependentSections () {
		this._page._renderAbilityScores?.();
		this._page._renderAbilitiesDetailed?.();
		this._page._renderSavingThrows?.();
		this._page._renderSkills?.();
		this._page._renderCombatStats?.();
	}

	_formatFeatChoices (choices) {
		const parts = [];
		if (typeof choices.ability === "string") parts.push(`+${choices.amount || 1} ${Parser.attAbvToFull(choices.ability)}`);
		else if (choices.ability && typeof choices.ability === "object") {
			const increases = Array.isArray(choices.ability)
				? choices.ability.map(ability => [ability, choices.amount || 1])
				: Object.entries(choices.ability);
			parts.push(...increases.map(([ability, amount]) => `+${amount} ${Parser.attAbvToFull(ability)}`));
		}
		if (choices.skills?.length) parts.push(`${choices.skills.map(s => s.toTitleCase()).join(", ")} proficiency`);
		if (choices.expertise?.length) parts.push(`${choices.expertise.map(s => s.toTitleCase()).join(", ")} expertise`);
		if (choices.languages?.length) parts.push(choices.languages.map(l => l.toTitleCase()).join(", "));
		return parts.join(" • ") || "None";
	}

	async _showFeatInfo (feat) {
		const {eleModalInner: modalInner, doClose} = await CharacterSheetModal.pGetShow({
			title: feat.name,
			isMinHeight0: true,
		});

		if (feat.prerequisite) {
			modalInner.append(e_({outer: `<p class="ve-muted"><em>Prerequisite: ${this._formatPrerequisite(feat.prerequisite)}</em></p>`}));
		}
		if (feat.entries) {
			modalInner.append(e_({outer: `<div class="rd__b">${Renderer.get().render({type: "entries", entries: feat.entries})}</div>`}));
		}

		const closeWrapper = ee`<div class="ve-flex-v-center ve-flex-h-right mt-3">
			<button class="ve-btn ve-btn-default">Close</button>
		</div>`;
		modalInner.append(closeWrapper);
		closeWrapper.querySelector("button").addEventListener("click", () => doClose(false));
	}

	/**
	 * Resolve legacy display rows only by an unambiguous, source-qualified catalog identity.
	 */
	_getFeatureDisplayCatalogEntry (feature) {
		if (!feature.name || !feature.source) return null;
		const normalize = value => String(value || "").trim().toLowerCase();
		const type = normalize(feature.featureType);
		const isOptional = type === "optional feature" || feature.optionalFeatureTypes?.length || Array.isArray(feature.featureType);
		const isSubclass = feature.isSubclassFeature || feature.subclassShortName || feature.subclassName
			|| ["subclass", "subclass feature", "subclassfeature"].includes(type);
		const catalog = isOptional
			? this._page.getOptionalFeatures?.() || []
			: isSubclass
				? this._page.getSubclassFeatures?.() || []
				: [
					...(this._page.getClassFeatures?.() || []),
					...(this._page.getSubclassFeatures?.() || []),
					...(this._page.getOptionalFeatures?.() || []),
				];
		const matches = catalog.filter(entry =>
			normalize(entry.name) === normalize(feature.name)
			&& normalize(entry.source) === normalize(feature.source)
			&& ["className", "classSource", "subclassShortName", "subclassSource"].every(key =>
				!feature[key] || !entry[key] || normalize(entry[key]) === normalize(feature[key]))
			&& (!feature.level || !entry.level || feature.isFeatureOption || feature.parentFeature || entry.level === feature.level),
		);
		return matches.length === 1 ? matches[0] : null;
	}

	_getFeatureDisplayType (feature) {
		const type = typeof feature.featureType === "string" ? feature.featureType.trim().toLowerCase() : "";
		if (["species", "race", "subrace"].includes(type)) return "Species";
		if (type === "background") return "Background";
		if (type === "feat" || feature.featType) return "Feat";
		if (["class", "subclass", "class feature", "subclass feature", "classfeature", "subclassfeature", "optional feature"].includes(type)) return "Class";
		// An explicit unrelated/manual category takes precedence over incidental level/owner fields.
		if (type || feature.sourceAbilityId || feature.dmGranted) return "Other";
		if (feature.className || feature.classSource || feature.subclassShortName || feature.subclassSource || feature.isSubclassFeature
			|| feature.optionalFeatureTypes?.length || CharacterSheetClassUtils.isCombatMethod(feature)) return "Class";
		if (this._getFeatureDisplayCatalogEntry(feature)) return "Class";

		// Match the source attribution supported by old-save feature migration; never guess from level alone.
		const source = String(feature.source || "").toLowerCase();
		if (this._state.getClasses().some(cls => cls.name && source.includes(cls.name.toLowerCase()))) return "Class";
		const raceName = this._state.getRace()?.name?.toLowerCase();
		if (raceName && source.includes(raceName)) return "Species";
		const backgroundName = this._state.getBackground()?.name?.toLowerCase();
		if (backgroundName && source.includes(backgroundName)) return "Background";
		return "Other";
	}

	_getFeatureDisplayDescription (feature) {
		if (feature.description) return feature.description;
		const entries = feature.entries?.length
			? feature.entries
			: this._getFeatureDisplayType(feature) === "Class" ? this._getFeatureDisplayCatalogEntry(feature)?.entries : null;
		if (!entries?.length) return "";
		return Renderer.get().render({type: "entries", entries: this._thelemarizeEntries(entries)});
	}

	/**
	 * Show modal with all features of a given type (Class or Species)
	 * @param {string} featureType - "Class" or "Species"
	 */
	async _pShowMoreFeaturesModal (featureType) {
		const allFeatures = CharacterSheetClassUtils.mergeEquivalentFeaturesForDisplay(this._state.getFeatures(), this._state.getClericFeatureDisplayContext?.());

		// Get features matching the type
		let features;
		let title;
		if (featureType === "Class") {
			features = allFeatures.filter(f => this._getFeatureDisplayType(f) === "Class");
			title = "All Class Features";
		} else if (featureType === "Species") {
			features = allFeatures.filter(f => this._getFeatureDisplayType(f) === "Species");
			title = "All Species Features";
		} else {
			return;
		}

		if (!features.length) {
			JqueryUtil.doToast({type: "info", content: `No ${featureType.toLowerCase()} features found.`});
			return;
		}

		const {eleModalInner: modalInner, doClose} = await CharacterSheetModal.pGetShow({
			title,
			isMinHeight0: true,
			isWidth100: true,
		});

		// Render each feature
		const list = e_({tag: "div", clazz: "ve-flex-col"});
		features.forEach(feature => {
			const description = this._getFeatureDisplayDescription(feature);
			const usesStr = feature.uses
				? `<span class="ve-muted ml-2">(${feature.uses.current}/${feature.uses.max} uses)</span>`
				: "";

			const featureEntry = e_({outer: `
				<div class="charsheet__modal-feature-entry py-1 bb-1">
					<div class="ve-flex-v-center">
						<strong>${feature.name}</strong>
						${usesStr}
						${feature.className ? `<span class="ve-muted ml-auto ve-small">${feature.className}${feature.level ? ` L${feature.level}` : ""}</span>` : ""}
					</div>
					${feature.provenanceSources?.length ? `<div class="ve-small ve-muted">${feature.provenanceSources.map(it => `${CharacterSheetModal._escapeHtml(it.feature)} (L${it.level}, ${CharacterSheetModal._escapeHtml(it.source)})`).join("; ")}</div>` : ""}
					${feature.inactiveReason ? `<div class="ve-small ve-muted">${CharacterSheetModal._escapeHtml(feature.inactiveReason)}</div>` : ""}
					${description ? `<div class="ve-small mt-1">${description}</div>` : ""}
				</div>
			`});
			list.append(featureEntry);
		});

		modalInner.append(list);

		const closeWrapper = ee`<div class="ve-flex-v-center ve-flex-h-right mt-3">
			<button class="ve-btn ve-btn-default">Close</button>
		</div>`;
		modalInner.append(closeWrapper);
		closeWrapper.querySelector("button").addEventListener("click", () => doClose(false));
	}

	_removeFeature (featureId) {
		this._state.removeFeature(featureId);
		this.render();
		this._page.saveCharacter();
	}

	_useFeature (featureId) {
		const features = this._state.getFeatures();
		const feature = features.find(f => f.id === featureId);
		if (!feature) return;

		// (R21) Canonical path: if this feature is a classified activatable ABILITY, route the
		// click through the page's real activation pipeline (rolls/applies effects, consumes
		// the right resource, opens the right modal) instead of a bare use decrement.
		if (this._page?._getActivatableAbilityForFeature?.(feature)) {
			return Promise.resolve(this._page._pUseFeatureAbility(feature)).catch(e => {
				// eslint-disable-next-line no-console
				console.error("[CharSheet Features] Error using ability:", e);
				JqueryUtil.doToast({type: "warning", content: "Ability did not finish. Check the remaining uses before trying again."});
			});
		}

		// (CS-BUG-103) A feature whose active state is GATED by an unmet `requiresStates`
		// prerequisite is hidden from `getActivatableFeatures()` — correctly, since its
		// toggle row must not appear — which drops it out of the branch above and into the
		// bare use decrement below. Clicking Use on Umbral Form before Innate Sorcery is
		// running silently burned the once-per-Long-Rest use and activated nothing. Explain
		// the gate instead; the use is untouched.
		const unmetStateRequirements = this._state.getUnmetStateRequirementsForFeature?.(feature) || [];
		if (unmetStateRequirements.length) {
			JqueryUtil.doToast({
				type: "warning",
				content: `${feature.name} requires ${unmetStateRequirements.join(" and ")} to be active.`,
			});
			return;
		}

		// Plain uses-tracking features (not classified abilities): decrement the use count.
		if (!feature.uses) return;
		if (feature.uses.current > 0) {
			return this._page._pRunResourceAction(`feature:${featureId}`, owner => {
				const {current} = feature.uses;
				this._state.setFeatureUses(featureId, current - 1);
				return this._page._pFinishResourceAction(owner, `${feature.name} ${current} → ${current - 1}`);
			});
		} else {
			JqueryUtil.doToast({type: "warning", content: `No uses of ${feature.name} remaining!`});
		}
	}

	refreshUseControls () {
		const features = new Map(this._state.getFeatures().map(it => [it.id, it]));
		let entries;
		for (const card of document.querySelectorAll(".charsheet__feature[data-feature-id]")) {
			const feature = features.get(card.dataset.featureId);
			if (!feature) continue;
			const badge = card.querySelector(".charsheet__feature-uses");
			if (badge && feature.uses) badge.textContent = `${feature.uses.current}/${feature.uses.max}`;
			const use = card.querySelector(".charsheet__feature-use");
			if (use) {
				entries ||= this._state.getActivatableFeatures();
				use.disabled = !this._page._canUseFeature(feature, this._page._getActivatableAbilityForFeature(feature, entries));
			}
		}
		const feats = new Map(this._state.getFeats().map(it => [it.id, it]));
		for (const card of document.querySelectorAll(".charsheet__feat[data-feat-id]")) {
			const feat = feats.get(card.dataset.featId);
			if (!feat?.uses) continue;
			const use = card.querySelector(".charsheet__feat-activate");
			if (!use) continue;
			use.disabled = feat.uses.current < 1;
			card.querySelector(".charsheet__feat-uses").textContent = `(${feat.uses.current}/${feat.uses.max})`;
		}
		this._renderFeaturesSummary();
	}

	_toggleResourcePip (resourceId, pip) {
		const resources = this._state.getResources();
		const resource = resources.find(r => r.id === resourceId);
		if (!resource) return;

		const container = pip.closest(".charsheet__resource");
		const pips = [...container.querySelectorAll(".charsheet__resource-pip")];
		const pipIndex = pips.indexOf(pip);

		let newCurrent;
		if (pip.classList.contains("used")) {
			// Restore this pip and all pips after it
			pips.slice(pipIndex).forEach(p => p.classList.remove("used"));
			newCurrent = resource.max - pipIndex;
		} else {
			// Use this pip and all pips before it
			pips.slice(0, pipIndex + 1).forEach(p => p.classList.add("used"));
			newCurrent = resource.max - pipIndex - 1;
		}

		// Use state method to persist the change
		this._state.setResourceCurrent(resourceId, newCurrent);
		this._page.saveCharacter();
	}

	// #region Rendering
	render () {
		this._renderClassFeatures();
		this._renderRaceFeatures();
		this._renderBackgroundFeatures();
		this._renderFeats();
		this._renderResources();
		this._renderProficiencies();
		this._renderLanguages();
		this._renderFeaturesSummary();
		this._renderDivineFavor();
		this._renderDivineFavorOverview();
	}

	_renderClassFeatures () {
		const container = document.getElementById("charsheet-class-features");
		if (!container) return;

		container.innerHTML = "";

		const classes = this._state.getClasses();
		const allFeatures = CharacterSheetClassUtils.mergeEquivalentFeaturesForDisplay(this._state.getFeatures(), this._state.getClericFeatureDisplayContext?.());
		const features = allFeatures.filter(f => this._getFeatureDisplayType(f) === "Class");

		if (!classes.length) {
			container.append(e_({outer: `<div class="ve-muted ve-text-center py-2">Select a class to see features</div>`}));
			return;
		}

		const atlasCard = this._renderAdventurersAtlasCard();
		if (atlasCard) container.append(atlasCard);

		if (!features.length) {
			container.append(e_({outer: `<div class="ve-muted ve-text-center py-2">No class features yet</div>`}));
			return;
		}

		// Separate regular class features from optional features (invocations, metamagic, etc.),
		// diverting auto-granted combat methods (e.g. the Ranger Primal Focus Upgrade's Singular
		// Focus / Groundshatter — regular features with `_entityType: "combatMethod"` and no
		// `featureType`) into the combat-methods grouping so they get the same tradition header +
		// hover + description treatment as player-picked methods, without disturbing the
		// optional-feature combat methods (which already group correctly).
		const {optionalFeatures, autoGrantedCombatMethods, standaloneFeatures, featureOptions} =
			CharacterSheetClassUtils.partitionClassFeaturesForDisplay(features, this._state.getClericFeatureDisplayContext?.());
		const entries = this._state.getActivatableFeatures?.();

		// Render standalone class features
		standaloneFeatures.forEach(feature => {
			const featureEl = this._renderFeature(feature, entries);
			container.append(featureEl);
		});

		// Group and render feature options by parentFeature
		if (featureOptions.length > 0) {
			const featureOptionGroups = {};
			featureOptions.forEach(f => {
				const groupKey = f.parentFeature;
				if (!featureOptionGroups[groupKey]) {
					featureOptionGroups[groupKey] = {name: groupKey, features: []};
				}
				featureOptionGroups[groupKey].features.push(f);
			});

			// Render each group
			Object.values(featureOptionGroups).forEach(group => {
				const groupContainer = e_({outer: `
					<div class="charsheet__feature-group mb-3">
						<div class="charsheet__feature-group-header">
							<span class="glyphicon glyphicon-list-alt"></span> ${group.name}
							<span class="badge badge-info">${group.features.length}</span>
						</div>
						<div class="charsheet__feature-group-body"></div>
					</div>
				`});
				const groupBody = groupContainer.querySelector(".charsheet__feature-group-body");

				group.features.forEach(feature => {
					const featureEl = this._renderFeature(feature, entries);
					groupBody.append(featureEl);
				});

				container.append(groupContainer);
			});
		}

		// Group and render optional features by type (plus any auto-granted combat methods,
		// which the loop routes into the "Combat Methods: <tradition>" group by isCombatMethod).
		const groupableOptionalFeatures = [...optionalFeatures, ...autoGrantedCombatMethods];
		if (groupableOptionalFeatures.length > 0) {
			this._renderTgttMetamagicSummary(container, optionalFeatures);

			// Group by optional feature types
			const optFeatureGroups = {};
			groupableOptionalFeatures.forEach(f => {
				// Get the group key and name from optionalFeatureTypes
				// For combat methods, use the tradition code as the key (so all AM methods group together)
				let groupKey = f.optionalFeatureTypes?.join("_") || "other";
				let groupName;

				// Combat methods carry degree-only type codes (e.g. ["CTM:1",…,"CTM:5"])
				// with the tradition in a separate `tradition` field — so derive both
				// the key and the human name from the tradition, not the type codes
				// (which would render as "CTM 1, CTM 2, …").
				if (CharacterSheetClassUtils.isCombatMethod(f)) {
					const tradCode = CharacterSheetClassUtils.getMethodTraditionCode(f);
					const tradName = CharacterSheetClassUtils.getMethodTraditionName(f);
					groupKey = `CTM:${tradCode || tradName || "unknown"}`;
					groupName = tradName ? `Combat Methods: ${tradName}` : "Combat Methods";
				} else {
					groupName = this._getOptionalFeatureGroupName(f.optionalFeatureTypes);
				}

				if (!optFeatureGroups[groupKey]) {
					optFeatureGroups[groupKey] = {name: groupName, features: []};
				}
				optFeatureGroups[groupKey].features.push(f);
			});

			// Render each group
			Object.values(optFeatureGroups).forEach(group => {
				const groupContainer = e_({outer: `
					<div class="charsheet__feature-group mb-3">
						<div class="charsheet__feature-group-header">
							<span class="glyphicon glyphicon-list-alt"></span> ${group.name}
							<span class="badge badge-info">${group.features.length}</span>
						</div>
						<div class="charsheet__feature-group-body"></div>
					</div>
				`});
				const groupBody = groupContainer.querySelector(".charsheet__feature-group-body");

				group.features.forEach(feature => {
					const featureEl = this._renderFeature(feature, entries);
					groupBody.append(featureEl);
				});

				container.append(groupContainer);
			});
		}
	}

	_renderTgttMetamagicSummary (container, optionalFeatures) {
		const metamagicFeatures = optionalFeatures.filter(feature =>
			(feature.optionalFeatureTypes || []).includes("MM"),
		);
		if (!metamagicFeatures.length) return;

		const knownKeys = new Set(this._state.getKnownMetamagicKeys?.() || []);
		if (!knownKeys.size) return;

		const passiveMetamagics = (this._state.getPassiveMetamagics?.() || [])
			.filter(meta => knownKeys.has(meta.key));
		const activeMetamagics = (this._state.getActiveMetamagics?.() || [])
			.filter(meta => knownKeys.has(meta.key));
		const lockedPoints = this._state.getLockedSorceryPoints?.() || 0;
		const effectiveMax = this._state.getEffectiveSorceryPointMax?.() ?? 0;
		const spCurrent = this._state.getSorceryPoints?.().current ?? 0;

		const renderCost = (cost) => {
			if (cost === "level") return "spell level";
			if (cost === "halfLevel") return "half spell level";
			return `${cost} SP`;
		};

		const renderList = (items, formatter) => {
			if (!items.length) return `<div class="ve-muted ve-small">None selected yet.</div>`;
			return `
				<div class="ve-flex-col" style="gap: 6px;">
					${items.map(formatter).join("")}
				</div>
			`;
		};

		const passiveHtml = renderList(passiveMetamagics, meta => {
			const canAfford = !meta.tuned && typeof meta.cost === "number" && effectiveMax >= meta.cost && spCurrent >= meta.cost;
			const btnLabel = meta.tuned ? "Detune" : "Tune";
			const btnClass = meta.tuned ? "btn-outline-danger" : "btn-outline-success";
			const btnDisabled = !meta.tuned && !canAfford ? "disabled title=\"Not enough effective sorcery points\"" : "";
			return `
				<div class="ve-flex ve-flex-v-center ve-flex-wrap" style="gap: 6px;">
					<span class="bold">${meta.name}</span>
					<span class="ve-muted ve-small">Locks ${renderCost(meta.cost)}</span>
					<button class="btn btn-xs ${btnClass} charsheet__metamagic-tune-btn" data-metamagic-key="${meta.key}" ${btnDisabled}>${btnLabel}</button>
					${meta.tuned ? `<span class="badge badge-success" style="margin-left: 2px;">Tuned</span>` : ""}
				</div>
			`;
		});

		const activeHtml = renderList(activeMetamagics, meta => `
			<div class="ve-flex ve-flex-v-center ve-flex-wrap" style="gap: 6px;">
				<span class="bold">${meta.name}</span>
				<span class="ve-muted ve-small">Cast-time cost: ${renderCost(meta.cost)}</span>
			</div>
		`);

		const summary = e_({outer: `
			<div class="charsheet__feature-group mb-3">
				<div class="charsheet__feature-group-header">
					<span class="glyphicon glyphicon-flash"></span> TGTT Metamagic
					<span class="badge badge-info">${metamagicFeatures.length}</span>
				</div>
				<div class="charsheet__feature-group-body">
					<div class="ve-flex ve-flex-wrap mb-2" style="gap: 12px;">
						<div><span class="bold">Locked Sorcery Points:</span> ${lockedPoints}</div>
						<div><span class="bold">Known Passive:</span> ${passiveMetamagics.length}</div>
						<div><span class="bold">Known Active:</span> ${activeMetamagics.length}</div>
					</div>
					<div class="mb-2">
						<div class="bold mb-1">Passive Loadout</div>
						${passiveHtml}
					</div>
					<div>
						<div class="bold mb-1">Active Cast-Time Options</div>
						${activeHtml}
					</div>
				</div>
			</div>
		`});

		summary.querySelectorAll(".charsheet__metamagic-tune-btn").forEach(btn => {
			btn.addEventListener("click", () => {
				const key = btn.dataset.metamagicKey;
				if (this._state.isMetamagicTuned?.(key)) {
					this._state.detuneMetamagic(key);
				} else {
					if (!this._state.tuneMetamagic(key)) {
						JqueryUtil.doToast({type: "warning", content: "Not enough sorcery points to tune this metamagic."});
						return;
					}
				}
				this._page.saveCharacter?.();
				// Re-render this section
				summary.remove();
				this._renderTgttMetamagicSummary(container, optionalFeatures);
			});
		});

		container.append(summary);
	}

	_getAdventurersAtlasCardModel () {
		if (!this._state.hasAdventurersAtlasFeature?.()) return null;
		const atlas = this._state.getAdventurersAtlas();
		const status = this._state.getAdventurersAtlasStatus();
		const selfHolder = atlas.holders.find(holder => holder.isSelf) || null;
		const initiativeDie = this._state.getAdventurersAtlasInitiativeDie();
		const safeHavenOptions = this._state.hasAdventurersAtlasSafeHavenFeature?.()
			? this._state.getAdventurersAtlasSafeHavenExternalHolderOptions?.() || []
			: [];
		const safeHavenHolders = safeHavenOptions.filter(holder => holder.available);
		const mappingMagic = this._state.getCartographerMappingMagicSnapshot?.() || null;
		const reasonLabels = {
			"character-death": "Character death",
			"subclass-removed": "Cartographer subclass removed",
		};
		return {
			status,
			statusLabel: status === "not-created"
				? "Not created"
				: status === "invalidated"
					? `Invalidated — ${reasonLabels[atlas.invalidatedReason] || atlas.invalidatedReason}`
					: "Active",
			generation: atlas.generation,
			createdAt: atlas.createdAt,
			createdLabel: atlas.createdAt ? new Date(atlas.createdAt).toLocaleString() : null,
			capacityAtCreation: atlas.capacityAtCreation,
			nextCapacity: this._state.getAdventurersAtlasCapacity(),
			activeHolders: atlas.holders.filter(holder => holder.status === "active"),
			destroyedHolders: atlas.holders.filter(holder => holder.status === "destroyed"),
			selfStatus: !selfHolder ? "Not mapped" : selfHolder.status === "active" ? "Active map" : "Map destroyed",
			awarenessLabel: initiativeDie ? `${initiativeDie.dice} to Initiative` : "Inactive",
			mappingMagic,
			hasTools: this._state.hasCartographersToolsForAtlas(),
			actionLabel: atlas.generation ? "Plan Atlas recreation" : "Plan Atlas creation",
			safeHaven: this._state.hasAdventurersAtlasSafeHavenFeature?.()
				? {
					hitPoints: this._state.getAdventurersAtlasSafeHavenHitPoints(),
					externalHolders: safeHavenHolders,
					unavailableReason: safeHavenHolders.length
						? null
						: safeHavenOptions.find(holder => holder.unavailableReason)?.unavailableReason
							|| "No active external map holder can use Safe Haven.",
				}
				: null,
		};
	}

	async _pResolveAdventurersAtlasSafeHavenExternal (holderId) {
		const option = this._state.getAdventurersAtlasSafeHavenExternalHolderOptions?.()
			.find(holder => holder.id === holderId);
		if (!option?.available) {
			JqueryUtil.doToast({
				type: "warning",
				content: option?.unavailableReason || "Choose an active external map holder.",
			});
			return null;
		}

		const confirmed = await InputUiUtil.pGetUserBoolean({
			title: `Resolve Safe Haven for ${option.name}?`,
			htmlDescription: `<div>Confirm that this creature reached 0 hit points without being killed outright.</div><div class="ve-muted ve-small mt-1">This permanently destroys that creature's current Atlas map until the Atlas is recreated.</div>`,
			textYes: "Confirm and destroy map",
			textNo: "Cancel",
		});
		if (!confirmed) return {ok: false, committed: false, cancelled: true};

		const result = this._state.resolveAdventurersAtlasSafeHavenForExternalHolder(holderId, {
			confirmedReducedToZero: true,
			killedOutright: false,
		});
		if (!result?.ok) {
			JqueryUtil.doToast({
				type: "warning",
				content: result?.errors?.join(" ") || "Safe Haven could not be resolved.",
			});
			return result;
		}

		this._page.saveCharacter?.();
		this.render();
		JqueryUtil.doToast({
			type: "success",
			content: `${option.name}'s map is destroyed. Set that creature to ${result.hp} hit points, then place it in an unoccupied space within 5 feet of a listed destination.`,
		});
		return result;
	}

	_queueAdventurersAtlasActionFocus (actionId) {
		const restore = () => document.querySelector(`[data-atlas-action="${actionId}"]`)?.focus();
		if (typeof requestAnimationFrame === "function") requestAnimationFrame(restore);
		else setTimeout(restore, 0);
	}

	async _pCastCartographerFeatureSpell (grantId, actionId) {
		if (!this._page._spells?.pCastFeatureSpellGrant) {
			JqueryUtil.doToast({type: "warning", content: "The spellcasting controller is not available."});
			return;
		}
		await this._page._spells.pCastFeatureSpellGrant(grantId);
		this._queueAdventurersAtlasActionFocus(actionId);
	}

	async _pUseCartographerPortalJump () {
		const portal = this._state.getCartographerPortalJumpState?.();
		if (!portal?.available) {
			JqueryUtil.doToast({type: "warning", content: portal?.reason || "Portal Jump is not available."});
			return;
		}
		const directLabel = "Visible unoccupied space within 10 feet";
		const holderLabel = "Visible unoccupied space within 5 feet of an active map holder";
		const values = [directLabel];
		if (portal.destinations.holder.holders.length) values.push(holderLabel);
		const modeChoice = await InputUiUtil.pGetUserEnum({
			title: "Portal Jump — Destination",
			htmlDescription: `<div>Spend <strong>${portal.movementCost} feet</strong> of movement (half your current Speed of ${portal.speed}, rounded down).</div><div class="ve-muted ve-small mt-1">Choose a legal visible, unoccupied destination. The sheet records your confirmation; it does not invent coordinates or line of sight.</div>`,
			values,
			fnDisplay: value => value,
			isResolveItem: true,
		});
		if (modeChoice == null) {
			this._queueAdventurersAtlasActionFocus("portal-jump");
			return;
		}

		let holder = null;
		if (modeChoice === holderLabel) {
			const duplicateNames = new Set(portal.destinations.holder.holders
				.filter((holder, ix, holders) => holders.findIndex(it => it.name === holder.name) !== ix)
				.map(holder => holder.name));
			const holderOptions = portal.destinations.holder.holders.map((holder, ix) => ({
				holder,
				label: duplicateNames.has(holder.name) ? `${holder.name} — map ${ix + 1}` : holder.name,
			}));
			const holderChoice = await InputUiUtil.pGetUserEnum({
				title: "Portal Jump — Map Holder",
				htmlDescription: "Choose the active mapped creature whose position anchors the destination.",
				values: holderOptions.map(it => it.label),
				fnDisplay: value => value,
				isResolveItem: true,
			});
			if (holderChoice == null) {
				this._queueAdventurersAtlasActionFocus("portal-jump");
				return;
			}
			holder = holderOptions.find(it => it.label === holderChoice)?.holder || null;
			if (!holder) {
				JqueryUtil.doToast({type: "warning", content: "That Atlas holder is no longer active."});
				this._queueAdventurersAtlasActionFocus("portal-jump");
				return;
			}
		}

		const isDirect = modeChoice === directLabel;
		const confirmed = await InputUiUtil.pGetUserBoolean({
			title: "Confirm Portal Jump",
			htmlDescription: isDirect
				? `<div>Confirm the destination is <strong>unoccupied</strong>, <strong>visible to you</strong>, and <strong>within 10 feet</strong>.</div><div class="ve-muted ve-small mt-1">${portal.movementCost} feet of movement is spent only after confirmation.</div>`
				: `<div>Confirm <strong>${holder.name}</strong> is an active Atlas holder within <strong>30 feet</strong>, and the destination is an <strong>unoccupied</strong> space <strong>visible to you</strong> within <strong>5 feet</strong> of them.</div><div class="ve-muted ve-small mt-1">Positioning's sight and cover exception applies to targeting map holders, not to Portal Jump's destination. ${portal.movementCost} feet of movement is spent only after confirmation.</div>`,
			textYes: `Teleport and spend ${portal.movementCost} ft`,
			textNo: "Cancel",
		});
		if (!confirmed) {
			this._queueAdventurersAtlasActionFocus("portal-jump");
			return;
		}

		const result = this._state.useCartographerPortalJump({
			destinationMode: isDirect ? "direct" : "holder",
			holderId: holder?.id || null,
			confirmedVisible: true,
			confirmedWithin10Feet: isDirect,
			confirmedHolderWithin30Feet: !isDirect,
			confirmedWithin5FeetOfHolder: !isDirect,
			confirmedUnoccupied: true,
		});
		if (!result.ok) {
			JqueryUtil.doToast({type: "warning", content: result.error || result.reason || "Portal Jump could not be committed."});
			this._queueAdventurersAtlasActionFocus("portal-jump");
			return;
		}
		this._page.saveCharacter?.();
		this.render();
		this._page._combat?.renderCombatMovement?.();
		JqueryUtil.doToast({
			type: "info",
			content: isDirect
				? `Portal Jump: teleported to the confirmed visible space; spent ${result.movementCost} feet of movement.`
				: `Portal Jump: teleported to the confirmed visible space beside ${result.destination.holder.name}; spent ${result.movementCost} feet of movement.`,
		});
		this._queueAdventurersAtlasActionFocus("portal-jump");
	}

	async _pResolveCartographerPositioning () {
		const positioning = this._state.getCartographerMappingMagicSnapshot?.().positioning;
		if (!positioning?.available) {
			JqueryUtil.doToast({type: "warning", content: positioning?.reason || "Positioning is not available."});
			return;
		}
		const duplicateNames = new Set(positioning.holders
			.filter((holder, ix, holders) => holders.findIndex(it => it.name === holder.name) !== ix)
			.map(holder => holder.name));
		const holderOptions = positioning.holders.map((holder, ix) => ({
			holder,
			label: duplicateNames.has(holder.name) ? `${holder.name} — map ${ix + 1}` : holder.name,
		}));
		const holderChoice = await InputUiUtil.pGetUserEnum({
			title: "Positioning — Atlas Holder",
			htmlDescription: "Choose the active external map holder you want to target with a spell or other effect.",
			values: holderOptions.map(it => it.label),
			fnDisplay: value => value,
			isResolveItem: true,
		});
		if (holderChoice == null) {
			this._queueAdventurersAtlasActionFocus("positioning");
			return;
		}
		const holder = holderOptions.find(it => it.label === holderChoice)?.holder || null;
		if (!holder) {
			JqueryUtil.doToast({type: "warning", content: "That Atlas holder is no longer active."});
			this._queueAdventurersAtlasActionFocus("positioning");
			return;
		}
		const confirmed = await InputUiUtil.pGetUserBoolean({
			title: `Use Positioning on ${holder.name}?`,
			htmlDescription: `<div>Confirm <strong>${holder.name}</strong> is on the <strong>same plane</strong>, remains <strong>within the effect's normal range</strong>, and is otherwise an <strong>eligible target</strong>.</div><div class="ve-muted ve-small mt-1">Positioning bypasses only sight and cover. It does not extend range or waive components, target type, or other casting requirements.</div>`,
			textYes: "Confirm sight and cover exception",
			textNo: "Cancel",
		});
		if (!confirmed) {
			this._queueAdventurersAtlasActionFocus("positioning");
			return;
		}
		const result = this._state.resolveTargetingException({
			descriptorId: positioning.id,
			targetHolderId: holder.id,
			effectRequiresSight: true,
			confirmedSamePlane: true,
			confirmedWithinRange: true,
			confirmedTargetEligibility: true,
		});
		if (!result.ok || !result.applies) {
			JqueryUtil.doToast({type: "warning", content: result.error || result.reason || "Positioning could not be confirmed."});
			this._queueAdventurersAtlasActionFocus("positioning");
			return;
		}
		JqueryUtil.doToast({
			type: "info",
			content: `Positioning confirmed for ${holder.name}: ignore sight and cover; normal range and all other targeting rules still apply.`,
		});
		this._queueAdventurersAtlasActionFocus("positioning");
	}

	_renderAdventurersAtlasCard () {
		const model = this._getAdventurersAtlasCardModel();
		if (!model) return null;

		const card = e_({
			tag: "article",
			clazz: `charsheet__atlas-card charsheet__atlas-card--${model.status}`,
			attrs: {"aria-labelledby": "charsheet-atlas-card-title"},
		});
		const header = e_({tag: "header", clazz: "charsheet__atlas-card-header"});
		const headingGroup = e_({tag: "div"});
		headingGroup.append(
			e_({tag: "div", clazz: "charsheet__atlas-card-kicker", txt: "Cartographer feature"}),
			e_({tag: "h3", clazz: "charsheet__atlas-card-title", attrs: {id: "charsheet-atlas-card-title"}, txt: "Adventurer's Atlas"}),
		);
		header.append(
			headingGroup,
			e_({
				tag: "span",
				clazz: "charsheet__atlas-card-status",
				attrs: {"aria-label": `Atlas status: ${model.statusLabel}`},
				txt: model.statusLabel,
			}),
		);
		card.append(header);
		card.append(e_({
			tag: "p",
			clazz: "charsheet__atlas-card-summary",
			txt: "The Atlas records its map holders and freezes its capacity when created. An active self map grants Awareness and enables the current-sheet Mapping Magic controls below.",
		}));

		const facts = e_({tag: "dl", clazz: "charsheet__atlas-card-facts"});
		const appendFact = (term, detail) => {
			facts.append(e_({
				tag: "div",
				clazz: "charsheet__atlas-card-fact",
				children: [
					e_({tag: "dt", txt: term}),
					e_({tag: "dd", txt: detail}),
				],
			}));
		};
		appendFact("Capacity at creation", model.capacityAtCreation == null ? "Not set" : `${model.capacityAtCreation} holders`);
		appendFact("Self map", model.selfStatus);
		appendFact("Awareness", model.awarenessLabel);
		if (model.generation) {
			appendFact("Created", model.createdLabel);
			appendFact("Generation", `${model.generation}`);
		}
		card.append(facts);

		if (!model.generation) {
			card.append(e_({
				tag: "p",
				clazz: "charsheet__atlas-card-empty",
				txt: `No Atlas has been created. If created now, it can hold ${model.nextCapacity} maps.`,
			}));
		} else {
			const rosters = e_({tag: "div", clazz: "charsheet__atlas-card-rosters"});
			const buildRoster = (title, holders, isDestroyed) => {
				const roster = e_({tag: "section", clazz: "charsheet__atlas-card-roster"});
				roster.append(e_({tag: "h4", txt: `${title} (${holders.length})`}));
				if (!holders.length) {
					roster.append(e_({tag: "p", clazz: "charsheet__atlas-card-none", txt: "None"}));
					return roster;
				}
				const list = e_({tag: "ul"});
				holders.forEach(holder => {
					const detail = isDestroyed && holder.destroyedBy
						? ` — destroyed by ${holder.destroyedBy}`
						: "";
					list.append(e_({
						tag: "li",
						children: [
							e_({tag: "span", clazz: "charsheet__atlas-card-holder-name", txt: holder.name}),
							e_({tag: "span", clazz: "charsheet__atlas-card-holder-detail", txt: `${holder.isSelf ? " (you)" : ""}${detail}`}),
						],
					}));
				});
				roster.append(list);
				return roster;
			};
			rosters.append(
				buildRoster("Active holders", model.activeHolders, false),
				buildRoster("Destroyed holders", model.destroyedHolders, true),
			);
			card.append(rosters);
		}

		if (model.safeHaven) {
			const safeHaven = e_({
				tag: "section",
				clazz: "charsheet__atlas-card-safe-haven",
				attrs: {"aria-labelledby": "charsheet-atlas-safe-haven-title"},
			});
			safeHaven.append(
				e_({
					tag: "h4",
					attrs: {id: "charsheet-atlas-safe-haven-title"},
					txt: "Safe Haven",
				}),
				e_({
					tag: "p",
					clazz: "charsheet__atlas-card-safe-haven-copy",
					attrs: {id: "charsheet-atlas-safe-haven-help"},
					txt: `When an external map holder reaches 0 hit points without being killed outright, destroy that map to set the creature to ${model.safeHaven.hitPoints} hit points and require its teleport placement.`,
				}),
			);

			const controls = e_({tag: "div", clazz: "charsheet__atlas-card-safe-haven-controls"});
			const field = e_({tag: "div", clazz: "charsheet__atlas-card-safe-haven-field"});
			const selectId = "charsheet-atlas-safe-haven-holder";
			const select = e_({
				tag: "select",
				clazz: "form-control input-sm",
				attrs: {
					id: selectId,
					"aria-describedby": "charsheet-atlas-safe-haven-help charsheet-atlas-safe-haven-status",
				},
			});
			for (const holder of model.safeHaven.externalHolders) {
				select.append(e_({
					tag: "option",
					attrs: {value: holder.id},
					txt: holder.name,
				}));
			}
			if (model.safeHaven.externalHolders[0]) select.value = model.safeHaven.externalHolders[0].id;
			select.disabled = !model.safeHaven.externalHolders.length;
			field.append(
				e_({tag: "label", attrs: {for: selectId}, txt: "External map holder"}),
				select,
			);

			const btnResolve = e_({
				tag: "button",
				clazz: "ve-btn ve-btn-warning charsheet__atlas-card-action",
				attrs: {
					type: "button",
					"aria-describedby": "charsheet-atlas-safe-haven-help charsheet-atlas-safe-haven-status",
				},
				txt: "Resolve Safe Haven",
			});
			btnResolve.disabled = !model.safeHaven.externalHolders.length;
			btnResolve.addEventListener("click", () => this._pResolveAdventurersAtlasSafeHavenExternal(select.value));
			controls.append(field, btnResolve);
			safeHaven.append(controls);
			safeHaven.append(e_({
				tag: "p",
				clazz: `charsheet__atlas-card-safe-haven-status${model.safeHaven.unavailableReason ? " charsheet__atlas-card-safe-haven-status--unavailable" : ""}`,
				attrs: {
					id: "charsheet-atlas-safe-haven-status",
					role: "status",
				},
				txt: model.safeHaven.unavailableReason
					|| "The selected map is consumed only after confirmation. This sheet reports the result but does not move or edit the external creature.",
			}));
			card.append(safeHaven);
		}

		if (model.mappingMagic) {
			const magic = e_({
				tag: "section",
				clazz: "charsheet__atlas-magic",
				attrs: {"aria-labelledby": "charsheet-atlas-magic-title"},
			});
			magic.append(
				e_({tag: "h4", clazz: "charsheet__atlas-magic-title", attrs: {id: "charsheet-atlas-magic-title"}, txt: "Mapping Magic"}),
				e_({
					tag: "p",
					clazz: "charsheet__atlas-magic-copy",
					txt: "Operate from the Atlas: cast its exact feature spells, spend live movement for Portal Jump, or confirm Positioning without inventing geometry.",
				}),
			);
			const actions = e_({tag: "div", clazz: "charsheet__atlas-magic-actions"});
			const appendAction = ({id, title, meta, detail, available, reason, buttonLabel, onClick}) => {
				const detailId = `charsheet-atlas-magic-${id}-detail`;
				const row = e_({tag: "article", clazz: `charsheet__atlas-magic-action${available ? "" : " charsheet__atlas-magic-action--unavailable"}`});
				const copy = e_({tag: "div", clazz: "charsheet__atlas-magic-action-copy"});
				copy.append(
					e_({
						tag: "div",
						clazz: "charsheet__atlas-magic-action-heading",
						children: [
							e_({tag: "h5", txt: title}),
							e_({tag: "span", clazz: "charsheet__atlas-magic-meta", txt: meta}),
						],
					}),
					e_({tag: "p", clazz: "charsheet__atlas-magic-detail", attrs: {id: detailId}, txt: available ? detail : reason}),
				);
				const button = e_({
					tag: "button",
					clazz: `ve-btn ${available ? "ve-btn-primary" : "ve-btn-default"} charsheet__atlas-magic-button`,
					attrs: {
						type: "button",
						"aria-describedby": detailId,
						"data-atlas-action": id,
					},
					txt: buttonLabel,
				});
				button.disabled = !available;
				button.addEventListener("click", onClick);
				row.append(copy, button);
				actions.append(row);
			};

			const {illuminatedCartography, portalJump, positioning, unerringPath} = model.mappingMagic;
			appendAction({
				id: "illuminated-cartography",
				title: "Illuminated Cartography",
				meta: `${illuminatedCartography.usesCurrent}/${illuminatedCartography.usesMax} ${illuminatedCartography.usesMax === 1 ? "use" : "uses"} · Long Rest`,
				detail: "Cast Faerie Fire|XPHB with Intelligence as an action. Uses equal your Intelligence modifier (minimum 1); no preparation or spell slot.",
				available: illuminatedCartography.available,
				reason: illuminatedCartography.reason,
				buttonLabel: "Cast Faerie Fire",
				onClick: () => void this._pCastCartographerFeatureSpell(illuminatedCartography.id, "illuminated-cartography"),
			});
			appendAction({
				id: "portal-jump",
				title: "Portal Jump",
				meta: `${portalJump.movementCost} ft cost · ${portalJump.movementRemaining} ft left`,
				detail: "Teleport to a confirmed visible, unoccupied space within 10 feet, or within 5 feet of an active holder who is within 30 feet.",
				available: portalJump.available,
				reason: portalJump.reason,
				buttonLabel: "Choose destination",
				onClick: () => void this._pUseCartographerPortalJump(),
			});
			appendAction({
				id: "positioning",
				title: "Positioning",
				meta: `${positioning.holders.length} external holder${positioning.holders.length === 1 ? "" : "s"}`,
				detail: "Confirm a same-plane holder in normal range, then bypass sight and cover only.",
				available: positioning.available,
				reason: positioning.reason,
				buttonLabel: "Confirm target",
				onClick: () => void this._pResolveCartographerPositioning(),
			});
			appendAction({
				id: "unerring-path",
				title: "Unerring Path",
				meta: `${unerringPath.usesCurrent}/${unerringPath.usesMax} ${unerringPath.usesMax === 1 ? "use" : "uses"} · Long Rest`,
				detail: "Cast Find the Path|XPHB with Intelligence. No preparation, slot, or components; casting time remains 1 minute.",
				available: unerringPath.available,
				reason: unerringPath.reason,
				buttonLabel: "Cast Find the Path",
				onClick: () => void this._pCastCartographerFeatureSpell(unerringPath.id, "unerring-path"),
			});
			magic.append(actions);
			card.append(magic);
		}

		const footer = e_({tag: "footer", clazz: "charsheet__atlas-card-footer"});
		const context = e_({
			tag: "p",
			clazz: "charsheet__atlas-card-context",
			attrs: {id: "charsheet-atlas-card-action-context"},
			txt: model.hasTools
				? "Cartographer's Tools are available. The roster is committed only when the Long Rest finishes."
				: "Add Cartographer's Tools|XPHB to inventory before creating or recreating the Atlas.",
		});
		const btnPlan = e_({
			tag: "button",
			clazz: "ve-btn ve-btn-primary charsheet__atlas-card-action",
			attrs: {
				type: "button",
				"aria-describedby": "charsheet-atlas-card-action-context",
			},
			txt: model.actionLabel,
		});
		btnPlan.addEventListener("click", () => {
			const opened = this._page.openAdventurersAtlasLongRest?.();
			if (!opened) JqueryUtil.doToast({type: "warning", content: "The Long Rest planner is not available."});
		});
		footer.append(context, btnPlan);
		card.append(footer);
		return card;
	}

	_renderRaceFeatures () {
		const container = document.getElementById("charsheet-race-features");
		if (!container) return;

		container.innerHTML = "";

		// Include Species, Subrace, and legacy "Race" features
		const features = this._state.getFeatures().filter(f =>
			f.featureType === "Species"
			|| f.featureType === "Subrace"
			|| f.featureType === "Race",
		);
		const race = this._state.getRace();

		if (!race) {
			container.append(e_({outer: `<div class="ve-muted ve-text-center py-2">Select a species to see traits</div>`}));
			return;
		}

		if (!features.length) {
			container.append(e_({outer: `<div class="ve-muted ve-text-center py-2">No species traits yet</div>`}));
			return;
		}

		features.forEach(feature => {
			const featureEl = this._renderFeature(feature);
			container.append(featureEl);
		});
	}

	_renderBackgroundFeatures () {
		const container = document.getElementById("charsheet-background-features");
		if (!container) return;

		container.innerHTML = "";

		const features = this._state.getFeatures().filter(f => f.featureType === "Background");
		const background = this._state.getBackground();

		if (!background) {
			container.append(e_({outer: `<div class="ve-muted ve-text-center py-2">Select a background to see feature</div>`}));
			return;
		}

		if (!features.length) {
			container.append(e_({outer: `<div class="ve-muted ve-text-center py-2">No background feature yet</div>`}));
			return;
		}

		features.forEach(feature => {
			const featureEl = this._renderFeature(feature);
			container.append(featureEl);
		});
	}

	_renderFeaturesSummary () {
		const container = document.getElementById("charsheet-features-summary");
		if (!container) return;

		container.innerHTML = "";

		const features = CharacterSheetClassUtils.mergeEquivalentFeaturesForDisplay(this._state.getFeatures(), this._state.getClericFeatureDisplayContext?.());
		const classes = this._state.getClasses();
		const race = this._state.getRace();

		if (!classes.length && !race) {
			container.append(e_({outer: `<div class="ve-muted ve-text-center py-2">Build your character to see features</div>`}));
			return;
		}

		if (!features.length) {
			container.append(e_({outer: `<div class="ve-muted ve-text-center py-2">No features yet</div>`}));
			return;
		}

		// Render calculated class statistics (Sneak Attack, Ki DC, etc.) at the top
		this._renderCalculatedStats(container);

		// Helper to create feature link - always display feature name.
		// Delegates to the centralised page builder (`_getFeatureHoverLink`) so the
		// summary stays consistent with the full feature list and inline
		// feature-options (e.g. TGTT Specialties) resolve via a local hover.
		const getFeatureHtml = (feature) => {
			let featureNameHtml = feature.name;
			if (this._page?._getFeatureHoverLink) {
				try {
					featureNameHtml = this._page._getFeatureHoverLink(feature) || feature.name;
				} catch (e) {
					// Fall back to plain name
				}
			}
			return feature.inactiveReason
				? `${featureNameHtml} <span class="ve-muted" title="${CharacterSheetModal._escapeHtml(feature.inactiveReason)}">(superseded)</span>`
				: featureNameHtml;
		};

		// Define important features - features with limited uses, or key combat/exploration features
		const importantKeywords = [
			"darkvision", "resistance", "advantage", "immunity", "bonus action",
			"reaction", "rage", "sneak attack", "divine sense", "lay on hands",
			"channel divinity", "wild shape", "action surge", "second wind",
			"bardic inspiration", "cunning action", "uncanny dodge", "evasion",
			"metamagic", "sorcery points", "ki", "smite", "spellcasting",
			"fighting style", "extra attack", "eldritch invocation",
			"charge", "aggressive", "natural weapon", "unarmed strike",
			"breath weapon", "fey ancestry", "relentless endurance",
		];

		// Patterns that indicate activatable abilities (action economy)
		const activatablePatterns = [
			/\bas an action\b/i,
			/\buse your action\b/i,
			/\btake the .* action\b/i,
			/\bas a bonus action\b/i,
			/\buse a bonus action\b/i,
			/\bas a reaction\b/i,
			/\buse your reaction\b/i,
			/\bwhen you .* you can\b/i,
			/\bonce per .* rest\b/i,
			/\bonce on each of your turns\b/i,
			/\byou can use this .* a number of times\b/i,
		];

		const isImportantFeature = (feature) => {
			// Exclude features classified as passive — they are not user-activatable
			const nameLowerCheck = feature.name?.toLowerCase() || "";
			const classification = CharacterSheetState?.FEATURE_CLASSIFICATION_OVERRIDES?.[nameLowerCheck];
			if (classification === "passive") return false;

			// Features with limited uses are important
			if (feature.uses && feature.uses.max > 0) return true;
			// Explicitly marked important
			if (feature.important) return true;
			// Key features by name OR description
			const nameLower = feature.name?.toLowerCase() || "";
			const descLower = this._getFeatureDisplayDescription(feature).toLowerCase();

			// Check keyword matches
			if (importantKeywords.some(keyword =>
				nameLower.includes(keyword) || descLower.includes(keyword),
			)) return true;

			// Check activatable patterns (features that require actions/reactions)
			if (activatablePatterns.some(pattern => pattern.test(descLower))) return true;

			return false;
		};

		const allByType = {Class: [], Species: [], Background: []};
		features.forEach(feature => {
			allByType[this._getFeatureDisplayType(feature)]?.push(feature);
		});
		const byType = Object.fromEntries(Object.entries(allByType).map(([type, rows]) => [type, rows.filter(isImportantFeature)]));

		let hasContent = false;

		// Render Class features first (most relevant for gameplay)
		if (byType.Class.length) {
			hasContent = true;
			container.append(e_({outer: `<div class="ve-small ve-muted mb-1"><strong>Class</strong></div>`}));
			byType.Class.slice(0, 5).forEach(feature => {
				const usesStr = feature.uses ? ` <span class="ve-muted">(${feature.uses.current}/${feature.uses.max})</span>` : "";
				container.append(e_({outer: `<div class="charsheet__feature-summary-item">${getFeatureHtml(feature)}${usesStr}</div>`}));
			});
			if (byType.Class.length > 5) {
				container.append(e_({outer: `<div class="ve-muted ve-small charsheet__feature-summary-more" data-feature-type="Class">+${byType.Class.length - 5} more class features</div>`}));
			}
		}

		// Then Species/Race features
		const speciesFeatures = byType.Species;
		if (speciesFeatures.length) {
			hasContent = true;
			container.append(e_({outer: `<div class="ve-small ve-muted mb-1 ${byType.Class.length ? "mt-2" : ""}"><strong>Species</strong></div>`}));
			speciesFeatures.slice(0, 3).forEach(feature => {
				container.append(e_({outer: `<div class="charsheet__feature-summary-item">${getFeatureHtml(feature)}</div>`}));
			});
			if (speciesFeatures.length > 3) {
				container.append(e_({outer: `<div class="ve-muted ve-small charsheet__feature-summary-more" data-feature-type="Species">+${speciesFeatures.length - 3} more species features</div>`}));
			}
		}

		// Background features
		if (byType.Background.length) {
			hasContent = true;
			container.append(e_({outer: `<div class="ve-small ve-muted mb-1 mt-2"><strong>Background</strong></div>`}));
			byType.Background.slice(0, 2).forEach(feature => {
				container.append(e_({outer: `<div class="charsheet__feature-summary-item">${getFeatureHtml(feature)}</div>`}));
			});
		}

		// Fallback if no important features found
		if (!hasContent) {
			// Show a representative sample from each type
			const classFeatures = allByType.Class.slice(0, 3);
			const raceFeatures = allByType.Species.slice(0, 2);
			const backgroundFeatures = allByType.Background.slice(0, 2);

			[...classFeatures, ...raceFeatures, ...backgroundFeatures].forEach(feature => {
				container.append(e_({outer: `<div class="charsheet__feature-summary-item">${getFeatureHtml(feature)}</div>`}));
			});
			for (const [type, shown] of [["Class", classFeatures], ["Species", raceFeatures]]) {
				const remaining = allByType[type].length - shown.length;
				if (remaining > 0) {
					container.append(e_({outer: `<div class="ve-muted ve-small charsheet__feature-summary-more" data-feature-type="${type}">+${remaining} more ${type.toLowerCase()} features</div>`}));
				}
			}

			const displayFeatureCount = Object.values(allByType).reduce((count, rows) => count + rows.length, 0);
			if (displayFeatureCount > 5) {
				container.append(e_({outer: `<div class="ve-muted ve-small text-center">View all ${displayFeatureCount} features in Features tab</div>`}));
			}
		}
	}

	/**
	 * Render calculated class statistics (Sneak Attack dice, Ki Save DC, etc.)
	 */
	_renderCalculatedStats (container) {
		const calculations = this._state.getFeatureCalculations();
		if (!calculations || Object.keys(calculations).length === 0) return;

		const stats = [];

		// Format each calculation for display
		if (calculations.sneakAttack) {
			stats.push({
				label: "Sneak Attack",
				value: calculations.sneakAttack.dice,
				title: `Average damage: ${calculations.sneakAttack.avgDamage}`,
			});
		}

		if (calculations.kiSaveDc) {
			stats.push({
				label: "Ki Save DC",
				value: calculations.kiSaveDc,
				title: "8 + Proficiency + Wisdom modifier",
			});
		}

		if (calculations.focusSaveDc) {
			stats.push({
				label: "Focus Save DC",
				value: calculations.focusSaveDc,
				title: "8 + Proficiency + Dexterity or Wisdom modifier (highest)",
			});
		}

		if (calculations.martialArtsDie) {
			stats.push({
				label: "Martial Arts",
				value: calculations.martialArtsDie,
				title: "Unarmed strike damage die",
			});
		}

		if (calculations.rageDamage) {
			stats.push({
				label: "Rage Damage",
				value: `+${calculations.rageDamage}`,
				title: "Bonus damage while raging",
			});
		}

		if (calculations.brutalCritical) {
			stats.push({
				label: "Brutal Critical",
				value: `+${calculations.brutalCritical}d`,
				title: "Extra weapon dice on critical hits",
			});
		}

		if (calculations.auraRange) {
			stats.push({
				label: "Aura Range",
				value: `${calculations.auraRange} ft`,
				title: "Range of paladin auras",
			});
		}

		if (calculations.superiorityDie) {
			stats.push({
				label: "Superiority Die",
				value: calculations.superiorityDie,
				title: "Battle Master maneuver die",
			});
		}

		if (calculations.maneuverSaveDc) {
			stats.push({
				label: "Maneuver DC",
				value: calculations.maneuverSaveDc,
				title: "8 + Proficiency + Strength or Dexterity modifier (your choice)",
			});
		}

		if (calculations.bardicInspirationDie) {
			stats.push({
				label: "Bardic Inspiration",
				value: calculations.bardicInspirationDie,
				title: "Bardic Inspiration die",
			});
		}

		if (calculations.hasMoteOfPotential) {
			stats.push({
				label: "Mote DC",
				value: calculations.moteOfPotentialDc,
				title: "Mote of Potential: Constitution save DC when the die is used on an attack roll (your spell save DC)",
			});
		}

		if (calculations.hasPerformanceOfCreation) {
			stats.push({
				label: "Created Item",
				value: `${calculations.createdItemMaxSize}${calculations.createdItemMaxGp != null ? ` / ${calculations.createdItemMaxGp} gp` : " / no gp cap"}`,
				title: `Performance of Creation: up to ${calculations.createdItemMaxCount} item${calculations.createdItemMaxCount > 1 ? "s" : ""} at a time, lasting ${calculations.createdItemDuration}`,
			});
		}

		if (calculations.hasAnimatingPerformance) {
			stats.push({
				label: "Dancing Item",
				value: `AC ${calculations.dancingItemAc} / ${calculations.dancingItemHp} HP`,
				title: `Animating Performance: Force-Empowered Slam ${calculations.dancingItemAttackBonus >= 0 ? "+" : ""}${calculations.dancingItemAttackBonus} to hit, ${calculations.dancingItemDamage} ${calculations.dancingItemDamageType} damage`,
			});
		}

		if (calculations.eldritchBlastBeams) {
			stats.push({
				label: "Eldritch Blast",
				value: `${calculations.eldritchBlastBeams} beam${calculations.eldritchBlastBeams > 1 ? "s" : ""}`,
				title: "Number of Eldritch Blast beams",
			});
		}

		if (calculations.channelDivinityDc) {
			stats.push({
				label: "Channel Divinity DC",
				value: calculations.channelDivinityDc,
				title: "8 + Proficiency + Wisdom or Charisma modifier",
			});
		}

		// Potent Spellcasting (most Cleric domains, Druid Circle of the Land / Elemental
		// Fury): a flat modifier added to every cantrip of the granting class.
		if (calculations.potentSpellcastingBonus > 0) {
			stats.push({
				label: "Cantrip Damage",
				value: `+${calculations.potentSpellcastingBonus}`,
				title: `Potent Spellcasting — added to the damage of every ${calculations.potentSpellcastingClass || "class"} cantrip`,
			});
		}

		if (calculations.wildShapeDc) {
			stats.push({
				label: "Wild Shape DC",
				value: calculations.wildShapeDc,
				title: "8 + Proficiency + Wisdom modifier",
			});
		}

		if (calculations.favoredFoeDamage) {
			stats.push({
				label: "Favored Foe",
				value: calculations.favoredFoeDamage,
				title: "Extra damage against marked creature",
			});
		}

		if (calculations.combatMethodDc) {
			stats.push({
				label: "Combat Method DC",
				value: calculations.combatMethodDc,
				title: "8 + Proficiency + Strength or Dexterity modifier",
			});
		}

		// Illrigger Baleful Interdict — the class's single save DC, also used by
		// Charm Enemy, Quid Pro Quo, and other Illrigger features (8 + prof + CHA).
		if (calculations.interdictDc) {
			stats.push({
				label: "Interdict DC",
				value: calculations.interdictDc,
				title: "8 + Proficiency + Charisma modifier — used by Baleful Interdict, Charm Enemy, and other Illrigger features",
			});
		}

		if (calculations.quidProQuoDc) {
			stats.push({
				label: "Quid Pro Quo DC",
				value: calculations.quidProQuoDc,
				title: "8 + Proficiency + Charisma modifier — 1/long rest",
			});
		}

		// Only render if we have stats to show
		if (stats.length === 0) {
			this._renderPassiveDefenses(container);
			return;
		}

		const statsContainer = e_({tag: "div", clazz: "charsheet__calculated-stats mb-2"});
		statsContainer.append(e_({outer: `<div class="ve-small ve-muted mb-1"><strong>Class Statistics</strong></div>`}));

		const statsGrid = e_({tag: "div", clazz: "charsheet__stats-grid"});
		stats.forEach(stat => {
			statsGrid.append(e_({outer: `
				<div class="charsheet__stat-item" title="${stat.title}">
					<span class="charsheet__calc-stat-label">${stat.label}:</span>
					<span class="charsheet__calc-stat-value">${stat.value}</span>
				</div>
			`}));
		});

		statsContainer.append(statsGrid);
		container.append(statsContainer);

		this._renderPassiveDefenses(container);
	}

	/**
	 * Render a "Passive Defenses" mini-section for save-time passives like
	 * Evasion. Driven by `state.getPassiveSaveAlerts(ability)` so any future
	 * passive (Indomitable, Magic Resistance, Aura of Protection, …) shows
	 * up here as soon as it is added to the helper.
	 */
	_renderPassiveDefenses (container) {
		if (!this._state.getPassiveSaveAlerts) return;
		const seen = new Set();
		const entries = [];
		Parser.ABIL_ABVS.forEach(abl => {
			const alerts = this._state.getPassiveSaveAlerts(abl) || [];
			alerts.forEach(alert => {
				if (seen.has(alert.key)) return;
				seen.add(alert.key);
				entries.push({...alert, ability: abl});
			});
		});
		if (entries.length === 0) return;

		const wrap = e_({tag: "div", clazz: "charsheet__calculated-stats mb-2"});
		wrap.append(e_({outer: `<div class="ve-small ve-muted mb-1"><strong>Passive Defenses</strong></div>`}));

		const grid = e_({tag: "div", clazz: "charsheet__stats-grid"});
		entries.forEach(entry => {
			const ablLabel = Parser.attAbvToFull(entry.ability);
			const valueLabel = `${ablLabel} ½ → 0`;
			const title = entry.source ? `${entry.name} (${entry.source})\n${entry.summary}` : `${entry.name}\n${entry.summary}`;
			grid.append(e_({outer: `
				<div class="charsheet__stat-item" title="${title.replace(/"/g, "&quot;")}">
					<span class="charsheet__calc-stat-label">⚡ ${entry.name}:</span>
					<span class="charsheet__calc-stat-value">${valueLabel}</span>
				</div>
			`}));
		});

		wrap.append(grid);
		container.append(wrap);
	}

	/**
	 * Get a human-readable name for optional feature types
	 */
	_getOptionalFeatureGroupName (featureTypes) {
		if (!featureTypes?.length) return "Other Features";

		// Map of feature type codes to human-readable names
		const typeNames = {
			"EI": "Eldritch Invocations",
			"MM": "Metamagic Options",
			"MV:B": "Battle Master Maneuvers",
			"MV:C2-UA": "Cavalier Maneuvers",
			"AS:V1-UA": "Arcane Shot Options",
			"AS:V2-UA": "Arcane Shot Options",
			"AS": "Arcane Shot Options",
			"OTH": "Other Options",
			"ED": "Elemental Disciplines",
			"PB": "Pact Boons",
			"AI": "Artificer Infusions",
			"FS:F": "Fighter Fighting Styles",
			"FS:P": "Paladin Fighting Styles",
			"FS:R": "Ranger Fighting Styles",
			"FS:B": "Bard Fighting Styles",
			"RN": "Rune Knight Runes",
			"AF": "Alchemist Formulas",
			"DW:C": "Dreamwalker Core Abilities",
			"DW:S": "Dreamwalker Special Abilities",
			"ItdBoon": "Interdict Boons",
			"IllMastery": "Combat Masteries",
		};

		// Check for Combat Methods - use ClassUtils for tradition name
		for (const ft of featureTypes) {
			if (!ft?.startsWith?.("CTM:")) continue;
			const suffix = ft.slice(4);
			// Strip optional leading degree digit
			const tradCode = suffix.replace(/^\d/, "");
			if (tradCode) {
				return `Combat Methods: ${CharacterSheetClassUtils.getTraditionName(tradCode)}`;
			}
			// Degree-only code (e.g. "CTM:1") carries no tradition — fall back to a
			// generic label rather than leaking the raw "CTM 1" code. The grouping
			// loop derives the precise tradition name from the feature's own
			// `tradition` field; this is only a defensive fallback.
			return "Combat Methods";
		}

		// Try to find a matching name
		for (const ft of featureTypes) {
			if (typeNames[ft]) return typeNames[ft];
		}

		// Fall back to the raw type names
		return featureTypes.map(ft => ft.replace(/:/g, " ")).join(", ");
	}

	_renderFeature (feature, entries = null) {
		const isExpanded = this._expandedFeatures.has(feature.id);
		const isEfaExperimentalElixir = CharacterSheetClassUtils.isExactEfaExperimentalElixir(feature);
		const efaExperimentalElixirUi = isEfaExperimentalElixir
			? CharacterSheetEfaExperimentalElixirUi.renderFeatureStatusHtml(this._state)
			: null;
		const hasUses = feature.uses && feature.uses.max > 0;
		const relentlessRageDc = CharacterSheetState.isRelentlessRageFeature(feature)
			? this._state.getZeroHpInterventions().find(it => it.id === "relentlessRage")?.dc
			: null;
		// (R21) Classified limited-use abilities (e.g. Healing Hands, Guided Strike, Forked
		// Tongue) get a working Use button here even when they carry no `uses` pool of their
		// own (Guided Strike spends Channel Divinity; Forked Tongue opens the swap modal).
		// This features-area button is the single canonical "use this ability" path.
		const abilityEntry = this._page?._getActivatableAbilityForFeature?.(feature, entries) || null;
		const isAbility = !!abilityEntry;
		const featureUtility = CharacterSheetState.getFeatureInteractionDescriptor?.(feature)?.utilityAction || null;
		const featureUtilityLabel = CharacterSheetState.getFeatureInteractionDescriptor?.(feature)?.utilityLabel || "Resolve";
		// (R21 #14) An interdict boon that is already running is managed from the active-states
		// "Currently Active" section (turn it off there); don't offer a second invoke here that
		// would double-spend a seal. Limited abilities stay re-usable.
		const isActiveBoon = !!abilityEntry?.isActive && CharacterSheetState.isInterdictBoonEntry?.(abilityEntry);
		// (R22 #4/#5/#6) Interdiction-managed features (Baleful Interdict, Charm Enemy, and the
		// durational boons) and redundant "<X> Improvement" passive riders must NOT carry a
		// features-area Use button — even though several still own a spurious `uses` pool.
		// Baleful Interdict is driven from the Combat → Interdiction panel display; Charm Enemy
		// and the boons are invoked from that same panel (#5/#6); the Improvement riders are
		// passive and not usable at all. Suppress the button here generically.
		const allFeaturesForUse = this._state.getFeatures?.() || [];
		const isHiddenAbilitySurface = CharacterSheetState.isHiddenFromGenericAbilitySurfaces?.(feature, allFeaturesForUse);
		const showUseBtn = (hasUses || isAbility) && !isActiveBoon && !isHiddenAbilitySurface && !feature.inactiveReason;

		// Feature name hover link — delegate to the single centralised builder on
		// the page so every feature type (class/subclass, species, background,
		// optional features/combat methods, and inline feature-options like TGTT
		// Specialties) resolves consistently and never 404s on a missing hash.
		let featureNameHtml = feature.name;
		if (this._page?._getFeatureHoverLink) {
			try {
				featureNameHtml = this._page._getFeatureHoverLink(feature) || feature.name;
			} catch (e) {
				// eslint-disable-next-line no-console
				console.error("[CharSheet Features] Error creating feature link:", e);
				featureNameHtml = feature.name;
			}
		}

		// Get description - look it up if not stored
		const description = this._getFeatureDescription(feature) || "<em class='ve-muted'>No description available</em>";

		// Computed effect label (R20 #15/#16): surface level/PB/DC-resolved numbers for
		// Interdict Boons and calc-only Illrigger specialties that the static description
		// cannot show (e.g. Soul Eater → "Temp HP 13", Hellish Avenger → "+1d8 fire").
		let derivedEffectBadge = "";
		let derivedEffectRow = "";
		const effectSummary = (!feature.inactiveReason && this._state.getFeatureEffectSummary?.(feature)) || "";
		if (effectSummary) {
			derivedEffectBadge = `<span class="badge badge-outline-success" title="Computed effect">${effectSummary}</span>`;
			derivedEffectRow = `<div class="ve-small mb-1"><span class="ve-muted">Effect:</span> <strong>${effectSummary}</strong></div>`;
		}
		const provenanceBadge = feature.provenanceSources?.length
			? `<span class="badge badge-outline-info" title="${feature.provenanceSources.map(it => `${it.feature} (level ${it.level})`).join("; ")}">${feature.provenanceSources.length} grants</span>`
			: feature.inactiveReason
				? `<span class="badge badge-outline-info" title="${CharacterSheetModal._escapeHtml(feature.inactiveReason)}">Superseded</span>`
				: "";

		// Combat-method attribution badge (tradition + focus gate). Surfaced for combat-method
		// features — especially auto-granted ones (Singular Focus / Groundshatter) that would
		// otherwise render with no indication of their tradition or the focus they require.
		let combatMethodBadge = "";
		if (CharacterSheetClassUtils.isCombatMethod(feature)) {
			const tradName = CharacterSheetClassUtils.getMethodTraditionName?.(feature);
			if (tradName) combatMethodBadge += `<span class="badge badge-outline-info" title="Combat tradition">⚔️ ${tradName}</span>`;
			if (feature.requiresFocus) {
				const focusLabel = feature.requiresFocus.charAt(0).toUpperCase() + feature.requiresFocus.slice(1);
				const inFocus = this._state.getPrimalFocusMode?.() === feature.requiresFocus;
				combatMethodBadge += `<span class="badge ${inFocus ? "badge-success" : "badge-secondary"}" title="Usable only while in ${focusLabel} focus">${feature.requiresFocus === "predator" ? "🎯" : "🛡️"} ${focusLabel} only</span>`;
			}
		}

		// Check if this is the Primal Focus feature (TGTT Ranger)
		const isPrimalFocus = feature.name === "Primal Focus" && feature.classSource === "TGTT";
		let primalFocusHtml = "";
		// Badge fragments shown in the feature header (computed alongside the controls below)
		let primalFocusSwitchesBadge = "";
		let primalFocusDodgeBadge = "";
		if (isPrimalFocus && this._state.hasPrimalFocus?.()) {
			const calcs = this._state.getFeatureCalculations?.() || {};
			const currentMode = this._state.getPrimalFocusMode?.() || "predator";
			const isPrey = currentMode === "prey";

			// --- Focus Switches (always available) ---
			const switchesRemaining = this._state.getFocusSwitchesRemaining?.() ?? 0;
			const isUnlimitedSwitches = switchesRemaining === "Unlimited" || calcs.focusSwitchesMax === "Unlimited";
			const switchesMax = calcs.focusSwitchesMaxNum ?? calcs.focusSwitchesMax ?? 1;
			const switchText = isUnlimitedSwitches ? "Unlimited" : `${switchesRemaining} remaining`;
			const switchesBadgeText = isUnlimitedSwitches ? "∞" : `${switchesRemaining}/${switchesMax}`;

			// --- Hunter's Dodge (Prey focus only) ---
			const dodgeRemaining = this._state.getHuntersDodgeRemaining?.() ?? 0;
			const dodgeMax = calcs.huntersDodgeUses ?? 0;

			// Header badges
			primalFocusSwitchesBadge = `<span class="badge badge-secondary" title="Focus Switches remaining (per long rest)">🔄 ${switchesBadgeText}</span>`;
			if (isPrey) {
				primalFocusDodgeBadge = `<span class="badge ${dodgeRemaining > 0 ? "badge-info" : "badge-danger"}" title="Hunter's Dodge uses remaining (per long rest)">🛡️ ${dodgeRemaining}/${dodgeMax}</span>`;
			}

			const dodgeRowHtml = isPrey ? `
					<div class="ve-flex-v-center gap-2 mb-2">
						<em class="ve-muted">${CharacterSheetClassUtils.buildInlineEntriesHoverLink?.("Hunter's Dodge", "Hunter's Dodge", [CharacterSheetClassUtils.getHuntersDodgeNote?.()]) || "Hunter's Dodge"}: ${dodgeRemaining}/${dodgeMax} remaining</em>
						<button class="ve-btn ve-btn-xs ve-btn-info charsheet__hunters-dodge-use" ${dodgeRemaining > 0 ? "" : "disabled"} title="Use Hunter's Dodge">Use</button>
					</div>
				` : "";

			// --- Mode abilities (usable controls + passive reminders for the current focus) ---
			// Declarative, gated by the unlocked Primal Focus upgrades (levels 6/10/14).
			const modeAbilities = CharacterSheetClassUtils.getPrimalFocusModeAbilities?.(currentMode, {
				upgrade1: !!calcs.primalFocusUpgrade1,
				upgrade2: !!calcs.primalFocusUpgrade2,
				upgrade3: !!calcs.primalFocusUpgrade3,
			}) || [];
			const actionIcon = (actionType) => {
				if (actionType === "bonus") return "⚡ Bonus";
				if (actionType === "action") return "⚔️ Action";
				if (actionType === "reaction") return "🔄 Reaction";
				return "";
			};
			const quarryDesignated = !!this._state.getFocusedQuarry?.();
			const abilityRowsHtml = modeAbilities
				// Methods live in the Combat Methods section and applied-elsewhere passives
				// (e.g. Pursuit's speed) are already shown on other panels — keep them out
				// of this control/reminder list generically (by kind/flag, not by name).
				// The shared predicate also excludes dedicated-row abilities (Hunter's
				// Dodge has its own use-counter row above) so they're never double-listed.
				.filter(a => CharacterSheetClassUtils.isPrimalFocusAbilityRowEligible?.(a))
				.map(a => {
					const kindBadge = a.kind === "usable"
						? `<span class="badge badge-outline-primary" title="${actionIcon(a.actionType)}">${actionIcon(a.actionType) || "Usable"}</span>`
						: `<span class="badge badge-outline-secondary" title="Always-on passive">✦ Passive</span>`;
					const quarryBtn = a.name === "Focused Quarry"
						? `<button class="ve-btn ve-btn-xxs ${quarryDesignated ? "ve-btn-warning" : "ve-btn-outline-danger"} charsheet__focused-quarry-toggle ml-1" title="${quarryDesignated ? "Clear your designated Quarry" : "Mark that you have designated a Quarry"}">${quarryDesignated ? "Clear Quarry" : "Designate Quarry"}</button>`
						: "";
					return `
						<div class="ve-flex-v-center gap-2 mb-1" style="flex-wrap: wrap;">
							${kindBadge}
							<strong class="ve-small">${a.name}</strong>
							${quarryBtn}
							<span class="ve-muted ve-small" style="flex-basis: 100%;">${a.note}</span>
						</div>
					`;
				}).join("");
			const abilitiesSectionHtml = abilityRowsHtml ? `
					<div class="charsheet__primal-focus-abilities mt-2 pt-2" style="border-top: 1px dashed var(--bs-border-color, #dee2e6);">
						<em class="ve-muted ve-small">${currentMode === "predator" ? "🎯 Predator" : "🛡️ Prey"} abilities:</em>
						${abilityRowsHtml}
					</div>
				` : "";

			primalFocusHtml = `
				<div class="charsheet__primal-focus-controls mt-2 p-2" style="background: var(--bs-body-bg-alt, #f8f9fa); border-radius: 8px; border: 1px solid var(--bs-border-color, #dee2e6);">
					<div class="ve-flex-v-center gap-2 mb-2">
						<strong>Current Focus:</strong>
						<span class="badge ${currentMode === "predator" ? "badge-danger" : "badge-info"}" style="font-size: 1em; padding: 5px 10px;">
							${currentMode === "predator" ? "🎯 Predator" : "🛡️ Prey"}
						</span>
					</div>
					<div class="ve-flex-v-center gap-2 mb-2">
						<em class="ve-muted">Focus Switches: ${switchText}</em>
					</div>
					${dodgeRowHtml}
					<div class="ve-flex gap-2">
						<button class="ve-btn ve-btn-sm ${currentMode === "predator" ? "ve-btn-danger" : "ve-btn-outline-danger"} charsheet__primal-focus-btn" data-mode="predator" ${currentMode === "predator" ? "disabled" : ""}>
							🎯 Predator
						</button>
						<button class="ve-btn ve-btn-sm ${currentMode === "prey" ? "ve-btn-info" : "ve-btn-outline-info"} charsheet__primal-focus-btn" data-mode="prey" ${currentMode === "prey" ? "disabled" : ""}>
							🛡️ Prey
						</button>
					</div>
					${abilitiesSectionHtml}
				</div>
			`;
		}

		// Check if this is the Hunter's Prey feature (Ranger Hunter subclass)
		const isHuntersPrey = (feature.name || "").replace(/[’']/g, "'").toLowerCase() === "hunter's prey"
			&& !!this._state.hasHuntersPrey?.();
		let huntersPreyHtml = "";
		let huntersPreyBadge = "";
		if (isHuntersPrey) {
			const options = this._state.getHuntersPreyOptions?.() || [];
			const currentOption = this._state.getHuntersPreyOption?.() || "colossus";
			const currentName = options.find(o => o.id === currentOption)?.name || "Colossus Slayer";

			huntersPreyBadge = `<span class="badge badge-info" title="Active Hunter's Prey option">🏹 ${currentName}</span>`;

			const optionsListHtml = options.map(o => `
						<span class="badge ${o.id === currentOption ? "badge-info" : "badge-secondary"}" style="font-size: 0.95em; padding: 4px 8px;">
							${o.id === currentOption ? "✓ " : ""}${o.name}
						</span>
					`).join("");

			huntersPreyHtml = `
				<div class="charsheet__hunters-prey-controls mt-2 p-2" style="background: var(--bs-body-bg-alt, #f8f9fa); border-radius: 8px; border: 1px solid var(--bs-border-color, #dee2e6);">
					<div class="ve-flex-v-center gap-2 mb-2">
						<strong>Active Option:</strong>
						<span class="badge badge-info" style="font-size: 1em; padding: 5px 10px;">🏹 ${currentName}</span>
					</div>
					<div class="ve-flex-wrap gap-2 mb-1">
						${optionsListHtml}
					</div>
					<em class="ve-muted ve-small">Swap on a short or long rest.</em>
				</div>
			`;
		}

		// Intransigent (Hellspeaker L11) ally chooser. The charmed-immunity aura can be
		// EXTENDED to creatures of your choice within 10 ft while you are conscious. S-B owns
		// the immunity mechanics, the getIntransigentAllyCount/setIntransigentAllyCount state
		// API, and the feature-effect summary; this is purely the interactive control that
		// reads/writes that count and re-renders so the Effect line reflects it. Feature-detect
		// the API so the control only appears once those mechanics are present.
		const intransigentCalcs = this._state.getFeatureCalculations?.() || {};
		// The feature text — "You and each creature of your choice within 10 feet of you
		// are immune to the charmed condition while you are conscious" — sets no upper
		// limit on how many creatures you protect, so the chooser must not imply a hard
		// cap. We keep a generous sanity bound for the numeric input while signalling that
		// the choice is unlimited.
		const intransigentMax = 99;
		const isIntransigent = (feature.name || "").trim().toLowerCase() === "intransigent"
			&& !!intransigentCalcs.hasIntransigent
			&& typeof this._state.getIntransigentAllyCount === "function"
			&& typeof this._state.setIntransigentAllyCount === "function";
		let intransigentHtml = "";
		let intransigentBadge = "";
		if (isIntransigent) {
			const intransigentRange = intransigentCalcs.intransigentRange || 10;
			const allyCount = Math.max(0, Math.min(intransigentMax, Number(this._state.getIntransigentAllyCount()) || 0));
			const allyNoun = allyCount === 1 ? "ally" : "allies";
			const hasAllies = allyCount > 0;
			// The hero status badge reads the two states at a glance and is the primary
			// signifier that this immunity is NOT self-only: at zero it states plainly that
			// "Only you are immune" (with the gold "extend" accent + an explicit call-to-action
			// below), and once allies are chosen it flips to the emerald "active" accent and
			// confirms "You + N chosen allies …". Both halves spell out the "while conscious"
			// gate (R23 #11) so the player never has to hunt for it.
			const statusHead = hasAllies
				? `You + ${allyCount} chosen ${allyNoun} within ${intransigentRange} ft are immune to charmed`
				: `Only you are immune to charmed`;
			const statusModifier = hasAllies ? "charsheet__intransigent-live--active" : "charsheet__intransigent-live--extend";
			// At zero, lead the extend section with a call-to-action so the affordance is
			// advertised BEFORE the player has chosen anyone; once extended it confirms the
			// share is live. The feature sets no upper limit on who you protect.
			const extendHint = hasAllies
				? `Your charmed immunity is shared with ${allyCount} ${allyNoun} of your choice within ${intransigentRange} ft. Adjust the count below — no fixed limit.`
				: `You can <strong>share this immunity</strong> with creatures of your choice within ${intransigentRange} ft. You haven't extended it to anyone yet — add allies below (no fixed limit).`;
			intransigentHtml = `
				<div class="charsheet__intransigent-controls mt-2 p-2">
					<div class="charsheet__intransigent-live ${statusModifier} charsheet__intransigent-status mb-2" aria-live="polite">
						<span class="charsheet__intransigent-status-icon">🛡️</span>
						<span class="charsheet__intransigent-status-text">
							<span class="charsheet__intransigent-status-head">${statusHead}</span>
							<span class="charsheet__intransigent-status-sub">while you are conscious</span>
						</span>
					</div>
					<div class="charsheet__intransigent-extend">
						<div class="charsheet__intransigent-title">➕ Extend immunity to allies</div>
						<div class="charsheet__intransigent-extend-hint ve-small mb-1">${extendHint}</div>
						<div class="charsheet__intransigent-stepper charsheet__intransigent-row ve-flex-v-center gap-2 mb-1">
							<label class="charsheet__intransigent-label mb-0">Creatures you choose to protect:</label>
							<button type="button" class="ve-btn ve-btn-xs ve-btn-default charsheet__intransigent-step" data-step="-1" title="Protect one fewer ally" aria-label="Protect one fewer ally">−</button>
							<input type="number" class="ve-form-control charsheet__intransigent-ally-count" min="0" max="${intransigentMax}" step="1" value="${allyCount}" title="Number of creatures of your choice within ${intransigentRange} ft that you currently extend your charmed immunity to (while conscious). The feature sets no upper limit." aria-label="Allies your charmed immunity extends to">
							<button type="button" class="ve-btn ve-btn-xs ve-btn-primary charsheet__intransigent-step" data-step="1" title="Extend immunity to one more ally" aria-label="Extend immunity to one more ally">➕ Add ally</button>
							<span class="ve-muted ve-small">within ${intransigentRange} ft (no fixed limit)</span>
						</div>
					</div>
				</div>
			`;
			// (R27 #3) The status badge above lives in the feature BODY, which is collapsed
			// by default — so on the un-expanded card there was no signal at all that this
			// immunity can extend to allies. Surface a compact header badge (visible while
			// collapsed) that flips gold→emerald and states the live share at a glance,
			// pointing the player at the in-body chooser.
			const badgeClass = hasAllies ? "badge-success" : "badge-warning";
			const badgeText = hasAllies
				? `🛡️ Charmed-immune: You + ${allyCount} ${allyNoun}`
				: `🛡️ Charmed-immune (extendable)`;
			const badgeTitle = hasAllies
				? `You and ${allyCount} chosen ${allyNoun} within ${intransigentRange} ft are immune to the charmed condition while you are conscious. Expand this feature to adjust who you protect.`
				: `Only you are immune to charmed while conscious — but you can extend it to creatures of your choice within ${intransigentRange} ft. Expand this feature to choose allies.`;
			intransigentBadge = `<span class="badge ${badgeClass}" title="${badgeTitle.replace(/"/g, "&quot;")}">${badgeText}</span>`;
		}

		let wizardCapstoneHtml = "";
		const normalizedFeatureName = (feature.name || "").toLowerCase();
		if (normalizedFeatureName === "spell mastery") {
			const spells = this._state.getSpellMasterySpells?.() || [];
			const isXphb = this._state.isXphbWizard?.();
			wizardCapstoneHtml = `
				<div class="ve-flex-v-center ve-flex-wrap gap-2 mb-2">
					<strong>Mastered:</strong>
					${spells.length ? spells.map(spell => `<span class="badge badge-success">${spell.name} (L${spell.level})</span>`).join(" ") : `<span class="ve-muted">Not selected</span>`}
					<button class="ve-btn ve-btn-xs ve-btn-default charsheet__feature-wizard-capstone" data-feature="mastery" ${isXphb && spells.length === 2 ? "disabled" : ""}>${spells.length === 2 ? "Change" : "Choose"}</button>
					<span class="ve-muted ve-small">${isXphb ? "Changes when you finish a Long Rest." : "Changes after 8 hours of study."}</span>
				</div>`;
		} else if (normalizedFeatureName === "signature spells") {
			const spells = this._state.getSignatureSpells?.() || [];
			wizardCapstoneHtml = `
				<div class="ve-flex-v-center ve-flex-wrap gap-2 mb-2">
					<strong>Signature:</strong>
					${spells.length ? spells.map(spell => `<span class="badge badge-info">${spell.name} (${spell.usesCurrent}/${spell.usesMax})</span>`).join(" ") : `<span class="ve-muted">Not selected</span>`}
					${spells.length !== 2 ? `<button class="ve-btn ve-btn-xs ve-btn-default charsheet__feature-wizard-capstone" data-feature="signature">Choose</button>` : ""}
				</div>`;
		}

		const featureEl = e_({outer: `
			<div class="charsheet__feature" data-feature-id="${feature.id}">
				<div class="charsheet__feature-header">
					<button type="button" class="charsheet__feature-toggle glyphicon ${isExpanded ? "glyphicon-chevron-down" : "glyphicon-chevron-right"}" aria-expanded="${isExpanded}"></button>
					<span class="charsheet__feature-name">${featureNameHtml}</span>
					${feature.level ? `<span class="badge badge-secondary">Lvl ${feature.level}</span>` : ""}
					${hasUses ? `<span class="badge badge-info charsheet__feature-uses">${feature.uses.current}/${feature.uses.max}</span>` : ""}
					${relentlessRageDc != null ? `<span class="badge badge-info" title="Resets to DC 10 after a short or long rest">Next save DC ${relentlessRageDc}</span>` : ""}
					${isPrimalFocus && this._state.hasPrimalFocus?.() ? `<span class="badge ${this._state.getPrimalFocusMode?.() === "predator" ? "badge-danger" : "badge-info"}">${this._state.getPrimalFocusMode?.() === "predator" ? "🎯" : "🛡️"} ${(this._state.getPrimalFocusMode?.() || "predator").toTitleCase()}</span>` : ""}
					${primalFocusSwitchesBadge}
					${primalFocusDodgeBadge}
					${huntersPreyBadge}
					${combatMethodBadge}
					${derivedEffectBadge}
					${provenanceBadge}
					${intransigentBadge}
					${efaExperimentalElixirUi?.headerHtml || ""}
					<div class="charsheet__feature-actions">
						${efaExperimentalElixirUi?.actionHtml || ""}
						${featureUtility ? `<button class="ve-btn ve-btn-xs ve-btn-info charsheet__feature-utility" data-utility="${featureUtility}">${featureUtilityLabel}</button>` : ""}
						${showUseBtn ? `<button class="ve-btn ve-btn-xs ve-btn-primary charsheet__feature-use" title="${isAbility ? "Use this ability" : "Use Feature"}" ${this._page?._canUseFeature?.(feature, abilityEntry) === false ? "disabled" : ""}>Use</button>` : ""}
						<button class="ve-btn ve-btn-xs ${this._state.getFeatureNote?.(feature.id) ? "ve-btn-warning" : "ve-btn-default"} charsheet__feature-note" title="${this._state.getFeatureNote?.(feature.id) ? "Edit Note" : "Add Note"}">
							<span class="glyphicon glyphicon-comment"></span>
						</button>
						<button class="ve-btn ve-btn-xs ve-btn-danger charsheet__feature-remove" title="Remove">
							<span class="glyphicon glyphicon-trash"></span>
						</button>
					</div>
				</div>
				${efaExperimentalElixirUi ? `<div class="charsheet__efa-elixir-feature-status">${efaExperimentalElixirUi.reasonHtml}</div>` : ""}
				<div class="charsheet__feature-body" style="display: ${isExpanded ? "block" : "none"};">
					${wizardCapstoneHtml}
					${primalFocusHtml}
					${huntersPreyHtml}
					${intransigentHtml}
					${derivedEffectRow}
					${description}
				</div>
			</div>
		`});
		this._prepareFeatureDisclosure(featureEl, {id: `charsheet-feature-body-${feature.id}`, name: feature.name});
		featureEl.querySelector(".charsheet__feature-utility")?.addEventListener("click", evt => {
			evt.stopPropagation();
			if (featureUtility === "magicalAging") this._page?._pResolveMagicalAging?.(feature);
		});
		featureEl.querySelector(".charsheet__efa-elixir-create")?.addEventListener("click", evt => {
			evt.stopPropagation();
			CharacterSheetEfaExperimentalElixirUi.pShowCreateModal({
				state: this._state,
				page: this._page,
			});
		});

		// Add Primal Focus switch button handlers
		if (isPrimalFocus) {
			featureEl.querySelectorAll(".charsheet__primal-focus-btn").forEach(btn => {
				btn.addEventListener("click", () => {
					const targetMode = btn.dataset.mode;
					const currentMode = this._state.getPrimalFocusMode?.();

					if (targetMode === currentMode) return;

					// Try to switch
					const success = this._state.switchPrimalFocus?.();
					if (success) {
						// Re-render features to update UI
						this._page._features?.render?.();
						JqueryUtil.doToast({type: "success", content: `Switched to ${targetMode.toTitleCase()} Focus`});
					} else {
						JqueryUtil.doToast({type: "warning", content: "No focus switches remaining! Rest to regain switches."});
					}
				});
			});

			// Hunter's Dodge (Prey focus) use button
			featureEl.querySelector(".charsheet__hunters-dodge-use")?.addEventListener("click", () => {
				const success = this._state.useHuntersDodge?.();
				if (success) {
					this._page._features?.render?.();
					JqueryUtil.doToast({type: "success", content: "Used Hunter's Dodge"});
				} else {
					JqueryUtil.doToast({type: "warning", content: "No Hunter's Dodge uses remaining! Rest to regain uses."});
				}
			});

			// Focused Quarry (Predator focus) designate / clear toggle. We track a simple
			// "designated" marker so the player has a visible reminder of whether their
			// once-per-turn Quarry rider is active; the rider itself is applied in combat.
			featureEl.querySelector(".charsheet__focused-quarry-toggle")?.addEventListener("click", () => {
				const isDesignated = !!this._state.getFocusedQuarry?.();
				this._state.setFocusedQuarry?.(isDesignated ? null : "designated");
				this._page.saveCharacter?.();
				this._page._features?.render?.();
				JqueryUtil.doToast({type: "success", content: isDesignated ? "Cleared Focused Quarry" : "Designated a Focused Quarry"});
			});
		}

		// Intransigent ally-count controls — commit on change (blur/enter) for the input, plus
		// the ➕/− stepper buttons that nudge the count by one. All paths clamp, persist, and
		// re-render so the status badge + the feature's Effect summary update to the new count.
		if (isIntransigent) {
			const input = featureEl.querySelector(".charsheet__intransigent-ally-count");
			const commit = (n) => {
				if (!Number.isFinite(n) || n < 0) n = 0;
				if (n > intransigentMax) n = intransigentMax;
				this._state.setIntransigentAllyCount(n);
				this._page.saveCharacter?.();
				this._page._features?.render?.();
			};
			input?.addEventListener("change", () => commit(parseInt(input.value, 10)));
			featureEl.querySelectorAll(".charsheet__intransigent-step").forEach(btn => {
				btn.addEventListener("click", () => {
					const step = parseInt(btn.dataset.step, 10) || 0;
					const current = Math.max(0, Math.min(intransigentMax, Number(this._state.getIntransigentAllyCount()) || 0));
					commit(current + step);
				});
			});
		}

		// Star (favourite) toggle — appended to the feature's action area so users
		// can pin features to the Overview Favourites section. Optional features
		// (invocations, metamagic, combat methods, etc.) get their own type so the
		// favourites resolver can route them to the right hover page.
		if (typeof this._page?._renderFavouriteStar === "function") {
			const favType = feature.featureType === "Optional Feature" ? "optionalFeature" : "feature";
			const star = this._page._renderFavouriteStar(favType, feature, {onToggle: () => this.render?.()});
			if (star) {
				const actions = featureEl.querySelector(".charsheet__feature-actions");
				if (actions) actions.append(star);
			}
		}

		return featureEl;
	}

	_renderFeats () {
		const container = document.getElementById("charsheet-feats") || document.getElementById("charsheet-feats-list");
		if (!container) return;

		container.innerHTML = "";

		const feats = this._state.getFeats();

		if (!feats.length) {
			container.append(e_({outer: `<div class="ve-muted ve-text-center py-2">No feats selected</div>`}));
			return;
		}

		feats.forEach(feat => {
			const isExpanded = this._expandedFeatures.has(`feat-${feat.id}`);

			// Create hover link for feat name
			let featNameHtml = feat.name;
			if (this._page?.getHoverLink && feat.source) {
				try {
					featNameHtml = this._page.getHoverLink(UrlUtil.PG_FEATS, feat.name, feat.source);
				} catch (e) {
					// Fall back to plain name
				}
			}

			// Get description - look it up if not stored
			const description = feat.description || this._getFeatDescription(feat) || "<em class='ve-muted'>No description available</em>";

			// (R37 #8) Activatable feats (Inspiring Leader) surface a Use button on their card
			// that spends a per-rest use and applies the effect. Generic by feature flag: any
			// feat the page exposes an Inspiring-Leader-style handler for + that carries uses.
			const isActivatableFeat = /^inspiring leader$/i.test(feat.name || "") && feat.uses;
			const featUsesStr = isActivatableFeat
				? `<span class="ve-muted ml-2 ve-small charsheet__feat-uses">(${feat.uses.current}/${feat.uses.max})</span>`
				: "";
			const featActivateBtn = isActivatableFeat
				? `<button class="ve-btn ve-btn-xs ve-btn-primary charsheet__feat-activate" title="Use ${feat.name}" ${feat.uses.current > 0 ? "" : "disabled"}>Use</button>`
				: "";

			const featEl = e_({outer: `
				<div class="charsheet__feat charsheet__feature" data-feat-id="${feat.id}">
					<div class="charsheet__feat-header charsheet__feature-header">
						<button type="button" class="charsheet__feature-toggle glyphicon ${isExpanded ? "glyphicon-chevron-down" : "glyphicon-chevron-right"}" aria-expanded="${isExpanded}"></button>
						<span class="charsheet__feat-name charsheet__feature-name">${featNameHtml}</span>
						${featUsesStr}
						<div class="charsheet__feature-actions">
							${featActivateBtn}
							<button class="ve-btn ve-btn-xs ${this._state.getFeatNote?.(feat.id) ? "ve-btn-warning" : "ve-btn-default"} charsheet__feat-note" title="${this._state.getFeatNote?.(feat.id) ? "Edit Note" : "Add Note"}">
								<span class="glyphicon glyphicon-comment"></span>
							</button>
							<button class="ve-btn ve-btn-xs ve-btn-danger charsheet__feat-remove" data-feat-id="${feat.id}">
								<span class="glyphicon glyphicon-trash"></span>
							</button>
						</div>
					</div>
					<div class="charsheet__feat-body charsheet__feature-body" style="display: ${isExpanded ? "block" : "none"};">
						${description}
						${feat.choices ? `<div class="charsheet__feat-choices ve-small ve-muted mt-1" style="border-top: 1px solid var(--rgb-border-grey, #ddd); padding-top: 4px;">Chose: ${this._formatFeatChoices(feat.choices)}</div>` : ""}
					</div>
				</div>
			`});
			this._prepareFeatureDisclosure(featEl, {id: `charsheet-feat-body-${feat.id}`, name: feat.name});

			const activateBtnEl = featEl.querySelector(".charsheet__feat-activate");
			if (activateBtnEl) {
				activateBtnEl.addEventListener("click", (e) => {
					e.stopPropagation();
					Promise.resolve(this._page?._pUseInspiringLeader?.(feat)).catch(err => {
						// eslint-disable-next-line no-console
						console.error("[CharSheet Features] Error using Inspiring Leader:", err);
					});
				});
			}

			featEl.querySelector(".charsheet__feat-remove").addEventListener("click", (e) => {
				e.stopPropagation();
				this._state.removeFeat(feat.id);
				this.render();
				this._refreshFeatDependentSections();
				this._page.saveCharacter();
			});

			// Star (favourite) toggle for feats
			if (typeof this._page?._renderFavouriteStar === "function") {
				const star = this._page._renderFavouriteStar("feat", feat, {onToggle: () => this.render?.()});
				if (star) {
					const actions = featEl.querySelector(".charsheet__feature-actions");
					if (actions) actions.append(star);
				}
			}

			container.append(featEl);
		});
	}

	_renderResources () {
		const container = document.getElementById("charsheet-resources-list");
		if (!container) return;

		container.innerHTML = "";

		const resources = this._state.getResources();
		const limitedAbilities = (this._state.getCustomAbilities?.() || []).filter(a => a.mode === "limited");

		// Check if character uses the combat methods system (has traditions or methods)
		const usesCombatSystem = this._state.usesCombatSystem?.() || false;

		if (usesCombatSystem) {
			// Ensure stamina is initialized (use public method)
			if (typeof this._state.ensureStaminaInitialized === "function") {
				this._state.ensureStaminaInitialized();
			}

			const staminaMax = this._state.getStaminaMax() || 0;
			const staminaCurrent = this._state.getStaminaCurrent() ?? staminaMax;

			if (staminaMax > 0) {
				const stamina = e_({outer: `
					<div class="charsheet__resource-row" data-resource-id="stamina" data-charsheet-status-resource="secondary" data-status-current="${staminaCurrent}" data-status-max="${staminaMax}">
						<span class="charsheet__resource-name">Stamina</span>
						<span class="charsheet__resource-recharge ve-muted ve-small ml-2">(Short)</span>
						<div class="charsheet__resource-uses ml-auto">
							<button class="ve-btn ve-btn-xs ve-btn-danger mr-2 charsheet__stamina-use-btn" ${staminaCurrent <= 0 ? "disabled" : ""}>Use</button>
							<span class="charsheet__resource-current">${staminaCurrent}</span>
							<span class="charsheet__resource-max">/ ${staminaMax}</span>
							<button class="ve-btn ve-btn-xs ve-btn-success ml-2 charsheet__stamina-restore-btn" ${staminaCurrent >= staminaMax ? "disabled" : ""}>+</button>
						</div>
					</div>
				`});

				stamina.querySelector(".charsheet__stamina-use-btn").addEventListener("click", () => this._page._pAdjustStamina(-1));
				stamina.querySelector(".charsheet__stamina-restore-btn").addEventListener("click", () => this._page._pAdjustStamina(1));

				container.append(stamina);
			}
		}

		if (!resources.length && !usesCombatSystem && !limitedAbilities.length) {
			container.append(e_({outer: `<p class="ve-muted text-center">No class resources</p>`}));
			return;
		}

		resources.forEach(resource => {
			// (R22 #4) The generic Resources panel lists true shared pools (Stamina, Ki,
			// slots). Per-ability use pools (Healing Hands, Guided Strike, …) belong with
			// their ability in the Abilities area — where the Use button actually rolls and
			// applies the effect — not as a bare decrement row here. Interdiction-managed
			// features (Baleful Interdict, Charm Enemy, boons) live in the Interdiction
			// panel, and passive "<X> Improvement" riders are not invokable at all. Skip all
			// of these so each surfaces in exactly one canonical home.
			const linkedFeature = resource.featureId
				? (this._state.getFeatures?.() || []).find(f => f.id === resource.featureId)
				: (this._state.getFeatures?.() || []).find(f => (f.name || "") === (resource.name || ""));
			if (linkedFeature) {
				const activationInfo = CharacterSheetState.detectActivatableFeature?.(linkedFeature);
				const isAbility = CharacterSheetState.isActivatableAbilityEntry?.({
					feature: linkedFeature,
					activationInfo,
					interactionMode: activationInfo?.interactionMode,
				});
				if (isAbility || CharacterSheetState.isHiddenFromGenericAbilitySurfaces?.(linkedFeature, this._state.getFeatures?.() || [])) return;
			}

			const triggerMeta = resource.triggeredDiePool
				? `${resource.triggeredDiePool.die} • Triggered • ${resource.actionLabel || "No action"}${resource.triggeredDiePool.oncePerTurn ? " • 1/turn" : ""}`
				: "";
			const useControl = resource.contextualOnly
				? `<span class="ve-muted ve-small mr-2" title="Spend this resource when an eligible roll triggers it.">Use on trigger</span>`
				: `<button class="ve-btn ve-btn-xs ve-btn-danger mr-2 charsheet__resource-use-btn" ${resource.current <= 0 ? "disabled" : ""}>Use</button>`;
			const row = e_({outer: `
				<div class="charsheet__resource-row" data-resource-id="${resource.id}" data-charsheet-status-resource="secondary" data-status-current="${resource.current}" data-status-max="${resource.max}">
					<span class="charsheet__resource-name">${resource.name}</span>
					<span class="charsheet__resource-recharge ve-muted ve-small ml-2">(${resource.recharge === "short" ? "Short" : "Long"})</span>
					${triggerMeta ? `<span class="ve-muted ve-small ml-2">${triggerMeta}</span>` : ""}
					<div class="charsheet__resource-uses ml-auto">
						${useControl}
						<span class="charsheet__resource-current">${resource.current}</span>
						<span class="charsheet__resource-max">/ ${resource.max}</span>
						<button class="ve-btn ve-btn-xs ve-btn-success ml-2 charsheet__resource-restore-btn" ${resource.current >= resource.max ? "disabled" : ""}>+</button>
					</div>
				</div>
			`});

			// Use button - decrease current by 1
			row.querySelector(".charsheet__resource-use-btn")?.addEventListener("click", () => {
				void this._page?._pUseResource?.(resource.id);
			});

			// Restore button - increase current by 1
			row.querySelector(".charsheet__resource-restore-btn").addEventListener("click", () => this._page._pRestoreResource(resource.id));

			container.append(row);
		});

		limitedAbilities.forEach(ability => {
			// Get the uses display (handles both self-contained and linked resources)
			const uses = this._state.getCustomAbilityUsesDisplay?.(ability.id);
			if (!uses) return;

			// Skip if this ability links to an existing resource pool (already shown above)
			if (ability.resourceSource?.type === "linked" && ability.resourceSource?.resourceId !== "stamina") {
				const linkedResource = resources.find(r => r.id === ability.resourceSource.resourceId);
				if (linkedResource) return;
			}

			const canUse = this._state.canUseCustomAbility?.(ability.id) ?? uses.current > 0;
			const canRestore = uses.current < uses.max;

			const row = e_({outer: `
				<div class="charsheet__resource-row charsheet__resource-row--custom" data-ability-id="${ability.id}">
					<span class="charsheet__resource-icon mr-1">${ability.icon || "⚡"}</span>
					<span class="charsheet__resource-name">${ability.name}</span>
					<span class="charsheet__resource-recharge ve-muted ve-small ml-2">(${uses.recharge === "short" ? "Short" : "Long"})</span>
					<div class="charsheet__resource-uses ml-auto">
						<button class="ve-btn ve-btn-xs ve-btn-danger mr-2 charsheet__ability-use-btn" ${!canUse ? "disabled" : ""}>${this._page._getLimitedAbilityUseLabel(ability)}</button>
						<span class="charsheet__resource-current">${uses.current}</span>
						<span class="charsheet__resource-max">/ ${uses.max}</span>
						<button class="ve-btn ve-btn-xs ve-btn-success ml-2 charsheet__ability-restore-btn" ${!canRestore ? "disabled" : ""}>+</button>
					</div>
				</div>
			`});

			row.querySelector(".charsheet__ability-use-btn").addEventListener("click", () => this._page._pUseLimitedAbility(ability.id));
			row.querySelector(".charsheet__ability-restore-btn").addEventListener("click", () => this._page._pUseLimitedAbility(ability.id, {restore: true}));

			container.append(row);
		});
	}

	_renderProficiencies () {
		// Armor
		const armorProfs = this._state.getArmorProficiencies();
		const armorEl = document.getElementById("charsheet-armor-proficiencies");
		if (armorEl) armorEl.textContent = armorProfs.length ? armorProfs.join(", ") : "None";

		// Weapons
		const weaponProfs = this._state.getWeaponProficiencies();
		const weaponEl = document.getElementById("charsheet-weapon-proficiencies");
		if (weaponEl) weaponEl.textContent = weaponProfs.length ? weaponProfs.join(", ") : "None";

		// Tools
		const toolProfs = this._state.getToolProficiencies();
		const toolEl = document.getElementById("charsheet-tool-proficiencies");
		if (toolEl) {
			if (toolProfs.length) {
				toolEl.innerHTML = this._renderToolProficiencies(toolProfs);
			} else {
				toolEl.textContent = "None";
			}
		}

		// Saving throws
		const saveProfs = this._state.getSaveProficiencies();
		const saveEl = document.getElementById("charsheet-save-proficiencies");
		if (saveEl) saveEl.textContent = saveProfs.length ? saveProfs.map(s => Parser.attAbvToFull(s)).join(", ") : "None";
	}

	/**
	 * Render tool proficiencies with hover links
	 */
	_renderToolProficiencies (tools) {
		return tools.map(tool => {
			// Try to create a hover link for the tool
			try {
				const toolLower = tool.toLowerCase();
				// Use {@item} tag format for proper rendering
				return Renderer.get().render(`{@item ${toolLower}}`);
			} catch (e) {
				// Fallback to plain text if hover fails
				return tool;
			}
		}).join(", ");
	}

	_renderInlineList (list) {
		return list.map(entry => {
			if (!entry) return "";
			const rendered = Renderer.get().render(entry);
			return rendered.replace(/^<p>|<\/p>$/g, "");
		}).filter(Boolean).join(", ");
	}

	_renderLanguages () {
		const languages = this._state.getLanguages();
		const langEl = document.getElementById("charsheet-languages");
		if (langEl) langEl.textContent = languages.length ? languages.join(", ") : "None";
	}

	// region Feat Choices

	_getFeatChoices (feat) {
		const choices = {skills: null, languages: null, tools: null, ability: null, expertise: null};

		const allSkillNames = this._page?.getSkillsList?.()?.map(s => s.name) || Object.keys(Parser.SKILL_TO_ATB_ABV);

		if (feat.skillProficiencies) {
			for (const sp of feat.skillProficiencies) {
				if (sp.choose) {
					choices.skills = {count: sp.choose.count || 1, from: sp.choose.from || allSkillNames};
					break;
				}
				if (sp.any) {
					choices.skills = {count: sp.any, from: allSkillNames};
					break;
				}
			}
		}

		if (feat.languageProficiencies) {
			for (const lp of feat.languageProficiencies) {
				if (lp.anyStandard) { choices.languages = {count: lp.anyStandard, type: "standard"}; break; }
				if (lp.any) { choices.languages = {count: lp.any, type: "any"}; break; }
			}
		}

		if (feat.expertise) {
			for (const exp of feat.expertise) {
				if (exp.anyProficientSkill) { choices.expertise = {count: exp.anyProficientSkill, type: "proficient"}; break; }
			}
		}

		choices.ability = CharacterSheetClassUtils.buildFeatChoicesSpec(feat).ability;

		const featOptSpecs = CharacterSheetClassUtils.getFeatOptionalFeatureChoiceSpec(feat);
		if (featOptSpecs?.length) {
			const settings = this._state.getSettings() || {};
			const showAll = settings.showAllOptFeatureVersions || false;
			const enableTgtt = !!settings.enableTgtt;
			const rawOptFeatures = this._page.filterByAllowedSources?.(this._page.getOptionalFeatures?.() || []) || [];
			const dedupedOptFeatures = CharacterSheetClassUtils.deduplicateOptFeaturesByEdition(rawOptFeatures, {showAll});
			const allOptFeatures = CharacterSheetClassUtils.filterOptFeaturesForTgttMetamagic(dedupedOptFeatures, {enableTgtt});
			const prereqContext = {
				state: this._state,
				level: this._state.getTotalLevel?.() || 0,
				classLevel: this._state.getTotalLevel?.() || 0,
				features: this._state.getFeatures?.() || [],
				feats: this._state.getFeats?.() || [],
				toolProficiencies: this._state.getToolProficiencies?.() || [],
			};
			const alreadyKnown = this._state.getFeatures?.().filter((/** @type {*} */ f) => f.featureType === "Optional Feature") || [];

			choices.optionalFeatures = featOptSpecs.map(spec => ({
				...spec,
				available: CharacterSheetClassUtils.getFeatOptionalFeatureOptions(allOptFeatures, {
					featureTypes: spec.featureTypes,
					prereqContext,
					alreadyKnown,
				}),
			}));
		}

		// Spell Scribing Adept: class choice
		if (feat.name === "Spell Scribing Adept") {
			const eligibleClasses = ["Bard", "Sorcerer", "Warlock"];
			const characterClasses = (this._state.getClasses?.() || []).map(c => c.name);
			const available = eligibleClasses.filter(c => characterClasses.includes(c));
			if (available.length > 0) choices.scribingClass = {from: available};
		}

		const hasChoices = choices.skills || choices.languages || choices.ability || choices.expertise || choices.scribingClass || choices.optionalFeatures?.length;
		return hasChoices ? choices : null;
	}

	async _pShowFeatChoicesModal (feat, choices) {
		return new Promise((resolve) => {
			const selected = {ability: null, skills: [], expertise: [], languages: [], scribingClass: null, optionalFeatures: []};
			let doClose;
			let resolved = false;

			const doResolve = (val) => {
				if (resolved) return;
				resolved = true;
				resolve(val);
			};

			const updateConfirmBtn = () => {
				let canConfirm = true;
				if (choices.ability && !CharacterSheetClassUtils.resolveFeatAbilityChoice(feat, selected, choices.ability).valid) canConfirm = false;
				if (choices.skills && selected.skills.length < choices.skills.count) canConfirm = false;
				if (choices.expertise && selected.expertise.length < choices.expertise.count) canConfirm = false;
				if (choices.languages && selected.languages.length < choices.languages.count) canConfirm = false;
				if (choices.scribingClass && !selected.scribingClass) canConfirm = false;
				if (choices.optionalFeatures?.length) {
					for (const group of choices.optionalFeatures) {
						const picked = selected.optionalFeatures.find(g => g.name === group.name && g.featureTypes.join("|") === group.featureTypes.join("|"));
						if (!picked || picked.picks.length < group.count) {
							canConfirm = false;
							break;
						}
					}
				}
				confirmBtn.disabled = !canConfirm;
			};

			const confirmBtn = e_({outer: `<button class="ve-btn ve-btn-primary" disabled>Confirm Choices</button>`});
			confirmBtn.addEventListener("click", () => { doResolve(selected); doClose(); });

			const cancelBtn = e_({outer: `<button class="ve-btn ve-btn-default mr-2">Cancel</button>`});
			cancelBtn.addEventListener("click", () => { doResolve(null); doClose(); });

			CharacterSheetModal.pGetShow({
				title: `Choices for ${feat.name}`,
				isMinHeight0: true,
				cbClose: () => doResolve(null),
			}).then(({eleModalInner: modalInner, doClose: _doClose}) => {
				doClose = _doClose;
				const content = e_({tag: "div", clazz: "p-2"});

				// Ability choices
				if (choices.ability) {
					const section = e_({outer: `<div class="mb-3"></div>`});
					CharacterSheetClassUtils.renderFeatAbilityChoices({
						feat,
						spec: choices.ability,
						choices: selected,
						container: section,
						state: this._state,
						onChange: updateConfirmBtn,
					});
					content.append(section);
				}

				// Shared render function reference for cross-section updates
				let renderExpertise = null;

				// Skill choices
				if (choices.skills) {
					const section = e_({outer: `<div class="mb-3"><label class="ve-small ve-bold">Choose ${choices.skills.count} skill${choices.skills.count > 1 ? "s" : ""}:</label></div>`});
					const grid = e_({outer: `<div class="ve-flex-wrap gap-1 mt-1"></div>`});
					const counter = e_({outer: `<div class="ve-small ve-muted mt-1">Selected: 0/${choices.skills.count}</div>`});
					const existingSkills = new Set(Object.keys(this._state.getSkillProficiencies?.() || {}));

					const renderSkills = () => {
						grid.innerHTML = "";
						choices.skills.from.forEach(skill => {
							const isKnown = existingSkills.has(skill);
							const isSelected = selected.skills.includes(skill);
							const displayName = skill.toTitleCase();
							const btn = e_({outer: `<button class="ve-btn ve-btn-xs ${isSelected ? "ve-btn-primary" : "ve-btn-default"}" ${isKnown ? "disabled title=\"Already proficient\" style=\"opacity:0.5;\"" : ""}>${displayName}${isKnown ? " ✓" : ""}</button>`});
							if (!isKnown) {
								btn.addEventListener("click", () => {
									if (isSelected) selected.skills = selected.skills.filter(s => s !== skill);
									else if (selected.skills.length < choices.skills.count) selected.skills.push(skill);
									renderSkills();
									if (renderExpertise) renderExpertise();
									updateConfirmBtn();
								});
							}
							grid.append(btn);
						});
						counter.textContent = `Selected: ${selected.skills.length}/${choices.skills.count}`;
					};
					renderSkills();
					section.append(grid, counter);
					content.append(section);
				}

				// Expertise choices
				if (choices.expertise) {
					const section = e_({outer: `<div class="mb-3"><label class="ve-small ve-bold">Choose ${choices.expertise.count} skill${choices.expertise.count > 1 ? "s" : ""} for expertise:</label></div>`});
					const grid = e_({outer: `<div class="ve-flex-wrap gap-1 mt-1"></div>`});
					const counter = e_({outer: `<div class="ve-small ve-muted mt-1">Selected: 0/${choices.expertise.count}</div>`});

					const existingProf = Object.keys(this._state.getSkillProficiencies?.() || {});
					const existingExpertise = new Set((this._state.getExpertise?.() || []).map(e => e.toLowerCase()));
					const availableForExpertise = existingProf.filter(s => !existingExpertise.has(s.toLowerCase()));

					renderExpertise = () => {
						grid.innerHTML = "";
						// Include any skills being chosen in this feat too
						const allAvailable = [...new Set([...availableForExpertise, ...selected.skills])];
						// Remove expertise selections that are no longer available
						selected.expertise = selected.expertise.filter(s => allAvailable.includes(s));
						allAvailable.forEach(skill => {
							const isSelected = selected.expertise.includes(skill);
							const displayName = skill.toTitleCase();
							const btn = e_({outer: `<button class="ve-btn ve-btn-xs ${isSelected ? "ve-btn-primary" : "ve-btn-default"}">${displayName}</button>`});
							btn.addEventListener("click", () => {
								if (isSelected) selected.expertise = selected.expertise.filter(s => s !== skill);
								else if (selected.expertise.length < choices.expertise.count) selected.expertise.push(skill);
								renderExpertise();
								updateConfirmBtn();
							});
							grid.append(btn);
						});
						counter.textContent = `Selected: ${selected.expertise.length}/${choices.expertise.count}`;
					};
					renderExpertise();
					section.append(grid, counter);
					content.append(section);
				}

				// Language choices
				if (choices.languages) {
					const section = e_({outer: `<div class="mb-3"><label class="ve-small ve-bold">Choose ${choices.languages.count} language${choices.languages.count > 1 ? "s" : ""}:</label></div>`});
					const grid = e_({outer: `<div class="ve-flex-wrap gap-1 mt-1"></div>`});
					const counter = e_({outer: `<div class="ve-small ve-muted mt-1">Selected: 0/${choices.languages.count}</div>`});

					const existingLangs = new Set((this._state.getLanguages?.() || []).map(l => l.toLowerCase()));
					const standardLangs = ["common", "dwarvish", "elvish", "giant", "gnomish", "goblin", "halfling", "orc"];
					const exoticLangs = ["abyssal", "celestial", "draconic", "deep speech", "infernal", "primordial", "sylvan", "undercommon"];
					const availableLangs = choices.languages.type === "standard" ? standardLangs : [...standardLangs, ...exoticLangs];

					const renderLangs = () => {
						grid.innerHTML = "";
						availableLangs.forEach(lang => {
							const isKnown = existingLangs.has(lang.toLowerCase());
							const isSelected = selected.languages.includes(lang);
							const btn = e_({outer: `<button class="ve-btn ve-btn-xs ${isSelected ? "ve-btn-primary" : "ve-btn-default"}" ${isKnown ? "disabled title=\"Already known\" style=\"opacity:0.5;\"" : ""}>${(/** @type {*} */ (lang)).toTitleCase()}${isKnown ? " ✓" : ""}</button>`});
							if (!isKnown) {
								btn.addEventListener("click", () => {
									if (isSelected) selected.languages = selected.languages.filter(l => l !== lang);
									else if (selected.languages.length < choices.languages.count) selected.languages.push(lang);
									renderLangs();
									updateConfirmBtn();
								});
							}
							grid.append(btn);
						});
						counter.textContent = `Selected: ${selected.languages.length}/${choices.languages.count}`;
					};
					renderLangs();
					section.append(grid, counter);
					content.append(section);
				}

				// Scribing class choice (Spell Scribing Adept)
				if (choices.scribingClass) {
					const section = e_({outer: `<div class="mb-3"><label class="ve-small ve-bold">Choose class for scribing spellbook:</label></div>`});
					const grid = e_({outer: `<div class="ve-flex-wrap gap-1 mt-1"></div>`});

					choices.scribingClass.from.forEach(cls => {
						const btn = e_({outer: `<button class="ve-btn ve-btn-xs ve-btn-default">${cls}</button>`});
						btn.addEventListener("click", () => {
							selected.scribingClass = selected.scribingClass === cls ? null : cls;
							grid.querySelectorAll(".ve-btn").forEach(el => { el.classList.remove("ve-btn-primary"); el.classList.add("ve-btn-default"); });
							if (selected.scribingClass) { btn.classList.remove("ve-btn-default"); btn.classList.add("ve-btn-primary"); }
							updateConfirmBtn();
						});
						grid.append(btn);
					});
					section.append(grid);
					content.append(section);
				}

				if (choices.optionalFeatures?.length) {
					choices.optionalFeatures.forEach(group => {
						const section = e_({outer: `<div class="mb-3"><label class="ve-small ve-bold">Choose ${group.count} ${group.name}:</label></div>`});
						const list = e_({outer: `<div class="ve-flex-col gap-1 mt-1"></div>`});
						const counter = e_({outer: `<div class="ve-small ve-muted mt-1">Selected: 0/${group.count}</div>`});

						const ensureGroup = () => {
							let existing = selected.optionalFeatures.find(g => g.name === group.name && g.featureTypes.join("|") === group.featureTypes.join("|"));
							if (!existing) {
								existing = {name: group.name, featureTypes: [...group.featureTypes], picks: []};
								selected.optionalFeatures.push(existing);
							}
							return existing;
						};

						const renderGroup = () => {
							const groupState = ensureGroup();
							list.innerHTML = "";
							group.available.forEach(opt => {
								const isSelected = groupState.picks.some(p => p.name === opt.name && p.source === opt.source);
								const disabled = !opt._selectable && !isSelected;
								const suffix = opt._alreadyKnown ? ` <span class="ve-muted">(Known${opt._repeatable ? ` x${opt._timesKnown}` : ""})</span>` : "";
								const item = e_({outer: `<label class="ve-flex-v-center mb-1 ${disabled ? "ve-muted" : ""}" style="gap:8px; cursor:${disabled ? "not-allowed" : "pointer"};"><input type="checkbox" ${isSelected ? "checked" : ""} ${disabled ? "disabled" : ""}><span>${opt.name}${suffix}</span></label>`});
								const input = item.querySelector("input");
								input?.addEventListener("change", evt => {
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
									counter.textContent = `Selected: ${groupState.picks.length}/${group.count}`;
									updateConfirmBtn();
								});
								list.append(item);
							});
							counter.textContent = `Selected: ${groupState.picks.length}/${group.count}`;
						};

						renderGroup();
						section.append(list, counter);
						content.append(section);
					});
				}

				const footer = e_({outer: `<div class="ve-flex-v-center ve-flex-h-right mt-3"></div>`});
				footer.append(cancelBtn, confirmBtn);
				content.append(footer);
				modalInner.append(content);
			});
		});
	}

	// endregion
	// #endregion

	// =====================================================================
	// #region DIVINE FAVOR (TGTT — Relationships with Deities)
	// Owned by the divine-favor worker. Pure presentation + control wiring for
	// the Features-tab panel and the Overview readout. All mechanical effects
	// live in state (`applyDivineFavorEffects`); the setters called here already
	// reconcile effects, so handlers only need to re-render dependent panels.
	// =====================================================================

	/** Subsystem is visible only for TGTT characters with a loaded god catalog. */
	_isDivineFavorEnabled () {
		const settings = this._state.getSettings?.() || {};
		if (!settings.enableTgtt) return false;
		const catalog = this._state.getDivineFavorCatalog?.() || [];
		return catalog.length > 0;
	}

	/** Re-render the divine-favor panels and every panel a boon can affect. */
	_onDivineFavorChanged () {
		this._renderDivineFavor();
		this._renderDivineFavorOverview();
		// Boons can grant spells and change ability scores — refresh dependent UI.
		this._page?._spells?.render?.();
		this._page?._renderAbilityScores?.();
		this._page?._renderAbilitiesDetailed?.();
		this._page?._renderSavingThrows?.();
		this._page?._renderSkills?.();
		// (Bug 1) Narrative boons surface as real features in the Features tab — refresh the
		// feature list + summary so a raised/lowered favour tier adds/removes the ability
		// immediately, not only after a manual tab switch.
		this._renderClassFeatures?.();
		this._renderFeats?.();
		this._renderFeaturesSummary?.();
		// (Bug 4) Limited/granted-cast boons mint tracked resources (Resources tab) that also
		// surface as castable Combat resources — refresh both so deity/favor/boon changes are
		// reflected immediately, not only after a manual tab switch.
		this._page?._renderResources?.();
		this._renderResources?.();
		this._page?._combat?.renderCombatResources?.();
		this._page?._combat?.renderCombatActions?.();
	}

	_abilityLabel (abbr) {
		const map = {str: "Strength", dex: "Dexterity", con: "Constitution", int: "Intelligence", wis: "Wisdom", cha: "Charisma"};
		return map[(abbr || "").toLowerCase()] || (abbr || "").toUpperCase();
	}

	_renderDivineFavor () {
		const section = document.getElementById("charsheet-divine-favor-section");
		const container = document.getElementById("charsheet-divine-favor");
		if (!section || !container) return;

		if (!this._isDivineFavorEnabled()) {
			section.style.display = "none";
			container.innerHTML = "";
			return;
		}
		section.style.display = "";
		container.innerHTML = "";

		const catalog = this._state.getDivineFavorCatalog();
		const df = this._state.getDivineFavor();

		// --- God picker + favour / malice inputs ---
		const controls = e_({outer: `
			<div class="charsheet__divine-favor-controls">
				<label class="charsheet__divine-favor-field">
					<span class="charsheet__divine-favor-label">Deity</span>
					<select class="ve-form-control charsheet__divine-favor-god"></select>
				</label>
				<label class="charsheet__divine-favor-field">
					<span class="charsheet__divine-favor-label">Favour</span>
					<input type="number" min="0" max="100" class="ve-form-control charsheet__divine-favor-favor" value="${df.favor}">
				</label>
				<label class="charsheet__divine-favor-field">
					<span class="charsheet__divine-favor-label">Malice</span>
					<input type="number" min="0" max="100" class="ve-form-control charsheet__divine-favor-malice" value="${df.malice}">
				</label>
			</div>
		`});

		const sel = controls.querySelector(".charsheet__divine-favor-god");
		sel.append(e_({tag: "option", attrs: {value: ""}, text: "— None —"}));
		catalog.forEach(g => {
			const uid = `${g.name}|${g.source}`;
			const opt = e_({tag: "option", attrs: {value: uid}, text: g.name});
			if (df.god === uid) opt.setAttribute("selected", "selected");
			sel.append(opt);
		});
		sel.value = df.god || "";

		sel.addEventListener("change", () => {
			this._state.setDivineFavorGod(sel.value || null);
			this._onDivineFavorChanged();
		});
		controls.querySelector(".charsheet__divine-favor-favor").addEventListener("change", (evt) => {
			this._state.setDivineFavorLevel(evt.target.value);
			this._onDivineFavorChanged();
		});
		controls.querySelector(".charsheet__divine-favor-malice").addEventListener("change", (evt) => {
			this._state.setDivineFavorMalice(evt.target.value);
			this._onDivineFavorChanged();
		});
		container.append(controls);

		if (!df.god) {
			container.append(e_({outer: `<p class="ve-muted charsheet__divine-favor-hint">Select a deity to track your favour and unlock its boons.</p>`}));
			return;
		}

		const god = this._state.getDivineFavorGodData();
		if (!god) {
			container.append(e_({outer: `<p class="ve-muted charsheet__divine-favor-hint">This character's deity is not in the loaded homebrew.</p>`}));
			return;
		}

		// --- Current-tier status ---
		const tier = this._state.getDivineFavorTier();
		const maliceTier = this._state.getDivineFavorMaliceTier();
		const status = e_({outer: `
			<div class="charsheet__divine-favor-status">
				<span class="charsheet__divine-favor-badge charsheet__divine-favor-badge--favor">Favour ${df.favor}${tier ? ` — ${tier.name}` : ""}</span>
				<span class="charsheet__divine-favor-badge charsheet__divine-favor-badge--malice">Malice ${df.malice}${maliceTier ? ` — ${maliceTier.name}` : ""}</span>
			</div>
		`});
		container.append(status);

		// --- Devotion / transgression guidance (from the god's data) ---
		if (god.expectedActs?.length || god.malicedActs?.length) {
			const acts = e_({outer: `<div class="charsheet__divine-favor-acts"></div>`});
			if (god.expectedActs?.length) {
				acts.append(e_({outer: `
					<div class="charsheet__divine-favor-acts-col">
						<div class="charsheet__divine-favor-acts-title">Gains favour</div>
						<ul class="charsheet__divine-favor-acts-list">${god.expectedActs.map(a => `<li>${a}</li>`).join("")}</ul>
					</div>
				`}));
			}
			if (god.malicedActs?.length) {
				acts.append(e_({outer: `
					<div class="charsheet__divine-favor-acts-col">
						<div class="charsheet__divine-favor-acts-title charsheet__divine-favor-acts-title--malice">Gains malice</div>
						<ul class="charsheet__divine-favor-acts-list">${god.malicedActs.map(a => `<li>${a}</li>`).join("")}</ul>
					</div>
				`}));
			}
			container.append(acts);
		}

		// --- Active boons for the current favour tier ---
		const boons = this._state.getActiveDivineFavorBoons();
		const boonsWrap = e_({outer: `<div class="charsheet__divine-favor-boons"></div>`});
		if (!boons.length) {
			boonsWrap.append(e_({outer: `<p class="ve-muted charsheet__divine-favor-hint">No boons yet — raise your favour to ${(god.tiers?.[0]?.favor) ?? 3} to reach ${(god.tiers?.[0]?.name) || "the first tier"}.</p>`}));
		} else {
			boons.forEach(boon => boonsWrap.append(this._renderDivineFavorBoon(boon)));
		}
		container.append(boonsWrap);
	}

	/** Render a single boon row, dispatching on its `type`. */
	_renderDivineFavorBoon (boon) {
		const tierTag = `<span class="charsheet__divine-favor-boon-tier">${boon._tierName || ""}</span>`;
		const descHtml = boon.desc ? Renderer.get().render(boon.desc) : "";

		if (boon.type === "limitedCastSpell" || boon.type === "grantedSpell") {
			const sp = boon.spell || {};
			const innate = (this._state.getInnateSpells() || []).find(
				s => s.name === sp.name && (s.sourceFeature || "").startsWith("Divine Favor:"),
			);
			const uses = innate?.uses;
			const usesLabel = uses ? `${uses.current} / ${uses.max}` : "";
			const row = e_({outer: `
				<div class="charsheet__divine-favor-boon charsheet__divine-favor-boon--spell">
					<div class="charsheet__divine-favor-boon-head">
						<span class="charsheet__divine-favor-boon-name">${sp.name || "Spell"}</span>
						${tierTag}
						<div class="charsheet__divine-favor-boon-uses ml-auto">
							<button class="ve-btn ve-btn-xs ve-btn-danger charsheet__divine-favor-cast" ${(!uses || uses.current <= 0) ? "disabled" : ""}>Cast</button>
							<span class="charsheet__divine-favor-boon-uses-count">${usesLabel}</span>
							<button class="ve-btn ve-btn-xs ve-btn-success charsheet__divine-favor-restore" ${(!uses || uses.current >= uses.max) ? "disabled" : ""}>+</button>
						</div>
					</div>
					<div class="charsheet__divine-favor-boon-desc ve-small ve-muted">${descHtml}</div>
				</div>
			`});
			if (innate) {
				row.querySelector(".charsheet__divine-favor-cast").addEventListener("click", () => {
					this._state.useInnateSpell(innate.id);
					this._onDivineFavorChanged();
				});
				row.querySelector(".charsheet__divine-favor-restore").addEventListener("click", () => {
					if (innate.uses && innate.uses.current < innate.uses.max) {
						innate.uses.current += 1;
						this._onDivineFavorChanged();
					}
				});
			}
			return row;
		}

		if (boon.type === "grantedFeat") {
			const df = this._state.getDivineFavor();
			const options = Array.isArray(boon.boonChoices) && boon.boonChoices.length
				? boon.boonChoices
				: (boon.feat ? [boon.feat] : []);
			const defaultUid = globalThis.CharacterSheetState?._divineFavorFeatUid?.(boon.feat || options[0]) || "";
			const chosen = df.chosenBoons?.[boon._boonKey] || defaultUid;
			const featName = (options.find(c => (globalThis.CharacterSheetState?._divineFavorFeatUid?.(c) || c.name) === chosen) || boon.feat || options[0] || {}).name || "Epic Boon";
			const row = e_({outer: `
				<div class="charsheet__divine-favor-boon charsheet__divine-favor-boon--feat">
					<div class="charsheet__divine-favor-boon-head">
						<span class="charsheet__divine-favor-boon-name">${featName}</span>
						${tierTag}
						<label class="charsheet__divine-favor-boon-choice ml-auto">
							<span class="ve-small ve-muted mr-1">Boon</span>
							<select class="ve-form-control ve-form-control--sm charsheet__divine-favor-feat-select"></select>
						</label>
					</div>
					<div class="charsheet__divine-favor-boon-desc ve-small ve-muted">${descHtml}</div>
				</div>
			`});
			const sel = row.querySelector(".charsheet__divine-favor-feat-select");
			options.forEach(optFeat => {
				const uid = globalThis.CharacterSheetState?._divineFavorFeatUid?.(optFeat) || optFeat.name;
				const opt = e_({tag: "option", attrs: {value: uid}, text: optFeat.name || uid});
				if (uid === chosen) opt.setAttribute("selected", "selected");
				sel.append(opt);
			});
			sel.value = chosen;
			sel.addEventListener("change", () => {
				this._state.setDivineFavorBoonChoice(boon._boonKey, sel.value || null);
				this._onDivineFavorChanged();
			});
			return row;
		}

		if (boon.type === "abilityScoreBoost") {
			const df = this._state.getDivineFavor();
			const chosen = df.chosenBoons?.[boon._boonKey] || "";
			const options = Array.isArray(boon.abilities) ? boon.abilities : [];
			const row = e_({outer: `
				<div class="charsheet__divine-favor-boon charsheet__divine-favor-boon--asi">
					<div class="charsheet__divine-favor-boon-head">
						<span class="charsheet__divine-favor-boon-name">Ability Increase</span>
						${tierTag}
						<label class="charsheet__divine-favor-boon-choice ml-auto">
							<span class="ve-small ve-muted mr-1">Score</span>
							<select class="ve-form-control ve-form-control--sm charsheet__divine-favor-asi-select"></select>
						</label>
					</div>
					<div class="charsheet__divine-favor-boon-desc ve-small ve-muted">${descHtml}</div>
				</div>
			`});
			const asiSel = row.querySelector(".charsheet__divine-favor-asi-select");
			asiSel.append(e_({tag: "option", attrs: {value: ""}, text: "— Choose —"}));
			options.forEach(abl => {
				const opt = e_({tag: "option", attrs: {value: abl}, text: this._abilityLabel(abl)});
				if (chosen === abl) opt.setAttribute("selected", "selected");
				asiSel.append(opt);
			});
			asiSel.value = chosen;
			asiSel.addEventListener("change", () => {
				this._state.setDivineFavorBoonChoice(boon._boonKey, asiSel.value || null);
				this._onDivineFavorChanged();
			});
			return row;
		}

		// checkAdvantage / narrative / any future display-only boon
		const name = boon.type === "checkAdvantage"
			? `Advantage: ${this._capitalize(boon.skill || "check")}`
			: (boon.name || "Boon");
		return e_({outer: `
			<div class="charsheet__divine-favor-boon">
				<div class="charsheet__divine-favor-boon-head">
					<span class="charsheet__divine-favor-boon-name">${name}</span>
					${tierTag}
				</div>
				<div class="charsheet__divine-favor-boon-desc ve-small ve-muted">${descHtml}</div>
			</div>
		`});
	}

	_capitalize (str) {
		str = String(str || "");
		return str.charAt(0).toUpperCase() + str.slice(1);
	}

	/** Compact Overview readout: worshipped god + favour tier. */
	_renderDivineFavorOverview () {
		const section = document.getElementById("charsheet-divine-favor-overview-section");
		const container = document.getElementById("charsheet-divine-favor-overview");
		if (!section || !container) return;

		const df = this._state.getDivineFavor?.() || {};
		const god = this._isDivineFavorEnabled?.() ? this._state.getDivineFavorGodData?.() : null;

		if (!this._isDivineFavorEnabled() || !df.god || !god) {
			section.style.display = "none";
			container.innerHTML = "";
			return;
		}
		section.style.display = "";
		const tier = this._state.getDivineFavorTier();
		const maliceTier = this._state.getDivineFavorMaliceTier();
		container.innerHTML = "";
		container.append(e_({outer: `
			<div class="charsheet__divine-favor-overview-row">
				<span class="charsheet__divine-favor-overview-god">${god.name}</span>
				<span class="charsheet__divine-favor-overview-favor">Favour ${df.favor}${tier ? ` — ${tier.name}` : ""}</span>
				${df.malice > 0 ? `<span class="charsheet__divine-favor-overview-malice">Malice ${df.malice}${maliceTier ? ` — ${maliceTier.name}` : ""}</span>` : ""}
			</div>
		`}));
	}

	// #endregion
}

globalThis.CharacterSheetFeatures = CharacterSheetFeatures;

export {CharacterSheetFeatures};
