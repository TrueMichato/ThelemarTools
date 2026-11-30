import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {getReviewedPeerSpellConditionTemplateId, REVIEWED_PEER_SPELLS} from "../../../js/hub/hub-reviewed-peer-spells.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

/** Source declarations a protocol-7 fallback tree carries and the release helper reads by Git object. */
export const CAMPAIGN_RULES_SOURCE_PATH = "js/hub/hub-campaign-rules.js";
export const FALLBACK_TEMPLATE_CONTRACTS_SOURCE_PATH = "server/src/recovery-fallback-template-contracts.json";

export const RECOVERY_CONFIGURATION_FIELDS = Object.freeze([
	"HUB_PEER_SOURCE_COSTS_CAMPAIGN_IDS",
	"HUB_MULTI_TARGET_OPERATIONS_CAMPAIGN_IDS",
	"HUB_AUTH_PROVIDERS",
	"HUB_AUTH_EMERGENCY_DISABLED_PROVIDERS",
	"HUB_IDENTITY_RETENTION_REQUIRED_PROVIDERS",
]);

export const NAMED_MODIFIER_OPERATION_KINDS = Object.freeze([
	"named_modifier.add",
	"named_modifier.update",
	"named_modifier.remove",
]);

/** The six v2 kinds migration 0016 admits, in `SEMANTIC_MODIFIER_OPERATION_KINDS` source order. */
export const NAMED_MODIFIER_V2_OPERATION_KINDS = Object.freeze([
	"named_modifier.add",
	"named_modifier.update",
	"named_modifier.remove",
	"effect_group.apply",
	"effect_group.remove",
	"hp.temp_grant",
]);

/** Planned counter-pack kinds; a flat list so that lane can append without restructuring these fixtures. */
export const COUNTER_PACK_OPERATION_KINDS = Object.freeze([
	"hp.temp_set",
	"inspiration.set",
	"exhaustion.adjust",
	"resource.spend",
	"resource.restore",
	"pact_slot.spend",
	"pact_slot.restore",
	"hit_dice.spend",
	"hit_dice.restore",
	"death_save.set",
]);

/**
 * The frozen r18 `SEMANTIC_MODIFIER_OPERATION_KINDS`, written out literally rather than composed from the lists
 * above, so an accidental reorder of either building block cannot silently move the expected r18 value.
 */
export const R18_FROZEN_SEMANTIC_MODIFIER_OPERATION_KINDS = Object.freeze([
	"named_modifier.add",
	"named_modifier.update",
	"named_modifier.remove",
	"effect_group.apply",
	"effect_group.remove",
	"hp.temp_grant",
	"hp.temp_set",
	"inspiration.set",
	"exhaustion.adjust",
	"resource.spend",
	"resource.restore",
	"pact_slot.spend",
	"pact_slot.restore",
	"hit_dice.spend",
	"hit_dice.restore",
	"death_save.set",
]);

/** The counter pack's derived declarations that follow the kind list in its `hub-semantic-operations.js`. */
export const COUNTER_PACK_DERIVED_SEMANTIC_DECLARATIONS = Object.freeze([
	"export const SEMANTIC_COUNTER_OPERATION_KINDS = Object.freeze(SEMANTIC_MODIFIER_OPERATION_KINDS.slice(6));",
	"export const SEMANTIC_TEMP_HP_GRANT_MAX = 200;",
	"export const SEMANTIC_COUNTER_HIT_DICE = Object.freeze([\"d6\", \"d8\", \"d10\", \"d12\"]);",
]);

