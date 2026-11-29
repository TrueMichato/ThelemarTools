import pg from "pg";
import {pGetMultiTargetRollbackPreflight} from "../src/multi-target-rollback-preflight.js";
import path from "node:path";
import {pathToFileURL} from "node:url";

const MULTI_TARGET_TEMPLATE_REGISTRY_VERSIONS = ["multi-target-effects-v1"];

export const RECOVERY_FALLBACK_DESCRIPTOR_VERSION = 2;
// Rules catalogs this checker knows how to judge. A later catalog always blocks until the checker learns it.
const KNOWN_RULES_CATALOG_VERSIONS = Object.freeze([1, 2]);
const OPERATION_KIND_PATTERN = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/;
const EFFECT_TEMPLATE_ID_PATTERN = /^[a-z][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)+$/;
const SOURCE_VERSION_PATTERN = /^[a-z0-9][a-z0-9.-]{0,99}$/;
// The schema caps a target set at 8 candidates (0011); the persisted LoH-style amount is at most six digits.
const MAXIMUM_TARGET_COUNT = 8;
const MAXIMUM_INTEGER_AMOUNT = 999_999;
const DESCRIPTOR_V1_KEYS = Object.freeze(["descriptorVersion", "namedModifierOperationKinds", "rulesCatalogVersions", "legacyPeerTargetingKey"]);
const DESCRIPTOR_KEYS = Object.freeze([
	"descriptorVersion",
	"sourceTemplateContracts",
	"namedModifierOperationKinds",
	"rulesCatalogVersions",
	"legacyPeerTargetingKey",
]);

function getSpellSlotContract ({uid, version, effectTemplateId, minimumLevel, maximumTargets = 1}) {
	return {
		sourceEntity: {type: "spell", uid, version},
		effectTemplateId,
		choice: {kind: "spellSlot", minimumLevel, maximumLevel: 9},
		sourceCost: {version: 1, component: {kind: "spell_slot", pool: "standard", level: "choice.castLevel", amount: 1}},
		targetCount: {minimum: 1, maximum: maximumTargets},
		...(maximumTargets > 1 ? {allowTargetNoOp: true} : {}),
	};
}

function deepFreeze (value) {
	if (value && typeof value === "object") {
		for (const child of Object.values(value)) deepFreeze(child);
		Object.freeze(value);
	}
	return value;
}

/**
 * The pinned protocol-6 fallback B's source-template contracts, in the order its recovery manifest records them. The
 * release helper's fallback-B manifest contract is the same list; any fallback that serves more must declare it.
 */
const EDITIONS = Object.freeze([["phb", "phb-2014-v1"], ["xphb", "xphb-2024-v1"]]);
const FALLBACK_B_SOURCE_TEMPLATE_CONTRACTS = deepFreeze([
	...EDITIONS.map(([source, version]) => getSpellSlotContract({
		uid: `cure wounds|${source}`, version, effectTemplateId: "spell.cure-wounds.heal", minimumLevel: 1,
	})),
	...EDITIONS.map(([source, version]) => getSpellSlotContract({
		uid: `healing word|${source}`, version, effectTemplateId: "spell.healing-word.heal", minimumLevel: 1,
	})),
	...EDITIONS.map(([source, version]) => getSpellSlotContract({
		uid: `mass healing word|${source}`, version, effectTemplateId: "spell.mass-healing-word.heal", minimumLevel: 3, maximumTargets: 6,
	})),
	...["lay on hands|xphb", "lay on hands|paladin|xphb|1"].map(uid => ({
		sourceEntity: {type: "ability", uid: "lay on hands|xphb", version: "xphb-2024-v1"},
		effectTemplateId: "ability.lay-on-hands.heal",
		choice: {kind: "integerAmount", minimum: 1, maximum: 100},
		sourceCost: {
			version: 1,
			component: {kind: "feature_use", resourceId: "exact-persisted-resource", featureRef: {uid}, amount: "choice.amount"},
		},
		targetCount: {minimum: 1, maximum: 1},
	})),
]);

/**
 * What the guarded fallback can read. The default is the pinned protocol-6 fallback B: its eight source templates,
 * catalog-1 rules only, no legacy `peerTargeting` key, and no v2 named-modifier history, so any v2 row blocks. A
 * qualified fallback's descriptor is bound from its recovery manifest by the release helper (`recovery-descriptor`);
 * lists are flat and data-driven so a later operation family or template set only changes that declaration.
 */
