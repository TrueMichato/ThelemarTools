import {jest} from "@jest/globals";

import {
	HUB_CAPABILITY_ACCOUNT_ENTITLEMENTS,
	HUB_CAPABILITY_CAMPAIGN_RULES_POLICY,
	HUB_CAPABILITY_ITEM_AWARD_PARTY_STASH,
	HUB_ITEM_AWARD_TARGETS_VERSION,
	isPartyStashAwardTargetSupported,
	pLoadHubCapabilityModule,
} from "../../../js/hub/hub-capabilities.js";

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
