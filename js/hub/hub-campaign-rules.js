import {HUB_CAPABILITY_CAMPAIGN_RULES_POLICY} from "./hub-capabilities.js";
import {
	CAMPAIGN_CONTENT_EDITIONS,
	CAMPAIGN_CONTENT_RULE_IDS,
	canonicalizeCampaignSourceId,
	canonicalizeCampaignSpeciesUid,
	getCampaignContentPolicy,
} from "./hub-content-policy.js";

export const CAMPAIGN_RULES_POLICY_CAPABILITY = HUB_CAPABILITY_CAMPAIGN_RULES_POLICY;
export const CAMPAIGN_RULES_POLICY_SCHEMA_VERSION = 2;
/** Catalog 1: the original ten rules. A policy that stores no newer rule stays byte-identical catalog 1. */
export const CAMPAIGN_RULES_LEGACY_CATALOG_VERSION = 1;
/**
 * Newest catalog. Catalog 2 is catalog 1 plus two optional rules: `peer-targeting.enabled` (default On) and ADR
 * 0021's `inventory.stash.self-service-withdrawals` (default Off). Optional rules are stored only while they differ
 * from their default, and a policy is stamped with catalog 2 only while it stores at least one of them, so every
 * other policy stays byte-identical catalog 1 for older servers and clients.
 */
export const CAMPAIGN_RULES_CATALOG_VERSION = 2;
/** ADR 0021 name for the catalog that defines the stash custody rule: the same unified catalog 2. */
export const CAMPAIGN_RULES_INVENTORY_CATALOG_VERSION = CAMPAIGN_RULES_CATALOG_VERSION;
export const SUPPORTED_CAMPAIGN_RULES_CATALOG_VERSIONS = Object.freeze([
	CAMPAIGN_RULES_LEGACY_CATALOG_VERSION,
	CAMPAIGN_RULES_CATALOG_VERSION,
]);
export const CAMPAIGN_RULES_SUPPORTED_CATALOG_VERSIONS = SUPPORTED_CAMPAIGN_RULES_CATALOG_VERSIONS;
export const CAMPAIGN_STASH_SELF_SERVICE_RULE_ID = "inventory.stash.self-service-withdrawals";
export const CAMPAIGN_PEER_TARGETING_RULE_ID = "peer-targeting.enabled";
/** Optional schema-1 settings key. Stored only as `false`; absent means the legacy default (targeting on). */
export const CAMPAIGN_PEER_TARGETING_LEGACY_KEY = "peerTargeting";

export const DEFAULT_CAMPAIGN_SETTINGS = Object.freeze({
	enableTgtt: true,
	exhaustionRules: "thelemar",
	thelemar_carryWeight: true,
	thelemar_encumbranceTiers: true,
	thelemar_jumping: true,
	thelemar_linguisticsBonus: true,
	thelemar_criticalRolls: true,
});

/** Settings which only take effect while the TGTT master toggle (`enableTgtt`) is on. */
export const TGTT_SUBRULE_SETTING_KEYS = Object.freeze([
	"thelemar_carryWeight",
	"thelemar_encumbranceTiers",
	"thelemar_jumping",
	"thelemar_linguisticsBonus",
	"thelemar_criticalRolls",
]);

export const EXHAUSTION_RULE_SYSTEMS = Object.freeze(["thelemar", "2024", "2014"]);

/**
 * What a settings object that LACKS a TGTT sub-rule key plays as (D0-F4). This is the gate default,
 * not the new-object default: new campaigns (`DEFAULT_CAMPAIGN_SETTINGS`), new characters and new
 * Party Tracker workspaces all write every key explicitly. Encumbrance tiers are opt-out (a missing
 * key means on); the other sub-rules are opt-in (a missing key means off). These are the values the
 * Character Sheet — the authority the server projection runs — has always played.
 */
export const TGTT_SUBRULE_MISSING_DEFAULTS = Object.freeze({
	thelemar_carryWeight: false,
	thelemar_encumbranceTiers: true,
	thelemar_jumping: false,
	thelemar_linguisticsBonus: false,
	thelemar_criticalRolls: false,
});

/**
 * Whether the TGTT master toggle is on. Every gate passes `isMissingMasterOn: true`: a missing master
 * (`enableTgtt` undefined/null) counts as on everywhere (D0-F4). The parameter default stays `false`
 * so the decision is visible at each call site; campaign overlays always carry an explicit boolean.
 */
export function isTgttMasterEnabled (settings, {isMissingMasterOn = false} = {}) {
	const value = settings?.enableTgtt;
	if (value == null) return isMissingMasterOn;
	return !!value;
}

/**
 * A sub-rule's configured value, ignoring the master: the stored value, or its
 * `TGTT_SUBRULE_MISSING_DEFAULTS` entry when the key is missing. Settings editors show this.
 * @returns {boolean} `false` for a key that is not a TGTT sub-rule.
 */
export function getTgttSubruleSetting (settings, settingKey) {
	if (!TGTT_SUBRULE_SETTING_KEYS.includes(settingKey)) return false;
	const value = settings?.[settingKey];
	if (value == null) return TGTT_SUBRULE_MISSING_DEFAULTS[settingKey];
	return !!value;
}

/** Whether a TGTT subrule is in effect: its own (defaulted) toggle and the master toggle must both be on. */
export function isTgttSubruleEffective (settings, settingKey, {isMissingMasterOn = false} = {}) {
	if (!TGTT_SUBRULE_SETTING_KEYS.includes(settingKey)) return false;
	return isTgttMasterEnabled(settings, {isMissingMasterOn}) && getTgttSubruleSetting(settings, settingKey);
}

/**
 * Map an exhaustion setting onto the catalog domain; `null` for anything else. Legacy spellings of
 * 2014: `standard` (old Party Tracker workspaces) and `classic` (the old PDF export default).
 */
export function normalizeExhaustionRulesSetting (value) {
	if (value === "standard" || value === "classic") return "2014";
	return EXHAUSTION_RULE_SYSTEMS.includes(value) ? value : null;
}

