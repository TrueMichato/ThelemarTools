import E from "../../../js/partytracker/partytracker-engine.js";

const TGTT = {enableTgtt: true, thelemar_linguisticsBonus: true, thelemar_carryWeight: true, thelemar_jumping: true, thelemar_criticalRolls: true, exhaustionRules: "thelemar"};
const STD_2014 = {enableTgtt: false, exhaustionRules: "standard"};
const STD_2024 = {enableTgtt: false, exhaustionRules: "2024"};

const mkChar = (over = {}) => ({
	name: "Test",
	classes: [{name: "Fighter", level: 5}],
	abilities: {str: 16, dex: 14, con: 12, int: 10, wis: 13, cha: 8},
	saveProficiencies: {str: true, con: true},
	skillProficiencies: {},
	languages: ["Common"],
	speed: {walk: 30, fly: 0, swim: 0, climb: 0, burrow: 0},
	exhaustionLevel: 0,
	currentWeight: 0,
	powerfulBuild: false,
	overrides: {},
	bonuses: {skills: {}, saves: {}, passives: {}},
	hp: {current: 0, max: 0, temp: 0},
	conditions: [],
	...over,
});

describe("module shape", () => {
	test("is exposed on globalThis and frozen", () => {
		expect(globalThis.PartyTrackerEngine).toBe(E);
		expect(Object.isFrozen(E)).toBe(true);
		expect(Object.isFrozen(E.STANDARD_SKILLS)).toBe(true);
	});

	test("skill lists: 18 core, 7 TGTT, every skill mapped to an ability", () => {
		expect(E.STANDARD_SKILLS).toHaveLength(18);
		expect(E.TGTT_SKILLS).toHaveLength(7);
		for (const s of [...E.STANDARD_SKILLS, ...E.TGTT_SKILLS]) expect(E.ABILITIES).toContain(E.SKILL_TO_ABILITY[s]);
		expect(E.getSkillKeys({})).toHaveLength(18);
		expect(E.getSkillKeys({enableTgtt: true})).toHaveLength(25);
	});
});

describe("modifiers, skills and passives", () => {
	test("proficiency bonus by level and override", () => {
		expect(E.getProficiencyBonus(mkChar({classes: [{level: 1}]}))).toBe(2);
		expect(E.getProficiencyBonus(mkChar({classes: [{level: 4}, {level: 1}]}))).toBe(3);
		expect(E.getProficiencyBonus(mkChar({classes: [{level: 17}]}))).toBe(6);
		expect(E.getProficiencyBonus(mkChar({classes: []}))).toBe(2);
		expect(E.getProficiencyBonus(mkChar({overrides: {proficiencyBonus: 7}}))).toBe(7);
	});

	test("skill bonus: proficiency, expertise, flat bonus and override", () => {
		const c = mkChar({skillProficiencies: {perception: 1, stealth: 2}, bonuses: {skills: {perception: 2}, saves: {}, passives: {perception: 5}}});
		expect(E.getSkillBonus(c, {}, "perception")).toBe(1 + 3 + 2);
		expect(E.getSkillBonus(c, {}, "stealth")).toBe(2 + 6);
		expect(E.getSkillBonus(c, {}, "arcana")).toBe(0);
		expect(E.getSkillBonus(c, {}, "notASkill")).toBe(0);
		expect(E.getSkillBonus(mkChar({overrides: {skillBonuses: {arcana: 9}}}), {}, "arcana")).toBe(9);
		expect(E.getPassiveScore(c, {}, "perception")).toBe(10 + 6 + 5);
	});

	test("initiative: Dex mod + the flat bonus; a missing or non-numeric bonus counts as 0", () => {
		expect(E.getInitiativeBonus(mkChar())).toBe(2);
		expect(E.getInitiativeFlatBonus(mkChar())).toBe(0);
		const c = mkChar({bonuses: {skills: {}, saves: {}, passives: {}, initiative: 3}});
		expect(E.getInitiativeFlatBonus(c)).toBe(3);
		expect(E.getInitiativeBonus(c)).toBe(2 + 3);
		expect(E.getInitiativeBonus(mkChar({abilities: {dex: 8}, bonuses: {initiative: -2}}))).toBe(-1 - 2);
		expect(E.getInitiativeBonus(mkChar({bonuses: {initiative: "5"}}))).toBe(2 + 5);
		expect(E.getInitiativeBonus(mkChar({bonuses: {initiative: "lots"}}))).toBe(2);
		expect(E.getInitiativeBonus({})).toBe(0);
	});

	test("save bonus excludes exhaustion", () => {
		const c = mkChar({exhaustionLevel: 3});
		expect(E.getSaveBonus(c, "str")).toBe(3 + 3);
		expect(E.getSaveBonus(c, "dex")).toBe(2);
	});

	test("TGTT skills use their own abilities; Linguistics adds +1 per non-Common language", () => {
		const c = mkChar({skillProficiencies: {might: 1, harvesting: 1, linguistics: 1}, languages: ["Common", "Elvish", "Dwarvish"]});
		expect(E.getSkillBonus(c, TGTT, "might")).toBe(3 + 3);
		expect(E.getSkillBonus(c, TGTT, "harvesting")).toBe(2 + 3);
		expect(E.getSkillBonus(c, TGTT, "linguistics")).toBe(1 + 3 + 2);
		expect(E.getSkillBonus(c, {...TGTT, thelemar_linguisticsBonus: false}, "linguistics")).toBe(1 + 3);
		expect(E.getSkillBonus(c, {thelemar_linguisticsBonus: true}, "linguistics")).toBe(1 + 3);
		expect(E.getPassiveScore(c, TGTT, "linguistics")).toBe(16);
	});
});

