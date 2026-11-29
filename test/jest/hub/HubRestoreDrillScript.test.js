import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const scriptPath = path.join(repoRoot, "deploy/hub/restore-drill.sh");
const script = fs.readFileSync(scriptPath, "utf8");
const lines = script.split("\n");
const registry = JSON.parse(fs.readFileSync(path.join(repoRoot, "server/src/restore-drill-targets.json"), "utf8"));
const R15_2 = "hub-staging-2026-11-29-r15.2";
const R15_1 = "hub-staging-2026-11-29-r15.1";
const R15 = "hub-staging-2026-11-28-r15";
const R14B = "hub-staging-2026-11-28-r14b";
const R14 = "hub-staging-2026-11-27-r14";
const R13 = "hub-staging-2026-11-27-r13";
const R11F = "hub-staging-2026-10-12-r11f";
const PHASES = ["target", "preflight", "import", "validate", "baseline-before", "harness", "playwright-passed", "rollback", "baseline-after", "mw-expose", "mw-close", "cleanup", "finalize", "safe-failure", "monitor", "status"];
const recordScriptPath = path.join(repoRoot, "deploy/hub/record-restore-drill.sh");
const recordScript = fs.readFileSync(recordScriptPath, "utf8");
const DRILL_ID = "restore-r15-2-test";
const DRIVER_IMAGE = `sha256:${"d".repeat(64)}`;
const DRIVER_SHA = "c".repeat(40);
const BACKUP_PW = "drill-backup-pw-5ecret";

// A body runs to the next function or section divider; heredocs inside a body may contain a bare `}`.
function getFunctionBody (name) {
	const start = script.indexOf(`\n${name} () {\n`);
	if (start < 0) throw new Error(`function ${name} not found`);
	const rest = script.slice(start + name.length + 7);
	const end = rest.search(/^(?:[a-z_]+ \(\) \{|# -{20,})/m);
	return end < 0 ? rest : rest.slice(0, end);
}

// Runs the script with a stub `docker` first on PATH and an empty HOME, so a regression that reaches Docker
// or writes drill state is observable instead of touching the host.
function runScript (args, extraEnv = {}) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-restore-drill-script-"));
	const binDir = path.join(dir, "bin");
	const homeDir = path.join(dir, "home");
	const dockerLog = path.join(dir, "docker.log");
	fs.mkdirSync(binDir);
	fs.mkdirSync(homeDir);
	fs.writeFileSync(path.join(binDir, "docker"), `#!/bin/sh\necho "$@" >>"${dockerLog}"\nexit 1\n`, {mode: 0o755});
	try {
		const result = spawnSync("bash", [scriptPath, ...args], {
			encoding: "utf8",
			env: {PATH: `${binDir}:${process.env.PATH}`, HOME: homeDir, LANG: "C", ...extraEnv},
		});
		return {
			...result,
			isDockerCalled: fs.existsSync(dockerLog),
			homeEntries: fs.readdirSync(homeDir),
		};
	} finally {
		fs.rmSync(dir, {recursive: true, force: true});
	}
}

// Runs one phase of a copy of the script against synthetic drill state. The copy sits beside a fake
// recovery-driver.sh (printing `driverBinding`), so the driver check is exercised without Git or Docker; the stub
// `docker` logs every call, answers `container inspect`, and for `run` copies any --env-file it is given and
// prints `runStdout`.
function runDrillPhase (args, {vars = {}, phases = [], secrets = {}, driverBinding = `${DRIVER_IMAGE}\t${DRIVER_SHA}`, runStdout = "", extraFiles = {}} = {}) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-restore-drill-phase-"));
	const binDir = path.join(dir, "bin");
	const homeDir = path.join(dir, "home");
	const hubDir = path.join(dir, "deploy/hub");
	const drillRoot = path.join(homeDir, ".local/state/thelemar-hub/restore-drill");
	const drillDir = path.join(drillRoot, DRILL_ID);
	const dockerLog = path.join(dir, "docker.log");
	const envCapture = path.join(dir, "captured.env");
	fs.mkdirSync(binDir);
	fs.mkdirSync(hubDir, {recursive: true});
	fs.mkdirSync(drillDir, {recursive: true});
	fs.copyFileSync(scriptPath, path.join(hubDir, "restore-drill.sh"));
	fs.writeFileSync(path.join(hubDir, "recovery-driver.sh"), `#!/bin/sh\nprintf '%s\\n' '${driverBinding}'\n`, {mode: 0o755});
	fs.writeFileSync(path.join(dir, "run.out"), runStdout);
	fs.writeFileSync(path.join(binDir, "docker"), `#!/bin/bash
printf '%s\\n' "$*" >>"${dockerLog}"
case "$1" in
	container) exit 0 ;;
	run)
		prev=""
		for arg in "$@"; do [ "$prev" = "--env-file" ] && cp "$arg" "${envCapture}"; prev="$arg"; done
		cat "${path.join(dir, "run.out")}"; exit 0 ;;
esac
exit 1
`, {mode: 0o755});
	fs.writeFileSync(path.join(drillRoot, "current"), `${DRILL_ID}\n`);
	const allVars = {DRILL_ID, RESTORE_DRILL_TARGET: R15_2, RECOVERY_DRIVER_IMAGE: DRIVER_IMAGE, RECOVERY_DRIVER_SHA: DRIVER_SHA, ...vars};
	fs.writeFileSync(path.join(drillDir, "vars"), Object.entries(allVars).map(([key, value]) => `${key}=${value}\n`).join(""), {mode: 0o600});
	fs.writeFileSync(path.join(drillDir, "phases"), phases.map(phase => `${phase} 1700000000\n`).join(""), {mode: 0o600});
	fs.writeFileSync(path.join(drillDir, "secrets.env"), Object.entries(secrets).map(([key, value]) => `${key}=${value}\n`).join(""), {mode: 0o600});
	for (const [name, body] of Object.entries(extraFiles)) fs.writeFileSync(path.join(drillDir, name), body, {mode: 0o600});
	try {
		const result = spawnSync("bash", [path.join(hubDir, "restore-drill.sh"), ...args], {
			encoding: "utf8",
			env: {PATH: `${binDir}:${process.env.PATH}`, HOME: homeDir, LANG: "C", RESTORE_DRILL_TARGETS_FILE: path.join(repoRoot, "server/src/restore-drill-targets.json")},
		});
		const read = name => (fs.existsSync(path.join(drillDir, name)) ? fs.readFileSync(path.join(drillDir, name), "utf8") : null);
		return {
			...result,
			dockerCalls: fs.existsSync(dockerLog) ? fs.readFileSync(dockerLog, "utf8").trim().split("\n") : [],
			capturedEnv: fs.existsSync(envCapture) ? fs.readFileSync(envCapture, "utf8") : null,
			drillFiles: fs.readdirSync(drillDir),
			phasesFile: read("phases"),
			safeFailures: read("safe-failures"),
			modes: Object.fromEntries(fs.readdirSync(drillDir).map(name => [name, fs.statSync(path.join(drillDir, name)).mode & 0o777])),
		};
	} finally {
		fs.rmSync(dir, {recursive: true, force: true});
	}
}

function getSnapshot (phase, overrides = {}) {
	return `${JSON.stringify({
		phase,
		status: "ready",
		releaseTag: R15_2,
		capturedAt: "2026-12-01T10:05:00.000Z",
		protocolVersion: 6,
		appliedMigrationVersions: [],
		pendingMigrationVersions: [],
		migrationLedgerSha256: "0".repeat(64),
		fixtureCollisionChecked: phase === "before",
		fixtureCollision: false,
		unvalidatedConstraintCount: 0,
		structuralCounts: {},
		...overrides,
	})}\n`;
}

// A git hook (e.g. pre-commit) exports GIT_DIR/GIT_INDEX_FILE, which would point `git -C <scratch repo>` at this
// repository; scratch-repo helpers must drop every inherited GIT_* variable.
const isolatedGitEnv = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));

