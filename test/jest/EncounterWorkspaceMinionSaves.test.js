import "../../js/parser.js";
import "../../js/utils.js";
import "../../js/render.js";
import {EncounterWorkspaceState} from "../../js/encounterworkspace/encounterworkspace-state.js";
import {applyEncounterSaveOutcome} from "../../js/encounterworkspace/encounterworkspace-massroll.js";
import {getCockpitOutcomeSteps} from "../../js/encounterworkspace/cockpit/features/act-roll-model.js";

async function create () {
	let n = 0;
	return EncounterWorkspaceState.pFromSavedList({
		exportedSublist: {name: "Native minions", items: [{h: "lackey", c: 2}]},
		pResolveItem: async () => ({entity: {name: "Goblin Lackey", source: "FleeMortals", hp: {special: "6"}, type: {type: "humanoid", tags: [{tag: "minion"}]}}}),
		fnUid: () => `m${++n}`,
	});
}
const rolled = {dc: 12, results: [{id: "m1", success: false}, {id: "m2", success: true}]};

describe("Native minion production save paths", () => {
	it.each([[10, 6], [12, 0]])("failed save defeats; a successful half of %i uses the HP threshold", async (amount, passedHp) => {
		const state = await create();
		for (const damageType of [null, "fire"]) {
			const out = applyEncounterSaveOutcome(state, rolled, {amount, damageType, halfOnSuccess: true, conditionOnFail: "prone"});
			expect(out.state.instances.map(it => it.hp.current)).toEqual([0, passedHp]);
			expect(out.state.instances[0].conditions).toContain("prone");
			expect(out.state.instances[1].conditions).toEqual([]);
			expect(state.instances[0].hp.current).toBe(6);
		}
	});

	it("the cockpit planner preserves both save contexts instead of suppressing passed minions", async () => {
		const steps = getCockpitOutcomeSteps(await create(), rolled, {damage: {amount: 12}, halfOnSuccess: true}, {amount: 12});
		expect(steps).toEqual([
			{kind: "damage", ids: ["m1"], amount: 12, isHalf: false, damageContext: {kind: "failedSave"}},
			{kind: "damage", ids: ["m2"], amount: 6, isHalf: true, damageContext: {kind: "passedSave"}},
		]);
	});
});
