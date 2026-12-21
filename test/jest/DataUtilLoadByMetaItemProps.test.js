import {jest} from "@jest/globals";
import fs from "node:fs";
import path from "node:path";

import "../../js/parser.js";
import "../../js/utils.js";
import "../../js/render.js";

const repo = path.resolve(process.cwd());
const DataUtil = globalThis.DataUtil;

// Mirrors the upstream "Grim Hollow - Monster Grimoire - 2024" brew, whose `_meta.includes`
// pulls the weapon masteries from the Player's Guide brew.
const GRIM_HOLLOW_PG24_BREW = {
	_meta: {sources: [{json: "GrimHollowPG24"}]},
	itemMastery: [{name: "Entangling", source: "GrimHollowPG24", entries: ["Test definition."]}],
};

describe("DataUtil.pLoadByMeta item-family props", () => {
	let pLoadBrewBySource;

	beforeEach(() => {
		DataUtil.item._loadedRawJson = null;
		jest.spyOn(DataUtil, "loadJSON").mockImplementation(async url => {
			const rel = String(url).replace(/^https?:\/\/[^/]+\//, "").replace(/^\/+/, "");
			return JSON.parse(fs.readFileSync(path.join(repo, rel), "utf8"));
		});
		jest.spyOn(DataUtil, "pLoadPrereleaseBySource").mockResolvedValue(null);
		pLoadBrewBySource = jest.spyOn(DataUtil, "pLoadBrewBySource")
			.mockImplementation(async source => source === "GrimHollowPG24" ? GRIM_HOLLOW_PG24_BREW : null);
	});

	afterEach(() => {
		jest.restoreAllMocks();
		DataUtil.item._loadedRawJson = null;
	});

	it("resolves a brew `_meta.includes.itemMastery` on a brew source instead of throwing", async () => {
		const merged = await DataUtil.pDoMetaMerge(
			"test-grim-hollow-mg24",
			{_meta: {includes: {itemMastery: ["GrimHollowPG24"]}}, monster: []},
			{isSkipMetaMergeCache: true},
		);

		expect(pLoadBrewBySource).toHaveBeenCalledWith("GrimHollowPG24");
		expect(merged.itemMastery.map(it => `${it.name}|${it.source}`)).toEqual(["Entangling|GrimHollowPG24"]);
	});

	it.each(["itemMastery", "itemProperty", "itemType"])("loads site `%s` data from items-base.json", async prop => {
		const data = await DataUtil.pLoadByMeta(prop, Parser.SRC_XPHB);

		expect(data[prop].length).toBeGreaterThan(0);
		expect(pLoadBrewBySource).not.toHaveBeenCalled();
	});
});
