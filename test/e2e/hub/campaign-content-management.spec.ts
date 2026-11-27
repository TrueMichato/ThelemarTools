import {expect, test, type Page} from "@playwright/test";
import {HubCampaignPage} from "../pages/HubCampaignPage";

/**
 * A1 campaign content management: the Campaign content panel lists what characters can use, the DM manages
 * campaign homebrew versions there (publish, remove, re-activate, publish from browser homebrew), players see it
 * read-only, and a content rejection sends the player to the panel.
 */
test.describe("Campaign Hub campaign content management", () => {
	const secret = process.env.HUB_TEST_AUTH_SECRET;
	const contextOptions = {
		baseURL: process.env.HUB_E2E_ORIGIN || "https://localhost:8443",
		ignoreHTTPSErrors: true,
	};

	const getBrewBody = ({source, full, race, spell}: {source: string; full: string; race: string; spell: string}) => ({
		_meta: {sources: [{json: source, abbreviation: source, full}]},
		race: [{name: race, source, size: ["M"], speed: 30, entries: ["A traveller of the lantern roads."]}],
		spell: [{name: spell, source, level: 1, school: "V", time: [{number: 1, unit: "action"}], range: {type: "point", distance: {type: "self"}}, components: {v: true}, duration: [{type: "instant"}], entries: ["A small light."]}],
	});
	const LANTERN = {source: "LRF", full: "Lantern Road Folios", race: "Lanternfolk", spell: "Lantern Spark"};
	const EMBER = {source: "EMBA", full: "Ember Archive", race: "Emberkin", spell: "Ember Mote"};

	test.beforeEach(() => {
		if (!secret) throw new Error("HUB_TEST_AUTH_SECRET is required.");
	});

	const watchErrors = (page: Page, pageErrors: string[]) => {
		page.on("pageerror", error => pageErrors.push(error.message));
	};

	test("a DM publishes, removes, and re-activates campaign homebrew while players see it read-only and are sent to it on rejection", async ({browser}) => {
		test.setTimeout(300_000);
		const dmContext = await browser.newContext(contextOptions);
		const playerContext = await browser.newContext(contextOptions);
		const pageErrors: string[] = [];
		try {
			const dm = new HubCampaignPage(await dmContext.newPage());
			const player = new HubCampaignPage(await playerContext.newPage());
			watchErrors(dm.page, pageErrors);
			watchErrors(player.page, pageErrors);
			await dm.signInSynthetic({providerSubject: "content-panel-dm", displayName: "Content Panel DM", secret: secret!});
			await player.signInSynthetic({providerSubject: "content-panel-player", displayName: "Content Panel Player", secret: secret!});
			const campaignId = await dm.createCampaign("Lantern Road Content");
			await dm.publishDefaultCampaignRulesViaApi(campaignId);
			await player.redeemInviteTokenViaApi(await dm.createInviteViaApi(campaignId, "player"));
			const lanternRace = {name: LANTERN.race, source: LANTERN.source};

			await dm.openCampaignContent(campaignId);
			await dm.expectCampaignContentBrew({
				status: "No campaign homebrew · official books and site homebrew only",
				sources: [],
				versions: [],
			});
			await expect(dm.page.locator("#campaign-content-rules-list")).toContainText("Every available source");
			await dm.uploadCampaignBrewFile({filename: "lantern-road.json", body: getBrewBody(LANTERN)});
			await dm.expectCampaignContentBrew({
				status: "Campaign homebrew active: 1 document (version 1)",
				sources: ["Lantern Road Folios (LRF) · 2 entries"],
				versions: ["Version 1 · Active"],
			});
			await expect(dm.page.locator("#campaign-brew-status")).toHaveText("Campaign homebrew active: 1 document (version 1)");

			await player.openCampaignContent(campaignId);
			await player.expectCampaignContentReadOnly();
			await player.expectCampaignContentBrew({
				status: "Campaign homebrew active: 1 document (version 1)",
				sources: ["Lantern Road Folios (LRF) · 2 entries"],
				versions: ["Version 1 · Active"],
			});
			const admitted = await player.createCharacter({campaignId, name: "Wick of the Lantern Road", race: lanternRace});

			await dm.removeCampaignHomebrew();
			await dm.expectCampaignContentBrew({
				status: "No campaign homebrew · official books and site homebrew only",
				sources: [],
				versions: ["Version 1"],
			});
			await expect(dm.page.locator("#campaign-content-remove")).toBeHidden();
			// The player's open panel follows the removal through realtime, without a reload.
			await expect(player.page.locator("#campaign-content-brew-status"))
				.toHaveText("No campaign homebrew · official books and site homebrew only", {timeout: 30_000});
			await expect(player.page.locator("#campaign-content-versions li")).toHaveText(["No campaign homebrew has been published."]);

			const kept = await player.getCharacter(admitted.id);
			expect((kept.data ?? kept.character?.data).race).toEqual(expect.objectContaining(lanternRace));
			await player.expectCharacterCreateRejectedByContentPolicy({campaignId, race: lanternRace});
			await player.expectLocalCharacterCopyRejectedToCampaignContent({
				campaignId,
				name: "Late Lantern Traveller",
				race: lanternRace,
				expectedText: [
					"The campaign can't accept some of this character's content",
					"ask your DM to add the homebrew that provides it in Campaign content",
				],
			});
			await player.expectCampaignContentReadOnly();

			await dm.openCampaignContent(campaignId);
			await dm.activateCampaignBrewVersion(1);
			await dm.expectCampaignContentBrew({
				status: "Campaign homebrew active: 1 document (version 1)",
				sources: ["Lantern Road Folios (LRF) · 2 entries"],
				versions: ["Version 1 · Active"],
			});
			await player.createCharacter({campaignId, name: "Second Lantern Traveller", race: lanternRace});
			expect(pageErrors).toEqual([]);
		} finally {
			await dmContext.close();
			await playerContext.close();
		}
	});

	test("a co-DM's upload never silently replaces campaign homebrew another DM changed meanwhile", async ({browser}) => {
		test.setTimeout(240_000);
		const dmContext = await browser.newContext(contextOptions);
		const coDmContext = await browser.newContext(contextOptions);
		const pageErrors: string[] = [];
		try {
			const dm = new HubCampaignPage(await dmContext.newPage());
			const coDm = new HubCampaignPage(await coDmContext.newPage());
			watchErrors(dm.page, pageErrors);
			watchErrors(coDm.page, pageErrors);
			await dm.signInSynthetic({providerSubject: "content-race-dm", displayName: "Content Race DM", secret: secret!});
			await coDm.signInSynthetic({providerSubject: "content-race-co-dm", displayName: "Content Race Co-DM", secret: secret!});
			const campaignId = await dm.createCampaign("Lantern Road Race");
			await dm.publishDefaultCampaignRulesViaApi(campaignId);
			await coDm.redeemInviteTokenViaApi(await dm.createInviteViaApi(campaignId, "co_dm"));

			await dm.openCampaignContent(campaignId);
			await dm.uploadCampaignBrewFile({filename: "lantern-road.json", body: getBrewBody(LANTERN)});
			await coDm.openCampaignContent(campaignId);
			await coDm.expectCampaignContentBrew({
				status: "Campaign homebrew active: 1 document (version 1)",
				sources: ["Lantern Road Folios (LRF) · 2 entries"],
				versions: ["Version 1 · Active"],
			});

			// The DM removes campaign homebrew after the co-DM composed the replacement against version 1.
			const lanternId = await dm.getActiveCampaignBrewVersionIdViaApi(campaignId);
			await coDm.uploadCampaignBrewFileRacingActivation({
				filename: "ember-archive.json",
				body: getBrewBody(EMBER),
				fnChangeBeforeActivate: () => dm.removeCampaignHomebrewViaApi({campaignId, expectedBrewBundleVersionId: lanternId!}),
				expectedText: "Someone else changed campaign homebrew while you were working. Your homebrew was saved as version 2 but not activated.",
			});
			// The DM's removal stands; the co-DM's upload is kept in history, inactive, and the view is current.
			await coDm.expectCampaignContentBrew({
				status: "No campaign homebrew · official books and site homebrew only",
				sources: [],
				versions: ["Version 2", "Version 1"],
			});
			expect(await dm.getActiveCampaignBrewVersionIdViaApi(campaignId)).toBeNull();

			// After reviewing the current state, the co-DM deliberately activates the saved version.
			await coDm.activateCampaignBrewVersion(2);
			await coDm.expectCampaignContentBrew({
				status: "Campaign homebrew active: 1 document (version 2)",
				sources: ["Ember Archive (EMBA) · 2 entries"],
				versions: ["Version 2 · Active", "Version 1"],
			});
			expect(pageErrors).toEqual([]);
		} finally {
			await dmContext.close();
			await coDmContext.close();
		}
	});

	test("a DM reviews browser homebrew and publishes only the selected sources, leaving personal homebrew unchanged", async ({browser}) => {
		test.setTimeout(240_000);
		const context = await browser.newContext(contextOptions);
		const pageErrors: string[] = [];
		try {
			const dm = new HubCampaignPage(await context.newPage());
			watchErrors(dm.page, pageErrors);
			await dm.signInSynthetic({providerSubject: "content-picker-dm", displayName: "Content Picker DM", secret: secret!});
			const campaignId = await dm.createCampaign("Ember Archive Content");
			await dm.publishDefaultCampaignRulesViaApi(campaignId);
			await dm.openCampaignContent(campaignId);
			await dm.uploadCampaignBrewFile({filename: "lantern-road.json", body: getBrewBody(LANTERN)});

			const browserBrew = [
				{head: {docIdLocal: "ember", filename: "ember-archive.json"}, body: getBrewBody(EMBER)},
				{head: {docIdLocal: "lantern", filename: "lantern-road.json"}, body: getBrewBody(LANTERN)},
				{
					head: {docIdLocal: "site", url: "https://raw.githubusercontent.com/TheGiddyLimit/homebrew/refs/heads/master/book/MCDM%20Productions%3B%20Arcadia%20Issue%201.json"},
					body: getBrewBody({source: "SITEBREW", full: "Site Served Brew", race: "Sitefolk", spell: "Site Spark"}),
				},
			];
			await dm.seedBrowserHomebrew(browserBrew);
			await dm.expectCharacterCreateRejectedByContentPolicy({campaignId, race: {name: EMBER.race, source: EMBER.source}});

			await dm.openCampaignContent(campaignId);
			await dm.publishBrowserHomebrew({
				select: ["Ember Archive"],
				expectStatuses: {
					"Ember Archive": "Not yet in this campaign",
					"Lantern Road Folios": "Already in campaign homebrew",
					"Site Served Brew": "Already available on this site · no need to publish",
				},
				expectPreview: ["Ember Archive (EMBA) · 2 entries", "Lantern Road Folios (LRF) · 2 entries"],
			});
			await expect(dm.page.locator("[data-brew-candidate='Site Served Brew'] input[type='checkbox']")).toBeDisabled();
			await dm.expectCampaignContentBrew({
				status: "Campaign homebrew active: 2 documents (version 2)",
				sources: ["Ember Archive (EMBA) · 2 entries", "Lantern Road Folios (LRF) · 2 entries"],
				versions: ["Version 2 · Active", "Version 1"],
			});
			await dm.createCharacter({campaignId, name: "Ember Archivist", race: {name: EMBER.race, source: EMBER.source}});
			expect(await dm.getBrowserHomebrew()).toEqual(browserBrew);
			expect(pageErrors).toEqual([]);
		} finally {
			await context.close();
		}
	});
});
