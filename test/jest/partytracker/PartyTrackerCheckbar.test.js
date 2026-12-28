/**
 * @jest-environment jsdom
 */
/**
 * Party Tracker check bar and odds column (js/partytracker/partytracker-view-checkbar.js): the bar and the table
 * share one check, the odds cells and the readout come from the engine, the Thelemar options follow TGTT, and the
 * DC field keeps focus while everything around it re-renders.
 */

import {PartyTrackerStore} from "../../../js/partytracker/partytracker-store.js";
import {createPartyRosterStore} from "../../../js/partytracker/partytracker-roster.js";
import {createTable} from "../../../js/partytracker/partytracker-view-table.js";
import {evaluateRow, explainRow, mountCheckbar, summaryHtml} from "../../../js/partytracker/partytracker-view-checkbar.js";
import E from "../../../js/partytracker/partytracker-engine.js";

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

const pct = p => `${Math.round(p * 100)}%`;
const base = {classes: [{name: "Fighter", level: 5}], hp: {current: 30, max: 40, temp: 0}};

const setup = async ({lens = "combat", settings = null} = {}) => {
	document.body.innerHTML = `<div id="pt-root"><div id="pt-checkbar" hidden></div><div id="pt-table"></div></div>`;
	const roster = createPartyRosterStore({localStorage: new FakeLs(), BroadcastChannel: null, win: null});
	const store = new PartyTrackerStore({storage: new FakeStorageUtil(), roster, publishDelayMs: 10_000});
	await store.pInit();
	if (settings) store.setSettings(settings);
	const ids = {
		kira: store.addCharacter({...base, name: "Kira", abilities: {str: 18, dex: 12, con: 14, int: 10, wis: 10, cha: 10}, skillProficiencies: {athletics: 1}}),
		bram: store.addCharacter({...base, name: "Bram", abilities: {str: 10, dex: 16, con: 12, int: 10, wis: 14, cha: 10}}),
		vex: store.addCharacter({...base, name: "Vex", abilities: {str: 8, dex: 14, con: 10, int: 16, wis: 10, cha: 12}}),
	};
	let curLens = lens;
	const lensFns = new Set();
	const shell = {getLens: () => curLens, onLensChange: (fn) => { lensFns.add(fn); return () => lensFns.delete(fn); }};
	const root = document.getElementById("pt-root");
	const table = createTable({root, mount: document.getElementById("pt-table"), store, shell, storage: new FakeLs()});
	table.render();
	const mount = document.getElementById("pt-checkbar");
	const bar = mountCheckbar({root, store, engine: E, shell, table, mount});
	const q = sel => mount.querySelector(sel);
	const dc = () => q("[data-fk='ck-dc']");
	const typeDc = (v) => {
		dc().value = String(v);
		dc().dispatchEvent(new Event("input", {bubbles: true}));
	};
	const cell = id => root.querySelector(`tr.row[data-id="${id}"] td.c-check`);
	return {store, table, bar, mount, root, ids, q, dc, typeDc, cell};
};

afterEach(() => { document.body.innerHTML = ""; });

