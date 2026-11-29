import crypto from "node:crypto";
import pg from "pg";

import {createDefaultCampaignRulesPolicy} from "../../../js/hub/hub-campaign-rules.js";
import {MemoryHubStore} from "../../../server/src/memory-hub-store.js";
import {PostgresHubStore} from "../../../server/src/postgres-hub-store.js";

const {Pool} = pg;
const describePostgres = process.env.HUB_TEST_POSTGRES_URL ? describe : describe.skip;

function makeCounterData (overrides = {}) {
	return {
		name: "Counter target",
		abilities: {str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10},
		abilityBonuses: {str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0},
		hp: {current: 5, max: 20, temp: 0},
		classes: [],
		conditions: [],
		inspiration: false,
		exhaustion: 1,
		deathSaves: {successes: 0, failures: 0},
		hitDice: {d8: {current: 2, max: 3}},
		features: [{id: "feat-1", name: "Channel Divinity", source: "PHB", uses: {current: 2, max: 3}}],
		resources: [{id: "res-1", name: "Channel Divinity", current: 2, max: 3, featureId: "feat-1"}],
		spellcasting: {spellsKnown: [], cantripsKnown: [], spellSlots: {}, pactSlots: {current: 1, max: 2, level: 3}},
		inventory: [{id: "inv-1", item: {name: "Wand of Magic Missiles", source: "DMG", charges: 7, chargesCurrent: 3}, quantity: 1}],
		...overrides,
	};
}

const getIdempotency = (key, request) => ({
	key,
	requestHash: crypto.createHash("sha256").update(JSON.stringify(request)).digest("hex"),
});

const CASES = [
	["hp.temp_grant", {amount: 4}, data => data.hp.temp, 4],
	["hp.temp_set", {amount: 6}, data => data.hp.temp, 6],
	["hp.temp_set", {amount: 0}, data => data.hp.temp, 0],
	["inspiration.set", {value: true}, data => data.inspiration, true],
	["inspiration.set", {value: false}, data => data.inspiration, false],
	["exhaustion.adjust", {delta: 2}, data => data.exhaustion, 3],
	["exhaustion.adjust", {delta: -10}, data => data.exhaustion, 0],
	["resource.spend", {binding: {kind: "feature_use", id: "res-1"}, amount: 2}, data => [data.resources[0].current, data.features[0].uses.current], [0, 0]],
	["resource.restore", {binding: {kind: "item_charge", id: "inv-1"}, amount: 50}, data => data.inventory[0].item.chargesCurrent, 7],
	["pact_slot.spend", {amount: 1}, data => data.spellcasting.pactSlots, {current: 0, max: 2, level: 3}],
	["pact_slot.restore", {amount: 4}, data => data.spellcasting.pactSlots, {current: 2, max: 2, level: 3}],
	["hit_dice.spend", {die: "d8", amount: 2}, data => [data.hitDice.d8, data.hp], [{current: 0, max: 3}, {current: 5, max: 20, temp: 0}]],
	["hit_dice.restore", {die: "d8", amount: 1}, data => data.hitDice.d8, {current: 3, max: 3}],
	["death_save.set", {successes: 3, failures: 0}, data => data.deathSaves, {successes: 3, failures: 0}],
	["death_save.set", {successes: 0, failures: 0}, data => data.deathSaves, {successes: 0, failures: 0}],
];

const FAILURES = [
	["resource.spend", {binding: {kind: "feature_use", id: "res-1"}, amount: 3}, {code: "RESOURCE_INSUFFICIENT", status: 409}],
	["resource.spend", {binding: {kind: "feature_use", id: "missing"}, amount: 1}, {code: "OPERATION_STATE_INVALID", status: 409}],
	["resource.restore", {binding: {kind: "item_charge", id: "missing"}, amount: 1}, {code: "OPERATION_STATE_INVALID", status: 409}],
	["pact_slot.spend", {amount: 2}, {code: "RESOURCE_INSUFFICIENT", status: 409}],
	["hit_dice.spend", {die: "d8", amount: 3}, {code: "RESOURCE_INSUFFICIENT", status: 409}],
	["hit_dice.restore", {die: "d12", amount: 1}, {code: "OPERATION_STATE_INVALID", status: 409}],
	["exhaustion.adjust", {delta: 0}, {code: "OPERATION_INVALID", status: 400}],
	["inspiration.set", {value: "yes"}, {code: "OPERATION_INVALID", status: 400}],
];

class StoreDriver {
	constructor ({label, store, pool = null}) {
		Object.assign(this, {label, store, pool});
	}

