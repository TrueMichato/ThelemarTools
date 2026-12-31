import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {parseArgs} from "node:util";
import {chromium, webkit} from "playwright";
import {createItemConverter} from "../index.js";

const scenesPath = process.env.THELEMAR_SCENES_SCHEMA;
if (!scenesPath) throw new Error("Set THELEMAR_SCENES_SCHEMA to the pinned local shared.json. No browser parity checks ran.");
const path = relative => fileURLToPath(new URL(relative, import.meta.url));
const example = JSON.parse(readFileSync(path("../examples/road-token.json")));
const beacon = JSON.parse(readFileSync(path("../examples/beacon-blade.json")));
const bookPath = path("../../../homebrew/TravelersGuidetoThelemar.json");
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const spells = ["phb", "xphb", "ai", "xge", "tce", "llk"].map(id => path(`../../../data/spells/spells-${id}.json`));
const classIndex = path("../../../data/class/index.json");
const classes = Object.values(JSON.parse(readFileSync(classIndex))).map(file => path(`../../../data/class/${file}`));
const {values} = parseArgs({options: {"subclass-reference": {type: "string", multiple: true}, "class-reference": {type: "string"}}});
const extra = values["subclass-reference"] ?? [];
if (extra.length && extra.length !== 8) throw new Error("Supply all eight public sample files explicitly or omit the external sample.");
const parents = {race: path("../../../data/races.json"), item: path("../../../data/items.json")};
if (values["class-reference"]) parents.class = values["class-reference"];
const inputs = new Map([bookPath, ...spells, ...classes, ...extra, ...Object.values(parents)].map(file => [file, digest(readFileSync(file))]));
const cases = [
	{spellFiles: [], subclassFiles: [], pinned: true},
	{spellFiles: spells, subclassFiles: [], pinned: true},
	{spellFiles: [], subclassFiles: classes, pinned: false},
	{spellFiles: spells, subclassFiles: classes, pinned: true},
	{spellFiles: spells, subclassFiles: [...classes, ...extra], pinned: true, references: parents},
];
if (extra.length) {
	for (const pinned of [false, true]) cases.push({spellFiles: spells, subclassFiles: [...classes, ...extra], pinned});
}
const inspections = cases.map(({spellFiles, subclassFiles, pinned, references = {}}) => {
	const args = [path("../cli.js"), bookPath,
		...spellFiles.flatMap(file => ["--spell-reference", file]), ...subclassFiles.flatMap(file => ["--subclass-reference", file]),
		...Object.entries(references).flatMap(([kind, file]) => [`--${kind}-reference`, file])];
	if (pinned) args.push("--scenes", scenesPath);
	const cli = spawnSync(process.execPath, args, {maxBuffer: 8 * 1024 * 1024});
	assert.equal(cli.status, pinned ? 1 : 2, cli.stderr.toString());
	const report = JSON.parse(cli.stdout);
	const codes = report.summary.findingsByCode;
	const extended = subclassFiles.length === 23;
	const near = extended ? 6 : subclassFiles.length ? 1 : 0;
	assert.equal(report.schemaStatus, pinned ? "invalid" : "unverified");
	assert.equal(codes["matched-spell-parent"], spellFiles.length ? 24 : undefined);
	assert.equal(codes["matched-subclass-parent"], extended ? 161 : subclassFiles.length ? 137 : undefined);
	assert.equal(codes["unverified-subclass-source"], subclassFiles.length === 15 ? 29 : undefined);
	let unchecked = 209 - (spellFiles.length ? 24 : 0) - (subclassFiles.length ? 167 : 0);
	for (const [kind, n] of Object.entries({race: 15, item: 2, class: 1})) {
		assert.equal(codes[`matched-${kind}-parent`], references[kind] ? n : undefined);
		if (references[kind]) unchecked -= n;
	}
	assert.equal(codes["unverified-copy"] ?? 0, unchecked);
	assert.equal(codes["unverified-dependency"], 38);
	assert.equal(codes["brew-schema"], 112);
	assert.equal(Object.values(report.entities).filter(it => it.identity && it.disposition === "blocked").length, (pinned ? 572 : 529) + near);
	const differences = report.findings.filter(it => it.code === "near-subclass-parent");
	assert.equal(differences.length, near);
	for (const [i, finding] of differences.entries()) {
		assert.equal(finding.candidateCount, 1);
		assert.deepEqual(finding.examples[0].differingFields, [i ? "classSource" : "name"]);
		assert.equal(finding.examples[0].identity.source, finding.reference.source);
	}
	return {spellFiles, subclassFiles, references, pinned, expected: digest(cli.stdout)};
});
const failures = [
	{files: [classes[0], classIndex], message: "Expected a subclass array at /subclass."},
	{files: Array(25).fill(classes[0]), message: "Choose up to 24 subclass reference files"},
	{files: Array(7).fill(bookPath), message: "8 MiB"},
];
for (const {files, message} of failures) {
	const cli = spawnSync(process.execPath, [path("../cli.js"), bookPath, ...files.flatMap(file => ["--subclass-reference", file])]);
	assert.equal(cli.status, 1);
	assert.equal(cli.stdout.length, 0);
	assert.ok(cli.stderr.toString().includes(message), cli.stderr.toString());
}
const node = await createItemConverter({scenesPath});
const master = node.importItems(example);
const blade = node.convertToV3(beacon);
const preview = node.exportItems(master);
assert.equal(preview.report.schemaStatus, "valid", "Unverified target. No browser parity checks ran.");
const approvedOmissions = preview.report.findings.map(it => it.approval);
const pair = node.exportItems(master, {approvedOmissions});
assert.equal(pair.report.blocked, false);

