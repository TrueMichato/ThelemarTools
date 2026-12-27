import "./setup.js";
import {jest} from "@jest/globals";
import fs from "node:fs";
import "../../../js/charactersheet/charactersheet-class-utils.js";
import "../../../js/charactersheet/charactersheet-state.js";

const State = globalThis.CharacterSheetState;
const clone = value => value == null ? value : JSON.parse(JSON.stringify(value));
let Page;
let Features;
let Combat;
let page;
let roots;
let roster;
let sync;
let restoreGlobals;

// Parse only the HTML/selector subset used by these resource renderers. Unlike
// setup.js's permissive stub, absent and disabled controls stay absent/disabled.
class Element {
	constructor (tag = "div", attributes = {}) {
		this.tagName = tag;
		this.attributes = {...attributes};
		this.children = [];
		this.handlers = {};
		this.style = {};
		this.classList = {
			contains: name => (this.attributes.class || "").split(/\s+/).includes(name),
			add: (...names) => { this.attributes.class = [...new Set([...(this.attributes.class || "").split(/\s+/), ...names])].filter(Boolean).join(" "); },
			remove: (...names) => { this.attributes.class = (this.attributes.class || "").split(/\s+/).filter(name => !names.includes(name)).join(" "); },
			toggle: (name, force = !this.classList.contains(name)) => force ? this.classList.add(name) : this.classList.remove(name),
		};
	}

	get disabled () { return Object.hasOwn(this.attributes, "disabled"); }
	set disabled (value) { if (value) this.attributes.disabled = ""; else delete this.attributes.disabled; }
	get dataset () { return Object.fromEntries(Object.entries(this.attributes).filter(([key]) => key.startsWith("data-")).map(([key, value]) => [key.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase()), value])); }
	get textContent () { return this.children.map(child => typeof child === "string" ? child : child.textContent).join(""); }
	set textContent (value) { this.children = [String(value)]; }
	get innerHTML () { return this.children.map(child => typeof child === "string" ? child : child.outerHTML).join(""); }
	set innerHTML (html) { this.children = []; parseHtml(String(html), this); }
	get outerHTML () { return `<${this.tagName}${Object.entries(this.attributes).map(([key, value]) => ` ${key}="${value}"`).join("")}>${this.innerHTML}</${this.tagName}>`; }
	append (...children) { children.forEach(child => { if (typeof child !== "string") child.parentElement = this; this.children.push(child); }); }
	appendChild (child) { this.append(child); return child; }
	setAttribute (key, value) { this.attributes[key] = String(value); }
	getAttribute (key) { return this.attributes[key] ?? null; }
	addEventListener (type, handler) { (this.handlers[type] ||= []).push(handler); }
	contains (child) { return child === this || this.children.some(it => typeof it !== "string" && it.contains(child)); }
	matches (selector) {
		const tag = selector.match(/^[\w-]+/)?.[0];
		if (tag && this.tagName !== tag) return false;
		if ([...selector.matchAll(/\.([\w-]+)/g)].some(([, name]) => !this.classList.contains(name))) return false;
		if ([...selector.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)].some(([, key, value]) => value === undefined ? !Object.hasOwn(this.attributes, key) : this.attributes[key] !== value)) return false;
		return true;
	}

	querySelectorAll (selector) {
		const parts = selector.split(/\s+/);
		const matches = [];
		for (const child of this.children) {
			if (typeof child === "string") continue;
			if (child.matches(parts[0])) {
				if (parts.length === 1) matches.push(child);
				else matches.push(...child.querySelectorAll(parts.slice(1).join(" ")));
			}
			matches.push(...child.querySelectorAll(selector));
		}
		return [...new Set(matches)];
	}

	querySelector (selector) { return this.querySelectorAll(selector)[0] || null; }
	closest (selector) { return this.matches(selector) ? this : this.parentElement?.closest(selector) || null; }
}

