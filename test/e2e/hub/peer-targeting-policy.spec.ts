import {expect, test} from "./fixtures";
import type {BrowserContext} from "@playwright/test";
import {HubCampaignPage} from "../pages/HubCampaignPage";

// DEC-TARGET-POLICY (ADR 0015 amendment): the DM/co-DM "Peer targeting" switch is one AND term of every peer-targeting
// capability. It only restricts: Off refuses new peer requests server-side and invalidates pending ones at acceptance
// without spending the caster's resources; On restores new requests but never revives failed work.

const pClose = (context: BrowserContext) => Promise.race([
	context.close().catch(error => console.warn("Peer-targeting policy browser context cleanup failed:", error.message)),
	new Promise<void>(resolve => setTimeout(resolve, 5_000)),
]);

const HEALING_WORD = {name: "Healing Word", source: "PHB", level: 1} as const;
const HEALING_WORD_ENTITY = {type: "spell", uid: "healing word|phb", version: "phb-2014-v1"} as const;
const HEALING_WORD_TEMPLATE = "spell.healing-word.heal";
const PEER_TARGETING_RULE_ID = "peer-targeting.enabled";
const HEALING_WORD_SPELL = {spellName: HEALING_WORD.name, source: HEALING_WORD.source, level: HEALING_WORD.level};

