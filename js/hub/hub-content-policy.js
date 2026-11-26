export const CAMPAIGN_CONTENT_POLICY_VERSION = 1;

export const CAMPAIGN_CONTENT_RULE_IDS = Object.freeze({
	sources: "content.sources.allowed",
	species: "content.species.allowed",
	editions: "content.editions.allowed",
});

export const CAMPAIGN_CONTENT_EDITIONS = Object.freeze(["2014", "2024"]);

const _SOURCE_ALIASES = Object.freeze({
	PHB14: "PHB",
	PHB2014: "PHB",
	DMG14: "DMG",
	DMG2014: "DMG",
	MM14: "MM",
	MM2014: "MM",
	PHB24: "XPHB",
	PHB2024: "XPHB",
	DMG24: "XDMG",
	DMG2024: "XDMG",
	MM24: "XMM",
	MM2024: "XMM",
	MM2025: "XMM",
	TGTT24: "TGTT-2024",
	TGTT2024: "TGTT-2024",
	TGTT14: "TGTT-2014",
	TGTT2014: "TGTT-2014",
});

const _SOURCE_EDITIONS = Object.freeze({
	PHB: "2014",
	DMG: "2014",
	MM: "2014",
	XPHB: "2024",
	XDMG: "2024",
	XMM: "2024",
	TGTT: "2024",
	"TGTT-2014": "2014",
	"TGTT-2024": "2024",
});

const _KIND_ORDER = Object.freeze([
	"species",
	"class",
	"subclass",
	"background",
	"feat",
	"optionalFeature",
	"spell",
	"item",
	"content",
]);

function copy (value) {
	return value == null ? value : structuredClone(value);
}

function getSelection (policy, ruleId) {
	return policy?.rules?.find(rule => rule?.id === ruleId) || null;
}

function normalizeComparable (value) {
	return `${value || ""}`.trim().toLowerCase();
}

function getKnownCanonical (value, knownValues) {
	if (!knownValues) return value;
	const map = knownValues instanceof Map
		? knownValues
		: new Map([...knownValues].map(it => [normalizeComparable(it), it]));
	return map.get(normalizeComparable(value)) || null;
}

export function canonicalizeCampaignSourceId (value, {knownSources = null} = {}) {
	if (typeof value !== "string") return null;
	const trimmed = value.trim();
	if (!trimmed || trimmed.length > 64 || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(trimmed)) return null;
	const aliasKey = trimmed.replaceAll(/[-_.\s]/g, "").toUpperCase();
	const aliased = _SOURCE_ALIASES[aliasKey] || trimmed;
	return getKnownCanonical(aliased, knownSources) || (knownSources ? null : aliased);
}

export function canonicalizeCampaignSpeciesUid (value, {knownSpecies = null, knownSources = null} = {}) {
	if (typeof value !== "string" || value.length > 180) return null;
	const parts = value.split("|");
	if (parts.length !== 2) return null;
	const name = parts[0].trim();
	const source = canonicalizeCampaignSourceId(parts[1], {knownSources});
	// eslint-disable-next-line no-control-regex
	if (!name || name.length > 120 || /[\u0000-\u001f<>|]/.test(name) || !source) return null;
	const uid = `${name}|${source}`;
	return getKnownCanonical(uid, knownSpecies) || (knownSpecies ? null : uid);
}

export function getCampaignEntityEdition (entity, {sourceEditions = null} = {}) {
	if (!entity || typeof entity !== "object") return null;
	const source = canonicalizeCampaignSourceId(entity.source);
	const sourceEdition = sourceEditions instanceof Map
		? sourceEditions.get(source)
		: sourceEditions?.[source];
	const authoritativeEdition = sourceEdition || _SOURCE_EDITIONS[source] || null;
	const declaredEdition = entity.edition === "classic" || entity.edition === "2014"
		? "2014"
		: entity.edition === "one" || entity.edition === "2024"
			? "2024"
			: null;
	if (entity.edition != null && !declaredEdition) return null;
	if (authoritativeEdition && declaredEdition && authoritativeEdition !== declaredEdition) return null;
	return authoritativeEdition || declaredEdition;
}

