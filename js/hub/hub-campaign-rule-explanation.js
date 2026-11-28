import {getCampaignSettingsOverlayFromRulesVersion} from "./hub-campaign-rule-evaluator.js";
import {
	TGTT_SUBRULE_SETTING_KEYS,
	projectCampaignSettings,
} from "./hub-campaign-rules.js";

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
export const CAMPAIGN_RULE_LEGACY_UNGATED_EXHAUSTION_REASON = "Legacy campaign rules apply Thelemar exhaustion even though Thelemar (TGTT) rules are off. Republish the campaign rules to choose an exhaustion system explicitly.";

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
	if (effectiveSettings.enableTgtt !== false) return {state: "applied", reason: null};
	if (TGTT_SUBRULE_SETTING_KEYS.includes(settingKey) && configured === true && effective === false) {
		return {state: "inert", reason: CAMPAIGN_RULE_INERT_REASON};
	}
	if (settingKey === "exhaustionRules" && effective === "thelemar") {
		return {state: "legacyUngated", reason: CAMPAIGN_RULE_LEGACY_UNGATED_EXHAUSTION_REASON};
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
			const effective = effectiveSettings[settingKey];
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