test("DEC-TARGET-POLICY: the DM peer-targeting switch withdraws, refuses, invalidates and restores Sheet peer healing across users", async ({browser}) => {
	test.setTimeout(240_000);
	const secret = process.env.HUB_TEST_AUTH_SECRET;
	if (!secret) throw new Error("HUB_TEST_AUTH_SECRET is required.");
	const contexts = await Promise.all(Array.from({length: 3}, () => browser.newContext({
		baseURL: process.env.HUB_E2E_ORIGIN || "https://localhost:8443",
		ignoreHTTPSErrors: true,
	})));
	try {
		const [dm, caster, owner] = await Promise.all(contexts.map(async context => new HubCampaignPage(await context.newPage())));
		await Promise.all([dm, caster, owner].map((participant, index) => participant.signInSynthetic({
			providerSubject: `target-policy-${index}`,
			displayName: ["Policy DM", "Policy Caster", "Policy Target Owner"][index],
			secret,
		})));
		const campaignId = await dm.createCampaign("DEC-TARGET-POLICY peer targeting switch");
		for (const participant of [caster, owner]) await participant.redeemInviteTokenViaApi(await dm.createInviteViaApi(campaignId));
		const rulesVersionId = await dm.publishDefaultCampaignRulesViaApi(campaignId);
		const source = await caster.createCharacter({
			campaignId,
			rulesVersionId,
			name: "Aster",
			className: "Cleric",
			classSource: HEALING_WORD.source,
			classLevel: 5,
			hpCurrent: 12,
			spellSlots: {1: {current: 4, max: 4}},
			spellsKnown: [{id: "healing-word|PHB", name: HEALING_WORD.name, source: HEALING_WORD.source, level: HEALING_WORD.level, prepared: true, sourceClass: "Cleric", sourceFeature: "Prepared Spells"}],
		});
		const peer = await owner.createCharacter({campaignId, rulesVersionId, name: "Bryn", hpCurrent: 3});
		const getSlots = async () => (await caster.getCharacter(source.id)).data.spellcasting.spellSlots[1].current;
		const getPeerHp = async () => (await owner.getCharacter(peer.id)).data.hp.current;
		await caster.openCharacterSheetFromCampaign({campaignId, characterId: source.id, name: "Aster"});
		await owner.openCharacterSheet({campaignId, characterId: peer.id, name: "Bryn"});
		await owner.waitForCharacterRealtimeLive();
		const targetRef = (await caster.getMultiTargetRefs(campaignId)).get(peer.id);
		if (!targetRef) throw new Error("The caster has no authorized target reference for the peer character.");
		const proposeViaApi = async () => caster.proposePeerSpellViaApi({
			campaignId,
			sourceCharacterId: source.id,
			sourceEntity: HEALING_WORD_ENTITY,
			effectTemplateId: HEALING_WORD_TEMPLATE,
			castLevel: 1,
			targetRef,
			// Always the currently active version, so a refusal can only come from the switch, not a stale pin.
			rulesVersionId: (await caster.getCampaignContext(campaignId)).rulesVersion.id,
		});
		const getOutgoing = () => caster.getOutgoingPeerActions({campaignId, characterId: source.id});
		const getOutgoingIds = async () => (await getOutgoing()).map(action => action.actionId);

		const pendingFromOn = await test.step("1. Default (switch untouched) offers Healing Word on the other member's character", async () => {
			const active = await dm.getActiveRulesPolicyVersion(campaignId);
			expect(active.catalogVersion).toBe(1);
			expect(JSON.stringify(active.policy?.rules || [])).not.toContain(PEER_TARGETING_RULE_ID);
			expect((await caster.getCampaignContext(campaignId)).capabilities.peerSourceCosts.enabled).toBe(true);
			await caster.expectPeerSpellTargetingOffered(HEALING_WORD_SPELL);
			const outgoingBefore = await getOutgoingIds();
			// The picker lists Bryn and the request is created; this pending request is what step 3 invalidates.
			await caster.castSpellAtPeerTarget({spellName: "Healing Word", targetName: "Bryn"});
			const pending = (await getOutgoing())
				.filter(action => !outgoingBefore.includes(action.actionId));
			expect(pending).toHaveLength(1);
			expect(pending[0]).toMatchObject({status: "proposed"});
			expect(await getSlots()).toBe(4);
			return pending[0];
		});

		await test.step("2. DM turns Peer targeting Off: the open Sheet withdraws the offer and the BFF refuses new requests", async () => {
			const peerHpBefore = await getPeerHp();
			await dm.setPeerTargeting({campaignId, isEnabled: false});
			const off = await dm.getActiveRulesPolicyVersion(campaignId);
			expect(off).toMatchObject({schemaVersion: 2, catalogVersion: 2});
			expect(off.policy.catalogVersion).toBe(2);
			expect(off.policy.rules).toContainEqual(expect.objectContaining({id: PEER_TARGETING_RULE_ID, parameters: {enabled: false}}));
			// No reload: the still-open caster Sheet installs the new rules version through realtime + context refetch.
			await caster.expectPeerSpellTargetingWithdrawnByDm(HEALING_WORD_SPELL);
			expect((await caster.getCampaignContext(campaignId)).capabilities.peerSourceCosts.enabled).toBe(false);
			const refused = await proposeViaApi();
			expect(refused.status, JSON.stringify(refused.body)).toBe(409);
			expect(refused.body.error).toBe("CAPABILITY_UNAVAILABLE");
			expect(JSON.stringify(refused.body)).not.toMatch(/peer-targeting|peerTargeting/);
			expect(await getSlots()).toBe(4);
			expect(await getPeerHp()).toBe(peerHpBefore);
			// The refused command recorded nothing: only the step-1 request is outgoing.
			expect(await getOutgoingIds()).toEqual([pendingFromOn.actionId]);
		});

		await test.step("3. The request pending from On fails at acceptance after Off and spends nothing", async () => {
			const peerHpBefore = await getPeerHp();
			await owner.resolveIncomingPeerSpell({spellName: "Healing Word", decision: "Approve"});
			await caster.expectOutgoingPeerSpellStatus({spellName: "Healing Word", targetName: "Bryn", status: "failed"});
			const failed = (await getOutgoing()).find(action => action.actionId === pendingFromOn.actionId);
			// POLICY_VERSION_STALE is the private audit code; participants see the bounded `unavailable`.
			expect(failed).toMatchObject({status: "failed", failureCode: "unavailable", sourceCostState: "not_consumed"});
			expect(await getSlots()).toBe(4);
			expect(await getPeerHp()).toBe(peerHpBefore);
			await owner.expectCharacterSheetHp(peerHpBefore);
		});

		await test.step("4. DM turns Peer targeting back On: offering resumes, failed work stays failed", async () => {
			await dm.setPeerTargeting({campaignId, isEnabled: true});
			const on = await dm.getActiveRulesPolicyVersion(campaignId);
			expect(on).toMatchObject({schemaVersion: 2, catalogVersion: 1});
			expect(on.policy.catalogVersion).toBe(1);
			expect(on.policy.rules.map((rule: {id: string}) => rule.id)).not.toContain(PEER_TARGETING_RULE_ID);
			await caster.expectPeerSpellTargetingOffered(HEALING_WORD_SPELL);
			expect((await caster.getCampaignContext(campaignId)).capabilities.peerSourceCosts.enabled).toBe(true);
			expect((await getOutgoing()).find(action => action.actionId === pendingFromOn.actionId)).toMatchObject({status: "failed", sourceCostState: "not_consumed"});

			// The same request body the BFF refused while Off is accepted again.
			const accepted = await proposeViaApi();
			expect(accepted.status, JSON.stringify(accepted.body)).toBe(201);
			expect(accepted.body.operation).toMatchObject({status: "proposed"});
			await owner.resolveIncomingPeerSpell({spellName: "Healing Word", decision: "Approve"});
			await expect.poll(async () => (await getOutgoing())
				.find(action => action.actionId === accepted.body.operation.operationId)?.status, {timeout: 20_000}).toBe("applied");
			expect(await getSlots()).toBe(3);
			const healedOnce = await getPeerHp();
			expect(healedOnce).toBeGreaterThan(3);

			// And the open Sheet's own picker offers Bryn again, end to end through consent.
			const outgoingBefore = await getOutgoingIds();
			await caster.castSpellAtPeerTarget({spellName: "Healing Word", targetName: "Bryn"});
			const [resumed] = (await getOutgoing()).filter(action => !outgoingBefore.includes(action.actionId));
			expect(resumed).toMatchObject({status: "proposed"});
			expect(await getSlots()).toBe(3);
			await owner.resolveIncomingPeerSpell({spellName: "Healing Word", decision: "Approve"});
			await expect.poll(async () => (await getOutgoing())
				.find(action => action.actionId === resumed.actionId)?.status, {timeout: 20_000}).toBe("applied");
			expect(await getSlots()).toBe(2);
			const healedTwice = await getPeerHp();
			expect(healedTwice).toBeGreaterThanOrEqual(healedOnce);
			await owner.expectCharacterSheetHp(healedTwice);
		});
	} finally {
		await Promise.all(contexts.map(pClose));
	}
});

