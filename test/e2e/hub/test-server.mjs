import {createHubApp, SESSION_COOKIE} from "../../../server/src/app.js";
import {AuthProviderRegistry} from "../../../server/src/auth-provider-registry.js";
import {PostgresHubStore} from "../../../server/src/postgres-hub-store.js";
import {parsePeerSourceCostsCampaignIds} from "../../../server/src/peer-source-cost-rollout.js";
import {createSemanticOperationRegistry} from "../../../server/src/semantic-operation-registry.js";
import {
	getCsrfToken,
	getPkceChallenge,
	getRandomToken,
	getSha256,
	isConstantTimeEqual,
} from "../../../server/src/security.js";
import crypto from "node:crypto";

if (process.env.NODE_ENV !== "test" || process.env.HUB_TEST_AUTH_ENABLED !== "true") {
	throw new Error(`Hub test authentication can run only with NODE_ENV=test and HUB_TEST_AUTH_ENABLED=true.`);
}

function requireEnv (name) {
	const value = process.env[name];
	if (!value) throw new Error(`Missing required environment variable ${name}.`);
	return value;
}

const appOrigin = requireEnv("HUB_APP_ORIGIN");
const cookieSecret = requireEnv("HUB_COOKIE_SECRET");
const csrfSecret = requireEnv("HUB_CSRF_SECRET");
const testAuthSecret = requireEnv("HUB_TEST_AUTH_SECRET");
const multiTargetCampaignIds = new Set();
const semanticOperationRegistry = createSemanticOperationRegistry({
	additionalTemplates: [{
		sourceEntity: {type: "ability", uid: "steadying word|phb", version: "tst-v1"},
		effectTemplateId: "ability.steadying-word.heal",
		cost: "none",
		display: {label: "Steadying Word"},
		normalizeChoice: choice => {
			if (
				!choice
				|| Object.keys(choice).some(key => key !== "amount")
				|| !Number.isInteger(choice.amount)
				|| choice.amount < 1
				|| choice.amount > 10
			) throw new Error("Invalid Campaign Hub E2E effect choice.");
			return {amount: choice.amount};
		},
		deriveOperation: ({choice}) => ({kind: "hp.heal", arguments: {amount: choice.amount}}),
	}, {
		sourceEntity: {type: "ability", uid: "shared restoration|tst", version: "tst-v1"},
		effectTemplateId: "ability.shared-restoration.heal",
		sourceCostVersion: 1,
		multiTarget: {contractVersion: 1, maxTargets: 8, allowTargetNoOp: true},
		display: {label: "Shared Restoration", outcomeLabel: "Healing"},
		normalizeChoice: choice => {
			if (!choice || Object.keys(choice).length !== 1 || !Number.isSafeInteger(choice.amount) || choice.amount < 1 || choice.amount > 20) {
				throw new Error("Invalid reviewed multi-target fixture choice.");
			}
			return {amount: choice.amount};
		},
		hasSource: () => true,
		buildSourceCost: () => ({version: 1, components: [{kind: "spell_slot", pool: "standard", level: 1, amount: 1}]}),
		deriveOperation: ({choice}) => ({kind: "hp.heal", arguments: {amount: choice.amount}}),
		targetFootprint: () => ["hp"],
	}],
});
const store = PostgresHubStore.fromConnectionString({
	connectionString: requireEnv("DATABASE_URL"),
	ssl: process.env.HUB_DATABASE_SSL !== "false",
	semanticOperationRegistry,
	isAccountEntitlementsEnabled: true,
	multiTargetOperationsEnabled: campaignId => multiTargetCampaignIds.has(campaignId),
	multiTargetCollectionTtlMs: 60_000,
	peerSourceCostsEnabled: parsePeerSourceCostsCampaignIds(
		process.env.HUB_PEER_SOURCE_COSTS_CAMPAIGN_IDS,
		{allowWildcard: true},
	),
});
await store.pCheckHealth();
const trustedProxies = (process.env.HUB_TRUST_PROXY || "").split(",").map(it => it.trim()).filter(Boolean);
const deterministicProviderDefinitions = Object.freeze([
	{slug: "github", label: "GitHub", subject: "101", pkce: "S256", oidcNonce: false},
	{slug: "discord", label: "Discord", subject: "202", pkce: false, oidcNonce: false},
	{slug: "google", label: "Google", subject: "google-e2e-303", pkce: "S256", oidcNonce: true},
]);
const pendingCodes = new Map();
const nextProviderSubjects = new Map();
const deterministicProviders = deterministicProviderDefinitions.map(definition => ({
	slug: definition.slug,
	label: definition.label,
	startPath: `/auth/${definition.slug}/start`,
	callbackPath: `/auth/${definition.slug}/callback`,
	capabilities: {pkce: definition.pkce, oidcNonce: definition.oidcNonce},
	getAuthorizationUrl: ({state, codeChallenge, nonce, redirectUri}) => {
		const code = `hub-e2e-${definition.slug}-code-${getRandomToken(8)}`;
		pendingCodes.set(code, {codeChallenge, nonce, redirectUri});
		const url = new URL(`/auth/__test/${definition.slug}/authorize`, appOrigin);
		url.searchParams.set("state", state);
		url.searchParams.set("code", code);
		url.searchParams.set("redirect_uri", redirectUri);
		if (codeChallenge) url.searchParams.set("code_challenge", codeChallenge);
		if (nonce) url.searchParams.set("nonce", nonce);
		return url.href;
	},
	pExchangeCodeForIdentity: async ({code, codeVerifier, nonce, redirectUri}) => {
		const pending = pendingCodes.get(code);
		pendingCodes.delete(code);
		if (
			!pending
			|| pending.redirectUri !== redirectUri
			|| redirectUri !== `${appOrigin}/auth/${definition.slug}/callback`
			|| (definition.pkce === "S256" && getPkceChallenge(codeVerifier) !== pending.codeChallenge)
			|| (definition.pkce === false && (codeVerifier != null || pending.codeChallenge != null))
			|| (definition.oidcNonce && (nonce !== pending.nonce || !nonce))
			|| (!definition.oidcNonce && (nonce != null || pending.nonce != null))
		) throw new Error("Invalid deterministic provider exchange.");
		const subject = nextProviderSubjects.get(definition.slug) || definition.subject;
		nextProviderSubjects.delete(definition.slug);
		return {
			provider: definition.slug,
			subject,
			handle: definition.slug === "google" ? null : `hub-e2e-${definition.slug}`,
			displayName: `Hub E2E ${definition.label}`,
		};
	},
}));
const authProviderRegistry = new AuthProviderRegistry({
	registrations: deterministicProviders.map(provider => ({status: "available", provider})),
});
const providerAccounts = new Map();
for (const definition of deterministicProviderDefinitions.filter(({slug}) => slug !== "google")) {
	const account = await store.pUpsertOAuthAccount({
		provider: definition.slug,
		providerSubject: definition.subject,
		displayName: `Hub E2E ${definition.label}`,
		handle: `hub-e2e-${definition.slug}`,
	});
	providerAccounts.set(definition.slug, account);
}
const operatorAccount = providerAccounts.get("github");
await store.pReconcileConfiguredOperatorEntitlements({accountIds: [operatorAccount.id]});