describe("one check, two views", () => {
	test("attendance changes the real group threshold and all-absent hides the check without deleting it", async () => {
		const {store, table, ids, q, typeDc, mount} = await setup();
		typeDc(14);
		expect(q(".st--hero .st__l").textContent).toBe("At least 2 of 3 needed");
		store.setAttendance(ids.kira, false);
		expect(q(".st--hero .st__l").textContent).toBe("At least 1 of 2 needed");
		store.setAttendance(ids.bram, false);
		store.setAttendance(ids.vex, false);
		expect(mount.hidden).toBe(true);
		expect(table.getCheck()).toMatchObject({dc: 14, key: "athletics"});
		store.setAttendance(ids.kira, true);
		expect(mount.hidden).toBe(false);
		expect(q(".st--hero .st__l").textContent).toBe("At least 1 of 1 needed");
	});

	test("the bar drives the table's check: typing a DC starts it, mode and roll type change it, the DC carries", async () => {
		const {table, q, typeDc, root} = await setup();
		expect(table.getCheck()).toBeNull();
		expect(root.querySelector("td.c-check")).toBeNull();

		typeDc(14);
		expect(table.getCheck()).toEqual({kind: "skill", key: "athletics", dc: 14, mode: "normal", group: true});
		expect(root.querySelector("table.grid.has-check")).not.toBeNull();

		q("[data-ck-mode='advantage']").click();
		expect(table.getCheck().mode).toBe("advantage");
		q("[data-ck-kind='save']").click();
		expect(table.getCheck()).toMatchObject({kind: "save", key: "dex", dc: 14, mode: "advantage"});
		expect(q("[data-ck-kind='save']").getAttribute("aria-pressed")).toBe("true");
	});

	test("a Skills-lens header click shows in the bar; clicking it again clears the number but keeps the skill", async () => {
		const {table, q, dc, root} = await setup({lens: "skills"});
		root.querySelector("[data-act='skill-pick'][data-skill='stealth']").click();
		expect(table.getCheck()).toMatchObject({kind: "skill", key: "stealth", dc: 15});
		expect(q("[data-fk='ck-key']").value).toBe("stealth");
		expect(dc().value).toBe("15");
		expect(q("[data-ck-clear]").hidden).toBe(false);

		root.querySelector("[data-act='skill-pick'][data-skill='stealth']").click();
		expect(table.getCheck()).toBeNull();
		expect(dc().value).toBe("");
		expect(q("[data-fk='ck-key']").value).toBe("stealth");
		expect(q("[data-ck-clear]").hidden).toBe(true);
		expect(q("#pt-ck-sum").textContent).toMatch(/Set a DC/);
	});

	test("clearing (Esc runs table.setCheck(null)) keeps the roll mode and group choice for the next check", async () => {
		const {table, q, typeDc} = await setup();
		typeDc(12);
		q("[data-ck-mode='disadvantage']").click();
		q("[data-ck-group]").click();
		table.setCheck(null);
		table.pickSkill("perception");
		expect(table.getCheck()).toEqual({kind: "skill", key: "perception", dc: 15, mode: "disadvantage", group: false});
	});

	test("an unknown roll mode never reaches the bar: setCheck keeps the last valid mode, else normal", async () => {
		const {table, q} = await setup();
		table.setCheck({kind: "skill", key: "stealth", dc: 13, mode: "adv"});
		expect(table.getCheck().mode).toBe("normal");
		expect(q("[data-ck-mode='normal']").getAttribute("aria-pressed")).toBe("true");
		q("[data-ck-mode='advantage']").click();
		table.setCheck({kind: "skill", key: "stealth", dc: 13, mode: "adv"});
		expect(table.getCheck().mode).toBe("advantage");
		expect(q("[data-ck-mode='advantage']").getAttribute("aria-pressed")).toBe("true");
	});
});

