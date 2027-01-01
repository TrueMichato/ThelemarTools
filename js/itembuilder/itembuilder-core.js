import {CharacterSheetMaterials} from "../charactersheet/charactersheet-materials.js";
import {getItemReference as _ref, packItemUid} from "./itembuilder-identity.js";
import {formatDamageDie as _formatDamageDie, getLegacyShieldProtectionBonus, getShieldAcParts, increaseDamageDie, parseDamageDie as _parseDamageDie, projectUpgradeStats} from "./itembuilder-composition-rules.js";
import {
	getAggregatedUpgradeEffects,
	getEligibleUpgrades,
	getGemstoneDescriptor,
	isSocketable,
} from "./itembuilder-upgrade-rules.js";

const _VERSION = 1;
const _GENERATED_ENTRY_PREFIX = "Item Builder:";
const _SHIELD_PROTECTION_ENTRY = `${_GENERATED_ENTRY_PREFIX} Shield Protection`;
const _DIE_ORDER = [4, 6, 8, 10, 12];
const _ITEM_COLLECTION_PROPS = [
	"entries",
	"additionalEntries",
	"properties",
	"property",
	"attachedSpells",
	"effects",
	"itemPowers",
	"appliedUpgrades",
	"socketedGemstones",
];
const _COMPOSITION_COLLECTION_PROPS = [
	"entries",
	"upgradeType",
	"prerequisite",
	"properties",
	"property",
	"attachedSpells",
	"effects",
	"itemPowers",
	"appliesTo",
];

const _copy = value => value == null ? value : JSON.parse(JSON.stringify(value));

// Enhanced JSON contains entire variant trees, including long, repeated rules text.
// Snapshot the mutable containers without round-tripping those strings through JSON.
function _copyCatalogValue (value) {
	if (typeof value === "number") return Number.isFinite(value) ? value || 0 : null;
	if (value == null || typeof value !== "object") return value;
	if (value.toJSON || Object.hasOwn(value, "__proto__")) return _copy(value);
	if (Array.isArray(value)) {
		const out = [];
		for (const it of value) out.push(_copyCatalogValue(it) ?? null);
		return out;
	}

	const out = {};
	for (const key of Object.keys(value)) {
		// The renderer adds undefined _base* fields that JSON would omit.
		if (value[key] !== undefined) out[key] = _copyCatalogValue(value[key]);
	}
	return out;
}

const _key = value => String(value || "").trim().toLowerCase();
const _resonanceRefs = material => CharacterSheetMaterials.getResonanceRefs({material});
const _materialRef = ent => {
	const out = _ref(ent);
	if (!out) return null;
	if (ent.role) out.role = ent.role;
	const resonances = _resonanceRefs(ent).map(_ref);
	if (resonances.length) out.resonance = Array.isArray(ent.resonance) ? resonances : resonances[0];
	if (Number.isSafeInteger(Number(ent.quantity)) && Number(ent.quantity) > 0) out.quantity = Number(ent.quantity);
	return out;
};
const _isEqual = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function _isObject (value) {
	return value != null && typeof value === "object" && !Array.isArray(value);
}

function _normalizeCollectionProps (entity, props) {
	if (!_isObject(entity)) return entity;
	for (const prop of props) {
		if (!Object.hasOwn(entity, prop)) continue;
		entity[prop] = Array.isArray(entity[prop]) ? entity[prop] : [];
	}
	return entity;
}

function _normalizeCompositionEntity (entity) {
	if (!_isObject(entity)) return null;
	return _normalizeCollectionProps(entity, _COMPOSITION_COLLECTION_PROPS);
}

function _normalizeCompositionCollection (value) {
	if (!Array.isArray(value)) return [];
	return value
		.map(it => _normalizeCompositionEntity(it))
		.filter(Boolean);
}

function _normalizeItem (item) {
	item = _isObject(item) ? item : {};
	_normalizeCollectionProps(item, _ITEM_COLLECTION_PROPS);
	if (Object.hasOwn(item, "focus") && item.focus !== true) item.focus = Array.isArray(item.focus) ? item.focus : [];
	item.appliedUpgrades = _normalizeCompositionCollection(item.appliedUpgrades);
	item.socketedGemstones = _normalizeCompositionCollection(item.socketedGemstones);
	return item;
}

function _normalizeMaterialized (materialized) {
	if (!_isObject(materialized)) return null;
	materialized.item = _normalizeItem(materialized.item);
	materialized.material = _normalizeCompositionEntity(materialized.material);
	materialized.upgrades = _normalizeCompositionCollection(materialized.upgrades);
	materialized.gemstone = _normalizeCompositionEntity(materialized.gemstone);
	materialized.isLegacyProjected = materialized.isLegacyProjected ?? (materialized.item.entries || [])
		.some(entry => (entry?.name || "").startsWith(_GENERATED_ENTRY_PREFIX));
	return materialized;
}

function _findByRef (pool, ref) {
	if (!ref?.name) return null;
	const name = _key(ref.name);
	const source = _key(ref.source);
	if (source) return (pool || []).find(it => _key(it.name) === name && _key(it.source) === source) || null;
	return (pool || []).find(it => _key(it.name) === name) || null;
}

function _mergeUnique (base, additions, getKey = it => JSON.stringify(it)) {
	const out = _copy(base || []);
	const seen = new Set(out.map(getKey));
	for (const addition of additions || []) {
		const key = getKey(addition);
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(_copy(addition));
	}

	return out;
}

function _removeMatching (base, removals, getKey = it => JSON.stringify(it)) {
	const removalKeys = new Set((removals || []).map(getKey));
	return _copy(base || []).filter(it => !removalKeys.has(getKey(it)));
}

function _increaseDamageDie (damageDie, steps = 1) {
	return increaseDamageDie(damageDie, steps, CharacterSheetMaterials.stepDamageDie);
}

function _getGeneratedEntries ({material, upgrades, gemstone, upgradeCatalog}) {
	const out = [];
	if (material) {
		out.push({
			type: "entries",
			name: `${_GENERATED_ENTRY_PREFIX} Material - ${material.name}`,
			entries: _copy(material.entries || [`This item is made from ${material.name}.`]),
		});
	}
	for (const upgrade of upgrades || []) {
		out.push({
			type: "entries",
			name: `${_GENERATED_ENTRY_PREFIX} Upgrade - ${upgrade.name}`,
			entries: _copy(upgrade.entries || []),
		});
	}
	if (gemstone) {
		const descriptor = getGemstoneDescriptor(gemstone, {catalog: upgradeCatalog});
		out.push({
			type: "entries",
			name: `${_GENERATED_ENTRY_PREFIX} Gem - ${gemstone.name}`,
			entries: _copy(gemstone.entries?.length ? gemstone.entries : [descriptor?.summary || "This item is empowered by a gemstone."]),
		});
	}
	return out;
}

