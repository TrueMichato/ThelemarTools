import {SourceUiUtil} from "../utils-ui/utils-ui-sourcebuilder.js";
import {BESTIARY_QUICK_ACTIONS_REGISTRY, BestiaryQuickActionsOperations} from "./bestiary-quick-actions-engine.js";
import {BestiaryQuickActionsStructuredEditor} from "./bestiary-quick-actions-structured.js";
import {CREATURE_ENTRY_SECTIONS, getCreatureEntryMatches, pLoadCreatureEntryLibrary} from "./bestiary-entry-library.js";
import {pRenderCreatureTransformationEditor} from "./bestiary-transformation-editor.js";

const _PROPS_ENTRY = ["trait", "action", "bonus", "reaction", "legendary", "mythic", "spellcasting"];
const _PROPS_ABILITY = ["str", "dex", "con", "int", "wis", "cha"];
const _QUICK_EDIT_PANES = Object.freeze([
	{key: "core", label: "Stats"},
	{key: "trait", label: "Traits"},
	{key: "spellcasting", label: "Spellcasting"},
	{key: "action", label: "Actions"},
	{key: "bonus", label: "Bonus Actions"},
	{key: "reaction", label: "Reactions"},
	{key: "legendary", label: "Legendary"},
	{key: "mythic", label: "Mythic"},
]);
const _DAMAGE_TYPE_TO_FULL = {
	A: "acid",
	B: "bludgeoning",
	C: "cold",
	F: "fire",
	O: "force",
	L: "lightning",
	N: "necrotic",
	P: "piercing",
	I: "poison",
	Y: "psychic",
	R: "radiant",
	S: "slashing",
	T: "thunder",
};
const _AREA_TRAIT_META = Object.freeze({
	"acidic nature": {effects: [{type: "defense", prop: "resist", values: ["acid"], upgradeToImmunity: true}]},
	"armor of decay": {effects: [
		{type: "defense", prop: "resist", values: ["necrotic"]},
		{type: "defense", prop: "immune", values: ["poison"]},
		{type: "conditionImmune", values: ["poisoned"]},
	]},
	"fungal infestation": {effects: [{type: "defense", prop: "immune", values: ["poison"]}]},
	"low-light senses": {
		choice: {
			label: "Sense",
			options: ["blindsight 60 ft.", "darkvision 60 ft."],
		},
		fnEffects: choice => [{type: "sense", value: choice}],
	},
	"of unusual size": {effects: [{type: "sizeHitDice", from: ["T", "S"], to: "M", dieFaces: 8}]},
	"rockbreaker": {effects: [{type: "speed", mode: "burrow", value: 30}]},
	"ruin climber": {effects: [{type: "speed", mode: "climb", equalTo: "walk"}]},
	"shadow blend": {effects: [{
		type: "addEntry",
		section: "bonus",
		entry: {
			name: "Shadow Blend",
			entries: ["While in dim light or darkness, the creature takes the Hide action."],
		},
	}]},
	"touch of rot": {effects: [{
		type: "augmentMeleeDamage",
		text: "The attack deals {@damage PB} extra necrotic damage.",
	}]},
	"underground senses": {
		choice: {
			label: "Sense",
			options: ["darkvision 300 ft.", "tremorsense 120 ft.", "blindsight 60 ft."],
		},
		fnEffects: choice => [{type: "sense", value: choice}],
	},
	"undying hunger": {effects: [{type: "sense", value: "blindsight 30 ft. (living creatures only)"}]},
	"used to filth": {effects: [
		{type: "defense", prop: "resist", values: ["poison"], upgradeToImmunity: true},
		{type: "conditionImmune", values: ["poisoned"]},
	]},
	"living forest": {
		exclusions: [
			"Mist lightly obscures the area",
			"The area is difficult terrain",
			"Disadvantage on saves to maintain concentration",
			"Extinguishes magical darkness from spells of 3rd level or lower",
		],
	},
});

function _copy (value) {
	if (value == null) return value;
	if (globalThis.structuredClone) return globalThis.structuredClone(value);
	return JSON.parse(JSON.stringify(value));
}

function _getElement (tag, {clazz = "", text = null, attrs = null} = {}) {
	const ele = document.createElement(tag);
	if (clazz) ele.className = clazz;
	if (text != null) ele.textContent = text;
	Object.entries(attrs || {}).forEach(([key, value]) => {
		if (value == null) return;
		ele.setAttribute(key, value);
	});
	return ele;
}

function _getButton ({text, clazz = "ve-btn ve-btn-default ve-btn-sm", title = null, onClick}) {
	const btn = _getElement("button", {clazz, text, attrs: {type: "button", title}});
	btn.addEventListener("click", onClick);
	return btn;
}

function _getUid (ent) {
	return `${ent.name || ""}|${ent.source || ""}`.toLowerCase();
}

function _getOperationId () {
	return globalThis.CryptUtil?.uid?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function _getNumber (value) {
	if (typeof value === "number") return value;
	const num = Number(`${value || ""}`.replace(/^\+/, ""));
	return Number.isFinite(num) ? num : 0;
}

function _getAbilityMod (score) {
	return Math.floor((_getNumber(score) - 10) / 2);
}

function _getDamageAverage ({dice, bonus}) {
	const match = /^(?<count>\d+)d(?<faces>\d+)$/.exec(`${dice}`.trim());
	if (!match) return null;
	return Math.floor(Number(match.groups.count) * (Number(match.groups.faces) + 1) / 2 + bonus);
}

function _isEqual (a, b) {
	return JSON.stringify(a) === JSON.stringify(b);
}

function _isMinion (monster) {
	const tags = typeof monster.type === "object" && Array.isArray(monster.type.tags)
		? monster.type.tags
		: [];
	return tags.some(tag => `${typeof tag === "object" ? tag.tag : tag}`.toLowerCase() === "minion")
		|| (monster.trait || []).some(entry => `${entry.name || ""}`.toLowerCase() === "minion");
}

function _getAreaTraitMeta (trait, choices = {}) {
	const meta = _AREA_TRAIT_META[`${trait.name || ""}`.toLowerCase()] || {};
	return {
		effects: _copy(meta.fnEffects ? meta.fnEffects(choices.choice) : meta.effects || []),
		exclusions: meta.exclusions || null,
		choice: meta.choice || null,
	};
}

function _getAreaTraitEntries (trait, choices) {
	const entries = _copy(trait.entries);
	if (`${trait.name}`.toLowerCase() !== "living forest" || !choices.exclusions?.length) return entries;
	const excluded = new Set(choices.exclusions);
	entries[0] = entries[0]
		.replace(
			excluded.has("Mist lightly obscures the area") ? "Mist lightly obscures that area, and " : /$^/,
			"",
		)
		.replace(
			excluded.has("The area is difficult terrain") ? "colorful vines and shifting foliage make its ground difficult terrain. " : /$^/,
			"",
		)
		.replace(
			excluded.has("Disadvantage on saves to maintain concentration") ? "Teasing voices laugh and whisper, giving other creatures in that area disadvantage on saving throws made to maintain concentration on spells and similar effects. " : /$^/,
			"",
		)
		.replace(
			excluded.has("Extinguishes magical darkness from spells of 3rd level or lower") ? "Flickering lights extinguish magical darkness in that area created by spells of 3rd level or lower. " : /$^/,
			"",
		)
		.replace(/\s*\(When adding this trait to a creature,[^)]+\)\s*$/, "")
		.replace(/(^|[.!?]\s+)([a-z])/g, (...match) => `${match[1]}${match[2].toUpperCase()}`);
	return entries;
}

function _getItemEntryText (entries) {
	return JSON.stringify(entries || []);
}

function _getItemAbilityDestination (entries) {
	const text = _getItemEntryText(entries);
	if (/\bbonus action\b/i.test(text)) return "bonus";
	if (/\breaction\b/i.test(text)) return "reaction";
	if (/\b(?:(?:magic|utilize)\s+)?action\b/i.test(text)) return "action";
	return "trait";
}

export class BestiaryQuickActionsItemAnalyzer {
	static analyze (item) {
		const blocks = [];
		const addBlock = ({name, entries}) => {
			if (!entries?.length) return;
			blocks.push({
				name: name || item.name,
				entries: _copy(entries),
				destination: _getItemAbilityDestination(entries),
				isEnabled: true,
			});
		};
		(item.entries || []).forEach(entry => {
			if (entry && typeof entry === "object" && entry.name && Array.isArray(entry.entries)) {
				addBlock({name: entry.name, entries: entry.entries});
				return;
			}
			addBlock({name: item.name, entries: [entry]});
		});
		return blocks;
	}

	static isConditional (item) {
		if (!item?.entries?.length) return false;
		const text = _getItemEntryText(item.entries);
		return /\b(?:activate|animate|command word|bonus action|until|for (?:1|one) minute|while (?:active|animated))\b/i.test(text);
	}
}

export class BestiaryQuickActionsUi {
	static _registry = BESTIARY_QUICK_ACTIONS_REGISTRY;
	static _modalOpenCount = 0;
	static _cache = {
		areaTraits: null,
		legendaryGroups: null,
		items: null,
	};

	static getRuleUid (rule) {
		if (typeof rule?.name !== "string" || !rule.name.trim() || typeof rule?.source !== "string" || !rule.source.trim()) {
			throw new Error("A loaded statblock rule must have a name and source.");
		}
		return _getUid(rule);
	}

	static getButtonHtml ({monster, registry = this._registry} = {}) {
		const count = registry.getOperations({monster}).length;
		const title = count
			? `Quick Actions (${count} temporary change${count === 1 ? "" : "s"})`
			: "Quick Actions";

		return `<button type="button" class="bqa__btn-open ve-btn ve-btn-xs ve-btn-default ve-lst-is-exporting-image__hidden no-print" data-bqa-open="true" data-has-override="${count ? "true" : "false"}" aria-label="${title.qq()}" title="${title.qq()}"><span class="glyphicon glyphicon-pencil" aria-hidden="true"></span></button>`;
	}

	static async pOpen ({monster, registry = this._registry, pFnOnSave = null, automationVersion = 2, transformationCallbacks = {}, legendaryGroupContext = null} = {}) {
		if (!monster) throw new Error("A creature is required to open Bestiary Quick Actions.");
		// Bestiary filter items are UI metadata, not part of the editable statblock.
		monster = {...monster};
		delete monster._fSources;

		let unsubscribe = null;
		let isOpen = true;
		// Filled by the Quick Edit section while it is mounted; guards closing or switching away from an unsaved draft.
		const draftGuard = {isDirty: () => false, isConfirming: () => false, requestLeave: null};
		let isLeaveConfirmed = false;
		const canLeaveDraft = ({label, proceed}) => {
			if (isLeaveConfirmed || activeSection !== "edit" || !draftGuard.isDirty() || draftGuard.isConfirming() || !draftGuard.requestLeave) return true;
			draftGuard.requestLeave({
				label,
				proceed: () => {
					isLeaveConfirmed = true;
					try { proceed(); } finally { isLeaveConfirmed = false; }
				},
			});
			return false;
		};
		const onClose = () => {
			isOpen = false;
			unsubscribe?.();
			this._modalOpenCount = Math.max(0, this._modalOpenCount - 1);
			if (!this._modalOpenCount) document.body.classList.remove("bqa__modal-active");
		};
		const {eleModalInner, eleModalFooter, doClose} = UiUtil.getShowModal({
			title: `Quick Actions — ${monster._displayName || monster.name}`,
			isUncappedWidth: true,
			isUncappedHeight: true,
			isHeaderBorder: true,
			hasFooter: true,
			cbClose: onClose,
			fnCanClose: () => canLeaveDraft({label: "Discard and close", proceed: () => doClose()}),
		});
		this._modalOpenCount++;
		document.body.classList.add("bqa__modal-active");

		eleModalInner.classList.add("ve-p-0");
		eleModalInner.parentElement.classList.add("bqa__modal");

		const workspace = _getElement("div", {clazz: "bqa__workspace"});
		const rail = _getElement("aside", {clazz: "bqa__rail"});
		const body = _getElement("div", {clazz: "bqa__body"});
		const status = _getElement("div", {clazz: "bqa__status"});
		const nav = _getElement("div", {clazz: "bqa__nav", attrs: {role: "tablist", "aria-label": "Quick action categories"}});
		const changes = _getElement("div", {clazz: "bqa__changes"});
		const toolbar = _getElement("div", {clazz: "bqa__toolbar"});
		const title = _getElement("h3", {clazz: "bqa__title"});
		const content = _getElement("div", {clazz: "bqa__content"});

		rail.append(status, nav, changes);
		toolbar.append(title);
		body.append(toolbar, content);
		workspace.append(rail, body);
		eleModalInner.append(workspace);

		const sections = [
			{id: "minion", label: "Minion", icon: "glyphicon-user"},
			{id: "transformation", label: "Templates", icon: "glyphicon-refresh"},
			{id: "area", label: "Area Traits", icon: "glyphicon-tree-conifer"},
			{id: "lair", label: "Lair Actions", icon: "glyphicon-home"},
			{id: "item", label: "Magic Item", icon: "glyphicon-certificate"},
			{id: "edit", label: "Quick Edit", icon: "glyphicon-edit"},
		];
		let activeSection = "minion";
		let savedOperationId = null;
		let renderRequest = 0;
		const panelId = `bqa-panel-${_getOperationId()}`;
		content.id = panelId;
		content.setAttribute("role", "tabpanel");

		const navButtons = new Map();
		const pRenderActive = async ({focusSavedForm = false} = {}) => {
			const request = ++renderRequest;
			navButtons.forEach((btn, id) => {
				btn.setAttribute("aria-selected", id === activeSection ? "true" : "false");
				btn.tabIndex = id === activeSection ? 0 : -1;
			});
			content.setAttribute("aria-labelledby", navButtons.get(activeSection)?.id);
			title.textContent = sections.find(it => it.id === activeSection)?.label || "Quick Actions";
			content.replaceChildren(_getElement("div", {clazz: "ve-flex-vh-center ve-h-100", text: "Loading…"}));

			try {
				switch (activeSection) {
					case "minion": return this._pRenderMinion({content, monster, registry});
					case "transformation": {
						await this._pRenderTransformation({content,
							monster,
							registry,
							automationVersion,
							...transformationCallbacks,
							savedOperationId,
							onCancel: () => {
								const ownerId = savedOperationId;
								savedOperationId = null;
								activeSection = "minion";
								return pRenderActive().then(() => {
									changes.querySelectorAll("button[data-saved-operation-id]").forEach(node => {
										if (node.dataset.savedOperationId === ownerId) {
											node.focus();
											node.scrollIntoView({block: "nearest", inline: "nearest"});
										}
									});
								});
							},
							isCurrent: () => isOpen && request === renderRequest,
							setCommitBusy: busy => {
								if (busy) {
									workspace.querySelectorAll("button, input, select, textarea").forEach(node => {
										node.dataset.transformationWasDisabled = String(node.disabled);
										node.disabled = true;
									});
								} else {
									workspace.querySelectorAll("[data-transformation-was-disabled]").forEach(node => {
										node.disabled = node.dataset.transformationWasDisabled === "true";
										delete node.dataset.transformationWasDisabled;
									});
								}
							}});
						if (focusSavedForm && isOpen && request === renderRequest) {
							const picker = content.querySelector("select[data-saved-form]");
							picker?.focus();
							picker?.scrollIntoView({block: "nearest", inline: "nearest"});
						}
						return;
					}
					case "area": return this._pRenderAreaTraits({content, monster, registry});
					case "lair": return await this._pRenderLairActions({content, monster, registry, legendaryGroupContext, isCurrent: () => isOpen && request === renderRequest});
					case "item": return this._pRenderMagicItem({content, monster, registry});
					case "edit": return this._pRenderQuickEdit({content, monster, registry, legendaryGroupContext, draftGuard});
					default: throw new Error(`Unknown Bestiary Quick Actions section "${activeSection}".`);
				}
			} catch (e) {
				if (!isOpen || request !== renderRequest) return;
				content.replaceChildren(this._getErrorState({
					message: e.message || "This quick action could not be loaded.",
					onRetry: () => pRenderActive(),
				}));
				if (activeSection !== "lair") setTimeout(() => { throw e; });
			}
		};

		sections.forEach(section => {
			const btn = _getElement("button", {
				clazz: "bqa__nav-btn",
				attrs: {
					type: "button",
					role: "tab",
					"aria-selected": section.id === activeSection ? "true" : "false",
				},
			});
			btn.id = `${panelId}-${section.id}`;
			btn.setAttribute("aria-controls", panelId);
			btn.tabIndex = section.id === activeSection ? 0 : -1;
			const icon = _getElement("span", {clazz: `glyphicon ${section.icon}`, attrs: {"aria-hidden": "true"}});
			btn.append(icon, document.createTextNode(section.label));
			btn.addEventListener("click", () => {
				if (section.id === activeSection && section.id === "edit") return;
				const proceed = () => {
					savedOperationId = null;
					activeSection = section.id;
					pRenderActive().then(null);
				};
				if (canLeaveDraft({label: `Discard and open ${section.label}`, proceed})) proceed();
			});
			btn.addEventListener("keydown", event => {
				const offset = ["ArrowRight", "ArrowDown"].includes(event.key) ? 1
					: ["ArrowLeft", "ArrowUp"].includes(event.key) ? -1 : 0;
				if (!offset && !["Home", "End"].includes(event.key)) return;
				event.preventDefault();
				const index = sections.findIndex(it => it.id === section.id);
				const next = event.key === "Home" ? 0 : event.key === "End" ? sections.length - 1
					: (index + offset + sections.length) % sections.length;
				navButtons.get(sections[next].id).click();
				navButtons.get(sections[next].id).focus();
			});
			navButtons.set(section.id, btn);
			nav.append(btn);
		});

		const renderStatus = () => {
			const operations = registry.getOperations({monster});
			const current = registry.getOverride({monster});
			const lifetime = registry.isPersistent ? "Saved in this encounter" : "Local override";
			const statusTitle = _getElement("div", {clazz: "bqa__status-title"});
			statusTitle.append(
				_getElement("span", {clazz: `glyphicon ${operations.length ? "glyphicon-pencil" : "glyphicon-ok"}`, attrs: {"aria-hidden": "true"}}),
				document.createTextNode(operations.length ? lifetime : "Source creature"),
			);
			const copy = _getElement("div", {
				clazz: "bqa__status-copy",
				text: operations.length
					? registry.isPersistent
						? `${operations.length} encounter edit${operations.length === 1 ? "" : "s"}. The original creature is untouched.`
						: `${operations.length} temporary change${operations.length === 1 ? "" : "s"}. Lost on refresh unless saved.`
					: "No statblock edits. The source creature is untouched.",
			});
			status.replaceChildren(statusTitle, copy);

			const btnSave = _getButton({
				text: "Save to Homebrew",
				clazz: "ve-btn ve-btn-primary ve-btn-sm",
				onClick: () => this._pSaveToHomebrew({monster: current, pFnOnSave}).then(null),
			});
			btnSave.disabled = !operations.length;
			const btnClear = _getButton({
				text: "Clear All",
				clazz: "ve-btn ve-btn-default ve-btn-sm",
				onClick: async () => {
					if (!operations.length) return;
					const isSure = await InputUiUtil.pGetUserBoolean({
						title: "Clear Statblock Changes",
						htmlDescription: `Remove every ${registry.isPersistent ? "encounter edit" : "local override"} for this statblock? The source creature will remain unchanged.`,
						textYes: "Clear Changes",
						textNo: "Cancel",
					});
					if (!isSure) return;
					await this._pApplyChange({registry, monster, removeIds: operations.map(it => it.id)});
				},
			});
			btnClear.disabled = !operations.length;
			toolbar.querySelectorAll("button").forEach(ele => ele.remove());
			toolbar.append(btnClear, btnSave);

			const changeTitle = _getElement("div", {
				clazz: "bqa__changes-summary",
				text: operations.length ? `Changes (${operations.length})` : "No changes yet",
			});
			const changeList = _getElement("div", {clazz: "bqa__list"});
			operations.forEach(operation => {
				const row = _getElement("div", {clazz: "bqa__row"});
				const main = _getElement("div", {clazz: "bqa__row-main"});
				main.append(
					_getElement("div", {clazz: "bqa__row-title", text: operation.label || this._getOperationLabel(operation)}),
					_getElement("div", {clazz: "bqa__row-meta", text: this._getOperationMeta(operation, {isPersistent: registry.isPersistent})}),
				);
				if (operation.type === "applyCreatureTransformation" && operation.data?.resolved?.frozenForms) {
					const forms = operation.data.resolved.frozenForms;
					main.append(_getElement("div", {clazz: "bqa__row-meta", text: `Saved form: ${forms.profiles.find(it => it.id === forms.activeForm).label}`}));
					const switchForm = _getButton({text: "Switch form",
						clazz: "ve-btn ve-btn-default ve-btn-xs",
						onClick: () => {
							savedOperationId = operation.id;
							activeSection = "transformation";
							pRenderActive({focusSavedForm: true}).then(null);
						}});
					switchForm.dataset.savedOperationId = operation.id;
					switchForm.setAttribute("aria-label", `Switch saved form for ${operation.data.resolved.identity.name} (${operation.data.resolved.identity.source}), owner ${operation.id}`);
					main.append(switchForm);
				}
				row.append(main, _getButton({
					text: "Remove",
					clazz: "ve-btn ve-btn-default ve-btn-xs",
					onClick: () => this._pApplyChange({registry, monster, removeIds: [operation.id]}),
				}));
				changeList.append(row);
			});
			changes.replaceChildren(changeTitle, changeList);
		};

		unsubscribe = registry.subscribe(() => {
			renderStatus();
			pRenderActive({focusSavedForm: savedOperationId != null}).then(null);
		});

		const btnClose = _getButton({text: "Done", onClick: () => doClose()});
		eleModalFooter.append(btnClose);

		renderStatus();
		await pRenderActive();
	}

