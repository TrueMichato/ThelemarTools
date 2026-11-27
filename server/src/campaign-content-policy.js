import {readdir, readFile} from "node:fs/promises";
import {fileURLToPath} from "node:url";
import {
	CAMPAIGN_CONTENT_RULE_IDS,
	canonicalizeCampaignSourceId,
	canonicalizeCampaignSpeciesUid,
	getCampaignContentPolicy,
	getCharacterCampaignContentCompliance,
	getCharacterCampaignContentMutationCompliance,
	evaluateCampaignContentEntity,
	isCampaignContentPolicyRestrictive,
} from "../../js/hub/hub-content-policy.js";
import {getCampaignRulesContentPolicy} from "../../js/hub/hub-campaign-rules.js";
import {HubStoreError} from "./hub-store-error.js";

const _DATA_ROOT = fileURLToPath(new URL("../../data/", import.meta.url));
const _LOCAL_BREW_ROOT = fileURLToPath(new URL("../../homebrew/", import.meta.url));
const _LOCAL_BREW_INDEX_PATH = fileURLToPath(new URL("../../homebrew/index.json", import.meta.url));
const _SITE_CATALOG_PATH = fileURLToPath(new URL("../data/campaign-content-site-catalog.json", import.meta.url));
const _SITE_BREW_MANIFEST_PATH = fileURLToPath(new URL("../data/campaign-content-site-brews.json", import.meta.url));
const _ROOT_CONTENT_FILES = [
	"backgrounds.json",
	"crafting.json",
	"feats.json",
	"homecrafts.json",
	"items-base.json",
	"items.json",
	"items-variant-components-ar8.json",
	"magicvariants.json",
	"optionalfeatures.json",
	"races.json",
];
const _SOURCE_EDITION_OVERRIDES = Object.freeze({
	Ar8: "2014",
	Arcadia11: "2014",
	COMCRAF: "2014",
	HHbH: "2014",
	HHHVI: "2014",
	HHHVII: "2014",
	HHHVIII: "2014",
	TGTT: "2024",
	"TGTT-2014": "2014",
	"TGTT-2024": "2024",
});
const _MAX_CAMPAIGN_CATALOG_CACHE_ENTRIES = 64;
let _siteCatalogPromise = null;
const _campaignCatalogCache = new Map();

function walk (value, fnVisit) {
	if (Array.isArray(value)) {
		for (const item of value) walk(item, fnVisit);
		return;
	}
	if (!value || typeof value !== "object") return;
	fnVisit(value);
	for (const child of Object.values(value)) walk(child, fnVisit);
}

function getEdition (value) {
	if (value === "classic" || value === "2014") return "2014";
	if (value === "one" || value === "2024") return "2024";
	return null;
}

