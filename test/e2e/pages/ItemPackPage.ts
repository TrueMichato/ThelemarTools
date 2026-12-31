import {readFile} from "node:fs/promises";
import {resolve} from "node:path";
import {expect, type Page} from "@playwright/test";

function file (value: unknown) {
	return {name: "sample.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(value))};
}

export class ItemPackPage {
	constructor (readonly page: Page) {}

	get error () { return this.page.locator("#error"); }
	get result () { return this.page.locator("#result"); }
	get incoming () { return this.page.locator("#incoming"); }
	get site () { return this.page.getByRole("link", {name: "ThelemarTools"}); }
	get navigation () { return this.page.getByRole("link", {name: "Item Pack Workspace", includeHidden: true}); }
	get status () { return this.page.getByRole("status"); }
	get approvals () { return this.page.getByRole("checkbox", {name: /^Omit /}); }
	get entries () { return this.field("Entries (JSON array)"); }
	get name () { return this.field("Name"); }
	get record () { return this.choice("Record"); }
	get confirmMaster () { return this.button("I saved this master"); }
	get revision () { return this.page.locator("#revision"); }
	get stats () { return this.page.locator("#composition-preview dl"); }
	get fields () { return this.page.locator("#fields"); }
	get quantity () { return this.field("Quantity (optional)"); }
	get bookReport () { return this.page.locator("#book-report"); }
	get bookError () { return this.page.locator("#book-error"); }
	get bookStatus () { return this.page.locator("#book-status"); }
	get bookFile () { return this.field("Book JSON"); }
	get spellFiles () { return this.field("Spell reference files (optional)"); }
	get subclassFiles () { return this.field("Subclass reference files (optional)"); }
	get speciesFiles () { return this.field("Species reference files (optional)"); }
	get itemFiles () { return this.field("Item reference files (optional)"); }
	get classFiles () { return this.field("Class reference files (optional)"); }
	get subclassSelection () { return this.page.locator("#subclass-selection"); }
	get searchFindings () { return this.field("Search findings"); }

	async showInspection () {
		const toggle = this.button("Inspect a book");
		await expect(toggle).toBeEnabled();
		await toggle.press("Enter");
		await expect(this.bookFile).toBeFocused();
	}

	async chooseBook (value: unknown) {
		await this.bookFile.setInputFiles(file(value));
		await expect(this.bookReport).toBeEmpty();
	}

	async bookSchemas (scenes?: string) {
		const details = this.page.locator("#book-schemas");
		if (await details.getAttribute("open") == null) await details.locator("summary").click();
		await this.field("Book brew schema folder").setInputFiles(resolve("node_modules/5etools-utils/schema/brew"));
		await this.field("Book scenes schema").setInputFiles(scenes ?? file({}));
		await expect(this.bookReport).toBeEmpty();
	}

	async inspect () {
		const run = this.button("Run inspection");
		await run.click();
		await expect(run).toBeEnabled({timeout: 30000});
	}

	async bookGroup (title: string) {
		const summary = this.bookReport.getByText(title, {exact: true});
		await summary.press("Enter");
		return summary.locator("..");
	}

	async bookFinding (path: string) {
		const summary = this.bookReport.locator("summary").filter({hasText: path});
		await summary.click();
		return summary.locator("..");
	}

	async holdBookRead (filename?: string) {
		await this.bookFile.evaluate((input: HTMLInputElement, name) => {
			delete input.dataset.read;
			// WebKit can return a different JS wrapper for the same selected File.
			const read = File.prototype.arrayBuffer;
			File.prototype.arrayBuffer = async function () {
				if (name && this.name !== name) return read.call(this);
				File.prototype.arrayBuffer = read;
				const bytes = await read.call(this);
				await new Promise<void>(resolve => {
					input.addEventListener("resume-read", () => resolve(), {once: true});
					input.dataset.read = "waiting";
				});
				return bytes;
			};
		}, filename);
		await this.button("Run inspection").click();
		await expect(this.bookFile).toHaveAttribute("data-read", "waiting");
	}

	async releaseBookRead () {
		await this.bookFile.evaluate(async input => {
			input.dispatchEvent(new Event("resume-read"));
			await new Promise(requestAnimationFrame);
		});
	}

	async copyToV3 ({input, extra}: {input?: unknown; extra?: unknown} = {}) {
		const details = this.page.locator("#compose");
		if (await details.getAttribute("open") == null) await details.locator("summary").first().click();
		await this.field("File to copy").setInputFiles(input ? file(input) : []);
		await this.field("Additional definitions (optional)").setInputFiles(extra ? file(extra) : []);
		await this.button("Convert a copy to format 3").click();
		await this.idle();
	}

	async enlargeText () {
		await this.page.addStyleTag({content: "html {font-size: 150%}"});
	}

	field (name: string) { return this.page.getByLabel(name, {exact: true}); }
	choice (name: string) { return this.page.getByRole("combobox", {name, exact: true}); }
	button (name: string) { return this.page.getByRole("button", {name, exact: true}); }
	confirm (yes = true) { this.page.once("dialog", dialog => yes ? dialog.accept() : dialog.dismiss()); }
	async idle () { await expect(this.page.locator("#workspace")).toBeEnabled(); }

	async goto () {
		await this.page.goto("/itempack.html");
		await this.idle();
	}

	async open (json: unknown) {
		await this.field("Item file").setInputFiles(file(json));
		await this.idle();
	}

	async drop (json: unknown) {
		await this.page.evaluate(text => {
			const dataTransfer = new DataTransfer();
			dataTransfer.items.add(new File([text], "dropped.json", {type: "application/json"}));
			document.body.addEventListener("drop", () => { document.body.dataset.installer = "reached"; });
			document.body.dispatchEvent(new DragEvent("drop", {bubbles: true, cancelable: true, dataTransfer}));
		}, JSON.stringify(json));
		await this.idle();
		await expect(this.page.locator("body")).not.toHaveAttribute("data-installer");
	}

	async seedStorage () {
		await this.page.evaluate(async () => {
			localStorage.setItem("HOMEBREW_2_STORAGE_METAS", "[]");
			await new Promise<void>((done, fail) => {
				const request = indexedDB.open("localforage");
				request.onupgradeneeded = () => request.result.createObjectStore("keyvaluepairs");
				request.onerror = () => fail(request.error);
				request.onsuccess = () => {
					const db = request.result;
					const tx = db.transaction("keyvaluepairs", "readwrite");
					const store = tx.objectStore("keyvaluepairs");
					store.put([{id: "saved-hero"}], "charsheet-characters");
					store.put([{id: "installed-book"}], "HOMEBREW_2_STORAGE");
					tx.oncomplete = () => { db.close(); done(); };
					tx.onabort = () => fail(tx.error);
				};
			});
		});
		return this.storage();
	}

	storage () { return this.page.context().storageState({indexedDB: true}); }

	async monitorStorageAccess () {
		await this.page.evaluate(() => {
			for (const key of ["localStorage", "sessionStorage", "indexedDB"] as const) {
				const value = window[key];
				Object.defineProperty(window, key, {
					configurable: true,
					get () {
						document.body.dataset.storageAccess = key;
						return value;
					},
				});
			}
		});
	}

	async checkStorageUntouched () {
		await expect(this.page.locator("body")).not.toHaveAttribute("data-storage-access");
	}

	async checkWidth () {
		expect(await this.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
	}

	async checkInert () {
		await this.page.locator("#raw summary").click();
		await expect(this.page.locator("#raw pre")).toContainText("<img");
		await expect(this.page.locator("img")).toHaveCount(0);
	}

	async apply () {
		await this.button("Apply changes").click();
		await this.idle();
	}

	async discard () {
		this.confirm();
		await this.button("Discard draft").click();
	}

	async preventMasterDownload () {
		await this.page.evaluate(() => {
			const click = HTMLAnchorElement.prototype.click;
			HTMLAnchorElement.prototype.click = function () {
				HTMLAnchorElement.prototype.click = click;
				this.addEventListener("click", event => {
					event.preventDefault();
					document.body.dataset.prevented = this.download;
				}, {once: true});
				click.call(this);
			};
		});
		await this.button("Download master").click();
		await expect(this.page.locator("body")).toHaveAttribute("data-prevented", /[.]master[.]json$/);
	}

	async download<T> (kind = "master"): Promise<T> {
		const waiting = this.page.waitForEvent("download");
		await this.button(`Download ${kind}`).click();
		const download = await waiting;
		expect(download.suggestedFilename()).toContain(`.${kind}.json`);
		return JSON.parse(await readFile(await download.path(), "utf8"));
	}

	async schemas (scenes?: string) {
		const details = this.page.locator("#schemas");
		if (await details.getAttribute("open") == null) await details.locator("summary").click();
		await this.field("Brew schema folder").setInputFiles(resolve("node_modules/5etools-utils/schema/brew"));
		await this.idle();
		await this.changeScenes(scenes);
	}

	async changeScenes (scenes?: string) {
		await this.field("Scenes schema").setInputFiles(scenes ?? file({}));
		await expect(this.page.locator("#workspace")).toBeEnabled({timeout: 20000});
	}

	async outcomes (name: string) {
		await this.result.getByText(/^Field outcomes/).click();
		const summary = this.result.locator("summary").filter({hasText: name});
		await summary.click();
		return summary.locator("..");
	}

	async approve () {
		await expect(this.approvals).toHaveCount(2);
		const submit = this.button("Approve omissions and recheck");
		await this.approvals.first().check();
		await expect(submit).toBeDisabled();
		await this.approvals.last().check();
		await submit.click();
		await this.idle();
	}

	async restore (portable: unknown, companion?: unknown) {
		const details = this.page.locator("#restore");
		if (await details.getAttribute("open") == null) await details.locator("summary").click();
		await this.field("Portable JSON").setInputFiles(file(portable));
		await this.field("Companion JSON").setInputFiles(companion ? file(companion) : []);
		await this.button("Restore pair").click();
		await this.idle();
	}
}
