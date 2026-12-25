/** @jest-environment jsdom */
import {jest} from "@jest/globals";
import "../../js/parser.js";
import "../../js/utils.js";
import "../../js/render.js";
import "../../js/render-dice.js";
import "../../js/utils-ui.js";
import {EncounterWorkspaceState, getEncounterEffectiveMonster, getEncounterInitiativeTotal, getEncounterSharedGroup} from "../../js/encounterworkspace/encounterworkspace-state.js";
import {createEncounterEngine} from "../../js/encounterworkspace/encounterworkspace-engine.js";
import {getEncounterGroupsV8, withEncounterCustomGroup, withEncounterGroupStack, withEncounterGroupTurnMode} from "../../js/encounterworkspace/encounterworkspace-groups-v8.js";
import {EncounterCockpit} from "../../js/encounterworkspace/cockpit/cockpit.js";
import {EncounterCockpitRail} from "../../js/encounterworkspace/cockpit/rail.js";
import {getCockpitTurnRecharges} from "../../js/encounterworkspace/cockpit/topbar-model.js";
import {installFlowGroups} from "../../js/encounterworkspace/cockpit/features/flow-groups.js";
import {pGetCockpitState} from "./helpers/encounter-cockpit-fixtures.js";

const settle = async () => { for (let i = 0; i < 15; i++) await Promise.resolve(); };
const make = async ({count = 6, mode = "subgroups", size = 2, pSave} = {}) => {
	let state = await pGetCockpitState({count, party: true});
	state = EncounterWorkspaceState.withInitiativeResults(state, state.instances.map(it => ({id: it.id, total: it.kind === "party" ? 20 : 14})));
	state = withEncounterCustomGroup(state, {name: "Goblins", ids: state.instances.filter(it => it.kind !== "party").map(it => it.id)});
	state = withEncounterGroupTurnMode(state, {name: "Goblins", mode, size});
	state = withEncounterGroupStack(state, {name: "Goblins", isStacked: true});
	state = EncounterWorkspaceState.withTurn(state, "start");
	document.body.innerHTML = "<div id='root'><div id='rail'></div><div id='layer'></div></div>";
	globalThis.CSS ||= {escape: value => `${value}`};
	const shell = new EncounterCockpit({root: document.querySelector("#root")});
	shell._engine = createEncounterEngine({state, pSave});
	shell.toast = jest.fn();
	shell._view = jest.fn(id => { shell._ui.viewedId = id; });
	shell._scrollRowIntoView = jest.fn();
	shell._dock = {tab: "hp"};
	shell._keyHandlers = {};
	shell._ele = {rail: document.querySelector("#rail"), layer: document.querySelector("#layer")};
	const ctx = () => {
		const current = shell._engine.getState();
		return {
			state: current,
			ui: shell._ui,
			labels: shell._getLabels(),
			orderIds: shell._getOrderIds(current),
			isTurn: id => shell._isTurn(current, id),
			initiativeOf: it => getEncounterInitiativeTotal(current, it),
			quickActions: [],
			groupChips: [],
			rosterGroups: getEncounterGroupsV8(current),
			getDerived: () => ({}),
			getEffective: getEncounterEffectiveMonster,
			effectItems: () => [],
			conditionCatalog: [],
			railHead: shell._ext.railHead,
			railTop: shell._ext.railTop,
			rowDecorators: shell._ext.rowDecorators,
			isMac: false,
		};
	};
	shell._getCtx = ctx;
	shell._rail = new EncounterCockpitRail({root: shell._ele.rail,
		hover: {bindCreature: () => {}},
		isMac: false,
		callbacks: {
			onRollInitiative: ids => shell._pRollInitiative(ids),
			onJumpToTurn: id => shell._pJumpToTurn(id),
			onView: id => shell._view(id),
			onSelect: () => {},
		}});
	shell._render = () => shell._rail.render(ctx());
	shell._engine.subscribe(() => shell._render());
	shell._render();
	return shell;
};
const current = shell => shell._engine.getState();

afterEach(() => { jest.restoreAllMocks(); localStorage.clear(); });

