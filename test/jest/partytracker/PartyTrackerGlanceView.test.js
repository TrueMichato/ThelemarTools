/**
 * @jest-environment jsdom
 */
/**
 * Party Tracker glance band view (js/partytracker/partytracker-view-glance.js): person-chips drive the table's row
 * highlight and jump, the coverage buttons set the check, and re-renders on store and lens changes keep a focused
 * chip focused.
 */

import {jest} from "@jest/globals";
import {PartyTrackerStore} from "../../../js/partytracker/partytracker-store.js";
import {createPartyRosterStore} from "../../../js/partytracker/partytracker-roster.js";
import {mountGlance} from "../../../js/partytracker/partytracker-view-glance.js";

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

const mkBand = async ({lens = "combat"} = {}) => {
	document.body.innerHTML = `<div id="pt-root"><div id="pt-glance"></div><button id="outside">x</button></div>`;
	const roster = createPartyRosterStore({localStorage: new FakeLs(), BroadcastChannel: null, win: null});
	const storage = new FakeStorageUtil();
	const locks = {request: async (name, opts, fn) => fn()};
	const store = new PartyTrackerStore({storage, roster, locks, publishDelayMs: 10_000});
	await store.pInit();
	const kira = store.addCharacter({name: "Kira", hp: {current: 30, max: 42, temp: 0}, ac: 16, abilities: {dex: 16}});
	const bram = store.addCharacter({name: "Bram", hp: {current: 20, max: 38, temp: 0}, ac: 18, abilities: {dex: 10}});

	let curLens = lens;
	const lensFns = new Set();
	const shell = {
		getLens: () => curLens,
		onLensChange: (fn) => { lensFns.add(fn); return () => lensFns.delete(fn); },
		setLens: (l) => { curLens = l; lensFns.forEach(fn => fn(l)); },
	};
	const renderFns = new Set();
	const table = {
		highlight: jest.fn(),
		showRow: jest.fn(),
		pickSkill: jest.fn(),
		isRendering: () => false,
		onRender: (fn) => { renderFns.add(fn); return () => renderFns.delete(fn); },
	};
	const mount = document.getElementById("pt-glance");
	const band = mountGlance({mount, store, shell, table});
	return {store, storage, roster, shell, table, mount, band, kira, bram, lensFns, renderFns};
};

const fire = (el, type, init = {}) => el.dispatchEvent(new (type.startsWith("focus") ? FocusEvent : MouseEvent)(type, {bubbles: !["mouseleave"].includes(type), ...init}));
const chip = (mount, fk) => mount.querySelector(`[data-fk="${fk}"]`);

afterEach(() => { document.body.innerHTML = ""; });

describe("glance band chips", () => {
	test("attendance removes heroes from glance comparisons until return", async () => {
		const {mount, store, kira, bram} = await mkBand();
		store.setAttendance(kira, false);
		expect(chip(mount, `gl:init:${kira}`)).toBeNull();
		expect(chip(mount, `gl:init:${bram}`)).toBeTruthy();
		store.setAttendance(bram, false);
		expect(mount.querySelector("[data-gl]")).toBeNull();
		store.setAttendance(kira, true);
		expect(chip(mount, `gl:init:${kira}`)).toBeTruthy();
	});

	test("Combat compares initiative bonuses, not rolled turns", async () => {
		const {mount} = await mkBand();
		expect(mount.querySelector("[data-gf='init'] .gf__l").textContent).toBe("Initiative bonuses");
		expect(mount.querySelector(".gl-init .gl-ord").textContent).toBe("+3");
	});

	test("hovering a chip highlights its row; the band background and leaving clear it", async () => {
		const {mount, table, kira} = await mkBand();
		const c = chip(mount, `gl:init:${kira}`);
		expect(c).toBeTruthy();
		fire(c, "mouseover");
		expect(table.highlight).toHaveBeenLastCalledWith(kira);
		fire(c, "mouseover");
		expect(table.highlight).toHaveBeenCalledTimes(1);
		fire(mount.querySelector(".gf__l"), "mouseover");
		expect(table.highlight).toHaveBeenLastCalledWith(null);
		fire(c, "mouseover");
		fire(mount, "mouseleave");
		expect(table.highlight).toHaveBeenLastCalledWith(null);
	});

	test("focus highlights; moving focus between chips keeps it, leaving the band clears it", async () => {
		const {mount, table, kira, bram} = await mkBand();
		const a = chip(mount, `gl:init:${kira}`);
		const b = chip(mount, `gl:init:${bram}`);
		a.focus();
		expect(table.highlight).toHaveBeenLastCalledWith(kira);
		b.focus();
		expect(table.highlight).toHaveBeenLastCalledWith(bram);
		expect(table.highlight).not.toHaveBeenCalledWith(null);
		document.getElementById("outside").focus();
		expect(table.highlight).toHaveBeenLastCalledWith(null);
	});

	test("clicking a chip shows its row; a missing-skill button sets the check", async () => {
		const {mount, table, shell, bram} = await mkBand();
		chip(mount, `gl:init:${bram}`).querySelector(".gl-tok").click();
		expect(table.showRow).toHaveBeenCalledWith(bram);

		shell.setLens("skills");
		const sk = mount.querySelector(".gl-sk[data-skill='arcana']");
		expect(sk).toBeTruthy();
		sk.click();
		expect(table.pickSkill).toHaveBeenCalledWith("arcana");
		expect(table.showRow).toHaveBeenCalledTimes(1);
	});
});

