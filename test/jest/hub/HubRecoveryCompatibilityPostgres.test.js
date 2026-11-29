import crypto from "node:crypto";
import fs from "node:fs";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import pg from "pg";
import "../charactersheet/setup.js";
import "../../../js/charactersheet/charactersheet-state.js";
import "../../../js/charactersheet/charactersheet-class-utils.js";
import {PostgresHubStore} from "../../../server/src/postgres-hub-store.js";
import {
	DEFAULT_RECOVERY_FALLBACK_DESCRIPTOR,
	pGetRecoveryCompatibility,
} from "../../../server/scripts/check-recovery-compatibility.mjs";
import {SEMANTIC_MODIFIER_OPERATION_KINDS} from "../../../js/hub/hub-semantic-operations.js";
import {
	COUNTER_PACK_OPERATION_KINDS,
	makeFallbackCSourceTemplateContracts,
	makeRecoveryContract,
} from "./release-recovery-fixtures.js";
import {normalizeCampaignRules, normalizeCampaignRulesPolicyForStorage} from "../../../server/src/campaign-content.js";
import {
	CAMPAIGN_PEER_TARGETING_RULE_ID,
	CAMPAIGN_RULES_CATALOG_VERSION,
	createDefaultCampaignRulesPolicy,
	withCampaignStashWithdrawalPolicy,
} from "../../../js/hub/hub-campaign-rules.js";

const describePostgres = process.env.HUB_TEST_POSTGRES_URL ? describe : describe.skip;

// Fallback B (protocol 6) spelled out in both descriptor versions, and a protocol-7 fallback C that serves Group 1 and
// reads every v2 kind plus catalog 2.
const FALLBACK_B = {descriptorVersion: 1, namedModifierOperationKinds: [], rulesCatalogVersions: [1], legacyPeerTargetingKey: false};
const FALLBACK_B_V2 = {...FALLBACK_B, descriptorVersion: 2, sourceTemplateContracts: makeRecoveryContract().sourceTemplateContracts};
const FALLBACK_C = {
	descriptorVersion: 2,
	sourceTemplateContracts: makeFallbackCSourceTemplateContracts(),
	namedModifierOperationKinds: [...new Set([...SEMANTIC_MODIFIER_OPERATION_KINDS, ...COUNTER_PACK_OPERATION_KINDS])],
	rulesCatalogVersions: [1, 2],
	legacyPeerTargetingKey: true,
};

/** FALLBACK_C without the contracts the predicate selects: a fallback that serves only part of Group 1. */
function withoutContracts (predicate) {
	return {...FALLBACK_C, sourceTemplateContracts: FALLBACK_C.sourceTemplateContracts.filter(contract => !predicate(contract))};
}

function getSpellSourceEntity (uid) {
	return {type: "spell", uid, version: uid.endsWith("|phb") ? "phb-2014-v1" : "xphb-2024-v1"};
}

function getSpellSlotCost (castLevel) {
	return {version: 1, components: [{kind: "spell_slot", pool: "standard", level: castLevel, amount: 1}]};
}

/**
 * Inside the caller's savepoint, copies a persisted singular operation with `overrides`; `multiTarget` reshapes the copy
 * into a collecting target-set parent (0011's deferred shape triggers never fire because the savepoint rolls back).
 */
async function pCloneOperation (client, operationId, overrides, {multiTarget = null} = {}) {
	const reshape = multiTarget ? {
		target_set_version: 1,
		candidate_count: multiTarget.candidateCount,
		allow_target_no_op: multiTarget.allowTargetNoOp ?? true,
		status: "collecting_responses",
		template_registry_version: "multi-target-effects-v1",
		target_character_id: null,
		target_ref: null,
		target_owner_account_id_at_proposal: null,
		target_revision_observed: null,
		resulting_character_revision: null,
		resulting_source_character_revision: null,
		applied_event_id: null,
		terminal_event_id: null,
		source_cost_event_id: null,
	} : {};
	const inserted = await client.query(`
		INSERT INTO hub.semantic_operations
		SELECT (jsonb_populate_record(
			NULL::hub.semantic_operations,
			to_jsonb(operation)
				|| jsonb_build_object('id', gen_random_uuid())
				|| CASE WHEN $3::boolean THEN jsonb_build_object(
					'collection_closes_at', operation.created_at + interval '1 minute',
					'expires_at', operation.created_at + interval '2 minutes'
				) ELSE '{}'::jsonb END
				|| $2::jsonb
		)).*
		FROM hub.semantic_operations operation
		WHERE operation.id = $1
		RETURNING id
	`, [operationId, JSON.stringify({...reshape, ...overrides}), Boolean(multiTarget)]);
	expect(inserted.rowCount).toBe(1);
}
const checkerScript = fileURLToPath(new URL("../../../server/scripts/check-recovery-compatibility.mjs", import.meta.url));

function getUnavailableDatabaseUrl (databaseUrl, databaseName) {
	const unavailableDatabaseUrl = new URL(databaseUrl);
	unavailableDatabaseUrl.pathname = `/hub_missing_${databaseName}`;
	return unavailableDatabaseUrl;
}

