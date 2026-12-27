"use strict";

/* ==============================================================================================
 * Party Tracker — pure rules engine.
 *
 * Every derived number the Party Tracker shows (modifiers, skills, passives, carry/load, jump,
 * speeds, exhaustion, d20 odds and group checks) is computed here. The module is DOM-free and has
 * no dependencies — not even site globals such as `CryptUtil` — so it can be unit-tested in
 * isolation (see test/jest/partytracker/) and shared by the DM Screen panel and the standalone page.
 *
 * Conventions
 * - Functions take plain data: `char` is a Party Tracker character object (the deserialized shape
 *   from `PartyTrackerCharacterSerializer`, see docs/partytracker/06-engine.md) and
 *   `settings` is the Party Tracker settings object (`enableTgtt`, `thelemar_*`, `exhaustionRules`).
 *   Missing fields fall back to sensible defaults; nothing is mutated.
 * - Probabilities are numbers in [0, 1].
 * - Rules variants (`settings.exhaustionRules`): `"thelemar"` (TGTT, the default), `"2024"` (XPHB)
 *   and `"standard"` (2014 PHB).
 * ============================================================================================== */

/* ---------------------------------------------------------------------------------------------- */
/*  Constants                                                                                     */
/* ---------------------------------------------------------------------------------------------- */

export const ABILITIES = Object.freeze(["str", "dex", "con", "int", "wis", "cha"]);

export const SPEED_MODES = Object.freeze(["walk", "fly", "swim", "climb", "burrow"]);

/** The 18 core skills, in display order. */
export const STANDARD_SKILLS = Object.freeze([
	"athletics",
	"acrobatics",
	"sleightOfHand",
	"stealth",
	"arcana",
	"history",
	"investigation",
	"nature",
	"religion",
	"animalHandling",
	"insight",
	"medicine",
	"perception",
	"survival",
	"deception",
	"intimidation",
	"performance",
	"persuasion",
]);

/** The 7 Thelemar (TGTT) skills, shown only when `settings.enableTgtt` is on. */
export const TGTT_SKILLS = Object.freeze([
	"cooking",
	"culture",
	"endurance",
	"engineering",
	"harvesting",
	"linguistics",
	"might",
]);

export const SKILL_TO_ABILITY = Object.freeze({
	// Standard 18
	athletics: "str",
	acrobatics: "dex",
	sleightOfHand: "dex",
	stealth: "dex",
	arcana: "int",
	history: "int",
	investigation: "int",
	nature: "int",
	religion: "int",
	animalHandling: "wis",
	insight: "wis",
	medicine: "wis",
	perception: "wis",
	survival: "wis",
	deception: "cha",
	intimidation: "cha",
	performance: "cha",
	persuasion: "cha",
	// TGTT 7
	cooking: "wis",
	culture: "wis",
	endurance: "con",
	engineering: "int",
	// Dexterity per Arcadia 11 — must match the character sheet's own mapping, or a
	// character's Harvesting modifier differs between the sheet and the DC calculator.
	harvesting: "dex",
	linguistics: "wis",
	might: "str",
});

/** `settings.exhaustionRules` values. */
export const EXHAUSTION_RULES = Object.freeze({
	THELEMAR: "thelemar",
	XPHB: "2024",
	PHB: "standard",
});

export const DEFAULT_EXHAUSTION_RULES = EXHAUSTION_RULES.THELEMAR;

/** Carry load thresholds, as a percentage of capacity. Above `warn` is "warn", above `danger` is "danger". */
export const LOAD_THRESHOLDS = Object.freeze({warn: 75, danger: 100});

/**
 * Conditions that set every speed to 0, per ruleset. Keys are lower-case condition names.
 * - 2014 (PHB): Stunned stops movement ("can't move").
 * - 2024 (XPHB): Stunned no longer stops movement.
 * - TGTT: Stunned and Petrified "can't move"; Grappled/Restrained are "Speed 0". TGTT defines no
 *   Paralyzed/Unconscious, so those fall back to the 2024 behaviour.
 * Incapacitated alone never stops movement, and Prone only limits it to crawling.
 */