describe("Campaign Hub restore-drill operator script", () => {
	it("requires an explicit phase and prints the phased usage with exit 2", () => {
		for (const args of [[], ["bogus"], ["down"]]) {
			const result = runScript(args);
			expect(result.status).toBe(2);
			for (const phase of PHASES) expect(result.stdout).toContain(`./restore-drill.sh ${phase}`);
			expect(result.stdout).toContain("finalize-restore-drill.mjs");
			expect(result.isDockerCalled).toBe(false);
			expect(result.homeEntries).toEqual([]);
		}
	});

	it("refuses the legacy record phase before touching Docker or drill state", () => {
		const result = runScript(["record"]);
		expect(result.status).toBe(1);
		expect(result.stderr).toContain("STOP: record is not supported");
		expect(result.stderr).toContain("finalize-restore-drill.mjs");
		expect(result.isDockerCalled).toBe(false);
		expect(result.homeEntries).toEqual([]);
	});

	it("never gives an importer the operations evidence URL or a production network", () => {
		expect(script).not.toMatch(/HUB_OPERATIONS_DATABASE_URL=/);
		expect(script).not.toMatch(/HUB_OPERATIONS_DB_PASSWORD\)/);
		const connects = lines.filter(line => /docker network connect\b/.test(line));
		expect(connects.length).toBeGreaterThan(0);
		for (const line of connects) expect(line).toMatch(/docker network connect "\$NET" /);
		for (const line of lines.filter(line => /--network\b/.test(line))) {
			expect(line).toMatch(/--network (none|"\$(NET|EDGE_NET|MW_NET)")/);
		}
		const productionNetworkUses = lines.filter(line => line.includes("PROD_NETWORK"));
		const preflight = getFunctionBody("phase_preflight");
		for (const line of productionNetworkUses) expect(preflight).toContain(line);
	});

	it("uses no Compose lifecycle or host-wide cleanup and removes only drill-scoped resources", () => {
		expect(script).not.toMatch(/\bdocker[- ]compose\b/);
		expect(script).not.toMatch(/\bprune\b/);
		expect(script).not.toMatch(/\bdown\s+-v\b/);
		expect(script).not.toMatch(/systemctl\s+(stop|disable|restart|mask)\b/);
		const drillTarget = /^(\$(DB_CT|RUNNER_CT|BFF_CT|STATIC_CT|EDGE_CT|NET|EDGE_NET|MW_NET|TEST_IMAGE|ids)|"\$(DB_CT|RUNNER_CT|BFF_CT|STATIC_CT|EDGE_CT|NET|EDGE_NET|MW_NET|TEST_IMAGE|base_tag)")$/;
		const removals = [...script.matchAll(/docker (?:rm(?: -f)?|rmi|network rm|volume rm|stop -t \d+) ((?:"\$\w+"|\$\w+)(?: (?:"\$\w+"|\$\w+))*)/g)];
		expect(removals.length).toBeGreaterThan(5);
		for (const [, targets] of removals) {
			for (const target of targets.split(" ")) expect(target).toMatch(drillTarget);
		}
		const cleanup = getFunctionBody("phase_cleanup");
		for (const listing of cleanup.match(/docker (?:ps -aq|network ls -q|volume ls -q) [^)]*/g)) {
			expect(listing).toContain(`--filter "label=$LABEL"`);
		}
		expect(script).toMatch(/LABEL="\$LABEL_KEY=\$DRILL_ID"/);
	});

	it("publishes drill ports on loopback only and verifies the binding", () => {
		const publishes = [...script.matchAll(/(?:\s-p|--publish)[ =]"?([^"\s]*:\d+)"?/g)].map(match => match[1]);
		expect(publishes.length).toBeGreaterThan(0);
		for (const publish of publishes) expect(publish).toMatch(/^127\.0\.0\.1:/);
		expect(script).toMatch(/\[ "\$binding" = "127\.0\.0\.1:\$DRILL_EDGE_PORT" \]/);
		expect(script).toMatch(/\[ "\$binding" = "127\.0\.0\.1:\$MW_DB_PORT" \]/);
	});

	it("writes secrets only into private files, never to output", () => {
		expect(script).toMatch(/^umask 077$/m);
		const secretUse = /\$\(secret |env_get "\$HUB_ENV_FILE" HUB_(BACKUP_ENCRYPTION_KEY|METRICS_TOKEN)/;
		const printed = lines.filter(line => secretUse.test(line) && /^\s*(log|ok|warn|die|echo|cat)\b/.test(line));
		expect(printed).toEqual([]);
		for (const line of lines.filter(line => secretUse.test(line) && /^\s*printf\b/.test(line))) {
			expect(line).toMatch(/>"\$[A-Za-z_]+[^"]*"$/);
		}
	});

	it("credits only the isolated drill in its own evidence and never claims operational freshness", () => {
		const cleanup = getFunctionBody("phase_cleanup");
		expect(cleanup).toContain(`"operationalFreshnessRecorded": False`);
		expect(cleanup).not.toMatch(/"record":/);
		expect(cleanup).toContain("os.O_EXCL, 0o600");
		const importPhase = getFunctionBody("phase_import");
		expect(importPhase).toContain(`"completedDrill": false`);
	});

	it("keeps its restore-drill age limit and timer guard in step with the host monitor and timers", () => {
		const monitorHost = fs.readFileSync(path.join(repoRoot, "deploy/hub/monitor-host.sh"), "utf8");
		const monitorLimit = /assert_max_metric hub_last_restore_drill_age_seconds (\d+)/.exec(monitorHost)?.[1];
		expect(monitorLimit).toBeDefined();
		expect(getFunctionBody("phase_monitor")).toContain(`v <= ${monitorLimit}`);

		const guard = /\[ "\$hm" -ge (\d{4}) \] && \[ "\$hm" -lt (\d{4}) \]/.exec(getFunctionBody("phase_preflight"));
		expect(guard).not.toBeNull();
		const [, from, to] = guard.map(Number);
		for (const timer of ["thelemar-hub-backup.timer", "thelemar-hub-maintenance.timer"]) {
			const unit = fs.readFileSync(path.join(repoRoot, "deploy/hub/systemd", timer), "utf8");
			const [, hour, minute] = /OnCalendar=\*-\*-\* (\d{2}):(\d{2}):\d{2} UTC/.exec(unit);
			const hm = Number(`${hour}${minute}`);
			expect(hm).toBeGreaterThanOrEqual(from);
			expect(hm).toBeLessThan(to);
		}
	});
	it("defaults to the reviewed r15.2 registry target with its exact image pins and preserved r15 rollback images", () => {
		expect(registry.defaultTarget).toBe(R15_2);
		expect(runScript([]).stdout).toContain(R15_2);
		const target = runScript(["target"]);
		expect(target.status).toBe(0);
		expect(target.stdout).toContain("source d60b1a9a03d71c47306c06934e8e9d501ea92006, protocol 6, migrations 0001..0014");
		expect(target.stdout).toContain("ok   BFF image sha256:fcc6fd2461564bc2e7d2d755976425d1c621aedd61245707750787fa2e0430c7; static image sha256:cea3e19fd564d8505460202105802802e176f07c3bb2e043bba99085252569ad");
		expect(target.stdout).toContain(`ok   previous release ${R15} (0978db25405fc26512ec5b785cd6a5bd5e5a5e61): BFF sha256:514dba581a3b248ddab07d34a4eaacc847b6909fccee0eed0a67316e1f0b4880, static sha256:223bfc5d752517c74441fa94a8fc8d258871d4a0e753695500265793c06a11c2`);
		expect(target.stdout).toContain("ok   every pin the drill and finalizer require is reviewed");
		expect(target.isDockerCalled).toBe(false);
		expect(target.homeEntries).toEqual([]);

		// An environment value may only restate a reviewed pin, never replace it.
		const contradicted = runScript(["preflight"], {EXPECTED_BFF_ID: `sha256:${"0".repeat(64)}`});
		expect(contradicted.status).toBe(1);
		expect(contradicted.stderr).toContain("EXPECTED_BFF_ID");
		expect(contradicted.isDockerCalled).toBe(false);
		expect(contradicted.homeEntries).toEqual([]);
	});

	it("keeps the pinned r14b target selectable with its exact image pins and preserved r13 rollback images", () => {
		const target = runScript(["target"], {RESTORE_DRILL_TARGET: R14B});
		expect(target.status).toBe(0);
		expect(target.stdout).toContain("source 4883bde0a79fa3afa72a386f9df0136d87643923, protocol 6, migrations 0001..0014");
		expect(target.stdout).toContain("ok   BFF image sha256:f61c4fd190921d8710e5d15086c90e8b99455bb1e20b0940697025e5e9073940; static image sha256:a831ef3d5355ef48d74cab3f372c01f3ea7ea08067451d5f0fe9ff8ae276f5d3");
		expect(target.stdout).toContain(`ok   previous release ${R13} (f5ea711ab1a6645090e6bb431e785ce95d1475f5): BFF sha256:8075a4811abb7fac8f239815205990cc93262c8f3823c6d0df1b5643cc790794, static sha256:909ad7b472e8f25c3a63804b96178212175744319d497103869f3d6b9d8079ef`);
		expect(target.stdout).toContain("ok   every pin the drill and finalizer require is reviewed");
		expect(target.isDockerCalled).toBe(false);
		expect(target.homeEntries).toEqual([]);
	});

	it("never accepts the undeployed r15.1 or r14 tags as drill targets", () => {
		for (const tag of [R15_1, R14]) {
			const result = runScript(["preflight"], {RESTORE_DRILL_TARGET: tag});
			expect(result.status).toBe(1);
			expect(result.stderr).toContain(`Unknown restore drill target "${tag}"`);
			expect(result.isDockerCalled).toBe(false);
			expect(result.homeEntries).toEqual([]);
		}
	});

	it("keeps the unpinned r13 target selectable but failing closed before any Docker or drill state", () => {
		for (const phase of ["target", "preflight"]) {
			const result = runScript([phase], {RESTORE_DRILL_TARGET: R13});
			expect(result.status).toBe(1);
			expect(result.stderr).toContain(`STOP: Restore drill target ${R13} has no reviewed BFF image ID pin; capture it read-only (see backup-restore.md) and land a reviewed commit.`);
			expect(result.isDockerCalled).toBe(false);
			expect(result.homeEntries).toEqual([]);
		}
		const r13 = runScript(["target"], {RESTORE_DRILL_TARGET: R13});
		expect(r13.stdout).toContain("previous release hub-staging-2026-10-30-r12 (3867e67049ca204898788a09c833bba96011ef2b)");
	});

	it("still resolves the fully pinned historical r11f target and rejects unknown or contradicting targets", () => {
		const r11f = runScript(["target"], {RESTORE_DRILL_TARGET: R11F});
		expect(r11f.status).toBe(0);
		expect(r11f.stdout).toContain("every pin the drill and finalizer require is reviewed");
		expect(r11f.isDockerCalled).toBe(false);

		const unknown = runScript(["preflight"], {RESTORE_DRILL_TARGET: "hub-staging-2099-01-01-r99"});
		expect(unknown.status).toBe(1);
		expect(unknown.stderr).toContain(`Unknown restore drill target "hub-staging-2099-01-01-r99"`);
		expect(unknown.isDockerCalled).toBe(false);
		expect(unknown.homeEntries).toEqual([]);

		const contradicted = runScript(["preflight"], {RESTORE_DRILL_TARGET: R11F, EXPECTED_BFF_ID: `sha256:${"0".repeat(64)}`});
		expect(contradicted.status).toBe(1);
		expect(contradicted.stderr).toContain("EXPECTED_BFF_ID");
		expect(contradicted.isDockerCalled).toBe(false);
		expect(contradicted.homeEntries).toEqual([]);
	});

	it("takes every pin from the registry instead of hard-coding release identities", () => {
		for (const target of registry.targets) {
			const pins = [target.releaseSourceSha, target.migrationLedgerSha256, target.bffImageId, target.staticImageId,
				target.previousRelease?.releaseSourceSha, target.previousRelease?.bffImageId, target.previousRelease?.staticImageId];
			for (const pin of pins.filter(Boolean)) expect(script).not.toContain(pin.replace(/^sha256:/, ""));
		}
		expect(script).not.toMatch(/sha256:[0-9a-f]{64}/);
	});

	it("refuses the 0009-only migration-window phases for a later archive before touching Docker", () => {
		for (const args of [["mw-expose"], ["mw-close", "passed"]]) {
			const result = runScript(args);
			expect(result.status).toBe(1);
			expect(result.stderr).toContain(`is only for a 0009 archive (the 0010-0014 migration-window measurement); ${R15_2} restores a 0014 archive`);
			expect(result.isDockerCalled).toBe(false);
			expect(result.homeEntries).toEqual([]);
		}
		expect(getFunctionBody("phase_mw_expose")).toMatch(/^\s*require_mw_archive mw-expose\n/);
		expect(getFunctionBody("phase_mw_close")).toMatch(/^\s*require_mw_archive mw-close\n/);
	});

	it("rolls back only to exactly known previous-release images", () => {
		const rollback = getFunctionBody("phase_rollback");
		expect(rollback).toContain("mark rollback unknown-prior-images");
		expect(rollback).toContain("mark rollback missing-prior-images");
		expect(getFunctionBody("phase_preflight")).toContain(`previous_images_preserved`);
	});

	// The compose.hub.yml of r14 and later (r14b, r15, r15.2) passes HUB_CAMPAIGN_RULES_POLICY_ENABLED from .env.hub
	// to the BFF, so for the r15.2 drill both the target leg and the r15 rollback leg follow .env.hub; r13's does not,
	// so production r13 (and release.sh's rollback to it) runs with the switch off even though its BFF reads it. The
	// two synthetic commits below keep both branches covered.
	it("gives each BFF leg the campaign-rules-policy switch its own release's Compose file gives it in production", () => {
		const compose = fs.readFileSync(path.join(repoRoot, "compose.hub.yml"), "utf8");
		const passthrough = /^[ \t]+HUB_CAMPAIGN_RULES_POLICY_ENABLED: \$\{HUB_CAMPAIGN_RULES_POLICY_ENABLED:-false\}\n/m;
		expect(compose).toMatch(passthrough);
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-restore-drill-rules-policy-"));
		const git = (...args) => spawnSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@invalid", "-c", "commit.gpgsign=false", ...args], {encoding: "utf8", env: isolatedGitEnv()});
		const commit = body => {
			fs.writeFileSync(path.join(dir, "compose.hub.yml"), body);
			git("add", "compose.hub.yml");
			git("commit", "-q", "-m", "c");
			return git("rev-parse", "HEAD").stdout.trim();
		};
		try {
			git("init", "-q");
			const withSwitch = commit(compose);
			const withoutSwitch = commit(compose.replace(passthrough, ""));
			const prodEnv = /^prod_env \(\) \{.*\}$/m.exec(script)[0];
			const fn = name => `${name} () {\n${getFunctionBody(name)}`;
			const run = (sha, envBody) => {
				const envFile = path.join(dir, "env.hub");
				if (envBody == null) fs.rmSync(envFile, {force: true});
				else fs.writeFileSync(envFile, envBody, {mode: 0o600});
				return spawnSync("bash", ["-c", `set -euo pipefail\n${fn("env_get")}\n${prodEnv}\n${fn("rules_policy_for")}\nrules_policy_for "$1"`, "x", sha], {
					encoding: "utf8",
					env: {PATH: process.env.PATH, HUB_ROOT: dir, HUB_ENV_FILE: path.join(dir, "env.hub"), LANG: "C"},
				});
			};
			for (const [sha, envBody, expected] of [
				[withSwitch, "HUB_CAMPAIGN_RULES_POLICY_ENABLED=true\n", "true"],
				[withSwitch, "HUB_CAMPAIGN_RULES_POLICY_ENABLED=false\n", "false"],
				[withSwitch, "HUB_CAMPAIGN_RULES_POLICY_ENABLED=TRUE\n", "false"],
				[withSwitch, "HUB_AUTH_PROVIDERS=github\n", "false"],
				[withSwitch, null, "false"],
				[withoutSwitch, "HUB_CAMPAIGN_RULES_POLICY_ENABLED=true\n", "false"],
			]) {
				const result = run(sha, envBody);
				expect({sha, envBody, status: result.status, stdout: result.stdout}).toEqual({sha, envBody, status: 0, stdout: expected});
			}
			const missing = run("f".repeat(40), "HUB_CAMPAIGN_RULES_POLICY_ENABLED=true\n");
			expect(missing.status).not.toBe(0);
			expect(missing.stdout).toBe("");
		} finally {
			fs.rmSync(dir, {recursive: true, force: true});
		}

		const bffEnv = spawnSync("bash", ["-c", `die () { printf 'STOP: %s\\n' "$*" >&2; exit 1; }\nwrite_env () { echo WROTE; }\n${`write_bff_env () {\n${getFunctionBody("write_bff_env")}`}\nwrite_bff_env f false ""`], {encoding: "utf8"});
		expect(bffEnv.status).toBe(1);
		expect(bffEnv.stdout).not.toContain("WROTE");
		expect(bffEnv.stderr).toContain("no recorded HUB_CAMPAIGN_RULES_POLICY_ENABLED decision for this BFF");
		expect(getFunctionBody("write_bff_env")).toContain(`"HUB_CAMPAIGN_RULES_POLICY_ENABLED=$rules_policy"`);

		const preflight = getFunctionBody("phase_preflight");
		expect(preflight).toContain(`DRILL_RULES_POLICY="$(rules_policy_for "$DRILL_SOURCE_SHA")"`);
		expect(preflight).toContain(`PRIOR_RULES_POLICY="$(rules_policy_for "$PRIOR_SHA")"`);
		expect(preflight).toContain(`save_var DRILL_RULES_POLICY "$DRILL_RULES_POLICY"; save_var PRIOR_RULES_POLICY "$PRIOR_RULES_POLICY"`);
		const validate = getFunctionBody("phase_validate");
		expect(validate).toContain(`write_bff_env "$DIR/bff.env" "$(prod_env HUB_INVITE_ACCOUNT_ADMISSION_ENABLED false)" "\${DRILL_RULES_POLICY:-}"`);
		expect(validate).toContain(`assert_rules_policy "exact $RELEASE_LABEL BFF" "$DRILL_RULES_POLICY"`);
		const rollback = getFunctionBody("phase_rollback");
		expect(rollback).toContain("mark rollback unknown-prior-rules-policy");
		expect(rollback).toContain(`write_bff_env "$DIR/bff-prior.env" false "$PRIOR_RULES_POLICY"`);
		expect(rollback).toContain(`assert_rules_policy "prior $PRIOR_LABEL BFF" "$PRIOR_RULES_POLICY"`);
		expect(rollback).toContain(`assert_rules_policy "exact $RELEASE_LABEL BFF (return)" "$DRILL_RULES_POLICY"`);
		expect(rollback.indexOf("mark rollback unknown-prior-rules-policy")).toBeLessThan(rollback.indexOf("docker rm -f"));
	});

	// ADR 0021: r16's compose.hub.yml is the first to pass HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED through, so
	// production r15.2 and r15 (and release.sh's rollback to them) run it off even though both BFFs read it. Each leg
	// follows its own Compose file, and /api/meta must advertise the capability only with both switches on.
	it("gives each BFF leg the party-stash self-service withdraw switch its own release's Compose file gives it in production", () => {
		const compose = fs.readFileSync(path.join(repoRoot, "compose.hub.yml"), "utf8");
		const passthrough = /^[ \t]+HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED: \$\{HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED:-false\}\n/m;
		expect(compose).toMatch(passthrough);
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-restore-drill-stash-withdraw-"));
		const git = (...args) => spawnSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@invalid", "-c", "commit.gpgsign=false", ...args], {encoding: "utf8", env: isolatedGitEnv()});
		const commit = body => {
			fs.writeFileSync(path.join(dir, "compose.hub.yml"), body);
			git("add", "compose.hub.yml");
			git("commit", "-q", "-m", "c");
			return git("rev-parse", "HEAD").stdout.trim();
		};
		const fn = name => `${name} () {\n${getFunctionBody(name)}`;
		try {
			git("init", "-q");
			const withSwitch = commit(compose);
			const withoutSwitch = commit(compose.replace(passthrough, ""));
			const prodEnv = /^prod_env \(\) \{.*\}$/m.exec(script)[0];
			const run = (sha, envBody) => {
				const envFile = path.join(dir, "env.hub");
				if (envBody == null) fs.rmSync(envFile, {force: true});
				else fs.writeFileSync(envFile, envBody, {mode: 0o600});
				return spawnSync("bash", ["-c", `set -euo pipefail\n${fn("env_get")}\n${prodEnv}\n${fn("stash_withdraw_for")}\nstash_withdraw_for "$1"`, "x", sha], {
					encoding: "utf8",
					env: {PATH: process.env.PATH, HUB_ROOT: dir, HUB_ENV_FILE: path.join(dir, "env.hub"), LANG: "C"},
				});
			};
			for (const [sha, envBody, expected] of [
				[withSwitch, "HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED=true\n", "true"],
				[withSwitch, "HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED=false\n", "false"],
				[withSwitch, "HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED=TRUE\n", "false"],
				[withSwitch, "HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED=1\n", "false"],
				[withSwitch, "HUB_CAMPAIGN_RULES_POLICY_ENABLED=true\n", "false"],
				[withSwitch, null, "false"],
				[withoutSwitch, "HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED=true\n", "false"],
			]) {
				const result = run(sha, envBody);
				expect({sha, envBody, status: result.status, stdout: result.stdout}).toEqual({sha, envBody, status: 0, stdout: expected});
			}
			const missing = run("f".repeat(40), "HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED=true\n");
			expect(missing.status).not.toBe(0);
			expect(missing.stdout).toBe("");

			// The capability is advertised only when the BFF runs with both the stash and the rules-policy switch on.
			const meta = path.join(dir, "meta-source.json");
			const assertMeta = (caps, wantStash, wantRules) => {
				fs.mkdirSync(path.join(dir, "tmp"), {recursive: true});
				fs.writeFileSync(meta, JSON.stringify({capabilities: caps}));
				return spawnSync("bash", ["-c", [
					`die () { printf 'STOP: %s\\n' "$*" >&2; exit 1; }`,
					`ok () { printf 'ok %s\\n' "$*"; }`,
					`edge_url () { printf '%s' "$1"; }`,
					`edge_curl () { local out; while [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift 2 ;; -w) shift 2 ;; *) shift ;; esac; done; cp "$META" "$out"; printf 200; }`,
					fn("assert_stash_withdraw"),
					`assert_stash_withdraw "leg" "$1" "$2"`,
				].join("\n"), "x", wantStash, wantRules], {encoding: "utf8", env: {PATH: process.env.PATH, DIR: dir, META: meta, LANG: "C"}});
			};
			const stashCap = "party_stash.self_service_withdraw.v1";
			const rulesCap = "campaign.rules_policy.v1";
			expect(assertMeta([rulesCap, stashCap], "true", "true").stdout)
				.toContain("ok leg /api/meta: party_stash.self_service_withdraw.v1 advertised (stash switch true, rules switch true, as in production)");
			expect(assertMeta([rulesCap], "false", "true").stdout)
				.toContain("ok leg /api/meta: party_stash.self_service_withdraw.v1 not advertised (stash switch false, rules switch true, as in production)");
			expect(assertMeta([], "true", "false").status).toBe(0);
			const leaked = assertMeta([rulesCap, stashCap], "false", "true");
			expect(leaked.status).toBe(1);
			expect(leaked.stderr).toContain("advertises party_stash.self_service_withdraw.v1=true, but production runs it with HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED=false");
			expect(assertMeta([rulesCap], "true", "true").status).toBe(1);
		} finally {
			fs.rmSync(dir, {recursive: true, force: true});
		}

		const bffEnv = spawnSync("bash", ["-c", `die () { printf 'STOP: %s\\n' "$*" >&2; exit 1; }\nwrite_env () { echo WROTE; }\n${fn("write_bff_env")}\nwrite_bff_env f false false ""`], {encoding: "utf8"});
		expect(bffEnv.status).toBe(1);
		expect(bffEnv.stdout).not.toContain("WROTE");
		expect(bffEnv.stderr).toContain("no recorded HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED decision for this BFF");
		expect(getFunctionBody("write_bff_env")).toContain(`"HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED=$stash_withdraw"`);

		const preflight = getFunctionBody("phase_preflight");
		expect(preflight).toContain("HUB_PARTY_STASH_SELF_SERVICE_WITHDRAW_ENABLED; do");
		expect(preflight).toContain(`DRILL_STASH_WITHDRAW="$(stash_withdraw_for "$DRILL_SOURCE_SHA")"`);
		expect(preflight).toContain(`PRIOR_STASH_WITHDRAW="$(stash_withdraw_for "$PRIOR_SHA")"`);
		expect(preflight).toContain(`save_var DRILL_STASH_WITHDRAW "$DRILL_STASH_WITHDRAW"; save_var PRIOR_STASH_WITHDRAW "$PRIOR_STASH_WITHDRAW"`);
		const validate = getFunctionBody("phase_validate");
		expect(validate).toContain(`"\${DRILL_STASH_WITHDRAW:-}"`);
		expect(validate).toContain(`assert_stash_withdraw "exact $RELEASE_LABEL BFF" "$DRILL_STASH_WITHDRAW" "$DRILL_RULES_POLICY"`);
		const rollback = getFunctionBody("phase_rollback");
		expect(rollback).toContain("mark rollback unknown-prior-stash-withdraw");
		expect(rollback).toContain(`write_bff_env "$DIR/bff-prior.env" false "$PRIOR_RULES_POLICY" "$PRIOR_STASH_WITHDRAW"`);
		expect(rollback).toContain(`assert_stash_withdraw "prior $PRIOR_LABEL BFF" "$PRIOR_STASH_WITHDRAW" "$PRIOR_RULES_POLICY"`);
		expect(rollback).toContain(`assert_stash_withdraw "exact $RELEASE_LABEL BFF (return)" "$DRILL_STASH_WITHDRAW" "$DRILL_RULES_POLICY"`);
		expect(rollback.indexOf("mark rollback unknown-prior-stash-withdraw")).toBeLessThan(rollback.indexOf("docker rm -f"));
	});

	// No reviewed rollback target since r9 enforces the legacy HUB_ALLOWED_OAUTH_SUBJECTS allowlist, which production
	// .env.hub still carries; passing it made every drill count accounts outside it as "blocked". The allowlist now
	// reaches the check only through the explicit, frozen ROLLBACK_AUTH_ALLOWED_SUBJECTS override for a pre-r9 target.
	describe("auth-provider rollback preflight allowlist", () => {
		const fn = name => `${name} () {\n${getFunctionBody(name)}`;
		const oneLiner = name => new RegExp(`^${name} \\(\\) \\{.*\\}$`, "m").exec(script)[0];
		const PROD_SUBJECTS = "github:prod-legacy-1,github:prod-legacy-2";
		const OVERRIDE_SUBJECTS = "github:override-subject-9";

		function runAuthCheck ({override = null, envOverride = null} = {}) {
			const validate = getFunctionBody("phase_validate");
			const start = validate.indexOf("\t# Auth-provider rollback preflight");
			const end = validate.indexOf("\t# Constraints and aggregate counts");
			expect(start).toBeGreaterThanOrEqual(0);
			expect(end).toBeGreaterThan(start);
			const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-restore-drill-auth-rollback-"));
			const binDir = path.join(dir, "bin");
			const drillDir = path.join(dir, "drill");
			fs.mkdirSync(binDir);
			fs.mkdirSync(path.join(drillDir, "logs"), {recursive: true});
			fs.writeFileSync(path.join(drillDir, "vars"), "");
			const envFile = path.join(dir, "env.hub");
			fs.writeFileSync(envFile, `HUB_AUTH_PROVIDERS=github,discord,google\nHUB_ALLOWED_OAUTH_SUBJECTS=${PROD_SUBJECTS}\n`, {mode: 0o600});
			if (override != null) fs.writeFileSync(path.join(drillDir, "rollback-auth.env"), `HUB_ALLOWED_OAUTH_SUBJECTS=${override}\n`, {mode: 0o600});
			const capture = path.join(dir, "captured.env");
			// Fixture: the restored database holds five accounts that sign in through Discord/Google and are not on
			// the legacy GitHub-subject allowlist, so only a non-empty allowlist blocks them.
			fs.writeFileSync(path.join(binDir, "docker"), `#!/bin/bash
prev=""
for arg in "$@"; do [ "$prev" = "--env-file" ] && cp "$arg" "${capture}"; prev="$arg"; done
if grep -q '^HUB_ALLOWED_OAUTH_SUBJECTS=.' "${capture}"; then echo '{"blockedAccounts":5}'; exit 2; fi
echo '{"blockedAccounts":0}'
`, {mode: 0o755});
			const body = [
				`die () { printf 'STOP: %s\\n' "$*" >&2; exit 1; }`,
				`ok () { printf '  ok   %s\\n' "$*"; }`,
				`warn () { printf '  WARN %s\\n' "$*" >&2; }`,
				fn("env_get"), oneLiner("prod_env"), /^json_get \(\) \{[\s\S]*?"\$2"; \}$/m.exec(script)[0],
				oneLiner("save_var"), oneLiner("write_env"), oneLiner("wipe"),
				`check () {\n\tlocal owner_url="postgresql://hub_owner:pw@db:5432/hub" jobenv="$DIR/job.env"\n${validate.slice(start, end)}}`,
				"check",
			].join("\n");
			try {
				const result = spawnSync("bash", ["-c", `set -euo pipefail\n${body}`], {
					encoding: "utf8",
					env: {
						PATH: `${binDir}:${process.env.PATH}`,
						LANG: "C",
						HUB_ENV_FILE: envFile,
						DIR: drillDir,
						LABEL: "thelemar.hub.drill=t",
						NET: "hub-restore-t",
						BFF_IMAGE: `sha256:${"b".repeat(64)}`,
						...(override != null ? {ROLLBACK_AUTH_ALLOWLIST_OVERRIDE: "true"} : {ROLLBACK_AUTH_ALLOWLIST_OVERRIDE: "false"}),
						...(envOverride != null ? {ROLLBACK_AUTH_ALLOWED_SUBJECTS: envOverride} : {}),
					},
				});
				return {
					...result,
					capturedEnv: fs.existsSync(capture) ? fs.readFileSync(capture, "utf8") : "",
					vars: fs.readFileSync(path.join(drillDir, "vars"), "utf8"),
					logs: fs.readdirSync(path.join(drillDir, "logs")).map(name => fs.readFileSync(path.join(drillDir, "logs", name), "utf8")).join("\n"),
					overrideFileLeft: fs.existsSync(path.join(drillDir, "rollback-auth.env")),
				};
			} finally {
				fs.rmSync(dir, {recursive: true, force: true});
			}
		}

		it("checks rollback auth without production's legacy allowlist by default: 0 blocked accounts", () => {
			const result = runAuthCheck({envOverride: OVERRIDE_SUBJECTS});
			expect(result.status).toBe(0);
			expect(result.capturedEnv).toContain("HUB_ROLLBACK_SUPPORTED_AUTH_PROVIDERS=github,discord,google\n");
			expect(result.capturedEnv).not.toMatch(/^HUB_ALLOWED_OAUTH_SUBJECTS=/m);
			expect(result.capturedEnv).not.toContain(PROD_SUBJECTS);
			// An unfrozen environment value is ignored: only the preflight-frozen override counts.
			expect(result.capturedEnv).not.toContain(OVERRIDE_SUBJECTS);
			expect(result.vars).toContain("AUTH_ROLLBACK_BLOCKED=0\n");
			expect(result.stdout).toContain("auth rollback preflight to providers [github,discord,google] with no OAuth subject allowlist: 0 blocked accounts");
			expect(result.stderr).not.toContain("would be blocked");
		});

		it("passes only the frozen ROLLBACK_AUTH_ALLOWED_SUBJECTS override, never echoes it, and wipes it after use", () => {
			const result = runAuthCheck({override: OVERRIDE_SUBJECTS, envOverride: "github:unfrozen-drift"});
			expect(result.status).toBe(0);
			expect(result.capturedEnv).toContain(`HUB_ALLOWED_OAUTH_SUBJECTS=${OVERRIDE_SUBJECTS}\n`);
			expect(result.capturedEnv).not.toContain(PROD_SUBJECTS);
			expect(result.capturedEnv).not.toContain("unfrozen-drift");
			expect(result.vars).toContain("AUTH_ROLLBACK_BLOCKED=5\n");
			expect(result.stderr).toContain("5 accounts would be blocked by a rollback to [github,discord,google] with the operator's ROLLBACK_AUTH_ALLOWED_SUBJECTS override (recorded)");
			for (const output of [result.stdout, result.stderr, result.vars, result.logs]) expect(output).not.toContain("override-subject-9");
			expect(result.overrideFileLeft).toBe(false);
		});

		it("freezes the override at preflight into a private env file and records only whether it was set", () => {
			const freeze = (value) => {
				const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-restore-drill-auth-freeze-"));
				try {
					fs.writeFileSync(path.join(dir, "vars"), "");
					const result = spawnSync("bash", ["-c", [
						"set -euo pipefail", "umask 077",
						`die () { printf 'STOP: %s\\n' "$*" >&2; exit 1; }`,
						`ok () { printf '  ok   %s\\n' "$*"; }`,
						oneLiner("save_var"), oneLiner("write_env"), fn("freeze_rollback_auth_override"),
						"freeze_rollback_auth_override",
					].join("\n")], {encoding: "utf8", env: {PATH: process.env.PATH, LANG: "C", DIR: dir, ...(value != null ? {ROLLBACK_AUTH_ALLOWED_SUBJECTS: value} : {})}});
					const file = path.join(dir, "rollback-auth.env");
					return {
						...result,
						vars: fs.readFileSync(path.join(dir, "vars"), "utf8"),
						file: fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null,
						mode: fs.existsSync(file) ? fs.statSync(file).mode & 0o777 : null,
					};
				} finally {
					fs.rmSync(dir, {recursive: true, force: true});
				}
			};
			const set = freeze(OVERRIDE_SUBJECTS);
			expect(set.status).toBe(0);
			expect(set.file).toBe(`HUB_ALLOWED_OAUTH_SUBJECTS=${OVERRIDE_SUBJECTS}\n`);
			expect(set.mode).toBe(0o600);
			expect(set.vars).toBe("ROLLBACK_AUTH_ALLOWLIST_OVERRIDE=true\n");
			expect(`${set.stdout}${set.stderr}`).not.toContain("override-subject-9");
			const unset = freeze(null);
			expect(unset.status).toBe(0);
			expect(unset.file).toBeNull();
			expect(unset.vars).toBe("ROLLBACK_AUTH_ALLOWLIST_OVERRIDE=false\n");
			const multiline = freeze("github:a\nHUB_TEST_AUTH_ENABLED=true");
			expect(multiline.status).toBe(1);
			expect(multiline.file).toBeNull();

			const preflight = getFunctionBody("phase_preflight");
			expect(preflight).toContain("\tfreeze_rollback_auth_override\n");
			expect(preflight.indexOf("freeze_rollback_auth_override")).toBeGreaterThan(preflight.indexOf(": >\"$DIR/vars\""));
			expect(/for k in HUB_ROOT [^;]*; do/.exec(preflight)[0]).not.toContain("ROLLBACK_AUTH_ALLOWED_SUBJECTS");
			expect(getFunctionBody("phase_cleanup")).toContain(`"authRollbackAllowlistOverride": v.get("ROLLBACK_AUTH_ALLOWLIST_OVERRIDE") == "true"`);
		});
	});
});

