import {
	getCampaignCreateLocalBackupData,
	getCampaignUploadCharacterData,
	getLocalCharacterBackupInfo,
	getLocalCharacterDisplayName,
	pGetLocalBrewDocs,
	pGetLocalCharacters,
} from "../../../js/hub/hub-local-character-adapter.js";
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

	it("reads personal browser homebrew read-only for an explicit campaign publish", async () => {
		const requested = [];
		const setItem = async () => { throw new Error("must not write personal homebrew"); };
		const docs = [{head: {docIdLocal: "doc-1", filename: "knights.json"}, body: {_meta: {sources: [{json: "KNT"}]}}}];
		await expect(pGetLocalBrewDocs({storage: {getItem: async key => { requested.push(key); return docs; }, setItem}}))
			.resolves.toEqual(docs);
		expect(requested).toEqual(["HOMEBREW_2_STORAGE"]);
		await expect(pGetLocalBrewDocs({storage: {getItem: async () => null, setItem}})).resolves.toEqual([]);
		await expect(pGetLocalBrewDocs({storage: {getItem: async () => ({head: {}}), setItem}}))
			.rejects.toThrow("Browser homebrew storage contains invalid data.");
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

	it("labels a campaign-create backup without changing the character's own name", () => {
		expect(getLocalCharacterDisplayName({name: "Rowan"})).toBe("Rowan");
		expect(getLocalCharacterDisplayName({})).toBe("Unnamed Character");
		const backup = {name: "Rowan", localBackup: {kind: "campaignCreate", campaignId: "cmp", campaignName: "Saltmarsh"}};
		expect(getLocalCharacterDisplayName(backup)).toBe("Backup of Rowan (Saltmarsh)");
		expect(getLocalCharacterDisplayName({...backup, localBackup: {kind: "campaignCreate", campaignId: "cmp"}})).toBe("Backup of Rowan (campaign)");
		expect(getLocalCharacterDisplayName({name: "Rowan", localBackup: {kind: "unknown"}})).toBe("Rowan");
		expect(getLocalCharacterBackupInfo({localBackup: "campaignCreate"})).toBeNull();
	});

	it("snapshots a campaign-created character as an un-overlaid local document with its own id", () => {
		const data = {
			id: "campaign-client-id",
			_savedAt: 10,
			name: "Rowan",
			settings: {enableTgtt: false},
			carry: {schemaVersion: 1, basis: {kind: "campaign", rulesVersionId: "rules-1", brewBundleHash: "hash"}},
			localBackup: {kind: "campaignCreate", campaignId: "stale"},
		};
		const backup = getCampaignCreateLocalBackupData({
			data,
			backupId: "backup-id",
			campaignId: "cmp",
			campaignName: " Saltmarsh ",
			now: Date.UTC(2025, 0, 2),
		});
		expect(backup).toEqual({
			id: "backup-id",
			_savedAt: Date.UTC(2025, 0, 2),
			name: "Rowan",
			settings: {enableTgtt: false},
			localBackup: {
				kind: "campaignCreate",
				campaignId: "cmp",
				campaignName: "Saltmarsh",
				createdAt: "2025-01-02T00:00:00.000Z",
			},
		});
		expect(JSON.stringify(backup)).not.toMatch(/rules-1|brewBundleHash/);
		expect(data.carry.basis.rulesVersionId).toBe("rules-1");
		expect(() => getCampaignCreateLocalBackupData({data, backupId: "", campaignId: "cmp"})).toThrow(TypeError);
	});

	it("never carries a backup label into a cloud copy", () => {
		expect(getCampaignUploadCharacterData({
			id: "backup-id",
			name: "Rowan",
			localBackup: {kind: "campaignCreate", campaignId: "cmp"},
		})).toEqual({name: "Rowan"});
	});
});
