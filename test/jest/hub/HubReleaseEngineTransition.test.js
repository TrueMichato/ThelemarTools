import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {getIsolatedGitEnv} from "./git-test-utils.js";

// The r18 release-engine transition (docs/hub/runbooks/deploy-promote.md, "r18 release-engine transition"):
// deployed r15.2 (D) promotes engine-maintenance commit E18, whose engine then promotes the r18 candidate (R).
const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const D = "d60b1a9a03d71c47306c06934e8e9d501ea92006";
const E18 = "0efbf7c5fb8ea81f11183dc3d9a444442886e5fc";
const R = "eaa97da2a52a56b4a2fdc1272557780263220ee0";
const MERGE = "306449e28f83603b95da1e594be06f92b014fc45";
const MERGE_FIRST_PARENT = "5c2725a74ee44b4c65a0880457c993405487807c";
const ALLOWLIST = ["deploy/hub/release-helper.py", "deploy/hub/release.sh"];
const PROHIBITED = [
	"server",
	"js",
	"package.json",
	"package-lock.json",
	"deploy/hub/migration-policy.json",
	"compose.hub.yml",
	"compose.hub.public.yml",
	"compose.hub.release.yml",
	"compose.hub.recovery-mode.yml",
];

const gitEnv = getIsolatedGitEnv();
const git = (...args) => spawnSync("git", args, {cwd: REPO_ROOT, encoding: "utf8", env: gitEnv});
const gitOut = (...args) => {
	const result = git(...args);
	if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
	return result.stdout;
};
const gitBlob = (rev, file) => {
	const result = spawnSync("git", ["show", `${rev}:${file}`], {cwd: REPO_ROOT, env: gitEnv});
	if (result.status !== 0) throw new Error(`git show ${rev}:${file} failed`);
	return result.stdout;
};
const sha256 = buffer => crypto.createHash("sha256").update(buffer).digest("hex");
const declaredProtocol = rev => gitOut("show", `${rev}:js/hub/hub-capabilities.js`)
	.match(/HUB_PROTOCOL_VERSION = "(\d+)"/)?.[1];
const declaredMigration = rev => gitOut("show", `${rev}:server/src/migration-version.js`)
	.match(/HUB_REQUIRED_MIGRATION_VERSION = "(\d{4})"/)?.[1];

const hasCommit = sha => git("cat-file", "-e", `${sha}^{commit}`).status === 0;
const historyAvailable = [D, E18, R, MERGE, MERGE_FIRST_PARENT].every(hasCommit);
const isShallow = git("rev-parse", "--is-shallow-repository").stdout.trim() === "true";
const describeHistory = historyAvailable ? describe : describe.skip;

// Runs one historical engine from a scratch directory with a bare environment. Both invocations below stop in
// argument parsing, before ROOT, the release lock, evidence, Docker or Git are touched.
function runHistoricalEngine (rev, args) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-engine-transition-"));
	try {
		fs.mkdirSync(path.join(dir, "deploy/hub"), {recursive: true});
		const script = path.join(dir, "deploy/hub/release.sh");
		fs.writeFileSync(script, gitBlob(rev, "deploy/hub/release.sh"), {mode: 0o755});
		const result = spawnSync("bash", [script, ...args], {
			cwd: dir,
			encoding: "utf8",
			env: {PATH: process.env.PATH, HOME: dir},
		});
		const entries = fs.readdirSync(dir, {recursive: true}).sort();
		return {...result, entries};
	} finally {
		fs.rmSync(dir, {recursive: true, force: true});
	}
}

describe("Campaign Hub r18 release-engine transition history", () => {
	it("has the D, E18, R and merge commits unless the checkout is shallow", () => {
		// A shallow CI checkout cannot reach historical objects; a full clone of the line must.
		expect(historyAvailable || isShallow).toBe(true);
	});
});

