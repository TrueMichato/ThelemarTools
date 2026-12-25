import {expect, type Locator, type Page} from "@playwright/test";
import {CharacterSheetPage} from "./CharacterSheetPage";

type Hp = {current: number; max: number; temp: number};
type BrowserScope = typeof globalThis & {
	charSheet: {_currentCharacterId: string; getState(): {getHp(): Hp}};
	StorageUtil: {pGet(key: string): Promise<{id: string; hp: Hp}[]>};
};

export class PlayVitalsPage extends CharacterSheetPage {
	constructor (page: Page, readonly mobile: boolean) {
		super(page);
	}

	async openVitals ({night, scale, multiclass}: {night: boolean; scale: number; multiclass: boolean}) {
		await this.page.addInitScript(size => localStorage.setItem("charsheet-text-size", String(size)), scale);
		await this.goto();
		const name = multiclass ? "Ariadne Silverbranch of the Whispering Vale" : "Rowan";
		await this.spawnSavedCharacter(JSON.stringify({
			race: "Human", seed: "rowan",
			classes: multiclass ? ["fighter/champion/5", "warlock/fiend/3"] : ["fighter/champion/5"],
		}), name);
		if (night) await this.enableNightMode();
		await expect(this.page.locator("html.ve-night-mode")).toHaveCount(night ? 1 : 0);
		await expect(this.page.locator(".charsheet-page")).toHaveAttribute("data-textsize", String(scale));

		if (this.mobile) {
			const alt = this.page.locator("#charsheet-btn-playmode");
			await expect(alt).toBeHidden();
			// The spawn notifications cover More; WebKit scrolls on each intercepted tap.
			await expect(this.page.locator(".toast__btn-close")).toHaveCount(0, {timeout: 20000});
			await this.page.locator("#charsheet-btn-more").tap();
			await expect(this.page.locator("#charsheet-header-secondary")).toHaveCSS("opacity", "1");
			await expect(alt).toBeInViewport({ratio: 1});
			await alt.tap();
		} else await this.enterPlayMode();

		await expect(this.page.locator(".pm-status__name")).toHaveText(name);
		await expect(this.page.locator(".pm-status__class-level")).toContainText(multiclass ? "Fighter 5 (Champion) / Warlock 3 (The Fiend)" : "Fighter 5 (Champion)");
		await this.page.evaluate(() => document.fonts.ready);
	}

	async expectLayout (width: number) {
		const layout = await this.page.locator(".pm-status__row--primary").evaluate(row => {
			const rect = (part: string) => row.querySelector(`.pm-status__${part}`)!.getBoundingClientRect();
			const identity = rect("identity");
			const name = rect("name");
			const subtitle = rect("class-level");
			const vitals = rect("vitals");
			const bar = rect("hp-bar");
			const text = rect("hp-text");
			return {
				documentWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth, innerWidth, scrollX,
				viewport: window.visualViewport?.width ?? innerWidth,
				fullRow: vitals.top >= identity.bottom && vitals.width === row.getBoundingClientRect().width,
				inline: vitals.left >= identity.right,
				identityFits: name.right <= identity.right + 1 && subtitle.right <= identity.right + 1,
				readable: text.left >= bar.left && text.right <= bar.right && text.top >= bar.top && text.bottom <= bar.bottom,
				buttons: [...row.querySelectorAll<HTMLButtonElement>(".pm-status__hp-btn")].map(button => {
					const {left, right, top, bottom} = button.getBoundingClientRect();
					const hit = button.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2));
					return {title: button.title, left, right, size: Math.min(bottom - top, right - left), hit};
				}),
			};
		});
		console.log(`Alt View ${width}px: ${JSON.stringify(layout)}`);
		// Desktop WebKit reserves layout space for a vertical scrollbar.
		expect(layout.innerWidth).toBe(width);
		expect(layout.documentWidth).toBe(this.mobile ? width : layout.clientWidth);
		expect(layout.scrollX).toBe(0);
		expect(this.mobile ? layout.fullRow : layout.inline).toBe(true);
		expect(layout.identityFits).toBe(true);
		expect(layout.readable, "HP total fits inside the bar").toBe(true);
		expect(layout.buttons.map(b => b.title)).toEqual(["Heal", "Take Damage", "Set Temp HP"]);
		for (const button of layout.buttons) {
			expect(button.left, button.title).toBeGreaterThanOrEqual(0);
			expect(button.right, button.title).toBeLessThanOrEqual(layout.viewport);
			if (this.mobile) expect(button.size, button.title).toBeGreaterThanOrEqual(44);
			expect(button.hit, button.title).toBe(true);
		}
	}

	private async pressControl (button: Locator) {
		await expect(button).toBeInViewport({ratio: 1});
		if (this.mobile) await button.tap({timeout: 5000});
		else await button.click({timeout: 5000});
	}

	async changeHp (action: "Take Damage" | "Heal" | "Set Temp HP", amount: number) {
		await this.pressControl(this.page.locator(".pm-status__hp").getByTitle(action, {exact: true}));
		const modal = this.page.locator(".pm-modal");
		await modal.getByRole("spinbutton").fill(String(amount));
		await this.pressControl(modal.getByRole("button", {name: "Apply", exact: true}));
		await expect(modal).toBeHidden();
	}

	async expectHp (current: number, max: number, temp = 0) {
		await expect(this.page.locator(".pm-status__hp-text")).toHaveText(`${current}${temp ? `+${temp}` : ""}/${max}`);
		await this.expectSheetHp(current, max, temp);

		// Check the actual saved row before another action or navigation can save over it.
		await expect.poll(() => this.page.evaluate(async () => {
			const {charSheet, StorageUtil} = globalThis as BrowserScope;
			const characters = await StorageUtil.pGet("charsheet-characters");
			return characters.find(c => c.id === charSheet._currentCharacterId)?.hp;
		})).toMatchObject({current, temp});
	}

	async expectSheetHp (current: number, max: number, temp: number) {
		const hp = await this.page.evaluate(async () => {
			// Allow the mobile strip's MutationObserver and scheduled paint to run.
			await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
			return (globalThis as BrowserScope).charSheet.getState().getHp();
		});
		expect(hp).toEqual({current, max, temp});
		expect(await this.getCurrentHp()).toBe(current);
		expect(await this.getMaxHp()).toBe(max);
		expect(await this.getTempHp()).toBe(temp);
		if (this.mobile) {
			const strip = this.page.locator('#charsheet-mobile-status [data-seg="hp"] .charsheet-mobile__status-readout');
			await expect(strip).toBeVisible();
			expect(await strip.textContent()).toBe(`${current}${temp ? `+${temp}` : ""}/${max}`);
		}
	}

	async returnToFullSheet () {
		// The five-second damage result can still cover Full Sheet on a short screen.
		await expect(this.page.locator(".charsheet__dice-result")).toBeHidden({timeout: 10000});
		await this.pressControl(this.page.locator(".pm-status__tools").getByRole("button", {name: "Full Sheet", exact: true}));
		await expect(this.hpCurrent).toBeVisible();
	}
}
