import {expect, type Page} from "@playwright/test";
import fs from "node:fs";

type SavedState = {instances: {id: string, hp: {current: number, max: number}, defeated?: boolean}[]};
type StorageApi = {
	pSetForPage: (key: string, value: unknown, options: {page: string}) => Promise<void>,
	pGetForPage: (key: string, options: {page: string}) => Promise<SavedState>,
};

const native = {
	name: "Overkill minion", source: "FleeMortals", size: ["S"], type: {type: "humanoid", tags: ["minion"]},
	ac: [12], hp: {special: "6"}, speed: {walk: 30}, str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10, cr: "1/4",
};

export class EncounterOverkillPage {
	constructor (readonly page: Page) {}

	control (key: string) {
		return key.startsWith("amount-") ? this.page.locator(`[data-ewc-overkill-amount="${key.slice(7)}"]`)
			: this.page.locator(`[data-ewc-overkill="${key}"]`);
	}
	get panel () { return this.page.locator(".ewc-overkill"); }
	get sourceDialog () { return this.page.locator("[data-ewc-minion-review]"); }

	async seed ({converted = false, sourceTrait = false}: {converted?: boolean, sourceTrait?: boolean} = {}) {
		await this.page.goto("/encounterworkspace.html?ew=1");
		await this.page.locator("#encounter-workspace[aria-busy='false']").waitFor();
		await this.page.evaluate(async ({monster, converted}) => {
			const stateUrl = "/js/encounterworkspace/encounterworkspace-state.js";
			const {EncounterWorkspaceState} = await import(stateUrl);
			if (converted) {
				const response = await fetch("/data/bestiary/bestiary-mm.json");
				if (!response.ok) throw new Error("Cannot load real MM conversion fixture.");
				monster = (await response.json()).monster.find((it: {name: string}) => it.name === "Goblin");
			}
			let id = 0;
			let state = await EncounterWorkspaceState.pFromSavedList({
				exportedSublist: {name: "Overkill browser", saveId: "overkill", items: [{h: converted ? "goblin_mm" : "overkill_fleemortals", c: 4}]},
				pResolveItem: async () => ({entity: monster}), fnUid: () => `m${++id}`,
			});
			if (converted) {
				const operationsUrl = "/js/bestiary/bestiary-quick-actions-engine.js";
				const {BestiaryQuickActionsOperations} = await import(operationsUrl);
				state = EncounterWorkspaceState.withStatblockChanges(state, state.instances.map((it: {id: string}) => ({
					id: it.id, addOperations: [{id: "minion", ...BestiaryQuickActionsOperations.minion()}], removeIds: [],
				}))).state;
			}
			const globals = globalThis as typeof globalThis & {StorageUtil: StorageApi};
			await globals.StorageUtil.pSetForPage("encounterWorkspaceState", state, {page: "encounterworkspace.html"});
		}, {converted, monster: {...native, ...sourceTrait ? {trait: [{name: "DM-reviewed trigger", entries: ["At 0 hit points, resolve this trigger manually."]}]} : {}}});
		await this.page.goto("/encounterworkspace.html?ew=2");
		await this.page.locator("#ew-cockpit[aria-busy='false']").waitFor();
		await this.page.locator(".ewc-dock__tab").filter({hasText: /^Overkill$/}).click();
		await this.control("initial").selectOption("m1");
		for (const file of ["js/encounterworkspace/cockpit/features/act-overkill.js", "js/encounterworkspace/cockpit/features/act-overkill-model.js"]) {
			const response = await this.page.request.get(`/${file}`);
			expect(response.ok()).toBe(true);
			expect(await response.text()).toBe(fs.readFileSync(file, "utf8"));
		}
	}

	async declare ({amount, extras, ranged = false}: {amount: string, extras: string[], ranged?: boolean}) {
		await this.control("amount-part1").fill(amount);
		if (ranged) {
			await this.control("weapon").selectOption("ranged");
			await this.control("range").fill("60");
		}
		for (const id of extras) await this.control("extra").selectOption(id);
		await this.control("hit").check();
		await this.control("not-opportunity").check();
		await this.control("geometry").check();
	}

	async review () { await this.control("review").click(); }
	async apply () { await this.control("apply").click(); }
	async confirmSource (kind = "standard") {
		await this.sourceDialog.locator('select[aria-label$=": ruling"]').selectOption(kind);
		await this.sourceDialog.getByRole("button", {name: "Apply ruling and damage", exact: true}).click();
	}

	async allocate (values: Record<string, number>) {
		for (const [key, value] of Object.entries(values)) await this.panel.locator(`[data-ewc-allocation="${key}"]`).fill(`${value}`);
		await this.review();
	}

	async getSaved (): Promise<SavedState> {
		return this.page.evaluate(async () => {
			const globals = globalThis as typeof globalThis & {StorageUtil: StorageApi};
			return globals.StorageUtil.pGetForPage("encounterWorkspaceState", {page: "encounterworkspace.html"});
		});
	}

	async getHp () { return (await this.getSaved()).instances.map(it => it.hp.current); }
	async undo () {
		await this.page.locator("body").click({position: {x: 5, y: 5}});
		await this.page.keyboard.press("ControlOrMeta+z");
	}
	async reload () {
		await this.page.reload();
		await this.page.locator("#ew-cockpit[aria-busy='false']").waitFor();
	}

	async failNextAttackSave () {
		await this.page.evaluate(() => {
			const globals = globalThis as typeof globalThis & {StorageUtil: StorageApi};
			const original = globals.StorageUtil.pSetForPage.bind(globals.StorageUtil);
			let pending = true;
			globals.StorageUtil.pSetForPage = async (key, value, options) => {
				if (pending && key === "encounterWorkspaceState" && (value as SavedState).instances.some(it => it.hp.current === 0)) {
					pending = false;
					throw new Error("Injected overkill persistence failure");
				}
				return original(key, value, options);
			};
		});
	}

	async inspectLayouts () {
		for (const [name, width] of [["desktop", 1280], ["narrow", 390]] as const) {
			await this.page.setViewportSize({width, height: 900});
			if (process.env.OVERKILL_LAYOUT_SHOTS) await this.page.screenshot({path: `test-results/overkill-${name}.png`, fullPage: true});
			const bounds = await this.panel.evaluate(el => ({scroll: el.scrollWidth, client: el.clientWidth}));
			expect(bounds.scroll).toBeLessThanOrEqual(bounds.client + 1);
		}
	}
}
