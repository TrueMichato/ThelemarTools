import {expect, test, type BrowserContext} from "@playwright/test";
import {HubCharacterSheetPartyInventoryPage} from "../pages/HubCharacterSheetPartyInventoryPage";

const RATIONS = {
	name: "Rations",
	source: "PHB",
	type: "G",
	rarity: "common",
	weight: 2,
	value: 50,
	entries: ["Synthetic metadata used to prove ADR 0021 withdrawal conservation."],
};

async function pCloseContext (context: BrowserContext): Promise<void> {
	await Promise.race([
		context.close().catch(() => undefined),
		new Promise<void>(resolve => setTimeout(resolve, 5_000)),
	]);
}

test("ADR 0021: a DM opt-in lets an owner withdraw from the stash and the table sees only who took what", async ({browser}) => {
	test.setTimeout(180_000);
	const secret = process.env.HUB_TEST_AUTH_SECRET;
	if (!secret) throw new Error("HUB_TEST_AUTH_SECRET is required.");
	const contextOptions = {
		baseURL: process.env.HUB_E2E_ORIGIN || "https://localhost:8443",
		ignoreHTTPSErrors: true,
	};
	const dmContext = await browser.newContext(contextOptions);
	const withdrawerContext = await browser.newContext(contextOptions);
	const observerContext = await browser.newContext(contextOptions);
	try {
		const dm = new HubCharacterSheetPartyInventoryPage(await dmContext.newPage());
		const withdrawer = new HubCharacterSheetPartyInventoryPage(await withdrawerContext.newPage());
		const observer = new HubCharacterSheetPartyInventoryPage(await observerContext.newPage());
		await dm.hub.signInSynthetic({providerSubject: "stash-withdraw-dm", displayName: "Withdraw DM", secret});
		await withdrawer.hub.signInSynthetic({providerSubject: "stash-withdraw-owner", displayName: "Quartermaster Ada", secret});
		await observer.hub.signInSynthetic({providerSubject: "stash-withdraw-peer", displayName: "Watchful Bram", secret});
		const campaignId = await dm.hub.createCampaign("Stash Self-Service Withdraw E2E");
		for (const player of [withdrawer, observer]) {
			await player.hub.redeemInviteTokenViaApi(await dm.hub.createInviteViaApi(campaignId));
		}
		const stashSource = await dm.hub.createCharacter({
			campaignId,
			name: "Stash Source",
			inventory: [{id: "rations", item: RATIONS, quantity: 4}],
		});
		const destination = await withdrawer.hub.createCharacter({campaignId, name: "Hidden Destination"});
		await observer.hub.createCharacter({campaignId, name: "Peer Character"});
		await dm.hub.moveCharacterItemToPartyViaApi({
			campaignId, characterId: stashSource.id, entryId: "rations", quantity: 4,
		});

		// The new character's starting kit may already carry Rations; quantities are asserted relative to it.
		const baseline = (await withdrawer.hub.getCharacter(destination.id)).data.inventory
			.filter((entry: any) => entry.item?.name === "Rations")
			.reduce((total: number, entry: any) => total + entry.quantity, 0);

		// Default off: the owned Sheet offers only the DM-approved Request.
		await withdrawer.openOwnedCharacter({campaignId, characterId: destination.id, name: "Hidden Destination"});
		await withdrawer.expectStashWithdrawOffered({itemName: "Rations", isOffered: false});

		// The DM opts in through the rules editor; the open Sheet installs the new context without a reload.
		await dm.hub.setStashSelfServiceWithdrawals({campaignId, isEnabled: true});
		await withdrawer.expectStashWithdrawOffered({itemName: "Rations", isOffered: true});

		await withdrawer.withdrawStashItem({itemName: "Rations", quantity: 2});
		await withdrawer.expectCharacterQuantity({characterId: destination.id, itemName: "Rations", quantity: baseline + 2});
		await withdrawer.expectStashQuantity({itemName: "Rations", quantity: 2});

		// Request stays a request after opt-in: nothing leaves the stash until a DM approves.
		await withdrawer.requestStashItem({itemName: "Rations", quantity: 1});
		await withdrawer.expectStashQuantity({itemName: "Rations", quantity: 2});
		const transfers = await dm.hub.page.request.get(`/api/campaigns/${campaignId}/transfers`);
		expect(transfers.ok()).toBe(true);
		const statuses = (await transfers.json()).transfers
			.filter(transfer => transfer.sourceKind === "party_inventory")
			.map(transfer => transfer.status)
			.sort();
		expect(statuses).toEqual(["committed", "proposed"]);

		// The table sees the actor's display name and shared quantities, never the destination.
		for (const viewer of [observer, dm]) {
			await viewer.hub.gotoCampaign(campaignId);
			const row = viewer.page.locator("#campaign-activity-list .hub-activity-row")
				.filter({hasText: "withdrew from the party stash"});
			await expect(row).toHaveCount(1, {timeout: 20_000});
			await expect(row).toContainText("Quartermaster Ada withdrew from the party stash.");
			await expect(row).toContainText("2 × Rations");
			const rowHtml = await row.evaluate(element => element.outerHTML);
			for (const hidden of ["Hidden Destination", destination.id, campaignId]) expect(rowHtml).not.toContain(hidden);
		}
		const peerEvents = await observer.hub.getEvents(campaignId);
		const withdrawn = peerEvents.filter(event => event.type === "party_inventory.withdrawn");
		expect(withdrawn).toHaveLength(1);
		expect(withdrawn[0].payload).toEqual({items: [{name: "Rations", quantity: 2}], currency: {}});
		expect(JSON.stringify(withdrawn[0])).not.toContain(destination.id);

		// Turning the opt-in off removes Withdraw from the open Sheet; completed withdrawals stay committed.
		await dm.hub.setStashSelfServiceWithdrawals({campaignId, isEnabled: false});
		await withdrawer.expectStashWithdrawOffered({itemName: "Rations", isOffered: false});
		await withdrawer.expectCharacterQuantity({characterId: destination.id, itemName: "Rations", quantity: baseline + 2});
	} finally {
		await pCloseContext(dmContext);
		await pCloseContext(withdrawerContext);
		await pCloseContext(observerContext);
	}
});
