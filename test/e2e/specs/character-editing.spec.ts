import {expect, test} from "@playwright/test";
import {SheetEditingPage} from "../pages/SheetEditingPage";

test.use({serviceWorkers: "block", actionTimeout: 8500});

for (const namesake of [false, true]) {
	test(`one editing tab per ID, ${namesake ? "identical" : "different"} names`, async ({page}) => {
		test.setTimeout(120000);
		const reader = await SheetEditingPage.seed(page, namesake);
		const a = await reader.tab("rowan");
		await a.role("rowan", "editor");
		const b = await reader.tab();
		await b.role("rowan", "viewer");
		await b.characters.click();
		await b.libraryAction("Open", "mira").click();
		await b.role("mira", "editor");
		await Promise.all([a.edit("current", "8"), b.overlapDamage("2")]);
		await expect.poll(() => reader.hp()).toEqual([["rowan", 8, 0], ["mira", 9, 0]]);
		const c = await reader.tab("rowan");
		await c.role("rowan", "viewer");
		await b.name.fill("Half typed");
		await c.request.press("Enter");
		await expect(a.consent).toContainText("Rowan");
		await expect(b.consent).toHaveCount(0);
		await a.consent.getByRole("button", {name: "Keep editing"}).press("Enter");
		await c.role("rowan", "viewer");
		await a.role("rowan", "editor");
		await c.request.click();
		await a.consent.getByRole("button", {name: "Allow takeover"}).click();
		await c.role("rowan", "editor");
		await a.role("rowan", "viewer");
		await b.role("mira", "editor");
		await expect(b.name).toHaveValue("Half typed");
		await expect(b.undo).toBeEnabled();
		await expect(c.current).toHaveValue("8");
		await b.name.press("Tab");
		await b.undo.click();
		await expect(b.current).toHaveValue("11");
		await Promise.all([b.edit("current", "7"), c.edit("temp", "4")]);
		await expect.poll(() => reader.hp()).toEqual([["rowan", 8, 4], ["mira", 7, 0]]);
		await expect(a.temp).toHaveValue("4");
		await c.page.close();
		await expect(await reader.restoreRefused()).toMatch(/editing|editor/i);
		await b.page.close();
		const freshA = await reader.tab("rowan");
		const freshB = await reader.tab("mira");
		await freshA.role("rowan", "editor");
		await freshB.role("mira", "editor");
		await expect(freshA.current).toHaveValue("8");
		await expect(freshA.temp).toHaveValue("4");
		await expect(freshB.current).toHaveValue("7");
		await expect(freshB.name).toHaveValue("Half typed");
	});
}

test("an older viewer cannot save or roll back HP on close; an interrupted editor can recover", async ({page}) => {
	const reader = await SheetEditingPage.seed(page);
	const a = await reader.tab("rowan");
	const b = await reader.tab("rowan");
	await b.role("rowan", "viewer");
	await a.edit("current", "8");
	await expect.poll(() => reader.hp()).toEqual([["rowan", 8, 0], ["mira", 11, 0]]);
	await expect(b.current).toHaveValue("8");
	expect(await b.attemptViewerEdit()).toEqual({saved: false, temp: 0});
	expect(await b.download()).toMatchObject({id: "rowan", hp: {current: 8}, future: {id: "rowan"}});
	await b.page.goto("/index.html");
	await a.page.close({runBeforeUnload: true});
	await expect.poll(() => a.page.isClosed()).toBe(true);
	expect(await reader.rescue()).toBeFalsy();
	const c = await reader.tab("rowan");
	await c.role("rowan", "editor");
	await expect(c.current).toHaveValue("8");
	await c.interruptSave();
	expect(await reader.rescue()).toMatchObject({hp: {current: 6}});
	const fresh = await reader.tab("rowan");
	await fresh.role("rowan", "editor");
	await expect(fresh.current).toHaveValue("6");
	await expect.poll(() => reader.hp()).toEqual([["rowan", 6, 0], ["mira", 11, 0]]);
	expect(await reader.rescue()).toBeFalsy();
});

