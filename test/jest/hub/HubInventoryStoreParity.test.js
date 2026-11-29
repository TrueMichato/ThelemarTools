import pg from "pg";

import {MemoryHubStore} from "../../../server/src/memory-hub-store.js";
import {PostgresHubStore} from "../../../server/src/postgres-hub-store.js";
import {
	LEDGER_ITEMS,
	LedgerWorld,
	fnResolveLedgerAwardItem,
	getBodyBoundKey,
	pCaptureError,
} from "./inventory-ledger-test-utils.js";

const {Pool} = pg;

/*
 * Memory/PostgreSQL parity defects surfaced by the B4 conservation ledger (HubInventoryLedger.test.js),
 * pinned here as focused cases.
 */
const ABSENT_TRANSFER_ID = "00000000-0000-4000-8000-0000000000b4";
const STASH_SEED = {rope: 4, potion: 3, torch: 2, dagger: 2};
const STORES = [
	["Memory", () => ({store: new MemoryHubStore({fnResolveAwardItem: fnResolveLedgerAwardItem}), pClose: async () => {}})],
	...(process.env.HUB_TEST_POSTGRES_URL
		? [["PostgreSQL", () => {
			const pool = new Pool({connectionString: process.env.HUB_TEST_POSTGRES_URL});
			// Re-keys the stash rows so their ids sort in the reverse of `entryIds` (f..., e..., d..., ...).
			const pReverseStashIdOrder = async ({partyInventoryId, entryIds}) => {
				for (const [position, entryId] of entryIds.entries()) {
					const result = await pool.query(
						`UPDATE hub.inventory_entries SET id = $1 WHERE id = $2 AND party_inventory_id = $3`,
						[`${(15 - position).toString(16)}${crypto.randomUUID().slice(1)}`, entryId, partyInventoryId],
					);
					if (result.rowCount !== 1) throw new Error(`Stash entry ${entryId} was not re-keyed.`);
				}
			};
			return {store: new PostgresHubStore({pool, fnResolveAwardItem: fnResolveLedgerAwardItem}), pClose: () => pool.end(), pReverseStashIdOrder};
		}]]
		: []),
];

