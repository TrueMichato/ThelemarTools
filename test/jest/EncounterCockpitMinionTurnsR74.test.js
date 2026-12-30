/** @jest-environment jsdom */
import {jest} from "@jest/globals";
import {deserialize, serialize} from "node:v8";
import "../../js/parser.js";
import "../../js/utils.js";
import "../../js/render.js";
import "../../js/render-dice.js";
import "../../js/utils-ui.js";
import {EncounterWorkspaceState, getEncounterEffectiveMonster, getEncounterInitiativeTotal} from "../../js/encounterworkspace/encounterworkspace-state.js";
import {createEncounterEngine} from "../../js/encounterworkspace/encounterworkspace-engine.js";
import {getEncounterGroupsV8, withEncounterCustomGroup, withEncounterGroupTurnMode} from "../../js/encounterworkspace/encounterworkspace-groups-v8.js";
import {getEncounterIsDefeated, withEncounterPartyMembers} from "../../js/encounterworkspace/encounterworkspace-party.js";
import {withEncounterBattlefieldEntry} from "../../js/encounterworkspace/encounterworkspace-battlefield.js";
import {EncounterCockpit} from "../../js/encounterworkspace/cockpit/cockpit.js";
import {EncounterCockpitRail} from "../../js/encounterworkspace/cockpit/rail.js";
import {EncounterCockpitStatblock} from "../../js/encounterworkspace/cockpit/statblock.js";
import {getCockpitStackSummary} from "../../js/encounterworkspace/cockpit/roster-model.js";
import {getCockpitDifficulty, getCockpitFoeIds, getCockpitTurnRecharges} from "../../js/encounterworkspace/cockpit/topbar-model.js";
import {byId, pGetCockpitState} from "./encounter-cockpit-fixtures.js";

globalThis.structuredClone ||= value => deserialize(serialize(value));

const ruling = {kind: "actAtZeroUntilOwnTurnEnd", traitName: "Delayed defeat"};
const make = async ({count = 3, party = true, pending = true, monster = "Goblin", field = false, concentration = false, defeatedLast = false, pSave} = {}) => {
	let state = await pGetCockpitState([[monster, count]]);
	expect(state.omissions).toEqual([]);
	const ids = state.instances.map(it => it.id);
	state.instances.forEach(instance => {
		instance.monster = {...instance.monster, type: {type: "humanoid", tags: ["minion"]}};
		instance.hp = {current: pending ? 0 : 6, max: 6, temp: 0};
		instance.minionRuling = pending ? {...ruling} : null;
	});
	if (concentration) {
		state.instances[0].resources.concentration = {active: true, label: "Bless"};
		state.instances[0].conditions = ["prone"];
		state.instances[0].conditionDetails = {prone: {rounds: null, source: "Other effect"}};
	}
	if (defeatedLast) state.instances.at(-1).defeated = true;
	state = EncounterWorkspaceState.validate(state);
	if (party) ({state} = withEncounterPartyMembers(state, {members: [{name: "Hero", hpMax: 10}], fnUid: () => "p1"}));
	state = EncounterWorkspaceState.withInitiativeResults(state, state.instances.map(it => ({id: it.id, total: it.kind === "party" ? 20 : 14})));
	state = withEncounterCustomGroup(state, {name: "Minions", ids});
	state = withEncounterGroupTurnMode(state, {name: "Minions", mode: count > 2 ? "subgroups" : "shared", size: 2});
	state = EncounterWorkspaceState.withTurn(state, "start");
	if (field) {
		({state} = withEncounterBattlefieldEntry(state, {rule: "fog", rounds: 2, casterId: ids.at(-1)}));
		({state} = withEncounterBattlefieldEntry(state, {rule: "darkness", rounds: 2}));
	}
	document.body.innerHTML = "<div id='root'><div id='rail'></div><div id='head'></div><div id='body'></div></div>";
	globalThis.CSS ||= {escape: value => `${value}`};
	const shell = new EncounterCockpit({root: document.querySelector("#root")});
	shell._engine = createEncounterEngine({state, pSave});
	shell.toast = jest.fn();
	shell._view = jest.fn(id => { shell._ui.viewedId = id; });
	shell._scrollRowIntoView = jest.fn();
	shell._render = jest.fn();
	return shell;
};
const current = shell => shell._engine.getState();