const SPEED_ZERO_CONDITIONS = Object.freeze({
	"2014": new Set(["grappled", "restrained", "paralyzed", "petrified", "stunned", "unconscious"]),
	"2024": new Set(["grappled", "restrained", "paralyzed", "petrified", "unconscious"]),
	"tgtt": new Set(["grappled", "restrained", "paralyzed", "petrified", "stunned", "unconscious"]),
});

/** TGTT Slowed: "1 extra foot of movement for every foot you move", i.e. effectively half speed. */
const SPEED_HALVED_CONDITIONS = Object.freeze({
	"2014": new Set(),
	"2024": new Set(),
	"tgtt": new Set(["slowed"]),
});

/* ---------------------------------------------------------------------------------------------- */
/*  Level, modifiers, proficiency                                                                 */
/* ---------------------------------------------------------------------------------------------- */

/** Sum of class levels, or 1 when no class has a level. */
export function getTotalLevel (char) {
	return (char?.classes || []).reduce((sum, c) => sum + (c?.level || 0), 0) || 1;
}

/** `overrides.proficiencyBonus`, else the standard level-based bonus. */
export function getProficiencyBonus (char) {
	if (char?.overrides?.proficiencyBonus != null) return char.overrides.proficiencyBonus;
	return Math.floor((getTotalLevel(char) - 1) / 4) + 2;
}

/** Modifier for an ability score; a missing score counts as 10. */
export function getAbilityMod (char, ability) {
	const score = char?.abilities?.[ability] ?? 10;
	return Math.floor((score - 10) / 2);
}

/* ---------------------------------------------------------------------------------------------- */
/*  Skills, saves, passives                                                                       */
/* ---------------------------------------------------------------------------------------------- */

/** True when the Thelemar (TGTT) homebrew is enabled. */
export const isTgttOn = settings => !!settings?.enableTgtt;

/** Skill keys to show: the 18 core skills, plus the 7 TGTT skills when TGTT is on. */
export function getSkillKeys (settings) {
	return isTgttOn(settings) ? [...STANDARD_SKILLS, ...TGTT_SKILLS] : [...STANDARD_SKILLS];
}

/** TGTT Linguistics: +1 per known language other than Common. */
export function getLinguisticsBonus (char) {
	return (char?.languages || []).filter(l => String(l).toLowerCase() !== "common").length;
}

/** Ability mod + proficiency level × PB, ignoring overrides and flat bonuses. Unknown skills are 0. */
export function getSkillBonusRaw (char, skill) {
	const ability = SKILL_TO_ABILITY[skill];
	if (!ability) return 0;
	return getAbilityMod(char, ability) + skillTraining(char, skill);
}

const skillTraining = (char, skill) => (char?.skillProficiencies?.[skill] || 0) * getProficiencyBonus(char);

/** The same standing contributors for display and odds. A total override replaces even flat bonuses. */
export function getRollBonusSources (char, settings, {kind, key}) {
	const skill = kind === "skill";
	const ability = skill ? SKILL_TO_ABILITY[key] : key;
	const override = skill ? char?.overrides?.skillBonuses?.[key] : kind === "save" ? char?.overrides?.saveBonuses?.[key] : null;
	if (override != null) return [{name: "Manual override", value: override, override: true}];
	if (!ability) return [];
	const rows = [{name: `${ability.toUpperCase()} modifier`, value: getAbilityMod(char, ability)}];
	if (kind === "ability") return rows;
	const training = skill ? skillTraining(char, key) : char?.saveProficiencies?.[key] ? getProficiencyBonus(char) : 0;
	if (training) {
		const label = skill && char?.skillProficiencies?.[key] === 2 ? "Expertise" : "Proficiency";
		rows.push({name: char?.overrides?.proficiencyBonus != null ? `${label} (PB override)` : label, value: training});
	}
	if (skill && key === "linguistics" && isTgttOn(settings) && settings?.thelemar_linguisticsBonus) {
		rows.push({name: "Languages", value: getLinguisticsBonus(char)});
	}
	const group = skill ? "skills" : "saves";
	const extra = char?.sheetBonuses?.[group]?.[key];
	const flat = char?.bonuses?.[group]?.[key];
	if (extra) rows.push({name: "Sheet extra", value: extra});
	if (flat) rows.push({name: "Manual bonus", value: flat});
	return rows;
}

