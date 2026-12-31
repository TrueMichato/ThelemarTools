import {expect, test} from "@playwright/test";
import {emptyBoardFit, watchErrors} from "../utils/partyTracker";
import {tab} from "../utils/siteNavigation";

test.describe("Party Tracker page shell", () => {
	test.beforeEach(async ({page}) => {
		await page.route("**/homebrew/index.json", route => route.fulfill({json: {toImport: []}}));
	});

	test.describe("empty phone board", () => {
		test.use({hasTouch: true});

		test("the complete file button and keyboard outline fit even with doubled text", async ({page}) => {
			await page.goto("/partytracker.html");
			const empty = page.locator("#pt-empty");
			const add = empty.getByRole("button", {name: "Add character"});
			const file = empty.getByLabel("Import from Character Sheet (JSON)");
			await expect(add).toBeEnabled();
			for (const large of [false, true]) {
				if (large) await page.addStyleTag({content: "#pt-empty { --pt-f-sm: 28px; --pt-f-base: 32px; --pt-f-lg: 48px; }"});
				for (const width of [390, 360, 320]) {
					await page.setViewportSize({width, height: 844});
					await add.focus();
					await tab(page);
					await expect(file).toBeFocused();
					const fit = await emptyBoardFit(page);
					expect(fit.outline).toBeGreaterThan(0);
					expect(fit.clearance, `${width}px; large text: ${large}`).toBeGreaterThanOrEqual(0);
					expect(fit.overflow).toBe(0);
					await tab(page);
					await expect(empty.getByRole("button", {name: "Import from the DM Screen"})).toBeFocused();
				}
			}
			const picker = page.waitForEvent("filechooser");
			await empty.getByText("Import from Character Sheet (JSON)").tap();
			await (await picker).setFiles([]);
			await add.tap();
			await expect(empty).toBeHidden();
			await expect(page.locator("#pt-dr-name")).toBeFocused();
		});
	});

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
