import {getEncounterEffectiveMonster, getStatblockKey} from "../../encounterworkspace-state.js";
import {ENCOUNTER_DAMAGE_SOURCES, ENCOUNTER_DAMAGE_TYPES, getEncounterDamageForMonster} from "../../encounterworkspace-damage.js";
import {getEncounterIsMinion} from "../../encounterworkspace-minions.js";
import {getCockpitExtraDefensesGetter} from "../rules.js";
import {applyCockpitDamageToDraft} from "./act-damage-model.js";

const sum = values => {
	const total = values.reduce((a, b) => a + b, 0);
	if (!Number.isSafeInteger(total)) throw new Error("The damage total exceeds the supported whole-number range.");
	return total;
};
const isRecord = value => value && typeof value === "object" && !Array.isArray(value);

export function getCockpitOverkillInputKey (request) {
	return JSON.stringify(["initialId", "extraIds", "weaponKind", "confirmedHit", "opportunity", "range", "geometryConfirmed", "components", "isCrit"]
		.map(key => request[key] ?? null));
}

export function getCockpitOverkillIneligibleReason (instance, initial = null) {
	if (!instance) return "This target no longer exists.";
	if (!getEncounterIsMinion(getEncounterEffectiveMonster(instance))) return "Not an effective minion.";
	if (instance.defeated || instance.hp.current === 0) return "Already defeated or at 0 HP.";
	if (instance.hp.current == null || instance.hp.max == null) return "Set current and maximum HP first.";
	if (!Number.isSafeInteger(instance.hp.max) || instance.hp.max <= 0) return "Overkill requires positive whole-number HPmax; resolve fractional HPmax manually.";
	if (initial && getStatblockKey(instance) !== getStatblockKey(initial)) return "Different effective statblock.";
	return null;
}

function getComponents (components) {
	if (!Array.isArray(components) || !components.length) throw new Error("Enter at least one typed damage component.");
	const grouped = new Map();
	for (const component of components) {
		if (!isRecord(component) || !Number.isSafeInteger(component.amount) || component.amount < 0
			|| !ENCOUNTER_DAMAGE_TYPES.includes(component.damageType)
			|| !ENCOUNTER_DAMAGE_SOURCES.includes(component.source)) throw new Error("Choose whole-number damage, a known type and a defense source for every component.");
		const key = `${component.damageType}:${component.source}`;
		const prior = grouped.get(key);
		grouped.set(key, {...component, key, amount: sum([prior?.amount || 0, component.amount])});
	}
	const out = [...grouped.values()];
	sum(out.map(it => it.amount));
	return out;
}

