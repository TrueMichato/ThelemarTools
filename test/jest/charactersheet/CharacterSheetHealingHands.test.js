/**
 * Aasimar "Healing Hands" classification + uses (round 5, Bug 9 — species)
 *
 * BUG: Healing Hands ("As a Magic action … roll a number of d4s equal to your
 * Proficiency Bonus … Once you use this trait, you can't use it again until you
 * finish a Long Rest") surfaced as a TOGGLE active state, and the generic uses
 * parser mis-read "equal to your Proficiency Bonus" (the HEAL amount) as the use
 * COUNT, so it would have tracked PB uses instead of one.
 *
 * FIX (species, using existing mechanisms):
 *   - curated uses {max: 1, recharge: "long"} via `_getCuratedFeatureUses` (wins
 *     over the generic parser), so it's a correctly-sized single-use resource.
 *   - classified as a limited-use resource (interactionMode "limited", isToggle
 *     false): with curated uses present, the active-states classifier routes it
 *     through the LIMITED-USE FEATURE FALLBACK so it surfaces as a use-tracked
 *     resource (spend affordance + recharge), NOT a persistent toggle. (Round-5
 *     integration: this supersedes the earlier "combat" override, deferring to the
 *     foundation session's richer limited-use taxonomy.)
 */

import "./setup.js";
import "../../../js/charactersheet/charactersheet-state.js";

const CharacterSheetState = globalThis.CharacterSheetState;

const HEALING_HANDS_DESC = "As a Magic action, you can touch a creature and roll a number of d4s equal to "
	+ "your Proficiency Bonus. The creature regains a number of Hit Points equal to the total rolled. "
	+ "Once you use this trait, you can't use it again until you finish a Long Rest.";

function makeAasimarWithHealingHands (source = "XPHB") {
	const state = new CharacterSheetState();
	// Level 5 → proficiency bonus +3, so a PB-sized (buggy) parse would give max 3.
	state.addClass({name: "Fighter", source: "PHB", level: 5});
	state.addFeature({name: "Healing Hands", source, description: HEALING_HANDS_DESC});
	return state;
}

describe("Aasimar limited-use traits", () => {
	test("PB is greater than 1 so a correct single use is distinguishable from the buggy PB parse", () => {
		const state = makeAasimarWithHealingHands();
		expect(state.getProficiencyBonus()).toBeGreaterThan(1);
	});

	describe("Single-use species traits across advancement", () => {
		const revelation = "Once you transform, you can't do so again until you finish a Long Rest. The extra damage is equal to your Proficiency Bonus.";

		test.each(["MPMM", "XPHB", "TGTT"])("Celestial Revelation does not gain uses when proficiency increases (%s)", source => {
			const state = makeAasimarWithHealingHands(source);
			state.addFeature({name: "Celestial Revelation", featureType: "Species", source, description: revelation});
			const pool = state.getResourcePoolSnapshot().find(row => row.name === "Celestial Revelation");
			expect(pool).toMatchObject({max: 1, current: 1, recharge: "long"});
			state.setResourceCurrent(pool.id, 0);
			state.getClasses()[0].level = 9;
			state.recalculateResourceMaximums();
			state.onShortRest();
			expect(state.getFeatureUses(pool.name)).toBe(0);
			expect(state.getResourcePoolSnapshot().find(row => row.id === pool.id)).toMatchObject({max: 1, current: 0, issues: []});
			state.onLongRest();
			expect(state.getFeatureUses(pool.name)).toBe(1);
		});

		test("an explicit legacy grant preserves expenditure without converting a different book's custom pool", () => {
			const state = new CharacterSheetState();
			const uses = {max: 3, current: 2, recharge: "long"};
			state.addFeature({name: "Celestial Revelation", featureType: "Species", source: "XPHB", uses});
			state.addFeature({name: "Celestial Revelation", featureType: "Species", source: "TST", uses});
			expect(state.getFeatures().map(row => row.uses)).toEqual([{max: 1, current: 0, recharge: "long"}, uses]);
			expect(state.getResourcePoolSnapshot().map(row => [row.current, row.max])).toEqual([[0, 1], [2, 3]]);
		});

		test.each([[2, 2, 1], [1, 2, 0], [0, 2, 0], [2, 1, 1]])("repairs old %i/%i uses on load without granting a second activation", (current, max, expected) => {
			const state = makeAasimarWithHealingHands();
			state.addFeature({name: "Celestial Revelation", featureType: "Species", source: "MPMM", description: revelation});
			const save = state.toJson();
			for (const feature of save.features.filter(row => ["Healing Hands", "Celestial Revelation"].includes(row.name))) {
				Object.assign(feature.uses, {current, max, recharge: "short", shortRestRecovery: 1});
				Object.assign(save.resources.find(row => row.featureId === feature.id), feature.uses);
			}
			save.resources.unshift({name: "Healing Hands", id: "independent", max: 4, current: 3, recharge: "short"});
			const restored = new CharacterSheetState();
			restored.loadFromJson(save);
			const verify = () => {
				for (const name of ["Healing Hands", "Celestial Revelation"]) {
					const feature = restored.getFeatures().find(row => row.name === name);
					expect(feature.uses).toEqual({max: 1, current: expected, recharge: "long"});
					expect(restored.getResourcePoolSnapshot().find(row => row.featureId === feature.id))
						.toMatchObject({max: 1, current: expected, recharge: "long", issues: []});
				}
				expect(restored.getResourcePoolSnapshot().find(row => row.id === "independent")).toMatchObject({max: 4, current: 3, recharge: "short"});
			};
			verify();
			restored.recalculateResourceMaximums();
			restored.loadFromJson(restored.toJson());
			verify();
		});
	});

	test("is tracked as a single use (max 1), never PB-sized", () => {
		const state = makeAasimarWithHealingHands();
		const feature = state.getFeatures().find(f => f.name === "Healing Hands");
		expect(feature).toBeDefined();
		expect(feature.uses).toBeDefined();
		expect(feature.uses.max).toBe(1);
		expect(feature.uses.max).not.toBe(state.getProficiencyBonus());
		expect(feature.uses.recharge).toBe("long");
	});

	test("the curated single use is edition/source-agnostic (XPHB, MPMM, DMG)", () => {
		for (const src of ["XPHB", "MPMM", "DMG", "VGM"]) {
			const feature = makeAasimarWithHealingHands(src).getFeatures().find(f => f.name === "Healing Hands");
			expect(feature.uses.max).toBe(1);
			expect(feature.uses.recharge).toBe("long");
		}
	});

	test("is classified as a limited-use resource (not a toggle), with use tracking", () => {
		const result = CharacterSheetState.detectActivatableFeature({
			name: "Healing Hands",
			source: "XPHB",
			description: HEALING_HANDS_DESC,
			uses: {current: 1, max: 1, recharge: "long"},
		});
		expect(result).toBeTruthy();
		expect(result.isToggle).toBe(false);
		expect(result.isInstant).toBe(true);
		expect(result.interactionMode).toBe("limited");
		expect(result.resourceName).toBe("Healing Hands");
		expect(result.resourceCost).toBe(1);
	});

	test("does not appear among the toggleable active-state features", () => {
		const state = makeAasimarWithHealingHands();
		const activatable = state.getActivatableFeatures?.() || [];
		const toggles = activatable.filter(a => a.isToggle);
		expect(toggles.some(a => (a.feature?.name || a.name || "").toLowerCase() === "healing hands")).toBe(false);
	});
});
