import crypto from "node:crypto";
import pg from "pg";

import {MemoryHubStore} from "../../../server/src/memory-hub-store.js";
import {PostgresHubStore} from "../../../server/src/postgres-hub-store.js";
import {getCampaignBrewHash, validateCampaignBrewBundle} from "../../../server/src/campaign-content.js";

const {Pool} = pg;
const describePostgres = process.env.HUB_TEST_POSTGRES_URL ? describe : describe.skip;

function command (key, requestHash = `hash:${key}`) {
	return {key, requestHash};
}

function getBrewDocs (source, {spells = 1} = {}) {
	return [{
		head: {filename: `${source}.json`},
		body: {
			_meta: {sources: [{json: source, abbreviation: source, full: `${source} Campaign`}]},
			spell: Array.from({length: spells}, (_, ix) => ({name: `${source} Spark ${ix + 1}`, source, level: 1, entries: ["Safe."]})),
			race: [{name: `${source} Folk`, source, size: ["M"], speed: 30, entries: ["Safe."]}],
		},
	}];
}

function normalizeDynamicValues (value) {
	const replacements = new Map();
	let uuidIx = 0;
	const visit = input => {
		if (Array.isArray(input)) return input.map(visit);
		if (input && typeof input === "object") {
			return Object.fromEntries(Object.entries(input).map(([key, child]) => [key, visit(child)]));
		}
		if (typeof input !== "string") return input;
		if (/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input)) {
			if (!replacements.has(input)) replacements.set(input, `<uuid:${++uuidIx}>`);
			return replacements.get(input);
		}
		if (/^\d{4}-\d{2}-\d{2}T/.test(input)) return "<timestamp>";
		return input;
	};
	return visit(structuredClone(value));
}

async function pGetError (promise) {
	try {
		await promise;
		return null;
	} catch (error) {
		return {code: error?.code || null, status: error?.status ?? null, details: error?.details ?? null};
	}
}

async function pRunScenario (store, label) {
	const pAccount = displayName => store.pUpsertOAuthAccount({provider: "test", providerSubject: `${label}-${displayName}-${crypto.randomUUID()}`, displayName});
	const dm = await pAccount("Dungeon Master");
	const player = await pAccount("Player");
	const outsider = await pAccount("Outsider");
	const campaign = (await store.pCreateCampaign({accountId: dm.id, name: `${label} brew management`, idempotencyKey: command(`${label}:campaign`)})).campaign;
	const tokenHash = crypto.randomBytes(32).toString("hex");
	await store.pCreateInvite({
		accountId: dm.id,
		campaignId: campaign.id,
		role: "player",
		tokenHash,
		expiresAt: new Date(Date.now() + 60_000),
		maxUses: 1,
		idempotencyKey: command(`${label}:invite`),
	});
	await store.pRedeemInvite({accountId: player.id, tokenHash, idempotencyKey: command(`${label}:redeem`)});

	const pPublish = async (source, suffix, {isActivate = true, spells = 1} = {}) => {
		const brewDocs = getBrewDocs(source, {spells});
		const {brewBundle} = await store.pCreateBrewBundleVersion({
			accountId: dm.id,
			campaignId: campaign.id,
			contentHash: getCampaignBrewHash(brewDocs),
			content: brewDocs,
			manifest: validateCampaignBrewBundle(brewDocs),
			idempotencyKey: command(`${label}:create:${suffix}`),
		});
		if (isActivate) {
			await store.pActivateBrewBundleVersion({accountId: dm.id, campaignId: campaign.id, brewBundleId: brewBundle.id, idempotencyKey: command(`${label}:activate:${suffix}`)});
		}
		return brewBundle;
	};
	const pCreateCharacter = suffix => store.pCreateCharacter({
		accountId: player.id,
		campaignId: campaign.id,
		data: {name: suffix, race: {name: "CMP Folk", source: "CMP"}},
		schemaVersion: 1,
		clientImportId: `${label}:${suffix}`,
		idempotencyKey: command(`${label}:character:${suffix}`),
	});

	const first = await pPublish("CMP", "first", {spells: 2});
	await pPublish("NEXT", "second", {isActivate: false});
	const admitted = (await pCreateCharacter("before-removal")).character;
	const managed = await store.pListBrewBundleVersions({accountId: dm.id, campaignId: campaign.id});
	const playerView = await store.pListBrewBundleVersions({accountId: player.id, campaignId: campaign.id});
	const outsiderError = await pGetError(store.pListBrewBundleVersions({accountId: outsider.id, campaignId: campaign.id}));
	const forbidden = await pGetError(store.pDeactivateBrewBundle({
		accountId: player.id,
		campaignId: campaign.id,
		expectedBrewBundleVersionId: first.id,
		idempotencyKey: command(`${label}:remove:player`),
	}));
	const stale = await pGetError(store.pDeactivateBrewBundle({
		accountId: dm.id,
		campaignId: campaign.id,
		expectedBrewBundleVersionId: crypto.randomUUID(),
		idempotencyKey: command(`${label}:remove:stale`),
	}));
	const removed = await store.pDeactivateBrewBundle({accountId: dm.id, campaignId: campaign.id, expectedBrewBundleVersionId: first.id, idempotencyKey: command(`${label}:remove`)});
	const replay = await store.pDeactivateBrewBundle({accountId: dm.id, campaignId: campaign.id, expectedBrewBundleVersionId: first.id, idempotencyKey: command(`${label}:remove`)});
	const reused = await pGetError(store.pDeactivateBrewBundle({accountId: dm.id, campaignId: campaign.id, expectedBrewBundleVersionId: first.id, idempotencyKey: command(`${label}:remove`, "other-body")}));
	const alreadyRemoved = await pGetError(store.pDeactivateBrewBundle({
		accountId: dm.id,
		campaignId: campaign.id,
		expectedBrewBundleVersionId: first.id,
		idempotencyKey: command(`${label}:remove:again`),
	}));
	const contextAfterRemoval = await store.pGetCampaignContext({accountId: player.id, campaignId: campaign.id});
	const managedAfterRemoval = await store.pListBrewBundleVersions({accountId: dm.id, campaignId: campaign.id});
	const playerAfterRemoval = await store.pListBrewBundleVersions({accountId: player.id, campaignId: campaign.id});
	const rejectedCreate = await pGetError(pCreateCharacter("after-removal"));
	const existing = await store.pGetCharacter({accountId: player.id, characterId: admitted.id});
	await store.pActivateBrewBundleVersion({accountId: dm.id, campaignId: campaign.id, brewBundleId: first.id, idempotencyKey: command(`${label}:reactivate`)});
	const readmitted = (await pCreateCharacter("after-reactivation")).character;

	return {
		dm,
		campaign,
		first,
		results: {
			managed,
			playerView,
			outsiderError,
			forbidden,
			stale,
			removed,
			replay,
			reused,
			alreadyRemoved,
			contextBrewBundle: contextAfterRemoval.brewBundle,
			managedAfterRemoval,
			playerAfterRemoval,
			rejectedCode: rejectedCreate?.code,
			existing: {race: existing.character.data.race, revision: existing.character.revision},
			readmittedRace: readmitted.data.race,
		},
	};
}

