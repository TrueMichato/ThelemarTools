import assert from "node:assert/strict";
import {test} from "node:test";
import {chromium} from "playwright";
import {startLocalServer} from "./server.mjs";
import {checkCatalog, siteFixtures} from "./site-fixtures.mjs";

test("catalog controls reject incomplete, misordered and failed merges", () => {
	const loaded = [{sources: ["First"]}, {sources: ["Second"]}];
	const sources = loaded.map(row => row.sources);
	const status = {loaded, failed: [], processing: "merged"};
	checkCatalog(status, sources);
	assert.throws(() => checkCatalog({...status, loaded: [...loaded].reverse()}, sources));
	assert.throws(() => checkCatalog({...status, failed: [{}]}, sources));
	assert.throws(() => checkCatalog({...status, processing: "failed"}, sources));
});

test("navbar retries, preserves elasticlunr scores, filters and keyboard navigation, and ignores stale requests", async () => {
	let attempts = 0;
	const server = await startLocalServer({before: [function interrupt (req, res) {
		if (req.url.startsWith("/search/index-partnered.json") && !attempts++) {
			res.statusCode = 503;
			res.setHeader("Cache-Control", "no-store");
			return res.end("{}");
		}
		res.emit("next");
	}, siteFixtures().serve]});
	const browser = await chromium.launch({args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"]});
	try {
		const page = await browser.newPage({serviceWorkers: "block"});
		const errors = [];
		page.on("pageerror", e => errors.push(e.message));
		page.setDefaultTimeout(10000);
		await page.goto(`${server.origin}/index.html`);
		await page.waitForFunction(() => globalThis.BrewUtil2?.getLocalBrewLoadStatus()?.processing === "merged");
		const input = page.locator(".omni__input");
		const output = page.locator(".omni__output");
		const first = output.locator(".omni__lnk-name").first();
		assert.equal(attempts, 0);
		await input.pressSequentially("fireball");
		await page.getByText(/Could not load search results/).waitFor();
		await page.locator(".omni__submit").click();
		await first.waitFor();
		assert.equal(attempts, 2);
		assert.equal(await first.getAttribute("href"), "spells.html#fireball_xphb");
		const parity = await page.evaluate(() => {
			const index = globalThis.OmnisearchBacking._searchIndex;
			const reference = globalThis.elasticlunr(function () {
				this.addField("n");
				this.addField("sA");
				this.setRef("id");
			});
			globalThis.SearchUtil.removeStemmer(reference);
			for (const doc of Object.values(index.documentStore.docs)) reference.addDoc(doc);
			return JSON.stringify(index.toJSON()) === JSON.stringify(reference.toJSON());
		});
		assert.ok(parity, "Field lengths, token frequencies or index contents differ from elasticlunr");
		await output.getByText("Legacy", {exact: true}).click();
		await output.locator("a[href='spells.html#fireball_phb']").waitFor();
		await page.evaluate(() => globalThis.ExcludeUtil.pSetList([{hash: "fireball_phb", category: "spell", source: "PHB"}]));
		await input.fill("in:sp fireball");
		await first.waitFor();
		assert.equal(await output.locator("a[href='spells.html#fireball_phb']").count(), 0);
		await output.getByText("Blocklisted", {exact: true}).click();
		await output.locator("a[href='spells.html#fireball_phb']").waitFor();
		await input.fill("dragon");
		await output.getByText(/^Page 1\//).waitFor();
		await input.press("PageDown");
		await output.getByText(/^Page 2\//).waitFor();
		await input.press("ArrowDown");
		assert.ok(await first.evaluate(el => el === document.activeElement));
		await first.press("Home");
		await output.getByText(/^Page 1\//).waitFor();
		const partner = await page.evaluate(() => Object.values(globalThis.OmnisearchBacking._searchIndex.documentStore.docs)
			.find(doc => doc.isRemote && doc.dP && doc.s && !globalThis.SourceUtil.isLegacySourceWotc(doc.s)).s);
		await input.fill(`source:${partner}`);
		await first.waitFor();
		await output.locator(".omni__btn-partnered-mode").click();
		await output.getByText("No results found.").waitFor();

		await page.evaluate(async () => {
			const json = {
				_meta: {sources: [{json: "TEST", abbreviation: "TEST", full: "Test Book"}]},
				feat: [{name: "Skyward Résumé", source: "TEST"}],
			};
			const brew = globalThis.BrewUtil2;
			await brew.pSetBrew([brew._getBrewDoc({json, filename: "test.json"})]);
		});
		await input.fill("résumé source:test");
		await output.locator("a[href*='_test']").waitFor();
		await output.getByText("Homebrew", {exact: true}).click();
		await output.getByText("No results found.").waitFor();

		await page.evaluate(() => {
			const backing = globalThis.OmnisearchBacking;
			const search = backing.pGetResults.bind(backing);
			backing.pGetResults = async term => {
				if (term === "hold") await new Promise(resolve => globalThis.release = resolve);
				return search(term === "hold" ? "fireball" : term);
			};
		});
		await input.fill("hold");
		await input.press("Enter");
		await page.waitForFunction(() => !!globalThis.release);
		await input.fill("shield");
		await page.evaluate(() => globalThis.release());
		await first.waitFor();
		assert.match(await first.innerText(), /shield/i);
		assert.equal(new URL(page.url()).pathname, "/index.html");
		await input.press("Escape");
		assert.equal(await output.isVisible(), false);
		assert.equal(await input.inputValue(), "");
		await page.evaluate(() => globalThis.release = null);
		await input.fill("hold");
		await page.waitForFunction(() => !!globalThis.release);
		await page.locator(".omni__btn-clear").click();
		await page.evaluate(() => globalThis.release());
		await page.waitForTimeout(150);
		assert.equal(await output.isVisible(), false);
		assert.deepEqual(errors, []);
	} finally {
		await browser.close();
		server.stop();
	}
});
