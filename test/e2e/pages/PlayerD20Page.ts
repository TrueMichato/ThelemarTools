import {expect, type Locator} from "@playwright/test";
import {SkillExhaustionPage} from "./SkillExhaustionPage";

export class PlayerD20Page extends SkillExhaustionPage {
	async saveTrailBonuses () {
		const id = await this.page.evaluate(async () => {
			const sheet = Reflect.get(globalThis, "charSheet");
			const state = sheet._state;
			state.setExhaustion(0);
			state.setAbilityBase("dex", 14 - state.getAbilityBonus("dex"));
			state.setSetting("thelemar_criticalRolls", false);
			state.addAttack({id: "trail-blade", name: "Trail Blade", isMelee: true, abilityMod: "dex", attackBonus: 1, damage: "1d6", damageType: "slashing"});
			for (const type of ["check:wis", "save:wis", "check:dex", "attack:all"]) {
				state.addNamedModifier({type, name: "Compass", value: 2, conditional: "on trails", enabled: true});
			}
			state.addNamedModifier({type: "attack:melee", name: "Aim", conditional: "in sight", bonusDie: "d10", enabled: false});
			state.addNamedModifier({type: "attack:melee:str", name: "Strength only", conditional: "in sight", bonusDie: "d8"});
			if (!await sheet.saveCharacter()) throw new Error("Could not save conditional bonuses");
			return sheet._currentCharacterId;
		});
		await this.reloadCharacterSheet();
		await this.expectSelectedCharacter(id);
		await expect(this.page.locator("#charsheet-loading-overlay")).toHaveCount(0);
	}

	async rollOnTrail (action: "skill" | "save" | "initiative" | "ability" | "weapon" | "combat", accept: boolean, aim = false) {
		if (action === "combat") await this.switchToTab(this.tabCombat);
		await this.page.evaluate(() => Reflect.get(globalThis, "charSheet")._state.setD20RollSequence([12]));
		const button = this.page.locator({
			skill: "#charsheet-skills [data-skill=survival] .charsheet__skill-mod",
			save: ".charsheet__save-row[data-save=wis]",
			initiative: "#charsheet-box-initiative",
			ability: "#charsheet-ability-wis-mod",
			weapon: '.charsheet__attack-row:has-text("Trail Blade") .charsheet__attack-btn',
			combat: '.charsheet__attack-item[data-attack-id="trail-blade"] .charsheet__attack-roll',
		}[action]);
		if (action === "save") await button.press("Enter");
		else await button.click();
		const dialog = this.page.getByRole("dialog", {name: /Conditional Modifiers/});
		const choice = dialog.getByRole("checkbox", {name: /Compass.*\+2.*on trails/});
		await expect(choice).not.toBeChecked();
		if (accept) await choice.check();
		if (action === "weapon" || action === "combat") {
			const die = dialog.getByRole("checkbox", {name: /Aim.*\+d10.*in sight/});
			await expect(die).not.toBeChecked();
			await expect(dialog.getByRole("checkbox")).toHaveCount(2);
			if (aim) await die.check();
		}
		await dialog.getByRole("button", {name: accept || aim ? "Apply selected & Roll" : "Roll without"}).click();
		const result = this.page.locator(".charsheet__dice-result");
		await expect(result).toBeVisible();
		const receipt = {
			total: await result.locator(".charsheet__dice-result-total").innerText(),
			breakdown: await result.locator(".charsheet__dice-result-breakdown").textContent(),
			notes: await result.locator(".charsheet__dice-result-note").allTextContents(),
			why: await result.locator(".charsheet__dice-result-why").allTextContents(),
		};
		await result.getByRole("button", {name: "Dismiss roll result"}).press("Enter");
		await expect(result).toHaveCount(0);
		return receipt;
	}

	async readHistoryAfterAbilityChange () {
		await this.page.evaluate(() => {
			const sheet = Reflect.get(globalThis, "charSheet");
			sheet._state.setAbilityBase("wis", 8);
			sheet._state.setAbilityBase("dex", 8);
			sheet._state.setExhaustion(3);
			sheet.renderCharacter();
		});
		await this.page.locator("#charsheet-btn-rolllog").click();
		const entries = this.page.locator(".charsheet__roll-history-entry");
		await expect(entries.first()).toBeVisible();
		return entries.evaluateAll(rows => rows.map(row => ({
			type: row.querySelector(".charsheet__roll-history-entry-type")?.textContent,
			total: row.querySelector(".charsheet__roll-history-entry-total")?.textContent,
			breakdown: row.querySelector(".charsheet__roll-history-entry-breakdown")?.textContent,
			note: row.querySelector(".charsheet__roll-history-entry-note")?.textContent,
		})));
	}

	async expectTrailRollHistory () {
		await expect(this.page.locator("#charsheet-skills [data-skill=survival] .charsheet__skill-mod")).toHaveText("+5");
		await this.page.locator("#charsheet-btn-rolllog").click();
		const notes = this.page.locator(".charsheet__roll-history-entry-note");
		await expect(notes.nth(0)).toContainText("Base +5");
		await expect(notes.nth(0)).not.toContainText("Compass");
		await expect(notes.nth(1)).toContainText("Now +7: Compass +2");
		await expect(notes.nth(2)).toContainText("Base +5");
		await expect(notes.nth(2)).not.toContainText("Compass");
	}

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
