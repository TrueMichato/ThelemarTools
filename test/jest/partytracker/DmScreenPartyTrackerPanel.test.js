/**
 * The DM Screen "Party Tracker" panel as a read-only view of the shared roster
 * (js/dmscreen/partytracker/dmscreen-partytracker.js + -view.js): rendering, live updates, the
 * `partyTrackerUpdate` board event, and the pass-through of the old panel's saved state.
 */

import {jest} from "@jest/globals";
import {PartyTracker} from "../../../js/dmscreen/partytracker/dmscreen-partytracker.js";
import {getRosterPanelHtml, getRosterPanelModel, getHpTier, PARTY_TRACKER_PAGE} from "../../../js/dmscreen/partytracker/dmscreen-partytracker-view.js";
import {findLegacyParties} from "../../../js/partytracker/partytracker-migrate.js";

let uidN = 0;
globalThis.CryptUtil = {uid: () => `uid-${++uidN}`};

/* The panel only needs a wrapper element whose innerHTML it sets. */
globalThis.ee = () => ({innerHTML: "", querySelectorAll: () => []});

const envelope = (characters, updatedAt = 1000) => ({v: 1, updatedAt, settings: {}, characters});
const kira = (over = {}) => ({
	id: "k",
	name: "Kira",
	classes: [{name: "Ranger", source: "XPHB", level: 5}],
	hp: {current: 30, max: 40, temp: 5},
	ac: 15,
	conditions: [{name: "Poisoned", source: "XPHB"}],
	exhaustion: 2,
	...over,
});
const bram = (over = {}) => ({id: "b", name: "Bram", classes: [], hp: {current: 0, max: 20, temp: 0}, ac: 12, conditions: [], exhaustion: 0, ...over});

/** A roster whose subscribers the test fires by hand. */
const fakeRoster = (initial = null) => {
	let current = initial;
	const subs = new Set();
	return {
		get: () => current,
		subscribe: jest.fn(fn => {
			subs.add(fn);
			return jest.fn(() => subs.delete(fn));
		}),
		emit (env) {
			current = env;
			[...subs].forEach(fn => fn(env));
		},
		get subscriberCount () { return subs.size; },
	};
};

const fakeBoard = () => ({fireBoardEvent: jest.fn()});

const mountPanel = ({roster, board = fakeBoard(), savedState} = {}) => {
	PartyTracker.roster = roster;
	const app = PartyTracker.getPanelApp({board, savedState});
	const ele = app.getPanelElement();
	return {app, ele, board};
};

/* A DM Screen save holding one old, editable Party Tracker panel (compressed character keys). */
const legacyPanelState = () => ({
	settings: {et: true, exr: "thelemar"},
	characters: [
		{id: "a", n: "Aria", cl: [{n: "Wizard", l: 3, s: "PHB"}], ab: {int: 17}, hp: {current: 14, max: 18, temp: 0}},
		{id: "c", n: "Cole", cl: [{n: "Fighter", l: 3, s: "PHB"}]},
	],
});

describe("getRosterPanelModel / getRosterPanelHtml", () => {
	test("absent members leave active rows and HP totals, without becoming a missing roster", () => {
		const model = getRosterPanelModel(envelope([kira(), bram({isPresent: false})]));
		expect(model.rows.map(c => c.id)).toEqual(["k"]);
		expect(model.summary).toContain("HP 30/40");
		const empty = getRosterPanelModel(envelope([kira({isPresent: false})]), {legacyCount: 3});
		expect(empty.hasRoster).toBe(true);
		expect(getRosterPanelHtml(empty)).toContain("Everyone is absent");
		expect(getRosterPanelHtml(empty)).not.toContain("imported automatically");
	});

	test("only estimated rows warn, without adding an editor to the panel", () => {
		const model = getRosterPanelModel(envelope([kira({importStatus: "estimated"}), bram({importStatus: "calculated"}), {name: "Legacy"}]));
		const html = getRosterPanelHtml(model);
		expect(html.match(/>Estimated</g)).toHaveLength(1);
		expect(html).toMatch(/Kira<\/span>\s*<span[^>]*>Estimated</);
		expect(html).not.toMatch(/<input|<button|contenteditable/);
	});

	test("rows carry name, class line, HP (+temp), AC, conditions, exhaustion; the summary totals HP", () => {
		const model = getRosterPanelModel(envelope([kira(), bram()]));
		expect(model.hasRoster).toBe(true);
		expect(model.summary).toBe("2 characters \u00b7 HP 30/60 \u00b7 1 down");
		expect(model.rows[0]).toMatchObject({
			name: "Kira",
			classLine: "Ranger 5",
			hp: {current: 30, max: 40, temp: 5},
			hpTier: "green",
			ac: 15,
			conditions: [{name: "Poisoned", source: "XPHB"}],
			exhaustion: 2,
			isDown: false,
		});
		expect(model.rows[1]).toMatchObject({isDown: true, hpTier: "red"});

		const html = getRosterPanelHtml(model, {conditionColors: {Poisoned: "#8ab31c"}});
		expect(html).toContain("Kira");
		expect(html).toContain("30/40");
		expect(html).toContain("+5");
		expect(html).toContain("Armor Class 15");
		expect(html).toContain("Exhaustion level 2");
		expect(html).toMatch(/data-pt-cond="Poisoned" data-pt-cond-source="XPHB"/);
		expect(html).toContain("background: #8ab31c");
		expect(html).toContain("dm-party__ro-row--down");
		expect(html).toContain(`href="${PARTY_TRACKER_PAGE}"`);
		// Read-only: nothing to edit.
		expect(html).not.toMatch(/<input|<button|contenteditable/);
	});

	test("roster text is escaped", () => {
		const html = getRosterPanelHtml(getRosterPanelModel(envelope([kira({name: "<img src=x onerror=alert(1)>", conditions: [{name: "\"x\" onmouseover=", source: "a"}]})])));
		expect(html).not.toContain("<img");
		expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
		expect(html).toContain("&quot;x&quot; onmouseover=");
	});

	test("missing fields don't break the row", () => {
		const html = getRosterPanelHtml(getRosterPanelModel(envelope([{id: "x"}])));
		expect(html).toContain("Unnamed");
		expect(html).toContain("HP not set");
		expect(html).toContain("Armor Class not set");
	});

	test("empty states: no roster (with and without legacy characters) and an empty roster", () => {
		const none = getRosterPanelHtml(getRosterPanelModel(null));
		expect(none).toContain("No party yet");
		expect(none).toContain(`href="${PARTY_TRACKER_PAGE}"`);

		const legacy = getRosterPanelHtml(getRosterPanelModel(null, {legacyCount: 2}));
		expect(legacy).toContain("This panel's 2 characters are imported automatically");

		expect(getRosterPanelHtml(getRosterPanelModel(envelope([])))).toContain("The party is empty");
	});

	test("HP tiers match the old panel's thresholds", () => {
		expect([51, 50, 26, 25, 11, 10, 0, -1, null].map(getHpTier)).toEqual(["green", "yellow", "yellow", "orange", "orange", "red", "red", null, null]);
	});
});