const sumSources = rows => rows.reduce((total, row) => total + row.value, 0);

/**
 * The displayed skill bonus: `overrides.skillBonuses[skill]` if set, otherwise the raw bonus, plus
 * the TGTT Linguistics bonus (when `thelemar_linguisticsBonus` is on), the imported Character Sheet's extra
 * (`sheetBonuses.skills[skill]`) and the DM's flat `bonuses.skills[skill]`.
 * Exhaustion is deliberately NOT included — it applies to rolls (see `getRollOdds`), matching the
 * character sheet.
 */
export function getSkillBonus (char, settings, skill) {
	return sumSources(getRollBonusSources(char, settings, {kind: "skill", key: skill}));
}

/**
 * The displayed saving throw bonus: the override, else mod + PB if proficient, plus `sheetBonuses.saves` and
 * `bonuses.saves`. Excludes exhaustion.
 */
export function getSaveBonus (char, ability) {
	return sumSources(getRollBonusSources(char, null, {kind: "save", key: ability}));
}

/** The flat initiative bonus the drawer edits (`bonuses.initiative`); 0 when unset or not a number. */
export function getInitiativeFlatBonus (char) {
	const flat = Number(char?.bonuses?.initiative);
	return Number.isFinite(flat) ? Math.round(flat) : 0;
}

/** The imported Character Sheet's initiative extra beyond Dex (`sheetBonuses.initiative`); 0 when unset. */
export function getInitiativeSheetBonus (char) {
	const n = Number(char?.sheetBonuses?.initiative);
	return Number.isFinite(n) ? Math.round(n) : 0;
}

/**
 * Total initiative bonus: Dex mod + `sheetBonuses.initiative` + `bonuses.initiative`. The single source for the
 * table's Initiative column, the drawer, the glance band's initiative order and the roster's `initiativeBonus`.
 */
export function getInitiativeBonus (char) {
	return getAbilityMod(char, "dex") + getInitiativeSheetBonus(char) + getInitiativeFlatBonus(char);
}

/** 10 + skill bonus + `sheetBonuses.passives[skill]` + `bonuses.passives[skill]`. */
export function getPassiveScore (char, settings, skill) {
	return 10 + getSkillBonus(char, settings, skill)
		+ (char?.sheetBonuses?.passives?.[skill] || 0)
		+ (char?.bonuses?.passives?.[skill] || 0);
}

/* ---------------------------------------------------------------------------------------------- */
/*  Carry capacity, load, jump                                                                    */
/* ---------------------------------------------------------------------------------------------- */

/**
 * Carry capacity in pounds: `overrides.carryCapacity` if set; with TGTT carry rules, passive Might × 10;
 * otherwise STR × 15. Powerful Build doubles either rule.
 */
export function getCarryCapacity (char, settings) {
	if (char?.overrides?.carryCapacity != null) return char.overrides.carryCapacity;
	const mult = char?.powerfulBuild ? 2 : 1;
	if (isTgttOn(settings) && settings?.thelemar_carryWeight) return getPassiveScore(char, settings, "might") * 10 * mult;
	return (char?.abilities?.str ?? 10) * 15 * mult;
}

/** Load level for a rounded percentage: "ok", "warn" (> 75%) or "danger" (> 100%). */
export function getLoadLevel (pct) {
	if (pct > LOAD_THRESHOLDS.danger) return "danger";
	if (pct > LOAD_THRESHOLDS.warn) return "warn";
	return "ok";
}

function _loadInfo (weight, capacity) {
	const pct = capacity > 0 ? Math.round((weight / capacity) * 100) : 0;
	return {weight, capacity, pct, level: getLoadLevel(pct)};
}

/**
 * @returns {{weight: number, capacity: number, pct: number, level: "ok"|"warn"|"danger"}}
 *   `pct` is rounded to a whole percent (0 when capacity is 0); `level` is derived from the rounded value.
 */
export function getLoadInfo (char, settings) {
	return _loadInfo(char?.currentWeight || 0, getCarryCapacity(char, settings));
}

/** Party-wide load: summed weight vs summed capacity (same shape as `getLoadInfo`). */
export function getPartyLoad (chars, settings) {
	let weight = 0;
	let capacity = 0;
	for (const c of chars || []) {
		weight += c?.currentWeight || 0;
		capacity += getCarryCapacity(c, settings);
	}
	return _loadInfo(weight, capacity);
}

