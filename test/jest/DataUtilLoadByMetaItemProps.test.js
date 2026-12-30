import {jest} from "@jest/globals";
import fs from "node:fs";
import path from "node:path";

import "../../js/parser.js";
import "../../js/utils.js";
import "../../js/render.js";

const repo = path.resolve(process.cwd());
const DataUtil = globalThis.DataUtil;

describe("paired item catalog loading", () => {
	const originalPrerelease = globalThis.PrereleaseUtil;
	const status = {processing: "merged", isRetrying: false, loaded: [], failed: []};
	const paired = () => DataUtil.item.loadPrerelease({isBrewLoadedSeparately: true});
	let load;

	beforeEach(() => {
		globalThis.PrereleaseUtil = {
			pGetBrewProcessed: jest.fn().mockResolvedValue({}),
			getLocalBrewLoadStatus: jest.fn().mockReturnValue(status),
			getSources: jest.fn().mockReturnValue([]),
		};
		load = jest.spyOn(Renderer.item, "pGetItemsFromPrerelease").mockResolvedValue([{name: "Marker", source: "UA"}]);
	});

	afterEach(() => {
		jest.restoreAllMocks();
		if (originalPrerelease === undefined) delete globalThis.PrereleaseUtil;
		else globalThis.PrereleaseUtil = originalPrerelease;
	});

	it("avoids rebuilding brew variants only for an empty paired load and rechecks after installation", async () => {
		expect(await paired()).toEqual({item: []});
		expect(load).not.toHaveBeenCalled();
		await DataUtil.item.loadPrerelease();
		expect(load).toHaveBeenCalledTimes(1);
		PrereleaseUtil.pGetBrewProcessed.mockResolvedValue({magicvariant: [{name: "New"}]});
		expect(await paired()).toEqual({item: [{name: "Marker", source: "UA"}]});
		expect(load).toHaveBeenCalledTimes(2);
	});

	it("waits for the first merge, propagates rejection and rechecks its outcome on retry", async () => {
		PrereleaseUtil.pGetBrewProcessed.mockRejectedValueOnce(new Error("merge failed"));
		await expect(paired()).rejects.toThrow("merge failed");
		PrereleaseUtil.pGetBrewProcessed.mockResolvedValueOnce(null);
		expect(await paired()).toEqual({item: [{name: "Marker", source: "UA"}]});
		expect(await paired()).toEqual({item: []});
	});

	it.each([
		["unverified", null],
		["failed merge", {...status, processing: "failed"}],
		["failed download", {...status, failed: [{filename: "failed.json"}]}],
		["retry", {...status, isRetrying: true}],
		["pending", {...status, processing: "pending"}],
		["loaded", {...status, loaded: [{sources: ["UA"]}]}],
		["installed", status, [{json: "UA"}]],
	])("preserves renderer errors and retry for %s prerelease state", async (name, state, sources = []) => {
		PrereleaseUtil.getLocalBrewLoadStatus.mockReturnValue(state);
		PrereleaseUtil.getSources.mockReturnValue(sources);
		load.mockRejectedValueOnce(new Error("item load failed"));
		await expect(paired()).rejects.toThrow("item load failed");
		expect(await paired()).toEqual({item: [{name: "Marker", source: "UA"}]});
	});
});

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
