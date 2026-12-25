import fs from "node:fs";
import {jest} from "@jest/globals";
import "../../../js/parser.js";
import "../../../js/utils.js";
import "../../../js/utils-ui.js";
import "../../../js/utils-config.js";
import "../../../js/render.js";
import "../../../js/render-dice.js";
import {BestiaryQuickActionsUi} from "../../../js/bestiary/bestiary-quick-actions-ui.js";
import {BestiaryQuickActionsOperations} from "../../../js/bestiary/bestiary-quick-actions-engine.js";
import {EncounterWorkspaceState, EncounterWorkspaceStore, getEncounterEffectiveMonster, validateEncounterStatblockOperations} from "../../../js/encounterworkspace/encounterworkspace-state.js";
import {createEncounterEngine} from "../../../js/encounterworkspace/encounterworkspace-engine.js";
import {EncounterWorkspaceQuickActionsAdapter} from "../../../js/encounterworkspace/encounterworkspace-quick-actions.js";
import {EncounterCockpit} from "../../../js/encounterworkspace/cockpit/cockpit.js";
import {getPrepLegendaryGroupPlan} from "../../../js/encounterworkspace/cockpit/features/prep-creature.js";
import {getPrepLegendaryGroupContext} from "../../../js/encounterworkspace/cockpit/features/prep-editor.js";
import {installCockpitRailBattlefield} from "../../../js/encounterworkspace/cockpit/features/rail-battlefield.js";
import {getEncounterBattlefieldTurnRows, getEncounterBattlefieldRule} from "../../../js/encounterworkspace/encounterworkspace-battlefield.js";

const groups = JSON.parse(fs.readFileSync("data/bestiary/legendarygroups.json", "utf8")).legendaryGroup;
const monsters = JSON.parse(fs.readFileSync("data/bestiary/bestiary-mm.json", "utf8")).monster;
const source = name => structuredClone(monsters.find(it => it.name === name));
const red = source => groups.find(it => it.name === "Red Dragon" && it.source === source);

