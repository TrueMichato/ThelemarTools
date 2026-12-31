// Release check against real old/ and new/ static trees. See docs/partytracker/01-overview.md.
// Playwright routing and the normal E2E server both disable the HTTP cache this test needs.
import assert from "node:assert/strict";
import {once} from "node:events";
import {existsSync, readFileSync} from "node:fs";
import {after, before, test} from "node:test";
import httpServer from "http-server";
import {chromium, expect} from "@playwright/test";

const root = process.argv[2];
assert.ok(root, "Pass the directory containing old/ and new/ static releases");
const oldEncounter = readFileSync(`${root}/old/encounterworkspace.html`, "utf8");
const oldMap = oldEncounter.match(/<script type="importmap">([\s\S]*?)<\/script>/);
const oldImports = oldMap ? JSON.parse(oldMap[1]).imports : {};
const cleric = JSON.parse(readFileSync("test/jest/charactersheet/fixtures/lorian-tempest-cleric.json", "utf8"));
let release;
const server = httpServer.createServer({
	root,
	cache: 600,
	before: [(req, res) => {
		// HTTP-only contexts block registration. The worker test installs the actual build separately.
		if (req.url === "/ThelemarTools/sw-injector.js" && req.headers["sec-fetch-dest"] === "script") {
			res.writeHead(200, {"Content-Type": "text/javascript"});
			res.end();
			return;
		}
		// Keep optional book downloads out of the asset-cache test without disabling Chromium caching.
		if (req.url === "/ThelemarTools/homebrew/index.json") {
			res.writeHead(200, {"Content-Type": "application/json"});
			res.end(JSON.stringify({toImport: []}));
			return;
		}
		const tree = req.url === "/ThelemarTools/encounterworkspace.html?legacy-shell" ? "old" : release;
		req.url = req.url.replace(/^\/ThelemarTools\//, `/${tree}/`);
		res.emit("next");
	}],
});
let browser, base;
before(async () => {
	server.listen(0, "127.0.0.1");
	await once(server.server, "listening");
	base = `http://127.0.0.1:${server.server.address().port}/ThelemarTools/`;
	browser = await chromium.launch({args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"]});
});
after(async () => {
	await browser?.close();
	server.close();
});

test("warm upgrade: home shortcuts and startup after a visit to the site root", async t => {
	const page = await browser.newPage({viewport: {width: 390, height: 844}, serviceWorkers: "block"});
	t.after(() => page.close());
	release = "old";
	await page.goto(base);
	const errors = [];
	page.on("pageerror", err => errors.push(err.message));
	await page.addInitScript(() => window.addEventListener("toolsLoaded", () => { window.homeReady = true; }));
	release = "new";
	await page.goto(`${base}index.html`);
	assert.ok(await page.evaluate(() => performance.getEntriesByType("resource").some(r => r.name.endsWith("/js/parser.js") && !r.transferSize && r.decodedBodySize)));
	const heights = await page.locator(".home__tasks a").evaluateAll(links => links.map(link => link.getBoundingClientRect().height));
	assert.equal(heights.length, 4);
	assert.ok(heights.every(height => height >= 44), `Shortcut heights: ${heights}`);
	await page.waitForFunction(() => window.homeReady, null, {timeout: 10000});
	await checkFreshResources(page, [
		`${base}css/main.css`, `${base}js/navigation.js`, `${base}js/omnisearch.js`, `${base}js/omnisearch/omnisearch-utils-ui.js`,
	]);
	assert.deepEqual(errors, []);
});

for (const legacy of [false, true]) {
	test(`warm upgrade: older Encounter model with ${legacy ? "published" : "new"} HTML`, async t => {
		await checkEncounter(t, legacy);
	});
}

async function checkEncounter (t, legacy) {
	const page = await browser.newPage({serviceWorkers: "block"});
	t.after(() => page.close());
	release = "old";
	await page.goto(`${base}favicon.svg`);
	const model = `${base}js/encounterworkspace/cockpit/model.js`;
	const oldUrl = url => new URL(oldImports[`./${url.slice(base.length)}`] || url, base).href;
	const [primed] = await Promise.all([
		page.waitForResponse(oldUrl(model)),
		page.evaluate(async url => { await import(url); }, oldUrl(model)),
	]);
	assert.equal(primed.status(), 200);
	assert.match(primed.headers()["cache-control"], /max-age=600/);
	// New cockpit imports need the turn and save helpers even if the old model alone still works.
	const dependencies = legacy ? [] : ["encounterworkspace-state", "encounterworkspace-massroll", "encounterworkspace-party", "cockpit/cockpit", "cockpit/features/prep-add"]
		.map(name => `${base}js/encounterworkspace/${name}.js`);
	for (const url of dependencies) {
		const response = await page.evaluate(async url => {
			const res = await fetch(url);
			await res.arrayBuffer();
			return {status: res.status, cache: res.headers.get("cache-control")};
		}, oldUrl(url));
		assert.equal(response.status, 200);
		assert.match(response.cache, /max-age=600/);
	}
	const errors = [];
	page.on("pageerror", err => errors.push(err.message));
	release = "new";
	const [loaded] = await Promise.all([
		page.waitForResponse(r => r.url().split("?")[0] === model),
		page.goto(`${base}encounterworkspace.html${legacy ? "?legacy-shell" : ""}`),
	]);
	await loaded.finished();
	if (legacy) {
		await page.waitForFunction(url => performance.getEntriesByName(url).some(r => !r.transferSize && r.decodedBodySize), oldUrl(model), {timeout: 5000});
	}
	await page.waitForFunction(() => window.ewCockpit, null, {timeout: 15000}).catch(err => {
		assert.deepEqual(errors, []);
		throw err;
	});
	assert.equal(await page.locator("#ew-cockpit").isVisible(), true);
	assert.deepEqual(errors, []);
	if (!legacy) await checkFreshResources(page, [model, ...dependencies]);
}

function captureUpgradeResponses (page) {
	const responses = new Map();
	page.on("response", response => responses.set(response.url(), response));
	return responses;
}

async function checkFreshResources (page, files, responses) {
	const resources = await page.evaluate(() => performance.getEntriesByType("resource").map(r => [r.name, r.transferSize]));
	const revision = await page.evaluate(() => new URL(document.querySelector("script[src*='js/navigation.js?'], script[src*='js/itempack.js'], script[src*='js/utils.js?']").src).search);
	assert.ok(revision, "Expected versioned standalone scripts");
	for (const file of files) {
		const matches = resources.filter(([url]) => url.split("?")[0] === file);
		assert.deepEqual(matches.map(([url]) => url), [`${file}${revision}`], file);
		assert.ok(matches[0][1] > 0, `Expected fresh ${file}`);
		if (responses) {
			const response = responses.get(`${file}${revision}`);
			assert.ok(response?.ok(), `Missing response for ${file}`);
			assert.ok((await response.body()).equals(readFileSync(`${root}/new/${file.slice(base.length)}`)), `Wrong bytes for ${file}`);
		}
	}
}

test("warm upgrade: reference pages load one current search index and item projection", async t => {
	const page = await browser.newPage({serviceWorkers: "block"});
	t.after(() => page.close());
	const files = [
		"navigation.js", "utils.js", "omnidexer.js", "omnisearch.js", "omnisearch/omnisearch-backing.js", "omnisearch/omnisearch-utils-ui.js", "utils-brew/utils-brew-base.js",
		"itembuilder/itembuilder-core.js", "items.js", "listpage.js",
		"charactersheet/charactersheet-materials.js", "itembuilder/itembuilder-composition-rules.js",
	].map(name => `${base}js/${name}`);
	files.push(`${base}data/crafting.json`);
	release = "old";
	const primed = captureUpgradeResponses(page);
	await page.goto(`${base}items.html`);
	await expect(page.locator(".ve-itm__wrp-list--mundane a").first()).toBeVisible();
	for (const file of files) {
		const response = [...primed.values()].find(it => it.url().split("?")[0] === file);
		assert.ok(response?.ok(), `Missing initial ${file}`);
		assert.match(response.headers()["cache-control"], /max-age=600/);
	}
	await page.goto("about:blank");
	release = "new";
	const responses = captureUpgradeResponses(page);
	await page.goto(`${base}items.html?upgrade`);
	await expect(page.locator(".ve-itm__wrp-list--mundane a").first()).toBeVisible();
	await checkFreshResources(page, files, responses);
	await checkFreshResources(page, [`${base}css/main.css`]);
	await page.locator("#lst__search").pressSequentially("longsword");
	await expect(page.locator(".ve-itm__wrp-list--mundane a[href*='longsword']").first()).toBeVisible();
});

test("warm upgrade: a local rule book refreshes without changing its installed identity", async t => {
	const page = await browser.newPage({serviceWorkers: "block"});
	t.after(() => page.close());
	const file = "homebrew/TravelersGuidetoThelemar.json";
	release = "old";
	await page.goto(`${base}favicon.svg`);
	if (existsSync(`${root}/old/${file}`)) {
		const original = await page.evaluate(async url => {
			const response = await fetch(url);
			await response.arrayBuffer();
			return response.headers.get("cache-control");
		}, `${base}${file}`);
		assert.match(original, /max-age=600/);
	}
	release = "new";
	const responses = captureUpgradeResponses(page);
	await page.goto(`${base}charactersheet.html?book-upgrade`);
	await page.waitForFunction(() => !!window.charSheet);
	const identity = await page.evaluate(async file => {
		const entry = await BrewUtil2._pLoadLocalBrewEntry(file);
		return [entry.url, entry.filename, entry.brew?.head.url];
	}, file);
	assert.deepEqual(identity, [file, "TravelersGuidetoThelemar.json", file]);
	await checkFreshResources(page, [`${base}${file}`], responses);
});

test("warm upgrade: the Sheet opens with matching state, Play and export modules", async t => {
	const page = await browser.newPage({viewport: {width: 390, height: 844}, serviceWorkers: "block"});
	t.after(() => page.close());
	const sheet = `${base}charactersheet.html`;
	const files = [
		"charactersheet", "charactersheet-state", "charactersheet-class-utils", "charactersheet-combat", "charactersheet-playmode",
		"charactersheet-export", "charactersheet-mobile", "charactersheet-respec", "charactersheet-respec-engine",
		"charactersheet-spells", "charactersheet-inventory", "charactersheet-upgrades", "charactersheet-rest",
		"charactersheet-features", "charactersheet-customabilities", "charactersheet-spell-materials", "charactersheet-rollhistory",
		"charactersheet-materials", "charactersheet-levelup", "charactersheet-quickbuild", "charactersheet-progression",
		"charactersheet-builder", "charactersheet-spawn-drivers", "charactersheet-spawn-prompts", "charactersheet-filter-picker-helpers",
	]
		.map(name => `${base}js/charactersheet/${name}.js`);
	release = "old";
	await Promise.all([
		...files.map(async file => {
			const response = await page.waitForResponse(r => r.url().split("?")[0] === file);
			assert.equal(response.status(), 200);
			assert.equal(await response.finished(), null);
		}),
		page.goto(sheet),
	]);
	await page.goto("about:blank");
	release = "new";
	const responses = captureUpgradeResponses(page);
	await page.goto(`${sheet}?upgrade`);
	await page.getByRole("button", {name: "Start with a blank sheet"}).click();
	await expect(page.locator("#charsheet-ipt-name")).toBeFocused();
	assert.equal(await page.evaluate(() => typeof BrewUtil2.getPublicBookCacheStatus), "function", "Expected the public book cache API after upgrade");
	await checkFreshResources(page, [
		...files, `${base}css/charactersheet.css`, `${base}css/charactersheet-mobile.css`,
		`${base}data/generated/gendata-item-materials.json`,
		`${base}js/charactersheet/charactersheet-d20.js`, `${base}js/shared/check-explanation.js`,
		`${base}js/charactersheet/charactersheet-control.js`, `${base}js/shared/record-control.js`,
		`${base}js/charactersheet/charactersheet-simulacrum.js`, `${base}js/charactersheet/charactersheet-simulacrum-cast.js`,
		`${base}js/charactersheet/charactersheet-progression-review.js`,
		`${base}js/utils-brew/utils-brew-base.js`, `${base}js/utils-brew/utils-brew-public-cache.js`,
		`${base}js/utils-brew/utils-brew-ui-local.js`, `${base}js/utils-font.js`,
		`${base}js/render.js`, `${base}js/utils-dataloader.js`, `${base}js/utils-dataloader/utils-dataloader-dataloader.js`,
		`${base}js/itembuilder/itembuilder-composition-rules.js`, `${base}js/itembuilder/itembuilder-upgrade-rules.js`,
	], responses);
	assert.equal(await page.evaluate(() => typeof window.charSheet.pCommitCharacterCandidate), "function");
	assert.equal(await page.evaluate(() => performance.getEntriesByType("resource").some(r => r.name.includes("/data/crafting.json"))), false);
	assert.ok(await page.evaluate(async () => (await window.charSheet.pGetCraftingCatalog())?.recipes.length));
	await checkFreshResources(page, [`${base}data/crafting.json`]);
});

test("warm upgrade: bundled crafting links use the new catalog, renderer and hover loader", async t => {
	const page = await browser.newPage({serviceWorkers: "block"});
	t.after(() => page.close());
	release = "old";
	await page.goto(`${base}favicon.svg`);
	const files = ["js/render.js", "js/crafting.js", "js/render-crafting.js", "js/utils-dataloader.js", "js/utils-dataloader/utils-dataloader-dataloader.js", "data/crafting.json"];
	for (const file of files) {
		if (!existsSync(`${root}/old/${file}`)) continue;
		const response = await page.evaluate(async url => {
			const res = await fetch(url);
			await res.arrayBuffer();
			return res.status;
		}, `${base}${file}`);
		assert.equal(response, 200);
	}
	release = "new";
	await page.goto(`${base}crafting.html#aarakocra%20feathers_comcraf`);
	const name = "Crafting Material Descriptions";
	const link = page.locator(`#pagecontent a[data-vet-page="crafting.html"][data-vet-source="COMCRAF"]`).filter({hasText: name}).first();
	await expect(link).toBeVisible();
	assert.equal(await link.evaluate(async el => {
		const {vetPage, vetSource, vetHash} = el.dataset;
		const entity = await DataLoader.pCacheAndGet(vetPage, vetSource, vetHash, {isRequired: true});
		return `${entity.__prop}:${entity.name}|${entity.source}`;
	}), `craftingRule:${name}|COMCRAF`);
	await link.click();
	await expect(page.locator("#pagecontent .ve-stats__h-name")).toHaveText(name);
	await checkFreshResources(page, files.map(file => `${base}${file}`));
});

test("warm upgrade: opening an item file loads the matching editor and lazy converter", async t => {
	const page = await browser.newPage({serviceWorkers: "block"});
	t.after(() => page.close());
	const editor = `${base}itempack.html`;
	if (existsSync(`${root}/old/itempack.html`)) {
		release = "old";
		await page.goto(editor);
		await expect(page.locator("#workspace")).toBeEnabled();
		await page.evaluate(async () => { await import("./js/itempack/itempack-engine.js"); });
		await page.goto("about:blank");
	} else t.diagnostic("The previous release predates Item Pack Workspace; testing a first visit.");
	release = "new";
	const responses = captureUpgradeResponses(page);
	await page.goto(`${editor}?upgrade`);
	await expect(page.locator("#workspace")).toBeEnabled();
	assert.equal(await page.evaluate(() => performance.getEntriesByType("resource").some(r => r.name.includes("itempack-engine.js"))), false);
	await page.locator("#file").setInputFiles("packages/thelemar-content/examples/road-token.json");
	await expect(page.locator("#record")).toContainText("Road Token|DemoSample");
	await expect(page.locator("#result")).toContainText(/unverified/i);
	await page.locator("#inspect").click();
	await page.locator("#book-file").setInputFiles("homebrew/TravelersGuidetoThelemar.json");
	await page.locator("#book-spells").setInputFiles(["phb", "xphb", "ai", "xge", "tce", "llk"].map(id => `data/spells/spells-${id}.json`));
	const classes = Object.values(JSON.parse(readFileSync("data/class/index.json", "utf8")));
	await page.locator("#book-subclasses").setInputFiles(classes.map(file => `data/class/${file}`));
	await page.locator("#run-inspection").click();
	await expect(page.locator("#book-report")).toContainText("Whole-book schema: unverified");
	await expect(page.locator("#book-report")).toContainText("24 direct spell parents matched");
	await expect(page.locator("#book-report")).toContainText("137 direct subclass parents matched. 30 to review.");
	await page.getByRole("searchbox", {name: "Search findings"}).fill("Goodberry");
	await expect(page.locator("#book-report")).toContainText("1 unique record");
	await expect(page.locator("#record")).toContainText("Road Token|DemoSample");
	await checkFreshResources(page, [
		"css/itempack.css", "js/itempack.js", "js/itembuilder/itembuilder-identity.js",
		"js/itembuilder/itembuilder-composition-rules.js", "js/itembuilder/itembuilder-upgrade-rules.js", "js/itempack/itempack-composition.js",
		"js/itempack/itempack-editor.js", "js/itempack/itempack-preview.js", "js/itempack/itempack-inspection.js", "js/itempack/itempack-engine.js",
	].map(file => `${base}${file}`), responses);
});

if (process.argv.includes("--worker")) {
	test("offline: the installed worker serves only its matching standalone revision", {timeout: 120000}, async t => {
		release = "new";
		const page = await browser.newPage();
		t.after(() => page.close());
		await page.goto(`${base}favicon.svg`);
		await page.evaluate(async () => {
			const registration = await navigator.serviceWorker.register("./sw.js");
			const worker = registration.installing;
			if (worker) {
				await new Promise((resolve, reject) => worker.addEventListener("statechange", () => {
					if (worker.state === "redundant") reject(new Error("Service worker installation failed"));
					if (worker.state === "activated") resolve();
				}));
			}
			await navigator.serviceWorker.ready;
		});
		await page.reload();
		assert.ok(await page.evaluate(() => !!navigator.serviceWorker.controller));
		await page.context().setOffline(true);
		const pages = ["index", "charactersheet", "partytracker", "journeytracker", "encounterworkspace", "dmscreen", "itempack", "crafting", "items", "spells"];
		const assets = new Set([`${base}js/navigation.js`]);
		let revision;
		for (const name of pages) {
			const html = readFileSync(`${root}/new/${name}.html`, "utf8");
			const imports = JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]).imports;
			const query = new URL(Object.values(imports)[0], base).search;
			assert.ok(query);
			revision ??= query;
			for (const url of [...Object.values(imports), ...Array.from(html.matchAll(/(?:src|href)="((?:js|css)\/[^"]+\?tracker-[^"]+)"/g), m => m[1])]) {
				const asset = new URL(url, base);
				assert.equal(asset.search, revision, `${name}: ${url}`);
				assets.add(asset.href);
			}
		}
		assets.add(`${base}data/crafting.json${revision}`);
		assets.add(`${base}data/generated/gendata-item-materials.json${revision}`);
		assets.add(`${base}homebrew/TravelersGuidetoThelemar.json${revision}`);
		const differentRevision = ["js/navigation.js", "data/crafting.json", "data/generated/gendata-item-materials.json", "homebrew/TravelersGuidetoThelemar.json"].map(file => `${base}${file}?tracker-999999`);
		const misses = await page.evaluate(async urls => {
			const results = await Promise.allSettled(urls.map(async url => (await fetch(url, {cache: "no-store"})).ok));
			return urls.filter((url, i) => results[i].status !== "fulfilled" || !results[i].value);
		}, [...assets, ...differentRevision]);
		assert.deepEqual(misses, differentRevision);
	});
}

async function prime (page, from) {
	release = "old";
	const files = ["navigation.js", "utils.js", "partytracker/partytracker-roster.js", "partytracker/partytracker-engine.js"];
	if (from === "dmscreen" || from === "partytracker") files.push("dmscreen/partytracker/dmscreen-partytracker-serial.js");
	await Promise.all([
		...files.map(async file => {
			const res = await page.waitForResponse(r => r.url().split("?")[0] === `${base}js/${file}`);
			assert.equal(res.status(), 200);
			assert.match(res.headers()["cache-control"], /max-age=600/);
			assert.ok(res.headers().etag);
			assert.equal(await res.finished(), null);
		}),
		page.goto(`${base}${from}.html`),
	]);
	if (from === "partytracker") {
		await page.evaluate(async () => {
			const {store, ready} = await import("./js/partytracker.js");
			await ready;
			// A previous calculated import can leave the Sheet model in the HTTP cache.
			await import("./js/charactersheet/charactersheet-state.js");
			store.addCharacter({id: "old", name: "Rowan", notes: "Private", hp: {current: 17, max: 30}, conditions: [{name: "Poisoned"}, {name: "Frightened"}]});
			await store.pFlush();
		});
	} else if (from === "journeytracker") {
		// The previous build can show Next while startup still blocks engine mutations.
		const route = page.locator("[data-fk=dawn-route]");
		await route.fill("North");
		await route.press("Enter");
		await expect.poll(() => page.evaluate(async () => (await StorageUtil.pGet("journeyTracker.v1"))?.dawn.route)).toBe("North");
	}
	await page.goto("about:blank");
}

test("warm upgrade: restoring a party-less backup from Home clears the previous roster", async t => {
	const page = await browser.newPage({serviceWorkers: "block"});
	t.after(() => page.close());
	await prime(page, "partytracker");
	release = "new";
	await page.goto(`${base}index.html`);
	await page.evaluate(async () => {
		// Register the legacy save even when the previous writer lost its metadata update.
		const key = "PARTY_TRACKER_STORAGE";
		const party = await StorageUtil.pGet(key);
		if (!party?.characters.length || !localStorage.getItem("partyRoster.v1")) throw new Error("Expected a saved, shared party");
		await StorageUtil.pSet(key, party);
		await StorageUtil.pSetFromDump({});
	});
	assert.equal(await page.evaluate(() => localStorage.getItem("partyRoster.v1")), null);
	assert.equal(await page.evaluate(() => StorageUtil.pGet("PARTY_TRACKER_STORAGE")), null);
});

async function checkParty (page, from) {
	await page.locator("#pt-root[data-pt-role=editor]").waitFor();
	const result = await page.evaluate(async sheet => {
		const {store, ready} = await import("./js/partytracker.js");
		await ready;
		const {id} = store.importCharacterSheet({id: "sheet", name: "Mira", classes: [{name: "Ranger", level: 4}], abilities: {wis: 14}, hp: {current: 13, max: 22}});
		const {pDeriveSheetValues} = await import("./js/partytracker/partytracker-cs-derive.js");
		const {id: calculated} = store.importCharacterSheet(sheet, {derived: await pDeriveSheetValues(sheet)});
		const {save, share, error} = await store.pFlush();
		const saved = await StorageUtil.pGet("PARTY_TRACKER_STORAGE");
		const roster = JSON.parse(localStorage.getItem("partyRoster.v1"));
		return {id, calculated, save, share, error: error?.message, saved: saved.characters, roster: roster?.characters};
	}, cleric);
	assert.equal(result.save, "saved", result.error);
	assert.equal(result.share, "shared", result.error);
	assert.match(await page.locator("#pt-status").innerText(), /Saved here · Shared/);
	const {id, calculated, saved, roster} = result;
	assert.ok(id && calculated && id !== calculated);
	assert.equal(saved.find(c => c.id === calculated).ist, "calculated");
	assert.equal(roster.find(c => c.id === calculated).importStatus, "calculated");
	assert.equal(roster.find(c => c.id === calculated).speed.climb, 30);
	assert.equal(saved.find(c => c.id === id).ist, "estimated");
	assert.match(saved.find(c => c.id === id).ish, /^[a-f0-9]{32}$/);
	const hero = roster.find(c => c.id === id);
	assert.equal(hero.importStatus, "estimated");
	assert.equal(hero.characterSheetId, "sheet");
	assert.equal(hero.hp.current, 13);
	assert.ok(!("estimateHash" in hero));
	if (from === "partytracker") {
		assert.equal(saved.find(c => c.id === "old").nt, "Private");
		await checkFreshResources(page, [
			`${base}js/charactersheet/charactersheet-state.js`,
			`${base}js/charactersheet/charactersheet-spell-materials.js`,
		]);
	}
	if (from === "journeytracker") assert.equal(await page.evaluate(async () => (await StorageUtil.pGet("journeyTracker.v1")).dawn.route), "North");

	// A browser can accept the save but refuse the roster removal. Retrying must not write a second save.
	const failed = await page.evaluate(async () => {
		const {store} = await import("./js/partytracker.js");
		const remove = Storage.prototype.removeItem;
		Storage.prototype.removeItem = function (key) {
			if (key !== "partyRoster.v1") remove.call(this, key);
		};
		try {
			for (const c of store.getCharacters()) store.removeCharacter(c.id);
			const {save, share, revision} = await store.pFlush();
			return {save, share, revision, roster: JSON.parse(localStorage.getItem("partyRoster.v1")).characters};
		} finally {
			Storage.prototype.removeItem = remove;
		}
	});
	assert.equal(failed.save, "saved");
	assert.equal(failed.share, "failed");
	assert.deepEqual(failed.roster, roster);
	assert.match(await page.locator("#pt-status").innerText(), /Saved here, not shared/);
	const clear = await page.evaluate(async () => {
		const {store} = await import("./js/partytracker.js");
		const {save, share} = await store.pRetry();
		const {revision, characters} = await StorageUtil.pGet("PARTY_TRACKER_STORAGE");
		return {save, share, revision, characters, roster: localStorage.getItem("partyRoster.v1")};
	});
	assert.deepEqual(clear, {save: "saved", share: "shared", revision: failed.revision, characters: [], roster: null});
}

async function checkJourney (page, from) {
	await page.locator("[data-fk=next-btn]").waitFor();
	await page.locator("#jt-root[data-jt-role=editor]").waitFor();
	await checkFreshResources(page, [`${base}js/shared/record-control.js`, `${base}js/journeytracker/journeytracker-store.js`]);
	if (from === "journeytracker") await expect(page.locator("[data-fk=imp-review]")).toBeVisible();
	const {route, hero, skill} = await page.evaluate(async () => {
		const {e} = await import("./js/journeytracker/journeytracker-ui-core.js");
		const hero = e.players[0];
		return {route: e.s.dawn.route, hero, skill: e.rollContext(0, hero.id, "stealth").appliedBonus.skill};
	});
	assert.equal(skill, "stealth");
	if (from === "journeytracker") {
		assert.equal(route, "North");
		assert.equal(new URL(page.url()).searchParams.get("journey"), "main");
		await page.locator("[data-fk=imp-review]").click();
		await page.locator("dialog.imp [data-fk=imp-go]").click();
		await expect(page.locator(".imp-report [data-fk^=imp-open-]")).toBeVisible();
		assert.equal(new URL(page.url()).searchParams.get("journey"), "main");
		const saved = await page.evaluate(async () => ({
			index: await StorageUtil.pGet("journeyTracker.v1.index"),
			route: (await StorageUtil.pGet("journeyTracker.v1")).dawn.route,
		}));
		assert.equal(saved.index.current, "main");
		assert.equal(saved.index.ids.length, 2);
		assert.equal(saved.route, "North");
	}
	if (from === "partytracker") {
		assert.equal(hero.id, "old");
		assert.equal(hero.status.hp.current, 17);
		assert.equal(hero.importStatus, "unknown");
		assert.deepEqual(hero.checkStatus.disadvantage, ["Poisoned", "Frightened"]);
	}
}

for (const [from, to] of [
	["partytracker", "journeytracker"], ["journeytracker", "partytracker"],
	["partytracker", "partytracker"], ["journeytracker", "journeytracker"],
	["dmscreen", "partytracker"], ["encounterworkspace", "partytracker"],
	["dmscreen", "journeytracker"], ["encounterworkspace", "journeytracker"],
]) {
	test(`warm upgrade: ${from} → ${to}`, async t => {
		const page = await browser.newPage({serviceWorkers: "block"});
		t.after(() => page.close());
		page.setDefaultTimeout(10000);
		await prime(page, from);
		if (from === "journeytracker" && to === "journeytracker") {
			// A restored save can include an active trip and a used legacy panel, but no migration decision.
			await page.goto(`${base}index.html`);
			await page.evaluate(async () => {
				await StorageUtil.pRemove("journeyTracker.v1.dmImport");
				await StorageUtil.pSet("DMSCREEN_STORAGE", {ps: [{t: 23, s: {riskModifier: 2, timeline: {journeyName: "Old pass"}}}]});
			});
		}
		release = "new";
		const errors = [];
		page.on("pageerror", err => errors.push(err.message));
		// On a repeat visit require fresh HTML, but leave all subresources in the real HTTP cache.
		await page.goto(`${base}${to}.html${from === to ? "?upgrade" : ""}`);
		const resources = await page.evaluate(() => performance.getEntriesByType("resource")
			.filter(r => r.decodedBodySize > 0).map(r => ({url: r.name, cached: r.transferSize === 0})));
		assert.ok(resources.some(r => r.url === `${base}js/parser.js` && r.cached), "HTTP cache was not warm");
		assert.deepEqual(errors, []);
		if (to === "partytracker") await checkParty(page, from);
		else await checkJourney(page, from);
		await checkFreshResources(page, [`${base}js/shared/check-explanation.js`]);
		for (const name of ["navigation", "utils"]) {
			const scripts = resources.filter(r => r.url.split("?")[0] === `${base}js/${name}.js`);
			assert.deepEqual(scripts.map(r => r.cached), [false], `Expected one fresh ${name}.js for Save State`);
		}
	});
}
