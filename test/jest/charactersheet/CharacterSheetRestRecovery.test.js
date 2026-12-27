import {jest} from "@jest/globals";
import "./setup.js";
import "../../../js/charactersheet/charactersheet-class-utils.js";
import {CharacterSheetState as State} from "../../../js/charactersheet/charactersheet-state.js";
import {CharacterSheetRest as Rest} from "../../../js/charactersheet/charactersheet-rest.js";

afterEach(() => jest.restoreAllMocks());

const getRow = (plan, kind, id) => plan.rows.find(row => row.kind === kind && row.id === id);
const restFor = state => Object.assign(Object.create(Rest.prototype), {_state: state, _page: {}});

describe("Read-only rest recovery", () => {
	test.each(["short", "long"])("%s distinguishes Pact, ordinary and same-label balances without running any writer", type => {
		const state = new State();
		state.setSpellSlots(2, 3, 0);
		state.setPactSlots({level: 2, max: 2, current: 1});
		state.addFeature({id: "linked", name: "Reserve", uses: {current: 0, max: 3, recharge: "long", shortRestRecovery: 1}});
		const pool = state._data.resources[0];
		state.setResourceCurrent(pool.id, 0);
		state.addResource({id: "other", name: "Reserve", current: 2, max: 3, recharge: "short", shortRestRecovery: 2});
		state.addResource({id: "full", name: "Full", max: 1, current: 1, recharge: "short"});
		state._data.feats.push({id: "feat", name: "Reserve", uses: {current: 0, max: 1, recharge: "short"}});
		state.addInnateSpell({id: "spell", name: "Spark", source: "TST", uses: {current: 0, max: 1}, recharge: "long"});
		const before = structuredClone(state._data);
		const writes = ["getResources", "getFeatureCalculations", "toJson", "setResourceCurrent", "advanceRestTime"]
			.map(name => jest.spyOn(state, name));
		const inspect = jest.spyOn(state, "getResourcePoolSnapshot");
		const plan = state.getRestRecovery(type);
		expect(state.getRestRecovery(type)).toEqual(plan);
		expect(inspect).toHaveBeenCalledTimes(2);
		for (const spy of writes) expect(spy).not.toHaveBeenCalled();
		expect(state._data).toEqual(before);
		expect(getRow(plan, "pact", "pact")).toMatchObject({current: 1, max: 2, change: 1, next: 2});
		expect(getRow(plan, "slot", "2")).toMatchObject({current: 0, max: 3, change: type === "short" ? 0 : 3});
		expect(getRow(plan, "resource", pool.id)).toMatchObject({featureId: "linked", change: type === "short" ? 1 : 3});
		expect(getRow(plan, "feature", "linked")).toBeUndefined();
		expect(getRow(plan, "resource", "other")).toMatchObject({change: 1, next: 3});
		expect(getRow(plan, "resource", "full")).toMatchObject({status: "full", change: 0});
		expect(getRow(plan, "feat", "feat")).toMatchObject({change: 1});
		expect(getRow(plan, "innate", "spell")).toMatchObject({change: type === "short" ? 0 : 1});

		const actor = new State({isDetached: true});
		actor._data = structuredClone(before);
		expect(actor.getRestRecovery(type)).toEqual(plan);
		const done = type === "short" ? actor.onShortRest() : actor.onLongRest();
		expect(done.ok).toBe(true);
		expect(actor.getGameTimeMinutes()).toBe(type === "short" ? 60 : 480);
		expect(actor.getSpellSlotsCurrent(2)).toBe(getRow(plan, "slot", "2").next);
		expect(actor.getPactSlots().current).toBe(getRow(plan, "pact", "pact").next);
		expect(actor.getFeature("Reserve").uses.current).toBe(getRow(plan, "resource", pool.id).next);
		expect(actor._data.feats[0].uses.current).toBe(getRow(plan, "feat", "feat").next);
		expect(actor._data.spellcasting.innateSpells[0].uses.current).toBe(getRow(plan, "innate", "spell").next);
	});

	test("one exact feat use pool and a separate triggered die are not two feat refills", () => {
		const state = new State();
		const balance = {current: 0, max: 2, recharge: "short"};
		const feat = {id: "origin", name: "Gift", uses: {...balance}};
		state._data.feats.push(feat);
		state.addResource({id: "own", name: "Gift", featId: "origin", ...balance, shortRestRecovery: 1});
		state.addResource({id: "die", name: "Gift", featId: "origin", ...balance, triggeredDiePool: {die: "d6"}});
		const plan = state.getRestRecovery("short");
		expect(getRow(plan, "feat", "origin")).toBeUndefined();
		expect(getRow(plan, "resource", "own")).toMatchObject({featId: "origin", change: 1});
		expect(getRow(plan, "resource", "die")).toMatchObject({featId: null, change: 2});
		state.onShortRest();
		expect(feat.uses.current).toBe(1);
		expect(state._data.resources.find(r => r.id === "die").current).toBe(2);
	});

	test("ambiguous links and unknown recovery rules never predict an amount", () => {
		const state = new State();
		state.addResource({id: "missing", name: "Missing", featId: "gone", current: 0, max: 1, recharge: "long"});
		state.addResource({id: "unknown", name: "Unknown", current: 0, max: 1, recharge: "special"});
		const uses = {current: 0, max: 2, recharge: "short"};
		state._data.feats.push({id: "one", name: "Gift", uses});
		for (const id of ["a", "b"]) state.addResource({id, name: "Gift", featId: "one", ...uses});
		const plan = state.getRestRecovery("long");
		for (const id of ["missing", "unknown", "a", "b"]) {
			expect(getRow(plan, "resource", id)).toMatchObject({status: "unresolved", next: null, change: null});
		}
	});

	test("a Channel Divinity grant awaiting reconciliation is flagged, not silently repaired", () => {
		const state = new State();
		state.addClass({name: "Cleric", source: "XPHB", level: 6});
		state.addFeature({id: "channel", name: "Channel Divinity", uses: {current: 1, max: 2, recharge: "short"}});
		const before = structuredClone(state._data);
		const pool = before.resources.find(row => row.featureId === "channel");
		expect(getRow(state.getRestRecovery("short"), "resource", pool.id)).toMatchObject({
			status: "unresolved", issues: [{code: "grant-needs-reconciliation"}], change: null,
		});
		expect(state._data).toEqual(before);
		state.getResources();
		expect(getRow(state.getRestRecovery("short"), "resource", pool.id)).toMatchObject({current: 2, max: 3, next: 3});
	});

	test("a reciprocal innate pool is counted and paid once; a changed reverse link is unresolved", () => {
		const state = new State();
		const uses = {current: 0, max: 3};
		state.addInnateSpell({id: "spark", name: "Spark", source: "TST", uses, recharge: "short", linkedResourceId: "pool"});
		state.addResource({id: "pool", name: "Spark", ...uses, recharge: "short", linkedInnateSpellId: "spark"});
		const plan = state.getRestRecovery("short");
		expect(plan.rows.filter(row => row.name === "Spark")).toEqual([expect.objectContaining({id: "pool", next: 3})]);
		restFor(state)._restoreResources("short");
		const spell = state._data.spellcasting.innateSpells[0];
		expect(spell.uses.current).toBe(3);
		spell.linkedResourceId = "different";
		expect(getRow(state.getRestRecovery("short"), "resource", "pool")).toMatchObject({status: "unresolved", next: null});
	});

	test.each(["PHB", "XPHB", "TGTT"])("%s Fighter uses class edition even before legacy metadata repair", source => {
		const state = new State();
		state.addClass({name: "Fighter", source, level: 5});
		const uses = {current: 0, max: 2, recharge: "short"};
		state._data.features.push({id: "wind", name: "Second Wind", className: "Fighter", source: "PHB", uses});
		const pool = state.addResource({id: "old-pool", name: "Second Wind", featureId: "wind", ...uses});
		const before = structuredClone(state._data);
		const preview = getRow(state.getRestRecovery("short"), "resource", pool.id);
		expect(state._data).toEqual(before);
		expect(preview).toMatchObject({current: 0, change: 1, next: 1, max: source === "PHB" ? 1 : 3, recharge: source === "PHB" ? "short" : "long"});
		restFor(state)._restoreResources("short");
		expect(pool.current).toBe(preview.next);
		expect(state.getFeature("Second Wind").uses.current).toBe(preview.next);
	});

	test("a restricted actor cannot be promised owner slots or a forbidden rest", () => {
		const actor = new State({isDetached: true});
		actor.setSpellSlots(1, 2, 0);
		actor.setPactSlots({level: 1, current: 0, max: 2});
		actor._companionActorPolicy = {lifecycle: "active", recovery: "no-slot-recovery"};
		const plan = actor.getRestRecovery("long");
		expect(getRow(plan, "slot", "1")).toMatchObject({status: "unchanged", next: 0});
		expect(getRow(plan, "pact", "pact")).toMatchObject({status: "unchanged", next: 0});
		actor._companionActorPolicy.recovery = "no-rests";
		expect(actor.getRestRecovery("long")).toMatchObject({available: false, rows: []});
	});

	test("a temporary slot above the ordinary limit expires instead of being reported as a refill", () => {
		const state = new State();
		state._data.spellcasting.spellSlots[1] = {current: 3, max: 2};
		expect(getRow(state.getRestRecovery("long"), "slot", "1")).toMatchObject({status: "expires", change: -1, next: 2});
		state.onLongRest();
		expect(state.getSpellSlotsCurrent(1)).toBe(2);
		state._data.efaArtificerTinker.drainSlotLevel = 1;
		expect(getRow(state.getRestRecovery("long"), "slot", "1")).toMatchObject({status: "unresolved", reason: "drain-expires"});
	});

	test("duplicate item IDs cannot redirect two recovery rolls to the first wrapper", () => {
		const state = new State();
		for (const name of ["First", "Second"]) {
			state._data.inventory.push({id: "duplicate", item: {name, charges: 5, chargesCurrent: 1, recharge: "restShort", rechargeAmount: "1d6"}});
		}
		const recharge = jest.spyOn(state, "rechargeItemCharges");
		expect(state.getRestRecovery("short").rows.map(row => row.status)).toEqual(["unresolved", "unresolved"]);
		state.onShortRest();
		expect(recharge).not.toHaveBeenCalled();
		expect(state._data.inventory.map(entry => entry.item.chargesCurrent)).toEqual([1, 1]);
	});

	test("per-type Hit Die projection keeps choices separate from the direct actor's total allowance", () => {
		const dice = [{type: "d6", current: 0, max: 3}, {type: "d10", current: 1, max: 3}];
		expect(State.projectDialogHitDice(dice, "short")).toMatchObject([
			{status: "unchanged", next: 0}, {status: "choice", next: null},
		]);
		expect(State.projectDialogHitDice(dice, "long")).toMatchObject([
			{next: 1, change: 1}, {next: 2, change: 1},
		]);
		const actor = new State();
		actor.addClass({name: "Fighter", source: "PHB", level: 6});
		actor.setHitDice(dice);
		actor.onLongRest();
		expect(actor.getHitDice().map(row => row.current)).toEqual([3, 1]);
	});
});

