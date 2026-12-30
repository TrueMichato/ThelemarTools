/**
 * @jest-environment jsdom
 */
import "../../js/parser.js";
import "../../js/utils.js";
import "../../js/render.js";
import {jest} from "@jest/globals";
import {BrewUtil2Base} from "../../js/utils-brew/utils-brew-base.js";
import {BrewUtil2_} from "../../js/utils-brew/utils-brew-impl-brew.js";
import {PrereleaseUtil_} from "../../js/utils-brew/utils-brew-impl-prerelease.js";
import {isPublicBookUrl} from "../../js/utils-brew/utils-brew-public-cache.js";
import {FontManager} from "../../js/utils-font.js";
import {BrewDocContentMigrator} from "../../js/utils-brew/utils-brew-content-migrator.js";

describe("local homebrew index loading", () => {
	const book = source => ({
		_meta: {sources: [{json: source}]},
		feat: [{name: `${source} feat`, source}],
	});
	const persistedBrew = {head: {filename: "persisted.json"}, body: book("PERSISTED")};
	const makeBrew = (dir = "homebrew") => {
		const brew = new BrewUtil2Base();
		brew._PATH_LOCAL_DIR = dir;
		brew._PATH_LOCAL_INDEX = `${dir}/index.json`;
		brew._storage = {syncGet: () => [], pSet: jest.fn(), syncSet: jest.fn()};
		brew._pGetBrewRaw = async () => [persistedBrew];
		return brew;
	};
	const notice = () => document.querySelector("[aria-label=\"Book loading\"]");
	const status = () => notice().querySelector("[role=\"status\"]").textContent;
	const button = name => [...notice().querySelectorAll("button")].find(it => it.textContent === name);
	let imports;

	beforeEach(() => {
		document.body.innerHTML = "<nav id=\"navigation\"></nav><input value=\"unsaved edit\">";
		imports = ["valid.json", "missing.json"];
		jest.spyOn(JqueryUtil, "doToast").mockImplementation(() => {});
		jest.spyOn(console, "error").mockImplementation(() => {});
		jest.spyOn(DataUtil, "loadJSON").mockImplementation(async url => {
			if (url === "data/generated/gendata-tag-redirects.json") return {};
			if (url === "homebrew/index.json") return {toImport: imports};
			if (url === "prerelease/index.json") return {toImport: ["other.json"]};
			throw new Error(`Unexpected URL "${url}"`);
		});
		jest.spyOn(DataUtil, "loadRawJSON").mockImplementation(async url => {
			if (url === "homebrew/valid.json") return book("VALID");
			throw new Error("404 Not Found");
		});
	});

	afterEach(() => {
		jest.restoreAllMocks();
		document.body.replaceChildren();
	});

	it("avoids lazy-install fingerprints for index loads without sharing DataUtil's cached entities", async () => {
		const brew = makeBrew();
		const cached = book("VALID");
		DataUtil.loadRawJSON.mockResolvedValue(cached);
		const fingerprint = jest.spyOn(CryptUtil, "hashFast");
		const {brew: local} = await brew._pLoadLocalBrewEntry("homebrew/valid.json");
		expect(fingerprint).not.toHaveBeenCalled();
		local.body.feat[0].name = "Only this document";
		expect(cached.feat[0].name).toBe("VALID feat");

		const installed = await brew._pGetBrewDocFromUrl({url: "homebrew/valid.json"});
		const duplicate = await brew._pGetBrewDocFromUrl({url: "homebrew/valid.json"});
		expect(installed.head.checksum).toBeTruthy();
		expect(duplicate.head.checksum).toBe(installed.head.checksum);
		expect(brew._getBrewDoc({json: book("OTHER")}).head.checksum).not.toBe(installed.head.checksum);
	});

	it("uses the freshly parsed public body once but keeps merge diagnostics off the raw book", async () => {
		await BrewDocContentMigrator.pInit();
		const brew = makeBrew();
		const parsed = book("PUBLIC");
		const {brew: local} = await brew._pLoadLocalBrewEntry("public.json", {books: {pBook: async () => parsed}});
		expect(local.body).toBe(parsed);
		const processed = await brew._pMergeBooks([local]);
		expect(processed.feat[0].__diagnostic.filename).toBe("public.json");
		expect(local.body).toEqual(book("PUBLIC"));
	});

	it("keeps stored and valid books, with one nonblocking, text-only report across both indexes", async () => {
		const brew = makeBrew();
		const url = "https://example.org/%3Cimg%20src=x%3E.json?key=private";
		imports.push(url);
		document.querySelector("input").focus();
		const brews = await brew.pGetBrew();
		await makeBrew("prerelease").pGetBrew();
		expect(brews).toEqual([persistedBrew, expect.objectContaining({body: book("VALID")})]);
		expect(document.activeElement).toBe(document.querySelector("input"));
		expect(document.querySelectorAll("[aria-label=\"Book loading\"]")).toHaveLength(1);
		expect(status()).toMatch(/3 books unavailable/i);
		expect(JqueryUtil.doToast).not.toHaveBeenCalled();
		expect(console.error).toHaveBeenCalledTimes(3);
		expect(console.error).toHaveBeenCalledWith(
			"Failed to load local homebrew from URL \"homebrew/missing.json\":",
			expect.objectContaining({message: "404 Not Found"}),
		);
		expect(DataUtil.loadRawJSON).toHaveBeenCalledWith(url, expect.objectContaining({isSilent: true}));
		const details = button("Details");
		expect(details.getAttribute("aria-expanded")).toBe("false");
		details.click();
		expect(details.getAttribute("aria-expanded")).toBe("true");
		expect([...notice().querySelectorAll("li")].map(it => it.textContent)).toEqual(["missing.json", "<img src=x>.json", "other.json"]);
		expect(notice().querySelector("img")).toBeNull();
		expect(notice().textContent).not.toContain("private");
		button("Dismiss").click();
		expect(notice()).toBeNull();
		expect(await brew.pGetBrew()).toBe(brews);
	});

	it("retries only failed files once, preserving index order, refreshing raw, processed and source caches without writing or reloading", async () => {
		imports = ["first.json", "valid.json", "last.json"];
		const brew = makeBrew();
		const initial = await brew.pGetBrew();
		const initialProcessed = await brew.pGetBrewProcessed();
		expect(initialProcessed.feat.map(it => it.source)).toEqual(["PERSISTED", "VALID"]);
		expect(brew.hasSourceJson("FIRST")).toBe(false);
		const iteration = brew.getCacheIteration();
		const snapshot = brew.getLocalBrewLoadStatus();
		expect(snapshot.processing).toBe("merged");
		expect(snapshot.failed.map(it => it.filename)).toEqual(["first.json", "last.json"]);
		expect(snapshot.failed[0]).not.toHaveProperty("sources");
		expect(snapshot.loaded[0].sources).toEqual(["VALID"]);
		snapshot.failed.pop();
		snapshot.loaded[0].sources.push("GHOST");
		expect(brew.getLocalBrewLoadStatus().loaded[0].sources).toEqual(["VALID"]);

		DataUtil.loadRawJSON.mockClear().mockImplementation(async url => url === "homebrew/first.json" ? book("FIRST") : {_meta: {sources: []}});
		const retry = button("Retry");
		retry.click();
		expect(retry.disabled).toBe(true);
		expect(brew.getLocalBrewLoadStatus().isRetrying).toBe(true);
		const partial = await brew.pRetryLocalBrew();
		expect(partial.processing).toBe("pending");
		expect(DataUtil.loadRawJSON.mock.calls).toEqual(["first", "last"].map(name => [`homebrew/${name}.json`, {isBustCache: true, isSilent: true}]));
		expect(partial.failed.map(it => it.filename)).toEqual(["last.json"]);
		expect(partial.loaded.map(it => it.sources)).toEqual([["FIRST"], ["VALID"]]);
		expect(partial.loaded.filter(it => it.isRecovered).map(it => it.filename)).toEqual(["first.json"]);
		expect(status()).toMatch(/1 book (still )?unavailable/i);
		expect(notice().querySelectorAll("li")).toHaveLength(1);
		expect(retry.disabled).toBe(false);
		expect((await brew.pGetBrew())[2]).toBe(initial[1]);
		expect(brew.hasSourceJson("FIRST")).toBe(true);
		expect(brew.getBrewProcessedFromCache("feat").map(it => it.source)).toEqual(["PERSISTED", "VALID"]);
		expect((await brew.pGetBrewProcessed()).feat.map(it => it.source)).toEqual(["PERSISTED", "FIRST", "VALID"]);
		expect(brew.getCacheIteration()).toBeGreaterThan(iteration);

		DataUtil.loadRawJSON.mockClear().mockResolvedValue(book("LAST"));
		retry.click();
		const complete = await brew.pRetryLocalBrew();
		expect(complete.failed).toEqual([]);
		expect(DataUtil.loadRawJSON.mock.calls).toEqual([["homebrew/last.json", {isBustCache: true, isSilent: true}]]);
		expect(status()).toMatch(/save.*before refreshing/i);
		expect(retry.classList.contains("ve-hidden")).toBe(true);
		expect(brew.hasSourceJson("LAST")).toBe(true);
		expect(brew.getBrewProcessedFromCache("feat").map(it => it.source)).toEqual(["PERSISTED", "FIRST", "VALID"]);
		expect((await brew.pGetBrewProcessed()).feat.map(it => it.source)).toEqual(["PERSISTED", "FIRST", "VALID", "LAST"]);
		expect(brew.getLocalBrewLoadStatus().processing).toBe("merged");
		expect(initialProcessed.feat.map(it => it.source)).toEqual(["PERSISTED", "VALID"]);
		expect(brew._storage.pSet).not.toHaveBeenCalled();
		expect(brew._storage.syncSet).not.toHaveBeenCalled();
		expect(brew.isReloadRequired()).toBe(false);
		expect(document.querySelector("input").value).toBe("unsaved edit");
	});

	it("distinguishes a successful download from a failed merge and keeps the previous processed books", async () => {
		const brew = makeBrew();
		const previous = await brew.pGetBrewProcessed();
		DataUtil.loadRawJSON.mockResolvedValue(book("UNMERGED"));
		expect((await brew.pRetryLocalBrew()).failed).toEqual([]);
		const error = new Error("Unresolved book dependency");
		jest.spyOn(DataUtil, "pDoMetaMerge").mockRejectedValueOnce(error);
		const defer = jest.spyOn(globalThis, "setTimeout").mockImplementation(() => 0);
		expect(await brew.pGetBrewProcessed()).toBe(previous);
		expect(defer.mock.calls[0][0]).toThrow(error);
		expect(brew.getLocalBrewLoadStatus().processing).toBe("failed");
		expect(status()).toMatch(/couldn't combine/i);
		expect(brew.getBrewProcessedFromCache("feat").map(it => it.source)).toEqual(["PERSISTED", "VALID"]);
	});

	it("reports an unavailable indirect parent and offers retry even with every indexed file loaded", async () => {
		const original = {BrewUtil2: globalThis.BrewUtil2, PrereleaseUtil: globalThis.PrereleaseUtil};
		const prerelease = globalThis.PrereleaseUtil = new PrereleaseUtil_();
		const brew = globalThis.BrewUtil2 = new BrewUtil2_({parent: prerelease});
		const child = {
			_meta: {sources: [{json: "CHILD"}], dependencies: {class: ["PARENT"]}},
			class: [{name: "Explorer", source: "CHILD", _copy: {name: "Scout", source: "PARENT"}}],
		};
		for (const util of [prerelease, brew]) {
			util._pGetBrewRaw = async () => [];
			util.pGetCustomUrl = async () => null;
		}
		DataUtil.loadRawJSON.mockResolvedValue(child);
		let online = false;
		DataUtil.loadJSON.mockImplementation(async url => {
			if (url === "homebrew/index.json") return {toImport: ["child.json"]};
			if (url === "prerelease/index.json") return {toImport: []};
			if (url === `${VeCt.URL_ROOT_BREW}_generated/index-sources.json`) return {PARENT: "class/parent.json"};
			if (url === `${VeCt.URL_ROOT_BREW}class/parent.json`) {
				if (!online) throw new Error("Parent offline");
				return {class: [{name: "Scout", source: "PARENT", hd: {number: 1, faces: 10}}]};
			}
			return {};
		});
		try {
			jest.spyOn(globalThis, "setTimeout").mockImplementation(() => 0);
			await prerelease.pGetBrewProcessed();
			await brew.pGetBrewProcessed();
			expect(DataUtil.loadJSON.mock.calls.map(([url]) => url).filter(url => url.startsWith("https:"))).toEqual([
				`${VeCt.URL_ROOT_PRERELEASE}_generated/index-sources.json`,
				`${VeCt.URL_ROOT_BREW}_generated/index-sources.json`,
				`${VeCt.URL_ROOT_BREW}class/parent.json`,
			]);
			expect(brew.getLocalBrewLoadStatus()).toMatchObject({loaded: [{sources: ["CHILD"]}], failed: [], processing: "failed"});
			expect(notice()).not.toBeNull();
			expect(button("Retry").classList.contains("ve-hidden")).toBe(false);
			online = true;
			await brew.pRetryLocalBrew();
			expect(brew.getLocalBrewLoadStatus().processing).toBe("merged");
			expect(brew.getBrewProcessedFromCache("class")).toMatchObject([{name: "Explorer", hd: {faces: 10}}]);
			expect(child.class[0]._copy).toEqual({name: "Scout", source: "PARENT"});
		} finally {
			Object.assign(globalThis, original);
		}
	});

	describe("public book inputs", () => {
		it("times out a cold file without cancelling a second indexed book", async () => {
			await BrewDocContentMigrator.pInit();
			const prerelease = new PrereleaseUtil_();
			const brew = new BrewUtil2_({parent: prerelease});
			for (const util of [prerelease, brew]) {
				util._pGetBrewRaw = async () => [];
				util.pGetCustomUrl = async () => null;
			}
			const urls = ["slow", "valid"].map(name => `${VeCt.URL_ROOT_BREW}class/${name}.json`);
			DataUtil.loadRawJSON.mockImplementation(async url => ({toImport: url === "homebrew/index.json" ? urls : []}));
			const originalFetch = globalThis.fetch;
			const requests = [];
			let started;
			const ready = new Promise(resolve => started = resolve);
			globalThis.fetch = jest.fn((url, {signal}) => new Promise((resolve, reject) => {
				signal.addEventListener("abort", () => reject(signal.reason));
				requests.push({signal, resolve});
				if (requests.length === 2) started();
			}));
			try {
				const timers = jest.spyOn(globalThis, "setTimeout");
				brew.enablePublicBookCache();
				const pending = brew._publicBooks.pPrepare();
				await ready;
				timers.mock.calls.find(([, ms]) => ms === 15000)[0]();
				expect(requests.map(it => it.signal.aborted)).toEqual([true, false]);
				requests[1].resolve({ok: true, headers: new Map(), text: async () => JSON.stringify(book("VALID"))});
				await pending;
				expect((await brew.pGetBrewProcessed()).feat).toMatchObject([{source: "VALID"}]);
				expect(brew.getLocalBrewLoadStatus().failed).toEqual([{url: urls[0], filename: "slow.json"}]);
			} finally {
				globalThis.fetch = originalFetch;
			}
		});

		it("admits only configured public repositories, not custom locations, traversal or credentials", () => {
			const url = `${VeCt.URL_ROOT_BREW}class/rules.json`;
			expect(isPublicBookUrl(url)).toBe(true);
			expect(isPublicBookUrl(`${VeCt.URL_ROOT_PRERELEASE}_generated/index-sources.json`)).toBe(true);
			for (const other of [
				"homebrew/user.json", url.replace("TheGiddyLimit", "custom"),
				url.replace("https://", "https://user@"), url.replace("class/", "%2E%2e/"),
				url.replace("https:", "http:"), `${url}?key=example`, `${url}#fragment`,
			]) expect(isPublicBookUrl(other)).toBe(false);
		});

		it("keeps the global copy index out of a new book set, including failed merges", async () => {
			const parent = {name: "Origin", source: "Origin"};
			const child = {name: "Branch", source: "Branch", _copy: parent};
			const input = {_meta: {dependencies: {class: ["Origin"]}}, class: [child]};
			const old = DataUtil.class._mergeCache;
			const hash = UrlUtil.URL_TO_HASH_BUILDER.class(parent);
			DataUtil.class._mergeCache = {[hash]: {...parent, hd: {faces: 4}}};
			const id = "test-book-candidate";
			const load = jest.spyOn(DataUtil, "loadJSON").mockResolvedValue({});
			try {
				const context = {copyCaches: new Map(), pLoadSource: async () => ({class: [{...parent, hd: {faces: 8}}]})};
				const merged = await DataUtil.pDoMetaMerge(id, MiscUtil.copyFast(input), {brewContext: context});
				expect(merged.class[0].hd.faces).toBe(8);
				await expect(DataUtil.pDoMetaMerge(id, MiscUtil.copyFast(input), {
					brewContext: {copyCaches: new Map(), pLoadSource: async () => { throw new Error("Offline"); }},
				})).rejects.toThrow("Offline");
				expect(DataUtil._merging[id]).toBeUndefined();
				expect(DataUtil._merged[id]).toBeUndefined();
				expect(DataUtil.class._mergeCache[hash].hd.faces).toBe(4);
			} finally {
				DataUtil.class._mergeCache = old;
				load.mockRestore();
			}
		});

		it("reports the failed decorative face by its own id, not its index among failures", async () => {
			const reason = new Error("Font offline");
			const fonts = jest.replaceProperty(FontManager, "_FONTS", {a: {fontId: "First"}, b: {fontId: "Missing"}});
			const load = jest.spyOn(FontManager, "_pLoadFont").mockResolvedValueOnce().mockRejectedValueOnce(reason);
			const original = document.fonts;
			try {
				document.fonts = {ready: Promise.resolve()};
				expect((await FontManager.pFinalizeLazy()).errors).toEqual([{message: "Font \"Missing\" failed to load!", reason}]);
			} finally {
				document.fonts = original;
				load.mockRestore();
				fonts.restore();
			}
		});
	});

	it("does not write back stale stored books or reopen a dismissed notice after a slow retry", async () => {
		const brew = makeBrew();
		let stored = [persistedBrew];
		brew._pGetBrewRaw = async () => stored;
		brew._storage.pSet.mockImplementation(async (key, val) => { stored = val; });
		await brew.pGetBrew();
		let resolveDownload;
		DataUtil.loadRawJSON.mockImplementation(() => new Promise(resolve => { resolveDownload = resolve; }));
		const pending = brew.pRetryLocalBrew();
		button("Dismiss").click();
		const edited = {...persistedBrew, body: book("EDITED")};
		await brew.pSetBrew([edited]);
		resolveDownload(book("RECOVERED"));
		await pending;
		expect(notice()).toBeNull();
		expect(brew._storage.pSet).toHaveBeenCalledTimes(1);
		expect((await brew.pGetBrew()).map(it => it.body._meta.sources[0].json)).toEqual(["EDITED", "VALID", "RECOVERED"]);
		expect(brew.isReloadRequired()).toBe(true);
	});

	it("keeps an unsuccessful retry actionable without discarding the current cache", async () => {
		const brew = makeBrew();
		const processed = await brew.pGetBrewProcessed();
		button("Retry").click();
		await brew.pRetryLocalBrew();
		expect(status()).toMatch(/1 book still unavailable/i);
		expect(button("Retry").disabled).toBe(false);
		expect(await brew.pGetBrewProcessed()).toBe(processed);
	});

	it("stays quiet when all files load", async () => {
		imports = ["valid.json"];
		const brew = makeBrew();
		await brew.pGetBrew();
		expect(brew.getLocalBrewLoadStatus().failed).toEqual([]);
		expect(notice()).toBeNull();
		expect(JqueryUtil.doToast).not.toHaveBeenCalled();
	});

	it.each(["IS_DEPLOYED", "IS_VTT"])("does not access the local index or assert availability under %s", async flag => {
		const previous = globalThis[flag];
		globalThis[flag] = true;
		try {
			const brew = makeBrew();
			expect(await brew.pGetBrew()).toEqual([persistedBrew]);
			expect(await brew.pRetryLocalBrew()).toBeNull();
			expect(brew.getLocalBrewLoadStatus()).toBeNull();
			expect(DataUtil.loadJSON).not.toHaveBeenCalled();
			expect(DataUtil.loadRawJSON).not.toHaveBeenCalled();
			expect(notice()).toBeNull();
		} finally {
			globalThis[flag] = previous;
		}
	});
});
