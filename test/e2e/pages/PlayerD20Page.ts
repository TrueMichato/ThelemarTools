import {expect} from "@playwright/test";
import {SkillExhaustionPage} from "./SkillExhaustionPage";

export class PlayerD20Page extends SkillExhaustionPage {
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
			await this.page.locator("#charsheet-mobile-fab-toggle").tap();
			await this.page.locator(`.charsheet-mobile__fab-action[data-action=${action === "death" ? "death-save" : "initiative"}]`).tap();
		} else if (action === "save") await button.press("Enter");
		else await button.click({modifiers: shift ? ["Shift"] : []});
		const result = this.page.locator(".charsheet__dice-result");
		await expect(result).toBeVisible();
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