const CONTENT_RULE_IDS = Object.freeze([
	CAMPAIGN_CONTENT_RULE_IDS.sources,
	CAMPAIGN_CONTENT_RULE_IDS.species,
	CAMPAIGN_CONTENT_RULE_IDS.editions,
]);

const SUPPORTED_RULE_IDS = Object.freeze([
	...CONTENT_RULE_IDS,
	"tgtt.enabled",
	"rules.exhaustion.system",
	"tgtt.carry-weight",
	"tgtt.encumbrance-tiers",
	"tgtt.jumping",
	"tgtt.linguistics-bonus",
	"tgtt.critical-rolls",
]);

const REQUIRED_HISTORICAL_RULE_IDS = Object.freeze(SUPPORTED_RULE_IDS.filter(id => !id.startsWith("content.")));

const ENFORCED_RULE_IDS = new Set([
	...CONTENT_RULE_IDS,
	"tgtt.carry-weight",
	"tgtt.encumbrance-tiers",
]);

/** Rules that are optional in a stored policy: absent means their default, and the default is never stored. */
const OPTIONAL_RULE_IDS = new Set([CAMPAIGN_PEER_TARGETING_RULE_ID, CAMPAIGN_STASH_SELF_SERVICE_RULE_ID]);
/** The first catalog defining each rule added after catalog 1; every other rule is a catalog-1 rule. */
const RULE_MIN_CATALOG_VERSION = Object.freeze({
	[CAMPAIGN_PEER_TARGETING_RULE_ID]: CAMPAIGN_RULES_CATALOG_VERSION,
	[CAMPAIGN_STASH_SELF_SERVICE_RULE_ID]: CAMPAIGN_RULES_CATALOG_VERSION,
});

const HISTORICAL_ADVISORY_RULE_IDS = new Set([
	"tgtt.carry-weight",
	"tgtt.encumbrance-tiers",
]);

const SURFACES_TGTT_ENFORCED = Object.freeze({
	characterOpen: "implemented",
	builder: "planned",
	levelUp: "planned",
	quickBuild: "planned",
	respec: "planned",
	contentFilter: "planned",
	characterWrite: "implemented",
	hubAdmin: "implemented",
});

const SURFACES_TGTT_ADVISORY = Object.freeze({
	characterOpen: "implemented",
	builder: "planned",
	levelUp: "planned",
	quickBuild: "planned",
	respec: "planned",
	contentFilter: "planned",
	characterWrite: "implemented",
	hubAdmin: "implemented",
});

const SURFACES_TGTT_MASTER = Object.freeze({
	characterOpen: "implemented",
	builder: "implemented",
	levelUp: "implemented",
	quickBuild: "implemented",
	respec: "implemented",
	contentFilter: "implemented",
	characterWrite: "implemented",
	hubAdmin: "implemented",
});

// Peer targeting has nothing to enforce on character-building surfaces; the Hub server enforces it on peer
// source-cost and multi-target operations, and the Character Sheet stops offering new targeting.
const SURFACES_PEER_TARGETING = Object.freeze({
	characterOpen: "implemented",
	builder: "implemented",
	levelUp: "implemented",
	quickBuild: "implemented",
	respec: "implemented",
	contentFilter: "implemented",
	characterWrite: "implemented",
	hubAdmin: "implemented",
});

const SURFACES_CONTENT = Object.freeze({
	characterOpen: "implemented",
	builder: "implemented",
	levelUp: "implemented",
	quickBuild: "implemented",
	respec: "implemented",
	contentFilter: "implemented",
	characterWrite: "implemented",
	hubAdmin: "implemented",
});

/**
 * @typedef {"content"|"core"|"thelemar"|"play"} CampaignRuleCategory
 * @typedef {"implemented_enforced"|"implemented_advisory"|"informational_planned"|"unavailable"} CampaignRuleLifecycle
 * @typedef {"boolean"|"enum"|"string_list"|"uid_list"} CampaignRuleParameterType
 * @typedef {{
 *   id: string,
 *   ruleSchemaVersion: number,
 *   category: CampaignRuleCategory,
 *   applicability: {editions: string[], scope: "campaign"},
 *   title: string,
 *   summary: string,
 *   details: string,
 *   lifecycle: CampaignRuleLifecycle,
 *   supportLabel: string,
 *   isSelectable: boolean,
 *   parameter: {
 *     key: string,
 *     type: CampaignRuleParameterType,
 *     label: string,
 *     default: unknown,
 *     options?: {value: string, label: string}[],
 *     maxItems?: number,
 *   },
 *   implementationStatus: Record<string, "planned"|"advisory"|"implemented"|"retired">,
 *   compatibility: {requires: {id: string, parameter: string, equals: unknown, when?: {parameter: string, equals: unknown}}[], conflicts: string[]},
 * }} CampaignRuleDefinition
 */

