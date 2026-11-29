import crypto from "node:crypto";
import pg from "pg";

import {createDefaultCampaignRulesPolicy} from "../../../js/hub/hub-campaign-rules.js";
import {MemoryHubStore} from "../../../server/src/memory-hub-store.js";
import {PostgresHubStore} from "../../../server/src/postgres-hub-store.js";
import {getExpectedCarryBasis} from "../../../server/src/carry-basis.js";
import {
	EXPECTED_GOVERNED_WRITE_FENCE_SUMMARY,
	pRunGovernedWriteFenceScenario,
} from "./campaign-rule-governed-fence-test-utils.js";

const {Pool} = pg;
const describePostgres = process.env.HUB_TEST_POSTGRES_URL ? describe : describe.skip;

function command (key, requestHash = `hash:${key}`) {
	return {key, requestHash};
}

function getSqlText (query) {
	return typeof query === "string" ? query : query.text;
}

function createRulesManagementInterleavingPool ({pool, pPublish}) {
	let resolveVersionsRead;
	let resolvePublished;
	const pVersionsRead = new Promise(resolve => resolveVersionsRead = resolve);
	const pPublished = new Promise(resolve => resolvePublished = resolve);
	let publishPromise = null;
	const pTriggerPublish = () => {
		publishPromise ||= pPublish().finally(resolvePublished);
		return publishPromise;
	};
	const isPointerRead = query => {
		const sql = getSqlText(query);
		return sql.includes("SELECT active_rules_version_id")
			&& sql.includes("FROM hub.campaigns")
			&& !sql.includes("FOR UPDATE");
	};
	const isVersionHistoryRead = query => {
		const sql = getSqlText(query);
		return sql.includes("FROM hub.rules_versions")
			&& sql.includes("ORDER BY version DESC");
	};
	return {
		query: async (query, values) => {
			if (isPointerRead(query)) {
				await pVersionsRead;
				await pTriggerPublish();
				return pool.query(query, values);
			}
			if (isVersionHistoryRead(query)) {
				const result = await pool.query(query, values);
				resolveVersionsRead();
				await pPublished;
				return result;
			}
			return pool.query(query, values);
		},
		connect: async () => {
			const client = await pool.connect();
			return {
				query: async (query, values) => {
					const result = await client.query(query, values);
					if (isPointerRead(query)) await pTriggerPublish();
					return result;
				},
				release: () => client.release(),
			};
		},
	};
}

function normalizeDynamicValues (value) {
	const replacements = new Map();
	let uuidIx = 0;
	const visit = input => {
		if (Array.isArray(input)) return input.map(visit);
		if (input && typeof input === "object") {
			return Object.fromEntries(Object.entries(input).map(([key, child]) => [key, visit(child)]));
		}
		if (typeof input !== "string") return input;
		if (/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input)) {
			if (!replacements.has(input)) replacements.set(input, `<uuid:${++uuidIx}>`);
			return replacements.get(input);
		}
		if (/^\d{4}-\d{2}-\d{2}T/.test(input)) return "<timestamp>";
		return input;
	};
	return visit(structuredClone(value));
}

function setContentPolicy (policy, {sources, species, editions}) {
	policy.rules.find(rule => rule.id === "content.sources.allowed").parameters.sources = sources;
	policy.rules.find(rule => rule.id === "content.species.allowed").parameters.species = species;
	policy.rules.find(rule => rule.id === "content.editions.allowed").parameters.editions = editions;
	return policy;
}

async function pGetErrorCode (promise) {
	try {
		await promise;
		return null;
	} catch (error) {
		return error?.code || null;
	}
}