function getMemoryEvidence (store, campaignId) {
	return {
		audit: store._audit
			.filter(entry => entry.campaignId === campaignId && entry.action.startsWith("brew."))
			.map(entry => ({action: entry.action, targetType: entry.targetType, targetId: entry.targetId})),
		events: store._events
			.filter(event => event.campaignId === campaignId && event.type.startsWith("brew."))
			.map(event => ({type: event.type, aggregateType: event.aggregateType, aggregateId: event.aggregateId, visibility: event.visibility, payload: event.payload})),
		outboxEvents: store._outbox
			.filter(entry => entry.campaignId === campaignId)
			.map(entry => store._events.find(event => event.id === entry.eventId)?.type)
			.filter(type => type === "brew.deactivated").length,
	};
}

async function pGetPostgresEvidence (pool, campaignId) {
	const [audit, events, outbox] = await Promise.all([
		pool.query(`SELECT action, target_type, target_id FROM hub.audit_entries WHERE campaign_id = $1 AND action LIKE 'brew.%' ORDER BY created_at, id`, [campaignId]),
		pool.query(`SELECT event_type, aggregate_type, aggregate_id, visibility, payload FROM hub.domain_events WHERE campaign_id = $1 AND event_type LIKE 'brew.%' ORDER BY sequence`, [campaignId]),
		pool.query(`
			SELECT count(*)::integer AS count
			FROM hub.outbox_entries o
			JOIN hub.domain_events e ON e.id = o.event_id
			WHERE o.campaign_id = $1 AND e.event_type = 'brew.deactivated'
		`, [campaignId]),
	]);
	return {
		audit: audit.rows.map(row => ({action: row.action, targetType: row.target_type, targetId: row.target_id})),
		events: events.rows.map(row => ({type: row.event_type, aggregateType: row.aggregate_type, aggregateId: row.aggregate_id, visibility: row.visibility, payload: row.payload})),
		outboxEvents: outbox.rows[0].count,
	};
}