/**
 * Jump distances in feet. With TGTT jumping rules they use the raw Athletics bonus (A):
 * long 8 + A (standing half), high 2 + A × 0.5 (standing half). Otherwise the 5e rules:
 * long = STR score, high = 3 + STR mod, standing = half.
 * @returns {{longRunning: number, longStanding: number, highRunning: number, highStanding: number}}
 */
export function getJumpDistances (char, settings) {
	if (isTgttOn(settings) && settings?.thelemar_jumping) {
		const a = getSkillBonusRaw(char, "athletics");
		return {
			longRunning: 8 + a,
			longStanding: Math.floor((8 + a) / 2),
			highRunning: Math.floor(2 + a * 0.5),
			highStanding: Math.floor((2 + a * 0.5) / 2),
		};
	}
	const str = char?.abilities?.str ?? 10;
	const strMod = getAbilityMod(char, "str");
	return {
		longRunning: str,
		longStanding: Math.floor(str / 2),
		highRunning: 3 + strMod,
		highStanding: Math.floor((3 + strMod) / 2),
	};
}

/* ---------------------------------------------------------------------------------------------- */
/*  Exhaustion                                                                                    */
/* ---------------------------------------------------------------------------------------------- */

/** Normalises an `exhaustionRules` value; anything unknown becomes the default (`"thelemar"`). */
export function normalizeExhaustionRules (variant) {
	return Object.values(EXHAUSTION_RULES).includes(variant) ? variant : DEFAULT_EXHAUSTION_RULES;
}

/**
 * Static description of an exhaustion rules variant.
 * - `maxLevel`: highest level the tracker lets you enter.
 * - `deathAt`: the level at which the creature dies (TGTT: "exceeds 10", so 11 — beyond the cap).
 * @returns {{variant: string, label: string, maxLevel: number, deathAt: number}}
 */
export function getExhaustionRules (variant) {
	switch (normalizeExhaustionRules(variant)) {
		case EXHAUSTION_RULES.XPHB: return {variant: EXHAUSTION_RULES.XPHB, label: "2024", maxLevel: 6, deathAt: 6};
		case EXHAUSTION_RULES.PHB: return {variant: EXHAUSTION_RULES.PHB, label: "2014", maxLevel: 6, deathAt: 6};
		default: return {variant: EXHAUSTION_RULES.THELEMAR, label: "Thelemar", maxLevel: 10, deathAt: 11};
	}
}

/**
 * Mechanical effects of an exhaustion level under a rules variant.
 * - 2014 (PHB): L1 disadvantage on ability checks; L2 speed halved; L3 disadvantage on attacks and
 *   saves; L4 HP max halved; L5 speed 0; L6 death. No flat d20 penalty.
 * - 2024 (XPHB): d20 Tests −2 × level; speed −5 ft × level; death at 6.
 * - TGTT: d20 Tests −level; spell / Combat Method save DCs −level; no speed effect; death above 10.
 * @returns {{
 *   variant: string, label: string, level: number, maxLevel: number, deathAt: number, isDead: boolean,
 *   d20Penalty: number, dcPenalty: number, speedPenalty: number, speedMultiplier: number,
 *   disadvantage: {checks: boolean, saves: boolean, attacks: boolean}, hpMaxHalved: boolean,
 * }}
 */
export function getExhaustionEffects (level, variant) {
	const rules = getExhaustionRules(variant);
	const lvl = Math.max(0, Math.floor(Number(level) || 0));
	const out = {
		...rules,
		level: lvl,
		isDead: lvl >= rules.deathAt,
		d20Penalty: 0,
		dcPenalty: 0,
		speedPenalty: 0,
		speedMultiplier: 1,
		disadvantage: {checks: false, saves: false, attacks: false},
		hpMaxHalved: false,
	};
	if (!lvl) return out;

	switch (rules.variant) {
		case EXHAUSTION_RULES.XPHB:
			out.d20Penalty = -2 * lvl;
			out.speedPenalty = -5 * lvl;
			break;
		case EXHAUSTION_RULES.PHB:
			out.disadvantage.checks = true;
			out.disadvantage.saves = lvl >= 3;
			out.disadvantage.attacks = lvl >= 3;
			out.hpMaxHalved = lvl >= 4;
			out.speedMultiplier = lvl >= 5 ? 0 : lvl >= 2 ? 0.5 : 1;
			break;
		default:
			out.d20Penalty = -lvl;
			out.dcPenalty = -lvl;
	}
	if (out.isDead) out.speedMultiplier = 0;
	return out;
}