test("passive item formulas never draw dice; the rest returns the single roll and the actual capped recovery", () => {
	const state = new State();
	for (const [id, recharge, rechargeAmount] of [
		["roll", "restShort", "{@dice 1d6}"], ["fixed", "restShort", 3], ["bad", "restShort", "2 + unknown"],
		["dawn", "dawn", 1], ["dusk", "dusk", 1], ["midnight", "midnight", 1], ["special", "special", "1d6"],
	]) state._data.inventory.push({id, item: {name: "Wand", chargesCurrent: 4, charges: 5, recharge, rechargeAmount}});
	const roll = jest.fn(() => 3);
	const original = RollerUtil.randomise;
	RollerUtil.randomise = roll;
	try {
		const before = structuredClone(state._data);
		const short = state.getRestRecovery("short");
		expect(state.getRestRecovery("short")).toEqual(short);
		expect(state.getRestRecovery("long").rows.filter(r => r.status === "fixed").map(r => r.id)).toEqual(["dawn", "dusk", "midnight"]);
		expect(getRow(short, "item", "roll")).toMatchObject({status: "roll", formula: "1d6", change: null, next: null});
		expect(getRow(short, "item", "fixed")).toMatchObject({status: "fixed", formula: "3", change: 1, next: 5});
		expect(getRow(short, "item", "bad")).toMatchObject({status: "unresolved", change: null});
		expect(roll).not.toHaveBeenCalled();
		expect(state._data).toEqual(before);
		const results = restFor(state)._restoreResources("short");
		expect(results.find(r => r.itemId === "roll")).toMatchObject({rolls: [3], amount: 3, restored: 1, previous: 4, newCharges: 5, max: 5});
		expect(roll).toHaveBeenCalledTimes(1);
		state.onLongRest();
		expect(roll).toHaveBeenCalledTimes(1);
		expect(state._data.inventory.map(entry => entry.item.chargesCurrent)).toEqual([5, 5, 4, 5, 5, 5, 4]);
	} finally {
		if (original === undefined) delete RollerUtil.randomise;
		else RollerUtil.randomise = original;
	}
});
