// Protocol-7 recovery qualification scenarios. Like workflows.mjs this module runs on both sides of the
// qualification: the candidate (M) writes version-2 named-modifier history and the mandatory catalog-2
// rules/stash fixture with its own code, and the fallback (B) recovers and replays that history inside its
// exact BFF image, once per stash switch leg (see PROTOCOL_7_LEGS). Node built-ins and siblings only, so it
// can be mounted read-only into any Hub BFF image; stores, HTTP and cookie signing are injected.
import crypto from "node:crypto";
import {
	ENTITY_VERSION,
	HttpActorClient,
	QUALIFICATION_APP_ORIGIN,
	QualificationFailure,
	Recorder,
	SPELL,
	Scenario,
	getSpellSourceData,
	pCreateActor,
	pExpectStoreError,
} from "./workflows.mjs";
import {NAMED_MODIFIER_PROTOCOL_MARKER, PROTOCOL_7_LEGS, PROTOCOL_7_WORKFLOW_KEYS, assertKindTableCovers} from "./p7-contract.mjs";
import {DM_TYPED_ACTIONS_CAPABILITY} from "./named-modifier-kinds.mjs";

export const PROTOCOL_7_HANDOFF_SCHEMA_VERSION = 1;
const PROTOCOL_7 = "7";
const PROTOCOL_6 = "6";
const STASH_CAPABILITY = "party_stash.self_service_withdraw.v1";
const STASH_SEED_GP = 20;
const OPERATION_APPLIED_EVENT = "character.operation.applied";

/* ------------------------------------------------ Shared ------------------------------------------------- */

/**
 * The catalog-1, historical catalog-2 and active catalog-2 policies, built from the candidate's own rules
 * module so the fixture stores exactly what the candidate's editor would publish.
 */
export function getProtocol7Policies (rules) {
	const definition = rules.CAMPAIGN_RULES_CATALOG.find(rule => rule.id === rules.CAMPAIGN_PEER_TARGETING_RULE_ID);
	if (!definition) throw new Error("The candidate rules catalog does not define the peer-targeting rule.");
	const getPeerTargetingOff = policy => {
		const next = structuredClone(policy);
		next.rules = (next.rules || []).filter(rule => rule?.id !== definition.id);
		next.rules.push({id: definition.id, ruleSchemaVersion: definition.ruleSchemaVersion, mode: "enforced", parameters: {[definition.parameter.key]: false}});
		return next;
	};
	const catalog1 = rules.createDefaultCampaignRulesPolicy();
	return {
		catalog1,
		catalog2Extra: rules.withCampaignStashWithdrawalPolicy(getPeerTargetingOff(catalog1), {enabled: false}),
		catalog2Active: rules.withCampaignStashWithdrawalPolicy(getPeerTargetingOff(catalog1), {enabled: true}),
		peerTargetingRuleId: rules.CAMPAIGN_PEER_TARGETING_RULE_ID,
		stashRuleId: rules.CAMPAIGN_STASH_SELF_SERVICE_RULE_ID,
	};
}

/** The owner-owned Fighter-1 target; `overrides` replaces whole top-level fields (counter pools, class, hp). */
function getTargetData (name, overrides = {}) {
	return {
		name,
		abilities: {str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10},
		abilityBonuses: {str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0},
		classes: [{name: "Fighter", source: "XPHB", level: 1}],
		features: [],
		inventory: [],
		conditions: [],
		namedModifiers: [],
		currency: {gp: 0},
		hp: {current: 5, max: 10, temp: 0},
		...overrides,
	};
}

function getCampaignUrl (campaignId, suffix = "") {
	return `/api/campaigns/${campaignId}${suffix}`;
}

function getProtocolHeaders (protocolVersion, idempotencyKey = null) {
	return {"x-hub-protocol-version": protocolVersion, ...(idempotencyKey ? {"idempotency-key": idempotencyKey} : {})};
}

function getActionStep ({campaignId, targetId, kind, args}) {
	const commandId = crypto.randomUUID();
	return {
		method: "POST",
		url: getCampaignUrl(campaignId, "/actions"),
		headers: getProtocolHeaders(PROTOCOL_7, commandId),
		payload: {commandId, targetCharacterId: targetId, operation: {kind, version: 2, arguments: args}},
	};
}

function getActionOutcome (response) {
	return {
		statusCode: response.statusCode,
		operationId: response.body?.operation?.operationId ?? null,
		status: response.body?.operation?.status ?? null,
		changed: response.body?.operation?.changed ?? null,
		eventIds: response.body?.eventIds ?? null,
	};
}

function getTransferOutcome (response) {
	const transfer = response.body?.transfer;
	return {statusCode: response.statusCode, transferId: transfer?.id ?? null, status: transfer?.status ?? null, intent: transfer?.intent ?? null};
}

async function pJoin (store, dm, actor, campaignId) {
	const tokenHash = crypto.randomBytes(32).toString("hex");
	await store.pCreateInvite({accountId: dm.accountId, campaignId, role: "player", tokenHash, expiresAt: new Date(Date.now() + 600_000), maxUses: 1, idempotencyKey: crypto.randomUUID()});
	await store.pRedeemInvite({accountId: actor.accountId, tokenHash, idempotencyKey: crypto.randomUUID()});
}

