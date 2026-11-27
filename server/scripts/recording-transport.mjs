import fs from "node:fs";
import crypto from "node:crypto";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {pRecordOperationalEvidence} from "./operations-evidence.mjs";
import {getPgEnv} from "./pg-env.mjs";

const WIRE_BYTES = 65_536;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const CHILD_TIMEOUT_MS = 20_000;
const QUERY_TIMEOUT_MS = 15_000;

export class RecordingIoError extends Error {
	constructor (code, custodyUnresolved = false) {
		super(code);
		this.code = code;
		this.custodyUnresolved = custodyUnresolved;
	}
}

function requireValue (condition, code) {
	if (!condition) throw new RecordingIoError(code);
}

export function normalizeOperationalRow (row) {
	requireValue(row && typeof row === "object" && !Array.isArray(row), "ROW_INVALID");
	const normalized = {...row};
	for (const field of ["started_at", "completed_at"]) {
		const value = row[field];
		requireValue(typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/.test(value), "ROW_TIMESTAMP_FORMAT");
		requireValue(value.slice(-4, -1) === "000", "ROW_TIMESTAMP_SUBMILLISECOND");
		const iso = `${value.slice(0, -4)}Z`;
		const instant = Date.parse(iso);
		requireValue(Number.isFinite(instant) && new Date(instant).toISOString() === iso, "ROW_TIMESTAMP_INVALID");
		normalized[field] = iso;
	}
	return normalized;
}

export function executeRecordingJob ({job, databaseUrl, write = pRecordOperationalEvidence, query = spawnSync}) {
	requireValue(job && typeof job === "object" && typeof databaseUrl === "string" && databaseUrl.length <= 4096, "WORKER_INPUT");
	if (job.kind === "write") {
		const record = job.record;
		requireValue(record && UUID.test(record.runId) && record.jobType === "restore_drill"
			&& record.status === "succeeded" && record.maxDurationMs === 14_400_000, "WORKER_RECORD");
		const startedAt = new Date(record.startedAt);
		const completedAt = new Date(record.completedAt);
		requireValue(Number.isFinite(startedAt.getTime()) && Number.isFinite(completedAt.getTime())
			&& startedAt.toISOString() === record.startedAt && completedAt.toISOString() === record.completedAt
			&& completedAt - startedAt >= 0 && completedAt - startedAt <= 14_400_000, "WORKER_INTERVAL");
		try {
			write({
				databaseUrl,
				runId: record.runId,
				jobType: record.jobType,
				status: record.status,
				startedAt,
				completedAt,
				details: record.details,
				maxDurationMs: 14_400_000,
				timeoutMs: QUERY_TIMEOUT_MS,
			});
			return {kind: "writer-returned"};
		} catch {
			// A thrown client error cannot establish whether the database committed.
			return {kind: "writer-uncertain"};
		}
	}
	requireValue(job.kind === "read" && UUID.test(job.runId)
		&& typeof job.expectedRole === "string" && /^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(job.expectedRole), "WORKER_READ");
	const result = query("psql", [
		"-X", "-q", "-t", "-A", "-v", "ON_ERROR_STOP=1",
		"-v", `run_id=${job.runId}`,
		"-v", `expected_details=${JSON.stringify(job.expectedDetails)}`,
	], {
		input: `
			SELECT json_build_object('role', current_user)::text;
			SELECT CASE WHEN octet_length(details::text) > 49152
				THEN json_build_object('oversized', true)
				ELSE json_build_object(
					'row', json_build_object(
						'id', id::text, 'job_type', job_type, 'status', status,
						'started_at', to_char(started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
						'completed_at', to_char(completed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
						'details', details),
					'detailsMatch', details = :'expected_details'::jsonb)
				END::text
			FROM hub.operational_runs WHERE id = :'run_id'::uuid;
		`,
		env: getPgEnv({
			databaseUrl,
			env: {...process.env, PGOPTIONS: "-c statement_timeout=15000 -c lock_timeout=1000 -c default_transaction_read_only=on"},
		}),
		stdio: ["pipe", "pipe", "pipe"],
		maxBuffer: WIRE_BYTES,
		timeout: QUERY_TIMEOUT_MS,
		killSignal: "SIGKILL",
	});
	requireValue(!result.error && result.status === 0 && !result.signal && Buffer.isBuffer(result.stdout)
		&& result.stdout.length <= WIRE_BYTES, "READBACK_QUERY_FAILED");
	const lines = result.stdout.toString("utf8").trim().split("\n");
	requireValue(lines.length >= 1 && lines.length <= 2 && JSON.parse(lines[0]).role === job.expectedRole, "READBACK_ROLE_OR_SHAPE");
	if (lines.length === 1) return {kind: "readback", row: null, detailsMatch: null};
	const value = JSON.parse(lines[1]);
	requireValue(value.oversized !== true && value.row && typeof value.detailsMatch === "boolean", "READBACK_BYTE_BOUND_OR_SHAPE");
	return {kind: "readback", row: value.row, detailsMatch: value.detailsMatch};
}

