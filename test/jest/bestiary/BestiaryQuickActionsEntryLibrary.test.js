/** @jest-environment jsdom */
import fs from "node:fs";
import {TextEncoder, TextDecoder} from "node:util";
import {jest} from "@jest/globals";

globalThis.TextEncoder = TextEncoder;
globalThis.TextDecoder = TextDecoder;
globalThis.structuredClone = value => JSON.parse(JSON.stringify(value));
window.matchMedia = () => ({matches: false, addEventListener () {}, removeEventListener () {}});
globalThis.CSS = {supports: () => false};
await import("../../../js/parser.js");
await import("../../../js/utils.js");
await import("../../../js/utils-ui.js");
await import("../../../js/utils-config.js");
await import("../../../js/render.js");
await import("../../../js/render-dice.js");
await import("../../../js/utils-dataloader.js");
const {BestiaryQuickActionsUi: Ui} = await import("../../../js/bestiary/bestiary-quick-actions-ui.js");
const {BestiaryQuickActionsRegistry} = await import("../../../js/bestiary/bestiary-quick-actions-engine.js");
const {pLoadCreatureEntryLibrary, getCreatureEntryMatches} = await import("../../../js/bestiary/bestiary-entry-library.js");
const {EncounterWorkspaceState, EncounterWorkspaceStore, getEncounterEffectiveMonster} = await import("../../../js/encounterworkspace/encounterworkspace-state.js");
const {createEncounterEngine} = await import("../../../js/encounterworkspace/encounterworkspace-engine.js");
const {EncounterWorkspaceQuickActionsAdapter} = await import("../../../js/encounterworkspace/encounterworkspace-quick-actions.js");
const book = file => JSON.parse(fs.readFileSync(`data/bestiary/${file}`, "utf8"));
const mm = book("bestiary-mm.json");
const xmm = book("bestiary-xmm.json");
const base = () => structuredClone(mm.monster.find(it => it.name === "Goblin"));
const donor = prop => [...mm.monster, ...xmm.monster].find(it => it[prop]?.some(entry => entry.name && Array.isArray(entry.entries)));
const installed = [
	{name: "Library Test Creature",
		source: "TST",
		action: [{name: "Nested Action",
			source: "MM",
			entries: [
				{type: "list", items: ["{@hit 5} {@damage 2d6} {@dc 13}", {type: "item", name: "Follow-up", entries: ["Second paragraph"]}]},
				{type: "table", colLabels: ["Result", "Effect"], rows: [[{type: "cell", roll: {exact: 1}}, "One"], [{type: "cell", roll: {min: 2, max: 3}}, "More"]]},
			],
			data: {kept: true}}]},
	{name: "Second Library Creature", source: "TST", action: [{name: "Nested Action", entries: ["A different same-name action."]}]},
];
const initialExclusions = ExcludeUtil.isInitialised;
let mount;
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const button = (root, text) => [...root.querySelectorAll("button")].find(it => it.textContent === text);
const input = (root, label) => [...root.querySelectorAll("input,textarea")].find(it => it.dataset.label === label || it.closest("label")?.querySelector(".bqa__field-label")?.textContent === label);
const edit = (node, value) => { node.value = value; node.dispatchEvent(new Event("input", {bubbles: true})); };
const sourceApi = monsters => ({
	pGetBrewProcessed: jest.fn(async () => ({monster: structuredClone(monsters)})),
	pGetBrew: jest.fn(async () => [{body: {monster: structuredClone(monsters)}}]),
	hasSourceJson: source => monsters.some(it => it.source === source),
	sourceJsonToFull: source => source === "TST" ? "Test Source" : source,
	sourceJsonToAbv: source => source,
});

