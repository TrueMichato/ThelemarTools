import {expect, test} from "./fixtures";
import type {Browser, BrowserContext} from "@playwright/test";
import {HubCampaignPage} from "../pages/HubCampaignPage";
import {HubCharacterSheetPartyInventoryPage} from "../pages/HubCharacterSheetPartyInventoryPage";
import {HubSheetChurnProbe, type HubSheetChurnCounts} from "../pages/HubSheetChurnProbe";

/**
 * Campaign Hub realtime must not keep re-fetching and re-rendering an open Character Sheet. A quiet 10s
 * realtime resync and a player's own autosave echoes cost no campaign reads and no re-render; another
 * member's unrelated write never interrupts what the player is doing; a relevant change still converges
 * through one coalesced refetch. The resync interval is a fixed client default, so idle windows are real time.
 */

const RATIONS = {
	name: "Rations",
	source: "PHB",
	type: "G",
	rarity: "common",
	weight: 2,
	value: 50,
	entries: ["Synthetic metadata used to prove refresh churn stays bounded."],
};

async function pCloseContext (context: BrowserContext): Promise<void> {
	await Promise.race([
		context.close().catch(() => undefined),
		new Promise<void>(resolve => setTimeout(resolve, 5_000)),
	]);
}

function attachCounts (label: string, counts: unknown): void {
	// eslint-disable-next-line no-console
	console.log(`[sheet-refresh-churn] ${label}: ${JSON.stringify(counts)}`);
	void test.info().attach(label, {body: JSON.stringify(counts, null, 2), contentType: "application/json"});
}

function expectNoChurnReads (counts: HubSheetChurnCounts, message: string): void {
	const reads = HubSheetChurnProbe.pickChurnReads(counts);
	expect.soft(reads, message).toEqual(Object.fromEntries(Object.keys(reads).map(kind => [kind, 0])));
}

/**
 * A foreign campaign write may change the party stash and may (invisibly, since campaign-scope invalidations are
 * metadata-only) have touched this player's own character or changed what a peer shares. So each received stash
 * cue may cost at most one lockstep background stash refetch (party inventory + snapshot + transfers), one
 * authorized `/character-projections` check per view that must prove it may stay visible (the party view, plus an
 * open peer-target picker), and at most one coalesced reconcile of the player's own document. Nothing else.
 */
function expectBoundedForeignReads (counts: HubSheetChurnCounts, message: string, {verifyingViews = 1}: {verifyingViews?: number} = {}): void {
	const reads = HubSheetChurnProbe.pickChurnReads(counts);
	const stashRefetches = reads.snapshot;
	const authorizationChecks = reads["character-projections"];
	expect.soft(reads, message).toEqual({
		...Object.fromEntries(Object.keys(reads).map(kind => [kind, 0])),
		"snapshot": stashRefetches,
		"party-inventory": stashRefetches,
		"transfers": stashRefetches,
		"character-projections": authorizationChecks,
		"character": Math.min(reads.character, 1),
	});
	expect.soft(stashRefetches, `${message}: at most one stash refetch per received stash cue`).toBeLessThanOrEqual(counts.stashCues);
	expect.soft(authorizationChecks, `${message}: at most one authorization check per verifying view and cue`)
		.toBeLessThanOrEqual(counts.stashCues * verifyingViews);
}

interface Table {
	campaignId: string;
	dm: HubCampaignPage;
	dmProbe: HubSheetChurnProbe;
	owner: HubCharacterSheetPartyInventoryPage;
	ownerProbe: HubSheetChurnProbe;
	ownerCharacterId: string;
	peer: HubCampaignPage;
	peerProbe: HubSheetChurnProbe;
	peerCharacterId: string;
}

/**
 * A DM observing the campaign page, player B on B's sheet, and player A on A's sheet with every Hub panel a
 * player normally has active: party stash (inventory tab), pending effects, peer targeting and Roll History.
 */
