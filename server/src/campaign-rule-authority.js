import {
	CAMPAIGN_RULE_PROTOCOL_VERSION,
	evaluateCampaignRules,
} from "../../js/hub/hub-campaign-rule-evaluator.js";
import {
	CAMPAIGN_RULES_POLICY_CAPABILITY,
	TGTT_SUBRULE_SETTING_KEYS,
} from "../../js/hub/hub-campaign-rules.js";
import {LINGUISTICS_AUTO_SOURCE} from "../../js/rules/rules-linguistics.js";
import {HubStoreError} from "./hub-store-error.js";

/**
 * Stored rules versions carry their catalog identity inside the immutable policy body, while the
 * evaluator's closed envelope names it explicitly. Lift it from the body rather than defaulting a
 * catalog-2 policy (ADR 0021) to catalog 1; unknown catalogs still fail closed in the evaluator.
 */
function getStoredRulesVersionEnvelope (rulesVersion) {
	if (!rulesVersion || typeof rulesVersion !== "object" || Object.hasOwn(rulesVersion, "catalogVersion")) return rulesVersion;
	const catalogVersion = rulesVersion.rules?.catalogVersion;
	if (!Number.isSafeInteger(catalogVersion)) return rulesVersion;
	return {...rulesVersion, catalogVersion};
}

export function getAuthoritativeCampaignRuleDecision ({
	rulesVersion,
	personalSettings = {},
	surface = "characterWrite",
	expectedRulesVersionId = null,
	protocolVersion = null,
}) {
	const decision = evaluateCampaignRules({
		capabilities: [CAMPAIGN_RULES_POLICY_CAPABILITY],
		expectedRulesVersionId,
		personalSettings,
		protocolVersion,
		rulesVersion: getStoredRulesVersionEnvelope(rulesVersion),
		surface,
	});
	if (!decision.blocking) return decision;
	const code = decision.errors[0]?.code || "RULES_UNAVAILABLE";
	throw new HubStoreError(code, code === "POLICY_VERSION_STALE"
		? "Campaign rules changed before this character write committed."
		: "Campaign rules are not compatible with this operation.", {
		status: code === "POLICY_VERSION_STALE" ? 409 : 422,
		details: {policyIdentity: decision.policyIdentity, errors: decision.errors},
	});
}

function throwMissingRulesVersionIdentity () {
	throw new HubStoreError("POLICY_VERSION_STALE", "Campaign character write is missing its active rules-version identity.", {status: 409});
}

export function assertCampaignRuleWriteFence ({rulesVersion, data, protocolVersion}) {
	if (!rulesVersion || Number(rulesVersion.schemaVersion) < 2 || !data?.carry) return null;
	if (data.carry?.basis?.kind !== "campaign" || typeof data.carry.basis.rulesVersionId !== "string" || !data.carry.basis.rulesVersionId) {
		throwMissingRulesVersionIdentity();
	}
	const expectedRulesVersionId = data.carry.basis.rulesVersionId;
	return getAuthoritativeCampaignRuleDecision({
		rulesVersion,
		personalSettings: data?.settings,
		expectedRulesVersionId,
		protocolVersion,
	});
}

/** Personal settings whose stored value a campaign rule governs. */
export const CAMPAIGN_RULE_GOVERNED_SETTING_KEYS = Object.freeze([
	"enableTgtt",
	"exhaustionRules",
	...TGTT_SUBRULE_SETTING_KEYS,
]);

/** Structural equality for JSON values; key order (which jsonb does not preserve) is ignored. */
function isJsonEqual (a, b) {
	if (a === b) return true;
	if (Array.isArray(a) || Array.isArray(b)) {
		return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, ix) => isJsonEqual(value, b[ix]));
	}
	if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
	const keys = Object.keys(a).filter(key => a[key] !== undefined);
	return keys.length === Object.keys(b).filter(key => b[key] !== undefined).length
		&& keys.every(key => isJsonEqual(a[key], b[key]));
}

function getGovernedSettingValue (data, key) {
	const settings = data?.settings;
	return settings && typeof settings === "object" ? settings[key] : undefined;
}

function getRuleCreatedCustomSkills (data) {
	return Array.isArray(data?.customSkills)
		? data.customSkills.filter(skill => skill?.autoSource === LINGUISTICS_AUTO_SOURCE)
		: [];
}

