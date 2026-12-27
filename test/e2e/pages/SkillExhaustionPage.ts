import {expect, type Locator} from "@playwright/test";
import {CharacterSheetPage} from "./CharacterSheetPage";

interface SkillSheet {
	_state: {
		getAbilityBonus(ability: string): number;
		setAbilityBase(ability: string, value: number): void;
		setSkillProficiency(skill: string, level: number): void;
		setExhaustionRules(rules: string): void;
		setExhaustion(level: number): void;
		getExhaustionRules(): string;
		getExhaustion(): number;
		setD20RollSequence(values: number[]): void;
	};
	saveCharacter(): Promise<boolean>;
}

export class SkillExhaustionPage extends CharacterSheetPage {
	async openSavedRanger ({largeText = false} = {}) {
		await this.page.route("**/homebrew/index.json", route => route.fulfill({json: {toImport: []}}));
		if (largeText) await this.page.addInitScript(() => localStorage.setItem("charsheet-text-size", "200"));
		await this.goto();
		const id = await this.spawnSavedCharacter("ranger[PHB]/hunter[PHB]/5/human", "Rowan");
		await this.page.evaluate(async () => {
			const sheet = Reflect.get(globalThis, "charSheet") as SkillSheet;
			const state = sheet._state;
			state.setAbilityBase("wis", 14 - state.getAbilityBonus("wis"));
			state.setAbilityBase("int", 10 - state.getAbilityBonus("int"));
			state.setSkillProficiency("survival", 1);
			state.setExhaustionRules("2014");
			state.setExhaustion(2);
			if (!await sheet.saveCharacter()) throw new Error("Could not save exhausted ranger");
		});
		await this.reloadCharacterSheet();
		await this.expectSelectedCharacter(id);
		await expect(this.page.locator("#charsheet-loading-overlay")).toHaveCount(0);
		await this.page.evaluate(() => document.fonts.ready);
		if (largeText) await expect(this.page.locator(".charsheet-page")).toHaveAttribute("data-textsize", "200");
		expect(await this.page.evaluate(() => {
			const {_state} = Reflect.get(globalThis, "charSheet") as SkillSheet;
			return [_state.getExhaustionRules(), _state.getExhaustion()];
		})).toEqual(["2014", 2]);
		await expect(this.page.locator("#charsheet-skills [data-skill=survival] .charsheet__skill-mod")).toHaveText("+5");
	}

	private async tapVisible (target: Locator) {
		// At large text sizes the visual viewport can be offset inside the layout viewport.
		await target.evaluate(el => el.scrollIntoView({behavior: "instant", block: "center"}));
		const center = () => target.evaluate(el => {
			const rect = el.getBoundingClientRect();
			const cx = rect.left + rect.width / 2;
			const cy = rect.top + rect.height / 2;
			const {offsetLeft, offsetTop, width, height} = visualViewport!;
			const x = cx - offsetLeft;
			const y = cy - offsetTop;
			return {x, y, reachable: x >= 0 && x < width && y >= 0 && y < height && el.contains(document.elementFromPoint(cx, cy))};
		});
		await expect.poll(center).toMatchObject({reachable: true});
		const {x, y} = await center();
		await this.page.touchscreen.tap(x, y);
	}

	async rollSurvival (action: "click" | "tap" | "shift" | "command" | "alternate" | "abilities" | "play") {
		await this.page.evaluate(() => {
			const {_state} = Reflect.get(globalThis, "charSheet") as SkillSheet;
			_state.setD20RollSequence([12, 2]);
		});
		const row = this.page.locator("#charsheet-skills [data-skill=survival] .charsheet__skill-mod");
		if (action === "play") {
			await this.enterPlayMode();
			await this.page.getByRole("button", {name: "Roll Survival (WIS)", exact: true}).press("Enter");
		} else if (action === "abilities") {
			await this.switchToTab(this.tabAbilities);
			await this.page.locator(".charsheet__skill-full-row[data-skill=survival] .charsheet__skill-full-mod").click();
		} else if (action === "alternate") {
			// The ability menu opens below the pointer.
			await row.evaluate(el => el.scrollIntoView({behavior: "instant", block: "center"}));
			await row.click({button: "right"});
			await this.page.getByRole("button", {name: "Roll Survival using Intelligence"}).click();
		} else if (action === "tap") {
			const skills = this.page.getByRole("button", {name: /^Toggle .*Skills Click to roll/});
			await this.tapVisible(skills);
			await expect(skills).toHaveAttribute("aria-expanded", "true");
			await expect(this.page.locator(".charsheet__section--skills .charsheet-mobile__section-content")).toHaveCSS("max-height", "none");
			await this.tapVisible(this.page.locator("#charsheet-skills [data-skill=survival] .charsheet__skill-ability"));
		} else {
			await row.click({modifiers: action === "shift" ? ["Shift"] : action === "command" ? ["Meta"] : []});
		}
		const result = this.page.locator(".charsheet__dice-result");
		await expect(result).toBeVisible();
		const receipt = {
			title: await result.locator(".charsheet__dice-result-header").innerText(),
			total: await result.locator(".charsheet__dice-result-total").innerText(),
			breakdown: await result.locator(".charsheet__dice-result-breakdown").innerText(),
		};
		await result.getByRole("button", {name: "Dismiss roll result"}).press("Enter");
		await expect(result).toHaveCount(0);
		return receipt;
	}
}
