import {EXHAUSTION_RULES, getExhaustionEffects} from "../partytracker/partytracker-engine.js";

export function hasExhaustionDisadvantage (state, family) {
	return state.getExhaustionRules?.() === "2014"
		&& getExhaustionEffects(state.getExhaustion(), EXHAUSTION_RULES.PHB).disadvantage[family];
}

// Keep both sides until the last source (including gestures) has been added.
// In particular a cancelled pair must still cancel a third source.
export function getD20Sources (state, type, {
	event = null, aggregate = state.aggregateModifiers?.(type), extra = null,
	advantage = false, disadvantage = false, attack = null,
} = {}) {
	const isAttack = type.startsWith("attack");
	const isSave = type.startsWith("save:") || type === "deathSave";
	const family = isAttack ? "attacks" : isSave ? "saves" : "checks";
	const activeAdvantage = attack && state.hasAdvantageFromStatesForAttack
		? state.hasAdvantageFromStatesForAttack(attack, type)
		: state.hasAdvantageFromStates?.(type);
	return {
		stateAdvantage: !aggregate?.removeAdvantage && !extra?.removeAdvantage
			&& !!(advantage || event?.shiftKey || aggregate?.advantage || extra?.advantage || activeAdvantage),
		stateDisadvantage: !aggregate?.removeDisadvantage && !extra?.removeDisadvantage
			&& !!(disadvantage || event?.ctrlKey || event?.metaKey || aggregate?.disadvantage || extra?.disadvantage
				|| state.hasDisadvantageFromStates?.(type) || state.hasStrainDisadvantage?.(type)
				|| hasExhaustionDisadvantage(state, family)),
	};
}

export function getInitiativeModifiers (state, appliedConditionalIds) {
	return state.aggregateModifiers("initiative", {additionalTypes: ["check:dex"], appliedConditionalIds});
}

export function getInitiativeRoll (state, event, probe, picked) {
	const aggregate = picked ? getInitiativeModifiers(state, picked.appliedConditionalIds) : probe;
	const sources = getD20Sources(state, "check:dex", {
		event,
		aggregate,
		advantage: state.hasAdvantageFromStates("initiative"),
		disadvantage: state.hasDisadvantageFromStates("initiative"),
	});
	return {sources, mod: state.getInitiative() + aggregate.bonus - probe.bonus, aggregate};
}
