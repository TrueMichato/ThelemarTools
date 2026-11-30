// Full-workflow recovery qualification scenarios. This module is executed twice against the same
// database: once by the candidate (M) source to write protocol-6 history, and once inside the
// qualified fallback's exact BFF image (B) to recover and replay that history. It deliberately
// imports only Node built-ins so it can be mounted read-only into any Hub BFF image; the store,
// HTTP client and cookie signer are injected by the caller.
import crypto from "node:crypto";

export const HANDOFF_SCHEMA_VERSION = 2;
export const QUALIFICATION_APP_ORIGIN = "https://hub-qualification.invalid";

const SESSION_COOKIE = "__Host-hub_session";
export const ENTITY_VERSION = {phb: "phb-2014-v1", xphb: "xphb-2024-v1"};
export const SPELL = {
	cw: {name: "Cure Wounds", template: "spell.cure-wounds.heal", level: 1},
	hw: {name: "Healing Word", template: "spell.healing-word.heal", level: 1},
	mhw: {name: "Mass Healing Word", template: "spell.mass-healing-word.heal", level: 3},
};
const LOH_TEMPLATE = "ability.lay-on-hands.heal";
const LOH_ENTITY = {type: "ability", uid: "lay on hands|xphb", version: "xphb-2024-v1"};
export const LOH_FEATURE_REFS = ["lay on hands|xphb", "lay on hands|paladin|xphb|1"];
const LOH_BOUNDARY_CASES = [1, 11, 100];
const LOH_POOL = 100;
const MULTI_TARGET_MAXIMUM = 6;

export const WORKFLOW_KEYS = ["healingWord", "layOnHands", "exactReplay", "resourceMirrors", "privacy", "multiTargetLifecycle", "sourceTemplateMatrix"];

export class QualificationFailure extends Error {
	constructor (message, details = {}) {
		super(message);
		this.name = "QualificationFailure";
		this.details = details;
	}
}

export function getSha256Hex (value) {
	return crypto.createHash("sha256").update(value).digest("hex");
}

export function getIdempotency (request) {
	return {key: request.commandId, requestHash: getSha256Hex(JSON.stringify(request))};
}

function getDataHash (value) {
	return getSha256Hex(JSON.stringify(value));
}

// PostgreSQL jsonb does not preserve object key order, so values read back from the database are compared
// with object keys sorted. Array order stays significant.
function getCanonicalJson (value) {
	return JSON.stringify(value, (_key, val) => val && typeof val === "object" && !Array.isArray(val)
		? Object.fromEntries(Object.keys(val).sort().map(key => [key, val[key]]))
		: val);
}

export class Recorder {
	constructor (log = () => {}) {
		this.checks = [];
		this._log = log;
	}

	check (workflow, id, ok, detail = undefined) {
		const entry = {workflow, id, ok: Boolean(ok), ...(detail === undefined ? {} : {detail})};
		this.checks.push(entry);
		this._log(`${entry.ok ? "PASS" : "FAIL"} [${workflow}] ${id}${entry.ok || detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`);
		if (!entry.ok) throw new QualificationFailure(`Qualification check failed: [${workflow}] ${id}`, {workflow, id, detail, checks: this.checks});
		return entry;
	}

	equal (workflow, id, actual, expected) {
		const ok = getCanonicalJson(actual) === getCanonicalJson(expected);
		return this.check(workflow, id, ok, ok ? undefined : {actual, expected});
	}
}

export async function pExpectStoreError (promise) {
	try {
		await promise;
		return null;
	} catch (error) {
		if (error?.name === "QualificationFailure") throw error;
		return error?.code || error?.name || "ERROR";
	}
}

/* ------------------------------------------------ Fixtures ----------------------------------------------- */

export async function pCreateActor (store, label) {
	const account = await store.pUpsertOAuthAccount({provider: "github", providerSubject: `qualification-${label}-${crypto.randomUUID()}`, displayName: `Qualification ${label}`});
	const sessionToken = crypto.randomBytes(32).toString("base64url");
	const session = await store.pCreateSession({accountId: account.id, tokenHash: getSha256Hex(sessionToken), expiresAt: new Date(Date.now() + 7 * 86_400_000)});
	return {label, accountId: account.id, sessionId: session.id, sessionToken};
}

async function pCreateCampaignWithRules (store, dm, {forcedId = null, name}) {
	let campaign;
	if (forcedId) {
		// The store assigns campaign IDs itself; the qualification must materialize the exact
		// configured enrollment IDs, so the first UUID draw inside pCreateCampaign is pinned.
		const originalRandomUuid = crypto.randomUUID;
		const idempotencyKey = originalRandomUuid.call(crypto);
		let isConsumed = false;
		crypto.randomUUID = function (...args) {
			if (!isConsumed) {
				isConsumed = true;
				return forcedId;
			}
			return originalRandomUuid.apply(crypto, args);
		};
		try {
			campaign = (await store.pCreateCampaign({accountId: dm.accountId, name, idempotencyKey})).campaign;
		} finally {
			crypto.randomUUID = originalRandomUuid;
		}
		if (campaign.id !== forcedId) throw new QualificationFailure("Configured campaign identity could not be materialized.");
	} else {
		campaign = (await store.pCreateCampaign({accountId: dm.accountId, name, idempotencyKey: crypto.randomUUID()})).campaign;
	}
	const rules = (await store.pCreateRulesVersion({accountId: dm.accountId, campaignId: campaign.id, schemaVersion: 1, rules: {}, idempotencyKey: crypto.randomUUID()})).rulesVersion;
	await store.pActivateRulesVersion({accountId: dm.accountId, campaignId: campaign.id, rulesVersionId: rules.id, idempotencyKey: crypto.randomUUID()});
	return {id: campaign.id, rulesVersionId: rules.id};
}

async function pJoin (store, dm, actor, campaign) {
	const tokenHash = crypto.randomBytes(32).toString("hex");
	await store.pCreateInvite({accountId: dm.accountId, campaignId: campaign.id, role: "player", tokenHash, expiresAt: new Date(Date.now() + 600_000), maxUses: 1, idempotencyKey: crypto.randomUUID()});
	await store.pRedeemInvite({accountId: actor.accountId, tokenHash, idempotencyKey: crypto.randomUUID()});
}

export function getBaseCharacterData (name, hp) {
	return {
		name,
		abilities: {str: 10, dex: 10, con: 10, int: 10, wis: 16, cha: 10},
		abilityBonuses: {str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0},
		classes: [],
		features: [],
		inventory: [],
		conditions: [],
		hp: {current: hp, max: 100, effectiveMax: 100, temp: 0},
		spellcasting: {spellsKnown: [], cantripsKnown: [], innateSpells: [], spellSlots: {}, pactSlots: {current: 0, max: 0, level: 0}},
	};
}

export function getSpellSourceData (name, spellKey, source) {
	const spell = SPELL[spellKey];
	const data = getBaseCharacterData(name, 10);
	data.classes = [{name: "Cleric", source: source.toUpperCase(), level: 7, spellcastingAbility: "wis"}];
	data.spellcasting.spellsKnown = [{name: spell.name, source: source.toUpperCase(), level: spell.level, sourceClass: "Cleric", prepared: true}];
	data.spellcasting.spellSlots = {[spell.level]: {current: 1, max: 1}};
	return data;
}

