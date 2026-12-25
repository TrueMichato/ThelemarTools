import {jest} from "@jest/globals";
import {deserialize, serialize} from "node:v8";
import "../../js/parser.js";
import "../../js/utils.js";
import "../../js/render.js";
import "../../js/render-dice.js";
import "../../js/utils-ui.js";
import {getCockpitMinionGroupActions, getCockpitMinionGroupPreview, rollCockpitMinionGroupAttack, applyCockpitMinionGroupToDraft} from "../../js/encounterworkspace/cockpit/features/act-minion-group-model.js";
import {withEncounterGroupTurnMode} from "../../js/encounterworkspace/encounterworkspace-groups-v8.js";
import {applyEncounterEffect} from "../../js/encounterworkspace/encounterworkspace-fx.js";
import {makeMinionGroupState, makeMinionGroupForm, MINION_ATTACKS} from "./helpers/minion-group-fixtures.js";

globalThis.structuredClone ||= value => deserialize(serialize(value));

const roll = (state, form, rng = () => 0.5) => rollCockpitMinionGroupAttack(state, form, {}, rng);
const apply = (state, form, rolled) => applyCockpitMinionGroupToDraft(state, {form, rolled});

describe("Source-bound minion group attacks", () => {
	it.each([1, 2, 4, 5])("uses one d20 and +N (zero solo), static damage xN for %i participants", async n => {
		const state = await makeMinionGroupState();
		const form = makeMinionGroupForm(state, state.instances.slice(0, n).map(it => it.id));
		const rng = jest.fn(() => 0.5);
		const rolled = roll(state, form, rng);
		expect(rolled.total).toBe(11 + 3 + (n > 1 ? n : 0));
		expect(rng).toHaveBeenCalledTimes(1);
		expect(apply(state, form, rolled).state.instances.at(-1).hp.current).toBe(40 - n);
	});

	it.each([MINION_ATTACKS.sword, MINION_ATTACKS.regurgitate])("parses actual tagged/literal source damage for $name", async attack => {
		const state = await makeMinionGroupState({attack});
		const form = makeMinionGroupForm(state);
		const preview = getCockpitMinionGroupPreview(state, form);
		expect(preview.perType).toEqual(attack === MINION_ATTACKS.sword
			? [{damageType: "slashing", base: 1, amount: 4}]
			: [{damageType: "bludgeoning", base: 2, amount: 8}, {damageType: "acid", base: 2, amount: 8}]);
		expect(apply(state, form, roll(state, form)).amount).toBe(attack === MINION_ATTACKS.sword ? 4 : 16);
	});

	it("requires a manual static choice for the source's conditional Rock branch", async () => {
		const state = await makeMinionGroupState({attack: MINION_ATTACKS.rock});
		const form = makeMinionGroupForm(state);
		expect(() => roll(state, form)).toThrow(/static hit damage|hit clause/i);
		form.manualDamage = "5 bludgeoning";
		form.damageReason = "DM confirms target prone; chose conditional source branch.";
		expect(apply(state, form, roll(state, form)).amount).toBe(20);
	});

	it("supports the source's melee/ranged psionic Phase Chant without changing the generic parser", async () => {
		const state = await makeMinionGroupState({attack: {name: "Phase Chant (Group Attack)", entries: ["{@atk mp,rp} {@hit 7} to hit, reach 5 ft. or range 60 ft., one target. {@h}4 psychic damage."]}});
		const form = makeMinionGroupForm(state, ["m1", "m2"]);
		const action = getCockpitMinionGroupActions(state.instances[0].monster)[0];
		expect(action).toMatchObject({melee: true, ranged: true});
		form.attackMode = "ranged";
		expect(roll(state, form).total).toBe(20);
		expect(apply(state, form, roll(state, form)).amount).toBe(8);
	});

	it("does not use rider damage as primary damage or guess an unknown damage type", async () => {
		const action = {name: "Test (Group Attack)", entries: ["{@atk mw} {@hit 3} {@h}{@damage 2} acid damage. Another target takes {@damage 99} fire damage."]};
		expect(getCockpitMinionGroupActions({action: [action]})[0]).toMatchObject({components: [{amount: 2, damageType: "acid"}], riders: expect.stringContaining("99")});
		const unknown = getCockpitMinionGroupActions({action: [{...action, entries: ["{@atk mw} {@hit 3} {@h}2 mysterious damage."]}]})[0];
		expect(unknown).toMatchObject({needsManual: true, components: []});
	});

	it("rejects missing, duplicated, defeated, incompatible and non-minion actors without filtering", async () => {
		const state = await makeMinionGroupState();
		const form = makeMinionGroupForm(state);
		for (const memberIds of [[], ["m1", "m1"], ["m1", "missing"], ["m1", "m2", "m3", "m4", "m5", "m6"]]) {
			expect(() => roll(state, {...form, memberIds})).toThrow();
		}
		state.instances[0].defeated = true;
		expect(() => roll(state, form)).toThrow(/eligible minion/);
		state.instances[0].defeated = false;
		state.instances[0].monster = {...state.instances[0].monster, ac: [19]};
		expect(() => roll(state, form)).toThrow(/identical/);
		state.instances[0].monster = {...state.instances[0].monster, type: {type: "humanoid", tags: []}};
		expect(() => roll(state, form)).toThrow(/eligible minion/);
	});

	it("uses canonical subgroups, including a smaller final band, not equal initiative", async () => {
		let state = await makeMinionGroupState({count: 7, mode: "subgroups", size: 3});
		expect(() => roll(state, makeMinionGroupForm(state, ["m3", "m4"]))).toThrow(/canonical shared turn/);
		expect(roll(state, makeMinionGroupForm(state, ["m4", "m6"])).groupBonus).toBe(2);
		expect(roll(state, makeMinionGroupForm(state, ["m7"])).groupBonus).toBe(0);
		state = withEncounterGroupTurnMode(state, {name: "Band", mode: "individual"});
		state.instances.forEach(it => { it.initiative = 14; });
		expect(() => roll(state, makeMinionGroupForm(state, ["m1", "m2"]))).toThrow(/canonical shared turn/);
		const form = {...makeMinionGroupForm(state, ["m1", "m2"]), kind: "opportunity", sameEvent: true};
		expect(roll(state, form).groupBonus).toBe(2);
		expect(() => roll(state, {...form, attackMode: "ranged"})).toThrow(/must be melee/);
		expect(() => roll(state, {...form, sameEvent: false})).toThrow(/same creature/);
	});

	it("never mixes opportunity bands and retains eligible pending zero-HP minions", async () => {
		const state = await makeMinionGroupState({mode: "subgroups", size: 3});
		const form = {...makeMinionGroupForm(state, ["m3", "m4"]), kind: "opportunity", sameEvent: true};
		expect(() => roll(state, form)).toThrow(/mix explicit bands/);
		state.instances[0].hp.current = 0;
		state.instances[0].minionRuling = {kind: "actAtZeroUntilOwnTurnEnd", traitName: "Delayed defeat"};
		expect(roll(state, makeMinionGroupForm(state, ["m1", "m2"])).groupBonus).toBe(2);
		state.instances[0].conditions = ["stunned"];
		expect(() => roll(state, makeMinionGroupForm(state, ["m1", "m2"]))).toThrow(/incapacitated/);
	});

	it.each([
		[["invisible", "invisible"], "advantage", 2],
		[["poisoned", "poisoned"], "disadvantage", 2],
		[["invisible", ""], "normal", 1],
		[["invisible", "poisoned"], "normal", 1],
	])("resolves all-member modes %j as %s", async (conditions, mode, dice) => {
		const state = await makeMinionGroupState();
		conditions.forEach((condition, ix) => { state.instances[ix].conditions = condition ? [condition] : []; });
		const form = makeMinionGroupForm(state, ["m1", "m2"]);
		const rng = jest.fn(() => 0.5);
		expect(roll(state, form, rng).mode).toBe(mode);
		expect(rng).toHaveBeenCalledTimes(dice);
	});

	it("cancels advantage and disadvantage within each member; requires spatial Prone review", async () => {
		const state = await makeMinionGroupState();
		state.instances[0].conditions = ["invisible", "poisoned"];
		const form = makeMinionGroupForm(state, ["m1"]);
		expect(roll(state, form).mode).toBe("normal");
		state.instances[0].conditions = [];
		state.instances.at(-1).conditions = ["prone"];
		expect(() => roll(state, form)).toThrow(/proximity/);
		form.confirmations.m1.proximity = "farther";
		expect(roll(state, form).mode).toBe("disadvantage");
		form.confirmations.m1.proximity = "within5";
		expect(roll(state, form).mode).toBe("advantage");
	});

	it("requires explicit economy, range and cover; mixed cover must split", async () => {
		const state = await makeMinionGroupState();
		const form = makeMinionGroupForm(state);
		form.confirmations.m1.economy = false;
		expect(() => roll(state, form)).toThrow(/Confirm reach/);
		form.confirmations.m1.economy = true;
		form.confirmations.m1.cover = "half";
		expect(() => roll(state, form)).toThrow(/Mixed cover/);
	});

	it("nat 20 cannot critically damage, and nat 1 cannot hit despite a large modifier", async () => {
		const state = await makeMinionGroupState();
		const form = makeMinionGroupForm(state);
		const natural20 = roll(state, form, () => 0.999);
		expect(natural20.isCrit).toBe(false);
		expect(apply(state, form, natural20).amount).toBe(4);
		form.modifier = 100;
		form.modifierReason = "Control";
		const miss = apply(state, form, roll(state, form, () => 0));
		expect(miss).toMatchObject({receiptOnly: true, amount: 0, isHit: false});
	});

	it("rejects action edits and overflowing manually resolved static damage", async () => {
		const state = await makeMinionGroupState();
		const form = makeMinionGroupForm(state);
		const rolled = roll(state, form);
		form.manualDamage = `${Number.MAX_SAFE_INTEGER} fire`;
		form.damageReason = "Control";
		expect(() => roll(state, form)).toThrow(/whole number/);
		form.manualDamage = "";
		state.instances.forEach(it => { if (it.monster.action) it.monster = {...it.monster, action: [MINION_ATTACKS.sword]}; });
		expect(() => apply(state, form, rolled)).toThrow(/Choose a group-attack action/);
	});

	it("applies unanimous numeric attack effects once and requires a ruling for divergent effects", async () => {
		const state = await makeMinionGroupState();
		const form = makeMinionGroupForm(state, ["m1", "m2"]);
		applyEncounterEffect(state, {targetIds: form.memberIds, def: {name: "Shared accuracy", mods: [{target: "attack", kind: "flat", value: 2}]}});
		expect(roll(state, form).total).toBe(11 + 3 + 2 + 2);
		applyEncounterEffect(state, {targetIds: ["m1"], def: {name: "Extra accuracy", mods: [{target: "attack", kind: "flat", value: 1}]}});
		expect(() => roll(state, form)).toThrow(/explicit shared modifier/);
		form.modifier = 5;
		form.modifierReason = "DM adjudicates the common attack modifier, not the best attacker.";
		expect(roll(state, form).total).toBe(18);
	});

	it("approves Bless once, retains its die, and rejects a tampered or unreviewed bonus", async () => {
		const state = await makeMinionGroupState();
		const form = makeMinionGroupForm(state, ["m1", "m2"]);
		applyEncounterEffect(state, {targetIds: form.memberIds, def: "bless"});
		const preview = getCockpitMinionGroupPreview(state, form);
		expect(preview.dice).toHaveLength(1);
		expect(() => roll(state, form)).toThrow(/Review whether Bless/);
		form.diceChoices = {[preview.dice[0].key]: {include: true, reason: "Bless applies once to this single attack."}};
		const rng = jest.fn().mockReturnValueOnce(0.5).mockReturnValueOnce(0.999);
		const rolled = roll(state, form, rng);
		expect(rolled.total).toBe(20);
		expect(rng).toHaveBeenCalledTimes(2);
		expect(apply(state, form, rolled).amount).toBe(2);
		expect(rng).toHaveBeenCalledTimes(2);
		const tampered = structuredClone(rolled);
		tampered.bonusDice[0].rolled.total = 99;
		expect(() => apply(state, form, tampered)).toThrow(/Invalid retained modifier/);
	});
});
