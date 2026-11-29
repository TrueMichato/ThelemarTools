import crypto from "node:crypto";
import pg from "pg";

import {HubStoreError} from "../../../server/src/hub-store-error.js";
import {MemoryHubStore} from "../../../server/src/memory-hub-store.js";
import {PostgresHubStore} from "../../../server/src/postgres-hub-store.js";
import {createSemanticOperationRegistry} from "../../../server/src/semantic-operation-registry.js";

const {Pool} = pg;

/*
 * AUTH-ORDER-2 / AUTH-ORDER-SELF: an exact-command retry keeps its historical outcome, but only under the
 * caller's *current* authority. A demoted, removed, or no-longer-owning actor replaying a stored key must
 * receive the same denial a fresh request would, never the stored success. Executed against both stores.
 */
const VARIANTS = [
	["Memory", {isPostgres: false}],
	...(process.env.HUB_TEST_POSTGRES_URL ? [["PostgreSQL", {isPostgres: true}]] : []),
];

// PostgreSQL replays a JSON receipt, so timestamps come back serialized; compare the wire shape.
const getWire = value => JSON.parse(JSON.stringify(value));

const PEER_SOURCE_ENTITY = {type: "ability", uid: "steadying word|phb", version: "tst-v1"};
const PEER_EFFECT_TEMPLATE_ID = "ability.steadying-word.heal";

// A no-cost peer template keeps proposal/resolution replays independent of the peer source-cost rollout.
function getSemanticRegistry () {
	return createSemanticOperationRegistry({
		templates: [{
			sourceEntity: PEER_SOURCE_ENTITY,
			effectTemplateId: PEER_EFFECT_TEMPLATE_ID,
			cost: "none",
			display: {label: "Steadying Word"},
			normalizeChoice: choice => {
				if (!Number.isInteger(choice?.amount) || choice.amount < 1 || choice.amount > 10) {
					throw new HubStoreError("SOURCE_OR_TARGET_UNAVAILABLE", `Source or target is unavailable.`, {status: 404});
				}
				return {amount: choice.amount};
			},
			deriveOperation: ({choice}) => ({kind: "hp.heal", arguments: {amount: choice.amount}}),
		}],
	});
}

function getSemanticCharacterData ({name, features = []}) {
	return {
		name,
		abilities: {str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10},
		abilityBonuses: {str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0},
		hp: {current: 5, max: 20, temp: 0},
		classes: [],
		features,
		spellcasting: {spellsKnown: [], cantripsKnown: [], spellSlots: {}},
		inventory: [],
	};
}

async function pExpectError (promise, {code, status}) {
	let error;
	try {
		await promise;
	} catch (caught) {
		error = caught;
	}
	expect({code: error?.code, status: error?.status}).toEqual({code, status});
	return error;
}

