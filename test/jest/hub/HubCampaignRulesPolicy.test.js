import {
	CAMPAIGN_PEER_TARGETING_RULE_ID,
	CAMPAIGN_RULES_CATALOG,
	CAMPAIGN_RULES_CATALOG_VERSION,
	CAMPAIGN_RULES_POLICY_SCHEMA_VERSION,
	CampaignRulesPolicyError,
	DEFAULT_CAMPAIGN_SETTINGS,
	adaptLegacyCampaignRules,
	createDefaultCampaignRulesPolicy,
	diffCampaignRulesPolicies,
	getCampaignRulesPolicy,
	getCampaignRulesPolicySummary,
	isCampaignPeerTargetingEnabled,
	isPublicRulesVersionPeerTargetingDisabled,
	normalizeCampaignRulesPolicy,
	normalizeLegacyCampaignSettings,
	projectCampaignSettings,
} from "../../../js/hub/hub-campaign-rules.js";

const STABLE_RULE_IDS = [
	"content.sources.allowed",
	"content.species.allowed",
	"content.editions.allowed",
	"tgtt.enabled",
	"rules.exhaustion.system",
	"tgtt.carry-weight",
	"tgtt.encumbrance-tiers",
	"tgtt.jumping",
	"tgtt.linguistics-bonus",
	"tgtt.critical-rolls",
	"peer-targeting.enabled",
];

function getPolicyWith (ruleId, value) {
	const policy = createDefaultCampaignRulesPolicy();
	const selection = policy.rules.find(rule => rule.id === ruleId);
	const definition = CAMPAIGN_RULES_CATALOG.find(rule => rule.id === ruleId);
	selection.parameters[definition.parameter.key] = value;
	return policy;
}

