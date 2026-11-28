import crypto from "node:crypto";
import pg from "pg";

import {
	createDefaultCampaignRulesPolicy,
	withCampaignStashWithdrawalPolicy,
} from "../../../js/hub/hub-campaign-rules.js";
import {assertStashWithdrawAuthority} from "../../../server/src/hub-actions.js";
import {MemoryHubStore} from "../../../server/src/memory-hub-store.js";
import {PostgresHubStore} from "../../../server/src/postgres-hub-store.js";

const {Pool} = pg;

/*
 * ADR 0021 Required proof, executed against both stores: the deterministic Memory double and the real
 * `hub_runtime` PostgreSQL store (skipped without HUB_TEST_POSTGRES_URL).
 */
const VARIANTS = [
	["Memory", {isPostgres: false}],
	...(process.env.HUB_TEST_POSTGRES_URL ? [["PostgreSQL", {isPostgres: true}]] : []),
];

const ROPE = Object.freeze({name: "Silk Rope", source: "PHB", weight: 5});
const POTION = Object.freeze({name: "Potion of Healing", source: "PHB", weight: 0.5});
const RELIC = Object.freeze({name: "Gilded Relic", source: "PHB", weight: 1, rarity: "rare", entries: ["A secret provenance."]});

function getPolicy (enabled) {
	return withCampaignStashWithdrawalPolicy(createDefaultCampaignRulesPolicy(), {enabled});
}

// A request body that omits the intent field entirely (the pre-ADR-0021 wire shape).
const NO_INTENT = Symbol("no intent");

async function pExpectError (promise, code) {
	let error;
	try {
		await promise;
	} catch (caught) {
		error = caught;
	}
	expect(error?.code).toEqual(code);
	return error;
}

describe("ADR 0021 withdrawal authority", () => {
	it("refuses a DM even when the destination is a character the DM owns", () => {
		const activeRulesVersion = {id: "rules-2", schemaVersion: 2, rules: getPolicy(true)};
		let error;
		try {
			assertStashWithdrawAuthority({
				intent: "withdraw",
				role: "dm",
				accountId: "dm-account",
				sourceKind: "party_inventory",
				targetKind: "character",
				targetOwnerAccountId: "dm-account",
				rulesVersionId: "rules-2",
				activeRulesVersionId: "rules-2",
				activeRulesVersion,
			});
		} catch (caught) {
			error = caught;
		}
		expect(error?.code).toBe("FORBIDDEN");
		expect(assertStashWithdrawAuthority({
			intent: "withdraw",
			role: "player",
			accountId: "player-account",
			sourceKind: "party_inventory",
			targetKind: "character",
			targetOwnerAccountId: "player-account",
			rulesVersionId: "rules-2",
			activeRulesVersionId: "rules-2",
			activeRulesVersion,
		})).toBe(true);
	});
});

