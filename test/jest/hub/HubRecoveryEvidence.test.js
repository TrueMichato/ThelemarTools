import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {pathToFileURL} from "node:url";
import {
	R11F_MIGRATION_LEDGER_SHA256,
	validateCompletedRestoreDrill,
	getRestoreDrillCompletionMetrics,
} from "../../../server/src/recovery-evidence.js";
import {
	DEFAULT_RESTORE_DRILL_TARGET,
	LEGACY_RESTORE_DRILL_TARGET,
	RESTORE_DRILL_TARGETS_URL,
	SOURCE_0016_MIGRATION_LEDGER_SHA256,
	getRestoreDrillTarget,
	getRestoreDrillTargetTags,
	parseRestoreDrillTargetRegistry,
	requireRestoreDrillTargetPins,
} from "../../../server/src/restore-drill-targets.js";
import {getMigrationFiles} from "../../../server/src/migration-runner.js";
import {
	SOURCE_0009_MIGRATION_LEDGER_SHA256,
	getMigrationLedgerSha256,
} from "../../../server/src/migration-window-measurement.js";

const repoRoot = path.resolve(new URL("../../..", import.meta.url).pathname);
const restoreBaseline = path.join(repoRoot, "server/scripts/restore-drill-baseline.mjs");
const R11F_TAG = "hub-staging-2026-10-12-r11f";
const R13_TAG = "hub-staging-2026-11-27-r13";
const R13_SOURCE_SHA = "f5ea711ab1a6645090e6bb431e785ce95d1475f5";
const R14B_TAG = "hub-staging-2026-11-28-r14b";
const R14B_SOURCE_SHA = "4883bde0a79fa3afa72a386f9df0136d87643923";
const R15_TAG = "hub-staging-2026-11-28-r15";
const R15_SOURCE_SHA = "0978db25405fc26512ec5b785cd6a5bd5e5a5e61";
const R15_2_TAG = "hub-staging-2026-11-29-r15.2";
const R15_2_SOURCE_SHA = "d60b1a9a03d71c47306c06934e8e9d501ea92006";
// The reviewed host-captured r15.2 images and the r15 images release.sh preserved for its rollback.
const R15_2_BFF_IMAGE_ID = "sha256:fcc6fd2461564bc2e7d2d755976425d1c621aedd61245707750787fa2e0430c7";
const R15_2_STATIC_IMAGE_ID = "sha256:cea3e19fd564d8505460202105802802e176f07c3bb2e043bba99085252569ad";
const R15_BFF_IMAGE_ID = "sha256:514dba581a3b248ddab07d34a4eaacc847b6909fccee0eed0a67316e1f0b4880";
const R15_STATIC_IMAGE_ID = "sha256:223bfc5d752517c74441fa94a8fc8d258871d4a0e753695500265793c06a11c2";
// The reviewed host-captured r14b images and the r13 images release.sh preserved for its rollback.
const R14B_BFF_IMAGE_ID = "sha256:f61c4fd190921d8710e5d15086c90e8b99455bb1e20b0940697025e5e9073940";
const R14B_STATIC_IMAGE_ID = "sha256:a831ef3d5355ef48d74cab3f372c01f3ea7ea08067451d5f0fe9ff8ae276f5d3";
const R13_BFF_IMAGE_ID = "sha256:8075a4811abb7fac8f239815205990cc93262c8f3823c6d0df1b5643cc790794";
const R13_STATIC_IMAGE_ID = "sha256:909ad7b472e8f25c3a63804b96178212175744319d497103869f3d6b9d8079ef";
// r14 was superseded by r14b before deployment (a HIGH CVE in its BFF image) and must never be a drill target.
const SUPERSEDED_R14_TAG = "hub-staging-2026-11-27-r14";
const SUPERSEDED_R14_SOURCE_SHA = "33059ad4bf031d910f9e758fc16f8f2e8a116bac";
// r15.1 was tagged but never deployed (r15.2 superseded it) and must never be a drill target either.
const UNDEPLOYED_R15_1_TAG = "hub-staging-2026-11-29-r15.1";
const UNDEPLOYED_R15_1_SOURCE_SHA = "c2911260e6c672a61dc4a6037037044b4258cf06";
// The deployed r18 (protocol 7, 0001-0016) as printed on the host by `restore-drill.sh print-target-entry`; its
// rollback leg is the protocol-7 qualified fallback C, never a protocol-6 previous release.
const R18_TAG = "hub-staging-2026-11-30-r18";
const R18_SOURCE_SHA = "eaa97da2a52a56b4a2fdc1272557780263220ee0";
const R18_BFF_IMAGE_ID = "sha256:3474715b6017abfd846f8ad875f68205dd013af373a56b71421ca8aa4844802c";
const R18_STATIC_IMAGE_ID = "sha256:5fdf16a9df33379a183affa2b5cf615a175c9d034aa943c567ae2464585bc652";
const FALLBACK_C_TAG = "hub-fallback-2026-11-30";
const FALLBACK_C_SOURCE_SHA = "7d690301b6ce66eada8c3930ed6cbc13dadadd69";
const FALLBACK_C_BFF_IMAGE_ID = "sha256:6cc9e87d80e1d4ff7e74c46428e667e3cd5dc4df992a350a78dca37468ac3c00";
const FALLBACK_C_STATIC_IMAGE_ID = "sha256:5288005fefc111d54efb8fc0ea798ec75023321463fd918e87905257e197ef23";
// r14 through r15.2 added no migrations: r13, r14b, r15 and r15.2 all apply exactly 0001-0014 with the same ledger.
const MIGRATION_VERSIONS_0014 = Array.from({length: 14}, (_, index) => String(index + 1).padStart(4, "0"));
const MIGRATION_VERSIONS_0016 = Array.from({length: 16}, (_, index) => String(index + 1).padStart(4, "0"));
const R11F_MIGRATIONS = [
	["0001", "0001_hub_core.sql", "52a76455ec4a6ecc9706a5c18f9b2ea53f8c3621f89ac0b7b95186e097c833f2"],
	["0002", "0002_lifecycle_administration.sql", "6e9c57cbe25767d0e1eee3f3e8844dd08f834fca642f4e6e21627aaec8435f47"],
	["0003", "0003_operational_runs.sql", "bd3bc4c1643f77f37955d71cb18217afcd67d54705c07c87d657fbd25a7f5e05"],
	["0004", "0004_character_projection_policy.sql", "fb9c15d74c25c32a9f581f746b2bd9f252a08b2b7fb6ecf42b35e7dcd7855b4d"],
	["0005", "0005_semantic_character_operations.sql", "6462fc7510a1a4b331fdbeaf9ce3b5ae050390e3b3b5e7cc62e1a141e65c18a4"],
	["0006", "0006_multi_provider_identity.sql", "7a5a5018280bb1c264423f13f2fcaeb2bcf6c514ae76be43a867644819fb0fb5"],
	["0007", "0007_peer_source_costs.sql", "d9136beb09bc774a6b9b0ce33edaedb130b0ea5d7101341cc9041f5382a1d266"],
	["0008", "0008_invite_gated_first_access.sql", "83eaab54c6f34c84ad4672681c1ac017ec0e0dfc3a9cae1bb5d59a3c45ee3771"],
	["0009", "0009_account_entitlements.sql", "789487751e44a73efcc84d32eb0df95013add0b593ab15756e5952caee8c5128"],
].map(([version, filename, checksum]) => ({version, filename, checksum}));

const FAKE_PSQL_DIAGNOSTIC_PREFIX = "HUB_TEST_FAKE_PSQL ";
const SAFE_PSQL_ERROR_CODES = [
	"EACCES", "EAGAIN", "EBADF", "EBUSY", "EEXIST", "EFAULT", "EINTR", "EINVAL",
	"EIO", "EISDIR", "EMFILE", "ENFILE", "ENOENT", "ENOMEM", "ENOTDIR",
	"ENOTEMPTY", "ENOSPC", "ENOSYS", "EPERM", "EPIPE", "EROFS", "ESPIPE",
	"ETIMEDOUT", "ETXTBSY", "E2BIG", "ENOEXEC",
];
const SAFE_PSQL_SIGNALS = [
	"SIGABRT", "SIGALRM", "SIGBUS", "SIGFPE", "SIGHUP", "SIGILL", "SIGINT",
	"SIGKILL", "SIGPIPE", "SIGQUIT", "SIGSEGV", "SIGTERM", "SIGTRAP",
];

// Like real psql, the fake reads the whole query from stdin before answering. A fake that exits without
// reading races spawnSync's stdin write into EPIPE on Linux, which the script correctly reports as a failure.
function writeFakePsql (binDir, snapshot) {
	const fakePsql = path.join(binDir, "psql");
	fs.writeFileSync(fakePsql, [
		"#!/bin/sh",
		`query="$(cat)"`,
		`case "$query" in *hub.schema_migrations*) ;; *) exit 64 ;; esac`,
		`printf '%s\\n' '${JSON.stringify(snapshot)}'`,
		"",
	].join("\n"));
	fs.chmodSync(fakePsql, 0o700);
	return fakePsql;
}

