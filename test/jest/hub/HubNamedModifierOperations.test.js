import vm from "node:vm";
import {jest} from "@jest/globals";
import "../charactersheet/setup.js";
import "../../../js/charactersheet/charactersheet-state.js";
import {
	applySemanticOperationWithResult,
	normalizeSemanticOperation,
} from "../../../js/hub/hub-semantic-operations.js";
import {getCharacterOperationRouting} from "../../../js/hub/hub-character-operation-events.js";
import {createCoverage, planAppliedOperation, RECONCILE_STATUS, TRACK_DECISION} from "../../../js/hub/hub-character-operation-reconciler.js";
import {getDerivedStats} from "../../../server/src/character-derived-stats.js";
import {computePeerProfile, getDefaultProjectionPolicy} from "../../../server/src/character-projection.js";
import {createDetachedCarryBasis} from "../../../js/hub/hub-carry-authority.js";
import {HubHttpCharacterRepository} from "../../../js/hub/hub-http-character-repository.js";
import {applyJsonPatch} from "../../../js/hub/hub-json-patch.js";

const CharacterSheetState = globalThis.CharacterSheetState;
const TARGET_ID = "character-named-modifier-target";

function makeState (data = null) {
	const state = new CharacterSheetState();
	state.setAbilityBase("int", 14);
	if (data) state.loadFromJson(JSON.stringify(data));
	return state;
}

function apply (data, operation) {
	return applySemanticOperationWithResult({data, operation});
}

