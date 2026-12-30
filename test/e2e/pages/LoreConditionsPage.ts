import {expect, type Locator, type Page} from "@playwright/test";
import {CharacterSheetPage} from "./CharacterSheetPage";
import {SpellMaterialsPage} from "./SpellMaterialsPage";

interface ConditionIdentity {name: string; source: string}
interface LoreConditionsApp {
	_currentCharacterId: string;
	_export: unknown;
	_state: {
		addLoreSkill: (name: string, bonus: number) => void;
		setPrioritySources: (sources: string[] | null) => void;
		setExhaustionRules: (rules: string) => void;
		setExhaustion: (level: number) => void;
		getConditions: () => ConditionIdentity[];
		getAdvantageState: (target: string) => {advantage: boolean; sources: string[]};
		setCustomModifier: (type: string, value: number) => void;
	};
	_renderSkills: () => void;
	saveCharacter: () => Promise<boolean>;
}

export class LoreConditionsPage {
	readonly dialog: Locator;
	readonly confirm: Locator;
	readonly cancel: Locator;
	readonly search: Locator;

	constructor (readonly page: Page) {
		this.dialog = page.getByRole("dialog", {name: /Add Condition/});
		this.confirm = this.dialog.getByRole("button", {name: /Select Condition|^Apply /});
		this.cancel = this.dialog.getByRole("button", {name: "Cancel", exact: true});
		this.search = this.dialog.locator("input[type=text]");
	}

	async fixture (priority: string[] | null, night: boolean) {
		await this.page.goto("/charactersheet.html");
		await this.ready();
		await new CharacterSheetPage(this.page).spawnSavedCharacter("fighter/champion/1/human", "Lore condition regression");
		await this.page.evaluate(async ({priority, night}) => {
			const app = Reflect.get(globalThis, "charSheet") as LoreConditionsApp;
			app._state.addLoreSkill("Heraldry of the Western Marches", 8);
			app._state.setPrioritySources(priority);
			app._state.setExhaustionRules("2024");
			app._state.setExhaustion(1);
			app._renderSkills();
			document.documentElement.classList.toggle("ve-night-mode", night);
			document.documentElement.classList.toggle("ve-night-mode--standard", night);
			if (!await app.saveCharacter()) throw new Error("Fixture persistence failed");
		}, {priority, night});
	}

	async ready () {
		await this.page.waitForFunction(() => {
			const app = Reflect.get(globalThis, "charSheet") as LoreConditionsApp | undefined;
			return !!app?._export && !!app._currentCharacterId;
		});
		await expect(this.page.locator("#charsheet-loading-overlay")).toHaveCount(0);
	}

	async settle () {
		await this.dialog.evaluate(async el => {
			await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
			await Promise.allSettled(el.getAnimations({subtree: true}).map(animation => animation.finished));
		});
	}

	async open (combat = false) {
		if (combat) {
			const sheet = new CharacterSheetPage(this.page);
			await sheet.switchToTab(sheet.tabCombat);
			await this.page.locator("#charsheet-combat-add-condition").click();
		} else {
			await this.page.locator("#charsheet-btn-add-condition").click();
		}
		await expect(this.dialog).toBeVisible();
		await expect(this.dialog.locator(".charsheet__conditions-modal-body")).toBeVisible();
		await this.settle();
		await this.expectActionsReachable();
	}

