import {createHubApp} from "../../../server/src/app.js";
import {MemoryHubStore} from "../../../server/src/memory-hub-store.js";
import {createSemanticOperationRegistry} from "../../../server/src/semantic-operation-registry.js";
import {HubRealtime} from "../../../server/src/realtime.js";
import {EventEmitter} from "node:events";

const ORIGIN = "https://tools.example";
const IDENTITIES = {
	dm: {provider: "github", providerSubject: "semantic-dm", login: "semantic-dm", displayName: "DM"},
	coDm: {provider: "github", providerSubject: "semantic-codm", login: "semantic-codm", displayName: "Co-DM"},
	source: {provider: "github", providerSubject: "semantic-source", login: "semantic-source", displayName: "Source"},
	target: {provider: "github", providerSubject: "semantic-target", login: "semantic-target", displayName: "Target"},
};
const SOURCE_ENTITY = {type: "ability", uid: "test blessing|phb", version: "test-v1"};
const EFFECT_TEMPLATE_ID = "test.blessing.heal";

function getTestTemplate ({cost = "none"} = {}) {
	return {
		sourceEntity: SOURCE_ENTITY,
		effectTemplateId: EFFECT_TEMPLATE_ID,
		cost,
		display: {label: "Test Blessing"},
		normalizeChoice: choice => {
			if (
				!choice
				|| Object.keys(choice).some(key => key !== "amount")
				|| !Number.isInteger(choice.amount)
				|| choice.amount < 1
				|| choice.amount > 10
			) throw new Error("Invalid trusted test template choice.");
			return {amount: choice.amount};
		},
		deriveOperation: ({choice}) => ({kind: "hp.heal", arguments: {amount: choice.amount}}),
	};
}

class MemoryRealtimeSocket extends EventEmitter {
	readyState = 1;
	sent = [];
	closed = [];
	send (message) { this.sent.push(JSON.parse(message)); }
	close (code, reason) {
		this.closed.push({code, reason});
		this.readyState = 3;
		this.emit("close", {code, reason});
	}
}

function cookie (response, name) {
	return (response.cookies || []).find(it => it.name === name)?.value;
}