async function pCreateCharacter (store, owner, campaignId, data) {
	return (await store.pCreateCharacter({
		accountId: owner.accountId,
		campaignId,
		schemaVersion: 1,
		clientImportId: crypto.randomUUID(),
		idempotencyKey: crypto.randomUUID(),
		data,
	})).character;
}

async function pReadCharacter (http, actor, characterId, protocolVersion = PROTOCOL_7) {
	return http.pSend(actor, {method: "GET", url: `/api/characters/${characterId}`, headers: getProtocolHeaders(protocolVersion)});
}

/** Pages a viewer's campaign events by the server's raw scanned sequence marker. */
async function pReadEvents (http, actor, campaignId, protocolVersion = PROTOCOL_7) {
	const events = [];
	let afterSequence = 0;
	for (let page = 0; page < 1_000; ++page) {
		const response = await http.pSend(actor, {method: "GET", url: getCampaignUrl(campaignId, `/events?afterSequence=${afterSequence}&limit=500`), headers: getProtocolHeaders(protocolVersion)});
		if (response.statusCode !== 200) return {statusCode: response.statusCode, error: response.body?.error ?? null, events};
		events.push(...(response.body?.events || []));
		if (!response.body?.replay?.hasMore) return {statusCode: 200, error: null, events};
		afterSequence = response.body.replay.scannedThroughSequence;
	}
	throw new QualificationFailure("Campaign event replay did not terminate.");
}

function getCharacterData (response) {
	return response.body?.projection?.character?.data ?? null;
}

/* ------------------------------------------- Candidate (M) side ------------------------------------------ */

/**
 * Writes the protocol-7 history with the candidate's own code: one table row per declared kind through the
 * candidate's HTTP surface, and the catalog-2 rules and stash fixture. `pRequest` must reach an app built
 * with both the rules-policy and self-service stash switches on. Returns the handoff block the fallback
 * legs replay.
 */
