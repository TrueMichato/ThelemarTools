import pg from "pg";
import {pGetMultiTargetRollbackPreflight} from "../src/multi-target-rollback-preflight.js";
import path from "node:path";
import {pathToFileURL} from "node:url";

const MULTI_TARGET_TEMPLATE_REGISTRY_VERSIONS = ["multi-target-effects-v1"];

export const RECOVERY_FALLBACK_DESCRIPTOR_VERSION = 1;
// Rules catalogs this checker knows how to judge. A later catalog always blocks until the checker learns it.
const KNOWN_RULES_CATALOG_VERSIONS = Object.freeze([1, 2]);
const OPERATION_KIND_PATTERN = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/;
const DESCRIPTOR_KEYS = Object.freeze(["descriptorVersion", "namedModifierOperationKinds", "rulesCatalogVersions", "legacyPeerTargetingKey"]);

/**
 * What the guarded fallback can read. The default is the pinned protocol-6 fallback B: catalog-1 rules only, no legacy
 * `peerTargeting` key, and no v2 named-modifier history, so any v2 row blocks. Lists are flat so a later operation
 * family can append kinds; the release helper's recovery manifest is expected to supply them (see rollback.md).
 */
export const DEFAULT_RECOVERY_FALLBACK_DESCRIPTOR = Object.freeze({
	descriptorVersion: RECOVERY_FALLBACK_DESCRIPTOR_VERSION,
	namedModifierOperationKinds: Object.freeze([]),
	rulesCatalogVersions: Object.freeze([1]),
	legacyPeerTargetingKey: false,
});

export class RecoveryFallbackDescriptorError extends Error {}

