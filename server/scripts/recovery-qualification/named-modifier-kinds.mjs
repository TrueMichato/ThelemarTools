// Protocol-7 qualification kind table: one row per ADR 0023 version-2 operation kind. Each row's `write`
// runs on the candidate (M) side and drives that kind through the candidate's own HTTP surface; its `read`
// runs inside the fallback image (B) and verifies the fallback reads the resulting character state exactly
// as the candidate left it. Exact-command replay, history/detail visibility, privacy and the protocol-6
// fence are checked generically for every entry a writer records (see p7-workflows.mjs), so a row only
// owns its own arguments and final state.
//
// The declared kind list comes from the fallback source's SEMANTIC_MODIFIER_OPERATION_KINDS, and
// assertKindTableCovers (p7-contract.mjs) fails closed, before any Docker or database work, for a declared
// kind without a row here. Adding a kind is one row.
//
// The ADR 0023 counter-pack kinds (hp.temp_set, inspiration.set, exhaustion.adjust, resource.spend/restore,
// pact_slot.spend/restore, hit_dice.spend/restore, death_save.set) are admitted only behind the
// production-dark typed-actions gate. Their rows carry `capability: DM_TYPED_ACTIONS_CAPABILITY`: the
// candidate writer runs with the gate lit (m-writer.mjs PROTOCOL_7_CANDIDATE_APP_FLAGS), while the
// fallback keeps its exact configuration. When the fallback does not advertise the capability, the generic
// replay and protocol-6 action checks expect the gate's stable 400 INVALID_REQUEST refusal (with no new
// events and unchanged state) instead of the original outcome. Each counter row seeds its own pools on the
// target, and its reader proves both the Sheet-visible counter values and every action's applied event
// detail as the fallback reads them.
//
// Node built-ins only and side-effect free: this module is mounted read-only into the fallback image.
//
// write(ctx) context (candidate side):
//   ctx.pCreateTarget(label, overrides = {}) -> character id; owner-owned, Fighter 1, hp {current: 5, max: 10};
//                                               `overrides` replaces whole top-level data fields
//   ctx.pAction(label, targetId, kind, args) -> 201 response body of a DM version-2 action (recorded):
//                                               {operation: {operationId, resultingCharacterRevision, changed?}, eventIds}
//   ctx.pReadData(targetId)                  -> character data as the DM reads it under protocol 7
//   ctx.privateNote(label)                   -> a unique note string peers must never observe
//   ctx.equal(id, actual, expected) / ctx.check(id, ok, detail)
// read(ctx, written) context (fallback side): ctx.pReadData, ctx.equal, ctx.check, and
//   ctx.getEvent(eventId)                    -> that campaign event as the DM replays it on the fallback, or null

const MECHANICS_VERSION = "hub-effect-mechanics-v1";
const DISEASE = Object.freeze({kind: "disease", ref: Object.freeze({name: "Filth Fever", source: "PHB"})});
const SPELLS = Object.freeze([
	Object.freeze({group: {kind: "spell", ref: {name: "Bless", source: "XPHB"}}}),
	Object.freeze({group: {kind: "spell", ref: {name: "Shield of Faith", source: "XPHB"}}}),
	Object.freeze({group: {kind: "spell", ref: {name: "Aid", source: "XPHB"}}, extra: {choice: {castLevel: 3}}}),
]);
const GROUPS = Object.freeze([{group: DISEASE}, ...SPELLS]);
const GROUP_KEYS = Object.freeze(GROUPS.map(({group}) => `${group.kind}:${group.ref.name}|${group.ref.source}`.toLowerCase()).sort());
const MARKER = "_hubNamedModifierProtocolVersion";
const OPERATION_APPLIED_EVENT = "character.operation.applied";

/** hub-capabilities.js HUB_CAPABILITY_DM_TYPED_ACTIONS; a literal because this module imports no product code. */
export const DM_TYPED_ACTIONS_CAPABILITY = "character.dm_typed_actions.v1";

