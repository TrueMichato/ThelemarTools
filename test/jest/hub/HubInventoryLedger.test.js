import pg from "pg";

import {MemoryHubStore} from "../../../server/src/memory-hub-store.js";
import {PostgresHubStore} from "../../../server/src/postgres-hub-store.js";
import {
	ALLOWED_INVENTORY_ERROR_CODES,
	LEDGER_ITEMS,
	LedgerWorld,
	applyLedgerDelta,
	createSeededRandom,
	findLedgerEntry,
	fnResolveLedgerAwardItem,
	getAssetIntegrityViolations,
	getBodyBoundKey,
	getItemLedgerKey,
	pCaptureError,
} from "./inventory-ledger-test-utils.js";

const {Pool} = pg;

/*
 * B4 repeated-use / conservation ledger. One seeded, deterministic script of mixed inventory commands
 * runs in lockstep against MemoryHubStore and (with HUB_TEST_POSTGRES_URL) the real hub_runtime
 * PostgreSQL store. After every step:
 * - per store, units of each item identity and denomination across stash + characters + reserved escrow
 *   equal the starting ledger plus catalog-award inflow minus Sheet consumption outflow;
 * - no container holds a non-positive quantity or a duplicate entry id;
 * - exact and lost-response retries replay the identical response with no state or event change, and a
 *   changed body on a used key fails IDEMPOTENCY_KEY_REUSED with no state or event change;
 * - Memory and PostgreSQL agree on each outcome, the resulting containers and transfer states, and the
 *   events each member (DM, two players, spectator) can read through the authorized projector.
 * Reproduce one failing script with HUB_B4_LEDGER_SEED=<seed> (and optionally HUB_B4_LEDGER_STEPS).
 */
const SEEDS = process.env.HUB_B4_LEDGER_SEED
	? [Number(process.env.HUB_B4_LEDGER_SEED)]
	: [0xB4_0001, 0xB4_0002, 0xB4_0003];
const STEPS = Number(process.env.HUB_B4_LEDGER_STEPS || 80);
const PLAYER_CHARACTERS = Object.freeze({wren: ["wren1", "wren2"], ash: ["ash1"]});
const CHARACTER_OWNERS = Object.freeze({wren1: "wren", wren2: "wren", ash1: "ash"});
const STASH_ITEMS = Object.freeze(["rope", "potion", "torch", "dagger"]);
const VIEWERS = Object.freeze(["dm", "wren", "ash", "spec"]);

function getStashQuantity (snapshot, itemKey) {
	return snapshot.stash.inventory
		.filter(entry => getItemLedgerKey(entry.item) === getItemLedgerKey(LEDGER_ITEMS[itemKey]))
		.reduce((sum, entry) => sum + entry.quantity, 0);
}

// The BFF rejects a malformed path id with INVALID_ID before the store; an absent transfer is a well-formed UUID.
const ABSENT_TRANSFER_ID = "00000000-0000-4000-8000-0000000000b4";

function getFirstStashEntryQuantity (snapshot, itemKey) {
	return findLedgerEntry({container: snapshot.stash, itemKey})?.quantity ?? 0;
}

function getCharacterItemKeys (snapshot, label) {
	return STASH_ITEMS.filter(itemKey => snapshot.characters[label].data.inventory
		.some(entry => getItemLedgerKey(entry.item) === getItemLedgerKey(LEDGER_ITEMS[itemKey])));
}

/**
 * Builds the store-specific arguments for a logical operation. Every transfer key is bound to its body,
 * as the HTTP route does; award keys are bound by the store from the normalized award request.
 */
