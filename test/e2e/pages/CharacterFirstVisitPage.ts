import {readFileSync} from "node:fs";
import {expect, type Page} from "@playwright/test";
import {CharacterImportPage} from "./CharacterImportPage";

interface LocalSheet {
	_currentCharacterId: string;
	_isPristineCharacterDraft(): boolean;
	hasCurrentCharacter(): boolean;
	_readActiveCharacterMirror(id: string): {name: string} | null;
	saveCharacter(): Promise<boolean>;
}

export class CharacterFirstVisitPage {
	readonly importer: CharacterImportPage;

	constructor (readonly page: Page) {
		this.importer = new CharacterImportPage(page);
	}

	get start () { return this.page.locator(".charsheet-mobile__first-run"); }
	get create () { return this.start.getByRole("button", {name: "Create character", exact: true}); }
	get file () { return this.start.getByRole("button", {name: "Import file"}); }
	get blank () { return this.start.getByRole("button", {name: "Start with a blank sheet"}); }
	get resume () { return this.start.getByRole("button", {name: /^Resume /}); }
	get reopen () { return this.start.getByRole("checkbox", {name: "Reopen my last character"}); }
	get settings () { return this.page.getByRole("dialog", {name: /Sheet Settings/}); }
	get indicator () { return this.page.locator("#charsheet-save-indicator"); }
	get selector () { return this.page.locator("#charsheet-sel-character"); }
	get name () { return this.page.locator("#charsheet-ipt-name"); }
	get builderName () { return this.page.locator("#builder-name-step"); }
	get tabs () { return this.page.locator("#charsheet-tabs"); }
	get books () { return this.page.getByRole("region", {name: "Book loading"}); }
	get retryBooks () { return this.books.getByRole("button", {name: "Retry"}); }
	get unavailable () { return this.page.getByRole("dialog", {name: "Class rules unavailable"}); }
	get closeUnavailable () { return this.unavailable.getByRole("button", {name: "Close", exact: true}); }

	async openSettings () {
		const secondary = this.page.locator("#charsheet-header-secondary");
		if (await secondary.evaluate(el => el.classList.contains("charsheet__header-row--collapsed"))) {
			await this.page.locator("#charsheet-btn-more").click();
		}
		await expect(secondary).toHaveCSS("opacity", "1");
		await this.page.locator("#charsheet-btn-settings").click();
		await expect(this.settings).toBeVisible();
	}

	async downloadOriginal () {
		const [download] = await Promise.all([
			this.page.waitForEvent("download"),
			this.unavailable.getByRole("button", {name: "Download original JSON"}).tap(),
		]);
		return JSON.parse(readFileSync(await download.path(), "utf8")) as unknown;
	}

	async open (query = "") {
		const index = JSON.parse(readFileSync("homebrew/index.json", "utf8")) as {toImport: string[]};
		const toImport = index.toImport.filter(url => !url.startsWith("http"));
		await this.page.route("**/homebrew/index.json", route => route.fulfill({json: {toImport}}));
		await this.visit(query);
	}

	async visit (query = "") {
		await this.page.goto(`/charactersheet.html${query}`);
		await this.importer.waitForReady();
	}

	async read () {
		return this.page.evaluate(() => {
			const sheet = Reflect.get(globalThis, "charSheet") as LocalSheet;
			const id = sheet._currentCharacterId;
			return {id, active: sheet.hasCurrentCharacter(), pristine: sheet._isPristineCharacterDraft(), rescue: sheet._readActiveCharacterMirror(id)?.name};
		});
	}

	async expectPhoneStart () {
		await expect(this.start).toBeVisible();
		await expect(this.indicator).toHaveText("Not saved yet");
		await expect(this.tabs).toBeHidden();
		await expect(this.name).toBeHidden();
		await expect(this.page.locator(".charsheet-mobile__fab")).toBeHidden();
		await expect(this.page.locator("#charsheet-mobile-status")).toBeHidden();
		for (const button of [this.create, this.file, this.blank]) {
			await expect(button).toBeInViewport({ratio: 1});
			expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(44);
		}
		expect(await this.page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(this.page.viewportSize()!.width);
	}

	async editName (name: string) {
		await this.name.fill(name);
		await this.name.blur();
	}

	async explicitlySaveDraft () {
		expect(await this.page.evaluate(() => (Reflect.get(globalThis, "charSheet") as LocalSheet).saveCharacter())).toBe(true);
	}

	async rejectSaves () {
		await this.page.evaluate(() => {
			const storage = Reflect.get(globalThis, "StorageUtil") as {pSet: (key: string, value: unknown) => Promise<unknown>};
			const write = storage.pSet.bind(storage);
			storage.pSet = async (key, value) => {
				if (key === "charsheet-characters") throw new Error("Test: local roster unavailable");
				return write(key, value);
			};
		});
	}
}