async function pRunContentScenario (store, label) {
	const account = await store.pUpsertOAuthAccount({
		provider: "test",
		providerSubject: `${label}-content-${crypto.randomUUID()}`,
		displayName: `${label} content DM`,
	});
	const session = await store.pCreateSession({
		accountId: account.id,
		tokenHash: crypto.randomBytes(32).toString("hex"),
		expiresAt: new Date(Date.now() + 60_000),
	});
	const campaign = (await store.pCreateCampaign({
		accountId: account.id,
		name: `${label} content policy`,
		idempotencyKey: command(`${label}:content:campaign`),
	})).campaign;
	const transferSourceAccount = await store.pUpsertOAuthAccount({
		provider: "test",
		providerSubject: `${label}-content-source-${crypto.randomUUID()}`,
		displayName: `${label} transfer source`,
	});
	const transferTargetAccount = await store.pUpsertOAuthAccount({
		provider: "test",
		providerSubject: `${label}-content-target-${crypto.randomUUID()}`,
		displayName: `${label} transfer target`,
	});
	for (const [member, suffix] of [[transferSourceAccount, "source"], [transferTargetAccount, "target"]]) {
		const tokenHash = crypto.randomBytes(32).toString("hex");
		await store.pCreateInvite({
			accountId: account.id,
			campaignId: campaign.id,
			role: "player",
			tokenHash,
			expiresAt: new Date(Date.now() + 60_000),
			maxUses: 1,
			idempotencyKey: command(`${label}:content:${suffix}:invite`),
		});
		await store.pRedeemInvite({
			accountId: member.id,
			tokenHash,
			idempotencyKey: command(`${label}:content:${suffix}:redeem`),
		});
	}
	const permissive = await store.pCreateAndActivateRulesPolicy({
		accountId: account.id,
		campaignId: campaign.id,
		policy: createDefaultCampaignRulesPolicy(),
		expectedActiveRulesVersionId: null,
		idempotencyKey: command(`${label}:content:permissive`),
	});
	const legacy = (await store.pCreateCharacter({
		accountId: account.id,
		campaignId: campaign.id,
		data: {
			name: "Private legacy name",
			race: {name: "Elf", source: "XPHB", edition: "one"},
			inventory: [{id: "legacy-item", item: {name: "Legacy item", source: "XPHB", edition: "one"}, quantity: 1}],
		},
		schemaVersion: 1,
		clientImportId: `${label}:legacy`,
		rulesVersionId: permissive.rulesVersion.id,
		idempotencyKey: command(`${label}:content:legacy`),
	})).character;
	const transferSource = (await store.pCreateCharacter({
		accountId: transferSourceAccount.id,
		campaignId: campaign.id,
		data: {
			name: "Transfer source",
			inventory: [{id: "transfer-legacy-item", item: {name: "Legacy item", source: "XPHB", edition: "one"}, quantity: 1}],
		},
		schemaVersion: 1,
		clientImportId: `${label}:transfer-source`,
		rulesVersionId: permissive.rulesVersion.id,
		idempotencyKey: command(`${label}:content:transfer-source`),
	})).character;
	const detached = (await store.pCreateCharacter({
		accountId: account.id,
		data: {name: "Detached", feats: [{name: "Personal feat", source: "PERSONAL"}]},
		schemaVersion: 1,
		clientImportId: `${label}:detached`,
		idempotencyKey: command(`${label}:content:detached`),
	})).character;
	const restrictedPolicy = setContentPolicy(createDefaultCampaignRulesPolicy(), {
		sources: ["PHB"],
		species: ["Human (Base)|PHB"],
		editions: ["2014"],
	});
	const restricted = await store.pCreateAndActivateRulesPolicy({
		accountId: account.id,
		campaignId: campaign.id,
		policy: restrictedPolicy,
		expectedActiveRulesVersionId: permissive.rulesVersion.id,
		idempotencyKey: command(`${label}:content:restricted`),
	});
	const rulesVersionId = restricted.rulesVersion.id;
	const replayedLegacy = (await store.pCreateCharacter({
		accountId: account.id,
		campaignId: campaign.id,
		data: {name: "Discarded denied replay", race: {name: "Elf", source: "XPHB", edition: "one"}},
		schemaVersion: 1,
		clientImportId: `${label}:legacy`,
		rulesVersionId: null,
		idempotencyKey: command(`${label}:content:existing-replay`),
	})).character;
	await store.pAwardItems({
		accountId: account.id,
		campaignId: campaign.id,
		source: {kind: "catalog", item: {name: "Legacy item", source: "XPHB", edition: "one"}},
		targetCharacterIds: [legacy.id],
		quantity: 1,
		rulesVersionId,
		idempotencyKey: command(`${label}:content:legacy-top-up`),
	});
	const legacyAwardQuantity = (await store.pGetCharacter({accountId: account.id, characterId: legacy.id}))
		.character.data.inventory.find(entry => entry.id === "legacy-item")?.quantity;
	const allowed = (await store.pCreateCharacter({
		accountId: account.id,
		campaignId: campaign.id,
		data: {name: "Allowed", race: {name: "Human (Base)", source: "PHB", edition: "classic"}, inventory: []},
		schemaVersion: 1,
		clientImportId: `${label}:allowed`,
		rulesVersionId,
		idempotencyKey: command(`${label}:content:allowed`),
	})).character;
	const transferTarget = (await store.pCreateCharacter({
		accountId: transferTargetAccount.id,
		campaignId: campaign.id,
		data: {name: "Transfer target", race: {name: "Human (Base)", source: "PHB", edition: "classic"}, inventory: []},
		schemaVersion: 1,
		clientImportId: `${label}:transfer-target`,
		rulesVersionId,
		idempotencyKey: command(`${label}:content:transfer-target`),
	})).character;
	const transfer = (await store.pProposeTransfer({
		accountId: transferSourceAccount.id,
		campaignId: campaign.id,
		sourceKind: "character",
		sourceId: transferSource.id,
		targetKind: "character",
		targetId: transferTarget.id,
		payload: {items: [{entryId: "transfer-legacy-item", quantity: 1}]},
		idempotencyKey: command(`${label}:content:transfer`),
	})).transfer;
	const legacyAfterReservation = (await store.pGetCharacter({
		accountId: account.id,
		characterId: legacy.id,
	})).character;
	const sessionId = session.id;
	const lease = await store.pAcquireCharacterLease({
		accountId: account.id,
		sessionId,
		characterId: legacy.id,
	});
	const unrelated = (await store.pPatchCharacter({
		accountId: account.id,
		sessionId,
		characterId: legacy.id,
		baseRevision: legacyAfterReservation.revision,
		leaseEpoch: lease.epoch,
		patches: [{op: "replace", path: "/name", value: "Legacy renamed"}],
		rulesVersionId,
		idempotencyKey: command(`${label}:content:unrelated`),
	})).character;
	const eventsBeforeRejectedWrites = (await store.pListVisibleEvents({
		accountId: account.id,
		campaignId: campaign.id,
		limit: 500,
	})).length;
	const codes = {
		import: await pGetErrorCode(store.pCreateCharacter({
			accountId: account.id,
			campaignId: campaign.id,
			data: {name: "Denied import", race: {name: "Elf", source: "XPHB", edition: "one"}},
			schemaVersion: 1,
			clientImportId: `${label}:denied-import`,
			rulesVersionId,
			idempotencyKey: command(`${label}:content:denied-import`),
		})),
		stalePin: await pGetErrorCode(store.pCreateCharacter({
			accountId: account.id,
			campaignId: campaign.id,
			data: {name: "Stale pin", race: {name: "Human (Base)", source: "PHB", edition: "classic"}},
			schemaVersion: 1,
			clientImportId: `${label}:stale-pin`,
			rulesVersionId: permissive.rulesVersion.id,
			idempotencyKey: command(`${label}:content:stale-pin`),
		})),
		patch: await pGetErrorCode(store.pPatchCharacter({
			accountId: account.id,
			sessionId,
			characterId: legacy.id,
			baseRevision: unrelated.revision,
			leaseEpoch: lease.epoch,
			patches: [{op: "add", path: "/feats", value: [{name: "Denied feat", source: "XPHB", edition: "one"}]}],
			rulesVersionId,
			idempotencyKey: command(`${label}:content:denied-patch`),
		})),
		clone: await pGetErrorCode(store.pCloneCharacter({
			accountId: account.id,
			characterId: legacy.id,
			campaignId: campaign.id,
			rulesVersionId,
			idempotencyKey: command(`${label}:content:denied-clone`),
		})),
		move: await pGetErrorCode(store.pMoveCharacter({
			accountId: account.id,
			characterId: detached.id,
			campaignId: campaign.id,
			rulesVersionId,
			idempotencyKey: command(`${label}:content:denied-move`),
		})),
		grant: await pGetErrorCode(store.pGrantItem({
			accountId: account.id,
			campaignId: campaign.id,
			characterId: allowed.id,
			item: {name: "Denied item", source: "XPHB", edition: "one"},
			rulesVersionId,
			idempotencyKey: command(`${label}:content:denied-grant`),
		})),
		award: await pGetErrorCode(store.pAwardItems({
			accountId: account.id,
			campaignId: campaign.id,
			source: {kind: "catalog", item: {name: "Denied batch item", source: "XPHB", edition: "one"}},
			targetCharacterIds: [allowed.id],
			quantity: 1,
			rulesVersionId,
			idempotencyKey: command(`${label}:content:denied-award`),
		})),
		directTransferStalePin: await pGetErrorCode(store.pProposeTransfer({
			accountId: account.id,
			campaignId: campaign.id,
			sourceKind: "character",
			sourceId: legacy.id,
			targetKind: "character",
			targetId: allowed.id,
			payload: {items: [{entryId: "legacy-item", quantity: 1}]},
			rulesVersionId: permissive.rulesVersion.id,
			idempotencyKey: command(`${label}:content:stale-direct-transfer`),
		})),
		directTransfer: await pGetErrorCode(store.pProposeTransfer({
			accountId: account.id,
			campaignId: campaign.id,
			sourceKind: "character",
			sourceId: legacy.id,
			targetKind: "character",
			targetId: allowed.id,
			payload: {items: [{entryId: "legacy-item", quantity: 1}]},
			rulesVersionId,
			idempotencyKey: command(`${label}:content:denied-direct-transfer`),
		})),
		transferStalePin: await pGetErrorCode(store.pResolveTransfer({
			accountId: transferTargetAccount.id,
			campaignId: campaign.id,
			transferId: transfer.id,
			decision: "accept",
			rulesVersionId: permissive.rulesVersion.id,
			idempotencyKey: command(`${label}:content:stale-transfer`),
		})),
		transfer: await pGetErrorCode(store.pResolveTransfer({
			accountId: transferTargetAccount.id,
			campaignId: campaign.id,
			transferId: transfer.id,
			decision: "accept",
			rulesVersionId,
			idempotencyKey: command(`${label}:content:denied-transfer`),
		})),
	};
	const eventsAfterRejectedWrites = (await store.pListVisibleEvents({
		accountId: account.id,
		campaignId: campaign.id,
		limit: 500,
	})).length;
	await store.pResolveTransfer({
		accountId: transferTargetAccount.id,
		campaignId: campaign.id,
		transferId: transfer.id,
		decision: "reject",
		idempotencyKey: command(`${label}:content:restore-transfer`),
	});
	const rolledBack = await store.pActivateRulesPolicyVersion({
		accountId: account.id,
		campaignId: campaign.id,
		rulesVersionId: permissive.rulesVersion.id,
		expectedActiveRulesVersionId: rulesVersionId,
		idempotencyKey: command(`${label}:content:rollback`),
	});
	const admittedAfterRollback = (await store.pCreateCharacter({
		accountId: account.id,
		campaignId: campaign.id,
		data: {name: "Admitted after rollback", race: {name: "Elf", source: "XPHB", edition: "one"}},
		schemaVersion: 1,
		clientImportId: `${label}:after-rollback`,
		rulesVersionId: permissive.rulesVersion.id,
		idempotencyKey: command(`${label}:content:after-rollback`),
	})).character;
	return {
		codes,
		unrelated: {
			name: unrelated.data.name,
			raceSource: unrelated.data.race.source,
		},
		rejectedEventDelta: eventsAfterRejectedWrites - eventsBeforeRejectedWrites,
		replayedExistingImport: replayedLegacy.id === legacy.id && replayedLegacy.revision === legacy.revision,
		legacyAwardQuantity,
		legacyQuantityAfterDirectFailures: (await store.pGetCharacter({accountId: account.id, characterId: legacy.id}))
			.character.data.inventory.find(entry => entry.id === "legacy-item")?.quantity,
		restoredLegacyItem: (await store.pGetCharacter({accountId: transferSourceAccount.id, characterId: transferSource.id}))
			.character.data.inventory.some(entry => entry.id === "transfer-legacy-item"),
		detachedCampaignId: (await store.pGetCharacter({accountId: account.id, characterId: detached.id})).character.campaignId,
		rolledBackToFirstVersion: rolledBack.rulesVersion.id === permissive.rulesVersion.id,
		admittedAfterRollbackSource: admittedAfterRollback.data.race.source,
		versions: (await store.pGetRulesPolicyManagement({accountId: account.id, campaignId: campaign.id}))
			.versions.map(version => version.version),
	};
}

