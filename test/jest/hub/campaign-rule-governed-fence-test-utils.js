import crypto from "node:crypto";

import {createDefaultCampaignRulesPolicy} from "../../../js/hub/hub-campaign-rules.js";
import {LINGUISTICS_AUTO_SOURCE} from "../../../js/rules/rules-linguistics.js";

/*
 * One store-agnostic D0-F9 scenario for the governed character-write fence, run against
 * `MemoryHubStore` and `PostgresHubStore` so both prove the same contract and their summaries
 * can be compared for parity. Callers supply store-specific evidence and the one legacy setup
 * no public command can produce (a schema-v1 active rules version).
 */

function command (key) {
	return {key, requestHash: `hash:${key}`};
}

function getExhaustion2024Policy () {
	const policy = createDefaultCampaignRulesPolicy();
	policy.rules.find(rule => rule.id === "rules.exhaustion.system").parameters.system = "2024";
	return policy;
}

/** A Sheet-shaped campaign document holding a grandfathered level above the 2024 cap of 6. */
function getGovernedCharacterData (rulesVersionId = null) {
	return {
		name: "Ward",
		exhaustion: 9,
		languages: ["Common"],
		settings: {enableTgtt: true, exhaustionRules: "thelemar"},
		customSkills: [{name: "Linguistics", ability: "wis", autoSource: LINGUISTICS_AUTO_SOURCE}],
		...(rulesVersionId ? {carry: {schemaVersion: 1, basis: {kind: "campaign", rulesVersionId, brewBundleHash: null, settingsDigest: "digest"}}} : {}),
	};
}

async function pGetOutcome (promise) {
	try {
		const response = await promise;
		return {ok: true, revision: response.character.revision, response};
	} catch (error) {
		// A non-store error (e.g. a patch that no longer applies after an unfenced write) is
		// recorded rather than thrown so a regression surfaces as a readable summary diff.
		return {ok: false, code: error?.code ?? error?.name, status: error?.status, error};
	}
}

const GOVERNED_PATCHES = [
	{label: "exhaustion", patches: [{op: "replace", path: "/exhaustion", value: 10}]},
	{label: "languages", patches: [{op: "add", path: "/languages/-", value: "Elvish"}]},
	{label: "settings.enableTgtt", patches: [{op: "replace", path: "/settings/enableTgtt", value: false}]},
	{label: "settings.exhaustionRules", patches: [{op: "replace", path: "/settings/exhaustionRules", value: "2014"}]},
	{label: "settings.thelemar_jumping", patches: [{op: "add", path: "/settings/thelemar_jumping", value: false}]},
	{label: "customSkills linguistics row", patches: [{op: "remove", path: "/customSkills/0"}]},
];

/**
 * @param {object} store
 * @param {object} opts
 * @param {string} opts.label
 * @param {(ids: {accountId: string, campaignId: string, characterId: string}) => Promise<object>} opts.pGetEvidence
 *        The stored revision and document plus campaign event/audit and account receipt counts.
 * @param {(ids: {campaignId: string, rulesVersionId: string}) => Promise<void>} opts.pForceActivateLegacy
 */