function buildCall ({world, snapshot, op}) {
	const campaignId = world.campaign.id;
	const accountId = world.accounts[op.actor].id;
	const getTransferPayload = ({from, itemKey, quantity, currency}) => ({
		items: itemKey
			? [{entryId: world.findEntryId({container: from === "stash" ? snapshot.stash : snapshot.characters[from].data, itemKey}), quantity}]
			: [],
		...(currency ? {currency} : {}),
	});
	switch (op.kind) {
		case "withdraw":
		case "request":
		case "dmDirect":
		case "deposit":
		case "give":
		case "moveOwn": {
			const body = {
				accountId,
				campaignId,
				sourceKind: op.from === "stash" ? "party_inventory" : "character",
				sourceId: world.containerId(op.from),
				targetKind: op.to === "stash" ? "party_inventory" : "character",
				targetId: world.containerId(op.to),
				payload: getTransferPayload(op),
				rulesVersionId: world.activeRulesVersionId,
				...(op.kind === "withdraw" ? {intent: "withdraw"} : {}),
			};
			return {method: "pProposeTransfer", args: {...body, idempotencyKey: getBodyBoundKey(op.key, body)}};
		}
		case "resolve": {
			const body = {
				accountId,
				campaignId,
				transferId: world.transfers[op.transfer] ?? ABSENT_TRANSFER_ID,
				decision: op.decision,
				rulesVersionId: world.activeRulesVersionId,
			};
			return {method: "pResolveTransfer", args: {...body, idempotencyKey: getBodyBoundKey(op.key, body)}};
		}
		case "awardStash":
		case "awardCatalog":
			return {
				method: "pAwardItems",
				args: {
					accountId,
					campaignId,
					source: op.kind === "awardStash"
						? {kind: "party_inventory", entryId: world.findEntryId({container: snapshot.stash, itemKey: op.itemKey})}
						: {kind: "catalog", item: structuredClone(LEDGER_ITEMS[op.itemKey])},
					target: op.targets === "stash"
						? {kind: "party_inventory"}
						: {kind: "characters", characterIds: op.targets.map(label => world.characters[label].id)},
					quantity: op.quantity,
					note: op.note ?? null,
					rulesVersionId: world.activeRulesVersionId,
					idempotencyKey: op.key,
				},
			};
		default:
			throw new Error(`Unknown operation ${op.kind}`);
	}
}

/** The same logical command with one body field changed, reusing the recorded key. */
function getChangedBodyArgs (method, args) {
	const changed = structuredClone(args);
	if (method === "pAwardItems") {
		changed.quantity = args.quantity + 1;
		return changed;
	}
	const key = args.idempotencyKey.key;
	delete changed.idempotencyKey;
	if (method === "pResolveTransfer") changed.decision = args.decision === "accept" ? "reject" : "accept";
	else if (changed.payload.items.length) changed.payload.items[0].quantity += 1;
	else changed.payload.currency = Object.fromEntries(Object.entries(changed.payload.currency).map(([type, amount]) => [type, amount + 1]));
	return {...changed, idempotencyKey: getBodyBoundKey(key, changed)};
}

