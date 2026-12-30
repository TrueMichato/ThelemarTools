/** @jest-environment jsdom */
import fs from "node:fs";
import {jest} from "@jest/globals";
window.matchMedia = () => ({matches: false, addEventListener () {}});
for (const file of ["parser", "utils", "utils-ui", "render", "utils-brew", "utils-config"]) {
	await import(`../../../js/${file}.js`);
}

globalThis.e_ = (opts = {}) => {
	if (opts.outer) {
		const template = document.createElement("template");
		template.innerHTML = opts.outer.trim();
		return template.content.firstElementChild;
	}
	const node = document.createElement(opts.tag || "div");
	node.className = opts.clazz || "";
	if (opts.html) node.innerHTML = opts.html;
	if (opts.txt) node.textContent = opts.txt;
	if (opts.click) node.addEventListener("click", opts.click);
	return node;
};
globalThis.ee = () => document.createElement("div");

const loadListener = jest.spyOn(window, "addEventListener").mockImplementation(() => {});
const {CharacterSheetPage} = await import("../../../js/charactersheet/charactersheet.js");
loadListener.mockRestore();
const {CharacterSheetState, CharacterSheetSpells} = globalThis;
const brew = JSON.parse(fs.readFileSync("homebrew/TravelersGuidetoThelemar.json", "utf8"));
const catalog = [
	...JSON.parse(fs.readFileSync("data/spells/spells-phb.json", "utf8")).spell,
	...JSON.parse(fs.readFileSync("data/spells/spells-xphb.json", "utf8")).spell,
	...brew.spell,
].map(spell => ({...spell, __prop: "spell"}));

const makePage = () => {
	const page = Object.create(CharacterSheetPage.prototype);
	page._state = new CharacterSheetState({isDetached: true});
	page._state.setSpellData(catalog);
	page._spellsData = catalog;
	page._spells = Object.create(CharacterSheetSpells.prototype);
	page._spells._state = page._state;
	page._spells._page = page;
	page._spells.setSpells(catalog);
	page._spells._spellFilter = "";
	page._spells._spellLevelFilter = "all";
	return page;
};

