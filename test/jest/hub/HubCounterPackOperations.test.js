import {createHubApp} from "../../../server/src/app.js";
import {MemoryHubStore} from "../../../server/src/memory-hub-store.js";
import {HUB_CAPABILITY_DM_TYPED_ACTIONS} from "../../../js/hub/hub-capabilities.js";
import {createDefaultCampaignRulesPolicy} from "../../../js/hub/hub-campaign-rules.js";
import {
	applySemanticOperationWithResult,
	isProtocol7OperationEvent,
	isProtocol7OperationKind,
	normalizeSemanticOperation,
	SEMANTIC_COUNTER_OPERATION_KINDS,
	SEMANTIC_MODIFIER_OPERATION_KINDS,
} from "../../../js/hub/hub-semantic-operations.js";

const ORIGIN = "https://tools.example";
const COUNTER_KINDS = [
	"hp.temp_set",
	"inspiration.set",
	"exhaustion.adjust",
	"resource.spend",
	"resource.restore",
	"pact_slot.spend",
	"pact_slot.restore",
	"hit_dice.spend",
	"hit_dice.restore",
	"death_save.set",
];
const IDENTITIES = {
	dm: {provider: "github", providerSubject: "counter-dm", login: "counter-dm", displayName: "DM"},
	coDm: {provider: "github", providerSubject: "counter-codm", login: "counter-codm", displayName: "Co-DM"},
	source: {provider: "github", providerSubject: "counter-source", login: "counter-source", displayName: "Source"},
	target: {provider: "github", providerSubject: "counter-target", login: "counter-target", displayName: "Target"},
};

function makeCounterData (overrides = {}) {
	return {
		name: "Bryn",
		hp: {current: 5, max: 20, temp: 0},
		conditions: [],
		inspiration: false,
		exhaustion: 0,
		deathSaves: {successes: 0, failures: 0},
		hitDice: {d8: {current: 2, max: 3}, d10: {current: 1, max: 1}},
		spellcasting: {
			spellSlots: {1: {current: 2, max: 2}},
			pactSlots: {current: 1, max: 2, level: 3},
			innateSpells: [{id: "innate-1", name: "Misty Step", source: "PHB", uses: {current: 2, max: 3}}],
		},
		resources: [{id: "res-1", name: "Channel Divinity", current: 2, max: 3, featureId: "feat-1", linkedInnateSpellId: "innate-1"}],
		features: [{id: "feat-1", name: "Channel Divinity", source: "PHB", uses: {current: 2, max: 3}}],
		inventory: [{id: "inv-1", item: {name: "Wand of Magic Missiles", source: "DMG", charges: 7, chargesCurrent: 3}, quantity: 1}],
		...overrides,
	};
}

const op = (kind, args) => ({operationId: "op-1", targetCharacterId: "character-1", kind, version: 2, arguments: args});
const apply = (data, kind, args) => applySemanticOperationWithResult({data, operation: op(kind, args)});
const expectCode = (fn, code) => {
	let error;
	try { fn(); } catch (caught) { error = caught; }
	expect(error).toBeDefined();
	expect(error.code).toBe(code);
	return error;
};

const VALID_ARGUMENTS = {
	"hp.temp_set": {amount: 7},
	"inspiration.set": {value: true},
	"exhaustion.adjust": {delta: 1},
	"resource.spend": {binding: {kind: "feature_use", id: "res-1"}, amount: 1},
	"resource.restore": {binding: {kind: "item_charge", id: "inv-1"}, amount: 1},
	"pact_slot.spend": {amount: 1},
	"pact_slot.restore": {amount: 1},
	"hit_dice.spend": {die: "d8", amount: 1},
	"hit_dice.restore": {die: "d8", amount: 1},
	"death_save.set": {successes: 1, failures: 2},
};

describe("counter-pack catalog", () => {
	it("appends the ten counter kinds, in order, to the version-2 catalog and every protocol-7 fence", () => {
		expect(SEMANTIC_MODIFIER_OPERATION_KINDS).toEqual([
			"named_modifier.add",
			"named_modifier.update",
			"named_modifier.remove",
			"effect_group.apply",
			"effect_group.remove",
			"hp.temp_grant",
			...COUNTER_KINDS,
		]);
		expect(SEMANTIC_COUNTER_OPERATION_KINDS).toEqual(COUNTER_KINDS);
		for (const kind of COUNTER_KINDS) {
			expect(kind).toMatch(/^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/);
			expect(isProtocol7OperationKind(kind)).toBe(true);
			expect(isProtocol7OperationEvent({type: "character.operation.applied", payload: {operation: {kind, version: 2}}})).toBe(true);
			expect(isProtocol7OperationEvent({event_type: "character.operation.applied", payload: {operation: {kind, version: 2}}})).toBe(true);
		}
	});
});

