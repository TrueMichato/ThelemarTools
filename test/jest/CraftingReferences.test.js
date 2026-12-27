import fs from "node:fs";
import {jest} from "@jest/globals";
import "../../js/parser.js";
import "../../js/utils.js";
import "../../js/utils-config.js";
import "../../js/render.js";
import "../../js/render-dice.js";
import "../../js/utils-dataloader.js";
import {getCraftingReferenceReplacer} from "../../node/generate-crafting-data/crafting-utils.js";

const catalog = JSON.parse(fs.readFileSync("data/crafting.json", "utf8"));

describe("Generated crafting references", () => {
	it("loads the bundled rule on a cold hover without consulting a brew index, even after a miss", async () => {
		const brew = {hasSourceJson: () => false, getBrewProcessedFromCache: () => [], pGetCustomUrl: jest.fn()};
		const original = {PrereleaseUtil: globalThis.PrereleaseUtil, BrewUtil2: globalThis.BrewUtil2};
		globalThis.PrereleaseUtil = globalThis.BrewUtil2 = brew;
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
			Object.assign(globalThis, original);
		}
	});

	it.each([
		["Aarakocra Feathers", "COMCRAF", "Crafting Material Descriptions", "Crafting Material Descriptions"],
		["Distilled Dragon's Blood (Adult)", "TGTT", "The Twelve Uses of Dragon's Blood", "The Twelve Uses of Dragon's Blood"],
		["Fish", "Arcadia11", "Skill: Cooking", "Cooking"],
	])("links %s to the exact rule on both click and hover", (from, source, name, label) => {
		const entry = catalog.craftingMaterial.find(it => it.name === from && it.source === source);
		const rule = catalog.craftingRule.find(it => it.name === name && it.source === source);
		const hash = UrlUtil.URL_TO_HASH_BUILDER.craftingRule(rule);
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
		const replace = getCraftingReferenceReplacer({books, rules: [rule]});
		expect(replace("{@i See {@variantrule brew|abc|brewing}}")).toBe("{@i See {@craftingRule Brew|ABC|brewing}}");
		for (const tag of ["{@variantrule Brew|OTHER}", "{@skill Brew|ABC}", "{@variantrule Not bundled|ABC}", "{@variantrule Brew}"]) {
			expect(replace(tag)).toBe(tag);
		}
	});
});