describe("Campaign rules policy catalog", () => {
	it("defines one closed, versioned catalog with stable IDs and truthful lifecycle labels", () => {
		expect(CAMPAIGN_RULES_CATALOG_VERSION).toBe(2);
		expect(CAMPAIGN_RULES_POLICY_SCHEMA_VERSION).toBe(2);
		expect(CAMPAIGN_RULES_CATALOG.map(rule => rule.id)).toEqual(STABLE_RULE_IDS);
		expect(new Set(CAMPAIGN_RULES_CATALOG.map(rule => rule.id)).size).toBe(STABLE_RULE_IDS.length);
		for (const rule of CAMPAIGN_RULES_CATALOG) {
			expect(rule).toEqual(expect.objectContaining({
				id: expect.any(String),
				ruleSchemaVersion: 1,
				category: expect.stringMatching(/^(content|core|thelemar|play)$/),
				applicability: expect.objectContaining({editions: expect.any(Array), scope: "campaign"}),
				title: expect.any(String),
				summary: expect.any(String),
				details: expect.any(String),
				lifecycle: expect.stringMatching(/^(implemented_enforced|implemented_advisory|informational_planned|unavailable)$/),
				supportLabel: expect.stringMatching(/^(Enforced|Advisory|Planned)$/),
				parameter: expect.objectContaining({key: expect.any(String), type: expect.any(String)}),
				implementationStatus: expect.any(Object),
				compatibility: expect.any(Object),
			}));
		}
		expect(CAMPAIGN_RULES_CATALOG.filter(rule => rule.category === "content"))
			.toEqual(expect.arrayContaining([
				expect.objectContaining({id: "content.sources.allowed", isSelectable: true, supportLabel: "Enforced"}),
				expect.objectContaining({id: "content.species.allowed", isSelectable: true, supportLabel: "Enforced"}),
				expect.objectContaining({id: "content.editions.allowed", isSelectable: true, supportLabel: "Enforced"}),
			]));
	});

	it("adapts schema-v1 settings without semantic drift and projects schema-v2 back for old clients", () => {
		const legacy = {
			enableTgtt: false,
			exhaustionRules: "2024",
			thelemar_carryWeight: true,
			thelemar_encumbranceTiers: false,
			thelemar_jumping: false,
			thelemar_linguisticsBonus: true,
			thelemar_criticalRolls: false,
		};
		const policy = adaptLegacyCampaignRules(legacy);
		expect(policy).toEqual(expect.objectContaining({
			schemaVersion: 2,
			catalogVersion: 1,
			rules: expect.any(Array),
			notes: [],
		}));
		expect(projectCampaignSettings({schemaVersion: 2, rules: policy})).toEqual(legacy);
		expect(projectCampaignSettings({schemaVersion: 1, rules: {exhaustionRules: "2014"}})).toEqual({
			...DEFAULT_CAMPAIGN_SETTINGS,
			exhaustionRules: "2014",
		});
	});

	it("keeps every schema-v1 accepted default combination readable without weakening schema-v2 publication", () => {
		const legacy = {enableTgtt: false};
		const policy = adaptLegacyCampaignRules(legacy);
		expect(policy.rules.find(rule => rule.id === "tgtt.enabled").parameters.enabled).toBe(false);
		expect(policy.rules.find(rule => rule.id === "rules.exhaustion.system").parameters.system).toBe("thelemar");
		expect(projectCampaignSettings({schemaVersion: 1, rules: legacy})).toEqual({
			...DEFAULT_CAMPAIGN_SETTINGS,
			enableTgtt: false,
		});
		expect(getCampaignRulesPolicySummary(policy).rules).toEqual(expect.arrayContaining([
			expect.objectContaining({id: "tgtt.enabled", value: "Off"}),
			expect.objectContaining({id: "rules.exhaustion.system", value: "Thelemar"}),
		]));
		expect(() => normalizeCampaignRulesPolicy(policy)).toThrow(expect.objectContaining({
			code: "RULES_COMBINATION_UNSUPPORTED",
		}));
	});

	it("keeps pre-enforcement schema-v2 carry modes readable without accepting them for new publication", () => {
		const historical = createDefaultCampaignRulesPolicy();
		historical.rules.find(rule => rule.id === "tgtt.carry-weight").mode = "advisory";
		historical.rules.find(rule => rule.id === "tgtt.encumbrance-tiers").mode = "advisory";

		expect(() => normalizeCampaignRulesPolicy(historical)).toThrow(expect.objectContaining({
			code: "RULES_MODE_UNSUPPORTED",
		}));
		const readable = getCampaignRulesPolicy({schemaVersion: 2, rules: historical});
		expect(readable.rules.filter(rule => ["tgtt.carry-weight", "tgtt.encumbrance-tiers"].includes(rule.id)))
			.toEqual([
				expect.objectContaining({id: "tgtt.carry-weight", mode: "advisory"}),
				expect.objectContaining({id: "tgtt.encumbrance-tiers", mode: "advisory"}),
			]);
		expect(getCampaignRulesPolicySummary(historical).rules).toEqual(expect.arrayContaining([
			expect.objectContaining({id: "tgtt.carry-weight", supportLabel: "Advisory"}),
			expect.objectContaining({id: "tgtt.encumbrance-tiers", supportLabel: "Advisory"}),
		]));
		const publicationDraft = structuredClone(historical);
		publicationDraft.rules.find(rule => rule.id === "tgtt.carry-weight").mode = "enforced";
		publicationDraft.rules.find(rule => rule.id === "tgtt.encumbrance-tiers").mode = "enforced";
		expect(diffCampaignRulesPolicies({before: historical, after: publicationDraft})).toEqual([
			expect.objectContaining({ruleId: "tgtt.carry-weight", before: "On (Advisory)", after: "On (Enforced)"}),
			expect.objectContaining({ruleId: "tgtt.encumbrance-tiers", before: "On (Advisory)", after: "On (Enforced)"}),
		]);
	});

	it("rejects unknown, malformed, duplicate, and incorrectly-modeled selections", () => {
		const cases = [
			{
				code: "RULES_UNKNOWN",
				mutate: policy => policy.rules[0].id = "unknown.rule",
			},
			{
				code: "RULES_PARAMETER_INVALID",
				mutate: policy => policy.rules[0].parameters.enabled = "yes",
			},
			{
				code: "RULES_INVALID",
				mutate: policy => policy.rules.push(structuredClone(policy.rules[0])),
			},
			{
				code: "RULES_MODE_UNSUPPORTED",
				mutate: policy => policy.rules[0].mode = "advisory",
			},
			{
				code: "RULES_MODE_UNSUPPORTED",
				mutate: policy => policy.rules.find(rule => rule.id === "rules.exhaustion.system").mode = "enforced",
			},
		];
		for (const {code, mutate} of cases) {
			const policy = createDefaultCampaignRulesPolicy();
			mutate(policy);
			expect(() => normalizeCampaignRulesPolicy(policy)).toThrow(expect.objectContaining({
				name: "CampaignRulesPolicyError",
				code,
			}));
		}
	});

	it("rejects unsupported dependency combinations atomically", () => {
		const tgttOff = getPolicyWith("tgtt.enabled", false);
		expect(() => normalizeCampaignRulesPolicy(tgttOff)).toThrow(expect.objectContaining({
			code: "RULES_COMBINATION_UNSUPPORTED",
			details: {ruleId: "rules.exhaustion.system", requiresRuleId: "tgtt.enabled"},
		}));
		const validTgttOff = getPolicyWith("tgtt.enabled", false);
		validTgttOff.rules.find(rule => rule.id === "rules.exhaustion.system").parameters.system = "2024";
		expect(normalizeCampaignRulesPolicy(validTgttOff)).toEqual(validTgttOff);

		const carryOff = getPolicyWith("tgtt.carry-weight", false);
		expect(() => normalizeCampaignRulesPolicy(carryOff)).toThrow(expect.objectContaining({
			code: "RULES_COMBINATION_UNSUPPORTED",
			details: {ruleId: "tgtt.encumbrance-tiers", requiresRuleId: "tgtt.carry-weight"},
		}));
		carryOff.rules.find(rule => rule.id === "tgtt.encumbrance-tiers").parameters.enabled = false;
		expect(normalizeCampaignRulesPolicy(carryOff)).toEqual(carryOff);

		const legacyCarryCombination = {
			thelemar_carryWeight: false,
			thelemar_encumbranceTiers: true,
		};
		expect(projectCampaignSettings({schemaVersion: 1, rules: legacyCarryCombination})).toEqual({
			...DEFAULT_CAMPAIGN_SETTINGS,
			...legacyCarryCombination,
		});
		const historicalV2 = createDefaultCampaignRulesPolicy();
		historicalV2.rules.find(rule => rule.id === "tgtt.carry-weight").parameters.enabled = false;
		expect(() => normalizeCampaignRulesPolicy(historicalV2)).toThrow(expect.objectContaining({
			code: "RULES_COMBINATION_UNSUPPORTED",
		}));
		expect(projectCampaignSettings({schemaVersion: 2, rules: historicalV2})).toEqual({
			...DEFAULT_CAMPAIGN_SETTINGS,
			thelemar_carryWeight: false,
		});
	});

	it("produces bounded player summaries and explainable before/after diffs", () => {
		const before = createDefaultCampaignRulesPolicy();
		const after = getPolicyWith("tgtt.jumping", false);
		const summary = getCampaignRulesPolicySummary(after);
		expect(summary.rules).toEqual(expect.arrayContaining([
			{id: "tgtt.jumping", title: "Thelemar jumping", value: "Off", supportLabel: "Advisory"},
		]));
		expect(JSON.stringify(summary)).not.toMatch(/details|explanation|createdBy|account/i);
		expect(diffCampaignRulesPolicies({before, after})).toEqual([{
			ruleId: "tgtt.jumping",
			title: "Thelemar jumping",
			before: "On",
			after: "Off",
		}]);
	});

	it("diffs already-stored legacy targets compatibly without weakening publication validation", () => {
		const active = createDefaultCampaignRulesPolicy();
		const historical = adaptLegacyCampaignRules({enableTgtt: false});
		expect(() => diffCampaignRulesPolicies({before: active, after: historical})).toThrow(expect.objectContaining({
			code: "RULES_COMBINATION_UNSUPPORTED",
		}));
		expect(diffCampaignRulesPolicies({
			before: active,
			after: historical,
			isAfterStoredPolicy: true,
		})).toEqual([{
			ruleId: "tgtt.enabled",
			title: "Thelemar rules",
			before: "On",
			after: "Off",
		}]);
	});

	it("bounds and sanitizes policy notes", () => {
		const policy = createDefaultCampaignRulesPolicy();
		policy.notes = [{id: "campaign.rest", title: "Rest pacing", explanation: "Long rests usually require a safe location."}];
		expect(normalizeCampaignRulesPolicy(policy).notes).toEqual(policy.notes);
		policy.notes[0].explanation = "<script>alert(1)</script>";
		expect(() => normalizeCampaignRulesPolicy(policy)).toThrow(CampaignRulesPolicyError);
	});
});

