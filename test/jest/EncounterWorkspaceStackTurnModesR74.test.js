import "../../js/parser.js";
import "../../js/utils.js";
import {EncounterWorkspaceState, getEncounterTurnParticipants} from "../../js/encounterworkspace/encounterworkspace-state.js";
import {
	withEncounterAutoGroup,
	withEncounterCustomGroup,
	withEncounterGroupInitiative,
	withEncounterGroupRename,
	withEncounterGroupStack,
	withEncounterGroupTurnMode,
	withEncounterUngroup,
} from "../../js/encounterworkspace/encounterworkspace-groups-v8.js";
import {createEncounterEngine} from "../../js/encounterworkspace/encounterworkspace-engine.js";
import {getCockpitTurnSkip} from "../../js/encounterworkspace/cockpit/model.js";
import {pGetCockpitState} from "./helpers/encounter-cockpit-fixtures.js";

const make = async count => {
	let state = await pGetCockpitState({count, party: false});
	state = EncounterWorkspaceState.withInitiativeResults(state, state.instances.map(it => ({id: it.id, total: 14})));
	return withEncounterCustomGroup(state, {name: "Goblins", ids: state.instances.map(it => it.id)});
};
const order = state => EncounterWorkspaceState.getInitiativeOrder(state).map(it => it.id);
const mode = (state, value, size = 5) => withEncounterGroupTurnMode(state, {name: "Goblins", mode: value, size});

