import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawn, spawnSync} from "node:child_process";
import {getIsolatedGitEnv} from "./git-test-utils.js";
import {
	CAMPAIGN_RULES_SOURCE_PATH,
	COUNTER_PACK_DERIVED_SEMANTIC_DECLARATIONS,
	COUNTER_PACK_OPERATION_KINDS,
	FALLBACK_TEMPLATE_CONTRACTS_SOURCE_PATH,
	NAMED_MODIFIER_OPERATION_KINDS,
	NAMED_MODIFIER_V2_OPERATION_KINDS,
	R18_FROZEN_SEMANTIC_MODIFIER_OPERATION_KINDS,
	getEffectTemplateIds,
	makeConfigurationBinding,
	makeFallbackCSourceTemplateContracts,
	makeProtocol7QualificationRun,
	makeProtocol7RecoveryContract,
	makeRecoveryContract,
	makeRulesPolicyHistory,
	writeQualifiedFallback,
	writeRecoverySourceDeclarations,
} from "./release-recovery-fixtures.js";
import {
	DEFAULT_RECOVERY_FALLBACK_DESCRIPTOR,
	normalizeRecoveryFallbackDescriptor,
} from "../../../server/scripts/check-recovery-compatibility.mjs";

const repoRoot = path.resolve(new URL("../../..", import.meta.url).pathname);
const releaseHelper = path.join(repoRoot, "deploy/hub/release-helper.py");

function readChildJsonTuple (stdout) {
	const lines = stdout.trim().split(/\r?\n/);
	return JSON.parse(lines[lines.length - 1]);
}

function runGit (args, cwd, options = {}) {
	const {env = process.env, ...spawnOptions} = options;
	const result = spawnSync("git", args, {cwd, encoding: "utf8", ...spawnOptions, env: getIsolatedGitEnv(env)});
	if (result.status !== 0) throw new Error(result.stderr || `git exited ${result.status}`);
	return result.stdout.trim();
}

function makeContract () {
	return {
		peerTemplateRegistryVersions: ["peer-effects-v1"],
		multiTargetTemplateRegistryVersions: ["multi-target-effects-v1"],
		sourceTemplateContracts: [
			...["phb", "xphb"].map(source => ({
				sourceEntity: {type: "spell", uid: `cure wounds|${source}`, version: source === "phb" ? "phb-2014-v1" : "xphb-2024-v1"},
				effectTemplateId: "spell.cure-wounds.heal",
				choice: {kind: "spellSlot", minimumLevel: 1, maximumLevel: 9},
				sourceCost: {version: 1, component: {kind: "spell_slot", pool: "standard", level: "choice.castLevel", amount: 1}},
				targetCount: {minimum: 1, maximum: 1},
			})),
			...["phb", "xphb"].map(source => ({
				sourceEntity: {type: "spell", uid: `healing word|${source}`, version: source === "phb" ? "phb-2014-v1" : "xphb-2024-v1"},
				effectTemplateId: "spell.healing-word.heal",
				choice: {kind: "spellSlot", minimumLevel: 1, maximumLevel: 9},
				sourceCost: {version: 1, component: {kind: "spell_slot", pool: "standard", level: "choice.castLevel", amount: 1}},
				targetCount: {minimum: 1, maximum: 1},
			})),
			...["phb", "xphb"].map(source => ({
				sourceEntity: {type: "spell", uid: `mass healing word|${source}`, version: source === "phb" ? "phb-2014-v1" : "xphb-2024-v1"},
				effectTemplateId: "spell.mass-healing-word.heal",
				choice: {kind: "spellSlot", minimumLevel: 3, maximumLevel: 9},
				sourceCost: {version: 1, component: {kind: "spell_slot", pool: "standard", level: "choice.castLevel", amount: 1}},
				targetCount: {minimum: 1, maximum: 6},
				allowTargetNoOp: true,
			})),
			...["lay on hands|xphb", "lay on hands|paladin|xphb|1"].map(uid => ({
				sourceEntity: {type: "ability", uid: "lay on hands|xphb", version: "xphb-2024-v1"},
				effectTemplateId: "ability.lay-on-hands.heal",
				choice: {kind: "integerAmount", minimum: 1, maximum: 100},
				sourceCost: {
					version: 1,
					component: {
						kind: "feature_use",
						resourceId: "exact-persisted-resource",
						featureRef: {uid},
						amount: "choice.amount",
					},
				},
				targetCount: {minimum: 1, maximum: 1},
			})),
		],
		effectTemplateIds: [
			"spell.cure-wounds.heal",
			"spell.healing-word.heal",
			"spell.mass-healing-word.heal",
			"ability.lay-on-hands.heal",
		],
		workflows: {
			healingWord: true,
			layOnHands: true,
			exactReplay: true,
			resourceMirrors: true,
			privacy: true,
			multiTargetLifecycle: true,
			sourceTemplateMatrix: true,
			layOnHandsMinimum: 1,
			layOnHandsMaximum: 100,
			layOnHandsBoundaryCases: [1, 11, 100],
			exactReplayCases: ["healingWordPHB", "healingWordXPHB", "layOnHands11", "layOnHands100"],
			multiTargetMaximum: 6,
		},
		configurationScope: "current-exact-campaign-configuration",
	};
}

function makeActiveFallbackState () {
	const bffImageId = `sha256:${"1".repeat(64)}`;
	const staticImageId = `sha256:${"2".repeat(64)}`;
	const operationsImageId = `sha256:${"3".repeat(64)}`;
	return {
		status: "active",
		source_sha: "1".repeat(40),
		source_tree_sha: "a".repeat(40),
		source_tag_name: "hub-fallback-test",
		source_tag_object_sha: "b".repeat(40),
		protocol_version: "6",
		required_migration_version: "0014",
		schema_compatible_through: "0014",
		bff_image_id: bffImageId,
		static_image_id: staticImageId,
		operations_image_id: operationsImageId,
		bff_image_ref: "thelemartools-hub-bff",
		static_image_ref: "thelemartools-hub-static",
		backup_image_ref: "thelemartools-hub-backup",
		maintenance_image_ref: "thelemartools-hub-bff",
		configuration_sha256: "c".repeat(64),
		manifest_sha256: "d".repeat(64),
		qualification_evidence_sha256: "e".repeat(64),
		executing_engine_source_sha: "4".repeat(40),
		executing_engine_tree_sha: "f".repeat(40),
		control_source_sha: "4".repeat(40),
		control_tree_sha: "f".repeat(40),
		control_release_script_sha256: "5".repeat(64),
		control_helper_sha256: "6".repeat(64),
		control_migrate_image_id: `sha256:${"7".repeat(64)}`,
		control_grant_roles_image_id: `sha256:${"8".repeat(64)}`,
	};
}

function writeRecoveryJobBinding (dir, state = makeActiveFallbackState()) {
	const statePath = path.join(dir, "active-fallback.tsv");
	const envPath = path.join(dir, "active-fallback.env");
	const blockedPath = path.join(dir, "active-fallback.blocked");
	fs.writeFileSync(statePath, `${Object.entries(state).map(([key, value]) => `${key}\t${value}`).join("\n")}\n`, {mode: 0o600});
	fs.writeFileSync(envPath, `HUB_RECOVERY_BFF_IMAGE=${state.bff_image_id}\nHUB_RECOVERY_BACKUP_IMAGE=${state.operations_image_id}\n`, {mode: 0o600});
	return {statePath, envPath, blockedPath};
}

async function waitForFile (filePath, timeoutMs = 5000) {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (fs.existsSync(filePath)) return;
		await new Promise(resolve => setTimeout(resolve, 10));
	}
	throw new Error(`timed out waiting for ${path.basename(filePath)}`);
}

function getResolvedConfig () {
	return {
		services: {
			bff: {
				environment: {
					HUB_PEER_SOURCE_COSTS_CAMPAIGN_IDS: "6d35c39f-4aef-4b8a-9586-75a6e9bbaf03",
					HUB_MULTI_TARGET_OPERATIONS_CAMPAIGN_IDS: "",
					HUB_AUTH_PROVIDERS: "github",
					HUB_AUTH_EMERGENCY_DISABLED_PROVIDERS: "",
					HUB_IDENTITY_RETENTION_REQUIRED_PROVIDERS: "github",
				},
			},
		},
	};
}

function runHelper (args, {input, env = process.env, ...options} = {}) {
	return spawnSync("python3", [releaseHelper, ...args], {
		encoding: "utf8",
		...options,
		env: getIsolatedGitEnv(env),
		...(input == null ? {} : {input}),
	});
}

/**
 * Builds a deployed baseline, an annotated qualified fallback of the given protocol, a preserved control engine,
 * and an A7 candidate merging both, then writes the active-fallback state that recovery-state validates.
 */