describe("carry capacity and load", () => {
	test("standard: STR × 15, Powerful Build doubles", () => {
		expect(E.getCarryCapacity(mkChar(), {})).toBe(240);
		expect(E.getCarryCapacity(mkChar({powerfulBuild: true}), {})).toBe(480);
		expect(E.getCarryCapacity(mkChar({overrides: {carryCapacity: 123}}), {})).toBe(123);
	});

	test("TGTT: passive Might × 10", () => {
		const c = mkChar({skillProficiencies: {might: 1}});
		expect(E.getCarryCapacity(c, TGTT)).toBe(16 * 10);
		expect(E.getCarryCapacity({...c, powerfulBuild: true}, TGTT)).toBe(320);
	});

	test.each([
		[0, "ok"], [75, "ok"], [76, "warn"], [100, "warn"], [101, "danger"],
	])("load at %i%% is %s", (pct, level) => {
		expect(E.getLoadLevel(pct)).toBe(level);
		const info = E.getLoadInfo(mkChar({currentWeight: pct, overrides: {carryCapacity: 100}}), {});
		expect(info).toEqual({weight: pct, capacity: 100, pct, level});
	});

	test("zero capacity reports 0% rather than dividing by zero", () => {
		expect(E.getLoadInfo(mkChar({currentWeight: 10, overrides: {carryCapacity: 0}}), {})).toEqual({weight: 10, capacity: 0, pct: 0, level: "ok"});
	});

	test("party load sums weight and capacity", () => {
		const a = mkChar({currentWeight: 100});
		const b = mkChar({currentWeight: 260, abilities: {str: 8}});
		expect(E.getPartyLoad([a, b], {})).toEqual({weight: 360, capacity: 240 + 120, pct: 100, level: "warn"});
		expect(E.getPartyLoad([], {}).pct).toBe(0);
	});
});

describe("jump", () => {
	test("standard rules from STR", () => {
		expect(E.getJumpDistances(mkChar(), {})).toEqual({longRunning: 16, longStanding: 8, highRunning: 6, highStanding: 3});
	});

	test("TGTT rules from raw Athletics", () => {
		const c = mkChar({skillProficiencies: {athletics: 1}});
		expect(E.getJumpDistances(c, TGTT)).toEqual({longRunning: 14, longStanding: 7, highRunning: 5, highStanding: 2});
	});
});