	async pAccount (label) {
		const account = await this.store.pUpsertOAuthAccount({provider: "test", providerSubject: `${label}-${crypto.randomUUID()}`, displayName: label});
		const session = await this.store.pCreateSession({accountId: account.id, tokenHash: crypto.randomBytes(32).toString("hex"), expiresAt: new Date(Date.now() + 600_000)});
		return {account, session};
	}

	async pInit () {
		this.dm = await this.pAccount("Counter DM");
		this.owner = await this.pAccount("Counter owner");
		this.peer = await this.pAccount("Counter peer");
		this.campaign = (await this.store.pCreateCampaign({accountId: this.dm.account.id, name: `Counter ${this.label}`, idempotencyKey: crypto.randomUUID()})).campaign;
		for (const {account} of [this.owner, this.peer]) {
			const tokenHash = crypto.randomBytes(32).toString("hex");
			await this.store.pCreateInvite({
				accountId: this.dm.account.id,
				campaignId: this.campaign.id,
				role: "player",
				tokenHash,
				expiresAt: new Date(Date.now() + 600_000),
				maxUses: 1,
				idempotencyKey: crypto.randomUUID(),
			});
			await this.store.pRedeemInvite({accountId: account.id, tokenHash, idempotencyKey: crypto.randomUUID()});
		}
		return this;
	}

	async pActivateRules ({system, isTgttEnabled}) {
		const policy = createDefaultCampaignRulesPolicy();
		policy.rules.find(rule => rule.id === "rules.exhaustion.system").parameters.system = system;
		policy.rules.find(rule => rule.id === "tgtt.enabled").parameters.enabled = isTgttEnabled;
		return (await this.store.pCreateAndActivateRulesPolicy({
			accountId: this.dm.account.id,
			campaignId: this.campaign.id,
			policy,
			expectedActiveRulesVersionId: null,
			idempotencyKey: getIdempotency(crypto.randomUUID(), policy),
		})).rulesVersion;
	}

	async pCreateTarget (data = makeCounterData()) {
		return (await this.store.pCreateCharacter({
			accountId: this.owner.account.id,
			campaignId: this.campaign.id,
			data,
			schemaVersion: 1,
			clientImportId: crypto.randomUUID(),
			idempotencyKey: crypto.randomUUID(),
		})).character;
	}

	pAct ({targetCharacterId, operation, commandId = crypto.randomUUID(), actor = this.dm}) {
		const request = {commandId, targetCharacterId, operation};
		return this.store.pCreateStructuredAction({
			accountId: actor.account.id,
			sessionId: actor.session.id,
			campaignId: this.campaign.id,
			commandId,
			targetCharacterId,
			operation,
			idempotencyKey: getIdempotency(commandId, request),
		});
	}

	async pReadCharacter (id) {
		if (!this.pool) {
			const character = this.store._characters.get(id);
			return {revision: Number(character.revision), data: structuredClone(character.data)};
		}
		const row = (await this.pool.query(`SELECT revision, data FROM hub.characters WHERE id = $1`, [id])).rows[0];
		return {revision: Number(row.revision), data: row.data};
	}

	async pReadFootprint ({operationId, eventIds, commandId}) {
		if (!this.pool) {
			const audit = this.store._audit.filter(entry => entry.targetId === operationId)
				.map(entry => ({action: entry.action, targetType: entry.targetType, details: entry.details}));
			const events = eventIds.map(id => this.store._events.find(event => event.id === id))
				.map(event => ({
					type: event.type,
					aggregateType: event.aggregateType,
					aggregateRevision: Number(event.aggregateRevision),
					visibility: event.visibility,
					visibleAccountIds: [...(event.visibleAccountIds || [])].sort(),
					payload: event.payload,
				}));
			const outbox = this.store._outbox.filter(entry => eventIds.includes(entry.eventId)).map(entry => entry.status);
			const command = this.store._semanticOperationCommands.get(commandId);
			const operation = this.store._semanticOperations.get(operationId);
			return {
				audit,
				events,
				outbox,
				receipt: {commandType: command.commandType, operationId: command.operationId, response: command.response, eventIds: command.eventIds},
				row: {version: operation.version, kind: operation.kind, status: operation.status, arguments: operation.arguments},
			};
		}
		const audit = (await this.pool.query(`SELECT action, target_type, details FROM hub.audit_entries WHERE target_id = $1 ORDER BY created_at, id`, [operationId])).rows
			.map(row => ({action: row.action, targetType: row.target_type, details: row.details}));
		const eventRows = (await this.pool.query(`
			SELECT id, event_type, aggregate_type, aggregate_revision, visibility, visible_account_ids, payload
			FROM hub.domain_events WHERE id = ANY($1::uuid[])
		`, [eventIds])).rows;
		const events = eventIds.map(id => eventRows.find(row => row.id === id)).map(row => ({
			type: row.event_type,
			aggregateType: row.aggregate_type,
			aggregateRevision: Number(row.aggregate_revision),
			visibility: row.visibility,
			visibleAccountIds: [...(row.visible_account_ids || [])].sort(),
			payload: row.payload,
		}));
		const outboxRows = (await this.pool.query(`SELECT event_id, status FROM hub.outbox_entries WHERE event_id = ANY($1::uuid[])`, [eventIds])).rows;
		const outbox = eventIds.map(id => outboxRows.find(row => row.event_id === id)).filter(Boolean).map(row => row.status);
		const command = (await this.pool.query(`
			SELECT command_type, operation_id, response, event_ids FROM hub.semantic_operation_commands WHERE command_id = $1
		`, [commandId])).rows[0];
		const operation = (await this.pool.query(`SELECT version, kind, status, arguments FROM hub.semantic_operations WHERE id = $1`, [operationId])).rows[0];
		return {
			audit,
			events,
			outbox,
			receipt: {commandType: command.command_type, operationId: command.operation_id, response: command.response, eventIds: command.event_ids},
			row: {version: operation.version, kind: operation.kind, status: operation.status, arguments: operation.arguments},
		};
	}

