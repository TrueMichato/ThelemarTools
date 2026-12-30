import {EXHAUSTION_RULES, getExhaustionEffects} from "../partytracker/partytracker-engine.js";
import {CharacterSheetClassUtils} from "./charactersheet-class-utils.js";

export function hasExhaustionDisadvantage (state, family) {
	return state.getExhaustionRules?.() === "2014"
		&& getExhaustionEffects(state.getExhaustion(), EXHAUSTION_RULES.PHB).disadvantage[family];
}

export function getExhaustionLabel (level, rules) {
	if (!Number.isFinite(level) || !rules) return null;
	return `Exhaustion ${level} (${rules === "thelemar" ? "Thelemar" : rules})`;
}

// Keep both sides until the last source (including gestures) has been added.
// In particular a cancelled pair must still cancel a third source.
export function getD20Sources (state, type, {
	event = null, aggregate = state.aggregateModifiers?.(type), extra = null,
	advantage = false, disadvantage = false, attack = null, explain = false,
} = {}) {
	const isAttack = type.startsWith("attack");
	const isSave = type.startsWith("save:") || type === "deathSave";
	const family = isAttack ? "attacks" : isSave ? "saves" : "checks";
	const modeSources = explain && Array.isArray(aggregate?.modeSources) ? [...aggregate.modeSources] : null;
	const activeAdvantage = attack && state.hasAdvantageFromStatesForAttack
		? state.hasAdvantageFromStatesForAttack(attack, type, modeSources)
		: state.hasAdvantageFromStates?.(type, modeSources);
	const activeDisadvantage = state.hasDisadvantageFromStates?.(type, modeSources);
	const strain = state.hasStrainDisadvantage?.(type);
	const exhaustion = hasExhaustionDisadvantage(state, family);
	if (modeSources) {
		if (event?.shiftKey) modeSources.push({effect: "advantage", source: "Shift"});
		if (event?.ctrlKey) modeSources.push({effect: "disadvantage", source: "Ctrl"});
		if (event?.metaKey) modeSources.push({effect: "disadvantage", source: "Command"});
		if (strain) modeSources.push({effect: "disadvantage", source: "Psionic Strain"});
		if (exhaustion) modeSources.push({effect: "disadvantage", source: getExhaustionLabel(state.getExhaustion(), state.getExhaustionRules())});
	}
	return {
		...(explain ? {modeSources} : {}),
		preventAdvantage: !!(aggregate?.removeAdvantage || extra?.removeAdvantage),
		stateAdvantage: !aggregate?.removeAdvantage && !extra?.removeAdvantage
			&& !!(advantage || event?.shiftKey || aggregate?.advantage || extra?.advantage || activeAdvantage),
		stateDisadvantage: !aggregate?.removeDisadvantage && !extra?.removeDisadvantage
			&& !!(disadvantage || event?.ctrlKey || event?.metaKey || aggregate?.disadvantage || extra?.disadvantage
				|| activeDisadvantage || strain || exhaustion),
	};
}

export function getInitiativeModifiers (state, appliedConditionalIds) {
	return state.aggregateModifiers("check:dex", {additionalTypes: ["initiative"], appliedConditionalIds});
}

export function getInitiativeRoll (state, event, probe, picked) {
	const aggregate = picked?.appliedConditionalIds.size ? getInitiativeModifiers(state, picked.appliedConditionalIds) : probe;
	const sources = getD20Sources(state, "check:dex", {
		event,
		aggregate,
		advantage: state.hasAdvantageFromStates("initiative"),
		disadvantage: state.hasDisadvantageFromStates("initiative"),
	});
	const selectedBonus = aggregate.bonus - probe.bonus;
	return {sources, mod: state.getInitiative() + selectedBonus, aggregate};
}