export function getCampaignEntityUid (entity) {
	if (!entity || typeof entity !== "object") return null;
	const name = typeof entity.name === "string" ? entity.name.trim() : "";
	const source = canonicalizeCampaignSourceId(entity.source);
	// eslint-disable-next-line no-control-regex
	if (!name || name.length > 200 || /[\u0000-\u001f<>|]/.test(name) || !source) return null;
	return `${name}|${source}`;
}

export function getCampaignSpeciesUid (entity, {knownSpecies = null} = {}) {
	if (!entity || typeof entity !== "object") return null;
	const name = typeof entity.name === "string" ? entity.name.trim() : "";
	const baseName = typeof entity._baseName === "string" ? entity._baseName.trim() : "";
	const source = canonicalizeCampaignSourceId(entity._baseSource || entity.source);
	if (!name || !source) return null;
	const candidates = [];
	if (baseName) {
		const mergedName = name === baseName
			? `${baseName} (Base)`
			: name.startsWith(`${baseName} (`) ? name : `${baseName} (${name})`;
		candidates.push(`${mergedName}|${source}`);
	}
	if (entity._isBaseRace) candidates.push(`${entity._rawName || name} (Base)|${source}`);
	candidates.push(`${name}|${source}`);
	if (knownSpecies) {
		for (const candidate of candidates) {
			const canonical = getKnownCanonical(candidate, knownSpecies);
			if (canonical) return canonical;
		}
	}
	return candidates[0];
}

export function inferCampaignContentKind (entity, fallback = "content") {
	const prop = `${entity?.__prop || ""}`.toLowerCase();
	if (prop === "race" || prop === "subrace" || entity?._baseName || entity?._isSubRace) return "species";
	if (prop === "class") return "class";
	if (prop === "subclass") return "subclass";
	if (prop === "background") return "background";
	if (prop === "feat") return "feat";
	if (prop === "spell") return "spell";
	if (prop === "item") return "item";
	return fallback;
}

export function getCampaignContentPolicy (policy) {
	if (policy?.version === CAMPAIGN_CONTENT_POLICY_VERSION && Array.isArray(policy.sources) && Array.isArray(policy.species) && Array.isArray(policy.editions)) {
		return copy(policy);
	}
	if (policy?.contentPolicy?.version === CAMPAIGN_CONTENT_POLICY_VERSION) return copy(policy.contentPolicy);
	const sources = getSelection(policy, CAMPAIGN_CONTENT_RULE_IDS.sources)?.parameters?.sources || [];
	const species = getSelection(policy, CAMPAIGN_CONTENT_RULE_IDS.species)?.parameters?.species || [];
	const editions = getSelection(policy, CAMPAIGN_CONTENT_RULE_IDS.editions)?.parameters?.editions || CAMPAIGN_CONTENT_EDITIONS;
	return {
		version: CAMPAIGN_CONTENT_POLICY_VERSION,
		sources: [...sources],
		species: [...species],
		editions: [...editions],
	};
}

export function isCampaignContentPolicyRestrictive (policy) {
	const normalized = getCampaignContentPolicy(policy);
	return !!normalized.sources.length
		|| !!normalized.species.length
		|| normalized.editions.length !== CAMPAIGN_CONTENT_EDITIONS.length;
}

export const CAMPAIGN_PLAYER_AUTHORED_SOURCE = "Custom";
const _PLAYER_AUTHORED_KINDS = new Set(["item", "background"]);

/**
 * Player-authored custom items and backgrounds (the Character Sheet's custom-item and custom-background builders)
 * carry `source: "Custom"` and `_isCustom: true`. They are not book or brew content, so the site/brew source
 * catalog cannot govern them. The exemption is deliberately narrow: every other kind, and any custom-flagged
 * entity claiming a real source, still goes through the full catalog and policy checks.
 */
export function isCampaignPlayerAuthoredContent (entity, kind) {
	return _PLAYER_AUTHORED_KINDS.has(kind)
		&& entity?._isCustom === true
		&& typeof entity.source === "string"
		&& entity.source.trim() === CAMPAIGN_PLAYER_AUTHORED_SOURCE;
}