function parseHtml (html, parent) {
	const stack = [parent];
	for (const token of html.match(/<\/?[\w-]+\b(?:[^>"']|"[^"]*"|'[^']*')*>|[^<]+/g) || []) {
		if (token.startsWith("</")) { stack.pop(); continue; }
		if (!token.startsWith("<")) { stack.at(-1).append(token); continue; }
		const [, tag, raw] = token.match(/^<([\w-]+)([\s\S]*?)>$/);
		const attributes = Object.fromEntries([...raw.matchAll(/([\w-]+)(?:="([^"]*)"|='([^']*)')?/g)].map(([, key, double, single]) => [key, double ?? single ?? ""]));
		const child = new Element(tag, attributes);
		stack.at(-1).append(child);
		if (!["input", "img", "br", "hr", "wbr"].includes(tag)) stack.push(child);
	}
}

function createElement (opts = {}) {
	if (opts.outer) {
		const parent = new Element();
		parseHtml(opts.outer, parent);
		return parent.children.find(child => typeof child !== "string");
	}
	const el = new Element(opts.tag || "div", {class: opts.clazz || ""});
	if (opts.txt) el.textContent = opts.txt;
	if (opts.html) el.innerHTML = opts.html;
	return el;
}

async function click (element) {
	expect(element).not.toBeNull();
	expect(element.disabled).toBe(false);
	const event = {target: element, stopPropagation () { this.stopped = true; }, preventDefault () {}};
	for (let current = element; current; current = current.parentElement) {
		for (const handler of current.handlers.click || []) await handler(event);
		if (event.stopped) break;
	}
	await new Promise(resolve => setImmediate(resolve));
	await page._pWithCharacterStorageLock(async () => {});
}

function resourceRow (surface, id, key = "resource-id") {
	return roots[surface].querySelector(`[data-${key}="${id}"]`);
}

function current (surface, id, key) {
	const row = resourceRow(surface, id, key);
	expect(row).not.toBeNull();
	return Number(row.getAttribute("data-status-current") ?? row.querySelector(".charsheet__resource-current")?.textContent);
}

function render () {
	page._renderResources();
	page._features._renderResources();
	page._renderActiveStates();
	page._combat.renderCombatResources();
	page._combat.renderCombatStates();
	page._combat.renderCombatActions();
	page._combat.renderCombatFighter();
	page._combat._updateStaminaDisplay();
}

function addPool ({max = 1, remaining = max} = {}) {
	return page._state.addResource({name: "Shared Charges", max, current: remaining, recharge: "long"}).id;
}

function savedState () {
	expect(roster).toHaveLength(1);
	const state = new State();
	state.loadFromJson(roster[0]);
	return state;
}

beforeAll(async () => {
	const originals = {window: globalThis.window, document: globalThis.document, e_: globalThis.e_};
	for (const key of ["pGet", "pSet", "syncGet", "syncSet", "syncRemove"]) StorageUtil[key] ||= () => null;
	globalThis.e_ = createElement;
	globalThis.window = {addEventListener () {}, location: new URL("http://test/charactersheet.html")};
	globalThis.document = {getElementById: () => null, querySelectorAll: () => [], addEventListener () {}};
	({CharacterSheetPage: Page} = await import("../../../js/charactersheet/charactersheet.js"));
	({CharacterSheetFeatures: Features} = await import("../../../js/charactersheet/charactersheet-features.js"));
	({CharacterSheetCombat: Combat} = await import("../../../js/charactersheet/charactersheet-combat.js"));
	restoreGlobals = () => Object.assign(globalThis, originals);
});

afterAll(() => restoreGlobals());
afterEach(() => jest.restoreAllMocks());

beforeEach(() => {
	roots = Object.fromEntries([
		"charsheet-resources", "charsheet-resources-list", "charsheet-resources-count",
		"charsheet-active-states", "charsheet-combat-resources", "charsheet-combat-states",
		"charsheet-combat-actions", "charsheet-combat-actions-section",
		"charsheet-combat-fighter", "charsheet-combat-fighter-section",
		"charsheet-stamina-current", "charsheet-stamina-max", "charsheet-stamina-display-tab",
	].map(id => [id, new Element()]));
	globalThis.document = {
		getElementById: id => roots[id] || null,
		querySelector: selector => Object.values(roots).map(root => root.querySelector(selector)).find(Boolean) || null,
		querySelectorAll: selector => Object.values(roots).flatMap(root => root.querySelectorAll(selector)),
	};
	roster = [];
	sync = new Map();
	jest.spyOn(StorageUtil, "pGet").mockImplementation(async key => key === "charsheet-characters" ? clone(roster) : null);
	jest.spyOn(StorageUtil, "pSet").mockImplementation(async (key, value) => { if (key === "charsheet-characters") roster = clone(value); });
	jest.spyOn(StorageUtil, "syncGet").mockImplementation(key => clone(sync.get(key) ?? null));
	jest.spyOn(StorageUtil, "syncSet").mockImplementation((key, value) => sync.set(key, clone(value)));
	jest.spyOn(StorageUtil, "syncRemove").mockImplementation(key => sync.delete(key));
	page = Object.create(Page.prototype);
	page._state = new State();
	page._state.setId("resource-character");
	page._currentCharacterId = "resource-character";
	page._updateSaveIndicator = jest.fn();
	page._updateCharacterDropdown = jest.fn();
	page._setCharacterUrl = jest.fn();
	page._getFeatureHoverLink = feature => feature.name;
	page._getActionHoverAttrs = () => "";
	page._renderReachChip = jest.fn();
	page._renderSizeChip = jest.fn();
	page._features = Object.assign(Object.create(Features.prototype), {_page: page, _state: page._state});
	page._combat = Object.assign(Object.create(Combat.prototype), {
		_page: page,
		_state: page._state,
		_weaponRiderEnabled: {},
		_selectedCunningStrikes: [],
		_updateCombatTrackerUI: jest.fn(),
		_renderTurnOrderSummary: jest.fn(),
		_initQuickStateButtons: jest.fn(),
		_initCombatTracker: jest.fn(),
		renderAttacks: jest.fn(),
		renderCombatDefenses: jest.fn(),
		renderCombatEffects: jest.fn(),
	});
});

describe("Stored resource inspection", () => {
	const balance = {current: 1, max: 3, recharge: "long", shortRestRecovery: 1};
	const pool = {id: "pool", name: "Shared name", ...balance};

	test("repeated live reads leave a stale grant, raw references, pending play and persistence alone", () => {
		const state = page._state;
		state.addClass({name: "Cleric", source: "XPHB", level: 6});
		state.addFeature({name: "Channel Divinity", uses: {current: 1, max: 2, recharge: "short"}});
		state._data.activeStates.push({id: "active", stateTypeId: "custom"});
		state._data.inventory.push({id: "equipment", item: {name: "Shield"}});
		state._data.pendingFeatureChoices.push({featureId: "waiting"});
		state._data.levelHistory.push({level: 6, complete: false});
		const undo = page._lastRestSnapshot = {restType: "short", json: state.toJson()};
		const undoBefore = structuredClone(undo);
		const before = structuredClone(state._data);
		const detached = structuredClone(before);
		const refs = {...state._data};
		const random = jest.spyOn(Math, "random");
		const uid = jest.spyOn(CryptUtil, "uid");
		const first = state.getResourcePoolSnapshot();
		expect(first).toEqual([expect.objectContaining({name: "Channel Divinity", current: 1, max: 2, shortRestRecovery: null})]);
		expect(state.getResourcePoolSnapshot()).toEqual(first);
		expect(State.projectResourcePools(detached)).toEqual(first);
		expect(detached).toEqual(before);
		expect(state._data).toEqual(before);
		for (const [key, ref] of Object.entries(refs)) expect(state._data[key]).toBe(ref);
		expect(page._lastRestSnapshot).toBe(undo);
		expect(undo).toEqual(undoBefore);
		expect(StorageUtil.pSet).not.toHaveBeenCalled();
		expect(StorageUtil.syncSet).not.toHaveBeenCalled();
		expect(random).not.toHaveBeenCalled();
		expect(uid).not.toHaveBeenCalled();
		// Positive control: this input really would change on the existing reconciling read.
		expect(state.getResources().find(r => r.name === "Channel Divinity")).toMatchObject({current: 2, max: 3, shortRestRecovery: 1});
	});

	test("inspection of a migrated Fighter does not mint a missing Second Wind pool", () => {
		const legacy = {
			classes: [{name: "Fighter", source: "XPHB", level: 5}],
			features: [{id: "wind", name: "Second Wind", className: "Fighter", classSource: "XPHB", uses: {current: 1, max: 2, recharge: "short"}}],
		};
		const state = new State({isDetached: true});
		state.loadFromJson(legacy);
		const before = structuredClone(state._data);
		expect(state.getResourcePoolSnapshot()).toEqual([]);
		expect(state._data).toEqual(before);
		expect(globalThis.__csState).toBe(page._state);
		const control = new State({isDetached: true});
		control.loadFromJson(legacy);
		control.getSecondWindUsesRemaining();
		expect(control.getResourcePoolSnapshot()).toEqual([expect.objectContaining({...balance, featureId: "wind", kind: "mirrored"})]);
	});

	test("an unmarked linked use counter is one pool across a real spend and partial recovery", () => {
		const state = page._state;
		state.addFeature({id: "ability", name: pool.name, uses: {...balance}});
		const [resource] = state._data.resources;
		expect(resource.mirrorsFeatureUses).toBeUndefined();
		state.addResource({...pool, id: "other", current: 2});
		const before = state.getResourcePoolSnapshot();
		expect(before).toEqual([
			expect.objectContaining({...balance, id: resource.id, featureId: "ability", kind: "mirrored", issues: []}),
			expect.objectContaining({id: "other", featureId: null, current: 2, kind: "independent"}),
		]);
		expect(state.spendResourceUse(resource.id)).toMatchObject({ok: true, resourceRemaining: 0});
		const spent = state.getResourcePoolSnapshot();
		expect(spent[0]).toMatchObject({kind: "mirrored", current: 0});
		expect(state._data.features[0].uses.current).toBe(0);
		const recoveredFeatureIds = state.recoverResources("short");
		state.recoverFeatureUses("short", {recoveredFeatureIds});
		expect(state.getResourcePoolSnapshot()[0]).toEqual(before[0]);
		expect(spent[0].current).toBe(0);
		expect(before[1].current).toBe(2);
	});

	test("an owner without uses and a deliberately featureless pool are not phantom mirrors", () => {
		const detached = {
			resources: [{...pool, featureId: "owner"}, {...pool, id: "standalone", mirrorsFeatureUses: true}],
			features: [{id: "owner"}, {id: "different", name: pool.name, uses: balance}],
		};
		expect(State.projectResourcePools(detached)).toEqual([
			expect.objectContaining({kind: "independent", featureId: "owner", issues: []}),
			expect.objectContaining({kind: "independent", featureId: null, issues: []}),
		]);
	});

	test("innate uses require a unique reciprocal link and take recharge from the spell", () => {
		const state = page._state;
		state.addResource({...pool, shortRestRecovery: null, linkedInnateSpellId: "spell"});
		state.addInnateSpell({id: "spell", name: "Light", source: "PHB", uses: 1, maxUses: 3, recharge: "long", linkedResourceId: pool.id});
		const [initial] = state.getResourcePoolSnapshot();
		expect(initial).toMatchObject({kind: "mirrored", current: 1, linkedInnateSpellId: "spell", issues: []});
		expect(state.useInnateSpell("spell")).toBe(true);
		expect(state.getResourcePoolSnapshot()[0]).toMatchObject({kind: "mirrored", current: 0});
		expect(initial.current).toBe(1);
		const data = structuredClone(state._data);
		data.spellcasting.innateSpells[0].recharge = "short";
		expect(State.projectResourcePools(data)[0].issues).toEqual([{code: "innate-mismatch", field: "recharge", actual: "short"}]);
		data.spellcasting.innateSpells[0].recharge = "long";
		data.spellcasting.innateSpells[0].linkedResourceId = "other";
		data.resources.push({...pool, id: "other"});
		for (const row of State.projectResourcePools(data)) expect(row.kind).toBe("unresolved");
		data.spellcasting.innateSpells.push({...data.spellcasting.innateSpells[0], linkedResourceId: pool.id});
		expect(State.projectResourcePools(data)[0].issues).toEqual([{code: "ambiguous-innate-link"}]);
	});

	test("ambiguous, missing and disagreeing evidence stays unresolved without choosing a namesake", () => {
		const resources = [
			{...pool, featureId: "missing"}, {...pool, id: "conflict", featureId: "conflict"},
			{...pool, id: "one", featureId: "shared"}, {...pool, id: "two", featureId: "shared"},
			{...pool, id: "duplicate"}, {...pool, id: "duplicate"}, {...pool, id: "broken", current: 4},
			{...pool, id: "feat", featId: "not-a-feature"},
		];
		const features = [{id: "conflict", name: pool.name, uses: {...balance, current: 0, shortRestRecovery: 2}}, {id: "shared", uses: balance}];
		const rows = State.projectResourcePools({resources, features});
		expect(rows.map(r => r.id)).toEqual(resources.map(r => r.id));
		for (const row of rows) {
			expect(row.kind).toBe("unresolved");
			expect(row.issues.length).toBeGreaterThan(0);
		}
		expect(rows[1]).toMatchObject({
			current: 1,
			issues: [
				{code: "feature-mismatch", field: "current", actual: 0},
				{code: "feature-mismatch", field: "shortRestRecovery", actual: 2},
			],
		});
		expect(rows.at(-1).issues).toEqual([{code: "feat-link-unchecked"}]);
	});
});

describe("Resource mutations update the other rendered surfaces", () => {
	test("Overview Use and restore update Combat pips and disabled controls", async () => {
		const id = addPool();
		render();
		await click(resourceRow("charsheet-resources", id).querySelector(".charsheet__resource-use-btn"));
		expect(current("charsheet-combat-resources", id)).toBe(0);
		expect(resourceRow("charsheet-combat-resources", id).querySelectorAll(".used")).toHaveLength(1);
		expect(resourceRow("charsheet-resources", id).querySelector(".charsheet__resource-use-btn").disabled).toBe(true);
		await click(resourceRow("charsheet-resources", id).querySelector(".charsheet__resource-restore-btn"));
		expect(current("charsheet-combat-resources", id)).toBe(1);
		expect(resourceRow("charsheet-combat-resources", id).querySelectorAll(".used")).toHaveLength(0);
		expect(resourceRow("charsheet-resources", id).querySelector(".charsheet__resource-use-btn").disabled).toBe(false);
		expect(resourceRow("charsheet-resources-list", id).querySelector(".charsheet__resource-restore-btn").disabled).toBe(true);
	});

	test("Features restore updates Overview/Combat and persists the new count", async () => {
		const id = addPool({remaining: 0});
		render();
		await click(resourceRow("charsheet-resources-list", id).querySelector(".charsheet__resource-restore-btn"));
		expect(current("charsheet-resources", id)).toBe(1);
		expect(current("charsheet-combat-resources", id)).toBe(1);
		expect(savedState().getResources().find(it => it.id === id).current).toBe(1);
		expect(StorageUtil.pSet).toHaveBeenCalledTimes(1);
	});

	test("Overview restore updates the exhausted Combat row immediately", async () => {
		const id = addPool({remaining: 0});
		render();
		await click(resourceRow("charsheet-resources", id).querySelector(".charsheet__resource-restore-btn"));
		expect(current("charsheet-combat-resources", id)).toBe(1);
	});

	test("Combat delegated pips persist spending and restoration, not just local redraws", async () => {
		const id = addPool();
		render();
		await click(resourceRow("charsheet-combat-resources", id).querySelector(".charsheet__resource-pip"));
		expect(current("charsheet-resources", id)).toBe(0);
		expect(resourceRow("charsheet-resources", id).querySelector(".charsheet__resource-use-btn").disabled).toBe(true);
		expect(savedState().getResources().find(it => it.id === id).current).toBe(0);
		await click(resourceRow("charsheet-combat-resources", id).querySelector(".charsheet__resource-pip"));
		expect(current("charsheet-resources-list", id)).toBe(1);
		expect(savedState().getResources().find(it => it.id === id).current).toBe(1);
		expect(StorageUtil.pSet).toHaveBeenCalledTimes(2);
	});

	test("Combat pips refresh a resource-linked activation's exhausted/restored availability", async () => {
		page._state.addFeature({name: "Bladesong", source: "TCE", description: "You can use a bonus action to start a Bladesong.", uses: {max: 1, current: 1, recharge: "long"}});
		const id = page._state.getResources().find(it => it.name === "Bladesong").id;
		render();
		expect(roots["charsheet-active-states"].querySelector(".charsheet__activate-btn").disabled).toBe(false);
		await click(resourceRow("charsheet-combat-resources", id).querySelector(".charsheet__resource-pip"));
		expect(roots["charsheet-active-states"].querySelector(".charsheet__activate-btn").disabled).toBe(true);
		await click(resourceRow("charsheet-combat-resources", id).querySelector(".charsheet__resource-pip"));
		expect(roots["charsheet-active-states"].querySelector(".charsheet__activate-btn").disabled).toBe(false);
	});

	test.each(["charsheet-resources", "charsheet-resources-list", "combat"])("%s stamina controls update every displayed count and persist", async surface => {
		page._state.setCombatTraditions(["AW"]);
		page._state.ensureStaminaInitialized();
		page._state.setStaminaCurrent(1);
		render();
		if (surface === "combat") page._combat._modifyStamina(-1);
		else await click(resourceRow(surface, "stamina").querySelector(".charsheet__stamina-use-btn"));
		await new Promise(resolve => setImmediate(resolve));
		expect(current("charsheet-resources", "stamina")).toBe(0);
		expect(current("charsheet-resources-list", "stamina")).toBe(0);
		expect(Number(roots["charsheet-stamina-current"].textContent)).toBe(0);
		expect(savedState().getStaminaCurrent()).toBe(0);
		if (surface === "combat") page._combat._modifyStamina(1);
		else await click(resourceRow(surface, "stamina").querySelector(".charsheet__stamina-restore-btn"));
		await new Promise(resolve => setImmediate(resolve));
		expect(current("charsheet-resources", "stamina")).toBe(1);
		expect(current("charsheet-resources-list", "stamina")).toBe(1);
		expect(Number(roots["charsheet-stamina-current"].textContent)).toBe(1);
		expect(savedState().getStaminaCurrent()).toBe(1);
		expect(StorageUtil.pSet).toHaveBeenCalledTimes(2);
	});

	test.each(["charsheet-resources", "charsheet-resources-list", "combat"])("%s custom limited Use updates its other resource/action representations", async surface => {
		addPool();
		const id = page._state.addCustomAbility({name: "Shared Spark", mode: "limited", uses: {max: 1, recharge: "long"}});
		render();
		if (surface === "combat") await click(resourceRow("charsheet-combat-actions", id, "ability-id").querySelector(".charsheet__combat-action-use"));
		else await click(resourceRow(surface, id, "ability-id").querySelector(".charsheet__ability-use-btn"));
		expect(current("charsheet-resources", id, "ability-id")).toBe(0);
		expect(current("charsheet-resources-list", id, "ability-id")).toBe(0);
		const action = resourceRow("charsheet-combat-actions", id, "ability-id");
		expect(action.querySelector(".charsheet__combat-action-uses-label").textContent).toBe("0/1");
		expect(action.querySelector(".charsheet__combat-action-use").disabled).toBe(true);
		expect(savedState().getCustomAbilityUsesDisplay(id).current).toBe(0);
		const restoreSurface = surface === "combat" ? "charsheet-resources-list" : surface;
		await click(resourceRow(restoreSurface, id, "ability-id").querySelector(".charsheet__ability-restore-btn"));
		expect(current("charsheet-resources", id, "ability-id")).toBe(1);
		expect(current("charsheet-resources-list", id, "ability-id")).toBe(1);
		const restoredAction = resourceRow("charsheet-combat-actions", id, "ability-id");
		expect(restoredAction.querySelector(".charsheet__combat-action-uses-label").textContent).toBe("1/1");
		expect(restoredAction.querySelector(".charsheet__combat-action-use").disabled).toBe(false);
		expect(savedState().getCustomAbilityUsesDisplay(id).current).toBe(1);
		expect(StorageUtil.pSet).toHaveBeenCalledTimes(2);
	});

	test("Combat method payment refreshes Overview stamina without a second save", async () => {
		const tgtt = JSON.parse(fs.readFileSync("homebrew/TravelersGuidetoThelemar.json", "utf8"));
		const method = tgtt.combatMethod.find(it => it.name === "Spell Shattering Strike" && it.source === "TGTT");
		page._state.addClass({name: "Fighter", source: "TGTT", level: 5});
		page._state.addCombatTradition("Tempered Iron");
		page._state.addFeature({...method, _entityType: "combatMethod"});
		page._state.setStaminaMax(6);
		page._state.setStaminaCurrent(2);
		page.rollDice = () => 1;
		page.getHoverLink = (_prop, name) => name;
		const methods = roots.methods = new Element();
		page._combat._renderMethodsToContainer(methods, new Map([["TI", [method]]]), {showUseButton: true});
		const button = methods.querySelector(".charsheet__method-use");
		expect(button).not.toBeNull();
		render();
		const result = await page._combat._useMethod(button.dataset.methodId);
		expect(result).toMatchObject({ok: true, cost: 2});
		expect(current("charsheet-resources", "stamina")).toBe(0);
		expect(current("charsheet-resources-list", "stamina")).toBe(0);
		expect(Number(roots["charsheet-stamina-current"].textContent)).toBe(0);
		expect(savedState().getStaminaCurrent()).toBe(0);
		expect(StorageUtil.pSet).toHaveBeenCalledTimes(1);
	});

	test("Features stamina-linked custom Use and restore refresh Combat and Overview together", async () => {
		page._state.setCombatTraditions(["AW"]);
		page._state.ensureStaminaInitialized();
		page._state.setStaminaCurrent(1);
		const id = page._state.addCustomAbility({name: "Stamina Spark", mode: "limited", resourceSource: {type: "linked", resourceId: "stamina", cost: 1}});
		render();
		await click(resourceRow("charsheet-resources-list", id, "ability-id").querySelector(".charsheet__ability-use-btn"));
		expect(current("charsheet-resources", "stamina")).toBe(0);
		expect(Number(roots["charsheet-stamina-current"].textContent)).toBe(0);
		expect(resourceRow("charsheet-combat-actions", id, "ability-id").querySelector(".charsheet__combat-action-use").disabled).toBe(true);
		await click(resourceRow("charsheet-resources", id, "ability-id").querySelector(".charsheet__ability-restore-btn"));
		expect(Number(roots["charsheet-stamina-current"].textContent)).toBe(1);
		expect(resourceRow("charsheet-combat-actions", id, "ability-id").querySelector(".charsheet__combat-action-use").disabled).toBe(false);
	});

	test("invalid pip and clamped stamina changes do not persist", async () => {
		const id = addPool();
		render();
		page._combat._onResourcePipClick(id, -1);
		page._combat._onResourcePipClick("missing", 0);
		page._combat._modifyStamina(-1);
		await new Promise(resolve => setImmediate(resolve));
		expect(StorageUtil.pSet).not.toHaveBeenCalled();
	});

	test("generic and synthetic pip adjustments preserve the pending attack/cast flow", async () => {
		page._state.addClass({name: "Fighter", source: "XPHB", level: 9});
		const id = addPool();
		const rider = page._combat._pendingSpellRider = {attackId: "weapon", damageDice: "2d8"};
		const offer = page._combat._postAttackOffer = {attack: {id: "weapon"}};
		render();
		await click(resourceRow("charsheet-combat-resources", id).querySelector(".charsheet__resource-pip"));
		await click(resourceRow("charsheet-combat-resources", "indomitable", "resource-kind").querySelector(".charsheet__resource-pip"));
		expect(current("charsheet-combat-resources", "indomitable", "resource-kind")).toBe(0);
		expect(savedState().getIndomitableRemaining()).toBe(0);
		await click(resourceRow("charsheet-combat-resources", "indomitable", "resource-kind").querySelector(".charsheet__resource-pip"));
		expect(current("charsheet-combat-resources", "indomitable", "resource-kind")).toBe(1);
		expect(savedState().getIndomitableRemaining()).toBe(1);
		expect(page._combat._pendingSpellRider).toBe(rider);
		expect(page._combat._postAttackOffer).toBe(offer);
	});

	test("Fighter pool corrections refresh the corresponding exhausted and restored action", async () => {
		page._state.addClass({name: "Fighter", source: "XPHB", level: 5});
		page._state.addFeature({name: "Second Wind", source: "XPHB", className: "Fighter", description: "Second Wind."});
		page._state.ensureFighterFeatureUses();
		const id = page._state.getResources().find(it => it.name === "Second Wind").id;
		render();
		await click(resourceRow("charsheet-combat-resources", id).querySelector(".charsheet__resource-pip"));
		expect(roots["charsheet-combat-fighter"].querySelector(".charsheet__combat-fighter-sw-heal").disabled).toBe(true);
		await click(resourceRow("charsheet-resources", id).querySelector(".charsheet__resource-restore-btn"));
		expect(roots["charsheet-combat-fighter"].querySelector(".charsheet__combat-fighter-sw-heal").disabled).toBe(false);
	});

	test("canceling a real augment picker leaves resource and saved state unchanged", async () => {
		const tgtt = JSON.parse(fs.readFileSync("homebrew/TravelersGuidetoThelemar.json", "utf8"));
		const privilege = tgtt.subclassFeature.find(it => it.name === "Jester's Privilege");
		page._state.addFeature({...privilege, description: privilege.entries.join(" "), uses: {current: 1, max: 1, recharge: "long"}});
		const id = page._state.addResource({name: "Bardic Inspiration", max: 1, recharge: "short"}).id;
		page._pChooseResourceUseAugment = jest.fn(async () => null);
		render();
		await click(resourceRow("charsheet-resources", id).querySelector(".charsheet__resource-use-btn"));
		expect(current("charsheet-combat-resources", id)).toBe(1);
		expect(StorageUtil.pSet).not.toHaveBeenCalled();
		expect(page._state.getFeatureUses("Jester's Privilege")).toBe(1);
	});
});