function makeActiveRecoveryStateFixture (dir, {protocol = "6", migration = "0014"} = {}) {
	runGit(["init"], dir);
	runGit(["config", "user.name", "Recovery Test"], dir);
	runGit(["config", "user.email", "recovery@example.invalid"], dir);
	fs.writeFileSync(path.join(dir, "README"), "deployed baseline\n");
	runGit(["add", "."], dir);
	runGit(["commit", "-m", "deployed baseline"], dir);
	const deployedSha = runGit(["rev-parse", "HEAD"], dir);
	runGit(["checkout", "-b", "fallback"], dir);
	writeRecoverySourceDeclarations(dir, {protocol, migration});
	runGit(["add", "."], dir);
	runGit(["commit", "-m", "fallback application"], dir);
	const sourceSha = runGit(["rev-parse", "HEAD"], dir);
	const sourceTreeSha = runGit(["rev-parse", "HEAD^{tree}"], dir);
	const sourceTagName = "hub-recovery-engine-20261015";
	runGit(["tag", "-a", sourceTagName, "-m", "qualified fallback"], dir);
	const sourceTagObjectSha = runGit(["rev-parse", `refs/tags/${sourceTagName}`], dir);
	runGit(["checkout", "-b", "control", deployedSha], dir);
	fs.mkdirSync(path.join(dir, "deploy/hub"), {recursive: true});
	fs.writeFileSync(path.join(dir, "deploy/hub/release.sh"), "release engine source\n");
	fs.writeFileSync(path.join(dir, "deploy/hub/release-helper.py"), "release helper source\n");
	fs.writeFileSync(path.join(dir, "engine-marker"), "engine change\n");
	runGit(["add", "engine-marker"], dir);
	runGit(["add", "deploy"], dir);
	runGit(["commit", "-m", "preserved release engine"], dir);
	const controlSha = runGit(["rev-parse", "HEAD"], dir);
	const controlTreeSha = runGit(["rev-parse", "HEAD^{tree}"], dir);
	runGit(["merge", "--no-ff", "fallback", "-m", "normal A7 and engine merge"], dir);
	const candidateSha = runGit(["rev-parse", "HEAD"], dir);
	runGit(["checkout", "--detach", controlSha], dir);

	const configResult = runHelper(["configuration-fingerprint", "--compose-config", "-"], {
		input: `${JSON.stringify(getResolvedConfig())}\n`,
	});
	expect(configResult.status).toBe(0);
	const configurationBinding = JSON.parse(configResult.stdout);
	const statePath = path.join(dir, "active-fallback.tsv");
	const state = {
		status: "active",
		source_sha: sourceSha,
		source_tree_sha: sourceTreeSha,
		source_tag_name: sourceTagName,
		source_tag_object_sha: sourceTagObjectSha,
		protocol_version: protocol,
		required_migration_version: migration,
		schema_compatible_through: migration,
		bff_image_id: `sha256:${"1".repeat(64)}`,
		static_image_id: `sha256:${"2".repeat(64)}`,
		operations_image_id: `sha256:${"3".repeat(64)}`,
		bff_image_ref: "hub-bff",
		static_image_ref: "hub-static",
		backup_image_ref: "hub-backup",
		maintenance_image_ref: "hub-maintenance",
		configuration_sha256: configurationBinding.sha256,
		manifest_sha256: "4".repeat(64),
		qualification_evidence_sha256: "5".repeat(64),
		executing_engine_source_sha: controlSha,
		executing_engine_tree_sha: controlTreeSha,
		control_source_sha: controlSha,
		control_tree_sha: controlTreeSha,
		control_release_script_sha256: crypto.createHash("sha256").update(fs.readFileSync(path.join(dir, "deploy/hub/release.sh"))).digest("hex"),
		control_helper_sha256: crypto.createHash("sha256").update(fs.readFileSync(path.join(dir, "deploy/hub/release-helper.py"))).digest("hex"),
		control_migrate_image_id: `sha256:${"6".repeat(64)}`,
		control_grant_roles_image_id: `sha256:${"7".repeat(64)}`,
	};
	const writeState = () => fs.writeFileSync(
		statePath,
		`${Object.entries(state).map(([key, value]) => `${key}\t${value}`).join("\n")}\n`,
		{mode: 0o600},
	);
	writeState();
	const args = [
		"recovery-state",
		"--state", statePath,
		"--git-root", dir,
		"--current-sha", controlSha,
		"--candidate-sha", candidateSha,
		"--candidate-protocol", protocol,
		"--candidate-migration", migration,
		"--configuration-sha256", configurationBinding.sha256,
	];
	return {state, statePath, writeState, args, sourceSha, controlSha, candidateSha};
}

