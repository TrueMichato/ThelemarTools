import {expect, test} from "@playwright/test";
import {CharacterBooksPage, explorer, PublicBookRoutes} from "../pages/CharacterBooksPage";

test.use({serviceWorkers: "block", hasTouch: true});

test("a new document with every public URL down replays the complete verified dependency set", async ({page, context}) => {
	const routes = new PublicBookRoutes();
	await routes.install(context); // Playwright routing disables the HTTP cache.
	const initial = new CharacterBooksPage(page);
	await initial.visit();
	await expect.poll(() => initial.status()).toMatchObject({source: "network", phase: "ready", processing: "merged", files: 4, worker: false});
	expect(new Set(routes.requests).size).toBe(4);
	await initial.seed();
	expect(await initial.dump()).not.toMatch(/thelemar\.publicBooks|Follow the red trail|explorer\.json|index-sources\.json/);
	await page.close();

	routes.mode = "offline";
	const reopened = new CharacterBooksPage(await context.newPage());
	await reopened.visit("?id=explorer");
	await expect.poll(() => reopened.status()).toMatchObject({source: "active", phase: "failed", reason: "update", processing: "merged", worker: false});
	await reopened.expectCatalog(routes.rule);
	await expect(reopened.books).toContainText("last verified");
});

test("a cold indirect failure protects the original and can be retried without replacing the open sheet", async ({page, context}) => {
	const routes = new PublicBookRoutes();
	routes.mode = "parent";
	routes.addSailor();
	await routes.install(context);
	const sheet = new CharacterBooksPage(page);
	await sheet.visit();
	await sheet.seed();
	await sheet.visit("?id=explorer");
	expect(await sheet.status()).toMatchObject({processing: "failed", missing: 0, files: 0});
	await expect(sheet.unavailable).toContainText("Explorer (ROAD)");
	expect(await sheet.downloadOriginal()).toEqual(explorer);
	await sheet.closeUnavailable.click();
	await sheet.expectMissingParent();
	await sheet.selector.selectOption("sailor");
	await expect(sheet.name).toHaveValue("Rowan");
	await expect(sheet.selector).toHaveValue("sailor");
	await sheet.selector.selectOption("fighter");
	await expect(sheet.name).toHaveValue("Bram");
	routes.mode = "online";
	await sheet.retryBooks.click();
	await expect(sheet.books).toContainText("reopen");
	await sheet.selector.selectOption("explorer");
	await expect(sheet.unavailable).toBeVisible();
	await sheet.closeUnavailable.click();
	await expect(sheet.name).toHaveValue("Bram");
	expect((await sheet.importer.roster()).find(row => row.id === explorer.id)).toEqual(explorer);
	await sheet.visit("?id=explorer");
	await sheet.expectCatalog(routes.rule);
});

test("an update follows a moved parent and new ancestor, sharing unchanged bytes and pinning open tabs", async ({page, context}) => {
	const routes = new PublicBookRoutes();
	await routes.install(context);
	const first = new CharacterBooksPage(page);
	await first.visit();
	await expect.poll(() => first.status()).toMatchObject({phase: "ready"});
	await first.seed();
	const original = routes.rule;
	routes.mode = "moved";
	routes.rule = "Follow the blue trail.";
	const second = new CharacterBooksPage(await context.newPage());
	await second.visit("?id=explorer");
	await expect.poll(() => second.status()).toMatchObject({phase: "staged", source: "active"});
	await second.expectCatalog(original);
	expect(await second.records()).toMatchObject({active: 4, staged: 5, files: 7, blocklisted: false});
	expect((await second.status()).bytes).toBe((await second.records()).size);
	routes.mode = "offline";
	const third = new CharacterBooksPage(await context.newPage());
	await third.visit("?id=explorer");
	await expect.poll(() => third.status()).toMatchObject({source: "staged", phase: "failed", reason: "update", files: 5});
	await third.expectCatalog(routes.rule);
	await second.expectCatalog(original);
	expect(await third.records()).toMatchObject({active: 5, staged: 0, files: 5});
});

