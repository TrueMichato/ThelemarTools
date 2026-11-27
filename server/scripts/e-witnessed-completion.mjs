import crypto from "node:crypto";
import {isDeepStrictEqual} from "node:util";

const FOUR_HOURS_MS = 14_400_000;
const ONE_DAY_MS = 86_400_000;
const D_SOURCE = "4578c8671a7b05066fb9a19411cb8a31cdd753ef";
const D_LEDGER_SHA256 = "6149200af5c833099bf21bf240630e3722404c8bf15c2d5ed42af1fc156bbab6";
const D_BFF = "sha256:7dc84ccefba2d58f6f0dc8fc3a47551d0ba8bcd75f847b9742a90cb769aac231";
const D_STATIC = "sha256:6318106691636a821735b0b025478846d4fdce1827e5078ea4566dee6fdc3254";
const ENDPOINT_POLICY = "durable-evidence-boundary-before-terminal-receipt";
const ARTIFACT_NAMES = [
	"legacyEvidence", "legacySummaryStdout", "originalStateOutput", "predecessorOutput",
	"capEnforcementOutput", "executionLog", "durabilityOutput",
	"sourceManifest", "toolManifest", "imageManifest", "capPolicy",
];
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
const CLAIMS = {
	scope: "e-only-current-d-recovery",
	legacy: "structural-restore-and-authenticated-new-synthetic-fixtures",
	restoredAccountContinuity: "open",
	realProviderContinuity: "open",
	historicalCohortCompleteness: "unproven",
	nativeEquivalence: "not-claimed",
	mOrBQualification: "not-claimed",
};

function assert (condition, message) {
	if (!condition) throw new Error(message);
}

function exactKeys (value, keys, label) {
	assert(value && typeof value === "object" && !Array.isArray(value), `${label} must be an object.`);
	assert(isDeepStrictEqual(Object.keys(value).sort(), [...keys].sort()), `${label} contains missing or unsupported fields.`);
}

function identifier (value, label) {
	assert(typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{2,99}$/.test(value), `${label} is invalid.`);
}

function digest (value, label) {
	assert(typeof value === "string" && /^[0-9a-f]{64}$/.test(value), `${label} must be a SHA-256 digest.`);
}

function sha256 (bytes) {
	return crypto.createHash("sha256").update(bytes).digest("hex");
}

function timestamp (value, label) {
	assert(typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value), `${label} must be a millisecond UTC timestamp.`);
	const result = Date.parse(value);
	assert(Number.isFinite(result) && new Date(result).toISOString() === value, `${label} is invalid.`);
	return result;
}

function jsonBytes (bytes, label) {
	assert(Buffer.isBuffer(bytes) && bytes.length > 0, `${label} requires actual nonempty bytes.`);
	const text = bytes.toString("utf8");
	assert(Buffer.from(text, "utf8").equals(bytes), `${label} is not valid UTF-8.`);
	const value = JSON.parse(text);
	assert(value && typeof value === "object" && !Array.isArray(value), `${label} must contain a JSON object.`);
	return value;
}

function point (value, run, label) {
	exactKeys(value, ["at", "tickMs", "clockDomain"], label);
	assert(value.clockDomain === run.clockDomain, `${label} uses another clock domain.`);
	assert(Number.isSafeInteger(value.tickMs) && value.tickMs >= run.startedTickMs, `${label} has an unsafe or backward clock.`);
	const at = timestamp(value.at, `${label}.at`);
	assert(at - timestamp(run.startedAt, "run.startedAt") === value.tickMs - run.startedTickMs, `${label} has a discontinuous clock.`);
	return value.tickMs;
}