/** @type {ReadonlyArray<Readonly<CampaignRuleDefinition>>} */
export const CAMPAIGN_RULES_CATALOG = Object.freeze([
	{
		id: "content.sources.allowed",
		ruleSchemaVersion: 1,
		category: "content",
		applicability: {editions: ["2014", "2024"], scope: "campaign"},
		title: "Allowed sources",
		summary: "Limit new campaign choices to named books and campaign sources.",
		details: "Only new choices are blocked. Existing content remains usable and is reported as grandfathered. Leave the list empty to allow every available site or campaign source.",
		lifecycle: "implemented_enforced",
		supportLabel: "Enforced",
		isSelectable: true,
		parameter: {key: "sources", type: "string_list", label: "Source IDs", default: [], maxItems: 100},
		implementationStatus: SURFACES_CONTENT,
		compatibility: {requires: [], conflicts: []},
	},
	{
		id: "content.species.allowed",
		ruleSchemaVersion: 1,
		category: "content",
		applicability: {editions: ["2014", "2024"], scope: "campaign"},
		title: "Allowed species",
		summary: "Limit new characters to selected species and source identities.",
		details: "Use canonical name|source identities, including each subrace or variant separately. Existing characters remain playable. Leave empty to allow every available species.",
		lifecycle: "implemented_enforced",
		supportLabel: "Enforced",
		isSelectable: true,
		parameter: {key: "species", type: "uid_list", label: "Species IDs", default: [], maxItems: 100},
		implementationStatus: SURFACES_CONTENT,
		compatibility: {requires: [], conflicts: []},
	},
	{
		id: "content.editions.allowed",
		ruleSchemaVersion: 1,
		category: "content",
		applicability: {editions: ["2014", "2024"], scope: "campaign"},
		title: "Allowed editions",
		summary: "Limit new campaign choices to the 2014 rules, 2024 rules, or both.",
		details: "2014-only permits classic entities, 2024-only permits one-edition entities, and mixed permits both. Existing off-policy choices remain usable.",
		lifecycle: "implemented_enforced",
		supportLabel: "Enforced",
		isSelectable: true,
		parameter: {
			key: "editions",
			type: "string_list",
			label: "Editions",
			default: ["2014", "2024"],
			options: [{value: "2014", label: "2014"}, {value: "2024", label: "2024"}],
			maxItems: 2,
		},
		implementationStatus: SURFACES_CONTENT,
		compatibility: {requires: [], conflicts: []},
	},
	{
		id: "tgtt.enabled",
		ruleSchemaVersion: 1,
		category: "thelemar",
		applicability: {editions: ["2014", "2024"], scope: "campaign"},
		title: "Thelemar rules",
		summary: "Apply the campaign's existing Thelemar settings overlay.",
		details: "The Character Sheet reads this setting without changing a player's personal settings. Downstream choice enforcement is not included.",
		lifecycle: "implemented_advisory",
		supportLabel: "Advisory",
		isSelectable: true,
		parameter: {key: "enabled", type: "boolean", label: "Enable Thelemar rules", default: true},
		implementationStatus: SURFACES_TGTT_MASTER,
		compatibility: {requires: [], conflicts: []},
	},
	{
		id: "rules.exhaustion.system",
		ruleSchemaVersion: 1,
		category: "core",
		applicability: {editions: ["2014", "2024"], scope: "campaign"},
		title: "Exhaustion system",
		summary: "Choose the exhaustion model shown by campaign character tools.",
		details: "This setting projects to the existing Character Sheet exhaustion setting. Campaign character writes that change it or the exhaustion level must name the active policy identity; the server does not range-check the level, which every surface clamps to this system's maximum.",
		lifecycle: "implemented_advisory",
		supportLabel: "Advisory",
		isSelectable: true,
		parameter: {
			key: "system",
			type: "enum",
			label: "Exhaustion model",
			default: "thelemar",
			options: [
				{value: "thelemar", label: "Thelemar"},
				{value: "2024", label: "2024 rules"},
				{value: "2014", label: "2014 rules"},
			],
		},
		implementationStatus: SURFACES_TGTT_ADVISORY,
		compatibility: {
			requires: [{
				id: "tgtt.enabled",
				parameter: "enabled",
				equals: true,
				when: {parameter: "system", equals: "thelemar"},
			}],
			conflicts: [],
		},
	},
	{
		id: "tgtt.carry-weight",
		ruleSchemaVersion: 1,
		category: "thelemar",
		applicability: {editions: ["2014", "2024"], scope: "campaign"},
		title: "Thelemar carry capacity",
		summary: "Use the established Thelemar carry-capacity setting for campaign characters.",
		details: "The Character Sheet and DM projection apply this calculation from the transient campaign overlay; protocol-4 carry writes are fenced to the active policy identity.",
		lifecycle: "implemented_enforced",
		supportLabel: "Enforced",
		isSelectable: true,
		parameter: {key: "enabled", type: "boolean", label: "Enable Thelemar carry capacity", default: true},
		implementationStatus: SURFACES_TGTT_ENFORCED,
		compatibility: {requires: [], conflicts: []},
	},
	{
		id: "tgtt.encumbrance-tiers",
		ruleSchemaVersion: 1,
		category: "thelemar",
		applicability: {editions: ["2014", "2024"], scope: "campaign"},
		title: "Thelemar encumbrance tiers",
		summary: "Use the campaign's existing tiered-encumbrance house extension.",
		details: "This is a ThelemarTools house extension, not a rule published in the Traveler's Guide to Thelemar. Protocol-4 carry writes are fenced to the active policy identity.",
		lifecycle: "implemented_enforced",
		supportLabel: "Enforced",
		isSelectable: true,
		parameter: {key: "enabled", type: "boolean", label: "Enable encumbrance tiers", default: true},
		implementationStatus: SURFACES_TGTT_ENFORCED,
		compatibility: {
			requires: [{
				id: "tgtt.carry-weight",
				parameter: "enabled",
				equals: true,
				when: {parameter: "enabled", equals: true},
			}],
			conflicts: [],
		},
	},
	{
		id: "tgtt.jumping",
		ruleSchemaVersion: 1,
		category: "thelemar",
		applicability: {editions: ["2014", "2024"], scope: "campaign"},
		title: "Thelemar jumping",
		summary: "Use the established Thelemar jumping calculations for campaign characters.",
		details: "The Character Sheet already reads this setting. The policy catalog does not duplicate its calculations.",
		lifecycle: "implemented_advisory",
		supportLabel: "Advisory",
		isSelectable: true,
		parameter: {key: "enabled", type: "boolean", label: "Enable Thelemar jumping", default: true},
		implementationStatus: SURFACES_TGTT_ADVISORY,
		compatibility: {requires: [], conflicts: []},
	},
	{
		id: "tgtt.linguistics-bonus",
		ruleSchemaVersion: 1,
		category: "thelemar",
		applicability: {editions: ["2014", "2024"], scope: "campaign"},
		title: "Linguistics bonus",
		summary: "Use the established Thelemar Linguistics bonus setting.",
		details: "The Character Sheet already reads this setting, and Hub peer projections derive Linguistics under the campaign value. Campaign character writes that change it, languages, or the rule-created Linguistics skill must name the active policy identity.",
		lifecycle: "implemented_advisory",
		supportLabel: "Advisory",
		isSelectable: true,
		parameter: {key: "enabled", type: "boolean", label: "Enable Linguistics bonus", default: true},
		implementationStatus: SURFACES_TGTT_ADVISORY,
		compatibility: {requires: [], conflicts: []},
	},
	{
		id: "tgtt.critical-rolls",
		ruleSchemaVersion: 1,
		category: "thelemar",
		applicability: {editions: ["2014", "2024"], scope: "campaign"},
		title: "Thelemar critical rolls",
		summary: "Use the established Thelemar critical-roll setting.",
		details: "Supported character tools read this setting as an advisory campaign overlay; the Hub does not enforce roll outcomes.",
		lifecycle: "implemented_advisory",
		supportLabel: "Advisory",
		isSelectable: true,
		parameter: {key: "enabled", type: "boolean", label: "Enable Thelemar critical rolls", default: true},
		implementationStatus: SURFACES_TGTT_ADVISORY,
		compatibility: {requires: [], conflicts: []},
	},
	{
		id: CAMPAIGN_PEER_TARGETING_RULE_ID,
		ruleSchemaVersion: 1,
		category: "play",
		applicability: {editions: ["2014", "2024"], scope: "campaign"},
		title: "Peer targeting",
		summary: "Let players cast supported spells and abilities on other members' characters.",
		details: "On by default. Turning it off stops new peer-targeted requests (such as Healing Word, Cure Wounds, or Lay on Hands on another character) and invalidates pending ones without spending the caster's resources. It cannot enable targeting the Hub operator has not enabled.",
		lifecycle: "implemented_enforced",
		supportLabel: "Enforced",
		isSelectable: true,
		parameter: {key: "enabled", type: "boolean", label: "Allow peer targeting", default: true},
		implementationStatus: SURFACES_PEER_TARGETING,
		compatibility: {requires: [], conflicts: []},
	},
].map(definition => Object.freeze(definition)));