export class ItemBuilderCore {
	static VERSION = _VERSION;

	static dedupeCatalog (entities) {
		return _mergeUnique([], entities || [], it => `${_key(it?.name)}|${_key(it?.source)}`);
	}

	static _getMatchesByLegacyName (pool, name) {
		return (pool || []).filter(it => _key(it?.name) === _key(name));
	}

	static migrateLegacyComposition (item, catalogs = {}) {
		const out = item?._isEnhanced ? _copyCatalogValue(item) : _copy(item || {});
		const warnings = [];
		const entries = out.entries || [];
		const candidates = {material: [], upgrades: [], gemstones: []};

		for (const entry of entries) {
			const name = String(entry?.name || "");
			let match = /^Item Builder:\s*Material\s*-\s*(.+)$/i.exec(name);
			if (match) {
				candidates.material.push(match[1].trim());
				continue;
			}
			match = /^Item Builder:\s*Upgrade\s*-\s*(.+)$/i.exec(name);
			if (match) {
				candidates.upgrades.push(match[1].trim());
				continue;
			}
			match = /^Item Builder:\s*Gem\s*-\s*(.+)$/i.exec(name);
			if (match) candidates.gemstones.push(match[1].trim());
		}

		const resolveLegacy = ({name, pool, kind}) => {
			const matches = this._getMatchesByLegacyName(pool, name);
			if (matches.length === 1) return _ref(matches[0]);
			warnings.push({
				kind,
				name,
				reason: matches.length ? "ambiguous" : "missing",
				message: matches.length
					? `${kind} "${name}" matches more than one catalog entity; the original prose was preserved.`
					: `${kind} "${name}" is not available in the loaded catalogs; the original prose was preserved.`,
			});
			return null;
		};

		if (!out.material && candidates.material.length === 1) {
			const material = resolveLegacy({name: candidates.material[0], pool: catalogs.materials, kind: "Material"});
			if (material) out.material = material;
		}
		if (!out.appliedUpgrades?.length) {
			out.appliedUpgrades = candidates.upgrades
				.map(name => resolveLegacy({name, pool: catalogs.upgrades, kind: "Upgrade"}))
				.filter(Boolean);
			if (!out.appliedUpgrades.length) delete out.appliedUpgrades;
		}
		if (!out.socketedGemstones?.length) {
			out.socketedGemstones = candidates.gemstones
				.map(name => resolveLegacy({name, pool: catalogs.upgrades, kind: "Gemstone"}))
				.filter(Boolean);
			if (!out.socketedGemstones.length) delete out.socketedGemstones;
		}

		return {
			item: out,
			warnings,
			isLegacy: !!(candidates.material.length || candidates.upgrades.length || candidates.gemstones.length),
		};
	}

	static resolveComposition (item, catalogs = {}) {
		const material = _findByRef(catalogs.materials, item?.material);
		const upgrades = (item?.appliedUpgrades || []).map(ref => ({ref: _ref(ref), entity: _findByRef(catalogs.upgrades, ref)}));
		const gemstones = (item?.socketedGemstones || []).map(ref => ({ref: _ref(ref), entity: _findByRef(catalogs.upgrades, ref)}));
		const resonances = _resonanceRefs(item?.material).map(ref => ({ref: _ref(ref), entity: _findByRef(catalogs.resonances, ref)}));
		const missing = [
			...(!item?.material?.name || material ? [] : [{kind: "material", ref: _materialRef(item.material)}]),
			...upgrades.filter(it => !it.entity).map(it => ({kind: "upgrade", ref: it.ref})),
			...gemstones.filter(it => !it.entity).map(it => ({kind: "gemstone", ref: it.ref})),
			...resonances.filter(it => !it.entity).map(it => ({kind: "resonance", ref: it.ref})),
		];

		const resolved = {
			material,
			upgrades: upgrades.map(it => it.entity).filter(Boolean),
			gemstones: gemstones.map(it => it.entity).filter(Boolean),
			resonance: resonances[0]?.entity ?? null,
			resonances: resonances.map(it => it.entity).filter(Boolean),
		};
		const search = [
			material?.name || item?.material?.name,
			...upgrades.map(it => it.entity?.name || it.ref?.name),
			...gemstones.map(it => it.entity?.name || it.ref?.name),
			...resonances.map(it => it.entity?.name || it.ref.name),
			...resolved.upgrades.flatMap(it => it.entries || []),
			...resolved.gemstones.flatMap(it => it.entries || []),
			...(material?.entries || []),
		].filter(Boolean);

		return {resolved, missing, search};
	}

	static getCompositionDisplayEntries (item, composition) {
		const out = [];
		const push = (label, ref, ent) => {
			if (!ref?.name) return;
			const source = ref.source ? ` (${ref.source})` : "";
			out.push({
				type: "entries",
				name: `${label}: ${ent?.name || ref.name}${source}`,
				entries: _copy(ent?.entries?.length ? ent.entries : [`The referenced ${label.toLowerCase()} has no descriptive rules text.`]),
			});
		};
		push("Material", item?.material, composition.resolved.material);
		for (const ref of item?.appliedUpgrades || []) push("Upgrade", ref, _findByRef(composition.resolved.upgrades, ref));
		for (const ref of item?.socketedGemstones || []) push("Gemstone", ref, _findByRef(composition.resolved.gemstones, ref));
		for (const ref of _resonanceRefs(item?.material)) push("Resonance", ref, _findByRef(composition.resolved.resonances, ref));
		for (const missing of composition.missing) out.push(`{@note Unresolved ${missing.kind}: ${missing.ref.name}${missing.ref.source ? ` (${missing.ref.source})` : ""}. Install the referenced source to restore its mechanics.}`);
		return out;
	}

	static projectItem (item, catalogs = {}) {
		const legacy = this.migrateLegacyComposition(item?._compositionRaw || item, catalogs);
		const canonical = legacy.item;
		if (
			!legacy.isLegacy
			&& !canonical.material?.name
			&& !canonical.appliedUpgrades?.length
			&& !canonical.socketedGemstones?.length
		) {
			// Migration already made a detached copy. Only copy the original again
			// when it had a projection wrapper or collections migration can remove.
			if (!item || item._compositionRaw || item.appliedUpgrades !== undefined || item.socketedGemstones !== undefined) return _copy(item);
			return canonical;
		}
		const draft = this.fromItem(canonical);
		const canonicalLean = this.serialize(draft, catalogs);
		const projected = this.projectForPreview(draft, catalogs);
		projected.entries = (projected.entries || []).filter(entry => !(entry?.name || "").startsWith(_GENERATED_ENTRY_PREFIX));
		if (legacy.warnings.length) {
			const unresolvedNames = new Set(
				legacy.warnings.map(({kind, name}) => _key(`${_GENERATED_ENTRY_PREFIX} ${kind === "Gemstone" ? "Gem" : kind} - ${name}`)),
			);
			projected.entries.push(
				...(canonical.entries || [])
					.filter(entry => unresolvedNames.has(_key(entry?.name))),
			);
		}
		if (!projected.entries?.length) delete projected.entries;
		const composition = this.resolveComposition(canonicalLean, catalogs);
		composition.warnings = legacy.warnings;
		composition.displayEntries = this.getCompositionDisplayEntries(canonicalLean, composition);
		projected._compositionRaw = _copy(canonicalLean);
		projected._composition = composition;
		projected._compositionSearch = composition.search;
		if (CharacterSheetMaterials.isShield(canonicalLean)) {
			const {ac, materialBonus} = getShieldAcParts(canonicalLean, projected);
			if (materialBonus) projected._compositionShieldAc = ac + materialBonus;
		}
		return projected;
	}

