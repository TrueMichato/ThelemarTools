import {getCockpitPlural} from "./model.js";

/** Unlike the dock, a handoff with no selection includes everyone still fighting. */
export function getCockpitHandoff ({state, ui}) {
	const ids = ui.selectedIds.length ? ui.selectedIds : state.instances.filter(it => !it.defeated).map(it => it.id);
	const who = ui.selectedIds.length ? getCockpitPlural(ids.length, "selected combatant") : `${getCockpitPlural(ids.length, "combatant")} still fighting`;
	return {
		ids,
		description: ids.length
			? `Queue ${who} as an initiative snapshot. Shared turns, notes and roll effects stay here. Later edits stay separate.`
			: "Select combatants to queue an initiative snapshot.",
	};
}
