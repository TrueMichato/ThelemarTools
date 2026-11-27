#!/usr/bin/env python3
"""Assemble the private finalizer input for one isolated Campaign Hub restore drill.

Pure host-side transformation (no Docker, network or database): it reads only the drill's own recorded state
(`vars`, `phases`, `safe-failures`, `baseline-before.json`, `baseline-after.json`), the reviewed target registry
and the verified recovery-driver binding, and writes the schemaVersion-1 object that
server/src/recovery-evidence.js `validateCompletedRestoreDrill` accepts. It never invents a result: a required
check is true only when the phase that proves it was recorded as passing, otherwise it is false and the
finalizer refuses the evidence. Identity drift (registry, pins, baselines, driver) stops without writing.

Usage: assemble-restore-drill-evidence.py --drill-dir DIR --registry FILE --binding FILE --output FILE
"""
import argparse
import hashlib
import json
import os
import re
import shlex
import sys

SOURCE_SHA = re.compile(r"^[0-9a-f]{40}$")
IMAGE_ID = re.compile(r"^sha256:[0-9a-f]{64}$")
TIMESTAMP_VARS = (
	("startedAt", "STARTED_AT"),
	("archiveCreatedAt", "ARCHIVE_CREATED_AT"),
	("restoreCompletedAt", "RESTORE_COMPLETED_AT"),
	("fixtureStartedAt", "FIXTURE_STARTED_AT"),
	("workflowsCompletedAt", "WORKFLOWS_COMPLETED_AT"),
	("testServicesStoppedAt", "TEST_SERVICES_STOPPED_AT"),
	("exactReleaseReturnedAt", "EXACT_RELEASE_RETURNED_AT"),
	("cleanupCompletedAt", "CLEANUP_COMPLETED_AT"),
)
SNAPSHOT_KEYS = (
	"phase", "status", "releaseTag", "capturedAt", "protocolVersion", "appliedMigrationVersions",
	"pendingMigrationVersions", "migrationLedgerSha256", "fixtureCollisionChecked", "fixtureCollision",
	"unvalidatedConstraintCount", "structuralCounts",
)


class AssemblyError(Exception):
	pass


def fail(message):
	raise AssemblyError(message)


def read_vars(path):
	values = {}
	with open(path, encoding="utf-8") as handle:
		for line in handle:
			key, sep, raw = line.rstrip("\n").partition("=")
			if not sep or not re.fullmatch(r"[A-Z][A-Z0-9_]*", key):
				continue
			# save_var writes printf %q; ANSI-C ($'...') quoting is never needed for the fields read here.
			try:
				parts = shlex.split(raw) if raw else [""]
			except ValueError:
				parts = None
			values[key] = parts[0] if parts and len(parts) == 1 else None
	return values


def read_phases(path):
	phases = {}
	if os.path.exists(path):
		with open(path, encoding="utf-8") as handle:
			for line in handle:
				key = line.split(" ", 1)[0]
				name, sep, status = key.partition("=")
				if sep:
					phases[name] = status
	return phases


def read_safe_failures(path):
	failures = []
	if os.path.exists(path):
		with open(path, encoding="utf-8") as handle:
			for line in handle:
				if line.strip():
					record = json.loads(line)
					if not isinstance(record, dict) or sorted(record) != ["at", "code", "phase"]:
						fail("safe-failures contains a malformed record")
					failures.append(record)
	return failures


def need(values, key):
	value = values.get(key)
	if not isinstance(value, str) or not value:
		fail(f"drill state has no {key}")
	return value


def read_snapshot(path, phase):
	if not os.path.exists(path):
		fail(f"{os.path.basename(path)} is missing (run baseline-{phase})")
	with open(path, encoding="utf-8") as handle:
		snapshot = json.load(handle)
	if not isinstance(snapshot, dict) or sorted(snapshot) != sorted(SNAPSHOT_KEYS):
		fail(f"{os.path.basename(path)} is not a restore-drill-baseline.mjs snapshot")
	if snapshot["phase"] != phase or snapshot["status"] != "ready":
		fail(f"{os.path.basename(path)} is not a ready '{phase}' snapshot")
	return snapshot


