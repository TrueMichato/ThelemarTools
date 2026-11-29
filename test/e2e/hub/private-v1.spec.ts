import {allowHubConsoleErrors, expect, hubResourceFailure, test} from "./fixtures";
import type {BrowserContext} from "@playwright/test";
import {HubCampaignPage} from "../pages/HubCampaignPage";

async function pCloseContext (context: BrowserContext): Promise<void> {
	await Promise.race([
		context.close().catch(() => undefined),
		new Promise<void>(resolve => setTimeout(resolve, 5_000)),
	]);
}

test("private V1 multi-user lifecycle through the real stack", async ({browser}) => {
	test.setTimeout(240_000);
	const secret = process.env.HUB_TEST_AUTH_SECRET;
	if (!secret) throw new Error("HUB_TEST_AUTH_SECRET is required.");

	const contextOptions = {
		baseURL: process.env.HUB_E2E_ORIGIN || "https://localhost:8443",
		ignoreHTTPSErrors: true,
	};
	const dmContext = await browser.newContext(contextOptions);
	const playerContext = await browser.newContext(contextOptions);
	const spectatorContext = await browser.newContext(contextOptions);
	const secondDeviceContext = await browser.newContext(contextOptions);
	const graceContext = await browser.newContext(contextOptions);
	try {
		const dm = new HubCampaignPage(await dmContext.newPage());
		const player = new HubCampaignPage(await playerContext.newPage());
		const spectator = new HubCampaignPage(await spectatorContext.newPage());
		const secondDevice = new HubCampaignPage(await secondDeviceContext.newPage());
		const grace = new HubCampaignPage(await graceContext.newPage());

		await dm.expectLightweightSignedOutBoot();
		await dm.expectAccessibleResponsiveHub();
		await dm.expectReleaseAssets();
		await dm.signInSynthetic({providerSubject: "dm", displayName: "Dungeon Master", secret});
		await player.signInSynthetic({providerSubject: "player", displayName: "Rowan Vale", secret});
		await dm.expectOrdinaryReadLatency();
		const campaignId = await dm.createCampaign("Ashen March E2E");
		await dm.expectLightweightCampaignBoot(campaignId);
		await dm.expectRoleAdaptiveCampaignOverview({campaignId, role: "dm", primaryAction: "dm"});
		await dm.expectAccessibleResponsiveCampaign(campaignId);
		await dm.expectRulesPolicySelectionJourney(campaignId);
		await dm.expectOfflineReconnectPosture(campaignId);
		const inviteUrl = await dm.createInvite(campaignId);
		await player.redeemInvite(inviteUrl, "Ashen March E2E");
		await player.expectRoleAdaptiveCampaignOverview({campaignId, role: "player", primaryAction: "character-setup"});
		const spectatorInviteUrl = await dm.createInvite(campaignId, "spectator");
		await spectator.signInSynthetic({providerSubject: "spectator", displayName: "Table Observer", secret});
		await spectator.redeemInvite(spectatorInviteUrl, "Ashen March E2E");
		await spectator.expectRoleAdaptiveCampaignOverview({campaignId, role: "spectator", primaryAction: "read-only"});
		await player.expectReadOnlyCampaignPolicySummary(campaignId);
		await dm.publishCampaignRuleViaApi({
			campaignId,
			ruleId: "tgtt.critical-rolls",
			parameter: "enabled",
			value: false,
		});
		await player.expectLiveCampaignPolicySummary({
			title: "Thelemar critical rolls",
			value: "Off · Advisory",
		});
		await player.expectCampaignDmScreenDenied(campaignId);

		const character = await player.copyLocalCharacterFromSheet({campaignId, name: "Rowan"});
		await player.expectRoleAdaptiveCampaignOverview({campaignId, role: "player", primaryAction: "character"});
		await dm.expectProtocolUpgradeRecovery({campaignId, characterName: "Rowan"});
		await dm.expectCampaignPartyTrackerProjection({campaignId, name: "Rowan"});
		await dm.gotoCampaign(campaignId);
		await player.editCharacterHpAndRollInitiative({campaignId, characterId: character.id, name: "Rowan", hp: 11});
		await dm.expectLiveCharacterUpdateAndRoll({characterName: "Rowan", hp: 11});

		await dm.grantXp({
			campaignId,
			characterName: "Rowan",
			amount: 250,
			reason: "Defeated the Ember Wyrm",
			recipientExpectation: () => player.expectLiveXpAwardArrival({
				amount: 250,
				totalXp: 250,
				reason: "Defeated the Ember Wyrm",
			}),
		});
		expect((await player.getCharacter(character.id)).data.xp).toBe(250);
		let spellcaster: Awaited<ReturnType<HubCampaignPage["createCharacter"]>> | null = null;
		let transientAwardTarget: Awaited<ReturnType<HubCampaignPage["createCharacter"]>> | null = null;
		const expectedLongsword = {
			name: "Longsword",
			source: "PHB",
			page: 149,
			edition: "classic",
			type: "M",
			rarity: "none",
			weight: 3,
			value: 1500,
			weaponCategory: "martial",
			property: ["V"],
			dmg1: "1d8",
			dmg2: "1d10",
			dmgType: "S",
			weapon: true,
		};
		await dm.awardCatalogItems({
			campaignId,
			characterNames: ["Rowan", "Mira", "Transient Award Target"],
			itemName: "Longsword",
			source: "PHB",
			quantity: 2,
			note: "For the Ashen Pass",
			beforeUseSelection: async () => {
				spellcaster = await player.createCharacter({campaignId, name: "Mira"});
				transientAwardTarget = await player.createCharacter({campaignId, name: "Transient Award Target"});
				await expect(dm.page.locator("#campaign-item-targets .hub-item-award__target", {hasText: "Mira"})).toHaveCount(1);
				await expect(dm.page.locator("#campaign-item-targets .hub-item-award__target", {hasText: "Transient Award Target"})).toHaveCount(1);
			},
			afterUncertainResponse: async () => {
				if (!transientAwardTarget) throw new Error("The transient award target was not created.");
				await player.archiveCharacterViaApi(transientAwardTarget.id);
				await expect(dm.page.locator("#campaign-item-targets .hub-item-award__target", {hasText: "Transient Award Target"})).toHaveCount(1);
			},
			recipientExpectation: () => player.expectLiveAwardArrival({
				itemName: "Longsword",
				source: "PHB",
				quantity: 2,
				reason: "For the Ashen Pass",
			}),
		});
		await dm.expectActivitySurvivesRefresh({
			campaignId,
			expectedText: [
				"Reason: Defeated the Ember Wyrm",
				"Reason: For the Ashen Pass",
			],
		});
		expect((await player.getCharacter(character.id)).data.inventory).toEqual(expect.arrayContaining([
			expect.objectContaining({item: expect.objectContaining(expectedLongsword), quantity: 2}),
		]));
		if (!spellcaster) throw new Error("The spellcaster was not created during the item-award refresh regression.");
		expect((await player.getCharacter(spellcaster.id)).data.inventory).toEqual(expect.arrayContaining([
			expect.objectContaining({item: expect.objectContaining(expectedLongsword), quantity: 2}),
		]));

		await dm.applyDamage({campaignId, characterName: "Rowan", amount: 4});
		expect((await player.getCharacter(character.id)).data.hp.current).toBe(7);
		expect(spellcaster.data.spellcasting.spellSlots[1].current).toBe(2);
		await dm.spendSpellSlot({campaignId, characterName: "Mira", level: 1, amount: 1});
		expect((await player.getCharacter(spellcaster.id)).data.spellcasting.spellSlots[1].current).toBe(1);
		await dm.expectInsufficientSpellSlotSpend({campaignId, characterName: "Mira", level: 1, amount: 2});

		await player.reserveItemAndCurrencyToParty({
			campaignId,
			characterName: "Rowan",
			itemName: "Longsword",
			quantity: 1,
			currency: {cp: 3, sp: 2, ep: 1, gp: 3, pp: 1},
			isPostConnectRefreshHeld: true,
		});
		await dm.acceptFirstPendingTransfer({
			campaignId,
			expectedText: ["Rowan", "1 × Longsword · PHB", "3 CP", "2 SP", "1 EP", "3 GP", "1 PP", "Party inventory"],
			expectedAbsentText: ["Rowan Vale"],
		});
		await dm.expectTransferItemAvailable({sourceName: "Party inventory", itemName: "Longsword"});
		const transferredCharacter = await player.getCharacter(character.id);
		expect(transferredCharacter.data.currency).toEqual(expect.objectContaining({cp: 5, sp: 4, ep: 3, gp: 7, pp: 1}));
		expect(transferredCharacter.data.inventory).toEqual(expect.arrayContaining([
			expect.objectContaining({item: expect.objectContaining(expectedLongsword), quantity: 1}),
		]));
		const partyInventory = await dm.getPartyInventory(campaignId);
		expect(partyInventory.currency).toEqual(expect.objectContaining({cp: 3, sp: 2, ep: 1, gp: 3, pp: 1}));
		expect(partyInventory.inventory).toEqual(expect.arrayContaining([
			expect.objectContaining({item: expect.objectContaining(expectedLongsword), quantity: 1}),
		]));
		await dm.awardStashItems({
			campaignId,
			characterNames: ["Mira"],
			itemName: "Longsword",
			source: "PHB",
			quantity: 1,
		});
		expect((await dm.getPartyInventory(campaignId)).inventory).not.toEqual(expect.arrayContaining([
			expect.objectContaining({item: expect.objectContaining({name: "Longsword", source: "PHB"})}),
		]));
		expect((await player.getCharacter(spellcaster.id)).data.inventory).toEqual(expect.arrayContaining([
			expect.objectContaining({item: expect.objectContaining(expectedLongsword), quantity: 3}),
		]));
		await player.expectInsufficientTransferFeedback({campaignId, characterName: "Rowan"});

		await player.gotoCampaign(campaignId);
		await player.openCampaignWorkbench();
		await spectator.gotoCampaign(campaignId);
		await spectator.openCampaignWorkbench();
		await dm.awardCatalogItemToPartyStash({
			campaignId,
			itemName: "Torch",
			source: "PHB",
			quantity: 4,
			recoverLostResponse: true,
		});
		await expect.poll(async () => (await dm.getPartyInventory(campaignId)).inventory
			.find((entry: any) => entry.item?.name === "Torch")?.quantity).toBe(4);
		await dm.awardCatalogItemToPartyStash({
			campaignId,
			itemName: "Torch",
			source: "PHB",
			quantity: 2,
			expectedTotalQuantity: 6,
		});
		await expect.poll(async () => (await dm.getPartyInventory(campaignId)).inventory
			.find((entry: any) => entry.item?.name === "Torch")?.quantity).toBe(6);
		await player.expectInventoryWorkspace({
			role: "player",
			itemName: "Torch",
			quantity: 4,
			ownedNames: ["Rowan", "Mira"],
		});
		await spectator.expectInventoryWorkspace({
			role: "spectator",
			itemName: "Torch",
			quantity: 4,
		});

		await secondDevice.signInSynthetic({providerSubject: "player", displayName: "Rowan Vale", secret});
		await secondDevice.gotoCampaign(campaignId);
		await secondDevice.openCampaignWorkbench();
		await secondDevice.page.locator("#campaign-transfer-source").selectOption({label: "Rowan"});
		await secondDevice.page.locator("#campaign-transfer-target").selectOption({label: "Party inventory"});
		await secondDevice.page.locator("#campaign-transfer-gp").fill("1");
		let transferStartedCount = 0;
		let continueTransfer = () => {};
		const transferGate = new Promise<void>(resolve => {
			continueTransfer = resolve;
		});
		await secondDevice.page.route(`**/api/campaigns/${campaignId}/transfers`, async route => {
			if (route.request().method() !== "POST") {
				await route.continue();
				return;
			}
			transferStartedCount++;
			await transferGate;
			await route.continue();
		});
		const transferSubmit = secondDevice.page.locator("#campaign-transfer-form button[type='submit']");
		const isTransferStarted = () => {
			if (transferStartedCount > 1) {
				throw new Error(`Second-device fencing issued duplicate transfers (requests=${transferStartedCount}).`);
			}
			return transferStartedCount === 1;
		};
		const pGetTransferDiagnostics = async () => JSON.stringify({
			requests: transferStartedCount,
			source: await secondDevice.page.locator("#campaign-transfer-source").inputValue().catch(() => null),
			target: await secondDevice.page.locator("#campaign-transfer-target").inputValue().catch(() => null),
			gp: await secondDevice.page.locator("#campaign-transfer-gp").inputValue().catch(() => null),
			busy: await secondDevice.page.locator("#campaign-transfer-form").getAttribute("aria-busy").catch(() => null),
			status: await secondDevice.page.locator("#campaign-transfer-form-status").textContent().catch(() => null),
		});
		for (let attempt = 1; attempt <= 2; attempt++) {
			if (isTransferStarted()) break;
			try {
				await transferSubmit.click({timeout: 5_000});
			} catch (error) {
				if (isTransferStarted()) break;
				const isEnabled = await transferSubmit.isEnabled().catch(() => false);
				if (attempt === 1 && isEnabled) continue;
				throw new Error(
					`Second-device transfer click did not reach the request boundary `
					+ `(attempt=${attempt}; ${await pGetTransferDiagnostics()}).`,
					{cause: error},
				);
			}
			try {
				await expect.poll(isTransferStarted, {timeout: 5_000}).toBe(true);
				break;
			} catch (error) {
				if (isTransferStarted()) break;
				const isEnabled = await transferSubmit.isEnabled().catch(() => false);
				if (attempt === 1 && isEnabled) continue;
				throw new Error(
					`Second-device transfer did not reach the request boundary `
					+ `(attempt=${attempt}; ${await pGetTransferDiagnostics()}).`,
					{cause: error},
				);
			}
		}
		await expect.poll(isTransferStarted, {timeout: 15_000}).toBe(true);
		await expect(secondDevice.page.locator("#campaign-party-roster")).toContainText("Rowan");
		allowHubConsoleErrors(hubResourceFailure({
			status: 401,
			url: new RegExp(`/api/campaigns/${campaignId}/transfers$`),
			reason: "The held second-device transfer is released only after its session is revoked, so the BFF answers 401 AUTH_REQUIRED.",
		}));
		await player.revokeOtherSession();
		continueTransfer();
		expect((await secondDevice.page.request.get("/api/campaigns")).status()).toBe(401);
		await secondDevice.expectSessionRevokedWhileOpen({characterName: "Rowan"});
		await secondDevice.page.unroute(`**/api/campaigns/${campaignId}/transfers`);

		await player.gotoCampaign(campaignId);
		allowHubConsoleErrors(hubResourceFailure({
			status: 404,
			url: new RegExp(`/api/campaigns/${campaignId}(?:/[a-z-]+)?(?:\\?[^#]*)?$`),
			reason: "After the DM removes Rowan, Rowan's open campaign page discovers the access loss through non-enumerating 404s: the stored active-campaign revalidation and whichever realtime refresh reads (transfers, actions, members, ...) were in flight when removal committed.",
		}));
		await dm.removeMember({campaignId, displayName: "Rowan Vale"});
		await player.expectMembershipRevokedWhileOpen({characterName: "Rowan"});
		expect((await player.page.request.get(`/api/campaigns/${campaignId}`)).status()).toBe(404);
		expect((await player.getCharacter(character.id)).campaignId).toBeNull();

		await player.requestDeletion();
		await grace.signInSynthetic({providerSubject: "player", displayName: "Rowan Vale", secret});
		expect((await grace.page.request.get("/api/campaigns")).status()).toBe(423);
		await grace.cancelDeletion();
		expect((await grace.page.request.get("/api/campaigns")).status()).toBe(200);
		await player.signInSynthetic({providerSubject: "player", displayName: "Rowan Vale", secret});
		await player.signOutAndExpectLocalCharacter({characterId: character.clientImportId, name: "Rowan"});
	} finally {
		await Promise.all([
			pCloseContext(dmContext),
			pCloseContext(playerContext),
			pCloseContext(spectatorContext),
			pCloseContext(secondDeviceContext),
			pCloseContext(graceContext),
		]);
	}
});