describe("semantic character operations", () => {
	let app;
	let store;
	let identity;
	let now;
	let keyIndex;

	beforeEach(async () => {
		now = new Date("2026-01-01T00:00:00.000Z");
		keyIndex = 0;
		identity = IDENTITIES.dm;
		store = new MemoryHubStore({
			fnNow: () => new Date(now),
			semanticOperationRegistry: createSemanticOperationRegistry({templates: [getTestTemplate()]}),
		});
		for (const current of Object.values(IDENTITIES)) {
			await store.pUpsertOAuthAccount(current);
		}
		app = await createHubApp({
			store,
			oauthProvider: {
				getAuthorizationUrl: ({state}) => `https://example.invalid/?state=${state}`,
				pExchangeCode: async () => identity,
			},
			config: {
				appOrigin: ORIGIN,
				cookieSecret: "x".repeat(32),
				csrfSecret: "y".repeat(32),
			},
		});
	});

	afterEach(async () => app.close());

	async function signIn (who) {
		identity = who;
		const start = await app.inject({method: "GET", url: "/auth/github/start"});
		const state = new URL(start.headers.location).searchParams.get("state");
		const callback = await app.inject({
			method: "GET",
			url: `/auth/github/callback?code=x&state=${state}`,
			headers: {cookie: `__Host-hub_oauth=${cookie(start, "__Host-hub_oauth")}`},
		});
		const sessionCookie = `__Host-hub_session=${cookie(callback, "__Host-hub_session")}`;
		const session = (await app.inject({method: "GET", url: "/api/session", headers: {cookie: sessionCookie}})).json();
		return {...session, cookie: sessionCookie};
	}

	function getActiveMemorySessionId (accountId) {
		const sessions = [...store._sessions.values()].filter(session =>
			session.accountId === accountId
			&& !session.revokedAt
			&& new Date(session.expiresAt) > now,
		);
		if (sessions.length !== 1) throw new Error(`Expected exactly one active fixture session for account "${accountId}".`);
		return sessions[0].id;
	}

	function mutationHeaders (session, idempotencyKey = `semantic-${++keyIndex}`) {
		return {
			cookie: session.cookie,
			origin: ORIGIN,
			"x-csrf-token": session.csrfToken,
			"x-hub-protocol-version": "3",
			"idempotency-key": idempotencyKey,
		};
	}

	function semanticHeaders (session, commandId, protocolVersion = "3") {
		return {...mutationHeaders(session, commandId), "x-hub-protocol-version": protocolVersion};
	}

	function readHeaders (session, protocolVersion = "3") {
		return {cookie: session.cookie, "x-hub-protocol-version": protocolVersion};
	}

	// A level-1 fighter with Constitution 10 whose stored maximum is the Sheet-derived one, so curated effect groups,
	// which rebuild Sheet modifiers, do not re-derive it.
	const DERIVED_TARGET_DATA = {
		classes: [{name: "Fighter", source: "PHB", level: 1}],
		hp: {current: 5, max: 10, temp: 0},
	};

	async function setup ({targetData = {}} = {}) {
		const dm = await signIn(IDENTITIES.dm);
		const campaign = (await app.inject({
			method: "POST",
			url: "/api/campaigns",
			headers: mutationHeaders(dm),
			payload: {name: "Semantic operations"},
		})).json().campaign;
		const members = {};
		for (const [key, role] of [["coDm", "co_dm"], ["source", "player"], ["target", "player"]]) {
			const invite = (await app.inject({
				method: "POST",
				url: `/api/campaigns/${campaign.id}/invites`,
				headers: mutationHeaders(dm),
				payload: {role},
			})).json();
			const session = await signIn(IDENTITIES[key]);
			const redeemed = (await app.inject({
				method: "POST",
				url: "/api/invites/redeem",
				headers: mutationHeaders(session),
				payload: {token: invite.token},
			})).json();
			members[key] = {session, membership: redeemed.membership};
		}
		const characters = {};
		for (const key of ["source", "target"]) {
			characters[key] = (await app.inject({
				method: "POST",
				url: "/api/characters",
				headers: mutationHeaders(members[key].session),
				payload: {
					clientImportId: `semantic-${key}`,
					campaignId: campaign.id,
					schemaVersion: 1,
					data: {
						name: key === "source" ? "Aster" : "Bryn",
						hp: {current: key === "source" ? 14 : 5, max: 20, temp: 0},
						conditions: [],
						features: key === "source" ? [{name: "Test Blessing", source: "PHB"}] : [],
						spellcasting: {spellSlots: {1: {current: 2, max: 2}}},
						...(key === "target" ? targetData : {}),
					},
				},
			})).json().character;
		}
		return {campaign, dm, ...members, characters};
	}

	function getDirectBody ({commandId, targetCharacterId, amount = 3, kind = "hp.damage"}) {
		return {
			commandId,
			targetCharacterId,
			operation: {kind, version: 1, arguments: {amount}},
		};
	}

	function getProposalBody ({commandId, sourceCharacterId, targetRef, amount = 4}) {
		return {
			commandId,
			sourceCharacterId,
			sourceEntity: SOURCE_ENTITY,
			effectTemplateId: EFFECT_TEMPLATE_ID,
			choice: {amount},
			targetRef,
		};
	}

	it("rechecks current Memory store authorization before publishing named modifiers", async () => {
		const {campaign, dm, coDm, characters} = await setup();
		const event = {
			campaignId: campaign.id,
			aggregateId: characters.target.id,
			type: "character.operation.applied",
			payload: {operation: {version: 2, kind: "named_modifier.add"}},
		};
		let publishedRole = null;
		const fnPublish = ({role}) => { publishedRole = role; };

		expect(store.pRunNamedModifierEventWhileAuthorized({
			event,
			accountId: coDm.session.account.id,
			sessionId: getActiveMemorySessionId(coDm.session.account.id),
			fnPublish,
		})).toMatchObject({isSessionActive: true, hasMembership: true, isAuthorized: true, role: "co_dm"});
		expect(publishedRole).toBe("co_dm");

		await store.pChangeMemberRole({
			accountId: dm.account.id,
			campaignId: campaign.id,
			membershipId: coDm.membership.id,
			role: "player",
			idempotencyKey: `role-${crypto.randomUUID()}`,
		});
		publishedRole = null;
		expect(store.pRunNamedModifierEventWhileAuthorized({
			event,
			accountId: coDm.session.account.id,
			sessionId: getActiveMemorySessionId(coDm.session.account.id),
			fnPublish,
		})).toMatchObject({isSessionActive: true, hasMembership: true, isAuthorized: false, role: "player"});
		expect(publishedRole).toBeNull();
	});

	it("refuses a heal against a document with no usable maximum, atomically", async () => {
		const {campaign, dm, characters} = await setup();
		// Reproduces a save written before the hit point maximum was first recalculated: the
		// sheet showed a healthy maximum while the stored document claimed zero. Clamping to it
		// would have set the character to 0 hit points.
		const stored = store._characters.get(characters.target.id);
		stored.data.hp = {current: 5, max: 0, temp: 0};
		const revisionBefore = stored.revision;
		const commandId = crypto.randomUUID();

		const response = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: semanticHeaders(dm, commandId),
			payload: getDirectBody({
				commandId,
				targetCharacterId: characters.target.id,
				amount: 10,
				kind: "hp.heal",
			}),
		});

		expect(response.statusCode).toBe(409);
		expect(response.json()).toEqual({error: "HP_MAX_UNAVAILABLE"});
		const after = store._characters.get(characters.target.id);
		expect(after.data.hp).toEqual({current: 5, max: 0, temp: 0});
		expect(after.revision).toBe(revisionBefore);
	});

	it("heals up to the applicable maximum rather than the stored base maximum", async () => {
		const {campaign, dm, characters} = await setup();
		const stored = store._characters.get(characters.target.id);
		stored.data.hp = {current: 5, max: 20, temp: 0, effectiveMax: 30};
		const commandId = crypto.randomUUID();

		const response = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: semanticHeaders(dm, commandId),
			payload: getDirectBody({
				commandId,
				targetCharacterId: characters.target.id,
				amount: 100,
				kind: "hp.heal",
			}),
		});

		expect(response.statusCode).toBe(201);
		// Clamped to the applicable maximum, and the maximum fields survive untouched.
		expect(store._characters.get(characters.target.id).data.hp).toEqual({
			current: 30, max: 20, temp: 0, effectiveMax: 30,
		});
	});

	it("heals a legacy document against its canonical base maximum before any owner save", async () => {
		const {campaign, dm, characters} = await setup();
		const stored = store._characters.get(characters.target.id);
		stored.data.hp = {current: 20, max: 25, temp: 0};
		const commandId = crypto.randomUUID();

		const response = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: semanticHeaders(dm, commandId),
			payload: getDirectBody({
				commandId,
				targetCharacterId: characters.target.id,
				amount: 20,
				kind: "hp.heal",
			}),
		});

		expect(response.statusCode).toBe(201);
		expect(store._characters.get(characters.target.id).data.hp).toEqual({current: 25, max: 25, temp: 0});
	});

	it("applies DM operations atomically and replays the stable result exactly once", async () => {
		const {campaign, dm, source, target, characters} = await setup();
		store._characters.get(characters.target.id).data.hp.maxHpReduction = 3;
		const commandId = crypto.randomUUID();
		const body = getDirectBody({commandId, targetCharacterId: characters.target.id, amount: 7});
		const first = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: semanticHeaders(dm, commandId),
			payload: body,
		});
		const retry = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: semanticHeaders(dm, commandId),
			payload: body,
		});
		expect(first.statusCode).toBe(201);
		expect(retry.json()).toEqual(first.json());
		expect(first.json()).toMatchObject({
			operation: {
				status: "applied",
				operation: {
					operationId: expect.any(String),
					kind: "hp.damage",
					version: 1,
					targetCharacterId: characters.target.id,
					arguments: {amount: 7},
				},
				resultingCharacterRevision: 2,
			},
			eventIds: [expect.any(String), expect.any(String)],
			operationWatermark: expect.any(Number),
		});

		const mutated = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: semanticHeaders(dm, commandId),
			payload: getDirectBody({commandId, targetCharacterId: characters.target.id, amount: 8}),
		});
		expect(mutated.statusCode).toBe(409);
		expect(mutated.json()).toEqual({error: "IDEMPOTENCY_KEY_REUSED"});

		const truth = (await app.inject({
			method: "GET",
			url: `/api/characters/${characters.target.id}`,
			headers: readHeaders(dm),
		})).json().projection;
		expect(truth.kind).toBe("dm_truth");
		expect(truth.character.data.hp.current).toBe(0);
		expect(truth.character.data.hp.maxHpReduction).toBe(3);
		expect(truth.operationWatermark).toBe(first.json().operationWatermark);
		expect(truth.targetRef).toEqual(expect.any(String));

		const peerProjection = (await app.inject({
			method: "GET",
			url: `/api/characters/${characters.target.id}`,
			headers: readHeaders(source.session),
		})).json().projection;
		expect(peerProjection.kind).toBe("peer_profile");
		expect(peerProjection).not.toHaveProperty("operationWatermark");

		const events = (await app.inject({
			method: "GET",
			url: `/api/campaigns/${campaign.id}/events?afterSequence=0&limit=100`,
			headers: readHeaders(target.session),
		})).json().events;
		const applied = events.find(event => event.type === "character.operation.applied");
		expect(applied.payload).toEqual({
			operation: first.json().operation.operation,
			resultingCharacterRevision: 2,
		});
		expect(JSON.stringify(applied.payload)).not.toContain(IDENTITIES.dm.providerSubject);
		expect(events).toContainEqual(expect.objectContaining({
			type: "character.projection.invalidated",
			aggregateType: "campaign",
			aggregateId: campaign.id,
			payload: {},
		}));
	});

	it.each([
		["hp.heal", {amount: 5}, stored => { stored.data.hp.current = stored.data.hp.max; }],
		["condition.add", {condition: {name: "Poisoned", source: "XPHB"}}, stored => { stored.data.conditions = [{name: "Poisoned", source: "XPHB"}]; }],
		["condition.remove", {condition: {name: "Poisoned", source: "XPHB"}}, stored => { stored.data.conditions = []; }],
		["spell_slot.restore", {level: 1, amount: 1}, stored => { stored.data.spellcasting.spellSlots[1].current = stored.data.spellcasting.spellSlots[1].max; }],
	])("records a replayable %s no-op without a projection invalidation", async (kind, args, prepare) => {
		const {campaign, dm, coDm, characters} = await setup();
		const stored = store._characters.get(characters.target.id);
		prepare(stored);
		const dataBefore = structuredClone(stored.data);
		const revisionBefore = stored.revision;
		const auditBefore = store._audit.length;
		const eventBefore = store._events.length;
		const outboxBefore = store._outbox.length;
		const commandBefore = store._semanticOperationCommands.size;
		const commandId = crypto.randomUUID();
		const body = {
			commandId,
			targetCharacterId: characters.target.id,
			operation: {kind, version: 1, arguments: args},
		};

		const first = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: semanticHeaders(dm, commandId),
			payload: body,
		});
		const replay = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: semanticHeaders(dm, commandId),
			payload: body,
		});

		expect(first.statusCode).toBe(201);
		expect(replay.json()).toEqual(first.json());
		expect(first.json().operation).toMatchObject({
			status: "applied",
			changed: false,
			resultingCharacterRevision: revisionBefore + 1,
		});
		expect(store._characters.get(characters.target.id).data).toEqual(dataBefore);
		expect(store._characters.get(characters.target.id).revision).toBe(revisionBefore + 1);
		expect(store._audit.slice(auditBefore)).toHaveLength(1);
		expect(store._audit.at(-1)).toMatchObject({
			action: "character.operation.applied",
			details: {kind, changed: false, resultingCharacterRevision: revisionBefore + 1},
		});
		expect(store._events.slice(eventBefore).map(event => event.type)).toEqual(["character.operation.applied"]);
		expect(store._events.at(-1).payload).toMatchObject({changed: false});
		expect(store._events.at(-1).visibleAccountIds).toContain(coDm.session.account.id);
		expect(store._outbox.slice(outboxBefore)).toHaveLength(1);
		expect(store._semanticOperationCommands.size).toBe(commandBefore + 1);
	});

	it.each([
		["hp.damage", {amount: 2}, data => data.hp.current, 3],
		["hp.heal", {amount: 2}, data => data.hp.current, 7],
		["condition.add", {condition: {name: "Poisoned", source: "XPHB"}}, data => data.conditions, [{name: "Poisoned", source: "XPHB"}]],
		["condition.remove", {condition: {name: "Prone", source: "XPHB"}}, data => data.conditions, []],
		["spell_slot.spend", {level: 1, amount: 1}, data => data.spellcasting.spellSlots[1].current, 1],
		["spell_slot.restore", {level: 1, amount: 1}, data => data.spellcasting.spellSlots[1].current, 2],
	])("applies the direct %s route contract", async (kind, args, readResult, expected) => {
		const {campaign, dm, characters} = await setup();
		const stored = store._characters.get(characters.target.id);
		if (kind === "condition.remove") stored.data.conditions = [{name: "Prone", source: "XPHB"}];
		if (kind === "spell_slot.restore") stored.data.spellcasting.spellSlots[1].current = 1;
		const commandId = crypto.randomUUID();
		const response = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: semanticHeaders(dm, commandId),
			payload: {
				commandId,
				targetCharacterId: characters.target.id,
				operation: {kind, version: 1, arguments: args},
			},
		});

		expect(response.statusCode).toBe(201);
		expect(response.json().operation).toMatchObject({
			status: "applied",
			operation: {kind, arguments: args},
		});
		expect(readResult(store._characters.get(characters.target.id).data)).toEqual(expected);
		expect(response.json().eventIds).toHaveLength(2);
	});

	it("accepts the shared 30-character condition source limit at the HTTP boundary", async () => {
		const {campaign, dm, characters} = await setup();
		const commandId = crypto.randomUUID();
		const source = "123456789012345678901234567890";
		const response = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: semanticHeaders(dm, commandId),
			payload: {
				commandId,
				targetCharacterId: characters.target.id,
				operation: {
					kind: "condition.add",
					version: 1,
					arguments: {condition: {name: "Marked", source}},
				},
			},
		});

		expect(response.statusCode).toBe(201);
		expect(store._characters.get(characters.target.id).data.conditions).toContainEqual({name: "Marked", source});
	});

	it("allows co-DM direct operations but never allows a player generic JSON operation", async () => {
		const {campaign, coDm, source, characters} = await setup();
		const coDmCommandId = crypto.randomUUID();
		const coDmResult = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: semanticHeaders(coDm.session, coDmCommandId),
			payload: getDirectBody({commandId: coDmCommandId, targetCharacterId: characters.target.id, amount: 2, kind: "hp.heal"}),
		});
		expect(coDmResult.statusCode).toBe(201);
		expect(coDmResult.json().operation.status).toBe("applied");

		const playerCommandId = crypto.randomUUID();
		const forbidden = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: semanticHeaders(source.session, playerCommandId),
			payload: getDirectBody({commandId: playerCommandId, targetCharacterId: characters.source.id}),
		});
		expect(forbidden.statusCode).toBe(403);
		expect(forbidden.json()).toEqual({error: "OPERATION_FORBIDDEN"});
	});

	it("denies player, spectator, removed-member, and archived-campaign direct writes without target enumeration", async () => {
		const {campaign, dm, source, characters} = await setup();
		const assertDeniedForTargets = async ({session, expectedStatus, expectedError}) => {
			for (const targetCharacterId of [characters.target.id, crypto.randomUUID()]) {
				const commandId = crypto.randomUUID();
				const before = {
					character: structuredClone(store._characters.get(characters.target.id)),
					operations: store._semanticOperations.size,
					audit: store._audit.length,
					events: store._events.length,
					outbox: store._outbox.length,
					commands: store._semanticOperationCommands.size,
				};
				const response = await app.inject({
					method: "POST",
					url: `/api/campaigns/${campaign.id}/actions`,
					headers: semanticHeaders(session, commandId),
					payload: getDirectBody({commandId, targetCharacterId}),
				});
				expect(response.statusCode).toBe(expectedStatus);
				expect(response.json()).toEqual({error: expectedError});
				expect(store._characters.get(characters.target.id)).toEqual(before.character);
				expect(store._semanticOperations.size).toBe(before.operations);
				expect(store._audit).toHaveLength(before.audit);
				expect(store._events).toHaveLength(before.events);
				expect(store._outbox).toHaveLength(before.outbox);
				expect(store._semanticOperationCommands.size).toBe(before.commands);
			}
		};

		await assertDeniedForTargets({
			session: source.session,
			expectedStatus: 403,
			expectedError: "OPERATION_FORBIDDEN",
		});
		await store.pChangeMemberRole({
			accountId: dm.account.id,
			campaignId: campaign.id,
			membershipId: source.membership.id,
			role: "spectator",
			idempotencyKey: `spectator-${crypto.randomUUID()}`,
		});
		await assertDeniedForTargets({
			session: source.session,
			expectedStatus: 403,
			expectedError: "OPERATION_FORBIDDEN",
		});
		await store.pRemoveMember({
			accountId: dm.account.id,
			campaignId: campaign.id,
			membershipId: source.membership.id,
			idempotencyKey: `remove-${crypto.randomUUID()}`,
		});
		await assertDeniedForTargets({
			session: source.session,
			expectedStatus: 404,
			expectedError: "CAMPAIGN_NOT_FOUND",
		});

		await store.pArchiveCampaign({
			accountId: dm.account.id,
			campaignId: campaign.id,
			idempotencyKey: `archive-${crypto.randomUUID()}`,
		});
		await assertDeniedForTargets({
			session: dm,
			expectedStatus: 404,
			expectedError: "CAMPAIGN_NOT_FOUND",
		});
	});

	it("requires target-owner approval, including a distinct self-target approval command", async () => {
		const {campaign, dm, source, target, characters} = await setup();
		const sourceBefore = structuredClone(store._characters.get(characters.source.id).data);
		const commandId = crypto.randomUUID();
		const proposed = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: semanticHeaders(source.session, commandId),
			payload: getProposalBody({
				commandId,
				sourceCharacterId: characters.source.id,
				targetRef: characters.target.targetRef,
			}),
		});
		expect(proposed.statusCode).toBe(201);
		expect(proposed.json().operation).toMatchObject({
			operationId: expect.any(String),
			status: "proposed",
			targetCharacterId: characters.target.id,
			sourceEntity: SOURCE_ENTITY,
			effectTemplateId: EFFECT_TEMPLATE_ID,
			choice: {amount: 4},
		});
		expect(proposed.json().operation).not.toHaveProperty("sourceCharacterId");
		expect(proposed.json().operation).not.toHaveProperty("originActorAccountId");
		expect(store._characters.get(characters.source.id).data).toEqual(sourceBefore);
		expect(store._characters.get(characters.target.id).data.hp.current).toBe(5);

		const dmApprovalId = crypto.randomUUID();
		const dmApproval = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions/${proposed.json().operation.operationId}/resolve`,
			headers: semanticHeaders(dm, dmApprovalId),
			payload: {commandId: dmApprovalId, decision: "accept"},
		});
		expect(dmApproval.statusCode).toBe(403);

		const approvalId = crypto.randomUUID();
		const approved = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions/${proposed.json().operation.operationId}/resolve`,
			headers: semanticHeaders(target.session, approvalId),
			payload: {commandId: approvalId, decision: "accept"},
		});
		expect(approved.statusCode).toBe(200);
		expect(approved.json().operation.status).toBe("applied");
		expect(store._characters.get(characters.target.id).data.hp.current).toBe(9);
		expect(store._characters.get(characters.source.id).data).toEqual(sourceBefore);

		const selfProposalId = crypto.randomUUID();
		const selfProposal = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: semanticHeaders(source.session, selfProposalId),
			payload: getProposalBody({
				commandId: selfProposalId,
				sourceCharacterId: characters.source.id,
				targetRef: characters.source.targetRef,
				amount: 2,
			}),
		});
		expect(selfProposal.json().operation.status).toBe("proposed");
		expect(store._characters.get(characters.source.id).data.hp.current).toBe(14);
		const selfApprovalId = crypto.randomUUID();
		const selfApproved = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions/${selfProposal.json().operation.operationId}/resolve`,
			headers: semanticHeaders(source.session, selfApprovalId),
			payload: {commandId: selfApprovalId, decision: "accept"},
		});
		expect(selfApproved.statusCode).toBe(200);
		expect(store._characters.get(characters.source.id).data.hp.current).toBe(16);
	});

	it("projects only owner-resolvable, privacy-safe pending actions for an open character", async () => {
		const {campaign, dm, source, target, characters} = await setup();
		const commandId = crypto.randomUUID();
		const proposed = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: semanticHeaders(source.session, commandId),
			payload: getProposalBody({
				commandId,
				sourceCharacterId: characters.source.id,
				targetRef: characters.target.targetRef,
			}),
		});
		const actionId = proposed.json().operation.operationId;
		const costActionId = crypto.randomUUID();
		store._semanticOperations.set(costActionId, {
			...structuredClone(store._semanticOperations.get(actionId)),
			id: costActionId,
			contractVersion: 1,
			templateRegistryVersion: "peer-effects-v1",
			sourceCost: {
				version: 1,
				components: [{kind: "spell_slot", pool: "standard", level: 1, amount: 1}],
			},
		});

		const response = await app.inject({
			method: "GET",
			url: `/api/campaigns/${campaign.id}/characters/${characters.target.id}/pending-actions`,
			headers: readHeaders(target.session),
		});
		expect(response.statusCode).toBe(200);
		expect(response.json()).toEqual({
			actions: [{
				actionId,
				status: "proposed",
				expiresAt: "2026-01-02T00:00:00.000Z",
				presentation: {
					sourceName: "Aster",
					effectLabel: "Test Blessing",
					outcomeLabel: "Restore 4 hit points",
				},
				capabilities: {canApprove: true, canReject: true},
			}],
		});
		const globalResponse = await app.inject({
			method: "GET",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: readHeaders(target.session),
		});
		expect(globalResponse.statusCode).toBe(200);
		expect(globalResponse.json().actions.map(action => action.operationId)).toEqual([actionId]);
		const currentProtocolGlobalResponse = await app.inject({
			method: "GET",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: {...readHeaders(target.session), "x-hub-protocol-version": "4"},
		});
		expect(currentProtocolGlobalResponse.statusCode).toBe(200);
		expect(currentProtocolGlobalResponse.json().actions.map(action => action.operationId).sort()).toEqual(
			[actionId, costActionId].sort(),
		);
		const currentProtocolResponse = await app.inject({
			method: "GET",
			url: `/api/campaigns/${campaign.id}/characters/${characters.target.id}/pending-actions`,
			headers: {...readHeaders(target.session), "x-hub-protocol-version": "4"},
		});
		expect(currentProtocolResponse.statusCode).toBe(200);
		expect(currentProtocolResponse.json().actions.map(action => action.actionId).sort()).toEqual(
			[actionId, costActionId].sort(),
		);
		const serialized = JSON.stringify(response.json());
		for (const privateValue of [
			characters.target.id,
			characters.source.id,
			target.session.account.id,
			source.session.account.id,
			"sourceEntity",
			"effectTemplateId",
			"choice",
			"targetRef",
		]) expect(serialized).not.toContain(privateValue);

		for (const session of [dm, source.session]) {
			const forbidden = await app.inject({
				method: "GET",
				url: `/api/campaigns/${campaign.id}/characters/${characters.target.id}/pending-actions`,
				headers: readHeaders(session),
			});
			expect(forbidden.statusCode).toBe(404);
		}

		const proposedEvent = store._events.find(event => event.type === "character.operation.proposed" && event.aggregateId === actionId);
		expect(proposedEvent.payload).not.toHaveProperty("sourceEntity");
		expect(proposedEvent.payload).not.toHaveProperty("effectTemplateId");
		expect(proposedEvent.payload).not.toHaveProperty("choice");
		expect(proposedEvent.payload.effectOutcomeLabel).toBe("Restore 4 hit points");
	});

	it("fails stale or cost-bearing proposals without partial mutation", async () => {
		const {campaign, source, target, characters} = await setup();
		const commandId = crypto.randomUUID();
		const proposed = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: semanticHeaders(source.session, commandId),
			payload: getProposalBody({
				commandId,
				sourceCharacterId: characters.source.id,
				targetRef: characters.target.targetRef,
			}),
		});
		const operationId = proposed.json().operation.operationId;
		const before = {
			source: structuredClone(store._characters.get(characters.source.id)),
			target: structuredClone(store._characters.get(characters.target.id)),
			events: store._events.length,
			outbox: store._outbox.length,
		};
		store._semanticOperationRegistry = createSemanticOperationRegistry({templates: [getTestTemplate({cost: "spell_slot"})]});
		const approvalId = crypto.randomUUID();
		const stale = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions/${operationId}/resolve`,
			headers: semanticHeaders(target.session, approvalId),
			payload: {commandId: approvalId, decision: "accept"},
		});
		expect(stale.statusCode).toBe(409);
		expect(stale.json()).toEqual({error: "PROPOSAL_STALE"});
		expect(store._characters.get(characters.source.id)).toEqual(before.source);
		expect(store._characters.get(characters.target.id)).toEqual(before.target);
		expect(store._semanticOperations.get(operationId).status).toBe("proposed");
		expect(store._events).toHaveLength(before.events);
		expect(store._outbox).toHaveLength(before.outbox);
	});

	it.each(["move", "archive"])("rejects a busy character %s without cancelling semantic proposals", async lifecycleAction => {
		const {campaign, source, target, characters} = await setup();
		const commandId = crypto.randomUUID();
		const proposed = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: semanticHeaders(source.session, commandId),
			payload: getProposalBody({
				commandId,
				sourceCharacterId: characters.source.id,
				targetRef: characters.target.targetRef,
			}),
		});
		const operationId = proposed.json().operation.operationId;
		const destination = lifecycleAction === "move"
			? (await store.pCreateCampaign({
				accountId: source.session.account.id,
				name: "Destination",
				idempotencyKey: `destination-${crypto.randomUUID()}`,
			})).campaign
			: null;
		const transferId = crypto.randomUUID();
		store._transfers.set(transferId, {
			id: transferId,
			campaignId: campaign.id,
			sourceKind: "character",
			sourceId: characters.source.id,
			targetKind: "party_inventory",
			targetId: "party",
			status: "reserved",
		});
		const before = {
			character: structuredClone(store._characters.get(characters.source.id)),
			operation: structuredClone(store._semanticOperations.get(operationId)),
			events: store._events.length,
			outbox: store._outbox.length,
		};

		const mutation = lifecycleAction === "move"
			? store.pMoveCharacter({
				accountId: source.session.account.id,
				characterId: characters.source.id,
				campaignId: destination.id,
				idempotencyKey: `move-${crypto.randomUUID()}`,
			})
			: store.pArchiveCharacter({
				accountId: source.session.account.id,
				characterId: characters.source.id,
				idempotencyKey: `archive-${crypto.randomUUID()}`,
			});
		await expect(mutation).rejects.toMatchObject({code: "CHARACTER_BUSY"});
		expect(store._characters.get(characters.source.id)).toEqual(before.character);
		expect(store._semanticOperations.get(operationId)).toEqual(before.operation);
		expect(store._events).toHaveLength(before.events);
		expect(store._outbox).toHaveLength(before.outbox);
	});

	it("rejects approval after the original actor loses current target visibility", async () => {
		const {campaign, source, target, characters} = await setup();
		const commandId = crypto.randomUUID();
		const proposed = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: semanticHeaders(source.session, commandId),
			payload: getProposalBody({
				commandId,
				sourceCharacterId: characters.source.id,
				targetRef: characters.target.targetRef,
			}),
		});
		await store.pSetProjectionPolicy({
			accountId: target.session.account.id,
			characterId: characters.target.id,
			policy: {version: 1, preset: "private", overrides: {}},
			expectedProjectionRevision: characters.target.projectionRevision,
			idempotencyKey: `private-${crypto.randomUUID()}`,
		});
		const before = {
			target: structuredClone(store._characters.get(characters.target.id)),
			events: store._events.length,
			outbox: store._outbox.length,
		};
		const approvalId = crypto.randomUUID();
		const approval = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions/${proposed.json().operation.operationId}/resolve`,
			headers: semanticHeaders(target.session, approvalId),
			payload: {commandId: approvalId, decision: "accept"},
		});
		expect(approval.statusCode).toBe(409);
		expect(approval.json()).toEqual({error: "PROPOSAL_STALE"});
		expect(store._characters.get(characters.target.id)).toEqual(before.target);
		expect(store._semanticOperations.get(proposed.json().operation.operationId).status).toBe("proposed");
		expect(store._events).toHaveLength(before.events);
		expect(store._outbox).toHaveLength(before.outbox);
	});

	it("resets a campaign-local operation watermark when a character moves campaigns", async () => {
		const {campaign, dm, target, characters} = await setup();
		const commandId = crypto.randomUUID();
		const applied = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: semanticHeaders(dm, commandId),
			payload: getDirectBody({commandId, targetCharacterId: characters.target.id, amount: 1}),
		});
		expect(applied.json().operationWatermark).toBeGreaterThan(0);
		const destination = (await store.pCreateCampaign({
			accountId: target.session.account.id,
			name: "Watermark Destination",
			idempotencyKey: `watermark-destination-${crypto.randomUUID()}`,
		})).campaign;
		const moved = await store.pMoveCharacter({
			accountId: target.session.account.id,
			characterId: characters.target.id,
			campaignId: destination.id,
			idempotencyKey: `watermark-move-${crypto.randomUUID()}`,
		});
		expect(moved.character.operationWatermark).toBe(0);
		const cursor = await store.pGetCampaignCursor({
			accountId: target.session.account.id,
			campaignId: destination.id,
		});
		expect(cursor.characterRefs).toContainEqual(expect.objectContaining({
			id: characters.target.id,
			operationWatermark: 0,
		}));
		const destinationCommandId = crypto.randomUUID();
		const destinationApplied = await app.inject({
			method: "POST",
			url: `/api/campaigns/${destination.id}/actions`,
			headers: semanticHeaders(target.session, destinationCommandId),
			payload: getDirectBody({commandId: destinationCommandId, targetCharacterId: characters.target.id, amount: 1}),
		});
		expect(destinationApplied.statusCode).toBe(201);
		expect(destinationApplied.json().operationWatermark).toBeGreaterThan(0);
		expect(destinationApplied.json().operationWatermark).toBeLessThan(applied.json().operationWatermark);
		const reloaded = await store.pGetCharacter({
			accountId: target.session.account.id,
			characterId: characters.target.id,
		});
		expect(reloaded.character.data.hp.current).toBe(moved.character.data.hp.current - 1);
	});

	it("expires once and lifecycle-cancels proposals with privacy-safe terminal events", async () => {
		const {campaign, dm, source, target, characters} = await setup();
		const expiringCommandId = crypto.randomUUID();
		const expiring = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: semanticHeaders(source.session, expiringCommandId),
			payload: getProposalBody({
				commandId: expiringCommandId,
				sourceCharacterId: characters.source.id,
				targetRef: characters.target.targetRef,
			}),
		});
		now = new Date(now.getTime() + 25 * 60 * 60 * 1_000);
		const expiryCommandId = crypto.randomUUID();
		const expired = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions/${expiring.json().operation.operationId}/resolve`,
			headers: semanticHeaders(target.session, expiryCommandId),
			payload: {commandId: expiryCommandId, decision: "accept"},
		});
		expect(expired.statusCode).toBe(200);
		expect(expired.json().operation.status).toBe("expired");
		const expiryReplay = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions/${expiring.json().operation.operationId}/resolve`,
			headers: semanticHeaders(target.session, expiryCommandId),
			payload: {commandId: expiryCommandId, decision: "accept"},
		});
		expect(expiryReplay.json()).toEqual(expired.json());
		for (let i = 0; i < 2; ++i) {
			const listed = await app.inject({
				method: "GET",
				url: `/api/campaigns/${campaign.id}/actions`,
				headers: readHeaders(target.session),
			});
			expect(listed.json().actions).toEqual([]);
		}
		expect(store._events.filter(event => event.type === "character.operation.expired")).toHaveLength(1);

		now = new Date(now.getTime() + 1_000);
		const cancelCommandId = crypto.randomUUID();
		const cancellable = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: semanticHeaders(source.session, cancelCommandId),
			payload: getProposalBody({
				commandId: cancelCommandId,
				sourceCharacterId: characters.source.id,
				targetRef: characters.target.targetRef,
			}),
		});
		const removed = await app.inject({
			method: "DELETE",
			url: `/api/campaigns/${campaign.id}/members/${source.membership.id}`,
			headers: mutationHeaders(dm),
		});
		expect(removed.statusCode).toBe(200);
		expect(store._semanticOperations.get(cancellable.json().operation.operationId).status).toBe("cancelled");
		const terminal = store._events.find(event =>
			event.type === "character.operation.cancelled"
			&& event.aggregateId === cancellable.json().operation.operationId,
		);
		expect(terminal.payload).toEqual(expect.objectContaining({
			operationId: cancellable.json().operation.operationId,
			targetCharacterId: characters.target.id,
			status: "cancelled",
			reason: "unavailable",
		}));
		expect(terminal.payload).not.toHaveProperty("sourceCharacterId");
		expect(terminal.payload).not.toHaveProperty("originActorAccountId");
	});

	it("cancels inbound proposals when the target owner becomes a spectator", async () => {
		const {campaign, dm, source, target, characters} = await setup();
		const commandId = crypto.randomUUID();
		const proposed = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: semanticHeaders(source.session, commandId),
			payload: getProposalBody({
				commandId,
				sourceCharacterId: characters.source.id,
				targetRef: characters.target.targetRef,
			}),
		});
		await store.pChangeMemberRole({
			accountId: dm.account.id,
			campaignId: campaign.id,
			membershipId: target.membership.id,
			role: "spectator",
			idempotencyKey: `demote-${crypto.randomUUID()}`,
		});
		expect(store._semanticOperations.get(proposed.json().operation.operationId).status).toBe("cancelled");
		expect(await store.pListPendingActions({accountId: target.session.account.id, campaignId: campaign.id})).toEqual([]);
	});

	it("applies version-2 named modifier actions with replay, no-op, privacy, and fresh-role checks", async () => {
		const {campaign, dm, coDm, source, target, characters} = await setup();
		const targetData = store._characters.get(characters.target.id).data;
		const preOperationTargetData = structuredClone(targetData);
		const initialRevision = store._characters.get(characters.target.id).revision;
		const initialLeaseKey = `modifier-owner-lease-${crypto.randomUUID()}`;
		const initialLease = await app.inject({
			method: "POST",
			url: `/api/characters/${characters.target.id}/lease`,
			headers: semanticHeaders(target.session, initialLeaseKey, "6"),
			payload: {},
		});
		expect(initialLease.statusCode).toBe(200);
		const preModifierPatchKey = `modifier-owner-patch-${crypto.randomUUID()}`;
		const preModifierPatchBody = {
			baseRevision: initialRevision,
			leaseEpoch: initialLease.json().lease.epoch,
			patches: [],
		};
		const preModifierPatch = await app.inject({
			method: "PATCH",
			url: `/api/characters/${characters.target.id}`,
			headers: semanticHeaders(target.session, preModifierPatchKey, "6"),
			payload: preModifierPatchBody,
		});
		expect(preModifierPatch.statusCode).toBe(200);
		const commandId = crypto.randomUUID();
		const addBody = {
			commandId,
			targetCharacterId: characters.target.id,
			operation: {
				kind: "named_modifier.add",
				version: 2,
				arguments: {modifier: {name: "DM blessing", type: "skill:arcana", value: 2, note: "Private note"}},
			},
		};
		const metadata = await app.inject({method: "GET", url: "/api/meta"});
		expect(metadata.json().capabilities).toContain("character.named_modifier_actions.v2");
		const oldProtocol = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: semanticHeaders(dm, commandId),
			payload: addBody,
		});
		expect(oldProtocol.statusCode).toBe(426);
		expect(oldProtocol.json()).toEqual({error: "PROTOCOL_UPDATE_REQUIRED", protocolVersion: "7"});
		expect(store._characters.get(characters.target.id).data.namedModifiers).toBeUndefined();
		const added = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: semanticHeaders(dm, commandId, "7"),
			payload: addBody,
		});
		expect(added.statusCode).toBe(201);
		expect(store._characters.get(characters.target.id).data.namedModifiers).toEqual([
			expect.objectContaining({
				id: added.json().operation.operationId,
				name: "DM blessing",
				type: "skill:arcana",
				value: 2,
				note: "Private note",
			}),
		]);
		expect(store._characters.get(characters.target.id).revision).toBe(initialRevision + 1);
		expect(targetData.namedModifiers).toBeUndefined();
		const appliedEvent = store._events.find(event => event.id === added.json().eventIds[0]);
		expect(appliedEvent.visibleAccountIds).toEqual(expect.arrayContaining([dm.account.id, target.session.account.id]));
		expect(appliedEvent.visibleAccountIds).not.toContain(source.session.account.id);
		expect(JSON.stringify(appliedEvent.payload)).not.toContain(source.session.account.id);

		const replay = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: semanticHeaders(dm, commandId, "7"),
			payload: addBody,
		});
		expect(replay.json()).toEqual(added.json());
		const mutatedReplay = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: semanticHeaders(dm, commandId, "7"),
			payload: {...addBody, operation: {...addBody.operation, arguments: {modifier: {name: "Changed", type: "ac", value: 4}}}},
		});
		expect(mutatedReplay.statusCode).toBe(409);
		expect(mutatedReplay.json()).toEqual({error: "IDEMPOTENCY_KEY_REUSED"});

		const updateCommandId = crypto.randomUUID();
		const updateOperation = {
			kind: "named_modifier.update",
			version: 2,
			arguments: {modifierId: added.json().operation.operationId, updates: {value: 4}},
		};
		const updated = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: semanticHeaders(dm, updateCommandId, "7"),
			payload: {commandId: updateCommandId, targetCharacterId: characters.target.id, operation: updateOperation},
		});
		expect(updated.statusCode).toBe(201);
		expect(store._characters.get(characters.target.id).data.namedModifiers[0].value).toBe(4);

		const noOpCommandId = crypto.randomUUID();
		const noOp = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: semanticHeaders(dm, noOpCommandId, "7"),
			payload: {
				commandId: noOpCommandId,
				targetCharacterId: characters.target.id,
				operation: updateOperation,
			},
		});
		expect(noOp.statusCode).toBe(201);
		expect(noOp.json().operation.changed).toBe(false);
		expect(noOp.json().eventIds).toHaveLength(1);

		const removeCommandId = crypto.randomUUID();
		const removed = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: semanticHeaders(dm, removeCommandId, "7"),
			payload: {
				commandId: removeCommandId,
				targetCharacterId: characters.target.id,
				operation: {
					kind: "named_modifier.remove",
					version: 2,
					arguments: {modifierId: added.json().operation.operationId},
				},
			},
		});
		expect(removed.statusCode).toBe(201);
		expect(store._characters.get(characters.target.id).data.namedModifiers).toEqual([]);

		for (const session of [target.session, dm, coDm.session]) {
			for (const request of [
				{method: "GET", url: `/api/characters/${characters.target.id}`},
				{method: "GET", url: `/api/campaigns/${campaign.id}/character-projections`},
				{method: "GET", url: `/api/campaigns/${campaign.id}/snapshot`},
				{method: "GET", url: `/api/campaigns/${campaign.id}/events?afterSequence=0`},
				{method: "GET", url: `/api/characters?campaignId=${campaign.id}`},
			]) {
				const response = await app.inject({...request, headers: readHeaders(session, "6")});
				expect(response.statusCode).toBe(426);
				expect(response.json()).toMatchObject({error: "PROTOCOL_UPDATE_REQUIRED"});
			}
		}
		for (const request of [
			{method: "GET", url: `/api/characters/${characters.target.id}`},
			{method: "GET", url: `/api/campaigns/${campaign.id}/character-projections`},
			{method: "GET", url: `/api/campaigns/${campaign.id}/snapshot`},
			{method: "GET", url: `/api/campaigns/${campaign.id}/events?afterSequence=0`},
		]) {
			const response = await app.inject({...request, headers: readHeaders(source.session, "6")});
			expect(response.statusCode).toBe(200);
			expect(JSON.stringify(response.json())).not.toContain("DM blessing");
			expect(JSON.stringify(response.json())).not.toContain("named_modifier.");
		}

		const oldProtocolReplay = await app.inject({
			method: "PATCH",
			url: `/api/characters/${characters.target.id}`,
			headers: semanticHeaders(target.session, preModifierPatchKey, "6"),
			payload: preModifierPatchBody,
		});
		expect(oldProtocolReplay.statusCode).toBe(426);
		expect(oldProtocolReplay.json()).toEqual({error: "PROTOCOL_UPDATE_REQUIRED"});
		const oldProtocolLease = await app.inject({
			method: "POST",
			url: `/api/characters/${characters.target.id}/lease`,
			headers: semanticHeaders(target.session, `modifier-owner-lease-old-${crypto.randomUUID()}`, "6"),
			payload: {},
		});
		expect(oldProtocolLease.statusCode).toBe(426);

		const heldTargetData = structuredClone(preOperationTargetData);
		heldTargetData.name = "Fresh protocol-6 save target";
		expect(heldTargetData).not.toHaveProperty("_hubNamedModifierProtocolVersion");
		expect(heldTargetData).not.toHaveProperty("namedModifiers");
		const heldTarget = await store.pCreateCharacter({
			accountId: target.session.account.id,
			campaignId: campaign.id,
			data: heldTargetData,
			schemaVersion: 1,
			clientImportId: crypto.randomUUID(),
			idempotencyKey: `modifier-held-target-${crypto.randomUUID()}`,
			protocolVersion: "6",
		});
		const heldTargetId = heldTarget.character.id;
		const heldTargetLease = await store.pAcquireCharacterLease({
			accountId: target.session.account.id,
			sessionId: getActiveMemorySessionId(target.session.account.id),
			characterId: heldTargetId,
			protocolVersion: "6",
		});

		let releaseHeldPatch;
		let markPatchHeld;
		let isPatchHeld = false;
		const heldGate = new Promise(resolve => { releaseHeldPatch = resolve; });
		const patchHeld = new Promise(resolve => { markPatchHeld = resolve; });
		let patchHeldTimeout;
		const patchHeldWithinBudget = Promise.race([
			patchHeld,
			new Promise((_, reject) => {
				patchHeldTimeout = setTimeout(() => reject(new Error("Owner PATCH did not reach content enforcement.")), 10_000);
			}),
		]);
		const originalContentEnforcement = store._pGetCampaignContentEnforcement;
		store._pGetCampaignContentEnforcement = async function (...args) {
			if (!isPatchHeld) {
				isPatchHeld = true;
				markPatchHeld();
				await heldGate;
			}
			return originalContentEnforcement.apply(this, args);
		};
		const heldPatchKey = `modifier-owner-held-patch-${crypto.randomUUID()}`;
		const heldPatchRevision = store._characters.get(heldTargetId).revision;
		const heldPatchPromise = app.inject({
			method: "PATCH",
			url: `/api/characters/${heldTargetId}`,
			headers: semanticHeaders(target.session, heldPatchKey, "6"),
			payload: {
				baseRevision: heldPatchRevision,
				leaseEpoch: heldTargetLease.epoch,
				patches: [{op: "replace", path: "/name", value: "Stale queued save"}],
			},
		});
		try {
			await patchHeldWithinBudget;
			const concurrentCommandId = crypto.randomUUID();
			const concurrentAction = await app.inject({
				method: "POST",
				url: `/api/campaigns/${campaign.id}/actions`,
				headers: semanticHeaders(dm, concurrentCommandId, "7"),
				payload: {
					commandId: concurrentCommandId,
					targetCharacterId: heldTargetId,
					operation: {
						kind: "named_modifier.add",
						version: 2,
						arguments: {modifier: {name: "Concurrent DM change", type: "ac", value: 1}},
					},
				},
			});
			expect(concurrentAction.statusCode).toBe(201);
		} finally {
			clearTimeout(patchHeldTimeout);
			releaseHeldPatch();
			store._pGetCampaignContentEnforcement = originalContentEnforcement;
		}
		const heldPatch = await heldPatchPromise;
		expect(heldPatch.statusCode).toBe(426);
		expect(heldPatch.json()).toMatchObject({error: "PROTOCOL_UPDATE_REQUIRED"});
		expect(store._characters.get(heldTargetId).data.name).not.toBe("Stale queued save");

		const currentProtocolLease = await app.inject({
			method: "POST",
			url: `/api/characters/${heldTargetId}/lease`,
			headers: semanticHeaders(target.session, `modifier-owner-lease-new-${crypto.randomUUID()}`, "7"),
			payload: {},
		});
		expect(currentProtocolLease.statusCode).toBe(200);
		expect(store._characters.get(heldTargetId).data.namedModifiers).toHaveLength(1);
		const recoveredPatch = await app.inject({
			method: "PATCH",
			url: `/api/characters/${heldTargetId}`,
			headers: semanticHeaders(target.session, `modifier-owner-recovered-patch-${crypto.randomUUID()}`, "7"),
			payload: {
				baseRevision: store._characters.get(heldTargetId).revision,
				leaseEpoch: currentProtocolLease.json().lease.epoch,
				patches: [{op: "replace", path: "/name", value: "Recovered after protocol upgrade"}],
			},
		});
		expect(recoveredPatch.statusCode).toBe(200);
		expect(store._characters.get(heldTargetId).data.name).toBe("Recovered after protocol upgrade");

		const coDmCommandId = crypto.randomUUID();
		const coDmBody = {
			commandId: coDmCommandId,
			targetCharacterId: characters.target.id,
			operation: {kind: "named_modifier.add", version: 2, arguments: {modifier: {name: "Co-DM", type: "ac", value: 1}}},
		};
		const coDmApplied = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: semanticHeaders(coDm.session, coDmCommandId, "7"),
			payload: coDmBody,
		});
		expect(coDmApplied.statusCode).toBe(201);
		await store.pChangeMemberRole({
			accountId: dm.account.id,
			campaignId: campaign.id,
			membershipId: coDm.membership.id,
			role: "player",
			idempotencyKey: `demote-codm-${crypto.randomUUID()}`,
		});
		const deniedReplay = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: semanticHeaders(coDm.session, coDmCommandId, "7"),
			payload: coDmBody,
		});
		expect(deniedReplay.statusCode).toBe(403);
		expect(deniedReplay.json()).toEqual({error: "OPERATION_FORBIDDEN"});
		expect(store._characters.get(characters.target.id).data.namedModifiers).toHaveLength(1);
	});

	it("applies and removes server-built disease effect groups with linked-member, role, protocol, and privacy fences", async () => {
		const {campaign, dm, coDm, source, target, characters} = await setup({targetData: DERIVED_TARGET_DATA});
		const targetId = characters.target.id;
		const postAction = (session, commandId, operation, protocolVersion = "7") => app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: semanticHeaders(session, commandId, protocolVersion),
			payload: {commandId, targetCharacterId: targetId, operation},
		});
		const filthFever = {kind: "disease", ref: {name: "Filth Fever", source: "PHB"}};
		const getGroupOperation = (kind, group = filthFever, extra = {}) => ({
			kind,
			version: 2,
			arguments: {group, mechanicsVersion: "hub-effect-mechanics-v1", ...extra},
		});
		const getTarget = () => store._characters.get(targetId).data;

		const metadata = (await app.inject({method: "GET", url: "/api/meta"})).json();
		expect(metadata.effectGroups.mechanicsVersion).toBe("hub-effect-mechanics-v1");
		expect(metadata.effectGroups.groups).toEqual(expect.arrayContaining([
			{kind: "disease", name: "Filth Fever", source: "PHB", key: "disease:filth fever|phb"},
		]));
		expect(JSON.stringify(metadata.effectGroups)).not.toContain("modifiers");

		const playerDenied = await postAction(target.session, crypto.randomUUID(), getGroupOperation("effect_group.apply"));
		expect(playerDenied.statusCode).toBe(403);
		expect(playerDenied.json()).toEqual({error: "OPERATION_FORBIDDEN"});
		const oldProtocol = await postAction(dm, crypto.randomUUID(), getGroupOperation("effect_group.apply"), "6");
		expect(oldProtocol.statusCode).toBe(426);
		expect(oldProtocol.json()).toEqual({error: "PROTOCOL_UPDATE_REQUIRED", protocolVersion: "7"});
		for (const extra of [
			{modifiers: [{id: "client", name: "Forged", type: "ac", value: 10, note: "", enabled: true}]},
			{marker: {name: "Filth Fever", source: "PHB"}},
			{hpCurrentDelta: 5},
			{choice: {castLevel: 3, bonus: 1}},
		]) {
			const forged = await postAction(dm, crypto.randomUUID(), getGroupOperation("effect_group.apply", filthFever, extra));
			expect(forged.statusCode).toBe(400);
		}
		const unknownGroup = await postAction(dm, crypto.randomUUID(), getGroupOperation("effect_group.apply", {kind: "disease", ref: {name: "Cackle Fever", source: "DMG"}}));
		expect(unknownGroup.statusCode).toBe(422);
		expect(getTarget().namedModifiers).toBeUndefined();
		expect(getTarget().conditions).toEqual([]);

		const applyCommandId = crypto.randomUUID();
		const applied = await postAction(dm, applyCommandId, getGroupOperation("effect_group.apply"));
		expect(applied.statusCode).toBe(201);
		const operationId = applied.json().operation.operationId;
		expect(getTarget().conditions).toEqual([{name: "Filth Fever", source: "PHB"}]);
		expect(getTarget().namedModifiers).toHaveLength(2);
		for (const [ix, modifier] of getTarget().namedModifiers.entries()) {
			expect(modifier).toMatchObject({
				id: `${operationId}:${ix + 1}`,
				disadvantage: true,
				effectGroup: {kind: "disease", key: "disease:filth fever|phb", operationId},
			});
		}
		const storedOperation = store._semanticOperations.get(operationId);
		expect(storedOperation.arguments.modifiers.map(modifier => modifier.id)).toEqual([`${operationId}:1`, `${operationId}:2`]);
		const appliedEvent = store._events.find(event => event.id === applied.json().eventIds[0]);
		expect(appliedEvent.visibleAccountIds).toEqual(expect.arrayContaining([dm.account.id, target.session.account.id]));
		expect(appliedEvent.visibleAccountIds).not.toContain(source.session.account.id);

		const exactReplay = await postAction(dm, applyCommandId, getGroupOperation("effect_group.apply"));
		expect(exactReplay.json()).toEqual(applied.json());
		const duplicate = await postAction(coDm.session, crypto.randomUUID(), getGroupOperation("effect_group.apply"));
		expect(duplicate.statusCode).toBe(201);
		expect(duplicate.json().operation.changed).toBe(false);
		expect(getTarget().namedModifiers).toHaveLength(2);
		expect(getTarget().conditions).toHaveLength(1);

		const revisionBeforeMemberEdits = store._characters.get(targetId).revision;
		for (const operation of [
			{kind: "named_modifier.update", version: 2, arguments: {modifierId: `${operationId}:1`, updates: {value: 3}}},
			{kind: "named_modifier.remove", version: 2, arguments: {modifierId: `${operationId}:2`}},
		]) {
			const grouped = await postAction(dm, crypto.randomUUID(), operation);
			expect(grouped.statusCode).toBe(403);
			expect(grouped.json()).toMatchObject({error: "OPERATION_MODIFIER_GROUPED"});
		}
		const orphan = await postAction(dm, crypto.randomUUID(), {kind: "condition.remove", version: 1, arguments: {condition: {name: "Filth Fever", source: "PHB"}}});
		expect(orphan.statusCode).toBe(409);
		expect(orphan.json()).toMatchObject({error: "OPERATION_EFFECT_GROUP_LINKED"});
		expect(store._characters.get(targetId).revision).toBe(revisionBeforeMemberEdits);
		expect(getTarget().conditions).toHaveLength(1);

		// A v1 marker added before the group is adopted rather than duplicated, and an unlinked marker still removes through v1.
		const mindfire = {name: "Mindfire", source: "PHB"};
		expect((await postAction(dm, crypto.randomUUID(), {kind: "condition.add", version: 1, arguments: {condition: mindfire}})).statusCode).toBe(201);
		const adopted = await postAction(dm, crypto.randomUUID(), getGroupOperation("effect_group.apply", {kind: "disease", ref: mindfire}));
		expect(adopted.statusCode).toBe(201);
		expect(getTarget().conditions.filter(condition => condition.name === "Mindfire")).toHaveLength(1);
		const seizure = {name: "Seizure", source: "PHB"};
		expect((await postAction(dm, crypto.randomUUID(), {kind: "condition.add", version: 1, arguments: {condition: seizure}})).statusCode).toBe(201);
		expect((await postAction(dm, crypto.randomUUID(), {kind: "condition.remove", version: 1, arguments: {condition: seizure}})).statusCode).toBe(201);

		const realtime = new HubRealtime({store});
		const pResyncAs = async ({session, membership, role, protocolVersion = "7"}) => {
			const socket = new MemoryRealtimeSocket();
			realtime.addConnection({
				socket,
				account: {id: session.account.id, displayName: session.account.displayName},
				session: {id: getActiveMemorySessionId(session.account.id)},
				membership: {id: membership.id, role},
				campaignId: campaign.id,
				protocolVersion,
			});
			socket.emit("message", Buffer.from(JSON.stringify({type: "resync", afterSequence: 0})));
			for (let attempt = 0; attempt < 50 && !socket.sent.some(message => message.type === "resync") && !socket.closed.length; attempt++) {
				await new Promise(resolve => setTimeout(resolve, 5));
			}
			const sent = [...socket.sent];
			if (socket.readyState === 1) socket.close(1000, "test complete");
			return {closed: socket.closed, text: JSON.stringify(sent)};
		};
		for (const session of [target.session, dm, coDm.session]) {
			const response = await app.inject({method: "GET", url: `/api/campaigns/${campaign.id}/events?afterSequence=0`, headers: readHeaders(session, "6")});
			expect(response.statusCode).toBe(426);
			const ownerTyped = await app.inject({method: "GET", url: `/api/characters/${targetId}`, headers: readHeaders(session, "6")});
			expect(ownerTyped.statusCode).toBe(426);
		}
		const oldSocket = await pResyncAs({session: target.session, membership: {id: crypto.randomUUID()}, role: "player", protocolVersion: "6"});
		expect(oldSocket.closed[0]?.reason).toBe("Protocol update required");
		const ownerEvents = await app.inject({method: "GET", url: `/api/campaigns/${campaign.id}/events?afterSequence=0`, headers: readHeaders(target.session, "7")});
		expect(ownerEvents.body).toContain("effect_group.apply");
		for (const protocolVersion of ["6", "7"]) {
			const peerEvents = await app.inject({method: "GET", url: `/api/campaigns/${campaign.id}/events?afterSequence=0`, headers: readHeaders(source.session, protocolVersion)});
			expect(peerEvents.statusCode).toBe(200);
			expect(peerEvents.body).not.toContain("effect_group.");
			expect(peerEvents.body).not.toContain("Filth Fever");
			const peerProjection = await app.inject({method: "GET", url: `/api/campaigns/${campaign.id}/character-projections`, headers: readHeaders(source.session, protocolVersion)});
			expect(peerProjection.statusCode).toBe(200);
			expect(peerProjection.body).not.toContain("effectGroup");
		}
		const peerSocket = await pResyncAs({session: source.session, membership: source.membership, role: "player"});
		expect(peerSocket.text).not.toContain("effect_group.");
		expect(peerSocket.text).not.toContain("Filth Fever");

		const removeCommandId = crypto.randomUUID();
		const removeOperation = getGroupOperation("effect_group.remove");
		const removed = await postAction(coDm.session, removeCommandId, removeOperation);
		expect(removed.statusCode).toBe(201);
		expect(getTarget().conditions.map(condition => condition.name)).toEqual(["Mindfire"]);
		expect(getTarget().namedModifiers.every(modifier => modifier.effectGroup.key === "disease:mindfire|phb")).toBe(true);
		const removedAgain = await postAction(dm, crypto.randomUUID(), removeOperation);
		expect(removedAgain.statusCode).toBe(201);
		expect(removedAgain.json().operation.changed).toBe(false);

		await store.pChangeMemberRole({
			accountId: dm.account.id,
			campaignId: campaign.id,
			membershipId: coDm.membership.id,
			role: "player",
			idempotencyKey: `effect-demote-${crypto.randomUUID()}`,
		});
		const eventCountBeforeRetry = store._events.length;
		const deniedRetry = await postAction(coDm.session, removeCommandId, removeOperation);
		expect(deniedRetry.statusCode).toBe(403);
		expect(deniedRetry.json()).toEqual({error: "OPERATION_FORBIDDEN"});
		expect(store._events).toHaveLength(eventCountBeforeRetry);
	});

	it("applies DM-direct spell groups and temporary hit points with role, protocol, bound and privacy fences", async () => {
		const {campaign, dm, coDm, source, target, characters} = await setup({targetData: DERIVED_TARGET_DATA});
		const targetId = characters.target.id;
		const postAction = (session, commandId, operation, protocolVersion = "7") => app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: semanticHeaders(session, commandId, protocolVersion),
			payload: {commandId, targetCharacterId: targetId, operation},
		});
		const getSpellOperation = (kind, name, extra = {}) => ({
			kind,
			version: 2,
			arguments: {group: {kind: "spell", ref: {name, source: "XPHB"}}, mechanicsVersion: "hub-effect-mechanics-v1", ...extra},
		});
		const getTempOperation = amount => ({kind: "hp.temp_grant", version: 2, arguments: {amount}});
		const getTarget = () => store._characters.get(targetId).data;

		const metadata = (await app.inject({method: "GET", url: "/api/meta"})).json();
		expect(metadata.effectGroups.groups).toEqual(expect.arrayContaining([
			{kind: "spell", name: "Shield of Faith", source: "XPHB", key: "spell:shield of faith|xphb"},
			{kind: "spell", name: "Aid", source: "XPHB", key: "spell:aid|xphb", castLevel: {min: 2, isRequired: true}},
		]));

		for (const operation of [getSpellOperation("effect_group.apply", "Shield of Faith"), getTempOperation(5)]) {
			const playerDenied = await postAction(target.session, crypto.randomUUID(), operation);
			expect(playerDenied.statusCode).toBe(403);
			expect(playerDenied.json()).toEqual({error: "OPERATION_FORBIDDEN"});
			const oldProtocol = await postAction(dm, crypto.randomUUID(), operation, "6");
			expect(oldProtocol.statusCode).toBe(426);
		}
		for (const operation of [
			getTempOperation(0),
			getTempOperation(201),
			getTempOperation(2.5),
			{kind: "hp.temp_grant", version: 2, arguments: {amount: 5, temp: 5}},
			{kind: "hp.temp_grant", version: 1, arguments: {amount: 5}},
			getSpellOperation("effect_group.apply", "Aid", {choice: {castLevel: 10}}),
		]) {
			const rejected = await postAction(dm, crypto.randomUUID(), operation);
			expect(rejected.statusCode).toBe(400);
		}
		const unsupported = await postAction(dm, crypto.randomUUID(), getSpellOperation("effect_group.apply", "Heroism"));
		expect(unsupported.statusCode).toBe(422);
		// The peer's maximum is hand-entered, so the Sheet would re-derive it from (absent) class levels.
		const sourceId = characters.source.id;
		const sourceRevision = store._characters.get(sourceId).revision;
		for (const name of ["Aid", "Shield of Faith"]) {
			const commandId = crypto.randomUUID();
			const notDerived = await app.inject({
				method: "POST",
				url: `/api/campaigns/${campaign.id}/actions`,
				headers: semanticHeaders(dm, commandId, "7"),
				payload: {commandId, targetCharacterId: sourceId, operation: getSpellOperation("effect_group.apply", name, name === "Aid" ? {choice: {castLevel: 3}} : {})},
			});
			expect(notDerived.statusCode).toBe(409);
			expect(notDerived.json()).toMatchObject({error: "OPERATION_HP_MAX_NOT_DERIVED"});
		}
		expect(store._characters.get(sourceId).revision).toBe(sourceRevision);
		expect(store._characters.get(sourceId).data.hp).toEqual({current: 14, max: 20, temp: 0});

		const aid = await postAction(dm, crypto.randomUUID(), getSpellOperation("effect_group.apply", "Aid", {choice: {castLevel: 3}}));
		expect(aid.statusCode).toBe(201);
		expect(getTarget().hp).toMatchObject({current: 15, max: 20, temp: 0});
		const aidRemoved = await postAction(dm, crypto.randomUUID(), getSpellOperation("effect_group.remove", "Aid"));
		expect(aidRemoved.statusCode).toBe(201);
		expect(getTarget().hp).toMatchObject({current: 10, max: 10, temp: 0});

		const shield = await postAction(dm, crypto.randomUUID(), getSpellOperation("effect_group.apply", "Shield of Faith"));
		expect(shield.statusCode).toBe(201);
		expect(getTarget().conditions).toEqual([]);
		expect(getTarget().namedModifiers).toEqual([expect.objectContaining({type: "ac", value: 2, effectGroup: expect.objectContaining({kind: "spell"})})]);

		const grantCommandId = crypto.randomUUID();
		const granted = await postAction(coDm.session, grantCommandId, getTempOperation(8));
		expect(granted.statusCode).toBe(201);
		expect(granted.json().operation).not.toHaveProperty("changed");
		expect(getTarget().hp).toMatchObject({current: 10, max: 10, temp: 8});
		const grantEvent = store._events.find(event => event.id === granted.json().eventIds[0]);
		expect(grantEvent.visibleAccountIds).toEqual(expect.arrayContaining([dm.account.id, target.session.account.id]));
		expect(grantEvent.visibleAccountIds).not.toContain(source.session.account.id);
		const lower = await postAction(dm, crypto.randomUUID(), getTempOperation(3));
		expect(lower.statusCode).toBe(201);
		expect(lower.json().operation.changed).toBe(false);
		expect(getTarget().hp.temp).toBe(8);
		expect((await postAction(dm, crypto.randomUUID(), getTempOperation(12))).statusCode).toBe(201);
		expect(getTarget().hp).toMatchObject({current: 10, max: 10, temp: 12});

		const ownerEvents = await app.inject({method: "GET", url: `/api/campaigns/${campaign.id}/events?afterSequence=0`, headers: readHeaders(target.session, "7")});
		expect(ownerEvents.body).toContain("hp.temp_grant");
		const ownerOldProtocol = await app.inject({method: "GET", url: `/api/characters/${targetId}`, headers: readHeaders(target.session, "6")});
		expect(ownerOldProtocol.statusCode).toBe(426);
		for (const protocolVersion of ["6", "7"]) {
			const peerEvents = await app.inject({method: "GET", url: `/api/campaigns/${campaign.id}/events?afterSequence=0`, headers: readHeaders(source.session, protocolVersion)});
			expect(peerEvents.statusCode).toBe(200);
			expect(peerEvents.body).not.toContain("hp.temp_grant");
			expect(peerEvents.body).not.toContain("effect_group.");
			expect(peerEvents.body).not.toContain("Shield of Faith");
		}

		const removed = await postAction(dm, crypto.randomUUID(), getSpellOperation("effect_group.remove", "Shield of Faith"));
		expect(removed.statusCode).toBe(201);
		expect(getTarget().namedModifiers).toEqual([]);

		// A temporary hit point grant alone sets no data marker; its version-2 history still fences protocol 6.
		const sourceProtocol6 = await app.inject({method: "GET", url: `/api/characters/${sourceId}`, headers: readHeaders(source.session, "6")});
		expect(sourceProtocol6.statusCode).toBe(200);
		const sourceCommandId = crypto.randomUUID();
		const sourceGrant = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: semanticHeaders(dm, sourceCommandId, "7"),
			payload: {commandId: sourceCommandId, targetCharacterId: sourceId, operation: getTempOperation(4)},
		});
		expect(sourceGrant.statusCode).toBe(201);
		expect(store._characters.get(sourceId).data.hp).toEqual({current: 14, max: 20, temp: 4});
		expect(Object.keys(store._characters.get(sourceId).data).filter(key => key.startsWith("_hub"))).toEqual([]);
		expect((await app.inject({method: "GET", url: `/api/characters/${sourceId}`, headers: readHeaders(source.session, "6")})).statusCode).toBe(426);

		await store.pChangeMemberRole({
			accountId: dm.account.id,
			campaignId: campaign.id,
			membershipId: coDm.membership.id,
			role: "player",
			idempotencyKey: `temp-demote-${crypto.randomUUID()}`,
		});
		const eventCountBeforeRetry = store._events.length;
		const deniedRetry = await postAction(coDm.session, grantCommandId, getTempOperation(8));
		expect(deniedRetry.statusCode).toBe(403);
		expect(deniedRetry.json()).toEqual({error: "OPERATION_FORBIDDEN"});
		expect(store._events).toHaveLength(eventCountBeforeRetry);
	});

	it("publishes live protocol-7 operation events to the owner and DMs but never to a peer", async () => {
		const {campaign, dm, coDm, source, target, characters} = await setup({targetData: DERIVED_TARGET_DATA});
		const targetId = characters.target.id;
		const realtime = new HubRealtime({store});
		const connect = ({session, membership, role}) => {
			const socket = new MemoryRealtimeSocket();
			realtime.addConnection({
				socket,
				account: {id: session.account.id, displayName: session.account.displayName},
				session: {id: getActiveMemorySessionId(session.account.id)},
				membership: {id: membership.id, role},
				campaignId: campaign.id,
				protocolVersion: "7",
			});
			socket.sent.length = 0;
			return socket;
		};
		const ownerSocket = connect({session: target.session, membership: target.membership, role: "player"});
		const peerSocket = connect({session: source.session, membership: source.membership, role: "player"});
		const coDmSocket = connect({session: coDm.session, membership: coDm.membership, role: "co_dm"});

		const eventIds = [];
		for (const operation of [
			{kind: "named_modifier.add", version: 2, arguments: {modifier: {name: "Live ward", type: "ac", value: 1}}},
			{kind: "effect_group.apply", version: 2, arguments: {group: {kind: "spell", ref: {name: "Shield of Faith", source: "XPHB"}}, mechanicsVersion: "hub-effect-mechanics-v1"}},
			{kind: "hp.temp_grant", version: 2, arguments: {amount: 4}},
		]) {
			const commandId = crypto.randomUUID();
			const response = await app.inject({
				method: "POST",
				url: `/api/campaigns/${campaign.id}/actions`,
				headers: semanticHeaders(dm, commandId, "7"),
				payload: {commandId, targetCharacterId: targetId, operation},
			});
			expect(response.statusCode).toBe(201);
			eventIds.push(...response.json().eventIds);
		}
		for (const eventId of eventIds) await realtime.pPublishEvent(store._events.find(event => event.id === eventId));

		const getDelivered = socket => socket.sent
			.filter(message => message.type === "event" && message.event.type === "character.operation.applied")
			.map(message => message.event);
		for (const socket of [ownerSocket, coDmSocket]) {
			expect(socket.closed).toEqual([]);
			expect(getDelivered(socket).map(event => event.payload.operation.kind)).toEqual(["named_modifier.add", "effect_group.apply", "hp.temp_grant"]);
			expect(getDelivered(socket).every(event => event.visibleAccountIds === null)).toBe(true);
		}
		expect(peerSocket.closed).toEqual([]);
		expect(getDelivered(peerSocket)).toEqual([]);
		expect(JSON.stringify(peerSocket.sent)).not.toContain("Live ward");
	});

	it("shapes named-modifier exact retries and event replay by current role after demotion, re-promotion, and owner removal", async () => {
		const {campaign, dm, coDm, source, target, characters} = await setup();
		const privateNote = "Co-DM private modifier note";
		const coDmCommandId = crypto.randomUUID();
		const coDmBody = {
			commandId: coDmCommandId,
			targetCharacterId: characters.target.id,
			operation: {
				kind: "named_modifier.add",
				version: 2,
				arguments: {modifier: {name: "Co-DM ward", type: "ac", value: 1, note: privateNote}},
			},
		};
		const applied = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: semanticHeaders(coDm.session, coDmCommandId, "7"),
			payload: coDmBody,
		});
		expect(applied.statusCode).toBe(201);
		const appliedEventId = applied.json().eventIds[0];
		for (const player of [source, target]) {
			const playerCommandId = crypto.randomUUID();
			const denied = await app.inject({
				method: "POST",
				url: `/api/campaigns/${campaign.id}/actions`,
				headers: semanticHeaders(player.session, playerCommandId, "7"),
				payload: {...coDmBody, commandId: playerCommandId},
			});
			expect(denied.statusCode).toBe(403);
			expect(denied.json()).toEqual({error: "OPERATION_FORBIDDEN"});
		}
		expect(store._characters.get(characters.target.id).data.namedModifiers).toHaveLength(1);
		const getEventsText = async session => {
			const response = await app.inject({
				method: "GET",
				url: `/api/campaigns/${campaign.id}/events?afterSequence=0`,
				headers: readHeaders(session, "7"),
			});
			return {statusCode: response.statusCode, text: response.body, events: response.json().events || []};
		};
		const realtime = new HubRealtime({store});
		const pResyncAs = async ({session, membership, role}) => {
			const socket = new MemoryRealtimeSocket();
			realtime.addConnection({
				socket,
				account: {id: session.account.id, displayName: session.account.displayName},
				session: {id: getActiveMemorySessionId(session.account.id)},
				membership: {id: membership.id, role},
				campaignId: campaign.id,
				protocolVersion: "7",
			});
			socket.emit("message", Buffer.from(JSON.stringify({type: "resync", afterSequence: 0})));
			for (let attempt = 0; attempt < 50 && !socket.sent.some(message => message.type === "resync") && !socket.closed.length; attempt++) {
				await new Promise(resolve => setTimeout(resolve, 5));
			}
			const sent = [...socket.sent];
			if (socket.readyState === 1) socket.close(1000, "test complete");
			return {sent, closed: socket.closed, text: JSON.stringify(sent)};
		};

		const asCoDm = await getEventsText(coDm.session);
		expect(asCoDm.events.map(event => event.id)).toContain(appliedEventId);
		expect(asCoDm.text).toContain(privateNote);
		const coDmSocket = await pResyncAs({session: coDm.session, membership: coDm.membership, role: "co_dm"});
		expect(coDmSocket.text).toContain(privateNote);
		const asSource = await getEventsText(source.session);
		expect(asSource.events.map(event => event.id)).not.toContain(appliedEventId);
		expect(asSource.text).not.toContain(privateNote);
		expect(asSource.text).not.toContain("named_modifier.");
		const sourceSocket = await pResyncAs({session: source.session, membership: source.membership, role: "player"});
		expect(sourceSocket.text).not.toContain(privateNote);
		expect(sourceSocket.text).not.toContain("named_modifier.");

		await store.pChangeMemberRole({
			accountId: dm.account.id,
			campaignId: campaign.id,
			membershipId: coDm.membership.id,
			role: "player",
			idempotencyKey: `f6-demote-${crypto.randomUUID()}`,
		});
		const eventCountBeforeRetry = store._events.length;
		const revisionBeforeRetry = store._characters.get(characters.target.id).revision;
		const deniedRetry = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: semanticHeaders(coDm.session, coDmCommandId, "7"),
			payload: coDmBody,
		});
		expect(deniedRetry.statusCode).toBe(403);
		expect(deniedRetry.json()).toEqual({error: "OPERATION_FORBIDDEN"});
		expect(deniedRetry.body).not.toContain(privateNote);
		expect(store._events).toHaveLength(eventCountBeforeRetry);
		expect(store._characters.get(characters.target.id).revision).toBe(revisionBeforeRetry);
		const demotedHttp = await getEventsText(coDm.session);
		expect(demotedHttp.statusCode).toBe(200);
		expect(demotedHttp.events.map(event => event.id)).not.toContain(appliedEventId);
		expect(demotedHttp.text).not.toContain(privateNote);
		expect(demotedHttp.text).not.toContain("named_modifier.");
		// The socket still carries the stale co_dm role; replay must be shaped by the store's current role.
		const demotedSocket = await pResyncAs({session: coDm.session, membership: coDm.membership, role: "co_dm"});
		expect(demotedSocket.closed).toEqual([{code: 1000, reason: "test complete"}]);
		expect(demotedSocket.text).not.toContain(privateNote);
		expect(demotedSocket.text).not.toContain("named_modifier.");
		for (const url of [
			`/api/campaigns/${campaign.id}/character-projections`,
			`/api/campaigns/${campaign.id}/snapshot`,
		]) {
			const response = await app.inject({method: "GET", url, headers: readHeaders(coDm.session, "7")});
			expect(response.statusCode).toBe(200);
			expect(response.body).not.toContain(privateNote);
		}

		await store.pChangeMemberRole({
			accountId: dm.account.id,
			campaignId: campaign.id,
			membershipId: coDm.membership.id,
			role: "co_dm",
			idempotencyKey: `f6-promote-${crypto.randomUUID()}`,
		});
		const restoredRetry = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: semanticHeaders(coDm.session, coDmCommandId, "7"),
			payload: coDmBody,
		});
		expect(restoredRetry.statusCode).toBe(201);
		expect(restoredRetry.json()).toEqual(applied.json());
		expect(store._events).toHaveLength(eventCountBeforeRetry + 1);
		expect(store._characters.get(characters.target.id).data.namedModifiers).toHaveLength(1);
		expect((await getEventsText(coDm.session)).events.map(event => event.id)).toContain(appliedEventId);

		const dmCommandId = crypto.randomUUID();
		const dmBody = {
			commandId: dmCommandId,
			targetCharacterId: characters.target.id,
			operation: {kind: "named_modifier.add", version: 2, arguments: {modifier: {name: "DM ward", type: "ac", value: 2, note: privateNote}}},
		};
		const dmApplied = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: semanticHeaders(dm, dmCommandId, "7"),
			payload: dmBody,
		});
		expect(dmApplied.statusCode).toBe(201);
		await store.pRemoveMember({
			accountId: dm.account.id,
			campaignId: campaign.id,
			membershipId: target.membership.id,
			idempotencyKey: `f6-remove-target-${crypto.randomUUID()}`,
		});
		const removedOwnerEvents = await app.inject({
			method: "GET",
			url: `/api/campaigns/${campaign.id}/events?afterSequence=0`,
			headers: readHeaders(target.session, "7"),
		});
		expect([403, 404]).toContain(removedOwnerEvents.statusCode);
		expect(removedOwnerEvents.body).not.toContain(privateNote);
		const eventCountBeforeDmRetry = store._events.length;
		const dmRetry = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: semanticHeaders(dm, dmCommandId, "7"),
			payload: dmBody,
		});
		expect(store._events).toHaveLength(eventCountBeforeDmRetry);
		// The character left the campaign with its owner, so the DM's historical receipt is not replayed.
		expect(dmRetry.statusCode).toBe(404);
		expect(dmRetry.json()).toEqual({error: "CHARACTER_NOT_FOUND"});
		expect(dmRetry.body).not.toContain(privateNote);
		expect(store._characters.get(characters.target.id).campaignId).toBeNull();
		const dmEvents = await getEventsText(dm);
		expect(dmEvents.events.map(event => event.id)).toEqual(expect.arrayContaining([appliedEventId, dmApplied.json().eventIds[0]]));
		expect((await getEventsText(source.session)).text).not.toContain(privateNote);
	});

	it("admits each closed direct-operation variant over HTTP and rejects malformed or cross-version envelopes atomically", async () => {
		const {campaign, dm, characters} = await setup();
		const requests = [
			{protocol: "6", operation: {kind: "hp.damage", version: 1, arguments: {amount: 1}}},
			{protocol: "6", operation: {kind: "hp.heal", version: 1, arguments: {amount: 1}}},
			{protocol: "6", operation: {kind: "condition.add", version: 1, arguments: {condition: {name: "Poisoned", source: "PHB"}}}},
			{protocol: "6", operation: {kind: "condition.remove", version: 1, arguments: {condition: {name: "Poisoned", source: "PHB"}}}},
			{protocol: "6", operation: {kind: "spell_slot.spend", version: 1, arguments: {level: 1, amount: 1}}},
			{protocol: "6", operation: {kind: "spell_slot.restore", version: 1, arguments: {level: 1, amount: 1}}},
			{protocol: "7", operation: {kind: "named_modifier.add", version: 2, arguments: {modifier: {name: "Route check", type: "ac", value: 0}}}},
		];
		let modifierId;
		for (const request of requests) {
			const commandId = crypto.randomUUID();
			const response = await app.inject({
				method: "POST",
				url: `/api/campaigns/${campaign.id}/actions`,
				headers: semanticHeaders(dm, commandId, request.protocol),
				payload: {commandId, targetCharacterId: characters.target.id, operation: request.operation},
			});
			expect(response.statusCode).toBe(201);
			if (request.operation.kind === "named_modifier.add") modifierId = response.json().operation.operationId;
		}

		const updateCommandId = crypto.randomUUID();
		const update = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: semanticHeaders(dm, updateCommandId, "7"),
			payload: {
				commandId: updateCommandId,
				targetCharacterId: characters.target.id,
				operation: {
					kind: "named_modifier.update",
					version: 2,
					arguments: {
						modifierId,
						updates: {
							value: 0,
							note: null,
							conditional: null,
							duration: null,
							enabled: false,
							advantage: false,
							setMinimum: null,
							bonusDie: null,
							abilityMod: null,
						},
					},
				},
			},
		});
		expect(update.statusCode).toBe(201);
		const removeCommandId = crypto.randomUUID();
		const remove = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: semanticHeaders(dm, removeCommandId, "7"),
			payload: {
				commandId: removeCommandId,
				targetCharacterId: characters.target.id,
				operation: {kind: "named_modifier.remove", version: 2, arguments: {modifierId}},
			},
		});
		expect(remove.statusCode).toBe(201);

		const damageCommandId = crypto.randomUUID();
		const damageAdd = await app.inject({
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: semanticHeaders(dm, damageCommandId, "7"),
			payload: {
				commandId: damageCommandId,
				targetCharacterId: characters.target.id,
				operation: {
					kind: "named_modifier.add",
					version: 2,
					arguments: {modifier: {name: "Flat damage", type: "damage", value: 1}},
				},
			},
		});
		expect(damageAdd.statusCode).toBe(201);
		const damageModifierId = damageAdd.json().operation.operationId;

		const revisionBefore = store._characters.get(characters.target.id).revision;
		const targetBefore = JSON.stringify(store._characters.get(characters.target.id));
		const eventCountBefore = store._events.length;
		const outboxCountBefore = store._outbox.length;
		const operationCountBefore = store._semanticOperations.size;
		const commandCountBefore = store._semanticOperationCommands.size;
		const receiptCountBefore = store._commandReceipts.size;
		for (const operation of [
			{kind: "named_modifier.unknown", version: 2, arguments: {}},
			{kind: "named_modifier.add", version: 1, arguments: {modifier: {name: "Wrong version", type: "ac", value: 1}}},
			{kind: "named_modifier.add", version: 2, arguments: {modifier: {name: "Bad field", type: "ac", value: 1, unknown: true}}},
			{kind: "named_modifier.add", version: 2, arguments: {modifier: {name: "Bad target", type: "hp:max", value: 1}}},
			{kind: "named_modifier.add", version: 2, arguments: {modifier: {name: "Inert target", type: "attack:spell", value: 1}}},
			{kind: "named_modifier.add", version: 2, arguments: {modifier: {name: "Wrong condition target", type: "ac", value: 1, conditional: "while raging"}}},
			{kind: "named_modifier.add", version: 2, arguments: {modifier: {name: "Wrong damage scaling", type: "damage", value: 1, perLevel: true}}},
			{kind: "named_modifier.update", version: 2, arguments: {modifierId: damageModifierId, updates: {perLevel: true}}},
			{kind: "hp.damage", version: 1, arguments: {amount: 1, unknown: true}},
		]) {
			const commandId = crypto.randomUUID();
			const response = await app.inject({
				method: "POST",
				url: `/api/campaigns/${campaign.id}/actions`,
				headers: semanticHeaders(dm, commandId, "7"),
				payload: {commandId, targetCharacterId: characters.target.id, operation},
			});
			expect(response.statusCode).toBe(400);
		}
		expect(store._characters.get(characters.target.id).revision).toBe(revisionBefore);
		expect(JSON.stringify(store._characters.get(characters.target.id))).toBe(targetBefore);
		expect(store._events).toHaveLength(eventCountBefore);
		expect(store._outbox).toHaveLength(outboxCountBefore);
		expect(store._semanticOperations.size).toBe(operationCountBefore);
		expect(store._semanticOperationCommands.size).toBe(commandCountBefore);
		expect(store._commandReceipts.size).toBe(receiptCountBefore);
	});
});

describe("production semantic operation registry", () => {
	it("derives a deterministic, standard-slot Cure Wounds operation", () => {
		const registry = createSemanticOperationRegistry();
		const targetRef = crypto.randomUUID();
		const input = {
			sourceCharacter: {
				id: crypto.randomUUID(),
				data: {
					abilities: {wis: 16},
					abilityBonuses: {wis: 0},
					classes: [{name: "Cleric", source: "PHB", level: 1, casterProgression: "full", spellcastingAbility: "wis"}],
					spellcasting: {
						ability: "wis",
						spellsKnown: [{name: "Cure Wounds", source: "PHB", level: 1, prepared: true, sourceClass: "Cleric"}],
						spellSlots: {1: {current: 1, max: 1}},
					},
				},
			},
			targetCharacter: {id: crypto.randomUUID(), targetRef, data: {}},
			targetRef,
			sourceEntity: {type: "spell", uid: "cure wounds|phb", version: "phb-2014-v1"},
			effectTemplateId: "spell.cure-wounds.heal",
			choice: {castLevel: 1},
			sourceProfile: {},
			targetProfile: {},
			effectResolutionSeed: "ab".repeat(32),
		};
		const first = registry.derive(input);
		const second = registry.derive(input);
		expect(second).toEqual(first);
		expect(first.sourceCost).toEqual({
			version: 1,
			components: [{kind: "spell_slot", pool: "standard", level: 1, amount: 1}],
		});
		expect(first.operation).toMatchObject({kind: "hp.heal", arguments: {amount: expect.any(Number)}});
	});

	it.each([
		["unprepared", [{name: "Cure Wounds", source: "PHB", level: 1, sourceClass: "Cleric"}], []],
		["innate", [], [{name: "Cure Wounds", source: "PHB", level: 1}]],
		["unattributed", [{name: "Cure Wounds", source: "PHB", level: 1, prepared: true}], []],
		["feat-granted", [{name: "Cure Wounds", source: "PHB", level: 1, prepared: true, sourceType: "feat"}], []],
		["race-granted", [{name: "Cure Wounds", source: "PHB", level: 1, prepared: true, sourceType: "race"}], []],
		["item-granted", [{name: "Cure Wounds", source: "PHB", level: 1, prepared: true, sourceType: "item"}], []],
	])("rejects %s Cure Wounds entries that are not currently usable class spells", (_label, spellsKnown, innateSpells) => {
		const registry = createSemanticOperationRegistry();
		expect(() => registry.derive({
			sourceCharacter: {
				id: crypto.randomUUID(),
				data: {
					abilities: {wis: 16},
					abilityBonuses: {wis: 0},
					classes: [{name: "Cleric", source: "PHB", level: 1, casterProgression: "full", spellcastingAbility: "wis"}],
					spellcasting: {
						ability: "wis",
						spellsKnown,
						innateSpells,
						spellSlots: {1: {current: 1, max: 1}},
					},
				},
			},
			targetCharacter: {id: crypto.randomUUID(), targetRef: "target-ref", data: {}},
			targetRef: "target-ref",
			sourceEntity: {type: "spell", uid: "cure wounds|phb", version: "phb-2014-v1"},
			effectTemplateId: "spell.cure-wounds.heal",
			choice: {castLevel: 1},
			sourceProfile: {},
			targetProfile: {},
			effectResolutionSeed: "ab".repeat(32),
		})).toThrow(expect.objectContaining({code: "SOURCE_OR_TARGET_UNAVAILABLE"}));
	});

	it("supports a positively attributed known class spell", () => {
		const registry = createSemanticOperationRegistry();
		const targetCharacter = {id: crypto.randomUUID(), targetRef: "target-ref", data: {}};
		const derived = registry.derive({
			sourceCharacter: {
				id: crypto.randomUUID(),
				data: {
					abilities: {cha: 16},
					abilityBonuses: {cha: 0},
					classes: [{name: "Bard", source: "PHB", level: 1, casterProgression: "full", spellcastingAbility: "cha"}],
					spellcasting: {
						ability: "wis",
						spellsKnown: [{
							name: "Cure Wounds",
							source: "PHB",
							level: 1,
							sourceClass: "Bard",
							sourceFeature: "Spells Known",
						}],
						spellSlots: {1: {current: 1, max: 1}},
					},
				},
			},
			targetCharacter,
			targetRef: targetCharacter.targetRef,
			sourceEntity: {type: "spell", uid: "cure wounds|phb", version: "phb-2014-v1"},
			effectTemplateId: "spell.cure-wounds.heal",
			choice: {castLevel: 1},
			sourceProfile: {},
			targetProfile: {},
			effectResolutionSeed: "ef".repeat(32),
		});
		expect(derived.operation).toMatchObject({kind: "hp.heal", arguments: {amount: expect.any(Number)}});
	});

	it("uses the owning class ability and the sheet's effective ability-score channels", () => {
		const registry = createSemanticOperationRegistry();
		const sourceCharacter = {
			id: crypto.randomUUID(),
			data: {
				abilities: {int: 18, wis: 10},
				abilityBonuses: {wis: 0},
				classes: [
					{name: "Wizard", source: "PHB", level: 1, casterProgression: "full", spellcastingAbility: "int"},
					{name: "Cleric", source: "PHB", level: 1, casterProgression: "full", spellcastingAbility: "wis"},
				],
				customModifiers: {abilityScores: {wis: 2}, abilityScoreStatic: {wis: 20}},
				directAbilityBonuses: {wis: 2},
				itemAbilityOverrides: {bonus: {wis: 2}, static: {wis: 19}},
				activeStates: [{
					active: true,
					customEffects: [{type: "abilityDamage", target: "wis", value: 2}],
				}],
				spellcasting: {
					ability: "int",
					spellsKnown: [{
						name: "Cure Wounds",
						source: "PHB",
						level: 1,
						prepared: true,
						sourceClass: "Cleric",
					}],
					spellSlots: {1: {current: 1, max: 1}},
				},
			},
		};
		const targetCharacter = {id: crypto.randomUUID(), targetRef: "target-ref", data: {}};
		const derive = character => registry.derive({
			sourceCharacter: character,
			targetCharacter,
			targetRef: targetCharacter.targetRef,
			sourceEntity: {type: "spell", uid: "cure wounds|phb", version: "phb-2014-v1"},
			effectTemplateId: "spell.cure-wounds.heal",
			choice: {castLevel: 1},
			sourceProfile: {},
			targetProfile: {},
			effectResolutionSeed: "cd".repeat(32),
		}).operation.arguments.amount;
		const baseline = structuredClone(sourceCharacter);
		baseline.data.customModifiers = {};
		baseline.data.directAbilityBonuses = {};
		baseline.data.itemAbilityOverrides = {};
		baseline.data.activeStates = [];

		expect(derive(sourceCharacter) - derive(baseline)).toBe(4);
	});
});