describe("counter-pack normalizers", () => {
	it.each(COUNTER_KINDS)("refuses %s at version 1", kind => {
		expectCode(() => normalizeSemanticOperation({...op(kind, VALID_ARGUMENTS[kind]), version: 1}), "OPERATION_VERSION_UNSUPPORTED");
	});

	it.each(COUNTER_KINDS)("refuses %s with missing or extra arguments", kind => {
		expectCode(() => normalizeSemanticOperation(op(kind, null)), "OPERATION_INVALID");
		expectCode(() => normalizeSemanticOperation(op(kind, [])), "OPERATION_INVALID");
		expectCode(() => normalizeSemanticOperation(op(kind, {...VALID_ARGUMENTS[kind], extra: 1})), "OPERATION_INVALID");
	});

	it.each([
		["hp.temp_set", [{amount: 0}, {amount: 200}], [{amount: -1}, {amount: 201}, {amount: 2.5}, {amount: "5"}, {}]],
		["inspiration.set", [{value: true}, {value: false}], [{value: "true"}, {value: 1}, {value: null}, {}]],
		["exhaustion.adjust", [{delta: -10}, {delta: -1}, {delta: 1}, {delta: 10}], [{delta: 0}, {delta: 11}, {delta: -11}, {delta: 1.5}, {delta: "1"}, {}]],
		[
			"resource.spend",
			[
				{binding: {kind: "feature_use", id: "res-1"}, amount: 1},
				{binding: {kind: "item_charge", id: "inv-1"}, amount: 100},
			],
			[
				{binding: {kind: "feature_use", id: "res-1"}, amount: 0},
				{binding: {kind: "feature_use", id: "res-1"}, amount: 101},
				{binding: {kind: "feature_use", id: "res-1"}, amount: 1.5},
				{binding: {kind: "spell_slot", id: "res-1"}, amount: 1},
				{binding: {kind: "inventory_quantity", id: "inv-1"}, amount: 1},
				{binding: {kind: "feature_use", id: "res-1", featureRef: {uid: "x|y"}}, amount: 1},
				{binding: {kind: "feature_use"}, amount: 1},
				{binding: {kind: "feature_use", id: ""}, amount: 1},
				{binding: {kind: "feature_use", id: "   "}, amount: 1},
				{binding: {kind: "feature_use", id: "x".repeat(201)}, amount: 1},
				{binding: {kind: "feature_use", id: "bad\u0001id"}, amount: 1},
				{binding: {kind: "feature_use", id: 7}, amount: 1},
				{binding: "feature_use:res-1", amount: 1},
				{amount: 1},
			],
		],
		["pact_slot.spend", [{amount: 1}, {amount: 4}], [{amount: 0}, {amount: 5}, {amount: 1.5}, {amount: 1, level: 3}, {}]],
		["hit_dice.restore", [{die: "d6", amount: 1}, {die: "d12", amount: 20}], [{die: "d4", amount: 1}, {die: "d20", amount: 1}, {die: "D8", amount: 1}, {die: "d8", amount: 0}, {die: "d8", amount: 21}, {die: "d8"}]],
		["death_save.set", [{successes: 0, failures: 0}, {successes: 3, failures: 3}], [{successes: 4, failures: 0}, {successes: 0, failures: -1}, {successes: 1}, {successes: 1.5, failures: 0}]],
	])("enforces the %s argument boundaries", (kind, accepted, rejected) => {
		for (const args of accepted) {
			expect(normalizeSemanticOperation(op(kind, args))).toEqual({operationId: "op-1", kind, version: 2, targetCharacterId: "character-1", arguments: args});
		}
		for (const args of rejected) expectCode(() => normalizeSemanticOperation(op(kind, args)), "OPERATION_INVALID");
	});

	it("canonicalizes a resource binding id like the source-cost binding identity", () => {
		const uuid = "AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE";
		expect(normalizeSemanticOperation(op("resource.restore", {binding: {kind: "feature_use", id: `  ${uuid} `}, amount: 2})).arguments)
			.toEqual({binding: {kind: "feature_use", id: uuid.toLowerCase()}, amount: 2});
	});
});

