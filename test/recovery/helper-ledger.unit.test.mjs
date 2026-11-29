// SOURCE ONLY: new ledger regressions are UNRUN. No SQL, finalizer, Git, SDK or runtime is executed here.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import test from "node:test";
import {validateBaselineSnapshot} from "../../server/scripts/restore-drill-baseline.mjs";
import {
	R11F_MIGRATION_LEDGER_SHA256,
	validateCompletedRestoreDrill,
} from "../../server/src/recovery-evidence.js";

console.info("QUALIFICATION: source-byte/unit-only ledger regression; SQL files are read, never executed. Synthetic completion/tool identities are not admitted tools, images, restore evidence or independent provenance.");

const SOURCE_D_LEDGER = "6149200af5c833099bf21bf240630e3722404c8bf15c2d5ed42af1fc156bbab6";
const INHERITED_WRONG_LEDGER = "336970aa629b4dbbdfe5bc001068d05a5a2b6e6fea8d5ba78c54bba1d0e3a747";
const D_SOURCE = "4578c8671a7b05066fb9a19411cb8a31cdd753ef";
const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const migrationNames = [
	"0001_hub_core.sql",
	"0002_lifecycle_administration.sql",
	"0003_operational_runs.sql",
	"0004_character_projection_policy.sql",
	"0005_semantic_character_operations.sql",
	"0006_multi_provider_identity.sql",
	"0007_peer_source_costs.sql",
	"0008_invite_gated_first_access.sql",
	"0009_account_entitlements.sql",
];
const rawMigration = filename => fs.readFileSync(new URL(
	filename.startsWith("0009_") ? `./fixtures/${filename}` : `./fixtures/d-migrations/${filename}`,
	import.meta.url,
));
const sourceRows = () => migrationNames.map(filename => {
	const bytes = rawMigration(filename);
	const sql = bytes.toString("utf8");
	assert.ok(Buffer.from(sql, "utf8").equals(bytes), "Immutable D SQL must round-trip as raw UTF-8 without normalization.");
	return {version: filename.slice(0, 4), filename, checksum: sha256(sql)};
});
const ledger = JSON.parse(fs.readFileSync(new URL("./fixtures/d-ledger.json", import.meta.url), "utf8"));
const versions = migrationNames.map(filename => filename.slice(0, 4));
const structuralCounts = () => Object.fromEntries([
	"accounts", "campaigns", "memberships", "characters", "auditEntries",
	"domainEvents", "outboxEntries", "semanticOperations", "commandReceipts",
].map(key => [key, 1]));
const originalSnapshot = migrations => ({
	serverVersion: "17.6",
	serverVersionNum: "170006",
	migrations,
	migration0009AppliedAt: "2026-01-01T00:00:00.000000Z",
	fixtureCollision: false,
	constraints: {allValidated: true, unvalidatedCount: 0, requiredFound: 6, requiredValid: 6, activeGrantIndexValid: true},
	entitlements: {
		invalidCount: 0,
		activeCreateGrantCount: 0,
		activePlatformOperatorCount: 1,
		activeDuplicateCount: 0,
		backfillInvalidCount: 0,
		backfillRowCount: 0,
	},
	applicationSessionCount: 0,
	counts: structuralCounts(),
});

test("exact immutable D raw SQL derives the one strict shared expectation and unchanged fixture", () => {
	const rows = sourceRows();
	assert.deepEqual(rows.map(row => Object.keys(row)), rows.map(() => ["version", "filename", "checksum"]));
	assert.deepEqual(rows.map(row => row.version), versions);
	assert.deepEqual(rows, ledger);
	assert.equal(sha256(JSON.stringify(rows)), SOURCE_D_LEDGER);
	assert.equal(R11F_MIGRATION_LEDGER_SHA256, SOURCE_D_LEDGER);
	assert.notEqual(R11F_MIGRATION_LEDGER_SHA256, INHERITED_WRONG_LEDGER);
});

test("actual baseline validator accepts the independently source-derived exact ledger", () => {
	const result = validateBaselineSnapshot({snapshot: originalSnapshot(sourceRows()), phase: "original"});
	assert.equal(result.status, "ready");
	assert.equal(result.migrationLedgerSha256, SOURCE_D_LEDGER);
	assert.equal(result.entitlements.activePlatformOperatorCount, 1);
	assert.equal(result.entitlements.backfillRowCount, 0);
});

for (const [label, mutate, message] of [
	["different filename", rows => { rows[8].filename = "0009_other.sql"; }, /filenames\/checksums/],
	["different valid-looking checksum", rows => { rows[8].checksum = "0".repeat(64); }, /filenames\/checksums/],
	["missing row", rows => { rows.pop(); }, /0001-0009/],
	["duplicate version", rows => { rows[8].version = "0008"; }, /0001-0009/],
	["reversed row order", rows => { rows.reverse(); }, /0001-0009/],
	["raw SQL trailing-byte change", rows => {
		rows[0].checksum = sha256(Buffer.concat([rawMigration(migrationNames[0]), Buffer.from("\n")]));
	}, /filenames\/checksums/],
]) {
	test(`actual baseline rejects ${label} even with a producer's correct claimed digest`, () => {
		const rows = sourceRows();
		mutate(rows);
		const snapshot = {...originalSnapshot(rows), migrationLedgerSha256: SOURCE_D_LEDGER};
		assert.throws(() => validateBaselineSnapshot({snapshot, phase: "original"}), message);
	});
}

