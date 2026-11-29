import {getCampaignSettingsOverlayFromRulesVersion} from "./hub-campaign-rule-evaluator.js";
import {
	TGTT_SUBRULE_SETTING_KEYS,
	isTgttMasterEnabled,
	normalizeExhaustionRulesSetting,
	projectCampaignSettings,
} from "./hub-campaign-rules.js";
import {getEffectiveExhaustionSystem} from "../rules/rules-exhaustion.js";

// Client-only presentation layer: derives "configured vs effective" from the closed decision and the
// published policy without adding keys to the wire envelope, so older clients keep validating it.

const SETTING_ROWS = Object.freeze([
	{settingKey: "enableTgtt", ruleId: "tgtt.enabled", label: "Thelemar (TGTT) rules"},
	{settingKey: "exhaustionRules", ruleId: "rules.exhaustion.system", label: "Exhaustion rules"},
	{settingKey: "thelemar_carryWeight", ruleId: "tgtt.carry-weight", label: "TGTT carry weight"},
	{settingKey: "thelemar_encumbranceTiers", ruleId: "tgtt.encumbrance-tiers", label: "TGTT encumbrance tiers"},
	{settingKey: "thelemar_jumping", ruleId: "tgtt.jumping", label: "TGTT jumping"},
	{settingKey: "thelemar_linguisticsBonus", ruleId: "tgtt.linguistics-bonus", label: "TGTT linguistics bonus"},
	{settingKey: "thelemar_criticalRolls", ruleId: "tgtt.critical-rolls", label: "TGTT critical rolls"},
].map(row => Object.freeze(row)));

export const CAMPAIGN_RULE_EXPLANATION_SETTING_KEYS = Object.freeze(SETTING_ROWS.map(row => row.settingKey));

export const CAMPAIGN_RULE_INERT_REASON = "Inactive because Thelemar (TGTT) rules are off in this campaign.";
export const CAMPAIGN_RULE_INERT_EXHAUSTION_REASON = "Thelemar exhaustion is inactive because Thelemar (TGTT) rules are off in this campaign; 2024 exhaustion applies.";

function getConfiguredSettings (rulesVersion, overlay) {
	try {
		return projectCampaignSettings({
			schemaVersion: rulesVersion.schemaVersion ?? 1,
			rules: rulesVersion.policy ?? rulesVersion.rules,
		});
	} catch {
		return overlay;
	}
}

function getRowState ({settingKey, configured, effective, effectiveSettings}) {
	if (isTgttMasterEnabled(effectiveSettings, {isMissingMasterOn: true})) return {state: "applied", reason: null};
	if (TGTT_SUBRULE_SETTING_KEYS.includes(settingKey) && configured === true && effective === false) {
		return {state: "inert", reason: CAMPAIGN_RULE_INERT_REASON};
	}
	if (settingKey === "exhaustionRules" && normalizeExhaustionRulesSetting(configured) === "thelemar" && effective !== "thelemar") {
		return {state: "inert", reason: CAMPAIGN_RULE_INERT_EXHAUSTION_REASON};
	}
	return {state: "applied", reason: null};
}

/**
 * Explain each campaign-governed setting for display: what the campaign configured, what is
 * effective on this surface, and why they differ. Returns `null` when no campaign rules are active
 * and `{status: "unavailable"}` when the active rules cannot be applied by this client.
 */
export function getCampaignRuleSettingExplanations (rulesVersion) {
	if (!rulesVersion) return null;
	const effectiveSettings = getCampaignSettingsOverlayFromRulesVersion(rulesVersion);
	if (!effectiveSettings) return {status: "unavailable", settings: []};
	const configuredSettings = getConfiguredSettings(rulesVersion, effectiveSettings);
	return {
		status: "applied",
		settings: SETTING_ROWS.map(({settingKey, ruleId, label}) => {
			const configured = configuredSettings[settingKey];
			// Exhaustion is gated where it is consumed (js/rules/rules-exhaustion.js), not by the
			// evaluator, so the effective system comes from the shared module.
			const effective = settingKey === "exhaustionRules"
				? getEffectiveExhaustionSystem(effectiveSettings)
				: effectiveSettings[settingKey];
			return {
				ruleId,
				settingKey,
				label,
				configured,
				effective,
				...getRowState({settingKey, configured, effective, effectiveSettings}),
			};
		}),
	};
}