function chooseOperation ({rng, snapshot, model, records, step}) {
	const key = suffix => `step-${step}-${suffix}`;
	const openTransfers = status => Object.entries(model).filter(([, it]) => it.status === status);
	const weighted = [
		["withdraw", 4],
		["request", 4],
		["approve", 3],
		["reject", 1],
		["cancel", 1],
		["dmDirect", 2],
		["deposit", 2],
		["give", 2],
		["acceptReserved", 2],
		["moveOwn", 1],
		["awardStash", 3],
		["awardCatalog", 2],
		["consume", 1],
		...(records.length ? [["retryExact", 3], ["retryChanged", 2]] : []),
	];
	let roll = rng.next() * weighted.reduce((sum, [, weight]) => sum + weight, 0);
	let kind = weighted[0][0];
	for (const [candidate, weight] of weighted) {
		roll -= weight;
		if (roll < 0) {
			kind = candidate;
			break;
		}
	}
	const player = rng.pick(["wren", "ash"]);
	const character = rng.pick(PLAYER_CHARACTERS[player]);
	const otherCharacter = player === "wren" ? "ash1" : rng.pick(PLAYER_CHARACTERS.wren);
	const pickGoods = from => {
		if (rng.chance(0.25)) return {currency: {[from === "stash" ? "gp" : rng.pick(["gp", "sp", "cp"])]: rng.int(1, 3)}};
		const held = from === "stash" ? STASH_ITEMS : getCharacterItemKeys(snapshot, from);
		return {itemKey: rng.pick(held.length && rng.chance(0.85) ? held : STASH_ITEMS), quantity: rng.int(1, 2)};
	};
	const pickTransferLabel = candidates => {
		if (candidates.length && rng.chance(0.85)) return rng.pick(candidates)[0];
		// Stale resolves target a closed transfer (or an absent id): TRANSFER_NOT_FOUND for any member allowed to try.
		const closed = Object.entries(model).filter(([, it]) => !["proposed", "reserved"].includes(it.status)).map(([label]) => label);
		return closed.length ? rng.pick(closed) : "T-none";
	};
	switch (kind) {
		case "withdraw":
		case "request":
			return {kind, actor: player, from: "stash", to: character, ...pickGoods("stash"), key: key(kind)};
		case "approve":
		case "reject": {
			const candidates = [...openTransfers("proposed"), ...openTransfers("reserved").filter(([, it]) => it.to === "stash")];
			return {kind: "resolve", actor: "dm", transfer: pickTransferLabel(candidates), decision: kind === "approve" ? "accept" : "reject", key: key(kind)};
		}
		case "cancel": {
			const candidates = [...openTransfers("proposed"), ...openTransfers("reserved")];
			const label = pickTransferLabel(candidates);
			return {kind: "resolve", actor: model[label]?.actor ?? player, transfer: label, decision: "reject", key: key(kind)};
		}
		case "acceptReserved": {
			const candidates = openTransfers("reserved").filter(([, it]) => it.to !== "stash");
			const label = pickTransferLabel(candidates);
			const target = model[label]?.to;
			return {kind: "resolve", actor: CHARACTER_OWNERS[target] ?? "dm", transfer: label, decision: "accept", key: key(kind)};
		}
		case "dmDirect": {
			// A DM moves stash goods directly; only an owner can send goods out of a character.
			const target = rng.pick(Object.keys(CHARACTER_OWNERS));
			return {kind, actor: "dm", from: "stash", to: target, ...pickGoods("stash"), key: key(kind)};
		}
		case "deposit":
			return {kind, actor: player, from: character, to: "stash", ...pickGoods(character), key: key(kind)};
		case "give":
			return {kind, actor: player, from: character, to: otherCharacter, ...pickGoods(character), key: key(kind)};
		case "moveOwn":
			return {kind, actor: "wren", from: "wren1", to: "wren2", ...pickGoods("wren1"), key: key(kind)};
		case "awardStash": {
			const targets = rng.chance(0.3) ? ["wren1", "ash1"] : [rng.pick(Object.keys(CHARACTER_OWNERS))];
			return {kind, actor: "dm", itemKey: rng.pick(STASH_ITEMS), targets, quantity: 1, key: key(kind)};
		}
		case "awardCatalog": {
			const targets = rng.chance(0.3) ? "stash" : rng.chance(0.5) ? ["wren1", "wren2", "ash1"] : [rng.pick(Object.keys(CHARACTER_OWNERS))];
			return {kind, actor: "dm", itemKey: rng.pick(["dagger", "torch"]), targets, quantity: rng.int(1, 2), note: "ledger", key: key(kind)};
		}
		case "consume": {
			const held = getCharacterItemKeys(snapshot, character);
			return {kind, actor: player, character, itemKey: held.length ? rng.pick(held) : "rope"};
		}
		case "retryExact":
		case "retryChanged":
			return {kind, record: rng.int(0, records.length - 1)};
		default:
			throw new Error(`Unknown kind ${kind}`);
	}
}