function getLayOnHandsSourceData (name, lohData, featureUid) {
	const data = JSON.parse(JSON.stringify(lohData[featureUid]));
	return {...data, name, inventory: data.inventory || [], conditions: data.conditions || []};
}

// Only the source owner and DMs may see the source leg; any other viewer's projection must omit it.
function hasSourceCost (value) {
	return /"(sourceCost|sourceResult)"\s*:/.test(JSON.stringify(value));
}

export function getLayOnHandsPool (character, featureUid) {
	const resource = (character.data.resources || []).find(entry => entry.featureRef?.uid === featureUid);
	const feature = resource ? (character.data.features || []).find(entry => entry.id === resource.featureId) : null;
	return {resourceId: resource?.id ?? null, current: resource?.current ?? null, max: resource?.max ?? null, featureUsesCurrent: feature?.uses?.current ?? null};
}

export class Scenario {
	constructor ({store}) {
		this.store = store;
		this.actors = {};
		this.characters = {};
	}

	actor (label) {
		const actor = this.actors[label];
		if (!actor) throw new QualificationFailure(`Unknown qualification actor ${label}.`);
		return actor;
	}

	character (label) {
		const character = this.characters[label];
		if (!character) throw new QualificationFailure(`Unknown qualification character ${label}.`);
		return character;
	}

	async pCreateCharacter (ownerLabel, label, campaign, data) {
		const owner = this.actor(ownerLabel);
		const character = (await this.store.pCreateCharacter({
			accountId: owner.accountId,
			campaignId: campaign.id,
			schemaVersion: 1,
			clientImportId: crypto.randomUUID(),
			idempotencyKey: crypto.randomUUID(),
			data,
		})).character;
		this.characters[label] = {label, id: character.id, targetRef: character.targetRef, ownerLabel, campaignId: campaign.id};
		return this.characters[label];
	}

	async pRead (label, readerLabel = null) {
		const character = this.character(label);
		const reader = this.actor(readerLabel || character.ownerLabel);
		const result = await this.store.pGetCharacter({accountId: reader.accountId, characterId: character.id});
		return {...result.character, kind: result.kind};
	}

	async pSnapshot (label) {
		const character = await this.pRead(label);
		return {revision: character.revision, dataSha256: getDataHash(character.data), hpCurrent: character.data.hp?.current ?? null};
	}

	_ctx (actorLabel, campaign, protocolVersion) {
		const actor = this.actor(actorLabel);
		return {accountId: actor.accountId, sessionId: actor.sessionId, campaignId: campaign.id, protocolVersion};
	}

	singularArgs ({actorLabel, campaign, sourceLabel, targetLabel, entity, template, choice}) {
		const request = {
			commandId: crypto.randomUUID(),
			contractVersion: 1,
			sourceCharacterId: this.character(sourceLabel).id,
			sourceEntity: entity,
			effectTemplateId: template,
			choice,
			rulesVersionId: campaign.rulesVersionId,
			targetRef: this.character(targetLabel).targetRef,
		};
		return {...this._ctx(actorLabel, campaign, "4"), ...request, idempotencyKey: getIdempotency(request)};
	}

	resolveArgs ({actorLabel, campaign, operationId, decision = "accept"}) {
		const request = {commandId: crypto.randomUUID(), contractVersion: 1, operationId, decision};
		return {...this._ctx(actorLabel, campaign, "4"), ...request, actionId: operationId, idempotencyKey: getIdempotency(request)};
	}

	multiArgs ({actorLabel, campaign, sourceLabel, targetLabels, source, castLevel = SPELL.mhw.level}) {
		const request = {
			commandId: crypto.randomUUID(),
			contractVersion: 1,
			sourceCharacterId: this.character(sourceLabel).id,
			sourceEntity: {type: "spell", uid: `mass healing word|${source}`, version: ENTITY_VERSION[source]},
			effectTemplateId: SPELL.mhw.template,
			choice: {castLevel},
			rulesVersionId: campaign.rulesVersionId,
			targetRefs: targetLabels.map(label => this.character(label).targetRef),
		};
		return {...this._ctx(actorLabel, campaign, "6"), ...request, idempotencyKey: getIdempotency(request)};
	}

	respondArgs ({actorLabel, campaign, operationId, invitationId, decision = "approve"}) {
		const request = {contractVersion: 1, commandId: crypto.randomUUID(), operationId, invitationId, decision};
		return {...this._ctx(actorLabel, campaign, "6"), ...request, idempotencyKey: getIdempotency(request)};
	}

	finalizeArgs ({actorLabel, campaign, operationId, selectedInvitationIds}) {
		const request = {contractVersion: 1, commandId: crypto.randomUUID(), operationId, selectedInvitationIds};
		return {...this._ctx(actorLabel, campaign, "6"), ...request, idempotencyKey: getIdempotency(request)};
	}

	cancelArgs ({actorLabel, campaign, operationId}) {
		const request = {contractVersion: 1, commandId: crypto.randomUUID(), operationId};
		return {...this._ctx(actorLabel, campaign, "6"), ...request, idempotencyKey: getIdempotency(request)};
	}
}

/* ----------------------------------------------- HTTP client --------------------------------------------- */

export class HttpActorClient {
	constructor ({pRequest, sign, cookieSecret, origin}) {
		this._pRequest = pRequest;
		this._sign = sign;
		this._cookieSecret = cookieSecret;
		this._origin = origin;
		this._csrfByLabel = new Map();
	}

	_cookie (actor) {
		return `${SESSION_COOKIE}=${encodeURIComponent(this._sign(actor.sessionToken, this._cookieSecret))}`;
	}

	async pCsrf (actor) {
		if (this._csrfByLabel.has(actor.label)) return this._csrfByLabel.get(actor.label);
		const response = await this._pRequest({method: "GET", url: "/api/session", headers: {cookie: this._cookie(actor)}});
		if (response.statusCode !== 200 || !response.body?.csrfToken) {
			throw new QualificationFailure("Qualification session could not be authenticated over HTTP.", {statusCode: response.statusCode});
		}
		this._csrfByLabel.set(actor.label, response.body.csrfToken);
		return response.body.csrfToken;
	}

	async pSend (actor, step) {
		const headers = {cookie: this._cookie(actor), origin: this._origin, "x-csrf-token": await this.pCsrf(actor), ...step.headers};
		return this._pRequest({method: step.method, url: step.url, headers, payload: step.payload});
	}

	pGetAnonymous (url) {
		return this._pRequest({method: "GET", url, headers: {}});
	}
}

function getHttpActionSteps ({campaign, sourceCharacterId, targetRef, sourceEntity, effectTemplateId, choice}) {
	const commandId = crypto.randomUUID();
	return {
		propose: {
			method: "POST",
			url: `/api/campaigns/${campaign.id}/actions`,
			headers: {"x-hub-protocol-version": "4", "idempotency-key": commandId},
			payload: {contractVersion: 1, commandId, sourceCharacterId, sourceEntity, effectTemplateId, choice, targetRef, rulesVersionId: campaign.rulesVersionId},
		},
		resolve: operationId => {
			const resolveCommandId = crypto.randomUUID();
			return {
				method: "POST",
				url: `/api/campaigns/${campaign.id}/actions/${operationId}/resolve`,
				headers: {"x-hub-protocol-version": "4", "idempotency-key": resolveCommandId},
				payload: {contractVersion: 1, commandId: resolveCommandId, decision: "accept"},
			};
		},
	};
}

