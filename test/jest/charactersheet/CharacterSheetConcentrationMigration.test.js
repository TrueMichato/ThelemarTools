/**
 * SHEET-CONC-MIGRATION — `_migrateSpells` must derive concentration/ritual flags from the
 * spell's real catalog data (per source/edition), never from a hardcoded name list.
 *
 * A trusted catalog match (exact source, or an entry with no source) is authoritative, so
 * saves that an older name-list migration wrongly flagged (e.g. XPHB Searing Smite as
 * concentration) are repaired on load. Homebrew/unknown spells, and every spell when no
 * catalog is injected, keep their stored flags untouched.
 */

import fs from "node:fs";
import "./setup.js";
import "../../../js/charactersheet/charactersheet-class-utils.js";
import "../../../js/charactersheet/charactersheet-state.js";

const CharacterSheetState = globalThis.CharacterSheetState;

// Node-parsed JSON lives in another realm; MiscUtil.copyFast relies on `instanceof Array`,
// so rebuild the catalog with this realm's Array/Object constructors.
const toRealm = v => {
	if (Array.isArray(v)) return Array.from(v, toRealm);
	if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, it]) => [k, toRealm(it)]));
	return v;
};
const readSpells = file => toRealm(JSON.parse(fs.readFileSync(`data/spells/${file}`, "utf8")).spell);
const CATALOG = [...readSpells("spells-phb.json"), ...readSpells("spells-xphb.json")];

function makeSave ({spellsKnown = [], cantripsKnown = [], innateSpells = []} = {}) {
	return {
		name: "Migration Probe",
		classes: [],
		spellcasting: {spellsKnown, cantripsKnown, innateSpells},
	};
}

function load (arrays, {catalog = true} = {}) {
	const state = new CharacterSheetState();
	if (catalog) state.setSpellData(CATALOG);
	state.loadFromJson(makeSave(arrays));
	return state;
}

const find = (state, arrKey, name, source) => state._data.spellcasting[arrKey]
	.find(s => s.name.toLowerCase() === name.toLowerCase() && String(s.source).toLowerCase() === source.toLowerCase());

const spell = (name, source, level, extra = {}) => ({name, source, level, ...extra});

describe("concentration is data-driven per edition (spellsKnown)", () => {
	it("repairs XPHB Searing Smite wrongly saved as concentration", () => {
		const state = load({spellsKnown: [spell("Searing Smite", "XPHB", 1, {concentration: true})]});
		expect(find(state, "spellsKnown", "Searing Smite", "XPHB").concentration).toBe(false);
	});

	it("keeps XPHB Searing Smite saved as non-concentration", () => {
		const state = load({spellsKnown: [spell("Searing Smite", "XPHB", 1, {concentration: false})]});
		expect(find(state, "spellsKnown", "Searing Smite", "XPHB").concentration).toBe(false);
	});

	it("sets concentration on a PHB spell whose data requires it (Bless)", () => {
		const state = load({spellsKnown: [spell("Bless", "PHB", 1, {concentration: false})]});
		expect(find(state, "spellsKnown", "Bless", "PHB").concentration).toBe(true);
	});

	it("does not flag PHB Lightning Bolt (never concentration)", () => {
		const state = load({spellsKnown: [spell("Lightning Bolt", "PHB", 3, {concentration: false})]});
		expect(find(state, "spellsKnown", "Lightning Bolt", "PHB").concentration).toBe(false);
	});

	it("repairs PHB Spiritual Weapon wrongly saved as concentration", () => {
		const state = load({spellsKnown: [spell("Spiritual Weapon", "PHB", 2, {concentration: true})]});
		expect(find(state, "spellsKnown", "Spiritual Weapon", "PHB").concentration).toBe(false);
	});

	it("flags XPHB Spiritual Weapon, which IS concentration in 2024", () => {
		const state = load({spellsKnown: [spell("Spiritual Weapon", "XPHB", 2, {concentration: false})]});
		expect(find(state, "spellsKnown", "Spiritual Weapon", "XPHB").concentration).toBe(true);
	});
});

