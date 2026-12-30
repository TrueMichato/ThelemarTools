import {expect, type Page} from "@playwright/test";
import {ROSTER_KEY} from "../utils/partyTracker";

export class JourneyRollsPage {
	constructor (readonly page: Page) {}

	fk (key: string) { return this.page.locator(`[data-fk="${key}"]`); }
	get facts () { return this.page.locator(".spot .sfacts"); }
	get formula () { return this.page.locator(".spot .entry__hint.mono"); }
	get result () { return this.page.locator(".spot .result__how"); }
	get total () { return this.page.locator(".spot .result__total"); }
	get why () { return this.page.locator(".popover--why"); }

	async checkWhy (text: RegExp, anchor = "spot-why") {
		await this.fk(anchor).press("Enter");
		await expect(this.why).toContainText(text);
		await expect(this.fk("pop-done")).toBeFocused();
		await this.page.keyboard.press("Escape");
		await expect(this.fk(anchor)).toBeFocused();
	}

	async enlargeText () {
		await this.page.locator("#jt-root").evaluate(root => {
			const styles = getComputedStyle(root);
			for (const key of Array.from(styles).filter(k => k.startsWith("--jt-f-"))) {
				root.style.setProperty(key, `${1.5 * parseFloat(styles.getPropertyValue(key))}px`);
			}
		});
	}

	async start ({slow = false, rain = false, roster = null}: {slow?: boolean, rain?: boolean, roster?: object | null} = {}) {
		await this.page.addInitScript(({key, roster}) => {
			localStorage.setItem("jt-help-seen", "1");
			if (roster) localStorage.setItem(key, JSON.stringify(roster));
		}, {key: ROSTER_KEY, roster});
		await this.page.goto("/journeytracker.html");
		if (slow) await this.fk("dw-pace-slow").click();
		if (rain) await this.fk("dw-wx").selectOption("rain");
		await this.fk("next-btn").click();
		await expect(this.page.locator("#board-h")).toContainText("Morning");
	}

	async assign (id: string, job: string) {
		await this.fk(`tok-${id}-0`).click();
		await this.fk(`add-${job}`).click();
		if (job === "scout") await this.fk(`skill-${id}-0`).selectOption("survival");
	}

	async typeTotal (value: number) {
		await this.fk("spot-input").fill(String(value));
		await this.fk("spot-input").press("Enter");
	}

	async expectRoll (key: string, bonus: number, lower = false) {
		await this.fk(`rp-${key}`).click();
		await expect(this.result).toContainText("d20");
		const roll = (await this.result.innerText()).match(/d20(?: \((\d+), (\d+)\))? → (\d+) \+ (\d+)/);
		expect(roll).not.toBeNull();
		const [, first, second, kept, applied] = roll!;
		expect(Number(applied)).toBe(bonus);
		if (lower) expect(Number(kept)).toBe(Math.min(Number(first), Number(second)));
		else expect(first).toBeUndefined();
		await expect(this.total).toHaveText(String(Number(kept) + bonus));
	}
}
