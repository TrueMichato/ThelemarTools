import fs from "node:fs";

// Reviewed restore-drill target registry. One entry per Hub release that a restore drill may be credited
// against; every pin is exact. A `null` image pin is a host-only fact that has not been captured and landed
// in a reviewed commit yet, so any drill against that target fails closed until it is.
//
// The r11f `migrationLedgerSha256` is kept byte-for-byte as historically pinned. It does not reproduce from
// the r11f migration files (it hashes a fixture whose 0009 checksum has 65 hex digits; the source-derived
// 0001-0009 digest is SOURCE_0009_MIGRATION_LEDGER_SHA256 in migration-window-measurement.js), so no real
// r11f restore can satisfy it. New targets are pinned from the source migration files and re-derived by the
// Hub test suite.
export const RESTORE_DRILL_TARGETS_URL = new URL("./restore-drill-targets.json", import.meta.url);
export const RESTORE_DRILL_TARGET_ENV = "RESTORE_DRILL_TARGET";

const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const SOURCE_SHA_PATTERN = /^[0-9a-f]{40}$/;
const IMAGE_ID_PATTERN = /^sha256:[0-9a-f]{64}$/;
const RELEASE_TAG_PATTERN = /^hub-[A-Za-z0-9._-]+$/;
const MIGRATION_VERSION_PATTERN = /^\d{4}$/;
// Release labels such as "r14b" or "r15.2": alphanumeric runs joined by single dots, at most 16 characters.
const LABEL_PATTERN = /^(?=.{1,16}$)[A-Za-z0-9]+(?:\.[A-Za-z0-9]+)*$/;

function assertRegistry (condition, message) {
	if (!condition) throw new Error(`Restore drill target registry is invalid: ${message}`);
}

function assertKeys (value, keys, label) {
	assertRegistry(value && typeof value === "object" && !Array.isArray(value), `${label} must be an object.`);
	assertRegistry(Object.keys(value).sort().join(",") === [...keys].sort().join(","), `${label} has unexpected fields.`);
}

function checkImagePin (value, label) {
	assertRegistry(value === null || IMAGE_ID_PATTERN.test(value), `${label} must be null or an exact sha256 image ID.`);
}

function freezeTarget (target) {
	assertKeys(target, [
		"releaseTag",
		"label",
		"releaseSourceSha",
		"protocolVersion",
		"requiredMigrationVersion",
		"appliedMigrationVersions",
		"migrationLedgerSha256",
		"bffImageId",
		"staticImageId",
		"previousRelease",
	], "target");
	const tag = target.releaseTag;
	assertRegistry(RELEASE_TAG_PATTERN.test(tag), "target releaseTag is invalid.");
	assertRegistry(LABEL_PATTERN.test(target.label), `${tag} label is invalid.`);
	assertRegistry(SOURCE_SHA_PATTERN.test(target.releaseSourceSha), `${tag} releaseSourceSha is invalid.`);
	assertRegistry(Number.isInteger(target.protocolVersion) && target.protocolVersion > 0, `${tag} protocolVersion is invalid.`);
	assertRegistry(MIGRATION_VERSION_PATTERN.test(target.requiredMigrationVersion), `${tag} requiredMigrationVersion is invalid.`);
	const expectedVersions = Array.from(
		{length: Number(target.requiredMigrationVersion)},
		(_, index) => String(index + 1).padStart(4, "0"),
	);
	assertRegistry(
		JSON.stringify(target.appliedMigrationVersions) === JSON.stringify(expectedVersions),
		`${tag} appliedMigrationVersions must be exactly 0001-${target.requiredMigrationVersion}.`,
	);
	assertRegistry(
		target.migrationLedgerSha256 === null || SHA256_PATTERN.test(target.migrationLedgerSha256),
		`${tag} migrationLedgerSha256 must be null or a SHA-256 digest.`,
	);
	checkImagePin(target.bffImageId, `${tag} bffImageId`);
	checkImagePin(target.staticImageId, `${tag} staticImageId`);
	const previous = target.previousRelease;
	assertKeys(previous, ["releaseTag", "label", "releaseSourceSha", "bffImageId", "staticImageId"], `${tag} previousRelease`);
	assertRegistry(RELEASE_TAG_PATTERN.test(previous.releaseTag), `${tag} previousRelease releaseTag is invalid.`);
	assertRegistry(LABEL_PATTERN.test(previous.label), `${tag} previousRelease label is invalid.`);
	assertRegistry(SOURCE_SHA_PATTERN.test(previous.releaseSourceSha), `${tag} previousRelease releaseSourceSha is invalid.`);
	checkImagePin(previous.bffImageId, `${tag} previousRelease bffImageId`);
	checkImagePin(previous.staticImageId, `${tag} previousRelease staticImageId`);
	return Object.freeze({
		...target,
		appliedMigrationVersions: Object.freeze([...target.appliedMigrationVersions]),
		previousRelease: Object.freeze({...previous}),
	});
}