describe("odds column", () => {
	test.each([
		["2024", 0, "normal", 5, 80],
		["2024", 2, "normal", 1, 60],
		["standard", 2, "normal", 5, 64],
		["standard", 2, "advantage", 5, 80],
	])("Survival reads the evaluated row without modifying it: %s, exhaustion %i, %s", (exhaustionRules, exhaustionLevel, mode, effective, percent) => {
		const c = {...base, abilities: {wis: 14}, skillProficiencies: {survival: 1}, exhaustionLevel, importStatus: "calculated"};
		const settings = {exhaustionRules};
		const check = {kind: "skill", key: "survival", dc: 10, mode};
		const row = evaluateRow(c, settings, check);
		const before = JSON.stringify({row, settings, check});
		const why = explainRow(row, check, settings);
		expect(why).toMatchObject({kind: "check", provenance: "calculated", base: 5, effective, dc: 10, cancelled: mode === "advantage"});
		expect(why.p).toBeCloseTo(percent / 100, 10);
		expect(explainRow(row, check, settings)).toEqual(why);
		expect(JSON.stringify({row, settings, check})).toBe(before);
		expect(explainRow({...row, odds: {...row.odds, rollBonus: effective - 4}}, check, settings)).toMatchObject({kind: "unknown"});
	});

	test("Why separates sheet extras, manual changes and current effects, and never writes to the store", async () => {
		const {store, table, root, ids, cell} = await setup({settings: {exhaustionRules: "2024"}});
		store.updateCharacter(ids.bram, {
			importStatus: "estimated",
			sheetBonuses: {skills: {stealth: 1}},
			bonuses: {skills: {stealth: 1}},
			exhaustionLevel: 2,
			conditions: [{name: "Poisoned"}, {name: "Frightened"}],
		});
		table.setCheck({kind: "skill", key: "stealth", dc: 10, mode: "advantage"});
		await store.pFlush();
		const raw = () => JSON.stringify([store._characters, store._settings, store._undo, store._roster.get(), [...store._storage.map]]);
		const before = raw();
		const open = () => cell(ids.bram).querySelector("[data-act='explain-check']").click();
		const why = () => root.querySelector("#pt-check-why").textContent;
		open();
		expect(why()).toMatch(/Stealth.*DC 10.*60%/);
		expect(why()).toMatch(/Estimated.*DEX.*\+3.*Sheet extra.*\+1.*Manual bonus.*\+1/);
		expect(why()).toMatch(/Exhaustion 2.*-4.*\+1/);
		expect(why()).toMatch(/Check bar.*Poisoned, Frightened.*cancel/i);
		root.querySelector("#pt-check-why button").click();
		open();
		expect(raw()).toBe(before);
		store.updateCharacter(ids.bram, {overrides: {skillBonuses: {stealth: 0}}});
		expect(why()).toMatch(/Manual override.*\+0/);
		expect(why()).not.toMatch(/Sheet extra|Manual bonus/);
		table.setCheck({kind: "method", key: "dex", dc: 2});
		expect(root.querySelector("#pt-check-why")).toBeNull();
	});

	test("saves, ability checks and total overrides use different sources for the same hero", () => {
		const c = {...base, abilities: {dex: 16}, saveProficiencies: {dex: true}, sheetBonuses: {saves: {dex: 2}}, bonuses: {saves: {dex: -1}}, conditions: [{name: "Restrained"}]};
		const explain = kind => {
			const check = {kind, key: "dex", dc: 10, mode: "disadvantage"};
			return explainRow(evaluateRow(c, {}, check), check, {});
		};
		expect(explain("save")).toMatchObject({effective: 7, disadvantage: ["Check bar", "Restrained"], sources: [{value: 3}, {name: "Proficiency", value: 3}, {value: 2}, {value: -1}]});
		c.overrides = {saveBonuses: {dex: -2}};
		expect(explain("save")).toMatchObject({effective: -2, provenance: "override", sources: [{value: -2}]});
		expect(explain("ability")).toMatchObject({effective: 3, provenance: "unknown", disadvantage: ["Check bar"], sources: [{value: 3}]});
	});

	test("each cell is the engine's chance, with the bonus it rolls", async () => {
		const {store, table, typeDc, cell, ids, q} = await setup();
		q("[data-ck-kind='ability']").click();
		q("[data-fk='ck-key']").value = "str";
		q("[data-fk='ck-key']").dispatchEvent(new Event("change", {bubbles: true}));
		typeDc(13);
		const check = table.getCheck();
		expect(check).toMatchObject({kind: "ability", key: "str", dc: 13});
		for (const c of store.getCharacters()) {
			const odds = E.getRollOdds(c, store.getSettings(), check);
			expect(cell(c.id).querySelector(".ck__p").textContent).toBe(pct(odds.p));
		}
		expect(cell(ids.kira).querySelector(".ck__b").textContent).toBe("+4");
	});

	test("the notes name the cause: a condition's disadvantage, an auto-fail, the exhaustion penalty", async () => {
		const {store, typeDc, cell, ids, q} = await setup();
		store.addCondition(ids.bram, "Poisoned");
		store.setSettings({exhaustionRules: "2024"});
		store.setExhaustion(ids.vex, 2);
		typeDc(12);
		expect(cell(ids.bram).querySelector(".ck__note.warn").textContent).toBe("Disadvantage · Poisoned");
		expect(cell(ids.vex).querySelector(".ck__note.warn").textContent).toBe("−4 exhaustion");
		expect(cell(ids.kira).querySelector(".ck__note")).toBeNull();

		q("[data-ck-mode='advantage']").click();
		expect(cell(ids.bram).querySelector(".ck__note").textContent).toBe("Adv cancelled · Poisoned");

		store.addCondition(ids.kira, "Stunned");
		q("[data-ck-kind='save']").click();
		q("[data-fk='ck-key']").value = "str";
		q("[data-fk='ck-key']").dispatchEvent(new Event("change", {bubbles: true}));
		expect(cell(ids.kira).querySelector(".ck__note.bad").textContent).toBe("Auto-fails · Stunned");
		expect(cell(ids.kira).querySelector(".ck__p").textContent).toBe("0%");
	});

	test("downed and dead characters do not roll and drop out of the group", async () => {
		const {store, table, typeDc, cell, ids, q} = await setup();
		store.setHp(ids.vex, {current: 0});
		store.setHp(ids.bram, {current: 0});
		store.setDeathSaves(ids.bram, {fail: 3});
		typeDc(10);
		expect(cell(ids.vex).querySelector(".ck--off").textContent).toBe("Down · not rolling");
		expect(cell(ids.bram).querySelector(".ck--off").textContent).toBe("Dead");
		expect(q("#pt-ck-sum").textContent).toContain("At least 1 of 1 needed");
		const kira = store.getCharacters().find(c => c.id === ids.kira);
		expect(q(".st--hero b").textContent).toBe(pct(E.getRollOdds(kira, store.getSettings(), table.getCheck()).p));
	});

	test("the best roller's row is marked", async () => {
		const {root, typeDc, ids} = await setup();
		typeDc(15);
		const best = [...root.querySelectorAll("tr.row.is-best")];
		expect(best.map(tr => tr.dataset.id)).toEqual([ids.kira]);
		expect(best[0].querySelector(".tag--best")).not.toBeNull();
	});
});