describe("exhaustion", () => {
	test("rules descriptors", () => {
		expect(E.getExhaustionRules("2024")).toMatchObject({maxLevel: 6, deathAt: 6});
		expect(E.getExhaustionRules("standard")).toMatchObject({label: "2014", maxLevel: 6, deathAt: 6});
		expect(E.getExhaustionRules("thelemar")).toMatchObject({maxLevel: 10, deathAt: 11});
		expect(E.getExhaustionRules(undefined).variant).toBe("thelemar");
		expect(E.getExhaustionRules("bogus").variant).toBe("thelemar");
		expect(E.getMaxExhaustion({exhaustionRules: "2024"})).toBe(6);
		expect(E.getMaxExhaustion({})).toBe(10);
	});

	test("2024: d20 −2 × level, speed −5 ft × level, death at 6", () => {
		const e3 = E.getExhaustionEffects(3, "2024");
		expect(e3).toMatchObject({d20Penalty: -6, speedPenalty: -15, dcPenalty: 0, isDead: false});
		expect(e3.disadvantage).toEqual({checks: false, saves: false, attacks: false});
		expect(E.getExhaustionEffects(5, "2024").isDead).toBe(false);
		expect(E.getExhaustionEffects(6, "2024").isDead).toBe(true);
	});

	test("2014: disadvantage, halved and zero speed, HP max halved, death at 6 — no flat penalty", () => {
		const at = l => E.getExhaustionEffects(l, "standard");
		expect(at(1)).toMatchObject({d20Penalty: 0, speedPenalty: 0, speedMultiplier: 1, disadvantage: {checks: true, saves: false, attacks: false}});
		expect(at(2).speedMultiplier).toBe(0.5);
		expect(at(3).disadvantage).toEqual({checks: true, saves: true, attacks: true});
		expect(at(3).hpMaxHalved).toBe(false);
		expect(at(4).hpMaxHalved).toBe(true);
		expect(at(5).speedMultiplier).toBe(0);
		expect(at(6).isDead).toBe(true);
	});

	test("Thelemar: d20 and DC −level, no speed effect, dies only above 10", () => {
		expect(E.getExhaustionEffects(4, "thelemar")).toMatchObject({d20Penalty: -4, dcPenalty: -4, speedPenalty: 0, speedMultiplier: 1, isDead: false});
		expect(E.getExhaustionEffects(10, "thelemar").isDead).toBe(false);
		expect(E.getExhaustionEffects(11, "thelemar").isDead).toBe(true);
	});

	test("level 0 has no effects", () => {
		for (const v of ["2024", "standard", "thelemar"]) {
			expect(E.getExhaustionEffects(0, v)).toMatchObject({d20Penalty: 0, dcPenalty: 0, speedPenalty: 0, speedMultiplier: 1, isDead: false});
		}
	});

	test("Combat Method DC: 8 + PB + max(STR, DEX) − Thelemar exhaustion; null without TGTT", () => {
		expect(E.getCombatMethodDc(mkChar(), {})).toBeNull();
		expect(E.getCombatMethodDc(mkChar(), TGTT)).toBe(8 + 3 + 3);
		expect(E.getCombatMethodDc(mkChar({exhaustionLevel: 2}), TGTT)).toBe(12);
		expect(E.getStaminaMax(mkChar(), TGTT)).toBe(6);
		expect(E.getStaminaMax(mkChar(), {})).toBe(0);
	});
});

