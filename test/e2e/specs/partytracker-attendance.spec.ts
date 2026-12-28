import {expect, test} from "@playwright/test";
import {getChars, openTracker, row, watchErrors} from "../utils/partyTracker";
import {closeMorning, fk, journeyPlayer, openJourney, openLegacyPair, readJourney} from "../utils/partyJourney";
import {readAttendanceEncounter, seedAttendanceEncounter, setAttendanceCombatInitiative} from "../utils/encounterWorkspaceUi";

test.describe("Temporary Party Tracker attendance", () => {
	test.setTimeout(90_000);
	test.beforeEach(async ({context}) => {
		await context.route("**/homebrew/index.json", route => route.fulfill({json: {toImport: []}}));
	});

	test("absence, Undo and return sync to Journey and combat without changing completed steps or saved combatants", async ({page: pt, context}) => {
		const jt = await context.newPage();
		const combat = await context.newPage();
		const errors = [pt, jt, combat].map(watchErrors);
		await openLegacyPair(pt);
		const original = await getChars(pt);
		await openJourney(jt);
		await closeMorning(jt);
		const morning = (await readJourney(jt))?.segments[0];
		await seedAttendanceEncounter(combat);
		await combat.keyboard.press("Shift+A");
		await combat.locator('[data-ewc-fk="add-tab-party"]').click();
		await combat.locator('[data-ewc-fk="add-pt-go"]').click();
		await expect(combat.locator(".ewc-row")).toHaveCount(4);
		await setAttendanceCombatInitiative(combat, "Rowan", 20);
		await setAttendanceCombatInitiative(combat, "Mira", 12);
		await combat.locator('[data-ewc-act="next"]').click();
		let saved = await readAttendanceEncounter(combat);
		const rowanId = saved.instances.find((it: {monster: {name: string}, id: string}) => it.monster.name === "Rowan")?.id;
		expect(rowanId).toBeTruthy();
		await expect.poll(async () => (await readAttendanceEncounter(combat)).turn.activeId).toBe(rowanId);
		saved = await readAttendanceEncounter(combat);

		await row(pt, "rowan").focus();
		await pt.keyboard.press("Enter");
		await fk(pt, "dr-attendance").focus();
		await pt.keyboard.press("Enter");
		await expect(fk(pt, "dr-attendance")).toBeFocused();
		await expect(fk(pt, "dr-attendance")).toHaveText("Mark present");
		await pt.keyboard.press("Escape");
		await expect(fk(pt, "absent-open:rowan")).toBeFocused();
		await expect(row(pt, "rowan")).toHaveCount(0);
		await expect.poll(() => journeyPlayer(jt, "Rowan")).toBeNull();
		await expect(fk(jt, "rail-0")).toContainText("Moderate 9");
		expect((await readJourney(jt))?.segments[0]).toEqual(morning);
		await expect(combat.locator(".ewc-row").filter({hasText: "Rowan"})).toHaveCount(0);
		await expect(combat.locator(".ewc-row").filter({hasText: "Unlinked ally"})).toHaveCount(1);
		expect(await readAttendanceEncounter(combat)).toEqual(saved);
		await combat.locator('[data-ewc-act="next"]').click();
		await expect.poll(async () => (await readAttendanceEncounter(combat)).turn.activeId).toBe("goblin");
		const afterTurn = await readAttendanceEncounter(combat);
		expect(afterTurn.instances).toEqual(saved.instances);
		saved = afterTurn;

		await pt.keyboard.press("ControlOrMeta+z");
		await expect(row(pt, "rowan")).toHaveCount(1);
		await expect.poll(() => journeyPlayer(jt, "Rowan")).not.toBeNull();
		await expect(combat.locator(".ewc-row")).toHaveCount(4);

		for (const id of ["rowan", "mira"]) {
			await row(pt, id).focus();
			await pt.keyboard.press("Enter");
			await fk(pt, "dr-attendance").click();
			await pt.keyboard.press("Escape");
		}
		await expect(pt.getByText("Everyone is absent.", {exact: false})).toBeVisible();
		await expect(fk(jt, "sync-btn")).toContainText("Live party · 0");
		await expect(combat.locator(".ewc-row")).toHaveCount(2);
		await combat.keyboard.press("Shift+A");
		await combat.locator('[data-ewc-fk="add-tab-party"]').click();
		await expect(combat.locator("dialog.ewc-add")).toContainText("Everyone is absent");
		await expect(combat.locator('[data-ewc-fk="add-pt-go"]')).toBeDisabled();
		await combat.keyboard.press("Escape");
		await pt.reload();
		await jt.reload();
		await combat.reload();
		await expect(fk(pt, "return:rowan")).toBeVisible();
		await expect(fk(jt, "sync-btn")).toContainText("Live party · 0");
		await expect(fk(jt, "rail-0")).toContainText("Moderate 9");
		await expect(combat.locator(".ewc-row")).toHaveCount(2);
		expect(await readAttendanceEncounter(combat)).toEqual(saved);
		for (const id of ["rowan", "mira"]) await fk(pt, `return:${id}`).click();
		await expect(fk(pt, "open:mira")).toBeFocused();
		await expect.poll(() => getChars(pt)).toEqual(original);
		await expect(fk(jt, "sync-btn")).toContainText("Live party · 2");
		await expect(combat.locator(".ewc-row")).toHaveCount(4);
		expect(await readAttendanceEncounter(combat)).toEqual(saved);
		expect((await readJourney(jt))?.segments[0]).toEqual(morning);
		for (let i = 0; i < 3; ++i) {
			const previous = (await readAttendanceEncounter(combat)).turn.activeId;
			await combat.locator('[data-ewc-act="next"]').click();
			await expect.poll(async () => (await readAttendanceEncounter(combat)).turn.activeId).not.toBe(previous);
		}
		await expect.poll(async () => (await readAttendanceEncounter(combat)).turn.activeId).toBe(rowanId);
		expect(errors.flat()).toEqual([]);
	});

	test("absent management is readable and keyboard-operable on desktop/mobile in day/night", async ({page}, testInfo) => {
		await openTracker(page, {chars: [{name: "Occasional adventurer", isPresent: false, hp: {current: 27, max: 31, temp: 0}}]});
		for (const size of [{width: 1440, height: 900}, {width: 390, height: 844}]) {
			await page.setViewportSize(size);
			for (const night of [false, true]) {
				await page.evaluate(night => document.documentElement.classList.toggle("ve-night-mode", night), night);
				await expect(page.getByRole("button", {name: "Mark Occasional adventurer present"})).toBeInViewport();
				expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width);
				await page.screenshot({path: testInfo.outputPath(`attendance-${size.width}-${night ? "night" : "day"}.png`)});
			}
		}
		await page.getByRole("button", {name: "Occasional adventurer", exact: true}).focus();
		await page.keyboard.press("Enter");
		await expect(fk(page, "dr-attendance")).toHaveText("Mark present");
		await fk(page, "dr-attendance").focus();
		await page.keyboard.press("Enter");
		await expect(fk(page, "dr-attendance")).toHaveText("Mark absent");
		await page.keyboard.press("Escape");
		await expect(page.locator("tr.row")).toHaveCount(1);
	});
});
