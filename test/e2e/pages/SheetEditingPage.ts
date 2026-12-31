import {readFileSync} from "node:fs";
import {expect, type Page} from "@playwright/test";
import {CharacterFirstVisitPage} from "./CharacterFirstVisitPage";

type Row = {id: string; name: string; hp: {current: number; temp: number}};
type Store = {
	pGet(key: string): Promise<Row[]>;
	pSet(key: string, data: unknown): Promise<void>;
	syncGet(key: string): Row | null;
	pSetFromDump(dump: Record<string, unknown>): Promise<void>;
};

export class SheetEditingPage extends CharacterFirstVisitPage {
	get current () { return this.page.locator("#charsheet-ipt-hp-current"); }
	get temp () { return this.page.locator("#charsheet-ipt-hp-temp"); }
	get status () { return this.page.locator("#charsheet-control-status"); }
	get request () { return this.page.locator("#charsheet-control-action"); }
	get consent () { return this.page.getByRole("dialog", {name: "Editing request"}); }
	get undo () { return this.page.locator('[data-charsheet-hp-intake-host="overview"] [data-charsheet-dmg-role="undo"]'); }

	static async seed (reader: Page, namesake = false, textSize = 100) {
		await reader.context().route("**/homebrew/index.json", route => route.fulfill({json: {toImport: []}}));
		await reader.goto("/index.html");
		await reader.waitForFunction(() => !!Reflect.get(globalThis, "StorageUtil"));
		await reader.evaluate(async ({same, textSize}) => {
			localStorage.setItem("charsheet-text-size", String(textSize));
			const store = Reflect.get(globalThis, "StorageUtil") as Store;
			await store.pSet("charsheet-characters", ["rowan", "mira"].map(id => ({
				id, name: same || id === "rowan" ? "Rowan" : "Mira",
				classes: [{name: "Fighter", source: "PHB", level: 1}],
				abilities: {str: 16, dex: 14, con: 14, int: 10, wis: 12, cha: 8},
				hp: {current: 11, max: 12, temp: 0}, future: {id},
			})));
		}, {same: namesake, textSize});
		return new SheetEditingPage(reader);
	}

	async tab (id = "") {
		const sheet = new SheetEditingPage(await this.page.context().newPage());
		await sheet.visit(id ? `?id=${id}` : "");
		return sheet;
	}

	async role (id: string, role: "editor" | "viewer" | "unavailable") {
		await expect(this.page.locator(".charsheet-page")).toHaveAttribute("data-cs-role", role);
		await expect(this.selector).toHaveValue(id);
		await expect(this.current).toBeEnabled({enabled: role === "editor"});
		if (role !== "editor") await expect(this.status).toContainText("View only");
	}

	async overlapDamage (amount: string) {
		const amountField = this.page.locator('[data-charsheet-hp-intake-host="overview"] [data-charsheet-dmg-role="amount"]');
		await amountField.fill(amount);
		await this.page.locator('[data-charsheet-hp-intake-host="overview"] [data-charsheet-dmg-role="damage"]').click();
		await expect(this.undo).toBeVisible();
	}

	async edit (field: "current" | "temp", hp: string) {
		await this[field].fill(hp);
		await this[field].press("Tab");
	}

	async hp () {
		return this.page.evaluate(async () => {
			const store = Reflect.get(globalThis, "StorageUtil") as Store;
			return (await store.pGet("charsheet-characters")).map(({id, hp}) => [id, hp.current, hp.temp]);
		});
	}

	async rescue () {
		return this.page.evaluate(() => (Reflect.get(globalThis, "StorageUtil") as Store).syncGet("charsheet-active-mirror__rowan"));
	}

	async attemptViewerEdit () {
		await expect(this.temp).toBeDisabled();
		await this.page.keyboard.press("Control+Shift+P");
		await expect(this.page.locator(".charsheet-page")).not.toHaveClass(/charsheet--play-mode/);
		await this.temp.dispatchEvent("change");
		return this.page.evaluate(async () => {
			const app = Reflect.get(globalThis, "charSheet");
			app._mirrorCurrentCharacterOnUnload();
			return {saved: await app.saveCharacter(), temp: app.getState().getTempHp()};
		});
	}

