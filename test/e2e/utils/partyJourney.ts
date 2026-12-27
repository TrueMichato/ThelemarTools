import {expect, type Page} from "@playwright/test";
import {getChars, openTracker, PT_STORAGE, row} from "./partyTracker";

export const JT = "journeyTracker.v1";
export const fk = (page: Page, key: string) => page.locator(`[data-fk='${key}']`);
export const partyCard = (page: Page) => page.locator("section[aria-labelledby='dw-party-h']");
export const heroRow = (page: Page, name: string) => partyCard(page).locator("tbody tr").filter({has: page.locator("th", {hasText: name})});
export const status = (page: Page) => page.locator("#pt-status");
const risk = (page: Page) => page.locator(".risk__num");

export const watchNavigations = (...pages: Page[]) => {
	const urls: string[] = [];
	for (const page of pages) page.on("framenavigated", f => { if (f === page.mainFrame()) urls.push(f.url()); });
	return urls;
};

export const openJourney = async (page: Page) => {
	await page.setViewportSize({width: 1440, height: 900});
	await page.addInitScript(() => localStorage.setItem("jt-help-seen", "1"));
	await page.goto("/journeytracker.html");
	await expect(fk(page, "next-btn")).toBeVisible();
};

export const journeyPlayer = (page: Page, name: string) => page.evaluate(async name => {
	const {e} = await import("/js/journeytracker/journeytracker-ui-core.js");
	return e.players.find(p => p.name === name) ?? null;
}, name);

export const damage = async (page: Page, id: string, amount: number) => {
	await fk(page, `hp:${id}`).click();
	const input = fk(page, `hp-input:${id}`);
	await input.fill(String(amount));
	await input.press("Enter");
};

export const addCass = async (page: Page) => {
	await page.locator("#pt-add-btn").click();
	await expect(page.locator("tr.row")).toHaveCount(3);
	await page.locator("#pt-dr-name").fill("Cass");
	await page.locator("#pt-dr-name").press("Enter");
	await expect.poll(async () => (await getChars(page)).map(c => c.name)).toContain("Cass");
	await page.keyboard.press("Escape");
};

export const expectParty = async (page: Page, role: "editor" | "viewer", rowan: number, mira: number) => {
	await expect(page.locator(`#pt-root[data-pt-role=${role}]`)).toBeVisible();
	await expect(status(page)).toContainText(role === "editor" ? "Saved here · Shared" : "View only");
	await expect(fk(page, "hp:rowan")).toHaveAttribute("aria-label", new RegExp(`HP ${rowan} of 54`));
	await expect(fk(page, "hp:mira")).toHaveAttribute("aria-label", new RegExp(`HP ${mira} of 31`));
};

export const canUndo = (page: Page) => page.evaluate(async () => (await import("/js/partytracker.js")).store.canUndo());

export const expectViewerGuards = async (page: Page) => {
	await expect(fk(page, "hp:rowan")).toBeDisabled();
	await expect(fk(page, "hp:mira")).toBeDisabled();
	await expect(page.locator("#pt-add-btn")).toBeDisabled();
	await expect.poll(() => canUndo(page)).toBe(false);
	await row(page, "rowan").focus();
	for (const key of ["h", "c", "ControlOrMeta+z"]) await page.keyboard.press(key);
	await expect(page.locator(".hp-edit, [data-t=undo]")).toHaveCount(0);
	await expect(page.locator("#pt-pop")).toBeHidden();
	await expect(page.evaluate(async () => (await import("/js/partytracker.js")).store.applyDamage("rowan", 1))).rejects.toThrow(/not editable/);
};

export const closeMorning = async (page: Page) => {
	await fk(page, "pace-slow").click();
	await fk(page, "next-btn").click();
	await fk(page, "beat-stealth").click();
	await fk(page, "stealth-yes").click();
	await expect(page.locator(".sneak__head")).toContainText("DC 10");
	for (const id of ["rowan", "mira"]) {
		await fk(page, `rp-stealth:0:${id}`).click();
		await fk(page, "spot-input").fill("12");
		await fk(page, "spot-input").press("Enter");
	}
	await expect(risk(page)).toHaveAttribute("data-risk", "-2");
	await fk(page, "d12-in").fill("11");
	await fk(page, "d12-in").press("Enter");
	await expect(page.locator(".rres__f")).toHaveText("d12 11 − Risk 2 · typed");
	await fk(page, "next-btn").click();
	await expect(page.locator("#board-h")).toContainText("Midday");
};

export const expectFrozenMorning = async (page: Page) => {
	await expect(page.locator("#board-h")).toContainText("Midday");
	await expect(page.getByRole("button", {name: /^Cass, idle/})).toBeVisible();
	await expect(risk(page)).toHaveAttribute("data-risk", "-2");
	await expect(fk(page, "rail-0")).toContainText("Moderate 9");
	await fk(page, "rail-0").click();
	await expect(page.locator(".sneak__head")).toContainText("DC 10");
	await expect(page.locator(".sneak__item")).toHaveCount(2);
	await expect(page.locator(".tally__count")).toContainText("2 pass");
	await expect(page.locator(".rres__f")).toHaveText("d12 11 − Risk 2 · typed");
	await fk(page, "next-btn").click();
	await expect(page.locator("#board-h")).toContainText("Midday");
};