describe.each(STORES)("B4 inventory store parity (%s)", (name, fnCreate) => {
	let store;
	let pClose;
	let pReverseStashIdOrder;
	let world;

	beforeAll(() => ({store, pClose, pReverseStashIdOrder} = fnCreate()));
	afterAll(async () => pClose());

	beforeEach(async () => {
		world = new LedgerWorld({store, prefix: `parity-${name}-${crypto.randomUUID()}`});
		await world.pSetup({stashSeed: STASH_SEED});
	});

	const pWithdraw = (actor, character, itemKey, key) => world.store.pProposeTransfer({
		accountId: world.accounts[actor].id,
		campaignId: world.campaign.id,
		sourceKind: "party_inventory",
		sourceId: world.party.id,
		targetKind: "character",
		targetId: world.characters[character].id,
		payload: {items: [{entryId: world.findEntryId({container: world.lastStash, itemKey}), quantity: 1}], currency: {}},
		intent: "withdraw",
		rulesVersionId: world.activeRulesVersionId,
		idempotencyKey: getBodyBoundKey(key, {itemKey}),
	});
	const pReadStashOrder = async () => {
		world.lastStash = await store.pGetPartyInventory({accountId: world.accounts.dm.id, campaignId: world.campaign.id});
		return world.lastStash.inventory.map(entry => `${entry.item.name}:${entry.quantity}`);
	};

	test("the party stash keeps its entry order across every rewrite", async () => {
		// Entry ids are server-minted random UUIDs and PostgreSQL breaks created_at ties by id, so with
		// 4 entries the id order matched seed order 1/24 of the time and a rewrite that loses created_at
		// order (mutant postgres-stash-rewrite-loses-entry-order) survived. Re-key the rows so the id
		// tie-break always disagrees with seed order.
		const getSeedOrderedEntryIds = () => Object.keys(STASH_SEED).map(itemKey => world.findEntryId({container: world.lastStash, itemKey}));
		await pReadStashOrder();
		if (pReverseStashIdOrder) {
			await pReverseStashIdOrder({partyInventoryId: world.lastStash.id, entryIds: getSeedOrderedEntryIds()});
			await pReadStashOrder();
			const seedOrderedEntryIds = getSeedOrderedEntryIds();
			expect([...seedOrderedEntryIds].sort()).toEqual([...seedOrderedEntryIds].reverse());
		}

		expect(await pReadStashOrder()).toEqual(["Silk Rope:4", "Potion of Healing:3", "Torch:2", "Dagger:2"]);
		await pWithdraw("wren", "wren1", "potion", "order-1");
		expect(await pReadStashOrder()).toEqual(["Silk Rope:4", "Potion of Healing:2", "Torch:2", "Dagger:2"]);
		await pWithdraw("ash", "ash1", "dagger", "order-2");
		expect(await pReadStashOrder()).toEqual(["Silk Rope:4", "Potion of Healing:2", "Torch:2", "Dagger:1"]);
		await pWithdraw("wren", "wren2", "rope", "order-3");
		expect(await pReadStashOrder()).toEqual(["Silk Rope:3", "Potion of Healing:2", "Torch:2", "Dagger:1"]);
		await store.pAwardItems({
			accountId: world.accounts.dm.id,
			campaignId: world.campaign.id,
			source: {kind: "catalog", item: structuredClone(LEDGER_ITEMS.rope)},
			target: {kind: "party_inventory"},
			quantity: 1,
			idempotencyKey: "order-award",
		});
		const order = await pReadStashOrder();
		expect(order.slice(1)).toEqual(["Potion of Healing:2", "Torch:2", "Dagger:1"]);
		expect(order[0]).toBe("Silk Rope:4");
	});

	test("resolving an absent, closed or cancelled transfer reveals nothing before membership authority", async () => {
		await world.pCreateAccount("outsider");
		const pResolve = (actor, transferId, key) => pCaptureError(store.pResolveTransfer({
			accountId: world.accounts[actor].id,
			campaignId: world.campaign.id,
			transferId,
			decision: "accept",
			idempotencyKey: key,
		}));
		await pReadStashOrder();
		const committed = (await pWithdraw("wren", "wren1", "rope", "closed-withdraw")).transfer.id;
		const proposed = (await store.pProposeTransfer({
			accountId: world.accounts.ash.id,
			campaignId: world.campaign.id,
			sourceKind: "party_inventory",
			sourceId: world.party.id,
			targetKind: "character",
			targetId: world.characters.ash1.id,
			payload: {items: [{entryId: world.findEntryId({container: world.lastStash, itemKey: "torch"}), quantity: 1}], currency: {}},
			idempotencyKey: getBodyBoundKey("open-request", {}),
		})).transfer.id;

		expect(await pResolve("outsider", ABSENT_TRANSFER_ID, "outsider-absent")).toEqual({ok: false, code: "CAMPAIGN_NOT_FOUND"});
		expect(await pResolve("outsider", committed, "outsider-closed")).toEqual({ok: false, code: "CAMPAIGN_NOT_FOUND"});
		expect(await pResolve("outsider", proposed, "outsider-open")).toEqual({ok: false, code: "CAMPAIGN_NOT_FOUND"});
		expect(await pResolve("spec", ABSENT_TRANSFER_ID, "spec-absent")).toEqual({ok: false, code: "FORBIDDEN"});
		expect(await pResolve("spec", committed, "spec-closed")).toEqual({ok: false, code: "FORBIDDEN"});
		expect(await pResolve("spec", proposed, "spec-open")).toEqual({ok: false, code: "FORBIDDEN"});
		expect(await pResolve("dm", ABSENT_TRANSFER_ID, "dm-absent")).toEqual({ok: false, code: "TRANSFER_NOT_FOUND"});
		expect(await pResolve("dm", committed, "dm-closed")).toEqual({ok: false, code: "TRANSFER_NOT_FOUND"});

		await store.pArchiveCampaign({accountId: world.accounts.dm.id, campaignId: world.campaign.id, idempotencyKey: "parity-archive"});
		// Archive cancels the open request; neither its now-cancelled row nor an absent id is disclosed.
		expect(await pResolve("dm", proposed, "dm-archived-cancelled")).toEqual({ok: false, code: "CAMPAIGN_NOT_FOUND"});
		expect(await pResolve("dm", ABSENT_TRANSFER_ID, "dm-archived-absent")).toEqual({ok: false, code: "CAMPAIGN_NOT_FOUND"});
		expect(await pResolve("outsider", proposed, "outsider-archived")).toEqual({ok: false, code: "CAMPAIGN_NOT_FOUND"});
	});
});