// Inventory custody is enforced by the transfer command, not by character surfaces.
const SURFACES_INVENTORY = Object.freeze({
	characterOpen: "planned",
	builder: "planned",
	levelUp: "planned",
	quickBuild: "planned",
	respec: "planned",
	contentFilter: "planned",
	characterWrite: "planned",
	hubAdmin: "implemented",
});

/**
 * Catalog-2 inventory custody rule (ADR 0021). It is kept out of `CAMPAIGN_RULES_CATALOG` because the server offers
 * it only while self-service withdrawals are supported; see `getPublicCampaignRulesCatalog`.
 */
export const CAMPAIGN_RULES_INVENTORY_CATALOG = Object.freeze([
	{
		id: CAMPAIGN_STASH_SELF_SERVICE_RULE_ID,
		ruleSchemaVersion: 1,
		category: "inventory",
		applicability: {editions: ["2014", "2024"], scope: "campaign"},
		title: "Self-service stash withdrawals",
		summary: "Let players move shared stash items and coins straight to a character they own, without DM approval.",
		details: "Off keeps every player withdrawal as a request the DM approves. On applies to all shared stash items and currency; the Hub still checks ownership, stock and the character's content rules, and the table sees who withdrew what. Turning it off stops new withdrawals but never undoes completed ones.",
		lifecycle: "implemented_enforced",
		supportLabel: "Enforced",
		isSelectable: true,
		parameter: {key: "enabled", type: "boolean", label: "Allow self-service withdrawals", default: false},
		implementationStatus: SURFACES_INVENTORY,
		compatibility: {requires: [], conflicts: []},
	},
].map(definition => Object.freeze(definition)));

/** Every rule definition across supported catalogs, for closed validation of identities and decisions. */
export const CAMPAIGN_RULES_ALL_DEFINITIONS = Object.freeze([
	...CAMPAIGN_RULES_CATALOG,
	...CAMPAIGN_RULES_INVENTORY_CATALOG,
]);

/** The lowest catalog that defines every given rule selection. */
export function getCampaignRulesMinimumCatalogVersion (rules) {
	return Math.max(
		CAMPAIGN_RULES_LEGACY_CATALOG_VERSION,
		...rules.map(rule => RULE_MIN_CATALOG_VERSION[rule?.id] ?? CAMPAIGN_RULES_LEGACY_CATALOG_VERSION),
	);
}

const CATALOG_BY_ID = new Map(CAMPAIGN_RULES_ALL_DEFINITIONS.map(definition => [definition.id, definition]));
const SETTING_BY_RULE_ID = Object.freeze({
	"tgtt.enabled": "enableTgtt",
	"rules.exhaustion.system": "exhaustionRules",
	"tgtt.carry-weight": "thelemar_carryWeight",
	"tgtt.encumbrance-tiers": "thelemar_encumbranceTiers",
	"tgtt.jumping": "thelemar_jumping",
	"tgtt.linguistics-bonus": "thelemar_linguisticsBonus",
	"tgtt.critical-rolls": "thelemar_criticalRolls",
});

export class CampaignRulesPolicyError extends Error {
	constructor (code, message, {details = null} = {}) {
		super(message);
		this.name = "CampaignRulesPolicyError";
		this.code = code;
		this.details = details;
	}
}

function copy (value) {
	return value == null ? value : structuredClone(value);
}

function assertPlainObject (value, code, message) {
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		throw new CampaignRulesPolicyError(code, message);
	}
}

function assertOnlyKeys (value, allowed, code, message) {
	const unknown = Object.keys(value).filter(key => !allowed.has(key));
	if (unknown.length) throw new CampaignRulesPolicyError(code, message, {details: {keys: unknown.sort()}});
}