export async function pRunProtocol7HandoffWrites ({store, pRequest, sign, cookieSecret, kinds, kindTable, policies, legacyPeerTargetingKey = false, log = () => {}}) {
	assertKindTableCovers(kinds, kindTable);
	const recorder = new Recorder(log);
	const http = new HttpActorClient({pRequest, sign, cookieSecret, origin: QUALIFICATION_APP_ORIGIN});
	const actors = {};
	for (const label of ["p7-dm", "p7-owner", "p7-peer"]) actors[label] = await pCreateActor(store, label);
	const dm = actors["p7-dm"];
	const owner = actors["p7-owner"];
	const peer = actors["p7-peer"];
	const campaignId = (await store.pCreateCampaign({accountId: dm.accountId, name: "Protocol-7 qualification", idempotencyKey: crypto.randomUUID()})).campaign.id;
	await pJoin(store, dm, owner, campaignId);
	await pJoin(store, dm, peer, campaignId);

	// Fund the stash before any schema-2 policy is active: once one is, a carry-tracked character write must
	// carry its campaign rules basis. Named-modifier targets are created without carry tracking.
	const stashCharacter = await pCreateCharacter(store, owner, campaignId, {...getTargetData("Protocol-7 stash"), currency: {gp: STASH_SEED_GP}, carry: {schemaVersion: 1, status: "known"}});
	const party = await store.pGetPartyInventory({accountId: dm.accountId, campaignId});
	const deposit = await store.pProposeTransfer({
		accountId: owner.accountId,
		campaignId,
		sourceKind: "character",
		sourceId: stashCharacter.id,
		targetKind: "party_inventory",
		targetId: party.id,
		payload: {currency: {gp: STASH_SEED_GP}},
		idempotencyKey: {key: crypto.randomUUID(), requestHash: crypto.randomUUID()},
	});
	await store.pResolveTransfer({accountId: dm.accountId, campaignId, transferId: deposit.transfer.id, decision: "accept", idempotencyKey: {key: crypto.randomUUID(), requestHash: crypto.randomUUID()}});

	// Rules history: catalog 1, an optional legacy schema-1 row, a historical catalog-2 row and the active one.
	const pPublish = async (name, policy, expectedActiveRulesVersionId) => {
		const response = await http.pSend(dm, {
			method: "POST",
			url: getCampaignUrl(campaignId, "/rules-policy"),
			headers: getProtocolHeaders(PROTOCOL_7, crypto.randomUUID()),
			payload: {policy, expectedActiveRulesVersionId},
		});
		recorder.equal("candidate", `rules.${name}:published`, response.statusCode, 201);
		return response.body.rulesVersion;
	};
	const catalog1 = await pPublish("catalog1", policies.catalog1, null);
	recorder.equal("candidate", "rules.catalog1:catalog-version", catalog1.catalogVersion, 1);
	let legacy = null;
	if (legacyPeerTargetingKey) {
		legacy = (await store.pCreateRulesVersion({accountId: dm.accountId, campaignId, schemaVersion: 1, rules: {peerTargeting: false}, idempotencyKey: crypto.randomUUID()})).rulesVersion;
	}
	const catalog2Extra = await pPublish("catalog2-extra", policies.catalog2Extra, catalog1.id);
	const catalog2Active = await pPublish("catalog2-active", policies.catalog2Active, catalog2Extra.id);
	recorder.equal("candidate", "rules.catalog2:catalog-versions", [catalog2Extra.catalogVersion, catalog2Active.catalogVersion], [2, 2]);
	recorder.equal("candidate", "rules.catalog2-active:self-service", catalog2Active.policySummary?.inventory?.selfServiceWithdrawals, true);

	// Stash custody under the active catalog-2 policy: one self-service withdrawal and one approval-path transfer.
	const getWithdrawPayload = (gp, rulesVersionId, intent = "withdraw") => ({
		sourceKind: "party_inventory",
		sourceId: party.id,
		targetKind: "character",
		targetId: stashCharacter.id,
		rulesVersionId,
		payload: {currency: {gp}},
		...(intent ? {intent} : {}),
	});
	const withdrawStep = {method: "POST", url: getCampaignUrl(campaignId, "/transfers"), headers: getProtocolHeaders(PROTOCOL_7, crypto.randomUUID()), payload: getWithdrawPayload(3, catalog2Active.id)};
	const withdraw = getTransferOutcome(await http.pSend(owner, withdrawStep));
	recorder.equal("candidate", "stash.withdraw:committed", {statusCode: withdraw.statusCode, status: withdraw.status, intent: withdraw.intent}, {statusCode: 201, status: "committed", intent: "withdraw"});
	const requestStep = {method: "POST", url: getCampaignUrl(campaignId, "/transfers"), headers: getProtocolHeaders(PROTOCOL_7, crypto.randomUUID()), payload: getWithdrawPayload(2, catalog2Active.id, null)};
	const request = getTransferOutcome(await http.pSend(owner, requestStep));
	recorder.equal("candidate", "stash.request:proposed", {statusCode: request.statusCode, status: request.status}, {statusCode: 201, status: "proposed"});
	const resolveStep = {
		method: "POST",
		url: getCampaignUrl(campaignId, `/transfers/${request.transferId}/resolve`),
		headers: getProtocolHeaders(PROTOCOL_7, crypto.randomUUID()),
		payload: {decision: "accept", rulesVersionId: catalog2Active.id},
	};
	const resolve = getTransferOutcome(await http.pSend(dm, resolveStep));
	recorder.equal("candidate", "stash.request:accepted", {statusCode: resolve.statusCode, transferId: resolve.transferId, status: resolve.status}, {statusCode: 200, transferId: request.transferId, status: "committed"});

	// Version-2 named-modifier history: one table row per declared kind, every action recorded for replay.
	const kindRecords = {};
	const privateNotes = [];
	for (const kind of kinds) {
		const actions = [];
		const ctx = {
			pCreateTarget: async (label, overrides = {}) => (await pCreateCharacter(store, owner, campaignId, getTargetData(`Protocol-7 ${label}`, overrides))).id,
			pAction: async (label, targetId, actionKind, args) => {
				const step = getActionStep({campaignId, targetId, kind: actionKind, args});
				const response = await http.pSend(dm, step);
				recorder.equal("candidate", `${kind}.${label}:applied`, {statusCode: response.statusCode, status: response.body?.operation?.status}, {statusCode: 201, status: "applied"});
				actions.push({label, kind: actionKind, targetId, step, expected: getActionOutcome(response)});
				return response.body;
			},
			pReadData: async targetId => {
				const response = await pReadCharacter(http, dm, targetId);
				recorder.equal("candidate", `${kind}:dm-read`, response.statusCode, 200);
				return getCharacterData(response);
			},
			privateNote: label => {
				const note = `qualification-private-${label}-${crypto.randomUUID()}`;
				privateNotes.push(note);
				return note;
			},
			equal: (id, actual, expected) => recorder.equal("candidate", `${kind}.${id}`, actual, expected),
			check: (id, ok, detail) => recorder.check("candidate", `${kind}.${id}`, ok, detail),
		};
		const written = await kindTable[kind].write(ctx);
		if (!actions.some(action => action.kind === kind)) throw new QualificationFailure(`The ${kind} writer recorded no ${kind} action.`);
		kindRecords[kind] = {written, actions};
	}

	return {
		schemaVersion: PROTOCOL_7_HANDOFF_SCHEMA_VERSION,
		appOrigin: QUALIFICATION_APP_ORIGIN,
		campaignId,
		actors,
		kinds: [...kinds],
		rules: {
			catalog1Id: catalog1.id,
			legacyId: legacy?.id ?? null,
			catalog2ExtraId: catalog2Extra.id,
			catalog2ActiveId: catalog2Active.id,
			peerTargetingRuleId: policies.peerTargetingRuleId,
			stashRuleId: policies.stashRuleId,
			stashOptInPolicy: policies.catalog2Active,
		},
		stash: {
			partyId: party.id,
			characterId: stashCharacter.id,
			withdraw: {actorLabel: "p7-owner", step: withdrawStep, expected: withdraw},
			request: {actorLabel: "p7-owner", step: requestStep, expected: request},
			resolve: {actorLabel: "p7-dm", step: resolveStep, expected: resolve},
		},
		kindRecords,
		privateNotes,
		candidateCheckCount: recorder.checks.length,
	};
}