export function evaluateCampaignContentEntity ({
	contentPolicy,
	entity,
	kind = null,
	availableSources = null,
	availableSpecies = null,
	sourceEditions = null,
}) {
	const policy = getCampaignContentPolicy({contentPolicy});
	const resolvedKind = kind || inferCampaignContentKind(entity);
	if (isCampaignPlayerAuthoredContent(entity, resolvedKind)) {
		return {
			isAllowed: true,
			entity: {
				uid: getCampaignEntityUid(entity),
				source: CAMPAIGN_PLAYER_AUTHORED_SOURCE,
				edition: getCampaignEntityEdition(entity),
				kind: resolvedKind,
			},
			violations: [],
		};
	}
	const rawSource = canonicalizeCampaignSourceId(resolvedKind === "species" ? entity?._baseSource || entity?.source : entity?.source);
	const source = getKnownCanonical(rawSource, availableSources) || rawSource;
	const normalizedEntity = resolvedKind === "species"
		? {...entity, source, _baseSource: source}
		: {...entity, source};
	const uid = resolvedKind === "species"
		? getCampaignSpeciesUid(normalizedEntity, {knownSpecies: availableSpecies})
		: getCampaignEntityUid(normalizedEntity);
	const edition = getCampaignEntityEdition(
		normalizedEntity,
		{sourceEditions},
	);
	const violations = [];

	if (!uid || !source) {
		violations.push({ruleId: CAMPAIGN_CONTENT_RULE_IDS.sources, code: "CONTENT_ID_INVALID"});
	} else if (availableSources && !getKnownCanonical(source, availableSources)) {
		violations.push({ruleId: CAMPAIGN_CONTENT_RULE_IDS.sources, code: "CONTENT_SOURCE_UNKNOWN"});
	} else if (policy.sources.length && !policy.sources.some(it => normalizeComparable(it) === normalizeComparable(source))) {
		violations.push({ruleId: CAMPAIGN_CONTENT_RULE_IDS.sources, code: "CONTENT_SOURCE_NOT_ALLOWED"});
	}

	if (!edition) {
		violations.push({ruleId: CAMPAIGN_CONTENT_RULE_IDS.editions, code: "CONTENT_EDITION_UNKNOWN"});
	} else if (!policy.editions.includes(edition)) {
		violations.push({ruleId: CAMPAIGN_CONTENT_RULE_IDS.editions, code: "CONTENT_EDITION_NOT_ALLOWED"});
	}

	if (resolvedKind === "species" && uid) {
		if (availableSpecies && !getKnownCanonical(uid, availableSpecies)) {
			violations.push({ruleId: CAMPAIGN_CONTENT_RULE_IDS.species, code: "CONTENT_SPECIES_UNKNOWN"});
		} else if (policy.species.length && !policy.species.some(it => normalizeComparable(it) === normalizeComparable(uid))) {
			violations.push({ruleId: CAMPAIGN_CONTENT_RULE_IDS.species, code: "CONTENT_SPECIES_NOT_ALLOWED"});
		}
	}

	return {
		isAllowed: !violations.length,
		entity: {uid, source, edition, kind: resolvedKind},
		violations,
	};
}

export function filterCampaignContentEntities ({
	contentPolicy,
	entities,
	kind = null,
	availableSources = null,
	availableSpecies = null,
	sourceEditions = null,
}) {
	if (!contentPolicy || !Array.isArray(entities)) return entities;
	const knownSources = availableSources && !(availableSources instanceof Map)
		? new Map([...availableSources].map(it => [normalizeComparable(it), it]))
		: availableSources;
	const knownSpecies = availableSpecies && !(availableSpecies instanceof Map)
		? new Map([...availableSpecies].map(it => [normalizeComparable(it), it]))
		: availableSpecies;
	return entities.filter(entity => evaluateCampaignContentEntity({
		contentPolicy,
		entity,
		kind: kind || inferCampaignContentKind(entity),
		availableSources: knownSources,
		availableSpecies: knownSpecies,
		sourceEditions,
	}).isAllowed);
}

