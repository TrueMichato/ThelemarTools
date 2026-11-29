import crypto from "node:crypto";
import fs from "node:fs";
import pg from "pg";
import "../charactersheet/setup.js";
import "../../../js/charactersheet/charactersheet-state.js";
import {MemoryHubStore} from "../../../server/src/memory-hub-store.js";
import {PostgresHubStore} from "../../../server/src/postgres-hub-store.js";
import {createHubApp} from "../../../server/src/app.js";
import {
	CAMPAIGN_PEER_TARGETING_RULE_ID,
	createDefaultCampaignRulesPolicy,
} from "../../../js/hub/hub-campaign-rules.js";

// DEC-TARGET-POLICY: the DM/co-DM peer-targeting switch is one AND term of every peer-targeting family capability.
// It only restricts; absent means the legacy default (On); Off rejects new work and invalidates pending work without
// spending the caster's resources. Memory and PostgreSQL must behave identically.

const idempotency = request => ({key: request.commandId, requestHash: crypto.createHash("sha256").update(JSON.stringify(request)).digest("hex")});

const CURE_WOUNDS = {name: "Cure Wounds", source: "PHB", level: 1, template: "spell.cure-wounds.heal", multi: false};
const HEALING_WORD = {name: "Healing Word", source: "XPHB", level: 1, template: "spell.healing-word.heal", multi: false};
const MASS_HEALING_WORD = {name: "Mass Healing Word", source: "PHB", level: 3, template: "spell.mass-healing-word.heal", multi: true};
const LAY_ON_HANDS = {name: "Lay on Hands", source: "XPHB", level: 1, template: "ability.lay-on-hands.heal", multi: false, ability: true};
// Group 1 reviewed peer spells ride the same template-agnostic peer-source-cost / multi-target gates.
const GROUP1 = [
	{name: "Prayer of Healing", source: "PHB", level: 2, template: "spell.prayer-of-healing.heal", multi: true},
	{name: "Mass Cure Wounds", source: "XPHB", level: 5, template: "spell.mass-cure-wounds.heal", multi: true},
	{name: "Heal", source: "XPHB", level: 6, template: "spell.heal.heal", multi: false},
	{name: "Lesser Restoration", source: "XPHB", level: 2, template: "spell.lesser-restoration.end-poisoned", multi: false, targetCondition: {name: "Poisoned", source: "XPHB"}},
];
const FAMILIES = [CURE_WOUNDS, HEALING_WORD, MASS_HEALING_WORD, LAY_ON_HANDS, ...GROUP1];

function getLayOnHandsData () {
	const state = new globalThis.CharacterSheetState();
	const book = JSON.parse(fs.readFileSync("data/class/class-paladin.json", "utf8"));
	const cls = book.class.find(entry => entry.name === "Paladin" && entry.source === "XPHB");
	state.addClass({name: "Paladin", source: "XPHB", level: 1});
	globalThis.CharacterSheetClassUtils.updateClassResources(state, state.getClasses()[0], 1, cls);
	globalThis.CharacterSheetClassUtils.reconcileClassFeatures(state, {getClassData: () => cls, classFeatures: book.classFeature});
	return state.toJson();
}

function getOffPolicy () {
	const policy = createDefaultCampaignRulesPolicy();
	policy.catalogVersion = 2;
	policy.rules.push({id: CAMPAIGN_PEER_TARGETING_RULE_ID, ruleSchemaVersion: 1, mode: "enforced", parameters: {enabled: false}});
	return policy;
}

