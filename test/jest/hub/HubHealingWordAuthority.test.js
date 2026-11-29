import crypto from "node:crypto";
import fs from "node:fs";
import {jest} from "@jest/globals";
import pg from "pg";
import "../charactersheet/setup.js";
import "../../../js/charactersheet/charactersheet-state.js";
import {MemoryHubStore} from "../../../server/src/memory-hub-store.js";
import {PostgresHubStore} from "../../../server/src/postgres-hub-store.js";
import {createHubApp} from "../../../server/src/app.js";

const idempotency = request => ({key: request.commandId, requestHash: crypto.createHash("sha256").update(JSON.stringify(request)).digest("hex")});
const cases = ["PHB", "XPHB"].flatMap(source => [
	{name: "Healing Word", source, level: 1, template: "spell.healing-word.heal", multi: false},
	{name: "Mass Healing Word", source, level: 3, template: "spell.mass-healing-word.heal", multi: true},
]);
const layOnHands = {name: "Lay on Hands", source: "XPHB", level: 1, template: "ability.lay-on-hands.heal", multi: false, ability: true};

function acquiredLayOnHandsData (level = 1, priorResources = []) {
	const state = new globalThis.CharacterSheetState();
	const book = JSON.parse(fs.readFileSync("data/class/class-paladin.json", "utf8"));
	const cls = book.class.find(entry => entry.name === "Paladin" && entry.source === "XPHB");
	for (const resource of priorResources) state.addResource(resource);
	state.addClass({name: "Paladin", source: "XPHB", level});
	globalThis.CharacterSheetClassUtils.updateClassResources(state, state.getClasses()[0], level, cls);
	globalThis.CharacterSheetClassUtils.reconcileClassFeatures(state, {getClassData: () => cls, classFeatures: book.classFeature});
	return state.toJson();
}

const tgttClericCases = [
	{name: "Mass Healing Word", source: "XPHB", level: 3, template: "spell.mass-healing-word.heal", multi: true},
	{name: "Healing Word", source: "XPHB", level: 1, template: "spell.healing-word.heal", multi: false},
	{name: "Cure Wounds", source: "XPHB", level: 1, template: "spell.cure-wounds.heal", multi: false},
];

const GROUP1_SEED = `${"0".repeat(60)}0319`;
const group1Heals = [
	{name: "Prayer of Healing", source: "PHB", level: 2, template: "spell.prayer-of-healing.heal", multi: true, dice: 2, modifier: true, maxTargets: 6},
	{name: "Prayer of Healing", source: "XPHB", level: 2, template: "spell.prayer-of-healing.heal", multi: true, dice: 2, modifier: false, maxTargets: 5},
	{name: "Mass Cure Wounds", source: "PHB", level: 5, template: "spell.mass-cure-wounds.heal", multi: true, dice: 3, modifier: true, maxTargets: 6},
	{name: "Mass Cure Wounds", source: "XPHB", level: 5, template: "spell.mass-cure-wounds.heal", multi: true, dice: 5, modifier: true, maxTargets: 6},
	{name: "Heal", source: "PHB", level: 6, template: "spell.heal.heal", multi: false, fixed: 70},
	{name: "Heal", source: "XPHB", level: 6, template: "spell.heal.heal", multi: false, fixed: 70},
];
const group1Restorations = [
	{name: "Lesser Restoration", source: "XPHB", level: 2, template: "spell.lesser-restoration.end-poisoned", condition: "Poisoned", stored: {name: "Poisoned", source: "TGTT"}},
	{name: "Lesser Restoration", source: "PHB", level: 2, template: "spell.lesser-restoration.end-blinded", condition: "Blinded", stored: {name: "Blinded", source: "XPHB"}},
	{name: "Greater Restoration", source: "PHB", level: 5, template: "spell.greater-restoration.end-petrified", condition: "Petrified", stored: {name: "petrified", source: "PHB"}},
	{name: "Greater Restoration", source: "XPHB", level: 5, template: "spell.greater-restoration.end-charmed", condition: "Charmed", stored: {name: "Charmed", source: "XPHB"}},
];

function group1Amount (definition, castLevel) {
	if (definition.fixed) return definition.fixed + 10 * (castLevel - definition.level);
	const count = definition.dice + castLevel - definition.level;
	const roll = Array.from({length: count}, (_, index) => crypto.createHash("sha256").update(`${GROUP1_SEED}:${index}`).digest().readUInt32BE(0) % 8 + 1)
		.reduce((sum, value) => sum + value, 0);
	return Math.max(1, roll + (definition.modifier ? 3 : 0));
}

// Mirrors the play-tested production caster: one saved Thelemar (TGTT) Cleric holding an XPHB spell record.
function tgttClericData (definition, {prepared}) {
	const state = new globalThis.CharacterSheetState();
	state.addClass({name: "Cleric", source: "TGTT", level: 5});
	const data = state.toJson();
	data.spellcasting.spellsKnown = [{name: definition.name, source: definition.source, level: definition.level, prepared, alwaysPrepared: false, sourceClass: "Cleric", className: "Cleric"}];
	return data;
}

async function pHttpSession (app) {
	const start = await app.inject({method: "GET", url: "/auth/github/start"});
	const oauthState = new URL(start.headers.location).searchParams.get("state");
	const callback = await app.inject({
		method: "GET",
		url: `/auth/github/callback?code=x&state=${oauthState}`,
		headers: {cookie: `__Host-hub_oauth=${start.cookies.find(cookie => cookie.name === "__Host-hub_oauth").value}`},
	});
	const cookie = `__Host-hub_session=${callback.cookies.find(cookie => cookie.name === "__Host-hub_session").value}`;
	const session = (await app.inject({method: "GET", url: "/api/session", headers: {cookie}})).json();
	return {cookie, csrfToken: session.csrfToken};
}

