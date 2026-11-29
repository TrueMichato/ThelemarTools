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
	FALLBACK_TEMPLATE_CONTRACTS_PATH,
	PROTOCOL_7_LEGS,
	PROTOCOL_7_WORKFLOW_KEYS,
	getFallbackDescriptor,
	getProtocol7RunFields,
	parseCampaignRulesCatalog,
	parseFallbackTemplateContracts,
	parseSemanticModifierOperationKinds,
} from "../../../server/scripts/recovery-qualification/p7-contract.mjs";
import {
	getProtocol7Policies,
	pRunProtocol7FallbackLeg,
	pRunProtocol7HandoffWrites,
} from "../../../server/scripts/recovery-qualification/p7-workflows.mjs";
import {PROTOCOL_7_CANDIDATE_APP_FLAGS, getProtocol7WriterOptions} from "../../../server/scripts/recovery-qualification/m-writer.mjs";
import {COUNTER_PACK_OPERATION_KINDS, NAMED_MODIFIER_V2_OPERATION_KINDS} from "./release-recovery-fixtures.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const COOKIE_SECRET = "c".repeat(32);
const ALL_OPERATION_KINDS = Object.freeze([...NAMED_MODIFIER_V2_OPERATION_KINDS, ...COUNTER_PACK_OPERATION_KINDS]);
const DM_TYPED_ACTIONS_ENV = "HUB_DM_TYPED_ACTIONS_ENABLED";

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

async function pWriteCandidate ({kindTable = NAMED_MODIFIER_KIND_TABLE} = {}) {
	const kinds = parseSemanticModifierOperationKinds(getSource("js/hub/hub-semantic-operations.js"));
	const rulesCatalog = parseCampaignRulesCatalog(getSource("js/hub/hub-campaign-rules.js"));
	// Peer-source costs are enrolled everywhere so the peer-targeting enforcement check can reach the rule.
	const store = new MemoryHubStore({peerSourceCostsEnabled: true});
	// The candidate app runs the harness's own candidate flags (m-writer.mjs), including the dark typed-actions gate.
	const candidate = await pCreateApp(store, PROTOCOL_7_CANDIDATE_APP_FLAGS);
	try {
		const protocol7 = await pRunProtocol7HandoffWrites({
			store,
			pRequest: candidate.pRequest,
			sign,
			cookieSecret: COOKIE_SECRET,
			kinds,
			kindTable,
			policies: getProtocol7Policies(rules),
			legacyPeerTargetingKey: rulesCatalog.legacyPeerTargetingKey,
		});
		return {kinds, rulesCatalog, store, handoff: JSON.parse(JSON.stringify({protocol7}))};
	} finally {
		await candidate.app.close();
	}
}