function getSpellProvenance (spell, fallback = "user_choice") {
	if (
		spell?.alwaysPrepared
		|| spell?.atWill
		|| spell?.uses
		|| (spell?.sourceFeature && !/^(?:spells known|spells prepared)$/i.test(spell.sourceFeature))
	) return "intrinsic_grant";
	return fallback;
}

function getFeatureProvenance (feature) {
	const featureType = normalizeComparable(feature?.featureType);
	if (featureType === "optional feature") return "user_choice";
	if (["class", "subclass", "species", "race", "background"].includes(featureType)) return "derived_feature";
	return "user_choice";
}

export function extractCharacterCampaignContent (character) {
	const out = [];
	const add = (entity, kind, provenance = "user_choice") => {
		const uid = getCampaignEntityUid(entity);
		if (!entity) return;
		out.push({entity, kind, provenance, uid});
	};
	const addAll = (entities, kind, fnProvenance = null) => {
		for (const entity of Array.isArray(entities) ? entities : []) {
			add(entity, kind, fnProvenance ? fnProvenance(entity) : "user_choice");
		}
	};

	add(character?.race, "species");
	add(character?.subrace, "species");
	add(character?.background, "background");
	for (const cls of character?.classes || []) {
		add(cls, "class");
		add(cls?.subclass, "subclass");
	}
	addAll(character?.feats, "feat");
	for (const feature of character?.features || []) {
		if (typeof feature?.source !== "string" || !feature.source.trim()) continue;
		add(
			feature,
			normalizeComparable(feature.featureType) === "optional feature" ? "optionalFeature" : "content",
			getFeatureProvenance(feature),
		);
	}
	for (const row of character?.inventory || []) add(row?.item, "item");

	const spellcasting = character?.spellcasting || {};
	addAll(spellcasting.spellsKnown, "spell", spell => getSpellProvenance(spell));
	addAll(spellcasting.cantripsKnown, "spell", spell => getSpellProvenance(spell));
	addAll(spellcasting.innateSpells, "spell", () => "intrinsic_grant");
	addAll(spellcasting.spellMasterySpells, "spell");
	addAll(spellcasting.signatureSpells, "spell");
	addAll(spellcasting.scribingSpellbook, "spell");
	return out;
}

function isSameEntityIdentity (a, b) {
	return normalizeComparable(a?.name) === normalizeComparable(b?.name)
		&& normalizeComparable(a?._baseName) === normalizeComparable(b?._baseName)
		&& normalizeComparable(a?._baseSource || a?.source) === normalizeComparable(b?._baseSource || b?.source);
}

function isStableDerivedFeatureGrant ({feature, before, after}) {
	if (getFeatureProvenance(feature) !== "derived_feature") return false;
	const source = normalizeComparable(feature.source);
	const featureType = normalizeComparable(feature.featureType);
	if (featureType === "class") {
		return (before?.classes || []).some(clsBefore => (after?.classes || []).some(clsAfter =>
			isSameEntityIdentity(clsBefore, clsAfter)
			&& normalizeComparable(clsBefore.source) === source
			&& Number(clsBefore.level || 0) === Number(clsAfter.level || 0),
		));
	}
	if (featureType === "subclass") {
		return (before?.classes || []).some(clsBefore => (after?.classes || []).some(clsAfter =>
			isSameEntityIdentity(clsBefore, clsAfter)
			&& isSameEntityIdentity(clsBefore.subclass, clsAfter.subclass)
			&& normalizeComparable(clsBefore.subclass?.source) === source
			&& Number(clsBefore.level || 0) === Number(clsAfter.level || 0),
		));
	}
	if (featureType === "species" || featureType === "race") {
		return [before?.race, before?.subrace].filter(Boolean).some(rootBefore =>
			[after?.race, after?.subrace].filter(Boolean).some(rootAfter =>
				isSameEntityIdentity(rootBefore, rootAfter)
				&& normalizeComparable(rootBefore._baseSource || rootBefore.source) === source,
			),
		);
	}
	if (featureType === "background") {
		return isSameEntityIdentity(before?.background, after?.background)
			&& normalizeComparable(before?.background?.source) === source;
	}
	return false;
}

