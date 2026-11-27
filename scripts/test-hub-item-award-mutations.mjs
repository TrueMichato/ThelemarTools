import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const ROOT = process.cwd();
const HAS_POSTGRES = !!process.env.HUB_TEST_POSTGRES_URL;
const IS_POSTGRES_REQUIRED = process.env.HUB_MUTATIONS_REQUIRE_POSTGRES === "1";

const MEMORY_AWARDS = "test/jest/hub/HubItemAwards.test.js";
const POSTGRES_INVENTORY = "test/jest/hub/HubInventoryPostgres.test.js";
const AWARD_SUBMISSION = "test/jest/hub/HubItemAwardSubmission.test.js";

const MUTATIONS = [
	{
		name: "projection-award-committed-visible-to-every-dm",
		file: "server/src/projections.js",
		from: "if (event.type === \"item.award_committed\") {",
		to: "if (false) {",
		test: MEMORY_AWARDS,
		pattern: "awards a catalog item atomically to the authoritative party stash",
	},
	{
		name: "postgres-history-omits-event-type",
		file: "server/src/postgres-hub-store.js",
		from: "event: {\n\t\t\t\t\ttype: row.event_type,\n\t\t\t\t\tvisibility: row.visibility,",
		to: "event: {\n\t\t\t\t\tvisibility: row.visibility,",
		test: POSTGRES_INVENTORY,
		pattern: "keeps award_committed actor-only for current DMs",
		isPostgres: true,
	},
	{
		name: "postgres-award-receipt-mismatch-before-authority",
		file: "server/src/postgres-hub-store.js",
		from: "const lockedPrior = await this._pLockCommandReceipt({client, accountId, idempotencyKey: commandIdempotencyKey});",
		to: "const lockedPrior = await this._pLockCommandReceipt({client, accountId, idempotencyKey: commandIdempotencyKey});\n\t\t\tawait this._pResolveLockedCommandReceipt({client, prior: lockedPrior});",
		test: POSTGRES_INVENTORY,
		pattern: "checks current authority before disclosing an exact or changed-body award retry",
		isPostgres: true,
	},
	{
		name: "postgres-award-retry-active-only",
		file: "server/src/postgres-hub-store.js",
		from: "isRequireActiveCampaign: !lockedPrior,",
		to: "isRequireActiveCampaign: true,",
		test: POSTGRES_INVENTORY,
		pattern: "replays an exact award retry after archive",
		isPostgres: true,
	},
	{
		name: "postgres-award-new-key-on-archived-campaign",
		file: "server/src/postgres-hub-store.js",
		from: "isRequireActiveCampaign: !lockedPrior,",
		to: "isRequireActiveCampaign: false,",
		test: POSTGRES_INVENTORY,
		pattern: "replays an exact award retry after archive",
		isPostgres: true,
	},
	{
		name: "memory-award-receipt-mismatch-before-authority",
		file: "server/src/memory-hub-store.js",
		from: "const getAuthorizedPrior = () => {\n\t\t\tthis._getMembership({",
		to: "const getAuthorizedPrior = () => {\n\t\t\tthis._getReceipt({accountId, idempotencyKey: commandIdempotencyKey});\n\t\t\tthis._getMembership({",
		test: MEMORY_AWARDS,
		pattern: "checks current authority before disclosing an exact or changed-body award retry",
	},
	{
		name: "memory-award-retry-active-only",
		file: "server/src/memory-hub-store.js",
		from: "isRequireActiveCampaign: !this._hasReceipt({accountId, idempotencyKey: commandIdempotencyKey}),",
		to: "isRequireActiveCampaign: true,",
		test: MEMORY_AWARDS,
		pattern: "after archive",
	},
	{
		name: "memory-award-new-key-on-archived-campaign",
		file: "server/src/memory-hub-store.js",
		from: "isRequireActiveCampaign: !this._hasReceipt({accountId, idempotencyKey: commandIdempotencyKey}),",
		to: "isRequireActiveCampaign: false,",
		test: MEMORY_AWARDS,
		pattern: "after archive",
	},
	{
		name: "browser-fenced-award-retains-draft",
		file: "js/hub/hub-page.js",
		from: "if (!result) return;\n\t\t\titemAward.setPending(true);\n\t\t\tclearAwardDraftState();",
		to: "if (!result) return;\n\t\t\titemAward.setPending(true);",
		test: AWARD_SUBMISSION,
		pattern: "settles a committed award whose reply lost the projection fence",
	},
	{
		name: "browser-fenced-award-unlocks-before-success-ui",
		file: "js/hub/hub-page.js",
		from: "if (isApplySuccessUi) isAwardCompletionDeferred = true;",
		to: "",
		test: AWARD_SUBMISSION,
		pattern: "settles a committed award whose reply lost the projection fence",
	},
	{
		name: "browser-fenced-award-drops-success-ui",
		file: "js/hub/hub-page.js",
		from: "deferAwardCompletionUi({isApplySuccessUi: true});",
		to: "deferAwardCompletionUi();",
		test: AWARD_SUBMISSION,
		pattern: "settles a committed award whose reply lost the projection fence",
	},
];

