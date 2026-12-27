import {expect, type Page} from "@playwright/test";
import {CharacterSheetPage} from "./CharacterSheetPage";

type Character = {
	id: string;
	hp: {current: number; max: number; temp: number};
	gameTime: {minute: number};
	hitDice: Record<string, {current: number}>;
	spellcasting: {spellSlots: Record<string, {current: number}>; pactSlots: {current: number}};
	resources: {name: string; current: number}[];
	inventory: {id: string; item: {chargesCurrent: number}}[];
};
interface RestState {
	_data: Character;
	setName(name: string): void;
	addClass(cls: {name: string; source: string; level: number}): void;
	addResource(pool: object): void;
	addItem(item: object): void;
	getMaxHp(): number;
	setHp(current: number, max: number, temp: number): void;
	setSpellSlots(level: number, max: number, current: number): void;
	setPactSlots(slots: {level: number; max: number; current: number}): void;
}
type Scope = typeof globalThis & {
	CharacterSheetState: new (options: {isDetached: boolean}) => RestState;
	charSheet: {getState(): RestState; addCharacter(state: RestState): Promise<boolean>; saveCharacter(): Promise<boolean>; renderCharacter(): void};
	StorageUtil: {pGet(key: string): Promise<Character[]>; pSet(key: string, value: unknown): Promise<void>};
	RollerUtil: {randomise(max: number, min?: number): number};
	restRolls: number;
};

/** Real dialog controls on a synthetic saved caster, never the direct-rest shortcut. */
export class RestRecoveryPage {
	readonly sheet: CharacterSheetPage;
	constructor (readonly page: Page) {
		this.sheet = new CharacterSheetPage(page);
	}

	get modal () { return this.page.getByRole("dialog").filter({has: this.page.locator(".charsheet__rest-preview")}); }
	get preview () { return this.modal.locator(".charsheet__rest-preview"); }
	get result () { return this.page.locator(".charsheet__rest-result").first(); }
	get undo () { return this.page.locator("#charsheet-btn-undo-rest"); }
	get healing () { return this.modal.locator(".charsheet__rest-healing-value"); }

	async seed () {
		await this.sheet.goto();
		await this.page.waitForFunction(() => Boolean((globalThis as Scope).charSheet));
		await this.page.evaluate(async () => {
			const scope = globalThis as Scope;
			const character = new scope.CharacterSheetState({isDetached: true});
			character.setName("Rest proof");
			character.addClass({name: "Bard", source: "PHB", level: 1});
			character.addClass({name: "Warlock", source: "PHB", level: 1});
			if (!await scope.charSheet.addCharacter(character)) throw new Error("Could not create the rest fixture");
			const state = scope.charSheet.getState();
			state.setHp(state.getMaxHp() - 1, state.getMaxHp(), 3);
			state.setSpellSlots(1, 2, 0);
			state.setPactSlots({max: 1, current: 0, level: 1});
			state.addResource({name: "Camp reserve", current: 0, max: 3, shortRestRecovery: 1, recharge: "long"});
			for (const [id, name, recharge, rechargeAmount] of [
				["roll", "Amber wand", "restShort", "1d6"],
				["fixed", "Dusk wand", "dusk", "2"],
				["bad", "Unverified relic with a long unbroken label: DifficultToReadWithoutWrapping", "restShort", "special"],
			]) state.addItem({id, name, source: "TST", type: "WD", _isCustom: true, charges: 5, chargesCurrent: 4, recharge, rechargeAmount});
			scope.charSheet.renderCharacter();
			if (!await scope.charSheet.saveCharacter()) throw new Error("Could not save the rest fixture");
			scope.restRolls = 0;
			const original = scope.RollerUtil.randomise.bind(scope.RollerUtil);
			scope.RollerUtil.randomise = (max, min) => {
				if (max !== 6) return original(max, min);
				scope.restRolls++;
				return 3;
			};
		});
		await this.sheet.switchToTab(this.sheet.tabOverview);
	}

	async balances (stored = false) {
		return this.page.evaluate(async fromStorage => {
			const scope = globalThis as Scope;
			const live = scope.charSheet.getState()._data;
			const data = fromStorage ? (await scope.StorageUtil.pGet("charsheet-characters")).find(row => row.id === live.id) : live;
			if (!data) throw new Error(`Missing saved character ${live.id}`);
			return {
				id: data.id,
				hp: data.hp.current,
				temp: data.hp.temp,
				dice: data.hitDice.d8.current,
				minute: data.gameTime.minute,
				slot: data.spellcasting.spellSlots[1].current,
				pact: data.spellcasting.pactSlots.current,
				reserve: data.resources.find(row => row.name === "Camp reserve")?.current,
				charges: ["roll", "fixed", "bad"].map(id => data.inventory.find(row => row.id === id)?.item.chargesCurrent),
			};
		}, stored);
	}