describe("Campaign Hub release helper recovery binding", () => {
	it("binds an annotated fallback tag, declared source, immutable images, and resolved enrollment", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-recovery-manifest-"));
		try {
			runGit(["init"], dir);
			runGit(["config", "user.name", "Recovery Test"], dir);
			runGit(["config", "user.email", "recovery@example.invalid"], dir);
			fs.mkdirSync(path.join(dir, "js/hub"), {recursive: true});
			fs.mkdirSync(path.join(dir, "server/src"), {recursive: true});
			fs.writeFileSync(path.join(dir, "js/hub/hub-capabilities.js"), "export const HUB_PROTOCOL_VERSION = \"6\";\n");
			fs.writeFileSync(path.join(dir, "server/src/migration-version.js"), "export const HUB_REQUIRED_MIGRATION_VERSION = \"0014\";\n");
			runGit(["add", "."], dir);
			runGit(["commit", "-m", "recovery fixture"], dir);
			const sourceSha = runGit(["rev-parse", "HEAD"], dir);
			const sourceTreeSha = runGit(["rev-parse", "HEAD^{tree}"], dir);
			const sourceTagName = "hub-recovery-20261015";
			runGit(["tag", "-a", sourceTagName, "-m", "reviewed recovery source"], dir);
			const sourceTagObjectSha = runGit(["rev-parse", `refs/tags/${sourceTagName}`], dir);
			runGit(["commit", "--allow-empty", "-m", "candidate fixture"], dir);
			const candidateSha = runGit(["rev-parse", "HEAD"], dir);

			const configResult = runHelper(["configuration-fingerprint", "--compose-config", "-"], {
				input: `${JSON.stringify(getResolvedConfig())}\n`,
			});
			expect(configResult.status).toBe(0);
			const configurationBinding = JSON.parse(configResult.stdout);
			expect(configurationBinding).not.toHaveProperty("campaigns");
			expect(configResult.stdout).not.toContain("6d35c39f-4aef-4b8a-9586-75a6e9bbaf03");

			const images = {
				bff: `sha256:${"1".repeat(64)}`,
				static: `sha256:${"2".repeat(64)}`,
				operations: `sha256:${"3".repeat(64)}`,
			};
			const contract = makeContract();
			const evidence = {
				status: "passed",
				type: "isolated-exact-binary",
				sourceSha,
				sourceTreeSha,
				sourceTagName,
				sourceTagObjectSha,
				protocolVersion: "6",
				requiredMigrationVersion: "0014",
				schemaCompatibleThrough: "0014",
				images,
				contract,
				configurationBinding,
			};
			const evidencePath = path.join(dir, "qualification.json");
			const manifestPath = path.join(dir, "manifest.json");
			const evidenceBytes = Buffer.from(`${JSON.stringify(evidence)}\n`);
			fs.writeFileSync(evidencePath, evidenceBytes, {mode: 0o600});
			const manifest = {
				schemaVersion: 1,
				source: {sha: sourceSha, treeSha: sourceTreeSha, tagName: sourceTagName, tagObjectSha: sourceTagObjectSha, protocolVersion: "6", requiredMigrationVersion: "0014"},
				schemaCompatibleThrough: "0014",
				images,
				contract,
				configurationBinding,
				qualification: {
					status: "passed",
					type: "isolated-exact-binary",
					evidenceSha256: crypto.createHash("sha256").update(evidenceBytes).digest("hex"),
				},
			};
			fs.writeFileSync(manifestPath, `${JSON.stringify(manifest)}\n`, {mode: 0o600});
			const args = [
				"recovery-manifest",
				"--manifest", manifestPath,
				"--evidence", evidencePath,
				"--git-root", dir,
				"--candidate-sha", candidateSha,
				"--protocol", "6",
				"--source-migration", "0014",
				"--migration", "0014",
				"--compose-config", "-",
			];
			const result = runHelper(args, {input: `${JSON.stringify(getResolvedConfig())}\n`});
			expect(result.status).toBe(0);
			expect(result.stdout).toContain(`source_sha\t${sourceSha}`);
			expect(result.stdout).toContain(`source_tag_object_sha\t${sourceTagObjectSha}`);
			expect(result.stdout).toContain(`bff_image_id\t${images.bff}`);
			expect(result.stdout).toContain(`configuration_sha256\t${configurationBinding.sha256}`);
			expect(result.stdout).toContain("qualified_switches\t{\"rulesPolicy\":[false],\"stashSelfServiceWithdraw\":[false]}\n");

			const fingerprintOnlyArgs = args
				.filter((value, index) => value !== "--compose-config" && args[index - 1] !== "--compose-config")
				.concat(["--configuration-sha256", configurationBinding.sha256]);
			const fingerprintOnly = runHelper(fingerprintOnlyArgs);
			expect(fingerprintOnly.status).toBe(0);
			expect(fingerprintOnly.stdout).toContain(`configuration_sha256\t${configurationBinding.sha256}`);

			const changedConfig = getResolvedConfig();
			changedConfig.services.bff.environment.HUB_PEER_SOURCE_COSTS_CAMPAIGN_IDS = "";
			const changedEnrollment = runHelper(args, {input: `${JSON.stringify(changedConfig)}\n`});
			expect(changedEnrollment.status).not.toBe(0);
			expect(changedEnrollment.stderr).toMatch(/configuration fingerprint/i);

			const identityOnlyArgs = args.filter((value, index) => value !== "--compose-config" && args[index - 1] !== "--compose-config");
			const identityOnly = runHelper(identityOnlyArgs);
			expect(identityOnly.status).toBe(0);
			runGit(["tag", "-f", "-a", sourceTagName, "-m", "moved recovery source"], dir);
			const movedTag = runHelper(args, {input: `${JSON.stringify(getResolvedConfig())}\n`});
			expect(movedTag.status).not.toBe(0);
			expect(movedTag.stderr).toMatch(/tag object/i);
		} finally {
			fs.rmSync(dir, {recursive: true, force: true});
		}
	});

	it("resolves all recovery job image references from the build-only Compose model", () => {
		const config = {
			name: "thelemartools-hub",
			services: {
				bff: {build: {context: "."}},
				static: {build: {context: "."}},
				backup: {image: "thelemartools-hub-backup", build: null},
				maintenance: {image: "thelemartools-hub-bff"},
			},
		};
		const result = runHelper(["recovery-image-references", "--compose-config", "-"], {
			input: `${JSON.stringify(config)}\n`,
		});
		expect(result.status).toBe(0);
		expect(result.stdout.trim().split("\n")).toEqual([
			"thelemartools-hub-bff",
			"thelemartools-hub-static",
			"thelemartools-hub-backup",
			"thelemartools-hub-bff",
		]);
	});

	it("keeps scheduled recovery jobs fenced until active state and environment agree", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-recovery-job-state-"));
		try {
			const {statePath, envPath, blockedPath} = writeRecoveryJobBinding(dir);
			const args = ["recovery-job-state", "--state", statePath, "--env", envPath, "--blocked", blockedPath];
			expect(runHelper(args).status).toBe(0);

			const state = makeActiveFallbackState();
			fs.writeFileSync(envPath, `HUB_RECOVERY_BFF_IMAGE=${state.bff_image_id}\nHUB_RECOVERY_BACKUP_IMAGE=thelemartools-hub-backup\n`, {mode: 0o600});
			expect(runHelper(args).status).not.toBe(0);
			fs.writeFileSync(envPath, `HUB_RECOVERY_BFF_IMAGE=${state.bff_image_id}\nHUB_RECOVERY_BACKUP_IMAGE=${state.operations_image_id}\n`, {mode: 0o600});
			fs.writeFileSync(blockedPath, "starting\n", {mode: 0o600});
			expect(runHelper(args).status).not.toBe(0);
		} finally {
			fs.rmSync(dir, {recursive: true, force: true});
		}
	});

	it("rejects incomplete, mutable, empty, and symlinked active job projections", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-recovery-job-projection-"));
		try {
			const binding = writeRecoveryJobBinding(dir);
			const args = ["recovery-job-state", "--state", binding.statePath, "--env", binding.envPath, "--blocked", binding.blockedPath];
			const validState = makeActiveFallbackState();
			expect(runHelper(args).status).toBe(0);

			for (const invalidState of [
				(({operations_image_id, ...rest}) => rest)(validState),
				{...validState, bff_image_id: ""},
				{...validState, bff_image_id: "thelemartools-hub-bff"},
				{...validState, static_image_id: validState.bff_image_id},
				{...validState, backup_image_ref: validState.bff_image_ref},
				{...validState, protocol_version: "5"},
				{...validState, control_source_sha: "9".repeat(40)},
				{...validState, schema_compatible_through: "0013"},
			]) {
				fs.writeFileSync(binding.statePath, `${Object.entries(invalidState).map(([key, value]) => `${key}\t${value}`).join("\n")}\n`, {mode: 0o600});
				expect(runHelper(args).status).not.toBe(0);
			}

			fs.writeFileSync(binding.statePath, `${Object.entries(validState).map(([key, value]) => `${key}\t${value}`).join("\n")}\n`, {mode: 0o600});
			fs.writeFileSync(binding.envPath, `HUB_RECOVERY_BFF_IMAGE=${validState.bff_image_id}\n`, {mode: 0o600});
			expect(runHelper(args).status).not.toBe(0);
			fs.writeFileSync(binding.envPath, `HUB_RECOVERY_BFF_IMAGE=${validState.bff_image_id}\nHUB_RECOVERY_BACKUP_IMAGE=sha256:${"9".repeat(64)}\n`, {mode: 0o600});
			expect(runHelper(args).status).not.toBe(0);
			fs.writeFileSync(binding.envPath, `HUB_RECOVERY_BFF_IMAGE=${validState.bff_image_id}\nHUB_RECOVERY_BACKUP_IMAGE=${validState.operations_image_id}\n`, {mode: 0o600});
			const realStatePath = path.join(dir, "active-fallback-real.tsv");
			fs.renameSync(binding.statePath, realStatePath);
			fs.symlinkSync(realStatePath, binding.statePath);
			expect(runHelper(args).status).not.toBe(0);
			fs.rmSync(binding.statePath);
			fs.writeFileSync(binding.statePath, `${Object.entries(validState).map(([key, value]) => `${key}\t${value}`).join("\n")}\n`, {mode: 0o600});

			const realEnvPath = path.join(dir, "active-fallback-real.env");
			fs.renameSync(binding.envPath, realEnvPath);
			fs.symlinkSync(realEnvPath, binding.envPath);
			expect(runHelper(args).status).not.toBe(0);
			fs.rmSync(binding.envPath);
			fs.writeFileSync(binding.envPath, `HUB_RECOVERY_BFF_IMAGE=${validState.bff_image_id}\nHUB_RECOVERY_BACKUP_IMAGE=${validState.operations_image_id}\n`, {mode: 0o600});

			fs.symlinkSync(path.join(dir, "missing-blocked-target"), binding.blockedPath);
			expect(runHelper(args).status).not.toBe(0);
		} finally {
			fs.rmSync(dir, {recursive: true, force: true});
		}
	});

	it("selects only the locked state binding and clears inherited recovery image values", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-recovery-job-run-"));
		try {
			const binding = writeRecoveryJobBinding(dir);
			const admissionLock = path.join(dir, "release.lock");
			const jobLock = path.join(dir, "backup.lock");
			const command = ["recovery-job-run", "--state", binding.statePath, "--env", binding.envPath, "--blocked", binding.blockedPath,
				"--admission-lock", admissionLock, "--job-lock", jobLock, "--", "python3", "-c",
				"import json,os; print(json.dumps([os.environ.get('HUB_RECOVERY_BFF_IMAGE'), os.environ.get('HUB_RECOVERY_BACKUP_IMAGE')]))"];
			const staleEnv = {
				...process.env,
				HUB_RECOVERY_BFF_IMAGE: "thelemartools-hub-bff",
				HUB_RECOVERY_BACKUP_IMAGE: "thelemartools-hub-backup",
			};
			fs.rmSync(binding.statePath);
			fs.rmSync(binding.envPath);
			const normal = runHelper(command, {env: staleEnv});
			expect(normal.status).toBe(0);
			expect(readChildJsonTuple(normal.stdout)).toEqual(["", ""]);

			const state = makeActiveFallbackState();
			fs.writeFileSync(binding.statePath, `${Object.entries(state).map(([key, value]) => `${key}\t${value}`).join("\n")}\n`, {mode: 0o600});
			fs.writeFileSync(binding.envPath, `HUB_RECOVERY_BFF_IMAGE=${state.bff_image_id}\nHUB_RECOVERY_BACKUP_IMAGE=${state.operations_image_id}\n`, {mode: 0o600});
			const active = runHelper(command, {env: staleEnv});
			expect(active.status).toBe(0);
			expect(readChildJsonTuple(active.stdout)).toEqual([state.bff_image_id, state.operations_image_id]);
		} finally {
			fs.rmSync(dir, {recursive: true, force: true});
		}
	});

	it("does not inspect or launch against state while a release replaces the active job projection", async () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-recovery-job-interleave-"));
		const binding = writeRecoveryJobBinding(dir);
		const admissionLock = path.join(dir, "release.lock");
		const lockReady = path.join(dir, "writer-holds-lock");
		const releaseWriter = path.join(dir, "allow-writer-exit");
		const writer = spawn("python3", ["-c", [
			"import fcntl, os, sys, time",
			"fd = os.open(sys.argv[1], os.O_CREAT | os.O_RDWR, 0o600)",
			"fcntl.flock(fd, fcntl.LOCK_EX)",
			"open(sys.argv[2], 'w').close()",
			"while not os.path.exists(sys.argv[3]): time.sleep(0.01)",
		].join("\n"), admissionLock, lockReady, releaseWriter], {stdio: "ignore"});
		const writerResult = new Promise(resolve => writer.once("close", (code, signal) => resolve({code, signal})));
		const jobArgs = [
			"recovery-job-run", "--state", binding.statePath, "--env", binding.envPath, "--blocked", binding.blockedPath,
			"--admission-lock", admissionLock, "--job-lock", path.join(dir, "backup.lock"),
			"--", "python3", "-c", "print('scheduled command launched')",
		];
		try {
			await waitForFile(lockReady);
			fs.writeFileSync(binding.blockedPath, "starting\n", {mode: 0o600});
			fs.writeFileSync(binding.statePath, "incomplete\tprojection\n", {mode: 0o600});
			fs.writeFileSync(binding.envPath, "HUB_RECOVERY_BFF_IMAGE=mutable-alias\n", {mode: 0o600});
			const duringTransition = runHelper(jobArgs);
			expect(duringTransition.status).not.toBe(0);
			expect(duringTransition.stderr).toMatch(/release admission lock is already held/);
			expect(duringTransition.stderr).not.toMatch(/projection|fenced/);
			expect(duringTransition.stdout).not.toContain("scheduled command launched");

			const updatedState = makeActiveFallbackState();
			fs.writeFileSync(binding.statePath, `${Object.entries(updatedState).map(([key, value]) => `${key}\t${value}`).join("\n")}\n`, {mode: 0o600});
			fs.writeFileSync(binding.envPath, `HUB_RECOVERY_BFF_IMAGE=${updatedState.bff_image_id}\nHUB_RECOVERY_BACKUP_IMAGE=${updatedState.operations_image_id}\n`, {mode: 0o600});
			fs.rmSync(binding.blockedPath);
			const stillLocked = runHelper(jobArgs);
			expect(stillLocked.status).not.toBe(0);
			expect(stillLocked.stderr).toMatch(/release admission lock is already held/);

			fs.writeFileSync(releaseWriter, "finish\n");
			expect(await writerResult).toEqual({code: 0, signal: null});
			const afterTransition = runHelper([
				...jobArgs.slice(0, jobArgs.indexOf("--job-lock") + 1),
				path.join(dir, "backup.lock"),
				"--", "python3", "-c",
				"import json,os; print(json.dumps([os.environ['HUB_RECOVERY_BFF_IMAGE'], os.environ['HUB_RECOVERY_BACKUP_IMAGE']]))",
			]);
			expect(afterTransition.status).toBe(0);
			expect(readChildJsonTuple(afterTransition.stdout)).toEqual([updatedState.bff_image_id, updatedState.operations_image_id]);
		} finally {
			if (writer.exitCode == null && writer.signalCode == null) {
				fs.writeFileSync(releaseWriter, "finish\n");
				await writerResult;
			}
			fs.rmSync(dir, {recursive: true, force: true});
		}
	});

	it("binds the active fallback to the release engine that actually ran", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-recovery-state-"));
		try {
			const {state, writeState, args, sourceSha, controlSha} = makeActiveRecoveryStateFixture(dir);
			const bound = runHelper(args);
			expect(bound.stderr).toBe("");
			expect(bound.status).toBe(0);
			// A protocol-6 fallback (B) is qualified only with both rules-policy and stash self-service switches off.
			expect(bound.stdout).toContain("qualified_switches\t{\"rulesPolicy\":[false],\"stashSelfServiceWithdraw\":[false]}\n");

			const candidateMissingFallbackArgs = [...args];
			candidateMissingFallbackArgs[candidateMissingFallbackArgs.indexOf("--candidate-sha") + 1] = controlSha;
			const candidateMissingFallback = runHelper(candidateMissingFallbackArgs);
			expect(candidateMissingFallback.status).not.toBe(0);
			expect(candidateMissingFallback.stderr).toMatch(/does not include the active fallback source/i);

			for (const [candidateProtocol, message] of [
				// A protocol-6 active fallback cannot read v2 named-modifier history a protocol-7 candidate writes.
				["7", /active fallback protocol does not match the next release protocol/i],
				["8", /no qualified full-workflow fallback contract/i],
			]) {
				const protocolArgs = [...args];
				protocolArgs[protocolArgs.indexOf("--candidate-protocol") + 1] = candidateProtocol;
				const mismatched = runHelper(protocolArgs);
				expect(mismatched.status).not.toBe(0);
				expect(mismatched.stderr).toMatch(message);
			}

			state.executing_engine_source_sha = sourceSha;
			writeState();
			const replacedEngine = runHelper(args);
			expect(replacedEngine.status).not.toBe(0);
			expect(replacedEngine.stderr).toMatch(/does not bind the executing release engine/i);
		} finally {
			fs.rmSync(dir, {recursive: true, force: true});
		}
	});
});