/** Exhaustion effects for a character under the active settings. */
export function getCharExhaustion (char, settings) {
	return getExhaustionEffects(char?.exhaustionLevel || 0, settings?.exhaustionRules);
}

/** Flat d20 Test penalty (≤ 0). 2014 rules have none — they impose disadvantage instead. */
export const getExhaustionD20Penalty = (char, settings) => getCharExhaustion(char, settings).d20Penalty;
/** Flat save-DC penalty (≤ 0); TGTT only. */
export const getExhaustionDcPenalty = (char, settings) => getCharExhaustion(char, settings).dcPenalty;
/** Flat speed penalty in feet (≤ 0); 2024 only. 2014 halving/zeroing is `getExhaustionEffects().speedMultiplier`. */
export const getExhaustionSpeedPenalty = (char, settings) => getCharExhaustion(char, settings).speedPenalty;
/** Highest enterable exhaustion level for the active rules. */
export const getMaxExhaustion = settings => getExhaustionRules(settings?.exhaustionRules).maxLevel;

/* ---------------------------------------------------------------------------------------------- */
/*  TGTT values                                                                                   */
/* ---------------------------------------------------------------------------------------------- */

/** TGTT Combat Method DC: 8 + PB + max(STR, DEX mod) + exhaustion DC penalty. `null` when TGTT is off. */
export function getCombatMethodDc (char, settings) {
	if (!isTgttOn(settings)) return null;
	if (char?.overrides?.combatMethodDc != null) return char.overrides.combatMethodDc;
	return 8 + getProficiencyBonus(char) + Math.max(getAbilityMod(char, "str"), getAbilityMod(char, "dex")) + getExhaustionDcPenalty(char, settings);
}

/** TGTT stamina pool: 2 × PB, or 0 when TGTT is off. */
export function getStaminaMax (char, settings) {
	return isTgttOn(settings) ? 2 * getProficiencyBonus(char) : 0;
}

/* ---------------------------------------------------------------------------------------------- */
/*  Speed                                                                                         */
/* ---------------------------------------------------------------------------------------------- */

/** True when HP is tracked (max > 0) and current HP is 0 or less. */
export function isDowned (char) {
	const hp = char?.hp;
	return !!hp && (hp.max || 0) > 0 && (hp.current || 0) <= 0;
}

/**
 * Which ruleset a condition's text comes from: its own `source` when it names one, otherwise the
 * active rules variant (2014 → "2014", 2024 → "2024", Thelemar → "tgtt").
 */
function _conditionRuleset (cond, settings) {
	const src = String(cond?.source || "").toUpperCase();
	if (src === "PHB") return "2014";
	if (src === "XPHB") return "2024";
	if (src === "TGTT") return "tgtt";
	switch (normalizeExhaustionRules(settings?.exhaustionRules)) {
		case EXHAUSTION_RULES.PHB: return "2014";
		case EXHAUSTION_RULES.XPHB: return "2024";
		default: return "tgtt";
	}
}

/**
 * Base and effective speeds for all five modes, with the reasons for any change.
 * Order: base → flat exhaustion penalty (2024) → multipliers (2014 exhaustion, TGTT Slowed) →
 * stops (Speed-0 conditions, 0 HP, death). Walk defaults to 30 ft; other missing modes are 0, and a
 * mode with no base speed stays 0. Results are floored and never negative.
 * @returns {{base: Object<string, number>, effective: Object<string, number>, isStopped: boolean, reasons: Array<{kind: "exhaustion"|"condition"|"hp", label: string}>}}
 */