function getContentCountKey ({entry, result}) {
	const entity = entry.entity || {};
	const invalidUid = [
		entity.name,
		entity.source,
		entity._baseName,
		entity._baseSource,
	].map(normalizeComparable).join("|");
	const edition = result.entity.edition || `invalid:${normalizeComparable(entity.edition)}`;
	return [
		entry.kind,
		normalizeComparable(result.entity.uid) || `invalid:${invalidUid}`,
		normalizeComparable(result.entity.source) || `invalid:${normalizeComparable(entity.source)}`,
		edition,
	].join("\u0000");
}

function sortFindings (findings) {
	return findings.sort((a, b) => {
		const kindDiff = _KIND_ORDER.indexOf(a.entity.kind) - _KIND_ORDER.indexOf(b.entity.kind);
		return kindDiff || `${a.entity.uid}`.localeCompare(`${b.entity.uid}`) || a.code.localeCompare(b.code);
	});
}

function getBoundedReport ({findings, rulesVersionId = null, limit = 10}) {
	const sorted = sortFindings(findings);
	return {
		version: CAMPAIGN_CONTENT_POLICY_VERSION,
		rulesVersionId,
		total: sorted.length,
		findings: sorted.slice(0, limit),
		isTruncated: sorted.length > limit,
	};
}

export function getCharacterCampaignContentCompliance ({
	contentPolicy,
	character,
	availableSources = null,
	availableSpecies = null,
	sourceEditions = null,
	rulesVersionId = null,
	limit = 10,
}) {
	const knownSources = availableSources && !(availableSources instanceof Map)
		? new Map([...availableSources].map(it => [normalizeComparable(it), it]))
		: availableSources;
	const knownSpecies = availableSpecies && !(availableSpecies instanceof Map)
		? new Map([...availableSpecies].map(it => [normalizeComparable(it), it]))
		: availableSpecies;
	const findings = extractCharacterCampaignContent(character).flatMap(entry => {
		const result = evaluateCampaignContentEntity({
			contentPolicy,
			entity: entry.entity,
			kind: entry.kind,
			availableSources: knownSources,
			availableSpecies: knownSpecies,
			sourceEditions,
		});
		return result.violations.map(violation => ({
			...violation,
			entity: result.entity,
			provenance: entry.provenance,
			disposition: "grandfathered",
		}));
	});
	return getBoundedReport({findings, rulesVersionId, limit});
}

export function getCharacterCampaignContentMutationCompliance ({
	contentPolicy,
	before,
	after,
	availableSources = null,
	availableSpecies = null,
	sourceEditions = null,
	rulesVersionId = null,
	limit = 10,
}) {
	const knownSources = availableSources && !(availableSources instanceof Map)
		? new Map([...availableSources].map(it => [normalizeComparable(it), it]))
		: availableSources;
	const knownSpecies = availableSpecies && !(availableSpecies instanceof Map)
		? new Map([...availableSpecies].map(it => [normalizeComparable(it), it]))
		: availableSpecies;
	const beforeCounts = new Map();
	for (const entry of extractCharacterCampaignContent(before)) {
		const result = evaluateCampaignContentEntity({
			contentPolicy,
			entity: entry.entity,
			kind: entry.kind,
			availableSources: knownSources,
			availableSpecies: knownSpecies,
			sourceEditions,
		});
		const key = getContentCountKey({entry, result});
		beforeCounts.set(key, (beforeCounts.get(key) || 0) + 1);
	}
	const seenAfter = new Map();
	const findings = [];
	for (const entry of extractCharacterCampaignContent(after)) {
		const result = evaluateCampaignContentEntity({
			contentPolicy,
			entity: entry.entity,
			kind: entry.kind,
			availableSources: knownSources,
			availableSpecies: knownSpecies,
			sourceEditions,
		});
		const key = getContentCountKey({entry, result});
		const count = (seenAfter.get(key) || 0) + 1;
		seenAfter.set(key, count);
		if (count <= (beforeCounts.get(key) || 0)) continue;
		if (entry.provenance === "derived_feature" && isStableDerivedFeatureGrant({feature: entry.entity, before, after})) continue;
		findings.push(...result.violations.map(violation => ({
			...violation,
			entity: result.entity,
			provenance: entry.provenance,
			disposition: "blocking",
		})));
	}
	return getBoundedReport({findings, rulesVersionId, limit});
}

