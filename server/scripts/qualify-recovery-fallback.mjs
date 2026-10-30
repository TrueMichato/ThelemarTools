// Produces the exact-binary, full-workflow qualified fallback (A7) evidence consumed by
// `deploy/hub/release-helper.py recovery-manifest` and `deploy/hub/release.sh`.
//
//   build-images  Build the fallback source's BFF, static and operations images from `git archive`
//                 with the revision/source labels release.sh verifies.
//   run           Candidate (this checkout) writes protocol-6 history into an isolated Postgres, then
//                 the fallback's exact images take over that database and must recover and replay it.
//                 Writes <out>/qualification-run.json (mode 0600). No tag is needed.
//   finalize      Binds a passed run to the fallback's annotated hub-* tag and writes mode-0600
//                 qualified-fallback.json + qualified-fallback-evidence.json, then self-checks them
//                 with release-helper.py. Re-runnable without re-qualifying.
//
// See docs/hub/runbooks/rollback.md "A7 full-workflow recovery".
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath, pathToFileURL} from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const releaseHelper = path.join(repoRoot, "deploy/hub/release-helper.py");
const qualificationDir = path.join(repoRoot, "server/scripts/recovery-qualification");
export const RUN_SCHEMA_VERSION = 1;
export const EXPECTED_SOURCE_LABEL = "https://github.com/TrueMichato/ThelemarTools";
export const QUALIFICATION_TYPE = "isolated-exact-binary";
export const CONFIGURATION_FIELDS = [
	"HUB_PEER_SOURCE_COSTS_CAMPAIGN_IDS",
	"HUB_MULTI_TARGET_OPERATIONS_CAMPAIGN_IDS",
	"HUB_AUTH_PROVIDERS",
	"HUB_AUTH_EMERGENCY_DISABLED_PROVIDERS",
	"HUB_IDENTITY_RETENTION_REQUIRED_PROVIDERS",
];
const WORKFLOW_KEYS = ["healingWord", "layOnHands", "exactReplay", "resourceMirrors", "privacy", "multiTargetLifecycle", "sourceTemplateMatrix"];
const FULL_SHA = /^[0-9a-f]{40}$/;
const IMAGE_ID = /^sha256:[0-9a-f]{64}$/;
const TAG_NAME = /^hub-[A-Za-z0-9._-]+$/;
// Paths whose candidate content runs on the host during `run`; they must match the candidate commit.
const CANDIDATE_RUNTIME_PATHSPEC = ["server", "js", "data", "package.json", "package-lock.json", ":(exclude)server/scripts/recovery-qualification", ":(exclude)server/scripts/qualify-recovery-fallback.mjs"];

// The qualified contract. It must equal what release-helper.py requires byte-for-byte after JSON parsing.
export function getQualificationContract () {
	const spellEntry = (spell, effectTemplateId, minimumLevel, maximumTargets, isNoOpAllowed) => ["phb", "xphb"].map(source => ({
		sourceEntity: {type: "spell", uid: `${spell}|${source}`, version: source === "phb" ? "phb-2014-v1" : "xphb-2024-v1"},
		effectTemplateId,
		choice: {kind: "spellSlot", minimumLevel, maximumLevel: 9},
		sourceCost: {version: 1, component: {kind: "spell_slot", pool: "standard", level: "choice.castLevel", amount: 1}},
		targetCount: {minimum: 1, maximum: maximumTargets},
		...(isNoOpAllowed ? {allowTargetNoOp: true} : {}),
	}));
	return {
		peerTemplateRegistryVersions: ["peer-effects-v1"],
		multiTargetTemplateRegistryVersions: ["multi-target-effects-v1"],
		sourceTemplateContracts: [
			...spellEntry("cure wounds", "spell.cure-wounds.heal", 1, 1, false),
			...spellEntry("healing word", "spell.healing-word.heal", 1, 1, false),
			...spellEntry("mass healing word", "spell.mass-healing-word.heal", 3, 6, true),
			...["lay on hands|xphb", "lay on hands|paladin|xphb|1"].map(uid => ({
				sourceEntity: {type: "ability", uid: "lay on hands|xphb", version: "xphb-2024-v1"},
				effectTemplateId: "ability.lay-on-hands.heal",
				choice: {kind: "integerAmount", minimum: 1, maximum: 100},
				sourceCost: {version: 1, component: {kind: "feature_use", resourceId: "exact-persisted-resource", featureRef: {uid}, amount: "choice.amount"}},
				targetCount: {minimum: 1, maximum: 1},
			})),
		],
		effectTemplateIds: ["spell.cure-wounds.heal", "spell.healing-word.heal", "spell.mass-healing-word.heal", "ability.lay-on-hands.heal"],
		workflows: {
			...Object.fromEntries(WORKFLOW_KEYS.map(key => [key, true])),
			layOnHandsMinimum: 1,
			layOnHandsMaximum: 100,
			layOnHandsBoundaryCases: [1, 11, 100],
			exactReplayCases: ["healingWordPHB", "healingWordXPHB", "layOnHands11", "layOnHands100"],
			multiTargetMaximum: 6,
		},
		configurationScope: "current-exact-campaign-configuration",
	};
}

