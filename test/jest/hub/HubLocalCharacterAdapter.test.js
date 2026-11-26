import {getCampaignUploadCharacterData, pGetLocalCharacters} from "../../../js/hub/hub-local-character-adapter.js";
import {createDefaultCampaignRulesPolicy} from "../../../js/hub/hub-campaign-rules.js";
import {MemoryHubStore} from "../../../server/src/memory-hub-store.js";

describe("Hub local character adapter", () => {
	it("reads the Character Sheet collection without loading the general utility stack", async () => {
		let requestedKey = null;
		const getItem = async key => {
			requestedKey = key;
			return [{id: "local-1", name: "Rowan"}];
		};

		await expect(pGetLocalCharacters({storage: {getItem}}))
			.resolves.toEqual([{id: "local-1", name: "Rowan"}]);
		expect(requestedKey).toBe("charsheet-characters");
	});

	it("rejects malformed local storage instead of treating it as an empty list", async () => {
		await expect(pGetLocalCharacters({storage: {getItem: async () => ({name: "invalid"})}}))
			.rejects.toThrow("Local character storage contains invalid data.");
	});

	it("prepares a local character for a rules-v2 campaign instead of sending its detached carry authority", async () => {
		const store = new MemoryHubStore();
		const account = await store.pUpsertOAuthAccount({provider: "test", providerSubject: "upload", displayName: "Uploader"});
		const campaign = (await store.pCreateCampaign({accountId: account.id, name: "Rules", idempotencyKey: "campaign"})).campaign;
		await store.pCreateAndActivateRulesPolicy({
			accountId: account.id,
			campaignId: campaign.id,
			policy: createDefaultCampaignRulesPolicy(),
			expectedActiveRulesVersionId: null,
			idempotencyKey: "rules",
		});
		const local = {
			id: "local-1",
			_savedAt: 1234,
			name: "Rowan",
			settings: {enableTgtt: true},
			carry: {schemaVersion: 1, basis: {kind: "detached", settingsDigest: "digest"}},
		};
		const create = (data, key) => store.pCreateCharacter({
			accountId: account.id,
			campaignId: campaign.id,
			clientImportId: local.id,
			schemaVersion: 1,
			data,
			protocolVersion: "4",
			idempotencyKey: key,
		});

		await expect(create(local, "raw")).rejects.toEqual(expect.objectContaining({code: "POLICY_VERSION_STALE"}));
		const prepared = getCampaignUploadCharacterData(local);
		expect(prepared).toEqual({name: "Rowan", settings: {enableTgtt: true}});
		expect(local.carry.basis.kind).toBe("detached");
		await expect(create(prepared, "prepared")).resolves.toMatchObject({character: {data: {name: "Rowan"}}});
	});
});