describe("counter-pack appliers", () => {
	it("sets temporary hit points exactly, clears them with zero, and reports a no-op", () => {
		const data = makeCounterData({hp: {current: 5, max: 20, temp: 9, effectiveMax: 22}});
		expect(apply(data, "hp.temp_set", {amount: 3})).toEqual({data: {...data, hp: {current: 5, max: 20, temp: 3, effectiveMax: 22}}, changed: true});
		expect(apply(data, "hp.temp_set", {amount: 0}).data.hp).toEqual({current: 5, max: 20, temp: 0, effectiveMax: 22});
		expect(apply(data, "hp.temp_set", {amount: 9})).toEqual({data, changed: false});
		expect(apply(makeCounterData({hp: {current: 5, max: 20}}), "hp.temp_set", {amount: 0}).changed).toBe(false);
		expectCode(() => apply(makeCounterData({hp: null}), "hp.temp_set", {amount: 1}), "OPERATION_STATE_INVALID");
	});

	it("sets inspiration and reports a no-op", () => {
		expect(apply(makeCounterData(), "inspiration.set", {value: true}).data.inspiration).toBe(true);
		expect(apply(makeCounterData({inspiration: true}), "inspiration.set", {value: false}).data.inspiration).toBe(false);
		expect(apply(makeCounterData({inspiration: true}), "inspiration.set", {value: true}).changed).toBe(false);
		const absent = makeCounterData();
		delete absent.inspiration;
		expect(apply(absent, "inspiration.set", {value: true}).data.inspiration).toBe(true);
	});

	it("adjusts exhaustion within the document's effective cap", () => {
		expect(apply(makeCounterData({exhaustion: 1}), "exhaustion.adjust", {delta: 1}).data.exhaustion).toBe(2);
		expect(apply(makeCounterData({exhaustion: 5}), "exhaustion.adjust", {delta: 3}).data.exhaustion).toBe(6);
		for (const exhaustionRules of [undefined, "2014", "standard", "2024", "unknown"]) {
			expect(apply(makeCounterData({exhaustion: 5, settings: {exhaustionRules}}), "exhaustion.adjust", {delta: 10}).data.exhaustion).toBe(6);
		}
		expect(apply(makeCounterData({exhaustion: 5, settings: {exhaustionRules: "thelemar"}}), "exhaustion.adjust", {delta: 3}).data.exhaustion).toBe(8);
		expect(apply(makeCounterData({exhaustion: 5, settings: {exhaustionRules: "thelemar"}}), "exhaustion.adjust", {delta: 10}).data.exhaustion).toBe(10);
		expect(apply(makeCounterData({exhaustion: 2}), "exhaustion.adjust", {delta: -5}).data.exhaustion).toBe(0);
		expect(apply(makeCounterData({exhaustion: 0}), "exhaustion.adjust", {delta: -1})).toMatchObject({changed: false});
		expect(apply(makeCounterData({exhaustion: 6}), "exhaustion.adjust", {delta: 1})).toMatchObject({changed: false});
		const absent = makeCounterData();
		delete absent.exhaustion;
		expect(apply(absent, "exhaustion.adjust", {delta: 2}).data.exhaustion).toBe(2);
		expect(apply(makeCounterData({exhaustion: null}), "exhaustion.adjust", {delta: 1}).data.exhaustion).toBe(1);
	});

	it.each([
		["a string label", "2"],
		["a negative level", -1],
		["a fraction", 1.5],
		["an object", {level: 1}],
		["NaN", NaN],
		["Infinity", Infinity],
		["-Infinity", -Infinity],
		["a boolean", true],
		["an over-cap fraction", 7.5],
	])("refuses exhaustion state that is %s", (_label, exhaustion) => {
		expectCode(() => apply(makeCounterData({exhaustion}), "exhaustion.adjust", {delta: -1}), "OPERATION_STATE_INVALID");
	});

	it("reads a stored level above the effective cap as the cap before applying the delta", () => {
		expect(apply(makeCounterData({exhaustion: 7}), "exhaustion.adjust", {delta: -1}).data.exhaustion).toBe(5);
		expect(apply(makeCounterData({exhaustion: 11}), "exhaustion.adjust", {delta: -1}).data.exhaustion).toBe(5);
		expect(apply(makeCounterData({exhaustion: 11, settings: {exhaustionRules: "thelemar"}}), "exhaustion.adjust", {delta: -1}).data.exhaustion).toBe(9);
		expect(apply(makeCounterData({exhaustion: 9, settings: {exhaustionRules: "2024"}}), "exhaustion.adjust", {delta: -2}).data.exhaustion).toBe(4);
		// An increase cannot go past the cap, so it settles the stored over-cap level onto the cap.
		expect(apply(makeCounterData({exhaustion: 8}), "exhaustion.adjust", {delta: 1})).toMatchObject({changed: true, data: {exhaustion: 6}});
	});

	it("caps Thelemar exhaustion at 6 when the TGTT master is explicitly off", () => {
		const adjust = (settings, exhaustion, delta) => apply(makeCounterData({exhaustion, settings}), "exhaustion.adjust", {delta}).data.exhaustion;
		expect(adjust({exhaustionRules: "thelemar", enableTgtt: false}, 5, 3)).toBe(6);
		expect(adjust({exhaustionRules: "thelemar", enableTgtt: false}, 9, -1)).toBe(5);
		// A missing master counts as on, an explicit one is honoured.
		expect(adjust({exhaustionRules: "thelemar"}, 5, 3)).toBe(8);
		expect(adjust({exhaustionRules: "thelemar", enableTgtt: true}, 5, 10)).toBe(10);
	});

	it("caps exhaustion by the effective settings it is given instead of the document's own", () => {
		const adjust = (settings, effectiveSettings, exhaustion, delta) => applySemanticOperationWithResult({
			data: makeCounterData({exhaustion, settings}),
			operation: op("exhaustion.adjust", {delta}),
			effectiveSettings,
		}).data.exhaustion;
		expect(adjust({exhaustionRules: "2024"}, {exhaustionRules: "thelemar", enableTgtt: true}, 5, 3)).toBe(8);
		expect(adjust(undefined, {exhaustionRules: "thelemar", enableTgtt: true}, 9, -1)).toBe(8);
		expect(adjust({exhaustionRules: "thelemar", enableTgtt: true}, {exhaustionRules: "2024", enableTgtt: false}, 5, 3)).toBe(6);
		// Without effective settings the document's own settings are the effective ones.
		expect(adjust({exhaustionRules: "thelemar"}, undefined, 5, 3)).toBe(8);
		expect(adjust({exhaustionRules: "thelemar"}, null, 5, 3)).toBe(8);
	});

	it("accepts a Thelemar level above the 2024 cap", () => {
		expect(apply(makeCounterData({exhaustion: 9, settings: {exhaustionRules: "thelemar"}}), "exhaustion.adjust", {delta: -1}).data.exhaustion).toBe(8);
	});

	it("spends and restores a feature resource through every mirror", () => {
		const spent = apply(makeCounterData(), "resource.spend", {binding: {kind: "feature_use", id: "res-1"}, amount: 2}).data;
		expect(spent.resources[0].current).toBe(0);
		expect(spent.features[0].uses.current).toBe(0);
		expect(spent.spellcasting.innateSpells[0].uses.current).toBe(0);
		const restored = apply(spent, "resource.restore", {binding: {kind: "feature_use", id: "res-1"}, amount: 100}).data;
		expect([restored.resources[0].current, restored.features[0].uses.current, restored.spellcasting.innateSpells[0].uses.current]).toEqual([3, 3, 3]);
		expect(apply(restored, "resource.restore", {binding: {kind: "feature_use", id: "res-1"}, amount: 1}).changed).toBe(false);
		const error = expectCode(() => apply(makeCounterData(), "resource.spend", {binding: {kind: "feature_use", id: "res-1"}, amount: 3}), "RESOURCE_INSUFFICIENT");
		expect(error.status).toBe(409);
	});

	it("spends and restores item charges", () => {
		expect(apply(makeCounterData(), "resource.spend", {binding: {kind: "item_charge", id: "inv-1"}, amount: 3}).data.inventory[0].item.chargesCurrent).toBe(0);
		expect(apply(makeCounterData(), "resource.restore", {binding: {kind: "item_charge", id: "inv-1"}, amount: 50}).data.inventory[0].item.chargesCurrent).toBe(7);
		const full = makeCounterData({inventory: [{id: "inv-1", item: {name: "Wand", source: "DMG", charges: 7}, quantity: 1}]});
		expect(apply(full, "resource.spend", {binding: {kind: "item_charge", id: "inv-1"}, amount: 2}).data.inventory[0].item.chargesCurrent).toBe(5);
		expect(apply(full, "resource.restore", {binding: {kind: "item_charge", id: "inv-1"}, amount: 2}).changed).toBe(false);
		expectCode(() => apply(makeCounterData(), "resource.spend", {binding: {kind: "item_charge", id: "inv-1"}, amount: 4}), "RESOURCE_INSUFFICIENT");
	});

	it.each([
		["a missing resource", makeCounterData(), {kind: "feature_use", id: "missing"}],
		["a missing inventory entry", makeCounterData(), {kind: "item_charge", id: "missing"}],
		["an ambiguous resource", makeCounterData({resources: [
			{id: "res-1", current: 2, max: 3, featureId: "feat-1"},
			{id: "res-1", current: 2, max: 3, featureId: "feat-1"},
		]}), {kind: "feature_use", id: "res-1"}],
		["an ambiguous inventory entry", makeCounterData({inventory: [
			{id: "inv-1", item: {name: "Wand", source: "DMG", charges: 7}, quantity: 1},
			{id: " inv-1 ", item: {name: "Wand", source: "DMG", charges: 7}, quantity: 1},
		]}), {kind: "item_charge", id: "inv-1"}],
		["a stale feature mirror", makeCounterData({features: [{id: "feat-1", name: "Channel Divinity", uses: {current: 1, max: 3}}]}), {kind: "feature_use", id: "res-1"}],
		["an uncharged item", makeCounterData({inventory: [{id: "inv-1", item: {name: "Rope", source: "PHB"}, quantity: 1}]}), {kind: "item_charge", id: "inv-1"}],
	])("fails closed without naming the predicate for %s", (_label, data, binding) => {
		for (const kind of ["resource.spend", "resource.restore"]) {
			const error = expectCode(() => apply(data, kind, {binding, amount: 1}), "OPERATION_STATE_INVALID");
			expect(error.status).toBe(409);
			expect(error.message).toBe("The resource is unavailable.");
		}
	});

	it("spends and restores pact slots like spell slots", () => {
		expect(apply(makeCounterData(), "pact_slot.spend", {amount: 1}).data.spellcasting.pactSlots).toEqual({current: 0, max: 2, level: 3});
		expect(apply(makeCounterData(), "pact_slot.restore", {amount: 4}).data.spellcasting.pactSlots).toEqual({current: 2, max: 2, level: 3});
		expectCode(() => apply(makeCounterData(), "pact_slot.spend", {amount: 2}), "RESOURCE_INSUFFICIENT");
		for (const pactSlots of [undefined, {current: 3, max: 2, level: 3}, {current: -1, max: 2}, {current: "1", max: 2}, {current: 1.5, max: 2}]) {
			const data = makeCounterData();
			data.spellcasting.pactSlots = pactSlots;
			expectCode(() => apply(data, "pact_slot.restore", {amount: 1}), "OPERATION_STATE_INVALID");
		}
	});

	it("spends and restores hit dice as a counter and never touches hit points", () => {
		const data = makeCounterData({hp: {current: 1, max: 20, temp: 0}});
		const spent = apply(data, "hit_dice.spend", {die: "d8", amount: 2}).data;
		expect(spent.hitDice).toEqual({d8: {current: 0, max: 3}, d10: {current: 1, max: 1}});
		expect(spent.hp).toEqual(data.hp);
		expect(apply(data, "hit_dice.restore", {die: "d8", amount: 20}).data.hitDice.d8).toEqual({current: 3, max: 3});
		expect(apply(data, "hit_dice.restore", {die: "d10", amount: 1}).changed).toBe(false);
		expectCode(() => apply(data, "hit_dice.spend", {die: "d8", amount: 3}), "RESOURCE_INSUFFICIENT");
		expectCode(() => apply(data, "hit_dice.spend", {die: "d12", amount: 1}), "OPERATION_STATE_INVALID");
		expectCode(() => apply(makeCounterData({hitDice: {d8: {current: 4, max: 3}}}), "hit_dice.restore", {die: "d8", amount: 1}), "OPERATION_STATE_INVALID");
	});

	it("sets both death-save tallies", () => {
		const out = apply(makeCounterData({deathSaves: {successes: 2, failures: 1, stable: false}}), "death_save.set", {successes: 0, failures: 3}).data;
		expect(out.deathSaves).toEqual({successes: 0, failures: 3, stable: false});
		expect(apply(makeCounterData(), "death_save.set", {successes: 0, failures: 0}).changed).toBe(false);
		const absent = makeCounterData();
		delete absent.deathSaves;
		expect(apply(absent, "death_save.set", {successes: 1, failures: 0}).data.deathSaves).toEqual({successes: 1, failures: 0});
	});

	it("never mutates its input document", () => {
		const data = makeCounterData();
		const before = structuredClone(data);
		for (const kind of COUNTER_KINDS) apply(data, kind, VALID_ARGUMENTS[kind]);
		expect(data).toEqual(before);
	});
});

