import {expect, test} from "@playwright/test";
import {
	assertMinionFailedSaveRetry,
	assertMinionGroupResponsive,
	assertMinionTrackedLifecycle,
	assertRetainedMinionResult,
	openMinionGroupFromMenu,
	reviewMinionGroup,
	rollAndApplyMinionGroup,
	seedMinionGroup,
	trackMinionGroupErrors,
} from "../utils/encounterMinionGroup";

test("Close cancels application; real persistence failure retains dice for one retry", async ({page}) => {
	const errors = trackMinionGroupErrors(page);
	await seedMinionGroup(page);
	await openMinionGroupFromMenu(page);
	await reviewMinionGroup(page);
	await assertMinionFailedSaveRetry(page);
	expect(errors).toEqual([]);
});

test("Group menu → one multi-type tracked hit → undo, redo and durable reload", async ({page}) => {
	const errors = trackMinionGroupErrors(page);
	await seedMinionGroup(page);
	await openMinionGroupFromMenu(page);
	await reviewMinionGroup(page);
	await rollAndApplyMinionGroup(page);
	await assertMinionTrackedLifecycle(page);
	expect(errors).toEqual([]);
});

test("Individual simultaneous opportunity attack → retained external receipt; responsive day/night dialog", async ({page}) => {
	const errors = trackMinionGroupErrors(page);
	await seedMinionGroup(page, {individual: true});
	await openMinionGroupFromMenu(page);
	await assertMinionGroupResponsive(page);
	await reviewMinionGroup(page, {external: true, opportunity: true});
	await assertRetainedMinionResult(page);
	expect(errors).toEqual([]);
});
