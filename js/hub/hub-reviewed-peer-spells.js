import {isReviewedHealingWordSpellRecord} from "./hub-healing-word-spells.js";

/**
 * Reviewed Group 1 peer-targeting spells (Prayer of Healing, Mass Cure Wounds, Heal, Lesser Restoration,
 * Greater Restoration). Each definition is the client mirror of a server template in
 * `server/src/semantic-operation-registry.js`; the server remains the authority. Only the parts a single
 * existing semantic operation can represent faithfully are applied; every unrepresented part is named in
 * `tableRules` (sent to the server as presentation, so it must stay within 500 characters) or
 * `unsupportedOptions` (shown as text, never as a choice).
 */
const _FLOOR = "If the total is below 1, the target regains 1 HP (Cure Wounds convention).";
const _SHARED_ROLL = "One roll applies to every approved target.";
const _NOT_CHECKED = "The server does not check these; consent does not prove eligibility.";

const _HEAL_FIXED_RULES = {
	PHB: `At the table, check 60-foot range and that you can see the target; PHB Heal has no effect on constructs or undead. ${_NOT_CHECKED} The campaign applies only the 70 HP (+10 per slot level above 6th). It does NOT end blindness, deafness or diseases; the target's owner removes those on their own sheet.`,
	XPHB: `At the table, check 60-foot range and that you can see the target. ${_NOT_CHECKED} The campaign applies only the 70 HP (+10 per slot level above 6). It does NOT end the Blinded, Deafened or Poisoned conditions; the target's owner removes those on their own sheet.`,
};

const _CONDITION_RULES = "The campaign removes the chosen condition as stored on the target's sheet; if the target does not have it, the request fails and no spell slot is spent.";

const _DEFINITIONS = [
	{
		name: "Prayer of Healing",
		source: "PHB",
		level: 2,
		effect: "heal-dice",
		maxTargets: 6,
		dice: 2,
		dieSize: 8,
		dicePerHigherLevel: 1,
		hasModifier: true,
		effectTemplateId: "spell.prayer-of-healing.heal",
		tableRules: `At the table, check the 10-minute casting, 30-foot range, that you can see each target, and that none is undead or a construct. ${_NOT_CHECKED} Healing is 2d8 + your spellcasting modifier (+1d8 per slot level above 2nd). ${_SHARED_ROLL} ${_FLOOR}`,
	},
	{
		name: "Prayer of Healing",
		source: "XPHB",
		level: 2,
		effect: "heal-dice",
		maxTargets: 5,
		dice: 2,
		dieSize: 8,
		dicePerHigherLevel: 1,
		hasModifier: false,
		effectTemplateId: "spell.prayer-of-healing.heal",
		tableRules: `At the table, check the 10-minute casting and that each target stays within 30 feet throughout. ${_NOT_CHECKED} The campaign applies only 2d8 healing, no spellcasting modifier (+1d8 per slot level above 2). ${_SHARED_ROLL} ${_FLOOR} It does NOT grant the Short Rest benefits (owners take them on their own sheets) or enforce the once-per-Long-Rest limit.`,
	},
	{
		name: "Mass Cure Wounds",
		source: "PHB",
		level: 5,
		effect: "heal-dice",
		maxTargets: 6,
		dice: 3,
		dieSize: 8,
		dicePerHigherLevel: 1,
		hasModifier: true,
		effectTemplateId: "spell.mass-cure-wounds.heal",
		tableRules: `At the table, check 60-foot range, the 30-foot-radius sphere, and that no target is undead or a construct. ${_NOT_CHECKED} Healing is 3d8 + your spellcasting modifier (+1d8 per slot level above 5th). ${_SHARED_ROLL} ${_FLOOR}`,
	},
	{
		name: "Mass Cure Wounds",
		source: "XPHB",
		level: 5,
		effect: "heal-dice",
		maxTargets: 6,
		dice: 5,
		dieSize: 8,
		dicePerHigherLevel: 1,
		hasModifier: true,
		effectTemplateId: "spell.mass-cure-wounds.heal",
		tableRules: `At the table, check 60-foot range, that you can see the point, and the 30-foot-radius sphere. ${_NOT_CHECKED} Healing is 5d8 + your spellcasting modifier (+1d8 per slot level above 5). ${_SHARED_ROLL} ${_FLOOR}`,
	},
	...["PHB", "XPHB"].map(source => ({
		name: "Heal",
		source,
		level: 6,
		effect: "heal-fixed",
		maxTargets: 1,
		amount: 70,
		amountPerHigherLevel: 10,
		effectTemplateId: "spell.heal.heal",
		tableRules: _HEAL_FIXED_RULES[source],
	})),
	{
		name: "Lesser Restoration",
		source: "PHB",
		level: 2,
		effect: "condition-remove",
		maxTargets: 1,
		conditions: ["Blinded", "Deafened", "Paralyzed", "Poisoned"],
		effectTemplateIdPrefix: "spell.lesser-restoration.end-",
		unsupportedOptions: ["End one disease"],
		tableRules: `At the table, check touch range and that you use your action. ${_NOT_CHECKED} ${_CONDITION_RULES} Ending a disease is not supported; resolve diseases on the target's own sheet.`,
	},
	{
		name: "Lesser Restoration",
		source: "XPHB",
		level: 2,
		effect: "condition-remove",
		maxTargets: 1,
		conditions: ["Blinded", "Deafened", "Paralyzed", "Poisoned"],
		effectTemplateIdPrefix: "spell.lesser-restoration.end-",
		unsupportedOptions: [],
		tableRules: `At the table, check touch range and that you use your Bonus Action. ${_NOT_CHECKED} ${_CONDITION_RULES}`,
	},
	...["PHB", "XPHB"].map(source => ({
		name: "Greater Restoration",
		source,
		level: 5,
		effect: "condition-remove",
		maxTargets: 1,
		conditions: ["Charmed", "Petrified"],
		effectTemplateIdPrefix: "spell.greater-restoration.end-",
		unsupportedOptions: [
			"Reduce Exhaustion by one level",
			"End a curse (including attunement to a cursed item)",
			"End a reduction to one ability score",
			"End a reduction to the hit point maximum",
		],
		tableRules: `At the table, check touch range. ${_NOT_CHECKED} ${_CONDITION_RULES} Exhaustion, curse, ability score and hit point maximum options are not supported; resolve them on the target's own sheet. The consumed 100+ GP diamond dust is not tracked; deduct it on your own sheet.`,
	})),
];