function getExpectedOutflowOrInflow (op) {
	if (op.kind === "awardCatalog") {
		const count = op.targets === "stash" ? 1 : op.targets.length;
		return {key: getItemLedgerKey(LEDGER_ITEMS[op.itemKey]), amount: op.quantity * count};
	}
	if (op.kind === "consume") return {key: getItemLedgerKey(LEDGER_ITEMS[op.itemKey]), amount: -1};
	return null;
}

/** An affordability oracle for the commands whose outcome follows from the stash alone. */
function getPredictedOutcome ({op, snapshot}) {
	if (op.kind === "withdraw") {
		if (op.currency) return Object.entries(op.currency).every(([type, amount]) => (snapshot.stash.currency[type] || 0) >= amount) ? "committed" : "TRANSFER_INSUFFICIENT";
		return getFirstStashEntryQuantity(snapshot, op.itemKey) >= op.quantity ? "committed" : "TRANSFER_INSUFFICIENT";
	}
	if (op.kind === "awardStash") {
		if (!getStashQuantity(snapshot, op.itemKey)) return "ITEM_AWARD_SOURCE_NOT_FOUND";
		return getFirstStashEntryQuantity(snapshot, op.itemKey) >= op.targets.length * op.quantity ? "awarded" : "TRANSFER_INSUFFICIENT";
	}
	return null;
}

function getOutcomeLabel (result) {
	if (!result.ok) return result.code;
	if (result.response?.transfer) return result.response.transfer.status;
	if (result.response?.awardId) return "awarded";
	return "ok";
}

/** Audience rules independent of parity: what a non-DM member must never read. */
function getAudienceViolations ({events, worldName}) {
	const violations = [];
	for (const viewer of ["wren", "ash", "spec"]) {
		for (const event of events[viewer]) {
			if (event.type === "item.award_committed") violations.push(`${worldName} ${viewer} read the DM-only ${event.type}`);
			if (viewer === "spec" && /^(transfer\.|item\.)/.test(event.type)) violations.push(`${worldName} spectator read ${event.type}`);
			if (event.type === "item.granted" && CHARACTER_OWNERS[`${event.aggregateId}`.slice(1, -1)] !== viewer) {
				violations.push(`${worldName} ${viewer} read item.granted for ${event.aggregateId}`);
			}
		}
	}
	return violations;
}

