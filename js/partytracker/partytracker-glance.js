/**
 * Party Tracker — the glance band's facts, per lens. Pure and DOM-free: `glanceFacts()` returns plain data that
 * `partytracker-view-glance.js` renders.
 *
 * Each lens leads with what the DM acts on, and puts the party's weakest link second.
 *
 * Who counts:
 * - `live`: everyone who isn't dead.
 * - `up`: the live characters who aren't downed (0 HP). Only they can be "best" at anything. An unconscious
 *   character notices nothing, talks to no one and trains nobody. When every live character is down, a "best" fact
 *   says so ("No one is standing") instead of naming a downed one.
 * - `standing`: `up`, or `live` when everyone is down. Used for the weakest-link facts, because a downed character's
 *   speed is 0 ft and would otherwise always "set the pace".
 *
 * Ties: every fact that names a best or worst character names all of the tied characters.
 */
import {getCharExhaustion, getInitiativeBonus, getLoadInfo, getPartyLoad, getPassiveScore, getSkillBonus, getSpeedInfo, isDowned} from "./partytracker-engine.js";
import {hpState, isHomebrewSkill, matrixSkills} from "./partytracker-view-columns.js";

export const GLANCE_PASSIVES = Object.freeze([["Perception", "perception"], ["Investigation", "investigation"], ["Insight", "insight"]]);
export const GLANCE_VOICES = Object.freeze([["Insight", "insight"], ["Persuasion", "persuasion"], ["Deception", "deception"]]);

/** Initiative bonus (Dex mod + `sheetBonuses.initiative` + `bonuses.initiative`): the engine's `getInitiativeBonus`, shared with the table, drawer and roster. */
export const initiativeOf = getInitiativeBonus;

export const liveOf = chars => (chars || []).filter(c => hpState(c) !== "dead");
export const upOf = live => live.filter(c => !isDowned(c));
export const standingOf = (live) => {
	const up = upOf(live);
	return up.length ? up : live;
};

/** The highest (`"max"`) or lowest (`"min"`) value of `f`, with every character that has it. Empty in, `{v: null, who: []}` out. */
export function extreme (chars, f, pick = "min") {
	if (!chars?.length) return {v: null, who: []};
	const vals = chars.map(f);
	const v = pick === "max" ? Math.max(...vals) : Math.min(...vals);
	return {v, who: chars.filter((c, i) => vals[i] === v)};
}

const byInitiative = (a, b) => initiativeOf(b) - initiativeOf(a)
	|| (b.abilities?.dex ?? 10) - (a.abilities?.dex ?? 10)
	|| String(a.name || "").localeCompare(String(b.name || ""));

const isConcentrating = c => (c.conditions || []).some(x => x?.name === "Concentrating");
const walkOf = settings => c => getSpeedInfo(c, settings).effective.walk;
const prof = (c, k) => Number(c.skillProficiencies?.[k]) || 0;

/** Every skill in play (core, plus Thelemar with TGTT on), whatever the table's column filter shows. */
export const coverageSkills = settings => matrixSkills(settings, "all").flatMap(([, keys]) => keys);

/**
 * Party coverage: for core and Thelemar skills, how many have someone trained (proficient or expert), out of how
 * many, plus the skills nobody has.
 * @returns {{core: {have: number, total: number}, tgtt: {have: number, total: number}, gaps: string[]}}
 */
export function skillCoverage (live, settings) {
	const keys = coverageSkills(settings);
	const gaps = keys.filter(k => !live.some(c => prof(c, k) >= 1));
	const fam = (hb) => {
		const ks = keys.filter(k => isHomebrewSkill(k) === hb);
		return {have: ks.filter(k => !gaps.includes(k)).length, total: ks.length};
	};
	return {core: fam(false), tgtt: fam(true), gaps};
}

/** How many of the skills in play a character is trained in. */
export const trainedCount = (c, settings) => coverageSkills(settings).filter(k => prof(c, k) >= 1).length;

const rankRows = (pool, defs, f) => defs.map(([label, key]) => ({key, label, ...extreme(pool, c => f(c, key), "max")}));

/* ---------- Per lens ---------- */

function combatFacts (live) {
	const order = [...live].sort(byInitiative);
	return [
		{id: "init", kind: "order", label: "Initiative order", note: "Dex + bonus", grow: true, rows: order.map(c => ({c, v: initiativeOf(c)}))},
		{id: "conc", kind: "people", label: "Concentrating", who: live.filter(isConcentrating), empty: "No one"},
		{id: "ac", kind: "big", label: "Lowest AC", ...extreme(live, c => Number(c.ac) || 0)},
	];
}

