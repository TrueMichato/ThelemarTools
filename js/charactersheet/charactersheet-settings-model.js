import {getCampaignRuleSettingExplanations} from "../hub/hub-campaign-rule-explanation.js";
import {getTgttSubruleSetting, isTgttMasterEnabled, normalizeExhaustionRulesSetting} from "../hub/hub-campaign-rules.js";
import {getEffectiveExhaustionSystem} from "../rules/rules-exhaustion.js";

const EXHAUSTION_RULE_LABELS = Object.freeze({
	"2024": "2024",
	"2014": "2014",
	"thelemar": "Thelemar",
});

export const SHEET_CAMPAIGN_MANAGED_NOTE = "Managed by the active campaign. Changes here are disabled, and the campaign's values are not saved to this character.";

function getRuleValueLabel (settingKey, value) {
	if (settingKey === "exhaustionRules") {
		return EXHAUSTION_RULE_LABELS[normalizeExhaustionRulesSetting(value)] ?? String(value);
	}
	return value ? "On" : "Off";
}

/**
 * Read model for the Sheet's rule controls (settings modal and play-mode drawer). Values come from
 * the shared TGTT gate helpers, so they mirror what every surface plays: a missing master is on,
 * and a missing sub-toggle takes its `TGTT_SUBRULE_MISSING_DEFAULTS` entry (encumbrance tiers on,
 * the rest off). Sub-toggles show their configured value, not the master-gated effective value. When a campaign overlay governs a setting,
 * the control is marked managed and `campaignRules` explains the effective value, the configured
 * value when they differ, and why. Pure: never writes to `settings`.
 *
 * @param {object} opts
 * @param {object} opts.settings The Sheet's current (possibly overlaid) settings.
 * @param {?object} [opts.rulesVersion] Active campaign rules version, or null in local mode.
 * @param {string[]} [opts.managedSettingKeys] Keys the installed campaign overlay governs.
 */
export function getSheetRuleSettingsModel ({settings, rulesVersion = null, managedSettingKeys = []}) {
	const s = settings || {};
	const managed = new Set(managedSettingKeys);
	const values = {
		enableTgtt: isTgttMasterEnabled(s, {isMissingMasterOn: true}),
		exhaustionRules: getEffectiveExhaustionSystem(s),
		thelemar_carryWeight: getTgttSubruleSetting(s, "thelemar_carryWeight"),
		thelemar_encumbranceTiers: getTgttSubruleSetting(s, "thelemar_encumbranceTiers"),
		thelemar_jumping: getTgttSubruleSetting(s, "thelemar_jumping"),
		thelemar_linguisticsBonus: getTgttSubruleSetting(s, "thelemar_linguisticsBonus"),
		thelemar_criticalRolls: getTgttSubruleSetting(s, "thelemar_criticalRolls"),
	};
	const controls = Object.fromEntries(Object.entries(values)
		.map(([key, value]) => [key, {value, isManaged: managed.has(key)}]));

	const isCampaignManaged = managed.size > 0;
	const explanations = isCampaignManaged ? getCampaignRuleSettingExplanations(rulesVersion) : null;
	const campaignRules = explanations?.status === "applied"
		? explanations.settings
			.filter(row => managed.has(row.settingKey))
			.map(row => ({
				settingKey: row.settingKey,
				label: row.label,
				state: row.state,
				effectiveLabel: getRuleValueLabel(row.settingKey, row.effective),
				configuredLabel: row.configured !== row.effective ? getRuleValueLabel(row.settingKey, row.configured) : null,
				reason: row.reason,
			}))
		: [];

	return {
		isCampaignManaged,
		note: isCampaignManaged ? SHEET_CAMPAIGN_MANAGED_NOTE : null,
		controls,
		campaignRules,
	};
}
