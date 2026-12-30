import {expect, Page} from "@playwright/test";
import {SimulacrumPage} from "./SimulacrumPage";

type WardCharacter = {
	id: string;
	name: string;
	hp: {current: number; temp: number};
	ac: {armor: {name: string} | null; bonuses: {name: string; value: number}[]};
	concentrations: {id: string; spellName: string; spellSource: string; holderUid: string; effectOwnerId?: string}[];
	activeStates: {id: string; name: string; sourceFeatureId: string; isSpellEffect?: boolean; concentration?: boolean; effectOwnerId?: string}[];
	spellcasting: {spellSlots: Record<number, {current: number}>};
};

function wardSnapshot (row: WardCharacter) {
	return {
		id: row.id, hp: row.hp.current, temp: row.hp.temp, armor: row.ac.armor, bonuses: row.ac.bonuses,
		slots: row.spellcasting.spellSlots[1].current, concentrations: row.concentrations,
		effects: row.activeStates.filter(s => s.isSpellEffect),
	};
}

interface MaterialState {
	_data: WardCharacter;
	getId(): string;
	getSpells(): {id: string; name: string; source: string; ritual?: boolean}[];
	getInventory(): {id: string; quantity: number; item: {name: string; spellComponent?: {material: string}}}[];
	getAc(): number;
	getAcBreakdown(): {total: number};
	getMaxHp(): number;
	getSpellSlotsCurrent(level: number): number;
	getSettings(): {ignoreSpellcastingRestrictions?: boolean};
	getCurrency(): Record<string, number>;
	getTotalGold(): number;
	getCompanions(): {id: string; actorSnapshot?: {version: number; lifecycle: string}}[];
	getSaveMod(ability: string): number;
	setD20RollSource(source: {nextInt(max: number, context: string): number}): void;
	addNamedModifier(modifier: object): void;
	addItem(item: object, quantity: number, equipped: boolean): void;
}
type Scope = typeof globalThis & {
	wardDice: string[];
	finishWardAnimation?: () => void;
	localforage: {getItem(key: string): Promise<WardCharacter[]>};
	StorageUtil: {pSet(key: string, value: unknown): Promise<void>};
	charSheet: {
		spawn?: unknown;
		getState(): MaterialState;
		renderCharacter(): void;
		saveCharacter(): Promise<boolean>;
		pAnimateD20(roll: {roll: number}): Promise<void>;
		_combat: {_pendingSpellRider: {attackId: string} | null; _pendingBattleMasterDamage: {rollId: string} | null};
		_readActiveCharacterMirror(id: string): WardCharacter | null;
		_rollHistory: {_rolls: {title: string; total: number; breakdown: string; resultNote: string}[]};
		_spellsData: {name: string; source: string; components?: {m?: string | {cost?: number; consume?: boolean | string}}}[];
		_itemsData: {source: string; name: string; spellComponent?: {key: string; spells: string[]}}[];
	};
};

/** Seed synthetic actors, then drive actual picker, payment, damage and visible-AC controls. */
export class SpellMaterialsPage {
	readonly simulacrum: SimulacrumPage;

	constructor (readonly page: Page) {
		this.simulacrum = new SimulacrumPage(page);
	}

	async spawn (): Promise<void> {
		const sheet = this.simulacrum.sheet;
		await sheet.goto();
		await this.page.waitForFunction(() => typeof (globalThis as Scope).charSheet?.spawn === "function");
		await sheet.spawnSavedCharacter(JSON.stringify({
			classes: [{name: "Wizard", source: "XPHB", level: 13}],
			race: "Human", background: "Sage", seed: "required-materials",
		}), "Required material caster");
		for (const name of ["Shield", "Continual Flame", "Simulacrum"]) await this.simulacrum.prepareSpell(name, "XPHB");
		await this.simulacrum.prepareSpell("Identify", "TGTT");
	}

