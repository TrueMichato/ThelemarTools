/**
 * @jest-environment jsdom
 */
/**
 * Party Tracker edit drawer (js/partytracker/partytracker-view-drawer.js): fields commit through the store, a
 * store-driven re-render keeps the focused field and its half-typed text, closing returns focus to the row, the
 * Thelemar section follows the TGTT setting, and Remove is undoable.
 */

import {PartyTrackerStore} from "../../../js/partytracker/partytracker-store.js";
import {createPartyRosterStore, toRosterCharacter} from "../../../js/partytracker/partytracker-roster.js";
import {glanceFacts} from "../../../js/partytracker/partytracker-glance.js";
import {getColumns} from "../../../js/partytracker/partytracker-view-columns.js";
import {createTable} from "../../../js/partytracker/partytracker-view-table.js";
import {createToasts} from "../../../js/partytracker/partytracker-view-toasts.js";
import {mountDrawer, parseIntIn} from "../../../js/partytracker/partytracker-view-drawer.js";

let uidN = 0;
globalThis.CryptUtil = {uid: () => `uid-${++uidN}`};

class FakeStorageUtil {
	constructor () { this.map = new Map(); }
	async pGet (k) { return this.map.has(k) ? JSON.parse(this.map.get(k)) : null; }
	async pSet (k, v) { this.map.set(k, JSON.stringify(v)); }
}
class FakeLs {
	constructor () { this.map = new Map(); }
	getItem (k) { return this.map.has(k) ? this.map.get(k) : null; }
	setItem (k, v) { this.map.set(k, `${v}`); }
	removeItem (k) { this.map.delete(k); }
}

const mkPage = async ({settings = null} = {}) => {
	document.body.innerHTML = `<div id="pt-root"><div class="stage" id="pt-stage"><div id="pt-table"></div><aside id="pt-drawer" class="drawer" hidden></aside></div><div id="pt-empty"><button type="button">Add</button></div><div id="pt-toasts"></div></div>`;
	const roster = createPartyRosterStore({localStorage: new FakeLs(), BroadcastChannel: null, win: null});
	const store = new PartyTrackerStore({storage: new FakeStorageUtil(), roster, publishDelayMs: 10_000});
	await store.pInit();
	if (settings) store.setSettings(settings);
	const kira = store.addCharacter({name: "Kira", hp: {current: 30, max: 42, temp: 0}, ac: 16, classes: [{name: "Ranger", level: 5}], abilities: {dex: 16, wis: 14}});
	const bram = store.addCharacter({name: "Bram", hp: {current: 20, max: 38, temp: 0}, ac: 18});
	const root = document.getElementById("pt-root");
	const toasts = createToasts({mount: document.getElementById("pt-toasts")});
	let drawer = null;
	const flags = {settingsOpen: false};
	const shell = {getLens: () => "combat", onLensChange: () => () => {}, isSettingsOpen: () => flags.settingsOpen};
	const table = createTable({
		root,
		mount: document.getElementById("pt-table"),
		store,
		shell,
		toasts,
		storage: new FakeLs(),
		hooks: {onOpen: id => drawer?.open(id), isOpen: id => !!drawer?.isOpen(id)},
	});
	table.render();
	const mount = document.getElementById("pt-drawer");
	drawer = mountDrawer({root, store, table, shell, mount});
	return {store, table, drawer, mount, root, kira, bram, toasts, flags};
};

const fld = (mount, f) => mount.querySelector(`[data-f="${f}"]`);
const type = (el, value) => {
	el.focus();
	el.value = value;
	el.dispatchEvent(new Event("input", {bubbles: true}));
};
const commit = (el, value) => {
	type(el, value);
	el.dispatchEvent(new Event("change", {bubbles: true}));
};

afterEach(() => { document.body.innerHTML = ""; });