// DOM/transport facade only: the chooser, Renderer, source resolver, adapter, engine and Store are real.
class Element {
	constructor (tag = "") {
		this.tagName = tag.toUpperCase(); this.children = []; this.parentElement = null; this.attributes = {}; this.dataset = {};
		this.listeners = new Map(); this.className = ""; this.value = ""; this.disabled = false; this.style = {setProperty () {}};
		this.classList = {add: (...values) => { this.className += ` ${values.join(" ")}`; }, remove: () => {}};
	}
	get isConnected () { return this === document.body || !!this.parentElement?.isConnected; }
	get textContent () { return this.text || this.children.map(it => it.textContent).join(""); }
	set textContent (text) { this.replaceChildren(); this.text = String(text); }
	setAttribute (key, value) { this.attributes[key] = String(value); if (key === "value") this.value = String(value); if (key.startsWith("data-")) this.dataset[key.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = String(value); }
	getAttribute (key) { return this.attributes[key]; }
	append (...nodes) { nodes.forEach(node => { if (typeof node === "string") node = Object.assign(new Element(), {text: node}); node.remove(); this.children.push(node); node.parentElement = this; }); }
	remove () { if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(it => it !== this); this.parentElement = null; }
	replaceChildren (...nodes) { this.children.forEach(it => { it.parentElement = null; }); this.children = []; this.text = ""; this.append(...nodes); }
	matches (selector) {
		if (selector === ":invalid") return false;
		const attr = selector.match(/\[([-\w]+)(?:="([^"]*)")?\]/);
		const [tag, clazz] = selector.replace(/\[.*?\]/g, "").split(".");
		return (!tag || this.tagName === tag.toUpperCase()) && (!clazz || this.className.split(" ").includes(clazz))
			&& (!attr || (attr[2] == null ? Object.hasOwn(this.attributes, attr[1]) : this.attributes[attr[1]] === attr[2]));
	}
	querySelectorAll (selector) { return this.children.flatMap(it => [...it.matches(selector) ? [it] : [], ...it.querySelectorAll(selector)]); }
	querySelector (selector) { return this.querySelectorAll(selector)[0] || null; }
	addEventListener (type, callback) { this.listeners.set(type, [...this.listeners.get(type) || [], callback]); }
	async emit (type) { for (const fn of this.listeners.get(type) || []) await fn({target: this, preventDefault () {}}); }
	checkValidity () { return true; }
}
const prior = Object.fromEntries(["document", "Node", "PrereleaseUtil", "BrewUtil2", "DataLoader", "ScaleCreature"].map(key => [key, globalThis[key]]));
let mount;
let cache;
beforeEach(() => {
	jest.restoreAllMocks();
	globalThis.Node = Element;
	globalThis.document = {body: new Element("body"), createElement: tag => new Element(tag), createTextNode: text => Object.assign(new Element(), {text})};
	mount = new Element("main"); document.body.append(mount);
	globalThis.PrereleaseUtil = {pInit: jest.fn(), pGetBrewProcessed: jest.fn(async () => ({})), hasSourceJson: () => false, getBrewProcessedFromCache: () => []};
	globalThis.BrewUtil2 = {pInit: jest.fn(), pGetBrewProcessed: jest.fn(async () => ({})), hasSourceJson: () => false, getBrewProcessedFromCache: () => []};
	globalThis.ScaleCreature = {isCrInScaleRange: () => false};
	cache = new Map();
	globalThis.DataLoader = {
		getFromCache: (_page, _source, hash) => cache.get(hash) || null,
		pCacheAndGetAllSite: jest.fn(async () => { groups.forEach(group => cache.set(UrlUtil.URL_TO_HASH_BUILDER.legendaryGroup(group), group)); return groups; }),
		pCacheAndGetAllPrerelease: jest.fn(async () => []),
		pCacheAndGetAllBrew: jest.fn(async () => []),
	};
	BestiaryQuickActionsUi._cache.legendaryGroups = null;
	jest.spyOn(DataUtil, "loadJSON").mockImplementation(async path => {
		if (!path.endsWith("bestiary/legendarygroups.json")) throw new Error(`Unexpected source: ${path}`);
		return JSON.parse(fs.readFileSync("data/bestiary/legendarygroups.json", "utf8"));
	});
	jest.spyOn(Renderer.hover, "getMakePredefinedHover").mockReturnValue({mouseOver () {}, mouseMove () {}, mouseLeave () {}, touchStart () {}});
	jest.spyOn(JqueryUtil, "doToast").mockImplementation(() => {});
});
afterAll(() => { jest.restoreAllMocks(); Object.assign(globalThis, prior); });
const button = (ele, text) => ele.querySelectorAll("button").find(it => it.textContent === text);
const field = (ele, label) => ele.querySelectorAll("label").find(it => it.querySelector("span")?.textContent === label)?.querySelector("input");
const choose = async (ele, uid) => {
	const search = ele.querySelector("input[aria-label=\"Search legendary groups\"]");
	search.value = uid.split("|")[0];
	await search.emit("input");
	const row = ele.querySelector(`[data-bqa-group="${uid}"]`);
	if (!row) throw new Error(`Missing ${uid}: ${ele.textContent}`);
	await button(row, "Choose").emit("click");
};
const openPicker = async ele => { const picker = ele.querySelector("[data-bqa-group-picker]"); picker.open = true; await picker.emit("toggle"); await Promise.resolve(); };

async function encounter (base = source("Goblin")) {
	const state = await EncounterWorkspaceState.pFromSavedList({exportedSublist: {name: "Lair", items: [{h: "source", c: 1}]}, pResolveItem: async () => ({entity: base}), fnUid: () => "one"});
	const values = new Map();
	const storage = {pSetForPage: jest.fn(async (key, value) => values.set(key, structuredClone(value))), pGetForPage: jest.fn(async key => structuredClone(values.get(key)))};
	const store = new EncounterWorkspaceStore({storage});
	const engine = createEncounterEngine({state, pSave: next => store.pSave(next)});
	const adapter = new EncounterWorkspaceQuickActionsAdapter({id: "one", getState: engine.getState, pCommit: result => engine.pCommit("Statblock", () => result.state)});
	const current = () => getEncounterEffectiveMonster(engine.getState().instances[0]);
	return {state, store, storage, engine, adapter, base, current};
}

describe("Legendary groups at the real editing and persistence boundaries", () => {
	it("loads MM/XMM and current brew through source transports, preserving the legacy lair-only contract", async () => {
		BrewUtil2.pGetBrewProcessed.mockResolvedValue({legendaryGroup: [{...red("MM"), source: "BREW", name: "Brew Lair"}]});
		const full = await BestiaryQuickActionsUi._pLoadLegendaryGroupCatalog();
		expect(full).toEqual(expect.arrayContaining([red("MM"), red("XMM"), expect.objectContaining({source: "BREW"})]));
		expect((await BestiaryQuickActionsUi._pLoadLegendaryGroups()).every(it => it.lairActions.length)).toBe(true);
		BrewUtil2.pGetBrewProcessed.mockResolvedValue({});
		expect((await BestiaryQuickActionsUi._pLoadLegendaryGroupCatalog()).some(it => it.source === "BREW")).toBe(false);
	});

	it("saves a group-only Quick Edit from a real catalog click, preserving ordinary arrays, HP, action counts and the source", async () => {
		const t = await encounter(source("Adult Red Dragon"));
		await BestiaryQuickActionsUi._pRenderQuickEdit({content: mount, monster: t.base, registry: t.adapter});
		await openPicker(mount);
		await choose(mount, "red dragon|xmm");
		await button(mount, "Apply Quick Edit").emit("click");
		expect(t.storage.pSetForPage).toHaveBeenCalledTimes(1);
		expect(t.engine.getState().instances[0].statblockOperations.map(it => it.type)).toEqual(["setLegendaryGroup"]);
		expect(t.current().legendaryGroup).toEqual(red("XMM"));
		for (const prop of ["legendary", "action", "trait", "legendaryActions", "legendaryActionsLair", "hp"]) expect(t.current()[prop]).toEqual(t.base[prop]);
		expect(t.engine.getState().instances[0].monster).toEqual(t.base);
		expect(Renderer.monster.getCompactRenderedString(t.current())).toContain("Regional Effects");
		expect(getEncounterEffectiveMonster((await t.store.pLoad()).instances[0]).legendaryGroup).toEqual(red("XMM"));
	});

	it("keeps group drafts across Guided/Advanced and action rerenders, rejects invalid JSON, then atomically saves patch plus group", async () => {
		const t = await encounter();
		await BestiaryQuickActionsUi._pRenderQuickEdit({content: mount, monster: t.base, registry: t.adapter});
		field(mount, "Strength").value = "18";
		await openPicker(mount); await choose(mount, "red dragon|mm");
		await button(mount, "Add Legendary Action").emit("click");
		await button(mount, "Advanced JSON").emit("click");
		const actionJson = mount.querySelector(".bqa__advanced").querySelectorAll("label").find(it => it.querySelector("span")?.textContent === "Action entries").querySelector("textarea");
		actionJson.value = "{";
		await button(mount, "Apply Quick Edit").emit("click");
		expect(t.storage.pSetForPage).not.toHaveBeenCalled();
		expect(mount.textContent).toMatch(/invalid JSON/i);
		actionJson.value = JSON.stringify(t.base.action);
		await button(mount, "Guided").emit("click");
		expect(mount.textContent).toContain("Will use Red Dragon");
		await button(mount, "Apply Quick Edit").emit("click");
		expect(t.storage.pSetForPage).toHaveBeenCalledTimes(1);
		expect(t.engine.getState().instances[0].statblockOperations.map(it => it.type)).toEqual(["patch", "setLegendaryGroup"]);
		expect(t.current().str).toBe(18);
		expect(t.current().action).toEqual(t.base.action);
		expect(t.current().legendaryGroup.name).toBe("Red Dragon");
		await t.engine.pUndo();
		expect(t.current().str).toBe(t.base.str);
		expect(t.current().legendaryGroup).toBeUndefined();
	});

	it("actually removes an original source group via the lair callback; undo, redo, reload and history deletion remain distinct", async () => {
		const t = await encounter(source("Adult Red Dragon"));
		await DataLoader.pCacheAndGetAllSite("legendaryGroup");
		await BestiaryQuickActionsUi._pRenderLairActions({content: mount, monster: t.base, registry: t.adapter});
		await button(mount, "Remove group").emit("click");
		expect(t.current().legendaryGroup).toBeUndefined();
		expect(Renderer.monster.getCompactRenderedString(t.current())).not.toContain("Regional Effects");
		await t.engine.pUndo();
		expect(t.current().legendaryGroup).toEqual(t.base.legendaryGroup);
		await t.engine.pRedo();
		expect(getEncounterEffectiveMonster((await t.store.pLoad()).instances[0]).legendaryGroup).toBeUndefined();
		const op = t.engine.getState().instances[0].statblockOperations[0];
		await t.adapter.applyChanges({monster: t.base, removeIds: [op.id]});
		expect(t.current().legendaryGroup).toEqual(t.base.legendaryGroup);
	});

	it("accepts only canonical explicit-null removal and both valid full-group forms, rejecting malformed and competing payloads", () => {
		const base = source("Adult Red Dragon");
		const op = data => ({id: "group", type: "setLegendaryGroup", ...data});
		expect(() => validateEncounterStatblockOperations(base, [op(BestiaryQuickActionsOperations.setLegendaryGroup(null))])).not.toThrow();
		for (const data of [{legendaryGroup: red("MM")}, {data: {legendaryGroup: red("MM")}}]) expect(() => validateEncounterStatblockOperations(base, [op(data)])).not.toThrow();
		for (const data of [{}, {data: {}}, {data: {legendaryGroup: undefined}}, {legendaryGroup: null},
			{data: {legendaryGroup: null}, legendaryGroup: red("MM")}, {data: {legendaryGroup: null}, legendaryGroup: undefined},
			{data: {legendaryGroup: []}}, {data: {legendaryGroup: "Red Dragon"}}, {data: {legendaryGroup: {}}},
			{data: {legendaryGroup: {...red("MM"), lairActions: "invalid"}}},
			{data: {legendaryGroup: "invalid"}, legendaryGroup: red("MM")}]) {
			expect(() => validateEncounterStatblockOperations(base, [op(data)])).toThrow(/invalid statblock operation/);
		}
	});

	it("keeps the draft and publishes no state or undo when persistence fails", async () => {
		const t = await encounter();
		t.storage.pSetForPage.mockRejectedValue(new Error("disk unavailable"));
		await BestiaryQuickActionsUi._pRenderQuickEdit({content: mount, monster: t.base, registry: t.adapter});
		await openPicker(mount); await choose(mount, "red dragon|mm");
		await button(mount, "Apply Quick Edit").emit("click");
		expect(t.current().legendaryGroup).toBeUndefined();
		expect(t.engine.canUndo()).toBe(false);
		expect(mount.textContent).toContain("disk unavailable");
		expect(mount.textContent).toContain("Will use Red Dragon");
	});

	it("filters by identity without substituting a hidden draft; cancel preserves unrelated fields and source-qualified current identity", async () => {
		const complex = BestiaryQuickActionsUi._getComplexEditor({current: {...source("Goblin"), legendaryGroup: {...red("MM"), name: "RED DRAGON", source: "mm"}}});
		mount.append(complex.ele);
		await openPicker(mount); await choose(mount, "red dragon|xmm");
		const search = mount.querySelector("input[aria-label=\"Search legendary groups\"]");
		search.value = "does not exist";
		await search.emit("input");
		expect(complex.getLegendaryGroupDraft()).toEqual({kind: "unchanged"});
		expect(complex.getValues()).not.toHaveProperty("legendaryGroup");
		expect(mount.textContent).toContain("No legendary groups match");
		search.value = "Red Dragon"; await search.emit("input");
		expect(mount.querySelector("[data-bqa-group=\"red dragon|mm\"]").textContent).toContain("current");
		await choose(mount, "red dragon|xmm"); await button(mount, "Cancel group change").emit("click");
		expect(complex.getLegendaryGroupDraft()).toEqual({kind: "unchanged"});
	});

	it("retries failed catalog loads and ignores a late result after the editor is detached", async () => {
		const load = jest.spyOn(BestiaryQuickActionsUi, "_pLoadLegendaryGroupCatalog").mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(groups);
		const ele = BestiaryQuickActionsUi.getLegendaryGroupEditor({getCurrent: () => null, onChange: jest.fn()});
		mount.append(ele); await openPicker(ele);
		expect(ele.textContent).toContain("offline");
		await button(ele, "Try Again").emit("click");
		expect(ele.textContent).not.toContain("Could not load");
		const search = ele.querySelector("input[aria-label=\"Search legendary groups\"]");
		search.value = "Red Dragon"; await search.emit("input");
		expect(ele.querySelector("[data-bqa-group=\"red dragon|mm\"]")).not.toBeNull();
		let finish;
		load.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
		const stale = BestiaryQuickActionsUi.getLegendaryGroupEditor({getCurrent: () => null, onChange: jest.fn()});
		mount.append(stale); const pending = openPicker(stale); stale.remove(); finish(groups); await pending;
		expect(stale.querySelector("[data-bqa-group=\"red dragon|mm\"]")).toBeNull();
	});

	it("catches lair loading at the actual modal dispatch, retries inline, and never paints a closed modal", async () => {
		const t = await encounter();
		let close;
		jest.spyOn(UiUtil, "getShowModal").mockImplementation(opts => {
			const outer = new Element("div");
			const inner = new Element("div");
			const footer = new Element("div");
			outer.append(inner, footer); mount.append(outer);
			close = () => { opts.cbClose(); outer.remove(); };
			return {eleModalInner: inner, eleModalFooter: footer, doClose: close};
		});
		jest.spyOn(BestiaryQuickActionsUi, "_pRenderMinion").mockImplementation(({content}) => content.replaceChildren(new Element("div")));
		const load = jest.spyOn(BestiaryQuickActionsUi, "_pLoadLegendaryGroupCatalog").mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(groups);
		await BestiaryQuickActionsUi.pOpen({monster: t.base, registry: t.adapter});
		await mount.querySelectorAll(".bqa__nav-btn").find(it => it.textContent === "Lair Actions").emit("click");
		await new Promise(setImmediate);
		expect(mount.textContent).toContain("offline");
		await button(mount, "Try Again").emit("click");
		expect(mount.querySelector("[data-bqa-group-editor]")).not.toBeNull();
		close();
		let finish;
		load.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
		await BestiaryQuickActionsUi.pOpen({monster: t.base, registry: t.adapter});
		await mount.querySelectorAll(".bqa__nav-btn").find(it => it.textContent === "Lair Actions").emit("click");
		const content = mount.querySelector(".bqa__content");
		close(); finish(groups); await new Promise(setImmediate);
		expect(content.querySelector("[data-bqa-group-editor]")).toBeNull();
	});

	it("cancels immediate source-group replacement without saving, then replaces from the real chosen row", async () => {
		const t = await encounter(source("Adult Red Dragon"));
		await DataLoader.pCacheAndGetAllSite("legendaryGroup");
		await BestiaryQuickActionsUi._pRenderLairActions({content: mount, monster: t.base, registry: t.adapter});
		const search = mount.querySelector("input[aria-label=\"Search legendary groups\"]");
		search.value = "Red Dragon"; await search.emit("input");
		const confirm = jest.spyOn(InputUiUtil, "pGetUserBoolean").mockResolvedValueOnce(false).mockResolvedValueOnce(true);
		await button(mount.querySelector("[data-bqa-group=\"red dragon|xmm\"]"), "Use").emit("click");
		expect(t.storage.pSetForPage).not.toHaveBeenCalled();
		expect(t.current().legendaryGroup).toEqual(t.base.legendaryGroup);
		await button(mount.querySelector("[data-bqa-group=\"red dragon|xmm\"]"), "Use").emit("click");
		expect(confirm).toHaveBeenCalledTimes(2);
		expect(t.current().legendaryGroup).toEqual(red("XMM"));
	});

	it("preloads source groups at actual cockpit pInit before native initial/reload rendering; failed loading stays visible", async () => {
		const t = await encounter(source("Adult Red Dragon"));
		jest.spyOn(ExcludeUtil, "pInitialise").mockResolvedValue();
		const render = jest.fn(function () { this.html = Renderer.monster.getCompactRenderedString(getEncounterEffectiveMonster(this._engine.getState().instances[0])); });
		const cockpit = {_buildShell () {},
			_settingsStore: {pLoad: async () => ({})},
			_wsSettingsStore: {pLoad: async () => ({})},
			_store: {pLoad: async () => t.state, pSave: async next => next},
			_pGetReferenceData: async () => ({}),
			_mountParts () {},
			_installFeatures () {},
			_getDefaultViewedId: () => "one",
			_ui: {},
			_render: render,
			_root: mount,
			toast: jest.fn(),
			_pOpenBestiaryHandoff: async () => {}};
		await EncounterCockpit.prototype.pInit.call(cockpit);
		expect(cockpit.html).toContain("Lair Actions");
		expect(cockpit.html).toContain("Regional Effects");
		cache.clear(); await EncounterCockpit.prototype.pInit.call(cockpit);
		expect(cockpit.html).toContain("Lair Actions");
		cache.clear(); DataLoader.pCacheAndGetAllSite.mockRejectedValueOnce(new Error("offline"));
		await EncounterCockpit.prototype.pInit.call(cockpit);
		expect(cockpit.toast).toHaveBeenCalledWith(expect.stringContaining("Legendary group sources could not be loaded"), {kind: "error"});
		expect(t.state.instances[0].monster.legendaryGroup).toEqual({name: "Red Dragon", source: "MM"});
	});

	it("previews named per-target skips and keeps reminder addition a separate source-correct commit", async () => {
		const t = await encounter();
		const plan = getPrepLegendaryGroupPlan(t.state, {ids: ["one", "missing"], draft: {kind: "set", group: red("MM")}});
		expect(plan.changedIds).toEqual(["one"]);
		expect(plan.skipped).toEqual([{id: "missing", reason: "no longer in this encounter"}]);
		await t.engine.pCommit("Group", () => plan.state);
		expect(t.engine.getState().battlefield).toEqual([]);
		const context = getPrepLegendaryGroupContext({getState: t.engine.getState, pCommit: t.engine.pCommit, toast: jest.fn()}, () => ["one"]);
		await context.pAddReminder();
		expect(t.engine.getState().battlefield).toEqual([expect.objectContaining({rule: "lair-actions"})]);
		expect(getEncounterBattlefieldTurnRows(t.engine.getState())).toEqual([expect.objectContaining({initiative: 20, losesTies: true})]);
		expect(getEncounterBattlefieldRule("lair-actions")).toMatchObject({source: "MM", page: 11});
		expect(context.hasReminder()).toBe(true);
		await t.engine.pUndo();
		expect(t.current().legendaryGroup).toEqual(red("MM"));
		expect(t.engine.getState().battlefield).toEqual([]);
	});

	it("skips reselecting a resolved source-reference group, but permits changed content and unresolved-reference recovery", async () => {
		const t = await encounter(source("Adult Red Dragon"));
		await DataLoader.pCacheAndGetAllSite("legendaryGroup");
		const hash = UrlUtil.URL_TO_HASH_BUILDER.legendaryGroup(red("MM"));
		cache.set(hash, {...red("MM"), __prop: "legendaryGroup"});
		const args = {monster: t.current(), operations: [], draft: {kind: "set", group: structuredClone(red("MM"))}};
		expect(BestiaryQuickActionsUi.getLegendaryGroupChange(args)).toBeNull();
		const plan = getPrepLegendaryGroupPlan(t.state, {ids: ["one"], draft: args.draft});
		expect(plan.changedIds).toEqual([]);
		expect(plan.skipped).toEqual([{id: "one", reason: "group unchanged"}]);
		const refreshed = {...red("MM"), regionalEffects: [...red("MM").regionalEffects, "New regional effect."]};
		expect(BestiaryQuickActionsUi.getLegendaryGroupChange({...args, draft: {kind: "set", group: refreshed}})).not.toBeNull();
		expect(BestiaryQuickActionsUi.getLegendaryGroupChange({...args, monster: {...t.current(), legendaryGroup: red("MM")}, draft: {kind: "set", group: refreshed}})).not.toBeNull();
		cache.clear();
		expect(BestiaryQuickActionsUi.getLegendaryGroupChange(args)).not.toBeNull();
	});

	it("suppresses only jump at the actual lair turn callback, retaining advance/previous/legacy crossing semantics", async () => {
		const t = await encounter();
		const state = {...t.state, battlefield: [{id: "lair", rule: "lair-actions", name: "Lair actions", source: "MM", scope: "all"}]};
		const api = {addRailTop () {}, addRailFoot () {}, addRailRowDecorator () {}, addStatblockDecorator () {}, getRegion: () => mount, onRender () {}, onTurnChanged: jest.fn(), toast: jest.fn(), getApi () {}};
		installCockpitRailBattlefield(api, {});
		const callback = api.onTurnChanged.mock.calls[0][0];
		const before = {...state, turn: {round: 0, activeId: null}};
		const after = {...state, instances: state.instances.map(it => ({...it, initiative: 15})), turn: {round: 1, activeId: "one"}};
		callback({before, after, kind: "jump"});
		expect(api.toast).not.toHaveBeenCalled();
		for (const kind of ["advance", "previous", undefined]) callback({before, after, kind});
		expect(api.toast).toHaveBeenCalledTimes(3);
	});

	it("exports a real regional-only selected group as a companion, not embedded monster content", async () => {
		jest.spyOn(BestiaryQuickActionsUi, "_pGetHomebrewSource").mockResolvedValue({json: "TST", full: "Test Source"});
		jest.spyOn(InputUiUtil, "pGetUserString").mockResolvedValue("Regional Dragon");
		BrewUtil2.pGetOrCreateEditableBrewDoc = jest.fn(async () => ({body: {monster: [], legendaryGroup: []}}));
		BrewUtil2.pPersistEditableBrewEntity = jest.fn();
		const result = await BestiaryQuickActionsUi._pSaveToHomebrew({monster: {...source("Adult Red Dragon"), legendaryGroup: structuredClone(red("XMM"))}});
		expect(BrewUtil2.pPersistEditableBrewEntity.mock.calls[0]).toEqual(["legendaryGroup", expect.objectContaining({name: "Regional Dragon Lair", source: "TST", regionalEffects: red("XMM").regionalEffects})]);
		expect(result.monster.legendaryGroup).toEqual({name: "Regional Dragon Lair", source: "TST"});
	});

	it("does not overwrite a shared companion when exporting a regional-only replacement", async () => {
		jest.spyOn(BestiaryQuickActionsUi, "_pGetHomebrewSource").mockResolvedValue({json: "TST", full: "Test Source"});
		jest.spyOn(InputUiUtil, "pGetUserString").mockResolvedValue("Regional Dragon");
		jest.spyOn(InputUiUtil, "pGetUserEnum").mockResolvedValue("Overwrite existing");
		const shared = {name: "Shared Group", source: "TST"};
		BrewUtil2.pGetOrCreateEditableBrewDoc = jest.fn(async () => ({body: {
			monster: [{name: "Regional Dragon", source: "TST", uniqueId: "old", legendaryGroup: shared}, {name: "Other Dragon", uniqueId: "other", legendaryGroup: shared}],
			legendaryGroup: [{...shared, uniqueId: "shared", lairActions: ["Unchanged shared content."]}],
		}}));
		BrewUtil2.pPersistEditableBrewEntity = jest.fn();
		await BestiaryQuickActionsUi._pSaveToHomebrew({monster: {...source("Adult Red Dragon"), legendaryGroup: structuredClone(red("XMM"))}});
		expect(BrewUtil2.pPersistEditableBrewEntity.mock.calls[0][1]).toMatchObject({name: "Regional Dragon Lair", regionalEffects: red("XMM").regionalEffects});
		expect(BrewUtil2.pPersistEditableBrewEntity.mock.calls[0][1].uniqueId).not.toBe("shared");
	});
});