/* ------------------------------------------- Candidate (M) side ------------------------------------------ */

/**
 * Writes protocol-6 history with the candidate's own code under the superset configuration:
 *   - the synthetic workflow campaign gets every singular and multi-target workflow plus live
 *     operations for the fallback to finish under both configurations;
 *   - the real-ID peer campaign gets singular history (and, when it is also exact-enrolled for
 *     multi-target operations, a live multi-target operation) for the exact-configuration phase.
 */
export async function pRunHandoffWrites ({store, pRequest, sign, cookieSecret, lohData, plan}) {
	for (const uid of LOH_FEATURE_REFS) {
		if (!lohData?.[uid]) throw new QualificationFailure(`Lay on Hands source data for ${uid} is required.`);
	}
	const scenario = new Scenario({store});
	const http = new HttpActorClient({pRequest, sign, cookieSecret, origin: QUALIFICATION_APP_ORIGIN});
	for (const label of ["dm", "caster", "ownerA", "ownerB", "peer", "outsider"]) scenario.actors[label] = await pCreateActor(store, label);
	const dm = scenario.actor("dm");

	const campaigns = {configured: []};
	campaigns.workflow = await pCreateCampaignWithRules(store, dm, {forcedId: plan.workflowCampaignId, name: "Recovery qualification synthetic workflow campaign"});
	campaigns.peer = await pCreateCampaignWithRules(store, dm, {forcedId: plan.peerCampaignId, name: "Recovery qualification real-ID peer campaign"});
	for (const campaignId of plan.configuredCampaignIds) {
		campaigns.configured.push(await pCreateCampaignWithRules(store, dm, {forcedId: campaignId, name: "Recovery qualification real-ID configured campaign"}));
	}
	campaigns.control = await pCreateCampaignWithRules(store, dm, {name: "Recovery qualification unconfigured control campaign"});
	for (const label of ["caster", "ownerA", "ownerB", "peer"]) {
		for (const key of ["workflow", "peer", "control"]) await pJoin(store, dm, scenario.actor(label), campaigns[key]);
	}

	const storeReplays = [];
	const httpReplays = [];
	const pStore = async (campaignKey, name, method, args) => {
		const result = await store[method](args);
		storeReplays.push({campaignKey, name: `${campaignKey}.${name}`, method, args, expected: {eventIds: result.eventIds, status: result.operation?.status ?? null}});
		return result;
	};
	const pHttpStep = async (steps, actorLabel, step) => {
		const response = await http.pSend(scenario.actor(actorLabel), step);
		if (response.statusCode >= 300) throw new QualificationFailure(`Candidate HTTP write failed for ${step.url}.`, {statusCode: response.statusCode, error: response.body?.error});
		steps.push({actorLabel, ...step, expected: {statusCode: response.statusCode, eventIds: response.body.eventIds, status: response.body.operation?.status ?? null}});
		return response.body;
	};
	const pHttpAction = async (campaignKey, name, {sourceLabel, targetLabel, sourceEntity, effectTemplateId, choice}) => {
		const steps = [];
		const httpSteps = getHttpActionSteps({campaign: campaigns[campaignKey], sourceCharacterId: scenario.character(sourceLabel).id, targetRef: scenario.character(targetLabel).targetRef, sourceEntity, effectTemplateId, choice});
		const proposed = await pHttpStep(steps, "caster", httpSteps.propose);
		await pHttpStep(steps, scenario.character(targetLabel).ownerLabel, httpSteps.resolve(proposed.operation.operationId));
		httpReplays.push({campaignKey, name, sourceLabel, targetLabel, steps});
	};

	const lohCases = [];
	const pending = {};
	const pWriteSingularHistory = async campaignKey => {
		const campaign = campaigns[campaignKey];
		const prefix = `m-${campaignKey}`;
		// Singular spells: Cure Wounds through the store, Healing Word through the candidate's HTTP surface.
		for (const source of ["phb", "xphb"]) {
			for (const spellKey of ["cw", "hw"]) {
				const sourceLabel = `${prefix}-${spellKey}-${source}-source`;
				const targetLabel = `${prefix}-${spellKey}-${source}-target`;
				await scenario.pCreateCharacter("caster", sourceLabel, campaign, getSpellSourceData(sourceLabel, spellKey, source));
				await scenario.pCreateCharacter("ownerA", targetLabel, campaign, getBaseCharacterData(targetLabel, 5));
				const sourceEntity = {type: "spell", uid: `${SPELL[spellKey].name.toLowerCase()}|${source}`, version: ENTITY_VERSION[source]};
				const choice = {castLevel: SPELL[spellKey].level};
				if (spellKey === "hw") {
					await pHttpAction(campaignKey, `healingWord${source.toUpperCase()}`, {sourceLabel, targetLabel, sourceEntity, effectTemplateId: SPELL.hw.template, choice});
					continue;
				}
				const proposed = await pStore(campaignKey, `cureWounds${source.toUpperCase()}.propose`, "pCreateStructuredAction", scenario.singularArgs({actorLabel: "caster", campaign, sourceLabel, targetLabel, entity: sourceEntity, template: SPELL.cw.template, choice}));
				await pStore(campaignKey, `cureWounds${source.toUpperCase()}.resolve`, "pResolveStructuredAction", scenario.resolveArgs({actorLabel: "ownerA", campaign, operationId: proposed.operation.operationId}));
			}
		}
		// Lay on Hands: every boundary amount for both reviewed feature identities; 11 and 100 on the
		// default identity are written over HTTP so the fallback replays them through its own BFF.
		for (const featureUid of LOH_FEATURE_REFS) {
			const refKey = featureUid === LOH_FEATURE_REFS[0] ? "xphb" : "paladin";
			for (const amount of LOH_BOUNDARY_CASES) {
				const sourceLabel = `${prefix}-loh-${refKey}-${amount}-source`;
				const targetLabel = `${prefix}-loh-${refKey}-${amount}-target`;
				await scenario.pCreateCharacter("caster", sourceLabel, campaign, getLayOnHandsSourceData(sourceLabel, lohData, featureUid));
				await scenario.pCreateCharacter("ownerA", targetLabel, campaign, getBaseCharacterData(targetLabel, 5));
				if (refKey === "xphb" && amount !== 1) {
					await pHttpAction(campaignKey, `layOnHands${amount}`, {sourceLabel, targetLabel, sourceEntity: {...LOH_ENTITY}, effectTemplateId: LOH_TEMPLATE, choice: {amount}});
				} else {
					const proposed = await pStore(campaignKey, `layOnHands.${refKey}.${amount}.propose`, "pCreateStructuredAction", scenario.singularArgs({actorLabel: "caster", campaign, sourceLabel, targetLabel, entity: {...LOH_ENTITY}, template: LOH_TEMPLATE, choice: {amount}}));
					await pStore(campaignKey, `layOnHands.${refKey}.${amount}.resolve`, "pResolveStructuredAction", scenario.resolveArgs({actorLabel: "ownerA", campaign, operationId: proposed.operation.operationId}));
				}
				lohCases.push({campaignKey, featureUid, amount, sourceLabel, targetLabel, expectedTargetHp: Math.min(100, 5 + amount), expectedPool: LOH_POOL - amount});
			}
		}
		// A live Lay on Hands operation the fallback must take over.
		const sourceLabel = `${prefix}-pending-loh-source`;
		const targetLabel = `${prefix}-pending-loh-target`;
		await scenario.pCreateCharacter("caster", sourceLabel, campaign, getLayOnHandsSourceData(sourceLabel, lohData, LOH_FEATURE_REFS[0]));
		await scenario.pCreateCharacter("ownerA", targetLabel, campaign, getBaseCharacterData(targetLabel, 5));
		const proposed = await pStore(campaignKey, "pendingLayOnHands.propose", "pCreateStructuredAction", scenario.singularArgs({
			actorLabel: "caster", campaign, sourceLabel, targetLabel, entity: {...LOH_ENTITY}, template: LOH_TEMPLATE, choice: {amount: 11},
		}));
		pending[`${campaignKey}LayOnHands`] = {campaignKey, sourceLabel, targetLabel, operationId: proposed.operation.operationId, amount: 11, featureUid: LOH_FEATURE_REFS[0]};
	};
	await pWriteSingularHistory("workflow");
	await pWriteSingularHistory("peer");

	const pCreateMultiFixture = async (campaignKey, prefix, source, count, {fullIndex = -1} = {}) => {
		const campaign = campaigns[campaignKey];
		const sourceLabel = `${prefix}-source`;
		await scenario.pCreateCharacter("caster", sourceLabel, campaign, getSpellSourceData(sourceLabel, "mhw", source));
		const targetLabels = [];
		for (let index = 0; index < count; ++index) {
			const label = `${prefix}-target-${index}`;
			await scenario.pCreateCharacter(index % 2 ? "ownerB" : "ownerA", label, campaign, getBaseCharacterData(label, index === fullIndex ? 100 : 5));
			targetLabels.push(label);
		}
		return {campaignKey, sourceLabel, targetLabels};
	};
	const pApprove = async (campaignKey, name, operation, targetLabels, indexes) => {
		for (const index of indexes) {
			await pStore(campaignKey, `${name}.respond.${index}`, "pRespondMultiTargetInvitation", scenario.respondArgs({
				actorLabel: scenario.character(targetLabels[index]).ownerLabel,
				campaign: campaigns[campaignKey],
				operationId: operation.operationId,
				invitationId: operation.targets[index].invitationId,
			}));
		}
	};
	const pProposePending = async (campaignKey, name, prefix, source, count, approvedIndexes) => {
		const fixture = await pCreateMultiFixture(campaignKey, prefix, source, count);
		const proposed = await pStore(campaignKey, `${name}.propose`, "pCreateMultiTargetOperation", scenario.multiArgs({actorLabel: "caster", campaign: campaigns[campaignKey], sourceLabel: fixture.sourceLabel, targetLabels: fixture.targetLabels, source}));
		await pApprove(campaignKey, name, proposed.operation, fixture.targetLabels, approvedIndexes);
		return {...fixture, operationId: proposed.operation.operationId, invitationIds: proposed.operation.targets.map(target => target.invitationId), approvedIndexes};
	};

	// Mass Healing Word at the six-target maximum, including a full-HP no-op target.
	const multiTarget = {};
	for (const source of ["phb", "xphb"]) {
		const name = `massHealingWord${source.toUpperCase()}`;
		const fullTargetIndex = MULTI_TARGET_MAXIMUM - 1;
		const fixture = await pCreateMultiFixture("workflow", `m-workflow-mhw-${source}`, source, MULTI_TARGET_MAXIMUM, {fullIndex: fullTargetIndex});
		const proposed = await pStore("workflow", `${name}.propose`, "pCreateMultiTargetOperation", scenario.multiArgs({actorLabel: "caster", campaign: campaigns.workflow, sourceLabel: fixture.sourceLabel, targetLabels: fixture.targetLabels, source}));
		await pApprove("workflow", name, proposed.operation, fixture.targetLabels, fixture.targetLabels.map((_, index) => index));
		const finalized = await pStore("workflow", `${name}.finalize`, "pFinalizeMultiTargetOperation", scenario.finalizeArgs({
			actorLabel: "caster",
			campaign: campaigns.workflow,
			operationId: proposed.operation.operationId,
			selectedInvitationIds: proposed.operation.targets.map(target => target.invitationId),
		}));
		if (finalized.operation.status !== "applied") throw new QualificationFailure(`Candidate ${name} did not apply.`, {status: finalized.operation.status});
		multiTarget[name] = {...fixture, operationId: proposed.operation.operationId, fullTargetIndex};
	}
	{
		const fixture = await pCreateMultiFixture("workflow", "m-workflow-mhw-cancelled", "xphb", 2);
		const proposed = await pStore("workflow", "massHealingWordCancelled.propose", "pCreateMultiTargetOperation", scenario.multiArgs({actorLabel: "caster", campaign: campaigns.workflow, sourceLabel: fixture.sourceLabel, targetLabels: fixture.targetLabels, source: "xphb"}));
		const cancelled = await pStore("workflow", "massHealingWordCancelled.cancel", "pCancelMultiTargetOperation", scenario.cancelArgs({actorLabel: "caster", campaign: campaigns.workflow, operationId: proposed.operation.operationId}));
		if (cancelled.operation.status !== "cancelled") throw new QualificationFailure("Candidate cancellation did not terminalize.", {status: cancelled.operation.status});
		multiTarget.massHealingWordCancelled = {...fixture, operationId: proposed.operation.operationId};
	}

	// Live multi-target operations the fallback must take over. The synthetic campaign leaves the
	// exact configuration's multi-target list, so its exact-phase finish must fail closed; cancel is ungated.
	pending.workflowMultiTargetFinish = await pProposePending("workflow", "pendingFinish", "m-workflow-pending-finish", "xphb", 3, [0]);
	pending.workflowMultiTargetFinishExact = await pProposePending("workflow", "pendingFinishExact", "m-workflow-pending-finish-exact", "phb", 3, [0]);
	pending.workflowMultiTargetCancel = await pProposePending("workflow", "pendingCancel", "m-workflow-pending-cancel", "phb", 2, []);
	if (plan.isPeerCampaignMultiTarget) {
		pending.peerMultiTargetFinish = await pProposePending("peer", "pendingFinish", "m-peer-pending-finish", "xphb", 3, [0]);
	}

	const snapshots = {};
	for (const label of Object.keys(scenario.characters)) snapshots[label] = await scenario.pSnapshot(label);

	return {
		schemaVersion: HANDOFF_SCHEMA_VERSION,
		appOrigin: QUALIFICATION_APP_ORIGIN,
		campaigns,
		isPeerCampaignMultiTarget: Boolean(plan.isPeerCampaignMultiTarget),
		actors: scenario.actors,
		characters: scenario.characters,
		storeReplays,
		httpReplays,
		lohCases,
		multiTarget,
		pending,
		snapshots,
		lohData,
	};
}