async function pFixture (store, definition, {targetCount = 2, full = false, sourceFull = false, prepared = true, wisdom = 16, castLevel = definition.level, sourceData = null, targetConditions = []} = {}) {
	const pActor = async label => {
		const identity = {provider: "github", providerSubject: `a5-${label}-${crypto.randomUUID()}`, displayName: label};
		const account = await store.pUpsertOAuthAccount(identity);
		const session = await store.pCreateSession({accountId: account.id, tokenHash: crypto.randomBytes(32).toString("hex"), expiresAt: new Date(Date.now() + 86_400_000)});
		return {account, session, identity};
	};
	const [dm, sourceOwner, ownerA, ownerB, unrelated] = await Promise.all(["DM", "Source", "Owner A", "Owner B", "Unrelated"].map(pActor));
	const pCampaign = async () => {
		const campaign = (await store.pCreateCampaign({accountId: dm.account.id, name: `A5 ${crypto.randomUUID()}`, idempotencyKey: crypto.randomUUID()})).campaign;
		const rules = (await store.pCreateRulesVersion({accountId: dm.account.id, campaignId: campaign.id, schemaVersion: 1, rules: {}, idempotencyKey: crypto.randomUUID()})).rulesVersion;
		await store.pActivateRulesVersion({accountId: dm.account.id, campaignId: campaign.id, rulesVersionId: rules.id, idempotencyKey: crypto.randomUUID()});
		return {campaign, rules};
	};
	const {campaign, rules} = await pCampaign();
	const pJoin = async (actor, destination = campaign) => {
		const tokenHash = crypto.randomBytes(32).toString("hex");
		await store.pCreateInvite({accountId: dm.account.id, campaignId: destination.id, role: "player", tokenHash, expiresAt: new Date(Date.now() + 60_000), maxUses: 1, idempotencyKey: crypto.randomUUID()});
		return (await store.pRedeemInvite({accountId: actor.account.id, tokenHash, idempotencyKey: crypto.randomUUID()})).membership;
	};
	const memberships = await Promise.all([sourceOwner, ownerA, ownerB, unrelated].map(actor => pJoin(actor)));
	const pCharacter = async (actor, name, hp, isSource = false) => (await store.pCreateCharacter({
		accountId: actor.account.id,
		campaignId: campaign.id,
		schemaVersion: 1,
		clientImportId: crypto.randomUUID(),
		idempotencyKey: crypto.randomUUID(),
		data: {
			name,
			abilities: {str: 10, dex: 10, con: 10, int: 10, wis: wisdom, cha: 10},
			abilityBonuses: {str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0},
			classes: isSource ? [{name: "Cleric", source: definition.source, level: 7, spellcastingAbility: "wis"}] : [],
			features: [],
			inventory: [],
			conditions: isSource ? [] : structuredClone(targetConditions),
			hp: {current: hp, max: 100, effectiveMax: 100, temp: 0},
			spellcasting: {
				spellsKnown: isSource ? [{name: definition.name, source: definition.source, level: definition.level, sourceClass: "Cleric", prepared}] : [],
				cantripsKnown: [],
				innateSpells: [],
				spellSlots: {[castLevel]: {current: 1, max: 1}},
				pactSlots: {current: 0, max: 0, level: 0},
			},
			...(isSource && sourceData ? {classes: sourceData.classes, features: sourceData.features, resources: sourceData.resources, spellcasting: sourceData.spellcasting} : {}),
		},
	})).character;
	const source = await pCharacter(sourceOwner, "Source", sourceFull ? 100 : 10, true);
	const targets = await Promise.all(Array.from({length: targetCount}, (_, index) => pCharacter(index % 2 ? ownerB : ownerA, "Twin", full ? 100 : 5)));
	const entity = {type: definition.ability ? "ability" : "spell", uid: `${definition.name}|${definition.source}`.toLowerCase(), version: definition.source === "PHB" ? "phb-2014-v1" : "xphb-2024-v1"};
	const pPropose = async ({commandId = crypto.randomUUID(), refs = targets.map(target => target.targetRef), target = targets[0], entityOverride = entity, amount = 4} = {}) => {
		const request = {
			commandId,
			contractVersion: 1,
			sourceCharacterId: source.id,
			sourceEntity: entityOverride,
			effectTemplateId: definition.template,
			choice: definition.ability ? {amount} : {castLevel},
			rulesVersionId: rules.id,
			...(definition.multi ? {targetRefs: refs} : {targetRef: target.targetRef}),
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
	const pRespond = async ({operationId, invitationId, actor = ownerA, decision = "accept", commandId = crypto.randomUUID()}) => {
		const request = {commandId, contractVersion: 1, operationId, decision: definition.multi ? decision === "accept" ? "approve" : "reject" : decision, ...(definition.multi ? {invitationId} : {})};
		return store[definition.multi ? "pRespondMultiTargetInvitation" : "pResolveStructuredAction"]({
			accountId: actor.account.id,
			sessionId: actor.session.id,
			campaignId: campaign.id,
			protocolVersion: definition.multi ? "6" : "4",
			...request,
			...(!definition.multi ? {actionId: operationId} : {}),
			idempotencyKey: idempotency(request),
		});
	};
	const pFinalize = async ({operationId, selectedInvitationIds, commandId = crypto.randomUUID()}) => {
		const request = {commandId, contractVersion: 1, operationId, selectedInvitationIds};
		return store.pFinalizeMultiTargetOperation({
			accountId: sourceOwner.account.id, sessionId: sourceOwner.session.id, campaignId: campaign.id, protocolVersion: "6", ...request, idempotencyKey: idempotency(request),
		});
	};
	const pRead = async (actor, character = source) => (await store.pGetCharacter({accountId: actor.account.id, characterId: character.id})).character;
	const pPatchSource = async patches => {
		const current = await pRead(sourceOwner);
		const lease = await store.pAcquireCharacterLease({accountId: sourceOwner.account.id, sessionId: sourceOwner.session.id, characterId: source.id});
		await store.pPatchCharacter({
			accountId: sourceOwner.account.id,
			sessionId: sourceOwner.session.id,
			characterId: source.id,
			baseRevision: current.revision,
			leaseEpoch: lease.epoch,
			protocolVersion: "4",
			patches,
			idempotencyKey: crypto.randomUUID(),
		});
	};
	const pApprove = async proposed => {
		for (let index = 0; index < (definition.multi ? targets.length : 1); ++index) {
			await pRespond({operationId: proposed.operation.operationId, invitationId: proposed.operation.targets?.[index].invitationId, actor: index % 2 ? ownerB : ownerA});
		}
	};
	return {campaign, rules, dm, sourceOwner, ownerA, ownerB, unrelated, memberships, source, targets, pPropose, pRespond, pFinalize, pApprove, pRead, pPatchSource, pCampaign, pJoin};
}

for (const backend of ["memory", "postgres"]) {
	const describeBackend = backend === "postgres" && !process.env.HUB_TEST_POSTGRES_URL ? describe.skip : describe;
	describeBackend(`A5 production healing authority (${backend})`, () => {
		let pool;
		let store;
		beforeAll(async () => {
			if (backend === "postgres") {
				pool = new pg.Pool({connectionString: process.env.HUB_TEST_POSTGRES_URL, ssl: false, max: 12});
				store = new PostgresHubStore({pool, multiTargetOperationsEnabled: true, peerSourceCostsEnabled: true});
				await store.pCheckHealth();
			} else store = new MemoryHubStore({multiTargetOperationsEnabled: true, peerSourceCostsEnabled: true});
		});
		afterAll(async () => { await pool?.end(); });

		if (backend === "postgres") {
			it("executes as the least-privilege runtime role, not a migration owner", async () => {
				const {rows} = await pool.query("SELECT current_user AS name, rolsuper, rolcreatedb, rolcreaterole, rolbypassrls FROM pg_roles WHERE rolname = current_user");
				expect(rows).toEqual([{name: "hub_runtime", rolsuper: false, rolcreatedb: false, rolcreaterole: false, rolbypassrls: false}]);
			});
		}

		it.each(cases)("$name $source spends one slot and applies the selected-dice floor for negative modifiers at base and upcast", async definition => {
			for (const castLevel of [definition.level, definition.level + 1]) {
				const ctx = await pFixture(store, definition, {wisdom: 1, castLevel});
				const random = jest.spyOn(crypto, "randomBytes").mockReturnValue(Buffer.from(`${"0".repeat(60)}0319`, "hex"));
				let proposed;
				try { proposed = await ctx.pPropose(); } finally { random.mockRestore(); }
				if (definition.multi) {
					await ctx.pApprove(proposed);
					await ctx.pFinalize({operationId: proposed.operation.operationId, selectedInvitationIds: proposed.operation.targets.map(target => target.invitationId)});
				} else await ctx.pRespond({operationId: proposed.operation.operationId});
				const count = definition.multi ? castLevel - (definition.source === "PHB" ? 2 : 1) : castLevel * (definition.source === "PHB" ? 1 : 2);
				expect((await ctx.pRead(ctx.ownerA, ctx.targets[0])).data.hp.current).toBe(5 + count);
				if (definition.multi) expect((await ctx.pRead(ctx.ownerB, ctx.targets[1])).data.hp.current).toBe(5 + count);
				expect((await ctx.pRead(ctx.sourceOwner)).data.spellcasting.spellSlots[castLevel].current).toBe(0);
			}
		});

		it.each(cases.flatMap(definition => ["uid", "brewBundleVersionId", "brewContentHash"].flatMap(field =>
			[false, true].map(pending => ({...definition, field, pending})),
		)))("$name $source rejects contradictory $field with pending=$pending at proposal/current concurrent finalization", async definition => {
			const {pending, field} = definition;
			const contradiction = {[field]: field === "uid" ? `fireball|${definition.source.toLowerCase()}` : field === "brewBundleVersionId" ? crypto.randomUUID() : "a".repeat(64)};
			const ctx = await pFixture(store, definition);
			const proposed = pending ? await ctx.pPropose() : null;
			if (proposed && definition.multi) await ctx.pApprove(proposed);
			const spell = {...ctx.source.data.spellcasting.spellsKnown[0], ...contradiction};
			await ctx.pPatchSource([{op: "replace", path: "/spellcasting/spellsKnown/0", value: spell}]);
			const before = await ctx.pRead(ctx.sourceOwner);
			const targetsBefore = await Promise.all(ctx.targets.map((target, index) => ctx.pRead(index % 2 ? ctx.ownerB : ctx.ownerA, target)));
			const eventsBefore = await store.pListVisibleEvents({accountId: ctx.sourceOwner.account.id, campaignId: ctx.campaign.id});
			if (!proposed) {
				const commandId = crypto.randomUUID();
				const outcomes = await Promise.allSettled([ctx.pPropose({commandId}), ctx.pPropose({commandId})]);
				expect(outcomes.map(outcome => outcome.status)).toEqual(["rejected", "rejected"]);
				for (const outcome of outcomes) expect(outcome.reason).toMatchObject({code: "SOURCE_OR_TARGET_UNAVAILABLE"});
				expect(await store.pListVisibleEvents({accountId: ctx.sourceOwner.account.id, campaignId: ctx.campaign.id})).toEqual(eventsBefore);
			} else {
				const request = {operationId: proposed.operation.operationId, commandId: crypto.randomUUID(), ...(definition.multi ? {selectedInvitationIds: proposed.operation.targets.map(target => target.invitationId)} : {})};
				const resolve = () => definition.multi ? ctx.pFinalize(request) : ctx.pRespond(request);
				const [first, concurrent] = await Promise.all([resolve(), resolve()]);
				expect(first.operation.status).toBe("failed");
				expect(concurrent.eventIds).toEqual(first.eventIds);
				const eventsAfter = await store.pListVisibleEvents({accountId: ctx.sourceOwner.account.id, campaignId: ctx.campaign.id});
				expect((await resolve()).eventIds).toEqual(first.eventIds);
				expect(await store.pListVisibleEvents({accountId: ctx.sourceOwner.account.id, campaignId: ctx.campaign.id})).toEqual(eventsAfter);
				expect(first.operation).not.toHaveProperty("sourceCost");
				expect(first.operation).not.toHaveProperty("arguments");
				expect(JSON.stringify(first)).not.toContain(spell.uid || spell.brewBundleVersionId || spell.brewContentHash);
			}
			expect(await ctx.pRead(ctx.sourceOwner)).toEqual(before);
			for (let index = 0; index < ctx.targets.length; index++) expect(await ctx.pRead(index % 2 ? ctx.ownerB : ctx.ownerA, ctx.targets[index])).toEqual(targetsBefore[index]);
		}, 30_000);

		it.each(["source", "classSource", "className", "uid"])("Lay on Hands rejects already persisted contradictory resource %s before proposal", async field => {
			const sourceData = acquiredLayOnHandsData();
			const resource = sourceData.resources.find(entry => entry.featureRef?.uid === "lay on hands|xphb");
			resource[field] = field === "className" ? "Cleric" : field === "uid" ? "lay on hands|phb" : "PHB";
			const ctx = await pFixture(store, layOnHands, {sourceData});
			const before = await ctx.pRead(ctx.sourceOwner);
			const targetBefore = await ctx.pRead(ctx.ownerA, ctx.targets[0]);
			await expect(ctx.pPropose()).rejects.toMatchObject({code: "SOURCE_OR_TARGET_UNAVAILABLE"});
			expect(await ctx.pRead(ctx.sourceOwner)).toEqual(before);
			expect(await ctx.pRead(ctx.ownerA, ctx.targets[0])).toEqual(targetBefore);
		});

		it("ordinary XPHB acquisition preserves a separate explicit PHB pool through persist/load and production cost", async () => {
			const phbPool = {id: crypto.randomUUID(), name: "Lay on Hands", source: "PHB", description: "Unrelated manually tracked PHB pool", current: 17, max: 20, recharge: "long"};
			const acquired = acquiredLayOnHandsData(1, [phbPool]);
			expect(acquired.resources.find(resource => resource.id === phbPool.id)).toEqual(phbPool);
			const restored = new globalThis.CharacterSheetState();
			restored.loadFromJson(acquired);
			const ctx = await pFixture(store, layOnHands, {sourceData: restored.toJson()});
			const before = await ctx.pRead(ctx.sourceOwner);
			const bound = before.data.resources.find(resource => resource.featureRef?.uid === "lay on hands|xphb");
			expect(bound.id).not.toBe(phbPool.id);
			const proposed = await ctx.pPropose();
			await ctx.pRespond({operationId: proposed.operation.operationId});
			const after = await ctx.pRead(ctx.sourceOwner);
			expect(after.data.resources.find(resource => resource.id === phbPool.id)).toEqual(phbPool);
			expect(after.data.resources.find(resource => resource.id === bound.id)).toMatchObject({current: 1, max: 5});
			expect((await ctx.pRead(ctx.ownerA, ctx.targets[0])).data.hp.current).toBe(9);
		});

		it.each([10, 11, 15, 100, 101, 16])("authenticated protocol4 HTTP enforces amount %i on real serialized acquisition", async amount => {
			const level = amount >= 100 ? 20 : 3;
			const ctx = await pFixture(store, layOnHands, {sourceData: acquiredLayOnHandsData(level)});
			const app = await createHubApp({
				store,
				oauthProvider: {getAuthorizationUrl: ({state}) => `https://example.invalid/?state=${state}`, pExchangeCode: async () => ctx.sourceOwner.identity},
				config: {appOrigin: "https://tools.example", cookieSecret: "x".repeat(32), csrfSecret: "y".repeat(32)},
			});
			try {
				const start = await app.inject({method: "GET", url: "/auth/github/start"});
				const oauthState = new URL(start.headers.location).searchParams.get("state");
				const callback = await app.inject({
					method: "GET",
					url: `/auth/github/callback?code=x&state=${oauthState}`,
					headers: {cookie: `__Host-hub_oauth=${start.cookies.find(cookie => cookie.name === "__Host-hub_oauth").value}`},
				});
				const cookie = `__Host-hub_session=${callback.cookies.find(cookie => cookie.name === "__Host-hub_session").value}`;
				const session = (await app.inject({method: "GET", url: "/api/session", headers: {cookie}})).json();
				const commandId = crypto.randomUUID();
				const before = await ctx.pRead(ctx.sourceOwner);
				const targetBefore = await ctx.pRead(ctx.ownerA, ctx.targets[0]);
				const response = await app.inject({
					method: "POST",
					url: `/api/campaigns/${ctx.campaign.id}/actions`,
					headers: {cookie, origin: "https://tools.example", "x-csrf-token": session.csrfToken, "x-hub-protocol-version": "4", "idempotency-key": commandId},
					payload: {contractVersion: 1, commandId, sourceCharacterId: ctx.source.id, sourceEntity: {type: "ability", uid: "lay on hands|xphb", version: "xphb-2024-v1"}, effectTemplateId: layOnHands.template, choice: {amount}, targetRef: ctx.targets[0].targetRef, rulesVersionId: ctx.rules.id},
				});
				expect(response.statusCode).toBe(amount === 101 ? 400 : amount === 16 ? 409 : 201);
				if (amount === 101) expect(response.json()).toMatchObject({error: "INVALID_REQUEST"});
				else if (amount === 16) expect(response.json()).toMatchObject({error: "SOURCE_COST_UNAVAILABLE"});
				else {
					const result = await ctx.pRespond({operationId: response.json().operation.operationId});
					expect(result.operation.status).toBe("applied");
					const after = await ctx.pRead(ctx.sourceOwner);
					const pool = after.data.resources.find(resource => resource.featureRef?.uid === "lay on hands|xphb");
					expect(pool.current).toBe(5 * level - amount);
					expect(after.data.features.find(feature => feature.id === pool.featureId).uses.current).toBe(pool.current);
					expect((await ctx.pRead(ctx.ownerA, ctx.targets[0])).data.hp.current).toBe(Math.min(100, 5 + amount));
				}
				if ([101, 16].includes(amount)) {
					expect(await ctx.pRead(ctx.sourceOwner)).toEqual(before);
					expect(await ctx.pRead(ctx.ownerA, ctx.targets[0])).toEqual(targetBefore);
				}
			} finally {
				await app.close();
			}
		});

		it("Lay on Hands derives from ordinary acquisition, commits one exact amount/mirror cost and collapses concurrent retries", async () => {
			const data = acquiredLayOnHandsData();
			const pool = data.resources.find(resource => resource.featureRef?.uid === "lay on hands|xphb");
			expect(pool).toMatchObject({current: 5, max: 5});
			const ctx = await pFixture(store, layOnHands, {sourceData: data});
			const commandId = crypto.randomUUID();
			const proposed = await ctx.pPropose({commandId});
			expect(proposed.operation.presentation.tableRules).toContain("Touch range and bonus-action eligibility");
			expect((await ctx.pRead(ctx.sourceOwner)).data.resources.find(resource => resource.id === pool.id).current).toBe(5);
			const request = {operationId: proposed.operation.operationId, commandId: crypto.randomUUID()};
			const [first, second] = await Promise.all([ctx.pRespond(request), ctx.pRespond(request)]);
			expect(first.operation.status).toBe("applied");
			expect(first.eventIds).toEqual(second.eventIds);
			expect(JSON.stringify(first)).not.toContain(pool.id);
			expect((await ctx.pRead(ctx.ownerA, ctx.targets[0])).data.hp.current).toBe(9);
			const source = await ctx.pRead(ctx.sourceOwner);
			expect(source.data.resources.find(resource => resource.id === pool.id)).toMatchObject({current: 1, max: 5});
			expect(source.data.features.find(feature => feature.id === pool.featureId).uses).toMatchObject({current: 1, max: 5});
			expect((await ctx.pPropose({commandId})).operation.status).toBe("proposed");
			expect((await ctx.pRead(ctx.sourceOwner)).revision).toBe(source.revision);
		});

		it.each(["TGTT", "PHB"])("Lay on Hands hosted by a %s Paladin class binds only for the reviewed TGTT host", async host => {
			const data = acquiredLayOnHandsData();
			data.classes[0].source = host;
			const ctx = await pFixture(store, layOnHands, {sourceData: data});
			const before = await ctx.pRead(ctx.sourceOwner);
			if (host === "PHB") {
				await expect(ctx.pPropose()).rejects.toMatchObject({code: "SOURCE_OR_TARGET_UNAVAILABLE"});
				expect(await ctx.pRead(ctx.sourceOwner)).toEqual(before);
				return;
			}
			const proposed = await ctx.pPropose();
			const result = await ctx.pRespond({operationId: proposed.operation.operationId});
			expect(result.operation.status).toBe("applied");
			const pool = (await ctx.pRead(ctx.sourceOwner)).data.resources.find(resource => resource.featureRef?.uid === "lay on hands|xphb");
			expect(pool).toMatchObject({current: 1, max: 5});
			expect((await ctx.pRead(ctx.ownerA, ctx.targets[0])).data.hp.current).toBe(9);
		});

		it("Lay on Hands fails atomically when its ordinary linked pool becomes unavailable before consent finalizes", async () => {
			const ctx = await pFixture(store, layOnHands, {sourceData: acquiredLayOnHandsData()});
			const proposed = await ctx.pPropose();
			const source = await ctx.pRead(ctx.sourceOwner);
			const resourceIndex = source.data.resources.findIndex(resource => resource.featureRef?.uid === "lay on hands|xphb");
			const featureIndex = source.data.features.findIndex(feature => feature.id === source.data.resources[resourceIndex].featureId);
			const lease = await store.pAcquireCharacterLease({accountId: ctx.sourceOwner.account.id, sessionId: ctx.sourceOwner.session.id, characterId: source.id});
			await store.pPatchCharacter({
				accountId: ctx.sourceOwner.account.id,
				sessionId: ctx.sourceOwner.session.id,
				characterId: source.id,
				baseRevision: source.revision,
				leaseEpoch: lease.epoch,
				protocolVersion: "4",
				patches: [{op: "replace", path: `/resources/${resourceIndex}/current`, value: 0}, {op: "replace", path: `/features/${featureIndex}/uses/current`, value: 0}],
				idempotencyKey: crypto.randomUUID(),
			});
			expect((await ctx.pRespond({operationId: proposed.operation.operationId})).operation.status).toBe("failed");
			expect((await ctx.pRead(ctx.ownerA, ctx.targets[0])).revision).toBe(ctx.targets[0].revision);
			expect((await ctx.pRead(ctx.sourceOwner)).data.resources[resourceIndex].current).toBe(0);
		});

		it.each(["duplicate resource", "duplicate feature", "stale mirror", "wrong link", "short recovery", "PHB resource source", "PHB resource classSource", "other resource class", "contradictory resource UID"])("Lay on Hands rejects %s at actual consent finalization without spending or changing the target", async corruption => {
			const ctx = await pFixture(store, layOnHands, {sourceData: acquiredLayOnHandsData()});
			const proposed = await ctx.pPropose();
			const source = await ctx.pRead(ctx.sourceOwner);
			const resources = JSON.parse(JSON.stringify(source.data.resources));
			const features = JSON.parse(JSON.stringify(source.data.features));
			const resource = resources.find(entry => entry.featureRef?.uid === "lay on hands|xphb");
			const feature = features.find(entry => entry.id === resource.featureId);
			if (corruption === "duplicate resource") resources.push(JSON.parse(JSON.stringify(resource)));
			if (corruption === "duplicate feature") features.push(JSON.parse(JSON.stringify(feature)));
			if (corruption === "stale mirror") feature.uses.current = 4;
			if (corruption === "wrong link") resource.featureId = crypto.randomUUID();
			if (corruption === "short recovery") resource.shortRestRecovery = true;
			if (corruption === "PHB resource source") resource.source = "PHB";
			if (corruption === "PHB resource classSource") resource.classSource = "PHB";
			if (corruption === "other resource class") resource.className = "Cleric";
			if (corruption === "contradictory resource UID") resource.uid = "lay on hands|phb";
			const lease = await store.pAcquireCharacterLease({accountId: ctx.sourceOwner.account.id, sessionId: ctx.sourceOwner.session.id, characterId: source.id});
			await store.pPatchCharacter({
				accountId: ctx.sourceOwner.account.id,
				sessionId: ctx.sourceOwner.session.id,
				characterId: source.id,
				baseRevision: source.revision,
				leaseEpoch: lease.epoch,
				protocolVersion: "4",
				patches: [{op: "replace", path: "/resources", value: resources}, {op: "replace", path: "/features", value: features}],
				idempotencyKey: crypto.randomUUID(),
			});
			const before = await ctx.pRead(ctx.sourceOwner);
			const targetBefore = await ctx.pRead(ctx.ownerA, ctx.targets[0]);
			const request = {operationId: proposed.operation.operationId, commandId: crypto.randomUUID()};
			const result = await ctx.pRespond(request);
			expect(result.operation.status).toBe("failed");
			expect((await ctx.pRespond(request)).eventIds).toEqual(result.eventIds);
			expect(await ctx.pRead(ctx.sourceOwner)).toEqual(before);
			expect(await ctx.pRead(ctx.ownerA, ctx.targets[0])).toEqual(targetBefore);
		});

		it.each([...cases.filter(definition => !definition.multi), layOnHands].flatMap(definition =>
			["peer", "self"].map(targetMode => ({...definition, targetMode})),
		))("$source $name $targetMode preserves private singular no-effect failure without spending or changing either character", async definition => {
			const isSelf = definition.targetMode === "self";
			const ctx = await pFixture(store, definition, {sourceData: definition.ability ? acquiredLayOnHandsData() : undefined, full: true, sourceFull: isSelf});
			const sourceBefore = await ctx.pRead(ctx.sourceOwner);
			const selectedTarget = isSelf ? ctx.source : ctx.targets[0];
			const targetOwner = isSelf ? ctx.sourceOwner : ctx.ownerA;
			const proposed = await ctx.pPropose({target: selectedTarget});
			const request = {operationId: proposed.operation.operationId, actor: targetOwner, commandId: crypto.randomUUID()};
			const [result, concurrent] = await Promise.all([ctx.pRespond(request), ctx.pRespond(request)]);
			expect(result.operation.status).toBe("failed");
			expect(concurrent.eventIds).toEqual(result.eventIds);
			expect((await ctx.pRespond(request)).eventIds).toEqual(result.eventIds);
			const target = await ctx.pRead(targetOwner, selectedTarget);
			expect(target.revision).toBe(selectedTarget.revision);
			expect(target.data).toEqual(selectedTarget.data);
			const sourceAfter = await ctx.pRead(ctx.sourceOwner);
			expect(sourceAfter.revision).toBe(sourceBefore.revision);
			expect(sourceAfter.data).toEqual(sourceBefore.data);
			const outgoing = await store.pListCharacterOutgoingActions({accountId: ctx.sourceOwner.account.id, campaignId: ctx.campaign.id, characterId: ctx.source.id});
			const visible = outgoing.find(action => action.actionId === proposed.operation.operationId);
			expect(visible).toMatchObject({status: "failed", sourceCostState: "not_consumed", failureCode: "unavailable"});
			expect(JSON.stringify(visible)).not.toContain("\"hp\"");
			expect(JSON.stringify(visible)).not.toContain("\"targetResult\"");
			expect(JSON.stringify(visible)).not.toContain("TARGET_EFFECT_UNAVAILABLE");
			expect(JSON.stringify(visible)).not.toContain("\"changed\"");
			expect(JSON.stringify(visible)).not.toContain("\"resultingCharacterRevision\"");
		});

		it("Lay on Hands self-target retains explicit owner consent and one combined cost/effect", async () => {
			const data = acquiredLayOnHandsData();
			const ctx = await pFixture(store, layOnHands, {sourceData: data});
			const proposed = await ctx.pPropose({target: ctx.source});
			expect(proposed.operation.status).toBe("proposed");
			expect((await ctx.pRead(ctx.sourceOwner)).data.hp.current).toBe(10);
			const applied = await ctx.pRespond({operationId: proposed.operation.operationId, actor: ctx.sourceOwner});
			expect(applied.operation.status).toBe("applied");
			const source = await ctx.pRead(ctx.sourceOwner);
			expect(source.data.hp.current).toBe(14);
			expect(source.data.resources.find(resource => resource.featureRef?.uid === "lay on hands|xphb").current).toBe(1);
		});

		it("Lay on Hands from a TGTT Paladin L1 save with the legacy name-only pool spends once only after the Sheet's load repair is saved", async () => {
			// Production shape: a TGTT Paladin saved before host support carries the XPHB feature
			// without a link and the builder-minted name-only pool {id, name, current, max, recharge}.
			const data = acquiredLayOnHandsData();
			data.classes[0].source = "TGTT";
			const linked = data.resources.find(resource => resource.featureRef?.uid === "lay on hands|xphb");
			const feature = data.features.find(entry => entry.id === linked.featureId);
			delete feature.resourceId;
			delete feature.uses;
			const legacyPool = {id: crypto.randomUUID(), name: "Lay on Hands", current: 5, max: 5, recharge: "long"};
			data.resources = [...data.resources.filter(resource => resource !== linked), legacyPool];
			const ctx = await pFixture(store, layOnHands, {sourceData: data});
			const [peer] = ctx.targets;

			const unrepaired = await ctx.pRead(ctx.sourceOwner);
			await expect(ctx.pPropose()).rejects.toMatchObject({code: "SOURCE_OR_TARGET_UNAVAILABLE"});
			expect(await ctx.pRead(ctx.sourceOwner)).toEqual(unrepaired);

			const loaded = new globalThis.CharacterSheetState();
			// The Sheet receives the document as JSON over HTTP; this also keeps the store's Node-realm arrays
			// away from the VM-realm `instanceof Array` copy.
			loaded.loadFromJson(JSON.parse(JSON.stringify(unrepaired.data)));
			expect(loaded.consumeLayOnHandsBindingRepair()).toBe(true);
			const repaired = loaded.toJson();
			await ctx.pPatchSource([{op: "replace", path: "/resources", value: repaired.resources}, {op: "replace", path: "/features", value: repaired.features}]);
			const pPool = () => ctx.pRead(ctx.sourceOwner).then(source => source.data.resources.find(resource => resource.id === legacyPool.id));
			expect(await pPool()).toMatchObject({current: 5, max: 5, featureRef: {uid: "lay on hands|xphb"}});

			const declined = await ctx.pPropose({target: peer});
			expect((await ctx.pRespond({operationId: declined.operation.operationId, decision: "reject"})).operation.status).not.toBe("applied");
			expect((await pPool()).current).toBe(5);
			expect((await ctx.pRead(ctx.ownerA, peer)).data.hp.current).toBe(5);

			const commandId = crypto.randomUUID();
			const proposed = await ctx.pPropose({commandId, target: peer});
			expect((await ctx.pPropose({commandId, target: peer})).operation.operationId).toBe(proposed.operation.operationId);
			expect((await pPool()).current).toBe(5);
			const accept = {operationId: proposed.operation.operationId, commandId: crypto.randomUUID()};
			const [first, second] = await Promise.all([ctx.pRespond(accept), ctx.pRespond(accept)]);
			expect(first.operation.status).toBe("applied");
			expect(second.eventIds).toEqual(first.eventIds);
			expect((await ctx.pRespond(accept)).eventIds).toEqual(first.eventIds);
			expect((await ctx.pRead(ctx.ownerA, peer)).data.hp.current).toBe(9);
			const afterPeer = await ctx.pRead(ctx.sourceOwner);
			expect(afterPeer.data.resources.find(resource => resource.id === legacyPool.id)).toMatchObject({current: 1, max: 5});
			expect(afterPeer.data.features.find(entry => entry.id === feature.id).uses).toMatchObject({current: 1, max: 5});

			const reloaded = new globalThis.CharacterSheetState();
			reloaded.loadFromJson(JSON.parse(JSON.stringify(afterPeer.data)));
			expect(reloaded.consumeLayOnHandsBindingRepair()).toBe(false);
			expect(reloaded._ensureXphbLayOnHandsResource().resource).toMatchObject({id: legacyPool.id, current: 1});

			const self = await ctx.pPropose({target: ctx.source, amount: 1});
			expect((await ctx.pRespond({operationId: self.operation.operationId, actor: ctx.sourceOwner})).operation.status).toBe("applied");
			const afterSelf = await ctx.pRead(ctx.sourceOwner);
			expect(afterSelf.data.hp.current).toBe(11);
			expect(afterSelf.data.resources.find(resource => resource.id === legacyPool.id).current).toBe(0);
		});

		it.each(cases)("$name $source applies one pinned roll, one slot, exact retries and concurrent resolution", async definition => {
			const ctx = await pFixture(store, definition);
			const commandId = crypto.randomUUID();
			const proposed = await ctx.pPropose({commandId});
			expect((await ctx.pRead(ctx.sourceOwner)).data.spellcasting.spellSlots[definition.level].current).toBe(1);
			if (definition.multi) {
				expect(proposed.operation.presentation.tableRules).toMatch(/not checked by the server/);
				expect(proposed.operation.targets[0].presentation.tableRules).toMatch(/consent do not prove eligibility/);
				await expect(ctx.pRespond({operationId: proposed.operation.operationId, invitationId: proposed.operation.targets[1].invitationId})).rejects.toMatchObject({code: "ACTION_NOT_FOUND"});
				await ctx.pRespond({operationId: proposed.operation.operationId, invitationId: proposed.operation.targets[0].invitationId});
				const current = await store.pGetMultiTargetOperation({accountId: ctx.sourceOwner.account.id, campaignId: ctx.campaign.id, operationId: proposed.operation.operationId});
				expect(current.operation.targets[1].status).toBe("pending");
				await ctx.pRespond({operationId: proposed.operation.operationId, invitationId: proposed.operation.targets[1].invitationId, actor: ctx.ownerB});
				const finalizeCommand = crypto.randomUUID();
				const request = {operationId: proposed.operation.operationId, selectedInvitationIds: proposed.operation.targets.map(target => target.invitationId), commandId: finalizeCommand};
				const [first, second] = await Promise.all([ctx.pFinalize(request), ctx.pFinalize(request)]);
				expect(first.eventIds).toEqual(second.eventIds);
				expect(first.operation.status).toBe("applied");
				expect(first.operation.targets.every(target => !target.result)).toBe(true);
				const hpA = (await ctx.pRead(ctx.ownerA, ctx.targets[0])).data.hp.current;
				expect(hpA).toBeGreaterThan(5);
				expect((await ctx.pRead(ctx.ownerB, ctx.targets[1])).data.hp.current).toBe(hpA);
				expect((await ctx.pPropose({commandId})).operation.status).toBe("collecting_responses");
				expect((await store.pGetMultiTargetOperation({accountId: ctx.sourceOwner.account.id, campaignId: ctx.campaign.id, operationId: proposed.operation.operationId})).operation.status).toBe("applied");
			} else {
				const request = {operationId: proposed.operation.operationId, commandId: crypto.randomUUID()};
				const [first, second] = await Promise.all([ctx.pRespond(request), ctx.pRespond(request)]);
				expect(first.eventIds).toEqual(second.eventIds);
				expect(first.operation.status).toBe("applied");
				expect((await ctx.pRead(ctx.ownerA, ctx.targets[0])).data.hp.current).toBeGreaterThan(5);
			}
			expect((await ctx.pRead(ctx.sourceOwner)).data.spellcasting.spellSlots[definition.level].current).toBe(0);
			const events = await store.pListVisibleEvents({accountId: ctx.unrelated.account.id, campaignId: ctx.campaign.id});
			expect(events.filter(event => event.type.includes("operation") || event.type.includes("action"))).toEqual([]);
		});

		it.each(cases)("$name $source rejects or cancels terminally without cost/effect", async definition => {
			const ctx = await pFixture(store, definition);
			const proposed = await ctx.pPropose();
			if (definition.multi) await ctx.pApprove(proposed);
			const result = definition.multi
				? await ctx.pFinalize({operationId: proposed.operation.operationId, selectedInvitationIds: []})
				: await ctx.pRespond({operationId: proposed.operation.operationId, decision: "reject"});
			expect(result.operation.status).toBe(definition.multi ? "cancelled" : "rejected");
			expect((await ctx.pRead(ctx.sourceOwner)).revision).toBe(ctx.source.revision);
			for (let index = 0; index < ctx.targets.length; ++index) expect((await ctx.pRead(index % 2 ? ctx.ownerB : ctx.ownerA, ctx.targets[index])).revision).toBe(ctx.targets[index].revision);
		});

		it.each(cases)("$name $source cannot acquire an unprepared or wrong-edition source", async definition => {
			const unprepared = await pFixture(store, definition, {prepared: false});
			await expect(unprepared.pPropose()).rejects.toMatchObject({code: "SOURCE_OR_TARGET_UNAVAILABLE"});
			const ctx = await pFixture(store, definition);
			await expect(ctx.pPropose({entityOverride: {type: "spell", uid: `${definition.name}|${definition.source === "PHB" ? "XPHB" : "PHB"}`.toLowerCase(), version: definition.source === "PHB" ? "xphb-2024-v1" : "phb-2014-v1"}})).rejects.toMatchObject({code: "SOURCE_OR_TARGET_UNAVAILABLE"});
			expect((await ctx.pRead(ctx.sourceOwner)).revision).toBe(ctx.source.revision);
		});

		it.each(tgttClericCases)("$name $source from a TGTT Cleric is a bounded 404 while unprepared, then proposes over HTTP, applies and spends one slot once prepared", async definition => {
			const ctx = await pFixture(store, definition, {sourceData: tgttClericData(definition, {prepared: false})});
			expect(ctx.source.data.classes).toEqual([expect.objectContaining({name: "Cleric", source: "TGTT", level: 5})]);
			const slotsBefore = structuredClone(ctx.source.data.spellcasting.spellSlots);
			expect(slotsBefore[definition.level]).toMatchObject({current: expect.any(Number)});
			expect(slotsBefore[definition.level].current).toBeGreaterThan(0);
			const app = await createHubApp({
				store,
				oauthProvider: {getAuthorizationUrl: ({state}) => `https://example.invalid/?state=${state}`, pExchangeCode: async () => ctx.sourceOwner.identity},
				config: {appOrigin: "https://tools.example", cookieSecret: "x".repeat(32), csrfSecret: "y".repeat(32)},
			});
			try {
				const session = await pHttpSession(app);
				const pPost = () => {
					const commandId = crypto.randomUUID();
					return app.inject({
						method: "POST",
						url: `/api/campaigns/${ctx.campaign.id}/${definition.multi ? "multi-target-operations" : "actions"}`,
						headers: {cookie: session.cookie, origin: "https://tools.example", "x-csrf-token": session.csrfToken, "x-hub-protocol-version": definition.multi ? "6" : "4", "idempotency-key": commandId},
						payload: {
							contractVersion: 1,
							commandId,
							sourceCharacterId: ctx.source.id,
							sourceEntity: {type: "spell", uid: `${definition.name}|${definition.source}`.toLowerCase(), version: "xphb-2024-v1"},
							effectTemplateId: definition.template,
							choice: {castLevel: definition.level},
							rulesVersionId: ctx.rules.id,
							...(definition.multi ? {targetRefs: ctx.targets.map(target => target.targetRef)} : {targetRef: ctx.targets[0].targetRef}),
						},
					});
				};

				const before = await ctx.pRead(ctx.sourceOwner);
				const eventsBefore = await store.pListVisibleEvents({accountId: ctx.sourceOwner.account.id, campaignId: ctx.campaign.id});
				const refused = await pPost();
				expect(refused.statusCode).toBe(404);
				expect(refused.json()).toMatchObject({error: "SOURCE_OR_TARGET_UNAVAILABLE"});
				await expect(ctx.pPropose()).rejects.toMatchObject({code: "SOURCE_OR_TARGET_UNAVAILABLE", status: 404});
				expect(await ctx.pRead(ctx.sourceOwner)).toEqual(before);
				expect(await store.pListVisibleEvents({accountId: ctx.sourceOwner.account.id, campaignId: ctx.campaign.id})).toEqual(eventsBefore);

				await ctx.pPatchSource([{op: "replace", path: "/spellcasting/spellsKnown/0/prepared", value: true}]);
				const created = await pPost();
				expect(created.statusCode).toBe(201);
				const proposed = created.json();
				expect((await ctx.pRead(ctx.sourceOwner)).data.spellcasting.spellSlots).toEqual(slotsBefore);
				if (definition.multi) {
					await ctx.pApprove(proposed);
					const request = {operationId: proposed.operation.operationId, selectedInvitationIds: proposed.operation.targets.map(target => target.invitationId), commandId: crypto.randomUUID()};
					const [first, retry] = await Promise.all([ctx.pFinalize(request), ctx.pFinalize(request)]);
					expect(first.operation.status).toBe("applied");
					expect(retry.eventIds).toEqual(first.eventIds);
					expect((await ctx.pRead(ctx.ownerB, ctx.targets[1])).data.hp.current).toBeGreaterThan(5);
				} else {
					const request = {operationId: proposed.operation.operationId, commandId: crypto.randomUUID()};
					const [first, retry] = await Promise.all([ctx.pRespond(request), ctx.pRespond(request)]);
					expect(first.operation.status).toBe("applied");
					expect(retry.eventIds).toEqual(first.eventIds);
				}
				expect((await ctx.pRead(ctx.ownerA, ctx.targets[0])).data.hp.current).toBeGreaterThan(5);
				expect((await ctx.pRead(ctx.sourceOwner)).data.spellcasting.spellSlots).toEqual({
					...slotsBefore,
					[definition.level]: {...slotsBefore[definition.level], current: slotsBefore[definition.level].current - 1},
				});
			} finally {
				await app.close();
			}
		});

		it.each(cases)("$name $source rechecks source cost after consent, with no target effect on failure", async definition => {
			const ctx = await pFixture(store, definition);
			const proposed = await ctx.pPropose();
			if (definition.multi) await ctx.pApprove(proposed);
			const commandId = crypto.randomUUID();
			await store.pCreateStructuredAction({
				accountId: ctx.dm.account.id,
				sessionId: ctx.dm.session.id,
				campaignId: ctx.campaign.id,
				targetCharacterId: ctx.source.id,
				commandId,
				protocolVersion: "4",
				operation: {version: 1, kind: "spell_slot.spend", arguments: {level: definition.level, amount: 1}},
				idempotencyKey: idempotency({commandId}),
			});
			const result = definition.multi
				? await ctx.pFinalize({operationId: proposed.operation.operationId, selectedInvitationIds: proposed.operation.targets.map(target => target.invitationId)})
				: await ctx.pRespond({operationId: proposed.operation.operationId});
			expect(result.operation.status).toBe("failed");
			for (let index = 0; index < ctx.targets.length; ++index) expect((await ctx.pRead(index % 2 ? ctx.ownerB : ctx.ownerA, ctx.targets[index])).revision).toBe(ctx.targets[index].revision);
		});

		it.each(cases.filter(definition => definition.multi))("$name $source enforces six and independent subset without charging deselected source-owned leg", async definition => {
			const ctx = await pFixture(store, definition, {targetCount: 7});
			await expect(ctx.pPropose()).rejects.toMatchObject({code: "SOURCE_OR_TARGET_UNAVAILABLE"});
			const proposed = await ctx.pPropose({refs: [ctx.source.targetRef, ...ctx.targets.slice(0, 5).map(target => target.targetRef)]});
			expect(proposed.operation.targets).toHaveLength(6);
			expect(proposed.operation.targets[0].status).toBe("approved_by_source");
			await ctx.pRespond({operationId: proposed.operation.operationId, invitationId: proposed.operation.targets[1].invitationId});
			await ctx.pRespond({operationId: proposed.operation.operationId, invitationId: proposed.operation.targets[2].invitationId, actor: ctx.ownerB, decision: "reject"});
			for (let index = 3; index < proposed.operation.targets.length; ++index) {
				await ctx.pRespond({operationId: proposed.operation.operationId, invitationId: proposed.operation.targets[index].invitationId, actor: (index - 1) % 2 ? ctx.ownerB : ctx.ownerA});
			}
			const applied = await ctx.pFinalize({operationId: proposed.operation.operationId, selectedInvitationIds: [proposed.operation.targets[1].invitationId]});
			expect(applied.operation.status).toBe("applied");
			expect((await ctx.pRead(ctx.sourceOwner)).data.hp.current).toBe(10);
			expect((await ctx.pRead(ctx.sourceOwner)).data.spellcasting.spellSlots[definition.level].current).toBe(0);
			expect((await ctx.pRead(ctx.ownerA, ctx.targets[0])).data.hp.current).toBeGreaterThan(5);
			for (let index = 1; index < ctx.targets.length; ++index) expect((await ctx.pRead(index % 2 ? ctx.ownerB : ctx.ownerA, ctx.targets[index])).data.hp.current).toBe(5);
		});

		it.each(cases.filter(definition => definition.multi))("$name $source no-op is revisionless and private, but consumes exactly one slot", async definition => {
			const ctx = await pFixture(store, definition, {targetCount: 1, full: true});
			const proposed = await ctx.pPropose();
			await ctx.pApprove(proposed);
			const applied = await ctx.pFinalize({operationId: proposed.operation.operationId, selectedInvitationIds: [proposed.operation.targets[0].invitationId]});
			expect(applied.operation.status).toBe("applied");
			expect(applied.operation.targets[0]).not.toHaveProperty("result");
			const target = await ctx.pRead(ctx.ownerA, ctx.targets[0]);
			expect(target.data).toEqual(ctx.targets[0].data);
			expect(target.revision).toBe(ctx.targets[0].revision);
			const detail = await store.pGetMultiTargetOperation({accountId: ctx.ownerA.account.id, campaignId: ctx.campaign.id, operationId: proposed.operation.operationId});
			expect(detail.operation.targets[0].result).toMatchObject({changed: false, resultingCharacterRevision: null});
			expect(detail.operation.targets[0].result).not.toHaveProperty("operationWatermark");
			expect((await ctx.pRead(ctx.sourceOwner)).data.spellcasting.spellSlots[definition.level].current).toBe(0);
			const events = await store.pListVisibleEvents({accountId: ctx.sourceOwner.account.id, campaignId: ctx.campaign.id});
			const targetEvent = events.find(event => event.type === "character.multi_operation.target_applied");
			expect(targetEvent.payload).not.toHaveProperty("changed");
			expect(targetEvent.payload).not.toHaveProperty("resultingCharacterRevision");
		});

		it.each(["private", "move", "member"])(`MHW rejects a selected leg after current target authority becomes %s`, async change => {
			const ctx = await pFixture(store, cases[1]);
			const proposed = await ctx.pPropose();
			await ctx.pApprove(proposed);
			if (change === "private") {
				await store.pSetProjectionPolicy({accountId: ctx.ownerA.account.id, characterId: ctx.targets[0].id, expectedProjectionRevision: ctx.targets[0].projectionRevision, policy: {version: 1, preset: "private", overrides: {}}, idempotencyKey: crypto.randomUUID()});
			} else if (change === "member") {
				await store.pRemoveMember({accountId: ctx.dm.account.id, campaignId: ctx.campaign.id, membershipId: ctx.memberships[1].id, idempotencyKey: crypto.randomUUID()});
			} else {
				const destination = await ctx.pCampaign();
				await ctx.pJoin(ctx.ownerA, destination.campaign);
				await store.pMoveCharacter({accountId: ctx.ownerA.account.id, characterId: ctx.targets[0].id, campaignId: destination.campaign.id, rulesVersionId: destination.rules.id, idempotencyKey: crypto.randomUUID()});
			}
			await expect(ctx.pFinalize({operationId: proposed.operation.operationId, selectedInvitationIds: proposed.operation.targets.map(target => target.invitationId)})).rejects.toMatchObject({code: "FINALIZATION_SELECTION_INVALID"});
			expect((await ctx.pRead(ctx.sourceOwner)).data.spellcasting.spellSlots[3].current).toBe(1);
			expect((await ctx.pRead(ctx.ownerB, ctx.targets[1])).data.hp.current).toBe(5);
		});

		it.each(cases.filter(definition => !definition.multi))("$name $source self still requires explicit singular owner consent", async definition => {
			const ctx = await pFixture(store, definition);
			const proposed = await ctx.pPropose({target: ctx.source});
			expect(proposed.operation.status).toBe("proposed");
			expect((await ctx.pRead(ctx.sourceOwner)).data.hp.current).toBe(10);
			expect((await ctx.pRead(ctx.sourceOwner)).data.spellcasting.spellSlots[1].current).toBe(1);
			const result = await ctx.pRespond({operationId: proposed.operation.operationId, actor: ctx.sourceOwner});
			expect(result.operation.status).toBe("applied");
			expect((await ctx.pRead(ctx.sourceOwner)).data.hp.current).toBeGreaterThan(10);
			expect((await ctx.pRead(ctx.sourceOwner)).data.spellcasting.spellSlots[1].current).toBe(0);
		});

		it.each(group1Heals)("Group 1 $name $source heals the exact pinned amount at an upcast slot, enforces its target cap and spends one slot", async definition => {
			const castLevel = definition.level + 1;
			const ctx = await pFixture(store, definition, {castLevel, targetCount: definition.multi ? definition.maxTargets + 1 : 1});
			if (definition.multi) {
				await expect(ctx.pPropose()).rejects.toMatchObject({code: "SOURCE_OR_TARGET_UNAVAILABLE"});
				expect((await ctx.pRead(ctx.sourceOwner)).data.spellcasting.spellSlots[castLevel].current).toBe(1);
			}
			const selected = ctx.targets.slice(0, definition.multi ? definition.maxTargets : 1);
			const random = jest.spyOn(crypto, "randomBytes").mockReturnValue(Buffer.from(GROUP1_SEED, "hex"));
			let proposed;
			try { proposed = await ctx.pPropose({refs: selected.map(target => target.targetRef)}); } finally { random.mockRestore(); }
			expect(proposed.operation.presentation.tableRules).toMatch(/server does not check/i);
			expect(JSON.stringify(proposed)).not.toContain(`"arguments"`);
			if (definition.fixed) expect(proposed.operation.presentation.outcomeLabel).toBe(`Restore ${group1Amount(definition, castLevel)} hit points`);
			if (definition.multi) {
				expect(proposed.operation.targets).toHaveLength(definition.maxTargets);
				for (let index = 0; index < selected.length; ++index) {
					await ctx.pRespond({operationId: proposed.operation.operationId, invitationId: proposed.operation.targets[index].invitationId, actor: index % 2 ? ctx.ownerB : ctx.ownerA});
				}
				const applied = await ctx.pFinalize({operationId: proposed.operation.operationId, selectedInvitationIds: proposed.operation.targets.map(target => target.invitationId)});
				expect(applied.operation.status).toBe("applied");
			} else {
				expect((await ctx.pRespond({operationId: proposed.operation.operationId})).operation.status).toBe("applied");
			}
			const amount = group1Amount(definition, castLevel);
			for (let index = 0; index < ctx.targets.length; ++index) {
				const expected = index < selected.length ? Math.min(100, 5 + amount) : 5;
				expect((await ctx.pRead(index % 2 ? ctx.ownerB : ctx.ownerA, ctx.targets[index])).data.hp.current).toBe(expected);
			}
			expect((await ctx.pRead(ctx.sourceOwner)).data.spellcasting.spellSlots[castLevel].current).toBe(0);
		}, 30_000);

		it.each(group1Restorations)("Group 1 $name $source removes $condition as the target stores it, privately until consent", async definition => {
			const prone = {name: "Prone", source: "XPHB"};
			const ctx = await pFixture(store, definition, {targetCount: 2, targetConditions: [prone, definition.stored]});
			const proposed = await ctx.pPropose();
			expect(proposed.operation.presentation).toMatchObject({effectLabel: definition.name, outcomeLabel: `Remove ${definition.condition}`});
			expect(proposed.operation.presentation.tableRules).toMatch(/server does not check/i);
			const casterViews = [
				proposed,
				await store.pListCharacterOutgoingActions({accountId: ctx.sourceOwner.account.id, campaignId: ctx.campaign.id, characterId: ctx.source.id}),
				await store.pListVisibleEvents({accountId: ctx.sourceOwner.account.id, campaignId: ctx.campaign.id}),
			].map(view => JSON.stringify(view));
			for (const view of casterViews) {
				expect(view).not.toContain(`"arguments"`);
				expect(view).not.toContain("TGTT");
				expect(view).not.toContain(JSON.stringify(definition.stored));
				expect(view).not.toContain(`"conditions"`);
			}
			expect((await ctx.pRead(ctx.sourceOwner)).data.spellcasting.spellSlots[definition.level].current).toBe(1);
			const result = await ctx.pRespond({operationId: proposed.operation.operationId});
			expect(result.operation.status).toBe("applied");
			expect((await ctx.pRead(ctx.ownerA, ctx.targets[0])).data.conditions).toEqual([prone]);
			expect((await ctx.pRead(ctx.ownerB, ctx.targets[1])).data.conditions).toEqual([prone, definition.stored]);
			expect((await ctx.pRead(ctx.sourceOwner)).data.spellcasting.spellSlots[definition.level].current).toBe(0);
		}, 30_000);

		it.each(group1Restorations)("Group 1 $name $source proposal is indistinguishable for a target without $condition, and fails without cost after consent", async definition => {
			const holder = await pFixture(store, definition, {targetCount: 1, targetConditions: [definition.stored]});
			const absent = await pFixture(store, definition, {targetCount: 1, targetConditions: [{name: "Prone", source: "XPHB"}]});
			const shape = ({operation}) => ({status: operation.status, presentation: operation.presentation, sourceCostState: operation.sourceCostState, keys: Object.keys(operation).sort()});
			const proposedHolder = await holder.pPropose();
			const proposedAbsent = await absent.pPropose();
			expect(shape(proposedAbsent)).toEqual(shape(proposedHolder));
			const targetBefore = await absent.pRead(absent.ownerA, absent.targets[0]);
			const sourceBefore = await absent.pRead(absent.sourceOwner);
			const result = await absent.pRespond({operationId: proposedAbsent.operation.operationId});
			expect(result.operation).toMatchObject({status: "failed", sourceCostState: "not_consumed", failureCode: "TARGET_EFFECT_UNAVAILABLE"});
			expect(await absent.pRead(absent.ownerA, absent.targets[0])).toEqual(targetBefore);
			expect(await absent.pRead(absent.sourceOwner)).toEqual(sourceBefore);
			const [casterView] = await store.pListCharacterOutgoingActions({accountId: absent.sourceOwner.account.id, campaignId: absent.campaign.id, characterId: absent.source.id});
			expect(casterView).toMatchObject({status: "failed", failureCode: "unavailable", sourceCostState: "not_consumed"});
			expect(JSON.stringify(casterView)).not.toContain(`"arguments"`);
		}, 30_000);

		it.each(group1Heals.filter(definition => !definition.multi))("Group 1 $name $source at full HP fails privately after consent without spending the slot", async definition => {
			const ctx = await pFixture(store, definition, {targetCount: 1, full: true});
			const proposed = await ctx.pPropose();
			const targetBefore = await ctx.pRead(ctx.ownerA, ctx.targets[0]);
			const sourceBefore = await ctx.pRead(ctx.sourceOwner);
			const result = await ctx.pRespond({operationId: proposed.operation.operationId});
			expect(result.operation).toMatchObject({status: "failed", sourceCostState: "not_consumed", failureCode: "TARGET_EFFECT_UNAVAILABLE"});
			expect(await ctx.pRead(ctx.ownerA, ctx.targets[0])).toEqual(targetBefore);
			expect(await ctx.pRead(ctx.sourceOwner)).toEqual(sourceBefore);
			const [casterView] = await store.pListCharacterOutgoingActions({accountId: ctx.sourceOwner.account.id, campaignId: ctx.campaign.id, characterId: ctx.source.id});
			expect(casterView).toMatchObject({status: "failed", failureCode: "unavailable", sourceCostState: "not_consumed"});
		}, 30_000);

		it.each([group1Heals[1], group1Restorations[0]])("Group 1 $name $source proposes over authenticated HTTP and applies through the production route", async definition => {
			const ctx = await pFixture(store, definition, {targetCount: definition.multi ? 2 : 1, targetConditions: definition.stored ? [definition.stored] : []});
			const app = await createHubApp({
				store,
				oauthProvider: {getAuthorizationUrl: ({state}) => `https://example.invalid/?state=${state}`, pExchangeCode: async () => ctx.sourceOwner.identity},
				config: {appOrigin: "https://tools.example", cookieSecret: "x".repeat(32), csrfSecret: "y".repeat(32)},
			});
			try {
				const session = await pHttpSession(app);
				const pPost = payloadOverride => {
					const commandId = crypto.randomUUID();
					return app.inject({
						method: "POST",
						url: `/api/campaigns/${ctx.campaign.id}/${definition.multi ? "multi-target-operations" : "actions"}`,
						headers: {cookie: session.cookie, origin: "https://tools.example", "x-csrf-token": session.csrfToken, "x-hub-protocol-version": definition.multi ? "6" : "4", "idempotency-key": commandId},
						payload: {
							contractVersion: 1,
							commandId,
							sourceCharacterId: ctx.source.id,
							sourceEntity: {type: "spell", uid: `${definition.name}|${definition.source}`.toLowerCase(), version: "xphb-2024-v1"},
							effectTemplateId: definition.template,
							choice: {castLevel: definition.level},
							rulesVersionId: ctx.rules.id,
							...(definition.multi ? {targetRefs: ctx.targets.map(target => target.targetRef)} : {targetRef: ctx.targets[0].targetRef}),
							...payloadOverride,
						},
					});
				};
				// The multi-target route strips unknown choice keys (Fastify removeAdditional, pre-existing MHW behaviour); the singular route rejects them.
				if (!definition.multi) {
					const condition = await pPost({choice: {castLevel: definition.level, condition: "Poisoned"}});
					expect(condition.statusCode).toBe(400);
				}
				const excluded = await pPost({effectTemplateId: definition.multi ? "spell.prayer-of-healing.short-rest" : "spell.lesser-restoration.end-disease"});
				expect(excluded.statusCode).toBe(404);
				expect(excluded.json()).toMatchObject({error: "SOURCE_OR_TARGET_UNAVAILABLE"});
				expect((await ctx.pRead(ctx.sourceOwner)).data.spellcasting.spellSlots[definition.level].current).toBe(1);
				const created = await pPost();
				expect(created.statusCode).toBe(201);
				const proposed = created.json();
				if (definition.multi) {
					await ctx.pApprove(proposed);
					expect((await ctx.pFinalize({operationId: proposed.operation.operationId, selectedInvitationIds: proposed.operation.targets.map(target => target.invitationId)})).operation.status).toBe("applied");
					expect((await ctx.pRead(ctx.ownerB, ctx.targets[1])).data.hp.current).toBeGreaterThan(5);
					expect((await ctx.pRead(ctx.ownerA, ctx.targets[0])).data.hp.current).toBeGreaterThan(5);
				} else {
					expect((await ctx.pRespond({operationId: proposed.operation.operationId})).operation.status).toBe("applied");
					expect((await ctx.pRead(ctx.ownerA, ctx.targets[0])).data.conditions).toEqual([]);
				}
				expect((await ctx.pRead(ctx.sourceOwner)).data.spellcasting.spellSlots[definition.level].current).toBe(0);
			} finally {
				await app.close();
			}
		}, 30_000);
	});
}
