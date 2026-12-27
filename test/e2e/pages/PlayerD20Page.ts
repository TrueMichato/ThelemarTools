import {expect, type Locator} from "@playwright/test";
import {SkillExhaustionPage} from "./SkillExhaustionPage";

export class PlayerD20Page extends SkillExhaustionPage {
	private async tapFixed (target: Locator) {
		// Do not scroll fixed controls into view: Chromium can pan the visual
		// viewport between Playwright's hit test and tap on a scaled sheet.
		await expect(target).toBeVisible();
		const point = await target.evaluate(async el => {
			await Promise.all(el.parentElement!.getAnimations({subtree: true}).map(animation => animation.finished));
			const {offsetLeft, offsetTop, width, height} = visualViewport!;
			const rect = el.getBoundingClientRect();
			const cx = rect.left + rect.width / 2;
			const cy = rect.top + rect.height / 2;
			const x = cx - offsetLeft;
			const y = cy - offsetTop;
			const topmost = document.elementFromPoint(cx, cy);
			return {x, y, visible: x >= 0 && x < width && y >= 0 && y < height, hit: el.contains(topmost), topmost: topmost?.className};
		});
		expect(point).toMatchObject({visible: true, hit: true});
		await this.page.touchscreen.tap(point.x, point.y);
	}

	async expectQuickActionsClear () {
		await expect.poll(() => this.page.evaluate(() => {
			const toggle = document.querySelector<HTMLElement>("#charsheet-mobile-fab-toggle")!;
			const strip = document.querySelector<HTMLElement>("#charsheet-mobile-status")!;
			const tabs = document.querySelector<HTMLElement>("#charsheet-tabs")!;
			const viewport = visualViewport!;
			const rect = toggle.getBoundingClientRect();
			const statusRect = strip.getBoundingClientRect();
			const hit = (el: Element) => {
				const r = el.getBoundingClientRect();
				return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
			};
			return {
				visible: rect.top >= viewport.offsetTop && rect.left >= viewport.offsetLeft
					&& rect.right <= viewport.offsetLeft + viewport.width && rect.bottom <= viewport.offsetTop + viewport.height,
				clear: rect.bottom <= statusRect.top && statusRect.bottom <= tabs.getBoundingClientRect().top + 1,
				toggle: hit(toggle),
				segments: [...strip.querySelectorAll("button")].filter(hit).map(el => el.dataset.seg),
			};
		})).toEqual({visible: true, clear: true, toggle: true, segments: ["hp", "ac", "slots", "resource"]});
	}

	async openStatusArmorClass () {
		await this.tapFixed(this.page.locator("#charsheet-mobile-status [data-seg=ac]"));
		await expect(this.page.getByText("Armor Class Breakdown", {exact: false}).first()).toBeVisible();
		await expect(this.page.locator("#charsheet-mobile-fab-toggle")).toBeHidden();
	}

	async roll (action: "initiative" | "save" | "death", level: number, {shift = false, quick = false} = {}) {
		await this.page.evaluate(({level, action}) => {
			const sheet = Reflect.get(globalThis, "charSheet");
			sheet._state.setExhaustion(level);
			if (action === "death") sheet._state.setCurrentHp(0);
			sheet._state.setD20RollSequence([12, 2]);
			sheet.renderCharacter();
		}, {level, action});
		const button = this.page.locator({
			initiative: "#charsheet-box-initiative",
			save: ".charsheet__save-row[data-save=wis]",
			death: "#charsheet-btn-deathsave",
		}[action]);
		if (quick) {
			await this.tapFixed(this.page.locator("#charsheet-mobile-fab-toggle"));
			await this.tapFixed(this.page.locator(`.charsheet-mobile__fab-action[data-action=${action === "death" ? "death-save" : "initiative"}]`));
		} else if (action === "save") await button.press("Enter");
		else await button.click({modifiers: shift ? ["Shift"] : []});
		const result = this.page.locator(".charsheet__dice-result");
		await expect(result).toBeVisible();
		if (quick) await expect(result.locator(".charsheet__dice-result-body")).toBeVisible();
		const title = await result.locator(".charsheet__dice-result-header").innerText();
		const total = await result.locator(".charsheet__dice-result-total").innerText();
		const breakdown = await result.locator(".charsheet__dice-result-breakdown").innerText();
		await result.getByRole("button", {name: "Dismiss roll result"}).press("Enter");
		await expect(result).toHaveCount(0);
		return {title, total, breakdown};
	}

	async verifyDeathSaveAfterReload () {
		await this.reloadCharacterSheet();
		await expect(this.page.locator("#charsheet-deathsaves-failure input:checked")).toHaveCount(1);
		await expect(this.page.locator("#charsheet-deathsaves-success input:checked")).toHaveCount(0);
	}
}
