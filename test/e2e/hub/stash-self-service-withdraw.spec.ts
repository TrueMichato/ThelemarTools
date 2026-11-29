import type {BrowserContext} from "@playwright/test";
import {allowHubConsoleErrors, expect, hubResourceFailure, test} from "./fixtures";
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

test("B4: two owners, a second device and the DM converge on contended last units without a reload", async ({browser}) => {
	test.setTimeout(300_000);
	const secret = process.env.HUB_TEST_AUTH_SECRET;
	if (!secret) throw new Error("HUB_TEST_AUTH_SECRET is required.");
	const contextOptions = {
		baseURL: process.env.HUB_E2E_ORIGIN || "https://localhost:8443",
		ignoreHTTPSErrors: true,
	};
	const dmContext = await browser.newContext(contextOptions);
	const adaContext = await browser.newContext(contextOptions);
	const adaSecondDeviceContext = await browser.newContext(contextOptions);
	const bramContext = await browser.newContext(contextOptions);
	try {
		const dm = new HubCharacterSheetPartyInventoryPage(await dmContext.newPage());
		const ada = new HubCharacterSheetPartyInventoryPage(await adaContext.newPage());
		const adaSecondDevice = new HubCharacterSheetPartyInventoryPage(await adaSecondDeviceContext.newPage());
		const bram = new HubCharacterSheetPartyInventoryPage(await bramContext.newPage());
		await dm.hub.signInSynthetic({providerSubject: "b4-contention-dm", displayName: "Contention DM", secret});
		await ada.hub.signInSynthetic({providerSubject: "b4-contention-ada", displayName: "Ada Contender", secret});
		await adaSecondDevice.hub.signInSynthetic({providerSubject: "b4-contention-ada", displayName: "Ada Contender", secret});
		await bram.hub.signInSynthetic({providerSubject: "b4-contention-bram", displayName: "Bram Contender", secret});
		const campaignId = await dm.hub.createCampaign("B4 Inventory Contention E2E");
		for (const player of [ada, bram]) await player.hub.redeemInviteTokenViaApi(await dm.hub.createInviteViaApi(campaignId));
		const guide = await dm.hub.createCharacter({campaignId, name: "Guide", inventory: [{id: "rations", item: RATIONS, quantity: 8}]});
		const adaCharacter = await ada.hub.createCharacter({campaignId, name: "Ada Satchel", inventory: []});
		const bramCharacter = await bram.hub.createCharacter({campaignId, name: "Bram Satchel", inventory: []});
		await dm.hub.moveCharacterItemToPartyViaApi({campaignId, characterId: guide.id, entryId: "rations", quantity: 3});
		await dm.hub.setStashSelfServiceWithdrawals({campaignId, isEnabled: true});

		// Every surface is opened once. Nothing below navigates or reloads any of them.
		await adaSecondDevice.hub.gotoCampaign(campaignId);
		await ada.openOwnedCharacter({campaignId, characterId: adaCharacter.id, name: "Ada Satchel"});
		await bram.openOwnedCharacter({campaignId, characterId: bramCharacter.id, name: "Bram Satchel"});
		await ada.expectStashWithdrawOffered({itemName: "Rations", isOffered: true});
		await bram.expectStashWithdrawOffered({itemName: "Rations", isOffered: true});
		const loads = [dm, ada, adaSecondDevice, bram].map(viewer => viewer.hub.watchDocumentLoads());
		const expectEverySurface = async ({stash, ada: adaQuantity, bram: bramQuantity}: {stash: number; ada: number; bram: number}) => {
			for (const sheet of [ada, bram]) {
				if (stash) await sheet.expectStashQuantity({itemName: "Rations", quantity: stash});
				else await sheet.expectStashEmpty();
			}
			await dm.hub.expectInventoryWorkspaceStashQuantity({itemName: "Rations", quantity: stash});
			await adaSecondDevice.hub.expectInventoryWorkspaceStashQuantity({itemName: "Rations", quantity: stash});
			await ada.expectSheetCharacterQuantity({itemName: "Rations", quantity: adaQuantity});
			await bram.expectSheetCharacterQuantity({itemName: "Rations", quantity: bramQuantity});
		};
		try {
			// Two owners request more than the stash can fund; the DM approves one in the live inbox, and the
			// other request retires atomically on every surface.
			await ada.requestStashItem({itemName: "Rations", quantity: 2});
			await bram.requestStashItem({itemName: "Rations", quantity: 2});
			await dm.hub.expectPendingTransferRows(2);
			await dm.hub.approveInventoryWorkspaceRequest("Bram Satchel");
			await dm.hub.expectPendingTransferRows(0);
			await ada.expectStashRequestRetired();
			await expectEverySurface({stash: 1, ada: 0, bram: 2});

			// A self-service withdrawal takes the last unit a pending request was waiting for.
			await bram.requestStashItem({itemName: "Rations", quantity: 1});
			await dm.hub.expectPendingTransferRows(1);
			await ada.withdrawStashItem({itemName: "Rations", quantity: 1});
			await dm.hub.expectPendingTransferRows(0);
			await bram.expectStashRequestRetired();
			await expectEverySurface({stash: 0, ada: 1, bram: 2});

			// The DM restocks; two withdrawals reach the server for the same last units and exactly one commits.
			await dm.hub.moveInventoryWorkspaceItem({sourceName: "Guide", targetName: "Party inventory", itemName: "Rations", quantity: 2});
			await expectEverySurface({stash: 2, ada: 1, bram: 2});
			allowHubConsoleErrors(hubResourceFailure({
				status: 409,
				url: new RegExp(`/api/campaigns/${campaignId}/transfers$`),
				reason: "The spec holds Bram's withdrawal until Ada's takes the same last units, so the losing withdrawal is a deliberate 409 TRANSFER_INSUFFICIENT.",
			}));
			await bram.withdrawStashItemLosingTo({
				campaignId,
				itemName: "Rations",
				quantity: 2,
				whileHeld: () => ada.withdrawStashItem({itemName: "Rations", quantity: 2}),
			});
			await expectEverySurface({stash: 0, ada: 3, bram: 2});

			// Repeated single-unit use drains a fresh restock with every surface converging after each step.
			await dm.hub.moveInventoryWorkspaceItem({sourceName: "Guide", targetName: "Party inventory", itemName: "Rations", quantity: 3});
			await expectEverySurface({stash: 3, ada: 3, bram: 2});
			const takers = [ada, bram, ada];
			for (const [index, taker] of takers.entries()) {
				await taker.withdrawStashItem({itemName: "Rations", quantity: 1});
				const taken = takers.slice(0, index + 1);
				await expectEverySurface({
					stash: 2 - index,
					ada: 3 + taken.filter(it => it === ada).length,
					bram: 2 + taken.filter(it => it === bram).length,
				});
			}
			await dm.hub.expectPendingTransferRows(0);
			expect(loads.map(load => load.count())).toEqual([0, 0, 0, 0]);
		} finally {
			for (const load of loads) load.stop();
		}

		// Conservation: the eight units the table started with are all accounted for, and only the two
		// out-competed requests were retired.
		const quantityOf = async (viewer: HubCharacterSheetPartyInventoryPage, characterId: string) => (await viewer.hub.getCharacter(characterId)).data.inventory
			.filter((entry: any) => entry.item?.name === "Rations")
			.reduce((total: number, entry: any) => total + entry.quantity, 0);
		const stash = await dm.hub.getPartyInventory(campaignId);
		expect({
			guide: await quantityOf(dm, guide.id),
			ada: await quantityOf(ada, adaCharacter.id),
			bram: await quantityOf(bram, bramCharacter.id),
			stash: stash.inventory.filter((entry: any) => entry.item?.name === "Rations").reduce((total: number, entry: any) => total + entry.quantity, 0),
		}).toEqual({guide: 0, ada: 5, bram: 3, stash: 0});
		const transfers = await dm.hub.page.request.get(`/api/campaigns/${campaignId}/transfers`);
		expect(transfers.ok()).toBe(true);
		const retired = (await transfers.json()).transfers.filter(transfer =>
			transfer.status === "cancelled" && transfer.payload?.cancellationReason === "source_insufficient");
		expect(retired).toHaveLength(2);
	} finally {
		await Promise.all([
			pCloseContext(dmContext),
			pCloseContext(adaContext),
			pCloseContext(adaSecondDeviceContext),
			pCloseContext(bramContext),
		]);
	}
});