describe("speed", () => {
	const speeds = {walk: 30, fly: 60, swim: 0, climb: 15, burrow: 0};

	test("no effects: base speeds; missing walk defaults to 30", () => {
		const info = E.getSpeedInfo(mkChar({speed: speeds}), STD_2024);
		expect(info.effective).toEqual(speeds);
		expect(info.reasons).toEqual([]);
		expect(E.getEffectiveSpeeds(mkChar({speed: {}}), STD_2024)).toEqual({walk: 30, fly: 0, swim: 0, climb: 0, burrow: 0});
	});

	test("2024 exhaustion subtracts 5 ft per level from every mode it has, floored at 0", () => {
		expect(E.getEffectiveSpeeds(mkChar({speed: speeds, exhaustionLevel: 2}), STD_2024)).toEqual({walk: 20, fly: 50, swim: 0, climb: 5, burrow: 0});
		expect(E.getEffectiveSpeeds(mkChar({speed: speeds, exhaustionLevel: 4}), STD_2024).climb).toBe(0);
	});

	test("2014 exhaustion halves at 2 and zeroes at 5", () => {
		expect(E.getEffectiveSpeeds(mkChar({speed: speeds, exhaustionLevel: 2}), STD_2014)).toEqual({walk: 15, fly: 30, swim: 0, climb: 7, burrow: 0});
		const l5 = E.getSpeedInfo(mkChar({speed: speeds, exhaustionLevel: 5}), STD_2014);
		expect(l5.effective.walk).toBe(0);
		expect(l5.isStopped).toBe(true);
	});

	test("Thelemar exhaustion leaves speed alone", () => {
		expect(E.getEffectiveSpeeds(mkChar({speed: speeds, exhaustionLevel: 9}), TGTT)).toEqual(speeds);
	});

	test.each([
		["Grappled", null, 0, STD_2024],
		["Restrained", "XPHB", 0, STD_2014],
		["Paralyzed", null, 0, TGTT],
		["Unconscious", "XPHB", 0, STD_2024],
		["Petrified", "TGTT", 0, STD_2024],
		["Stunned", "PHB", 0, STD_2024],
		["Stunned", "XPHB", 30, STD_2014],
		["Stunned", null, 30, STD_2024],
		["Stunned", null, 0, TGTT],
		["Slowed", "TGTT", 15, STD_2024],
		["Slowed", null, 30, STD_2024],
		["Prone", null, 30, STD_2024],
		["Incapacitated", null, 30, STD_2014],
	])("%s (source %s) → walk %i", (name, source, walk, settings) => {
		expect(E.getEffectiveSpeeds(mkChar({conditions: [{name, source}]}), settings).walk).toBe(walk);
	});

	test("condition names are case-insensitive and reasons are reported", () => {
		const info = E.getSpeedInfo(mkChar({conditions: [{name: "grappled", source: "XPHB"}]}), STD_2024);
		expect(info.effective.walk).toBe(0);
		expect(info.reasons).toEqual([{kind: "condition", label: "grappled: speed 0"}]);
	});

	test("downed at 0 HP stops movement; untracked HP does not", () => {
		expect(E.getEffectiveSpeeds(mkChar({hp: {current: 0, max: 20}}), STD_2024).walk).toBe(0);
		expect(E.getEffectiveSpeeds(mkChar({hp: {current: 0, max: 0}}), STD_2024).walk).toBe(30);
		expect(E.isDowned(mkChar({hp: {current: -3, max: 20}}))).toBe(true);
	});

	test("2024 penalty applies before Slowed halving", () => {
		const c = mkChar({exhaustionLevel: 2, conditions: [{name: "Slowed", source: "TGTT"}]});
		expect(E.getEffectiveSpeeds(c, STD_2024).walk).toBe(Math.floor((30 - 10) / 2));
	});
});

describe("d20 odds", () => {
	test("checks and saves are not clamped to 5–95%", () => {
		expect(E.pD20Success(5, 10)).toBe(1);
		expect(E.pD20Success(35, 5)).toBe(0);
		expect(E.pD20Success(25, 5, {kind: "save"})).toBe(0.05);
		expect(E.pD20Success(26, 5, {kind: "save"})).toBe(0);
	});

	test("attacks: natural 20 always hits, natural 1 always misses", () => {
		expect(E.pD20Success(5, 10, {kind: "attack"})).toBe(0.95);
		expect(E.pD20Success(40, 0, {kind: "attack"})).toBe(0.05);
	});

	test.each([
		[10, 0, 0.55],
		[15, 3, 0.45],
		[11, 0, 0.5],
	])("DC %i, bonus %i → %d", (dc, bonus, p) => {
		expect(E.pD20Success(dc, bonus)).toBeCloseTo(p, 10);
		expect(E.pD20Success(dc, bonus, {mode: "advantage"})).toBeCloseTo(1 - (1 - p) ** 2, 10);
		expect(E.pD20Success(dc, bonus, {mode: "disadvantage"})).toBeCloseTo(p ** 2, 10);
	});

	test("advantage / disadvantage formulas match brute-force 400-pair enumeration, with and without TGTT crits", () => {
		const effective = (f, b, crits) => f + b + (crits ? (f === 1 ? -5 : f === 20 ? 5 : 0) : 0);
		for (const tgttCrits of [false, true]) {
			for (let dc = 0; dc <= 32; ++dc) {
				for (const bonus of [-4, 0, 3, 8]) {
					let adv = 0;
					let dis = 0;
					for (let a = 1; a <= 20; ++a) {
						for (let b = 1; b <= 20; ++b) {
							if (effective(Math.max(a, b), bonus, tgttCrits) >= dc) ++adv;
							if (effective(Math.min(a, b), bonus, tgttCrits) >= dc) ++dis;
						}
					}
					expect(E.pD20Success(dc, bonus, {mode: "advantage", tgttCrits})).toBeCloseTo(adv / 400, 10);
					expect(E.pD20Success(dc, bonus, {mode: "disadvantage", tgttCrits})).toBeCloseTo(dis / 400, 10);
				}
			}
		}
	});

	test("TGTT crits: natural 20 counts +5 and natural 1 counts −5 on checks", () => {
		expect(E.pD20Success(25, 0, {tgttCrits: true})).toBe(0.05);
		expect(E.pD20Success(25, 0)).toBe(0);
		expect(E.pD20Success(2, 5, {tgttCrits: true})).toBe(0.95);
	});

	test("combineRollModes: advantage and disadvantage cancel", () => {
		expect(E.combineRollModes("advantage", "disadvantage", "disadvantage")).toBe("normal");
		expect(E.combineRollModes("advantage", null)).toBe("advantage");
		expect(E.combineRollModes("normal", "disadvantage")).toBe("disadvantage");
		expect(E.combineRollModes()).toBe("normal");
	});
});

