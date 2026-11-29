import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {
	DEFAULT_RECOVERY_FALLBACK_DESCRIPTOR,
	normalizeRecoveryFallbackDescriptor,
	parseRecoveryCompatibilityArgs,
	RecoveryFallbackDescriptorError,
} from "../../../server/scripts/check-recovery-compatibility.mjs";
import {SEMANTIC_MODIFIER_OPERATION_KINDS} from "../../../js/hub/hub-semantic-operations.js";
import {COUNTER_PACK_OPERATION_KINDS} from "./release-recovery-fixtures.js";

const checkerScript = fileURLToPath(new URL("../../../server/scripts/check-recovery-compatibility.mjs", import.meta.url));
const FALLBACK_C = {
	descriptorVersion: 1,
	namedModifierOperationKinds: [...new Set([...SEMANTIC_MODIFIER_OPERATION_KINDS, ...COUNTER_PACK_OPERATION_KINDS])],
	rulesCatalogVersions: [1, 2],
	legacyPeerTargetingKey: true,
};

function runChecker (args) {
	// Nothing listens on port 1: a run that got as far as connecting reports a query failure instead.
	return spawnSync(process.execPath, [checkerScript, ...args], {
		encoding: "utf8",
		env: {PATH: process.env.PATH, DATABASE_URL: "postgresql://hub_runtime:unused@127.0.0.1:1/hub", HUB_DATABASE_SSL: "false"},
		timeout: 30_000,
	});
}

describe("Campaign Hub recovery compatibility fallback descriptor", () => {
	it("defaults to fallback B: catalog 1 only, no legacy peerTargeting key, no v2 kinds", () => {
		expect(normalizeRecoveryFallbackDescriptor(undefined)).toEqual({
			descriptorVersion: 1,
			namedModifierOperationKinds: [],
			rulesCatalogVersions: [1],
			legacyPeerTargetingKey: false,
		});
		expect(normalizeRecoveryFallbackDescriptor(undefined)).toBe(DEFAULT_RECOVERY_FALLBACK_DESCRIPTOR);
		expect(Object.isFrozen(DEFAULT_RECOVERY_FALLBACK_DESCRIPTOR.namedModifierOperationKinds)).toBe(true);
	});

	it("accepts a protocol-7 fallback C reading catalogs 1 and 2 and the appended counter-pack kinds", () => {
		const normalized = normalizeRecoveryFallbackDescriptor(FALLBACK_C);
		expect(normalized).toEqual(FALLBACK_C);
		expect(normalized).not.toBe(FALLBACK_C);
	});

	it.each([
		["a non-object", []],
		["null", null],
		["a missing key", {descriptorVersion: 1, namedModifierOperationKinds: [], rulesCatalogVersions: [1]}],
		["an extra key", {...FALLBACK_C, catalog2Rules: []}],
		["an unknown version", {...FALLBACK_C, descriptorVersion: 2}],
		["a non-list kind set", {...FALLBACK_C, namedModifierOperationKinds: "named_modifier.add"}],
		["a malformed kind", {...FALLBACK_C, namedModifierOperationKinds: ["Named_Modifier.add"]}],
		["a duplicate kind", {...FALLBACK_C, namedModifierOperationKinds: ["hp.temp_grant", "hp.temp_grant"]}],
		["catalogs without 1", {...FALLBACK_C, rulesCatalogVersions: [2]}],
		["no catalogs", {...FALLBACK_C, rulesCatalogVersions: []}],
		["an unknown catalog 3", {...FALLBACK_C, rulesCatalogVersions: [1, 2, 3]}],
		["a skipped-to catalog 3", {...FALLBACK_C, rulesCatalogVersions: [1, 3]}],
		["a repeated catalog", {...FALLBACK_C, rulesCatalogVersions: [1, 1]}],
		["unordered catalogs", {...FALLBACK_C, rulesCatalogVersions: [2, 1]}],
		["a string catalog", {...FALLBACK_C, rulesCatalogVersions: [1, "2"]}],
		["a non-boolean legacy key", {...FALLBACK_C, legacyPeerTargetingKey: "true"}],
	])("refuses %s", (_label, descriptor) => {
		expect(() => normalizeRecoveryFallbackDescriptor(descriptor)).toThrow(RecoveryFallbackDescriptorError);
	});

	it("parses only the optional --fallback-descriptor argument", () => {
		const json = JSON.stringify(FALLBACK_C);
		expect(parseRecoveryCompatibilityArgs([])).toEqual({fallbackDescriptor: undefined});
		expect(parseRecoveryCompatibilityArgs([`--fallback-descriptor=${json}`])).toEqual({fallbackDescriptor: FALLBACK_C});
		expect(parseRecoveryCompatibilityArgs(["--fallback-descriptor", json])).toEqual({fallbackDescriptor: FALLBACK_C});
		for (const args of [
			["--fallback-descriptor"],
			["--fallback-descriptor=not json"],
			["--fallback", json],
			[`--fallback-descriptor=${json}`, "--verbose"],
			["--fallback-descriptor", json, json],
		]) {
			expect(() => parseRecoveryCompatibilityArgs(args)).toThrow(RecoveryFallbackDescriptorError);
		}
	});

	it("refuses an invalid descriptor before connecting, with its own stable error", () => {
		for (const args of [
			["--fallback-descriptor", JSON.stringify({...FALLBACK_C, rulesCatalogVersions: [1, 2, 3]})],
			["--fallback-descriptor=nope"],
			["--unexpected"],
		]) {
			const run = runChecker(args);
			expect({args, status: run.status, stdout: run.stdout, stderr: run.stderr}).toEqual({
				args,
				status: 1,
				stdout: "",
				stderr: "RECOVERY_FALLBACK_DESCRIPTOR_INVALID\n",
			});
		}
		// A valid descriptor (and no argument at all) gets as far as the database.
		for (const args of [[], ["--fallback-descriptor", JSON.stringify(FALLBACK_C)]]) {
			const run = runChecker(args);
			expect({args, status: run.status, stdout: run.stdout, stderr: run.stderr}).toEqual({
				args,
				status: 1,
				stdout: "",
				stderr: "RECOVERY_COMPATIBILITY_QUERY_FAILED\n",
			});
		}
	});
});
