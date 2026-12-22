/**
 * Party Tracker glance band facts (js/partytracker/partytracker-glance.js): what each lens leads with, the weakest
 * link second, ties naming everyone tied, and downed characters never counting as "best".
 */

import {extreme, glanceFacts, initiativeOf, skillCoverage, standingOf, trainedCount} from "../../../js/partytracker/partytracker-glance.js";
import {STANDARD_SKILLS, TGTT_SKILLS} from "../../../js/partytracker/partytracker-engine.js";

const S = {exhaustionRules: "thelemar"};
const TG = {...S, enableTgtt: true};

let n = 0;
const mk = (o = {}) => ({
	id: o.id || `c${++n}`,
	name: o.name || `Hero ${n}`,
	level: 5,
	hp: {current: 30, max: 30, temp: 0},
	abilities: {str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10, ...o.abilities},
	skillProficiencies: {},
	conditions: [],
	languages: [],
	speed: {walk: 30},
	ac: 12,
	...o,
});
const down = o => mk({...o, hp: {current: 0, max: 30, temp: 0}});
const dead = o => mk({...o, hp: {current: 0, max: 30, temp: 0}, deathSaves: {fail: 3, success: 0}});

const fact = (facts, id) => facts.find(f => f.id === id);
const names = who => who.map(c => c.name);

describe("helpers", () => {
	test("extreme names every tied character", () => {
		const a = mk({name: "A", ac: 12}); const b = mk({name: "B", ac: 12}); const c = mk({name: "C", ac: 15});
		expect(extreme([a, b, c], x => x.ac)).toEqual({v: 12, who: [a, b]});
		expect(extreme([a, b, c], x => x.ac, "max")).toEqual({v: 15, who: [c]});
		expect(extreme([], x => x.ac)).toEqual({v: null, who: []});
	});

	test("initiative is Dex mod plus the flat bonus", () => {
		expect(initiativeOf(mk({abilities: {dex: 16}, bonuses: {initiative: 2}}))).toBe(5);
		expect(initiativeOf(mk({abilities: {dex: 8}}))).toBe(-1);
	});

	test("standing falls back to everyone alive when all are down", () => {
		const a = down({name: "A"}); const b = down({name: "B"});
		expect(standingOf([a, b])).toEqual([a, b]);
		const c = mk({name: "C"});
		expect(standingOf([a, c])).toEqual([c]);
	});
});

