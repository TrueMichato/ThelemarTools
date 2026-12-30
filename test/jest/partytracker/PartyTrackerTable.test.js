/**
 * @jest-environment jsdom
 */
/**
 * Party Tracker page views (js/partytracker/partytracker-view-*.js): the table patches keyed rows in place so focus
 * and a half-typed HP edit survive store changes, plus the toasts, the migration chooser, the chip split, the
 * morph helper and the store's death saves.
 */

import {jest} from "@jest/globals";
import {PartyTrackerStore} from "../../../js/partytracker/partytracker-store.js";
import {createPartyRosterStore} from "../../../js/partytracker/partytracker-roster.js";
import {PartyTrackerCharacterSerializer as Ser} from "../../../js/dmscreen/partytracker/dmscreen-partytracker-serial.js";
import {createTable} from "../../../js/partytracker/partytracker-view-table.js";
import {createToasts} from "../../../js/partytracker/partytracker-view-toasts.js";
import {chooseParty} from "../../../js/partytracker/partytracker-view-chooser.js";
import {morphHtml} from "../../../js/partytracker/partytracker-morph.js";
import {CHIP_MAX, chipItems, splitChips} from "../../../js/partytracker/partytracker-view-columns.js";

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

const mkStore = async () => {
	const roster = createPartyRosterStore({localStorage: new FakeLs(), BroadcastChannel: null, win: null});
	const store = new PartyTrackerStore({storage: new FakeStorageUtil(), roster, publishDelayMs: 10_000});
	await store.pInit();
	return store;
};

const mkTable = async (hooks = {}) => {
	document.body.innerHTML = `<div id="pt-root"><div id="pt-table"></div><div id="pt-toasts"></div></div>`;
	const store = await mkStore();
	const kira = store.addCharacter({name: "Kira", hp: {current: 30, max: 42, temp: 0}, ac: 16});
	const bram = store.addCharacter({name: "Bram", hp: {current: 20, max: 38, temp: 0}, ac: 18});
	const shell = {getLens: () => "combat", onLensChange: () => () => {}};
	const root = document.getElementById("pt-root");
	const table = createTable({root, mount: document.getElementById("pt-table"), store, shell, storage: new FakeLs(), hooks});
	table.render();
	return {store, table, kira, bram, wrap: root.querySelector(".wrap")};
};

const fk = (wrap, key) => wrap.querySelector(`[data-fk="${key}"]`);

afterEach(() => { document.body.innerHTML = ""; });

describe("table focus preservation", () => {
	test("absent members leave the grid but stay editable, with a focused one-action return", async () => {
		const {store, table, kira, bram, wrap} = await mkTable();
		store.setAttendance(kira, false);
		expect(wrap.querySelector(`tr.row[data-id="${kira}"]`)).toBeNull();
		const button = fk(wrap, `return:${kira}`);
		expect(button).toBeTruthy();
		button.focus();
		store.updateCharacter(bram, {notes: "Other edit"});
		expect(document.activeElement).toBe(button);
		button.click();
		expect(store.getCharacter(kira).isPresent).toBe(true);
		expect(document.activeElement).toBe(fk(wrap, `open:${kira}`));
		store.setAttendance(kira, false);
		store.setAttendance(bram, false);
		expect(wrap.textContent).toContain("Everyone is absent");
		expect(wrap.querySelectorAll("[data-act=return]")).toHaveLength(2);
		table.destroy();
	});

	test("a focused row element survives edits to another character — same node, still focused", async () => {
		const {store, kira, bram, wrap} = await mkTable();
		const btn = fk(wrap, `hp-q:${kira}:-1`);
		expect(btn).toBeTruthy();
		btn.focus();
		expect(document.activeElement).toBe(btn);

		store.applyDamage(bram, 5);
		store.addCondition(bram, {name: "Poisoned", source: "XPHB"});
		store.setExhaustion(bram, 2);

		expect(document.activeElement).toBe(btn);
		expect(btn.isConnected).toBe(true);
		expect(fk(wrap, `row:${bram}`).textContent).toMatch(/Bloodied.*Exhaustion 2.*Poisoned/);
	});

	test("the focused row's own HP edit keeps its node, caret target and typed text through a store change", async () => {
		const {store, table, kira, bram, wrap} = await mkTable();
		table.openHpEditor(kira);
		const input = fk(wrap, `hp-input:${kira}`);
		expect(input).toBeTruthy();
		input.focus();
		input.value = "-7";
		input.dispatchEvent(new Event("input", {bubbles: true}));

		store.applyHealing(bram, 3);

		expect(document.activeElement).toBe(input);
		expect(input.value).toBe("-7");
	});

	test("a row that moves (re-sorted into Needs attention) keeps focus on its row", async () => {
		const {store, table, bram, wrap} = await mkTable();
		table.focusRow(bram);
		const row = fk(wrap, `row:${bram}`);
		expect(document.activeElement).toBe(row);

		store.setHp(bram, {current: 0});

		expect(document.activeElement?.getAttribute("data-fk")).toBe(`row:${bram}`);
		expect(wrap.textContent).toMatch(/Needs attention/i);
	});
});

describe("morphHtml", () => {
	test("keyed children are reused and reordered, not rebuilt", () => {
		const root = document.createElement("div");
		document.body.append(root);
		morphHtml(root, `<button data-fk="a">A</button><button data-fk="b">B</button>`);
		const b = root.querySelector("[data-fk=b]");
		b.focus();
		morphHtml(root, `<button data-fk="b">B2</button><button data-fk="a">A</button>`);
		expect(root.firstElementChild).toBe(b);
		expect(b.textContent).toBe("B2");
		expect(document.activeElement).toBe(b);
	});
});

