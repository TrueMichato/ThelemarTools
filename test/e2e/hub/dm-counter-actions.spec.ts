import {expect, test} from "./fixtures";
import {CharacterSheetPage} from "../pages/CharacterSheetPage";
import {HubCampaignPage} from "../pages/HubCampaignPage";

// ADR 0023 counter pack: the DM sets counters from the campaign workbench and the owner's open sheet follows.
test("DM counter actions set temporary hit points, inspiration and death saves on the owner's open sheet", async ({browser}) => {
	test.setTimeout(180_000);
	const secret = process.env.HUB_TEST_AUTH_SECRET;
	if (!secret) throw new Error("HUB_TEST_AUTH_SECRET is required.");

	const contextOptions = {
		baseURL: process.env.HUB_E2E_ORIGIN || "https://localhost:8443",
		ignoreHTTPSErrors: true,
	};
	const dmContext = await browser.newContext(contextOptions);
	const ownerContext = await browser.newContext(contextOptions);
	try {
		const dm = new HubCampaignPage(await dmContext.newPage());
		const owner = new HubCampaignPage(await ownerContext.newPage());
		await dm.signInSynthetic({providerSubject: "dm-counter-e2e-dm", displayName: "Counter DM", secret});
		await owner.signInSynthetic({providerSubject: "dm-counter-e2e-owner", displayName: "Counter Owner", secret});

		const campaignId = await dm.createCampaign("DM Counter Actions E2E");
		await owner.redeemInviteTokenViaApi(await dm.createInviteViaApi(campaignId));
		const character = await owner.createCharacter({campaignId, name: "Counter Owner Wren", hpCurrent: 8});
		const ownerSheet = new CharacterSheetPage(owner.page);
		await ownerSheet.gotoCampaignCharacter({campaignId, characterId: character.id});
		await ownerSheet.waitForHubRealtimeLive();
		expect(await ownerSheet.getTempHp()).toBe(0);
		expect(await ownerSheet.hasInspiration()).toBe(false);

		await dm.submitDmCounterAction({
			campaignId,
			targetCharacterName: character.name,
			actionType: "hp_temp_set",
			amount: 7,
			statusMessage: "Temporary hit points set to 7.",
		});
		await ownerSheet.expectHubEffectNotice("Temporary hit points set to 7 by the DM.");
		await expect.poll(() => ownerSheet.getTempHp(), {timeout: 30_000}).toBe(7);

		await dm.submitDmCounterAction({
			campaignId,
			targetCharacterName: character.name,
			actionType: "inspiration_set",
			inspiration: true,
			statusMessage: "Inspiration given.",
		});
		await ownerSheet.expectHubEffectNotice("Inspiration granted by the DM.");
		await expect.poll(() => ownerSheet.hasInspiration(), {timeout: 30_000}).toBe(true);

		const repeated = await dm.submitDmCounterAction({
			campaignId,
			targetCharacterName: character.name,
			actionType: "inspiration_set",
			inspiration: true,
			statusMessage: "Inspiration given.",
		});
		expect(repeated.operation.changed).toBe(false);
		await ownerSheet.expectHubEffectNotice("Campaign update applied; your inspiration was already set.");

		await dm.submitDmCounterAction({
			campaignId,
			targetCharacterName: character.name,
			actionType: "death_save_set",
			deathSaves: {successes: 1, failures: 2},
			statusMessage: "Death saves set.",
		});
		await ownerSheet.expectHubEffectNotice("Death saves set to 1 success and 2 failures by the DM.");
		await expect.poll(async () => {
			const {successes, failures} = await ownerSheet.getDeathSaves();
			return {successes, failures};
		}, {timeout: 30_000}).toEqual({successes: 1, failures: 2});

		const canonical = (await dm.getCharacter(character.id)).data;
		expect(canonical.hp.temp).toBe(7);
		expect(canonical.inspiration).toBe(true);
		expect(canonical.deathSaves).toMatchObject({successes: 1, failures: 2});
	} finally {
		await Promise.all([dmContext.close(), ownerContext.close()]);
	}
});