export const DEFAULT_RECOVERY_FALLBACK_DESCRIPTOR = deepFreeze({
	descriptorVersion: RECOVERY_FALLBACK_DESCRIPTOR_VERSION,
	sourceTemplateContracts: FALLBACK_B_SOURCE_TEMPLATE_CONTRACTS,
	namedModifierOperationKinds: [],
	rulesCatalogVersions: [1],
	legacyPeerTargetingKey: false,
});

export class RecoveryFallbackDescriptorError extends Error {}

const isPlainObject = value => !!value && typeof value === "object" && !Array.isArray(value);

function hasExactKeys (value, required, optional = []) {
	if (!isPlainObject(value)) return false;
	const keys = Object.keys(value);
	return required.every(key => Object.hasOwn(value, key)) && keys.every(key => required.includes(key) || optional.includes(key));
}

const isIntegerBetween = (value, minimum, maximum) => Number.isSafeInteger(value) && value >= minimum && value <= maximum;

const isCanonicalIdentity = (value, maxLength) => typeof value === "string" && value.length >= 1 && value.length <= maxLength
	&& value === value.trim() && value === value.toLowerCase() && !/[\p{Cc}]/u.test(value);

function normalizeSourceTemplateContract (contract, fail) {
	const label = "Each source-template contract";
	if (!hasExactKeys(contract, ["sourceEntity", "effectTemplateId", "choice", "sourceCost", "targetCount"], ["allowTargetNoOp"])) {
		fail(`${label} must have exactly sourceEntity, effectTemplateId, choice, sourceCost, targetCount and optional allowTargetNoOp.`);
	}
	const {sourceEntity, effectTemplateId, choice, sourceCost, targetCount} = contract;
	if (!hasExactKeys(sourceEntity, ["type", "uid", "version"]) || !["spell", "ability"].includes(sourceEntity.type)
		|| !isCanonicalIdentity(sourceEntity.uid, 200) || typeof sourceEntity.version !== "string"
		|| !SOURCE_VERSION_PATTERN.test(sourceEntity.version)) {
		fail(`${label} needs an exact canonical sourceEntity.`);
	}
	if (typeof effectTemplateId !== "string" || effectTemplateId.length > 200 || !EFFECT_TEMPLATE_ID_PATTERN.test(effectTemplateId)) {
		fail(`${label} needs a well-formed effectTemplateId.`);
	}
	let normalizedChoice;
	let component;
	if (choice?.kind === "spellSlot") {
		if (!hasExactKeys(choice, ["kind", "minimumLevel", "maximumLevel"]) || !isIntegerBetween(choice.minimumLevel, 1, 9)
			|| !isIntegerBetween(choice.maximumLevel, choice.minimumLevel, 9)) {
			fail(`${label} with a spellSlot choice needs 1 <= minimumLevel <= maximumLevel <= 9.`);
		}
		normalizedChoice = {kind: "spellSlot", minimumLevel: choice.minimumLevel, maximumLevel: choice.maximumLevel};
		component = sourceCost?.component;
		if (!hasExactKeys(component, ["kind", "pool", "level", "amount"]) || component.kind !== "spell_slot"
			|| component.pool !== "standard" || component.level !== "choice.castLevel" || component.amount !== 1) {
			fail(`${label} with a spellSlot choice must cost one standard slot of the cast level.`);
		}
		component = {kind: "spell_slot", pool: "standard", level: "choice.castLevel", amount: 1};
	} else if (choice?.kind === "integerAmount") {
		if (!hasExactKeys(choice, ["kind", "minimum", "maximum"]) || !isIntegerBetween(choice.minimum, 1, MAXIMUM_INTEGER_AMOUNT)
			|| !isIntegerBetween(choice.maximum, choice.minimum, MAXIMUM_INTEGER_AMOUNT)) {
			fail(`${label} with an integerAmount choice needs 1 <= minimum <= maximum <= ${MAXIMUM_INTEGER_AMOUNT}.`);
		}
		normalizedChoice = {kind: "integerAmount", minimum: choice.minimum, maximum: choice.maximum};
		component = sourceCost?.component;
		if (!hasExactKeys(component, ["kind", "resourceId", "featureRef", "amount"]) || component.kind !== "feature_use"
			|| component.resourceId !== "exact-persisted-resource" || component.amount !== "choice.amount"
			|| !hasExactKeys(component.featureRef, ["uid"]) || !isCanonicalIdentity(component.featureRef.uid, 200)) {
			fail(`${label} with an integerAmount choice must spend the chosen amount of an exact persisted feature resource.`);
		}
		component = {kind: "feature_use", resourceId: "exact-persisted-resource", featureRef: {uid: component.featureRef.uid}, amount: "choice.amount"};
	} else {
		fail(`${label} needs a spellSlot or integerAmount choice.`);
	}
	if (!hasExactKeys(sourceCost, ["version", "component"]) || sourceCost.version !== 1) fail(`${label} needs a version-1 sourceCost.`);
	if (!hasExactKeys(targetCount, ["minimum", "maximum"]) || targetCount.minimum !== 1
		|| !isIntegerBetween(targetCount.maximum, 1, MAXIMUM_TARGET_COUNT)) {
		fail(`${label} needs targetCount {minimum: 1, maximum: 1..${MAXIMUM_TARGET_COUNT}}.`);
	}
	const isMultiTarget = targetCount.maximum > 1;
	if (Object.hasOwn(contract, "allowTargetNoOp") && (contract.allowTargetNoOp !== true || !isMultiTarget)) {
		fail(`${label} may declare allowTargetNoOp only as true, and only for a target set.`);
	}
	if (isMultiTarget && normalizedChoice.kind !== "spellSlot") fail(`${label} for a target set needs a spellSlot choice.`);
	return {
		sourceEntity: {type: sourceEntity.type, uid: sourceEntity.uid, version: sourceEntity.version},
		effectTemplateId,
		choice: normalizedChoice,
		sourceCost: {version: 1, component},
		targetCount: {minimum: 1, maximum: targetCount.maximum},
		...(contract.allowTargetNoOp === true ? {allowTargetNoOp: true} : {}),
	};
}