	static async _pApplyChange ({registry, monster, addOperations = [], removeIds = [], error = null}) {
		try {
			const result = await registry.applyChanges({monster, addOperations, removeIds});
			if (!result) throw new Error("The statblock edit was not applied.");
			return true;
		} catch (e) {
			if (e.isEncounterStatblockSaved) {
				if (error) error.textContent = e.message;
				else JqueryUtil.doToast({type: "warning", content: e.message});
				return false;
			}
			if (error) error.textContent = e.message;
			else JqueryUtil.doToast({type: "danger", content: `Statblock edit failed: ${e.message}`});
			return false;
		}
	}

	static _getOperationLabel (operation) {
		switch (operation.type) {
			case "minion": return "Minion conversion";
			case "applyCreatureTransformation": return `Transformation: ${operation.data?.resolved?.identity?.name || "Recipe"}`;
			case "applyAreaTrait": return `Area trait: ${operation.data?.trait?.name || "Trait"}`;
			case "addEntry": return `Added ${operation.prop || "entry"}`;
			case "setLegendaryGroup": return "Lair actions";
			case "applyItem": return "Magic item";
			case "patch": return "Quick edit";
			default: return "Temporary change";
		}
	}

	static _getOperationMeta (operation, {isPersistent = false} = {}) {
		if (operation.type === "applyCreatureTransformation") return `${operation.data?.resolved?.identity?.source || "Unknown source"} · ${operation.data?.resolved?.manualReview?.length || 0} manual-review items`;
		if (operation.sourceName) return operation.sourceName;
		if (operation.data?.item?.name) return operation.data.item.name;
		if (operation.data?.area) return operation.data.area;
		if (operation.legendaryGroup?.name) return operation.legendaryGroup.name;
		if (operation.entry?.name) return operation.entry.name;
		return isPersistent ? "Encounter only" : "Local only";
	}

	static _getSection ({heading, copy}) {
		const section = _getElement("section", {clazz: "bqa__section"});
		section.append(
			_getElement("h4", {clazz: "bqa__section-heading", text: heading}),
			_getElement("p", {clazz: "bqa__section-copy", text: copy}),
		);
		return section;
	}

	static _getErrorState ({message, onRetry}) {
		const wrp = _getElement("div", {clazz: "bqa__empty"});
		wrp.append(_getElement("p", {text: message}));
		if (onRetry) wrp.append(_getButton({text: "Try Again", onClick: onRetry}));
		return wrp;
	}

	static async _pRenderTransformation ({content, monster, registry, isCurrent, automationVersion = 2, validateOperation = null, validateChange = null, getConsequences, savedOperationId = null, onCancel = null, setCommitBusy = () => {}}) {
		await pRenderCreatureTransformationEditor({
			mount: content,
			isCurrent,
			automationVersion,
			validateOperation,
			validateChange,
			getConsequences,
			savedOperationId,
			onCancel,
			getTargets: () => [{
				id: "current",
				label: monster._displayName || monster.name,
				baseCreature: monster,
				operations: registry.getOperations({monster}),
			}],
			getStamp: () => JSON.stringify(registry.getOverride({monster})),
			pApply: async changes => {
				setCommitBusy(true);
				try {
					const result = await registry.applyChanges({monster, ...changes[0]});
					if (!result) throw new Error("The statblock edit was not applied.");
					JqueryUtil.doToast({type: "success", content: savedOperationId != null ? "Saved form switched." : "Transformation applied. Manual-review items still need DM adjudication."});
				} finally { setCommitBusy(false); }
			},
		});
	}

	static _getHoverLabel ({name, entries, title = null}) {
		const btn = _getElement("button", {
			clazz: "bqa__entity-link ve-help ve-help--hover",
			text: name,
			attrs: {type: "button", title: title || `View ${name}`},
		});
		if (!entries?.length) return btn;
		const hoverMeta = Renderer.hover.getMakePredefinedHover({type: "entries", name, entries: _copy(entries)}, {isBookContent: false});
		btn.addEventListener("mouseover", evt => hoverMeta.mouseOver(evt, btn));
		btn.addEventListener("mousemove", evt => hoverMeta.mouseMove(evt, btn));
		btn.addEventListener("mouseleave", evt => hoverMeta.mouseLeave(evt, btn));
		btn.addEventListener("touchstart", evt => hoverMeta.touchStart(evt, btn), {passive: true});
		btn.addEventListener("click", () => hoverMeta.show());
		return btn;
	}

	static async _pRenderMinion ({content, monster, registry}) {
		const section = this._getSection({
			heading: "Flee, Mortals! Minion",
			copy: "Turn this creature into a fast, threatening member of a horde without changing its source statblock.",
		});
		const operation = registry.getOperations({monster}).find(it => it.type === "minion");
		const current = registry.getOverride({monster});
		const cr = current.cr?.cr || current.cr;
		const isSourceMinion = !operation && _isMinion(monster);

		const explainer = _getElement("div", {clazz: "bqa__minion-explainer"});
		const summary = _getElement("div", {clazz: "bqa__minion-summary"});
		summary.append(
			_getElement("strong", {text: "What conversion changes"}),
			_getElement("p", {text: "Sets Minion hit points and XP for the creature's CR, replaces unconditional attack damage rolls with static damage, adds the Minion trait and Group Attack label, and removes incompatible Multiattack, bonus actions, and reactions."}),
		);
		const rules = _getElement("details", {clazz: "bqa__minion-rules"});
		rules.append(_getElement("summary", {text: "How minions work at the table"}));
		const rulesBody = _getElement("div", {clazz: "bqa__minion-rules-body"});
		const rulesList = _getElement("ul");
		[
			["No Hit Dice or damage rolls.", "Minions use fixed hit points and deal static damage, keeping large groups quick to run."],
			["Shared turns.", "Minions of the same statblock act together, with the GM dividing movement and actions among them."],
			["Minion trait.", "Damage from an attack or failed save defeats a minion; other damage defeats it only when it meets or exceeds the minion's hit point maximum."],
			["Overkill attacks.", "A sufficiently damaging weapon attack can carry through nearby minions, subject to the attack's reach or range."],
			["Group attacks.", "Several minions can combine one attack, increasing its accuracy while using the attack's static damage once."],
			["Optional rules.", "Group saving throws and tough minions are encounter options; this conversion does not automate them."],
		].forEach(([name, text]) => {
			const item = _getElement("li");
			item.append(_getElement("strong", {text: `${name} `}), document.createTextNode(text));
			rulesList.append(item);
		});
		rulesBody.append(
			_getElement("p", {text: "The conversion prepares the statblock. Initiative grouping, overkill resolution, group attacks, and optional rules are still run by the GM."}),
			rulesList,
		);
		rules.append(rulesBody);
		explainer.append(summary, rules);

		const row = _getElement("div", {clazz: "bqa__row"});
		const main = _getElement("div", {clazz: "bqa__row-main"});
		main.append(
			_getElement("div", {
				clazz: "bqa__row-title",
				text: operation
					? "Minion conversion active"
					: isSourceMinion
						? "Source creature is already a minion"
						: `Convert CR ${cr || "—"} creature`,
			}),
			_getElement("div", {
				clazz: "bqa__row-meta",
				text: operation
					? "Removing this operation restores the original fields while preserving later edits."
					: isSourceMinion
						? "Its standard-creature statistics cannot be reconstructed automatically; use Quick Edit for targeted changes."
						: "Complex attack riders are preserved; attack damage becomes static group-attack damage.",
			}),
		);
		const btn = _getButton({
			text: operation ? "Make Standard" : isSourceMinion ? "Source Minion" : "Make Minion",
			clazz: operation ? "ve-btn ve-btn-warning ve-btn-sm" : "ve-btn ve-btn-primary ve-btn-sm",
			onClick: () => this._pApplyChange({
				registry,
				monster,
				...(operation
					? {removeIds: [operation.id]}
					: {addOperations: [{id: _getOperationId(), type: "minion", label: "Flee, Mortals! minion"}]}),
			}),
		});
		btn.disabled = isSourceMinion;
		row.append(main, btn);
		section.append(explainer, row);
		content.replaceChildren(section);
	}

	static async _pLoadAreaTraits () {
		if (this._cache.areaTraits) return this._cache.areaTraits;
		const [site, prerelease, brew] = await Promise.all([
			DataLoader.pCacheAndGetAllSite(UrlUtil.PG_OPT_FEATURES),
			PrereleaseUtil.pGetBrewProcessed(),
			BrewUtil2.pGetBrewProcessed(),
		]);
		const all = [...site, ...(prerelease.optionalfeature || []), ...(brew.optionalfeature || [])];
		return this._cache.areaTraits = all
			.filter(it => it.source === "FleeMortals" && it.prerequisite?.some(pr => /Creature$/i.test(pr.other || "")))
			.map(it => ({
				...it,
				_areaName: (it.prerequisite.find(pr => /Creature$/i.test(pr.other || ""))?.other || "Environment")
					.replace(/-Dwelling Creature$/i, "")
					.replace(/-/g, " "),
			}))
			.sort((a, b) => SortUtil.ascSortLower(a._areaName, b._areaName) || SortUtil.ascSortLower(a.name, b.name));
	}

	static async _pRenderAreaTraits ({content, monster, registry}) {
		const section = this._getSection({
			heading: "Area Traits",
			copy: "Add environmental creature traits from loaded Flee, Mortals! content. Each trait remains independently removable.",
		});
		const traits = await this._pLoadAreaTraits();
		if (!traits.length) {
			section.append(this._getErrorState({message: "No Flee, Mortals! area traits are loaded. Install or enable that homebrew source to use this action."}));
			return content.replaceChildren(section);
		}

		const operations = registry.getOperations({monster});
		const groups = new Map();
		traits.forEach(trait => {
			if (!groups.has(trait._areaName)) groups.set(trait._areaName, []);
			groups.get(trait._areaName).push(trait);
		});
		const list = _getElement("div", {clazz: "bqa__area-list"});
		groups.forEach((areaTraits, areaName) => {
			const area = _getElement("section", {clazz: "bqa__area"});
			const active = areaTraits.filter(trait => operations.some(it => it.type === "applyAreaTrait" && it.sourceUid === _getUid(trait)));
			const header = _getElement("div", {clazz: "bqa__area-header"});
			const heading = _getElement("div", {clazz: "bqa__area-heading"});
			heading.append(
				_getElement("h5", {clazz: "bqa__area-name", text: areaName}),
				_getElement("span", {clazz: "bqa__area-count", text: `${active.length} / ${areaTraits.length} applied`}),
			);
			const btnBatch = _getButton({
				text: active.length === areaTraits.length ? "Remove All" : "Add All",
				clazz: active.length === areaTraits.length ? "ve-btn ve-btn-warning ve-btn-xs" : "ve-btn ve-btn-default ve-btn-xs",
				onClick: async () => {
					if (active.length === areaTraits.length) {
						return this._pApplyChange({
							registry,
							monster,
							removeIds: operations.filter(it => it.type === "applyAreaTrait" && active.some(trait => it.sourceUid === _getUid(trait)))
								.map(it => it.id),
						});
					}
					const missing = areaTraits.filter(trait => !active.includes(trait));
					const choices = await this._pGetAreaTraitChoices({traits: missing});
					if (choices == null) return;
					await this._pApplyChange({
						registry,
						monster,
						addOperations: missing.map(trait => this.getAreaTraitOperation({trait, choices: choices.get(_getUid(trait)) || {}})),
					});
				},
			});
			header.append(heading, btnBatch);
			area.append(header);

			const rows = _getElement("div", {clazz: "bqa__list"});
			areaTraits.forEach(trait => {
				const uid = _getUid(trait);
				const existing = operations.find(it => it.type === "applyAreaTrait" && it.sourceUid === uid);
				const row = _getElement("div", {clazz: "bqa__row"});
				const main = _getElement("div", {clazz: "bqa__row-main"});
				main.append(
					this._getHoverLabel({name: trait.name, entries: trait.entries}),
					_getElement("div", {
						clazz: "bqa__row-meta",
						text: `${Parser.sourceJsonToAbv(trait.source)} p${trait.page} · ${_getAreaTraitMeta(trait).effects.length ? "Changes statblock fields" : "Rendered rule"}`,
					}),
				);
				row.append(main, _getButton({
					text: existing ? "Remove" : "Add",
					clazz: existing ? "ve-btn ve-btn-warning ve-btn-xs" : "ve-btn ve-btn-default ve-btn-xs",
					onClick: async () => {
						if (existing) return this._pApplyChange({registry, monster, removeIds: [existing.id]});
						const choices = await this._pGetAreaTraitChoices({traits: [trait]});
						if (choices == null) return;
						await this._pApplyChange({
							registry,
							monster,
							addOperations: [this.getAreaTraitOperation({trait, choices: choices.get(uid) || {}})],
						});
					},
				}));
				rows.append(row);
			});
			area.append(rows);
			list.append(area);
		});
		section.append(list);
		content.replaceChildren(section);
	}