describe("PartyTracker panel", () => {
	afterEach(() => { PartyTracker.roster = undefined; });

	test("renders the roster on mount, without announcing it", () => {
		const {ele, board} = mountPanel({roster: fakeRoster(envelope([kira()]))});
		expect(ele.innerHTML).toContain("Kira");
		expect(ele.innerHTML).toContain("Open Party Tracker");
		expect(board.fireBoardEvent).not.toHaveBeenCalled();
	});

	test("live update: a roster change re-renders and fires partyTrackerUpdate with the roster", () => {
		const roster = fakeRoster(envelope([kira()]));
		const {ele, board} = mountPanel({roster});

		const next = envelope([kira({hp: {current: 3, max: 40, temp: 0}}), bram()], 2000);
		roster.emit(next);

		expect(ele.innerHTML).toContain("3/40");
		expect(ele.innerHTML).toContain("Bram");
		expect(board.fireBoardEvent).toHaveBeenCalledTimes(1);
		expect(board.fireBoardEvent).toHaveBeenCalledWith({type: "partyTrackerUpdate", payload: {roster: next}});
	});

	test("one change is announced once per board, however many panels or transports report it", () => {
		const roster = fakeRoster(envelope([kira()]));
		const board = fakeBoard();
		mountPanel({roster, board});
		mountPanel({roster, board});

		const next = envelope([bram()], 2000);
		roster.emit(next);
		roster.emit(next); // e.g. the storage event after the BroadcastChannel message
		expect(board.fireBoardEvent).toHaveBeenCalledTimes(1);

		roster.emit(null); // roster cleared
		expect(board.fireBoardEvent).toHaveBeenCalledTimes(2);
		expect(board.fireBoardEvent).toHaveBeenLastCalledWith({type: "partyTrackerUpdate", payload: {roster: null}});
	});

	test("onDestroy unsubscribes", () => {
		const roster = fakeRoster(envelope([kira()]));
		const {app} = mountPanel({roster});
		expect(roster.subscriberCount).toBe(1);
		app.onDestroy();
		app.onDestroy();
		expect(roster.subscriberCount).toBe(0);
	});

	test("no roster yet: the empty state counts the panel's legacy characters", () => {
		const {ele} = mountPanel({roster: fakeRoster(null), savedState: legacyPanelState()});
		expect(ele.innerHTML).toContain("This panel's 2 characters are imported automatically");
	});
});

describe("legacy saved state survives the read-only panel", () => {
	afterEach(() => { PartyTracker.roster = undefined; });

	test("a legacy panel save loads, re-saves unchanged, and the page's migration still finds its party", () => {
		const legacy = legacyPanelState();
		const dmScreenSave = {sla: "1", sls: {1: {n: "Campaign", ps: [{t: 22, r: "Party Tracker", s: legacy}], ex: []}}};
		const before = JSON.parse(JSON.stringify(dmScreenSave));

		// Board load: the saved state goes into the new panel (with a roster live, so the panel shows that instead).
		const loaded = JSON.parse(JSON.stringify(dmScreenSave));
		const roster = fakeRoster(envelope([kira()]));
		const {app} = mountPanel({roster, savedState: loaded.sls[1].ps[0].s});
		roster.emit(envelope([bram()], 5000));

		// Board save: _PanelContentManager.getSaveableContent → {t, r, s: panelApp.getState()}.
		const saved = JSON.parse(JSON.stringify({...loaded, sls: {1: {...loaded.sls[1], ps: [{t: 22, r: "Party Tracker", s: app.getState()}]}}}));
		expect(saved).toEqual(before);

		const parties = findLegacyParties(saved);
		expect(parties).toHaveLength(1);
		expect(parties[0].names).toEqual(["Aria", "Cole"]);
		expect(parties[0].characters).toEqual(legacy.characters);
		expect(parties[0].settings).toEqual(legacy.settings);
	});

	test("a fresh panel saves an empty object", () => {
		const {app} = mountPanel({roster: fakeRoster(null)});
		expect(app.getState()).toEqual({});
	});

	test("getLegacyCharacters deserializes the saved characters", () => {
		const {app} = mountPanel({roster: fakeRoster(null), savedState: legacyPanelState()});
		expect(app.getLegacyCharacters().map(c => [c.name, c.classes[0].name])).toEqual([["Aria", "Wizard"], ["Cole", "Fighter"]]);
	});
});