/* ------------------------------------------- Fallback (B) side ------------------------------------------- */

function getLeg (phase) {
	const leg = PROTOCOL_7_LEGS.find(it => it.phase === phase);
	if (!leg) throw new QualificationFailure(`Unknown protocol-7 fallback leg ${phase}.`);
	return leg;
}

function hasAnyString (value, needles) {
	const text = JSON.stringify(value ?? null);
	return needles.some(needle => text.includes(needle));
}

async function pCheckNamedModifierKinds (ctx) {
	const {recorder, http, p7, kindTable, actor} = ctx;
	const dm = actor("p7-dm");
	const owner = actor("p7-owner");
	const peer = actor("p7-peer");
	const kindsVerified = [];
	const dmEvents = await pReadEvents(http, dm, p7.campaignId);
	const ownerEvents = await pReadEvents(http, owner, p7.campaignId);
	const peerEvents = await pReadEvents(http, peer, p7.campaignId);
	recorder.equal("namedModifierV2History", "events:status", [dmEvents.statusCode, ownerEvents.statusCode], [200, 200]);
	recorder.equal("namedModifierPrivacy", "peer-events:status", peerEvents.statusCode, 200);
	const getEvent = (events, id) => events.events.find(event => event.id === id) || null;
	for (const kind of p7.kinds) {
		const record = p7.kindRecords[kind];
		if (!record) throw new QualificationFailure(`The protocol-7 handoff has no history for ${kind}.`);
		// Kind rows own their final-state comparison; the history, replay, privacy and fence checks are generic.
		await kindTable[kind].read({
			pReadData: async targetId => {
				const response = await pReadCharacter(http, dm, targetId);
				recorder.equal("namedModifierV2History", `${kind}:dm-read`, response.statusCode, 200);
				return getCharacterData(response);
			},
			getEvent: eventId => getEvent(dmEvents, eventId),
			equal: (id, actual, expected) => recorder.equal("namedModifierV2History", `${kind}.${id}`, actual, expected),
			check: (id, ok, detail) => recorder.check("namedModifierV2History", `${kind}.${id}`, ok, detail),
		}, record.written);
		const targetIds = [...new Set(record.actions.map(action => action.targetId))];
		for (const action of record.actions) {
			const id = `${kind}.${action.label}`;
			const [appliedEventId] = action.expected.eventIds || [];
			for (const [viewer, events] of [["dm", dmEvents], ["owner", ownerEvents]]) {
				const event = getEvent(events, appliedEventId);
				recorder.equal("namedModifierV2History", `${id}:${viewer}-history`, {
					type: event?.type,
					operationId: event?.payload?.operation?.operationId,
					kind: event?.payload?.operation?.kind,
					version: event?.payload?.operation?.version,
				}, {type: OPERATION_APPLIED_EVENT, operationId: action.expected.operationId, kind: action.kind, version: 2});
			}
			recorder.equal("namedModifierPrivacy", `${id}:peer-history-hidden`, getEvent(peerEvents, appliedEventId), null);
		}
		for (const targetId of targetIds) {
			const ownerRead = await pReadCharacter(http, owner, targetId);
			recorder.equal("namedModifierV2History", `${kind}:owner-detail`, {statusCode: ownerRead.statusCode, kind: ownerRead.body?.projection?.kind}, {statusCode: 200, kind: "owner_truth"});
			const dmRead = await pReadCharacter(http, dm, targetId);
			const peerRead = await pReadCharacter(http, peer, targetId);
			recorder.equal("namedModifierPrivacy", `${kind}:peer-read`, peerRead.statusCode, 200);
			recorder.check("namedModifierPrivacy", `${kind}:peer-projection-private`, !hasAnyString(peerRead.body, [...p7.privateNotes, NAMED_MODIFIER_PROTOCOL_MARKER]));
			recorder.check("namedModifierPrivacy", `${kind}:dm-peer-preview-private`, dmRead.body?.projection?.peerPreview !== undefined && !hasAnyString(dmRead.body?.projection?.peerPreview, p7.privateNotes));
		}
		kindsVerified.push(kind);
	}
	recorder.check("namedModifierPrivacy", "peer-events-private", !hasAnyString(peerEvents.events, p7.privateNotes));
	return kindsVerified;
}

// A row whose capability the fallback does not advertise (the production-dark typed-actions gate) admits no
// request of that kind: the BFF refuses it as an unknown kind before any role, protocol or store check.
const DARK_GATE_REFUSAL = Object.freeze({statusCode: 400, error: "INVALID_REQUEST"});

function isActionDark (ctx, action) {
	const capability = ctx.kindTable[action.kind]?.capability;
	return typeof capability === "string" && !ctx.capabilities.includes(capability);
}