function buildPreparation ({receiptBytes, artifacts, control}) {
	// This argument is a trust boundary, not a document to extract from the candidate bundle.
	exactKeys(control, ["schemaVersion", "admission", "run", "attestor", "terminal", "checked", "recording"], "Independent control input");
	assert(control.schemaVersion === 2, "Unsupported independent control schema.");
	const {admission, run, attestor, terminal, recording} = control;
	exactKeys(admission, [
		"fingerprint", "methodFingerprint", "sourceFingerprint", "toolFingerprint",
		"imageFingerprint", "capPolicyFingerprint", "endpointPolicy", "validFrom", "validUntil", "recoveryTools",
	], "Admission");
	for (const name of ["fingerprint", "methodFingerprint", "sourceFingerprint", "toolFingerprint", "imageFingerprint", "capPolicyFingerprint"]) digest(admission[name], `Admission.${name}`);
	const {recoveryTools} = admission;
	exactKeys(recoveryTools, ["evidenceFinalizerSourceSha", "recoveryOperationsSourceSha", "recoveryOperationsImageId"], "Independently admitted recovery tools");
	for (const field of ["evidenceFinalizerSourceSha", "recoveryOperationsSourceSha"]) {
		assert(typeof recoveryTools[field] === "string" && /^[0-9a-f]{40}$/.test(recoveryTools[field]), `Admitted recovery tools ${field} must be an actual 40-hex source identity.`);
	}
	assert(recoveryTools.evidenceFinalizerSourceSha === recoveryTools.recoveryOperationsSourceSha, "Admitted finalizer/operations must bind the same actual recovery-tool source graph.");
	assert(typeof recoveryTools.recoveryOperationsImageId === "string" && /^sha256:[0-9a-f]{64}$/.test(recoveryTools.recoveryOperationsImageId), "Admitted recovery tool image ID is invalid.");
	assert(admission.endpointPolicy === ENDPOINT_POLICY, "Completion boundary requires an explicit external method admission; terminal-receipt durability is not included by this component.");
	exactKeys(run, ["runId", "drillId", "producerId", "clockDomain", "startedAt", "startedTickMs", "archiveCreatedAt", "archiveSha256"], "Original run");
	assert(typeof run.runId === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(run.runId), "Original run ID must be a stable UUID.");
	for (const name of ["drillId", "producerId", "clockDomain"]) identifier(run[name], `Original run.${name}`);
	assert(Number.isSafeInteger(run.startedTickMs) && run.startedTickMs >= 0, "Original run clock is unsafe.");
	const startMs = timestamp(run.startedAt, "Original run.startedAt");
	const archiveMs = timestamp(run.archiveCreatedAt, "Original backup creation");
	digest(run.archiveSha256, "Original archive digest");
	const rpoMilliseconds = startMs - archiveMs;
	assert(rpoMilliseconds >= 0 && rpoMilliseconds <= ONE_DAY_MS, "Original backup exceeds the 24-hour RPO or is in the future.");
	exactKeys(attestor, ["id", "controlPlaneId"], "Independent attestor");
	identifier(attestor.id, "Independent attestor ID");
	identifier(attestor.controlPlaneId, "Independent control plane ID");
	assert(attestor.id !== run.producerId && attestor.controlPlaneId !== run.producerId, "Candidate producer cannot serve as its own independent attestor/control plane.");
	exactKeys(terminal, ["receiptId", "sha256", "validUntil"], "Independently retrieved terminal binding");
	identifier(terminal.receiptId, "Terminal receipt ID");
	digest(terminal.sha256, "Independently retrieved terminal digest");
	assert(Buffer.isBuffer(receiptBytes) && sha256(receiptBytes) === terminal.sha256, "Terminal receipt does not match the independently retrieved binding.");
	const receipt = jsonBytes(receiptBytes, "Terminal receipt");
	exactKeys(receipt, [
		"schemaVersion", "kind", "receiptId", "runId", "drillId", "producerId", "clockDomain",
		"admissionFingerprint", "methodFingerprint", "sourceFingerprint", "toolFingerprint",
		"imageFingerprint", "capPolicyFingerprint", "endpointPolicy", "attestorId", "controlPlaneId",
		"started", "archiveCreatedAt", "archiveSha256", "legacyValidated",
		"phases", "artifacts", "completionObserved", "issued", "claims", "recoveryTools",
	], "Terminal receipt");
	assert(receipt.schemaVersion === 2 && receipt.kind === "e-witnessed-whole-run-completion", "A component receipt is not a whole-run terminal receipt.");
	for (const name of ["runId", "drillId", "producerId", "clockDomain", "archiveCreatedAt", "archiveSha256"]) assert(receipt[name] === run[name], `Terminal receipt identifies another original run: ${name}.`);
	for (const name of ["methodFingerprint", "sourceFingerprint", "toolFingerprint", "imageFingerprint", "capPolicyFingerprint", "endpointPolicy"]) assert(receipt[name] === admission[name], `Terminal receipt has unadmitted ${name}.`);
	assert(receipt.admissionFingerprint === admission.fingerprint, "Terminal receipt has an unadmitted fingerprint.");
	assert(isDeepStrictEqual(receipt.recoveryTools, recoveryTools), "Terminal receipt recovery tools are not independently admitted.");
	assert(receipt.receiptId === terminal.receiptId && receipt.attestorId === attestor.id && receipt.controlPlaneId === attestor.controlPlaneId, "Terminal receipt has another attestor/control-plane binding.");
	assert(isDeepStrictEqual(receipt.claims, CLAIMS), "Terminal receipt dilutes or broadens the permitted claims.");
	assert(point(receipt.started, run, "Receipt start") === run.startedTickMs, "Receipt reset the original run clock.");
	const checkedTick = point(control.checked, run, "Current trusted observation");
	const completeTick = point(receipt.completionObserved, run, "Whole-run completion");
	const issuedTick = point(receipt.issued, run, "Terminal issuance");
	assert(issuedTick > completeTick && checkedTick >= issuedTick, "Terminal receipt is future-dated or precedes observed completion.");
	const checkedMs = timestamp(control.checked.at, "Current trusted observation.at");
	assert(checkedMs <= timestamp(terminal.validUntil, "Terminal validity"), "Terminal receipt is stale for this control observation.");
	assert(timestamp(admission.validFrom, "Admission.validFrom") <= startMs
		&& timestamp(admission.validUntil, "Admission.validUntil") >= timestamp(receipt.issued.at, "Terminal issuance.at"), "Original run or terminal issuance is outside independent admission.");
	const rtoMilliseconds = completeTick - run.startedTickMs;
	assert(rtoMilliseconds <= FOUR_HOURS_MS, "Whole run exceeds the continuous four-hour RTO, regardless of earlier component completion.");

	exactKeys(artifacts, ARTIFACT_NAMES, "Actual artifact bytes");
	exactKeys(receipt.artifacts, ARTIFACT_NAMES, "Terminal artifact manifest");
	for (const name of ARTIFACT_NAMES) {
		digest(receipt.artifacts[name], `Artifact ${name}`);
		assert(Buffer.isBuffer(artifacts[name]) && artifacts[name].length > 0 && sha256(artifacts[name]) === receipt.artifacts[name], `Actual artifact bytes do not match: ${name}.`);
	}
	for (const [name, fingerprint] of [
		["sourceManifest", admission.sourceFingerprint],
		["toolManifest", admission.toolFingerprint],
		["imageManifest", admission.imageFingerprint],
		["capPolicy", admission.capPolicyFingerprint],
	]) assert(receipt.artifacts[name] === fingerprint, `Actual ${name} is not independently admitted.`);
	assert(Array.isArray(receipt.phases) && receipt.phases.length === PHASES.length, "Complete admitted phase graph is required.");
	let previousEnd = run.startedTickMs;
	for (let index = 0; index < PHASES.length; ++index) {
		const phase = receipt.phases[index];
		const [id, outcomes] = PHASES[index];
		exactKeys(phase, ["id", "status", "started", "completed", "outcomes"], `Phase ${id}`);
		assert(phase.id === id && phase.status === "succeeded", `Required phase failed, skipped or changed: ${id}.`);
		exactKeys(phase.outcomes, outcomes, `Phase ${id} outcomes`);
		for (const outcome of outcomes) assert(phase.outcomes[outcome] === "observed-satisfied", `Required independent observation is incomplete: ${id}.${outcome}.`);
		const begin = point(phase.started, run, `Phase ${id} start`);
		const end = point(phase.completed, run, `Phase ${id} end`);
		assert(begin >= previousEnd && end > begin, `Phase ${id} has a backward, empty or overlapping interval.`);
		if (!index) assert(begin === run.startedTickMs, "Archive access is not bound to the original clock start.");
		previousEnd = end;
	}
	assert(completeTick > previousEnd, "Whole-run end must be observed after durable output is actually complete.");
	const validationTick = point(receipt.legacyValidated, run, "Legacy component validation");
	const finalizer = receipt.phases[9];
	assert(validationTick >= finalizer.started.tickMs && validationTick < finalizer.completed.tickMs, "Component validation must precede finished finalizer output capture.");

	// Existing original-state/probe/legacy validators remain external, required inputs.
	const evidence = jsonBytes(artifacts.legacyEvidence, "Legacy component evidence");
	const summary = jsonBytes(artifacts.legacySummaryStdout, "Immutable legacy summary stdout");
	assert(summary.status === "private-evidence-finalized" && summary.operationalRunId === run.runId && summary.drillId === run.drillId, "Legacy component is not bound to the same original run.");
	assert(summary.evidenceSha256 === receipt.artifacts.legacyEvidence, "Immutable legacy summary binds another evidence file.");
	for (const [name, expected] of [
		["drillId", run.drillId], ["startedAt", run.startedAt],
		["archiveCreatedAt", run.archiveCreatedAt], ["archiveSha256", run.archiveSha256],
	]) assert(evidence[name] === expected, `Legacy evidence identifies another original ${name}.`);
	assert(summary.startedAt === run.startedAt && summary.completedAt === receipt.legacyValidated.at, "Legacy component timestamp was relabeled as whole-run completion.");
	assert(summary.rpoSeconds === Math.ceil(rpoMilliseconds / 1000)
		&& summary.rtoSeconds === Math.ceil((validationTick - run.startedTickMs) / 1000), "Legacy component metrics do not match its own interval.");
	for (const component of [evidence, summary]) {
		assert(component.releaseSourceSha === D_SOURCE && component.protocolVersion === 5 && component.requiredMigrationVersion === "0009", "Legacy component is not exact D/5/0009; M/B/upgrade qualification is forbidden.");
		assert(component.migrationLedgerSha256 === D_LEDGER_SHA256, "Legacy component migration ledger is not exact source-derived D/0009.");
		assert(component.evidenceFinalizerSourceSha === recoveryTools.evidenceFinalizerSourceSha
			&& component.recoveryOperationsSourceSha === recoveryTools.recoveryOperationsSourceSha, "Legacy finalizer/operations source is not independently admitted.");
		assert(component.images?.bff === D_BFF && component.images?.static === D_STATIC, "Legacy component has another D image pairing.");
		assert(component.evidenceFinalizerImageId === recoveryTools.recoveryOperationsImageId
			&& component.images?.recoveryOperations === recoveryTools.recoveryOperationsImageId, "Legacy recovery tool image is not independently admitted.");
	}
	assert(evidence.images?.recoveryOperationsSourceSha === recoveryTools.recoveryOperationsSourceSha, "Legacy operations image source is not independently admitted.");
	assert(summary.claim === CLAIMS.legacy && summary.restoredAccountContinuity === "open" && summary.realProviderContinuity === "open"
		&& evidence.restoredAccountContinuity === false && evidence.realProviderContinuity === false, "Legacy continuity claims must remain open.");
	for (const [field, expected] of [
		["restoreCompletedAt", receipt.phases[0].completed.at],
		["fixtureStartedAt", receipt.phases[3].started.at],
		["workflowsCompletedAt", receipt.phases[3].completed.at],
		["testServicesStoppedAt", receipt.phases[4].completed.at],
		["exactReleaseReturnedAt", receipt.phases[6].completed.at],
		["cleanupCompletedAt", receipt.phases[8].completed.at],
	]) assert(evidence[field] === expected && summary[field] === expected, `Legacy component and whole-run phase disagree: ${field}.`);
	for (const name of ["bff", "static", "testHarness", "edge", "recoveryOperations"]) {
		assert(typeof evidence.images[name] === "string" && /^sha256:[0-9a-f]{64}$/.test(evidence.images[name])
			&& evidence.images[name] === summary.images[name], `Legacy evidence and summary image binding disagree: ${name}.`);
	}

	const payload = {
		schemaVersion: 2,
		kind: "e-witnessed-operational-record-preparation",
		recordingState: "prepared-not-recorded",
		integrationState: "requires-reviewed-adapter-and-independent-record-readback",
		record: {
			runId: run.runId,
			jobType: "restore_drill",
			status: "succeeded",
			startedAt: run.startedAt,
			completedAt: receipt.completionObserved.at,
			maxDurationMs: FOUR_HOURS_MS,
			details: {
				recordSchema: "e-witnessed-whole-run-v2",
				drillId: run.drillId,
				producerId: run.producerId,
				admissionFingerprint: admission.fingerprint,
				methodFingerprint: admission.methodFingerprint,
				sourceFingerprint: admission.sourceFingerprint,
				toolFingerprint: admission.toolFingerprint,
				imageFingerprint: admission.imageFingerprint,
				capPolicyFingerprint: admission.capPolicyFingerprint,
				recoveryTools: {...recoveryTools},
				migrationLedgerSha256: D_LEDGER_SHA256,
				attestorId: attestor.id,
				controlPlaneId: attestor.controlPlaneId,
				clockDomain: run.clockDomain,
				endpointPolicy: ENDPOINT_POLICY,
				archiveCreatedAt: run.archiveCreatedAt,
				archiveSha256: run.archiveSha256,
				legacyComponentCompletedAt: summary.completedAt,
				legacyComponentRtoSeconds: summary.rtoSeconds,
				durableEvidenceCompletedAt: receipt.phases[10].completed.at,
				drillCompletedAt: receipt.completionObserved.at,
				terminalReceiptId: receipt.receiptId,
				terminalReceiptSha256: terminal.sha256,
				terminalIssuedAt: receipt.issued.at,
				rpoMilliseconds,
				rpoSeconds: Math.ceil(rpoMilliseconds / 1000),
				rtoMilliseconds,
				rtoSeconds: Math.ceil(rtoMilliseconds / 1000),
				artifactSha256: Object.fromEntries(ARTIFACT_NAMES.map(name => [name, receipt.artifacts[name]])),
				claims: {...CLAIMS},
			},
		},
	};
	const payloadJson = `${JSON.stringify(payload, null, 2)}\n`;
	const payloadSha256 = sha256(payloadJson);
	exactKeys(recording, ["state", "originalPayloadSha256", "rowSha256"], "Trusted original recording state");
	assert(["new", "uncertain", "recorded"].includes(recording.state), "Unknown original recording state.");
	if (recording.state === "new") {
		assert(recording.originalPayloadSha256 === null && recording.rowSha256 === null, "A new record cannot discard an original recording identity.");
	} else {
		digest(recording.originalPayloadSha256, "Original prepared payload digest");
		assert(recording.originalPayloadSha256 === payloadSha256, "Retry/readback changed the original run, receipt, timestamps or payload.");
		if (recording.state === "recorded") digest(recording.rowSha256, "Independently read original row digest");
		else assert(recording.rowSha256 === null, "Uncertain recording cannot claim a confirmed row.");
	}
	return {payload, payloadJson, payloadSha256};
}

