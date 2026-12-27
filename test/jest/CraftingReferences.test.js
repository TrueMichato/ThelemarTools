import fs from "node:fs";
import {jest} from "@jest/globals";
import "../../js/parser.js";
import "../../js/utils.js";
import "../../js/utils-config.js";
import "../../js/render.js";
import "../../js/render-dice.js";
import "../../js/utils-dataloader.js";
import {RenderCrafting} from "../../js/render-crafting.js";
import {getCraftingReferenceReplacer} from "../../node/generate-crafting-data/crafting-utils.js";
import {extractVariantComponents} from "../../node/generate-crafting-data/extract-variant-components.js";

const catalog = JSON.parse(fs.readFileSync("data/crafting.json", "utf8"));
globalThis.veT = String.raw;
globalThis.PrereleaseUtil = globalThis.BrewUtil2 = {hasSourceJson: () => false, getBrewProcessedFromCache: () => [], pGetCustomUrl: jest.fn()};

describe("Generated crafting references", () => {
	it("loads the bundled rule on a cold hover without consulting a brew index, even after a miss", async () => {
		const load = jest.spyOn(DataUtil, "loadJSON").mockResolvedValue(catalog);
		const index = jest.spyOn(DataUtil.brew, "pLoadSourceIndex").mockResolvedValue({});
		try {
			const source = "COMCRAF";
			const name = "Crafting Material Descriptions";
			const hash = UrlUtil.URL_TO_HASH_BUILDER.craftingRule({name, source});
			expect(await DataLoader.pCacheAndGet(UrlUtil.PG_VARIANTRULES, source, hash)).toBeNull();
			expect(index).toHaveBeenCalledTimes(1);
			const entity = await DataLoader.pCacheAndGet(UrlUtil.PG_CRAFTING, source, hash, {isRequired: true});
			expect(load).toHaveBeenCalledWith("data/crafting.json");
			expect(entity).toMatchObject({name, source, __prop: "craftingRule"});
			expect(Renderer.hover.getFnRenderCompact(UrlUtil.PG_CRAFTING)(entity)).toContain(name);
			expect(await DataLoader.pCacheAndGet(UrlUtil.PG_CRAFTING, source, `${hash}-missing`)).toBeNull();
			expect(index).toHaveBeenCalledTimes(1);
		} finally {
			load.mockRestore();
			index.mockRestore();
		}
	});

	it.each([
		["Aarakocra Feathers", "COMCRAF", "craftingRule", "Crafting Material Descriptions", "COMCRAF", "Crafting Material Descriptions"],
		["Distilled Dragon's Blood (Adult)", "TGTT", "craftingRule", "The Twelve Uses of Dragon's Blood", "TGTT", "The Twelve Uses of Dragon's Blood"],
		["Fish", "Arcadia11", "craftingRule", "Skill: Cooking", "Arcadia11", "Cooking"],
		["Fish", "Arcadia11", "craftingMaterial", "Broth", "Arcadia11", "broth"],
		["Enhanced Troll Blood", "TGTT", "craftingMaterial", "Troll Blood", "Ar8", "Troll Blood"],
		["Demon Wing", "HHHVIII", "craftingRecipe", "Infernal Wings", "HHHVI", "infernal wings"],
	])("links %s (%s) to %s %s on click and hover", (from, fromSource, prop, name, source, label) => {
		const entry = catalog.craftingMaterial.find(it => it.name === from && it.source === fromSource);
		const target = catalog[prop].find(it => it.name === name && it.source === source);
		const hash = UrlUtil.URL_TO_HASH_BUILDER[prop](target);
		const html = Renderer.get().render({entries: entry.entries});
		expect(html).toContain(`href="crafting.html#${hash.qq()}"`);
		expect(html).toContain(`data-vet-page="crafting.html"`);
		expect(html).toContain(`data-vet-source="${source}"`);
		expect(html).toContain(`data-vet-hash="${hash.qq()}"`);
		expect(html).toContain(`>${label}</a>`);
	});

	it("keeps display text and leaves wrong-source, wrong-type and unprojected rules alone", () => {
		const rule = {name: "Brew", source: "ABC"};
		const books = {example: {variantrule: [rule, {name: "Not bundled", source: "ABC"}]}};
		const replace = getCraftingReferenceReplacer({books, rules: [rule], materials: [], recipes: []});
		expect(replace("{@i See {@variantrule brew|abc|brewing}}")).toBe("{@i See {@craftingRule Brew|ABC|brewing}}");
		for (const tag of ["{@variantrule Brew|OTHER}", "{@skill Brew|ABC}", "{@variantrule Not bundled|ABC}", "{@variantrule Brew}"]) {
			expect(replace(tag)).toBe(tag);
		}
	});

	it("links source items to their own projections without treating every namesake as an item", () => {
		const recipe = {name: "Wings", source: "ABC", itemUid: "wings|abc", entries: ["Fly."]};
		const material = {name: "Blood", source: "ABC", variantComponent: {}, entries: ["Cast."]};
		const namesake = {name: "Ship", source: "ABC"};
		const replace = getCraftingReferenceReplacer({books: {}, rules: [], recipes: [recipe], materials: [material, namesake]});
		expect(replace("{@item wings|abc}")).toBe("{@craftingRecipe Wings|ABC|wings}");
		expect(replace("{@item Blood|ABC|a drop}")).toBe("{@craftingMaterial Blood|ABC|a drop}");
		for (const tag of ["{@item Ship|ABC}", "{@vehicle Wings|ABC}", "{@item Blood|DEF}", "{@item Blood}"]) {
			expect(replace(tag)).toBe(tag);
		}
	});

	it("has exactly one row of the right kind for every generated catalog link", () => {
		const props = UrlUtil.PAGE_TO_PROPS[UrlUtil.PG_CRAFTING];
		const links = new Set(JSON.stringify(catalog).match(/\{@crafting\w+ [^}]+}/g));
		expect(links.size).toBeGreaterThan(0);
		for (const link of links) {
			const [tag, text] = Renderer.splitFirstSpace(link.slice(1, -1));
			const {hash} = Renderer.utils.getTagMeta(tag, text);
			const matches = props.flatMap(prop => catalog[prop].filter(it => UrlUtil.URL_TO_HASH_BUILDER[prop](it) === hash).map(() => prop));
			expect(matches).toEqual([tag.slice(1)]);
		}
	});

	it("links the Parts by Creature rows to their own MM stat blocks, not a different printing or variant", () => {
		const rule = catalog.craftingRule.find(it => it.name === "Parts by Creature" && it.source === "COMCRAF");
		const mm = JSON.parse(fs.readFileSync("data/bestiary/bestiary-mm.json", "utf8")).monster;
		const tags = [...JSON.stringify(rule.entries).matchAll(/\{@creature ([^}]+)}/g)].map(m => Renderer.utils.getTagMeta("@creature", m[1]));
		for (const label of ["Guardian Naga", "Spirit Naga", "Young Remorhaz", "Half-Ogre"]) {
			const link = tags.find(it => (it.displayText || it.name) === label);
			const target = mm.find(it => UrlUtil.URL_TO_HASH_BUILDER.monster(it) === link.hash);
			expect(target?.name).toBe(label === "Half-Ogre" ? "Half-Ogre (Ogrillon)" : label);
		}
		expect(tags.find(it => it.displayText === "Bone Naga")?.source).toBe("MM");
	});

	it("fills an omitted spell source from a unique component match, never from a namesake", () => {
		const entry = "{@spell steel wind strike}, {@spell steel wind strike|XPHB}, {@spell Shield}";
		const item = {
			name: "Shard",
			source: "TGTT",
			entries: [entry],
			variantComponent: {spellEffects: ["steel wind strike|xge", "shield|phb", "shield|xphb"].map(spell => ({match: {spell}}))},
		};
		const [component] = extractVariantComponents([{item: [item]}], {}, {fnDeriveEffectTags: () => []});
		expect(component.entries).toEqual(["{@spell steel wind strike|XGE}, {@spell steel wind strike|XPHB}, {@spell Shield}"]);
		expect(item.entries).toEqual([entry]);
	});

	it("links the dragon example in both the description and Used to craft to the DMG Arrow of Slaying", () => {
		const essence = catalog.craftingMaterial.find(it => it.name === "Creature Essence" && it.source === "COMCRAF");
		expect(essence.usedInRecipes).toContainEqual(expect.objectContaining({uid: "arrow of slaying|dmg", isExternal: true}));
		const html = `${RenderCrafting.getRenderedCrafting({...essence, __prop: "craftingMaterial"}, {isSkipExcludesRender: true})}`;
		expect(html.match(/href="items\.html#arrow%20of%20slaying_dmg"[^>]+>arrow of dragon slaying<\/a>/g)).toHaveLength(2);
	});
});