async function pRunScenario (store, label) {
	const account = await store.pUpsertOAuthAccount({
		provider: "test",
		providerSubject: `${label}-${crypto.randomUUID()}`,
		displayName: `${label} DM`,
	});
	const campaign = (await store.pCreateCampaign({
		accountId: account.id,
		name: `${label} rules`,
		idempotencyKey: command(`${label}:campaign`),
	})).campaign;
	const legacy = await store.pCreateRulesVersion({
		accountId: account.id,
		campaignId: campaign.id,
		schemaVersion: 1,
		rules: {enableTgtt: false},
		idempotencyKey: command(`${label}:legacy`),
	});
	const initialPolicy = createDefaultCampaignRulesPolicy();
	const first = await store.pCreateAndActivateRulesPolicy({
		accountId: account.id,
		campaignId: campaign.id,
		policy: initialPolicy,
		expectedActiveRulesVersionId: null,
		idempotencyKey: command(`${label}:publish:1`),
	});
	const replay = await store.pCreateAndActivateRulesPolicy({
		accountId: account.id,
		campaignId: campaign.id,
		policy: initialPolicy,
		expectedActiveRulesVersionId: null,
		idempotencyKey: command(`${label}:publish:1`),
	});
	const changedPolicy = createDefaultCampaignRulesPolicy();
	changedPolicy.rules.find(rule => rule.id === "tgtt.jumping").parameters.enabled = false;
	const second = await store.pCreateAndActivateRulesPolicy({
		accountId: account.id,
		campaignId: campaign.id,
		policy: changedPolicy,
		expectedActiveRulesVersionId: first.rulesVersion.id,
		idempotencyKey: command(`${label}:publish:2`),
	});
	const legacyActivationCode = await pGetErrorCode(store.pActivateRulesVersion({
		accountId: account.id,
		campaignId: campaign.id,
		rulesVersionId: legacy.rulesVersion.id,
		idempotencyKey: command(`${label}:legacy:activate`),
	}));
	const rolledBack = await store.pActivateRulesPolicyVersion({
		accountId: account.id,
		campaignId: campaign.id,
		rulesVersionId: first.rulesVersion.id,
		expectedActiveRulesVersionId: second.rulesVersion.id,
		idempotencyKey: command(`${label}:rollback`),
	});
	return {
		account,
		campaign,
		first,
		replay,
		second,
		legacyActivationCode,
		rolledBack,
		management: await store.pGetRulesPolicyManagement({accountId: account.id, campaignId: campaign.id}),
		context: await store.pGetCampaignContext({accountId: account.id, campaignId: campaign.id}),
	};
}

async function pGetError (promise) {
	try {
		await promise;
		return null;
	} catch (error) {
		return {code: error?.code || null, status: error?.status || null};
	}
}

/**
 * A co-DM records one receipt per rules mutation, then loses authority; an exact retry must be judged by
 * current authority before the stored outcome (or a reused key) is disclosed.
 */
async function pRunReplayAuthorityScenario (store, label, pGetSideEffects) {
	const pAccount = displayName => store.pUpsertOAuthAccount({provider: "test", providerSubject: `${label}-${displayName}-${crypto.randomUUID()}`, displayName});
	const owner = await pAccount("Owner DM");
	const coDm = await pAccount("Co-DM");
	const campaign = (await store.pCreateCampaign({accountId: owner.id, name: `${label} rules replay`, idempotencyKey: command(`${label}:campaign`)})).campaign;
	const tokenHash = crypto.randomBytes(32).toString("hex");
	await store.pCreateInvite({
		accountId: owner.id,
		campaignId: campaign.id,
		role: "co_dm",
		tokenHash,
		expiresAt: new Date(Date.now() + 60_000),
		maxUses: 1,
		idempotencyKey: command(`${label}:invite`),
	});
	await store.pRedeemInvite({accountId: coDm.id, tokenHash, idempotencyKey: command(`${label}:redeem`)});
	const coDmMembershipId = (await store.pListMembers({accountId: owner.id, campaignId: campaign.id})).find(member => member.accountId === coDm.id).id;
	const pSetCoDmRole = (role, suffix) => store.pChangeMemberRole({accountId: owner.id, campaignId: campaign.id, membershipId: coDmMembershipId, role, idempotencyKey: command(`${label}:role:${suffix}`)});

	const initialPolicy = createDefaultCampaignRulesPolicy();
	const changedPolicy = createDefaultCampaignRulesPolicy();
	changedPolicy.rules.find(rule => rule.id === "tgtt.jumping").parameters.enabled = false;
	// Each command keeps one key; `requestHash` distinguishes an exact retry from a changed body under that key.
	const commands = {
		legacyCreate: requestHash => store.pCreateRulesVersion({
			accountId: coDm.id,
			campaignId: campaign.id,
			schemaVersion: 1,
			rules: {enableTgtt: false},
			idempotencyKey: command(`${label}:legacy:create`, requestHash),
		}),
		legacyActivate: (requestHash, ids) => store.pActivateRulesVersion({
			accountId: coDm.id,
			campaignId: campaign.id,
			rulesVersionId: ids.legacy,
			idempotencyKey: command(`${label}:legacy:activate`, requestHash),
		}),
		publish: (requestHash, ids) => store.pCreateAndActivateRulesPolicy({
			accountId: coDm.id,
			campaignId: campaign.id,
			policy: initialPolicy,
			expectedActiveRulesVersionId: ids.legacy,
			idempotencyKey: command(`${label}:publish`, requestHash),
		}),
		rollback: (requestHash, ids) => store.pActivateRulesPolicyVersion({
			accountId: coDm.id,
			campaignId: campaign.id,
			rulesVersionId: ids.published,
			expectedActiveRulesVersionId: ids.ownerPublished,
			idempotencyKey: command(`${label}:rollback`, requestHash),
		}),
	};
	const exact = key => `hash:${label}:${{legacyCreate: "legacy:create", legacyActivate: "legacy:activate", publish: "publish", rollback: "rollback"}[key]}`;
	const ids = {};
	const originals = {};
	originals.legacyCreate = await commands.legacyCreate(exact("legacyCreate"), ids);
	ids.legacy = originals.legacyCreate.rulesVersion.id;
	originals.legacyActivate = await commands.legacyActivate(exact("legacyActivate"), ids);
	originals.publish = await commands.publish(exact("publish"), ids);
	ids.published = originals.publish.rulesVersion.id;
	const ownerPublished = await store.pCreateAndActivateRulesPolicy({
		accountId: owner.id,
		campaignId: campaign.id,
		policy: changedPolicy,
		expectedActiveRulesVersionId: ids.published,
		idempotencyKey: command(`${label}:owner:publish`),
	});
	ids.ownerPublished = ownerPublished.rulesVersion.id;
	originals.rollback = await commands.rollback(exact("rollback"), ids);
	// Move the active version again so a replay can only return the historical outcome, not today's aggregate.
	await store.pActivateRulesPolicyVersion({
		accountId: owner.id,
		campaignId: campaign.id,
		rulesVersionId: ids.ownerPublished,
		expectedActiveRulesVersionId: ids.published,
		idempotencyKey: command(`${label}:owner:rollback`),
	});

	const names = Object.keys(commands);
	const pReplayAll = () => Promise.all(names.map(name => commands[name](exact(name), ids)));
	const pRefuseAll = async requestHashSuffix => {
		const before = await pGetSideEffects({campaignId: campaign.id, accountIds: [coDm.id, owner.id]});
		const errors = [];
		for (const name of names) errors.push(await pGetError(commands[name](`${exact(name)}${requestHashSuffix}`, ids)));
		const after = await pGetSideEffects({campaignId: campaign.id, accountIds: [coDm.id, owner.id]});
		return {errors, isSideEffectFree: JSON.stringify(after) === JSON.stringify(before)};
	};

	const stillCoDm = await pReplayAll();
	await pSetCoDmRole("player", "demote");
	const demoted = await pRefuseAll("");
	const demotedChangedBody = await pRefuseAll(":changed");
	await pSetCoDmRole("co_dm", "restore");
	const restored = await pReplayAll();
	await store.pRemoveMember({accountId: owner.id, campaignId: campaign.id, membershipId: coDmMembershipId, idempotencyKey: command(`${label}:remove`)});
	const removed = await pRefuseAll("");
	const removedChangedBody = await pRefuseAll(":changed");

	// A still-listed owner DM cannot replay on an archived campaign either; a fresh write gets the same 404.
	await store.pArchiveCampaign({accountId: owner.id, campaignId: campaign.id, idempotencyKey: command(`${label}:archive`)});
	const archivedBefore = await pGetSideEffects({campaignId: campaign.id, accountIds: [coDm.id, owner.id]});
	const archivedOwnerReplay = await pGetError(store.pCreateAndActivateRulesPolicy({
		accountId: owner.id,
		campaignId: campaign.id,
		policy: changedPolicy,
		expectedActiveRulesVersionId: ids.published,
		idempotencyKey: command(`${label}:owner:publish`),
	}));
	const archivedOwnerFresh = await pGetError(store.pCreateAndActivateRulesPolicy({
		accountId: owner.id,
		campaignId: campaign.id,
		policy: changedPolicy,
		expectedActiveRulesVersionId: ids.ownerPublished,
		idempotencyKey: command(`${label}:owner:fresh`),
	}));
	const archivedAfter = await pGetSideEffects({campaignId: campaign.id, accountIds: [coDm.id, owner.id]});

	return {
		campaign,
		originals: names.map(name => originals[name]),
		results: {
			stillCoDm,
			demoted,
			demotedChangedBody,
			restored,
			removed,
			removedChangedBody,
			archivedOwnerReplay,
			archivedOwnerFresh,
			isArchivedSideEffectFree: JSON.stringify(archivedAfter) === JSON.stringify(archivedBefore),
		},
	};
}