	static collectDependencies (items, catalogs = {}) {
		const materialRefs = [];
		const upgradeRefs = [];
		const resonanceRefs = [];
		for (const item of items || []) {
			if (item?.material) materialRefs.push(item.material);
			upgradeRefs.push(...(item?.appliedUpgrades || []), ...(item?.socketedGemstones || []));
			resonanceRefs.push(..._resonanceRefs(item?.material));
		}
		const collect = (refs, pool, kind) => {
			const entities = [];
			const missing = [];
			for (const ref of refs) {
				const entity = _findByRef(pool, ref);
				if (!entity) {
					missing.push({kind, ref: _ref(ref)});
					continue;
				}
				entities.push(entity);
			}
			return {
				entities: this.dedupeCatalog(entities).map(entity => {
					const out = _copy(entity);
					delete out.uniqueId;
					for (const key of Object.keys(out)) if (key.startsWith("_")) delete out[key];
					return out;
				}),
				missing,
			};
		};
		const materials = collect(materialRefs, catalogs.materials, "itemMaterial");
		const upgrades = collect(upgradeRefs, catalogs.upgrades, "itemUpgrade");
		const resonances = collect(resonanceRefs, catalogs.resonances, "draconicResonance");
		return {
			itemMaterial: materials.entities,
			itemUpgrade: upgrades.entities,
			draconicResonance: resonances.entities,
			missing: [...materials.missing, ...upgrades.missing, ...resonances.missing],
		};
	}

	static getPortableBrew ({items, catalogs = {}, meta = {}}) {
		const canonicalItems = (items || []).map(item => {
			const out = _copy(item?._compositionRaw || item);
			delete out.uniqueId;
			for (const key of Object.keys(out)) if (key.startsWith("_composition")) delete out[key];
			return out;
		});
		const dependencies = this.collectDependencies(canonicalItems, catalogs);
		const usedSources = new Set([
			...canonicalItems,
			...dependencies.itemMaterial,
			...dependencies.itemUpgrade,
			...dependencies.draconicResonance,
		].map(it => it?.source).filter(Boolean));
		const sources = (catalogs.sources || meta.sources || []).filter(it => usedSources.has(it.json));
		const out = {
			_meta: {..._copy(meta), ...(sources.length ? {sources: _copy(sources)} : {})},
			item: canonicalItems,
		};
		for (const prop of ["itemMaterial", "itemUpgrade", "draconicResonance"]) {
			if (dependencies[prop].length) out[prop] = dependencies[prop];
		}
		if (!Object.keys(out._meta).length) delete out._meta;
		return {brew: out, missing: dependencies.missing};
	}

	static createDraft ({source = "", item = null} = {}) {
		return this.normalizeDraft({
			version: _VERSION,
			item: item || {
				name: "New Item",
				source,
				type: "W",
				rarity: "none",
				entries: [],
			},
		});
	}

	static normalizeDraft (saved, {source = ""} = {}) {
		if (saved?.name && saved?.source && !saved.item) saved = {version: _VERSION, item: saved};
		const draft = {
			version: _VERSION,
			item: _normalizeItem(_copy(saved?.item || {})),
			preset: _copy(saved?.preset || null),
			material: _normalizeCompositionEntity(_copy(Object.hasOwn(saved || {}, "material") ? saved.material : (saved?.item?.material || null))),
			upgrades: _normalizeCompositionCollection(_copy(Object.hasOwn(saved || {}, "upgrades") ? saved.upgrades : (saved?.item?.appliedUpgrades || []))),
			gemstone: _normalizeCompositionEntity(_copy(Object.hasOwn(saved || {}, "gemstone") ? saved.gemstone : (saved?.item?.socketedGemstones?.[0] || null))),
			materialized: _normalizeMaterialized(_copy(saved?.materialized || null)),
		};
		if (draft.item.name == null) draft.item.name = "New Item";
		if (draft.item.source == null) draft.item.source = source;
		if (draft.item.type == null) draft.item.type = "W";
		if (draft.item.rarity == null) draft.item.rarity = "none";
		return draft;
	}

	static fromItem (item) {
		return this.normalizeDraft({
			item,
			preset: item?.baseItem ? this.unpackUid(item.baseItem) : null,
			material: item?.material,
			upgrades: item?.appliedUpgrades,
			gemstone: item?.socketedGemstones?.[0],
			materialized: {
				item,
				material: item?.material,
				upgrades: item?.appliedUpgrades,
				gemstone: item?.socketedGemstones?.[0],
				isLegacyProjected: (item?.entries || []).some(entry => (entry?.name || "").startsWith(_GENERATED_ENTRY_PREFIX)),
			},
		});
	}

	static unpackUid (uid) {
		if (!uid) return null;
		const [name, source = ""] = String(uid).split("|");
		return name ? {name, source} : null;
	}

	static packUid (ent) {
		return packItemUid(ent);
	}

	static applyPreset (draft, preset, {source = null} = {}) {
		const current = this.normalizeDraft(draft);
		const item = _copy(preset || {});
		delete item.uniqueId;
		delete item.srd;
		delete item.srd52;
		delete item.basicRules;
		delete item.basicRules2024;
		delete item.reprintedAs;
		item.name = `${preset.name} (Custom)`;
		item.source = source ?? current.item.source;
		item.baseItem = this.packUid(preset);
		return this.normalizeDraft({item, preset: _ref(preset)});
	}

	static getEligibleMaterials ({draft, materials = []}) {
		return materials.filter(material => CharacterSheetMaterials.isEligible(draft?.item, material));
	}

	static getEligibleUpgrades ({draft, upgrades = []}) {
		return getEligibleUpgrades({item: {...draft?.item, appliedUpgrades: draft?.upgrades || []}, upgrades});
	}

	static getEligibleGemstones ({draft, upgrades = []}) {
		if (!isSocketable(draft?.item)) return [];
		return upgrades.filter(it => String(it?.upgradeType?.[0] || "").startsWith("GS:"));
	}

