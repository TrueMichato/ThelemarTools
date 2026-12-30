import {readFile} from "node:fs/promises";
import {expect, test, type Page} from "@playwright/test";
import {DM_PARTY_PANEL, DM_STORAGE, dropFile, getChars, openTracker, PT_STORAGE, ROSTER_KEY, row, sheetExport, watchErrors} from "../utils/partyTracker";

type PartyWindow = typeof globalThis & {
	StorageUtil: {
		pGet: (key: string) => Promise<{revision: number}>,
		pSet: (key: string, value: unknown) => Promise<void>,
		pIsAsyncFake: () => Promise<boolean>,
	},
};

const party = [
	{name: "Rowan", hp: {current: 54, max: 54, temp: 0}},
	{name: "Mira", hp: {current: 31, max: 31, temp: 0}},
];
const hp = (page: Page, id: string) => row(page, id).locator('[data-act="hp"]');
const takeOver = (page: Page) => page.getByRole("button", {name: "Take over editing"});
const status = (page: Page) => page.locator("#pt-status");
const damage = async (page: Page, id: string, n: number) => {
	await hp(page, id).click();
	const input = page.locator(`[data-fk="hp-input:${id}"]`);
	await input.fill(String(n));
	await input.press("Enter");
};
const expectHp = async (page: Page, current: number[]) => {
	await expect.poll(async () => (await getChars(page)).map(c => c.hp.current)).toEqual(current);
};

