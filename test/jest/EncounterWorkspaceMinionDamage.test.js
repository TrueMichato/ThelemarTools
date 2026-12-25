import "../../js/parser.js";
import "../../js/utils.js";
import "../../js/render.js";
import {BestiaryQuickActionsOperations} from "../../js/bestiary/bestiary-quick-actions-engine.js";
import {EncounterWorkspaceState, getEncounterEffectiveMonster} from "../../js/encounterworkspace/encounterworkspace-state.js";
import {withEncounterTemplate} from "../../js/encounterworkspace/encounterworkspace-templates.js";
import {pGetCockpitState} from "./encounter-cockpit-fixtures.js";

const native = {name: "Goblin Lackey", source: "FleeMortals", dex: 14, hp: {special: "6"}, type: {type: "humanoid", tags: ["goblinoid", "minion"]}};
async function create (monster = native) {
	return EncounterWorkspaceState.pFromSavedList({
		exportedSublist: {name: "Minions", items: [{h: "minion", c: 2}]},
		pResolveItem: async () => ({entity: monster}),
		fnUid: (() => { let n = 0; return () => `m${++n}`; })(),
	});
}
const damage = (state, amount, kind = "attack", extra = {}) => EncounterWorkspaceState.withTypedDamage(state, {
	amount, damageType: "fire", damageContext: {kind}, targetIds: ["m1"], ...extra,
});

describe("Minion fixed HP and damage policy", () => {
	it("imports native fixed HP and projects real Goblin conversion/template output into usable HP", async () => {
		expect((await create()).instances[0].hp).toEqual({current: 6, max: 6, temp: 0});
		const base = await pGetCockpitState([["Goblin", 1]]);
		const converted = EncounterWorkspaceState.withStatblockChanges(base, [{
			id: "c1", addOperations: [{id: "minion", ...BestiaryQuickActionsOperations.minion()}], removeIds: [],
		}]).state;
		const templated = withEncounterTemplate(base, {key: "minion"}).state;
		for (const state of [converted, templated]) {
			const fixed = Number(getEncounterEffectiveMonster(state.instances[0]).hp.special);
			expect(fixed).toBeGreaterThan(0);
			expect(state.instances[0].hp).toEqual({current: fixed, max: fixed, temp: 0});
			expect(damage(state, 1, "attack", {targetIds: ["c1"]}).state.instances[0].hp.current).toBe(0);
		}
	});

	it.each(["6 plus its level", "2d6", "-6", "Infinity", "9007199254740992", "6.5"])("does not invent HP from %s", async special => {
		expect((await create({...native, hp: {special}})).instances[0].hp.current).toBeNull();
	});

	it("preserves average precedence and notices fixed-to-fixed effective HP changes", async () => {
		expect((await create({...native, hp: {average: 8, special: "6"}})).instances[0].hp.max).toBe(8);
		const state = await create();
		const out = EncounterWorkspaceState.withStatblockChanges(state, [{
			id: "m1", addOperations: [{id: "fixed", ...BestiaryQuickActionsOperations.patch({set: {hp: {special: "9"}}})}], removeIds: [],
		}]);
		expect(out.resetHpIds).toEqual(["m1"]);
		expect(out.state.instances[0].hp.current).toBe(9);
		expect(state.instances[0].monster.hp.special).toBe("6");
	});

	it.each([
		["attack", 1, 0, 0], ["failedSave", 1, 0, 0],
		["passedSave", 5, 6, 0], ["other", 5, 6, 0],
		["passedSave", 6, 0, 0], ["other", 6, 0, 0],
		["attack", 0, 6, 0],
	])("%s damage %i uses the minion policy without changing other members", async (kind, amount, current, temp) => {
		const state = await create({...native, hp: {average: 6}});
		const out = damage(state, amount, kind);
		expect(out.state.instances.map(it => it.hp.current)).toEqual([current, 6]);
		expect(out.state.instances[0].hp.temp).toBe(temp);
		expect(out.results[0].damage).toBe(current === 6 ? 0 : amount);
	});

	it("applies defenses before the threshold and does not let temporary HP suppress attack defeat", async () => {
		const immune = await create({...native, immune: ["fire"]});
		expect(damage(immune, 20).state.instances[0].hp.current).toBe(6);
		const resistant = await create({...native, resist: ["fire"]});
		expect(damage(resistant, 1).state.instances[0].hp.current).toBe(6);
		expect(damage(resistant, 10, "other").state.instances[0].hp.current).toBe(6);
		const state = EncounterWorkspaceState.withHp(await create(), {id: "m1", prop: "temp", value: 10});
		expect(damage(state, 1).state.instances[0].hp).toEqual({current: 0, max: 6, temp: 9});
		expect(damage(state, 5, "other").state.instances[0].hp).toEqual({current: 6, max: 6, temp: 10});
	});

	it("keeps administrative edits ordinary, but asks a boolean cause question for unspecified actual damage", async () => {
		const state = await create();
		expect(EncounterWorkspaceState.withHpOperation(state, {operation: {mode: "delta", value: -1}, targetIds: ["m1"]}).state.instances[0].hp.current).toBe(5);
		expect(() => damage(state, 1, "unspecified")).toThrow(/Resolve/);
		const decisions = {m1: {"minion:attack-or-failed-save": false}};
		expect(damage(state, 1, "unspecified", {decisions}).state.instances[0].hp.current).toBe(6);
		decisions.m1["minion:attack-or-failed-save"] = true;
		expect(damage(state, 1, "unspecified", {decisions}).state.instances[0].hp.current).toBe(0);
	});

	it("uses effective traits/tags rather than names or stale template metadata", async () => {
		const trait = await create({...native, type: "humanoid", trait: [{name: " Minion ", entries: ["Minion rules."]}]});
		expect(damage(trait, 1).state.instances[0].hp.current).toBe(0);
		const ordinary = await create({...native, name: "Minion", type: "humanoid"});
		expect(damage(ordinary, 1).state.instances[0].hp.current).toBe(5);
		const stale = {...ordinary, instances: ordinary.instances.map(it => ({...it, templates: [{key: "minion"}]}))};
		expect(damage(stale, 1).state.instances[0].hp.current).toBe(5);
	});
});