function getRuleValueLabel (definition, value) {
	if (definition.parameter.type === "boolean") return value ? "On" : "Off";
	if (definition.id === CAMPAIGN_CONTENT_RULE_IDS.editions) {
		if (value?.length === 2) return "Mixed (2014 and 2024)";
		if (value?.[0] === "2014") return "2014 only";
		if (value?.[0] === "2024") return "2024 only";
	}
	if (["string_list", "uid_list"].includes(definition.parameter.type)) {
		if (!value?.length) return "All available";
		const shown = value.slice(0, 5).join(", ");
		return value.length > 5 ? `${shown} and ${value.length - 5} more` : shown;
	}
	return definition.parameter.options?.find(option => option.value === value)?.label || `${value}`;
}

const LEGACY_SETTING_KEYS = new Set([...Object.keys(DEFAULT_CAMPAIGN_SETTINGS), CAMPAIGN_PEER_TARGETING_LEGACY_KEY]);

/**
 * Close schema-1 settings. `peerTargeting` is optional and canonicalized: `true` (the legacy default) is dropped so
 * untouched or re-enabled campaigns keep the exact pre-existing seven-key shape.
 */
export function normalizeLegacyCampaignSettings (rules) {
	assertPlainObject(rules, "RULES_INVALID", "Campaign rules must be an object.");
	assertOnlyKeys(rules, LEGACY_SETTING_KEYS, "RULES_INVALID", "Unsupported campaign rule keys.");
	const out = {...DEFAULT_CAMPAIGN_SETTINGS};
	for (const [key, value] of Object.entries(rules)) {
		if (key === "exhaustionRules") {
			if (!["2014", "2024", "thelemar"].includes(value)) {
				throw new CampaignRulesPolicyError("RULES_INVALID", "Invalid exhaustion rules.");
			}
		} else if (typeof value !== "boolean") {
			throw new CampaignRulesPolicyError("RULES_INVALID", `Campaign rule "${key}" must be boolean.`);
		}
		if (key === CAMPAIGN_PEER_TARGETING_LEGACY_KEY && value === true) continue;
		out[key] = value;
	}
	return out;
}

function getSelectionMap (policy) {
	return new Map(policy.rules.map(rule => [rule.id, rule]));
}

function normalizeRuleParameters (definition, parameters) {
	assertPlainObject(parameters, "RULES_PARAMETER_INVALID", `Parameters for "${definition.id}" must be an object.`);
	assertOnlyKeys(
		parameters,
		new Set([definition.parameter.key]),
		"RULES_PARAMETER_INVALID",
		`Unsupported parameters for "${definition.id}".`,
	);
	if (!Object.hasOwn(parameters, definition.parameter.key)) {
		throw new CampaignRulesPolicyError("RULES_PARAMETER_INVALID", `Rule "${definition.id}" requires "${definition.parameter.key}".`);
	}
	const value = parameters[definition.parameter.key];
	if (definition.parameter.type === "boolean" && typeof value !== "boolean") {
		throw new CampaignRulesPolicyError("RULES_PARAMETER_INVALID", `Rule "${definition.id}" requires a boolean.`);
	}
	if (definition.parameter.type === "enum" && !definition.parameter.options.some(option => option.value === value)) {
		throw new CampaignRulesPolicyError("RULES_PARAMETER_INVALID", `Rule "${definition.id}" has an unsupported value.`);
	}
	if (["string_list", "uid_list"].includes(definition.parameter.type)) {
		if (!Array.isArray(value) || value.length > definition.parameter.maxItems) {
			throw new CampaignRulesPolicyError("RULES_PARAMETER_INVALID", `Rule "${definition.id}" requires a bounded list.`);
		}
		const normalized = value.map(item => definition.parameter.type === "uid_list"
			? canonicalizeCampaignSpeciesUid(item)
			: canonicalizeCampaignSourceId(item));
		if (normalized.some(item => item == null)) {
			throw new CampaignRulesPolicyError("RULES_PARAMETER_INVALID", `Rule "${definition.id}" contains an invalid identity.`);
		}
		const deduped = [...new Map(normalized.map(item => [item.toLowerCase(), item])).values()];
		if (deduped.length !== normalized.length) {
			throw new CampaignRulesPolicyError("RULES_PARAMETER_INVALID", `Rule "${definition.id}" contains duplicate identities.`);
		}
		if (definition.id === CAMPAIGN_CONTENT_RULE_IDS.editions) {
			if (!deduped.length || deduped.some(item => !CAMPAIGN_CONTENT_EDITIONS.includes(item))) {
				throw new CampaignRulesPolicyError("RULES_PARAMETER_INVALID", `Allowed editions must be 2014, 2024, or both.`);
			}
			deduped.sort((a, b) => CAMPAIGN_CONTENT_EDITIONS.indexOf(a) - CAMPAIGN_CONTENT_EDITIONS.indexOf(b));
		} else deduped.sort((a, b) => a.localeCompare(b));
		return {[definition.parameter.key]: deduped};
	}
	return {[definition.parameter.key]: copy(value)};
}

function validateCompatibility (policy) {
	const selections = getSelectionMap(policy);
	for (const selection of policy.rules) {
		const definition = CATALOG_BY_ID.get(selection.id);
		for (const requirement of definition.compatibility.requires) {
			const dependency = selections.get(requirement.id);
			const isApplicable = requirement.when
				? selection.parameters[requirement.when.parameter] === requirement.when.equals
				: selection.parameters[definition.parameter.key] !== false;
			if (!isApplicable) continue;
			if (!dependency || dependency.parameters[requirement.parameter] !== requirement.equals) {
				throw new CampaignRulesPolicyError(
					"RULES_COMBINATION_UNSUPPORTED",
					`Rule "${selection.id}" requires "${requirement.id}".`,
					{details: {ruleId: selection.id, requiresRuleId: requirement.id}},
				);
			}
		}
	}
}

