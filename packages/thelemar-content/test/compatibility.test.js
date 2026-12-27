import {readdirSync, readFileSync} from "node:fs";
import {beforeAll, expect, test} from "@jest/globals";
import {createBrowserCompatibilityReporter, readJsonFile} from "../../../js/itempack/itempack-engine.js";
import {BREW_TARGET, createCompatibilityReporter} from "../index.js";

const scenesPath = process.env.THELEMAR_SCENES_SCHEMA;
const brew = new URL("../../../node_modules/5etools-utils/schema/brew/", import.meta.url);
const brewFiles = readdirSync(brew, {recursive: true}).filter(name => name.endsWith(".json")).map(path => {
	const relative = path.replaceAll("\\", "/");
	const file = new File([readFileSync(new URL(relative, brew))], relative.split("/").at(-1));
	return Object.assign(file, {webkitRelativePath: `brew/${relative}`});
});
let report;
let inspect;
beforeAll(async () => {
	report = await createCompatibilityReporter({scenesPath});
	inspect = await createBrowserCompatibilityReporter({brewFiles, scenesFile: scenesPath && new File([readFileSync(scenesPath)], "shared.json")});
}, 30000);

function ordinary () {
	return {
		_meta: {
			sources: [{json: "DemoSample", abbreviation: "DS", full: "Demo Sample", version: "1.0"}],
			dateAdded: 1,
			dateLastModified: 1,
			edition: "classic",
		},
		item: [{name: "Road Token", source: "DemoSample", type: "G", rarity: "none"}],
	};
}

test("the ordinary control has no schema diagnostics, but only pinned bytes permit a verdict", () => {
	const result = report(ordinary());
	expect(inspect(ordinary())).toEqual(result);
	expect(result.schemaStatus).toBe(scenesPath ? "valid" : "unverified");
	expect(result.findings.map(it => it.code)).toEqual(scenesPath ? [] : ["unverified-profile"]);
	expect(result.entities["/item/0"].disposition).toBe("unknown");
	expect(result.caveats.join(" ")).toMatch(/not conversion/i);
});

test("a different local JSON file cannot stand in for the pinned scenes dependency", async () => {
	const wrong = new URL("../package.json", import.meta.url);
	const check = await createCompatibilityReporter({scenesPath: wrong});
	const browser = await createBrowserCompatibilityReporter({brewFiles, scenesFile: new File([readFileSync(wrong)], "shared.json")});
	const result = check(ordinary());
	expect(browser(ordinary())).toEqual(result);
	expect(result.schemaStatus).toBe("unverified");
	expect(result.caveats[0]).toMatch(/Unexpected plutonium-scenes SHA-256/);
}, 30000);

test("missing or changed brew bytes disable classification, not inventory or local link checks", async () => {
	const book = ordinary();
	book.item[0].material = {name: "Iron", source: "DemoSample"};
	book.itemMaterial = [{...book.item[0].material}];
	const changed = new File(["{}"], "homebrew.json");
	for (const files of [[], brewFiles.map(file => file.name === changed.name ? changed : file)]) {
		const browser = await createBrowserCompatibilityReporter({brewFiles: files});
		const result = browser(book);
		expect(result.schemaStatus).toBe("unverified");
		expect(result.summary).toMatchObject({records: 2, unsupportedCollections: null, recordsInUnsupportedCollections: null});
		expect(result.findings).toContainEqual(expect.objectContaining({
			code: "unverified-profile",
			reason: expect.stringMatching(files.length ? /Unexpected brew schema set/ : /not supplied/),
			remedy: expect.stringContaining("shared.json"),
		}));
		expect(result.findings).toContainEqual(expect.objectContaining({path: "/item/0/material", matchedPath: "/itemMaterial/0"}));
	}
});

test("the pinned scenes definition actually constrains image walls", () => {
	const book = ordinary();
	const image = {type: "image", href: {type: "internal", path: "map.webp"}, foundrySceneWalls: [{}]};
	book.item[0].entries = [image];
	expect(report(book).schemaStatus).toBe(scenesPath ? "valid" : "unverified");
	image.foundrySceneWalls = [];
	const result = report(book);
	expect(inspect(book)).toEqual(result);
	expect(result.schemaStatus).toBe(scenesPath ? "invalid" : "unverified");
	expect(result.findings).toContainEqual(expect.objectContaining({
		path: "/item/0/entries/0/foundrySceneWalls",
		reason: expect.stringMatching(scenesPath ? /fewer than 1 items/ : /boolean schema is false/),
	}));
});

test("the short source fails on its declaration, not on every reference to it", () => {
	const book = ordinary();
	book._meta.sources[0].json = "TGTT";
	book.item[0].source = "TGTT";
	const result = report(book);
	expect(result.findings.filter(it => it.code === "brew-schema")).toEqual([
		expect.objectContaining({sourceId: "TGTT", path: "/_meta/sources/0/json", disposition: "blocked"}),
	]);
});