function getRestoreEvidence () {
	const migrationLedgerSha256 = R11F_MIGRATION_LEDGER_SHA256;
	const structuralCounts = {
		accounts: 2,
		campaigns: 1,
		memberships: 1,
		characters: 1,
		auditEntries: 2,
		domainEvents: 3,
		outboxEntries: 0,
		semanticOperations: 0,
		commandReceipts: 1,
	};
	const migrations = ["0001", "0002", "0003", "0004", "0005", "0006", "0007", "0008", "0009"];
	const snapshot = (phase, capturedAt, counts, fixtureCollisionChecked, fixtureCollision) => ({
		phase,
		status: "ready",
		capturedAt,
		protocolVersion: 5,
		appliedMigrationVersions: migrations,
		pendingMigrationVersions: [],
		migrationLedgerSha256,
		fixtureCollisionChecked,
		fixtureCollision,
		unvalidatedConstraintCount: 0,
		structuralCounts: counts,
	});
	return {
		schemaVersion: 1,
		drillId: "restore-r11f-20261015",
		operator: "operator",
		startedAt: "2026-10-15T10:00:00.000Z",
		archiveCreatedAt: "2026-10-15T09:00:00.000Z",
		restoreCompletedAt: "2026-10-15T10:03:00.000Z",
		fixtureStartedAt: "2026-10-15T10:06:00.000Z",
		workflowsCompletedAt: "2026-10-15T10:15:00.000Z",
		testServicesStoppedAt: "2026-10-15T10:16:00.000Z",
		exactReleaseReturnedAt: "2026-10-15T10:21:00.000Z",
		cleanupCompletedAt: "2026-10-15T10:25:00.000Z",
		safeFailures: [],
		archiveFilename: "hub-20261015T090000Z.dump.enc",
		archiveSha256: "a".repeat(64),
		releaseSourceSha: "4578c8671a7b05066fb9a19411cb8a31cdd753ef",
		testHarnessSourceSha: "4578c8671a7b05066fb9a19411cb8a31cdd753ef",
		evidenceFinalizerSourceSha: "9".repeat(40),
		evidenceFinalizerImageId: `sha256:${"8".repeat(64)}`,
		recoveryOperationsSourceSha: "9".repeat(40),
		protocolVersion: 5,
		requiredMigrationVersion: "0009",
		appliedMigrationVersions: migrations,
		pendingMigrationVersions: [],
		images: {
			bff: "sha256:7dc84ccefba2d58f6f0dc8fc3a47551d0ba8bcd75f847b9742a90cb769aac231",
			static: "sha256:6318106691636a821735b0b025478846d4fdce1827e5078ea4566dee6fdc3254",
			testHarness: `sha256:${"e".repeat(64)}`,
			edge: `sha256:${"7".repeat(64)}`,
			recoveryOperations: `sha256:${"8".repeat(64)}`,
			bffSourceSha: "4578c8671a7b05066fb9a19411cb8a31cdd753ef",
			testHarnessSourceSha: "4578c8671a7b05066fb9a19411cb8a31cdd753ef",
			recoveryOperationsSourceSha: "9".repeat(40),
		},
		fixtureMode: "new-synthetic",
		fixtureCollisionChecked: true,
		fixtureCollision: false,
		exactVersionImages: true,
		authHarnessUnmodified: true,
		restoredAccountContinuity: false,
		realProviderContinuity: false,
		migrationLedgerSha256,
		preFixtureBaseline: snapshot("before", "2026-10-15T10:05:00.000Z", structuralCounts, true, false),
		postFixtureSnapshot: snapshot("after", "2026-10-15T10:23:00.000Z", {
			...structuralCounts,
			accounts: 5,
			campaigns: 3,
			memberships: 4,
			characters: 3,
			auditEntries: 5,
			domainEvents: 8,
			outboxEntries: 0,
			semanticOperations: 1,
			commandReceipts: 4,
		}, false, true),
		checks: {
			structural: true,
			readiness: true,
			authenticatedSession: true,
			campaignReadWrite: true,
			characterReadWrite: true,
			inventoryInteraction: true,
			crossCharacterEffect: true,
			authorizationDenial: true,
			returnToExactRelease: true,
			testServicesStopped: true,
			cleanup: true,
			temporaryCredentialsRemoved: true,
		},
	};
}

// Synthetic evidence of a drill against a 0001-0014 registry target (the r15.2 default unless given).
function getDrillEvidence (tag = R15_2_TAG) {
	const evidence = getRestoreEvidence();
	const target = getRestoreDrillTarget(tag);
	const snapshot = baseline => ({
		...baseline,
		releaseTag: tag,
		protocolVersion: 6,
		appliedMigrationVersions: MIGRATION_VERSIONS_0014,
		migrationLedgerSha256: target.migrationLedgerSha256,
	});
	return {
		...evidence,
		releaseTag: tag,
		drillId: `restore-${target.label.replace(/\./g, "-")}-20261201`,
		releaseSourceSha: target.releaseSourceSha,
		testHarnessSourceSha: target.releaseSourceSha,
		protocolVersion: 6,
		requiredMigrationVersion: "0014",
		appliedMigrationVersions: MIGRATION_VERSIONS_0014,
		migrationLedgerSha256: target.migrationLedgerSha256,
		images: {
			...evidence.images,
			// Synthetic placeholders, distinct from any reviewed pin: tests pass a registry copy pinning these.
			bff: `sha256:${"1".repeat(64)}`,
			static: `sha256:${"2".repeat(64)}`,
			bffSourceSha: target.releaseSourceSha,
			testHarnessSourceSha: target.releaseSourceSha,
		},
		preFixtureBaseline: snapshot(evidence.preFixtureBaseline),
		postFixtureSnapshot: snapshot(evidence.postFixtureSnapshot),
	};
}

// A copy of the reviewed registry with the r15.2 image pins replaced: the synthetic placeholders above by
// default, or `null` to prove an unpinned target still fails closed.
function getDrillRegistryRaw ({bff = `sha256:${"1".repeat(64)}`, static: staticImage = `sha256:${"2".repeat(64)}`} = {}) {
	const raw = JSON.parse(fs.readFileSync(RESTORE_DRILL_TARGETS_URL, "utf8"));
	const target = raw.targets.find(entry => entry.releaseTag === R15_2_TAG);
	target.bffImageId = bff;
	target.staticImageId = staticImage;
	return raw;
}

function getPinnedDrillRegistry (pins) {
	return parseRestoreDrillTargetRegistry(getDrillRegistryRaw(pins));
}

function getFakePsqlDiagnostics (stderr) {
	if (typeof stderr !== "string") return [];
	return stderr.split("\n")
		.filter(line => line.startsWith(FAKE_PSQL_DIAGNOSTIC_PREFIX))
		.map(line => {
			try {
				const record = JSON.parse(line.slice(FAKE_PSQL_DIAGNOSTIC_PREFIX.length));
				if (!record || typeof record !== "object" || Array.isArray(record)) return {event: "parse-failure"};
				if (![
					"after",
					"before",
					"emission-failure",
					"threw",
				].includes(record.event)) return {event: "parse-failure"};
				if (record.event === "emission-failure") {
					const isSafeCode = code => code === null || code === "OTHER" || SAFE_PSQL_ERROR_CODES.includes(code);
					if (!isSafeCode(record.beforeErrorCode) || !isSafeCode(record.afterErrorCode)) return {event: "parse-failure"};
					const isSafeSignal = signal => signal === null || signal === "OTHER" || SAFE_PSQL_SIGNALS.includes(signal);
					if (!(record.status === null || Number.isInteger(record.status))) return {event: "parse-failure"};
					if (!isSafeSignal(record.signal) || !isSafeCode(record.errorCode)) return {event: "parse-failure"};
					return {
						event: "emission-failure",
						beforeErrorCode: record.beforeErrorCode,
						afterErrorCode: record.afterErrorCode,
						status: record.status,
						signal: record.signal,
						errorCode: record.errorCode,
					};
				}
				if (record.operation !== "restore-baseline-query") return {event: "parse-failure"};
				if (![
					"baseline-after",
					"baseline-before",
					"fixture-collision-check",
					"migration-version-check",
				].includes(record.stage)) return {event: "parse-failure"};
				if (record.preparedFixtureType !== "posix-shell-script") return {event: "parse-failure"};
				if (!Number.isInteger(record.preparedFixtureMode) || record.preparedFixtureMode < 0 || record.preparedFixtureMode > 0o777) {
					return {event: "parse-failure"};
				}
				if (record.event === "before") {
					return {
						event: record.event,
						operation: record.operation,
						stage: record.stage,
						preparedFixtureType: record.preparedFixtureType,
						preparedFixtureMode: record.preparedFixtureMode,
					};
				}
				const isSafeSignal = signal => signal === null || signal === "OTHER" || SAFE_PSQL_SIGNALS.includes(signal);
				const isSafeCode = code => code === null || code === "OTHER" || SAFE_PSQL_ERROR_CODES.includes(code);
				if (!(record.status === null || Number.isInteger(record.status))) return {event: "parse-failure"};
				if (!isSafeSignal(record.signal) || !isSafeCode(record.errorCode)) return {event: "parse-failure"};
				return {
					event: record.event,
					operation: record.operation,
					stage: record.stage,
					preparedFixtureType: record.preparedFixtureType,
					preparedFixtureMode: record.preparedFixtureMode,
					status: record.status,
					signal: record.signal,
					errorCode: record.errorCode,
				};
			} catch {
				return {event: "parse-failure"};
			}
		});
}

