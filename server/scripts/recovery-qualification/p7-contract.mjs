// Pure protocol-7 qualification contract logic: parse the fallback source's declared operation kinds and
// rules catalog, fail closed when the kind table cannot cover them, and build the qualified-fallback
// contract blocks only from observations the fallback-side legs actually passed. Node built-ins only; no
// Docker, database or network work happens here.

export const NAMED_MODIFIER_CAPABILITY = "character.named_modifier_actions.v2";
export const NAMED_MODIFIER_OPERATION_VERSION = 2;
export const NAMED_MODIFIER_PROTOCOL_MARKER = "_hubNamedModifierProtocolVersion";
export const NAMED_MODIFIER_WORKFLOW_KEYS = Object.freeze(["namedModifierV2History", "namedModifierExactReplay", "namedModifierPrivacy", "protocol6ClientFence"]);
export const RULES_POLICY_WORKFLOW_KEYS = Object.freeze(["activeCatalog2Context", "historicalCatalog2Read", "stashWithdrawReplay", "peerTargetingOffEnforced"]);
export const PROTOCOL_7_WORKFLOW_KEYS = Object.freeze([...NAMED_MODIFIER_WORKFLOW_KEYS, ...RULES_POLICY_WORKFLOW_KEYS]);
export const STASH_SWITCH_STATES = Object.freeze([false, true]);
// Fallback-side legs: the fallback BFF restarted under the exact configuration with the rules-policy switch
// on, once with self-service stash withdrawals off and once on.
export const PROTOCOL_7_LEGS = Object.freeze(STASH_SWITCH_STATES.map(stashSelfServiceWithdraw => Object.freeze({
	phase: stashSelfServiceWithdraw ? "p7-stash-on" : "p7-stash-off",
	name: stashSelfServiceWithdraw ? "fallback-p7-stash-on" : "fallback-p7-stash-off",
	switches: Object.freeze({rulesPolicy: true, stashSelfServiceWithdraw}),
	env: Object.freeze({
		HUB_CAMPAIGN_RULES_POLICY_ENABLED: "true",
		HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED: String(stashSelfServiceWithdraw),
	}),
})));
export const PROTOCOL_7_PHASE_NAMES = Object.freeze(PROTOCOL_7_LEGS.map(leg => leg.name));
export const FALLBACK_TEMPLATE_CONTRACTS_PATH = "server/src/recovery-fallback-template-contracts.json";
export const FALLBACK_DESCRIPTOR_VERSION = 2;

const OPERATION_KIND = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/;
const KINDS_DECLARATION = /\bSEMANTIC_MODIFIER_OPERATION_KINDS\s*=\s*Object\.freeze\(\[([\s\S]*?)\]\)/g;
const CLOSED_LITERAL_LIST = /^\s*"[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*"(?:\s*,\s*"[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*")*\s*,?\s*$/;

/** Mirrors release-helper.py get_named_modifier_declarations: one closed literal list, no duplicates. */
export function parseSemanticModifierOperationKinds (text) {
	const matches = [...String(text).matchAll(KINDS_DECLARATION)];
	if (matches.length !== 1) throw new Error("SEMANTIC_MODIFIER_OPERATION_KINDS must be declared exactly once in the fallback source.");
	const body = matches[0][1];
	if (!CLOSED_LITERAL_LIST.test(body)) throw new Error("SEMANTIC_MODIFIER_OPERATION_KINDS must be a closed literal list of operation kinds.");
	const kinds = [...body.matchAll(/"([^"]+)"/g)].map(match => match[1]);
	if (new Set(kinds).size !== kinds.length) throw new Error("SEMANTIC_MODIFIER_OPERATION_KINDS contains a duplicate operation kind.");
	return kinds;
}

function getIntegerConstants (text) {
	return Object.fromEntries([...text.matchAll(/export const ([A-Z0-9_]+) = ([0-9]+);/g)].map(match => [match[1], Number(match[2])]));
}

