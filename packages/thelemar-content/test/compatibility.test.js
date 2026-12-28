import {spawnSync} from "node:child_process";
import {mkdtempSync, readdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, join} from "node:path";
import {fileURLToPath} from "node:url";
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

async function checkSpellParity (path, paths) {
	const files = [path, ...paths].map(name => new File([readFileSync(name)], basename(name)));
	const [file, ...spellReferenceFiles] = files;
	const book = await readJsonFile(file);
	const browser = await createBrowserCompatibilityReporter({brewFiles, scenesFile: scenesPath && new File([readFileSync(scenesPath)], "shared.json"), spellReferenceFiles});
	const result = browser(book);
	const args = [fileURLToPath(new URL("../cli.js", import.meta.url)), path, ...paths.flatMap(name => ["--spell-reference", name])];
	if (scenesPath) args.push("--scenes", scenesPath);
	const cli = spawnSync(process.execPath, args, {encoding: "utf8", maxBuffer: 8 * 1024 * 1024});
	expect(cli.stderr).toBe("");
	expect(cli.status).toBe(scenesPath ? 1 : 2);
	expect(cli.stdout).toBe(`${JSON.stringify(result, null, 2)}\n`);
	const original = report(book);
	expect(result.schemaStatus).toBe(original.schemaStatus);
	expect(book).toEqual(await readJsonFile(file));
	for (const [i, name] of [path, ...paths].entries()) expect(readFileSync(name).equals(Buffer.from(await files[i].arrayBuffer()))).toBe(true);
	return {original, result};
}

test("the CLI and browser find only the 24 TGTT direct spell parents in the six selected sources", async () => {
	const path = "homebrew/TravelersGuidetoThelemar.json";
	const paths = ["phb", "xphb", "ai", "xge", "tce", "llk"].map(id => `data/spells/spells-${id}.json`);
	const {original, result} = await checkSpellParity(path, paths);
	expect(original.summary.findingsByCode["unverified-copy"]).toBe(209);
	expect(original.summary.spellReferenceFiles).toBeUndefined();
	expect(result.summary.findingsByCode).toEqual({...original.summary.findingsByCode, "unverified-copy": 185, "matched-spell-parent": 24});
	expect(JSON.stringify(result.entities)).toBe(JSON.stringify(original.entities));
	expect(result.findings.filter(it => it.target !== "book:spell")).toEqual(original.findings.filter(it => it.target !== "book:spell"));
	const books = paths.map(name => JSON.parse(readFileSync(name)));
	for (const match of result.findings.filter(it => it.code === "matched-spell-parent")) {
		const i = match.matchedFileNumber - 1;
		expect(match.matchedFile).toBe(basename(paths[i]));
		expect(match.matchedPath).toMatch(/^\/spell\/\d+$/);
		expect(books[i].spell[match.matchedPath.split("/")[2]]).toMatchObject(match.reference);
		expect(match.disposition).toBe("unknown");
	}
}, 60000);

test("supplied, absent, duplicate, self and incomplete identities stay distinct; no fallback or expansion", async () => {
	const dir = mkdtempSync(join(tmpdir(), "local-spells-"));
	const path = join(dir, "book.json");
	const first = join(dir, "one.json");
	const second = join(dir, "two.json");
	const copy = (name, source) => ({name: "New", source: "Local", _copy: {name, source}});
	const parent = {name: "Spark", source: "PHB"};
	const book = {
		_meta: {dependencies: {spell: ["PHB"]}},
		spell: [
			copy(" spark ", " xphb "), copy("Spark", "Other"), copy("Flash", "PHB"), copy("Spark", "phb"),
			copy(" NEW ", "local"), copy("Mist", " "), copy("Spark", "Empty"),
		],
		race: [copy("Spark", "PHB")],
	};
	book.spell[0]._copy._mod = {name: {mode: "replaceTxt", replace: "[", with: "changed"}};
	writeFileSync(path, JSON.stringify(book));
	writeFileSync(first, JSON.stringify({spell: [parent, {name: "Spark", source: "XPHB", _copy: {name: "Unknown", source: "Other"}}]}));
	writeFileSync(second, JSON.stringify({_meta: {sources: [{json: "Empty"}]}, item: [parent], spell: [{name: "SPARK ", source: " phb "}]}));
	try {
		const {result} = await checkSpellParity(path, [first, second]);
		const copies = result.findings.filter(it => it.target === "book:spell" && it.path.endsWith("/_copy"));
		expect(copies).toMatchObject([
			{code: "matched-spell-parent", matchedFile: "one.json", matchedPath: "/spell/1", disposition: "unknown"},
			{code: "unverified-spell-source", disposition: "unknown"},
			{code: "missing-spell-parent", disposition: "blocked"},
			{code: "ambiguous-spell-parent", disposition: "blocked", candidateCount: 2, examples: [{file: "one.json", path: "/spell/0"}, {file: "two.json", path: "/spell/0"}]},
			{code: "self-spell-parent", disposition: "blocked"},
			{code: "incomplete-spell-parent", disposition: "blocked"},
			{code: "missing-spell-parent", disposition: "blocked"},
		]);
		expect(result.findings).toContainEqual(expect.objectContaining({code: "unverified-copy", path: "/race/0/_copy"}));
		expect(result.findings).toContainEqual(expect.objectContaining({code: "unverified-dependency", path: "/_meta/dependencies/spell/0"}));
		expect(result.summary.records).toBe(8);
	} finally {
		for (const file of [path, first, second]) unlinkSync(file);
		rmdirSync(dir);
	}
}, 30000);

test("refuse backups, invalid reference sets and aggregate limits instead of checking a partial selection", async () => {
	const file = value => new File([JSON.stringify(value)], "spells.json");
	const check = (...spellReferenceFiles) => createBrowserCompatibilityReporter({spellReferenceFiles});
	const empty = file({spell: []});
	for (const key of ["sync", "async", "syncStyle"]) {
		const backup = {[key]: {}, spell: []};
		expect(() => report(backup)).toThrow(/site backup/);
		expect(() => inspect(backup)).toThrow(/site backup/);
		await expect(check(empty, file(backup))).rejects.toThrow(/site backup/);
	}
	await expect(check(file({item: []}))).rejects.toThrow(/\/spell/);
	await expect(check(file({spell: [{source: "Book"}]}))).rejects.toThrow(/spells.json at \/spell\/0/);
	await expect(check(new File(["{"], "bad.json"))).rejects.toThrow(/bad.json: Invalid JSON/);
	await expect(check(...Array(17).fill(empty))).rejects.toThrow(/16 spell reference/);
	const big = file({spell: [], note: "x".repeat(3 * 1024 * 1024)});
	await expect(check(big, big)).rejects.toThrow(/5 MiB/);
	const many = file({spell: Array(2501).fill({name: "One", source: "Book"})});
	await expect(check(many, many)).rejects.toThrow(/5,000 records/);
	const fields = file({spell: [], note: {values: Array(63000).fill(0)}});
	await expect(check(fields, fields)).rejects.toThrow(/125,000 fields/);
	const collections = file({spell: [], ...Object.fromEntries(Array.from({length: 50}, (_, i) => [`list${i}`, []]))});
	await expect(check(collections, collections)).rejects.toThrow(/100 collections/);
	const deep = Array.from({length: 51}).reduce(value => [value], {});
	await expect(check(file({spell: [], deep}))).rejects.toThrow(/50 nested levels/);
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