export function getSha256 (bytes) {
	return crypto.createHash("sha256").update(bytes).digest("hex");
}

function run (command, args, {input, env, cwd = repoRoot, isAllowFailure = false, stdio} = {}) {
	const result = spawnSync(command, args, {cwd, input, env: env ? {...process.env, ...env} : process.env, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio});
	if (result.error) throw result.error;
	if (result.status !== 0 && !isAllowFailure) {
		throw new Error(`${command} ${args[0]} exited ${result.status}: ${(result.stderr || "").trim().slice(-4000)}`);
	}
	return result;
}

const git = (args, cwd = repoRoot) => run("git", ["-C", cwd, ...args]).stdout.trim();
const docker = (args, options) => run("docker", args, options);

export function writePrivateFile (file, value) {
	const text = typeof value === "string" ? value : `${JSON.stringify(value, null, "\t")}\n`;
	const temp = `${file}.${process.pid}.tmp`;
	fs.writeFileSync(temp, text, {mode: 0o600, flag: "wx"});
	fs.chmodSync(temp, 0o600);
	fs.renameSync(temp, file);
	return text;
}

export function getSourceDeclarations (sha, cwd = repoRoot) {
	const protocol = /HUB_PROTOCOL_VERSION = "([0-9]+)"/.exec(git(["show", `${sha}:js/hub/hub-capabilities.js`], cwd))?.[1];
	const migration = /HUB_REQUIRED_MIGRATION_VERSION = "([0-9]{4})"/.exec(git(["show", `${sha}:server/src/migration-version.js`], cwd))?.[1];
	if (!protocol || !migration) throw new Error(`Protocol or migration declaration is missing at ${sha}.`);
	return {protocolVersion: protocol, requiredMigrationVersion: migration};
}

// Accepts either the five-field projection ({FIELD: "csv", ...}) or a resolved Compose config
// ({services: {bff: {environment: {...}}}}). Only the five fingerprinted, non-secret fields are kept.
export function getConfigurationProjection (value) {
	const environment = value?.services?.bff?.environment ?? value;
	if (!environment || typeof environment !== "object") throw new Error("Configuration must be an object.");
	const out = {};
	for (const field of CONFIGURATION_FIELDS) {
		if (typeof environment[field] !== "string") throw new Error(`Configuration is missing ${field}.`);
		out[field] = environment[field];
	}
	return out;
}

export function getFixtureConfiguration () {
	const campaignId = crypto.randomUUID();
	return {
		HUB_PEER_SOURCE_COSTS_CAMPAIGN_IDS: campaignId,
		HUB_MULTI_TARGET_OPERATIONS_CAMPAIGN_IDS: campaignId,
		HUB_AUTH_PROVIDERS: "github",
		HUB_AUTH_EMERGENCY_DISABLED_PROVIDERS: "",
		HUB_IDENTITY_RETENTION_REQUIRED_PROVIDERS: "github",
	};
}

export function getConfigurationBinding (configuration) {
	const result = run("python3", [releaseHelper, "configuration-fingerprint", "--compose-config", "-"], {
		input: JSON.stringify({services: {bff: {environment: getConfigurationProjection(configuration)}}}),
	});
	return JSON.parse(result.stdout);
}

