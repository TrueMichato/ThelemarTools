import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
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
const inspections = [[], spells].map(files => {
	const args = [path("../cli.js"), bookPath, "--scenes", scenesPath, ...files.flatMap(file => ["--spell-reference", file])];
	const cli = spawnSync(process.execPath, args, {maxBuffer: 8 * 1024 * 1024});
	assert.equal(cli.status, 1, cli.stderr.toString());
	const report = JSON.parse(cli.stdout);
	assert.equal(report.schemaStatus, "invalid");
	assert.equal(report.summary.findingsByCode["matched-spell-parent"], files.length ? 24 : undefined);
	return {files, expected: digest(cli.stdout)};
});
const original = digest(readFileSync(bookPath));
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
				return route.fulfill({contentType: "text/html", body: `<input id="brew" type="file" webkitdirectory multiple><input id="scenes" type="file"><input id="book" type="file"><input id="spells" type="file" multiple>`});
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
		for (const {files, expected} of inspections) {
			await page.locator("#spells").setInputFiles(files);
			const inspection = await page.evaluate(async () => {
				const {createBrowserCompatibilityReporter, readJsonFile} = await import("/js/itempack/itempack-engine.js");
				const brewFiles = document.querySelector("#brew").files;
				const [scenesFile] = document.querySelector("#scenes").files;
				const [file] = document.querySelector("#book").files;
				const spellReferenceFiles = document.querySelector("#spells").files;
				const inspect = await createBrowserCompatibilityReporter({brewFiles, scenesFile, spellReferenceFiles});
				const book = await readJsonFile(file);
				const before = JSON.stringify(book);
				const report = inspect(book);
				return {unchanged: before === JSON.stringify(book), output: `${JSON.stringify(report, null, 2)}\n`};
			});
			assert.equal(inspection.unchanged, true);
			assert.equal(digest(readFileSync(bookPath)), original);
			assert.equal(digest(inspection.output), expected, `Browser report differs from CLI with ${files.length} spell files.`);
		}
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
		process.stdout.write(`${type.name()} engine only: complete TGTT report matches CLI with and without the 24 spell parent matches, input unchanged; Node parity, approved pair, reorder/restore, v2 no-slot, v3 rename/reorder, redirected assignment and wrong schema pin passed. No external requests. Not a UI or stock display test.\n`);
	} finally {
		await browser.close();
	}
}
