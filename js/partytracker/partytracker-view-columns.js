/**
 * Party Tracker table — pure data for the views: column sets per lens, condition lists, HP state,
 * sorting and the inline-editor parsers. No DOM; every number goes through the engine.
 */
import {
	ABILITIES,
	SKILL_TO_ABILITY,
	STANDARD_SKILLS,
	TGTT_SKILLS,
	getCharExhaustion,
	getCombatMethodDc,
	getInitiativeBonus,
	getJumpDistances,
	getLoadInfo,
	getMaxExhaustion,
	getPassiveScore,
	getSkillBonus,
	getSpeedInfo,
	isDowned,
	isTgttOn,
} from "./partytracker-engine.js";

export const ABILITY_NAMES = Object.freeze({str: "Strength", dex: "Dexterity", con: "Constitution", int: "Intelligence", wis: "Wisdom", cha: "Charisma"});
export const ABILITY_SHORT = Object.freeze({str: "STR", dex: "DEX", con: "CON", int: "INT", wis: "WIS", cha: "CHA"});

export const SKILL_NAMES = Object.freeze({
	athletics: "Athletics",
	acrobatics: "Acrobatics",
	sleightOfHand: "Sleight of Hand",
	stealth: "Stealth",
	arcana: "Arcana",
	history: "History",
	investigation: "Investigation",
	nature: "Nature",
	religion: "Religion",
	animalHandling: "Animal Handling",
	insight: "Insight",
	medicine: "Medicine",
	perception: "Perception",
	survival: "Survival",
	deception: "Deception",
	intimidation: "Intimidation",
	performance: "Performance",
	persuasion: "Persuasion",
	cooking: "Cooking",
	culture: "Culture",
	endurance: "Endurance",
	engineering: "Engineering",
	harvesting: "Harvesting",
	linguistics: "Linguistics",
	might: "Might",
});

export const isHomebrewSkill = (k) => TGTT_SKILLS.includes(k);
export const skillName = (k) => SKILL_NAMES[k] || k;

/** Skills grouped by ability; the Thelemar skills sit alphabetised among the core ones, as on a TGTT sheet. */
export const SKILL_GROUPS = Object.freeze(ABILITIES.map(ab => [ab, Object.keys(SKILL_TO_ABILITY)
	.filter(k => SKILL_TO_ABILITY[k] === ab)
	.sort((a, b) => skillName(a).localeCompare(skillName(b)))]));

export const SKILL_FILTERS = Object.freeze([["all", "All"], ["core", "Core"], ["tgtt", "Thelemar"]]);

/** The skills filter actually in force: TGTT off always means core. */
export const effectiveSkillFilter = (filter, settings) => (isTgttOn(settings) && ["all", "core", "tgtt"].includes(filter) ? filter : "core");

/** `[[ability, [skillKey…]]…]` for the Skills matrix, empty groups dropped. */
export function matrixSkills (settings, filter = "all") {
	const f = effectiveSkillFilter(filter, settings);
	return SKILL_GROUPS
		.map(([ab, keys]) => [ab, keys.filter(k => (f === "core" ? STANDARD_SKILLS.includes(k) : f === "tgtt" ? isHomebrewSkill(k) : true))])
		.filter(([, keys]) => keys.length);
}

/* ---------- Conditions ---------- */

export const CONDITIONS = Object.freeze(["Blinded", "Charmed", "Deafened", "Frightened", "Grappled", "Incapacitated", "Invisible",
	"Paralyzed", "Petrified", "Poisoned", "Prone", "Restrained", "Stunned", "Unconscious"]);