export async function pRunGovernedWriteFenceScenario (store, {label, pGetEvidence, pForceActivateLegacy}) {
	const summary = {};
	const account = await store.pUpsertOAuthAccount({provider: "test", providerSubject: `${label}-governed-${crypto.randomUUID()}`, displayName: "Governed"});
	const accountId = account.id;
	const session = await store.pCreateSession({
		accountId,
		tokenHash: crypto.randomBytes(32).toString("hex"),
		expiresAt: new Date(Date.now() + 60_000),
	});
	const pCreateCampaign = async key => (await store.pCreateCampaign({accountId, name: key, idempotencyKey: command(`${label}:${key}`)})).campaign;
	const campaign = await pCreateCampaign("governed-campaign");
	const active = (await store.pCreateAndActivateRulesPolicy({
		accountId,
		campaignId: campaign.id,
		policy: getExhaustion2024Policy(),
		expectedActiveRulesVersionId: null,
		idempotencyKey: command(`${label}:governed-rules`),
	})).rulesVersion;
	const created = await store.pCreateCharacter({
		accountId,
		campaignId: campaign.id,
		clientImportId: `${label}-governed`,
		schemaVersion: 1,
		data: getGovernedCharacterData(active.id),
		rulesVersionId: active.id,
		protocolVersion: "4",
		idempotencyKey: command(`${label}:governed-create`),
	});
	const characterId = created.character.id;
	const lease = await store.pAcquireCharacterLease({accountId, sessionId: session.id, characterId});
	let revision = created.character.revision;
	const pPatch = async ({key, patches, rulesVersionId = null, activity = null}) => {
		const outcome = await pGetOutcome(store.pPatchCharacter({
			accountId,
			sessionId: session.id,
			characterId,
			baseRevision: revision,
			leaseEpoch: lease.epoch,
			patches,
			activity,
			rulesVersionId,
			protocolVersion: "4",
			idempotencyKey: command(`${label}:${key}`),
		}));
		if (outcome.ok) revision = outcome.revision;
		return outcome;
	};
	const ids = {accountId, campaignId: campaign.id, characterId};

	// Every governed field needs the active identity; nothing is written, logged or receipted.
	const before = await pGetEvidence(ids);
	summary.rejected = [];
	for (const {label: field, patches} of GOVERNED_PATCHES) {
		for (const [identity, rulesVersionId] of [["stale", crypto.randomUUID()], ["missing", null]]) {
			const outcome = await pPatch({
				key: `reject:${field}:${identity}`,
				patches,
				rulesVersionId,
				activity: {type: "spell.used", spellName: "Shield", spellSource: "PHB", spellLevel: 1, slotLevel: 1, mode: "spell_slot"},
			});
			summary.rejected.push({field, identity, ok: outcome.ok, code: outcome.code, status: outcome.status});
		}
	}
	summary.rejectionLeftNoTrace = JSON.stringify(await pGetEvidence(ids)) === JSON.stringify(before);

	// Grandfathering: an unrelated edit, and a non-rule custom skill, need no identity even
	// though the stored level (9) exceeds the active 2024 cap (6).
	summary.unrelatedEdit = (await pPatch({key: "unrelated-name", patches: [{op: "replace", path: "/name", value: "Warden"}]})).ok;
	summary.userCustomSkill = (await pPatch({key: "user-custom-skill", patches: [{op: "add", path: "/customSkills/-", value: {name: "Cartography", ability: "int"}}]})).ok;

	// Identity only, no range check: a decrement from a grandfathered over-cap level is legitimate.
	summary.overCapDecrease = (await pPatch({key: "decrease", patches: [{op: "replace", path: "/exhaustion", value: 8}], rulesVersionId: active.id})).ok;

	// A campaign carry basis carries the identity when the top-level id is absent.
	summary.carryBasisIdentity = (await pPatch({
		key: "carry-basis-identity",
		patches: [
			{op: "replace", path: "/exhaustion", value: 7},
			{op: "add", path: "/carry", value: getGovernedCharacterData(active.id).carry},
		],
	})).ok;

	// The client's stale → refresh → retry path converges instead of looping into a permanent
	// rejection, even for a level the previous rules allowed but the current cap does not.
	const stale = await pPatch({key: "stale-increase", patches: [{op: "replace", path: "/exhaustion", value: 8}], rulesVersionId: crypto.randomUUID()});
	summary.staleIncrease = {ok: stale.ok, code: stale.code, refreshedIdentityMatches: stale.error?.details?.policyIdentity?.id === active.id};
	const retryArgs = {key: "stale-increase-retry", patches: [{op: "replace", path: "/exhaustion", value: 8}], rulesVersionId: stale.error?.details?.policyIdentity?.id};
	const retryRevision = revision;
	const retry = await pPatch(retryArgs);
	summary.staleIncreaseRetry = retry.ok;

	// A rules change makes the previous identity stale; an exact replay of an accepted write still
	// returns its original outcome.
	const changedPolicy = getExhaustion2024Policy();
	changedPolicy.rules.find(rule => rule.id === "tgtt.jumping").parameters.enabled = false;
	const next = (await store.pCreateAndActivateRulesPolicy({
		accountId,
		campaignId: campaign.id,
		policy: changedPolicy,
		expectedActiveRulesVersionId: active.id,
		idempotencyKey: command(`${label}:governed-rules-2`),
	})).rulesVersion;
	const replayRevision = revision;
	revision = retryRevision;
	const replay = await pPatch(retryArgs);
	summary.replay = {ok: replay.ok, sameRevision: replay.revision === replayRevision};
	revision = replayRevision;
	summary.previousIdentity = (await pPatch({key: "previous-identity", patches: [{op: "replace", path: "/exhaustion", value: 5}], rulesVersionId: active.id})).code;
	summary.nextIdentity = (await pPatch({key: "next-identity", patches: [{op: "replace", path: "/exhaustion", value: 5}], rulesVersionId: next.id})).ok;
	summary.finalExhaustion = (await pGetEvidence(ids)).data.exhaustion;

	// Out of scope: personal characters and campaigns still on a schema-v1 rules version.
	const personal = await store.pCreateCharacter({
		accountId,
		campaignId: null,
		clientImportId: `${label}-personal`,
		schemaVersion: 1,
		data: getGovernedCharacterData(),
		idempotencyKey: command(`${label}:personal-create`),
	});
	const personalLease = await store.pAcquireCharacterLease({accountId, sessionId: session.id, characterId: personal.character.id});
	summary.personal = (await pGetOutcome(store.pPatchCharacter({
		accountId,
		sessionId: session.id,
		characterId: personal.character.id,
		baseRevision: personal.character.revision,
		leaseEpoch: personalLease.epoch,
		patches: [{op: "replace", path: "/exhaustion", value: 10}],
		protocolVersion: "4",
		idempotencyKey: command(`${label}:personal-patch`),
	}))).ok;

	const legacyCampaign = await pCreateCampaign("legacy-campaign");
	const legacy = (await store.pCreateRulesVersion({
		accountId,
		campaignId: legacyCampaign.id,
		schemaVersion: 1,
		rules: {enableTgtt: true, exhaustionRules: "2024"},
		idempotencyKey: command(`${label}:legacy-rules`),
	})).rulesVersion;
	await pForceActivateLegacy({campaignId: legacyCampaign.id, rulesVersionId: legacy.id});
	const legacyCharacter = await store.pCreateCharacter({
		accountId,
		campaignId: legacyCampaign.id,
		clientImportId: `${label}-legacy`,
		schemaVersion: 1,
		data: getGovernedCharacterData(),
		protocolVersion: "4",
		idempotencyKey: command(`${label}:legacy-create`),
	});
	const legacyLease = await store.pAcquireCharacterLease({accountId, sessionId: session.id, characterId: legacyCharacter.character.id});
	summary.legacy = (await pGetOutcome(store.pPatchCharacter({
		accountId,
		sessionId: session.id,
		characterId: legacyCharacter.character.id,
		baseRevision: legacyCharacter.character.revision,
		leaseEpoch: legacyLease.epoch,
		patches: [{op: "replace", path: "/exhaustion", value: 10}, {op: "add", path: "/languages/-", value: "Dwarvish"}],
		protocolVersion: "4",
		idempotencyKey: command(`${label}:legacy-patch`),
	}))).ok;

	// Transitions change no governed field: an over-cap level crosses into the 2024 campaign
	// unchanged and is clamped only where it is read.
	const cloned = await pGetOutcome(store.pCloneCharacter({
		accountId,
		characterId: personal.character.id,
		campaignId: campaign.id,
		rulesVersionId: next.id,
		idempotencyKey: command(`${label}:clone`),
	}));
	summary.clone = {ok: cloned.ok, exhaustion: cloned.response?.character?.data?.exhaustion};
	await store.pReleaseCharacterLease({accountId, sessionId: session.id, characterId: personal.character.id, leaseEpoch: personalLease.epoch, expiresAt: personalLease.expiresAt});
	const moved = await pGetOutcome(store.pMoveCharacter({
		accountId,
		characterId: personal.character.id,
		campaignId: campaign.id,
		rulesVersionId: next.id,
		idempotencyKey: command(`${label}:move`),
	}));
	summary.move = {ok: moved.ok, exhaustion: moved.response?.character?.data?.exhaustion};
	return summary;
}

export const EXPECTED_GOVERNED_WRITE_FENCE_SUMMARY = {
	rejected: GOVERNED_PATCHES.flatMap(({label}) => ["stale", "missing"].map(identity => ({
		field: label,
		identity,
		ok: false,
		code: "POLICY_VERSION_STALE",
		status: 409,
	}))),
	rejectionLeftNoTrace: true,
	unrelatedEdit: true,
	userCustomSkill: true,
	overCapDecrease: true,
	carryBasisIdentity: true,
	staleIncrease: {ok: false, code: "POLICY_VERSION_STALE", refreshedIdentityMatches: true},
	staleIncreaseRetry: true,
	replay: {ok: true, sameRevision: true},
	previousIdentity: "POLICY_VERSION_STALE",
	nextIdentity: true,
	finalExhaustion: 5,
	personal: true,
	legacy: true,
	clone: {ok: true, exhaustion: 10},
	move: {ok: true, exhaustion: 10},
};
