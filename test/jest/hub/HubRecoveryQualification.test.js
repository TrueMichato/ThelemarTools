import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {getIsolatedGitEnv} from "./git-test-utils.js";
import {
	CONFIGURATION_FIELDS,
	QUALIFICATION_TYPE,
	RUN_SCHEMA_VERSION,
	classifyRecoveryPreflight,
	getConfigurationBinding,
	getCombinedWorkflows,
	getComposeDefaults,
	getConfigurationProjection,
	getFinalArtifacts,
	getFixtureConfiguration,
	getSupersetConfiguration,
	getQualificationContract,
	getSha256,
	getSourceDeclarations,
	pFinalize,
	resolveConfiguration,
	writePrivateFile,
} from "../../../server/scripts/qualify-recovery-fallback.mjs";
import {QualificationFailure, Recorder, WORKFLOW_KEYS} from "../../../server/scripts/recovery-qualification/workflows.mjs";
import {getCampaignPlan} from "../../../server/scripts/recovery-qualification/m-writer.mjs";

const repoRoot = path.resolve(new URL("../../..", import.meta.url).pathname);
const releaseHelper = path.join(repoRoot, "deploy/hub/release-helper.py");
const CAMPAIGN_ID = "6d35c39f-4aef-4b8a-9586-75a6e9bbaf03";
const SYNTHETIC_ID = "0b6c1f7e-1111-4a2b-9c3d-4e5f60718293";

function runGit (args, cwd) {
	const result = spawnSync("git", args, {cwd, encoding: "utf8", env: getIsolatedGitEnv(process.env)});
	if (result.status !== 0) throw new Error(result.stderr || `git exited ${result.status}`);
	return result.stdout.trim();
}

function getConfiguration () {
	return {
		HUB_PEER_SOURCE_COSTS_CAMPAIGN_IDS: CAMPAIGN_ID,
		HUB_MULTI_TARGET_OPERATIONS_CAMPAIGN_IDS: "",
		HUB_AUTH_PROVIDERS: "github,google",
		HUB_AUTH_EMERGENCY_DISABLED_PROVIDERS: "",
		HUB_IDENTITY_RETENTION_REQUIRED_PROVIDERS: "github",
	};
}

function makeFixtureRepo (dir) {
	runGit(["init"], dir);
	runGit(["config", "user.name", "Qualification Test"], dir);
	runGit(["config", "user.email", "qualification@example.invalid"], dir);
	fs.mkdirSync(path.join(dir, "js/hub"), {recursive: true});
	fs.mkdirSync(path.join(dir, "server/src"), {recursive: true});
	fs.writeFileSync(path.join(dir, "js/hub/hub-capabilities.js"), "export const HUB_PROTOCOL_VERSION = \"6\";\n");
	fs.writeFileSync(path.join(dir, "server/src/migration-version.js"), "export const HUB_REQUIRED_MIGRATION_VERSION = \"0014\";\n");
	runGit(["add", "."], dir);
	runGit(["commit", "-m", "fallback fixture"], dir);
	const sourceSha = runGit(["rev-parse", "HEAD"], dir);
	const sourceTreeSha = runGit(["rev-parse", "HEAD^{tree}"], dir);
	const tagName = "hub-fallback-20261030";
	runGit(["tag", "-a", tagName, "-m", "qualified fallback"], dir);
	const tagObjectSha = runGit(["rev-parse", `refs/tags/${tagName}`], dir);
	runGit(["tag", "hub-lightweight-20261030"], dir);
	runGit(["commit", "--allow-empty", "-m", "candidate fixture"], dir);
	return {sourceSha, sourceTreeSha, tagName, tagObjectSha, candidateSha: runGit(["rev-parse", "HEAD"], dir)};
}

function makeRunRecord ({sourceSha, sourceTreeSha, candidateSha}, overrides = {}) {
	const configuration = getConfiguration();
	return {
		schemaVersion: RUN_SCHEMA_VERSION,
		status: "passed",
		type: QUALIFICATION_TYPE,
		runId: "hub-bq-test",
		startedAt: "2026-10-30T00:00:00.000Z",
		completedAt: "2026-10-30T00:05:00.000Z",
		runner: {commit: candidateSha, files: {}, node: process.version},
		source: {sha: sourceSha, treeSha: sourceTreeSha, protocolVersion: "6", requiredMigrationVersion: "0014"},
		candidate: {sha: candidateSha, protocolVersion: "6", requiredMigrationVersion: "0014"},
		schemaCompatibleThrough: "0014",
		images: {
			bff: `sha256:${"1".repeat(64)}`,
			static: `sha256:${"2".repeat(64)}`,
			operations: `sha256:${"3".repeat(64)}`,
		},
		contract: getQualificationContract(),
		configurationProfile: "resolved",
		configuration,
		configurationBinding: getConfigurationBinding(configuration),
		syntheticCampaignId: SYNTHETIC_ID,
		supersetConfigurationBinding: getConfigurationBinding(getSupersetConfiguration(configuration, SYNTHETIC_ID)),
		phases: [
			{name: "candidate-writes", configurationProfile: "superset", configurationSha256: getConfigurationBinding(getSupersetConfiguration(configuration, SYNTHETIC_ID)).sha256},
			{name: "fallback-superset", configurationProfile: "superset", configurationSha256: getConfigurationBinding(getSupersetConfiguration(configuration, SYNTHETIC_ID)).sha256},
			{name: "fallback-exact", configurationProfile: "exact", configurationSha256: getConfigurationBinding(configuration).sha256},
		],
		workflows: Object.fromEntries(WORKFLOW_KEYS.map(key => [key, true])),
		checkCount: 280,
		checks: [],
		stages: {},
		...overrides,
	};
}