afterEach(() => { jest.restoreAllMocks(); localStorage.clear(); });

describe("Round 74 minion and canonical turn integration", () => {
	it("Jump preserves rulings; Next consumes only the outgoing band in one saved outcome with undo", async () => {
		const pSave = jest.fn(async () => {});
		const shell = await make({field: true, concentration: true, pSave});
		await shell._pJumpToTurn("c1");
		const before = current(shell);
		expect(before.instances.filter(it => it.minionRuling)).toHaveLength(3);
		expect(before.battlefield.map(it => it.rounds)).toEqual([2, 2]);
		await shell._pNextTurn();
		const after = current(shell);
		expect(after.turn).toEqual({round: 1, activeId: after.groups[1].id});
		expect(byId(after, "c1")).toMatchObject({defeated: true, minionRuling: null, hp: {current: 0}, resources: {concentration: {active: false}}});
		expect(byId(after, "c2")).toMatchObject({defeated: true, minionRuling: null});
		expect(byId(after, "c3")).toMatchObject({defeated: false, minionRuling: ruling});
		expect(byId(after, "c1").conditions).toContain("prone");
		expect(after.battlefield.map(it => it.rounds)).toEqual([1, 2]);
		expect(pSave).toHaveBeenCalledTimes(2);
		expect(shell.toast).toHaveBeenCalledWith(expect.stringMatching(/source.trait/i), expect.objectContaining({isUndo: true}));
		await shell._engine.pUndo();
		expect(current(shell).instances).toEqual(before.instances);
		expect(current(shell).battlefield).toEqual(before.battlefield);
		await shell._engine.pRedo();
		expect(current(shell).instances).toEqual(after.instances);
	});

	it("expires a solo shared entry's delay on a new round without rolling its now-ineligible recharge", async () => {
		let before;
		const shell = await make({count: 1,
			party: false,
			monster: "Young Red Dragon",
			pSave: async () => {
				expect(byId(before, "c1").minionRuling).toEqual(ruling);
			}});
		before = current(shell);
		const breath = byId(current(shell), "c1").resources.recharges[0];
		await shell._engine.pCommit("Spend breath", draft => EncounterWorkspaceState.withRechargeReady(draft, {id: "c1", rechargeId: breath.id, ready: false}));
		before = current(shell);
		shell._wsSettings.autoRollRecharge = true;
		const die = jest.spyOn(Renderer.dice, "pRoll2").mockResolvedValue(6);
		await shell._pNextTurn();
		expect(current(shell).turn.round).toBe(2);
		expect(byId(current(shell), "c1")).toMatchObject({defeated: true, minionRuling: null});
		expect(byId(current(shell), "c1").resources.recharges[0].ready).toBe(false);
		expect(die).not.toHaveBeenCalled();
	});

	it("ticks member-caster and round-wide entries once on a same-entry new-round boundary, but not Prev", async () => {
		const shell = await make({count: 2, party: false, pending: false, field: true});
		const entryId = current(shell).turn.activeId;
		await shell._pNextTurn();
		expect(current(shell).turn).toEqual({round: 2, activeId: entryId});
		expect(current(shell).battlefield.map(it => it.rounds)).toEqual([1, 1]);
		await shell._pPrevTurn();
		expect(current(shell).turn).toEqual({round: 1, activeId: entryId});
		expect(current(shell).battlefield.map(it => it.rounds)).toEqual([1, 1]);
	});

	it("publishes neither consumed rulings nor source cues when turn persistence fails", async () => {
		const shell = await make({pSave: async () => { throw new Error("disk full"); }});
		const state = current(shell);
		shell._engine = createEncounterEngine({state: EncounterWorkspaceState.withTurn(state, "next"), pSave: async () => { throw new Error("disk full"); }});
		const before = current(shell);
		await shell._pNextTurn();
		expect(current(shell)).toBe(before);
		expect(current(shell).instances.filter(it => it.minionRuling)).toHaveLength(3);
		expect(shell._engine.canUndo()).toBe(false);
		expect(shell.toast).toHaveBeenCalledWith(expect.stringContaining("disk full"), {kind: "error"});
		expect(shell.toast.mock.calls.some(([, opts]) => opts?.isUndo)).toBe(false);
	});

	it("rejects a Next request queued behind another save without consuming any ruling", async () => {
		let release;
		let entered;
		const gate = new Promise(resolve => { release = resolve; });
		const saving = new Promise(resolve => { entered = resolve; });
		const pSave = jest.fn(async () => { entered(); await gate; });
		const shell = await make({pSave});
		const before = current(shell);
		const rename = shell._engine.pCommit("Rename hero", draft => {
			byId(draft, "p1").label = "Updated hero";
			return draft;
		});
		await saving;
		const advance = shell._pNextTurn();
		release();
		await Promise.all([rename, advance]);
		expect(pSave).toHaveBeenCalledTimes(1);
		expect(current(shell).turn).toEqual(before.turn);
		expect(current(shell).instances.filter(it => it.minionRuling)).toHaveLength(3);
		expect(byId(current(shell), "p1").label).toBe("Updated hero");
		expect(shell.toast).toHaveBeenCalledWith(expect.stringContaining("changed before advancing"), {kind: "error"});
	});

	it("keeps pending minions in foe/recharge counts and renders their delay rather than Down or Revive", async () => {
		const shell = await make({count: 2, monster: "Young Red Dragon", defeatedLast: true});
		await shell._pJumpToTurn("c1");
		await shell._engine.pCommit("Spend breath", draft => {
			const breath = byId(draft, "c1").resources.recharges[0];
			return EncounterWorkspaceState.withRechargeReady(draft, {id: "c1", rechargeId: breath.id, ready: false});
		});
		const state = current(shell);
		const instance = byId(state, "c1");
		expect(getEncounterIsDefeated(instance)).toBe(false);
		expect(getEncounterIsDefeated({...instance, minionRuling: null})).toBe(true);
		expect(getCockpitFoeIds(state)).toEqual(["c1"]);
		expect(getCockpitDifficulty(state)).toMatchObject({remainingCount: 1});
		expect(getCockpitTurnRecharges(state).map(it => it.id)).toEqual(["c1"]);
		const summary = getCockpitStackSummary(state.instances.filter(it => it.kind !== "party"));
		expect(summary.minis.map(it => it.cls)).toEqual(["is-bloodied", "is-down"]);

		const ctx = {
			state,
			ui: shell._ui,
			labels: shell._getLabels(),
			activeInstanceId: "c1",
			orderIds: shell._getOrderIds(state),
			isTurn: id => shell._isTurn(state, id),
			initiativeOf: it => getEncounterInitiativeTotal(state, it),
			getDerived: () => ({}),
			getEffective: getEncounterEffectiveMonster,
			effectItems: () => [],
			conditionCatalog: [],
			quickActions: [],
			groupChips: [],
			rosterGroups: getEncounterGroupsV8(state),
			railHead: [],
			railTop: [],
			rowDecorators: [],
			isMac: false,
		};
		const hover = {bindCreature: () => {}, bindCondition: node => node};
		const stage = new EncounterCockpitStatblock({head: document.querySelector("#head"), body: document.querySelector("#body"), hover, callbacks: {}});
		document.querySelector("#head").replaceChildren(...stage._getHead(instance, ctx));
		expect(document.querySelector("#head").textContent).toContain("Delayed");
		expect(document.querySelector("[data-ewc-fk='vh-revive']")).toBeNull();
		const rail = new EncounterCockpitRail({root: document.querySelector("#rail"), hover, callbacks: {}, isMac: false});
		rail.render(ctx);
		expect(document.querySelector("[data-ewc-id='c1']").textContent).toContain("Delayed");
		expect(document.querySelector("[data-ewc-id='c1']").classList.contains("is-down")).toBe(false);
		rail.dispose();
	});
});
