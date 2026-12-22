import {expect, test} from "@playwright/test";
import {flush, focusKey, getChars, getSettings, openTracker, ROSTER_KEY, row, seed, watchErrors} from "../utils/partyTracker";

/*
 * Party Tracker edit drawer and Settings (Phase 7): opening the drawer, field edits round-tripping to the store
 * with focus kept, Escape order (Settings before the drawer, then focus back to the row), the floating drawer on
 * narrow screens, Remove → Undo, the Journey activities select tracking the stored value, and the TGTT settings
 * that gate the drawer's Thelemar section.
 */

const ANN = {name: "Ann", ac: 15, classes: [{name: "Fighter", level: 3, source: "XPHB"}], journeyActions: 2, hp: {current: 20, max: 20, temp: 0}};
const charOf = async (page, id: string) => (await getChars(page)).find(c => c.id === id);

test.describe("Party Tracker page: drawer and settings", () => {
	test("open by click and by key, edits round-trip, focus kept, Esc order", async ({page}) => {
		const errs = watchErrors(page);
		const [ann, bo] = await openTracker(page, {chars: [ANN, {name: "Bo"}]});
		const drawer = page.locator("#pt-drawer");

		await page.locator(`[data-fk="open:${ann}"]`).click();
		await expect(drawer).toBeVisible();
		await expect(page.locator("#pt-dr-title")).toContainText("Ann");
		// Wide screens: the drawer sits beside the table, not over it.
		expect(await drawer.evaluate(el => getComputedStyle(el).position)).not.toBe("fixed");

		// AC: Enter commits and keeps focus in the field.
		await page.locator("#pt-dr-ac").fill("17");
		await page.locator("#pt-dr-ac").press("Enter");
		await expect.poll(async () => (await charOf(page, ann)).ac).toBe(17);
		await expect(page.locator("#pt-dr-ac")).toBeFocused();
		await expect(row(page, ann)).toContainText("17");

		// Skill cycles: none → proficient → expertise.
		const stealth = drawer.locator('.sk[data-dr="skill"][data-skill="stealth"]');
		await stealth.click();
		await expect(stealth).toHaveAttribute("data-lvl", "1");
		await stealth.click();
		await expect(stealth).toHaveAttribute("data-lvl", "2");
		expect((await charOf(page, ann)).skillProficiencies.stealth).toBe(2);

		// Add a class.
		await drawer.locator('[data-dr="add-class"]').click();
		await expect(page.locator("#pt-dr-clsName-1")).toBeVisible();
		await page.locator("#pt-dr-clsName-1").fill("Rogue");
		await page.locator("#pt-dr-clsName-1").press("Enter");
		await expect.poll(async () => (await charOf(page, ann)).classes.map(c => c.name)).toEqual(["Fighter", "Rogue"]);

		// Settings over an open drawer: Esc closes Settings first, then the drawer, handing focus to the row's name.
		await page.locator("#pt-settings-btn").click();
		await expect(page.locator("#pt-settings")).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(page.locator("#pt-settings")).toBeHidden();
		await expect(drawer).toBeVisible();
		await page.locator("#pt-dr-ac").focus();
		await page.keyboard.press("Escape");
		await expect(drawer).toBeHidden();
		await expect.poll(() => focusKey(page)).toBe(`open:${ann}`);

		// Keyboard: E on a focused row opens that character.
		await page.locator(`[data-fk="row:${bo}"]`).focus();
		await page.keyboard.press("e");
		await expect(drawer).toBeVisible();
		await expect(page.locator("#pt-dr-title")).toContainText("Bo");
		await page.keyboard.press("Escape");
		await page.locator(`[data-fk="row:${ann}"]`).focus();
		await page.keyboard.press("Enter");
		await expect(page.locator("#pt-dr-title")).toContainText("Ann");

		// Narrow screens: the drawer floats over the table.
		await page.setViewportSize({width: 1000, height: 800});
		await expect.poll(() => drawer.evaluate(el => getComputedStyle(el).position)).toBe("fixed");

		expect(errs).toEqual([]);
	});

	test("Initiative bonus: set in the drawer, then the table, the glance band and the roster all show Dex + bonus", async ({page}) => {
		const errs = watchErrors(page);
		const [ann] = await openTracker(page, {chars: [{...ANN, abilities: {dex: 14}}, {name: "Bo"}]});
		const initCell = page.locator(`tr.row[data-id="${ann}"] > *`).nth(await page.evaluate(async () => {
			const m = await import("/js/partytracker.js");
			const {getColumns} = await import("/js/partytracker/partytracker-view-columns.js");
			return getColumns({chars: m.store.getCharacters(), settings: m.store.getSettings(), lens: "combat"}).findIndex(c => c.id === "init");
		}));
		const glanceInit = page.locator(`#pt-glance .gf[data-gf="init"] li:has([data-fk="gl:init:${ann}"]) .gl-ord`);
		await expect(initCell).toHaveText("+2");
		await expect(glanceInit).toHaveText("+2");

		await page.locator(`[data-fk="open:${ann}"]`).click();
		await page.locator('#pt-drawer summary[data-fk="adj"]').click();
		const field = page.locator("#pt-dr-bonInit");
		await expect(field).toHaveValue("0");
		await field.fill("3");
		await field.press("Enter");

		await expect.poll(async () => (await charOf(page, ann)).bonuses.initiative).toBe(3);
		await expect(initCell).toHaveText("+5");
		await expect(glanceInit).toHaveText("+5");
		await expect(page.locator("#pt-drawer .hero .stat").filter({hasText: "Init"}).locator("b")).toHaveText("+5");
		await flush(page);
		const roster = await page.evaluate(k => JSON.parse(localStorage.getItem(k) || "null"), ROSTER_KEY);
		expect(roster.characters.find(c => c.id === ann).initiativeBonus).toBe(5);

		expect(errs).toEqual([]);
	});

	test("Remove from party, then Undo", async ({page}) => {
		const errs = watchErrors(page);
		const [ann] = await openTracker(page, {chars: [ANN, {name: "Bo"}]});
		await page.locator(`[data-fk="open:${ann}"]`).click();
		await page.locator('#pt-drawer [data-dr="remove"]').click();
		await expect(row(page, ann)).toHaveCount(0);
		await expect(page.locator("#pt-drawer")).toBeHidden();
		const toast = page.locator("#pt-toasts .toast").filter({hasText: "Ann"});
		await expect(toast).toBeVisible();
		await toast.locator('[data-t="undo"]').click();
		await expect(row(page, ann)).toHaveCount(1);
		expect((await charOf(page, ann)).ac).toBe(15);
		expect(errs).toEqual([]);
	});

	// Drawer edits aren't undoable (store.updateCharacter isn't), so "the select follows the store" is checked through
	// external changes: another tab, an import or the roster publishing must never leave a stale value on screen.
	test("Journey activities select shows the stored value after a pick and after external changes", async ({page}) => {
		const errs = watchErrors(page);
		const [ann] = await openTracker(page, {chars: [ANN]});
		await page.locator(`[data-fk="open:${ann}"]`).click();
		const ja = page.locator("#pt-dr-ja");
		await expect(ja).toHaveValue("2");

		await ja.focus();
		await ja.selectOption("3");
		await expect.poll(async () => (await charOf(page, ann)).journeyActions).toBe(3);
		await expect(ja).toHaveValue("3");
		await expect(ja).toBeFocused();

		for (const n of [4, 1]) {
			await page.evaluate(async ({id, n}) => {
				const m = await import("/js/partytracker.js");
				m.store.updateCharacter(id, {journeyActions: n});
			}, {id: ann, n});
			await expect(ja).toHaveValue(String(n));
		}

		expect(errs).toEqual([]);
	});

	test("TGTT master gates its subs and the drawer's Thelemar section; exhaustion variant persists", async ({page}) => {
		const errs = watchErrors(page);
		const [ann] = await openTracker(page, {chars: [ANN]});
		await page.locator(`[data-fk="open:${ann}"]`).click();
		await expect(page.locator('#pt-drawer [data-section="tgtt"]')).toHaveCount(0);

		await page.locator("#pt-settings-btn").click();
		const master = page.locator('[data-setting="pt-set-tgtt"]');
		const carry = page.locator('[data-setting="pt-set-carry"]');
		await expect(master).toHaveAttribute("aria-checked", "false");
		await expect(carry).toBeDisabled();

		await master.click();
		await expect(master).toHaveAttribute("aria-checked", "true");
		await expect(master).toBeFocused();
		await expect(carry).toBeEnabled();
		expect((await getSettings(page)).enableTgtt).toBe(true);
		await expect(page.locator('#pt-drawer [data-section="tgtt"]')).toBeVisible();

		await page.locator("#pt-set-exhaustion").focus();
		await page.locator("#pt-set-exhaustion").selectOption("2024");
		await expect(page.locator("#pt-set-exhaustion")).toBeFocused();
		await expect.poll(async () => (await getSettings(page)).exhaustionRules).toBe("2024");

		await page.evaluate(async () => { const m = await import("/js/partytracker.js"); await m.store.pFlush(); });
		await page.reload();
		await seed(page, {});
		await page.locator("#pt-settings-btn").click();
		await expect(page.locator("#pt-set-exhaustion")).toHaveValue("2024");
		await expect(page.locator('[data-setting="pt-set-tgtt"]')).toHaveAttribute("aria-checked", "true");

		expect(errs).toEqual([]);
	});
});