describe("homebrew / unknown spells keep their stored flags", () => {
	it("leaves a homebrew spell that shares a catalog name untouched", () => {
		const state = load({spellsKnown: [spell("Bless", "MyHomebrew", 1, {concentration: false, ritual: false})]});
		const entry = find(state, "spellsKnown", "Bless", "MyHomebrew");
		expect(entry.concentration).toBe(false);
		expect(entry.ritual).toBe(false);
	});

	it("leaves an unknown homebrew spell's stored concentration=true untouched", () => {
		const state = load({spellsKnown: [spell("Fooblast", "MyHomebrew", 2, {concentration: true})]});
		expect(find(state, "spellsKnown", "Fooblast", "MyHomebrew").concentration).toBe(true);
	});

	it("without a catalog, a stored false stays false (no name guessing)", () => {
		const state = load({spellsKnown: [spell("Lightning Bolt", "PHB", 3, {concentration: false, ritual: false})]}, {catalog: false});
		const entry = find(state, "spellsKnown", "Lightning Bolt", "PHB");
		expect(entry.concentration).toBe(false);
		expect(entry.ritual).toBe(false);
	});

	it("without a catalog, a stored true stays true", () => {
		const state = load({spellsKnown: [spell("Lightning Bolt", "PHB", 3, {concentration: true})]}, {catalog: false});
		expect(find(state, "spellsKnown", "Lightning Bolt", "PHB").concentration).toBe(true);
	});

	it("without a catalog, a stored cantrip concentration flag is left as-is", () => {
		const state = load({cantripsKnown: [spell("True Strike", "PHB", 0, {concentration: true})]}, {catalog: false});
		expect(find(state, "cantripsKnown", "True Strike", "PHB").concentration).toBe(true);
	});
});

describe("ritual is data-driven", () => {
	it("does not flag PHB Speak with Dead as a ritual", () => {
		const state = load({spellsKnown: [spell("Speak with Dead", "PHB", 3, {ritual: false})]});
		expect(find(state, "spellsKnown", "Speak with Dead", "PHB").ritual).toBe(false);
	});
});

describe("cantrips follow their edition's data", () => {
	it("repairs PHB Blade Ward saved as concentration", () => {
		const state = load({cantripsKnown: [spell("Blade Ward", "PHB", 0, {concentration: true})]});
		expect(find(state, "cantripsKnown", "Blade Ward", "PHB").concentration).toBe(false);
	});

	it("flags XPHB Blade Ward as concentration", () => {
		const state = load({cantripsKnown: [spell("Blade Ward", "XPHB", 0, {concentration: false})]});
		expect(find(state, "cantripsKnown", "Blade Ward", "XPHB").concentration).toBe(true);
	});

	it("flags PHB True Strike as concentration (2014 data)", () => {
		const state = load({cantripsKnown: [spell("True Strike", "PHB", 0, {concentration: false})]});
		expect(find(state, "cantripsKnown", "True Strike", "PHB").concentration).toBe(true);
	});

	it("keeps XPHB True Strike non-concentration", () => {
		const state = load({cantripsKnown: [spell("True Strike", "XPHB", 0, {concentration: true})]});
		expect(find(state, "cantripsKnown", "True Strike", "XPHB").concentration).toBe(false);
	});
});

describe("innate spells are repaired too", () => {
	it("repairs an innate XPHB Searing Smite saved as concentration", () => {
		const state = load({innateSpells: [spell("Searing Smite", "XPHB", 1, {concentration: true, sourceFeature: "Probe"})]});
		expect(find(state, "innateSpells", "Searing Smite", "XPHB").concentration).toBe(false);
	});
});

describe("idempotency", () => {
	const flags = state => {
		const sc = state._data.spellcasting;
		return ["spellsKnown", "cantripsKnown", "innateSpells"].map(k => (sc[k] || [])
			.map(s => `${s.name}|${s.source}|c=${!!s.concentration}|r=${!!s.ritual}`)
			.sort());
	};

	const arrays = () => ({
		spellsKnown: [
			spell("Searing Smite", "XPHB", 1, {concentration: true}),
			spell("Lightning Bolt", "PHB", 3, {concentration: false}),
			spell("Speak with Dead", "PHB", 3, {ritual: false}),
			spell("Bless", "MyHomebrew", 1, {concentration: false}),
			spell("Fooblast", "MyHomebrew", 2, {concentration: true}),
		],
		cantripsKnown: [spell("Blade Ward", "PHB", 0, {concentration: true})],
		innateSpells: [spell("Searing Smite", "XPHB", 1, {concentration: true, sourceFeature: "Probe"})],
	});

	it("load → toJson → load yields the same, data-correct flags", () => {
		const first = load(arrays());
		const second = new CharacterSheetState();
		second.setSpellData(CATALOG);
		second.loadFromJson(first.toJson());

		const expected = [
			[
				"Bless|MyHomebrew|c=false|r=false",
				"Fooblast|MyHomebrew|c=true|r=false",
				"Lightning Bolt|PHB|c=false|r=false",
				"Searing Smite|XPHB|c=false|r=false",
				"Speak with Dead|PHB|c=false|r=false",
			],
			["Blade Ward|PHB|c=false|r=false"],
			["Searing Smite|XPHB|c=false|r=false"],
		];
		expect(flags(first)).toEqual(expected);
		expect(flags(second)).toEqual(expected);
	});
});
