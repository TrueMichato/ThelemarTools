import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";

// Opt-in: builds real images and runs disposable PostgreSQL 17 containers (several minutes per case).
const describeDocker = process.env.HUB_REHEARSAL_DOCKER === "1" ? describe : describe.skip;
const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const TIMEOUT_MS = 20 * 60 * 1_000;

function runRehearsal (breakMode) {
	const env = {...process.env, DRILL_OPERATOR: process.env.DRILL_OPERATOR || "rehearsal"};
	delete env.REHEARSAL_BREAK;
	if (breakMode) env.REHEARSAL_BREAK = breakMode;
	const result = spawnSync("deploy/hub/rehearse-restore-drill.sh", [], {cwd: repoRoot, env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024});
	return {status: result.status, output: `${result.stdout}${result.stderr}`};
}

describeDocker("restore-drill rehearsal against real Docker and PostgreSQL 17", () => {
	test("a full drill lands exactly one restore_drill credit that monitor-host.sh accepts", () => {
		const {status, output} = runRehearsal();
		expect(output).toMatch(/ok {3}before: hub_last_restore_drill_age_seconds=-1/);
		expect(output).toMatch(/expected STOP observed: monitor-host\.sh assertion before recording/);
		expect(output).toMatch(/restore_drill rows: succeeded x1/);
		expect(output).toMatch(/REHEARSAL PASSED: metric -1 -> \d+(\.\d+)?;/);
		expect(output).toMatch(/cleanup verified: no container/);
		expect(status).toBe(0);
	}, TIMEOUT_MS);

	test.each([
		["wrong-driver", /expected STOP observed: restore-drill\.sh preflight with a forged driver/],
		["skip-baseline-after", /expected STOP observed: restore-drill\.sh finalize without baseline-after/],
		["tamper-evidence", /expected STOP observed: record-restore-drill\.sh with tampered evidence/],
		["tamper-rebound", /the finalizer re-validated the evidence/],
	])("%s stops the tooling and records nothing", (breakMode, stop) => {
		const {status, output} = runRehearsal(breakMode);
		expect(output).toMatch(stop);
		expect(output).toMatch(/no credit landed: hub_last_restore_drill_age_seconds=-1/);
		expect(output).toMatch(new RegExp(`RED-FIRST PASS \\(${breakMode}\\)`));
		expect(output).toMatch(/cleanup verified: no container/);
		expect(status).toBe(0);
	}, TIMEOUT_MS);
});
