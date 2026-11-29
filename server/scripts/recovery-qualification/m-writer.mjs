// Candidate (M) side of fallback qualification: writes protocol-6 (and, for a protocol-7 fallback,
// protocol-7) history with the candidate's own store and HTTP surface, then emits the handoff the
// fallback image must recover.
//
// Usage (from a checkout of the candidate source, after migrate.mjs has applied its schema):
//   DATABASE_URL=... HUB_DATABASE_SSL=false HUB_COOKIE_SECRET=... HUB_CSRF_SECRET=... \
//   HUB_INVITE_TOKEN_SECRET=... HUB_PEER_SOURCE_COSTS_CAMPAIGN_IDS=... \
//   HUB_MULTI_TARGET_OPERATIONS_CAMPAIGN_IDS=... HUB_QUAL_SYNTHETIC_CAMPAIGN_ID=... \
//   HUB_QUAL_EXACT_PEER_SOURCE_COSTS_CAMPAIGN_IDS=... HUB_QUAL_EXACT_MULTI_TARGET_OPERATIONS_CAMPAIGN_IDS=... \
//   node server/scripts/recovery-qualification/m-writer.mjs <handoff.json>
// For a protocol-7 qualification also set HUB_QUAL_PROTOCOL=7, HUB_QUAL_P7_KINDS (the JSON list of
// operation kinds the fallback declares) and HUB_QUAL_P7_LEGACY_PEER_TARGETING_KEY=true|false; the
// handoff then also carries `protocol7` (see p7-workflows.mjs).
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";
import {sign} from "@fastify/cookie";
import {createHubApp} from "../../src/app.js";
import {PostgresHubStore} from "../../src/postgres-hub-store.js";
import {parsePeerSourceCostsCampaignIds} from "../../src/peer-source-cost-rollout.js";
import {parseMultiTargetOperationsCampaignIds} from "../../src/multi-target-operation-rollout.js";
import {LOH_FEATURE_REFS, QUALIFICATION_APP_ORIGIN, pRunHandoffWrites} from "./workflows.mjs";
import {NAMED_MODIFIER_KIND_TABLE} from "./named-modifier-kinds.mjs";
import {getProtocol7Policies, pRunProtocol7HandoffWrites} from "./p7-workflows.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function requireEnv (name) {
	const value = process.env[name];
	if (!value) throw new Error(`Missing required environment variable ${name}.`);
	return value;
}

// The candidate writes under the superset configuration: the exact (production) configuration plus one
// synthetic campaign enrolled in both lists. The synthetic campaign carries the full multi-target
// history; the real-ID peer campaign carries singular history the fallback later drives under the
// exact configuration. When an exact peer campaign is also exact-enrolled for multi-target operations,
// it is preferred so the exact phase can also complete real-ID multi-target work.
export function getCampaignPlan ({syntheticCampaignId, exactPeerSourceCostsCampaignIds, exactMultiTargetOperationsCampaignIds, peerSourceCostsCampaignIds, multiTargetOperationsCampaignIds}) {
	const lower = ids => [...new Set(ids.map(id => id.toLowerCase()))].sort();
	const synthetic = String(syntheticCampaignId || "").toLowerCase();
	const exactPeer = lower(exactPeerSourceCostsCampaignIds);
	const exactMulti = lower(exactMultiTargetOperationsCampaignIds);
	if (!synthetic) throw new Error("A synthetic qualification campaign ID is required.");
	if (!exactPeer.length) {
		throw new Error("The exact configuration enrolls no peer-source-cost campaign; the fallback cannot be qualified under it.");
	}
	if (exactPeer.includes(synthetic) || exactMulti.includes(synthetic)) throw new Error("The synthetic campaign must not be part of the exact configuration.");
	const isSame = (a, b) => JSON.stringify(a) === JSON.stringify(b);
	if (!isSame(lower(peerSourceCostsCampaignIds), lower([...exactPeer, synthetic])) || !isSame(lower(multiTargetOperationsCampaignIds), lower([...exactMulti, synthetic]))) {
		throw new Error("The candidate configuration must be the exact configuration plus the synthetic campaign in both lists.");
	}
	const shared = exactPeer.filter(id => exactMulti.includes(id));
	const peerCampaignId = shared[0] ?? exactPeer[0];
	return {
		workflowCampaignId: synthetic,
		peerCampaignId,
		isPeerCampaignMultiTarget: shared.length > 0,
		configuredCampaignIds: lower([...exactPeer, ...exactMulti]).filter(id => id !== peerCampaignId),
	};
}