export function prepareWitnessedCompletion (input) {
	const result = buildPreparation(input);
	assert(input.control.recording.state !== "recorded", "Original run is already recorded; do not prepare a second successful restore.");
	return {payloadJson: result.payloadJson, payloadSha256: result.payloadSha256};
}

export function validateWitnessedOperationalReadback ({input, preparedPayloadJson, rowBytes}) {
	const result = buildPreparation(input);
	assert(input.control.recording.state === "recorded", "Operational recording is unconfirmed; preparation or a lost ACK is not success.");
	assert(preparedPayloadJson === result.payloadJson, "Readback does not use the original prepared bytes.");
	assert(Buffer.isBuffer(rowBytes) && sha256(rowBytes) === input.control.recording.rowSha256, "Row bytes do not match independent operational readback.");
	const row = jsonBytes(rowBytes, "Original operational row");
	exactKeys(row, ["id", "job_type", "status", "started_at", "completed_at", "details"], "Original operational row");
	const {record} = result.payload;
	assert(row.id === record.runId && row.job_type === record.jobType && row.status === record.status
		&& row.started_at === record.startedAt && row.completed_at === record.completedAt
		&& isDeepStrictEqual(row.details, record.details), "Operational row is not the SAME complete original whole-run record; a component-only ACK is insufficient.");
	return {
		status: "independent-original-operational-row-matched",
		runId: record.runId,
		completedAt: record.completedAt,
		rtoMilliseconds: record.details.rtoMilliseconds,
		payloadSha256: result.payloadSha256,
	};
}