export function getSpeedInfo (char, settings) {
	const base = {};
	for (const m of SPEED_MODES) {
		const raw = m === "walk" ? (char?.speed?.walk ?? 30) : (char?.speed?.[m] || 0);
		base[m] = Math.max(0, Number(raw) || 0);
	}

	const reasons = [];
	const exh = getCharExhaustion(char, settings);
	let mult = 1;
	let isStopped = false;

	if (exh.speedPenalty) reasons.push({kind: "exhaustion", label: `Exhaustion ${exh.level}: ${exh.speedPenalty} ft`});
	if (exh.isDead) {
		isStopped = true;
		reasons.push({kind: "exhaustion", label: `Exhaustion ${exh.level}: dead`});
	} else if (exh.speedMultiplier === 0) {
		isStopped = true;
		reasons.push({kind: "exhaustion", label: `Exhaustion ${exh.level}: speed 0`});
	} else if (exh.speedMultiplier !== 1) {
		mult *= exh.speedMultiplier;
		reasons.push({kind: "exhaustion", label: `Exhaustion ${exh.level}: speed halved`});
	}

	for (const cond of char?.conditions || []) {
		const name = String(cond?.name || "").toLowerCase();
		const ruleset = _conditionRuleset(cond, settings);
		if (SPEED_ZERO_CONDITIONS[ruleset].has(name)) {
			isStopped = true;
			reasons.push({kind: "condition", label: `${cond.name}: speed 0`});
		} else if (SPEED_HALVED_CONDITIONS[ruleset].has(name)) {
			mult *= 0.5;
			reasons.push({kind: "condition", label: `${cond.name}: speed halved`});
		}
	}

	if (isDowned(char)) {
		isStopped = true;
		reasons.push({kind: "hp", label: "0 HP: speed 0"});
	}

	const effective = {};
	for (const m of SPEED_MODES) {
		effective[m] = isStopped || !base[m] ? 0 : Math.max(0, Math.floor((base[m] + exh.speedPenalty) * mult));
	}
	return {base, effective, isStopped, reasons};
}

/** Effective speeds for all five modes (see `getSpeedInfo`). */
export const getEffectiveSpeeds = (char, settings) => getSpeedInfo(char, settings).effective;

/* ---------------------------------------------------------------------------------------------- */
/*  d20 odds                                                                                      */
/* ---------------------------------------------------------------------------------------------- */

export const ROLL_MODES = Object.freeze({NORMAL: "normal", ADVANTAGE: "advantage", DISADVANTAGE: "disadvantage"});

/**
 * Combine sources of advantage/disadvantage per 5e: any advantage and any disadvantage cancel to a
 * normal roll, regardless of how many of each.
 * @param {...string} modes "normal" | "advantage" | "disadvantage" (falsy values are ignored)
 */
export function combineRollModes (...modes) {
	const hasAdv = modes.includes(ROLL_MODES.ADVANTAGE);
	const hasDis = modes.includes(ROLL_MODES.DISADVANTAGE);
	if (hasAdv && !hasDis) return ROLL_MODES.ADVANTAGE;
	if (hasDis && !hasAdv) return ROLL_MODES.DISADVANTAGE;
	return ROLL_MODES.NORMAL;
}

/**
 * Whether one d20 face meets the DC.
 * - Attacks: a natural 20 always hits and a natural 1 always misses (in every ruleset).
 * - Checks and saves: no automatic success or failure. With TGTT critical rolls a natural 1 counts −5
 *   and a natural 20 counts +5.
 */
export function d20FaceSucceeds (face, dc, bonus, {kind = "check", tgttCrits = false} = {}) {
	if (kind === "attack") {
		if (face === 20) return true;
		if (face === 1) return false;
		return face + bonus >= dc;
	}
	const crit = tgttCrits ? (face === 1 ? -5 : face === 20 ? 5 : 0) : 0;
	return face + bonus + crit >= dc;
}

/**
 * Probability that a d20 roll (+ bonus) meets the DC.
 * Success is monotone in the kept face under every rule here, so advantage is exactly 1 − (1 − p)²
 * and disadvantage is exactly p².
 * @param {number} dc
 * @param {number} bonus
 * @param {{mode?: string, kind?: "check"|"save"|"attack", tgttCrits?: boolean}} [opts]
 * @returns {number} in [0, 1]
 */