	async expectReachable (control: Locator, label: string) {
		const geometry = await control.evaluate(el => {
			const box = el.getBoundingClientRect();
			const centre = {x: box.left + box.width / 2, y: box.top + box.height / 2};
			const vv = window.visualViewport;
			const viewport = {left: vv?.offsetLeft ?? 0, top: vv?.offsetTop ?? 0, width: vv?.width ?? innerWidth, height: vv?.height ?? innerHeight};
			const clipped = [];
			for (let ancestor = el.parentElement; ancestor; ancestor = ancestor.parentElement) {
				const style = getComputedStyle(ancestor);
				const rect = ancestor.getBoundingClientRect();
				const left = rect.left + ancestor.clientLeft;
				const top = rect.top + ancestor.clientTop;
				const paint = /paint|strict|content/.test(style.contain);
				if (((paint || /^(auto|scroll|hidden|clip)$/.test(style.overflowX)) && (centre.x < left || centre.x > left + ancestor.clientWidth))
					|| ((paint || /^(auto|scroll|hidden|clip)$/.test(style.overflowY)) && (centre.y < top || centre.y > top + ancestor.clientHeight))) clipped.push(ancestor.className);
			}
			const hit = document.elementFromPoint(centre.x, centre.y);
			return {left: box.left, right: box.right, top: box.top, bottom: box.bottom, viewport, clipped, hit: el === hit || el.contains(hit)};
		});
		console.log(`${label}: ${JSON.stringify(geometry)}`);
		expect(geometry.left, label).toBeGreaterThanOrEqual(geometry.viewport.left);
		expect(geometry.right, label).toBeLessThanOrEqual(geometry.viewport.left + geometry.viewport.width);
		expect(geometry.top, label).toBeGreaterThanOrEqual(geometry.viewport.top);
		expect(geometry.bottom, label).toBeLessThanOrEqual(geometry.viewport.top + geometry.viewport.height);
		expect(geometry.clipped, label).toEqual([]);
		expect(geometry.hit, label).toBe(true);
	}

	async expectActionsReachable () {
		await this.settle();
		await this.expectReachable(this.confirm, "Apply before user click");
		await this.expectReachable(this.cancel, "Cancel before user click");
	}

	async choose (name: string, source: string) {
		const choice = this.dialog.locator(`[data-condition-name="${name}"][data-condition-source="${source}"]`);
		await choice.click();
		await expect(this.confirm).toBeEnabled();
		return choice;
	}

	async expectSourceControlsReachable () {
		const source = this.dialog.locator(".charsheet__source-multiselect-btn");
		await source.click();
		const menu = this.dialog.locator(".charsheet__source-multiselect-dropdown.open");
		await expect(menu).toBeVisible();
		await this.settle();
		const actions = menu.locator(".charsheet__source-action-btn");
		for (let index = 0; index < await actions.count(); index++) await this.expectReachable(actions.nth(index), `source action ${index}`);
		await menu.locator("[data-action=all]").click();
		const rows = menu.locator(".charsheet__source-multiselect-item");
		for (let index = 0; index < await rows.count(); index++) {
			await rows.nth(index).scrollIntoViewIfNeeded();
			await this.expectReachable(rows.nth(index), `source row ${index} after internal scroll`);
		}
		await this.expectReachable(this.search, "search closes the source popover");
		await this.search.click();
		await expect(menu).not.toBeVisible();
		await expect(source).toHaveAttribute("aria-expanded", "false");
	}

	async selectionLifecycle (source: string) {
		await this.choose("Poisoned", source);
		await this.search.fill("Blinded");
		await expect(this.confirm).toBeDisabled();
		await expect(this.confirm).toHaveText("Select Condition");
		await this.search.fill("Poisoned");
		await this.choose("Poisoned", source);
		await this.search.fill("Poison");
		await expect(this.dialog.locator(".charsheet__condition-item.selected")).toHaveCount(1);
		await this.search.focus();
		await this.expectActionsReachable();
	}

	async applyAndReload (source: string) {
		await this.expectActionsReachable();
		await this.confirm.click();
		await expect(this.dialog).toHaveCount(0);
		await expect.poll(() => this.conditions()).toEqual([{name: "Poisoned", source}]);
		await this.page.reload();
		await this.ready();
		expect(await this.conditions()).toEqual([{name: "Poisoned", source}]);
	}

	async doubleClickAndReload () {
		await this.search.fill("Poisoned");
		const choice = this.dialog.locator("[data-condition-name=\"Poisoned\"][data-condition-source=\"XPHB\"]");
		await choice.dblclick();
		await expect(this.dialog).toHaveCount(0);
		await expect.poll(() => this.conditions()).toEqual([{name: "Poisoned", source: "XPHB"}]);
		await this.page.reload();
		await this.ready();
		expect(await this.conditions()).toEqual([{name: "Poisoned", source: "XPHB"}]);
	}

	async conditions () {
		return this.page.evaluate(() => (Reflect.get(globalThis, "charSheet") as LoreConditionsApp)._state.getConditions());
	}