	static validate (draft, catalogs = {}) {
		const normalized = this.normalizeDraft(draft);
		const errors = [];
		const warnings = [];
		const {item} = normalized;
		const legacyResolution = this._getLegacyCompositionResolution(normalized, catalogs);

		if (!String(item.name || "").trim()) errors.push({field: "name", message: "Enter an item name."});
		if (!String(item.source || "").trim()) errors.push({field: "source", message: "Choose a homebrew source."});
		if (!String(item.type || "").trim()) errors.push({field: "type", message: "Choose an item type."});
		for (const prop of ["weight", "value", "ac", "charges"]) {
			if (item[prop] != null && (!Number.isFinite(Number(item[prop])) || Number(item[prop]) < 0)) {
				errors.push({field: prop, message: `${prop.toTitleCase ? prop.toTitleCase() : prop} must be zero or greater.`});
			}
		}
		for (const missing of legacyResolution.missing) {
			errors.push({
				field: missing.field,
				message: `Cannot safely save this legacy projected item because ${missing.label} "${missing.ref.name}" is unavailable. Restore the referenced catalog entry before saving.`,
			});
		}
		for (const ambiguity of legacyResolution.ambiguities) {
			errors.push({
				field: ambiguity.field,
				message: `Cannot safely save this legacy projected item because its baked ${ambiguity.label} cannot be uniquely reversed (${ambiguity.reason}). Rebuild the item from its authored base values before saving.`,
			});
		}

		if (normalized.preset && !_findByRef(catalogs.items, normalized.preset) && !normalized.materialized?.isLegacyProjected) warnings.push({field: "preset", message: `Preset "${normalized.preset.name}" is unavailable; authored fields are preserved.`});
		if (normalized.material && !_findByRef(catalogs.materials, normalized.material) && !normalized.materialized?.isLegacyProjected) warnings.push({field: "material", message: `Material "${normalized.material.name}" is unavailable; its reference is preserved.`});
		for (const upgrade of normalized.upgrades) {
			if (!_findByRef(catalogs.upgrades, upgrade) && !normalized.materialized?.isLegacyProjected) warnings.push({field: "upgrades", message: `Upgrade "${upgrade.name}" is unavailable; its reference is preserved.`});
		}
		if (normalized.gemstone && !_findByRef(catalogs.upgrades, normalized.gemstone) && !normalized.materialized?.isLegacyProjected) warnings.push({field: "gemstone", message: `Gem empowerment "${normalized.gemstone.name}" is unavailable; its reference is preserved.`});
		if (normalized.gemstone && !isSocketable(item)) errors.push({field: "gemstone", message: "Only weapons, armor, and shields can hold an empowered gemstone."});

		return {isValid: !errors.length, errors, warnings};
	}

	static serialize (draft, catalogs = {}) {
		const normalized = this.normalizeDraft(draft);
		const legacyResolution = this._getLegacyCompositionResolution(normalized, catalogs);
		if (
			normalized.materialized?.isLegacyProjected
			&& (legacyResolution.missing.length || legacyResolution.ambiguities.length)
		) {
			return this._serializeUnresolvedLegacyItem(normalized);
		}

		const preset = legacyResolution.preset || _findByRef(catalogs.items, normalized.preset);
		const authoredItem = normalized.materialized?.isLegacyProjected
			? this._getAuthoredItemFromMaterialized({normalized, preset, legacyResolution, catalogs})
			: normalized.item;
		let out = {..._copy(preset || {}), ..._copy(authoredItem)};

		if (preset) {
			out.baseItem = this.packUid(preset);
			if (out.type && preset.source && !String(out.type).includes("|")) out.type = `${out.type}|${preset.source}`;
		}

		if (normalized.material) {
			const resolvedMaterial = _findByRef(catalogs.materials, normalized.material);
			const material = {
				...normalized.material,
				source: normalized.material.source || resolvedMaterial?.source || "",
			};
			const resolveSource = ref => ({...ref, source: ref.source || _findByRef(catalogs.resonances, ref)?.source || ""});
			const resonances = _resonanceRefs(material).map(resolveSource);
			if (resonances.length) material.resonance = Array.isArray(material.resonance) ? resonances : resonances[0];
			out.material = _materialRef(material);
		} else delete out.material;

		out.appliedUpgrades = this.dedupeCatalog(normalized.upgrades.map(ref => {
			const resolved = _findByRef(catalogs.upgrades, ref);
			return _ref({...ref, source: ref.source || resolved?.source || ""});
		}).filter(Boolean));
		if (!out.appliedUpgrades.length) delete out.appliedUpgrades;

		if (normalized.gemstone) {
			const resolved = _findByRef(catalogs.upgrades, normalized.gemstone);
			out.socketedGemstones = this.dedupeCatalog([_ref({
				...normalized.gemstone,
				source: normalized.gemstone.source || resolved?.source || "",
			})]);
		} else delete out.socketedGemstones;

		out.entries = (out.entries || []).filter(entry => !(entry?.name || "").startsWith(_GENERATED_ENTRY_PREFIX));
		if (!out.entries.length) delete out.entries;
		return out;
	}