export const CONDITIONS_MORE = Object.freeze(["Concentrating", "Hidden", "Surprised", "Bleeding", "Burning", "Dazed"]);
/** One-line summaries for the condition picker (the hover window shows the full site text). */
export const CONDITION_RULES = Object.freeze({
	Blinded: "Can't see. Attacks against it have Advantage; its attacks have Disadvantage.",
	Charmed: "Can't attack the charmer; the charmer has Advantage on social checks against it.",
	Deafened: "Can't hear.",
	Frightened: "Disadvantage on checks and attacks while the source is in sight; can't move closer.",
	Grappled: "Speed 0. Disadvantage on attacks against anyone but the grappler.",
	Incapacitated: "No actions, Bonus Actions, or Reactions. Concentration breaks.",
	Invisible: "Attacks against it have Disadvantage; its attacks have Advantage.",
	Paralyzed: "Incapacitated, Speed 0, fails Str/Dex saves; hits within 5 ft. are crits.",
	Petrified: "Turned to stone. Incapacitated, resistant to all damage.",
	Poisoned: "Disadvantage on attack rolls and ability checks.",
	Prone: "Crawl only. Melee attacks against it have Advantage; ranged have Disadvantage.",
	Restrained: "Speed 0. Disadvantage on attacks and Dex saves; attacks against it have Advantage.",
	Stunned: "Incapacitated, fails Str/Dex saves; attacks against it have Advantage.",
	Unconscious: "Incapacitated and Prone, drops what it holds; hits within 5 ft. are crits.",
	Concentrating: "Maintaining a concentration spell.",
	Hidden: "Unseen and unheard; position unknown to enemies.",
	Surprised: "Disadvantage on Initiative.",
	Bleeding: "Thelemar status: loses HP at the start of each turn until treated.",
	Burning: "Takes fire damage each turn until an action is used to douse it.",
	Dazed: "Thelemar status: can take an action or a move, not both.",
});
export const INCAP = Object.freeze(["Unconscious", "Paralyzed", "Petrified", "Stunned", "Incapacitated"]);
export const CHIP_MAX = 2;
export const EXH_CHIP = "__exh";

/** Chip order: incapacitating first, then exhaustion, then the rest in the order they were added. */
export function chipItems (c) {
	const items = (c.conditions || []).map((x, i) => ({name: x.name, source: x.source, rank: INCAP.includes(x.name) ? 0 : 2, i}));
	if (c.exhaustionLevel) items.push({name: EXH_CHIP, rank: 1, i: -1});
	return items.sort((a, b) => a.rank - b.rank || a.i - b.i);
}

/** Chips to show inline and the rest folded into "+N" (never "+1": three chips show as three). */
export function splitChips (items, max = CHIP_MAX) {
	const shown = items.length > max + 1 ? items.slice(0, max) : items;
	return {shown, rest: items.slice(shown.length)};
}

/* ---------- Names, HP ---------- */

export const signed = n => (n >= 0 ? `+${n}` : `${n}`);

/** A sum or complement can round to 1 even when the distribution still has a nonzero failure tail. */
export function formatOdds (p, canFail = p < 1) {
	if (p == null) return "—";
	if (!canFail) return "100%";
	// Keep exact 1% and 99% at their boundaries despite floating-point error (e.g. two 90% rolls).
	if (p > 0.99 + Number.EPSILON) return ">99%";
	if (p > 0 && p < 0.01 - Number.EPSILON) return "<1%";
	return `${Math.round(p * 100)}%`;
}

export const initials = name => String(name || "?").split(/[\s-]+/).filter(Boolean).slice(0, 2).map(p => p[0]).join("").toUpperCase() || "?";
export const classLine = c => (c.classes || []).filter(x => x?.name).map(x => `${x.name} ${x.level || ""}`.trim()).join(" / ");
export const shortName = c => {
	const p = String(c?.name || "").split(" ").filter(Boolean);
	return /^(brother|sister|sir|lady|lord|dame|father|mother)$/i.test(p[0] || "") && p[1] ? p[1] : (p[0] || "");
};

export const HP_STATE_LABEL = Object.freeze({healthy: "Healthy", bloodied: "Bloodied", critical: "Critical", down: "Down", stable: "Stable", dead: "Dead"});