function normalizeCampaignRulesPolicyInternal (
	policy,
	{
		isAllowHistoricalAdvisoryModes = false,
		isValidateCompatibility = true,
	} = {},
) {
	assertPlainObject(policy, "RULES_INVALID", "Campaign policy must be an object.");
	assertOnlyKeys(policy, new Set(["schemaVersion", "catalogVersion", "rules", "notes"]), "RULES_INVALID", "Unsupported campaign policy fields.");
	if (policy.schemaVersion !== CAMPAIGN_RULES_POLICY_SCHEMA_VERSION) {
		throw new CampaignRulesPolicyError("RULES_SCHEMA_UNSUPPORTED", "Campaign policy schema version is not supported.");
	}
	if (!SUPPORTED_CAMPAIGN_RULES_CATALOG_VERSIONS.includes(policy.catalogVersion)) {
		throw new CampaignRulesPolicyError("RULES_CATALOG_UNSUPPORTED", "Campaign rules catalog version is not supported.");
	}
	if (!Array.isArray(policy.rules) || policy.rules.length > CAMPAIGN_RULES_ALL_DEFINITIONS.length) {
		throw new CampaignRulesPolicyError("RULES_INVALID", "Campaign policy rules must be a bounded array.");
	}
	if (!Array.isArray(policy.notes) || policy.notes.length > 25) {
		throw new CampaignRulesPolicyError("RULES_INVALID", "Campaign policy notes must be a bounded array.");
	}

	const seenRuleIds = new Set();
	const rules = policy.rules.flatMap(selection => {
		assertPlainObject(selection, "RULES_INVALID", "Every campaign rule selection must be an object.");
		assertOnlyKeys(selection, new Set(["id", "ruleSchemaVersion", "mode", "parameters"]), "RULES_INVALID", "Unsupported campaign rule selection fields.");
		if (typeof selection.id !== "string" || selection.id.length > 100) {
			throw new CampaignRulesPolicyError("RULES_UNKNOWN", "Campaign rule ID is invalid.");
		}
		const definition = CATALOG_BY_ID.get(selection.id);
		if (!definition || (RULE_MIN_CATALOG_VERSION[selection.id] ?? CAMPAIGN_RULES_LEGACY_CATALOG_VERSION) > policy.catalogVersion) {
			throw new CampaignRulesPolicyError("RULES_UNKNOWN", `Campaign rule "${selection.id}" is unknown.`, {details: {ruleId: selection.id}});
		}
		if (seenRuleIds.has(selection.id)) {
			throw new CampaignRulesPolicyError("RULES_INVALID", `Campaign rule "${selection.id}" is selected more than once.`);
		}
		seenRuleIds.add(selection.id);
		if (!definition.isSelectable) {
			throw new CampaignRulesPolicyError("RULES_UNAVAILABLE", `Campaign rule "${selection.id}" is not available for selection.`);
		}
		if (selection.ruleSchemaVersion !== definition.ruleSchemaVersion) {
			throw new CampaignRulesPolicyError("RULES_SCHEMA_UNSUPPORTED", `Campaign rule "${selection.id}" uses an unsupported schema version.`);
		}
		const supportedMode = definition.lifecycle === "implemented_enforced" ? "enforced" : "advisory";
		const isHistoricalAdvisoryMode = isAllowHistoricalAdvisoryModes
			&& selection.mode === "advisory"
			&& HISTORICAL_ADVISORY_RULE_IDS.has(selection.id);
		if (selection.mode !== supportedMode && !isHistoricalAdvisoryMode) {
			throw new CampaignRulesPolicyError("RULES_MODE_UNSUPPORTED", `Campaign rule "${selection.id}" must use "${supportedMode}" mode.`);
		}
		const parameters = normalizeRuleParameters(definition, selection.parameters);
		if (
			OPTIONAL_RULE_IDS.has(selection.id)
			&& JSON.stringify(parameters[definition.parameter.key]) === JSON.stringify(definition.parameter.default)
		) return [];
		return [{
			id: selection.id,
			ruleSchemaVersion: selection.ruleSchemaVersion,
			mode: isHistoricalAdvisoryMode ? "advisory" : supportedMode,
			parameters,
		}];
	});
	const missingRuleIds = REQUIRED_HISTORICAL_RULE_IDS.filter(id => !seenRuleIds.has(id));
	if (missingRuleIds.length) {
		throw new CampaignRulesPolicyError("RULES_INVALID", "Campaign policy is missing supported rule selections.", {details: {ruleIds: missingRuleIds}});
	}
	for (const id of CONTENT_RULE_IDS) {
		if (seenRuleIds.has(id)) continue;
		const definition = CATALOG_BY_ID.get(id);
		rules.unshift({
			id,
			ruleSchemaVersion: definition.ruleSchemaVersion,
			mode: "enforced",
			parameters: {[definition.parameter.key]: copy(definition.parameter.default)},
		});
	}

	const seenNoteIds = new Set();
	const notes = policy.notes.map(note => {
		assertPlainObject(note, "RULES_NOTE_INVALID", "Every campaign policy note must be an object.");
		assertOnlyKeys(note, new Set(["id", "title", "explanation"]), "RULES_NOTE_INVALID", "Unsupported campaign policy note fields.");
		if (
			typeof note.id !== "string"
			|| !/^[a-z0-9][a-z0-9.-]{0,63}$/.test(note.id)
			|| seenNoteIds.has(note.id)
			|| typeof note.title !== "string"
			|| note.title.trim().length < 1
			|| note.title.length > 100
			|| typeof note.explanation !== "string"
			|| note.explanation.trim().length < 1
			|| note.explanation.length > 500
			|| [...`${note.title}${note.explanation}`].some(char => "<>".includes(char) || char.codePointAt(0) < 32)
		) throw new CampaignRulesPolicyError("RULES_NOTE_INVALID", "Campaign policy note is invalid.");
		seenNoteIds.add(note.id);
		return {id: note.id, title: note.title.trim(), explanation: note.explanation.trim()};
	});
	const normalized = {
		schemaVersion: CAMPAIGN_RULES_POLICY_SCHEMA_VERSION,
		// The lowest catalog that defines every stored rule, so only a policy that needs catalog 2 is stamped with it.
		catalogVersion: getCampaignRulesMinimumCatalogVersion(rules),
		rules,
		notes,
	};
	if (isValidateCompatibility) validateCompatibility(normalized);
	return normalized;
}