	static projectForPreview (draft, catalogs = {}) {
		const normalized = this.normalizeDraft(draft);
		let out = this.serialize(normalized, catalogs);
		const legacyResolution = this._getLegacyCompositionResolution(normalized, catalogs);
		if (
			normalized.materialized?.isLegacyProjected
			&& (legacyResolution.missing.length || legacyResolution.ambiguities.length)
		) return out;
		const material = _findByRef(catalogs.materials, out.material);
		const upgrades = (out.appliedUpgrades || []).map(ref => _findByRef(catalogs.upgrades, ref) || ref).filter(Boolean);
		const gemstoneRef = out.socketedGemstones?.[0];
		const gemstone = gemstoneRef ? (_findByRef(catalogs.upgrades, gemstoneRef) || gemstoneRef) : null;
		const shieldProtectionBonus = CharacterSheetMaterials.getShieldProfile(out, material)?.acBonus;
		const hadShieldAcBonus = Object.hasOwn(out, "acBonus");

		if (material) {
			out = CharacterSheetMaterials.applyToItem(out, material, {isSkipDegradation: true});
			delete out._materialEffects;
			delete out._materialEntity;
			delete out._materialDegradation;
		}

		const upgradeEffects = getAggregatedUpgradeEffects({appliedUpgrades: upgrades}, {catalog: catalogs.upgrades});
		out = projectUpgradeStats(out, upgradeEffects, CharacterSheetMaterials.stepDamageDie);
		if (upgradeEffects.tags.length || upgradeEffects.notes.length || upgradeEffects.effects.length) {
			out.effects = _mergeUnique(
				out.effects,
				[
					...upgradeEffects.tags.map(tag => ({type: "itemTag", tag})),
					...upgradeEffects.notes.map(note => ({type: "note", note})),
					...upgradeEffects.effects,
				],
			);
		}
		if (upgradeEffects.itemPowers.length) out.itemPowers = _mergeUnique(out.itemPowers, upgradeEffects.itemPowers, it => it.id || it.name);
		if (upgradeEffects.attachedSpells.length) out.attachedSpells = _mergeUnique(out.attachedSpells, upgradeEffects.attachedSpells, it => String(it).toLowerCase());
		if (Number.isFinite(Number(upgradeEffects.charges))) out.charges = Math.max(Number(out.charges) || 0, Number(upgradeEffects.charges));
		if (upgradeEffects.recharge) out.recharge = upgradeEffects.recharge;
		if (upgradeEffects.rechargeAmount) out.rechargeAmount = upgradeEffects.rechargeAmount;
		if (upgradeEffects.reqAttune) out.reqAttune = out.reqAttune || upgradeEffects.reqAttune;
		if (upgradeEffects.focus === true) out.focus = true;
		else if (upgradeEffects.focus?.length && out.focus !== true) out.focus = _mergeUnique(out.focus, upgradeEffects.focus, it => String(it).toLowerCase());
		if (upgradeEffects.ability) out.ability = {...(out.ability || {}), ..._copy(upgradeEffects.ability)};
		if (upgradeEffects.modifySpeed) out.modifySpeed = {...(out.modifySpeed || {}), ..._copy(upgradeEffects.modifySpeed)};

		if (gemstone) {
			const descriptor = getGemstoneDescriptor(gemstone, {catalog: catalogs.upgrades});
			if (descriptor?.effects?.length) out.effects = _mergeUnique(out.effects, descriptor.effects);
			if (descriptor?.powers?.length) out.itemPowers = _mergeUnique(out.itemPowers, descriptor.powers, it => it.id || it.name);
			if (descriptor?.resource?.key === "charges" && Number.isFinite(Number(descriptor.resource.max))) {
				out.charges = Math.max(Number(out.charges) || 0, Number(descriptor.resource.max));
				out.recharge = descriptor.resource.recharge || out.recharge;
				if (descriptor.resource.recovery) out.rechargeAmount = `{@dice ${descriptor.resource.recovery}}`;
			}
			if (descriptor?.requiresAttunement) out.reqAttune = out.reqAttune || true;
		}

		const authoredEntries = (out.entries || []).filter(entry => !(entry?.name || "").startsWith(_GENERATED_ENTRY_PREFIX));
		out.entries = [...authoredEntries, ..._getGeneratedEntries({material, upgrades, gemstone, upgradeCatalog: catalogs.upgrades})];
		if (shieldProtectionBonus) {
			out.entries.push({
				type: "entries",
				name: _SHIELD_PROTECTION_ENTRY,
				entries: [`+${shieldProtectionBonus} AC from Protection${hadShieldAcBonus ? "" : " (no separate base AC bonus)"}.`],
			});
		}
		if (!out.entries.length) delete out.entries;
		return out;
	}

	static _getLegacyCompositionResolution (normalized, catalogs) {
		const out = {
			preset: _findByRef(catalogs.items, normalized.preset),
			material: _findByRef(catalogs.materials, normalized.materialized?.material),
			upgrades: (normalized.materialized?.upgrades || []).map(ref => _findByRef(catalogs.upgrades, ref)),
			gemstone: _findByRef(catalogs.upgrades, normalized.materialized?.gemstone),
			missing: [],
			ambiguities: [],
		};
		if (!normalized.materialized?.isLegacyProjected) return out;

		const addMissing = (field, label, ref, resolved) => {
			if (!ref?.name || resolved) return;
			const uid = `${field}|${_key(ref.name)}|${_key(ref.source)}`;
			if (out.missing.some(it => it.uid === uid)) return;
			out.missing.push({field, label, ref, uid});
		};
		addMissing("preset", "preset", normalized.preset, out.preset);
		addMissing("material", "material", normalized.materialized.material, out.material);
		(normalized.materialized.upgrades || []).forEach((ref, ix) => addMissing("upgrades", "upgrade", ref, out.upgrades[ix]));
		addMissing("gemstone", "gem empowerment", normalized.materialized.gemstone, out.gemstone);

		addMissing("material", "material", normalized.material, _findByRef(catalogs.materials, normalized.material));
		normalized.upgrades.forEach(ref => addMissing("upgrades", "upgrade", ref, _findByRef(catalogs.upgrades, ref)));
		addMissing("gemstone", "gem empowerment", normalized.gemstone, _findByRef(catalogs.upgrades, normalized.gemstone));
		const hasCompositionRefs = normalized.materialized.material?.name
			|| normalized.materialized.upgrades.length
			|| normalized.materialized.gemstone?.name;
		if (!out.missing.length && !hasCompositionRefs) {
			out.ambiguities.push({
				field: "composition",
				label: "composition",
				reason: "the composition references are no longer available",
			});
		} else if (!out.missing.length) out.ambiguities = this._getLegacyDeprojectionAmbiguities(normalized, out);
		return out;
	}

	static _serializeUnresolvedLegacyItem (normalized) {
		const out = _copy(normalized.item);
		delete out.baseItem;
		delete out.material;
		delete out.appliedUpgrades;
		delete out.socketedGemstones;
		return out;
	}

