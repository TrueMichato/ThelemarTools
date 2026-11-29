// In-process run of the protocol-7 qualification scenarios against MemoryHubStore. The real harness drives
// the same functions against PostgreSQL, the candidate app and the fallback BFF image; this proves the
// candidate writes, every fallback check and both stash switch legs agree with the product contract
// without Docker.
import fs from "node:fs";
import path from "node:path";
import {sign} from "@fastify/cookie";
import {createHubApp} from "../../../server/src/app.js";
import {MemoryHubStore} from "../../../server/src/memory-hub-store.js";
import * as rules from "../../../js/hub/hub-campaign-rules.js";
import {QUALIFICATION_APP_ORIGIN} from "../../../server/scripts/recovery-qualification/workflows.mjs";
import {NAMED_MODIFIER_KIND_TABLE} from "../../../server/scripts/recovery-qualification/named-modifier-kinds.mjs";
import {
	PROTOCOL_7_LEGS,
	PROTOCOL_7_WORKFLOW_KEYS,
	getProtocol7RunFields,
	parseCampaignRulesCatalog,
	parseSemanticModifierOperationKinds,
} from "../../../server/scripts/recovery-qualification/p7-contract.mjs";
import {
	getProtocol7Policies,
	pRunProtocol7FallbackLeg,
	pRunProtocol7HandoffWrites,
} from "../../../server/scripts/recovery-qualification/p7-workflows.mjs";
import {getProtocol7WriterOptions} from "../../../server/scripts/recovery-qualification/m-writer.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const COOKIE_SECRET = "c".repeat(32);

function getSource (relative) {
	return fs.readFileSync(path.join(REPO_ROOT, relative), "utf8");
}

async function pCreateApp (store, flags) {
	const app = await createHubApp({
		store,
		oauthProvider: {getAuthorizationUrl: ({state}) => `https://oauth.invalid/?state=${state}`, pExchangeCode: async () => { throw new Error("unused"); }},
		config: {appOrigin: QUALIFICATION_APP_ORIGIN, cookieSecret: COOKIE_SECRET, csrfSecret: "s".repeat(32), inviteTokenSecret: "i".repeat(32), ...flags},
	});
	const pRequest = async ({method, url, headers, payload}) => {
		const response = await app.inject({method, url, headers, ...(payload === undefined ? {} : {payload})});
		let body;
		try { body = response.json(); } catch { body = null; }
		return {statusCode: response.statusCode, body};
	};
	return {app, pRequest};
}

async function pWriteCandidate () {
	const kinds = parseSemanticModifierOperationKinds(getSource("js/hub/hub-semantic-operations.js"));
	const rulesCatalog = parseCampaignRulesCatalog(getSource("js/hub/hub-campaign-rules.js"));
	// Peer-source costs are enrolled everywhere so the peer-targeting enforcement check can reach the rule.
	const store = new MemoryHubStore({peerSourceCostsEnabled: true});
	const candidate = await pCreateApp(store, {isCampaignRulesPolicyEnabled: true, isPartyStashSelfServiceWithdrawEnabled: true});
	try {
		const protocol7 = await pRunProtocol7HandoffWrites({
			store,
			pRequest: candidate.pRequest,
			sign,
			cookieSecret: COOKIE_SECRET,
			kinds,
			kindTable: NAMED_MODIFIER_KIND_TABLE,
			policies: getProtocol7Policies(rules),
			legacyPeerTargetingKey: rulesCatalog.legacyPeerTargetingKey,
		});
		return {kinds, rulesCatalog, store, handoff: JSON.parse(JSON.stringify({protocol7}))};
	} finally {
		await candidate.app.close();
	}
}

async function pRunLeg ({store, handoff, phase, flags, fallbackDescriptor}) {
	const fallback = await pCreateApp(store, flags);
	try {
		return await pRunProtocol7FallbackLeg({
			store,
			enrolledStore: store,
			pCountEvents: async () => store._events.length,
			pRequest: fallback.pRequest,
			sign,
			cookieSecret: COOKIE_SECRET,
			handoff,
			phase,
			kindTable: NAMED_MODIFIER_KIND_TABLE,
			pGetRecoveryCompatibility: async (queryable, options) => ({
				compatible: options?.fallbackDescriptor === fallbackDescriptor,
				blockers: options?.fallbackDescriptor === fallbackDescriptor ? [] : ["descriptor-not-forwarded"],
			}),
			queryable: null,
			fallbackDescriptor,
		});
	} finally {
		await fallback.app.close();
	}
}