function getStringConstants (text) {
	return Object.fromEntries([...text.matchAll(/export const ([A-Z0-9_]+) = "([^"]*)";/g)].map(match => [match[1], match[2]]));
}

/** Reads the fallback's supported catalogs, the catalog-2 rule IDs (declaration order) and the legacy key. */
export function parseCampaignRulesCatalog (text) {
	text = String(text);
	const integers = getIntegerConstants(text);
	const strings = getStringConstants(text);
	const resolveInteger = token => {
		token = token.trim();
		if (/^[0-9]+$/.test(token)) return Number(token);
		if (!(token in integers)) throw new Error(`Cannot resolve rules catalog version ${token} as a literal integer constant.`);
		return integers[token];
	};
	const versionsDeclarations = [...text.matchAll(/\bSUPPORTED_CAMPAIGN_RULES_CATALOG_VERSIONS\s*=\s*Object\.freeze\(\[([\s\S]*?)\]\)/g)];
	if (versionsDeclarations.length !== 1) throw new Error("SUPPORTED_CAMPAIGN_RULES_CATALOG_VERSIONS must be declared exactly once in the fallback rules module.");
	const catalogVersions = versionsDeclarations[0][1].split(",").map(token => token.trim()).filter(Boolean).map(resolveInteger);
	if (!catalogVersions.length || catalogVersions.some((version, ix) => ix && version <= catalogVersions[ix - 1])) {
		throw new Error("SUPPORTED_CAMPAIGN_RULES_CATALOG_VERSIONS must be a non-empty ascending list.");
	}
	const minimums = [...text.matchAll(/\bRULE_MIN_CATALOG_VERSION\s*=\s*Object\.freeze\(\{([\s\S]*?)\}\)/g)];
	if (minimums.length > 1) throw new Error("RULE_MIN_CATALOG_VERSION must be declared at most once in the fallback rules module.");
	const catalog2Rules = [];
	for (const line of (minimums[0]?.[1] || "").split(",").map(entry => entry.trim()).filter(Boolean)) {
		const match = /^(?:\[([A-Z0-9_]+)\]|"([^"]+)")\s*:\s*([A-Z0-9_]+|[0-9]+)$/.exec(line);
		if (!match) throw new Error(`RULE_MIN_CATALOG_VERSION entry is not a closed literal: ${line}`);
		const ruleId = match[2] ?? strings[match[1]];
		if (!ruleId) throw new Error(`Cannot resolve rule ID ${match[1]} as a literal string constant.`);
		if (resolveInteger(match[3]) === 2) catalog2Rules.push(ruleId);
	}
	return {catalogVersions, catalog2Rules, legacyPeerTargetingKey: strings.CAMPAIGN_PEER_TARGETING_LEGACY_KEY === "peerTargeting"};
}

/**
 * Parses the fallback's template-contract declaration (release-helper.py reads the same file) and returns its
 * sourceTemplateContracts and effectTemplateIds verbatim: never rebuilt, sorted or de-duplicated here.
 */
export function parseFallbackTemplateContracts (text) {
	let declaration;
	try {
		declaration = JSON.parse(String(text));
	} catch (error) {
		throw new Error(`${FALLBACK_TEMPLATE_CONTRACTS_PATH} is not valid JSON: ${error.message}`, {cause: error});
	}
	if (!declaration || typeof declaration !== "object" || Array.isArray(declaration)) throw new Error(`${FALLBACK_TEMPLATE_CONTRACTS_PATH} must be a JSON object.`);
	for (const key of ["sourceTemplateContracts", "effectTemplateIds"]) {
		if (!Array.isArray(declaration[key]) || !declaration[key].length) throw new Error(`${FALLBACK_TEMPLATE_CONTRACTS_PATH} must declare ${key} as a non-empty list.`);
	}
	return {sourceTemplateContracts: declaration.sourceTemplateContracts, effectTemplateIds: declaration.effectTemplateIds};
}

function getTemplateContractsCopy (templateContracts) {
	const {sourceTemplateContracts, effectTemplateIds} = templateContracts || {};
	if (!Array.isArray(sourceTemplateContracts) || !sourceTemplateContracts.length || !Array.isArray(effectTemplateIds) || !effectTemplateIds.length) {
		throw new Error(`A protocol-7 contract needs the fallback's template-contract declaration (${FALLBACK_TEMPLATE_CONTRACTS_PATH}).`);
	}
	return structuredClone({sourceTemplateContracts, effectTemplateIds});
}