describe("Round 74 actual cockpit initiative callbacks", () => {
	it("renders one row per band in canonical tie order and exposes batch roll count", async () => {
		const shell = await make();
		const entries = EncounterWorkspaceState.getInitiativeOrder(current(shell));
		expect(document.querySelectorAll("[data-ewc-stack]")).toHaveLength(3);
		expect([...document.querySelectorAll("[data-ewc-entry]")].map(it => it.dataset.ewcEntry)).toEqual(entries.slice(1).map(it => it.id));
		expect(document.querySelector("[data-ewc-fk='rail-roll']").textContent).toBe("Re-roll all (4 turns)");
		shell._rail.dispose();
	});

	it("shows a singleton last band as its own labelled turn with roll and jump controls", async () => {
		const shell = await make({count: 5});
		const rows = [...document.querySelectorAll("[data-ewc-stack]")];
		expect(rows).toHaveLength(3);
		expect(rows[2].textContent).toContain("Band 3");
		expect(rows[2].querySelector("[data-ewc-stack-roll]")).not.toBeNull();
		expect(rows[2].querySelector("[data-ewc-stack-jump]")).not.toBeNull();
		shell._rail.dispose();
	});

	it("Jump callback saves the band turn, not just viewing, and does not tick resources or round", async () => {
		const shell = await make();
		const before = JSON.parse(JSON.stringify(current(shell)));
		const changed = jest.fn();
		shell.getApi().onTurnChanged(changed);
		const button = [...document.querySelectorAll("[data-ewc-stack-jump]")][1];
		button.click();
		await settle();
		expect(current(shell).turn).toEqual({round: 1, activeId: before.groups[1].id});
		expect(current(shell).instances).toEqual(before.instances);
		expect(current(shell).battlefield).toEqual(before.battlefield);
		expect(changed).toHaveBeenCalledWith(expect.objectContaining({kind: "jump", activeInstanceId: "encounter-3"}));
		await shell._engine.pUndo();
		expect(current(shell).turn).toEqual(before.turn);
		await shell._engine.pRedo();
		expect(current(shell).turn.activeId).toBe(before.groups[1].id);
		shell._rail.dispose();
	});

	it("failed jump save leaves active turn and undo untouched", async () => {
		const shell = await make({pSave: async () => { throw new Error("disk full"); }});
		const before = current(shell);
		document.querySelector("[data-ewc-stack-jump]").click();
		await settle();
		expect(current(shell)).toBe(before);
		expect(shell._engine.canUndo()).toBe(false);
		expect(shell._view).not.toHaveBeenCalled();
		expect(shell.toast).toHaveBeenCalledWith(expect.stringContaining("disk full"), {kind: "error"});
		shell._rail.dispose();
	});

	it("batch callback rolls each selected band once and keeps party/original totals", async () => {
		const shell = await make();
		shell._ui.selectedIds = ["encounter-1", "encounter-2", "encounter-3", "encounter-4"];
		shell._render();
		const die = jest.spyOn(Renderer.dice, "pRoll2").mockResolvedValueOnce(19).mockResolvedValueOnce(11);
		document.querySelector("[data-ewc-fk='rail-roll']").click();
		await settle();
		expect(die).toHaveBeenCalledTimes(2);
		expect(current(shell).groups.map(it => it.initiative)).toEqual([19, 11, 14]);
		expect(current(shell).instances.map(it => it.initiative)).toEqual([14, 14, 14, 14, 14, 14, 20]);
		await shell._engine.pUndo();
		expect(current(shell).groups.map(it => it.initiative)).toEqual([14, 14, 14]);
		shell._rail.dispose();
	});

	it("cancelled roll preserves that band while valid results save once", async () => {
		const shell = await make();
		jest.spyOn(Renderer.dice, "pRoll2").mockResolvedValueOnce(null).mockResolvedValueOnce(16);
		await shell._pRollInitiative(["encounter-1", "encounter-3"]);
		expect(current(shell).groups.map(it => it.initiative)).toEqual([14, 16, 14]);
		expect(shell.toast).toHaveBeenCalledWith(expect.stringContaining("cancelled"), {isUndo: true});
		shell._rail.dispose();
	});

	it("rejects a batch whose captured state changed during dice rolling", async () => {
		const shell = await make();
		let finish;
		const rolled = new Promise(resolve => { finish = resolve; });
		jest.spyOn(Renderer.dice, "pRoll2").mockReturnValue(rolled);
		const pending = shell._pRollInitiative(["encounter-1"]);
		await settle();
		await shell._engine.pCommit("changed initiative", draft => EncounterWorkspaceState.withInitiative(draft, {id: "encounter-1", total: 8}));
		finish(19);
		await pending;
		expect(current(shell).groups[0].initiative).toBe(8);
		expect(shell.toast).toHaveBeenCalledWith(expect.stringContaining("encounter changed"), {kind: "error"});
		shell._rail.dispose();
	});

	it("rejects stale batch results queued behind an in-flight save", async () => {
		let release;
		const saved = new Promise(resolve => { release = resolve; });
		let calls = 0;
		const shell = await make({pSave: async () => { if (++calls === 1) await saved; }});
		const first = shell._engine.pCommit("changed", draft => EncounterWorkspaceState.withInitiative(draft, {id: "encounter-1", total: 8}));
		await settle();
		jest.spyOn(Renderer.dice, "pRoll2").mockResolvedValue(19);
		const batch = shell._pRollInitiative(["encounter-1"]);
		await settle();
		release();
		await first;
		await batch;
		expect(current(shell).groups[0].initiative).toBe(8);
		expect(shell._engine.getUndoLabel()).toBe("changed");
		expect(shell.toast).toHaveBeenCalledWith(expect.stringContaining("changed before saving"), {kind: "error"});
		shell._rail.dispose();
	});

	it("failed batch save preserves totals, round and undo history", async () => {
		const shell = await make({pSave: async () => { throw new Error("disk full"); }});
		const before = current(shell);
		jest.spyOn(Renderer.dice, "pRoll2").mockResolvedValue(19);
		await shell._pRollInitiative(["encounter-1"]);
		expect(current(shell)).toBe(before);
		expect(shell._engine.canUndo()).toBe(false);
		expect(shell.toast).toHaveBeenCalledWith(expect.stringContaining("disk full"), {kind: "error"});
		shell._rail.dispose();
	});

	it("actual group mode controls apply six bands of five and preserve the round", async () => {
		const shell = await make({count: 30, mode: "shared"});
		installFlowGroups(shell.getApi());
		document.querySelector("[data-ewc-fk^='sturns-']").click();
		const select = document.querySelector("[data-ewc-flow='group-turn-mode']");
		select.value = "subgroups";
		select.dispatchEvent(new Event("change"));
		const size = document.querySelector("[data-ewc-flow='group-subgroup-size']");
		size.value = "5";
		size.dispatchEvent(new Event("input"));
		expect(document.querySelector("[data-ewc-flow='group-turn-preview']").textContent).toContain("6 turns");
		document.querySelector("[data-ewc-flow='group-turn-apply']").click();
		await settle();
		expect(current(shell).groups).toHaveLength(6);
		expect(current(shell).turn.round).toBe(1);
		shell._rail.dispose();
	});

	it("mode controls explain ambiguous mid-combat initiative without saving or hiding member turns", async () => {
		const shell = await make({count: 3, mode: "individual"});
		installFlowGroups(shell.getApi());
		await settle();
		await shell._engine.pCommit("Different totals", draft => EncounterWorkspaceState.withInitiativeResults(draft, [
			{id: "encounter-1", total: 10}, {id: "encounter-2", total: 12}, {id: "encounter-3", total: 14},
		]));
		const before = current(shell);
		document.querySelector("[data-ewc-fk^='sturns-']").click();
		const select = document.querySelector("[data-ewc-flow='group-turn-mode']");
		select.value = "shared";
		select.dispatchEvent(new Event("change"));
		document.querySelector("[data-ewc-flow='group-turn-apply']").click();
		await settle();
		expect(current(shell)).toBe(before);
		expect(EncounterWorkspaceState.getInitiativeOrder(current(shell))).toHaveLength(4);
		expect(shell._engine.getUndoLabel()).toBe("Different totals");
		expect(shell.toast).toHaveBeenCalledWith(expect.stringContaining("shared initiative before sharing"), {kind: "error"});
		expect(document.querySelector("[data-ewc-flow='group-dialog']")).not.toBeNull();
		shell._rail.dispose();
	});

	it("rejects unrolled jump destinations and does not create undo for the current turn", async () => {
		const shell = await make();
		await shell._pJumpToTurn("pc-1");
		expect(shell._engine.canUndo()).toBe(false);
		await shell._engine.pCommit("unset", draft => EncounterWorkspaceState.withInitiative(draft, {id: "encounter-1", total: null}));
		const before = current(shell);
		await shell._pJumpToTurn("encounter-1");
		expect(current(shell)).toBe(before);
		expect(shell.toast).toHaveBeenCalledWith(expect.stringContaining("Choose a creature with initiative"), {kind: "error"});
		shell._rail.dispose();
	});

	it("recharge reads only incoming band members and can consume an eligibility predicate", async () => {
		const shell = await make();
		let state = current(shell);
		state = EncounterWorkspaceState.withTurn(state, {type: "jump", id: "encounter-3"});
		state = {...state, instances: state.instances.map(it => ({...it, resources: {...it.resources, recharges: [{id: "breath", name: "Breath", min: 5, ready: false}]}}))};
		expect(getCockpitTurnRecharges(state).map(it => it.id)).toEqual(["encounter-3", "encounter-4"]);
		expect(getCockpitTurnRecharges(state, {isEligible: it => it.id === "encounter-4"}).map(it => it.id)).toEqual(["encounter-4"]);
		expect(getEncounterSharedGroup(state, "encounter-3").id).toBe(state.turn.activeId);
		shell._rail.dispose();
	});
});
