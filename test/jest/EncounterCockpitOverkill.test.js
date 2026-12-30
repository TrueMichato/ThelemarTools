/** @jest-environment jsdom */
import {jest} from "@jest/globals";
import fs from "node:fs";
import "../../js/parser.js";
import "../../js/utils.js";
import "../../js/render.js";
import "../../js/render-dice.js";
import "../../js/utils-ui.js";
import {EncounterWorkspaceState, cloneEncounterState} from "../../js/encounterworkspace/encounterworkspace-state.js";
import {createEncounterEngine} from "../../js/encounterworkspace/encounterworkspace-engine.js";
import {EncounterCockpit} from "../../js/encounterworkspace/cockpit/cockpit.js";
import {EncounterCockpitDock} from "../../js/encounterworkspace/cockpit/dock.js";
import {createCockpitOverkillTab} from "../../js/encounterworkspace/cockpit/features/act-overkill.js";
import {applyCockpitOverkillToDraft} from "../../js/encounterworkspace/cockpit/features/act-overkill-model.js";
import {applyEncounterEffect} from "../../js/encounterworkspace/encounterworkspace-fx.js";
import {BestiaryQuickActionsOperations} from "../../js/bestiary/bestiary-quick-actions-engine.js";

globalThis.CSS = {escape: value => String(value).replace(/[^\w-]/g, char => `\\${char.codePointAt(0).toString(16)} `)};
globalThis.VetoolsConfig = {get: () => "classic"};
const native = {name: "Goblin Lackey", source: "FleeMortals", hp: {special: "6"}, type: {type: "humanoid", tags: ["minion"]}};
const component = (amount, damageType = "slashing", source = "nonmagicalAttack") => ({amount, damageType, source});
const args = (amount = 13, extra = {}) => ({initialId: "m1",
	extraIds: ["m2", "m3", "m4"],
	weaponKind: "melee",
	range: 5,
	confirmedHit: true,
	opportunity: false,
	geometryConfirmed: true,
	components: [component(amount)],
	...extra});
const settle = async () => { for (let n = 0; n < 25; n++) await Promise.resolve(); };

async function setup (monster = native) {
	let n = 0;
	const state = await EncounterWorkspaceState.pFromSavedList({
		exportedSublist: {name: "Overkill", items: [{h: "lackey", c: 4}]},
		pResolveItem: async () => ({entity: monster}),
		fnUid: () => `m${++n}`,
	});
	const pSave = jest.fn(async next => next);
	const engine = createEncounterEngine({state, pSave});
	const root = document.createElement("main");
	document.body.append(root);
	const shell = new EncounterCockpit({root});
	shell._engine = engine;
	shell._ele = {layer: root};
	shell.toast = jest.fn();
	const api = shell.getApi();
	const labels = new Map(state.instances.map((it, ix) => [it.id, `Lackey ${ix + 1}`]));
	const getCtx = () => ({state: engine.getState(), labels, orderIds: [...labels.keys()], targetIds: ["m1"], conditions: [], conditionCatalog: [], ruleset: "phb"});
	Object.assign(api, {getCtx, hover: {bindCreature: () => {}}});
	return {state, engine, shell, api, root, pSave, getCtx};
}

function getBlocked (state, request) {
	try { applyCockpitOverkillToDraft(cloneEncounterState(state), request); } catch (error) { return error; }
	throw new Error("Expected overkill review to block.");
}
function confirmConventions (state, request) {
	const conventions = {...request.conventions};
	for (let n = 0; n < 5; n++) {
		try { return applyCockpitOverkillToDraft(cloneEncounterState(state), {...request, conventions}); } catch (error) {
			if (error.unresolved?.[0]?.kind !== "convention") throw error;
			conventions[error.unresolved[0].id] = error.unresolved[0].signature;
		}
	}
	throw new Error("Convention review did not finish.");
}
function openDialogMock () {
	HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
	HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); this.dispatchEvent(new Event("close")); };
}
function chooseRuling (root, kind = "standard") {
	const dialog = root.querySelector("[data-ewc-minion-review]");
	dialog.querySelector("[aria-label=\"Goblin Lackey: ruling\"]").value = kind;
	[...dialog.querySelectorAll("button")].find(it => it.textContent === "Apply ruling and damage").click();
}

