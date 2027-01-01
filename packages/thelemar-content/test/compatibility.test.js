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

async function checkReferenceParity (path, references) {
	const files = [];
	const load = name => {
		const file = new File([readFileSync(name)], basename(name));
		files.push({name, file});
		return file;
	};
	const file = load(path);
	const book = await readJsonFile(file);
	const args = [fileURLToPath(new URL("../cli.js", import.meta.url)), path];
	const selections = {};
	for (const [kind, paths] of Object.entries(references)) {
		selections[`${kind}ReferenceFiles`] = paths.map(load);
		for (const name of paths) args.push(`--${kind}-reference`, name);
	}
	const browser = await createBrowserCompatibilityReporter({
		brewFiles,
		scenesFile: scenesPath && new File([readFileSync(scenesPath)], "shared.json"),
		...selections,
	});
	const result = browser(book);
	if (scenesPath) args.push("--scenes", scenesPath);
	const cli = spawnSync(process.execPath, args, {encoding: "utf8", maxBuffer: 8 * 1024 * 1024});
	expect(cli.stderr).toBe("");
	expect(cli.status).toBe(scenesPath ? 1 : 2);
	expect(cli.stdout).toBe(`${JSON.stringify(result, null, 2)}\n`);
	const original = report(book);
	expect(result.schemaStatus).toBe(original.schemaStatus);
	expect(book).toEqual(await readJsonFile(file));
	for (const {name, file} of files) expect(readFileSync(name).equals(Buffer.from(await file.arrayBuffer()))).toBe(true);
	return {original, result};
}