export function getFinalArtifacts ({runRecord, tagName, tagObjectSha}) {
	if (runRecord?.schemaVersion !== RUN_SCHEMA_VERSION || runRecord.status !== "passed") throw new Error("Only a passed qualification run can be finalized.");
	if (!WORKFLOW_KEYS.every(key => runRecord.workflows?.[key] === true)) throw new Error("Qualification run did not pass every workflow.");
	if (!TAG_NAME.test(tagName || "")) throw new Error("--tag-name must be an immutable hub-* tag name.");
	if (!FULL_SHA.test(tagObjectSha || "")) throw new Error("--tag-object-sha must be a full annotated tag object SHA.");
	const {source, images, contract, configurationBinding} = runRecord;
	const evidence = {
		status: "passed",
		type: QUALIFICATION_TYPE,
		sourceSha: source.sha,
		sourceTreeSha: source.treeSha,
		sourceTagName: tagName,
		sourceTagObjectSha: tagObjectSha,
		protocolVersion: source.protocolVersion,
		requiredMigrationVersion: source.requiredMigrationVersion,
		schemaCompatibleThrough: runRecord.schemaCompatibleThrough,
		images,
		contract,
		configurationBinding,
		qualificationRun: {
			sha256: runRecord.runSha256,
			runId: runRecord.runId,
			startedAt: runRecord.startedAt,
			completedAt: runRecord.completedAt,
			runnerCommit: runRecord.runner.commit,
			candidate: runRecord.candidate,
			configurationProfile: runRecord.configurationProfile,
			workflows: runRecord.workflows,
			checkCount: runRecord.checkCount,
			stages: runRecord.stages,
		},
	};
	const evidenceText = `${JSON.stringify(evidence, null, "\t")}\n`;
	const manifest = {
		schemaVersion: 1,
		source: {
			sha: source.sha,
			treeSha: source.treeSha,
			tagName,
			tagObjectSha,
			protocolVersion: source.protocolVersion,
			requiredMigrationVersion: source.requiredMigrationVersion,
		},
		schemaCompatibleThrough: runRecord.schemaCompatibleThrough,
		images,
		contract,
		configurationBinding,
		qualification: {status: "passed", type: QUALIFICATION_TYPE, evidenceSha256: getSha256(evidenceText)},
	};
	return {manifest, evidenceText, manifestText: `${JSON.stringify(manifest, null, "\t")}\n`};
}

export function pFinalize ({runFile, tagName, tagObjectSha, outDir, gitRoot = repoRoot, isSkipHelperCheck = false}) {
	const runText = fs.readFileSync(runFile, "utf8");
	const runRecord = JSON.parse(runText);
	const {evidenceText, manifestText} = getFinalArtifacts({runRecord: {...runRecord, runSha256: getSha256(runText)}, tagName, tagObjectSha});
	fs.mkdirSync(outDir, {recursive: true, mode: 0o700});
	const manifestPath = path.join(outDir, "qualified-fallback.json");
	const evidencePath = path.join(outDir, "qualified-fallback-evidence.json");
	for (const file of [manifestPath, evidencePath]) fs.rmSync(file, {force: true});
	writePrivateFile(evidencePath, evidenceText);
	writePrivateFile(manifestPath, manifestText);
	const out = {manifestPath, evidencePath, manifestSha256: getSha256(manifestText), evidenceSha256: getSha256(evidenceText)};
	if (!isSkipHelperCheck) {
		const helper = run("python3", [
			releaseHelper, "recovery-manifest",
			"--manifest", manifestPath,
			"--evidence", evidencePath,
			"--git-root", gitRoot,
			"--candidate-sha", runRecord.candidate.sha,
			"--protocol", runRecord.source.protocolVersion,
			"--source-migration", runRecord.source.requiredMigrationVersion,
			"--migration", runRecord.candidate.requiredMigrationVersion,
			"--compose-config", "-",
		], {input: JSON.stringify({services: {bff: {environment: runRecord.configuration}}}), isAllowFailure: true});
		out.releaseHelper = {status: helper.status, stdout: helper.stdout, stderr: helper.stderr.trim()};
		if (helper.status !== 0) throw Object.assign(new Error(`release-helper.py rejected the finalized manifest: ${helper.stderr.trim().split("\n").at(-1)}`), {result: out});
	}
	return out;
}

function getImageInspection (imageId) {
	const [info] = JSON.parse(docker(["image", "inspect", imageId]).stdout);
	return {id: info.Id, labels: info.Config?.Labels || {}, architecture: info.Architecture, os: info.Os};
}

function verifyImages ({images, sourceSha}) {
	const inspections = {};
	for (const [name, ref] of Object.entries(images)) {
		const inspection = getImageInspection(ref);
		if (!IMAGE_ID.test(inspection.id)) throw new Error(`${name} image ID is invalid.`);
		if (inspection.labels["org.opencontainers.image.revision"] !== sourceSha) throw new Error(`${name} image revision label does not match the fallback source.`);
		if (inspection.labels["org.opencontainers.image.source"] !== EXPECTED_SOURCE_LABEL) throw new Error(`${name} image source label does not match the repository.`);
		inspections[name] = inspection;
	}
	return inspections;
}