const getLegFlags = leg => ({
	isCampaignRulesPolicyEnabled: leg.env.HUB_CAMPAIGN_RULES_POLICY_ENABLED === "true",
	isPartyStashSelfServiceWithdrawEnabled: leg.env.HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED === "true",
});

describe("protocol-7 recovery qualification scenarios (in-process)", () => {
	it("writes the candidate history and passes both fallback stash switch legs", async () => {
		const {kinds, rulesCatalog, store, handoff} = await pWriteCandidate();
		expect(Object.keys(handoff.protocol7.kindRecords)).toEqual(kinds);

		const fallbackDescriptor = {descriptorVersion: 1, namedModifierOperationKinds: kinds, rulesCatalogVersions: rulesCatalog.catalogVersions, legacyPeerTargetingKey: rulesCatalog.legacyPeerTargetingKey};
		const legResults = [];
		for (const leg of PROTOCOL_7_LEGS) legResults.push(await pRunLeg({store, handoff, phase: leg.phase, flags: getLegFlags(leg), fallbackDescriptor}));

		for (const result of legResults) {
			expect(result.workflows).toEqual(Object.fromEntries(PROTOCOL_7_WORKFLOW_KEYS.map(key => [key, true])));
			expect(result.observations).toEqual({catalog2Fixture: true, withdrawReplay: true, legacyPeerTargetingKey: true, kindsVerified: kinds});
			expect(result.checks.every(check => check.ok)).toBe(true);
		}
		expect(legResults.map(result => result.switches.stashSelfServiceWithdraw)).toEqual([false, true]);

		const fields = getProtocol7RunFields({
			baseContract: {protocolVersion: "7"},
			baseWorkflows: {},
			preflight: {operationKinds: kinds, rulesCatalog, fallbackDescriptor},
			legResults,
			exactConfigurationSha256: "0".repeat(64),
		});
		expect(fields.contract.rulesPolicyHistory.switchStatesQualified).toEqual({rulesPolicy: [true], stashSelfServiceWithdraw: [false, true]});
		expect(fields.contract.namedModifierHistory.operationKinds).toEqual(kinds);
	}, 120_000);

	it("fails a leg whose fallback BFF does not run the leg's stash switch state", async () => {
		const {store, handoff} = await pWriteCandidate();
		const [offLeg, onLeg] = PROTOCOL_7_LEGS;
		const fallbackDescriptor = {descriptorVersion: 1};
		await expect(pRunLeg({store, handoff, phase: onLeg.phase, flags: getLegFlags(offLeg), fallbackDescriptor}))
			.rejects.toThrow("Qualification check failed");
		await expect(pRunLeg({store, handoff, phase: offLeg.phase, flags: {isCampaignRulesPolicyEnabled: false, isPartyStashSelfServiceWithdrawEnabled: false}, fallbackDescriptor}))
			.rejects.toThrow("Qualification check failed");
		await expect(pRunLeg({store, handoff, phase: offLeg.phase, flags: getLegFlags(offLeg), fallbackDescriptor: null}))
			.rejects.toThrow("needs the fallback descriptor");
	}, 120_000);

	it("only writes protocol-7 history when the harness passes a complete protocol-7 writer environment", () => {
		expect(getProtocol7WriterOptions({})).toBeNull();
		expect(getProtocol7WriterOptions({HUB_QUAL_PROTOCOL: "6"})).toBeNull();
		expect(getProtocol7WriterOptions({HUB_QUAL_PROTOCOL: "7", HUB_QUAL_P7_KINDS: JSON.stringify(["named_modifier.add"]), HUB_QUAL_P7_LEGACY_PEER_TARGETING_KEY: "false"}))
			.toEqual({kinds: ["named_modifier.add"], legacyPeerTargetingKey: false});
		expect(() => getProtocol7WriterOptions({HUB_QUAL_PROTOCOL: "7", HUB_QUAL_P7_LEGACY_PEER_TARGETING_KEY: "true"})).toThrow("HUB_QUAL_P7_KINDS");
		expect(() => getProtocol7WriterOptions({HUB_QUAL_PROTOCOL: "7", HUB_QUAL_P7_KINDS: "[]", HUB_QUAL_P7_LEGACY_PEER_TARGETING_KEY: "true"})).toThrow("HUB_QUAL_P7_KINDS");
		expect(() => getProtocol7WriterOptions({HUB_QUAL_PROTOCOL: "7", HUB_QUAL_P7_KINDS: JSON.stringify(["named_modifier.add"])})).toThrow("HUB_QUAL_P7_LEGACY_PEER_TARGETING_KEY");
		expect(() => getProtocol7WriterOptions({HUB_QUAL_PROTOCOL: "8"})).toThrow("Unsupported HUB_QUAL_PROTOCOL");
	});
});
