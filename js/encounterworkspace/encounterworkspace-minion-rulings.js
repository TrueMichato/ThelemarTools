import {endEncounterConcentration} from "./encounterworkspace-fx.js";
import {validateEncounterMinionRuling} from "./encounterworkspace-minions.js";

export function getEncounterMinionTurnDisposition (instance) {
	validateEncounterMinionRuling(instance?.minionRuling);
	return {canActAtZero: instance?.hp?.current === 0 && !instance.defeated && instance.minionRuling?.kind === "actAtZeroUntilOwnTurnEnd"};
}

/** Boundary orchestration belongs to the turn owner; this only consumes explicit per-member DM rulings. */
export function withEncounterMinionTurnBoundary (draft, {phase, memberIds, transitionKind, log = () => {}}) {
	if (transitionKind === "jump") return {state: draft, notices: []};
	if (!["start", "end"].includes(phase) || !Array.isArray(memberIds) || new Set(memberIds).size !== memberIds.length
		|| memberIds.some(id => !draft.instances.some(it => it.id === id))) throw new Error("Choose valid minion turn boundaries.");
	const notices = [];
	for (const instance of draft.instances.filter(it => memberIds.includes(it.id))) {
		validateEncounterMinionRuling(instance.minionRuling);
		if (!instance.minionRuling) continue;
		const {traitName} = instance.minionRuling;
		if (phase === "start") {
			notices.push({instanceId: instance.id, traitName, text: "Review source-trait revival and condition expiry manually; no condition has been removed."});
			continue;
		}
		const {canActAtZero} = getEncounterMinionTurnDisposition(instance);
		instance.minionRuling = null;
		if (!canActAtZero) continue;
		instance.defeated = true;
		instance.deathSaves = null;
		endEncounterConcentration(draft, instance.id, {reason: "source-trait delay ended at 0 HP", log});
		const text = `${instance.label || instance.monster.name}: ${traitName} delay ended at 0 HP; defeated.`;
		log("damage", text, {target: instance.id});
		notices.push({instanceId: instance.id, traitName, text});
	}
	return {state: draft, notices};
}
