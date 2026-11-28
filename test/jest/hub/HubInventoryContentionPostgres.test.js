import pg from "pg";

import {PostgresHubStore} from "../../../server/src/postgres-hub-store.js";
import {
	LEDGER_ITEMS,
	LedgerWorld,
	applyLedgerDelta,
	createSeededRandom,
	fnResolveLedgerAwardItem,
	getAssetIntegrityViolations,
	getBodyBoundKey,
	getItemLedgerKey,
	pCaptureError,
} from "./inventory-ledger-test-utils.js";

const {Pool} = pg;
const describePostgres = process.env.HUB_TEST_POSTGRES_URL ? describe : describe.skip;

/*
 * B4 real-PostgreSQL contention. Each round tops up one stash asset (an item stack or gold), opens two
 * player stash requests, then races, over separate pooled connections, three self-service withdrawals, both
 * DM approvals, a stash-backed DM award, a DM direct move and a concurrent exact retry of one withdrawal,
 * all for more units than remain. Per round:
 * - committed demand never exceeds supply, and stash remainder = supply - committed (no oversell);
 * - every loser asked for more than finally remained (no spurious loss), with its stable code;
 * - an unfunded request is cancelled `source_insufficient` exactly once (event and audit);
 * - the exact retry replays the original outcome and creates nothing;
 * - campaign-wide totals change only by the round's catalog inflow, with no duplicate asset.
 * The two-way and three-way single-round races stay in HubStashWithdraw / HubInventoryPostgres.
 */
const SEED = Number(process.env.HUB_B4_CONTENTION_SEED || 0xB4_C0DE);
const ROUNDS = Number(process.env.HUB_B4_CONTENTION_ROUNDS || 9);
const ITEM_KEYS = Object.freeze(["rope", "potion", "torch", "dagger"]);

const LOSER_CODES = Object.freeze({
	withdraw: ["TRANSFER_INSUFFICIENT"],
	dmDirect: ["TRANSFER_INSUFFICIENT"],
	approve: ["TRANSFER_NOT_FOUND"],
	award: ["TRANSFER_INSUFFICIENT", "ITEM_AWARD_SOURCE_NOT_FOUND"],
});

function getAssetLedgerKey (asset) {
	return asset.currency ? `currency:${asset.currency}` : getItemLedgerKey(LEDGER_ITEMS[asset.itemKey]);
}

function getStashUnits (stash, asset) {
	if (asset.currency) return stash.currency?.[asset.currency] || 0;
	return stash.inventory
		.filter(entry => getItemLedgerKey(entry.item) === getAssetLedgerKey(asset))
		.reduce((sum, entry) => sum + entry.quantity, 0);
}