	static _getLegacyDeprojectionAmbiguities (normalized, legacyResolution) {
		const original = normalized.materialized?.item || {};
		const material = legacyResolution.material;
		const upgrades = legacyResolution.upgrades.filter(Boolean);
		const upgradeEffects = getAggregatedUpgradeEffects({appliedUpgrades: upgrades}, {catalog: []});
		const materialEffects = material
			? CharacterSheetMaterials.getMaterialEffects(
				{...legacyResolution.preset, ...original, material: normalized.materialized.material},
				material,
			)
			: null;
		const itemKind = CharacterSheetMaterials.getItemKind({...legacyResolution.preset, ...original});
		const out = [];
		const add = (field, label, reason) => {
			if (out.some(it => it.field === field && it.reason === reason)) return;
			out.push({field, label, reason});
		};

		const materialDamageSteps = itemKind === "weapon"
			? (CharacterSheetMaterials.axisValue(material?.damage) || 0)
			: 0;
		for (const prop of ["dmg1", "dmg2"]) {
			if (!original[prop] || (!materialDamageSteps && !upgradeEffects.damageDieIncrease)) continue;
			const preimages = this._getDamageProjectionPreimages({
				observed: original[prop],
				materialDamageSteps,
				upgradeDamageSteps: upgradeEffects.damageDieIncrease,
			});
			if (preimages.length !== 1) {
				add(
					prop,
					`${prop === "dmg1" ? "primary" : "versatile"} damage die`,
					preimages.length
						? `the projected value ${original[prop]} has multiple possible bases: ${preimages.join(", ")}`
						: `the projected value ${original[prop]} has no possible base in the supported damage-die form`,
				);
			}
		}

		const materialCritical = itemKind === "weapon" ? CharacterSheetMaterials.axisValue(material?.critical) || 0 : 0;
		if (materialCritical || upgradeEffects.critThresholdReduction) {
			const observed = Number(original.critThreshold);
			if (Number.isFinite(observed)) {
				const preimages = this._getProjectionPreimages({
					observed,
					candidates: [undefined, ...Array.from({length: 19}, (_, ix) => ix + 2)],
					project: candidate => {
						const base = Number(candidate) || 20;
						const materialized = materialCritical
							? Math.max(2, Math.min(20, base - materialCritical))
							: base;
						return upgradeEffects.critThresholdReduction
							? Math.max(2, materialized - upgradeEffects.critThresholdReduction)
							: materialized;
					},
				});
				if (preimages.length > 1) {
					add(
						"critThreshold",
						"critical-hit threshold",
						`the projected value ${observed} has multiple possible bases: ${preimages.map(it => it == null ? "unset (defaults to 20)" : it).join(", ")}`,
					);
				}
			}
		}

		if (materialEffects?.armorDexCapDelta && Number(original.dexterityMax) === 0) {
			const preimages = this._getProjectionPreimages({
				observed: 0,
				candidates: Array.from({length: 31}, (_, ix) => ix),
				project: candidate => Math.max(0, candidate + materialEffects.armorDexCapDelta),
			});
			if (preimages.length > 1) {
				add(
					"dexterityMax",
					"armor Dexterity cap",
					"the projected zero cap is the result of a clamped material adjustment",
				);
			}
		}

		const materialProtection = itemKind === "armor"
			? (CharacterSheetMaterials.axisValue(material?.protection) || 0)
			: 0;
		if (materialProtection && Number(original.ac) === materialProtection) {
			add("ac", "base Armor Class", `the material overwrites every authored base AC with ${materialProtection}`);
		}

		const materialPenetration = itemKind === "weapon"
			? CharacterSheetMaterials.getPenetration(original, material)
			: 0;
		if (materialPenetration && Number(original.penetration) === materialPenetration) {
			add("penetration", "penetration rating", `the material overwrites every authored penetration rating with ${materialPenetration}`);
		}

		if (
			itemKind === "weapon"
			&& (
				materialEffects?.addProperties?.length
				|| materialEffects?.removeProperties?.length
				|| materialEffects?.propertyLadder
			)
		) {
			const operations = [
				materialEffects.addProperties.length ? `adds ${materialEffects.addProperties.join(", ")}` : null,
				materialEffects.removeProperties.length ? `removes ${materialEffects.removeProperties.join(", ")}` : null,
				materialEffects.propertyLadder ? "applies a property ladder" : null,
			].filter(Boolean).join(", ");
			add("property", "weapon properties", `the material ${operations}, which can collapse distinct authored property sets`);
		}

		if (itemKind === "armor") {
			if (materialEffects?.armorNoStealthDisadvantage && original.stealth === false) {
				add("stealth", "Stealth-disadvantage flag", "the material overwrites both an authored false value and an absent value with false");
			} else if (materialEffects?.armorStealthDisadvantage && original.stealth === true) {
				add("stealth", "Stealth-disadvantage flag", "the material overwrites both an authored true value and an absent value with true");
			}
			if (materialEffects?.armorNoStrengthRequirement && original.strength == null) {
				add("strength", "Strength requirement", "the material replaces every authored Strength requirement with no requirement");
			}
			if (materialEffects?.armorForceHeavy && original.armorType === "heavy") {
				add("armorType", "armor category", "the material replaces every authored armor category with heavy armor");
			}
		}

		if (itemKind === "weapon" && materialEffects?.rangeMultiplier && original.range != null) {
			add("range", "weapon range", `floor rounding after the material's ×${materialEffects.rangeMultiplier} multiplier can collapse distinct authored ranges`);
		}

		const weightMultiplier = CharacterSheetMaterials.getWeightMultiplier(material);
		if (weightMultiplier != null && Number(original.weight) > 0) {
			add("weight", "weight", `rounding the material's ×${weightMultiplier} density projection to two decimals can collapse distinct authored weights`);
		}
		if (
			material?.price?.unit === "lb"
			&& Number.isFinite(Number(material.price.gp))
			&& Number(original.weight) > 0
			&& Number.isFinite(Number(original.value))
		) {
			add("value", "value", "the material price calculation rounds to whole copper pieces and can collapse distinct authored values");
		}

		const gemstoneDescriptor = getGemstoneDescriptor(legacyResolution.gemstone, {catalog: []});
		const isGemChargeProjection = (
			gemstoneDescriptor?.resource?.key === "charges"
			&& Number.isFinite(Number(gemstoneDescriptor.resource.max))
		);
		if (isGemChargeProjection) {
			const observed = Number(original.charges);
			const maximum = Number(gemstoneDescriptor.resource.max);
			if (Number.isFinite(observed)) {
				const preimages = this._getProjectionPreimages({
					observed,
					candidates: Array.from({length: Math.max(maximum, observed, 0) + 1}, (_, ix) => ix),
					project: candidate => Math.max(candidate, maximum),
				});
				if (preimages.length > 1) {
					add(
						"charges",
						"charge maximum",
						`the projected value ${observed} may contain any authored maximum from 0 through ${maximum}`,
					);
				}
			}
		}
		if (isGemChargeProjection) {
			if (gemstoneDescriptor.resource.recharge && original.recharge === gemstoneDescriptor.resource.recharge) {
				add("recharge", "recharge schedule", "the gemstone overwrites the authored recharge schedule");
			}
			if (
				gemstoneDescriptor.resource.recovery
				&& original.rechargeAmount === `{@dice ${gemstoneDescriptor.resource.recovery}}`
			) {
				add("rechargeAmount", "recharge amount", "the gemstone overwrites the authored recharge amount");
			}
		}
		if (gemstoneDescriptor?.requiresAttunement && original.reqAttune === true) {
			add("reqAttune", "attunement requirement", "the gemstone maps both an authored requirement and no authored requirement to true");
		}

		const generatedEffects = [
			...upgradeEffects.tags.map(tag => ({type: "itemTag", tag})),
			...upgradeEffects.notes.map(note => ({type: "note", note})),
			...(gemstoneDescriptor?.effects || []),
		];
		if (generatedEffects.length) {
			add("effects", "effects", "composition effects are deduplicated against identical authored effects");
		}
		if (gemstoneDescriptor?.powers?.length) {
			add("itemPowers", "item powers", "gemstone powers are deduplicated against identical authored powers");
		}

		return out;
	}

