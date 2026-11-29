import {spawnSync} from "node:child_process";
import fs from "node:fs";
import {fileURLToPath} from "node:url";
import {
	DEFAULT_RECOVERY_FALLBACK_DESCRIPTOR,
	normalizeRecoveryFallbackDescriptor,
	parseRecoveryCompatibilityArgs,
	RecoveryFallbackDescriptorError,
} from "../../../server/scripts/check-recovery-compatibility.mjs";
import {SEMANTIC_MODIFIER_OPERATION_KINDS} from "../../../js/hub/hub-semantic-operations.js";
import {createSemanticOperationRegistry} from "../../../server/src/semantic-operation-registry.js";
import {
	COUNTER_PACK_OPERATION_KINDS,
	FALLBACK_TEMPLATE_CONTRACTS_SOURCE_PATH,
	R18_FROZEN_SEMANTIC_MODIFIER_OPERATION_KINDS,
	getEffectTemplateIds,
	makeFallbackCSourceTemplateContracts,
	makeRecoveryContract,
} from "./release-recovery-fixtures.js";

const checkerScript = fileURLToPath(new URL("../../../server/scripts/check-recovery-compatibility.mjs", import.meta.url));
const FALLBACK_B_CONTRACTS = makeRecoveryContract().sourceTemplateContracts;
const FALLBACK_C = {
	descriptorVersion: 2,
	sourceTemplateContracts: makeFallbackCSourceTemplateContracts(),
	namedModifierOperationKinds: [...new Set([...SEMANTIC_MODIFIER_OPERATION_KINDS, ...COUNTER_PACK_OPERATION_KINDS])],
	rulesCatalogVersions: [1, 2],
	legacyPeerTargetingKey: true,
};
const FALLBACK_C_V1 = {
	descriptorVersion: 1,
	namedModifierOperationKinds: FALLBACK_C.namedModifierOperationKinds,
	rulesCatalogVersions: [1, 2],
	legacyPeerTargetingKey: true,
};
const HEALING_WORD = FALLBACK_C.sourceTemplateContracts.find(contract => contract.effectTemplateId === "spell.healing-word.heal");
const MASS_HEALING_WORD = FALLBACK_C.sourceTemplateContracts.find(contract => contract.effectTemplateId === "spell.mass-healing-word.heal");
const LAY_ON_HANDS = FALLBACK_C.sourceTemplateContracts.find(contract => contract.effectTemplateId === "ability.lay-on-hands.heal");

/** FALLBACK_C with its first Healing Word, Mass Healing Word or Lay on Hands contract replaced. */
function withContract (original, replacement) {
	return {
		...FALLBACK_C,
		sourceTemplateContracts: FALLBACK_C.sourceTemplateContracts.map(contract => contract === original ? replacement : contract),
	};
}

function runChecker (args) {
	// Nothing listens on port 1: a run that got as far as connecting reports a query failure instead.
	return spawnSync(process.execPath, [checkerScript, ...args], {
		encoding: "utf8",
		env: {PATH: process.env.PATH, DATABASE_URL: "postgresql://hub_runtime:unused@127.0.0.1:1/hub", HUB_DATABASE_SSL: "false"},
		timeout: 30_000,
	});
}