describe("glance band rendering", () => {
	test("Travel counts the whole party and only calls verified, shared edits live", async () => {
		const {store, storage, roster, shell, mount, kira, bram, band} = await mkBand();
		expect(mount.querySelector("a")).toBeNull();
		shell.setLens("travel");
		const link = mount.querySelector("a");
		expect(link.getAttribute("href")).toBe("journeytracker.html");
		link.focus();
		const status = document.getElementById(link.getAttribute("aria-describedby"));
		expect(status.textContent).not.toMatch(/live in this browser/i);
		await store.pFlush();
		expect(status.textContent).toMatch(/2 characters · Live in this browser/);

		jest.spyOn(storage, "pSet").mockRejectedValueOnce(new Error("Storage full"));
		store.removeCharacter(bram);
		expect(status.textContent).not.toMatch(/live in this browser/i);
		await store.pFlush();
		expect(status.textContent).toMatch(/1 character here · Not saved/);
		jest.spyOn(roster, "publishEnvelope").mockReturnValueOnce(null);
		await store.pRetry();
		expect(status.textContent).toMatch(/1 character here · Saved, not shared/);
		expect(roster.get().characters).toHaveLength(2);
		await store.pRetry();
		expect(status.textContent).toMatch(/1 character · Live in this browser/);
		expect(document.activeElement).toBe(link);
		store.removeCharacter(kira);
		await store.pFlush();
		expect(mount.querySelector("a")).toBeNull();
		band.destroy();
	});

	test("a lens change swaps the facts and fades them in", async () => {
		const {mount, shell} = await mkBand();
		expect(mount.querySelector("[data-gf='init']")).toBeTruthy();
		shell.setLens("travel");
		expect(mount.querySelector("[data-gf='init']")).toBeNull();
		expect(mount.querySelector("[data-gf='pace']")).toBeTruthy();
		expect(mount.querySelector(".glance").classList.contains("lens-in")).toBe(true);
		expect(mount.querySelector(".glance").getAttribute("aria-label")).toBe("Party at a glance, Travel");
	});

	test("a store change re-renders while a focused chip keeps its node and focus", async () => {
		const {mount, store, kira, bram} = await mkBand();
		const a = chip(mount, `gl:init:${kira}`);
		a.focus();
		store.updateCharacter(bram, {ac: 11});
		expect(mount.querySelector("[data-gf='ac'] .gf__big").textContent).toBe("11");
		expect(document.activeElement).toBe(a);
		expect(a.isConnected).toBe(true);
	});

	test("a downed character's chip is marked down", async () => {
		const {mount, store, kira, bram} = await mkBand();
		store.updateCharacter(bram, {hp: {current: 0, max: 38, temp: 0}});
		expect(chip(mount, `gl:init:${bram}`).classList.contains("is-down")).toBe(true);
		expect(chip(mount, `gl:init:${kira}`).classList.contains("is-down")).toBe(false);
	});

	test("destroy unsubscribes, clears the highlight and empties the mount", async () => {
		const {mount, band, table, kira, lensFns, renderFns} = await mkBand();
		fire(chip(mount, `gl:init:${kira}`), "mouseover");
		band.destroy();
		expect(table.highlight).toHaveBeenLastCalledWith(null);
		expect(mount.innerHTML).toBe("");
		expect(lensFns.size).toBe(0);
		expect(renderFns.size).toBe(0);
	});
});
