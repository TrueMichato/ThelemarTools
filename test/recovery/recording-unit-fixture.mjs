// UNIT SOURCE ONLY. This mocks an admitted observer; it is not real admission or M execution.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import {isDeepStrictEqual} from "node:util";

const T0 = Date.parse("2026-10-28T00:00:00.000Z");
export const RUN_ID = "eb3bd2e0-b650-4f78-9880-9695f01eebcf";
export const UNIT_RECOVERY_TOOLS = {
	evidenceFinalizerSourceSha: "5".repeat(40),
	recoveryOperationsSourceSha: "5".repeat(40),
	recoveryOperationsImageId: `sha256:${"6".repeat(64)}`,
};
export const hash = value => crypto.createHash("sha256").update(value).digest("hex");
export const encoded = value => Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
const at = offset => new Date(T0 + offset).toISOString();
const point = offset => ({at: at(offset), tickMs: offset + 1000, clockDomain: "unit-clock-domain"});
const PHASES = [
	["archive-import", ["clockStartedBeforeArchiveSelectionOrAccess", "archiveAuthenticated", "isolatedImport"]],
	["original-state", ["beforeReconciliationFixturesOrRepair", "exactLedgerReferencesAndConstraints", "grantRevocationBackfillConsistency", "originalActiveOperator", "legitimateRevocationAndOwnershipTransferPreserved"]],
	["roles", ["exactDRolesAndReadiness", "runtimeRoleRestrictions", "separateSecretRoles"]],
	["d-workflows", ["unchangedExactDHarness", "fixedFixtureCollisionAbsent", "authenticatedNewFixtureSession", "campaignCharacterInventoryCrossCharacterAndDenialWorkflows"]],
	["test-stop", ["testServicesActuallyStopped"]],
	["prior-r11e", ["actualPreservedPriorBffAndStatic", "supportedAuthProvidersAndAllowlist", "genuineSessionReadWriteWebsocketOutboxAndLocalProbes"]],
	["d-return", ["exactDBffAndStaticReturned", "testAuthDisabled", "exactDReadiness"]],
	["after-snapshot", ["afterDReturnBeforeTeardown", "exactPostFixtureSnapshot"]],
	["owned-cleanup", ["ownedResourcesRemoved", "temporaryCredentialsAndSessionsRemoved", "boundedFailureCleanupComplete"]],
	["legacy-finalizer", ["existingComponentValidatorAcceptedExactBytes", "finalizerExitedSuccessfully", "stdoutAndStderrCaptureFinished"]],
	["durable-output", ["allListedArtifactBytesDurable", "requiredPrivateEvidenceFinalized", "noProductionAccessOrInterferenceThroughout", "admittedCapsEnforcedForCompleteProcessResourceGraph"]],
];