afterEach(() => { document.body.replaceChildren(); jest.restoreAllMocks(); });

describe("Production weapon overkill", () => {
	it.each([
		[4, [0, 6, 6, 6], [4]], [6, [0, 6, 6, 6], [6]], [7, [0, 0, 6, 6], [7, 1]],
		[12, [0, 0, 6, 6], [12, 6]], [13, [0, 0, 0, 6], [13, 6, 1]],
	])("applies source threshold/remainder %i through the real controller in one save", async (amount, hp, damage) => {
		const {api, engine, pSave} = await setup();
		const hook = jest.fn();
		api.onDamageApplied(hook);
		const untouched = engine.getState().instances[3];
		const out = await api.actions.pOverkill(args(amount));
		expect(out.ok).toBe(true);
		expect(out.results.map(it => it.damage)).toEqual(damage);
		expect(engine.getState().instances.map(it => it.hp.current)).toEqual(hp);
		expect(engine.getState().instances[3]).toEqual(untouched);
		expect(pSave).toHaveBeenCalledTimes(1);
		expect(hook).toHaveBeenCalledTimes(1);
		expect(hook.mock.calls[0][0].results).toEqual(out.results);
		await engine.pUndo();
		expect(engine.getState().instances.map(it => it.hp.current)).toEqual([6, 6, 6, 6]);
		expect(engine.canUndo()).toBe(false);
		await engine.pRedo();
		expect(EncounterWorkspaceState.validate(JSON.parse(JSON.stringify(engine.getState()))).instances.map(it => it.hp.current)).toEqual(hp);
	});

	it("18 against HPmax5 consumes 5/5/3, not a truncated quotient", async () => {
		const {state} = await setup({...native, hp: {special: "5"}});
		const out = applyCockpitOverkillToDraft(state, args(18));
		expect(out.results.map(it => it.damage)).toEqual([18, 5, 5, 3]);
		expect(out.receipt.steps.map(it => it.carry)).toEqual([13, 8, 3, 0]);
	});

	it("reports unused excess rather than implying damage to an unselected extra", async () => {
		const {api, engine, pSave} = await setup();
		const out = await api.actions.pOverkill(args(13, {extraIds: []}));
		expect(out.ok).toBe(true);
		expect(out.receipt.unspentCarry).toBe(7);
		expect(out.receipt.steps[0].outgoing.map(it => it.amount)).toEqual([0]);
		expect(engine.getState().instances.map(it => it.hp.current)).toEqual([0, 6, 6, 6]);
		expect(pSave).toHaveBeenCalledTimes(1);
	});

	it("uses each member's HPmax, not current HP or temp HP; raw/adjusted defenses are not applied twice", async () => {
		const {state} = await setup({...native, resist: ["slashing"]});
		state.instances[0].hp = {current: 1, max: 6, temp: 20};
		state.instances[1].hp = {current: 1, max: 4, temp: 10};
		const blocked = getBlocked(state, args(26));
		expect(blocked.unresolved[0]).toMatchObject({kind: "convention", id: "m1"});
		const out = confirmConventions(state, args(26));
		expect(out.receipt.steps.map(it => [it.raw, it.adjusted, it.applied, it.hpMax, it.carry])).toEqual([[26, 13, 13, 6, 7], [7, 3, 3, 4, 0]]);
		expect(out.state.instances[0].hp).toEqual({current: 0, max: 6, temp: 7});
		expect(out.state.instances[1].hp).toEqual({current: 0, max: 4, temp: 7});
		expect(out.state.instances[2].hp.current).toBe(6);
	});

	it("requires explicit mixed allocation even with no defenses, then matches the mixed source example", async () => {
		const {state} = await setup();
		const request = args(0, {components: [component(8), component(11, "radiant", "magicalAttack")]});
		expect(getBlocked(state, request).unresolved[0]).toMatchObject({kind: "allocation", carry: 13});
		const allocations = {
			m1: {"slashing:nonmagicalAttack": 2, "radiant:magicalAttack": 11},
			m2: {"slashing:nonmagicalAttack": 1, "radiant:magicalAttack": 6},
			m3: {"slashing:nonmagicalAttack": 0, "radiant:magicalAttack": 1},
		};
		const out = confirmConventions(state, {...request, allocations});
		expect(out.results.map(it => it.damage)).toEqual([19, 6, 6, 1]);
		expect(() => confirmConventions(state, {...request, allocations: {m1: {"slashing:nonmagicalAttack": 13, "radiant:magicalAttack": 0}}})).toThrow(/bounded/);
	});

	it("requires a DM convention for defended initial carry even when the extras' conditional defense does not apply", async () => {
		const {api, engine, pSave} = await setup({...native, resist: [{resist: ["slashing"], cond: true, note: "while sheltered"}]});
		const request = args(26, {decisions: {m1: {"resist:0": true}, m2: {"resist:0": false}, m3: {"resist:0": false}}});
		const blocked = await api.actions.pOverkill(request);
		expect(blocked.ok).toBe(false);
		expect(blocked.unresolved[0]).toMatchObject({id: "m1", kind: "convention", step: {raw: 26, adjusted: 13, carry: 7}});
		expect(pSave).not.toHaveBeenCalled();
		expect(engine.getState().instances.map(it => it.hp.current)).toEqual([6, 6, 6, 6]);
		const out = await api.actions.pOverkill({...request, conventions: {m1: blocked.unresolved[0].signature}});
		expect(out.ok).toBe(true);
		expect(out.results.map(it => it.damage)).toEqual([13, 6, 1]);
		expect(pSave).toHaveBeenCalledTimes(1);
	});

	it("immune and resistance-floor-to-zero initial damage cannot create spill; qualifiers do not imply weapon eligibility", async () => {
		for (const monster of [{...native, immune: ["slashing"]}, {...native, resist: ["slashing"]}]) {
			const {state} = await setup(monster);
			const out = applyCockpitOverkillToDraft(state, args(1));
			expect(out.results.map(it => it.damage)).toEqual([0]);
			expect(out.state.instances.map(it => it.hp.current)).toEqual([6, 6, 6, 6]);
		}
		const {state} = await setup({...native, resist: [{resist: ["slashing"], note: "from nonmagical attacks", cond: true}]});
		expect(applyCockpitOverkillToDraft(state, args(13, {extraIds: [], components: [component(13, "slashing", "magicalAttack")]})).results[0].damage).toBe(13);
		expect(getBlocked(state, args(13, {weaponKind: "spell"})).message).toMatch(/weapon hit/);
	});

	it.each([
		{opportunity: true}, {confirmedHit: false}, {geometryConfirmed: false}, {range: 0}, {extraIds: ["m2", "m2"]},
	])("rejects an invalid attack declaration without persistence: %j", async patch => {
		const {api, engine, pSave} = await setup();
		const before = engine.getState();
		expect((await api.actions.pOverkill(args(13, patch))).ok).toBe(false);
		expect(engine.getState()).toBe(before);
		expect(pSave).not.toHaveBeenCalled();
	});

	it("rejects missing, mismatched, down, unknown and fractional targets; recognizes actual converted minions", async () => {
		const {state} = await setup();
		for (const patch of [
			{defeated: true}, {hp: {current: 0, max: 6, temp: 0}}, {hp: {current: null, max: null, temp: 0}},
			{hp: {current: 6, max: 6.5, temp: 0}}, {monster: {...native, source: "Other"}},
		]) {
			const edited = cloneEncounterState(state);
			Object.assign(edited.instances[1], patch);
			expect(() => applyCockpitOverkillToDraft(edited, args())).toThrow();
		}
		expect(() => applyCockpitOverkillToDraft(state, args(13, {extraIds: ["gone"]}))).toThrow(/no longer/);
		const goblin = JSON.parse(fs.readFileSync("data/bestiary/bestiary-mm.json", "utf8")).monster.find(it => it.name === "Goblin");
		let id = 0;
		const base = await EncounterWorkspaceState.pFromSavedList({
			exportedSublist: {name: "Converted", items: [{h: "goblin_mm", c: 2}]},
			pResolveItem: async () => ({entity: goblin}),
			fnUid: () => `c${++id}`,
		});
		const converted = EncounterWorkspaceState.withStatblockChanges(base, base.instances.map(it => ({
			id: it.id, addOperations: [{id: "minion", ...BestiaryQuickActionsOperations.minion()}], removeIds: [],
		}))).state;
		const out = applyCockpitOverkillToDraft(converted, args(100, {initialId: "c1", extraIds: ["c2"]}));
		expect(out.state.instances.map(it => it.hp.current)).toEqual([0, 0]);
	});

	it("an earlier concentration break removes a later live defense in the same private draft", async () => {
		const {state} = await setup();
		state.instances[0].resources.concentration = {active: true, label: "Ward"};
		applyEncounterEffect(state, {targetIds: ["m2"],
			casterId: "m1",
			def: {
				id: "ward",
				name: "Ward",
				kind: "buff",
				modifiers: [],
				advantage: [],
				disadvantage: [],
				resist: ["slashing"],
				immune: [],
				vulnerable: [],
				duration: null,
				conc: true,
			}});
		const out = applyCockpitOverkillToDraft(state, args());
		expect(out.results.map(it => it.damage)).toEqual([13, 6, 1]);
		expect(out.state.instances[0].resources.concentration.active).toBe(false);
		expect(out.state.instances[1].effects).toEqual([]);
	});

	it("failed persistence and stale captured state/settings never claim success or emit damage hooks", async () => {
		const {api, engine, shell, pSave} = await setup();
		const before = engine.getState();
		const hook = jest.fn();
		api.onDamageApplied(hook);
		pSave.mockRejectedValueOnce(new Error("disk full"));
		expect((await api.actions.pOverkill(args(13, {expectedState: before}))).ok).toBe(false);
		expect(engine.getState()).toBe(before);
		expect(engine.canUndo()).toBe(false);
		expect(hook).not.toHaveBeenCalled();
		expect((await api.actions.pOverkill(args(13, {expectedState: before}))).ok).toBe(true);
		const saves = pSave.mock.calls.length;
		expect((await api.actions.pOverkill(args(13, {expectedState: before}))).ok).toBe(false);
		expect((await api.actions.pOverkill(args(13, {expectedSettings: {...shell._settings, ruleset: "tgtt"}}))).ok).toBe(false);
		expect(pSave).toHaveBeenCalledTimes(saves);
	});

	it("preserves a real earlier source ruling through a later defense question only for the captured state", async () => {
		openDialogMock();
		const {api, engine, root, pSave} = await setup({...native, trait: [{name: "Last Stand", entries: ["At 0 hit points, resolve a trigger."]}]});
		engine.getState().instances[1].monster = {...engine.getState().instances[1].monster, resist: [{resist: ["slashing"], cond: true, note: "while sheltered"}]};
		// Effects can differ per member, but effective statblocks must not: put this conditional defense on every snapshot.
		engine.getState().instances.forEach(it => { it.monster = engine.getState().instances[1].monster; });
		const before = engine.getState();
		const request = args(13, {expectedState: before, decisions: {m1: {"resist:0": false}}});
		const pending = api.actions.pOverkill(request);
		await settle();
		expect(root.querySelector("[data-ewc-minion-review]")).not.toBeNull();
		chooseRuling(root);
		const blocked = await pending;
		expect(blocked.unresolved[0]).toMatchObject({id: "m2", kind: "defense"});
		expect(blocked.traitRulings.m1).toMatchObject({kind: "standard"});
		expect(pSave).not.toHaveBeenCalled();
		for (const changed of [{components: [component(14)]}, {decisions: {m1: {"resist:0": true}}}]) {
			const changedInput = api.actions.pOverkill({...request,
				...changed,
				traitRulings: blocked.traitRulings,
				rulingContext: blocked.rulingContext});
			await settle();
			expect(root.querySelector("[data-ewc-minion-review]")).not.toBeNull();
			[...root.querySelector("[data-ewc-minion-review]").querySelectorAll("button")].find(it => it.textContent === "Cancel").click();
			expect((await changedInput).ok).toBe(false);
			expect(pSave).not.toHaveBeenCalled();
		}
		const retry = api.actions.pOverkill({...request,
			traitRulings: blocked.traitRulings,
			rulingContext: blocked.rulingContext,
			decisions: {m1: {"resist:0": false}, m2: {"resist:0": false}, m3: {"resist:0": false}}});
		await settle();
		expect(root.querySelector("[aria-label=\"Goblin Lackey: ruling\"]")).not.toBeNull();
		chooseRuling(root, "actAtZeroUntilOwnTurnEnd");
		await settle();
		chooseRuling(root, "restore");
		expect((await retry).ok).toBe(true);
		expect(engine.getState().instances.map(it => [it.hp.current, it.defeated])).toEqual([[0, true], [0, false], [6, false], [6, false]]);
		await engine.pUndo();
		expect(engine.getState().instances.map(it => it.hp.current)).toEqual([6, 6, 6, 6]);
	});

	it("the real installed dock retains a dice roll across failed save", async () => {
		openDialogMock();
		const {api, engine, root, pSave, getCtx} = await setup();
		const dock = new EncounterCockpitDock({root, hover: {}, callbacks: {...api.actions, onError: jest.fn()}});
		dock.registerTab(createCockpitOverkillTab(api));
		api.render = () => dock.render(getCtx());
		dock.render(getCtx());
		dock.setTab("overkill");
		const input = root.querySelector("[data-ewc-overkill-amount]");
		input.value = "2d6+1"; input.dispatchEvent(new Event("input"));
		root.querySelector("[data-ewc-overkill=\"hit\"]").click();
		root.querySelector("[data-ewc-overkill=\"not-opportunity\"]").click();
		root.querySelector("[data-ewc-overkill=\"geometry\"]").click();
		const rng = jest.spyOn(Math, "random").mockReturnValue(0.999);
		root.querySelector("[data-ewc-overkill=\"review\"]").click();
		pSave.mockRejectedValueOnce(new Error("disk full"));
		root.querySelector("[data-ewc-overkill=\"apply\"]").click();
		await settle();
		expect(root.textContent).toContain("Attack not applied");
		expect(engine.getState().instances[0].hp.current).toBe(6);
		root.querySelector("[data-ewc-overkill=\"apply\"]").click();
		await settle();
		expect(root.textContent).toContain("Attack saved");
		expect(engine.getState().instances[0].hp.current).toBe(0);
		expect(rng).toHaveBeenCalledTimes(2);
	});

	it("source cancellation and a stale source dialog leave the whole attack unapplied", async () => {
		openDialogMock();
		const {api, engine, root, pSave} = await setup({...native, trait: [{name: "Last Stand", entries: ["At 0 hit points, resolve a trigger."]}]});
		let pending = api.actions.pOverkill(args());
		await settle();
		[...root.querySelector("[data-ewc-minion-review]").querySelectorAll("button")].find(it => it.textContent === "Cancel").click();
		expect((await pending).ok).toBe(false);
		expect(pSave).not.toHaveBeenCalled();
		expect(engine.getState().instances.map(it => it.hp.current)).toEqual([6, 6, 6, 6]);
		pending = api.actions.pOverkill(args());
		await settle();
		await engine.pCommit("Other change", draft => { draft.instances[3].note = "changed"; });
		pSave.mockClear();
		chooseRuling(root);
		expect((await pending).ok).toBe(false);
		expect(pSave).not.toHaveBeenCalled();
	});
});
