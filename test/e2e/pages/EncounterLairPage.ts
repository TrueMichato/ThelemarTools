import fs from "node:fs";
import {expect, type Locator, type Page} from "@playwright/test";

export class EncounterLairPage {
	readonly errors: string[] = [];
	constructor (readonly page: Page) {
		page.on("pageerror", error => this.errors.push(error.message));
		page.on("console", message => {
			if (message.type() !== "error") return;
			if (message.location().url.endsWith("/sw-injector.js") && /404|Failed to load resource/i.test(message.text())) return;
			this.errors.push(message.text());
		});
	}

	async seed () {
		await this.page.goto("/encounterworkspace.html?ew=2");
		await this.ready();
		const served = await this.page.request.get("/js/bestiary/bestiary-quick-actions-ui.js");
		expect(await served.text()).toBe(fs.readFileSync("js/bestiary/bestiary-quick-actions-ui.js", "utf8"));
		await this.page.evaluate(async () => {
			const {monster: monsters} = await (await fetch("data/bestiary/bestiary-mm.json")).json();
			const pick = (name: string) => {
				const found = monsters.find((it: {name: string}) => it.name === name);
				if (!found) throw new Error(`Missing MM ${name}`);
				return found;
			};
			const mk = (id: string, name: string, initiative: number) => {
				const monster = pick(name);
				return {id, hash: `${name.toLowerCase()}_mm`, monster, conditions: [], areaNotes: [], modifiers: [], statblockOperations: [],
					hp: {current: monster.hp.average, max: monster.hp.average, temp: 0}, initiative};
			};
			const {EncounterWorkspaceState, EncounterWorkspaceStore} = await import(new URL("js/encounterworkspace/encounterworkspace-state.js", location.href).href);
			await new EncounterWorkspaceStore().pSave(EncounterWorkspaceState.validate({
				version: 4, sourceList: {name: "Source-linked lairs", saveId: "s5-lair"},
				instances: [mk("dragon", "Adult Red Dragon", 22), mk("goblin", "Goblin", 15)], selectedIds: [],
				omissions: [], groups: [], ungroupedIds: [], turn: {round: 0, activeId: null},
			}));
		});
		await this.reload();
	}

	async ready () { await this.page.locator("#ew-cockpit[aria-busy='false']").waitFor(); }
	async reload () { await this.page.reload(); await this.ready(); }
	async view (id: string) {
		await this.page.locator(`.ewc-row[data-ewc-id="${id}"] .ewc-row__ac`).click();
		await this.page.mouse.move(640, 4);
	}
	async prep (id: string) {
		await this.view(id);
		if (!await this.page.locator(".ewc-prep").isVisible()) await this.page.keyboard.press("q");
		await this.page.locator('[data-ewc-fk="ptab-creature"]').click();
		await this.page.locator('[data-ewc-fk="cre-sub-legendary"]').click();
		return this.page.locator(".ewc-prep [data-bqa-group-editor]");
	}
	async edit (id: string) {
		await this.view(id);
		await this.page.keyboard.press("i");
		const modal = this.page.locator(".bqa__modal").last();
		await expect(modal.getByRole("button", {name: "Apply Quick Edit", exact: true})).toBeVisible();
		return modal;
	}
	async choose (host: Locator, uid: string) {
		const legendaryTab = host.getByRole("tab", {name: /^Legendary,/});
		if (await legendaryTab.count()) await legendaryTab.click();
		await host.locator("[data-bqa-group-picker] > summary").click();
		await host.getByRole("searchbox", {name: "Search legendary groups"}).fill(uid.split("|")[0]);
		await host.locator(`[data-bqa-group="${uid}"]`).getByRole("button", {name: "Choose", exact: true}).click();
	}
	async applyPrep () { await this.page.locator('[data-ewc-fk="leg-group-apply"]').click(); }
	async closeEditor () { await this.page.keyboard.press("Escape"); await expect(this.page.locator(".bqa__modal")).toHaveCount(0); }
	async undo () {
		await this.page.getByRole("button", {name: /^Undo:/}).click();
	}
	async redo () {
		await this.page.getByRole("button", {name: /^Redo:/}).click();
	}
	async creature (id: string) {
		return this.page.evaluate(async id => {
			const {ewCockpit} = globalThis as typeof globalThis & {ewCockpit: {getState: () => {instances: {id: string, monster: unknown, hp: {current: number, max: number, temp: number}, statblockOperations: {type: string}[]}[]}}};
			const instance = ewCockpit.getState().instances.find(it => it.id === id);
			if (!instance) throw new Error(`Missing encounter ${id}`);
			const {getEncounterEffectiveMonster} = await import(new URL("js/encounterworkspace/encounterworkspace-state.js", location.href).href);
			const effective = getEncounterEffectiveMonster(instance);
			return {group: effective.legendaryGroup ?? null, legendary: effective.legendary ?? null, hp: effective.hp, trackedHp: instance.hp, action: effective.action ?? [], str: effective.str,
				snapshot: instance.monster, operations: instance.statblockOperations.map(it => it.type)};
		}, id);
	}
	async reminderCount () {
		return this.page.evaluate(() => {
			const {ewCockpit} = globalThis as typeof globalThis & {ewCockpit: {getState: () => {battlefield: {rule: string}[]}}};
			return ewCockpit.getState().battlefield.filter(it => it.rule === "lair-actions").length;
		});
	}
	async assertRendered (section: string, present = true) {
		const table = this.page.locator(".ewc-sb table.ve-stats");
		if (present) await expect(table).toContainText(section);
		else await expect(table).not.toContainText(section);
	}

	async failSourceAndRecover () {
		const pattern = "**/data/bestiary/legendarygroups.json*";
		await this.page.route(pattern, route => route.fulfill({status: 503, body: "Source temporarily unavailable"}));
		await this.reload();
		await expect(this.page.locator(".ewc-toast").filter({hasText: "Legendary group sources could not be loaded"})).toBeVisible();
		const prep = await this.prep("dragon");
		await expect(prep).toContainText("Red Dragon");
		await expect(prep).toContainText("could not be resolved");
		const before = await this.creature("dragon");
		await this.page.unroute(pattern);
		await prep.getByRole("button", {name: "Reload source data", exact: true}).click();
		await this.ready();
		await this.view("dragon");
		await this.assertRendered("Lair Actions");
		expect((await this.creature("dragon")).snapshot).toEqual(before.snapshot);
	}
}