test.describe("Party Tracker editing control", () => {
	test("only the granted tab can migrate; leaving a pending choice does not save a decline", async ({page: a, context}) => {
		const errors = watchErrors(a);
		await openTracker(a);
		await a.evaluate(({key, type}) => (globalThis as PartyWindow).StorageUtil.pSet(key, {
			ps: ["Rowan", "Mira"].map(n => ({t: type, s: {characters: [{n, id: n}]}})),
		}), {key: DM_STORAGE, type: DM_PARTY_PANEL});
		await a.reload();
		await expect(a.locator("#pt-chooser")).toBeVisible();
		await expect(a.locator("#pt-add-btn")).toBeDisabled();
		await expect(a.locator("#pt-set-import-file")).toBeDisabled();
		const b = await context.newPage();
		await openTracker(b);
		await expect(b.locator("#pt-chooser")).toHaveCount(0);
		await takeOver(b).click();
		await expect(status(b)).toContainText("unfinished");
		await a.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", {persisted: true})));
		await expect(a.locator("#pt-chooser")).toHaveCount(0);
		await takeOver(b).click();
		await expect(b.locator("#pt-chooser")).toBeVisible();
		await b.getByRole("radio", {name: /Mira/}).click();
		await b.getByRole("button", {name: "Use this party"}).click();
		await expect(status(b)).toContainText("Shared");
		await a.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", {persisted: true})));
		await expect(row(a, "Mira")).toBeVisible();
		await expect(hp(a, "Mira")).toBeDisabled();
		expect(errors).toEqual([]);
	});

	test("one editor, live full reads, explicit handoff and no stale undo", async ({page: a, context}) => {
		const b = await context.newPage();
		const errors = [watchErrors(a), watchErrors(b)];
		const [rowan, mira] = await openTracker(a, {chars: party});
		await expect(status(a)).toContainText("Shared");
		await openTracker(b);
		await expectHp(b, [54, 31]);
		await expect(hp(b, rowan)).toBeDisabled();
		await expect(status(b)).toContainText("View only");
		await expect(b.locator("#pt-add-btn")).toBeDisabled();
		await row(b, rowan).focus();
		for (const key of ["h", "c", "ControlOrMeta+z"]) await b.keyboard.press(key);
		await expect(b.locator(".hp-edit")).toHaveCount(0);
		await expect(b.locator("#pt-pop")).toBeHidden();
		await b.keyboard.press("4");
		await expect(b.locator("#pt-root")).toHaveAttribute("data-pt-lens", "travel");
		await b.keyboard.press("/");
		await expect(b.locator("#pt-ck-dc")).toBeFocused();
		await b.locator("#pt-ck-dc").fill("12");
		await b.locator("#pt-settings-btn").click();
		await expect(b.locator('[data-setting="pt-set-tgtt"]')).toBeDisabled();
		await expect(b.locator("#pt-set-exhaustion")).toBeDisabled();
		await expect(b.locator("#pt-set-import-file")).toBeDisabled();
		await expect(b.locator('[data-setting="import-dm"]')).toBeDisabled();
		await expect(b.getByRole("button", {name: "Export party"})).toBeEnabled();
		await b.keyboard.press("Escape");
		await dropFile(b, {name: "kira.json", text: JSON.stringify(sheetExport())});

		await damage(a, rowan, 7);
		await expectHp(b, [47, 31]);
		await expect(hp(b, rowan)).toHaveAttribute("aria-label", /HP 47 of 54/);
		await expect(b.locator("#pt-ck-dc")).toHaveValue("12");
		await expect(status(a)).toContainText("Shared");
		const roster = await a.evaluate(key => localStorage.getItem(key), ROSTER_KEY);
		await row(b, rowan).locator("[data-act=open]").click();
		await expect(b.locator("#pt-dr-notes")).not.toBeEditable();
		await row(a, rowan).locator("[data-act=open]").click();
		await a.locator("#pt-dr-notes").fill("Owes Mira 3 gp");
		await takeOver(b).click();
		await expect(status(b)).toContainText("unfinished");
		await expect(a.locator("#pt-dr-notes")).toHaveValue("Owes Mira 3 gp");
		await a.locator("#pt-dr-notes").blur();
		await expect(b.locator("#pt-dr-notes")).toHaveValue("Owes Mira 3 gp");
		await expect(status(a)).toContainText("Shared");
		expect(await a.evaluate(key => localStorage.getItem(key), ROSTER_KEY)).toBe(roster);
		await b.keyboard.press("Escape");
		await takeOver(b).click();
		await expect(hp(b, mira)).toBeEnabled();
		await expect(hp(a, rowan)).toBeDisabled();
		await expect(a.locator('[data-t="undo"]')).toHaveCount(0);
		await damage(b, mira, 5);
		await expectHp(a, [47, 26]);
		await row(a, rowan).focus();
		await a.keyboard.press("ControlOrMeta+z");
		expect(await a.evaluate(async id => {
			const {store} = await import("/js/partytracker.js");
			try { store.applyDamage(id, 1); } catch (e) { return (e as {code: string}).code; }
			return "edited";
		}, rowan)).toBe("notOwner");
		await expect(status(b)).toContainText("Shared");
		const fresh = await context.newPage();
		await openTracker(fresh);
		await expectHp(fresh, [47, 26]);
		expect((await getChars(fresh))[0].notes).toBe("Owes Mira 3 gp");
		await expectHp(a, [47, 26]);
		expect(errors.flat()).toEqual([]);
	});

	test("no BroadcastChannel: preserve typed HP and a failed draft, export, retry, recover after close", async ({page: a, context}) => {
		await context.addInitScript(() => { Object.defineProperty(window, "BroadcastChannel", {value: undefined}); });
		const [rowan] = await openTracker(a, {chars: party});
		await expect(status(a)).toContainText("Shared");
		const b = await context.newPage();
		await openTracker(b);
		await hp(a, rowan).click();
		const input = a.locator(`[data-fk="hp-input:${rowan}"]`);
		await input.fill("7");
		await takeOver(b).click();
		await expect(status(b)).toContainText("unfinished");
		await expect(input).toHaveValue("7");
		await a.evaluate(key => {
			const storage = (globalThis as PartyWindow).StorageUtil;
			const set = storage.pSet.bind(storage);
			storage.pSet = async (k, v) => {
				if (k !== key) return set(k, v);
				storage.pSet = set;
				throw new Error("Storage full");
			};
		}, PT_STORAGE);
		await input.press("Enter");
		await expect(status(a)).toContainText("Not saved");
		await a.evaluate(() => {
			window.dispatchEvent(new PageTransitionEvent("pagehide", {persisted: true}));
			window.dispatchEvent(new PageTransitionEvent("pageshow", {persisted: true}));
		});
		await expect(a.locator("#pt-root")).toHaveAttribute("data-pt-role", "editor");
		await expect(status(a)).toContainText("Not saved");
		await takeOver(b).click();
		await expect(status(b)).toContainText(/unsaved.*Retry saving/);
		await expectHp(b, [54, 31]);
		const download = a.waitForEvent("download");
		await a.getByRole("button", {name: "Export draft"}).click();
		const draft = JSON.parse(await readFile(await (await download).path(), "utf8"));
		expect(draft.characters[0].hp.c).toBe(47);
		await a.getByRole("button", {name: "Retry save"}).click();
		await expectHp(b, [47, 31]);
		await takeOver(b).click();
		await expect(hp(b, rowan)).toBeEnabled();
		await b.close();
		await takeOver(a).click();
		await expect(hp(a, rowan)).toBeEnabled();
		await expectHp(a, [47, 31]);
	});

	test("sharing can fail after a durable edit; followers still update and retry does not rewrite the party", async ({page: a, context}) => {
		const [rowan] = await openTracker(a, {chars: party});
		await expect(status(a)).toContainText("Shared");
		const b = await context.newPage();
		await openTracker(b);
		await a.evaluate(key => {
			const set = Storage.prototype.setItem;
			Storage.prototype.setItem = function (k, value) {
				if (k !== key) return set.call(this, k, value);
				Storage.prototype.setItem = set;
				throw new Error("Roster unavailable");
			};
		}, ROSTER_KEY);
		await damage(a, rowan, 7);
		await expect(status(a)).toContainText("Saved here, not shared");
		await expectHp(b, [47, 31]);
		const revision = () => a.evaluate(async key => (await (globalThis as PartyWindow).StorageUtil.pGet(key)).revision, PT_STORAGE);
		const sharedHp = () => a.evaluate(key => JSON.parse(localStorage.getItem(key)!).characters[0].hp.current, ROSTER_KEY);
		const saved = await revision();
		expect(await sharedHp()).toBe(54);
		await a.getByRole("button", {name: "Retry sharing"}).click();
		await expect(status(a)).toContainText("Shared");
		expect(await sharedHp()).toBe(47);
		expect(await revision()).toBe(saved);
	});

	test("no locks and a temporary store leave the last readable party view-only", async ({page: a, context}) => {
		const [rowan] = await openTracker(a, {chars: party});
		await expect(status(a)).toContainText("Shared");
		const b = await context.newPage();
		const errors = watchErrors(b);
		await b.addInitScript(() => { Object.defineProperty(navigator, "locks", {value: undefined}); });
		await openTracker(b);
		await expect(status(b)).toContainText("Web Locks are unavailable");
		await expect(takeOver(b)).toBeHidden();
		await expect(hp(b, rowan)).toBeDisabled();
		await b.evaluate(() => { (globalThis as PartyWindow).StorageUtil.pIsAsyncFake = async () => true; });
		await damage(a, rowan, 7);
		await expect(status(b)).toContainText("temporary");
		await expect(hp(b, rowan)).toHaveAttribute("aria-label", /HP 54 of 54/);
		await expect(b.locator("#pt-add-btn")).toBeDisabled();
		await b.evaluate(() => { (globalThis as PartyWindow).StorageUtil.pIsAsyncFake = async () => false; });
		await b.getByRole("button", {name: "Retry load"}).click();
		await expectHp(b, [47, 31]);
		await expect(hp(b, rowan)).toBeDisabled();
		expect(errors).toEqual([]);
	});

	test("handoff waits for an in-flight save; a restored page reloads instead of reclaiming a stale grant", async ({page: a, context}) => {
		const [rowan, mira] = await openTracker(a, {chars: party});
		await expect(status(a)).toContainText("Shared");
		const b = await context.newPage();
		await openTracker(b);
		await a.evaluate(key => {
			const storage = (globalThis as PartyWindow).StorageUtil;
			const set = storage.pSet.bind(storage);
			storage.pSet = async (k, v) => {
				if (k === key) {
					storage.pSet = set;
					await new Promise<void>(resolve => window.addEventListener("resume-save", () => resolve(), {once: true}));
				}
				return set(k, v);
			};
		}, PT_STORAGE);
		await damage(a, rowan, 7);
		await expect(status(a)).toContainText("Saving here");
		await takeOver(b).click();
		await expect(status(a)).toContainText("handing over");
		await expect(hp(a, mira)).toBeDisabled();
		await expect(hp(b, mira)).toBeDisabled();
		await a.evaluate(() => window.dispatchEvent(new Event("resume-save")));
		await expect(hp(b, mira)).toBeEnabled();
		await expectHp(b, [47, 31]);
		await b.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", {persisted: true})));
		await takeOver(a).click();
		await expect(hp(a, mira)).toBeEnabled();
		await damage(a, mira, 5);
		await expect(status(a)).toContainText("Shared");
		await b.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", {persisted: true})));
		await expectHp(b, [47, 26]);
		await expect(hp(b, mira)).toBeDisabled();
	});
});