function normalizeSourceTemplateContracts (contracts, fail) {
	if (!Array.isArray(contracts)) fail("sourceTemplateContracts must be a list.");
	const normalized = contracts.map(contract => normalizeSourceTemplateContract(contract, fail));
	if (new Set(normalized.map(contract => JSON.stringify(contract))).size !== normalized.length) {
		fail("sourceTemplateContracts must be unique.");
	}
	return normalized;
}

export function normalizeRecoveryFallbackDescriptor (descriptor) {
	const fail = message => { throw new RecoveryFallbackDescriptorError(message); };
	if (descriptor === undefined) return DEFAULT_RECOVERY_FALLBACK_DESCRIPTOR;
	if (!isPlainObject(descriptor)) fail("The fallback descriptor must be an object.");
	// Version 1 predates bound source-template contracts and always meant fallback B's eight templates.
	const expectedKeys = descriptor.descriptorVersion === 1 ? DESCRIPTOR_V1_KEYS : DESCRIPTOR_KEYS;
	if (descriptor.descriptorVersion !== 1 && descriptor.descriptorVersion !== RECOVERY_FALLBACK_DESCRIPTOR_VERSION) {
		fail("Unsupported fallback descriptor version.");
	}
	if (!hasExactKeys(descriptor, expectedKeys)) fail(`The fallback descriptor must have exactly: ${expectedKeys.join(", ")}.`);
	const sourceTemplateContracts = descriptor.descriptorVersion === 1
		? FALLBACK_B_SOURCE_TEMPLATE_CONTRACTS
		: normalizeSourceTemplateContracts(descriptor.sourceTemplateContracts, fail);
	const kinds = descriptor.namedModifierOperationKinds;
	if (!Array.isArray(kinds) || kinds.some(kind => typeof kind !== "string" || !OPERATION_KIND_PATTERN.test(kind))
		|| new Set(kinds).size !== kinds.length) {
		fail("namedModifierOperationKinds must be a list of unique operation kinds.");
	}
	const catalogs = descriptor.rulesCatalogVersions;
	if (!Array.isArray(catalogs) || catalogs[0] !== 1
		|| catalogs.some((version, index) => !KNOWN_RULES_CATALOG_VERSIONS.includes(version) || (index && version <= catalogs[index - 1]))) {
		fail(`rulesCatalogVersions must be an ascending list starting at 1 within ${KNOWN_RULES_CATALOG_VERSIONS.join(", ")}.`);
	}
	if (typeof descriptor.legacyPeerTargetingKey !== "boolean") fail("legacyPeerTargetingKey must be boolean.");
	return deepFreeze({
		descriptorVersion: RECOVERY_FALLBACK_DESCRIPTOR_VERSION,
		sourceTemplateContracts,
		namedModifierOperationKinds: [...kinds],
		rulesCatalogVersions: [...catalogs],
		legacyPeerTargetingKey: descriptor.legacyPeerTargetingKey,
	});
}