describe("DM peer-targeting switch (catalog 2)", () => {
	const OFF = {id: CAMPAIGN_PEER_TARGETING_RULE_ID, ruleSchemaVersion: 1, mode: "enforced", parameters: {enabled: false}};
	const ON = {...OFF, parameters: {enabled: true}};

	function getPolicyWithTargeting (selection, catalogVersion = 2) {
		const policy = createDefaultCampaignRulesPolicy();
		policy.catalogVersion = catalogVersion;
		policy.rules.push(selection);
		return policy;
	}

	it("keeps untouched policies byte-identical catalog 1 and treats the absent rule as On", () => {
		const policy = createDefaultCampaignRulesPolicy();
		expect(policy.catalogVersion).toBe(1);
		expect(policy.rules.map(rule => rule.id)).not.toContain(CAMPAIGN_PEER_TARGETING_RULE_ID);
		expect(normalizeCampaignRulesPolicy(policy)).toEqual(policy);
		expect(isCampaignPeerTargetingEnabled({schemaVersion: 2, rules: policy})).toBe(true);
		expect(isCampaignPeerTargetingEnabled({schemaVersion: 1, rules: {}})).toBe(true);
		expect(isCampaignPeerTargetingEnabled({schemaVersion: 1, rules: {...DEFAULT_CAMPAIGN_SETTINGS}})).toBe(true);
	});

	it("stores Off as catalog 2 and canonicalizes On back to the catalog-1 shape", () => {
		const off = normalizeCampaignRulesPolicy(getPolicyWithTargeting(OFF));
		expect(off.catalogVersion).toBe(2);
		expect(off.rules).toContainEqual(OFF);
		expect(isCampaignPeerTargetingEnabled({schemaVersion: 2, rules: off})).toBe(false);
		const on = normalizeCampaignRulesPolicy(getPolicyWithTargeting(ON));
		expect(on).toEqual(createDefaultCampaignRulesPolicy());
		expect(normalizeCampaignRulesPolicy({...createDefaultCampaignRulesPolicy(), catalogVersion: 2}).catalogVersion).toBe(1);
	});

	it("rejects the rule under catalog 1, unknown catalogs, advisory mode, and non-boolean values", () => {
		expect(() => normalizeCampaignRulesPolicy(getPolicyWithTargeting(OFF, 1))).toThrow(expect.objectContaining({code: "RULES_UNKNOWN"}));
		expect(() => normalizeCampaignRulesPolicy(getPolicyWithTargeting(OFF, 3))).toThrow(expect.objectContaining({code: "RULES_CATALOG_UNSUPPORTED"}));
		expect(() => normalizeCampaignRulesPolicy(getPolicyWithTargeting({...OFF, mode: "advisory"}))).toThrow(CampaignRulesPolicyError);
		expect(() => normalizeCampaignRulesPolicy(getPolicyWithTargeting({...OFF, parameters: {enabled: "no"}}))).toThrow(CampaignRulesPolicyError);
		expect(() => normalizeCampaignRulesPolicy(getPolicyWithTargeting({...OFF, parameters: {}}))).toThrow(CampaignRulesPolicyError);
	});

	it("accepts the optional schema-1 key only as a boolean and stores only Off", () => {
		expect(normalizeLegacyCampaignSettings({peerTargeting: true})).toEqual(DEFAULT_CAMPAIGN_SETTINGS);
		expect(normalizeLegacyCampaignSettings({peerTargeting: false})).toEqual({...DEFAULT_CAMPAIGN_SETTINGS, peerTargeting: false});
		expect(() => normalizeLegacyCampaignSettings({peerTargeting: "off"})).toThrow(expect.objectContaining({code: "RULES_INVALID"}));
		expect(() => normalizeLegacyCampaignSettings({peerTargetingX: false})).toThrow(expect.objectContaining({code: "RULES_INVALID"}));
	});

	it("adapts schema-1 Off to the same policy the manager publishes, without changing the projected settings", () => {
		const adapted = adaptLegacyCampaignRules({peerTargeting: false});
		expect(adapted).toEqual(normalizeCampaignRulesPolicy(getPolicyWithTargeting(OFF)));
		expect(adaptLegacyCampaignRules({peerTargeting: true})).toEqual(createDefaultCampaignRulesPolicy());
		expect(isCampaignPeerTargetingEnabled({schemaVersion: 1, rules: {peerTargeting: false}})).toBe(false);
		expect(projectCampaignSettings({schemaVersion: 1, rules: {peerTargeting: false}})).toEqual(DEFAULT_CAMPAIGN_SETTINGS);
		expect(projectCampaignSettings({schemaVersion: 2, rules: adapted})).toEqual(DEFAULT_CAMPAIGN_SETTINGS);
	});

	it("fails closed for unreadable policies", () => {
		expect(isCampaignPeerTargetingEnabled({schemaVersion: 1, rules: {peerTargeting: "nope"}})).toBe(false);
		expect(isCampaignPeerTargetingEnabled({schemaVersion: 2, rules: {...createDefaultCampaignRulesPolicy(), catalogVersion: 99}})).toBe(false);
		expect(isCampaignPeerTargetingEnabled({schemaVersion: 2, rules: null})).toBe(false);
	});

	it("summarizes and diffs the switch only when it is Off", () => {
		const on = createDefaultCampaignRulesPolicy();
		const off = normalizeCampaignRulesPolicy(getPolicyWithTargeting(OFF));
		expect(getCampaignRulesPolicySummary(on).rules.map(rule => rule.id)).not.toContain(CAMPAIGN_PEER_TARGETING_RULE_ID);
		const summary = getCampaignRulesPolicySummary(off);
		expect(summary.catalogVersion).toBe(2);
		expect(summary.rules).toContainEqual({id: CAMPAIGN_PEER_TARGETING_RULE_ID, title: "Peer targeting", value: "Off", supportLabel: "Enforced"});
		expect(isPublicRulesVersionPeerTargetingDisabled({policySummary: summary})).toBe(true);
		expect(isPublicRulesVersionPeerTargetingDisabled({policySummary: getCampaignRulesPolicySummary(on)})).toBe(false);
		expect(isPublicRulesVersionPeerTargetingDisabled(null)).toBe(false);
		const diff = {ruleId: CAMPAIGN_PEER_TARGETING_RULE_ID, title: "Peer targeting"};
		expect(diffCampaignRulesPolicies({before: on, after: off})).toEqual([{...diff, before: "On", after: "Off"}]);
		expect(diffCampaignRulesPolicies({before: off, after: on})).toEqual([{...diff, before: "Off", after: "On"}]);
		expect(diffCampaignRulesPolicies({before: off, after: off})).toEqual([]);
	});
});