export function makeRecoveryContract () {
	return {
		peerTemplateRegistryVersions: ["peer-effects-v1"],
		multiTargetTemplateRegistryVersions: ["multi-target-effects-v1"],
		sourceTemplateContracts: [
			...["phb", "xphb"].map(source => ({
				sourceEntity: {type: "spell", uid: `cure wounds|${source}`, version: source === "phb" ? "phb-2014-v1" : "xphb-2024-v1"},
				effectTemplateId: "spell.cure-wounds.heal",
				choice: {kind: "spellSlot", minimumLevel: 1, maximumLevel: 9},
				sourceCost: {version: 1, component: {kind: "spell_slot", pool: "standard", level: "choice.castLevel", amount: 1}},
				targetCount: {minimum: 1, maximum: 1},
			})),
			...["phb", "xphb"].map(source => ({
				sourceEntity: {type: "spell", uid: `healing word|${source}`, version: source === "phb" ? "phb-2014-v1" : "xphb-2024-v1"},
				effectTemplateId: "spell.healing-word.heal",
				choice: {kind: "spellSlot", minimumLevel: 1, maximumLevel: 9},
				sourceCost: {version: 1, component: {kind: "spell_slot", pool: "standard", level: "choice.castLevel", amount: 1}},
				targetCount: {minimum: 1, maximum: 1},
			})),
			...["phb", "xphb"].map(source => ({
				sourceEntity: {type: "spell", uid: `mass healing word|${source}`, version: source === "phb" ? "phb-2014-v1" : "xphb-2024-v1"},
				effectTemplateId: "spell.mass-healing-word.heal",
				choice: {kind: "spellSlot", minimumLevel: 3, maximumLevel: 9},
				sourceCost: {version: 1, component: {kind: "spell_slot", pool: "standard", level: "choice.castLevel", amount: 1}},
				targetCount: {minimum: 1, maximum: 6},
				allowTargetNoOp: true,
			})),
			...["lay on hands|xphb", "lay on hands|paladin|xphb|1"].map(uid => ({
				sourceEntity: {type: "ability", uid: "lay on hands|xphb", version: "xphb-2024-v1"},
				effectTemplateId: "ability.lay-on-hands.heal",
				choice: {kind: "integerAmount", minimum: 1, maximum: 100},
				sourceCost: {
					version: 1,
					component: {
						kind: "feature_use",
						resourceId: "exact-persisted-resource",
						featureRef: {uid},
						amount: "choice.amount",
					},
				},
				targetCount: {minimum: 1, maximum: 1},
			})),
		],
		effectTemplateIds: [
			"spell.cure-wounds.heal",
			"spell.healing-word.heal",
			"spell.mass-healing-word.heal",
			"ability.lay-on-hands.heal",
		],
		workflows: {
			healingWord: true,
			layOnHands: true,
			exactReplay: true,
			resourceMirrors: true,
			privacy: true,
			multiTargetLifecycle: true,
			sourceTemplateMatrix: true,
			layOnHandsMinimum: 1,
			layOnHandsMaximum: 100,
			layOnHandsBoundaryCases: [1, 11, 100],
			exactReplayCases: ["healingWordPHB", "healingWordXPHB", "layOnHands11", "layOnHands100"],
			multiTargetMaximum: 6,
		},
		configurationScope: "current-exact-campaign-configuration",
	};
}

/**
 * The r15 Group 1 source-template contracts (Prayer of Healing, Mass Cure Wounds, Heal, Lesser and Greater Restoration),
 * derived from the reviewed peer-spell definitions the registry is built from, in registry order.
 */
export function makeGroup1SourceTemplateContracts () {
	return REVIEWED_PEER_SPELLS.flatMap(definition => {
		const effectTemplateIds = definition.conditions
			? definition.conditions.map(condition => getReviewedPeerSpellConditionTemplateId({definition, condition}))
			: [definition.effectTemplateId];
		return effectTemplateIds.map(effectTemplateId => ({
			sourceEntity: {...definition.sourceEntity},
			effectTemplateId,
			choice: {kind: "spellSlot", minimumLevel: definition.level, maximumLevel: 9},
			sourceCost: {version: 1, component: {kind: "spell_slot", pool: "standard", level: "choice.castLevel", amount: 1}},
			targetCount: {minimum: 1, maximum: definition.maxTargets},
			...(definition.maxTargets > 1 ? {allowTargetNoOp: true} : {}),
		}));
	});
}

/** Fallback B's contracts followed by Group 1's: what the frozen protocol-7 fallback C serves. */
export function makeFallbackCSourceTemplateContracts () {
	return [...makeRecoveryContract().sourceTemplateContracts, ...makeGroup1SourceTemplateContracts()];
}

/** The ordered, de-duplicated effect template IDs a list of source-template contracts serves. */
export function getEffectTemplateIds (contracts) {
	return [...new Set(contracts.map(contract => contract.effectTemplateId))];
}

