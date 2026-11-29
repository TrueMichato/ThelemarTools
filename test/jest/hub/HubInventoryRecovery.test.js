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
 * B4 uncertain-outcome recovery matrix (Memory and, with HUB_TEST_POSTGRES_URL, PostgreSQL). Each cell commits
 * one inventory command, loses its response, applies a later event, then sends the exact command again and the
 * same key with a changed body. The retry keeps its historical outcome under current authority:
 * - nothing / unrelated mutation / archive: the exact retry replays the original wire response; a changed
 *   body fails IDEMPOTENCY_KEY_REUSED;
 * - demotion: transfers replay the original transfer under the caller's current projection, while awards
 *   (DM/co-DM-only receipts) fail FORBIDDEN before disclosure;
 * - removal: every retry fails CAMPAIGN_NOT_FOUND before any stored outcome or key-reuse error is disclosed.
 * No retry changes any container, transfer state or member-visible event, and both stores answer identically.
 *
 * Cells proven elsewhere and therefore not repeated here:
 * - withdraw after nothing / an unrelated debit, removal and archive: HubStashWithdraw "idempotency and recovery";
 * - catalog award after nothing: HubItemAwards "replays and serializes concurrent duplicates exactly once" and
 *   HubInventoryPostgres "serializes a concurrent same-key batch";
 * - catalog award after demotion/removal and archive: HubItemAwards "checks current authority before disclosing"
 *   / "replays an exact award retry after archive" and their HubInventoryPostgres counterparts.
 */
const OPS = Object.freeze(["request", "withdraw", "give", "acceptReserved", "approve", "cancel", "dmDirect", "awardStash", "awardCatalog"]);
const AFTERS = Object.freeze(["none", "unrelated", "demote", "remove", "archive"]);
const COVERED = new Set([
	"withdraw:none",
	"withdraw:unrelated",
	"withdraw:remove",
	"withdraw:archive",
	"awardCatalog:none",
	"awardCatalog:demote",
	"awardCatalog:remove",
	"awardCatalog:archive",
]);
const CELLS = OPS.flatMap(op => AFTERS.filter(after => !COVERED.has(`${op}:${after}`)).map(after => [op, after]));
const AWARD_OPS = new Set(["awardStash", "awardCatalog"]);
const OP_ACTORS = Object.freeze({
	request: "wren",
	withdraw: "wren",
	give: "wren",
	acceptReserved: "ash",
	approve: "cody",
	cancel: "wren",
	dmDirect: "cody",
	awardStash: "cody",
	awardCatalog: "cody",
});

function getExpected ({op, after}) {
	if (after === "remove") return {exact: "CAMPAIGN_NOT_FOUND", changed: "CAMPAIGN_NOT_FOUND"};
	if (after === "demote" && AWARD_OPS.has(op)) return {exact: "FORBIDDEN", changed: "FORBIDDEN"};
	if (after === "demote") return {exact: "projected", changed: "IDEMPOTENCY_KEY_REUSED"};
	return {exact: "identical", changed: "IDEMPOTENCY_KEY_REUSED"};
}

async function pCreateWorld ({store, prefix}) {
	const world = new LedgerWorld({store, prefix});
	await world.pSetup();
	await world.pCreateAccount("cody");
	await world.pJoin("cody", "co_dm");
	world.eventCursor.cody = 0;
	await world.pReadNewEvents();
	return world;
}

function getStashEntryId (world, snapshot, itemKey) {
	return world.findEntryId({container: snapshot.stash, itemKey});
}

function getTransferCall ({world, actor, from, to, payload, intent, key}) {
	const body = {
		accountId: world.accounts[actor].id,
		campaignId: world.campaign.id,
		sourceKind: from === "stash" ? "party_inventory" : "character",
		sourceId: world.containerId(from),
		targetKind: to === "stash" ? "party_inventory" : "character",
		targetId: world.containerId(to),
		payload,
		rulesVersionId: world.activeRulesVersionId,
		...(intent ? {intent} : {}),
	};
	return {
		method: "pProposeTransfer",
		args: {...body, idempotencyKey: getBodyBoundKey(key, body)},
		changed: (() => {
			const changedBody = {...body, payload: structuredClone(payload)};
			if (changedBody.payload.items[0]) changedBody.payload.items[0].quantity += 1;
			else changedBody.payload.currency.gp += 1;
			return {...changedBody, idempotencyKey: getBodyBoundKey(key, changedBody)};
		})(),
	};
}

function getResolveCall ({world, actor, transferId, decision, key}) {
	const body = {accountId: world.accounts[actor].id, campaignId: world.campaign.id, transferId, decision, rulesVersionId: world.activeRulesVersionId};
	const changedBody = {...body, decision: decision === "accept" ? "reject" : "accept"};
	return {
		method: "pResolveTransfer",
		args: {...body, idempotencyKey: getBodyBoundKey(key, body)},
		changed: {...changedBody, idempotencyKey: getBodyBoundKey(key, changedBody)},
	};
}