describe("Campaign Hub fallback qualification runner", () => {
	let dir;
	let fixture;
	let originalEnv;

	beforeAll(() => {
		// The runner and release-helper.py inherit process.env; a git hook's GIT_DIR/GIT_INDEX_FILE would
		// otherwise redirect their fixture-repo git calls to the enclosing repository.
		originalEnv = {...process.env};
		const isolatedEnv = getIsolatedGitEnv(process.env);
		for (const key of Object.keys(process.env)) if (!(key in isolatedEnv)) delete process.env[key];
		Object.assign(process.env, isolatedEnv);
		dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-recovery-qualification-"));
		fixture = makeFixtureRepo(dir);
	});

	afterAll(() => {
		fs.rmSync(dir, {recursive: true, force: true});
		for (const key of Object.keys(process.env)) if (!(key in originalEnv)) delete process.env[key];
		Object.assign(process.env, originalEnv);
	});

	it("binds the same five non-secret fields as the release helper", () => {
		const binding = getConfigurationBinding(getConfiguration());
		expect(binding.algorithm).toBe("sha256");
		expect(binding.fields).toEqual(CONFIGURATION_FIELDS);
		expect(binding.sha256).toMatch(/^[0-9a-f]{64}$/);
		const fromCompose = getConfigurationProjection({services: {bff: {environment: {...getConfiguration(), HUB_COOKIE_SECRET: "x"}}}});
		expect(fromCompose).toEqual(getConfiguration());
		expect(Object.keys(fromCompose)).not.toContain("HUB_COOKIE_SECRET");
		expect(() => getConfigurationProjection({HUB_AUTH_PROVIDERS: "github"})).toThrow(/missing HUB_PEER_SOURCE_COSTS_CAMPAIGN_IDS/);
	});

	it("reads protocol and migration declarations from the fallback commit", () => {
		expect(getSourceDeclarations(fixture.sourceSha, dir)).toEqual({protocolVersion: "6", requiredMigrationVersion: "0014"});
	});

	it("finalizes a passed run into private files the release helper accepts", () => {
		const runFile = path.join(dir, "qualification-run.json");
		writePrivateFile(runFile, makeRunRecord(fixture));
		const outDir = path.join(dir, "final");
		const result = pFinalize({runFile, tagName: fixture.tagName, tagObjectSha: fixture.tagObjectSha, outDir, gitRoot: dir});
		expect(result.releaseHelper.status).toBe(0);
		for (const file of [result.manifestPath, result.evidencePath]) expect(fs.statSync(file).mode & 0o777).toBe(0o600);

		const manifest = JSON.parse(fs.readFileSync(result.manifestPath, "utf8"));
		const evidenceBytes = fs.readFileSync(result.evidencePath);
		expect(manifest.qualification).toEqual({status: "passed", type: QUALIFICATION_TYPE, evidenceSha256: getSha256(evidenceBytes)});
		const evidence = JSON.parse(evidenceBytes);
		expect(evidence.qualificationRun.sha256).toBe(getSha256(fs.readFileSync(runFile)));
		expect(manifest.configurationBinding.sha256).toBe(getConfigurationBinding(getConfiguration()).sha256);
		expect(evidence.qualificationRun.phases.map(phase => [phase.name, phase.configurationProfile])).toEqual([
			["candidate-writes", "superset"], ["fallback-superset", "superset"], ["fallback-exact", "exact"],
		]);
		expect(evidence.qualificationRun.supersetConfigurationBinding.sha256).not.toBe(manifest.configurationBinding.sha256);
		const fields = Object.fromEntries(result.releaseHelper.stdout.trim().split("\n").map(line => line.split("\t")));
		expect(fields).toMatchObject({
			source_sha: fixture.sourceSha,
			source_tag_name: fixture.tagName,
			source_tag_object_sha: fixture.tagObjectSha,
			protocol_version: "6",
			schema_compatible_through: "0014",
			manifest_sha256: result.manifestSha256,
			qualification_evidence_sha256: result.evidenceSha256,
		});

		// release.sh revalidates with --configuration-sha256 from the resolved host configuration.
		const different = spawnSync("python3", [
			releaseHelper, "recovery-manifest",
			"--manifest", result.manifestPath,
			"--evidence", result.evidencePath,
			"--git-root", dir,
			"--candidate-sha", fixture.candidateSha,
			"--protocol", "6",
			"--source-migration", "0014",
			"--migration", "0014",
			"--configuration-sha256", "0".repeat(64),
		], {encoding: "utf8", env: getIsolatedGitEnv(process.env)});
		expect(different.status).not.toBe(0);
	});

	it("rejects runs and tags that cannot be finalized", () => {
		const base = {tagName: fixture.tagName, tagObjectSha: fixture.tagObjectSha};
		expect(() => getFinalArtifacts({...base, runRecord: makeRunRecord(fixture, {status: "failed"})})).toThrow(/Only a passed/);
		expect(() => getFinalArtifacts({...base, runRecord: makeRunRecord(fixture, {workflows: {...makeRunRecord(fixture).workflows, privacy: false}})})).toThrow(/every workflow/);
		expect(() => getFinalArtifacts({...base, runRecord: makeRunRecord(fixture), tagName: "v1.0.0"})).toThrow(/hub-\*/);
		expect(() => getFinalArtifacts({...base, runRecord: makeRunRecord(fixture), tagObjectSha: "abc"})).toThrow(/tag object SHA/);
		const supersetBound = makeRunRecord(fixture);
		supersetBound.phases[2].configurationSha256 = supersetBound.supersetConfigurationBinding.sha256;
		expect(() => getFinalArtifacts({...base, runRecord: supersetBound})).toThrow(/exact-configuration phase/);

		const runFile = path.join(dir, "lightweight-run.json");
		writePrivateFile(runFile, makeRunRecord(fixture));
		const lightweight = runGit(["rev-parse", "refs/tags/hub-lightweight-20261030"], dir);
		expect(() => pFinalize({runFile, tagName: "hub-lightweight-20261030", tagObjectSha: lightweight, outDir: path.join(dir, "lightweight"), gitRoot: dir})).toThrow(/release-helper.py rejected/);
	});

	it("plans the superset/exact campaigns and stops on an empty exact peer list", () => {
		const exact = getConfiguration();
		const superset = getSupersetConfiguration(exact, SYNTHETIC_ID.toUpperCase());
		expect(superset).toEqual({...exact, HUB_PEER_SOURCE_COSTS_CAMPAIGN_IDS: `${CAMPAIGN_ID},${SYNTHETIC_ID}`, HUB_MULTI_TARGET_OPERATIONS_CAMPAIGN_IDS: SYNTHETIC_ID});
		expect(() => getSupersetConfiguration({...exact, HUB_PEER_SOURCE_COSTS_CAMPAIGN_IDS: " "}, SYNTHETIC_ID)).toThrow(/^STOP: .*PEER_SOURCE_COSTS.* is empty/);
		expect(() => getSupersetConfiguration({...exact, HUB_PEER_SOURCE_COSTS_CAMPAIGN_IDS: "*"}, SYNTHETIC_ID)).toThrow(/exact campaign UUIDs/);
		expect(() => getSupersetConfiguration(exact, CAMPAIGN_ID)).toThrow(/fresh UUID/);
		const fixtureConfiguration = getFixtureConfiguration();
		expect(fixtureConfiguration.HUB_PEER_SOURCE_COSTS_CAMPAIGN_IDS.split(",")).toHaveLength(1);
		expect(fixtureConfiguration.HUB_MULTI_TARGET_OPERATIONS_CAMPAIGN_IDS).toBe("");

		const plan = args => getCampaignPlan({syntheticCampaignId: "s", ...args, peerSourceCostsCampaignIds: [...args.exactPeerSourceCostsCampaignIds, "s"], multiTargetOperationsCampaignIds: [...args.exactMultiTargetOperationsCampaignIds, "s"]});
		expect(plan({exactPeerSourceCostsCampaignIds: ["p"], exactMultiTargetOperationsCampaignIds: []}))
			.toEqual({workflowCampaignId: "s", peerCampaignId: "p", isPeerCampaignMultiTarget: false, configuredCampaignIds: []});
		expect(plan({exactPeerSourceCostsCampaignIds: ["b", "a"], exactMultiTargetOperationsCampaignIds: ["c", "b"]}))
			.toEqual({workflowCampaignId: "s", peerCampaignId: "b", isPeerCampaignMultiTarget: true, configuredCampaignIds: ["a", "c"]});
		expect(() => plan({exactPeerSourceCostsCampaignIds: [], exactMultiTargetOperationsCampaignIds: ["c"]})).toThrow(/no peer-source-cost campaign/);
		expect(() => getCampaignPlan({syntheticCampaignId: "s", exactPeerSourceCostsCampaignIds: ["p"], exactMultiTargetOperationsCampaignIds: [], peerSourceCostsCampaignIds: ["p", "s"], multiTargetOperationsCampaignIds: []}))
			.toThrow(/exact configuration plus the synthetic campaign/);
	});

	it("passes a workflow only when both fallback phases exercised it", () => {
		const phaseResult = phase => ({
			phase,
			workflows: Object.fromEntries(WORKFLOW_KEYS.map(key => [key, true])),
			checks: WORKFLOW_KEYS.map(workflow => ({phase, workflow, id: workflow, ok: true})),
		});
		expect(Object.values(getCombinedWorkflows({superset: phaseResult("superset"), exact: phaseResult("exact")})).every(Boolean)).toBe(true);
		const exact = phaseResult("exact");
		exact.checks = exact.checks.filter(check => check.workflow !== "healingWord");
		expect(getCombinedWorkflows({superset: phaseResult("superset"), exact}).healingWord).toBe(false);
		expect(getCombinedWorkflows({superset: phaseResult("superset")}).privacy).toBe(false);
	});

	it("resolves the five fields from .env.hub with compose.hub.yml defaults", () => {
		const composeText = fs.readFileSync(path.join(repoRoot, "compose.hub.yml"), "utf8");
		expect(getComposeDefaults(composeText)).toEqual({
			HUB_PEER_SOURCE_COSTS_CAMPAIGN_IDS: "",
			HUB_MULTI_TARGET_OPERATIONS_CAMPAIGN_IDS: "",
			HUB_AUTH_PROVIDERS: "github",
			HUB_AUTH_EMERGENCY_DISABLED_PROVIDERS: "",
			HUB_IDENTITY_RETENTION_REQUIRED_PROVIDERS: "github",
		});
		const envText = [
			"# comment",
			"HUB_COOKIE_SECRET=not-projected-placeholder",
			`export HUB_PEER_SOURCE_COSTS_CAMPAIGN_IDS="${CAMPAIGN_ID}"`,
			"HUB_AUTH_PROVIDERS=github,google # inline",
			"HUB_IDENTITY_RETENTION_REQUIRED_PROVIDERS=",
			"HUB_MULTI_TARGET_OPERATIONS_CAMPAIGN_IDS=''",
		].join("\n");
		expect(resolveConfiguration({envText, composeText})).toEqual({
			HUB_PEER_SOURCE_COSTS_CAMPAIGN_IDS: CAMPAIGN_ID,
			HUB_MULTI_TARGET_OPERATIONS_CAMPAIGN_IDS: "",
			HUB_AUTH_PROVIDERS: "github,google",
			HUB_AUTH_EMERGENCY_DISABLED_PROVIDERS: "",
			HUB_IDENTITY_RETENTION_REQUIRED_PROVIDERS: "github",
		});
	});

	it("classifies recovery preflight output like release.sh", () => {
		const line = value => `log line\n${JSON.stringify({target: "qualified-full-workflow-fallback", ...value})}\n`;
		expect(classifyRecoveryPreflight(line({compatible: true, blockers: []}), 0)).toBe("compatible");
		expect(classifyRecoveryPreflight(line({compatible: false, blockers: [{code: "X"}]}), 2)).toBe("history-incompatible");
		expect(classifyRecoveryPreflight(line({compatible: true, blockers: []}), 2)).toBe("recovery-preflight-failed");
		expect(classifyRecoveryPreflight("not json", 0)).toBe("recovery-preflight-failed");
		expect(classifyRecoveryPreflight(JSON.stringify({target: "other", compatible: true, blockers: []}), 0)).toBe("recovery-preflight-failed");
	});
});

describe("Campaign Hub qualification Recorder.equal", () => {
	it("ignores object key order, as PostgreSQL jsonb reorders keys on read-back", () => {
		const entry = new Recorder().equal("w", "id", {amount: 1, binding: {id: "x", kind: "k"}}, {binding: {kind: "k", id: "x"}, amount: 1});
		expect(entry).toEqual({workflow: "w", id: "id", ok: true});
	});

	it("keeps array order significant", () => {
		expect(() => new Recorder().equal("w", "id", [1, 2], [2, 1])).toThrow(QualificationFailure);
	});

	it("still fails on a genuine value difference and reports the original values", () => {
		const actual = {binding: {id: "x", kind: "k"}, amount: 2};
		const expected = {amount: 1, binding: {kind: "k", id: "x"}};
		let error;
		try {
			new Recorder().equal("w", "id", actual, expected);
		} catch (e) {
			error = e;
		}
		expect(error).toBeInstanceOf(QualificationFailure);
		expect(error.details.detail).toEqual({actual, expected});
	});
});
