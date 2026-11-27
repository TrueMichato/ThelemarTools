import crypto from "node:crypto";

import {createHubApp} from "../../../server/src/app.js";
import {MemoryHubStore} from "../../../server/src/memory-hub-store.js";
import {
	getHubLoggerOptions,
	getSafeRejectionErrorCode,
	getSafeRejectionLog,
	getSafeRequestId,
	getSafeRequestLog,
	HUB_LOG_REDACT_PATHS,
	HUB_UNRECOGNIZED_REJECTION_CODE,
	HubMetrics,
} from "../../../server/src/observability.js";

const APP_ORIGIN = "https://tools.example";

function getSetCookie (response, name) {
	return (response.cookies || []).find(cookie => cookie.name === name)?.value;
}

describe("Hub observability", () => {
	it("accepts only bounded request ids and emits route-template metrics", () => {
		expect(getSafeRequestId({headers: {"x-request-id": "request-123"}})).toBe("request-123");
		expect(getSafeRequestId({headers: {"x-request-id": "bad request"}})).toBeNull();
		expect(getSafeRequestId({headers: {"x-request-id": "x".repeat(101)}})).toBeNull();
		let now = 1_000;
		const metrics = new HubMetrics({fnNow: () => now});
		metrics.observeRequest({method: "GET", route: "/api/characters/:characterId", statusCode: 200, durationMs: 12});
		metrics.observeAuth({provider: "github", outcome: "succeeded"});
		now += 1_000;
		const text = metrics.toPrometheus({
			operational: {outboxPending: 2, outboxFailed: 1, lastBackupAgeSeconds: -1},
			websocketConnections: 3,
			dispatcher: {lastBatchCount: 4},
		});

		expect(text).toContain(`route="/api/characters/:characterId"`);
		expect(text).toContain("hub_http_requests_total");
		expect(text).toContain(`hub_auth_outcomes_total{provider="github",outcome="succeeded"} 1`);
		expect(text).toContain("hub_outbox_pending 2");
		expect(text).toContain("hub_expired_invite_contexts 0");
		expect(text).toContain("hub_websocket_connections 3");
		expect(text).toContain("hub_last_backup_age_seconds -1");
	});

	it("strips OAuth and other query strings from structured request logs", () => {
		expect(getSafeRequestLog({
			method: "GET",
			url: "/auth/github/callback?code=SECRET_OAUTH_CODE&state=SECRET_STATE",
			headers: {host: "tools.example"},
			ip: "127.0.0.1",
			socket: {remotePort: 1234},
		})).toEqual({
			method: "GET",
			url: "/auth/github/callback",
			host: "tools.example",
			remoteAddress: "127.0.0.1",
			remotePort: 1234,
		});
	});

	it("redacts authentication and mutation credentials", () => {
		for (const path of [
			"req.headers.authorization",
			"req.headers.cookie",
			`req.headers["x-csrf-token"]`,
			`req.headers["idempotency-key"]`,
			`res.headers["set-cookie"]`,
			"codeVerifier",
			"pkceVerifier",
			"oidcNonce",
			"accessToken",
			"refreshToken",
			"idToken",
			"clientSecret",
			"inviteToken",
			"retryToken",
			"inviteContextId",
		]) expect(HUB_LOG_REDACT_PATHS).toContain(path);
	});

	it("protects metrics with a separate bearer token and returns Prometheus text", async () => {
		const token = "m".repeat(32);
		const app = await createHubApp({
			store: new MemoryHubStore(),
			oauthProvider: {getAuthorizationUrl: () => "", pExchangeCode: async () => ({})},
			config: {
				appOrigin: "https://tools.example",
				cookieSecret: "x".repeat(32),
				csrfSecret: "y".repeat(32),
				metricsToken: token,
			},
		});
		try {
			expect((await app.inject({method: "GET", url: "/api/metrics"})).statusCode).toBe(401);
			const response = await app.inject({
				method: "GET",
				url: "/api/metrics",
				headers: {authorization: `Bearer ${token}`, "x-request-id": "metrics-probe"},
			});
			expect(response.statusCode).toBe(200);
			expect(response.headers["content-type"]).toContain("text/plain");
			expect(response.headers["x-request-id"]).toBe("metrics-probe");
			expect(response.body).toContain("hub_process_uptime_seconds");
		} finally {
			await app.close();
		}
	});

	it("reduces rejection payloads to a bounded stable error code", () => {
		expect(getSafeRejectionErrorCode(JSON.stringify({error: "RULES_VERSION_STALE", message: "Secret Mira", details: {name: "Secret Mira"}}))).toBe("RULES_VERSION_STALE");
		expect(getSafeRejectionErrorCode(Buffer.from(JSON.stringify({error: "CONTENT_POLICY_VIOLATION"})))).toBe("CONTENT_POLICY_VIOLATION");
		expect(getSafeRejectionErrorCode({error: "POLICY_VERSION_STALE"})).toBe("POLICY_VERSION_STALE");
		for (const payload of [
			JSON.stringify({error: "Character Secret Mira was rejected"}),
			JSON.stringify({error: "lowercase_code"}),
			JSON.stringify({error: `A${"B".repeat(64)}`}),
			JSON.stringify({message: "no code"}),
			JSON.stringify({error: "PADDED", filler: "x".repeat(70 * 1024)}),
			"<html>Secret Mira</html>",
			"",
			null,
			undefined,
		]) expect(getSafeRejectionErrorCode(payload)).toBe(HUB_UNRECOGNIZED_REJECTION_CODE);
		expect(getSafeRejectionLog({method: "post /x", route: "/api/characters/abc?x=1", statusCode: 409, errorCode: "secret"}))
			.toEqual({method: "OTHER", route: "unknown", statusCode: 409, errorCode: HUB_UNRECOGNIZED_REJECTION_CODE});
	});

	it("logs only method, route template, status, and stable code for rejected mutations", async () => {
		const lines = [];
		const identity = {
			provider: "github",
			providerSubject: "rejection-log-subject",
			login: "rejection-log-login",
			displayName: "Rejection Log Player",
			email: "secret.player@example.com",
		};
		const store = new MemoryHubStore();
		await store.pUpsertOAuthAccount(identity);
		const app = await createHubApp({
			store,
			logger: getHubLoggerOptions({level: "info", stream: {write: line => lines.push(line)}}),
			oauthProvider: {
				getAuthorizationUrl: ({state}) => `https://github.example/authorize?state=${state}`,
				pExchangeCode: async () => identity,
			},
			config: {
				appOrigin: APP_ORIGIN,
				cookieSecret: "cookie-secret-at-least-thirty-two-characters",
				csrfSecret: "csrf-secret-at-least-thirty-two-characters--",
			},
		});
		try {
			const start = await app.inject({method: "GET", url: "/auth/github/start"});
			const state = new URL(start.headers.location).searchParams.get("state");
			const callback = await app.inject({
				method: "GET",
				url: `/auth/github/callback?code=code&state=${state}`,
				headers: {cookie: `__Host-hub_oauth=${getSetCookie(start, "__Host-hub_oauth")}`},
			});
			const sessionToken = getSetCookie(callback, "__Host-hub_session");
			const cookie = `__Host-hub_session=${sessionToken}`;
			const {csrfToken} = (await app.inject({method: "GET", url: "/api/session", headers: {cookie}})).json();
			const headers = idempotencyKey => ({
				cookie,
				origin: APP_ORIGIN,
				"x-csrf-token": csrfToken,
				"x-hub-protocol-version": "3",
				"idempotency-key": idempotencyKey,
			});
			const campaign = (await app.inject({method: "POST", url: "/api/campaigns", headers: headers("log-campaign"), payload: {name: "Hidden Vale Campaign"}})).json().campaign;
			const payload = {
				clientImportId: "log-import-secret",
				campaignId: campaign.id,
				schemaVersion: 1,
				data: {name: "Secret Mira Nightshade", notes: {backstory: "Private backstory phrase"}},
			};
			const created = await app.inject({method: "POST", url: "/api/characters", headers: headers("log-create-key"), payload});
			expect(created.statusCode).toBe(201);
			const characterId = created.json().character.id;
			const reused = await app.inject({
				method: "POST",
				url: "/api/characters?trace=query-secret",
				headers: headers("log-create-key"),
				payload: {...payload, clientImportId: "log-import-other", data: {name: "Other Secret Name"}},
			});
			expect(reused.statusCode).toBe(409);
			expect(reused.json().error).toBe("IDEMPOTENCY_KEY_REUSED");
			const badCsrf = await app.inject({
				method: "POST",
				url: `/api/characters/${characterId}/lease`,
				headers: {...headers("log-lease-key"), "x-csrf-token": "forged-csrf-token-value"},
				payload: {},
			});
			expect(badCsrf.statusCode).toBe(403);
			const missingRead = await app.inject({method: "GET", url: `/api/characters/${crypto.randomUUID()}`, headers: {cookie, "x-hub-protocol-version": "3"}});
			expect(missingRead.statusCode).toBeGreaterThanOrEqual(400);

			const records = lines.map(line => JSON.parse(line));
			const rejections = records.filter(record => record.hubRejection).map(record => record.hubRejection);
			expect(rejections).toEqual([
				{method: "POST", route: "/api/characters", statusCode: 409, errorCode: "IDEMPOTENCY_KEY_REUSED"},
				{method: "POST", route: "/api/characters/:characterId/lease", statusCode: 403, errorCode: "INVALID_CSRF"},
			]);
			for (const record of records.filter(record => record.hubRejection)) {
				expect(Object.keys(record).sort()).toEqual(["hostname", "hubRejection", "level", "msg", "pid", "reqId", "time"]);
				const text = JSON.stringify(record);
				for (const fragment of [characterId, campaign.id, "query-secret", "trace="]) expect(text).not.toContain(fragment);
			}
			const allText = lines.join("\n");
			for (const secret of [
				"Secret Mira Nightshade",
				"Other Secret Name",
				"Private backstory phrase",
				"log-import-secret",
				"Hidden Vale Campaign",
				"log-create-key",
				"forged-csrf-token-value",
				csrfToken,
				sessionToken,
				identity.email,
				"query-secret",
			]) expect(allText).not.toContain(secret);
		} finally {
			await app.close();
		}
	});
});