test("without locks, the last readable save is still exportable but edits are blocked", async ({page}) => {
	const reader = await SheetEditingPage.seed(page);
	await reader.noLocks();
	const sheet = await reader.tab("rowan");
	await sheet.role("rowan", "unavailable");
	await expect(sheet.status).toContainText("Web Locks");
	expect(await sheet.attemptViewerEdit()).toEqual({saved: false, temp: 0});
	expect(await sheet.download()).toMatchObject({id: "rowan", hp: {current: 11}});
	expect(await reader.rescue()).toBeFalsy();
});

test("storage loss freezes edits and Retry saves the draft under the original grant", async ({page}) => {
	const reader = await SheetEditingPage.seed(page);
	const a = await reader.tab("rowan");
	await a.loseStorageOnce();
	await a.edit("current", "8");
	await expect(a.current).toBeDisabled();
	await expect(a.status).toContainText("storage or locking is unavailable");
	expect(await a.download()).toMatchObject({hp: {current: 8}});
	expect(await reader.hp()).toEqual([["rowan", 11, 0], ["mira", 11, 0]]);
	await a.request.click();
	await a.role("rowan", "editor");
	await expect.poll(() => reader.hp()).toEqual([["rowan", 8, 0], ["mira", 11, 0]]);
	expect(await reader.rescue()).toBeFalsy();
});

test("a failed save stays local until retry; late input cannot cross two handoffs and a transfer applies once", async ({page}) => {
	const reader = await SheetEditingPage.seed(page);
	const a = await reader.tab("rowan");
	const b = await reader.tab("rowan");
	await a.rejectNextWrite();
	await a.edit("current", "8");
	await expect(a.request).toHaveText("Retry save");
	await b.request.click();
	await expect(b.status).toContainText("Finish or cancel");
	await expect(a.current).toHaveValue("8");
	await expect(b.current).toHaveValue("11");
	expect(await reader.rescue()).toMatchObject({hp: {current: 8}});
	await a.request.click();
	await expect(b.current).toHaveValue("8");
	await a.holdPortrait();
	await b.request.click();
	await a.consent.getByRole("button", {name: "Allow takeover"}).click();
	await b.role("rowan", "editor");
	await reader.sendRope();
	await expect.poll(() => reader.transfers()).toEqual({queue: [], receipts: 1, units: [1]});
	await a.request.click();
	await b.consent.getByRole("button", {name: "Allow takeover"}).click();
	await a.role("rowan", "editor");
	expect(await a.finishPortrait()).toBeNull();
	expect(await reader.rescue()).toBeFalsy();
	expect(await reader.transfers()).toEqual({queue: [], receipts: 1, units: [1]});
});

test.describe("phone and keyboard handoff", () => {
	test.use({hasTouch: true, viewport: {width: 390, height: 844}});

	test("unsubmitted input blocks a handoff, Escape declines, and a touch handoff loads the save", async ({page}) => {
		const reader = await SheetEditingPage.seed(page, false, 150);
		const owner = await reader.tab("rowan");
		const viewer = await reader.tab("rowan");
		await viewer.phone(320, false);
		await owner.current.fill("8");
		await viewer.request.tap();
		await expect(viewer.status).toContainText("Finish or cancel");
		await expect(owner.current).toHaveValue("8");
		await owner.current.press("Tab");
		await expect(viewer.current).toHaveValue("8");
		await viewer.phone(390, true);
		await viewer.request.press("Enter");
		await expect(owner.consent).toBeVisible();
		await owner.page.keyboard.press("Escape");
		await expect(viewer.status).toContainText("kept editing");
		await viewer.request.tap();
		await owner.consent.getByRole("button", {name: "Allow takeover"}).tap();
		await viewer.role("rowan", "editor");
		await expect(viewer.current).toHaveValue("8");
		await owner.role("rowan", "viewer");
	});
});
