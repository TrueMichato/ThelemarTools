import {readFileSync} from "node:fs";
import {BREW_TARGET, loadBrewProfile} from "./brew-profile.js";

export {BREW_TARGET};

/** Load the optional item pilot without making the read-only reporter depend on its validators. */
export async function createItemConverter (options) {
	const {itemConverter} = await import("./items.js");
	const composition = await loadComposition();
	return itemConverter(await createCompatibilityReporter(options), child, book => {
		if (composition.problem) throw new Error(`Cannot verify native composition: ${composition.problem}`);
		const findings = [];
		inspectLinks(book, composition, findings);
		return findings;
	});
}

const COMPOSITION_TARGET = "schema/site/item-composition.json";
const CONTEXT = ["name", "source", "className", "classSource", "shortName", "subclassShortName", "subclassSource", "level", "raceName", "raceSource", "pantheon", "abbreviation", "id"];
const RETAIN = "Keep the authored data. Review a native mapping or an explicit substitute before export.";
const CAVEATS = [
	"Read-only structural inventory, not conversion, import, rendering or rules verification. No data was removed.",
	"Records in unsupported collections need classification; they are not a count of broken or lost records.",
	"Field paths without a finding are unknown, not proven exact. A rejected parent can prevent validation of its children.",
	"Ajv alternatives can disagree. Field diagnostics describe failed branches, not independent defects or instructions to add _copy.",
	"Only same-book item composition and item/baseitem copy identities are matched. No external books, inline tags, inheritance expansion or gameplay legality were checked.",
];

function child (path, key) {
	return `${path}/${String(key).replaceAll("~", "~0").replaceAll("/", "~1")}`;
}

function fields (value, path, out = []) {
	if (value && typeof value === "object") {
		for (const [key, nested] of Object.entries(value)) {
			const pointer = child(path, key);
			out.push(pointer);
			fields(nested, pointer, out);
		}
	}
	return out;
}

function identity (value) {
	return Object.fromEntries(CONTEXT.filter(key => Object.hasOwn(value ?? {}, key)).map(key => [key, value[key]]));
}

function inventory (book, properties) {
	const entities = {};
	const collections = Object.create(null);
	const unsupported = Object.create(null);
	let records = 0;
	for (const [key, value] of Object.entries(book)) {
		const path = child("", key);
		if (!Array.isArray(value)) {
			entities[path] = {fields: fields(value, path), disposition: "unknown"};
			continue;
		}
		const rejected = properties && !Object.hasOwn(properties, key);
		collections[key] = value.length;
		if (rejected) unsupported[key] = value.length;
		records += value.length;
		value.forEach((record, index) => {
			const pointer = child(path, index);
			entities[pointer] = {
				identity: identity(record),
				...(record?._copy && {copyOf: identity(record._copy)}),
				fields: fields(record, pointer),
				disposition: rejected ? "blocked" : "unknown",
				...(rejected && {reason: `Collection ${path} is not in the closed brew root.`, remedy: RETAIN}),
			};
		});
	}
	return {
		entities,
		summary: {
			records,
			collections,
			unsupportedCollections: properties ? unsupported : null,
			recordsInUnsupportedCollections: properties ? Object.values(unsupported).reduce((a, b) => a + b, 0) : null,
		},
	};
}