	getLabels ({characterId, operationId, eventIds}) {
		return new Map([
			[this.dm.account.id, "<dm>"],
			[this.owner.account.id, "<owner>"],
			[this.peer.account.id, "<peer>"],
			[this.campaign.id, "<campaign>"],
			[characterId, "<character>"],
			[operationId, "<operation>"],
			...eventIds.map((id, index) => [id, `<event:${index}>`]),
		]);
	}
}

/**
 * Replaces identities with stable labels and drops wall-clock fields so two stores can be compared exactly.
 * Two pre-existing store differences that predate the counter pack and affect every direct kind are excluded:
 * PostgreSQL's direct response reports `appliedEventId: null` (memory reports the applied event), and the memory
 * store materializes a default `currency` object into character data.
 */
const PRE_EXISTING_DIVERGENT_KEYS = new Set(["appliedEventId", "currency"]);
function normalize (value, labels) {
	if (Array.isArray(value)) return value.map(item => normalize(item, labels));
	if (value && typeof value === "object") {
		return Object.fromEntries(Object.entries(value)
			.filter(([key]) => !/At$/.test(key) && !PRE_EXISTING_DIVERGENT_KEYS.has(key))
			.map(([key, item]) => [key, key === "visibleAccountIds" ? normalize(item, labels).sort() : normalize(item, labels)]));
	}
	if (typeof value === "string" && labels.has(value)) return labels.get(value);
	return value;
}

