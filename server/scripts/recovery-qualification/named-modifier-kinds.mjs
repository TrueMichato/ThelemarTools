// Protocol-7 qualification kind table: one row per ADR 0023 version-2 operation kind. Each row's `write`
// runs on the candidate (M) side and drives that kind through the candidate's own HTTP surface; its `read`
// runs inside the fallback image (B) and verifies the fallback reads the resulting character state exactly
// as the candidate left it. Exact-command replay, history/detail visibility, privacy and the protocol-6
// fence are checked generically for every entry a writer records (see p7-workflows.mjs), so a row only
// owns its own arguments and final state.
//
// The declared kind list comes from the fallback source's SEMANTIC_MODIFIER_OPERATION_KINDS, and
// assertKindTableCovers (p7-contract.mjs) fails closed, before any Docker or database work, for a declared
// kind without a row here. Adding a kind is one row. The counter-pack kinds (hp.temp_set, inspiration.set,
// exhaustion.adjust, resource.spend/restore, pact_slot.spend/restore, hit_dice.spend/restore,
// death_save.set) are intentionally absent: their product API is not on this base, so a fallback that
// declares them cannot be qualified until a faithful row exists.
//
// Node built-ins only and side-effect free: this module is mounted read-only into the fallback image.
//
// write(ctx) context (candidate side):
//   ctx.pCreateTarget(label)                 -> character id; owner-owned, Fighter 1, hp {current: 5, max: 10}
//   ctx.pAction(label, targetId, kind, args) -> 201 response body of a DM version-2 action (recorded)
//   ctx.pReadData(targetId)                  -> character data as the DM reads it under protocol 7
//   ctx.privateNote(label)                   -> a unique note string peers must never observe
//   ctx.equal(id, actual, expected) / ctx.check(id, ok, detail)
// read(ctx, written) context (fallback side): ctx.pReadData, ctx.equal, ctx.check.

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
};