/** Every declared kind needs a candidate-side writer and a fallback-side reader before any Docker work. */
export function assertKindTableCovers (kinds, table) {
	for (const kind of kinds) {
		if (!OPERATION_KIND.test(kind)) throw new Error(`Operation kind "${kind}" is not a valid kind.`);
		const row = Object.hasOwn(table, kind) ? table[kind] : null;
		if (typeof row?.write !== "function") throw new Error(`Operation kind "${kind}" has no candidate writer in the qualification kind table.`);
		if (typeof row?.read !== "function") throw new Error(`Operation kind "${kind}" has no fallback reader in the qualification kind table.`);
	}
}

export function getNamedModifierHistory (operationKinds) {
	return {
		capability: NAMED_MODIFIER_CAPABILITY,
		operationVersion: NAMED_MODIFIER_OPERATION_VERSION,
		protocolMarker: NAMED_MODIFIER_PROTOCOL_MARKER,
		operationKinds: [...operationKinds],
	};
}

/**
 * The v2 descriptor check-recovery-compatibility.mjs --fallback-descriptor accepts for this fallback, in the key
 * order release-helper.py recovery-descriptor emits. legacyPeerTargetingKey is true exactly when the fallback's
 * rules module declares CAMPAIGN_PEER_TARGETING_LEGACY_KEY = "peerTargeting", as rulesPolicyHistory records it.
 */
export function getFallbackDescriptor ({operationKinds, rulesCatalog, templateContracts}) {
	return {
		descriptorVersion: FALLBACK_DESCRIPTOR_VERSION,
		sourceTemplateContracts: getTemplateContractsCopy(templateContracts).sourceTemplateContracts,
		namedModifierOperationKinds: [...operationKinds],
		rulesCatalogVersions: [...rulesCatalog.catalogVersions],
		legacyPeerTargetingKey: rulesCatalog.legacyPeerTargetingKey === true,
	};
}

/** A passing leg ran at least one check; anything else is refused rather than recorded (never as 0). */
function getLegCheckCount (result) {
	if (!result || typeof result !== "object") throw new Error("A protocol-7 fallback leg result is missing; every leg must be observed passing.");
	const checkCount = result.checkCount;
	if (!Number.isInteger(checkCount) || checkCount < 1) {
		throw new Error(`Fallback leg ${result.phase} reported checkCount ${JSON.stringify(checkCount ?? null)}; a passing protocol-7 leg must report a positive integer checkCount.`);
	}
	return checkCount;
}

/** Copies only the reported fields of each fallback leg so later builders cannot see anything else. */
export function getProtocol7Observations (legResults) {
	return {
		legs: (legResults || []).map(result => ({
			phase: result?.phase,
			switches: {
				rulesPolicy: result?.switches?.rulesPolicy === true,
				stashSelfServiceWithdraw: result?.switches?.stashSelfServiceWithdraw === true,
			},
			observations: {
				catalog2Fixture: result?.observations?.catalog2Fixture === true,
				withdrawReplay: result?.observations?.withdrawReplay === true,
				legacyPeerTargetingKey: result?.observations?.legacyPeerTargetingKey === true,
				kindsVerified: Array.isArray(result?.observations?.kindsVerified) ? [...result.observations.kindsVerified] : [],
			},
			workflows: Object.fromEntries(PROTOCOL_7_WORKFLOW_KEYS.map(key => [key, result?.workflows?.[key] === true])),
			checkCount: getLegCheckCount(result),
		})),
	};
}

function assertWorkflowsPassed (legs, keys) {
	for (const key of keys) {
		if (!legs.length || !legs.every(leg => leg.workflows[key] === true)) throw new Error(`Protocol-7 workflow ${key} was not observed passing in every fallback leg.`);
	}
}

