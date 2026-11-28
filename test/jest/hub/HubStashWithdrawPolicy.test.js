import {
	CAMPAIGN_RULES_CATALOG,
	CAMPAIGN_RULES_INVENTORY_CATALOG_VERSION,
	CAMPAIGN_RULES_LEGACY_CATALOG_VERSION,
	CAMPAIGN_PEER_TARGETING_RULE_ID,
	CAMPAIGN_STASH_SELF_SERVICE_RULE_ID,
	CampaignRulesPolicyError,
	canonicalizeCampaignRulesPolicyCatalog,
	createDefaultCampaignRulesPolicy,
	diffCampaignRulesPolicies,
	getCampaignRulesPolicySummary,
	getCampaignStashWithdrawalPolicy,
	getPublicCampaignRulesCatalog,
	isCampaignPeerTargetingEnabled,
	normalizeCampaignRulesPolicy,
	withCampaignStashWithdrawalPolicy,
} from "../../../js/hub/hub-campaign-rules.js";
import {
	CAMPAIGN_RULE_PROTOCOL_VERSION,
	evaluateCampaignRules,
	getCampaignSettingsOverlayFromRulesVersion,
} from "../../../js/hub/hub-campaign-rule-evaluator.js";
import {HUB_CAPABILITY_CAMPAIGN_RULES_POLICY} from "../../../js/hub/hub-capabilities.js";

function getCatalogTwoPolicy (enabled) {
	return withCampaignStashWithdrawalPolicy(createDefaultCampaignRulesPolicy(), {enabled});
}

function expectPolicyError (fn, code) {
	let error;
	try {
		fn();
	} catch (caught) {
		error = caught;
	}
	expect(error).toBeInstanceOf(CampaignRulesPolicyError);
	expect(error.code).toBe(code);
}