/* ------------------------------------------- Fallback (B) side ------------------------------------------- */

export const FALLBACK_PHASES = ["superset", "exact"];

function createFallbackContext ({store, queryable, pRequest, sign, cookieSecret, handoff, log}) {
	const recorder = new Recorder(log);
	const scenario = new Scenario({store});
	Object.assign(scenario.actors, handoff.actors);
	Object.assign(scenario.characters, handoff.characters);
	const http = new HttpActorClient({pRequest, sign, cookieSecret, origin: handoff.appOrigin});
	const ctx = {recorder, scenario, http, handoff, store};
	ctx.pCountEvents = async () => Number((await queryable.query("SELECT count(*)::int AS count FROM hub.domain_events")).rows[0].count);
	ctx.pSnapshotAll = async () => {
		const out = {};
		for (const label of Object.keys(scenario.characters)) out[label] = await scenario.pSnapshot(label);
		return out;
	};
	ctx.pSlots = async (label, level) => (await scenario.pRead(label)).data.spellcasting.spellSlots[String(level)].current;
	ctx.pHp = async label => (await scenario.pRead(label)).data.hp.current;
	return ctx;
}

async function pCheckCompatibility (ctx, pGetRecoveryCompatibility, queryable, id, fallbackDescriptor) {
	const compatibility = await pGetRecoveryCompatibility(queryable, fallbackDescriptor ? {fallbackDescriptor} : undefined);
	ctx.recorder.equal("multiTargetLifecycle", id, {compatible: compatibility.compatible, blockers: compatibility.blockers}, {compatible: true, blockers: []});
	ctx.recorder.check("multiTargetLifecycle", `${id}:0011-usage-marker`, compatibility.diagnostics?.multiTarget?.usageMarkerPresent === true);
	ctx.recorder.check("sourceTemplateMatrix", `${id}:singular-history`, compatibility.diagnostics?.singularOperationCount >= 22, {count: compatibility.diagnostics?.singularOperationCount});
	ctx.recorder.check("multiTargetLifecycle", `${id}:multi-target-history`, compatibility.diagnostics?.multiTargetOperationCount >= 6, {count: compatibility.diagnostics?.multiTargetOperationCount});
	return compatibility;
}