describe("opening and closing", () => {
	test("the row's name opens the drawer; Esc-close returns focus to that same name button", async () => {
		const {drawer, mount, root, kira} = await mkPage();
		const nameBtn = root.querySelector(`[data-fk="open:${kira}"]`);
		nameBtn.focus();
		nameBtn.click();

		expect(drawer.isOpen(kira)).toBe(true);
		expect(mount.hidden).toBe(false);
		expect(root.querySelector(".stage").classList.contains("has-drawer")).toBe(true);
		expect(mount.getAttribute("role")).toBe("dialog");
		expect(mount.querySelector("#pt-dr-title").textContent).toBe("Kira");
		expect(document.activeElement).toBe(mount.querySelector("#pt-dr-title"));

		expect(drawer.handleEscape()).toBe(true);
		expect(drawer.isOpen()).toBe(false);
		expect(mount.hidden).toBe(true);
		expect(root.querySelector(".stage").classList.contains("has-drawer")).toBe(false);
		expect(document.activeElement).toBe(root.querySelector(`[data-fk="open:${kira}"]`));
	});

	test("Esc leaves the drawer open while Settings is open (Settings closes first)", async () => {
		const {drawer, flags, kira} = await mkPage();
		drawer.open(kira);
		flags.settingsOpen = true;
		expect(drawer.handleEscape()).toBe(false);
		expect(drawer.isOpen(kira)).toBe(true);
		flags.settingsOpen = false;
		expect(drawer.handleEscape()).toBe(true);
	});

	test("a new character opens with its name selected for typing", async () => {
		const {store, drawer, mount} = await mkPage();
		const id = store.addCharacter({name: "New character"});
		drawer.open(id, {isNew: true});
		const name = fld(mount, "name");
		expect(document.activeElement).toBe(name);
		expect(name.selectionStart).toBe(0);
		expect(name.selectionEnd).toBe("New character".length);
	});
});