async function pCheckNamedModifierReplay (ctx) {
	const {recorder, http, p7, actor} = ctx;
	const dm = actor("p7-dm");
	const eventsBefore = await ctx.pCountEvents();
	const before = {};
	for (const record of Object.values(p7.kindRecords)) {
		for (const targetId of new Set(record.actions.map(action => action.targetId))) before[targetId] = getCharacterData(await pReadCharacter(http, dm, targetId));
	}
	for (const kind of p7.kinds) {
		for (const action of p7.kindRecords[kind].actions) {
			const replay = await http.pSend(dm, action.step);
			if (isActionDark(ctx, action)) {
				recorder.equal("namedModifierExactReplay", `${kind}.${action.label}:replay-refused-dark`, {statusCode: replay.statusCode, error: replay.body?.error}, DARK_GATE_REFUSAL);
			} else {
				recorder.equal("namedModifierExactReplay", `${kind}.${action.label}:replay`, getActionOutcome(replay), action.expected);
			}
		}
	}
	recorder.equal("namedModifierExactReplay", "replay:no-new-events", await ctx.pCountEvents(), eventsBefore);
	for (const [targetId, data] of Object.entries(before)) {
		recorder.equal("namedModifierExactReplay", `replay:unchanged:${targetId}`, getCharacterData(await pReadCharacter(http, dm, targetId)), data);
	}
}

async function pCheckProtocol6Fence (ctx) {
	const {recorder, http, p7, actor} = ctx;
	const dm = actor("p7-dm");
	const owner = actor("p7-owner");
	const peer = actor("p7-peer");
	const fenced = {statusCode: 426, error: "PROTOCOL_UPDATE_REQUIRED"};
	const eventsBefore = await ctx.pCountEvents();
	for (const kind of p7.kinds) {
		const [action] = p7.kindRecords[kind].actions.filter(it => it.kind === kind);
		const isDark = isActionDark(ctx, action);
		const replay = await http.pSend(dm, {...action.step, headers: {...action.step.headers, "x-hub-protocol-version": PROTOCOL_6}});
		if (isDark) {
			recorder.equal("protocol6ClientFence", `${kind}:action-refused-dark`, {statusCode: replay.statusCode, error: replay.body?.error}, DARK_GATE_REFUSAL);
		} else {
			recorder.equal("protocol6ClientFence", `${kind}:action-refused`, {statusCode: replay.statusCode, error: replay.body?.error, protocolVersion: replay.body?.protocolVersion}, {...fenced, protocolVersion: PROTOCOL_7});
		}
		const commandId = crypto.randomUUID();
		const fresh = await http.pSend(dm, {
			...action.step,
			headers: {...action.step.headers, "x-hub-protocol-version": PROTOCOL_6, "idempotency-key": commandId},
			payload: {...action.step.payload, commandId},
		});
		recorder.equal("protocol6ClientFence", `${kind}:fresh-action-refused${isDark ? "-dark" : ""}`, {statusCode: fresh.statusCode, error: fresh.body?.error}, isDark ? DARK_GATE_REFUSAL : fenced);
		const targetId = action.targetId;
		for (const [label, viewer] of [["owner", owner], ["dm", dm]]) {
			const read = await pReadCharacter(http, viewer, targetId, PROTOCOL_6);
			recorder.equal("protocol6ClientFence", `${kind}:${label}-read-refused`, {statusCode: read.statusCode, error: read.body?.error}, fenced);
		}
		const peerRead = await pReadCharacter(http, peer, targetId, PROTOCOL_6);
		recorder.check("protocol6ClientFence", `${kind}:peer-read-without-v2-state`, peerRead.statusCode === 200 && !hasAnyString(peerRead.body, [NAMED_MODIFIER_PROTOCOL_MARKER, ...p7.privateNotes]), {statusCode: peerRead.statusCode});
	}
	for (const [label, viewer] of [["owner", owner], ["dm", dm]]) {
		const events = await pReadEvents(http, viewer, p7.campaignId, PROTOCOL_6);
		recorder.equal("protocol6ClientFence", `${label}-events-refused`, {statusCode: events.statusCode, error: events.error}, fenced);
	}
	recorder.equal("protocol6ClientFence", "fence:no-new-events", await ctx.pCountEvents(), eventsBefore);
}

async function pGetMeta (http) {
	const response = await http.pGetAnonymous("/api/meta");
	return response.body || {};
}

async function pActivate (ctx, rulesVersionId, expectedActiveRulesVersionId, id) {
	const response = await ctx.http.pSend(ctx.actor("p7-dm"), {
		method: "POST",
		url: getCampaignUrl(ctx.p7.campaignId, "/rules-policy/activate"),
		headers: getProtocolHeaders(PROTOCOL_7, crypto.randomUUID()),
		payload: {rulesVersionId, expectedActiveRulesVersionId},
	});
	ctx.recorder.equal("historicalCatalog2Read", `${id}:activated`, {statusCode: response.statusCode, id: response.body?.rulesVersion?.id}, {statusCode: 200, id: rulesVersionId});
	return response.body.rulesVersion;
}

