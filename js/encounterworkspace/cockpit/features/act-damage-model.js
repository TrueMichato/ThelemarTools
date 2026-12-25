import {EncounterWorkspaceState, getEncounterEffectiveMonster} from "../../encounterworkspace-state.js";
import {getEncounterSaveDamageBatches} from "../../encounterworkspace-massroll.js";
import {applyEncounterDeathSaveDamage} from "../../encounterworkspace-deathsaves.js";
import {applyEncounterCondition} from "../../encounterworkspace-conditions-rules.js";
import {endEncounterConcentration, getEncounterConcentration, getEncounterConcentrationDc} from "../../encounterworkspace-fx.js";
import {getCockpitExtraDefensesGetter} from "../rules.js";

const noop = () => {};
const getTraitText = value => {
	if (typeof value === "string") return value;
	if (Array.isArray(value)) return value.map(getTraitText).join(" ");
	return value && typeof value === "object" ? [value.name, getTraitText(value.entries), getTraitText(value.items)].filter(Boolean).join(" ") : "";
};

/** Only nominates prose for DM review; it never executes a trait's name or contents. */
export function getCockpitMinionSourceTraits (instance) {
	const monster = getEncounterEffectiveMonster(instance);
	return ["trait", "action", "bonus", "reaction"].flatMap(key => monster[key] || []).filter(it => it.name?.trim().toLowerCase() !== "minion"
		&& /\b(?:0|zero)\s+(?:hit points?|hp)\b|\b(?:drops?|reduced|falls?)\b.{0,30}\b(?:0|zero)\b|\b(?:dies|death|slain)\b/i.test(getTraitText(it.entries)));
}

function applyMinionVerdict (draft, result, ruling, settings, log) {
	const instance = draft.instances.find(it => it.id === result.id);
	const traits = getCockpitMinionSourceTraits(instance);
	if (traits.length && !ruling) {
		const error = new Error("Review source traits before defeating this minion.");
		error.minionTraits = [{id: instance.id, name: instance.label || instance.monster.name, source: getEncounterEffectiveMonster(instance).source, traits, maxHp: instance.hp.max}];
		throw error;
	}
	if (ruling && (!["standard", "restore", "actAtZeroUntilOwnTurnEnd"].includes(ruling.kind)
		|| !traits.some(it => it.name === ruling.traitName))) throw new Error("Choose an explicit ruling from this minion's current source traits.");
	instance.minionRuling = null;
	instance.deathSaves = null;
	instance.defeated = true;
	if (ruling?.kind === "restore") {
		if (!Number.isSafeInteger(ruling.hp) || ruling.hp < 1 || ruling.hp > instance.hp.max) throw new Error("Choose valid restored minion HP.");
		instance.hp = {...instance.hp, current: ruling.hp};
		instance.defeated = false;
	} else if (ruling?.kind === "actAtZeroUntilOwnTurnEnd") {
		instance.defeated = false;
		instance.minionRuling = {kind: ruling.kind, traitName: ruling.traitName};
	}
	// A DM's restoration does not undo the reduction-to-zero concentration break.
	if (getEncounterConcentration(instance)) endEncounterConcentration(draft, instance.id, {reason: "reduced to 0 HP", log});
	if (ruling?.conditions != null) {
		if (!Array.isArray(ruling.conditions) || new Set(ruling.conditions).size !== ruling.conditions.length) throw new Error("Choose valid source-trait conditions.");
		for (const condition of ruling.conditions) applyEncounterCondition(draft, {targetIds: [instance.id], condition, source: ruling.traitName, ruleset: settings.ruleset, log});
	}
	log("damage", `${instance.label || instance.monster.name}: ${ruling ? `${ruling.traitName} — ${ruling.kind}` : "Minion defeated"}. Review any revival, expiry or triggered effect manually.`, {target: instance.id});
}

/** Returns a new private draft; never commits, saves, emits hooks or publishes intermediate batches. */
export function applyCockpitDamageToDraft (draft, {amount, damageType, source, damageContext, decisions, targetIds, traitRulings = {}, settings = {}, isCrit = false, log = noop}) {
	const args = {amount, damageType, source, damageContext, decisions, targetIds, getExtraDefenses: getCockpitExtraDefensesGetter(draft, settings)};
	const out = damageType
		? EncounterWorkspaceState.withTypedDamage(draft, args)
		: EncounterWorkspaceState.withHpOperation(draft, {...args, damageContext: damageContext || {kind: ["magicalAttack", "nonmagicalAttack"].includes(source) ? "attack" : "unspecified"}, operation: {mode: "delta", value: -amount}});
	const next = out.state;
	const requests = [];
	for (const result of out.results) {
		if (result.minionDefeated) {
			if (draft.instances.find(it => it.id === result.id)?.defeated && result.before.current === 0) continue;
			try {
				applyMinionVerdict(next, result, traitRulings[result.id], settings, log);
			} catch (error) {
				if (!error.minionTraits) throw error;
				requests.push(...error.minionTraits);
			}
		} else {
			const leftover = result.damage - Math.max(0, result.before.temp - result.after.temp);
			applyEncounterDeathSaveDamage(next, {id: result.id, damage: leftover, hpBefore: result.before.current, isCrit, monsterDeathSaves: settings.monsterDeathSaves, ruleset: settings.ruleset, log});
		}
		const instance = next.instances.find(it => it.id === result.id);
		result.after = {...instance.hp};
		result.concentrationDc = result.damage && getEncounterConcentration(instance) ? getEncounterConcentrationDc(result.damage) : null;
	}
	if (requests.length) {
		const error = new Error("Review source traits before applying damage.");
		error.minionTraits = requests;
		throw error;
	}
	return {...out, state: EncounterWorkspaceState.validate(next), notices: []};
}

export function applyCockpitSaveOutcomeToDraft (draft, {rolled, outcome, amount, source = "unspecified", decisions, traitRulings, settings = {}, log = noop}) {
	if (!outcome) throw new Error("Choose a save outcome.");
	if (!Number.isSafeInteger(amount) || amount < 0) throw new Error("Enter a non-negative whole-number damage amount.");
	const results = rolled?.results;
	if (!Array.isArray(results) || results.some(it => typeof it.success !== "boolean" || !draft.instances.some(instance => instance.id === it.id))) throw new Error("Save targets changed or a save has no DC. Roll again.");
	let next = draft;
	const combined = [];
	const skippedIds = [];
	const batches = getEncounterSaveDamageBatches(draft, rolled, {amount: outcome.damage ? amount : 0, halfOnSuccess: outcome.halfOnSuccess});
	for (const batch of batches) {
		const out = applyCockpitDamageToDraft(next, {...batch, targetIds: batch.ids, damageType: outcome.damageType, source, decisions, traitRulings, settings, log});
		next = out.state;
		combined.push(...out.results);
		skippedIds.push(...out.skippedIds);
	}
	if (skippedIds.length) throw new Error("Some save targets have HP unset. Set their HP and retry the same outcome.");
	const conditionIds = outcome.condition ? results.filter(it => !it.success).map(it => it.id) : [];
	if (conditionIds.length) applyEncounterCondition(next, {targetIds: conditionIds, condition: outcome.condition, rounds: outcome.rounds ?? undefined, ruleset: settings.ruleset, log});
	return {state: EncounterWorkspaceState.validate(next), results: combined, conditionIds, skippedIds, notices: []};
}
