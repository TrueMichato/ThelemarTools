/** @jest-environment jsdom */
import {jest} from "@jest/globals";
import "../../js/parser.js";
import "../../js/utils.js";
import "../../js/render.js";
import "../../js/render-dice.js";
import "../../js/utils-ui.js";
import {EncounterWorkspaceState} from "../../js/encounterworkspace/encounterworkspace-state.js";
import {createEncounterEngine} from "../../js/encounterworkspace/encounterworkspace-engine.js";
import {EncounterCockpit} from "../../js/encounterworkspace/cockpit/cockpit.js";
import {createCockpitRollTray} from "../../js/encounterworkspace/cockpit/features/act-tray.js";
import {EncounterCockpitDock} from "../../js/encounterworkspace/cockpit/dock.js";

globalThis.CSS = {escape: value => String(value).replace(/[^\w-]/g, char => `\\${char.codePointAt(0).toString(16)} `)};
globalThis.VetoolsConfig = {get: () => "classic"};

async function setup ({conditional = false} = {}) {
	let n = 0;
	const state = await EncounterWorkspaceState.pFromSavedList({
		exportedSublist: {name: "Minions", items: [{h: "lackey", c: 2}]},
		pResolveItem: async () => ({entity: {name: "Goblin Lackey", source: "FleeMortals", hp: {special: "6"}, type: {type: "humanoid", tags: ["minion"]}}}),
		fnUid: () => `m${++n}`,
	});
	if (conditional) state.instances[1].monster = {...state.instances[1].monster, resist: [{resist: ["fire"], note: "while sheltered", cond: true}]};
	const pSave = jest.fn(async next => next);
	const engine = createEncounterEngine({state, pSave});
	const root = document.createElement("main");
	document.body.append(root);
	// Bounded component harness: real shell action closures, tray/dock, executor and engine; not full page boot.
	const shell = new EncounterCockpit({root});
	shell._engine = engine;
	shell.toast = jest.fn();
	shell._settings = {...shell._settings, monsterDeathSaves: true};
	const api = shell.getApi();
	const layer = document.createElement("div");
	root.append(layer);
	shell._ele = {layer};
	const getCtx = () => ({
		state: engine.getState(),
		labels: new Map([["m1", "Lackey 1"], ["m2", "Lackey 2"]]),
		orderIds: ["m1", "m2"],
		targetIds: ["m1"],
		conditions: [],
		conditionCatalog: [],
		ruleset: "phb",
	});
	Object.assign(api, {getRegion: () => layer, getCtx, onRender: () => {}, hover: {bindCreature: () => {}}});
	const tray = createCockpitRollTray(api);
	return {shell, api, tray, engine, root, pSave, getCtx};
}
const outcome = {damage: {amount: 12}, damageType: "fire", halfOnSuccess: true, condition: "prone", rounds: 2};
const rolled = {dc: 12,
	results: [
		{id: "m1", label: "Lackey 1", total: 4, success: false, roll: {text: "4", rolls: [4], d20s: [4], natural: 4, mode: "normal", modifier: 0}},
		{id: "m2", label: "Lackey 2", total: 18, success: true, roll: {text: "18", rolls: [18], d20s: [18], natural: 18, mode: "normal", modifier: 0}},
	]};
const settle = async () => { for (let n = 0; n < 15; n++) await Promise.resolve(); };

afterEach(() => { document.body.replaceChildren(); jest.restoreAllMocks(); });