export function normalizeRecoveryFallbackDescriptor (descriptor) {
	const fail = message => { throw new RecoveryFallbackDescriptorError(message); };
	if (descriptor === undefined) return DEFAULT_RECOVERY_FALLBACK_DESCRIPTOR;
	if (!descriptor || typeof descriptor !== "object" || Array.isArray(descriptor)) fail("The fallback descriptor must be an object.");
	const keys = Object.keys(descriptor);
	if (keys.length !== DESCRIPTOR_KEYS.length || !DESCRIPTOR_KEYS.every(key => Object.hasOwn(descriptor, key))) {
		fail(`The fallback descriptor must have exactly: ${DESCRIPTOR_KEYS.join(", ")}.`);
	}
	if (descriptor.descriptorVersion !== RECOVERY_FALLBACK_DESCRIPTOR_VERSION) fail("Unsupported fallback descriptor version.");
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
	return Object.freeze({
		descriptorVersion: RECOVERY_FALLBACK_DESCRIPTOR_VERSION,
		namedModifierOperationKinds: Object.freeze([...kinds]),
		rulesCatalogVersions: Object.freeze([...catalogs]),
		legacyPeerTargetingKey: descriptor.legacyPeerTargetingKey,
	});
}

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
	const singularResult = await queryable.query(`
		WITH singular_operations AS (
			SELECT
				source_entity,
				effect_template_id,
				choice,
				source_cost,
				source_cost_version,
				template_registry_version,
				CASE
					WHEN (
						(effect_template_id = 'spell.cure-wounds.heal' AND source_entity IN (
							'{"type":"spell","uid":"cure wounds|phb","version":"phb-2014-v1"}'::jsonb,
							'{"type":"spell","uid":"cure wounds|xphb","version":"xphb-2024-v1"}'::jsonb
						))
						OR (effect_template_id = 'spell.healing-word.heal' AND source_entity IN (
							'{"type":"spell","uid":"healing word|phb","version":"phb-2014-v1"}'::jsonb,
							'{"type":"spell","uid":"healing word|xphb","version":"xphb-2024-v1"}'::jsonb
						))
					)
						AND source_cost_version = 1
						AND template_registry_version = 'peer-effects-v1'
						AND jsonb_typeof(choice->'castLevel') = 'number'
						AND choice->>'castLevel' ~ '^[1-9]$'
						AND choice = jsonb_build_object('castLevel', choice->'castLevel')
						AND source_cost = jsonb_build_object(
							'version', 1,
							'components', jsonb_build_array(jsonb_build_object(
								'kind', 'spell_slot',
								'pool', 'standard',
								'level', choice->'castLevel',
								'amount', 1
							))
						)
						THEN true
					WHEN effect_template_id = 'ability.lay-on-hands.heal'
						AND source_entity = '{"type":"ability","uid":"lay on hands|xphb","version":"xphb-2024-v1"}'::jsonb
						AND source_cost_version = 1
						AND template_registry_version = 'peer-effects-v1'
						AND jsonb_typeof(choice->'amount') = 'number'
						AND CASE
							WHEN choice->>'amount' ~ '^[1-9][0-9]{0,2}$'
								THEN (choice->>'amount')::integer BETWEEN 1 AND 100
							ELSE false
						END
						AND choice = jsonb_build_object('amount', choice->'amount')
						AND jsonb_typeof(source_cost #> '{components,0,resourceId}') = 'string'
						AND length(source_cost #>> '{components,0,resourceId}') BETWEEN 1 AND 200
						AND source_cost #>> '{components,0,resourceId}' = btrim(source_cost #>> '{components,0,resourceId}')
						AND source_cost #>> '{components,0,resourceId}' !~ '[[:cntrl:]]'
						AND (
							source_cost #>> '{components,0,resourceId}' !~*
								'^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
							OR source_cost #>> '{components,0,resourceId}' =
								lower(source_cost #>> '{components,0,resourceId}')
						)
						AND source_cost = jsonb_build_object(
							'version', 1,
							'components', jsonb_build_array(jsonb_build_object(
								'kind', 'feature_use',
								'resourceId', source_cost #> '{components,0,resourceId}',
								'featureRef', source_cost #> '{components,0,featureRef}',
								'amount', choice->'amount'
							))
						)
						AND source_cost #> '{components,0,featureRef}' IN (
							'{"uid":"lay on hands|xphb"}'::jsonb,
							'{"uid":"lay on hands|paladin|xphb|1"}'::jsonb
						)
						THEN true
					ELSE false
				END AS supported
			FROM hub.semantic_operations
			WHERE source_cost_version IS NOT NULL
				AND target_set_version IS NULL
		)
		SELECT
			count(*) AS total_count,
			count(*) FILTER (WHERE NOT supported) AS unsupported_count
		FROM singular_operations
	`);
	const singular = singularResult.rows[0];
	const multiTargetTemplateResult = await queryable.query(`
		SELECT
			count(*) AS total_count,
			count(*) FILTER (
				WHERE NOT COALESCE((
					effect_template_id = 'spell.mass-healing-word.heal'
					AND source_entity IN (
						'{"type":"spell","uid":"mass healing word|phb","version":"phb-2014-v1"}'::jsonb,
						'{"type":"spell","uid":"mass healing word|xphb","version":"xphb-2024-v1"}'::jsonb
					)
					AND source_cost_version = 1
					AND template_registry_version = 'multi-target-effects-v1'
					AND candidate_count BETWEEN 1 AND 6
					AND allow_target_no_op IS TRUE
					AND jsonb_typeof(choice->'castLevel') = 'number'
					AND choice->>'castLevel' ~ '^[3-9]$'
					AND choice = jsonb_build_object('castLevel', choice->'castLevel')
					AND source_cost = jsonb_build_object(
						'version', 1,
						'components', jsonb_build_array(jsonb_build_object(
							'kind', 'spell_slot',
							'pool', 'standard',
							'level', choice->'castLevel',
							'amount', 1
						))
					)
				), false)
			) AS unsupported_count
		FROM hub.semantic_operations
		WHERE target_set_version = 1
	`);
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