	async spawnCleric ({withTwin = false, conditional = false} = {}) {
		await this.page.route(url => !["localhost", "127.0.0.1"].includes(url.hostname), route => route.abort());
		await this.page.route("**/homebrew/index.json", route => route.fulfill({json: {toImport: []}}));
		const sheet = this.simulacrum.sheet;
		await sheet.goto();
		const spec = JSON.stringify({
			classes: [{name: "Cleric", source: "XPHB", level: 1}],
			race: "Human", background: "Acolyte", seed: "shield-of-faith",
		});
		const twinId = withTwin ? await sheet.spawnSavedCharacter(spec, "Ward keeper") : null;
		const id = await sheet.spawnSavedCharacter(spec, "Ward keeper");
		if (withTwin) {
			expect(id).not.toBe(twinId);
			const saved = await this.page.evaluate(usePicker => {
				const sheet = (globalThis as Scope).charSheet;
				const state = sheet.getState();
				if (!state._data.ac.armor) state.addItem({name: "Chain Shirt", source: "PHB", type: "MA", armor: true, armorType: "medium", ac: 13}, 1, true);
				state._data.ac.bonuses.push({name: "Cover drill", value: 1});
				if (usePicker) state.addNamedModifier({name: "Ice drill", type: "concentration", value: 2, conditional: "in the cold", enabled: true});
				sheet.renderCharacter();
				return sheet.saveCharacter();
			}, conditional);
			expect(saved).toBe(true);
		}
		await this.simulacrum.prepareSpell("Shield of Faith", "XPHB");
		return {id, twinId};
	}

	async castWard (slots: number): Promise<void> {
		await this.cast("Shield of Faith");
		const apply = this.page.getByRole("button", {name: /Apply Shield of Faith to Self/});
		await expect(apply.or(this.permission())).toBeVisible();
		if (await this.permission().isVisible()) await this.override();
		await this.expectPayment("Shield of Faith", `Level 1 slots ${slots} → ${slots - 1}`);
		await this.simulacrum.sheet.switchToTab(this.simulacrum.sheet.tabOverview);
		await apply.click();
		await expect(this.page.getByRole("button", {name: /Applied to Self/})).toBeDisabled();
	}

	async endWard (): Promise<void> {
		const active = this.page.locator("#charsheet-active-states");
		await expect(active).toContainText("Concentrating: Shield of Faith");
		await active.locator(".charsheet__end-concentration-btn").click();
		await expect(active).not.toContainText("Shield of Faith");
	}

	async ward () {
		return wardSnapshot(await this.page.evaluate(() => (globalThis as Scope).charSheet.getState()._data));
	}

	/** Read canonical IndexedDB from a document with no Sheet, rescue loader or autosave. */
	async wardReader () {
		const reader = await this.page.context().newPage();
		await reader.route("**/ward-reader", route => route.fulfill({contentType: "text/html", body: "<!doctype html>"}));
		await reader.goto("/ward-reader");
		await reader.addScriptTag({url: "/lib/localforage.js"});
		return () => reader.evaluate(() => (globalThis as Scope).localforage.getItem("charsheet-characters"));
	}

	async expectSavedWard (active: boolean, slots: number, read: () => Promise<WardCharacter[]>) {
		const live = await this.ward();
		expect(live.slots).toBe(slots);
		expect(live.concentrations).toMatchObject(active ? [{
			id: "spell:Shield of Faith", spellName: "Shield of Faith", spellSource: "XPHB", holderUid: `character:${live.id}`,
		}] : []);
		expect(live.effects).toMatchObject(active ? [{
			name: "Shield of Faith", sourceFeatureId: expect.stringMatching(/^spell_Shield of Faith_/), concentration: true, id: expect.any(String),
			customEffects: [expect.objectContaining({type: "bonus", target: "ac", value: 2})],
		}] : []);
		if (active) expect(live.effects[0].effectOwnerId ?? null).toBe(live.concentrations[0].effectOwnerId ?? null);
		await expect.poll(async () => {
			const row = (await read()).find(it => it.id === live.id);
			return row && wardSnapshot(row);
		}).toEqual(live);
		return live;
	}

