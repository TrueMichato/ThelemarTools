import {
	EncounterWorkspaceState,
	getEncounterAreMembersCompatible,
	getEncounterEffectiveMonster,
	getEncounterSharedGroup,
	getEncounterTurnParticipants,
} from "../../encounterworkspace-state.js";
import {getEncounterIsMinion} from "../../encounterworkspace-minions.js";
import {getEncounterIsDefeated} from "../../encounterworkspace-party.js";
import {ENCOUNTER_DAMAGE_SOURCES, ENCOUNTER_DAMAGE_TYPES, getEncounterDamageForMonster} from "../../encounterworkspace-damage.js";
import {getEncounterAttackOptions, getEncounterRollModifier, rollEncounterD20, rollEncounterDice} from "../../encounterworkspace-rollbreakdown.js";
import {applyEncounterCondition} from "../../encounterworkspace-conditions-rules.js";
import {getCockpitContributorGetter, getCockpitExtraDefensesGetter, getCockpitShellDerived} from "../rules.js";
import {applyCockpitDamageToDraft} from "./act-damage-model.js";

const fail = message => { throw new Error(message); };
const whole = (value, label, {negative = false} = {}) => {
	if (!Number.isSafeInteger(value) || (!negative && value < 0)) fail(`${label} must be a supported whole number.`);
	return value;
};
const sum = values => whole(values.reduce((a, b) => a + b, 0), "Total", {negative: true});
const component = (amount, damageType) => {
	whole(amount, "Static damage");
	if (!ENCOUNTER_DAMAGE_TYPES.includes(damageType)) fail("Choose a known damage type.");
	return {amount, damageType};
};
const labelOf = instance => `${instance.label || getEncounterEffectiveMonster(instance)._displayName || getEncounterEffectiveMonster(instance).name} [${instance.id}]`;
const sourceKey = part => JSON.stringify([part.source, part.label, part.dice]);

export function parseCockpitMinionStaticDamage (text) {
	const plain = text.replace(/\{@damage\s+(\d+)(?:\|[^}]*)?\}/gi, "$1");
	const start = plain.split(/\{@h\}/i)[1];
	if (!start) return {components: [], needsManual: true, riders: text};
	const match = start.match(/^\s*(\d+)\s+([a-z]+)\s+damage((?:\s+plus\s+\d+\s+[a-z]+\s+damage)*)/i);
	if (!match) return {components: [], needsManual: true, riders: start.trim()};
	const tail = start.slice(match[0].length).trim();
	const needsManual = !!tail && !tail.startsWith(".");
	const parts = [...match[0].matchAll(/(\d+)\s+([a-z]+)\s+damage/gi)];
	if (parts.some(it => !ENCOUNTER_DAMAGE_TYPES.includes(it[2].toLowerCase()))) return {components: [], needsManual: true, riders: start.trim()};
	const components = parts.map(it => component(Number(it[1]), it[2].toLowerCase()));
	return {components, needsManual, riders: tail.replace(/^\.\s*/, "")};
}

/** Only enumerates current group-attack entries; the primary hit clause is distinct from secondary prose. */
export function getCockpitMinionGroupActions (monster) {
	return ["action"].flatMap(section => (monster?.[section] || []).flatMap((entry, index) => {
		if (!/\(group attack\)/i.test(entry.name || "")) return [];
		const [attack] = getEncounterAttackOptions({[section]: [entry]});
		if (!attack) return [];
		const text = (entry.entries || []).map(it => typeof it === "string" ? it : JSON.stringify(it)).join(" ");
		const modes = [...text.matchAll(/\{@atk\s+([^}]+)\}/gi)].flatMap(it => it[1].toLowerCase().split(",").map(mode => mode.trim()));
		return [{...attack,
			melee: attack.melee || modes.includes("mp"),
			ranged: attack.ranged || modes.includes("rp"),
			...parseCockpitMinionStaticDamage(text),
			text,
			entry,
			key: JSON.stringify([section, index, entry.name, entry.entries]),
			source: monster.source,
			page: monster.page}];
	}));
}

export function parseCockpitMinionManualDamage (text) {
	if (!text?.trim()) fail("Enter static damage, such as 2 bludgeoning, 2 acid.");
	return text.split(",").map(part => {
		const match = part.trim().match(/^(\d+)\s+([a-z]+)$/i);
		if (!match) fail("Use whole-number static damage and a type for each component.");
		return component(Number(match[1]), match[2].toLowerCase());
	});
}

