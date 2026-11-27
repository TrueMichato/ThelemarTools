import {createHubApp} from "../../../server/src/app.js";
import {MemoryHubStore} from "../../../server/src/memory-hub-store.js";
import {
	CAMPAIGN_STASH_SELF_SERVICE_RULE_ID,
	createDefaultCampaignRulesPolicy,
	withCampaignStashWithdrawalPolicy,
} from "../../../js/hub/hub-campaign-rules.js";
import {HUB_CAPABILITY_PARTY_STASH_SELF_SERVICE_WITHDRAW} from "../../../js/hub/hub-capabilities.js";

const ORIGIN = "https://tools.example";
const IDENTITIES = {
	dm: {provider: "github", providerSubject: "stash-dm", login: "stash-dm", displayName: "Stash DM"},
	player: {provider: "github", providerSubject: "stash-player", login: "stash-player", displayName: "Stash Player"},
};

function getCookie (response, name) {
	return (response.cookies || []).find(cookie => cookie.name === name)?.value;
}

describe("ADR 0021 stash withdrawal API surface", () => {
	let app;
	let store;
	let identity;
	let mutationIx;

	async function pCreateApp (config) {
		if (app) await app.close();
		app = await createHubApp({
			store,
			oauthProvider: {
				getAuthorizationUrl: ({state}) => `https://github.example/?state=${state}`,
				pExchangeCode: async () => identity,
			},
			config: {
				appOrigin: ORIGIN,
				cookieSecret: "c".repeat(32),
				csrfSecret: "s".repeat(32),
				...config,
			},
		});
	}

	beforeEach(async () => {
		app = null;
		store = new MemoryHubStore();
		for (const current of Object.values(IDENTITIES)) await store.pUpsertOAuthAccount(current);
		identity = IDENTITIES.dm;
		mutationIx = 0;
	});

	afterEach(async () => app?.close());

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
		return {...session, cookie};
	}

	function headers (session, idempotencyKey = `stash-${++mutationIx}`) {
		return {
			cookie: session.cookie,
			origin: ORIGIN,
			"x-csrf-token": session.csrfToken,
			"x-hub-protocol-version": "6",
			"idempotency-key": idempotencyKey,
		};
	}

	async function pCreateCampaign (dm) {
		return (await app.inject({
			method: "POST",
			url: "/api/campaigns",
			headers: headers(dm),
			payload: {name: "Stash Campaign"},
		})).json().campaign;
	}

	function publish ({dm, campaign, policy, expectedActiveRulesVersionId = null}) {
		return app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/rules-policy`,
			headers: headers(dm),
			payload: {policy, expectedActiveRulesVersionId},
		});
	}

	const getOptedIn = () => withCampaignStashWithdrawalPolicy(createDefaultCampaignRulesPolicy(), {enabled: true});
	const getOptedOut = () => withCampaignStashWithdrawalPolicy(createDefaultCampaignRulesPolicy(), {enabled: false});

	it.each([
		[{isCampaignRulesPolicyEnabled: true, isPartyStashSelfServiceWithdrawEnabled: true}, true],
		[{isCampaignRulesPolicyEnabled: true}, false],
		[{isPartyStashSelfServiceWithdrawEnabled: true}, false],
		[{}, false],
	])("advertises the capability separately from campaign opt-in only when the server supports it (%j)", async (config, isAdvertised) => {
		await pCreateApp(config);
		const meta = (await app.inject({method: "GET", url: "/api/meta"})).json();
		expect(meta.protocolVersion).toBe("6");
		expect(meta.capabilities.includes(HUB_CAPABILITY_PARTY_STASH_SELF_SERVICE_WITHDRAW)).toBe(isAdvertised);
		const session = await pSignIn(IDENTITIES.dm);
		expect(session.capabilities.includes(HUB_CAPABILITY_PARTY_STASH_SELF_SERVICE_WITHDRAW)).toBe(isAdvertised);
	});

	it("serves the inventory catalog and accepts an opt-in only when the capability is supported", async () => {
		await pCreateApp({isCampaignRulesPolicyEnabled: true});
		let dm = await pSignIn(IDENTITIES.dm);
		const campaign = await pCreateCampaign(dm);
		const catalogOff = (await app.inject({method: "GET", url: `/api/campaigns/${campaign.id}/rules-policy`, headers: {cookie: dm.cookie}})).json().catalog;
		expect(catalogOff.catalogVersion).toBe(1);
		expect(catalogOff.rules.map(rule => rule.id)).not.toContain(CAMPAIGN_STASH_SELF_SERVICE_RULE_ID);

		const rejected = await publish({dm, campaign, policy: getOptedIn()});
		expect(rejected.statusCode).toBe(400);
		expect(rejected.json().error).toBe("RULES_CATALOG_UNSUPPORTED");
		expect(store._campaigns.get(campaign.id).activeRulesVersionId).toBeNull();

		const optedOut = await publish({dm, campaign, policy: getOptedOut()});
		expect(optedOut.statusCode).toBe(201);
		expect(optedOut.json().rulesVersion.catalogVersion).toBe(1);
		expect(optedOut.json().rulesVersion.policy).toEqual(createDefaultCampaignRulesPolicy());

		await pCreateApp({isCampaignRulesPolicyEnabled: true, isPartyStashSelfServiceWithdrawEnabled: true});
		dm = await pSignIn(IDENTITIES.dm);
		const catalogOn = (await app.inject({method: "GET", url: `/api/campaigns/${campaign.id}/rules-policy`, headers: {cookie: dm.cookie}})).json().catalog;
		expect(catalogOn.catalogVersion).toBe(2);
		expect(catalogOn.rules.map(rule => rule.id)).toContain(CAMPAIGN_STASH_SELF_SERVICE_RULE_ID);
		const optedIn = await publish({dm, campaign, policy: getOptedIn(), expectedActiveRulesVersionId: optedOut.json().rulesVersion.id});
		expect(optedIn.statusCode).toBe(201);
		expect(optedIn.json().rulesVersion.catalogVersion).toBe(2);
		const context = (await app.inject({method: "GET", url: `/api/campaigns/${campaign.id}/context`, headers: {cookie: dm.cookie}})).json().context;
		expect(context.rulesVersion.id).toBe(optedIn.json().rulesVersion.id);
		expect(context.rulesVersion.policySummary.inventory).toEqual({selfServiceWithdrawals: true});
	});

	it("rejects the closed Withdraw intent at the schema boundary unless the capability is supported", async () => {
		const body = {
			sourceKind: "party_inventory",
			sourceId: "00000000-0000-4000-8000-000000000001",
			targetKind: "character",
			targetId: "00000000-0000-4000-8000-000000000002",
			rulesVersionId: "00000000-0000-4000-8000-000000000003",
			payload: {currency: {gp: 1}},
		};
		await pCreateApp({isCampaignRulesPolicyEnabled: true});
		let dm = await pSignIn(IDENTITIES.dm);
		let campaign = await pCreateCampaign(dm);
		const unsupported = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/transfers`,
			headers: headers(dm),
			payload: {...body, intent: "withdraw"},
		});
		expect(unsupported.statusCode).toBe(400);
		expect(unsupported.json().error).toBe("TRANSFER_INTENT_UNSUPPORTED");

		await pCreateApp({isCampaignRulesPolicyEnabled: true, isPartyStashSelfServiceWithdrawEnabled: true});
		dm = await pSignIn(IDENTITIES.dm);
		campaign = await pCreateCampaign(dm);
		for (const intent of ["request", "WITHDRAW", "", null, true]) {
			const invalid = await app.inject({
				method: "POST",
				url: `/api/campaigns/${campaign.id}/transfers`,
				headers: headers(dm),
				payload: {...body, intent},
			});
			expect(invalid.statusCode).toBe(400);
		}
	});
});
