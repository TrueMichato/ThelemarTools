// SOURCE ONLY / UNRUN. Filesystem/SQL faults and issuer/DB responses are unit fixtures.
import {afterEach, describe, expect, it, jest} from "@jest/globals";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {recordWitnessedRun} from "../../server/scripts/e-witnessed-recording.mjs";
import {executeRecordingJob, normalizeOperationalRow, createRecordingTransport, RecordingIoError} from "../../server/scripts/recording-transport.mjs";
import {makeUnitFixture, postgresRow, encoded, hash, RUN_ID, UNIT_RECOVERY_TOOLS} from "./recording-unit-fixture.mjs";

const fixtures = [];
const fixture = () => {
	const value = makeUnitFixture();
	fixtures.push(value);
	return value;
};
const leaf = (value, name) => path.join(value.registryPath, `trace-${value.traceId}.${name}.json`);
const read = filename => fs.readFileSync(filename);
const json = filename => JSON.parse(read(filename).toString("utf8"));

const observeRegistryDescriptors = (value, failedCloses = []) => {
	const open = fs.openSync;
	const close = fs.closeSync;
	const descriptors = {};
	const closed = [];
	jest.spyOn(fs, "openSync").mockImplementation((filename, ...args) => {
		const fd = open(filename, ...args);
		if (filename === value.registryPath) descriptors.directory = fd;
		if (filename === leaf(value, "lock")) descriptors.lock = fd;
		return fd;
	});
	jest.spyOn(fs, "closeSync").mockImplementation(fd => {
		const owned = Object.keys(descriptors).find(name => descriptors[name] === fd);
		if (owned) closed.push(owned);
		const result = close(fd);
		if (owned && failedCloses.includes(owned)) throw new Error("UNIT_SECRET_CLOSE_DETAILS");
		return result;
	});
	return {descriptors, closed};
};

afterEach(() => {
	jest.restoreAllMocks();
	for (const value of fixtures.splice(0)) fs.rmSync(value.root, {recursive: true, force: true});
});