function checkReadBack (ctx, current, labels) {
	for (const label of labels) ctx.recorder.equal("exactReplay", `read-back:${label}`, current[label], ctx.handoff.snapshots[label]);
}

// Exact replay through the fallback's own BFF HTTP surface.
async function pCheckHttpReplays (ctx, campaignKey) {
	const {recorder, scenario, http, handoff} = ctx;
	for (const replay of handoff.httpReplays.filter(it => it.campaignKey === campaignKey)) {
		const eventsBefore = await ctx.pCountEvents();
		for (const [index, step] of replay.steps.entries()) {
			const response = await http.pSend(scenario.actor(step.actorLabel), step);
			recorder.equal("exactReplay", `${campaignKey}.${replay.name}:http-step-${index}`, {statusCode: response.statusCode, eventIds: response.body?.eventIds}, {statusCode: step.expected.statusCode, eventIds: step.expected.eventIds});
		}
		recorder.equal("exactReplay", `${campaignKey}.${replay.name}:no-new-events`, await ctx.pCountEvents(), eventsBefore);
		for (const label of [replay.sourceLabel, replay.targetLabel]) {
			recorder.equal("exactReplay", `${campaignKey}.${replay.name}:unchanged:${label}`, await scenario.pSnapshot(label), handoff.snapshots[label]);
		}
	}
}

// Exact replay of every candidate-written store command (singular, respond, finalize, cancel) in
// every campaign; replays return the original receipt before any current enrollment gate.
async function pCheckStoreReplays (ctx) {
	const {recorder, store, handoff} = ctx;
	const eventsBefore = await ctx.pCountEvents();
	const before = await ctx.pSnapshotAll();
	for (const replay of handoff.storeReplays) {
		const result = await store[replay.method](replay.args);
		recorder.equal("exactReplay", `${replay.name}:store-replay`, result.eventIds, replay.expected.eventIds);
	}
	recorder.equal("exactReplay", "store-replays:no-new-events", await ctx.pCountEvents(), eventsBefore);
	recorder.equal("exactReplay", "store-replays:no-character-changes", await ctx.pSnapshotAll(), before);
}

// Candidate-applied singular outcomes and resource mirrors as the fallback reads them.
async function pCheckCandidateSingularOutcomes (ctx, campaignKey) {
	const {recorder, scenario, handoff} = ctx;
	for (const lohCase of handoff.lohCases.filter(it => it.campaignKey === campaignKey)) {
		const pool = getLayOnHandsPool(await scenario.pRead(lohCase.sourceLabel), lohCase.featureUid);
		recorder.equal("resourceMirrors", `${campaignKey}.candidate-loh:${lohCase.featureUid}:${lohCase.amount}:mirror`, {current: pool.current, featureUsesCurrent: pool.featureUsesCurrent}, {current: lohCase.expectedPool, featureUsesCurrent: lohCase.expectedPool});
		recorder.equal("layOnHands", `${campaignKey}.candidate-loh:${lohCase.featureUid}:${lohCase.amount}:target-hp`, await ctx.pHp(lohCase.targetLabel), lohCase.expectedTargetHp);
	}
	for (const replay of handoff.httpReplays.filter(it => it.campaignKey === campaignKey && it.name.startsWith("healingWord"))) {
		recorder.equal("resourceMirrors", `${campaignKey}.candidate-${replay.name}:slot-spent`, await ctx.pSlots(replay.sourceLabel, 1), 0);
		recorder.check("healingWord", `${campaignKey}.candidate-${replay.name}:target-healed`, await ctx.pHp(replay.targetLabel) > 5);
	}
}

async function pCheckCandidateMultiTargetOutcomes (ctx) {
	const {recorder, handoff} = ctx;
	for (const [name, fixture] of Object.entries(handoff.multiTarget)) {
		if (name === "massHealingWordCancelled") {
			recorder.equal("resourceMirrors", `candidate-${name}:slot-not-spent`, await ctx.pSlots(fixture.sourceLabel, 3), 1);
			continue;
		}
		for (const [index, label] of fixture.targetLabels.entries()) {
			const hp = await ctx.pHp(label);
			recorder.check("multiTargetLifecycle", `candidate-${name}:target-${index}`, index === fixture.fullTargetIndex ? hp === 100 : hp > 5, {hp});
		}
		recorder.equal("resourceMirrors", `candidate-${name}:slot-spent`, await ctx.pSlots(fixture.sourceLabel, 3), 0);
	}
}

async function pTakeOverPendingLayOnHands (ctx, item) {
	const {recorder, scenario, store, handoff} = ctx;
	const id = `${item.campaignKey}.pending-loh`;
	const args = scenario.resolveArgs({actorLabel: "ownerA", campaign: handoff.campaigns[item.campaignKey], operationId: item.operationId});
	const resolved = await store.pResolveStructuredAction(args);
	recorder.equal("layOnHands", `${id}:applied-by-fallback`, resolved.operation.status, "applied");
	recorder.equal("exactReplay", `${id}:fallback-replay`, (await store.pResolveStructuredAction(args)).eventIds, resolved.eventIds);
	const pool = getLayOnHandsPool(await scenario.pRead(item.sourceLabel), item.featureUid);
	recorder.check("privacy", `${id}:no-resource-id`, !JSON.stringify(resolved).includes(pool.resourceId));
	recorder.check("privacy", `${id}:target-owner-hides-source-cost`, !hasSourceCost(resolved));
	recorder.equal("resourceMirrors", `${id}:mirror`, {current: pool.current, featureUsesCurrent: pool.featureUsesCurrent}, {current: LOH_POOL - item.amount, featureUsesCurrent: LOH_POOL - item.amount});
	recorder.equal("layOnHands", `${id}:target-hp`, await ctx.pHp(item.targetLabel), 5 + item.amount);
}