describe("B4 inventory conservation ledger", () => {
	let pool;
	let postgresStore;

	beforeAll(async () => {
		if (!process.env.HUB_TEST_POSTGRES_URL) return;
		pool = new Pool({connectionString: process.env.HUB_TEST_POSTGRES_URL, ssl: false, max: 8});
		postgresStore = new PostgresHubStore({pool, fnResolveAwardItem: fnResolveLedgerAwardItem});
		await postgresStore.pCheckHealth();
	});

	afterAll(async () => {
		await pool?.end();
	});

	it.each(SEEDS.map(seed => [`0x${seed.toString(16)}`, seed]))(
		`seed %s: ${STEPS} mixed commands conserve every asset with Memory/PostgreSQL outcome, state and audience parity`,
		async (seedLabel, seed) => {
			const rng = createSeededRandom(seed);
			const prefix = `b4-ledger-${process.pid}-${Date.now()}-${seedLabel}`;
			const worlds = [
				{name: "Memory", world: new LedgerWorld({store: new MemoryHubStore({fnResolveAwardItem: fnResolveLedgerAwardItem}), prefix})},
				...(postgresStore ? [{name: "PostgreSQL", world: new LedgerWorld({store: postgresStore, prefix})}] : []),
			];
			for (const entry of worlds) {
				await entry.world.pSetup();
				entry.snapshot = await entry.world.pReadSnapshot();
				entry.ledger = entry.snapshot.totals;
			}
			for (const entry of worlds.slice(1)) {
				expect(entry.world.getComparableSnapshot(entry.snapshot)).toEqual(worlds[0].world.getComparableSnapshot(worlds[0].snapshot));
				expect(entry.ledger).toEqual(worlds[0].ledger);
			}

			const model = {};
			const records = [];
			const tally = {};
			let transferCount = 0;

			const pApplyToAll = async ({op, getCall}) => {
				const results = [];
				for (const entry of worlds) {
					const call = getCall(entry);
					const result = await pCaptureError(entry.world.store[call.method](call.args));
					results.push({entry, call, result});
				}
				return results;
			};

			const pObserve = async () => {
				const observed = [];
				for (const entry of worlds) {
					const snapshot = await entry.world.pReadSnapshot();
					const events = await entry.world.pReadNewEvents();
					observed.push({entry, snapshot, events});
				}
				return observed;
			};

			const assertStep = ({observed, op, isNoOp = false}) => {
				for (const {entry, snapshot, events} of observed) {
					expect({world: entry.name, totals: snapshot.totals}).toEqual({world: entry.name, totals: entry.ledger});
					const violations = [
						...getAssetIntegrityViolations({label: `${entry.name} stash`, container: snapshot.stash}),
						...Object.entries(snapshot.characters).flatMap(([label, character]) => getAssetIntegrityViolations({label: `${entry.name} ${label}`, container: character.data})),
					];
					expect([...violations, ...getAudienceViolations({events, worldName: entry.name})]).toEqual([]);
					if (isNoOp) {
						expect({world: entry.name, comparable: entry.world.getComparableSnapshot(snapshot)})
							.toEqual({world: entry.name, comparable: entry.world.getComparableSnapshot(entry.snapshot)});
						expect({world: entry.name, events}).toEqual({world: entry.name, events: Object.fromEntries(VIEWERS.map(viewer => [viewer, []]))});
					}
					if (op?.kind === "withdraw" && observed[0].lastOutcome === "committed") {
						for (const viewer of VIEWERS) expect(events[viewer].filter(event => event.type === "party_inventory.withdrawn")).toHaveLength(1);
					}
					entry.snapshot = snapshot;
				}
				for (const other of observed.slice(1)) {
					expect(other.entry.world.getComparableSnapshot(other.snapshot)).toEqual(observed[0].entry.world.getComparableSnapshot(observed[0].snapshot));
					expect(other.events).toEqual(observed[0].events);
				}
			};

			for (let step = 0; step < STEPS; ++step) {
				const op = chooseOperation({rng, snapshot: worlds[0].snapshot, model, records, step});
				try {
					if (op.kind === "retryExact" || op.kind === "retryChanged") {
						const record = records[op.record];
						const isExact = op.kind === "retryExact";
						const results = await pApplyToAll({
							op,
							getCall: entry => {
								const original = record.perWorld[entry.name];
								return {method: original.method, args: isExact ? original.args : getChangedBodyArgs(original.method, original.args)};
							},
						});
						for (const {entry, result} of results) {
							if (isExact) expect({world: entry.name, result}).toEqual({world: entry.name, result: {ok: true, response: record.perWorld[entry.name].response}});
							else expect({world: entry.name, result}).toEqual({world: entry.name, result: {ok: false, code: "IDEMPOTENCY_KEY_REUSED"}});
						}
						tally[op.kind] = (tally[op.kind] || 0) + 1;
						assertStep({observed: await pObserve(), isNoOp: true});
						continue;
					}

					let results;
					if (op.kind === "consume") {
						results = [];
						for (const entry of worlds) results.push({entry, result: await entry.world.pConsumeThroughSheet({owner: op.actor, character: op.character, itemKey: op.itemKey})});
					} else {
						const predicted = getPredictedOutcome({op, snapshot: worlds[0].snapshot});
						results = await pApplyToAll({op, getCall: entry => buildCall({world: entry.world, snapshot: entry.snapshot, op})});
						if (predicted) for (const {entry, result} of results) expect({world: entry.name, outcome: getOutcomeLabel(result)}).toEqual({world: entry.name, outcome: predicted});
					}
					const outcomes = results.map(({result}) => getOutcomeLabel(result));
					for (const {entry, result} of results) {
						if (!result.ok && result.code !== "SHEET_ENTRY_ABSENT") expect({world: entry.name, code: result.code, allowed: ALLOWED_INVENTORY_ERROR_CODES.has(result.code)}).toEqual({world: entry.name, code: result.code, allowed: true});
					}
					expect(new Set(outcomes).size).toBe(1);
					const outcome = outcomes[0];
					tally[`${op.kind}:${outcome}`] = (tally[`${op.kind}:${outcome}`] || 0) + 1;

					if (results[0].result.ok) {
						const delta = getExpectedOutflowOrInflow(op);
						if (delta) for (const entry of worlds) entry.ledger = applyLedgerDelta(entry.ledger, delta.key, delta.amount);
						const transfer = results[0].result.response?.transfer;
						if (transfer && op.kind !== "resolve") {
							const label = `T${++transferCount}`;
							for (const {entry, result} of results) {
								entry.world.transfers[label] = result.response.transfer.id;
								entry.world.register(result.response.transfer.id, label);
							}
							model[label] = {status: transfer.status, actor: op.actor, to: op.to};
						}
						for (const {entry, result} of results) {
							if (result.response?.awardId) entry.world.register(result.response.awardId, `award-${step}`);
						}
						if (op.kind !== "consume") {
							records.push({
								step,
								perWorld: Object.fromEntries(results.map(({entry, call, result}) => [entry.name, {method: call.method, args: call.args, response: result.response}])),
							});
						}
						for (let index = 1; index < results.length; ++index) {
							expect(worlds[index].world.normalize(results[index].result.response)).toEqual(worlds[0].world.normalize(results[0].result.response));
						}
					}
					const observed = await pObserve();
					observed[0].lastOutcome = outcome;
					assertStep({observed, op});

					// A lost response: the client never saw the commit and retries the exact command at once.
					if (results[0].result.ok && op.kind !== "consume" && rng.chance(0.25)) {
						const retried = await pApplyToAll({op, getCall: entry => records.at(-1).perWorld[entry.name]});
						for (const {entry, result} of retried) {
							expect({world: entry.name, result}).toEqual({world: entry.name, result: {ok: true, response: records.at(-1).perWorld[entry.name].response}});
						}
						tally.lostResponseRetry = (tally.lostResponseRetry || 0) + 1;
						assertStep({observed: await pObserve(), isNoOp: true});
					}
					for (const transfer of worlds[0].snapshot.transfers) {
						const label = worlds[0].world.labels.get(transfer.id);
						if (model[label]) model[label].status = transfer.status;
					}
				} catch (error) {
					error.message = `B4 ledger seed=${seedLabel} (HUB_B4_LEDGER_SEED=${seed}) step=${step} op=${JSON.stringify(op)}\n${error.message}`;
					throw error;
				}
			}
			// The script must exercise every command family and both terminal paths, or the seed proves little.
			const kinds = Object.keys(tally);
			for (const required of [
				"withdraw:committed",
				"withdraw:TRANSFER_INSUFFICIENT",
				"request:proposed",
				"resolve:committed",
				"awardStash:awarded",
				"awardCatalog:awarded",
				"retryExact",
				"retryChanged",
			]) expect({seed: seedLabel, required, seen: kinds.includes(required)}).toEqual({seed: seedLabel, required, seen: true});
			const cancelledForInsufficiency = worlds[0].snapshot.transfers.filter(transfer => transfer.payload?.cancellationReason === "source_insufficient");
			console.log(`B4 ledger seed=${seedLabel} stores=${worlds.map(it => it.name).join("+")} steps=${STEPS} source_insufficient=${cancelledForInsufficiency.length} tally=${JSON.stringify(tally)}`);
		},
		300_000,
	);
});