function getParticipants (state, form, settings) {
	const ids = form.memberIds;
	if (!Array.isArray(ids) || ids.length < 1 || ids.length > 5 || new Set(ids).size !== ids.length) fail("Select one to five distinct minions.");
	const members = ids.map(id => state.instances.find(it => it.id === id));
	if (members.some(it => !it || it.kind === "party" || !getEncounterIsMinion(getEncounterEffectiveMonster(it)) || getEncounterIsDefeated(it))) fail("A selected member is missing, defeated, or not an eligible minion. Choose participants again.");
	if (!getEncounterAreMembersCompatible(state, ids)) fail("Participants must have identical effective statblocks.");
	if (members.some(it => getCockpitShellDerived(state, it, settings).derived.incapacitated.length)) fail("An incapacitated minion cannot use an action or reaction.");
	if (!["normal", "opportunity"].includes(form.kind)) fail("Choose Normal or Opportunity attack.");
	const entries = members.map(it => getEncounterTurnParticipants(state, it.id, {isEligible: member => !getEncounterIsDefeated(member)}));
	if (entries.some((entry, ix) => !entry.eligibleMemberIds.includes(ids[ix]))) fail("A participant is no longer eligible for its canonical turn.");
	if (form.kind === "normal" && new Set(entries.map(it => it.entryId)).size !== 1) fail("Normal group attacks require one canonical shared turn. Equal initiative is not a shared turn.");
	const bands = members.map(it => getEncounterSharedGroup(state, it.id)?.id || null);
	if (form.kind === "opportunity" && bands.some(Boolean) && new Set(bands).size !== 1) fail("An opportunity attack cannot mix explicit bands or a band with individual minions.");
	return {members, entries};
}

function getMemberModifier (state, instance, action, target, form, settings) {
	const confirm = form.confirmations?.[instance.id] || {};
	const getter = getCockpitContributorGetter(state, settings);
	const contributors = getter(instance, {kind: "attack", attack: action, targetId: target?.id, ranged: form.attackMode === "ranged"});
	// The generic condition provider cannot know per-attacker proximity to a prone target.
	if (target?.conditions.includes("prone")) {
		for (const key of ["advantage", "disadvantage"]) contributors[key] = contributors[key].filter(it => !/^target prone$/i.test(it.label));
		if (confirm.proximity === "within5") contributors.advantage.push({label: "Target prone within 5 ft.", source: "condition:prone"});
		else if (confirm.proximity === "farther") contributors.disadvantage.push({label: "Target prone beyond 5 ft.", source: "condition:prone"});
	}
	if (target && (getCockpitShellDerived(state, target, settings).derived.incapacitated.length || getCockpitShellDerived(state, target, settings).derived.speed.walk === 0)) {
		for (const key of ["advantage", "disadvantage"]) contributors[key] = contributors[key].filter(it => !/^target dodging$/i.test(it.label));
	}
	if (form.attackMode === "ranged" && confirm.longRange) contributors.disadvantage.push({label: "Confirmed long range", source: "manual:range"});
	const modifier = getEncounterRollModifier({instance, query: {kind: "attack", attack: action, bonus: action.bonus, ranged: form.attackMode === "ranged"}, getContributors: () => contributors});
	if (confirm.mode && confirm.mode !== "auto") {
		if (!["normal", "advantage", "disadvantage"].includes(confirm.mode) || !confirm.reason?.trim()) fail("A manual member mode needs an explicit reason.");
		modifier.mode = confirm.mode;
	}
	const damage = getter(instance, {kind: "damage", attack: action, targetId: target?.id});
	return {...modifier, id: instance.id, label: labelOf(instance), damage};
}