async function pCheckRulesPolicy (ctx, leg) {
	const {recorder, http, p7, actor} = ctx;
	const dm = actor("p7-dm");
	const owner = actor("p7-owner");
	const {rules} = p7;
	const isStashOn = leg.switches.stashSelfServiceWithdraw;
	for (const [label, viewer] of [["dm", dm], ["owner", owner]]) {
		const response = await http.pSend(viewer, {method: "GET", url: getCampaignUrl(p7.campaignId, "/context"), headers: getProtocolHeaders(PROTOCOL_7)});
		const rulesVersion = response.body?.context?.rulesVersion;
		recorder.equal("activeCatalog2Context", `${label}:context`, {
			statusCode: response.statusCode,
			id: rulesVersion?.id,
			catalogVersion: rulesVersion?.catalogVersion,
			selfServiceWithdrawals: rulesVersion?.policySummary?.inventory?.selfServiceWithdrawals,
		}, {statusCode: 200, id: rules.catalog2ActiveId, catalogVersion: 2, selfServiceWithdrawals: true});
		const peerRule = (rulesVersion?.policySummary?.rules || []).find(rule => rule.id === rules.peerTargetingRuleId);
		recorder.check("activeCatalog2Context", `${label}:peer-targeting-off`, peerRule !== undefined && peerRule.value === "Off", {peerRule});
	}
	const management = await http.pSend(dm, {method: "GET", url: getCampaignUrl(p7.campaignId, "/rules-policy"), headers: getProtocolHeaders(PROTOCOL_7)});
	recorder.equal("activeCatalog2Context", "rules-policy:active", {statusCode: management.statusCode, activeRulesVersionId: management.body?.management?.activeRulesVersionId}, {statusCode: 200, activeRulesVersionId: rules.catalog2ActiveId});
	const catalogRuleIds = (management.body?.catalog?.rules || []).map(rule => rule.id);
	recorder.equal("activeCatalog2Context", "rules-policy:catalog-rules", {
		peerTargeting: catalogRuleIds.includes(rules.peerTargetingRuleId),
		stash: catalogRuleIds.includes(rules.stashRuleId),
	}, {peerTargeting: true, stash: isStashOn});
	const versions = management.body?.management?.versions || [];
	const getVersion = id => versions.find(version => version.id === id) || null;
	const catalog2Active = getVersion(rules.catalog2ActiveId);
	recorder.equal("activeCatalog2Context", "rules-policy:active-stored-rules", {
		catalogVersion: catalog2Active?.catalogVersion,
		ruleIds: (catalog2Active?.policy?.rules || []).map(rule => rule.id).filter(id => [rules.peerTargetingRuleId, rules.stashRuleId].includes(id)).sort(),
		selfServiceWithdrawals: catalog2Active?.policySummary?.inventory?.selfServiceWithdrawals,
	}, {catalogVersion: 2, ruleIds: [rules.peerTargetingRuleId, rules.stashRuleId].sort(), selfServiceWithdrawals: true});

	recorder.equal("historicalCatalog2Read", "historical:versions", {
		catalog1: getVersion(rules.catalog1Id)?.catalogVersion,
		catalog2Extra: getVersion(rules.catalog2ExtraId)?.catalogVersion,
		catalog2ExtraSelfService: getVersion(rules.catalog2ExtraId)?.policySummary?.inventory?.selfServiceWithdrawals,
	}, {catalog1: 1, catalog2Extra: 2, catalog2ExtraSelfService: false});
	let legacyObserved = false;
	if (rules.legacyId) {
		const legacy = getVersion(rules.legacyId);
		const peerRule = (legacy?.policySummary?.rules || []).find(rule => rule.id === rules.peerTargetingRuleId);
		recorder.check("historicalCatalog2Read", "historical:legacy-peer-targeting-row", legacy?.schemaVersion === 1 && peerRule?.value === "Off", {schemaVersion: legacy?.schemaVersion, peerRule});
		legacyObserved = true;
	}
	await pActivate(ctx, rules.catalog2ExtraId, rules.catalog2ActiveId, "historical:catalog2-extra");
	await pActivate(ctx, rules.catalog2ActiveId, rules.catalog2ExtraId, "historical:catalog2-active");
	return {legacyObserved};
}