export function normalizeCampaignRulesPolicy (policy) {
	return normalizeCampaignRulesPolicyInternal(policy);
}

export function adaptLegacyCampaignRules (rules) {
	const settings = normalizeLegacyCampaignSettings(rules);
	const selections = SUPPORTED_RULE_IDS.map(id => {
		const definition = CATALOG_BY_ID.get(id);
		const settingKey = SETTING_BY_RULE_ID[id];
		return {
			id,
			ruleSchemaVersion: definition.ruleSchemaVersion,
			mode: definition.lifecycle === "implemented_enforced" ? "enforced" : "advisory",
			parameters: {
				[definition.parameter.key]: settingKey == null
					? copy(definition.parameter.default)
					: settings[settingKey],
			},
		};
	});
	if (settings[CAMPAIGN_PEER_TARGETING_LEGACY_KEY] === false) {
		const definition = CATALOG_BY_ID.get(CAMPAIGN_PEER_TARGETING_RULE_ID);
		selections.push({
			id: definition.id,
			ruleSchemaVersion: definition.ruleSchemaVersion,
			mode: "enforced",
			parameters: {[definition.parameter.key]: false},
		});
	}
	return normalizeCampaignRulesPolicyInternal({
		schemaVersion: CAMPAIGN_RULES_POLICY_SCHEMA_VERSION,
		catalogVersion: CAMPAIGN_RULES_CATALOG_VERSION,
		rules: selections,
		notes: [],
	}, {isValidateCompatibility: false});
}

export function createDefaultCampaignRulesPolicy () {
	const policy = adaptLegacyCampaignRules(DEFAULT_CAMPAIGN_SETTINGS);
	policy.rules.forEach(rule => {
		if (ENFORCED_RULE_IDS.has(rule.id)) rule.mode = "enforced";
	});
	return policy;
}

export function getCampaignRulesPolicy ({schemaVersion, rules, isValidateCompatibility = false}) {
	if (schemaVersion === CAMPAIGN_RULES_POLICY_SCHEMA_VERSION || rules?.schemaVersion === CAMPAIGN_RULES_POLICY_SCHEMA_VERSION) {
		return normalizeCampaignRulesPolicyInternal(rules, {
			isAllowHistoricalAdvisoryModes: true,
			isValidateCompatibility,
		});
	}
	return adaptLegacyCampaignRules(rules);
}

export function projectCampaignSettings ({schemaVersion, rules}) {
	const policy = getCampaignRulesPolicy({schemaVersion, rules});
	const out = {...DEFAULT_CAMPAIGN_SETTINGS};
	for (const selection of policy.rules) {
		const definition = CATALOG_BY_ID.get(selection.id);
		if (!SETTING_BY_RULE_ID[selection.id]) continue;
		out[SETTING_BY_RULE_ID[selection.id]] = selection.parameters[definition.parameter.key];
	}
	return out;
}

export function getCampaignRulesPolicySummary (policy) {
	const normalized = normalizeCampaignRulesPolicyInternal(policy, {
		isAllowHistoricalAdvisoryModes: true,
		isValidateCompatibility: false,
	});
	return {
		catalogVersion: normalized.catalogVersion,
		rules: normalized.rules.map(selection => {
			const definition = CATALOG_BY_ID.get(selection.id);
			return {
				id: selection.id,
				title: definition.title,
				value: getRuleValueLabel(definition, selection.parameters[definition.parameter.key]),
				supportLabel: selection.mode === "enforced" ? "Enforced" : "Advisory",
			};
		}),
		...(normalized.catalogVersion >= CAMPAIGN_RULES_INVENTORY_CATALOG_VERSION
			? {inventory: getInventoryPolicyFromNormalized(normalized)}
			: {}),
	};
}

function getInventoryPolicyFromNormalized (normalized) {
	const selection = normalized.catalogVersion >= CAMPAIGN_RULES_INVENTORY_CATALOG_VERSION
		? normalized.rules.find(rule => rule.id === CAMPAIGN_STASH_SELF_SERVICE_RULE_ID)
		: null;
	return {selfServiceWithdrawals: selection?.mode === "enforced" && selection.parameters.enabled === true};
}

/**
 * ADR 0021: the stored campaign policy's stash custody rule. Anything other than a valid catalog-2+ policy that
 * explicitly enables the rule means approval required; this never throws.
 */
export function getCampaignStashWithdrawalPolicy (rulesVersion) {
	try {
		if (!rulesVersion || (rulesVersion.schemaVersion !== CAMPAIGN_RULES_POLICY_SCHEMA_VERSION
			&& rulesVersion.rules?.schemaVersion !== CAMPAIGN_RULES_POLICY_SCHEMA_VERSION)) return {selfServiceWithdrawals: false};
		return getInventoryPolicyFromNormalized(normalizeCampaignRulesPolicyInternal(rulesVersion.rules, {
			isAllowHistoricalAdvisoryModes: true,
			isValidateCompatibility: false,
		}));
	} catch {
		return {selfServiceWithdrawals: false};
	}
}

/** Returns a copy of a schema-2 policy on the inventory catalog with the stash custody rule set explicitly. */
export function withCampaignStashWithdrawalPolicy (policy, {enabled}) {
	const definition = CATALOG_BY_ID.get(CAMPAIGN_STASH_SELF_SERVICE_RULE_ID);
	const next = copy(policy);
	next.catalogVersion = Math.max(next.catalogVersion ?? CAMPAIGN_RULES_CATALOG_VERSION, CAMPAIGN_RULES_INVENTORY_CATALOG_VERSION);
	next.rules = (next.rules || []).filter(rule => rule?.id !== CAMPAIGN_STASH_SELF_SERVICE_RULE_ID);
	next.rules.push({
		id: definition.id,
		ruleSchemaVersion: definition.ruleSchemaVersion,
		mode: "enforced",
		parameters: {[definition.parameter.key]: enabled},
	});
	return next;
}

