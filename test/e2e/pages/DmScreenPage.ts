import {expect, type Locator, type Page} from "@playwright/test";

export class DmScreenPage {
	constructor (readonly page: Page) {}

	get board () { return this.page.locator(".dm-screen"); }
	get start () { return this.board.getByRole("group", {name: "Start your board"}); }
	get addPanels () { return this.board.getByRole("button", {name: /^Add panel,/}); }
	get dialog () { return this.page.getByRole("dialog", {name: /^Add (panel|tab)/}); }
	get addNotes () { return this.dialog.locator(".ve-ui-modal__row").filter({hasText: "Basic Text Box"}).getByRole("button", {name: "Add"}); }

	async open (width: number, height: number, save?: object) {
		await this.page.setViewportSize({width, height});
		await this.page.goto(`/dmscreen.html${save ? `#${encodeURIComponent(JSON.stringify(save))}` : ""}`);
		await this.waitForBoard();
	}

	async reload () {
		await this.page.reload();
		await this.waitForBoard();
	}

	private async waitForBoard () {
		await this.page.locator(".dm-screen-loading").waitFor({state: "hidden"});
	}

	async tab (reverse = false) {
		// macOS WebKit uses Option-Tab to include buttons and links in keyboard navigation.
		const fullKeyboard = process.platform === "darwin" && this.page.context().browser()?.browserType().name() === "webkit";
		await this.page.keyboard.press(`${reverse ? "Shift+" : ""}${fullKeyboard ? "Alt+" : ""}Tab`);
	}

	async tabTo (target: Locator, reverse = false) {
		await expect(target).toBeVisible();
		for (let i = 0; i < 50; ++i) {
			if (await target.evaluate(el => el === document.activeElement)) return;
			await this.tab(reverse);
		}
		await expect(target).toBeFocused();
	}

	async save () {
		return this.page.evaluate(async () => {
			const {DM_SCREEN} = globalThis as typeof globalThis & {
				DM_SCREEN: {
					pDoSaveStateNow (): Promise<void>;
					getSaveableState (): {w: number, h: number, sls: Record<string, {ps: {x: number, y: number, t: number}[]}>};
				};
			};
			await DM_SCREEN.pDoSaveStateNow();
			return DM_SCREEN.getSaveableState();
		});
	}
}
