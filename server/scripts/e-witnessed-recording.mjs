import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {isDeepStrictEqual} from "node:util";
import {prepareWitnessedCompletion, validateWitnessedOperationalReadback} from "./e-witnessed-completion.mjs";
import {createRecordingTransport, normalizeOperationalRow, RecordingIoError} from "./recording-transport.mjs";

const ARTIFACTS = [
	"legacyEvidence", "legacySummaryStdout", "originalStateOutput", "predecessorOutput",
	"capEnforcementOutput", "executionLog", "durabilityOutput",
	"sourceManifest", "toolManifest", "imageManifest", "capPolicy",
];
const LIMITS = Object.freeze({artifact: 1_048_576, receipt: 131_072, totalInput: 8_388_608, payload: 65_536, journal: 4096, acquisitionMs: 5000});
const REGISTRY_FORMAT_VERSION = 2;
const READ_FLAGS = fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK;
const EXCLUSIVE_FLAGS = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW;

function fail (condition, code) {
	if (!condition) throw new RecordingIoError(code);
}

function keys (value, names, code) {
	fail(value && typeof value === "object" && !Array.isArray(value)
		&& isDeepStrictEqual(Object.keys(value).sort(), [...names].sort()), code);
}

function sha (value) {
	return crypto.createHash("sha256").update(value).digest("hex");
}

function serialize (value) {
	return Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
}

function parse (value) {
	try {
		return JSON.parse(value.toString("utf8"));
	} catch {
		throw new RecordingIoError("PRIVATE_JSON_INVALID");
	}
}

function privateFile (filename, maximum, uid, optional = false) {
	let fd;
	try {
		fd = fs.openSync(filename, READ_FLAGS);
	} catch (error) {
		if (optional && error.code === "ENOENT") return null;
		throw new RecordingIoError("PRIVATE_FILE_OPEN_FAILED");
	}
	try {
		const before = fs.fstatSync(fd);
		fail(before.isFile() && before.uid === uid && before.nlink === 1 && (before.mode & 0o777) === 0o600
			&& Number.isSafeInteger(before.size) && before.size > 0 && before.size <= maximum, "PRIVATE_FILE_BOUND_OR_CUSTODY");
		const buffer = Buffer.alloc(before.size + 1);
		let length = 0;
		while (length < buffer.length) {
			const count = fs.readSync(fd, buffer, length, buffer.length - length, null);
			if (!count) break;
			length += count;
		}
		const after = fs.fstatSync(fd);
		fail(length === before.size && before.dev === after.dev && before.ino === after.ino
			&& before.size === after.size && before.mtimeMs === after.mtimeMs && before.ctimeMs === after.ctimeMs
			&& after.nlink === 1 && after.uid === uid && (after.mode & 0o777) === 0o600, "PRIVATE_FILE_CHANGED");
		return buffer.subarray(0, length);
	} finally {
		fs.closeSync(fd);
	}
}

function durableCreate (filename, bytes, directoryFd) {
	const fd = fs.openSync(filename, EXCLUSIVE_FLAGS, 0o600);
	try {
		fs.fchmodSync(fd, 0o600);
		let offset = 0;
		while (offset < bytes.length) {
			const count = fs.writeSync(fd, bytes, offset, bytes.length - offset);
			fail(count > 0, "REGISTRY_SHORT_WRITE");
			offset += count;
		}
		fs.fsyncSync(fd);
	} finally {
		fs.closeSync(fd);
	}
	fs.fsyncSync(directoryFd);
}

function actualState (names, uid) {
	const buffers = {
		payload: privateFile(names.payload, LIMITS.payload, uid, true),
		binding: privateFile(names.binding, LIMITS.journal, uid, true),
		intent: privateFile(names.intent, LIMITS.journal, uid, true),
		confirmed: privateFile(names.confirmed, LIMITS.journal, uid, true),
	};
	const present = Object.fromEntries(Object.entries(buffers).map(([name, value]) => [name, !!value]));
	fail((!present.payload && !present.binding && !present.intent && !present.confirmed)
		|| (present.payload && present.binding && (!present.confirmed || present.intent)), "REGISTRY_PARTIAL_STATE_REQUIRES_CUSTODY_RESOLUTION");
	let binding;
	if (present.binding) {
		binding = parse(buffers.binding);
		keys(binding, ["schemaVersion", "traceId", "runId", "payloadSha256", "terminalSha256", "legacySummarySha256", "admissionFingerprint", "databaseTargetFingerprint"], "BINDING_SHAPE");
		fail(binding.schemaVersion === REGISTRY_FORMAT_VERSION && binding.payloadSha256 === sha(buffers.payload), "REGISTRY_PAYLOAD_CHANGED");
		for (const name of ["intent", "confirmed"]) {
			if (!buffers[name]) continue;
			const marker = parse(buffers[name]);
			keys(marker, ["schemaVersion", "bindingSha256", "payloadSha256"], "REGISTRY_MARKER_SHAPE");
			fail(marker.schemaVersion === REGISTRY_FORMAT_VERSION && marker.bindingSha256 === sha(buffers.binding)
				&& marker.payloadSha256 === binding.payloadSha256, "REGISTRY_MARKER_CHANGED");
		}
	}
	return {buffers, binding, phase: present.confirmed ? "recorded" : present.intent ? "uncertain" : present.payload ? "prepared" : "empty"};
}