async function pFixture (store, definition, {initialRules = {}} = {}) {
	const pActor = async label => {
		const identity = {provider: "github", providerSubject: `policy-${label}-${crypto.randomUUID()}`, displayName: label};
		const account = await store.pUpsertOAuthAccount(identity);
		const session = await store.pCreateSession({accountId: account.id, tokenHash: crypto.randomBytes(32).toString("hex"), expiresAt: new Date(Date.now() + 86_400_000)});
		return {account, session, identity};
	};
	const [dm, coDm, sourceOwner, ownerA, ownerB] = await Promise.all(["DM", "Co-DM", "Source", "Owner A", "Owner B"].map(pActor));
	const campaign = (await store.pCreateCampaign({accountId: dm.account.id, name: `Policy ${crypto.randomUUID()}`, idempotencyKey: crypto.randomUUID()})).campaign;
	const pJoin = async (actor, role = "player") => {
		const tokenHash = crypto.randomBytes(32).toString("hex");
		await store.pCreateInvite({accountId: dm.account.id, campaignId: campaign.id, role, tokenHash, expiresAt: new Date(Date.now() + 60_000), maxUses: 1, idempotencyKey: crypto.randomUUID()});
		return (await store.pRedeemInvite({accountId: actor.account.id, tokenHash, idempotencyKey: crypto.randomUUID()})).membership;
	};
	await pJoin(coDm, "co_dm");
	for (const actor of [sourceOwner, ownerA, ownerB]) await pJoin(actor);

	// The always-on legacy schema-1 surface (what production DMs use) publishes a new immutable version each time.
	const pPublishLegacy = async (rules, actor = dm) => {
		const rulesVersion = (await store.pCreateRulesVersion({accountId: actor.account.id, campaignId: campaign.id, schemaVersion: 1, rules, idempotencyKey: crypto.randomUUID()})).rulesVersion;
		await store.pActivateRulesVersion({accountId: actor.account.id, campaignId: campaign.id, rulesVersionId: rulesVersion.id, idempotencyKey: crypto.randomUUID()});
		return rulesVersion;
	};
	let rules = await pPublishLegacy(initialRules);
	const pPublishPolicy = async (policy, actor = dm) => {
		const result = await store.pCreateAndActivateRulesPolicy({
			accountId: actor.account.id,
			campaignId: campaign.id,
			policy,
			expectedActiveRulesVersionId: rules.id,
			idempotencyKey: {key: crypto.randomUUID(), requestHash: crypto.randomUUID()},
		});
		return result.rulesVersion;
	};
	// Once a schema-2 policy is active, the legacy route is fenced (RULES_POLICY_REQUIRED), so default to the active surface.
	const pSetTargeting = async (isEnabled, {surface = rules.schemaVersion === 2 ? "policy" : "legacy", actor = dm} = {}) => {
		rules = surface === "legacy"
			? await pPublishLegacy(isEnabled ? {peerTargeting: true} : {peerTargeting: false}, actor)
			: await pPublishPolicy(isEnabled ? createDefaultCampaignRulesPolicy() : getOffPolicy(), actor);
		return rules;
	};

	const pCharacter = async (actor, name, hp, isSource = false) => (await store.pCreateCharacter({
		accountId: actor.account.id,
		campaignId: campaign.id,
		schemaVersion: 1,
		clientImportId: crypto.randomUUID(),
		idempotencyKey: crypto.randomUUID(),
		data: {
			name,
			abilities: {str: 10, dex: 10, con: 10, int: 10, wis: 16, cha: 10},
			abilityBonuses: {str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0},
			classes: isSource ? [{name: "Cleric", source: definition.source, level: 7, spellcastingAbility: "wis"}] : [],
			features: [],
			inventory: [],
			conditions: !isSource && definition.targetCondition ? [structuredClone(definition.targetCondition)] : [],
			hp: {current: hp, max: 100, effectiveMax: 100, temp: 0},
			spellcasting: {
				spellsKnown: isSource ? [{name: definition.name, source: definition.source, level: definition.level, sourceClass: "Cleric", prepared: true}] : [],
				cantripsKnown: [],
				innateSpells: [],
				spellSlots: {[definition.level]: {current: 1, max: 1}},
				pactSlots: {current: 0, max: 0, level: 0},
			},
			...(isSource && definition.ability ? (({classes, features, resources, spellcasting}) => ({classes, features, resources, spellcasting}))(getLayOnHandsData()) : {}),
		},
	})).character;
	const source = await pCharacter(sourceOwner, "Source", 10, true);
	const targets = definition.multi
		? [await pCharacter(ownerA, "Target A", 5), await pCharacter(ownerB, "Target B", 5)]
		: [await pCharacter(ownerA, "Target A", 5)];
	const targetOwners = definition.multi ? [ownerA, ownerB] : [ownerA];
	const entity = {type: definition.ability ? "ability" : "spell", uid: `${definition.name}|${definition.source}`.toLowerCase(), version: definition.source === "PHB" ? "phb-2014-v1" : "xphb-2024-v1"};

	const pPropose = async ({commandId = crypto.randomUUID(), rulesVersionId = rules.id} = {}) => {
		const request = {
			commandId,
			contractVersion: 1,
			sourceCharacterId: source.id,
			sourceEntity: entity,
			effectTemplateId: definition.template,
			choice: definition.ability ? {amount: 4} : {castLevel: definition.level},
			rulesVersionId,
			...(definition.multi ? {targetRefs: targets.map(target => target.targetRef)} : {targetRef: targets[0].targetRef}),
		};
		return store[definition.multi ? "pCreateMultiTargetOperation" : "pCreateStructuredAction"]({
			accountId: sourceOwner.account.id,
			sessionId: sourceOwner.session.id,
			campaignId: campaign.id,
			protocolVersion: definition.multi ? "6" : "4",
			...request,
			idempotencyKey: idempotency(request),
		});
	};
	const pAccept = async ({operationId, commandId = crypto.randomUUID()}) => {
		const request = {commandId, contractVersion: 1, operationId, decision: "accept"};
		return store.pResolveStructuredAction({
			accountId: ownerA.account.id,
			sessionId: ownerA.session.id,
			campaignId: campaign.id,
			protocolVersion: "4",
			actionId: operationId,
			...request,
			idempotencyKey: idempotency(request),
		});
	};
	const pApproveAll = async proposed => {
		for (const [index, target] of proposed.operation.targets.entries()) {
			const actor = targetOwners[index];
			const request = {commandId: crypto.randomUUID(), contractVersion: 1, operationId: proposed.operation.operationId, invitationId: target.invitationId, decision: "approve"};
			await store.pRespondMultiTargetInvitation({
				accountId: actor.account.id,
				sessionId: actor.session.id,
				campaignId: campaign.id,
				protocolVersion: "6",
				...request,
				idempotencyKey: idempotency(request),
			});
		}
	};
	const pFinalize = async ({operationId, selectedInvitationIds, commandId = crypto.randomUUID()}) => {
		const request = {commandId, contractVersion: 1, operationId, selectedInvitationIds};
		return store.pFinalizeMultiTargetOperation({
			accountId: sourceOwner.account.id, sessionId: sourceOwner.session.id, campaignId: campaign.id, protocolVersion: "6", ...request, idempotencyKey: idempotency(request),
		});
	};
	// Complete the consent workflow: singular accept, or approve-all then finalize.
	const pComplete = async proposed => {
		if (!definition.multi) return pAccept({operationId: proposed.operation.operationId});
		return pFinalize({
			operationId: proposed.operation.operationId,
			selectedInvitationIds: proposed.operation.targets.map(target => target.invitationId),
		});
	};
	const pRead = async (actor, character) => (await store.pGetCharacter({accountId: actor.account.id, characterId: character.id})).character;
	const pSnapshot = async () => ({
		source: await pRead(sourceOwner, source),
		targets: await Promise.all(targets.map((target, index) => pRead(targetOwners[index], target))),
	});
	const pContext = async (actor = sourceOwner) => store.pGetCampaignContext({accountId: actor.account.id, campaignId: campaign.id});
	const pEvents = async () => store.pListVisibleEvents({accountId: dm.account.id, campaignId: campaign.id});
	return {
		campaign,
		dm,
		coDm,
		sourceOwner,
		ownerA,
		ownerB,
		source,
		targets,
		targetOwners,
		getRules: () => rules,
		pSetTargeting,
		pPublishLegacy,
		pPublishPolicy,
		pPropose,
		pAccept,
		pApproveAll,
		pFinalize,
		pComplete,
		pRead,
		pSnapshot,
		pContext,
		pEvents,
	};
}

