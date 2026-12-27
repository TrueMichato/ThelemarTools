import Ajv2020 from "ajv/dist/2020.js";
import {getDataWithoutItemComposition, getItemComposition, hasItemComposition, ITEM_COMPOSITION_KEYS} from "./composition.js";
import {BREW_TARGET} from "./target.js";

export const RELEASE = "2.35.0";
const TARGET = `5etools@${RELEASE}/${BREW_TARGET.id}`;
const FORMAT_VERSION = 1;
export const PACK = "thelemar.item-pack";
export const RULES_VERSION = "thelemar.item-material/1";
export const COMPOSITION_RULES_VERSION = "thelemar.item-composition/1";
const COMPANION = "thelemar.item-companion";

function closed (properties, required = Object.keys(properties)) {
	return {type: "object", properties, required, additionalProperties: false};
}

function list (items) {
	return {type: "array", items, minItems: 1};
}

const ajv = new Ajv2020();
const object = {type: "object"};
const text = {type: "string", pattern: "\\S"};
const sha256 = {type: "string", pattern: "^[0-9a-f]{64}$"};
const definition = list(closed({id: text, value: object}));
const header = {
	formatVersion: {const: FORMAT_VERSION},
	target: {const: TARGET},
	provenance: closed({inputFormat: {enum: ["5etools-brew", "thelemar-item-slice"]}, sha256}),
	native: closed({itemMaterial: definition, combatMethod: definition}, []),
};
// Shape and reference checks on the actual composition belong to the existing reporter.
const native = {type: "object", minProperties: 1, propertyNames: {enum: ITEM_COMPOSITION_KEYS}};
const input = {_meta: object, item: list(object), itemMaterial: list(object), combatMethod: list(object)};
const inputSchema = ajv.compile(closed(input, ["_meta", "item"]));
const components = {itemMaterial: list(object), itemUpgrade: list(object), draconicResonance: list(object)};
const sliceSchema = ajv.compile(closed({...input, ...components}, ["_meta", "item"]));
const sources = list({type: "object", required: ["json"], properties: {json: text}});
const conversionSchema = ajv.compile(closed({definitions: closed(components, []), sources}, []));
const packSchema = ajv.compile(closed({
	format: {const: PACK},
	...header,
	_meta: object,
	item: list(closed({id: text, base: object, native}, ["id", "base"])),
}));
const companionSchema = ajv.compile(closed({
	format: {const: COMPANION},
	...header,
	metaSha256: sha256,
	packSha256: sha256,
	item: list(closed({id: text, name: text, source: text, baseSha256: sha256, native}, ["id", "name", "source", "baseSha256"])),
}));

const resonance = closed({
	name: text,
	source: text,
	kind: {enum: ["fear", "safety"]},
	domain: text,
	entries: list(text),
});
const identified = {
	type: "object",
	required: ["name", "source"],
	properties: {name: text, source: text},
};
const entries = list({anyOf: [text, object, {type: "integer"}]});
const upgrade = {
	type: "object",
	required: ["name", "source", "upgradeType"],
	properties: {
		...identified.properties,
		upgradeType: {...list({type: "string", pattern: "^(?:(?:WU|AU)(?::[^\\s:]+)?|GS:[^\\s:]+)$"}), uniqueItems: true},
		entries,
	},
};
const envelope = {
	format: {const: PACK},
	...header,
	packId: text,
	_meta: {
		type: "object",
		required: ["sources"],
		properties: {
			sources,
			edition: {enum: ["classic", "one"]},
		},
	},
	item: list(closed({
		id: text,
		base: {...identified, properties: {...identified.properties, _copy: identified}},
		native,
	}, ["id", "base"])),
};
const collections = {
	itemMaterial: list(closed({id: text, value: identified})),
	draconicResonance: list(closed({id: text, value: resonance})),
	combatMethod: definition,
};
const v2Schema = ajv.compile(closed({
	...envelope,
	formatVersion: {const: 2},
	rulesVersion: {const: RULES_VERSION},
	native: closed(collections, []),
	dependencies: {
		type: "array",
		items: closed({from: text, kind: {enum: ["item", "itemMaterial", "draconicResonance"]}, to: text}),
	},
}));
const v3Schema = ajv.compile(closed({
	...envelope,
	formatVersion: {const: 3},
	rulesVersion: {const: COMPOSITION_RULES_VERSION},
	native: closed({
		...collections,
		itemUpgrade: list(closed({id: text, value: upgrade})),
		draconicResonance: list(closed({
			id: text,
			value: {type: "object", required: resonance.required, properties: {...resonance.properties, entries}},
		})),
	}, []),
	dependencies: {
		type: "array",
		items: closed({
			from: text,
			kind: {enum: ["item", "itemMaterial", "draconicResonance", "itemUpgrade"]},
			role: {enum: ["copy", "material", "resonance", "upgrade", "gemstone"]},
			to: text,
		}),
	},
}));