describe("Round 74 stack scheduling", () => {
	it("Stack defaults to one real turn, but later folding does not change mode", async () => {
		let state = withEncounterGroupStack(await make(3), {name: "Goblins", isStacked: true});
		expect(order(state)).toHaveLength(1);
		state = EncounterWorkspaceState.withTurn(state, "start");
		expect(getEncounterTurnParticipants(state, state.turn.activeId).memberIds).toHaveLength(3);
		expect(EncounterWorkspaceState.withTurn(state, "next").turn).toEqual({round: 2, activeId: state.turn.activeId});
		state = mode(state, "individual");
		expect(order(state)).toHaveLength(3);
		state = withEncounterGroupStack(state, {name: "Goblins", isStacked: false});
		state = withEncounterGroupStack(state, {name: "Goblins", isStacked: true});
		expect(order(state)).toHaveLength(3);
	});

	it.each([[30, 5, 6], [32, 5, 7], [3, 1, 3]])("schedules %i creatures in bands of %i as %i turns", async (count, size, turns) => {
		const original = await make(count);
		const shared = mode(original, "shared");
		expect(order(shared)).toHaveLength(1);
		let state = mode(shared, "subgroups", size);
		expect(order(state)).toHaveLength(turns);
		expect(state.groups.flatMap(it => it.memberIds)).toEqual(original.instances.map(it => it.id));
		state = EncounterWorkspaceState.withTurn(state, "start");
		for (const id of order(state).slice(1)) {
			state = EncounterWorkspaceState.withTurn(state, "next");
			expect(state.turn).toEqual({round: 1, activeId: id});
		}
		expect(EncounterWorkspaceState.withTurn(state, "next").turn.round).toBe(2);
		expect(EncounterWorkspaceState.validate(JSON.parse(JSON.stringify(state))).groups).toEqual(state.groups);
	});

	it("keeps every member field and original initiative on active mode switches", async () => {
		let state = await make(6);
		state = EncounterWorkspaceState.withInitiativeResults(state, state.instances.map((it, ix) => ({id: it.id, total: 10 + ix})));
		state = EncounterWorkspaceState.withHp(state, {id: "encounter-2", prop: "current", value: 2});
		state = EncounterWorkspaceState.withConditions(state, {condition: "poisoned", isAdd: true, targetIds: ["encounter-3"]});
		state = EncounterWorkspaceState.withTurn(state, "start");
		const original = structuredClone(state.instances);
		state = mode(state, "shared");
		expect(state.turn.round).toBe(1);
		expect(state.groups[0].initiative).toBe(15);
		state = withEncounterGroupInitiative(state, {name: "Goblins", total: 20});
		state = mode(state, "subgroups", 2);
		expect(state.turn.round).toBe(1);
		expect(getEncounterTurnParticipants(state, state.turn.activeId).memberIds).toContain("encounter-1");
		state = mode(state, "individual");
		expect(state.turn).toEqual({round: 1, activeId: "encounter-1"});
		const withoutTie = instances => instances.map(({tieOrder, ...instance}) => instance);
		expect(withoutTie(state.instances)).toEqual(withoutTie(original));
	});

	it("retains band IDs and survivors when adding, removing, renaming and reloading", async () => {
		let state = mode(await make(6), "subgroups", 5);
		const first = structuredClone(state.groups[0]);
		const lastId = state.groups[1].id;
		const added = (await pGetCockpitState({count: 1, party: false})).instances[0];
		state = EncounterWorkspaceState.validate({...state, instances: [...state.instances, {...added, id: "new", customGroup: null, initiative: 14}]});
		state = withEncounterAutoGroup(state, ["new"]).state;
		expect(state.groups[0]).toEqual(first);
		expect(state.groups[1]).toMatchObject({id: lastId, memberIds: ["encounter-6", "new"]});
		state = withEncounterUngroup(state, {ids: ["encounter-2"]});
		expect(state.groups[0]).toMatchObject({id: first.id, memberIds: ["encounter-1", "encounter-3", "encounter-4", "encounter-5"]});
		state = mode(state, "subgroups", 5);
		expect(state.groups[0]).toMatchObject({id: first.id, memberIds: ["encounter-1", "encounter-3", "encounter-4", "encounter-5"]});
		state = withEncounterGroupRename(state, {from: "Goblins", to: "Ambushers"});
		expect(state.groups.map(it => it.id)).toEqual([first.id, lastId]);
		expect(getEncounterTurnParticipants(state, lastId).customGroupName).toBe("Ambushers");
		expect(EncounterWorkspaceState.validate(structuredClone(state)).groups).toEqual(state.groups);
	});

	it("rebuilds only on explicit size application and does not repack after defeat", async () => {
		let state = mode(await make(6), "subgroups", 5);
		const bands = structuredClone(state.groups);
		state = EncounterWorkspaceState.withHp(state, {id: "encounter-1", prop: "current", value: 0});
		expect(state.groups).toEqual(bands);
		state = mode(state, "subgroups", 2);
		expect(state.groups.map(it => it.memberIds.length)).toEqual([2, 2, 2]);
	});

	it("moves a band member to another scheduled parent without duplicate turn IDs", async () => {
		let state = mode(await make(6), "subgroups", 3);
		state = withEncounterCustomGroup(state, {name: "Scouts", ids: ["encounter-6"]});
		state = withEncounterGroupTurnMode(state, {name: "Scouts", mode: "shared"});
		state = withEncounterCustomGroup(state, {name: "Scouts", ids: ["encounter-1"]});
		expect(new Set(state.groups.map(it => it.id)).size).toBe(state.groups.length);
		expect(state.groups.flatMap(it => it.memberIds).sort()).toEqual(state.instances.map(it => it.id).sort());
		state = withEncounterGroupRename(state, {from: "Scouts", to: "Goblins"});
		expect(state.groups.map(it => it.memberIds.length)).toEqual([2, 2, 2]);
		expect(new Set(state.groups.flatMap(it => it.memberIds)).size).toBe(6);
	});

	it("ungroups the active band atomically and retains the current round", async () => {
		let state = mode(await make(6), "subgroups", 3);
		state = EncounterWorkspaceState.withTurn(state, "start");
		state = EncounterWorkspaceState.withTurn(state, "next");
		state = withEncounterUngroup(state, {ids: state.groups[1].memberIds});
		expect(state.turn).toEqual({round: 1, activeId: "encounter-4"});
		expect(state.groups).toHaveLength(1);
		state = withEncounterUngroup(state, {ids: state.instances.map(it => it.id)});
		expect(state.groups).toEqual([]);
		expect(state.groupMeta).toEqual({});
		expect(state.turn).toEqual({round: 1, activeId: "encounter-4"});
	});

	it("rejects mixed and party shared scheduling without changing existing state", async () => {
		let initial = await pGetCockpitState({count: 2, party: true});
		initial = EncounterWorkspaceState.withInitiativeResults(initial, initial.instances.map(it => ({id: it.id, total: 14})));
		const state = withEncounterCustomGroup(initial, {ids: initial.instances.map(it => it.id), name: "Mixed"});
		expect(() => withEncounterGroupTurnMode(state, {name: "Mixed", mode: "shared"})).toThrow(/party members|different effective/);
		expect(order(withEncounterGroupStack(state, {name: "Mixed", isStacked: true}))).toHaveLength(3);
		expect(state.groups).toEqual([]);
	});

	it("rejects adding an incompatible creature to a configured shared stack", async () => {
		const original = mode(await make(3), "shared");
		const other = (await pGetCockpitState({count: 1, party: true})).instances.at(-1);
		const state = EncounterWorkspaceState.validate({...original, instances: [...original.instances, other]});
		expect(() => withEncounterCustomGroup(state, {name: "Goblins", ids: [other.id]})).toThrow(/can't share turns/);
		expect(state.groups).toEqual(original.groups);
		expect(state.instances.at(-1).customGroup).toBeNull();
	});

	it.each(["stack", "shared", "subgroups"])("rejects ambiguous mid-combat %s without dropping rolled members", async action => {
		let state = await pGetCockpitState({count: 3, party: true});
		state = withEncounterCustomGroup(state, {name: "Goblins", ids: ["encounter-1", "encounter-2", "encounter-3"]});
		state = EncounterWorkspaceState.withInitiativeResults(state, [
			{id: "pc-1", total: 20}, {id: "encounter-1", total: 10},
			{id: "encounter-2", total: 12}, {id: "encounter-3", total: 14},
		]);
		state = EncounterWorkspaceState.withTurn(state, "start");
		const engine = createEncounterEngine({state});
		const before = engine.getState();
		const apply = draft => action === "stack"
			? withEncounterGroupStack(draft, {name: "Goblins", isStacked: true})
			: withEncounterGroupTurnMode(draft, {name: "Goblins", mode: action, size: 2});
		await expect(engine.pCommit("Change turns", apply)).rejects.toThrow(/Set or roll.*initiative.*before sharing/);
		expect(engine.getState()).toBe(before);
		expect(engine.getState().turn).toEqual({round: 1, activeId: "pc-1"});
		expect(order(engine.getState())).toEqual(["pc-1", "encounter-3", "encounter-2", "encounter-1"]);
		expect(engine.canUndo()).toBe(false);
		const ready = withEncounterGroupInitiative(state, {name: "Goblins", total: 14});
		const accepted = apply(ready);
		expect(accepted.groups).toHaveLength(action === "subgroups" ? 2 : 1);
		expect(order(accepted)).toEqual(["pc-1", ...accepted.groups.map(it => it.id)]);
		expect(accepted.turn).toEqual({round: 1, activeId: "pc-1"});
	});

	it("keeps unrolled setup bands and legacy visual stacks explicit", async () => {
		let state = await pGetCockpitState({count: 3, party: false});
		state = withEncounterCustomGroup(state, {name: "Goblins", ids: state.instances.map(it => it.id)});
		const legacy = {...state, groupMeta: {Goblins: {stack: true}}};
		expect(withEncounterGroupStack(legacy, {name: "Goblins", isStacked: true}).groups).toEqual([]);
		state = withEncounterGroupStack(state, {name: "Goblins", isStacked: true});
		expect(state.groups[0].initiative).toBeNull();
		expect(order(state)).toEqual([]);
		state = withEncounterGroupInitiative(state, {name: "Goblins", total: 12});
		state = EncounterWorkspaceState.withTurn(state, "start");
		expect(() => mode(state, "individual")).toThrow(/Set initiative for the active member/);
		expect(state.turn.round).toBe(1);
	});

	it("returns independent participant snapshots and supports injected disposition", async () => {
		let state = mode(await make(2), "shared");
		state = EncounterWorkspaceState.withHp(state, {id: "encounter-1", prop: "current", value: 0});
		const result = getEncounterTurnParticipants(state, "encounter-1", {isEligible: it => !it.defeated || it.id === "encounter-1"});
		expect(result.eligibleMemberIds).toEqual(["encounter-1", "encounter-2"]);
		result.memberIds.pop();
		expect(state.groups[0].memberIds).toHaveLength(2);
		expect(getCockpitTurnSkip(state)(state.groups[0].id)).toBe(false);
	});

	it("commits mode changes atomically, including undo/redo and failed saves", async () => {
		const state = await make(6);
		let fail = false;
		const engine = createEncounterEngine({state, pSave: async next => { if (fail) throw new Error("disk full"); return next; }});
		await engine.pCommit("bands", draft => mode(draft, "subgroups", 2));
		const ids = order(engine.getState());
		await engine.pUndo();
		expect(order(engine.getState())).toHaveLength(6);
		await engine.pRedo();
		expect(order(engine.getState())).toEqual(ids);
		fail = true;
		const before = engine.getState();
		await expect(engine.pCommit("shared", draft => mode(draft, "shared"))).rejects.toThrow("disk full");
		expect(engine.getState()).toBe(before);
		expect(engine.getUndoLabel()).toBe("bands");
	});
});