	async hitWard (tab: "combat" | "overview", total: number | null, {conditional = false, dc = 10} = {}) {
		const sheet = this.simulacrum.sheet;
		if (tab === "combat") await sheet.switchToTab(sheet.tabCombat);
		const bonus = await this.page.evaluate(expected => {
			const scope = globalThis as Scope;
			const state = scope.charSheet.getState();
			const modifier = state.getSaveMod("con");
			scope.charSheet._combat._pendingSpellRider = {attackId: "unfinished attack"};
			scope.charSheet._combat._pendingBattleMasterDamage = {rollId: "pending damage"};
			scope.wardDice = [];
			state.setD20RollSource({nextInt: (max, context) => {
				scope.wardDice.push(context);
				return expected === null ? max : expected - modifier;
			}});
			return modifier;
		}, total);
		const intake = this.page.locator(`[data-charsheet-hp-intake-host="${tab}"]`);
		await intake.getByRole("spinbutton").fill("7");
		await intake.locator('[data-charsheet-dmg-role="damage"]').click();
		if (conditional) {
			const picker = this.page.getByRole("dialog").filter({hasText: "Ice drill"});
			await picker.getByRole("button", {name: "Cancel roll"}).click();
			await expect(picker).toBeHidden();
		} else {
			const modal = this.page.locator(".ve-ui-modal__inner:visible").filter({hasText: "Concentration Check"});
			await expect(modal).toContainText("Shield of Faith and took 7 damage");
			await expect(modal).toContainText(`Your bonus: +${bonus}`);
			const input = modal.getByRole("spinbutton");
			await expect(input).toHaveValue("10");
			if (dc !== 10) {
				await input.fill(String(dc));
				await input.press("Tab");
				await expect(modal).toContainText(`roll a ${dc - bonus} or higher`);
			}
		}
		return bonus;
	}

	async resolveWard (action: "roll" | "interrupt" | "dismiss" | "skip" | "break" | "cancel", total: number | null, bonus: number, dc: number) {
		const modal = this.page.locator(".ve-ui-modal__inner:visible").filter({hasText: "Concentration Check"});
		if (action === "interrupt") {
			await this.page.evaluate(() => {
				const scope = globalThis as Scope;
				scope.charSheet.pAnimateD20 = () => new Promise(resolve => { scope.finishWardAnimation = resolve; });
			});
			await modal.getByRole("button", {name: "Roll Check"}).click();
			await this.page.waitForFunction(() => !!(globalThis as Scope).finishWardAnimation);
			await this.page.keyboard.press("Escape");
			await expect(modal).toBeHidden();
			await this.page.evaluate(() => (globalThis as Scope).finishWardAnimation!());
		} else if (action === "roll") {
			if (total == null) throw new Error("A roll requires a deterministic total.");
			await modal.getByRole("button", {name: "Roll Check"}).click();
			await expect(modal).toContainText(`${total} vs DC ${dc}`);
			await expect(modal).toContainText(total >= dc ? "Success!" : "Failed!");
			await modal.getByRole("button", {name: "Close", exact: true}).last().click();
		} else if (action === "dismiss") await this.page.keyboard.press("Escape");
		else if (action === "break" || action === "skip") {
			await modal.getByRole("button", {name: action === "skip" ? "Skip (Keep)" : "Break Concentration"}).click();
		}
		await expect(modal).toBeHidden();
		await expect(this.page.locator('[data-charsheet-dmg-role="amount"]:visible')).toHaveValue("");
		const {dice, rolls, rider, pending} = await this.page.evaluate(() => {
			const scope = globalThis as Scope;
			const combat = scope.charSheet._combat;
			return {dice: scope.wardDice, rolls: scope.charSheet._rollHistory._rolls, rider: combat._pendingSpellRider, pending: combat._pendingBattleMasterDamage};
		});
		expect(rider).toEqual({attackId: "unfinished attack"});
		expect(pending).toEqual({rollId: "pending damage"});
		expect(dice).toEqual(total == null ? [] : ["d20:first"]);
		expect(rolls.filter(r => r.title === "Damage")).toMatchObject([{total: 7}]);
		expect(rolls.filter(r => r.title === "Concentration Check")).toMatchObject(total == null ? [] : [{
			total, breakdown: `1d20 (${total - bonus}) + ${bonus} = ${total} vs DC ${dc}`,
			resultNote: expect.stringContaining(total >= dc ? "Success!" : "Failed!"),
		}]);
	}