beforeEach(() => {
	document.body.replaceChildren();
	mount = document.createElement("main");
	document.body.append(mount);
	DataUtil.monster._P_INDEX = null;
	DataUtil._merging = {};
	DataUtil._merged = {};
	jest.spyOn(DataUtil, "_pLoad").mockImplementation(async ({url}) => {
		if (url.endsWith("index.json")) return {MM: "bestiary-mm.json", XMM: "bestiary-xmm.json"};
		if (url.endsWith("bestiary-mm.json")) return structuredClone(mm);
		if (url.endsWith("bestiary-xmm.json")) return structuredClone(xmm);
		if (url.endsWith("template.json")) return book("template.json");
		if (url.endsWith("legendarygroups.json")) return book("legendarygroups.json");
		throw new Error(`Unexpected catalog I/O: ${url}`);
	});
	globalThis.BrewUtil2 = sourceApi(installed);
	globalThis.PrereleaseUtil = sourceApi([]);
	ExcludeUtil.isInitialised = true;
	jest.spyOn(ExcludeUtil, "isExcluded").mockReturnValue(false);
	jest.spyOn(JqueryUtil, "doToast").mockImplementation(() => {});
});
afterEach(() => { jest.restoreAllMocks(); DataUtil.monster._P_INDEX = null; ExcludeUtil.isInitialised = initialExclusions; });

async function openLibrary (prop, {registry = new BestiaryQuickActionsRegistry(), monster = base()} = {}) {
	await Ui._pRenderQuickEdit({content: mount, monster, registry});
	button(mount, `Add ${prop === "bonus" ? "bonus actions" : prop === "trait" ? "traits" : `${prop}s`} from library`).click();
	await tick();
	const panel = mount.querySelector("[aria-label=\"Creature entry library\"]");
	expect(panel).not.toBeNull();
	return {panel, registry, monster};
}

async function select (panel, query, creature = null) {
	edit(input(panel, "Search creature entries"), query);
	const row = [...panel.querySelectorAll(".bqa__row")].find(it => !creature || it.textContent.includes(creature));
	expect(row).toBeDefined();
	button(row, "Preview entry").click();
	expect(panel.querySelector(".bqa__error").textContent).toBe("");
	expect(panel.querySelector(".bqa__render-preview").textContent).not.toBe("");
}

async function chooseLairGroup () {
	const picker = mount.querySelector("[data-bqa-group-picker]");
	picker.open = true;
	picker.dispatchEvent(new Event("toggle"));
	await tick();
	const search = mount.querySelector("[aria-label=\"Search legendary groups\"]");
	edit(search, "red dragon");
	const row = mount.querySelector("[data-bqa-group=\"red dragon|mm\"]");
	expect(row).not.toBeNull();
	button(row, "Choose").click();
	await tick();
}

test.each([false, true])("library and legendary-group drafts save together through the real engine (retry=%s)", async retry => {
	const monster = base();
	const state = await EncounterWorkspaceState.pFromSavedList({
		exportedSublist: {name: "Combined editor", items: [{h: "goblin_mm", c: 1}]},
		pResolveItem: async () => ({entity: monster}),
		fnUid: () => "one",
	});
	const values = new Map();
	const storage = {
		pSetForPage: jest.fn(async (key, value) => values.set(key, structuredClone(value))),
		pGetForPage: async key => values.has(key) ? structuredClone(values.get(key)) : null,
	};
	const store = new EncounterWorkspaceStore({storage});
	const engine = createEncounterEngine({state, pSave: next => store.pSave(next)});
	const adapter = new EncounterWorkspaceQuickActionsAdapter({
		id: "one",
		getState: engine.getState,
		pCommit: result => engine.pCommit("Combined statblock", () => result.state),
	});
	const {panel} = await openLibrary("action", {registry: adapter, monster});
	await select(panel, "Nested Action", "Library Test Creature");
	button(panel, "Add to actions draft").click();
	await chooseLairGroup();
	button(mount, "Advanced JSON").click();
	button(mount, "Guided").click();
	expect(mount.textContent).toContain("Will use Red Dragon");

	if (retry) {
		storage.pSetForPage.mockRejectedValueOnce(new Error("disk unavailable"));
		button(mount, "Apply Quick Edit").click();
		await tick();
		expect(engine.getState().instances[0].statblockOperations).toEqual([]);
		expect(engine.canUndo()).toBe(false);
		expect(mount.textContent).toContain("disk unavailable");
		expect(mount.textContent).toContain("Will use Red Dragon");
		expect([...mount.querySelectorAll("[data-entry-section=\"action\"] summary")].filter(it => it.textContent === "Nested Action")).toHaveLength(1);
	}

	button(mount, "Apply Quick Edit").click();
	await tick();
	const committed = engine.getState().instances[0];
	const current = getEncounterEffectiveMonster(committed);
	expect(storage.pSetForPage).toHaveBeenCalledTimes(retry ? 2 : 1);
	expect(committed.statblockOperations.map(it => it.type)).toEqual(["patch", "setLegendaryGroup"]);
	expect(current.action).toEqual([...monster.action, installed[0].action[0]]);
	expect(current.legendaryGroup).toMatchObject({name: "Red Dragon", source: "MM", regionalEffects: expect.any(Array)});
	expect(committed.hp).toEqual(state.instances[0].hp);
	expect(committed.monster).toEqual(monster);
	expect(getEncounterEffectiveMonster((await store.pLoad()).instances[0])).toEqual(current);
	await engine.pUndo();
	expect(getEncounterEffectiveMonster(engine.getState().instances[0])).toEqual(monster);
	await engine.pRedo();
	expect(getEncounterEffectiveMonster(engine.getState().instances[0])).toEqual(current);
});