async function pWaitFor (label, pProbe, {timeoutMs = 90_000, intervalMs = 500} = {}) {
	const deadline = Date.now() + timeoutMs;
	let lastError;
	while (Date.now() < deadline) {
		try {
			const value = await pProbe();
			if (value) return value;
		} catch (error) {
			lastError = error;
		}
		await new Promise(resolve => setTimeout(resolve, intervalMs));
	}
	throw new Error(`Timed out waiting for ${label}${lastError ? `: ${lastError.message}` : ""}.`);
}

function getPublishedPort (container, port) {
	const line = docker(["port", container, `${port}/tcp`]).stdout.trim().split("\n").find(it => it.startsWith("127.0.0.1:"));
	if (!line) throw new Error(`Container ${container} did not publish ${port} on 127.0.0.1.`);
	return Number(line.split(":").at(-1));
}

const getSecret = () => crypto.randomBytes(32).toString("base64url");

// Mirrors release.sh classify_recovery_preflight.
export function classifyRecoveryPreflight (stdout, status) {
	try {
		const result = JSON.parse(stdout.trim().split("\n").at(-1));
		if (result.target !== "qualified-full-workflow-fallback" || !Array.isArray(result.blockers)) return "recovery-preflight-failed";
		if (status === 0 && result.compatible === true && result.blockers.length === 0) return "compatible";
		if (status === 2 && result.compatible === false && result.blockers.length) return "history-incompatible";
		return "recovery-preflight-failed";
	} catch {
		return "recovery-preflight-failed";
	}
}