export function makeUnitFixture () {
	const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "e-recording-unit-")));
	const registryPath = path.join(root, "registry");
	const inputRoot = path.join(root, "inputs");
	fs.mkdirSync(registryPath, {mode: 0o700});
	fs.mkdirSync(inputRoot, {mode: 0o700});
	const images = {
		bff: "sha256:7dc84ccefba2d58f6f0dc8fc3a47551d0ba8bcd75f847b9742a90cb769aac231",
		static: "sha256:6318106691636a821735b0b025478846d4fdce1827e5078ea4566dee6fdc3254",
		testHarness: `sha256:${"e".repeat(64)}`,
		edge: `sha256:${"7".repeat(64)}`,
		recoveryOperations: UNIT_RECOVERY_TOOLS.recoveryOperationsImageId,
	};
	const common = {
		drillId: "unit-original-drill",
		startedAt: at(0),
		restoreCompletedAt: at(10_000),
		fixtureStartedAt: at(30_000),
		workflowsCompletedAt: at(40_000),
		testServicesStoppedAt: at(50_000),
		exactReleaseReturnedAt: at(70_000),
		cleanupCompletedAt: at(90_000),
		releaseSourceSha: "4578c8671a7b05066fb9a19411cb8a31cdd753ef",
		protocolVersion: 5,
		requiredMigrationVersion: "0009",
		migrationLedgerSha256: "6149200af5c833099bf21bf240630e3722404c8bf15c2d5ed42af1fc156bbab6",
		evidenceFinalizerSourceSha: UNIT_RECOVERY_TOOLS.evidenceFinalizerSourceSha,
		recoveryOperationsSourceSha: UNIT_RECOVERY_TOOLS.recoveryOperationsSourceSha,
		evidenceFinalizerImageId: images.recoveryOperations,
		images,
	};
	const artifacts = {
		legacyEvidence: encoded({...common, images: {...images, recoveryOperationsSourceSha: UNIT_RECOVERY_TOOLS.recoveryOperationsSourceSha}, archiveCreatedAt: at(-3_600_000), archiveSha256: "a".repeat(64), restoredAccountContinuity: false, realProviderContinuity: false}),
		legacySummaryStdout: null,
	};
	artifacts.legacySummaryStdout = encoded({
		...common,
		status: "private-evidence-finalized",
		operationalRunId: RUN_ID,
		completedAt: at(95_000),
		rtoSeconds: 95,
		rpoSeconds: 3600,
		evidenceSha256: hash(artifacts.legacyEvidence),
		claim: "structural-restore-and-authenticated-new-synthetic-fixtures",
		restoredAccountContinuity: "open",
		realProviderContinuity: "open",
	});
	for (const name of ["originalStateOutput", "predecessorOutput", "capEnforcementOutput", "executionLog", "durabilityOutput", "sourceManifest", "toolManifest", "imageManifest", "capPolicy"]) {
		artifacts[name] = encoded({unitFixtureOnly: name});
	}
	for (const name of ["sourceManifest", "toolManifest", "imageManifest"]) {
		artifacts[name] = encoded({unitFixtureOnly: true, kind: name, recoveryTools: {...UNIT_RECOVERY_TOOLS}});
	}
	const admission = {
		fingerprint: "b".repeat(64),
		methodFingerprint: "c".repeat(64),
		sourceFingerprint: "",
		toolFingerprint: "",
		imageFingerprint: "",
		capPolicyFingerprint: "",
		endpointPolicy: "durable-evidence-boundary-before-terminal-receipt",
		validFrom: at(-1000),
		validUntil: at(86_400_000),
		recoveryTools: {...UNIT_RECOVERY_TOOLS},
	};
	const receipt = {
		schemaVersion: 2,
		kind: "e-witnessed-whole-run-completion",
		receiptId: "unit-terminal-receipt",
		recoveryTools: {...UNIT_RECOVERY_TOOLS},
		runId: RUN_ID,
		drillId: common.drillId,
		producerId: "unit-producer",
		clockDomain: "unit-clock-domain",
		admissionFingerprint: admission.fingerprint,
		attestorId: "unit-independent-attestor",
		controlPlaneId: "unit-independent-control-plane",
		started: point(0),
		archiveCreatedAt: at(-3_600_000),
		archiveSha256: "a".repeat(64),
		legacyValidated: point(95_000),
		phases: PHASES.map(([id, outcomes], index) => ({
			id,
			status: "succeeded",
			started: point(index * 10_000),
			completed: point((index + 1) * 10_000),
			outcomes: Object.fromEntries(outcomes.map(name => [name, "observed-satisfied"])),
		})),
		artifacts: {},
		completionObserved: point(111_000),
		issued: point(112_000),
		claims: {
			scope: "e-only-current-d-recovery",
			legacy: "structural-restore-and-authenticated-new-synthetic-fixtures",
			restoredAccountContinuity: "open",
			realProviderContinuity: "open",
			historicalCohortCompleteness: "unproven",
			nativeEquivalence: "not-claimed",
			mOrBQualification: "not-claimed",
		},
	};
	const control = {
		schemaVersion: 2,
		admission,
		run: {runId: RUN_ID, drillId: common.drillId, producerId: "unit-producer", clockDomain: "unit-clock-domain", startedAt: at(0), startedTickMs: 1000, archiveCreatedAt: at(-3_600_000), archiveSha256: "a".repeat(64)},
		attestor: {id: receipt.attestorId, controlPlaneId: receipt.controlPlaneId},
		terminal: {receiptId: receipt.receiptId, sha256: "", validUntil: at(86_400_000)},
		checked: point(113_000),
	};
	const inputPaths = Object.fromEntries(["receipt", ...Object.keys(artifacts)].map(name => [name, path.join(inputRoot, `${name}.json`)]));
	const value = {
		root,
		registryPath,
		inputPaths,
		artifacts,
		receipt,
		control,
		traceId: "unit-original-trace",
		database: {row: null, writeCalls: [], readCalls: [], outcome: "writer-returned", commit: true},
	};
	value.seal = () => {
		for (const [artifact, field] of [["sourceManifest", "sourceFingerprint"], ["toolManifest", "toolFingerprint"], ["imageManifest", "imageFingerprint"], ["capPolicy", "capPolicyFingerprint"]]) admission[field] = hash(artifacts[artifact]);
		for (const field of ["methodFingerprint", "sourceFingerprint", "toolFingerprint", "imageFingerprint", "capPolicyFingerprint", "endpointPolicy"]) receipt[field] = admission[field];
		receipt.artifacts = Object.fromEntries(Object.entries(artifacts).map(([name, data]) => [name, hash(data)]));
		const receiptBytes = encoded(receipt);
		control.terminal.sha256 = hash(receiptBytes);
		for (const [name, data] of Object.entries({...artifacts, receipt: receiptBytes})) {
			fs.writeFileSync(inputPaths[name], data, {mode: 0o600});
		}
	};
	value.acquireTrustedContext = async request => encoded({
		traceId: request.traceId,
		registry: {
			path: registryPath,
			device: request.registryObservation.device,
			inode: request.registryObservation.inode,
			uid: request.registryObservation.uid,
			snapshotSha256: request.registrySnapshotSha256,
		},
		control: JSON.parse(JSON.stringify(control)),
		database: {unitOnlyMockCredentials: true, targetFingerprint: "d".repeat(64)},
	});
	value.transportFactory = () => ({
		read: record => {
			value.database.readCalls.push(JSON.parse(JSON.stringify(record)));
			return {
				kind: "readback",
				row: value.database.row,
				detailsMatch: value.database.row ? isDeepStrictEqual(value.database.row.details, record.details) : null,
			};
		},
		write: record => {
			value.database.writeCalls.push(JSON.parse(JSON.stringify(record)));
			if (value.database.commit) value.database.row = postgresRow(record);
			return {kind: value.database.outcome};
		},
	});
	value.seal();
	return value;
}

export function postgresRow (record) {
	return {
		id: record.runId,
		job_type: record.jobType,
		status: record.status,
		started_at: record.startedAt.replace("Z", "000Z"),
		completed_at: record.completedAt.replace("Z", "000Z"),
		details: JSON.parse(JSON.stringify(record.details)),
	};
}
