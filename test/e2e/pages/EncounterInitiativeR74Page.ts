import {expect, type Page} from "@playwright/test";
import {EncounterRollPage} from "./EncounterRollPage";

type Snapshot = {
	turn: {round: number, activeId: string | null};
	groups: {id: string, initiative: number | null, memberIds: string[]}[];
	instances: {id: string, initiative: number | null, hp: {current: number}, resources: unknown}[];
};

export class EncounterInitiativeR74Page extends EncounterRollPage {
	readonly errors: string[] = [];

	constructor (page: Page) {
		super(page);
		page.on("pageerror", error => this.errors.push(error.message));
	}

	async seedInitiative (count: number) {
		await this.seed({count});
		await this.page.evaluate(async () => {
			const {StorageUtil} = globalThis as typeof globalThis & {
				StorageUtil: {
					pGetForPage: (key: string, options: {page: string}) => Promise<Snapshot>;
					pSetForPage: (key: string, state: unknown, options: {page: string}) => Promise<void>;
				};
			};
			const {EncounterWorkspaceState} = await import("/js/encounterworkspace/encounterworkspace-state.js");
			const saved = await StorageUtil.pGetForPage("encounterWorkspaceState", {page: "encounterworkspace.html"});
			const state = EncounterWorkspaceState.validate(saved);
			const rolled = EncounterWorkspaceState.withInitiativeResults(state, state.instances.map((it: {id: string}) => ({id: it.id, total: 14})));
			await StorageUtil.pSetForPage("encounterWorkspaceState", {...rolled, selectedIds: []}, {page: "encounterworkspace.html"});
		});
		await this.page.goto("/encounterworkspace.html?ew=2");
		await this.page.locator("#ew-cockpit[aria-busy='false']").waitFor();
		await this.page.locator(".ewc-row").first().waitFor();
	}

	async snapshot (): Promise<Snapshot> {
		return this.page.evaluate(() => {
			const {ewCockpit} = globalThis as typeof globalThis & {ewCockpit: {getState: () => Snapshot}};
			const state = ewCockpit.getState();
			return {turn: state.turn, groups: state.groups, instances: state.instances};
		});
	}

	async stack () {
		await this.page.locator('[data-ewc-rail-view="groups"]').click();
		await this.page.locator('[data-ewc-ghead="Goblins"] [data-ewc-gact="stack"]').click();
		await this.page.locator('[data-ewc-rail-view="init"]').click();
		await expect(this.page.locator("[data-ewc-stack]")).toHaveCount(1);
	}

	async mode (mode: "individual" | "shared" | "subgroups", size = 5) {
		await this.page.locator("[data-ewc-fk^='sturns-']").first().click();
		await this.page.locator('[data-ewc-flow="group-turn-mode"]').selectOption(mode);
		if (mode === "subgroups") await this.page.locator('[data-ewc-flow="group-subgroup-size"]').fill(`${size}`);
		await this.page.locator('[data-ewc-flow="group-turn-apply"]').click();
		await expect(this.page.locator('[data-ewc-flow="group-dialog"]')).toBeHidden();
	}

	async next () {
		await this.page.locator('[data-ewc-act="next"]').click();
	}

	async jump (band: number) {
		await this.page.locator("[data-ewc-stack-jump]").nth(band).click();
	}

	async batch () {
		await this.page.evaluate(() => {
			const {Renderer} = globalThis as typeof globalThis & {Renderer: {dice: {pRoll2: () => Promise<number>}}};
			let calls = 0;
			Renderer.dice.pRoll2 = async () => 10 + ++calls;
		});
		await this.page.locator('[data-ewc-fk="rail-roll"]').click();
	}

	async reload () {
		await this.page.reload();
		await this.page.locator("#ew-cockpit[aria-busy='false']").waitFor();
	}

	async capture (path: string, width: number) {
		await this.page.setViewportSize({width, height: 900});
		await this.page.screenshot({path, fullPage: true});
		const buttons = this.page.locator("[data-ewc-stack-roll], [data-ewc-stack-jump], [data-ewc-fk^='sturns-']");
		for (const button of await buttons.all()) {
			const box = await button.boundingBox();
			expect(box).not.toBeNull();
			expect(box!.width).toBeGreaterThan(0);
			expect(box!.x).toBeGreaterThanOrEqual(0);
			expect(box!.x + box!.width).toBeLessThanOrEqual(width);
		}
	}
}