class Harness {
	constructor ({isDmTypedActionsEnabled}) {
		this.isDmTypedActionsEnabled = isDmTypedActionsEnabled;
		this.keyIndex = 0;
	}

	async pInit () {
		this.identity = IDENTITIES.dm;
		this.store = new MemoryHubStore({fnNow: () => new Date("2026-01-01T00:00:00.000Z")});
		for (const current of Object.values(IDENTITIES)) await this.store.pUpsertOAuthAccount(current);
		this.app = await createHubApp({
			store: this.store,
			oauthProvider: {
				getAuthorizationUrl: ({state}) => `https://example.invalid/?state=${state}`,
				pExchangeCode: async () => this.identity,
			},
			config: {
				appOrigin: ORIGIN,
				cookieSecret: "x".repeat(32),
				csrfSecret: "y".repeat(32),
				...(this.isDmTypedActionsEnabled == null ? {} : {isDmTypedActionsEnabled: this.isDmTypedActionsEnabled}),
			},
		});
		return this;
	}

	async pSignIn (who) {
		this.identity = who;
		const cookie = (response, name) => (response.cookies || []).find(it => it.name === name)?.value;
		const start = await this.app.inject({method: "GET", url: "/auth/github/start"});
		const state = new URL(start.headers.location).searchParams.get("state");
		const callback = await this.app.inject({
			method: "GET",
			url: `/auth/github/callback?code=x&state=${state}`,
			headers: {cookie: `__Host-hub_oauth=${cookie(start, "__Host-hub_oauth")}`},
		});
		const sessionCookie = `__Host-hub_session=${cookie(callback, "__Host-hub_session")}`;
		const session = (await this.app.inject({method: "GET", url: "/api/session", headers: {cookie: sessionCookie}})).json();
		return {...session, cookie: sessionCookie};
	}