test("the real catalog producer includes all four families, sources and pages without same-name merging", async () => {
	const catalog = await pLoadCreatureEntryLibrary();
	expect(new Set(catalog.entries.map(it => it.prop))).toEqual(new Set(["action", "bonus", "reaction", "trait"]));
	const matches = getCreatureEntryMatches({entries: catalog.entries, query: "Nested Action"});
	expect(matches.total).toBe(2);
	expect(matches.rows.map(it => it.creature)).toEqual(["Library Test Creature", "Second Library Creature"]);
	expect(getCreatureEntryMatches({entries: catalog.entries, prop: "action", page: 1}).rows).toHaveLength(50);
	const nested = matches.rows[0];
	nested.entry.entries[0].items.push("Local edit");
	expect(installed[0].action[0].entries[0].items).toHaveLength(2);
});

test("the catalog respects initialized exclusions across loadspaces and exposes malformed donor entries", async () => {
	ExcludeUtil.isExcluded.mockImplementation((hash, prop, source) => source === "TST");
	let catalog = await pLoadCreatureEntryLibrary();
	expect(catalog.entries.some(it => it.source === "TST")).toBe(false);
	expect(catalog.entries.some(it => it.source === "MM")).toBe(true);
	ExcludeUtil.isExcluded.mockReturnValue(false);
	BrewUtil2.pGetBrewProcessed.mockResolvedValueOnce({monster: [{name: "Bad Donor", source: "TST", action: [{name: "Malformed", entries: [{type: "entry", entries: ["Wrong type"]}]}]}]});
	catalog = await pLoadCreatureEntryLibrary();
	expect(catalog.warnings).toContain("Bad Donor (TST), Malformed: Unsupported entry type \"entry\".");
	expect(catalog.entries.some(it => it.entry.name === "Malformed")).toBe(false);
});

test("unexpectedly empty installed creature processing is an explicit load failure, not site-only success", async () => {
	BrewUtil2.pGetBrewProcessed.mockResolvedValueOnce({});
	await expect(pLoadCreatureEntryLibrary()).rejects.toThrow("contains installed creatures, but they could not be processed");
});

test("cached site-list DOM and cyclic temporary fields are not copied into source snapshots or mutated", async () => {
	const load = DataUtil._pLoad.getMockImplementation();
	let cached;
	DataUtil._pLoad.mockImplementation(async args => {
		const data = await load(args);
		if (args.url.endsWith("bestiary-mm.json")) {
			cached = data.monster[0];
			cached._listElement = document.createElement("div");
			cached._self = cached;
		}
		return data;
	});
	const catalog = await pLoadCreatureEntryLibrary();
	expect(catalog.entries.some(it => it.creature === cached.name)).toBe(true);
	expect(cached._listElement).toBeInstanceOf(HTMLElement);
	expect(cached._self).toBe(cached);
});

test.each(["action", "bonus", "reaction", "trait"])("selecting an actual %s donor saves one patch and removal restores the base", async prop => {
	const {panel, registry, monster} = await openLibrary(prop);
	const original = structuredClone(monster);
	const source = donor(prop);
	const entry = source[prop].find(it => it.name && Array.isArray(it.entries));
	await select(panel, entry.name, source.name);
	button(panel, `Add to ${prop === "bonus" ? "bonus actions" : prop === "trait" ? "traits" : `${prop}s`} draft`).click();
	if (button(panel, "Add separate copy")) button(panel, "Add separate copy").click();
	button(mount, "Apply Quick Edit").click();
	await tick();
	const operations = registry.getOperations({monster});
	expect(operations).toHaveLength(1);
	expect(registry.getOverride({monster})[prop]).toContainEqual(entry);
	expect(monster).toEqual(original);
	registry.removeOperation({monster, operationId: operations[0].id});
	expect(registry.getOverride({monster})).toEqual(original);
});