async function pRun (options) {
	const startedAt = new Date().toISOString();
	const runId = `hub-bq-${crypto.randomBytes(4).toString("hex")}`;
	const log = line => process.stderr.write(`[${runId}] ${line}\n`);
	const outDir = path.resolve(options.out);
	fs.mkdirSync(outDir, {recursive: true, mode: 0o700});
	const runFile = path.join(outDir, "qualification-run.json");
	if (fs.existsSync(runFile)) throw new Error(`${runFile} already exists; choose a new --out directory.`);

	// Source and candidate identity.
	const sourceSha = git(["rev-parse", "--verify", `${options.sourceSha}^{commit}`]);
	const candidateSha = git(["rev-parse", "--verify", `${options.candidateSha}^{commit}`]);
	if (sourceSha === candidateSha) throw new Error("The fallback source must be distinct from the candidate.");
	if (run("git", ["-C", repoRoot, "merge-base", "--is-ancestor", sourceSha, candidateSha], {isAllowFailure: true}).status !== 0) {
		throw new Error("The fallback source must be an ancestor of the candidate.");
	}
	const source = {sha: sourceSha, treeSha: git(["rev-parse", "--verify", `${sourceSha}^{tree}`]), ...getSourceDeclarations(sourceSha)};
	const candidate = {sha: candidateSha, ...getSourceDeclarations(candidateSha)};
	if (source.protocolVersion !== candidate.protocolVersion) throw new Error("Fallback and candidate protocols differ.");
	if (source.requiredMigrationVersion > candidate.requiredMigrationVersion) {
		throw new Error(`Fallback requires migration ${source.requiredMigrationVersion}, beyond the candidate schema ${candidate.requiredMigrationVersion}.`);
	}
	if (run("git", ["-C", repoRoot, "diff", "--quiet", candidateSha, "--", ...CANDIDATE_RUNTIME_PATHSPEC], {isAllowFailure: true}).status !== 0) {
		throw new Error("The host checkout's candidate runtime files differ from --candidate-sha; check out the candidate before running.");
	}
	const runnerCommit = git(["rev-parse", "HEAD"]);
	const runnerFiles = Object.fromEntries(["qualify-recovery-fallback.mjs", "recovery-qualification/workflows.mjs", "recovery-qualification/m-writer.mjs", "recovery-qualification/b-driver.mjs"]
		.map(rel => [rel, getSha256(fs.readFileSync(path.join(repoRoot, "server/scripts", rel)))]));

	// Configuration: the five fingerprinted, non-secret fields only.
	const configurationProfile = options.configuration ? "resolved-input" : "fixture";
	const configuration = options.configuration
		? getConfigurationProjection(JSON.parse(fs.readFileSync(options.configuration, "utf8")))
		: getFixtureConfiguration();
	const configurationBinding = getConfigurationBinding(configuration);

	const images = {
		bff: getImageInspection(options.bffImage).id,
		static: getImageInspection(options.staticImage).id,
		operations: getImageInspection(options.operationsImage).id,
	};
	const imageInspections = verifyImages({images, sourceSha});
	log(`fallback ${sourceSha} images verified; candidate ${candidateSha}; configuration ${configurationProfile} ${configurationBinding.sha256}`);

	const secrets = {
		postgres: getSecret(),
		runtime: getSecret(),
		backup: getSecret(),
		operations: getSecret(),
		cookie: getSecret(),
		csrf: getSecret(),
		invite: getSecret(),
		metrics: getSecret(),
		backupKey: crypto.randomBytes(32).toString("base64"),
	};
	const names = {network: `${runId}-net`, db: `${runId}-db`, bff: `${runId}-bff`, static: `${runId}-static`};
	const workDir = fs.mkdtempSync(path.join(os.tmpdir(), `${runId}-`));
	const stagingDir = path.join(workDir, "qualification");
	const stages = {};
	let workflowResult;
	const containerLogs = {};
	try {
		docker(["network", "create", "--label", `com.thelemar.hub-qualification=${runId}`, names.network]);
		docker([
			"run", "-d", "--name", names.db, "--network", names.network, "--network-alias", "db",
			"--label", `com.thelemar.hub-qualification=${runId}`,
			"-p", "127.0.0.1::5432",
			"-e", "POSTGRES_USER=hub_owner", "-e", "POSTGRES_DB=hub", "-e", `POSTGRES_PASSWORD=${secrets.postgres}`,
			"-e", `HUB_RUNTIME_DB_PASSWORD=${secrets.runtime}`, "-e", `HUB_BACKUP_DB_PASSWORD=${secrets.backup}`, "-e", `HUB_OPERATIONS_DB_PASSWORD=${secrets.operations}`,
			"-v", `${path.join(repoRoot, "deploy/hub/init-roles.sh")}:/docker-entrypoint-initdb.d/10-hub-roles.sh:ro`,
			options.postgresImage,
		]);
		const dbPort = getPublishedPort(names.db, 5432);
		const hostUrl = (role, password) => `postgresql://${role}:${encodeURIComponent(password)}@127.0.0.1:${dbPort}/hub`;
		const netUrl = (role, password) => `postgresql://${role}:${encodeURIComponent(password)}@db:5432/hub`;
		await pWaitFor("isolated Postgres", () => {
			const ready = docker(["exec", names.db, "pg_isready", "-U", "hub_owner", "-d", "hub", "-h", "127.0.0.1"], {isAllowFailure: true}).status === 0;
			return ready && docker(["exec", names.db, "psql", "-U", "hub_owner", "-d", "hub", "-h", "127.0.0.1", "-tAc", "SELECT 1 FROM pg_roles WHERE rolname = 'hub_operations'"], {isAllowFailure: true}).stdout.trim() === "1";
		});
		stages.database = {image: options.postgresImage};

		// Candidate schema and role grants, exactly as a candidate deploy applies them.
		const ownerEnv = {DATABASE_URL: hostUrl("hub_owner", secrets.postgres), HUB_DATABASE_SSL: "false"};
		run(process.execPath, ["server/scripts/migrate.mjs", "apply"], {env: ownerEnv});
		run(process.execPath, ["server/scripts/grant-roles.mjs"], {env: {
			...ownerEnv,
			HUB_RUNTIME_DB_ROLE: "hub_runtime",
			HUB_RUNTIME_DB_PASSWORD: secrets.runtime,
			HUB_BACKUP_DB_ROLE: "hub_backup",
			HUB_BACKUP_DB_PASSWORD: secrets.backup,
			HUB_OPERATIONS_DB_ROLE: "hub_operations",
			HUB_OPERATIONS_DB_PASSWORD: secrets.operations,
		}});
		stages.candidateSchema = {migration: candidate.requiredMigrationVersion};
		log("candidate schema applied");

		// Candidate writes protocol-6 history through its own store and HTTP surface.
		fs.mkdirSync(stagingDir, {mode: 0o755});
		const handoffPath = path.join(stagingDir, "handoff.json");
		const writer = run(process.execPath, [path.join(qualificationDir, "m-writer.mjs"), handoffPath], {env: {
			DATABASE_URL: hostUrl("hub_runtime", secrets.runtime),
			HUB_DATABASE_SSL: "false",
			HUB_COOKIE_SECRET: secrets.cookie,
			HUB_CSRF_SECRET: secrets.csrf,
			HUB_INVITE_TOKEN_SECRET: secrets.invite,
			HUB_PEER_SOURCE_COSTS_CAMPAIGN_IDS: configuration.HUB_PEER_SOURCE_COSTS_CAMPAIGN_IDS,
			HUB_MULTI_TARGET_OPERATIONS_CAMPAIGN_IDS: configuration.HUB_MULTI_TARGET_OPERATIONS_CAMPAIGN_IDS,
		}});
		stages.candidateWrites = JSON.parse(writer.stdout.trim().split("\n").at(-1));
		log(`candidate wrote history: ${JSON.stringify(stages.candidateWrites)}`);

		// The fallback BFF takes over the candidate-written database with the deployed environment shape.
		const bffEnv = {
			HUB_APP_ORIGIN: "https://hub-qualification.invalid",
			HUB_HOST: "0.0.0.0",
			HUB_PORT: "5052",
			HUB_COOKIE_SECRET: secrets.cookie,
			HUB_CSRF_SECRET: secrets.csrf,
			HUB_INVITE_TOKEN_SECRET: secrets.invite,
			HUB_METRICS_TOKEN: secrets.metrics,
			HUB_LOG_LEVEL: "warn",
			...configuration,
			HUB_INVITE_ACCOUNT_ADMISSION_ENABLED: "false",
			HUB_ACCOUNT_ENTITLEMENTS_ENABLED: "false",
			HUB_ACCOUNT_IDENTITY_LINKING_ENABLED: "false",
			DATABASE_URL: netUrl("hub_runtime", secrets.runtime),
			HUB_DATABASE_SSL: "false",
			GITHUB_CLIENT_ID: "qualification-placeholder",
			GITHUB_CLIENT_SECRET: "qualification-placeholder",
			DISCORD_CLIENT_ID: "qualification-placeholder",
			DISCORD_CLIENT_SECRET: "qualification-placeholder",
			GOOGLE_CLIENT_ID: "qualification-placeholder",
			GOOGLE_CLIENT_SECRET: "qualification-placeholder",
		};
		const envArgs = env => Object.entries(env).flatMap(([key, value]) => ["-e", `${key}=${value}`]);
		docker(["run", "-d", "--name", names.bff, "--network", names.network, "--network-alias", "bff",
			"--label", `com.thelemar.hub-qualification=${runId}`, "--read-only", "--tmpfs", "/tmp",
			"-p", "127.0.0.1::5052", ...envArgs(bffEnv), images.bff]);
		const bffPort = getPublishedPort(names.bff, 5052);
		await pWaitFor("fallback BFF readiness", async () => {
			const state = docker(["inspect", "-f", "{{.State.Running}}", names.bff]).stdout.trim();
			if (state !== "true") throw new Error(`fallback BFF exited: ${docker(["logs", names.bff], {isAllowFailure: true}).stderr.slice(-2000)}`);
			return (await fetch(`http://127.0.0.1:${bffPort}/api/ready`)).ok;
		});
		stages.fallbackBffStartup = {ready: true, readinessPath: "/api/ready"};
		log("fallback BFF ready on candidate-written database");

		// The release.sh recovery preflight, run exactly as recover_to_qualified_fallback runs it.
		const preflight = docker(["run", "--rm", "--network", names.network, "--read-only", "--tmpfs", "/tmp", ...envArgs(bffEnv),
			images.bff, "node", "server/scripts/check-recovery-compatibility.mjs"], {isAllowFailure: true});
		stages.recoveryPreflight = {status: preflight.status, classification: classifyRecoveryPreflight(preflight.stdout, preflight.status), result: (() => { try { return JSON.parse(preflight.stdout.trim()); } catch { return null; } })()};
		if (stages.recoveryPreflight.classification !== "compatible") throw new Error(`Fallback recovery preflight classified ${stages.recoveryPreflight.classification}.`);

		// Full workflows, run inside the fallback BFF image against the fallback BFF over HTTP.
		for (const file of ["workflows.mjs", "b-driver.mjs"]) fs.copyFileSync(path.join(qualificationDir, file), path.join(stagingDir, file));
		for (const file of fs.readdirSync(stagingDir)) fs.chmodSync(path.join(stagingDir, file), 0o644);
		const driver = docker(["run", "--rm", "--network", names.network, "--read-only", "--tmpfs", "/tmp",
			"-v", `${stagingDir}:/qualification:ro`, "--entrypoint", "node",
			...envArgs({...bffEnv, HUB_QUAL_BFF_URL: "http://bff:5052"}),
			images.bff, "/qualification/b-driver.mjs", "/qualification/handoff.json"], {isAllowFailure: true});
		process.stderr.write(driver.stderr);
		workflowResult = JSON.parse(driver.stdout.trim().split("\n").at(-1));
		if (driver.status !== 0 || !workflowResult.ok) {
			const failed = (workflowResult.checks || []).filter(check => !check.ok);
			throw Object.assign(new Error(`Fallback workflow qualification failed: ${workflowResult.error?.message || "unknown"}`), {failed});
		}
		stages.workflows = {checkCount: workflowResult.checkCount, failedChecks: workflowResult.checks.filter(check => !check.ok).length};
		const postflight = docker(["run", "--rm", "--network", names.network, "--read-only", "--tmpfs", "/tmp", ...envArgs(bffEnv),
			images.bff, "node", "server/scripts/check-recovery-compatibility.mjs"], {isAllowFailure: true});
		stages.recoveryPostflight = {status: postflight.status, classification: classifyRecoveryPreflight(postflight.stdout, postflight.status)};
		if (stages.recoveryPostflight.classification !== "compatible") throw new Error(`Fallback recovery postflight classified ${stages.recoveryPostflight.classification}.`);

		// Static image serves the fallback client.
		docker(["run", "-d", "--name", names.static, "--network", names.network, "--label", `com.thelemar.hub-qualification=${runId}`, "-p", "127.0.0.1::80", images.static]);
		const staticPort = getPublishedPort(names.static, 80);
		stages.static = {};
		for (const page of ["/hub.html", "/index.html"]) {
			const response = await pWaitFor(`static ${page}`, async () => {
				const r = await fetch(`http://127.0.0.1:${staticPort}${page}`);
				return r.ok ? r : null;
			}, {timeoutMs: 30_000});
			stages.static[page] = {status: response.status, sha256: getSha256(Buffer.from(await response.arrayBuffer()))};
		}

		// Operations image takes an encrypted backup of the candidate-written, fallback-replayed schema.
		const backup = docker(["run", "--rm", "--network", names.network, "--read-only", "--tmpfs", "/tmp",
			"--mount", "type=tmpfs,destination=/backups,tmpfs-mode=1777",
			"-e", `DATABASE_URL=${netUrl("hub_backup", secrets.backup)}`,
			"-e", `HUB_OPERATIONS_DATABASE_URL=${netUrl("hub_operations", secrets.operations)}`,
			"-e", `HUB_BACKUP_ENCRYPTION_KEY=${secrets.backupKey}`,
			"--entrypoint", "sh", images.operations, "-ec",
			"node server/scripts/backup-encrypted.mjs /backups/qualification.dump.enc >/tmp/out.json && wc -c </backups/qualification.dump.enc"]);
		stages.operationsBackup = {status: 0, encryptedBytes: Number(backup.stdout.trim())};
		if (!(stages.operationsBackup.encryptedBytes > 0)) throw new Error("Operations backup produced no output.");
		log("static and operations images qualified");
	} catch (error) {
		for (const [key, name] of Object.entries(names)) {
			if (key === "network") continue;
			const logs = docker(["logs", "--tail", "80", name], {isAllowFailure: true});
			if (logs.status === 0) containerLogs[key] = `${logs.stdout}${logs.stderr}`.slice(-6000);
		}
		const failure = {
			schemaVersion: RUN_SCHEMA_VERSION,
			status: "failed",
			runId,
			startedAt,
			completedAt: new Date().toISOString(),
			error: error.message,
			failedChecks: error.failed,
			stages,
			containerLogs,
			source,
			candidate,
			images,
			configurationProfile,
			configurationBinding,
		};
		writePrivateFile(path.join(outDir, "qualification-run.failed.json"), failure);
		throw error;
	} finally {
		if (!options.keep) {
			for (const key of ["static", "bff", "db"]) docker(["rm", "-f", "-v", names[key]], {isAllowFailure: true});
			docker(["network", "rm", names.network], {isAllowFailure: true});
			fs.rmSync(workDir, {recursive: true, force: true});
		}
	}

	const record = {
		schemaVersion: RUN_SCHEMA_VERSION,
		status: "passed",
		type: QUALIFICATION_TYPE,
		runId,
		startedAt,
		completedAt: new Date().toISOString(),
		runner: {commit: runnerCommit, files: runnerFiles, node: process.version},
		source,
		candidate,
		schemaCompatibleThrough: candidate.requiredMigrationVersion,
		images,
		imageInspections,
		contract: getQualificationContract(),
		configurationProfile,
		configuration,
		configurationBinding,
		workflows: workflowResult.workflows,
		checkCount: workflowResult.checkCount,
		checks: workflowResult.checks,
		compatibility: workflowResult.compatibility,
		stages,
	};
	writePrivateFile(runFile, record);
	return {runFile, runSha256: getSha256(fs.readFileSync(runFile)), images, configurationBinding, workflows: record.workflows, checkCount: record.checkCount};
}

