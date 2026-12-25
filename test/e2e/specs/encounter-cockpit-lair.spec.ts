import {expect, test} from "@playwright/test";
import {EncounterLairPage} from "../pages/EncounterLairPage";

test("legendary editing attaches loaded lair/regional groups, preserves drafts and source data, removes and reloads", async ({page}) => {
	const lair = new EncounterLairPage(page);
	await lair.seed();
	const dragon = await lair.creature("dragon");
	const goblin = await lair.creature("goblin");
	await lair.view("dragon");
	await lair.assertRendered("Lair Actions");
	await lair.assertRendered("Regional Effects");

	const prep = await lair.prep("goblin");
	await lair.choose(prep, "red dragon|mm");
	await expect(prep).toContainText("Will use Red Dragon");
	await lair.applyPrep();
	await expect.poll(() => lair.creature("goblin")).toMatchObject({group: {name: "Red Dragon", source: "MM"}});
	await lair.assertRendered("Lair Actions");
	expect(await lair.reminderCount()).toBe(0);
	expect((await lair.creature("goblin")).snapshot).toEqual(goblin.snapshot);

	const modal = await lair.edit("goblin");
	await modal.getByLabel("Strength", {exact: true}).fill("18");
	await lair.choose(modal, "red dragon|xmm");
	await modal.getByRole("tab", {name: "Advanced JSON", exact: true}).click();
	await modal.getByRole("tab", {name: "Guided", exact: true}).click();
	await expect(modal).toContainText("Will use Red Dragon");
	await modal.getByRole("button", {name: "Apply Quick Edit", exact: true}).click();
	await expect.poll(() => lair.creature("goblin")).toMatchObject({str: 18, group: {name: "Red Dragon", source: "XMM"}, operations: ["patch", "setLegendaryGroup"]});
	await lair.closeEditor();
	await lair.assertRendered("Regional Effects");
	await lair.assertRendered("Lair Actions", false);
	expect((await lair.creature("goblin")).hp).toEqual(goblin.hp);
	expect((await lair.creature("goblin")).legendary).toEqual(goblin.legendary);
	await lair.undo();
	await expect.poll(() => lair.creature("goblin")).toMatchObject({str: goblin.str, group: {source: "MM"}});
	await lair.redo();
	await expect.poll(() => lair.creature("goblin")).toMatchObject({str: 18, group: {source: "XMM"}});
	await lair.reload();
	await expect.poll(() => lair.creature("goblin")).toMatchObject({str: 18, group: {source: "XMM"}});
	await lair.view("dragon"); await lair.assertRendered("Lair Actions");

	const original = await lair.prep("dragon");
	await original.getByRole("button", {name: "Remove group", exact: true}).click();
	await lair.applyPrep();
	await expect.poll(() => lair.creature("dragon")).toMatchObject({group: null});
	await lair.assertRendered("Lair Actions", false);
	await lair.undo();
	await expect.poll(() => lair.creature("dragon")).toMatchObject({group: dragon.group});
	await lair.redo();
	await expect.poll(() => lair.creature("dragon")).toMatchObject({group: null});
	await lair.reload();
	expect((await lair.creature("dragon")).group).toBeNull();
	expect((await lair.creature("dragon")).snapshot).toEqual(dragon.snapshot);

	const finalPrep = await lair.prep("goblin");
	await lair.choose(finalPrep, "red dragon|mm"); await lair.applyPrep();
	await finalPrep.getByRole("button", {name: "Add initiative-20 reminder", exact: true}).click();
	await expect.poll(() => lair.reminderCount()).toBe(1);
	await expect(finalPrep.getByRole("button", {name: "Add initiative-20 reminder", exact: true})).toBeDisabled();
	await lair.undo();
	await expect.poll(() => lair.reminderCount()).toBe(0);
	expect((await lair.creature("goblin")).group).toMatchObject({source: "MM"});
	expect(lair.errors).toEqual([]);
});

test("source loading failure keeps group identity and reload retries without changing the creature", async ({page}) => {
	const lair = new EncounterLairPage(page);
	await lair.seed();
	await lair.failSourceAndRecover();
});