describePostgres("B4 inventory contention (PostgreSQL)", () => {
	let pool;
	let store;

	beforeAll(async () => {
		pool = new Pool({connectionString: process.env.HUB_TEST_POSTGRES_URL, ssl: false, max: 16});
		store = new PostgresHubStore({pool, fnResolveAwardItem: fnResolveLedgerAwardItem});
		await store.pCheckHealth();
	});

	afterAll(async () => {
		await pool?.end();
	});

	it(`races withdrawals, approvals, a stash award and a DM move for the last units across ${ROUNDS} rounds`, async () => {
		const seedLabel = `0x${SEED.toString(16)}`;
		const rng = createSeededRandom(SEED);
		const world = new LedgerWorld({store, prefix: `b4-contention-${process.pid}-${Date.now()}`});
		await world.pSetup();
		let ledger = (await world.pReadSnapshot()).totals;
		const campaignId = world.campaign.id;
		let keyCounter = 0;
		const key = label => `b4-contention-${seedLabel}-${++keyCounter}-${label}`;
		const tally = {committed: 0, lost: 0, terminalized: 0};

		const getPayload = ({asset, entryId, quantity}) => (asset.currency
			? {items: [], currency: {[asset.currency]: quantity}}
			: {items: [{entryId, quantity}]});
		const getTransferArgs = ({actor, to, asset, entryId, quantity, intent, label}) => {
			const body = {
				accountId: world.accounts[actor].id,
				campaignId,
				sourceKind: "party_inventory",
				sourceId: world.party.id,
				targetKind: "character",
				targetId: world.characters[to].id,
				payload: getPayload({asset, entryId, quantity}),
				rulesVersionId: world.activeRulesVersionId,
				...(intent ? {intent} : {}),
			};
			return {...body, idempotencyKey: getBodyBoundKey(key(label), body)};
		};
		const getApproveArgs = ({transferId, label}) => {
			const body = {accountId: world.accounts.dm.id, campaignId, transferId, decision: "accept", rulesVersionId: world.activeRulesVersionId};
			return {...body, idempotencyKey: getBodyBoundKey(key(label), body)};
		};

		const pTopUp = async ({asset, round}) => {
			if (!asset.currency) {
				const quantity = rng.int(1, 4);
				await store.pAwardItems({
					accountId: world.accounts.dm.id,
					campaignId,
					source: {kind: "catalog", item: structuredClone(LEDGER_ITEMS[asset.itemKey])},
					target: {kind: "party_inventory"},
					quantity,
					rulesVersionId: world.activeRulesVersionId,
					idempotencyKey: key(`round-${round}-topup`),
				});
				ledger = applyLedgerDelta(ledger, getAssetLedgerKey(asset), quantity);
				return;
			}
			// Gold is never minted: a player deposits what one character holds and the DM accepts it.
			const snapshot = await world.pReadSnapshot();
			const donor = Object.entries(snapshot.characters)
				.map(([label, character]) => ({label, gold: character.data.currency?.gp || 0}))
				.sort((a, b) => b.gold - a.gold || a.label.localeCompare(b.label))[0];
			if (!donor.gold) return;
			const owner = world.characters[donor.label].owner;
			const deposit = await store.pProposeTransfer({
				accountId: world.accounts[owner].id,
				campaignId,
				sourceKind: "character",
				sourceId: world.characters[donor.label].id,
				targetKind: "party_inventory",
				targetId: world.party.id,
				payload: {items: [], currency: {gp: Math.min(donor.gold, rng.int(2, 6))}},
				idempotencyKey: key(`round-${round}-deposit`),
			});
			await store.pResolveTransfer({
				accountId: world.accounts.dm.id,
				campaignId,
				transferId: deposit.transfer.id,
				decision: "accept",
				idempotencyKey: key(`round-${round}-deposit-accept`),
			});
		};

		const pCountCancellation = async transferId => {
			const audits = await pool.query(`
				SELECT count(*)::int AS count
				FROM hub.audit_entries
				WHERE campaign_id = $1 AND target_id = $2 AND action = 'transfer.cancelled'
			`, [campaignId, transferId]);
			const events = (await store.pListVisibleEvents({accountId: world.accounts.dm.id, campaignId}))
				.filter(event => event.type === "transfer.cancelled" && event.aggregateId === transferId);
			return {audits: audits.rows[0].count, events: events.length, reasons: events.map(event => event.payload.reason)};
		};

		for (let round = 0; round < ROUNDS; ++round) {
			const context = `seed=${seedLabel} round=${round}`;
			const asset = round % 3 === 2 ? {currency: "gp"} : {itemKey: rng.pick(ITEM_KEYS)};
			await pTopUp({asset, round});

			const before = await world.pReadSnapshot();
			const supply = getStashUnits(before.stash, asset);
			if (!supply) continue;
			const stacks = asset.currency ? [] : before.stash.inventory.filter(entry => getItemLedgerKey(entry.item) === getAssetLedgerKey(asset));
			expect({context, stacks: stacks.length}).toEqual({context, stacks: asset.currency ? 0 : 1});
			const entryId = stacks[0]?.id;
			const units = max => rng.int(1, Math.max(1, Math.min(max, supply)));

			// Two pending (non-escrowed) requests the DM will try to approve inside the race.
			const requests = [];
			for (const [actor, to] of [["wren", "wren1"], ["ash", "ash1"]]) {
				const quantity = units(2);
				const proposed = await store.pProposeTransfer(getTransferArgs({actor, to, asset, entryId, quantity, label: `round-${round}-request-${to}`}));
				world.register(proposed.transfer.id, `round-${round}-request-${to}`);
				requests.push({id: proposed.transfer.id, quantity});
			}

			const competitors = [
				...[["wren", "wren2"], ["ash", "ash1"], ["wren", "wren1"]].map(([actor, to], index) => {
					const quantity = units(3);
					return {kind: "withdraw", demand: quantity, args: getTransferArgs({actor, to, asset, entryId, quantity, intent: "withdraw", label: `round-${round}-withdraw-${index}`}), method: "pProposeTransfer"};
				}),
				...requests.map((request, index) => ({kind: "approve", demand: request.quantity, request, args: getApproveArgs({transferId: request.id, label: `round-${round}-approve-${index}`}), method: "pResolveTransfer"})),
				(() => {
					const quantity = units(2);
					return {kind: "dmDirect", demand: quantity, args: getTransferArgs({actor: "dm", to: "ash1", asset, entryId, quantity, label: `round-${round}-direct`}), method: "pProposeTransfer"};
				})(),
			];
			if (!asset.currency) {
				const targets = rng.chance(0.5) ? ["wren2"] : ["wren1", "ash1"];
				const quantity = units(2);
				competitors.push({
					kind: "award",
					demand: quantity * targets.length,
					method: "pAwardItems",
					args: {
						accountId: world.accounts.dm.id,
						campaignId,
						source: {kind: "party_inventory", entryId},
						target: {kind: "characters", characterIds: targets.map(label => world.characters[label].id)},
						quantity,
						rulesVersionId: world.activeRulesVersionId,
						idempotencyKey: key(`round-${round}-award`),
					},
				});
			}
			// The same withdrawal sent twice at once (a double-click or a retry overlapping its original).
			const retry = {kind: "retry", of: competitors[0], method: competitors[0].method, args: structuredClone(competitors[0].args)};
			const launched = [...competitors, retry];
			for (let i = launched.length - 1; i > 0; --i) {
				const j = rng.int(0, i);
				[launched[i], launched[j]] = [launched[j], launched[i]];
			}
			const settled = await Promise.all(launched.map(competitor => pCaptureError(store[competitor.method](competitor.args))));
			for (const [index, result] of settled.entries()) launched[index].result = result;

			const after = await world.pReadSnapshot();
			const remaining = getStashUnits(after.stash, asset);
			const winners = competitors.filter(competitor => competitor.result.ok);
			const losers = competitors.filter(competitor => !competitor.result.ok);
			const committed = winners.reduce((sum, competitor) => sum + competitor.demand, 0);
			const outcome = {
				context,
				asset,
				supply,
				launched: launched.map(competitor => `${competitor.kind}:${competitor.demand ?? "-"}:${competitor.result.ok ? "won" : competitor.result.code}`),
			};

			expect({...outcome, committedWithinSupply: committed <= supply, remaining}).toEqual({...outcome, committedWithinSupply: true, remaining: supply - committed});
			expect({...outcome, unjustifiedLosers: losers.filter(competitor => competitor.demand <= remaining).map(competitor => competitor.kind)})
				.toEqual({...outcome, unjustifiedLosers: []});
			expect({...outcome, unexpectedCodes: losers.filter(competitor => !LOSER_CODES[competitor.kind].includes(competitor.result.code)).map(competitor => `${competitor.kind}:${competitor.result.code}`)})
				.toEqual({...outcome, unexpectedCodes: []});
			expect({context, retry: retry.result}).toEqual({context, retry: retry.of.result});

			const newTransferIds = new Set(winners.filter(competitor => competitor.method === "pProposeTransfer").map(competitor => competitor.result.response.transfer.id));
			const knownIds = new Set([...before.transfers.map(transfer => transfer.id), ...requests.map(request => request.id), ...newTransferIds]);
			expect({context, unexpectedTransfers: after.transfers.filter(transfer => !knownIds.has(transfer.id)).map(transfer => transfer.id)})
				.toEqual({context, unexpectedTransfers: []});
			for (const transferId of newTransferIds) {
				expect({context, status: after.transfers.find(transfer => transfer.id === transferId)?.status}).toEqual({context, status: "committed"});
			}

			for (const request of requests) {
				const transfer = after.transfers.find(it => it.id === request.id);
				const approval = competitors.find(competitor => competitor.request === request);
				if (approval.result.ok) {
					expect({context, request: request.id, status: transfer.status}).toEqual({context, request: request.id, status: "committed"});
					continue;
				}
				expect({context, request: request.id, status: transfer.status, reason: transfer.payload?.cancellationReason, unfunded: request.quantity > remaining})
					.toEqual({context, request: request.id, status: "cancelled", reason: "source_insufficient", unfunded: true});
				expect({context, request: request.id, ...await pCountCancellation(request.id)})
					.toEqual({context, request: request.id, audits: 1, events: 1, reasons: ["source_insufficient"]});
				++tally.terminalized;
			}

			expect({context, totals: after.totals}).toEqual({context, totals: ledger});
			const violations = [
				...getAssetIntegrityViolations({label: "stash", container: after.stash}),
				...Object.entries(after.characters).flatMap(([label, character]) => getAssetIntegrityViolations({label, container: character.data})),
			];
			expect({context, violations}).toEqual({context, violations: []});
			tally.committed += winners.length;
			tally.lost += losers.length;
		}
		expect(tally.committed).toBeGreaterThan(ROUNDS);
		expect(tally.lost).toBeGreaterThan(ROUNDS);
		console.log(`B4 contention seed=${seedLabel} rounds=${ROUNDS} tally=${JSON.stringify(tally)}`);
	}, 300_000);
});