describe("bounded one-shot recording integration SOURCE contract (UNRUN)", () => {
	it("canonicalizes its owned fixture under a symlink-spelled temp root without relaxing recording custody", async () => {
		const sentinel = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "e-recording-temp-root-")));
		const target = path.join(sentinel, "target");
		const alias = path.join(sentinel, "alias");
		let tempProvider;
		try {
			fs.mkdirSync(target, {mode: 0o700});
			fs.symlinkSync(target, alias, "dir");
			tempProvider = jest.spyOn(os, "tmpdir").mockReturnValue(alias);
			expect(os.tmpdir()).toBe(alias);
			tempProvider.mockClear();
			const value = fixture();
			expect(tempProvider).toHaveBeenCalledTimes(1);
			tempProvider.mockRestore();
			const aliasedRegistry = path.join(alias, path.basename(value.root), "registry");
			await expect(recordWitnessedRun({...value, registryPath: aliasedRegistry}))
				.rejects.toMatchObject({code: "REGISTRY_PATH_INVALID"});
			expect(value.database.readCalls).toHaveLength(0);
			expect(value.database.writeCalls).toHaveLength(0);

			const result = await recordWitnessedRun(value);
			expect(result).toMatchObject({
				status: "independent-original-operational-row-matched",
				runId: RUN_ID,
				completedAt: "2026-10-28T00:01:51.000Z",
			});
			expect(path.dirname(value.root)).toBe(target);
			expect(value.root).toBe(fs.realpathSync(value.root));
			expect(value.registryPath).toBe(fs.realpathSync(value.registryPath));
			expect(value.database.readCalls).toHaveLength(2);
			expect(value.database.writeCalls).toHaveLength(1);
			expect(fs.existsSync(leaf(value, "confirmed"))).toBe(true);
		} finally {
			tempProvider?.mockRestore();
			fs.rmSync(sentinel, {recursive: true, force: true});
		}
	});

	it("durably binds exact original UUID/payload/receipt before the actual writer boundary", async () => {
		const value = fixture();
		const originalFactory = value.transportFactory;
		const fsync = jest.spyOn(fs, "fsyncSync");
		value.transportFactory = () => {
			const transport = originalFactory();
			return {...transport,
				write: record => {
					const payload = read(leaf(value, "payload"));
					const binding = json(leaf(value, "binding"));
					expect(binding).toEqual({
						schemaVersion: 2,
						traceId: value.traceId,
						runId: RUN_ID,
						payloadSha256: hash(payload),
						terminalSha256: hash(read(value.inputPaths.receipt)),
						legacySummarySha256: hash(read(value.inputPaths.legacySummaryStdout)),
						admissionFingerprint: value.control.admission.fingerprint,
						databaseTargetFingerprint: "d".repeat(64),
					});
					expect(read(path.join(value.registryPath, `run-${RUN_ID}.binding.json`))).toEqual(encoded(binding));
					expect(json(leaf(value, "intent"))).toEqual({schemaVersion: 2, bindingSha256: hash(encoded(binding)), payloadSha256: hash(payload)});
					expect(fsync.mock.calls.length).toBeGreaterThanOrEqual(10);
					expect(record).toEqual(JSON.parse(payload.toString("utf8")).record);
					expect(record).toMatchObject({
						runId: RUN_ID,
						startedAt: "2026-10-28T00:00:00.000Z",
						completedAt: "2026-10-28T00:01:51.000Z",
						maxDurationMs: 14_400_000,
						details: {
							recordSchema: "e-witnessed-whole-run-v2",
							recoveryTools: UNIT_RECOVERY_TOOLS,
							migrationLedgerSha256: "6149200af5c833099bf21bf240630e3722404c8bf15c2d5ed42af1fc156bbab6",
							legacyComponentCompletedAt: "2026-10-28T00:01:35.000Z",
							rtoMilliseconds: 111_000,
						},
					});
					return transport.write(record);
				}};
		};
		const result = await recordWitnessedRun(value);
		expect(result).toEqual({
			status: "independent-original-operational-row-matched",
			runId: RUN_ID,
			completedAt: "2026-10-28T00:01:51.000Z",
			rtoMilliseconds: 111_000,
			payloadSha256: hash(read(leaf(value, "payload"))),
		});
		expect(value.database.writeCalls).toHaveLength(1);
		expect(value.database.readCalls).toHaveLength(2);
		expect(fs.existsSync(leaf(value, "confirmed"))).toBe(true);
		expect(fs.existsSync(leaf(value, "lock"))).toBe(false);
		for (const filename of fs.readdirSync(value.registryPath)) {
			expect(fs.statSync(path.join(value.registryPath, filename)).mode & 0o777).toBe(0o600);
		}
	});

	it("observes a previously confirmed original row again without another write or later completion", async () => {
		const value = fixture();
		const first = await recordWitnessedRun(value);
		const bytes = read(leaf(value, "payload"));
		const second = await recordWitnessedRun(value);
		expect(second).toEqual(first);
		expect(read(leaf(value, "payload"))).toEqual(bytes);
		expect(value.database.writeCalls).toHaveLength(1);
	});

	it.each(["missing-admission", "unadmitted-source", "unadmitted-image", "wrong-ledger"])("rejects joined %s tool inputs before any journal payload or writer", async change => {
		const value = fixture();
		if (change === "missing-admission") delete value.control.admission.recoveryTools;
		else {
			for (const name of ["legacyEvidence", "legacySummaryStdout"]) {
				const component = JSON.parse(value.artifacts[name].toString("utf8"));
				if (change === "unadmitted-source") {
					component.evidenceFinalizerSourceSha = "7".repeat(40);
					component.recoveryOperationsSourceSha = "7".repeat(40);
					if (name === "legacyEvidence") component.images.recoveryOperationsSourceSha = "7".repeat(40);
				}
				if (change === "unadmitted-image") {
					component.evidenceFinalizerImageId = `sha256:${"8".repeat(64)}`;
					component.images.recoveryOperations = component.evidenceFinalizerImageId;
				}
				if (change === "wrong-ledger") component.migrationLedgerSha256 = "336970aa629b4dbbdfe5bc001068d05a5a2b6e6fea8d5ba78c54bba1d0e3a747";
				value.artifacts[name] = encoded(component);
			}
			const summary = JSON.parse(value.artifacts.legacySummaryStdout.toString("utf8"));
			summary.evidenceSha256 = hash(value.artifacts.legacyEvidence);
			value.artifacts.legacySummaryStdout = encoded(summary);
			value.seal();
		}
		await expect(recordWitnessedRun(value)).rejects.toMatchObject({code: "COMPLETION_INPUT_REJECTED"});
		expect(value.database.writeCalls).toHaveLength(0);
		expect(fs.existsSync(leaf(value, "payload"))).toBe(false);
	});

	it("preserves original format2 payload/UUID/receipt on a later independently admitted tool-profile change", async () => {
		const value = fixture();
		value.database.commit = false;
		await expect(recordWitnessedRun(value)).rejects.toMatchObject({code: "OPERATIONAL_RECORD_UNCERTAIN"});
		const originalPayload = read(leaf(value, "payload"));
		const tools = {
			evidenceFinalizerSourceSha: "7".repeat(40),
			recoveryOperationsSourceSha: "7".repeat(40),
			recoveryOperationsImageId: `sha256:${"9".repeat(64)}`,
		};
		value.control.admission.recoveryTools = {...tools};
		value.control.admission.fingerprint = "e".repeat(64);
		value.receipt.recoveryTools = {...tools};
		value.receipt.admissionFingerprint = value.control.admission.fingerprint;
		for (const name of ["legacyEvidence", "legacySummaryStdout"]) {
			const component = JSON.parse(value.artifacts[name].toString("utf8"));
			component.evidenceFinalizerSourceSha = tools.evidenceFinalizerSourceSha;
			component.recoveryOperationsSourceSha = tools.recoveryOperationsSourceSha;
			component.evidenceFinalizerImageId = tools.recoveryOperationsImageId;
			component.images.recoveryOperations = tools.recoveryOperationsImageId;
			if (name === "legacyEvidence") component.images.recoveryOperationsSourceSha = tools.recoveryOperationsSourceSha;
			value.artifacts[name] = encoded(component);
		}
		const summary = JSON.parse(value.artifacts.legacySummaryStdout.toString("utf8"));
		summary.evidenceSha256 = hash(value.artifacts.legacyEvidence);
		value.artifacts.legacySummaryStdout = encoded(summary);
		for (const name of ["sourceManifest", "toolManifest", "imageManifest"]) value.artifacts[name] = encoded({unitFixtureOnly: true, recoveryTools: {...tools}});
		value.seal();
		await expect(recordWitnessedRun(value)).rejects.toMatchObject({code: "COMPLETION_INPUT_REJECTED"});
		expect(read(leaf(value, "payload"))).toEqual(originalPayload);
		expect(json(leaf(value, "binding")).runId).toBe(RUN_ID);
		expect(value.database.writeCalls).toHaveLength(1);
	});

	it("requires full recorded tool-profile details on confirmed readback, not merely original UUID/end", async () => {
		const value = fixture();
		await recordWitnessedRun(value);
		value.database.row.details.recoveryTools.recoveryOperationsSourceSha = "7".repeat(40);
		await expect(recordWitnessedRun(value)).rejects.toMatchObject({code: "ORIGINAL_ROW_CONFLICT"});
		expect(value.database.writeCalls).toHaveLength(1);
	});

	it("confirms a committed row after a lost writer ACK, not from its two-field response", async () => {
		const value = fixture();
		value.database.outcome = "writer-uncertain";
		const result = await recordWitnessedRun(value);
		expect(result.runId).toBe(RUN_ID);
		expect(value.database.readCalls).toHaveLength(2);
		expect(value.database.writeCalls).toHaveLength(1);
	});

	it("retains durable uncertainty and retries with exactly the original bytes/identity after no observed commit", async () => {
		const value = fixture();
		value.database.commit = false;
		value.database.outcome = "writer-uncertain";
		await expect(recordWitnessedRun(value)).rejects.toMatchObject({code: "OPERATIONAL_RECORD_UNCERTAIN"});
		const payload = read(leaf(value, "payload"));
		const binding = read(leaf(value, "binding"));
		expect(fs.existsSync(leaf(value, "intent"))).toBe(true);
		expect(fs.existsSync(leaf(value, "confirmed"))).toBe(false);
		value.database.commit = true;
		await recordWitnessedRun(value);
		expect(read(leaf(value, "payload"))).toEqual(payload);
		expect(read(leaf(value, "binding"))).toEqual(binding);
		expect(value.database.writeCalls).toHaveLength(2);
		expect(value.database.writeCalls[1]).toEqual(value.database.writeCalls[0]);
	});

	it("readbacks an uncertain but subsequently committed original row without repeating the writer", async () => {
		const value = fixture();
		value.database.commit = false;
		await expect(recordWitnessedRun(value)).rejects.toMatchObject({code: "OPERATIONAL_RECORD_UNCERTAIN"});
		value.database.row = postgresRow(value.database.writeCalls[0]);
		const result = await recordWitnessedRun(value);
		expect(result.completedAt).toBe(value.database.writeCalls[0].completedAt);
		expect(value.database.writeCalls).toHaveLength(1);
	});

	it.each(["component", "incomplete-details", "wrong-time", "submillisecond", "numeric-jsonb-conflict"])("never replaces a pre-existing %s row or mints another successful identity", async kind => {
		const value = fixture();
		value.database.commit = false;
		await expect(recordWitnessedRun(value)).rejects.toMatchObject({code: "OPERATIONAL_RECORD_UNCERTAIN"});
		const record = value.database.writeCalls[0];
		value.database.row = postgresRow(record);
		if (kind === "component") value.database.row.completed_at = "2026-10-28T00:01:35.000000Z";
		if (kind === "incomplete-details") value.database.row.details = {drillCompletedAt: record.completedAt};
		if (kind === "wrong-time") value.database.row.completed_at = "2026-10-28T00:01:51.001000Z";
		if (kind === "submillisecond") value.database.row.completed_at = "2026-10-28T00:01:51.000001Z";
		if (kind === "numeric-jsonb-conflict") {
			value.transportFactory = () => ({
				read: () => ({kind: "readback", row: value.database.row, detailsMatch: false}),
				write: () => { throw new Error("must not write"); },
			});
		}
		await expect(recordWitnessedRun(value)).rejects.toBeInstanceOf(Error);
		expect(value.database.writeCalls).toHaveLength(1);
		expect(fs.existsSync(leaf(value, "confirmed"))).toBe(false);
		expect(json(leaf(value, "binding")).runId).toBe(RUN_ID);
	});

	it("does not rewrite a confirmed original row that disappears from real readback", async () => {
		const value = fixture();
		await recordWitnessedRun(value);
		value.database.row = null;
		await expect(recordWitnessedRun(value)).rejects.toMatchObject({code: "CONFIRMED_ORIGINAL_ROW_MISSING"});
		expect(value.database.writeCalls).toHaveLength(1);
	});

	it("rejects a producer new-state assertion and a different independently authorized registry", async () => {
		const value = fixture();
		const acquire = value.acquireTrustedContext;
		value.acquireTrustedContext = async request => {
			const context = JSON.parse((await acquire(request)).toString("utf8"));
			context.control.recording = {state: "new", originalPayloadSha256: null, rowSha256: null};
			return encoded(context);
		};
		await expect(recordWitnessedRun(value)).rejects.toMatchObject({code: "CONTROL_MUST_NOT_SUPPLY_RECORDING_STATE"});
		value.acquireTrustedContext = async request => {
			const context = JSON.parse((await acquire(request)).toString("utf8"));
			context.registry.inode = "different-registry";
			return encoded(context);
		};
		await expect(recordWitnessedRun(value)).rejects.toMatchObject({code: "REGISTRY_NOT_INDEPENDENTLY_AUTHORIZED"});
		expect(value.database.writeCalls).toHaveLength(0);
	});

	it("fails closed without independent acquisition and never logs an acquirer's secret error text", async () => {
		const value = fixture();
		await expect(recordWitnessedRun({...value, acquireTrustedContext: undefined})).rejects.toMatchObject({code: "INDEPENDENT_ACQUISITION_REQUIRED"});
		await expect(recordWitnessedRun({...value, acquireTrustedContext: () => { throw new Error("UNIT_SECRET_NOT_FOR_LOGS"); }}))
			.rejects.toMatchObject({message: "REGISTRY_OR_ACQUISITION_FAILED_CUSTODY_UNRESOLVED"});
		expect(fs.existsSync(leaf(value, "lock"))).toBe(true);
		expect(value.database.writeCalls).toHaveLength(0);
	});

	it("does not steal a stale-looking lock using its PID or filename", async () => {
		const value = fixture();
		fs.writeFileSync(leaf(value, "lock"), encoded({informationalPid: -99999}), {mode: 0o600});
		await expect(recordWitnessedRun(value)).rejects.toMatchObject({code: "REGISTRY_LOCK_EXISTS_NO_TAKEOVER"});
		expect(json(leaf(value, "lock"))).toEqual({informationalPid: -99999});
		expect(value.database.writeCalls).toHaveLength(0);
	});

	it("preserves the original primary failure when owned cleanup succeeds and closes both descriptors once", async () => {
		const value = fixture();
		const {closed} = observeRegistryDescriptors(value);
		const primary = new RecordingIoError("READBACK_QUERY_FAILED");
		value.transportFactory = () => ({
			read: () => { throw primary; },
			write: () => { throw new Error("must not write"); },
		});
		await expect(recordWitnessedRun(value)).rejects.toBe(primary);
		expect(closed).toEqual(["lock", "directory"]);
		expect(fs.existsSync(leaf(value, "lock"))).toBe(false);
		expect(value.database.writeCalls).toHaveLength(0);
	});

	it("retains the primary, release and both close failures without leaking raw cleanup errors or reporting success", async () => {
		const value = fixture();
		const {closed} = observeRegistryDescriptors(value, ["lock", "directory"]);
		const unlink = fs.unlinkSync;
		jest.spyOn(fs, "unlinkSync").mockImplementation(filename => {
			if (filename === leaf(value, "lock")) throw new Error("UNIT_SECRET_UNLINK_DETAILS");
			return unlink(filename);
		});
		const error = await recordWitnessedRun({...value, acquireTrustedContext: undefined}).catch(failure => failure);
		expect(error).toBeInstanceOf(RecordingIoError);
		expect(error).toMatchObject({code: "OWNED_LOCK_RELEASE_FAILED", custodyUnresolved: true});
		expect(error.cause).toBeInstanceOf(AggregateError);
		expect(error.cause.errors.map(failure => failure.code)).toEqual([
			"INDEPENDENT_ACQUISITION_REQUIRED", "OWNED_LOCK_RELEASE_FAILED",
			"LOCK_FD_CLOSE_FAILED", "REGISTRY_DIRECTORY_FD_CLOSE_FAILED",
		]);
		expect(error.cause.errors.every(failure => failure instanceof RecordingIoError && failure.message === failure.code)).toBe(true);
		expect(closed).toEqual(["lock", "directory"]);
		expect(fs.existsSync(leaf(value, "lock"))).toBe(true);
		expect(value.database.readCalls).toHaveLength(0);
		expect(value.database.writeCalls).toHaveLength(0);
	});

	it.each(["release", "release-custody", "release-sync", "lock-close", "directory-close", "both-closes"])("never returns a confirmed result after %s cleanup failure", async fault => {
		const value = fixture();
		const failedCloses = fault === "both-closes" ? ["lock", "directory"]
			: fault === "lock-close" ? ["lock"] : fault === "directory-close" ? ["directory"] : [];
		const {descriptors, closed} = observeRegistryDescriptors(value, failedCloses);
		if (fault === "release") {
			const unlink = fs.unlinkSync;
			jest.spyOn(fs, "unlinkSync").mockImplementation(filename => {
				if (filename === leaf(value, "lock")) throw new Error("UNIT_SECRET_UNLINK_DETAILS");
				return unlink(filename);
			});
		}
		if (fault === "release-custody") {
			const lstat = fs.lstatSync;
			jest.spyOn(fs, "lstatSync").mockImplementation(filename => {
				const actual = lstat(filename);
				if (filename === leaf(value, "lock") && fs.existsSync(leaf(value, "confirmed"))) {
					return {...actual, ino: actual.ino + 1};
				}
				return actual;
			});
		}
		if (fault === "release-sync") {
			const fsync = fs.fsyncSync;
			jest.spyOn(fs, "fsyncSync").mockImplementation(fd => {
				if (fd === descriptors.directory && fs.existsSync(leaf(value, "confirmed"))
					&& !fs.existsSync(leaf(value, "lock"))) throw new Error("UNIT_SECRET_SYNC_DETAILS");
				return fsync(fd);
			});
		}
		const error = await recordWitnessedRun(value).catch(failure => failure);
		expect(error).toBeInstanceOf(RecordingIoError);
		expect(error).toMatchObject({code: "OWNED_LOCK_RELEASE_FAILED", custodyUnresolved: true});
		expect(error.cause.errors.map(failure => failure.code)).toEqual(fault.startsWith("release")
			? [fault === "release-custody" ? "LOCK_RELEASE_CUSTODY_CHANGED" : "OWNED_LOCK_RELEASE_FAILED"]
			: failedCloses.map(name => name === "lock" ? "LOCK_FD_CLOSE_FAILED" : "REGISTRY_DIRECTORY_FD_CLOSE_FAILED"));
		expect(closed).toEqual(["lock", "directory"]);
		expect(value.database.readCalls).toHaveLength(2);
		expect(value.database.writeCalls).toHaveLength(1);
		expect(value.database.row.id).toBe(RUN_ID);
		expect(value.database.row.completed_at).toBe("2026-10-28T00:01:51.000000Z");
		expect(fs.existsSync(leaf(value, "confirmed"))).toBe(true);
		expect(fs.existsSync(leaf(value, "lock"))).toBe(fault === "release" || fault === "release-custody");
	});

	it.each(["directory-stat", "directory-identity", "lock-stat"])("closes acquired descriptors after %s failure without removing an unverified lock", async fault => {
		const value = fixture();
		const {descriptors, closed} = observeRegistryDescriptors(value);
		const fstat = fs.fstatSync;
		jest.spyOn(fs, "fstatSync").mockImplementation(fd => {
			if (fault.startsWith("directory") && fd === descriptors.directory) {
				if (fault === "directory-stat") throw new Error("UNIT_SECRET_STAT_DETAILS");
				const actual = fstat(fd);
				return {...actual, ino: actual.ino + 1};
			}
			if (fault === "lock-stat" && fd === descriptors.lock) throw new Error("UNIT_SECRET_STAT_DETAILS");
			return fstat(fd);
		});
		await expect(recordWitnessedRun(value)).rejects.toMatchObject({
			code: fault === "directory-identity" ? "REGISTRY_DIRECTORY_CHANGED" : "REGISTRY_OR_ACQUISITION_FAILED_CUSTODY_UNRESOLVED",
		});
		expect(closed).toEqual(fault === "lock-stat" ? ["lock", "directory"] : ["directory"]);
		expect(fs.existsSync(leaf(value, "lock"))).toBe(fault === "lock-stat");
		expect(value.database.readCalls).toHaveLength(0);
		expect(value.database.writeCalls).toHaveLength(0);
	});

	it("preserves unresolved writer custody and its primary failure while independently closing both descriptors", async () => {
		const value = fixture();
		const {closed} = observeRegistryDescriptors(value, ["lock", "directory"]);
		const primary = new RecordingIoError("WORKER_CUSTODY_UNRESOLVED", true);
		value.transportFactory = () => ({
			read: () => ({kind: "readback", row: null, detailsMatch: null}),
			write: () => { throw primary; },
		});
		const error = await recordWitnessedRun(value).catch(failure => failure);
		expect(error).toBeInstanceOf(RecordingIoError);
		expect(error).toMatchObject({code: "OWNED_LOCK_RELEASE_FAILED", custodyUnresolved: true});
		expect(error.cause.errors[0]).toBe(primary);
		expect(error.cause.errors.slice(1).map(failure => failure.code)).toEqual([
			"LOCK_FD_CLOSE_FAILED", "REGISTRY_DIRECTORY_FD_CLOSE_FAILED",
		]);
		expect(closed).toEqual(["lock", "directory"]);
		expect(fs.existsSync(leaf(value, "lock"))).toBe(true);
		expect(fs.existsSync(leaf(value, "intent"))).toBe(true);
		expect(fs.existsSync(leaf(value, "confirmed"))).toBe(false);
	});

	it.each([3, 4, 5, 6, 7, 8, 9, 10])("stops before the writer when journal fsync boundary %i fails", async failAt => {
		const value = fixture();
		const real = fs.fsyncSync;
		let calls = 0;
		jest.spyOn(fs, "fsyncSync").mockImplementation(fd => {
			if (++calls === failAt) throw new Error("unit fsync failure");
			return real(fd);
		});
		await expect(recordWitnessedRun(value)).rejects.toBeInstanceOf(Error);
		expect(value.database.writeCalls).toHaveLength(0);
		expect(fs.existsSync(leaf(value, "lock"))).toBe(true);
		await expect(recordWitnessedRun(value)).rejects.toMatchObject({code: "REGISTRY_LOCK_EXISTS_NO_TAKEOVER"});
	});

	it.each([11, 12])("never reports success when confirmed-marker fsync %i fails after commit", async failAt => {
		const value = fixture();
		const real = fs.fsyncSync;
		let calls = 0;
		jest.spyOn(fs, "fsyncSync").mockImplementation(fd => {
			if (++calls === failAt) throw new Error("unit confirmed fsync failure");
			return real(fd);
		});
		await expect(recordWitnessedRun(value)).rejects.toBeInstanceOf(Error);
		expect(value.database.writeCalls).toHaveLength(1);
		expect(value.database.row.id).toBe(RUN_ID);
		expect(fs.existsSync(leaf(value, "lock"))).toBe(true);
	});

	it("retains the lock on unresolved child custody instead of automatically retrying a possible writer", async () => {
		const value = fixture();
		value.transportFactory = () => ({
			read: () => ({kind: "readback", row: null, detailsMatch: null}),
			write: () => { throw new RecordingIoError("WORKER_CUSTODY_UNRESOLVED", true); },
		});
		await expect(recordWitnessedRun(value)).rejects.toMatchObject({code: "WORKER_CUSTODY_UNRESOLVED"});
		expect(fs.existsSync(leaf(value, "intent"))).toBe(true);
		expect(fs.existsSync(leaf(value, "lock"))).toBe(true);
		await expect(recordWitnessedRun(value)).rejects.toMatchObject({code: "REGISTRY_LOCK_EXISTS_NO_TAKEOVER"});
	});

	it("preserves uncertainty if the writer returned but the real readback fails", async () => {
		const value = fixture();
		const factory = value.transportFactory;
		value.transportFactory = () => {
			const transport = factory();
			let reads = 0;
			return {...transport,
				read: record => {
					if (++reads === 2) throw new RecordingIoError("READBACK_QUERY_FAILED");
					return transport.read(record);
				}};
		};
		await expect(recordWitnessedRun(value)).rejects.toMatchObject({code: "READBACK_QUERY_FAILED"});
		expect(fs.existsSync(leaf(value, "confirmed"))).toBe(false);
		value.transportFactory = factory;
		await recordWitnessedRun(value);
		expect(value.database.writeCalls).toHaveLength(1);
	});

	it("stops a UUID-conflicting component row inserted between preflight and the writer", async () => {
		const value = fixture();
		const factory = value.transportFactory;
		value.transportFactory = () => {
			const transport = factory();
			return {...transport,
				write: record => {
					value.database.writeCalls.push(record);
					value.database.row = {...postgresRow(record), details: {claim: "unit-component-only-row"}};
					return {kind: "writer-uncertain"};
				}};
		};
		await expect(recordWitnessedRun(value)).rejects.toMatchObject({code: "ORIGINAL_ROW_CONFLICT"});
		expect(value.database.writeCalls).toHaveLength(1);
		expect(fs.existsSync(leaf(value, "confirmed"))).toBe(false);
	});

	it("rechecks the actual original bytes immediately before a possible write", async () => {
		const value = fixture();
		value.transportFactory = () => ({
			read: () => {
				fs.appendFileSync(leaf(value, "payload"), " ");
				return {kind: "readback", row: null, detailsMatch: null};
			},
			write: () => { throw new Error("must not write"); },
		});
		await expect(recordWitnessedRun(value)).rejects.toMatchObject({code: "PREWRITE_ORIGINAL_BYTES_CHANGED"});
		expect(value.database.writeCalls).toHaveLength(0);
	});

	it("bounds independent acquisition and retains unresolved custody on timeout", async () => {
		jest.useFakeTimers();
		const value = fixture();
		let signal;
		value.acquireTrustedContext = request => {
			signal = request.signal;
			return new Promise(() => {});
		};
		try {
			const pending = recordWitnessedRun(value);
			const rejected = expect(pending).rejects.toMatchObject({code: "INDEPENDENT_ACQUISITION_TIMEOUT"});
			await jest.advanceTimersByTimeAsync(5001);
			await rejected;
			expect(signal.aborted).toBe(true);
			expect(value.database.writeCalls).toHaveLength(0);
			expect(fs.existsSync(leaf(value, "lock"))).toBe(true);
		} finally {
			jest.useRealTimers();
		}
	});

	it("excludes a second invocation while the actual first registry lock is held", async () => {
		const value = fixture();
		const acquire = value.acquireTrustedContext;
		let release;
		value.acquireTrustedContext = request => new Promise(resolve => {
			release = () => resolve(acquire(request));
		});
		const first = recordWitnessedRun(value);
		await Promise.resolve();
		await expect(recordWitnessedRun(value)).rejects.toMatchObject({code: "REGISTRY_LOCK_EXISTS_NO_TAKEOVER"});
		release();
		await first;
		expect(value.database.writeCalls).toHaveLength(1);
	});

	it("blocks partial registry state instead of adopting it as new", async () => {
		const value = fixture();
		fs.writeFileSync(leaf(value, "payload"), encoded({unitPartial: true}), {mode: 0o600});
		await expect(recordWitnessedRun(value)).rejects.toMatchObject({code: "REGISTRY_PARTIAL_STATE_REQUIRES_CUSTODY_RESOLUTION"});
		expect(value.database.writeCalls).toHaveLength(0);
	});

	it("binds M's issued UUID once to its original trace, without preallocation or cross-trace reuse", async () => {
		const value = fixture();
		await recordWitnessedRun(value);
		const before = read(path.join(value.registryPath, `run-${RUN_ID}.binding.json`));
		await expect(recordWitnessedRun({...value, traceId: "another-unit-trace"})).rejects.toMatchObject({code: "UUID_ALREADY_BOUND_TO_ANOTHER_TRACE_OR_BINDING_MISSING"});
		expect(read(path.join(value.registryPath, `run-${RUN_ID}.binding.json`))).toEqual(before);
		expect(value.database.writeCalls).toHaveLength(1);
	});

	it.each(["A-before-B", "B-before-A"])("keeps trace run-V for U disjoint from original UUID V in the SAME registry: %s", async order => {
		const a = fixture();
		const b = fixture();
		const u = RUN_ID;
		const v = "8f13e575-c267-49cf-ac92-1286260d1db5";
		a.traceId = `run-${v}`;
		b.traceId = "unit-second-trace";
		b.control.run.runId = v;
		b.control.run.drillId = "unit-second-drill";
		b.receipt.runId = v;
		b.receipt.drillId = b.control.run.drillId;
		b.receipt.receiptId = "unit-second-terminal-receipt";
		b.control.terminal.receiptId = b.receipt.receiptId;
		const evidence = JSON.parse(b.artifacts.legacyEvidence.toString("utf8"));
		evidence.drillId = b.control.run.drillId;
		b.artifacts.legacyEvidence = encoded(evidence);
		const summary = JSON.parse(b.artifacts.legacySummaryStdout.toString("utf8"));
		summary.operationalRunId = v;
		summary.drillId = evidence.drillId;
		summary.evidenceSha256 = hash(b.artifacts.legacyEvidence);
		b.artifacts.legacySummaryStdout = encoded(summary);
		b.seal();
		const acquireB = b.acquireTrustedContext;
		b.registryPath = a.registryPath;
		b.acquireTrustedContext = async request => {
			const context = JSON.parse((await acquireB(request)).toString("utf8"));
			context.registry.path = a.registryPath;
			return encoded(context);
		};
		const rows = new Map();
		const writes = [];
		const transportFactory = () => ({
			read: record => {
				const row = rows.get(record.runId) ?? null;
				return {
					kind: "readback",
					row,
					detailsMatch: row ? JSON.stringify(row.details) === JSON.stringify(record.details) : null,
				};
			},
			write: record => {
				expect(rows.has(record.runId)).toBe(false);
				rows.set(record.runId, postgresRow(record));
				writes.push(JSON.parse(JSON.stringify(record)));
				return {kind: "writer-returned"};
			},
		});
		a.transportFactory = transportFactory;
		b.transportFactory = transportFactory;
		for (const value of order === "A-before-B" ? [a, b] : [b, a]) {
			const result = await recordWitnessedRun(value);
			expect(result).toMatchObject({
				status: "independent-original-operational-row-matched",
				runId: value.control.run.runId,
				completedAt: "2026-10-28T00:01:51.000Z",
				rtoMilliseconds: 111_000,
			});
		}
		const paths = [
			leaf(a, "binding"), leaf(b, "binding"),
			path.join(a.registryPath, `run-${u}.binding.json`),
			path.join(a.registryPath, `run-${v}.binding.json`),
		];
		expect(new Set(paths).size).toBe(4);
		const originalBytes = paths.map(read);
		expect(json(paths[0])).toMatchObject({schemaVersion: 2, traceId: `run-${v}`, runId: u});
		expect(json(paths[1])).toMatchObject({schemaVersion: 2, traceId: b.traceId, runId: v});
		expect(read(paths[2])).toEqual(originalBytes[0]);
		expect(read(paths[3])).toEqual(originalBytes[1]);
		expect(fs.readdirSync(a.registryPath).sort()).toEqual([
			...["payload", "binding", "intent", "confirmed"].flatMap(name => [
				`trace-${a.traceId}.${name}.json`, `trace-${b.traceId}.${name}.json`,
			]),
			`run-${u}.binding.json`, `run-${v}.binding.json`,
		].sort());
		for (const value of [a, b]) await recordWitnessedRun(value);
		expect(paths.map(read)).toEqual(originalBytes);
		expect(writes.map(record => record.runId).sort()).toEqual([u, v].sort());
		expect(rows.get(u).details.drillId).toBe(a.control.run.drillId);
		expect(rows.get(v).details.drillId).toBe(b.control.run.drillId);
	});

	it("keeps a trace named run-U separate from its OWN reverse UUID binding", async () => {
		const value = fixture();
		value.traceId = `run-${RUN_ID}`;
		await recordWitnessedRun(value);
		const traceBinding = leaf(value, "binding");
		const reverseBinding = path.join(value.registryPath, `run-${RUN_ID}.binding.json`);
		expect(traceBinding).not.toBe(reverseBinding);
		expect(fs.statSync(traceBinding).ino).not.toBe(fs.statSync(reverseBinding).ino);
		expect(fs.statSync(traceBinding).nlink).toBe(1);
		expect(fs.statSync(reverseBinding).nlink).toBe(1);
		expect(read(traceBinding)).toEqual(read(reverseBinding));
		expect(json(traceBinding)).toMatchObject({schemaVersion: 2, traceId: value.traceId, runId: RUN_ID});
	});

	it("does not adopt an old-format reverse binding even when its original identity otherwise matches", async () => {
		const old = fixture();
		await recordWitnessedRun(old);
		const legacyBinding = {...json(leaf(old, "binding")), schemaVersion: 1};
		const value = fixture();
		const reverseBinding = path.join(value.registryPath, `run-${RUN_ID}.binding.json`);
		const originalBytes = encoded(legacyBinding);
		fs.writeFileSync(reverseBinding, originalBytes, {mode: 0o600, flag: "wx"});
		await expect(recordWitnessedRun(value)).rejects.toMatchObject({code: "UUID_ALREADY_BOUND_TO_ANOTHER_TRACE_OR_BINDING_MISSING"});
		expect(read(reverseBinding)).toEqual(originalBytes);
		expect(value.database.writeCalls).toHaveLength(0);
		expect(fs.existsSync(leaf(value, "confirmed"))).toBe(false);
	});

	it("rejects changed UUID or legacy bytes on retry without rerunning the finalizer", async () => {
		const value = fixture();
		value.database.commit = false;
		await expect(recordWitnessedRun(value)).rejects.toMatchObject({code: "OPERATIONAL_RECORD_UNCERTAIN"});
		const original = read(leaf(value, "payload"));
		const nextId = "8f13e575-c267-49cf-ac92-1286260d1db5";
		value.control.run.runId = nextId;
		value.receipt.runId = nextId;
		const summary = JSON.parse(value.artifacts.legacySummaryStdout.toString("utf8"));
		summary.operationalRunId = nextId;
		value.artifacts.legacySummaryStdout = encoded(summary);
		value.seal();
		await expect(recordWitnessedRun(value)).rejects.toMatchObject({code: "COMPLETION_INPUT_REJECTED"});
		expect(read(leaf(value, "payload"))).toEqual(original);
		expect(value.database.writeCalls).toHaveLength(1);
	});

	it("does not launder a retry into another independently named operations database", async () => {
		const value = fixture();
		value.database.commit = false;
		await expect(recordWitnessedRun(value)).rejects.toMatchObject({code: "OPERATIONAL_RECORD_UNCERTAIN"});
		const acquire = value.acquireTrustedContext;
		value.acquireTrustedContext = async request => {
			const context = JSON.parse((await acquire(request)).toString("utf8"));
			context.database.targetFingerprint = "e".repeat(64);
			return encoded(context);
		};
		await expect(recordWitnessedRun(value)).rejects.toMatchObject({code: "ORIGINAL_TRACE_BINDING_CHANGED"});
		expect(value.database.writeCalls).toHaveLength(1);
	});

	it("requires an owned private registry and regular single-link private input bytes", async () => {
		const badDirectory = fixture();
		fs.chmodSync(badDirectory.registryPath, 0o755);
		await expect(recordWitnessedRun(badDirectory)).rejects.toMatchObject({code: "REGISTRY_NOT_OWNED_PRIVATE_DIRECTORY"});
		const badInput = fixture();
		fs.chmodSync(badInput.inputPaths.predecessorOutput, 0o644);
		await expect(recordWitnessedRun(badInput)).rejects.toMatchObject({code: "PRIVATE_FILE_BOUND_OR_CUSTODY"});
		const linked = fixture();
		fs.linkSync(linked.inputPaths.originalStateOutput, path.join(linked.root, "unit-hardlink"));
		await expect(recordWitnessedRun(linked)).rejects.toMatchObject({code: "PRIVATE_FILE_BOUND_OR_CUSTODY"});
	});

	it.each([1_048_576, 1_048_577])("enforces the actual per-artifact byte boundary at %i bytes", async size => {
		const value = fixture();
		value.artifacts.originalStateOutput = Buffer.alloc(size, 65);
		value.seal();
		if (size === 1_048_576) await expect(recordWitnessedRun(value)).resolves.toMatchObject({runId: RUN_ID});
		else {
			await expect(recordWitnessedRun(value)).rejects.toMatchObject({code: "PRIVATE_FILE_BOUND_OR_CUSTODY"});
			expect(value.database.writeCalls).toHaveLength(0);
		}
	});

	it.each([65_536, 65_537])("enforces actual independently acquired control bytes at %i bytes", async size => {
		const value = fixture();
		const acquire = value.acquireTrustedContext;
		value.acquireTrustedContext = async request => {
			expect(request.maximumResponseBytes).toBe(65_536);
			const data = await acquire(request);
			return Buffer.concat([data, Buffer.alloc(size - data.length, 32)]);
		};
		if (size === 65_536) await expect(recordWitnessedRun(value)).resolves.toMatchObject({runId: RUN_ID});
		else {
			await expect(recordWitnessedRun(value)).rejects.toMatchObject({code: "INDEPENDENT_CONTROL_BYTE_BOUND"});
			expect(value.database.writeCalls).toHaveLength(0);
		}
	});

	it.each([8_388_608, 8_388_609])("enforces the actual combined input bound at %i bytes before over-allocation", async limit => {
		const value = fixture();
		const opaque = ["originalStateOutput", "predecessorOutput", "capEnforcementOutput", "executionLog", "durabilityOutput", "sourceManifest", "toolManifest"];
		for (const name of opaque) value.artifacts[name] = Buffer.alloc(1_048_576, 65);
		value.seal();
		const initialTotal = Object.values(value.inputPaths).reduce((sum, filename) => sum + fs.statSync(filename).size, 0);
		value.artifacts.imageManifest = Buffer.alloc(value.artifacts.imageManifest.length + limit - initialTotal, 66);
		value.seal();
		const actualTotal = Object.values(value.inputPaths).reduce((sum, filename) => sum + fs.statSync(filename).size, 0);
		expect(actualTotal).toBe(limit);
		if (limit === 8_388_608) await expect(recordWitnessedRun(value)).resolves.toMatchObject({runId: RUN_ID});
		else await expect(recordWitnessedRun(value)).rejects.toMatchObject({code: "PRIVATE_FILE_BOUND_OR_CUSTODY"});
	});
});