for (const type of [chromium, webkit]) {
	const browser = await type.launch();
	try {
		const page = await browser.newPage();
		const unexpected = [];
		await page.route("**/*", route => {
			const request = route.request();
			if (request.method() === "GET" && request.url() === "http://localhost/") {
				return route.fulfill({contentType: "text/html", body: `<input id="brew" type="file" webkitdirectory multiple><input id="scenes" type="file"><input id="book" type="file"><input id="spells" type="file" multiple><input id="subclasses" type="file" multiple><input id="race" type="file"><input id="item" type="file"><input id="class" type="file">`});
			}
			if (request.method() === "GET" && request.url() === "http://localhost/js/itempack/itempack-engine.js") {
				return route.fulfill({contentType: "text/javascript", path: path("../../../js/itempack/itempack-engine.js")});
			}
			unexpected.push(`${request.method()} ${request.url()}`);
			return route.abort();
		});
		await page.goto("http://localhost/");
		await page.locator("#brew").setInputFiles(path("../../../node_modules/5etools-utils/schema/brew"));
		await page.locator("#scenes").setInputFiles(scenesPath);
		await page.locator("#book").setInputFiles(bookPath);
		for (const {spellFiles, subclassFiles, references, expected, pinned} of inspections) {
			await page.locator("#spells").setInputFiles(spellFiles);
			await page.locator("#subclasses").setInputFiles(subclassFiles);
			for (const kind of ["race", "item", "class"]) await page.locator(`#${kind}`).setInputFiles(references[kind] ?? []);
			const inspection = await page.evaluate(async pinned => {
				const {createBrowserCompatibilityReporter, readJsonFile} = await import("/js/itempack/itempack-engine.js");
				const brewFiles = document.querySelector("#brew").files;
				const scenesFile = pinned ? document.querySelector("#scenes").files[0] : undefined;
				const [file] = document.querySelector("#book").files;
				const spellReferenceFiles = document.querySelector("#spells").files;
				const subclassReferenceFiles = document.querySelector("#subclasses").files;
				const raceReferenceFiles = document.querySelector("#race").files;
				const itemReferenceFiles = document.querySelector("#item").files;
				const classReferenceFiles = document.querySelector("#class").files;
				const inspect = await createBrowserCompatibilityReporter({brewFiles, scenesFile, spellReferenceFiles, subclassReferenceFiles, raceReferenceFiles, itemReferenceFiles, classReferenceFiles});
				const book = await readJsonFile(file);
				const before = JSON.stringify(book);
				const report = inspect(book);
				const bytes = new TextEncoder().encode(`${JSON.stringify(report, null, 2)}\n`);
				const hash = await crypto.subtle.digest("SHA-256", bytes);
				return {unchanged: before === JSON.stringify(book), hash: Array.from(new Uint8Array(hash))};
			}, pinned);
			assert.equal(inspection.unchanged, true);
			assert.equal(Buffer.from(inspection.hash).toString("hex"), expected, `Browser report differs from CLI with ${spellFiles.length} spell files, ${subclassFiles.length} subclass files, pinned=${pinned}.`);
		}
		for (const {files, message} of failures) {
			await page.locator("#subclasses").setInputFiles(files);
			await assert.rejects(page.evaluate(async () => {
				const {createBrowserCompatibilityReporter} = await import("/js/itempack/itempack-engine.js");
				await createBrowserCompatibilityReporter({subclassReferenceFiles: document.querySelector("#subclasses").files});
			}), error => error.message.includes(message));
		}
		for (const [file, before] of inputs) assert.equal(digest(readFileSync(file)), before);
		const result = await page.evaluate(async ({example, master, approvedOmissions, beacon, blade}) => {
			const {createBrowserItemConverter, readJsonFile, jsonBlob} = await import("/js/itempack/itempack-engine.js");
			const brewFiles = document.querySelector("#brew").files;
			const [scenesFile] = document.querySelector("#scenes").files;
			const c = await createBrowserItemConverter({brewFiles, scenesFile});
			const imported = await c.openItems(await readJsonFile(jsonBlob(example)));
			const pack = await c.openItems(master);
			const preview = await c.exportItems(pack);
			const pending = c.exportItems(pack, {approvedOmissions});
			pack.item[1].base.name = "Changed while hashing";
			const pair = await pending;
			const file = jsonBlob(pair.portable);
			const portable = await readJsonFile(file);
			portable.item.reverse();
			const restored = await c.restoreItems(portable, await readJsonFile(jsonBlob(pair.companion)));
			const v2 = await c.convertToV2(restored);
			const draft = structuredClone(v2);
			const ref = {name: "Waypost Echo", source: "DemoSample"};
			draft.native.draconicResonance = [{id: c.newId(), value: {...ref, kind: "safety", domain: "Wayfinding", entries: ["Keep the direction — 北."]}}];
			draft.item[1].native.material.resonance = ref;
			const native = await c.openItems(await readJsonFile(jsonBlob(await c.editItems(v2, draft))));
			const echo = await c.exportItems(native, {approvedOmissions});
			const copy = await c.convertToV3(native);
			const importedBlade = await c.convertToV3(await readJsonFile(jsonBlob(beacon)));
			const edited = structuredClone(blade);
			edited.native.itemUpgrade[0].value.name = "Clearer Sight";
			edited.native.itemUpgrade.reverse();
			edited.item[0].native.appliedUpgrades.reverse();
			const saved = await c.openItems(await readJsonFile(jsonBlob(await c.editItems(blade, edited))));
			const v3 = await c.exportItems(saved, {approvedOmissions});
			const redirect = structuredClone(saved);
			redirect.item[0].native.appliedUpgrades[1] = {name: "Clear Sight", source: "OtherDemo"};
			let refusal;
			try {
				await c.openItems(await readJsonFile(jsonBlob(redirect)));
			} catch (error) {
				refusal = error.message;
			}
			const wrong = await createBrowserItemConverter({brewFiles, scenesFile: new File(["{}"], "shared.json")});
			const mismatch = await wrong.exportItems(restored, {approvedOmissions});
			return {imported, preview, pair, bytes: await file.text(), restored, native, echo, mismatch, copy, importedBlade, saved, v3, refusal};
		}, {example, master, approvedOmissions, beacon, blade});
		assert.equal(result.imported.provenance.sha256, master.provenance.sha256);
		assert.notEqual(result.imported.item[0].id, master.item[0].id);
		assert.deepEqual(result.preview, preview);
		assert.deepEqual(result.pair, pair);
		assert.equal(createHash("sha256").update(result.bytes).digest("hex"), "78e2ab5e2732431b4fd210765753a4da48f84c031befe67b06c6a23128ae5505");
		assert.deepEqual(result.restored, master);
		assert.deepEqual(result.echo, node.exportItems(node.openItems(result.native), {approvedOmissions}));
		assert.equal(result.echo.report.gameplayStatus, "illegal");
		assert.equal(result.echo.report.dependencyStatus, "resolved");
		assert.deepEqual(Object.keys(result.echo), ["report"]);
		assert.deepEqual(node.openItems(result.copy).item, result.native.item);
		assert.deepEqual(result.importedBlade.provenance, blade.provenance);
		assert.equal(node.openItems(result.importedBlade).dependencies.length, 6);
		assert.equal(result.saved.item[0].native.appliedUpgrades[1].name, "Clearer Sight");
		assert.deepEqual(result.v3, node.exportItems(node.openItems(result.saved)));
		assert.deepEqual(Object.keys(result.v3), ["report"]);
		assert.equal(result.v3.report.dependencyStatus, "resolved");
		assert.equal(result.v3.report.dependencies.find(link => link.path === "/item/0/native/appliedUpgrades/1").to, blade.native.itemUpgrade[0].id);
		assert.match(result.refusal, /stale/);
		assert.deepEqual(Object.keys(result.mismatch), ["report"]);
		assert.equal(result.mismatch.report.schemaStatus, "unverified");
		assert.ok(result.mismatch.report.findings.some(it => it.reason.includes("Unexpected plutonium-scenes SHA-256")));
		assert.deepEqual(unexpected, []);
		process.stdout.write(`${type.name()} engine only: complete TGTT reports match CLI, with and without scenes. 24 spell matches; 15 class files: 137 exact, 1 near, 29 links to sources not supplied. ${extra.length ? "23 files: 161 exact, 6 near." : "External sample not supplied; 23-file check skipped."} 15 species and 2 item matches; ${parents.class ? "1 class match" : "no class file supplied; class link unchecked"}. 38 dependencies still unverified. Invalid shape, count and byte limits rejected. Inputs unchanged; Node parity, approved pair, reorder/restore, v2 no-slot, v3 rename/reorder, redirected assignment and wrong schema pin passed. No external requests. Not a UI or stock display test.\n`);
	} finally {
		await browser.close();
	}
}
