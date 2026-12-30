import {EncounterWorkspaceState} from "../../../js/encounterworkspace/encounterworkspace-state.js";
import {withEncounterCustomGroup, withEncounterGroupTurnMode} from "../../../js/encounterworkspace/encounterworkspace-groups-v8.js";
import {getCockpitMinionGroupActions} from "../../../js/encounterworkspace/cockpit/features/act-minion-group-model.js";

export const MINION_ATTACKS = {
	dagger: {name: "Dagger (Group Attack)", entries: ["{@atk mw,rw} {@hit 3} to hit, range 20/60 ft., one target. {@h}1 piercing damage."]},
	sword: {name: "Longsword (Group Attack)", entries: ["{@atk mw} {@hit 4} to hit, reach 5 ft., one target. {@h}{@damage 1} slashing damage."]},
	regurgitate: {name: "Regurgitate (Group Attack)", entries: ["{@atk mw,rw} {@hit 4} to hit, reach 5 ft. or range 20/40 ft., one target. {@h}2 bludgeoning damage plus 2 acid damage."]},
	rock: {name: "Rock (Group Attack)", entries: ["{@atk mw,rw} {@hit 8} to hit, reach 10 ft. or range 60/240 ft., one target. {@h}4 bludgeoning damage, or 5 bludgeoning damage if the target is {@condition prone}."]},
};

export async function makeMinionGroupState ({count = 5, mode = "shared", size = 3, attack = MINION_ATTACKS.dagger} = {}) {
	let ix = 0;
	let state = await EncounterWorkspaceState.pFromSavedList({
		exportedSublist: {name: "Group attack fixture", items: [{h: "minion", c: count}, {h: "target", c: 1}]},
		pResolveItem: async item => ({entity: item.h === "minion"
			? {name: "Goblin Lackey", source: "FleeMortals", page: 127, type: {type: "humanoid", tags: ["minion"]}, hp: {special: "6"}, ac: [12], action: [attack]}
			: {name: "Target", source: "MM", type: "humanoid", hp: {average: 40}, ac: [14]}}),
		fnUid: () => `m${++ix}`,
	});
	const ids = state.instances.slice(0, count).map(it => it.id);
	state = withEncounterCustomGroup(state, {name: "Band", ids});
	state = withEncounterGroupTurnMode(state, {name: "Band", mode, size});
	return state;
}

export const makeMinionGroupForm = (state, ids = ["m1", "m2", "m3", "m4"]) => ({
	memberIds: ids,
	actionKey: getCockpitMinionGroupActions(state.instances.find(it => it.id === ids[0]).monster)[0].key,
	kind: "normal",
	attackMode: "melee",
	source: "nonmagicalAttack",
	targetId: state.instances.at(-1).id,
	ac: "",
	modifier: "",
	manualDamage: "",
	verdict: "",
	confirmations: Object.fromEntries(ids.map(id => [id, {reach: true, economy: true, modifiers: true, cover: "none", mode: "auto"}])),
	review: {source: true, ac: true, responses: true},
	diceChoices: {},
});
