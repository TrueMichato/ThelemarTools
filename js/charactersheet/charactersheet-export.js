/**
 * Character Sheet Export/Import Handler
 * Handles saving, loading, exporting, and importing character data
 */
import {CharacterSheetModal} from "./charactersheet-modal.js";
import {CharacterSheetNpcExporter} from "./charactersheet-npc-exporter.js";
import {CharacterSheetPdf} from "./charactersheet-pdf.js";

// Project globals — typed via globalThis cast for TypeScript checkJs
const {e_, ee, DataUtil, JqueryUtil, StorageUtil, InputUiUtil} = /** @type {*} */ (globalThis);

class CharacterSheetExport {
	static _STORAGE_KEY_NPC_SOURCE_CONFIG = "charsheet-npc-export-source-config";
	static _STORAGE_KEY_NPC_EXPORT_OPTIONS = "charsheet-npc-export-options";

	constructor (page) {
		this._page = page;
		this._state = page.getState();

		this._init();
	}

	_init () {
		this._initEventListeners();
	}

	_initEventListeners () {
		document.getElementById("charsheet-btn-export")?.addEventListener("click", () => this._showExportDialog());
		document.getElementById("charsheet-btn-import")?.addEventListener("click", () => this._showImportDialog());
		document.getElementById("charsheet-btn-print")?.addEventListener("click", () => this._openPdfPrintView());
		document.getElementById("charsheet-btn-export-npc")?.addEventListener("click", () => this._showNpcExportDialog());
		document.getElementById("charsheet-btn-save")?.addEventListener("click", () => this._saveCharacter());
	}

	_getCharacterExportData () {
		return this._page.getCharacterExportData?.() ?? this._state.toJSON();
	}

	static _getCharacterImportData (rawData) {
		const isRecord = value => value != null && typeof value === "object" && !Array.isArray(value);
		const isNamed = value => isRecord(value) && typeof value.name === "string" && value.name.trim();
		let data = isRecord(rawData) && Object.hasOwn(rawData, "character") ? rawData.character : rawData;
		if (isRecord(data) && data.version && Object.hasOwn(data, "data")) data = data.data;

		// Never let envelope metadata stand in for a character, or let State unwrap a
		// different payload from the one checked against the loaded rules.
		if (!isRecord(data) || Object.hasOwn(data, "character") || (Object.hasOwn(data, "version") && Object.hasOwn(data, "data"))
			|| (data.name != null && typeof data.name !== "string")
			|| (data.classes !== undefined && (!Array.isArray(data.classes) || !data.classes.every(isNamed)))
			|| (data.race != null && typeof data.race !== "string" && !isNamed(data.race))
			|| (!isNamed(data) && !data.classes && !data.race)) {
			throw new Error("Invalid character data structure");
		}
		return data;
	}

	async _importCharacterData (rawData, {replaceExisting = false} = {}) {
		const data = CharacterSheetExport._getCharacterImportData(rawData);
		const missing = this._page.getMissingClassRules?.(data);
		if (missing?.length) {
			await this._page.pShowMissingClassRules(data, missing);
			return null;
		}
		// Migrations can reject malformed nested data after loadFromJson has reset
		// its receiver. Stage replacements off the live sheet just like new imports.
		const StateClass = this._state.constructor;
		let importedState = new StateClass({isDetached: true});
		if (importedState.fromJSON(data) === false) throw new Error("Unable to load character data");
		const isRetryingImport = this._pendingImportedCharacterId
			&& this._pendingImportedCharacterId === this._page._currentCharacterId;
		if (replaceExisting || isRetryingImport) {
			if (this._page._editing && !this._page._editing.token()) {
				JqueryUtil.doToast({type: "warning", content: "Take over editing before replacing this character."});
				return null;
			}
			this._page._beginCharacterNavigation?.();
			if (this._state.fromJSON(data) === false) throw new Error("Unable to load character data");
			if (this._page._currentCharacterId) this._state.setId(this._page._currentCharacterId);
			this._page._reconcileClassFeatures();
			importedState = this._state;
		} else {
			const added = await this._page.addCharacter(importedState);
			if (added === false) return null;
			if (added === true && this._page._currentCharacterId !== importedState.getId()) return importedState;
			this._pendingImportedCharacterId = this._page._currentCharacterId;
		}

		this._page.renderCharacter();
		if (await this._page.saveCharacter() === false) return null;
		this._pendingImportedCharacterId = null;
		return importedState;
	}

	async _showExportDialog () {
		const characterData = this._getCharacterExportData();
		const jsonStr = JSON.stringify(characterData, null, 2);
		const characterName = this._state.getName() || "character";

		const {eleModalInner: modalInner, doClose} = await CharacterSheetModal.pGetShow({
			title: "📤 Export Character",
			isMinHeight0: true,
			isWidth100: true,
		});

		let isPdfFormat = false;
		let syncFooterForFormat = () => {};

		const btnJson = e_({tag: "button",
			clazz: "ve-btn ve-btn-default ve-active",
			txt: "JSON File",
			click: () => {
				isPdfFormat = false;
				btnJson.classList.add("ve-active");
				btnPdf.classList.remove("ve-active");
				jsonSection.style.display = "";
				pdfSection.style.display = "none";
				syncFooterForFormat();
			}});

		const btnPdf = e_({tag: "button",
			clazz: "ve-btn ve-btn-default",
			txt: "Print / PDF",
			click: () => {
				isPdfFormat = true;
				btnPdf.classList.add("ve-active");
				btnJson.classList.remove("ve-active");
				pdfSection.style.display = "";
				jsonSection.style.display = "none";
				syncFooterForFormat();
			}});

		const jsonPreview = ee`<textarea class="ve-form-control mt-2" rows="12" readonly style="font-family: monospace; font-size: 0.8rem;"></textarea>`;
		jsonPreview.value = jsonStr;

		const jsonSection = ee`<div>
			<div class="charsheet__export-info mb-3">
				<p class="ve-muted mb-1"><strong>💾 JSON Export</strong> - Create a backup file to:</p>
				<ul class="ve-muted" style="margin: 0; padding-left: 1.5rem;">
					<li>Transfer your character to another device</li>
					<li>Share your character with another player</li>
					<li>Keep a backup of your character</li>
				</ul>
			</div>
			<details class="charsheet__export-preview">
				<summary class="charsheet__export-preview-summary">Preview raw data</summary>
				${jsonPreview}
			</details>
		</div>`;

		const btnOpenPrintView = e_({tag: "button",
			clazz: "ve-btn ve-btn-primary mt-2",
			click: () => {
				this._openPdfPrintView();
			}});
		btnOpenPrintView.innerHTML = `📄 Open Print View`;

		const btnQuickPrint = e_({tag: "button",
			clazz: "ve-btn ve-btn-default mt-2 ml-2",
			click: () => {
				this._printCharacter();
			}});
		btnQuickPrint.innerHTML = `🖨️ Quick Print (Live UI)`;

		const pdfSection = ee`<div style="display: none;">
			<div class="charsheet__export-info">
				<p class="ve-muted mb-1"><strong>📄 Print-Ready Character Sheet</strong></p>
				<p class="ve-muted" style="font-size: 0.85rem;">Opens a clean, print-optimized character sheet in a new window. Use your browser's print dialog to save as PDF or print a physical copy.</p>
				<ul class="ve-muted" style="margin: 0.5rem 0 0; padding-left: 1.5rem; font-size: 0.85rem;">
					<li>Classic D&amp;D-inspired parchment layout</li>
					<li>Stats, features, spells, equipment, notes, and resources</li>
					<li>Thelemar homebrew sections (if applicable)</li>
					<li>Companion statblocks on a dedicated page</li>
				</ul>
				<p class="ve-muted mt-2" style="font-size: 0.8rem;"><strong>Quick Print</strong> uses the live sheet layout (tabs/chrome stripped) and is not the parchment print view.</p>
			</div>
			<div>
				${btnOpenPrintView}
				${btnQuickPrint}
			</div>
		</div>`;

		ee`<div>
			<div class="mb-3">
				<div class="charsheet__export-format-label mb-2">Export Format:</div>
				<div class="ve-btn-group">
					${btnJson}
					${btnPdf}
				</div>
			</div>
			${jsonSection}
			${pdfSection}
		</div>`.appendTo(modalInner);

		// Footer buttons — labels/visibility track the selected export format.
		const btnClose = e_({tag: "button", clazz: "ve-btn ve-btn-default", txt: "Close", click: () => doClose(false)});
		const btnCopy = e_({tag: "button",
			clazz: "ve-btn ve-btn-default",
			click: async () => {
				await MiscUtil.pCopyTextToClipboard(jsonStr);
				JqueryUtil.doToast({type: "success", content: "Character data copied to clipboard!"});
			}});
		btnCopy.innerHTML = `<span class="glyphicon glyphicon-copy"></span> Copy to Clipboard`;

		const btnDownload = e_({tag: "button",
			clazz: "ve-btn ve-btn-primary",
			click: () => {
				// Note: DataUtil.userDownload appends ".json" itself — pass bare basename.
				const basename = characterName.replace(/[^a-zA-Z0-9]/g, "_");
				DataUtil.userDownload(basename, characterData, {fileType: "character"});
				JqueryUtil.doToast({type: "success", content: `Downloaded ${basename}.json`});
			}});
		btnDownload.innerHTML = `<span class="glyphicon glyphicon-download"></span> Download`;

		const btnFooterPrint = e_({tag: "button",
			clazz: "ve-btn ve-btn-primary",
			style: "display: none;",
			click: () => this._openPdfPrintView()});
		btnFooterPrint.innerHTML = `📄 Open Print View`;

		syncFooterForFormat = () => {
			btnCopy.style.display = isPdfFormat ? "none" : "";
			btnDownload.style.display = isPdfFormat ? "none" : "";
			btnFooterPrint.style.display = isPdfFormat ? "" : "none";
		};
		syncFooterForFormat();

		ee`<div class="ve-flex-v-center ve-flex-h-right mt-3">
			${btnClose}
			${btnCopy}
			${btnDownload}
			${btnFooterPrint}
		</div>`.appendTo(modalInner);
	}

