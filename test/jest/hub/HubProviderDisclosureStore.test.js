import crypto from "node:crypto";
import {MemoryHubStore} from "../../../server/src/memory-hub-store.js";

const providerMetadata = [
	{slug: "github", label: "GitHub"},
	{slug: "discord", label: "Discord"},
];

describe("Hub provider-label disclosure store contract", () => {
	let store;
	let owner;
	let member;
	let campaignId;

	beforeEach(async () => {
		store = new MemoryHubStore();
		owner = await store.pUpsertOAuthAccount({
			provider: "github",
			providerSubject: `disclosure-owner-${crypto.randomUUID()}`,
			displayName: "Campaign DM",
		});
		member = await store.pUpsertOAuthAccount({
			provider: "discord",
			providerSubject: `disclosure-member-${crypto.randomUUID()}`,
			displayName: "Campaign member",
		});
		campaignId = (await store.pCreateCampaign({
			accountId: owner.id,
			name: "Provider disclosure",
			idempotencyKey: crypto.randomUUID(),
		})).campaign.id;
		const tokenHash = crypto.createHash("sha256").update(crypto.randomUUID()).digest("hex");
		await store.pCreateInvite({
			accountId: owner.id,
			campaignId,
			role: "player",
			tokenHash,
			expiresAt: new Date(Date.now() + 60_000),
			maxUses: 1,
			idempotencyKey: crypto.randomUUID(),
		});
		await store.pRedeemInvite({
			accountId: member.id,
			tokenHash,
			idempotencyKey: crypto.randomUUID(),
		});
	});

	it("projects fixed labels to current DMs only after per-membership opt-in", async () => {
		const initialContext = await store.pGetCampaignContext({accountId: member.id, campaignId});
		const initial = await store.pListMembers({
			accountId: owner.id,
			campaignId,
			providerMetadata,
			isProviderLabelProjectionEnabled: true,
		});
		const initialMember = initial.find(row => row.accountId === member.id);
		expect(initialMember).not.toHaveProperty("providerLabels");
		expect(initialMember).not.toHaveProperty("providerLabelsShared");
		expect(initialMember).not.toHaveProperty("providerLabelsConsentContext");

		const countsBeforeConsent = {
			audit: store._audit.length,
			events: store._events.length,
			outbox: store._outbox.length,
		};
		const response = await store.pSetProviderLabelConsent({
			accountId: member.id,
			campaignId,
			enabled: true,
			consentContext: initialContext.membership.providerLabelsConsentContext,
			idempotencyKey: "provider-labels-enable",
		});
		expect(response).toEqual({ok: true});
		expect(store._audit).toHaveLength(countsBeforeConsent.audit + 1);
		expect(store._audit.at(-1)).toMatchObject({
			action: "membership.provider_labels_consent_changed",
			targetType: "membership",
			details: {},
		});
		expect(store._events).toHaveLength(countsBeforeConsent.events);
		expect(store._outbox).toHaveLength(countsBeforeConsent.outbox);
		expect(JSON.stringify(store._audit.at(-1))).not.toMatch(/discord|github|subject|handle|email|true|false/i);

		const dmMembers = await store.pListMembers({
			accountId: owner.id,
			campaignId,
			providerMetadata,
			isProviderLabelProjectionEnabled: true,
		});
		const projectedMember = dmMembers.find(row => row.accountId === member.id);
		expect(projectedMember.providerLabels).toEqual(["Discord"]);
		expect(JSON.stringify(projectedMember)).not.toMatch(/providerSubject|subject|handle|email|identity/i);

		const playerMembers = await store.pListMembers({
			accountId: member.id,
			campaignId,
			providerMetadata,
			isProviderLabelProjectionEnabled: true,
		});
		expect(playerMembers.find(row => row.accountId === member.id)).not.toHaveProperty("providerLabels");
		expect((await store.pGetCampaignContext({accountId: owner.id, campaignId})).membership.providerLabelsConsentContext)
			.not.toBe(initialContext.membership.providerLabelsConsentContext);

		const snapshot = await store.pGetCampaignSnapshot({
			accountId: owner.id,
			campaignId,
			providerMetadata,
			isProviderLabelProjectionEnabled: true,
		});
		expect(snapshot.members.find(row => row.accountId === member.id).providerLabels).toEqual(["Discord"]);
	});

	it("keeps pre-feature snapshots and consent context private to its owner", async () => {
		const snapshot = await store.pGetCampaignSnapshot({accountId: owner.id, campaignId});
		expect(snapshot).not.toHaveProperty("members");
		expect(snapshot.membership).not.toHaveProperty("providerLabelsConsentContext");

		const context = await store.pGetCampaignContext({accountId: member.id, campaignId});
		expect(context.membership).toMatchObject({
			providerLabelsShared: false,
			providerLabelsConsentContext: expect.any(String),
		});
	});

	it("does not project consented labels after campaign archival", async () => {
		const context = await store.pGetCampaignContext({accountId: member.id, campaignId});
		await store.pSetProviderLabelConsent({
			accountId: member.id,
			campaignId,
			enabled: true,
			consentContext: context.membership.providerLabelsConsentContext,
			idempotencyKey: "archive-consent",
		});
		await store.pArchiveCampaign({
			accountId: owner.id,
			campaignId,
			idempotencyKey: "archive-campaign",
		});

		const members = await store.pListMembers({
			accountId: owner.id,
			campaignId,
			providerMetadata,
			isProviderLabelProjectionEnabled: true,
		});
		expect(members.find(row => row.accountId === member.id)).not.toHaveProperty("providerLabels");
	});

	it("supplies only current campaign, session, viewer, and target authority to realtime fanout", async () => {
		const [identity] = await store.pListExternalIdentities({accountId: owner.id});
		const session = await store.pCreateSession({
			accountId: owner.id,
			tokenHash: crypto.randomBytes(32).toString("hex"),
			expiresAt: new Date(Date.now() + 60_000),
			authenticatedViaIdentityId: identity.id,
		});
		const authority = await store.pWithProviderLabelRosterAuthority({
			accountId: owner.id,
			campaignId,
			sessionId: session.id,
			targetAccountId: member.id,
			fnWithAuthority: value => value,
		});
		expect(authority).toEqual({
			isCampaignActive: true,
			isSessionCurrent: true,
			viewerMembership: expect.objectContaining({role: "dm", accountId: owner.id}),
			targetMembership: expect.objectContaining({role: "player", accountId: member.id}),
		});
		expect(JSON.stringify(authority)).not.toMatch(/providerLabels|providerSubject|subject|handle|email/i);

		await store.pRevokeSession({sessionId: session.id});
		const revoked = await store.pWithProviderLabelRosterAuthority({
			accountId: owner.id,
			campaignId,
			sessionId: session.id,
			targetAccountId: member.id,
			fnWithAuthority: value => value,
		});
		expect(revoked.isSessionCurrent).toBe(false);
	});
});
