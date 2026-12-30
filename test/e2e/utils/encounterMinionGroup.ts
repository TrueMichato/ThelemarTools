import {expect, type Page} from "@playwright/test";

const dialog = (page: Page) => page.locator("[data-ewc-minion-group]");
const field = (page: Page, key: string) => dialog(page).locator(`[data-ewc-fk="mg-${key}"]`);

export function trackMinionGroupErrors (page: Page): string[] {
	const errors: string[] = [];
	page.on("pageerror", err => errors.push(err.message));
	page.on("console", msg => {
		if (msg.type() === "error" && !msg.location().url.endsWith("/sw-injector.js")) errors.push(msg.text());
	});
	return errors;
}

export async function seedMinionGroup (page: Page, {individual = false} = {}): Promise<void> {
	await page.goto("/encounterworkspace.html?ew=1");
	await page.locator("#encounter-workspace[aria-busy='false']").waitFor();
	await page.evaluate(async isIndividual => {
		const fixturePath = "/test/jest/helpers/minion-group-fixtures.js";
		const {makeMinionGroupState, MINION_ATTACKS} = await import(fixturePath);
		const state = await makeMinionGroupState({mode: isIndividual ? "individual" : "shared", attack: MINION_ATTACKS.regurgitate});
		const {monster} = await (await fetch("/data/bestiary/bestiary-mm.json")).json();
		const goblin = monster.find((it: {name: string}) => it.name === "Goblin");
		const mage = monster.find((it: {name: string}) => it.name === "Mage");
		if (!goblin || !mage) throw new Error("The real MM rendering fixtures are missing.");
		state.instances.forEach((it: {id: string; monster: object}) => { it.monster = {...(it.id === "m6" ? mage : goblin), ...it.monster}; });
		state.autoGrouped = true;
		const {StorageUtil} = globalThis as typeof globalThis & {StorageUtil: {pSetForPage: (key: string, value: unknown, options: {page: string}) => Promise<void>}};
		await StorageUtil.pSetForPage("encounterWorkspaceState", state, {page: "encounterworkspace.html"});
	}, individual);
	await page.goto("/encounterworkspace.html?ew=2");
	await page.locator("#ew-cockpit[aria-busy='false']").waitFor();
	await expect(page.locator(".ewc-row")).toHaveCount(6);
	// Verify this checkout's leaf was fetched, rather than reusing an unrelated default-port server.
	expect(await page.evaluate(async () => (await (await fetch("/js/encounterworkspace/cockpit/features/act-minion-group-model.js")).text()).includes("preset:${effect.key}"))).toBe(true);
}

export async function openMinionGroupFromMenu (page: Page): Promise<void> {
	for (const id of ["m1", "m2", "m3", "m4"]) {
		const checkbox = page.locator(`.ewc-row[data-ewc-id="${id}"] .ewc-row__chk input`);
		if (!(await checkbox.isChecked())) await checkbox.check();
	}
	await page.locator("[data-ewc-flow='group-open']").click();
	await page.locator("[data-ewc-flow='minion-group-attack']").click();
	await expect(dialog(page)).toBeVisible();
	await expect(page.locator("[data-ewc-flow='group-dialog']")).toBeHidden();
}

export async function reviewMinionGroup (page: Page, {external = false, opportunity = false} = {}): Promise<void> {
	for (const id of ["m1", "m2", "m3", "m4"]) await field(page, `member-${id}`).check();
	if (opportunity) {
		await field(page, "kind").selectOption("opportunity");
	}
	await field(page, "actionKey").selectOption({label: "Regurgitate (Group Attack)"});
	await field(page, "attackMode").selectOption("melee");
	if (external) {
		await field(page, "targetName").fill("Untracked adventurer");
		await field(page, "targetName").blur();
		await field(page, "ac").fill("14");
		await field(page, "ac").blur();
	} else await field(page, "targetId").selectOption("m6");
	await field(page, "source").selectOption("nonmagicalAttack");
	for (const id of ["m1", "m2", "m3", "m4"]) {
		for (const key of ["reach", "economy", "modifiers"]) await field(page, `${key}-${id}`).check();
		await field(page, `cover-${id}`).selectOption("none");
	}
	for (const key of ["sourceReview", "acReview", "responses"]) await field(page, key).check();
	if (opportunity) await field(page, "event").check();
}

export async function rollAndApplyMinionGroup (page: Page, {external = false, opportunity = false} = {}): Promise<void> {
	await page.evaluate(() => { Math.random = () => 0.999; });
	await dialog(page).locator("[data-ewc-minion-roll]").click();
	await expect(dialog(page).locator("[data-ewc-minion-result]")).toContainText("total 28");
	await dialog(page).getByText("Attack receipt", {exact: true}).click();
	await expect(dialog(page).locator(".ewc-minion-group__result")).toContainText("Static damage: 2 x4 = 8 bludgeoning + 2 x4 = 8 acid");
	if (opportunity) await expect(dialog(page).locator(".ewc-minion-group__result")).toContainText("Opportunity");
	await dialog(page).locator("[data-ewc-minion-apply]").click();
	await expect(dialog(page).locator("[data-ewc-minion-status]")).toContainText(external ? "Receipt saved only" : "Attack applied once");
	await expect(dialog(page).locator("[data-ewc-minion-apply]")).toBeDisabled();
}

export async function closeMinionGroup (page: Page): Promise<void> {
	await dialog(page).getByRole("button", {name: "Close (retain result)", exact: true}).click();
	await expect(dialog(page)).toBeHidden();
}