describeHistory(`Campaign Hub r18 release-engine transition${historyAvailable ? "" : " (skipped: shallow checkout lacks the transition commits)"}`, () => {
	it("proves the deployed r15.2 engine cannot run the r18 forward-fix release", () => {
		const engine = gitOut("show", `${D}:deploy/hub/release.sh`);
		expect(engine).not.toContain("accept-forward-fix");
		expect(engine).toContain(`EXPECTED_ROOT="\${HUB_RELEASE_EXPECTED_ROOT:-/home/ubuntu/ThelemarTools}"`);
		expect(engine).toContain(`-*) fail "unknown option: $1"; usage >&2; exit 2 ;;`);
		const gate = engine.slice(engine.indexOf("validate_recovery_fallback () {"));
		expect(gate.indexOf(`if [[ "$target_protocol" != "6" ]]; then`)).toBeGreaterThan(-1);
		expect(gate.indexOf(`fail "protocol \${target_protocol} requires a newly qualified full-workflow fallback"`))
			.toBeGreaterThan(gate.indexOf(`if [[ "$target_protocol" != "6" ]]; then`));
		expect(engine).toContain(`local expected="RELEASE \${TAG} \${TARGET_SHA}"`);
		expect(engine).not.toContain("FORWARD-FIX");

		const result = runHistoricalEngine(D, [`--accept-forward-fix=${R}`, "hub-staging-2026-11-30-r18"]);
		// `fail` returns 1 under `set -e`, so the script exits 1 before reaching its `exit 2`.
		expect(result.status).toBe(1);
		expect(result.stderr).toContain(`[hub-release] ERROR: unknown option: --accept-forward-fix=${R}`);
		expect(result.entries).toEqual(["deploy", "deploy/hub", "deploy/hub/release.sh"]);
	});

	it("builds E18 from exact D plus only the r18 engine and helper bytes", () => {
		expect(gitOut("rev-list", "--parents", "-n", "1", E18).trim()).toBe(`${E18} ${D}`);
		expect(gitOut("diff", "--name-only", D, E18).trim().split("\n").sort()).toEqual(ALLOWLIST);
		for (const file of ALLOWLIST) {
			const entry = gitOut("ls-tree", E18, file).trim();
			expect(entry).toBe(gitOut("ls-tree", R, file).trim());
			expect(entry).toBe(gitOut("ls-tree", MERGE, file).trim());
			expect(entry).toMatch(/^100755 blob /);
		}
		expect(git("diff", "--quiet", D, E18, "--", ...PROHIBITED).status).toBe(0);
		expect(gitOut("ls-tree", "--name-only", `${E18}:server/migrations`).trim().split("\n").at(-1))
			.toMatch(/^0014_/);
		expect(Object.keys(JSON.parse(gitOut("show", `${E18}:deploy/hub/migration-policy.json`)).migrations).at(-1))
			.toBe("0014");
	});

	it("keeps E18 at protocol 6 / 0014 under the r18 candidate at protocol 7 / 0016", () => {
		expect([declaredProtocol(D), declaredMigration(D)]).toEqual(["6", "0014"]);
		expect([declaredProtocol(E18), declaredMigration(E18)]).toEqual(["6", "0014"]);
		expect([declaredProtocol(R), declaredMigration(R)]).toEqual(["7", "0016"]);
	});

	it("makes E18 reachable from the multiplayer-hub line without changing its tree", () => {
		expect(git("merge-base", "--is-ancestor", D, R).status).toBe(0);
		expect(git("merge-base", "--is-ancestor", E18, R).status).not.toBe(0);
		expect(git("merge-base", "--is-ancestor", E18, "HEAD").status).toBe(0);
		expect(git("merge-base", "--is-ancestor", R, "HEAD").status).toBe(0);
		expect(gitOut("rev-list", "--parents", "-n", "1", MERGE).trim()).toBe(`${MERGE} ${MERGE_FIRST_PARENT} ${E18}`);
		expect(gitOut("rev-parse", `${MERGE}^{tree}`)).toBe(gitOut("rev-parse", `${MERGE_FIRST_PARENT}^{tree}`));
	});

	it("gives E18 an engine that parses the forward-fix acknowledgement and binds its own identity", () => {
		const engine = gitOut("show", `${E18}:deploy/hub/release.sh`);
		expect(engine).toContain("--accept-forward-fix=*)");
		expect(engine).toContain(`expected="\${expected} FORWARD-FIX"`);
		expect(engine).toContain(`[[ "$EXECUTING_ENGINE_SOURCE_SHA" == "$CONTROL_SHA" \\`);
		expect(engine).toContain("record release_engine_source_sha \"$EXECUTING_ENGINE_SOURCE_SHA\"");

		const result = runHistoricalEngine(E18, [`--accept-forward-fix=${R}`, "--help"]);
		expect(result.status).toBe(0);
		expect(result.stdout).toContain("--accept-forward-fix=<full-candidate-sha>");
		expect(result.entries).toEqual(["deploy", "deploy/hub", "deploy/hub/release.sh"]);
	});

	it("documents the engine identities E18 will record", () => {
		const runbook = fs.readFileSync(path.join(REPO_ROOT, "docs/hub/runbooks/deploy-promote.md"), "utf8");
		const section = runbook.slice(
			runbook.indexOf("## r18 release-engine transition"),
			runbook.indexOf("## Protocol-7 qualified fallback (ADR 0023)"),
		);
		expect(section).toContain(`\`release_engine_script_sha256\` = \`${sha256(gitBlob(E18, "deploy/hub/release.sh"))}\``);
		expect(section).toContain(`\`release_engine_helper_sha256\` = \`${sha256(gitBlob(E18, "deploy/hub/release-helper.py"))}\``);
		expect(section).toContain(`\`release_engine_source_sha\` = \`${E18}\``);
	});
});