export function getRulesPolicyHistory ({rulesCatalog, observations}) {
	if (!rulesCatalog?.catalogVersions?.includes(2)) throw new Error("The fallback does not support rules catalog 2; it cannot be qualified for protocol 7.");
	const legs = observations?.legs || [];
	if (!legs.length) throw new Error("No fallback leg observed the catalog-2 rules fixture under stashSelfServiceWithdraw [false, true].");
	if (!legs.every(leg => leg.observations.catalog2Fixture === true)) throw new Error("A fallback leg did not observe the mandatory catalog-2 rules fixture.");
	if (!legs.every(leg => leg.switches.rulesPolicy === true)) throw new Error("Every protocol-7 fallback leg must run with the rulesPolicy switch on.");
	const stashStates = [...new Set(legs.map(leg => leg.switches.stashSelfServiceWithdraw))].sort();
	if (JSON.stringify(stashStates) !== JSON.stringify(STASH_SWITCH_STATES)) {
		throw new Error(`stashSelfServiceWithdraw must be qualified at [false, true]; observed ${JSON.stringify(stashStates)}.`);
	}
	if (!legs.every(leg => leg.observations.withdrawReplay === true)) throw new Error("A fallback leg did not observe the stash withdrawal replay.");
	assertWorkflowsPassed(legs, RULES_POLICY_WORKFLOW_KEYS);
	const legacyPeerTargetingKey = rulesCatalog.legacyPeerTargetingKey === true;
	if (legacyPeerTargetingKey && !legs.every(leg => leg.observations.legacyPeerTargetingKey === true)) {
		throw new Error("A fallback leg did not observe the legacy peerTargeting rules row the fallback declares support for.");
	}
	return {
		catalogVersions: [...rulesCatalog.catalogVersions],
		catalog2Rules: [...rulesCatalog.catalog2Rules],
		legacyPeerTargetingKey,
		workflows: Object.fromEntries(RULES_POLICY_WORKFLOW_KEYS.map(key => [key, true])),
		switchStatesQualified: {rulesPolicy: [true], stashSelfServiceWithdraw: [...STASH_SWITCH_STATES]},
	};
}

export function getProtocol7Contract ({baseContract, operationKinds, rulesCatalog, templateContracts, observations}) {
	const {sourceTemplateContracts, effectTemplateIds} = getTemplateContractsCopy(templateContracts);
	const legs = observations?.legs || [];
	assertWorkflowsPassed(legs, NAMED_MODIFIER_WORKFLOW_KEYS);
	for (const kind of operationKinds) {
		if (!legs.every(leg => leg.observations.kindsVerified.includes(kind))) throw new Error(`Operation kind "${kind}" was not verified in every fallback leg.`);
	}
	const rulesPolicyHistory = getRulesPolicyHistory({rulesCatalog, observations});
	return {
		...baseContract,
		sourceTemplateContracts,
		effectTemplateIds,
		workflows: {...baseContract.workflows, ...Object.fromEntries(NAMED_MODIFIER_WORKFLOW_KEYS.map(key => [key, true]))},
		namedModifierHistory: getNamedModifierHistory(operationKinds),
		rulesPolicyHistory,
	};
}

/** The contract, combined workflows, phases and run-record block a protocol-7 run adds. */
export function getProtocol7RunFields ({baseContract, baseWorkflows, preflight, legResults, exactConfigurationSha256}) {
	const observations = getProtocol7Observations(legResults);
	const contract = getProtocol7Contract({
		baseContract,
		operationKinds: preflight.operationKinds,
		rulesCatalog: preflight.rulesCatalog,
		templateContracts: preflight.templateContracts,
		observations,
	});
	const phases = PROTOCOL_7_LEGS.map(leg => {
		const observed = observations.legs.find(it => it.phase === leg.phase);
		if (!observed || JSON.stringify(observed.switches) !== JSON.stringify(leg.switches)) throw new Error(`Fallback leg ${leg.phase} was not observed under its switch states.`);
		return {
			name: leg.name,
			runs: "fallback",
			configurationProfile: "exact",
			configurationSha256: exactConfigurationSha256,
			switches: {...leg.switches},
			workflows: {...observed.workflows},
			checkCount: getLegCheckCount(observed),
		};
	});
	return {
		contract,
		workflows: {...baseWorkflows, ...Object.fromEntries(PROTOCOL_7_WORKFLOW_KEYS.map(key => [key, true]))},
		phases,
		protocol7: {fallbackDescriptor: structuredClone(preflight.fallbackDescriptor), legs: observations.legs},
	};
}
