import {expect, test} from "./fixtures";
import type {BrowserContext} from "@playwright/test";
import {HubCampaignPage} from "../pages/HubCampaignPage";

type MemberProjection = Awaited<ReturnType<HubCampaignPage["getMemberProjectionForProtocol"]>>[number];

const contextOptions = {
	baseURL: process.env.HUB_E2E_ORIGIN || "https://localhost:8443",
	ignoreHTTPSErrors: true,
};

const forbiddenIdentityDetails = /providerSubject|subject|handle|email|identityId|externalIdentity|access.?token|refresh.?token|id.?token/i;

async function pCloseContext (context: BrowserContext): Promise<void> {
	await Promise.race([
		context.close().catch(() => undefined),
		new Promise<void>(resolve => setTimeout(resolve, 5_000)),
	]);
}

function getMember (members: MemberProjection[], displayName: string): MemberProjection {
	const member = members.find(candidate => candidate.displayName === displayName);
	if (!member) throw new Error(`Expected member ${displayName}.`);
	return member;
}

test("provider labels follow consent, current role, audience, late responses, and reconnect", async ({browser}) => {
	test.setTimeout(240_000);
	const secret = process.env.HUB_TEST_AUTH_SECRET;
	if (!secret) throw new Error("HUB_TEST_AUTH_SECRET is required.");

	const contexts: BrowserContext[] = [];
	let deferredMembers: Awaited<ReturnType<HubCampaignPage["holdNextMemberProjectionResponse"]>> | null = null;
	let deferredCurrentMembers: Awaited<ReturnType<HubCampaignPage["holdMemberProjectionResponses"]>> | null = null;
	let providerLabelInsertionObserver: Awaited<ReturnType<HubCampaignPage["observeProviderLabelDisclosureInsertions"]>> | null = null;
	try {
		const dmContext = await browser.newContext(contextOptions);
		contexts.push(dmContext);
		const memberContext = await browser.newContext(contextOptions);
		contexts.push(memberContext);
		const peerContext = await browser.newContext(contextOptions);
		contexts.push(peerContext);
		const coDmContext = await browser.newContext(contextOptions);
		contexts.push(coDmContext);

		const dm = new HubCampaignPage(await dmContext.newPage());
		const member = new HubCampaignPage(await memberContext.newPage());
		const peer = new HubCampaignPage(await peerContext.newPage());
		const coDm = new HubCampaignPage(await coDmContext.newPage());
		await dm.signInSynthetic({
			providerSubject: `provider-label-dm-${crypto.randomUUID()}`,
			displayName: "Disclosure Dungeon Master",
			secret,
		});
		const dmRealtime = await dm.routeCampaignRealtime();
		const campaignId = await dm.createCampaign("Provider Label Disclosure E2E");
		const memberInvite = await dm.createInviteViaApi(campaignId);
		const peerInvite = await dm.createInviteViaApi(campaignId);
		const coDmInvite = await dm.createInviteViaApi(campaignId, "co_dm");
		await member.signInSyntheticOAuthProvider({
			provider: "discord",
			providerSubject: "202",
			secret,
		});
		await member.redeemInviteTokenViaApi(memberInvite);
		await peer.signInSyntheticOAuthProvider({
			provider: "google",
			providerSubject: "google-e2e-303",
			secret,
			inviteToken: peerInvite,
		});
		await coDm.signInSynthetic({
			providerSubject: `provider-label-codm-${crypto.randomUUID()}`,
			displayName: "Disclosure Co-DM",
			secret,
		});
		await coDm.redeemInviteTokenViaApi(coDmInvite);

		const memberDisplayName = "Hub E2E Discord";
		const peerDisplayName = "Hub E2E Google";
		const coDmDisplayName = "Disclosure Co-DM";
		await Promise.all([dm, member, peer, coDm].map(hub => hub.gotoCampaign(campaignId)));
		await Promise.all([dm, member, peer, coDm].map(hub => hub.openPeopleAndInvitations()));
		await dmRealtime.connected;
		for (const hub of [dm, coDm]) {
			await hub.expectCampaignRealtimeLive();
		}

		await member.expectOwnProviderLabelConsent(false);
		const initialDmProjection = await dm.getMemberProjectionForProtocol({campaignId, protocolVersion: "6"});
		expect(getMember(initialDmProjection, memberDisplayName)).not.toHaveProperty("providerLabels");
		expect(getMember(initialDmProjection, peerDisplayName)).not.toHaveProperty("providerLabels");
		expect(JSON.stringify(initialDmProjection)).not.toMatch(/providerCount|linkedIdentityCount|hasLinkedProvider/i);
		expect(JSON.stringify(initialDmProjection)).not.toMatch(forbiddenIdentityDetails);

		await member.setOwnProviderLabelConsent({enabled: true});
		await dm.expectMemberProviderLabels({displayName: memberDisplayName, labels: ["Discord"]});
		await coDm.expectMemberProviderLabels({displayName: memberDisplayName, labels: ["Discord"]});
		const dmProjection = await dm.getMemberProjectionForProtocol({campaignId, protocolVersion: "6"});
		expect(getMember(dmProjection, memberDisplayName).providerLabels).toEqual(["Discord"]);
		expect(JSON.stringify(dmProjection)).not.toMatch(forbiddenIdentityDetails);
		for (const hub of [member, peer]) {
			const viewerProjection = await hub.getMemberProjectionForProtocol({campaignId, protocolVersion: "6"});
			expect(getMember(viewerProjection, memberDisplayName)).not.toHaveProperty("providerLabels");
			expect(JSON.stringify(viewerProjection)).not.toMatch(/providerCount|linkedIdentityCount|hasLinkedProvider/i);
			expect(JSON.stringify(viewerProjection)).not.toMatch(forbiddenIdentityDetails);
			await hub.expectMemberProviderLabels({displayName: memberDisplayName, labels: []});
		}
		const legacyProjection = await dm.getMemberProjectionForProtocol({campaignId, protocolVersion: "5"});
		expect(getMember(legacyProjection, memberDisplayName)).not.toHaveProperty("providerLabels");
		expect(JSON.stringify(legacyProjection)).not.toMatch(forbiddenIdentityDetails);

		await dm.changeMemberRoleFromUi({displayName: coDmDisplayName, role: "player"});
		await coDm.expectCampaignRole("Player");
		await coDm.expectMemberProviderLabels({displayName: memberDisplayName, labels: []});
		const demotedProjection = await coDm.getMemberProjectionForProtocol({campaignId, protocolVersion: "6"});
		expect(getMember(demotedProjection, memberDisplayName)).not.toHaveProperty("providerLabels");
		await dm.expectMemberProviderLabels({displayName: memberDisplayName, labels: ["Discord"]});

		deferredMembers = await dm.holdNextMemberProjectionResponse({campaignId});
		await peer.createCharacter({campaignId, name: "Disclosure Peer Character"});
		const delayedResponse = await deferredMembers.captured;
		expect(delayedResponse.status).toBe(200);
		expect(getMember(JSON.parse(delayedResponse.body).members, memberDisplayName).providerLabels).toEqual(["Discord"]);

		await dmRealtime.disconnectAndPauseReconnects();
		await dm.expectCampaignRealtimeReconnectingOnline();
		await dm.expectMemberProviderLabels({displayName: memberDisplayName, labels: []});
		await member.setOwnProviderLabelConsent({enabled: false});
		deferredCurrentMembers = await dm.holdMemberProjectionResponses({campaignId});
		await dmRealtime.resumeReconnects();
		await dm.expectCampaignRealtimeLive();
		await dm.expectBrowserOnline();

		providerLabelInsertionObserver = await dm.observeProviderLabelDisclosureInsertions();
		const generationBeforeLateResponse = await dm.getMemberProjectionApplicationGeneration();
		deferredMembers.release();
		await deferredMembers.completed;
		await dm.waitForMemberProjectionApplicationAfter(generationBeforeLateResponse);
		expect(await providerLabelInsertionObserver.getInsertionCount()).toBe(0);
		await deferredCurrentMembers.waitForCapturedCount(1);
		await dm.expectMemberProviderLabels({displayName: memberDisplayName, labels: []});
		const withdrawnProjection = await dm.getMemberProjectionForProtocol({campaignId, protocolVersion: "6"});
		expect(getMember(withdrawnProjection, memberDisplayName)).not.toHaveProperty("providerLabels");
		await providerLabelInsertionObserver.dispose();
		providerLabelInsertionObserver = null;
		deferredCurrentMembers.release();
		await deferredCurrentMembers.dispose();
		deferredCurrentMembers = null;
		await deferredMembers.dispose();
		deferredMembers = null;
		await member.setOwnProviderLabelConsent({enabled: true});
		await dm.expectMemberProviderLabels({displayName: memberDisplayName, labels: ["Discord"]});
	} finally {
		deferredMembers?.release();
		deferredCurrentMembers?.release();
		try {
			await providerLabelInsertionObserver?.dispose();
		} finally {
			try {
				await deferredCurrentMembers?.dispose();
			} finally {
				try {
					await deferredMembers?.dispose();
				} finally {
					await Promise.all(contexts.map(pCloseContext));
				}
			}
		}
	}
});