/** The flat rows the SQL scans join against: one per declared contract. */
function getContractRows (contracts) {
	return JSON.stringify(contracts.map(contract => ({
		effect_template_id: contract.effectTemplateId,
		source_entity: contract.sourceEntity,
		choice_kind: contract.choice.kind,
		minimum: contract.choice.kind === "spellSlot" ? contract.choice.minimumLevel : contract.choice.minimum,
		maximum: contract.choice.kind === "spellSlot" ? contract.choice.maximumLevel : contract.choice.maximum,
		feature_ref: contract.sourceCost.component.featureRef ?? null,
		target_maximum: contract.targetCount.maximum,
		allow_target_no_op: contract.allowTargetNoOp === true,
	})));
}

const CONTRACT_ROWS_SQL = `jsonb_to_recordset($1::jsonb) AS contract(
	effect_template_id text,
	source_entity jsonb,
	choice_kind text,
	minimum integer,
	maximum integer,
	feature_ref jsonb,
	target_maximum integer,
	allow_target_no_op boolean
)`;

/** Parses `[--fallback-descriptor=<json> | --fallback-descriptor <json>]`; anything else is refused. */
export function parseRecoveryCompatibilityArgs (args) {
	if (!args.length) return {fallbackDescriptor: undefined};
	let value;
	if (args.length === 1 && args[0].startsWith("--fallback-descriptor=")) value = args[0].slice("--fallback-descriptor=".length);
	else if (args.length === 2 && args[0] === "--fallback-descriptor") value = args[1];
	else throw new RecoveryFallbackDescriptorError("Unsupported arguments.");
	try {
		return {fallbackDescriptor: JSON.parse(value)};
	} catch {
		throw new RecoveryFallbackDescriptorError("The fallback descriptor must be JSON.");
	}
}