export async function assertMinionTrackedLifecycle (page: Page): Promise<void> {
	await closeMinionGroup(page);
	await expect(page.locator('.ewc-row[data-ewc-id="m6"] .ewc-row__hp')).toContainText("24");
	await page.keyboard.press("ControlOrMeta+z");
	await expect(page.locator('.ewc-row[data-ewc-id="m6"] .ewc-row__hp')).toContainText("40");
	await page.keyboard.press("ControlOrMeta+Shift+z");
	await expect(page.locator('.ewc-row[data-ewc-id="m6"] .ewc-row__hp')).toContainText("24");
	await page.reload();
	await page.locator("#ew-cockpit[aria-busy='false']").waitFor();
	await expect(page.locator('.ewc-row[data-ewc-id="m6"] .ewc-row__hp')).toContainText("24");
	if (await page.locator("[data-ewc-flow='log-toggle']").getAttribute("aria-expanded") === "false") await page.locator("[data-ewc-flow='log-toggle']").click();
	await expect(page.locator(".ewc-log")).toContainText("Static damage: 2 x4 = 8 bludgeoning + 2 x4 = 8 acid");
}

export async function assertMinionGroupResponsive (page: Page): Promise<void> {
	for (const [width, height, night] of [[1280, 800, false], [390, 844, true]] as const) {
		await page.setViewportSize({width, height});
		await page.evaluate(isNight => document.documentElement.classList.toggle("ve-night-mode", isNight), night);
		await field(page, "targetName").focus();
		await field(page, "targetName").fill("Very long external target name for responsive review");
		await field(page, "targetName").blur();
		const layout = await dialog(page).evaluate(el => {
			const rect = el.getBoundingClientRect();
			const foot = el.querySelector<HTMLElement>(".ewc-prompt__foot")!;
			const scroll = el.querySelector<HTMLElement>(".ewc-minion-group__scroll")!;
			return {left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, viewport: innerWidth, height: innerHeight, scrolls: scroll.scrollHeight > scroll.clientHeight, overflow: scroll.scrollWidth - scroll.clientWidth, footBottom: foot.getBoundingClientRect().bottom};
		});
		expect(layout.left).toBeGreaterThanOrEqual(0);
		expect(layout.right).toBeLessThanOrEqual(width);
		expect(layout.bottom).toBeLessThanOrEqual(height);
		expect(layout.overflow).toBeLessThanOrEqual(1);
		expect(layout.footBottom).toBeLessThanOrEqual(layout.bottom);
		expect(layout.scrolls).toBe(true);
		await page.screenshot({path: `test-results/minion-group-${width}-${night ? "night" : "day"}.png`});
	}
}

export async function assertRetainedMinionResult (page: Page): Promise<void> {
	await page.evaluate(() => { Math.random = () => 0.999; });
	await dialog(page).locator("[data-ewc-minion-roll]").click();
	await closeMinionGroup(page);
	await openMinionGroupFromMenu(page);
	await expect(dialog(page).locator("[data-ewc-minion-result]")).toContainText("total 28");
	await dialog(page).locator("[data-ewc-minion-apply]").click();
	await expect(dialog(page).locator("[data-ewc-minion-status]")).toContainText("Receipt saved only");
	await closeMinionGroup(page);
	await expect(page.locator('.ewc-row[data-ewc-id="m6"] .ewc-row__hp')).toContainText("40");
	await page.reload();
	await page.locator("#ew-cockpit[aria-busy='false']").waitFor();
	await expect(page.locator(".ewc-log")).toContainText("receipt only");
	await expect(page.locator('.ewc-row[data-ewc-id="m6"] .ewc-row__hp')).toContainText("40");
}

export async function assertMinionFailedSaveRetry (page: Page): Promise<void> {
	await page.evaluate(() => { Math.random = () => 0.999; });
	await dialog(page).locator("[data-ewc-minion-roll]").click();
	await closeMinionGroup(page);
	await expect(page.locator('.ewc-row[data-ewc-id="m6"] .ewc-row__hp')).toContainText("40");
	await openMinionGroupFromMenu(page);
	await expect(dialog(page).locator("[data-ewc-minion-result]")).toContainText("total 28");
	await page.evaluate(() => {
		const {StorageUtil} = globalThis as typeof globalThis & {StorageUtil: {pSetForPage: (key: string, value: unknown, options: {page: string}) => Promise<void>}};
		const original = StorageUtil.pSetForPage.bind(StorageUtil);
		StorageUtil.pSetForPage = async (key, value, options) => {
			if (key === "encounterWorkspaceState") {
				StorageUtil.pSetForPage = original;
				throw new Error("S8 controlled failed persistence");
			}
			return original(key, value, options);
		};
	});
	await dialog(page).locator("[data-ewc-minion-apply]").click();
	await expect(dialog(page).locator("[data-ewc-minion-status]")).toContainText("Outcome not applied");
	await expect(page.locator('.ewc-row[data-ewc-id="m6"] .ewc-row__hp')).toContainText("40");
	await expect(dialog(page).locator("[data-ewc-minion-result]")).toContainText("total 28");
	await expect(dialog(page).locator("[data-ewc-minion-apply]")).toBeEnabled();
	await page.evaluate(() => { Math.random = () => { throw new Error("Retry must not reroll"); }; });
	await dialog(page).locator("[data-ewc-minion-apply]").click();
	await expect(dialog(page).locator("[data-ewc-minion-status]")).toContainText("Attack applied once: 16");
	await expect(dialog(page).locator("[data-ewc-minion-apply]")).toBeDisabled();
	await closeMinionGroup(page);
	await expect(page.locator("[data-ewc-flow='group-open']")).toBeFocused();
	await expect(page.locator('.ewc-row[data-ewc-id="m6"] .ewc-row__hp')).toContainText("24");
}