	headers (session, idempotencyKey = `counter-${++this.keyIndex}`, protocolVersion = "3") {
		return {
			cookie: session.cookie,
			origin: ORIGIN,
			"x-csrf-token": session.csrfToken,
			"x-hub-protocol-version": protocolVersion,
			"idempotency-key": idempotencyKey,
		};
	}

	async pSetup () {
		const dm = await this.pSignIn(IDENTITIES.dm);
		const campaign = (await this.app.inject({method: "POST", url: "/api/campaigns", headers: this.headers(dm), payload: {name: "Counters"}})).json().campaign;
		const members = {};
		for (const [key, role] of [["coDm", "co_dm"], ["source", "player"], ["target", "player"]]) {
			const invite = (await this.app.inject({method: "POST", url: `/api/campaigns/${campaign.id}/invites`, headers: this.headers(dm), payload: {role}})).json();
			const session = await this.pSignIn(IDENTITIES[key]);
			const redeemed = (await this.app.inject({method: "POST", url: "/api/invites/redeem", headers: this.headers(session), payload: {token: invite.token}})).json();
			members[key] = {session, membership: redeemed.membership};
		}
		const characters = {};
		for (const key of ["source", "target"]) {
			characters[key] = (await this.app.inject({
				method: "POST",
				url: "/api/characters",
				headers: this.headers(members[key].session),
				payload: {clientImportId: `counter-${key}`, campaignId: campaign.id, schemaVersion: 1, data: makeCounterData({name: key})},
			})).json().character;
		}
		Object.assign(this, {campaign, dm, ...members, characters});
		return this;
	}