const cachedHover = link => {
	const id = link.match(/_handleSpellHoverMouseOver\(event, this, (\d+)\)/)?.[1];
	expect(id).toBeDefined();
	return Renderer.hover._entryCache[id]._charsheetSpellRows;
};
const tags = html => [...html.matchAll(/font-weight: 600;">\[([^\]]+)\]/g)].map(match => match[1]);
const addFromPool = (page, name, source) => {
	const selected = page.getFilteredSpellData().find(spell => spell.name === name && spell.source === source);
	expect(selected).toBeDefined();
	page._state.addSpell(selected);
	return page._state.getSpells().find(spell => spell.name === name && spell.source === source);
};
const reloadStale = (page, subschools) => {
	addFromPool(page, "Amanuensis", "TGTT");
	const save = page._state.toJson();
	const record = save.spellcasting.cantripsKnown.find(spell => spell.name === "Amanuensis");
	record.subschools = subschools;
	page._state.loadFromJson(save);
	return page._state.getSpells().find(spell => spell.name === "Amanuensis");
};

describe("Spell rarity reaches native sheet consumers", () => {
	beforeEach(() => {
		document.body.innerHTML = `<div id="charsheet-spell-lists"></div>`;
	});

	it.each([
		["Amanuensis", "TGTT", "rare"],
		["Animate Armor", "TGTT", "uncommon"],
		["Fireball", "PHB", "common"],
		["Fireball", "XPHB", "common"],
	])("renders fresh %s/%s through the real pool, state, row and cached hover", (name, source, rarity) => {
		const page = makePage();
		const stored = addFromPool(page, name, source);
		page._spells._renderSpellList();
		const row = document.querySelector(".charsheet__spell-item");
		expect(row.dataset.spellId).toBe(stored.id);
		expect(row.querySelector("a").getAttribute("href")).toBe(`spells.html#${UrlUtil.encodeForHash(`${name}_${source}`)}`);
		expect(row.querySelector("[title=\"Thelemar rarity\"]").textContent).toBe(`[${rarity}]`);
		expect(row.querySelectorAll("[title=\"Thelemar rarity\"]")).toHaveLength(1);
		expect(tags(cachedHover(row.innerHTML))).toEqual([rarity, "legal"]);
	});

	it("repairs stale-save presentation without rewriting the stored tags", () => {
		const page = makePage();
		reloadStale(page, ["rarity:common", "legality:legal"]);
		const before = page._state.toJson();
		page._spells._renderSpellList();
		const row = document.querySelector(".charsheet__spell-item");
		expect(row.querySelector("[title=\"Thelemar rarity\"]").textContent).toBe("[rare]");
		expect(tags(cachedHover(row.innerHTML))).toEqual(["rare", "legal"]);
		expect(page._state.toJson()).toEqual(before);
	});

	it.each([[[]], [["rarity:common", "legality:legal"]]])("projects unfiltered stored tags at the picker-hover chokepoint: %j", subschools => {
		const page = makePage();
		const stored = reloadStale(page, subschools);
		const full = catalog.find(spell => spell.name === stored.name && spell.source === stored.source);
		const link = page.buildSpellHoverLinkFn()(stored.name, stored.source, full);
		expect(tags(cachedHover(link))).toEqual(["rare", "legal"]);
	});

	it("projects the actual active-state row's raw-state hover caller", () => {
		const page = makePage();
		reloadStale(page, ["rarity:common", "legality:legal"]);
		const row = page._renderActiveStateRow({
			id: "spell-effect",
			name: "Amanuensis",
			spellSource: "TGTT",
			isSpellEffect: true,
		}, {}, true);
		expect(tags(cachedHover(row.outerHTML))).toEqual(["rare", "legal"]);
	});

	it("uses the full raw pool despite allowed-source filtering and normalizes exact identity", () => {
		const page = makePage();
		page._state.setAllowedSources(["PHB"]);
		const input = {name: " amanuensis ", source: " tgtt ", subschools: ["chronomancy", "rarity:common"]};
		const [projected] = page._spells.applyThelemarSpellRarity([input]);
		expect(projected.subschools).toEqual(["chronomancy", "rarity:rare", "legality:legal"]);
		expect(input.subschools).toEqual(["chronomancy", "rarity:common"]);
	});

	it("preserves source identity, missing catalogs and explicit input metadata when unresolved", () => {
		const page = makePage();
		const inputs = [
			{name: "Amanuensis", source: "UnknownBrew", subschools: ["rarity:uncommon"]},
			{name: "Amanuensis", subschools: ["rarity:uncommon"]},
		];
		expect(page._spells.applyThelemarSpellRarity(inputs).map(spell => spell.subschools)).toEqual([
			["rarity:uncommon", "legality:legal"],
			["rarity:uncommon", "legality:legal"],
		]);
		page._spells.setSpells([]);
		expect(page._spells.applyThelemarSpellRarity([{
			name: "Amanuensis", source: "TGTT", subschools: ["rarity:uncommon"],
		}])[0].subschools).toEqual(["rarity:uncommon", "legality:legal"]);
	});

	it("preserves the off-setting contract across true/off/true and reload", () => {
		const page = makePage();
		const stale = reloadStale(page, ["rarity:common", "legality:legal"]);
		expect(page._spells.applyThelemarSpellRarity([stale])[0].subschools).toContain("rarity:rare");
		page._state.setSetting("thelemar_spellRarity", false);
		const input = [stale];
		expect(page._spells.applyThelemarSpellRarity(input)).toBe(input);
		page._state.loadFromJson(page._state.toJson());
		expect(page._spells.applyThelemarSpellRarity([stale])[0].subschools).toContain("rarity:common");
		page._state.setSetting("thelemar_spellRarity", true);
		expect(page._spells.applyThelemarSpellRarity([stale])[0].subschools).toContain("rarity:rare");
	});

	it("preserves operational fields and raw catalog metadata", () => {
		const page = makePage();
		const before = JSON.stringify(catalog);
		const input = {
			name: "Amanuensis",
			source: "TGTT",
			id: "owned-spell",
			prepared: false,
			sourceClass: "Wizard",
			uses: {current: 1, max: 3},
			subschools: ["chronomancy", "rarity:common"],
		};
		const [result] = page._spells.applyThelemarSpellRarity([input]);
		expect(result).toEqual({...input, subschools: ["chronomancy", "rarity:rare", "legality:legal"]});
		expect(JSON.stringify(catalog)).toBe(before);
	});
});