export function parseRestoreDrillTargetRegistry (registry) {
	assertKeys(registry, ["schemaVersion", "defaultTarget", "legacyTarget", "targets"], "registry");
	assertRegistry(registry.schemaVersion === 1, "unsupported schemaVersion.");
	assertRegistry(Array.isArray(registry.targets) && registry.targets.length > 0, "targets are required.");
	const targets = new Map();
	for (const entry of registry.targets) {
		const target = freezeTarget(entry);
		assertRegistry(!targets.has(target.releaseTag), `duplicate target ${target.releaseTag}.`);
		targets.set(target.releaseTag, target);
	}
	assertRegistry(targets.has(registry.defaultTarget), "defaultTarget is not a registered target.");
	assertRegistry(targets.has(registry.legacyTarget), "legacyTarget is not a registered target.");
	return Object.freeze({
		defaultTarget: registry.defaultTarget,
		legacyTarget: registry.legacyTarget,
		targets,
	});
}

const REGISTRY = parseRestoreDrillTargetRegistry(JSON.parse(fs.readFileSync(RESTORE_DRILL_TARGETS_URL, "utf8")));

// New drills default to the currently deployed release.
export const DEFAULT_RESTORE_DRILL_TARGET = REGISTRY.defaultTarget;
// Restore evidence written before the registry existed carries no releaseTag and was pinned to r11f.
export const LEGACY_RESTORE_DRILL_TARGET = REGISTRY.legacyTarget;

export function getRestoreDrillTargetTags () {
	return [...REGISTRY.targets.keys()];
}

export function getRestoreDrillTarget (releaseTag, {registry = REGISTRY} = {}) {
	if (typeof releaseTag !== "string" || !registry.targets.has(releaseTag)) {
		throw new Error(`Unknown restore drill target ${JSON.stringify(releaseTag)}; it must be a reviewed entry in server/src/restore-drill-targets.json.`);
	}
	return registry.targets.get(releaseTag);
}

// Every pin a completed drill is validated against must be reviewed and present. Missing host-only image
// IDs are never inferred: the operator captures them read-only and lands a reviewed commit.
export function requireRestoreDrillTargetPins (target) {
	const missing = (what, guidance) => new Error(
		`Restore drill target ${target.releaseTag} has no reviewed ${what} pin; ${guidance}`,
	);
	const hostGuidance = "capture it read-only (see backup-restore.md) and land a reviewed commit.";
	if (target.migrationLedgerSha256 === null) {
		throw missing("migration ledger SHA-256", "derive it from the release's migration files and land a reviewed commit.");
	}
	if (target.bffImageId === null) throw missing("BFF image ID", hostGuidance);
	if (target.staticImageId === null) throw missing("static image ID", hostGuidance);
	return target;
}

export function resolveRestoreDrillTarget (releaseTag, options) {
	return requireRestoreDrillTargetPins(getRestoreDrillTarget(releaseTag, options));
}