const app = await createHubApp({
	store,
	authProviderRegistry,
	logger: false,
	isStartOutboxDispatcher: true,
	config: {
		appOrigin,
		cookieSecret,
		csrfSecret,
		inviteTokenSecrets: [
			requireEnv("HUB_INVITE_TOKEN_SECRET"),
			...(process.env.HUB_INVITE_TOKEN_PREVIOUS_SECRETS || "").split(",").map(it => it.trim()).filter(Boolean),
		],
		trustProxy: trustedProxies.length ? trustedProxies : false,
		metricsToken: requireEnv("HUB_METRICS_TOKEN"),
		isInviteAccountAdmissionEnabled: true,
		isCampaignRulesPolicyEnabled: true,
		isPartyStashSelfServiceWithdrawEnabled: true,
		isAccountEntitlementsEnabled: true,
		isAccountIdentityLinkingEnabled: true,
		isDmTypedActionsEnabled: true,
		identityRetentionRequiredProviders: ["github"],
		operatorAccountIds: [operatorAccount.id],
		isOperatorReconciliationComplete: true,
	},
});

app.post("/auth/__test/multi-target-campaign", {
	schema: {body: {
		type: "object",
		required: ["campaignId"],
		additionalProperties: false,
		properties: {campaignId: {type: "string", format: "uuid"}},
	}},
}, async (request, reply) => {
	if (!isConstantTimeEqual(request.headers["x-hub-test-auth"], testAuthSecret)) return reply.code(404).send({error: "NOT_FOUND"});
	multiTargetCampaignIds.add(request.body.campaignId);
	return {ok: true};
});