test("nested tagged selection, same-name cancellation and explicit separate copy preserve drafts and sources", async () => {
	const monster = base();
	monster.action.push({entries: ["Original unnamed action."]});
	const {panel, registry} = await openLibrary("action", {monster});
	edit(input(mount, "Strength"), "17");
	await select(panel, "Nested Action", "Library Test Creature");
	expect(panel.querySelector(".bqa__render-preview").innerHTML).toMatch(/rd__|ve-rd__/);
	button(panel, "Add to actions draft").click();
	const first = mount.querySelector("[data-entry-section=\"action\"]");
	edit(input(first, "Actions entry name"), "Existing edited action");
	button(first, "Add actions from library").click();
	await tick();
	const secondPanel = mount.querySelector("[aria-label=\"Creature entry library\"]");
	await select(secondPanel, "Nested Action", "Library Test Creature");
	button(secondPanel, "Add to actions draft").click();
	expect(secondPanel.textContent).toContain("already contains");
	button(secondPanel, "Cancel library").click();
	expect(input(mount, "Strength").value).toBe("17");
	expect([...mount.querySelectorAll("[data-entry-section=\"action\"] summary")].filter(it => it.textContent === "Nested Action")).toHaveLength(1);
	button(mount, "Add actions from library").click();
	await tick();
	const thirdPanel = mount.querySelector("[aria-label=\"Creature entry library\"]");
	await select(thirdPanel, "Nested Action", "Library Test Creature");
	button(thirdPanel, "Add to actions draft").click();
	button(thirdPanel, "Add separate copy").click();
	button(mount, "Apply Quick Edit").click();
	await tick();
	const current = registry.getOverride({monster});
	expect(current.str).toBe(17);
	expect(current.action.filter(it => it.name === "Nested Action")).toEqual([installed[0].action[0], installed[0].action[0]]);
	expect(current.action).toContainEqual({entries: ["Original unnamed action."]});
	expect(installed[0].action[0].entries[0].items).toHaveLength(2);
});

test("without a selection, all four ordinary sections and complex metadata survive a core-only save and mode roundtrip", async () => {
	const monster = base();
	monster.trait.push({entries: ["Exact unnamed source paragraph."]});
	Object.assign(monster, {
		bonus: [{name: "Existing Bonus", entries: ["  Exact\nspacing.  "], data: {kept: true}}],
		reaction: [{name: "Existing Reaction", entries: ["A reaction."]}],
		legendary: [{name: "Existing Legendary", entries: ["An action."], cost: 2}],
		legendaryActions: 4,
		legendaryActionsLair: 5,
		legendaryHeader: ["Exact header."],
		mythic: [{name: "Existing Mythic", entries: ["A mythic action."]}],
		mythicHeader: ["Exact mythic header."],
	});
	const registry = new BestiaryQuickActionsRegistry();
	await Ui._pRenderQuickEdit({content: mount, monster, registry});
	button(mount, "Add actions from library").click();
	await tick();
	button(mount, "Cancel library").click();
	button(mount, "Advanced JSON").click();
	button(mount, "Guided").click();
	edit(input(mount, "Strength"), "19");
	button(mount, "Apply Quick Edit").click();
	await tick();
	expect(mount.querySelector("[data-bqa-apply-error]").textContent).toBe("");
	const current = registry.getOverride({monster});
	expect(current).toEqual({...monster, str: 19});
});