export function pD20Success (dc, bonus, {mode = ROLL_MODES.NORMAL, kind = "check", tgttCrits = false} = {}) {
	let n = 0;
	for (let face = 1; face <= 20; ++face) if (d20FaceSucceeds(face, dc, bonus, {kind, tgttCrits})) ++n;
	const p = n / 20;
	if (mode === ROLL_MODES.ADVANTAGE) return 1 - (1 - p) * (1 - p);
	if (mode === ROLL_MODES.DISADVANTAGE) return p * p;
	return p;
}

/** True when TGTT critical-roll rules (natural 1 −5, natural 20 +5 on non-attacks) are active. */
export const isTgttCritsOn = settings => isTgttOn(settings) && !!settings?.thelemar_criticalRolls;

/** Conditions that make a creature fail Strength and Dexterity saving throws outright. */
const AUTO_FAIL_STR_DEX_SAVES = Object.freeze(["Paralyzed", "Petrified", "Stunned", "Unconscious"]);
/** Conditions that impose disadvantage on ability checks (skill or raw ability). */
const CHECK_DISADVANTAGE = Object.freeze(["Poisoned", "Frightened"]);

/**
 * What a character's conditions do to one roll: an automatic failure (STR / DEX saves while Paralyzed,
 * Petrified, Stunned or Unconscious) or disadvantage (checks while Poisoned or Frightened, DEX saves while
 * Restrained). Each is the name of the condition responsible, or null.
 * @param {object} char
 * @param {{kind: "skill"|"ability"|"save", key: string}} roll
 * @returns {{autoFail: string|null, disadvantage: string|null}}
 */
export function getConditionRollEffects (char, {kind, key}) {
	const {autoFail, disadvantage} = _conditionRollEffects(char, {kind, key});
	return {autoFail, disadvantage: disadvantage[0] || null};
}

function _conditionRollEffects (char, {kind, key}) {
	const names = new Set((char?.conditions || []).map(x => String(x?.name || "").toLowerCase()));
	const present = n => names.has(n.toLowerCase());
	const out = {autoFail: null, disadvantage: []};
	if (kind === "save") {
		if (key === "str" || key === "dex") out.autoFail = AUTO_FAIL_STR_DEX_SAVES.find(present) || null;
		if (key === "dex" && !out.autoFail && present("Restrained")) out.disadvantage.push("Restrained");
	} else if (kind === "skill" || kind === "ability") {
		out.disadvantage = CHECK_DISADVANTAGE.filter(present);
	}
	return out;
}

/** Status only: keep every source until the caller adds its own circumstances and resolves the mode. */
export function getRollStatus (char, settings, {kind, key}) {
	const exhaustion = getCharExhaustion(char, settings);
	const {autoFail, disadvantage} = _conditionRollEffects(char, {kind, key});
	if (kind === "save" ? exhaustion.disadvantage.saves : exhaustion.disadvantage.checks) disadvantage.push(`Exhaustion ${exhaustion.level}`);
	const blocked = exhaustion.isDead ? `Dead from exhaustion ${exhaustion.level}` : isDowned(char) ? "0 HP" : null;
	return {exhaustion, autoFail, disadvantage, blocked};
}

/**
 * A character's odds on a skill check, a raw ability check or a saving throw, with conditions and exhaustion
 * applied:
 * - conditions (see `getConditionRollEffects`): an automatic failure gives 0%; disadvantage combines with `mode`;
 * - exhaustion: the variant's flat d20 penalty (2024, TGTT) or disadvantage (2014: checks at level 1+, saves at
 *   level 3+), combined with `mode`. A character dead from exhaustion has 0%.
 * @param {object} char
 * @param {object} settings
 * @param {{kind: "skill"|"ability"|"save", key: string, dc: number, mode?: string}} opts
 *   `key` is a skill key for "skill", or an ability for "ability" and "save".
 * @returns {{p: number, bonus: number, rollBonus: number, mode: string, exhaustion: object, isDead: boolean,
 *   autoFail: string|null, disadvantage: string[]}}
 *   `bonus` is the displayed bonus; `rollBonus` adds the exhaustion penalty; `mode` is the effective roll mode;
 *   `autoFail` names the condition that fails the roll; `disadvantage` lists every cause of disadvantage
 *   (condition names, "Exhaustion N").
 */
