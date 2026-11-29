import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {getReviewedPeerSpellConditionTemplateId, REVIEWED_PEER_SPELLS} from "../../../js/hub/hub-reviewed-peer-spells.js";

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

/** The protocol-6 contract plus the ADR 0023 named-modifier v2 history proof a protocol-7 fallback must carry. */
export function makeProtocol7RecoveryContract ({operationKinds = NAMED_MODIFIER_OPERATION_KINDS} = {}) {
	const contract = makeRecoveryContract();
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

/** Writes the source declarations the release helper reads from a fallback or candidate commit. */
export function writeRecoverySourceDeclarations (dir, {protocol, migration, operationKinds = NAMED_MODIFIER_OPERATION_KINDS}) {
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
			"export const SEMANTIC_MODIFIER_PROTOCOL_MARKER = \"_hubNamedModifierProtocolVersion\";",
			"",
		].join("\n"));
	} else if (fs.existsSync(semanticOperations)) {
		fs.rmSync(semanticOperations);
	}
}

export function makeConfigurationBinding (sha256 = "c".repeat(64)) {
	return {algorithm: "sha256", fields: [...RECOVERY_CONFIGURATION_FIELDS], sha256};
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