describe("Minion production cockpit transactions", () => {
	it("the real save action persists damage, defeat, condition and concentration once; undo/redo and serialized validation are whole outcomes", async () => {
		const {api, engine, pSave} = await setup();
		await engine.pReplace(EncounterWorkspaceState.withConcentration(engine.getState(), {id: "m1", active: true, label: "Focus"}));
		pSave.mockClear();
		const hook = jest.fn();
		api.onDamageApplied(hook);
		expect(await api.actions.pSaveOutcome({rolled, outcome, amount: 12})).toEqual({ok: true});
		expect(pSave).toHaveBeenCalledTimes(1);
		expect(engine.getState().instances.map(it => [it.hp.current, it.defeated])).toEqual([[0, true], [0, true]]);
		expect(engine.getState().instances[0].conditions).toContain("prone");
		expect(engine.getState().instances[0].resources.concentration.active).toBe(false);
		expect(hook).toHaveBeenCalledTimes(1);
		await engine.pUndo();
		expect(engine.canUndo()).toBe(false);
		expect(engine.getState().instances.map(it => it.hp.current)).toEqual([6, 6]);
		expect(engine.getState().instances[0].conditions).toEqual([]);
		await engine.pRedo();
		expect(EncounterWorkspaceState.validate(JSON.parse(JSON.stringify(engine.getState()))).instances[1].hp.current).toBe(0);
	});

	it("the real save action ignores subthreshold passed-save damage in the same commit", async () => {
		const {api, engine, pSave} = await setup();
		expect(await api.actions.pSaveOutcome({rolled, outcome, amount: 10})).toEqual({ok: true});
		expect(engine.getState().instances.map(it => it.hp.current)).toEqual([0, 6]);
		expect(engine.getState().instances[0].conditions).toContain("prone");
		expect(pSave).toHaveBeenCalledTimes(1);
	});

	it("a later success-batch defense leaves the first damage and condition unpublished; retries use one commit", async () => {
		const {api, engine, pSave} = await setup({conditional: true});
		const before = engine.getState();
		const blocked = await api.actions.pSaveOutcome({rolled, outcome, amount: 12});
		expect(blocked.unresolved).toEqual([expect.objectContaining({id: "m2", key: "resist:0"})]);
		expect(engine.getState()).toBe(before);
		expect(pSave).not.toHaveBeenCalled();
		expect(engine.canUndo()).toBe(false);
		expect(await api.actions.pSaveOutcome({rolled, outcome, amount: 12, decisions: {m2: {"resist:0": false}}, expectedState: before})).toEqual({ok: true});
		expect(pSave).toHaveBeenCalledTimes(1);
	});

	it("the real tray does not report success on a failed persistence and retries the same amount", async () => {
		const {tray, root, engine, pSave} = await setup();
		const rng = jest.spyOn(Math, "random").mockReturnValueOnce(0.999).mockReturnValueOnce(0.999).mockReturnValue(0);
		tray.show(rolled, {title: "Dex save", outcome: {...outcome, damage: {expr: "2d6"}}});
		const before = engine.getState();
		pSave.mockRejectedValueOnce(new Error("disk full"));
		root.querySelector("[data-ewc-tray-apply]").click();
		await settle();
		expect(engine.getState()).toBe(before);
		expect(root.textContent).toContain("Outcome not applied");
		expect(root.querySelector("[data-ewc-tray-apply]").disabled).toBe(false);
		root.querySelector("[data-ewc-tray-apply]").click();
		await settle();
		expect(root.textContent).toContain("Applied (2d6");
		expect(rng).toHaveBeenCalledTimes(2);
		expect(pSave.mock.calls.map(([state]) => state.instances.map(it => it.hp.current))).toEqual([[0, 0], [0, 0]]);
	});

	it("the real dock retains defense answers while progressing to the Minion cause question", async () => {
		const {api, engine, root, getCtx, pSave} = await setup();
		await engine.pReplace({...engine.getState(),
			instances: engine.getState().instances.map(it => it.id === "m1"
				? {...it, monster: {...it.monster, resist: [{resist: ["fire"], note: "while sheltered", cond: true}]}}
				: it)});
		pSave.mockClear();
		const dockRoot = document.createElement("div");
		root.append(dockRoot);
		const dock = new EncounterCockpitDock({root: dockRoot, hover: {}, callbacks: {...api.actions, onError: jest.fn()}});
		dock.render(getCtx());
		const input = dockRoot.querySelector("[data-ewc-fk=\"hp-amt\"]");
		input.value = "2";
		input.dispatchEvent(new Event("input"));
		dockRoot.querySelector("[data-ewc-dt=\"fire\"]").click();
		dockRoot.querySelector("[data-ewc-hp=\"damage\"]").click();
		await settle();
		let question = dockRoot.querySelector("[data-defense-key=\"resist:0\"]");
		expect(question).not.toBeNull();
		question.value = "yes";
		dockRoot.querySelector("[data-ewc-fk=\"rv-apply\"]").click();
		await settle();
		question = dockRoot.querySelector("[data-defense-key=\"minion:attack-or-failed-save\"]");
		expect(question).not.toBeNull();
		expect(pSave).not.toHaveBeenCalled();
		question.value = "yes";
		dockRoot.querySelector("[data-ewc-fk=\"rv-apply\"]").click();
		await settle();
		expect(engine.getState().instances[0].hp.current).toBe(0);
		expect(pSave).toHaveBeenCalledTimes(1);
	});

	it("the real source-trait dialog cancels or rejects a stale ruling without a save, then persists a confirmed delay once", async () => {
		HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
		HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); this.dispatchEvent(new Event("close")); };
		const {api, engine, root, pSave} = await setup();
		await engine.pReplace({...engine.getState(),
			instances: engine.getState().instances.map(it => it.id === "m1"
				? {...it, monster: {...it.monster, trait: [{name: "Relentless Hunger", entries: ["At 0 hit points, keep acting until its turn ends."]}]}}
				: it)});
		pSave.mockClear();
		const args = {targetIds: ["m1"], amount: 1, damageContext: {kind: "attack"}};
		let pending = api.actions.pDamage(args);
		await settle();
		expect(pSave).not.toHaveBeenCalled();
		[...root.querySelector("[data-ewc-minion-review]").querySelectorAll("button")].find(it => it.textContent === "Cancel").click();
		expect(await pending).toEqual({ok: false});
		pending = api.actions.pDamage(args);
		await settle();
		await engine.pCommit("Other change", draft => { draft.instances[1].note = "new"; });
		pSave.mockClear();
		const confirm = () => {
			const dialog = root.querySelector("[data-ewc-minion-review]");
			dialog.querySelector("[aria-label=\"Goblin Lackey: ruling\"]").value = "actAtZeroUntilOwnTurnEnd";
			[...dialog.querySelectorAll("button")].find(it => it.textContent === "Apply ruling and damage").click();
		};
		confirm();
		expect(await pending).toEqual({ok: false});
		expect(pSave).not.toHaveBeenCalled();
		pending = api.actions.pDamage(args);
		await settle();
		confirm();
		expect(await pending).toEqual({ok: true});
		expect(pSave).toHaveBeenCalledTimes(1);
		expect(engine.getState().instances[0]).toMatchObject({hp: {current: 0}, defeated: false, minionRuling: {kind: "actAtZeroUntilOwnTurnEnd", traitName: "Relentless Hunger"}});
	});

	it("rejects a stale reviewed outcome and offers explicit undoable fixed-HP recovery through the real dock", async () => {
		const {api, engine, root, getCtx, pSave} = await setup();
		const stale = engine.getState();
		await engine.pCommit("Other change", draft => { draft.instances[1].note = "changed"; });
		pSave.mockClear();
		expect(await api.actions.pSaveOutcome({rolled, outcome, amount: 12, expectedState: stale})).toEqual({ok: false});
		expect(pSave).not.toHaveBeenCalled();
		await engine.pReplace({...engine.getState(), instances: engine.getState().instances.map(it => it.id === "m1" ? {...it, hp: {current: null, max: null, temp: 3}} : it)});
		const dockRoot = document.createElement("div");
		root.append(dockRoot);
		const dock = new EncounterCockpitDock({root: dockRoot, hover: {}, callbacks: {...api.actions, onError: jest.fn()}});
		dock.render(getCtx());
		expect(dockRoot.querySelector("[data-ewc-fk=\"hp-cause\"]").disabled).toBe(false);
		dockRoot.querySelector("[data-ewc-fk=\"hp-restore-fixed\"]").click();
		await settle();
		expect(engine.getState().instances[0].hp).toEqual({current: 6, max: 6, temp: 3});
		await engine.pUndo();
		expect(engine.getState().instances[0].hp.current).toBeNull();
	});
});