async function pOpenTable (
	browser: Browser,
	label: string,
	contexts: BrowserContext[],
	{isOwnerHealer = false}: {isOwnerHealer?: boolean} = {},
): Promise<Table> {
	const secret = process.env.HUB_TEST_AUTH_SECRET;
	if (!secret) throw new Error("HUB_TEST_AUTH_SECRET is required.");
	const contextOptions = {
		baseURL: process.env.HUB_E2E_ORIGIN || "https://localhost:8443",
		ignoreHTTPSErrors: true,
	};
	contexts.push(
		await browser.newContext(contextOptions),
		await browser.newContext(contextOptions),
		await browser.newContext({...contextOptions, viewport: {width: 1280, height: 640}}),
	);
	const [dmContext, peerContext, ownerContext] = contexts;
	const dm = new HubCampaignPage(await dmContext.newPage());
	const peer = new HubCampaignPage(await peerContext.newPage());
	const owner = new HubCharacterSheetPartyInventoryPage(await ownerContext.newPage());
	const dmProbe = new HubSheetChurnProbe(dm.page);
	const peerProbe = new HubSheetChurnProbe(peer.page);
	const ownerProbe = new HubSheetChurnProbe(owner.page);
	const suffix = crypto.randomUUID().slice(0, 8);
	await dm.signInSynthetic({providerSubject: `churn-dm-${suffix}`, displayName: "Churn DM", secret});
	await peer.signInSynthetic({providerSubject: `churn-peer-${suffix}`, displayName: "Churn Peer", secret});
	await owner.hub.signInSynthetic({providerSubject: `churn-owner-${suffix}`, displayName: "Churn Owner", secret});
	const campaignId = await dm.createCampaign(`Sheet Refresh Churn ${label}`);
	await peer.redeemInviteTokenViaApi(await dm.createInviteViaApi(campaignId));
	await owner.hub.redeemInviteTokenViaApi(await dm.createInviteViaApi(campaignId));
	const rulesVersionId = await dm.publishDefaultCampaignRulesViaApi(campaignId);
	const inventory = [{id: "rations", item: RATIONS, quantity: 5}];
	const ownerCharacter = await owner.hub.createCharacter({
		campaignId,
		name: "Aster",
		inventory,
		rulesVersionId,
		...(isOwnerHealer
			? {
				className: "Cleric",
				spellsKnown: [{
					id: "cure-wounds|PHB",
					name: "Cure Wounds",
					source: "PHB",
					level: 1,
					prepared: true,
					sourceClass: "Cleric",
					sourceFeature: "Prepared Spells",
				}],
			}
			: {}),
	});
	const peerCharacter = await peer.createCharacter({campaignId, name: "Bryn", inventory, rulesVersionId});

	await dm.gotoCampaign(campaignId);
	await peer.openCharacterSheet({campaignId, characterId: peerCharacter.id, name: "Bryn"});
	await peer.waitForCharacterRealtimeLive();
	await owner.openOwnedCharacter({campaignId, characterId: ownerCharacter.id, name: "Aster"});
	await owner.hub.waitForCharacterRealtimeLive();
	await owner.hub.waitForPeerTargetingReady();
	await owner.hub.openRollHistory();
	await owner.expectStashEmpty();
	await expect(owner.root().getByLabel("Party stash connected live")).toBeVisible({timeout: 15_000});
	await ownerProbe.installSheetInstrumentation();
	await Promise.all([ownerProbe.waitForQuiet(), peerProbe.waitForQuiet(), dmProbe.waitForQuiet()]);
	return {
		campaignId,
		dm,
		dmProbe,
		owner,
		ownerProbe,
		ownerCharacterId: ownerCharacter.id,
		peer,
		peerProbe,
		peerCharacterId: peerCharacter.id,
	};
}