async function pCheckStash (ctx, leg) {
	const {recorder, http, p7, actor} = ctx;
	const dm = actor("p7-dm");
	const owner = actor("p7-owner");
	const peer = actor("p7-peer");
	const {stash, rules} = p7;
	const isStashOn = leg.switches.stashSelfServiceWithdraw;
	const transfersUrl = getCampaignUrl(p7.campaignId, "/transfers");
	const getFreshStep = (payload, protocolVersion = PROTOCOL_7) => ({method: "POST", url: transfersUrl, headers: getProtocolHeaders(protocolVersion, crypto.randomUUID()), payload});

	// The committed custody history stays visible to its parties and the DM, and private to everyone else.
	for (const [label, viewer, isVisible] of [["owner", owner, true], ["dm", dm, true], ["peer", peer, false]]) {
		const listed = await http.pSend(viewer, {method: "GET", url: transfersUrl, headers: getProtocolHeaders(PROTOCOL_7)});
		const byId = new Map((listed.body?.transfers || []).map(transfer => [transfer.id, transfer]));
		const withdraw = byId.get(stash.withdraw.expected.transferId);
		const request = byId.get(stash.request.expected.transferId);
		recorder.equal("stashWithdrawReplay", `transfers:${label}`, {
			statusCode: listed.statusCode,
			withdraw: withdraw ? {status: withdraw.status, intent: withdraw.intent ?? null} : null,
			request: request ? {status: request.status} : null,
		}, {
			statusCode: 200,
			withdraw: isVisible ? {status: "committed", intent: "withdraw"} : null,
			request: isVisible ? {status: "committed"} : null,
		});
	}

	const eventsBefore = await ctx.pCountEvents();
	const withdrawReplay = await http.pSend(owner, stash.withdraw.step);
	if (isStashOn) {
		recorder.equal("stashWithdrawReplay", "withdraw:exact-replay", getTransferOutcome(withdrawReplay), stash.withdraw.expected);
	} else {
		// The fallback refuses the closed intent at its request boundary before any store or receipt work.
		recorder.equal("stashWithdrawReplay", "withdraw:replay-refused", {statusCode: withdrawReplay.statusCode, error: withdrawReplay.body?.error}, {statusCode: 400, error: "TRANSFER_INTENT_UNSUPPORTED"});
	}
	recorder.equal("stashWithdrawReplay", "request:exact-replay", getTransferOutcome(await http.pSend(owner, stash.request.step)), stash.request.expected);
	recorder.equal("stashWithdrawReplay", "resolve:exact-replay", getTransferOutcome(await http.pSend(dm, stash.resolve.step)), stash.resolve.expected);
	recorder.equal("stashWithdrawReplay", "replay:no-new-events", await ctx.pCountEvents(), eventsBefore);

	const getPayload = (gp, rulesVersionId, intent) => ({
		sourceKind: "party_inventory",
		sourceId: stash.partyId,
		targetKind: "character",
		targetId: stash.characterId,
		rulesVersionId,
		payload: {currency: {gp}},
		...(intent ? {intent} : {}),
	});
	const meta = await pGetMeta(http);
	recorder.equal("stashWithdrawReplay", "meta:capability", (meta.capabilities || []).includes(STASH_CAPABILITY), isStashOn);
	if (isStashOn) {
		const fresh = getTransferOutcome(await http.pSend(owner, getFreshStep(getPayload(1, rules.catalog2ActiveId, "withdraw"))));
		recorder.equal("stashWithdrawReplay", "withdraw:fresh-committed", {statusCode: fresh.statusCode, status: fresh.status, intent: fresh.intent}, {statusCode: 201, status: "committed", intent: "withdraw"});
		const stale = await http.pSend(owner, getFreshStep(getPayload(1, rules.catalog2ExtraId, "withdraw")));
		recorder.equal("stashWithdrawReplay", "withdraw:stale-pin", {statusCode: stale.statusCode, error: stale.body?.error}, {statusCode: 409, error: "RULES_VERSION_STALE"});
	} else {
		const fresh = await http.pSend(owner, getFreshStep(getPayload(1, rules.catalog2ActiveId, "withdraw")));
		recorder.equal("stashWithdrawReplay", "withdraw:fresh-intent-unsupported", {statusCode: fresh.statusCode, error: fresh.body?.error}, {statusCode: 400, error: "TRANSFER_INTENT_UNSUPPORTED"});
		const optIn = await http.pSend(dm, {
			method: "POST",
			url: getCampaignUrl(p7.campaignId, "/rules-policy"),
			headers: getProtocolHeaders(PROTOCOL_7, crypto.randomUUID()),
			payload: {policy: rules.stashOptInPolicy, expectedActiveRulesVersionId: rules.catalog2ActiveId},
		});
		recorder.equal("stashWithdrawReplay", "rules:stash-opt-in-unsupported", {statusCode: optIn.statusCode, error: optIn.body?.error}, {statusCode: 400, error: "RULES_CATALOG_UNSUPPORTED"});
	}
	// The approval path keeps working under either switch state.
	const request = getTransferOutcome(await http.pSend(owner, getFreshStep(getPayload(1, rules.catalog2ActiveId, null))));
	recorder.equal("stashWithdrawReplay", "request:fresh-proposed", {statusCode: request.statusCode, status: request.status}, {statusCode: 201, status: "proposed"});
	const resolved = getTransferOutcome(await http.pSend(dm, {
		method: "POST",
		url: getCampaignUrl(p7.campaignId, `/transfers/${request.transferId}/resolve`),
		headers: getProtocolHeaders(PROTOCOL_7, crypto.randomUUID()),
		payload: {decision: "accept", rulesVersionId: rules.catalog2ActiveId},
	}));
	recorder.equal("stashWithdrawReplay", "request:fresh-accepted", {statusCode: resolved.statusCode, status: resolved.status}, {statusCode: 200, status: "committed"});
	return true;
}

