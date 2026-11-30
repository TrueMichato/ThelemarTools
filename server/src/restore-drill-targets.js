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
// Source-derived ledger digest of server/migrations 0001-0016 (the r18 schema), computed like every other ledger
// pin (getMigrationLedgerSha256 in migration-window-measurement.js) and re-derived by the Hub test suite.
// deploy/hub/restore-drill.sh reads this line for the r18 forward-copy leg and print-target-entry; keep its form.
export const SOURCE_0016_MIGRATION_LEDGER_SHA256 = "8dfeb6c9137561d82cda3e0a263be1ae04e8be9d4b0082c4872e72b001b91ba6";
// The only rollback-leg kind a protocol-7 / 0015+ target may use: the qualified fallback C manifest
// (release.sh recover_to_qualified_fallback), never a protocol-6 previous release.
export const QUALIFIED_FALLBACK_ROLLBACK_KIND = "qualified-fallback";
export const QUALIFIED_FALLBACK_PROTOCOL_VERSION = 7;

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

const TARGET_KEYS = [
	"releaseTag",
	"label",
	"releaseSourceSha",
	"protocolVersion",
	"requiredMigrationVersion",
	"appliedMigrationVersions",
	"migrationLedgerSha256",
	"bffImageId",
	"staticImageId",
];

// A protocol-7 or 0015+ target cannot be rolled back to a protocol-6 release: 0015 is not previous-app
// compatible, and protocol-6 binaries must never run against its schema. Its rollback leg is the qualified fallback.
export function requiresQualifiedFallbackRollback ({protocolVersion, requiredMigrationVersion}) {
	return protocolVersion >= QUALIFIED_FALLBACK_PROTOCOL_VERSION || Number(requiredMigrationVersion) >= 15;
}

function freezePreviousRelease (tag, previous) {
	assertKeys(previous, ["releaseTag", "label", "releaseSourceSha", "bffImageId", "staticImageId"], `${tag} previousRelease`);
	assertRegistry(RELEASE_TAG_PATTERN.test(previous.releaseTag), `${tag} previousRelease releaseTag is invalid.`);
	assertRegistry(LABEL_PATTERN.test(previous.label), `${tag} previousRelease label is invalid.`);
	assertRegistry(SOURCE_SHA_PATTERN.test(previous.releaseSourceSha), `${tag} previousRelease releaseSourceSha is invalid.`);
	checkImagePin(previous.bffImageId, `${tag} previousRelease bffImageId`);
	checkImagePin(previous.staticImageId, `${tag} previousRelease staticImageId`);
	return Object.freeze({...previous});
}

function freezeRollbackFallback (tag, fallback) {
	assertKeys(fallback, ["kind", "releaseTag", "label", "releaseSourceSha", "protocolVersion", "bffImageId", "staticImageId"], `${tag} rollbackFallback`);
	assertRegistry(fallback.kind === QUALIFIED_FALLBACK_ROLLBACK_KIND, `${tag} rollbackFallback kind must be "${QUALIFIED_FALLBACK_ROLLBACK_KIND}".`);
	assertRegistry(RELEASE_TAG_PATTERN.test(fallback.releaseTag), `${tag} rollbackFallback releaseTag is invalid.`);
	assertRegistry(LABEL_PATTERN.test(fallback.label), `${tag} rollbackFallback label is invalid.`);
	assertRegistry(SOURCE_SHA_PATTERN.test(fallback.releaseSourceSha), `${tag} rollbackFallback releaseSourceSha is invalid.`);
	assertRegistry(
		fallback.protocolVersion === QUALIFIED_FALLBACK_PROTOCOL_VERSION,
		`${tag} rollbackFallback protocolVersion must be ${QUALIFIED_FALLBACK_PROTOCOL_VERSION}.`,
	);
	checkImagePin(fallback.bffImageId, `${tag} rollbackFallback bffImageId`);
	checkImagePin(fallback.staticImageId, `${tag} rollbackFallback staticImageId`);
	return Object.freeze({...fallback});
}

function freezeTarget (target) {
	assertRegistry(target && typeof target === "object" && !Array.isArray(target), "target must be an object.");
	const hasPrevious = Object.hasOwn(target, "previousRelease");
	const hasFallback = Object.hasOwn(target, "rollbackFallback");
	assertRegistry(hasPrevious !== hasFallback, `${target.releaseTag} must have exactly one of previousRelease or rollbackFallback.`);
	assertKeys(target, [...TARGET_KEYS, hasFallback ? "rollbackFallback" : "previousRelease"], "target");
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
	if (requiresQualifiedFallbackRollback(target)) {
		assertRegistry(
			!hasPrevious,
			`${tag} (protocol ${target.protocolVersion}, migration ${target.requiredMigrationVersion}) must roll back to a qualified fallback: use rollbackFallback, not previousRelease.`,
		);
	} else {
		assertRegistry(
			!hasFallback,
			`${tag} (protocol ${target.protocolVersion}, migration ${target.requiredMigrationVersion}) must roll back to its previous release: use previousRelease, not rollbackFallback.`,
		);
	}
	const frozen = {...target, appliedMigrationVersions: Object.freeze([...target.appliedMigrationVersions])};
	if (hasFallback) frozen.rollbackFallback = freezeRollbackFallback(tag, target.rollbackFallback);
	else frozen.previousRelease = freezePreviousRelease(tag, target.previousRelease);
	return Object.freeze(frozen);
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
	if (target.rollbackFallback) {
		if (target.rollbackFallback.bffImageId === null) throw missing("fallback BFF image ID", hostGuidance);
		if (target.rollbackFallback.staticImageId === null) throw missing("fallback static image ID", hostGuidance);
	}
	return target;
}

export function resolveRestoreDrillTarget (releaseTag, options) {
	return requireRestoreDrillTargetPins(getRestoreDrillTarget(releaseTag, options));
}