	pPost (session, operation, {commandId = crypto.randomUUID(), protocolVersion = "7", targetCharacterId = this.characters.target.id} = {}) {
		return this.app.inject({
			method: "POST",
			url: `/api/campaigns/${this.campaign.id}/actions`,
			headers: this.headers(session, commandId, protocolVersion),
			payload: {commandId, targetCharacterId, operation},
		});
	}

	getTarget () { return this.store._characters.get(this.characters.target.id); }

	getWriteFootprint () {
		return {
			revision: this.getTarget().revision,
			data: structuredClone(this.getTarget().data),
			events: this.store._events.length,
			audit: this.store._audit.length,
			outbox: this.store._outbox.length,
			commands: this.store._semanticOperationCommands.size,
			operations: this.store._semanticOperations.size,
		};
	}
}

describe("counter-pack BFF admission", () => {
	let harness;
	afterEach(async () => harness?.app.close());

	it.each([
		["omitted", undefined],
		["explicitly off", false],
	])("keeps every counter kind dark when the flag is %s", async (_label, isDmTypedActionsEnabled) => {
		harness = await (await new Harness({isDmTypedActionsEnabled}).pInit()).pSetup();
		const meta = (await harness.app.inject({method: "GET", url: "/api/meta"})).json();
		expect(meta.capabilities).not.toContain(HUB_CAPABILITY_DM_TYPED_ACTIONS);
		expect(meta.capabilities).toContain("character.named_modifier_actions.v2");
		const session = (await harness.app.inject({method: "GET", url: "/api/session", headers: {cookie: harness.dm.cookie}})).json();
		expect(session.capabilities).not.toContain(HUB_CAPABILITY_DM_TYPED_ACTIONS);

		const unknown = await harness.pPost(harness.dm, {kind: "concentration.set", version: 2, arguments: {}});
		const unknownWithArguments = await harness.pPost(harness.dm, {kind: "concentration.set", version: 2, arguments: {value: true}});
		expect([unknown.statusCode, unknown.json()]).toEqual([400, {error: "INVALID_REQUEST"}]);
		expect([unknownWithArguments.statusCode, unknownWithArguments.json()]).toEqual([400, {error: "INVALID_REQUEST"}]);
		const before = harness.getWriteFootprint();
		for (const kind of COUNTER_KINDS) {
			for (const [session, protocolVersion] of [[harness.dm, "7"], [harness.coDm.session, "7"], [harness.target.session, "7"], [harness.dm, "6"]]) {
				const response = await harness.pPost(session, {kind, version: 2, arguments: VALID_ARGUMENTS[kind]}, {protocolVersion});
				expect([response.statusCode, response.json()]).toEqual([400, {error: "INVALID_REQUEST"}]);
			}
		}
		expect(harness.getWriteFootprint()).toEqual(before);
	});

	it("admits one operation per counter family end to end when the flag is on", async () => {
		harness = await (await new Harness({isDmTypedActionsEnabled: true}).pInit()).pSetup();
		const meta = (await harness.app.inject({method: "GET", url: "/api/meta"})).json();
		expect(meta.capabilities).toContain(HUB_CAPABILITY_DM_TYPED_ACTIONS);
		const session = (await harness.app.inject({method: "GET", url: "/api/session", headers: {cookie: harness.dm.cookie}})).json();
		expect(session.capabilities).toContain(HUB_CAPABILITY_DM_TYPED_ACTIONS);

		// Role, protocol and shape fences come before any write.
		const before = harness.getWriteFootprint();
		const playerDenied = await harness.pPost(harness.target.session, {kind: "inspiration.set", version: 2, arguments: {value: true}});
		expect([playerDenied.statusCode, playerDenied.json()]).toEqual([403, {error: "OPERATION_FORBIDDEN"}]);
		const oldProtocol = await harness.pPost(harness.dm, {kind: "inspiration.set", version: 2, arguments: {value: true}}, {protocolVersion: "6"});
		expect(oldProtocol.statusCode).toBe(426);
		for (const operation of [
			{kind: "inspiration.set", version: 2, arguments: {value: "true"}},
			{kind: "inspiration.set", version: 1, arguments: {value: true}},
			{kind: "exhaustion.adjust", version: 2, arguments: {delta: 0}},
			{kind: "hp.temp_set", version: 2, arguments: {amount: "5"}},
			{kind: "hp.temp_set", version: 2, arguments: {amount: 201}},
			{kind: "resource.spend", version: 2, arguments: {binding: {kind: "feature_use", id: "res-1", extra: 1}, amount: 1}},
			{kind: "resource.spend", version: 2, arguments: {binding: {kind: "spell_slot", id: "res-1"}, amount: 1}},
			{kind: "pact_slot.spend", version: 2, arguments: {amount: 1, level: 3}},
			{kind: "hit_dice.spend", version: 2, arguments: {die: "d20", amount: 1}},
			{kind: "death_save.set", version: 2, arguments: {successes: 1}},
		]) {
			const rejected = await harness.pPost(harness.dm, operation);
			expect([operation, rejected.statusCode]).toEqual([operation, 400]);
		}
		const insufficient = await harness.pPost(harness.dm, {kind: "hit_dice.spend", version: 2, arguments: {die: "d8", amount: 3}});
		expect([insufficient.statusCode, insufficient.json().error]).toEqual([409, "RESOURCE_INSUFFICIENT"]);
		const missingResource = await harness.pPost(harness.dm, {kind: "resource.spend", version: 2, arguments: {binding: {kind: "feature_use", id: "missing"}, amount: 1}});
		expect([missingResource.statusCode, missingResource.json().error]).toEqual([409, "OPERATION_STATE_INVALID"]);
		expect(harness.getWriteFootprint()).toEqual(before);

		const applied = [
			[harness.dm, {kind: "hp.temp_set", version: 2, arguments: {amount: 6}}, data => expect(data.hp).toEqual({current: 5, max: 20, temp: 6})],
			[harness.coDm.session, {kind: "inspiration.set", version: 2, arguments: {value: true}}, data => expect(data.inspiration).toBe(true)],
			[harness.dm, {kind: "exhaustion.adjust", version: 2, arguments: {delta: 2}}, data => expect(data.exhaustion).toBe(2)],
			[harness.dm, {kind: "resource.spend", version: 2, arguments: {binding: {kind: "feature_use", id: "res-1"}, amount: 1}}, data => {
				expect([data.resources[0].current, data.features[0].uses.current, data.spellcasting.innateSpells[0].uses.current]).toEqual([1, 1, 1]);
			}],
			[harness.dm, {kind: "resource.restore", version: 2, arguments: {binding: {kind: "item_charge", id: "inv-1"}, amount: 2}}, data => expect(data.inventory[0].item.chargesCurrent).toBe(5)],
			[harness.dm, {kind: "pact_slot.spend", version: 2, arguments: {amount: 1}}, data => expect(data.spellcasting.pactSlots.current).toBe(0)],
			[harness.dm, {kind: "hit_dice.spend", version: 2, arguments: {die: "d8", amount: 2}}, data => {
				expect(data.hitDice.d8).toEqual({current: 0, max: 3});
				expect(data.hp).toEqual({current: 5, max: 20, temp: 6});
			}],
			[harness.dm, {kind: "death_save.set", version: 2, arguments: {successes: 2, failures: 1}}, data => expect(data.deathSaves).toEqual({successes: 2, failures: 1})],
		];
		const eventIds = [];
		for (const [actor, operation, fnAssert] of applied) {
			const revision = harness.getTarget().revision;
			const commandId = crypto.randomUUID();
			const response = await harness.pPost(actor, operation, {commandId});
			expect([operation.kind, response.statusCode]).toEqual([operation.kind, 201]);
			expect(response.json().operation).toMatchObject({version: 2, status: "applied", resultingCharacterRevision: revision + 1, operation: {kind: operation.kind}});
			expect(response.json().operation).not.toHaveProperty("changed");
			expect(harness.getTarget().revision).toBe(revision + 1);
			fnAssert(harness.getTarget().data);
			eventIds.push(response.json().eventIds[0]);
			const retry = await harness.pPost(actor, operation, {commandId});
			expect([retry.statusCode, retry.json()]).toEqual([201, response.json()]);
			expect(harness.getTarget().revision).toBe(revision + 1);
		}
		const noOp = await harness.pPost(harness.dm, {kind: "inspiration.set", version: 2, arguments: {value: true}});
		expect(noOp.statusCode).toBe(201);
		expect(noOp.json().operation.changed).toBe(false);
		expect(Object.keys(harness.getTarget().data).filter(key => key.startsWith("_hub"))).toEqual([]);

		for (const eventId of eventIds) {
			const event = harness.store._events.find(candidate => candidate.id === eventId);
			expect(event.type).toBe("character.operation.applied");
			expect(event.visibleAccountIds).toEqual(expect.arrayContaining([harness.dm.account.id, harness.target.session.account.id]));
			expect(event.visibleAccountIds).not.toContain(harness.source.session.account.id);
		}
		for (const protocolVersion of ["6", "7"]) {
			const peerEvents = await harness.app.inject({
				method: "GET",
				url: `/api/campaigns/${harness.campaign.id}/events?afterSequence=0`,
				headers: {cookie: harness.source.session.cookie, "x-hub-protocol-version": protocolVersion},
			});
			expect(peerEvents.statusCode).toBe(200);
			for (const kind of COUNTER_KINDS) expect(peerEvents.body).not.toContain(kind);
		}
		const ownerEvents = await harness.app.inject({
			method: "GET",
			url: `/api/campaigns/${harness.campaign.id}/events?afterSequence=0`,
			headers: {cookie: harness.target.session.cookie, "x-hub-protocol-version": "7"},
		});
		expect(ownerEvents.body).toContain("hit_dice.spend");
	});

	it.each(COUNTER_KINDS)("fences protocol-6 readers after %s history even though it writes no data marker", async kind => {
		harness = await (await new Harness({isDmTypedActionsEnabled: true}).pInit()).pSetup();
		const sourceId = harness.characters.source.id;
		const read = protocolVersion => harness.app.inject({
			method: "GET",
			url: `/api/characters/${sourceId}`,
			headers: {cookie: harness.source.session.cookie, "x-hub-protocol-version": protocolVersion},
		});
		expect((await read("6")).statusCode).toBe(200);
		const arguments_ = kind === "hp.temp_set" ? {amount: 0} : VALID_ARGUMENTS[kind];
		const response = await harness.pPost(harness.dm, {kind, version: 2, arguments: arguments_}, {targetCharacterId: sourceId});
		expect(response.statusCode).toBe(201);
		expect(Object.keys(harness.store._characters.get(sourceId).data).filter(key => key.startsWith("_hub"))).toEqual([]);
		expect((await read("6")).statusCode).toBe(426);
		expect((await read("7")).statusCode).toBe(200);
	});

	it("caps exhaustion.adjust by the campaign rules overlay, not only the character's own settings", async () => {
		harness = await (await new Harness({isDmTypedActionsEnabled: true}).pInit()).pSetup();
		const campaignId = harness.campaign.id;
		const pActivate = async ({system, isTgttEnabled, expectedActiveRulesVersionId}) => {
			const policy = createDefaultCampaignRulesPolicy();
			policy.rules.find(rule => rule.id === "rules.exhaustion.system").parameters.system = system;
			policy.rules.find(rule => rule.id === "tgtt.enabled").parameters.enabled = isTgttEnabled;
			const key = crypto.randomUUID();
			return (await harness.store.pCreateAndActivateRulesPolicy({
				accountId: harness.dm.account.id,
				campaignId,
				policy,
				expectedActiveRulesVersionId,
				idempotencyKey: {key, requestHash: `hash:${key}`},
			})).rulesVersion;
		};
		const key = crypto.randomUUID();
		// Personal Thelemar settings: the overlay must lower this character's cap as well as raise the other's.
		const thelemarOwn = (await harness.store.pCreateCharacter({
			accountId: harness.source.session.account.id,
			campaignId,
			clientImportId: "counter-thelemar-own",
			schemaVersion: 1,
			data: makeCounterData({name: "thelemar-own", exhaustion: 5, settings: {exhaustionRules: "thelemar", enableTgtt: true}}),
			idempotencyKey: {key, requestHash: `hash:${key}`},
		})).character;
		const pAdjust = async (targetCharacterId, delta) => {
			const response = await harness.pPost(harness.dm, {kind: "exhaustion.adjust", version: 2, arguments: {delta}}, {targetCharacterId});
			expect(response.statusCode).toBe(201);
			return harness.store._characters.get(targetCharacterId).data.exhaustion;
		};

		// Thelemar set only by the campaign overlay: the target's own settings (none, i.e. 2024) cap at 6.
		const thelemar = await pActivate({system: "thelemar", isTgttEnabled: true, expectedActiveRulesVersionId: null});
		expect(harness.getTarget().data.settings).toBeUndefined();
		expect(await pAdjust(harness.characters.target.id, 8)).toBe(8);
		expect(await pAdjust(harness.characters.target.id, 5)).toBe(10);

		// The campaign turns TGTT off: the personal Thelemar choice no longer applies.
		await pActivate({system: "2024", isTgttEnabled: false, expectedActiveRulesVersionId: thelemar.id});
		expect(await pAdjust(thelemarOwn.id, 3)).toBe(6);
		expect(await pAdjust(harness.characters.target.id, -1)).toBe(5);
		expect(harness.store._characters.get(thelemarOwn.id).data.settings).toEqual({exhaustionRules: "thelemar", enableTgtt: true});
	});

	it("stores counter operations when the store is called directly, regardless of the BFF flag", async () => {
		harness = await (await new Harness({isDmTypedActionsEnabled: false}).pInit()).pSetup();
		const dmSessions = [...harness.store._sessions.values()].filter(session => session.accountId === harness.dm.account.id && !session.revokedAt);
		expect(dmSessions).toHaveLength(1);
		const created = await harness.store.pCreateStructuredAction({
			accountId: harness.dm.account.id,
			sessionId: dmSessions[0].id,
			campaignId: harness.campaign.id,
			targetCharacterId: harness.characters.target.id,
			operation: {kind: "exhaustion.adjust", version: 2, arguments: {delta: 1}},
			protocolVersion: "7",
			commandId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
			requestHash: "direct-store",
			idempotencyKey: {key: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", requestHash: "direct-store"},
		});
		expect(created.operation).toMatchObject({version: 2, status: "applied", operation: {kind: "exhaustion.adjust", arguments: {delta: 1}}});
		expect(harness.getTarget().data.exhaustion).toBe(1);
	});
});
