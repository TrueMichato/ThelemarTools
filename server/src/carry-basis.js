import {
	computeCarrySettingsDigest,
	createCampaignCarryBasis,
	createDetachedCarryBasis,
} from "../../js/hub/hub-carry-authority.js";
import {
	CAMPAIGN_RULE_PROTOCOL_VERSION,
	getCampaignSettingsOverlay,
} from "../../js/hub/hub-campaign-rule-evaluator.js";
import {getAuthoritativeCampaignRuleDecision} from "./campaign-rule-authority.js";

/**
 * Everything a read-time projection of a stored character needs from the campaign around it:
 * the carry basis its summary must match, and the campaign settings overlay its derived
 * statistics (skills, saves, AC, ...) must be computed under.
 *
 * Both come from ONE rules decision, so a projection cannot show a carry summary trusted
 * under the campaign's rules beside a TGTT-gated skill (Linguistics) computed under the
 * owner's personal settings. The overlay is the decision's effective settings — the values
 * `CharacterSheetState.setCampaignSettingsOverlay()` writes over the stored settings — so the
 * state the projector derives from reports exactly the settings the carry digest hashes.
 *
 * `campaignSettingsOverlay` is null for a detached character and for a campaign with no
 * active rules version: the owner's own settings are already the effective ones there.
 *
 * Fails closed. A rules version the server cannot evaluate (unsupported schema/catalog, an
 * unknown or invalid rule) makes `getAuthoritativeCampaignRuleDecision` throw, so no
 * projection is ever derived from personal settings in its place. This mirrors the Character
 * Sheet and DM Screen, which treat a blocking decision as "rules unavailable" rather than
 * falling back to personal settings.
 *
 * @param {{character: object, campaign: ?object, rulesVersion: ?object, brewBundle: ?object}} params
 * @returns {{expectedBasis: object, campaignSettingsOverlay: ?object}}
 */
export function getCharacterProjectionContext ({character, campaign = null, rulesVersion = null, brewBundle = null} = {}) {
	const {ownSettings, decision, effectiveSettings} = getEffectiveSettingsDecision({character, rulesVersion});

	// A character with no campaign has no overlay and no brew bundle, so its own settings are
	// already the effective ones. This is an explicit variant rather than a campaign basis
	// full of nulls, so "belongs to no campaign" can never be mistaken for "campaign whose
	// context we failed to resolve".
	if (!decision) {
		return {
			expectedBasis: createDetachedCarryBasis({settingsDigest: computeCarrySettingsDigest(ownSettings)}),
			campaignSettingsOverlay: null,
		};
	}

	return {
		expectedBasis: createCampaignCarryBasis({
			// A campaign with no active rules version or no brew bundle yields null here, which
			// is a real observed state rather than a placeholder: if a DM activates one later,
			// the recorded null stops matching and every summary authored before it correctly
			// falls out of trust until its owner's sheet saves again.
			rulesVersionId: rulesVersion?.id ?? campaign?.activeRulesVersionId ?? null,
			brewBundleHash: brewBundle?.contentHash ?? null,
			settingsDigest: computeCarrySettingsDigest(effectiveSettings),
		}),
		// Null for an inactive decision (no active rules version); the evaluator only yields an
		// overlay for a closed, compliant, non-blocking decision.
		campaignSettingsOverlay: getCampaignSettingsOverlay(decision),
	};
}

function getEffectiveSettingsDecision ({character, rulesVersion = null}) {
	const settings = character?.data?.settings;
	const ownSettings = settings && typeof settings === "object" && !Array.isArray(settings) ? settings : {};
	if (!character?.campaignId) return {ownSettings, decision: null, effectiveSettings: ownSettings};

	const decision = getAuthoritativeCampaignRuleDecision({
		rulesVersion,
		personalSettings: ownSettings,
		// This is an internal server evaluation, not an unversioned client write. It still
		// names the exact protocol contract used to evaluate the active policy.
		protocolVersion: CAMPAIGN_RULE_PROTOCOL_VERSION,
		surface: "characterOpen",
	});
	return {ownSettings, decision, effectiveSettings: {...ownSettings, ...decision.effectiveSettings}};
}

/**
 * The settings a stored character is governed by right now: its own settings with the active
 * campaign rules overlay written over them — the same effective settings the projection and
 * carry digest use. A detached character's own settings are the effective ones.
 *
 * Fails closed exactly like `getCharacterProjectionContext`: a rules version the server cannot
 * evaluate throws rather than falling back to personal settings.
 *
 * @param {{character: object, rulesVersion: ?object}} params
 * @returns {object}
 */
export function getCharacterEffectiveSettings ({character, rulesVersion = null} = {}) {
	return getEffectiveSettingsDecision({character, rulesVersion}).effectiveSettings;
}

const RULES_DEPENDENT_OPERATION_KINDS = new Set(["exhaustion.adjust"]);

/**
 * Whether applying the semantic operation reads a rules setting, so a store resolves the active
 * rules version only for the kinds that need it.
 * @param {{kind: string}} operation
 * @returns {boolean}
 */
export function isRulesDependentSemanticOperation (operation) {
	return RULES_DEPENDENT_OPERATION_KINDS.has(operation?.kind);
}

/**
 * The effective settings a semantic operation must be applied under, or `undefined` when its
 * kind reads no rules setting. Only rules-dependent kinds evaluate the campaign policy, so an
 * unevaluable rules version fails those closed without newly refusing every other kind.
 *
 * @param {{operation: {kind: string}, character: object, rulesVersion: ?object}} params
 * @returns {object|undefined}
 */
export function getSemanticOperationEffectiveSettings ({operation, character, rulesVersion = null}) {
	if (!isRulesDependentSemanticOperation(operation)) return undefined;
	return getCharacterEffectiveSettings({character, rulesVersion});
}

/**
 * The basis a character's carry summary must match in order to be trusted right now.
 *
 * Campaign rules activation and brew-bundle rotation change carry inputs — the Thelemar
 * capacity rule via the settings overlay, material-projected item weights via the brew's
 * material catalog — **without touching the character document at all**. Document-level
 * invalidation therefore structurally cannot see them, so freshness is established by
 * comparing the context the summary was authored in against the context that is live.
 *
 * Only scalars are compared. The server never recomputes carry arithmetic: doing so would
 * recreate the divergent second implementation this contract exists to remove.
 *
 * The settings digest must be computed over the *effective* settings, exactly as the sheet
 * sees them. `CharacterSheetState.setCampaignSettingsOverlay()` writes campaign rule values
 * over the character's own settings and `getSettings()` returns the result, while
 * `toJson()` restores the character's originals — so the stored document holds the
 * character's settings and the overlay must be re-applied here to reach the same digest.
 * See {@link getCharacterProjectionContext}, which also yields that overlay for derived stats.
 *
 * @param {{character: object, campaign: ?object, rulesVersion: ?object, brewBundle: ?object}} params
 * @returns {object} A basis suitable for `resolveCarryAuthority`.
 */
export function getExpectedCarryBasis (params = {}) {
	return getCharacterProjectionContext(params).expectedBasis;
}