describe("getRollOdds applies exhaustion", () => {
	const c = mkChar({skillProficiencies: {perception: 1}});

	test("2024: −2 × level on the roll, displayed bonus unchanged", () => {
		const odds = E.getRollOdds({...c, exhaustionLevel: 2}, STD_2024, {kind: "skill", key: "perception", dc: 15});
		expect(odds.bonus).toBe(4);
		expect(odds.rollBonus).toBe(0);
		expect(odds.p).toBeCloseTo(0.3, 10);
	});

	test("Thelemar: −level on the roll, with crits", () => {
		const odds = E.getRollOdds({...c, exhaustionLevel: 3}, TGTT, {kind: "save", key: "str", dc: 15});
		expect(odds.rollBonus).toBe(6 - 3);
		expect(odds.p).toBeCloseTo(E.pD20Success(15, 3, {tgttCrits: true}), 10);
	});

	test("2014: disadvantage on checks from level 1, on saves from level 3; cancels chosen advantage", () => {
		const l1check = E.getRollOdds({...c, exhaustionLevel: 1}, STD_2014, {kind: "skill", key: "perception", dc: 15});
		expect(l1check.mode).toBe("disadvantage");
		expect(l1check.rollBonus).toBe(4);
		expect(l1check.p).toBeCloseTo(0.5 ** 2, 10);

		expect(E.getRollOdds({...c, exhaustionLevel: 1}, STD_2014, {kind: "save", key: "str", dc: 15}).mode).toBe("normal");
		expect(E.getRollOdds({...c, exhaustionLevel: 3}, STD_2014, {kind: "save", key: "str", dc: 15}).mode).toBe("disadvantage");

		const cancelled = E.getRollOdds({...c, exhaustionLevel: 1}, STD_2014, {kind: "skill", key: "perception", dc: 15, mode: "advantage"});
		expect(cancelled.mode).toBe("normal");
		expect(cancelled.p).toBeCloseTo(0.5, 10);
	});

	test("dead from exhaustion: 0%", () => {
		const odds = E.getRollOdds({...c, exhaustionLevel: 6}, STD_2024, {kind: "skill", key: "perception", dc: 2});
		expect(odds.isDead).toBe(true);
		expect(odds.p).toBe(0);
	});
});