function getCapabilityState (context) {
	return {
		peerSourceCosts: context.capabilities.peerSourceCosts.enabled,
		multiTargetOperations: context.capabilities.multiTargetOperations.enabled,
	};
}

for (const backend of ["memory", "postgres"]) {
	const describeBackend = backend === "postgres" && !process.env.HUB_TEST_POSTGRES_URL ? describe.skip : describe;
	describeBackend(`DEC-TARGET-POLICY DM peer-targeting switch (${backend})`, () => {
		const pools = [];
		const createStore = ({peerSourceCostsEnabled = true, multiTargetOperationsEnabled = true} = {}) => {
			if (backend === "memory") return new MemoryHubStore({peerSourceCostsEnabled, multiTargetOperationsEnabled});
			const pool = new pg.Pool({connectionString: process.env.HUB_TEST_POSTGRES_URL, ssl: false, max: 8});
			pools.push(pool);
			return new PostgresHubStore({pool, peerSourceCostsEnabled, multiTargetOperationsEnabled});
		};
		let store;
		beforeAll(() => { store = createStore(); });
		afterAll(async () => { await Promise.all(pools.map(pool => pool.end())); });

		it("treats a legacy policy without the setting as On, and Off from either authoring surface as Off", async () => {
			const ctx = await pFixture(store, CURE_WOUNDS);
			const initial = await ctx.pContext();
			expect(getCapabilityState(initial)).toEqual({peerSourceCosts: true, multiTargetOperations: true});
			const legacyRuleKeys = Object.keys(initial.rulesVersion.rules).sort();
			for (const surface of ["legacy", "policy"]) {
				const off = await ctx.pSetTargeting(false, {surface});
				const context = await ctx.pContext();
				expect(getCapabilityState(context)).toEqual({peerSourceCosts: false, multiTargetOperations: false});
				// The DM switch never changes the flat settings older clients read, and its version stays readable.
				expect(context.rulesVersion).toMatchObject({id: off.id, catalogVersion: 2});
				expect(Object.keys(context.rulesVersion.rules).sort()).toEqual(legacyRuleKeys);
				expect(context.rulesVersion.rules).not.toHaveProperty("peerTargeting");
				expect(context.rulesVersion.policySummary.rules).toContainEqual({id: CAMPAIGN_PEER_TARGETING_RULE_ID, title: "Peer targeting", value: "Off", supportLabel: "Enforced"});
				// The DM observer sees the same switch through the same projection.
				expect(getCapabilityState(await ctx.pContext(ctx.dm))).toEqual({peerSourceCosts: false, multiTargetOperations: false});
				const on = await ctx.pSetTargeting(true, {surface});
				const reEnabled = await ctx.pContext();
				expect(getCapabilityState(reEnabled)).toEqual({peerSourceCosts: true, multiTargetOperations: true});
				expect(reEnabled.rulesVersion).toMatchObject({id: on.id, catalogVersion: 1});
				expect(reEnabled.rulesVersion.policySummary.rules.map(rule => rule.id)).not.toContain(CAMPAIGN_PEER_TARGETING_RULE_ID);
			}
		});

		it("is one AND term: DM On never enables a family the operator has not enabled", async () => {
			for (const gates of [
				{peerSourceCostsEnabled: false, multiTargetOperationsEnabled: true},
				{peerSourceCostsEnabled: true, multiTargetOperationsEnabled: false},
				{peerSourceCostsEnabled: false, multiTargetOperationsEnabled: false},
			]) {
				const gatedStore = createStore(gates);
				const ctx = await pFixture(gatedStore, CURE_WOUNDS, {initialRules: {peerTargeting: true}});
				expect(getCapabilityState(await ctx.pContext())).toEqual({
					peerSourceCosts: gates.peerSourceCostsEnabled,
					multiTargetOperations: gates.multiTargetOperationsEnabled,
				});
				await ctx.pSetTargeting(false);
				expect(getCapabilityState(await ctx.pContext())).toEqual({peerSourceCosts: false, multiTargetOperations: false});
				// The operator protocol floor stays operator-only: the DM switch neither raises nor lowers it.
				expect((await gatedStore.pGetPeerSourceCostsCapability({accountId: ctx.sourceOwner.account.id, campaignId: ctx.campaign.id})).enabled)
					.toBe(gates.peerSourceCostsEnabled);
			}
		});

		it("accepts the switch only from a DM or co-DM", async () => {
			const ctx = await pFixture(store, CURE_WOUNDS);
			await expect(ctx.pPublishLegacy({peerTargeting: false}, ctx.sourceOwner)).rejects.toMatchObject({status: 403});
			await expect(ctx.pPublishPolicy(getOffPolicy(), ctx.sourceOwner)).rejects.toMatchObject({status: 403});
			expect(getCapabilityState(await ctx.pContext())).toEqual({peerSourceCosts: true, multiTargetOperations: true});
			await ctx.pSetTargeting(false, {actor: ctx.coDm});
			expect(getCapabilityState(await ctx.pContext())).toEqual({peerSourceCosts: false, multiTargetOperations: false});
			await ctx.pSetTargeting(true, {surface: "policy", actor: ctx.coDm});
			expect(getCapabilityState(await ctx.pContext())).toEqual({peerSourceCosts: true, multiTargetOperations: true});
		});

		it.each(FAMILIES)("$name ($source) rejects new targeting while Off and works again after re-enabling", async definition => {
			const ctx = await pFixture(store, definition, {initialRules: {peerTargeting: false}});
			const before = await ctx.pSnapshot();
			const eventsBefore = await ctx.pEvents();
			const commandId = crypto.randomUUID();
			await expect(ctx.pPropose({commandId})).rejects.toMatchObject({code: "CAPABILITY_UNAVAILABLE", status: 409});
			expect(await ctx.pSnapshot()).toEqual(before);
			expect(await ctx.pEvents()).toEqual(eventsBefore);
			await ctx.pSetTargeting(true);
			// The rejected command recorded nothing, so the same command now executes for the first time.
			const proposed = await ctx.pPropose({commandId});
			expect(proposed.operation.status).toBe(definition.multi ? "collecting_responses" : "proposed");
			if (definition.multi) await ctx.pApproveAll(proposed);
			expect((await ctx.pComplete(proposed)).operation.status).toBe("applied");
		}, 30_000);

		it.each(FAMILIES.flatMap(definition => ["legacy", "policy"].map(surface => ({...definition, surface}))))(
			"$name ($source) pending work is invalidated without spending when the DM turns targeting Off via $surface",
			async definition => {
				const ctx = await pFixture(store, definition);
				const commandId = crypto.randomUUID();
				const rulesVersionId = ctx.getRules().id;
				const proposed = await ctx.pPropose({commandId});
				expect(proposed.operation.status).toBe(definition.multi ? "collecting_responses" : "proposed");
				if (definition.multi) await ctx.pApproveAll(proposed);
				const before = await ctx.pSnapshot();
				await ctx.pSetTargeting(false, {surface: definition.surface});
				const eventsBefore = await ctx.pEvents();
				const failed = await ctx.pComplete(proposed);
				expect(failed.operation.status).toBe("failed");
				expect(JSON.stringify(failed)).not.toMatch(/peer-targeting|peerTargeting/);
				if (!definition.multi) {
					// The target owner sees the bounded non-enumerating code; the caster sees the stable rules code.
					expect(failed.operation).toMatchObject({failureCode: "unavailable", sourceCostState: "not_consumed"});
					const casterView = (await store.pListCharacterOutgoingActions({accountId: ctx.sourceOwner.account.id, campaignId: ctx.campaign.id, characterId: ctx.source.id}))
						.find(action => action.actionId === proposed.operation.operationId);
					expect(casterView).toMatchObject({status: "failed", failureCode: "unavailable", sourceCostState: "not_consumed"});
					expect(await store.pListPendingActions({accountId: ctx.ownerA.account.id, campaignId: ctx.campaign.id})).toEqual([]);
				} else {
					// Multi-target views stay bounded: a terminal failed finalization without a source result.
					expect(failed.operation).toMatchObject({finalization: {status: "failed"}});
					expect(failed.operation).not.toHaveProperty("sourceResult");
					expect(failed.operation.targets.every(target => !target.result)).toBe(true);
				}
				// No caster resource spend and no target effect.
				expect(await ctx.pSnapshot()).toEqual(before);
				const newEvents = (await ctx.pEvents()).slice(eventsBefore.length).map(event => event.type);
				expect(newEvents).not.toContain("character.operation.applied");
				expect(newEvents).not.toContain("character.updated");
				// Exact retries of the original proposal stay historical acknowledgements; the workflow remains readable.
				const replay = await ctx.pPropose({commandId, rulesVersionId});
				expect(replay.operation.operationId).toBe(proposed.operation.operationId);
				const retry = await ctx.pComplete(proposed);
				expect(retry.operation.status).toBe("failed");
				expect(await ctx.pSnapshot()).toEqual(before);
				// Re-enabling never revives invalidated work: the outcome is terminal.
				await ctx.pSetTargeting(true);
				expect((await ctx.pComplete(proposed)).operation.status).toBe("failed");
				expect(await ctx.pSnapshot()).toEqual(before);
			},
			30_000,
		);

		it("publishes the switch through the always-on legacy HTTP rules route and rejects new targeting over HTTP", async () => {
			const ctx = await pFixture(store, HEALING_WORD);
			let identity = ctx.dm.identity;
			const app = await createHubApp({
				store,
				oauthProvider: {getAuthorizationUrl: ({state}) => `https://example.invalid/?state=${state}`, pExchangeCode: async () => identity},
				config: {appOrigin: "https://tools.example", cookieSecret: "x".repeat(32), csrfSecret: "y".repeat(32)},
			});
			const pLogin = async actor => {
				identity = actor.identity;
				const start = await app.inject({method: "GET", url: "/auth/github/start"});
				const oauthState = new URL(start.headers.location).searchParams.get("state");
				const callback = await app.inject({
					method: "GET",
					url: `/auth/github/callback?code=x&state=${oauthState}`,
					headers: {cookie: `__Host-hub_oauth=${start.cookies.find(cookie => cookie.name === "__Host-hub_oauth").value}`},
				});
				const cookie = `__Host-hub_session=${callback.cookies.find(cookie => cookie.name === "__Host-hub_session").value}`;
				const session = (await app.inject({method: "GET", url: "/api/session", headers: {cookie}})).json();
				return (url, payload, headers = {}) => app.inject({
					method: payload === undefined ? "GET" : "POST",
					url,
					headers: {cookie, origin: "https://tools.example", "x-csrf-token": session.csrfToken, "x-hub-protocol-version": "6", "idempotency-key": crypto.randomUUID(), ...headers},
					...(payload === undefined ? {} : {payload}),
				});
			};
			try {
				const base = `/api/campaigns/${ctx.campaign.id}`;
				const player = await pLogin(ctx.sourceOwner);
				expect((await player(`${base}/rules-versions`, {rules: {peerTargeting: false}})).statusCode).toBe(403);
				const dm = await pLogin(ctx.dm);
				const invalid = await dm(`${base}/rules-versions`, {rules: {peerTargeting: "off"}});
				expect(invalid.statusCode).toBe(400);
				expect(invalid.json()).toMatchObject({error: "RULES_INVALID"});
				const created = await dm(`${base}/rules-versions`, {rules: {peerTargeting: false}});
				expect(created.statusCode).toBe(201);
				const createdVersion = created.json().rulesVersion;
				expect(createdVersion.rules).not.toHaveProperty("peerTargeting");
				expect(createdVersion.catalogVersion).toBe(2);
				expect((await dm(`${base}/rules-versions/${createdVersion.id}/activate`, {})).statusCode).toBe(200);

				const caster = await pLogin(ctx.sourceOwner);
				const {context} = (await caster(`${base}/context`)).json();
				expect(context.capabilities.peerSourceCosts.enabled).toBe(false);
				expect(context.capabilities.multiTargetOperations.enabled).toBe(false);
				const commandId = crypto.randomUUID();
				const response = await caster(`${base}/actions`, {
					contractVersion: 1,
					commandId,
					sourceCharacterId: ctx.source.id,
					sourceEntity: {type: "spell", uid: "healing word|xphb", version: "xphb-2024-v1"},
					effectTemplateId: HEALING_WORD.template,
					choice: {castLevel: 1},
					targetRef: ctx.targets[0].targetRef,
					rulesVersionId: createdVersion.id,
				}, {"x-hub-protocol-version": "4", "idempotency-key": commandId});
				expect(response.statusCode).toBe(409);
				expect(response.json()).toEqual(expect.objectContaining({error: "CAPABILITY_UNAVAILABLE"}));
				expect(JSON.stringify(response.json())).not.toMatch(/peer-targeting|peerTargeting|rules/i);
			} finally {
				await app.close();
			}
		});

		it("emits the same rules audit/event trail for the switch as for any other rules change", async () => {
			const ctx = await pFixture(store, CURE_WOUNDS);
			const eventsBefore = await ctx.pEvents();
			const off = await ctx.pSetTargeting(false);
			const events = (await ctx.pEvents()).slice(eventsBefore.length);
			expect(events.map(event => event.type)).toEqual(["rules.activated"]);
			expect(events[0]).toMatchObject({aggregateId: off.id, payload: {version: off.version}});
			expect(JSON.stringify(events[0])).not.toMatch(/peerTargeting|peer-targeting/);
		});
	});
}
