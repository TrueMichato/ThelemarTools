import {expect, type Locator} from "@playwright/test";
import {CharacterFirstVisitPage} from "./CharacterFirstVisitPage";

export class MobileSheetControlsPage extends CharacterFirstVisitPage {
	get more () { return this.page.locator("#charsheet-btn-more"); }
	get settingsButton () { return this.page.locator("#charsheet-btn-settings"); }
	get logButton () { return this.page.locator("#charsheet-btn-rolllog"); }
	get badge () { return this.page.locator("#charsheet-rolllog-badge"); }
	get log () { return this.page.locator(".charsheet__roll-history-wrapper"); }
	get logClose () { return this.log.getByTitle("Close"); }
	get entries () { return this.log.locator(".charsheet__roll-history-list"); }
	get respec () { return this.page.locator('a[href="#charsheet-tab-respec"]'); }
	get moreTabs () { return this.tabs.getByRole("button", {name: /More/}); }
	get respecTab () { return this.page.locator('button[data-href="#charsheet-tab-respec"]'); }
	get editStartingScores () { return this.page.locator("[data-respec-starting-abilities]"); }
	get startingScores () { return this.page.getByRole("dialog", {name: "Starting Ability Scores"}); }
	get cancelRespec () { return this.page.locator("#charsheet-respec-cancel"); }
	get draftStatus () { return this.page.locator("#charsheet-respec-draft-status"); }
	get applyRespec () { return this.page.locator("#charsheet-respec-apply"); }
	get reviewRespec () { return this.page.locator("#charsheet-respec-review"); }
	get keepDraft () { return this.page.getByRole("button", {name: "Keep Draft"}); }
	get discardDraft () { return this.page.getByRole("button", {name: "Discard Draft"}); }
	get check () { return this.page.locator(".ve-ui-modal__inner").filter({hasText: "Concentration Check"}); }

	async expectFit () {
		await expect.poll(() => this.page.evaluate(() => {
			const root = document.documentElement;
			const viewport = window.visualViewport;
			return {
				overflow: root.scrollWidth - root.clientWidth,
				pan: viewport?.pageLeft ?? scrollX,
				scale: viewport?.scale ?? 1,
			};
		})).toEqual({overflow: 0, pan: 0, scale: 1});
	}

	async expectTarget (control: Locator) {
		const {centre, viewport, width, inViewport, ancestors, hit} = await this.importer.measureAction(control);
		expect(centre.x - width / 2, `${control} left`).toBeGreaterThanOrEqual(viewport.left);
		expect(centre.x + width / 2, `${control} right`).toBeLessThanOrEqual(viewport.left + viewport.width);
		expect(ancestors.filter(el => el.clipped), `${control} clipped`).toEqual([]);
		expect(inViewport && hit, `${control} receives the tap`).toBe(true);
	}

	async scrollToTarget (control: Locator) {
		// Allow ordinary vertical reading, never a horizontal pan to rescue a clipped control.
		await control.evaluate(el => window.scrollBy({
			top: el.getBoundingClientRect().top - (window.visualViewport?.height ?? innerHeight) / 3,
			behavior: "instant",
		}));
		await this.expectTarget(control);
	}

	async tapOnSheet (control: Locator) {
		await this.scrollToTarget(control);
		await control.tap();
	}

	async expectExpanded () {
		await expect(this.page.locator("#charsheet-header-secondary")).toHaveCSS("opacity", "1");
		await expect(this.logButton).toBeVisible();
		await this.expectFit();
		await this.scrollToTarget(this.more);
	}

	async seedRolls () {
		await this.page.evaluate(() => {
			const sheet = Reflect.get(globalThis, "charSheet") as {_rollHistory: {addRoll(roll: {title: string; total: number}): void}};
			for (let i = 1; i <= 24; i++) sheet._rollHistory.addRoll({title: `Check ${i}`, total: i});
		});
		await expect(this.badge).toHaveText("24");
	}

	async expectLogOpen () {
		await this.importer.settle(this.log);
		await this.expectFit();
		await expect(this.logClose).toBeFocused();
		await expect(this.badge).toBeHidden();
		await this.expectTarget(this.logClose);
		await this.expectTarget(this.log.getByTitle("Clear all"));
		await this.entries.press("End");
		await expect.poll(() => this.entries.evaluate(el => el.scrollTop > 0 && el.scrollTop + el.clientHeight >= el.scrollHeight - 1)).toBe(true);
		await this.expectTarget(this.entries.getByText("Check 1", {exact: true}));
	}

	async expectLogClosed () {
		await this.importer.settle(this.log);
		await expect(this.logButton).toBeFocused();
		await this.logClose.focus();
		await expect(this.logButton).toBeFocused();
		await this.expectTarget(this.logButton);
		await this.expectFit();
	}

	async takeDamage () {
		await this.page.evaluate(() => {
			const sheet = Reflect.get(globalThis, "charSheet") as {_state: {setConcentration(spell: object): void}};
			sheet._state.setConcentration({name: "Shield of Faith", source: "PHB", level: 1});
		});
		for (const [field, value] of [["current", "10"], ["temp", "1"]]) {
			const input = this.page.locator(`#charsheet-ipt-hp-${field}`);
			await this.tapOnSheet(input);
			await input.fill(value);
			await input.blur();
			await expect(input).toHaveValue(value);
		}
		const intake = this.page.locator("[data-charsheet-hp-intake-host=overview]");
		const amount = intake.getByRole("spinbutton");
		await this.tapOnSheet(amount);
		await amount.fill("7");
		await this.tapOnSheet(intake.getByRole("button", {name: "Damage", exact: true}));
		await expect(this.check).toBeVisible();
		await this.importer.settle(this.check);
		await this.expectFit();
		await this.expectTarget(this.check.getByRole("spinbutton"));
		for (const name of ["Roll Check", "Skip (Keep)", "Break Concentration"]) {
			await this.expectTarget(this.check.getByRole("button", {name, exact: true}));
		}
	}
}
