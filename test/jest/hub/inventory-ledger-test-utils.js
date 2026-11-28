import crypto from "node:crypto";

import {
	createDefaultCampaignRulesPolicy,
	withCampaignStashWithdrawalPolicy,
} from "../../../js/hub/hub-campaign-rules.js";
import {getCharacterSheetSavedInventory} from "./item-award-test-utils.js";

/*
 * B4 inventory acceptance harness shared by the conservation ledger, PostgreSQL contention and
 * uncertain-outcome recovery suites. A "world" is one campaign in one store with stable logical
 * labels (accounts, characters, transfers, awards) so the same deterministic script can run against
 * MemoryHubStore and PostgresHubStore and their observations can be compared after normalization.
 */

export const CURRENCY_TYPES = Object.freeze(["cp", "sp", "ep", "gp", "pp"]);

export const LEDGER_ITEMS = Object.freeze({
	rope: Object.freeze({name: "Silk Rope", source: "PHB", weight: 5}),
	potion: Object.freeze({name: "Potion of Healing", source: "PHB", weight: 0.5}),
	torch: Object.freeze({name: "Torch", source: "PHB", weight: 1}),
	dagger: Object.freeze({name: "Dagger", source: "PHB", weight: 1, typeCode: "M"}),
});

export const ALLOWED_INVENTORY_ERROR_CODES = new Set([
	"TRANSFER_INSUFFICIENT",
	"TRANSFER_NOT_FOUND",
	"ITEM_AWARD_SOURCE_NOT_FOUND",
]);

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VOLATILE_KEYS = new Set(["createdAt", "resolvedAt", "updatedAt", "expiresAt", "sequence", "receivedAt"]);