export function getCockpitMinionGroupPreview (state, form, settings = {}) {
	const {members, entries} = getParticipants(state, form, settings);
	const actions = members.map(it => getCockpitMinionGroupActions(getEncounterEffectiveMonster(it)));
	const action = actions.flat().find(it => it.key === form.actionKey);
	if (!action || actions.some(list => !list.some(it => it.key === form.actionKey))) fail("Choose a group-attack action shared by every current participant.");
	if (!["melee", "ranged"].includes(form.attackMode) || !action[form.attackMode]) fail("Choose a supported melee or ranged mode.");
	if (form.kind === "opportunity" && form.attackMode !== "melee") fail("Group opportunity attacks must be melee.");
	if (!ENCOUNTER_DAMAGE_SOURCES.includes(form.source)) fail("Choose an explicit damage source.");
	const target = form.targetId ? state.instances.find(it => it.id === form.targetId) : null;
	if (form.targetId && (!target || members.some(it => it.id === target.id))) fail("Choose an existing target that is not a participant.");
	if (!target && !form.targetName?.trim()) fail("Name the untracked DM target or select a tracked target.");
	const targetLabel = target ? labelOf(target) : form.targetName.trim();
	const ac = form.ac === "" || form.ac == null ? target ? getCockpitShellDerived(state, target, settings).derived.ac.value : null : whole(Number(form.ac), "Target AC");
	const modifiers = members.map(it => getMemberModifier(state, it, action, target, form, settings));
	const modes = modifiers.map(it => it.mode);
	const mode = modes.every(it => it === "advantage") ? "advantage" : modes.every(it => it === "disadvantage") ? "disadvantage" : "normal";
	const different = new Set(modifiers.map(it => it.modifier)).size !== 1;
	const modifier = form.modifier === "" || form.modifier == null ? different ? null : modifiers[0].modifier : whole(Number(form.modifier), "Shared attack modifier", {negative: true});
	const reviewedDice = modifiers.flatMap((modifier, index) => modifier.dice.map(die => {
		const effect = members[index].effects?.find(it => `effect:${it.id}` === die.source);
		const source = effect?.key && effect.key !== "custom" ? `preset:${effect.key}` : die.source;
		return {...die, source};
	}));
	const dice = [...new Map(reviewedDice.map(it => [sourceKey(it), {...it, key: sourceKey(it)}])).values()];
	const components = form.manualDamage?.trim() ? parseCockpitMinionManualDamage(form.manualDamage) : action.components;
	const perType = [...components.reduce((map, it) => map.set(it.damageType, sum([map.get(it.damageType) || 0, it.amount])), new Map())]
		.map(([damageType, amount]) => ({damageType, base: amount, amount: whole(amount * members.length, "Multiplied damage")}));
	const groupBonus = members.length > 1 ? members.length : 0;
	const out = {members, entries, action, target, targetLabel, ac, modifiers, modifier, different, dice, mode, perType, groupBonus};
	out.fingerprint = JSON.stringify({
		ids: members.map(it => it.id),
		action: form.actionKey,
		kind: form.kind,
		attackMode: form.attackMode,
		source: form.source,
		target: [target?.id, targetLabel, ac],
		modifiers,
		modifier,
		dice,
		mode,
		perType,
		groupBonus,
		confirmations: form.confirmations,
		sameEvent: form.sameEvent,
		review: form.review,
		damageReason: form.damageReason,
		modifierReason: form.modifierReason,
		diceChoices: form.diceChoices,
		onHitCondition: form.onHitCondition,
		conditionReason: form.conditionReason,
		settings,
	});
	return out;
}