test("the CLI and browser find only the 24 TGTT direct spell parents in the six selected sources", async () => {
	const path = "homebrew/TravelersGuidetoThelemar.json";
	const paths = ["phb", "xphb", "ai", "xge", "tce", "llk"].map(id => `data/spells/spells-${id}.json`);
	const {original, result} = await checkReferenceParity(path, {spell: paths});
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
		const {result} = await checkReferenceParity(path, {spell: [first, second]});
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

test("TGTT's 18 other direct copies match in both reports without resolving dependencies or changing the book", async () => {
	const dir = mkdtempSync(join(tmpdir(), "local-class-"));
	const sample = join(dir, "sample.json");
	writeFileSync(sample, JSON.stringify({class: [{name: " Illrigger ", source: "illriggerrevised", _copy: {name: "Not followed"}}]}));
	try {
		const {original, result} = await checkReferenceParity("homebrew/TravelersGuidetoThelemar.json", {
			race: ["data/races.json"], item: ["data/items.json"], class: ["data/class/class-sidekick.json", sample],
		});
		expect(result.summary.findingsByCode).toEqual({
			...original.summary.findingsByCode,
			"unverified-copy": 191,
			"unverified-dependency": 38,
			"matched-race-parent": 15,
			"matched-item-parent": 2,
			"matched-class-parent": 1,
		});
		const copies = result.findings.filter(it => it.code.startsWith("matched-"));
		expect(copies).toContainEqual(expect.objectContaining({path: "/class/13/_copy", matchedFileNumber: 2, matchedFile: "sample.json", matchedPath: "/class/0"}));
		for (const kind of ["race", "item"]) {
			const file = `${kind}s.json`;
			const rows = JSON.parse(readFileSync(`data/${file}`))[kind];
			for (const match of copies.filter(it => it.target === `book:${kind}`)) {
				expect(match).toMatchObject({matchedFileNumber: 1, matchedFile: file, matchedPath: expect.stringMatching(`^/${kind}/\\d+$`), disposition: "unknown"});
				expect(rows[match.matchedPath.split("/")[2]]).toMatchObject(match.reference);
			}
		}
		expect(result.findings.filter(it => !it.path.endsWith("/_copy"))).toEqual(original.findings.filter(it => !it.path.endsWith("/_copy")));
		expect(JSON.stringify(result.entities)).toBe(JSON.stringify(original.entities));
	} finally {
		unlinkSync(sample);
		rmdirSync(dir);
	}
}, 60000);

test.each([["race", "subrace"], ["item", "baseitem"], ["class", "subclass"]])("%s parents never use a nearby collection, edition, inherited name or first duplicate", async (kind, other) => {
	const target = {name: "Beacon", source: "PHB"};
	const duplicate = {name: "Twin", source: "XPHB"};
	const file = new File([JSON.stringify({
		_meta: {sources: [{json: "Empty"}]},
		[kind]: [{...target, source: "XPHB"}, duplicate],
		[other]: [target, {...target, source: "Empty"}],
	})], "sample.json");
	const inspect = await createBrowserCompatibilityReporter({[`${kind}ReferenceFiles`]: [file, file, file]});
	const copy = _copy => ({name: "Child", source: "Local", _copy});
	const book = {[kind]: [
		copy(target), copy({...target, source: "Empty"}), copy(duplicate),
		{name: "Self", source: "Home", _copy: {name: " self ", source: "HOME"}},
		copy({source: "XPHB"}), {source: "Local", _copy: duplicate},
	]};
	const copies = inspect(book).findings.filter(it => it.path.endsWith("/_copy"));
	expect(copies).toMatchObject([
		{code: `unverified-${kind}-source`, disposition: "unknown"},
		{code: `missing-${kind}-parent`, disposition: "blocked"},
		{code: `ambiguous-${kind}-parent`, disposition: "blocked", candidateCount: 3, examples: [{fileNumber: 1, path: `/${kind}/1`}, {fileNumber: 2, path: `/${kind}/1`}]},
		{code: kind === "item" ? "unresolved-reference" : `self-${kind}-parent`, disposition: "blocked"},
		{code: kind === "item" ? "unresolved-reference" : `incomplete-${kind}-parent`, disposition: "blocked"},
		{code: `incomplete-${kind}-parent`, disposition: "blocked"},
	]);
	expect(copies.every(it => !it.matchedPath)).toBe(true);
});

test("item references cannot replace same-book verdicts, base items or composition links", async () => {
	const local = name => ({name, source: "DemoSample"});
	const copy = name => ({...local(`Copy of ${name}`), _copy: local(name)});
	const book = ordinary();
	book.item.push(copy("Road Token"), local("Twin"), local("TWIN"), copy("Twin"), copy("Missing"));
	book.item[0].material = local("Iron");
	book.baseitem = [{...local("New"), _copy: {name: "Other", source: "DMG"}}];
	const reference = {item: [local("Road Token"), local("Twin"), local("Missing")], itemMaterial: [local("Iron")], baseitem: [book.baseitem[0]._copy]};
	const before = (await createBrowserCompatibilityReporter())(book);
	const after = (await createBrowserCompatibilityReporter({itemReferenceFiles: [new File([JSON.stringify(reference)], "items.json")]}))(book);
	expect(after.findings).toEqual(before.findings);
	expect(after.findings).toEqual(expect.arrayContaining([
		expect.objectContaining({path: "/item/1/_copy", code: "matched-reference", matchedPath: "/item/0"}),
		expect.objectContaining({path: "/item/4/_copy", code: "unresolved-reference", reason: expect.stringMatching(/ambiguous/i)}),
		expect.objectContaining({path: "/item/5/_copy", code: "unresolved-reference"}),
		expect.objectContaining({path: "/item/0/material", code: "unresolved-reference"}),
		expect.objectContaining({path: "/baseitem/0/_copy", code: "unverified-copy"}),
	]));
});

test("preflight every kind before reading any reference; keep the ordinary budgets independent", async () => {
	const unreadable = new File(["{"], "must-not-read.json");
	const full = {};
	for (const kind of ["race", "item", "class"]) {
		const key = `${kind}ReferenceFiles`;
		const file = value => new File([JSON.stringify({[kind]: [], ...value})], "reference.json");
		const empty = file({});
		const padded = new File([empty, " ".repeat(5 * 1024 * 1024 - 16 * empty.size)], "large.json");
		full[key] = [padded, ...Array(15).fill(empty)];
		const check = files => createBrowserCompatibilityReporter({spellReferenceFiles: [unreadable], [key]: files});
		await expect(check([...full[key], empty])).rejects.toThrow(`16 ${kind} reference files`);
		await expect(check([padded, padded])).rejects.toThrow(/5 MiB/);
		const many = file({other: Array(2501).fill({})});
		await expect(createBrowserCompatibilityReporter({[key]: [many, many]})).rejects.toThrow(/5,000 records/);
		await expect(createBrowserCompatibilityReporter({[key]: [empty, file({[kind]: [{name: "Missing source"}]})]})).rejects.toThrow(`/${kind}/0`);
	}
	const report = (await createBrowserCompatibilityReporter(full))(ordinary());
	for (const key of Object.keys(full)) expect(report.summary[key]).toHaveLength(16);
});

const subclass = {name: "Beacon Order", shortName: "Beacon", source: "Lamp", className: "Fighter", classSource: "PHB"};
const subclassFile = book => new File([JSON.stringify(book)], "classes.json");
const checkSubclasses = (...subclassReferenceFiles) => createBrowserCompatibilityReporter({subclassReferenceFiles});

test("the bundled class files identify direct TGTT parents without inferring another edition or source", async () => {
	const classes = Object.values(JSON.parse(readFileSync("data/class/index.json"))).map(file => `data/class/${file}`);
	const {original, result} = await checkReferenceParity("homebrew/TravelersGuidetoThelemar.json", {subclass: classes});
	expect(original.summary.subclassReferenceFiles).toBeUndefined();
	expect(result.summary.subclassReferenceFiles).toHaveLength(15);
	expect(result.summary.subclassReferenceFiles).toContainEqual({file: "class-sidekick.json", records: 0, sources: []});
	expect(result.summary.findingsByCode).toEqual({
		...original.summary.findingsByCode,
		"unverified-copy": 42,
		"matched-subclass-parent": 137,
		"near-subclass-parent": 1,
		"unverified-subclass-source": 29,
	});
	expect(result.findings.filter(it => it.target !== "book:subclass")).toEqual(original.findings.filter(it => it.target !== "book:subclass"));
	const books = classes.map(file => JSON.parse(readFileSync(file)));
	const identity = row => ["name", "shortName", "source", "className", "classSource"].map(key => row[key].trim().toLowerCase());
	for (const match of result.findings.filter(it => it.code === "matched-subclass-parent")) {
		const i = match.matchedFileNumber - 1;
		expect(match.matchedFile).toBe(basename(classes[i]));
		expect(match.matchedPath).toMatch(/^\/subclass\/\d+$/);
		expect(identity(books[i].subclass[match.matchedPath.split("/")[2]])).toEqual(identity(match.reference));
		expect(match.disposition).toBe("unknown");
	}
	expect(result.findings.find(it => it.code === "near-subclass-parent")).toMatchObject({
		path: "/subclass/41/_copy",
		reference: {name: "Draconic Bloodline", source: "XPHB"},
		disposition: "blocked",
		candidateCount: 1,
		examples: [{file: "class-sorcerer.json", fileNumber: 13, path: "/subclass/20", identity: {name: "Draconic Sorcery", source: "XPHB"}, differingFields: ["name"]}],
	});
}, 60000);

test("subclass comparisons use the target, not inherited child names, aliases, other sources or a first winner", async () => {
	const dir = mkdtempSync(join(tmpdir(), "local-subclasses-"));
	const files = ["book", "one", "two"].map(name => join(dir, `${name}.json`));
	const copy = fields => ({source: "Home", className: "Wizard", classSource: "XPHB", _copy: {...subclass, ...fields}});
	const book = {
		_meta: {dependencies: {subclass: ["Other"]}},
		subclass: [
			copy({name: " beacon ORDER ", shortName: " beacon ", className: " FIGHTER ", classSource: " phb ", source: " LAMP "}),
			copy({source: "Other"}), copy({source: "Empty"}), copy({source: "Twin"}),
			copy({classSource: "XPHB"}), copy({shortName: "Light", className: "Wizard"}),
			copy({shortName: " "}), {...subclass, _copy: {...subclass, source: " lamp "}}, copy({name: "Lost", shortName: "Lost"}),
			{...subclass, nested: copy({})},
		],
		subclassFeature: [copy({})],
	};
	book.subclass[0]._copy._mod = {name: {mode: "replaceTxt", replace: "[", with: "changed"}};
	const twin = {...subclass, source: "Twin"};
	writeFileSync(files[0], JSON.stringify(book));
	writeFileSync(files[1], JSON.stringify({subclass: [{...subclass, _copy: {name: "Not followed"}}, twin]}));
	writeFileSync(files[2], JSON.stringify({_meta: {sources: [{json: "Empty"}]}, subclass: [twin, twin]}));
	try {
		const {result} = await checkReferenceParity(files[0], {subclass: files.slice(1)});
		const copies = result.findings.filter(it => it.target === "book:subclass" && it.path.endsWith("/_copy"));
		expect(copies).toMatchObject([
			{code: "matched-subclass-parent", matchedFile: "one.json", matchedFileNumber: 1, matchedPath: "/subclass/0", disposition: "unknown"},
			{code: "unverified-subclass-source", disposition: "unknown"},
			{code: "missing-subclass-parent", disposition: "blocked"},
			{code: "ambiguous-subclass-parent", disposition: "blocked", candidateCount: 3, examples: [{file: "one.json", path: "/subclass/1"}, {file: "two.json", path: "/subclass/0"}]},
			{code: "near-subclass-parent", examples: [{identity: subclass, differingFields: ["classSource"]}]},
			{code: "near-subclass-parent", examples: [{identity: subclass, differingFields: ["shortName", "className"]}]},
			{code: "incomplete-subclass-parent", disposition: "blocked"},
			{code: "self-subclass-parent", disposition: "blocked"},
			{code: "missing-subclass-parent", disposition: "blocked"},
		]);
		expect(copies.slice(1).every(it => !it.matchedPath)).toBe(true);
		expect(result.findings).toContainEqual(expect.objectContaining({code: "unverified-copy", path: "/subclassFeature/0/_copy"}));
		expect(result.findings).toContainEqual(expect.objectContaining({code: "unverified-dependency", path: "/_meta/dependencies/subclass/0"}));
	} finally {
		for (const file of files) unlinkSync(file);
		rmdirSync(dir);
	}
}, 30000);

test("near evidence stays bounded, source-qualified and detached across reports", async () => {
	const rows = Array.from({length: 20}, (_, i) => ({...subclass, name: `Beacon ${i}`}));
	const inspect = await checkSubclasses(subclassFile({subclass: [{...subclass, source: "Other"}, ...rows]}));
	const book = {subclass: [{source: "Home", _copy: subclass}]};
	const near = () => inspect(book).findings.find(it => it.code === "near-subclass-parent");
	const result = near();
	expect(result).toMatchObject({candidateCount: 20, examples: [{identity: rows[0], path: "/subclass/1"}, {identity: rows[1], path: "/subclass/2"}]});
	result.examples[0].identity.name = "Changed";
	expect(near().examples[0].identity).toEqual(rows[0]);
});

test("subclass limits count whole files and preflight separate byte and file budgets before reading", async () => {
	const empty = subclassFile({subclass: []});
	const mib = 1024 * 1024;
	const sized = n => new File([empty, " ".repeat(n - empty.size)], "padded.json");
	const full = [sized(5 * mib), sized(3 * mib - 22 * empty.size), ...Array(22).fill(empty)];
	const inspect = await createBrowserCompatibilityReporter({subclassReferenceFiles: full, spellReferenceFiles: [subclassFile({spell: []})]});
	expect(inspect(ordinary()).summary.subclassReferenceFiles).toHaveLength(24);
	const unreadable = new File(["{"], "not-read.json");
	await expect(checkSubclasses(unreadable, ...full)).rejects.toThrow(/24 subclass reference/);
	await expect(checkSubclasses(unreadable, sized(5 * mib), sized(3 * mib))).rejects.toThrow(/8 MiB/);
	await expect(checkSubclasses(sized(5 * mib + 1))).rejects.toThrow(/5 MiB/);
	const collections = n => subclassFile({subclass: [], ...Object.fromEntries(Array.from({length: n - 1}, (_, i) => [`list${i}`, []]))});
	await checkSubclasses(collections(100), collections(100));
	await expect(checkSubclasses(collections(100), collections(100), empty)).rejects.toThrow(/200 collections/);
	await expect(checkSubclasses(collections(101))).rejects.toThrow(/100 collections/);
	const records = n => subclassFile({subclass: [], item: Array(n).fill({})});
	await checkSubclasses(records(2500), records(2500));
	await expect(checkSubclasses(records(2500), records(2501))).rejects.toThrow(/5,000 records/);
	const fields = n => subclassFile({subclass: [], note: {values: Array(n - 3).fill(0)}});
	await checkSubclasses(fields(125000), fields(35000));
	await expect(checkSubclasses(fields(125000), fields(35001))).rejects.toThrow(/160,000 fields/);
	await expect(checkSubclasses(fields(125001))).rejects.toThrow(/125,000 fields/);
	const nested = n => subclassFile({subclass: [], deep: Array.from({length: n}).reduce(value => [value], 0)});
	await checkSubclasses(nested(50));
	await expect(checkSubclasses(nested(51))).rejects.toThrow(/50 nested levels/);
});

test("invalid subclass inputs fail the whole selection in Node and the browser", async () => {
	const dir = mkdtempSync(join(tmpdir(), "invalid-subclasses-"));
	const path = join(dir, "bad.json");
	const good = "data/class/class-ranger.json";
	try {
		writeFileSync(path, "{}");
		await expect(createCompatibilityReporter({subclassReferencePaths: [dir]})).rejects.toThrow(/local subclass reference file/);
		for (const [value, error] of [
			["{", /Invalid JSON/], ["{\"subclass\":[],\"bad\":1e999}", /number/],
			[{spell: []}, /\/subclass/], [{class: [], subclass: {}}, /\/subclass/],
			[{async: {}, subclass: []}, /site backup/], [{format: "thelemar.item-pack", subclass: []}, /not a master/],
			[{subclass: [null]}, /\/subclass\/0/], [{subclass: [{...subclass, classSource: 2014}]}, /classSource/],
		]) {
			const text = typeof value === "string" ? value : JSON.stringify(value);
			writeFileSync(path, text);
			await expect(checkSubclasses(new File([readFileSync(good)], basename(good)), new File([text], "bad.json"))).rejects.toThrow(error);
			const cli = spawnSync(process.execPath, ["packages/thelemar-content/cli.js", good, "--subclass-reference", good, "--subclass-reference", path], {encoding: "utf8"});
			expect(cli.status).toBe(1);
			expect(cli.stdout).toBe("");
			expect(cli.stderr).toMatch(error);
			expect(cli.stderr).toMatch(/Subclass reference bad.json/);
		}
	} finally {
		unlinkSync(path);
		rmdirSync(dir);
	}
});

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
	expect(records.filter(it => it.disposition === "blocked")).toHaveLength(scenesPath ? 572 : 529);
	expect(records.filter(it => it.disposition === "unknown")).toHaveLength(scenesPath ? 1087 : 1130);
	expect(result.schemaStatus).toBe(scenesPath ? "invalid" : "unverified");
	expect(result.summary).toMatchObject({
		records: 1659,
		unsupportedCollections: {combatMethod: 321, itemMaterial: 128, itemUpgrade: 58, draconicResonance: 18, divineFavor: 4},
		recordsInUnsupportedCollections: 529,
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
	expect(records).toContainEqual(expect.objectContaining({identity: {name: "Shield Materials", source: "TGTT"}}));
	expect(result.entities["/classFeature/0"].identity).toMatchObject({name: "Specialties", className: "Fighter", classSource: "TGTT", level: 1});
	expect(result.entities["/classFeature/17"].identity).toMatchObject({name: "Specialties", className: "Fighter", classSource: "TGTT", level: 5});
}, 30000);