// The scan is database-wide, and earlier suites sharing this database may leave campaigns on their own rules
// policies. Inside the caller's transaction, only the given campaigns keep an active rules version.
async function pIsolateRulesHistory (client, campaignIds) {
	await client.query(
		`UPDATE hub.campaigns SET active_rules_version_id = NULL WHERE NOT (id = ANY($1::uuid[]))`,
		[campaignIds],
	);
}

async function pInsertRulesVersion (client, {campaignId, rules, isActivate = false}) {
	const inserted = await client.query(`
		INSERT INTO hub.rules_versions (id, campaign_id, version, schema_version, rules)
		VALUES (
			gen_random_uuid(), $1,
			COALESCE((SELECT max(version) + 1 FROM hub.rules_versions WHERE campaign_id = $1), 1),
			$2, $3::jsonb
		)
		RETURNING id
	`, [campaignId, rules.schemaVersion ?? 1, JSON.stringify(rules)]);
	if (isActivate) {
		await client.query(
			`UPDATE hub.campaigns SET active_rules_version_id = $2 WHERE id = $1`,
			[campaignId, inserted.rows[0].id],
		);
	}
}

function acquiredLayOnHandsData (level = 3) {
	const state = new globalThis.CharacterSheetState();
	const book = JSON.parse(fs.readFileSync("data/class/class-paladin.json", "utf8"));
	const cls = book.class.find(entry => entry.name === "Paladin" && entry.source === "XPHB");
	state.addClass({name: "Paladin", source: "XPHB", level});
	globalThis.CharacterSheetClassUtils.updateClassResources(state, state.getClasses()[0], level, cls);
	globalThis.CharacterSheetClassUtils.reconcileClassFeatures(state, {getClassData: () => cls, classFeatures: book.classFeature});
	return JSON.parse(JSON.stringify(state.toJson()));
}

function withLayOnHandsIdentity ({resourceId, featureUid}) {
	const data = acquiredLayOnHandsData();
	const feature = data.features.find(entry => entry.name === "Lay on Hands" && entry.source === "XPHB");
	if (!feature) throw new Error("The acquired XPHB Lay on Hands feature is missing.");
	const resource = data.resources.find(entry => entry.featureId === feature.id);
	if (!resource) throw new Error("The acquired XPHB Lay on Hands resource is missing.");
	feature.uid = featureUid;
	feature.resourceId = resourceId;
	resource.id = resourceId;
	resource.featureId = feature.id;
	resource.featureRef = {uid: featureUid};
	return data;
}