async function pRespondRemaining (ctx, item, id) {
	const {recorder, scenario, store, handoff} = ctx;
	const campaign = handoff.campaigns[item.campaignKey];
	for (const index of item.targetLabels.map((_, index) => index).filter(index => !item.approvedIndexes.includes(index))) {
		const args = scenario.respondArgs({actorLabel: scenario.character(item.targetLabels[index]).ownerLabel, campaign, operationId: item.operationId, invitationId: item.invitationIds[index]});
		const responded = await store.pRespondMultiTargetInvitation(args);
		recorder.equal("exactReplay", `${id}:respond-${index}-replay`, (await store.pRespondMultiTargetInvitation(args)).eventIds, responded.eventIds);
	}
}

async function pFinishPendingMultiTarget (ctx, item, name, {expectedStatus}) {
	const {recorder, scenario, store, handoff} = ctx;
	const campaign = handoff.campaigns[item.campaignKey];
	const id = `${item.campaignKey}.${name}`;
	await pRespondRemaining(ctx, item, id);
	const finalizeArgs = scenario.finalizeArgs({actorLabel: "caster", campaign, operationId: item.operationId, selectedInvitationIds: item.invitationIds});
	const finalized = await store.pFinalizeMultiTargetOperation(finalizeArgs);
	recorder.equal("multiTargetLifecycle", `${id}:${expectedStatus}-by-fallback`, finalized.operation.status, expectedStatus);
	recorder.equal("exactReplay", `${id}:finalize-replay`, (await store.pFinalizeMultiTargetOperation(finalizeArgs)).eventIds, finalized.eventIds);
	const serializedTargets = JSON.stringify(finalized.operation.targets || []);
	recorder.check("privacy", `${id}:finalize-hides-target-refs`, item.targetLabels.every(label => !serializedTargets.includes(scenario.character(label).targetRef)));
	const targetOwnerView = await store.pGetMultiTargetOperation({accountId: scenario.actor(scenario.character(item.targetLabels[0]).ownerLabel).accountId, campaignId: campaign.id, operationId: item.operationId});
	recorder.check("privacy", `${id}:target-owner-hides-source-cost`, !hasSourceCost(targetOwnerView));
	if (expectedStatus === "applied") {
		for (const label of item.targetLabels) recorder.check("multiTargetLifecycle", `${id}:healed:${label}`, await ctx.pHp(label) > 5);
		recorder.equal("resourceMirrors", `${id}:slot-spent`, await ctx.pSlots(item.sourceLabel, 3), 0);
	} else {
		for (const label of item.targetLabels) recorder.equal("multiTargetLifecycle", `${id}:unchanged:${label}`, await ctx.pHp(label), 5);
		recorder.equal("resourceMirrors", `${id}:slot-not-spent`, await ctx.pSlots(item.sourceLabel, 3), 1);
	}
}

async function pCancelPendingMultiTarget (ctx, item) {
	const {recorder, scenario, store, handoff} = ctx;
	const id = `${item.campaignKey}.pending-mhw-cancel`;
	const args = scenario.cancelArgs({actorLabel: "caster", campaign: handoff.campaigns[item.campaignKey], operationId: item.operationId});
	const cancelled = await store.pCancelMultiTargetOperation(args);
	recorder.equal("multiTargetLifecycle", `${id}:cancelled-by-fallback`, cancelled.operation.status, "cancelled");
	recorder.equal("exactReplay", `${id}:cancel-replay`, (await store.pCancelMultiTargetOperation(args)).eventIds, cancelled.eventIds);
	recorder.equal("resourceMirrors", `${id}:slot-not-spent`, await ctx.pSlots(item.sourceLabel, 3), 1);
	for (const label of item.targetLabels) recorder.equal("multiTargetLifecycle", `${id}:unchanged:${label}`, await ctx.pHp(label), 5);
}

async function pCheckMultiTargetPrivacy (ctx) {
	const {recorder, scenario, store, handoff} = ctx;
	const W = handoff.campaigns.workflow;
	const applied = handoff.multiTarget.massHealingWordXPHB;
	const firstTarget = scenario.character(applied.targetLabels[0]);
	const ownerDetail = await store.pGetMultiTargetOperation({accountId: scenario.actor(firstTarget.ownerLabel).accountId, campaignId: W.id, operationId: applied.operationId});
	for (const field of ["sourceCharacterId", "sourceResult", "candidateCount", "counts"]) {
		recorder.check("privacy", `owner-detail-hides-${field}`, !Object.hasOwn(ownerDetail.operation, field));
	}
	recorder.check("privacy", "owner-detail-hides-source-cost", !hasSourceCost(ownerDetail));
	recorder.check("privacy", "owner-detail-shows-own-target", (ownerDetail.operation.targets || []).some(target => target.targetRef === firstTarget.targetRef));
	for (const viewer of ["caster", "dm"]) {
		const detail = await store.pGetMultiTargetOperation({accountId: scenario.actor(viewer).accountId, campaignId: W.id, operationId: applied.operationId});
		const serialized = JSON.stringify(detail.operation.targets || []);
		recorder.check("privacy", `${viewer}-detail-hides-target-refs`, applied.targetLabels.every(label => !serialized.includes(scenario.character(label).targetRef)));
	}
	const outsiderOperation = await pExpectStoreError(store.pGetMultiTargetOperation({accountId: scenario.actor("outsider").accountId, campaignId: W.id, operationId: applied.operationId}));
	recorder.check("privacy", "outsider-operation-hidden", outsiderOperation != null, {code: outsiderOperation});
	const anonymous = await ctx.http.pGetAnonymous(`/api/campaigns/${W.id}/multi-target-operations/${applied.operationId}`);
	recorder.equal("privacy", "anonymous-multi-target-http-rejected", anonymous.statusCode, 401);
}

async function pCheckSingularPrivacy (ctx, campaignKey) {
	const {recorder, scenario, store, handoff} = ctx;
	const lohSource = handoff.lohCases.find(it => it.campaignKey === campaignKey);
	const target = scenario.character(lohSource.targetLabel);
	recorder.equal("privacy", `${campaignKey}.outsider-character-hidden`, await pExpectStoreError(store.pGetCharacter({accountId: scenario.actor("outsider").accountId, characterId: target.id})), "CHARACTER_NOT_FOUND");
	const peerView = await store.pGetCharacter({accountId: scenario.actor("peer").accountId, characterId: scenario.character(lohSource.sourceLabel).id});
	recorder.check("privacy", `${campaignKey}.peer-view-not-owner-truth`, peerView.kind !== "owner_truth", {kind: peerView.kind});
	const lohResourceId = getLayOnHandsPool(await scenario.pRead(lohSource.sourceLabel), lohSource.featureUid).resourceId;
	recorder.check("privacy", `${campaignKey}.peer-view-hides-loh-resource`, Boolean(lohResourceId) && !JSON.stringify(peerView).includes(lohResourceId));
	recorder.equal("privacy", `${campaignKey}.owner-truth-for-owner`, (await store.pGetCharacter({accountId: scenario.actor(target.ownerLabel).accountId, characterId: target.id})).kind, "owner_truth");
	const anonymous = await ctx.http.pGetAnonymous(`/api/campaigns/${handoff.campaigns[campaignKey].id}`);
	recorder.equal("privacy", `${campaignKey}.anonymous-campaign-http-rejected`, anonymous.statusCode, 401);
}

