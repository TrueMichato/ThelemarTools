import {expect, type Page} from "@playwright/test";

export async function tab (page: Page, reverse = false) {
	// macOS WebKit requires Option-Tab to include links and buttons.
	const option = process.platform === "darwin" && page.context().browser()?.browserType().name() === "webkit";
	await page.keyboard.press(`${reverse ? "Shift+" : ""}${option ? "Alt+" : ""}Tab`);
}

export async function expectTrackerSubtitle (page: Page, theme: "light" | "dark") {
	await expect(page.locator("html.ve-night-mode")).toHaveCount(theme === "dark" ? 1 : 0);
	const subtitle = page.locator(".page__subtitle");
	await expect(subtitle).toBeInViewport({ratio: 1});
	const {text, background} = await subtitle.evaluate(el => ({
		text: getComputedStyle(el).color,
		background: getComputedStyle(el.closest("header")!).backgroundColor,
	}));
	const luminance = (rgb: string) => {
		const match = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(rgb);
		if (!match) throw new Error(`Expected an opaque sRGB colour, got ${rgb}`);
		const [r, g, b] = match.slice(1).map(value => Number(value) / 255)
			.map(n => n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4);
		return 0.2126 * r + 0.7152 * g + 0.0722 * b;
	};
	const a = luminance(text);
	const b = luminance(background);
	expect((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), `${text} on ${background}`).toBeGreaterThanOrEqual(4.5);
}