test.describe("Character Sheet realtime refresh churn", () => {
	test("an idle sheet and its own autosaves cause no campaign refetches or re-renders", async ({browser}) => {
		test.setTimeout(240_000);
		const contexts: BrowserContext[] = [];
		try {
			const table = await pOpenTable(browser, "idle", contexts);
			const {owner, ownerProbe, dmProbe, peerProbe, ownerCharacterId} = table;

			const idle = ownerProbe.mark();
			const dmIdle = dmProbe.mark();
			const peerIdle = peerProbe.mark();
			await ownerProbe.waitForResyncTicks(idle, 3);
			const idleCounts = ownerProbe.countsSince(idle);
			const idleRender = await ownerProbe.readSheetInstrumentation();
			attachCounts("owner idle", {...idleCounts, sheet: idleRender});
			attachCounts("peer idle", peerProbe.countsSince(peerIdle));
			attachCounts("dm campaign page idle", dmProbe.countsSince(dmIdle));
			expect(idleCounts.resyncFrames, "The idle window must span at least three realtime resyncs").toBeGreaterThanOrEqual(3);
			expectNoChurnReads(idleCounts, "A quiet resync must not refetch any campaign read on the open sheet");
			expect.soft(idleRender, "A quiet resync must not re-render the sheet or flash a loading notice").toEqual({renders: 0, partyRootMutations: 0, flashes: []});
			expectNoChurnReads(peerProbe.countsSince(peerIdle), "A quiet resync must not refetch campaign reads on another player's sheet");
			const dmReads = HubSheetChurnProbe.pickChurnReads(dmProbe.countsSince(dmIdle));
			expect.soft(
				{snapshot: dmReads.snapshot, partyInventory: dmReads["party-inventory"], transfers: dmReads.transfers, characterProjections: dmReads["character-projections"]},
				"A quiet resync must not refetch the DM's campaign page reads",
			).toEqual({snapshot: 0, partyInventory: 0, transfers: 0, characterProjections: 0});

			await ownerProbe.resetSheetInstrumentation();
			const ownWrites = ownerProbe.mark();
			for (const hp of [9, 7, 11]) {
				await ownerProbe.editSheetHp({
					hp,
					fnGetServerHp: async () => (await owner.hub.getCharacter(ownerCharacterId)).data.hp.current,
				});
			}
			await ownerProbe.waitForResyncTicks(ownWrites, 1);
			const ownCounts = ownerProbe.countsSince(ownWrites);
			const ownRender = await ownerProbe.readSheetInstrumentation();
			attachCounts("owner own writes", {...ownCounts, sheet: ownRender, renderSources: await ownerProbe.readRenderSources()});
			expect(ownCounts.characterPatches, "Each HP edit autosaves through a character PATCH").toBeGreaterThanOrEqual(3);
			expectNoChurnReads(ownCounts, "Own autosave echoes must not fan out campaign refetches");
			expect.soft(ownRender, "Own autosave echoes must not re-render the sheet or flash a loading notice").toEqual({renders: 0, partyRootMutations: 0, flashes: []});
			await expect(owner.page.locator("#charsheet-ipt-hp-current")).toHaveValue("11");
		} finally {
			await Promise.all(contexts.map(pCloseContext));
		}
	});

	test("another member's unrelated write does not interrupt the player mid-interaction", async ({browser}) => {
		test.setTimeout(240_000);
		const contexts: BrowserContext[] = [];
		try {
			const table = await pOpenTable(browser, "interaction", contexts);
			const {owner, ownerProbe, peer, peerProbe, peerCharacterId} = table;

			await ownerProbe.resetSheetInstrumentation();
			const before = await ownerProbe.beginInteraction({xpDraft: "250", scrollTop: 240});
			expect(before).toMatchObject({isXpEditOpen: true, isRollHistoryOpen: true, xpDraft: "250"});
			const sequenceBefore = await ownerProbe.getRealtimeSequence();
			const foreign = ownerProbe.mark();
			await peerProbe.editSheetHp({
				hp: 4,
				fnGetServerHp: async () => (await peer.getCharacter(peerCharacterId)).data.hp.current,
			});
			await expect.poll(() => ownerProbe.getRealtimeSequence(), {
				message: "The owner's sheet must receive the peer's write for this check to mean anything",
				timeout: 15_000,
			}).toBeGreaterThan(sequenceBefore);
			await ownerProbe.waitForResyncTicks(foreign, 2);

			const after = await ownerProbe.captureInteractionState();
			const counts = ownerProbe.countsSince(foreign);
			const render = await ownerProbe.readSheetInstrumentation();
			attachCounts("owner during peer write", {...counts, paths: ownerProbe.pathsSince(foreign), sheet: render, before, after});
			expect.soft(after, "Focus, the typed draft, open disclosures and scroll position must survive").toEqual(before);
			expect.soft(render, "A peer's unrelated write must not re-render the sheet or flash a loading notice").toEqual({renders: 0, partyRootMutations: 0, flashes: []});
			expect(counts.stashCues, "The peer's autosave reaches the owner as exactly one campaign-scope cue").toBe(1);
			expectBoundedForeignReads(counts, "A peer's write costs at most one background stash refetch and one own reconcile");
			await expect(owner.page.locator("#charsheet-ipt-xp-add")).toBeFocused();
			await expect(owner.page.locator("#charsheet-ipt-xp-add")).toHaveValue("250");
		} finally {
			await Promise.all(contexts.map(pCloseContext));
		}
	});

	test("another member's autosave keeps an open peer-target picker and its selection", async ({browser}) => {
		test.setTimeout(240_000);
		const contexts: BrowserContext[] = [];
		try {
			const table = await pOpenTable(browser, "target-picker", contexts, {isOwnerHealer: true});
			const {owner, ownerProbe, peer, peerProbe, peerCharacterId} = table;

			const before = await ownerProbe.beginPeerTargetSelection({spellName: "Cure Wounds", targetName: "Bryn"});
			expect(before).toMatchObject({isOpen: true, focusedTarget: "Request Cure Wounds for Bryn"});
			expect(before.targets).toContain("Request Cure Wounds for Bryn");
			const sequenceBefore = await ownerProbe.getRealtimeSequence();
			const foreign = ownerProbe.mark();
			await peerProbe.editSheetHp({
				hp: 5,
				fnGetServerHp: async () => (await peer.getCharacter(peerCharacterId)).data.hp.current,
			});
			await expect.poll(() => ownerProbe.getRealtimeSequence(), {
				message: "The owner's sheet must receive the peer's write for this check to mean anything",
				timeout: 15_000,
			}).toBeGreaterThan(sequenceBefore);
			await ownerProbe.waitForResyncTicks(foreign, 2);

			const after = await ownerProbe.capturePeerTargetPickerState();
			const counts = ownerProbe.countsSince(foreign);
			attachCounts("owner picker during peer write", {...counts, paths: ownerProbe.pathsSince(foreign), before, after});
			expect(after, "The open picker, its targets and the keyboard selection must survive a peer's autosave").toEqual(before);
			expect(counts.stashCues, "The peer's autosave reaches the owner as exactly one campaign-scope cue").toBe(1);
			expectBoundedForeignReads(counts, "A peer's autosave costs the bounded background refetch plus the picker's own authorization check", {verifyingViews: 2});
			await ownerProbe.confirmSelectedPeerTarget();
			await expect(owner.page.locator("#charsheet-peer-targeting")).toContainText("Bryn");
		} finally {
			await Promise.all(contexts.map(pCloseContext));
		}
	});

	test("a relevant party-stash change converges with one coalesced refetch per realtime cue", async ({browser}) => {
		test.setTimeout(240_000);
		const contexts: BrowserContext[] = [];
		try {
			const table = await pOpenTable(browser, "converge", contexts);
			const {campaignId, dm, dmProbe, owner, ownerProbe, peerProbe} = table;
			// Only a character's owner can move its items without approval, so the DM moves from a DM-owned stash source.
			const stashSource = await dm.createCharacter({campaignId, name: "Stash Source", inventory: [{id: "rations", item: RATIONS, quantity: 3}]});
			await Promise.all([ownerProbe.waitForQuiet(), peerProbe.waitForQuiet(), dmProbe.waitForQuiet()]);

			await ownerProbe.resetSheetInstrumentation();
			const change = ownerProbe.mark();
			const startedAt = Date.now();
			await dm.moveCharacterItemToPartyViaApi({campaignId, characterId: stashSource.id, entryId: "rations", quantity: 2});
			await owner.expectStashQuantity({itemName: "Rations", quantity: 2});
			const convergedMs = Date.now() - startedAt;
			await ownerProbe.waitForResyncTicks(change, 1);
			const counts = ownerProbe.countsSince(change);
			const render = await ownerProbe.readSheetInstrumentation();
			attachCounts("owner party convergence", {...counts, paths: ownerProbe.pathsSince(change), sheet: render, convergedMs});
			expect(convergedMs, "The stash must converge promptly").toBeLessThan(10_000);
			// One committed transfer reaches the owner as separately delivered cues (the source character's campaign-scope
			// invalidation, then party_inventory.invalidated); a cue arriving after the previous refetch finished needs its
			// own read, because the three stash reads are not one consistent snapshot.
			expect(counts.stashCues, "The stash move must reach the owner through realtime cues").toBeGreaterThanOrEqual(1);
			expect.soft(HubSheetChurnProbe.pickChurnReads(counts).snapshot, "The stash converged through a refetch").toBeGreaterThanOrEqual(1);
			expectBoundedForeignReads(counts, "A stash change costs one lockstep stash refetch per cue and nothing else");
			expect.soft(render.renders, "A stash change must not re-render the whole sheet").toBe(0);
			expect.soft(render.flashes, "A background stash refetch must not flash a loading notice").toEqual([]);
		} finally {
			await Promise.all(contexts.map(pCloseContext));
		}
	});

	test("a same-account second tab converges on the lease holder's write", async ({browser}) => {
		test.setTimeout(240_000);
		const contexts: BrowserContext[] = [];
		try {
			const table = await pOpenTable(browser, "second-tab", contexts);
			const {campaignId, owner, ownerProbe, ownerCharacterId} = table;
			const reader = new HubCampaignPage(await owner.page.context().newPage());
			await reader.openCharacterSheet({campaignId, characterId: ownerCharacterId, name: "Aster"});
			await reader.waitForCharacterRealtimeLive();
			await reader.expectCharacterSheetHp(12);
			await ownerProbe.waitForQuiet();

			await ownerProbe.resetSheetInstrumentation();
			const write = ownerProbe.mark();
			await ownerProbe.editSheetHp({
				hp: 6,
				fnGetServerHp: async () => (await owner.hub.getCharacter(ownerCharacterId)).data.hp.current,
			});
			await reader.expectCharacterSheetHp(6);
			await ownerProbe.waitForResyncTicks(write, 1);
			const counts = ownerProbe.countsSince(write);
			const render = await ownerProbe.readSheetInstrumentation();
			attachCounts("lease holder while second tab converges", {...counts, sheet: render, renderSources: await ownerProbe.readRenderSources()});
			expectNoChurnReads(counts, "The writer's own echo must stay free while its second tab converges");
			expect.soft(render.renders, "The writing tab must not re-render").toBe(0);
		} finally {
			await Promise.all(contexts.map(pCloseContext));
		}
	});
});