describe("edits round-trip through the store", () => {
	test("the Armor Class field explains a copied value without claiming it still matches the Sheet", async () => {
		const {store, drawer, mount, kira} = await mkPage();
		store.updateCharacter(kira, {ac: 24, characterSheetId: "sheet-kira", importStatus: "calculated"});
		drawer.open(kira);
		const ac = fld(mount, "ac");
		const hint = () => document.getElementById(ac.getAttribute("aria-describedby")).textContent;
		expect(hint()).toMatch(/copied|copy/i);
		expect(hint()).toMatch(/expire/i);
		commit(ac, "19");
		expect(store.getCharacter(kira).ac).toBe(19);
		expect(hint()).not.toMatch(/24/);
		store.updateCharacter(kira, {characterSheetId: null, importStatus: "unknown"});
		expect(fld(mount, "ac").hasAttribute("aria-describedby")).toBe(false);
		expect(mount.querySelector("#pt-dr-ac-hint")).toBeNull();
	});

	test("identity, abilities, speeds, senses, languages, AC and weight", async () => {
		const {store, drawer, mount, kira} = await mkPage();
		drawer.open(kira);

		commit(fld(mount, "name"), "  Kira Ashvale ");
		commit(fld(mount, "player"), "Dana");
		commit(fld(mount, "abil:str"), "18");
		commit(fld(mount, "spd:walk"), "35");
		commit(fld(mount, "spd:fly"), "60");
		commit(fld(mount, "sense:darkvision"), "60");
		commit(fld(mount, "langs"), "Common, Elvish , ,Sylvan");
		commit(fld(mount, "ac"), "17");
		commit(fld(mount, "weight"), "42.25");

		const c = store.getCharacter(kira);
		expect(c).toMatchObject({name: "Kira Ashvale", player: "Dana", ac: 17, currentWeight: 42.3});
		expect(c.abilities.str).toBe(18);
		expect(c.speed).toMatchObject({walk: 35, fly: 60});
		expect(c.senses.darkvision).toBe(60);
		expect(c.languages).toEqual(["Common", "Elvish", "Sylvan"]);
		expect(mount.querySelector("#pt-dr-title").textContent).toBe("Kira Ashvale");
	});

	test("invalid input puts the stored value back and changes nothing", async () => {
		const {store, drawer, mount, kira} = await mkPage();
		drawer.open(kira);
		const name = fld(mount, "name");
		commit(name, "   ");
		expect(store.getCharacter(kira).name).toBe("Kira");
		expect(name.value).toBe("Kira");

		const str = fld(mount, "abil:str");
		commit(str, "lots");
		expect(str.value).toBe("10");
		commit(str, "45");
		expect(store.getCharacter(kira).abilities.str).toBe(30);
		expect(fld(mount, "abil:str").value).toBe("30");
	});

	test("Enter commits a field without leaving it", async () => {
		const {store, drawer, mount, kira} = await mkPage();
		drawer.open(kira);
		const ac = fld(mount, "ac");
		type(ac, "19");
		ac.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true}));
		expect(store.getCharacter(kira).ac).toBe(19);
		expect(document.activeElement).toBe(fld(mount, "ac"));
	});

	test("skills cycle 0 → 1 → 2 → 0 and saves toggle", async () => {
		const {store, drawer, mount, kira} = await mkPage();
		drawer.open(kira);
		const skill = () => mount.querySelector(`[data-dr="skill"][data-skill="stealth"]`);
		skill().click();
		expect(store.getCharacter(kira).skillProficiencies.stealth).toBe(1);
		expect(skill().dataset.lvl).toBe("1");
		skill().click();
		expect(store.getCharacter(kira).skillProficiencies.stealth).toBe(2);
		skill().click();
		expect(store.getCharacter(kira).skillProficiencies.stealth || 0).toBe(0);

		const save = () => mount.querySelector(`[data-dr="save"][data-ab="dex"]`);
		save().click();
		expect(store.getCharacter(kira).saveProficiencies.dex).toBe(true);
		expect(save().getAttribute("aria-pressed")).toBe("true");
		save().click();
		expect(!!store.getCharacter(kira).saveProficiencies.dex).toBe(false);
	});

	test("classes: add a second class, level it, remove it again", async () => {
		const {store, drawer, mount, kira} = await mkPage();
		drawer.open(kira);
		mount.querySelector(`[data-dr="add-class"]`).click();
		expect(store.getCharacter(kira).classes).toHaveLength(2);
		expect(document.activeElement).toBe(fld(mount, "clsName:1"));
		commit(fld(mount, "clsName:1"), "Rogue");
		commit(fld(mount, "clsLevel:1"), "3");
		expect(store.getCharacter(kira).classes[1]).toMatchObject({name: "Rogue", level: 3});

		mount.querySelector(`[data-dr="rm-class"][data-i="1"]`).click();
		expect(store.getCharacter(kira).classes.map(c => c.name)).toEqual(["Ranger"]);
	});

	test("HP and exhaustion go through the store's own setters", async () => {
		const {store, drawer, mount, kira} = await mkPage();
		drawer.open(kira);
		commit(fld(mount, "hp:max"), "20");
		expect(store.getCharacter(kira).hp).toMatchObject({max: 20, current: 20});
		commit(fld(mount, "exh"), "3");
		expect(store.getCharacter(kira).exhaustionLevel).toBe(3);
	});

	test("an adjustment of 0 clears the bonus rather than storing a zero", async () => {
		const {store, drawer, mount, kira} = await mkPage();
		drawer.open(kira);
		commit(fld(mount, "bonSave:wis"), "2");
		expect(store.getCharacter(kira).bonuses.saves.wis).toBe(2);
		commit(fld(mount, "bonSave:wis"), "0");
		expect("wis" in store.getCharacter(kira).bonuses.saves).toBe(false);
	});

	test("Initiative bonus: stored in bonuses.initiative; table, drawer, glance band and roster all show Dex + bonus", async () => {
		const {store, drawer, mount, root, kira} = await mkPage();
		drawer.open(kira);
		const initAt = getColumns({chars: store.getCharacters(), settings: store.getSettings(), lens: "combat"}).findIndex(col => col.id === "init");
		const initCell = () => root.querySelector(`tr[data-id="${kira}"]`).children[initAt].textContent.trim();
		const heroInit = () => [...mount.querySelectorAll(".hero .stat")].find(s => s.textContent.endsWith("Init")).querySelector("b").textContent;
		expect(fld(mount, "bonInit").value).toBe("0");
		expect(initCell()).toBe("+3");

		commit(fld(mount, "bonInit"), "2");
		const c = store.getCharacter(kira);
		expect(c.bonuses.initiative).toBe(2);
		expect(heroInit()).toBe("+5");
		expect(initCell()).toBe("+5");
		const order = glanceFacts(store.getCharacters(), store.getSettings(), "combat").find(f => f.id === "init");
		expect(order.rows.find(r => r.c.id === kira).v).toBe(5);
		expect(toRosterCharacter(c, store.getSettings()).initiativeBonus).toBe(5);

		commit(fld(mount, "bonInit"), "150");
		expect(store.getCharacter(kira).bonuses.initiative).toBe(99);
		expect(fld(mount, "bonInit").value).toBe("99");
		commit(fld(mount, "bonInit"), "0");
		expect("initiative" in store.getCharacter(kira).bonuses).toBe(false);
		expect(initCell()).toBe("+3");
	});

	test("parseIntIn rejects blanks and words, rounds and clamps numbers", () => {
		expect(parseIntIn("", 0, 9)).toBeNull();
		expect(parseIntIn("abc", 0, 9)).toBeNull();
		expect(parseIntIn("4.6", 0, 9)).toBe(5);
		expect(parseIntIn("-3", 0, 9)).toBe(0);
		expect(parseIntIn("+12", 0, 9)).toBe(9);
	});
});