	async spellOverlap ({manual}: {manual: boolean}) {
		await this.page.route(url => !["localhost", "127.0.0.1"].includes(url.hostname), route => route.abort());
		await this.page.route("**/homebrew/index.json", route => route.fulfill({json: {toImport: []}}));
		const casting = new SpellMaterialsPage(this.page);
		const sheet = casting.simulacrum.sheet;
		await sheet.goto();
		await this.ready();
		await sheet.spawnSavedCharacter(JSON.stringify({
			classes: [{name: "Wizard", source: "XPHB", level: 7}],
			race: "Human", background: "Sage", seed: "independent-invisibility",
		}), "Invisible caster");
		await casting.simulacrum.prepareSpell("Greater Invisibility", "XPHB");
		if (manual) {
			await sheet.switchToTab(sheet.tabOverview);
			await this.open();
			await this.choose("Invisible", "XPHB");
			await this.confirm.click();
			await expect(this.dialog).toHaveCount(0);
			await this.expectInvisible(true);
		}
		await casting.cast("Greater Invisibility");
		const apply = this.page.getByRole("button", {name: /Apply Greater Invisibility to Self/});
		await expect(apply).toBeVisible();
		await sheet.switchToTab(sheet.tabOverview);
		await this.expectInvisible(manual);
		await apply.click();
		const active = this.page.locator("#charsheet-active-states");
		await expect(active).toContainText("Grants: Invisible");
		await this.expectInvisible(true);
		if (!manual) {
			await active.locator(".charsheet__end-concentration-btn").click();
			await expect(active).not.toContainText("Greater Invisibility");
			await this.expectInvisible(false);
			return;
		}
		await active.getByRole("button", {name: "End Spell", exact: true}).click();
		await expect(active).not.toContainText("Grants: Invisible");
		await this.expectInvisible(true);
		await sheet.reloadCharacterSheet();
		await this.ready();
		await expect(active).not.toContainText("Grants: Invisible");
		await this.expectInvisible(true);
		await this.page.locator("#charsheet-conditions .charsheet__condition-remove").click();
		await this.expectInvisible(false);
	}

	private async expectInvisible (active: boolean) {
		const badge = this.page.locator("#charsheet-conditions .charsheet__condition-badge").filter({hasText: "Invisible"});
		await expect(badge).toHaveCount(active ? 1 : 0);
		await expect(this.page.locator('#charsheet-combat-conditions [data-condition-name="Invisible"][data-condition-source="XPHB"]')).toHaveCount(active ? 1 : 0);
		if (active) await expect(badge.locator(".charsheet__condition-source-badge")).toHaveText("PHB'24");
		const attack = await this.page.evaluate(() => (Reflect.get(globalThis, "charSheet") as LoreConditionsApp)._state.getAdvantageState("attack"));
		expect(attack.advantage).toBe(active);
		expect(attack.sources.filter(name => name === "Invisible")).toHaveLength(active ? 1 : 0);
	}

	async cancelAndEscape () {
		await this.choose("Poisoned", "XPHB");
		await this.search.focus();
		await this.page.keyboard.press("Escape");
		await expect(this.dialog).toHaveCount(0);
		await expect.poll(() => this.conditions()).toEqual([]);
		await expect(this.page.locator("#charsheet-btn-add-condition")).toBeFocused();
		await this.open();
		await this.cancel.click();
		await expect(this.dialog).toHaveCount(0);
		expect(await this.conditions()).toEqual([]);
		await this.open();
	}

	async expectLoreLayout () {
		const lore = this.page.locator(".charsheet__lore-skill-row");
		await expect(lore.locator(".charsheet__lore-skill-mod")).toHaveText("+10(+8)");
		await expect(lore.locator(".charsheet__lore-skill-passive")).toHaveText("20");
		expect(await lore.evaluate(el => {
			const modifier = el.querySelector(".charsheet__lore-skill-mod")!.getBoundingClientRect();
			const passive = el.querySelector(".charsheet__lore-skill-passive")!.getBoundingClientRect();
			return {overflow: el.scrollWidth > el.clientWidth + 1, overlaps: modifier.right > passive.left + 1};
		})).toEqual({overflow: false, overlaps: false});
	}
}