function pBuildImages ({sourceSha, tagSuffix, npmRegistry}) {
	const sha = git(["rev-parse", "--verify", `${sourceSha}^{commit}`]);
	const suffix = tagSuffix || `hub-fallback-qual-${sha.slice(0, 8)}`;
	const exportDir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-bq-src-"));
	try {
		run("sh", ["-c", `git -C "$1" archive "$2" | tar -x -C "$3"`, "sh", repoRoot, sha, exportDir]);
		const labelArgs = ["--label", `org.opencontainers.image.revision=${sha}`, "--label", `org.opencontainers.image.source=${EXPECTED_SOURCE_LABEL}`, "--label", `org.opencontainers.image.version=${suffix}`];
		const buildArgs = ["--build-arg", `VCS_REF=${sha}`, "--build-arg", `VERSION=${suffix}`, ...(npmRegistry ? ["--build-arg", `NPM_REGISTRY=${npmRegistry}`] : [])];
		const out = {};
		for (const [name, dockerfile, extra] of [["bff", "server/Dockerfile", []], ["operations", "server/ops.Dockerfile", []], ["static", "deploy/hub/static.Dockerfile", labelArgs]]) {
			const tag = `hub-bq-${name === "operations" ? "ops" : name}:${suffix}`;
			const iidFile = path.join(exportDir, `${name}.iid`);
			run("docker", ["build", "--file", path.join(exportDir, dockerfile), "--tag", tag, "--iidfile", iidFile, ...buildArgs, ...extra, exportDir], {stdio: ["ignore", "inherit", "inherit"]});
			out[name] = {tag, id: fs.readFileSync(iidFile, "utf8").trim()};
		}
		verifyImages({images: Object.fromEntries(Object.entries(out).map(([key, value]) => [key, value.id])), sourceSha: sha});
		return out;
	} finally {
		fs.rmSync(exportDir, {recursive: true, force: true});
	}
}