test("failed refresh and a merged but unusable update preserve the last good rules before opening a character", async ({page, context}) => {
	const routes = new PublicBookRoutes();
	await routes.install(context);
	const sheet = new CharacterBooksPage(page);
	await sheet.visit();
	await expect.poll(() => sheet.status()).toMatchObject({phase: "ready"});
	await sheet.seed();
	routes.mode = "wrong";
	await sheet.visit("?id=explorer");
	await expect.poll(() => sheet.status()).toMatchObject({phase: "failed", reason: "update", revision: 1});
	await sheet.expectCatalog(routes.rule);
	routes.mode = "duplicate";
	const beforeRetry = routes.requests.length;
	await sheet.retryBooks.click();
	await expect.poll(() => routes.requests.length).toBeGreaterThan(beforeRetry);
	await expect.poll(() => sheet.status()).toMatchObject({phase: "failed", reason: "update", revision: 1});
	expect(await sheet.records()).toMatchObject({active: 4, staged: 0, files: 4});
	routes.mode = "badCatalog";
	await sheet.retryBooks.click();
	await expect.poll(() => sheet.status()).toMatchObject({phase: "staged"});
	expect((await sheet.records()).blocklisted).toBe(false);
	await sheet.visit("?id=explorer");
	await expect.poll(() => sheet.status()).toMatchObject({source: "active", phase: "failed", reason: "update"});
	await sheet.expectCatalog(routes.rule);
	expect(await sheet.records()).toMatchObject({active: 4, staged: 0, blocklisted: false});
});

test("an interrupted update and changed bytes under a staged digest cannot displace the active rules", async ({page, context}) => {
	const routes = new PublicBookRoutes();
	await routes.install(context);
	const sheet = new CharacterBooksPage(page);
	await sheet.visit();
	await expect.poll(() => sheet.status()).toMatchObject({phase: "ready"});
	await sheet.seed();
	const original = routes.rule;
	const saved = await sheet.records();
	routes.rule = "Changed book.";
	await sheet.interruptNextUpdate();
	await sheet.visit("?id=explorer");
	await expect.poll(() => sheet.status()).toMatchObject({phase: "failed", revision: 1});
	expect(await sheet.records()).toEqual(saved);
	await sheet.retryBooks.click();
	await expect.poll(() => sheet.status()).toMatchObject({phase: "staged"});
	await sheet.corruptStagedParent();
	routes.mode = "offline";
	await sheet.visit("?id=explorer");
	await expect.poll(() => sheet.status()).toMatchObject({source: "active", phase: "failed", reason: "update"});
	await sheet.expectCatalog(original);
	expect(await sheet.records()).toMatchObject({active: 4, staged: 0, files: 4});
});

test("a malformed source index and an unresolved copy leave the previous character usable", async ({page, context}) => {
	const routes = new PublicBookRoutes();
	await routes.install(context);
	const sheet = new CharacterBooksPage(page);
	await sheet.visit();
	await expect.poll(() => sheet.status()).toMatchObject({phase: "ready"});
	await sheet.seed();
	routes.mode = "badIndex";
	await sheet.visit("?id=explorer");
	await expect.poll(() => sheet.status()).toMatchObject({phase: "failed", reason: "update", revision: 1});
	await sheet.expectCatalog(routes.rule);
	routes.mode = "badCopy";
	await sheet.retryBooks.click();
	await expect.poll(() => sheet.status()).toMatchObject({phase: "staged"});
	await sheet.visit("?id=explorer");
	await expect.poll(() => sheet.status()).toMatchObject({source: "active", phase: "failed", reason: "update"});
	await sheet.expectCatalog(routes.rule);
	expect(await sheet.records()).toMatchObject({active: 4, staged: 0, files: 4});
});

test("clear from another tab wins over a delayed publisher and leaves characters alone", async ({page, context}) => {
	const routes = new PublicBookRoutes();
	await routes.install(context);
	const first = new CharacterBooksPage(page);
	await first.visit();
	await expect.poll(() => first.status()).toMatchObject({phase: "ready"});
	await first.seed();
	let release!: () => void;
	routes.waitForParent = new Promise(resolve => { release = resolve; });
	routes.rule = "Follow a third trail.";
	const second = new CharacterBooksPage(await context.newPage());
	await second.visit();
	await expect.poll(() => second.status()).toMatchObject({phase: "checking"});
	try {
		await first.clearCache();
	} finally { release(); }
	await expect.poll(() => second.status()).toMatchObject({phase: "failed", reason: "changed"});
	expect(await second.records()).toMatchObject({active: 0, staged: 0, files: 0});
	expect((await second.importer.roster()).find(row => row.id === explorer.id)).toEqual(explorer);
	routes.mode = "direct";
	await second.visit("?id=explorer");
	await expect(second.unavailable).toBeVisible();
	expect(await second.downloadOriginal()).toEqual(explorer);
});

