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
	await routes.install(context);
	const sheet = new CharacterBooksPage(page);
	await sheet.visit();
	await sheet.seed();
	await sheet.visit("?id=explorer");
	expect(await sheet.status()).toMatchObject({processing: "failed", missing: 0, files: 0});
	await expect(sheet.unavailable).toContainText("Explorer (ROAD)");
	expect(await sheet.downloadOriginal()).toEqual(explorer);
	await sheet.closeUnavailable.click();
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