test("nested fields and new collections survive inspection, including escaped JSON Pointer segments", () => {
	const book = ordinary();
	book.item[0].entries = [{type: "entries", name: "Details", entries: ["Text"], "new/field~": true}];
	book["future/records"] = [{name: "Unmapped", source: "DemoSample", rules: [{unknown: 1}]}];
	const before = structuredClone(book);
	const result = report(book);
	expect(book).toEqual(before);
	expect(result.schemaStatus).toBe(scenesPath ? "invalid" : "unverified");
	expect(result.findings).toContainEqual(expect.objectContaining({
		entity: "/item/0",
		path: "/item/0/entries/0/new~1field~0",
		target: BREW_TARGET.id,
		reason: expect.stringContaining("property not allowed"),
		remedy: expect.any(String),
	}));
	expect(result.entities["/future~1records/0"].fields).toContain("/future~1records/0/rules/0/unknown");
	expect(result.summary.unsupportedCollections).toEqual({"future/records": 1});
});

test("native shape, source-qualified links and brew rejection are independent; the recipe is never stripped", () => {
	const book = ordinary();
	book.itemMaterial = [{name: "Iron", source: "OtherBook"}, {name: "Iron", source: "DemoSample"}];
	book.itemUpgrade = [{name: "Bright", source: "OtherBook"}];
	Object.assign(book.item[0], {
		material: {name: "iron", source: "DEMOSAMPLE", role: "focus"},
		appliedUpgrades: [{name: "Bright", source: "DemoSample"}],
	});
	const before = structuredClone(book);
	const result = report(book);
	expect(book).toEqual(before);
	expect(result.findings).toEqual(expect.arrayContaining([
		expect.objectContaining({path: "/item/0", code: "composition-shape"}),
		expect.objectContaining({path: "/item/0/material", code: "brew-schema"}),
		expect.objectContaining({path: "/item/0/material", code: "matched-reference", matchedPath: "/itemMaterial/1"}),
		expect.objectContaining({path: "/item/0/appliedUpgrades/0", code: "unresolved-reference", disposition: "blocked"}),
	]));
	book.item[0].material.role = "invalid";
	book.itemMaterial.push({name: "IRON", source: "demosample"});
	const ambiguous = report(book);
	expect(inspect(book)).toEqual(ambiguous);
	expect(ambiguous.findings).toEqual(expect.arrayContaining([
		expect.objectContaining({path: "/item/0/material/role", code: "invalid-composition"}),
		expect.objectContaining({path: "/item/0/material", code: "unresolved-reference", reason: expect.stringMatching(/ambiguous/i)}),
	]));
});

test("external copy dependencies remain unverified, and a local copy only matches the specified source", () => {
	const book = ordinary();
	book._meta.dependencies = {item: ["DMG"]};
	book.item.push({name: "Token Copy", source: "DemoSample", _copy: {name: "Road Token", source: "DMG"}});
	const result = report(book);
	expect(result.findings).toEqual(expect.arrayContaining([
		expect.objectContaining({path: "/_meta/dependencies/item/0", code: "unverified-dependency"}),
		expect.objectContaining({path: "/item/1/_copy", code: "unverified-copy"}),
	]));
	book.item[1]._copy.source = "DemoSample";
	expect(report(book).findings).toContainEqual(expect.objectContaining({path: "/item/1/_copy", code: "matched-reference", matchedPath: "/item/0"}));
});

test("a complete TGTT run inventories all records and catches independent root, metadata, item and deep schema failures", async () => {
	const raw = readFileSync(new URL("../../../homebrew/TravelersGuidetoThelemar.json", import.meta.url));
	const book = await readJsonFile(new File([raw], "TGTT.json"));
	const result = report(book);
	expect(inspect(book)).toEqual(result);
	expect(book).toEqual(JSON.parse(raw));
	const records = Object.values(result.entities).filter(it => it.identity);
	expect(records.filter(it => it.disposition === "blocked")).toHaveLength(scenesPath ? 516 : 473);
	expect(records.filter(it => it.disposition === "unknown")).toHaveLength(scenesPath ? 1086 : 1129);
	expect(result.schemaStatus).toBe(scenesPath ? "invalid" : "unverified");
	expect(result.summary).toMatchObject({
		records: 1602,
		unsupportedCollections: {combatMethod: 321, itemMaterial: 72, itemUpgrade: 58, draconicResonance: 18, divineFavor: 4},
		recordsInUnsupportedCollections: 473,
		brewDiagnosticsByPath: {"/item/*/variantComponent": 15},
	});
	const diagnostics = result.findings.filter(it => it.code === "brew-schema");
	expect(diagnostics.map(it => it.path)).toEqual(expect.arrayContaining([
		"/combatMethod", "/itemMaterial", "/itemUpgrade", "/draconicResonance", "/divineFavor",
		"/_meta/itemUpgradeTypes", "/classFeature/285/grantsCombatMethods", "/race/1/traitTags/0",
	]));
	expect(diagnostics).toContainEqual(expect.objectContaining({path: "/_meta/sources/0/json", reason: expect.stringMatching(/6 characters/)}));
	expect(diagnostics.filter(it => it.path.endsWith("/variantComponent"))).toHaveLength(15);
	expect(result.entities["/item/5"].fields).toContain("/item/5/variantComponent/spellEffects/0/match");
	expect(result.entities["/combatMethod/320"].disposition).toBe("blocked");
	expect(result.entities["/variantrule/31"].identity).toMatchObject({name: "Journeys and Camping", source: "TGTT"});
	expect(result.entities["/classFeature/0"].identity).toMatchObject({name: "Specialties", className: "Fighter", classSource: "TGTT", level: 1});
	expect(result.entities["/classFeature/17"].identity).toMatchObject({name: "Specialties", className: "Fighter", classSource: "TGTT", level: 5});
}, 30000);