/**
 * The rule-governed parts of a character document that differ between `before` and `after`:
 * the exhaustion level, known languages, governed personal settings and the custom-skill rows a
 * rule created (Linguistics). Values are compared as JSON; unchanged values, however they relate
 * to the current campaign rule, are not reported.
 * @returns {string[]} Changed paths, e.g. `["exhaustion", "settings.enableTgtt"]`.
 */
export function getCampaignRuleGovernedChanges ({before, after}) {
	const changes = [];
	for (const key of ["exhaustion", "languages"]) {
		if (!isJsonEqual(before?.[key], after?.[key])) changes.push(key);
	}
	for (const key of CAMPAIGN_RULE_GOVERNED_SETTING_KEYS) {
		if (!isJsonEqual(getGovernedSettingValue(before, key), getGovernedSettingValue(after, key))) changes.push(`settings.${key}`);
	}
	if (!isJsonEqual(getRuleCreatedCustomSkills(before), getRuleCreatedCustomSkills(after))) {
		changes.push(`customSkills[autoSource=${LINGUISTICS_AUTO_SOURCE}]`);
	}
	return changes;
}

/**
 * Server fence for character writes that change a rule-governed field (ADR 0015, D0-F9
 * addendum). A schema-v2 campaign write that changes one must name the campaign's active rules
 * version — the top-level `rulesVersionId`, else a campaign carry basis — exactly as a carry
 * write must, so a writer that has not seen the current rules is sent back to refresh.
 *
 * It checks identity only. Exhaustion values are not range-checked against the campaign cap:
 * the stored level is read through `clampExhaustionLevel` on every surface, the Sheet clamps
 * increases against the overlaid settings, and a value check could permanently reject a level
 * the Sheet legitimately wrote under the previous rules version (a stale-and-retried save, or a
 * decrement from a grandfathered over-cap level).
 * @returns {?object} The authoritative decision, or null when the fence does not apply.
 */
export function assertCampaignRuleGovernedWriteFence ({rulesVersion, before, after, rulesVersionId = null, protocolVersion}) {
	if (!rulesVersion || Number(rulesVersion.schemaVersion) < 2) return null;
	if (!getCampaignRuleGovernedChanges({before, after}).length) return null;
	const carryBasis = after?.carry?.basis;
	const expectedRulesVersionId = (typeof rulesVersionId === "string" && rulesVersionId)
		? rulesVersionId
		: (carryBasis?.kind === "campaign" && typeof carryBasis.rulesVersionId === "string" && carryBasis.rulesVersionId)
			? carryBasis.rulesVersionId
			: null;
	if (!expectedRulesVersionId) throwMissingRulesVersionIdentity();
	return getAuthoritativeCampaignRuleDecision({rulesVersion, personalSettings: after?.settings, expectedRulesVersionId, protocolVersion});
}

/**
 * Prepare a document crossing a campaign boundary without carrying an authority summary from
 * the source world into the destination. A summary is reusable only when the immutable policy
 * identity is unchanged; otherwise it is removed so the destination projector fails closed until
 * the Character Sheet recalculates it under the destination overlay.
 *
 * This helper is deliberately shared by the memory and PostgreSQL transition paths. It performs
 * no writes and returns a cloned document, allowing callers to reject or commit atomically.
 */
export function prepareCampaignTransitionData ({
	data,
	rulesVersion,
	brewBundleHash = null,
	protocolVersion = CAMPAIGN_RULE_PROTOCOL_VERSION,
}) {
	const prepared = structuredClone(data);
	if (!prepared?.carry) return prepared;
	const basis = prepared.carry?.basis;
	if (
		rulesVersion
		&& Number(rulesVersion.schemaVersion) >= 2
		&& basis?.kind === "campaign"
		&& basis.rulesVersionId === rulesVersion.id
		&& basis.brewBundleHash === brewBundleHash
	) {
		assertCampaignRuleWriteFence({rulesVersion, data: prepared, protocolVersion});
		return prepared;
	}
	// A detached, malformed, absent, or source-campaign basis cannot be trusted in the
	// destination. Dropping only the derived authority block preserves every character input.
	delete prepared.carry;
	return prepared;
}