	async _showImportDialog ({focusRestoreTarget = null} = {}) {
		this._pendingImportedCharacterId = null;
		const {eleModalInner: modalInner, eleModalFooter: modalFooter, doClose, pGetResolved} = await CharacterSheetModal.pGetShow({
			title: "📥 Import Character",
			focusRestoreTarget,
			isMinHeight0: true,
			hasFooter: true,
		});
		modalInner.classList.add("charsheet__import-body");
		modalFooter.classList.add("charsheet__import-footer");

		const fileInput = e_({tag: "input", clazz: "ve-form-control"});
		fileInput.id = "charsheet-import-file";
		fileInput.type = "file";
		fileInput.accept = ".json";

		const jsonTextarea = e_({tag: "textarea", clazz: "ve-form-control"});
		jsonTextarea.id = "charsheet-import-json";
		jsonTextarea.rows = 8;
		jsonTextarea.placeholder = "Paste character JSON data here...";
		jsonTextarea.style.fontFamily = "monospace";
		jsonTextarea.style.fontSize = "0.85rem";

		const cbReplace = e_({tag: "input", clazz: "mr-2"});
		cbReplace.type = "checkbox";
		const hasCurrentCharacter = this._page.hasCurrentCharacter?.() !== false && (!this._page._editing || this._page._editing.token());
		const session = this._page._editing?.active;
		const signal = session?.getOwnerSignal();
		cbReplace.disabled = !hasCurrentCharacter;

		// File input handler
		fileInput.addEventListener("change", (e) => {
			const file = e.target.files[0];
			if (!file) return;

			const reader = new FileReader();
			reader.onload = (evt) => {
				jsonTextarea.value = evt.target.result;
				JqueryUtil.doToast({type: "info", content: `Loaded: ${file.name}`});
			};
			reader.readAsText(file);
		});

		ee`<div class="charsheet__import-form">
			<div class="charsheet__import-info mb-3">
				<p class="ve-muted mb-1"><strong>📂 Import a character</strong> from a previously exported JSON file.</p>
				<p class="ve-muted" style="font-size: 0.85rem;">Characters are saved locally in your browser. Use this to restore a backup or import a character from another device.</p>
			</div>
			
			<div class="mb-3">
				<label class="ve-muted mb-1" for="charsheet-import-file"><strong>Option 1:</strong> Select a file</label>
				${fileInput}
			</div>
			
			<div class="text-center ve-muted mb-3" style="font-size: 0.85rem;">— or —</div>
			
			<div class="mb-3">
				<label class="ve-muted mb-1" for="charsheet-import-json"><strong>Option 2:</strong> Paste JSON data</label>
				${jsonTextarea}
			</div>
			
			<div class="charsheet__import-option mt-3 ${hasCurrentCharacter ? "" : "ve-hidden"}">
				<label class="ve-flex-v-center">
					${cbReplace}
					<span>
						<strong>Replace current character</strong>
						<span class="ve-muted" style="font-size: 0.85rem;"> — Overwrites the character you're currently editing (cannot be undone)</span>
					</span>
				</label>
			</div>
		</div>`.appendTo(modalInner);

		// Footer buttons
		const btnCancel = e_({tag: "button", clazz: "ve-btn ve-btn-default", txt: "Cancel", click: () => doClose(false)});
		const btnImport = e_({tag: "button",
			clazz: "ve-btn ve-btn-primary",
			txt: "Import",
			click: async () => {
				if ((session !== this._page._editing?.active || signal !== session?.getOwnerSignal()) && !this._pendingImportedCharacterId) {
					JqueryUtil.doToast({type: "warning", content: "The current character changed. Reopen Import."});
					return;
				}
				const jsonStr = jsonTextarea.value.trim();
				const replaceExisting = cbReplace.checked && this._page.hasCurrentCharacter?.() !== false;

				if (!jsonStr) {
					JqueryUtil.doToast({type: "warning", content: "Please provide character data to import."});
					return;
				}

				try {
					const imported = await this._importCharacterData(JSON.parse(jsonStr), {replaceExisting});
					if (!imported) return;

					doClose(true);
					JqueryUtil.doToast({type: "success", content: `Imported ${imported.getName() || "character"} successfully!`});
				} catch (err) {
					// eslint-disable-next-line no-console
					console.error("Import error:", err);
					JqueryUtil.doToast({type: "danger", content: "Failed to import: Invalid JSON data."});
				}
			}});

		ee`<div class="charsheet__import-actions ve-flex-v-center ve-flex-h-right">
			${btnCancel}
			${btnImport}
		</div>`.appendTo(modalFooter);
		return {pGetResolved, fileInput};
	}