describe("readout", () => {
	test("group check shows the threshold and the chances of all passing or failing", async () => {
		const {store, table, typeDc, q} = await setup();
		typeDc(13);
		const s = store.getSettings();
		const g = E.groupCheckDistribution(store.getCharacters().map(c => E.getRollOdds(c, s, table.getCheck()).p));
		expect(q(".st--hero .st__l").textContent).toBe(`At least ${g.threshold} of ${g.n} needed`);
		expect(q(".st--hero b").textContent).toBe(pct(g.pPass));
		const pair = [...q(".st--pair").querySelectorAll("b")].map(b => b.textContent);
		expect(pair).toEqual([pct(g.pAllPass), pct(g.pAllFail)]);
		expect(q(".spark").querySelectorAll("i")).toHaveLength(g.n + 1);
		expect(q(".spark").querySelectorAll("i.pass")).toHaveLength(g.n + 1 - g.threshold);

		q("[data-ck-group]").click();
		expect(table.getCheck().group).toBe(false);
		expect(q(".st--hero .st__l").textContent).toBe("Best · Kira");
		expect(q(".st--big b").textContent).toBe(pct(1 - g.pAllFail));
	});

	test("DC 15 Athletics: 55%, 30%, 30% and 9% give a 36% group chance, not a certain failure for all four", async () => {
		const {store, ids, typeDc, q} = await setup();
		store.updateCharacter(ids.kira, {abilities: {str: 14}});
		store.updateCharacter(ids.vex, {abilities: {str: 10}});
		store.addCharacter({...base, name: "Finn", conditions: [{name: "Poisoned"}]});
		typeDc(15);
		expect(q(".st--hero").textContent).toMatch(/At least 2 of 4 needed\s+36% chance/);
		expect(q(".st--pair b").textContent).toBe("<1%");
		expect(q(".spark").getAttribute("aria-label")).toContain("4 pass <1%");
		expect(q(".spark").title).toContain("4 pass <1%");
	});

	test("only impossible and guaranteed rolls read 0% and 100%, including accessible odds", async () => {
		const {store, ids, typeDc, q, cell} = await setup();
		store.setHp(ids.vex, {current: 0});
		const expectOdds = (expected) => {
			expect(cell(ids.bram).querySelector(".ck__p").textContent).toBe(expected);
			expect(cell(ids.bram).querySelector(".ck").getAttribute("aria-label")).toContain(`, ${expected} to pass`);
		};
		q("[data-ck-mode='disadvantage']").click();
		typeDc(20);
		expectOdds("<1%");
		typeDc(21);
		expectOdds("0%");
		q("[data-ck-mode='advantage']").click();
		typeDc(2);
		expectOdds(">99%");
		expect(q(".st--pair b").textContent).toBe(">99%");
		typeDc(1);
		expectOdds("100%");
	});

	test("1% and 99% stay exact, and tiny but possible failures survive a rounded complement", () => {
		const check = {kind: "skill", key: "athletics", dc: 3, mode: "normal"};
		const show = (ps, group) => {
			const div = document.createElement("div");
			div.innerHTML = summaryHtml({check: {...check, group}, eligible: ps.map(p => ({p})), group: E.groupCheckDistribution(ps)}, {tgtt: false});
			return [...div.querySelectorAll("b")].map(el => el.textContent);
		};
		expect(show([0.9, 0.9], true)).toEqual(["99%", "81%", "1%"]);
		expect(show(Array(8).fill(0.9975), false).at(-1)).toBe(">99%");
		expect(show(Array(16).fill(0.9975), true)[0]).toBe(">99%");
		expect(show([1, 1, 0.6, 0.3], true)[0]).toBe("100%");
	});
});