	static getAreaTraitOperation ({trait, choices = {}}) {
		const meta = _getAreaTraitMeta(trait, choices);
		const entries = _getAreaTraitEntries(trait, choices);
		return {
			id: _getOperationId(),
			type: "applyAreaTrait",
			data: {
				trait: {name: trait.name, source: trait.source},
				area: trait._areaName,
				entry: {name: trait.name, entries},
				effects: meta.effects,
				choices,
			},
			sourceUid: _getUid(trait),
			sourceName: trait._areaName,
			label: `Area trait: ${trait.name}`,
		};
	}

	static async _pGetAreaTraitChoices ({traits}) {
		const configurable = traits
			.map(trait => ({trait, meta: _getAreaTraitMeta(trait)}))
			.filter(({meta}) => meta.choice || meta.exclusions);
		if (!configurable.length) return new Map();

		return new Promise(resolve => {
			let isResolved = false;
			const finish = value => {
				if (isResolved) return;
				isResolved = true;
				resolve(value);
				doClose();
			};
			const {eleModalInner, eleModalFooter, doClose} = UiUtil.getShowModal({
				title: configurable.length === 1 ? `Configure ${configurable[0].trait.name}` : "Configure Area Traits",
				isHeaderBorder: true,
				hasFooter: true,
				cbClose: () => {
					if (isResolved) return;
					isResolved = true;
					resolve(null);
				},
			});
			const controls = new Map();
			const intro = _getElement("p", {
				clazz: "bqa__section-copy",
				text: "Choose all required options before applying these traits. Nothing is added until you confirm.",
			});
			eleModalInner.append(intro);
			configurable.forEach(({trait, meta}) => {
				const block = _getElement("fieldset", {clazz: "bqa__config-block"});
				block.append(_getElement("legend", {clazz: "bqa__config-title", text: trait.name}));
				if (meta.choice) {
					const select = _getElement("select", {clazz: "ve-form-control"});
					meta.choice.options.forEach(option => select.append(_getElement("option", {text: option, attrs: {value: option}})));
					block.append(_getElement("label", {clazz: "bqa__field-label", text: meta.choice.label}), select);
					controls.set(_getUid(trait), {select});
				}
				if (meta.exclusions) {
					const checkboxes = meta.exclusions.map(option => {
						const label = _getElement("label", {clazz: "bqa__check"});
						const input = _getElement("input", {attrs: {type: "checkbox"}});
						label.append(input, document.createTextNode(` Exclude: ${option}`));
						block.append(label);
						return {input, option};
					});
					controls.set(_getUid(trait), {checkboxes});
				}
				eleModalInner.append(block);
			});
			eleModalFooter.append(
				_getButton({text: "Cancel", onClick: () => finish(null)}),
				_getButton({
					text: "Apply Traits",
					clazz: "ve-btn ve-btn-primary ve-btn-sm",
					onClick: () => finish(new Map([...controls].map(([uid, control]) => [
						uid,
						{
							choice: control.select?.value,
							exclusions: control.checkboxes?.filter(({input}) => input.checked).map(({option}) => option) || [],
						},
					]))),
				}),
			);
		});
	}

	static async _pLoadLegendaryGroups () {
		if (this._cache.legendaryGroups) return this._cache.legendaryGroups;
		return this._cache.legendaryGroups = (await this._pLoadLegendaryGroupCatalog()).filter(it => it.lairActions?.length);
	}

	static async _pLoadLegendaryGroupCatalog () {
		const [site, prerelease, brew] = await Promise.all([
			DataUtil.legendaryGroup.pLoadAll(),
			PrereleaseUtil.pGetBrewProcessed(),
			BrewUtil2.pGetBrewProcessed(),
		]);
		const seen = new Set();
		return [...site, ...(prerelease.legendaryGroup || []), ...(brew.legendaryGroup || [])]
			.map(group => {
				this.getRuleUid(group);
				["lairActions", "regionalEffects", "mythicEncounter"].forEach(prop => {
					if (group[prop] != null && !Array.isArray(group[prop])) throw new Error(`${group.name} (${group.source}) has invalid ${prop}.`);
				});
				return group;
			})
			.filter(it => it.lairActions?.length || it.regionalEffects?.length)
			.filter(it => {
				const uid = _getUid(it);
				if (seen.has(uid)) return false;
				seen.add(uid);
				return true;
			})
			.sort((a, b) => {
				const aFeatured = a.source === "FleeMortals" ? 0 : 1;
				const bFeatured = b.source === "FleeMortals" ? 0 : 1;
				return aFeatured - bFeatured || SortUtil.ascSortLower(a.name, b.name);
			})
			.map(group => _copy(group));
	}

	static getLegendaryGroupChange ({monster, operations, draft}) {
		if (draft.kind === "unchanged") return null;
		if (draft.kind === "remove" && !monster.legendaryGroup) return null;
		if (draft.kind !== "set" && draft.kind !== "remove") throw new Error("Choose a legendary group or remove the current group.");
		if (draft.kind === "set") {
			const uid = this.getRuleUid(draft.group);
			if (_isEqual(monster.legendaryGroup, draft.group)) return null;
			const current = DataUtil.monster.getLegendaryGroup(monster);
			if (current && this.getRuleUid(current) === uid && CollectionUtil.deepEquals(
				DataUtil.cleanJson(_copy(current)),
				DataUtil.cleanJson(_copy(draft.group)),
			)) return null;
		}
		return {
			removeIds: operations.filter(it => it.type === "setLegendaryGroup").map(it => it.id),
			addOperations: [{
				id: _getOperationId(),
				...BestiaryQuickActionsOperations.setLegendaryGroup(draft.kind === "remove" ? null : draft.group),
				label: draft.kind === "remove" ? "Removed legendary group" : `Legendary group: ${draft.group.name}`,
				sourceName: draft.kind === "remove" ? "No lair or regional effects" : Parser.sourceJsonToFull(draft.group.source),
			}],
		};
	}

	static getLegendaryGroupEditor ({getCurrent, onChange, getDraft = () => ({kind: "unchanged"}), isImmediate = false, isCurrent = () => true, groups = null, legendaryGroupContext = null}) {
		const editor = _getElement("section", {clazz: "bqa__guided-section", attrs: {"data-bqa-group-editor": "true"}});
		editor.append(_getElement("h6", {text: "Legendary group (lair & regional effects)"}),
			_getElement("p", {text: "Choose an existing group's effects for this creature. This does not add legendary actions or change their action count."}));
		const status = _getElement("div", {clazz: "ve-mb-2", attrs: {"aria-live": "polite"}});
		const controls = _getElement("div", {clazz: "ve-flex ve-flex-wrap ve-mb-2"});
		const picker = _getElement("details", {attrs: {"data-bqa-group-picker": "true"}});
		picker.append(_getElement("summary", {text: "Choose legendary group…"}));
		const search = _getElement("input", {clazz: "ve-form-control ve-mb-2", attrs: {type: "search", placeholder: "Search name or source…", "aria-label": "Search legendary groups"}});
		const count = _getElement("div", {clazz: "bqa__row-meta", attrs: {"aria-live": "polite"}});
		const list = _getElement("div", {clazz: "bqa__list"});
		picker.append(search, count, list);
		editor.append(status, controls, picker);
		let catalog = groups;
		let request = 0;
		let busy = false;
		const getResolved = group => group && DataUtil.monster.getLegendaryGroup({legendaryGroup: group});
		const describe = group => `${group.name} (${Parser.sourceJsonToFull(group.source)} · ${group.source})`;
		const renderStatus = () => {
			const current = getCurrent();
			const draft = getDraft();
			const resolved = getResolved(current);
			status.replaceChildren(_getElement("p", {text: draft.kind === "remove" ? "Will remove the group on Apply."
				: draft.kind === "set" ? `Will use ${describe(current)} on Apply.`
					: current ? `Current: ${describe(current)}` : "No legendary group attached."}));
			controls.replaceChildren();
			if (current && !resolved) {
				status.append(_getElement("p", {text: "This source group could not be resolved. Reload source data to retry; you can still remove or replace it."}));
				controls.append(_getButton({text: "Reload source data", onClick: () => location.reload()}));
			}
			if (resolved) {
				const preview = _getElement("details");
				preview.append(_getElement("summary", {text: "Preview group effects"}));
				const entries = _getElement("div");
				entries.innerHTML = Renderer.get().render({type: "entries",
					entries: [
						...(resolved.lairActions?.length ? [{type: "entries", name: "Lair Actions", entries: resolved.lairActions}] : []),
						...(resolved.regionalEffects?.length ? [{type: "entries", name: "Regional Effects", entries: resolved.regionalEffects}] : []),
					]});
				preview.append(entries);
				status.append(preview);
			}
			if (current) controls.append(_getButton({text: "Remove group", onClick: () => change({kind: "remove"})}));
			if (draft.kind !== "unchanged") controls.append(_getButton({text: "Cancel group change", onClick: () => change({kind: "unchanged"})}));
			if (legendaryGroupContext && resolved?.lairActions?.length && draft.kind === "unchanged") {
				const btn = _getButton({text: "Add initiative-20 reminder", onClick: () => legendaryGroupContext.pAddReminder()});
				btn.disabled = legendaryGroupContext.hasReminder();
				if (btn.disabled) btn.title = "This encounter already has lair actions.";
				controls.append(btn);
			}
		};
		const change = async draft => {
			if (busy || !isCurrent()) return;
			busy = true;
			try {
				if (await onChange(draft) === false) return;
				if (!isCurrent() || !editor.isConnected) return;
				picker.open = false;
				renderStatus();
				renderRows();
			} catch (e) {
				status.append(this._getErrorState({message: e.message}));
			} finally {
				busy = false;
			}
		};
		const renderRows = () => {
			if (!catalog) return;
			const query = search.value.trim().toLowerCase();
			const matches = catalog.filter(group => !query || `${group.name} ${group.source} ${Parser.sourceJsonToFull(group.source)}`.toLowerCase().includes(query));
			count.textContent = `${matches.length} groups${matches.length > 100 ? " · showing first 100; refine your search" : ""}`;
			const current = getCurrent();
			const uid = current ? this.getRuleUid(current) : null;
			list.replaceChildren();
			matches.slice(0, 100).forEach(group => {
				const row = _getElement("div", {clazz: "bqa__row", attrs: {"data-bqa-group": this.getRuleUid(group)}});
				const main = _getElement("div", {clazz: "bqa__row-main"});
				main.append(this._getHoverLabel({name: group.name,
					entries: [
						...(group.lairActions?.length ? [{type: "entries", name: "Lair Actions", entries: group.lairActions}] : []),
						...(group.regionalEffects?.length ? [{type: "entries", name: "Regional Effects", entries: group.regionalEffects}] : []),
					],
					title: `Preview ${describe(group)}`}),
				_getElement("div", {clazz: "bqa__row-meta", text: `${Parser.sourceJsonToFull(group.source)} · ${group.source} · ${group.lairActions?.length || 0} lair / ${group.regionalEffects?.length || 0} regional entries${uid === this.getRuleUid(group) ? " · current" : ""}`}));
				row.append(main, _getButton({text: isImmediate ? "Use" : "Choose",
					onClick: async () => {
						const fresh = getCurrent();
						if (isImmediate && fresh && this.getRuleUid(fresh) !== this.getRuleUid(group)) {
							if (!await InputUiUtil.pGetUserBoolean({title: "Replace Legendary Group", htmlDescription: `Replace <b>${describe(fresh).qq()}</b> with <b>${describe(group).qq()}</b>?`, textYes: "Replace", textNo: "Cancel"})) return;
						}
						await change({kind: "set", group: _copy(group)});
					}}));
				list.append(row);
			});
			if (!matches.length) list.append(_getElement("p", {text: catalog.length ? "No legendary groups match this search." : "No loaded groups contain lair actions or regional effects."}));
		};
		const pLoad = async () => {
			const token = ++request;
			list.replaceChildren(_getElement("p", {text: "Loading legendary groups…"}));
			try {
				const loaded = await this._pLoadLegendaryGroupCatalog();
				if (token !== request || !isCurrent() || !editor.isConnected) return;
				catalog = loaded;
				renderRows();
			} catch (e) {
				if (token !== request || !isCurrent() || !editor.isConnected) return;
				list.replaceChildren(this._getErrorState({message: `Could not load legendary groups: ${e.message}`, onRetry: pLoad}));
			}
		};
		search.addEventListener("input", () => {
			const draft = getDraft();
			const query = search.value.trim().toLowerCase();
			if (draft.kind === "set" && !`${draft.group.name} ${draft.group.source} ${Parser.sourceJsonToFull(draft.group.source)}`.toLowerCase().includes(query)) change({kind: "unchanged"});
			renderRows();
		});
		picker.addEventListener("toggle", () => {
			if (picker.open && !catalog) return pLoad();
		});
		renderStatus();
		if (catalog) renderRows();
		return editor;
	}

	static async _pRenderLairActions ({content, monster, registry, legendaryGroupContext = null, isCurrent = () => true}) {
		const section = this._getSection({
			heading: "Lair Actions",
			copy: "Attach a source-qualified legendary group's lair and regional effects. The initiative reminder is a separate encounter edit.",
		});
		const groups = await this._pLoadLegendaryGroupCatalog();
		if (!isCurrent()) return;
		const editor = this.getLegendaryGroupEditor({
			getCurrent: () => registry.getOverride({monster}).legendaryGroup,
			groups,
			isImmediate: true,
			isCurrent,
			legendaryGroupContext,
			onChange: draft => {
				const change = this.getLegendaryGroupChange({monster: registry.getOverride({monster}), operations: registry.getOperations({monster}), draft});
				return change ? this._pApplyChange({registry, monster, ...change}) : true;
			},
		});
		editor.querySelector("details[data-bqa-group-picker]").open = true;
		section.append(editor);
		content.replaceChildren(section);
	}

	static async _pLoadItems () {
		if (this._cache.items) return this._cache.items;
		const [site, prerelease, brew] = await Promise.all([
			Renderer.item.pBuildList(),
			Renderer.item.pGetItemsFromPrerelease(),
			Renderer.item.pGetItemsFromBrew(),
		]);
		const seen = new Set();
		return this._cache.items = [...site, ...prerelease, ...brew]
			.filter(it => it.rarity && it.rarity !== "none")
			.filter(it => {
				const uid = _getUid(it);
				if (seen.has(uid)) return false;
				seen.add(uid);
				return true;
			})
			.sort((a, b) => SortUtil.ascSortLower(a.name, b.name));
	}

	static async _pRenderMagicItem ({content, monster, registry}) {
		const section = this._getSection({
			heading: "Magic Item",
			copy: "Pick an item, review the mechanics 5etools can detect, and edit the generated statblock entries before applying.",
		});
		const items = await this._pLoadItems();
		const search = _getElement("input", {
			clazz: "ve-form-control ve-mb-2",
			attrs: {type: "search", placeholder: "Search magic items…", "aria-label": "Search magic items"},
		});
		const list = _getElement("div", {clazz: "bqa__list"});
		const renderRows = () => {
			const query = search.value.trim().toLowerCase();
			const filtered = items
				.filter(it => !query || `${it.name} ${it.rarity} ${Parser.sourceJsonToFull(it.source)}`.toLowerCase().includes(query))
				.slice(0, 100);
			list.replaceChildren();
			filtered.forEach(item => {
				const row = _getElement("div", {clazz: "bqa__row"});
				const main = _getElement("div", {clazz: "bqa__row-main"});
				main.append(
					this._getHoverLabel({name: item.name, entries: item.entries}),
					_getElement("div", {clazz: "bqa__row-meta", text: `${item.rarity.toTitleCase()} · ${Parser.sourceJsonToAbv(item.source)}`}),
				);
				row.append(main, _getButton({
					text: "Review",
					clazz: "ve-btn ve-btn-default ve-btn-xs",
					onClick: () => this._renderMagicItemPreview({content, section, monster, registry, item}),
				}));
				list.append(row);
			});
			if (!filtered.length) list.append(this._getErrorState({message: "No magic items match this search."}));
		};
		search.addEventListener("input", renderRows);
		section.append(search, list);
		content.replaceChildren(section);
		renderRows();
	}