describe("ADR 0021 stash withdrawal campaign policy", () => {
	it("keeps catalog-1 identities, defaults and summaries byte-for-byte unchanged", () => {
		const policy = createDefaultCampaignRulesPolicy();
		expect(CAMPAIGN_RULES_LEGACY_CATALOG_VERSION).toBe(1);
		expect(policy.catalogVersion).toBe(1);
		expect(policy.rules.map(rule => rule.id)).not.toContain(CAMPAIGN_STASH_SELF_SERVICE_RULE_ID);
		expect(CAMPAIGN_RULES_CATALOG.map(rule => rule.id)).not.toContain(CAMPAIGN_STASH_SELF_SERVICE_RULE_ID);
		const normalized = normalizeCampaignRulesPolicy(structuredClone(policy));
		expect(normalized).toEqual(policy);
		expect(normalized.catalogVersion).toBe(1);
		expect(getCampaignRulesPolicySummary(policy)).not.toHaveProperty("inventory");
		// Unified catalog 2 (with peer targeting) is always offered; the stash rule only where the Hub supports it.
		expect(getPublicCampaignRulesCatalog().catalogVersion).toBe(2);
		expect(getPublicCampaignRulesCatalog().rules.map(rule => rule.id)).not.toContain(CAMPAIGN_STASH_SELF_SERVICE_RULE_ID);
	});

	it("adds the inventory rule only through the explicit compatible catalog-2 path", () => {
		expect(CAMPAIGN_RULES_INVENTORY_CATALOG_VERSION).toBe(2);
		const catalog = getPublicCampaignRulesCatalog({isStashSelfServiceWithdrawalsAvailable: true});
		expect(catalog.catalogVersion).toBe(2);
		const definition = catalog.rules.find(rule => rule.id === CAMPAIGN_STASH_SELF_SERVICE_RULE_ID);
		expect(definition).toEqual(expect.objectContaining({
			category: "inventory",
			isSelectable: true,
			parameter: expect.objectContaining({key: "enabled", type: "boolean", default: false}),
			compatibility: {requires: [], conflicts: []},
		}));
		expect(catalog.categories).toEqual(expect.arrayContaining([expect.objectContaining({id: "inventory"})]));

		const enabled = normalizeCampaignRulesPolicy(getCatalogTwoPolicy(true));
		expect(enabled.catalogVersion).toBe(2);
		expect(getCampaignStashWithdrawalPolicy({schemaVersion: 2, rules: enabled})).toEqual({selfServiceWithdrawals: true});
		expect(getCampaignRulesPolicySummary(enabled).inventory).toEqual({selfServiceWithdrawals: true});
		const disabled = normalizeCampaignRulesPolicy(getCatalogTwoPolicy(false));
		expect(getCampaignStashWithdrawalPolicy({schemaVersion: 2, rules: disabled})).toEqual({selfServiceWithdrawals: false});
	});

	it("shares one catalog 2 with peer targeting: either non-default rule stamps it and defaults are never stored", () => {
		const peerOff = createDefaultCampaignRulesPolicy();
		peerOff.catalogVersion = 2;
		peerOff.rules.push({id: CAMPAIGN_PEER_TARGETING_RULE_ID, ruleSchemaVersion: 1, mode: "enforced", parameters: {enabled: false}});
		const read = policy => ({
			stash: getCampaignStashWithdrawalPolicy({schemaVersion: 2, rules: policy}).selfServiceWithdrawals,
			peer: isCampaignPeerTargetingEnabled({schemaVersion: 2, rules: policy}),
		});

		const both = normalizeCampaignRulesPolicy(withCampaignStashWithdrawalPolicy(peerOff, {enabled: true}));
		expect(both.catalogVersion).toBe(2);
		expect(read(both)).toEqual({stash: true, peer: false});
		const peerOnly = normalizeCampaignRulesPolicy(withCampaignStashWithdrawalPolicy(peerOff, {enabled: false}));
		expect(peerOnly.catalogVersion).toBe(2);
		expect(peerOnly.rules.map(rule => rule.id)).not.toContain(CAMPAIGN_STASH_SELF_SERVICE_RULE_ID);
		expect(read(peerOnly)).toEqual({stash: false, peer: false});
		expect(getCampaignRulesPolicySummary(peerOnly).inventory).toEqual({selfServiceWithdrawals: false});
		const stashOnly = normalizeCampaignRulesPolicy(getCatalogTwoPolicy(true));
		expect(stashOnly.rules.map(rule => rule.id)).not.toContain(CAMPAIGN_PEER_TARGETING_RULE_ID);
		expect(read(stashOnly)).toEqual({stash: true, peer: true});
		expect(read(createDefaultCampaignRulesPolicy())).toEqual({stash: false, peer: true});

		expect(diffCampaignRulesPolicies({before: both, after: peerOnly})).toEqual([
			expect.objectContaining({ruleId: CAMPAIGN_STASH_SELF_SERVICE_RULE_ID, before: "On", after: "Off"}),
		]);
		expect(diffCampaignRulesPolicies({before: both, after: stashOnly})).toEqual([
			expect.objectContaining({ruleId: CAMPAIGN_PEER_TARGETING_RULE_ID, before: "Off", after: "On"}),
		]);
		const explicitPeerOn = structuredClone(peerOff);
		explicitPeerOn.rules = [
			...explicitPeerOn.rules.filter(rule => rule.id !== CAMPAIGN_PEER_TARGETING_RULE_ID),
			{id: CAMPAIGN_PEER_TARGETING_RULE_ID, ruleSchemaVersion: 1, mode: "enforced", parameters: {enabled: true}},
		];
		expect(canonicalizeCampaignRulesPolicyCatalog(explicitPeerOn)).toEqual(createDefaultCampaignRulesPolicy());
	});

	it("is independent of the TGTT master and never inherits its value", () => {
		const policy = getCatalogTwoPolicy(true);
		policy.rules.find(rule => rule.id === "tgtt.enabled").parameters.enabled = false;
		for (const rule of policy.rules.filter(rule => rule.id.startsWith("tgtt.") && rule.id !== "tgtt.enabled")) {
			rule.parameters.enabled = false;
		}
		policy.rules.find(rule => rule.id === "rules.exhaustion.system").parameters.system = "2024";
		const normalized = normalizeCampaignRulesPolicy(policy);
		expect(getCampaignStashWithdrawalPolicy({schemaVersion: 2, rules: normalized}).selfServiceWithdrawals).toBe(true);
	});

	it("treats missing, legacy, catalog-1, malformed and unknown-catalog policies as approval required", () => {
		const catalogTwoMissing = {...createDefaultCampaignRulesPolicy(), catalogVersion: 2};
		expect(normalizeCampaignRulesPolicy(catalogTwoMissing).catalogVersion).toBe(1);
		expect(getCampaignStashWithdrawalPolicy({schemaVersion: 2, rules: catalogTwoMissing}).selfServiceWithdrawals).toBe(false);
		expect(getCampaignStashWithdrawalPolicy({schemaVersion: 2, rules: createDefaultCampaignRulesPolicy()}).selfServiceWithdrawals).toBe(false);
		expect(getCampaignStashWithdrawalPolicy({schemaVersion: 1, rules: {enableTgtt: true}}).selfServiceWithdrawals).toBe(false);
		expect(getCampaignStashWithdrawalPolicy(null).selfServiceWithdrawals).toBe(false);
		expect(getCampaignStashWithdrawalPolicy({schemaVersion: 2, rules: getCatalogTwoPolicy(false)}).selfServiceWithdrawals).toBe(false);
		expect(getCampaignStashWithdrawalPolicy({schemaVersion: 2, rules: {...getCatalogTwoPolicy(true), catalogVersion: 3}}).selfServiceWithdrawals).toBe(false);
		expect(getCampaignStashWithdrawalPolicy({schemaVersion: 2, rules: {...getCatalogTwoPolicy(true), catalogVersion: 1}}).selfServiceWithdrawals).toBe(false);
	});

	it("rejects the inventory rule in catalog 1 and every unknown catalog", () => {
		const catalogOneWithInventory = {...getCatalogTwoPolicy(true), catalogVersion: 1};
		expectPolicyError(() => normalizeCampaignRulesPolicy(catalogOneWithInventory), "RULES_UNKNOWN");
		catalogOneWithInventory.rules = catalogOneWithInventory.rules.filter(rule => rule.id !== "content.sources.allowed");
		expectPolicyError(() => normalizeCampaignRulesPolicy(catalogOneWithInventory), "RULES_UNKNOWN");
		expectPolicyError(() => normalizeCampaignRulesPolicy({...getCatalogTwoPolicy(true), catalogVersion: 3}), "RULES_CATALOG_UNSUPPORTED");
		expectPolicyError(() => normalizeCampaignRulesPolicy({...createDefaultCampaignRulesPolicy(), catalogVersion: 0}), "RULES_CATALOG_UNSUPPORTED");
		const policy = getCatalogTwoPolicy(true);
		policy.rules.find(rule => rule.id === CAMPAIGN_STASH_SELF_SERVICE_RULE_ID).parameters.enabled = "yes";
		expectPolicyError(() => normalizeCampaignRulesPolicy(policy), "RULES_PARAMETER_INVALID");
	});

	it("diffs an untouched catalog-2 upgrade as no change and an opt-in as one explicit change", () => {
		const before = createDefaultCampaignRulesPolicy();
		expect(diffCampaignRulesPolicies({before, after: getCatalogTwoPolicy(false)})).toEqual([]);
		expect(diffCampaignRulesPolicies({before, after: getCatalogTwoPolicy(true)})).toEqual([
			expect.objectContaining({ruleId: CAMPAIGN_STASH_SELF_SERVICE_RULE_ID, before: "Off", after: "On"}),
		]);
	});

	it("evaluates catalog-2 policies without changing character settings and keeps unknown catalogs blocked", () => {
		const input = rules => ({
			capabilities: [HUB_CAPABILITY_CAMPAIGN_RULES_POLICY],
			personalSettings: {},
			protocolVersion: CAMPAIGN_RULE_PROTOCOL_VERSION,
			rulesVersion: {id: "rules-2", version: 2, schemaVersion: 2, catalogVersion: rules.catalogVersion, rules},
			surface: "characterOpen",
		});
		const catalogOne = evaluateCampaignRules(input(createDefaultCampaignRulesPolicy()));
		const catalogTwo = evaluateCampaignRules(input(getCatalogTwoPolicy(true)));
		expect(catalogTwo.status).toBe("compliant");
		expect(catalogTwo.policyIdentity.catalogVersion).toBe(2);
		expect(catalogTwo.effectiveSettings).toEqual(catalogOne.effectiveSettings);
		expect(catalogTwo.appliedRules).toEqual(catalogOne.appliedRules);
		const overlay = getCampaignSettingsOverlayFromRulesVersion({
			id: "rules-2",
			version: 2,
			schemaVersion: 2,
			catalogVersion: 2,
			ruleDecision: catalogTwo,
		});
		expect(overlay).toEqual(catalogOne.effectiveSettings);
		const unknown = evaluateCampaignRules(input({...getCatalogTwoPolicy(true), catalogVersion: 3}));
		expect(unknown).toEqual(expect.objectContaining({status: "blocked", errors: [{code: "RULES_CATALOG_UNSUPPORTED"}]}));
	});

	it("stores an opted-out catalog-2 draft as the unchanged catalog-1 identity so predecessor clients keep working", () => {
		const optedOut = canonicalizeCampaignRulesPolicyCatalog(normalizeCampaignRulesPolicy(getCatalogTwoPolicy(false)));
		expect(optedOut).toEqual(createDefaultCampaignRulesPolicy());
		const missing = canonicalizeCampaignRulesPolicyCatalog(normalizeCampaignRulesPolicy({...createDefaultCampaignRulesPolicy(), catalogVersion: 2}));
		expect(missing).toEqual(createDefaultCampaignRulesPolicy());
		const optedIn = canonicalizeCampaignRulesPolicyCatalog(normalizeCampaignRulesPolicy(getCatalogTwoPolicy(true)));
		expect(optedIn.catalogVersion).toBe(2);
		expect(getCampaignStashWithdrawalPolicy({schemaVersion: 2, rules: optedIn}).selfServiceWithdrawals).toBe(true);
		const catalogOne = createDefaultCampaignRulesPolicy();
		expect(canonicalizeCampaignRulesPolicyCatalog(catalogOne)).toEqual(catalogOne);
	});
});