test("the draft bar tracks unsaved edits, discards to the saved values and guards leaving until Apply", async () => {
	const monster = base();
	const registry = new BestiaryQuickActionsRegistry();
	const draftGuard = {};
	await Ui._pRenderQuickEdit({content: mount, monster, registry, draftGuard});
	const bar = mount.querySelector("[data-bqa-draft-bar]");
	expect(bar.dataset.dirty).toBe("false");
	expect(button(mount, "Discard changes").disabled).toBe(true);
	edit(input(mount, "Strength"), "21");
	expect(bar.dataset.dirty).toBe("true");
	expect(bar.textContent).toContain("Unsaved changes");
	expect(draftGuard.isDirty()).toBe(true);
	const proceed = jest.fn();
	draftGuard.requestLeave({label: "Discard and close", proceed});
	expect(draftGuard.isConfirming()).toBe(true);
	button(mount, "Keep editing").click();
	expect(proceed).not.toHaveBeenCalled();
	expect(input(mount, "Strength").value).toBe("21");
	button(mount, "Discard changes").click();
	await tick();
	expect(input(mount, "Strength").value).toBe(String(monster.str));
	expect(mount.querySelector("[data-bqa-draft-bar]").dataset.dirty).toBe("false");
	expect(draftGuard.isDirty()).toBe(false);
	const traits = mount.querySelector("[data-entry-section=\"trait\"]");
	expect([...traits.querySelectorAll("details")].every(it => !it.open)).toBe(true);
	button(traits, "Add new trait").click();
	expect(draftGuard.isDirty()).toBe(true);
	expect([...mount.querySelectorAll("[data-entry-section=\"trait\"] details")].at(-1).open).toBe(true);
	draftGuard.requestLeave({label: "Discard and close", proceed});
	button(mount, "Discard and close").click();
	expect(proceed).toHaveBeenCalledTimes(1);
	button(mount, "Apply Quick Edit").click();
	await tick();
	expect(registry.getOverride({monster}).trait.at(-1).name).toBe("New Entry");
	expect(draftGuard.isDirty()).toBe(false);
});

test("invalid body JSON survives both mode-switch and Apply attempts without publishing any operation", async () => {
	const {panel, registry, monster} = await openLibrary("action");
	await select(panel, "Nested Action", "Library Test Creature");
	button(panel, "Add to actions draft").click();
	const raw = input(mount, "Actions entry body JSON");
	edit(raw, "{broken");
	button(mount, "Advanced JSON").click();
	expect(raw.value).toBe("{broken");
	button(mount, "Apply Quick Edit").click();
	await tick();
	expect(registry.getOperations({monster})).toHaveLength(0);
	expect(mount.textContent).toMatch(/invalid JSON/i);
});

test("actual picker Apply persists through the Encounter adapter/store and replays without catalog access", async () => {
	let saved;
	const monster = base();
	let state = EncounterWorkspaceState.validate({
		version: 6,
		sourceList: {name: "Entry Library", saveId: ""},
		instances: [{id: "one", hash: "goblin_mm", monster, hp: {current: 7, max: 7, temp: 0}, initiative: null, conditions: [], areaNotes: [], modifiers: [], statblockOperations: []}],
		selectedIds: ["one"],
		omissions: [],
		groups: [],
		ungroupedIds: [],
		turn: {round: 0, activeId: null},
	});
	const store = new EncounterWorkspaceStore({storage: {pGetForPage: async () => structuredClone(saved), pSetForPage: async (key, value) => { saved = structuredClone(value); }}});
	const registry = new EncounterWorkspaceQuickActionsAdapter({id: "one", getState: () => state, pCommit: async result => { state = await store.pSave(result.state); }});
	const {panel} = await openLibrary("action", {registry, monster});
	await select(panel, "Nested Action", "Library Test Creature");
	button(panel, "Add to actions draft").click();
	button(mount, "Apply Quick Edit").click();
	await tick();
	expect(saved.instances[0].statblockOperations).toHaveLength(1);
	state = await store.pLoad();
	expect(registry.getOverride().action).toContainEqual(installed[0].action[0]);
	await registry.removeOperation({operationId: registry.getOperations()[0].id});
	expect(registry.getOverride().action).toEqual(monster.action);
});