function validateReview (preview, form) {
	for (const member of preview.members) {
		const confirm = form.confirmations?.[member.id];
		if (!confirm?.reach || !confirm.economy || !confirm.modifiers) fail(`Confirm reach/range, action/reaction and applicable modifiers for ${labelOf(member)}.`);
		if (preview.target?.conditions.includes("prone") && !["within5", "farther"].includes(confirm.proximity)) fail("Confirm each participant's proximity to the prone target.");
		if (!["none", "half", "threeQuarters", "obscured"].includes(confirm.cover)) fail("Confirm each participant's cover/concealment category.");
	}
	if (new Set(preview.members.map(it => form.confirmations[it.id].cover)).size !== 1) fail("Mixed cover or concealment requires separate group attacks.");
	if (form.kind === "opportunity" && !form.sameEvent) fail("Confirm the same creature provoked all these reactions at the same time.");
	if (!form.review?.source || !form.review.ac || !form.review.responses) fail("Review the source riders, target AC/defenses and target responses before rolling.");
	if (preview.modifier == null) fail("Different participant modifiers require an explicit shared modifier.");
	if ((preview.different || (form.modifier !== "" && form.modifier != null)) && !form.modifierReason?.trim()) fail("Explain the DM's collective modifier ruling.");
	if (!preview.perType.length || ((preview.action.needsManual || form.manualDamage?.trim()) && !form.damageReason?.trim())) fail("Resolve the static hit damage explicitly and record the source ruling.");
	if (preview.action.needsManual && !form.manualDamage?.trim()) fail("This hit clause needs DM-resolved static damage.");
	if (preview.modifiers.some(it => it.autoFail)) fail("A selected participant cannot make this attack. Resolve its auto-failure source first.");
	if (preview.modifiers.some(it => it.notes.some(note => note.source === "error")) && (!form.modifierReason?.trim() || form.modifier === "" || form.modifier == null)) fail("A modifier provider failed. Enter an explicit collective modifier and reason.");
	for (const die of preview.dice) {
		const choice = form.diceChoices?.[die.key];
		if (typeof choice?.include !== "boolean" || !choice.reason?.trim()) fail(`Review whether ${die.label} (${die.dice}) applies once to this collective attack.`);
	}
	if (preview.modifiers.some(it => it.damage.bonuses.length) && !form.damageReason?.trim()) fail("Damage modifiers require an explicit static-damage ruling; no damage bonus is silently applied.");
	if (form.onHitCondition && !form.conditionReason?.trim()) fail("An adjudicated on-hit condition needs a reason.");
}

export function rollCockpitMinionGroupAttack (state, form, settings = {}, rng = Math.random) {
	const preview = getCockpitMinionGroupPreview(state, form, settings);
	validateReview(preview, form);
	const d20 = rollEncounterD20({mode: preview.mode, rng});
	const bonusDice = preview.dice.filter(it => form.diceChoices[it.key].include).map(it => ({...it, rolled: rollEncounterDice(it.dice, rng)}));
	const total = sum([d20.natural, preview.modifier, preview.groupBonus, ...bonusDice.map(it => it.rolled.total)]);
	return {...d20, bonusDice, modifier: preview.modifier, groupBonus: preview.groupBonus, total, fingerprint: preview.fingerprint, isCrit: false};
}

function validateRoll (preview, form, rolled) {
	validateReview(preview, form);
	if (!rolled || rolled.fingerprint !== preview.fingerprint) fail("Attack inputs changed. Review and roll again.");
	const count = preview.mode === "normal" ? 1 : 2;
	if (rolled.mode !== preview.mode || !Array.isArray(rolled.rolls) || rolled.rolls.length !== count || rolled.rolls.some(it => !Number.isInteger(it) || it < 1 || it > 20)) fail("Invalid retained attack dice.");
	const natural = preview.mode === "advantage" ? Math.max(...rolled.rolls) : preview.mode === "disadvantage" ? Math.min(...rolled.rolls) : rolled.rolls[0];
	const included = preview.dice.filter(it => form.diceChoices[it.key].include);
	if (!Array.isArray(rolled.bonusDice) || included.length !== rolled.bonusDice.length) fail("Retained modifier dice changed.");
	rolled.bonusDice.forEach((it, ix) => {
		if (it.key !== included[ix].key) fail("Retained modifier source changed.");
		let cursor = 0;
		const dice = it.rolled?.rolls;
		if (!Array.isArray(dice)) fail("Invalid retained modifier dice.");
		const template = rollEncounterDice(included[ix].dice, () => 0);
		const facesByDie = template.terms.flatMap(term => term.rolls?.map(() => Number(term.dice.split("d")[1])) || []);
		const replay = rollEncounterDice(included[ix].dice, () => {
			const faces = facesByDie[cursor];
			const value = dice[cursor++];
			if (!Number.isInteger(value) || value < 1 || value > faces) fail("Invalid retained modifier die.");
			return (value - 1 + 0.001) / faces;
		});
		if (cursor !== dice.length || JSON.stringify(replay) !== JSON.stringify(it.rolled)) fail("Invalid retained modifier result.");
	});
	if (rolled.natural !== natural || rolled.isCrit !== false || rolled.total !== sum([natural, preview.modifier, preview.groupBonus, ...rolled.bonusDice.map(it => it.rolled.total)])) fail("Invalid retained attack total.");
}

