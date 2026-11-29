import crypto from "node:crypto";
import {EventEmitter} from "node:events";
import {jest} from "@jest/globals";
import {AuthProviderRegistry} from "../../../server/src/auth-provider-registry.js";
import {createHubApp} from "../../../server/src/app.js";
import {MemoryHubStore} from "../../../server/src/memory-hub-store.js";

const APP_ORIGIN = "https://tools.example";
const COOKIE_SECRET = "provider-disclosure-cookie-secret-at-least-32";
const CSRF_SECRET = "provider-disclosure-csrf-secret-at-least-32";

class FakeSocket extends EventEmitter {
	readyState = 1;
	sent = [];
	closeCalls = [];

	send (message) { this.sent.push(JSON.parse(message)); }
	close (code = 1000, reason = "") {
		this.closeCalls.push({code, reason});
		this.readyState = 3;
		this.emit("close", {code, reason});
	}
}

function getSetCookie (response, name) {
	return (response.cookies || []).find(cookie => cookie.name === name)?.value;
}

async function pAddDisclosureObserver ({app, store, owner, campaignId}) {
	const account = await store.pUpsertOAuthAccount({
		provider: "discord",
		providerSubject: `provider-disclosure-observer-${crypto.randomUUID()}`,
		displayName: "Disclosure Co-DM",
	});
	const tokenHash = crypto.createHash("sha256").update(crypto.randomUUID()).digest("hex");
	await store.pCreateInvite({
		accountId: owner.id,
		campaignId,
		role: "co_dm",
		tokenHash,
		expiresAt: new Date(Date.now() + 60_000),
		maxUses: 1,
		idempotencyKey: crypto.randomUUID(),
	});
	await store.pRedeemInvite({
		accountId: account.id,
		tokenHash,
		idempotencyKey: crypto.randomUUID(),
	});
	const [identity] = await store.pListExternalIdentities({accountId: account.id});
	const session = await store.pCreateSession({
		accountId: account.id,
		tokenHash: crypto.randomBytes(32).toString("hex"),
		expiresAt: new Date(Date.now() + 60_000),
		authenticatedViaIdentityId: identity.id,
		recentReauthenticatedAt: new Date(),
	});
	const membership = await store.pGetMembership({accountId: account.id, campaignId});
	const socket = new FakeSocket();
	app.hubRealtime.addConnection({
		socket,
		account,
		session,
		membership,
		campaignId,
		protocolVersion: "6",
	});
	socket.sent.length = 0;
	return {account, session, membership, socket};
}

