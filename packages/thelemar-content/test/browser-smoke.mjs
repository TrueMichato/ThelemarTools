import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {chromium, webkit} from "playwright";
import {createItemConverter} from "../index.js";

const scenesPath = process.env.THELEMAR_SCENES_SCHEMA;
if (!scenesPath) throw new Error("Set THELEMAR_SCENES_SCHEMA to the pinned local shared.json. No browser parity checks ran.");
const path = relative => fileURLToPath(new URL(relative, import.meta.url));
const example = JSON.parse(readFileSync(path("../examples/road-token.json")));
const node = await createItemConverter({scenesPath});
const master = node.importItems(example);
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
				return route.fulfill({contentType: "text/html", body: `<input id="brew" type="file" webkitdirectory multiple><input id="scenes" type="file">`});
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
		const result = await page.evaluate(async ({example, master, approvedOmissions}) => {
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
			const wrong = await createBrowserItemConverter({brewFiles, scenesFile: new File(["{}"], "shared.json")});
			const mismatch = await wrong.exportItems(restored, {approvedOmissions});
			return {imported, preview, pair, bytes: await file.text(), restored, native, echo, mismatch};
		}, {example, master, approvedOmissions});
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
		assert.deepEqual(Object.keys(result.mismatch), ["report"]);
		assert.equal(result.mismatch.report.schemaStatus, "unverified");
		assert.ok(result.mismatch.report.findings.some(it => it.reason.includes("Unexpected plutonium-scenes SHA-256")));
		assert.deepEqual(unexpected, []);
		process.stdout.write(`${type.name()} engine only: Node parity, approved pair, reorder/restore, v2 no-slot refusal and wrong pin passed. No external requests. Not a UI or stock display test.\n`);
	} finally {
		await browser.close();
	}
}
