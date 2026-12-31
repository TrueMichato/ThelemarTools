import {expect, test} from "@playwright/test";
import {expectTrackerSubtitle, tab} from "../utils/siteNavigation";

test.use({hasTouch: true});
test.beforeEach(async ({context}) => {
	await context.route("**/homebrew/index.json", route => route.fulfill({json: {toImport: []}}));
});

test("Shift+F focuses site search outside fields; Tab reaches Clear, Submit and search help", async ({page}) => {
	await page.goto("/index.html");
	const search = page.getByRole("searchbox", {name: "Search everywhere", exact: true});
	const clear = page.getByRole("button", {name: "Clear search"});
	const submit = page.getByRole("button", {name: "Submit search"});
	const result = page.getByRole("link", {name: /Spell: Fireball/i}).first();
	await page.keyboard.press("KeyF");
	await expect(search).not.toBeFocused();
	await page.keyboard.press("Shift+KeyF");
	await expect(search).toBeFocused();
	await expect(search).toHaveAttribute("aria-keyshortcuts", "Shift+F");
	await expect(search).toHaveAttribute("title", /Shift\+F/);
	await page.keyboard.press("Shift+KeyF");
	await expect(search).toHaveValue("F");
	await search.fill("fireball");
	await expect(result).toBeVisible();
	await search.press("ArrowDown");
	await expect(result).toBeFocused();
	await page.keyboard.press("ArrowUp");
	await expect(search).toBeFocused();

	// Dismiss auto-results so only a working submit button can show them again.
	await page.getByRole("heading", {level: 1}).click();
	await expect(result).toBeHidden();
	await page.keyboard.press("Shift+KeyF");
	await tab(page);
	await expect(clear).toBeFocused();
	await tab(page);
	await expect(submit).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(result).toBeVisible();
	await tab(page, true);
	await page.keyboard.press("Space");
	await expect(search).toBeFocused();
	await expect(search).toHaveValue("");
	await expect(result).toBeHidden();
	await tab(page);
	await expect(submit).toBeFocused();

	await search.fill("fireball");
	await expect(result).toBeVisible();
	await tab(page);
	await tab(page);
	await tab(page);
	await expect(page.getByRole("button", {name: "Search help"})).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(page.getByText(/Shift\+F.*Focus search/s)).toBeVisible();
});

test("Menu tracks the visible links across taps, keyboard activation and resizing", async ({page}) => {
	await page.setViewportSize({width: 320, height: 800});
	await page.goto("/index.html");
	const menu = page.getByRole("button", {name: "Menu", exact: true, includeHidden: true});
	const home = page.getByRole("link", {name: "Home", exact: true});
	await expect(menu).toHaveAttribute("aria-controls", "navbar");
	await expect(menu).toHaveAttribute("aria-expanded", "false");
	await expect(home).toBeHidden();
	await menu.tap();
	await expect(menu).toHaveAttribute("aria-expanded", "true");
	await expect(home).toBeVisible();
	await menu.press("Enter");
	await expect(menu).toHaveAttribute("aria-expanded", "false");
	await expect(home).toBeHidden();
	// Avoid a vertical scrollbar subtracting from WebKit's media-query width at the breakpoint.
	await page.setViewportSize({width: 992, height: 1800});
	await expect(menu).toBeHidden();
	await expect(menu).toHaveAttribute("aria-expanded", "true");
	await expect(home).toBeVisible();
	await page.setViewportSize({width: 991, height: 1800});
	await expect(menu).toHaveAttribute("aria-expanded", "false");
	await expect(home).toBeHidden();
	await menu.press("Space");
	await tab(page);
	await expect(home).toBeFocused();
	await page.setViewportSize({width: 1440, height: 900});
	await page.setViewportSize({width: 390, height: 800});
	await expect(menu).toHaveAttribute("aria-expanded", "true");
	await expect(home).toBeVisible();
	await menu.tap();
	const search = page.getByRole("searchbox");
	await search.fill("fireball");
	await page.getByRole("button", {name: "Clear search"}).tap();
	await expect(search).toBeFocused();
	await expect(search).toHaveValue("");
	await page.getByRole("navigation", {name: "Play and reference"}).getByRole("link", {name: "Run my party"}).tap();
	await expect(page.getByRole("main", {name: "Party Tracker"})).toBeVisible();
});

for (const theme of ["light", "dark"] as const) {
	test(`${theme}: tracker subtitles fit, meet normal-text contrast and retain the skip link`, async ({page}) => {
		await page.emulateMedia({colorScheme: theme});
		for (const tracker of ["party", "journey"]) {
			await page.setViewportSize({width: 769, height: 1800});
			await page.goto(`/${tracker}tracker.html`);
			await expectTrackerSubtitle(page, theme);
			await page.setViewportSize({width: 1440, height: 900});
			await expectTrackerSubtitle(page, theme);
			await tab(page);
			await expect(page.getByRole("link", {name: `Skip to the ${tracker}`})).toBeFocused();
			await page.keyboard.press("Enter");
			await expect(page.getByRole("main")).toBeFocused();
		}
	});
}