describe.each(VARIANTS)("Campaign Hub replay re-checks current authority (%s)", (_label, {isPostgres}) => {
	let pool;
	let store;
	const prefix = `replay-authority-${process.pid}-${Date.now()}`;
	let counter = 0;
	let ctx;

	const key = label => `${prefix}:${label}:${++counter}`;

	async function pCreateAccount (label) {
		const account = await store.pUpsertOAuthAccount({
			provider: "test",
			providerSubject: `${prefix}-${label}-${++counter}`,
			displayName: label,
		});
		const session = await store.pCreateSession({
			accountId: account.id,
			tokenHash: crypto.randomBytes(32).toString("hex"),
			expiresAt: new Date(Date.now() + 60_000),
		});
		return {...account, sessionId: session.id};
	}

	async function pInvite ({role = "player", account = ctx.owner} = {}) {
		const tokenHash = crypto.randomBytes(32).toString("hex");
		await store.pCreateInvite({
			accountId: account.id,
			campaignId: ctx.campaign.id,
			role,
			tokenHash,
			expiresAt: new Date(Date.now() + 60_000),
			maxUses: 1,
			idempotencyKey: key("invite"),
		});
		return tokenHash;
	}

	async function pJoin (account, role = "player") {
		const tokenHash = await pInvite({role});
		return (await store.pRedeemInvite({accountId: account.id, tokenHash, idempotencyKey: key("redeem")})).membership;
	}

	function pChangeRole (membership, role, {actor = ctx.owner} = {}) {
		return store.pChangeMemberRole({
			accountId: actor.id,
			campaignId: ctx.campaign.id,
			membershipId: membership.id,
			role,
			idempotencyKey: key("role"),
		});
	}

	function pRemove (membership, {actor = ctx.owner} = {}) {
		return store.pRemoveMember({
			accountId: actor.id,
			campaignId: ctx.campaign.id,
			membershipId: membership.id,
			idempotencyKey: key("remove"),
		});
	}

	async function pCreateCharacter (account, {campaignId = ctx.campaign.id, name = "Hero"} = {}) {
		return (await store.pCreateCharacter({
			accountId: account.id,
			campaignId,
			data: {name, inventory: [], currency: {}},
			schemaVersion: 1,
			clientImportId: crypto.randomUUID(),
			idempotencyKey: key("character"),
		})).character;
	}

	// Runs a command, proves an authorized exact retry replays it, then proves a replay after `pRevoke` is denied.
	async function pExpectReplayDeniedAfter ({fnCommand, pRevoke, denial}) {
		const original = await fnCommand();
		expect(getWire(await fnCommand())).toEqual(getWire(original));
		await pRevoke();
		await pExpectError(fnCommand(), denial);
		return original;
	}

	beforeAll(async () => {
		if (isPostgres) {
			pool = new Pool({connectionString: process.env.HUB_TEST_POSTGRES_URL, ssl: false, max: 8});
			store = new PostgresHubStore({pool, semanticOperationRegistry: getSemanticRegistry()});
			await store.pCheckHealth();
		}
	});

	afterAll(async () => {
		await pool?.end();
	});

	beforeEach(async () => {
		if (!isPostgres) store = new MemoryHubStore({semanticOperationRegistry: getSemanticRegistry()});
		ctx = {};
		ctx.owner = await pCreateAccount("Owner");
		ctx.coDm = await pCreateAccount("Co-DM");
		ctx.player = await pCreateAccount("Player");
		ctx.outsider = await pCreateAccount("Outsider");
		ctx.campaign = (await store.pCreateCampaign({accountId: ctx.owner.id, name: `${prefix} campaign`, idempotencyKey: key("campaign")})).campaign;
		ctx.coDmMembership = await pJoin(ctx.coDm, "co_dm");
		ctx.playerMembership = await pJoin(ctx.player);
	});

	const FORBIDDEN = {code: "FORBIDDEN", status: 403};
	const NOT_FOUND = {code: "CAMPAIGN_NOT_FOUND", status: 404};
	const OPERATION_FORBIDDEN = {code: "OPERATION_FORBIDDEN", status: 403};
	const ACTION_NOT_FOUND = {code: "ACTION_NOT_FOUND", status: 404};

	// Semantic commands bind the command id to the idempotency key and hash the full request body.
	function getSemanticIdempotency (request) {
		return {key: request.commandId, requestHash: crypto.createHash("sha256").update(JSON.stringify(request)).digest("hex")};
	}

	function getStructuredCreate (actor, request) {
		const input = {commandId: crypto.randomUUID(), ...request};
		return () => store.pCreateStructuredAction({
			accountId: actor.id,
			sessionId: actor.sessionId,
			campaignId: ctx.campaign.id,
			...input,
			idempotencyKey: getSemanticIdempotency(input),
		});
	}

	function getStructuredResolve (actor, {actionId, decision}) {
		const request = {commandId: crypto.randomUUID(), operationId: actionId, decision};
		return () => store.pResolveStructuredAction({
			accountId: actor.id,
			sessionId: actor.sessionId,
			campaignId: ctx.campaign.id,
			commandId: request.commandId,
			actionId,
			decision,
			idempotencyKey: getSemanticIdempotency(request),
		});
	}

	// ctx.player proposes a no-cost heal from their own character to a second player's character.
	async function pCreateSemanticCharacter (account, data) {
		return (await store.pCreateCharacter({
			accountId: account.id,
			campaignId: ctx.campaign.id,
			data,
			schemaVersion: 1,
			clientImportId: crypto.randomUUID(),
			idempotencyKey: key("semantic-character"),
		})).character;
	}

	async function pSetupPeerProposal () {
		const targetOwner = ctx.outsider;
		const targetMembership = await pJoin(targetOwner);
		const source = await pCreateSemanticCharacter(ctx.player, getSemanticCharacterData({name: "Source", features: [{name: "Steadying Word", source: "PHB"}]}));
		const target = await pCreateSemanticCharacter(targetOwner, getSemanticCharacterData({name: "Target"}));
		const fnPropose = getStructuredCreate(ctx.player, {
			sourceCharacterId: source.id,
			sourceEntity: PEER_SOURCE_ENTITY,
			effectTemplateId: PEER_EFFECT_TEMPLATE_ID,
			choice: {amount: 3},
			targetRef: target.targetRef,
		});
		return {targetOwner, targetMembership, source, target, fnPropose};
	}

	test("pCreateInvite does not recover the invite token for a demoted co-DM", async () => {
		const tokenHash = crypto.randomBytes(32).toString("hex");
		const idempotencyKey = key("invite-replay");
		const fnCommand = () => store.pCreateInvite({
			accountId: ctx.coDm.id,
			campaignId: ctx.campaign.id,
			role: "player",
			tokenHash,
			expiresAt: new Date(Date.now() + 60_000),
			maxUses: 1,
			idempotencyKey,
		});
		const original = await pExpectReplayDeniedAfter({
			fnCommand,
			pRevoke: () => pChangeRole(ctx.coDmMembership, "player"),
			denial: FORBIDDEN,
		});
		expect(original.inviteTokenHash).toBe(tokenHash);
	});

	test("pRevokeInvite replay is denied to a removed co-DM", async () => {
		const inviteId = (await store.pCreateInvite({
			accountId: ctx.coDm.id,
			campaignId: ctx.campaign.id,
			role: "player",
			tokenHash: crypto.randomBytes(32).toString("hex"),
			expiresAt: new Date(Date.now() + 60_000),
			maxUses: 1,
			idempotencyKey: key("revocable-invite"),
		})).invite.id;
		const idempotencyKey = key("revoke");
		await pExpectReplayDeniedAfter({
			fnCommand: () => store.pRevokeInvite({accountId: ctx.coDm.id, campaignId: ctx.campaign.id, inviteId, idempotencyKey}),
			pRevoke: () => pRemove(ctx.coDmMembership),
			denial: NOT_FOUND,
		});
	});

	test("pRedeemInvite replay is denied once the redeemer was removed", async () => {
		const tokenHash = await pInvite();
		const idempotencyKey = key("redeem-replay");
		let membership;
		await pExpectReplayDeniedAfter({
			fnCommand: async () => {
				const result = await store.pRedeemInvite({accountId: ctx.outsider.id, tokenHash, idempotencyKey});
				membership = result.membership;
				return result;
			},
			pRevoke: () => pRemove(membership),
			denial: {code: "INVITE_INVALID", status: 404},
		});
	});

	test("pRedeemInvite replay survives a later role change of the still-active member", async () => {
		const tokenHash = await pInvite();
		const idempotencyKey = key("redeem-role");
		const original = await store.pRedeemInvite({accountId: ctx.outsider.id, tokenHash, idempotencyKey});
		await pChangeRole(original.membership, "spectator");
		const replay = await store.pRedeemInvite({accountId: ctx.outsider.id, tokenHash, idempotencyKey});
		expect(replay.membership.id).toBe(original.membership.id);
	});

	test("pChangeMemberRole replay is denied to a former owner", async () => {
		const idempotencyKey = key("role-replay");
		await pExpectReplayDeniedAfter({
			fnCommand: () => store.pChangeMemberRole({
				accountId: ctx.owner.id,
				campaignId: ctx.campaign.id,
				membershipId: ctx.playerMembership.id,
				role: "spectator",
				idempotencyKey,
			}),
			pRevoke: () => store.pTransferCampaignOwnership({
				accountId: ctx.owner.id,
				campaignId: ctx.campaign.id,
				targetAccountId: ctx.coDm.id,
				idempotencyKey: key("transfer"),
			}),
			denial: FORBIDDEN,
		});
	});

	test("pRemoveMember replay is denied to a demoted co-DM", async () => {
		const idempotencyKey = key("remove-replay");
		await pExpectReplayDeniedAfter({
			fnCommand: () => store.pRemoveMember({
				accountId: ctx.coDm.id,
				campaignId: ctx.campaign.id,
				membershipId: ctx.playerMembership.id,
				idempotencyKey,
			}),
			pRevoke: () => pChangeRole(ctx.coDmMembership, "player"),
			denial: FORBIDDEN,
		});
	});

	test("pLeaveCampaign replay by the departed member keeps its own historical outcome", async () => {
		const idempotencyKey = key("leave");
		const fnCommand = () => store.pLeaveCampaign({accountId: ctx.player.id, campaignId: ctx.campaign.id, idempotencyKey});
		const original = await fnCommand();
		expect(getWire(await fnCommand())).toEqual(getWire(original));
	});

	test("pWriteDmWorkspace replay is denied to a demoted co-DM", async () => {
		const workspace = await store.pGetOrCreateDmWorkspace({accountId: ctx.coDm.id, campaignId: ctx.campaign.id, defaultState: {panels: []}});
		const lease = await store.pAcquireDmWorkspaceLease({
			accountId: ctx.coDm.id,
			sessionId: ctx.coDm.sessionId,
			campaignId: ctx.campaign.id,
			workspaceId: workspace.id,
		});
		const idempotencyKey = key("workspace");
		await pExpectReplayDeniedAfter({
			fnCommand: () => store.pWriteDmWorkspace({
				accountId: ctx.coDm.id,
				sessionId: ctx.coDm.sessionId,
				campaignId: ctx.campaign.id,
				workspaceId: workspace.id,
				baseRevision: workspace.revision,
				leaseEpoch: lease.epoch,
				state: {panels: ["secret DM note"]},
				idempotencyKey,
			}),
			pRevoke: () => pChangeRole(ctx.coDmMembership, "player"),
			denial: FORBIDDEN,
		});
	});

	test("pArchiveCampaign replay by the owner keeps its historical outcome", async () => {
		const idempotencyKey = key("archive");
		const fnCommand = () => store.pArchiveCampaign({accountId: ctx.owner.id, campaignId: ctx.campaign.id, idempotencyKey});
		const original = await fnCommand();
		expect(original.campaign.status).toBe("archived");
		expect(getWire(await fnCommand())).toEqual(getWire(original));
	});

	test("pTransferCampaignOwnership replay works for the demoted former owner until removal", async () => {
		const idempotencyKey = key("transfer-replay");
		const fnCommand = () => store.pTransferCampaignOwnership({
			accountId: ctx.owner.id,
			campaignId: ctx.campaign.id,
			targetAccountId: ctx.coDm.id,
			idempotencyKey,
		});
		const original = await fnCommand();
		expect(getWire(await fnCommand())).toEqual(getWire(original));
		const ownerMembership = (await store.pGetCampaignSnapshot({accountId: ctx.owner.id, campaignId: ctx.campaign.id})).membership;
		await pRemove(ownerMembership, {actor: ctx.coDm});
		await pExpectError(fnCommand(), FORBIDDEN);
	});

	test("pGrantXp replay is denied to a demoted co-DM", async () => {
		const character = await pCreateCharacter(ctx.player);
		const idempotencyKey = key("xp");
		await pExpectReplayDeniedAfter({
			fnCommand: () => store.pGrantXp({
				accountId: ctx.coDm.id,
				campaignId: ctx.campaign.id,
				characterId: character.id,
				amount: 50,
				idempotencyKey,
			}),
			pRevoke: () => pChangeRole(ctx.coDmMembership, "player"),
			denial: FORBIDDEN,
		});
	});

	test("pGrantItem replay is denied to a removed co-DM", async () => {
		const character = await pCreateCharacter(ctx.player);
		const idempotencyKey = key("item");
		await pExpectReplayDeniedAfter({
			fnCommand: () => store.pGrantItem({
				accountId: ctx.coDm.id,
				campaignId: ctx.campaign.id,
				characterId: character.id,
				item: {name: "Torch", source: "PHB"},
				quantity: 1,
				idempotencyKey,
			}),
			pRevoke: () => pRemove(ctx.coDmMembership),
			denial: NOT_FOUND,
		});
	});

	test("pLogRoll replay is denied to a player demoted to spectator", async () => {
		const idempotencyKey = key("roll");
		await pExpectReplayDeniedAfter({
			fnCommand: () => store.pLogRoll({
				accountId: ctx.player.id,
				campaignId: ctx.campaign.id,
				visibility: "actor_and_dm",
				payload: {formula: "1d20+3", total: 17},
				idempotencyKey,
			}),
			pRevoke: () => pChangeRole(ctx.playerMembership, "spectator"),
			denial: FORBIDDEN,
		});
	});

	test("pCreateCharacter replay is denied to a player demoted to spectator", async () => {
		const clientImportId = crypto.randomUUID();
		const idempotencyKey = key("create-character");
		await pExpectReplayDeniedAfter({
			fnCommand: () => store.pCreateCharacter({
				accountId: ctx.player.id,
				campaignId: ctx.campaign.id,
				data: {name: "Replayed", inventory: [], currency: {}},
				schemaVersion: 1,
				clientImportId,
				idempotencyKey,
			}),
			pRevoke: () => pChangeRole(ctx.playerMembership, "spectator"),
			denial: FORBIDDEN,
		});
	});

	test("pPatchCharacter replay is denied to a player demoted to spectator", async () => {
		const character = await pCreateCharacter(ctx.player);
		const lease = await store.pAcquireCharacterLease({accountId: ctx.player.id, sessionId: ctx.player.sessionId, characterId: character.id});
		const idempotencyKey = key("patch");
		await pExpectReplayDeniedAfter({
			fnCommand: () => store.pPatchCharacter({
				accountId: ctx.player.id,
				sessionId: ctx.player.sessionId,
				characterId: character.id,
				baseRevision: character.revision,
				leaseEpoch: lease.epoch,
				patches: [{op: "replace", path: "/name", value: "Renamed"}],
				idempotencyKey,
			}),
			pRevoke: () => pChangeRole(ctx.playerMembership, "spectator"),
			denial: FORBIDDEN,
		});
	});

	test("pMoveCharacter replay is denied to a player demoted to spectator", async () => {
		const detached = await pCreateCharacter(ctx.player, {campaignId: null, name: "Wanderer"});
		const idempotencyKey = key("move");
		await pExpectReplayDeniedAfter({
			fnCommand: () => store.pMoveCharacter({accountId: ctx.player.id, characterId: detached.id, campaignId: ctx.campaign.id, idempotencyKey}),
			pRevoke: () => pChangeRole(ctx.playerMembership, "spectator"),
			denial: FORBIDDEN,
		});
	});

	test("pCloneCharacter replay is denied to a co-DM demoted to spectator", async () => {
		const detached = await pCreateCharacter(ctx.coDm, {campaignId: null, name: "Template"});
		const idempotencyKey = key("clone");
		await pExpectReplayDeniedAfter({
			fnCommand: () => store.pCloneCharacter({accountId: ctx.coDm.id, characterId: detached.id, campaignId: ctx.campaign.id, idempotencyKey}),
			pRevoke: () => pChangeRole(ctx.coDmMembership, "spectator"),
			denial: FORBIDDEN,
		});
	});

	test("pCloneCharacter admits the same destination roles in both stores", async () => {
		const detached = await pCreateCharacter(ctx.player, {campaignId: null, name: "Player template"});
		const cloned = await store.pCloneCharacter({accountId: ctx.player.id, characterId: detached.id, campaignId: ctx.campaign.id, idempotencyKey: key("player-clone")});
		expect(cloned.character.campaignId).toBe(ctx.campaign.id);
	});

	test("pArchiveCharacter replay by the owner keeps its historical outcome", async () => {
		const character = await pCreateCharacter(ctx.player, {campaignId: null, name: "Retired"});
		const idempotencyKey = key("archive-character");
		const fnCommand = () => store.pArchiveCharacter({accountId: ctx.player.id, characterId: character.id, idempotencyKey});
		const original = await fnCommand();
		expect(getWire(await fnCommand())).toEqual(getWire(original));
	});

	test("archive does not revoke still-seated actors' exact replays, while new commands stay closed", async () => {
		const bystander = await pJoin(ctx.outsider);
		const character = await pCreateCharacter(ctx.player);
		const inviteInput = {
			accountId: ctx.coDm.id,
			campaignId: ctx.campaign.id,
			role: "player",
			tokenHash: crypto.randomBytes(32).toString("hex"),
			expiresAt: new Date(Date.now() + 60_000),
			maxUses: 1,
			idempotencyKey: key("archived-invite"),
		};
		const invite = await store.pCreateInvite(inviteInput);
		const campaignId = ctx.campaign.id;
		const commands = [
			["pCreateInvite", inviteInput],
			["pRevokeInvite", {accountId: ctx.coDm.id, campaignId, inviteId: invite.invite.id, idempotencyKey: key("archived-revoke")}],
			["pChangeMemberRole", {accountId: ctx.owner.id, campaignId, membershipId: bystander.id, role: "spectator", idempotencyKey: key("archived-role")}],
			["pRemoveMember", {accountId: ctx.coDm.id, campaignId, membershipId: bystander.id, idempotencyKey: key("archived-remove")}],
			["pGrantXp", {accountId: ctx.coDm.id, campaignId, characterId: character.id, amount: 10, idempotencyKey: key("archived-xp")}],
			["pLogRoll", {accountId: ctx.player.id, campaignId, visibility: "actor_and_dm", payload: {formula: "1d20", total: 9}, idempotencyKey: key("archived-roll")}],
			["pCreateCharacter", {accountId: ctx.player.id, campaignId, data: {name: "Late", inventory: [], currency: {}}, schemaVersion: 1, clientImportId: crypto.randomUUID(), idempotencyKey: key("archived-character")}],
		];
		const originals = [];
		for (const [method, input] of commands) originals.push(method === "pCreateInvite" ? invite : await store[method](input));
		await store.pArchiveCampaign({accountId: ctx.owner.id, campaignId: ctx.campaign.id, idempotencyKey: key("archive-all")});
		// PostgreSQL rehydrates a character receipt from the current row (archive rotates its target ref), so
		// character-bearing outcomes are compared by identity; everything else must replay byte-for-byte.
		const getOutcome = response => getWire(response.character ? {...response, character: response.character.id} : response);
		for (const [index, [method, input]] of commands.entries()) {
			expect({method, replay: getOutcome(await store[method](input))}).toEqual({method, replay: getOutcome(originals[index])});
		}
		await pExpectError(store.pGrantXp({accountId: ctx.coDm.id, campaignId: ctx.campaign.id, characterId: character.id, amount: 10, idempotencyKey: key("archived-new-xp")}), NOT_FOUND);
	});

	test("pCreateStructuredAction direct-operation replay is denied to a demoted, then removed, co-DM", async () => {
		const target = await pCreateSemanticCharacter(ctx.player, getSemanticCharacterData({name: "Target"}));
		const fnCommand = getStructuredCreate(ctx.coDm, {
			targetCharacterId: target.id,
			operation: {kind: "hp.heal", version: 1, arguments: {amount: 2}},
		});
		const original = await pExpectReplayDeniedAfter({
			fnCommand,
			pRevoke: () => pChangeRole(ctx.coDmMembership, "player"),
			denial: OPERATION_FORBIDDEN,
		});
		expect(original.operation).toMatchObject({status: "applied"});
		await pRemove(ctx.coDmMembership);
		await pExpectError(fnCommand(), NOT_FOUND);
	});

	test("pCreateStructuredAction peer-proposal replay is denied to a proposer demoted to spectator, then removed", async () => {
		const {fnPropose} = await pSetupPeerProposal();
		const original = await pExpectReplayDeniedAfter({
			fnCommand: fnPropose,
			pRevoke: () => pChangeRole(ctx.playerMembership, "spectator"),
			denial: OPERATION_FORBIDDEN,
		});
		expect(original.operation).toMatchObject({status: "proposed"});
		await pRemove(ctx.playerMembership);
		await pExpectError(fnPropose(), NOT_FOUND);
	});

	test("pResolveStructuredAction reject replay is denied to a removed target owner", async () => {
		const {targetOwner, targetMembership, fnPropose} = await pSetupPeerProposal();
		const {operation} = await fnPropose();
		const original = await pExpectReplayDeniedAfter({
			fnCommand: getStructuredResolve(targetOwner, {actionId: operation.operationId, decision: "reject"}),
			pRevoke: () => pRemove(targetMembership),
			denial: ACTION_NOT_FOUND,
		});
		expect(original.operation).toMatchObject({operationId: operation.operationId, status: "rejected"});
	});

	test("pResolveStructuredAction accept replay is denied once the target owner no longer holds the player role", async () => {
		const {targetOwner, targetMembership, fnPropose} = await pSetupPeerProposal();
		const {operation} = await fnPropose();
		const original = await pExpectReplayDeniedAfter({
			fnCommand: getStructuredResolve(targetOwner, {actionId: operation.operationId, decision: "accept"}),
			pRevoke: () => pChangeRole(targetMembership, "co_dm"),
			denial: OPERATION_FORBIDDEN,
		});
		expect(original.operation).toMatchObject({operationId: operation.operationId, status: "applied"});
	});

	test("pResolveStructuredAction cancel replay is denied to a co-DM who lost the DM role", async () => {
		const {fnPropose} = await pSetupPeerProposal();
		const {operation} = await fnPropose();
		const fnCommand = getStructuredResolve(ctx.coDm, {actionId: operation.operationId, decision: "cancel"});
		const original = await pExpectReplayDeniedAfter({
			fnCommand,
			pRevoke: () => pChangeRole(ctx.coDmMembership, "player"),
			denial: ACTION_NOT_FOUND,
		});
		expect(original.operation).toMatchObject({operationId: operation.operationId, status: "cancelled"});
		await pRemove(ctx.coDmMembership);
		await pExpectError(fnCommand(), ACTION_NOT_FOUND);
	});

	test("pResolveStructuredAction replay by a still-authorized proposer keeps the historical outcome", async () => {
		const {fnPropose} = await pSetupPeerProposal();
		const {operation} = await fnPropose();
		const fnCommand = getStructuredResolve(ctx.player, {actionId: operation.operationId, decision: "cancel"});
		const original = await fnCommand();
		// Archive keeps still-seated actors' exact replays, as for every other campaign-scoped command.
		await store.pArchiveCampaign({accountId: ctx.owner.id, campaignId: ctx.campaign.id, idempotencyKey: key("archive-semantic")});
		expect(getWire(await fnCommand())).toEqual(getWire(original));
	});

	test("pRemoveMember fresh path uses the same 404/403 split for an unseated or demoted manager", async () => {
		const bystander = await pJoin(ctx.outsider);
		const fnRemove = () => store.pRemoveMember({
			accountId: ctx.coDm.id,
			campaignId: ctx.campaign.id,
			membershipId: bystander.id,
			idempotencyKey: key("fresh-remove"),
		});
		await pChangeRole(ctx.coDmMembership, "player");
		await pExpectError(fnRemove(), FORBIDDEN);
		await pRemove(ctx.coDmMembership);
		await pExpectError(fnRemove(), NOT_FOUND);
		const outsiderRemoval = store.pRemoveMember({
			accountId: (await pCreateAccount("Stranger")).id,
			campaignId: ctx.campaign.id,
			membershipId: bystander.id,
			idempotencyKey: key("stranger-remove"),
		});
		await pExpectError(outsiderRemoval, NOT_FOUND);
	});
});
