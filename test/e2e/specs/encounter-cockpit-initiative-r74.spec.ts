import {expect, test} from "@playwright/test";
import {EncounterInitiativeR74Page} from "../pages/EncounterInitiativeR74Page";

test("default Stack is one real turn; mode switches, batch, jump and reload preserve member state", async ({page}) => {
	const cockpit = new EncounterInitiativeR74Page(page);
	await cockpit.seedInitiative(6);
	await cockpit.stack();
	await expect.poll(async () => (await cockpit.snapshot()).groups.length).toBe(1);
	await cockpit.next();
	await expect.poll(async () => (await cockpit.snapshot()).turn.round).toBe(1);
	await cockpit.next();
	await expect.poll(async () => (await cockpit.snapshot()).turn.round).toBe(2);
	const members = (await cockpit.snapshot()).instances;
	await cockpit.mode("subgroups", 2);
	await expect.poll(async () => (await cockpit.snapshot()).groups.length).toBe(3);
	await cockpit.batch();
	await expect.poll(async () => (await cockpit.snapshot()).groups.map(it => it.initiative)).toEqual([11, 12, 13]);
	const target = (await cockpit.snapshot()).groups[1].id;
	await cockpit.jump(1);
	await expect.poll(async () => (await cockpit.snapshot()).turn).toEqual({round: 2, activeId: target});
	expect((await cockpit.snapshot()).instances).toEqual(members);
	await cockpit.reload();
	expect((await cockpit.snapshot()).turn).toEqual({round: 2, activeId: target});
	await cockpit.mode("individual");
	await expect.poll(async () => (await cockpit.snapshot()).groups.length).toBe(0);
	expect((await cockpit.snapshot()).instances.map(it => it.initiative)).toEqual([14, 14, 14, 14, 14, 14]);
	expect(cockpit.errors).toEqual([]);
});

test("30 creatures can act as six bands of five with reachable rail controls", async ({page}) => {
	const cockpit = new EncounterInitiativeR74Page(page);
	await cockpit.seedInitiative(30);
	await cockpit.stack();
	await cockpit.mode("subgroups", 5);
	await expect.poll(async () => (await cockpit.snapshot()).groups.map(it => it.memberIds.length)).toEqual([5, 5, 5, 5, 5, 5]);
	await cockpit.next();
	await expect.poll(async () => (await cockpit.snapshot()).turn.round).toBe(1);
	await cockpit.jump(4);
	await expect.poll(async () => {
		const state = await cockpit.snapshot();
		return state.turn.activeId === state.groups[4].id && state.turn.round === 1;
	}).toBe(true);
	await cockpit.capture("test-results/encounter-initiative-r74-desktop.png", 1440);
	await cockpit.capture("test-results/encounter-initiative-r74-narrow.png", 800);
	expect(cockpit.errors).toEqual([]);
});