describe("getRollOdds: raw ability checks and conditions", () => {
	const c = mkChar();
	const cond = (...names) => mkChar({conditions: names.map(name => ({name, source: "XPHB"}))});

	test("an ability check rolls the bare modifier, without save proficiency", () => {
		const odds = E.getRollOdds(c, STD_2024, {kind: "ability", key: "str", dc: 13});
		expect(odds.bonus).toBe(3);
		expect(odds.p).toBeCloseTo(E.pD20Success(13, 3), 10);
		expect(E.getRollOdds(c, STD_2024, {kind: "save", key: "str", dc: 13}).bonus).toBe(6);
	});

	test("Stunned, Paralyzed, Petrified and Unconscious fail STR and DEX saves outright, not CON saves", () => {
		for (const name of ["Stunned", "Paralyzed", "Petrified", "Unconscious"]) {
			const odds = E.getRollOdds(cond(name), STD_2024, {kind: "save", key: "dex", dc: 2});
			expect(odds.autoFail).toBe(name);
			expect(odds.p).toBe(0);
		}
		const con = E.getRollOdds(cond("Stunned"), STD_2024, {kind: "save", key: "con", dc: 10});
		expect(con.autoFail).toBeNull();
		expect(con.p).toBeGreaterThan(0);
	});

	test("Poisoned and Frightened give disadvantage on checks; Restrained on DEX saves only", () => {
		for (const name of ["Poisoned", "Frightened"]) {
			const odds = E.getRollOdds(cond(name), STD_2024, {kind: "skill", key: "athletics", dc: 13});
			expect(odds.mode).toBe("disadvantage");
			expect(odds.disadvantage).toEqual([name]);
			expect(E.getRollOdds(cond(name), STD_2024, {kind: "ability", key: "wis", dc: 13}).mode).toBe("disadvantage");
			expect(E.getRollOdds(cond(name), STD_2024, {kind: "save", key: "wis", dc: 13}).mode).toBe("normal");
		}
		expect(E.getRollOdds(cond("Restrained"), STD_2024, {kind: "save", key: "dex", dc: 13}).disadvantage).toEqual(["Restrained"]);
		expect(E.getRollOdds(cond("Restrained"), STD_2024, {kind: "save", key: "str", dc: 13}).mode).toBe("normal");
	});

	test("a condition's disadvantage cancels chosen advantage, and stacks with 2014 exhaustion as one cause list", () => {
		const cancelled = E.getRollOdds(cond("Poisoned"), STD_2024, {kind: "skill", key: "athletics", dc: 13, mode: "advantage"});
		expect(cancelled.mode).toBe("normal");
		expect(cancelled.p).toBeCloseTo(E.pD20Success(13, 3), 10);
		const both = E.getRollOdds({...cond("Poisoned"), exhaustionLevel: 1}, STD_2014, {kind: "skill", key: "athletics", dc: 13});
		expect(both.disadvantage).toEqual(["Poisoned", "Exhaustion 1"]);
		expect(both.mode).toBe("disadvantage");
	});

	test("every distinct source survives cancellation; the single-condition API still returns one name", () => {
		const char = {...cond("Frightened", "poisoned", "Poisoned"), exhaustionLevel: 1};
		const check = {kind: "skill", key: "stealth", dc: 10, mode: "advantage"};
		expect(E.getConditionRollEffects(char, check)).toEqual({autoFail: null, disadvantage: "Poisoned"});
		expect(E.getRollOdds(char, STD_2014, check)).toMatchObject({mode: "normal", disadvantage: ["Poisoned", "Frightened", "Exhaustion 1"]});
	});
});

describe("group check distribution", () => {
	test("threshold is ceil(n / 2)", () => {
		expect([1, 2, 3, 4, 5].map(E.getGroupCheckThreshold)).toEqual([1, 1, 2, 2, 3]);
	});

	test("two coin flips", () => {
		const r = E.groupCheckDistribution([0.5, 0.5]);
		expect(r.dist).toEqual([0.25, 0.5, 0.25]);
		expect(r).toMatchObject({n: 2, threshold: 1, pPass: 0.75, pAllPass: 0.25, pAllFail: 0.25});
	});

	test("mixed odds match brute-force enumeration", () => {
		const ps = [0.9, 0.35, 0.6, 0.15, 0.5];
		const n = ps.length;
		const dist = new Array(n + 1).fill(0);
		for (let mask = 0; mask < 2 ** n; ++mask) {
			let pr = 1;
			let k = 0;
			for (let i = 0; i < n; ++i) {
				if (mask & (1 << i)) { pr *= ps[i]; ++k; } else pr *= 1 - ps[i];
			}
			dist[k] += pr;
		}
		const r = E.groupCheckDistribution(ps);
		expect(r.threshold).toBe(3);
		r.dist.forEach((v, i) => expect(v).toBeCloseTo(dist[i], 12));
		expect(r.dist.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
		expect(r.pPass).toBeCloseTo(dist[3] + dist[4] + dist[5], 12);
		expect(r.pAllPass).toBeCloseTo(dist[5], 12);
		expect(r.pAllFail).toBeCloseTo(dist[0], 12);
	});

	test("empty group", () => {
		expect(E.groupCheckDistribution([])).toEqual({n: 0, threshold: 0, dist: [1], pPass: 0, pAllPass: 0, pAllFail: 0});
	});
});
