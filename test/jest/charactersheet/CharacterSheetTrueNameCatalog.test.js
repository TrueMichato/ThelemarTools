import {readFileSync} from "node:fs";
import "../../../js/parser.js";
import "../../../js/utils.js";
import "../../../js/utils-config.js";
import "../../../js/render.js";
import "./setup.js";
import "../../../js/charactersheet/charactersheet-state.js";
import {CharacterSheetItemUtils} from "../../../js/charactersheet/charactersheet-item-utils.js";

const State = globalThis.CharacterSheetState;
// Identity/eligibility metadata from the indexed MCDM Productions; The Illrigger Revised.json.
// The fixture omits prose; the renderer still expands the actual variant and base-item metadata.
const variants = JSON.parse(readFileSync(new URL("../../fixtures/illrigger-true-name-variants.json", import.meta.url))).magicvariant;
const bases = JSON.parse(readFileSync(new URL("../../../data/items-base.json", import.meta.url))).baseitem;
const copy = value => JSON.parse(JSON.stringify(value));

describe("True Name catalog and persisted identity", () => {
	it.each(variants.map((variant, tier) => [variant.name, variant, tier]))("%s survives native variant expansion and inventory normalization", (name, variant, tier) => {
		for (const baseName of ["Longsword", "Longbow"]) {
			const state = new State();
			state.addClass({name: "Illrigger", source: "TGTT-IllR", level: 11});
			const expanded = Renderer.item._createSpecificVariants_createSpecificVariant(
				copy(bases.find(item => item.name === baseName && item.source === "XPHB")), copy(variant), {},
			);
			const normalized = CharacterSheetItemUtils.getNormalizedCatalogItem({item: expanded, state});
			state.addItem(normalized);
			const id = state.getItems()[0].id;
			state.setItemEquipped(id, true);
			expect(state.getTrueNameWeapons()).toHaveLength(0);
			state.setItemAttuned(id, true);
			expect(state.getTrueNameWeapons()).toEqual([expect.objectContaining({id, tier})]);
			expect(state.getFeatureCalculations().sealDamage).toBe(`${3 + tier}d6`);
			expect(state.canPlaceTrueNameExtraSeal({attack: {sourceItem: {id}}, naturalRoll: 18})).toBe(true);
			const placed = state.placeSeal("Catalog target");
			expect(state.burnSeals(placed.id, 1).dice).toBe(`${3 + tier}d6`);

			const saved = state.toJson();
			// Old exports can retain only the source-qualified type, without category enrichment.
			delete saved.inventory[0].item.weaponCategory;
			delete saved.inventory[0].item.weapon;
			saved.inventory[0].item.type = expanded.type;
			const restored = new State();
			restored.loadFromJson(saved);
			expect(restored.getTrueNameWeapons()).toEqual([expect.objectContaining({id, tier})]);
			expect(restored.getFeatureCalculations().sealDamage).toBe(`${3 + tier}d6`);
			restored.setItemEquipped(id, false);
			expect(restored.getFeatureCalculations().sealDamage).toBe("3d6");
		}
	});
});