// Peer targeting Off is enforced by the store: an enrolled peer offer is refused under the active catalog-2
// policy and, as a control, accepted while catalog 1 (targeting on) is active.
async function pCheckPeerTargetingOff (ctx, leg) {
	const {recorder, p7, enrolledStore, actor} = ctx;
	const scenario = new Scenario({store: enrolledStore});
	Object.assign(scenario.actors, {caster: actor("p7-peer"), target: actor("p7-owner")});
	const campaign = {id: p7.campaignId};
	const sourceLabel = `p7-${leg.phase}-hw-source`;
	const targetLabel = `p7-${leg.phase}-hw-target`;
	await scenario.pCreateCharacter("caster", sourceLabel, campaign, getSpellSourceData(sourceLabel, "hw", "xphb"));
	await scenario.pCreateCharacter("target", targetLabel, campaign, getTargetData(targetLabel));
	const pOffer = rulesVersionId => pExpectStoreError(enrolledStore.pCreateStructuredAction(scenario.singularArgs({
		actorLabel: "caster",
		campaign: {...campaign, rulesVersionId},
		sourceLabel,
		targetLabel,
		entity: {type: "spell", uid: "healing word|xphb", version: ENTITY_VERSION.xphb},
		template: SPELL.hw.template,
		choice: {castLevel: 1},
	})));
	recorder.equal("peerTargetingOffEnforced", `${leg.phase}:catalog2-peer-offer-refused`, await pOffer(p7.rules.catalog2ActiveId), "CAPABILITY_UNAVAILABLE");
	await pActivate(ctx, p7.rules.catalog1Id, p7.rules.catalog2ActiveId, `${leg.phase}:control-catalog1`);
	try {
		recorder.equal("peerTargetingOffEnforced", `${leg.phase}:catalog1-peer-offer-control`, await pOffer(p7.rules.catalog1Id), null);
	} finally {
		await pActivate(ctx, p7.rules.catalog2ActiveId, p7.rules.catalog1Id, `${leg.phase}:restore-catalog2-active`);
	}
}

/**
 * One fallback leg: the fallback BFF runs the exact configuration with the rules-policy switch on and the
 * leg's stash switch. Returns the leg result p7-contract.mjs getProtocol7RunFields consumes.
 *   enrolledStore  A fallback-code store whose peer-source-cost enrollment includes the protocol-7 campaign,
 *                  used only for the peer-targeting enforcement check.
 */
export async function pRunProtocol7FallbackLeg ({store, enrolledStore, pCountEvents, pRequest, sign, cookieSecret, handoff, phase, kindTable, pGetRecoveryCompatibility, queryable, fallbackDescriptor, log = () => {}}) {
	const p7 = handoff?.protocol7;
	if (p7?.schemaVersion !== PROTOCOL_7_HANDOFF_SCHEMA_VERSION) throw new QualificationFailure("The handoff carries no protocol-7 history.");
	if (!fallbackDescriptor || typeof fallbackDescriptor !== "object") throw new QualificationFailure("A protocol-7 leg needs the fallback descriptor its recovery checker reads.");
	const leg = getLeg(phase);
	assertKindTableCovers(p7.kinds, kindTable);
	const recorder = new Recorder(log);
	const http = new HttpActorClient({pRequest, sign, cookieSecret, origin: p7.appOrigin});
	const actor = label => {
		const found = p7.actors[label];
		if (!found) throw new QualificationFailure(`Unknown protocol-7 qualification actor ${label}.`);
		return found;
	};
	const meta = await pGetMeta(http);
	recorder.equal("activeCatalog2Context", "meta:protocol", meta.protocolVersion, PROTOCOL_7);
	// Counter-pack rows replay through the typed-actions gate the fallback advertises; the exact
	// configuration runs it dark, so their replays and fences expect the gate's stable refusal.
	const capabilities = Array.isArray(meta.capabilities) ? [...meta.capabilities] : [];
	recorder.check("namedModifierExactReplay", "meta:dm-typed-actions", Array.isArray(meta.capabilities), {advertised: capabilities.includes(DM_TYPED_ACTIONS_CAPABILITY)});
	const ctx = {recorder, http, p7, kindTable, actor, store, enrolledStore, pCountEvents, capabilities};
	const compatibilityBefore = await pGetRecoveryCompatibility(queryable, {fallbackDescriptor});
	recorder.equal("namedModifierV2History", "recovery-compatibility-before", {compatible: compatibilityBefore.compatible, blockers: compatibilityBefore.blockers}, {compatible: true, blockers: []});

	const kindsVerified = await pCheckNamedModifierKinds(ctx);
	await pCheckNamedModifierReplay(ctx);
	await pCheckProtocol6Fence(ctx);
	const {legacyObserved} = await pCheckRulesPolicy(ctx, leg);
	const withdrawReplay = await pCheckStash(ctx, leg);
	await pCheckPeerTargetingOff(ctx, leg);

	const compatibilityAfter = await pGetRecoveryCompatibility(queryable, {fallbackDescriptor});
	recorder.equal("namedModifierV2History", "recovery-compatibility-after", {compatible: compatibilityAfter.compatible, blockers: compatibilityAfter.blockers}, {compatible: true, blockers: []});

	const checks = recorder.checks.map(check => ({phase, ...check}));
	const workflows = Object.fromEntries(PROTOCOL_7_WORKFLOW_KEYS.map(key => {
		const keyed = checks.filter(check => check.workflow === key);
		return [key, keyed.length > 0 && keyed.every(check => check.ok)];
	}));
	return {
		phase,
		switches: {...leg.switches},
		observations: {
			catalog2Fixture: workflows.activeCatalog2Context && workflows.historicalCatalog2Read,
			withdrawReplay: withdrawReplay === true && workflows.stashWithdrawReplay,
			legacyPeerTargetingKey: legacyObserved,
			kindsVerified,
		},
		workflows,
		checkCount: checks.length,
		checks,
		compatibility: {before: compatibilityBefore, after: compatibilityAfter},
	};
}