/** The character state every row compares between the candidate and the fallback. */
export function getNamedModifierView (data) {
	return {
		marker: data?.[MARKER] ?? null,
		hp: {current: data?.hp?.current ?? null, max: data?.hp?.max ?? null, temp: data?.hp?.temp ?? null},
		conditions: (data?.conditions || []).map(condition => `${condition.name}|${condition.source}`).sort(),
		modifiers: (data?.namedModifiers || []).map(modifier => ({
			id: modifier.id,
			name: modifier.name ?? null,
			type: modifier.type,
			value: modifier.value ?? null,
			bonusDie: modifier.bonusDie ?? null,
			disadvantage: modifier.disadvantage === true,
			note: modifier.note ?? null,
			group: modifier.effectGroup?.key ?? null,
		})).sort((a, b) => String(a.id).localeCompare(String(b.id))),
	};
}

/** The Sheet-visible counter state every counter row compares between the candidate and the fallback. */
export function getCounterView (data) {
	const byId = (a, b) => String(a.id).localeCompare(String(b.id));
	const pactSlots = data?.spellcasting?.pactSlots;
	return {
		hp: {current: data?.hp?.current ?? null, max: data?.hp?.max ?? null, temp: data?.hp?.temp ?? null},
		inspiration: data?.inspiration ?? null,
		exhaustion: data?.exhaustion ?? null,
		deathSaves: data?.deathSaves ? {successes: data.deathSaves.successes ?? null, failures: data.deathSaves.failures ?? null} : null,
		hitDice: Object.fromEntries(Object.entries(data?.hitDice || {})
			.sort(([a], [b]) => a.localeCompare(b))
			.map(([die, pool]) => [die, {current: pool?.current ?? null, max: pool?.max ?? null}])),
		pactSlots: pactSlots ? {current: pactSlots.current ?? null, max: pactSlots.max ?? null, level: pactSlots.level ?? null} : null,
		resources: (data?.resources || []).map(resource => ({id: resource.id, current: resource.current ?? null, max: resource.max ?? null, featureId: resource.featureId ?? null})).sort(byId),
		featureUses: (data?.features || []).filter(feature => feature?.uses).map(feature => ({id: feature.id, current: feature.uses.current ?? null, max: feature.uses.max ?? null})).sort(byId),
		itemCharges: (data?.inventory || []).filter(entry => entry?.item?.charges != null).map(entry => ({id: entry.id, charges: entry.item.charges, chargesCurrent: entry.item.chargesCurrent ?? null})).sort(byId),
	};
}

const getGroupArguments = ({group, extra = {}}) => ({group, mechanicsVersion: MECHANICS_VERSION, ...extra});
const getModifier = (view, id) => view.modifiers.find(modifier => modifier.id === id) || null;

async function pWriteView (ctx, targetId, extra = {}) {
	return {targetId, ...extra, view: getNamedModifierView(await ctx.pReadData(targetId))};
}

async function pReadView (ctx, written) {
	const view = getNamedModifierView(await ctx.pReadData(written.targetId));
	ctx.equal("fallback-state", view, written.view);
	return view;
}

async function pAddModifier (ctx, label, targetId, modifier) {
	const added = await ctx.pAction(label, targetId, "named_modifier.add", {modifier});
	const modifierId = added?.operation?.operationId;
	ctx.check(`${label}:operation-id`, typeof modifierId === "string" && modifierId.length > 0);
	return modifierId;
}

async function pApplyGroups (ctx, label, targetId) {
	for (const entry of GROUPS) await ctx.pAction(`${label}:${entry.group.ref.name}`, targetId, "effect_group.apply", getGroupArguments(entry));
}

/* ------------------------------------------- Counter-pack rows ------------------------------------------ */

const FEATURE_USE = Object.freeze({kind: "feature_use", id: "p7-res-channel"});
const ITEM_CHARGE = Object.freeze({kind: "item_charge", id: "p7-inv-wand"});

