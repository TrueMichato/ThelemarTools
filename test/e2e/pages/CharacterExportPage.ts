import {readFile} from "node:fs/promises";
import {expect, type Page} from "@playwright/test";
import {CharacterSheetPage} from "./CharacterSheetPage";

export class CharacterExportPage {
	constructor (readonly page: Page) {}

	async readJsonExport (name: string, backstory: string) {
		await this.page.route("**/homebrew/index.json", route => route.fulfill({json: {toImport: []}}));
		const sheet = new CharacterSheetPage(this.page);
		await sheet.goto();
		await sheet.runStateTransaction([
			{method: "setName", args: [name]},
			{method: "setNote", args: ["backstory", backstory]},
		], {restore: false});

		const secondary = this.page.locator("#charsheet-header-secondary");
		if ((await secondary.getAttribute("class"))?.includes("charsheet__header-row--collapsed")) {
			await this.page.locator("#charsheet-btn-more").click();
		}
		await sheet.btnExport.click();
		const dialog = this.page.getByRole("dialog", {name: /Export Character$/});
		await dialog.getByText("Preview raw data", {exact: true}).click();
		const textarea = dialog.getByRole("textbox");
		await expect(textarea).toHaveJSProperty("readOnly", true);
		const preview = await textarea.inputValue();

		const copy = dialog.getByRole("button", {name: "Copy to Clipboard"});
		const download = dialog.getByRole("button", {name: "Download"});
		await dialog.getByRole("button", {name: "Print / PDF"}).click();
		await expect(textarea).toBeHidden();
		await expect(copy).toBeHidden();
		await expect(download).toBeHidden();
		await expect(dialog.getByRole("button", {name: /Quick Print/})).toBeVisible();
		await dialog.getByRole("button", {name: "JSON File"}).click();
		await expect(textarea).toHaveValue(preview);

		await copy.click();
		await expect(this.page.getByText("Character data copied to clipboard!", {exact: true})).toBeVisible();
		const clipboard = await this.page.evaluate(() => navigator.clipboard.readText());
		const pendingDownload = this.page.waitForEvent("download");
		await download.click();
		const file = await pendingDownload;
		const downloaded = await readFile(await file.path(), "utf8");
		return {preview, clipboard, downloaded, filename: file.suggestedFilename()};
	}
}