/** Deterministic PRNG (mulberry32); the seed is part of every failure message. */
export function createSeededRandom (seed) {
	let state = seed >>> 0;
	const next = () => {
		state = (state + 0x6D2B79F5) >>> 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
	return {
		next,
		int: (min, max) => min + Math.floor(next() * (max - min + 1)),
		pick: list => list[Math.floor(next() * list.length)],
		chance: probability => next() < probability,
	};
}

export function getItemLedgerKey (item) {
	return `item:${`${item?.name}|${item?.source}`.toLowerCase()}`;
}

function addTotal (totals, key, amount) {
	if (!amount) return;
	totals[key] = (totals[key] || 0) + amount;
	if (!totals[key]) delete totals[key];
}

function addContainerTotals (totals, container) {
	for (const entry of container?.inventory || []) addTotal(totals, getItemLedgerKey(entry.item), entry.quantity);
	for (const type of CURRENCY_TYPES) addTotal(totals, `currency:${type}`, container?.currency?.[type] || 0);
}

/**
 * Units per item identity and denomination across the stash, every character, and escrow still held
 * by reserved transfers. Proposed stash requests hold no escrow, so they are not counted.
 */
export function getLedgerTotals ({stash, characters, transfers}) {
	const totals = {};
	addContainerTotals(totals, stash);
	for (const character of Object.values(characters)) addContainerTotals(totals, character.data);
	for (const transfer of transfers) {
		if (transfer.status !== "reserved") continue;
		for (const entry of transfer.payload?.escrow?.items || []) addTotal(totals, getItemLedgerKey(entry.item), entry.quantity);
		for (const type of CURRENCY_TYPES) addTotal(totals, `currency:${type}`, transfer.payload?.escrow?.currency?.[type] || 0);
	}
	return Object.fromEntries(Object.entries(totals).sort(([a], [b]) => a.localeCompare(b)));
}

/**
 * The largest stack of an item identity. PostgreSQL returns stash rows ordered by (created_at, id) while
 * Memory keeps insertion order, so "first matching row" is not a cross-store choice.
 */
export function findLedgerEntry ({container, itemKey}) {
	const key = getItemLedgerKey(LEDGER_ITEMS[itemKey]);
	let best = null;
	for (const entry of container?.inventory || []) {
		if (getItemLedgerKey(entry.item) !== key) continue;
		if (!best || entry.quantity > best.quantity) best = entry;
	}
	return best;
}

export function applyLedgerDelta (ledger, key, amount) {
	const out = {...ledger};
	addTotal(out, key, amount);
	return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

/** Returns human-readable violations: non-positive/non-integer quantities and duplicate entry ids. */
export function getAssetIntegrityViolations ({label, container}) {
	const violations = [];
	const ids = new Set();
	for (const entry of container?.inventory || []) {
		if (!Number.isInteger(entry.quantity) || entry.quantity <= 0) violations.push(`${label}: ${entry.item?.name} has quantity ${entry.quantity}`);
		if (ids.has(entry.id)) violations.push(`${label}: duplicate entry id ${entry.id}`);
		ids.add(entry.id);
	}
	for (const type of CURRENCY_TYPES) {
		const amount = container?.currency?.[type] || 0;
		if (!Number.isInteger(amount) || amount < 0) violations.push(`${label}: ${type} is ${amount}`);
	}
	return violations;
}

export function getBodyBoundKey (key, body) {
	return {key, requestHash: crypto.createHash("sha256").update(JSON.stringify(body)).digest("hex")};
}

export function getWithdrawPolicy (enabled) {
	return withCampaignStashWithdrawalPolicy(createDefaultCampaignRulesPolicy(), {enabled});
}

/** Deterministic award resolver for both stores: catalog/recent items resolve to themselves. */
export async function fnResolveLedgerAwardItem ({item, sourceKind}) {
	return {
		sourceKind: sourceKind === "recent" ? "catalog" : sourceKind,
		authoritativeItem: structuredClone(item),
	};
}

/** Responses are compared in their wire form: the BFF JSON-serializes them, so a Date and its ISO string are one value. */
export async function pCaptureError (promise) {
	try {
		return {ok: true, response: JSON.parse(JSON.stringify(await promise))};
	} catch (error) {
		if (!error?.code) throw error;
		return {ok: false, code: error.code};
	}
}

/**
 * One campaign in one store with stable labels:
 * - dm (DM), wren and ash (players), spec (spectator)
 * - characters wren1, wren2 (wren) and ash1 (ash)
 */
export class LedgerWorld {
	constructor ({store, prefix}) {
		this.store = store;
		this.prefix = prefix;
		this.accounts = {};
		this.memberships = {};
		this.characters = {};
		this.transfers = {};
		this.labels = new Map();
		this.eventCursor = {};
		this.sessions = {};
		this._counter = 0;
	}

	_key (label) {
		return `${this.prefix}:setup:${label}:${++this._counter}`;
	}

	register (id, label) {
		if (id != null) this.labels.set(id, label);
	}

	normalize (value) {
		if (Array.isArray(value)) return value.map(it => this.normalize(it));
		if (value && typeof value === "object") {
			return Object.fromEntries(Object.entries(value)
				.filter(([key]) => !VOLATILE_KEYS.has(key))
				.map(([key, it]) => [key, this.normalize(it)]));
		}
		if (typeof value === "string") {
			if (this.labels.has(value)) return `<${this.labels.get(value)}>`;
			if (UUID_PATTERN.test(value)) return "<uuid>";
		}
		return value;
	}

	async pCreateAccount (label) {
		const account = await this.store.pUpsertOAuthAccount({
			provider: "test",
			providerSubject: `${this.prefix}-${label}-${crypto.randomUUID()}`,
			displayName: label,
		});
		this.accounts[label] = account;
		this.register(account.id, label);
		return account;
	}

	async pJoin (label, role) {
		const tokenHash = crypto.randomBytes(32).toString("hex");
		await this.store.pCreateInvite({
			accountId: this.accounts.dm.id,
			campaignId: this.campaign.id,
			role,
			tokenHash,
			expiresAt: new Date(Date.now() + 60_000),
			maxUses: 1,
			idempotencyKey: this._key(`invite-${label}`),
		});
		const {membership} = await this.store.pRedeemInvite({
			accountId: this.accounts[label].id,
			tokenHash,
			idempotencyKey: this._key(`redeem-${label}`),
		});
		this.memberships[label] = membership;
		this.register(membership.id, `membership:${label}`);
		return membership;
	}

	async pCreateCharacter ({owner, label, inventory = [], currency = {}}) {
		const {character} = await this.store.pCreateCharacter({
			accountId: this.accounts[owner].id,
			campaignId: this.campaign.id,
			data: {name: label, inventory, currency, carry: {schemaVersion: 1, status: "known"}},
			schemaVersion: 1,
			clientImportId: crypto.randomUUID(),
			idempotencyKey: this._key(`character-${label}`),
		});
		this.characters[label] = {id: character.id, owner};
		this.register(character.id, label);
		return character;
	}

	async pPublishWithdrawPolicy (enabled) {
		const published = await this.store.pCreateAndActivateRulesPolicy({
			accountId: this.accounts.dm.id,
			campaignId: this.campaign.id,
			policy: getWithdrawPolicy(enabled),
			expectedActiveRulesVersionId: this.activeRulesVersionId ?? null,
			idempotencyKey: this._key("publish"),
		});
		this.activeRulesVersionId = published.rulesVersion.id;
		this.register(published.rulesVersion.id, "rules");
		return published.rulesVersion;
	}

	/**
	 * Builds the fixed starting world. Characters start with their own supplies; the stash is seeded by a
	 * catalog award (counted as inflow by the caller) and a player gold deposit the DM accepts.
	 */
	async pSetup ({stashSeed = {rope: 4, potion: 3, torch: 2}, isWithdrawEnabled = true} = {}) {
		await this.pCreateAccount("dm");
		for (const label of ["wren", "ash", "spec"]) await this.pCreateAccount(label);
		this.campaign = (await this.store.pCreateCampaign({
			accountId: this.accounts.dm.id,
			name: `${this.prefix} ledger`,
			idempotencyKey: this._key("campaign"),
		})).campaign;
		this.register(this.campaign.id, "campaign");
		await this.pJoin("wren", "player");
		await this.pJoin("ash", "player");
		await this.pJoin("spec", "spectator");
		await this.pCreateCharacter({
			owner: "wren",
			label: "wren1",
			inventory: [{id: "wren-rope", item: structuredClone(LEDGER_ITEMS.rope), quantity: 2}],
			currency: {gp: 20, sp: 4},
		});
		await this.pCreateCharacter({
			owner: "wren",
			label: "wren2",
			inventory: [{id: "wren-torch", item: structuredClone(LEDGER_ITEMS.torch), quantity: 3}],
		});
		await this.pCreateCharacter({
			owner: "ash",
			label: "ash1",
			inventory: [{id: "ash-potion", item: structuredClone(LEDGER_ITEMS.potion), quantity: 2}],
			currency: {sp: 10, cp: 30},
		});
		this.party = await this.store.pGetPartyInventory({accountId: this.accounts.dm.id, campaignId: this.campaign.id});
		this.register(this.party.id, "party");
		const seedInflow = {};
		for (const [itemKey, quantity] of Object.entries(stashSeed)) {
			const response = await this.store.pAwardItems({
				accountId: this.accounts.dm.id,
				campaignId: this.campaign.id,
				source: {kind: "catalog", item: structuredClone(LEDGER_ITEMS[itemKey])},
				target: {kind: "party_inventory"},
				quantity,
				idempotencyKey: this._key(`seed-${itemKey}`),
			});
			this.register(response.awardId, `seed-award-${itemKey}`);
			seedInflow[getItemLedgerKey(LEDGER_ITEMS[itemKey])] = quantity;
		}
		const deposit = await this.store.pProposeTransfer({
			accountId: this.accounts.wren.id,
			campaignId: this.campaign.id,
			sourceKind: "character",
			sourceId: this.characters.wren1.id,
			targetKind: "party_inventory",
			targetId: this.party.id,
			payload: {items: [], currency: {gp: 8}},
			idempotencyKey: this._key("seed-gold"),
		});
		this.register(deposit.transfer.id, "seed-gold");
		await this.store.pResolveTransfer({
			accountId: this.accounts.dm.id,
			campaignId: this.campaign.id,
			transferId: deposit.transfer.id,
			decision: "accept",
			idempotencyKey: this._key("seed-gold-accept"),
		});
		await this.pPublishWithdrawPolicy(isWithdrawEnabled);
		for (const viewer of Object.keys(this.accounts)) this.eventCursor[viewer] = 0;
		await this.pReadNewEvents();
		return {seedInflow};
	}

	async pReadSnapshot () {
		const dmId = this.accounts.dm.id;
		const stash = await this.store.pGetPartyInventory({accountId: dmId, campaignId: this.campaign.id});
		const characters = {};
		for (const [label, {id, owner}] of Object.entries(this.characters)) {
			characters[label] = (await this.store.pGetCharacter({accountId: this.accounts[owner].id, characterId: id})).character;
		}
		const transfers = await this.store.pListTransfers({accountId: dmId, campaignId: this.campaign.id});
		return {stash, characters, transfers, totals: getLedgerTotals({stash, characters, transfers})};
	}

	/** Container contents and transfer states with ids replaced by labels, for cross-store comparison. */
	getComparableSnapshot (snapshot) {
		const getContainer = container => ({
			inventory: (container.inventory || []).map(entry => ({
				item: `${entry.item?.name}|${entry.item?.source}`,
				quantity: entry.quantity,
			})),
			currency: Object.fromEntries(CURRENCY_TYPES.map(type => [type, container.currency?.[type] || 0])),
		});
		return {
			stash: getContainer(snapshot.stash),
			characters: Object.fromEntries(Object.entries(snapshot.characters).map(([label, character]) => [label, getContainer(character.data)])),
			transfers: snapshot.transfers
				.map(transfer => ({
					transfer: this.labels.get(transfer.id) || "<unlabelled>",
					status: transfer.status,
					...(transfer.payload?.cancellationReason ? {cancellationReason: transfer.payload.cancellationReason} : {}),
				}))
				.sort((a, b) => a.transfer.localeCompare(b.transfer)),
		};
	}

	/** Advances each viewer's replay cursor by the raw scanned marker and returns normalized new events. */
	async pReadNewEvents () {
		const out = {};
		for (const [viewer, account] of Object.entries(this.accounts)) {
			const events = [];
			for (;;) {
				const page = await this.store.pListVisibleEventPage({
					accountId: account.id,
					campaignId: this.campaign.id,
					afterSequence: this.eventCursor[viewer],
					limit: 200,
				});
				events.push(...page.events);
				this.eventCursor[viewer] = page.replay.scannedThroughSequence;
				if (!page.replay.hasMore) break;
			}
			out[viewer] = events.map(event => this.normalize({
				type: event.type,
				aggregateType: event.aggregateType,
				aggregateId: event.aggregateId,
				actorAccountId: event.actorAccountId ?? null,
				visibility: event.visibility,
				payload: event.payload,
			}));
		}
		return out;
	}

	findEntryId ({container, itemKey}) {
		return findLedgerEntry({container, itemKey})?.id ?? `missing-${itemKey}`;
	}

	containerId (label) {
		return label === "stash" ? this.party.id : this.characters[label].id;
	}

	/** Sheet outflow: the owner saves the character with one fewer unit through the normal lease path. */
	async pConsumeThroughSheet ({owner, character: label, itemKey}) {
		const account = this.accounts[owner];
		const characterId = this.characters[label].id;
		if (!this.sessions[owner]) {
			this.sessions[owner] = await this.store.pCreateSession({
				accountId: account.id,
				tokenHash: crypto.randomBytes(32).toString("hex"),
				expiresAt: new Date(Date.now() + 10 * 60_000),
			});
		}
		const sessionId = this.sessions[owner].id;
		const character = (await this.store.pGetCharacter({accountId: account.id, characterId})).character;
		const inventory = getCharacterSheetSavedInventory(character.data.inventory);
		const entry = inventory.find(it => getItemLedgerKey(it.item) === getItemLedgerKey(LEDGER_ITEMS[itemKey]));
		if (!entry) return {ok: false, code: "SHEET_ENTRY_ABSENT"};
		entry.quantity -= 1;
		const nextInventory = entry.quantity > 0 ? inventory : inventory.filter(it => it !== entry);
		const lease = await this.store.pAcquireCharacterLease({accountId: account.id, sessionId, characterId});
		try {
			const response = await this.store.pPatchCharacter({
				accountId: account.id,
				sessionId,
				characterId,
				baseRevision: character.revision,
				leaseEpoch: lease.epoch,
				patches: [{op: "replace", path: "/inventory", value: nextInventory}],
				idempotencyKey: crypto.randomUUID(),
			});
			return {ok: true, response: {revision: response.character.revision}};
		} finally {
			await this.store.pReleaseCharacterLease({accountId: account.id, sessionId, characterId, leaseEpoch: lease.epoch, expiresAt: lease.expiresAt});
		}
	}
}
