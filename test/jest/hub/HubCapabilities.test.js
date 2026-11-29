import {jest} from "@jest/globals";

import {
	HUB_CAPABILITY_ACCOUNT_ENTITLEMENTS,
	HUB_CAPABILITY_CAMPAIGN_RULES_POLICY,
	HUB_CAPABILITY_ITEM_AWARD_PARTY_STASH,
	HUB_CAPABILITY_PARTY_STASH_SELF_SERVICE_WITHDRAW,
	HUB_ITEM_AWARD_TARGETS_VERSION,
	getSelfServiceWithdrawPin,
	isPartyStashAwardTargetSupported,
	HUB_CAPABILITY_NAMED_MODIFIER_ACTIONS,
	pLoadHubCapabilityModule,
} from "../../../js/hub/hub-capabilities.js";

describe("getSelfServiceWithdrawPin", () => {
	const session = {signedIn: true, capabilities: [HUB_CAPABILITY_PARTY_STASH_SELF_SERVICE_WITHDRAW]};
	const context = {rulesVersion: {id: "rules-2", policySummary: {inventory: {selfServiceWithdrawals: true}}}};

	it("pins Withdraw to the installed version only with the capability and an enabling current policy", () => {
		expect(getSelfServiceWithdrawPin({session, context})).toBe("rules-2");
		expect(getSelfServiceWithdrawPin({session: {...session, capabilities: []}, context})).toBeNull();
		expect(getSelfServiceWithdrawPin({session: {...session, signedIn: false}, context})).toBeNull();
		expect(getSelfServiceWithdrawPin({session, context: {rulesVersion: {id: "rules-1", policySummary: {rules: []}}}})).toBeNull();
		expect(getSelfServiceWithdrawPin({session, context: {rulesVersion: {id: "rules-2", policySummary: {inventory: {selfServiceWithdrawals: false}}}}})).toBeNull();
		expect(getSelfServiceWithdrawPin({session, context: {rulesVersion: {policySummary: {inventory: {selfServiceWithdrawals: true}}}}})).toBeNull();
		expect(getSelfServiceWithdrawPin({session, context: null})).toBeNull();
	});
});

describe("pLoadHubCapabilityModule", () => {
	it("exports the provider-neutral account entitlement capability", () => {
		expect(HUB_CAPABILITY_ACCOUNT_ENTITLEMENTS).toBe("account.entitlements.v1");
	});

	it("requires both the explicit capability and versioned target metadata", () => {
		const supported = {
			capabilities: [HUB_CAPABILITY_ITEM_AWARD_PARTY_STASH],
			itemAwardTargets: {version: HUB_ITEM_AWARD_TARGETS_VERSION, kinds: ["characters", "party_inventory"]},
		};
		expect(isPartyStashAwardTargetSupported(supported)).toBe(true);
		expect(isPartyStashAwardTargetSupported({capabilities: [], itemAwardTargets: supported.itemAwardTargets})).toBe(false);
		expect(isPartyStashAwardTargetSupported({
			...supported,
			itemAwardTargets: {version: HUB_ITEM_AWARD_TARGETS_VERSION + 1, kinds: ["party_inventory"]},
		})).toBe(false);
		expect(isPartyStashAwardTargetSupported({
			capabilities: supported.capabilities,
			itemAwardTargets: {version: HUB_ITEM_AWARD_TARGETS_VERSION, kinds: ["characters"]},
		})).toBe(false);
	});

	it("advertises the compatible named-modifier action capability", () => {
		expect(HUB_CAPABILITY_NAMED_MODIFIER_ACTIONS).toBe("character.named_modifier_actions.v2");
	});

	it("does not request an optional chunk when the capability is disabled", async () => {
		const pImport = jest.fn();
		await expect(pLoadHubCapabilityModule({
			capability: HUB_CAPABILITY_CAMPAIGN_RULES_POLICY,
			pGetMeta: async () => ({capabilities: []}),
			pImport,
		})).resolves.toEqual({status: "disabled", module: null, error: null});
		expect(pImport).not.toHaveBeenCalled();
	});

	it.each([
		["metadata", {
			pGetMeta: async () => { throw new Error("metadata unavailable"); },
			pImport: jest.fn(),
		}],
		["chunk", {
			pGetMeta: async () => ({capabilities: [HUB_CAPABILITY_CAMPAIGN_RULES_POLICY]}),
			pImport: async () => { throw new Error("chunk unavailable"); },
		}],
	])("returns an explicit unavailable state when %s loading fails", async (_label, options) => {
		const result = await pLoadHubCapabilityModule({
			capability: HUB_CAPABILITY_CAMPAIGN_RULES_POLICY,
			...options,
		});
		expect(result).toEqual({
			status: "unavailable",
			module: null,
			error: expect.any(Error),
		});
	});

	it("returns the enabled module only after capability discovery", async () => {
		const module = {pInit: jest.fn()};
		await expect(pLoadHubCapabilityModule({
			capability: HUB_CAPABILITY_CAMPAIGN_RULES_POLICY,
			pGetMeta: async () => ({capabilities: [HUB_CAPABILITY_CAMPAIGN_RULES_POLICY]}),
			pImport: async () => module,
		})).resolves.toEqual({status: "ready", module, error: null});
	});
});
