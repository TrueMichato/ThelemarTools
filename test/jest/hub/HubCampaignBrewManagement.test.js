import crypto from "node:crypto";

import {getCampaignBrewSourceSummary} from "../../../js/hub/hub-brew-summary.js";
import {createHubApp} from "../../../server/src/app.js";
import {getCampaignBrewHash, validateCampaignBrewBundle} from "../../../server/src/campaign-content.js";
import {MemoryHubStore} from "../../../server/src/memory-hub-store.js";

const APP_ORIGIN = "https://tools.example";

function getBrewDocs (source, {full = `${source} Campaign`, spells = 1} = {}) {
	return [{
		head: {filename: `${source}.json`},
		body: {
			_meta: {sources: [{json: source, abbreviation: source, full}]},
			spell: Array.from({length: spells}, (_, ix) => ({name: `${source} Spark ${ix + 1}`, source, level: 1, entries: ["Safe."]})),
			race: [{name: `${source} Folk`, source, size: ["M"], speed: 30, entries: ["Safe."]}],
		},
	}];
}

async function pPublish (store, {accountId, campaignId, brewDocs, isActivate = true}) {
	const {brewBundle} = await store.pCreateBrewBundleVersion({
		accountId,
		campaignId,
		contentHash: getCampaignBrewHash(brewDocs),
		content: brewDocs,
		manifest: validateCampaignBrewBundle(brewDocs),
		idempotencyKey: {key: crypto.randomUUID(), requestHash: crypto.randomUUID()},
	});
	if (isActivate) {
		await store.pActivateBrewBundleVersion({
			accountId,
			campaignId,
			brewBundleId: brewBundle.id,
			expectedActiveBrewBundleVersionId: store._campaigns.get(campaignId).activeBrewBundleVersionId || null,
			idempotencyKey: {key: crypto.randomUUID(), requestHash: crypto.randomUUID()},
		});
	}
	return brewBundle;
}

async function pGetError (promise) {
	try {
		await promise;
		return null;
	} catch (error) {
		return {code: error?.code || null, status: error?.status ?? null, details: error?.details ?? null};
	}
}

describe("Campaign brew source summary", () => {
	it("names declared sources and counts entities per source case-insensitively", () => {
		expect(getCampaignBrewSourceSummary([
			...getBrewDocs("CMP", {spells: 2}),
			{head: {}, body: {_meta: {sources: [{json: "OTHER"}]}, feat: [{name: "Loose", source: "cmp"}, {name: "Undeclared", source: "XTRA"}], _test: [{source: "CMP"}]}},
		])).toEqual([
			{source: "CMP", name: "CMP Campaign", entityCount: 4},
			{source: "OTHER", name: null, entityCount: 0},
			{source: "XTRA", name: null, entityCount: 1},
		]);
	});
});