describe("Campaign Hub restore-drill baselines, safe failures and finalization", () => {
	it("enforces the baseline phase order before touching Docker", () => {
		const cases = [
			[["harness"], ["validate=ok"], "phase 'baseline-before' must be 'ok' first (currently 'not run')"],
			[["baseline-before"], [], "phase 'validate' must be 'ok' first (currently 'not run')"],
			[["baseline-before"], ["validate=ok", "baseline-before=ok", "harness=ok"], "baseline-before already ran"],
			[["baseline-before"], ["validate=ok", "harness=failed"], "the test harness already started"],
			[["baseline-after"], ["validate=ok", "baseline-before=ok", "harness=ok", "playwright=passed"], "phase 'rollback' must be 'ok' first (currently 'not run')"],
			[["baseline-after"], ["rollback=ok", "cleanup=ok"], "cleanup already ran"],
			[["finalize"], ["baseline-before=ok", "rollback=ok", "cleanup=ok"], "phase 'baseline-after' must be 'ok' first (currently 'not run')"],
			[["finalize"], ["baseline-before=ok", "baseline-after=ok"], "phase 'cleanup' must be 'ok' first (currently 'not run')"],
		];
		for (const [args, phases, message] of cases) {
			const result = runDrillPhase(args, {phases});
			expect({args, phases, stderr: result.stderr}).toEqual({args, phases, stderr: expect.stringContaining(message)});
			expect(result.status).toBe(1);
			expect(result.dockerCalls).toEqual([]);
		}
	});

	it("refuses to finalize outside the four-hour RTO window", () => {
		const result = runDrillPhase(["finalize"], {
			phases: ["baseline-before=ok", "baseline-after=ok", "cleanup=ok"],
			vars: {T0: Math.floor(Date.now() / 1000) - 14_401},
		});
		expect(result.status).toBe(1);
		expect(result.stderr).toContain("this drill cannot be credited");
		expect(result.dockerCalls).toEqual([]);
	});

	it("captures a baseline in the verified driver with a wiped DATABASE_URL-only env file and never prints it", () => {
		const result = runDrillPhase(["baseline-before"], {
			phases: ["validate=ok"],
			secrets: {BACKUP_PW},
			runStdout: getSnapshot("before"),
		});
		expect(result.stderr).toBe("");
		expect(result.status).toBe(0);
		const run = result.dockerCalls.find(call => call.startsWith("run "));
		expect(run).toContain(`--network hub-restore-${DRILL_ID} --read-only`);
		expect(run).toContain(`--env-file `);
		expect(run).toContain(`${DRIVER_IMAGE} node server/scripts/restore-drill-baseline.mjs before --target ${R15_2}`);
		expect(result.capturedEnv).toBe(`DATABASE_URL=postgresql://hub_backup:${BACKUP_PW}@hub-restore-db-${DRILL_ID}:5432/hub?sslmode=disable\n`);
		for (const output of [result.stdout, result.stderr, ...result.dockerCalls]) {
			expect(output).not.toContain(BACKUP_PW);
			expect(output).not.toContain("postgresql://");
		}
		expect(result.drillFiles).not.toContain("baseline.env");
		expect(result.modes["baseline-before.json"]).toBe(0o600);
		expect(result.phasesFile).toMatch(/^baseline-before=ok \d+$/m);
		expect(result.safeFailures).toBeNull();
	});

	it("stops on a fixture collision, records the safe failure and still wipes the env file", () => {
		const result = runDrillPhase(["baseline-before"], {
			phases: ["validate=ok"],
			secrets: {BACKUP_PW},
			runStdout: getSnapshot("before", {fixtureCollision: true}),
		});
		expect(result.status).toBe(1);
		expect(result.stderr).toContain("baseline-before is not ready (FIXTURE_COLLISION");
		expect(result.drillFiles).not.toContain("baseline.env");
		expect(result.phasesFile).toMatch(/^baseline-before=failed \d+$/m);
		expect(JSON.parse(result.safeFailures)).toMatchObject({phase: "baseline", code: "FIXTURE_COLLISION"});
		expect(`${result.stdout}${result.stderr}`).not.toContain(BACKUP_PW);
	});

	it("accepts the post-fixture snapshot, which sees the drill's own fixtures, and points at cleanup", () => {
		const result = runDrillPhase(["baseline-after"], {
			phases: ["rollback=ok"],
			secrets: {BACKUP_PW},
			runStdout: getSnapshot("after", {fixtureCollision: true}),
		});
		expect(result.stderr).toBe("");
		expect(result.status).toBe(0);
		expect(result.dockerCalls.find(call => call.startsWith("run "))).toContain(`restore-drill-baseline.mjs after --target ${R15_2}`);
		expect(result.phasesFile).toMatch(/^baseline-after=ok \d+$/m);
		expect(result.stdout).toContain("next: ");
		expect(result.stdout).toContain(" cleanup");
		expect(result.drillFiles).not.toContain("baseline.env");
		expect(result.safeFailures).toBeNull();
	});

	it("never runs a baseline with a recovery driver other than the one bound at preflight", () => {
		const result = runDrillPhase(["baseline-after"], {
			phases: ["rollback=ok"],
			secrets: {BACKUP_PW},
			driverBinding: `sha256:${"e".repeat(64)}\t${DRIVER_SHA}`,
			runStdout: getSnapshot("after"),
		});
		expect(result.status).toBe(1);
		expect(result.stderr).toContain("the verified recovery driver changed since preflight");
		expect(result.dockerCalls).toEqual([]);
		expect(result.drillFiles).not.toContain("baseline.env");
	});

	it("records only the recovery-evidence safe-failure vocabulary, append-only, until finalization", () => {
		const source = fs.readFileSync(path.join(repoRoot, "server/src/recovery-evidence.js"), "utf8");
		const getSet = name => [...new RegExp(`const ${name} = new Set\\(\\[([^\\]]*)\\]`).exec(source)[1].matchAll(/"([^"]+)"/g)].map(match => match[1]);
		const getList = name => new RegExp(`readonly ${name}="([^"]*)"`).exec(script)[1].split(" ");
		expect(getList("SAFE_FAILURE_PHASES")).toEqual(getSet("RESTORE_FAILURE_PHASES"));
		expect(getList("SAFE_FAILURE_CODES")).toEqual(getSet("SAFE_RESTORE_FAILURE_CODES"));

		for (const args of [["restore", "NOT_A_CODE"], ["nowhere", "RESTORE_FAILED"], ["restore"]]) {
			const rejected = runDrillPhase(["safe-failure", ...args]);
			expect(rejected.status).toBe(1);
			expect(rejected.safeFailures).toBeNull();
		}
		expect(runDrillPhase(["safe-failure", "restore", "NOT_A_CODE"]).stderr).toContain("unknown safe-failure code 'NOT_A_CODE'");

		const existing = `{"at":"2026-12-01T10:01:00.000Z","code":"RESTORE_FAILED","phase":"restore"}\n`;
		const accepted = runDrillPhase(["safe-failure", "test-harness", "TEST_HARNESS_START_FAILED"], {extraFiles: {"safe-failures": existing}});
		expect(accepted.status).toBe(0);
		const records = accepted.safeFailures.trim().split("\n").map(line => JSON.parse(line));
		expect(records[0]).toEqual(JSON.parse(existing));
		expect(Object.keys(records[1]).sort()).toEqual(["at", "code", "phase"]);
		expect(records[1]).toMatchObject({phase: "test-harness", code: "TEST_HARNESS_START_FAILED"});
		expect(records[1].at).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);

		const finalized = runDrillPhase(["safe-failure", "cleanup", "CLEANUP_FAILED"], {phases: ["finalize=ok"]});
		expect(finalized.status).toBe(1);
		expect(finalized.stderr).toContain("already finalized");
		expect(finalized.safeFailures).toBeNull();
	});

	it("records a workflow safe failure when Playwright fails", () => {
		const result = runDrillPhase(["playwright-failed"], {phases: ["harness=ok"]});
		expect(result.status).toBe(1);
		expect(JSON.parse(result.safeFailures)).toMatchObject({phase: "workflows", code: "WORKFLOW_FAILED"});
	});

	it("finalizes privately in the bound driver with no network and refuses to write the production row", () => {
		const finalize = getFunctionBody("phase_finalize");
		expect(finalize).toMatch(/require_phase baseline-before ok; require_phase baseline-after ok; require_phase cleanup ok/);
		expect(finalize).toContain(`--network none --read-only --pull never`);
		expect(finalize).toContain(`"$RECOVERY_DRIVER_IMAGE" \\\n\t\tnode server/scripts/finalize-restore-drill.mjs /evidence.json --private-only`);
		expect(finalize).not.toMatch(/--record-operational/);
		expect(getFunctionBody("phase_harness")).toMatch(/^\s*load_drill; require_phase validate ok; require_phase baseline-before ok\n/);
	});
});