function expectFakePsqlDiagnostics (result, stage) {
	const diagnostics = result.fakePsqlDiagnostics;
	if (!Array.isArray(diagnostics)) {
		throw new Error("Fake psql diagnostic capture failed: no diagnostic records were captured.");
	}
	if (diagnostics.some(({event}) => event === "parse-failure")) {
		throw new Error("Fake psql diagnostic capture failed: malformed diagnostic record.");
	}
	const emissionFailure = diagnostics.find(({event}) => event === "emission-failure");
	if (emissionFailure) {
		throw new Error(
			`Fake psql diagnostic emission failed (before=${emissionFailure.beforeErrorCode ?? "none"}, after=${emissionFailure.afterErrorCode ?? "none"}, status=${emissionFailure.status ?? "null"}, signal=${emissionFailure.signal ?? "none"}, delegatedError=${emissionFailure.errorCode ?? "none"}).`,
		);
	}
	if (diagnostics.length !== 2) {
		throw new Error("Fake psql diagnostic capture failed: expected one before and one after record.");
	}
	expect(diagnostics[0]).toEqual({
		event: "before",
		operation: "restore-baseline-query",
		stage,
		preparedFixtureType: "posix-shell-script",
		preparedFixtureMode: 0o700,
	});
	expect(diagnostics[1]).toMatchObject({
		event: "after",
		operation: "restore-baseline-query",
		stage,
		preparedFixtureType: "posix-shell-script",
		preparedFixtureMode: 0o700,
	});
	const completion = diagnostics[1];
	expect(Object.hasOwn(completion, "status")).toBe(true);
	expect(completion.status === null || Number.isInteger(completion.status)).toBe(true);
	expect(completion.signal === null || completion.signal === "OTHER" || SAFE_PSQL_SIGNALS.includes(completion.signal)).toBe(true);
	expect(
		completion.errorCode === null
		|| completion.errorCode === "OTHER"
		|| SAFE_PSQL_ERROR_CODES.includes(completion.errorCode),
	).toBe(true);
}

function getBaselineEnv (env, target = R11F_TAG) {
	const baselineEnv = {...process.env, ...env};
	delete baselineEnv.RESTORE_DRILL_TARGET;
	// `null` leaves RESTORE_DRILL_TARGET unset so the script's default applies.
	if (target !== null) baselineEnv.RESTORE_DRILL_TARGET = target;
	return baselineEnv;
}

function getBaselineSnapshot ({migrations = R11F_MIGRATIONS, fixtureCollision = false, counts = {accounts: 2}} = {}) {
	return {
		serverVersion: "17.6",
		serverVersionNum: "170006",
		migrations,
		migration0009AppliedAt: "2026-01-01T00:00:00.000000Z",
		fixtureCollision,
		constraints: {
			allValidated: true,
			unvalidatedCount: 0,
			requiredFound: 6,
			requiredValid: 6,
			activeGrantIndexValid: true,
		},
		entitlements: {
			invalidCount: 0,
			activeCreateGrantCount: 0,
			activePlatformOperatorCount: 1,
			activeDuplicateCount: 0,
			backfillInvalidCount: 0,
			backfillRowCount: 0,
		},
		applicationSessionCount: 0,
		counts,
	};
}

function runBaseline ({phase = "before", collision = false, migrationVersions, counts = {accounts: 2}} = {}) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-restore-baseline-"));
	try {
		const binDir = path.join(dir, "bin");
		fs.mkdirSync(binDir);
		const migrations = migrationVersions
			? migrationVersions.map(version => ({version, filename: `${version}_migration.sql`, checksum: "a".repeat(64)}))
			: R11F_MIGRATIONS;
		const snapshot = getBaselineSnapshot({
			migrations,
			fixtureCollision: collision,
			counts,
		});
		const fakePsql = writeFakePsql(binDir, snapshot);
		const fixtureMode = fs.statSync(fakePsql).mode & 0o777;
		const stage = collision
			? "fixture-collision-check"
			: migrationVersions
				? "migration-version-check"
				: phase === "before" ? "baseline-before" : "baseline-after";
		const diagnosticPreload = path.join(binDir, "fake-psql-diagnostics.mjs");
		fs.writeFileSync(diagnosticPreload, `
import crypto from "node:crypto";
import fs from "node:fs";
import childProcess from "node:child_process";
import {syncBuiltinESMExports} from "node:module";

const originalSpawnSync = childProcess.spawnSync;
const safeErrorCodes = new Set(${JSON.stringify(SAFE_PSQL_ERROR_CODES)});
const safeSignals = new Set(${JSON.stringify(SAFE_PSQL_SIGNALS)});
const diagnostic = ${JSON.stringify({
		operation: "restore-baseline-query",
		stage,
		preparedFixtureType: "posix-shell-script",
		preparedFixtureMode: fixtureMode,
	})};

function writeDiagnostic (record) {
	try {
		const line = ${JSON.stringify(FAKE_PSQL_DIAGNOSTIC_PREFIX)} + JSON.stringify(record) + "\\n";
		if (fs.writeSync(2, line) !== Buffer.byteLength(line)) return "EIO";
		return null;
	} catch (error) {
		return safeErrorCodes.has(error?.code) ? error.code : "OTHER";
	}
}

function getResultMetadata (result) {
	return {
		status: Number.isInteger(result?.status) ? result.status : null,
		signal: safeSignals.has(result?.signal) ? result.signal : result?.signal ? "OTHER" : null,
		errorCode: safeErrorCodes.has(result?.error?.code)
			? result.error.code
			: result?.error ? "OTHER" : null,
	};
}

childProcess.spawnSync = function (...args) {
	if (args[0] !== "psql") return Reflect.apply(originalSpawnSync, this, args);
	const beforeErrorCode = writeDiagnostic({...diagnostic, event: "before"});
	let result;
	let delegatedError;
	try {
		result = Reflect.apply(originalSpawnSync, this, args);
	} catch (error) {
		delegatedError = error;
	}
	const resultMetadata = delegatedError
		? {status: null, signal: null, errorCode: safeErrorCodes.has(delegatedError?.code) ? delegatedError.code : "OTHER"}
		: getResultMetadata(result);
	const afterErrorCode = writeDiagnostic({
		...diagnostic,
		event: delegatedError ? "threw" : "after",
		...resultMetadata,
	});
	if (beforeErrorCode || afterErrorCode) {
		writeDiagnostic({
			...diagnostic,
			event: "emission-failure",
			beforeErrorCode,
			afterErrorCode,
			...resultMetadata,
		});
	}
	if (delegatedError) throw delegatedError;
	return result;
};
syncBuiltinESMExports();
`);
		const nodeOptions = [
			process.env.NODE_OPTIONS,
			`--import=${pathToFileURL(diagnosticPreload).href}`,
		].filter(Boolean).join(" ");
		const result = spawnSync("node", [restoreBaseline, phase], {
			encoding: "utf8",
			env: getBaselineEnv({
				DATABASE_URL: "postgresql://example.invalid/hub",
				PATH: `${binDir}:${process.env.PATH}`,
				NODE_OPTIONS: nodeOptions,
			}),
		});
		return {...result, fakePsqlDiagnostics: getFakePsqlDiagnostics(result.stderr)};
	} finally {
		fs.rmSync(dir, {recursive: true, force: true});
	}
}

