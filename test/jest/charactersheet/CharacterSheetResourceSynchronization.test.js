import "./setup.js";
import {grantSheetEditor} from "./sheetControlFixture.js";
import {jest} from "@jest/globals";
import fs from "node:fs";
import "../../../js/charactersheet/charactersheet-class-utils.js";
import "../../../js/charactersheet/charactersheet-state.js";

const State = globalThis.CharacterSheetState;
const clone = value => value == null ? value : JSON.parse(JSON.stringify(value));
let Page;
let Features;
let Combat;
let CustomAbilities;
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

function addResourceSpell () {
	const state = page._state;
	state.addClass({name: "Sorcerer", source: "XPHB", level: 6, subclass: {name: "Shadow Sorcery", shortName: "Shadow", source: "RHW"}});
	state.addFeature({
		name: "Beasts of Ill Omen",
		source: "RHW",
		consumes: {name: "Sorcery Point", amount: 3},
		description: "You can expend 3 Sorcery Points to cast Summon Beast as a Bonus Action.",
	});
	state.applyClassFeatureEffects();
	state.startCombat();
	page._renderCompanions = jest.fn();
	page._features.render = jest.fn();
	const feature = state.getFeature("Beasts of Ill Omen");
	const pool = state.getResources().find(it => it.name === "Sorcery Points");
	expect(page._getActivatableAbilityForFeature(feature).resource.id).toBe(pool.id);
	return {state, feature, pool};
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
	({CharacterSheetCustomAbilities: CustomAbilities} = await import("../../../js/charactersheet/charactersheet-customabilities.js"));
	restoreGlobals = () => Object.assign(globalThis, originals);
});

afterAll(() => restoreGlobals());
afterEach(() => jest.restoreAllMocks());