export function getCockpitMinionGroupHit (preview, rolled, form) {
	if (rolled.natural === 1) return false;
	if (rolled.natural === 20) return true;
	if (preview.ac != null) return rolled.total >= preview.ac;
	if (!["hit", "miss"].includes(form.verdict)) fail("Choose the DM's hit/miss ruling for a target without AC.");
	return form.verdict === "hit";
}

export function getCockpitMinionGroupReceipt (preview, rolled, form, adjusted = []) {
	return `${form.kind === "opportunity" ? "Opportunity" : "Normal"} minion attack: ${preview.action.name}; ${preview.members.map(labelOf).join(", ")}; ${preview.entries.map(it => it.entryId).filter((it, ix, all) => all.indexOf(it) === ix).join(", ")} -> ${preview.targetLabel}. `
		+ `d20 [${rolled.rolls.join(", ")}], ${preview.modifier >= 0 ? "+" : ""}${preview.modifier}, group +${preview.groupBonus}${rolled.bonusDice.map(it => `, ${it.label} ${it.dice}=${it.rolled.total}`).join("")} = ${rolled.total}; ${getCockpitMinionGroupHit(preview, rolled, form) ? "hit" : "miss"}; no critical hits. `
		+ `Static damage: ${preview.perType.map(it => `${it.base} x${preview.members.length} = ${it.amount} ${it.damageType}`).join(" + ")}${adjusted.length ? `; defended: ${adjusted.map(it => `${it.damage} ${it.damageType}`).join(" + ")}` : ""}. `
		+ `Source ${preview.action.source}${preview.action.page ? ` p. ${preview.action.page}` : ""}; ${form.source}. `
		+ `DM confirmed range, economy, cover, AC and applicable modifiers. ${[form.modifierReason, form.damageReason, form.conditionReason, ...preview.members.map(it => form.confirmations[it.id].reason), ...Object.values(form.diceChoices || {}).map(it => it.reason)].filter(Boolean).join("; ")} `
		+ `Secondary riders and target responses remain manual.${preview.target ? "" : " Untracked target: receipt only; HP and defenses not applied."}`;
}

/** Defend all types first, then reuse ONE damage event, never one event per type. */
export function applyCockpitMinionGroupToDraft (draft, {form, rolled, settings = {}, decisions = {}, traitRulings, log = () => {}}) {
	const preview = getCockpitMinionGroupPreview(draft, form, settings);
	validateRoll(preview, form, rolled);
	const isHit = getCockpitMinionGroupHit(preview, rolled, form);
	if (!isHit || !preview.target) {
		log("roll", getCockpitMinionGroupReceipt(preview, rolled, form));
		return {state: draft, results: [], skippedIds: [], amount: 0, isHit, receiptOnly: true};
	}
	if (preview.target.hp?.max == null || preview.target.hp.current == null) fail("Set the tracked target's HP before applying this attack.");
	const getExtraDefenses = getCockpitExtraDefensesGetter(draft, settings);
	const adjusted = preview.perType.map(it => ({...it,
		...getEncounterDamageForMonster({
			monster: getEncounterEffectiveMonster(preview.target),
			amount: it.amount,
			damageType: it.damageType,
			source: form.source,
			decisions: decisions[preview.target.id] || {},
			extraDefenses: getExtraDefenses(preview.target, it.damageType),
		})}));
	const unresolved = adjusted.flatMap(it => it.unresolved.map(question => ({...question, id: preview.target.id, note: `${it.damageType}: ${question.note}`})));
	if (unresolved.length) {
		const error = new Error("Review all conditional damage defenses before applying the group attack.");
		error.unresolved = unresolved;
		throw error;
	}
	const amount = whole(sum(adjusted.map(it => it.damage)), "Defended damage");
	const out = applyCockpitDamageToDraft(draft, {amount, source: form.source, damageContext: {kind: "attack"}, targetIds: [preview.target.id], traitRulings, settings, log, isCrit: false});
	if (out.skippedIds.length) fail("The tracked target cannot receive this attack outcome.");
	if (form.onHitCondition) applyEncounterCondition(out.state, {targetIds: [preview.target.id], condition: form.onHitCondition, source: form.conditionReason, ruleset: settings.ruleset, log});
	log("roll", getCockpitMinionGroupReceipt(preview, rolled, form, adjusted), {targets: [preview.target.id]});
	return {...out, state: EncounterWorkspaceState.validate(out.state), amount, adjusted, isHit, receiptOnly: false};
}