describe("real transport call-site SOURCE contracts (UNRUN)", () => {
	const record = {
		runId: RUN_ID,
		jobType: "restore_drill",
		status: "succeeded",
		startedAt: "2026-10-28T00:00:00.000Z",
		completedAt: "2026-10-28T00:01:51.000Z",
		maxDurationMs: 14_400_000,
		details: {unitFullDetails: true},
	};

	it("calls the exact stock writer with explicit Dates, original UUID, complete details and 4h limit", () => {
		const write = jest.fn();
		expect(executeRecordingJob({job: {kind: "write", record}, databaseUrl: "postgresql://unit.invalid/operations", write})).toEqual({kind: "writer-returned"});
		expect(write).toHaveBeenCalledWith({
			databaseUrl: "postgresql://unit.invalid/operations",
			runId: RUN_ID,
			jobType: "restore_drill",
			status: "succeeded",
			startedAt: new Date(record.startedAt),
			completedAt: new Date(record.completedAt),
			details: record.details,
			maxDurationMs: 14_400_000,
			timeoutMs: 15_000,
		});
		expect(() => executeRecordingJob({job: {kind: "write", record: {...record, runId: undefined}}, databaseUrl: "postgresql://unit.invalid/operations", write})).toThrow(/WORKER_RECORD/);
		expect(write).toHaveBeenCalledTimes(1);
	});

	it("makes writer timeout/unknown commit explicit and never treats it as authoritative confirmation", () => {
		expect(executeRecordingJob({
			job: {kind: "write", record},
			databaseUrl: "postgresql://unit.invalid/operations",
			write: () => { throw new Error("ETIMEDOUT unit diagnostic"); },
		})).toEqual({kind: "writer-uncertain"});
	});

	it("queries the real six-column projection with exact server-side JSONB equality and UTC microseconds", () => {
		const query = jest.fn(() => ({
			status: 0, stdout: Buffer.from(`${JSON.stringify({role: "hub_operations"})}\n${JSON.stringify({row: postgresRow(record), detailsMatch: true})}\n`),
		}));
		const result = executeRecordingJob({
			job: {kind: "read", runId: RUN_ID, expectedDetails: record.details, expectedRole: "hub_operations"},
			databaseUrl: "postgresql://hub_operations@unit.invalid/operations",
			query,
		});
		const [command, args, options] = query.mock.calls[0];
		expect(command).toBe("psql");
		expect(args).toContain("-X");
		expect(args).toContain(`run_id=${RUN_ID}`);
		expect(options).toMatchObject({maxBuffer: 65_536, timeout: 15_000, killSignal: "SIGKILL"});
		expect(options.input).toContain("details = :'expected_details'::jsonb");
		expect(options.input).toContain("HH24:MI:SS.US");
		expect(options.input).toContain("AT TIME ZONE 'UTC'");
		expect(options.env.PGOPTIONS).toContain("default_transaction_read_only=on");
		expect(result.row).toEqual(postgresRow(record));
	});

	it.each(["wrong-role", "too-many-rows", "oversized", "query-timeout"])("rejects actual %s read responses without success-shaped absent-row fallbacks", kind => {
		const query = () => {
			if (kind === "query-timeout") return {status: null, error: new Error("unit timeout"), stdout: Buffer.alloc(0)};
			const role = JSON.stringify({role: kind === "wrong-role" ? "wrong_role" : "hub_operations"});
			const data = JSON.stringify(kind === "oversized" ? {oversized: true} : {row: postgresRow(record), detailsMatch: true});
			return {status: 0, stdout: Buffer.from(`${role}\n${data}\n${kind === "too-many-rows" ? `${data}\n` : ""}`)};
		};
		expect(() => executeRecordingJob({
			job: {kind: "read", runId: RUN_ID, expectedDetails: record.details, expectedRole: "hub_operations"},
			databaseUrl: "postgresql://hub_operations@unit.invalid/operations",
			query,
		})).toThrow();
	});

	it.each(["2026-10-28T00:01:51.000001Z", "2026-10-28T00:01:51.123456Z"])("rejects submillisecond instant %s instead of truncating it", completed_at => {
		expect(() => normalizeOperationalRow({...postgresRow(record), completed_at})).toThrow(/SUBMILLISECOND/);
	});

	it("normalizes exact representational zeros but preserves a genuinely different millisecond instant", () => {
		expect(normalizeOperationalRow(postgresRow(record)).completed_at).toBe(record.completedAt);
		expect(normalizeOperationalRow({...postgresRow(record), completed_at: "2026-10-28T00:01:51.001000Z"}).completed_at).toBe("2026-10-28T00:01:51.001Z");
	});

	it("refuses cross-database readback acquisition rather than trusting matching row-shaped data", () => {
		expect(() => createRecordingTransport({
			writeUrl: "postgresql://hub_operations@unit.invalid/first",
			readUrl: "postgresql://hub_operations@unit.invalid/second",
			readRole: "hub_operations",
			psqlPath: "/unit/admitted/bin",
			targetId: "unit-operations-target",
			targetFingerprint: "d".repeat(64),
		})).toThrow(/DATABASE_TARGET_MISMATCH/);
	});
});
