/**
 * The single definition of exhaustion semantics for every surface: the Character Sheet, the DM
 * Screen Party Tracker and the Campaign Hub server projection (which runs the Sheet's state).
 *
 * Systems (canonical vocabulary from `EXHAUSTION_RULE_SYSTEMS` in `hub-campaign-rules.js`):
 * - `2024` (XPHB): every d20 Test −2 per level, Speed −5 ft per level, death at level 6.
 * - `2014` (PHB): six tiers (disadvantage, halved speed, …), death at level 6. The tiers are not
 *   modelled as flat numbers, so every numeric penalty here is 0.
 * - `thelemar` (TGTT): every d20 Test −1 per level, spell/feature save DCs −1 per level, no speed
 *   penalty, death at level 10. The book says "exceeds 10"; the tools have always treated 10 as the
 *   death level and keep doing so.
 *
 * Gate: `thelemar` is a Thelemar (TGTT) rule, so it is effective only while the TGTT master is on.
 * A missing master counts as on, exactly as for Linguistics and Critical Rolls; campaign overlays
 * always carry an explicit boolean. With the master off a configured `thelemar` falls back to
 * {@link EXHAUSTION_TGTT_OFF_FALLBACK_SYSTEM} — the same value the Sheet writes when its master
 * toggle is turned off. The campaign evaluator's output is untouched; gating happens here, where
 * the value is consumed.
 *
 * Settings vocabulary: `2014`, `2024`, `thelemar`. Legacy `standard` (old Party Tracker
 * workspaces) and `classic` (old PDF default) read as `2014`. A missing or unknown value reads as
 * {@link DEFAULT_EXHAUSTION_SYSTEM}: Sheet saves whose settings object lacks the key have always
 * played 2024 exhaustion, so resolving them any other way would silently change their math. New
 * characters, new Party Tracker workspaces and the campaign catalog still write `thelemar`
 * explicitly. Nothing here rewrites a stored value.
 *
 * Levels: a stored level is never mutated because the cap dropped (e.g. 8 under Thelemar, then
 * TGTT turned off). Every computation reads it through {@link clampExhaustionLevel}, so such a
 * creature counts as being at the cap (dead) until its level is changed.
 *
 * Penalty convention: every `get…Penalty` returns a NON-NEGATIVE magnitude to subtract.
 *
 * Pure: no DOM, no state, no mutation of its inputs; importable from Node and the browser.
 */

import {
	isTgttMasterEnabled,
	normalizeExhaustionRulesSetting,
} from "../hub/hub-campaign-rules.js";

export const EXHAUSTION_SETTING_KEY = "exhaustionRules";

/** What a missing or unknown `exhaustionRules` value resolves to, on every surface. */
export const DEFAULT_EXHAUSTION_SYSTEM = "2024";

/** What a configured `thelemar` resolves to while the TGTT master is off. */
export const EXHAUSTION_TGTT_OFF_FALLBACK_SYSTEM = "2024";

const MAX_LEVEL_BY_SYSTEM = Object.freeze({"2014": 6, "2024": 6, "thelemar": 10});

/**
 * The configured system in canonical form, ignoring the TGTT gate.
 * @param {*} value A raw `exhaustionRules` value.
 * @returns {"2014"|"2024"|"thelemar"}
 */
export function normalizeExhaustionSystem (value) {
	return normalizeExhaustionRulesSetting(value) ?? DEFAULT_EXHAUSTION_SYSTEM;
}

/**
 * The exhaustion system in effect for these (already campaign-overlaid) settings.
 * @param {?object} settings
 * @returns {"2014"|"2024"|"thelemar"}
 */
export function getEffectiveExhaustionSystem (settings) {
	const system = normalizeExhaustionSystem(settings?.[EXHAUSTION_SETTING_KEY]);
	if (system === "thelemar" && !isTgttMasterEnabled(settings, {isMissingMasterOn: true})) {
		return EXHAUSTION_TGTT_OFF_FALLBACK_SYSTEM;
	}
	return system;
}

/**
 * The level at which the creature dies: 10 under Thelemar, otherwise 6.
 * @param {?object} settings
 * @returns {number}
 */
export function getExhaustionMaxLevel (settings) {
	return MAX_LEVEL_BY_SYSTEM[getEffectiveExhaustionSystem(settings)];
}

/**
 * A level as computations must read it: an integer in `[0, max]`. Non-numeric and non-finite
 * input reads as 0; fractions truncate toward zero.
 * @param {*} level
 * @param {?object} settings
 * @returns {number}
 */
export function clampExhaustionLevel (level, settings) {
	const number = typeof level === "number" ? level : Number(level);
	if (!Number.isFinite(number)) return 0;
	return Math.max(0, Math.min(getExhaustionMaxLevel(settings), Math.trunc(number)));
}

/**
 * Magnitude to subtract from every d20 Test (ability checks, saving throws, attack rolls).
 * @param {*} level Stored level; clamped first.
 * @param {?object} settings
 * @returns {number} `2024`: 2×level; `thelemar`: level; `2014`: 0.
 */
export function getExhaustionD20Penalty (level, settings) {
	const clamped = clampExhaustionLevel(level, settings);
	switch (getEffectiveExhaustionSystem(settings)) {
		case "2024": return 2 * clamped;
		case "thelemar": return clamped;
		default: return 0;
	}
}

/**
 * Magnitude to subtract from the creature's own save DCs (spells and features).
 * @param {*} level Stored level; clamped first.
 * @param {?object} settings
 * @returns {number} `thelemar`: level; otherwise 0.
 */
export function getExhaustionDcPenalty (level, settings) {
	if (getEffectiveExhaustionSystem(settings) !== "thelemar") return 0;
	return clampExhaustionLevel(level, settings);
}

/**
 * Feet to subtract from every Speed.
 * @param {*} level Stored level; clamped first.
 * @param {?object} settings
 * @returns {number} `2024`: 5×level; otherwise 0 (2014 halves speed by tier, not modelled here).
 */
export function getExhaustionSpeedPenalty (level, settings) {
	if (getEffectiveExhaustionSystem(settings) !== "2024") return 0;
	return 5 * clampExhaustionLevel(level, settings);
}