export function getRollOdds (char, settings, {kind, key, dc, mode = ROLL_MODES.NORMAL}) {
	const bonus = kind === "save" ? getSaveBonus(char, key)
		: kind === "ability" ? getAbilityMod(char, key)
			: getSkillBonus(char, settings, key);
	const {exhaustion, autoFail, disadvantage} = getRollStatus(char, settings, {kind, key});
	const rollBonus = bonus + exhaustion.d20Penalty;
	const effMode = combineRollModes(mode, disadvantage.length ? ROLL_MODES.DISADVANTAGE : null);
	const p = exhaustion.isDead || autoFail
		? 0
		: pD20Success(dc, rollBonus, {mode: effMode, kind: kind === "save" ? "save" : "check", tgttCrits: isTgttCritsOn(settings)});
	return {p, bonus, rollBonus, mode: effMode, exhaustion, isDead: exhaustion.isDead, autoFail, disadvantage};
}

/* ---------------------------------------------------------------------------------------------- */
/*  Group checks                                                                                  */
/* ---------------------------------------------------------------------------------------------- */

/** Successes needed for a group check of `n`: at least half, i.e. ceil(n / 2). */
export const getGroupCheckThreshold = n => Math.ceil(n / 2);

/**
 * Exact distribution of the number of successes among independent rolls with differing odds
 * (dynamic programming, not a binomial). The group check passes when at least ceil(n/2) succeed.
 * For an empty group every probability is 0.
 * @param {number[]} ps Individual success probabilities.
 * @returns {{n: number, threshold: number, dist: number[], pPass: number, pAllPass: number, pAllFail: number}}
 *   `dist[j]` is the probability that exactly `j` succeed.
 */
export function groupCheckDistribution (ps) {
	const n = ps?.length || 0;
	const threshold = getGroupCheckThreshold(n);
	let dist = [1];
	for (let i = 0; i < n; ++i) {
		const p = ps[i];
		const next = new Array(i + 2).fill(0);
		for (let j = 0; j <= i; ++j) {
			next[j + 1] += dist[j] * p;
			next[j] += dist[j] * (1 - p);
		}
		dist = next;
	}
	if (!n) return {n, threshold, dist, pPass: 0, pAllPass: 0, pAllFail: 0};
	let pPass = 0;
	for (let j = threshold; j <= n; ++j) pPass += dist[j];
	return {n, threshold, dist, pPass, pAllPass: dist[n], pAllFail: dist[0]};
}

/* ---------------------------------------------------------------------------------------------- */
/*  Export                                                                                        */
/* ---------------------------------------------------------------------------------------------- */

export const PartyTrackerEngine = Object.freeze({
	ABILITIES,
	SPEED_MODES,
	STANDARD_SKILLS,
	TGTT_SKILLS,
	SKILL_TO_ABILITY,
	EXHAUSTION_RULES,
	DEFAULT_EXHAUSTION_RULES,
	LOAD_THRESHOLDS,
	ROLL_MODES,

	getTotalLevel,
	getProficiencyBonus,
	getAbilityMod,

	isTgttOn,
	isTgttCritsOn,
	getSkillKeys,
	getLinguisticsBonus,
	getSkillBonusRaw,
	getSkillBonus,
	getSaveBonus,
	getInitiativeFlatBonus,
	getInitiativeBonus,
	getPassiveScore,

	getCarryCapacity,
	getLoadLevel,
	getLoadInfo,
	getPartyLoad,
	getJumpDistances,

	normalizeExhaustionRules,
	getExhaustionRules,
	getExhaustionEffects,
	getCharExhaustion,
	getExhaustionD20Penalty,
	getExhaustionDcPenalty,
	getExhaustionSpeedPenalty,
	getMaxExhaustion,

	getCombatMethodDc,
	getStaminaMax,

	isDowned,
	getSpeedInfo,
	getEffectiveSpeeds,

	combineRollModes,
	d20FaceSucceeds,
	pD20Success,
	getConditionRollEffects,
	getRollStatus,
	getRollBonusSources,
	getRollOdds,

	getGroupCheckThreshold,
	groupCheckDistribution,
});

globalThis.PartyTrackerEngine = PartyTrackerEngine;

export default PartyTrackerEngine;