	static _renderMagicItemPreview ({content, section, monster, registry, item}) {
		const current = registry.getOverride({monster});
		const wrp = _getElement("div", {clazz: "bqa__section"});
		const btnBack = _getButton({
			text: "← Back to items",
			clazz: "ve-btn ve-btn-default ve-btn-xs ve-mb-2",
			onClick: () => content.replaceChildren(section),
		});
		const heading = this._getHoverLabel({name: item.name, entries: item.entries});
		heading.classList.add("bqa__preview-heading");
		const detected = [];
		[
			["bonusAc", "Armor Class bonus"],
			["bonusWeapon", "Weapon attack and damage bonus"],
			["bonusWeaponAttack", "Weapon attack bonus"],
			["bonusWeaponDamage", "Weapon damage bonus"],
			["bonusSpellAttack", "Spell attack bonus"],
			["bonusSpellSaveDc", "Spell save DC bonus"],
		].forEach(([prop, label]) => {
			if (item[prop] != null) detected.push(`${label}: ${item[prop]}`);
		});
		if (item.ac != null) detected.push(`${`${item.type || ""}`.split("|")[0] === "S" ? "Shield" : "Armor"} AC: ${item.ac}`);
		if (item.ability) detected.push("Ability score change");
		if (item.modifySpeed) detected.push("Speed change");
		if (item.attachedSpells?.length) detected.push(`${item.attachedSpells.length} attached spell${item.attachedSpells.length === 1 ? "" : "s"}`);

		const detectedList = _getElement("div", {clazz: "bqa__list ve-mb-3"});
		(detected.length ? detected : ["No structured bonuses detected; descriptive abilities will still be added."])
			.forEach(text => detectedList.append(_getElement("div", {clazz: "bqa__row-meta ve-py-1", text})));

		const isConditionalDefault = BestiaryQuickActionsItemAnalyzer.isConditional(item);
		const statOptions = _getElement("div", {clazz: "bqa__item-stat-options"});
		const lblConditional = _getElement("label", {clazz: "bqa__check"});
		const iptConditional = _getElement("input", {attrs: {type: "checkbox"}});
		iptConditional.checked = isConditionalDefault;
		lblConditional.append(iptConditional, document.createTextNode(" Apply structured stat changes only while the item is active"));
		const iptConditionLabel = _getElement("input", {
			clazz: "ve-form-control",
			attrs: {type: "text", "aria-label": "Conditional statistic label"},
		});
		iptConditionLabel.value = item.name;
		statOptions.append(lblConditional, iptConditionLabel);

		const blockControls = BestiaryQuickActionsItemAnalyzer.analyze(item).map((block, ix) => {
			const card = _getElement("fieldset", {clazz: "bqa__item-card"});
			const legend = _getElement("legend", {clazz: "bqa__item-card-title"});
			const enabled = _getElement("input", {attrs: {type: "checkbox", "aria-label": `Include ${block.name}`}});
			enabled.checked = true;
			legend.append(enabled, document.createTextNode(` Ability ${ix + 1}`));
			card.append(legend);
			const cardGrid = _getElement("div", {clazz: "bqa__grid"});
			const name = this._getLabeledInput({grid: cardGrid, label: "Entry name", value: block.name});
			const destination = this._getLabeledSelect({
				grid: cardGrid,
				label: "Destination",
				values: [
					{value: "trait", label: "Trait"},
					{value: "action", label: "Action"},
					{value: "bonus", label: "Bonus Action"},
					{value: "reaction", label: "Reaction"},
				],
				value: block.destination,
			});
			const entries = this._getLabeledTextarea({
				grid: cardGrid,
				label: "Entries JSON",
				value: JSON.stringify(block.entries, null, 2),
			});
			card.append(cardGrid);
			return {card, enabled, name, destination, entries};
		});

		const grid = _getElement("div", {clazz: "bqa__grid"});
		const isWeapon = !!item.dmg1;
		let selAbility = null;
		let iptAttackName = null;
		if (isWeapon) {
			selAbility = this._getLabeledSelect({
				grid,
				label: "Attack ability",
				values: _PROPS_ABILITY.map(ab => ({value: ab, label: `${Parser.attAbvToFull(ab)} (${current[ab] || 10})`})),
				value: item.property?.includes("F") && _getAbilityMod(current.dex) > _getAbilityMod(current.str) ? "dex" : "str",
			});
			iptAttackName = this._getLabeledInput({grid, label: "Generated attack name", value: item.name});
		}

		const btnApply = _getButton({
			text: "Apply Item",
			clazz: "ve-btn ve-btn-primary ve-btn-sm",
			onClick: async () => {
				let entries;
				try {
					entries = blockControls
						.filter(({enabled}) => enabled.checked)
						.map(({name, destination, entries}) => ({
							section: destination.value,
							entry: {
								name: name.value.trim() || item.name,
								entries: JSON.parse(entries.value),
							},
						}));
				} catch (e) {
					JqueryUtil.doToast({type: "danger", content: `Item ability entries must be valid JSON: ${e.message}`});
					return;
				}
				if (isWeapon) {
					entries.push({
						section: "action",
						entry: this._getItemAttack({monster: current, item, ability: selAbility.value, name: iptAttackName.value.trim() || item.name}),
					});
				}
				const applied = await this._pApplyChange({
					registry,
					monster,
					addOperations: [{
						id: _getOperationId(),
						type: "applyItem",
						data: {
							item: {name: item.name, source: item.source},
							patch: {},
							effects: this._getItemEffects({
								item,
								isConditional: iptConditional.checked,
								conditionLabel: iptConditionLabel.value.trim() || item.name,
							}),
							entries,
						},
						sourceUid: _getUid(item),
						sourceName: `${item.name} (${Parser.sourceJsonToAbv(item.source)})`,
						label: `Magic item: ${item.name}`,
					}],
				});
				if (applied) JqueryUtil.doToast({type: "success", content: `${item.name} ${registry.isPersistent ? "saved to this encounter" : "applied as a temporary override"}.`});
			},
		});

		wrp.append(btnBack, heading, _getElement("p", {
			clazz: "bqa__section-copy",
			text: "Only structured fields listed below are changed mechanically. Other rules remain visible as editable statblock text.",
		}), detectedList, statOptions, ...blockControls.map(it => it.card), grid, _getElement("div", {clazz: "ve-flex-h-right ve-mt-3"}));
		wrp.lastElementChild.append(btnApply);
		content.replaceChildren(wrp);
	}

	static _getItemPatch ({monster, item, isConditional = false, conditionLabel = null}) {
		const patch = {};
		const acBonus = item.bonusAc != null
			? _getNumber(item.bonusAc)
			: `${item.type || ""}`.split("|")[0] === "S"
				? _getNumber(item.ac)
				: 0;
		if (acBonus) {
			const ac = _copy(monster.ac || []);
			const baseAc = typeof ac[0] === "number" ? ac[0] : _getNumber(ac[0]?.ac);
			if (isConditional) {
				ac.push({
					ac: baseAc + acBonus,
					condition: `while using {@item ${item.name}|${item.source}|${conditionLabel || item.name}}`,
				});
			} else if (typeof ac[0] === "number") ac[0] += acBonus;
			else ac[0] = {...ac[0], ac: baseAc + acBonus};
			patch.ac = ac;
		} else if (!isConditional && item.ac != null && ["LA", "MA", "HA"].includes(`${item.type || ""}`.split("|")[0])) {
			const ac = _copy(monster.ac || []);
			if (typeof ac[0] === "number") ac[0] = _getNumber(item.ac);
			else ac[0] = {...ac[0], ac: _getNumber(item.ac)};
			patch.ac = ac;
		}
		if (!isConditional) {
			if (item.ability?.static) Object.assign(patch, item.ability.static);
			_PROPS_ABILITY.forEach(ab => {
				if (item.ability?.[ab] != null) patch[ab] = _getNumber(monster[ab]) + _getNumber(item.ability[ab]);
			});
		}
		if (item.modifySpeed) {
			const speed = _copy(monster.speed || {});
			const getSpeedNumber = value => typeof value === "number" ? value : _getNumber(value?.number ?? value);
			const modes = Object.keys(speed).filter(key => !["alternate", "canHover"].includes(key));
			const expandModes = mode => mode === "*" ? modes : [mode];
			const applySpeed = (mode, value) => {
				if (!isConditional) {
					speed[mode] = value;
					return;
				}
				speed.alternate ||= {};
				speed.alternate[mode] ||= [];
				speed.alternate[mode].push({number: value, condition: `while using {@item ${item.name}|${item.source}|${conditionLabel || item.name}}`});
			};
			Object.entries(item.modifySpeed.static || {}).forEach(([mode, value]) => expandModes(mode).forEach(it => applySpeed(it, value)));
			Object.entries(item.modifySpeed.bonus || {}).forEach(([mode, value]) => expandModes(mode).forEach(it => applySpeed(it, getSpeedNumber(speed[it]) + _getNumber(value))));
			Object.entries(item.modifySpeed.multiply || {}).forEach(([mode, value]) => expandModes(mode).forEach(it => applySpeed(it, getSpeedNumber(speed[it]) * _getNumber(value))));
			Object.entries(item.modifySpeed.equal || {}).forEach(([mode, sourceMode]) => expandModes(mode).forEach(it => applySpeed(it, getSpeedNumber(speed[sourceMode]))));
			patch.speed = speed;
		}
		return patch;
	}

	static _getItemEffects ({item, isConditional, conditionLabel}) {
		return {
			isConditional,
			conditionLabel,
			itemType: item.type,
			ac: item.ac,
			bonusAc: item.bonusAc,
			abilityStatic: _copy(item.ability?.static),
			abilityBonus: Object.fromEntries(_PROPS_ABILITY
				.filter(ability => item.ability?.[ability] != null)
				.map(ability => [ability, item.ability[ability]])),
			modifySpeed: _copy(item.modifySpeed),
		};
	}

