import {expect, type BrowserContext} from "@playwright/test";
import {CharacterFirstVisitPage} from "./CharacterFirstVisitPage";

const root = "https://raw.githubusercontent.com/TheGiddyLimit/";
const direct = `${root}homebrew/refs/heads/master/class/explorer.json`;
const independent = `${root}homebrew/refs/heads/master/class/sailor.json`;
const parent = `${root}homebrew/master/class/guide.json`;
const newParent = `${root}homebrew/master/class/revised.json`;
const ancestor = `${root}homebrew/master/class/origin.json`;
const sourceIndex = "_generated/index-sources.json";
const cls = {name: "Explorer", source: "ROAD"};
const base = {name: "Guide", source: "MAP"};
const feature = {name: "Trail Signs", source: "ROAD", className: cls.name, classSource: cls.source, level: 1};
const copy = {name: "Markings", source: base.source, className: base.name, classSource: base.source, level: 1};
const sources = (json: string) => [{json, full: `Test ${json}`, abbreviation: json}];

export const explorer = {id: "explorer", name: "Ash", classes: [{...cls, level: 1}], levelHistory: [{level: 1, class: cls}], future: "private note"};
const fighter = {id: "fighter", name: "Bram", classes: [{name: "Fighter", level: 1, source: "PHB"}]};
const sailor = {id: "sailor", name: "Rowan", classes: [{name: "Sailor", level: 1, source: "SEA"}]};

export class PublicBookRoutes {
	mode: "offline" | "index" | "parent" | "direct" | "wrong" | "duplicate" | "moved" | "badCatalog" | "badCopy" | "badIndex" | "noStore" | "online" = "online";
	rule = "Follow the red trail.";
	requests: string[] = [];
	imports = [direct];
	waitForParent?: Promise<void>;

	addSailor () { this.imports.unshift(independent); }

	async install (context: BrowserContext) {
		await context.route("**/homebrew/index.json*", route => this.mode === "index" ? route.abort() : route.fulfill({json: {toImport: this.imports}}));
		await context.route("https://**/*", async route => {
			const url = route.request().url();
			if (!url.startsWith(root)) return route.abort();
			this.requests.push(url);
			if (this.mode === "offline") return route.abort();
			if (url === independent) return route.fulfill({json: {
				_meta: {sources: sources("SEA")},
				class: [{name: "Sailor", source: "SEA", hd: {number: 1, faces: 10}, classFeatures: []}],
			}});
			if (url === direct) return this.mode === "direct" ? route.abort() : route.fulfill({headers: {"Cache-Control": this.mode === "noStore" ? "no-store" : "public"}, json: {
				_meta: {sources: sources(cls.source), dependencies: {class: [base.source], classFeature: [base.source]}},
				class: [{...cls, _copy: base}],
				classFeature: [{...feature, _copy: this.mode === "badCopy" ? {...copy, name: "Unknown"} : copy}, ...(this.mode === "duplicate" ? [{...feature, entries: ["Conflicting rule."]}] : [])],
				...(this.mode === "badCatalog" ? {combatMethod: {length: 1}, blocklist: [{hash: "rejected", category: "class", source: "ROAD"}]} : {}),
			}});
			if (url === `${root}unearthed-arcana/master/${sourceIndex}`) return route.fulfill({json: {}});
			if (this.mode === "badIndex" && url === `${root}homebrew/master/${sourceIndex}`) return route.fulfill({body: "{", contentType: "application/json"});
			const moved = this.mode === "moved";
			if (url === `${root}homebrew/master/${sourceIndex}`) return route.fulfill({json: moved ? {map: "class/revised.json", ORIGIN: "class/origin.json"} : {map: "class/guide.json"}});
			const origin = {...copy, name: "First Signs", classSource: "ORIGIN", source: "ORIGIN"};
			if (url === ancestor) return route.fulfill({json: {
				_meta: {sources: sources("ORIGIN")},
				classFeature: [{...origin, entries: [this.rule]}],
			}});
			if (url === (moved ? newParent : parent)) {
				const rule = this.rule;
				await this.waitForParent;
				return this.mode === "parent" ? route.abort() : route.fulfill({json: {
					_meta: {sources: sources(this.mode === "wrong" ? "OTHER" : base.source), ...(moved ? {dependencies: {classFeature: ["ORIGIN"]}} : {})},
					class: [{...base, hd: {number: 1, faces: 8}, classFeatures: ["Trail Signs|Explorer|ROAD|1"]}],
					classFeature: [{...copy, ...(moved ? {_copy: origin} : {entries: [rule]})}],
				}});
			}
			return route.abort();
		});
	}
}

export class CharacterBooksPage extends CharacterFirstVisitPage {
	async seed () {
		await this.page.evaluate(async rows => {
			const storage = Reflect.get(globalThis, "StorageUtil") as {pSet(key: string, data: unknown): Promise<void>};
			await storage.pSet("charsheet-characters", rows);
		}, [explorer, fighter, sailor]);
	}