async function pGetLayOnHandsData () {
	for (const file of ["js/parser.js", "js/utils.js", "js/charactersheet/charactersheet-state.js", "js/charactersheet/charactersheet-class-utils.js"]) {
		await import(pathToFileURL(path.join(repoRoot, file)).href);
	}
	const book = JSON.parse(fs.readFileSync(path.join(repoRoot, "data/class/class-paladin.json"), "utf8"));
	const cls = book.class.find(entry => entry.name === "Paladin" && entry.source === "XPHB");
	const getAcquired = () => {
		const level = 20;
		const state = new globalThis.CharacterSheetState();
		state.addClass({name: "Paladin", source: "XPHB", level});
		globalThis.CharacterSheetClassUtils.updateClassResources(state, state.getClasses()[0], level, cls);
		globalThis.CharacterSheetClassUtils.reconcileClassFeatures(state, {getClassData: () => cls, classFeatures: book.classFeature});
		return JSON.parse(JSON.stringify(state.toJson()));
	};
	const out = {};
	for (const featureUid of LOH_FEATURE_REFS) {
		const data = getAcquired();
		const feature = data.features.find(entry => entry.name === "Lay on Hands" && entry.source === "XPHB");
		const resource = data.resources?.find(entry => entry.featureId === feature?.id);
		if (!feature || !resource || resource.max !== 100) throw new Error("Acquired level-20 XPHB Lay on Hands data is unavailable.");
		if (featureUid !== resource.featureRef?.uid) {
			// Second reviewed identity: the class-qualified feature UID with a case-sensitive,
			// non-UUID persisted resource ID (see check-recovery-compatibility.mjs).
			const resourceId = "Pool:LoH:Qualification-A7";
			feature.uid = featureUid;
			feature.resourceId = resourceId;
			resource.id = resourceId;
			resource.featureId = feature.id;
			resource.featureRef = {uid: featureUid};
		}
		data.hp = {current: 20, max: 20, effectiveMax: 20, temp: 0};
		out[featureUid] = data;
	}
	return out;
}

/**
 * The candidate app that writes protocol-7 history. Besides the rules-policy and self-service stash switches
 * it lights the production-dark typed-actions gate (ADR 0023 counter pack) so the candidate can write every
 * declared counter kind. Only this candidate writer runs it: the fallback legs keep B's exact configuration
 * (PROTOCOL_7_LEGS env), and none of these flags is part of the configuration fingerprint.
 */
export const PROTOCOL_7_CANDIDATE_APP_FLAGS = Object.freeze({
	isCampaignRulesPolicyEnabled: true,
	isPartyStashSelfServiceWithdrawEnabled: true,
	isDmTypedActionsEnabled: true,
});

export function getProtocol7WriterOptions (env) {
	if (env.HUB_QUAL_PROTOCOL === undefined || env.HUB_QUAL_PROTOCOL === "6") return null;
	if (env.HUB_QUAL_PROTOCOL !== "7") throw new Error(`Unsupported HUB_QUAL_PROTOCOL ${env.HUB_QUAL_PROTOCOL}.`);
	let kinds;
	try { kinds = JSON.parse(env.HUB_QUAL_P7_KINDS || ""); } catch { kinds = null; }
	if (!Array.isArray(kinds) || !kinds.length || kinds.some(kind => typeof kind !== "string")) throw new Error("HUB_QUAL_P7_KINDS must be the JSON list of declared operation kinds.");
	if (!["true", "false"].includes(env.HUB_QUAL_P7_LEGACY_PEER_TARGETING_KEY)) throw new Error("HUB_QUAL_P7_LEGACY_PEER_TARGETING_KEY must be true or false.");
	return {kinds, legacyPeerTargetingKey: env.HUB_QUAL_P7_LEGACY_PEER_TARGETING_KEY === "true"};
}

function getHubApp (store, cookieSecret, flags = {}) {
	return createHubApp({
		store,
		oauthProvider: {getAuthorizationUrl: ({state}) => `https://oauth.invalid/?state=${state}`, pExchangeCode: async () => { throw new Error("OAuth is not used by qualification."); }},
		config: {appOrigin: QUALIFICATION_APP_ORIGIN, cookieSecret, csrfSecret: requireEnv("HUB_CSRF_SECRET"), inviteTokenSecret: requireEnv("HUB_INVITE_TOKEN_SECRET"), ...flags},
	});
}

