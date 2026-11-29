/**
 * The single definition of the TGTT (Thelemar) Linguistics bonus for every surface: the
 * Character Sheet, the DM Screen Party Tracker and the Campaign Hub server projection.
 *
 * Rule: Linguistics gains +1 for every distinct known language other than Common. The book
 * excludes the character's "native language"; the tools deliberately simplify that to
 * Common, since no surface records which language is native. Languages are compared after
 * trimming, collapsing inner whitespace and lowercasing, so "Elvish" and " elvish " count
 * once; empty and non-string entries never count.
 *
 * Before this module the Sheet and the Party Tracker each kept their own copy: both counted
 * duplicates twice, and the Party Tracker read a missing TGTT master as off while the Sheet
 * read it as on. {@link isLinguisticsRuleEffective} owns the gate (a missing master = on;
 * campaign overlays always carry an explicit boolean) and {@link getLinguisticsBonus} owns
 * the arithmetic. Everything here is pure: no DOM, no state, no mutation of its input.
 *
 * Linguistics is a WIS skill. On the Sheet the rule auto-creates a custom "Linguistics" row
 * tagged with {@link LINGUISTICS_AUTO_SOURCE}; switching the rule off hides that row rather
 * than deleting it, so proficiency and an ability pin survive off → on.
 */

import {isTgttSubruleEffective} from "../hub/hub-campaign-rules.js";

export const LINGUISTICS_SETTING_KEY = "thelemar_linguisticsBonus";
export const LINGUISTICS_SKILL_KEY = "linguistics";
export const LINGUISTICS_SKILL_NAME = "Linguistics";
export const LINGUISTICS_SKILL_ABILITY = "wis";
export const LINGUISTICS_AUTO_SOURCE = "tgtt-linguistics";
export const LINGUISTICS_BONUS_LABEL = "Linguistics (languages known)";

const EXCLUDED_LANGUAGE = "common";

/** Distinct normalized language names (trimmed, whitespace-collapsed, lowercased), excluding Common. */
export function normalizeLinguisticsLanguages (languages) {
	if (!Array.isArray(languages)) return [];
	const out = new Set();
	for (const language of languages) {
		if (typeof language !== "string") continue;
		const normalized = language.trim().replace(/\s+/g, " ").toLowerCase();
		if (!normalized || normalized === EXCLUDED_LANGUAGE) continue;
		out.add(normalized);
	}
	return [...out];
}

export function countLinguisticsLanguages (languages) {
	return normalizeLinguisticsLanguages(languages).length;
}

/** Whether the Linguistics rule is in effect for these (already campaign-overlaid) settings. */
export function isLinguisticsRuleEffective (settings) {
	return isTgttSubruleEffective(settings, LINGUISTICS_SETTING_KEY, {isMissingMasterOn: true});
}

/** The Linguistics skill bonus from known languages; 0 while the rule is not in effect. */
export function getLinguisticsBonus ({languages, settings} = {}) {
	if (!isLinguisticsRuleEffective(settings)) return 0;
	return countLinguisticsLanguages(languages);
}

/** Whether a custom-skill row is the one the rule auto-created (as opposed to a user-made row). */
export function isLinguisticsAutoSkill (skill) {
	return skill?.autoSource === LINGUISTICS_AUTO_SOURCE;
}