// Fresh singular source/template matrix written by the fallback itself.
async function pRunFreshSingularMatrix (ctx, campaignKey) {
	const {recorder, scenario, store, http, handoff} = ctx;
	const campaign = handoff.campaigns[campaignKey];
	const prefix = `b-${campaignKey}`;
	for (const source of ["phb", "xphb"]) {
		for (const spellKey of ["cw", "hw"]) {
			const sourceLabel = `${prefix}-${spellKey}-${source}-source`;
			const targetLabel = `${prefix}-${spellKey}-${source}-target`;
			await scenario.pCreateCharacter("caster", sourceLabel, campaign, getSpellSourceData(sourceLabel, spellKey, source));
			await scenario.pCreateCharacter("ownerB", targetLabel, campaign, getBaseCharacterData(targetLabel, 5));
			const entity = {type: "spell", uid: `${SPELL[spellKey].name.toLowerCase()}|${source}`, version: ENTITY_VERSION[source]};
			const proposed = await store.pCreateStructuredAction(scenario.singularArgs({actorLabel: "caster", campaign, sourceLabel, targetLabel, entity, template: SPELL[spellKey].template, choice: {castLevel: 1}}));
			const resolved = await store.pResolveStructuredAction(scenario.resolveArgs({actorLabel: "ownerB", campaign, operationId: proposed.operation.operationId}));
			const id = `${campaignKey}.fresh-${spellKey}-${source}`;
			recorder.check("privacy", `${id}:target-owner-hides-source-cost`, !hasSourceCost(resolved));
			const workflow = spellKey === "hw" ? "healingWord" : "sourceTemplateMatrix";
			recorder.equal(workflow, `${id}:applied`, resolved.operation.status, "applied");
			recorder.check(workflow, `${id}:target-healed`, await ctx.pHp(targetLabel) > 5);
			recorder.equal("resourceMirrors", `${id}:slot-spent`, await ctx.pSlots(sourceLabel, 1), 0);
		}
	}
	for (const featureUid of LOH_FEATURE_REFS) {
		for (const amount of LOH_BOUNDARY_CASES) {
			const sourceLabel = `${prefix}-loh-${featureUid}-${amount}-source`;
			const targetLabel = `${prefix}-loh-${featureUid}-${amount}-target`;
			await scenario.pCreateCharacter("caster", sourceLabel, campaign, getLayOnHandsSourceData(sourceLabel, handoff.lohData, featureUid));
			await scenario.pCreateCharacter("ownerB", targetLabel, campaign, getBaseCharacterData(targetLabel, 5));
			const proposed = await store.pCreateStructuredAction(scenario.singularArgs({actorLabel: "caster", campaign, sourceLabel, targetLabel, entity: {...LOH_ENTITY}, template: LOH_TEMPLATE, choice: {amount}}));
			const resolved = await store.pResolveStructuredAction(scenario.resolveArgs({actorLabel: "ownerB", campaign, operationId: proposed.operation.operationId}));
			const id = `${campaignKey}.fresh-loh:${featureUid}:${amount}`;
			recorder.equal("layOnHands", `${id}:applied`, resolved.operation.status, "applied");
			recorder.equal("layOnHands", `${id}:target-hp`, await ctx.pHp(targetLabel), Math.min(100, 5 + amount));
			const pool = getLayOnHandsPool(await scenario.pRead(sourceLabel), featureUid);
			recorder.equal("resourceMirrors", `${id}:mirror`, {current: pool.current, featureUsesCurrent: pool.featureUsesCurrent}, {current: LOH_POOL - amount, featureUsesCurrent: LOH_POOL - amount});
			recorder.check("privacy", `${id}:no-resource-id`, !JSON.stringify(resolved).includes(pool.resourceId) && !hasSourceCost(resolved));
		}
	}
	{
		// Out-of-contract amounts are rejected by the fallback's BFF without touching the source.
		const sourceLabel = `${prefix}-loh-negative-source`;
		const targetLabel = `${prefix}-loh-negative-target`;
		await scenario.pCreateCharacter("caster", sourceLabel, campaign, getLayOnHandsSourceData(sourceLabel, handoff.lohData, LOH_FEATURE_REFS[0]));
		await scenario.pCreateCharacter("ownerB", targetLabel, campaign, getBaseCharacterData(targetLabel, 5));
		const before = await scenario.pSnapshot(sourceLabel);
		for (const amount of [0, 101]) {
			const steps = getHttpActionSteps({campaign, sourceCharacterId: scenario.character(sourceLabel).id, targetRef: scenario.character(targetLabel).targetRef, sourceEntity: {...LOH_ENTITY}, effectTemplateId: LOH_TEMPLATE, choice: {amount}});
			const response = await http.pSend(scenario.actor("caster"), steps.propose);
			recorder.equal("layOnHands", `${campaignKey}.fresh-loh-amount-${amount}:rejected`, {statusCode: response.statusCode, error: response.body?.error}, {statusCode: 400, error: "INVALID_REQUEST"});
		}
		recorder.equal("layOnHands", `${campaignKey}.fresh-loh-negative:source-unchanged`, await scenario.pSnapshot(sourceLabel), before);
	}
}

async function pRunFreshMultiTarget (ctx, campaignKey) {
	const {recorder, scenario, store, handoff} = ctx;
	const campaign = handoff.campaigns[campaignKey];
	for (const source of ["phb", "xphb"]) {
		const prefix = `b-${campaignKey}-mhw-${source}`;
		const id = `${campaignKey}.fresh-mhw-${source}`;
		const sourceLabel = `${prefix}-source`;
		await scenario.pCreateCharacter("caster", sourceLabel, campaign, getSpellSourceData(sourceLabel, "mhw", source));
		const targetLabels = [];
		for (let index = 0; index < MULTI_TARGET_MAXIMUM + 1; ++index) {
			const label = `${prefix}-target-${index}`;
			await scenario.pCreateCharacter(index % 2 ? "ownerB" : "ownerA", label, campaign, getBaseCharacterData(label, index === 0 ? 100 : 5));
			targetLabels.push(label);
		}
		const overMaximum = await pExpectStoreError(store.pCreateMultiTargetOperation(scenario.multiArgs({actorLabel: "caster", campaign, sourceLabel, targetLabels, source})));
		recorder.check("multiTargetLifecycle", `${id}:seven-targets-rejected`, overMaximum != null, {code: overMaximum});
		const selected = targetLabels.slice(0, MULTI_TARGET_MAXIMUM);
		const proposed = await store.pCreateMultiTargetOperation(scenario.multiArgs({actorLabel: "caster", campaign, sourceLabel, targetLabels: selected, source}));
		for (const [index, label] of selected.entries()) {
			await store.pRespondMultiTargetInvitation(scenario.respondArgs({actorLabel: scenario.character(label).ownerLabel, campaign, operationId: proposed.operation.operationId, invitationId: proposed.operation.targets[index].invitationId}));
		}
		const finalized = await store.pFinalizeMultiTargetOperation(scenario.finalizeArgs({actorLabel: "caster", campaign, operationId: proposed.operation.operationId, selectedInvitationIds: proposed.operation.targets.map(target => target.invitationId)}));
		recorder.equal("multiTargetLifecycle", `${id}:six-targets-applied`, finalized.operation.status, "applied");
		recorder.equal("multiTargetLifecycle", `${id}:full-hp-no-op`, await ctx.pHp(selected[0]), 100);
		for (const label of selected.slice(1)) recorder.check("multiTargetLifecycle", `${id}:healed:${label}`, await ctx.pHp(label) > 5);
		recorder.equal("resourceMirrors", `${id}:slot-spent`, await ctx.pSlots(sourceLabel, 3), 0);
	}
}