function explorationFacts (live, settings) {
	const up = upOf(live);
	const facts = [];
	// The best passive decides whether the group notices; the lowest still matters for surprise.
	facts.push({id: "passives",
		kind: "rank",
		label: "Best passives",
		grow: true,
		empty: "No one is standing",
		rows: up.length ? GLANCE_PASSIVES.map(([label, key]) => {
			const f = c => getPassiveScore(c, settings, key);
			const hi = extreme(up, f, "max");
			const lo = extreme(up, f);
			return {key, label, ...hi, lo: lo.v < hi.v ? lo : null};
		}) : []});
	if (live.some(c => c.senses && "darkvision" in c.senses)) {
		facts.push({id: "dv",
			kind: "darkvision",
			label: "Darkvision",
			who: live.filter(c => c.senses?.darkvision > 0),
			without: live.filter(c => !(c.senses?.darkvision > 0))});
	}
	facts.push({id: "slow", kind: "big", label: "Slowest walker", unit: "ft", ...extreme(standingOf(live), walkOf(settings))});
	return facts;
}

function socialFacts (live, settings) {
	const up = upOf(live);
	const facts = [{id: "voices",
		kind: "rank",
		label: "Best voices",
		grow: true,
		signed: true,
		empty: "No one is standing",
		rows: up.length ? rankRows(up, GLANCE_VOICES, (c, k) => getSkillBonus(c, settings, k)) : []}];
	const langs = new Map();
	for (const c of live) {
		for (const l of c.languages || []) {
			const name = String(l || "").trim();
			if (!name) continue;
			if (!langs.has(name)) langs.set(name, []);
			if (!langs.get(name).includes(c)) langs.get(name).push(c);
		}
	}
	if (langs.size) {
		const all = [...langs];
		facts.push({id: "langs",
			kind: "langs",
			label: "Languages",
			note: `${langs.size} known`,
			grow: true,
			shared: all.filter(([, w]) => w.length === live.length).map(([l]) => l).sort((a, b) => a.localeCompare(b)),
			rest: all.filter(([, w]) => w.length < live.length)
				.sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
				.map(([lang, who]) => ({lang, who}))});
	}
	return facts;
}

function travelFacts (live, settings) {
	const facts = [{id: "pace", kind: "big", label: "Sets the pace", unit: "ft", ...extreme(standingOf(live), walkOf(settings))}];
	const party = getPartyLoad(live, settings);
	const loads = live.map(c => ({c, ...getLoadInfo(c, settings)}));
	facts.push({id: "load",
		kind: "load",
		label: "Party load",
		...party,
		shares: loads.filter(r => r.weight > 0).map(r => ({c: r.c, weight: r.weight, level: r.level}))});
	const close = extreme(loads, r => r.pct, "max");
	// Nobody carrying anything isn't a finding: every character would tie at 0%.
	if (close.who.length && close.v > 0) {
		const top = close.who[0];
		facts.push({id: "closest",
			kind: "closest",
			label: "Closest to limit",
			pct: close.v,
			who: close.who.map(r => r.c),
			weight: top.weight,
			capacity: top.capacity,
			level: top.level});
	}
	facts.push({id: "exh",
		kind: "exhaustion",
		label: "Exhaustion",
		grow: true,
		empty: "No one is exhausted",
		rows: live.filter(c => (c.exhaustionLevel || 0) > 0)
			.map(c => ({c, level: c.exhaustionLevel, d20: getCharExhaustion(c, settings).d20Penalty}))
			.sort((a, b) => b.level - a.level || String(a.c.name).localeCompare(String(b.c.name)))});
	return facts;
}

function skillsFacts (live, settings) {
	const up = upOf(live);
	const keys = coverageSkills(settings);
	const facts = [{id: "cov", kind: "coverage", label: "Party coverage", grow: true, ...skillCoverage(live, settings)}];
	const vers = extreme(up, c => trainedCount(c, settings), "max");
	facts.push(vers.who.length
		? {id: "vers", kind: "big", label: "Most versatile", unit: "trained", ...vers}
		: {id: "vers", kind: "people", label: "Most versatile", who: [], empty: "No one is standing"});
	const experts = live.map(c => ({c, keys: keys.filter(k => prof(c, k) >= 2)})).filter(r => r.keys.length);
	if (experts.length) facts.push({id: "exp", kind: "expertise", label: "Expertise", rows: experts});
	return facts;
}

/**
 * The glance band's facts for a lens, or `[]` when nobody is alive. Each fact is `{id, kind, label, note?, grow?, …}`;
 * `kind` picks the renderer: `order`, `people`, `big`, `rank`, `darkvision`, `langs`, `load`, `closest`,
 * `exhaustion`, `coverage` or `expertise`.
 */
export function glanceFacts (chars, settings, lens) {
	const live = liveOf(chars);
	if (!live.length) return [];
	switch (lens) {
		case "combat": return combatFacts(live);
		case "exploration": return explorationFacts(live, settings);
		case "social": return socialFacts(live, settings);
		case "travel": return travelFacts(live, settings);
		case "skills": return skillsFacts(live, settings);
		default: return [];
	}
}
