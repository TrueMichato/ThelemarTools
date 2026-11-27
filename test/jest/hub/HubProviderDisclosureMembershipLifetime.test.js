import crypto from "node:crypto";
import {MemoryHubStore} from "../../../server/src/memory-hub-store.js";

describe("Hub provider-label consent membership lifetime", () => {
	let store;
	let ownerAccountId;
	let memberAccountId;
	let campaignId;

	beforeEach(async () => {
		store = new MemoryHubStore();
		ownerAccountId = (await store.pUpsertOAuthAccount({
			provider: "github",
			providerSubject: "lifetime-owner",
			displayName: "Owner",
		})).id;
		memberAccountId = (await store.pUpsertOAuthAccount({
			provider: "github",
			providerSubject: "lifetime-member",
			displayName: "Member",
		})).id;
		campaignId = (await store.pCreateCampaign({
			accountId: ownerAccountId,
			name: "Consent lifetime",
			idempotencyKey: "lifetime-campaign",
		})).campaign.id;
		await pInviteMember("first");
	});

	async function pInviteMember (suffix) {
		const tokenHash = crypto.createHash("sha256").update(`provider-consent-${suffix}`).digest("hex");
		await store.pCreateInvite({
			accountId: ownerAccountId,
			campaignId,
			role: "player",
			tokenHash,
			expiresAt: new Date(Date.now() + 60_000),
			maxUses: 1,
			idempotencyKey: `provider-consent-invite-${suffix}`,
		});
		await store.pRedeemInvite({
			accountId: memberAccountId,
			tokenHash,
			idempotencyKey: `provider-consent-redeem-${suffix}`,
		});
	}

	async function pGetOwnConsentContext () {
		const context = await store.pGetCampaignContext({accountId: memberAccountId, campaignId});
		return context.membership;
	}

	async function pSetConsent ({enabled, consentContext, idempotencyKey}) {
		return store.pSetProviderLabelConsent({
			accountId: memberAccountId,
			campaignId,
			enabled,
			consentContext,
			idempotencyKey,
		});
	}

	async function pRemoveAndRejoin () {
		const oldMembership = await store.pGetMembership({accountId: memberAccountId, campaignId});
		await store.pRemoveMember({
			accountId: ownerAccountId,
			campaignId,
			membershipId: oldMembership.id,
			idempotencyKey: "provider-consent-remove",
		});
		await pInviteMember("second");
		return store.pGetMembership({accountId: memberAccountId, campaignId});
	}

	it("rejects a never-committed enable from the prior lifetime even when the membership row id is reused", async () => {
		const previousMembership = await store.pGetMembership({accountId: memberAccountId, campaignId});
		const previous = await pGetOwnConsentContext();
		const rejoined = await pRemoveAndRejoin();
		const current = await pGetOwnConsentContext();

		expect(rejoined.id).toBe(previousMembership.id);
		expect(current.providerLabelsConsentContext).not.toBe(previous.providerLabelsConsentContext);
		expect(current.providerLabelsShared).toBe(false);

		// The call-site guard-removal control: deleting the locked context comparison must make this test fail.
		await expect(pSetConsent({
			enabled: true,
			consentContext: previous.providerLabelsConsentContext,
			idempotencyKey: "delayed-never-committed-enable",
		})).rejects.toMatchObject({code: "CONSENT_CONTEXT_STALE"});

		expect((await pGetOwnConsentContext()).providerLabelsShared).toBe(false);
	});

	it("replays a historical success without reapplying consent to a later membership lifetime", async () => {
		const previousMembership = await store.pGetMembership({accountId: memberAccountId, campaignId});
		const previous = await pGetOwnConsentContext();
		const command = {
			enabled: true,
			consentContext: previous.providerLabelsConsentContext,
			idempotencyKey: "committed-enable",
		};
		const original = await pSetConsent(command);

		const rejoined = await pRemoveAndRejoin();
		const replay = await pSetConsent(command);

		expect(replay).toEqual(original);
		expect(rejoined.id).toBe(previousMembership.id);
		expect((await pGetOwnConsentContext()).providerLabelsShared).toBe(false);
	});
});