test("DEC-TARGET-POLICY: the legacy schema-1 peerTargeting key on the always-on rules route withdraws and restores Sheet peer healing", async ({browser}) => {
	// Production authors the switch through the always-on legacy rules form (the policy manager is env-gated).
	// The E2E BFF enables the manager, which replaces that form in the UI, so this journey drives the same
	// always-on `rules-versions` route the form submits to.
	test.setTimeout(180_000);
	const secret = process.env.HUB_TEST_AUTH_SECRET;
	if (!secret) throw new Error("HUB_TEST_AUTH_SECRET is required.");
	const contexts = await Promise.all(Array.from({length: 3}, () => browser.newContext({
		baseURL: process.env.HUB_E2E_ORIGIN || "https://localhost:8443",
		ignoreHTTPSErrors: true,
	})));
	try {
		const [dm, caster, owner] = await Promise.all(contexts.map(async context => new HubCampaignPage(await context.newPage())));
		await Promise.all([dm, caster, owner].map((participant, index) => participant.signInSynthetic({
			providerSubject: `target-policy-legacy-${index}`,
			displayName: ["Legacy Policy DM", "Legacy Policy Caster", "Legacy Policy Target Owner"][index],
			secret,
		})));
		const campaignId = await dm.createCampaign("DEC-TARGET-POLICY legacy peer targeting key");
		for (const participant of [caster, owner]) await participant.redeemInviteTokenViaApi(await dm.createInviteViaApi(campaignId));
		const rulesVersionId = await dm.publishDefaultCampaignRulesViaApi(campaignId);
		const source = await caster.createCharacter({
			campaignId,
			rulesVersionId,
			name: "Aster",
			className: "Cleric",
			classSource: HEALING_WORD.source,
			classLevel: 5,
			hpCurrent: 12,
			spellSlots: {1: {current: 4, max: 4}},
			spellsKnown: [{id: "healing-word|PHB", name: HEALING_WORD.name, source: HEALING_WORD.source, level: HEALING_WORD.level, prepared: true, sourceClass: "Cleric", sourceFeature: "Prepared Spells"}],
		});
		const peer = await owner.createCharacter({campaignId, rulesVersionId, name: "Bryn", hpCurrent: 3});
		const getSlots = async () => (await caster.getCharacter(source.id)).data.spellcasting.spellSlots[1].current;
		await caster.openCharacterSheetFromCampaign({campaignId, characterId: source.id, name: "Aster"});
		await caster.expectPeerSpellTargetingOffered(HEALING_WORD_SPELL);
		const targetRef = (await caster.getMultiTargetRefs(campaignId)).get(peer.id);
		if (!targetRef) throw new Error("The caster has no authorized target reference for the peer character.");
		const proposeViaApi = async () => caster.proposePeerSpellViaApi({
			campaignId,
			sourceCharacterId: source.id,
			sourceEntity: HEALING_WORD_ENTITY,
			effectTemplateId: HEALING_WORD_TEMPLATE,
			castLevel: 1,
			targetRef,
			rulesVersionId: (await caster.getCampaignContext(campaignId)).rulesVersion.id,
		});

		await test.step("Legacy Off withdraws the open Sheet offer and the BFF refuses without spending", async () => {
			await dm.publishDefaultCampaignRulesViaApi(campaignId, {peerTargeting: false});
			const context = await caster.getCampaignContext(campaignId);
			expect(context.rulesVersion.policySummary.rules).toContainEqual(expect.objectContaining({id: PEER_TARGETING_RULE_ID, value: "Off"}));
			expect(context.capabilities.peerSourceCosts.enabled).toBe(false);
			await caster.expectPeerSpellTargetingWithdrawnByDm(HEALING_WORD_SPELL);
			const refused = await proposeViaApi();
			expect(refused.status, JSON.stringify(refused.body)).toBe(409);
			expect(refused.body.error).toBe("CAPABILITY_UNAVAILABLE");
			expect(await getSlots()).toBe(4);
			expect(await caster.getOutgoingPeerActions({campaignId, characterId: source.id})).toEqual([]);
		});

		await test.step("Republishing without the key (absent = On) restores the offer and new requests", async () => {
			await dm.publishDefaultCampaignRulesViaApi(campaignId);
			const context = await caster.getCampaignContext(campaignId);
			expect(JSON.stringify(context.rulesVersion.policySummary?.rules || [])).not.toContain(PEER_TARGETING_RULE_ID);
			expect(context.capabilities.peerSourceCosts.enabled).toBe(true);
			await caster.expectPeerSpellTargetingOffered(HEALING_WORD_SPELL);
			const accepted = await proposeViaApi();
			expect(accepted.status, JSON.stringify(accepted.body)).toBe(201);
			expect(accepted.body.operation).toMatchObject({status: "proposed", sourceCostState: "pending"});
			expect(await getSlots()).toBe(4);
		});
	} finally {
		await Promise.all(contexts.map(pClose));
	}
});