describe("Campaign Hub recovery compatibility fallback descriptor", () => {
	it("defaults to fallback B: its eight source templates, catalog 1 only, no legacy peerTargeting key, no v2 kinds", () => {
		expect(normalizeRecoveryFallbackDescriptor(undefined)).toEqual({
			descriptorVersion: 2,
			sourceTemplateContracts: FALLBACK_B_CONTRACTS,
			namedModifierOperationKinds: [],
			rulesCatalogVersions: [1],
			legacyPeerTargetingKey: false,
		});
		expect(normalizeRecoveryFallbackDescriptor(undefined)).toBe(DEFAULT_RECOVERY_FALLBACK_DESCRIPTOR);
		expect(Object.isFrozen(DEFAULT_RECOVERY_FALLBACK_DESCRIPTOR.namedModifierOperationKinds)).toBe(true);
		expect(Object.isFrozen(DEFAULT_RECOVERY_FALLBACK_DESCRIPTOR.sourceTemplateContracts)).toBe(true);
		expect(Object.isFrozen(DEFAULT_RECOVERY_FALLBACK_DESCRIPTOR.sourceTemplateContracts[7].sourceCost.component.featureRef)).toBe(true);
	});

	it("accepts a protocol-7 fallback C serving Group 1, catalogs 1 and 2 and the appended counter-pack kinds", () => {
		expect(FALLBACK_C.sourceTemplateContracts).toHaveLength(26);
		const normalized = normalizeRecoveryFallbackDescriptor(FALLBACK_C);
		expect(normalized).toEqual(FALLBACK_C);
		expect(normalized).not.toBe(FALLBACK_C);
		expect(Object.isFrozen(normalized.sourceTemplateContracts[25].targetCount)).toBe(true);
	});

	it("accepts the frozen r18 sixteen-kind list, including the underscored kinds, and keeps its order", () => {
		const normalized = normalizeRecoveryFallbackDescriptor({...FALLBACK_C, namedModifierOperationKinds: [...R18_FROZEN_SEMANTIC_MODIFIER_OPERATION_KINDS]});
		expect(normalized.namedModifierOperationKinds).toEqual([...R18_FROZEN_SEMANTIC_MODIFIER_OPERATION_KINDS]);
		expect(normalized.namedModifierOperationKinds).toContain("death_save.set");
		expect(() => normalizeRecoveryFallbackDescriptor({
			...FALLBACK_C,
			namedModifierOperationKinds: [...R18_FROZEN_SEMANTIC_MODIFIER_OPERATION_KINDS, "death_save.set"],
		})).toThrow(RecoveryFallbackDescriptorError);
	});

	it("keeps a version-1 descriptor at fallback B's source templates", () => {
		expect(normalizeRecoveryFallbackDescriptor(FALLBACK_C_V1)).toEqual({
			...FALLBACK_C_V1,
			descriptorVersion: 2,
			sourceTemplateContracts: FALLBACK_B_CONTRACTS,
		});
		expect(() => normalizeRecoveryFallbackDescriptor({...FALLBACK_C_V1, sourceTemplateContracts: FALLBACK_C.sourceTemplateContracts}))
			.toThrow(RecoveryFallbackDescriptorError);
	});

	it("accepts a fallback serving only some templates, and none", () => {
		expect(normalizeRecoveryFallbackDescriptor({...FALLBACK_C, sourceTemplateContracts: [HEALING_WORD]}).sourceTemplateContracts)
			.toEqual([HEALING_WORD]);
		expect(normalizeRecoveryFallbackDescriptor({...FALLBACK_C, sourceTemplateContracts: []}).sourceTemplateContracts).toEqual([]);
	});

	it.each([
		["a non-list contract set", {...FALLBACK_C, sourceTemplateContracts: {}}],
		["a non-object contract", {...FALLBACK_C, sourceTemplateContracts: [null]}],
		["a duplicate contract", {...FALLBACK_C, sourceTemplateContracts: [HEALING_WORD, structuredClone(HEALING_WORD)]}],
		["a contract with an extra key", withContract(HEALING_WORD, {...HEALING_WORD, note: "x"})],
		["a contract without a target count", withContract(HEALING_WORD, (({targetCount, ...rest}) => rest)(HEALING_WORD))],
		["an unknown source entity type", withContract(HEALING_WORD, {...HEALING_WORD, sourceEntity: {...HEALING_WORD.sourceEntity, type: "item"}})],
		["a source entity with an extra key", withContract(HEALING_WORD, {...HEALING_WORD, sourceEntity: {...HEALING_WORD.sourceEntity, name: "x"}})],
		["an uppercase source uid", withContract(HEALING_WORD, {...HEALING_WORD, sourceEntity: {...HEALING_WORD.sourceEntity, uid: "Healing Word|PHB"}})],
		["a padded source uid", withContract(HEALING_WORD, {...HEALING_WORD, sourceEntity: {...HEALING_WORD.sourceEntity, uid: " healing word|phb"}})],
		["an empty source version", withContract(HEALING_WORD, {...HEALING_WORD, sourceEntity: {...HEALING_WORD.sourceEntity, version: ""}})],
		["a malformed effect template id", withContract(HEALING_WORD, {...HEALING_WORD, effectTemplateId: "Spell Healing Word"})],
		["an unknown choice kind", withContract(HEALING_WORD, {...HEALING_WORD, choice: {kind: "free"}})],
		["a spell-slot choice below level 1", withContract(HEALING_WORD, {...HEALING_WORD, choice: {...HEALING_WORD.choice, minimumLevel: 0}})],
		["a spell-slot choice above level 9", withContract(HEALING_WORD, {...HEALING_WORD, choice: {...HEALING_WORD.choice, maximumLevel: 10}})],
		["an inverted spell-slot range", withContract(HEALING_WORD, {...HEALING_WORD, choice: {...HEALING_WORD.choice, minimumLevel: 5, maximumLevel: 4}})],
		["a fractional spell level", withContract(HEALING_WORD, {...HEALING_WORD, choice: {...HEALING_WORD.choice, minimumLevel: 1.5}})],
		["a spell-slot choice with an extra key", withContract(HEALING_WORD, {...HEALING_WORD, choice: {...HEALING_WORD.choice, minimum: 1}})],
		["an integer amount below 1", withContract(LAY_ON_HANDS, {...LAY_ON_HANDS, choice: {...LAY_ON_HANDS.choice, minimum: 0}})],
		["an inverted integer amount", withContract(LAY_ON_HANDS, {...LAY_ON_HANDS, choice: {...LAY_ON_HANDS.choice, minimum: 101}})],
		["an unbounded integer amount", withContract(LAY_ON_HANDS, {...LAY_ON_HANDS, choice: {...LAY_ON_HANDS.choice, maximum: 1_000_000}})],
		["a source-cost version 2", withContract(HEALING_WORD, {...HEALING_WORD, sourceCost: {...HEALING_WORD.sourceCost, version: 2}})],
		["a source cost with an extra key", withContract(HEALING_WORD, {...HEALING_WORD, sourceCost: {...HEALING_WORD.sourceCost, components: []}})],
		["a spell-slot cost of two slots", withContract(HEALING_WORD, {...HEALING_WORD, sourceCost: {version: 1, component: {...HEALING_WORD.sourceCost.component, amount: 2}}})],
		["a pact-slot cost", withContract(HEALING_WORD, {...HEALING_WORD, sourceCost: {version: 1, component: {...HEALING_WORD.sourceCost.component, pool: "pact"}}})],
		["a fixed slot level", withContract(HEALING_WORD, {...HEALING_WORD, sourceCost: {version: 1, component: {...HEALING_WORD.sourceCost.component, level: 1}}})],
		["a spell-slot cost for an amount choice", withContract(LAY_ON_HANDS, {...LAY_ON_HANDS, sourceCost: HEALING_WORD.sourceCost})],
		["a feature-use cost for a spell-slot choice", withContract(HEALING_WORD, {...HEALING_WORD, sourceCost: LAY_ON_HANDS.sourceCost})],
		["a feature-use cost with a fixed resource", withContract(LAY_ON_HANDS, {...LAY_ON_HANDS, sourceCost: {version: 1, component: {...LAY_ON_HANDS.sourceCost.component, resourceId: "pool-1"}}})],
		["a feature reference with an extra key", withContract(LAY_ON_HANDS, {...LAY_ON_HANDS, sourceCost: {version: 1, component: {...LAY_ON_HANDS.sourceCost.component, featureRef: {uid: "lay on hands|xphb", source: "XPHB"}}}})],
		["an uppercase feature reference", withContract(LAY_ON_HANDS, {...LAY_ON_HANDS, sourceCost: {version: 1, component: {...LAY_ON_HANDS.sourceCost.component, featureRef: {uid: "Lay on Hands|XPHB"}}}})],
		["a target minimum of 2", withContract(MASS_HEALING_WORD, {...MASS_HEALING_WORD, targetCount: {minimum: 2, maximum: 6}})],
		["a target maximum of 0", withContract(HEALING_WORD, {...HEALING_WORD, targetCount: {minimum: 1, maximum: 0}})],
		["a target maximum above the schema's 8", withContract(MASS_HEALING_WORD, {...MASS_HEALING_WORD, targetCount: {minimum: 1, maximum: 9}})],
		["a false target no-op flag", withContract(MASS_HEALING_WORD, {...MASS_HEALING_WORD, allowTargetNoOp: false})],
		["a target no-op flag on a singular template", withContract(HEALING_WORD, {...HEALING_WORD, allowTargetNoOp: true})],
		["a multi-target amount choice", withContract(LAY_ON_HANDS, {...LAY_ON_HANDS, targetCount: {minimum: 1, maximum: 6}, allowTargetNoOp: true})],
	])("refuses source-template contracts with %s", (_label, descriptor) => {
		expect(() => normalizeRecoveryFallbackDescriptor(descriptor)).toThrow(RecoveryFallbackDescriptorError);
	});

	it.each([
		["a non-object", []],
		["null", null],
		["a missing key", {descriptorVersion: 1, namedModifierOperationKinds: [], rulesCatalogVersions: [1]}],
		["a version-2 descriptor without source templates", {...FALLBACK_C_V1, descriptorVersion: 2}],
		["an extra key", {...FALLBACK_C, catalog2Rules: []}],
		["an unknown version", {...FALLBACK_C, descriptorVersion: 3}],
		["a string version", {...FALLBACK_C, descriptorVersion: "2"}],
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
			["--fallback-descriptor", JSON.stringify(withContract(MASS_HEALING_WORD, {...MASS_HEALING_WORD, allowTargetNoOp: false}))],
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
		for (const args of [[], ["--fallback-descriptor", JSON.stringify(FALLBACK_C)], ["--fallback-descriptor", JSON.stringify(FALLBACK_C_V1)]]) {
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

describe("Campaign Hub recovery fallback template-contract source declaration", () => {
	const declaration = JSON.parse(fs.readFileSync(new URL(`../../../${FALLBACK_TEMPLATE_CONTRACTS_SOURCE_PATH}`, import.meta.url), "utf8"));
	const getKey = ({sourceEntity, effectTemplateId}) => [sourceEntity.type, sourceEntity.uid, sourceEntity.version, effectTemplateId].join("|");

	it("is the closed, ordered list of B's contracts followed by Group 1's, with its effect template IDs", () => {
		expect(Object.keys(declaration)).toEqual(["contractVersion", "sourceTemplateContracts", "effectTemplateIds"]);
		expect(declaration.contractVersion).toBe(1);
		expect(declaration.sourceTemplateContracts).toEqual(makeFallbackCSourceTemplateContracts());
		expect(declaration.sourceTemplateContracts.slice(0, FALLBACK_B_CONTRACTS.length)).toEqual(FALLBACK_B_CONTRACTS);
		expect(declaration.effectTemplateIds).toEqual(getEffectTemplateIds(declaration.sourceTemplateContracts));
		expect(normalizeRecoveryFallbackDescriptor({...FALLBACK_C, sourceTemplateContracts: declaration.sourceTemplateContracts}).sourceTemplateContracts)
			.toEqual(declaration.sourceTemplateContracts);
	});

	it("declares exactly the production semantic registry's templates and target-set maxima", () => {
		const registry = createSemanticOperationRegistry();
		expect(new Set(declaration.sourceTemplateContracts.map(getKey))).toEqual(new Set(registry._templates.keys()));
		for (const contract of declaration.sourceTemplateContracts) {
			const template = registry.getTemplate(contract);
			expect({key: getKey(contract), maximum: contract.targetCount.maximum, allowTargetNoOp: contract.allowTargetNoOp === true})
				.toEqual({key: getKey(contract), maximum: template.multiTarget?.maxTargets ?? 1, allowTargetNoOp: !!template.multiTarget});
		}
	});
});