function getAwardCall ({world, source, characters, quantity, key}) {
	const args = {
		accountId: world.accounts.cody.id,
		campaignId: world.campaign.id,
		source,
		target: {kind: "characters", characterIds: characters.map(label => world.characters[label].id)},
		quantity,
		rulesVersionId: world.activeRulesVersionId,
		idempotencyKey: key,
	};
	return {method: "pAwardItems", args, changed: {...args, quantity: quantity + 1}};
}

/** Creates any prerequisite transfer and returns the command whose response is "lost". */
async function pPrepareCommand ({world, op, key}) {
	const snapshot = await world.pReadSnapshot();
	const pPropose = async call => {
		const response = await world.store[call.method](call.args);
		world.register(response.transfer.id, `${op}-prerequisite`);
		return response.transfer.id;
	};
	switch (op) {
		case "request":
		case "withdraw":
			return getTransferCall({world, actor: "wren", from: "stash", to: "wren1", payload: {items: [{entryId: getStashEntryId(world, snapshot, "rope"), quantity: 1}]}, intent: op === "withdraw" ? "withdraw" : null, key});
		case "give":
			return getTransferCall({world, actor: "wren", from: "wren1", to: "ash1", payload: {items: [], currency: {gp: 2}}, key});
		case "acceptReserved": {
			const transferId = await pPropose(getTransferCall({world, actor: "wren", from: "wren1", to: "ash1", payload: {items: [], currency: {gp: 2}}, key: `${key}-give`}));
			return getResolveCall({world, actor: "ash", transferId, decision: "accept", key});
		}
		case "approve": {
			const transferId = await pPropose(getTransferCall({world, actor: "ash", from: "stash", to: "ash1", payload: {items: [{entryId: getStashEntryId(world, snapshot, "potion"), quantity: 1}]}, key: `${key}-request`}));
			return getResolveCall({world, actor: "cody", transferId, decision: "accept", key});
		}
		case "cancel": {
			const transferId = await pPropose(getTransferCall({world, actor: "wren", from: "stash", to: "wren1", payload: {items: [{entryId: getStashEntryId(world, snapshot, "torch"), quantity: 1}]}, key: `${key}-request`}));
			return getResolveCall({world, actor: "wren", transferId, decision: "reject", key});
		}
		case "dmDirect":
			return getTransferCall({world, actor: "cody", from: "stash", to: "ash1", payload: {items: [{entryId: getStashEntryId(world, snapshot, "potion"), quantity: 1}]}, key});
		case "awardStash":
			return getAwardCall({world, source: {kind: "party_inventory", entryId: getStashEntryId(world, snapshot, "potion")}, characters: ["ash1", "wren2"], quantity: 1, key});
		case "awardCatalog":
			return getAwardCall({world, source: {kind: "catalog", item: structuredClone(LEDGER_ITEMS.dagger)}, characters: ["wren1"], quantity: 1, key});
		default:
			throw new Error(`Unknown op ${op}`);
	}
}

async function pApplyAfter ({world, op, after, key}) {
	const dm = world.accounts.dm.id;
	const campaignId = world.campaign.id;
	const actor = OP_ACTORS[op];
	switch (after) {
		case "none":
			return;
		case "unrelated": {
			// A later command touches the same stash: a catalog top-up then another player's withdrawal.
			await world.store.pAwardItems({
				accountId: dm,
				campaignId,
				source: {kind: "catalog", item: structuredClone(LEDGER_ITEMS.rope)},
				target: {kind: "party_inventory"},
				quantity: 1,
				rulesVersionId: world.activeRulesVersionId,
				idempotencyKey: `${key}-unrelated-award`,
			});
			const snapshot = await world.pReadSnapshot();
			const call = getTransferCall({world, actor: "ash", from: "stash", to: "ash1", payload: {items: [{entryId: getStashEntryId(world, snapshot, "rope"), quantity: 1}]}, intent: "withdraw", key: `${key}-unrelated-withdraw`});
			await world.store[call.method](call.args);
			return;
		}
		case "demote":
			await world.store.pChangeMemberRole({
				accountId: dm,
				campaignId,
				membershipId: world.memberships[actor].id,
				role: actor === "cody" ? "player" : "spectator",
				idempotencyKey: `${key}-demote`,
			});
			return;
		case "remove":
			await world.store.pRemoveMember({accountId: dm, campaignId, membershipId: world.memberships[actor].id, idempotencyKey: `${key}-remove`});
			return;
		case "archive": {
			// Archive refuses while escrow is reserved (CAMPAIGN_BUSY), so the table settles it first.
			const reserved = (await world.store.pListTransfers({accountId: dm, campaignId})).filter(transfer => transfer.status === "reserved");
			for (const [index, transfer] of reserved.entries()) {
				await world.store.pResolveTransfer({accountId: dm, campaignId, transferId: transfer.id, decision: "accept", idempotencyKey: `${key}-settle-${index}`});
			}
			await world.store.pArchiveCampaign({accountId: dm, campaignId, idempotencyKey: `${key}-archive`});
			return;
		}
		default:
			throw new Error(`Unknown after ${after}`);
	}
}