describe("TGTT", () => {
	test("the Thelemar optgroup and the Method roll type appear only with TGTT on", async () => {
		const {store, q} = await setup();
		const groups = () => [...q("[data-fk='ck-key']").querySelectorAll("optgroup")].map(g => g.label);
		expect(groups()).toEqual(["Core"]);
		expect(q("[data-ck-kind='method']")).toBeNull();

		store.setSettings({enableTgtt: true});
		expect(groups()).toEqual(["Core", "Thelemar (homebrew)"]);
		const thelemar = [...q("optgroup[label='Thelemar (homebrew)']").querySelectorAll("option")].map(o => o.value).sort();
		expect(thelemar).toEqual([...E.TGTT_SKILLS].sort());
		expect(q("[data-ck-kind='method']")).not.toBeNull();
	});

	test("Method: the number is the target's save bonus, never inherited from or leaked into the DC", async () => {
		const {store, table, q, dc, typeDc, cell, ids} = await setup({settings: {enableTgtt: true}});
		typeDc(14);
		q("[data-ck-kind='method']").click();
		expect(table.getCheck()).toBeNull();
		expect(dc().value).toBe("");
		expect(q("[data-ck-group]").disabled).toBe(true);

		typeDc(3);
		expect(table.getCheck()).toMatchObject({kind: "method", key: "con", dc: 3, group: false});
		const kira = store.getCharacters().find(c => c.id === ids.kira);
		const mdc = E.getCombatMethodDc(kira, store.getSettings());
		const p = 1 - E.pD20Success(mdc, 3, {kind: "save", tgttCrits: E.isTgttCritsOn(store.getSettings())});
		expect(cell(ids.kira).querySelector(".ck__p").textContent).toBe(pct(p));
		expect(cell(ids.kira).querySelector(".ck__note").textContent).toBe(`Method DC ${mdc}`);

		q("[data-ck-kind='skill']").click();
		expect(table.getCheck()).toMatchObject({kind: "skill", dc: 14});
	});

	test("turning TGTT off under a Thelemar skill falls back to a core skill", async () => {
		const {store, table, q, typeDc} = await setup({settings: {enableTgtt: true}});
		q("[data-fk='ck-key']").value = "might";
		q("[data-fk='ck-key']").dispatchEvent(new Event("change", {bubbles: true}));
		typeDc(12);
		expect(table.getCheck().key).toBe("might");
		store.setSettings({enableTgtt: false});
		expect(table.getCheck()).toMatchObject({kind: "skill", key: "athletics", dc: 12});
		expect(q("[data-fk='ck-key']").value).toBe("athletics");
	});
});

describe("focus and keys", () => {
	test("the DC field keeps focus (same node) while typing re-renders the bar and the table", async () => {
		const {store, dc, typeDc, ids} = await setup();
		const inp = dc();
		inp.focus();
		typeDc(16);
		store.setHp(ids.bram, {current: 12});
		expect(document.activeElement).toBe(inp);
		expect(dc()).toBe(inp);
		expect(inp.value).toBe("16");
	});

	test("the stepper button keeps focus across its own re-render, and steps from 10 when empty", async () => {
		const {table, q} = await setup();
		const up = q("[data-ck-step='1']");
		up.focus();
		up.click();
		expect(table.getCheck().dc).toBe(10);
		up.click();
		expect(table.getCheck().dc).toBe(11);
		expect(document.activeElement).toBe(q("[data-ck-step='1']"));
	});

	test("/ and d focus the DC; other keys pass through", async () => {
		const {bar, dc} = await setup();
		expect(bar.handleKey(new KeyboardEvent("keydown", {key: "x"}))).toBe(false);
		expect(bar.handleKey(new KeyboardEvent("keydown", {key: "/"}))).toBe(true);
		expect(document.activeElement).toBe(dc());
		dc().blur();
		expect(bar.handleKey(new KeyboardEvent("keydown", {key: "d"}))).toBe(true);
		expect(document.activeElement).toBe(dc());
	});
});