describePostgres("Campaign Hub recovery compatibility (real PostgreSQL)", () => {
	let pool;
	let store;
	let dm;
	let campaign;
	let rulesVersion;

	async function pCreateAccountWithSession (label) {
		const account = await store.pUpsertOAuthAccount({
			provider: "test",
			providerSubject: `${label}-${crypto.randomUUID()}`,
			displayName: label,
		});
		const session = await store.pCreateSession({
			accountId: account.id,
			tokenHash: crypto.randomBytes(32).toString("hex"),
			expiresAt: new Date(Date.now() + 60_000),
		});
		return {account, session};
	}

	async function pJoinCampaign (account) {
		const tokenHash = crypto.randomBytes(32).toString("hex");
		await store.pCreateInvite({
			accountId: dm.id,
			campaignId: campaign.id,
			role: "player",
			tokenHash,
			expiresAt: new Date(Date.now() + 60_000),
			maxUses: 1,
			idempotencyKey: crypto.randomUUID(),
		});
		await store.pRedeemInvite({
			accountId: account.id,
			tokenHash,
			idempotencyKey: crypto.randomUUID(),
		});
	}

	async function pCreateCharacter ({owner, name, data}) {
		return (await store.pCreateCharacter({
			accountId: owner.id,
			campaignId: campaign.id,
			data,
			schemaVersion: 1,
			clientImportId: crypto.randomUUID(),
			idempotencyKey: crypto.randomUUID(),
		})).character;
	}

	beforeAll(async () => {
		pool = new pg.Pool({
			connectionString: process.env.HUB_TEST_POSTGRES_URL,
			ssl: false,
			max: 4,
		});
		store = new PostgresHubStore({
			pool,
			peerSourceCostsEnabled: campaignId => campaign?.id === campaignId,
		});
		await store.pCheckHealth();
		({account: dm} = await pCreateAccountWithSession("Recovery Compatibility DM"));
		campaign = (await store.pCreateCampaign({
			accountId: dm.id,
			name: `Recovery compatibility ${crypto.randomUUID()}`,
			idempotencyKey: crypto.randomUUID(),
		})).campaign;
		rulesVersion = (await store.pCreateRulesVersion({
			accountId: dm.id,
			campaignId: campaign.id,
			schemaVersion: 1,
			rules: {},
			idempotencyKey: crypto.randomUUID(),
		})).rulesVersion;
		await store.pActivateRulesVersion({
			accountId: dm.id,
			campaignId: campaign.id,
			rulesVersionId: rulesVersion.id,
			idempotencyKey: crypto.randomUUID(),
		});
	});

	afterAll(async () => {
		await pool?.end();
	});

	it("checks UUID-acquired and case-sensitive LoH resource identities with both reviewed feature UIDs", async () => {
		const variants = [
			{resourceId: crypto.randomUUID(), featureUid: "lay on hands|xphb"},
			{resourceId: "LayOnHands:CaseSensitive-Pool", featureUid: "lay on hands|xphb"},
			{resourceId: crypto.randomUUID(), featureUid: "lay on hands|paladin|xphb|1"},
			{resourceId: "Pool:LoH:CaseSensitive-A7", featureUid: "lay on hands|paladin|xphb|1"},
		];
		const operationIds = [];

		for (const [index, variant] of variants.entries()) {
			const sourceOwner = (await pCreateAccountWithSession(`Recovery Source ${index}`));
			const targetOwner = (await pCreateAccountWithSession(`Recovery Target ${index}`));
			await pJoinCampaign(sourceOwner.account);
			await pJoinCampaign(targetOwner.account);
			const sourceData = withLayOnHandsIdentity(variant);
			const source = await pCreateCharacter({
				owner: sourceOwner.account,
				name: `Recovery Source ${index}`,
				data: {
					...sourceData,
					name: `Recovery Source ${index}`,
					hp: {current: 20, max: 20, temp: 0},
					inventory: [],
				},
			});
			const target = await pCreateCharacter({
				owner: targetOwner.account,
				name: `Recovery Target ${index}`,
				data: {
					name: `Recovery Target ${index}`,
					abilities: {str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10},
					abilityBonuses: {str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0},
					hp: {current: 5, max: 20, temp: 0},
					classes: [],
					features: [],
					spellcasting: {spellsKnown: [], cantripsKnown: [], spellSlots: {}},
					inventory: [],
				},
			});
			const request = {
				commandId: crypto.randomUUID(),
				contractVersion: 1,
				sourceCharacterId: source.id,
				sourceEntity: {type: "ability", uid: "lay on hands|xphb", version: "xphb-2024-v1"},
				effectTemplateId: "ability.lay-on-hands.heal",
				choice: {amount: 11},
				rulesVersionId: rulesVersion.id,
				targetRef: target.targetRef,
			};
			const created = await store.pCreateStructuredAction({
				accountId: sourceOwner.account.id,
				sessionId: sourceOwner.session.id,
				campaignId: campaign.id,
				protocolVersion: "4",
				...request,
				idempotencyKey: {
					key: request.commandId,
					requestHash: crypto.createHash("sha256").update(JSON.stringify(request)).digest("hex"),
				},
			});
			operationIds.push(created.operation.operationId);
		}

		const persisted = await pool.query(`
			SELECT
				source_cost #>> '{components,0,resourceId}' AS resource_id,
				source_cost #>> '{components,0,featureRef,uid}' AS feature_uid
			FROM hub.semantic_operations
			WHERE id = ANY($1::uuid[])
			ORDER BY source_cost #>> '{components,0,featureRef,uid}', source_cost #>> '{components,0,resourceId}'
		`, [operationIds]);
		expect(persisted.rows).toHaveLength(4);
		expect(persisted.rows).toEqual(expect.arrayContaining(variants.map(({resourceId, featureUid}) => ({
			resource_id: resourceId,
			feature_uid: featureUid,
		}))));

		const sourceCost = (await pool.query(
			`SELECT source_cost FROM hub.semantic_operations WHERE id = $1`,
			[operationIds[0]],
		)).rows[0].source_cost;
		const client = await pool.connect();
		try {
			await client.query("BEGIN");
			await pIsolateRulesHistory(client, [campaign.id]);
			const compatible = await pGetRecoveryCompatibility(client);
			expect(compatible).toMatchObject({
				target: "qualified-full-workflow-fallback",
				compatible: true,
				blockers: [],
				diagnostics: {unsupportedSingularOperationCount: 0},
			});

			await client.query("SAVEPOINT unsupported_template");
			const unsupported = await client.query(`
				INSERT INTO hub.semantic_operations
				SELECT (jsonb_populate_record(
					NULL::hub.semantic_operations,
					to_jsonb(operation) || jsonb_build_object(
						'id', gen_random_uuid(),
						'template_registry_version', 'peer-effects-v2'
					)
				)).*
				FROM hub.semantic_operations operation
				WHERE operation.id = $1
				RETURNING id
			`, [operationIds[0]]);
			expect(unsupported.rowCount).toBe(1);
			const unsupportedResult = await pGetRecoveryCompatibility(client);
			expect(unsupportedResult).toMatchObject({
				compatible: false,
				blockers: ["UNSUPPORTED_SINGULAR_TEMPLATE_HISTORY"],
				diagnostics: {unsupportedSingularOperationCount: 1},
			});
			await client.query("ROLLBACK TO SAVEPOINT unsupported_template");
			await client.query("RELEASE SAVEPOINT unsupported_template");

			await client.query("SAVEPOINT malformed_cost");
			const malformedCost = structuredClone(sourceCost);
			malformedCost.components[0].resourceId = " Pool:malformed";
			const malformed = await client.query(`
				INSERT INTO hub.semantic_operations
				SELECT (jsonb_populate_record(
					NULL::hub.semantic_operations,
					to_jsonb(operation) || jsonb_build_object(
						'id', gen_random_uuid(),
						'source_cost', $2::jsonb
					)
				)).*
				FROM hub.semantic_operations operation
				WHERE operation.id = $1
				RETURNING id
			`, [operationIds[0], JSON.stringify(malformedCost)]);
			expect(malformed.rowCount).toBe(1);
			const malformedResult = await pGetRecoveryCompatibility(client);
			expect(malformedResult.compatible).toBe(false);
			expect(malformedResult.diagnostics.unsupportedSingularOperationCount).toBe(1);
			await client.query("ROLLBACK TO SAVEPOINT malformed_cost");
			await client.query("RELEASE SAVEPOINT malformed_cost");

			await client.query("SAVEPOINT incomplete_cost");
			const incompleteCost = structuredClone(sourceCost);
			delete incompleteCost.components[0].featureRef;
			const incomplete = await client.query(`
				INSERT INTO hub.semantic_operations
				SELECT (jsonb_populate_record(
					NULL::hub.semantic_operations,
					to_jsonb(operation) || jsonb_build_object(
						'id', gen_random_uuid(),
						'source_cost', $2::jsonb
					)
				)).*
				FROM hub.semantic_operations operation
				WHERE operation.id = $1
				RETURNING id
			`, [operationIds[0], JSON.stringify(incompleteCost)]);
			expect(incomplete.rowCount).toBe(1);
			const incompleteResult = await pGetRecoveryCompatibility(client);
			expect(incompleteResult.compatible).toBe(false);
			expect(incompleteResult.diagnostics.unsupportedSingularOperationCount).toBe(1);
			await client.query("ROLLBACK TO SAVEPOINT incomplete_cost");
			await client.query("RELEASE SAVEPOINT incomplete_cost");

			// Group 1 peer spells postdate fallback B, so their history blocks it; fallback C declares and serves them, and a
			// fallback that declares only part of Group 1 still blocks the rest.
			expect(await pGetRecoveryCompatibility(client, {fallbackDescriptor: FALLBACK_C})).toMatchObject({compatible: true, blockers: []});
			for (const [effectTemplateId, uid, castLevel] of [
				["spell.heal.heal", "heal|xphb", 6],
				["spell.lesser-restoration.end-poisoned", "lesser restoration|phb", 2],
				["spell.greater-restoration.end-petrified", "greater restoration|xphb", 9],
			]) {
				await client.query("SAVEPOINT group1_template");
				await pCloneOperation(client, operationIds[0], {
					effect_template_id: effectTemplateId,
					source_entity: getSpellSourceEntity(uid),
					choice: {castLevel},
					source_cost: getSpellSlotCost(castLevel),
				});
				const blocked = {compatible: false, blockers: ["UNSUPPORTED_SINGULAR_TEMPLATE_HISTORY"], diagnostics: {unsupportedSingularOperationCount: 1}};
				const isRow = contract => contract.effectTemplateId === effectTemplateId && contract.sourceEntity.uid === uid;
				expect({
					default: await pGetRecoveryCompatibility(client),
					fallbackB: await pGetRecoveryCompatibility(client, {fallbackDescriptor: FALLBACK_B}),
					fallbackBV2: await pGetRecoveryCompatibility(client, {fallbackDescriptor: FALLBACK_B_V2}),
					fallbackC: await pGetRecoveryCompatibility(client, {fallbackDescriptor: FALLBACK_C}),
					withoutThisTemplate: await pGetRecoveryCompatibility(client, {fallbackDescriptor: withoutContracts(isRow)}),
					withOnlyTheOtherEdition: await pGetRecoveryCompatibility(client, {fallbackDescriptor: withoutContracts(contract =>
						contract.effectTemplateId === effectTemplateId && contract.sourceEntity.uid !== uid)}),
				}).toMatchObject({
					default: blocked,
					fallbackB: blocked,
					fallbackBV2: blocked,
					fallbackC: {compatible: true, blockers: [], diagnostics: {unsupportedSingularOperationCount: 0}},
					withoutThisTemplate: blocked,
					withOnlyTheOtherEdition: {compatible: true, blockers: [], diagnostics: {unsupportedSingularOperationCount: 0}},
				});
				await client.query("ROLLBACK TO SAVEPOINT group1_template");
				await client.query("RELEASE SAVEPOINT group1_template");
			}

			// Fallback C still holds every Group 1 row to its declared contract.
			for (const [label, effectTemplateId, uid, castLevel, overrides] of [
				["a cast below the spell's level", "spell.heal.heal", "heal|phb", 5, {}],
				["a cast above 9th level", "spell.heal.heal", "heal|phb", 10, {}],
				["a mismatched slot level", "spell.heal.heal", "heal|phb", 6, {source_cost: getSpellSlotCost(7)}],
				["an extra choice key", "spell.lesser-restoration.end-blinded", "lesser restoration|xphb", 2, {choice: {castLevel: 2, condition: "Blinded"}}],
				["an unlisted condition template", "spell.lesser-restoration.end-charmed", "lesser restoration|xphb", 2, {}],
				["another registry", "spell.heal.heal", "heal|phb", 6, {template_registry_version: "peer-effects-v2"}],
				["a multi-target-only template", "spell.prayer-of-healing.heal", "prayer of healing|phb", 2, {}],
			]) {
				await client.query("SAVEPOINT group1_contract");
				await pCloneOperation(client, operationIds[0], {
					effect_template_id: effectTemplateId,
					source_entity: getSpellSourceEntity(uid),
					choice: {castLevel},
					source_cost: getSpellSlotCost(castLevel),
					...overrides,
				});
				expect({label, result: await pGetRecoveryCompatibility(client, {fallbackDescriptor: FALLBACK_C})}).toMatchObject({
					label,
					result: {compatible: false, blockers: ["UNSUPPORTED_SINGULAR_TEMPLATE_HISTORY"], diagnostics: {unsupportedSingularOperationCount: 1}},
				});
				await client.query("ROLLBACK TO SAVEPOINT group1_contract");
				await client.query("RELEASE SAVEPOINT group1_contract");
			}

			// Multi-target Group 1 (Prayer of Healing, Mass Cure Wounds) is judged by the target-set scan the same way, while
			// fallback B's own Mass Healing Word stays readable under every descriptor.
			const pGetMultiTargetResults = async () => {
				const results = {};
				for (const [name, fallbackDescriptor] of Object.entries({
					default: undefined,
					fallbackB: FALLBACK_B,
					fallbackC: FALLBACK_C,
					withoutMassCureWounds: withoutContracts(contract => contract.effectTemplateId === "spell.mass-cure-wounds.heal"),
				})) {
					const result = await pGetRecoveryCompatibility(client, {fallbackDescriptor});
					results[name] = {
						unsupported: result.diagnostics.unsupportedMultiTargetOperationCount,
						blocked: result.blockers.includes("UNSUPPORTED_MULTI_TARGET_SOURCE_HISTORY"),
					};
				}
				return results;
			};
			const multiTargetBaseline = await pGetMultiTargetResults();
			expect(Object.values(multiTargetBaseline)).toEqual(Array(4).fill({unsupported: 0, blocked: false}));
			for (const [label, effectTemplateId, uid, castLevel, multiTarget, overrides, expected] of [
				["Mass Healing Word", "spell.mass-healing-word.heal", "mass healing word|xphb", 3, {candidateCount: 6}, {}, [false, false, false, false]],
				["PHB Prayer of Healing for six", "spell.prayer-of-healing.heal", "prayer of healing|phb", 2, {candidateCount: 6}, {}, [true, true, false, false]],
				["Mass Cure Wounds at 9th level", "spell.mass-cure-wounds.heal", "mass cure wounds|xphb", 9, {candidateCount: 1}, {}, [true, true, false, true]],
				["XPHB Prayer of Healing for six", "spell.prayer-of-healing.heal", "prayer of healing|xphb", 2, {candidateCount: 6}, {}, [true, true, true, true]],
				["Mass Cure Wounds at 4th level", "spell.mass-cure-wounds.heal", "mass cure wounds|phb", 4, {candidateCount: 2}, {}, [true, true, true, true]],
				["Prayer of Healing without target no-op", "spell.prayer-of-healing.heal", "prayer of healing|phb", 2, {candidateCount: 2, allowTargetNoOp: false}, {}, [true, true, true, true]],
				["singular Heal as a target set", "spell.heal.heal", "heal|phb", 6, {candidateCount: 1}, {}, [true, true, true, true]],
				["Prayer of Healing on the singular registry", "spell.prayer-of-healing.heal", "prayer of healing|phb", 2, {candidateCount: 2}, {template_registry_version: "peer-effects-v1"}, [true, true, true, true]],
			]) {
				await client.query("SAVEPOINT group1_multi_target");
				await pCloneOperation(client, operationIds[0], {
					effect_template_id: effectTemplateId,
					source_entity: getSpellSourceEntity(uid),
					choice: {castLevel},
					source_cost: getSpellSlotCost(castLevel),
					...overrides,
				}, {multiTarget});
				const results = await pGetMultiTargetResults();
				const [isDefaultBlocked, isFallbackBBlocked, isFallbackCBlocked, isPartialBlocked] = expected;
				expect({label, results}).toEqual({
					label,
					results: {
						default: {unsupported: Number(isDefaultBlocked), blocked: isDefaultBlocked},
						fallbackB: {unsupported: Number(isFallbackBBlocked), blocked: isFallbackBBlocked},
						fallbackC: {unsupported: Number(isFallbackCBlocked), blocked: isFallbackCBlocked},
						withoutMassCureWounds: {unsupported: Number(isPartialBlocked), blocked: isPartialBlocked},
					},
				});
				await client.query("ROLLBACK TO SAVEPOINT group1_multi_target");
				await client.query("RELEASE SAVEPOINT group1_multi_target");
			}
			await client.query("ROLLBACK");
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}

		await expect(pGetRecoveryCompatibility({
			query: async () => { throw new Error("simulated database query failure"); },
		})).rejects.toThrow("simulated database query failure");

		const missingDatabaseName = crypto.randomUUID().replaceAll("-", "");
		const queryFailure = spawnSync(process.execPath, [checkerScript], {
			encoding: "utf8",
			timeout: 15_000,
			env: {
				...process.env,
				DATABASE_URL: getUnavailableDatabaseUrl(process.env.HUB_TEST_POSTGRES_URL, missingDatabaseName).toString(),
				HUB_DATABASE_SSL: "false",
			},
		});
		expect(queryFailure.status).not.toBe(0);
		expect(queryFailure.stdout).toBe("");
		expect(queryFailure.stderr).toContain("RECOVERY_COMPATIBILITY_QUERY_FAILED");
	});

	it("blocks recovery on active catalog-2 or legacy peerTargeting rules and only warns on historical ones", async () => {
		const pCreateRulesCampaign = async () => (await store.pCreateCampaign({
			accountId: dm.id,
			name: `Recovery rules ${crypto.randomUUID()}`,
			idempotencyKey: crypto.randomUUID(),
		})).campaign;
		const untouched = await pCreateRulesCampaign();
		const changed = await pCreateRulesCampaign();
		const republished = await pCreateRulesCampaign();

		// The exact documents r15's storage normalization writes for each switch position.
		const peerOffPolicy = createDefaultCampaignRulesPolicy();
		peerOffPolicy.catalogVersion = CAMPAIGN_RULES_CATALOG_VERSION;
		peerOffPolicy.rules.push({id: CAMPAIGN_PEER_TARGETING_RULE_ID, ruleSchemaVersion: 1, mode: "enforced", parameters: {enabled: false}});
		const documents = {
			catalogOne: normalizeCampaignRulesPolicyForStorage(createDefaultCampaignRulesPolicy()),
			peerOff: normalizeCampaignRulesPolicyForStorage(peerOffPolicy),
			stashOn: normalizeCampaignRulesPolicyForStorage(withCampaignStashWithdrawalPolicy(createDefaultCampaignRulesPolicy(), {enabled: true})),
			legacy: normalizeCampaignRules({}),
			legacyPeerOff: normalizeCampaignRules({peerTargeting: false}),
		};
		expect(documents.catalogOne.catalogVersion).toBe(1);
		expect(documents.peerOff.catalogVersion).toBe(2);
		expect(documents.stashOn.catalogVersion).toBe(2);
		expect(documents.legacy).not.toHaveProperty("peerTargeting");
		expect(documents.legacyPeerOff.peerTargeting).toBe(false);

		const client = await pool.connect();
		try {
			await client.query("BEGIN");
			await pIsolateRulesHistory(client, [campaign.id, untouched.id, changed.id, republished.id]);
			const baseline = await pGetRecoveryCompatibility(client);
			expect(baseline).toMatchObject({compatible: true, blockers: [], diagnostics: {unsupportedActiveRulesVersionCount: 0}});

			await pInsertRulesVersion(client, {campaignId: untouched.id, rules: documents.legacy});
			await pInsertRulesVersion(client, {campaignId: untouched.id, rules: documents.catalogOne, isActivate: true});
			const clean = await pGetRecoveryCompatibility(client);
			expect(clean).toMatchObject({
				compatible: true,
				blockers: [],
				warnings: baseline.warnings,
				diagnostics: {
					rulesVersionCount: baseline.diagnostics.rulesVersionCount + 2,
					unsupportedActiveRulesVersionCount: 0,
					unsupportedHistoricalRulesVersionCount: baseline.diagnostics.unsupportedHistoricalRulesVersionCount,
				},
			});

			const fallbackCBaseline = await pGetRecoveryCompatibility(client, {fallbackDescriptor: FALLBACK_C});
			for (const key of ["peerOff", "stashOn", "legacyPeerOff"]) {
				await client.query("SAVEPOINT active_rules");
				await pInsertRulesVersion(client, {campaignId: changed.id, rules: documents[key], isActivate: true});
				const active = await pGetRecoveryCompatibility(client);
				expect({key, result: active}).toMatchObject({
					key,
					result: {
						compatible: false,
						blockers: ["UNSUPPORTED_ACTIVE_RULES_POLICY"],
						diagnostics: {
							unsupportedActiveRulesVersionCount: 1,
							unsupportedHistoricalRulesVersionCount: baseline.diagnostics.unsupportedHistoricalRulesVersionCount,
						},
					},
				});
				// Spelling fallback B out changes nothing; the default is exactly B.
				expect(await pGetRecoveryCompatibility(client, {fallbackDescriptor: FALLBACK_B})).toEqual(active);
				// Fallback C reads catalog 2 (stash opt-in, peer targeting Off) and the legacy key.
				const onFallbackC = await pGetRecoveryCompatibility(client, {fallbackDescriptor: FALLBACK_C});
				expect({key, result: onFallbackC}).toMatchObject({
					key,
					result: {
						compatible: fallbackCBaseline.compatible,
						blockers: fallbackCBaseline.blockers,
						diagnostics: {
							unsupportedActiveRulesVersionCount: 0,
							unsupportedHistoricalRulesVersionCount: fallbackCBaseline.diagnostics.unsupportedHistoricalRulesVersionCount,
						},
					},
				});
				await client.query("ROLLBACK TO SAVEPOINT active_rules");
				await client.query("RELEASE SAVEPOINT active_rules");
			}

			// The legacy key is a separate declaration: a catalog-2 reader that does not read it still blocks on it.
			await client.query("SAVEPOINT legacy_key");
			await pInsertRulesVersion(client, {campaignId: changed.id, rules: documents.legacyPeerOff, isActivate: true});
			expect(await pGetRecoveryCompatibility(client, {fallbackDescriptor: {...FALLBACK_C, legacyPeerTargetingKey: false}}))
				.toMatchObject({compatible: false, blockers: expect.arrayContaining(["UNSUPPORTED_ACTIVE_RULES_POLICY"])});
			await client.query("ROLLBACK TO SAVEPOINT legacy_key");
			await client.query("RELEASE SAVEPOINT legacy_key");

			// Catalog 3 (and a non-numeric catalog) is unknown to every fallback: active blocks, historical warns.
			for (const catalogVersion of [3, "2"]) {
				await client.query("SAVEPOINT unknown_catalog");
				await pInsertRulesVersion(client, {campaignId: changed.id, rules: {...documents.stashOn, catalogVersion}, isActivate: true});
				for (const fallbackDescriptor of [undefined, FALLBACK_C]) {
					expect({catalogVersion, result: await pGetRecoveryCompatibility(client, {fallbackDescriptor})}).toMatchObject({
						catalogVersion,
						result: {compatible: false, blockers: expect.arrayContaining(["UNSUPPORTED_ACTIVE_RULES_POLICY"])},
					});
				}
				await pInsertRulesVersion(client, {campaignId: changed.id, rules: documents.catalogOne, isActivate: true});
				expect(await pGetRecoveryCompatibility(client, {fallbackDescriptor: FALLBACK_C})).toMatchObject({
					compatible: fallbackCBaseline.compatible,
					warnings: ["UNSUPPORTED_HISTORICAL_RULES_POLICY"],
					diagnostics: {
						unsupportedActiveRulesVersionCount: 0,
						unsupportedHistoricalRulesVersionCount: fallbackCBaseline.diagnostics.unsupportedHistoricalRulesVersionCount + 1,
					},
				});
				await client.query("ROLLBACK TO SAVEPOINT unknown_catalog");
				await client.query("RELEASE SAVEPOINT unknown_catalog");
			}

			// The runbook remedy: the DM republishes a clean policy, leaving the catalog-2 versions as history only.
			await pInsertRulesVersion(client, {campaignId: republished.id, rules: documents.peerOff, isActivate: true});
			expect((await pGetRecoveryCompatibility(client)).compatible).toBe(false);
			await pInsertRulesVersion(client, {campaignId: republished.id, rules: documents.stashOn, isActivate: true});
			await pInsertRulesVersion(client, {campaignId: republished.id, rules: documents.legacyPeerOff, isActivate: true});
			await pInsertRulesVersion(client, {campaignId: republished.id, rules: documents.catalogOne, isActivate: true});
			const historical = await pGetRecoveryCompatibility(client);
			expect(historical).toMatchObject({
				compatible: true,
				blockers: [],
				warnings: ["UNSUPPORTED_HISTORICAL_RULES_POLICY"],
				diagnostics: {
					unsupportedActiveRulesVersionCount: 0,
					unsupportedHistoricalRulesVersionCount: baseline.diagnostics.unsupportedHistoricalRulesVersionCount + 3,
				},
			});
			expect(JSON.stringify(historical)).not.toContain(republished.id);
			// On fallback C that catalog-2 and legacy-key history is readable, so it is not even a warning.
			expect(await pGetRecoveryCompatibility(client, {fallbackDescriptor: FALLBACK_C})).toMatchObject({
				compatible: true,
				blockers: [],
				diagnostics: {
					unsupportedActiveRulesVersionCount: 0,
					unsupportedHistoricalRulesVersionCount: fallbackCBaseline.diagnostics.unsupportedHistoricalRulesVersionCount,
				},
			});
			await client.query("ROLLBACK");
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	});
	it("blocks named-modifier v2 history the fallback does not declare, and every v2 row without a descriptor", async () => {
		const owner = await pCreateAccountWithSession("Recovery v2 Owner");
		await pJoinCampaign(owner.account);
		const target = await pCreateCharacter({
			owner: owner.account,
			name: "Recovery v2 Target",
			data: {
				name: "Recovery v2 Target",
				abilities: {str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10},
				abilityBonuses: {str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0},
				hp: {current: 20, max: 20, temp: 0},
				classes: [],
				features: [],
				spellcasting: {spellsKnown: [], cantripsKnown: [], spellSlots: {}},
				inventory: [],
			},
		});
		const pInsertV2 = async (client, kind, getArguments, revision) => {
			const id = crypto.randomUUID();
			await client.query(`
				INSERT INTO hub.semantic_operations (
					id, campaign_id, target_character_id, status, version, kind, arguments, resulting_character_revision
				) VALUES ($1, $2, $3, 'applied', 2, $4, $5::jsonb, $6)
			`, [id, campaign.id, target.id, kind, JSON.stringify(getArguments(id)), revision]);
		};
		const client = await pool.connect();
		try {
			await client.query("BEGIN");
			await pIsolateRulesHistory(client, [campaign.id]);
			const descriptors = {
				default: undefined,
				fallbackB: FALLBACK_B,
				addOnly: {...FALLBACK_B, namedModifierOperationKinds: ["named_modifier.add"]},
				fallbackC: FALLBACK_C,
			};
			const baseline = {};
			for (const [name, fallbackDescriptor] of Object.entries(descriptors)) {
				baseline[name] = await pGetRecoveryCompatibility(client, {fallbackDescriptor});
			}
			expect(baseline.default.diagnostics.fallbackDescriptor).toEqual(DEFAULT_RECOVERY_FALLBACK_DESCRIPTOR);
			expect(baseline.default.diagnostics.fallbackDescriptor).toEqual(FALLBACK_B_V2);
			expect(baseline.fallbackB.diagnostics.fallbackDescriptor).toEqual(FALLBACK_B_V2);

			await pInsertV2(client, "named_modifier.add", id => ({modifier: {id, name: "Field blessing", type: "save:wis", value: 2, note: "", enabled: true}}), 910001);
			await pInsertV2(client, "hp.temp_grant", () => ({amount: 7}), 910002);
			const after = {};
			for (const [name, fallbackDescriptor] of Object.entries(descriptors)) {
				after[name] = await pGetRecoveryCompatibility(client, {fallbackDescriptor});
				expect(after[name].diagnostics.namedModifierOperationCount).toBe(baseline[name].diagnostics.namedModifierOperationCount + 2);
			}
			// No descriptor is fallback B: it reads no v2 kind, so every v2 row blocks.
			for (const name of ["default", "fallbackB"]) {
				expect({name, result: after[name]}).toMatchObject({
					name,
					result: {
						compatible: false,
						blockers: expect.arrayContaining(["UNSUPPORTED_NAMED_MODIFIER_HISTORY"]),
						diagnostics: {unsupportedNamedModifierOperationCount: baseline[name].diagnostics.unsupportedNamedModifierOperationCount + 2},
					},
				});
			}
			expect(after.addOnly).toMatchObject({
				compatible: false,
				blockers: expect.arrayContaining(["UNSUPPORTED_NAMED_MODIFIER_HISTORY"]),
				diagnostics: {unsupportedNamedModifierOperationCount: baseline.addOnly.diagnostics.unsupportedNamedModifierOperationCount + 1},
			});
			// A fallback that declares every persisted kind is unaffected by that history.
			expect(after.fallbackC).toMatchObject({
				compatible: baseline.fallbackC.compatible,
				blockers: baseline.fallbackC.blockers,
				diagnostics: {unsupportedNamedModifierOperationCount: baseline.fallbackC.diagnostics.unsupportedNamedModifierOperationCount},
			});
			expect(after.fallbackC.blockers).not.toContain("UNSUPPORTED_NAMED_MODIFIER_HISTORY");
			await client.query("ROLLBACK");
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	});
});

describe("Campaign Hub recovery compatibility URL fixture", () => {
	it("changes only the database path when constructing an unavailable database URL", () => {
		const databaseUrl = "postgresql://hub_test:example%2Dfixture@example.invalid:5433/hub?sslmode=verify-full&application_name=recovery-test&options=-c%20role%3Dhub_test#fixture-fragment";
		const originalUrl = new URL(databaseUrl);
		const originalHref = originalUrl.href;

		const unavailableDatabaseUrl = getUnavailableDatabaseUrl(databaseUrl, "0123456789abcdef0123456789abcdef");

		expect(unavailableDatabaseUrl.href).toBe("postgresql://hub_test:example%2Dfixture@example.invalid:5433/hub_missing_0123456789abcdef0123456789abcdef?sslmode=verify-full&application_name=recovery-test&options=-c%20role%3Dhub_test#fixture-fragment");
		expect(unavailableDatabaseUrl.username).toBe(originalUrl.username);
		expect(unavailableDatabaseUrl.password).toBe(originalUrl.password);
		expect(unavailableDatabaseUrl.password).not.toBe("");
		expect(unavailableDatabaseUrl.host).toBe(originalUrl.host);
		expect(unavailableDatabaseUrl.port).toBe(originalUrl.port);
		expect(unavailableDatabaseUrl.search).toBe(originalUrl.search);
		expect(unavailableDatabaseUrl.hash).toBe(originalUrl.hash);
		expect(unavailableDatabaseUrl.hash).not.toBe("");
		expect(originalUrl.href).toBe(originalHref);
	});
});
