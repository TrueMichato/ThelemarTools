import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const scriptPath = path.join(repoRoot, "deploy/hub/restore-drill.sh");
const script = fs.readFileSync(scriptPath, "utf8");
const lines = script.split("\n");
const PHASES = ["preflight", "import", "validate", "harness", "playwright-passed", "rollback", "mw-expose", "mw-close", "cleanup", "monitor", "status"];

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
function runScript (args) {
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
			env: {PATH: `${binDir}:${process.env.PATH}`, HOME: homeDir, LANG: "C"},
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
});