const _CONTENT_KIND_LABELS = Object.freeze({
	species: "species",
	class: "class",
	subclass: "subclass",
	background: "background",
	feat: "feat",
	optionalFeature: "optional feature",
	spell: "spell",
	item: "item",
	content: "feature",
});
const _CONTENT_MESSAGE_LIMIT = 5;

function getMessageList (items, {overflow = null, conjunction = "and"} = {}) {
	const parts = overflow ? [...items, overflow] : [...items];
	if (parts.length <= 1) return parts.join("");
	if (parts.length === 2) return `${parts[0]} ${conjunction} ${parts[1]}`;
	return `${parts.slice(0, -1).join(", ")}, ${conjunction} ${parts.at(-1)}`;
}

function getMessageOverflow ({hiddenCount, isTruncated}) {
	if (isTruncated) return "more";
	return hiddenCount > 0 ? `${hiddenCount} more` : null;
}

function getBoundedMessageList (values, {isTruncated = false, conjunction = "and"} = {}) {
	const shown = values.slice(0, _CONTENT_MESSAGE_LIMIT);
	return {
		text: getMessageList(shown, {
			overflow: getMessageOverflow({hiddenCount: values.length - shown.length, isTruncated}),
			conjunction,
		}),
		isPlural: shown.length > 1 || values.length > shown.length || isTruncated,
	};
}

function getContentFindingLabel (entity) {
	const kind = _CONTENT_KIND_LABELS[entity?.kind] || "feature";
	const uid = typeof entity?.uid === "string" ? entity.uid : "";
	const separatorIx = uid.lastIndexOf("|");
	const name = separatorIx > 0 ? uid.slice(0, separatorIx) : uid;
	const source = typeof entity?.source === "string" && entity.source
		? entity.source
		: separatorIx > 0 ? uid.slice(separatorIx + 1) : "";
	if (!name || !source) return `${/^[aeiou]/i.test(kind) ? "an" : "a"} ${kind} without a recognizable name or source`;
	return `${kind} ${name} (${source})`;
}

/**
 * Client pre-flight for adding a new character to a campaign: the same mutation-compliance evaluation the server's
 * `assertNewCharacterCampaignContent` runs on create, against the campaign context the browser already holds. The
 * server stays authoritative; this only lets the player see blocking content before committing.
 * @param {object} options
 * @param {object} options.character The character data exactly as it would be submitted.
 * @param {?object} options.context The campaign context (`rulesVersion` and `contentCatalog`).
 * @returns {{version: number, rulesVersionId: ?string, total: number, findings: object[], isTruncated: boolean}}
 */
export function getCampaignCharacterPreflightReport ({character, context}) {
	const contentCatalog = context?.contentCatalog || {};
	return getCharacterCampaignContentMutationCompliance({
		contentPolicy: getCampaignContentPolicy(context?.rulesVersion?.contentPolicy),
		before: {},
		after: character,
		availableSources: contentCatalog.sources ?? null,
		availableSpecies: contentCatalog.species ?? null,
		sourceEditions: contentCatalog.sourceEditions ?? null,
		rulesVersionId: context?.rulesVersion?.id ?? null,
	});
}