function addDocumentToCatalog (catalog, document, {
	fnGetSourceEdition = null,
	defaultEdition = null,
	protectedSources = null,
	protectedSourceIdsByLower = null,
} = {}) {
	catalog.sourceIdsByLower ||= new Map([...catalog.sources].map(source => [source.toLowerCase(), source]));
	const protectedIdsByLower = protectedSourceIdsByLower
		|| (protectedSources && new Map([...protectedSources].map(source => [source.toLowerCase(), source])));
	const documentEdition = getEdition(document?._meta?.edition);
	const addSource = (value, {metadata = null, isDeclaration = false} = {}) => {
		const id = canonicalizeCampaignSourceId(value);
		if (!id) return null;
		const edition = getEdition(metadata?.edition)
			|| fnGetSourceEdition?.(id)
			|| documentEdition
			|| defaultEdition;
		const protectedId = protectedIdsByLower?.get(id.toLowerCase());
		if (protectedId) {
			if (isDeclaration) {
				throw new HubStoreError("BREW_INVALID", `Campaign homebrew cannot redeclare an official source.`);
			}
			return protectedId;
		}
		const existingId = catalog.sourceIdsByLower.get(id.toLowerCase());
		const canonicalId = existingId || id;
		const existingEdition = catalog.sourceEditions.get(canonicalId);
		if (protectedSources && existingEdition && edition && existingEdition !== edition) {
			throw new HubStoreError("BREW_INVALID", `Campaign homebrew contains conflicting editions for one source.`);
		}
		catalog.sources.add(canonicalId);
		catalog.sourceIdsByLower.set(canonicalId.toLowerCase(), canonicalId);
		if (edition) catalog.sourceEditions.set(canonicalId, edition);
		return canonicalId;
	};
	for (const source of document?._meta?.sources || []) {
		addSource(source?.json, {metadata: source, isDeclaration: true});
	}
	walk(document, entity => {
		addSource(entity.source);
	});
	const getSubraceName = (raceName, subraceName) => {
		if (!subraceName) return raceName;
		const match = /^(.*?)(\(.*?\))$/i.exec(raceName || "");
		if (!match) return `${raceName} (${subraceName})`;
		return `${match[1]}(${match[2].slice(1, -1)}; ${subraceName})`;
	};
	const addSpecies = (name, source) => {
		const canonicalSource = addSource(source);
		if (!canonicalSource) return;
		const uid = canonicalizeCampaignSpeciesUid(`${name || ""}|${canonicalSource}`);
		if (uid) catalog.species.add(uid);
	};
	const addVersions = entity => {
		for (const version of entity?._versions || []) {
			if (version?.name) {
				addSpecies(version.name, version.source || entity.source);
				continue;
			}
			const abstract = version?._abstract;
			for (const implementation of version?._implementations || []) {
				let name = abstract?.name;
				for (const [key, value] of Object.entries(implementation?._variables || {})) {
					name = name?.replaceAll(`{{${key}}}`, `${value}`);
				}
				addSpecies(name, abstract?.source || entity.source);
			}
		}
	};
	const subracesByParent = new Map();
	for (const subrace of document?.subrace || []) {
		const raceName = subrace.raceName || subrace._copy?.raceName;
		const raceSource = subrace.raceSource || subrace._copy?.raceSource;
		if (!raceName || !raceSource) continue;
		const key = `${raceName.toLowerCase()}|${raceSource.toLowerCase()}`;
		const entries = subracesByParent.get(key) || [];
		entries.push(subrace);
		subracesByParent.set(key, entries);
	}
	for (const race of document?.race || []) {
		const key = `${`${race.name || ""}`.toLowerCase()}|${`${race.source || ""}`.toLowerCase()}`;
		const subraces = [...(race.subraces || []), ...(subracesByParent.get(key) || [])];
		const hasNamelessSubrace = subraces.some(subrace => !subrace.name);
		addSpecies(hasNamelessSubrace ? `${race.name} (Base)` : race.name, race.source);
		// A nameless subrace merges into a selectable species that keeps the bare race name (e.g. "Human|PHB").
		if (hasNamelessSubrace) addSpecies(race.name, race.source);
		addVersions(race);
		for (const subrace of subraces) {
			if (!subrace.name) continue;
			addSpecies(getSubraceName(race.name, subrace.name), race.source);
			addVersions(subrace);
		}
	}
	for (const subrace of document?.subrace || []) {
		if (!subrace.name) continue;
		const raceName = subrace.raceName || subrace._copy?.raceName;
		const raceSource = subrace.raceSource || subrace._copy?.raceSource;
		addSpecies(raceName ? getSubraceName(raceName, subrace.name) : subrace.name, raceSource);
		addVersions(subrace);
	}
}

async function pReadJson (path) {
	return JSON.parse(await readFile(path, "utf8"));
}

const _LOCAL_SITE_BREW_PATTERN = /^[^/\\]+\.json$/i;

export class SiteBrewCatalogError extends Error {
	constructor (message) {
		super(message);
		this.name = "SiteBrewCatalogError";
	}
}

/**
 * Classifies every `homebrew/index.json` `toImport` entry the site auto-loads. Local file names are read from the
 * repository; https URLs are served to every visitor too, so they belong to the versioned site catalog through
 * the committed site-brew manifest. Anything else fails loudly instead of being silently dropped.
 */
export function getSiteBrewIndexEntries (index) {
	if (!Array.isArray(index?.toImport)) throw new SiteBrewCatalogError(`homebrew/index.json has no "toImport" array.`);
	return index.toImport.map((entry, ix) => {
		if (typeof entry === "string" && _LOCAL_SITE_BREW_PATTERN.test(entry)) return {kind: "local", name: entry};
		if (typeof entry === "string") {
			let url = null;
			try {
				url = new URL(entry);
			} catch {
				url = null;
			}
			if (url?.protocol === "https:") return {kind: "url", url: entry};
		}
		throw new SiteBrewCatalogError(`homebrew/index.json toImport[${ix}] is neither a local brew file name nor an https URL: ${JSON.stringify(entry)}`);
	});
}