describe("glanceFacts", () => {
	test("nobody alive → no facts; the dead are left out everywhere", () => {
		expect(glanceFacts([dead()], S, "combat")).toEqual([]);
		const f = glanceFacts([dead({name: "Ghost", ac: 5}), mk({name: "Kira", ac: 14})], S, "combat");
		expect(fact(f, "ac")).toMatchObject({v: 14});
		expect(names(fact(f, "init").rows.map(r => r.c))).toEqual(["Kira"]);
	});

	test("combat: initiative order by init, then Dex score, then name; concentrating; lowest AC with ties", () => {
		const a = mk({name: "Ash", abilities: {dex: 14}, ac: 13});
		const b = mk({name: "Bo", abilities: {dex: 15}, ac: 13});
		const c = mk({name: "Cy", abilities: {dex: 10}, bonuses: {initiative: 5}, ac: 18, conditions: [{name: "Concentrating"}]});
		const d = mk({name: "Al", abilities: {dex: 14}, ac: 16});
		const f = glanceFacts([a, b, c, d], S, "combat");
		expect(f.map(x => x.id)).toEqual(["init", "conc", "ac"]);
		expect(fact(f, "init").rows.map(r => [r.c.name, r.v])).toEqual([["Cy", 5], ["Bo", 2], ["Al", 2], ["Ash", 2]]);
		expect(names(fact(f, "conc").who)).toEqual(["Cy"]);
		expect(fact(f, "ac")).toMatchObject({v: 13});
		expect(names(fact(f, "ac").who)).toEqual(["Ash", "Bo"]);
	});

	test("exploration: a downed character never has the best passive, even with the highest score", () => {
		const sharp = down({name: "Sharp", abilities: {wis: 20}, skillProficiencies: {perception: 2}});
		const a = mk({name: "A", abilities: {wis: 14}});
		const b = mk({name: "B", abilities: {wis: 14}});
		const c = mk({name: "C", abilities: {wis: 8}});
		const per = fact(glanceFacts([sharp, a, b, c], S, "exploration"), "passives").rows.find(r => r.key === "perception");
		expect(per.v).toBe(12);
		expect(names(per.who)).toEqual(["A", "B"]);
		expect(per.lo).toMatchObject({v: 9});
		expect(names(per.lo.who)).toEqual(["C"]);
	});

	test("exploration: no 'lowest' when everyone ties; everyone down → no best passives", () => {
		const rows = fact(glanceFacts([mk(), mk()], S, "exploration"), "passives").rows;
		expect(rows.every(r => r.lo === null && r.who.length === 2)).toBe(true);
		expect(fact(glanceFacts([down(), down()], S, "exploration"), "passives").rows).toEqual([]);
	});

	test("exploration: darkvision only when someone records senses; slowest walker skips the downed", () => {
		const elf = mk({name: "Elf", senses: {darkvision: 60}, speed: {walk: 35}});
		const human = mk({name: "Human", senses: {}, speed: {walk: 30}});
		const dwarf = down({name: "Dwarf", speed: {walk: 25}});
		const f = glanceFacts([elf, human, dwarf], S, "exploration");
		expect(names(fact(f, "dv").who)).toEqual(["Elf"]);
		expect(names(fact(f, "dv").without)).toEqual(["Human", "Dwarf"]);
		expect(fact(f, "slow")).toMatchObject({v: 30});
		expect(names(fact(f, "slow").who)).toEqual(["Human"]);
		expect(fact(glanceFacts([mk(), mk()], S, "exploration"), "dv")).toBeUndefined();
	});

	test("social: best voices skip the downed; languages split into shared and the rest by speakers", () => {
		const bard = down({name: "Bard", abilities: {cha: 20}, skillProficiencies: {persuasion: 2}, languages: ["Common"]});
		const a = mk({name: "Aya", abilities: {cha: 14}, languages: ["Common", "Elvish", "Draconic"]});
		const b = mk({name: "Ben", abilities: {cha: 12}, languages: ["Common", "Elvish"]});
		const f = glanceFacts([bard, a, b], S, "social");
		const pers = fact(f, "voices").rows.find(r => r.key === "persuasion");
		expect(pers.v).toBe(2);
		expect(names(pers.who)).toEqual(["Aya"]);
		const langs = fact(f, "langs");
		expect(langs.note).toBe("3 known");
		expect(langs.shared).toEqual(["Common"]);
		expect(langs.rest.map(r => [r.lang, names(r.who)])).toEqual([["Elvish", ["Aya", "Ben"]], ["Draconic", ["Aya"]]]);
	});

	test("travel: pace, party load, closest to limit and exhaustion", () => {
		const a = mk({name: "Ana", abilities: {str: 10}, currentWeight: 120, speed: {walk: 30}});
		const b = mk({name: "Bel", abilities: {str: 10}, currentWeight: 60, speed: {walk: 25}, exhaustionLevel: 2});
		const f = glanceFacts([a, b], S, "travel");
		expect(fact(f, "pace")).toMatchObject({v: 25});
		expect(names(fact(f, "pace").who)).toEqual(["Bel"]);
		expect(fact(f, "load")).toMatchObject({weight: 180, capacity: 300, pct: 60, level: "ok"});
		expect(fact(f, "load").shares.map(r => r.weight)).toEqual([120, 60]);
		expect(fact(f, "closest")).toMatchObject({pct: 80, level: "warn", weight: 120, capacity: 150});
		expect(names(fact(f, "closest").who)).toEqual(["Ana"]);
		expect(fact(f, "exh").rows.map(r => [r.c.name, r.level, r.d20])).toEqual([["Bel", 2, -2]]);
	});

	test("travel: nobody carrying anything has no 'closest to limit'", () => {
		expect(fact(glanceFacts([mk(), mk()], S, "travel"), "closest")).toBeUndefined();
	});

	test("skills: coverage counts core always and Thelemar only with TGTT on", () => {
		const a = mk({name: "A", skillProficiencies: {athletics: 1, stealth: 2}});
		const cov = skillCoverage([a], S);
		expect(cov.core).toEqual({have: 2, total: STANDARD_SKILLS.length});
		expect(cov.tgtt).toEqual({have: 0, total: 0});
		expect(cov.gaps).toHaveLength(STANDARD_SKILLS.length - 2);
		expect(cov.gaps).not.toContain("athletics");
		const tg = skillCoverage([a], TG);
		expect(tg.tgtt.total).toBe(TGTT_SKILLS.length);
		expect(tg.gaps).toEqual(expect.arrayContaining(TGTT_SKILLS));
	});

	test("skills: most versatile names ties and skips the downed; expertise lists expert skills", () => {
		const sage = down({name: "Sage", skillProficiencies: {arcana: 1, history: 1, nature: 1, religion: 1}});
		const a = mk({name: "A", skillProficiencies: {arcana: 1, stealth: 2}});
		const b = mk({name: "B", skillProficiencies: {history: 1, nature: 1}});
		const f = glanceFacts([sage, a, b], S, "skills");
		expect(trainedCount(sage, S)).toBe(4);
		expect(fact(f, "vers")).toMatchObject({v: 2, unit: "trained"});
		expect(names(fact(f, "vers").who)).toEqual(["A", "B"]);
		// Coverage counts everyone alive, downed included: they are still trained.
		expect(fact(f, "cov").gaps).not.toContain("religion");
		expect(fact(f, "exp").rows.map(r => [r.c.name, r.keys])).toEqual([["A", ["stealth"]]]);
		expect(fact(glanceFacts([down(), down()], S, "skills"), "vers")).toMatchObject({kind: "people", who: []});
	});
});
