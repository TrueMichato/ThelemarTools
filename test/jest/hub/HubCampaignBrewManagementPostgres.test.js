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
			const {activeBrewBundleVersionId} = await store.pListBrewBundleVersions({accountId: dm.id, campaignId: campaign.id});
			await store.pActivateBrewBundleVersion({
				accountId: dm.id,
				campaignId: campaign.id,
				brewBundleId: brewBundle.id,
				expectedActiveBrewBundleVersionId: activeBrewBundleVersionId,
				idempotencyKey: command(`${label}:activate:${suffix}`),
			});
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
	await store.pActivateBrewBundleVersion({accountId: dm.id, campaignId: campaign.id, brewBundleId: first.id, expectedActiveBrewBundleVersionId: null, idempotencyKey: command(`${label}:reactivate`)});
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

async function pRunActivationScenario (store, label) {
	const pAccount = displayName => store.pUpsertOAuthAccount({provider: "test", providerSubject: `${label}-${displayName}-${crypto.randomUUID()}`, displayName});
	const dm = await pAccount("Dungeon Master");
	const coDm = await pAccount("Co-DM");
	const campaign = (await store.pCreateCampaign({accountId: dm.id, name: `${label} brew activation`, idempotencyKey: command(`${label}:campaign`)})).campaign;
	const tokenHash = crypto.randomBytes(32).toString("hex");
	await store.pCreateInvite({
		accountId: dm.id,
		campaignId: campaign.id,
		role: "co_dm",
		tokenHash,
		expiresAt: new Date(Date.now() + 60_000),
		maxUses: 1,
		idempotencyKey: command(`${label}:invite`),
	});
	await store.pRedeemInvite({accountId: coDm.id, tokenHash, idempotencyKey: command(`${label}:redeem`)});
	const coDmMembershipId = (await store.pListMembers({accountId: dm.id, campaignId: campaign.id})).find(member => member.accountId === coDm.id).id;
	const pSetCoDmRole = (role, suffix) => store.pChangeMemberRole({accountId: dm.id, campaignId: campaign.id, membershipId: coDmMembershipId, role, idempotencyKey: command(`${label}:role:${suffix}`)});

	const pCreate = (accountId, source, key) => {
		const brewDocs = getBrewDocs(source);
		return store.pCreateBrewBundleVersion({
			accountId,
			campaignId: campaign.id,
			contentHash: getCampaignBrewHash(brewDocs),
			content: brewDocs,
			manifest: validateCampaignBrewBundle(brewDocs),
			idempotencyKey: command(`${label}:${key}`),
		});
	};
	const pActivate = (accountId, brewBundleId, expectedActiveBrewBundleVersionId, key) => store.pActivateBrewBundleVersion({
		accountId,
		campaignId: campaign.id,
		brewBundleId,
		expectedActiveBrewBundleVersionId,
		idempotencyKey: command(`${label}:${key}`),
	});
	const pDeactivate = (accountId, expectedBrewBundleVersionId, key) => store.pDeactivateBrewBundle({
		accountId,
		campaignId: campaign.id,
		expectedBrewBundleVersionId,
		idempotencyKey: command(`${label}:${key}`),
	});
	const pGetActive = async () => (await store.pListBrewBundleVersions({accountId: dm.id, campaignId: campaign.id})).activeBrewBundleVersionId;

	const base = (await pCreate(dm.id, "CMP", "create:base")).brewBundle;
	const coDmVersion = (await pCreate(coDm.id, "COD", "create:co-dm")).brewBundle;
	const dmVersion = (await pCreate(dm.id, "DMV", "create:dm")).brewBundle;
	const staleFromNothing = await pGetError(pActivate(dm.id, base.id, crypto.randomUUID(), "activate:stale-nothing"));
	const firstActivation = await pActivate(dm.id, base.id, null, "activate:base");
	const staleNull = await pGetError(pActivate(dm.id, dmVersion.id, null, "activate:stale-null"));
	const staleMissing = await pGetError(pActivate(dm.id, dmVersion.id, undefined, "activate:stale-missing"));
	// Both managers composed against `base`; the co-DM commits first.
	const coDmActivation = await pActivate(coDm.id, coDmVersion.id, base.id, "activate:co-dm");
	const dmStale = await pGetError(pActivate(dm.id, dmVersion.id, base.id, "activate:dm-stale"));
	const activeAfterInterleave = await pGetActive();
	// An exact retry keeps its historical outcome after the active version moved.
	await pActivate(dm.id, base.id, coDmVersion.id, "activate:back-to-base");
	const coDmRetry = await pActivate(coDm.id, coDmVersion.id, base.id, "activate:co-dm");
	const activeAfterRetry = await pGetActive();
	const coDmRemove = await pDeactivate(coDm.id, base.id, "remove:co-dm");
	const coDmCreateReplay = await pCreate(coDm.id, "COD", "create:co-dm");

	await pSetCoDmRole("player", "demote");
	const demoted = await Promise.all([
		pGetError(pCreate(coDm.id, "COD", "create:co-dm")),
		pGetError(pActivate(coDm.id, coDmVersion.id, base.id, "activate:co-dm")),
		pGetError(pDeactivate(coDm.id, base.id, "remove:co-dm")),
		pGetError(pCreate(coDm.id, "FRESH", "create:fresh")),
		pGetError(pActivate(coDm.id, coDmVersion.id, null, "activate:fresh")),
		pGetError(pDeactivate(coDm.id, base.id, "remove:fresh")),
	]);
	await pSetCoDmRole("co_dm", "restore");
	const restored = await Promise.all([
		pCreate(coDm.id, "COD", "create:co-dm"),
		pActivate(coDm.id, coDmVersion.id, base.id, "activate:co-dm"),
		pDeactivate(coDm.id, base.id, "remove:co-dm"),
	]);
	await store.pRemoveMember({accountId: dm.id, campaignId: campaign.id, membershipId: coDmMembershipId, idempotencyKey: command(`${label}:remove-member`)});
	const removed = await Promise.all([
		pGetError(pCreate(coDm.id, "COD", "create:co-dm")),
		pGetError(pActivate(coDm.id, coDmVersion.id, base.id, "activate:co-dm")),
		pGetError(pDeactivate(coDm.id, base.id, "remove:co-dm")),
	]);

	return {
		dm,
		coDm,
		campaign,
		base,
		coDmVersion,
		dmVersion,
		results: {
			staleFromNothing,
			firstActivation,
			staleNull,
			staleMissing,
			coDmActivation,
			dmStale,
			activeAfterInterleave,
			coDmRetry,
			activeAfterRetry,
			coDmRemove,
			coDmCreateReplay,
			demoted,
			restored,
			removed,
			activeAtEnd: await pGetActive(),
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

	it("matches memory stale-safe activation and current-authority replay, without side effects on rejection", async () => {
		const memoryStore = new MemoryHubStore();
		const postgresStore = new PostgresHubStore({pool});
		const memory = await pRunActivationScenario(memoryStore, "memory-activation");
		const postgres = await pRunActivationScenario(postgresStore, `postgres-activation-${crypto.randomUUID()}`);

		const {base, coDmVersion, results} = postgres;
		expect(results.staleFromNothing).toEqual({code: "BREW_VERSION_STALE", status: 409, details: {activeBrewBundleVersionId: null}});
		expect(results.staleNull).toEqual({code: "BREW_VERSION_STALE", status: 409, details: {activeBrewBundleVersionId: base.id}});
		expect(results.staleMissing).toEqual(results.staleNull);
		expect(results.dmStale).toEqual({code: "BREW_VERSION_STALE", status: 409, details: {activeBrewBundleVersionId: coDmVersion.id}});
		expect(results.activeAfterInterleave).toBe(coDmVersion.id);
		expect(results.coDmRetry).toEqual(results.coDmActivation);
		expect(results.activeAfterRetry).toBe(base.id);
		const forbidden = {code: "FORBIDDEN", status: 403, details: null};
		const notFound = {code: "CAMPAIGN_NOT_FOUND", status: 404, details: null};
		expect(results.demoted).toEqual([forbidden, forbidden, forbidden, forbidden, forbidden, forbidden]);
		expect(results.restored).toEqual([results.coDmCreateReplay, results.coDmActivation, results.coDmRemove]);
		expect(results.removed).toEqual([notFound, notFound, notFound]);
		// Memory includes the pre-existing `createdAt` on activation results; PostgreSQL never has, so compare without it.
		const omitCreatedAt = value => JSON.parse(JSON.stringify(value, (key, child) => key === "createdAt" ? undefined : child));
		expect(normalizeDynamicValues(omitCreatedAt(postgres.results))).toEqual(normalizeDynamicValues(omitCreatedAt(memory.results)));

		const memoryEvidence = getMemoryEvidence(memoryStore, memory.campaign.id);
		const postgresEvidence = await pGetPostgresEvidence(pool, postgres.campaign.id);
		expect(normalizeDynamicValues(postgresEvidence)).toEqual(normalizeDynamicValues(memoryEvidence));
		expect(postgresEvidence.audit.map(entry => entry.action)).toEqual([
			"brew.created",
			"brew.created",
			"brew.created",
			"brew.activated",
			"brew.activated",
			"brew.activated",
			"brew.deactivated",
		]);
	});

	it("serializes concurrent activations from the same view so exactly one commits", async () => {
		const store = new PostgresHubStore({pool});
		const {dm, coDm, campaign, dmVersion, coDmVersion} = await pRunActivationScenario(store, `concurrent-activate-${crypto.randomUUID()}`);
		// The scenario ends with the co-DM removed and no active homebrew; re-admit them as a co-DM.
		const tokenHash = crypto.randomBytes(32).toString("hex");
		await store.pCreateInvite({accountId: dm.id, campaignId: campaign.id, role: "co_dm", tokenHash, expiresAt: new Date(Date.now() + 60_000), maxUses: 1, idempotencyKey: command(`${campaign.id}:reinvite`)});
		await store.pRedeemInvite({accountId: coDm.id, tokenHash, idempotencyKey: command(`${campaign.id}:reredeem`)});
		const getSideEffects = async () => (await pool.query(`
			SELECT
				(SELECT count(*)::int FROM hub.domain_events WHERE campaign_id = $1) AS events,
				(SELECT count(*)::int FROM hub.audit_entries WHERE campaign_id = $1) AS audits,
				(SELECT count(*)::int FROM hub.command_receipts WHERE actor_account_id = ANY($2::uuid[])) AS receipts,
				(SELECT active_brew_bundle_version_id FROM hub.campaigns WHERE id = $1) AS active_brew_bundle_version_id
		`, [campaign.id, [dm.id, coDm.id]])).rows[0];
		const before = await getSideEffects();
		expect(before.active_brew_bundle_version_id).toBeNull();

		const outcomes = await Promise.allSettled([
			store.pActivateBrewBundleVersion({accountId: dm.id, campaignId: campaign.id, brewBundleId: dmVersion.id, expectedActiveBrewBundleVersionId: null, idempotencyKey: command(`${campaign.id}:race-dm`)}),
			store.pActivateBrewBundleVersion({accountId: coDm.id, campaignId: campaign.id, brewBundleId: coDmVersion.id, expectedActiveBrewBundleVersionId: null, idempotencyKey: command(`${campaign.id}:race-co-dm`)}),
		]);
		const fulfilled = outcomes.filter(outcome => outcome.status === "fulfilled");
		expect(fulfilled).toHaveLength(1);
		const winnerId = fulfilled[0].value.brewBundle.id;
		expect(outcomes.find(outcome => outcome.status === "rejected").reason).toEqual(expect.objectContaining({code: "BREW_VERSION_STALE", details: {activeBrewBundleVersionId: winnerId}}));
		const after = await getSideEffects();
		expect(after).toEqual({...before, events: before.events + 1, audits: before.audits + 1, receipts: before.receipts + 1, active_brew_bundle_version_id: winnerId});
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
