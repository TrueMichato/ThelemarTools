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
	getConfigurationProjection,
	getFinalArtifacts,
	getQualificationContract,
	getSha256,
	getSourceDeclarations,
	pFinalize,
	writePrivateFile,
} from "../../../server/scripts/qualify-recovery-fallback.mjs";
import {WORKFLOW_KEYS} from "../../../server/scripts/recovery-qualification/workflows.mjs";
import {getWorkflowCampaignIds} from "../../../server/scripts/recovery-qualification/m-writer.mjs";

const repoRoot = path.resolve(new URL("../../..", import.meta.url).pathname);
const releaseHelper = path.join(repoRoot, "deploy/hub/release-helper.py");
const CAMPAIGN_ID = "6d35c39f-4aef-4b8a-9586-75a6e9bbaf03";

function runGit (args, cwd) {
	const result = spawnSync("git", args, {cwd, encoding: "utf8", env: getIsolatedGitEnv(process.env)});
	if (result.status !== 0) throw new Error(result.stderr || `git exited ${result.status}`);
	return result.stdout.trim();
}

function getConfiguration () {
	return {
		HUB_PEER_SOURCE_COSTS_CAMPAIGN_IDS: CAMPAIGN_ID,
		HUB_MULTI_TARGET_OPERATIONS_CAMPAIGN_IDS: CAMPAIGN_ID,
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

	beforeAll(() => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-recovery-qualification-"));
		fixture = makeFixtureRepo(dir);
	});

	afterAll(() => {
		fs.rmSync(dir, {recursive: true, force: true});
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
		expect(JSON.parse(evidenceBytes).qualificationRun.sha256).toBe(getSha256(fs.readFileSync(runFile)));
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

		const runFile = path.join(dir, "lightweight-run.json");
		writePrivateFile(runFile, makeRunRecord(fixture));
		const lightweight = runGit(["rev-parse", "refs/tags/hub-lightweight-20261030"], dir);
		expect(() => pFinalize({runFile, tagName: "hub-lightweight-20261030", tagObjectSha: lightweight, outDir: path.join(dir, "lightweight"), gitRoot: dir})).toThrow(/release-helper.py rejected/);
	});

	it("runs the workflows in a campaign enrolled for both peer source costs and multi-target operations", () => {
		expect(getWorkflowCampaignIds({peerSourceCostsCampaignIds: ["b", "a", "c"], multiTargetOperationsCampaignIds: ["c", "b"]}))
			.toEqual({workflowCampaignId: "b", configuredCampaignIds: ["a", "b", "c"]});
		expect(() => getWorkflowCampaignIds({peerSourceCostsCampaignIds: ["a"], multiTargetOperationsCampaignIds: ["b"]})).toThrow(/at least one campaign enrolled in both/);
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