def read_binding(path):
	binding = {}
	with open(path, encoding="utf-8") as handle:
		for line in handle:
			key, sep, value = line.rstrip("\n").partition("\t")
			if sep:
				binding[key] = value
	for key in ("source_sha", "image_id"):
		if key not in binding:
			fail(f"recovery-driver binding has no {key}")
	return binding


def assemble(drill_dir, registry_path, binding_path):
	values = read_vars(os.path.join(drill_dir, "vars"))
	phases = read_phases(os.path.join(drill_dir, "phases"))
	safe_failures = read_safe_failures(os.path.join(drill_dir, "safe-failures"))
	before = read_snapshot(os.path.join(drill_dir, "baseline-before.json"), "before")
	after = read_snapshot(os.path.join(drill_dir, "baseline-after.json"), "after")
	binding = read_binding(binding_path)

	registry_bytes = open(registry_path, "rb").read()
	if hashlib.sha256(registry_bytes).hexdigest() != need(values, "TARGET_REGISTRY_SHA256"):
		fail("the target registry differs from the one this drill's preflight resolved")
	registry = json.loads(registry_bytes)
	tag = need(values, "RESTORE_DRILL_TARGET")
	targets = [t for t in registry.get("targets", []) if isinstance(t, dict) and t.get("releaseTag") == tag]
	if len(targets) != 1:
		fail(f"unknown restore drill target {tag}")
	target = targets[0]
	for key in ("bffImageId", "staticImageId", "migrationLedgerSha256"):
		if not target.get(key):
			fail(f"restore drill target {tag} has no reviewed {key} pin")

	release_sha = need(values, "DRILL_SOURCE_SHA")
	if release_sha != target["releaseSourceSha"]:
		fail("drill source SHA is not the target's release source")
	if int(need(values, "PROTOCOL_VERSION")) != target["protocolVersion"]:
		fail("drill protocol is not the target's")
	if need(values, "EXPECTED_MIGRATION") != target["requiredMigrationVersion"]:
		fail("drill migration is not the target's")
	if need(values, "EXPECTED_LEDGER_SHA256") != target["migrationLedgerSha256"]:
		fail("drill ledger hash is not the target's")
	bff, static = need(values, "BFF_IMAGE"), need(values, "STATIC_IMAGE")
	if bff != target["bffImageId"] or static != target["staticImageId"]:
		fail("drill BFF/static images are not the target's reviewed pins")
	for snapshot in (before, after):
		if (snapshot["releaseTag"] != tag or snapshot["protocolVersion"] != target["protocolVersion"]
				or snapshot["appliedMigrationVersions"] != target["appliedMigrationVersions"]
				or snapshot["pendingMigrationVersions"] != []
				or snapshot["migrationLedgerSha256"] != target["migrationLedgerSha256"]):
			fail(f"baseline-{snapshot['phase']} does not match the target's protocol/migrations/ledger")

	driver_image, driver_sha = need(values, "RECOVERY_DRIVER_IMAGE"), need(values, "RECOVERY_DRIVER_SHA")
	if binding["image_id"] != driver_image or binding["source_sha"] != driver_sha:
		fail("the recovery-driver binding is not the driver this drill used")
	if not IMAGE_ID.fullmatch(driver_image) or not SOURCE_SHA.fullmatch(driver_sha):
		fail("the recovery-driver identity is malformed")

	test_image, edge_image = need(values, "TEST_IMAGE_ID"), need(values, "EDGE_IMAGE_ID")
	test_sha = need(values, "TEST_IMAGE_SOURCE_SHA")

	ok = lambda name, status="ok": phases.get(name) == status  # noqa: E731
	flag = lambda key: values.get(key) == "true"  # noqa: E731
	both_baselines = ok("baseline-before") and ok("baseline-after") \
		and before["unvalidatedConstraintCount"] == 0 and after["unvalidatedConstraintCount"] == 0
	workflows = ok("playwright", "passed")
	probes = ok("rollback")
	checks = {
		"structural": ok("validate") and both_baselines,
		"readiness": ok("validate"),
		"authenticatedSession": workflows and probes,
		"campaignReadWrite": workflows and probes,
		"characterReadWrite": workflows and probes,
		"inventoryInteraction": workflows and probes,
		"crossCharacterEffect": workflows,
		"authorizationDenial": workflows and probes,
		"returnToExactRelease": probes and bool(values.get("EXACT_RELEASE_RETURNED_AT")),
		"testServicesStopped": flag("TEST_SERVICES_STOPPED") and ok("cleanup"),
		"cleanup": ok("cleanup") and flag("PROD_UNCHANGED"),
		"temporaryCredentialsRemoved": flag("CREDENTIALS_REMOVED"),
	}

	evidence = {"schemaVersion": 1, "drillId": need(values, "DRILL_ID"), "operator": need(values, "DRILL_OPERATOR"),
		"releaseTag": tag}
	for field, key in TIMESTAMP_VARS:
		evidence[field] = need(values, key)
	evidence.update({
		"archiveFilename": need(values, "ARCHIVE_NAME"),
		"archiveSha256": need(values, "ARCHIVE_SHA"),
		"releaseSourceSha": release_sha,
		"testHarnessSourceSha": test_sha,
		"protocolVersion": before["protocolVersion"],
		"requiredMigrationVersion": target["requiredMigrationVersion"],
		"appliedMigrationVersions": before["appliedMigrationVersions"],
		"pendingMigrationVersions": before["pendingMigrationVersions"],
		"migrationLedgerSha256": before["migrationLedgerSha256"],
		"images": {
			"bff": bff,
			"static": static,
			"testHarness": test_image,
			"edge": edge_image,
			"recoveryOperations": driver_image,
			"bffSourceSha": release_sha,
			"testHarnessSourceSha": test_sha,
			"recoveryOperationsSourceSha": driver_sha,
		},
		"recoveryOperationsSourceSha": driver_sha,
		"evidenceFinalizerImageId": driver_image,
		"evidenceFinalizerSourceSha": driver_sha,
		"fixtureMode": "new-synthetic",
		"fixtureCollisionChecked": before["fixtureCollisionChecked"],
		"fixtureCollision": before["fixtureCollision"],
		"exactVersionImages": ok("validate") and probes,
		"authHarnessUnmodified": ok("harness") and test_sha == release_sha,
		"restoredAccountContinuity": False,
		"realProviderContinuity": False,
		"preFixtureBaseline": before,
		"postFixtureSnapshot": after,
		"checks": checks,
		"safeFailures": safe_failures,
	})
	return evidence


def main(argv):
	parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
	parser.add_argument("--drill-dir", required=True)
	parser.add_argument("--registry", required=True)
	parser.add_argument("--binding", required=True)
	parser.add_argument("--output", required=True)
	args = parser.parse_args(argv)
	try:
		evidence = assemble(args.drill_dir, args.registry, args.binding)
	except (AssemblyError, OSError, ValueError, KeyError, TypeError) as error:
		print(f"restore evidence assembly failed: {error}", file=sys.stderr)
		return 1
	data = (json.dumps(evidence, indent=2) + "\n").encode()
	fd = os.open(args.output, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
	with os.fdopen(fd, "wb") as handle:
		handle.write(data)
	unmet = sorted(name for name, passed in evidence["checks"].items() if passed is not True)
	print(json.dumps({"evidenceSha256": hashlib.sha256(data).hexdigest(), "checksNotPassed": unmet,
		"safeFailures": len(evidence["safeFailures"])}))
	return 0


if __name__ == "__main__":
	sys.exit(main(sys.argv[1:]))