for (const definition of deterministicProviderDefinitions) {
	app.post(`/auth/__test/${definition.slug}/next-subject`, {
		schema: {
			body: {
				type: "object",
				required: ["subject"],
				additionalProperties: false,
				properties: {subject: {type: "string", minLength: 1, maxLength: 255}},
			},
		},
	}, async (request, reply) => {
		if (!isConstantTimeEqual(request.headers["x-hub-test-auth"], testAuthSecret)) {
			return reply.code(404).send({error: "NOT_FOUND"});
		}
		nextProviderSubjects.set(definition.slug, request.body.subject);
		return {ok: true};
	});

	app.get(`/auth/__test/${definition.slug}/authorize`, {
		schema: {
			querystring: {
				type: "object",
				required: [
					"state",
					"code",
					"redirect_uri",
					...(definition.pkce ? ["code_challenge"] : []),
					...(definition.oidcNonce ? ["nonce"] : []),
				],
				additionalProperties: false,
				properties: {
					state: {type: "string", minLength: 1, maxLength: 512},
					code: {type: "string", minLength: 1, maxLength: 200},
					redirect_uri: {type: "string", const: `${appOrigin}/auth/${definition.slug}/callback`},
					...(definition.pkce ? {code_challenge: {type: "string", minLength: 43, maxLength: 128}} : {}),
					...(definition.oidcNonce ? {nonce: {type: "string", minLength: 32, maxLength: 512}} : {}),
				},
			},
		},
	}, async (request, reply) => {
		const callback = new URL(request.query.redirect_uri);
		callback.searchParams.set("code", request.query.code);
		callback.searchParams.set("state", request.query.state);
		return reply.redirect(callback.href);
	});
}

app.post("/auth/__test/session", {
	schema: {
		body: {
			type: "object",
			required: ["providerSubject", "displayName"],
			additionalProperties: false,
			properties: {
				providerSubject: {type: "string", minLength: 1, maxLength: 100},
				displayName: {type: "string", minLength: 1, maxLength: 100},
				grantCampaignCreate: {type: "boolean"},
			},
		},
	},
}, async (request, reply) => {
	if (!isConstantTimeEqual(request.headers["x-hub-test-auth"], testAuthSecret)) {
		return reply.code(404).send({error: "NOT_FOUND"});
	}
	const account = await store.pUpsertOAuthAccount({
		provider: "hub-test",
		providerSubject: request.body.providerSubject,
		displayName: request.body.displayName,
	});
	if (request.body.grantCampaignCreate !== false) {
		await store._pool.query(`
			INSERT INTO hub.account_entitlements (
				id, account_id, entitlement_name, source
			)
			VALUES ($1, $2, 'campaign:create', 'test_auth')
			ON CONFLICT (account_id, entitlement_name) WHERE revoked_at IS NULL DO NOTHING
		`, [crypto.randomUUID(), account.id]);
	}
	const token = getRandomToken();
	const [identity] = await store.pListExternalIdentities({accountId: account.id});
	const session = await store.pCreateSession({
		accountId: account.id,
		tokenHash: getSha256(token),
		expiresAt: new Date(Date.now() + 60 * 60 * 1000),
		userAgent: request.headers["user-agent"] || "Hub E2E",
		authenticatedViaIdentityId: identity.id,
	});
	await store._pool.query(`
		UPDATE hub.sessions
		SET recent_reauthenticated_at = clock_timestamp()
		WHERE id = $1
	`, [session.id]);
	reply.setCookie(SESSION_COOKIE, token, {
		path: "/",
		httpOnly: true,
		sameSite: "lax",
		secure: true,
		signed: true,
		maxAge: 60 * 60,
	});
	return {
		signedIn: true,
		account,
		entitlements: await store.pGetOwnEntitlements({accountId: account.id}),
		csrfToken: getCsrfToken({csrfSecret, sessionId: session.id}),
	};
});

await app.listen({
	host: process.env.HUB_HOST || "0.0.0.0",
	port: Number(process.env.HUB_PORT || 5052),
});

const pClose = async signal => {
	app.log.info({signal}, "Stopping Campaign Hub test BFF");
	await app.close();
	await store.pClose();
	process.exit(0);
};

process.once("SIGINT", () => void pClose("SIGINT"));
process.once("SIGTERM", () => void pClose("SIGTERM"));