function addSchemaFindings (findings, errors, target, prefix = "") {
	const groups = new Map();
	const alternatives = new Set(errors.filter(it => it.keyword === "anyOf" || it.keyword === "oneOf").map(it => it.instancePath));
	for (const {instancePath, params, keyword, message} of errors) {
		// A failed copy alternative does not mean an ordinary item needs a new _copy field.
		const key = params.additionalProperty ?? (alternatives.has(instancePath) ? null : params.missingProperty);
		const path = key == null ? prefix + instancePath : child(prefix + instancePath, key);
		if (!groups.has(path)) groups.set(path, new Set());
		groups.get(path).add(keyword === "additionalProperties" ? "property not allowed" : message);
	}
	for (const [path, reasons] of groups) {
		const source = /^\/_meta\/sources\/\d+\/json$/.test(path);
		const local = target === COMPOSITION_TARGET;
		findings.push({
			path,
			target,
			code: local ? "invalid-composition" : "brew-schema",
			disposition: local || source || /^\/(?:_meta\/)?[^/]+$/.test(path) ? "blocked" : "unknown",
			reason: `${local ? "Native composition" : "Brew schema branch"}: ${[...reasons].join("; ")}.`,
			remedy: source
				? "Check the source ID and legacy exceptions. Map any alias across declarations, references, dependencies and tags together."
				: reasons.has("property not allowed") ? RETAIN : "Check the applicable schema alternative and correct the authored shape or supply a mapping.",
		});
	}
}

async function loadComposition () {
	try {
		const {getItemComposition, ITEM_COMPOSITION_SCHEMA_PATH} = await import("../../test/util-item-composition-schema.js");
		const {default: Ajv2020} = await import("ajv/dist/2020.js");
		const schema = JSON.parse(readFileSync(new URL(`../../${ITEM_COMPOSITION_SCHEMA_PATH}`, import.meta.url), "utf8"));
		return {getItemComposition, validate: new Ajv2020({allErrors: true}).compile(schema)};
	} catch (error) {
		if (!["ENOENT", "ERR_MODULE_NOT_FOUND", "MODULE_NOT_FOUND"].includes(error.code)) throw error;
		return {problem: error.message};
	}
}

function rows (value) {
	return Array.isArray(value) ? value : [];
}

