// Fallback (B) side of qualification. Runs inside the qualified fallback's exact BFF image with this
// directory mounted read-only, so every store, checker and cookie module comes from the image:
//   docker run --rm --network <net> -v <dir>:/qualification:ro --entrypoint node \
//     -e DATABASE_URL=... -e HUB_DATABASE_SSL=false -e HUB_COOKIE_SECRET=... \
//     -e HUB_QUAL_BFF_URL=http://<bff>:5052 -e HUB_PEER_SOURCE_COSTS_CAMPAIGN_IDS=... \
//     -e HUB_MULTI_TARGET_OPERATIONS_CAMPAIGN_IDS=... -e HUB_QUAL_PHASE=superset|exact <bff-image-id> /qualification/b-driver.mjs /qualification/handoff.json
// The result is printed as one JSON line on stdout; progress goes to stderr.
import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {pathToFileURL} from "node:url";
import {pRunFallbackQualification} from "./workflows.mjs";

const appRoot = process.env.HUB_QUAL_APP_ROOT || "/app";

function requireEnv (name) {
	const value = process.env[name];
	if (!value) throw new Error(`Missing required environment variable ${name}.`);
	return value;
}

const pImportApp = relative => import(pathToFileURL(path.join(appRoot, relative)).href);

async function pMain () {
	const handoff = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
	const [{PostgresHubStore}, {parsePeerSourceCostsCampaignIds}, {parseMultiTargetOperationsCampaignIds}, {pGetRecoveryCompatibility}] = await Promise.all([
		pImportApp("server/src/postgres-hub-store.js"),
		pImportApp("server/src/peer-source-cost-rollout.js"),
		pImportApp("server/src/multi-target-operation-rollout.js"),
		pImportApp("server/scripts/check-recovery-compatibility.mjs"),
	]);
	const {sign} = createRequire(path.join(appRoot, "server/src/index.js"))("@fastify/cookie");
	const store = PostgresHubStore.fromConnectionString({
		connectionString: requireEnv("DATABASE_URL"),
		ssl: process.env.HUB_DATABASE_SSL !== "false",
		peerSourceCostsEnabled: parsePeerSourceCostsCampaignIds(process.env.HUB_PEER_SOURCE_COSTS_CAMPAIGN_IDS),
		multiTargetOperationsEnabled: parseMultiTargetOperationsCampaignIds(process.env.HUB_MULTI_TARGET_OPERATIONS_CAMPAIGN_IDS),
	});
	const bffUrl = requireEnv("HUB_QUAL_BFF_URL");
	const pRequest = async ({method, url, headers, payload}) => {
		const response = await fetch(new URL(url, bffUrl), {
			method,
			headers: {...headers, ...(payload === undefined ? {} : {"content-type": "application/json"})},
			...(payload === undefined ? {} : {body: JSON.stringify(payload)}),
		});
		const text = await response.text();
		let body = null;
		try { body = JSON.parse(text); } catch { body = null; }
		return {statusCode: response.status, body};
	};
	try {
		const result = await pRunFallbackQualification({
			store,
			queryable: store._pool,
			pRequest,
			sign,
			cookieSecret: requireEnv("HUB_COOKIE_SECRET"),
			handoff,
			pGetRecoveryCompatibility,
			phase: requireEnv("HUB_QUAL_PHASE"),
			log: line => process.stderr.write(`${line}\n`),
		});
		process.stdout.write(`${JSON.stringify({ok: true, ...result})}\n`);
	} finally {
		await store.pClose();
	}
}

pMain().catch(error => {
	process.stdout.write(`${JSON.stringify({ok: false, error: {name: error.name, message: error.message, details: error.details ? {...error.details, checks: undefined} : undefined}, checks: error.details?.checks})}\n`);
	process.exitCode = 1;
});