function parseArgs (argv) {
	const [command, ...rest] = argv;
	const options = {command};
	for (let index = 0; index < rest.length; ++index) {
		const arg = rest[index];
		if (!arg.startsWith("--")) throw new Error(`Unexpected argument ${arg}.`);
		const key = arg.slice(2).replace(/-([a-z])/g, (_, char) => char.toUpperCase());
		if (["keep", "skipHelperCheck"].includes(key)) options[key] = true;
		else options[key] = rest[++index];
	}
	return options;
}

const USAGE = `Usage:
  qualify-recovery-fallback.mjs build-images --source-sha <B> [--tag-suffix <s>] [--npm-registry <url>]
  qualify-recovery-fallback.mjs run --source-sha <B> --candidate-sha <M> --bff-image <id> --static-image <id> \\
      --operations-image <id> --out <dir> [--configuration <five-field.json>] [--postgres-image <ref>] [--keep]
  qualify-recovery-fallback.mjs finalize --run <dir>/qualification-run.json --tag-name <hub-*> \\
      --tag-object-sha <sha> --out <dir> [--git-root <repo>] [--skip-helper-check]`;

async function pMain () {
	const options = parseArgs(process.argv.slice(2));
	const require = (...keys) => {
		for (const key of keys) if (!options[key]) throw new Error(`Missing --${key.replace(/[A-Z]/g, char => `-${char.toLowerCase()}`)}.\n${USAGE}`);
	};
	let result;
	if (options.command === "build-images") {
		require("sourceSha");
		result = pBuildImages(options);
	} else if (options.command === "run") {
		require("sourceSha", "candidateSha", "bffImage", "staticImage", "operationsImage", "out");
		result = await pRun({postgresImage: "postgres:17.6-bookworm", ...options});
	} else if (options.command === "finalize") {
		require("run", "tagName", "tagObjectSha", "out");
		result = pFinalize({runFile: options.run, tagName: options.tagName, tagObjectSha: options.tagObjectSha, outDir: options.out, gitRoot: options.gitRoot || repoRoot, isSkipHelperCheck: options.skipHelperCheck});
	} else {
		throw new Error(USAGE);
	}
	process.stdout.write(`${JSON.stringify(result, null, "\t")}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
	pMain().catch(error => {
		process.stderr.write(`${error.message}\n`);
		if (error.failed?.length) process.stderr.write(`${JSON.stringify(error.failed, null, "\t")}\n`);
		if (error.result) process.stderr.write(`${JSON.stringify(error.result, null, "\t")}\n`);
		process.exitCode = 1;
	});
}