describe("Campaign Hub recovery evidence", () => {
	it("pins the r11f ledger digest to the actual 0001-0009 migration files on disk", () => {
		const diskRows = getMigrationFiles({migrationsDir: path.join(repoRoot, "server/migrations")})
			.slice(0, 9)
			.map(({version, filename, checksum}) => ({version, filename, checksum}));
		expect(diskRows.map(row => row.version)).toEqual(Array.from({length: 9}, (_, index) => `000${index + 1}`));
		for (const row of R11F_MIGRATIONS) expect(row.checksum).toMatch(/^[0-9a-f]{64}$/);
		expect(R11F_MIGRATIONS).toEqual(diskRows);
		const diskLedgerSha256 = crypto.createHash("sha256").update(JSON.stringify(diskRows)).digest("hex");
		expect(R11F_MIGRATION_LEDGER_SHA256).toBe(diskLedgerSha256);
	});

	it("accepts only the narrow exact-r11f new-synthetic restore claim", () => {
		const evidence = getRestoreEvidence();
		const result = validateCompletedRestoreDrill({
			evidence,
			now: Date.parse("2026-10-15T10:30:00.000Z"),
		});
		expect(result).toMatchObject({
			protocolVersion: 5,
			requiredMigrationVersion: "0009",
			rpoSeconds: 3600,
			rpoMilliseconds: 3_600_000,
			elapsedBeforeFinalizationSeconds: 1800,
			fixtureMutationCounts: {
				accounts: 3,
				campaigns: 2,
				memberships: 3,
				characters: 2,
				auditEntries: 3,
				domainEvents: 5,
				outboxEntries: 0,
				semanticOperations: 1,
				commandReceipts: 3,
			},
		});
		expect(() => validateCompletedRestoreDrill({
			evidence: {...evidence, realProviderContinuity: true},
			now: Date.parse("2026-10-15T10:30:00.000Z"),
		})).toThrow(/continuity must remain explicitly unclaimed/i);
		expect(() => validateCompletedRestoreDrill({
			evidence: {...evidence, appliedMigrationVersions: ["0001", "0009"]},
			now: Date.parse("2026-10-15T10:30:00.000Z"),
		})).toThrow(/exactly r11f migrations 0001-0009/i);
		expect(() => validateCompletedRestoreDrill({
			evidence: {...evidence, images: {...evidence.images, recoveryOperationsSourceSha: evidence.releaseSourceSha}},
			now: Date.parse("2026-10-15T10:30:00.000Z"),
		})).toThrow(/does not match its pinned source/i);
		expect(() => validateCompletedRestoreDrill({
			evidence: {...evidence, releaseSourceSha: "a".repeat(40)},
			now: Date.parse("2026-10-15T10:30:00.000Z"),
		})).toThrow(/not pinned to exact r11f source/i);
		expect(() => validateCompletedRestoreDrill({
			evidence: {...evidence, images: {...evidence.images, bff: `sha256:${"c".repeat(64)}`}},
			now: Date.parse("2026-10-15T10:30:00.000Z"),
		})).toThrow(/exact r11f BFF image/i);
		expect(() => validateCompletedRestoreDrill({
			evidence: {...evidence, migrationLedgerSha256: "a".repeat(64)},
			now: Date.parse("2026-10-15T10:30:00.000Z"),
		})).toThrow(/filenames\/checksums do not match the exact r11f source/i);
		const substitutedMigrationLedgerSha256 = "a".repeat(64);
		expect(() => validateCompletedRestoreDrill({
			evidence: {
				...evidence,
				migrationLedgerSha256: substitutedMigrationLedgerSha256,
				preFixtureBaseline: {
					...evidence.preFixtureBaseline,
					migrationLedgerSha256: substitutedMigrationLedgerSha256,
				},
				postFixtureSnapshot: {
					...evidence.postFixtureSnapshot,
					migrationLedgerSha256: substitutedMigrationLedgerSha256,
				},
			},
			now: Date.parse("2026-10-15T10:30:00.000Z"),
		})).toThrow(/filenames\/checksums do not match the exact r11f source/i);
		expect(() => validateCompletedRestoreDrill({
			evidence: {
				...evidence,
				preFixtureBaseline: {
					...evidence.preFixtureBaseline,
					capturedAt: "2026-10-15T10:02:00.000Z",
				},
			},
			now: Date.parse("2026-10-15T10:30:00.000Z"),
		})).toThrow(/captured out of order/i);
		expect(() => validateCompletedRestoreDrill({
			evidence: {
				...evidence,
				postFixtureSnapshot: {
					...evidence.postFixtureSnapshot,
					capturedAt: "2026-10-15T10:31:00.000Z",
				},
			},
			now: Date.parse("2026-10-15T10:30:00.000Z"),
		})).toThrow(/captured after finalization/i);
		expect(() => validateCompletedRestoreDrill({
			evidence: {...evidence, archiveCreatedAt: "2026-10-14T09:59:59.999Z"},
			now: Date.parse("2026-10-15T10:30:00.000Z"),
		})).toThrow(/older than the 24-hour RPO/i);
		expect(() => getRestoreDrillCompletionMetrics({
			startedAt: evidence.startedAt,
			completedAt: "2026-10-15T14:00:00.001Z",
		})).toThrow(/RTO exceeded four hours/i);
		expect(getRestoreDrillCompletionMetrics({
			startedAt: evidence.startedAt,
			completedAt: "2026-10-15T14:00:00.000Z",
		})).toEqual({rtoSeconds: 14_400});
		expect(validateCompletedRestoreDrill({
			evidence,
			now: Date.parse("2026-10-15T13:59:59.999Z"),
		}).elapsedBeforeFinalizationSeconds).toBe(14_400);
		expect(() => validateCompletedRestoreDrill({
			evidence,
			now: Date.parse("2026-10-15T13:59:59.999Z"),
		})).not.toThrow();
		expect(() => validateCompletedRestoreDrill({
			evidence,
			now: Date.parse("2026-10-15T14:00:00.001Z"),
		})).toThrow(/continuous four-hour RTO budget/i);
		expect(validateCompletedRestoreDrill({
			evidence,
			now: Date.parse("2026-10-15T14:00:00.000Z"),
		}).elapsedBeforeFinalizationMilliseconds).toBe(14_400_000);
		expect(validateCompletedRestoreDrill({
			evidence: {
				...evidence,
				safeFailures: [
					{phase: "restore", code: "RESTORE_FAILED", at: "2026-10-15T10:02:00.000Z"},
				],
			},
			now: Date.parse("2026-10-15T10:30:00.000Z"),
		}).safeFailures).toEqual([
			{phase: "restore", code: "RESTORE_FAILED", at: "2026-10-15T10:02:00.000Z"},
		]);
		expect(() => validateCompletedRestoreDrill({
			evidence: {
				...evidence,
				safeFailures: [{phase: "restore", code: "private failure text", at: "2026-10-15T10:02:00.000Z"}],
			},
			now: Date.parse("2026-10-15T10:30:00.000Z"),
		})).toThrow(/failure code is invalid/i);
		expect(() => validateCompletedRestoreDrill({
			evidence: {
				...evidence,
				safeFailures: [{
					phase: "restore",
					code: "RESTORE_FAILED",
					at: "2026-10-15T10:02:00.000Z",
					message: "do not persist raw errors",
				}],
			},
			now: Date.parse("2026-10-15T10:30:00.000Z"),
		})).toThrow(/unsupported fields/i);
	});

	it("captures exact r11f structural counts and blocks fixed-fixture collisions before startup", () => {
		const ready = runBaseline({counts: {accounts: 2, campaigns: 1}});
		expect(ready.status).toBe(0);
		expect(JSON.parse(ready.stdout)).toMatchObject({
			phase: "before",
			status: "ready",
			protocolVersion: 5,
			appliedMigrationVersions: ["0001", "0002", "0003", "0004", "0005", "0006", "0007", "0008", "0009"],
			pendingMigrationVersions: [],
			migrationLedgerSha256: R11F_MIGRATION_LEDGER_SHA256,
			fixtureCollisionChecked: true,
			fixtureCollision: false,
			structuralCounts: {accounts: 2, campaigns: 1},
		});
		expectFakePsqlDiagnostics(ready, "baseline-before");

		const collision = runBaseline({collision: true});
		expect(collision.status).not.toBe(0);
		expect(collision.stderr).toMatch(/collides with fixed r11f test fixtures/i);
		expect(collision.stdout).toBe("");
		expectFakePsqlDiagnostics(collision, "fixture-collision-check");
	});

	it("rejects non-r11f schemas before reporting restore readiness", () => {
		const result = runBaseline({migrationVersions: ["0001", "0009"]});
		expect(result.status).not.toBe(0);
		expect(result.stderr).toMatch(/not exactly at r11f migrations 0001-0009/i);
		expect(result.stdout).toBe("");
		expectFakePsqlDiagnostics(result, "migration-version-check");
	});

	it("rejects altered r11f migration checksums before reporting restore readiness", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-restore-baseline-"));
		try {
			const binDir = path.join(dir, "bin");
			fs.mkdirSync(binDir);
			const altered = R11F_MIGRATIONS.map(row => ({...row}));
			altered[0].checksum = "a".repeat(64);
			writeFakePsql(binDir, getBaselineSnapshot({
				migrations: altered,
				counts: {accounts: 1},
			}));
			const result = spawnSync("node", [restoreBaseline, "before"], {
				encoding: "utf8",
				env: getBaselineEnv({
					DATABASE_URL: "postgresql://example.invalid/hub",
					PATH: `${binDir}:${process.env.PATH}`,
				}),
			});
			expect(result.status).not.toBe(0);
			expect(result.stderr).toMatch(/filenames\/checksums do not match the exact r11f source/i);
			expect(result.stdout).toBe("");
		} finally {
			fs.rmSync(dir, {recursive: true, force: true});
		}
	});

	it("reports only a redacted query failure cause", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-restore-baseline-"));
		try {
			const binDir = path.join(dir, "bin");
			fs.mkdirSync(binDir);
			const fakePsql = path.join(binDir, "psql");
			fs.writeFileSync(fakePsql, `#!/bin/sh\ncat >/dev/null\nprintf 'private-row\\n'\nprintf 'private-error\\n' >&2\nexit 3\n`);
			fs.chmodSync(fakePsql, 0o700);
			const result = spawnSync("node", [restoreBaseline, "before"], {
				encoding: "utf8",
				env: getBaselineEnv({
					DATABASE_URL: "postgresql://hub_restore:url-secret@example.invalid/hub",
					PATH: `${binDir}:${process.env.PATH}`,
				}),
			});
			expect(result.status).not.toBe(0);
			expect(result.stderr).toMatch(/Restore baseline query failed \(error=none, status=3, signal=none\)\./);
			expect(result.stderr).not.toMatch(/url-secret|private-row|private-error|example\.invalid/);
			expect(result.stdout).toBe("");
		} finally {
			fs.rmSync(dir, {recursive: true, force: true});
		}
	});

	it("selects the restore drill target explicitly and fails closed on unpinned or unknown targets", () => {
		const now = Date.parse("2026-10-15T10:30:00.000Z");
		const legacy = getRestoreEvidence();
		expect(validateCompletedRestoreDrill({evidence: legacy, now}).releaseTag).toBe(R11F_TAG);
		expect(validateCompletedRestoreDrill({evidence: {...legacy, releaseTag: R11F_TAG}, now}).releaseTag).toBe(R11F_TAG);
		expect(() => validateCompletedRestoreDrill({
			evidence: {...legacy, releaseTag: "hub-staging-2099-01-01-r99"},
			now,
		})).toThrow(/Unknown restore drill target "hub-staging-2099-01-01-r99"/);
		expect(() => validateCompletedRestoreDrill({evidence: {...legacy, releaseTag: null}, now}))
			.toThrow(/Unknown restore drill target null/);

		const drill = getDrillEvidence();
		// An unpinned target fails closed before any evidence field is compared.
		expect(() => validateCompletedRestoreDrill({evidence: drill, now, registry: getPinnedDrillRegistry({bff: null, static: null})})).toThrow(
			"Restore drill target hub-staging-2026-11-29-r15.2 has no reviewed BFF image ID pin; capture it read-only (see backup-restore.md) and land a reviewed commit.",
		);
		expect(() => validateCompletedRestoreDrill({
			evidence: drill,
			now,
			registry: getPinnedDrillRegistry({bff: drill.images.bff, static: null}),
		})).toThrow("Restore drill target hub-staging-2026-11-29-r15.2 has no reviewed static image ID pin");
		// The reviewed registry accepts only the exact host-captured r15.2 images.
		expect(() => validateCompletedRestoreDrill({evidence: drill, now})).toThrow(/exact r15\.2 BFF image/);
		expect(() => validateCompletedRestoreDrill({
			evidence: {...drill, images: {...drill.images, bff: R15_2_BFF_IMAGE_ID}},
			now,
		})).toThrow(/exact r15\.2 static image/);
		expect(validateCompletedRestoreDrill({
			evidence: {...drill, images: {...drill.images, bff: R15_2_BFF_IMAGE_ID, static: R15_2_STATIC_IMAGE_ID}},
			now,
		}).releaseTag).toBe(R15_2_TAG);
		// The reviewed registry accepts only the exact host-captured r14b images for an r14b drill.
		const r14b = getDrillEvidence(R14B_TAG);
		expect(() => validateCompletedRestoreDrill({evidence: r14b, now})).toThrow(/exact r14b BFF image/);
		expect(() => validateCompletedRestoreDrill({
			evidence: {...r14b, images: {...r14b.images, bff: R14B_BFF_IMAGE_ID}},
			now,
		})).toThrow(/exact r14b static image/);
		expect(validateCompletedRestoreDrill({
			evidence: {...r14b, images: {...r14b.images, bff: R14B_BFF_IMAGE_ID, static: R14B_STATIC_IMAGE_ID}},
			now,
		}).releaseTag).toBe(R14B_TAG);
		const registry = getPinnedDrillRegistry();
		expect(validateCompletedRestoreDrill({evidence: drill, now, registry})).toMatchObject({
			releaseTag: R15_2_TAG,
			protocolVersion: 6,
			requiredMigrationVersion: "0014",
			appliedMigrationVersions: MIGRATION_VERSIONS_0014,
		});
		// r11f or r14b evidence relabelled as r15.2 (and the reverse) never validates.
		expect(() => validateCompletedRestoreDrill({evidence: {...legacy, releaseTag: R15_2_TAG}, now, registry}))
			.toThrow(/not pinned to exact r15\.2 source/);
		expect(() => validateCompletedRestoreDrill({evidence: {...r14b, releaseTag: R15_2_TAG}, now, registry}))
			.toThrow(/not pinned to exact r15\.2 source/);
		expect(() => validateCompletedRestoreDrill({evidence: {...drill, releaseTag: R11F_TAG}, now}))
			.toThrow(/not pinned to exact r11f source/);
		expect(() => validateCompletedRestoreDrill({evidence: {...drill, protocolVersion: 5}, now, registry}))
			.toThrow(/exact r15\.2 protocol/);
		expect(() => validateCompletedRestoreDrill({
			evidence: {...drill, appliedMigrationVersions: MIGRATION_VERSIONS_0014.slice(0, 9)},
			now,
			registry,
		})).toThrow(/exactly r15\.2 migrations 0001-0014/);
		expect(() => validateCompletedRestoreDrill({
			evidence: {...drill, images: {...drill.images, static: `sha256:${"3".repeat(64)}`}},
			now,
			registry,
		})).toThrow(/exact r15\.2 static image/);
		expect(() => validateCompletedRestoreDrill({
			evidence: {...drill, preFixtureBaseline: {...drill.preFixtureBaseline, releaseTag: R11F_TAG}},
			now,
			registry,
		})).toThrow(/captured for a different restore drill target/);
		expect(() => validateCompletedRestoreDrill({
			evidence: {...drill, postFixtureSnapshot: {...drill.postFixtureSnapshot, protocolVersion: 5}},
			now,
			registry,
		})).toThrow(/after restore snapshot is not protocol 6/);
	});

	it("refuses to capture a baseline for an unpinned or unknown target before querying the database", () => {
		for (const [target, args, message] of [
			[R13_TAG, [], /hub-staging-2026-11-27-r13 has no reviewed BFF image ID pin/],
			[null, ["--target", R13_TAG], /hub-staging-2026-11-27-r13 has no reviewed BFF image ID pin/],
			[R15_2_TAG, ["--target", R13_TAG], /--target and RESTORE_DRILL_TARGET name different restore drill targets/],
			["hub-staging-2099-01-01-r99", [], /Unknown restore drill target "hub-staging-2099-01-01-r99"/],
			[SUPERSEDED_R14_TAG, [], /Unknown restore drill target "hub-staging-2026-11-27-r14"/],
			[UNDEPLOYED_R15_1_TAG, [], /Unknown restore drill target "hub-staging-2026-11-29-r15\.1"/],
			[null, ["--target", UNDEPLOYED_R15_1_TAG], /Unknown restore drill target "hub-staging-2026-11-29-r15\.1"/],
			[R11F_TAG, ["--target", R15_2_TAG], /--target and RESTORE_DRILL_TARGET name different restore drill targets/],
			[null, ["--target"], /Usage: node server\/scripts\/restore-drill-baseline\.mjs/],
		]) {
			const result = spawnSync("node", [restoreBaseline, "before", ...args], {
				encoding: "utf8",
				env: getBaselineEnv({
					DATABASE_URL: "postgresql://example.invalid/hub",
					// No psql on PATH: reaching the query would fail with a different, spawn-level error.
					PATH: path.dirname(process.execPath),
				}, target),
			});
			expect(result.status).not.toBe(0);
			expect(result.stderr).toMatch(message);
			expect(result.stderr).not.toMatch(/Restore baseline query failed/);
			expect(result.stdout).toBe("");
		}
	});

	it("resolves the pinned r18 default, r15.2 and r14b targets for a baseline and only then queries the database", () => {
		for (const [target, args] of [
			[null, []],
			[R18_TAG, []],
			[null, ["--target", R18_TAG]],
			[R15_2_TAG, []],
			[null, ["--target", R15_2_TAG]],
			[R14B_TAG, []],
			[null, ["--target", R14B_TAG]],
		]) {
			const result = spawnSync("node", [restoreBaseline, "before", ...args], {
				encoding: "utf8",
				env: getBaselineEnv({
					DATABASE_URL: "postgresql://example.invalid/hub",
					PATH: path.dirname(process.execPath),
				}, target),
			});
			expect(result.status).not.toBe(0);
			expect(result.stderr).toMatch(/Restore baseline query failed/);
			expect(result.stderr).not.toMatch(/no reviewed|Unknown restore drill target|example\.invalid/);
			expect(result.stdout).toBe("");
		}
	});
});