describe("Hub named modifier operations", () => {
	it("adds, updates, and removes a manual modifier through the real Sheet calculation and preserves conditional opt-in", () => {
		const initialState = makeState();
		initialState.addNamedModifier({
			id: "legacy-conditional-ac",
			name: "Legacy shield ward",
			type: "ac",
			value: 1,
			enabled: true,
			conditional: "while wielding a shield",
		});
		const baseline = initialState.getSkillModWithAbility("arcana", "int");
		let data = initialState.toJson();

		data = apply(data, {
			operationId: "modifier-add-1",
			targetCharacterId: TARGET_ID,
			kind: "named_modifier.add",
			version: 2,
			arguments: {modifier: {name: "Study charm", type: "skill:arcana", value: 2, enabled: true}},
		}).data;
		let state = makeState(data);
		expect(state.getSkillModWithAbility("arcana", "int")).toBe(baseline + 2);
		expect(data.namedModifiers).toContainEqual(expect.objectContaining({
			id: "legacy-conditional-ac",
			type: "ac",
			value: 1,
			enabled: true,
			conditional: "while wielding a shield",
		}));

		data = apply(data, {
			operationId: "modifier-update-1",
			targetCharacterId: TARGET_ID,
			kind: "named_modifier.update",
			version: 2,
			arguments: {modifierId: "modifier-add-1", updates: {value: 4}},
		}).data;
		state = makeState(data);
		expect(state.getSkillModWithAbility("arcana", "int")).toBe(baseline + 4);
		expect(data.namedModifiers).toContainEqual(expect.objectContaining({id: "legacy-conditional-ac", type: "ac"}));

		data = apply(data, {
			operationId: "modifier-add-conditional",
			targetCharacterId: TARGET_ID,
			kind: "named_modifier.add",
			version: 2,
			arguments: {
				modifier: {
					name: "Situational insight",
					type: "skill:arcana",
					value: 3,
					conditional: "while examining a magical inscription",
				},
			},
		}).data;
		state = makeState(data);
		expect(state.getSkillModWithAbility("arcana", "int")).toBe(baseline + 4);
		const offered = state.aggregateModifiers("skill:arcana").conditionalsAvailable
			.find(modifier => modifier.name === "Situational insight");
		expect(offered).toMatchObject({conditional: "while examining a magical inscription", bonus: 3});
		expect(state.aggregateModifiers("skill:arcana", {
			appliedConditionalIds: new Set([offered.id]),
		}).bonus).toBe(7);

		data = apply(data, {
			operationId: "modifier-remove-1",
			targetCharacterId: TARGET_ID,
			kind: "named_modifier.remove",
			version: 2,
			arguments: {modifierId: "modifier-add-1"},
		}).data;
		state = makeState(data);
		expect(state.getSkillModWithAbility("arcana", "int")).toBe(baseline);
		expect(state.aggregateModifiers("skill:arcana").conditionalsAvailable).toHaveLength(1);

		data = apply(data, {
			operationId: "modifier-remove-conditional",
			targetCharacterId: TARGET_ID,
			kind: "named_modifier.remove",
			version: 2,
			arguments: {modifierId: "modifier-add-conditional"},
		}).data;
		expect(makeState(data).getSkillModWithAbility("arcana", "int")).toBe(baseline);
		expect(data.namedModifiers).toContainEqual(expect.objectContaining({id: "legacy-conditional-ac", type: "ac"}));
	});

	it("materializes canonical JSON arrays from another realm before applying a real Sheet modifier", () => {
		const initialState = makeState();
		initialState.addClass({name: "Fighter", source: "PHB", level: 1});
		const baseline = initialState.getSkillModWithAbility("arcana", "int");
		const initialData = initialState.toJson();
		const foreignData = vm.runInNewContext("JSON.parse(input)", {input: JSON.stringify(initialData)});
		expect(foreignData.classes).not.toBeInstanceOf(Array);

		const result = apply(foreignData, {
			operationId: "modifier-cross-realm",
			targetCharacterId: TARGET_ID,
			kind: "named_modifier.add",
			version: 2,
			arguments: {modifier: {name: "Cross-realm ward", type: "skill:arcana", value: 2}},
		});
		const state = makeState(result.data);

		expect(state.getTotalLevel()).toBe(1);
		expect(state.getSkillModWithAbility("arcana", "int")).toBe(baseline + 2);
		expect(result.data.classes).toEqual(initialData.classes);
		expect(result.data.hp).toEqual(initialData.hp);
		expect(result.data.name).toBe(initialData.name);
	});

	it("rejects unsupported modifier grammar and never edits feature-backed modifiers", () => {
		expect(() => normalizeSemanticOperation({
			operationId: "modifier-add-2",
			targetCharacterId: TARGET_ID,
			kind: "named_modifier.add",
			version: 1,
			arguments: {modifier: {name: "Bad", type: "damage:fire", value: 1}},
		})).toThrow(expect.objectContaining({code: "OPERATION_VERSION_UNSUPPORTED"}));
		expect(() => normalizeSemanticOperation({
			operationId: "modifier-add-3",
			targetCharacterId: TARGET_ID,
			kind: "named_modifier.add",
			version: 2,
			arguments: {modifier: {name: "Bad", type: "not-a-consumer", value: 1}},
		})).toThrow(expect.objectContaining({code: "OPERATION_INVALID"}));
		for (const type of ["hp:max", "attack:spell", "damage:fire"]) {
			expect(() => normalizeSemanticOperation({
				operationId: `modifier-add-type-${type}`,
				targetCharacterId: TARGET_ID,
				kind: "named_modifier.add",
				version: 2,
				arguments: {modifier: {name: "Real Sheet type outside the v2 allowlist", type, value: 1}},
			})).toThrow(expect.objectContaining({code: "OPERATION_INVALID"}));
		}
		expect(() => normalizeSemanticOperation({
			operationId: "modifier-add-4",
			targetCharacterId: TARGET_ID,
			kind: "named_modifier.add",
			version: 2,
			arguments: {modifier: {name: "Bad", type: "ac", value: 1, sourceFeatureId: "feature-1"}},
		})).toThrow(expect.objectContaining({code: "OPERATION_INVALID"}));

		const data = {
			namedModifiers: [{
				id: "feature-modifier",
				name: "Feature grant",
				type: "ac",
				value: 1,
				sourceFeatureId: "feature-1",
			}],
		};
		expect(() => apply(data, {
			operationId: "modifier-update-2",
			targetCharacterId: TARGET_ID,
			kind: "named_modifier.update",
			version: 2,
			arguments: {modifierId: "feature-modifier", updates: {value: 2}},
		})).toThrow(expect.objectContaining({code: "OPERATION_MODIFIER_FORBIDDEN"}));
		expect(data.namedModifiers[0].value).toBe(1);
	});

	it("canonicalizes bare bonus dice before the v2 storage contract and preserves counted dice", () => {
		const normalize = bonusDie => normalizeSemanticOperation({
			operationId: "modifier-die-canonicalization",
			targetCharacterId: TARGET_ID,
			kind: "named_modifier.add",
			version: 2,
			arguments: {modifier: {name: "Guidance", type: "skill:arcana", value: 0, bonusDie}},
		}).arguments.modifier.bonusDie;
		expect(normalize("d4")).toBe("1d4");
		expect(normalize("2d6")).toBe("2d6");
		expect(() => normalize("d3")).toThrow(expect.objectContaining({code: "OPERATION_INVALID"}));
	});

	it("preserves valid legacy IDs exactly and rejects whitespace or control characters that could retarget them", () => {
		const invalidIds = [
			" legacy-id",
			"legacy-id ",
			...Array.from({length: 32}, (_, code) => `legacy${String.fromCharCode(code)}id`),
			`legacy${String.fromCharCode(127)}id`,
		];
		for (const modifierId of invalidIds) {
			expect(() => normalizeSemanticOperation({
				operationId: "modifier-unsafe-id",
				targetCharacterId: TARGET_ID,
				kind: "named_modifier.remove",
				version: 2,
				arguments: {modifierId},
			})).toThrow(expect.objectContaining({code: "OPERATION_INVALID"}));
		}
		for (const modifierId of ["legacy id", "legacy!id", "legacy~id"]) {
			expect(normalizeSemanticOperation({
				operationId: "modifier-safe-id",
				targetCharacterId: TARGET_ID,
				kind: "named_modifier.remove",
				version: 2,
				arguments: {modifierId},
			}).arguments.modifierId).toBe(modifierId);
		}
		const modifierId = "legacy<id";
		const normalized = normalizeSemanticOperation({
			operationId: "modifier-remove-legacy-id",
			targetCharacterId: TARGET_ID,
			kind: "named_modifier.remove",
			version: 2,
			arguments: {modifierId},
		});
		expect(normalized.arguments.modifierId).toBe(modifierId);
		const state = makeState();
		state.addNamedModifier({id: modifierId, name: "Imported", type: "ac", value: 1});
		const removed = apply(state.toJson(), normalized);
		expect(removed.data.namedModifiers).toEqual([]);
	});

	it("projects real Sheet senses while invalidating carry until the owner materializes a fresh summary", () => {
		const initial = makeState();
		initial.setAbilityBase("str", 12);
		initial.setSense("darkvision", 30);
		const baseCapacity = initial.getCarryingCapacity();
		const initialData = initial.toJson();
		const sensedData = apply(initialData, {
			operationId: "modifier-darkvision",
			targetCharacterId: TARGET_ID,
			kind: "named_modifier.add",
			version: 2,
			arguments: {modifier: {name: "Darkvision", type: "sense:darkvision", value: 30}},
		}).data;
		const carriedData = apply(sensedData, {
			operationId: "modifier-carry-capacity",
			targetCharacterId: TARGET_ID,
			kind: "named_modifier.add",
			version: 2,
			arguments: {modifier: {name: "Might", type: "carryCapacity", value: 25}},
		}).data;
		const derived = getDerivedStats({
			characterData: carriedData,
			abilityKeys: ["str", "dex", "con", "int", "wis", "cha"],
			skillKeys: [],
		});
		expect(derived.senses.darkvision).toBe(60);
		expect(makeState(carriedData).getCarryingCapacity()).toBe(baseCapacity + 25);
		expect(carriedData.carry).toBeUndefined();

		const peer = computePeerProfile({
			character: {
				id: TARGET_ID,
				ownerAccountId: "owner",
				campaignId: "campaign",
				revision: 2,
				projectionRevision: 1,
				projectionPolicy: getDefaultProjectionPolicy(),
				data: carriedData,
			},
			expectedBasis: createDetachedCarryBasis(),
		});
		expect(peer.data.senses).toContainEqual({name: "darkvision", range: 60});
		expect(peer.data.carrySummary).toBeUndefined();
	});

	it("preserves fractional HP through the real projection derivation", () => {
		const initial = makeState();
		initial._data.hp = {current: 7.5, max: 12.5, temp: 0};
		const data = initial.toJson();
		const derived = getDerivedStats({
			characterData: data,
			abilityKeys: ["str", "dex", "con", "int", "wis", "cha"],
			skillKeys: [],
		});
		expect(derived.hp).toEqual({current: 7.5, effectiveMax: 12.5});
		const peer = computePeerProfile({
			character: {
				id: TARGET_ID,
				ownerAccountId: "owner",
				campaignId: "campaign",
				revision: 1,
				projectionRevision: 1,
				projectionPolicy: getDefaultProjectionPolicy(),
				data,
			},
		});
		expect(peer.data.hp.current).toBe(7.5);
		expect(peer.data.hp.effectiveMax).toBe(12.5);
	});

	it("admits the live HP consumer and rejects unsupported target/field combinations", () => {
		const initial = makeState();
		initial.addClass({name: "Fighter", source: "PHB", level: 1});
		const initialMaxHp = initial.getMaxHp();
		expect(initialMaxHp).toBeGreaterThan(1);
		let data = apply(initial.toJson(), {
			operationId: "modifier-hp-add",
			targetCharacterId: TARGET_ID,
			kind: "named_modifier.add",
			version: 2,
			arguments: {modifier: {name: "Vitality", type: "hp", value: 5}},
		}).data;
		const updated = makeState(data);
		expect(updated.getMaxHp()).toBe(initialMaxHp + 5);
		expect(data.hp).toMatchObject({max: initialMaxHp + 5, effectiveMax: initialMaxHp + 5});

		data = apply(data, {
			operationId: "modifier-hp-heal",
			targetCharacterId: TARGET_ID,
			kind: "hp.heal",
			version: 1,
			arguments: {amount: initialMaxHp + 10},
		}).data;
		expect(data.hp).toMatchObject({current: initialMaxHp + 5, max: initialMaxHp + 5, effectiveMax: initialMaxHp + 5});

		data = apply(data, {
			operationId: "modifier-hp-update",
			targetCharacterId: TARGET_ID,
			kind: "named_modifier.update",
			version: 2,
			arguments: {modifierId: "modifier-hp-add", updates: {value: 8}},
		}).data;
		expect(makeState(data).getMaxHp()).toBe(initialMaxHp + 8);
		expect(data.hp.effectiveMax).toBe(initialMaxHp + 8);

		data = apply(data, {
			operationId: "modifier-hp-remove",
			targetCharacterId: TARGET_ID,
			kind: "named_modifier.remove",
			version: 2,
			arguments: {modifierId: "modifier-hp-add"},
		}).data;
		const removed = makeState(data);
		expect(removed.getMaxHp()).toBe(initialMaxHp);
		expect(removed.getHp().current).toBe(initialMaxHp);
		expect(data.hp.effectiveMax).toBe(initialMaxHp);

		const speedState = makeState();
		speedState.setSpeed("walk", 30);
		const speedData = apply(speedState.toJson(), {
			operationId: "modifier-walk-speed",
			targetCharacterId: TARGET_ID,
			kind: "named_modifier.add",
			version: 2,
			arguments: {modifier: {name: "Fleet", type: "speed:walk", value: 5}},
		}).data;
		expect(makeState(speedData).getWalkSpeed()).toBe(35);
		expect(() => apply(speedState.toJson(), {
			operationId: "modifier-unavailable-fly-speed",
			targetCharacterId: TARGET_ID,
			kind: "named_modifier.add",
			version: 2,
			arguments: {modifier: {name: "Unusable flight", type: "speed:fly", value: 5}},
		})).toThrow(expect.objectContaining({code: "OPERATION_INVALID"}));
		speedState.setSpeed("fly", 30);
		const flyData = apply(speedState.toJson(), {
			operationId: "modifier-existing-fly-speed",
			targetCharacterId: TARGET_ID,
			kind: "named_modifier.add",
			version: 2,
			arguments: {modifier: {name: "Faster flight", type: "speed:fly", value: 5}},
		}).data;
		expect(makeState(flyData).getSpeedByType("fly")).toBe(35);

		expect(() => normalizeSemanticOperation({
			operationId: "modifier-invalid-hp-alias",
			targetCharacterId: TARGET_ID,
			kind: "named_modifier.add",
			version: 2,
			arguments: {modifier: {name: "Wrong HP target", type: "hp:max", value: 5}},
		})).toThrow(expect.objectContaining({code: "OPERATION_INVALID"}));
		expect(() => normalizeSemanticOperation({
			operationId: "modifier-invalid-attack-target",
			targetCharacterId: TARGET_ID,
			kind: "named_modifier.add",
			version: 2,
			arguments: {modifier: {name: "Unused target", type: "attack:spell", value: 1}},
		})).toThrow(expect.objectContaining({code: "OPERATION_INVALID"}));
		expect(() => normalizeSemanticOperation({
			operationId: "modifier-invalid-damage-scaling",
			targetCharacterId: TARGET_ID,
			kind: "named_modifier.add",
			version: 2,
			arguments: {modifier: {name: "Unconsumed scaling", type: "damage", value: 1, perLevel: true}},
		})).toThrow(expect.objectContaining({code: "OPERATION_INVALID"}));
		expect(() => normalizeSemanticOperation({
			operationId: "modifier-invalid-damage-condition",
			targetCharacterId: TARGET_ID,
			kind: "named_modifier.add",
			version: 2,
			arguments: {modifier: {name: "Unconsumed condition", type: "damage", value: 1, conditional: "while raging"}},
		})).toThrow(expect.objectContaining({code: "OPERATION_INVALID"}));
		expect(() => normalizeSemanticOperation({
			operationId: "modifier-invalid-attack-subtype-roll-field",
			targetCharacterId: TARGET_ID,
			kind: "named_modifier.add",
			version: 2,
			arguments: {
				modifier: {name: "Unconsumed subtype advantage", type: "attack:melee", value: 0, advantage: true},
			},
		})).toThrow(expect.objectContaining({code: "OPERATION_INVALID"}));
		expect(() => normalizeSemanticOperation({
			operationId: "modifier-invalid-ability-scaling",
			targetCharacterId: TARGET_ID,
			kind: "named_modifier.add",
			version: 2,
			arguments: {modifier: {name: "Wrong scaling target", type: "ac", value: 1, abilityMod: "str"}},
		})).toThrow(expect.objectContaining({code: "OPERATION_INVALID"}));
		for (const type of ["ac", "hp", "speed:walk", "damage", "spellDc", "proficiencyBonus", "carryCapacity", "ability:str"]) {
			expect(() => normalizeSemanticOperation({
				operationId: `modifier-invalid-conditional-${type.replaceAll(":", "-")}`,
				targetCharacterId: TARGET_ID,
				kind: "named_modifier.add",
				version: 2,
				arguments: {
					modifier: {name: "Unsupported static conditional", type, value: 1, conditional: "while focused"},
				},
			})).toThrow(expect.objectContaining({code: "OPERATION_INVALID"}));
		}
		const attackState = makeState();
		const attackData = apply(attackState.toJson(), {
			operationId: "modifier-attack-half-proficiency",
			targetCharacterId: TARGET_ID,
			kind: "named_modifier.add",
			version: 2,
			arguments: {modifier: {name: "Weapon training", type: "attack:melee", value: 0, halfProficiency: true}},
		}).data;
		expect(makeState(attackData).getAttackModifierContributions({isMelee: true})).toContainEqual({
			name: "Weapon training",
			value: Math.floor(attackState.getProficiencyBonus() / 2),
		});

		const existingDamageModifier = apply(makeState().toJson(), {
			operationId: "modifier-damage-add",
			targetCharacterId: TARGET_ID,
			kind: "named_modifier.add",
			version: 2,
			arguments: {modifier: {name: "Flat damage", type: "damage", value: 1}},
		}).data;
		expect(() => apply(existingDamageModifier, {
			operationId: "modifier-damage-invalid-update",
			targetCharacterId: TARGET_ID,
			kind: "named_modifier.update",
			version: 2,
			arguments: {modifierId: "modifier-damage-add", updates: {perLevel: true}},
		})).toThrow(expect.objectContaining({code: "OPERATION_INVALID"}));

		expect(() => normalizeSemanticOperation({
			operationId: "modifier-valid-skill-condition",
			targetCharacterId: TARGET_ID,
			kind: "named_modifier.add",
			version: 2,
			arguments: {
				modifier: {name: "Situational skill", type: "skill:all", value: 1, conditional: "while focused"},
			},
		})).not.toThrow();
	});

	it("routes version-2 modifier events through the shared owner-sheet operation contract", () => {
		const routed = getCharacterOperationRouting({
			type: "character.operation.applied",
			aggregateType: "character",
			aggregateId: TARGET_ID,
			aggregateRevision: 3,
			payload: {
				operation: {
					operationId: "modifier-add-event",
					targetCharacterId: TARGET_ID,
					kind: "named_modifier.add",
					version: 2,
					arguments: {modifier: {id: "modifier-add-event", name: "Ward", type: "ac", value: 1}},
				},
				resultingCharacterRevision: 3,
			},
		});
		expect(routed).toMatchObject({
			characterId: TARGET_ID,
			leg: "target",
			operationId: "modifier-add-event",
			payload: {operation: {kind: "named_modifier.add", version: 2}},
		});
	});

	it("stages a modifier across accepted, latest-submitted, live, and durable owner tracks", () => {
		const data = makeState().toJson();
		const tracks = Object.fromEntries(["accepted", "latestSubmitted", "live", "durable"].map(name => [
			name,
			{data, coverage: createCoverage({revision: 2})},
		]));
		const plan = planAppliedOperation({
			tracks,
			resultingCharacterRevision: 3,
			operation: {
				operationId: "modifier-add-tracks",
				targetCharacterId: TARGET_ID,
				kind: "named_modifier.add",
				version: 2,
				arguments: {modifier: {name: "Track ward", type: "ac", value: 1}},
			},
		});

		expect(plan.status).toBe(RECONCILE_STATUS.APPLIED);
		expect(plan.decisions).toEqual({
			accepted: TRACK_DECISION.APPLY,
			latestSubmitted: TRACK_DECISION.APPLY,
			live: TRACK_DECISION.APPLY,
			durable: TRACK_DECISION.APPLY,
		});
		for (const track of Object.values(plan.staged)) {
			expect(track.namedModifiers).toContainEqual(expect.objectContaining({
				id: "modifier-add-tracks",
				name: "Track ward",
				type: "ac",
				value: 1,
			}));
		}
	});
	it("applies a later modifier update after the owner's save was rebased over the modifier's add", async () => {
		const operation = ({operationId, kind, args}) => ({operationId, targetCharacterId: TARGET_ID, kind, version: 2, arguments: args});
		const addOperation = operation({
			operationId: "modifier-add-before-rebase",
			kind: "named_modifier.add",
			args: {modifier: {name: "DM Arcana Aid", type: "skill:arcana", value: 2, enabled: true}},
		});
		const updateOperation = operation({
			operationId: "modifier-update-after-rebase",
			kind: "named_modifier.update",
			args: {modifierId: "modifier-add-before-rebase", updates: {value: 4, conditional: "while studying ancient magic"}},
		});
		const initialData = makeState().toJson();
		delete initialData.id;
		let canonical = {id: TARGET_ID, campaignId: "campaign-1", revision: 1, data: initialData};
		const commitOperation = op => {
			canonical = {...canonical, revision: canonical.revision + 1, data: apply(canonical.data, op).data};
		};
		const api = {
			pGetSession: jest.fn(async () => ({signedIn: true, account: {id: "account-1"}})),
			pGetCharacter: jest.fn(async () => structuredClone(canonical)),
			pAcquireCharacterLease: jest.fn(async () => ({epoch: 1})),
			pPatchCharacter: jest.fn(async ({baseRevision, patches}) => {
				if (baseRevision !== canonical.revision) throw Object.assign(new Error("stale"), {code: "REVISION_CONFLICT"});
				canonical = {...canonical, revision: canonical.revision + 1, data: applyJsonPatch(canonical.data, patches)};
				return {character: structuredClone(canonical)};
			}),
		};
		const sessionStorage = new Map();
		const previousSessionStorage = globalThis.sessionStorage;
		globalThis.sessionStorage = {
			getItem: key => (sessionStorage.has(key) ? sessionStorage.get(key) : null),
			setItem: (key, value) => sessionStorage.set(key, String(value)),
			removeItem: key => sessionStorage.delete(key),
		};
		let repository;
		try {
			repository = new HubHttpCharacterRepository({campaignId: "campaign-1", api});
		} finally {
			if (previousSessionStorage === undefined) delete globalThis.sessionStorage;
			else globalThis.sessionStorage = previousSessionStorage;
		}
		let live = await repository.pGet({characterId: TARGET_ID});
		delete live.id;
		const deliver = ({op, sequence}) => repository.applyRealtimeOperation({
			characterId: TARGET_ID,
			operation: op,
			resultingCharacterRevision: canonical.revision,
			eventId: `event-${op.operationId}`,
			sequence,
			liveData: structuredClone(live),
			fnAdoptLive: next => { live = next; },
		});

		// The DM's add commits while the owner's rename is still based on the pre-add revision.
		commitOperation(addOperation);
		const addRevision = canonical.revision;
		const saved = await repository.pUpsert({character: {...live, name: "Renamed while the DM acted", id: TARGET_ID}});
		expect(api.pPatchCharacter).toHaveBeenCalledTimes(2);
		live = {...saved};
		delete live.id;
		expect(live.namedModifiers).toContainEqual(expect.objectContaining({id: "modifier-add-before-rebase"}));

		const addResult = repository.applyRealtimeOperation({
			characterId: TARGET_ID,
			operation: addOperation,
			resultingCharacterRevision: addRevision,
			eventId: "event-add",
			sequence: 10,
			liveData: structuredClone(live),
			fnAdoptLive: next => { live = next; },
		});
		expect(["suppressed", "applied"]).toContain(addResult.status);

		commitOperation(updateOperation);
		const updateResult = deliver({op: updateOperation, sequence: 11});
		expect(updateResult).toMatchObject({status: "applied"});
		expect(repository.isSaveBlocked(TARGET_ID)).toBe(false);
		expect(live.namedModifiers).toEqual([
			expect.objectContaining({id: "modifier-add-before-rebase", value: 4, conditional: "while studying ancient magic"}),
		]);
		expect(makeState(live).getSkillModWithAbility("arcana", "int")).toBe(makeState(initialData).getSkillModWithAbility("arcana", "int"));
	});
});