export function createRecordingTransport (database) {
	requireValue(database && typeof database.writeUrl === "string" && typeof database.readUrl === "string"
		&& database.writeUrl.length <= 4096 && database.readUrl.length <= 4096
		&& typeof database.targetId === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{2,99}$/.test(database.targetId)
		&& typeof database.targetFingerprint === "string" && /^[0-9a-f]{64}$/.test(database.targetFingerprint)
		&& typeof database.readRole === "string" && typeof database.psqlPath === "string"
		&& database.psqlPath.startsWith("/") && !database.psqlPath.includes(":")
		&& !database.psqlPath.includes("\0") && database.psqlPath.length <= 1024, "DATABASE_ACQUISITION");
	const writeTarget = getPgEnv({databaseUrl: database.writeUrl, env: {}});
	const readTarget = getPgEnv({databaseUrl: database.readUrl, env: {}});
	for (const key of ["PGHOST", "PGPORT", "PGDATABASE", "PGSSLMODE"]) {
		requireValue(writeTarget[key] === readTarget[key], "DATABASE_TARGET_MISMATCH");
	}
	requireValue(readTarget.PGUSER === database.readRole, "DATABASE_READ_ROLE");
	const targetFingerprint = crypto.createHash("sha256").update(JSON.stringify([
		database.targetId, writeTarget.PGHOST, writeTarget.PGPORT, writeTarget.PGDATABASE, writeTarget.PGSSLMODE ?? null,
	])).digest("hex");
	requireValue(database.targetFingerprint === targetFingerprint, "DATABASE_TARGET_NOT_INDEPENDENTLY_BOUND");
	const invoke = (job, url) => {
		const input = Buffer.from(JSON.stringify(job));
		requireValue(input.length <= WIRE_BYTES, "WORKER_WIRE_BOUND");
		const result = spawnSync(process.execPath, ["--max-old-space-size=64", fileURLToPath(import.meta.url)], {
			input,
			env: {
				PATH: database.psqlPath,
				HUB_OPERATIONS_DATABASE_URL: url,
				PSQLRC: "/dev/null",
				PGOPTIONS: "-c statement_timeout=15000 -c lock_timeout=1000",
				PGCONNECT_TIMEOUT: "5",
				PGCLIENTENCODING: "UTF8",
				TZ: "UTC",
			},
			stdio: ["pipe", "pipe", "pipe"],
			maxBuffer: WIRE_BYTES,
			timeout: CHILD_TIMEOUT_MS,
			killSignal: "SIGKILL",
		});
		if (result.error || result.signal || result.status === null) throw new RecordingIoError("WORKER_CUSTODY_UNRESOLVED", true);
		requireValue(result.status === 0 && Buffer.isBuffer(result.stdout) && result.stdout.length <= WIRE_BYTES, "WORKER_FAILED");
		let response;
		try {
			response = JSON.parse(result.stdout.toString("utf8"));
		} catch {
			throw new RecordingIoError("WORKER_RESPONSE_INVALID");
		}
		return response;
	};
	return {
		write: record => invoke({kind: "write", record}, database.writeUrl),
		read: record => invoke({
			kind: "read", runId: record.runId, expectedDetails: record.details, expectedRole: database.readRole,
		}, database.readUrl),
	};
}

function workerMain () {
	const input = Buffer.alloc(WIRE_BYTES + 1);
	let length = 0;
	while (length < input.length) {
		const count = fs.readSync(0, input, length, input.length - length, null);
		if (!count) break;
		length += count;
	}
	requireValue(length > 0 && length <= WIRE_BYTES, "WORKER_WIRE_BOUND");
	const response = executeRecordingJob({
		job: JSON.parse(input.subarray(0, length).toString("utf8")),
		databaseUrl: process.env.HUB_OPERATIONS_DATABASE_URL,
	});
	const output = Buffer.from(JSON.stringify(response));
	requireValue(output.length <= WIRE_BYTES, "WORKER_RESPONSE_BOUND");
	let offset = 0;
	while (offset < output.length) {
		const count = fs.writeSync(1, output, offset, output.length - offset);
		requireValue(count > 0, "WORKER_OUTPUT_FAILED");
		offset += count;
	}
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	try {
		workerMain();
	} catch {
		// Never forward database URLs, query diagnostics or raw evidence to the parent/log.
		process.exitCode = 2;
	}
}
