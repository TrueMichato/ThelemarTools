import {expect, test, type Page} from "@playwright/test";
import {HubCampaignPage} from "../pages/HubCampaignPage";

/**
 * B2 onboarding: a player creates a character directly in the campaign. The builder runs under the
 * campaign's content policy, the finished character is saved once to the campaign, and a labelled,
 * un-synced local backup stays in the player's browser. "Bring an existing character" pre-flights an
 * incompatible local copy before it is sent.
 */
test.describe("Campaign Hub character creation in the campaign", () => {
	const secret = process.env.HUB_TEST_AUTH_SECRET;
	const contextOptions = {
		baseURL: process.env.HUB_E2E_ORIGIN || "https://localhost:8443",
		ignoreHTTPSErrors: true,
	};

	test.beforeEach(() => {
		if (!secret) throw new Error("HUB_TEST_AUTH_SECRET is required.");
	});

	const watchErrors = (page: Page, pageErrors: string[]) => {
		page.on("pageerror", error => pageErrors.push(error.message));
	};

	test("a player creates a policy-compliant character in the campaign, keeps a labelled local backup, and the DM sees it", async ({browser}) => {
		test.setTimeout(300_000);
		const dmContext = await browser.newContext(contextOptions);
		const playerContext = await browser.newContext(contextOptions);
		const pageErrors: string[] = [];
		try {
			const dm = new HubCampaignPage(await dmContext.newPage());
			const player = new HubCampaignPage(await playerContext.newPage());
			watchErrors(player.page, pageErrors);
			await dm.signInSynthetic({providerSubject: "create-in-campaign-dm", displayName: "Create In Campaign DM", secret: secret!});
			await player.signInSynthetic({providerSubject: "create-in-campaign-player", displayName: "Ilsa Brightwater", secret: secret!});
			const campaignName = "Lantern Road Onboarding";
			const campaignId = await dm.createCampaign(campaignName);
			await dm.publishDefaultCampaignRulesViaApi(campaignId);
			await dm.publishContentPolicyViaApi({
				campaignId,
				sources: ["PHB"],
				species: ["Human (Base)|PHB"],
				editions: ["2014"],
			});
			await player.redeemInviteTokenViaApi(await dm.createInviteViaApi(campaignId, "player"));

			await player.gotoCampaign(campaignId);
			await player.expectCampaignPrimaryAction({primaryAction: "character-setup"});

			const name = "Ilsa of the Lantern Road";
			const characterId = await player.createCharacterInCampaign({campaignId, name, campaignName, deniedRace: "Elf"});

			const created = await dm.getCharacter(characterId);
			expect(created.campaignId ?? created.character?.campaignId).toBe(campaignId);
			expect((created.data ?? created.character?.data).name).toBe(name);
			await dm.expectCampaignCharacterListed({campaignId, name});

			const backups = await player.getCampaignCreateLocalBackups(campaignId);
			expect(backups).toHaveLength(1);
			const [backup] = backups;
			expect(backup.id).not.toBe(characterId);
			expect(backup.name).toBe(name);
			expect(backup.localBackup).toEqual(expect.objectContaining({kind: "campaignCreate", campaignId, campaignName}));
			for (const key of ["rulesVersionId", "carryAuthority", "hubBrewHash", "campaignId"]) expect(backup).not.toHaveProperty(key);

			await player.gotoCampaign(campaignId);
			await player.expectCampaignPrimaryAction({primaryAction: "character", characterName: name});
			await player.openLocalCharacterCopyPicker();
			await expect(player.page.locator("#campaign-upload-local-select option", {hasText: `Backup of ${name} (${campaignName})`}))
				.toHaveCount(1);
			expect(pageErrors).toEqual([]);
		} finally {
			await dmContext.close();
			await playerContext.close();
		}
	});

	test("Add cloud copy names the content the campaign would reject before sending it", async ({browser}) => {
		test.setTimeout(180_000);
		const context = await browser.newContext(contextOptions);
		try {
			const hub = new HubCampaignPage(await context.newPage());
			await hub.signInSynthetic({providerSubject: "create-in-campaign-preflight", displayName: "Preflight DM", secret: secret!});
			const localCharacterName = "Incompatible XPHB Fighter";
			await hub.seedLocalCharacterForCampaignImport({
				name: localCharacterName,
				classSource: "XPHB",
				race: {name: "Dragonborn", source: "XPHB", edition: "one"},
			});
			const campaignId = await hub.createCampaign("Preflight Onboarding");
			await hub.publishDefaultCampaignRulesViaApi(campaignId);
			await hub.publishContentPolicyViaApi({
				campaignId,
				sources: ["PHB"],
				species: ["Human (Base)|PHB"],
				editions: ["2014"],
			});
			await hub.expectLocalCharacterCopyPreflightBlocked({
				campaignId,
				localCharacterName,
				expectedText: ["The campaign can't accept some of this character's content", /fighter/i, "XPHB", "The campaign rules don't allow"],
			});
		} finally {
			await context.close();
		}
	});
});