describe.each(VARIANTS)("ADR 0021 self-service stash withdrawals (%s)", (_label, {isPostgres}) => {
	let pool;
	let store;
	const prefix = `stash-withdraw-${process.pid}-${Date.now()}`;
	let counter = 0;
	let ctx;

	const key = label => `${prefix}:${label}:${++counter}`;

	async function pCreateAccount (label) {
		return store.pUpsertOAuthAccount({
			provider: "test",
			providerSubject: `${prefix}-${label}-${++counter}`,
			displayName: label,
		});
	}

	async function pJoin ({dm, campaign, account, role = "player"}) {
		const tokenHash = crypto.randomBytes(32).toString("hex");
		await store.pCreateInvite({
			accountId: dm.id,
			campaignId: campaign.id,
			role,
			tokenHash,
			expiresAt: new Date(Date.now() + 60_000),
			maxUses: 1,
			idempotencyKey: key("invite"),
		});
		return (await store.pRedeemInvite({accountId: account.id, tokenHash, idempotencyKey: key("redeem")})).membership;
	}

	async function pCreateCharacter ({account, campaign, name, inventory = [], currency = {}}) {
		return (await store.pCreateCharacter({
			accountId: account.id,
			campaignId: campaign.id,
			data: {name, inventory, currency, carry: {schemaVersion: 1, status: "known"}},
			schemaVersion: 1,
			clientImportId: crypto.randomUUID(),
			idempotencyKey: key("character"),
		})).character;
	}

	async function pReadCharacter (accountId, characterId) {
		return (await store.pGetCharacter({accountId, characterId})).character;
	}

	async function pReadStash (accountId = ctx.dm.id) {
		return store.pGetPartyInventory({accountId, campaignId: ctx.campaign.id});
	}

	async function pPublish (enabled, {account = ctx.dm} = {}) {
		const expectedActiveRulesVersionId = ctx.activeRulesVersionId ?? null;
		const published = await store.pCreateAndActivateRulesPolicy({
			accountId: account.id,
			campaignId: ctx.campaign.id,
			policy: getPolicy(enabled),
			expectedActiveRulesVersionId,
			idempotencyKey: key("publish"),
		});
		ctx.activeRulesVersionId = published.rulesVersion.id;
		return published.rulesVersion;
	}

	async function pActivate (rulesVersionId) {
		const activated = await store.pActivateRulesPolicyVersion({
			accountId: ctx.dm.id,
			campaignId: ctx.campaign.id,
			rulesVersionId,
			expectedActiveRulesVersionId: ctx.activeRulesVersionId,
			idempotencyKey: key("activate"),
		});
		ctx.activeRulesVersionId = rulesVersionId;
		return activated;
	}

	async function pSeedStash () {
		const donor = await pCreateCharacter({
			account: ctx.donor,
			campaign: ctx.campaign,
			name: "Donor",
			inventory: [
				{id: "rope", item: structuredClone(ROPE), quantity: 3},
				{id: "potion", item: structuredClone(POTION), quantity: 1},
				{id: "relic", item: structuredClone(RELIC), quantity: 1, note: "Wrapped in velvet", customDescription: "Hums at dusk"},
			],
			currency: {gp: 10, sp: 5},
		});
		const proposal = await store.pProposeTransfer({
			accountId: ctx.donor.id,
			campaignId: ctx.campaign.id,
			sourceKind: "character",
			sourceId: donor.id,
			targetKind: "party_inventory",
			targetId: ctx.party.id,
			payload: {
				items: [{entryId: "rope", quantity: 3}, {entryId: "potion", quantity: 1}, {entryId: "relic", quantity: 1}],
				currency: {gp: 10, sp: 5},
			},
			idempotencyKey: key("seed"),
		});
		await store.pResolveTransfer({
			accountId: ctx.dm.id,
			campaignId: ctx.campaign.id,
			transferId: proposal.transfer.id,
			decision: "accept",
			idempotencyKey: key("seed-accept"),
		});
		const stash = await pReadStash();
		ctx.entry = Object.fromEntries(stash.inventory.map(entry => [entry.item.name === RELIC.name ? "relic" : entry.item.name === ROPE.name ? "rope" : "potion", entry]));
		return stash;
	}

	function pWithdraw ({
		account = ctx.player,
		character = ctx.playerCharacter,
		items = [],
		currency = undefined,
		rulesVersionId = ctx.activeRulesVersionId,
		idempotencyKey = key("withdraw"),
		intent = "withdraw",
		sourceKind = "party_inventory",
		targetKind = "character",
	} = {}) {
		return store.pProposeTransfer({
			accountId: account.id,
			campaignId: ctx.campaign.id,
			sourceKind,
			sourceId: sourceKind === "party_inventory" ? ctx.party.id : character.id,
			targetKind,
			targetId: targetKind === "character" ? character.id : ctx.party.id,
			payload: {items, ...(currency ? {currency} : {})},
			rulesVersionId,
			...(intent === NO_INTENT ? {} : {intent}),
			idempotencyKey,
		});
	}

	function getQuantity (container, name) {
		return container.inventory.filter(entry => entry.item?.name === name).reduce((sum, entry) => sum + entry.quantity, 0);
	}

	async function pListEvents (account) {
		return (await store.pListVisibleEventPage({accountId: account.id, campaignId: ctx.campaign.id, afterSequence: 0, limit: 500})).events;
	}

	beforeAll(async () => {
		if (isPostgres) {
			pool = new Pool({connectionString: process.env.HUB_TEST_POSTGRES_URL, ssl: false, max: 8});
			store = new PostgresHubStore({pool});
			await store.pCheckHealth();
		}
	});

	afterAll(async () => {
		await pool?.end();
	});

	beforeEach(async () => {
		if (!isPostgres) store = new MemoryHubStore();
		ctx = {};
		ctx.dm = await pCreateAccount("Stash DM");
		ctx.player = await pCreateAccount("Wren");
		ctx.otherPlayer = await pCreateAccount("Ash");
		ctx.donor = await pCreateAccount("Donor");
		ctx.outsider = await pCreateAccount("Outsider");
		ctx.campaign = (await store.pCreateCampaign({accountId: ctx.dm.id, name: `${prefix} campaign`, idempotencyKey: key("campaign")})).campaign;
		ctx.playerMembership = await pJoin({dm: ctx.dm, campaign: ctx.campaign, account: ctx.player});
		ctx.otherMembership = await pJoin({dm: ctx.dm, campaign: ctx.campaign, account: ctx.otherPlayer});
		await pJoin({dm: ctx.dm, campaign: ctx.campaign, account: ctx.donor});
		ctx.playerCharacter = await pCreateCharacter({
			account: ctx.player,
			campaign: ctx.campaign,
			name: "Wren the Bold",
			inventory: [{id: "own-rope", item: structuredClone(ROPE), quantity: 1}],
			currency: {gp: 1},
		});
		ctx.otherCharacter = await pCreateCharacter({account: ctx.otherPlayer, campaign: ctx.campaign, name: "Ash of the Vale"});
		ctx.party = await store.pGetPartyInventory({accountId: ctx.dm.id, campaignId: ctx.campaign.id});
		await pSeedStash();
		ctx.enabledVersion = await pPublish(true);
	});

	describe("default-off, historical policy and frozen Request intent", () => {
		it("rejects Withdraw while no campaign policy (or a catalog-1 policy) enables self-service", async () => {
			const fresh = (await store.pCreateCampaign({accountId: ctx.dm.id, name: `${prefix} fresh`, idempotencyKey: key("fresh")})).campaign;
			await pJoin({dm: ctx.dm, campaign: fresh, account: ctx.player});
			const character = await pCreateCharacter({account: ctx.player, campaign: fresh, name: "Fresh"});
			const freshParty = await store.pGetPartyInventory({accountId: ctx.dm.id, campaignId: fresh.id});
			await pExpectError(store.pProposeTransfer({
				accountId: ctx.player.id,
				campaignId: fresh.id,
				sourceKind: "party_inventory",
				sourceId: freshParty.id,
				targetKind: "character",
				targetId: character.id,
				payload: {currency: {gp: 1}},
				rulesVersionId: null,
				intent: "withdraw",
				idempotencyKey: key("fresh-withdraw"),
			}), "STASH_WITHDRAW_DISABLED");

			const catalogOne = await store.pCreateAndActivateRulesPolicy({
				accountId: ctx.dm.id,
				campaignId: ctx.campaign.id,
				policy: createDefaultCampaignRulesPolicy(),
				expectedActiveRulesVersionId: ctx.activeRulesVersionId,
				idempotencyKey: key("catalog-1"),
			});
			ctx.activeRulesVersionId = catalogOne.rulesVersion.id;
			expect(catalogOne.rulesVersion.catalogVersion).toBe(1);
			await pExpectError(pWithdraw({items: [{entryId: ctx.entry.rope.id, quantity: 1}]}), "STASH_WITHDRAW_DISABLED");
			const disabled = await pPublish(false);
			expect(disabled.catalogVersion).toBe(1);
			await pExpectError(pWithdraw({items: [{entryId: ctx.entry.rope.id, quantity: 1}]}), "STASH_WITHDRAW_DISABLED");
			expect(getQuantity(await pReadStash(), ROPE.name)).toBe(3);
		});

		it("keeps a legacy request (no intent) and an already-queued Request as approval requests after opt-in", async () => {
			const queued = await pWithdraw({intent: NO_INTENT, items: [{entryId: ctx.entry.potion.id, quantity: 1}]});
			expect(queued.transfer.status).toBe("proposed");
			const legacy = await pWithdraw({intent: null, items: [{entryId: ctx.entry.rope.id, quantity: 1}]});
			expect(legacy.transfer.status).toBe("proposed");
			expect(legacy.transfer.intent).toBeUndefined();
			const stash = await pReadStash();
			expect(getQuantity(stash, ROPE.name)).toBe(3);
			expect(getQuantity(stash, POTION.name)).toBe(1);
			const transfers = (await store.pListTransfers({accountId: ctx.dm.id, campaignId: ctx.campaign.id}));
			expect(transfers.find(transfer => transfer.id === queued.transfer.id).status).toBe("proposed");
		});

		it("rejects an unknown intent instead of reinterpreting it", async () => {
			await pExpectError(pWithdraw({intent: "take", items: [{entryId: ctx.entry.rope.id, quantity: 1}]}), "TRANSFER_INTENT_INVALID");
		});
	});

	describe("one atomic committed withdrawal", () => {
		it("moves a mixed item/currency payload and preserves complete stack metadata", async () => {
			const before = await pReadCharacter(ctx.player.id, ctx.playerCharacter.id);
			const result = await pWithdraw({
				items: [{entryId: ctx.entry.rope.id, quantity: 2}, {entryId: ctx.entry.relic.id, quantity: 1}],
				currency: {gp: 4, sp: 5},
			});
			expect(result.transfer).toEqual(expect.objectContaining({status: "committed", intent: "withdraw"}));
			const stash = await pReadStash();
			expect(getQuantity(stash, ROPE.name)).toBe(1);
			expect(stash.inventory.some(entry => entry.item.name === RELIC.name)).toBe(false);
			expect(stash.currency).toEqual(expect.objectContaining({gp: 6, sp: 0}));
			const after = await pReadCharacter(ctx.player.id, ctx.playerCharacter.id);
			expect(after.revision).toBeGreaterThan(before.revision);
			expect(getQuantity(after.data, ROPE.name)).toBe(3);
			expect(after.data.currency).toEqual(expect.objectContaining({gp: 5, sp: 5}));
			const relic = after.data.inventory.find(entry => entry.item.name === RELIC.name);
			expect(relic).toEqual(expect.objectContaining({
				quantity: 1,
				note: "Wrapped in velvet",
				customDescription: "Hums at dusk",
				item: expect.objectContaining({name: RELIC.name, rarity: "rare", entries: ["A secret provenance."]}),
			}));
		});

		it("rolls back the whole mixed payload when any part is unavailable", async () => {
			const before = await pReadCharacter(ctx.player.id, ctx.playerCharacter.id);
			await pExpectError(pWithdraw({
				items: [{entryId: ctx.entry.rope.id, quantity: 2}],
				currency: {gp: 11},
			}), "TRANSFER_INSUFFICIENT");
			await pExpectError(pWithdraw({
				items: [{entryId: ctx.entry.rope.id, quantity: 1}, {entryId: ctx.entry.potion.id, quantity: 2}],
			}), "TRANSFER_INSUFFICIENT");
			const stash = await pReadStash();
			expect(getQuantity(stash, ROPE.name)).toBe(3);
			expect(stash.currency.gp).toBe(10);
			const after = await pReadCharacter(ctx.player.id, ctx.playerCharacter.id);
			expect(after.revision).toBe(before.revision);
			expect(after.data.inventory).toEqual(before.data.inventory);
			const transfers = (await store.pListTransfers({accountId: ctx.dm.id, campaignId: ctx.campaign.id}));
			expect(transfers.filter(transfer => transfer.status === "committed" && transfer.actorAccountId === ctx.player.id)).toHaveLength(0);
		});
	});

	describe("authority", () => {
		it("rejects non-owner, out-of-campaign, spectator, DM and wrong-direction withdrawals without effects", async () => {
			const items = [{entryId: ctx.entry.rope.id, quantity: 1}];
			const nonOwner = await pExpectError(pWithdraw({character: ctx.otherCharacter, items}), "FORBIDDEN");
			expect(nonOwner.status).toBe(403);
			await pExpectError(pWithdraw({account: ctx.outsider, items}), "CAMPAIGN_NOT_FOUND");
			await pExpectError(pWithdraw({account: ctx.dm, items}), "FORBIDDEN");
			await pExpectError(pWithdraw({sourceKind: "character", targetKind: "party_inventory", items: [{entryId: "own-rope", quantity: 1}]}), "TRANSFER_INTENT_INVALID");
			await store.pChangeMemberRole({
				accountId: ctx.dm.id,
				campaignId: ctx.campaign.id,
				membershipId: ctx.playerMembership.id,
				role: "spectator",
				idempotencyKey: key("spectator"),
			});
			await pExpectError(pWithdraw({items}), "FORBIDDEN");
			expect(getQuantity(await pReadStash(), ROPE.name)).toBe(3);
		});

		it("requires the exact current policy pin", async () => {
			const items = [{entryId: ctx.entry.rope.id, quantity: 1}];
			await pExpectError(pWithdraw({rulesVersionId: null, items}), "RULES_VERSION_STALE");
			const stalePin = ctx.activeRulesVersionId;
			const republished = await pPublish(true);
			const stale = await pExpectError(pWithdraw({rulesVersionId: stalePin, items}), "RULES_VERSION_STALE");
			expect(stale.details).toEqual({activeRulesVersionId: republished.id});
			expect(getQuantity(await pReadStash(), ROPE.name)).toBe(3);
			expect((await pWithdraw({items})).transfer.status).toBe("committed");
		});

		it("fences new withdrawals after disable or rollback without undoing completed ones", async () => {
			const committed = await pWithdraw({items: [{entryId: ctx.entry.rope.id, quantity: 1}]});
			const disabled = await pPublish(false);
			await pExpectError(pWithdraw({items: [{entryId: ctx.entry.rope.id, quantity: 1}]}), "STASH_WITHDRAW_DISABLED");
			const transfers = (await store.pListTransfers({accountId: ctx.player.id, campaignId: ctx.campaign.id}));
			expect(transfers.find(transfer => transfer.id === committed.transfer.id).status).toBe("committed");
			await pActivate(ctx.enabledVersion.id);
			expect((await pWithdraw({items: [{entryId: ctx.entry.rope.id, quantity: 1}]})).transfer.status).toBe("committed");
			await pActivate(disabled.id);
			await pExpectError(pWithdraw({items: [{entryId: ctx.entry.rope.id, quantity: 1}]}), "STASH_WITHDRAW_DISABLED");
			expect(getQuantity(await pReadStash(), ROPE.name)).toBe(1);
		});
	});

	describe("idempotency and recovery", () => {
		it("replays an exact retry (and a lost response) without a second debit", async () => {
			const idempotencyKey = {key: key("retry"), requestHash: "a".repeat(64)};
			const first = await pWithdraw({items: [{entryId: ctx.entry.rope.id, quantity: 2}], idempotencyKey});
			// The response is lost; meanwhile the remaining unit leaves the stash.
			await pWithdraw({items: [{entryId: ctx.entry.rope.id, quantity: 1}]});
			const replay = await pWithdraw({items: [{entryId: ctx.entry.rope.id, quantity: 2}], idempotencyKey});
			// Compare the wire shape: PostgreSQL returns Date objects first and ISO strings on replay.
			expect(JSON.parse(JSON.stringify(replay.transfer))).toEqual(JSON.parse(JSON.stringify(first.transfer)));
			const character = await pReadCharacter(ctx.player.id, ctx.playerCharacter.id);
			expect(getQuantity(character.data, ROPE.name)).toBe(4);
			expect(getQuantity(await pReadStash(), ROPE.name)).toBe(0);
		});

		it("serializes concurrent exact retries onto one receipt and one debit", async () => {
			const idempotencyKey = {key: key("concurrent"), requestHash: "f".repeat(64)};
			const items = [{entryId: ctx.entry.rope.id, quantity: 2}];
			const results = await Promise.all([
				pWithdraw({items, idempotencyKey}),
				pWithdraw({items, idempotencyKey}),
			]);
			expect(results[1].transfer.id).toBe(results[0].transfer.id);
			expect(getQuantity(await pReadStash(), ROPE.name)).toBe(1);
			const character = await pReadCharacter(ctx.player.id, ctx.playerCharacter.id);
			expect(getQuantity(character.data, ROPE.name)).toBe(3);
		});

		it("fails a changed body under a used key, but only after current authority", async () => {
			const used = key("mismatch");
			await pWithdraw({items: [{entryId: ctx.entry.rope.id, quantity: 1}], idempotencyKey: {key: used, requestHash: "b".repeat(64)}});
			await pExpectError(
				pWithdraw({items: [{entryId: ctx.entry.rope.id, quantity: 2}], idempotencyKey: {key: used, requestHash: "c".repeat(64)}}),
				"IDEMPOTENCY_KEY_REUSED",
			);
			expect(getQuantity(await pReadStash(), ROPE.name)).toBe(2);
			await store.pRemoveMember({
				accountId: ctx.dm.id,
				campaignId: ctx.campaign.id,
				membershipId: ctx.playerMembership.id,
				idempotencyKey: key("remove"),
			});
			await pExpectError(
				pWithdraw({items: [{entryId: ctx.entry.rope.id, quantity: 2}], idempotencyKey: {key: used, requestHash: "c".repeat(64)}}),
				"CAMPAIGN_NOT_FOUND",
			);
			await pExpectError(
				pWithdraw({items: [{entryId: ctx.entry.rope.id, quantity: 1}], idempotencyKey: {key: used, requestHash: "b".repeat(64)}}),
				"CAMPAIGN_NOT_FOUND",
			);
		});

		it("replays an exact retry after the campaign is archived under current membership", async () => {
			const idempotencyKey = {key: key("archived"), requestHash: "d".repeat(64)};
			const first = await pWithdraw({items: [{entryId: ctx.entry.potion.id, quantity: 1}], idempotencyKey});
			await store.pArchiveCampaign({accountId: ctx.dm.id, campaignId: ctx.campaign.id, idempotencyKey: key("archive")});
			const replay = await pWithdraw({items: [{entryId: ctx.entry.potion.id, quantity: 1}], idempotencyKey});
			expect(replay.transfer.id).toBe(first.transfer.id);
			expect(replay.transfer.status).toBe("committed");
			await pExpectError(pWithdraw({items: [{entryId: ctx.entry.rope.id, quantity: 1}]}), "CAMPAIGN_NOT_FOUND");
		});

		it("never creates a replacement withdrawal once the original receipt has expired", async () => {
			const idempotencyKey = {key: key("expired"), requestHash: "e".repeat(64)};
			await pWithdraw({items: [{entryId: ctx.entry.rope.id, quantity: 1}], idempotencyKey});
			if (isPostgres) {
				await pool.query(`UPDATE hub.command_receipts SET expires_at = now() - interval '1 second' WHERE actor_account_id = $1 AND idempotency_key = $2`, [ctx.player.id, idempotencyKey.key]);
			} else {
				store._commandReceipts.delete(`${ctx.player.id}::${idempotencyKey.key}`);
			}
			await pExpectError(pWithdraw({items: [{entryId: ctx.entry.rope.id, quantity: 1}], idempotencyKey}), "IDEMPOTENCY_RESULT_EXPIRED");
			expect(getQuantity(await pReadStash(), ROPE.name)).toBe(2);
		});
	});

	describe("contention and conservation", () => {
		it("lets exactly one of two withdrawals take the last unit and the last coins", async () => {
			const otherWithdraw = () => pWithdraw({account: ctx.otherPlayer, character: ctx.otherCharacter, items: [{entryId: ctx.entry.potion.id, quantity: 1}]});
			const results = await Promise.allSettled([
				pWithdraw({items: [{entryId: ctx.entry.potion.id, quantity: 1}]}),
				otherWithdraw(),
			]);
			expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
			const loser = results.find(result => result.status === "rejected").reason;
			expect(loser.code).toBe("TRANSFER_INSUFFICIENT");
			expect(loser.status).toBe(409);
			const coins = await Promise.allSettled([
				pWithdraw({currency: {gp: 10}}),
				pWithdraw({account: ctx.otherPlayer, character: ctx.otherCharacter, currency: {gp: 10}}),
			]);
			expect(coins.filter(result => result.status === "fulfilled")).toHaveLength(1);
			expect(coins.find(result => result.status === "rejected").reason.code).toBe("TRANSFER_INSUFFICIENT");
			const stash = await pReadStash();
			expect(getQuantity(stash, POTION.name)).toBe(0);
			expect(stash.currency.gp).toBe(0);
			const mine = await pReadCharacter(ctx.player.id, ctx.playerCharacter.id);
			const theirs = await pReadCharacter(ctx.otherPlayer.id, ctx.otherCharacter.id);
			expect(getQuantity(mine.data, POTION.name) + getQuantity(theirs.data, POTION.name)).toBe(1);
			expect((mine.data.currency.gp || 0) + (theirs.data.currency.gp || 0)).toBe(11);
		});

		it("terminalizes only pending requests the remaining stash cannot fund, conserving against approval and awards", async () => {
			const unaffordable = await pWithdraw({intent: NO_INTENT, account: ctx.otherPlayer, character: ctx.otherCharacter, items: [{entryId: ctx.entry.potion.id, quantity: 1}]});
			const affordable = await pWithdraw({intent: NO_INTENT, account: ctx.otherPlayer, character: ctx.otherCharacter, items: [{entryId: ctx.entry.rope.id, quantity: 1}]});
			await pWithdraw({items: [{entryId: ctx.entry.potion.id, quantity: 1}]});
			const transfers = (await store.pListTransfers({accountId: ctx.dm.id, campaignId: ctx.campaign.id}));
			expect(transfers.find(transfer => transfer.id === unaffordable.transfer.id).status).toBe("cancelled");
			expect(transfers.find(transfer => transfer.id === affordable.transfer.id).status).toBe("proposed");
			await pExpectError(store.pResolveTransfer({
				accountId: ctx.dm.id,
				campaignId: ctx.campaign.id,
				transferId: unaffordable.transfer.id,
				decision: "accept",
				idempotencyKey: key("accept-cancelled"),
			}), "TRANSFER_NOT_FOUND");

			// DM approval and a stash-backed award contend with a withdrawal for the same rope stack.
			const settled = await Promise.allSettled([
				store.pResolveTransfer({
					accountId: ctx.dm.id,
					campaignId: ctx.campaign.id,
					transferId: affordable.transfer.id,
					decision: "accept",
					idempotencyKey: key("accept"),
				}),
				pWithdraw({items: [{entryId: ctx.entry.rope.id, quantity: 2}]}),
				store.pAwardItems({
					accountId: ctx.dm.id,
					campaignId: ctx.campaign.id,
					source: {kind: "party_inventory", entryId: ctx.entry.rope.id},
					target: {kind: "characters", characterIds: [ctx.otherCharacter.id]},
					quantity: 1,
					idempotencyKey: key("award"),
				}),
			]);
			const mine = await pReadCharacter(ctx.player.id, ctx.playerCharacter.id);
			const theirs = await pReadCharacter(ctx.otherPlayer.id, ctx.otherCharacter.id);
			const stash = await pReadStash();
			expect(getQuantity(stash, ROPE.name) + getQuantity(mine.data, ROPE.name) + getQuantity(theirs.data, ROPE.name)).toBe(4);
			expect(getQuantity(stash, ROPE.name)).toBeGreaterThanOrEqual(0);
			expect(settled.filter(result => result.status === "fulfilled").length).toBeGreaterThanOrEqual(1);
		});
	});

	describe("lifecycle and asynchronous-boundary fences", () => {
		async function pInterleave (fnDuring) {
			if (isPostgres) {
				await fnDuring();
				return;
			}
			const original = store._pGetCampaignContentEnforcement.bind(store);
			let isDone = false;
			store._pGetCampaignContentEnforcement = async campaignId => {
				const enforcement = await original(campaignId);
				if (!isDone) {
					isDone = true;
					await fnDuring();
				}
				return enforcement;
			};
		}

		it("fences a withdrawal when policy is disabled across the asynchronous boundary", async () => {
			const disabled = await pPublish(false);
			await pActivate(ctx.enabledVersion.id);
			const pinned = ctx.enabledVersion.id;
			let promise;
			if (isPostgres) {
				const blocker = await pool.connect();
				try {
					await blocker.query("BEGIN");
					await blocker.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 6))`, [ctx.campaign.id]);
					await blocker.query(`UPDATE hub.campaigns SET active_rules_version_id = $2 WHERE id = $1`, [ctx.campaign.id, disabled.id]);
					promise = pWithdraw({rulesVersionId: pinned, items: [{entryId: ctx.entry.rope.id, quantity: 1}]});
					await new Promise(resolve => setTimeout(resolve, 150));
					await blocker.query("COMMIT");
				} finally {
					blocker.release();
				}
			} else {
				await pInterleave(() => pActivate(disabled.id));
				promise = pWithdraw({rulesVersionId: pinned, items: [{entryId: ctx.entry.rope.id, quantity: 1}]});
			}
			await pExpectError(promise, "STASH_WITHDRAW_DISABLED");
			expect(getQuantity(await pReadStash(), ROPE.name)).toBe(3);
		});

		(isPostgres ? it : it.skip)("holds the pinned policy under a share lock until the withdrawal transaction ends", async () => {
			const withdrawal = await store._pool.connect();
			const activation = await pool.connect();
			try {
				await withdrawal.query("BEGIN");
				const read = await store._pGetActiveRulesVersionForShare({client: withdrawal, campaignId: ctx.campaign.id});
				expect(read.activeRulesVersionId).toBe(ctx.activeRulesVersionId);
				await activation.query("BEGIN");
				await activation.query("SET LOCAL lock_timeout = '200ms'");
				let error;
				try {
					await activation.query(`UPDATE hub.campaigns SET active_rules_version_id = active_rules_version_id WHERE id = $1`, [ctx.campaign.id]);
				} catch (caught) {
					error = caught;
				}
				expect(error?.code).toBe("55P03");
			} finally {
				await activation.query("ROLLBACK").catch(() => {});
				await withdrawal.query("ROLLBACK").catch(() => {});
				activation.release();
				withdrawal.release();
			}
		});

		it.each([
			["membership removal", "CAMPAIGN_NOT_FOUND", () => store.pRemoveMember({
				accountId: ctx.dm.id,
				campaignId: ctx.campaign.id,
				membershipId: ctx.playerMembership.id,
				idempotencyKey: key("remove"),
			})],
			["demotion to spectator", "FORBIDDEN", () => store.pChangeMemberRole({
				accountId: ctx.dm.id,
				campaignId: ctx.campaign.id,
				membershipId: ctx.playerMembership.id,
				role: "spectator",
				idempotencyKey: key("demote"),
			})],
			["character archive", "TRANSFER_TARGET_INVALID", () => store.pArchiveCharacter({
				accountId: ctx.player.id,
				characterId: ctx.playerCharacter.id,
				idempotencyKey: key("archive-character"),
			})],
			["character move", "TRANSFER_TARGET_INVALID", async () => {
				const elsewhere = (await store.pCreateCampaign({accountId: ctx.player.id, name: `${prefix} elsewhere`, idempotencyKey: key("elsewhere")})).campaign;
				await store.pMoveCharacter({
					accountId: ctx.player.id,
					characterId: ctx.playerCharacter.id,
					campaignId: elsewhere.id,
					idempotencyKey: key("move"),
				});
			}],
			["campaign archive", "CAMPAIGN_NOT_FOUND", () => store.pArchiveCampaign({
				accountId: ctx.dm.id,
				campaignId: ctx.campaign.id,
				idempotencyKey: key("archive-campaign"),
			})],
		])("fences a withdrawal after %s", async (_name, code, fnRace) => {
			await pInterleave(fnRace);
			const error = await pExpectError(pWithdraw({items: [{entryId: ctx.entry.rope.id, quantity: 1}]}), code === "TRANSFER_TARGET_INVALID" ? expect.any(String) : code);
			if (code === "TRANSFER_TARGET_INVALID") expect(["TRANSFER_TARGET_INVALID", "CHARACTER_NOT_FOUND"]).toContain(error.code);
			const stash = await store.pListTransfers({accountId: ctx.dm.id, campaignId: ctx.campaign.id}).catch(() => null);
			if (stash) expect(stash.filter(transfer => transfer.status === "committed" && transfer.actorAccountId === ctx.player.id)).toHaveLength(0);
		});

		it("reconciles with an open Sheet lease instead of bypassing or overwriting it", async () => {
			const session = await store.pCreateSession({
				accountId: ctx.player.id,
				tokenHash: crypto.randomBytes(32).toString("hex"),
				expiresAt: new Date(Date.now() + 60_000),
			});
			const lease = await store.pAcquireCharacterLease({accountId: ctx.player.id, sessionId: session.id, characterId: ctx.playerCharacter.id});
			const opened = await pReadCharacter(ctx.player.id, ctx.playerCharacter.id);
			await pWithdraw({items: [{entryId: ctx.entry.rope.id, quantity: 1}]});
			await pExpectError(store.pPatchCharacter({
				accountId: ctx.player.id,
				sessionId: session.id,
				characterId: ctx.playerCharacter.id,
				baseRevision: opened.revision,
				leaseEpoch: lease.epoch,
				patches: [{op: "replace", path: "/name", value: "Queued rename"}],
				idempotencyKey: key("stale-save"),
			}), "REVISION_CONFLICT");
			const current = await pReadCharacter(ctx.player.id, ctx.playerCharacter.id);
			const saved = (await store.pPatchCharacter({
				accountId: ctx.player.id,
				sessionId: session.id,
				characterId: ctx.playerCharacter.id,
				baseRevision: current.revision,
				leaseEpoch: lease.epoch,
				patches: [{op: "replace", path: "/name", value: "Queued rename"}],
				idempotencyKey: key("rebased-save"),
			})).character;
			expect(saved.data.name).toBe("Queued rename");
			expect(getQuantity(saved.data, ROPE.name)).toBe(2);
		});
	});

	describe("table activity", () => {
		it("shows every member the actor's display name and shared quantities only", async () => {
			const beforeSequence = Math.max(0, ...(await pListEvents(ctx.otherPlayer)).map(event => event.sequence));
			await pWithdraw({
				items: [{entryId: ctx.entry.relic.id, quantity: 1}, {entryId: ctx.entry.rope.id, quantity: 2}],
				currency: {gp: 3},
			});
			for (const viewer of [ctx.otherPlayer, ctx.dm, ctx.player]) {
				const events = await pListEvents(viewer);
				const activity = events.filter(event => event.type === "party_inventory.withdrawn");
				expect(activity).toHaveLength(1);
				expect(activity[0]).toEqual(expect.objectContaining({
					actorDisplayName: "Wren",
					aggregateType: "campaign",
					aggregateId: ctx.campaign.id,
					payload: {
						items: [{name: "Gilded Relic", quantity: 1}, {name: ROPE.name, quantity: 2}],
						currency: {gp: 3},
					},
				}));
				const serialized = JSON.stringify(activity[0]);
				expect(serialized).not.toContain(ctx.playerCharacter.id);
				expect(serialized).not.toContain("Wren the Bold");
				expect(serialized).not.toContain("velvet");
				expect(serialized).not.toContain("provenance");
			}
			const peerEvents = (await pListEvents(ctx.otherPlayer)).filter(event => event.sequence > beforeSequence);
			expect(peerEvents.filter(event => event.type === "transfer.committed" && event.actorAccountId === ctx.player.id)).toHaveLength(0);
			expect(JSON.stringify(peerEvents)).not.toContain(ctx.playerCharacter.id);
		});

		it("conceals activity from a member who lost access", async () => {
			await pWithdraw({items: [{entryId: ctx.entry.rope.id, quantity: 1}]});
			await store.pRemoveMember({
				accountId: ctx.dm.id,
				campaignId: ctx.campaign.id,
				membershipId: ctx.otherMembership.id,
				idempotencyKey: key("remove-other"),
			});
			await pExpectError(pListEvents(ctx.otherPlayer), "CAMPAIGN_NOT_FOUND");
		});
	});
});