test("two writers race from the same revision without replacing the faster tab's update", async ({page, context}) => {
	const routes = new PublicBookRoutes();
	await routes.install(context);
	const sheet = new CharacterBooksPage(page);
	await sheet.visit();
	await expect.poll(() => sheet.status()).toMatchObject({phase: "ready", revision: 1});
	await sheet.seed();
	let release!: () => void;
	routes.waitForParent = new Promise(resolve => { release = resolve; });
	routes.rule = "Delayed old result.";
	const slow = new CharacterBooksPage(await context.newPage());
	await slow.visit();
	await expect.poll(() => routes.requests.filter(url => url.endsWith("/guide.json")).length).toBe(2);
	try {
		routes.waitForParent = undefined;
		routes.rule = "Fast new result.";
		await sheet.visit();
		await expect.poll(() => sheet.status()).toMatchObject({phase: "staged", revision: 2});
	} finally { release(); }
	await expect.poll(() => slow.status()).toMatchObject({phase: "failed", reason: "changed"});
	await sheet.visit("?id=explorer");
	await sheet.expectCatalog("Fast new result.");
});

test("a missing site index cannot authorize the old set or strand a core character", async ({page, context}) => {
	const routes = new PublicBookRoutes();
	await routes.install(context);
	const sheet = new CharacterBooksPage(page);
	await sheet.visit();
	await expect.poll(() => sheet.status()).toMatchObject({phase: "ready"});
	await sheet.seed();
	routes.mode = "index";
	await sheet.visit("?id=fighter");
	await expect(sheet.name).toHaveValue("Bram");
	await expect(sheet.books).toContainText("1 book unavailable");
	expect(await sheet.status()).toMatchObject({phase: "disabled"});
	await sheet.selector.selectOption("explorer");
	await expect(sheet.unavailable).toBeVisible();
	expect(await sheet.downloadOriginal()).toEqual(explorer);
});

test("installed edits and a changed local index invalidate old data; personal bytes never enter the cache", async ({page, context}) => {
	const routes = new PublicBookRoutes();
	await routes.install(context);
	const sheet = new CharacterBooksPage(page);
	await sheet.visit();
	await expect.poll(() => sheet.status()).toMatchObject({phase: "ready"});
	await sheet.seed();
	await sheet.installPersonalBook();
	routes.mode = "offline";
	await sheet.visit("?id=explorer");
	await expect(sheet.unavailable).toBeVisible();
	expect(await sheet.status()).toMatchObject({source: "network", phase: "failed"});
	routes.mode = "online";
	await sheet.visit();
	await expect.poll(() => sheet.status()).toMatchObject({source: "network", phase: "ready", files: 2});
	expect((await sheet.records()).bytes).not.toMatch(/private|Personal edit|charsheet-characters|__diagnostic/i);
	await sheet.visit("?id=explorer");
	await sheet.expectCatalog("Personal edit");
	routes.addSailor();
	routes.mode = "direct";
	await sheet.visit("?id=explorer");
	await expect(sheet.unavailable).toBeVisible();
	expect(await sheet.status()).toMatchObject({source: "network", phase: "failed"});
});

for (const reason of ["quota", "policy"] as const) {
	test(`a ${reason} restriction leaves the live catalog usable without publishing`, async ({page, context}) => {
		const routes = new PublicBookRoutes();
		await routes.install(context);
		const sheet = new CharacterBooksPage(page);
		if (reason === "policy") routes.mode = "noStore";
		else await sheet.restrictStorage();
		await sheet.visit();
		await expect.poll(() => sheet.status()).toMatchObject({phase: "failed", reason, processing: "merged"});
		await sheet.seed();
		await sheet.visit("?id=explorer");
		await sheet.expectCatalog(routes.rule);
		expect(await sheet.records()).toMatchObject({active: 0, staged: 0, files: 0});
	});
}