test.each(["history", "size", "storage"])("an actual imported draft survives an Encounter %s failure without publishing a partial patch", async failure => {
	const monster = base();
	const initialOperations = failure === "history" ? Array.from({length: 100}, (_, index) => ({id: `prior-${index}`, type: "patch", patch: {set: {dex: 14}, remove: []}})) : [];
	let state = EncounterWorkspaceState.validate({
		version: 6,
		sourceList: {name: "Entry Library", saveId: ""},
		instances: [{id: "one", hash: "goblin_mm", monster, hp: {current: 7, max: 7, temp: 0}, initiative: null, conditions: [], areaNotes: [], modifiers: [], statblockOperations: initialOperations}],
		selectedIds: ["one"],
		omissions: [],
		groups: [],
		ungroupedIds: [],
		turn: {round: 0, activeId: null},
	});
	const before = structuredClone(state);
	const store = new EncounterWorkspaceStore({storage: {pSetForPage: async () => { throw new Error("write failed"); }}});
	const registry = new EncounterWorkspaceQuickActionsAdapter({id: "one", getState: () => state, pCommit: async result => { state = await store.pSave(result.state); }});
	const {panel} = await openLibrary("action", {registry, monster});
	await select(panel, "Nested Action", "Library Test Creature");
	button(panel, "Add to actions draft").click();
	const raw = input(mount, "Actions entry body JSON");
	if (failure === "size") edit(raw, JSON.stringify(["x".repeat(200001)]));
	button(mount, "Apply Quick Edit").click();
	await tick();
	expect(state).toEqual(before);
	expect(raw.isConnected).toBe(true);
	expect(raw.value).toContain(failure === "size" ? "x".repeat(200001) : "Follow-up");
	expect(mount.querySelector("[data-bqa-apply-error]").textContent).toMatch(failure === "history" ? /invalid statblock history/ : failure === "size" ? /invalid statblock operation/ : /write failed/);
});

test("failed load and detached late-load resolution never mutate the parent draft", async () => {
	BrewUtil2.pGetBrewProcessed.mockRejectedValueOnce(new Error("source unavailable"));
	const {panel, registry, monster} = await openLibrary("action");
	expect(panel.textContent).toContain("source unavailable");
	button(panel, "Retry library load").click();
	await tick();
	expect(mount.querySelector("[aria-label=\"Creature entry library\"]").textContent).toContain("matching entries");
	button(mount, "Cancel library").click();
	let resolve;
	BrewUtil2.pGetBrewProcessed.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
	button(mount, "Add actions from library").click();
	await tick();
	const loading = mount.querySelector("[aria-label=\"Creature entry library\"]");
	button(loading, "Cancel library").click();
	resolve({monster: installed});
	await tick();
	expect(mount.querySelector("[aria-label=\"Creature entry library\"]")).toBeNull();
	expect(registry.getOperations({monster})).toHaveLength(0);
});

const byLabel = (root, selector, label) => root.querySelector(`${selector}[aria-label="${label}"]`);
const choose = (select, value) => { select.value = value; select.dispatchEvent(new Event("change", {bubbles: true})); };
const chip = (root, group, value) => root.querySelector(`[aria-label="${group}"] [data-bqa-chip="${value}"]`);

test("saves, skills and defenses are picked from known options, prefilled, removable and applied as one patch", async () => {
	const monster = base();
	const registry = new BestiaryQuickActionsRegistry();
	const draftGuard = {};
	await Ui._pRenderQuickEdit({content: mount, monster, registry, draftGuard});
	const addSave = byLabel(mount, "select", "Add saving throw");
	expect([...addSave.options].map(it => it.textContent)).toEqual(["Add saving throw…", "Strength", "Dexterity", "Constitution", "Intelligence", "Wisdom", "Charisma"]);
	choose(addSave, "dex");
	expect(byLabel(mount, "input", "Dexterity bonus").value).toBe("+4");
	expect(draftGuard.isDirty()).toBe(true);
	expect([...byLabel(mount, "select", "Add saving throw").options].map(it => it.value)).not.toContain("dex");
	edit(byLabel(mount, "input", "Stealth bonus"), "7");
	choose(byLabel(mount, "select", "Add skill"), "perception");
	byLabel(mount, "button", "Remove Perception").click();
	expect(byLabel(mount, "input", "Perception bonus")).toBeNull();
	chip(mount, "Damage resistances", "fire").click();
	expect(chip(mount, "Damage resistances", "fire").getAttribute("aria-pressed")).toBe("true");
	chip(mount, "Condition immunities", "poisoned").click();
	button(mount, "Apply Quick Edit").click();
	await tick();
	expect(registry.getOperations({monster})).toHaveLength(1);
	expect(registry.getOverride({monster})).toEqual({...monster, save: {dex: "+4"}, skill: {stealth: "+7"}, resist: ["fire"], conditionImmune: ["poisoned"]});
});

