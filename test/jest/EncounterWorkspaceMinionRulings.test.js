import "../../js/parser.js";
import "../../js/utils.js";
import "../../js/render.js";
import {EncounterWorkspaceState, cloneEncounterState} from "../../js/encounterworkspace/encounterworkspace-state.js";
import {getEncounterMinionTurnDisposition, withEncounterMinionTurnBoundary} from "../../js/encounterworkspace/encounterworkspace-minion-rulings.js";
import {applyCockpitDamageToDraft} from "../../js/encounterworkspace/cockpit/features/act-damage-model.js";
import {getEncounterResourceSummary} from "../../js/encounterworkspace/encounterworkspace-resources.js";
import {pGetCockpitState} from "./encounter-cockpit-fixtures.js";

const ruling = {kind: "actAtZeroUntilOwnTurnEnd", traitName: "Relentless Hunger"};
async function create () {
	const state = await pGetCockpitState([["Goblin", 2]]);
	state.instances.forEach(instance => {
		instance.monster = {...instance.monster, type: {type: "humanoid", tags: ["minion"]}, trait: [{name: ruling.traitName, entries: ["At 0 hit points it can remain active until its turn ends."]}]};
		instance.hp = {current: 0, max: 6, temp: 0};
		instance.minionRuling = {...ruling};
	});
	return EncounterWorkspaceState.validate(state);
}

describe("Explicit minion rulings", () => {
	it.each([{}, [], false, {kind: "runScript", traitName: "x"}, {...ruling, suffix: "start"}, {...ruling, traitName: ""}, {...ruling, traitName: " x "}, {...ruling, traitName: "x".repeat(121)}])("rejects malformed or unknown ruling state %j", async invalid => {
		const state = await create();
		state.instances[0].minionRuling = invalid;
		expect(() => EncounterWorkspaceState.validate(state)).toThrow(/minion ruling/);
	});

	it("defaults absent old saves to null and never turns a ruling into a resource counter", async () => {
		const state = await create();
		const before = JSON.stringify(state.instances[0].resources);
		const summary = getEncounterResourceSummary(state.instances[0].resources);
		const loaded = EncounterWorkspaceState.validate(JSON.parse(JSON.stringify(state)));
		expect(loaded.instances[0].minionRuling).toEqual(ruling);
		expect(JSON.stringify(loaded.instances[0].resources)).toBe(before);
		expect(JSON.stringify(summary)).not.toContain(ruling.traitName);
		delete loaded.instances[0].minionRuling;
		expect(EncounterWorkspaceState.validate(loaded).instances[0].minionRuling).toBeNull();
		expect(getEncounterMinionTurnDisposition(EncounterWorkspaceState.validate(loaded).instances[0]).canActAtZero).toBe(false);
	});

	it("healing clears a ruling; new damage requires a fresh explicit source verdict", async () => {
		const state = await create();
		const healed = EncounterWorkspaceState.withHpOperation(state, {operation: {mode: "delta", value: 1}, targetIds: ["c1"]}).state;
		expect(healed.instances[0].minionRuling).toBeNull();
		expect(() => applyCockpitDamageToDraft(healed, {targetIds: ["c1"], amount: 1, damageContext: {kind: "attack"}})).toThrow(/source traits/);
		const standard = applyCockpitDamageToDraft(healed, {targetIds: ["c1"], amount: 1, damageContext: {kind: "attack"}, traitRulings: {c1: {kind: "standard", traitName: ruling.traitName}}}).state;
		expect(standard.instances[0]).toMatchObject({defeated: true, minionRuling: null, hp: {current: 0}});
	});

	it("re-damage at zero consumes an old delay only after a new DM verdict and cannot revive an already-defeated minion", async () => {
		const state = await create();
		const args = {targetIds: ["c1"], amount: 1, damageType: "fire", damageContext: {kind: "attack"}, traitRulings: {c1: {kind: "standard", traitName: ruling.traitName}}};
		const defeated = applyCockpitDamageToDraft(state, args).state;
		expect(defeated.instances[0]).toMatchObject({defeated: true, minionRuling: null});
		const again = applyCockpitDamageToDraft(defeated, {...args, traitRulings: {c1: {kind: "restore", traitName: ruling.traitName, hp: 6}}}).state;
		expect(again.instances[0]).toMatchObject({defeated: true, hp: {current: 0}});
		expect(state.instances[0].minionRuling).toEqual(ruling);
	});

	it("a confirmed source restoration preserves overlapping conditions and clears the pending zero-HP delay", async () => {
		const state = await create();
		state.instances[0].conditions = ["prone"];
		state.instances[0].conditionDetails = {prone: {rounds: null, source: "Earlier effect"}};
		const out = applyCockpitDamageToDraft(state, {targetIds: ["c1"], amount: 1, damageContext: {kind: "attack"}, traitRulings: {c1: {kind: "restore", traitName: ruling.traitName, hp: 6, conditions: ["prone", "incapacitated"]}}}).state;
		expect(out.instances[0]).toMatchObject({hp: {current: 6}, defeated: false, minionRuling: null});
		expect(out.instances[0].conditions).toEqual(expect.arrayContaining(["prone", "incapacitated"]));
		expect(out.instances[0].conditionDetails.prone.source).toBe("Earlier effect");
	});

	it("end consumes only named members once, start never removes overlapping conditions, and jump consumes nothing", async () => {
		const state = await create();
		state.instances[0].conditions = ["prone"];
		state.instances[0].conditionDetails = {prone: {rounds: null, source: ruling.traitName}};
		const jump = cloneEncounterState(state);
		expect(withEncounterMinionTurnBoundary(jump, {phase: "end", memberIds: ["c1"], transitionKind: "jump"}).notices).toEqual([]);
		expect(jump.instances[0].minionRuling).toEqual(ruling);
		const draft = cloneEncounterState(state);
		expect(withEncounterMinionTurnBoundary(draft, {phase: "start", memberIds: ["c1"], transitionKind: "next"}).notices).toHaveLength(1);
		expect(draft.instances[0].conditions).toEqual(["prone"]);
		expect(withEncounterMinionTurnBoundary(draft, {phase: "end", memberIds: ["c1"], transitionKind: "next"}).notices).toHaveLength(1);
		expect(draft.instances.map(it => [it.defeated, it.minionRuling])).toEqual([[true, null], [false, ruling]]);
		expect(withEncounterMinionTurnBoundary(draft, {phase: "end", memberIds: ["c1"], transitionKind: "next"}).notices).toEqual([]);
	});
});