/** healthy / bloodied (≤ ½) / critical (≤ ¼) / down / stable / dead. Untracked HP (max 0) counts as healthy. */
export function hpState (c) {
	const {current = 0, max = 0} = c.hp || {};
	if (isDowned(c)) {
		const ds = c.deathSaves || {};
		return (ds.fail || 0) >= 3 ? "dead" : (ds.success || 0) >= 3 ? "stable" : "down";
	}
	if (max <= 0) return "healthy";
	const r = current / max;
	if (r <= 0.25) return "critical";
	if (r <= 0.5) return "bloodied";
	return "healthy";
}

/** Fill ratios for the HP bar and ring: current, and temp HP stacked after it. */
export function hpRatios (hp = {}) {
	const max = hp.max || 0;
	if (max <= 0) return {r: 1, tw: 0};
	const r = Math.max(0, Math.min(1, (hp.current || 0) / max));
	return {r, tw: Math.max(0, Math.min(1 - r, (hp.temp || 0) / max))};
}

/** Downed first (most failed death saves first), then everyone else in party order. */
export function triageOrder (chars) {
	const down = chars.filter(isDowned).sort((a, b) => (b.deathSaves?.fail || 0) - (a.deathSaves?.fail || 0));
	return [...down, ...chars.filter(c => !isDowned(c))];
}

/* ---------- Lens columns ---------- */

const ft = v => (v ? `${v} ft` : "—");

/**
 * Lens column definitions. `get(c, s)` is the displayed text; `kind` picks a special cell.
 * Stamina is not stored on the Party Tracker character, so the Combat lens leaves it out.
 */
export const LENS_COLS = Object.freeze({
	combat: [
		{id: "init", label: "Initiative", get: c => signed(getInitiativeBonus(c))},
		{id: "speed", label: "Speed", kind: "speed"},
		{id: "saves", label: "Saving throws", kind: "saves"},
		{id: "cdc", label: "Combat Method DC", tgtt: true, get: (c, s) => getCombatMethodDc(c, s) ?? "—"},
	],
	exploration: [
		{id: "pinv", label: "Passive Investigation", get: (c, s) => getPassiveScore(c, s, "investigation")},
		{id: "pins", label: "Passive Insight", get: (c, s) => getPassiveScore(c, s, "insight")},
		{id: "speed3", label: "Speed", kind: "speed"},
		{id: "dv", label: "Darkvision", get: c => ft(c.senses?.darkvision)},
		{id: "stealth", label: "Stealth", get: (c, s) => signed(getSkillBonus(c, s, "stealth"))},
		{id: "survival", label: "Survival", get: (c, s) => signed(getSkillBonus(c, s, "survival"))},
		{id: "jump", label: "Long / high jump", get: (c, s) => { const j = getJumpDistances(c, s); return `${j.longRunning}/${j.highRunning} ft`; }},
	],
	social: [
		{id: "pins2", label: "Passive Insight", get: (c, s) => getPassiveScore(c, s, "insight")},
		{id: "pers", label: "Persuasion", get: (c, s) => signed(getSkillBonus(c, s, "persuasion"))},
		{id: "dec", label: "Deception", get: (c, s) => signed(getSkillBonus(c, s, "deception"))},
		{id: "intim", label: "Intimidation", get: (c, s) => signed(getSkillBonus(c, s, "intimidation"))},
		{id: "ling", label: "Linguistics", tgtt: true, get: (c, s) => signed(getSkillBonus(c, s, "linguistics"))},
		{id: "langs", label: "Languages", get: c => (c.languages || []).join(", ")},
	],
	travel: [
		{id: "speed2", label: "Speed", kind: "speed"},
		{id: "load", label: "Load (carried / capacity)", kind: "load"},
		{id: "endur", label: "Endurance", tgtt: true, get: (c, s) => signed(getSkillBonus(c, s, "endurance"))},
		{id: "surv2", label: "Survival", get: (c, s) => signed(getSkillBonus(c, s, "survival"))},
		{id: "exh", label: "Exhaustion", get: (c, s) => `${getCharExhaustion(c, s).level}/${getMaxExhaustion(s)}`},
		{id: "ja", label: "Journey actions", get: c => c.journeyActions ?? 1},
	],
});

export const lensCols = (lens, settings) => (LENS_COLS[lens] || []).filter(col => !col.tgtt || isTgttOn(settings));