	/**
	 * Candidate authored dice that could project to `observed`.
	 *
	 * The same-count variants cover a sides-only step. They are NOT sufficient once the
	 * ladder can move the count as well: the preimage of `2d6` under `Superior` is `1d12`,
	 * which no `{...parsed, sides}` variant can produce.
	 *
	 * The rungs must carry the observed modifier rather than being skipped when one is
	 * present. Skipping them looked safe — ladder rungs are bare dice, an authored die may
	 * have a `+3` — but it left the search a set that was no longer a superset of the true
	 * preimages, so it could find a DIFFERENT rung-mate and deproject to it with confidence.
	 * Measured: `2d12 + 3` deprojected to `3d6 + 3`, silently, with no validation error,
	 * because `2d12` and `3d6` share a rung and only one of them was a candidate.
	 */
	static _getDamageProjectionCandidates ({observed, materialDamageSteps, upgradeDamageSteps}) {
		const parsed = _parseDamageDie(observed);
		if (!parsed) return [];

		const out = _DIE_ORDER.map(sides => _formatDamageDie({...parsed, sides}));
		if (!materialDamageSteps && !upgradeDamageSteps) return out;

		const rungs = [
			...CharacterSheetMaterials.DIE_LADDER,
			...Object.keys(CharacterSheetMaterials.DIE_EQUIVALENTS),
		];
		for (const rung of rungs) {
			const match = /^(\d+)d(\d+)$/.exec(rung);
			if (match) out.push(_formatDamageDie({...parsed, count: Number(match[1]), sides: Number(match[2])}));
		}
		return [...new Set(out)];
	}

	static _getDamageProjectionPreimages ({observed, materialDamageSteps, upgradeDamageSteps}) {
		return this._getProjectionPreimages({
			observed,
			candidates: this._getDamageProjectionCandidates({observed, materialDamageSteps, upgradeDamageSteps}),
			project: candidate => _increaseDamageDie(
				CharacterSheetMaterials.stepDamageDie(candidate, materialDamageSteps),
				upgradeDamageSteps,
			),
		});
	}

	static _getProjectionPreimages ({observed, candidates, project}) {
		return [...new Set(candidates)]
			.filter(candidate => _isEqual(project(candidate), observed));
	}

	static _getAuthoredItemFromMaterialized ({normalized, preset, legacyResolution, catalogs}) {
		const previewBase = preset || {
			type: normalized.materialized.item?.type,
			weapon: normalized.materialized.item?.weapon,
			armor: normalized.materialized.item?.armor,
			shield: normalized.materialized.item?.shield,
		};
		const materialized = this.normalizeDraft({
			item: previewBase,
			preset: normalized.preset,
			material: normalized.materialized.material,
			upgrades: normalized.materialized.upgrades,
			gemstone: normalized.materialized.gemstone,
		});
		const projectedPreset = this.projectForPreview(materialized, catalogs);
		const original = normalized.materialized.item || {};
		const authored = _copy(normalized.item);
		const resetProps = new Set();
		const oldMaterial = legacyResolution.material;
		const materialContext = {...original, material: normalized.materialized.material};
		const oldMaterialEffects = oldMaterial
			? CharacterSheetMaterials.getMaterialEffects(materialContext, oldMaterial)
			: null;
		const itemKind = CharacterSheetMaterials.getItemKind({...preset, ...original});
		const shieldProtectionEntry = original.entries?.find(entry => entry?.name === _SHIELD_PROTECTION_ENTRY);
		const [, stampedBonus, stampedAbsent] = /^\+([12]) AC from Protection( \(no separate base AC bonus\))?\.$/.exec(shieldProtectionEntry?.entries?.[0]) || [];
		const oldMaterialAcBonus = (oldMaterialEffects?.bonusAc || 0)
			+ (itemKind === "shield" ? Number(stampedBonus ?? getLegacyShieldProtectionBonus(oldMaterial)) : 0);

		// Invert the historical stamped format, not today's Protection projection.
		if (itemKind === "shield") {
			if (oldMaterialAcBonus) projectedPreset.acBonus = (Number(preset?.acBonus) || 0) + oldMaterialAcBonus;
			else if (preset?.acBonus != null) projectedPreset.acBonus = preset.acBonus;
			else delete projectedPreset.acBonus;
		}

		for (const prop of new Set([...Object.keys(previewBase), ...Object.keys(projectedPreset)])) {
			if (prop === "acBonus" && stampedBonus) continue;
			if (_isEqual(projectedPreset[prop], materialized.item[prop])) continue;
			if (!_isEqual(original[prop], projectedPreset[prop])) continue;
			if (!_isEqual(authored[prop], original[prop])) continue;
			if (previewBase[prop] === undefined) delete authored[prop];
			else authored[prop] = _copy(previewBase[prop]);
			resetProps.add(prop);
		}

		authored.entries = (authored.entries || []).filter(entry => !(entry?.name || "").startsWith(_GENERATED_ENTRY_PREFIX));
		const oldUpgrades = legacyResolution.upgrades.filter(Boolean);
		const oldUpgradeEffects = getAggregatedUpgradeEffects({appliedUpgrades: oldUpgrades}, {catalog: []});

		const subtractNumeric = (prop, delta) => {
			if (!delta || resetProps.has(prop) || !Object.hasOwn(authored, prop)) return;
			const value = Number(authored[prop]);
			if (!Number.isFinite(value)) return;
			authored[prop] = value - delta;
		};
		subtractNumeric("bonusWeaponAttack", (oldMaterialEffects?.bonusWeaponAttack || 0) + oldUpgradeEffects.bonusWeaponAttack);
		subtractNumeric("bonusWeaponDamage", (oldMaterialEffects?.bonusWeaponDamage || 0) + oldUpgradeEffects.bonusWeaponDamage);
		subtractNumeric("bonusSpellAttack", oldUpgradeEffects.bonusSpellAttack);
		subtractNumeric("bonusSpellSaveDc", oldUpgradeEffects.bonusSpellSaveDc);
		subtractNumeric("acBonus", oldMaterialAcBonus);
		if (stampedAbsent && authored.acBonus === 0) delete authored.acBonus;
		subtractNumeric("dexterityMax", oldMaterialEffects?.armorDexCapDelta || 0);
		if (
			oldMaterialEffects?.armorStrengthRequirementDelta
			&& !oldMaterialEffects.armorNoStrengthRequirement
		) subtractNumeric("strength", oldMaterialEffects.armorStrengthRequirementDelta);

		if (!resetProps.has("critThreshold") && Object.hasOwn(authored, "critThreshold")) {
			const value = Number(authored.critThreshold);
			const materialCritical = itemKind === "weapon" ? CharacterSheetMaterials.axisValue(oldMaterial?.critical) || 0 : 0;
			if (Number.isFinite(value)) authored.critThreshold = value + materialCritical + oldUpgradeEffects.critThresholdReduction;
		}

		for (const prop of ["dmg1", "dmg2"]) {
			if (resetProps.has(prop) || !authored[prop]) continue;
			const materialDamageSteps = itemKind === "weapon"
				? (CharacterSheetMaterials.axisValue(oldMaterial?.damage) || 0)
				: 0;
			const preimages = this._getDamageProjectionPreimages({
				observed: authored[prop],
				materialDamageSteps,
				upgradeDamageSteps: oldUpgradeEffects.damageDieIncrease,
			});
			if (preimages.length === 1) authored[prop] = preimages[0];
		}

		if (oldMaterial && oldMaterialEffects && !resetProps.has("property") && Array.isArray(authored.property)) {
			authored.property = this._deprojectMaterialProperties({
				current: authored.property,
				original: original.property,
				preset: preset?.property,
				projectedPreset: projectedPreset.property,
				effects: oldMaterialEffects,
			});
		}
		if (
			(oldMaterialEffects?.rangeMultiplier || oldMaterialEffects?.thrownRangeDelta)
			&& !resetProps.has("range") && authored.range != null
		) {
			// `applyToItem` multiplies and THEN shifts, so the inverse must subtract before it
			// divides. The thrown shift is gated on the Thrown property there, so it is gated on
			// the same property here — read from the PROJECTED item, which is what that gate saw.
			const thrownDelta = CharacterSheetMaterials._hasProperty(original, "T")
				? (oldMaterialEffects.thrownRangeDelta || 0)
				: 0;
			authored.range = this._deprojectRange(authored.range, oldMaterialEffects.rangeMultiplier, thrownDelta);
		}
		if (oldMaterial && !resetProps.has("weight") && authored.weight != null) {
			authored.weight = this._deprojectWeight(authored.weight, oldMaterial);
		}
		if (oldMaterial && !resetProps.has("value") && authored.value != null) {
			authored.value = this._deprojectValue(authored, oldMaterial);
		}

		authored.effects = _removeMatching(authored.effects, [
			...oldUpgradeEffects.tags.map(tag => ({type: "itemTag", tag})),
			...oldUpgradeEffects.notes.map(note => ({type: "note", note})),
		]);

		const oldGemstone = legacyResolution.gemstone;
		const oldGemDescriptor = getGemstoneDescriptor(oldGemstone, {catalog: []});
		authored.effects = _removeMatching(authored.effects, oldGemDescriptor?.effects);
		authored.itemPowers = _removeMatching(authored.itemPowers, oldGemDescriptor?.powers, it => it.id || it.name);
		if (!authored.effects?.length) delete authored.effects;
		if (!authored.itemPowers?.length) delete authored.itemPowers;

		delete authored.material;
		delete authored.appliedUpgrades;
		delete authored.socketedGemstones;
		return authored;
	}