	/**
	 * Slot level alone cannot separate a blaster from a diplomat, so the CR estimate needs
	 * to know what each spell actually does. Loading happens here, once, because the
	 * converter itself is deliberately pure and synchronous.
	 */
	async _pGetNpcExportSpellIndex () {
		if (this._npcExportSpellIndex !== undefined) return this._npcExportSpellIndex;
		try {
			const data = await DataUtil.spell.pLoadAll();
			const spells = Array.isArray(data) ? data : data?.spell;
			if (!Array.isArray(spells) || !spells.length) throw new Error("Spell loader returned no usable spell catalog.");
			const byUid = new Map([...spells, ...(this._state?._allSpells || []), ...(this._page?._spellsData || [])]
				.filter(spell => spell?.name && spell?.source)
				.map(spell => [`${spell.name}|${spell.source}`.toLowerCase(), spell]));
			this._npcExportSpellIndex = CharacterSheetNpcExporter.buildSpellThreatIndex([...byUid.values()]);
		} catch (e) {
			// eslint-disable-next-line no-console
			console.warn("NPC export spell-threat data unavailable:", e);
			JqueryUtil.doToast({type: "warning", content: "Spell data could not be loaded. The CR report will identify unmodeled spell damage."});
			this._npcExportSpellIndex = null;
		}
		return this._npcExportSpellIndex;
	}

