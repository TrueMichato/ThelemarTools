/**
 * The single definition of the TGTT (Thelemar) Critical Rolls rule for every surface.
 *
 * Rule: on a governed d20 roll, a kept natural 20 adds +5 to the total and a kept natural 1
 * subtracts 5. Attacks and death saves are excluded — they keep their own natural-roll rules — and
 * so are d20s used as a random table or threshold roll (`table`), which are not d20 tests.
 *
 * Before this module the adjustment was computed in several places that disagreed: the Character
 * Sheet's `_rollD20` (governed by an `isAttack` flag), a fortune-reroll recompute that ignored both
 * the rule gate and that flag, several hand-built breakdown strings, and the DM Screen Party
 * Tracker's face-by-face probability walk. The Sheet concentration modal, Play Mode concentration
 * (including the Focused Spell reroll) and end-of-state saves rolled their own die and skipped the
 * rule entirely.
 *
 * This module is pure: no DOM, no state, no globals. The rule gate (whether TGTT Critical Rolls is
 * in effect) is {@link isCriticalRollsRuleEffective}: a missing TGTT master counts as on, as for
 * Linguistics, while campaign overlays always carry an explicit boolean. Each surface evaluates it
 * at the call site and passes the answer in as `isRuleActive` — the Party Tracker DC calculator
 * calls it directly, and the Character Sheet's overlay-aware
 * `CharacterSheetState.isTgttSubruleEffective("thelemar_criticalRolls")` applies the same rule.
 *
 * Canonical order for a governed roll:
 *   1. mode resolution (advantage / disadvantage / normal, cancel-aware);
 *   2. kept face ({@link resolveKeptFace});
 *   3. crit adjustment, governed classes only ({@link getCritAdjustment});
 *   4. minimum-roll and fortune effects (Reliable Talent, Silver Tongue, Red Cant, rerolls, …);
 *   5. modifiers, then exhaustion.
 *
 * Roll authority is out of scope: dice are rolled in the browser and the result is Advisory
 * (ADR 0024 tier 1).
 */

import {isTgttSubruleEffective} from "../hub/hub-campaign-rules.js";

export const CRITICAL_ROLLS_SETTING_KEY = "thelemar_criticalRolls";

/** Whether TGTT Critical Rolls is in effect for these (already campaign-overlaid) settings. */
export function isCriticalRollsRuleEffective (settings) {
	return isTgttSubruleEffective(settings, CRITICAL_ROLLS_SETTING_KEY, {isMissingMasterOn: true});
}

/** Every d20 roll class a surface may ask about. Unknown classes are rejected, never bypassed. */
export const CRIT_ROLL_CLASS = Object.freeze({
	abilityCheck: "abilityCheck",
	save: "save",
	concentration: "concentration",
	endOfStateSave: "endOfStateSave",
	skill: "skill",
	tool: "tool",
	initiative: "initiative",
	generic: "generic",
	attack: "attack",
	deathSave: "deathSave",
	table: "table",
});

/** Roll classes the ±5 applies to. */
export const GOVERNED_ROLL_CLASSES = Object.freeze([
	CRIT_ROLL_CLASS.abilityCheck,
	CRIT_ROLL_CLASS.save,
	CRIT_ROLL_CLASS.concentration,
	CRIT_ROLL_CLASS.endOfStateSave,
	CRIT_ROLL_CLASS.skill,
	CRIT_ROLL_CLASS.tool,
	CRIT_ROLL_CLASS.initiative,
	CRIT_ROLL_CLASS.generic,
]);

/** Roll classes the ±5 never applies to, with the reason. */
export const EXCLUDED_ROLL_CLASSES = Object.freeze({
	[CRIT_ROLL_CLASS.attack]: "A natural 20 always hits and a natural 1 always misses; no ±5 is added.",
	[CRIT_ROLL_CLASS.deathSave]: "5e death-save rules apply: a natural 1 counts as two failures and a natural 20 regains 1 hit point; no ±5 is added.",
	[CRIT_ROLL_CLASS.table]: "d20 used as a random table/threshold roll, not a d20 test; no ±5 is added.",
});

export const CRIT_ADJUSTMENT = 5;

const _assertKnownClass = rollClass => {
	if (GOVERNED_ROLL_CLASSES.includes(rollClass) || Object.hasOwn(EXCLUDED_ROLL_CLASSES, rollClass)) return;
	throw new Error(`Unknown critical-roll class "${rollClass}"`);
};

/** Whether the TGTT ±5 applies to this roll class (it throws on an unknown class). */
export function isCritGovernedRollClass (rollClass) {
	_assertKnownClass(rollClass);
	return GOVERNED_ROLL_CLASSES.includes(rollClass);
}

/**
 * The face a d20 roll keeps.
 * @param {object} opts
 * @param {"advantage"|"disadvantage"|"normal"} [opts.mode]
 * @param {number} opts.roll1
 * @param {number} [opts.roll2] Only read for advantage / disadvantage.
 */
export function resolveKeptFace ({mode = "normal", roll1, roll2} = {}) {
	if (mode === "advantage") return Math.max(roll1, roll2);
	if (mode === "disadvantage") return Math.min(roll1, roll2);
	return roll1;
}

/**
 * The TGTT critical adjustment for a kept face.
 * @param {object} opts
 * @param {number} opts.keptFace The natural face the roll kept (before any minimum-roll or modifier).
 * @param {string} opts.rollClass One of {@link CRIT_ROLL_CLASS}. An unknown class throws.
 * @param {boolean} opts.isRuleActive Whether TGTT Critical Rolls is in effect — the caller's gate.
 * @returns {-5|0|5}
 */
export function getCritAdjustment ({keptFace, rollClass, isRuleActive} = {}) {
	if (!isCritGovernedRollClass(rollClass) || !isRuleActive) return 0;
	if (keptFace === 20) return CRIT_ADJUSTMENT;
	if (keptFace === 1) return -CRIT_ADJUSTMENT;
	return 0;
}

/** The breakdown fragment for an adjustment: `" + 5 [Nat 20]"`, `" - 5 [Nat 1]"` or `""`. */
export function formatCritBreakdown (adjustment) {
	if (!adjustment) return "";
	return adjustment > 0 ? ` + ${adjustment} [Nat 20]` : ` - ${Math.abs(adjustment)} [Nat 1]`;
}