	static _getItemAttack ({monster, item, ability, name}) {
		const abilityMod = _getAbilityMod(monster[ability]);
		const weaponBonus = _getNumber(item.bonusWeapon);
		const attackBonus = Parser.crToPb(monster.cr) + abilityMod + weaponBonus + _getNumber(item.bonusWeaponAttack);
		const damageBonus = abilityMod + weaponBonus + _getNumber(item.bonusWeaponDamage);
		const damageExpression = `${item.dmg1}${damageBonus ? `${damageBonus > 0 ? " + " : " - "}${Math.abs(damageBonus)}` : ""}`;
		const damageAverage = _getDamageAverage({dice: item.dmg1, bonus: damageBonus});
		const isRanged = item.type === "R";
		const isThrown = !isRanged && (item.property || []).includes("T");
		const rangeShort = `${item.range || (isRanged ? 80 : 20)}`;
		const rangeFull = rangeShort.includes("/")
			? rangeShort
			: `${rangeShort}/${item.longRange || (isRanged ? 320 : 60)}`;
		const attackType = isRanged ? "rw" : isThrown ? "mw,rw" : "mw";
		const range = isRanged
			? `range ${rangeFull} ft.`
			: isThrown
				? `reach 5 ft. or range ${rangeFull} ft.`
				: "reach 5 ft.";
		const damageType = _DAMAGE_TYPE_TO_FULL[item.dmgType] || `${item.dmgType || "weapon"}`.toLowerCase();
		return {
			name,
			entries: [`{@atk ${attackType}} {@hit ${attackBonus}} to hit, ${range}, one target. {@h} ${damageAverage == null ? "" : `${damageAverage} (`}{@damage ${damageExpression}}${damageAverage == null ? "" : ")"} ${damageType} damage.`],
		};
	}

	static async _pRenderQuickEdit ({content, monster, registry, legendaryGroupContext = null, draftGuard = null}) {
		const current = registry.getOverride({monster});
		const section = _getElement("section", {clazz: "bqa__section bqa__section--edit"});
		const fields = {};
		const getGroup = ({key, title, clazz}) => {
			const group = _getElement("fieldset", {clazz: "bqa__edit-group", attrs: {"data-bqa-jump-target": key, "data-bqa-pane": "core"}});
			group.append(_getElement("legend", {clazz: "bqa__edit-group-title", text: title}));
			const grid = _getElement("div", {clazz: `bqa__grid ${clazz}`});
			group.append(grid);
			return {group, grid};
		};

		const defense = getGroup({key: "core", title: "Defense, speed and challenge", clazz: "bqa__grid--core"});
		const acFirst = current.ac?.[0];
		fields.ac = this._getLabeledInput({grid: defense.grid, label: "Armor Class", value: typeof acFirst === "number" ? acFirst : acFirst?.ac ?? ""});
		fields.hpAverage = this._getLabeledInput({grid: defense.grid, label: "Hit Points", value: current.hp?.average ?? current.hp?.special ?? ""});
		fields.hpFormula = this._getLabeledInput({grid: defense.grid, label: "Hit Dice formula", value: current.hp?.formula || "", placeholder: "8d8 + 16"});
		fields.walk = this._getLabeledInput({grid: defense.grid, label: "Walk speed", value: typeof current.speed?.walk === "number" ? current.speed.walk : current.speed?.walk?.number ?? "", type: "number"});
		fields.fly = this._getLabeledInput({grid: defense.grid, label: "Fly speed", value: typeof current.speed?.fly === "number" ? current.speed.fly : current.speed?.fly?.number ?? "", type: "number"});
		fields.cr = this._getLabeledInput({grid: defense.grid, label: "Challenge Rating", value: current.cr?.cr || current.cr || ""});

		const abilities = getGroup({key: "abilities", title: "Ability scores", clazz: "bqa__grid--abilities"});
		_PROPS_ABILITY.forEach(ab => {
			// The modifier sits beside, not inside, the <label> so the field's label stays exactly the ability name
			const cell = _getElement("div", {clazz: "bqa__field bqa__field--ability"});
			abilities.grid.append(cell);
			const input = this._getLabeledInput({grid: cell, label: Parser.attAbvToFull(ab), value: current[ab] ?? 10, type: "number"});
			const mod = _getElement("span", {clazz: "bqa__ability-mod", attrs: {"aria-hidden": "true"}});
			const updateMod = () => {
				const score = Number(input.value);
				mod.textContent = input.value.trim() && Number.isFinite(score) ? Parser.getAbilityModifier(score) : "—";
			};
			cell.append(mod);
			input.addEventListener("input", updateMod);
			updateMod();
			fields[ab] = input;
		});

		// Picker controls call this directly: chip toggles and row removals fire no native input/change event.
		const onPickerDirty = () => markDirty();
		const getProficientBonus = ab => {
			const score = Number(fields[ab]?.value);
			let pb = null;
			try { pb = Parser.crToPb(fields.cr.value.trim() || current.cr?.cr || current.cr); } catch { pb = null; }
			if (!Number.isFinite(score) || pb == null) return "";
			const total = _getAbilityMod(score) + pb;
			return total >= 0 ? `+${total}` : `${total}`;
		};
		const proficiencies = getGroup({key: "proficiencies", title: "Saving throws and skills", clazz: "bqa__grid--pairs"});
		fields.save = this._getBonusRowsEditor({
			grid: proficiencies.grid,
			label: "Saving throws",
			noun: "saving throw",
			value: current.save,
			options: _PROPS_ABILITY.map(ab => ({value: ab, label: Parser.attAbvToFull(ab)})),
			getSuggestion: ab => getProficientBonus(ab),
			onDirty: onPickerDirty,
		});
		fields.skill = this._getBonusRowsEditor({
			grid: proficiencies.grid,
			label: "Skills",
			noun: "skill",
			value: current.skill,
			options: Object.keys(Parser.SKILL_TO_ATB_ABV).sort(SortUtil.ascSortLower).map(skill => ({value: skill, label: skill.toTitleCase()})),
			getSuggestion: skill => getProficientBonus(Parser.SKILL_TO_ATB_ABV[skill]),
			onDirty: onPickerDirty,
		});

		const defenses = getGroup({key: "defenses", title: "Damage and condition defenses", clazz: "bqa__grid--defenses"});
		const damageOptions = Parser.DMG_TYPES.map(it => ({value: it, label: it.toTitleCase()}));
		const physicalPreset = prop => ({label: "Bludgeoning, piercing and slashing from nonmagical attacks", value: {[prop]: ["bludgeoning", "piercing", "slashing"], note: "from nonmagical attacks", cond: true}});
		fields.vulnerable = this._getChoiceChipsEditor({grid: defenses.grid, label: "Damage vulnerabilities", prop: "vulnerable", value: current.vulnerable, options: damageOptions, onDirty: onPickerDirty});
		fields.resist = this._getChoiceChipsEditor({grid: defenses.grid, label: "Damage resistances", prop: "resist", value: current.resist, options: damageOptions, presets: [physicalPreset("resist")], onDirty: onPickerDirty});
		fields.immune = this._getChoiceChipsEditor({grid: defenses.grid, label: "Damage immunities", prop: "immune", value: current.immune, options: damageOptions, presets: [physicalPreset("immune")], onDirty: onPickerDirty});
		fields.conditionImmune = this._getChoiceChipsEditor({grid: defenses.grid, label: "Condition immunities", prop: "conditionImmune", value: current.conditionImmune, options: Parser.CONDITIONS.map(it => ({value: it, label: it.toTitleCase()})), onDirty: onPickerDirty});

		const senses = getGroup({key: "senses", title: "Senses and languages", clazz: "bqa__grid--pairs"});
		fields.senses = this._getLabeledInput({grid: senses.grid, label: "Senses", value: this._getArrayText(current.senses), placeholder: "darkvision 60 ft."});
		fields.passive = this._getLabeledInput({grid: senses.grid, label: "Passive Perception", value: current.passive ?? "", type: "number"});
		fields.languages = this._getLabeledInput({grid: senses.grid, label: "Languages", value: this._getArrayText(current.languages)});

		// Draft bar: always-visible status, discard and apply; Apply stays the first primary button for Ctrl/Cmd+Enter.
		const bar = _getElement("div", {clazz: "bqa__draft-bar", attrs: {"data-bqa-draft-bar": ""}});
		const barMain = _getElement("div", {clazz: "bqa__draft-bar-main"});
		const draftStatus = _getElement("div", {clazz: "bqa__draft-status", attrs: {role: "status", "aria-live": "polite"}});
		const error = _getElement("div", {clazz: "bqa__error bqa__draft-error", attrs: {role: "alert", "data-bqa-apply-error": ""}});
		const confirm = _getElement("div", {clazz: "bqa__draft-confirm", attrs: {role: "alertdialog", "aria-label": "Unsaved Quick Edit changes"}});
		confirm.hidden = true;
		let isDirty = false;
		let pendingLeave = null;
		const renderDraftStatus = () => {
			draftStatus.textContent = isDirty ? "Unsaved changes" : "No unsaved changes";
			bar.dataset.dirty = isDirty ? "true" : "false";
			btnDiscard.disabled = !isDirty;
		};
		const markDirty = () => {
			if (isDirty) return;
			isDirty = true;
			renderDraftStatus();
		};
		const hideConfirm = () => {
			pendingLeave = null;
			confirm.hidden = true;
			confirm.replaceChildren();
		};
		const btnDiscard = _getButton({
			text: "Discard changes",
			clazz: "ve-btn ve-btn-default ve-btn-sm",
			onClick: () => this._pRenderQuickEdit({content, monster, registry, legendaryGroupContext, draftGuard}),
		});
		const btnApply = _getButton({
			text: "Apply Quick Edit",
			clazz: "ve-btn ve-btn-primary ve-btn-sm",
			onClick: async () => {
				error.textContent = "";
				try {
					const patch = this._getQuickEditPatch({current, fields, complexValues: complex.getValues()});
					const hasPatch = Object.keys(patch.set).length || patch.remove.length;
					const groupChange = this.getLegendaryGroupChange({monster: registry.getOverride({monster}), operations: registry.getOperations({monster}), draft: complex.getLegendaryGroupDraft()});
					if (!hasPatch && !groupChange) throw new Error("Change at least one field or legendary group before applying.");
					const applied = await this._pApplyChange({
						registry,
						monster,
						error,
						removeIds: groupChange?.removeIds || [],
						addOperations: [...hasPatch ? [{
							id: _getOperationId(),
							type: "patch",
							patch,
							sourceName: "Core stats and entries",
							label: "Quick edit",
						}] : [], ...groupChange?.addOperations || []],
					});
					if (applied) {
						isDirty = false;
						hideConfirm();
						renderDraftStatus();
						JqueryUtil.doToast({type: "success", content: registry.isPersistent ? "Quick Edit saved in this encounter." : "Quick Edit applied as a temporary override."});
					}
				} catch (e) {
					error.textContent = e.message;
				}
			},
		});
		const barActions = _getElement("div", {clazz: "bqa__draft-actions"});
		barActions.append(btnDiscard, btnApply);
		barMain.append(draftStatus, barActions);

		// One pane at a time: every statblock section is a visible tab (wrapping, never clipped), so Traits,
		// Actions and Legendary are one click away instead of below every stat field.
		const uiState = draftGuard || {};
		let pane = _QUICK_EDIT_PANES.some(it => it.key === uiState.quickEditPane) ? uiState.quickEditPane : "core";
		const panes = _getElement("div", {clazz: "bqa__panes", attrs: {role: "tablist", "aria-label": "Quick Edit sections"}});
		let lastCounts = {};
		const applyPane = () => {
			section.querySelectorAll("[data-bqa-pane]").forEach(node => { node.hidden = node.dataset.bqaPane !== pane; });
			complex.ele.hidden = pane === "core";
			section.dataset.pane = pane;
		};
		const setPane = (key, {isFocus = false} = {}) => {
			pane = key;
			uiState.quickEditPane = key;
			renderPanes(lastCounts);
			applyPane();
			if (isFocus) panes.querySelector(`[data-bqa-pane-tab="${key}"]`)?.focus();
			section.scrollIntoView?.({block: "nearest"});
		};
		const renderPanes = counts => {
			lastCounts = counts;
			panes.replaceChildren(..._QUICK_EDIT_PANES.map(item => {
				const count = item.key === "core" ? null : counts[item.key] ?? 0;
				const isActive = item.key === pane;
				const btn = _getButton({text: item.label, clazz: "bqa__pane-tab", onClick: () => setPane(item.key)});
				btn.setAttribute("role", "tab");
				btn.setAttribute("aria-selected", isActive ? "true" : "false");
				btn.setAttribute("tabindex", isActive ? "0" : "-1");
				btn.dataset.bqaPaneTab = item.key;
				if (count != null) {
					btn.append(_getElement("span", {clazz: "bqa__pane-count", text: count, attrs: {"aria-hidden": "true"}}));
					btn.setAttribute("aria-label", `${item.label}, ${count} ${count === 1 ? "entry" : "entries"}`);
					if (!count) btn.dataset.empty = "true";
				}
				btn.addEventListener("keydown", evt => {
					const ix = _QUICK_EDIT_PANES.findIndex(it => it.key === pane);
					const nxt = {ArrowRight: ix + 1, ArrowDown: ix + 1, ArrowLeft: ix - 1, ArrowUp: ix - 1, Home: 0, End: _QUICK_EDIT_PANES.length - 1}[evt.key];
					if (nxt == null) return;
					evt.preventDefault();
					setPane(_QUICK_EDIT_PANES[(nxt + _QUICK_EDIT_PANES.length) % _QUICK_EDIT_PANES.length].key, {isFocus: true});
				});
				return btn;
			}));
		};
		bar.append(barMain, error, confirm, panes);

		let complex = {ele: _getElement("div")};
		complex = this._getComplexEditor({
			current,
			legendaryGroupContext,
			onDirty: markDirty,
			onStructureChange: counts => {
				renderPanes(counts);
				applyPane();
			},
		});
		section.addEventListener("input", event => {
			if (event?.target?.closest?.("[aria-label=\"Creature entry library\"], [data-bqa-draft-neutral]")) return;
			markDirty();
		});
		section.addEventListener("change", event => {
			if (event?.target?.closest?.("[aria-label=\"Creature entry library\"], [data-bqa-draft-neutral]")) return;
			markDirty();
		});

		const requestLeave = ({label, proceed}) => {
			pendingLeave = proceed;
			const btnLeave = _getButton({text: label, clazz: "ve-btn ve-btn-danger ve-btn-sm", onClick: () => { const fn = pendingLeave; hideConfirm(); fn?.(); }});
			const btnKeep = _getButton({text: "Keep editing", clazz: "ve-btn ve-btn-default ve-btn-sm", onClick: () => { hideConfirm(); btnApply.focus(); }});
			confirm.replaceChildren(
				_getElement("span", {clazz: "bqa__draft-confirm-copy", text: "This Quick Edit has unsaved changes. Apply them first, or discard them?"}),
				btnKeep,
				btnLeave,
			);
			confirm.hidden = false;
			bar.scrollIntoView?.({block: "nearest"});
			btnKeep.focus();
		};
		if (draftGuard) {
			draftGuard.isDirty = () => isDirty && section.isConnected;
			draftGuard.isConfirming = () => pendingLeave != null;
			draftGuard.requestLeave = requestLeave;
		}

		renderDraftStatus();
		section.append(bar, defense.group, abilities.group, proficiencies.group, defenses.group, senses.group, complex.ele);
		applyPane();
		content.replaceChildren(section);
	}

	static _getGuidedCard ({state, entry, title, snippet}) {
		const card = _getElement("details", {clazz: "bqa__guided-card"});
		if (state.ui?.open.has(entry)) card.open = true;
		card.addEventListener("toggle", () => {
			if (!state.ui) return;
			if (card.open) state.ui.open.add(entry);
			else state.ui.open.delete(entry);
		});
		const summary = _getElement("summary", {text: title});
		const setSnippet = text => {
			if (text) summary.setAttribute("data-snippet", text);
			else summary.setAttribute("data-snippet", "");
		};
		setSnippet(snippet);
		return {card, summary, setSnippet};
	}

	static _getMoveControls ({name, ix, length, move}) {
		const label = name || "entry";
		const btnUp = this._getIconButton({icon: "glyphicon-arrow-up", label: `Move ${label} up`, onClick: () => move(-1)});
		const btnDown = this._getIconButton({icon: "glyphicon-arrow-down", label: `Move ${label} down`, onClick: () => move(1)});
		btnUp.disabled = ix === 0;
		btnDown.disabled = ix === length - 1;
		return [btnUp, btnDown];
	}

	static _getIconButton ({icon, label, clazz = "ve-btn ve-btn-default ve-btn-xs", onClick}) {
		const btn = _getButton({text: "", clazz, title: label, onClick});
		btn.setAttribute("aria-label", label);
		btn.append(_getElement("span", {clazz: `glyphicon ${icon}`, attrs: {"aria-hidden": "true"}}));
		return btn;
	}

	static _getEntrySnippet (entries) {
		const first = (entries || []).find(it => typeof it === "string") ?? (entries || []).find(it => it?.entries)?.entries?.find?.(it => typeof it === "string");
		if (!first) return entries?.length ? "Structured content" : "";
		const text = (globalThis.Renderer?.stripTags ? Renderer.stripTags(first) : first).replace(/\s+/g, " ").trim();
		return text.length > 110 ? `${text.slice(0, 107).trimEnd()}…` : text;
	}

	static _getComplexEditor ({current, legendaryGroupContext = null, onDirty = null, onStructureChange = null}) {
		let legendaryGroupDraft = {kind: "unchanged"};
		const groupEditor = this.getLegendaryGroupEditor({
			getCurrent: () => legendaryGroupDraft.kind === "set" ? legendaryGroupDraft.group : legendaryGroupDraft.kind === "remove" ? null : current.legendaryGroup,
			getDraft: () => legendaryGroupDraft,
			onChange: draft => { legendaryGroupDraft = _copy(draft); onDirty?.(); },
			legendaryGroupContext,
		});
		const state = {
			entries: Object.fromEntries(_PROPS_ENTRY.map(prop => [prop, _copy(current[prop] || [])])),
			meta: {
				legendaryActions: current.legendaryActions,
				legendaryActionsLair: current.legendaryActionsLair,
				isNamedCreature: !!current.isNamedCreature,
				legendaryHeader: _copy(current.legendaryHeader || []),
				mythicHeader: _copy(current.mythicHeader || []),
			},
			// Cards start collapsed; entries the user adds or expands stay open across rerenders.
			ui: {open: new WeakSet()},
		};
		const ele = _getElement("section", {clazz: "bqa__complex"});
		const heading = _getElement("div", {clazz: "bqa__complex-heading"});
		const headingText = _getElement("div");
		headingText.append(
			_getElement("p", {text: "Guided mode covers common structures. Advanced JSON preserves every supported 5etools entry shape."}),
		);
		const modeSwitch = _getElement("div", {clazz: "bqa__mode-switch", attrs: {role: "tablist", "aria-label": "Complex editor mode"}});
		const btnGuided = _getButton({text: "Guided", clazz: "bqa__mode-btn", onClick: () => setMode("guided")});
		const btnAdvanced = _getButton({text: "Advanced JSON", clazz: "bqa__mode-btn", onClick: () => setMode("advanced")});
		btnGuided.setAttribute("role", "tab");
		btnAdvanced.setAttribute("role", "tab");
		modeSwitch.append(btnGuided, btnAdvanced);
		heading.append(headingText, modeSwitch);

		const wrpGuided = _getElement("div", {clazz: "bqa__guided"});
		const wrpAdvanced = _getElement("div", {clazz: "bqa__advanced"});
		const advancedGrid = _getElement("div", {clazz: "bqa__grid"});
		const advancedFields = Object.fromEntries(_PROPS_ENTRY.map(prop => [
			prop,
			this._getLabeledTextarea({
				grid: advancedGrid,
				label: `${prop.toTitleCase()} entries`,
				value: JSON.stringify(state.entries[prop], null, 2),
			}),
		]));
		Object.entries(advancedFields).forEach(([prop, textarea]) => textarea.parentElement?.setAttribute("data-bqa-pane", prop));
		const advancedError = _getElement("div", {clazz: "bqa__error", attrs: {role: "alert"}});
		wrpAdvanced.append(
			_getElement("p", {clazz: "bqa__advanced-note", text: "Use valid JSON arrays. Switching back to Guided mode is blocked until every array parses successfully."}),
			advancedGrid,
			advancedError,
		);
		ele.append(heading, wrpGuided, wrpAdvanced);

		let mode = "guided";
		const pending = new Map();
		const validateOrdinaryArrays = entries => Object.keys(CREATURE_ENTRY_SECTIONS).forEach(prop => entries[prop].forEach(entry => {
			if (current[prop]?.some(original => CollectionUtil.deepEquals(original, entry))) return;
			BestiaryQuickActionsStructuredEditor.validateOrdinaryEntry(entry);
		}));
		const collectPending = () => {
			const candidates = [...pending].map(([entry, raw]) => [entry, raw.validate()]);
			candidates.forEach(([entry, candidate]) => Object.assign(entry, candidate));
			validateOrdinaryArrays(state.entries);
		};
		const syncAdvanced = () => _PROPS_ENTRY.forEach(prop => advancedFields[prop].value = JSON.stringify(state.entries[prop], null, 2));
		const parseAdvanced = () => {
			const parsed = BestiaryQuickActionsStructuredEditor.parseEntryArrays(Object.fromEntries(_PROPS_ENTRY.map(prop => [prop, advancedFields[prop].value])));
			validateOrdinaryArrays(parsed);
			_PROPS_ENTRY.forEach(prop => state.entries[prop] = parsed[prop]);
			pending.clear();
		};
		const renderGuided = () => {
			wrpGuided.replaceChildren();
			this._renderSpellcastingEditor({parent: wrpGuided, state, rerender: rerenderChanged});
			this._renderActionEditor({parent: wrpGuided, state, prop: "legendary", title: "Legendary Actions", rerender: rerenderChanged, renderLegendaryGroup: section => section.append(groupEditor)});
			this._renderActionEditor({parent: wrpGuided, state, prop: "mythic", title: "Mythic Actions", rerender: rerenderChanged});
			Object.keys(CREATURE_ENTRY_SECTIONS).forEach(prop => this._renderOrdinaryEntryEditor({parent: wrpGuided, state, prop, pending, rerender: rerenderChanged}));
			onStructureChange?.(Object.fromEntries(_PROPS_ENTRY.map(prop => [prop, state.entries[prop].length])));
		};
		const rerenderChanged = () => {
			onDirty?.();
			renderGuided();
		};
		const setMode = nxtMode => {
			advancedError.textContent = "";
			if (mode === "advanced" && nxtMode === "guided") {
				try {
					parseAdvanced();
				} catch (e) {
					advancedError.textContent = e.message;
					return;
				}
				renderGuided();
			}
			if (mode === "guided" && nxtMode === "advanced") {
				try {
					collectPending();
				} catch (e) {
					advancedError.textContent = e.message;
					return;
				}
				syncAdvanced();
			}
			mode = nxtMode;
			btnGuided.setAttribute("aria-selected", mode === "guided" ? "true" : "false");
			btnAdvanced.setAttribute("aria-selected", mode === "advanced" ? "true" : "false");
			wrpGuided.hidden = mode !== "guided";
			wrpAdvanced.hidden = mode !== "advanced";
		};

		renderGuided();
		setMode("guided");
		return {
			ele,
			getLegendaryGroupDraft: () => _copy(legendaryGroupDraft),
			getValues: () => {
				if (mode === "advanced") parseAdvanced();
				else collectPending();
				const invalidControl = ele.querySelector(":invalid");
				if (invalidControl) throw new Error(invalidControl.validationMessage || "Correct the invalid complex-section field before applying.");
				state.entries.spellcasting.forEach(trait => BestiaryQuickActionsStructuredEditor.validateSpellRows({
					traitName: trait.name,
					rows: BestiaryQuickActionsStructuredEditor.getSpellRows(trait),
				}));
				["legendary", "mythic"].forEach(prop => state.entries[prop].forEach(entry => {
					if (!`${entry.name || ""}`.trim()) throw new Error(`Each ${prop} action needs a name.`);
					if (!Array.isArray(entry.entries)) throw new Error(`${entry.name} entries must be an array.`);
				}));
				return {..._copy(state.entries), ..._copy(state.meta)};
			},
		};
	}

	static _renderSpellcastingEditor ({parent, state, rerender}) {
		const section = _getElement("section", {clazz: "bqa__guided-section", attrs: {"data-bqa-jump-target": "spellcasting", "data-bqa-pane": "spellcasting"}});
		const header = _getElement("div", {clazz: "bqa__guided-header"});
		const heading = _getElement("div");
		heading.append(
			_getElement("h6", {text: "Spellcasting"}),
			_getElement("p", {text: "Build casting traits from headers, frequencies, spell levels, and rendered spell tags."}),
		);
		header.append(heading, _getButton({
			text: "Add Spellcasting Trait",
			onClick: () => {
				const trait = {name: "Spellcasting", will: []};
				state.entries.spellcasting.push(trait);
				state.ui?.open.add(trait);
				rerender();
			},
		}));
		section.append(header);
		if (!state.entries.spellcasting.length) section.append(_getElement("div", {clazz: "bqa__empty bqa__empty--compact", text: "No spellcasting traits. Add one or use Advanced JSON."}));
		state.entries.spellcasting.forEach((trait, ix) => section.append(this._getSpellcastingCard({state, trait, ix, rerender})));
		parent.append(section);
	}

	static _getSpellcastingCard ({state, trait, ix, rerender}) {
		const getSpellSnippet = () => {
			const spellRows = BestiaryQuickActionsStructuredEditor.getSpellRows(state.entries.spellcasting[ix] || trait);
			const count = spellRows.reduce((sum, row) => sum + (row.spells?.length || 0), 0);
			return `${spellRows.length} spell group${spellRows.length === 1 ? "" : "s"} · ${count} spell${count === 1 ? "" : "s"}`;
		};
		const {card, summary, setSnippet} = this._getGuidedCard({state, entry: trait, title: trait.name || `Spellcasting Trait ${ix + 1}`, snippet: getSpellSnippet()});
		const body = _getElement("div", {clazz: "bqa__guided-card-body"});
		const controls = _getElement("div", {clazz: "bqa__card-controls"});
		const move = delta => {
			const [moved] = state.entries.spellcasting.splice(ix, 1);
			state.entries.spellcasting.splice(ix + delta, 0, moved);
			rerender();
		};
		controls.append(...this._getMoveControls({name: trait.name, ix, length: state.entries.spellcasting.length, move}), _getButton({
			text: "Remove",
			clazz: "ve-btn ve-btn-danger ve-btn-xs",
			onClick: () => {
				state.entries.spellcasting.splice(ix, 1);
				rerender();
			},
		}));

		const metaGrid = _getElement("div", {clazz: "bqa__guided-meta"});
		const name = this._getLabeledInput({grid: metaGrid, label: "Trait name", value: trait.name || ""});
		const displayAs = this._getLabeledSelect({
			grid: metaGrid,
			label: "Display under",
			values: (Renderer.monster.CHILD_PROPS__SPELLCASTING_DISPLAY_AS || ["trait", "action", "bonus", "reaction"]).map(value => ({value, label: value.toTitleCase()})),
			value: trait.displayAs || "trait",
		});
		const ability = this._getLabeledSelect({
			grid: metaGrid,
			label: "Casting ability",
			values: [{value: "", label: "Infer from text"}, ..._PROPS_ABILITY.map(value => ({value, label: Parser.attAbvToFull(value)}))],
			value: trait.ability || "",
		});
		const headerEntries = this._getLabeledTextarea({grid: metaGrid, label: "Header entries", value: UiUtil.getEntriesAsText(trait.headerEntries)});
		const footerEntries = this._getLabeledTextarea({grid: metaGrid, label: "Footer entries", value: UiUtil.getEntriesAsText(trait.footerEntries)});

		const rows = BestiaryQuickActionsStructuredEditor.getSpellRows(trait);
		const rowsWrp = _getElement("div", {clazz: "bqa__spell-rows"});
		const rowError = _getElement("div", {clazz: "bqa__error", attrs: {role: "alert"}});
		const rowControls = [];
		const readRows = () => {
			rowControls.forEach(({row, type, key, level, slots, lower, spells}) => {
				row.type = type.value;
				row.key = key?.value.trim();
				row.level = level?.value;
				row.slots = slots?.value;
				row.lower = lower?.value;
				row.spells = UiUtil.getTextAsEntries(spells.value);
			});
		};
		const applyRows = () => {
			state.entries.spellcasting[ix] = BestiaryQuickActionsStructuredEditor.applySpellRows({trait: state.entries.spellcasting[ix], rows});
		};
		const commitRows = () => {
			readRows();
			try {
				BestiaryQuickActionsStructuredEditor.validateSpellRows({traitName: name.value, rows});
				rowError.textContent = "";
				applyRows();
				return true;
			} catch (e) {
				rowError.textContent = e.message;
				return false;
			}
		};
		rows.forEach((row, rowIx) => {
			const wrp = _getElement("div", {clazz: "bqa__spell-row"});
			const type = _getElement("select", {clazz: "ve-form-control"});
			BestiaryQuickActionsStructuredEditor.SPELL_ROW_TYPES.forEach(meta => {
				const option = _getElement("option", {text: meta.label, attrs: {value: meta.value}});
				if (meta.value === row.type) option.selected = true;
				type.append(option);
			});
			let key = null;
			let level = null;
			let slots = null;
			let lower = null;
			if (!["will", "constant", "ritual", "spells"].includes(row.type)) key = _getElement("input", {clazz: "ve-form-control", attrs: {value: row.key || "1", "aria-label": "Use count", placeholder: "1 or 1e"}});
			if (row.type === "spells") {
				level = _getElement("input", {clazz: "ve-form-control", attrs: {type: "number", min: "0", max: "9", value: row.level ?? 0, "aria-label": "Spell level"}});
				slots = _getElement("input", {clazz: "ve-form-control", attrs: {type: "number", min: "0", value: row.slots ?? "", placeholder: "Slots", "aria-label": "Spell slots"}});
				lower = _getElement("input", {clazz: "ve-form-control", attrs: {type: "number", min: "0", max: "9", value: row.lower ?? "", placeholder: "Lower", "aria-label": "Lower spell level"}});
			}
			const spells = _getElement("textarea", {clazz: "ve-form-control bqa__spell-list", attrs: {placeholder: "{@spell fire bolt}\\n{@spell shield}"}});
			spells.value = UiUtil.getEntriesAsText(row.spells);
			const btns = _getElement("div", {clazz: "bqa__spell-row-actions"});
			const move = delta => {
				if (!commitRows()) return;
				const [moved] = rows.splice(rowIx, 1);
				rows.splice(rowIx + delta, 0, moved);
				applyRows();
				rerender();
			};
			const btnUp = _getButton({text: "↑", clazz: "ve-btn ve-btn-default ve-btn-xs", title: "Move spell row up", onClick: () => move(-1)});
			const btnDown = _getButton({text: "↓", clazz: "ve-btn ve-btn-default ve-btn-xs", title: "Move spell row down", onClick: () => move(1)});
			btnUp.disabled = rowIx === 0;
			btnDown.disabled = rowIx === rows.length - 1;
			btns.append(btnUp, btnDown, _getButton({
				text: "Remove",
				clazz: "ve-btn ve-btn-danger ve-btn-xs",
				onClick: () => {
					readRows();
					rows.splice(rowIx, 1);
					applyRows();
					rerender();
				},
			}));
			const top = _getElement("div", {clazz: "bqa__spell-row-meta"});
			top.append(type);
			if (key) top.append(key);
			if (level) top.append(level, slots, lower);
			wrp.append(top, spells, btns);
			rowsWrp.append(wrp);
			rowControls.push({row, type, key, level, slots, lower, spells});
			[type, key, level, slots, lower, spells].filter(Boolean).forEach(ele => ele.addEventListener("change", () => {
				if (!commitRows()) return;
				if (ele === type) return rerender();
				updatePreview();
			}));
		});

		const preview = _getElement("div", {clazz: "bqa__render-preview"});
		const updatePreview = () => {
			this._renderSpellcastingPreview({preview, trait: state.entries.spellcasting[ix]});
			setSnippet(getSpellSnippet());
		};
		const commitMeta = () => {
			const nxt = state.entries.spellcasting[ix];
			nxt.name = name.value.trim();
			if (displayAs.value === "trait") delete nxt.displayAs;
			else nxt.displayAs = displayAs.value;
			if (ability.value) nxt.ability = ability.value;
			else delete nxt.ability;
			const nxtHeader = UiUtil.getTextAsEntries(headerEntries.value);
			const nxtFooter = UiUtil.getTextAsEntries(footerEntries.value);
			if (nxtHeader.length) nxt.headerEntries = nxtHeader;
			else delete nxt.headerEntries;
			if (nxtFooter.length) nxt.footerEntries = nxtFooter;
			else delete nxt.footerEntries;
			summary.textContent = nxt.name || `Spellcasting Trait ${ix + 1}`;
			updatePreview();
		};
		name.addEventListener("input", () => {
			state.entries.spellcasting[ix].name = name.value;
			summary.textContent = name.value || `Spellcasting Trait ${ix + 1}`;
		});
		[displayAs, ability, headerEntries, footerEntries].forEach(ele => ele.addEventListener("change", commitMeta));
		body.append(
			controls,
			metaGrid,
			_getElement("div", {clazz: "bqa__subheading", text: "Spell groups"}),
			rowsWrp,
			rowError,
			_getButton({
				text: "Add Spell Group",
				onClick: () => {
					if (rows.length && !commitRows()) return;
					const directType = ["will", "constant", "ritual"].find(type => !rows.some(row => row.type === type));
					if (directType) rows.push({type: directType, spells: []});
					else {
						const usedKeys = new Set(rows.filter(row => row.type === "daily").map(row => `${row.key}`));
						let count = 1;
						while (usedKeys.has(`${count}`)) count++;
						rows.push({type: "daily", key: `${count}`, spells: []});
					}
					applyRows();
					rerender();
				},
			}),
			_getElement("div", {clazz: "bqa__subheading", text: "Rendered preview"}),
			preview,
		);
		card.append(summary, body);
		updatePreview();
		return card;
	}

	static _renderSpellcastingPreview ({preview, trait}) {
		try {
			const displayAsProp = trait.displayAs || "trait";
			const rendered = Renderer.monster.getSpellcastingRenderedTraits(Renderer.get(), {spellcasting: [_copy(trait)]}, {displayAsProp})[0]?.rendered;
			preview.innerHTML = rendered || `<span class="ve-muted">Add a header or spell group to preview this trait.</span>`;
		} catch (e) {
			preview.textContent = `Preview unavailable: ${e.message}`;
		}
	}

	static _renderActionEditor ({parent, state, prop, title, rerender, renderLegendaryGroup = null}) {
		const isLegendary = prop === "legendary";
		const section = _getElement("section", {clazz: "bqa__guided-section", attrs: {"data-bqa-jump-target": prop, "data-bqa-pane": prop}});
		const header = _getElement("div", {clazz: "bqa__guided-header"});
		const heading = _getElement("div");
		heading.append(
			_getElement("h6", {text: title}),
			_getElement("p", {text: isLegendary ? "Set action economy, introduction text, costs, and ordered actions." : "Set mythic introduction text and ordered actions."}),
		);
		header.append(heading, _getButton({
			text: `Add ${isLegendary ? "Legendary" : "Mythic"} Action`,
			onClick: () => {
				const entry = {name: "New Action", entries: ["Describe the action."]};
				state.entries[prop].push(entry);
				state.ui?.open.add(entry);
				rerender();
			},
		}));
		section.append(header);
		if (isLegendary) renderLegendaryGroup?.(section);

		const metaGrid = _getElement("div", {clazz: "bqa__guided-meta"});
		if (isLegendary) {
			const count = this._getLabeledInput({grid: metaGrid, label: "Actions per round", value: state.meta.legendaryActions ?? "", type: "number", placeholder: "Default: 3"});
			const lairCount = this._getLabeledInput({grid: metaGrid, label: "Actions in lair", value: state.meta.legendaryActionsLair ?? "", type: "number", placeholder: "Default: 3"});
			const namedWrp = _getElement("label", {clazz: "bqa__check bqa__field--wide"});
			const named = _getElement("input", {attrs: {type: "checkbox"}});
			named.checked = state.meta.isNamedCreature;
			namedWrp.append(named, document.createTextNode(" Treat the creature's name as a proper noun in generated introduction text"));
			metaGrid.append(namedWrp);
			count.addEventListener("input", () => state.meta.legendaryActions = count.value.trim() ? Number(count.value) : undefined);
			lairCount.addEventListener("input", () => state.meta.legendaryActionsLair = lairCount.value.trim() ? Number(lairCount.value) : undefined);
			named.addEventListener("change", () => state.meta.isNamedCreature = named.checked);
		}
		const headerProp = isLegendary ? "legendaryHeader" : "mythicHeader";
		const intro = this._getLabeledTextarea({grid: metaGrid, label: `${title} introduction`, value: UiUtil.getEntriesAsText(state.meta[headerProp])});
		intro.addEventListener("change", () => {
			state.meta[headerProp] = UiUtil.getTextAsEntries(intro.value);
			updateSectionPreview();
		});
		section.append(metaGrid);

		const list = _getElement("div", {clazz: "bqa__action-cards"});
		state.entries[prop].forEach((entry, ix) => list.append(this._getActionCard({state, prop, entry, ix, rerender, onChange: () => updateSectionPreview()})));
		if (!state.entries[prop].length) list.append(_getElement("div", {clazz: "bqa__empty bqa__empty--compact", text: `No ${title.toLowerCase()}. Add one or use Advanced JSON.`}));
		const preview = _getElement("div", {clazz: "bqa__render-preview"});
		const updateSectionPreview = () => {
			try {
				const entries = [
					...(state.meta[headerProp] || []),
					...state.entries[prop].map(entry => ({type: "entries", name: entry.name, entries: entry.entries || []})),
				];
				preview.innerHTML = entries.length ? Renderer.get().render({type: "entries", entries}) : `<span class="ve-muted">Nothing to preview yet.</span>`;
			} catch (e) {
				preview.textContent = `Preview unavailable: ${e.message}`;
			}
		};
		section.append(list, _getElement("div", {clazz: "bqa__subheading", text: "Rendered preview"}), preview);
		parent.append(section);
		updateSectionPreview();
	}

	static _renderOrdinaryEntryEditor ({parent, state, prop, pending, rerender}) {
		const title = CREATURE_ENTRY_SECTIONS[prop];
		const section = _getElement("section", {clazz: "bqa__guided-section", attrs: {"data-entry-section": prop, "data-bqa-jump-target": prop, "data-bqa-pane": prop}});
		const header = _getElement("div", {clazz: "bqa__guided-header"});
		header.append(_getElement("h6", {text: title}));
		header.append(_getButton({
			text: `Add new ${title.toLowerCase().slice(0, -1)}`,
			onClick: () => {
				const entry = {name: "New Entry", entries: ["Describe the entry."]};
				state.entries[prop].push(entry);
				state.ui?.open.add(entry);
				rerender();
			},
		}), _getButton({
			text: `Add ${title.toLowerCase()} from library`,
			onClick: () => this._pRenderEntryLibrary({parent: picker, state, prop, rerender, opener: header.lastElementChild}),
		}));
		const picker = _getElement("div");
		const list = _getElement("div", {clazz: "bqa__action-cards"});
		state.entries[prop].forEach((entry, index) => {
			const {card, summary, setSnippet} = this._getGuidedCard({state, entry, title: entry.name || "Unnamed entry", snippet: this._getEntrySnippet(entry.entries)});
			const body = _getElement("div", {clazz: "bqa__guided-card-body"});
			const error = _getElement("div", {clazz: "bqa__error", attrs: {role: "alert"}});
			const raw = pending.get(entry) || {original: structuredClone(entry), name: entry.name, json: !entry.entries.every(it => typeof it === "string"), body: JSON.stringify(entry.entries, null, 2), paragraphs: [...entry.entries]};
			pending.set(entry, raw);
			const grid = _getElement("div", {clazz: "bqa__guided-meta"});
			const name = this._getLabeledInput({grid, label: `${title} entry name`, value: raw.name});
			const validate = () => {
				const entries = raw.json ? BestiaryQuickActionsStructuredEditor.parseOrdinaryEntryBody(raw.body, raw.name) : [...raw.paragraphs];
				const candidate = {...entry, ...(raw.name != null ? {name: raw.name} : {}), entries};
				if (CollectionUtil.deepEquals(candidate, raw.original)) return candidate;
				BestiaryQuickActionsStructuredEditor.validateOrdinaryEntry(candidate);
				return candidate;
			};
			raw.validate = validate;
			const preview = _getElement("div", {clazz: "bqa__render-preview"});
			const update = () => {
				error.textContent = "";
				try {
					const candidate = validate();
					if (Object.hasOwn(candidate, "name")) entry.name = candidate.name;
					else delete entry.name;
					entry.entries = candidate.entries;
					summary.textContent = entry.name || "Unnamed entry";
					setSnippet(this._getEntrySnippet(entry.entries));
					preview.innerHTML = Renderer.get().render(entry);
				} catch (e) {
					error.textContent = e.message;
				}
			};
			name.addEventListener("input", () => { raw.name = name.value; update(); });
			if (raw.json) {
				const input = this._getLabeledTextarea({grid, label: `${title} entry body JSON`, value: raw.body});
				input.addEventListener("input", () => { raw.body = input.value; update(); });
			} else {
				raw.paragraphs.forEach((text, ix) => {
					const input = this._getLabeledTextarea({grid, label: `${title} entry paragraph ${ix + 1}`, value: text});
					input.addEventListener("input", () => { raw.paragraphs[ix] = input.value; update(); });
					grid.append(_getButton({text: `Remove paragraph ${ix + 1}`, onClick: () => { raw.paragraphs.splice(ix, 1); rerender(); }}));
				});
			}
			const controls = _getElement("div", {clazz: "bqa__card-controls"});
			const move = delta => {
				const [item] = state.entries[prop].splice(index, 1);
				state.entries[prop].splice(index + delta, 0, item);
				rerender();
			};
			controls.append(...this._getMoveControls({name: entry.name, ix: index, length: state.entries[prop].length, move}), _getButton({text: "Remove",
				clazz: "ve-btn ve-btn-danger ve-btn-xs",
				onClick: () => {
					state.entries[prop].splice(index, 1);
					pending.delete(entry);
					rerender();
				}}), _getButton({text: raw.json ? "Use paragraph controls" : "Edit structured JSON",
				clazz: "ve-btn ve-btn-default ve-btn-xs",
				onClick: () => {
					try {
						const next = validate();
						if (raw.json && !next.entries.every(it => typeof it === "string")) throw new Error("This entry has nested content. Keep Structured JSON to preserve it.");
						raw.json = !raw.json;
						raw.body = JSON.stringify(next.entries, null, 2);
						raw.paragraphs = [...next.entries];
						rerender();
					} catch (e) { error.textContent = e.message; }
				}}));
			if (!raw.json) controls.append(_getButton({text: "Add paragraph", clazz: "ve-btn ve-btn-default ve-btn-xs", onClick: () => { raw.paragraphs.push(""); rerender(); }}));
			body.append(controls, grid, error, preview);
			card.append(summary, body);
			list.append(card);
			update();
		});
		if (!state.entries[prop].length) list.append(_getElement("p", {clazz: "bqa__empty", text: `No ${title.toLowerCase()}. Add a new entry or choose one from the library.`}));
		section.append(header, picker, list);
		parent.append(section);
	}

	static async _pRenderEntryLibrary ({parent, state, prop, rerender, opener}) {
		const panel = _getElement("section", {clazz: "bqa__guided-section", attrs: {"aria-label": "Creature entry library"}});
		parent.replaceChildren(panel);
		const isCurrent = () => panel.isConnected && parent.contains(panel);
		const status = _getElement("p", {attrs: {role: "status", "aria-live": "polite"}, text: "Loading site, prerelease, and homebrew creature entries..."});
		const error = _getElement("p", {clazz: "bqa__error", attrs: {role: "alert"}});
		const cancel = () => { parent.replaceChildren(); opener?.focus(); };
		panel.addEventListener("keydown", event => {
			if (event.key !== "Escape") return;
			event.preventDefault();
			event.stopPropagation();
			cancel();
		});
		panel.append(_getElement("h6", {text: "Creature entry library"}), status, error, _getButton({text: "Cancel library", onClick: cancel}));
		let catalog;
		try {
			catalog = await pLoadCreatureEntryLibrary();
		} catch (e) {
			if (!isCurrent()) return;
			status.textContent = "";
			error.textContent = e.message;
			panel.append(_getButton({text: "Retry library load", onClick: () => this._pRenderEntryLibrary({parent, state, prop, rerender, opener})}));
			return;
		}
		if (!isCurrent()) return;
		if (catalog.warnings.length) {
			const warnings = _getElement("details", {clazz: "bqa__error"});
			warnings.append(_getElement("summary", {text: `Unavailable entries (${catalog.warnings.length})`}), ...catalog.warnings.map(text => _getElement("p", {text})));
			panel.append(warnings);
		}
		const fields = _getElement("div", {clazz: "bqa__guided-meta"});
		const search = this._getLabeledInput({grid: fields, label: "Search creature entries", value: "", placeholder: "Entry, creature, book, or source code"});
		search.type = "search";
		const kind = document.createElement("select");
		kind.className = "ve-form-control";
		kind.setAttribute("aria-label", "Entry kind");
		kind.append(new Option("All entry kinds", ""), ...Object.entries(CREATURE_ENTRY_SECTIONS).map(([key, title]) => new Option(title, key)));
		kind.value = prop;
		const source = document.createElement("select");
		source.className = "ve-form-control";
		source.setAttribute("aria-label", "Entry source book");
		source.append(new Option("All source books", ""), ...[...new Set(catalog.entries.map(it => it.source))].sort().map(key => new Option(`${Parser.sourceJsonToFull(key)} (${key})`, key)));
		fields.append(kind, source);
		const rows = _getElement("div", {clazz: "bqa__list"});
		const preview = _getElement("div", {clazz: "bqa__render-preview"});
		const duplicate = _getElement("div", {clazz: "bqa__error", attrs: {role: "status"}});
		let selected = null;
		let page = 0;
		const add = _getButton({text: "Add to draft",
			clazz: "ve-btn ve-btn-primary ve-btn-sm",
			onClick: () => {
				if (!isCurrent() || !selected) return;
				const hasName = state.entries[selected.prop].some(it => `${it.name || ""}`.toLowerCase() === selected.entry.name.toLowerCase());
				if (hasName && add.textContent !== "Add separate copy") {
					duplicate.textContent = `The ${CREATURE_ENTRY_SECTIONS[selected.prop].toLowerCase()} draft already contains "${selected.entry.name}". Add a separate copy or cancel; nothing will be overwritten.`;
					add.textContent = "Add separate copy";
					return;
				}
				try { BestiaryQuickActionsStructuredEditor.validateOrdinaryEntry(selected.entry); } catch (e) { error.textContent = e.message; return; }
				const added = structuredClone(selected.entry);
				state.entries[selected.prop].push(added);
				state.ui?.open.add(added);
				rerender();
			}});
		add.disabled = true;
		const clear = () => {
			selected = null;
			preview.replaceChildren();
			duplicate.textContent = "";
			error.textContent = "";
			add.textContent = "Add to draft";
			add.disabled = true;
		};
		const previous = _getButton({text: "Previous entries", onClick: () => { page--; render(); }});
		const next = _getButton({text: "Next entries", onClick: () => { page++; render(); }});
		const render = () => {
			clear();
			const result = getCreatureEntryMatches({entries: catalog.entries, query: search.value, prop: kind.value, source: source.value, page});
			page = result.page;
			status.textContent = result.total ? `${result.total} matching entries. Page ${page + 1} of ${result.pages}.` : catalog.entries.length ? "No entries match these filters." : "No usable creature entries are loaded.";
			previous.disabled = page === 0;
			next.disabled = page + 1 >= result.pages;
			rows.replaceChildren();
			result.rows.forEach(item => {
				const row = _getElement("div", {clazz: "bqa__row"});
				const label = `${item.entry.name} - ${item.creature} - ${item.sourceLabel} - ${CREATURE_ENTRY_SECTIONS[item.prop]}`;
				row.append(_getElement("span", {text: label}), _getButton({text: "Preview entry",
					title: label,
					onClick: () => {
						clear();
						try {
							BestiaryQuickActionsStructuredEditor.validateOrdinaryEntry(item.entry);
							preview.innerHTML = Renderer.get().render(item.entry);
							preview.prepend(_getElement("p", {text: `${label}${item.page != null ? `, page ${item.page}` : ""}`}));
							selected = item;
							add.textContent = `Add to ${CREATURE_ENTRY_SECTIONS[item.prop].toLowerCase()} draft`;
							add.disabled = false;
						} catch (e) { error.textContent = `Could not preview entry: ${e.message}`; }
					}}));
				rows.append(row);
			});
		};
		[search, kind, source].forEach(control => control.addEventListener(control === search ? "input" : "change", () => { page = 0; render(); }));
		panel.append(fields, rows, previous, next, preview, duplicate, add);
		render();
		search.focus();
	}

	static _getActionCard ({state, prop, entry, ix, rerender, onChange}) {
		const isLegendary = prop === "legendary";
		const {card, summary, setSnippet} = this._getGuidedCard({state, entry, title: entry.name || `Action ${ix + 1}`, snippet: this._getEntrySnippet(entry.entries)});
		const body = _getElement("div", {clazz: "bqa__guided-card-body"});
		const controls = _getElement("div", {clazz: "bqa__card-controls"});
		const move = delta => {
			const [moved] = state.entries[prop].splice(ix, 1);
			state.entries[prop].splice(ix + delta, 0, moved);
			rerender();
		};
		controls.append(...this._getMoveControls({name: entry.name, ix, length: state.entries[prop].length, move}), _getButton({
			text: "Remove",
			clazz: "ve-btn ve-btn-danger ve-btn-xs",
			onClick: () => {
				state.entries[prop].splice(ix, 1);
				rerender();
			},
		}));

		const grid = _getElement("div", {clazz: "bqa__guided-meta"});
		const name = this._getLabeledInput({
			grid,
			label: "Action name",
			value: isLegendary ? BestiaryQuickActionsStructuredEditor.getLegendaryActionBaseName(entry.name) : entry.name || "",
		});
		const cost = isLegendary
			? this._getLabeledInput({grid, label: "Action cost", value: BestiaryQuickActionsStructuredEditor.getLegendaryActionCost(entry.name), type: "number"})
			: null;
		if (cost) {
			cost.min = "1";
			cost.step = "1";
			cost.required = true;
		}
		const entries = this._getLabeledTextarea({grid, label: "Action entries", value: UiUtil.getEntriesAsText(entry.entries)});
		const commit = () => {
			if (cost && !cost.checkValidity()) return;
			const nxt = state.entries[prop][ix];
			nxt.name = isLegendary
				? BestiaryQuickActionsStructuredEditor.getLegendaryActionName({name: name.value, cost: cost.value})
				: name.value.trim();
			nxt.entries = UiUtil.getTextAsEntries(entries.value);
			summary.textContent = nxt.name || `Action ${ix + 1}`;
			setSnippet(this._getEntrySnippet(nxt.entries));
			onChange();
		};
		name.addEventListener("input", () => {
			if (cost && !cost.checkValidity()) {
				summary.textContent = name.value || `Action ${ix + 1}`;
				return;
			}
			const nxtName = isLegendary
				? BestiaryQuickActionsStructuredEditor.getLegendaryActionName({name: name.value, cost: cost.value})
				: name.value;
			state.entries[prop][ix].name = nxtName;
			summary.textContent = nxtName || `Action ${ix + 1}`;
		});
		if (cost) cost.addEventListener("change", commit);
		entries.addEventListener("change", commit);
		body.append(controls, grid);
		card.append(summary, body);
		return card;
	}

	static _getQuickEditPatch ({current, fields, complexValues}) {
		const patch = {set: {}, remove: []};
		const numberFields = ["ac", "walk", "fly", "str", "dex", "con", "int", "wis", "cha", "passive"];
		numberFields.forEach(key => {
			const raw = fields[key].value.trim();
			if (!raw) return;
			const value = Number(raw);
			if (!Number.isFinite(value)) throw new Error(`${fields[key].dataset.label} must be a number.`);
		});
		["hpAverage", ..._PROPS_ABILITY].forEach(key => {
			if (!fields[key].value.trim()) throw new Error(`${fields[key].dataset.label} is required.`);
		});

		const first = current.ac?.[0];
		const currentAc = typeof first === "number" ? first : first?.ac;
		const acRaw = fields.ac.value.trim();
		if (!acRaw && currentAc != null) throw new Error("Armor Class is required.");
		if (acRaw) {
			const acValue = Number(acRaw);
			const ac = [
				typeof first === "object" && first.ac != null ? {..._copy(first), ac: acValue} : acValue,
				..._copy(current.ac?.slice(1) || []),
			];
			if (!_isEqual(ac, current.ac)) patch.set.ac = ac;
		}

		const hpRaw = fields.hpAverage.value.trim();
		const hpAverage = Number(hpRaw);
		const hpFormula = fields.hpFormula.value.trim();
		if (hpFormula && !Number.isFinite(hpAverage)) throw new Error("Hit Points must be a number when a Hit Dice formula is present.");
		const isHpChanged = hpRaw !== `${current.hp?.average ?? current.hp?.special ?? ""}` || hpFormula !== `${current.hp?.formula || ""}`;
		if (isHpChanged) {
			const hp = hpFormula
				? {average: hpAverage, formula: hpFormula}
				: Number.isFinite(hpAverage)
					? {special: `${hpAverage}`}
					: {special: hpRaw};
			if (!_isEqual(hp, current.hp)) patch.set.hp = hp;
		}

		const speed = _copy(current.speed || {});
		["walk", "fly"].forEach(prop => {
			const raw = fields[prop].value.trim();
			const currentValue = current.speed?.[prop];
			const currentNumber = typeof currentValue === "number" ? currentValue : currentValue?.number;
			if (`${currentNumber ?? ""}` === raw) return;
			if (!raw) return delete speed[prop];
			speed[prop] = typeof currentValue === "object"
				? {..._copy(currentValue), number: Number(raw)}
				: Number(raw);
		});
		if (!_isEqual(speed, current.speed || {})) patch.set.speed = speed;

		_PROPS_ABILITY.forEach(ab => {
			const value = Number(fields[ab].value);
			if (value !== current[ab]) patch.set[ab] = value;
		});

		const save = fields.save.getValue ? fields.save.getValue() : this._getKeyValueObject(fields.save.value, "saving throws");
		if (!_isEqual(save, current.save || {})) patch.set.save = save;
		const skill = fields.skill.getValue ? fields.skill.getValue() : this._getKeyValueObject(fields.skill.value, "skills");
		if (!_isEqual(skill, current.skill || {})) patch.set.skill = skill;
		["vulnerable", "resist", "immune", "conditionImmune", "senses", "languages"].forEach(prop => {
			const value = fields[prop].getValue ? fields[prop].getValue() : this._getArrayValue(fields[prop].value, fields[prop].dataset.label);
			if (!_isEqual(value, current[prop] || [])) patch.set[prop] = value;
		});
		if (fields.passive.value.trim()) {
			const passive = Number(fields.passive.value);
			if (passive !== current.passive) patch.set.passive = passive;
		} else if (current.passive != null) patch.remove.push("passive");

		const cr = fields.cr.value.trim();
		if (!cr && current.cr != null) throw new Error("Challenge Rating is required.");
		if (cr) {
			const nxtCr = typeof current.cr === "object" ? {..._copy(current.cr), cr} : cr;
			if (!_isEqual(nxtCr, current.cr)) patch.set.cr = nxtCr;
		}

		_PROPS_ENTRY.forEach(prop => {
			if (!_isEqual(complexValues[prop], current[prop] || [])) patch.set[prop] = complexValues[prop];
		});
		["legendaryActions", "legendaryActionsLair"].forEach(prop => {
			const value = complexValues[prop];
			if (value != null && value !== "") {
				if (!Number.isInteger(value) || value < 1) throw new Error(`${prop === "legendaryActions" ? "Legendary actions" : "Lair legendary actions"} must be a positive whole number.`);
				if (value !== current[prop]) patch.set[prop] = value;
			} else if (current[prop] != null) patch.remove.push(prop);
		});
		if (complexValues.isNamedCreature) {
			if (!current.isNamedCreature) patch.set.isNamedCreature = true;
		} else if (current.isNamedCreature != null) patch.remove.push("isNamedCreature");
		["legendaryHeader", "mythicHeader"].forEach(prop => {
			const value = complexValues[prop] || [];
			if (value.length) {
				if (!_isEqual(value, current[prop] || [])) patch.set[prop] = value;
			} else if (current[prop]?.length) patch.remove.push(prop);
		});
		return patch;
	}

	static _getArrayText (value) {
		if (!value?.length) return "";
		return value.every(it => typeof it === "string")
			? value.join(", ")
			: JSON.stringify(value);
	}

	static _getArrayValue (text, label) {
		const clean = text.trim();
		if (!clean) return [];
		if (!clean.startsWith("[")) return clean.split(",").map(it => it.trim()).filter(Boolean);
		let parsed;
		try {
			parsed = JSON.parse(clean);
		} catch (e) {
			throw new Error(`${label} contains invalid JSON: ${e.message}`, {cause: e});
		}
		if (!Array.isArray(parsed)) throw new Error(`${label} must be a comma-separated list or JSON array.`);
		return parsed;
	}

	static _getKeyValueText (obj) {
		const entries = Object.entries(obj || {});
		if (entries.some(([, value]) => typeof value === "object")) return JSON.stringify(obj);
		return entries.map(([key, value]) => `${key}:${value}`).join(", ");
	}

	static _getKeyValueObject (text, label) {
		const clean = text.trim();
		if (!clean) return {};
		if (clean.startsWith("{")) {
			let parsed;
			try {
				parsed = JSON.parse(clean);
			} catch (e) {
				throw new Error(`${label.toTitleCase()} contain invalid JSON: ${e.message}`, {cause: e});
			}
			if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error(`${label.toTitleCase()} must be a “name:value” list or JSON object.`);
			return parsed;
		}
		return Object.fromEntries(clean.split(",").map(part => {
			const [key, ...valueParts] = part.split(":");
			const value = valueParts.join(":").trim();
			if (!key.trim() || !value) throw new Error(`Each ${label} entry must use “name:value”.`);
			return [key.trim(), value];
		}));
	}

	/**
	 * Saving throws / skills as labelled rows with a bonus each, added from a list of known names so
	 * nobody has to remember "wis:+3" syntax. Values that are not plain bonuses (e.g. a skill `other`
	 * block) stay as removable pills and round-trip untouched.
	 */
	static _getBonusRowsEditor ({grid, label, noun, value, options, getSuggestion = null, onDirty = null}) {
		const wrp = _getElement("div", {clazz: "bqa__field bqa__field--picker", attrs: {role: "group", "aria-label": label}});
		wrp.append(_getElement("span", {clazz: "bqa__field-label", text: label}));
		const list = _getElement("div", {clazz: "bqa__bonus-rows"});
		const add = _getElement("select", {clazz: "ve-form-control bqa__picker-add", attrs: {"aria-label": `Add ${noun}`}});
		const getName = key => options.find(it => it.value === key)?.label ?? `${key}`.toTitleCase();
		const rows = Object.entries(value || {}).map(([key, original]) => ({key, original, text: typeof original === "object" && original ? null : `${original ?? ""}`}));

		const render = ({focusKey = null} = {}) => {
			list.replaceChildren(...rows.map(row => {
				const name = getName(row.key);
				const ele = _getElement("div", {clazz: "bqa__bonus-row", attrs: {"data-bqa-bonus-key": row.key}});
				ele.append(_getElement("span", {clazz: "bqa__bonus-name", text: name}));
				if (row.text == null) {
					ele.classList.add("bqa__bonus-row--preserved");
					ele.append(_getElement("span", {clazz: "bqa__bonus-preserved", text: this._getPreservedValueText(row.original), attrs: {title: "Kept exactly as written. Edit it in the source if it needs to change."}}));
				} else {
					const input = _getElement("input", {clazz: "ve-form-control bqa__bonus-input", attrs: {type: "text", inputmode: "text", "aria-label": `${name} bonus`, placeholder: "+0", value: row.text}});
					input.value = row.text;
					input.addEventListener("input", () => { row.text = input.value; });
					row.input = input;
					ele.append(input);
				}
				ele.append(this._getIconButton({
					icon: "glyphicon-remove",
					label: `Remove ${name}`,
					clazz: "ve-btn ve-btn-default ve-btn-xs bqa__bonus-remove",
					onClick: () => {
						rows.splice(rows.indexOf(row), 1);
						render();
						add.focus?.();
						onDirty?.();
					},
				}));
				return ele;
			}));
			if (!rows.length) list.append(_getElement("span", {clazz: "bqa__picker-empty", text: `No ${noun}s yet.`}));

			const used = new Set(rows.map(it => it.key));
			add.replaceChildren(
				_getElement("option", {text: `Add ${noun}…`, attrs: {value: ""}}),
				...options.filter(it => !used.has(it.value)).map(it => _getElement("option", {text: it.label, attrs: {value: it.value}})),
			);
			add.value = "";
			add.disabled = used.size >= options.length && options.every(it => used.has(it.value));
			if (focusKey != null) {
				const input = rows.find(it => it.key === focusKey)?.input;
				input?.focus?.();
				input?.select?.();
			}
		};
		add.addEventListener("change", evt => {
			evt.stopPropagation();
			const key = add.value;
			if (!key) return;
			rows.push({key, original: undefined, text: getSuggestion?.(key) || ""});
			render({focusKey: key});
			onDirty?.();
		});
		render();
		wrp.append(list, add);
		grid.append(wrp);

		return {
			ele: wrp,
			dataset: {label},
			getValue: () => Object.fromEntries(rows.map(row => {
				if (row.text == null) return [row.key, row.original];
				const text = row.text.trim();
				if (row.original != null && text === `${row.original}`) return [row.key, row.original];
				if (!text) throw new Error(`${label}: ${getName(row.key)} needs a bonus, such as +5.`);
				return [row.key, /^\d/.test(text) ? `+${text}` : text];
			})),
		};
	}

	/**
	 * Damage / condition defenses as toggle chips for every known option. Qualified entries (e.g. "from
	 * nonmagical attacks") and unknown values show as removable pills; unchanged items keep their place
	 * and shape so an untouched list round-trips exactly.
	 */
	static _getChoiceChipsEditor ({grid, label, prop, value, options, presets = [], onDirty = null}) {
		const original = value || [];
		const removed = new Set();
		const added = new Set();
		const custom = [];
		const isOption = it => typeof it === "string" && options.some(opt => opt.value === it);

		const wrp = _getElement("div", {clazz: "bqa__field bqa__field--picker bqa__field--wide", attrs: {role: "group", "aria-label": label}});
		wrp.append(_getElement("span", {clazz: "bqa__field-label", text: label}));
		const chips = _getElement("div", {clazz: "bqa__chips"});
		const pills = _getElement("div", {clazz: "bqa__pills"});

		const getOriginalIx = optValue => original.findIndex(it => it === optValue);
		const isSelected = optValue => {
			const ix = getOriginalIx(optValue);
			return (ix >= 0 && !removed.has(ix)) || added.has(optValue);
		};
		const toggle = optValue => {
			const ix = getOriginalIx(optValue);
			if (isSelected(optValue)) {
				if (ix >= 0) removed.add(ix);
				added.delete(optValue);
			} else if (ix >= 0) removed.delete(ix);
			else added.add(optValue);
		};

		const renderChips = () => {
			chips.replaceChildren(...options.map(opt => {
				const btn = _getButton({
					text: opt.label,
					clazz: "bqa__chip",
					onClick: () => {
						toggle(opt.value);
						btn.setAttribute("aria-pressed", isSelected(opt.value) ? "true" : "false");
						onDirty?.();
					},
				});
				btn.setAttribute("aria-pressed", isSelected(opt.value) ? "true" : "false");
				btn.dataset.bqaChip = opt.value;
				return btn;
			}));
		};
		const renderPills = () => {
			const items = [
				...original.map((it, ix) => ({it, remove: () => removed.add(ix), isShown: !isOption(it) && !removed.has(ix)})),
				...custom.map(it => ({it, remove: () => custom.splice(custom.indexOf(it), 1), isShown: true})),
			].filter(meta => meta.isShown);
			pills.replaceChildren(...items.map(meta => {
				const text = this._getDefenseItemText(meta.it, prop);
				const pill = _getElement("span", {clazz: "bqa__pill"});
				pill.append(
					_getElement("span", {clazz: "bqa__pill-text", text}),
					this._getIconButton({
						icon: "glyphicon-remove",
						label: `Remove ${text}`,
						clazz: "bqa__pill-remove",
						onClick: () => {
							meta.remove();
							renderPills();
							onDirty?.();
						},
					}),
				);
				return pill;
			}));
			pills.hidden = !items.length;
		};

		const more = _getElement("details", {clazz: "bqa__picker-more"});
		more.append(_getElement("summary", {text: "Add a qualified or custom entry"}));
		const moreBody = _getElement("div", {clazz: "bqa__picker-more-body"});
		presets.forEach(preset => {
			moreBody.append(_getButton({
				text: preset.label,
				clazz: "ve-btn ve-btn-default ve-btn-xs",
				onClick: () => {
					custom.push(_copy(preset.value));
					renderPills();
					onDirty?.();
				},
			}));
		});
		const customRow = _getElement("div", {clazz: "bqa__picker-custom"});
		const customInput = _getElement("input", {clazz: "ve-form-control", attrs: {type: "text", "data-bqa-draft-neutral": "true", "aria-label": `Custom ${label.toLowerCase()} entry`, placeholder: prop === "conditionImmune" ? "e.g. charmed while raging" : "e.g. fire (while in lava form)"}});
		const customError = _getElement("span", {clazz: "bqa__picker-error", attrs: {role: "alert"}});
		const addCustom = () => {
			const text = customInput.value.trim();
			customError.textContent = "";
			if (!text) return;
			let item = text;
			if (text.startsWith("{")) {
				try {
					item = JSON.parse(text);
				} catch (e) {
					customError.textContent = `Not valid JSON: ${e.message}`;
					return;
				}
			}
			const known = typeof item === "string" ? options.find(opt => opt.value === item.toLowerCase() || opt.label.toLowerCase() === item.toLowerCase()) : null;
			if (known) {
				if (!isSelected(known.value)) toggle(known.value);
				renderChips();
			} else {
				custom.push(item);
				renderPills();
			}
			customInput.value = "";
			onDirty?.();
		};
		customInput.addEventListener("keydown", evt => {
			if (evt.key !== "Enter") return;
			evt.preventDefault();
			addCustom();
		});
		customRow.append(customInput, _getButton({text: "Add", clazz: "ve-btn ve-btn-default ve-btn-xs", onClick: addCustom}));
		moreBody.append(customRow, customError, _getElement("span", {clazz: "bqa__picker-hint", text: "Plain text adds a note-style entry; text starting with { is read as 5etools JSON."}));
		more.append(moreBody);

		renderChips();
		renderPills();
		wrp.append(chips, pills, more);
		grid.append(wrp);

		return {
			ele: wrp,
			dataset: {label},
			getValue: () => [
				...original.filter((_, ix) => !removed.has(ix)),
				...options.filter(opt => added.has(opt.value)).map(opt => opt.value),
				...custom,
			],
		};
	}

	static _getDefenseItemText (item, prop) {
		if (typeof item === "string") return item.toTitleCase();
		if (!item || typeof item !== "object") return `${item}`;
		if (item.special) return globalThis.Renderer?.stripTags ? Renderer.stripTags(item.special) : item.special;
		const inner = (item[prop] || []).map(it => this._getDefenseItemText(it, prop).toLowerCase()).join(", ");
		const text = [item.preNote, inner, item.note].filter(Boolean).join(" ");
		return (globalThis.Renderer?.stripTags ? Renderer.stripTags(text) : text).uppercaseFirst();
	}

	static _getPreservedValueText (value) {
		if (Array.isArray(value) && value.every(it => it?.oneOf)) {
			return value.map(it => `One of: ${Object.entries(it.oneOf).map(([k, v]) => `${k.toTitleCase()} ${v}`).join(", ")}`).join("; ");
		}
		const text = JSON.stringify(value);
		return text.length > 80 ? `${text.slice(0, 77)}…` : text;
	}

	static _getLabeledInput ({grid, label, value = "", type = "text", placeholder = ""}) {
		const wrp = _getElement("label", {clazz: "bqa__field"});
		wrp.append(_getElement("span", {clazz: "bqa__field-label", text: label}));
		const input = _getElement("input", {
			clazz: "ve-form-control",
			attrs: {type, value, placeholder},
		});
		input.dataset.label = label;
		wrp.append(input);
		grid.append(wrp);
		return input;
	}

	static _getLabeledSelect ({grid, label, values, value = null}) {
		const wrp = _getElement("label", {clazz: "bqa__field"});
		wrp.append(_getElement("span", {clazz: "bqa__field-label", text: label}));
		const select = _getElement("select", {clazz: "ve-form-control"});
		values.forEach(meta => {
			const option = _getElement("option", {text: meta.label, attrs: {value: meta.value}});
			if (meta.value === value) option.selected = true;
			select.append(option);
		});
		wrp.append(select);
		grid.append(wrp);
		return select;
	}

	static _getLabeledTextarea ({grid, label, value = ""}) {
		const wrp = _getElement("label", {clazz: "bqa__field bqa__field--wide"});
		wrp.append(_getElement("span", {clazz: "bqa__field-label", text: label}));
		const textarea = _getElement("textarea", {clazz: "ve-form-control bqa__entry-editor"});
		textarea.value = value;
		wrp.append(textarea);
		grid.append(wrp);
		return textarea;
	}

	static async _pSaveToHomebrew ({monster, pFnOnSave = null}) {
		try {
			const source = await this._pGetHomebrewSource();
			if (!source) return;
			const name = await InputUiUtil.pGetUserString({
				title: "Save Creature to Homebrew",
				default: `${monster._displayName || monster.name} (Quick Edit)`,
				htmlDescription: `Choose a name for the saved copy in <b>${source.full}</b>. The original creature will not be changed.`,
			});
			if (!name?.trim()) return;

			const brew = await BrewUtil2.pGetOrCreateEditableBrewDoc();
			const existing = (brew.body?.monster || []).find(it => it.name === name.trim() && it.source === source.json);
			let uniqueId = globalThis.CryptUtil.uid();
			let isOverwrite = false;
			if (existing) {
				const choice = await InputUiUtil.pGetUserEnum({
					title: "Creature Already Exists",
					values: ["Overwrite existing", "Save as copy", "Cancel"],
					isResolveItem: true,
				});
				if (!choice || choice === "Cancel") return;
				if (choice === "Overwrite existing") {
					uniqueId = existing.uniqueId;
					isOverwrite = true;
				}
			}

			const clean = this._getCleanMonster({
				monster,
				name: existing && uniqueId !== existing.uniqueId ? this._getCopyName({name: name.trim(), monsters: brew.body?.monster || [], source: source.json}) : name.trim(),
				source: source.json,
				uniqueId,
			});
			let hotLegendaryGroup = null;
			if (clean.legendaryGroup?.lairActions?.length || clean.legendaryGroup?.regionalEffects?.length) {
				const legendaryGroups = brew.body?.legendaryGroup || [];
				const baseGroupName = `${clean.name} Lair`;
				const isExistingGroupShared = isOverwrite && existing?.legendaryGroup && (brew.body?.monster || []).some(it => it.uniqueId !== existing.uniqueId
					&& it.legendaryGroup?.name === existing.legendaryGroup.name
					&& it.legendaryGroup?.source === existing.legendaryGroup.source);
				const previousGroup = isOverwrite && !isExistingGroupShared && existing?.legendaryGroup
					? legendaryGroups.find(it => it.name === existing.legendaryGroup.name && it.source === existing.legendaryGroup.source)
					: null;
				const groupName = previousGroup?.name || (legendaryGroups.some(it => it.name === baseGroupName && it.source === source.json)
					? this._getCopyName({name: baseGroupName, monsters: legendaryGroups, source: source.json})
					: baseGroupName);
				const legendaryGroup = DataUtil.cleanJson({
					..._copy(clean.legendaryGroup),
					name: groupName,
					source: source.json,
					uniqueId: previousGroup?.uniqueId || globalThis.CryptUtil.uid(),
				}, {isDeleteUniqueId: false});
				await BrewUtil2.pPersistEditableBrewEntity("legendaryGroup", legendaryGroup);
				hotLegendaryGroup = _copy(legendaryGroup);
				clean.legendaryGroup = {name: groupName, source: source.json};
			}
			await BrewUtil2.pPersistEditableBrewEntity("monster", DataUtil.cleanJson(clean, {isDeleteUniqueId: false}));
			if (pFnOnSave) {
				await pFnOnSave({
					..._copy(clean),
					...(hotLegendaryGroup ? {legendaryGroup: hotLegendaryGroup} : {}),
				});
			}
			JqueryUtil.doToast({
				type: "success",
				content: pFnOnSave
					? `${clean.name} saved to ${source.full} and added to the Bestiary.`
					: `${clean.name} saved to ${source.full}. Refresh loaded creature lists to see the saved copy.`,
			});
			return {monster: clean, source};
		} catch (e) {
			JqueryUtil.doToast({type: "danger", content: `Could not save the creature: ${e.message}`});
			setTimeout(() => { throw e; });
		}
	}

	static async _pGetHomebrewSource () {
		const brew = await BrewUtil2.pGetOrCreateEditableBrewDoc();
		const sources = brew.body?._meta?.sources || [];
		const valueCreate = Symbol("create");
		const values = [...sources, valueCreate];
		const selected = await InputUiUtil.pGetUserEnum({
			title: "Choose Homebrew Source",
			values,
			fnDisplay: value => value === valueCreate ? "Create a new source…" : `${value.full} (${value.json})`,
			isResolveItem: true,
		});
		if (!selected) return null;
		if (selected !== valueCreate) return selected;
		return this._pCreateHomebrewSource();
	}

	static _pCreateHomebrewSource () {
		return new Promise(resolve => {
			let isResolved = false;
			const resolveOnce = value => {
				if (isResolved) return;
				isResolved = true;
				resolve(value);
			};
			const {eleModalInner, doClose} = UiUtil.getShowModal({
				title: "Create Homebrew Source",
				isUncappedWidth: true,
				isHeaderBorder: true,
				cbClose: () => resolveOnce(null),
			});
			const finish = value => {
				resolveOnce(value);
				doClose();
			};
			SourceUiUtil.render({
				mode: "add",
				isRequired: true,
				eleParent: eleModalInner,
				cbConfirm: async source => {
					await BrewUtil2.pAddSource(source);
					finish(source);
				},
				cbConfirmExisting: finish,
				cbCancel: () => finish(null),
			});
		});
	}

	static _getCleanMonster ({monster, name, source, uniqueId}) {
		const clean = _copy(monster);
		Object.keys(clean).forEach(key => {
			if (key.startsWith("_")) delete clean[key];
		});
		delete clean.uniqueId;
		delete clean.srd;
		delete clean.srd52;
		delete clean.basicRules;
		delete clean.basicRules2024;
		delete clean.reprintedAs;
		clean.name = name;
		clean.source = source;
		clean.uniqueId = uniqueId;
		return clean;
	}

	static _getCopyName ({name, monsters, source}) {
		const names = new Set(monsters.filter(it => it.source === source).map(it => it.name));
		for (let ix = 1; ix < 1000; ++ix) {
			const suffix = ix === 1 ? "Copy" : `Copy ${ix}`;
			const candidate = `${name} (${suffix})`;
			if (!names.has(candidate)) return candidate;
		}
		return `${name} (${globalThis.CryptUtil.uid().slice(0, 6)})`;
	}
}
