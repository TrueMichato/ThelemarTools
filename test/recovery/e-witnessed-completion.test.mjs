// SOURCE ONLY / UNRUN. Every value below is a unit fixture, not recovery evidence or admission.
import {describe, expect, it} from "@jest/globals";
import crypto from "node:crypto";
import {prepareWitnessedCompletion, validateWitnessedOperationalReadback} from "../../server/scripts/e-witnessed-completion.mjs";

const T0 = Date.parse("2026-10-28T00:00:00.000Z");
const RUN_ID = "eb3bd2e0-b650-4f78-9880-9695f01eebcf";
const DOMAIN = "unit-clock-domain";
const D_SOURCE = "4578c8671a7b05066fb9a19411cb8a31cdd753ef";
const UNIT_TOOL_SOURCE = "5".repeat(40);
const UNIT_TOOL_IMAGE = `sha256:${"6".repeat(64)}`;
const UNIT_RECOVERY_TOOLS = {
	evidenceFinalizerSourceSha: UNIT_TOOL_SOURCE,
	recoveryOperationsSourceSha: UNIT_TOOL_SOURCE,
	recoveryOperationsImageId: UNIT_TOOL_IMAGE,
};
const D_LEDGER = "6149200af5c833099bf21bf240630e3722404c8bf15c2d5ed42af1fc156bbab6";
const ENDPOINT = "durable-evidence-boundary-before-terminal-receipt";
const CLAIMS = {
	scope: "e-only-current-d-recovery",
	legacy: "structural-restore-and-authenticated-new-synthetic-fixtures",
	restoredAccountContinuity: "open",
	realProviderContinuity: "open",
	historicalCohortCompleteness: "unproven",
	nativeEquivalence: "not-claimed",
	mOrBQualification: "not-claimed",
};
const REQUIRED_PHASES = [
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
const bytes = value => Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const at = offset => new Date(T0 + offset).toISOString();
const point = offset => ({at: at(offset), tickMs: 1000 + offset, clockDomain: DOMAIN});

function sealUnitWitness (fixture) {
	fixture.receipt.artifacts = Object.fromEntries(Object.entries(fixture.artifacts).map(([name, value]) => [name, hash(value)]));
	fixture.receiptBytes = bytes(fixture.receipt);
	fixture.control.terminal.sha256 = hash(fixture.receiptBytes);
}

function updateLegacy (fixture, name, mutate) {
	const value = JSON.parse(fixture.artifacts[name].toString("utf8"));
	mutate(value);
	fixture.artifacts[name] = bytes(value);
}

function resealUnitComponents (value) {
	updateLegacy(value, "legacySummaryStdout", summary => { summary.evidenceSha256 = hash(value.artifacts.legacyEvidence); });
	sealUnitWitness(value);
}

function fixture ({archiveAgeMs = 3_600_000, completionMs = 111_000, tools = UNIT_RECOVERY_TOOLS} = {}) {
	const images = {
		bff: "sha256:7dc84ccefba2d58f6f0dc8fc3a47551d0ba8bcd75f847b9742a90cb769aac231",
		static: "sha256:6318106691636a821735b0b025478846d4fdce1827e5078ea4566dee6fdc3254",
		testHarness: `sha256:${"e".repeat(64)}`,
		edge: `sha256:${"7".repeat(64)}`,
		recoveryOperations: tools.recoveryOperationsImageId,
	};
	const counts = {accounts: 2, campaigns: 1, memberships: 1, characters: 1, auditEntries: 2, domainEvents: 3, outboxEntries: 0, semanticOperations: 0, commandReceipts: 1};
	const migrations = ["0001", "0002", "0003", "0004", "0005", "0006", "0007", "0008", "0009"];
	const ledger = D_LEDGER;
	const snapshot = (phase, offset) => ({
		phase,
		status: "ready",
		capturedAt: at(offset),
		protocolVersion: 5,
		appliedMigrationVersions: migrations,
		pendingMigrationVersions: [],
		migrationLedgerSha256: ledger,
		structuralCounts: {...counts},
		unvalidatedConstraintCount: 0,
		fixtureCollisionChecked: phase === "before",
		fixtureCollision: false,
	});
	const evidence = {
		schemaVersion: 1,
		drillId: "unit-original-drill",
		operator: "unit-operator",
		startedAt: at(0),
		archiveCreatedAt: at(-archiveAgeMs),
		restoreCompletedAt: at(10_000),
		fixtureStartedAt: at(30_000),
		workflowsCompletedAt: at(40_000),
		testServicesStoppedAt: at(50_000),
		exactReleaseReturnedAt: at(70_000),
		cleanupCompletedAt: at(90_000),
		safeFailures: [],
		archiveFilename: "hub-20261027T230000Z.dump.enc",
		archiveSha256: "a".repeat(64),
		releaseSourceSha: D_SOURCE,
		testHarnessSourceSha: D_SOURCE,
		evidenceFinalizerSourceSha: tools.evidenceFinalizerSourceSha,
		evidenceFinalizerImageId: images.recoveryOperations,
		recoveryOperationsSourceSha: tools.recoveryOperationsSourceSha,
		protocolVersion: 5,
		requiredMigrationVersion: "0009",
		appliedMigrationVersions: migrations,
		pendingMigrationVersions: [],
		migrationLedgerSha256: ledger,
		images: {...images, bffSourceSha: D_SOURCE, testHarnessSourceSha: D_SOURCE, recoveryOperationsSourceSha: tools.recoveryOperationsSourceSha},
		fixtureMode: "new-synthetic",
		fixtureCollisionChecked: true,
		fixtureCollision: false,
		exactVersionImages: true,
		authHarnessUnmodified: true,
		restoredAccountContinuity: false,
		realProviderContinuity: false,
		preFixtureBaseline: snapshot("before", 15_000),
		postFixtureSnapshot: snapshot("after", 80_000),
		checks: Object.fromEntries([
			"structural", "readiness", "authenticatedSession", "campaignReadWrite", "characterReadWrite",
			"inventoryInteraction", "crossCharacterEffect", "authorizationDenial", "returnToExactRelease",
			"testServicesStopped", "cleanup", "temporaryCredentialsRemoved",
		].map(name => [name, true])),
	};
	const artifacts = {
		legacyEvidence: bytes(evidence),
		legacySummaryStdout: bytes({
			status: "private-evidence-finalized",
			drillId: evidence.drillId,
			completedAt: at(95_000),
			operationalRunId: RUN_ID,
			evidenceSha256: hash(bytes(evidence)),
			rpoSeconds: Math.ceil(archiveAgeMs / 1000),
			rtoSeconds: 95,
			startedAt: at(0),
			restoreCompletedAt: at(10_000),
			fixtureStartedAt: at(30_000),
			workflowsCompletedAt: at(40_000),
			testServicesStoppedAt: at(50_000),
			exactReleaseReturnedAt: at(70_000),
			cleanupCompletedAt: at(90_000),
			claim: CLAIMS.legacy,
			releaseSourceSha: D_SOURCE,
			evidenceFinalizerSourceSha: tools.evidenceFinalizerSourceSha,
			evidenceFinalizerImageId: images.recoveryOperations,
			recoveryOperationsSourceSha: tools.recoveryOperationsSourceSha,
			protocolVersion: 5,
			requiredMigrationVersion: "0009",
			appliedMigrationVersions: migrations,
			images,
			migrationLedgerSha256: ledger,
			safeFailures: [],
			fixtureMutationCounts: Object.fromEntries(Object.keys(counts).map(name => [name, 0])),
			restoredAccountContinuity: "open",
			realProviderContinuity: "open",
		}),
		originalStateOutput: bytes({unitFixtureOnly: "existing validator output, not implemented here"}),
		predecessorOutput: bytes({unitFixtureOnly: "existing actual-r11e probe output, not implemented here"}),
		capEnforcementOutput: bytes({unitFixtureOnly: "observations, not inventory or a low-usage sample"}),
		executionLog: bytes({unitFixtureOnly: "complete original graph, including waits and failures"}),
		durabilityOutput: bytes({unitFixtureOnly: "pre-terminal durability observations; no self-digest"}),
		sourceManifest: bytes({unitFixtureOnly: true, releaseSourceSha: D_SOURCE, recoveryTools: {...tools}}),
		toolManifest: bytes({unitFixtureOnly: true, recoveryTools: {...tools}, dependency: "synthetic corrected recovery validator"}),
		imageManifest: bytes({unitFixtureOnly: true, bff: images.bff, static: images.static, recoveryTools: {...tools}}),
		capPolicy: bytes({unitFixtureOnly: "externally accepted numeric enforcement policy"}),
	};
	const admission = {
		fingerprint: "b".repeat(64),
		methodFingerprint: "c".repeat(64),
		sourceFingerprint: hash(artifacts.sourceManifest),
		toolFingerprint: hash(artifacts.toolManifest),
		imageFingerprint: hash(artifacts.imageManifest),
		capPolicyFingerprint: hash(artifacts.capPolicy),
		endpointPolicy: ENDPOINT,
		validFrom: at(-1000),
		validUntil: at(86_400_000),
		recoveryTools: {...tools},
	};
	const receipt = {
		schemaVersion: 2,
		kind: "e-witnessed-whole-run-completion",
		receiptId: "unit-terminal-receipt",
		recoveryTools: {...tools},
		runId: RUN_ID,
		drillId: evidence.drillId,
		producerId: "unit-producer",
		clockDomain: DOMAIN,
		admissionFingerprint: admission.fingerprint,
		...Object.fromEntries(["methodFingerprint", "sourceFingerprint", "toolFingerprint", "imageFingerprint", "capPolicyFingerprint", "endpointPolicy"].map(name => [name, admission[name]])),
		attestorId: "unit-independent-attestor",
		controlPlaneId: "unit-independent-control-plane",
		started: point(0),
		archiveCreatedAt: evidence.archiveCreatedAt,
		archiveSha256: evidence.archiveSha256,
		legacyValidated: point(95_000),
		phases: REQUIRED_PHASES.map(([id, outcomes], index) => ({
			id,
			status: "succeeded",
			started: point(index * 10_000),
			completed: point((index + 1) * 10_000),
			outcomes: Object.fromEntries(outcomes.map(name => [name, "observed-satisfied"])),
		})),
		artifacts: {},
		completionObserved: point(completionMs),
		issued: point(completionMs + 1000),
		claims: {...CLAIMS},
	};
	const control = {
		schemaVersion: 2,
		admission,
		run: {runId: RUN_ID, drillId: evidence.drillId, producerId: receipt.producerId, clockDomain: DOMAIN, startedAt: at(0), startedTickMs: 1000, archiveCreatedAt: evidence.archiveCreatedAt, archiveSha256: evidence.archiveSha256},
		attestor: {id: receipt.attestorId, controlPlaneId: receipt.controlPlaneId},
		terminal: {receiptId: receipt.receiptId, sha256: "", validUntil: at(86_400_000)},
		checked: point(completionMs + 2000),
		recording: {state: "new", originalPayloadSha256: null, rowSha256: null},
	};
	const result = {receipt, artifacts, control};
	sealUnitWitness(result);
	return result;
}

function observedRow (value, prepared) {
	const payload = JSON.parse(prepared.payloadJson);
	const {record} = payload;
	const row = {
		id: record.runId,
		job_type: record.jobType,
		status: record.status,
		started_at: record.startedAt,
		completed_at: record.completedAt,
		details: record.details,
	};
	value.control.recording = {state: "recorded", originalPayloadSha256: prepared.payloadSha256, rowSha256: hash(bytes(row))};
	return row;
}

describe("E-only witnessed completion SOURCE contract (UNRUN)", () => {
	it("prepares the exact whole-run record, not a component record or operational acknowledgement", () => {
		const value = fixture();
		const before = Buffer.from(value.artifacts.legacySummaryStdout);
		const result = prepareWitnessedCompletion(value);
		expect(Object.keys(result)).toEqual(["payloadJson", "payloadSha256"]);
		expect(result.payloadSha256).toBe(hash(result.payloadJson));
		expect(JSON.parse(result.payloadJson)).toEqual({
			schemaVersion: 2,
			kind: "e-witnessed-operational-record-preparation",
			recordingState: "prepared-not-recorded",
			integrationState: "requires-reviewed-adapter-and-independent-record-readback",
			record: {
				runId: RUN_ID,
				jobType: "restore_drill",
				status: "succeeded",
				startedAt: at(0),
				completedAt: at(111_000),
				maxDurationMs: 14_400_000,
				details: {
					recordSchema: "e-witnessed-whole-run-v2",
					drillId: "unit-original-drill",
					producerId: "unit-producer",
					admissionFingerprint: "b".repeat(64),
					methodFingerprint: "c".repeat(64),
					sourceFingerprint: hash(value.artifacts.sourceManifest),
					toolFingerprint: hash(value.artifacts.toolManifest),
					imageFingerprint: hash(value.artifacts.imageManifest),
					capPolicyFingerprint: hash(value.artifacts.capPolicy),
					recoveryTools: UNIT_RECOVERY_TOOLS,
					migrationLedgerSha256: D_LEDGER,
					attestorId: "unit-independent-attestor",
					controlPlaneId: "unit-independent-control-plane",
					clockDomain: DOMAIN,
					endpointPolicy: ENDPOINT,
					archiveCreatedAt: at(-3_600_000),
					archiveSha256: "a".repeat(64),
					legacyComponentCompletedAt: at(95_000),
					legacyComponentRtoSeconds: 95,
					durableEvidenceCompletedAt: at(110_000),
					drillCompletedAt: at(111_000),
					terminalReceiptId: "unit-terminal-receipt",
					terminalReceiptSha256: hash(value.receiptBytes),
					terminalIssuedAt: at(112_000),
					rpoMilliseconds: 3_600_000,
					rpoSeconds: 3600,
					rtoMilliseconds: 111_000,
					rtoSeconds: 111,
					artifactSha256: value.receipt.artifacts,
					claims: CLAIMS,
				},
			},
		});
		expect(value.artifacts.legacySummaryStdout.equals(before)).toBe(true);
		expect(result.payloadJson).not.toContain("acknowledgedAt");
		expect(result.payloadJson).not.toContain(result.payloadSha256);
		expect(value.receiptBytes.toString("utf8")).not.toContain(hash(value.receiptBytes));
	});

	it("accepts an explicitly admitted alternate synthetic modified-tool profile, not an old-M or unit-default hardcode", () => {
		const tools = {
			evidenceFinalizerSourceSha: "7".repeat(40),
			recoveryOperationsSourceSha: "7".repeat(40),
			recoveryOperationsImageId: `sha256:${"9".repeat(64)}`,
		};
		const value = fixture({tools});
		const originalSummary = Buffer.from(value.artifacts.legacySummaryStdout);
		const prepared = prepareWitnessedCompletion(value);
		expect(JSON.parse(prepared.payloadJson).record.details).toMatchObject({
			recordSchema: "e-witnessed-whole-run-v2",
			recoveryTools: tools,
			migrationLedgerSha256: D_LEDGER,
			claims: CLAIMS,
			drillCompletedAt: at(111_000),
		});
		expect(value.artifacts.legacySummaryStdout.equals(originalSummary)).toBe(true);
		const row = observedRow(value, prepared);
		expect(validateWitnessedOperationalReadback({
			input: value, preparedPayloadJson: prepared.payloadJson, rowBytes: bytes(row),
		})).toMatchObject({runId: RUN_ID, completedAt: at(111_000), payloadSha256: prepared.payloadSha256});
		row.details.recoveryTools.recoveryOperationsSourceSha = "8".repeat(40);
		value.control.recording.rowSha256 = hash(bytes(row));
		expect(() => validateWitnessedOperationalReadback({
			input: value, preparedPayloadJson: prepared.payloadJson, rowBytes: bytes(row),
		})).toThrow(/SAME complete original whole-run record/i);
	});

	it("requires the revised independent control/receipt schema and an explicit recovery-tool admission", () => {
		const missing = fixture();
		delete missing.control.admission.recoveryTools;
		expect(() => prepareWitnessedCompletion(missing)).toThrow(/Admission contains missing or unsupported/i);
		const oldControl = fixture();
		oldControl.control.schemaVersion = 1;
		expect(() => prepareWitnessedCompletion(oldControl)).toThrow(/independent control schema/i);
		const oldReceipt = fixture();
		oldReceipt.receipt.schemaVersion = 1;
		sealUnitWitness(oldReceipt);
		expect(() => prepareWitnessedCompletion(oldReceipt)).toThrow(/whole-run terminal receipt/i);
	});

	it.each(["evidenceFinalizerSourceSha", "recoveryOperationsSourceSha", "recoveryOperationsImageId"])("rejects a missing independently admitted %s despite internally matching producer bytes", field => {
		const value = fixture();
		delete value.control.admission.recoveryTools[field];
		expect(() => prepareWitnessedCompletion(value)).toThrow(/admitted recovery tools.*missing or unsupported/i);
	});

	it.each([
		["evidenceFinalizerSourceSha", "a".repeat(64), /actual 40-hex source identity/i],
		["recoveryOperationsSourceSha", "", /actual 40-hex source identity/i],
		["recoveryOperationsImageId", "a".repeat(64), /image ID is invalid/i],
	])("does not truncate or default malformed admitted %s", (field, invalid, error) => {
		const value = fixture();
		value.control.admission.recoveryTools[field] = invalid;
		expect(() => prepareWitnessedCompletion(value)).toThrow(error);
	});

	it("preserves the legacy shared-source graph consistency instead of admitting contradictory expected tool sources", () => {
		const value = fixture();
		value.control.admission.recoveryTools.recoveryOperationsSourceSha = "7".repeat(40);
		expect(() => prepareWitnessedCompletion(value)).toThrow(/same actual recovery-tool source graph/i);
	});

	it("rejects a producer terminal profile not present in the independent admission", () => {
		const value = fixture();
		value.receipt.recoveryTools = {
			evidenceFinalizerSourceSha: "7".repeat(40),
			recoveryOperationsSourceSha: "7".repeat(40),
			recoveryOperationsImageId: `sha256:${"9".repeat(64)}`,
		};
		sealUnitWitness(value);
		expect(() => prepareWitnessedCompletion(value)).toThrow(/receipt recovery tools are not independently admitted/i);
	});

	it.each([
		["upstream-M labels", "3867e67049ca204898788a09c833bba96011ef2b", UNIT_TOOL_IMAGE, /source is not independently admitted/i],
		["arbitrary valid source", "7".repeat(40), UNIT_TOOL_IMAGE, /source is not independently admitted/i],
		["mutually consistent wrong image", UNIT_TOOL_SOURCE, `sha256:${"8".repeat(64)}`, /image is not independently admitted/i],
	])("rejects %s even when evidence/summary producer source and image fields ALL agree", (_label, source, image, error) => {
		const value = fixture();
		for (const name of ["legacyEvidence", "legacySummaryStdout"]) {
			updateLegacy(value, name, component => {
				component.evidenceFinalizerSourceSha = source;
				component.recoveryOperationsSourceSha = source;
				component.evidenceFinalizerImageId = image;
				component.images.recoveryOperations = image;
				if (name === "legacyEvidence") component.images.recoveryOperationsSourceSha = source;
			});
		}
		resealUnitComponents(value);
		expect(() => prepareWitnessedCompletion(value)).toThrow(error);
	});

	it.each(["legacyEvidence", "legacySummaryStdout"].flatMap(name => ["evidenceFinalizerSourceSha", "recoveryOperationsSourceSha", "evidenceFinalizerImageId"].map(field => [name, field])))("binds actual %s.%s separately to admitted identity", (name, field) => {
		const value = fixture();
		updateLegacy(value, name, component => { component[field] = field.endsWith("ImageId") ? `sha256:${"8".repeat(64)}` : "7".repeat(40); });
		resealUnitComponents(value);
		expect(() => prepareWitnessedCompletion(value)).toThrow(/not independently admitted/i);
	});

	it("binds the evidence's image-source provenance rather than trusting its image name alone", () => {
		const value = fixture();
		updateLegacy(value, "legacyEvidence", component => { component.images.recoveryOperationsSourceSha = "7".repeat(40); });
		resealUnitComponents(value);
		expect(() => prepareWitnessedCompletion(value)).toThrow(/operations image source is not independently admitted/i);
	});

	it.each(["336970aa629b4dbbdfe5bc001068d05a5a2b6e6fea8d5ba78c54bba1d0e3a747", "f".repeat(64), null])("refuses non-D or missing ledger %s even if evidence and summary agree", ledger => {
		const value = fixture();
		for (const name of ["legacyEvidence", "legacySummaryStdout"]) updateLegacy(value, name, component => { component.migrationLedgerSha256 = ledger; });
		resealUnitComponents(value);
		expect(() => prepareWitnessedCompletion(value)).toThrow(/ledger is not exact source-derived D\/0009/i);
	});

	it.each(["releaseSourceSha", "protocolVersion", "requiredMigrationVersion", "bff", "static"])("does not relax exact D %s for an admitted modified recovery tool", field => {
		const value = fixture();
		for (const name of ["legacyEvidence", "legacySummaryStdout"]) {
			updateLegacy(value, name, component => {
				if (field === "bff" || field === "static") component.images[field] = `sha256:${"9".repeat(64)}`;
				else component[field] = field === "protocolVersion" ? 6 : field === "requiredMigrationVersion" ? "0014" : "9".repeat(40);
			});
		}
		resealUnitComponents(value);
		expect(() => prepareWitnessedCompletion(value)).toThrow(/exact D\/5\/0009|another D image pairing/i);
	});

	it("cannot retarget original uncertain payload/receipt identity through a newly admitted unit tool profile", () => {
		const original = prepareWitnessedCompletion(fixture());
		const value = fixture({tools: {
			evidenceFinalizerSourceSha: "7".repeat(40),
			recoveryOperationsSourceSha: "7".repeat(40),
			recoveryOperationsImageId: `sha256:${"9".repeat(64)}`,
		}});
		value.control.admission.fingerprint = "d".repeat(64);
		value.receipt.admissionFingerprint = value.control.admission.fingerprint;
		sealUnitWitness(value);
		value.control.recording = {state: "uncertain", originalPayloadSha256: original.payloadSha256, rowSha256: null};
		expect(() => prepareWitnessedCompletion(value)).toThrow(/changed the original run, receipt, timestamps or payload/i);
	});

	it.each([14_399_999, 14_400_000])("accepts an actually completed interval at %i ms without rounding it down", completionMs => {
		const prepared = prepareWitnessedCompletion(fixture({completionMs}));
		expect(JSON.parse(prepared.payloadJson).record.details).toMatchObject({rtoMilliseconds: completionMs, rtoSeconds: 14_400});
	});

	it("rejects a later 4h+1ms whole-run end even though the component finished successfully at 95s", () => {
		expect(() => prepareWitnessedCompletion(fixture({completionMs: 14_400_001}))).toThrow(/whole run exceeds/i);
	});

	it.each([86_399_999, 86_400_000])("accepts original-backup RPO at %i ms", archiveAgeMs => {
		const prepared = prepareWitnessedCompletion(fixture({archiveAgeMs}));
		expect(JSON.parse(prepared.payloadJson).record.details).toMatchObject({rpoMilliseconds: archiveAgeMs, rpoSeconds: 86_400});
	});

	it.each([86_400_001, -1])("rejects an old or future original backup at age %i ms", archiveAgeMs => {
		expect(() => prepareWitnessedCompletion(fixture({archiveAgeMs}))).toThrow(/original backup/i);
	});

	it("does not allow bundle hashes or caller passed flags to supply independent admission", () => {
		const value = fixture();
		expect(() => prepareWitnessedCompletion({...value, control: undefined})).toThrow(/independent control/i);
		value.control.admission.passed = true;
		expect(() => prepareWitnessedCompletion(value)).toThrow(/unsupported fields/i);
		delete value.control.admission.passed;
		delete value.control.admission.fingerprint;
		expect(() => prepareWitnessedCompletion(value)).toThrow(/missing or unsupported/i);
	});

	it.each(["admissionFingerprint", "methodFingerprint", "sourceFingerprint", "toolFingerprint", "imageFingerprint", "capPolicyFingerprint"])("rejects independently retrieved but unadmitted %s", name => {
		const value = fixture();
		value.receipt[name] = "d".repeat(64);
		sealUnitWitness(value);
		expect(() => prepareWitnessedCompletion(value)).toThrow(/unadmitted/i);
	});

	it.each(["sourceManifest", "toolManifest", "imageManifest", "capPolicy"])("rejects changed actual %s even with internally consistent receipt hashes", name => {
		const value = fixture();
		value.artifacts[name] = bytes({unitFixtureOnly: "substituted bytes"});
		sealUnitWitness(value);
		expect(() => prepareWitnessedCompletion(value)).toThrow(/not independently admitted/i);
	});

	it.each(["runId", "drillId", "producerId", "clockDomain", "archiveSha256", "archiveCreatedAt"])("rejects another original %s", name => {
		const value = fixture();
		value.receipt[name] = "another-unit-run";
		sealUnitWitness(value);
		expect(() => prepareWitnessedCompletion(value)).toThrow(/another original run/i);
	});

	it("rejects a substituted receipt and producer self-attestation", () => {
		const value = fixture();
		value.receiptBytes = bytes({...value.receipt, receiptId: "replayed-receipt"});
		expect(() => prepareWitnessedCompletion(value)).toThrow(/independently retrieved binding/i);
		const self = fixture();
		self.control.attestor.id = self.control.run.producerId;
		expect(() => prepareWitnessedCompletion(self)).toThrow(/own independent attestor/i);
	});

	it.each([
		["future issuance", value => { value.control.checked = point(111_500); }, /future-dated/i],
		["cross-clock completion", value => { value.receipt.completionObserved.clockDomain = "another-clock"; }, /another clock domain/i],
		["backward clock", value => { value.receipt.completionObserved.tickMs = 999; }, /backward clock/i],
		["wall clock discontinuity", value => { value.receipt.completionObserved.at = at(111_001); }, /discontinuous clock/i],
		["stale terminal", value => { value.control.terminal.validUntil = at(112_999); }, /stale/i],
		["expired original admission", value => { value.control.admission.validUntil = at(111_999); }, /outside independent admission/i],
		["post-start admission", value => { value.control.admission.validFrom = at(1); }, /outside independent admission/i],
		["reset original start", value => { value.receipt.started = point(1); }, /reset/i],
		["unsafe tick", value => { value.receipt.issued.tickMs = Number.MAX_SAFE_INTEGER + 1; }, /unsafe/i],
	])("rejects %s", (_label, mutate, error) => {
		const value = fixture();
		mutate(value);
		sealUnitWitness(value);
		expect(() => prepareWitnessedCompletion(value)).toThrow(error);
	});

	it.each(REQUIRED_PHASES.map(([id], index) => [id, index]))("rejects failed or skipped required phase %s", (_id, index) => {
		for (const status of ["failed", "skipped", "pending"]) {
			const value = fixture();
			value.receipt.phases[index].status = status;
			sealUnitWitness(value);
			expect(() => prepareWitnessedCompletion(value)).toThrow(/failed, skipped or changed/i);
		}
	});

	it.each(REQUIRED_PHASES.flatMap(([id, outcomes], index) => outcomes.map(name => [`${id}.${name}`, index, name])))("does not drop mandatory predicate %s", (_label, index, name) => {
		for (const replacement of [true, "failed", "skipped"]) {
			const value = fixture();
			value.receipt.phases[index].outcomes[name] = replacement;
			sealUnitWitness(value);
			expect(() => prepareWitnessedCompletion(value)).toThrow(/independent observation is incomplete/i);
		}
		const missing = fixture();
		delete missing.receipt.phases[index].outcomes[name];
		sealUnitWitness(missing);
		expect(() => prepareWitnessedCompletion(missing)).toThrow(/missing or unsupported/i);
	});

	it("rejects an incomplete phase graph and unsafe phase ordering", () => {
		const missing = fixture();
		missing.receipt.phases.splice(5, 1);
		sealUnitWitness(missing);
		expect(() => prepareWitnessedCompletion(missing)).toThrow(/complete admitted phase graph/i);
		const overlap = fixture();
		overlap.receipt.phases[6].started = point(59_999);
		sealUnitWitness(overlap);
		expect(() => prepareWitnessedCompletion(overlap)).toThrow(/overlapping/i);
	});

	it("rejects finalizer validation as the end when finalizer output or durable evidence remains incomplete", () => {
		for (const completionMs of [95_000, 100_000, 110_000]) {
			const value = fixture();
			value.receipt.completionObserved = point(completionMs);
			sealUnitWitness(value);
			expect(() => prepareWitnessedCompletion(value)).toThrow(/after durable output/i);
		}
		const value = fixture();
		value.receipt.legacyValidated = point(100_000);
		sealUnitWitness(value);
		expect(() => prepareWitnessedCompletion(value)).toThrow(/precede finished finalizer output/i);
	});

	it("requires an explicitly admitted finite endpoint, not receipt self-persistence or an unspoken waiver", () => {
		const value = fixture();
		value.control.admission.endpointPolicy = "include-this-terminal-receipts-own-durable-output";
		expect(() => prepareWitnessedCompletion(value)).toThrow(/explicit external method admission/i);
	});

	it.each(["legacySummaryStdout", "originalStateOutput", "predecessorOutput", "capEnforcementOutput", "executionLog", "durabilityOutput"])("rejects absent, empty or modified actual %s bytes", name => {
		for (const mode of ["missing", "empty", "changed"]) {
			const value = fixture();
			if (mode === "missing") delete value.artifacts[name];
			else value.artifacts[name] = mode === "empty" ? Buffer.alloc(0) : bytes({mutated: true});
			expect(() => prepareWitnessedCompletion(value)).toThrow(/artifact|unsupported fields/i);
		}
	});

	it("rejects a mutated legacy summary even if its own evidence binding was recomputed", () => {
		const value = fixture();
		updateLegacy(value, "legacyEvidence", evidence => { evidence.operator = "changed-unit-operator"; });
		updateLegacy(value, "legacySummaryStdout", summary => { summary.evidenceSha256 = hash(value.artifacts.legacyEvidence); });
		value.receipt.artifacts.legacyEvidence = hash(value.artifacts.legacyEvidence);
		value.receipt.artifacts.legacySummaryStdout = hash(value.artifacts.legacySummaryStdout);
		value.receiptBytes = bytes(value.receipt);
		expect(() => prepareWitnessedCompletion(value)).toThrow(/independently retrieved binding/i);
	});

	it.each([
		["component time relabel", summary => { summary.completedAt = at(111_000); }, /timestamp was relabeled/i],
		["changed component metrics", summary => { summary.rtoSeconds = 111; }, /own interval/i],
		["another component evidence", summary => { summary.evidenceSha256 = "f".repeat(64); }, /another evidence/i],
		["another component run", summary => { summary.operationalRunId = "8f13e575-c267-49cf-ac92-1286260d1db5"; }, /same original run/i],
		["M qualification relabel", summary => { summary.protocolVersion = 6; summary.requiredMigrationVersion = "0014"; }, /exact D\/5\/0009/i],
		["continuity overclaim", summary => { summary.realProviderContinuity = "passed"; }, /continuity claims/i],
	])("rejects %s even when retrieved from the unit attestor", (_label, mutate, error) => {
		const value = fixture();
		updateLegacy(value, "legacySummaryStdout", mutate);
		sealUnitWitness(value);
		expect(() => prepareWitnessedCompletion(value)).toThrow(error);
	});

	it.each(["restoreCompletedAt", "fixtureStartedAt", "workflowsCompletedAt", "testServicesStoppedAt", "exactReleaseReturnedAt", "cleanupCompletedAt"])("rejects component/whole-run disagreement in %s", name => {
		const value = fixture();
		updateLegacy(value, "legacySummaryStdout", summary => { summary[name] = at(1); });
		sealUnitWitness(value);
		expect(() => prepareWitnessedCompletion(value)).toThrow(/component and whole-run phase disagree/i);
	});

	it("rejects inconsistent actual operations images across immutable component artifacts", () => {
		const value = fixture();
		updateLegacy(value, "legacySummaryStdout", summary => {
			summary.images.recoveryOperations = `sha256:${"f".repeat(64)}`;
			summary.evidenceFinalizerImageId = summary.images.recoveryOperations;
		});
		sealUnitWitness(value);
		expect(() => prepareWitnessedCompletion(value)).toThrow(/image is not independently admitted/i);
	});

	it("preserves the original bytes and completion on uncertain retry, even after a later control read", () => {
		const value = fixture();
		const first = prepareWitnessedCompletion(value);
		value.control.recording = {state: "uncertain", originalPayloadSha256: first.payloadSha256, rowSha256: null};
		value.control.checked = point(86_400_001);
		value.control.terminal.validUntil = at(86_401_000);
		expect(prepareWitnessedCompletion(value)).toEqual(first);
		expect(JSON.parse(first.payloadJson).record.completedAt).toBe(at(111_000));
	});

	it.each(["completion", "receipt", "identity"])("rejects retry laundering through changed %s", change => {
		const value = fixture();
		const first = prepareWitnessedCompletion(value);
		value.control.recording = {state: "uncertain", originalPayloadSha256: first.payloadSha256, rowSha256: null};
		if (change === "completion") value.receipt.completionObserved = point(111_001);
		if (change === "receipt") {
			value.receipt.receiptId = "replacement-unit-receipt";
			value.control.terminal.receiptId = value.receipt.receiptId;
		}
		if (change === "identity") {
			const nextId = "8f13e575-c267-49cf-ac92-1286260d1db5";
			value.control.run.runId = nextId;
			value.receipt.runId = nextId;
			updateLegacy(value, "legacySummaryStdout", summary => { summary.operationalRunId = nextId; });
		}
		sealUnitWitness(value);
		expect(() => prepareWitnessedCompletion(value)).toThrow(/changed the original run/i);
	});

	it("does not convert preparation, a lost ACK, or a stale component-only record into operational success", () => {
		const value = fixture();
		const first = prepareWitnessedCompletion(value);
		value.control.recording = {state: "uncertain", originalPayloadSha256: first.payloadSha256, rowSha256: null};
		expect(() => validateWitnessedOperationalReadback({input: value, preparedPayloadJson: first.payloadJson, rowBytes: Buffer.alloc(0)})).toThrow(/unconfirmed/i);
		const row = observedRow(value, first);
		row.completed_at = at(95_000);
		row.details.drillCompletedAt = at(95_000);
		row.details.rtoMilliseconds = 95_000;
		value.control.recording.rowSha256 = hash(bytes(row));
		expect(() => validateWitnessedOperationalReadback({input: value, preparedPayloadJson: first.payloadJson, rowBytes: bytes(row)})).toThrow(/component-only ACK/i);
	});

	it("validates only exact original whole-record readback and cannot prepare a second success", () => {
		const value = fixture();
		const first = prepareWitnessedCompletion(value);
		const row = observedRow(value, first);
		value.control.checked = point(500_000);
		const readback = () => validateWitnessedOperationalReadback({input: value, preparedPayloadJson: first.payloadJson, rowBytes: bytes(row)});
		expect(readback()).toEqual({
			status: "independent-original-operational-row-matched",
			runId: RUN_ID,
			completedAt: at(111_000),
			rtoMilliseconds: 111_000,
			payloadSha256: first.payloadSha256,
		});
		expect(readback()).toEqual(readback());
		expect(() => prepareWitnessedCompletion(value)).toThrow(/already recorded/i);
		row.details = {drillCompletedAt: at(111_000)};
		value.control.recording.rowSha256 = hash(bytes(row));
		expect(readback).toThrow(/SAME complete original whole-run record/i);
	});

	it("rejects changed prepared bytes and unauthenticated or foreign readback bytes", () => {
		const value = fixture();
		const first = prepareWitnessedCompletion(value);
		const row = observedRow(value, first);
		expect(() => validateWitnessedOperationalReadback({input: value, preparedPayloadJson: `${first.payloadJson} `, rowBytes: bytes(row)})).toThrow(/original prepared bytes/i);
		row.id = "8f13e575-c267-49cf-ac92-1286260d1db5";
		expect(() => validateWitnessedOperationalReadback({input: value, preparedPayloadJson: first.payloadJson, rowBytes: bytes(row)})).toThrow(/independent operational readback/i);
		value.control.recording.rowSha256 = hash(bytes(row));
		expect(() => validateWitnessedOperationalReadback({input: value, preparedPayloadJson: first.payloadJson, rowBytes: bytes(row)})).toThrow(/SAME complete original/i);
	});
});