describe("Campaign Hub release helper protocol-7 active fallback switch states", () => {
	function writeManifest (dir, state, rulesPolicyHistory = makeRulesPolicyHistory()) {
		const manifestPath = path.join(dir, "qualified-fallback.json");
		const contract = makeProtocol7RecoveryContract({rulesPolicyHistory});
		const manifest = {
			schemaVersion: 1,
			source: {
				sha: state.source_sha,
				treeSha: state.source_tree_sha,
				tagName: state.source_tag_name,
				tagObjectSha: state.source_tag_object_sha,
				protocolVersion: state.protocol_version,
				requiredMigrationVersion: state.required_migration_version,
			},
			contract,
		};
		fs.writeFileSync(manifestPath, `${JSON.stringify(manifest)}\n`, {mode: 0o600});
		state.manifest_sha256 = crypto.createHash("sha256").update(fs.readFileSync(manifestPath)).digest("hex");
		return manifestPath;
	}

	it("reports fallback C's qualified switch states only from the manifest bound by the active state", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-recovery-state-p7-"));
		try {
			const {state, writeState, args} = makeActiveRecoveryStateFixture(dir, {protocol: "7", migration: "0016"});
			const manifestPath = writeManifest(dir, state);
			writeState();
			const bound = runHelper([...args, "--manifest", manifestPath]);
			expect(bound.stderr).toBe("");
			expect(bound.status).toBe(0);
			expect(bound.stdout).toContain("qualified_switches\t{\"rulesPolicy\":[true],\"stashSelfServiceWithdraw\":[false,true]}\n");

			const unbound = runHelper(args);
			expect(unbound.status).not.toBe(0);
			expect(unbound.stderr).toMatch(/requires its bound qualified manifest/i);

			fs.appendFileSync(manifestPath, " ");
			const tampered = runHelper([...args, "--manifest", manifestPath]);
			expect(tampered.status).not.toBe(0);
			expect(tampered.stderr).toMatch(/does not match the active fallback manifest digest/i);

			writeManifest(dir, state, makeRulesPolicyHistory({stashSelfServiceWithdraw: [true]}));
			writeState();
			const switchOnOnly = runHelper([...args, "--manifest", manifestPath]);
			expect(switchOnOnly.status).not.toBe(0);
			expect(switchOnOnly.stderr).toMatch(/qualified switch states are invalid/i);

			writeManifest(dir, state, makeRulesPolicyHistory({catalogVersions: [1]}));
			writeState();
			const staleCatalog = runHelper([...args, "--manifest", manifestPath]);
			expect(staleCatalog.status).not.toBe(0);
			expect(staleCatalog.stderr).toMatch(/catalog versions do not match the fallback source/i);
		} finally {
			fs.rmSync(dir, {recursive: true, force: true});
		}
	});
});

// deploy/hub/recovery-driver.sh is the reviewed producer of the never-deployed recovery-driver provenance pair.
// It runs here against a throwaway clean checkout and a stub `docker` that answers like the built driver image.
describe("Campaign Hub recovery-driver producer", () => {
	const DRIVER_FILES = [
		"deploy/hub/recovery-driver.sh",
		"deploy/hub/release-helper.py",
		"server/ops.Dockerfile",
		"package-lock.json",
		"server/scripts/restore-drill-baseline.mjs",
		"server/scripts/finalize-restore-drill.mjs",
		"server/scripts/restore-encrypted.mjs",
		"server/scripts/operations-evidence.mjs",
		"server/scripts/pg-env.mjs",
		"server/src/recovery-evidence.js",
		"server/src/restore-drill-targets.js",
		"server/src/restore-drill-targets.json",
	];
	const IMAGE = `sha256:${"d".repeat(64)}`;
	const STUB_DOCKER = `#!/bin/bash
printf '%s\\n' "$*" >>"$FAKE_DOCKER_LOG"
case "$1 $2" in
	"build "*) exit 0 ;;
	"image inspect")
		case "$*" in
			*image.revision*) printf '%s\\n' "$FAKE_REVISION" ;;
			*image.source*) printf '%s\\n' "https://github.com/TrueMichato/ThelemarTools" ;;
			*) printf '%s\\n' "$FAKE_IMAGE" ;;
		esac; exit 0 ;;
	"ps "*) printf '%s' "\${FAKE_CONTAINERS:-}"; exit 0 ;;
	"inspect "*) printf '%s\\n' "$FAKE_IMAGE"; exit 0 ;;
	"run "*)
		case "$*" in
			*"--entrypoint sha256sum"*)
				files=(); for arg in "$@"; do case "$arg" in server/*) files+=("$arg") ;; esac; done
				cd "$FAKE_SOURCE_ROOT" && shasum -a 256 "\${files[@]}" \\
					| awk -v stale="\${FAKE_STALE_FILE:-}" '$2 == stale {$1 = sprintf("%064d", 0)} {print $1 "  " $2}'; exit 0 ;;
			*"--entrypoint postgres"*) echo "postgres (PostgreSQL) \${FAKE_PG_MAJOR:-17}.6 (Debian 17.6-1.pgdg13+1)"; exit 0 ;;
			*"--entrypoint psql"*) echo "psql (PostgreSQL) 17.6 (Debian 17.6-1.pgdg13+1)"; exit 0 ;;
			*finalize-restore-drill.mjs*) echo "Error: Restore drill evidence is invalid." >&2; exit 1 ;;
			*restore-drill-baseline.mjs*) echo "Error: DATABASE_URL is required." >&2; exit 1 ;;
		esac ;;
esac
exit 1
`;

	function withDriverCheckout (callback) {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-recovery-driver-"));
		const checkout = path.join(dir, "checkout");
		const stateRoot = path.join(dir, "state");
		const binDir = path.join(dir, "bin");
		const dockerLog = path.join(dir, "docker.log");
		try {
			for (const file of DRIVER_FILES) {
				fs.mkdirSync(path.dirname(path.join(checkout, file)), {recursive: true});
				fs.copyFileSync(path.join(repoRoot, file), path.join(checkout, file));
			}
			fs.chmodSync(path.join(checkout, "deploy/hub/recovery-driver.sh"), 0o755);
			runGit(["init", "-q"], checkout);
			runGit(["config", "user.name", "Recovery Test"], checkout);
			runGit(["config", "user.email", "recovery@example.invalid"], checkout);
			runGit(["add", "."], checkout);
			runGit(["commit", "-q", "-m", "pin commit fixture"], checkout);
			const sha = runGit(["rev-parse", "HEAD"], checkout);
			fs.mkdirSync(binDir);
			fs.writeFileSync(path.join(binDir, "docker"), STUB_DOCKER, {mode: 0o755});
			const run = (phase, env = {}) => {
				const result = spawnSync("bash", [path.join(checkout, "deploy/hub/recovery-driver.sh"), phase], {
					encoding: "utf8",
					env: getIsolatedGitEnv({
						PATH: `${binDir}:${process.env.PATH}`,
						HOME: path.join(dir, "home"),
						LANG: "C",
						STATE_ROOT: stateRoot,
						HUB_ROOT: path.join(dir, "no-production-checkout"),
						FAKE_DOCKER_LOG: dockerLog,
						FAKE_IMAGE: IMAGE,
						FAKE_REVISION: sha,
						FAKE_SOURCE_ROOT: checkout,
						...env,
					}),
				});
				return {...result, dockerCalls: fs.existsSync(dockerLog) ? fs.readFileSync(dockerLog, "utf8").trim().split("\n") : []};
			};
			return callback({checkout, stateRoot, sha, driverDir: path.join(stateRoot, "recovery-driver", sha), run});
		} finally {
			fs.rmSync(dir, {recursive: true, force: true});
		}
	}

	it("builds, qualifies in isolation and records a pair that release-helper.py accepts and verify re-checks", () => {
		withDriverCheckout(({checkout, sha, driverDir, run}) => {
			const built = run("build");
			expect(built.stderr).toContain("provenance pair accepted by release-helper.py recovery-driver-provenance");
			expect(built.status).toBe(0);
			expect(runGit(["status", "--porcelain", "--untracked-files=all"], checkout)).toBe("");
			const build = built.dockerCalls.find(call => call.startsWith("build "));
			const root = fs.realpathSync(checkout);
			expect(build).toBe(`build --pull=false -q -f ${root}/server/ops.Dockerfile --build-arg VCS_REF=${sha} --build-arg VERSION=recovery-driver-${sha.slice(0, 12)} -t hub-recovery-driver:${sha.slice(0, 12)} ${root}`);
			for (const call of built.dockerCalls.filter(call => call.startsWith("run "))) {
				expect(call).toMatch(/^run --rm --network none --read-only --pull never /);
			}
			expect(fs.readdirSync(driverDir).sort()).toEqual(["binding.tsv", "build.log", "evidence.json", "manifest.json"]);
			for (const name of fs.readdirSync(driverDir)) expect(fs.statSync(path.join(driverDir, name)).mode & 0o777).toBe(0o600);

			const evidenceBytes = fs.readFileSync(path.join(driverDir, "evidence.json"));
			const evidence = JSON.parse(evidenceBytes);
			const manifest = JSON.parse(fs.readFileSync(path.join(driverDir, "manifest.json"), "utf8"));
			expect(manifest).toMatchObject({type: "never-deployed-recovery-driver", deploymentStatus: "never-deployed", source: {sha}, image: {id: IMAGE}});
			expect(manifest.qualification.evidenceSha256).toBe(crypto.createHash("sha256").update(evidenceBytes).digest("hex"));
			expect(evidence).toMatchObject({type: "reviewed-isolated-driver", status: "passed", sourceSha: sha, imageId: IMAGE});
			expect(evidence.checks).toMatchObject({
				revisionLabel: true,
				sourceLabel: true,
				finalizerRejectsInvalidEvidence: true,
				baselineRefusesWithoutDatabaseUrl: true,
				isolation: {network: "none", readOnlyRootFilesystem: true},
			});
			expect(Object.keys(evidence.checks.qualifiedFileSha256)).toHaveLength(8);
			expect(evidence.checks.postgresVersion).toMatch(/^postgres \(PostgreSQL\) 17\./);

			const helper = runHelper(["recovery-driver-provenance", "--manifest", path.join(driverDir, "manifest.json"),
				"--evidence", path.join(driverDir, "evidence.json"), "--git-root", checkout]);
			expect(helper.status).toBe(0);
			expect(helper.stdout).toBe(fs.readFileSync(path.join(driverDir, "binding.tsv"), "utf8"));
			const verified = run("verify");
			expect(verified.status).toBe(0);
			expect(verified.stdout).toBe(`${IMAGE}\t${sha}\n`);
			expect(run("build").stderr).toContain(`a recovery driver for ${sha} already exists`);

			// A tampered evidence byte breaks the manifest's evidence hash and verify refuses the driver.
			fs.writeFileSync(path.join(driverDir, "evidence.json"), evidenceBytes.toString().replace("\"status\": \"passed\"", "\"status\": \"passed\" "), {mode: 0o600});
			const tampered = run("verify");
			expect(tampered.status).toBe(1);
			expect(tampered.stderr).toContain("recovery-driver qualification evidence hash does not match");
			expect(tampered.stderr).toContain("recovery-driver provenance no longer verifies");
			expect(tampered.stdout).toBe("");
		});
	});

	it("refuses a dirty checkout before building anything", () => {
		withDriverCheckout(({checkout, driverDir, run}) => {
			fs.writeFileSync(path.join(checkout, "untracked.txt"), "local edit\n");
			const result = run("build");
			expect(result.status).toBe(1);
			expect(result.stderr).toContain("is not clean; use a clean checkout of the reviewed pin commit");
			expect(result.dockerCalls).toEqual([]);
			expect(fs.existsSync(driverDir)).toBe(false);
		});
	});

	it("records nothing when the image was ever deployed or fails isolated qualification", () => {
		const cases = [
			[{stateTsv: `candidate_image_4\t${IMAGE}\n`}, "is recorded in release state"],
			[{env: {FAKE_CONTAINERS: "abc123\n"}}, "backs production container abc123"],
			[{env: {FAKE_REVISION: "e".repeat(40)}}, "driver image revision label does not match"],
			[{env: {FAKE_STALE_FILE: "server/src/recovery-evidence.js"}}, "server/src/recovery-evidence.js inside the driver does not match the reviewed checkout"],
			[{env: {FAKE_PG_MAJOR: "16"}}, "driver PostgreSQL server is not major 17"],
		];
		for (const [{stateTsv, env}, message] of cases) {
			withDriverCheckout(({stateRoot, driverDir, run}) => {
				if (stateTsv) {
					fs.mkdirSync(path.join(stateRoot, "releases/hub-staging-x"), {recursive: true});
					fs.writeFileSync(path.join(stateRoot, "releases/hub-staging-x/state.tsv"), stateTsv);
				}
				const result = run("build", env);
				expect({message, stderr: result.stderr}).toEqual({message, stderr: expect.stringContaining(message)});
				expect(result.status).toBe(1);
				expect(fs.existsSync(driverDir)).toBe(false);
				expect(fs.readdirSync(path.join(stateRoot, "recovery-driver"))).toEqual([]);
			});
		}
	});
});

