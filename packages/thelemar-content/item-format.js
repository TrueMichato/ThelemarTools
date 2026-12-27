import {createHash, randomUUID} from "node:crypto";
import Ajv2020 from "ajv/dist/2020.js";
import {getDataWithoutItemComposition, getItemComposition, hasItemComposition, ITEM_COMPOSITION_KEYS} from "../../test/util-item-composition-schema.js";
import {BREW_TARGET} from "./brew-profile.js";

export const RELEASE = "2.35.0";
const TARGET = `5etools@${RELEASE}/${BREW_TARGET.id}`;
const FORMAT_VERSION = 1;
export const PACK = "thelemar.item-pack";
export const RULES_VERSION = "thelemar.item-material/1";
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
const inputSchema = ajv.compile(closed({_meta: object, item: list(object), itemMaterial: list(object), combatMethod: list(object)}, ["_meta", "item"]));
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
const v2Schema = ajv.compile(closed({
	format: {const: PACK},
	...header,
	formatVersion: {const: 2},
	packId: text,
	rulesVersion: {const: RULES_VERSION},
	_meta: {
		type: "object",
		required: ["sources"],
		properties: {
			sources: list({type: "object", required: ["json"], properties: {json: text}}),
			edition: {enum: ["classic", "one"]},
		},
	},
	item: list(closed({
		id: text,
		base: {...identified, properties: {...identified.properties, _copy: identified}},
		native,
	}, ["id", "base"])),
	native: closed({
		itemMaterial: list(closed({id: text, value: identified})),
		draconicResonance: list(closed({id: text, value: resonance})),
		combatMethod: definition,
	}, []),
	dependencies: {
		type: "array",
		items: closed({from: text, kind: {enum: ["item", "itemMaterial", "draconicResonance"]}, to: text}),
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

export function digest (value) {
	return createHash("sha256").update(canonical(value)).digest("hex");
}

export function importItems (book) {
	requireShape(inputSchema, book);
	const {_meta, item, ...collections} = structuredClone(book);
	const {data, isModified} = getDataWithoutItemComposition({item});
	const legacy = isModified || Object.keys(collections).length > 0;
	return {
		format: PACK,
		formatVersion: FORMAT_VERSION,
		target: TARGET,
		provenance: {inputFormat: legacy ? "thelemar-item-slice" : "5etools-brew", sha256: digest(book)},
		_meta,
		item: data.item.map((base, i) => ({
			id: randomUUID(),
			base,
			...(hasItemComposition(item[i]) && {native: getItemComposition(item[i])}),
		})),
		native: Object.fromEntries(Object.entries(collections).map(([kind, rows]) => [kind, rows.map(value => ({id: randomUUID(), value}))])),
	};
}

export function checkPack (pack) {
	requireShape(packSchema, pack);
	checkOwnership(pack);
}

export function checkV2Envelope (pack) {
	requireShape(v2Schema, pack);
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

export function companionFor (pack) {
	const {_meta, item, ...header} = pack;
	return {
		...header,
		format: COMPANION,
		metaSha256: digest(_meta),
		packSha256: digest(pack),
		item: item.map(({base, ...mapping}) => ({...mapping, name: base.name, source: base.source, baseSha256: digest(base)})),
	};
}

export function identity ({name, source}) {
	return JSON.stringify([source, name].map(value => typeof value === "string" ? value.trim().toLowerCase() : ""));
}

export function restoreItems (portable, companion) {
	if (!companion) throw new TypeError("Missing companion. Import the portable file as a new base only; native details cannot be recovered.");
	requireShape(companionSchema, companion);
	requireShape(inputSchema, portable);
	const {metaSha256, packSha256, item, ...header} = companion;
	if (portable.itemMaterial || portable.combatMethod || portable.item.some(hasItemComposition)) throw new Error("Expected a portable file without native fields.");
	if (digest(portable._meta) !== metaSha256) throw new Error("/_meta changed. Review source, edition and dependency changes before reattaching.");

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
		const actual = digest(base);
		if (actual !== baseSha256) throw new Error(`Changed base ${key} for ${mapping.id}: expected ${baseSha256}, got ${actual}. Compare with the master before reattaching.`);
		return {...mapping, base};
	});
	if (bases.size) throw new Error("Unmapped items in portable file. Review additions before reattaching.");
	const pack = {...header, format: PACK, _meta: portable._meta, item: restored};
	checkPack(pack);
	if (digest(pack) !== packSha256) throw new Error("Companion no longer restores the exported pack. Recover the original pair.");
	return structuredClone(pack);
}
