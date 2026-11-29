import crypto from "node:crypto";
import pg from "pg";

import {MemoryHubStore} from "../../../server/src/memory-hub-store.js";
import {PostgresHubStore} from "../../../server/src/postgres-hub-store.js";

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
			store = new PostgresHubStore({pool});
			await store.pCheckHealth();
		}
	});

	afterAll(async () => {
		await pool?.end();
	});

	beforeEach(async () => {
		if (!isPostgres) store = new MemoryHubStore();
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
});