	async download () {
		const [file] = await Promise.all([
			this.page.waitForEvent("download"),
			this.page.locator("#charsheet-control-export").click(),
		]);
		return JSON.parse(readFileSync(await file.path(), "utf8"));
	}

	async phone (width: number, night: boolean) {
		await this.page.setViewportSize({width, height: 720});
		await this.page.evaluate(dark => {
			document.documentElement.classList.toggle("ve-night-mode", dark);
		}, night);
		await this.request.scrollIntoViewIfNeeded();
		await expect(this.request).toBeInViewport({ratio: 1});
		await expect(this.page.locator("#charsheet-control-export")).toBeInViewport({ratio: 1});
		expect(await this.status.evaluate(el => el.parentElement!.scrollWidth <= el.parentElement!.clientWidth + 1)).toBe(true);
	}

	async noLocks () {
		await this.page.context().addInitScript(() => Object.defineProperty(navigator, "locks", {value: undefined}));
	}

	async holdPortrait () {
		await this.page.evaluate(() => {
			const scope = window as Window & {finishPortrait?: () => void};
			FileReader.prototype.readAsDataURL = function () {
				scope.finishPortrait = () => Reflect.apply(this.onload!, this, [{target: {result: "data:image/png;base64,AA=="}}]);
			};
		});
		await this.page.locator("#charsheet-portrait-input").setInputFiles({
			name: "delayed.png", mimeType: "image/png", buffer: Buffer.from([0]),
		});
		await this.page.waitForFunction(() => !!Reflect.get(window, "finishPortrait"));
	}

	async finishPortrait () {
		return this.page.evaluate(() => {
			Reflect.get(window, "finishPortrait")();
			return Reflect.get(window, "charSheet").getState().toJson().appearance?.portraitUrl || null;
		});
	}

	async sendRope () {
		await this.page.evaluate(async () => {
			const {CharacterSheetItemTransfer} = await import(new URL("./js/charactersheet/charactersheet-item-transfer.js", location.href).href);
			await CharacterSheetItemTransfer.pQueue({characterId: "rowan", item: {name: "Rope", source: "PHB", type: "G"}});
		});
	}

	async transfers () {
		return this.page.evaluate(async () => {
			const store = Reflect.get(globalThis, "StorageUtil");
			const roster = await store.pGet("charsheet-characters");
			const row = roster.find((row: Row) => row.id === "rowan");
			return {
				queue: await store.pGet("charsheet-item-transfers"),
				receipts: row._appliedItemTransferIds?.length,
				units: row.inventory?.map((entry: {quantity: number}) => entry.quantity),
			};
		});
	}

	async rejectNextWrite () {
		await this.page.evaluate(() => {
			const store = Reflect.get(globalThis, "StorageUtil") as Store;
			const save = store.pSet.bind(store);
			store.pSet = async (key, value) => {
				if (key !== "charsheet-characters") return save(key, value);
				store.pSet = save;
				throw new Error("Interrupted write");
			};
		});
	}

	async loseStorageOnce () {
		await this.page.evaluate(() => {
			const store = Reflect.get(globalThis, "StorageUtil");
			const check = store.pIsAsyncFake.bind(store);
			store.pIsAsyncFake = async () => {
				store.pIsAsyncFake = check;
				return true;
			};
		});
	}

	async restoreRefused () {
		return this.page.evaluate(async () => {
			const store = Reflect.get(globalThis, "StorageUtil") as Store;
			try {
				await store.pSetFromDump({"charsheet-characters": []});
				return "";
			} catch (error) { return String(error); }
		});
	}

	async interruptSave () {
		await this.page.evaluate(() => {
			const store = Reflect.get(globalThis, "StorageUtil") as Store;
			const save = store.pSet.bind(store);
			store.pSet = (key, value) => key === "charsheet-characters" ? new Promise<void>(() => {}) : save(key, value);
		});
		await this.edit("current", "6");
		await expect(this.indicator).toHaveAttribute("title", "Saving...");
		await this.page.close();
	}
}