function requireShape (validate, value) {
	if (validate(value)) return;
	const [error] = validate.errors;
	const key = error.params.additionalProperty ?? error.params.missingProperty ?? error.propertyName;
	throw new TypeError(`${error.instancePath || "/"} ${error.message}${key == null ? "" : `: ${key}`}`);
}

// Object key order is not significant. Array order (entries, _mod operations, etc.) is.
export function canonical (value) {
	return JSON.stringify(value, (key, part) => part && typeof part === "object" && !Array.isArray(part)
		? Object.fromEntries(Object.keys(part).sort().map(k => [k, part[k]]))
		: part);
}

export function importBook (book, newId, withDigests, toV3) {
	requireShape(toV3 ? sliceSchema : inputSchema, book);
	const {_meta, item, ...collections} = structuredClone(book);
	const {data, isModified} = getDataWithoutItemComposition({item});
	const legacy = isModified || Object.keys(collections).length > 0;
	return withDigests([book], ([sha256]) => {
		const content = {
			target: TARGET,
			provenance: {inputFormat: legacy ? "thelemar-item-slice" : "5etools-brew", sha256},
			_meta,
			item: data.item.map((base, i) => ({
				id: newId(),
				base,
				...(hasItemComposition(item[i]) && {native: getItemComposition(item[i])}),
			})),
			native: Object.fromEntries(Object.entries(collections).map(([kind, rows]) => [kind, rows.map(value => ({id: newId(), value}))])),
		};
		return toV3 ? toV3(content) : {format: PACK, formatVersion: FORMAT_VERSION, ...content};
	});
}

export function checkPack (pack) {
	requireShape(packSchema, pack);
	checkOwnership(pack);
}

export function checkConversionOptions (options) {
	requireShape(conversionSchema, options);
}

export function checkNativeEnvelope (pack) {
	requireShape(pack.formatVersion === 3 ? v3Schema : v2Schema, pack);
	checkOwnership(pack);
}

function checkOwnership (pack) {
	const ids = new Set();
	for (const {id} of [...pack.item, ...Object.values(pack.native).flat()]) {
		if (ids.has(id)) throw new TypeError(`Duplicate native ID: ${id}`);
		ids.add(id);
	}
	pack.item.forEach(({base}, i) => {
		if (hasItemComposition(base)) throw new TypeError(`/item/${i}/base: composition must live only in native.`);
	});
}

export function companionFor (pack, [packSha256, metaSha256, ...bases]) {
	const {_meta, item, ...header} = pack;
	return {
		...header,
		format: COMPANION,
		metaSha256,
		packSha256,
		item: item.map(({base, ...mapping}, i) => ({...mapping, name: base.name, source: base.source, baseSha256: bases[i]})),
	};
}

export function identity ({name, source}) {
	return JSON.stringify([source, name].map(value => typeof value === "string" ? value.trim().toLowerCase() : ""));
}

export function digestInputs (pack) {
	return [pack, pack._meta, ...pack.item.map(row => row.base)];
}

function rejoin (portable, item, header) {
	const bases = new Map();
	for (const base of portable.item) {
		const key = identity(base);
		if (bases.has(key)) throw new Error(`Ambiguous /item identity ${key}.`);
		bases.set(key, base);
	}
	const restored = item.map(({name, source, baseSha256, ...mapping}) => {
		const key = identity({name, source});
		const base = bases.get(key);
		if (!base) throw new Error(`Missing or repeated /item identity ${key} for ${mapping.id}.`);
		bases.delete(key);
		return {...mapping, base};
	});
	if (bases.size) throw new Error("Unmapped items in portable file. Review additions before reattaching.");
	const pack = {...header, format: PACK, _meta: portable._meta, item: restored};
	checkPack(pack);
	return pack;
}

export function restoreBook (input, companion, withDigests) {
	if (!companion) throw new TypeError("Missing companion. Import the portable file as a new base only; native details cannot be recovered.");
	requireShape(companionSchema, companion);
	requireShape(inputSchema, input);
	const portable = structuredClone(input);
	const {metaSha256, packSha256, item, ...header} = structuredClone(companion);
	if (portable.itemMaterial || portable.combatMethod || portable.item.some(hasItemComposition)) throw new Error("Expected a portable file without native fields.");
	return withDigests([portable._meta], ([actualMeta]) => {
		if (actualMeta !== metaSha256) throw new Error("/_meta changed. Review source, edition and dependency changes before reattaching.");
		const pack = rejoin(portable, item, header);
		return withDigests([pack, ...pack.item.map(row => row.base)], ([actualPack, ...actualBases]) => {
			for (const [i, row] of item.entries()) {
				if (actualBases[i] !== row.baseSha256) throw new Error(`Changed base ${identity(row)} for ${row.id}: expected ${row.baseSha256}, got ${actualBases[i]}. Compare with the master before reattaching.`);
			}
			if (actualPack !== packSha256) throw new Error("Companion no longer restores the exported pack. Recover the original pair.");
			return pack;
		});
	});
}