// Automatic feature saves have their own outcomes, not the ordinary save's
// post-roll prompts. Pass the resolved total to the existing transaction.
export function rollFeatureSave (page, state, ability, bonus, advantage = false) {
	const rollResult = page.rollD20(getD20Sources(state, `save:${ability}`, {advantage}));
	const penalty = state._getExhaustionD20Penalty();
	const total = rollResult.roll + bonus - penalty + (rollResult.thelemar_critBonus || 0);
	const breakdown = page.formatD20Breakdown(rollResult, bonus, penalty ? ` - ${penalty} (exhaustion)` : "");
	return {rollResult, total, breakdown};
}

export function rollDeathSave (page, state, event) {
	const sources = getD20Sources(state, "deathSave", {
		event,
		extra: state.aggregateModifiers?.("save:all"),
		advantage: state.hasAdvantageFromStates?.("save:all"),
		disadvantage: state.hasDisadvantageFromStates?.("save:all") || state.hasStrainDeathSaveDisadvantage?.(),
	});
	// Death saves have their own natural-face outcomes, never Thelemar +/-5.
	const rollResult = page.rollD20({...sources, isAttack: true});
	const calc = state.getFeatureCalculations?.() || {};
	const profBonus = calc.hasDeathSaveProficiency ? state.getProficiencyBonus() : 0;
	const penalty = state._getExhaustionD20Penalty();
	const total = rollResult.roll + profBonus - penalty;
	const natRange = calc.hasChampionSurvivorDefyDeath ? (calc.championSurvivorDeathSaveNatRange || 18) : 20;
	const subtitle = page.formatD20Breakdown?.(rollResult, profBonus, penalty ? ` - ${penalty} (exhaustion)` : "");
	return {rollResult, total, profBonus, penalty, natRange, subtitle};
}

export function getAttackMode (state, type, options = {}) {
	return CharacterSheetClassUtils.resolveD20Mode(getD20Sources(state, type, options));
}

export function isStandardWeaponAttack (attack, classification) {
	return classification?.kind === "weapon" && !attack.sourceSpell && attack.source !== "spell"
		&& !attack.sourceItem?._summonedSpell && attack.abilityMode !== "spellcasting";
}

// Pay only the picker rows, just like weapon flats. State dice are independent
// grants. Keep both results for post-attack interventions; never roll them again.
export function rollAttackBonusDice (page, attackType, selected) {
	const stateDice = page._rollStateDiceBonuses?.(attackType);
	const bonusDiceContributions = selected.filter(c => typeof c.bonusDie === "string" && c.bonusDie)
		.map(c => ({id: c.id, dice: c.bonusDie, source: c.sourceName || c.name, conditional: c.conditional}));
	const modifierDice = bonusDiceContributions.length ? page._rollModifierDiceBonuses({bonusDiceContributions}) : null;
	return {
		total: (stateDice?.total || 0) + (modifierDice?.total || 0),
		breakdownStr: [stateDice?.breakdownStr, modifierDice?.breakdownStr].filter(Boolean).join(" "),
		modifierParts: modifierDice?.parts || [],
	};
}

// A one-die reroll replaces the lower face, not the whole test. Preserve the
// other face and the original order for animation and history.
export function replaceLowerD20 (original, replacement, criticalRolls = false) {
	const pair = original.roll2 != null;
	const replaceFirst = !pair || original.roll1 <= original.roll2;
	const roll1 = replaceFirst ? replacement : original.roll1;
	const roll2 = replaceFirst ? original.roll2 : replacement;
	const roll = !pair ? roll1 : original.mode === "advantage" ? Math.max(roll1, roll2) : Math.min(roll1, roll2);
	return {...original, roll1, roll2, roll, thelemar_critBonus: criticalRolls ? (roll === 20 ? 5 : roll === 1 ? -5 : 0) : 0};
}

export function getSpellAttackRoll (state, event, probe, picked) {
	const aggregate = picked ? state.aggregateModifiers("attack:spell", {appliedConditionalIds: picked.appliedConditionalIds}) : probe;
	const sources = getD20Sources(state, "attack:spell", {event, aggregate});
	return {
		...sources,
		mode: CharacterSheetClassUtils.resolveD20Mode(sources),
		penalty: state._getExhaustionD20Penalty?.() || 0,
		conditionalBonus: picked ? aggregate.bonus - probe.bonus : 0,
	};
}