describe("Memory campaign brew management", () => {
	let store;
	let dm;
	let player;
	let spectator;
	let outsider;
	let campaign;

	async function pJoin (account, role) {
		const tokenHash = crypto.createHash("sha256").update(crypto.randomUUID()).digest("hex");
		await store.pCreateInvite({
			accountId: dm.id,
			campaignId: campaign.id,
			role,
			tokenHash,
			expiresAt: new Date(Date.now() + 60_000),
			maxUses: 1,
			idempotencyKey: crypto.randomUUID(),
		});
		await store.pRedeemInvite({accountId: account.id, tokenHash, idempotencyKey: crypto.randomUUID()});
	}

	beforeEach(async () => {
		store = new MemoryHubStore();
		const pAccount = displayName => store.pUpsertOAuthAccount({provider: "test", providerSubject: crypto.randomUUID(), displayName});
		dm = await pAccount("Dungeon Master");
		player = await pAccount("Player");
		spectator = await pAccount("Spectator");
		outsider = await pAccount("Outsider");
		campaign = (await store.pCreateCampaign({accountId: dm.id, name: "Brew management", idempotencyKey: crypto.randomUUID()})).campaign;
		await pJoin(player, "player");
		await pJoin(spectator, "spectator");
	});

	it("lists every version to managers and only the active version to players, without content", async () => {
		const first = await pPublish(store, {accountId: dm.id, campaignId: campaign.id, brewDocs: getBrewDocs("CMP", {spells: 2})});
		const second = await pPublish(store, {accountId: dm.id, campaignId: campaign.id, brewDocs: getBrewDocs("NEXT"), isActivate: false});

		const managed = await store.pListBrewBundleVersions({accountId: dm.id, campaignId: campaign.id});
		expect(managed).toEqual({
			campaignId: campaign.id,
			activeBrewBundleVersionId: first.id,
			canManage: true,
			versions: [
				expect.objectContaining({id: second.id, version: 2, isActive: false, documentCount: 1, sources: [{source: "NEXT", name: "NEXT Campaign", entityCount: 2}]}),
				expect.objectContaining({id: first.id, version: 1, isActive: true, documentCount: 1, sources: [{source: "CMP", name: "CMP Campaign", entityCount: 3}]}),
			],
		});
		expect(managed.versions[1]).toEqual({
			id: first.id,
			version: 1,
			contentHash: first.contentHash,
			createdAt: first.createdAt,
			createdBy: {displayName: "Dungeon Master"},
			documentCount: 1,
			sources: [{source: "CMP", name: "CMP Campaign", entityCount: 3}],
			isActive: true,
		});
		expect(JSON.stringify(managed)).not.toContain("Spark");

		for (const viewer of [player, spectator]) {
			const visible = await store.pListBrewBundleVersions({accountId: viewer.id, campaignId: campaign.id});
			expect(visible.canManage).toBe(false);
			expect(visible.versions.map(it => it.id)).toEqual([first.id]);
			expect(JSON.stringify(visible)).not.toContain("NEXT");
		}
		await expect(store.pListBrewBundleVersions({accountId: outsider.id, campaignId: campaign.id}))
			.rejects.toEqual(expect.objectContaining({code: "CAMPAIGN_NOT_FOUND", status: 404}));
	});

	it("removes the active bundle with audit, event, and an exact receipt, and fences stale removals", async () => {
		const first = await pPublish(store, {accountId: dm.id, campaignId: campaign.id, brewDocs: getBrewDocs("CMP")});
		const idempotencyKey = {key: "remove-1", requestHash: "hash-1"};
		const eventsBefore = store._events.length;

		await expect(store.pDeactivateBrewBundle({
			accountId: player.id,
			campaignId: campaign.id,
			expectedBrewBundleVersionId: first.id,
			idempotencyKey: {key: "remove-player", requestHash: "hash"},
		})).rejects.toEqual(expect.objectContaining({code: "FORBIDDEN", status: 403}));
		await expect(store.pDeactivateBrewBundle({
			accountId: dm.id,
			campaignId: campaign.id,
			expectedBrewBundleVersionId: crypto.randomUUID(),
			idempotencyKey: {key: "remove-stale", requestHash: "hash"},
		})).rejects.toEqual(expect.objectContaining({code: "BREW_VERSION_STALE", status: 409, details: {activeBrewBundleVersionId: first.id}}));
		expect(store._events).toHaveLength(eventsBefore);

		const removed = await store.pDeactivateBrewBundle({accountId: dm.id, campaignId: campaign.id, expectedBrewBundleVersionId: first.id, idempotencyKey});
		expect(removed).toEqual({brewBundle: null, deactivatedBrewBundleId: first.id, version: 1});
		expect(store._campaigns.get(campaign.id).activeBrewBundleVersionId).toBeNull();
		expect((await store.pGetCampaignContext({accountId: player.id, campaignId: campaign.id})).brewBundle).toBeNull();
		expect(store._audit.at(-1)).toEqual(expect.objectContaining({action: "brew.deactivated", targetType: "brew_bundle_version", targetId: first.id}));
		expect(store._events.at(-1)).toEqual(expect.objectContaining({type: "brew.deactivated", aggregateType: "brew_bundle_version", aggregateId: first.id, payload: {version: 1}}));
		expect(store._events).toHaveLength(eventsBefore + 1);
		expect(store._brewVersions.has(first.id)).toBe(true);

		expect(await store.pDeactivateBrewBundle({accountId: dm.id, campaignId: campaign.id, expectedBrewBundleVersionId: first.id, idempotencyKey})).toEqual(removed);
		expect(store._events).toHaveLength(eventsBefore + 1);
		await expect(store.pDeactivateBrewBundle({
			accountId: dm.id,
			campaignId: campaign.id,
			expectedBrewBundleVersionId: first.id,
			idempotencyKey: {key: "remove-again", requestHash: "hash"},
		})).rejects.toEqual(expect.objectContaining({code: "BREW_VERSION_STALE", details: {activeBrewBundleVersionId: null}}));
		expect((await store.pListBrewBundleVersions({accountId: player.id, campaignId: campaign.id})).versions).toEqual([]);
	});

	it("evaluates new characters against the remaining content and keeps existing characters untouched", async () => {
		const first = await pPublish(store, {accountId: dm.id, campaignId: campaign.id, brewDocs: getBrewDocs("CMP")});
		const pCreate = label => store.pCreateCharacter({
			accountId: player.id,
			campaignId: campaign.id,
			data: {name: label, race: {name: "CMP Folk", source: "CMP"}},
			schemaVersion: 1,
			clientImportId: label,
			idempotencyKey: crypto.randomUUID(),
		});
		const admitted = (await pCreate("before-removal")).character;
		await store.pDeactivateBrewBundle({accountId: dm.id, campaignId: campaign.id, expectedBrewBundleVersionId: first.id, idempotencyKey: {key: "remove", requestHash: "hash"}});

		await expect(pCreate("after-removal")).rejects.toEqual(expect.objectContaining({code: "CONTENT_POLICY_VIOLATION"}));
		expect(store._characters.get(admitted.id).data.race).toEqual({name: "CMP Folk", source: "CMP"});

		await store.pActivateBrewBundleVersion({accountId: dm.id, campaignId: campaign.id, brewBundleId: first.id, expectedActiveBrewBundleVersionId: null, idempotencyKey: {key: "reactivate", requestHash: "hash"}});
		expect((await pCreate("after-reactivation")).character.data.race.source).toBe("CMP");
	});

	describe("stale-safe activation and authority before replay", () => {
		let coDm;

		const pCreateVersion = (accountId, source, key = crypto.randomUUID()) => {
			const brewDocs = getBrewDocs(source);
			return store.pCreateBrewBundleVersion({
				accountId,
				campaignId: campaign.id,
				contentHash: getCampaignBrewHash(brewDocs),
				content: brewDocs,
				manifest: validateCampaignBrewBundle(brewDocs),
				idempotencyKey: {key, requestHash: `hash:${key}`},
			}).then(result => result.brewBundle);
		};
		const pActivate = (accountId, brewBundleId, expectedActiveBrewBundleVersionId, key = crypto.randomUUID()) => store.pActivateBrewBundleVersion({
			accountId,
			campaignId: campaign.id,
			brewBundleId,
			expectedActiveBrewBundleVersionId,
			idempotencyKey: {key, requestHash: `hash:${key}`},
		});
		const getActiveId = () => store._campaigns.get(campaign.id).activeBrewBundleVersionId || null;
		const getSideEffects = () => ({
			active: getActiveId(),
			events: store._events.length,
			audit: store._audit.length,
			receipts: store._commandReceipts.size,
		});
		const pGetMembershipId = async account => (await store.pListMembers({accountId: dm.id, campaignId: campaign.id}))
			.find(member => member.accountId === account.id).id;
		const pSetRole = async (account, role) => store.pChangeMemberRole({
			accountId: dm.id,
			campaignId: campaign.id,
			membershipId: await pGetMembershipId(account),
			role,
			idempotencyKey: crypto.randomUUID(),
		});

		beforeEach(async () => {
			coDm = await store.pUpsertOAuthAccount({provider: "test", providerSubject: crypto.randomUUID(), displayName: "Co-DM"});
			await pJoin(coDm, "co_dm");
		});

		it("activates only when the caller's expected active version is current, with no side effects when stale", async () => {
			const first = await pCreateVersion(dm.id, "CMP");
			const second = await pCreateVersion(dm.id, "NEXT");

			expect(await pActivate(dm.id, first.id, null)).toEqual({brewBundle: expect.objectContaining({id: first.id, version: 1})});
			expect(getActiveId()).toBe(first.id);

			const before = getSideEffects();
			expect(await pGetError(pActivate(dm.id, second.id, null))).toEqual({code: "BREW_VERSION_STALE", status: 409, details: {activeBrewBundleVersionId: first.id}});
			expect(await pGetError(pActivate(dm.id, second.id, crypto.randomUUID()))).toEqual({code: "BREW_VERSION_STALE", status: 409, details: {activeBrewBundleVersionId: first.id}});
			expect(await pGetError(pActivate(dm.id, second.id, undefined))).toEqual({code: "BREW_VERSION_STALE", status: 409, details: {activeBrewBundleVersionId: first.id}});
			expect(getSideEffects()).toEqual(before);

			await store.pDeactivateBrewBundle({accountId: dm.id, campaignId: campaign.id, expectedBrewBundleVersionId: first.id, idempotencyKey: {key: "remove", requestHash: "hash"}});
			expect(await pGetError(pActivate(dm.id, second.id, first.id))).toEqual({code: "BREW_VERSION_STALE", status: 409, details: {activeBrewBundleVersionId: null}});
			expect(await pActivate(dm.id, second.id, null)).toEqual({brewBundle: expect.objectContaining({id: second.id})});
			expect(getActiveId()).toBe(second.id);
		});

		it("keeps a co-DM's newer activation when a DM publishes from an older view", async () => {
			const base = await pPublish(store, {accountId: dm.id, campaignId: campaign.id, brewDocs: getBrewDocs("CMP")});
			// Both managers loaded the campaign while `base` was active.
			const coDmVersion = await pCreateVersion(coDm.id, "COD");
			await pActivate(coDm.id, coDmVersion.id, base.id);
			const dmVersion = await pCreateVersion(dm.id, "DMV");
			const before = getSideEffects();

			expect(await pGetError(pActivate(dm.id, dmVersion.id, base.id))).toEqual({code: "BREW_VERSION_STALE", status: 409, details: {activeBrewBundleVersionId: coDmVersion.id}});
			expect(getSideEffects()).toEqual(before);
			const listing = await store.pListBrewBundleVersions({accountId: dm.id, campaignId: campaign.id});
			expect(listing.activeBrewBundleVersionId).toBe(coDmVersion.id);
			expect(listing.versions.find(version => version.id === dmVersion.id)).toEqual(expect.objectContaining({isActive: false}));
		});

		it("lets exactly one of two interleaved activations from the same view commit", async () => {
			const base = await pPublish(store, {accountId: dm.id, campaignId: campaign.id, brewDocs: getBrewDocs("CMP")});
			const dmVersion = await pCreateVersion(dm.id, "DMV");
			const coDmVersion = await pCreateVersion(coDm.id, "COD");
			const before = getSideEffects();

			const outcomes = await Promise.allSettled([
				pActivate(dm.id, dmVersion.id, base.id),
				pActivate(coDm.id, coDmVersion.id, base.id),
			]);
			const fulfilled = outcomes.filter(outcome => outcome.status === "fulfilled");
			expect(fulfilled).toHaveLength(1);
			const winnerId = fulfilled[0].value.brewBundle.id;
			expect(outcomes.find(outcome => outcome.status === "rejected").reason).toEqual(expect.objectContaining({
				code: "BREW_VERSION_STALE",
				status: 409,
				details: {activeBrewBundleVersionId: winnerId},
			}));
			expect(getSideEffects()).toEqual({...before, active: winnerId, events: before.events + 1, audit: before.audit + 1, receipts: before.receipts + 1});
		});

		it("replays an exact activation retry with its original outcome after the active version moved", async () => {
			const base = await pPublish(store, {accountId: dm.id, campaignId: campaign.id, brewDocs: getBrewDocs("CMP")});
			const next = await pCreateVersion(dm.id, "NEXT");
			const original = await pActivate(dm.id, next.id, base.id, "activate-next");
			await pActivate(coDm.id, base.id, next.id);
			const before = getSideEffects();

			expect(await pActivate(dm.id, next.id, base.id, "activate-next")).toEqual(original);
			expect(getSideEffects()).toEqual(before);
			expect(getActiveId()).toBe(base.id);
		});

		it("re-checks current DM authority before replaying stored create, activate, and remove results", async () => {
			const base = await pPublish(store, {accountId: dm.id, campaignId: campaign.id, brewDocs: getBrewDocs("CMP")});
			const created = await pCreateVersion(coDm.id, "COD", "co-create");
			const activated = await pActivate(coDm.id, created.id, base.id, "co-activate");
			const removed = await store.pDeactivateBrewBundle({accountId: coDm.id, campaignId: campaign.id, expectedBrewBundleVersionId: created.id, idempotencyKey: {key: "co-remove", requestHash: "hash:co-remove"}});
			const replayAll = () => Promise.all([
				pGetError(pCreateVersion(coDm.id, "COD", "co-create")),
				pGetError(pActivate(coDm.id, created.id, base.id, "co-activate")),
				pGetError(store.pDeactivateBrewBundle({accountId: coDm.id, campaignId: campaign.id, expectedBrewBundleVersionId: created.id, idempotencyKey: {key: "co-remove", requestHash: "hash:co-remove"}})),
			]);
			const freshAll = () => Promise.all([
				pGetError(pCreateVersion(coDm.id, "FRESH")),
				pGetError(pActivate(coDm.id, created.id, null)),
				pGetError(store.pDeactivateBrewBundle({accountId: coDm.id, campaignId: campaign.id, expectedBrewBundleVersionId: created.id, idempotencyKey: {key: crypto.randomUUID(), requestHash: "hash"}})),
			]);
			const forbidden = {code: "FORBIDDEN", status: 403, details: null};
			const notFound = {code: "CAMPAIGN_NOT_FOUND", status: 404, details: null};

			await pSetRole(coDm, "player");
			const before = getSideEffects();
			expect(await replayAll()).toEqual([forbidden, forbidden, forbidden]);
			expect(await freshAll()).toEqual([forbidden, forbidden, forbidden]);
			expect(getSideEffects()).toEqual(before);

			// The stored outcomes are still the historical results once authority returns.
			await pSetRole(coDm, "co_dm");
			expect(await pCreateVersion(coDm.id, "COD", "co-create")).toEqual(created);
			expect(await pActivate(coDm.id, created.id, base.id, "co-activate")).toEqual(activated);
			expect(await store.pDeactivateBrewBundle({accountId: coDm.id, campaignId: campaign.id, expectedBrewBundleVersionId: created.id, idempotencyKey: {key: "co-remove", requestHash: "hash:co-remove"}})).toEqual(removed);

			await store.pRemoveMember({accountId: dm.id, campaignId: campaign.id, membershipId: await pGetMembershipId(coDm), idempotencyKey: crypto.randomUUID()});
			const afterRemoval = getSideEffects();
			expect(await replayAll()).toEqual([notFound, notFound, notFound]);
			expect(await freshAll()).toEqual([notFound, notFound, notFound]);
			expect(getSideEffects()).toEqual(afterRemoval);
		});

		it("re-checks authority after asynchronous validation before replaying a resumed receipt", async () => {
			const base = await pPublish(store, {accountId: dm.id, campaignId: campaign.id, brewDocs: getBrewDocs("CMP")});
			const next = await pCreateVersion(coDm.id, "NEXT");
			const membershipId = await pGetMembershipId(coDm);
			const pGetCatalog = store._pGetCampaignContentCatalog.bind(store);
			let releaseFirst;
			const firstGate = new Promise(resolve => { releaseFirst = resolve; });
			let calls = 0;
			store._pGetCampaignContentCatalog = async (...args) => {
				if (++calls === 1) await firstGate;
				return pGetCatalog(...args);
			};

			const pending = pActivate(coDm.id, next.id, base.id, "co-resumed");
			// While the first attempt awaits validation, a duplicate attempt commits and the co-DM is then demoted.
			const committed = await pActivate(coDm.id, next.id, base.id, "co-resumed");
			expect(committed.brewBundle.id).toBe(next.id);
			await store.pChangeMemberRole({accountId: dm.id, campaignId: campaign.id, membershipId, role: "spectator", idempotencyKey: crypto.randomUUID()});
			releaseFirst();
			expect(await pGetError(pending)).toEqual({code: "FORBIDDEN", status: 403, details: null});
		});
	});
});