/**
 * Drops optional rules held at their default and restamps the lowest catalog that defines the remaining rules, so a
 * policy that leaves stash custody at approval-required and peer targeting On keeps the unchanged catalog-1 identity
 * older clients read. Normalized policies are already canonical; this also canonicalizes any un-normalized input.
 */
export function canonicalizeCampaignRulesPolicyCatalog (policy) {
	if (!Array.isArray(policy?.rules)) return policy;
	const rules = policy.rules.filter(rule => {
		if (!OPTIONAL_RULE_IDS.has(rule?.id)) return true;
		const {parameter} = CATALOG_BY_ID.get(rule.id);
		return JSON.stringify(rule.parameters?.[parameter.key]) !== JSON.stringify(parameter.default);
	});
	const catalogVersion = getCampaignRulesMinimumCatalogVersion(rules);
	if (rules.length === policy.rules.length && catalogVersion === policy.catalogVersion) return policy;
	return {...copy(policy), catalogVersion, rules: copy(rules)};
}

export function getCampaignRulesContentPolicy (policy) {
	const normalized = policy?.schemaVersion === CAMPAIGN_RULES_POLICY_SCHEMA_VERSION && Array.isArray(policy.rules)
		? normalizeCampaignRulesPolicyInternal(policy, {
			isAllowHistoricalAdvisoryModes: true,
			isValidateCompatibility: false,
		})
		: getCampaignRulesPolicy(policy);
	return getCampaignContentPolicy(normalized);
}

export function diffCampaignRulesPolicies ({before, after, isAfterStoredPolicy = false}) {
	const beforeMap = getSelectionMap(normalizeCampaignRulesPolicyInternal(before, {
		isAllowHistoricalAdvisoryModes: true,
		isValidateCompatibility: false,
	}));
	const afterNormalized = normalizeCampaignRulesPolicyInternal(after, {
		isAllowHistoricalAdvisoryModes: isAfterStoredPolicy,
		isValidateCompatibility: !isAfterStoredPolicy,
	});
	const afterMap = getSelectionMap(afterNormalized);
	const ruleIds = [
		...afterNormalized.rules.map(rule => rule.id),
		...CAMPAIGN_RULES_ALL_DEFINITIONS
			.filter(definition => OPTIONAL_RULE_IDS.has(definition.id) && !afterMap.has(definition.id) && beforeMap.has(definition.id))
			.map(definition => definition.id),
	];
	return ruleIds.flatMap(ruleId => {
		const definition = CATALOG_BY_ID.get(ruleId);
		const key = definition.parameter.key;
		const isOptional = OPTIONAL_RULE_IDS.has(ruleId);
		const beforeSelection = beforeMap.get(ruleId);
		const selection = afterMap.get(ruleId);
		const beforeValue = beforeSelection
			? beforeSelection.parameters[key]
			: isOptional ? definition.parameter.default : undefined;
		const afterValue = selection ? selection.parameters[key] : definition.parameter.default;
		const isModeChanged = !(isOptional && (!beforeSelection || !selection)) && beforeSelection?.mode !== selection.mode;
		if (JSON.stringify(beforeValue) === JSON.stringify(afterValue) && !isModeChanged) return [];
		const getLabel = (value, mode) => {
			const valueLabel = getRuleValueLabel(definition, value);
			if (!isModeChanged) return valueLabel;
			return `${valueLabel} (${mode === "enforced" ? "Enforced" : "Advisory"})`;
		};
		return [{
			ruleId,
			title: definition.title,
			before: getLabel(beforeValue, beforeSelection?.mode),
			after: getLabel(afterValue, selection?.mode),
		}];
	});
}

/**
 * The catalog a DM can choose from. It is always catalog 2, including peer targeting; ADR 0021's stash custody rule
 * (and its "Inventory" category) is offered only where the server supports self-service withdrawals.
 */
export function getPublicCampaignRulesCatalog ({isStashSelfServiceWithdrawalsAvailable = false} = {}) {
	return {
		catalogVersion: CAMPAIGN_RULES_CATALOG_VERSION,
		categories: [
			{id: "content", label: "Content"},
			{id: "core", label: "Core rules"},
			{id: "thelemar", label: "Thelemar"},
			{id: "play", label: "Table play"},
			...(isStashSelfServiceWithdrawalsAvailable ? [{id: "inventory", label: "Inventory"}] : []),
		],
		rules: copy(isStashSelfServiceWithdrawalsAvailable ? CAMPAIGN_RULES_ALL_DEFINITIONS : CAMPAIGN_RULES_CATALOG),
	};
}

/**
 * Whether the campaign DM policy allows peer targeting. Absent rule/key means the legacy default (allowed); an
 * unreadable policy fails closed. This is only one AND term: operator gates, protocol, and eligibility still apply.
 */
export function isCampaignPeerTargetingEnabled ({schemaVersion, rules}) {
	let policy;
	try {
		policy = getCampaignRulesPolicy({schemaVersion, rules});
	} catch {
		return false;
	}
	return policy.rules.find(rule => rule.id === CAMPAIGN_PEER_TARGETING_RULE_ID)?.parameters.enabled !== false;
}

/** Read the DM switch from a public (browser) rules version; its summary lists the rule only while it is Off. */
export function isPublicRulesVersionPeerTargetingDisabled (rulesVersion) {
	const rules = rulesVersion?.policySummary?.rules;
	return Array.isArray(rules)
		&& rules.some(rule => rule?.id === CAMPAIGN_PEER_TARGETING_RULE_ID && rule.value === "Off");
}