async function copyTree (root) {
	for (const entry of ["js", "server", "test/jest"]) {
		await fs.cp(path.join(ROOT, entry), path.join(root, entry), {recursive: true});
	}
	for (const file of ["package.json", "jest.config.json"]) {
		await fs.copyFile(path.join(ROOT, file), path.join(root, file));
	}
	for (const entry of ["node_modules", "data", "homebrew"]) {
		await fs.symlink(path.join(ROOT, entry), path.join(root, entry), "dir");
	}
}

function runProbe ({root, mutation}) {
	const result = spawnSync(process.execPath, [
		"--localstorage-file", "test/localstorage.tmp",
		"--experimental-vm-modules",
		"node_modules/jest/bin/jest.js",
		mutation.test,
		"--runInBand",
		"--no-coverage",
		"--forceExit",
		"--testNamePattern", mutation.pattern,
	], {
		cwd: root,
		encoding: "utf8",
		env: {...process.env, FORCE_COLOR: "0"},
	});
	const output = `${result.stdout}\n${result.stderr}`;
	// A probe whose targeted tests were skipped proves nothing; require at least one executed test.
	const summary = /^Tests:.*$/m.exec(output)?.[0] || "";
	const executed = Number(/(\d+) failed/.exec(summary)?.[1] || 0) + Number(/(\d+) passed/.exec(summary)?.[1] || 0);
	assert.ok(executed > 0, `${mutation.name} probe executed no tests:\n${output}`);
	return result.status === 0;
}

if (IS_POSTGRES_REQUIRED) assert.ok(HAS_POSTGRES, "HUB_MUTATIONS_REQUIRE_POSTGRES=1 requires HUB_TEST_POSTGRES_URL.");
const mutations = MUTATIONS.filter(mutation => HAS_POSTGRES || !mutation.isPostgres);
const skipped = MUTATIONS.filter(mutation => !mutations.includes(mutation));
for (const mutation of skipped) process.stdout.write(`SKIPPED ${mutation.name} (set HUB_TEST_POSTGRES_URL to run PostgreSQL mutants).\n`);

const root = await fs.mkdtemp(path.join(process.env.HUB_MUTATION_TMPDIR || os.tmpdir(), "hub-item-award-mutations-"));
try {
	await copyTree(root);
	const baseline = new Map();
	for (const mutation of mutations) {
		if (!baseline.has(mutation.file)) {
			baseline.set(mutation.file, await fs.readFile(path.join(root, mutation.file), "utf8"));
		}
		assert.equal(runProbe({root, mutation}), true, `Baseline probe failed: ${mutation.name}`);
	}

	const survivors = [];
	for (const mutation of mutations) {
		const source = baseline.get(mutation.file);
		const matches = source.split(mutation.from).length - 1;
		assert.equal(matches, 1, `${mutation.name} has stale or ambiguous reach in ${mutation.file}`);
		const changed = source.replace(mutation.from, mutation.to);
		assert.notEqual(changed, source, `${mutation.name} mutation did not match ${mutation.file}`);
		let survived;
		try {
			await fs.writeFile(path.join(root, mutation.file), changed);
			survived = runProbe({root, mutation});
		} finally {
			await fs.writeFile(path.join(root, mutation.file), source);
		}
		if (survived) {
			survivors.push(mutation.name);
			process.stderr.write(`SURVIVED ${mutation.name}\n`);
		} else {
			process.stdout.write(`KILLED ${mutation.name}\n`);
		}
	}

	assert.deepEqual(survivors, [], `Mutation survivors: ${survivors.join(", ")}`);
	process.stdout.write(`${mutations.length}/${mutations.length} item-award mutants killed${skipped.length ? ` (${skipped.length} PostgreSQL mutants skipped)` : ""}.\n`);
} finally {
	await fs.rm(root, {recursive: true, force: true});
}