	async rolls () { return this.page.evaluate(() => (globalThis as Scope).restRolls); }

	async open (kind: "short" | "long") {
		await (kind === "short" ? this.sheet.btnShortRest : this.sheet.btnLongRest).press("Enter");
		await expect(this.preview).toBeVisible();
	}

	async rollDie () {
		await this.modal.getByRole("button", {name: "🎲 Roll", exact: true}).first().press("Enter");
		await expect(this.healing).toContainText("+1 HP");
		await expect(this.modal.locator(".charsheet__rest-die-draft").first()).toContainText("Last roll:");
	}

	async inspect () {
		const summary = this.preview.locator("summary").filter({hasText: "Won’t recover"});
		await summary.press("Enter");
		await expect(summary).toBeFocused();
		await expect(this.preview.getByText("Level 1 slots", {exact: true})).toBeVisible();
		await expect(this.healing).toContainText("+1 HP");
	}

	async cancel () {
		await this.page.keyboard.press("Escape");
		await expect(this.modal).toBeHidden();
		await expect(this.sheet.btnShortRest).toBeFocused();
	}

	async finish () {
		await this.modal.getByRole("button", {name: /Finish (Short|Long) Rest/}).tap();
		await expect(this.modal).toBeHidden();
		await expect(this.result).toContainText("Saved");
		await this.page.setViewportSize({width: 1280, height: 844});
	}

	async dismissNotifications () {
		const close = this.page.getByRole("button", {name: /Close notification/});
		await close.evaluateAll((buttons: HTMLButtonElement[]) => buttons.forEach(button => button.click()));
		await expect(close).toHaveCount(0);
	}

	async failUndoSave () {
		await this.page.evaluate(() => {
			const storage = (globalThis as Scope).StorageUtil;
			const original = storage.pSet;
			storage.pSet = async (key, value) => {
				if (key !== "charsheet-characters") return original.call(storage, key, value);
				storage.pSet = original;
				throw new Error("Simulated rest write failure");
			};
		});
		await this.undo.press("Enter");
		await expect(this.page.locator(".toast__wrp-content").filter({hasText: "Undo was not confirmed"})).toBeVisible();
		await expect(this.page.locator(".toast__wrp-content").filter({hasText: /rest undone/i})).toHaveCount(0);
		await expect(this.undo).toBeVisible();
	}

	async reload (id: string) {
		await this.page.reload({waitUntil: "domcontentloaded"});
		await this.page.waitForFunction(() => Boolean((globalThis as Scope).charSheet));
		await this.sheet.expectSelectedCharacter(id);
	}

	async checkLayout (width: number, night: boolean, path: string) {
		await this.page.setViewportSize({width, height: 844});
		await this.page.evaluate(({night, width}) => {
			const root = document.documentElement;
			root.classList.toggle("ve-night-mode", night);
			root.classList.toggle("ve-night-mode--standard", night);
			const size = width === 320 ? 130 : 100;
			root.style.fontSize = `${size}%`;
			root.style.setProperty("--cs-text-scale", String(size / 100));
			document.body.dataset.textsize = String(size);
		}, {width, night});
		await this.modal.locator(".ve-ui-modal__scroller").evaluate(element => { element.scrollTop = 0; });
		await this.page.screenshot({path, animations: "disabled"});
		const failures = await this.modal.evaluate(root => {
			const bounds = root.getBoundingClientRect();
			const issues: string[] = [];
			if (bounds.left < -1 || bounds.right > innerWidth + 1) issues.push("modal bounds");
			for (const el of root.querySelectorAll<HTMLElement>(".ve-ui-modal__scroller, .charsheet__rest-modal, .charsheet__rest-line, .charsheet__hit-die-row, .charsheet__modal-footer, button, summary")) {
				if (!el.offsetHeight) continue;
				if (el.scrollWidth > el.clientWidth + 1) issues.push(`${el.className} overflows`);
				if (innerWidth <= 390 && el.matches(".charsheet__modal-footer button, .charsheet__hit-die-row button, summary") && el.offsetHeight < 44) issues.push(`${el.className} too small`);
			}
			return issues;
		});
		expect(failures).toEqual([]);
	}
}
