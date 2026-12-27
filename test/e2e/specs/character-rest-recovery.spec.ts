import {expect, test} from "@playwright/test";
import {RestRecoveryPage} from "../pages/RestRecoveryPage";
import {clearCharacterStorage} from "../utils/characterStorage";

test.use({hasTouch: true, actionTimeout: 10000});

test("rest dialogs keep drafts, show actual gains, and save one reversible rest", async ({page}, testInfo) => {
	test.setTimeout(120000);
	await clearCharacterStorage(page);
	const rest = new RestRecoveryPage(page);
	await rest.seed();
	const before = await rest.balances(true);
	expect(before).toMatchObject({temp: 3, minute: 0, slot: 0, pact: 0, reserve: 0, charges: [4, 4, 4]});
	await rest.open("short");
	await expect(rest.preview).toContainText("Roll 1d6 on Finish");
	await expect(rest.preview).toContainText("Unsupported formula: special");
	await expect(rest.preview).toContainText("Pact slots");
	await expect(rest.preview).toContainText("Camp reserve");
	await rest.rollDie();
	await rest.inspect();
	expect(await rest.rolls()).toBe(0);
	expect(await rest.balances()).toEqual(before);
	await rest.cancel();
	expect(await rest.balances(true)).toEqual(before);
	await expect(rest.undo).toHaveCount(0);

	for (const kind of ["short", "long"] as const) {
		await rest.open(kind);
		if (kind === "short") await rest.rollDie();
		else await expect(rest.preview).toContainText("Dusk wand");
		for (const width of [1280, 320, 390]) {
			for (const night of [true, false]) await rest.checkLayout(width, night, testInfo.outputPath(`${kind}-${width}-${night ? "night" : "day"}.png`));
		}
		await rest.finish();
		const short = kind === "short";
		const expected = {
			...before,
			hp: before.hp + 1,
			temp: short ? 3 : 0,
			dice: before.dice - Number(short),
			minute: short ? 60 : 480,
			slot: short ? 0 : 2,
			pact: 1,
			reserve: short ? 1 : 3,
			charges: short ? [5, 4, 4] : [4, 5, 4],
		};
		await expect.poll(() => rest.balances(true)).toEqual(expected);
		expect(await rest.balances()).toEqual(expected);
		expect(await rest.rolls()).toBe(1);
		if (short) {
			await expect(rest.result).toContainText("1d6 rolled 3 · +1 (4 → 5/5)");
			await rest.failUndoSave();
			expect(await rest.balances(true)).toEqual(expected);
			expect(await rest.balances()).toEqual(expected);
		} else await expect(rest.result).toContainText("Dusk wand");
		await rest.undo.press("Enter");
		await expect(rest.undo).toHaveCount(0);
		await expect.poll(() => rest.balances(true)).toEqual(before);
		await rest.dismissNotifications();
	}
	await rest.reload(before.id);
	expect(await rest.balances()).toEqual(before);
	await expect(rest.undo).toHaveCount(0);
});