async function pRunLeg ({store, handoff, phase, flags, fallbackDescriptor, kindTable = NAMED_MODIFIER_KIND_TABLE}) {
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
			kindTable,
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

const getCounterCheckIds = (result, suffix) => result.checks
	.filter(check => COUNTER_PACK_OPERATION_KINDS.some(kind => check.id.startsWith(`${kind}.`) || check.id.startsWith(`${kind}:`)) && check.id.endsWith(suffix))
	.map(check => check.id);

const getLegFlags = leg => ({
	isCampaignRulesPolicyEnabled: leg.env.HUB_CAMPAIGN_RULES_POLICY_ENABLED === "true",
	isPartyStashSelfServiceWithdrawEnabled: leg.env.HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED === "true",
});

describe("protocol-7 recovery qualification scenarios (in-process)", () => {
	it("writes the candidate history and passes both fallback stash switch legs", async () => {
		const {kinds, rulesCatalog, store, handoff} = await pWriteCandidate();
		expect(kinds).toEqual([...ALL_OPERATION_KINDS]);
		expect(Object.keys(handoff.protocol7.kindRecords)).toEqual(kinds);
		// The typed-actions gate is on for the candidate writer only; neither fallback leg's switch env carries it.
		expect(PROTOCOL_7_CANDIDATE_APP_FLAGS.isDmTypedActionsEnabled).toBe(true);
		for (const leg of PROTOCOL_7_LEGS) {
			expect(leg.env).not.toHaveProperty(DM_TYPED_ACTIONS_ENV);
			expect(getLegFlags(leg)).not.toHaveProperty("isDmTypedActionsEnabled");
		}

		const templateContracts = parseFallbackTemplateContracts(fs.readFileSync(path.join(REPO_ROOT, FALLBACK_TEMPLATE_CONTRACTS_PATH), "utf8"));
		const fallbackDescriptor = getFallbackDescriptor({operationKinds: kinds, rulesCatalog, templateContracts});
		expect(fallbackDescriptor.descriptorVersion).toBe(2);
		const legResults = [];
		for (const leg of PROTOCOL_7_LEGS) legResults.push(await pRunLeg({store, handoff, phase: leg.phase, flags: getLegFlags(leg), fallbackDescriptor}));

		for (const result of legResults) {
			expect(result.workflows).toEqual(Object.fromEntries(PROTOCOL_7_WORKFLOW_KEYS.map(key => [key, true])));
			expect(result.observations).toEqual({catalog2Fixture: true, withdrawReplay: true, legacyPeerTargetingKey: true, kindsVerified: kinds});
			expect(result.checks.every(check => check.ok)).toBe(true);
			// Every counter kind is read back on the fallback with its Sheet-visible state and its event detail,
			// and, because the fallback runs the typed-actions gate dark, its replays are refused unchanged.
			for (const kind of COUNTER_PACK_OPERATION_KINDS) {
				expect(result.checks.some(check => check.id.startsWith(`${kind}.`) && check.id.endsWith(":fallback-counters"))).toBe(true);
				expect(result.checks.some(check => check.id.startsWith(`${kind}.`) && check.id.endsWith(":fallback-event"))).toBe(true);
			}
			expect(result.checks.find(check => check.id === "meta:dm-typed-actions")).toMatchObject({ok: true, detail: {advertised: false}});
			expect(getCounterCheckIds(result, ":replay-refused-dark").length).toBeGreaterThanOrEqual(COUNTER_PACK_OPERATION_KINDS.length);
			expect(getCounterCheckIds(result, ":replay")).toEqual([]);
		}
		expect(legResults.map(result => result.switches.stashSelfServiceWithdraw)).toEqual([false, true]);

		// Control: the same fallback code with the gate lit replays every counter action with its original outcome.
		const [offLeg] = PROTOCOL_7_LEGS;
		const lit = await pRunLeg({store, handoff, phase: offLeg.phase, flags: {...getLegFlags(offLeg), isDmTypedActionsEnabled: true}, fallbackDescriptor});
		expect(lit.observations.kindsVerified).toEqual(kinds);
		expect(lit.checks.find(check => check.id === "meta:dm-typed-actions")).toMatchObject({ok: true, detail: {advertised: true}});
		expect(getCounterCheckIds(lit, ":replay").length).toBeGreaterThanOrEqual(COUNTER_PACK_OPERATION_KINDS.length);
		expect(getCounterCheckIds(lit, ":replay-refused-dark")).toEqual([]);

		const fields = getProtocol7RunFields({
			baseContract: {protocolVersion: "7"},
			baseWorkflows: {},
			preflight: {operationKinds: kinds, rulesCatalog, templateContracts, fallbackDescriptor},
			legResults,
			exactConfigurationSha256: "0".repeat(64),
		});
		expect(fields.contract.rulesPolicyHistory.switchStatesQualified).toEqual({rulesPolicy: [true], stashSelfServiceWithdraw: [false, true]});
		expect(fields.contract.namedModifierHistory.operationKinds).toEqual([...ALL_OPERATION_KINDS]);
		expect(fields.contract.sourceTemplateContracts).toEqual(templateContracts.sourceTemplateContracts);
		expect(fields.contract.effectTemplateIds).toEqual(templateContracts.effectTemplateIds);
		expect(fields.phases.map(leg => leg.checkCount)).toEqual(legResults.map(result => result.checks.length));
		expect(fields.phases.every(leg => leg.checkCount > 0)).toBe(true);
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

		// A table missing one counter row fails closed, naming the kind, on both sides before any request.
		const withoutHitDiceRestore = Object.fromEntries(Object.entries(NAMED_MODIFIER_KIND_TABLE).filter(([kind]) => kind !== "hit_dice.restore"));
		await expect(pRunLeg({store, handoff, phase: offLeg.phase, flags: getLegFlags(offLeg), fallbackDescriptor, kindTable: withoutHitDiceRestore}))
			.rejects.toThrow("Operation kind \"hit_dice.restore\" has no candidate writer");
		await expect(pWriteCandidate({kindTable: withoutHitDiceRestore})).rejects.toThrow("Operation kind \"hit_dice.restore\" has no candidate writer");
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
