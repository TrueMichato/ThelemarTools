import {
	HubApiClient,
	HubApiError,
	HubTransferProposalDrafts,
	HubTransferRefreshQueue,
	HubTransferResolutionDrafts,
	pResolveTransferFromDraft,
} from "../../../js/hub/hub-api-client.js";
// Namespace import so a missing lifecycle export fails its own tests instead of the whole file.
import * as HubApiModule from "../../../js/hub/hub-api-client.js";

// The sign-out fence is document-wide module state and a successful logout leaves it raised, so no
// test may inherit another's sign-out.
afterEach(() => { HubApiModule.hubSessionEndFence?.reopen(); });

function getResponse ({status = 200, body = {}} = {}) {
	return {
		ok: status >= 200 && status < 300,
		status,
		async json () { return structuredClone(body); },
	};
}

describe("hub API client", () => {
	it("reads owner history with only the backward cursor and exact-command filter, forwarding cancellation", async () => {
		const api = new HubApiClient();
		const calls = [];
		api._pRequest = async (...args) => { calls.push(args); return {events: []}; };
		const abort = new AbortController();
		await api.pListCharacterRollHistory({campaignId: "campaign/1", characterId: "character/1", limit: 3, beforeSequence: 42, commandId: "command", signal: abort.signal});
		expect(calls).toEqual([[
			"/api/campaigns/campaign%2F1/characters/character%2F1/roll-history?limit=3&beforeSequence=42&commandId=command",
			{signal: abort.signal},
		]]);
		await api.pListCharacterRollHistory({campaignId: "campaign", characterId: "character"});
		expect(calls[1]).toEqual(["/api/campaigns/campaign/characters/character/roll-history?limit=200", {signal: null}]);
	});

	it("retains the authorized operation watermark when reading canonical truth", async () => {
		const api = new HubApiClient();
		api._pRequest = async () => ({
			projection: {
				kind: "owner_truth",
				operationWatermark: 375,
				character: {id: "character-1", revision: 23, data: {name: "Mira"}},
			},
		});
		await expect(api.pGetCharacter({characterId: "character-1"})).resolves.toEqual({
			id: "character-1",
			revision: 23,
			operationWatermark: 375,
			data: {name: "Mira"},
		});
		api._pRequest = async () => ({projection: {kind: "peer_profile", operationWatermark: 375}});
		await expect(api.pGetCharacter({characterId: "character-1"}))
			.rejects.toMatchObject({code: "CHARACTER_PROJECTION_SCOPED"});
		api._pRequest = async () => ({projection: {kind: "owner_truth", operationWatermark: 375}});
		await expect(api.pGetCharacter({characterId: "character-1"}))
			.rejects.toThrow("Canonical character data is unavailable.");
	});

	it("serializes transfer refreshes in invocation order and releases the queue after failure", async () => {
		const queue = new HubTransferRefreshQueue();
		const order = [];
		let releaseFirst;
		const firstGate = new Promise(resolve => releaseFirst = resolve);
		const pFirst = queue.pRun(async () => {
			order.push("first:start");
			await firstGate;
			order.push("first:end");
		});
		const pSecond = queue.pRun(async () => order.push("second"));

		await Promise.resolve();
		expect(order).toEqual(["first:start"]);
		releaseFirst();
		await Promise.all([pFirst, pSecond]);
		expect(order).toEqual(["first:start", "first:end", "second"]);

		await expect(queue.pRun(async () => { throw new Error("refresh failed"); })).rejects.toThrow("refresh failed");
		await expect(queue.pRun(async () => "recovered")).resolves.toBe("recovered");
	});

	it("rotates a definitive stale transfer decision only after a separate reconciled attempt", async () => {
		const keys = ["accept-1", "accept-2"];
		const drafts = new HubTransferResolutionDrafts({fnCreateKey: () => keys.shift()});
		const requests = [];
		let rulesRead = 0;
		const pRun = () => pResolveTransferFromDraft({
			drafts,
			campaignId: "campaign-1",
			transferId: "transfer-1",
			pGetRulesVersionId: async () => `rules-${++rulesRead}`,
			pResolve: async request => {
				requests.push(request);
				if (requests.length === 1) throw new HubApiError({code: "RULES_VERSION_STALE", status: 409});
				return {transfer: {id: "transfer-1", status: "committed"}};
			},
		});

		await expect(pRun()).rejects.toEqual(expect.objectContaining({code: "RULES_VERSION_STALE"}));
		expect(drafts.get({campaignId: "campaign-1", transferId: "transfer-1"})).toBeNull();
		await expect(pRun()).resolves.toEqual({transfer: {id: "transfer-1", status: "committed"}});

		expect(requests).toEqual([
			expect.objectContaining({rulesVersionId: "rules-1", idempotencyKey: "accept-1"}),
			expect.objectContaining({rulesVersionId: "rules-2", idempotencyKey: "accept-2"}),
		]);
		expect(drafts.get({campaignId: "campaign-1", transferId: "transfer-1"})).toBeNull();
	});

	it("freezes one transfer proposal per account and campaign until its exact key is reconciled", () => {
		let now = 100;
		const drafts = new HubTransferProposalDrafts({fnNow: () => now, replayWindowMs: 50});
		const first = {
			sourceKind: "character",
			sourceId: "source-1",
			targetKind: "character",
			targetId: "target-1",
			payload: {items: [{entryId: "item-1", quantity: 1}]},
			rulesVersionId: "rules-1",
			idempotencyKey: "proposal-1",
			isAutoResolved: true,
		};
		const staged = drafts.stage({accountId: "account-1", campaignId: "campaign-1", request: first});
		first.targetId = "changed-locally";
		staged.payload.items[0].quantity = 99;

		expect(drafts.stage({
			accountId: "account-1",
			campaignId: "campaign-1",
			request: {...first, idempotencyKey: "proposal-2"},
		})).toEqual(expect.objectContaining({
			targetId: "target-1",
			payload: {items: [{entryId: "item-1", quantity: 1}]},
			rulesVersionId: "rules-1",
			idempotencyKey: "proposal-1",
			isAutoResolved: true,
			replayUntil: 150,
		}));
		expect(drafts.isReplayable(staged)).toBe(true);
		now = 150;
		expect(drafts.isReplayable(staged)).toBe(false);
		expect(drafts.get({accountId: "account-2", campaignId: "campaign-1"})).toBeNull();
		expect(drafts.clear({
			accountId: "account-1",
			campaignId: "campaign-1",
			idempotencyKey: "wrong-key",
		})).toBe(false);
		expect(drafts.clear({
			accountId: "account-1",
			campaignId: "campaign-1",
			idempotencyKey: "proposal-1",
		})).toBe(true);
		expect(drafts.get({accountId: "account-1", campaignId: "campaign-1"})).toBeNull();
	});

	it("reconciles expired transfer proposals without unlocking known or ambiguous commands", () => {
		const proposalRequest = {
			sourceKind: "character",
			sourceId: "source-1",
			targetKind: "character",
			targetId: "target-1",
			payload: {
				items: [{entryId: "item-b", quantity: 2}, {entryId: "item-a", quantity: 1}],
				currency: {gp: 3},
			},
			idempotencyKey: "proposal-1",
		};
		const matchingTransfer = {
			id: "transfer-1",
			actorCommandId: "proposal-1",
			status: "reserved",
			sourceKind: "character",
			targetKind: "character",
			targetId: "target-1",
			payload: {escrow: {items: [{id: "item-a", quantity: 1}, {id: "item-b", quantity: 2}], currency: {gp: 3}}},
		};

		expect(HubTransferProposalDrafts.reconcileExpiredProposal({
			proposalRequest,
			transfers: [matchingTransfer],
		})).toEqual({state: "pending", transfer: matchingTransfer});
		const terminalTransfer = {...matchingTransfer, status: "committed"};
		expect(HubTransferProposalDrafts.reconcileExpiredProposal({
			proposalRequest,
			transfers: [terminalTransfer],
		})).toEqual({state: "terminal", transfer: terminalTransfer});
		expect(HubTransferProposalDrafts.reconcileExpiredProposal({
			proposalRequest,
			transfers: [],
		})).toEqual({state: "absent"});

		const legacyMatch = {...matchingTransfer, actorCommandId: undefined};
		expect(HubTransferProposalDrafts.reconcileExpiredProposal({
			proposalRequest,
			transfers: [legacyMatch],
		})).toEqual({state: "pending", transfer: legacyMatch, isLegacy: true});
		expect(HubTransferProposalDrafts.reconcileExpiredProposal({
			proposalRequest,
			transfers: [legacyMatch, {...legacyMatch, id: "transfer-2"}],
		})).toEqual({state: "ambiguous"});
	});

	it("calls the browser fetch global without rebinding its receiver", async () => {
		const originalFetch = globalThis.fetch;
		globalThis.fetch = async function () {
			expect(this).toBe(globalThis);
			return getResponse({body: {signedIn: false}});
		};
		try {
			await expect(new HubApiClient().pGetSession()).resolves.toEqual({signedIn: false});
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	it("carries the session CSRF token and a unique mutation key", async () => {
		const calls = [];
		const client = new HubApiClient({
			fnFetch: async (path, opts = {}) => {
				calls.push({path, opts});
				if (path === "/api/session") {
					return getResponse({
						body: {signedIn: true, account: {id: "a"}, csrfToken: "csrf-1"},
					});
				}
				return getResponse({status: 201, body: {campaign: {id: "c1"}}});
			},
		});

		await client.pGetSession();
		await client.pCreateCampaign({name: "Campaign", idempotencyKey: "stable-key"});

		expect(calls[1]).toEqual(expect.objectContaining({
			path: "/api/campaigns",
			opts: expect.objectContaining({
				method: "POST",
				credentials: "same-origin",
				headers: expect.objectContaining({
					"x-csrf-token": "csrf-1",
					"idempotency-key": "stable-key",
					"x-hub-protocol-version": "7",
				}),
			}),
		}));
	});

	it("adopts unlink session rotation CSRF before the next mutation", async () => {
		const calls = [];
		const client = new HubApiClient({
			fnFetch: async (path, opts = {}) => {
				calls.push({path, opts});
				if (path === "/api/session") {
					return getResponse({body: {signedIn: true, csrfToken: "csrf-old"}});
				}
				if (path.includes("/api/account/identities/")) {
					return getResponse({body: {
						ok: true,
						unlinkedIdentityId: "identity-1",
						csrfToken: "csrf-new",
						identities: [],
					}});
				}
				return getResponse({body: {ok: true, revokedSessionIds: []}});
			},
		});

		await client.pGetSession();
		await client.pUnlinkAccountIdentity({identityId: "identity-1", idempotencyKey: "unlink-1"});
		await client.pRevokeOtherSessions({idempotencyKey: "revoke-1"});

		expect(calls[1]).toEqual(expect.objectContaining({
			path: "/api/account/identities/identity-1",
			opts: expect.objectContaining({
				method: "DELETE",
				headers: expect.objectContaining({"x-csrf-token": "csrf-old"}),
			}),
		}));
		expect(calls[2].opts.headers["x-csrf-token"]).toBe("csrf-new");
	});

	it("pins cost-bearing peer proposals and reads source-owner status", async () => {
		const calls = [];
		const client = new HubApiClient({
			fnFetch: async (path, opts = {}) => {
				calls.push({path, opts});
				if (path === "/api/session") return getResponse({body: {signedIn: true, csrfToken: "csrf-1"}});
				if (path.endsWith("/outgoing-actions")) return getResponse({body: {actions: [{actionId: "action-1"}]}});
				return getResponse({status: 201, body: {operation: {operationId: "action-1"}}});
			},
		});
		await client.pGetSession();
		await client.pCreatePeerAction({
			campaignId: "campaign-1",
			contractVersion: 1,
			sourceCharacterId: "source-1",
			sourceEntity: {type: "spell", uid: "cure wounds|phb", version: "phb-2014-v1"},
			effectTemplateId: "spell.cure-wounds.heal",
			choice: {castLevel: 2},
			targetRef: "opaque-target",
			rulesVersionId: "rules-1",
			idempotencyKey: "peer-command-1",
		});
		await expect(client.pListCharacterOutgoingActions({
			campaignId: "campaign-1",
			characterId: "source-1",
		})).resolves.toEqual([{actionId: "action-1"}]);

		expect(JSON.parse(calls[1].opts.body)).toEqual({
			contractVersion: 1,
			commandId: "peer-command-1",
			sourceCharacterId: "source-1",
			sourceEntity: {type: "spell", uid: "cure wounds|phb", version: "phb-2014-v1"},
			effectTemplateId: "spell.cure-wounds.heal",
			choice: {castLevel: 2},
			targetRef: "opaque-target",
			rulesVersionId: "rules-1",
		});
		expect(calls[2].path).toBe("/api/campaigns/campaign-1/characters/source-1/outgoing-actions");
	});

	it("uses current protocol headers for multi-target proposal, invitation, finalization, and read routes", async () => {
		const calls = [];
		const client = new HubApiClient({
			fnFetch: async (path, opts = {}) => {
				calls.push({path, opts});
				if (path === "/api/session") return getResponse({body: {signedIn: true, csrfToken: "csrf-1"}});
				return getResponse({body: {operation: {operationId: "operation-1"}}});
			},
		});
		await client.pGetSession();
		await client.pCreateMultiTargetOperation({
			campaignId: "campaign-1",
			sourceCharacterId: "source-1",
			sourceEntity: {type: "ability", uid: "shared restoration|tst", version: "tst-v1"},
			effectTemplateId: "ability.shared-restoration.heal",
			choice: {amount: 4},
			targetRefs: ["target-a", "target-b"],
			rulesVersionId: "rules-1",
			idempotencyKey: "proposal-1",
		});
		await client.pRespondMultiTargetInvitation({
			campaignId: "campaign-1",
			operationId: "operation-1",
			invitationId: "invitation-1",
			decision: "approve",
			idempotencyKey: "response-1",
		});
		await client.pFinalizeMultiTargetOperation({
			campaignId: "campaign-1",
			operationId: "operation-1",
			selectedInvitationIds: ["invitation-1"],
			idempotencyKey: "finalization-1",
		});
		await client.pCancelMultiTargetOperation({
			campaignId: "campaign-1",
			operationId: "operation-2",
			idempotencyKey: "cancel-1",
		});
		await client.pListMultiTargetInbox({campaignId: "campaign-1", cursor: "cursor-1", limit: 25, mode: "recovery"});
		await client.pListMultiTargetOutgoing({campaignId: "campaign-1"});
		await client.pGetMultiTargetOperation({campaignId: "campaign-1", operationId: "operation-1"});

		expect(calls.slice(1).map(call => call.path)).toEqual([
			"/api/campaigns/campaign-1/multi-target-operations",
			"/api/campaigns/campaign-1/multi-target-operations/operation-1/invitations/invitation-1/respond",
			"/api/campaigns/campaign-1/multi-target-operations/operation-1/finalize",
			"/api/campaigns/campaign-1/multi-target-operations/operation-2/cancel",
			"/api/campaigns/campaign-1/multi-target-operations/inbox?limit=25&cursor=cursor-1&mode=recovery",
			"/api/campaigns/campaign-1/multi-target-operations/outgoing?limit=100",
			"/api/campaigns/campaign-1/multi-target-operations/operation-1",
		]);
		expect(JSON.parse(calls[1].opts.body)).toMatchObject({
			contractVersion: 1,
			commandId: "proposal-1",
			targetRefs: ["target-a", "target-b"],
		});
		for (const call of calls.slice(1, 5)) {
			expect(call.opts.headers["x-hub-protocol-version"]).toBe("7");
		}
	});

	it("lists campaign brew versions and removes the expected active bundle with a stable key", async () => {
		const calls = [];
		const client = new HubApiClient({
			fnFetch: async (path, opts = {}) => {
				calls.push({path, opts});
				if (path === "/api/session") return getResponse({body: {signedIn: true, csrfToken: "csrf-1"}});
				if (path.endsWith("/brew-versions")) return getResponse({body: {versions: [{id: "brew-1"}], canManage: true}});
				return getResponse({body: {brewBundle: null, deactivatedBrewBundleId: "brew-1", version: 1}});
			},
		});
		await client.pGetSession();
		await expect(client.pListBrewBundleVersions({campaignId: "campaign 1"})).resolves.toEqual({versions: [{id: "brew-1"}], canManage: true});
		await expect(client.pDeactivateBrewBundle({
			campaignId: "campaign 1",
			expectedBrewBundleVersionId: "brew-1",
			idempotencyKey: "remove-1",
		})).resolves.toEqual({brewBundle: null, deactivatedBrewBundleId: "brew-1", version: 1});

		expect(calls[1].path).toBe("/api/campaigns/campaign%201/brew-versions");
		expect(calls[1].opts.method || "GET").toBe("GET");
		expect(calls[2].path).toBe("/api/campaigns/campaign%201/brew-versions/deactivate");
		expect(calls[2].opts.method).toBe("POST");
		expect(JSON.parse(calls[2].opts.body)).toEqual({expectedBrewBundleVersionId: "brew-1"});
		expect(calls[2].opts.headers).toEqual(expect.objectContaining({"idempotency-key": "remove-1", "x-csrf-token": "csrf-1"}));
	});

	it("refuses a mutation before session bootstrap", async () => {
		const client = new HubApiClient({fnFetch: async () => getResponse()});
		await expect(client.pCreateCampaign({name: "Campaign"})).rejects.toEqual(expect.objectContaining({
			code: "CSRF_NOT_READY",
		}));
	});

	it("surfaces stable API error codes", async () => {
		const client = new HubApiClient({
			fnFetch: async () => getResponse({status: 404, body: {error: "CAMPAIGN_NOT_FOUND"}}),
		});
		await expect(client.pGetCampaign({campaignId: "missing"})).rejects.toEqual(expect.objectContaining({
			code: "CAMPAIGN_NOT_FOUND",
			status: 404,
		}));
	});

	it("keeps a transfer acceptance body immutable and requires a new key after a stale policy pin", async () => {
		const calls = [];
		let contextReads = 0;
		let resolveWrites = 0;
		const client = new HubApiClient({
			fnFetch: async (path, opts = {}) => {
				calls.push({path, opts});
				if (path === "/api/session") return getResponse({body: {signedIn: true, csrfToken: "csrf-1"}});
				if (path.endsWith("/context")) {
					contextReads++;
					return getResponse({body: {context: {rulesVersion: {id: `rules-${contextReads}`}}}});
				}
				if (path.endsWith("/resolve")) {
					resolveWrites++;
					if (resolveWrites === 1) return getResponse({status: 409, body: {error: "RULES_VERSION_STALE"}});
					return getResponse({body: {transfer: {id: "transfer-1", status: "committed"}}});
				}
				throw new Error(`Unexpected request: ${path}`);
			},
		});

		await client.pGetSession();

		await expect(client.pResolveTransfer({
			campaignId: "campaign-1",
			transferId: "transfer-1",
			decision: "accept",
			idempotencyKey: "accept-1",
		})).rejects.toEqual(expect.objectContaining({code: "RULES_VERSION_STALE"}));
		await expect(client.pResolveTransfer({
			campaignId: "campaign-1",
			transferId: "transfer-1",
			decision: "accept",
			idempotencyKey: "accept-2",
		})).resolves.toEqual({transfer: {id: "transfer-1", status: "committed"}});

		const resolveCalls = calls.filter(call => call.path.endsWith("/resolve"));
		expect(resolveCalls.map(call => JSON.parse(call.opts.body).rulesVersionId)).toEqual(["rules-1", "rules-2"]);
		expect(resolveCalls.map(call => call.opts.headers["idempotency-key"])).toEqual(["accept-1", "accept-2"]);
	});

	it("pins an atomic direct transfer proposal to the active rules version", async () => {
		const calls = [];
		const client = new HubApiClient({
			fnFetch: async (path, opts = {}) => {
				calls.push({path, opts});
				if (path === "/api/session") return getResponse({body: {signedIn: true, csrfToken: "csrf-1"}});
				return getResponse({status: 201, body: {transfer: {id: "transfer-1", status: "committed"}}});
			},
		});
		await client.pGetSession();
		await client.pProposeTransfer({
			campaignId: "campaign-1",
			sourceKind: "character",
			sourceId: "source-1",
			targetKind: "character",
			targetId: "target-1",
			payload: {items: [{entryId: "item-1", quantity: 1}], currency: {}},
			rulesVersionId: "rules-1",
			idempotencyKey: "transfer-1",
		});

		expect(JSON.parse(calls[1].opts.body)).toEqual({
			sourceKind: "character",
			sourceId: "source-1",
			targetKind: "character",
			targetId: "target-1",
			payload: {items: [{entryId: "item-1", quantity: 1}], currency: {}},
			rulesVersionId: "rules-1",
		});

		await client.pProposeTransfer({
			campaignId: "campaign-1",
			sourceKind: "party_inventory",
			sourceId: "party-1",
			targetKind: "character",
			targetId: "target-1",
			payload: {currency: {gp: 2}},
			rulesVersionId: "rules-2",
			intent: "withdraw",
			idempotencyKey: "withdraw-1",
		});
		expect(JSON.parse(calls[2].opts.body)).toEqual({
			sourceKind: "party_inventory",
			sourceId: "party-1",
			targetKind: "character",
			targetId: "target-1",
			payload: {currency: {gp: 2}},
			rulesVersionId: "rules-2",
			intent: "withdraw",
		});
	});

	it("normalizes browser fetch failures without leaking browser-specific messages", async () => {
		const original = new TypeError("Load failed");
		const client = new HubApiClient({
			fnFetch: async () => { throw original; },
		});

		await expect(client.pGetCampaign({campaignId: "campaign"})).rejects.toEqual(expect.objectContaining({
			code: "NETWORK_UNAVAILABLE",
			status: 0,
			cause: original,
		}));
	});

	it("rejects unreadable successful responses explicitly", async () => {
		const client = new HubApiClient({
			fnFetch: async () => ({
				ok: true,
				status: 200,
				async json () { throw new SyntaxError("not json"); },
			}),
		});

		await expect(client.pGetCampaign({campaignId: "campaign"})).rejects.toEqual(expect.objectContaining({
			code: "RESPONSE_INVALID",
			status: 200,
		}));
	});

	it("retains service status when an error response is unreadable", async () => {
		const client = new HubApiClient({
			fnFetch: async () => ({
				ok: false,
				status: 503,
				async json () { throw new SyntaxError("proxy response"); },
			}),
		});

		await expect(client.pGetCampaign({campaignId: "campaign"})).rejects.toEqual(expect.objectContaining({
			code: "REQUEST_FAILED",
			status: 503,
		}));
	});

	it("clears mutation state after logout", async () => {
		const client = new HubApiClient({
			fnFetch: async path => path === "/api/session"
				? getResponse({body: {signedIn: true, csrfToken: "csrf-1"}})
				: getResponse({body: {ok: true}}),
		});

		await client.pGetSession();
		await client.pLogout();

		await expect(client.pCreateCampaign({name: "Campaign"})).rejects.toBeInstanceOf(HubApiError);
	});

	it("starts and retries invite admission without authenticated mutation headers", async () => {
		const calls = [];
		const client = new HubApiClient({
			fnFetch: async (path, opts = {}) => {
				calls.push({path, opts});
				return getResponse({body: {authorizationUrl: "https://provider.example", retryToken: "r".repeat(32)}});
			},
		});
		await client.pCreateInviteAdmission({token: "t".repeat(32), provider: "github", returnTo: "/hub.html"});
		await client.pRetryInviteAdmission({retryToken: "r".repeat(32), provider: "github", returnTo: "/hub.html"});
		expect(calls.map(call => call.path)).toEqual([
			"/api/auth/invite-contexts",
			"/api/auth/invite-contexts/retry",
		]);
		for (const call of calls) {
			expect(call.opts.method).toBe("POST");
			expect(call.opts.headers["x-hub-protocol-version"]).toBe("7");
			expect(call.opts.headers).not.toHaveProperty("x-csrf-token");
			expect(call.opts.headers).not.toHaveProperty("idempotency-key");
		}
	});

	it("uses the lifecycle administration routes and mutation headers", async () => {
		const calls = [];
		const client = new HubApiClient({
			fnFetch: async (path, opts = {}) => {
				calls.push({path, opts});
				if (path === "/api/session") return getResponse({body: {signedIn: true, csrfToken: "csrf-1"}});
				if (path === "/api/account/sessions") return getResponse({body: {sessions: []}});
				if (path.endsWith("/invites") && opts.method === "GET") return getResponse({body: {invites: []}});
				return getResponse({body: {ok: true}});
			},
		});
		await client.pGetSession();
		await client.pListSessions();
		await client.pRevokeOtherSessions({idempotencyKey: "sessions"});
		await client.pListInvites({campaignId: "campaign"});
		await client.pRevokeInvite({campaignId: "campaign", inviteId: "invite", idempotencyKey: "invite"});
		await client.pChangeMemberRole({campaignId: "campaign", membershipId: "membership", role: "spectator", idempotencyKey: "role"});
		await client.pRemoveMember({campaignId: "campaign", membershipId: "membership", idempotencyKey: "remove"});
		await client.pRequestAccountDeletion({idempotencyKey: "delete"});
		expect(calls.map(call => [call.path, call.opts.method || "GET"])).toEqual(expect.arrayContaining([
			["/api/account/sessions", "GET"],
			["/api/account/sessions/revoke-others", "POST"],
			["/api/campaigns/campaign/invites", "GET"],
			["/api/campaigns/campaign/invites/invite/revoke", "POST"],
			["/api/campaigns/campaign/members/membership", "PATCH"],
			["/api/campaigns/campaign/members/membership", "DELETE"],
			["/api/account/deletion/request", "POST"],
		]));
		expect(calls.find(call => call.path === "/api/account/deletion/request").opts.headers["idempotency-key"]).toBe("delete");
	});

	it("uses provider reauthentication and operator entitlement routes", async () => {
		const calls = [];
		const client = new HubApiClient({
			fnFetch: async (path, opts = {}) => {
				calls.push({path, opts});
				if (path === "/api/session") return getResponse({body: {signedIn: true, csrfToken: "csrf-1"}});
				if (path === "/api/operator/accounts") return getResponse({body: {accounts: []}});
				return getResponse({body: {authorizationUrl: "https://provider.example/authorize"}});
			},
		});
		await client.pGetSession();
		await client.pStartReauthentication({provider: "github"});
		await client.pListOperatorAccounts();
		await client.pGrantAccountEntitlement({accountId: "account", entitlement: "campaign:create", idempotencyKey: "grant"});
		await client.pRevokeAccountEntitlement({accountId: "account", entitlement: "campaign:create", idempotencyKey: "revoke"});
		expect(calls.map(call => [call.path, call.opts.method || "GET"])).toEqual([
			["/api/session", "GET"],
			["/api/account/reauthentication/github", "POST"],
			["/api/operator/accounts", "GET"],
			["/api/operator/accounts/account/entitlements/campaign%3Acreate/grant", "POST"],
			["/api/operator/accounts/account/entitlements/campaign%3Acreate/revoke", "POST"],
		]);
		expect(calls[1].opts.body).toBe(JSON.stringify({returnTo: "/hub.html"}));
		expect(calls[3].opts.headers["idempotency-key"]).toBe("grant");
		expect(calls[4].opts.headers["idempotency-key"]).toBe("revoke");
	});

	it("uses compact compatibility and current-session lease release routes", async () => {
		const calls = [];
		const client = new HubApiClient({
			fnFetch: async (path, opts = {}) => {
				calls.push({path, opts});
				if (path === "/api/session") return getResponse({body: {signedIn: true, csrfToken: "csrf-1"}});
				if (path.endsWith("/compatibility")) return getResponse({body: {compatibility: {campaignId: "campaign"}}});
				return getResponse({body: {released: true}});
			},
		});
		await client.pGetSession();

		await expect(client.pGetCampaignCompatibility({campaignId: "campaign"}))
			.resolves.toEqual({campaignId: "campaign"});
		await expect(client.pReleaseCharacterLease({
			characterId: "character",
			leaseEpoch: 7,
			expiresAt: "2030-01-01T00:00:00.000Z",
		}))
			.resolves.toEqual({released: true});
		expect(calls.map(call => [call.path, call.opts.method || "GET"])).toEqual([
			["/api/session", "GET"],
			["/api/campaigns/campaign/compatibility", "GET"],
			["/api/characters/character/lease/release", "POST"],
		]);
		expect(JSON.parse(calls.at(-1).opts.body)).toEqual({
			leaseEpoch: 7,
			expiresAt: "2030-01-01T00:00:00.000Z",
		});
	});

	it("uses an exclusive backward activity cursor and forwards closed spell activity", async () => {
		const calls = [];
		const client = new HubApiClient({
			fnFetch: async (path, opts = {}) => {
				calls.push({path, opts});
				if (path === "/api/session") return getResponse({body: {signedIn: true, csrfToken: "csrf-1"}});
				if (path.includes("/events?")) return getResponse({body: {events: [], history: {scannedBackThroughSequence: 20, hasMore: true}}});
				return getResponse({body: {character: {id: "character", revision: 2, data: {}}}});
			},
		});
		await client.pGetSession();
		await client.pListEventPage({campaignId: "campaign", beforeSequence: 40, limit: 8});
		const activity = {
			type: "spell.used",
			spellName: "Fireball",
			spellSource: "PHB",
			spellLevel: 3,
			slotLevel: 5,
			mode: "spell_slot",
		};
		await client.pPatchCharacter({
			characterId: "character",
			baseRevision: 1,
			leaseEpoch: 2,
			patches: [],
			activity,
			idempotencyKey: "cast",
		});

		expect(calls[1].path).toBe("/api/campaigns/campaign/events?beforeSequence=40&limit=8");
		expect(JSON.parse(calls[2].opts.body)).toEqual({
			baseRevision: 1,
			leaseEpoch: 2,
			patches: [],
			activity,
		});
		await expect(client.pListEventPage({
			campaignId: "campaign",
			afterSequence: 1,
			beforeSequence: 40,
		})).rejects.toThrow(/one event cursor/i);
	});

	it("sends one idempotent item-award batch", async () => {
		const calls = [];
		const client = new HubApiClient({
			fnFetch: async (path, opts = {}) => {
				calls.push({path, opts});
				if (path === "/api/session") return getResponse({body: {signedIn: true, csrfToken: "csrf-1"}});
				return getResponse({body: {awardId: "award-1", targets: []}});
			},
		});
		await client.pGetSession();
		await client.pAwardItems({
			campaignId: "campaign",
			source: {kind: "catalog", item: {name: "Rope", source: "PHB", weight: 10}},
			targetCharacterIds: ["character-1", "character-2"],
			quantity: 2,
			note: "For the climb",
			idempotencyKey: "award-key",
		});

		expect(calls[1]).toEqual(expect.objectContaining({
			path: "/api/campaigns/campaign/item-awards",
			opts: expect.objectContaining({
				method: "POST",
				body: JSON.stringify({
					source: {kind: "catalog", item: {name: "Rope", source: "PHB", weight: 10}},
					targetCharacterIds: ["character-1", "character-2"],
					quantity: 2,
					note: "For the climb",
				}),
				headers: expect.objectContaining({"idempotency-key": "award-key"}),
			}),
		}));
	});

	it("sends the authoritative party-stash destination without character targets", async () => {
		const calls = [];
		const client = new HubApiClient({
			fnFetch: async (path, opts = {}) => {
				calls.push({path, opts});
				if (path === "/api/session") return getResponse({body: {signedIn: true, csrfToken: "csrf-1"}});
				return getResponse({body: {awardId: "award-stash", target: {kind: "party_inventory"}, targets: []}});
			},
		});
		await client.pGetSession();
		await client.pAwardItems({
			campaignId: "campaign",
			source: {kind: "catalog", item: {name: "Torch", source: "PHB"}},
			target: {kind: "party_inventory"},
			quantity: 3,
			idempotencyKey: "award-stash-key",
		});

		expect(JSON.parse(calls[1].opts.body)).toEqual({
			source: {kind: "catalog", item: {name: "Torch", source: "PHB"}},
			target: {kind: "party_inventory"},
			quantity: 3,
			note: null,
		});
	});
});

describe("hub API client session-end fence", () => {
	function createSessionFetch ({logoutStatus = 200} = {}) {
		const events = [];
		const fnFetch = (path, opts = {}) => {
			const method = opts.method || "GET";
			events.push(`fetch ${method} ${path}`);
			if (path === "/api/session") return Promise.resolve(getResponse({body: {signedIn: true, csrfToken: "csrf-1"}}));
			if (path === "/api/logout") {
				return Promise.resolve(getResponse({status: logoutStatus, body: logoutStatus === 200 ? {ok: true} : {error: "SERVICE_UNAVAILABLE"}}));
			}
			if (path === "/api/account/identities") return Promise.resolve(getResponse({body: {identities: []}}));
			if (path === "/api/campaigns") return Promise.resolve(getResponse({status: 201, body: {campaign: {id: "c1"}}}));
			// Account sessions stay in flight until cancelled, like a read the BFF has not answered yet.
			return new Promise((resolve, reject) => {
				opts.signal?.addEventListener("abort", () => {
					events.push(`abort ${path}`);
					reject(new DOMException("The operation was aborted.", "AbortError"));
				}, {once: true});
			});
		};
		return {events, fnFetch};
	}

	const originalAny = AbortSignal.any;
	afterEach(() => { AbortSignal.any = originalAny; });

	it.each([
		["native AbortSignal.any", true],
		["manual signal linking", false],
	])("cancels in-flight reads before the logout request leaves and refuses new ones (%s)", async (_label, hasAny) => {
		if (!hasAny) AbortSignal.any = undefined;
		const {events, fnFetch} = createSessionFetch();
		const client = new HubApiClient({fnFetch});
		await client.pGetSession();
		const pSessions = client.pListSessions();
		const sessionsOutcome = pSessions.then(() => null, error => error);

		await expect(client.pLogout()).resolves.toEqual({ok: true});

		expect(events).toEqual([
			"fetch GET /api/session",
			"fetch GET /api/account/sessions",
			"abort /api/account/sessions",
			"fetch POST /api/logout",
		]);
		expect(await sessionsOutcome).toEqual(expect.objectContaining({code: "REQUEST_ABORTED", status: 0}));
		await expect(client.pListAccountIdentities()).rejects.toEqual(expect.objectContaining({code: "REQUEST_ABORTED"}));
		expect(events).toHaveLength(4);
	});

	it("keeps caller cancellation independent of the session fence", async () => {
		AbortSignal.any = undefined;
		const {events, fnFetch} = createSessionFetch();
		const client = new HubApiClient({fnFetch});
		const caller = new AbortController();
		const pRead = client._pRequest("/api/account/sessions", {signal: caller.signal});
		caller.abort();
		await expect(pRead).rejects.toEqual(expect.objectContaining({code: "REQUEST_ABORTED"}));
		await expect(client.pListAccountIdentities()).resolves.toEqual([]);
		expect(events).toEqual([
			"fetch GET /api/account/sessions",
			"abort /api/account/sessions",
			"fetch GET /api/account/identities",
		]);
	});

	it("reopens the fence when the logout request fails so the signed-in page keeps working", async () => {
		const {events, fnFetch} = createSessionFetch({logoutStatus: 503});
		const client = new HubApiClient({fnFetch});
		await client.pGetSession();

		await expect(client.pLogout()).rejects.toEqual(expect.objectContaining({code: "SERVICE_UNAVAILABLE", status: 503}));

		await expect(client.pListAccountIdentities()).resolves.toEqual([]);
		expect(events).toEqual([
			"fetch GET /api/session",
			"fetch POST /api/logout",
			"fetch GET /api/account/identities",
		]);
		await expect(client.pCreateCampaign({name: "Still signed in", idempotencyKey: "key"})).resolves.toBeDefined();
	});

	it("fences every client in the document, not only the one that signs out", async () => {
		const {events, fnFetch} = createSessionFetch();
		const signingOut = new HubApiClient({fnFetch});
		// An independent client, like the site context's or a repository's default-constructed one.
		const other = new HubApiClient({fnFetch});
		await signingOut.pGetSession();
		const otherOutcome = other.pListSessions().then(() => null, error => error);

		await expect(signingOut.pLogout()).resolves.toEqual({ok: true});

		expect(events).toEqual([
			"fetch GET /api/session",
			"fetch GET /api/account/sessions",
			"abort /api/account/sessions",
			"fetch POST /api/logout",
		]);
		expect(await otherOutcome).toEqual(expect.objectContaining({code: "REQUEST_ABORTED", status: 0}));
		expect(other.isSessionEnding).toBe(true);
		await expect(other.pListAccountIdentities()).rejects.toEqual(expect.objectContaining({code: "REQUEST_ABORTED"}));
		expect(events).toHaveLength(4);
	});

	it("reopens every client in the document when the logout request fails", async () => {
		const {events, fnFetch} = createSessionFetch({logoutStatus: 503});
		const signingOut = new HubApiClient({fnFetch});
		const other = new HubApiClient({fnFetch});
		await signingOut.pGetSession();
		const otherOutcome = other.pListSessions().then(() => null, error => error);

		await expect(signingOut.pLogout()).rejects.toEqual(expect.objectContaining({code: "SERVICE_UNAVAILABLE", status: 503}));

		expect(await otherOutcome).toEqual(expect.objectContaining({code: "REQUEST_ABORTED"}));
		expect(other.isSessionEnding).toBe(false);
		await expect(other.pListAccountIdentities()).resolves.toEqual([]);
		expect(events).toEqual([
			"fetch GET /api/session",
			"fetch GET /api/account/sessions",
			"abort /api/account/sessions",
			"fetch POST /api/logout",
			"fetch GET /api/account/identities",
		]);
	});
});

describe("hub sign-out lifecycle", () => {
	const {HubSessionEndFence, HubSignOutLifecycle} = HubApiModule;

	function createStorage () {
		const items = new Map();
		return {
			items,
			getItem: key => (items.has(key) ? items.get(key) : null),
			setItem: (key, value) => items.set(key, String(value)),
			removeItem: key => items.delete(key),
		};
	}

	function createSignOut ({now = 1_000} = {}) {
		const fence = new HubSessionEndFence();
		const storage = createStorage();
		const clock = {now};
		const reloads = [];
		const signOut = new HubSignOutLifecycle({
			fence,
			storage,
			fnReload: () => reloads.push(clock.now),
			fnNow: () => clock.now,
		});
		return {fence, storage, clock, reloads, signOut};
	}

	const pending = () => {
		let resolve;
		const promise = new Promise(res => { resolve = res; });
		return {promise, resolve};
	};
	const serviceUnavailable = () => new HubApiError({code: "SERVICE_UNAVAILABLE", status: 503});

	it("reloads a page restored from the back/forward cache after a successful sign-out", () => {
		const {fence, reloads, signOut} = createSignOut();
		expect(signOut.handlePageShow({persisted: true})).toBe(false);
		expect(signOut.begin()).toBe(true);
		// Logout succeeded and the page navigated away: the fence stays raised and the flag set.
		expect(fence.isEnding).toBe(true);
		const conceal = [];
		signOut.handlePageHide({persisted: true}, {fnConceal: () => conceal.push("conceal")});
		expect(conceal).toEqual(["conceal"]);

		expect(signOut.handlePageShow({persisted: false})).toBe(false);
		expect(reloads).toEqual([]);
		expect(signOut.handlePageShow({persisted: true})).toBe(true);
		expect(reloads).toHaveLength(1);
	});

	it("leaves back/forward cache restores alone when this document never signed out", () => {
		const {reloads, signOut} = createSignOut();
		const conceal = [];
		signOut.handlePageHide({persisted: true}, {fnConceal: () => conceal.push("conceal")});
		expect(signOut.handlePageShow({persisted: true})).toBe(false);
		expect(conceal).toEqual([]);
		expect(reloads).toEqual([]);
	});

	it("suppresses only its own cancellations, and ignores a repeated click while signing out", () => {
		const {signOut} = createSignOut();
		const aborted = new HubApiError({code: "REQUEST_ABORTED", status: 0});
		expect(signOut.isCancellation(aborted)).toBe(false);
		expect(signOut.begin()).toBe(true);
		expect(signOut.begin()).toBe(false);
		expect(signOut.isCancellation(aborted)).toBe(true);
		expect(signOut.isCancellation(serviceUnavailable())).toBe(false);
	});

	it("resumes in place when logout fails after startup finished", async () => {
		const {fence, reloads, storage, signOut} = createSignOut();
		await signOut.pTrackStartup(Promise.resolve("ready"));
		signOut.begin();

		expect(signOut.fail({error: serviceUnavailable(), message: "Try again."})).toBe("resume");

		expect(fence.isEnding).toBe(false);
		expect(signOut.isSigningOut).toBe(false);
		expect(signOut.isCancellation(new HubApiError({code: "REQUEST_ABORTED", status: 0}))).toBe(false);
		expect(reloads).toEqual([]);
		expect(storage.items.size).toBe(0);
	});

	it("reloads with the failure message when a failed logout had interrupted startup", async () => {
		const {fence, reloads, signOut, clock} = createSignOut();
		const startup = pending();
		const tracked = signOut.pTrackStartup(startup.promise);
		signOut.begin();
		expect(signOut.isStartupIncomplete).toBe(true);
		startup.resolve();
		await tracked;

		expect(signOut.fail({error: serviceUnavailable(), message: "The campaign service is temporarily unavailable."})).toBe("reload");

		expect(fence.isEnding).toBe(false);
		expect(reloads).toHaveLength(1);
		// The reloaded document reads the message once.
		clock.now += 2_000;
		expect(signOut.consumeFailureMessage()).toBe("The campaign service is temporarily unavailable.");
		expect(signOut.consumeFailureMessage()).toBeNull();
	});

	it("does not reload an incomplete page when logout could not reach the Hub", () => {
		const {fence, reloads, storage, signOut} = createSignOut();
		void signOut.pTrackStartup(pending().promise);
		signOut.begin();

		const offline = new HubApiError({code: "NETWORK_UNAVAILABLE", status: 0});
		expect(signOut.fail({error: offline, message: "Offline."})).toBe("reload-required");

		expect(fence.isEnding).toBe(false);
		expect(reloads).toEqual([]);
		expect(storage.items.size).toBe(0);
		// Startup reads the sign-out cancelled stay expected on the page that offers the reload.
		expect(signOut.isCancellation(new HubApiError({code: "REQUEST_ABORTED", status: 0}))).toBe(true);
		// A later sign-out attempt still knows startup never finished.
		signOut.begin();
		expect(signOut.fail({error: serviceUnavailable(), message: "Unavailable."})).toBe("reload");
		expect(reloads).toHaveLength(1);
	});

	it("drops a stale or malformed carried failure message", () => {
		const {storage, signOut, clock} = createSignOut();
		storage.setItem(HubSignOutLifecycle.FAILURE_STORAGE_KEY, JSON.stringify({message: "Old.", at: clock.now - 120_000}));
		expect(signOut.consumeFailureMessage()).toBeNull();
		expect(storage.items.size).toBe(0);
		storage.setItem(HubSignOutLifecycle.FAILURE_STORAGE_KEY, "{not json");
		expect(signOut.consumeFailureMessage()).toBeNull();
		expect(storage.items.size).toBe(0);
	});
});

describe("hub API client page teardown", () => {
	const {HubPageLifecycle, isTransportFailure, reportUnlessPageTeardown} = HubApiModule;

	function getLifecycle () {
		const target = new EventTarget();
		return {target, lifecycle: new HubPageLifecycle({target})};
	}

	function getClient (lifecycle, error = new TypeError("Failed to fetch")) {
		return new HubApiClient({fnFetch: async () => { throw error; }, pageLifecycle: lifecycle});
	}

	async function pGetSessionError (client) {
		try {
			await client.pGetSession();
		} catch (error) {
			return error;
		}
		throw new Error("Expected the session read to fail");
	}

	function dispatchPageShow (target, {persisted}) {
		const event = new Event("pageshow");
		Object.defineProperty(event, "persisted", {value: persisted});
		target.dispatchEvent(event);
	}

	it("marks a transport failure raised after pagehide as page teardown", async () => {
		const {target, lifecycle} = getLifecycle();
		target.dispatchEvent(new Event("pagehide"));
		const error = await pGetSessionError(getClient(lifecycle));
		expect(error).toBeInstanceOf(HubApiError);
		expect(error.code).toBe("NETWORK_UNAVAILABLE");
		expect(error.isPageTeardown).toBe(true);
	});

	it("keeps a cancellation raised during an accepted beforeunload as REQUEST_ABORTED and teardown", async () => {
		const {target, lifecycle} = getLifecycle();
		target.dispatchEvent(new Event("beforeunload", {cancelable: true}));
		const abortError = new DOMException("The operation was aborted.", "AbortError");
		const error = await pGetSessionError(getClient(lifecycle, abortError));
		expect(error.code).toBe("REQUEST_ABORTED");
		expect(error.isPageTeardown).toBe(true);
	});

	it("does not mark failures without a teardown signal, after a cancelled beforeunload, or after a bfcache restore", async () => {
		const quiet = getLifecycle();
		expect((await pGetSessionError(getClient(quiet.lifecycle))).isPageTeardown).toBe(false);

		const cancelled = getLifecycle();
		cancelled.target.addEventListener("beforeunload", event => event.preventDefault());
		cancelled.target.dispatchEvent(new Event("beforeunload", {cancelable: true}));
		expect(cancelled.lifecycle.isTearingDown()).toBe(false);
		expect((await pGetSessionError(getClient(cancelled.lifecycle))).isPageTeardown).toBe(false);

		const restored = getLifecycle();
		restored.target.dispatchEvent(new Event("pagehide"));
		expect(restored.lifecycle.isTearingDown()).toBe(true);
		dispatchPageShow(restored.target, {persisted: true});
		expect(restored.lifecycle.isTearingDown()).toBe(false);
		expect((await pGetSessionError(getClient(restored.lifecycle))).isPageTeardown).toBe(false);
	});

	it("expires an accepted beforeunload that never led to pagehide", () => {
		const target = new EventTarget();
		let now = 1_000;
		const lifecycle = new HubPageLifecycle({target, fnNow: () => now, beforeUnloadWindowMs: 5_000});
		target.dispatchEvent(new Event("beforeunload", {cancelable: true}));
		expect(lifecycle.isTearingDown()).toBe(true);
		now += 5_001;
		expect(lifecycle.isTearingDown()).toBe(false);
	});

	it("never marks a server rejection as page teardown", async () => {
		const {target, lifecycle} = getLifecycle();
		target.dispatchEvent(new Event("pagehide"));
		const client = new HubApiClient({
			fnFetch: async () => getResponse({status: 500, body: {error: {code: "INTERNAL_ERROR"}}}),
			pageLifecycle: lifecycle,
		});
		const error = await pGetSessionError(client);
		expect(error.status).toBe(500);
		expect(error.isPageTeardown).toBe(false);
		expect(isTransportFailure(error)).toBe(false);
	});

	it("classifies transport failures through the cause chain", () => {
		expect(isTransportFailure(new HubApiError({code: "NETWORK_UNAVAILABLE", status: 0}))).toBe(true);
		expect(isTransportFailure(new HubApiError({code: "REQUEST_ABORTED", status: 0}))).toBe(true);
		expect(isTransportFailure(new TypeError("Failed to fetch"))).toBe(true);
		expect(isTransportFailure(new DOMException("aborted", "AbortError"))).toBe(true);
		expect(isTransportFailure(new Error("Init failed", {cause: new HubApiError({code: "NETWORK_UNAVAILABLE", status: 0})}))).toBe(true);
		expect(isTransportFailure(new TypeError("Cannot read properties of undefined"))).toBe(false);
		expect(isTransportFailure(new HubApiError({code: "AUTH_REQUIRED", status: 401}))).toBe(false);
		expect(isTransportFailure(null)).toBe(false);
	});

	describe("reportUnlessPageTeardown", () => {
		function getTimers () {
			const pending = [];
			return {
				pending,
				fnSetTimeout: (fn, ms) => { pending.push({fn, ms}); return pending.length; },
				flush: () => pending.splice(0).forEach(({fn}) => fn()),
			};
		}

		it("reports a non-transport error immediately", () => {
			const {lifecycle} = getLifecycle();
			const timers = getTimers();
			const reports = [];
			const error = new TypeError("Cannot read properties of undefined");
			reportUnlessPageTeardown(error, e => reports.push(e), {pageLifecycle: lifecycle, fnSetTimeout: timers.fnSetTimeout});
			expect(reports).toEqual([error]);
			expect(timers.pending).toEqual([]);
		});

		it("reports a transport failure once the page is still alive after the grace delay", () => {
			const {lifecycle} = getLifecycle();
			const timers = getTimers();
			const reports = [];
			const error = new HubApiError({code: "NETWORK_UNAVAILABLE", status: 0});
			reportUnlessPageTeardown(error, e => reports.push(e), {pageLifecycle: lifecycle, fnSetTimeout: timers.fnSetTimeout, delayMs: 250});
			expect(reports).toEqual([]);
			expect(timers.pending.map(({ms}) => ms)).toEqual([250]);
			timers.flush();
			expect(reports).toEqual([error]);
		});

		it("drops a transport failure when the page starts tearing down before the grace delay ends", () => {
			const {target, lifecycle} = getLifecycle();
			const timers = getTimers();
			const reports = [];
			reportUnlessPageTeardown(new TypeError("Failed to fetch"), e => reports.push(e), {pageLifecycle: lifecycle, fnSetTimeout: timers.fnSetTimeout});
			target.dispatchEvent(new Event("pagehide"));
			timers.flush();
			expect(reports).toEqual([]);
		});

		it("drops an error already flagged as page teardown without scheduling a report", () => {
			const {lifecycle} = getLifecycle();
			const timers = getTimers();
			const reports = [];
			const error = new HubApiError({code: "NETWORK_UNAVAILABLE", status: 0, isPageTeardown: true});
			reportUnlessPageTeardown(error, e => reports.push(e), {pageLifecycle: lifecycle, fnSetTimeout: timers.fnSetTimeout});
			expect(reports).toEqual([]);
			expect(timers.pending).toEqual([]);
		});
	});
});