/** Both resource bindings on one target: a feature-use pool with its feature mirror, and a charged item. */
function getResourceSeed ({uses, charges}) {
	return {
		resources: [{id: FEATURE_USE.id, name: "Second Wind", current: uses, max: 3, featureId: "p7-feat-second-wind"}],
		features: [{id: "p7-feat-second-wind", name: "Second Wind", source: "XPHB", uses: {current: uses, max: 3}}],
		inventory: [{id: ITEM_CHARGE.id, item: {name: "Wand of Magic Missiles", source: "DMG", charges: 7, chargesCurrent: charges}, quantity: 1}],
	};
}

function getResourceCounters ({uses, charges}) {
	return {
		resources: [{id: FEATURE_USE.id, current: uses, max: 3, featureId: "p7-feat-second-wind"}],
		featureUses: [{id: "p7-feat-second-wind", current: uses, max: 3}],
		itemCharges: [{id: ITEM_CHARGE.id, charges: 7, chargesCurrent: charges}],
	};
}

const pickKeys = (view, keys) => Object.fromEntries(keys.map(key => [key, view[key]]));

function getEventDetail (event) {
	return {
		type: event?.type ?? null,
		operationId: event?.payload?.operation?.operationId ?? null,
		kind: event?.payload?.operation?.kind ?? null,
		version: event?.payload?.operation?.version ?? null,
		targetCharacterId: event?.payload?.operation?.targetCharacterId ?? null,
		arguments: event?.payload?.operation?.arguments ?? null,
		resultingCharacterRevision: event?.payload?.resultingCharacterRevision ?? null,
		changed: event?.payload?.changed ?? true,
	};
}

/**
 * One counter row: seed the target's pools, apply `actions` ([label, kind, args]) in order and require the
 * Sheet-visible `expected` counters. The reader requires the fallback to read the same counters and every
 * action's applied event with its kind, arguments, resulting revision and no-op flag.
 */
function getCounterRow ({label, seed, actions, expected}) {
	return {
		capability: DM_TYPED_ACTIONS_CAPABILITY,
		async write (ctx) {
			const targetId = await ctx.pCreateTarget(label, seed);
			const events = [];
			for (const [actionLabel, kind, args] of actions) {
				const body = await ctx.pAction(actionLabel, targetId, kind, args);
				const operationId = body?.operation?.operationId ?? null;
				const eventId = body?.eventIds?.[0] ?? null;
				ctx.check(`${actionLabel}:event-id`, typeof eventId === "string" && eventId.length > 0);
				events.push({
					label: actionLabel,
					eventId,
					detail: {
						type: OPERATION_APPLIED_EVENT,
						operationId,
						kind,
						version: 2,
						targetCharacterId: targetId,
						arguments: args,
						resultingCharacterRevision: body?.operation?.resultingCharacterRevision ?? null,
						changed: body?.operation?.changed ?? true,
					},
				});
			}
			const counters = getCounterView(await ctx.pReadData(targetId));
			ctx.equal("candidate-counters", pickKeys(counters, Object.keys(expected)), expected);
			return {targetId, counters, expected, events};
		},
		async read (ctx, written) {
			const counters = getCounterView(await ctx.pReadData(written.targetId));
			ctx.equal("state:fallback-counters", counters, written.counters);
			ctx.equal("expected:fallback-counters", pickKeys(counters, Object.keys(written.expected)), written.expected);
			for (const event of written.events) ctx.equal(`${event.label}:fallback-event`, getEventDetail(ctx.getEvent(event.eventId)), event.detail);
		},
	};
}