// The active configuration's enrollment gates hold in a campaign it does not enroll.
async function pCheckEnrollmentGates (ctx, campaignKey, {singular, multiTarget}) {
	const {recorder, scenario, store, handoff} = ctx;
	const campaign = handoff.campaigns[campaignKey];
	const sourceLabel = `b-gate-${campaignKey}-hw-source`;
	const targetLabel = `b-gate-${campaignKey}-hw-target`;
	await scenario.pCreateCharacter("caster", sourceLabel, campaign, getSpellSourceData(sourceLabel, "hw", "xphb"));
	await scenario.pCreateCharacter("ownerA", targetLabel, campaign, getBaseCharacterData(targetLabel, 5));
	if (singular) {
		const result = await pExpectStoreError(store.pCreateStructuredAction(scenario.singularArgs({
			actorLabel: "caster", campaign, sourceLabel, targetLabel, entity: {type: "spell", uid: "healing word|xphb", version: ENTITY_VERSION.xphb}, template: SPELL.hw.template, choice: {castLevel: 1},
		})));
		recorder.equal("sourceTemplateMatrix", `${campaignKey}.unenrolled-peer-cost-gated`, result, "CAPABILITY_UNAVAILABLE");
	}
	if (multiTarget) {
		const mhwSource = `b-gate-${campaignKey}-mhw-source`;
		await scenario.pCreateCharacter("caster", mhwSource, campaign, getSpellSourceData(mhwSource, "mhw", "xphb"));
		const result = await pExpectStoreError(store.pCreateMultiTargetOperation(scenario.multiArgs({actorLabel: "caster", campaign, sourceLabel: mhwSource, targetLabels: [targetLabel], source: "xphb"})));
		recorder.equal("multiTargetLifecycle", `${campaignKey}.unenrolled-multi-target-gated`, result, "CAPABILITY_UNAVAILABLE");
	}
}

/**
 * Recovers the candidate-written history with the fallback's exact code and proves every reviewed
 * workflow for one configuration phase. Throws QualificationFailure on the first failing check.
 *   superset  The BFF runs the candidate's superset configuration (exact + synthetic campaign): the
 *             synthetic campaign's full singular and multi-target workflows.
 *   exact     The BFF runs the exact (production) configuration: real-ID peer campaign workflows,
 *             replay of all history, and the synthetic campaign's pending operations, which must
 *             cancel normally and fail closed on finish now that it is unenrolled.
 */
export async function pRunFallbackQualification ({store, queryable, pRequest, sign, cookieSecret, handoff, pGetRecoveryCompatibility, phase, fallbackDescriptor = null, log = () => {}}) {
	if (handoff?.schemaVersion !== HANDOFF_SCHEMA_VERSION) throw new QualificationFailure("Unsupported qualification handoff.");
	if (!FALLBACK_PHASES.includes(phase)) throw new QualificationFailure(`Unknown fallback qualification phase ${phase}.`);
	const ctx = createFallbackContext({store, queryable, pRequest, sign, cookieSecret, handoff, log});
	const peerLabels = Object.values(handoff.characters).filter(character => character.campaignId === handoff.campaigns.peer.id).map(character => character.label);

	const compatibilityBefore = await pCheckCompatibility(ctx, pGetRecoveryCompatibility, queryable, "recovery-compatibility-before", fallbackDescriptor);
	if (phase === "superset") {
		checkReadBack(ctx, await ctx.pSnapshotAll(), Object.keys(handoff.snapshots));
		await pCheckHttpReplays(ctx, "workflow");
		await pCheckStoreReplays(ctx);
		await pCheckCandidateSingularOutcomes(ctx, "workflow");
		await pCheckCandidateMultiTargetOutcomes(ctx);
		await pTakeOverPendingLayOnHands(ctx, handoff.pending.workflowLayOnHands);
		await pFinishPendingMultiTarget(ctx, handoff.pending.workflowMultiTargetFinish, "pending-mhw-finish", {expectedStatus: "applied"});
		await pCheckMultiTargetPrivacy(ctx);
		await pCheckSingularPrivacy(ctx, "workflow");
		await pRunFreshSingularMatrix(ctx, "workflow");
		await pRunFreshMultiTarget(ctx, "workflow");
		await pCheckEnrollmentGates(ctx, "control", {singular: true, multiTarget: true});
	} else {
		// The superset phase never touches the real-ID peer campaign, so it still reads as written.
		checkReadBack(ctx, await ctx.pSnapshotAll(), peerLabels);
		await pCheckHttpReplays(ctx, "peer");
		await pCheckStoreReplays(ctx);
		await pCheckCandidateSingularOutcomes(ctx, "peer");
		await pTakeOverPendingLayOnHands(ctx, handoff.pending.peerLayOnHands);
		if (handoff.pending.peerMultiTargetFinish) {
			await pFinishPendingMultiTarget(ctx, handoff.pending.peerMultiTargetFinish, "pending-mhw-finish", {expectedStatus: "applied"});
		}
		await pFinishPendingMultiTarget(ctx, handoff.pending.workflowMultiTargetFinishExact, "pending-mhw-finish-unenrolled", {expectedStatus: "failed"});
		await pCancelPendingMultiTarget(ctx, handoff.pending.workflowMultiTargetCancel);
		await pCheckSingularPrivacy(ctx, "peer");
		await pRunFreshSingularMatrix(ctx, "peer");
		if (handoff.isPeerCampaignMultiTarget) await pRunFreshMultiTarget(ctx, "peer");
		await pCheckEnrollmentGates(ctx, "workflow", {singular: true, multiTarget: true});
		if (!handoff.isPeerCampaignMultiTarget) await pCheckEnrollmentGates(ctx, "peer", {singular: false, multiTarget: true});
		await pCheckEnrollmentGates(ctx, "control", {singular: true, multiTarget: true});
	}
	const compatibilityAfter = await pCheckCompatibility(ctx, pGetRecoveryCompatibility, queryable, "recovery-compatibility-after", fallbackDescriptor);

	const checks = ctx.recorder.checks.map(check => ({phase, ...check}));
	const workflows = Object.fromEntries(WORKFLOW_KEYS.map(key => {
		const keyed = checks.filter(check => check.workflow === key);
		return [key, keyed.length > 0 && keyed.every(check => check.ok)];
	}));
	return {phase, workflows, checkCount: checks.length, checks, compatibility: {before: compatibilityBefore, after: compatibilityAfter}};
}
