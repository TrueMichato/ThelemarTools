// Full-workflow recovery qualification scenarios. This module is executed twice against the same
// database: once by the candidate (M) source to write protocol-6 history, and once inside the
// qualified fallback's exact BFF image (B) to recover and replay that history. It deliberately
// imports only Node built-ins so it can be mounted read-only into any Hub BFF image; the store,
// HTTP client and cookie signer are injected by the caller.
import crypto from "node:crypto";

export const HANDOFF_SCHEMA_VERSION = 1;
export const QUALIFICATION_APP_ORIGIN = "https://hub-qualification.invalid";

const SESSION_COOKIE = "__Host-hub_session";
const ENTITY_VERSION = {phb: "phb-2014-v1", xphb: "xphb-2024-v1"};
const SPELL = {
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

class Recorder {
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
		const ok = JSON.stringify(actual) === JSON.stringify(expected);
		return this.check(workflow, id, ok, ok ? undefined : {actual, expected});
	}
}

async function pExpectStoreError (promise) {
	try {
		await promise;
		return null;
	} catch (error) {
		if (error?.name === "QualificationFailure") throw error;
		return error?.code || error?.name || "ERROR";
	}
}

/* ------------------------------------------------ Fixtures ----------------------------------------------- */

async function pCreateActor (store, label) {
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

function getBaseCharacterData (name, hp) {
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

function getSpellSourceData (name, spellKey, source) {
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

class Scenario {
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

class HttpActorClient {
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
 * Writes protocol-6 singular and multi-target history with the candidate's own code into the
 * workflow campaign, leaving live operations for the fallback to finish.
 */
export async function pRunHandoffWrites ({store, pRequest, sign, cookieSecret, lohData, workflowCampaignId, configuredCampaignIds}) {
	for (const uid of LOH_FEATURE_REFS) {
		if (!lohData?.[uid]) throw new QualificationFailure(`Lay on Hands source data for ${uid} is required.`);
	}
	const scenario = new Scenario({store});
	const http = new HttpActorClient({pRequest, sign, cookieSecret, origin: QUALIFICATION_APP_ORIGIN});
	for (const label of ["dm", "caster", "ownerA", "ownerB", "peer", "outsider"]) scenario.actors[label] = await pCreateActor(store, label);
	const dm = scenario.actor("dm");

	const campaigns = {configured: []};
	campaigns.workflow = await pCreateCampaignWithRules(store, dm, {forcedId: workflowCampaignId, name: "Recovery qualification workflow campaign"});
	for (const campaignId of configuredCampaignIds.filter(id => id !== workflowCampaignId)) {
		campaigns.configured.push(await pCreateCampaignWithRules(store, dm, {forcedId: campaignId, name: "Recovery qualification configured campaign"}));
	}
	campaigns.control = await pCreateCampaignWithRules(store, dm, {name: "Recovery qualification unconfigured control campaign"});
	for (const label of ["caster", "ownerA", "ownerB", "peer"]) {
		await pJoin(store, dm, scenario.actor(label), campaigns.workflow);
		await pJoin(store, dm, scenario.actor(label), campaigns.control);
	}
	const W = campaigns.workflow;

	const storeReplays = [];
	const httpReplays = [];
	const pStore = async (name, method, args) => {
		const result = await store[method](args);
		storeReplays.push({name, method, args, expected: {eventIds: result.eventIds, status: result.operation?.status ?? null}});
		return result;
	};
	const pHttpStep = async (steps, actorLabel, step) => {
		const response = await http.pSend(scenario.actor(actorLabel), step);
		if (response.statusCode >= 300) throw new QualificationFailure(`Candidate HTTP write failed for ${step.url}.`, {statusCode: response.statusCode, error: response.body?.error});
		steps.push({actorLabel, ...step, expected: {statusCode: response.statusCode, eventIds: response.body.eventIds, status: response.body.operation?.status ?? null}});
		return response.body;
	};
	const pHttpAction = async (name, {sourceLabel, targetLabel, sourceEntity, effectTemplateId, choice}) => {
		const steps = [];
		const http = getHttpActionSteps({campaign: W, sourceCharacterId: scenario.character(sourceLabel).id, targetRef: scenario.character(targetLabel).targetRef, sourceEntity, effectTemplateId, choice});
		const proposed = await pHttpStep(steps, "caster", http.propose);
		await pHttpStep(steps, scenario.character(targetLabel).ownerLabel, http.resolve(proposed.operation.operationId));
		httpReplays.push({name, sourceLabel, targetLabel, steps});
	};

	// Singular spells: Cure Wounds through the store, Healing Word through the candidate's HTTP surface.
	for (const source of ["phb", "xphb"]) {
		for (const spellKey of ["cw", "hw"]) {
			const sourceLabel = `m-${spellKey}-${source}-source`;
			const targetLabel = `m-${spellKey}-${source}-target`;
			await scenario.pCreateCharacter("caster", sourceLabel, W, getSpellSourceData(sourceLabel, spellKey, source));
			await scenario.pCreateCharacter("ownerA", targetLabel, W, getBaseCharacterData(targetLabel, 5));
			const sourceEntity = {type: "spell", uid: `${SPELL[spellKey].name.toLowerCase()}|${source}`, version: ENTITY_VERSION[source]};
			const choice = {castLevel: SPELL[spellKey].level};
			if (spellKey === "hw") {
				await pHttpAction(`healingWord${source.toUpperCase()}`, {sourceLabel, targetLabel, sourceEntity, effectTemplateId: SPELL.hw.template, choice});
				continue;
			}
			const proposed = await pStore(`cureWounds${source.toUpperCase()}.propose`, "pCreateStructuredAction", scenario.singularArgs({actorLabel: "caster", campaign: W, sourceLabel, targetLabel, entity: sourceEntity, template: SPELL.cw.template, choice}));
			await pStore(`cureWounds${source.toUpperCase()}.resolve`, "pResolveStructuredAction", scenario.resolveArgs({actorLabel: "ownerA", campaign: W, operationId: proposed.operation.operationId}));
		}
	}

	// Lay on Hands: every boundary amount for both reviewed feature identities; 11 and 100 on the
	// default identity are written over HTTP so the fallback replays them through its own BFF.
	const lohCases = [];
	for (const featureUid of LOH_FEATURE_REFS) {
		const refKey = featureUid === LOH_FEATURE_REFS[0] ? "xphb" : "paladin";
		for (const amount of LOH_BOUNDARY_CASES) {
			const sourceLabel = `m-loh-${refKey}-${amount}-source`;
			const targetLabel = `m-loh-${refKey}-${amount}-target`;
			await scenario.pCreateCharacter("caster", sourceLabel, W, getLayOnHandsSourceData(sourceLabel, lohData, featureUid));
			await scenario.pCreateCharacter("ownerA", targetLabel, W, getBaseCharacterData(targetLabel, 5));
			if (refKey === "xphb" && amount !== 1) {
				await pHttpAction(`layOnHands${amount}`, {sourceLabel, targetLabel, sourceEntity: {...LOH_ENTITY}, effectTemplateId: LOH_TEMPLATE, choice: {amount}});
			} else {
				const proposed = await pStore(`layOnHands.${refKey}.${amount}.propose`, "pCreateStructuredAction", scenario.singularArgs({actorLabel: "caster", campaign: W, sourceLabel, targetLabel, entity: {...LOH_ENTITY}, template: LOH_TEMPLATE, choice: {amount}}));
				await pStore(`layOnHands.${refKey}.${amount}.resolve`, "pResolveStructuredAction", scenario.resolveArgs({actorLabel: "ownerA", campaign: W, operationId: proposed.operation.operationId}));
			}
			lohCases.push({featureUid, amount, sourceLabel, targetLabel, expectedTargetHp: Math.min(100, 5 + amount), expectedPool: LOH_POOL - amount});
		}
	}

	// Mass Healing Word at the six-target maximum, including a full-HP no-op target.
	const pCreateMultiFixture = async (prefix, source, count, {fullIndex = -1} = {}) => {
		const sourceLabel = `${prefix}-source`;
		await scenario.pCreateCharacter("caster", sourceLabel, W, getSpellSourceData(sourceLabel, "mhw", source));
		const targetLabels = [];
		for (let index = 0; index < count; ++index) {
			const label = `${prefix}-target-${index}`;
			await scenario.pCreateCharacter(index % 2 ? "ownerB" : "ownerA", label, W, getBaseCharacterData(label, index === fullIndex ? 100 : 5));
			targetLabels.push(label);
		}
		return {sourceLabel, targetLabels};
	};
	const pApprove = async (name, operation, targetLabels, indexes) => {
		for (const index of indexes) {
			await pStore(`${name}.respond.${index}`, "pRespondMultiTargetInvitation", scenario.respondArgs({
				actorLabel: scenario.character(targetLabels[index]).ownerLabel,
				campaign: W,
				operationId: operation.operationId,
				invitationId: operation.targets[index].invitationId,
			}));
		}
	};
	const multiTarget = {};
	for (const source of ["phb", "xphb"]) {
		const name = `massHealingWord${source.toUpperCase()}`;
		const fullTargetIndex = MULTI_TARGET_MAXIMUM - 1;
		const fixture = await pCreateMultiFixture(`m-mhw-${source}`, source, MULTI_TARGET_MAXIMUM, {fullIndex: fullTargetIndex});
		const proposed = await pStore(`${name}.propose`, "pCreateMultiTargetOperation", scenario.multiArgs({actorLabel: "caster", campaign: W, sourceLabel: fixture.sourceLabel, targetLabels: fixture.targetLabels, source}));
		await pApprove(name, proposed.operation, fixture.targetLabels, fixture.targetLabels.map((_, index) => index));
		const finalized = await pStore(`${name}.finalize`, "pFinalizeMultiTargetOperation", scenario.finalizeArgs({
			actorLabel: "caster",
			campaign: W,
			operationId: proposed.operation.operationId,
			selectedInvitationIds: proposed.operation.targets.map(target => target.invitationId),
		}));
		if (finalized.operation.status !== "applied") throw new QualificationFailure(`Candidate ${name} did not apply.`, {status: finalized.operation.status});
		multiTarget[name] = {...fixture, operationId: proposed.operation.operationId, fullTargetIndex};
	}
	{
		const fixture = await pCreateMultiFixture("m-mhw-cancelled", "xphb", 2);
		const proposed = await pStore("massHealingWordCancelled.propose", "pCreateMultiTargetOperation", scenario.multiArgs({actorLabel: "caster", campaign: W, sourceLabel: fixture.sourceLabel, targetLabels: fixture.targetLabels, source: "xphb"}));
		const cancelled = await pStore("massHealingWordCancelled.cancel", "pCancelMultiTargetOperation", scenario.cancelArgs({actorLabel: "caster", campaign: W, operationId: proposed.operation.operationId}));
		if (cancelled.operation.status !== "cancelled") throw new QualificationFailure("Candidate cancellation did not terminalize.", {status: cancelled.operation.status});
		multiTarget.massHealingWordCancelled = {...fixture, operationId: proposed.operation.operationId};
	}

	// Live operations the fallback must take over.
	const pending = {};
	{
		const fixture = await pCreateMultiFixture("m-pending-finish", "xphb", 3);
		const proposed = await pStore("pendingFinish.propose", "pCreateMultiTargetOperation", scenario.multiArgs({actorLabel: "caster", campaign: W, sourceLabel: fixture.sourceLabel, targetLabels: fixture.targetLabels, source: "xphb"}));
		await pApprove("pendingFinish", proposed.operation, fixture.targetLabels, [0]);
		pending.multiTargetFinish = {...fixture, operationId: proposed.operation.operationId, invitationIds: proposed.operation.targets.map(target => target.invitationId), approvedIndexes: [0]};
	}
	{
		const fixture = await pCreateMultiFixture("m-pending-cancel", "phb", 2);
		const proposed = await pStore("pendingCancel.propose", "pCreateMultiTargetOperation", scenario.multiArgs({actorLabel: "caster", campaign: W, sourceLabel: fixture.sourceLabel, targetLabels: fixture.targetLabels, source: "phb"}));
		pending.multiTargetCancel = {...fixture, operationId: proposed.operation.operationId};
	}
	{
		const sourceLabel = "m-pending-loh-source";
		const targetLabel = "m-pending-loh-target";
		await scenario.pCreateCharacter("caster", sourceLabel, W, getLayOnHandsSourceData(sourceLabel, lohData, LOH_FEATURE_REFS[0]));
		await scenario.pCreateCharacter("ownerA", targetLabel, W, getBaseCharacterData(targetLabel, 5));
		const proposed = await pStore("pendingLayOnHands.propose", "pCreateStructuredAction", scenario.singularArgs({
			actorLabel: "caster", campaign: W, sourceLabel, targetLabel, entity: {...LOH_ENTITY}, template: LOH_TEMPLATE, choice: {amount: 11},
		}));
		pending.layOnHands = {sourceLabel, targetLabel, operationId: proposed.operation.operationId, amount: 11, featureUid: LOH_FEATURE_REFS[0]};
	}

	const snapshots = {};
	for (const label of Object.keys(scenario.characters)) snapshots[label] = await scenario.pSnapshot(label);

	return {
		schemaVersion: HANDOFF_SCHEMA_VERSION,
		appOrigin: QUALIFICATION_APP_ORIGIN,
		campaigns,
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

/**
 * Recovers the candidate-written history with the fallback's exact code and proves every
 * reviewed workflow. Throws QualificationFailure on the first failing check.
 */
export async function pRunFallbackQualification ({store, queryable, pRequest, sign, cookieSecret, handoff, pGetRecoveryCompatibility, log = () => {}}) {
	if (handoff?.schemaVersion !== HANDOFF_SCHEMA_VERSION) throw new QualificationFailure("Unsupported qualification handoff.");
	const recorder = new Recorder(log);
	const scenario = new Scenario({store});
	Object.assign(scenario.actors, handoff.actors);
	Object.assign(scenario.characters, handoff.characters);
	const http = new HttpActorClient({pRequest, sign, cookieSecret, origin: handoff.appOrigin});
	const W = handoff.campaigns.workflow;
	const C = handoff.campaigns.control;
	const pCountEvents = async () => Number((await queryable.query("SELECT count(*)::int AS count FROM hub.domain_events")).rows[0].count);
	const labels = Object.keys(handoff.snapshots);
	const pSnapshotAll = async () => {
		const out = {};
		for (const label of labels) out[label] = await scenario.pSnapshot(label);
		return out;
	};
	const pSlots = async (label, level) => (await scenario.pRead(label)).data.spellcasting.spellSlots[String(level)].current;
	const pHp = async label => (await scenario.pRead(label)).data.hp.current;

	// 1. Recovery preflight on candidate-written history, with the fallback's own checker.
	const compatibilityBefore = await pGetRecoveryCompatibility(queryable);
	recorder.equal("multiTargetLifecycle", "recovery-compatibility-before", {compatible: compatibilityBefore.compatible, blockers: compatibilityBefore.blockers}, {compatible: true, blockers: []});
	recorder.check("multiTargetLifecycle", "candidate-wrote-0011-usage-marker", compatibilityBefore.diagnostics?.multiTarget?.usageMarkerPresent === true);
	recorder.check("sourceTemplateMatrix", "candidate-wrote-singular-history", compatibilityBefore.diagnostics?.singularOperationCount >= 11, {count: compatibilityBefore.diagnostics?.singularOperationCount});
	recorder.check("multiTargetLifecycle", "candidate-wrote-multi-target-history", compatibilityBefore.diagnostics?.multiTargetOperationCount >= 5, {count: compatibilityBefore.diagnostics?.multiTargetOperationCount});

	// 2. The fallback reads exactly what the candidate committed.
	const readBack = await pSnapshotAll();
	for (const label of labels) recorder.equal("exactReplay", `read-back:${label}`, readBack[label], handoff.snapshots[label]);

	// 3. Exact replay through the fallback's own BFF HTTP surface.
	for (const replay of handoff.httpReplays) {
		const eventsBefore = await pCountEvents();
		for (const [index, step] of replay.steps.entries()) {
			const response = await http.pSend(scenario.actor(step.actorLabel), step);
			recorder.equal("exactReplay", `${replay.name}:http-step-${index}`, {statusCode: response.statusCode, eventIds: response.body?.eventIds}, {statusCode: step.expected.statusCode, eventIds: step.expected.eventIds});
		}
		recorder.equal("exactReplay", `${replay.name}:no-new-events`, await pCountEvents(), eventsBefore);
		for (const label of [replay.sourceLabel, replay.targetLabel]) {
			recorder.equal("exactReplay", `${replay.name}:unchanged:${label}`, await scenario.pSnapshot(label), handoff.snapshots[label]);
		}
	}

	// 4. Exact replay of every candidate-written store command (singular, respond, finalize, cancel).
	{
		const eventsBefore = await pCountEvents();
		for (const replay of handoff.storeReplays) {
			const result = await store[replay.method](replay.args);
			recorder.equal("exactReplay", `${replay.name}:store-replay`, result.eventIds, replay.expected.eventIds);
		}
		recorder.equal("exactReplay", "store-replays:no-new-events", await pCountEvents(), eventsBefore);
		const after = await pSnapshotAll();
		for (const label of labels) recorder.equal("exactReplay", `store-replays:unchanged:${label}`, after[label], handoff.snapshots[label]);
	}

	// 5. Candidate-applied outcomes and resource mirrors as the fallback reads them.
	for (const lohCase of handoff.lohCases) {
		const pool = getLayOnHandsPool(await scenario.pRead(lohCase.sourceLabel), lohCase.featureUid);
		recorder.equal("resourceMirrors", `candidate-loh:${lohCase.featureUid}:${lohCase.amount}:mirror`, {current: pool.current, featureUsesCurrent: pool.featureUsesCurrent}, {current: lohCase.expectedPool, featureUsesCurrent: lohCase.expectedPool});
		recorder.equal("layOnHands", `candidate-loh:${lohCase.featureUid}:${lohCase.amount}:target-hp`, await pHp(lohCase.targetLabel), lohCase.expectedTargetHp);
	}
	for (const replay of handoff.httpReplays.filter(it => it.name.startsWith("healingWord"))) {
		recorder.equal("resourceMirrors", `candidate-${replay.name}:slot-spent`, await pSlots(replay.sourceLabel, 1), 0);
		recorder.check("healingWord", `candidate-${replay.name}:target-healed`, await pHp(replay.targetLabel) > 5);
	}
	for (const [name, fixture] of Object.entries(handoff.multiTarget)) {
		if (name === "massHealingWordCancelled") {
			recorder.equal("resourceMirrors", `candidate-${name}:slot-not-spent`, await pSlots(fixture.sourceLabel, 3), 1);
			continue;
		}
		for (const [index, label] of fixture.targetLabels.entries()) {
			const hp = await pHp(label);
			recorder.check("multiTargetLifecycle", `candidate-${name}:target-${index}`, index === fixture.fullTargetIndex ? hp === 100 : hp > 5, {hp});
		}
		recorder.equal("resourceMirrors", `candidate-${name}:slot-spent`, await pSlots(fixture.sourceLabel, 3), 0);
	}

	// 6. The fallback takes over live candidate operations.
	{
		const item = handoff.pending.layOnHands;
		const args = scenario.resolveArgs({actorLabel: "ownerA", campaign: W, operationId: item.operationId});
		const resolved = await store.pResolveStructuredAction(args);
		recorder.equal("layOnHands", "pending-loh:applied-by-fallback", resolved.operation.status, "applied");
		recorder.equal("exactReplay", "pending-loh:fallback-replay", (await store.pResolveStructuredAction(args)).eventIds, resolved.eventIds);
		const pool = getLayOnHandsPool(await scenario.pRead(item.sourceLabel), item.featureUid);
		recorder.check("privacy", "pending-loh:no-resource-id", !JSON.stringify(resolved).includes(pool.resourceId));
		recorder.equal("resourceMirrors", "pending-loh:mirror", {current: pool.current, featureUsesCurrent: pool.featureUsesCurrent}, {current: LOH_POOL - item.amount, featureUsesCurrent: LOH_POOL - item.amount});
		recorder.equal("layOnHands", "pending-loh:target-hp", await pHp(item.targetLabel), 5 + item.amount);
	}
	{
		const item = handoff.pending.multiTargetFinish;
		for (const index of item.targetLabels.map((_, index) => index).filter(index => !item.approvedIndexes.includes(index))) {
			const args = scenario.respondArgs({actorLabel: scenario.character(item.targetLabels[index]).ownerLabel, campaign: W, operationId: item.operationId, invitationId: item.invitationIds[index]});
			const responded = await store.pRespondMultiTargetInvitation(args);
			recorder.equal("exactReplay", `pending-mhw-finish:respond-${index}-replay`, (await store.pRespondMultiTargetInvitation(args)).eventIds, responded.eventIds);
		}
		const finalizeArgs = scenario.finalizeArgs({actorLabel: "caster", campaign: W, operationId: item.operationId, selectedInvitationIds: item.invitationIds});
		const finalized = await store.pFinalizeMultiTargetOperation(finalizeArgs);
		recorder.equal("multiTargetLifecycle", "pending-mhw-finish:applied-by-fallback", finalized.operation.status, "applied");
		recorder.equal("exactReplay", "pending-mhw-finish:finalize-replay", (await store.pFinalizeMultiTargetOperation(finalizeArgs)).eventIds, finalized.eventIds);
		const serializedTargets = JSON.stringify(finalized.operation.targets || []);
		recorder.check("privacy", "pending-mhw-finish:finalize-hides-target-refs", item.targetLabels.every(label => !serializedTargets.includes(scenario.character(label).targetRef)));
		const targetOwnerView = await store.pGetMultiTargetOperation({accountId: scenario.actor(scenario.character(item.targetLabels[0]).ownerLabel).accountId, campaignId: W.id, operationId: item.operationId});
		recorder.check("privacy", "pending-mhw-finish:target-owner-hides-source-cost", !hasSourceCost(targetOwnerView));
		for (const label of item.targetLabels) recorder.check("multiTargetLifecycle", `pending-mhw-finish:healed:${label}`, await pHp(label) > 5);
		recorder.equal("resourceMirrors", "pending-mhw-finish:slot-spent", await pSlots(item.sourceLabel, 3), 0);
	}
	{
		const item = handoff.pending.multiTargetCancel;
		const args = scenario.cancelArgs({actorLabel: "caster", campaign: W, operationId: item.operationId});
		const cancelled = await store.pCancelMultiTargetOperation(args);
		recorder.equal("multiTargetLifecycle", "pending-mhw-cancel:cancelled-by-fallback", cancelled.operation.status, "cancelled");
		recorder.equal("exactReplay", "pending-mhw-cancel:cancel-replay", (await store.pCancelMultiTargetOperation(args)).eventIds, cancelled.eventIds);
		recorder.equal("resourceMirrors", "pending-mhw-cancel:slot-not-spent", await pSlots(item.sourceLabel, 3), 1);
		for (const label of item.targetLabels) recorder.equal("multiTargetLifecycle", `pending-mhw-cancel:unchanged:${label}`, await pHp(label), 5);
	}

	// 7. Privacy projections over candidate history.
	{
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
		recorder.equal("privacy", "outsider-character-hidden", await pExpectStoreError(store.pGetCharacter({accountId: scenario.actor("outsider").accountId, characterId: firstTarget.id})), "CHARACTER_NOT_FOUND");
		const outsiderOperation = await pExpectStoreError(store.pGetMultiTargetOperation({accountId: scenario.actor("outsider").accountId, campaignId: W.id, operationId: applied.operationId}));
		recorder.check("privacy", "outsider-operation-hidden", outsiderOperation != null, {code: outsiderOperation});
		const lohSource = handoff.lohCases[0];
		const peerView = await store.pGetCharacter({accountId: scenario.actor("peer").accountId, characterId: scenario.character(lohSource.sourceLabel).id});
		recorder.check("privacy", "peer-view-not-owner-truth", peerView.kind !== "owner_truth", {kind: peerView.kind});
		const lohResourceId = getLayOnHandsPool(await scenario.pRead(lohSource.sourceLabel), lohSource.featureUid).resourceId;
		recorder.check("privacy", "peer-view-hides-loh-resource", Boolean(lohResourceId) && !JSON.stringify(peerView).includes(lohResourceId));
		recorder.equal("privacy", "owner-truth-for-owner", (await store.pGetCharacter({accountId: scenario.actor("ownerA").accountId, characterId: firstTarget.id})).kind, "owner_truth");
		const anonymous = await http.pGetAnonymous(`/api/campaigns/${W.id}/multi-target-operations/${applied.operationId}`);
		recorder.equal("privacy", "anonymous-http-rejected", anonymous.statusCode, 401);
	}

	// 8. Fresh full source/template matrix written by the fallback itself.
	for (const source of ["phb", "xphb"]) {
		for (const spellKey of ["cw", "hw"]) {
			const sourceLabel = `b-${spellKey}-${source}-source`;
			const targetLabel = `b-${spellKey}-${source}-target`;
			await scenario.pCreateCharacter("caster", sourceLabel, W, getSpellSourceData(sourceLabel, spellKey, source));
			await scenario.pCreateCharacter("ownerB", targetLabel, W, getBaseCharacterData(targetLabel, 5));
			const entity = {type: "spell", uid: `${SPELL[spellKey].name.toLowerCase()}|${source}`, version: ENTITY_VERSION[source]};
			const proposed = await store.pCreateStructuredAction(scenario.singularArgs({actorLabel: "caster", campaign: W, sourceLabel, targetLabel, entity, template: SPELL[spellKey].template, choice: {castLevel: 1}}));
			const resolved = await store.pResolveStructuredAction(scenario.resolveArgs({actorLabel: "ownerB", campaign: W, operationId: proposed.operation.operationId}));
			recorder.check("privacy", `fresh-${spellKey}-${source}:target-owner-hides-source-cost`, !hasSourceCost(resolved));
			const workflow = spellKey === "hw" ? "healingWord" : "sourceTemplateMatrix";
			recorder.equal(workflow, `fresh-${spellKey}-${source}:applied`, resolved.operation.status, "applied");
			recorder.check(workflow, `fresh-${spellKey}-${source}:target-healed`, await pHp(targetLabel) > 5);
			recorder.equal("resourceMirrors", `fresh-${spellKey}-${source}:slot-spent`, await pSlots(sourceLabel, 1), 0);
		}
	}
	for (const featureUid of LOH_FEATURE_REFS) {
		for (const amount of LOH_BOUNDARY_CASES) {
			const sourceLabel = `b-loh-${featureUid}-${amount}-source`;
			const targetLabel = `b-loh-${featureUid}-${amount}-target`;
			await scenario.pCreateCharacter("caster", sourceLabel, W, getLayOnHandsSourceData(sourceLabel, handoff.lohData, featureUid));
			await scenario.pCreateCharacter("ownerB", targetLabel, W, getBaseCharacterData(targetLabel, 5));
			const proposed = await store.pCreateStructuredAction(scenario.singularArgs({actorLabel: "caster", campaign: W, sourceLabel, targetLabel, entity: {...LOH_ENTITY}, template: LOH_TEMPLATE, choice: {amount}}));
			const resolved = await store.pResolveStructuredAction(scenario.resolveArgs({actorLabel: "ownerB", campaign: W, operationId: proposed.operation.operationId}));
			recorder.equal("layOnHands", `fresh-loh:${featureUid}:${amount}:applied`, resolved.operation.status, "applied");
			recorder.equal("layOnHands", `fresh-loh:${featureUid}:${amount}:target-hp`, await pHp(targetLabel), Math.min(100, 5 + amount));
			const pool = getLayOnHandsPool(await scenario.pRead(sourceLabel), featureUid);
			recorder.equal("resourceMirrors", `fresh-loh:${featureUid}:${amount}:mirror`, {current: pool.current, featureUsesCurrent: pool.featureUsesCurrent}, {current: LOH_POOL - amount, featureUsesCurrent: LOH_POOL - amount});
			recorder.check("privacy", `fresh-loh:${featureUid}:${amount}:no-resource-id`, !JSON.stringify(resolved).includes(pool.resourceId) && !hasSourceCost(resolved));
		}
	}
	{
		// Out-of-contract amounts are rejected by the fallback's BFF without touching the source.
		const sourceLabel = "b-loh-negative-source";
		const targetLabel = "b-loh-negative-target";
		await scenario.pCreateCharacter("caster", sourceLabel, W, getLayOnHandsSourceData(sourceLabel, handoff.lohData, LOH_FEATURE_REFS[0]));
		await scenario.pCreateCharacter("ownerB", targetLabel, W, getBaseCharacterData(targetLabel, 5));
		const before = await scenario.pSnapshot(sourceLabel);
		for (const amount of [0, 101]) {
			const steps = getHttpActionSteps({campaign: W, sourceCharacterId: scenario.character(sourceLabel).id, targetRef: scenario.character(targetLabel).targetRef, sourceEntity: {...LOH_ENTITY}, effectTemplateId: LOH_TEMPLATE, choice: {amount}});
			const response = await http.pSend(scenario.actor("caster"), steps.propose);
			recorder.equal("layOnHands", `fresh-loh-amount-${amount}:rejected`, {statusCode: response.statusCode, error: response.body?.error}, {statusCode: 400, error: "INVALID_REQUEST"});
		}
		recorder.equal("layOnHands", "fresh-loh-negative:source-unchanged", await scenario.pSnapshot(sourceLabel), before);
	}
	for (const source of ["phb", "xphb"]) {
		const prefix = `b-mhw-${source}`;
		const sourceLabel = `${prefix}-source`;
		await scenario.pCreateCharacter("caster", sourceLabel, W, getSpellSourceData(sourceLabel, "mhw", source));
		const targetLabels = [];
		for (let index = 0; index < MULTI_TARGET_MAXIMUM + 1; ++index) {
			const label = `${prefix}-target-${index}`;
			await scenario.pCreateCharacter(index % 2 ? "ownerB" : "ownerA", label, W, getBaseCharacterData(label, index === 0 ? 100 : 5));
			targetLabels.push(label);
		}
		const overMaximum = await pExpectStoreError(store.pCreateMultiTargetOperation(scenario.multiArgs({actorLabel: "caster", campaign: W, sourceLabel, targetLabels, source})));
		recorder.check("multiTargetLifecycle", `fresh-mhw-${source}:seven-targets-rejected`, overMaximum != null, {code: overMaximum});
		const selected = targetLabels.slice(0, MULTI_TARGET_MAXIMUM);
		const proposed = await store.pCreateMultiTargetOperation(scenario.multiArgs({actorLabel: "caster", campaign: W, sourceLabel, targetLabels: selected, source}));
		for (const [index, label] of selected.entries()) {
			await store.pRespondMultiTargetInvitation(scenario.respondArgs({actorLabel: scenario.character(label).ownerLabel, campaign: W, operationId: proposed.operation.operationId, invitationId: proposed.operation.targets[index].invitationId}));
		}
		const finalized = await store.pFinalizeMultiTargetOperation(scenario.finalizeArgs({actorLabel: "caster", campaign: W, operationId: proposed.operation.operationId, selectedInvitationIds: proposed.operation.targets.map(target => target.invitationId)}));
		recorder.equal("multiTargetLifecycle", `fresh-mhw-${source}:six-targets-applied`, finalized.operation.status, "applied");
		recorder.equal("multiTargetLifecycle", `fresh-mhw-${source}:full-hp-no-op`, await pHp(selected[0]), 100);
		for (const label of selected.slice(1)) recorder.check("multiTargetLifecycle", `fresh-mhw-${source}:healed:${label}`, await pHp(label) > 5);
		recorder.equal("resourceMirrors", `fresh-mhw-${source}:slot-spent`, await pSlots(sourceLabel, 3), 0);
	}

	// 9. The exact enrollment gates still hold outside configured campaigns.
	{
		const sourceLabel = "b-control-hw-source";
		const targetLabel = "b-control-hw-target";
		await scenario.pCreateCharacter("caster", sourceLabel, C, getSpellSourceData(sourceLabel, "hw", "xphb"));
		await scenario.pCreateCharacter("ownerA", targetLabel, C, getBaseCharacterData(targetLabel, 5));
		const singular = await pExpectStoreError(store.pCreateStructuredAction(scenario.singularArgs({
			actorLabel: "caster", campaign: C, sourceLabel, targetLabel, entity: {type: "spell", uid: "healing word|xphb", version: ENTITY_VERSION.xphb}, template: SPELL.hw.template, choice: {castLevel: 1},
		})));
		recorder.equal("sourceTemplateMatrix", "unconfigured-campaign-peer-cost-gated", singular, "CAPABILITY_UNAVAILABLE");
		const mhwSource = "b-control-mhw-source";
		await scenario.pCreateCharacter("caster", mhwSource, C, getSpellSourceData(mhwSource, "mhw", "xphb"));
		const multi = await pExpectStoreError(store.pCreateMultiTargetOperation(scenario.multiArgs({actorLabel: "caster", campaign: C, sourceLabel: mhwSource, targetLabels: [targetLabel], source: "xphb"})));
		recorder.equal("multiTargetLifecycle", "unconfigured-campaign-multi-target-gated", multi, "CAPABILITY_UNAVAILABLE");
	}

	const compatibilityAfter = await pGetRecoveryCompatibility(queryable);
	recorder.equal("multiTargetLifecycle", "recovery-compatibility-after", {compatible: compatibilityAfter.compatible, blockers: compatibilityAfter.blockers}, {compatible: true, blockers: []});

	const workflows = Object.fromEntries(WORKFLOW_KEYS.map(key => {
		const checks = recorder.checks.filter(check => check.workflow === key);
		return [key, checks.length > 0 && checks.every(check => check.ok)];
	}));
	return {workflows, checkCount: recorder.checks.length, checks: recorder.checks, compatibility: {before: compatibilityBefore, after: compatibilityAfter}};
}
