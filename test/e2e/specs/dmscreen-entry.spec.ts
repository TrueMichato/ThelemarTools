import {expect, test} from "@playwright/test";
import {DmScreenPage} from "../pages/DmScreenPage";

for (const [width, height, columns, rows] of [[390, 844, 1, 2], [844, 352, 2, 1], [768, 768, 2, 2], [1440, 900, 3, 2]]) {
	test(`DM Screen ${width}x${height}: Blank keeps every add target keyboard accessible`, async ({page}) => {
		const dm = new DmScreenPage(page);
		await dm.open(width, height);
		if (width === 390) await expect(dm.board).toHaveCSS("width", "347px");
		await expect(dm.addPanels).toHaveCount(columns * rows);
		const blank = dm.start.getByRole("button", {name: "Blank", exact: true});
		await expect(blank).toBeInViewport({ratio: 1});
		await dm.tabTo(blank);
		await page.keyboard.press("Enter");
		await expect(dm.start).toHaveCount(0);
		await expect(dm.addPanels.first()).toBeFocused();
		for (let i = 0; i < columns * rows; ++i) {
			if (i) await dm.tab();
			const add = dm.addPanels.nth(i);
			await expect(add).toHaveJSProperty("tagName", "BUTTON");
			await expect(add).toBeFocused();
			await expect(add).toHaveAccessibleName(`Add panel, row ${i % rows + 1}, column ${Math.floor(i / rows) + 1}`);
			await expect(add).toBeInViewport({ratio: 1});
		}
		for (const key of ["Space", "Enter"]) {
			await page.keyboard.press(key);
			await expect(dm.dialog.getByRole("textbox")).toBeFocused();
			await page.keyboard.press("Escape");
			await expect(dm.dialog).toHaveCount(0);
			await expect(dm.addPanels.last()).toBeFocused();
		}
	});
}

test("DM Screen: keyboard add in another cell dismisses the starter and returns focus to that cell", async ({page}) => {
	const dm = new DmScreenPage(page);
	await dm.open(390, 844);
	await expect(dm.start).toBeVisible();
	await dm.tabTo(dm.board.getByRole("button", {name: "Add panel, row 2, column 1"}));
	await page.keyboard.press("Enter");
	const special = dm.dialog.getByRole("button", {name: "Special"});
	await dm.tabTo(special, true);
	await page.keyboard.press("Enter");
	await dm.tabTo(dm.addNotes);
	await page.keyboard.press("Space");
	await expect(dm.start).toHaveCount(0);
	await expect(dm.addPanels).toHaveCount(1);
	const addTab = dm.board.getByRole("button", {name: "Add tab, row 2, column 1"});
	await expect(addTab).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(special).toBeFocused();
	await page.keyboard.press("Escape");
	await expect(addTab).toBeFocused();
	await dm.tab();
	await expect(dm.board.getByRole("textbox")).toBeFocused();
});

test("DM Screen recovers a zero-size save; standalone links leave the board intact and combat adds initiative", async ({page}) => {
	const dm = new DmScreenPage(page);
	await dm.open(390, 844, {mv: 1, w: 0, h: 0, sla: "1", sls: {1: {ps: [], ex: []}}});
	await expect(dm.addPanels).toHaveCount(1);
	const before = await dm.save();
	expect(before).toMatchObject({w: 1, h: 1});
	for (const [name, path] of [["Track the party", "/partytracker.html"], ["Plan travel", "/journeytracker.html"]]) {
		const link = dm.start.getByRole("link", {name, exact: true});
		await dm.tabTo(link);
		const popup = page.waitForEvent("popup");
		await page.keyboard.press("Enter");
		const tracker = await popup;
		await expect(tracker).toHaveURL(path);
		await tracker.close();
		expect(await dm.save()).toEqual(before);
	}
	await dm.tabTo(dm.start.getByRole("button", {name: "Run combat", exact: true}), true);
	await page.keyboard.press("Space");
	await expect(dm.board.getByRole("textbox", {name: "Round"})).toHaveValue("1");
	await expect(dm.start).toHaveCount(0);
	await expect(dm.addPanels).toHaveCount(0);
	const addTab = dm.board.getByRole("button", {name: /^Add tab,/});
	await expect(addTab).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(dm.dialog.getByRole("textbox")).toBeFocused();
	await page.keyboard.press("Escape");
	await expect(addTab).toBeFocused();
	await dm.board.getByTitle("Add Player").click();
	await expect(dm.board.getByPlaceholder("Name", {exact: true})).toBeVisible();
	expect((await dm.save()).sls["1"].ps).toMatchObject([{t: 5}]);
});

test("DM Screen recovers a missing axis without discarding a tab behind an empty panel marker", async ({page}) => {
	const dm = new DmScreenPage(page);
	const tab = {t: 22, s: {characters: [{n: "Aria"}]}, r: "Party"};
	const panel = {x: 1, y: 0, w: 2, h: 1, t: 0, a: [tab], b: 0};
	await dm.open(390, 844, {mv: 1, w: 0, h: 1, sla: "1", sls: {1: {ps: [panel]}}});
	await expect(dm.start).toHaveCount(0);
	const addTab = dm.board.getByRole("button", {name: "Add tab, row 1, column 2"});
	await dm.tabTo(addTab);
	await page.keyboard.press("Enter");
	await expect(dm.dialog.getByRole("textbox")).toBeFocused();
	await page.keyboard.press("Escape");
	await expect(addTab).toBeFocused();
	const saved = await dm.save();
	expect(saved).toMatchObject({w: 3, h: 1});
	expect(saved.sls["1"].ps.find(p => p.x === 1)).toMatchObject({...panel, t: 22});
});

test("DM Screen preserves a saved wide board, active tab and both legacy tracker payloads on a phone", async ({page}) => {
	const dm = new DmScreenPage(page);
	const tabs = [
		{t: 22, r: "Party", s: {characters: [{n: "Aria"}], settings: {et: true}}},
		{t: 23, r: "Journey", s: {name: "Mountain pass", day: 7}},
	];
	const panel = {x: 1, y: 0, w: 2, h: 2, t: 23, a: tabs, b: 1};
	await dm.open(390, 844, {mv: 1, sla: "1", w: 3, h: 2, sls: {1: {ps: [panel], ex: []}}});
	await expect(dm.board.getByRole("link", {name: "Open the Journey Tracker"})).toBeVisible();
	await expect(dm.board.getByText(/bring this journey over, choose Import from DM Screen/)).toBeVisible();
	await expect(dm.board).not.toContainText(/journey from this panel will be imported automatically/i);
	await expect(dm.start).toHaveCount(0);
	await expect(dm.addPanels).toHaveCount(2);
	const addTab = dm.board.getByRole("button", {name: "Add tab, row 1, column 2"});
	await dm.tabTo(addTab);
	await page.keyboard.press("Space");
	const special = dm.dialog.getByRole("button", {name: "Special"});
	await dm.tabTo(special, true);
	await page.keyboard.press("Enter");
	await expect(special).toBeFocused();
	await page.keyboard.press("Escape");
	await expect(addTab).toBeFocused();
	const saved = await dm.save();
	expect(saved).toMatchObject({w: 3, h: 2});
	expect(saved.sls["1"].ps.find(p => p.x === 1)).toMatchObject(panel);
	await dm.reload();
	await expect(dm.board.getByRole("link", {name: "Open the Journey Tracker"})).toBeVisible();
	expect((await dm.save()).sls["1"].ps.find(p => p.x === 1)).toMatchObject(panel);
});