describe("Campaign Hub restore-drill production record script", () => {
	function runRecord (args, {stdin = ""} = {}) {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-record-drill-"));
		const dockerLog = path.join(dir, "docker.log");
		fs.mkdirSync(path.join(dir, "bin"));
		fs.mkdirSync(path.join(dir, "home"));
		fs.writeFileSync(path.join(dir, "bin/docker"), `#!/bin/sh\necho "$@" >>"${dockerLog}"\nexit 1\n`, {mode: 0o755});
		try {
			const result = spawnSync("bash", [recordScriptPath, ...args], {
				encoding: "utf8",
				input: stdin,
				env: {PATH: `${path.join(dir, "bin")}:${process.env.PATH}`, HOME: path.join(dir, "home"), LANG: "C"},
			});
			return {...result, isDockerCalled: fs.existsSync(dockerLog), homeEntries: fs.readdirSync(path.join(dir, "home"))};
		} finally {
			fs.rmSync(dir, {recursive: true, force: true});
		}
	}

	it("has no non-interactive bypass and refuses without a terminal before touching Docker or state", () => {
		for (const flag of ["--yes", "-y", "--force"]) {
			const result = runRecord([flag]);
			expect(result.status).toBe(1);
			expect(result.stderr).toContain("no options are accepted (there is no --yes)");
			expect(result.isDockerCalled).toBe(false);
		}
		const piped = runRecord([DRILL_ID], {stdin: `RECORD ${DRILL_ID} ${"a".repeat(64)}\n`});
		expect(piped.status).toBe(1);
		expect(piped.stderr).toContain("requires the operator's typed confirmation on an interactive terminal");
		expect(piped.isDockerCalled).toBe(false);
		expect(piped.homeEntries).toEqual([]);
		expect(runRecord([]).status).toBe(2);
		expect(recordScript.match(/--yes/g)).toHaveLength(2);
		expect(recordScript.indexOf("[ -t 0 ] || die")).toBeLessThan(recordScript.indexOf("need docker"));
		expect(recordScript).toContain(`[ "$answer" = "RECORD $drill_id $evidence_sha" ] || die`);
	});

	it("writes the operations URL only into a trap-wiped private env file on the production private network", () => {
		const recordLines = recordScript.split("\n");
		const urlLines = recordLines.filter(line => /HUB_OPERATIONS_DATABASE_URL=|HUB_OPERATIONS_DB_PASSWORD\)/.test(line));
		expect(urlLines).toHaveLength(2);
		expect(recordScript).toMatch(/printf 'HUB_OPERATIONS_DATABASE_URL=postgresql:\/\/hub_operations:%s@db:5432\/hub\\n' \\\n\t\t"\$\(env_get "\$HUB_ENV_FILE" HUB_OPERATIONS_DB_PASSWORD\)" >"\$envf"\n/);
		expect(recordScript.indexOf(`trap 'wipe "$DIR/record.env"' EXIT`)).toBeLessThan(recordScript.indexOf("printf 'HUB_OPERATIONS_DATABASE_URL"));
		expect(recordScript).toContain(`wipe "$envf"; trap - EXIT`);
		expect(recordLines.filter(line => /^\s*(log|ok|die|echo|cat)\b/.test(line) && /HUB_OPERATIONS_DB_PASSWORD\)|postgresql:/.test(line))).toEqual([]);
		for (const line of recordLines.filter(line => /--network\b/.test(line))) expect(line).toMatch(/--network "\$prod_net" --read-only/);
		expect(recordScript).toContain(`"type=bind,src=$evidence,dst=/evidence.json,readonly"`);
		expect(recordScript).toContain(`"type=bind,src=$summary,dst=/private-summary.json,readonly"`);
		expect(recordScript).toContain("--record-operational COMPLETE /private-summary.json");
		// The same operations URL shape the Compose backup service uses for its own evidence rows.
		const compose = fs.readFileSync(path.join(repoRoot, "compose.hub.yml"), "utf8");
		// eslint-disable-next-line no-template-curly-in-string
		expect(compose).toContain("HUB_OPERATIONS_DATABASE_URL: postgresql://hub_operations:${HUB_OPERATIONS_DB_PASSWORD}@db:5432/hub\n");
	});
});