describe("condition chips", () => {
	test("an animation from a previous editing grant cannot remove a condition under a new grant", async () => {
		let token = {};
		const {store, kira, wrap} = await mkTable({getEditToken: () => token});
		store.addCondition(kira, "Poisoned");
		jest.useFakeTimers();
		try {
			fk(wrap, `cond-rm:${kira}:Poisoned`).click();
			expect(wrap.querySelector(".chip--out")).not.toBeNull();
			token = {};
			jest.runOnlyPendingTimers();
			expect(store.getCharacter(kira).conditions).toMatchObject([{name: "Poisoned"}]);
			expect(wrap.querySelector(".chip--out")).toBeNull();
			fk(wrap, `cond-rm:${kira}:Poisoned`).click();
			jest.runOnlyPendingTimers();
			expect(store.getCharacter(kira).conditions).toEqual([]);
		} finally {
			jest.useRealTimers();
		}
	});

	test("chip split never shows +1, and a smaller limit folds more chips", () => {
		const c = {conditions: [{name: "Frightened"}, {name: "Poisoned"}, {name: "Unconscious"}], exhaustionLevel: 2};
		const items = chipItems(c);
		expect(items.map(x => x.name)[0]).toBe("Unconscious");
		expect(splitChips(items).shown).toHaveLength(CHIP_MAX);
		expect(splitChips(items).rest).toHaveLength(items.length - CHIP_MAX);
		expect(splitChips(items.slice(0, CHIP_MAX + 1)).rest).toHaveLength(0);
		expect(splitChips(items, 1).shown).toHaveLength(1);
	});
});

describe("death saves", () => {
	test("setDeathSaves clamps 0–3, keeps omitted keys, and round-trips through the serializer with the player name", async () => {
		const store = await mkStore();
		const id = store.addCharacter({name: "Bram", player: "Sam", hp: {current: 0, max: 38, temp: 0}});
		expect(store.setDeathSaves(id, {success: 5})).toBe(true);
		expect(store.setDeathSaves(id, {fail: -2})).toBe(false);
		expect(store.getCharacter(id).deathSaves).toEqual({success: 3, fail: 0});
		expect(store.canUndo()).toBe(false);

		const raw = Ser.serialize(store.getCharacter(id));
		expect(raw).toMatchObject({pl: "Sam", ds: {s: 3, f: 0}});
		expect(Ser.deserialize(raw)).toMatchObject({player: "Sam", deathSaves: {success: 3, fail: 0}});
		expect(Ser.serialize({...store.getCharacter(id), deathSaves: {success: 0, fail: 0}}).ds).toBeUndefined();
	});
});

describe("toasts", () => {
	afterEach(() => jest.useRealTimers());

	test("Undo runs the callback and closes; at most three show; they expire", () => {
		jest.useFakeTimers();
		const mount = document.createElement("div");
		document.body.append(mount);
		const toasts = createToasts({mount, duration: 1000});
		const onUndo = jest.fn();
		const el = toasts.show({msg: "Removed Kira", onUndo});
		el.querySelector("[data-t=undo]").click();
		expect(onUndo).toHaveBeenCalledTimes(1);
		expect(el.isConnected).toBe(false);

		const stale = toasts.show({msg: "Removed Kira", onUndo});
		toasts.clear();
		stale.querySelector("[data-t=undo]").click();
		expect(onUndo).toHaveBeenCalledTimes(1);

		["a", "b", "c", "d"].forEach(msg => toasts.show({msg}));
		expect(toasts.count()).toBe(3);
		jest.advanceTimersByTime(1001);
		expect(toasts.count()).toBe(0);
	});
});

describe("migration chooser", () => {
	const candidates = [
		{id: "p1", label: "Main / Party Tracker", names: ["Kira", "Bram"], count: 2},
		{id: "p2", label: "Side / Party Tracker", names: ["Zed"], count: 1},
	];

	test("a cancelled grant rejects a pending or late chooser instead of recording Start empty", async () => {
		const root = document.body;
		const ctrl = new AbortController();
		const prompt = () => chooseParty({root, candidates, signal: ctrl.signal});
		const pending = prompt();
		ctrl.abort();
		await expect(pending).rejects.toMatchObject({name: "AbortError"});
		await expect(prompt()).rejects.toMatchObject({name: "AbortError"});
		expect(root.querySelector(".dlg-scrim")).toBeNull();
	});

	test("picks the chosen party; Escape declines and restores focus", async () => {
		document.body.innerHTML = `<button id="opener">x</button><div id="pt-root"></div>`;
		const root = document.getElementById("pt-root");
		const opener = document.getElementById("opener");
		opener.focus();

		const p = chooseParty({root, candidates});
		expect(root.querySelectorAll(".dlg__opt")).toHaveLength(2);
		root.querySelector("[data-id=p2]").click();
		root.querySelector("[data-fk=chooser-go]").click();
		await expect(p).resolves.toMatchObject({id: "p2"});
		expect(root.querySelector(".dlg-scrim")).toBeNull();

		const p2 = chooseParty({root, candidates});
		document.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true}));
		await expect(p2).resolves.toBeNull();
		expect(document.activeElement).toBe(opener);
	});
});