function getMemorySideEffects (store) {
	return async ({campaignId, accountIds}) => ({
		audit: store._audit.filter(entry => entry.campaignId === campaignId).length,
		events: store._events.filter(event => event.campaignId === campaignId).length,
		outbox: store._outbox.filter(entry => entry.campaignId === campaignId).length,
		receipts: [...store._commandReceipts.keys()].filter(key => accountIds.some(accountId => key.startsWith(`${accountId}::`))).length,
		rulesVersions: [...store._rulesVersions.values()].filter(version => version.campaignId === campaignId).length,
		activeRulesVersionId: store._campaigns.get(campaignId).activeRulesVersionId || null,
	});
}

function getPostgresSideEffects (pool) {
	return async ({campaignId, accountIds}) => {
		const result = await pool.query(`
			SELECT
				(SELECT count(*)::int FROM hub.audit_entries WHERE campaign_id = $1) AS audit,
				(SELECT count(*)::int FROM hub.domain_events WHERE campaign_id = $1) AS events,
				(SELECT count(*)::int FROM hub.outbox_entries WHERE campaign_id = $1) AS outbox,
				(SELECT count(*)::int FROM hub.command_receipts WHERE actor_account_id = ANY($2::uuid[])) AS receipts,
				(SELECT count(*)::int FROM hub.rules_versions WHERE campaign_id = $1) AS "rulesVersions",
				(SELECT active_rules_version_id FROM hub.campaigns WHERE id = $1) AS "activeRulesVersionId"
		`, [campaignId, accountIds]);
		return result.rows[0];
	};
}

function expectReplayAuthorityContract ({originals, results}) {
	const forbidden = {code: "FORBIDDEN", status: 403};
	const notFound = {code: "CAMPAIGN_NOT_FOUND", status: 404};
	expect(results.stillCoDm).toEqual(originals);
	expect(results.demoted).toEqual({errors: [forbidden, forbidden, forbidden, forbidden], isSideEffectFree: true});
	expect(results.demotedChangedBody).toEqual({errors: [forbidden, forbidden, forbidden, forbidden], isSideEffectFree: true});
	expect(results.restored).toEqual(originals);
	expect(results.removed).toEqual({errors: [notFound, notFound, notFound, notFound], isSideEffectFree: true});
	expect(results.removedChangedBody).toEqual({errors: [notFound, notFound, notFound, notFound], isSideEffectFree: true});
	expect(results.archivedOwnerReplay).toEqual(notFound);
	expect(results.archivedOwnerFresh).toEqual(notFound);
	expect(results.isArchivedSideEffectFree).toBe(true);
}

describe("Campaign rules replay authority (memory)", () => {
	it("re-checks current DM/co-DM authority before disclosing any stored rules receipt", async () => {
		const store = new MemoryHubStore();
		expectReplayAuthorityContract(await pRunReplayAuthorityScenario(store, "memory-replay-authority", getMemorySideEffects(store)));
	});
});

function getMemoryEvidence (store, campaignId) {
	return {
		audit: store._audit
			.filter(entry => entry.campaignId === campaignId && entry.action.startsWith("rules."))
			.map(entry => ({action: entry.action, targetType: entry.targetType, targetId: entry.targetId, details: entry.details || {}}))
			.sort((a, b) => a.action.localeCompare(b.action)),
		events: store._events
			.filter(event => event.campaignId === campaignId && event.type === "rules.activated")
			.map(event => ({
				sequence: event.sequence,
				type: event.type,
				aggregateType: event.aggregateType,
				aggregateId: event.aggregateId,
				aggregateRevision: event.aggregateRevision,
				visibility: event.visibility,
				payload: event.payload,
			})),
		outboxCount: store._outbox.filter(entry => entry.campaignId === campaignId).length,
	};
}

async function pGetPostgresEvidence (pool, campaignId) {
	const [audit, events, outbox] = await Promise.all([
		pool.query(`
			SELECT action, target_type, target_id, details
			FROM hub.audit_entries
			WHERE campaign_id = $1 AND action LIKE 'rules.%'
			ORDER BY created_at, id
		`, [campaignId]),
		pool.query(`
			SELECT sequence, event_type, aggregate_type, aggregate_id, aggregate_revision, visibility, payload
			FROM hub.domain_events
			WHERE campaign_id = $1 AND event_type = 'rules.activated'
			ORDER BY sequence
		`, [campaignId]),
		pool.query(`SELECT count(*)::integer AS count FROM hub.outbox_entries WHERE campaign_id = $1`, [campaignId]),
	]);
	return {
		audit: audit.rows.map(row => ({
			action: row.action,
			targetType: row.target_type,
			targetId: row.target_id,
			details: row.details,
		})).sort((a, b) => a.action.localeCompare(b.action)),
		events: events.rows.map(row => ({
			sequence: Number(row.sequence),
			type: row.event_type,
			aggregateType: row.aggregate_type,
			aggregateId: row.aggregate_id,
			aggregateRevision: row.aggregate_revision == null ? null : Number(row.aggregate_revision),
			visibility: row.visibility,
			payload: row.payload,
		})),
		outboxCount: outbox.rows[0].count,
	};
}