const COUNTER_KIND_ROWS = {
	"hp.temp_set": getCounterRow({
		label: "hp-temp-set",
		seed: {hp: {current: 5, max: 10, temp: 8}},
		// The repeated set is a recorded no-op: its event carries changed: false.
		actions: [["set", "hp.temp_set", {amount: 4}], ["set-again", "hp.temp_set", {amount: 4}]],
		expected: {hp: {current: 5, max: 10, temp: 4}},
	}),
	"inspiration.set": getCounterRow({
		label: "inspiration-set",
		seed: {inspiration: false},
		actions: [["grant", "inspiration.set", {value: true}]],
		expected: {inspiration: true},
	}),
	"exhaustion.adjust": getCounterRow({
		label: "exhaustion-adjust",
		// Kept within 0..5 so it holds under every effective cap of the shared clamp (js/rules/rules-exhaustion.js).
		seed: {exhaustion: 1},
		actions: [["raise", "exhaustion.adjust", {delta: 1}]],
		expected: {exhaustion: 2},
	}),
	"resource.spend": getCounterRow({
		label: "resource-spend",
		seed: getResourceSeed({uses: 2, charges: 3}),
		actions: [
			["feature-use", "resource.spend", {binding: {...FEATURE_USE}, amount: 1}],
			["item-charge", "resource.spend", {binding: {...ITEM_CHARGE}, amount: 2}],
		],
		expected: getResourceCounters({uses: 1, charges: 1}),
	}),
	"resource.restore": getCounterRow({
		label: "resource-restore",
		seed: getResourceSeed({uses: 1, charges: 2}),
		actions: [
			["feature-use", "resource.restore", {binding: {...FEATURE_USE}, amount: 2}],
			["item-charge", "resource.restore", {binding: {...ITEM_CHARGE}, amount: 3}],
		],
		expected: getResourceCounters({uses: 3, charges: 5}),
	}),
	"pact_slot.spend": getCounterRow({
		label: "pact-slot-spend",
		seed: {classes: [{name: "Warlock", source: "XPHB", level: 1}], spellcasting: {pactSlots: {current: 1, max: 1, level: 1}}},
		actions: [["spend", "pact_slot.spend", {amount: 1}]],
		expected: {pactSlots: {current: 0, max: 1, level: 1}},
	}),
	"pact_slot.restore": getCounterRow({
		label: "pact-slot-restore",
		seed: {classes: [{name: "Warlock", source: "XPHB", level: 1}], spellcasting: {pactSlots: {current: 0, max: 1, level: 1}}},
		actions: [["restore", "pact_slot.restore", {amount: 1}]],
		expected: {pactSlots: {current: 1, max: 1, level: 1}},
	}),
	"hit_dice.spend": getCounterRow({
		label: "hit-dice-spend",
		seed: {hitDice: {d10: {current: 1, max: 1}}},
		actions: [["spend", "hit_dice.spend", {die: "d10", amount: 1}]],
		// A counter only: spending a hit die never heals.
		expected: {hitDice: {d10: {current: 0, max: 1}}, hp: {current: 5, max: 10, temp: 0}},
	}),
	"hit_dice.restore": getCounterRow({
		label: "hit-dice-restore",
		seed: {hitDice: {d10: {current: 0, max: 1}}},
		actions: [["restore", "hit_dice.restore", {die: "d10", amount: 1}]],
		expected: {hitDice: {d10: {current: 1, max: 1}}},
	}),
	"death_save.set": getCounterRow({
		label: "death-save-set",
		seed: {hp: {current: 0, max: 10, temp: 0}, deathSaves: {successes: 0, failures: 0}},
		actions: [["set", "death_save.set", {successes: 2, failures: 1}]],
		expected: {deathSaves: {successes: 2, failures: 1}},
	}),
};

