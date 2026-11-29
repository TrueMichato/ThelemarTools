import {HubHttpCharacterRepository} from "../../../js/hub/hub-http-character-repository.js";
import {getCharacterOperationRouting} from "../../../js/hub/hub-character-operation-events.js";
import {validateDeliveredOperation} from "../../../js/hub/hub-character-operation-reconciler.js";

const makeSessionStorage = () => {
	const store = new Map();
	return {
		getItem: key => (store.has(key) ? store.get(key) : null),
		setItem: (key, value) => store.set(key, String(value)),
		removeItem: key => store.delete(key),
	};
};

const makeData = (overrides = {}) => ({
	name: "Mira",
	hp: {current: 10, max: 20, temp: 0},
	conditions: [],
	inspiration: false,
	exhaustion: 0,
	deathSaves: {successes: 0, failures: 0},
	hitDice: {d8: {current: 2, max: 3}},
	spellcasting: {
		spellSlots: {1: {current: 2, max: 2}},
		pactSlots: {current: 1, max: 2, level: 3},
	},
	resources: [{id: "res-1", name: "Ki", current: 2, max: 4, featureId: "feat-ki"}],
	features: [{id: "feat-ki", name: "Ki", uses: {current: 2, max: 4}}],
	inventory: [{id: "inv-1", item: {name: "Wand", source: "DMG", charges: 7, chargesCurrent: 3}, quantity: 1}],
	...overrides,
});

const makeApi = character => ({
	pGetSession: async () => ({signedIn: true, account: {id: "account-1"}}),
	pGetCharacter: async () => structuredClone(character),
	pAcquireCharacterLease: async () => ({epoch: 1}),
	pPatchCharacter: async () => ({character: structuredClone(character)}),
	pListEventPage: async ({afterSequence}) => ({events: [], replay: {scannedThroughSequence: afterSequence, hasMore: false}}),
});

const makeRepository = base => {
	const previous = globalThis.sessionStorage;
	globalThis.sessionStorage = makeSessionStorage();
	try {
		const repository = new HubHttpCharacterRepository({
			campaignId: "campaign-1",
			api: makeApi({id: "character-1", campaignId: "campaign-1", revision: 1, data: base}),
		});
		repository._accepted.set("character-1", {id: "character-1", campaignId: "campaign-1", revision: 1, data: structuredClone(base)});
		repository._getCoverageBook("character-1").live.revision = 1;
		return repository;
	} finally {
		if (previous === undefined) delete globalThis.sessionStorage;
		else globalThis.sessionStorage = previous;
	}
};

const makeOperation = (kind, args, operationId = "counter-operation-1") => ({
	operationId,
	kind,
	version: 2,
	targetCharacterId: "character-1",
	arguments: args,
});

const deliver = ({base, local, kind, args}) => {
	const repository = makeRepository(base);
	let adopted = null;
	const result = repository.applyRealtimeOperation({
		characterId: "character-1",
		operation: makeOperation(kind, args),
		resultingCharacterRevision: 2,
		eventId: "counter-event-1",
		sequence: 20,
		liveData: local,
		fnAdoptLive: next => { adopted = next; },
	});
	return {repository, result, adopted};
};