function getReducedVersions (versions) {
	if (!Array.isArray(versions)) return undefined;
	return versions.map(version => ({
		name: version?.name,
		source: version?.source,
		_abstract: version?._abstract
			? {name: version._abstract.name, source: version._abstract.source}
			: undefined,
		_implementations: Array.isArray(version?._implementations)
			? version._implementations.map(implementation => ({_variables: implementation?._variables || {}}))
			: undefined,
	}));
}

/**
 * Reduces a served brew document to exactly the facts `addDocumentToCatalog` reads: edition metadata, declared
 * sources, every referenced source in first-sighting order, and race/subrace naming. Building a catalog from the
 * reduced document is equivalent to building it from the full document, so the committed manifest stays small.
 */
export function getSiteBrewCatalogDocument (document) {
	const sourceRefs = [];
	const seenSources = new Set();
	walk(document, entity => {
		if (typeof entity.source !== "string" || seenSources.has(entity.source)) return;
		seenSources.add(entity.source);
		sourceRefs.push({source: entity.source});
	});
	const out = {
		_meta: {
			edition: document?._meta?.edition,
			sources: (document?._meta?.sources || []).map(source => ({json: source?.json, edition: source?.edition})),
		},
		_sourceRefs: sourceRefs,
	};
	if (Array.isArray(document?.race)) {
		out.race = document.race.map(race => ({
			name: race?.name,
			source: race?.source,
			subraces: Array.isArray(race?.subraces)
				? race.subraces.map(subrace => ({name: subrace?.name, _versions: getReducedVersions(subrace?._versions)}))
				: undefined,
			_versions: getReducedVersions(race?._versions),
		}));
	}
	if (Array.isArray(document?.subrace)) {
		out.subrace = document.subrace.map(subrace => ({
			name: subrace?.name,
			raceName: subrace?.raceName,
			raceSource: subrace?.raceSource,
			_copy: subrace?._copy ? {raceName: subrace._copy.raceName, raceSource: subrace._copy.raceSource} : undefined,
			_versions: getReducedVersions(subrace?._versions),
		}));
	}
	return JSON.parse(JSON.stringify(out));
}

function getSiteBrewManifestDocuments ({manifest, urls}) {
	if (manifest?.version !== 1 || !Array.isArray(manifest.brews)) {
		throw new SiteBrewCatalogError(`Site brew manifest is invalid; run "npm run gen:hub-content-catalog".`);
	}
	const manifestUrls = manifest.brews.map(brew => brew?.url);
	if (manifestUrls.length !== urls.length || manifestUrls.some((url, ix) => url !== urls[ix])) {
		const missing = urls.filter(url => !manifestUrls.includes(url));
		const extra = manifestUrls.filter(url => !urls.includes(url));
		throw new SiteBrewCatalogError([
			`Site brew manifest does not match homebrew/index.json; run "npm run gen:hub-content-catalog".`,
			...missing.map(url => `  missing: ${url}`),
			...extra.map(url => `  not in index: ${url}`),
		].join("\n"));
	}
	return new Map(manifest.brews.map(brew => {
		if (!brew.document || typeof brew.document !== "object") {
			throw new SiteBrewCatalogError(`Site brew manifest entry for ${brew.url} has no catalog document.`);
		}
		return [brew.url, brew.document];
	}));
}