export const expectIncompleteMorning = async (page: Page) => {
	await expect(page.locator("#board-h")).toContainText("Midday");
	await expect(risk(page)).toHaveAttribute("data-risk", "-2");
	await expect(fk(page, "rail-0")).toContainText("Moderate 9");
	const ledger = page.locator("#ledger-body");
	await ledger.getByText("Saved Risk details").click();
	await expect(ledger.getByText(/Incomplete history/)).toBeVisible();
};

type Dump = Record<string, unknown> & {
	[PT_STORAGE]: {revision?: number, characters: {id: string, hp: {c: number}}[]},
};
type TrackerWindow = typeof globalThis & {StorageUtil: {
	pGet: (key: typeof JT) => Promise<{segments: unknown[]} | null>,
	pSet: (key: string, value: unknown) => Promise<void>,
	pGetDump: () => Promise<Dump>,
	pSetFromDump: (dump: Record<string, unknown>) => Promise<void>,
}};

export const readJourney = (page: Page) => page.evaluate(key => (globalThis as TrackerWindow).StorageUtil.pGet(key), JT);
export const backup = (page: Page) => page.evaluate(() => (globalThis as TrackerWindow).StorageUtil.pGetDump());
export const restore = (page: Page, dump: Record<string, unknown>) => page.evaluate(data => (globalThis as TrackerWindow).StorageUtil.pSetFromDump(data), dump);
export const readLocal = (page: Page, key: string) => page.evaluate(k => localStorage.getItem(k), key);

/** An older client can still replace the record without taking the Party lock. */
export const replacePartyOutOfBand = (page: Page, party: Dump[typeof PT_STORAGE]) => page.evaluate(({key, party}) =>
	(globalThis as TrackerWindow).StorageUtil.pSet(key, party), {key: PT_STORAGE, party});

export const loadStateFile = async (page: Page, dump: Record<string, unknown>) => {
	const nav = page.locator("#navbar");
	await nav.getByRole("button", {name: "Settings"}).click();
	const picker = page.waitForEvent("filechooser");
	await nav.getByText("Load State from File").click();
	await (await picker).setFiles({
		name: "state.json", mimeType: "application/json",
		buffer: Buffer.from(JSON.stringify({fileType: "5etools", sync: {restoreProbe: true}, async: dump, syncStyle: {}})),
	});
};

/** Pause after the metadata lock is granted, before the restored party reaches IndexedDB. */
export async function holdPartyRestore (page: Page, dump: Dump) {
	const started = Promise.withResolvers<void>();
	const resume = Promise.withResolvers<void>();
	await page.exposeFunction("pauseRestore", () => { started.resolve(); return resume.promise; });
	await page.evaluate(key => {
		const win = globalThis as typeof globalThis & {
			localforage: {setItem: (key: string, value: unknown) => Promise<unknown>},
			pauseRestore: () => Promise<void>,
		};
		const set = win.localforage.setItem;
		win.localforage.setItem = async (k, v) => {
			if (k === key) {
				win.localforage.setItem = set;
				await win.pauseRestore();
			}
			return set.call(win.localforage, k, v);
		};
	}, PT_STORAGE);
	const done = restore(page, dump);
	await Promise.race([started.promise, done.then(() => { throw new Error("Restore did not write the party"); })]);
	return () => { resume.resolve(); return done; };
}

/** Hold one journey or party preference write; retry goes to the original IndexedDB backend. */
export async function holdJourneyWrite (page: Page, field?: "manualParty" | "displayNames") {
	let finish!: (error: string | null) => void;
	const gate = new Promise<string | null>(resolve => { finish = resolve; });
	await page.exposeFunction("waitForManualWrite", () => gate);
	await page.evaluate(key => {
		const win = globalThis as typeof globalThis & {
			StorageUtil: {pSet: (key: string, value: unknown) => Promise<unknown>},
			waitForManualWrite: () => Promise<string | null>,
		};
		const store = win.StorageUtil;
		const write = store.pSet;
		store.pSet = async (k, value) => {
			if (k === key) {
				store.pSet = write;
				const error = await win.waitForManualWrite();
				if (error) throw new Error(error);
			}
			return write.call(store, k, value);
		};
	}, field ? `${JT}.${field}` : JT);
	return finish;
}

export const warnsBeforeLeaving = (page: Page) => page.evaluate(() => !window.dispatchEvent(new Event("beforeunload", {cancelable: true})));

/** Only in a new Playwright context, before either tracker has opened. */
export const openLegacyPair = async (page: Page, journey: Record<string, unknown> = {}) => {
	await page.goto("/index.html");
	const dump = {
		[PT_STORAGE]: {v: 1, settings: {}, characters: [
			{id: "rowan", n: "Rowan", hp: {c: 54, m: 54, t: 0}},
			{id: "mira", n: "Mira", hp: {c: 31, m: 31, t: 0}},
		]},
		...journey,
	};
	await restore(page, dump);
	await openTracker(page);
	await expectParty(page, "editor", 54, 31);
	expect(await backup(page)).toMatchObject(dump);
};