describe("Campaign Hub release helper protocol-7 fallback contract", () => {
	/** Builds a fallback tag and a candidate commit, then runs recovery-manifest against a written qualification. */
	function runProtocol7Manifest ({
		fallbackProtocol = "7",
		fallbackMigration = "0016",
		fallbackKinds = NAMED_MODIFIER_OPERATION_KINDS,
		candidateProtocol = "7",
		candidateMigration = "0016",
		candidateKinds = NAMED_MODIFIER_OPERATION_KINDS,
		contract = makeProtocol7RecoveryContract(),
		fallbackDeclarations = {},
		mutateFallback,
		command = "recovery-manifest",
		getManifestSha256 = sha256 => sha256,
		tamperManifest,
		getQualificationRun,
	} = {}) {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-recovery-protocol7-"));
		try {
			runGit(["init"], dir);
			runGit(["config", "user.name", "Recovery Test"], dir);
			runGit(["config", "user.email", "recovery@example.invalid"], dir);
			writeRecoverySourceDeclarations(dir, {protocol: fallbackProtocol, migration: fallbackMigration, operationKinds: fallbackKinds, ...fallbackDeclarations});
			mutateFallback?.(dir);
			runGit(["add", "-A"], dir);
			runGit(["commit", "-m", "fallback source"], dir);
			const source = {sha: runGit(["rev-parse", "HEAD"], dir), treeSha: runGit(["rev-parse", "HEAD^{tree}"], dir), tagName: "hub-recovery-p7"};
			runGit(["tag", "-a", source.tagName, "-m", "qualified fallback"], dir);
			source.tagObjectSha = runGit(["rev-parse", `refs/tags/${source.tagName}`], dir);
			writeRecoverySourceDeclarations(dir, {protocol: candidateProtocol, migration: candidateMigration, operationKinds: candidateKinds});
			fs.writeFileSync(path.join(dir, "candidate-marker"), "candidate\n");
			runGit(["add", "-A"], dir);
			runGit(["commit", "-m", "candidate"], dir);
			const candidateSha = runGit(["rev-parse", "HEAD"], dir);
			const configurationBinding = makeConfigurationBinding();
			const manifestPath = path.join(dir, "manifest.json");
			const evidencePath = path.join(dir, "qualification.json");
			writeQualifiedFallback({
				manifestPath,
				evidencePath,
				source,
				protocol: fallbackProtocol,
				migration: fallbackMigration,
				schemaCompatibleThrough: candidateMigration,
				contract,
				configurationBinding,
				...(getQualificationRun ? {qualificationRun: getQualificationRun(configurationBinding.sha256)} : {}),
			});
			const manifestSha256 = crypto.createHash("sha256").update(fs.readFileSync(manifestPath)).digest("hex");
			tamperManifest?.(manifestPath);
			return runHelper([
				command,
				...(command === "recovery-descriptor" ? ["--manifest-sha256", getManifestSha256(manifestSha256)] : []),
				"--manifest", manifestPath,
				"--evidence", evidencePath,
				"--git-root", dir,
				"--candidate-sha", candidateSha,
				"--protocol", candidateProtocol,
				"--source-migration", fallbackMigration,
				"--migration", candidateMigration,
				"--configuration-sha256", configurationBinding.sha256,
			]);
		} finally {
			fs.rmSync(dir, {recursive: true, force: true});
		}
	}

	it("binds a protocol-7 fallback that declares and qualified every named-modifier v2 kind", () => {
		const result = runProtocol7Manifest();
		expect(result.stderr).toBe("");
		expect(result.status).toBe(0);
		expect(result.stdout).toContain("protocol_version\t7\n");
		expect(result.stdout).toContain("required_migration_version\t0016\n");
		expect(result.stdout).toContain("qualified_switches\t{\"rulesPolicy\":[true],\"stashSelfServiceWithdraw\":[false,true]}\n");

		const stashOffOnly = runProtocol7Manifest({
			contract: makeProtocol7RecoveryContract({rulesPolicyHistory: makeRulesPolicyHistory({rulesPolicy: [false, true], stashSelfServiceWithdraw: [false]})}),
		});
		expect(stashOffOnly.status).not.toBe(0);
		expect(stashOffOnly.stderr).toMatch(/qualified switch states are invalid/i);
		expect(stashOffOnly.stdout).toBe("");
	});

	it("never lets a protocol-6 qualification stand in for a protocol-7 candidate", () => {
		for (const [options, message] of [
			[{fallbackProtocol: "6", fallbackMigration: "0014", contract: makeRecoveryContract()}, /recovery protocol does not match/i],
			[{fallbackProtocol: "6", fallbackMigration: "0014", contract: makeProtocol7RecoveryContract()}, /recovery protocol does not match/i],
			[{contract: makeRecoveryContract()}, /lacks named-modifier v2 history qualification/i],
		]) {
			const result = runProtocol7Manifest(options);
			expect(result.status).not.toBe(0);
			expect(result.stderr).toMatch(message);
		}
	});

	it("requires the complete named-modifier v2 history proof in a protocol-7 qualification", () => {
		const withHistory = mutate => {
			const contract = makeProtocol7RecoveryContract();
			mutate(contract);
			return contract;
		};
		for (const [contract, message] of [
			...["namedModifierV2History", "namedModifierExactReplay", "namedModifierPrivacy", "protocol6ClientFence"].map(flag => [
				withHistory(contract => { delete contract.workflows[flag]; }),
				/workflow qualification is incomplete/i,
			]),
			[withHistory(contract => { contract.workflows.namedModifierV2History = "true"; }), /workflow qualification is incomplete/i],
			[withHistory(contract => { contract.namedModifierHistory.operationVersion = 1; }), /history contract is invalid/i],
			[withHistory(contract => { contract.namedModifierHistory.operationVersion = "2"; }), /history contract is invalid/i],
			[withHistory(contract => { contract.namedModifierHistory.capability = "character.named_modifier_actions.v1"; }), /history contract is invalid/i],
			[withHistory(contract => { contract.namedModifierHistory.protocolMarker = "_hubProtocolVersion"; }), /history contract is invalid/i],
			[withHistory(contract => { contract.namedModifierHistory.operationKinds = []; }), /history contract is invalid/i],
			[withHistory(contract => { contract.namedModifierHistory.extra = true; }), /lacks named-modifier v2 history qualification/i],
			[makeProtocol7RecoveryContract({operationKinds: NAMED_MODIFIER_OPERATION_KINDS.slice(0, 2)}), /does not declare the qualified named-modifier kinds/i],
		]) {
			const result = runProtocol7Manifest({contract});
			expect(result.status).not.toBe(0);
			expect(result.stderr).toMatch(message);
		}
	});

	it("rejects a protocol-7 fallback that cannot read every kind the candidate can persist", () => {
		const candidateKinds = [...NAMED_MODIFIER_OPERATION_KINDS, "named_modifier.targeted_effect"];
		const narrower = runProtocol7Manifest({candidateKinds});
		expect(narrower.status).not.toBe(0);
		expect(narrower.stderr).toMatch(/cannot read every named-modifier kind/i);

		const matching = runProtocol7Manifest({
			fallbackKinds: candidateKinds,
			candidateKinds,
			contract: makeProtocol7RecoveryContract({operationKinds: candidateKinds}),
		});
		expect(matching.stderr).toBe("");
		expect(matching.status).toBe(0);
	});

	describe("with the planned counter-pack kind superset", () => {
		const supersetKinds = [...NAMED_MODIFIER_V2_OPERATION_KINDS, ...COUNTER_PACK_OPERATION_KINDS];
		const supersetFallback = {
			fallbackKinds: supersetKinds,
			contract: makeProtocol7RecoveryContract({operationKinds: supersetKinds}),
		};

		it("accepts a candidate whose kinds are the same superset or any narrower subset, in any order", () => {
			for (const candidateKinds of [
				supersetKinds,
				NAMED_MODIFIER_V2_OPERATION_KINDS,
				[...COUNTER_PACK_OPERATION_KINDS].reverse(),
				[...supersetKinds].reverse(),
			]) {
				const result = runProtocol7Manifest({...supersetFallback, candidateKinds});
				expect({candidateKinds, stderr: result.stderr, status: result.status}).toEqual({candidateKinds, stderr: "", status: 0});
			}
		});

		it("rejects a candidate that adds any kind after the fallback was frozen", () => {
			for (const candidateKinds of [
				[...supersetKinds, "spell_slot.restore_all"],
				["concentration.set", ...NAMED_MODIFIER_V2_OPERATION_KINDS],
			]) {
				const result = runProtocol7Manifest({...supersetFallback, candidateKinds});
				expect(result.status).not.toBe(0);
				expect(result.stderr).toMatch(/cannot read every named-modifier kind/i);
			}

			// A fallback frozen before the counter pack merged cannot cover a candidate that carries it.
			const preCounterPack = runProtocol7Manifest({
				fallbackKinds: NAMED_MODIFIER_V2_OPERATION_KINDS,
				contract: makeProtocol7RecoveryContract({operationKinds: NAMED_MODIFIER_V2_OPERATION_KINDS}),
				candidateKinds: supersetKinds,
			});
			expect(preCounterPack.status).not.toBe(0);
			expect(preCounterPack.stderr).toMatch(/cannot read every named-modifier kind/i);
		});

		it("rejects a qualified kind list that is reordered, partial, or extended relative to the fallback source", () => {
			const swapped = [...supersetKinds];
			[swapped[6], swapped[7]] = [swapped[7], swapped[6]];
			for (const operationKinds of [
				[...supersetKinds].reverse(),
				swapped,
				NAMED_MODIFIER_V2_OPERATION_KINDS,
				supersetKinds.slice(0, -1),
				[...supersetKinds, "spell_slot.restore_all"],
			]) {
				const result = runProtocol7Manifest({
					...supersetFallback,
					contract: makeProtocol7RecoveryContract({operationKinds}),
					candidateKinds: NAMED_MODIFIER_V2_OPERATION_KINDS,
				});
				expect(result.status).not.toBe(0);
				expect(result.stderr).toMatch(/does not declare the qualified named-modifier kinds/i);
			}
		});
	});

	describe("with the frozen r18 sixteen-kind list in a counter-pack-shaped fallback source", () => {
		const frozenKinds = R18_FROZEN_SEMANTIC_MODIFIER_OPERATION_KINDS;
		// The counter pack follows the literal list with derived declarations, including another Object.freeze([...]).
		const frozenFallback = {
			fallbackKinds: frozenKinds,
			fallbackDeclarations: {semanticDeclarationsAfterKinds: COUNTER_PACK_DERIVED_SEMANTIC_DECLARATIONS},
			contract: makeProtocol7RecoveryContract({operationKinds: frozenKinds}),
		};

		it("binds a manifest qualifying all sixteen kinds in source order, for the full and a narrower candidate", () => {
			for (const candidateKinds of [frozenKinds, NAMED_MODIFIER_V2_OPERATION_KINDS]) {
				const result = runProtocol7Manifest({...frozenFallback, candidateKinds});
				expect({candidateKinds, stderr: result.stderr, status: result.status}).toEqual({candidateKinds, stderr: "", status: 0});
			}
		});

		it("emits exactly the sixteen kinds, in order, in the checker descriptor", () => {
			const result = runProtocol7Manifest({...frozenFallback, candidateKinds: frozenKinds, command: "recovery-descriptor"});
			expect(result.stderr).toBe("");
			expect(result.status).toBe(0);
			const descriptor = JSON.parse(result.stdout);
			expect(descriptor.namedModifierOperationKinds).toEqual([...frozenKinds]);
			expect(normalizeRecoveryFallbackDescriptor(descriptor).namedModifierOperationKinds).toEqual([...frozenKinds]);
		});

		it("rejects a qualified list that drops, reorders or adds a kind", () => {
			const reordered = [...frozenKinds];
			[reordered[14], reordered[15]] = [reordered[15], reordered[14]];
			for (const operationKinds of [
				frozenKinds.filter(kind => kind !== "exhaustion.adjust"),
				frozenKinds.slice(1),
				reordered,
				[...frozenKinds, "concentration.set"],
			]) {
				const result = runProtocol7Manifest({...frozenFallback, contract: makeProtocol7RecoveryContract({operationKinds}), candidateKinds: frozenKinds});
				expect(result.status).not.toBe(0);
				expect(result.stderr).toMatch(/does not declare the qualified named-modifier kinds/i);
			}
		});

		it("rejects a candidate that declares a kind the frozen fallback lacks", () => {
			for (const [fallbackKinds, candidateKinds] of [
				[frozenKinds, [...frozenKinds, "concentration.set"]],
				[frozenKinds.slice(0, -1), frozenKinds],
			]) {
				const result = runProtocol7Manifest({
					...frozenFallback,
					fallbackKinds,
					contract: makeProtocol7RecoveryContract({operationKinds: fallbackKinds}),
					candidateKinds,
				});
				expect(result.status).not.toBe(0);
				expect(result.stderr).toMatch(/cannot read every named-modifier kind/i);
			}
		});
	});

	it("rejects protocol-7 fallback sources with missing, open, or pre-0016 declarations", () => {
		for (const [options, message] of [
			[{fallbackMigration: "0015"}, /migration 0016 or later/i],
			[{candidateMigration: "0015"}, /migration 0016 or later/i],
			[{mutateFallback: dir => fs.rmSync(path.join(dir, "js/hub/hub-semantic-operations.js"))}, /declarations are missing/i],
			[{mutateFallback: dir => {
				const file = path.join(dir, "js/hub/hub-semantic-operations.js");
				fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("Object.freeze([", "Object.freeze([\n\t...OTHER_KINDS,"));
			}}, /closed literal list/i],
			[{mutateFallback: dir => {
				const file = path.join(dir, "js/hub/hub-semantic-operations.js");
				fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("SEMANTIC_MODIFIER_OPERATION_VERSION = 2;", "SEMANTIC_MODIFIER_OPERATION_VERSION = 1;"));
			}}, /declarations are missing/i],
			[{mutateFallback: dir => {
				const file = path.join(dir, "js/hub/hub-capabilities.js");
				fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(/^export const HUB_CAPABILITY_NAMED_MODIFIER_ACTIONS.*$/m, ""));
			}}, /declarations are missing/i],
		]) {
			const result = runProtocol7Manifest(options);
			expect(result.status).not.toBe(0);
			expect(result.stderr).toMatch(message);
		}
	});

	describe("rules-policy history and Group 1 source-template contracts", () => {
		const withContract = mutate => {
			const contract = makeProtocol7RecoveryContract();
			mutate(contract);
			return contract;
		};
		const groupOneContracts = makeFallbackCSourceTemplateContracts();
		const baselineContracts = makeRecoveryContract().sourceTemplateContracts;

		const campaignRulesWithoutLegacyKey = () => fs.readFileSync(path.join(repoRoot, CAMPAIGN_RULES_SOURCE_PATH), "utf8")
			.replace(/^export const CAMPAIGN_PEER_TARGETING_LEGACY_KEY = "peerTargeting";\n/m, "");

		it("binds fallback C only when it qualified the stash self-service switch both off and on", () => {
			const both = runProtocol7Manifest({
				contract: makeProtocol7RecoveryContract({rulesPolicyHistory: makeRulesPolicyHistory({stashSelfServiceWithdraw: [false, true]})}),
			});
			expect(both.stderr).toBe("");
			expect(both.status).toBe(0);
			const stashOffOnly = runProtocol7Manifest({
				contract: makeProtocol7RecoveryContract({rulesPolicyHistory: makeRulesPolicyHistory({stashSelfServiceWithdraw: [false]})}),
			});
			expect(stashOffOnly.status).not.toBe(0);
			expect(stashOffOnly.stderr).toMatch(/qualified switch states are invalid/i);
		});

		it("requires the legacy peer-targeting flag to equal whether the fallback source declares the legacy key", () => {
			const campaignRules = campaignRulesWithoutLegacyKey();
			expect(campaignRules).not.toContain("CAMPAIGN_PEER_TARGETING_LEGACY_KEY = ");
			for (const [legacyPeerTargetingKey, fallbackDeclarations, isAccepted] of [
				[true, {}, true],
				[false, {}, false],
				[false, {campaignRules}, true],
				[true, {campaignRules}, false],
			]) {
				const result = runProtocol7Manifest({
					fallbackDeclarations,
					contract: makeProtocol7RecoveryContract({rulesPolicyHistory: makeRulesPolicyHistory({legacyPeerTargetingKey})}),
				});
				const declared = !fallbackDeclarations.campaignRules;
				if (isAccepted) {
					expect({legacyPeerTargetingKey, declared, stderr: result.stderr, status: result.status})
						.toEqual({legacyPeerTargetingKey, declared, stderr: "", status: 0});
				} else {
					expect({legacyPeerTargetingKey, declared, status: result.status}).not.toEqual({legacyPeerTargetingKey, declared, status: 0});
					expect(result.stderr).toMatch(/legacy peer-targeting key does not match the fallback source/i);
				}
			}
		});

		it("rejects a protocol-7 qualification with missing or partial rules-policy history", () => {
			for (const [contract, message] of [
				[withContract(contract => { delete contract.rulesPolicyHistory; }), /lacks rules-policy history qualification/i],
				[withContract(contract => { contract.rulesPolicyHistory = []; }), /lacks rules-policy history qualification/i],
				...["catalogVersions", "catalog2Rules", "legacyPeerTargetingKey", "workflows", "switchStatesQualified"].map(key => [
					withContract(contract => { delete contract.rulesPolicyHistory[key]; }),
					/lacks rules-policy history qualification/i,
				]),
				[withContract(contract => { contract.rulesPolicyHistory.extra = true; }), /lacks rules-policy history qualification/i],
				...["activeCatalog2Context", "historicalCatalog2Read", "stashWithdrawReplay", "peerTargetingOffEnforced"].flatMap(flag => [
					[withContract(contract => { delete contract.rulesPolicyHistory.workflows[flag]; }), /rules-policy workflow qualification is incomplete/i],
					[withContract(contract => { contract.rulesPolicyHistory.workflows[flag] = false; }), /rules-policy workflow qualification is incomplete/i],
					[withContract(contract => { contract.rulesPolicyHistory.workflows[flag] = "true"; }), /rules-policy workflow qualification is incomplete/i],
				]),
				[withContract(contract => { contract.rulesPolicyHistory.workflows.extra = true; }), /rules-policy workflow qualification is incomplete/i],
				[withContract(contract => { contract.rulesPolicyHistory.legacyPeerTargetingKey = "true"; }), /rules-policy history is invalid/i],
			]) {
				const result = runProtocol7Manifest({contract});
				expect(result.status).not.toBe(0);
				expect(result.stderr).toMatch(message);
			}
		});

		it("requires the qualified catalog versions and catalog-2 rules to equal the fallback source declarations in order", () => {
			for (const [rulesPolicyHistory, message] of [
				[makeRulesPolicyHistory({catalogVersions: [1]}), /catalog versions do not match the fallback source/i],
				[makeRulesPolicyHistory({catalogVersions: [2, 1]}), /catalog versions do not match the fallback source/i],
				[makeRulesPolicyHistory({catalogVersions: [1, 2, 3]}), /catalog versions do not match the fallback source/i],
				[makeRulesPolicyHistory({catalogVersions: [true, 2]}), /catalog versions do not match the fallback source/i],
				[makeRulesPolicyHistory({catalogVersions: ["1", "2"]}), /catalog versions do not match the fallback source/i],
				[makeRulesPolicyHistory({catalog2Rules: ["peer-targeting.enabled"]}), /catalog-2 rules do not match the fallback source/i],
				[makeRulesPolicyHistory({catalog2Rules: ["inventory.stash.self-service-withdrawals", "peer-targeting.enabled"]}), /catalog-2 rules do not match the fallback source/i],
				[makeRulesPolicyHistory({catalog2Rules: ["peer-targeting.enabled", "inventory.stash.self-service-withdrawals", "inventory.extra"]}), /catalog-2 rules do not match the fallback source/i],
			]) {
				const result = runProtocol7Manifest({contract: makeProtocol7RecoveryContract({rulesPolicyHistory})});
				expect(result.status).not.toBe(0);
				expect(result.stderr).toMatch(message);
			}
		});

		it("reads the catalog declarations from the fallback source tree, not the candidate or the manifest", () => {
			const campaignRules = fs.readFileSync(path.join(repoRoot, CAMPAIGN_RULES_SOURCE_PATH), "utf8");
			for (const [declarations, message] of [
				[{campaignRules: null}, /campaign rules declarations are missing or not closed/i],
				[{campaignRules: campaignRules.replace(/SUPPORTED_CAMPAIGN_RULES_CATALOG_VERSIONS = Object\.freeze\(\[/, "SUPPORTED_CAMPAIGN_RULES_CATALOG_VERSIONS = Object.freeze([\n\t...EXTRA_VERSIONS,")}, /campaign rules declarations are missing or not closed/i],
				[{campaignRules: campaignRules.replace(/\n\tCAMPAIGN_RULES_CATALOG_VERSION,\n\]\);/, "\n]);")}, /catalog versions do not match the fallback source/i],
				[{campaignRules: campaignRules.replace(/\t\[CAMPAIGN_STASH_SELF_SERVICE_RULE_ID\]: CAMPAIGN_RULES_CATALOG_VERSION,\n/, "")}, /catalog-2 rules do not match the fallback source/i],
				[{campaignRules: campaignRules.replace(/CAMPAIGN_PEER_TARGETING_LEGACY_KEY = "peerTargeting";/, "CAMPAIGN_PEER_TARGETING_LEGACY_KEY = \"peerTargetingV0\";")}, /legacy peer-targeting key does not match the fallback source/i],
			]) {
				const result = runProtocol7Manifest({fallbackDeclarations: declarations});
				expect(result.status).not.toBe(0);
				expect(result.stderr).toMatch(message);
			}
		});

		it("accepts exactly rulesPolicy [true] and stashSelfServiceWithdraw [false, true] as protocol-7 switch states", () => {
			for (const stashSelfServiceWithdraw of [[false], [true], [], [true, false], [false, false], [0, 1], ["false"], [false, true, true]]) {
				const result = runProtocol7Manifest({
					contract: makeProtocol7RecoveryContract({rulesPolicyHistory: makeRulesPolicyHistory({stashSelfServiceWithdraw})}),
				});
				expect({stashSelfServiceWithdraw, status: result.status}).not.toEqual({stashSelfServiceWithdraw, status: 0});
				expect(result.stderr).toMatch(/qualified switch states are invalid/i);
			}
			for (const rulesPolicy of [[false], [false, true], [], [1], [true, true], [true, false], ["true"]]) {
				const result = runProtocol7Manifest({
					contract: makeProtocol7RecoveryContract({rulesPolicyHistory: makeRulesPolicyHistory({rulesPolicy})}),
				});
				expect(result.status).not.toBe(0);
				expect(result.stderr).toMatch(/qualified switch states are invalid/i);
			}
			for (const contract of [
				withContract(contract => { contract.rulesPolicyHistory.switchStatesQualified.peerTargeting = [false]; }),
				withContract(contract => { delete contract.rulesPolicyHistory.switchStatesQualified.stashSelfServiceWithdraw; }),
				withContract(contract => { contract.rulesPolicyHistory.switchStatesQualified = []; }),
			]) {
				const result = runProtocol7Manifest({contract});
				expect(result.status).not.toBe(0);
				expect(result.stderr).toMatch(/qualified switch states are invalid/i);
			}
		});

		describe("required protocol-7 fallback leg evidence phases", () => {
			const STASH_OFF = "fallback-p7-stash-off";
			const STASH_ON = "fallback-p7-stash-on";
			const withPhases = mutate => configurationSha256 => {
				const run = makeProtocol7QualificationRun(configurationSha256);
				mutate(run, configurationSha256);
				return run;
			};
			const getPhase = (run, name) => run.phases.find(phase => phase.name === name);
			const expectPhaseRejection = (getQualificationRun, label) => {
				const result = runProtocol7Manifest({getQualificationRun});
				expect({label, status: result.status}).not.toEqual({label, status: 0});
				expect(result.stderr).toMatch(/protocol-7 qualification evidence lacks the exact fallback leg phases/i);
			};

			it("binds a protocol-7 run that recorded both fallback legs under the bound configuration", () => {
				const result = runProtocol7Manifest({getQualificationRun: withPhases(() => {})});
				expect(result.stderr).toBe("");
				expect(result.status).toBe(0);
				// Order of the phases and extra per-phase observations (recovery pre/postflight) are not contract.
				const reordered = runProtocol7Manifest({getQualificationRun: withPhases(run => { run.phases.reverse(); })});
				expect(reordered.stderr).toBe("");
				expect(reordered.status).toBe(0);
			});

			it.each([
				["no qualificationRun block", () => null],
				["a qualificationRun that is not an object", () => []],
				["no phases list", withPhases(run => { delete run.phases; })],
				["phases that are not a list", withPhases(run => { run.phases = {}; })],
				["a non-object phase", withPhases(run => { run.phases.push("fallback-p7-stash-on"); })],
				["a missing stash-off leg", withPhases(run => { run.phases = run.phases.filter(phase => phase.name !== STASH_OFF); })],
				["a missing stash-on leg", withPhases(run => { run.phases = run.phases.filter(phase => phase.name !== STASH_ON); })],
				["a duplicated stash-off leg", withPhases(run => { run.phases.push({...getPhase(run, STASH_OFF)}); })],
				["a duplicated stash-on leg", withPhases(run => { run.phases.push({...getPhase(run, STASH_ON)}); })],
				["a leg that ran the candidate", withPhases(run => { getPhase(run, STASH_OFF).runs = "candidate"; })],
				["a leg under the superset configuration profile", withPhases(run => { getPhase(run, STASH_ON).configurationProfile = "superset"; })],
				["a leg bound to another configuration fingerprint", withPhases(run => { getPhase(run, STASH_ON).configurationSha256 = "d".repeat(64); })],
				["a leg without a configuration fingerprint", withPhases(run => { delete getPhase(run, STASH_OFF).configurationSha256; })],
				["a stash-off leg run with stash on", withPhases(run => { getPhase(run, STASH_OFF).switches.stashSelfServiceWithdraw = true; })],
				["a stash-on leg run with stash off", withPhases(run => { getPhase(run, STASH_ON).switches.stashSelfServiceWithdraw = false; })],
				["a leg run with rules policy off", withPhases(run => { getPhase(run, STASH_ON).switches.rulesPolicy = false; })],
				["a leg with a truthy non-boolean switch", withPhases(run => { getPhase(run, STASH_ON).switches.stashSelfServiceWithdraw = "true"; })],
				["a leg with an extra switch", withPhases(run => { getPhase(run, STASH_OFF).switches.peerTargeting = false; })],
				["a leg without switches", withPhases(run => { delete getPhase(run, STASH_OFF).switches; })],
				["a leg with a failed workflow", withPhases(run => { getPhase(run, STASH_ON).workflows.stashWithdrawReplay = false; })],
				["a leg with a truthy non-boolean workflow", withPhases(run => { getPhase(run, STASH_OFF).workflows.namedModifierPrivacy = 1; })],
				["a leg missing a workflow", withPhases(run => { delete getPhase(run, STASH_OFF).workflows.peerTargetingOffEnforced; })],
				["a leg with an extra workflow", withPhases(run => { getPhase(run, STASH_ON).workflows.unreviewed = true; })],
				["a leg with zero checks", withPhases(run => { getPhase(run, STASH_OFF).checkCount = 0; })],
				["a leg with a negative check count", withPhases(run => { getPhase(run, STASH_OFF).checkCount = -3; })],
				["a leg with a fractional check count", withPhases(run => { getPhase(run, STASH_ON).checkCount = 1.5; })],
				["a leg with a boolean check count", withPhases(run => { getPhase(run, STASH_ON).checkCount = true; })],
				["a leg with a string check count", withPhases(run => { getPhase(run, STASH_ON).checkCount = "12"; })],
			])("rejects %s", (label, getQualificationRun) => {
				expectPhaseRejection(getQualificationRun, label);
			});

			it("rejects legs bound to a fingerprint other than the one the manifest and release resolved", () => {
				// Both legs agree with each other but not with configurationBinding.sha256.
				expectPhaseRejection(() => makeProtocol7QualificationRun("e".repeat(64)), "both legs on another fingerprint");
			});

			it("requires none of the protocol-7 leg phases for a protocol-6 fallback", () => {
				const result = runProtocol7Manifest({
					fallbackProtocol: "6",
					fallbackMigration: "0014",
					candidateProtocol: "6",
					candidateMigration: "0014",
					contract: makeRecoveryContract(),
				});
				expect(result.stderr).toBe("");
				expect(result.status).toBe(0);
			});

			it("revalidates the leg phases before emitting a checker descriptor", () => {
				const result = runProtocol7Manifest({
					command: "recovery-descriptor",
					getQualificationRun: withPhases(run => { run.phases = run.phases.filter(phase => phase.name !== STASH_ON); }),
				});
				expect(result.status).not.toBe(0);
				expect(result.stdout).toBe("");
				expect(result.stderr).toMatch(/protocol-7 qualification evidence lacks the exact fallback leg phases/i);
			});
		});

		it("requires every Group 1 source-template contract the fallback source declares, in declared order", () => {
			const swapped = [...groupOneContracts];
			[swapped[8], swapped[9]] = [swapped[9], swapped[8]];
			for (const sourceTemplateContracts of [
				baselineContracts,
				groupOneContracts.slice(0, -1),
				[...groupOneContracts.slice(0, 8), ...groupOneContracts.slice(9)],
				swapped,
				[...groupOneContracts, groupOneContracts[groupOneContracts.length - 1]],
			]) {
				const result = runProtocol7Manifest({contract: makeProtocol7RecoveryContract({sourceTemplateContracts})});
				expect(result.status).not.toBe(0);
				expect(result.stderr).toMatch(/source template contracts do not match the fallback source declaration/i);
			}
			for (const effectTemplateIds of [
				getEffectTemplateIds(baselineContracts),
				getEffectTemplateIds(groupOneContracts).slice(0, -1),
				[...getEffectTemplateIds(groupOneContracts)].reverse(),
			]) {
				const contract = withContract(value => { value.effectTemplateIds = effectTemplateIds; });
				const result = runProtocol7Manifest({contract});
				expect(result.status).not.toBe(0);
				expect(result.stderr).toMatch(/effect template IDs do not match the fallback source declaration/i);
			}
		});

		it("rejects a fallback source whose template-contract declaration is missing, open, or inconsistent", () => {
			const declaration = JSON.parse(fs.readFileSync(path.join(repoRoot, FALLBACK_TEMPLATE_CONTRACTS_SOURCE_PATH), "utf8"));
			for (const templateContracts of [
				null,
				"{not json",
				{...declaration, extra: true},
				{...declaration, contractVersion: 2},
				{...declaration, effectTemplateIds: declaration.effectTemplateIds.slice(0, -1)},
				{...declaration, sourceTemplateContracts: declaration.sourceTemplateContracts.slice(1)},
				{...declaration, sourceTemplateContracts: "all"},
			]) {
				const result = runProtocol7Manifest({fallbackDeclarations: {templateContracts}});
				expect(result.status).not.toBe(0);
				expect(result.stderr).toMatch(/fallback template-contract declaration is missing or invalid/i);
			}
			// A source tree that declares fewer templates binds only a manifest that qualified exactly those.
			const narrower = {
				contractVersion: 1,
				sourceTemplateContracts: groupOneContracts.slice(0, 10),
				effectTemplateIds: getEffectTemplateIds(groupOneContracts.slice(0, 10)),
			};
			const narrowerResult = runProtocol7Manifest({
				fallbackDeclarations: {templateContracts: narrower},
				contract: makeProtocol7RecoveryContract({sourceTemplateContracts: groupOneContracts.slice(0, 10)}),
			});
			expect(narrowerResult.stderr).toBe("");
			expect(narrowerResult.status).toBe(0);
			const widerManifest = runProtocol7Manifest({fallbackDeclarations: {templateContracts: narrower}});
			expect(widerManifest.status).not.toBe(0);
			expect(widerManifest.stderr).toMatch(/source template contracts do not match the fallback source declaration/i);
		});

		it("keeps protocol 6 on the exact B template counts and needs no rules-policy history", () => {
			const p6 = {fallbackProtocol: "6", fallbackMigration: "0014", candidateProtocol: "6", candidateMigration: "0014"};
			const baseline = runProtocol7Manifest({...p6, contract: makeRecoveryContract()});
			expect(baseline.stderr).toBe("");
			expect(baseline.status).toBe(0);
			for (const contract of [
				makeProtocol7RecoveryContract(),
				// Protocol 6 still binds exactly B's eight contracts; a Group 1 contract is not silently accepted.
				(() => {
					const value = makeRecoveryContract();
					value.sourceTemplateContracts = groupOneContracts.slice(0, 9);
					return value;
				})(),
			]) {
				const result = runProtocol7Manifest({...p6, contract});
				expect(result.status).not.toBe(0);
			}
		});

		it("emits the checker descriptor only from a digest-bound manifest", () => {
			const p7 = runProtocol7Manifest({command: "recovery-descriptor"});
			expect(p7.stderr).toBe("");
			expect(p7.status).toBe(0);
			const p7Descriptor = JSON.parse(p7.stdout);
			expect(p7Descriptor).toEqual({
				descriptorVersion: 2,
				sourceTemplateContracts: groupOneContracts,
				namedModifierOperationKinds: NAMED_MODIFIER_OPERATION_KINDS,
				rulesCatalogVersions: [1, 2],
				legacyPeerTargetingKey: true,
			});
			expect(p7.stdout.trim().split("\n")).toHaveLength(1);
			expect(normalizeRecoveryFallbackDescriptor(p7Descriptor)).toEqual(p7Descriptor);

			const supersetKinds = [...NAMED_MODIFIER_V2_OPERATION_KINDS, ...COUNTER_PACK_OPERATION_KINDS];
			const superset = runProtocol7Manifest({
				command: "recovery-descriptor",
				fallbackKinds: supersetKinds,
				fallbackDeclarations: {campaignRules: campaignRulesWithoutLegacyKey()},
				contract: makeProtocol7RecoveryContract({
					operationKinds: supersetKinds,
					rulesPolicyHistory: makeRulesPolicyHistory({legacyPeerTargetingKey: false}),
				}),
			});
			expect(superset.stderr).toBe("");
			expect(JSON.parse(superset.stdout)).toMatchObject({namedModifierOperationKinds: supersetKinds, legacyPeerTargetingKey: false});

			const p6 = runProtocol7Manifest({
				command: "recovery-descriptor",
				fallbackProtocol: "6",
				fallbackMigration: "0014",
				candidateProtocol: "6",
				candidateMigration: "0014",
				contract: makeRecoveryContract(),
			});
			expect(p6.stderr).toBe("");
			expect(p6.status).toBe(0);
			expect(JSON.parse(p6.stdout)).toEqual(DEFAULT_RECOVERY_FALLBACK_DESCRIPTOR);

			for (const options of [
				{getManifestSha256: () => "0".repeat(64)},
				{getManifestSha256: () => ""},
				{getManifestSha256: sha256 => sha256.toUpperCase()},
				{tamperManifest: manifestPath => fs.appendFileSync(manifestPath, " ")},
				{contract: makeProtocol7RecoveryContract({rulesPolicyHistory: makeRulesPolicyHistory({catalogVersions: [1]})})},
			]) {
				const refused = runProtocol7Manifest({command: "recovery-descriptor", ...options});
				expect(refused.status).not.toBe(0);
				expect(refused.stdout).toBe("");
			}
		});
	});

	it("fails closed for candidate protocols without a reviewed fallback contract", () => {
		const result = runProtocol7Manifest({fallbackProtocol: "8", candidateProtocol: "8"});
		expect(result.status).not.toBe(0);
		expect(result.stderr).toMatch(/no qualified full-workflow fallback contract/i);
	});

	it("projects protocol-7 recovery jobs only for named-modifier-aware schemas", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-recovery-job-protocol7-"));
		try {
			const protocol7State = {
				...makeActiveFallbackState(),
				protocol_version: "7",
				required_migration_version: "0016",
				schema_compatible_through: "0016",
			};
			const binding = writeRecoveryJobBinding(dir, protocol7State);
			const args = ["recovery-job-state", "--state", binding.statePath, "--env", binding.envPath, "--blocked", binding.blockedPath];
			expect(runHelper(args).status).toBe(0);
			for (const invalidState of [
				{...protocol7State, required_migration_version: "0015"},
				{...protocol7State, protocol_version: "8"},
			]) {
				writeRecoveryJobBinding(dir, invalidState);
				expect(runHelper(args).status).not.toBe(0);
			}
		} finally {
			fs.rmSync(dir, {recursive: true, force: true});
		}
	});
});