export async function pBuildCampaignContentSiteCatalog ({siteBrewManifest = null} = {}) {
	await import("../../js/parser.js");
	const threshold = new Date(globalThis.Parser.sourceJsonToDate(globalThis.Parser.SRC_XPHB));
	const catalog = {sources: new Set(), species: new Set(), sourceEditions: new Map(), sourceIdsByLower: new Map()};
	const classFiles = (await readdir(`${_DATA_ROOT}/class`))
		.filter(name => /^class-.*\.json$/.test(name))
		.map(name => `${_DATA_ROOT}/class/${name}`);
	const spellFiles = (await readdir(`${_DATA_ROOT}/spells`))
		.filter(name => /^spells-.*\.json$/.test(name))
		.map(name => `${_DATA_ROOT}/spells/${name}`);
	const siteBrewEntries = getSiteBrewIndexEntries(await pReadJson(_LOCAL_BREW_INDEX_PATH));
	const remoteBrewDocuments = getSiteBrewManifestDocuments({
		manifest: siteBrewManifest || await pReadJson(_SITE_BREW_MANIFEST_PATH),
		urls: siteBrewEntries.filter(entry => entry.kind === "url").map(entry => entry.url),
	});
	const documents = await Promise.all([
		..._ROOT_CONTENT_FILES.map(name => pReadJson(`${_DATA_ROOT}/${name}`)),
		...classFiles.map(pReadJson),
		...spellFiles.map(pReadJson),
		...siteBrewEntries.map(entry => entry.kind === "local"
			? pReadJson(`${_LOCAL_BREW_ROOT}/${entry.name}`)
			: remoteBrewDocuments.get(entry.url)),
	]);
	for (const document of documents) {
		addDocumentToCatalog(catalog, document, {
			fnGetSourceEdition: source => {
				if (_SOURCE_EDITION_OVERRIDES[source]) return _SOURCE_EDITION_OVERRIDES[source];
				const date = globalThis.Parser.sourceJsonToDate(source);
				if (!date) return null;
				return new Date(date) < threshold ? "2014" : "2024";
			},
			defaultEdition: "2014",
		});
	}
	return {
		version: 1,
		sources: [...catalog.sources].sort((a, b) => a.localeCompare(b)),
		species: [...catalog.species].sort((a, b) => a.localeCompare(b)),
		sourceEditions: Object.fromEntries([...catalog.sourceEditions].sort(([a], [b]) => a.localeCompare(b))),
	};
}

async function pGetSiteCatalog () {
	if (!_siteCatalogPromise) {
		_siteCatalogPromise = (async () => {
			const generated = await pReadJson(_SITE_CATALOG_PATH);
			if (
				generated?.version !== 1
				|| !Array.isArray(generated.sources)
				|| !Array.isArray(generated.species)
				|| !generated.sourceEditions
				|| typeof generated.sourceEditions !== "object"
			) {
				throw new HubStoreError("CONTENT_CATALOG_INVALID", `Campaign content catalog is invalid.`, {status: 503});
			}
			return {
				sources: new Set(generated.sources),
				species: new Set(generated.species),
				sourceEditions: new Map(Object.entries(generated.sourceEditions)),
				sourceIdsByLower: new Map(generated.sources.map(source => [source.toLowerCase(), source])),
			};
		})();
	}
	const catalog = await _siteCatalogPromise;
	return {
		sources: new Set(catalog.sources),
		species: new Set(catalog.species),
		sourceEditions: new Map(catalog.sourceEditions),
		sourceIdsByLower: new Map(catalog.sourceIdsByLower),
	};
}

function getCatalogOutput (catalog) {
	return {
		version: 1,
		sources: [...catalog.sources].sort((a, b) => a.localeCompare(b)),
		species: [...catalog.species].sort((a, b) => a.localeCompare(b)),
		sourceEditions: Object.fromEntries([...catalog.sourceEditions].sort(([a], [b]) => a.localeCompare(b))),
	};
}

function getCachedCampaignCatalog (contentHash) {
	if (typeof contentHash !== "string" || !/^[a-f0-9]{64}$/i.test(contentHash)) return null;
	const cached = _campaignCatalogCache.get(contentHash);
	if (!cached) return null;
	_campaignCatalogCache.delete(contentHash);
	_campaignCatalogCache.set(contentHash, cached);
	return structuredClone(cached);
}

function setCachedCampaignCatalog (contentHash, catalog) {
	if (typeof contentHash !== "string" || !/^[a-f0-9]{64}$/i.test(contentHash)) return;
	_campaignCatalogCache.delete(contentHash);
	_campaignCatalogCache.set(contentHash, structuredClone(catalog));
	while (_campaignCatalogCache.size > _MAX_CAMPAIGN_CATALOG_CACHE_ENTRIES) {
		_campaignCatalogCache.delete(_campaignCatalogCache.keys().next().value);
	}
}

export async function pGetCampaignContentCatalog ({brewBundle = null} = {}) {
	const cached = getCachedCampaignCatalog(brewBundle?.contentHash);
	if (cached) return cached;
	const catalog = await pGetSiteCatalog();
	const protectedSources = new Set(catalog.sources);
	const protectedSourceIdsByLower = new Map(catalog.sourceIdsByLower);
	for (const document of brewBundle?.content || []) {
		addDocumentToCatalog(catalog, document?.body || document, {
			defaultEdition: "2014",
			protectedSources,
			protectedSourceIdsByLower,
		});
	}
	const output = getCatalogOutput(catalog);
	setCachedCampaignCatalog(brewBundle?.contentHash, output);
	return output;
}

