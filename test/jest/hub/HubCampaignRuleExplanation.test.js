import {
	CAMPAIGN_RULE_EVALUATOR_VERSION,
	CAMPAIGN_RULE_PROTOCOL_VERSION,
	evaluateCampaignRules,
	getCampaignSettingsOverlayFromRulesVersion,
} from "../../../js/hub/hub-campaign-rule-evaluator.js";
import {
	CAMPAIGN_RULES_POLICY_CAPABILITY,
	TGTT_SUBRULE_SETTING_KEYS,
	createDefaultCampaignRulesPolicy,
	isTgttMasterEnabled,
	isTgttSubruleEffective,
	normalizeExhaustionRulesSetting,
} from "../../../js/hub/hub-campaign-rules.js";
import {getCampaignRuleSettingExplanations} from "../../../js/hub/hub-campaign-rule-explanation.js";

const SETTING_KEYS = ["enableTgtt", "exhaustionRules", ...TGTT_SUBRULE_SETTING_KEYS];

function legacyVersion (rules) {
	return {id: "legacy-1", version: 1, schemaVersion: 1, catalogVersion: 1, rules};
}

function decidedV2 (mutate = () => {}) {
	const policy = createDefaultCampaignRulesPolicy();
	mutate(policy);
	const rulesVersion = {id: "rules-v2", version: 2, schemaVersion: 2, catalogVersion: 1, rules: policy};
	rulesVersion.ruleDecision = evaluateCampaignRules({
		capabilities: [CAMPAIGN_RULES_POLICY_CAPABILITY],
		personalSettings: {},
		protocolVersion: CAMPAIGN_RULE_PROTOCOL_VERSION,
		rulesVersion,
		surface: "dmProjection",
	});
	return rulesVersion;
}

function bySetting (explanations) {
	return Object.fromEntries(explanations.settings.map(row => [row.settingKey, row]));
}

describe("shared TGTT setting dependency helper", () => {
	it("states the missing-master default instead of letting each surface guess", () => {
		expect(isTgttMasterEnabled({})).toBe(false);
		expect(isTgttMasterEnabled({}, {isMissingMasterOn: true})).toBe(true);
		expect(isTgttMasterEnabled({enableTgtt: false}, {isMissingMasterOn: true})).toBe(false);
		expect(isTgttSubruleEffective({thelemar_jumping: true}, "thelemar_jumping")).toBe(false);
		expect(isTgttSubruleEffective({thelemar_jumping: true}, "thelemar_jumping", {isMissingMasterOn: true})).toBe(true);
		expect(isTgttSubruleEffective({enableTgtt: true, thelemar_jumping: false}, "thelemar_jumping")).toBe(false);
		expect(isTgttSubruleEffective({enableTgtt: true, thelemar_jumping: true}, "thelemar_jumping")).toBe(true);
		expect(isTgttSubruleEffective({enableTgtt: true, exhaustionRules: "thelemar"}, "exhaustionRules")).toBe(false);
	});

	it("accepts the legacy Party Tracker exhaustion alias as the catalog 2014 value", () => {
		expect(normalizeExhaustionRulesSetting("standard")).toBe("2014");
		expect(normalizeExhaustionRulesSetting("2014")).toBe("2014");
		expect(normalizeExhaustionRulesSetting("thelemar")).toBe("thelemar");
		expect(normalizeExhaustionRulesSetting("future")).toBeNull();
	});
});

describe("campaign rule configured vs effective explanations", () => {
	it("returns null in local mode and unavailable when no closed overlay can be built", () => {
		expect(getCampaignRuleSettingExplanations(null)).toBeNull();
		expect(getCampaignRuleSettingExplanations({id: "v2", version: 1, schemaVersion: 2, catalogVersion: 1, rules: {}}))
			.toEqual({status: "unavailable", settings: []});
	});

	it("always gives both surfaces an explicit boolean TGTT master and every governed key", () => {
		for (const rulesVersion of [legacyVersion({}), legacyVersion({exhaustionRules: "2024"}), {id: "old", rules: {}}, decidedV2()]) {
			const overlay = getCampaignSettingsOverlayFromRulesVersion(rulesVersion);
			expect(Object.keys(overlay).sort()).toEqual([...SETTING_KEYS].sort());
			expect(typeof overlay.enableTgtt).toBe("boolean");
		}
	});

	it("keeps legacy Thelemar exhaustion in the overlay but explains it as inert, with 2024 in effect, while TGTT is off", () => {
		const rulesVersion = legacyVersion({
			enableTgtt: false,
			exhaustionRules: "thelemar",
			thelemar_jumping: true,
			thelemar_criticalRolls: false,
		});
		const before = structuredClone(rulesVersion);
		expect(getCampaignSettingsOverlayFromRulesVersion(rulesVersion)).toMatchObject({
			enableTgtt: false,
			exhaustionRules: "thelemar",
			thelemar_jumping: false,
		});

		const explanations = getCampaignRuleSettingExplanations(rulesVersion);
		expect(explanations.status).toBe("applied");
		const rows = bySetting(explanations);
		expect(rows.exhaustionRules).toMatchObject({
			ruleId: "rules.exhaustion.system",
			configured: "thelemar",
			effective: "2024",
			state: "inert",
		});
		expect(rows.exhaustionRules.reason).toMatch(/Thelemar \(TGTT\) rules are off.*2024 exhaustion applies/);
		expect(rows.thelemar_jumping).toMatchObject({configured: true, effective: false, state: "inert"});
		expect(rows.thelemar_criticalRolls).toMatchObject({configured: false, effective: false, state: "applied"});
		expect(rows.enableTgtt).toMatchObject({configured: false, effective: false, state: "applied", reason: null});
		expect(rulesVersion).toEqual(before);
	});

	it("explains a schema-v2 decision without reading or adding wire envelope keys", () => {
		const rulesVersion = decidedV2(policy => {
			policy.rules.find(rule => rule.id === "tgtt.enabled").parameters.enabled = false;
			policy.rules.find(rule => rule.id === "rules.exhaustion.system").parameters.system = "2014";
		});
		const decisionKeys = Object.keys(rulesVersion.ruleDecision).sort();
		const rows = bySetting(getCampaignRuleSettingExplanations(rulesVersion));
		expect(rows.exhaustionRules).toMatchObject({configured: "2014", effective: "2014", state: "applied"});
		expect(rows.thelemar_carryWeight).toMatchObject({configured: true, effective: false, state: "inert"});
		expect(Object.keys(rulesVersion.ruleDecision).sort()).toEqual(decisionKeys);
		expect(decisionKeys).toEqual([
			"appliedRules", "blocking", "effectiveSettings", "errors", "evaluatorVersion",
			"policyIdentity", "schemaVersion", "status", "surface",
		]);
		expect(rulesVersion.ruleDecision.evaluatorVersion).toBe(CAMPAIGN_RULE_EVALUATOR_VERSION);
		expect(CAMPAIGN_RULE_EVALUATOR_VERSION).toBe("1");
	});
});