	async expectWardDisplays (hp: number, ac: number, active: boolean) {
		await expect(this.page.locator("#charsheet-ipt-hp-current")).toHaveValue(String(hp));
		await expect(this.page.locator("[data-charsheet-combat-hp-current]")).toHaveText(String(hp));
		const max = await this.page.evaluate(() => (globalThis as Scope).charSheet.getState().getMaxHp());
		await expect(this.page.locator('#charsheet-combat-conditions [data-condition-name="bloodied" i]')).toHaveCount(hp > 0 && hp <= max / 2 ? 1 : 0);
		await expect(this.page.locator("#charsheet-disp-ac")).toHaveText(String(ac));
		const explanation = this.page.locator("#charsheet-ac-breakdown");
		await expect(explanation).toContainText("Cover drill +1");
		if (active) {
			await expect(explanation).toContainText(/Shield of Faith \(Spell[^)]*\)\s+\+2/);
			await expect(this.page.locator("#charsheet-active-states")).toContainText("Concentrating: Shield of Faith");
			await expect(this.page.locator("#charsheet-combat-states")).toContainText("Shield of Faith");
		} else {
			await expect(explanation).not.toContainText("Shield of Faith");
			await expect(this.page.locator("#charsheet-active-states")).not.toContainText("Shield of Faith");
			await expect(this.page.locator("#charsheet-combat-states")).not.toContainText("Shield of Faith");
		}
		expect((await this.snapshot()).breakdown).toBe(ac);
	}

	async refuseNextWardWrite () {
		await this.page.evaluate(() => {
			const storage = (globalThis as Scope).StorageUtil;
			const original = storage.pSet;
			storage.pSet = async (key, value) => {
				if (key !== "charsheet-characters") return original.call(storage, key, value);
				storage.pSet = original;
				throw new Error("Refused synthetic damage write");
			};
		});
	}

	async expectFailedWardWrite (expected: ReturnType<typeof wardSnapshot>) {
		await expect(this.page.locator("#charsheet-save-indicator")).toHaveAttribute("aria-label", "Save failed");
		const mirror = await this.page.evaluate(id => (globalThis as Scope).charSheet._readActiveCharacterMirror(id), expected.id);
		expect(mirror && wardSnapshot(mirror)).toEqual(expected);
	}

	async retryWardSave () {
		await this.page.locator("#charsheet-btn-characters").press("Enter");
		const library = this.page.getByRole("dialog", {name: "Characters", exact: true});
		await library.getByRole("button", {name: "Retry save"}).click();
		await expect(this.page.locator("#charsheet-save-indicator")).toHaveAttribute("aria-label", "Saved in this browser");
		await this.page.keyboard.press("Escape");
		await expect(library).toBeHidden();
	}

	async undoWardHit () {
		const undo = this.page.locator('[data-charsheet-hp-intake-host="overview"] [data-charsheet-dmg-role="undo"]');
		await undo.click();
		await expect(undo).toBeHidden();
	}

	async correctWardHp (hp: number) {
		const input = this.page.locator("#charsheet-ipt-hp-current");
		await input.fill(String(hp));
		await input.press("Tab");
		await expect(this.page.locator(".charsheet__concentration-result")).toHaveCount(0);
		await expect(this.page.locator('[data-charsheet-dmg-role="undo"]:visible')).toHaveCount(0);
		const rolls = await this.page.evaluate(() => (globalThis as Scope).charSheet._rollHistory._rolls);
		expect(rolls.filter(row => ["Damage", "Concentration Check"].includes(row.title))).toEqual([]);
	}

	async snapshot () {
		return this.page.evaluate(() => {
			const state = (globalThis as Scope).charSheet.getState();
			return {
				ac: state.getAc(), breakdown: state.getAcBreakdown().total,
				slot1: state.getSpellSlotsCurrent(1), slot2: state.getSpellSlotsCurrent(2), slot7: state.getSpellSlotsCurrent(7),
				inventory: state.getInventory().map(row => ({id: row.id, name: row.item.name, quantity: row.quantity})),
				ignored: !!state.getSettings().ignoreSpellcastingRestrictions,
				wallet: state.getCurrency(), walletCp: Math.round(state.getTotalGold() * 100),
				companions: state.getCompanions().map(row => ({id: row.id, version: row.actorSnapshot?.version, lifecycle: row.actorSnapshot?.lifecycle})),
			};
		});
	}

	async auditCatalog () {
		return this.page.evaluate(async () => {
			const sheet = (globalThis as Scope).charSheet;
			type Requirement = {key: string; kind: "item" | "currency" | "choice"; manual?: boolean; options?: Requirement[]};
			const modulePath = "/js/charactersheet/charactersheet-spell-materials.js";
			const {CharacterSheetSpellMaterials: materials}: {CharacterSheetSpellMaterials: {
				getRequirements(spell: Scope["charSheet"]["_spellsData"][number]): Requirement[];
				getItemRequirements(requirement: Requirement): Requirement[];
			}} = await import(modulePath);
			const structured = sheet._spellsData.filter(row => typeof row.components?.m === "object" && (row.components.m.cost || row.components.m.consume));
			const prose = sheet._spellsData.filter(row => typeof row.components?.m === "string" && /[\d,]+\s*\+?\s*(?:CP|SP|EP|GP|PP|gold pieces?|silver pieces?|copper pieces?|electrum pieces?|platinum pieces?)\b|consum/i.test(row.components.m));
			const supplies = sheet._itemsData.filter(row => row.spellComponent);
			const coverage = sheet._spellsData.map(spell => ({spell, requirements: materials.getRequirements(spell)}));
			const physical = coverage.flatMap(({spell, requirements}) => requirements.flatMap(requirement => materials.getItemRequirements(requirement).map(row => ({spell, row}))));
			const currency = coverage.filter(({requirements}) => requirements.some(row => row.kind === "currency" || row.options?.some(option => option.kind === "currency")));
			return {
				reach: "actual loaded site+brew+prerelease pool; typed item/currency/choice projection, not every possible brew; manual qualifications/target quantities are not automatically proved",
				spells: sheet._spellsData.length, structuredRows: structured.length, proseRows: prose.length, supplies: supplies.length,
				brewSpells: sheet._spellsData.filter(row => row.source === "TGTT").length,
				currencySpells: currency.map(({spell}) => `${spell.name}|${spell.source}`),
				manualRows: physical.filter(({row}) => row.manual).length,
				vagueSets: supplies.filter(row => /Material Set/i.test(row.name)).map(row => row.name),
				missing: [
					...structured.filter(spell => !materials.getRequirements(spell).length).map(row => `${row.name}|${row.source}: no typed projection`),
					...physical.filter(({spell, row}) => !supplies.some(item => item.source === spell.source && item.spellComponent?.key === row.key)).map(({spell, row}) => `${spell.name}|${spell.source}: ${row.key}`),
				],
			};
		});
	}

	async setWallet (values: Record<"cp" | "sp" | "ep" | "gp" | "pp", number>): Promise<void> {
		await this.exitPlayMode();
		await this.simulacrum.sheet.switchToTab(this.simulacrum.sheet.tabInventory);
		for (const [type, value] of Object.entries(values)) {
			const input = this.page.locator(`#charsheet-inv-ipt-${type}`);
			await input.fill(String(value));
			await input.press("Tab");
			await expect.poll(async () => (await this.snapshot()).wallet[type]).toBe(value);
		}
	}

	async expectWalletSearch (name: string): Promise<void> {
		await this.exitPlayMode();
		await this.simulacrum.sheet.openAddItemModal();
		const modal = this.simulacrum.sheet.itemPickerModal();
		await modal.getByRole("button", {name: /Components/}).click();
		await modal.locator(".charsheet__modal-search input").fill(name);
		await expect(modal).toContainText("Wallet-backed spell requirements");
		await expect(modal).toContainText("not inventory products");
		await expect(modal.locator(".charsheet__modal-list-item")).toHaveCount(0);
		await modal.locator(".cs-modal__btn-close").click();
	}

	async cast (name: string, {play = false, chooseSlot = true} = {}): Promise<void> {
		const {id, ritual} = await this.page.evaluate(({spellName, source}) => {
			const spell = (globalThis as Scope).charSheet.getState().getSpells().find(row => row.name === spellName && row.source === source)!;
			return {id: spell.id, ritual: spell.ritual};
		}, {spellName: name, source: name === "Identify" ? "TGTT" : "XPHB"});
		const sheet = this.simulacrum.sheet;
		if (play) {
			await sheet.enterPlayMode();
			if (!(await this.page.locator('.pm-drawer--open[aria-labelledby="pm-drawer-title-spells"]').isVisible())) {
				await this.page.locator(".pm-status__tool-btn").filter({hasText: /^Spells$/}).click();
			}
			await this.page.locator(`.pm-drawer--open .pm-spell[data-spell-id="${id}"] .pm-spell__cast:not(.pm-spell__cast--ritual)`).click();
			if (ritual) await this.page.getByRole("button", {name: /Cast Normally \(use slot\)/}).click();
			if (chooseSlot && ritual) {
				const slots = this.page.locator(".ve-ui-modal__inner:visible").filter({hasText: `Cast ${name} — Choose Slot Level`});
				await slots.locator("select").selectOption({index: 1});
				await slots.getByRole("button", {name: "OK", exact: true}).click();
				await expect(slots).toBeHidden();
			} else if (chooseSlot && name !== "Identify") {
				const slots = this.page.locator(".pm-modal-overlay").filter({hasText: `Cast ${name}`});
				await slots.locator(".pm-upcast__slot").filter({has: this.page.locator(".pm-upcast__level", {hasText: name === "Shield" ? /^1st$/ : /^2nd$/})}).click();
				await expect(slots).toBeHidden();
			}
		} else {
			await this.exitPlayMode();
			await sheet.switchToTab(sheet.tabSpells);
			await this.page.locator(`.charsheet__spell-item[data-spell-id="${id}"] .charsheet__spell-cast`).click();
		}
	}

	async cancelPlaySlotChoice (name: string): Promise<void> {
		await this.cast(name, {play: true, chooseSlot: false});
		const modal = this.page.locator(".pm-modal-overlay").filter({hasText: `Cast ${name}`});
		await expect(modal).toBeVisible();
		await modal.getByRole("button", {name: "Cancel", exact: true}).click();
		await expect(modal).toBeHidden();
	}

	async expectPayment (name: string, cost: string): Promise<void> {
		const result = this.page.locator(".toast__wrp-content").filter({hasText: `Cast ${name}`}).filter({hasText: cost});
		await expect(result).toContainText("Saved");
	}

	async expectShieldHistory (initial: number): Promise<void> {
		await this.page.locator("#charsheet-btn-rolllog").press("Enter");
		const rows = this.page.locator(".charsheet__roll-history-entry").filter({hasText: "Cast: Shield"});
		await expect(rows).toHaveCount(2);
		await expect(rows.first().locator(".charsheet__roll-history-entry-type")).toHaveText("Spell cast");
		for (const [index, before] of [initial - 1, initial].entries()) {
			await expect(rows.nth(index).locator(".charsheet__roll-history-entry-note")).toContainText(`Level 1 slots ${before} → ${before - 1} · Saved`);
		}
	}

	permission () {
		return this.page.getByRole("dialog").filter({hasText: "Missing Materials"}).last();
	}

	async cancelPermission (method: "button" | "escape" | "close"): Promise<void> {
		const modal = this.permission();
		await expect(modal).toBeVisible();
		await expect(modal.getByRole("button", {name: "Cancel", exact: true})).toBeFocused();
		if (method === "escape") await this.page.keyboard.press("Escape");
		else if (method === "close") await modal.locator(".cs-modal__btn-close").click();
		else await modal.getByRole("button", {name: "Cancel", exact: true}).click();
		await expect(modal).toBeHidden();
	}

	async override (): Promise<void> {
		const modal = this.permission();
		await expect(modal).toBeVisible();
		await expect(modal).toContainText("Only override if your DM allows");
		await modal.getByRole("button", {name: "Override for this cast (DM permission required)", exact: true}).click();
		await expect(modal).toBeHidden();
	}

	async addSupply (spell: string, name: string): Promise<void> {
		const sheet = this.simulacrum.sheet;
		await this.exitPlayMode();
		await sheet.openAddItemModal();
		const modal = sheet.itemPickerModal();
		await modal.getByRole("button", {name: /Components/}).click();
		await modal.locator(".charsheet__modal-search input").fill(spell);
		const row = modal.locator(".charsheet__modal-list-item")
			.filter({has: this.page.locator(".charsheet__modal-list-item-title").filter({hasText: name})}).first();
		await expect(row).toBeVisible();
		await expect(row).toContainText("required supply");
		await expect(row.locator('[data-vet-page="items.html"]')).toHaveCount(0);
		const before = (await this.snapshot()).inventory.reduce((sum, item) => sum + item.quantity, 0);
		await row.locator(".item-picker-add").click();
		await expect.poll(async () => (await this.snapshot()).inventory.reduce((sum, item) => sum + item.quantity, 0)).toBe(before + 1);
		await modal.locator(".cs-modal__btn-close").click();
	}

	async expectVisibleAc (expected: number, {play = false, alreadyOnOverview = false} = {}): Promise<void> {
		if (play) {
			await expect(this.page.locator(".pm-status__vital").filter({has: this.page.locator(".pm-status__vital-label", {hasText: /^AC$/})}).locator(".pm-status__vital-value")).toHaveText(String(expected));
		} else {
			if (!alreadyOnOverview) await this.simulacrum.sheet.switchToTab(this.simulacrum.sheet.tabOverview);
			await expect(this.page.locator("#charsheet-disp-ac")).toBeVisible();
			await expect(this.page.locator("#charsheet-disp-ac")).toHaveText(String(expected));
		}
		expect((await this.snapshot()).breakdown).toBe(expected);
	}

	async expectShieldExplanation (standing: number, {active, play = false}: {active: boolean; play?: boolean}): Promise<void> {
		const before = await this.snapshot();
		if (play) {
			await this.page.locator(".pm-status__vital").filter({hasText: "AC"}).press("Enter");
			const toast = this.page.locator(".toast__wrp-content").filter({hasText: "Current AC:"});
			await expect(toast).toContainText(`AC subtotal: ${standing}`);
			await expect(toast).toContainText("Shield (Spell · 1 round left): +5");
		} else {
			await this.page.locator("#charsheet-box-ac").press("Enter");
			const dialog = this.page.getByRole("dialog", {name: /Armor Class Breakdown/});
			await expect(dialog.locator(".charsheet__ac-modal-total-value")).toHaveText(String(before.ac));
			for (const list of [this.page.locator("#charsheet-ac-breakdown"), dialog.locator(".charsheet__ac-modal-breakdown")]) {
				if (active) {
					await expect(list).toContainText(`AC subtotal ${standing}`);
					await expect(list).toContainText("Shield (Spell · 1 round left) +5");
				} else {
					await expect(list).not.toContainText("Shield (Spell");
					await expect(list).not.toContainText("AC subtotal");
				}
			}
			await this.page.keyboard.press("Escape");
			await expect(dialog).toBeHidden();
		}
		expect(await this.snapshot()).toEqual(before);
	}

	async startCombat (): Promise<void> {
		const sheet = this.simulacrum.sheet;
		await this.exitPlayMode();
		await sheet.switchToTab(sheet.tabCombat);
		await this.page.locator("#charsheet-combat-start").click();
		await expect(this.page.locator("#charsheet-combat-next-round")).toBeVisible();
	}

	async nextRound (): Promise<void> {
		const sheet = this.simulacrum.sheet;
		await this.exitPlayMode();
		await sheet.switchToTab(sheet.tabCombat);
		await this.page.locator("#charsheet-combat-next-round").click();
	}

	private async exitPlayMode (): Promise<void> {
		if (await this.page.locator(".charsheet-page.charsheet--play-mode").isVisible()) {
			if (await this.page.locator(".pm-drawer--open").isVisible()) {
				await this.page.keyboard.press("Escape");
				await expect(this.page.locator(".pm-drawer--open")).toHaveCount(0);
			}
			await expect(this.page.locator(".toast__btn-close")).toHaveCount(0, {timeout: 20_000});
		}
		await this.simulacrum.sheet.exitPlayMode();
	}

	async capturePermissionLayouts (pathFor: (name: string) => string) {
		const modal = this.permission();
		const results = [];
		for (const width of [1280, 390]) {
			for (const night of [false, true]) {
				await this.page.setViewportSize({width, height: 844});
				await this.page.evaluate(isNight => {
					document.documentElement.classList.toggle("ve-night-mode", isNight);
					document.documentElement.classList.toggle("ve-night-mode--standard", isNight);
				}, night);
				const name = `material-permission-${width}-${night ? "night" : "day"}`;
				await this.page.screenshot({path: pathFor(`${name}.png`), animations: "disabled"});
				results.push(await modal.evaluate((root, label) => {
					const bounds = root.getBoundingClientRect();
					const buttons = [...root.querySelectorAll<HTMLButtonElement>("button")].filter(button => button.offsetHeight && !button.classList.contains("cs-modal__btn-close"));
					return {
						name: label,
						overflow: root.scrollWidth > root.clientWidth + 1 || bounds.left < 0 || bounds.right > innerWidth + 1,
						wrappedControlsFit: buttons.every(button => button.scrollWidth <= button.clientWidth + 1),
						mobileTargetsFit: innerWidth > 640 || buttons.every(button => button.offsetHeight >= 44),
					};
				}, name));
			}
		}
		return results;
	}
}
