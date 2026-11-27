import { expect, test, type BrowserContext } from "@playwright/test";
import { HubCampaignPage } from "../pages/HubCampaignPage";

const pClose = (context: BrowserContext) => Promise.race([context.close().catch((error) => console.warn("Group 1 browser context cleanup failed:", error.message)), new Promise<void>((resolve) => setTimeout(resolve, 5_000))]);

test("XPHB Heal and Lesser Restoration use production consent, stored condition identity and private failure", async ({ browser }) => {
	test.setTimeout(240_000);
	const secret = process.env.HUB_TEST_AUTH_SECRET;
	if (!secret) throw new Error("HUB_TEST_AUTH_SECRET is required.");
	const contexts = await Promise.all(Array.from({ length: 3 }, () => browser.newContext({ baseURL: process.env.HUB_E2E_ORIGIN || "https://localhost:8443", ignoreHTTPSErrors: true })));
	try {
		const [dm, caster, owner] = await Promise.all(contexts.map(async (context) => new HubCampaignPage(await context.newPage())));
		await Promise.all(
			[dm, caster, owner].map((participant, index) =>
				participant.signInSynthetic({
					providerSubject: `group1-peer-spells-${index}`,
					displayName: ["DM", "Cleric", "Peer owner"][index],
					secret,
				}),
			),
		);
		const campaignId = await dm.createCampaign("Group 1 reviewed peer spells");
		for (const participant of [caster, owner]) await participant.redeemInviteTokenViaApi(await dm.createInviteViaApi(campaignId));
		const rulesVersionId = await dm.publishDefaultCampaignRulesViaApi(campaignId);
		const source = await caster.createCharacter({
			campaignId,
			rulesVersionId,
			name: "Aster",
			className: "Cleric",
			classSource: "XPHB",
			classLevel: 11,
			spellSlots: { 2: { current: 3, max: 3 }, 6: { current: 1, max: 1 } },
			spellsKnown: [
				{ id: "lesser-restoration|XPHB", name: "Lesser Restoration", source: "XPHB", level: 2, prepared: true, sourceClass: "Cleric", sourceFeature: "Prepared Spells" },
				{ id: "heal|XPHB", name: "Heal", source: "XPHB", level: 6, prepared: true, sourceClass: "Cleric", sourceFeature: "Prepared Spells" },
			],
		});
		// Stored as the 2014 identity: an XPHB Lesser Restoration must still remove it.
		const target = await owner.createCharacter({ campaignId, rulesVersionId, name: "Bryn", hpCurrent: 3, conditions: [{ name: "Poisoned", source: "PHB" }] });
		await caster.openCharacterSheetFromCampaign({ campaignId, characterId: source.id, name: "Aster" });
		await owner.openCharacterSheet({ campaignId, characterId: target.id, name: "Bryn" });
		await owner.waitForCharacterRealtimeLive();

		await test.step("Propose XPHB Heal with its unapplied condition endings labelled", () =>
			caster.castSpellAtPeerTarget({ spellName: "Heal", targetName: "Bryn", tableRules: ["applies only the 70 HP", "does NOT end the Blinded, Deafened or Poisoned"] }),
		);
		expect((await caster.getCharacter(source.id)).data.spellcasting.spellSlots[6].current).toBe(1);
		await expect(owner.page.locator("#charsheet-hub-effects")).toContainText("does NOT end the Blinded, Deafened or Poisoned");
		await owner.resolveIncomingPeerSpell({ spellName: "Heal", decision: "Approve" });
		await caster.expectOutgoingPeerSpellStatus({ spellName: "Heal", targetName: "Bryn", status: "applied" });
		expect((await caster.getCharacter(source.id)).data.spellcasting.spellSlots[6].current).toBe(0);
		expect((await owner.getCharacter(target.id)).data.hp.current).toBe(12);
		await owner.expectCharacterSheetHp(12);
		expect((await owner.getCharacter(target.id)).data.conditions).toEqual([{ name: "Poisoned", source: "PHB" }]);

		await test.step("Propose XPHB Lesser Restoration ending Poisoned", () =>
			caster.castSpellAtPeerTarget({ spellName: "Lesser Restoration", targetName: "Bryn", conditionName: "Poisoned", tableRules: ["as stored on the target's sheet"] }),
		);
		expect((await caster.getCharacter(source.id)).data.spellcasting.spellSlots[2].current).toBe(3);
		await owner.resolveIncomingPeerSpell({ spellName: "Lesser Restoration", decision: "Approve" });
		await caster.expectOutgoingPeerSpellStatus({ spellName: "Lesser Restoration", targetName: "Bryn", status: "applied" });
		expect((await caster.getCharacter(source.id)).data.spellcasting.spellSlots[2].current).toBe(2);
		expect((await owner.getCharacter(target.id)).data.conditions).toEqual([]);
		await expect.poll(() => owner.page.evaluate(() => (window as any).charSheet?._state?.getConditions?.().map((condition: any) => condition.name ?? condition)), { timeout: 20_000 }).toEqual([]);

		await test.step("Lesser Restoration for an absent condition fails privately without spending the slot", () =>
			caster.castSpellAtPeerTarget({ spellName: "Lesser Restoration", targetName: "Bryn", conditionName: "Blinded", tableRules: ["as stored on the target's sheet"] }),
		);
		await owner.resolveIncomingPeerSpell({ spellName: "Lesser Restoration", decision: "Approve" });
		await caster.expectOutgoingPeerSpellStatus({ spellName: "Lesser Restoration", targetName: "Bryn", status: "failed" });
		expect((await caster.getCharacter(source.id)).data.spellcasting.spellSlots[2].current).toBe(2);
		const targetAfter = (await owner.getCharacter(target.id)).data;
		expect({ hp: targetAfter.hp.current, conditions: targetAfter.conditions }).toEqual({ hp: 12, conditions: [] });
	} finally {
		await Promise.all(contexts.map(pClose));
	}
});