describe("Campaign Hub restore drill target registry", () => {
	it("defaults new drills to r18 (fallback C rollback leg), keeps r15.2, r14b and r13 selectable and legacy evidence pinned to r11f", () => {
		expect(DEFAULT_RESTORE_DRILL_TARGET).toBe(R18_TAG);
		expect(LEGACY_RESTORE_DRILL_TARGET).toBe(R11F_TAG);
		expect(getRestoreDrillTargetTags()).toEqual([R11F_TAG, R13_TAG, R14B_TAG, R15_2_TAG, R18_TAG]);
		expect(getRestoreDrillTarget(R11F_TAG).migrationLedgerSha256).toBe(R11F_MIGRATION_LEDGER_SHA256);
		// The host-printed r18 entry: exact deployed images, the 0001-0016 source ledger, and fallback C as its only
		// rollback leg (never the protocol-6 r15.2 it replaced).
		const r18 = requireRestoreDrillTargetPins(getRestoreDrillTarget(R18_TAG));
		expect(r18).toEqual({
			releaseTag: R18_TAG,
			label: "r18",
			releaseSourceSha: R18_SOURCE_SHA,
			protocolVersion: 7,
			requiredMigrationVersion: "0016",
			appliedMigrationVersions: MIGRATION_VERSIONS_0016,
			migrationLedgerSha256: SOURCE_0016_MIGRATION_LEDGER_SHA256,
			bffImageId: R18_BFF_IMAGE_ID,
			staticImageId: R18_STATIC_IMAGE_ID,
			rollbackFallback: {
				kind: "qualified-fallback",
				releaseTag: FALLBACK_C_TAG,
				label: "C",
				releaseSourceSha: FALLBACK_C_SOURCE_SHA,
				protocolVersion: 7,
				bffImageId: FALLBACK_C_BFF_IMAGE_ID,
				staticImageId: FALLBACK_C_STATIC_IMAGE_ID,
			},
		});
		expect(r18).not.toHaveProperty("previousRelease");
		expect(Object.isFrozen(r18.rollbackFallback)).toBe(true);
		// The previous default r15.2 stays selectable with its host-captured images and preserved r15 rollback images.
		expect(getRestoreDrillTarget(R15_2_TAG)).toMatchObject({
			label: "r15.2",
			releaseSourceSha: R15_2_SOURCE_SHA,
			protocolVersion: 6,
			requiredMigrationVersion: "0014",
			appliedMigrationVersions: MIGRATION_VERSIONS_0014,
			migrationLedgerSha256: getRestoreDrillTarget(R14B_TAG).migrationLedgerSha256,
			bffImageId: R15_2_BFF_IMAGE_ID,
			staticImageId: R15_2_STATIC_IMAGE_ID,
			previousRelease: {
				releaseTag: R15_TAG,
				label: "r15",
				releaseSourceSha: R15_SOURCE_SHA,
				bffImageId: R15_BFF_IMAGE_ID,
				staticImageId: R15_STATIC_IMAGE_ID,
			},
		});
		// The previous default r14b stays selectable with its reviewed pins.
		expect(getRestoreDrillTarget(R14B_TAG)).toMatchObject({
			label: "r14b",
			releaseSourceSha: R14B_SOURCE_SHA,
			protocolVersion: 6,
			requiredMigrationVersion: "0014",
			appliedMigrationVersions: MIGRATION_VERSIONS_0014,
			bffImageId: R14B_BFF_IMAGE_ID,
			staticImageId: R14B_STATIC_IMAGE_ID,
			previousRelease: {
				releaseTag: R13_TAG,
				label: "r13",
				releaseSourceSha: R13_SOURCE_SHA,
				bffImageId: R13_BFF_IMAGE_ID,
				staticImageId: R13_STATIC_IMAGE_ID,
			},
		});
		// The r13 target stays selectable (RESTORE_DRILL_TARGET); its own image pins stay unreviewed, so every
		// consumer fails closed on it.
		expect(getRestoreDrillTarget(R13_TAG)).toMatchObject({
			label: "r13",
			releaseSourceSha: R13_SOURCE_SHA,
			protocolVersion: 6,
			requiredMigrationVersion: "0014",
			appliedMigrationVersions: MIGRATION_VERSIONS_0014,
			migrationLedgerSha256: getRestoreDrillTarget(R14B_TAG).migrationLedgerSha256,
			bffImageId: null,
			staticImageId: null,
			previousRelease: {
				releaseTag: "hub-staging-2026-10-30-r12",
				releaseSourceSha: "3867e67049ca204898788a09c833bba96011ef2b",
				bffImageId: null,
				staticImageId: null,
			},
		});
		expect(Object.isFrozen(getRestoreDrillTarget(R15_2_TAG).appliedMigrationVersions)).toBe(true);
		expect(() => getRestoreDrillTarget("r14")).toThrow(/Unknown restore drill target "r14"/);
		expect(() => getRestoreDrillTarget("r15.2")).toThrow(/Unknown restore drill target "r15\.2"/);
	});

	it("never accepts the superseded r14 or the undeployed r15.1 tag or source as a restore drill target", () => {
		const now = Date.parse("2026-10-15T10:30:00.000Z");
		const registry = getPinnedDrillRegistry();
		const drill = getDrillEvidence();
		for (const [neverTag, neverSha] of [[SUPERSEDED_R14_TAG, SUPERSEDED_R14_SOURCE_SHA], [UNDEPLOYED_R15_1_TAG, UNDEPLOYED_R15_1_SOURCE_SHA]]) {
			expect(getRestoreDrillTargetTags()).not.toContain(neverTag);
			expect(() => getRestoreDrillTarget(neverTag)).toThrow(`Unknown restore drill target "${neverTag}"`);
			for (const tag of getRestoreDrillTargetTags()) {
				const target = getRestoreDrillTarget(tag);
				expect([tag, target.releaseSourceSha]).not.toEqual([tag, neverSha]);
				const rollbackLeg = target.previousRelease ?? target.rollbackFallback;
				expect([tag, rollbackLeg.releaseTag]).not.toEqual([tag, neverTag]);
				expect([tag, rollbackLeg.releaseSourceSha]).not.toEqual([tag, neverSha]);
			}
			expect(() => validateCompletedRestoreDrill({evidence: {...drill, releaseTag: neverTag}, now, registry}))
				.toThrow(`Unknown restore drill target "${neverTag}"`);
			expect(() => validateCompletedRestoreDrill({
				evidence: {
					...drill,
					releaseSourceSha: neverSha,
					testHarnessSourceSha: neverSha,
					images: {...drill.images, bffSourceSha: neverSha, testHarnessSourceSha: neverSha},
				},
				now,
				registry,
			})).toThrow(/not pinned to exact r15\.2 source/);
		}
	});

	it("pins the r15.2 (and r14b, r13) migration ledger to the checked-in 0001-0014 migration files", () => {
		const allMigrations = getMigrationFiles({migrationsDir: path.join(repoRoot, "server/migrations")});
		// Later, not-yet-deployed migrations (0015+) may follow on disk; the deployed pins cover only the 0001-0014 prefix.
		const migrations = allMigrations.slice(0, MIGRATION_VERSIONS_0014.length);
		expect(migrations.map(migration => migration.version)).toEqual(MIGRATION_VERSIONS_0014);
		expect(getMigrationLedgerSha256(allMigrations)).not.toBe(getRestoreDrillTarget(R15_2_TAG).migrationLedgerSha256);
		for (const tag of [R15_2_TAG, R14B_TAG, R13_TAG]) {
			expect([tag, getMigrationLedgerSha256(migrations)]).toEqual([tag, getRestoreDrillTarget(tag).migrationLedgerSha256]);
		}
		// The same derivation reproduces the source-derived 0001-0009 digest used by the migration window.
		expect(getMigrationLedgerSha256(migrations.slice(0, 9))).toBe(SOURCE_0009_MIGRATION_LEDGER_SHA256);
	});

	it("rejects malformed registry entries", () => {
		const load = mutate => {
			const raw = JSON.parse(fs.readFileSync(RESTORE_DRILL_TARGETS_URL, "utf8"));
			mutate(raw);
			return () => parseRestoreDrillTargetRegistry(raw);
		};
		expect(load(() => {})).not.toThrow();
		expect(load(raw => { raw.defaultTarget = "hub-staging-2099-01-01-r99"; })).toThrow(/defaultTarget/);
		expect(load(raw => { raw.targets[1].appliedMigrationVersions.pop(); })).toThrow(/appliedMigrationVersions/);
		expect(load(raw => { raw.targets[1].bffImageId = "latest"; })).toThrow(/bffImageId/);
		expect(load(raw => { raw.targets[1].extra = true; })).toThrow(/unexpected fields/);
		expect(load(raw => { raw.targets.push({...raw.targets[1]}); })).toThrow(/duplicate target/);
	});

	it("pins the r18 0001-0016 ledger constant to the checked-in migration files", () => {
		const migrations = getMigrationFiles({migrationsDir: path.join(repoRoot, "server/migrations")}).slice(0, 16);
		expect(migrations.map(migration => migration.version)).toEqual(Array.from({length: 16}, (_, index) => String(index + 1).padStart(4, "0")));
		expect(SOURCE_0016_MIGRATION_LEDGER_SHA256).toBe(getMigrationLedgerSha256(migrations));
		expect(getRestoreDrillTarget(R18_TAG).migrationLedgerSha256).toBe(SOURCE_0016_MIGRATION_LEDGER_SHA256);
	});

	it("requires a protocol-7 / 0015+ target to roll back to a pinned qualified fallback, never a previous release", () => {
		const fallback = {
			kind: "qualified-fallback",
			releaseTag: "hub-fallback-2099-01-01",
			label: "C",
			releaseSourceSha: "a".repeat(40),
			protocolVersion: 7,
			bffImageId: `sha256:${"b".repeat(64)}`,
			staticImageId: `sha256:${"c".repeat(64)}`,
		};
		const load = mutate => {
			const raw = JSON.parse(fs.readFileSync(RESTORE_DRILL_TARGETS_URL, "utf8"));
			const {previousRelease: _previous, ...base} = raw.targets.find(target => target.releaseTag === raw.defaultTarget);
			const r99 = {
				...base,
				releaseTag: "hub-staging-2099-01-02-r99",
				label: "r99",
				protocolVersion: 7,
				requiredMigrationVersion: "0016",
				appliedMigrationVersions: Array.from({length: 16}, (_, index) => String(index + 1).padStart(4, "0")),
				migrationLedgerSha256: SOURCE_0016_MIGRATION_LEDGER_SHA256,
				rollbackFallback: {...fallback},
			};
			raw.targets.push(r99);
			mutate(r99, raw);
			return () => parseRestoreDrillTargetRegistry(raw);
		};
		expect(load(() => {})).not.toThrow();
		const parsed = load(() => {})();
		const target = getRestoreDrillTarget("hub-staging-2099-01-02-r99", {registry: parsed});
		expect(target.rollbackFallback).toEqual(fallback);
		expect(Object.isFrozen(target.rollbackFallback)).toBe(true);
		expect(target).not.toHaveProperty("previousRelease");
		expect(() => requireRestoreDrillTargetPins(target)).not.toThrow();
		// Existing protocol-6 entries keep their previous-release leg and carry no fallback.
		expect(getRestoreDrillTarget(R15_2_TAG, {registry: parsed})).not.toHaveProperty("rollbackFallback");

		expect(load((r99, raw) => { r99.previousRelease = raw.targets[1].previousRelease; })).toThrow(/exactly one of previousRelease or rollbackFallback/);
		expect(load(r99 => { delete r99.rollbackFallback; })).toThrow(/exactly one of previousRelease or rollbackFallback/);
		expect(load((r99, raw) => { delete r99.rollbackFallback; r99.previousRelease = raw.targets[1].previousRelease; })).toThrow(/must roll back to a qualified fallback/);
		expect(load(r99 => { r99.protocolVersion = 6; })).not.toThrow();
		expect(load(r99 => { r99.requiredMigrationVersion = "0014"; r99.appliedMigrationVersions = r99.appliedMigrationVersions.slice(0, 14); r99.protocolVersion = 6; })).toThrow(/must roll back to its previous release/);
		expect(load(r99 => { r99.rollbackFallback.kind = "previous-release"; })).toThrow(/rollbackFallback kind/);
		expect(load(r99 => { r99.rollbackFallback.protocolVersion = 6; })).toThrow(/rollbackFallback protocolVersion/);
		expect(load(r99 => { r99.rollbackFallback.extra = true; })).toThrow(/rollbackFallback has unexpected fields/);
		expect(load(r99 => { r99.rollbackFallback.bffImageId = "latest"; })).toThrow(/rollbackFallback bffImageId/);
		expect(load(r99 => { r99.rollbackFallback.releaseSourceSha = "abc"; })).toThrow(/rollbackFallback releaseSourceSha/);
		expect(load(r99 => { r99.rollbackFallback.releaseTag = "v7"; })).toThrow(/rollbackFallback releaseTag/);

		for (const key of ["bffImageId", "staticImageId"]) {
			const unpinned = load(r99 => { r99.rollbackFallback[key] = null; })();
			expect(() => requireRestoreDrillTargetPins(getRestoreDrillTarget("hub-staging-2099-01-02-r99", {registry: unpinned})))
				.toThrow(key === "bffImageId" ? /no reviewed fallback BFF image ID pin/ : /no reviewed fallback static image ID pin/);
		}
	});
});

