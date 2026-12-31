import {expect, type Page} from "@playwright/test";
import {DM_STORAGE, ROSTER_KEY} from "../utils/partyTracker";
import {JT} from "../utils/partyJourney";

export class JourneyRollsPage {
	constructor (readonly page: Page) {}

	fk (key: string) { return this.page.locator(`[data-fk="${key}"]`); }
	get facts () { return this.page.locator(".spot .sfacts"); }
	get formula () { return this.page.locator(".spot .entry__hint.mono"); }
	get result () { return this.page.locator(".spot .result__how"); }
	get total () { return this.page.locator(".spot .result__total"); }
	get why () { return this.page.locator(".popover--why"); }
	get status () { return this.page.locator("#jt-status"); }

	async expectRole (role: "editor" | "viewer" | "unavailable" | "requesting") {
		await expect(this.page.locator("#jt-root")).toHaveAttribute("data-jt-role", role);
		await expect(this.status).toContainText(role === "editor" ? "Editing here" : "View only");
	}

	async route (text: string) {
		const input = this.fk("dawn-route");
		await input.fill(text);
		await input.press("Enter");
	}

	async exportJson () {
		await this.fk("journey-btn").click();
		const download = this.page.waitForEvent("download");
		await this.fk("jr-export").press("Enter");
		const stream = await (await download).createReadStream();
		const chunks = [];
		for await (const chunk of stream) chunks.push(chunk);
		return JSON.parse(Buffer.concat(chunks).toString());
	}

	async captureEdit () {
		await this.page.evaluate(async () => {
			const {e} = await import("/js/journeytracker/journeytracker-ui-core.js");
			const pace = document.querySelector<HTMLButtonElement>("[data-fk=dw-pace-fast]")!;
			const input = document.querySelector<HTMLInputElement>("[data-fk=dawn-route]")!;
			Object.assign(window, {
				lateEdit: () => {
					pace.click();
					input.value = "Late road";
					input.dispatchEvent(new Event("change"));
					e.setPace("fast");
					e.setDawnRoute("Obsolete");
					e.startDay();
					e.undo();
					return e.undoDepth();
				},
			});
		});
	}

	fireLateEdit () {
		return this.page.evaluate(() => (window as Window & typeof globalThis & {lateEdit: () => number}).lateEdit());
	}

	async expectFits () {
		expect(await this.page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
	}

	replaceSave (route: string) {
		return this.page.evaluate(async ({key, route}) => {
			const storage = (globalThis as typeof globalThis & {StorageUtil: {
				pGet: (k: string) => Promise<{dawn: {route: string}}>,
				pSet: (k: string, data: object) => Promise<void>,
			}}).StorageUtil;
			const data = await storage.pGet(key);
			data.dawn.route = route;
			await storage.pSet(key, data);
		}, {key: JT, route});
	}

	disableLocks () {
		return this.page.addInitScript(() => Object.defineProperty(navigator, "locks", {value: undefined}));
	}

	holdsMainLock () {
		return this.page.evaluate(async () => {
			const {getRecordLockName} = await import("/js/shared/record-control.js");
			const name = getRecordLockName("journey", "main");
			return (await navigator.locks.query()).held?.some(lock => lock.name === name);
		});
	}

	async failNextRead (key = JT) {
		await this.page.evaluate(key => {
			const storage = (globalThis as typeof globalThis & {StorageUtil: {pGet: (k: string) => Promise<unknown>}}).StorageUtil;
			const read = storage.pGet;
			storage.pGet = async k => {
				if (k !== key) return read.call(storage, k);
				storage.pGet = read;
				throw new Error("Read interrupted");
			};
		}, key);
	}

	async failNextImportWrite () {
		await this.page.evaluate(key => {
			const storage = (globalThis as typeof globalThis & {StorageUtil: {pSet: (k: string, value: unknown) => Promise<void>}}).StorageUtil;
			const write = storage.pSet;
			storage.pSet = async (k, value) => {
				if (k !== key) return write.call(storage, k, value);
				storage.pSet = write;
				throw new Error("No space for import");
			};
		}, `${JT}.dmImport`);
	}

	async holdImportDiscovery () {
		const started = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		await this.page.exposeFunction("holdImportRead", () => { started.resolve(); return release.promise; });
		await this.page.addInitScript(key => {
			window.addEventListener("load", () => {
				const win = globalThis as typeof globalThis & {
					StorageUtil: {pGet: (k: string) => Promise<unknown>},
					holdImportRead: () => Promise<void>,
				};
				const storage = win.StorageUtil;
				const read = storage.pGet;
				storage.pGet = async k => {
					if (k !== key) return read.call(storage, k);
					storage.pGet = read;
					await win.holdImportRead();
					return read.call(storage, k);
				};
			}, {capture: true, once: true});
		}, DM_STORAGE);
		return {started: started.promise, release: release.resolve};
	}

	async replaceImportInput (key: string, data: unknown) {
		await this.page.evaluate(({key, data}) => {
			const storage = (globalThis as typeof globalThis & {StorageUtil: {pSet: (k: string, value: unknown) => Promise<void>}}).StorageUtil;
			return storage.pSet(key, data);
		}, {key, data});
	}

	async checkWhy (text: RegExp, anchor = "spot-why") {
		await this.fk(anchor).press("Enter");
		await expect(this.why).toContainText(text);
		await expect(this.fk("pop-done")).toBeFocused();
		await this.page.keyboard.press("Escape");
		await expect(this.fk(anchor)).toBeFocused();
	}

	async enlargeText () {
		await this.page.locator("#jt-root").evaluate(root => {
			const styles = getComputedStyle(root);
			for (const key of Array.from(styles).filter(k => k.startsWith("--jt-f-"))) {
				root.style.setProperty(key, `${1.5 * parseFloat(styles.getPropertyValue(key))}px`);
			}
		});
	}

	async start ({slow = false, rain = false, roster = null}: {slow?: boolean, rain?: boolean, roster?: object | null} = {}) {
		await this.page.addInitScript(({key, roster}) => {
			localStorage.setItem("jt-help-seen", "1");
			if (roster) localStorage.setItem(key, JSON.stringify(roster));
		}, {key: ROSTER_KEY, roster});
		await this.page.goto("/journeytracker.html");
		if (slow) await this.fk("dw-pace-slow").click();
		if (rain) await this.fk("dw-wx").selectOption("rain");
		await this.fk("next-btn").click();
		await expect(this.page.locator("#board-h")).toContainText("Morning");
	}

	async assign (id: string, job: string) {
		await this.fk(`tok-${id}-0`).click();
		await this.fk(`add-${job}`).click();
		if (job === "scout") await this.fk(`skill-${id}-0`).selectOption("survival");
	}

	async typeTotal (value: number) {
		await this.fk("spot-input").fill(String(value));
		await this.fk("spot-input").press("Enter");
	}

	async expectRoll (key: string, bonus: number, lower = false) {
		await this.fk(`rp-${key}`).click();
		await expect(this.result).toContainText("d20");
		const roll = (await this.result.innerText()).match(/d20(?: \((\d+), (\d+)\))? → (\d+) \+ (\d+)/);
		expect(roll).not.toBeNull();
		const [, first, second, kept, applied] = roll!;
		expect(Number(applied)).toBe(bonus);
		if (lower) expect(Number(kept)).toBe(Math.min(Number(first), Number(second)));
		else expect(first).toBeUndefined();
		await expect(this.total).toHaveText(String(Number(kept) + bonus));
	}
}
