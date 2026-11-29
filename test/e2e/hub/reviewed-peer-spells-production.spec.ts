import type { BrowserContext } from "@playwright/test";
import { expect, test } from "./fixtures";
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

test("XPHB Mass Cure Wounds applies one slot to the approved subset after early caster finalize", async ({ browser }) => {
	test.setTimeout(240_000);
	const secret = process.env.HUB_TEST_AUTH_SECRET;
	if (!secret) throw new Error("HUB_TEST_AUTH_SECRET is required.");
	const contexts = await Promise.all(Array.from({ length: 4 }, () => browser.newContext({ baseURL: process.env.HUB_E2E_ORIGIN || "https://localhost:8443", ignoreHTTPSErrors: true })));
	try {
		const [dm, caster, owner, silentOwner] = await Promise.all(contexts.map(async (context) => new HubCampaignPage(await context.newPage())));
		await Promise.all(
			[dm, caster, owner, silentOwner].map((participant, index) =>
				participant.signInSynthetic({
					providerSubject: `group1-mass-cure-wounds-${index}`,
					displayName: ["DM", "Cleric", "Peer owner", "Silent owner"][index],
					secret,
				}),
			),
		);
		const campaignId = await dm.createCampaign("Group 1 Mass Cure Wounds");
		for (const participant of [caster, owner, silentOwner]) await participant.redeemInviteTokenViaApi(await dm.createInviteViaApi(campaignId));
		const rulesVersionId = await dm.publishDefaultCampaignRulesViaApi(campaignId);
		const source = await caster.createCharacter({
			campaignId,
			rulesVersionId,
			name: "Aster",
			className: "Cleric",
			classSource: "XPHB",
			classLevel: 9,
			spellSlots: { 1: { current: 4, max: 4 }, 2: { current: 3, max: 3 }, 3: { current: 3, max: 3 }, 4: { current: 3, max: 3 }, 5: { current: 1, max: 1 } },
			spellsKnown: [{ id: "mass-cure-wounds|XPHB", name: "Mass Cure Wounds", source: "XPHB", level: 5, prepared: true, sourceClass: "Cleric", sourceFeature: "Prepared Spells" }],
		});
		const bryn = await owner.createCharacter({ campaignId, rulesVersionId, name: "Bryn", hpCurrent: 3 });
		const cato = await silentOwner.createCharacter({ campaignId, rulesVersionId, name: "Cato", hpCurrent: 4 });
		await caster.openCharacterSheetFromCampaign({ campaignId, characterId: source.id, name: "Aster" });
		await caster.enableReviewedMultiTargetFixture({ campaignId, secret });
		await caster.refreshProductionMultiTargetCapability();
		await owner.openCharacterSheet({ campaignId, characterId: bryn.id, name: "Bryn" });
		await owner.waitForCharacterRealtimeLive();

		const refs = await caster.getMultiTargetRefs(campaignId);
		const chosen = [bryn.id, cato.id].map((id) => {
			const ref = refs.get(id);
			if (!ref) throw new Error("An authorized production candidate reference is missing.");
			return ref;
		});
		const operation = await test.step("Propose XPHB Mass Cure Wounds with its table rules", () =>
			caster.castProductionReviewedMultiTargetSpell({ spellName: "Mass Cure Wounds", maxTargets: 6, targetRefs: chosen, tableRules: ["5d8 + your spellcasting modifier", "One roll applies to every approved target."] }),
		);
		const card = caster.page.locator(`#charsheet-peer-targeting article[data-hub-action-id="${operation.operationId}"]`);
		await expect(card).toContainText("Waiting for an owner to approve");
		expect((await caster.getCharacter(source.id)).data.spellcasting.spellSlots[5].current).toBe(1);

		const invitation = (await owner.getMultiTargetInbox(campaignId)).find((entry) => entry.operationId === operation.operationId);
		if (!invitation) throw new Error("The peer owner's invitation is missing.");
		await owner.resolveMultiTargetInvitation({ operationId: operation.operationId, invitationId: invitation.invitationId, decision: "Approve" });
		await caster.refreshMultiTargetRequests();
		await expect(card).toContainText("1 owner has not answered");
		await test.step("Finalize early with the silent owner still pending", () => caster.finalizeMultiTargetSubset({ operationId: operation.operationId, invitationIds: [invitation.invitationId] }));

		expect((await caster.getCharacter(source.id)).data.spellcasting.spellSlots[5].current).toBe(0);
		const brynHp = (await owner.getCharacter(bryn.id)).data.hp.current;
		// 5d8 + modifier, floored at 1, capped by the 12 HP maximum.
		expect(brynHp).toBeGreaterThan(3);
		await owner.expectCharacterSheetHp(brynHp);
		expect((await silentOwner.getCharacter(cato.id)).data.hp.current).toBe(4);
		const detail = await dm.getMultiTargetDetail({ campaignId, operationId: operation.operationId });
		expect(detail.status).toBe("applied");
		expect(detail.targets).toHaveLength(2);
		expect(detail.targets.filter((target) => target.status === "expired")).toHaveLength(1);
		expect(detail.targets.some((target) => target.status === "pending")).toBe(false);
	} finally {
		await Promise.all(contexts.map(pClose));
	}
});