describe("Campaign brew management routes", () => {
	const IDENTITIES = {
		dm: {provider: "github", providerSubject: "101", login: "dm", displayName: "DM"},
		player: {provider: "github", providerSubject: "202", login: "player", displayName: "Player"},
		outsider: {provider: "github", providerSubject: "303", login: "outsider", displayName: "Outsider"},
	};
	let app;
	let store;
	let identity;
	let mutationIx;

	beforeEach(async () => {
		identity = IDENTITIES.dm;
		mutationIx = 0;
		store = new MemoryHubStore();
		for (const current of Object.values(IDENTITIES)) await store.pUpsertOAuthAccount(current);
		app = await createHubApp({
			store,
			oauthProvider: {
				getAuthorizationUrl: ({state}) => `https://github.example/?state=${state}`,
				pExchangeCode: async () => identity,
			},
			config: {appOrigin: APP_ORIGIN, cookieSecret: "x".repeat(32), csrfSecret: "y".repeat(32)},
		});
	});

	afterEach(async () => app.close());

	const getCookie = (response, name) => (response.cookies || []).find(cookie => cookie.name === name)?.value;

	async function pSignIn (nextIdentity) {
		identity = nextIdentity;
		const start = await app.inject({method: "GET", url: "/auth/github/start"});
		const state = new URL(start.headers.location).searchParams.get("state");
		const callback = await app.inject({
			method: "GET",
			url: `/auth/github/callback?code=x&state=${state}`,
			headers: {cookie: `__Host-hub_oauth=${getCookie(start, "__Host-hub_oauth")}`},
		});
		const cookie = `__Host-hub_session=${getCookie(callback, "__Host-hub_session")}`;
		const session = (await app.inject({method: "GET", url: "/api/session", headers: {cookie}})).json();
		return {cookie, ...session};
	}

	const headers = session => ({
		cookie: session.cookie,
		origin: APP_ORIGIN,
		"x-csrf-token": session.csrfToken,
		"x-hub-protocol-version": "3",
		"idempotency-key": `m-${++mutationIx}`,
	});

	async function pSetup () {
		const dm = await pSignIn(IDENTITIES.dm);
		const campaign = (await app.inject({method: "POST", url: "/api/campaigns", headers: headers(dm), payload: {name: "Routes"}})).json().campaign;
		const player = await pSignIn(IDENTITIES.player);
		const invite = await app.inject({method: "POST", url: `/api/campaigns/${campaign.id}/invites`, headers: headers(dm), payload: {role: "player"}});
		await app.inject({method: "POST", url: "/api/invites/redeem", headers: headers(player), payload: {token: invite.json().token}});
		const outsider = await pSignIn(IDENTITIES.outsider);
		const created = await app.inject({method: "POST", url: `/api/campaigns/${campaign.id}/brew-versions`, headers: headers(dm), payload: {brewDocs: getBrewDocs("CMP")}});
		const brewBundle = created.json().brewBundle;
		await app.inject({method: "POST", url: `/api/campaigns/${campaign.id}/brew-versions/${brewBundle.id}/activate`, headers: headers(dm), payload: {expectedActiveBrewBundleVersionId: null}});
		return {dm, player, outsider, campaign, brewBundle};
	}

	it("lists campaign brew versions to members with role-shaped history", async () => {
		const {dm, player, outsider, campaign, brewBundle} = await pSetup();
		const url = `/api/campaigns/${campaign.id}/brew-versions`;

		const managed = await app.inject({method: "GET", url, headers: {cookie: dm.cookie}});
		expect(managed.statusCode).toBe(200);
		expect(managed.json()).toEqual(expect.objectContaining({activeBrewBundleVersionId: brewBundle.id, canManage: true}));
		expect(managed.json().versions[0]).toEqual(expect.objectContaining({id: brewBundle.id, createdBy: {displayName: "DM"}, isActive: true}));
		expect(managed.json().versions[0]).not.toHaveProperty("content");

		const visible = await app.inject({method: "GET", url, headers: {cookie: player.cookie}});
		expect(visible.statusCode).toBe(200);
		expect(visible.json()).toEqual(expect.objectContaining({canManage: false}));

		expect((await app.inject({method: "GET", url, headers: {cookie: outsider.cookie}})).json()).toEqual({error: "CAMPAIGN_NOT_FOUND"});
		expect((await app.inject({method: "GET", url})).statusCode).toBe(401);
	});

	it("removes campaign brew only for DMs through the full mutation contract", async () => {
		const {dm, player, campaign, brewBundle} = await pSetup();
		const url = `/api/campaigns/${campaign.id}/brew-versions/deactivate`;
		const payload = {expectedBrewBundleVersionId: brewBundle.id};

		const forbidden = await app.inject({method: "POST", url, headers: headers(player), payload});
		expect([forbidden.statusCode, forbidden.json()]).toEqual([403, {error: "FORBIDDEN"}]);
		expect((await app.inject({method: "POST", url, headers: {...headers(dm), origin: "https://evil.example"}, payload})).json()).toEqual({error: "INVALID_ORIGIN"});
		expect((await app.inject({method: "POST", url, headers: {...headers(dm), "x-csrf-token": "nope"}, payload})).json()).toEqual({error: "INVALID_CSRF"});
		expect((await app.inject({method: "POST", url, headers: {...headers(dm), "x-hub-protocol-version": "1"}, payload})).statusCode).toBe(426);
		const {"idempotency-key": _ignored, ...withoutKey} = headers(dm);
		expect((await app.inject({method: "POST", url, headers: withoutKey, payload})).json()).toEqual({error: "IDEMPOTENCY_KEY_REQUIRED"});
		expect((await app.inject({method: "POST", url, headers: headers(dm), payload: {}})).json()).toEqual({error: "INVALID_REQUEST"});
		expect((await app.inject({method: "POST", url, headers: headers(dm), payload: {expectedBrewBundleVersionId: "not-a-uuid"}})).json()).toEqual({error: "INVALID_REQUEST"});
		expect(store._campaigns.get(campaign.id).activeBrewBundleVersionId).toBe(brewBundle.id);

		const dmHeaders = headers(dm);
		const removed = await app.inject({method: "POST", url, headers: dmHeaders, payload});
		expect([removed.statusCode, removed.json()]).toEqual([200, {brewBundle: null, deactivatedBrewBundleId: brewBundle.id, version: 1}]);
		expect((await app.inject({method: "POST", url, headers: dmHeaders, payload})).json()).toEqual(removed.json());
		const reused = await app.inject({method: "POST", url, headers: dmHeaders, payload: {expectedBrewBundleVersionId: crypto.randomUUID()}});
		expect([reused.statusCode, reused.json()]).toEqual([409, {error: "IDEMPOTENCY_KEY_REUSED"}]);
		const stale = await app.inject({method: "POST", url, headers: headers(dm), payload});
		expect([stale.statusCode, stale.json()]).toEqual([409, {error: "BREW_VERSION_STALE", details: {activeBrewBundleVersionId: null}}]);
		expect((await app.inject({method: "GET", url: `/api/campaigns/${campaign.id}/context`, headers: {cookie: player.cookie}})).json().context.brewBundle).toBeNull();
	});

	it("requires a valid expected active version to activate and rejects stale activations", async () => {
		const {dm, player, campaign, brewBundle} = await pSetup();
		expect(store._campaigns.get(campaign.id).activeBrewBundleVersionId).toBe(brewBundle.id);
		const next = (await app.inject({method: "POST", url: `/api/campaigns/${campaign.id}/brew-versions`, headers: headers(dm), payload: {brewDocs: getBrewDocs("NEXT")}})).json().brewBundle;
		const url = `/api/campaigns/${campaign.id}/brew-versions/${next.id}/activate`;
		const eventsBefore = store._events.length;

		for (const payload of [undefined, {}, {expectedActiveBrewBundleVersionId: "not-a-uuid"}, {expectedActiveBrewBundleVersionId: 7}]) {
			const invalid = await app.inject({method: "POST", url, headers: headers(dm), payload});
			expect([invalid.statusCode, invalid.json()]).toEqual([400, {error: "INVALID_REQUEST"}]);
		}
		const forbidden = await app.inject({method: "POST", url, headers: headers(player), payload: {expectedActiveBrewBundleVersionId: brewBundle.id}});
		expect([forbidden.statusCode, forbidden.json()]).toEqual([403, {error: "FORBIDDEN"}]);
		for (const expectedActiveBrewBundleVersionId of [null, crypto.randomUUID()]) {
			const stale = await app.inject({method: "POST", url, headers: headers(dm), payload: {expectedActiveBrewBundleVersionId}});
			expect([stale.statusCode, stale.json()]).toEqual([409, {error: "BREW_VERSION_STALE", details: {activeBrewBundleVersionId: brewBundle.id}}]);
		}
		expect(store._campaigns.get(campaign.id).activeBrewBundleVersionId).toBe(brewBundle.id);
		expect(store._events.length).toBe(eventsBefore);

		const dmHeaders = headers(dm);
		const activated = await app.inject({method: "POST", url, headers: dmHeaders, payload: {expectedActiveBrewBundleVersionId: brewBundle.id}});
		expect([activated.statusCode, activated.json().brewBundle.id]).toEqual([200, next.id]);
		expect(store._campaigns.get(campaign.id).activeBrewBundleVersionId).toBe(next.id);
		expect((await app.inject({method: "POST", url, headers: dmHeaders, payload: {expectedActiveBrewBundleVersionId: brewBundle.id}})).json()).toEqual(activated.json());
		const reused = await app.inject({method: "POST", url, headers: dmHeaders, payload: {expectedActiveBrewBundleVersionId: null}});
		expect([reused.statusCode, reused.json()]).toEqual([409, {error: "IDEMPOTENCY_KEY_REUSED"}]);
	});
});