export async function pGetRecoveryCompatibility (queryable, {fallbackDescriptor} = {}) {
	const fallback = normalizeRecoveryFallbackDescriptor(fallbackDescriptor);
	const contractRows = getContractRows(fallback.sourceTemplateContracts);
	// A singular row is readable only when one declared single-target contract matches it exactly. Casts sit behind CASE
	// guards because PostgreSQL does not short-circuit AND.
	const singularResult = await queryable.query(`
		WITH singular_operations AS (
			SELECT
				EXISTS (
					SELECT 1
					FROM ${CONTRACT_ROWS_SQL}
					WHERE contract.target_maximum = 1
						AND operation.effect_template_id = contract.effect_template_id
						AND operation.source_entity = contract.source_entity
						AND operation.source_cost_version = 1
						AND operation.template_registry_version = 'peer-effects-v1'
						AND CASE contract.choice_kind
							WHEN 'spellSlot' THEN
								jsonb_typeof(operation.choice->'castLevel') = 'number'
								AND CASE
									WHEN operation.choice->>'castLevel' ~ '^[1-9]$'
										THEN (operation.choice->>'castLevel')::integer BETWEEN contract.minimum AND contract.maximum
									ELSE false
								END
								AND operation.choice = jsonb_build_object('castLevel', operation.choice->'castLevel')
								AND operation.source_cost = jsonb_build_object(
									'version', 1,
									'components', jsonb_build_array(jsonb_build_object(
										'kind', 'spell_slot',
										'pool', 'standard',
										'level', operation.choice->'castLevel',
										'amount', 1
									))
								)
							WHEN 'integerAmount' THEN
								jsonb_typeof(operation.choice->'amount') = 'number'
								AND CASE
									WHEN operation.choice->>'amount' ~ '^[1-9][0-9]{0,5}$'
										THEN (operation.choice->>'amount')::integer BETWEEN contract.minimum AND contract.maximum
									ELSE false
								END
								AND operation.choice = jsonb_build_object('amount', operation.choice->'amount')
								AND jsonb_typeof(operation.source_cost #> '{components,0,resourceId}') = 'string'
								AND length(operation.source_cost #>> '{components,0,resourceId}') BETWEEN 1 AND 200
								AND operation.source_cost #>> '{components,0,resourceId}' = btrim(operation.source_cost #>> '{components,0,resourceId}')
								AND operation.source_cost #>> '{components,0,resourceId}' !~ '[[:cntrl:]]'
								AND (
									operation.source_cost #>> '{components,0,resourceId}' !~*
										'^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
									OR operation.source_cost #>> '{components,0,resourceId}' =
										lower(operation.source_cost #>> '{components,0,resourceId}')
								)
								AND operation.source_cost = jsonb_build_object(
									'version', 1,
									'components', jsonb_build_array(jsonb_build_object(
										'kind', 'feature_use',
										'resourceId', operation.source_cost #> '{components,0,resourceId}',
										'featureRef', contract.feature_ref,
										'amount', operation.choice->'amount'
									))
								)
							ELSE false
						END
				) AS supported
			FROM hub.semantic_operations operation
			WHERE operation.source_cost_version IS NOT NULL
				AND operation.target_set_version IS NULL
		)
		SELECT
			count(*) AS total_count,
			count(*) FILTER (WHERE NOT COALESCE(supported, false)) AS unsupported_count
		FROM singular_operations
	`, [contractRows]);
	const singular = singularResult.rows[0];
	// A target-set parent is readable only when one declared target-set contract matches it exactly, including its
	// candidate bound and whether it lets a target decline as a no-op.
	const multiTargetTemplateResult = await queryable.query(`
		SELECT
			count(*) AS total_count,
			count(*) FILTER (
				WHERE NOT EXISTS (
					SELECT 1
					FROM ${CONTRACT_ROWS_SQL}
					WHERE contract.target_maximum > 1
						AND contract.choice_kind = 'spellSlot'
						AND operation.effect_template_id = contract.effect_template_id
						AND operation.source_entity = contract.source_entity
						AND operation.source_cost_version = 1
						AND operation.template_registry_version = 'multi-target-effects-v1'
						AND operation.candidate_count BETWEEN 1 AND contract.target_maximum
						AND operation.allow_target_no_op IS NOT DISTINCT FROM contract.allow_target_no_op
						AND jsonb_typeof(operation.choice->'castLevel') = 'number'
						AND CASE
							WHEN operation.choice->>'castLevel' ~ '^[1-9]$'
								THEN (operation.choice->>'castLevel')::integer BETWEEN contract.minimum AND contract.maximum
							ELSE false
						END
						AND operation.choice = jsonb_build_object('castLevel', operation.choice->'castLevel')
						AND operation.source_cost = jsonb_build_object(
							'version', 1,
							'components', jsonb_build_array(jsonb_build_object(
								'kind', 'spell_slot',
								'pool', 'standard',
								'level', operation.choice->'castLevel',
								'amount', 1
							))
						)
				)
			) AS unsupported_count
		FROM hub.semantic_operations operation
		WHERE operation.target_set_version = 1
	`, [contractRows]);
	const multiTargetTemplates = multiTargetTemplateResult.rows[0];
	// ADR 0023 v2 rows carry NULL cost/target columns, so the scans above never see them. Any non-v1 row the fallback
	// does not declare, including every v2 row under the default descriptor, is history it cannot read or replay.
	const namedModifierResult = await queryable.query(`
		SELECT
			count(*) AS total_count,
			count(*) FILTER (WHERE NOT (version = 2 AND kind = ANY($1::text[]))) AS unsupported_count
		FROM hub.semantic_operations
		WHERE version <> 1
	`, [fallback.namedModifierOperationKinds]);
	const namedModifier = namedModifierResult.rows[0];
	// Fallback B (like r14) reads only catalog-1 policies and the seven legacy setting keys; a descriptor may widen that
	// to the catalogs (and the legacy `peerTargeting` key) the fallback was qualified to read. Rules versions are
	// immutable, so an unreadable policy stays unreadable on that fallback for good.
	const rulesResult = await queryable.query(`
		WITH rules_versions AS (
			SELECT
				((rules_version.rules ? 'peerTargeting' AND NOT $2::boolean)
					OR (rules_version.rules ? 'catalogVersion'
						AND (rules_version.rules->'catalogVersion' = ANY($1::jsonb[])) IS NOT TRUE)) AS unsupported,
				campaign.id IS NOT NULL AS active
			FROM hub.rules_versions rules_version
			LEFT JOIN hub.campaigns campaign
				ON campaign.id = rules_version.campaign_id
				AND campaign.active_rules_version_id = rules_version.id
		)
		SELECT
			count(*) AS total_count,
			count(*) FILTER (WHERE unsupported AND active) AS unsupported_active_count,
			count(*) FILTER (WHERE unsupported AND NOT active) AS unsupported_historical_count
		FROM rules_versions
	`, [fallback.rulesCatalogVersions.map(version => JSON.stringify(version)), fallback.legacyPeerTargetingKey]);
	const rules = rulesResult.rows[0];
	const multiTarget = await pGetMultiTargetRollbackPreflight({
		queryable,
		target: "bridge",
		supportedTemplateRegistryVersions: MULTI_TARGET_TEMPLATE_REGISTRY_VERSIONS,
	});
	const hasMultiTargetHistory = multiTarget.diagnostics.totalParentCount
		|| multiTarget.diagnostics.totalTargetCount
		|| multiTarget.diagnostics.totalFinalizationCount;
	const blockers = [];
	if (Number(singular.unsupported_count) !== 0) blockers.push("UNSUPPORTED_SINGULAR_TEMPLATE_HISTORY");
	if (Number(multiTargetTemplates.unsupported_count) !== 0) blockers.push("UNSUPPORTED_MULTI_TARGET_SOURCE_HISTORY");
	if (Number(namedModifier.unsupported_count) !== 0) blockers.push("UNSUPPORTED_NAMED_MODIFIER_HISTORY");
	if (!multiTarget.compatible) blockers.push(...multiTarget.blockers);
	if (!multiTarget.diagnostics.usageMarkerPresent && hasMultiTargetHistory) {
		blockers.push("MULTI_TARGET_MARKER_HISTORY_MISMATCH");
	}
	// An active one makes the campaign's context fail closed on the fallback. A historical-only one is inert there:
	// fallback B pins rules-policy management off, so nothing lists it, and activating it fails without a write.
	if (Number(rules.unsupported_active_count) !== 0) blockers.push("UNSUPPORTED_ACTIVE_RULES_POLICY");
	const warnings = [];
	if (Number(rules.unsupported_historical_count) !== 0) warnings.push("UNSUPPORTED_HISTORICAL_RULES_POLICY");
	return {
		target: "qualified-full-workflow-fallback",
		compatible: blockers.length === 0,
		blockers: [...new Set(blockers)],
		warnings,
		diagnostics: {
			rulesVersionCount: Number(rules.total_count),
			unsupportedActiveRulesVersionCount: Number(rules.unsupported_active_count),
			unsupportedHistoricalRulesVersionCount: Number(rules.unsupported_historical_count),
			singularOperationCount: Number(singular.total_count),
			unsupportedSingularOperationCount: Number(singular.unsupported_count),
			multiTargetOperationCount: Number(multiTargetTemplates.total_count),
			unsupportedMultiTargetOperationCount: Number(multiTargetTemplates.unsupported_count),
			namedModifierOperationCount: Number(namedModifier.total_count),
			unsupportedNamedModifierOperationCount: Number(namedModifier.unsupported_count),
			fallbackDescriptor: fallback,
			multiTarget: multiTarget.diagnostics,
		},
	};
}

async function main () {
	const {fallbackDescriptor} = parseRecoveryCompatibilityArgs(process.argv.slice(2));
	normalizeRecoveryFallbackDescriptor(fallbackDescriptor);
	const databaseUrl = process.env.DATABASE_URL;
	if (!databaseUrl) throw new Error(`DATABASE_URL is required.`);
	const pool = new pg.Pool({
		connectionString: databaseUrl,
		ssl: process.env.HUB_DATABASE_SSL === "false" ? false : {rejectUnauthorized: true},
		connectionTimeoutMillis: 5_000,
		query_timeout: 10_000,
		statement_timeout: 10_000,
		max: 1,
	});

	try {
		const result = await pGetRecoveryCompatibility(pool, {fallbackDescriptor});
		process.stdout.write(`${JSON.stringify(result)}\n`);
		if (!result.compatible) process.exitCode = 2;
	} finally {
		await pool.end();
	}
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
	main().catch(error => {
		process.stderr.write(error instanceof RecoveryFallbackDescriptorError
			? "RECOVERY_FALLBACK_DESCRIPTOR_INVALID\n"
			: "RECOVERY_COMPATIBILITY_QUERY_FAILED\n");
		process.exitCode = 1;
	});
}