/** The catalog-1/2 rules-policy history proof fallback C carries (both stash switch states by default). */
export function makeRulesPolicyHistory ({
	catalogVersions = [1, 2],
	catalog2Rules = ["peer-targeting.enabled", "inventory.stash.self-service-withdrawals"],
	legacyPeerTargetingKey = true,
	rulesPolicy = [true],
	stashSelfServiceWithdraw = [false, true],
} = {}) {
	return {
		catalogVersions: [...catalogVersions],
		catalog2Rules: [...catalog2Rules],
		legacyPeerTargetingKey,
		workflows: {
			activeCatalog2Context: true,
			historicalCatalog2Read: true,
			stashWithdrawReplay: true,
			peerTargetingOffEnforced: true,
		},
		switchStatesQualified: {rulesPolicy: [...rulesPolicy], stashSelfServiceWithdraw: [...stashSelfServiceWithdraw]},
	};
}

/**
 * Fallback C's protocol-7 contract: B's workflows plus the ADR 0023 named-modifier v2 history proof, the Group 1
 * source-template contracts, and the catalog-2 rules-policy history.
 */
export function makeProtocol7RecoveryContract ({
	operationKinds = NAMED_MODIFIER_OPERATION_KINDS,
	sourceTemplateContracts = makeFallbackCSourceTemplateContracts(),
	rulesPolicyHistory = makeRulesPolicyHistory(),
} = {}) {
	const contract = makeRecoveryContract();
	contract.sourceTemplateContracts = sourceTemplateContracts;
	contract.effectTemplateIds = getEffectTemplateIds(sourceTemplateContracts);
	contract.rulesPolicyHistory = rulesPolicyHistory;
	contract.namedModifierHistory = {
		capability: "character.named_modifier_actions.v2",
		operationVersion: 2,
		protocolMarker: "_hubNamedModifierProtocolVersion",
		operationKinds: [...operationKinds],
	};
	contract.workflows = {
		...contract.workflows,
		namedModifierV2History: true,
		namedModifierExactReplay: true,
		namedModifierPrivacy: true,
		protocol6ClientFence: true,
	};
	return contract;
}

/**
 * Writes the source declarations the release helper reads from a fallback or candidate commit. Protocol 7 also
 * copies this checkout's real campaign-rules module and fallback template-contract declaration unless overridden.
 */
export function writeRecoverySourceDeclarations (dir, {
	protocol,
	migration,
	operationKinds = NAMED_MODIFIER_OPERATION_KINDS,
	campaignRules = fs.readFileSync(path.join(REPO_ROOT, CAMPAIGN_RULES_SOURCE_PATH), "utf8"),
	templateContracts = fs.readFileSync(path.join(REPO_ROOT, FALLBACK_TEMPLATE_CONTRACTS_SOURCE_PATH), "utf8"),
	semanticDeclarationsAfterKinds = [],
}) {
	fs.mkdirSync(path.join(dir, "js/hub"), {recursive: true});
	fs.mkdirSync(path.join(dir, "server/src"), {recursive: true});
	const capabilityLines = protocol === "7"
		? [
			"export const HUB_PROTOCOL_6_VERSION = \"6\";",
			"export const HUB_PROTOCOL_VERSION = \"7\";",
			"export const HUB_CAPABILITY_NAMED_MODIFIER_ACTIONS = \"character.named_modifier_actions.v2\";",
		]
		: [`export const HUB_PROTOCOL_VERSION = "${protocol}";`];
	fs.writeFileSync(path.join(dir, "js/hub/hub-capabilities.js"), `${capabilityLines.join("\n")}\n`);
	fs.writeFileSync(path.join(dir, "server/src/migration-version.js"), `export const HUB_REQUIRED_MIGRATION_VERSION = "${migration}";\n`);
	const semanticOperations = path.join(dir, "js/hub/hub-semantic-operations.js");
	if (protocol === "7") {
		fs.writeFileSync(semanticOperations, [
			"export const SEMANTIC_OPERATION_VERSION = 1;",
			"export const SEMANTIC_MODIFIER_OPERATION_VERSION = 2;",
			"export const SEMANTIC_MODIFIER_OPERATION_KINDS = Object.freeze([",
			...operationKinds.map(kind => `\t"${kind}",`),
			"]);",
			...semanticDeclarationsAfterKinds,
			"export const SEMANTIC_MODIFIER_PROTOCOL_MARKER = \"_hubNamedModifierProtocolVersion\";",
			"",
		].join("\n"));
	} else if (fs.existsSync(semanticOperations)) {
		fs.rmSync(semanticOperations);
	}
	for (const [file, content] of [
		[CAMPAIGN_RULES_SOURCE_PATH, campaignRules],
		[FALLBACK_TEMPLATE_CONTRACTS_SOURCE_PATH, templateContracts == null || typeof templateContracts === "string" ? templateContracts : JSON.stringify(templateContracts)],
	]) {
		const target = path.join(dir, file);
		if (protocol === "7" && content != null) fs.writeFileSync(target, content);
		else if (fs.existsSync(target)) fs.rmSync(target);
	}
}

