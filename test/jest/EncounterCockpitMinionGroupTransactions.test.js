/** @jest-environment jsdom */
import {jest} from "@jest/globals";
import {deserialize, serialize} from "node:v8";
import "../../js/parser.js";
import "../../js/utils.js";
import "../../js/render.js";
import "../../js/render-dice.js";
import "../../js/utils-ui.js";
import {EncounterWorkspaceState} from "../../js/encounterworkspace/encounterworkspace-state.js";
import {createEncounterEngine} from "../../js/encounterworkspace/encounterworkspace-engine.js";
import {applyEncounterEffect} from "../../js/encounterworkspace/encounterworkspace-fx.js";
import {withEncounterPartyMembers} from "../../js/encounterworkspace/encounterworkspace-party.js";
import {withEncounterGroupTurnMode} from "../../js/encounterworkspace/encounterworkspace-groups-v8.js";
import {EncounterCockpit} from "../../js/encounterworkspace/cockpit/cockpit.js";
import {installCockpitMinionGroup} from "../../js/encounterworkspace/cockpit/features/act-minion-group.js";
import {getCockpitMinionGroupPreview, rollCockpitMinionGroupAttack} from "../../js/encounterworkspace/cockpit/features/act-minion-group-model.js";
import {makeMinionGroupState, makeMinionGroupForm, MINION_ATTACKS} from "./helpers/minion-group-fixtures.js";

globalThis.CSS = {escape: value => String(value).replace(/[^\w-]/g, char => `\\${char.codePointAt(0).toString(16)} `)};
globalThis.structuredClone ||= value => deserialize(serialize(value));
globalThis.VetoolsConfig = {get: () => "classic"};
HTMLDialogElement.prototype.showModal = function () { this.open = true; };
HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new Event("close")); };
const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };

async function setup ({state, ...options} = {}) {
	state ||= await makeMinionGroupState(options);
	const pSave = jest.fn(async next => next);
	const root = document.createElement("main");
	document.body.append(root);
	const layer = document.createElement("div");
	root.append(layer);
	const shell = new EncounterCockpit({root});
	shell._ele = {layer};
	shell._dock = {tab: "hp"};
	shell._engine = createEncounterEngine({state, pSave});
	shell._settings = {...shell._settings, monsterDeathSaves: true};
	shell.toast = jest.fn();
	shell._render = jest.fn();
	const api = shell.getApi();
	shell._minionGroup = installCockpitMinionGroup(api);
	const engine = shell._engine;
	const form = makeMinionGroupForm(engine.getState());
	const args = (patch = {}) => {
		const current = engine.getState();
		const nextForm = {...form, ...patch};
		return {form: nextForm, rolled: rollCockpitMinionGroupAttack(current, nextForm, shell._settings, () => 0.999), expectedState: current};
	};
	return {shell, api, engine, form, args, root, pSave};
}

function setField (root, key, value) {
	const field = root.querySelector(`[data-ewc-fk="${key}"]`);
	expect(field).not.toBeNull();
	if (field.type === "checkbox") field.checked = value;
	else field.value = value;
	field.dispatchEvent(new Event("change", {bubbles: true}));
}

function fillLeaf (root, state, {untracked = false} = {}) {
	for (const id of ["m1", "m2", "m3", "m4"]) setField(root, `mg-member-${id}`, true);
	setField(root, "mg-actionKey", makeMinionGroupForm(state).actionKey);
	setField(root, "mg-attackMode", "melee");
	if (untracked) {
		setField(root, "mg-targetName", "Off-map hero");
		setField(root, "mg-ac", "14");
	} else setField(root, "mg-targetId", state.instances.at(-1).id);
	setField(root, "mg-source", "nonmagicalAttack");
	for (const id of ["m1", "m2", "m3", "m4"]) {
		for (const key of ["reach", "economy", "modifiers"]) setField(root, `mg-${key}-${id}`, true);
		setField(root, `mg-cover-${id}`, "none");
	}
	for (const key of ["sourceReview", "acReview", "responses"]) setField(root, `mg-${key}`, true);
}

afterEach(() => { document.body.replaceChildren(); jest.restoreAllMocks(); });

