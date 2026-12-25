export const ENCOUNTER_DAMAGE_CONTEXTS = Object.freeze(["unspecified", "attack", "failedSave", "passedSave", "other"]);
const CAUSE_KEY = "minion:attack-or-failed-save";

const isMinionName = value => typeof value === "string" && value.trim().toLowerCase() === "minion";

/** Call with the effective statblock, not a template record or the original source snapshot. */
export function getEncounterIsMinion (monster) {
	return (Array.isArray(monster?.type?.tags) && monster.type.tags.some(tag => isMinionName(tag?.tag ?? tag)))
		|| (Array.isArray(monster?.trait) && monster.trait.some(trait => isMinionName(trait?.name)));
}

export function getEncounterFixedHp (monster) {
	const average = monster?.hp?.average;
	if (typeof average === "number" && Number.isFinite(average) && average >= 0 && average <= Number.MAX_SAFE_INTEGER) return average;
	const special = monster?.hp?.special;
	if (typeof special !== "string" || !/^\d+$/.test(special.trim())) return null;
	const value = Number(special);
	return Number.isSafeInteger(value) ? value : null;
}

export function getEncounterDamageContext (damageContext, source) {
	if (damageContext != null && (!damageContext || typeof damageContext !== "object"
		|| Array.isArray(damageContext) || Object.keys(damageContext).some(key => key !== "kind")
		|| !ENCOUNTER_DAMAGE_CONTEXTS.includes(damageContext.kind))) throw new Error("Choose a known damage cause.");
	return damageContext || {kind: ["magicalAttack", "nonmagicalAttack"].includes(source) ? "attack" : "unspecified"};
}

export function getEncounterMinionDamageOutcome ({monster, hp, damage, damageContext, source, decisions = {}}) {
	if (!decisions || typeof decisions !== "object" || Array.isArray(decisions)) throw new Error("Damage defense decisions must be explicit.");
	const context = getEncounterDamageContext(damageContext, source);
	if (!getEncounterIsMinion(monster) || !damage) return {damage, minionDefeated: false, unresolved: [], damageContext: context};
	let kind = context.kind;
	if (kind === "unspecified") {
		const decision = decisions[CAUSE_KEY];
		if (decision == null) {
			return {
				damage: null,
				minionDefeated: false,
				damageContext: context,
				unresolved: [{key: CAUSE_KEY, defense: "Minion rule", note: "Was this damage caused by an attack or a failed saving throw?"}],
			};
		}
		if (typeof decision !== "boolean") throw new Error("Choose whether the Minion attack or failed-save rule applies.");
		kind = decision ? "attack" : "other";
	}
	const minionDefeated = ["attack", "failedSave"].includes(kind) || damage >= hp.max;
	return {damage: minionDefeated ? damage : 0, minionDefeated, unresolved: [], damageContext: {kind}};
}

export function validateEncounterMinionRuling (ruling) {
	if (ruling == null) return;
	if (typeof ruling !== "object" || Array.isArray(ruling)
		|| Object.keys(ruling).length !== 2 || !Object.hasOwn(ruling, "kind") || !Object.hasOwn(ruling, "traitName")
		|| ruling.kind !== "actAtZeroUntilOwnTurnEnd" || typeof ruling.traitName !== "string"
		|| !ruling.traitName.trim() || ruling.traitName !== ruling.traitName.trim() || ruling.traitName.length > 120) {
		throw new Error("The saved encounter contains an invalid minion ruling. It has not been changed.");
	}
}