	async records () {
		return this.page.evaluate(async () => {
			const {PublicBookStore} = await import(new URL("./js/utils-brew/utils-brew-public-cache.js", location.href).href);
			const {current, bodies} = await new PublicBookStore().pRead();
			const exclude = Reflect.get(globalThis, "ExcludeUtil") as {getList(): {hash: string}[]};
			return {
				active: current.active?.entries.length || 0,
				staged: current.staged?.entries.length || 0,
				files: bodies.size,
				size: [...bodies.values()].reduce((sum: number, text: string) => sum + new TextEncoder().encode(text).length, 0),
				bytes: JSON.stringify([current, ...bodies.values()]),
				blocklisted: exclude.getList().some(it => it.hash === "rejected"),
			};
		});
	}

	async restrictStorage () {
		await this.page.addInitScript(() => {
			navigator.storage.estimate = async () => ({usage: 2048, quota: 4096});
		});
	}

	async interruptNextUpdate () {
		await this.page.addInitScript(() => {
			const put = IDBObjectStore.prototype.put;
			IDBObjectStore.prototype.put = function (value, key) {
				const request = put.call(this, value, key);
				if (this.name === "sets" && key === "current" && value.staged) {
					IDBObjectStore.prototype.put = put;
					this.transaction.abort();
				}
				return request;
			};
		});
	}

	async corruptStagedParent () {
		await this.page.evaluate(async parent => {
			const {PublicBookStore} = await import(new URL("./js/utils-brew/utils-brew-public-cache.js", location.href).href);
			const store = new PublicBookStore();
			const {current, bodies} = await store.pRead();
			const hash = current.staged.entries.find((entry: {url: string}) => entry.url === parent).hash;
			const book = JSON.parse(bodies.get(hash));
			book.classFeature[0].entries = ["Altered after staging."];
			await store.pWrite({...current, bodies: new Map([[hash, JSON.stringify(book)]])});
		}, parent);
	}

	async installPersonalBook () {
		await this.page.evaluate(async ({base, copy}) => {
			const brew = Reflect.get(globalThis, "BrewUtil2") as {pSetBrew(books: object[]): Promise<void>};
			await brew.pSetBrew([{
				head: {filename: "private.json", docIdLocal: "private id"},
				body: {
					_meta: {sources: [{json: base.source, full: "Private book", abbreviation: "PR"}]},
					class: [{...base, hd: {number: 1, faces: 8}, classFeatures: ["Trail Signs|Explorer|ROAD|1"]}],
					classFeature: [{...copy, entries: ["Personal edit"]}],
				},
			}]);
		}, {base, copy});
	}

	async dump () {
		return this.page.evaluate(async () => {
			const storage = Reflect.get(globalThis, "StorageUtil") as {pGetDump(): Promise<unknown>};
			return JSON.stringify(await storage.pGetDump());
		});
	}

	async status () {
		return this.page.evaluate(() => {
			const util = Reflect.get(globalThis, "BrewUtil2") as {
				getLocalBrewLoadStatus(): {processing: string; failed: unknown[]};
				getPublicBookCacheStatus(): {source: string; phase: string; files: number; bytes: number; revision: number; reason: string | null};
			};
			const {processing, failed} = util.getLocalBrewLoadStatus();
			return {...util.getPublicBookCacheStatus(), processing, missing: failed.length, worker: !!navigator.serviceWorker?.controller};
		});
	}

	async expectCatalog (rule: string) {
		await expect(this.selector).toHaveValue(explorer.id);
		await expect(this.name).toHaveValue(explorer.name);
		expect(await this.page.evaluate(() => {
			type Feature = {name: string; entries: string[]};
			const sheet = Reflect.get(globalThis, "charSheet") as {
				_classes: {name: string; hd: {faces: number}}[];
				_classFeatures: Feature[];
				_state: {getFeatures(): Feature[]};
			};
			return {
				die: sheet._classes.find(it => it.name === "Explorer")?.hd.faces,
				entries: sheet._classFeatures.find(it => it.name === "Trail Signs")?.entries,
				granted: sheet._state.getFeatures().some(it => it.name === "Trail Signs"),
			};
		})).toEqual({die: 8, entries: [rule], granted: true});
	}

	async clearCache () {
		await this.openSettings();
		await expect(this.settings).toContainText(/Saved public books: [\d.]+ .*B/);
		await this.settings.getByRole("button", {name: "Clear public book cache"}).click();
		await expect(this.settings.getByRole("status").filter({hasText: "Public books cleared"})).toBeVisible();
	}

	async expectMissingParent () {
		await this.books.getByRole("button", {name: "Details"}).click();
		await expect(this.books).toContainText("Required source: MAP");
		await expect(this.books).toContainText("guide.json");
	}
}