function getInjectRequest (app) {
	return async ({method, url, headers, payload}) => {
		const response = await app.inject({method, url, headers, ...(payload === undefined ? {} : {payload})});
		let body = null;
		try { body = response.json(); } catch { body = null; }
		return {statusCode: response.statusCode, body};
	};
}

async function pMain () {
	const handoffPath = process.argv[2];
	if (!handoffPath) throw new Error("Usage: m-writer.mjs <handoff.json>");
	const peerSourceCostsCampaignIds = parsePeerSourceCostsCampaignIds(process.env.HUB_PEER_SOURCE_COSTS_CAMPAIGN_IDS) || [];
	const multiTargetOperationsCampaignIds = parseMultiTargetOperationsCampaignIds(process.env.HUB_MULTI_TARGET_OPERATIONS_CAMPAIGN_IDS) || [];
	const plan = getCampaignPlan({
		syntheticCampaignId: requireEnv("HUB_QUAL_SYNTHETIC_CAMPAIGN_ID"),
		exactPeerSourceCostsCampaignIds: parsePeerSourceCostsCampaignIds(process.env.HUB_QUAL_EXACT_PEER_SOURCE_COSTS_CAMPAIGN_IDS) || [],
		exactMultiTargetOperationsCampaignIds: parseMultiTargetOperationsCampaignIds(process.env.HUB_QUAL_EXACT_MULTI_TARGET_OPERATIONS_CAMPAIGN_IDS) || [],
		peerSourceCostsCampaignIds,
		multiTargetOperationsCampaignIds,
	});
	const protocol7Options = getProtocol7WriterOptions(process.env);
	const cookieSecret = requireEnv("HUB_COOKIE_SECRET");
	const lohData = await pGetLayOnHandsData();
	const store = PostgresHubStore.fromConnectionString({
		connectionString: requireEnv("DATABASE_URL"),
		ssl: process.env.HUB_DATABASE_SSL !== "false",
		peerSourceCostsEnabled: peerSourceCostsCampaignIds,
		multiTargetOperationsEnabled: multiTargetOperationsCampaignIds,
	});
	const app = await getHubApp(store, cookieSecret);
	// Protocol-7 history is written through a separate candidate app with the rules-policy, self-service
	// stash and typed-actions switches on, in its own campaign, so the protocol-6 history is unchanged.
	const protocol7App = protocol7Options
		? await getHubApp(store, cookieSecret, {...PROTOCOL_7_CANDIDATE_APP_FLAGS})
		: null;
	try {
		const handoff = await pRunHandoffWrites({store, pRequest: getInjectRequest(app), sign, cookieSecret, lohData, plan});
		if (protocol7Options) {
			const rules = await import(pathToFileURL(path.join(repoRoot, "js/hub/hub-campaign-rules.js")).href);
			handoff.protocol7 = await pRunProtocol7HandoffWrites({
				store,
				pRequest: getInjectRequest(protocol7App),
				sign,
				cookieSecret,
				kinds: protocol7Options.kinds,
				kindTable: NAMED_MODIFIER_KIND_TABLE,
				policies: getProtocol7Policies(rules),
				legacyPeerTargetingKey: protocol7Options.legacyPeerTargetingKey,
				log: line => process.stderr.write(`${line}\n`),
			});
		}
		fs.writeFileSync(handoffPath, `${JSON.stringify(handoff)}\n`, {mode: 0o600});
		process.stdout.write(`${JSON.stringify({
			ok: true,
			characters: Object.keys(handoff.characters).length,
			storeReplays: handoff.storeReplays.length,
			httpReplays: handoff.httpReplays.length,
			...(handoff.protocol7 ? {protocol7Kinds: handoff.protocol7.kinds.length} : {}),
		})}\n`);
	} finally {
		await protocol7App?.close();
		await app.close();
		await store.pClose?.();
	}
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
	pMain().catch(error => {
		process.stderr.write(`${error.name}: ${error.message}${error.details ? ` ${JSON.stringify(error.details)}` : ""}\n`);
		process.exitCode = 1;
	});
}