describe("provider-label disclosure HTTP contract", () => {
	let app;
	let store;
	let owner;
	let campaignId;
	let cookie;
	let csrfToken;

	beforeEach(async () => {
		store = new MemoryHubStore();
		owner = await store.pUpsertOAuthAccount({
			provider: "github",
			providerSubject: `provider-disclosure-app-${crypto.randomUUID()}`,
			displayName: "Provider DM",
		});
		campaignId = (await store.pCreateCampaign({
			accountId: owner.id,
			name: "Provider disclosure HTTP",
			idempotencyKey: crypto.randomUUID(),
		})).campaign.id;
		const oauthProvider = {
			getAuthorizationUrl: jest.fn(({state}) => `https://github.example/authorize?state=${state}`),
			pExchangeCode: jest.fn(async () => {
				const [identity] = await store.pListExternalIdentities({accountId: owner.id});
				return {provider: identity.provider, providerSubject: identity.subject, displayName: "Provider DM"};
			}),
		};
		app = await createHubApp({
			store,
			oauthProvider,
			config: {
				appOrigin: APP_ORIGIN,
				cookieSecret: COOKIE_SECRET,
				csrfSecret: CSRF_SECRET,
				inviteTokenSecret: "provider-disclosure-invite-secret-at-least-32",
			},
		});

		const start = await app.inject({method: "GET", url: "/auth/github/start?returnTo=/hub.html"});
		const oauthCookie = getSetCookie(start, "__Host-hub_oauth");
		const state = new URL(start.headers.location).searchParams.get("state");
		const callback = await app.inject({
			method: "GET",
			url: `/auth/github/callback?code=code&state=${encodeURIComponent(state)}`,
			headers: {cookie: `__Host-hub_oauth=${oauthCookie}`},
		});
		cookie = `__Host-hub_session=${getSetCookie(callback, "__Host-hub_session")}`;
		const session = await app.inject({method: "GET", url: "/api/session", headers: {cookie}});
		csrfToken = session.json().csrfToken;
	});

	afterEach(async () => app.close());

	function getHeaders (idempotencyKey = crypto.randomUUID(), protocolVersion = "6") {
		return {
			cookie,
			origin: APP_ORIGIN,
			"x-csrf-token": csrfToken,
			"x-hub-protocol-version": protocolVersion,
			"idempotency-key": idempotencyKey,
		};
	}

	it("requires the current protocol and strict self-consent schema", async () => {
		const contextResponse = await app.inject({
			method: "GET",
			url: `/api/campaigns/${campaignId}/context`,
			headers: {...getHeaders(), "x-hub-protocol-version": "6"},
		});
		const consentContext = contextResponse.json().context.membership.providerLabelsConsentContext;
		const legacyContext = await app.inject({
			method: "GET",
			url: `/api/campaigns/${campaignId}/context`,
			headers: getHeaders(crypto.randomUUID(), "5"),
		});
		expect(legacyContext.json().context.membership).toEqual({role: "dm"});
		const legacySnapshot = await app.inject({
			method: "GET",
			url: `/api/campaigns/${campaignId}/snapshot`,
			headers: getHeaders(crypto.randomUUID(), "5"),
		});
		expect(legacySnapshot.json().snapshot).not.toHaveProperty("members");
		const legacy = await app.inject({
			method: "PUT",
			url: `/api/campaigns/${campaignId}/provider-label-consent`,
			headers: getHeaders(crypto.randomUUID(), "5"),
			payload: {enabled: true, consentContext},
		});
		expect(legacy.statusCode).toBe(426);

		const wrongOrigin = await app.inject({
			method: "PUT",
			url: `/api/campaigns/${campaignId}/provider-label-consent`,
			headers: {...getHeaders(), origin: "https://attacker.example"},
			payload: {enabled: true, consentContext},
		});
		expect(wrongOrigin.statusCode).toBe(403);
		const wrongCsrf = await app.inject({
			method: "PUT",
			url: `/api/campaigns/${campaignId}/provider-label-consent`,
			headers: {...getHeaders(), "x-csrf-token": "invalid"},
			payload: {enabled: true, consentContext},
		});
		expect(wrongCsrf.statusCode).toBe(403);
		expect((await store.pGetCampaignContext({accountId: owner.id, campaignId})).membership.providerLabelsShared).toBe(false);
	});

	it.each([
		["identityId", {identityId: crypto.randomUUID()}],
		["externalIdentityId", {externalIdentityId: crypto.randomUUID()}],
		["provider", {provider: "github"}],
		["providerSubject", {providerSubject: "must-not-be-authoritative"}],
		["subject", {subject: "must-not-be-authoritative"}],
		["accountId", {accountId: crypto.randomUUID()}],
		["membershipId", {membershipId: crypto.randomUUID()}],
		["memberId", {memberId: crypto.randomUUID()}],
		["role", {role: "dm"}],
		["providerLabelsShared", {providerLabelsShared: true}],
		["token", {token: "not-an-authority"}],
	])("rejects unknown consent authority field %s before command execution", async (_fieldName, authorityField) => {
		const contextResponse = await app.inject({
			method: "GET",
			url: `/api/campaigns/${campaignId}/context`,
			headers: getHeaders(),
		});
		const consentContext = contextResponse.json().context.membership.providerLabelsConsentContext;
		const before = {
			audit: store._audit.length,
			events: store._events.length,
			outbox: store._outbox.length,
			receipts: store._commandReceipts.size,
		};
		const invalid = await app.inject({
			method: "PUT",
			url: `/api/campaigns/${campaignId}/provider-label-consent`,
			headers: getHeaders(),
			payload: {enabled: true, consentContext, ...authorityField},
		});
		expect(invalid.statusCode).toBe(400);
		expect((await store.pGetCampaignContext({accountId: owner.id, campaignId})).membership.providerLabelsShared).toBe(false);
		expect({
			audit: store._audit.length,
			events: store._events.length,
			outbox: store._outbox.length,
			receipts: store._commandReceipts.size,
		}).toEqual(before);
	});

	it.each(["6", "7"])("projects provider-label consent context, roster, and consent writes on protocol %s", async protocolVersion => {
		const contextResponse = await app.inject({
			method: "GET",
			url: `/api/campaigns/${campaignId}/context`,
			headers: getHeaders(crypto.randomUUID(), protocolVersion),
		});
		expect(contextResponse.statusCode).toBe(200);
		const consentContext = contextResponse.json().context.membership.providerLabelsConsentContext;
		expect(consentContext).toEqual(expect.any(String));
		const snapshot = await app.inject({
			method: "GET",
			url: `/api/campaigns/${campaignId}/snapshot`,
			headers: getHeaders(crypto.randomUUID(), protocolVersion),
		});
		expect(snapshot.statusCode).toBe(200);
		expect(snapshot.json().snapshot).toHaveProperty("members");
		const consent = await app.inject({
			method: "PUT",
			url: `/api/campaigns/${campaignId}/provider-label-consent`,
			headers: getHeaders(crypto.randomUUID(), protocolVersion),
			payload: {enabled: true, consentContext},
		});
		expect(consent.statusCode).toBe(200);
		expect((await store.pGetCampaignContext({accountId: owner.id, campaignId})).membership.providerLabelsShared).toBe(true);
	});

	it("keeps exact retries historical and returns no provider or consent state", async () => {
		const contextResponse = await app.inject({
			method: "GET",
			url: `/api/campaigns/${campaignId}/context`,
			headers: getHeaders(),
		});
		const consentContext = contextResponse.json().context.membership.providerLabelsConsentContext;
		const commandKey = "same-command-key";
		const response = await app.inject({
			method: "PUT",
			url: `/api/campaigns/${campaignId}/provider-label-consent`,
			headers: getHeaders(commandKey),
			payload: {enabled: true, consentContext},
		});

		expect(response.statusCode).toBe(200);
		expect(response.json()).toEqual({ok: true});
		const exactReplay = await app.inject({
			method: "PUT",
			url: `/api/campaigns/${campaignId}/provider-label-consent`,
			headers: getHeaders(commandKey),
			payload: {enabled: true, consentContext},
		});
		expect(exactReplay.statusCode).toBe(200);
		expect(exactReplay.json()).toEqual(response.json());
		const memberResponse = await app.inject({
			method: "GET",
			url: `/api/campaigns/${campaignId}/members`,
			headers: getHeaders(),
		});
		expect(memberResponse.json().members[0].providerLabels).toEqual(["GitHub"]);
		const withdrawal = await app.inject({
			method: "PUT",
			url: `/api/campaigns/${campaignId}/provider-label-consent`,
			headers: getHeaders("withdraw-command"),
			payload: {enabled: false, consentContext},
		});
		expect(withdrawal.statusCode).toBe(200);
		const historicalReplay = await app.inject({
			method: "PUT",
			url: `/api/campaigns/${campaignId}/provider-label-consent`,
			headers: getHeaders(commandKey),
			payload: {enabled: true, consentContext},
		});
		expect(historicalReplay.statusCode).toBe(200);
		expect(historicalReplay.json()).toEqual(response.json());
		expect((await store.pGetCampaignContext({accountId: owner.id, campaignId})).membership.providerLabelsShared).toBe(false);
		const conflictingReplay = await app.inject({
			method: "PUT",
			url: `/api/campaigns/${campaignId}/provider-label-consent`,
			headers: getHeaders(commandKey),
			payload: {enabled: false, consentContext},
		});
		expect(conflictingReplay.statusCode).toBe(409);
		const afterWithdrawal = await app.inject({
			method: "GET",
			url: `/api/campaigns/${campaignId}/members`,
			headers: getHeaders(),
		});
		expect(afterWithdrawal.json().members[0]).not.toHaveProperty("providerLabels");
	});

	it("returns committed consent acknowledgement when post-commit roster fanout fails", async () => {
		const observer = await pAddDisclosureObserver({app, store, owner, campaignId});
		const contextResponse = await app.inject({
			method: "GET",
			url: `/api/campaigns/${campaignId}/context`,
			headers: getHeaders(),
		});
		const consentContext = contextResponse.json().context.membership.providerLabelsConsentContext;
		const fanout = jest.spyOn(app.hubRealtime, "pInvalidateProviderLabelRosterForAccount")
			.mockRejectedValue(new Error("synthetic fanout failure"));
		const closeConnections = jest.spyOn(app.hubRealtime, "closeConnectionsForProviderLabelRefresh");

		const response = await app.inject({
			method: "PUT",
			url: `/api/campaigns/${campaignId}/provider-label-consent`,
			headers: getHeaders(),
			payload: {enabled: true, consentContext},
		});

		expect(response.statusCode).toBe(200);
		expect(response.json()).toEqual({ok: true});
		expect(closeConnections).toHaveBeenCalledWith({campaignId});
		expect(observer.socket.closeCalls).toContainEqual({code: 1011, reason: "Roster refresh required"});
		expect((await store.pGetCampaignContext({accountId: owner.id, campaignId})).membership.providerLabelsShared).toBe(true);
		fanout.mockRestore();
		closeConnections.mockRestore();
	});

	it("preserves OAuth link redirect and unlink session rotation after fanout failure", async () => {
		await app.close();
		const provider = (slug, label, pExchangeCodeForIdentity) => ({
			slug,
			label,
			startPath: `/auth/${slug}/start`,
			callbackPath: `/auth/${slug}/callback`,
			capabilities: {pkce: "S256", oidcNonce: false},
			getAuthorizationUrl: ({state}) => `https://${slug}.example/authorize?state=${encodeURIComponent(state)}`,
			pExchangeCodeForIdentity,
		});
		const authProviderRegistry = new AuthProviderRegistry({
			registrations: [
				{
					status: "available",
					provider: provider("github", "GitHub", async ({code}) => {
						if (code === "reauth-code") {
							const [identity] = await store.pListExternalIdentities({accountId: owner.id});
							return {provider: identity.provider, subject: identity.subject, displayName: "Provider DM"};
						}
						return {
							provider: "github",
							subject: `provider-disclosure-github-${crypto.randomUUID()}`,
							displayName: "Provider DM",
						};
					}),
				},
				{
					status: "available",
					provider: provider("discord", "Discord", async () => ({
						provider: "discord",
						subject: `provider-disclosure-discord-${crypto.randomUUID()}`,
						displayName: "Provider DM",
					})),
				},
			],
		});
		app = await createHubApp({
			store,
			authProviderRegistry,
			config: {
				appOrigin: APP_ORIGIN,
				cookieSecret: COOKIE_SECRET,
				csrfSecret: CSRF_SECRET,
				inviteTokenSecret: "provider-disclosure-invite-secret-at-least-32",
				isAccountIdentityLinkingEnabled: true,
				identityRetentionRequiredProviders: ["discord"],
			},
		});
		const observer = await pAddDisclosureObserver({app, store, owner, campaignId});

		const sessionBeforeReauth = await app.inject({
			method: "GET",
			url: "/api/session",
			headers: {cookie},
		});
		const reauthIntent = await app.inject({
			method: "POST",
			url: "/api/account/reauthentication/github",
			headers: {
				...getHeaders("oauth-reauth"),
				"x-csrf-token": sessionBeforeReauth.json().csrfToken,
			},
			payload: {returnTo: "/hub.html"},
		});
		expect(reauthIntent.statusCode).toBe(201);
		const reauthState = new URL(reauthIntent.json().authorizationUrl).searchParams.get("state");
		const reauthCookie = reauthIntent.cookies.find(cookie_ => cookie_.name.startsWith("__Host-hub_oauth-"));
		expect(reauthCookie).toBeDefined();
		const reauthCallback = await app.inject({
			method: "GET",
			url: `/auth/github/callback?code=reauth-code&state=${encodeURIComponent(reauthState)}`,
			headers: {cookie: `${cookie}; ${reauthCookie.name}=${reauthCookie.value}`},
		});
		expect(reauthCallback.statusCode).toBe(302);
		cookie = `__Host-hub_session=${getSetCookie(reauthCallback, "__Host-hub_session")}`;
		csrfToken = (await app.inject({method: "GET", url: "/api/session", headers: {cookie}})).json().csrfToken;

		const linkIntent = await app.inject({
			method: "POST",
			url: "/api/account/identities/discord/link-intents",
			headers: getHeaders("oauth-link-intent"),
			payload: {},
		});
		expect(linkIntent.statusCode).toBe(201);
		const authorizationUrl = new URL(linkIntent.json().authorizationUrl);
		const state = authorizationUrl.searchParams.get("state");
		const transactionCookie = linkIntent.cookies.find(cookie_ => cookie_.name.startsWith("__Host-hub_oauth-"));
		expect(transactionCookie).toBeDefined();
		const campaignHistoryBeforeLink = {
			events: store._events.filter(event => event.campaignId === campaignId).length,
			outbox: store._outbox.filter(entry => entry.campaignId === campaignId).length,
		};
		jest.spyOn(app.hubRealtime, "pInvalidateProviderLabelRosterForAccount")
			.mockRejectedValue(new Error("synthetic fanout failure"));
		const linkCallback = await app.inject({
			method: "GET",
			url: `/auth/discord/callback?code=link-code&state=${encodeURIComponent(state)}`,
			headers: {cookie: `${cookie}; ${transactionCookie.name}=${transactionCookie.value}`},
		});

		expect(observer.socket.closeCalls).toContainEqual({code: 1011, reason: "Roster refresh required"});
		expect(linkCallback.statusCode).toBe(302);
		expect(linkCallback.headers.location).toBe("/hub.html");
		const cookieBeforeLink = cookie;
		const rotatedToken = getSetCookie(linkCallback, "__Host-hub_session");
		expect(rotatedToken).toBeTruthy();
		cookie = `__Host-hub_session=${rotatedToken}`;
		const linkedSession = await app.inject({method: "GET", url: "/api/session", headers: {cookie}});
		csrfToken = linkedSession.json().csrfToken;
		expect(linkedSession.json().signedIn).toBe(true);
		expect((await app.inject({method: "GET", url: "/api/session", headers: {cookie: cookieBeforeLink}})).json().signedIn).toBe(false);
		expect((await store.pListExternalIdentities({accountId: owner.id})).map(identity => identity.provider).sort()).toEqual(["discord", "github"]);
		expect({
			events: store._events.filter(event => event.campaignId === campaignId).length,
			outbox: store._outbox.filter(entry => entry.campaignId === campaignId).length,
		}).toEqual(campaignHistoryBeforeLink);

		const unlinkObserverSocket = new FakeSocket();
		app.hubRealtime.addConnection({
			socket: unlinkObserverSocket,
			account: observer.account,
			session: observer.session,
			membership: observer.membership,
			campaignId,
			protocolVersion: "6",
		});
		unlinkObserverSocket.sent.length = 0;
		const githubIdentity = (await store.pListExternalIdentities({accountId: owner.id}))
			.find(identity => identity.provider === "github");
		const cookieBeforeUnlink = cookie;
		const unlinkKey = "oauth-unlink";
		const unlink = await app.inject({
			method: "DELETE",
			url: `/api/account/identities/${githubIdentity.id}`,
			headers: getHeaders(unlinkKey),
		});
		expect(unlink.statusCode).toBe(200);
		expect(unlinkObserverSocket.closeCalls).toContainEqual({code: 1011, reason: "Roster refresh required"});
		const unlinkedToken = getSetCookie(unlink, "__Host-hub_session");
		expect(unlinkedToken).toBeTruthy();
		expect((await store.pListExternalIdentities({accountId: owner.id})).map(identity => identity.provider)).toEqual(["discord"]);
		const unlinkResult = unlink.json();
		cookie = `__Host-hub_session=${unlinkedToken}`;
		csrfToken = unlinkResult.csrfToken;
		expect((await app.inject({method: "GET", url: "/api/session", headers: {cookie}})).json().signedIn).toBe(true);
		expect((await app.inject({method: "GET", url: "/api/session", headers: {cookie: cookieBeforeUnlink}})).json().signedIn).toBe(false);
		const beforeLostResponseRetry = {
			audit: store._audit.filter(entry => entry.actorAccountId === owner.id).length,
			events: store._events.filter(event => event.campaignId === campaignId).length,
			outbox: store._outbox.filter(entry => entry.campaignId === campaignId).length,
		};
		const unlinkRetry = await app.inject({
			method: "DELETE",
			url: `/api/account/identities/${githubIdentity.id}`,
			headers: getHeaders(unlinkKey),
		});
		expect(unlinkRetry.statusCode).toBe(200);
		expect(unlinkRetry.json()).toEqual(unlinkResult);
		expect(getSetCookie(unlinkRetry, "__Host-hub_session")).toBe(unlinkedToken);
		expect({
			audit: store._audit.filter(entry => entry.actorAccountId === owner.id).length,
			events: store._events.filter(event => event.campaignId === campaignId).length,
			outbox: store._outbox.filter(entry => entry.campaignId === campaignId).length,
		}).toEqual(beforeLostResponseRetry);
		expect({
			events: store._events.filter(event => event.campaignId === campaignId).length,
			outbox: store._outbox.filter(entry => entry.campaignId === campaignId).length,
		}).toEqual(campaignHistoryBeforeLink);
	});
});