async function acquire (callback, request) {
	fail(typeof callback === "function", "INDEPENDENT_ACQUISITION_REQUIRED");
	const controller = new AbortController();
	let timer;
	try {
		const bytes = await Promise.race([
			Promise.resolve().then(() => callback({...request, signal: controller.signal, maximumResponseBytes: 65_536})),
			new Promise((_resolve, reject) => {
				timer = setTimeout(() => {
					controller.abort();
					reject(new RecordingIoError("INDEPENDENT_ACQUISITION_TIMEOUT", true));
				}, LIMITS.acquisitionMs);
			}),
		]);
		fail(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= 65_536, "INDEPENDENT_CONTROL_BYTE_BOUND");
		fail(Buffer.from(bytes.toString("utf8"), "utf8").equals(bytes), "INDEPENDENT_CONTROL_UTF8");
		return parse(bytes);
	} finally {
		clearTimeout(timer);
	}
}

export async function recordWitnessedRun ({registryPath, traceId, inputPaths, acquireTrustedContext, transportFactory = createRecordingTransport}) {
	fail(typeof traceId === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{2,79}$/.test(traceId), "TRACE_ID_INVALID");
	fail(typeof registryPath === "string" && path.isAbsolute(registryPath) && registryPath.length <= 4096
		&& fs.realpathSync(registryPath) === registryPath, "REGISTRY_PATH_INVALID");
	const owner = process.getuid();
	const directoryStat = fs.lstatSync(registryPath);
	fail(directoryStat.isDirectory() && !directoryStat.isSymbolicLink() && directoryStat.uid === owner
		&& (directoryStat.mode & 0o777) === 0o700, "REGISTRY_NOT_OWNED_PRIVATE_DIRECTORY");
	const names = Object.fromEntries(["lock", "payload", "binding", "intent", "confirmed"].map(name => [name, path.join(registryPath, `trace-${traceId}.${name}.json`)]));
	let directoryFd;
	let heldDirectory;
	let lockFd;
	let lockIdentity;
	let holdLock = false;
	let result;
	let primaryError;
	try {
		directoryFd = fs.openSync(registryPath, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
		heldDirectory = fs.fstatSync(directoryFd);
		fail(heldDirectory.dev === directoryStat.dev && heldDirectory.ino === directoryStat.ino, "REGISTRY_DIRECTORY_CHANGED");
		try {
			lockFd = fs.openSync(names.lock, EXCLUSIVE_FLAGS, 0o600);
		} catch (error) {
			throw new RecordingIoError(error.code === "EEXIST" ? "REGISTRY_LOCK_EXISTS_NO_TAKEOVER" : "REGISTRY_LOCK_FAILED");
		}
		holdLock = true;
		lockIdentity = fs.fstatSync(lockFd);
		fs.fchmodSync(lockFd, 0o600);
		const lockBytes = serialize({schemaVersion: REGISTRY_FORMAT_VERSION, traceId, informationalPid: process.pid});
		fail(fs.writeSync(lockFd, lockBytes) === lockBytes.length, "LOCK_SHORT_WRITE");
		fs.fsyncSync(lockFd);
		fs.fsyncSync(directoryFd);
		holdLock = false;
		const assertCustody = () => {
			const current = fs.lstatSync(registryPath);
			const lock = fs.lstatSync(names.lock);
			fail(current.isDirectory() && current.dev === heldDirectory.dev && current.ino === heldDirectory.ino
				&& current.uid === owner && (current.mode & 0o777) === 0o700
				&& lock.isFile() && !lock.isSymbolicLink() && lock.dev === lockIdentity.dev
				&& lock.ino === lockIdentity.ino && lock.nlink === 1 && lock.uid === owner
				&& (lock.mode & 0o777) === 0o600, "REGISTRY_CUSTODY_CHANGED");
		};
		const state = actualState(names, owner);
		const snapshot = {
			registryPath,
			device: String(heldDirectory.dev),
			inode: String(heldDirectory.ino),
			uid: owner,
			traceId,
			files: Object.fromEntries(Object.entries(state.buffers).map(([name, value]) => [name, value ? sha(value) : null])),
		};
		const context = await acquire(acquireTrustedContext, {traceId, registryObservation: snapshot, registrySnapshotSha256: sha(serialize(snapshot))});
		keys(context, ["traceId", "registry", "control", "database"], "TRUSTED_CONTEXT_SHAPE");
		keys(context.registry, ["path", "device", "inode", "uid", "snapshotSha256"], "TRUSTED_REGISTRY_SHAPE");
		fail(context.traceId === traceId && context.registry.path === registryPath
			&& context.registry.device === snapshot.device && context.registry.inode === snapshot.inode
			&& context.registry.uid === owner && context.registry.snapshotSha256 === sha(serialize(snapshot)), "REGISTRY_NOT_INDEPENDENTLY_AUTHORIZED");
		keys(context.control, ["schemaVersion", "admission", "run", "attestor", "terminal", "checked"], "CONTROL_MUST_NOT_SUPPLY_RECORDING_STATE");
		assertCustody();
		const currentState = actualState(names, owner);
		fail(isDeepStrictEqual(currentState.buffers, state.buffers), "REGISTRY_CHANGED_DURING_ACQUISITION");
		keys(inputPaths, ["receipt", ...ARTIFACTS], "INPUT_PATHS_SHAPE");
		fail(Object.values(inputPaths).every(value => typeof value === "string" && path.isAbsolute(value) && value.length <= 4096), "INPUT_PATH_INVALID");
		let totalBytes = 0;
		const readInput = (filename, bound) => {
			const value = privateFile(filename, Math.min(bound, LIMITS.totalInput - totalBytes), owner);
			totalBytes += value.length;
			fail(totalBytes <= LIMITS.totalInput, "TOTAL_INPUT_BYTE_BOUND");
			return value;
		};
		const receiptBytes = readInput(inputPaths.receipt, LIMITS.receipt);
		const artifacts = Object.fromEntries(ARTIFACTS.map(name => [name, readInput(inputPaths[name], LIMITS.artifact)]));
		const control = {
			...context.control,
			recording: {state: state.phase === "empty" ? "new" : "uncertain", originalPayloadSha256: state.binding?.payloadSha256 ?? null, rowSha256: null},
		};
		const input = {receiptBytes, artifacts, control};
		let prepared;
		try {
			prepared = prepareWitnessedCompletion(input);
		} catch {
			throw new RecordingIoError("COMPLETION_INPUT_REJECTED");
		}
		const payloadBytes = Buffer.from(prepared.payloadJson);
		fail(payloadBytes.length <= LIMITS.payload, "PREPARED_PAYLOAD_BYTE_BOUND");
		fail(context.database && typeof context.database.targetFingerprint === "string"
			&& /^[0-9a-f]{64}$/.test(context.database.targetFingerprint), "INDEPENDENT_DATABASE_TARGET_REQUIRED");
		const binding = {
			schemaVersion: REGISTRY_FORMAT_VERSION,
			traceId,
			runId: control.run.runId,
			payloadSha256: prepared.payloadSha256,
			terminalSha256: sha(receiptBytes),
			legacySummarySha256: sha(artifacts.legacySummaryStdout),
			admissionFingerprint: control.admission.fingerprint,
			databaseTargetFingerprint: context.database.targetFingerprint,
		};
		if (state.binding) {
			fail(isDeepStrictEqual(binding, state.binding) && state.buffers.payload.equals(payloadBytes), "ORIGINAL_TRACE_BINDING_CHANGED");
		}
		const persist = (name, value) => {
			assertCustody();
			holdLock = true;
			durableCreate(names[name], value, directoryFd);
			holdLock = false;
		};
		if (state.phase === "empty") {
			persist("payload", payloadBytes);
			persist("binding", serialize(binding));
		}
		const bindingBytes = state.buffers.binding ?? serialize(binding);
		const runBindingPath = path.join(registryPath, `run-${binding.runId}.binding.json`);
		const runBinding = privateFile(runBindingPath, LIMITS.journal, owner, true);
		if (state.phase === "empty" && !runBinding) {
			assertCustody();
			holdLock = true;
			durableCreate(runBindingPath, bindingBytes, directoryFd);
			holdLock = false;
		} else {
			fail(runBinding && runBinding.equals(bindingBytes), "UUID_ALREADY_BOUND_TO_ANOTHER_TRACE_OR_BINDING_MISSING");
		}
		const marker = serialize({schemaVersion: REGISTRY_FORMAT_VERSION, bindingSha256: sha(bindingBytes), payloadSha256: prepared.payloadSha256});
		const record = parse(payloadBytes).record;
		const transport = transportFactory(context.database);
		fail(transport && typeof transport.read === "function" && typeof transport.write === "function", "ADMITTED_TRANSPORT_REQUIRED");
		const readback = () => {
			assertCustody();
			holdLock = true;
			let value;
			try {
				value = transport.read(record);
				fail(value && value.kind === "readback" && (value.row === null || typeof value.row === "object"), "READBACK_RESPONSE_INVALID");
			} catch (error) {
				if (error instanceof RecordingIoError && !error.custodyUnresolved) holdLock = false;
				throw error;
			}
			holdLock = false;
			if (value.row === null) return null;
			fail(value.detailsMatch === true, "ORIGINAL_ROW_CONFLICT");
			const rowBytes = serialize(normalizeOperationalRow(value.row));
			fail(rowBytes.length <= LIMITS.payload, "READBACK_BYTE_BOUND");
			const readControl = {...control, recording: {state: "recorded", originalPayloadSha256: prepared.payloadSha256, rowSha256: sha(rowBytes)}};
			try {
				return validateWitnessedOperationalReadback({
					input: {...input, control: readControl}, preparedPayloadJson: prepared.payloadJson, rowBytes,
				});
			} catch {
				throw new RecordingIoError("ORIGINAL_WHOLE_ROW_MISMATCH");
			}
		};
		let matched = readback();
		if (!matched && state.phase === "recorded") throw new RecordingIoError("CONFIRMED_ORIGINAL_ROW_MISSING");
		if (!matched) {
			if (!state.buffers.intent) persist("intent", marker);
			assertCustody();
			fail(privateFile(names.payload, LIMITS.payload, owner).equals(payloadBytes)
				&& privateFile(names.binding, LIMITS.journal, owner).equals(bindingBytes)
				&& privateFile(runBindingPath, LIMITS.journal, owner).equals(bindingBytes)
				&& privateFile(names.intent, LIMITS.journal, owner).equals(marker), "PREWRITE_ORIGINAL_BYTES_CHANGED");
			holdLock = true;
			let writerResponse;
			try {
				writerResponse = transport.write(record);
			} catch (error) {
				if (error instanceof RecordingIoError && !error.custodyUnresolved) holdLock = false;
				throw error;
			}
			fail(writerResponse && ["writer-returned", "writer-uncertain"].includes(writerResponse.kind), "WRITER_RESPONSE_UNRESOLVED");
			holdLock = false;
			matched = readback();
			fail(matched, "OPERATIONAL_RECORD_UNCERTAIN");
		}
		if (!state.buffers.confirmed) {
			if (!state.buffers.intent) {
				const existingIntent = privateFile(names.intent, LIMITS.journal, owner, true);
				if (!existingIntent) persist("intent", marker);
				else fail(existingIntent.equals(marker), "ORIGINAL_INTENT_CHANGED");
			}
			persist("confirmed", marker);
		}
		result = matched;
	} catch (error) {
		if (error instanceof RecordingIoError) {
			if (error.custodyUnresolved || error.code === "REGISTRY_CUSTODY_CHANGED") holdLock = true;
			primaryError = error;
		} else {
			holdLock = true;
			primaryError = new RecordingIoError("REGISTRY_OR_ACQUISITION_FAILED_CUSTODY_UNRESOLVED", true);
		}
	}
	const cleanupErrors = [];
	if (lockFd !== undefined && !holdLock) {
		try {
			const directory = fs.lstatSync(registryPath);
			const current = fs.lstatSync(names.lock);
			fail(directory.dev === heldDirectory.dev && directory.ino === heldDirectory.ino
				&& directory.uid === owner && (directory.mode & 0o777) === 0o700
				&& current.dev === lockIdentity.dev && current.ino === lockIdentity.ino
				&& current.isFile() && current.nlink === 1 && current.uid === owner
				&& (current.mode & 0o777) === 0o600, "LOCK_RELEASE_CUSTODY_CHANGED");
			fs.unlinkSync(names.lock);
			fs.fsyncSync(directoryFd);
		} catch (error) {
			cleanupErrors.push(new RecordingIoError(error instanceof RecordingIoError ? error.code : "OWNED_LOCK_RELEASE_FAILED", true));
		}
	}
	if (lockFd !== undefined) {
		try {
			fs.closeSync(lockFd);
		} catch {
			cleanupErrors.push(new RecordingIoError("LOCK_FD_CLOSE_FAILED", true));
		}
	}
	if (directoryFd !== undefined) {
		try {
			fs.closeSync(directoryFd);
		} catch {
			cleanupErrors.push(new RecordingIoError("REGISTRY_DIRECTORY_FD_CLOSE_FAILED", true));
		}
	}
	if (cleanupErrors.length) {
		const error = new RecordingIoError("OWNED_LOCK_RELEASE_FAILED", true);
		error.cause = new AggregateError([
			...(primaryError ? [primaryError] : []),
			...cleanupErrors,
		], "RECORDING_TERMINAL_FAILURES");
		throw error;
	}
	if (primaryError) throw primaryError;
	return result;
}