export async function pGetCampaignContentEnforcement ({rulesVersion = null, brewBundle = null} = {}) {
	return {
		activeRulesVersionId: rulesVersion?.id || null,
		contentPolicy: rulesVersion
			? getCampaignRulesContentPolicy({
				schemaVersion: rulesVersion.schemaVersion,
				rules: rulesVersion.rules,
			})
			: getCampaignContentPolicy(null),
		contentCatalog: await pGetCampaignContentCatalog({brewBundle}),
	};
}

export function assertCampaignContentPolicyCatalog ({policy, contentCatalog}) {
	const contentPolicy = getCampaignContentPolicy(policy);
	for (const source of contentPolicy.sources) {
		if (!canonicalizeCampaignSourceId(source, {knownSources: contentCatalog.sources})) {
			throw new HubStoreError("RULES_PARAMETER_INVALID", `Allowed sources contains an unavailable source identity.`, {
				details: {ruleId: CAMPAIGN_CONTENT_RULE_IDS.sources},
			});
		}
	}
	for (const species of contentPolicy.species) {
		if (!canonicalizeCampaignSpeciesUid(species, {
			knownSpecies: contentCatalog.species,
			knownSources: contentCatalog.sources,
		})) {
			throw new HubStoreError("RULES_PARAMETER_INVALID", `Allowed species contains an unavailable species identity.`, {
				details: {ruleId: CAMPAIGN_CONTENT_RULE_IDS.species},
			});
		}
	}
	return contentPolicy;
}

export function assertCampaignContentPolicyVersion ({contentPolicy, activeRulesVersionId, rulesVersionId}) {
	if (!isCampaignContentPolicyRestrictive(contentPolicy)) return;
	if (rulesVersionId === activeRulesVersionId) return;
	throw new HubStoreError("RULES_VERSION_STALE", `Campaign content policy changed before this character update.`, {
		status: 409,
		details: {activeRulesVersionId},
	});
}

export function assertCampaignItemCampaignContentAdmission ({
	contentPolicy,
	item,
	contentCatalog,
	rulesVersionId,
	activeRulesVersionId,
}) {
	assertCampaignContentPolicyVersion({contentPolicy, activeRulesVersionId, rulesVersionId});
	const report = evaluateCampaignContentEntity({
		contentPolicy,
		entity: item,
		kind: "item",
		availableSources: contentCatalog.sources,
		sourceEditions: contentCatalog.sourceEditions,
	});
	if (!report.isAllowed) {
		throw new HubStoreError("CONTENT_POLICY_VIOLATION", `This item is not allowed by the active campaign policy.`, {
			status: 409,
			details: {report},
		});
	}
	return report;
}

export function assertNewCharacterCampaignContent ({
	contentPolicy,
	character,
	contentCatalog,
	rulesVersionId,
}) {
	const report = getCharacterCampaignContentMutationCompliance({
		contentPolicy,
		before: {},
		after: character,
		availableSources: contentCatalog.sources,
		availableSpecies: contentCatalog.species,
		sourceEditions: contentCatalog.sourceEditions,
		rulesVersionId,
	});
	assertContentReport(report);
	return report;
}

export function assertCharacterCampaignContentMutation ({
	contentPolicy,
	before,
	after,
	contentCatalog,
	rulesVersionId,
}) {
	const report = getCharacterCampaignContentMutationCompliance({
		contentPolicy,
		before,
		after,
		availableSources: contentCatalog.sources,
		availableSpecies: contentCatalog.species,
		sourceEditions: contentCatalog.sourceEditions,
		rulesVersionId,
	});
	assertContentReport(report);
	return report;
}

export function getLegacyCharacterCampaignContentReport ({
	contentPolicy,
	character,
	contentCatalog,
	rulesVersionId,
}) {
	return getCharacterCampaignContentCompliance({
		contentPolicy,
		character,
		availableSources: contentCatalog.sources,
		availableSpecies: contentCatalog.species,
		sourceEditions: contentCatalog.sourceEditions,
		rulesVersionId,
	});
}

function assertContentReport (report) {
	if (!report.total) return;
	throw new HubStoreError("CONTENT_POLICY_VIOLATION", `This update adds content that is not allowed by the active campaign policy.`, {
		status: 409,
		details: {report},
	});
}