beforeEach(() => {
	roots = Object.fromEntries([
		"charsheet-resources", "charsheet-resources-list", "charsheet-resources-count",
		"charsheet-active-states", "charsheet-conditions", "charsheet-combat-resources", "charsheet-combat-states",
		"charsheet-combat-actions", "charsheet-combat-actions-section",
		"charsheet-combat-fighter", "charsheet-combat-fighter-section",
		"charsheet-stamina-current", "charsheet-stamina-max", "charsheet-stamina-display-tab",
	].map(id => [id, new Element()]));
	globalThis.document = {
		getElementById: id => roots[id] || null,
		createElement: tag => new Element(tag),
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
	grantSheetEditor(page);
	page._updateSaveIndicator = jest.fn();
	page._updateCharacterDropdown = jest.fn();
	page._setCharacterUrl = jest.fn();
	page._getFeatureHoverLink = feature => feature.name;
	page.getHoverLink = (_prop, name) => name;
	page._getActionHoverAttrs = () => "";
	page._renderReachChip = jest.fn();
	page._renderSizeChip = jest.fn();
	page._features = Object.assign(Object.create(Features.prototype), {_page: page, _state: page._state, _expandedFeatures: new Set()});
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

describe("Committed concentration and delayed Apply to Self", () => {
	test("Combat ends the selected Invisible grant, not an earlier unrelated AC bonus", async () => {
		const state = page._state;
		const ac = state.getAc();
		state.addActiveState("custom", {sourceFeatureId: "ward", customEffects: [{type: "bonus", target: "ac", value: 2}]});
		state.setConcentration("Greater Invisibility", 4);
		const id = state.addActiveState("custom", {
			name: "Greater Invisibility", sourceFeatureId: "spell_1", isSpellEffect: true, concentration: true, grantsConditions: ["Invisible"],
		});
		page._renderCharacter = jest.fn();
		page._combat.renderCombatStates();
		expect(state.getAdvantageState("attack").advantage).toBe(true);
		await click(roots["charsheet-combat-states"].querySelector(`[data-state-id="${id}"] .charsheet__state-remove`));
		expect(state.getAc()).toBe(ac + 2);
		expect(state.getAdvantageState("attack").advantage).toBe(false);
		expect(savedState().getAc()).toBe(ac + 2);
		expect(savedState().hasCondition("Invisible")).toBe(false);
	});

	const catalog = JSON.parse(fs.readFileSync("data/spells/spells-xphb.json", "utf8")).spell.filter(s => ["Shield of Faith", "Detect Magic"].includes(s.name));

	async function cleric () {
		const {CharacterSheetSpells} = await import("../../../js/charactersheet/charactersheet-spells.js");
		const state = page._state;
		state.addClass({name: "Cleric", source: "XPHB", level: 1, spellcastingAbility: "wis"});
		state.addItem({name: "Component Pouch", source: "PHB", type: "G", _isCustom: true});
		for (const spell of catalog) state.addSpell({...spell, sourceClass: "Cleric", sourceClassSource: "XPHB"}, true);
		state.calculateSpellSlots();
		page._characterLoadGeneration = 1;
		page._renderQuickSpells = jest.fn();
		page._renderHp = jest.fn();
		page._renderCharacter = jest.fn();
		page._updateAllCalculations = jest.fn();
		page._combat.renderCombatActionEconomy = jest.fn();
		page._reportCharacterStorageError = jest.fn();
		const spells = Object.assign(Object.create(CharacterSheetSpells.prototype), {_page: page, _state: state, _allSpells: catalog, renderSlots: jest.fn()});
		const toast = jest.spyOn(JqueryUtil, "doToast");
		const cast = name => spells._castSpell(state.getSpells().find(s => s.name === name).id, {withMetamagic: false, decision: {autoSlot: true, skipComponentPrompt: true, castAsRitual: false}});
		await cast("Shield of Faith");
		const apply = toast.mock.calls.map(([{content}]) => content?.querySelector?.(".btn-apply-to-self")).find(Boolean);
		expect(apply).toBeDefined();
		expect(savedState().getSpellSlotsCurrent(1)).toBe(1);
		expect(savedState().getConcentration()).toMatchObject({spellName: "Shield of Faith", spellSource: "XPHB"});
		return {state, apply, cast, toast};
	}

	test("apply once, cancel replacement without payment, then replace and remove only the spell bonus", async () => {
		const {state, apply, cast} = await cleric();
		const ac = state.getAc();
		await click(apply);
		expect(apply.disabled).toBe(true);
		expect(savedState().getAc()).toBe(ac + 2);
		expect(savedState().getSpellSlotsCurrent(1)).toBe(1);
		jest.spyOn(InputUiUtil, "pGetUserBoolean").mockResolvedValueOnce(false).mockResolvedValueOnce(true);
		await cast("Detect Magic");
		expect(state.getAc()).toBe(ac + 2);
		expect(state.getSpellSlotsCurrent(1)).toBe(1);
		expect(StorageUtil.pSet).toHaveBeenCalledTimes(2);
		await cast("Detect Magic");
		expect(savedState().getAc()).toBe(ac);
		expect(savedState().getSpellSlotsCurrent(1)).toBe(0);
		expect(savedState().getConcentrations()).toMatchObject([{spellName: "Detect Magic"}]);
	});

	test.each(["end", "same spell again", "switch"])("a late button cannot revive the old cast after %s", async change => {
		const {state, apply, toast} = await cleric();
		const ac = state.getAc();
		if (change === "switch") page._characterLoadGeneration++;
		else if (change === "same spell again") state.setConcentration({name: "Shield of Faith", source: "XPHB", level: 1});
		else await click(roots["charsheet-active-states"].querySelector(".charsheet__end-concentration-btn"));
		const writes = StorageUtil.pSet.mock.calls.length;
		await click(apply);
		expect(state.getAc()).toBe(ac);
		expect(state.getActiveStates().filter(s => s.isSpellEffect)).toHaveLength(0);
		expect(StorageUtil.pSet).toHaveBeenCalledTimes(writes);
		expect(toast).toHaveBeenLastCalledWith(expect.objectContaining({type: "warning"}));
	});

	test("failed effect save leaves one live bonus and a recoverable draft, not a success or a second payment", async () => {
		const {state, apply, toast} = await cleric();
		const ac = state.getAc();
		StorageUtil.pSet.mockRejectedValueOnce(new Error("Full"));
		await click(apply);
		expect(state.getAc()).toBe(ac + 2);
		expect(savedState().getAc()).toBe(ac);
		expect(apply.disabled).toBe(true);
		expect(toast).toHaveBeenLastCalledWith(expect.objectContaining({type: "warning", content: expect.stringMatching(/not saved/i)}));
		expect(page._readActiveCharacterMirror(state.getId()).activeStates.filter(s => s.isSpellEffect)).toHaveLength(1);
		expect(await page.saveCharacter()).toBe(true);
		expect(savedState().getAc()).toBe(ac + 2);
		expect(savedState().getSpellSlotsCurrent(1)).toBe(1);
	});

	test("a stale End cannot break a new concentration, and failed End persistence preserves the live edit and pending combat choices", async () => {
		const {state, apply, toast} = await cleric();
		const ac = state.getAc();
		const rider = page._combat._pendingSpellRider = {attackId: "armed"};
		const pending = page._combat._pendingBattleMasterDamage = {rollId: "pending"};
		page._renderCharacter.mockClear();
		await click(apply);
		const end = roots["charsheet-active-states"].querySelector(".charsheet__end-concentration-btn");
		page._characterLoadGeneration++;
		await click(end);
		expect(state.getAc()).toBe(ac + 2);
		expect(state.isConcentrating()).toBe(true);
		expect(StorageUtil.pSet).toHaveBeenCalledTimes(2);
		page._renderActiveStates();
		StorageUtil.pSet.mockRejectedValueOnce(new Error("Full"));
		await click(roots["charsheet-active-states"].querySelector(".charsheet__end-concentration-btn"));
		expect(state.getAc()).toBe(ac);
		expect(savedState().getAc()).toBe(ac + 2);
		expect(page._readActiveCharacterMirror(state.getId()).concentrations).toEqual([]);
		expect(toast).toHaveBeenLastCalledWith(expect.objectContaining({type: "warning", content: expect.stringMatching(/not saved/i)}));
		expect(page._combat._pendingSpellRider).toBe(rider);
		expect(page._combat._pendingBattleMasterDamage).toBe(pending);
		expect(page._renderCharacter).not.toHaveBeenCalled();
		expect(await page.saveCharacter()).toBe(true);
		expect(savedState().getAc()).toBe(ac);
		expect(savedState().getSpellSlotsCurrent(1)).toBe(1);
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
	test("an acquired Gnoll mark spends the linked activation once, never the manual namesake", async () => {
		const state = page._state;
		state.addClass({name: "Fighter", source: "XPHB", level: 5});
		const race = JSON.parse(fs.readFileSync("homebrew/TravelersGuidetoThelemar.json", "utf8")).race.find(r => r.name === "Gnoll");
		const other = state.addResource({name: "Thrill of the Hunt", current: 2, max: 4, recharge: "short"});
		state.setRace(race);
		globalThis.CharacterSheetClassUtils.updateRacialFeatures(state, page);
		const mark = state.getFeature(other.name);
		const pool = state.getResourcePoolSnapshot().find(it => it.featureId === mark.id);
		render();
		const use = () => resourceRow("charsheet-resources", pool.id).querySelector(".charsheet__resource-use-btn");
		await click(use());
		expect(use().disabled).toBe(true);
		expect(savedState().getFeature(other.name).uses).toEqual({current: 0, max: 1, recharge: "long"});
		await page._pUseResource(pool.id);
		expect(StorageUtil.pSet).toHaveBeenCalledTimes(1);
		expect(savedState().getResourcePoolSnapshot().find(it => it.id === other.id)).toMatchObject({current: 2, max: 4});
	});

	test("first Overview sees Second Wind before Combat, and the same mirror survives spending, partial recovery and reload", async () => {
		const state = page._state;
		state.addClass({name: "Fighter", source: "XPHB", level: 5});
		state.addFeature({name: "Second Wind", source: "XPHB", className: "Fighter", description: "Second Wind."});
		state.loadFromJson(state.toJson());
		page._reconcileClassFeatures();
		page._renderResources();
		const pool = state.getResourcePoolSnapshot().find(it => it.name === "Second Wind");
		expect(current("charsheet-resources", pool.id)).toBe(3);
		page._combat.renderCombatResources();
		expect(roots["charsheet-combat-resources"].querySelectorAll(`[data-resource-id="${pool.id}"]`)).toHaveLength(1);
		expect(resourceRow("charsheet-combat-resources", "secondWind", "resource-kind")).toBeNull();
		await click(resourceRow("charsheet-combat-resources", pool.id).querySelector(".charsheet__resource-pip"));
		const restored = savedState();
		expect(restored.getResourcePoolSnapshot().find(it => it.id === pool.id)).toMatchObject({current: 0, max: 3, shortRestRecovery: 1});
		restored.onShortRest();
		expect(restored.getSecondWindUsesRemaining()).toBe(1);
		expect(restored.getResourcePoolSnapshot().find(it => it.id === pool.id)).toMatchObject({current: 1, kind: "mirrored"});
	});

	test("the Fighter buttons commit each use once, report capped healing and leave the next attack armed", async () => {
		const state = page._state;
		state.addClass({name: "Fighter", source: "XPHB", level: 5});
		for (const name of ["Second Wind", "Action Surge"]) state.addFeature({name, source: "XPHB", className: "Fighter"});
		page._reconcileClassFeatures();
		state.setHp(20, 20);
		state.setCurrentHp(18);
		page.rollDice = jest.fn(() => 7);
		page._renderHp = jest.fn();
		page._renderDeathSaves = jest.fn();
		page._renderCharacter = jest.fn();
		const pending = page._combat._pendingSpellRider = {attackId: "armed"};
		const toast = jest.spyOn(JqueryUtil, "doToast");
		render();
		const button = key => roots["charsheet-combat-fighter"].querySelector(`.charsheet__combat-fighter-${key}`);
		const heal = button("sw-heal");
		await Promise.all([click(heal), click(heal)]);
		expect(page.rollDice).toHaveBeenCalledTimes(1);
		expect(state.getCurrentHp()).toBe(20);
		expect(state.getSecondWindUsesRemaining()).toBe(2);
		expect(toast).toHaveBeenCalledWith(expect.objectContaining({content: expect.stringMatching(/Second Wind 3 → 2.*HP 18 → 20.*Saved/)}));
		await click(button("as-use"));
		expect(button("as-use").disabled).toBe(true);
		expect(savedState().getActionSurgeUsesRemaining()).toBe(0);
		await click(button("as-reset"));
		expect(button("as-use").disabled).toBe(false);
		expect(savedState().getActionSurgeUsesRemaining()).toBe(1);
		expect(page._renderCharacter).not.toHaveBeenCalled();
		expect(page._combat._pendingSpellRider).toBe(pending);
		expect(StorageUtil.pSet).toHaveBeenCalledTimes(3);
	});

	test.each(["direct", "linked"])("a duplicate stored pool ID cannot authorize a %s payment", async route => {
		const state = page._state;
		const id = addPool({max: 2});
		const linked = state.addCustomAbility({name: "Flare", mode: "limited", resourceSource: {type: "linked", resourceId: id, cost: 2}});
		state._data.resources.push({...state._data.resources[0], name: "Other charges"});
		const toast = jest.spyOn(JqueryUtil, "doToast");
		if (route === "direct") await page._pUseResource(id);
		else await page._pUseLimitedAbility(linked);
		expect(state.getResourcePoolSnapshot().map(it => it.current)).toEqual([2, 2]);
		expect(StorageUtil.pSet).not.toHaveBeenCalled();
		expect(toast).toHaveBeenCalledWith(expect.objectContaining({type: "warning", content: expect.stringMatching(/pool|resource/i)}));
	});

	test("the payment quote never repairs a conflicting mirror while the picker is open", async () => {
		const state = page._state;
		const tgtt = JSON.parse(fs.readFileSync("homebrew/TravelersGuidetoThelemar.json", "utf8"));
		const act = tgtt.optionalfeature.find(it => it.name === "Fool's Folly");
		state.addFeature({...act, featureType: "Optional Feature", optionalFeatureTypes: ["JA"]});
		state.addFeature({name: "Bardic Inspiration", source: "TGTT", uses: {max: 3, recharge: "short"}});
		const pool = state.getResource("Bardic Inspiration");
		const feature = state.getFeature("Bardic Inspiration");
		page._pChooseResourceUseAugment = jest.fn(async () => {
			feature.uses.current = 1;
			return {feature: null};
		});
		await page._pUseResource(pool.id);
		expect(page._pChooseResourceUseAugment).toHaveBeenCalledTimes(1);
		expect([pool.current, feature.uses.current]).toEqual([3, 1]);
		expect(StorageUtil.pSet).not.toHaveBeenCalled();
	});

	test("Combat classifies the list once per render but checks availability on the current actor", () => {
		const state = page._state;
		const panel = roots["charsheet-combat-actions"];
		const classify = jest.spyOn(state, "getActivatableFeatures");
		const load = (id, active, current) => {
			state.loadFromJson({
				id,
				features: ["Beacon", "Flare", "Ember"].map(name => ({
					id: name,
					name,
					description: name === active ? "You can signal an ally." : "A passive trait.",
					...(name === active ? {uses: {current, max: 1, recharge: "short"}} : {}),
				})),
			});
			classify.mockClear();
			page._combat.renderCombatActions();
			expect(panel.querySelectorAll(".charsheet__combat-action-name").map(el => el.textContent)).toEqual([active]);
			expect(panel.querySelector(".charsheet__combat-action-use").disabled).toBe(!current);
			// One classification pass, then a separate live decision for the single visible card.
			expect(classify).toHaveBeenCalledTimes(2);
		};
		load("first", "Flare", 1);
		load("second", "Ember", 0);
	});

	test("a disabled Thelemar sheet with only a self-contained ability needs no class pool or Stamina", async () => {
		page._state.setSetting("enableTgtt", false);
		const id = page._state.addCustomAbility({name: "Beacon", mode: "limited", uses: {max: 1, recharge: "long"}});
		render();
		expect(resourceRow("charsheet-resources", "stamina")).toBeNull();
		expect(resourceRow("charsheet-resources-list", "stamina")).toBeNull();
		await click(resourceRow("charsheet-resources-list", id, "ability-id").querySelector(".charsheet__ability-use-btn"));
		expect(current("charsheet-resources", id, "ability-id")).toBe(0);
		expect(savedState().getCustomAbilityUsesDisplay(id).current).toBe(0);
	});

	test("a triggered die favourite is not a manual spend and a stale trigger cannot roll or charge", async () => {
		const state = page._state;
		state.addFeat({name: "Cruel", source: "TalDoreiCampaignSettingReborn"});
		const pool = state.getResources().find(it => it.name === "Cruelty Dice");
		const before = pool.current;
		expect(page._buildFavouriteActionButton({type: "resource"}, pool)).toBeNull();
		page.rollDice = jest.fn(() => 4);
		const prompt = jest.spyOn(InputUiUtil, "pGetUserBoolean").mockImplementationOnce(async () => {
			page._characterLoadGeneration = 1;
			return true;
		}).mockResolvedValue(true);
		const request = {trigger: "damage", context: {damageSource: "weapon"}};
		await expect(page._pRollTriggeredFeatDie(request)).resolves.toBeNull();
		expect(prompt).toHaveBeenCalledTimes(1);
		expect(pool.current).toBe(before);
		expect(page.rollDice).not.toHaveBeenCalled();
		expect(StorageUtil.pSet).not.toHaveBeenCalled();
		await Promise.all([page._pRollTriggeredFeatDie(request), page._pRollTriggeredFeatDie(request)]);
		expect(page.rollDice).toHaveBeenCalledTimes(1);
		expect(current("charsheet-resources", pool.id)).toBe(before - 1);
		expect(savedState().getResources().find(it => it.id === pool.id).current).toBe(before - 1);
	});

	test("a Combat cost choice cannot spend a reloaded actor's Stamina", async () => {
		const method = JSON.parse(fs.readFileSync("homebrew/TravelersGuidetoThelemar.json", "utf8")).combatMethod.find(it => it.name === "Reactive Ward");
		page._state.addFeature({...method, _entityType: "combatMethod"});
		page._state.setStaminaMax(6);
		page._state.setStaminaCurrent(3);
		const prompt = jest.spyOn(InputUiUtil, "pGetUserNumber").mockImplementation(async () => {
			page._characterLoadGeneration = 1;
			return 2;
		});
		const result = await page._combat._pUseCombatMethod(method);
		expect(prompt).toHaveBeenCalledTimes(1);
		expect(page._state.getStaminaCurrent()).toBe(3);
		expect(result.ok).toBe(false);
		expect(StorageUtil.pSet).not.toHaveBeenCalled();
	});

	test("a fixed Stamina ability needs the whole cost and becomes available after a one-point correction", async () => {
		const state = page._state;
		state.addClass({name: "Fighter", source: "TGTT", level: 5});
		state.setCombatTraditions(["AW"]);
		state.ensureStaminaInitialized();
		state.setStaminaCurrent(1);
		state.addFeature({name: "Purge Toxins", source: "TGTT-IllR", description: "As an action you can spend 2 stamina to end one poison affecting you."});
		state.startCombat();
		const action = () => roots["charsheet-combat-actions"].querySelector(".charsheet__combat-action-use");
		render();
		expect(action().disabled).toBe(true);
		expect(state.getStaminaCurrent()).toBe(1);
		await click(resourceRow("charsheet-resources-list", "stamina").querySelector(".charsheet__stamina-restore-btn"));
		expect(action().disabled).toBe(false);
		await click(action());
		expect(current("charsheet-resources", "stamina")).toBe(0);
		expect(current("charsheet-resources-list", "stamina")).toBe(0);
		expect(savedState().getStaminaCurrent()).toBe(0);
		expect(state.isActionTypeAvailable("action")).toBe(false);
		expect(StorageUtil.pSet).toHaveBeenCalledTimes(2);
	});

	test("an ambiguous resource spell cannot silently choose the first identically named pool", async () => {
		const {state, feature, pool} = addResourceSpell();
		const other = state.addResource({name: pool.name, sourceDecisionKey: "different", max: 9});
		const pick = jest.spyOn(InputUiUtil, "pGetUserEnum");
		await page._combat._useCombatAction(feature);
		expect(pick).not.toHaveBeenCalled();
		expect([pool.current, other.current]).toEqual([6, 9]);
		expect(state.isBonusActionAvailable()).toBe(true);
		expect(StorageUtil.pSet).not.toHaveBeenCalled();
	});

	test("a reaction's damage choice cannot spend a reloaded character's use or Reaction", async () => {
		const state = page._state;
		state.addFeature({
			name: "Wrath of the Storm",
			source: "PHB",
			description: "As a reaction, the creature takes 2d8 lightning or thunder damage (your choice) on a failed saving throw.",
			uses: {max: 1, recharge: "long"},
		});
		state.startCombat();
		const pool = state.getResource("Wrath of the Storm");
		const pick = jest.spyOn(InputUiUtil, "pGetUserEnum").mockImplementation(async ({values}) => {
			page._characterLoadGeneration = 2;
			return values[0];
		});
		render();
		await click(roots["charsheet-combat-actions"].querySelector(".charsheet__combat-action-use"));
		expect(pick).toHaveBeenCalledTimes(1);
		expect(pool.current).toBe(1);
		expect(state.getFeatureUses("Wrath of the Storm")).toBe(1);
		expect(state.isActionTypeAvailable("reaction")).toBe(true);
		expect(StorageUtil.pSet).not.toHaveBeenCalled();
	});

	test.each(["cancel", "reload", "use"])("a structured Reaction commits the action and pool together: %s", async decision => {
		const state = page._state;
		state.addClass({name: "Cleric", source: "TGTT", level: 3});
		state.addFeature({name: "Channel Divinity", className: "Cleric", source: "TGTT", level: 2});
		const name = "Channel Divinity: Temporal Manipulation";
		state.addFeature({name, source: "TGTT", subclassShortName: "Time", description: "Use your Reaction to affect a roll."});
		const feature = state.getFeature(name);
		const pool = state.getResource("Channel Divinity");
		const before = pool.current;
		state.startCombat();
		page._renderCharacter = jest.fn();
		page._combat.render = jest.fn();
		page._pChooseTemporalManipulation = jest.fn(async () => {
			if (decision === "reload") page._characterLoadGeneration = 2;
			return decision === "cancel" ? null : {mode: "advantage", target: "Ally"};
		});
		await page._combat._useCombatAction(feature);
		await page._pWithCharacterStorageLock(async () => {});
		expect(page._pChooseTemporalManipulation).toHaveBeenCalledTimes(1);
		const paid = decision === "use";
		expect(pool.current).toBe(before - Number(paid));
		expect(state.isActionTypeAvailable("reaction")).toBe(!paid);
		expect(StorageUtil.pSet).toHaveBeenCalledTimes(Number(paid));
		expect(page._combat.render).not.toHaveBeenCalled();
	});

	function addTempest (source = "PHB", level = 2) {
		const state = page._state;
		const {classFeature, subclassFeature} = JSON.parse(fs.readFileSync("data/class/class-cleric.json", "utf8"));
		const printing = source === "TGTT" ? "XPHB" : "PHB";
		const channel = classFeature.find(f => f.name === "Channel Divinity" && f.classSource === printing && f.level === 2);
		const wrath = subclassFeature.find(f => f.name === "Channel Divinity: Destructive Wrath" && f.classSource === printing);
		const entries = wrath.entries || subclassFeature.find(f => f.name === wrath._copy.name && f.classSource === wrath._copy.classSource && f.level === wrath._copy.level).entries;
		const subclass = {name: "Tempest Domain", shortName: "Tempest", source: source === "TGTT" ? "TGTT-2014" : "PHB"};
		page._classes = [{name: "Cleric", source, subclasses: [subclass]}];
		state.addClass({name: "Cleric", source, level, subclass});
		state.addFeature(channel);
		state.addFeature({...wrath, source: subclass.source, subclassSource: subclass.source, description: entries.join(" ")});
		const grant = state.getFeature("Channel Divinity");
		const pool = state.getResources().find(row => row.featureId === grant.id);
		const feature = state.getFeature("Channel Divinity: Destructive Wrath");
		state.startCombat();
		return {state, feature, pool, grant};
	}

	test("arming Destructive Wrath does not pay Channel Divinity until the first eligible damage", async () => {
		const {state, feature, pool} = addTempest();
		await page._combat._useCombatAction(feature);
		await page._pWithCharacterStorageLock(async () => {});
		expect(state.getPendingDamageMaximization()?.sourceFeatureId).toBe(feature.id);
		expect(state.isActionTypeAvailable("action")).toBe(true);
		expect(StorageUtil.pSet).toHaveBeenCalledTimes(1);
		expect(state.consumePendingDamageMaximization("fire")).toBe(false);
		expect(pool.current).toBe(1);
		expect(state.consumePendingDamageMaximization("lightning")).toBe(true);
		expect(state.consumePendingDamageMaximization("lightning")).toBe(false);
		expect(pool.current).toBe(0);
	});

	test.each([["PHB", 2, 2], ["TGTT", 3, 1]])("%s Tempest spends and recovers the linked pool, not an earlier namesake", async (source, max, restored) => {
		page._state.addFeature({id: "other", name: "Other grant", source: "TST"});
		const other = page._state.addResource({name: "Channel Divinity", featureId: "other", max: 5, current: 4, recharge: "long"});
		const {state, feature, pool, grant} = addTempest(source, 6);
		const {CharacterSheetSpells} = await import("../../../js/charactersheet/charactersheet-spells.js");
		const spells = Object.assign(Object.create(CharacterSheetSpells.prototype), {_state: state, _page: {rollDice: () => 1}});
		const roll = () => spells._rollSpellDamage({
			damageInflict: ["fire", "lightning", "thunder"],
			entries: ["{@damage 1d6} fire damage, {@damage 2d8} lightning damage, and {@damage 1d8} thunder damage."],
		}, 1, 1, null, null, null, {resolveAllRolls: true});
		expect(other).toMatchObject({max: 5, current: 4});
		expect(page._getActivatableAbilityForFeature(feature).resource.id).toBe(pool.id);
		for (let left = max; left > 0; left--) {
			await page._combat._useCombatAction(feature);
			expect(pool.current).toBe(left);
			expect(roll().damageRolls.map(row => [row.damageType, row.total])).toEqual([["fire", 1], ["lightning", 16], ["thunder", 1]]);
			expect(roll().total).toBe(4);
			expect([pool.current, grant.uses.current, other.current]).toEqual([left - 1, left - 1, 4]);
		}
		expect(page._canUseFeature(feature)).toBe(false);
		const {rows} = state.getRestRecovery("short");
		expect(rows.find(row => row.id === pool.id).next).toBe(restored);
		expect(rows.find(row => row.id === other.id).next).toBe(4);
		const {CharacterSheetRest} = await import("../../../js/charactersheet/charactersheet-rest.js");
		const rest = Object.assign(Object.create(CharacterSheetRest.prototype), {_state: state, _page: page});
		rest._restoreResources("short");
		expect([pool.current, grant.uses.current, other.current]).toEqual([restored, restored, 4]);
		rest._restoreResources("long");
		expect([pool.current, grant.uses.current, other.current]).toEqual([max, max, 5]);
	});

	test.each(["resource", "grant"])("an armed use cannot move to a replacement %s on reload", async changed => {
		const {state, feature, pool} = addTempest();
		await page._combat._useCombatAction(feature);
		const data = state.toJson();
		const payment = data.resources.find(row => row.id === pool.id);
		if (changed === "resource") payment.id = "replacement";
		else {
			data.features.find(row => row.id === payment.featureId).id = "new-owner";
			payment.featureId = "new-owner";
		}
		state.loadFromJson(data);
		const {CharacterSheetSpells} = await import("../../../js/charactersheet/charactersheet-spells.js");
		const spells = Object.assign(Object.create(CharacterSheetSpells.prototype), {_state: state, _page: {rollDice: () => 1}});
		expect(spells._rollSpellDamage({damageInflict: ["thunder"], entries: ["{@damage 2d8} thunder damage."]}, 1, 1))
			.toMatchObject({total: 2, maximized: false});
		expect(state.getResource(payment.id).current).toBe(1);
	});

	test("legacy intent waits on an exhausted pool and never guesses between duplicate links", async () => {
		const {state, feature, pool} = addTempest();
		await page._combat._useCombatAction(feature);
		const data = state.toJson();
		delete data.pendingDamageMaximization.resourceId;
		delete data.pendingDamageMaximization.resourceFeatureId;
		state.loadFromJson(data);
		state.setResourceCurrent(pool.id, 0);
		expect(state.consumePendingDamageMaximization("lightning")).toBe(false);
		state.setResourceCurrent(pool.id, 1);
		expect(state.canApplyPendingDamageMaximization("lightning")).toBe(true);
		state.addResource({...pool, id: "duplicate"});
		expect(state.consumePendingDamageMaximization("lightning")).toBe(false);
		expect(state.getResource(pool.id).current).toBe(1);
		expect(state.getResource("duplicate").current).toBe(1);
	});

	test("weapon damage publishes a single maximized roll and saves the debit and cleared intent together", async () => {
		const {state, feature, pool} = addTempest();
		state.addAttack({id: "storm", name: "Storm", damage: "2d8", damageType: "lightning", abilityMod: "str", isMelee: true});
		page.showDiceResult = jest.fn();
		page.pAnimateDamageDice = jest.fn();
		page.rollDice = () => 1;
		await page._combat._useCombatAction(feature);
		expect(savedState().getPendingDamageMaximization()).toBeTruthy();
		await page._combat._rollDamage("storm");
		await page._pWithCharacterStorageLock(async () => {});
		expect(page.showDiceResult).toHaveBeenCalledWith(expect.objectContaining({roll: 16, subtitle: expect.stringContaining("maximized")}));
		expect(pool.current).toBe(0);
		expect(current("charsheet-resources", pool.id)).toBe(0);
		expect(current("charsheet-combat-resources", pool.id)).toBe(0);
		expect(roots["charsheet-combat-actions"].querySelector(".charsheet__combat-action-use").disabled).toBe(true);
		const saved = savedState();
		expect(saved.getPendingDamageMaximization()).toBeNull();
		expect(saved.getResource(pool.id).current).toBe(0);
		expect(StorageUtil.pSet).toHaveBeenCalledTimes(2);
	});

	test("a feature and its favourite use their mirrored ID, never a namesake, and refresh every control without clearing a pending attack", async () => {
		const state = page._state;
		state.addClass({name: "Fighter", source: "XPHB", level: 5});
		for (const name of ["Passive A", "Passive B"]) state.addFeature({name, source: "TST", featureType: "Class", className: "Fighter", description: "You can read old maps."});
		const other = state.addResource({name: "Shared Flash", sourceDecisionKey: "other", max: 5});
		state.addFeature({name: "Shared Flash", source: "TST", featureType: "Class", className: "Fighter", sourceDecisionKey: "test", uses: {max: 1, recharge: "short"}, description: "As an action, send a flash."});
		const feature = state.getFeature("Shared Flash");
		const pool = state.getResources().find(it => it.featureId === feature.id);
		const rider = page._combat._pendingSpellRider = {attackId: "armed"};
		roots["charsheet-class-features"] = new Element();
		page._renderCharacter = jest.fn();
		const featureButton = () => roots["charsheet-class-features"].querySelector(".charsheet__feature-use");
		const combatButton = () => roots["charsheet-combat-actions"].querySelector(".charsheet__combat-action-use");
		render();
		const activations = jest.spyOn(state, "getActivatableFeatures");
		page._features._renderClassFeatures();
		expect(activations).toHaveBeenCalledTimes(1);
		activations.mockClear();
		const actions = page._combat.getCombatActionEconomy().action.map(it => it.name);
		expect(actions).toContain("Shared Flash");
		expect(actions).not.toContain("Passive A");
		expect(activations).toHaveBeenCalledTimes(1);
		expect(featureButton().disabled).toBe(false);
		await click(page._buildFavouriteActionButton({type: "feature"}, feature));
		expect([other.current, pool.current, feature.uses.current]).toEqual([5, 0, 0]);
		expect(current("charsheet-resources", pool.id)).toBe(0);
		expect(current("charsheet-combat-resources", pool.id)).toBe(0);
		expect(combatButton().disabled).toBe(true);
		expect(featureButton().disabled).toBe(true);
		page._features._renderClassFeatures();
		expect(featureButton().disabled).toBe(true);
		await click(resourceRow("charsheet-combat-resources", pool.id).querySelector(".charsheet__resource-pip"));
		expect(featureButton().disabled).toBe(false);
		expect(combatButton().disabled).toBe(false);
		await click(combatButton());
		expect([other.current, pool.current, feature.uses.current]).toEqual([5, 0, 0]);
		expect(savedState().getFeature("Shared Flash").uses.current).toBe(0);
		expect(page._combat._pendingSpellRider).toBe(rider);
		expect(page._renderCharacter).not.toHaveBeenCalled();
		expect(StorageUtil.pSet).toHaveBeenCalledTimes(3);
	});

	test("Inspiring Leader and its featId counter share exhaustion, correction and saved uses; Apply to Self stays on its owner", async () => {
		const state = page._state;
		state.addClass({name: "Fighter", source: "PHB", level: 5});
		state.addFeat({name: "Inspiring Leader", source: "PHB", description: "Inspire your allies."});
		const [feat] = state.getFeats();
		const pool = state.getResources().find(it => it.featId === feat.id);
		const other = state.addResource({name: feat.name, max: 4, sourceDecisionKey: "other"});
		state._data.resources.reverse();
		roots["charsheet-feats"] = new Element();
		const button = () => roots["charsheet-feats"].querySelector(".charsheet__feat-activate");
		const toast = jest.spyOn(JqueryUtil, "doToast");
		render();
		page._features._renderFeats();
		await click(button());
		expect([other.current, pool.current, feat.uses.current]).toEqual([4, 0, 0]);
		expect(button().disabled).toBe(true);
		expect(current("charsheet-combat-resources", pool.id)).toBe(0);
		const apply = toast.mock.calls.find(([{content}]) => content instanceof Element)[0].content.querySelector(".btn-apply-to-self");
		await click(resourceRow("charsheet-resources-list", pool.id).querySelector(".charsheet__resource-restore-btn"));
		expect(button().disabled).toBe(false);
		expect(savedState().getFeats()[0].uses.current).toBe(1);
		await click(resourceRow("charsheet-resources", pool.id).querySelector(".charsheet__resource-use-btn"));
		expect(button().disabled).toBe(true);
		expect(savedState().getFeats()[0].uses.current).toBe(0);
		page._characterLoadGeneration = 1;
		await click(apply);
		expect(state.getTempHp()).toBe(0);
		expect(StorageUtil.pSet).toHaveBeenCalledTimes(3);
	});

	test("custom linked cost 2 updates the real card, favourite, Combat and exact owner; 1 left cannot pay", async () => {
		const state = page._state;
		const other = state.addResource({name: "Fuel", max: 5, sourceDecisionKey: "other"});
		const pool = state.addResource({name: "Fuel", max: 3, sourceDecisionKey: "mine"});
		const id = state.addCustomAbility({name: "Flare", mode: "limited", resourceSource: {type: "linked", resourceId: pool.id, cost: 2}});
		const ability = state.getCustomAbility(id);
		let card;
		page._customAbilities = Object.assign(Object.create(CustomAbilities.prototype), {
			_sheet: page,
			render () { card = this._buildAbilityCard(ability, {icon: "!", color: "black"}); },
		});
		page._customAbilities.render();
		render();
		const favorite = () => page._buildFavouriteActionButton({type: "customAbility"}, ability);
		const toast = jest.spyOn(JqueryUtil, "doToast");
		await click(card.querySelector(".custom-abilities__use-btn"));
		expect([other.current, pool.current]).toEqual([5, 1]);
		expect(card.querySelector(".custom-abilities__use-btn").disabled).toBe(true);
		expect(favorite().disabled).toBe(true);
		expect(resourceRow("charsheet-combat-actions", id, "ability-id").querySelector(".charsheet__combat-action-use").disabled).toBe(true);
		expect(toast).toHaveBeenCalledWith(expect.objectContaining({content: expect.stringMatching(/Flare.*Fuel 3 → 1.*Saved/)}));
		await click(resourceRow("charsheet-resources", pool.id).querySelector(".charsheet__resource-restore-btn"));
		await click(favorite());
		expect(savedState().getCustomAbilityUsesDisplay(id).current).toBe(0);
		expect(StorageUtil.pSet).toHaveBeenCalledTimes(3);
	});

	test("a resource favourite spends its ID once, reports failed persistence, and saving again does not charge twice", async () => {
		const state = page._state;
		const other = state.addResource({name: "Dice", max: 4, sourceDecisionKey: "other"});
		const pool = state.addResource({name: "Dice", max: 2, sourceDecisionKey: "mine"});
		const toast = jest.spyOn(JqueryUtil, "doToast");
		page._reportCharacterStorageError = jest.fn();
		StorageUtil.pSet.mockRejectedValueOnce(new Error("offline"));
		render();
		await click(page._buildFavouriteActionButton({type: "resource"}, pool));
		expect([other.current, pool.current]).toEqual([4, 1]);
		expect(roster).toHaveLength(0);
		expect(page._readActiveCharacterMirror(page._currentCharacterId).resources.find(it => it.id === pool.id).current).toBe(1);
		expect(toast).toHaveBeenCalledWith(expect.objectContaining({type: "warning", content: expect.stringMatching(/Dice 2 → 1.*not saved/i)}));
		await page._saveCurrentCharacter();
		expect(savedState().getResources().find(it => it.id === pool.id).current).toBe(1);
		expect(page._readActiveCharacterMirror(page._currentCharacterId)).toBeFalsy();
	});

	test("a failed summon display still saves the paid spell and warns not to repeat it", async () => {
		const {state, feature, pool} = addResourceSpell();
		jest.spyOn(InputUiUtil, "pGetUserEnum").mockImplementation(async ({values}) => values[0]);
		const toast = jest.spyOn(JqueryUtil, "doToast");
		const error = new Error("summon display failed");
		const report = jest.spyOn(console, "error").mockImplementation(() => {});
		page._renderCompanions.mockImplementation(() => { throw error; });
		await page._combat._useCombatAction(feature);
		expect(report).toHaveBeenCalledWith(expect.stringMatching(/follow-up failed/), error);
		expect(toast).toHaveBeenCalledWith(expect.objectContaining({type: "warning", content: expect.stringMatching(/Sorcery Points 6 → 3.*Saved.*Follow-up failed/)}));
		expect([pool.current, state.getCompanions().length]).toEqual([3, 1]);
		expect(savedState().getActiveResourceCastSpells()).toMatchObject([{spell: "Summon Beast", concentration: true}]);
		expect(StorageUtil.pSet).toHaveBeenCalledTimes(1);
	});

	test.each([
		["cancel", 1], ["cancel", 2], ["reload", 1], ["reload", 2],
		["pool swap", 1], ["balance", 2], ["cost", 2], ["concentration", 2], ["grant removed", 2],
	])("resource spell: %s at choice %i leaves payment, action and summon untouched", async (change, stopAt) => {
		const {state, feature, pool} = addResourceSpell();
		const originalOffers = state.getResourceCastableSpells.bind(state);
		const pick = jest.spyOn(InputUiUtil, "pGetUserEnum").mockImplementation(async ({values}) => {
			if (pick.mock.calls.length === stopAt) {
				if (change === "cancel") return null;
				if (change === "reload") page._characterLoadGeneration = 1;
				if (change === "pool swap") pool.id = "replacement";
				if (change === "balance") state.setResourceCurrent(pool.id, 5);
				if (change === "cost") jest.spyOn(state, "getResourceCastableSpells").mockImplementation(() => originalOffers().map(o => ({...o, cost: 2})));
				if (change === "concentration") state.setConcentration({name: "Bless", level: 1});
				if (change === "grant removed") state.removeFeature(feature.id);
			}
			return values[0];
		});
		await page._combat._useCombatAction(feature);
		expect(pick).toHaveBeenCalledTimes(stopAt);
		expect(pool.current).toBe(change === "balance" ? 5 : 6);
		expect(state.getConcentrations().map(it => it.name)).toEqual(change === "concentration" ? ["Bless"] : []);
		expect(state.getActiveResourceCastSpells()).toEqual([]);
		expect(state.getCompanions()).toHaveLength(0);
		expect(state.isBonusActionAvailable()).toBe(true);
		expect(StorageUtil.pSet).not.toHaveBeenCalled();
	});

	test("one Combat resource spell pays once for the chosen form and saves the Bonus Action with it", async () => {
		const {state, feature, pool} = addResourceSpell();
		const pick = jest.spyOn(InputUiUtil, "pGetUserEnum").mockImplementation(async ({values}) => values[1]);
		const toast = jest.spyOn(JqueryUtil, "doToast");
		await Promise.all([page._combat._useCombatAction(feature), page._combat._useCombatAction(feature)]);
		await page._pWithCharacterStorageLock(async () => {});
		expect(pick).toHaveBeenCalledTimes(2);
		expect(pool.current).toBe(3);
		expect(state.isBonusActionAvailable()).toBe(false);
		expect(StorageUtil.pSet).toHaveBeenCalledTimes(1);
		const restored = savedState();
		expect(restored.getResource("Sorcery Points").current).toBe(3);
		expect(restored.getActiveResourceCastSpells()).toMatchObject([{spell: "Summon Beast", concentration: false}]);
		expect(restored.getCompanions().map(it => it.name)).toEqual([pick.mock.calls[1][0].values[1]]);
		expect(toast).toHaveBeenCalledWith(expect.objectContaining({content: expect.stringMatching(/Summon Beast.*Sorcery Points 6 → 3.*Saved/)}));
	});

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
		expect(button.disabled).toBe(false);
		render();
		const result = await page._combat._useMethod(button.dataset.methodId);
		expect(result).toMatchObject({ok: true, cost: 2});
		expect(current("charsheet-resources", "stamina")).toBe(0);
		expect(current("charsheet-resources-list", "stamina")).toBe(0);
		expect(Number(roots["charsheet-stamina-current"].textContent)).toBe(0);
		expect(savedState().getStaminaCurrent()).toBe(0);
		expect(StorageUtil.pSet).toHaveBeenCalledTimes(1);
		expect(button.disabled).toBe(true);
		await click(resourceRow("charsheet-resources-list", "stamina").querySelector(".charsheet__stamina-restore-btn"));
		expect(button.disabled).toBe(true);
		await click(resourceRow("charsheet-resources", "stamina").querySelector(".charsheet__stamina-restore-btn"));
		expect(button.disabled).toBe(false);
		expect(savedState().getStaminaCurrent()).toBe(2);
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