export const NAMED_MODIFIER_KIND_TABLE = {
	"named_modifier.add": {
		async write (ctx) {
			const targetId = await ctx.pCreateTarget("named-modifier-add");
			const note = ctx.privateNote("named-modifier-add");
			const modifierId = await pAddModifier(ctx, "add", targetId, {name: "Qualification ward", type: "ac", value: 1, note});
			const written = await pWriteView(ctx, targetId, {modifierId});
			ctx.equal("candidate-modifier", getModifier(written.view, modifierId), {id: modifierId, name: "Qualification ward", type: "ac", value: 1, bonusDie: null, disadvantage: false, note, group: null});
			ctx.equal("candidate-marker", written.view.marker, 2);
			return written;
		},
		async read (ctx, written) {
			const view = await pReadView(ctx, written);
			ctx.check("fallback-modifier", getModifier(view, written.modifierId)?.value === 1);
			ctx.equal("fallback-marker", view.marker, 2);
		},
	},
	"named_modifier.update": {
		async write (ctx) {
			const targetId = await ctx.pCreateTarget("named-modifier-update");
			const note = ctx.privateNote("named-modifier-update");
			const modifierId = await pAddModifier(ctx, "update-seed", targetId, {name: "Qualification focus", type: "initiative", value: 1, note});
			await ctx.pAction("update", targetId, "named_modifier.update", {modifierId, updates: {value: 3}});
			const written = await pWriteView(ctx, targetId, {modifierId});
			ctx.equal("candidate-updated-value", getModifier(written.view, modifierId)?.value, 3);
			return written;
		},
		async read (ctx, written) {
			const view = await pReadView(ctx, written);
			ctx.equal("fallback-updated-value", getModifier(view, written.modifierId)?.value, 3);
		},
	},
	"named_modifier.remove": {
		async write (ctx) {
			const targetId = await ctx.pCreateTarget("named-modifier-remove");
			const note = ctx.privateNote("named-modifier-remove");
			const modifierId = await pAddModifier(ctx, "remove-seed", targetId, {name: "Qualification lapse", type: "speed:walk", value: 5, note});
			await ctx.pAction("remove", targetId, "named_modifier.remove", {modifierId});
			const written = await pWriteView(ctx, targetId, {modifierId});
			ctx.equal("candidate-removed", getModifier(written.view, modifierId), null);
			return written;
		},
		async read (ctx, written) {
			const view = await pReadView(ctx, written);
			ctx.equal("fallback-removed", getModifier(view, written.modifierId), null);
		},
	},
	"effect_group.apply": {
		async write (ctx) {
			const targetId = await ctx.pCreateTarget("effect-group-apply");
			await pApplyGroups(ctx, "apply", targetId);
			const written = await pWriteView(ctx, targetId);
			ctx.equal("candidate-groups", [...new Set(written.view.modifiers.map(modifier => modifier.group))].sort(), GROUP_KEYS);
			ctx.equal("candidate-disease-condition", written.view.conditions, ["Filth Fever|PHB"]);
			// Aid at spell level 3 raises the derived Fighter-1 maximum and current hit points by 10.
			ctx.equal("candidate-aid-hp", written.view.hp, {current: 15, max: 20, temp: 0});
			return written;
		},
		async read (ctx, written) {
			const view = await pReadView(ctx, written);
			ctx.equal("fallback-groups", [...new Set(view.modifiers.map(modifier => modifier.group))].sort(), GROUP_KEYS);
			ctx.equal("fallback-aid-hp", view.hp, {current: 15, max: 20, temp: 0});
		},
	},
	"effect_group.remove": {
		async write (ctx) {
			const targetId = await ctx.pCreateTarget("effect-group-remove");
			await pApplyGroups(ctx, "remove-seed", targetId);
			for (const entry of GROUPS) await ctx.pAction(`remove:${entry.group.ref.name}`, targetId, "effect_group.remove", getGroupArguments({group: entry.group}));
			const written = await pWriteView(ctx, targetId);
			ctx.equal("candidate-cleared", {modifiers: written.view.modifiers, conditions: written.view.conditions}, {modifiers: [], conditions: []});
			return written;
		},
		async read (ctx, written) {
			const view = await pReadView(ctx, written);
			ctx.equal("fallback-cleared", {modifiers: view.modifiers, conditions: view.conditions}, {modifiers: [], conditions: []});
		},
	},
	"hp.temp_grant": {
		async write (ctx) {
			const targetId = await ctx.pCreateTarget("hp-temp-grant");
			await ctx.pAction("grant", targetId, "hp.temp_grant", {amount: 8});
			const lower = await ctx.pAction("grant-lower", targetId, "hp.temp_grant", {amount: 3});
			ctx.equal("candidate-lower-grant-unchanged", lower?.operation?.changed, false);
			const written = await pWriteView(ctx, targetId);
			ctx.equal("candidate-temp", written.view.hp, {current: 5, max: 10, temp: 8});
			return written;
		},
		async read (ctx, written) {
			const view = await pReadView(ctx, written);
			ctx.equal("fallback-temp", view.hp.temp, 8);
		},
	},
	...COUNTER_KIND_ROWS,
};