	static _deprojectMaterialProperties ({current, original, preset, projectedPreset, effects}) {
		const getAbv = value => String(value).split("|")[0];
		const getWithout = (values, removals) => {
			const removalAbvs = new Set(removals.map(getAbv));
			return values.filter(it => !removalAbvs.has(getAbv(it)));
		};
		const add = (values, value) => {
			if (!values.some(it => getAbv(it) === getAbv(value))) values.push(_copy(value));
		};
		const candidates = [];
		const addCandidate = values => {
			if (!candidates.some(it => _isEqual(it, values))) candidates.push(values);
		};
		const base = getWithout([...(current || [])], effects.addProperties);
		for (const removed of effects.removeProperties) {
			const presetValue = (preset || []).find(it => getAbv(it) === removed);
			if (presetValue) add(base, presetValue);
		}

		for (const [source, target] of Object.entries(effects.propertyLadder || {})) {
			if (!base.some(it => getAbv(it) === target)) continue;
			const candidate = getWithout(base, [target]);
			if (source !== "_") add(candidate, (preset || []).find(it => getAbv(it) === source) || source);
			addCandidate(candidate);
		}
		addCandidate(base);

		const presetDiff = [...(preset || [])];
		for (const value of original || []) {
			if (!(projectedPreset || []).some(it => getAbv(it) === getAbv(value))) add(presetDiff, value);
		}
		for (const value of projectedPreset || []) {
			if ((original || []).some(it => getAbv(it) === getAbv(value))) continue;
			const ix = presetDiff.findIndex(it => getAbv(it) === getAbv(value));
			if (~ix) presetDiff.splice(ix, 1);
		}
		for (const value of current || []) {
			if (!(original || []).some(it => getAbv(it) === getAbv(value))) add(presetDiff, value);
		}
		for (const value of original || []) {
			if ((current || []).some(it => getAbv(it) === getAbv(value))) continue;
			const ix = presetDiff.findIndex(it => getAbv(it) === getAbv(value));
			if (~ix) presetDiff.splice(ix, 1);
		}
		addCandidate(presetDiff);

		return candidates.find(it => _isEqual(CharacterSheetMaterials._projectProperties(it, effects), current))
			|| _copy(current);
	}

	static _deprojectRange (range, multiplier, thrownDelta = 0) {
		const parts = String(range).split("/").map(it => Number(it.trim()));
		if ((!multiplier && !thrownDelta) || parts.some(it => !Number.isFinite(it))) return range;
		// `applyToItem` scales and then shifts, so the inverse unshifts before it undivides.
		// Getting this backwards would silently mis-recover any material carrying both.
		const unshifted = parts.map(it => Math.max(0, it - thrownDelta));
		const candidate = (multiplier ? unshifted.map(it => Math.ceil(it / multiplier)) : unshifted).join("/");
		// Same discipline as before: only accept a pre-image that re-projects to exactly what
		// was observed, so a range that was never projected in the first place is left alone.
		let reprojected = multiplier ? CharacterSheetMaterials._scaleRange(candidate, multiplier) : candidate;
		if (thrownDelta) reprojected = CharacterSheetMaterials._shiftRange(reprojected, thrownDelta);
		return String(reprojected) === String(range) ? candidate : range;
	}

	static _deprojectWeight (weight, material) {
		const value = Number(weight);
		const multiplier = CharacterSheetMaterials.getWeightMultiplier(material);
		if (!Number.isFinite(value) || !multiplier) return weight;
		const candidate = Math.round((value / multiplier) * 100) / 100;
		return CharacterSheetMaterials.getEffectiveWeight({weight: candidate}, material) === value ? candidate : weight;
	}

	static _deprojectValue (authored, material) {
		const value = Number(authored.value);
		if (!Number.isFinite(value) || material?.price?.unit !== "lb" || !Number.isFinite(Number(material.price.gp))) return authored.value;
		const effectiveWeight = CharacterSheetMaterials.getEffectiveWeight({weight: authored.weight}, material);
		if (!Number.isFinite(effectiveWeight) || effectiveWeight <= 0) return authored.value;
		const candidate = value - Math.round(effectiveWeight * Number(material.price.gp) * 100);
		return CharacterSheetMaterials.getEffectiveValue({...authored, value: candidate}, material) === value ? candidate : authored.value;
	}
}
