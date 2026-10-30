// Candidate (M) side of fallback qualification: writes protocol-6 history with the candidate's own
// store and HTTP surface, then emits the handoff the fallback image must recover.
//
// Usage (from a checkout of the candidate source, after migrate.mjs has applied its schema):
//   DATABASE_URL=... HUB_DATABASE_SSL=false HUB_COOKIE_SECRET=... HUB_CSRF_SECRET=... \
//   HUB_INVITE_TOKEN_SECRET=... HUB_PEER_SOURCE_COSTS_CAMPAIGN_IDS=... \
//   HUB_MULTI_TARGET_OPERATIONS_CAMPAIGN_IDS=... \
//   node server/scripts/recovery-qualification/m-writer.mjs <handoff.json>
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";
import {sign} from "@fastify/cookie";
import {createHubApp} from "../../src/app.js";
import {PostgresHubStore} from "../../src/postgres-hub-store.js";
import {parsePeerSourceCostsCampaignIds} from "../../src/peer-source-cost-rollout.js";
import {parseMultiTargetOperationsCampaignIds} from "../../src/multi-target-operation-rollout.js";
import {LOH_FEATURE_REFS, QUALIFICATION_APP_ORIGIN, pRunHandoffWrites} from "./workflows.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function requireEnv (name) {
	const value = process.env[name];
	if (!value) throw new Error(`Missing required environment variable ${name}.`);
	return value;
}

export function getWorkflowCampaignIds ({peerSourceCostsCampaignIds, multiTargetOperationsCampaignIds}) {
	const multi = new Set(multiTargetOperationsCampaignIds);
	const shared = [...new Set(peerSourceCostsCampaignIds)].filter(id => multi.has(id)).sort();
	if (!shared.length) {
		throw new Error("Full-workflow qualification requires at least one campaign enrolled in both HUB_PEER_SOURCE_COSTS_CAMPAIGN_IDS and HUB_MULTI_TARGET_OPERATIONS_CAMPAIGN_IDS.");
	}
	return {workflowCampaignId: shared[0], configuredCampaignIds: [...new Set([...peerSourceCostsCampaignIds, ...multiTargetOperationsCampaignIds])].sort()};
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

async function pMain () {
	const handoffPath = process.argv[2];
	if (!handoffPath) throw new Error("Usage: m-writer.mjs <handoff.json>");
	const peerSourceCostsCampaignIds = parsePeerSourceCostsCampaignIds(process.env.HUB_PEER_SOURCE_COSTS_CAMPAIGN_IDS) || [];
	const multiTargetOperationsCampaignIds = parseMultiTargetOperationsCampaignIds(process.env.HUB_MULTI_TARGET_OPERATIONS_CAMPAIGN_IDS) || [];
	const {workflowCampaignId, configuredCampaignIds} = getWorkflowCampaignIds({peerSourceCostsCampaignIds, multiTargetOperationsCampaignIds});
	const cookieSecret = requireEnv("HUB_COOKIE_SECRET");
	const lohData = await pGetLayOnHandsData();
	const store = PostgresHubStore.fromConnectionString({
		connectionString: requireEnv("DATABASE_URL"),
		ssl: process.env.HUB_DATABASE_SSL !== "false",
		peerSourceCostsEnabled: peerSourceCostsCampaignIds,
		multiTargetOperationsEnabled: multiTargetOperationsCampaignIds,
	});
	const app = await createHubApp({
		store,
		oauthProvider: {getAuthorizationUrl: ({state}) => `https://oauth.invalid/?state=${state}`, pExchangeCode: async () => { throw new Error("OAuth is not used by qualification."); }},
		config: {appOrigin: QUALIFICATION_APP_ORIGIN, cookieSecret, csrfSecret: requireEnv("HUB_CSRF_SECRET"), inviteTokenSecret: requireEnv("HUB_INVITE_TOKEN_SECRET")},
	});
	try {
		const pRequest = async ({method, url, headers, payload}) => {
			const response = await app.inject({method, url, headers, ...(payload === undefined ? {} : {payload})});
			let body = null;
			try { body = response.json(); } catch { body = null; }
			return {statusCode: response.statusCode, body};
		};
		const handoff = await pRunHandoffWrites({store, pRequest, sign, cookieSecret, lohData, workflowCampaignId, configuredCampaignIds});
		fs.writeFileSync(handoffPath, `${JSON.stringify(handoff)}\n`, {mode: 0o600});
		process.stdout.write(`${JSON.stringify({ok: true, characters: Object.keys(handoff.characters).length, storeReplays: handoff.storeReplays.length, httpReplays: handoff.httpReplays.length})}\n`);
	} finally {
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
