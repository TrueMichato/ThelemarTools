import {readFileSync} from "node:fs";
import {expect, type Locator, type Page} from "@playwright/test";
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
	get header () { return this.page.locator("#charsheet-header"); }
	get headerMore () { return this.header.getByRole("button", {name: "More", exact: true}); }
	get secondary () { return this.page.locator("#charsheet-header-secondary"); }
	get create () { return this.start.getByRole("button", {name: "Create character", exact: true}); }
	get file () { return this.start.getByRole("button", {name: "Import file"}); }
	get blank () { return this.start.getByRole("button", {name: "Start with a blank sheet"}); }
	get resume () { return this.start.getByRole("button", {name: /^Resume /}); }
	get reopen () { return this.start.getByRole("checkbox", {name: "Reopen my last character"}); }
	get settings () { return this.page.getByRole("dialog", {name: /Sheet Settings/}); }
	get indicator () { return this.page.locator("#charsheet-save-indicator"); }
	get selector () { return this.page.locator("#charsheet-sel-character"); }
	get characters () { return this.page.getByRole("button", {name: "Characters", exact: true}); }
	get library () { return this.page.getByRole("dialog", {name: "Characters", exact: true}); }
	get search () { return this.library.getByRole("searchbox", {name: "Search by name or class"}); }
	get libraryReopen () { return this.library.getByRole("checkbox", {name: "Reopen my last character"}); }
	get deleteDialog () { return this.page.getByRole("dialog", {name: "Delete Character", exact: true}); }
	get name () { return this.page.locator("#charsheet-ipt-name"); }
	get builderName () { return this.page.locator("#builder-name-step"); }
	get tabs () { return this.page.locator("#charsheet-tabs"); }
	get books () { return this.page.getByRole("region", {name: "Book loading"}); }
	get retryBooks () { return this.books.getByRole("button", {name: "Retry"}); }
	get unavailable () { return this.page.getByRole("dialog", {name: "Class rules unavailable"}); }
	get closeUnavailable () { return this.unavailable.getByRole("button", {name: "Close", exact: true}); }

	libraryAction (label: "Open" | "Duplicate" | "Export" | "Delete", id: string) {
		return this.library.locator(`li[data-character-id="${id}"]`).getByRole("button", {name: new RegExp(`^${label} `)});
	}

	async seedLibrary (textSize = 100, {openFirst = true} = {}) {
		const name = `Rowan ${"Windwalker".repeat(12)}`;
		const rows = ["Fighter", "Wizard"].map((cls, index) => ({
			id: `hero-${index}`, name, classes: [{name: cls, source: "PHB", level: index + 1}],
			_savedAt: 1700000000000 + index * 60000, future: {keep: index},
		}));
		await this.page.evaluate(async ({rows, textSize}) => {
			const storage = Reflect.get(globalThis, "StorageUtil") as {pSet(key: string, data: unknown): Promise<void>};
			await storage.pSet("charsheet-characters", rows);
			localStorage.setItem("charsheet-text-size", String(textSize));
		}, {rows, textSize});
		if (openFirst) {
			await this.visit("?id=hero-0");
			await expect(this.selector).toHaveValue("hero-0");
		}
		return rows;
	}

	async replaceSavedRow (id: string) {
		await this.page.evaluate(async id => {
			const storage = Reflect.get(globalThis, "StorageUtil") as {
				pGet(key: string): Promise<{id: string; name: string}[]>;
				pSet(key: string, data: unknown): Promise<void>;
			};
			const rows = await storage.pGet("charsheet-characters");
			await storage.pSet("charsheet-characters", rows.map(row => row.id === id ? {...row, name: "Restored"} : row));
		}, id);
	}

	async addRecoveryAndPendingItem (id: string) {
		return this.page.evaluate(async id => {
			const storage = Reflect.get(globalThis, "StorageUtil") as {
				pGet(key: string): Promise<{id: string; _savedAt: number}[]>;
				syncSet(key: string, value: unknown): void;
			};
			const row = (await storage.pGet("charsheet-characters")).find(row => row.id === id);
			if (!row) throw new Error("Missing library fixture");
			const rescue = {...row, name: "Rescued Rowan", future: {keep: "newer data"}, _savedAt: row._savedAt + 1};
			storage.syncSet(`charsheet-active-mirror__${id}`, rescue);
			const {CharacterSheetItemTransfer} = await import(new URL("./js/charactersheet/charactersheet-item-transfer.js", location.href).href);
			const transfer = await CharacterSheetItemTransfer.pQueue({characterId: id, item: {name: "Rope", source: "PHB", type: "G"}});
			return {rescue, transfer};
		}, id);
	}

	async readRecoveryAndQueue (id: string) {
		return this.page.evaluate(async id => {
			const storage = Reflect.get(globalThis, "StorageUtil") as {pGet(key: string): Promise<unknown>; syncGet(key: string): unknown};
			return {rescue: storage.syncGet(`charsheet-active-mirror__${id}`), queue: await storage.pGet("charsheet-item-transfers")};
		}, id);
	}

	async expectLibraryControlReachable (control: Locator) {
		await this.importer.settle(this.library);
		await control.scrollIntoViewIfNeeded();
		const geometry = await this.importer.measureAction(control);
		expect(geometry.inViewport && geometry.hit).toBe(true);
		expect(geometry.ancestors.filter(el => el.clipped)).toEqual([]);
		expect(geometry.height).toBeGreaterThanOrEqual(44);
		expect(await this.library.evaluate(el => [el, ...el.querySelectorAll(".ve-ui-modal__scroller, .charsheet__library-row")]
			.every(node => node.scrollWidth <= node.clientWidth + 1))).toBe(true);
	}

	async downloadFromLibrary (id: string) {
		const [download] = await Promise.all([
			this.page.waitForEvent("download"),
			this.libraryAction("Export", id).press("Enter"),
		]);
		return JSON.parse(readFileSync(await download.path(), "utf8")) as unknown;
	}

	async openSettings () {
		if (await this.headerMore.getAttribute("aria-expanded") === "false") await this.headerMore.click();
		await expect(this.secondary).toHaveCSS("opacity", "1");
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
		for (const button of [this.characters, this.create, this.file, this.blank]) {
			await expect(button).toBeInViewport({ratio: 1});
			expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(44);
		}
		expect(await this.page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(this.page.viewportSize()!.width);
	}

	// macOS WebKit uses Option+Tab for full keyboard access, including buttons.
	get tabKey () {
		return process.platform === "darwin" && this.page.context().browser()?.browserType().name() === "webkit" ? "Alt+Tab" : "Tab";
	}

	async expectDesktopStartOrder ({hasResume = false} = {}) {
		await expect(this.start.getByRole("heading", {name: "Start your character"})).toBeVisible();
		await expect(this.start.getByText(/guided builder/)).toBeVisible();
		await expect(this.tabs).toBeVisible();
		await expect(this.name).toBeVisible();

		// Site navigation and optional notices can change the number of stops before the Sheet.
		for (let i = 0; i < 50; i++) {
			await this.page.keyboard.press(this.tabKey);
			if (await this.header.locator(":focus").count()) break;
		}
		const stops = [
			...(hasResume ? [this.resume] : []),
			this.create, this.file, this.blank, this.reopen, this.selector, this.characters,
			...["New character", "Duplicate character", "Delete character"].map(name => this.header.getByRole("button", {name, exact: true})),
			this.header.locator(".charsheet__xp-edit-toggle"),
			...["levelup", "multiclass", "quickbuild"].map(id => this.header.locator(`#charsheet-btn-${id}`)),
		];
		for (const stop of stops) {
			await expect(stop).toBeFocused();
			await this.page.keyboard.press(this.tabKey);
		}
	}

	async expectStartFit () {
		await expect.poll(() => this.start.evaluate(start => {
			const bounds = start.getBoundingClientRect();
			return [start, ...start.querySelectorAll("h2, p, button, small, label, a")].filter(el => {
				const box = el.getBoundingClientRect();
				return box.width && (box.left < Math.max(0, bounds.left) - 1 || box.right > Math.min(innerWidth, bounds.right) + 1
					|| el.scrollWidth > el.clientWidth + 1);
			}).map(el => el.outerHTML);
		})).toEqual([]);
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