test("every entry section is a labelled tab with a count, and empty sections still offer Add and library import", async () => {
	const monster = base();
	const draftGuard = {};
	await Ui._pRenderQuickEdit({content: mount, monster, registry: new BestiaryQuickActionsRegistry(), draftGuard});
	const tabs = [...mount.querySelectorAll("[role=tablist][aria-label=\"Quick Edit sections\"] [role=tab]")];
	expect(tabs.map(it => it.dataset.bqaPaneTab)).toEqual(["core", "trait", "spellcasting", "action", "bonus", "reaction", "legendary", "mythic"]);
	expect(tabs.find(it => it.dataset.bqaPaneTab === "action").getAttribute("aria-label")).toBe(`Actions, ${monster.action.length} entries`);
	const reactions = tabs.find(it => it.dataset.bqaPaneTab === "reaction");
	expect(reactions.dataset.empty).toBe("true");
	reactions.click();
	expect(mount.querySelector("[data-entry-section=\"reaction\"]").closest("[hidden]")).toBeNull();
	expect(mount.querySelector("[data-bqa-pane=\"core\"]").hidden).toBe(true);
	expect(button(mount, "Add new reaction")).toBeDefined();
	expect(button(mount, "Add reactions from library")).toBeDefined();
	await Ui._pRenderQuickEdit({content: mount, monster, registry: new BestiaryQuickActionsRegistry(), draftGuard});
	expect(mount.querySelector("[data-bqa-pane-tab=\"reaction\"]").getAttribute("aria-selected")).toBe("true");
});

test("a picked save with no bonus is a clear Apply error, not a silent drop", async () => {
	const monster = base();
	const registry = new BestiaryQuickActionsRegistry();
	await Ui._pRenderQuickEdit({content: mount, monster, registry});
	choose(byLabel(mount, "select", "Add saving throw"), "wis");
	edit(byLabel(mount, "input", "Wisdom bonus"), " ");
	button(mount, "Apply Quick Edit").click();
	await tick();
	expect(registry.getOperations({monster})).toHaveLength(0);
	expect(mount.querySelector("[data-bqa-apply-error]").textContent).toMatch(/Wisdom needs a bonus/);
});

test("qualified saves, skills and defenses round-trip untouched and stay individually removable", async () => {
	const qualifiedResist = {resist: ["bludgeoning", "piercing", "slashing"], note: "from nonmagical attacks", cond: true};
	const monster = {...base(), save: {con: "+2 plus PB"}, skill: {stealth: "+6", other: [{oneOf: {arcana: "+7", history: "+7"}}]}, resist: [qualifiedResist, "cold"], immune: ["fire"]};
	const registry = new BestiaryQuickActionsRegistry();
	await Ui._pRenderQuickEdit({content: mount, monster, registry});
	expect(byLabel(mount, "input", "Constitution bonus").value).toBe("+2 plus PB");
	expect(mount.querySelector("[data-bqa-bonus-key=\"other\"]").textContent).toContain("One of: Arcana +7, History +7");
	expect(mount.querySelector("[aria-label=\"Damage resistances\"] .bqa__pill").textContent).toBe("Bludgeoning, piercing, slashing from nonmagical attacks");
	edit(input(mount, "Strength"), "19");
	button(mount, "Apply Quick Edit").click();
	await tick();
	expect(registry.getOverride({monster})).toEqual({...monster, str: 19});

	const second = new BestiaryQuickActionsRegistry();
	await Ui._pRenderQuickEdit({content: mount, monster, registry: second});
	byLabel(mount, "button", "Remove Bludgeoning, piercing, slashing from nonmagical attacks").click();
	chip(mount, "Damage resistances", "acid").click();
	const custom = byLabel(mount, "input", "Custom damage immunities entry");
	edit(custom, "lightning (in storms)");
	custom.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true}));
	button(mount.querySelector("[aria-label=\"Damage immunities\"]"), "Bludgeoning, piercing and slashing from nonmagical attacks").click();
	button(mount, "Apply Quick Edit").click();
	await tick();
	const result = second.getOverride({monster});
	expect(result.resist).toEqual(["cold", "acid"]);
	expect(result.immune).toEqual(["fire", "lightning (in storms)", {immune: ["bludgeoning", "piercing", "slashing"], note: "from nonmagical attacks", cond: true}]);
	expect(result.save).toEqual(monster.save);
	expect(result.skill).toEqual(monster.skill);
});
