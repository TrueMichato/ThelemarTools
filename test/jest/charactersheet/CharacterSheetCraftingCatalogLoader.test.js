import {readFileSync} from "node:fs";
import {jest} from "@jest/globals";
import "./setup.js";
import "../../../js/parser.js";
import "../../../js/utils.js";

const FULL = "data/crafting.json";
const SLIM = "data/generated/gendata-item-materials.json";
const full = JSON.parse(readFileSync(FULL, "utf8"));
const brew = JSON.parse(readFileSync("homebrew/TravelersGuidetoThelemar.json", "utf8"));

globalThis.window ||= {addEventListener () {}};
globalThis.PrereleaseUtil = {pGetBrewProcessed: async () => null};
globalThis.BrewUtil2 = {pGetBrewProcessed: jest.fn()};
globalThis.Renderer.item = {addPrereleaseBrewPropertiesAndTypesFrom () {}};
const {CharacterSheetPage} = await import("../../../js/charactersheet/charactersheet.js");

describe("Sheet crafting downloads", () => {
	let page, loadCatalog, warn, toast;

	beforeEach(() => {
		page = new CharacterSheetPage();
		page._pPreCacheEntityData = async () => {};
		warn = jest.spyOn(console, "warn").mockImplementation(() => {});
		toast = jest.spyOn(JqueryUtil, "doToast").mockImplementation(() => {});
		BrewUtil2.pGetBrewProcessed.mockResolvedValue(null);
		jest.spyOn(Renderer, "get").mockReturnValue({baseUrl: "/tools/"});
		jest.spyOn(DataUtil.class, "loadRawJSON").mockResolvedValue({});
		jest.spyOn(DataUtil.race, "loadJSON").mockResolvedValue({});
		jest.spyOn(DataUtil.spell, "pLoadAll").mockResolvedValue([]);
		for (const method of ["loadJSON", "loadBrew", "loadPrerelease"]) jest.spyOn(DataUtil.item, method).mockResolvedValue({});

		// For crafting, mock only the transport so the real DataUtil cache and metadata handling run.
		for (const key of ["_loading", "_loaded", "_merging", "_merged"]) jest.replaceProperty(DataUtil, key, {});
		loadCatalog = jest.fn(async url => JSON.parse(readFileSync(url.replace(/^\/tools\//, ""), "utf8")));
		jest.spyOn(DataUtil, "_pLoad_pGetJson_pGetOptionalJson").mockImplementation(async ({url}) => ({
			json: [SLIM, FULL].some(path => url.endsWith(path)) ? await loadCatalog(url) : {},
		}));
	});

	afterEach(() => jest.restoreAllMocks());

	it.each([false, true])("loads only the projection before the first concurrent requests (TGTT installed: %s)", async installed => {
		if (installed) BrewUtil2.pGetBrewProcessed.mockResolvedValue({itemMaterial: brew.itemMaterial, draconicResonance: brew.draconicResonance});
		await page._pLoadData();
		expect(loadCatalog.mock.calls).toEqual([[`/tools/${SLIM}`]]);
		expect(page._state.getCraftingCatalog()).toBeNull();
		for (const [prop, actual] of [["itemMaterial", page.getItemMaterials()], ["draconicResonance", page.getDraconicResonances()]]) {
			expect(actual).toEqual(full[prop].map(entry => ({...entry, __prop: prop, _entityType: prop})));
		}

		const [first, second] = await Promise.all([page.pGetCraftingCatalog(), page.pGetCraftingCatalog()]);
		expect(first).toBe(second);
		expect(await page.pGetCraftingCatalog()).toBe(first);
		expect(first.recipes).toHaveLength(full.craftingRecipe.length);
		expect(first.materials).toHaveLength(full.craftingMaterial.length);
		expect(loadCatalog.mock.calls).toEqual([[`/tools/${SLIM}`], [`/tools/${FULL}`]]);
		expect(warn).not.toHaveBeenCalled();
	});

	it("keeps same-name brew additions from different sources without treating them as version drift", async () => {
		BrewUtil2.pGetBrewProcessed.mockResolvedValue(Object.fromEntries(["itemMaterial", "draconicResonance"].map(prop => {
			const name = full[prop][0].name;
			return [prop, [{name: name.toUpperCase(), source: "tgtt"}, {name, source: "Extra"}]];
		})));
		await page._pLoadData();
		for (const [prop, actual] of [["itemMaterial", page.getItemMaterials()], ["draconicResonance", page.getDraconicResonances()]]) {
			const matches = actual.filter(entry => entry.name.toLowerCase() === full[prop][0].name.toLowerCase());
			expect(matches.map(entry => entry.source)).toEqual(["TGTT", "Extra"]);
		}
		expect(await page.pGetCraftingCatalog()).not.toBeNull();
	});

	it.each(["offline", "missing source"])("warns without falling back to the full catalog for a bad projection: %s", async fault => {
		if (fault === "offline") loadCatalog.mockRejectedValueOnce(new Error("Offline"));
		else loadCatalog.mockResolvedValueOnce({itemMaterial: [{name: "Unknown"}], draconicResonance: full.draconicResonance});
		await page._pLoadData();
		expect(loadCatalog.mock.calls).toEqual([[`/tools/${SLIM}`]]);
		expect(toast).toHaveBeenCalledWith(expect.objectContaining({content: expect.stringMatching(/item materials/i)}));
		expect(warn).toHaveBeenCalledWith(expect.stringMatching(/item materials/i), expect.any(Error));
	});

	it.each(["incomplete", "different release"])("rejects a bad full catalog only once: %s", async fault => {
		await page._pLoadData();
		const data = JSON.parse(readFileSync(FULL, "utf8"));
		if (fault === "incomplete") delete data.craftingRecipe;
		else data.draconicResonance[0].domain = "Changed";
		loadCatalog.mockClear().mockResolvedValue(data);
		expect(await page.pGetCraftingCatalog()).toBeNull();
		expect(await page.pGetCraftingCatalog()).toBeNull();
		expect(page._state.getCraftingCatalog()).toBeNull();
		expect(loadCatalog).toHaveBeenCalledTimes(1);
		expect(warn).toHaveBeenCalledWith(expect.stringMatching(/crafting catalog/i), expect.objectContaining({
			message: expect.stringMatching(fault === "incomplete" ? /craftingRecipe/ : /different versions/),
		}));
	});
});