describePostgres("Campaign rules policy PostgreSQL parity", () => {
	let pool;

	beforeAll(async () => {
		pool = new Pool({
			connectionString: process.env.HUB_TEST_POSTGRES_URL,
			ssl: false,
			max: 6,
		});
	});

	afterAll(async () => pool.end());

	it("matches memory behavior when a stale same-session release races a renewed lease", async () => {
		const pRun = async (store, prefix) => {
			const account = await store.pUpsertOAuthAccount({
				provider: "github",
				providerSubject: `${prefix}-${crypto.randomUUID()}`,
				login: `${prefix}-lease-owner`,
				displayName: "Lease Owner",
			});
			const session = await store.pCreateSession({
				accountId: account.id,
				tokenHash: crypto.randomBytes(32).toString("hex"),
				expiresAt: new Date(Date.now() + 180_000),
			});
			const created = await store.pCreateCharacter({
				accountId: account.id,
				campaignId: null,
				clientImportId: `${prefix}-lease-character`,
				schemaVersion: 1,
				data: {name: "Lease Character"},
				idempotencyKey: command(`${prefix}-lease-create`),
			});
			const first = await store.pAcquireCharacterLease({
				accountId: account.id,
				sessionId: session.id,
				characterId: created.character.id,
				ttlMs: 60_000,
			});
			const renewed = await store.pAcquireCharacterLease({
				accountId: account.id,
				sessionId: session.id,
				characterId: created.character.id,
				ttlMs: 120_000,
			});
			const staleRelease = await store.pReleaseCharacterLease({
				accountId: account.id,
				sessionId: session.id,
				characterId: created.character.id,
				leaseEpoch: first.epoch,
				expiresAt: first.expiresAt,
			});
			const activeRelease = await store.pReleaseCharacterLease({
				accountId: account.id,
				sessionId: session.id,
				characterId: created.character.id,
				leaseEpoch: renewed.epoch,
				expiresAt: renewed.expiresAt,
			});
			return {
				isSameEpoch: first.epoch === renewed.epoch,
				isRenewed: new Date(renewed.expiresAt) > new Date(first.expiresAt),
				staleRelease,
				activeRelease,
			};
		};

		const memory = await pRun(new MemoryHubStore(), "memory");
		const postgres = await pRun(new PostgresHubStore({pool}), "postgres");
		expect(postgres).toEqual(memory);
		expect(postgres).toEqual({
			isSameEpoch: true,
			isRenewed: true,
			staleRelease: {released: false},
			activeRelease: {released: true},
		});
	});

	it("matches memory response, compatibility, audit, ordered-event, and outbox behavior exactly", async () => {
		const memoryStore = new MemoryHubStore();
		const postgresStore = new PostgresHubStore({pool});
		await postgresStore.pCheckHealth();
		const memory = await pRunScenario(memoryStore, "memory");
		const postgres = await pRunScenario(postgresStore, "postgres");

		for (const key of ["first", "replay", "second", "legacyActivationCode", "rolledBack", "management", "context"]) {
			expect(normalizeDynamicValues(postgres[key])).toEqual(normalizeDynamicValues(memory[key]));
		}
		expect(postgres.first).toEqual(postgres.replay);
		expect(postgres.legacyActivationCode).toBe("RULES_POLICY_REQUIRED");
		expect(postgres.management.versions.map(version => version.version)).toEqual([3, 2, 1]);
		expect(postgres.context.rulesVersion.id).toBe(postgres.first.rulesVersion.id);
		expect(postgres.context.rulesVersion.policy).toBeUndefined();

		const memoryEvidence = getMemoryEvidence(memoryStore, memory.campaign.id);
		const postgresEvidence = await pGetPostgresEvidence(pool, postgres.campaign.id);
		expect(normalizeDynamicValues(postgresEvidence)).toEqual(normalizeDynamicValues(memoryEvidence));
		expect(postgresEvidence.events.map(event => event.sequence)).toEqual([2, 3, 4]);
		expect(postgresEvidence.events.map(event => event.payload.operation)).toEqual(["publish", "publish", "rollback"]);
	});

	it("matches memory enforcement for admissions, writes, grandfathering, rollback, atomicity, and privacy", async () => {
		const fnResolveAwardItem = async ({item}) => structuredClone(item);
		const memory = await pRunContentScenario(new MemoryHubStore({fnResolveAwardItem}), "memory");
		const postgresStore = new PostgresHubStore({pool, fnResolveAwardItem});
		await postgresStore.pCheckHealth();
		const postgres = await pRunContentScenario(postgresStore, "postgres");

		expect(postgres).toEqual(memory);
		expect(postgres).toEqual({
			codes: {
				import: "CONTENT_POLICY_VIOLATION",
				stalePin: "RULES_VERSION_STALE",
				patch: "CONTENT_POLICY_VIOLATION",
				clone: "CONTENT_POLICY_VIOLATION",
				move: "CONTENT_POLICY_VIOLATION",
				grant: "CONTENT_POLICY_VIOLATION",
				award: "CONTENT_POLICY_VIOLATION",
				directTransferStalePin: "RULES_VERSION_STALE",
				directTransfer: "CONTENT_POLICY_VIOLATION",
				transferStalePin: "RULES_VERSION_STALE",
				transfer: "CONTENT_POLICY_VIOLATION",
			},
			unrelated: {name: "Legacy renamed", raceSource: "XPHB"},
			rejectedEventDelta: 0,
			replayedExistingImport: true,
			legacyAwardQuantity: 2,
			legacyQuantityAfterDirectFailures: 2,
			restoredLegacyItem: true,
			detachedCampaignId: null,
			rolledBackToFirstVersion: true,
			admittedAfterRollbackSource: "XPHB",
			versions: [2, 1],
		});
	});

	it("matches memory admission of served URL brews and player-authored custom content, and rejects personal brew", async () => {
		const pRun = async (store, label) => {
			const account = await store.pUpsertOAuthAccount({
				provider: "test",
				providerSubject: `${label}-site-brew-${crypto.randomUUID()}`,
				displayName: `${label} site brew DM`,
			});
			const campaign = (await store.pCreateCampaign({
				accountId: account.id,
				name: `${label} site brew`,
				idempotencyKey: command(`${label}:site-brew:campaign`),
			})).campaign;
			const {rulesVersion} = await store.pCreateAndActivateRulesPolicy({
				accountId: account.id,
				campaignId: campaign.id,
				policy: createDefaultCampaignRulesPolicy(),
				expectedActiveRulesVersionId: null,
				idempotencyKey: command(`${label}:site-brew:rules`),
			});
			const pCreate = (key, data) => store.pCreateCharacter({
				accountId: account.id,
				campaignId: campaign.id,
				data,
				schemaVersion: 1,
				clientImportId: `${label}:${key}`,
				rulesVersionId: rulesVersion.id,
				idempotencyKey: command(`${label}:site-brew:${key}`),
			});
			const admitted = await pCreate("admitted", {
				name: "Served brew hunter",
				race: {name: "Human", source: "PHB"},
				background: {name: "My Backstory", source: "Custom", _isCustom: true},
				classes: [{name: "Blood Hunter", source: "BH2022", level: 1}],
				inventory: [{id: "custom-locket", item: {name: "Grandma's Locket", source: "Custom", _isCustom: true}, quantity: 1}],
			});
			const eventsBefore = (await store.pListVisibleEvents({accountId: account.id, campaignId: campaign.id, limit: 500})).length;
			let rejection = null;
			try {
				await pCreate("personal-brew", {
					name: "Personal brew",
					inventory: [{id: "personal-item", item: {name: "Personal Blade", source: "HBXPERSONAL"}, quantity: 1}],
				});
			} catch (error) {
				rejection = {code: error.code, status: error.status, report: error.details?.report};
			}
			const eventsAfter = (await store.pListVisibleEvents({accountId: account.id, campaignId: campaign.id, limit: 500})).length;
			return {
				admittedName: admitted.character.data.name,
				rejection: rejection && {...rejection, report: {...rejection.report, rulesVersionId: rejection.report?.rulesVersionId === rulesVersion.id}},
				rejectedEventDelta: eventsAfter - eventsBefore,
			};
		};
		const memory = await pRun(new MemoryHubStore(), "memory");
		const postgresStore = new PostgresHubStore({pool});
		await postgresStore.pCheckHealth();
		const postgres = await pRun(postgresStore, "postgres");

		expect(postgres).toEqual(memory);
		expect(postgres).toMatchObject({
			admittedName: "Served brew hunter",
			rejection: {
				code: "CONTENT_POLICY_VIOLATION",
				status: 409,
				report: {
					rulesVersionId: true,
					findings: expect.arrayContaining([
						expect.objectContaining({code: "CONTENT_SOURCE_UNKNOWN", entity: expect.objectContaining({uid: "Personal Blade|HBXPERSONAL", kind: "item"})}),
					]),
				},
			},
			rejectedEventDelta: 0,
		});
	});

	it("supplies the complete active rules identity to carry projections", async () => {
		const store = new PostgresHubStore({pool});
		const account = await store.pUpsertOAuthAccount({
			provider: "test",
			providerSubject: `rules-projection-${crypto.randomUUID()}`,
			displayName: "Rules Projection",
		});
		const campaign = (await store.pCreateCampaign({
			accountId: account.id,
			name: "Rules projection",
			idempotencyKey: command("rules-projection-campaign"),
		})).campaign;
		const published = await store.pCreateAndActivateRulesPolicy({
			accountId: account.id,
			campaignId: campaign.id,
			policy: createDefaultCampaignRulesPolicy(),
			expectedActiveRulesVersionId: null,
			idempotencyKey: command("rules-projection-policy"),
		});

		const basisContext = await store._pGetCarryBasisContext(campaign.id);
		expect(basisContext.rulesVersion).toMatchObject({
			id: published.rulesVersion.id,
			version: published.rulesVersion.version,
			schemaVersion: 2,
			rules: expect.objectContaining({
				schemaVersion: 2,
				catalogVersion: published.rulesVersion.catalogVersion,
			}),
		});
		const basis = getExpectedCarryBasis({
			character: {
				campaignId: campaign.id,
				data: {settings: {
					enableMaterials: true,
					materials_weightFromDensity: true,
					materials_degradation: true,
				}},
			},
			...basisContext,
		});
		expect(basis.settingsDigest).toContain("enableMaterials=true");
		expect(basis.settingsDigest).toContain("materials_weightFromDensity=true");
		expect(basis.settingsDigest).toContain("materials_degradation=true");
	});

	it("rejects a stale schema-v2 character create without a partial PostgreSQL write", async () => {
		const store = new PostgresHubStore({pool});
		const account = await store.pUpsertOAuthAccount({
			provider: "test",
			providerSubject: `rules-fence-${crypto.randomUUID()}`,
			displayName: "Rules Fence",
		});
		const campaign = (await store.pCreateCampaign({
			accountId: account.id,
			name: "Rules fence",
			idempotencyKey: command("rules-fence-campaign"),
		})).campaign;
		const active = await store.pCreateAndActivateRulesPolicy({
			accountId: account.id,
			campaignId: campaign.id,
			policy: createDefaultCampaignRulesPolicy(),
			expectedActiveRulesVersionId: null,
			idempotencyKey: command("rules-fence-policy"),
		});
		for (const {label, basis, protocolVersion, code} of [
			{label: "missing", basis: {kind: "campaign", settingsDigest: "digest"}, protocolVersion: "4", code: "POLICY_VERSION_STALE"},
			{label: "detached", basis: {kind: "detached", settingsDigest: "digest"}, protocolVersion: "4", code: "POLICY_VERSION_STALE"},
			{label: "stale", basis: {kind: "campaign", rulesVersionId: crypto.randomUUID(), settingsDigest: "digest"}, protocolVersion: "4", code: "POLICY_VERSION_STALE"},
			{label: "old-protocol", basis: {kind: "campaign", rulesVersionId: active.rulesVersion.id, settingsDigest: "digest"}, protocolVersion: "3", code: "RULES_PROTOCOL_UNSUPPORTED"},
			{label: "omitted-protocol", basis: {kind: "campaign", rulesVersionId: active.rulesVersion.id, settingsDigest: "digest"}, protocolVersion: null, code: "RULES_PROTOCOL_UNSUPPORTED"},
		]) {
			await expect(store.pCreateCharacter({
				accountId: account.id,
				campaignId: campaign.id,
				clientImportId: `invalid-${label}-${crypto.randomUUID()}`,
				schemaVersion: 1,
				data: {carry: {schemaVersion: 1, basis}},
				protocolVersion,
				idempotencyKey: command(`rules-invalid-create-${label}`),
			})).rejects.toEqual(expect.objectContaining({code}));
		}
		const invalidCount = await pool.query(`SELECT count(*)::integer AS count FROM hub.characters WHERE campaign_id = $1`, [campaign.id]);
		expect(invalidCount.rows[0].count).toBe(0);
		await expect(store.pCreateCharacter({
			accountId: account.id,
			campaignId: campaign.id,
			clientImportId: "stale",
			schemaVersion: 1,
			data: {carry: {basis: {kind: "campaign", rulesVersionId: crypto.randomUUID(), settingsDigest: "digest"}}},
			protocolVersion: "4",
			idempotencyKey: command("rules-fence-character"),
		})).rejects.toEqual(expect.objectContaining({code: "POLICY_VERSION_STALE"}));
		const count = await pool.query(`SELECT count(*)::integer AS count FROM hub.characters WHERE campaign_id = $1`, [campaign.id]);
		expect(count.rows[0].count).toBe(0);

		const created = await store.pCreateCharacter({
			accountId: account.id,
			campaignId: campaign.id,
			clientImportId: "current",
			schemaVersion: 1,
			data: {carry: {basis: {kind: "campaign", rulesVersionId: active.rulesVersion.id, settingsDigest: "digest"}}},
			protocolVersion: "4",
			idempotencyKey: command("rules-current-character"),
		});
		const session = await store.pCreateSession({
			accountId: account.id,
			tokenHash: crypto.randomBytes(32).toString("hex"),
			expiresAt: new Date(Date.now() + 60_000),
		});
		const lease = await store.pAcquireCharacterLease({
			accountId: account.id,
			sessionId: session.id,
			characterId: created.character.id,
		});
		const evidenceBefore = await pGetPostgresEvidence(pool, campaign.id);
		for (const {basis, protocolVersion} of [
			{basis: {kind: "campaign", settingsDigest: "digest"}, protocolVersion: "4"},
			{basis: {kind: "detached", settingsDigest: "digest"}, protocolVersion: "4"},
			{basis: {kind: "campaign", rulesVersionId: crypto.randomUUID(), settingsDigest: "digest"}, protocolVersion: "4"},
			{basis: {kind: "campaign", rulesVersionId: active.rulesVersion.id, settingsDigest: "digest"}, protocolVersion: null},
			{basis: {kind: "campaign", rulesVersionId: active.rulesVersion.id, settingsDigest: "digest"}, protocolVersion: "3"},
		]) {
			await expect(store.pPatchCharacter({
				accountId: account.id,
				sessionId: session.id,
				characterId: created.character.id,
				baseRevision: created.character.revision,
				leaseEpoch: lease.epoch,
				patches: [{op: "replace", path: "/carry", value: {schemaVersion: 1, basis}}],
				protocolVersion,
				idempotencyKey: command(`rules-patch-${protocolVersion}-${basis.kind}`),
			})).rejects.toEqual(expect.objectContaining({
				code: expect.stringMatching(/POLICY_VERSION_STALE|RULES_PROTOCOL_UNSUPPORTED/),
			}));
		}
		const unchanged = await pool.query(`SELECT revision FROM hub.characters WHERE id = $1`, [created.character.id]);
		expect(Number(unchanged.rows[0].revision)).toBe(created.character.revision);
		expect(await pGetPostgresEvidence(pool, campaign.id)).toEqual(evidenceBefore);
		const patched = await store.pPatchCharacter({
			accountId: account.id,
			sessionId: session.id,
			characterId: created.character.id,
			baseRevision: created.character.revision,
			leaseEpoch: lease.epoch,
			patches: [{
				op: "replace",
				path: "/carry",
				value: {schemaVersion: 1, basis: {kind: "campaign", rulesVersionId: active.rulesVersion.id, settingsDigest: "digest"}},
			}],
			activity: {
				type: "spell.used",
				spellName: "Fireball",
				spellSource: "PHB",
				spellLevel: 3,
				slotLevel: 3,
				mode: "spell_slot",
			},
			protocolVersion: "4",
			idempotencyKey: command("rules-patch-current"),
		});
		expect(patched.character.revision).toBe(created.character.revision + 1);
		const spellEvidence = await pool.query(`
			SELECT
				(SELECT count(*)::integer FROM hub.domain_events WHERE campaign_id = $1 AND event_type = 'spell.used') AS event_count,
				(SELECT count(*)::integer FROM hub.audit_entries WHERE campaign_id = $1 AND action = 'spell.used') AS audit_count
		`, [campaign.id]);
		expect(spellEvidence.rows[0]).toEqual({event_count: 1, audit_count: 1});

		const destination = (await store.pCreateCampaign({
			accountId: account.id,
			name: "Rules destination",
			idempotencyKey: command("rules-destination-campaign"),
		})).campaign;
		await store.pCreateAndActivateRulesPolicy({
			accountId: account.id,
			campaignId: destination.id,
			policy: createDefaultCampaignRulesPolicy(),
			expectedActiveRulesVersionId: null,
			idempotencyKey: command("rules-destination-policy"),
		});
		const detached = await store.pCreateCharacter({
			accountId: account.id,
			campaignId: null,
			clientImportId: `rules-detached-${crypto.randomUUID()}`,
			schemaVersion: 1,
			data: {name: "Detached", carry: {schemaVersion: 1, basis: {kind: "detached"}}},
			idempotencyKey: command("rules-detached-create"),
		});
		const attached = await store.pMoveCharacter({
			accountId: account.id,
			characterId: detached.character.id,
			campaignId: destination.id,
			idempotencyKey: command("rules-detached-attach"),
		});
		expect(attached.character.data.carry).toBeUndefined();
		await store.pReleaseCharacterLease({
			accountId: account.id,
			sessionId: session.id,
			characterId: created.character.id,
			leaseEpoch: lease.epoch,
			expiresAt: lease.expiresAt.toISOString(),
		});
		const cloned = await store.pCloneCharacter({
			accountId: account.id,
			characterId: created.character.id,
			campaignId: destination.id,
			idempotencyKey: command("rules-destination-clone"),
		});
		expect(cloned.character.data.carry).toBeUndefined();
		const cloneInvalidation = await pool.query(`
			SELECT aggregate_type, campaign_id, event_type, payload, visible_account_ids
			FROM hub.domain_events
			WHERE campaign_id = $1 AND event_type = 'character.projection.invalidated'
			ORDER BY sequence DESC
			LIMIT 1
		`, [destination.id]);
		expect(cloneInvalidation.rows[0]).toEqual(expect.objectContaining({
			aggregate_type: "campaign",
			campaign_id: destination.id,
			event_type: "character.projection.invalidated",
			payload: {},
		}));
		expect(cloneInvalidation.rows[0].visible_account_ids).toContain(account.id);
		const moved = await store.pMoveCharacter({
			accountId: account.id,
			characterId: cloned.character.id,
			campaignId: campaign.id,
			idempotencyKey: command("rules-destination-move"),
		});
		expect(moved.character.data.carry).toBeUndefined();
		const moveInvalidations = await pool.query(`
			SELECT campaign_id, event_type, payload
			FROM hub.domain_events
			WHERE campaign_id = ANY($1::uuid[]) AND event_type = 'character.projection.invalidated'
			ORDER BY sequence DESC
			LIMIT 2
		`, [[destination.id, campaign.id]]);
		expect(moveInvalidations.rows.map(row => row.campaign_id).sort()).toEqual([campaign.id, destination.id].sort());
		expect(moveInvalidations.rows.every(row => row.event_type === "character.projection.invalidated" && !Object.keys(row.payload).length)).toBe(true);
		const invalidationsBeforeArchive = await pool.query(`
			SELECT count(*)::integer AS count
			FROM hub.domain_events
			WHERE campaign_id = $1 AND event_type = 'character.projection.invalidated'
		`, [campaign.id]);
		await store.pArchiveCharacter({
			accountId: account.id,
			characterId: moved.character.id,
			idempotencyKey: command("rules-destination-archive"),
		});
		const invalidationsAfterArchive = await pool.query(`
			SELECT count(*)::integer AS count
			FROM hub.domain_events
			WHERE campaign_id = $1 AND event_type = 'character.projection.invalidated'
		`, [campaign.id]);
		expect(invalidationsAfterArchive.rows[0].count).toBe(invalidationsBeforeArchive.rows[0].count + 1);
	});

	it("matches memory for governed character-write fences, grandfathering, transitions and replay", async () => {
		const postgresStore = new PostgresHubStore({pool});
		const postgres = await pRunGovernedWriteFenceScenario(postgresStore, {
			label: "postgres",
			pGetEvidence: async ({accountId, campaignId, characterId}) => {
				const [character, events, audit, receipts] = await Promise.all([
					pool.query(`SELECT revision, data FROM hub.characters WHERE id = $1`, [characterId]),
					pool.query(`SELECT count(*)::integer AS count FROM hub.domain_events WHERE campaign_id = $1`, [campaignId]),
					pool.query(`SELECT count(*)::integer AS count FROM hub.audit_entries WHERE campaign_id = $1`, [campaignId]),
					pool.query(`SELECT count(*)::integer AS count FROM hub.command_receipts WHERE actor_account_id = $1`, [accountId]),
				]);
				return {
					revision: Number(character.rows[0].revision),
					data: character.rows[0].data,
					events: events.rows[0].count,
					audit: audit.rows[0].count,
					receipts: receipts.rows[0].count,
				};
			},
			pForceActivateLegacy: async ({campaignId, rulesVersionId}) => {
				await pool.query(`UPDATE hub.campaigns SET active_rules_version_id = $2 WHERE id = $1`, [campaignId, rulesVersionId]);
			},
		});
		const memoryStore = new MemoryHubStore();
		const memory = await pRunGovernedWriteFenceScenario(memoryStore, {
			label: "memory",
			pGetEvidence: async ({accountId, campaignId, characterId}) => ({
				revision: memoryStore._characters.get(characterId).revision,
				data: structuredClone(memoryStore._characters.get(characterId).data),
				events: memoryStore._events.filter(event => event.campaignId === campaignId).length,
				audit: memoryStore._audit.filter(entry => entry.campaignId === campaignId).length,
				receipts: [...memoryStore._commandReceipts.keys()].filter(key => key.startsWith(`${accountId}::`)).length,
			}),
			pForceActivateLegacy: async ({campaignId, rulesVersionId}) => {
				memoryStore._campaigns.get(campaignId).activeRulesVersionId = rulesVersionId;
			},
		});
		expect(postgres).toEqual(EXPECTED_GOVERNED_WRITE_FENCE_SUMMARY);
		expect(postgres).toEqual(memory);
	});

	it("serializes concurrent policy-fenced character creates without lock upgrades", async () => {
		const store = new PostgresHubStore({pool});
		const account = await store.pUpsertOAuthAccount({
			provider: "test",
			providerSubject: `concurrent-content-create-${crypto.randomUUID()}`,
			displayName: "Concurrent Content Create",
		});
		const campaign = (await store.pCreateCampaign({
			accountId: account.id,
			name: "Concurrent content create",
			idempotencyKey: command("concurrent-content-campaign"),
		})).campaign;
		const active = await store.pCreateAndActivateRulesPolicy({
			accountId: account.id,
			campaignId: campaign.id,
			policy: createDefaultCampaignRulesPolicy(),
			expectedActiveRulesVersionId: null,
			idempotencyKey: command("concurrent-content-policy"),
		});
		const makeCreate = index => store.pCreateCharacter({
			accountId: account.id,
			campaignId: campaign.id,
			clientImportId: `concurrent-${index}`,
			schemaVersion: 1,
			data: {
				name: `Concurrent ${index}`,
				carry: {basis: {kind: "campaign", rulesVersionId: active.rulesVersion.id, settingsDigest: "digest"}},
			},
			protocolVersion: "4",
			idempotencyKey: command(`concurrent-content-create-${index}`),
		});

		const created = await Promise.all([makeCreate(1), makeCreate(2)]);
		expect(new Set(created.map(result => result.character.id)).size).toBe(2);
	});

	it("serializes concurrent writers against one base and rolls the stale transaction back fully", async () => {
		const store = new PostgresHubStore({pool});
		const account = await store.pUpsertOAuthAccount({
			provider: "test",
			providerSubject: `rules-concurrency-${crypto.randomUUID()}`,
			displayName: "Rules Concurrency DM",
		});

		const campaign = (await store.pCreateCampaign({
			accountId: account.id,
			name: "Rules concurrency",
			idempotencyKey: crypto.randomUUID(),
		})).campaign;
		const policyA = createDefaultCampaignRulesPolicy();
		const policyB = createDefaultCampaignRulesPolicy();
		policyA.rules.find(rule => rule.id === "tgtt.jumping").parameters.enabled = false;
		policyB.rules.find(rule => rule.id === "tgtt.critical-rolls").parameters.enabled = false;
		const settled = await Promise.allSettled([
			store.pCreateAndActivateRulesPolicy({
				accountId: account.id,
				campaignId: campaign.id,
				policy: policyA,
				expectedActiveRulesVersionId: null,
				idempotencyKey: command("pg-concurrent-a"),
			}),
			store.pCreateAndActivateRulesPolicy({
				accountId: account.id,
				campaignId: campaign.id,
				policy: policyB,
				expectedActiveRulesVersionId: null,
				idempotencyKey: command("pg-concurrent-b"),
			}),
		]);
		expect(settled.map(result => result.status).sort()).toEqual(["fulfilled", "rejected"]);
		expect(settled.find(result => result.status === "rejected").reason).toEqual(expect.objectContaining({
			code: "RULES_VERSION_STALE",
			status: 409,
		}));
		const versions = await store.pGetRulesPolicyManagement({accountId: account.id, campaignId: campaign.id});
		expect(versions.versions).toHaveLength(1);
		const cursor = await store.pGetCampaignCursor({accountId: account.id, campaignId: campaign.id});
		expect(cursor.campaign).toEqual(expect.objectContaining({
			activeRulesVersionId: versions.activeRulesVersionId,
			activeBrewBundleVersionId: null,
		}));
		const evidence = await pGetPostgresEvidence(pool, campaign.id);
		expect(evidence.audit).toHaveLength(2);
		expect(evidence.events).toHaveLength(1);
		expect(evidence.outboxCount).toBe(2);
	});

	it("returns an active existing import before fencing discarded PostgreSQL input", async () => {
		const store = new PostgresHubStore({pool});
		const account = await store.pUpsertOAuthAccount({
			provider: "test",
			providerSubject: `existing-import-${crypto.randomUUID()}`,
			displayName: "Existing Import",
		});
		const campaign = (await store.pCreateCampaign({
			accountId: account.id,
			name: "Existing import",
			idempotencyKey: command("existing-campaign"),
		})).campaign;
		const first = await store.pCreateAndActivateRulesPolicy({
			accountId: account.id,
			campaignId: campaign.id,
			policy: createDefaultCampaignRulesPolicy(),
			expectedActiveRulesVersionId: null,
			idempotencyKey: command("existing-rules-1"),
		});
		const staleData = {carry: {schemaVersion: 1, basis: {kind: "campaign", rulesVersionId: first.rulesVersion.id, settingsDigest: "digest"}}};
		const created = await store.pCreateCharacter({
			accountId: account.id,
			campaignId: campaign.id,
			clientImportId: "same-import",
			schemaVersion: 1,
			data: staleData,
			protocolVersion: "4",
			idempotencyKey: command("existing-create"),
		});
		const changed = createDefaultCampaignRulesPolicy();
		changed.rules.find(rule => rule.id === "tgtt.carry-weight").parameters.enabled = false;
		changed.rules.find(rule => rule.id === "tgtt.encumbrance-tiers").parameters.enabled = false;
		await store.pCreateAndActivateRulesPolicy({
			accountId: account.id,
			campaignId: campaign.id,
			policy: changed,
			expectedActiveRulesVersionId: first.rulesVersion.id,
			idempotencyKey: command("existing-rules-2"),
		});

		const replayed = await store.pCreateCharacter({
			accountId: account.id,
			campaignId: campaign.id,
			clientImportId: "same-import",
			schemaVersion: 1,
			data: staleData,
			protocolVersion: "4",
			idempotencyKey: command("existing-replay"),
		});
		expect(replayed.character.id).toBe(created.character.id);
		expect(replayed.character.revision).toBe(created.character.revision);

		await store.pArchiveCharacter({accountId: account.id, characterId: created.character.id, idempotencyKey: command("existing-archive")});
		await expect(store.pCreateCharacter({
			accountId: account.id,
			campaignId: campaign.id,
			clientImportId: "same-import",
			schemaVersion: 1,
			data: staleData,
			protocolVersion: "4",
			idempotencyKey: command("existing-reactivate"),
		})).rejects.toEqual(expect.objectContaining({code: "POLICY_VERSION_STALE"}));
		const archived = await pool.query(`SELECT status FROM hub.characters WHERE id = $1`, [created.character.id]);
		expect(archived.rows[0].status).toBe("archived");
	});

	it("validates brew catalogs transactionally before create and historical activation", async () => {
		const store = new PostgresHubStore({pool});
		const account = await store.pUpsertOAuthAccount({
			provider: "test",
			providerSubject: `brew-validation-${crypto.randomUUID()}`,
			displayName: "Brew Validation",
		});
		const campaign = (await store.pCreateCampaign({
			accountId: account.id,
			name: "Brew validation",
			idempotencyKey: command("brew-validation-campaign"),
		})).campaign;
		const invalidContent = [{
			head: {filename: "spoofed-phb.json"},
			body: {
				_meta: {
					edition: "one",
					sources: [{json: "PHB", abbreviation: "PHB", full: "Spoofed PHB"}],
				},
				feat: [{name: "Spoofed feat", source: "PHB"}],
			},
		}];

		await expect(store.pCreateBrewBundleVersion({
			accountId: account.id,
			campaignId: campaign.id,
			contentHash: "invalid-create",
			content: invalidContent,
			manifest: [],
			idempotencyKey: command("brew-validation-create"),
		})).rejects.toEqual(expect.objectContaining({code: "BREW_INVALID"}));
		expect((await pool.query(`SELECT count(*)::int AS count FROM hub.brew_bundle_versions WHERE campaign_id = $1`, [campaign.id])).rows[0].count).toBe(0);

		const membership = await pool.query(`SELECT id FROM hub.memberships WHERE campaign_id = $1 AND account_id = $2`, [campaign.id, account.id]);
		const historicalId = crypto.randomUUID();
		await pool.query(`
			INSERT INTO hub.brew_bundle_versions (
				id, campaign_id, version, content_hash, content, manifest, created_by_membership_id
			)
			VALUES ($1, $2, 1, 'invalid-history', $3::jsonb, '[]'::jsonb, $4)
		`, [historicalId, campaign.id, JSON.stringify(invalidContent), membership.rows[0].id]);
		const getSideEffects = async () => (await pool.query(`
			SELECT
				(SELECT count(*)::int FROM hub.domain_events WHERE campaign_id = $1) AS events,
				(SELECT count(*)::int FROM hub.audit_entries WHERE campaign_id = $1) AS audits,
				(SELECT count(*)::int FROM hub.command_receipts WHERE actor_account_id = $2) AS receipts,
				(SELECT active_brew_bundle_version_id FROM hub.campaigns WHERE id = $1) AS active_brew_bundle_version_id
		`, [campaign.id, account.id])).rows[0];
		const before = await getSideEffects();

		await expect(store.pActivateBrewBundleVersion({
			accountId: account.id,
			campaignId: campaign.id,
			brewBundleId: historicalId,
			expectedActiveBrewBundleVersionId: null,
			idempotencyKey: command("brew-validation-activate"),
		})).rejects.toEqual(expect.objectContaining({code: "BREW_INVALID"}));
		expect(await getSideEffects()).toEqual(before);
	});

	it("keeps the active pointer and version history in one snapshot during a concurrent publish", async () => {
		const writer = new PostgresHubStore({pool});
		const account = await writer.pUpsertOAuthAccount({
			provider: "test",
			providerSubject: `rules-management-snapshot-${crypto.randomUUID()}`,
			displayName: "Rules Snapshot DM",
		});
		const campaign = (await writer.pCreateCampaign({
			accountId: account.id,
			name: "Rules management snapshot",
			idempotencyKey: command("snapshot-campaign"),
		})).campaign;
		const first = await writer.pCreateAndActivateRulesPolicy({
			accountId: account.id,
			campaignId: campaign.id,
			policy: createDefaultCampaignRulesPolicy(),
			expectedActiveRulesVersionId: null,
			idempotencyKey: command("snapshot-publish-first"),
		});
		const changed = createDefaultCampaignRulesPolicy();
		changed.rules.find(rule => rule.id === "tgtt.jumping").parameters.enabled = false;
		const interleavingPool = createRulesManagementInterleavingPool({
			pool,
			pPublish: () => writer.pCreateAndActivateRulesPolicy({
				accountId: account.id,
				campaignId: campaign.id,
				policy: changed,
				expectedActiveRulesVersionId: first.rulesVersion.id,
				idempotencyKey: command("snapshot-publish-second"),
			}),
		});
		const reader = new PostgresHubStore({pool: interleavingPool});

		const management = await reader.pGetRulesPolicyManagement({
			accountId: account.id,
			campaignId: campaign.id,
		});
		expect(management.activeRulesVersionId).toBe(first.rulesVersion.id);
		expect(management.versions.map(version => version.id)).toEqual([first.rulesVersion.id]);
		const afterPublish = await writer.pGetRulesPolicyManagement({accountId: account.id, campaignId: campaign.id});
		expect(afterPublish.activeRulesVersionId).not.toBe(management.activeRulesVersionId);
		expect(afterPublish.versions.some(version => version.id === afterPublish.activeRulesVersionId)).toBe(true);
	});

	it("matches memory current-authority checks before any stored rules receipt is disclosed", async () => {
		const memoryStore = new MemoryHubStore();
		const postgresStore = new PostgresHubStore({pool});
		const memory = await pRunReplayAuthorityScenario(memoryStore, "memory-replay-authority", getMemorySideEffects(memoryStore));
		const postgres = await pRunReplayAuthorityScenario(postgresStore, `postgres-replay-authority-${crypto.randomUUID()}`, getPostgresSideEffects(pool));
		expectReplayAuthorityContract(postgres);
		// Memory has always included `createdAt` on legacy activation results and PostgreSQL never has; compare without it.
		const omitCreatedAt = value => JSON.parse(JSON.stringify(value, (key, child) => key === "createdAt" ? undefined : child));
		expect(normalizeDynamicValues(omitCreatedAt(postgres.results))).toEqual(normalizeDynamicValues(omitCreatedAt(memory.results)));
	});
});