/** Full-word header labels (\n = deliberate second line). Only STR…CHA, AC and HP stay abbreviated. */
export const COL_LABEL = Object.freeze({init: "Initiative",
	speed: "Speed",
	speed2: "Speed",
	speed3: "Speed",
	cdc: "Combat\nMethod DC",
	pinv: "Investigation",
	pins: "Insight",
	pins2: "Insight",
	dv: "Darkvision",
	stealth: "Stealth",
	survival: "Survival",
	surv2: "Survival",
	jump: "Long / high\njump",
	pers: "Persuasion",
	dec: "Deception",
	intim: "Intimidation",
	ling: "Linguistics",
	langs: "Languages",
	load: "Load",
	endur: "Endurance",
	exh: "Exhaustion",
	ja: "Journey\nactions"});
export const COL_SPAN = Object.freeze({pinv: "Passive", pins: "Passive", pins2: "Passive", saves: "Saving throws"});

const firstNum = v => { const m = String(v).match(/-?\d+(\.\d+)?/); return m ? Number(m[0]) : -Infinity; };
const colWidth = (chars, f) => Math.max(2, ...chars.map(c => String(f(c)).length));

/**
 * The visible columns, in order. Each: `{id, label, aria, span, cls, grp, val, w, lens, skill, top}`.
 * - `val(c)` is the sort key (absent = not sortable); `w` the widest value in ch, for right-aligned digits.
 * - `grp`: name / vitals / lens / ab:<ability> / pad / check.
 * @param {object} o
 * @param {Array} o.chars Characters (deserialized).
 * @param {object} o.settings
 * @param {string} o.lens
 * @param {string} [o.skillFilter]
 * @param {boolean} [o.check] Add the odds column (Phase 5) last.
 * @param {boolean} [o.compact] Keep HP and conditions even when comparing skills.
 */
export function getColumns ({chars, settings: s, lens, skillFilter = "all", check = false, compact = false}) {
	const ppVal = c => getPassiveScore(c, s, "perception");
	const ppCol = {id: "pp", label: "Perception", aria: "Passive Perception", span: "Passive", cls: "c-num c-pri", grp: "vitals", w: colWidth(chars, ppVal), val: ppVal};
	const cols = [{id: "name", label: "Character", cls: "c-name", grp: "name", val: c => String(c.name || "").toLowerCase()}];
	if (lens !== "skills" || compact) {
		cols.push({id: "hp", label: "HP", aria: "Hit points", cls: "c-hp", grp: "vitals", val: c => (c.hp?.max ? (c.hp.current || 0) / c.hp.max : 1)});
		if (lens !== "skills") cols.push({id: "ac", label: "AC", aria: "Armor Class", cls: "c-num c-pri", grp: "vitals", w: colWidth(chars, c => c.ac ?? 10), val: c => c.ac ?? 10});
		cols.push({id: "cond", label: "Conditions", cls: "c-cond", grp: "vitals", val: c => (c.conditions?.length || 0) + (c.exhaustionLevel ? 1 : 0)});
	}
	if (lens === "skills") {
		const live = chars.filter(c => !isDowned(c));
		matrixSkills(s, skillFilter).forEach(([ab, keys], gi) => keys.forEach((k, i) => {
			const top = live.length > 1 ? Math.max(...live.map(c => getSkillBonus(c, s, k))) : null;
			cols.push({id: `sk:${k}`,
				skill: k,
				label: skillName(k),
				grp: `ab:${ab}`,
				top,
				cls: `c-sk${gi % 2 ? " sk-alt" : ""}${i === 0 ? " g-start" : ""}`,
				val: c => getSkillBonus(c, s, k)});
		}));
		if (!compact) cols.push({id: "pad", grp: "pad", cls: "c-pad"});
	} else {
		// Exploration leads with passives, so Perception joins the lens block under one "Passive" span.
		cols.push(lens === "exploration" ? {...ppCol, grp: "lens", cls: "c-lens c-num c-pri g-start"} : ppCol);
		lensCols(lens, s).forEach((col, i) => {
			const kind = col.kind === "saves" ? "c-saves" : col.kind === "speed" ? "c-spd" : col.kind === "load" ? "c-load" : col.id === "langs" ? "c-text" : "c-num";
			const val = col.kind === "saves" ? null
				: col.kind === "speed" ? c => getSpeedInfo(c, s).effective.walk
					: col.kind === "load" ? c => getLoadInfo(c, s).pct
						: col.id === "langs" ? c => c.languages?.length || 0
							: c => firstNum(col.get(c, s));
			const first = i === 0 && lens !== "exploration";
			cols.push({id: col.id,
				label: COL_LABEL[col.id] || col.label,
				aria: col.id === "load" ? "Load, carried of capacity" : col.label,
				span: COL_SPAN[col.id],
				grp: "lens",
				cls: `c-lens ${kind}${first ? " g-start" : ""}`,
				lens: col,
				val,
				w: kind === "c-num" ? colWidth(chars, c => col.get(c, s)) : null});
		});
	}
	if (check) cols.push({id: "check", label: "Chance", cls: "c-check", grp: "check", val: null});
	return cols;
}

