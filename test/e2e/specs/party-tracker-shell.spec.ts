import {expect, test, type Page} from "@playwright/test";

/*
 * Party Tracker page shell (partytracker.html), Phase 3 of the redesign: the header, lens keys, Settings overlay
 * with the theme picker, first-visit tips and the empty state. The party table itself arrives in Phase 4; this spec
 * guards the frame it will mount into.
 */

const watchErrors = (page: Page) => {
	const errs: string[] = [];
	const known = (msg: string) => /sw-injector|Failed to load resource/.test(msg) || /GrimHollowPG24/.test(msg);
	page.on("pageerror", e => { if (!known(e.message)) errs.push(`pageerror: ${e.message}`); });
	page.on("console", m => { if (m.type() === "error" && !known(m.text())) errs.push(`console: ${m.text()}`); });
	return errs;
};

test.describe("Party Tracker page shell", () => {
	test("inline first-visit hint, on-demand Tips, lens keys, Settings and a theme that survives reload", async ({page}) => {
		const errs = watchErrors(page);
		await page.setViewportSize({width: 1440, height: 900});
		await page.goto("/partytracker.html");

		const root = page.locator("#pt-root");
		await expect(root).toBeVisible();
		await expect(page.locator("#pt-meta")).toHaveText("No characters");
		await expect(page.locator("#pt-empty")).toBeVisible();

		const help = page.locator("#pt-help");
		await expect(help).toBeHidden();
		await expect(page.locator("#pt-hint")).toContainText("Tips");
		await expect(page.locator("#pt-add-btn")).toBeEnabled();
		await page.locator("#pt-help-btn").click();
		await expect(help).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(help).toBeHidden();
		await expect(page.locator("#pt-hint")).toBeHidden();
		await page.keyboard.press("?");
		await expect(help).toBeVisible();
		await page.keyboard.press("Escape");

		// Number keys switch the lens.
		await page.keyboard.press("4");
		await expect(root).toHaveAttribute("data-pt-lens", "travel");
		await expect(page.getByRole("button", {name: "Travel 4"})).toHaveAttribute("aria-pressed", "true");

		// Settings overlays the board without moving it, and Esc hands focus back.
		const board = page.locator("#pt-board");
		const before = await board.boundingBox();
		await page.locator("#pt-settings-btn").click();
		const settings = page.locator("#pt-settings");
		await expect(settings).toBeVisible();
		expect(await board.boundingBox()).toEqual(before);
		await page.keyboard.press("2");
		await expect(root, "lens keys pause while Settings is open").toHaveAttribute("data-pt-lens", "travel");

		await settings.getByRole("radio", {name: /Forge/}).click();
		await expect(root).toHaveAttribute("data-pt-theme", "forge");
		await page.keyboard.press("Escape");
		await expect(settings).toBeHidden();
		await expect(page.locator("#pt-settings-btn")).toBeFocused();

		// Theme and lens persist; tips stay dismissed.
		await page.reload();
		await expect(root).toBeVisible();
		await expect(root).toHaveAttribute("data-pt-theme", "forge");
		await expect(root).toHaveAttribute("data-pt-lens", "travel");
		await expect(help).toBeHidden();
		await expect(page.locator("#pt-hint")).toBeHidden();

		// Back to the default clears the attribute and the stored choice.
		await page.locator("#pt-settings-btn").click();
		await page.locator("#pt-settings").getByRole("radio", {name: /Lamp-lit/}).click();
		await expect(root).not.toHaveAttribute("data-pt-theme", /.+/);
		expect(await page.evaluate(() => localStorage.getItem("partyTracker.theme"))).toBeNull();

		expect(errs).toEqual([]);
	});
});