describePostgres("Campaign Hub counter-pack operations: Memory/PostgreSQL parity", () => {
	let pool;
	let memory;
	let postgres;

	beforeAll(async () => {
		pool = new Pool({connectionString: process.env.HUB_TEST_POSTGRES_URL, ssl: false, max: 4});
		const postgresStore = new PostgresHubStore({pool});
		await postgresStore.pCheckHealth();
		memory = await new StoreDriver({label: "memory", store: new MemoryHubStore()}).pInit();
		postgres = await new StoreDriver({label: "postgres", store: postgresStore, pool}).pInit();
	});

	afterAll(async () => {
		await pool?.end();
	});

	async function pRun (driver, kind, args, data = undefined) {
		const target = await driver.pCreateTarget(data);
		const before = await driver.pReadCharacter(target.id);
		const commandId = crypto.randomUUID();
		const operation = {kind, version: 2, arguments: args};
		const response = await driver.pAct({targetCharacterId: target.id, operation, commandId});
		const retry = await driver.pAct({targetCharacterId: target.id, operation, commandId});
		expect(retry).toEqual(response);
		const after = await driver.pReadCharacter(target.id);
		const operationId = response.operation.operationId;
		const footprint = await driver.pReadFootprint({operationId, eventIds: response.eventIds, commandId});
		const peerPage = await driver.store.pListVisibleEventPage({accountId: driver.peer.account.id, campaignId: driver.campaign.id, afterSequence: 0});
		const ownerPage = await driver.store.pListVisibleEventPage({accountId: driver.owner.account.id, campaignId: driver.campaign.id, afterSequence: 0});
		const appliedEvent = ownerPage.events.find(event => event.id === response.eventIds[0]);
		const peerRedaction = await driver.store.redactEventForViewer({event: appliedEvent, accountId: driver.peer.account.id, role: "player"});
		let protocol6Lease = null;
		try {
			await driver.store.pAcquireCharacterLease({accountId: driver.owner.account.id, sessionId: driver.owner.session.id, characterId: target.id, protocolVersion: "6"});
		} catch (error) {
			protocol6Lease = {code: error.code, status: error.status};
		}
		const labels = driver.getLabels({characterId: target.id, operationId, eventIds: response.eventIds});
		return {
			after: after.data,
			comparable: normalize({
				response,
				revisionDelta: after.revision - before.revision,
				data: after.data,
				...footprint,
				peerSeesKind: JSON.stringify(peerPage).includes(kind),
				ownerSeesKind: appliedEvent?.payload?.operation?.kind === kind,
				peerRedaction,
				protocol6Lease,
			}, labels),
		};
	}

	test.each(CASES)("applies %s %j with identical response, audit, event, outbox, receipt and revision", async (kind, args, fnRead, expected) => {
		const memoryResult = await pRun(memory, kind, args);
		const postgresResult = await pRun(postgres, kind, args);
		expect(fnRead(postgresResult.after)).toEqual(expected);
		expect(fnRead(memoryResult.after)).toEqual(expected);
		expect(postgresResult.comparable).toEqual(memoryResult.comparable);
		expect(postgresResult.comparable).toMatchObject({
			revisionDelta: 1,
			audit: [{action: "character.operation.applied", targetType: "semantic_operation", details: {kind, version: 2}}],
			receipt: {commandType: "create_direct", operationId: "<operation>"},
			row: {version: 2, kind, status: "applied", arguments: args},
			peerSeesKind: false,
			ownerSeesKind: true,
			peerRedaction: null,
			protocol6Lease: {code: "PROTOCOL_UPDATE_REQUIRED", status: 426},
		});
		expect(postgresResult.comparable.events[0]).toMatchObject({type: "character.operation.applied", visibility: "explicit_accounts"});
		expect(postgresResult.comparable.events[0].visibleAccountIds).not.toContain("<peer>");
		expect(postgresResult.comparable.outbox).toHaveLength(postgresResult.comparable.events.length);
	});

	test.each([
		["raises the cap to Thelemar's 10 from the campaign overlay alone", {system: "thelemar", isTgttEnabled: true}, {}, 9],
		["lowers a personal Thelemar cap to 6 when the campaign overlay turns TGTT off", {system: "2024", isTgttEnabled: false}, {settings: {exhaustionRules: "thelemar", enableTgtt: true}}, 6],
	])("exhaustion.adjust %s, identically", async (_label, rules, overrides, expected) => {
		const results = [];
		for (const [label, store, driverPool] of [["memory", new MemoryHubStore(), null], ["postgres", new PostgresHubStore({pool}), pool]]) {
			const driver = await new StoreDriver({label: `${label} overlay`, store, pool: driverPool}).pInit();
			await driver.pActivateRules(rules);
			results.push(await pRun(driver, "exhaustion.adjust", {delta: 4}, makeCounterData({exhaustion: 5, ...overrides})));
		}
		const [memoryResult, postgresResult] = results;
		expect(memoryResult.after.exhaustion).toBe(expected);
		expect(postgresResult.after.exhaustion).toBe(expected);
		expect(postgresResult.after.settings).toEqual(overrides.settings);
		expect(postgresResult.comparable).toEqual(memoryResult.comparable);
	});

	test.each(FAILURES)("refuses %s %j identically without any write", async (kind, args, expected) => {
		for (const driver of [memory, postgres]) {
			const target = await driver.pCreateTarget();
			const before = await driver.pReadCharacter(target.id);
			await expect(driver.pAct({targetCharacterId: target.id, operation: {kind, version: 2, arguments: args}})).rejects.toMatchObject(expected);
			expect(await driver.pReadCharacter(target.id)).toEqual(before);
			await expect(driver.store.pAcquireCharacterLease({
				accountId: driver.owner.account.id,
				sessionId: driver.owner.session.id,
				characterId: target.id,
				protocolVersion: "6",
			})).resolves.toBeTruthy();
		}
	});

	test("refuses a player-owned counter command identically", async () => {
		for (const driver of [memory, postgres]) {
			const target = await driver.pCreateTarget();
			await expect(driver.pAct({targetCharacterId: target.id, actor: driver.owner, operation: {kind: "inspiration.set", version: 2, arguments: {value: true}}}))
				.rejects.toMatchObject({code: "OPERATION_FORBIDDEN", status: 403});
		}
	});

	test("enforces each counter kind's exact persisted argument shape in the 0016 CHECK", async () => {
		const target = await postgres.pCreateTarget();
		let revision = 730000;
		const pInsert = ({kind, args, version = 2, status = "applied"}) => pool.query(`
			INSERT INTO hub.semantic_operations (
				id, campaign_id, target_character_id, status, version, kind, arguments, resulting_character_revision
			) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)
		`, [crypto.randomUUID(), postgres.campaign.id, target.id, status, version, kind, JSON.stringify(args), ++revision]);
		const accepted = [
			["hp.temp_set", {amount: 0}],
			["hp.temp_set", {amount: 200}],
			["inspiration.set", {value: true}],
			["inspiration.set", {value: false}],
			["exhaustion.adjust", {delta: -10}],
			["exhaustion.adjust", {delta: 10}],
			["exhaustion.adjust", {delta: -1}],
			["resource.spend", {binding: {kind: "feature_use", id: "res-1"}, amount: 1}],
			["resource.restore", {binding: {kind: "item_charge", id: "x".repeat(200)}, amount: 100}],
			["pact_slot.spend", {amount: 1}],
			["pact_slot.restore", {amount: 4}],
			["hit_dice.spend", {die: "d6", amount: 1}],
			["hit_dice.restore", {die: "d12", amount: 20}],
			["death_save.set", {successes: 0, failures: 3}],
			["death_save.set", {successes: 3, failures: 0}],
		];
		for (const [kind, args] of accepted) {
			const result = await pInsert({kind, args}).then(() => "accepted", error => error.code);
			expect({kind, args, result}).toEqual({kind, args, result: "accepted"});
		}
		const rejected = [
			["hp.temp_set", {amount: -1}],
			["hp.temp_set", {amount: 201}],
			["hp.temp_set", {amount: 2.5}],
			["hp.temp_set", {amount: "5"}],
			["hp.temp_set", {amount: 5, extra: 1}],
			["hp.temp_set", {}],
			["inspiration.set", {value: "true"}],
			["inspiration.set", {value: 1}],
			["inspiration.set", {value: true, extra: 1}],
			["exhaustion.adjust", {delta: 0}],
			["exhaustion.adjust", {delta: 11}],
			["exhaustion.adjust", {delta: -11}],
			["exhaustion.adjust", {delta: 1.5}],
			["exhaustion.adjust", {delta: "1"}],
			["resource.spend", {binding: {kind: "feature_use", id: "res-1"}, amount: 0}],
			["resource.spend", {binding: {kind: "feature_use", id: "res-1"}, amount: 101}],
			["resource.spend", {binding: {kind: "spell_slot", id: "res-1"}, amount: 1}],
			["resource.spend", {binding: {kind: "feature_use", id: ""}, amount: 1}],
			["resource.spend", {binding: {kind: "feature_use", id: " res-1"}, amount: 1}],
			["resource.spend", {binding: {kind: "feature_use", id: "x".repeat(201)}, amount: 1}],
			["resource.spend", {binding: {kind: "feature_use", id: "bad\u0001id"}, amount: 1}],
			["resource.spend", {binding: {kind: "feature_use", id: 7}, amount: 1}],
			["resource.spend", {binding: {kind: "feature_use", id: "res-1", extra: 1}, amount: 1}],
			["resource.restore", {binding: {kind: "feature_use", id: "res-1"}}],
			["resource.restore", {binding: "feature_use:res-1", amount: 1}],
			["pact_slot.spend", {amount: 0}],
			["pact_slot.spend", {amount: 5}],
			["pact_slot.restore", {amount: 1, level: 3}],
			["hit_dice.spend", {die: "d4", amount: 1}],
			["hit_dice.spend", {die: "d8", amount: 0}],
			["hit_dice.restore", {die: "d8", amount: 21}],
			["hit_dice.restore", {die: "d8"}],
			["death_save.set", {successes: 4, failures: 0}],
			["death_save.set", {successes: 0, failures: -1}],
			["death_save.set", {successes: 1}],
			["death_save.set", {successes: 1, failures: 1, stable: true}],
			["counter.unknown", {amount: 1}],
		];
		for (const [kind, args] of rejected) {
			const result = await pInsert({kind, args}).then(() => "accepted", error => error.code);
			expect({kind, args, result}).toEqual({kind, args, result: "23514"});
		}
		for (const [kind, args] of accepted) {
			for (const variant of [{version: 1}, {status: "proposed"}]) {
				const result = await pInsert({kind, args, ...variant}).then(() => "accepted", error => error.code);
				expect({kind, variant, result}).toEqual({kind, variant, result: "23514"});
			}
		}
	});
});