/** Event pages each current member can read; a removed member's page is not readable and is reported as such. */
async function pReadVisibleEvents (world) {
	const out = {};
	for (const viewer of Object.keys(world.accounts)) {
		try {
			out[viewer] = (await world.store.pListVisibleEvents({accountId: world.accounts[viewer].id, campaignId: world.campaign.id}))
				.map(event => world.normalize({type: event.type, aggregateId: event.aggregateId, payload: event.payload}));
		} catch (error) {
			if (!error?.code) throw error;
			out[viewer] = error.code;
		}
	}
	return out;
}

function getOutcomeShape (result) {
	return result.ok ? "ok" : result.code;
}

describe.each([
	["Memory"],
	...(process.env.HUB_TEST_POSTGRES_URL ? [["PostgreSQL"]] : []),
])("B4 uncertain-outcome recovery matrix (%s)", storeName => {
	let pool;
	let store;
	const observed = {};

	beforeAll(async () => {
		if (storeName === "Memory") {
			store = new MemoryHubStore({fnResolveAwardItem: fnResolveLedgerAwardItem});
			return;
		}
		pool = new Pool({connectionString: process.env.HUB_TEST_POSTGRES_URL, ssl: false, max: 6});
		store = new PostgresHubStore({pool, fnResolveAwardItem: fnResolveLedgerAwardItem});
		await store.pCheckHealth();
	});

	afterAll(async () => {
		await pool?.end();
	});

	it.each(CELLS)("%s, response lost, then %s: retry keeps the historical outcome without a second effect", async (op, after) => {
		const prefix = `b4-recovery-${process.pid}-${Date.now()}-${op}-${after}`;
		const world = await pCreateWorld({store, prefix});
		const key = `${prefix}-command`;
		const command = await pPrepareCommand({world, op, key});
		const first = await pCaptureError(world.store[command.method](command.args));
		expect({op, first: getOutcomeShape(first)}).toEqual({op, first: "ok"});
		await pApplyAfter({world, op, after, key});

		const before = await world.pReadSnapshot();
		const eventsBefore = await pReadVisibleEvents(world);
		const exact = await pCaptureError(world.store[command.method](command.args));
		const exactAgain = await pCaptureError(world.store[command.method](command.args));
		const changed = await pCaptureError(world.store[command.method](command.changed));
		const afterRetry = await world.pReadSnapshot();

		const expected = getExpected({op, after});
		const cell = `${op}:${after}`;
		expect({cell, exact: getOutcomeShape(exact), changed: getOutcomeShape(changed)})
			.toEqual({cell, exact: expected.exact === "identical" || expected.exact === "projected" ? "ok" : expected.exact, changed: expected.changed});
		expect({cell, exactAgain}).toEqual({cell, exactAgain: exact});
		if (expected.exact === "identical") expect({cell, replay: exact.response}).toEqual({cell, replay: first.response});
		if (expected.exact === "projected") {
			// The replay is shaped exactly like the caller's current transfer collection: present with its original
			// identity and status when that list still shows the transfer to them, otherwise concealed.
			const visible = (await world.store.pListTransfers({accountId: world.accounts[OP_ACTORS[op]].id, campaignId: world.campaign.id}))
				.find(transfer => transfer.id === first.response.transfer.id);
			expect({cell, transfer: exact.response.transfer ? {id: exact.response.transfer.id, status: exact.response.transfer.status} : null})
				.toEqual({cell, transfer: visible ? {id: first.response.transfer.id, status: first.response.transfer.status} : null});
		}

		expect({cell, totals: afterRetry.totals}).toEqual({cell, totals: before.totals});
		expect({cell, state: world.getComparableSnapshot(afterRetry)}).toEqual({cell, state: world.getComparableSnapshot(before)});
		expect({cell, events: await pReadVisibleEvents(world)}).toEqual({cell, events: eventsBefore});

		observed[cell] = {
			// Keys carry a per-run prefix; the stores must agree on everything else they return.
			exact: exact.ok ? JSON.parse(JSON.stringify(world.normalize(exact.response)).replaceAll(prefix, "<key>")) : exact.code,
			changed: changed.code ?? "ok",
		};
	}, 60_000);

	if (process.env.HUB_TEST_POSTGRES_URL) {
		it("answers every cell identically in Memory and PostgreSQL", () => {
			const store = storeName;
			globalThis.__b4RecoveryObserved ||= {};
			globalThis.__b4RecoveryObserved[store] = observed;
			if (store !== "PostgreSQL") return;
			expect(globalThis.__b4RecoveryObserved.PostgreSQL).toEqual(globalThis.__b4RecoveryObserved.Memory);
		});
	}
});