describe("store-driven re-renders keep the drawer usable", () => {
	test("a half-typed field keeps its node, focus, text and caret when another character changes", async () => {
		const {store, drawer, mount, kira, bram} = await mkPage();
		drawer.open(kira);
		const notes = fld(mount, "notes");
		type(notes, "Owes Bram 5");
		notes.setSelectionRange(4, 4);

		store.applyDamage(bram, 5);
		store.updateCharacter(kira, {ac: 15});

		expect(fld(mount, "notes")).toBe(notes);
		expect(document.activeElement).toBe(notes);
		expect(notes.value).toBe("Owes Bram 5");
		expect(notes.selectionStart).toBe(4);
		expect(store.getCharacter(kira).notes).toBe("");
		expect(fld(mount, "ac").value).toBe("15");
	});

	test("an HP change made from the table shows in the open drawer", async () => {
		const {store, drawer, mount, kira} = await mkPage();
		drawer.open(kira);
		store.applyDamage(kira, 10);
		expect(fld(mount, "hp:current").value).toBe("20");
		expect(mount.querySelector(".hero__hp").textContent).toMatch(/^20/);
	});

	test("a select the user changed follows a later store change (undo) instead of sticking", async () => {
		const {store, drawer, mount, kira} = await mkPage();
		drawer.open(kira);
		// Picking 2 then 3 marks option 2 "dirty", so re-adding its `selected` attribute alone no longer selects it.
		const pick = (v) => {
			const s = fld(mount, "ja");
			[...s.options].find(o => o.value === v).selected = true;
			s.dispatchEvent(new Event("change", {bubbles: true}));
		};
		pick("2");
		pick("3");
		expect(store.getCharacter(kira).journeyActions).toBe(3);
		fld(mount, "ja").blur();
		store.updateCharacter(kira, {journeyActions: 2});
		expect(fld(mount, "ja").value).toBe("2");
	});
});

describe("TGTT section", () => {
	test("hidden with TGTT off, shown with it on, live as the setting changes", async () => {
		const {store, drawer, mount, kira} = await mkPage();
		drawer.open(kira);
		expect(mount.querySelector(`[data-section="tgtt"]`)).toBeNull();
		expect(mount.querySelector(`[data-f="clsSrc:0"]`)).toBeNull();

		store.setSettings({enableTgtt: true});
		expect(mount.querySelector(`[data-section="tgtt"]`)).not.toBeNull();
		expect(mount.querySelector(`[data-f="clsSrc:0"]`)).not.toBeNull();

		const trad = mount.querySelector(`[data-dr="trad"]`);
		trad.click();
		expect(store.getCharacter(kira).combatTraditions).toEqual([trad.dataset.code]);
		mount.querySelector(`[data-dr="pb"]`).click();
		expect(store.getCharacter(kira).powerfulBuild).toBe(true);

		store.setSettings({enableTgtt: false});
		expect(mount.querySelector(`[data-section="tgtt"]`)).toBeNull();
	});
});

describe("remove", () => {
	test("Remove deletes the character, offers Undo, and Undo brings them back", async () => {
		const {store, drawer, mount, root, kira, bram} = await mkPage();
		drawer.open(kira);
		mount.querySelector(`[data-dr="remove"]`).click();

		expect(store.getCharacter(kira)).toBeFalsy();
		expect(drawer.isOpen()).toBe(false);
		expect(document.activeElement.closest("tr.row")?.dataset.id).toBe(bram);

		const undo = root.querySelector(`#pt-toasts [data-t="undo"]`);
		expect(undo).not.toBeNull();
		undo.click();
		expect(store.getCharacter(kira)?.name).toBe("Kira");
	});

	test("a character removed elsewhere closes the drawer", async () => {
		const {store, drawer, kira} = await mkPage();
		drawer.open(kira);
		store.removeCharacter(kira);
		expect(drawer.isOpen()).toBe(false);
	});
});