/**
 * A player-facing explanation of a CONTENT_POLICY_VIOLATION `details.report`: which of the requester's own
 * submitted entities are blocking (bounded) and what to do about each kind of finding. The report only ever
 * describes content the requester sent, so naming it reveals no campaign state beyond what the rejection implies.
 * Campaign homebrew is managed in the campaign page's Campaign content panel, so the advice names it; a DM or
 * co-DM (`isManager`) is told to act there, everyone else to ask their DM.
 * @param {?object} report The bounded report from `details.report`.
 * @param {object} [options]
 * @param {boolean} [options.isManager] Whether the reader can manage the campaign's homebrew and rules.
 * @returns {?string} `null` when the report has no usable findings.
 */
export function getCampaignContentViolationMessage (report, {isManager = false} = {}) {
	const findings = Array.isArray(report?.findings)
		? report.findings.filter(finding => finding && typeof finding === "object" && typeof finding.code === "string")
		: [];
	if (!findings.length) return null;
	const isTruncated = report.isTruncated === true;

	const entities = new Map();
	for (const finding of findings) {
		const entity = finding.entity && typeof finding.entity === "object" ? finding.entity : {};
		const key = [entity.kind, entity.uid, entity.source].join("\u0000");
		if (!entities.has(key)) entities.set(key, {entity, label: getContentFindingLabel(entity), codes: new Set()});
		entities.get(key).codes.add(finding.code);
	}
	const entries = [...entities.values()];

	const unknownSources = new Set();
	const unclearEditions = [];
	const notAllowed = {sources: new Set(), editions: new Set(), species: []};
	let hasInvalidId = false;
	for (const {entity, label, codes} of entries) {
		const source = typeof entity.source === "string" && entity.source ? entity.source : null;
		if (codes.has("CONTENT_ID_INVALID") || !source) hasInvalidId = true;
		else if (codes.has("CONTENT_SOURCE_UNKNOWN") || codes.has("CONTENT_SPECIES_UNKNOWN")) unknownSources.add(source);
		else if (codes.has("CONTENT_EDITION_UNKNOWN")) unclearEditions.push(label);
		if (codes.has("CONTENT_SOURCE_NOT_ALLOWED") && source) notAllowed.sources.add(source);
		if (codes.has("CONTENT_EDITION_NOT_ALLOWED") && entity.edition) notAllowed.editions.add(entity.edition);
		if (codes.has("CONTENT_SPECIES_NOT_ALLOWED")) notAllowed.species.push(label);
	}

	const sentences = [
		`The campaign can't accept some of this character's content: ${getBoundedMessageList(entries.map(it => it.label), {isTruncated}).text}.`,
	];
	if (unknownSources.size) {
		const {text, isPlural} = getBoundedMessageList([...unknownSources], {isTruncated});
		const pronoun = isPlural ? "them" : "it";
		sentences.push(`This campaign has no content from ${text}: ${isManager ? "add" : "ask your DM to add"} the homebrew that provides ${pronoun} in Campaign content, or remove or replace that content.`);
	}
	if (unclearEditions.length) {
		sentences.push(`The campaign can't tell which edition ${getBoundedMessageList(unclearEditions).text} belongs to: remove it or re-add it from its source.`);
	}
	const disallowed = [
		...[...notAllowed.sources].map(source => `source ${source}`),
		...[...notAllowed.editions].map(edition => `the ${edition} edition`),
		...notAllowed.species.map(label => label),
	];
	if (disallowed.length) {
		sentences.push(`The campaign rules don't allow ${getBoundedMessageList(disallowed, {conjunction: "or"}).text}: ${isManager ? "allow it in the campaign rules" : "ask the DM to allow it"}, or replace that content.`);
	}
	if (hasInvalidId) sentences.push("Remove or re-add content without a recognizable name or source.");
	return sentences.join(" ");
}

export const CAMPAIGN_CONTENT_PANEL_ANCHOR = "campaign-homebrew";

/**
 * Where a content rejection sends the reader: the campaign page's Campaign content panel.
 * @param {?string} campaignId
 * @returns {?string} A page-relative href, or `null` without a campaign.
 */
export function getCampaignContentPanelHref (campaignId) {
	if (typeof campaignId !== "string" || !campaignId) return null;
	return `campaign.html?id=${encodeURIComponent(campaignId)}#${CAMPAIGN_CONTENT_PANEL_ANCHOR}`;
}
