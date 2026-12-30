import {expect, test} from "@playwright/test";
import {EncounterOverkillPage} from "../pages/EncounterOverkillPage";

test.describe("Explicit weapon overkill through the full cockpit", () => {
	test("native numeric-special HP, ordered residual, one Undo and durable reload", async ({page}) => {
		const overkill = new EncounterOverkillPage(page);
		await overkill.seed();
		await overkill.declare({amount: "13", extras: ["m3", "m2", "m4"]});
		await overkill.control("up-m2").click();
		await overkill.review();
		await expect(overkill.panel.locator(".ewc-overkill__steps")).toContainText("raw 13, adjusted 13, applied 13, HPmax 6, carry 7");
		await expect(overkill.panel.locator(".ewc-overkill__steps")).toContainText("raw 1, adjusted 1, applied 1, HPmax 6, carry 0");
		await overkill.apply();
		await expect(overkill.panel).toContainText("Attack saved");
		await expect.poll(() => overkill.getHp()).toEqual([0, 0, 0, 6]);
		await overkill.inspectLayouts();
		await overkill.undo();
		await expect.poll(() => overkill.getHp()).toEqual([6, 6, 6, 6]);
		await overkill.reload();
		await expect.poll(() => overkill.getHp()).toEqual([6, 6, 6, 6]);
		await expect(page.locator(".ewc-row")).toHaveCount(4);
	});

	test("real MM conversion, ranged geometry and explicit mixed allocations", async ({page}) => {
		const overkill = new EncounterOverkillPage(page);
		await overkill.seed({converted: true});
		const max = (await overkill.getSaved()).instances[0].hp.max;
		await overkill.declare({amount: `${max + 1}`, extras: ["m2", "m3", "m4"], ranged: true});
		await overkill.control("add-component").click();
		await overkill.control("amount-part2").fill(`${max}`);
		await overkill.control("type-part2").selectOption("radiant");
		await overkill.control("geometry").uncheck();
		await overkill.review();
		await expect(overkill.panel).toContainText("confirm every extra");
		await overkill.control("geometry").check();
		await overkill.review();
		await overkill.allocate({"slashing:nonmagicalAttack": 1, "radiant:magicalAttack": max});
		await overkill.panel.locator('[data-ewc-convention="m2"]').check();
		await overkill.review();
		await overkill.allocate({"slashing:nonmagicalAttack": 0, "radiant:magicalAttack": 1});
		await overkill.apply();
		await expect(overkill.panel).toContainText("Attack saved");
		await expect.poll(() => overkill.getHp()).toEqual([0, 0, 0, max]);
		await overkill.reload();
		await expect.poll(() => overkill.getHp()).toEqual([0, 0, 0, max]);
	});

	test("real source dialogs cancel atomically and retry a failed save without repeating valid rulings", async ({page}) => {
		const overkill = new EncounterOverkillPage(page);
		await overkill.seed({sourceTrait: true});
		await overkill.declare({amount: "7", extras: ["m2"]});
		await overkill.review();
		await overkill.apply();
		await overkill.sourceDialog.getByRole("button", {name: "Cancel", exact: true}).click();
		await expect(overkill.panel).toContainText("Attack not applied");
		await expect.poll(() => overkill.getHp()).toEqual([6, 6, 6, 6]);
		await overkill.failNextAttackSave();
		await overkill.apply();
		await overkill.confirmSource("actAtZeroUntilOwnTurnEnd");
		await overkill.confirmSource();
		await expect(overkill.panel).toContainText("Attack not applied");
		await expect.poll(() => overkill.getHp()).toEqual([6, 6, 6, 6]);
		await overkill.apply();
		await expect(overkill.panel).toContainText("Attack saved");
		await expect(overkill.sourceDialog).toHaveCount(0);
		await expect.poll(() => overkill.getHp()).toEqual([0, 0, 6, 6]);
		await overkill.undo();
		await expect.poll(() => overkill.getHp()).toEqual([6, 6, 6, 6]);
	});
});