// deploy/hub/assemble-restore-drill-evidence.py turns the drill's recorded state into the finalizer input. These
// tests feed it the recorded form of the synthetic r15.2 evidence above and require the exact same object back.
describe("Campaign Hub restore-drill finalizer-input assembler", () => {
	const assembler = path.join(repoRoot, "deploy/hub/assemble-restore-drill-evidence.py");
	const NOW = Date.parse("2026-10-15T10:30:00.000Z");
	const TIMESTAMP_VARS = {
		STARTED_AT: "startedAt",
		ARCHIVE_CREATED_AT: "archiveCreatedAt",
		RESTORE_COMPLETED_AT: "restoreCompletedAt",
		FIXTURE_STARTED_AT: "fixtureStartedAt",
		WORKFLOWS_COMPLETED_AT: "workflowsCompletedAt",
		TEST_SERVICES_STOPPED_AT: "testServicesStoppedAt",
		EXACT_RELEASE_RETURNED_AT: "exactReleaseReturnedAt",
		CLEANUP_COMPLETED_AT: "cleanupCompletedAt",
	};
	const PASSED_PHASES = ["validate=ok", "baseline-before=ok", "harness=ok", "playwright=passed", "rollback=ok", "baseline-after=ok", "cleanup=ok"];

	function getPinnedRegistryText (pins) {
		return `${JSON.stringify(getDrillRegistryRaw(pins), null, "\t")}\n`;
	}

	function getDrillState (evidence = getDrillEvidence()) {
		const registryText = getPinnedRegistryText();
		return {
			registryText,
			vars: {
				DRILL_ID: evidence.drillId,
				DRILL_OPERATOR: evidence.operator,
				RESTORE_DRILL_TARGET: evidence.releaseTag,
				...Object.fromEntries(Object.entries(TIMESTAMP_VARS).map(([key, field]) => [key, evidence[field]])),
				ARCHIVE_NAME: evidence.archiveFilename,
				ARCHIVE_SHA: evidence.archiveSha256,
				DRILL_SOURCE_SHA: evidence.releaseSourceSha,
				PROTOCOL_VERSION: evidence.protocolVersion,
				EXPECTED_MIGRATION: evidence.requiredMigrationVersion,
				EXPECTED_LEDGER_SHA256: evidence.migrationLedgerSha256,
				BFF_IMAGE: evidence.images.bff,
				STATIC_IMAGE: evidence.images.static,
				TEST_IMAGE_ID: evidence.images.testHarness,
				TEST_IMAGE_SOURCE_SHA: evidence.images.testHarnessSourceSha,
				EDGE_IMAGE_ID: evidence.images.edge,
				RECOVERY_DRIVER_IMAGE: evidence.images.recoveryOperations,
				RECOVERY_DRIVER_SHA: evidence.recoveryOperationsSourceSha,
				TARGET_REGISTRY_SHA256: crypto.createHash("sha256").update(registryText).digest("hex"),
				TEST_SERVICES_STOPPED: "true",
				PROD_UNCHANGED: "true",
				CREDENTIALS_REMOVED: "true",
			},
			phases: [...PASSED_PHASES],
			binding: {source_sha: evidence.recoveryOperationsSourceSha, image_id: evidence.images.recoveryOperations},
			before: evidence.preFixtureBaseline,
			after: evidence.postFixtureSnapshot,
			safeFailures: [],
		};
	}

	function runAssembler (state) {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-restore-assemble-"));
		const drillDir = path.join(dir, "drill");
		fs.mkdirSync(drillDir);
		const write = (file, body) => fs.writeFileSync(file, body, {mode: 0o600});
		write(path.join(drillDir, "vars"), Object.entries(state.vars).map(([key, value]) => `${key}=${value}\n`).join(""));
		write(path.join(drillDir, "phases"), state.phases.map(phase => `${phase} 1792058400\n`).join(""));
		if (state.before) write(path.join(drillDir, "baseline-before.json"), `${JSON.stringify(state.before)}\n`);
		if (state.after) write(path.join(drillDir, "baseline-after.json"), `${JSON.stringify(state.after)}\n`);
		if (state.safeFailures.length) write(path.join(drillDir, "safe-failures"), state.safeFailures.map(record => `${JSON.stringify(record)}\n`).join(""));
		write(path.join(dir, "registry.json"), state.registryText);
		write(path.join(dir, "binding.tsv"), Object.entries(state.binding).map(([key, value]) => `${key}\t${value}\n`).join(""));
		const output = path.join(dir, "evidence.json");
		try {
			const result = spawnSync("python3", [assembler, "--drill-dir", drillDir, "--registry", path.join(dir, "registry.json"),
				"--binding", path.join(dir, "binding.tsv"), "--output", output], {encoding: "utf8"});
			const bytes = fs.existsSync(output) ? fs.readFileSync(output) : null;
			return {
				...result,
				bytes,
				evidence: bytes ? JSON.parse(bytes) : null,
				mode: bytes ? fs.statSync(output).mode & 0o777 : null,
			};
		} finally {
			fs.rmSync(dir, {recursive: true, force: true});
		}
	}

	const validate = evidence => validateCompletedRestoreDrill({evidence, now: NOW, registry: getPinnedDrillRegistry()});

	it("assembles exactly the validator's r15.2 evidence from the recorded drill state, privately", () => {
		const result = runAssembler(getDrillState());
		expect(result.stderr).toBe("");
		expect(result.status).toBe(0);
		expect(result.mode).toBe(0o600);
		expect(result.evidence).toEqual(getDrillEvidence());
		expect(validate(result.evidence)).toMatchObject({drillId: "restore-r15-2-20261201", releaseTag: R15_2_TAG});
		expect(JSON.parse(result.stdout)).toEqual({
			evidenceSha256: crypto.createHash("sha256").update(result.bytes).digest("hex"),
			checksNotPassed: [],
			safeFailures: 0,
		});
	});

	it("carries recorded safe failures and names the finalizer as the recovery driver", () => {
		const state = getDrillState();
		state.safeFailures = [{at: "2026-10-15T10:10:00.000Z", code: "WORKFLOW_FAILED", phase: "workflows"}];
		const {evidence} = runAssembler(state);
		expect(evidence.safeFailures).toEqual(state.safeFailures);
		expect(evidence.evidenceFinalizerImageId).toBe(state.binding.image_id);
		expect(evidence.images.recoveryOperations).toBe(state.binding.image_id);
		expect(validate(evidence).safeFailures).toEqual(state.safeFailures);
	});

	it("marks a check false, and the validator refuses it, when its proving phase was not recorded as passing", () => {
		const cases = [
			["playwright=passed", "playwright=failed", ["authenticatedSession", "authorizationDenial", "campaignReadWrite", "characterReadWrite", "crossCharacterEffect", "inventoryInteraction"]],
			["rollback=ok", "rollback=failed", ["authenticatedSession", "authorizationDenial", "campaignReadWrite", "characterReadWrite", "inventoryInteraction", "returnToExactRelease"]],
			["validate=ok", "validate=failed", ["readiness", "structural"]],
			["cleanup=ok", "cleanup=failed", ["cleanup", "testServicesStopped"]],
		];
		for (const [from, to, expected] of cases) {
			const state = getDrillState();
			state.phases = state.phases.map(phase => (phase === from ? to : phase));
			const result = runAssembler(state);
			expect(result.status).toBe(0);
			expect({to, unmet: JSON.parse(result.stdout).checksNotPassed}).toEqual({to, unmet: expected});
			expect(() => validate(result.evidence)).toThrow(/Required restore check did not pass|Restore validation did not use the exact release images/);
		}
		for (const flag of ["TEST_SERVICES_STOPPED", "PROD_UNCHANGED", "CREDENTIALS_REMOVED"]) {
			const state = getDrillState();
			state.vars[flag] = "false";
			const result = runAssembler(state);
			expect(JSON.parse(result.stdout).checksNotPassed).toHaveLength(1);
			expect(() => validate(result.evidence)).toThrow(/Required restore check did not pass/);
		}
		const state = getDrillState();
		state.vars.TEST_IMAGE_SOURCE_SHA = "b".repeat(40);
		const harness = runAssembler(state);
		expect(harness.evidence.authHarnessUnmodified).toBe(false);
		expect(() => validate(harness.evidence)).toThrow(/Test harness does not match the released source/);
	});

	it("produces evidence the validator refuses when recorded timestamps or baselines are out of order", () => {
		const reorder = getDrillState();
		reorder.vars.TEST_SERVICES_STOPPED_AT = "2026-10-15T10:14:00.000Z";
		expect(() => validate(runAssembler(reorder).evidence)).toThrow("Restore drill phase timestamps are not in order.");

		const lateBaseline = getDrillState();
		lateBaseline.before = {...lateBaseline.before, capturedAt: "2026-10-15T10:07:00.000Z"};
		expect(() => validate(runAssembler(lateBaseline).evidence)).toThrow(/before restore snapshot was captured after finalization|Pre-fixture baseline was captured after test fixtures started/);

		const earlyAfter = getDrillState();
		earlyAfter.after = {...earlyAfter.after, capturedAt: "2026-10-15T10:20:00.000Z"};
		expect(() => validate(runAssembler(earlyAfter).evidence)).toThrow("after restore snapshot was captured out of order.");
	});

	it("stops without writing on identity drift between the drill, registry, baselines and driver", () => {
		const cases = [
			[state => { state.binding.image_id = `sha256:${"f".repeat(64)}`; }, "the recovery-driver binding is not the driver this drill used"],
			[state => { state.vars.RECOVERY_DRIVER_SHA = "f".repeat(40); }, "the recovery-driver binding is not the driver this drill used"],
			[state => { state.registryText += " "; }, "the target registry differs from the one this drill's preflight resolved"],
			[state => { state.vars.BFF_IMAGE = `sha256:${"3".repeat(64)}`; }, "drill BFF/static images are not the target's reviewed pins"],
			[state => { state.before = {...state.before, migrationLedgerSha256: "0".repeat(64)}; }, "baseline-before does not match the target's protocol/migrations/ledger"],
			[state => { state.after = {...state.after, appliedMigrationVersions: MIGRATION_VERSIONS_0014.slice(0, 13)}; }, "baseline-after does not match the target's protocol/migrations/ledger"],
			[state => { state.after = undefined; }, "baseline-after.json is missing (run baseline-after)"],
			[state => { state.before = {...state.before, extra: true}; }, "baseline-before.json is not a restore-drill-baseline.mjs snapshot"],
			[state => { state.vars.DRILL_SOURCE_SHA = "b".repeat(40); }, "drill source SHA is not the target's release source"],
			[state => { delete state.vars.DRILL_OPERATOR; }, "drill state has no DRILL_OPERATOR"],
			[state => { state.safeFailures = [{phase: "workflows", code: "WORKFLOW_FAILED"}]; }, "safe-failures contains a malformed record"],
			[state => {
				state.registryText = getPinnedRegistryText({bff: null, static: null});
				state.vars.TARGET_REGISTRY_SHA256 = crypto.createHash("sha256").update(state.registryText).digest("hex");
			}, `restore drill target ${R15_2_TAG} has no reviewed bffImageId pin`],
			[state => {
				state.registryText = fs.readFileSync(RESTORE_DRILL_TARGETS_URL, "utf8");
				state.vars.TARGET_REGISTRY_SHA256 = crypto.createHash("sha256").update(state.registryText).digest("hex");
			}, "drill BFF/static images are not the target's reviewed pins"],
		];
		for (const [mutate, message] of cases) {
			const state = getDrillState();
			mutate(state);
			const result = runAssembler(state);
			expect({message, stderr: result.stderr.trim()}).toEqual({message, stderr: `restore evidence assembly failed: ${message}`});
			expect(result.status).toBe(1);
			expect(result.stdout).toBe("");
			expect(result.bytes).toBeNull();
		}
	});
});