	async _showNpcExportDialog () {
		try {
			let sourceConfig = await this._pGetNpcExportSourceConfig();
			let exportOptions = await this._pGetNpcExportOptions();
			const spellIndex = await this._pGetNpcExportSpellIndex();
			let monster = null;
			let exportBundle = null;
			let companionItems = [];
			let companionItemErrors = [];
			let sourceMeta = CharacterSheetNpcExporter.getDefaultSourceMeta(sourceConfig);

			const {eleModalInner: modalInner, doClose} = await CharacterSheetModal.pGetShow({
				title: "👹 Export Character as NPC",
				isMinHeight0: true,
				isWidth100: true,
			});

			const iptSourceJson = e_({tag: "input", clazz: "ve-form-control ve-input-sm"});
			iptSourceJson.placeholder = "CSHEET";
			iptSourceJson.value = sourceConfig.sourceJson;

			const iptSourceAbv = e_({tag: "input", clazz: "ve-form-control ve-input-sm"});
			iptSourceAbv.placeholder = "CSHEET";
			iptSourceAbv.value = sourceConfig.abbreviation;

			const iptSourceFull = e_({tag: "input", clazz: "ve-form-control ve-input-sm"});
			iptSourceFull.placeholder = "Character Sheet NPC Exports";
			iptSourceFull.value = sourceConfig.full;

			const iptSourceVersion = e_({tag: "input", clazz: "ve-form-control ve-input-sm"});
			iptSourceVersion.placeholder = "1.0.0";
			iptSourceVersion.value = sourceConfig.version;

			const selDefenseMode = e_({outer: `<select class="ve-form-control ve-input-sm">
				<option value="persistent">Persistent Defenses (default)</option>
				<option value="active">Include Active-State Defenses</option>
			</select>`});
			selDefenseMode.value = exportOptions.defenseMode;

			const selUnarmed = e_({outer: `<select class="ve-form-control ve-input-sm">
				<option value="auto">Unarmed: Auto</option>
				<option value="always">Unarmed: Always</option>
				<option value="never">Unarmed: Never</option>
			</select>`});
			selUnarmed.value = exportOptions.includeUnarmed;

			const selPresentation = e_({outer: `<select class="ve-form-control ve-input-sm" aria-label="Export presentation">
				<option value="playable">Playable mechanics (default)</option>
				<option value="complete">Complete source rules</option>
				<option value="compact">Compact (legacy; omission warnings)</option>
			</select>`});
			selPresentation.value = exportOptions.presentationMode;

			const selFeatures = e_({outer: `<select class="ve-form-control ve-input-sm">
				<option value="auto">Features: Automatic</option>
				<option value="allImportant">Features: Expanded automatic</option>
				<option value="manual">Features: Manual pick</option>
			</select>`});
			selFeatures.value = exportOptions.includeFeatures;

			const selCrMode = e_({outer: `<select class="ve-form-control ve-input-sm" aria-label="CR mode">
				<option value="auto">CR: Auto estimate</option>
				<option value="manual">CR: Manual</option>
			</select>`});
			selCrMode.value = exportOptions.crMode;

			const selCrEstimator = e_({outer: `<select class="ve-form-control ve-input-sm" aria-label="CR estimator">
				<option value="dmg">DMG-style (default)</option>
				<option value="legacy">Legacy blended</option>
			</select>`});
			selCrEstimator.value = exportOptions.crEstimator;

			const iptCrManual = e_({tag: "input", clazz: "ve-form-control ve-input-sm"});
			iptCrManual.setAttribute("aria-label", "Manual CR");
			iptCrManual.placeholder = "5";
			iptCrManual.value = exportOptions.crManual || "1";
			iptCrManual.style.maxWidth = "80px";

			const cbCustomMods = e_({tag: "input", type: "checkbox"});
			cbCustomMods.checked = !!exportOptions.includeCustomModifiers;
			const cbCustomAbs = e_({tag: "input", type: "checkbox"});
			cbCustomAbs.checked = exportOptions.includeCustomAbilities !== false;
			const cbMethods = e_({tag: "input", type: "checkbox"});
			cbMethods.checked = exportOptions.includeCombatMethods !== false;
			const cbCrBreakdown = e_({tag: "input", type: "checkbox"});
			cbCrBreakdown.checked = !!exportOptions.includeCrBreakdown;
			const cbLevelSignal = e_({tag: "input", type: "checkbox"});
			cbLevelSignal.checked = !!exportOptions.includeLevelSignal;
			const cbLegendary = e_({tag: "input", type: "checkbox"});
			cbLegendary.checked = !!exportOptions.legendaryEnabled;

			const iptLegendaryActions = e_({tag: "input", clazz: "ve-form-control ve-input-sm", type: "number"});
			iptLegendaryActions.min = "0";
			iptLegendaryActions.max = "5";
			iptLegendaryActions.value = String(exportOptions.legendaryActions ?? 3);
			iptLegendaryActions.style.maxWidth = "70px";

			const iptLegendaryRes = e_({tag: "input", clazz: "ve-form-control ve-input-sm", type: "number"});
			iptLegendaryRes.min = "0";
			iptLegendaryRes.max = "5";
			iptLegendaryRes.value = String(exportOptions.legendaryResistances ?? 0);
			iptLegendaryRes.style.maxWidth = "70px";

			const wrpFeaturePicker = e_({tag: "div", clazz: "mb-2"});
			const wrpPreviewMeta = e_({tag: "p", clazz: "ve-muted mb-0"});
			const wrpValidation = e_({tag: "div", clazz: "mb-2"});
			const wrpReport = e_({tag: "div", clazz: "mb-2"});
			const wrpPreviewStatblock = e_({tag: "div", clazz: "ve-overflow-x-auto", style: "max-height: 50vh; overflow-y: auto;"});

			const featureChecks = new Map();
			const exportableFeatures = CharacterSheetNpcExporter.listExportableFeatures(this._state._createDetachedActorState(this._state._data));
			const recommendedIds = new Set(
				exportableFeatures
					.filter(f => f.classification === "important")
					.map(f => f.id),
			);
			const initialSelected = new Set(
				exportOptions.includeFeatures === "manual"
					? exportOptions.selectedFeatureIds
					: [...recommendedIds],
			);

			const renderFeaturePicker = () => {
				if (featureChecks.size) {
					initialSelected.clear();
					featureChecks.forEach((cb, id) => { if (cb.checked) initialSelected.add(id); });
				}
				wrpFeaturePicker.innerHTML = "";
				featureChecks.clear();
				if (selFeatures.value !== "manual") {
					wrpFeaturePicker.style.display = "none";
					return;
				}
				wrpFeaturePicker.style.display = "";
				const list = e_({tag: "div", clazz: "ve-flex-col", style: "max-height: 160px; overflow-y: auto; gap: 4px;"});
				exportableFeatures.forEach(f => {
					const cb = e_({tag: "input", type: "checkbox"});
					cb.checked = initialSelected.has(f.id) || initialSelected.has(f.name);
					featureChecks.set(f.id, cb);
					const badge = f.classification === "important" ? "important" : f.classification;
					ee`<label class="ve-flex-v-center" style="gap: 6px; font-size: 0.85rem;">
						${cb}
						<span>${f.name}</span>
						<span class="ve-muted">(${f.section} · ${badge})</span>
					</label>`.appendTo(list);
				});
				const btnRec = e_({tag: "button",
					clazz: "ve-btn ve-btn-default ve-btn-xs",
					txt: "Select recommended",
					click: () => {
						featureChecks.forEach((cb, id) => { cb.checked = recommendedIds.has(id); });
					}});
				const btnNone = e_({tag: "button",
					clazz: "ve-btn ve-btn-default ve-btn-xs",
					txt: "Select none",
					click: () => {
						featureChecks.forEach(cb => { cb.checked = false; });
					}});
				ee`<div>
					<div class="ve-flex-v-center mb-1" style="gap: 6px;">
						<strong style="font-size: 0.9rem;">Feature picks</strong>
						${btnRec}
						${btnNone}
					</div>
					${list}
				</div>`.appendTo(wrpFeaturePicker);
			};

			const readOptionsFromForm = () => {
				const selectedFeatureIds = [];
				featureChecks.forEach((cb, id) => {
					if (cb.checked) selectedFeatureIds.push(id);
				});
				return this._getSanitizedNpcExportOptions({
					defenseMode: String(selDefenseMode.value || "persistent"),
					includeUnarmed: String(selUnarmed.value || "auto"),
					includeFeatures: String(selFeatures.value || "auto"),
					presentationMode: selPresentation.value,
					selectedFeatureIds,
					includeCustomModifiers: !!cbCustomMods.checked,
					includeCustomAbilities: !!cbCustomAbs.checked,
					includeCombatMethods: !!cbMethods.checked,
					crMode: String(selCrMode.value || "auto"),
					crEstimator: selCrEstimator.value,
					crManual: String(iptCrManual.value || "1"),
					legendaryEnabled: !!cbLegendary.checked,
					legendaryActions: Number(iptLegendaryActions.value) || 0,
					legendaryResistances: Number(iptLegendaryRes.value) || 0,
					includeCrBreakdown: !!cbCrBreakdown.checked,
					includeLevelSignal: !!cbLevelSignal.checked,
				});
			};

			const getValidation = () => {
				const validation = exportBundle?.validation || CharacterSheetNpcExporter.getValidationIssues(monster);
				return {
					...validation,
					errors: [...validation.errors, ...companionItemErrors],
				};
			};
			const canExport = () => {
				const validation = getValidation();
				if (!validation.errors.length) return true;
				JqueryUtil.doToast({type: "danger", content: this._getValidationErrorMessage(validation)});
				return false;
			};

			const renderValidation = (validation) => {
				const notes = [...(validation.notes || [])];
				const nBundled = companionItems.length;
				if (nBundled) notes.unshift(`Bundling ${nBundled} custom item${nBundled === 1 ? "" : "s"} so their links resolve.`);
				const nCompanions = (exportBundle?.document.monster.length || 1) - 1;
				if (nCompanions) notes.unshift(`Including ${nCompanions} linked companion creature${nCompanions === 1 ? "" : "s"} in every export destination.`);
				const noteHtml = notes.map(n => `<div class="ve-muted">• ${this._escapeHtml(n)}</div>`).join("");

				if (!validation.errors.length && !validation.warnings.length) {
					wrpValidation.innerHTML = `
						<div style="font-size: 0.85rem;">
							<div class="ve-muted">Validation: no issues.</div>
							${noteHtml}
						</div>`;
					return;
				}
				const errHtml = validation.errors.slice(0, 4).map(e => `<div class="text-danger">• ${this._escapeHtml(e)}</div>`).join("");
				const warnHtml = validation.warnings.slice(0, 4).map(w => `<div class="text-warning">• ${this._escapeHtml(w)}</div>`).join("");
				const extraE = validation.errors.slice(4);
				const extraW = validation.warnings.slice(4);
				wrpValidation.innerHTML = `
					<div style="font-size: 0.85rem;">
						${errHtml}${extraE.length ? `<details><summary style="display: list-item;">${extraE.length} more errors</summary>${extraE.map(e => `<div class="text-danger">${this._escapeHtml(e)}</div>`).join("")}</details>` : ""}
						${warnHtml}${extraW.length ? `<details><summary style="display: list-item;">${extraW.length} more warnings</summary>${extraW.map(w => `<div class="text-warning">${this._escapeHtml(w)}</div>`).join("")}</details>` : ""}
						${noteHtml}
					</div>`;
			};

			const renderReport = () => {
				wrpReport.innerHTML = "";
				const report = CharacterSheetNpcExporter.getExportReport(monster);
				if (!report.omissions.length && !report.reductions?.length && !report.crEstimate) return;
				const details = e_({tag: "details"});
				const method = {dmg: "DMG-style", legacy: "Legacy blended", manual: "Manual"}[report.crEstimate?.estimator];
				const limits = report.crEstimate?.limitations?.length || 0;
				details.append(e_({tag: "summary", style: "display: list-item;", txt: `${method ? `${method} CR report${limits ? ` (${limits} limitations)` : ""}` : "Export report"}${report.reductions?.length ? `; ${report.reductions.length} represented rules folded` : ""}${report.omissions.length ? `; ${report.omissions.length} export warnings` : ""}`}));
				details.append(e_({tag: "p", txt: "Inspect represented-rule reductions separately from unresolved or omitted rules, plus CR costs and assumptions. Download JSON includes this separate report. It remains available after saving to Homebrew."}));
				details.append(e_({tag: "button",
					clazz: "ve-btn ve-btn-default ve-btn-xs mr-2",
					txt: "Copy report",
					click: async () => {
						if (!await pRefreshPreview()) return;
						await MiscUtil.pCopyTextToClipboard(JSON.stringify(CharacterSheetNpcExporter.getExportReport(monster), null, 2));
					}}));
				details.append(e_({tag: "button",
					clazz: "ve-btn ve-btn-default ve-btn-xs",
					txt: "Download report",
					click: async () => {
						if (!await pRefreshPreview()) return;
						DataUtil.userDownload("npc-export-report", CharacterSheetNpcExporter.getExportReport(monster));
					}}));
				const full = e_({tag: "pre", txt: JSON.stringify(report, null, 2)});
				full.style.whiteSpace = "pre-wrap";
				full.style.overflowWrap = "anywhere";
				details.append(full);
				wrpReport.append(details);
			};

			const pApplySourceConfig = async () => {
				const inputConfig = {
					sourceJson: String(iptSourceJson.value || ""),
					abbreviation: String(iptSourceAbv.value || ""),
					full: String(iptSourceFull.value || ""),
					version: String(iptSourceVersion.value || ""),
				};
				const nextOptions = readOptionsFromForm();

				sourceConfig = CharacterSheetNpcExporter.getSanitizedSourceConfig(inputConfig);
				exportOptions = nextOptions;
				iptSourceJson.value = sourceConfig.sourceJson;
				iptSourceAbv.value = sourceConfig.abbreviation;
				iptSourceFull.value = sourceConfig.full;
				iptSourceVersion.value = sourceConfig.version;
				selDefenseMode.value = exportOptions.defenseMode;
				selUnarmed.value = exportOptions.includeUnarmed;
				selFeatures.value = exportOptions.includeFeatures;
				selPresentation.value = exportOptions.presentationMode;
				selCrMode.value = exportOptions.crMode;
				selCrEstimator.value = exportOptions.crEstimator;
				iptCrManual.value = exportOptions.crManual;
				cbCustomMods.checked = exportOptions.includeCustomModifiers;
				cbCustomAbs.checked = exportOptions.includeCustomAbilities;
				cbMethods.checked = exportOptions.includeCombatMethods;
				cbCrBreakdown.checked = exportOptions.includeCrBreakdown;
				cbLevelSignal.checked = exportOptions.includeLevelSignal;
				cbLegendary.checked = exportOptions.legendaryEnabled;
				iptLegendaryActions.value = String(exportOptions.legendaryActions);
				iptLegendaryRes.value = String(exportOptions.legendaryResistances);
				iptCrManual.disabled = exportOptions.crMode !== "manual";
				iptLegendaryActions.disabled = !exportOptions.legendaryEnabled;
				iptLegendaryRes.disabled = !exportOptions.legendaryEnabled;

				await this._pSetNpcExportSourceConfig(sourceConfig);
				await this._pSetNpcExportOptions(exportOptions);

				sourceMeta = CharacterSheetNpcExporter.getDefaultSourceMeta(sourceConfig);
				const creatureIndex = await this._pGetNpcCompanionCreatures();
				exportBundle = CharacterSheetNpcExporter.buildExportDocument(this._state, {
					sourceJson: sourceConfig.sourceJson,
					...exportOptions,
					spellIndex,
					creatureIndex,
					sourceMeta,
				});
				monster = exportBundle.document.monster[0];
				companionItems = exportBundle.document.item || [];
				companionItemErrors = [];
				this._registerCompanionItemHovers(companionItems);
				this._registerNpcCreatureHovers(exportBundle.document.monster);

				const rendered = exportBundle.document.monster.map((creature, index) => {
					const table = Renderer.monster.getCompactRenderedString(creature, {isShowScalers: false});
					const content = `<table class="ve-w-100 ve-stats"><tbody>${table}</tbody></table>`;
					return index ? `<details class="mt-3"><summary style="display: list-item;">${this._escapeHtml(creature.name)}</summary>${content}</details>` : content;
				}).join("");
				const safeName = this._escapeHtml(monster.name);
				const safeSource = this._escapeHtml(monster.source);
				const safeCr = this._escapeHtml(monster.cr);
				const actionCount = (monster.action || []).length;
				const spellBlocks = (monster.spellcasting || []).length;

				const method = exportOptions.crMode === "manual" ? "Manual" : exportOptions.crEstimator === "legacy" ? "Legacy blended" : "DMG-style";
				wrpPreviewMeta.innerHTML = `CR: <strong>${safeCr}</strong> (${method}) • Source: <strong>${safeSource}</strong> • Name: <strong>${safeName}</strong> • Actions: ${actionCount} • Spellcasting blocks: ${spellBlocks}`;
				wrpPreviewStatblock.innerHTML = rendered;
				Renderer.statblockCollapse.apply(wrpPreviewStatblock);
				renderValidation(getValidation());
				renderReport();
			};

			let refreshTask = Promise.resolve();
			const pRefreshPreview = () => refreshTask = refreshTask.then(async () => {
				try {
					await pApplySourceConfig();
					return true;
				} catch (error) {
					// eslint-disable-next-line no-console
					console.error("NPC export preview failed:", error);
					monster = null;
					exportBundle = null;
					companionItems = [];
					companionItemErrors = [`Failed to build NPC statblock: ${error.message}`];
					wrpPreviewMeta.textContent = "Preview unavailable.";
					wrpPreviewStatblock.textContent = "Correct the export options or character data, then refresh the preview.";
					wrpReport.innerHTML = "";
					renderValidation(getValidation());
					JqueryUtil.doToast({type: "danger", content: companionItemErrors[0]});
					return false;
				}
			});

			selPresentation.addEventListener("change", pRefreshPreview);
			selCrEstimator.addEventListener("change", pRefreshPreview);
			selCrMode.addEventListener("change", pRefreshPreview);
			selFeatures.addEventListener("change", () => {
				renderFeaturePicker();
			});

			ee`<div>
				<div class="charsheet__export-info mb-3">
					<p class="ve-muted mb-1"><strong>Statblock Preview</strong> — Uses the standard bestiary compact format.</p>
					${wrpPreviewMeta}
					${wrpValidation}
					${wrpReport}
				</div>
				<div class="mb-3 p-2" style="border: 1px solid var(--bs-border-color); border-radius: 4px;">
					<div class="mb-2"><strong>Source Metadata</strong></div>
					<div class="ve-flex-v-center mb-2" style="gap: 8px;">
						<label class="ve-muted no-shrink" style="min-width: 110px;">JSON Identifier</label>
						${iptSourceJson}
					</div>
					<div class="ve-flex-v-center mb-2" style="gap: 8px;">
						<label class="ve-muted no-shrink" style="min-width: 110px;">Abbreviation</label>
						${iptSourceAbv}
					</div>
					<div class="ve-flex-v-center mb-2" style="gap: 8px;">
						<label class="ve-muted no-shrink" style="min-width: 110px;">Full Name</label>
						${iptSourceFull}
					</div>
					<div class="ve-flex-v-center" style="gap: 8px;">
						<label class="ve-muted no-shrink" style="min-width: 110px;">Version</label>
						${iptSourceVersion}
					</div>
				</div>
				<div class="mb-3 p-2" style="border: 1px solid var(--bs-border-color); border-radius: 4px;">
					<div class="mb-2"><strong>Export Options</strong></div>
					<div class="ve-flex-v-center mb-2" style="gap: 8px; flex-wrap: wrap;">
						<label class="ve-muted no-shrink" style="min-width: 110px;">Presentation</label>
						${selPresentation}
					</div>
					<p class="ve-muted">Playable keeps live-use rules, folds represented benefits, and moves build-only instructions to the report. Complete and manual picks retain source rules. Legacy Compact can omit mechanics; inspect its warnings.</p>
					<div class="ve-flex-v-center mb-2" style="gap: 8px;">
						<label class="ve-muted no-shrink" style="min-width: 110px;">Defenses</label>
						${selDefenseMode}
					</div>
					<div class="ve-flex-v-center mb-2" style="gap: 8px;">
						<label class="ve-muted no-shrink" style="min-width: 110px;">Unarmed</label>
						${selUnarmed}
					</div>
					<div class="ve-flex-v-center mb-2" style="gap: 8px;">
						<label class="ve-muted no-shrink" style="min-width: 110px;">Features</label>
						${selFeatures}
					</div>
					${wrpFeaturePicker}
					<div class="ve-flex-v-center mb-2" style="gap: 8px; flex-wrap: wrap;">
						<label class="ve-muted no-shrink" style="min-width: 110px;">CR</label>
						${selCrMode}
						${selCrEstimator}
						${iptCrManual}
						<label class="ve-flex-v-center ve-muted" style="gap: 4px; font-size: 0.85rem;">${cbCrBreakdown} Show CR breakdown</label>
						<label class="ve-flex-v-center ve-muted" style="gap: 4px; font-size: 0.85rem;" title="Adds an out-of-fiction &quot;Level Signal&quot; trait naming the source character's level and classes">${cbLevelSignal} Level signal</label>
					</div>
					<div class="ve-flex-v-center mb-2" style="gap: 12px; flex-wrap: wrap; font-size: 0.85rem;">
						<label class="ve-flex-v-center" style="gap: 4px;" title="Leftover effects not already promoted to abilities, defenses, or skills (smart filter)">${cbCustomMods} Leftover modifiers</label>
						<label class="ve-flex-v-center" style="gap: 4px;">${cbCustomAbs} Custom abilities</label>
						<label class="ve-flex-v-center" style="gap: 4px;">${cbMethods} Combat methods</label>
					</div>
					<div class="ve-flex-v-center" style="gap: 8px; flex-wrap: wrap;">
						<label class="ve-flex-v-center" style="gap: 4px; font-size: 0.85rem;">${cbLegendary} Legendary framing</label>
						<label class="ve-muted" style="font-size: 0.85rem;">Actions</label>
						${iptLegendaryActions}
						<label class="ve-muted" style="font-size: 0.85rem;">Resistances/day</label>
						${iptLegendaryRes}
					</div>
					<p class="ve-muted mb-0 mt-2" style="font-size: 0.8rem;">
						Persistent defenses = stable baseline. Active-State includes currently toggled effects. Legendary options are off by default.
					</p>
				</div>
				${wrpPreviewStatblock}
			</div>`.appendTo(modalInner);

			renderFeaturePicker();
			await pRefreshPreview();

			const btnCancel = e_({tag: "button", clazz: "ve-btn ve-btn-default", txt: "Close", click: () => doClose(false)});

			const btnRefresh = e_({tag: "button",
				clazz: "ve-btn ve-btn-default",
				click: async () => {
					await pRefreshPreview();
				}});
			btnRefresh.innerHTML = `<span class="glyphicon glyphicon-refresh"></span> Refresh Preview`;

			const getBrewPayload = () => exportBundle.document;

			const btnCopy = e_({tag: "button",
				clazz: "ve-btn ve-btn-default",
				click: async () => {
					if (!await pRefreshPreview() || !canExport()) return;
					const payload = getBrewPayload();
					await MiscUtil.pCopyTextToClipboard(JSON.stringify(payload, null, 2));
					const nItems = payload.item?.length || 0;
					JqueryUtil.doToast({
						type: "success",
						content: nItems
							? `NPC homebrew JSON copied to clipboard, with ${nItems} custom item${nItems === 1 ? "" : "s"}.`
							: "NPC homebrew JSON copied to clipboard!",
					});
				}});
			btnCopy.innerHTML = `<span class="glyphicon glyphicon-copy"></span> Copy JSON`;

			const btnDownload = e_({tag: "button",
				clazz: "ve-btn ve-btn-default",
				click: async () => {
					if (!await pRefreshPreview() || !canExport()) return;

					const validation = getValidation();
					if (validation.errors.length || validation.warnings.length) {
						const details = this._getValidationIssueSummary(validation, {maxErrors: 2, maxWarnings: 2});
						JqueryUtil.doToast({
							type: "warning",
							content: `Downloaded with validation issues (${validation.errors.length} error(s), ${validation.warnings.length} warning(s)). ${details}`.trim(),
						});
					}

					// Note: DataUtil.userDownload appends ".json" itself — pass bare basename.
					const basename = (monster.name || "npc").replace(/[^a-zA-Z0-9]/g, "_");
					const payload = getBrewPayload();
					DataUtil.userDownload(
						basename,
						payload,
						{fileType: "homebrew"},
					);
					const report = CharacterSheetNpcExporter.getExportReport(monster);
					if (report.omissions.length || report.reductions?.length || report.crEstimate) DataUtil.userDownload(`${basename}_export_report`, report);
					const nItems = payload.item?.length || 0;
					JqueryUtil.doToast({
						type: "success",
						content: nItems
							? `Downloaded ${basename}.json with ${nItems} custom item${nItems === 1 ? "" : "s"}.`
							: `Downloaded ${basename}.json`,
					});
				}});
			btnDownload.innerHTML = `<span class="glyphicon glyphicon-download"></span> Download JSON`;

			const btnSave = e_({tag: "button",
				clazz: "ve-btn ve-btn-primary",
				click: async () => {
					if (!await pRefreshPreview() || !canExport()) return;
					await this._pSaveNpcToEditableBrew(monster, {sourceMeta, companionItems, companionMonsters: exportBundle.document.monster.slice(1)});
				}});
			btnSave.innerHTML = `<span class="glyphicon glyphicon-floppy-disk"></span> Save to Homebrew`;

			ee`<div class="ve-flex-v-center ve-flex-h-right mt-3" style="gap: 6px; flex-wrap: wrap;">
				${btnCancel}
				${btnRefresh}
				${btnCopy}
				${btnDownload}
				${btnSave}
			</div>`.appendTo(modalInner);
		} catch (e) {
			// eslint-disable-next-line no-console
			console.error("NPC export failed:", e);
			JqueryUtil.doToast({type: "danger", content: "Failed to build NPC statblock from character."});
		}
	}