// Explicitly fake tool/image material only exercises the legacy validator's existing consistency contract.
const SYNTHETIC_TOOL_SOURCE = "1".repeat(40);
const SYNTHETIC_TOOL_IMAGE = `sha256:${"2".repeat(64)}`;
const now = Date.parse("2026-01-02T00:09:00.000Z");
const completionSnapshot = (phase, capturedAt) => ({
	phase,
	status: "ready",
	capturedAt,
	protocolVersion: 5,
	appliedMigrationVersions: [...versions],
	pendingMigrationVersions: [],
	migrationLedgerSha256: SOURCE_D_LEDGER,
	unvalidatedConstraintCount: 0,
	structuralCounts: structuralCounts(),
	fixtureCollisionChecked: phase === "before",
	fixtureCollision: false,
});
const completion = () => ({
	schemaVersion: 1,
	drillId: "unit-only-ledger-fixture",
	operator: "unit-only",
	startedAt: "2026-01-02T00:00:00.000Z",
	archiveCreatedAt: "2026-01-01T23:00:00.000Z",
	restoreCompletedAt: "2026-01-02T00:01:00.000Z",
	fixtureStartedAt: "2026-01-02T00:03:00.000Z",
	workflowsCompletedAt: "2026-01-02T00:04:00.000Z",
	testServicesStoppedAt: "2026-01-02T00:05:00.000Z",
	exactReleaseReturnedAt: "2026-01-02T00:06:00.000Z",
	cleanupCompletedAt: "2026-01-02T00:08:00.000Z",
	archiveFilename: "hub-unit-only.dump.enc",
	archiveSha256: "0".repeat(64),
	releaseSourceSha: D_SOURCE,
	testHarnessSourceSha: D_SOURCE,
	evidenceFinalizerSourceSha: SYNTHETIC_TOOL_SOURCE,
	recoveryOperationsSourceSha: SYNTHETIC_TOOL_SOURCE,
	evidenceFinalizerImageId: SYNTHETIC_TOOL_IMAGE,
	protocolVersion: 5,
	requiredMigrationVersion: "0009",
	appliedMigrationVersions: [...versions],
	pendingMigrationVersions: [],
	migrationLedgerSha256: SOURCE_D_LEDGER,
	safeFailures: [],
	images: {
		bff: "sha256:7dc84ccefba2d58f6f0dc8fc3a47551d0ba8bcd75f847b9742a90cb769aac231",
		static: "sha256:6318106691636a821735b0b025478846d4fdce1827e5078ea4566dee6fdc3254",
		testHarness: `sha256:${"3".repeat(64)}`,
		edge: `sha256:${"4".repeat(64)}`,
		recoveryOperations: SYNTHETIC_TOOL_IMAGE,
		bffSourceSha: D_SOURCE,
		testHarnessSourceSha: D_SOURCE,
		recoveryOperationsSourceSha: SYNTHETIC_TOOL_SOURCE,
	},
	fixtureMode: "new-synthetic",
	fixtureCollisionChecked: true,
	fixtureCollision: false,
	exactVersionImages: true,
	authHarnessUnmodified: true,
	restoredAccountContinuity: false,
	realProviderContinuity: false,
	preFixtureBaseline: completionSnapshot("before", "2026-01-02T00:02:00.000Z"),
	postFixtureSnapshot: completionSnapshot("after", "2026-01-02T00:07:00.000Z"),
	checks: Object.fromEntries([
		"structural", "readiness", "authenticatedSession", "campaignReadWrite",
		"characterReadWrite", "inventoryInteraction", "crossCharacterEffect", "authorizationDenial",
		"returnToExactRelease", "testServicesStopped", "cleanup", "temporaryCredentialsRemoved",
	].map(key => [key, true])),
});

test("same shared expectation reaches the full legacy completion validator, not a duplicate comparison", () => {
	const result = validateCompletedRestoreDrill({evidence: completion(), now});
	assert.equal(result.migrationLedgerSha256, SOURCE_D_LEDGER);
	assert.equal(result.releaseSourceSha, D_SOURCE);
	assert.equal(result.protocolVersion, 5);
	assert.equal(result.requiredMigrationVersion, "0009");
	assert.equal(result.rpoMilliseconds, 3600000);
	assert.equal(result.elapsedBeforeFinalizationMilliseconds, 540000);
});

for (const digest of [INHERITED_WRONG_LEDGER, "0".repeat(64), SOURCE_D_LEDGER.toUpperCase(), ""]) {
	test(`legacy completion strictly rejects unapproved ledger digest ${digest.slice(0, 8) || "empty"}`, () => {
		const evidence = completion();
		evidence.migrationLedgerSha256 = digest;
		evidence.preFixtureBaseline.migrationLedgerSha256 = digest;
		evidence.postFixtureSnapshot.migrationLedgerSha256 = digest;
		assert.throws(() => validateCompletedRestoreDrill({evidence, now}), /filenames\/checksums/);
	});
}

for (const [field, phase] of [["preFixtureBaseline", "before"], ["postFixtureSnapshot", "after"]]) {
	test(`legacy ${phase} snapshot cannot retain the inherited digest under a corrected top-level ledger`, () => {
		const evidence = completion();
		evidence[field].migrationLedgerSha256 = INHERITED_WRONG_LEDGER;
		assert.throws(() => validateCompletedRestoreDrill({evidence, now}), new RegExp(`${phase} migration ledger does not match`));
	});
}