describe("protocol-7 Sheet rebase of counter-pack operations onto unsaved local edits", () => {
	it.each([
		["hp.temp_set", {amount: 4}, {hp: {current: 10, max: 20, temp: 9}}, data => data.hp.temp, 4, 4],
		["inspiration.set", {value: true}, {inspiration: false}, data => data.inspiration, true, true],
		["exhaustion.adjust", {delta: 1}, {exhaustion: 1}, data => data.exhaustion, 1, 2],
		["exhaustion.adjust", {delta: -2}, {exhaustion: 1}, data => data.exhaustion, 0, 0],
		["resource.spend", {binding: {kind: "feature_use", id: "res-1"}, amount: 1}, {resources: [{id: "res-1", name: "Ki", current: 3, max: 4, featureId: "feat-ki"}], features: [{id: "feat-ki", name: "Ki", uses: {current: 3, max: 4}}]}, data => [data.resources[0].current, data.features[0].uses.current], [1, 1], [2, 2]],
		["resource.restore", {binding: {kind: "item_charge", id: "inv-1"}, amount: 2}, {inventory: [{id: "inv-1", item: {name: "Wand", source: "DMG", charges: 7, chargesCurrent: 1}, quantity: 1}]}, data => data.inventory[0].item.chargesCurrent, 5, 3],
		["pact_slot.spend", {amount: 1}, {spellcasting: {spellSlots: {1: {current: 2, max: 2}}, pactSlots: {current: 2, max: 2, level: 3}}}, data => data.spellcasting.pactSlots.current, 0, 1],
		["pact_slot.restore", {amount: 1}, {spellcasting: {spellSlots: {1: {current: 2, max: 2}}, pactSlots: {current: 0, max: 2, level: 3}}}, data => data.spellcasting.pactSlots.current, 2, 1],
		["hit_dice.spend", {die: "d8", amount: 1}, {hitDice: {d8: {current: 3, max: 3}}}, data => data.hitDice.d8.current, 1, 2],
		["hit_dice.restore", {die: "d8", amount: 1}, {hitDice: {d8: {current: 0, max: 3}}}, data => data.hitDice.d8.current, 3, 1],
		["death_save.set", {successes: 2, failures: 1}, {deathSaves: {successes: 1, failures: 2}}, data => [data.deathSaves.successes, data.deathSaves.failures], [2, 1], [2, 1]],
	])("rebases %s onto the local draft", (kind, args, localOverrides, fnRead, expectedAccepted, expectedLocal) => {
		const base = makeData();
		const local = makeData({name: "Unsaved local edit", ...localOverrides});
		const {repository, result, adopted} = deliver({base, local, kind, args});

		expect(result.status).toBe("applied");
		expect(repository._accepted.get("character-1").revision).toBe(2);
		expect(fnRead(repository._accepted.get("character-1").data)).toEqual(expectedAccepted);
		expect(adopted).not.toBeNull();
		expect(adopted.name).toBe("Unsaved local edit");
		expect(fnRead(adopted)).toEqual(expectedLocal);
		expect(repository.getSaveBlock("character-1")).toBeNull();
	});

	it("never heals the local draft when hit dice are spent", () => {
		const local = makeData({hp: {current: 1, max: 20, temp: 0}, name: "Unsaved"});
		const {result, adopted} = deliver({base: makeData(), local, kind: "hit_dice.spend", args: {die: "d8", amount: 2}});
		expect(result.status).toBe("applied");
		expect(adopted.hp).toEqual({current: 1, max: 20, temp: 0});
	});

	it.each([
		["resource.spend", {binding: {kind: "feature_use", id: "res-1"}, amount: 2}, {resources: [{id: "res-1", name: "Ki", current: 1, max: 4, featureId: "feat-ki"}], features: [{id: "feat-ki", name: "Ki", uses: {current: 1, max: 4}}]}],
		["pact_slot.spend", {amount: 1}, {spellcasting: {spellSlots: {1: {current: 2, max: 2}}, pactSlots: {current: 0, max: 2, level: 3}}}],
		["hit_dice.spend", {die: "d8", amount: 2}, {hitDice: {d8: {current: 1, max: 3}}}],
		["exhaustion.adjust", {delta: 1}, {exhaustion: "two"}],
		["resource.restore", {binding: {kind: "feature_use", id: "res-1"}, amount: 1}, {resources: []}],
	])("falls back to canonical recovery when %s cannot apply to the local draft", (kind, args, localOverrides) => {
		const base = makeData();
		const local = makeData({name: "Unsaved", ...localOverrides});
		const {repository, result, adopted} = deliver({base, local, kind, args});

		expect(result.status).toBe("blocked");
		expect(adopted).toBeNull();
		expect(repository._accepted.get("character-1").revision).toBe(1);
		expect(repository.getSaveBlock("character-1")).toMatchObject({reason: "operation_live_conflict", code: "OPERATION_LIVE_CONFLICT"});
		expect(repository.getOperationConflictRecovery("character-1")).toMatchObject({
			kind: "operation_live_conflict",
			operationLegKey: "counter-operation-1/target",
			local: {name: "Unsaved"},
			serverDocument: {revision: 2},
		});
	});
});

describe("protocol-7 Sheet delivery of an unknown future version-2 kind", () => {
	const makeUnknownEvent = () => ({
		id: "unknown-event-1",
		campaignId: "campaign-1",
		sequence: 20,
		type: "character.operation.applied",
		aggregateType: "character",
		aggregateId: "character-1",
		aggregateRevision: 2,
		payload: {
			operation: makeOperation("concentration.set", {value: true}, "unknown-operation-1"),
			resultingCharacterRevision: 2,
		},
	});

	it("is dropped for a non-owner reader and rewritten to the owner-only fail-closed sentinel for the owner", () => {
		expect(getCharacterOperationRouting(makeUnknownEvent())).toBeNull();
		expect(getCharacterOperationRouting(makeUnknownEvent(), {isOwnerWriteContext: false})).toBeNull();
		const routed = getCharacterOperationRouting(makeUnknownEvent(), {isOwnerWriteContext: true});
		expect(routed).toMatchObject({
			characterId: "character-1",
			leg: "target",
			operationLegKey: "unknown-operation-1/target",
			isOwnerOnlyFallback: true,
			status: "applied",
		});
		expect(routed.payload.operation).toEqual({
			operationId: "unknown-operation-1",
			kind: "__unsupported_semantic_operation__",
			targetCharacterId: "character-1",
			arguments: {},
		});
		expect(validateDeliveredOperation(routed.payload.operation)).toEqual({error: {code: "OPERATION_INVALID", message: "Unsupported semantic operation."}});
		expect(validateDeliveredOperation(makeUnknownEvent().payload.operation)).toEqual({error: {code: "OPERATION_INVALID", message: "Unsupported semantic operation."}});
	});

	it("fails closed for the owner: no write to either track, no resync, saving paused", () => {
		const base = makeData();
		const local = makeData({name: "Unsaved", exhaustion: 1});
		const repository = makeRepository(base);
		const routed = getCharacterOperationRouting(makeUnknownEvent(), {isOwnerWriteContext: true});
		let adopted = null;
		const result = repository.applyRealtimeOperation({
			characterId: routed.characterId,
			leg: routed.leg,
			operationId: routed.operationId,
			operationLegKey: routed.operationLegKey,
			operation: routed.payload.operation,
			resultingCharacterRevision: routed.payload.resultingCharacterRevision,
			eventId: "unknown-event-1",
			sequence: 20,
			liveData: local,
			fnAdoptLive: next => { adopted = next; },
		});

		expect(result).toMatchObject({status: "rejected", error: {code: "OPERATION_INVALID", message: "Unsupported semantic operation."}});
		expect(adopted).toBeNull();
		expect(repository._accepted.get("character-1")).toMatchObject({revision: 1, data: base});
		expect(repository.hasPendingResync?.("character-1") ?? false).toBe(false);
		expect(repository.getOperationConflictRecovery("character-1")).toBeNull();
		expect(repository.getSaveBlock("character-1")).toMatchObject({reason: "rejected", code: "OPERATION_INVALID", message: "Unsupported semantic operation."});
	});
});
