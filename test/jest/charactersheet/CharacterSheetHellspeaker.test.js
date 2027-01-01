/**
 * Behavioral tests for the Illrigger **Hellspeaker** (Moloch) subclass features
 * (MCDM IllriggerRevised brew, surfaced through TGTT). These assert real
 * mechanical wiring — resource pools + recharge, save DCs, condition immunity,
 * the conditional CHA-influence advantage, and the Moloch's Blessing skill /
 * expertise / language grants — not mere flag existence.
 */

import "./setup.js";
import "../../../js/charactersheet/charactersheet-state.js";
import "../../../js/charactersheet/charactersheet-class-utils.js";

const CharacterSheetState = globalThis.CharacterSheetState;

const addHellspeaker = (state, level, {cha = 16} = {}) => {
	state._data.abilities.cha = cha;
	state.addClass({
		name: "Illrigger",
		source: "IllriggerRevised",
		level,
		subclass: {name: "Hellspeaker", shortName: "Hellspeaker", source: "IllriggerRevised"},
	});
	state.applyClassFeatureEffects();
};

describe("Illrigger Hellspeaker (Moloch)", () => {
	let state;

	beforeEach(() => {
		state = new CharacterSheetState();
	});

	// ----------------------------------------------------------------------
	// Save DCs + Charm Enemy use count (calc block)
	// ----------------------------------------------------------------------
	describe("Save DCs and Charm Enemy uses", () => {
		it("computes Charm Enemy DC = 8 + PB + CHA at L3", () => {
			addHellspeaker(state, 3, {cha: 16}); // +3, PB 2
			const calcs = state.getFeatureCalculations();
			expect(calcs.hasCharmEnemy).toBe(true);
			expect(calcs.charmEnemyDc).toBe(13);
		});

		it("sets Charm Enemy uses = CHA modifier (minimum 1)", () => {
			addHellspeaker(state, 3, {cha: 16}); // +3
			expect(state.getFeatureCalculations().charmEnemyUses).toBe(3);
		});

		it("clamps Charm Enemy uses to a minimum of 1 with low CHA", () => {
			addHellspeaker(state, 3, {cha: 8}); // -1 → clamped to 1
			expect(state.getFeatureCalculations().charmEnemyUses).toBe(1);
		});

		it("does not expose Quid Pro Quo DC before L15", () => {
			addHellspeaker(state, 11, {cha: 16});
			expect(state.getFeatureCalculations().quidProQuoDc).toBeUndefined();
		});

		it("computes Quid Pro Quo DC = Interdict DC at L15", () => {
			addHellspeaker(state, 15, {cha: 16}); // +3, PB 5 → 16
			const calcs = state.getFeatureCalculations();
			expect(calcs.hasQuidProQuo).toBe(true);
			expect(calcs.quidProQuoDc).toBe(16);
			expect(calcs.quidProQuoDc).toBe(calcs.interdictDc);
		});
	});

	// ----------------------------------------------------------------------
	// Invoke Hell uses (S4 / bug #16) — source-aware short-rest pool size
	// ----------------------------------------------------------------------
	describe("Invoke Hell uses", () => {
		const addTgttIllrigger = (st, level, {cha = 16} = {}) => {
			st._data.abilities.cha = cha;
			st.addClass({
				name: "Illrigger",
				source: "TGTT-IllR",
				level,
				subclass: {name: "Hellspeaker", shortName: "Hellspeaker", source: "TGTT-IllR"},
			});
			st.applyClassFeatureEffects();
		};

		it("IllriggerRevised grants a single Invoke Hell use (use once, then rest)", () => {
			addHellspeaker(state, 15, {cha: 16});
			const calcs = state.getFeatureCalculations();
			expect(calcs.hasInvokeHell).toBe(true);
			expect(calcs.invokeHellUses).toBe(1);
		});

		it("TGTT Illrigger grants two Invoke Hell uses at L3-10", () => {
			addTgttIllrigger(state, 3);
			expect(state.getFeatureCalculations().invokeHellUses).toBe(2);
		});

		it("TGTT Illrigger gains a third Invoke Hell use at 11th level", () => {
			addTgttIllrigger(state, 11);
			expect(state.getFeatureCalculations().invokeHellUses).toBe(3);
		});

		it("TGTT Illrigger has three Invoke Hell uses at L15 (vaa)", () => {
			addTgttIllrigger(state, 15);
			expect(state.getFeatureCalculations().invokeHellUses).toBe(3);
		});

		it("ensureInvokeHellPool sizes the shared short-rest pool to the calc value", () => {
			addTgttIllrigger(state, 15);
			state.ensureInvokeHellPool();
			const pool = state.getResources().find(r => r.name === "Invoke Hell");
			expect(pool).toBeTruthy();
			expect(pool.max).toBe(3);
			expect(pool.recharge).toBe("short");
		});

		it("TGTT Invoke Hell regains ONE use on a short rest and all on a long rest", () => {
			addTgttIllrigger(state, 15);
			state.ensureInvokeHellPool();
			const pool = () => state.getResources().find(r => r.name === "Invoke Hell");
			pool().current = 0;
			expect(state.onShortRest().ok).toBe(true);
			expect(pool().current).toBe(1);
			expect(state.onShortRest().ok).toBe(true);
			expect(pool().current).toBe(2);
			pool().current = 0;
			expect(state.onLongRest().ok).toBe(true);
			expect(pool().current).toBe(3);
		});

		it("repairs a saved TGTT pool that refilled completely on a short rest", () => {
			addTgttIllrigger(state, 15);
			state.addResource({name: "Invoke Hell", max: 3, current: 0, recharge: "short"});
			state.ensureInvokeHellPool();
			state.onShortRest();
			expect(state.getResources().find(r => r.name === "Invoke Hell").current).toBe(1);
		});

		it("IllriggerRevised Invoke Hell still refills its single use on a short rest", () => {
			addHellspeaker(state, 15, {cha: 16});
			state.ensureInvokeHellPool();
			const pool = () => state.getResources().find(r => r.name === "Invoke Hell");
			pool().current = 0;
			state.onShortRest();
			expect(pool().current).toBe(1);
			expect(pool().shortRestRecovery ?? null).toBe(null);
		});
	});

	// ----------------------------------------------------------------------
	// Curated limited-use pools (_getCuratedFeatureUses)
	// ----------------------------------------------------------------------
	describe("Curated limited-use pools", () => {
		it("sizes Charm Enemy to CHA modifier, long-rest recharge", () => {
			addHellspeaker(state, 3, {cha: 16}); // +3
			const uses = state._getCuratedFeatureUses({name: "Charm Enemy", classSource: "IllriggerRevised"});
			expect(uses).toEqual({max: 3, recharge: "long"});
		});

		it("sizes Let's Make a Deal to the proficiency bonus, long-rest recharge", () => {
			addHellspeaker(state, 11, {cha: 16}); // PB 4
			const uses = state._getCuratedFeatureUses({name: "Let's Make a Deal", classSource: "IllriggerRevised"});
			expect(uses).toEqual({max: 4, recharge: "long"});
		});

		it("matches Let's Make a Deal regardless of apostrophe glyph", () => {
			addHellspeaker(state, 11, {cha: 16}); // PB 4
			const uses = state._getCuratedFeatureUses({name: "Let\u2019s Make a Deal", classSource: "IllriggerRevised"});
			expect(uses).toEqual({max: 4, recharge: "long"});
		});

		it("sizes Quid Pro Quo to 1/long rest", () => {
			addHellspeaker(state, 15, {cha: 16});
			const uses = state._getCuratedFeatureUses({name: "Quid Pro Quo", classSource: "IllriggerRevised"});
			expect(uses).toEqual({max: 1, recharge: "long"});
		});

		it("never curates a same-named feature from another source", () => {
			addHellspeaker(state, 15, {cha: 16});
			expect(state._getCuratedFeatureUses({name: "Charm Enemy", classSource: "PHB"})).toBeNull();
			expect(state._getCuratedFeatureUses({name: "Quid Pro Quo", source: "XPHB"})).toBeNull();
		});
	});

	// ----------------------------------------------------------------------
	// Activatable detection (static, prose-driven)
	// ----------------------------------------------------------------------
	describe("Activatable detection", () => {
		it("surfaces Charm Enemy as a bonus-action limited-use ability", () => {
			const det = CharacterSheetState.detectActivatableFeature({
				name: "Charm Enemy",
				uses: {max: 3, current: 3},
				description: "As a bonus action when you place a magical seal, you can force a creature that can see or hear you to make a Charisma saving throw.",
			});
			expect(det).toBeTruthy();
			expect(det.activationAction).toBe("bonus");
		});

		it("surfaces Let's Make a Deal as a bonus-action ability", () => {
			const det = CharacterSheetState.detectActivatableFeature({
				name: "Let's Make a Deal",
				uses: {max: 4, current: 4},
				description: "As a bonus action, you can strike a bargain with an ally, and you can grant them a boon.",
			});
			expect(det).toBeTruthy();
			expect(det.activationAction).toBe("bonus");
		});

		it("surfaces Quid Pro Quo as an action ability", () => {
			const det = CharacterSheetState.detectActivatableFeature({
				name: "Quid Pro Quo",
				uses: {max: 1, current: 1},
				description: "As an action, you can banish a creature you can see and summon a devil to serve you.",
			});
			expect(det).toBeTruthy();
			expect(det.activationAction).toBe("action");
		});
	});

	// ----------------------------------------------------------------------
	// Intransigent — charmed condition immunity (L11)
	// ----------------------------------------------------------------------
	describe("Intransigent condition immunity", () => {
		it("does not grant charmed immunity before L11", () => {
			addHellspeaker(state, 3, {cha: 16});
			expect(state.isImmuneToCondition("charmed")).toBe(false);
		});

		it("grants charmed immunity at L11 while conscious", () => {
			addHellspeaker(state, 11, {cha: 16});
			state.setHp(58, 58, 0); // conscious
			expect(state.isImmuneToCondition("charmed")).toBe(true);
			expect(state.getConditionImmunities().map(c => c.toLowerCase())).toContain("charmed");
		});

		it("suppresses charmed immunity while unconscious (Intransigent is conscious-gated)", () => {
			addHellspeaker(state, 11, {cha: 16});
			state.setHp(0, 58, 0); // downed → unconscious
			expect(state.isImmuneToCondition("charmed")).toBe(false);
			// still listed as a granted immunity, just not currently active
			expect(state.getConditionImmunities().map(c => c.toLowerCase())).toContain("charmed");
		});
	});

	// ----------------------------------------------------------------------
	// Moloch's Blessing — conditional CHA-influence advantage (L3)
	// ----------------------------------------------------------------------
	describe("Moloch's Blessing conditional advantage", () => {
		it("registers a CHA-check advantage that is gated OFF by default", () => {
			addHellspeaker(state, 3, {cha: 16});
			const agg = state.aggregateModifiers("check:cha");
			expect(agg.advantage).toBe(false); // must not auto-apply

			const cond = agg.conditionalsAvailable.find(c => c.name === "Moloch's Blessing");
			expect(cond).toBeDefined();
			expect(cond.advantage).toBe(true);
			expect(cond.conditional).toMatch(/influence/i);
		});

		it("does not register the advantage without the subclass", () => {
			state.addClass({name: "Illrigger", source: "IllriggerRevised", level: 3});
			state.applyClassFeatureEffects();
			const agg = state.aggregateModifiers("check:cha");
			expect(agg.conditionalsAvailable.find(c => c.name === "Moloch's Blessing")).toBeUndefined();
		});
	});

	// ----------------------------------------------------------------------
	// Moloch's Blessing — skill proficiency / expertise choice (L3)
	// ----------------------------------------------------------------------
	describe("Moloch's Blessing skill choice", () => {
		const MOLOCH_DESC = "When Moloch accepts you as his illrigger, you gain proficiency in the {@skill Persuasion} or "
			+ "{@skill Deception} skill (your choice). If you already have proficiency in the skill of your choice, your "
			+ "proficiency bonus is doubled for any ability check you make with that skill.";

		it("queues a single-pick skill choice between Persuasion and Deception", () => {
			addHellspeaker(state, 3, {cha: 16});
			state.addFeature({name: "Moloch's Blessing", classSource: "IllriggerRevised", description: MOLOCH_DESC});

			const choice = state.getPendingFeatureChoices().find(c => c.featureName === "Moloch's Blessing");
			expect(choice).toBeDefined();
			expect(choice.kind).toBe("skill");
			expect(choice.options.sort()).toEqual(["deception", "persuasion"]);
			expect(choice.expertiseIfProficient).toBe(true);
		});

		it("grants plain proficiency when the chosen skill is not yet proficient", () => {
			addHellspeaker(state, 3, {cha: 16});
			state.addFeature({name: "Moloch's Blessing", classSource: "IllriggerRevised", description: MOLOCH_DESC});

			const choice = state.getPendingFeatureChoices().find(c => c.featureName === "Moloch's Blessing");
			expect(state.fulfillFeatureChoice(choice.id, "persuasion")).toBe(true);
			expect(state.getSkillProficiencies().persuasion).toBe(1);
		});

		it("upgrades to expertise when already proficient in the chosen skill", () => {
			addHellspeaker(state, 3, {cha: 16});
			state.setSkillProficiency("deception", 1); // already proficient
			state.addFeature({name: "Moloch's Blessing", classSource: "IllriggerRevised", description: MOLOCH_DESC});

			const choice = state.getPendingFeatureChoices().find(c => c.featureName === "Moloch's Blessing");
			expect(state.fulfillFeatureChoice(choice.id, "deception")).toBe(true);
			expect(state.getSkillProficiencies().deception).toBe(2); // expertise
		});
	});

	// ----------------------------------------------------------------------
	// Moloch's Blessing — Forked Tongue +1 language
	// ----------------------------------------------------------------------
	describe("Moloch's Blessing extra language", () => {
		it("raises the Forked Tongue swappable maximum by 1 at L3", () => {
			addHellspeaker(state, 3, {cha: 16});
			expect(state.getForkedTongueMaxSwappable()).toBe(3);
		});

		it("raises it to 4 once the L9 Forked Tongue improvement also applies", () => {
			addHellspeaker(state, 9, {cha: 16});
			expect(state.getForkedTongueMaxSwappable()).toBe(4);
		});

		it("reports unchosen swappable languages so builds that skipped the grant can fill them", () => {
			addHellspeaker(state, 15, {cha: 16});
			state.addForkedTongueSwappableLanguage("Clairnian");
			state.addForkedTongueSwappableLanguage("Hubian");
			expect(state.getForkedTongueMissingCount()).toBe(2);
			const summary = state.getFeatureEffectSummary({name: "Forked Tongue", source: "IllriggerRevised"});
			expect(summary).toMatch(/2 of 4/);
			expect(state.addForkedTongueSwappableLanguage("Stygian")).toBe(true);
			expect(state.addForkedTongueSwappableLanguage("Jotunn")).toBe(true);
			expect(state.getForkedTongueMissingCount()).toBe(0);
			expect(state.addForkedTongueSwappableLanguage("Gob")).toBe(false);
		});
	});

	// ----------------------------------------------------------------------
	// Moloch's Interdiction free boons are not counted picks
	// ----------------------------------------------------------------------
	describe("Moloch's Interdiction boon picks", () => {
		const boon = (name, subclass) => ({
			name,
			source: "IllriggerRevised",
			featureType: ["ItdBoon"],
			prerequisite: [{level: {level: 7, class: {name: "Illrigger", source: "IllriggerRevised"}, ...(subclass ? {subclass: {name: subclass, source: "IllriggerRevised"}} : {})}}],
		});
		const pool = [
			boon("Red Cant", "Hellspeaker"),
			boon("Slippery Ploy", "Hellspeaker"),
			boon("Incontrovertible (Passive)", "Hellspeaker"),
			boon("Veil of Lies", "Shadowmaster"),
			boon("Unleash Hell"),
		];
		const Utils = () => globalThis.CharacterSheetClassUtils;

		it("hides the Hellspeaker's always-known boons from a Hellspeaker's counted boon picks", () => {
			const names = Utils().filterOptionalFeaturesForProgressionSource(pool, ["ItdBoon"], "TGTT-IllR", {subclass: {name: "Hellspeaker", shortName: "Hellspeaker", source: "TGTT-IllR"}})
				.map(o => o.name);
			expect(names).toEqual(["Veil of Lies", "Unleash Hell"]);
		});

		it("keeps those boons for other subclasses, whose free boons the sheet does not derive", () => {
			const names = Utils().filterOptionalFeaturesForProgressionSource(pool, ["ItdBoon"], "TGTT-IllR", {subclass: {name: "Shadowmaster", shortName: "Shadowmaster", source: "TGTT-IllR"}})
				.map(o => o.name);
			expect(names).toHaveLength(5);
		});

		it("flags a saved counted pick that duplicates a Moloch's Interdiction free boon", () => {
			addHellspeaker(state, 13, {cha: 16});
			state.addFeature({name: "Slippery Ploy", source: "IllriggerRevised", optionalFeatureTypes: ["ItdBoon"], description: "When a creature targets you..."});
			state.addFeature({name: "Soul's Doom", source: "IllriggerRevised", optionalFeatureTypes: ["ItdBoon"], description: "When you use a bonus action..."});
			expect(state.getRedundantInterdictBoonPicks().map(b => b.name)).toEqual(["Slippery Ploy"]);
		});
	});

	// ----------------------------------------------------------------------
	// Seal riders: Soul's Doom, Superior Interdict
	// ----------------------------------------------------------------------
	describe("seal placement riders", () => {
		const addBoon = (name) => state.addFeature({name, source: "IllriggerRevised", optionalFeatureTypes: ["ItdBoon"], description: "Boon."});

		it("Soul's Doom scorched seals add the proficiency bonus to each burn", () => {
			addHellspeaker(state, 15, {cha: 16}); // PB 5
			addBoon("Soul's Doom");
			const placed = state.placeSeal("Ogre", {soulsDoom: true});
			expect(placed.soulsDoom).toBe(true);
			const burn = state.burnSeals(placed.id, 1, "fire");
			expect(burn.soulsDoomBonus).toBe(5);
			expect(burn.dice).toBe("3d6 + 5");
		});

		it("ordinary placements (or characters without Soul's Doom) add nothing", () => {
			addHellspeaker(state, 15, {cha: 16});
			const unmarked = state.placeSeal("Orc", {force: true});
			expect(state.burnSeals(unmarked.id, 1, "fire").dice).toBe("3d6");
			const noBoon = state.placeSeal("Troll", {force: true, soulsDoom: true});
			expect(noBoon.soulsDoom).toBeFalsy();
		});

		it("moving scorched seals keeps the Soul's Doom mark", () => {
			addHellspeaker(state, 15, {cha: 16});
			addBoon("Soul's Doom");
			const placed = state.placeSeal("Dying goblin", {soulsDoom: true});
			const moved = state.moveSeals(placed.id, "Next goblin");
			expect(moved.soulsDoom).toBe(true);
		});

		it("Superior Interdict marks seal damage as ignoring resistance", () => {
			addHellspeaker(state, 15, {cha: 16});
			const placed = state.placeSeal("Fire elemental", {force: true});
			expect(state.burnSeals(placed.id, 1, "fire").ignoresResistance).toBe(true);
		});
	});

	// ----------------------------------------------------------------------
	// Stale parser rows for Hellish Avenger
	// ----------------------------------------------------------------------
	describe("Hellish Avenger stale damage rows", () => {
		it("drops saved 'once per turn' damage rows so only the scaling rider applies", () => {
			state._data.abilities.cha = 16;
			state.addClass({name: "Illrigger", source: "TGTT-IllR", level: 15, subclass: {name: "Hellspeaker", shortName: "Hellspeaker", source: "TGTT-IllR"}});
			state.addFeature({name: "Hellish Avenger", source: "TGTT-IllR", description: "Once per turn when you hit a creature with a weapon attack, you can deal an extra 1d8 fire damage."});
			const json = state.toJson();
			const featureId = json.features.find(f => f.name === "Hellish Avenger").id;
			json.namedModifiers.push(
				{id: "legacy-1", name: "Hellish Avenger: once per turn", type: "damage", value: 0, enabled: false, conditional: "once per turn", sourceFeatureId: featureId},
				{id: "legacy-2", name: "Hellish Avenger: once per turn", type: "damage", value: 0, enabled: false, conditional: "once per turn", bonusDie: "1d8", sourceType: "classFeature", sourceFeatureId: featureId},
			);
			const restored = new CharacterSheetState();
			restored.loadFromJson(json);
			expect(restored.aggregateModifiers("damage").conditionalsAvailable.filter(c => /Hellish Avenger/.test(c.name))).toEqual([]);
			expect(restored.getFeatureCalculations().weaponDamageRiders.find(r => r.id === "hellishAvenger").dice).toBe("2d8");
		});

		it("does not mint a parsed damage row when the feature is added", () => {
			state.addClass({name: "Illrigger", source: "TGTT-IllR", level: 5});
			state.addFeature({name: "Hellish Avenger", source: "TGTT-IllR", description: "Once per turn when you hit a creature with a weapon attack, you can deal an extra 1d8 fire damage."});
			expect((state._data.namedModifiers || []).filter(m => m.type === "damage" && /Hellish Avenger/.test(m.name || ""))).toEqual([]);
			expect(state.getFeatureCalculations().weaponDamageRiders.find(r => r.id === "hellishAvenger").dice).toBe("1d8");
		});
	});
});