function normalized (value) {
	return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function checkReference (book, path, kind, ref, isCopy) {
	const name = normalized(ref?.name);
	const source = normalized(ref?.source);
	const target = `book:${kind}`;
	const base = {path, target, reference: identity(ref), disposition: "unknown"};
	if (isCopy && !["item", "baseitem"].includes(kind)) {
		return {...base, code: "unverified-copy", reason: "This copy needs its type-specific identity and base book.", remedy: "Resolve the complete base identity before expanding the copy."};
	}
	const matches = rows(book[kind]).flatMap((candidate, index) => normalized(candidate?.source) === source && normalized(candidate?.name) === name ? [index] : []);
	if (name && source && matches.length === 1) {
		const matchedPath = child(child("", kind), matches[0]);
		if (path !== `${matchedPath}/_copy`) return {...base, code: "matched-reference", matchedPath, reason: "Unique same-book name and source match.", remedy: "Retain the link; check behavior separately."};
	}
	if (isCopy && name && source && !matches.length && !rows(book._meta?.sources).some(it => normalized(it?.json) === source)) {
		return {...base, code: "unverified-copy", reason: "External copy base not loaded.", remedy: "Supply and verify the pinned dependency before export."};
	}
	let reason = "No matching name and source in this book.";
	if (!name || !source) reason = "Both name and source are required.";
	else if (matches.length > 1) reason = "Ambiguous name and source.";
	else if (matches.length) reason = "Self-reference.";
	return {
		...base,
		code: "unresolved-reference",
		disposition: "blocked",
		reason,
		remedy: "Resolve one source-qualified definition, supplying the referenced book if necessary. Never fall back to name alone.",
	};
}

function inspectLinks (book, composition, findings) {
	for (const [kind, sources] of Object.entries(book._meta?.dependencies ?? {})) {
		rows(sources).forEach((source, index) => findings.push({
			path: child(child("/_meta/dependencies", kind), index),
			target: `book:${kind}`,
			reference: {source},
			code: "unverified-dependency",
			disposition: "unknown",
			reason: "Declared dependency not loaded.",
			remedy: "Pin and check the external book separately.",
		}));
	}
	for (const [kind, collection] of Object.entries(book)) {
		rows(collection).forEach((record, index) => {
			if (!record || typeof record !== "object") return;
			const path = child(child("", kind), index);
			if (Object.hasOwn(record, "_copy")) findings.push(checkReference(book, `${path}/_copy`, kind, record._copy, true));
			if (!["item", "baseitem"].includes(kind) || composition.problem) return;
			const value = composition.getItemComposition(record);
			if (!Object.keys(value).length) return;
			const valid = composition.validate(value);
			if (!valid) addSchemaFindings(findings, composition.validate.errors, COMPOSITION_TARGET, path);
			else findings.push({path, target: COMPOSITION_TARGET, code: "composition-shape", disposition: "unknown", reason: "Native composition shape only.", remedy: "Check links and retain the original recipe."});
			if (Object.hasOwn(value, "material")) {
				findings.push(checkReference(book, `${path}/material`, "itemMaterial", value.material));
				if (value.material?.resonance != null) findings.push(checkReference(book, `${path}/material/resonance`, "draconicResonance", value.material.resonance));
			}
			for (const key of ["appliedUpgrades", "socketedGemstones"]) {
				rows(value[key]).forEach((ref, i) => findings.push(checkReference(book, `${path}/${key}/${i}`, "itemUpgrade", ref)));
			}
		});
	}
}

function summarizeFindings ({entities, summary, findings, status, book}) {
	summary.findingsByCode = {};
	summary.brewDiagnosticsByPath = {};
	for (const finding of findings) {
		const [, key, index] = finding.path.split("/");
		const owner = entities[`/${key}`] ? `/${key}` : `/${key}/${index}`;
		finding.entity = entities[owner] ? owner : "";
		if (finding.entity && (finding.disposition === "blocked" || (finding.code === "brew-schema" && status === "invalid"))) {
			entities[owner].disposition = "blocked";
		}
		summary.findingsByCode[finding.code] = (summary.findingsByCode[finding.code] ?? 0) + 1;
		if (finding.code !== "brew-schema") continue;
		const source = /^\/_meta\/sources\/(\d+)\/json$/.exec(finding.path);
		if (source) finding.sourceId = book._meta.sources[source[1]]?.json;
		const pattern = finding.path.replace(/\/\d+(?=\/|$)/g, "/*");
		summary.brewDiagnosticsByPath[pattern] = (summary.brewDiagnosticsByPath[pattern] ?? 0) + 1;
	}
}

/** Compile once, then report on each complete book without changing or projecting it. */
export async function createCompatibilityReporter ({scenesPath} = {}) {
	const profile = await loadBrewProfile(scenesPath);
	const composition = await loadComposition();
	return book => {
		if (!book || typeof book !== "object" || Array.isArray(book)) throw new TypeError("Expected a whole JSON book object.");
		const {entities, summary} = inventory(book, profile.properties);
		const {status, errors} = profile.check?.(book) ?? {status: "unverified", errors: []};
		const findings = [];
		const caveats = [...CAVEATS];
		if (profile.problem) {
			const reason = profile.check
				? `${profile.problem} Diagnostics only: missing scene wall/light definitions fail closed and may cause extra branch errors.`
				: `${profile.problem} No brew validation or root classification ran.`;
			caveats.unshift(reason);
			findings.push({path: "", target: BREW_TARGET.id, code: "unverified-profile", disposition: "unknown", reason, remedy: profile.check ? "Supply the exact local file matching target.scenesSha256." : "Restore the locked dependencies with npm ci."});
		}
		if (composition.problem) {
			caveats.push(`Native composition and component references unverified: ${composition.problem}`);
			findings.push({path: "", target: COMPOSITION_TARGET, code: "unverified-composition", disposition: "unknown", reason: composition.problem, remedy: "Restore the repository schema and dependencies."});
		}
		addSchemaFindings(findings, errors, BREW_TARGET.id);
		inspectLinks(book, composition, findings);
		summarizeFindings({entities, summary, findings, status, book});
		return {reportVersion: "0.1.0", target: {...BREW_TARGET}, schemaStatus: status, caveats, summary, findings, entities};
	};
}