/** Stable sort by a column's `val`; returns the list unchanged without a usable sort. */
export function sortRows (list, cols, sort) {
	if (!sort) return list;
	const col = cols.find(c => c.id === sort.col && c.val);
	if (!col) return list;
	const dir = sort.dir === "asc" ? 1 : -1;
	return list.map((c, i) => [c, i, col.val(c)]).sort((a, b) => {
		if (a[2] < b[2]) return -dir;
		if (a[2] > b[2]) return dir;
		return a[1] - b[1];
	}).map(x => x[0]);
}

/** Header click: first direction → the other → unsorted. Names and HP start ascending, numbers descending. */
export function cycleSort (sort, colId) {
	const first = colId === "name" || colId === "hp" ? "asc" : "desc";
	if (sort?.col !== colId) return {col: colId, dir: first};
	if (sort.dir === first) return {col: colId, dir: first === "asc" ? "desc" : "asc"};
	return null;
}

/* ---------- Inline editor parsers ---------- */

const normMinus = s => String(s ?? "").trim().replace(/[−–—]/g, "-");

/**
 * HP editor input. Bare number = damage; "+5" heals; "t6" / "temp 6" sets temp HP. A forced sign (the
 * editor's − / + buttons) wins over the typed one.
 * @returns {{delta: number}|{temp: number}|{error: string}}
 */
export function parseHp (raw, forcedSign = null) {
	const s = normMinus(raw).toLowerCase();
	if (!s) return {error: "Type an amount first"};
	const t = s.match(/^(?:t|temp)\s*(\d+)$/);
	if (t) return {temp: Number(t[1])};
	const m = s.match(/^([+-])?\s*(\d+)$/);
	if (!m || Number(m[2]) === 0) return {error: "Try 7, −7, +5 or t6"};
	const n = Number(m[2]);
	const sign = forcedSign || m[1] || "-";
	return {delta: sign === "+" ? n : -n};
}

/**
 * Load editor input: "62" sets the carried weight, "+10" / "−10" adjust it. "lb" is ignored.
 * @returns {{weight: number}|{error: string}}
 */
export function parseLoad (raw, current = 0) {
	const s = normMinus(raw).toLowerCase().replace(/\s*(lbs?|pounds?)\.?$/, "").trim();
	if (!s) return {error: "Type a weight first"};
	const m = s.match(/^([+-])?\s*(\d+(?:\.\d+)?)$/);
	if (!m) return {error: "Try 62, +10 or −10"};
	const n = Number(m[2]);
	const next = m[1] === "+" ? current + n : m[1] === "-" ? current - n : n;
	return {weight: Math.round(Math.max(0, next) * 10) / 10};
}

export const SPEED_LABEL = Object.freeze({walk: "Walk", fly: "Fly", swim: "Swim", climb: "Climb", burrow: "Burrow"});
export const LOAD_LABEL = Object.freeze({warn: "Encumbered", danger: "Over limit"});