/** Flee Mortals pp10-11; defended carry/type splits are explicit DM adjudications, not inferred source rules. */
export function applyCockpitOverkillToDraft (draft, request) {
	const {initialId, extraIds, weaponKind, confirmedHit, opportunity, range, geometryConfirmed,
		decisions = {}, allocations = {}, conventions = {}, traitRulings = {}, settings = {}, log = () => {}} = request;
	if (!["melee", "ranged"].includes(weaponKind) || confirmedHit !== true || opportunity !== false) {
		throw new Error("Overkill requires a confirmed melee or ranged weapon hit, not an opportunity attack.");
	}
	if (!Number.isSafeInteger(range) || range <= 0 || geometryConfirmed !== true) {
		throw new Error("Enter weapon reach or short range and confirm every extra is in the required reach or line.");
	}
	if (!Array.isArray(extraIds) || new Set([initialId, ...extraIds]).size !== extraIds.length + 1) throw new Error("Choose one initial target and distinct ordered extras.");
	if (![decisions, allocations, conventions, traitRulings].every(isRecord)) throw new Error("Overkill review decisions must be explicit.");
	const ids = [initialId, ...extraIds];
	const initial = draft.instances.find(it => it.id === initialId);
	for (const id of ids) {
		const reason = getCockpitOverkillIneligibleReason(draft.instances.find(it => it.id === id), initial);
		if (reason) throw new Error(`${id}: ${reason}`);
	}
	let pool = getComponents(request.components);
	let next = draft;
	const results = [];
	const receipt = {steps: [], unusedIds: [], unspentCarry: 0, weaponKind, range};
	const block = unresolved => {
		const error = new Error("Review overkill damage before applying any part of this attack.");
		error.unresolved = unresolved;
		throw error;
	};
	try {
		for (const [index, id] of ids.entries()) {
			if (index && !sum(pool.map(it => it.amount))) {
				receipt.unusedIds = ids.slice(index);
				break;
			}
			const instance = next.instances.find(it => it.id === id);
			const extraDefenses = getCockpitExtraDefensesGetter(next, settings);
			const unresolved = [];
			const components = pool.map(component => {
				const calculation = component.amount ? getEncounterDamageForMonster({
					monster: getEncounterEffectiveMonster(instance),
					amount: component.amount,
					damageType: component.damageType,
					source: component.source,
					decisions: decisions[id] || {},
					extraDefenses: extraDefenses(instance, component.damageType),
				}) : {damage: 0, defenses: {}, unresolved: []};
				unresolved.push(...calculation.unresolved.map(it => ({...it, id, kind: "defense"})));
				return {...component, raw: component.amount, adjusted: calculation.damage, defenses: calculation.defenses};
			});
			if (unresolved.length) block(unresolved.filter((it, ix, all) => all.findIndex(other => other.key === it.key) === ix));
			const adjustedTotal = sum(components.map(it => it.adjusted));
			const hpMax = instance.hp.max;
			const applied = index ? Math.min(adjustedTotal, hpMax) : adjustedTotal;
			const carry = Math.max(0, adjustedTotal - hpMax);
			const step = {id, raw: sum(pool.map(it => it.amount)), adjusted: adjustedTotal, applied, hpMax, carry, components};
			receipt.steps.push(step);
			const positive = components.filter(it => it.adjusted > 0);
			const signature = JSON.stringify(step);
			const defended = components.some(it => Object.values(it.defenses).some(Boolean));
			const needsConvention = index ? positive.length > 1 || defended : defended && carry > 0 && ids.length > 1;
			if (needsConvention && conventions[id] !== signature) {
				block([{id,
					key: "overkill:convention",
					kind: "convention",
					signature,
					step,
					defense: "DM spill convention",
					note: index
						? "Confirm these exact numbers: defenses on incoming spill, then HPmax cap, then adjusted carry. The source does not define defended spill ordering."
						: "Confirm this defended hit's adjusted excess as outgoing spill. The initial hit takes full adjusted damage. The source does not define defended spill ordering."}]);
			}
			let outgoing = components.map(it => ({key: it.key, damageType: it.damageType, source: it.source, amount: 0}));
			if (carry && index < ids.length - 1) {
				if (positive.length === 1) {
					outgoing = outgoing.map(it => ({...it, amount: it.key === positive[0].key ? carry : 0}));
				} else {
					const allocation = allocations[id];
					if (!isRecord(allocation)) {
						block([{id,
							key: "overkill:allocation",
							kind: "allocation",
							carry,
							components,
							defense: "Mixed overkill allocation",
							note: `Allocate exactly ${carry} outgoing damage by type/source. No leftover type is inferred.`}]);
					}
					if (Object.keys(allocation).some(key => !components.some(it => it.key === key))
						|| components.some(it => !Number.isSafeInteger(allocation[it.key]) || allocation[it.key] < 0 || allocation[it.key] > it.adjusted)
						|| sum(Object.values(allocation)) !== carry) throw new Error(`Allocate exactly ${carry} damage, bounded by each adjusted component.`);
					outgoing = outgoing.map(it => ({...it, amount: allocation[it.key]}));
				}
			}
			step.outgoing = outgoing;
			if (index === ids.length - 1) receipt.unspentCarry = carry;
			// The typed calculation has already happened. Core owns defeat, temporary HP, concentration and trait rulings.
			const out = applyCockpitDamageToDraft(next, {amount: applied,
				damageContext: {kind: "attack"},
				targetIds: [id],
				traitRulings,
				settings,
				isCrit: index === 0 && !!request.isCrit,
				log});
			if (out.skippedIds.length || out.results.length !== 1) throw new Error("An overkill target could not receive damage. Nothing has been applied.");
			next = out.state;
			results.push({...out.results[0], adjustedDamage: adjustedTotal, overkill: step});
			pool = outgoing;
		}
		return {state: next, results, skippedIds: [], receipt};
	} catch (error) {
		error.overkillReceipt = receipt;
		throw error;
	}
}