export function getReviewedPeerSpellConditionTemplateId ({definition, condition}) {
	return `${definition.effectTemplateIdPrefix}${String(condition).toLowerCase()}`;
}

export const REVIEWED_PEER_SPELLS = Object.freeze(_DEFINITIONS.map(definition => Object.freeze({
	...definition,
	...(definition.conditions ? {conditions: Object.freeze([...definition.conditions])} : {}),
	...(definition.unsupportedOptions ? {unsupportedOptions: Object.freeze([...definition.unsupportedOptions])} : {}),
	sourceEntity: Object.freeze({
		type: "spell",
		uid: `${definition.name}|${definition.source}`.toLowerCase(),
		version: definition.source === "PHB" ? "phb-2014-v1" : "xphb-2024-v1",
	}),
})));

export function getReviewedPeerSpellDefinition (spell) {
	return REVIEWED_PEER_SPELLS.find(candidate =>
		candidate.name.toLowerCase() === String(spell?.name || "").trim().toLowerCase()
		&& candidate.source === spell?.source
		&& candidate.level === spell?.level,
	) || null;
}

/**
 * Resolve the reviewed request descriptor for a Group 1 spell cast. Restoration spells need a `condition`
 * from the definition's list; without one the descriptor reports `requiresCondition` and carries no template.
 * Returns null for anything outside the reviewed shape (pact/no-slot/capstone slots, Metamagic, variant
 * components, brew/unreviewed records, under-level slots, or a condition the spell cannot end here).
 */
export function resolveReviewedPeerSpell ({spell, selectedSlot, hasMetamagic = false, hasVariantComponent = false, condition = null} = {}) {
	const definition = getReviewedPeerSpellDefinition(spell);
	if (
		!definition
		|| !isReviewedHealingWordSpellRecord({spell, sourceEntity: definition.sourceEntity})
		|| !Number.isInteger(selectedSlot?.level)
		|| selectedSlot.level < definition.level
		|| selectedSlot.level > 9
		|| selectedSlot.isPact
		|| selectedSlot.isNoSlotResource
		|| selectedSlot.isWizardCapstone
		|| hasMetamagic
		|| hasVariantComponent
	) return null;
	const out = {
		sourceEntity: definition.sourceEntity,
		effectTemplateId: definition.effectTemplateId || null,
		choice: {castLevel: selectedSlot.level},
		maxTargets: definition.maxTargets,
		tableRules: definition.tableRules,
	};
	if (definition.effect !== "condition-remove") return out;
	out.conditionOptions = [...definition.conditions];
	out.unsupportedOptions = [...definition.unsupportedOptions];
	if (condition == null) return {...out, requiresCondition: true};
	const chosen = definition.conditions.find(name => name.toLowerCase() === String(condition).trim().toLowerCase());
	if (!chosen) return null;
	return {...out, condition: chosen, effectTemplateId: getReviewedPeerSpellConditionTemplateId({definition, condition: chosen})};
}