	_escapeHtml (text) {
		return String(text ?? "")
			.replace(/&/g, "&amp;")
			.replace(/</g, "&lt;")
			.replace(/>/g, "&gt;")
			.replace(/"/g, "&quot;")
			.replace(/'/g, "&#39;");
	}

	async _pGetNpcExportSourceConfig () {
		const stored = await StorageUtil.pGetForPage(CharacterSheetExport._STORAGE_KEY_NPC_SOURCE_CONFIG);
		return CharacterSheetNpcExporter.getSanitizedSourceConfig(stored || {});
	}

	async _pSetNpcExportSourceConfig (sourceConfig) {
		await StorageUtil.pSetForPage(CharacterSheetExport._STORAGE_KEY_NPC_SOURCE_CONFIG, sourceConfig);
	}

	_getSanitizedNpcExportOptions (opts = {}) {
		return CharacterSheetNpcExporter.getSanitizedExportOptions(opts);
	}

	async _pGetNpcExportOptions () {
		const stored = await StorageUtil.pGetForPage(CharacterSheetExport._STORAGE_KEY_NPC_EXPORT_OPTIONS);
		return this._getSanitizedNpcExportOptions(stored || {});
	}

	async _pSetNpcExportOptions (options) {
		await StorageUtil.pSetForPage(
			CharacterSheetExport._STORAGE_KEY_NPC_EXPORT_OPTIONS,
			this._getSanitizedNpcExportOptions(options),
		);
	}

	_getValidationErrorMessage (validation) {
		const messages = validation.errors.slice(0, 3).join(" ");
		const extraCount = Math.max(0, validation.errors.length - 3);
		if (!messages) return "Exported NPC is missing required fields and cannot be saved.";
		if (!extraCount) return `Cannot save NPC: ${messages}`;
		return `Cannot save NPC: ${messages} (+${extraCount} more issue${extraCount === 1 ? "" : "s"}).`;
	}

	_getValidationIssueSummary (validation, {maxErrors = 2, maxWarnings = 2} = {}) {
		const errorPreview = validation.errors.slice(0, maxErrors);
		const warningPreview = validation.warnings.slice(0, maxWarnings);

		const parts = [];
		if (errorPreview.length) {
			const extraErrors = Math.max(0, validation.errors.length - errorPreview.length);
			parts.push(`Errors: ${errorPreview.join(" ")}${extraErrors ? ` (+${extraErrors} more)` : ""}`);
		}
		if (warningPreview.length) {
			const extraWarnings = Math.max(0, validation.warnings.length - warningPreview.length);
			parts.push(`Warnings: ${warningPreview.join(" ")}${extraWarnings ? ` (+${extraWarnings} more)` : ""}`);
		}

		return parts.join(" ");
	}

	/**
	 * Make bundled items hoverable in the export preview.
	 *
	 * The preview renders the monster before any of it has been saved anywhere, so a
	 * bundled item exists only as a JS object we are holding. `{@item Name|CSHEET}`
	 * therefore renders a link whose hover resolves against an empty cache and silently
	 * shows nothing — the payload was right, but the preview could not prove it.
	 *
	 * Seeding the DataLoader cache directly is the same mechanism the sheet already uses
	 * for Ar8 variant-component items and for its loaded class/subclass/optfeature
	 * entities (see `_pPreCacheEntityData` / `_registerLoadedHoverEntities` in
	 * `charactersheet.js`). It is synchronous, so there is no first-hover race, and it
	 * keys on `source` + the item hash builder — exactly what the rendered link queries.
	 *
	 * Registering under the *current* export source is why this reruns whenever the
	 * monster is rebuilt: changing the source in this dialog changes the item's hash.
	 */
	async _pGetNpcCompanionCreatures () {
		const references = CharacterSheetNpcExporter.getCompanionSourceUids(this._state);
		return Promise.all(references.map(async reference => {
			const hash = UrlUtil.URL_TO_HASH_BUILDER[UrlUtil.PG_BESTIARY](reference);
			const creature = await DataLoader.pCacheAndGet(UrlUtil.PG_BESTIARY, reference.source, hash);
			if (!creature) throw new Error(`Companion source ${reference.name}|${reference.source} is unavailable. Load its source book and refresh the preview.`);
			return creature;
		}));
	}

	_registerNpcCreatureHovers (monsters) {
		if (typeof DataLoader === "undefined" || typeof DataLoader._pCache_addToCache !== "function") return;
		const forCache = monsters.map(monster => ({...MiscUtil.copyFast(monster), __prop: "monster"}));
		DataLoader._pCache_addToCache({allDataMerged: {monster: forCache}, propAllowlist: new Set(["monster"])});
	}

	_registerCompanionItemHovers (items) {
		if (!items?.length) return;
		if (typeof DataLoader === "undefined" || typeof DataLoader._pCache_addToCache !== "function") return;
		try {
			// Cached entities are shared and long-lived; the payload copy must not gain a
			// `__prop` the schema would reject on download.
			const forCache = items.map(item => ({...item, __prop: "item"}));
			DataLoader._pCache_addToCache({allDataMerged: {item: forCache}, propAllowlist: new Set(["item"])});
		} catch (e) {
			// Non-critical: the export payload is unaffected, only the preview hover.
			// eslint-disable-next-line no-console
			console.warn("[CharSheet] Failed to register companion items for hovers:", e);
		}
	}

	_getNpcCopyName ({name, existingMonsters}) {
		const usedNames = new Set((existingMonsters || []).map(it => it?.name?.toLowerCase()).filter(Boolean));
		if (!usedNames.has(name.toLowerCase())) return name;
		const base = `${name} (Copy)`;
		if (!usedNames.has(base.toLowerCase())) return base;

		for (let i = 2; i < 1000; i++) {
			const candidate = `${name} (Copy ${i})`;
			if (!usedNames.has(candidate.toLowerCase())) return candidate;
		}

		return `${name} (Copy ${CryptUtil.uid().slice(0, 6)})`;
	}

	async _pSaveNpcToEditableBrew (monster, {sourceMeta = null, companionItems = [], companionMonsters = []} = {}) {
		if (typeof BrewUtil2 === "undefined") {
			JqueryUtil.doToast({type: "danger", content: "Homebrew utilities are not available."});
			return;
		}

		const validation = CharacterSheetNpcExporter.getValidationIssues(monster);
		for (const companion of companionMonsters) {
			const issues = CharacterSheetNpcExporter.getValidationIssues(companion, {isCompanion: true});
			validation.errors.push(...issues.errors.map(error => `${companion.name}: ${error}`));
			validation.warnings.push(...issues.warnings.map(warning => `${companion.name}: ${warning}`));
		}
		if (validation.errors.length) {
			const details = this._getValidationIssueSummary(validation, {maxErrors: 3, maxWarnings: 0});
			JqueryUtil.doToast({type: "danger", content: `${this._getValidationErrorMessage(validation)} ${details}`.trim()});
			return;
		}
		if (validation.warnings.length) {
			const details = this._getValidationIssueSummary(validation, {maxErrors: 0, maxWarnings: 3});
			JqueryUtil.doToast({
				type: "warning",
				content: `Saving with ${validation.warnings.length} validation warning${validation.warnings.length === 1 ? "" : "s"}. ${details}`.trim(),
			});
		}

		try {
			const brew = await BrewUtil2.pGetOrCreateEditableBrewDoc();
			const sourceJson = monster.source || CharacterSheetNpcExporter.SOURCE_JSON_DEFAULT;
			sourceMeta ||= CharacterSheetNpcExporter.getDefaultSourceMeta({sourceJson});

			const brewMonsters = brew.body?.monster || [];
			const existing = brewMonsters.find(it => it.name?.toLowerCase() === monster.name.toLowerCase() && it.source?.toLowerCase() === monster.source.toLowerCase());

			let isOverwrite = true;
			let finalName = monster.name;
			if (existing) {
				const choice = await InputUiUtil.pGetUserEnum({
					title: "NPC Already Exists",
					values: ["Overwrite existing", "Save as copy", "Cancel"],
					default: 0,
					isResolveItem: true,
					elePost: ee`<p class="ve-muted mt-2 mb-0">A monster named <strong>${this._escapeHtml(existing.name)}</strong> with source <strong>${this._escapeHtml(existing.source)}</strong> already exists in editable homebrew.</p>`,
				});

				if (!choice || choice === "Cancel") return;
				if (choice === "Save as copy") {
					isOverwrite = false;
					finalName = this._getNpcCopyName({name: monster.name, existingMonsters: brewMonsters});
				}
			}

			const next = MiscUtil.copyFast(await BrewUtil2.pGetOrCreateEditableBrewDoc());
			const sources = (next.body._meta ||= {}).sources ||= [];
			if (!sources.some(src => src.json === sourceJson)) sources.push(sourceMeta);
			const stored = next.body.monster ||= [];
			const sameSource = stored.filter(entry => entry.source?.toLowerCase() === sourceJson.toLowerCase());
			if (!isOverwrite) finalName = this._getNpcCopyName({name: monster.name, existingMonsters: sameSource});
			const names = new Map([[`${monster.name}|${monster.source}`.toLowerCase(), finalName]]);
			const toSave = [{...MiscUtil.copyFast(monster), name: finalName, uniqueId: isOverwrite ? (existing?.uniqueId || CryptUtil.uid()) : CryptUtil.uid()}];
			const ownerLink = `{@creature ${monster.name}|${monster.source}}`;
			for (const companion of companionMonsters) {
				const desiredName = companion.name.startsWith(`${monster.name} - `) ? `${finalName}${companion.name.slice(monster.name.length)}` : companion.name;
				const owned = sameSource.filter(entry =>
					entry.name.slice(0, desiredName.length).toLowerCase() === desiredName.toLowerCase()
					&& /^(?: \(Copy(?: \d+)?\))?$/i.test(entry.name.slice(desiredName.length))
					&& entry.trait?.some(trait => trait.name === "Owner" && JSON.stringify(trait.entries).includes(ownerLink)));
				const previous = isOverwrite && owned.length === 1 ? owned[0] : null;
				const isOwned = !!previous;
				const name = isOwned ? previous.name : this._getNpcCopyName({name: desiredName, existingMonsters: [...sameSource, ...toSave]});
				names.set(`${companion.name}|${companion.source}`.toLowerCase(), name);
				toSave.push({...MiscUtil.copyFast(companion), name, uniqueId: isOwned ? (previous.uniqueId || CryptUtil.uid()) : CryptUtil.uid()});
			}
			for (const entity of toSave) {
				const rewritten = CharacterSheetNpcExporter._mapExportEntryStrings(entity, value => value.replace(/\{@creature ([^|}]+)\|([^|}]+)([^}]*)\}/g, (tag, name, source, tail) => {
					const renamed = names.get(`${name}|${source}`.toLowerCase());
					return renamed ? `{@creature ${renamed}|${source}${tail}}` : tag;
				}));
				const index = stored.findIndex(entry => entry.uniqueId === rewritten.uniqueId);
				if (index < 0) stored.push(rewritten);
				else stored[index] = rewritten;
			}
			for (const item of companionItems) {
				const items = next.body.item ||= [];
				const index = items.findIndex(entry => entry.name === item.name && entry.source === item.source);
				const value = {...item, uniqueId: items[index]?.uniqueId || CryptUtil.uid()};
				if (index < 0) items.push(value);
				else items[index] = value;
			}
			await BrewUtil2.pSetEditableBrewDoc(next);

			JqueryUtil.doToast({
				type: "success",
				content: `Saved ${finalName} to editable homebrew${companionMonsters.length ? ` with ${companionMonsters.length} linked companion creature(s)` : ""}${companionItems.length ? ` and ${companionItems.length} custom item(s)` : ""}.`,
			});
		} catch (e) {
			// eslint-disable-next-line no-console
			console.error("Failed to save NPC to homebrew:", e);
			JqueryUtil.doToast({type: "danger", content: "Failed to save NPC to editable homebrew."});
		}
	}

	_openPdfPrintView () {
		const pdf = new CharacterSheetPdf(this._state, {skillsList: this._page.getSkillsList?.() || []});
		const html = pdf.generate();
		const printWindow = window.open("", "_blank");
		if (!printWindow) {
			JqueryUtil.doToast({type: "warning", content: "Pop-up blocked! Please allow pop-ups for this site to open the print view."});
			return;
		}
		printWindow.document.open();
		printWindow.document.write(html);
		printWindow.document.close();
		try {
			printWindow.document.title = `${this._state.getName() || "Character"} — Character Sheet`;
		} catch (e) {
			// Cross-origin or closed window — ignore
		}
	}

	_printCharacter () {
		document.body.classList.add("charsheet-printing");
		window.print();
		setTimeout(() => {
			document.body.classList.remove("charsheet-printing");
		}, 1000);
	}

	async _saveCharacter () {
		try {
			if (await this._page.saveCharacter() === false) return;
			JqueryUtil.doToast({type: "success", content: "Character saved!"});
		} catch (err) {
			// eslint-disable-next-line no-console
			console.error("Save error:", err);
			JqueryUtil.doToast({type: "danger", content: "Failed to save character."});
		}
	}

	// Export to various formats
	toFoundryVTT () {
		// Convert character data to Foundry VTT format
		const data = this._state.toJSON();

		return {
			name: data.name,
			type: "character",
			system: {
				abilities: {
					str: {value: data.abilities.str.base + (data.abilities.str.bonus || 0)},
					dex: {value: data.abilities.dex.base + (data.abilities.dex.bonus || 0)},
					con: {value: data.abilities.con.base + (data.abilities.con.bonus || 0)},
					int: {value: data.abilities.int.base + (data.abilities.int.bonus || 0)},
					wis: {value: data.abilities.wis.base + (data.abilities.wis.bonus || 0)},
					cha: {value: data.abilities.cha.base + (data.abilities.cha.bonus || 0)},
				},
				attributes: {
					hp: {value: data.hp.current, max: data.hp.max, temp: data.hp.temp},
					ac: {value: this._state.getArmorClass()},
					speed: data.speed,
				},
				details: {
					level: this._state.getTotalLevel(),
					race: data.race?.name,
					background: data.background?.name,
				},
			},
			items: [
				...data.classes.map(cls => ({
					name: cls.name,
					type: "class",
					system: {levels: cls.level},
				})),
				...data.inventory.items.map(item => ({
					name: item.name,
					type: item.type === "weapon" ? "weapon" : item.type === "armor" ? "equipment" : "loot",
					system: {quantity: item.quantity},
				})),
			],
		};
	}

	toRoll20 () {
		// Convert to Roll20 character JSON format
		const data = this._state.toJSON();

		return {
			schema_version: 2,
			name: data.name,
			attribs: [
				{name: "strength", current: this._state.getAbilityTotal("str")},
				{name: "dexterity", current: this._state.getAbilityTotal("dex")},
				{name: "constitution", current: this._state.getAbilityTotal("con")},
				{name: "intelligence", current: this._state.getAbilityTotal("int")},
				{name: "wisdom", current: this._state.getAbilityTotal("wis")},
				{name: "charisma", current: this._state.getAbilityTotal("cha")},
				{name: "hp", current: data.hp.current, max: data.hp.max},
				{name: "ac", current: this._state.getArmorClass()},
				{name: "speed", current: data.speed.walk},
				{name: "level", current: this._state.getTotalLevel()},
				{name: "race", current: data.race?.name || ""},
				{name: "class", current: data.classes.map(c => c.name).join("/") || ""},
			],
		};
	}
}

globalThis.CharacterSheetExport = CharacterSheetExport;

export {CharacterSheetExport};