describePostgres("Campaign brew management PostgreSQL parity", () => {
	let pool;

	beforeAll(async () => {
		pool = new Pool({connectionString: process.env.HUB_TEST_POSTGRES_URL, ssl: false, max: 4});
	});

	afterAll(async () => pool.end());

	it("matches memory listing, removal, receipts, enforcement, audit, event, and outbox behavior", async () => {
		const memoryStore = new MemoryHubStore();
		const postgresStore = new PostgresHubStore({pool});
		await postgresStore.pCheckHealth();
		const memory = await pRunScenario(memoryStore, "memory");
		const postgres = await pRunScenario(postgresStore, "postgres");

		expect(normalizeDynamicValues(postgres.results)).toEqual(normalizeDynamicValues(memory.results));
		expect(postgres.results.managed.versions.map(version => [version.version, version.isActive])).toEqual([[2, false], [1, true]]);
		expect(postgres.results.managed.versions[1].createdBy).toEqual({displayName: "Dungeon Master"});
		expect(postgres.results.managed.versions[1].sources).toEqual([{source: "CMP", name: "CMP Campaign", entityCount: 3}]);
		expect(postgres.results.playerView.versions.map(version => version.version)).toEqual([1]);
		expect(postgres.results.removed).toEqual(postgres.results.replay);
		expect(postgres.results.stale).toEqual(expect.objectContaining({code: "BREW_VERSION_STALE", status: 409}));
		expect(postgres.results.reused?.code).toBe("IDEMPOTENCY_KEY_REUSED");
		expect(postgres.results.alreadyRemoved).toEqual({code: "BREW_VERSION_STALE", status: 409, details: {activeBrewBundleVersionId: null}});
		expect(postgres.results.contextBrewBundle).toBeNull();
		expect(postgres.results.playerAfterRemoval.versions).toEqual([]);
		expect(postgres.results.rejectedCode).toBe("CONTENT_POLICY_VIOLATION");
		expect(JSON.stringify(postgres.results.managed)).not.toContain("Spark");

		const memoryEvidence = getMemoryEvidence(memoryStore, memory.campaign.id);
		const postgresEvidence = await pGetPostgresEvidence(pool, postgres.campaign.id);
		expect(normalizeDynamicValues(postgresEvidence)).toEqual(normalizeDynamicValues(memoryEvidence));
		expect(postgresEvidence.audit.map(entry => [entry.action, entry.targetType])).toEqual([
			["brew.created", "brew_bundle_version"],
			["brew.activated", "brew_bundle_version"],
			["brew.created", "brew_bundle_version"],
			["brew.deactivated", "brew_bundle_version"],
			["brew.activated", "brew_bundle_version"],
		]);
		expect(postgresEvidence.audit.filter(entry => entry.action !== "brew.created").map(entry => entry.targetId)).toEqual([postgres.first.id, postgres.first.id, postgres.first.id]);
		expect(postgresEvidence.events.find(event => event.type === "brew.activated")).toEqual(expect.objectContaining({aggregateType: "brew_bundle_version", aggregateId: postgres.first.id, payload: {version: 1}}));
		expect(postgresEvidence.outboxEvents).toBe(1);
	});

	it("serializes concurrent removals so exactly one commits its audit, event, and receipt", async () => {
		const store = new PostgresHubStore({pool});
		const {dm, campaign, first} = await pRunScenario(store, `concurrent-${crypto.randomUUID()}`);
		const getSideEffects = async () => (await pool.query(`
			SELECT
				(SELECT count(*)::int FROM hub.domain_events WHERE campaign_id = $1) AS events,
				(SELECT count(*)::int FROM hub.audit_entries WHERE campaign_id = $1) AS audits,
				(SELECT count(*)::int FROM hub.command_receipts WHERE actor_account_id = $2) AS receipts,
				(SELECT active_brew_bundle_version_id FROM hub.campaigns WHERE id = $1) AS active_brew_bundle_version_id
		`, [campaign.id, dm.id])).rows[0];
		const before = await getSideEffects();
		expect(before.active_brew_bundle_version_id).toBe(first.id);

		const outcomes = await Promise.allSettled([
			store.pDeactivateBrewBundle({accountId: dm.id, campaignId: campaign.id, expectedBrewBundleVersionId: first.id, idempotencyKey: command("concurrent-a")}),
			store.pDeactivateBrewBundle({accountId: dm.id, campaignId: campaign.id, expectedBrewBundleVersionId: first.id, idempotencyKey: command("concurrent-b")}),
		]);
		expect(outcomes.filter(outcome => outcome.status === "fulfilled")).toHaveLength(1);
		expect(outcomes.find(outcome => outcome.status === "rejected").reason).toEqual(expect.objectContaining({code: "BREW_VERSION_STALE", details: {activeBrewBundleVersionId: null}}));
		const after = await getSideEffects();
		expect(after).toEqual({...before, events: before.events + 1, audits: before.audits + 1, receipts: before.receipts + 1, active_brew_bundle_version_id: null});
	});
});