describe("Minion group production application", () => {
	it("persists one defended multi-type hit, condition, receipt and hook; undo/redo/reload is one outcome", async () => {
		const {api, engine, args, pSave} = await setup({attack: MINION_ATTACKS.regurgitate});
		const targetId = engine.getState().instances.at(-1).id;
		await engine.pCommit("Defenses", draft => {
			const target = draft.instances.at(-1);
			target.hp.temp = 3;
			target.monster = {...target.monster, resist: ["acid"]};
			applyEncounterEffect(draft, {targetIds: [targetId], def: {name: "Acid ward", resist: ["acid"]}});
			return draft;
		});
		const before = engine.getState();
		pSave.mockClear();
		const hook = jest.fn();
		api.onDamageApplied(hook);
		const out = await api.actions.pMinionGroupOutcome(args({onHitCondition: "prone", conditionReason: "DM adjudicated source rider"}));
		expect(out).toMatchObject({ok: true, outcome: {amount: 12}});
		expect(pSave).toHaveBeenCalledTimes(1);
		expect(engine.getState().instances.at(-1)).toMatchObject({hp: {current: 31, temp: 0}, conditions: ["prone"]});
		expect(hook).toHaveBeenCalledTimes(1);
		expect(hook).toHaveBeenCalledWith(expect.objectContaining({amount: 12, damageType: null, isCrit: false, results: [expect.objectContaining({damage: 12})]}));
		expect(engine.getState().log.some(it => it.text.includes("defended: 8 bludgeoning + 4 acid"))).toBe(true);
		await engine.pUndo();
		expect(engine.getState().instances).toEqual(before.instances);
		expect(engine.getState().log.some(it => it.text.includes("Normal minion attack"))).toBe(true);
		await engine.pRedo();
		expect(EncounterWorkspaceState.validate(JSON.parse(JSON.stringify(engine.getState()))).instances.at(-1).hp.current).toBe(31);
	});

	it("defends repeated types before flooring and never duplicates death-save failures on a multi-type nat20", async () => {
		const {api, engine, args} = await setup({attack: MINION_ATTACKS.regurgitate});
		await engine.pCommit("Target dying", draft => {
			const target = draft.instances.at(-1);
			target.hp.current = 0;
			target.deathSaves = {successes: 0, failures: 0, stable: true, dead: false};
		});
		expect((await api.actions.pMinionGroupOutcome(args())).ok).toBe(true);
		expect(engine.getState().instances.at(-1).deathSaves).toMatchObject({failures: 1, stable: false});
		const second = await setup({attack: {name: "Repeated (Group Attack)", entries: ["{@atk mw} {@hit 3} {@h}1 acid damage plus 2 acid damage."]}});
		await second.engine.pCommit("Resist", draft => { const target = draft.instances.at(-1); target.monster = {...target.monster, resist: ["acid"]}; });
		expect((await second.api.actions.pMinionGroupOutcome(second.args({memberIds: ["m1"]}))).outcome.amount).toBe(1);
	});

	it("late conditional defense publishes nothing, then retries one atomic hit using retained dice", async () => {
		const {api, engine, args, pSave} = await setup({attack: MINION_ATTACKS.regurgitate});
		await engine.pCommit("Conditional acid", draft => {
			const target = draft.instances.at(-1);
			target.monster = {...target.monster, resist: [{resist: ["acid"], note: "while sheltered", cond: true}]};
		});
		pSave.mockClear();
		const before = engine.getState();
		const request = args({onHitCondition: "prone", conditionReason: "Adjudicated"});
		const unresolved = await api.actions.pMinionGroupOutcome(request);
		expect(unresolved.unresolved).toEqual([expect.objectContaining({id: "m6", key: "resist:0", note: expect.stringContaining("acid")})]);
		expect(engine.getState()).toBe(before);
		expect(pSave).not.toHaveBeenCalled();
		expect((await api.actions.pMinionGroupOutcome({...request, decisions: {m6: {"resist:0": true}}})).ok).toBe(true);
		expect(pSave).toHaveBeenCalledTimes(1);
		expect(engine.getState().instances.at(-1).hp.current).toBe(28);
	});

	it("full immunity is an explicit zero outcome, not a death-save failure or minion defeat", async () => {
		const {api, engine, args} = await setup();
		await engine.pCommit("Immune minion target", draft => {
			const target = draft.instances.at(-1);
			target.monster = {...target.monster, type: {type: "humanoid", tags: ["minion"]}, immune: ["piercing"]};
		});
		const hook = jest.fn();
		api.onDamageApplied(hook);
		expect((await api.actions.pMinionGroupOutcome(args())).outcome.amount).toBe(0);
		expect(engine.getState().instances.at(-1)).toMatchObject({hp: {current: 40}, defeated: false});
		expect(hook).toHaveBeenCalledWith(expect.objectContaining({amount: 0}));
	});

	it("uses minion target policy and preserves source-ruling cancellation and stale guards", async () => {
		const {api, engine, args, root, pSave} = await setup();
		await engine.pCommit("Minion source trait", draft => {
			const target = draft.instances.at(-1);
			target.monster = {...target.monster, type: {type: "humanoid", tags: ["minion"]}, trait: [{name: "Delayed defeat", entries: ["At 0 hit points, keep acting until its turn ends."]}]};
		});
		const before = engine.getState();
		pSave.mockClear();
		const request = args();
		let pending = api.actions.pMinionGroupOutcome(request);
		await settle();
		const cancel = [...root.querySelector("[data-ewc-minion-review]").querySelectorAll("button")].find(it => it.textContent === "Cancel");
		cancel.click();
		expect(await pending).toEqual({ok: false});
		expect(engine.getState()).toBe(before);
		pending = api.actions.pMinionGroupOutcome(request);
		await settle();
		await engine.pCommit("Other state", draft => { draft.instances[0].note = "changed"; });
		pSave.mockClear();
		root.querySelector("[aria-label=\"Target: ruling\"]").value = "actAtZeroUntilOwnTurnEnd";
		[...root.querySelector("[data-ewc-minion-review]").querySelectorAll("button")].find(it => it.textContent === "Apply ruling and damage").click();
		expect(await pending).toEqual({ok: false});
		expect(pSave).not.toHaveBeenCalled();
	});

	it("party targets use effective AC and the same atomic damage path", async () => {
		let state = await makeMinionGroupState();
		({state} = withEncounterPartyMembers(state, {members: [{name: "Hero", hpMax: 30, ac: 12}], fnUid: () => "hero"}));
		const {api, engine, args} = await setup({state});
		expect((await api.actions.pMinionGroupOutcome(args({targetId: "hero"}))).ok).toBe(true);
		expect(engine.getState().instances.find(it => it.id === "hero").hp.current).toBe(26);
	});

	it("miss/untracked receipts have no HP change, damage hook or empty undo step; failure retains the request", async () => {
		const {api, engine, args, pSave, shell} = await setup();
		const hook = jest.fn();
		api.onDamageApplied(hook);
		let request = args({targetId: "", targetName: "Off-map hero", ac: 14});
		const before = engine.getState();
		pSave.mockRejectedValueOnce(new Error("disk full"));
		expect(await api.actions.pMinionGroupOutcome(request)).toEqual({ok: false});
		expect(engine.getState()).toBe(before);
		expect(engine.canUndo()).toBe(false);
		expect((await api.actions.pMinionGroupOutcome(request)).ok).toBe(true);
		expect(engine.getState().instances).toEqual(before.instances);
		expect(engine.canUndo()).toBe(false);
		expect(hook).not.toHaveBeenCalled();
		expect(engine.getState().log.at(-1).text).toContain("receipt only");
		request = args();
		request.rolled = rollCockpitMinionGroupAttack(request.expectedState, request.form, shell._settings, () => 0);
		expect((await api.actions.pMinionGroupOutcome(request)).outcome.isHit).toBe(false);
		expect(engine.canUndo()).toBe(false);
		shell._hasUnreadableSave = true;
		expect(await api.actions.pMinionGroupOutcome(args({targetId: "", targetName: "Outside", ac: 14}))).toEqual({ok: false});
	});

	it("rejects stale state, settings and action inputs before saving; queued outcome cannot overtake another write", async () => {
		const {api, engine, args, pSave, shell} = await setup();
		const request = args();
		await engine.pCommit("Rename", draft => { draft.instances.at(-1).label = "Renamed"; });
		pSave.mockClear();
		expect(await api.actions.pMinionGroupOutcome(request)).toEqual({ok: false});
		const current = args();
		shell._settings.ruleset = "tgtt";
		expect(await api.actions.pMinionGroupOutcome(current)).toEqual({ok: false});
		expect(pSave).not.toHaveBeenCalled();
		const queued = await setup();
		let release;
		let entered;
		const gate = new Promise(resolve => { release = resolve; });
		const ready = new Promise(resolve => { entered = resolve; });
		queued.pSave.mockImplementationOnce(async next => { entered(); await gate; return next; });
		const queuedArgs = queued.args({targetId: "", targetName: "Outside", ac: 14});
		const write = queued.engine.pCommit("Other write", draft => { draft.instances[0].note = "Other"; });
		await ready;
		const attack = queued.api.actions.pMinionGroupOutcome(queuedArgs);
		release();
		await write;
		expect(await attack).toEqual({ok: false});
		expect(queued.pSave).toHaveBeenCalledTimes(1);
	});

	it("collective partial advantage reaches the real outcome as a normal miss, not a best-attacker hit", async () => {
		const state = await makeMinionGroupState();
		state.instances[0].conditions = ["invisible"];
		const {api, engine, form, shell, pSave} = await setup({state});
		form.memberIds = ["m1", "m2"];
		const rng = jest.fn().mockReturnValueOnce(0.1).mockReturnValueOnce(0.9);
		const request = {form, rolled: rollCockpitMinionGroupAttack(engine.getState(), form, shell._settings, rng), expectedState: engine.getState()};
		expect((await api.actions.pMinionGroupOutcome(request)).outcome.isHit).toBe(false);
		expect(engine.getState().instances.at(-1).hp.current).toBe(40);
		expect(pSave).toHaveBeenCalledTimes(1);
		expect(rng).toHaveBeenCalledTimes(1);
	});

	it("canonical band changes are rejected by the real controller even with an explicitly fresh snapshot", async () => {
		const {api, engine, args, pSave} = await setup();
		const request = args({memberIds: ["m1", "m2"]});
		await engine.pCommit("Individual turns", draft => withEncounterGroupTurnMode(draft, {name: "Band", mode: "individual"}));
		pSave.mockClear();
		expect(await api.actions.pMinionGroupOutcome({...request, expectedState: engine.getState()})).toEqual({ok: false});
		expect(pSave).not.toHaveBeenCalled();
	});

	it("one multi-type hit creates one concentration damage event with the total defended amount", async () => {
		const {api, engine, args, pSave} = await setup({attack: MINION_ATTACKS.regurgitate});
		await engine.pCommit("Concentrating", draft => { draft.instances.at(-1).resources.concentration = {active: true, label: "Bless"}; });
		pSave.mockClear();
		const hook = jest.fn();
		api.onDamageApplied(hook);
		expect((await api.actions.pMinionGroupOutcome(args())).outcome.amount).toBe(16);
		expect(hook).toHaveBeenCalledTimes(1);
		expect(hook.mock.calls[0][0].results[0]).toMatchObject({damage: 16, concentrationDc: 10});
		expect(engine.getState().instances.at(-1).resources.concentration).toMatchObject({active: true, label: "Bless"});
		expect(pSave).toHaveBeenCalledTimes(1);
	});

	it("the real dialog reaches Apply, retains dice after failed save, retries once, and cannot double apply", async () => {
		const {api, engine, pSave, root} = await setup();
		api.openMinionGroupAttack({ids: engine.getState().instances.slice(0, 5).map(it => it.id)});
		fillLeaf(root, engine.getState());
		const rng = jest.spyOn(Math, "random").mockReturnValue(0.999);
		root.querySelector("[data-ewc-minion-roll]").click();
		expect(root.querySelector("[data-ewc-minion-result]").textContent).toContain("total 27");
		const before = engine.getState();
		pSave.mockRejectedValueOnce(new Error("disk full"));
		root.querySelector("[data-ewc-minion-apply]").click();
		await settle();
		expect(engine.getState()).toBe(before);
		expect(root.querySelector("[data-ewc-minion-status]").textContent).toContain("Outcome not applied");
		expect(root.querySelector("[data-ewc-minion-apply]").disabled).toBe(false);
		root.querySelector("[data-ewc-minion-apply]").click();
		root.querySelector("[data-ewc-minion-apply]").click();
		await settle();
		expect(pSave).toHaveBeenCalledTimes(2);
		expect(rng).toHaveBeenCalledTimes(1);
		expect(engine.getState().instances.at(-1).hp.current).toBe(36);
		expect(root.querySelector("[data-ewc-minion-status]").textContent).toContain("Attack applied once");
		expect(root.querySelector("[data-ewc-minion-apply]").disabled).toBe(true);
	});

	it("the real dialog requires new confirmations after a target or attack-context change", async () => {
		const {api, engine, root, pSave} = await setup();
		api.openMinionGroupAttack({ids: engine.getState().instances.slice(0, 5).map(it => it.id)});
		fillLeaf(root, engine.getState());
		setField(root, "mg-targetId", "m5");
		for (const id of ["m1", "m2", "m3", "m4"]) {
			expect(root.querySelector(`[data-ewc-fk="mg-reach-${id}"]`).checked).toBe(false);
			expect(root.querySelector(`[data-ewc-fk="mg-cover-${id}"]`).value).toBe("");
		}
		expect(root.querySelector("[data-ewc-fk=\"mg-acReview\"]").checked).toBe(false);
		root.querySelector("[data-ewc-minion-roll]").click();
		expect(root.querySelector("[data-ewc-minion-status]").textContent).toContain("Confirm reach/range");
		expect(pSave).not.toHaveBeenCalled();
	});

	it("the real dialog retains a closed result, re-reviews a log-only change, and records an external target", async () => {
		const {api, engine, pSave, root} = await setup();
		const ids = engine.getState().instances.slice(0, 5).map(it => it.id);
		api.openMinionGroupAttack({ids});
		fillLeaf(root, engine.getState(), {untracked: true});
		const rng = jest.spyOn(Math, "random").mockReturnValue(0.999);
		root.querySelector("[data-ewc-minion-roll]").click();
		root.querySelector("[data-ewc-minion-group]").close();
		await engine.pLog("note", "Other log");
		pSave.mockClear();
		api.openMinionGroupAttack({ids});
		expect(root.querySelector("[data-ewc-minion-result]").textContent).toContain("27");
		expect(root.querySelector("[data-ewc-minion-apply]").disabled).toBe(true);
		root.querySelector("[data-ewc-minion-review]").click();
		root.querySelector("[data-ewc-minion-apply]").click();
		await settle();
		expect(root.querySelector("[data-ewc-minion-status]").textContent).toContain("Receipt saved only");
		expect(engine.getState().instances.at(-1).hp.current).toBe(40);
		expect(engine.canUndo()).toBe(false);
		expect(pSave).toHaveBeenCalledTimes(1);
		expect(rng).toHaveBeenCalledTimes(1);
	});

	it("retains approved bonus dice across actual persistence failure without selecting a representative attacker", async () => {
		const state = await makeMinionGroupState();
		const ids = ["m1", "m2", "m3", "m4"];
		applyEncounterEffect(state, {targetIds: ids, def: "bless"});
		const {api, engine, form, shell, pSave} = await setup({state});
		const preview = getCockpitMinionGroupPreview(engine.getState(), form, shell._settings);
		form.diceChoices = {[preview.dice[0].key]: {include: true, reason: "One collective Bless die"}};
		const rng = jest.fn(() => 0.999);
		const request = {form, rolled: rollCockpitMinionGroupAttack(engine.getState(), form, shell._settings, rng), expectedState: engine.getState()};
		pSave.mockRejectedValueOnce(new Error("disk full"));
		expect(await api.actions.pMinionGroupOutcome(request)).toEqual({ok: false});
		expect((await api.actions.pMinionGroupOutcome(request)).ok).toBe(true);
		expect(rng).toHaveBeenCalledTimes(2);
	});
});