export function makeConfigurationBinding (sha256 = "c".repeat(64)) {
	return {algorithm: "sha256", fields: [...RECOVERY_CONFIGURATION_FIELDS], sha256};
}

export const PROTOCOL_7_WORKFLOW_KEYS = Object.freeze([
	"namedModifierV2History",
	"namedModifierExactReplay",
	"namedModifierPrivacy",
	"protocol6ClientFence",
	"activeCatalog2Context",
	"historicalCatalog2Read",
	"stashWithdrawReplay",
	"peerTargetingOffEnforced",
]);

/** One protocol-7 fallback leg phase as the qualification runner records it in `qualificationRun.phases`. */
export function makeProtocol7QualificationPhase (stashSelfServiceWithdraw, configurationSha256) {
	return {
		name: stashSelfServiceWithdraw ? "fallback-p7-stash-on" : "fallback-p7-stash-off",
		runs: "fallback",
		configurationProfile: "exact",
		configurationSha256,
		switches: {rulesPolicy: true, stashSelfServiceWithdraw},
		workflows: Object.fromEntries(PROTOCOL_7_WORKFLOW_KEYS.map(key => [key, true])),
		checkCount: 12,
		recoveryPreflight: "compatible",
		recoveryPostflight: "compatible",
	};
}

/** The evidence `qualificationRun` block of a passed protocol-7 run: the shared phases plus both fallback legs. */
export function makeProtocol7QualificationRun (configurationSha256, supersetConfigurationSha256 = "d".repeat(64)) {
	return {
		phases: [
			{name: "candidate-writes", runs: "candidate", configurationProfile: "superset", configurationSha256: supersetConfigurationSha256},
			{name: "fallback-exact", runs: "fallback", configurationProfile: "exact", configurationSha256, checkCount: 40},
			makeProtocol7QualificationPhase(false, configurationSha256),
			makeProtocol7QualificationPhase(true, configurationSha256),
		],
	};
}

/** Writes a mode-0600 qualified-fallback manifest and the exact evidence it hashes. */
export function writeQualifiedFallback ({
	manifestPath,
	evidencePath,
	source,
	protocol,
	migration,
	schemaCompatibleThrough = migration,
	contract,
	configurationBinding = makeConfigurationBinding(),
	// Protocol 7 defaults to a run that recorded both fallback legs; pass null to omit the block entirely.
	qualificationRun = protocol === "7" ? makeProtocol7QualificationRun(configurationBinding.sha256) : null,
	images = {
		bff: `sha256:${"1".repeat(64)}`,
		static: `sha256:${"2".repeat(64)}`,
		operations: `sha256:${"3".repeat(64)}`,
	},
}) {
	const evidence = {
		status: "passed",
		type: "isolated-exact-binary",
		sourceSha: source.sha,
		sourceTreeSha: source.treeSha,
		sourceTagName: source.tagName,
		sourceTagObjectSha: source.tagObjectSha,
		protocolVersion: protocol,
		requiredMigrationVersion: migration,
		schemaCompatibleThrough,
		images,
		contract,
		configurationBinding,
		...(qualificationRun == null ? {} : {qualificationRun}),
	};
	const evidenceBytes = Buffer.from(`${JSON.stringify(evidence)}\n`);
	fs.mkdirSync(path.dirname(evidencePath), {recursive: true});
	fs.mkdirSync(path.dirname(manifestPath), {recursive: true});
	fs.writeFileSync(evidencePath, evidenceBytes, {mode: 0o600});
	fs.chmodSync(evidencePath, 0o600);
	const manifest = {
		schemaVersion: 1,
		source: {...source, protocolVersion: protocol, requiredMigrationVersion: migration},
		schemaCompatibleThrough,
		images,
		contract,
		configurationBinding,
		qualification: {
			status: "passed",
			type: "isolated-exact-binary",
			evidenceSha256: crypto.createHash("sha256").update(evidenceBytes).digest("hex"),
		},
	};
	fs.writeFileSync(manifestPath, `${JSON.stringify(manifest)}\n`, {mode: 0o600});
	fs.chmodSync(manifestPath, 0o600);
	return {manifest, evidence, images};
}
