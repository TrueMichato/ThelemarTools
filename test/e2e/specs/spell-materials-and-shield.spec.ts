import {expect, test} from "@playwright/test";
import {SpellMaterialsPage} from "../pages/SpellMaterialsPage";
import {clearCharacterStorage} from "../utils/characterStorage";

test.describe("Required spell materials and committed display refresh", () => {
	test.setTimeout(180_000);
	test.use({actionTimeout: 10_000});
	test.beforeEach(async ({page}) => { await clearCharacterStorage(page); });

	test("scoped DM permission, real supply consumption/reuse, keyboard cancellation and responsive popup", async ({page}, testInfo) => {
		const sheet = new SpellMaterialsPage(page);
		await sheet.spawn();
		const audit = await sheet.auditCatalog();
		console.log("Material catalog coverage:", JSON.stringify(audit));
		await testInfo.attach("runtime-material-coverage", {body: JSON.stringify(audit), contentType: "application/json"});
		expect(audit.missing).toEqual([]);
		expect(audit.vagueSets).toEqual([]);
		expect(audit.brewSpells).toBeGreaterThan(0);
		expect(audit.currencySpells).toContain("Gentle Repose|XPHB");
		const before = await sheet.snapshot();
		for (const method of ["button", "escape", "close"] as const) {
			await sheet.cast("Continual Flame");
			await sheet.cancelPermission(method);
			expect(await sheet.snapshot()).toEqual(before);
		}
		await sheet.cast("Continual Flame");
		const layouts = await sheet.capturePermissionLayouts(name => testInfo.outputPath(name));
		await testInfo.attach("permission-layouts", {body: JSON.stringify(layouts), contentType: "application/json"});
		expect(layouts).toEqual(layouts.map(({name}) => ({name, overflow: false, wrappedControlsFit: true, mobileTargetsFit: true})));
		await sheet.override();
		await sheet.expectPayment("Continual Flame", "Missing materials waived with DM permission");
		await expect.poll(async () => (await sheet.snapshot()).slot2).toBe(before.slot2 - 1);
		expect((await sheet.snapshot()).inventory).toEqual(before.inventory);
		expect((await sheet.snapshot()).ignored).toBe(false);
		await sheet.cast("Continual Flame");
		await sheet.cancelPermission("escape");
		expect((await sheet.snapshot()).slot2).toBe(before.slot2 - 1);
		await sheet.cast("Continual Flame", {play: true});
		await sheet.cancelPermission("button");
		expect((await sheet.snapshot()).slot2).toBe(before.slot2 - 1);
		await sheet.cast("Continual Flame", {play: true});
		await sheet.override();
		await expect.poll(async () => (await sheet.snapshot()).slot2).toBe(before.slot2 - 2);
		expect((await sheet.snapshot()).inventory).toEqual(before.inventory);

		await sheet.addSupply("Continual Flame", "Powdered Ruby (50 gp)");
		await sheet.cast("Continual Flame");
		await sheet.expectPayment("Continual Flame", "Powdered Ruby (50 gp) 1 → 0");
		await expect.poll(async () => (await sheet.snapshot()).inventory.some(row => row.name === "Powdered Ruby (50 gp)")).toBe(false);
		expect((await sheet.snapshot()).slot2).toBe(before.slot2 - 3);
		await sheet.addSupply("Identify", "Pearl (100 gp)");
		const supplied = await sheet.snapshot();
		await sheet.cast("Identify");
		await expect.poll(async () => (await sheet.snapshot()).slot1).toBe(before.slot1 - 1);
		expect((await sheet.snapshot()).inventory).toEqual(supplied.inventory);
	});

	test("wallet-backed currency is not a coin product; reuse, exchange, insufficient funds and Play Mode debit are canonical", async ({page}) => {
		const sheet = new SpellMaterialsPage(page);
		await sheet.spawn();
		await sheet.simulacrum.sheet.setPrioritySources(["XPHB"]);
		for (const name of ["Detect Thoughts", "Gentle Repose"]) await sheet.simulacrum.prepareSpell(name, "XPHB");
		await sheet.expectWalletSearch("Gentle Repose");
		await sheet.setWallet({cp: 0, sp: 1, ep: 0, gp: 0, pp: 0});
		const before = await sheet.snapshot();
		await sheet.cast("Detect Thoughts");
		await expect.poll(async () => (await sheet.snapshot()).slot2).toBe(before.slot2 - 1);
		expect((await sheet.snapshot()).wallet).toEqual(before.wallet);
		expect((await sheet.snapshot()).inventory).toEqual(before.inventory);
		await sheet.setWallet({cp: 1, sp: 0, ep: 0, gp: 0, pp: 0});
		const insufficient = await sheet.snapshot();
		await sheet.cast("Gentle Repose");
		await expect(sheet.permission()).toContainText("Wallet balance: 1 cp");
		await sheet.cancelPermission("escape");
		expect(await sheet.snapshot()).toEqual(insufficient);
		await sheet.setWallet({cp: 0, sp: 1, ep: 0, gp: 0, pp: 0});
		await sheet.cast("Gentle Repose");
		await expect.poll(async () => (await sheet.snapshot()).walletCp).toBe(8);
		expect((await sheet.snapshot()).slot2).toBe(before.slot2 - 2);
		await sheet.cast("Gentle Repose", {play: true});
		await sheet.expectPayment("Gentle Repose", "Wallet 8 → 6 cp");
		await expect.poll(async () => (await sheet.snapshot()).walletCp).toBe(6);
		expect((await sheet.snapshot()).slot2).toBe(before.slot2 - 3);
		expect((await sheet.snapshot()).inventory).toEqual(before.inventory);
	});

	test("Shield of Faith updates Overview AC on self-application and End without another render", async ({page}) => {
		const sheet = new SpellMaterialsPage(page);
		await sheet.spawnCleric();
		const read = await sheet.wardReader();
		const {ac, slot1} = await sheet.snapshot();
		await sheet.castWard(slot1);
		await sheet.expectVisibleAc(ac + 2, {alreadyOnOverview: true});
		await sheet.expectSavedWard(true, slot1 - 1, read);
		await sheet.simulacrum.sheet.reloadCharacterSheet();
		await sheet.expectVisibleAc(ac + 2);
		expect((await sheet.snapshot()).slot1).toBe(slot1 - 1);
		await sheet.endWard();
		await sheet.expectVisibleAc(ac, {alreadyOnOverview: true});
		await sheet.expectSavedWard(false, slot1 - 1, read);
		await sheet.simulacrum.sheet.reloadCharacterSheet();
		await sheet.expectVisibleAc(ac);
		expect(await sheet.simulacrum.sheet.getConcentrationStatus()).toMatchObject({active: false});
		expect((await sheet.snapshot()).slot1).toBe(slot1 - 1);
	});

	for (const [label, tab, action, total, dc, active] of [
		["pass exactly", "overview", "roll", 10, 10, true],
		["fail by one", "combat", "roll", 9, 10, false],
		["dismiss during a failed roll", "overview", "interrupt", 9, 10, false],
		["dismiss before rolling", "overview", "dismiss", null, 10, true],
		["cancel the conditional picker", "combat", "cancel", null, 10, true],
		["skip and keep", "combat", "skip", null, 10, true],
		["break voluntarily", "overview", "break", null, 10, false],
		["fail against the edited DC", "overview", "roll", 10, 11, false],
	] as const) test(`Shield of Faith damage: ${label} from ${tab}`, async ({page}, testInfo) => {
		const sheet = new SpellMaterialsPage(page);
		const {id, twinId} = await sheet.spawnCleric({withTwin: true, conditional: action === "cancel"});
		const read = await sheet.wardReader();
		const {ac, slot1} = await sheet.snapshot();
		const before = await sheet.expectSavedWard(false, slot1, read);
		expect(before.id).toBe(id);
		expect(before.hp).toBeGreaterThan(7);
		expect(before.temp).toBe(0);
		expect(before.armor?.name).toBeTruthy();
		const twin = (await read()).find(row => row.id === twinId);
		expect(twin?.name).toBe("Ward keeper");
		await sheet.castWard(slot1);
		await sheet.expectVisibleAc(ac + 2, {alreadyOnOverview: true});
		const cast = await sheet.expectSavedWard(true, slot1 - 1, read);
		const bonus = await sheet.hitWard(tab, total, {conditional: action === "cancel", dc});
		await sheet.resolveWard(action, total, bonus, dc);
		const expected = {...(active ? cast : before), hp: before.hp - 7, slots: slot1 - 1};
		const finalAc = active ? ac + 2 : ac;
		await sheet.expectWardDisplays(expected.hp, finalAc, active);
		const saved = await sheet.expectSavedWard(active, expected.slots, read);
		expect(saved).toEqual(expected);
		expect((await read()).filter(row => row.id !== id)).toEqual([twin]);
		await sheet.expectVisibleAc(finalAc);
		await sheet.simulacrum.sheet.reloadCharacterSheet();
		const reopened = await sheet.ward();
		expect(reopened).toEqual(expected);
		await sheet.expectWardDisplays(expected.hp, finalAc, active);
		await testInfo.attach("ward-outcome", {
			contentType: "application/json",
			body: JSON.stringify({label, tab, before, ac, cast, damage: 7, dc, bonus, total, saved, finalAc, reopened, unchangedId: twinId}),
		});
		if (action === "dismiss") {
			await sheet.correctWardHp(before.hp);
			expect(await sheet.expectSavedWard(true, cast.slots, read)).toEqual(cast);
		}
	});

	for (const stage of ["damage", "failed roll"] as const) test(`Shield of Faith: retry a refused ${stage} write without another hit`, async ({page}) => {
		const sheet = new SpellMaterialsPage(page);
		const {id} = await sheet.spawnCleric({withTwin: true});
		const read = await sheet.wardReader();
		const {ac, slot1} = await sheet.snapshot();
		await sheet.castWard(slot1);
		const cast = await sheet.expectSavedWard(true, slot1 - 1, read);
		const keep = stage === "damage";
		if (keep) await sheet.refuseNextWardWrite();
		const bonus = await sheet.hitWard("overview", keep ? null : 9);
		const hit = {...cast, hp: cast.hp - 7};
		if (keep) await sheet.expectFailedWardWrite(hit);
		else {
			expect(await sheet.expectSavedWard(true, cast.slots, read)).toEqual(hit);
			await sheet.refuseNextWardWrite();
		}
		const durable = await read();
		expect(durable.find(row => row.id === id)?.hp.current).toBe(keep ? cast.hp : hit.hp);
		await sheet.resolveWard(keep ? "dismiss" : "roll", keep ? null : 9, bonus, 10);
		const expected = keep ? hit : {...hit, concentrations: [], effects: []};
		await sheet.expectFailedWardWrite(expected);
		await sheet.expectWardDisplays(hit.hp, keep ? ac + 2 : ac, keep);
		expect(await sheet.ward()).toEqual(expected);
		expect(await read()).toEqual(durable);
		await sheet.retryWardSave();
		expect(await sheet.expectSavedWard(keep, cast.slots, read)).toEqual(expected);
		if (!keep) {
			await sheet.undoWardHit();
			expected.hp = cast.hp;
			expect(await sheet.expectSavedWard(false, cast.slots, read)).toEqual(expected);
			await sheet.expectWardDisplays(cast.hp, ac, false);
		}
		expect((await read()).filter(row => row.id !== id)).toEqual(durable.filter(row => row.id !== id));
		await sheet.simulacrum.sheet.reloadCharacterSheet();
		expect(await sheet.ward()).toEqual(expected);
	});

	test("normal Shield Cast refreshes visible desktop/Play Mode AC and expires normally", async ({page}) => {
		const sheet = new SpellMaterialsPage(page);
		await sheet.spawn();
		await sheet.startCombat();
		const before = await sheet.snapshot();
		await sheet.cancelPlaySlotChoice("Shield");
		expect(await sheet.snapshot()).toEqual(before);
		await sheet.cast("Shield");
		await sheet.expectPayment("Shield", `Level 1 slots ${before.slot1} → ${before.slot1 - 1}`);
		await sheet.expectVisibleAc(before.ac + 5);
		await sheet.expectShieldExplanation(before.ac, {active: true});
		expect((await sheet.snapshot()).slot1).toBe(before.slot1 - 1);
		await sheet.nextRound();
		await sheet.expectVisibleAc(before.ac);
		await sheet.expectShieldExplanation(before.ac, {active: false});
		await sheet.cast("Shield", {play: true});
		await sheet.expectPayment("Shield", `Level 1 slots ${before.slot1 - 1} → ${before.slot1 - 2}`);
		await sheet.expectVisibleAc(before.ac + 5, {play: true});
		await sheet.expectShieldExplanation(before.ac, {active: true, play: true});
		expect((await sheet.snapshot()).slot1).toBe(before.slot1 - 2);
		await sheet.nextRound();
		await sheet.expectVisibleAc(before.ac);
		await sheet.expectShieldHistory(before.slot1);
		await sheet.simulacrum.reload();
		expect((await sheet.snapshot()).slot1).toBe(before.slot1 - 2);
	});

	test("missing ruby does not prevent Simulacrum preview; explicit permission completes one saved actor", async ({page}) => {
		const sheet = new SpellMaterialsPage(page);
		await sheet.spawn();
		const before = await sheet.snapshot();
		const preview = await sheet.simulacrum.openCreation("XPHB");
		await preview.locator(".cs-simulacrum__create").click();
		await sheet.override();
		await expect.poll(async () => (await sheet.snapshot()).companions).toHaveLength(1);
		expect((await sheet.snapshot()).companions[0]).toMatchObject({version: 1, lifecycle: "active"});
		expect((await sheet.snapshot()).slot7).toBe(before.slot7 - 1);
		expect((await sheet.snapshot()).inventory).toEqual(before.inventory);
		await sheet.simulacrum.reload();
		expect((await sheet.snapshot()).companions).toHaveLength(1);
	});
});
