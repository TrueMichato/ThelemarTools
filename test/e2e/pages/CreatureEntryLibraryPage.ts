import {createHash} from "node:crypto";
import fs from "node:fs";
import {expect, type Page} from "@playwright/test";

export class CreatureEntryLibraryPage {
	readonly errors: string[] = [];

	constructor (readonly page: Page) {
		page.on("pageerror", error => this.errors.push(`${error.name}: ${error.message}`));
		page.on("console", message => {
			if (message.type() !== "error" || (message.location().url.endsWith("/sw-injector.js") && /404|Failed to load resource/i.test(message.text()))) return;
			// This checkout lacks the decorative texture already referenced by baseline Bestiary CSS.
			if (message.location().url.endsWith("/img/bestiary/stat-block-top-texture.webp") && /404/.test(message.text())) return;
			this.errors.push(`${message.location().url}: ${message.text()}`);
		});
	}

	get modal () { return this.page.locator(".bqa__modal").last(); }
	get library () { return this.modal.getByRole("region", {name: "Creature entry library"}); }

	async assertServedSources () {
		for (const file of ["js/bestiary/bestiary-quick-actions-ui.js", "js/encounterworkspace/encounterworkspace-state.js"]) {
			const response = await this.page.request.get(`/${file}`);
			expect(response.ok(), `Unable to read served ${file}`).toBe(true);
			const actual = createHash("sha256").update(await response.body()).digest("hex");
			const expected = createHash("sha256").update(fs.readFileSync(file)).digest("hex");
			expect(actual, `Wrong checkout served for ${file}`).toBe(expected);
		}
	}

	async roundTripModes () {
		await this.modal.getByRole("tab", {name: "Advanced JSON", exact: true}).click();
		await this.modal.getByRole("tab", {name: "Guided", exact: true}).click();
	}

	async openBestiary () {
		await this.page.goto("/bestiary.html#goblin_mm");
		await this.page.locator("[data-bqa-open]").first().click();
		await this.modal.locator('.bqa__nav-btn[id$="-edit"]').click();
		await expect(this.modal.getByRole("button", {name: "Apply Quick Edit", exact: true})).toBeVisible();
	}

	async openCockpit () {
		await this.page.goto("/encounterworkspace.html?ew=1");
		await this.page.locator('#encounter-workspace[aria-busy="false"]').waitFor();
		await this.page.evaluate(async () => {
			const {monster: monsters} = await (await fetch("data/bestiary/bestiary-mm.json")).json();
			const monster = monsters.find((it: {name: string}) => it.name === "Goblin");
			if (!monster) throw new Error("The real MM Goblin is unavailable.");
			const {StorageUtil} = globalThis as typeof globalThis & {StorageUtil: {pSetForPage: (key: string, value: unknown, options: {page: string}) => Promise<void>}};
			await StorageUtil.pSetForPage("encounterWorkspaceState", {
				version: 4, sourceList: {name: "Entry Library", saveId: ""},
				instances: [{id: "one", hash: "goblin_mm", monster, hp: {current: 7, max: 7, temp: 0}, initiative: 10, conditions: [], areaNotes: [], modifiers: [], statblockOperations: []}],
				selectedIds: [], omissions: [], groups: [], ungroupedIds: [], turn: {round: 0, activeId: null},
			}, {page: "encounterworkspace.html"});
		});
		await this.page.goto("/encounterworkspace.html?ew=2");
		await this.page.locator('#ew-cockpit[aria-busy="false"]').waitFor();
		await this.page.locator('.ewc-row[data-ewc-id="one"] .ewc-row__ac').click();
		await this.page.mouse.move(640, 4);
		await this.page.keyboard.press("i");
		await expect(this.modal.getByRole("button", {name: "Apply Quick Edit", exact: true})).toBeVisible();
	}

	async showSection (kind: string) {
		const label = {"traits": "Traits", "actions": "Actions", "bonus actions": "Bonus Actions", "reactions": "Reactions"}[kind];
		if (!label) throw new Error(`Unknown Quick Edit section: ${kind}`);
		await this.modal.getByRole("tab", {name: new RegExp(`^${label},`)}).click();
	}

	async choose ({kind, query, creature, entry}: {kind: string, query: string, creature: string, entry: string}) {
		await this.showSection(kind);
		await this.modal.getByRole("button", {name: `Add ${kind} from library`, exact: true}).click({timeout: 5000});
		await this.library.locator('input[type="search"], [role="alert"]:not(:empty)').first().waitFor({state: "visible", timeout: 60000});
		const error = await this.library.getByRole("alert").textContent();
		if (error) throw new Error(`Entry library failed: ${error}`);
		await this.library.getByRole("combobox", {name: "Entry source book", exact: true}).selectOption("MM");
		await this.library.getByRole("searchbox").fill(query);
		const row = this.library.locator(".bqa__row").filter({hasText: creature}).filter({hasText: entry}).first();
		await row.getByRole("button", {name: "Preview entry", exact: true}).click({timeout: 5000});
		await expect(this.library.locator(".bqa__render-preview")).toContainText(entry);
	}

	async add (kind: string) {
		await this.library.getByRole("button", {name: `Add to ${kind} draft`, exact: true}).click();
	}

	async capturePreview () {
		for (const [name, width, height] of [["desktop", 1280, 900], ["mobile", 390, 844]] as const) {
			await this.page.setViewportSize({width, height});
			await this.library.getByRole("searchbox").scrollIntoViewIfNeeded();
			await this.page.screenshot({path: `test-results/entry-library-${name}.png`});
		}
		await this.page.setViewportSize({width: 1280, height: 900});
	}

	async duplicateCancelThenConfirm () {
		await this.choose({kind: "traits", query: "Nimble Escape", creature: "Goblin", entry: "Nimble Escape"});
		await this.add("traits");
		await expect(this.library).toContainText("already contains");
		await this.library.getByRole("button", {name: "Cancel library", exact: true}).click();
		await this.choose({kind: "traits", query: "Nimble Escape", creature: "Goblin", entry: "Nimble Escape"});
		await this.add("traits");
		await this.library.getByRole("button", {name: "Add separate copy", exact: true}).click();
		await expect(this.modal.locator('[data-entry-section="trait"] details')).toHaveCount(2);
	}

	async save () {
		await this.modal.getByRole("button", {name: "Apply Quick Edit", exact: true}).click();
		await expect(this.modal.locator(".bqa__changes")).toContainText("Quick edit");
	}

	async readEncounter () {
		return this.page.evaluate(async () => {
			const {StorageUtil} = globalThis as typeof globalThis & {StorageUtil: {pGetForPage: (key: string, options: {page: string}) => Promise<{instances: {statblockOperations: {patch?: {set: {action?: {name: string}[], trait?: {name: string}[]}}}[]}[]}>}};
			return StorageUtil.pGetForPage("encounterWorkspaceState", {page: "encounterworkspace.html"});
		});
	}
}
