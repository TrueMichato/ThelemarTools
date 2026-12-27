import {execFileSync} from "node:child_process";
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {expect, test} from "@jest/globals";
import {createBrowserItemConverter, jsonBlob, readJsonFile} from "../../../js/itempack/itempack-engine.js";

const example = () => JSON.parse(readFileSync(new URL("../examples/road-token.json", import.meta.url)));

test("the editor receives the current self-contained bundle, with no external target data", () => {
	execFileSync(process.execPath, [fileURLToPath(new URL("../build-browser.mjs", import.meta.url)), "--check"]);
});

test("the omission notice names a material with or without its optional role", async () => {
	const c = await createBrowserItemConverter();
	const pack = await c.openItems(example());
	const notice = async () => (await c.exportItems(pack)).report.findings.find(it => it.path === "/item/1/material").reason;
	expect(await notice()).toContain("Iron focus is absent");
	delete pack.item[1].native.material.role;
	expect(await notice()).toContain("Iron is absent");
});

test("native work survives absent or mismatched local assets but no omission releases a pair", async () => {
	const file = new File(["not a schema"], "homebrew.json");
	const book = example();
	book.item[0]._versions = [{name: "Other", source: "DemoSample"}];
	book.item[1].entries.push("Keep <b>literal</b> and {@i tags} even without schemas.");
	for (const options of [{}, {brewFiles: [file], scenesFile: file}]) {
		const c = await createBrowserItemConverter(options);
		const v1 = await c.openItems(await readJsonFile(jsonBlob(book)));
		const {report} = await c.exportItems(v1);
		const approvedOmissions = report.findings.filter(it => it.approval).map(it => it.approval);
		expect(approvedOmissions).toHaveLength(2);
		const approved = await c.exportItems(v1, {approvedOmissions});
		expect(Object.keys(approved)).toEqual(["report"]);
		expect(approved.report).toMatchObject({blocked: true, schemaStatus: "unverified", dependencyStatus: "resolved"});
		expect(approved.report.findings).toContainEqual(expect.objectContaining({
			code: "unverified-profile",
			reason: expect.stringMatching(options.brewFiles ? /Unexpected brew schema set/ : /not supplied/),
			remedy: expect.stringMatching(/shared\.json/),
		}));
		expect(approved.report.fields).toContainEqual(expect.objectContaining({path: "/item/0/_versions", disposition: "blocked"}));
		expect(approved.report.fields).toContainEqual(expect.objectContaining({path: "/item/1/name", disposition: "unverified", remedy: expect.stringMatching(/pinned/)}));
		const v2 = await c.convertToV2(v1);
		const reopened = await c.openItems(await readJsonFile(jsonBlob(v2)));
		expect(reopened).toEqual(v2);
		expect(reopened.item[1].base.entries).toEqual(book.item[1].entries);
		reopened.dependencies.pop();
		await expect(c.openItems(reopened)).rejects.toThrow(/missing endpoint/);
		await expect(c.exportItems(reopened)).rejects.toThrow(/missing endpoint/);
	}
});

test("file reads reject bad bytes, syntax, overflow and unsupported roots rather than losing input", async () => {
	await expect(readJsonFile(new Blob([new Uint8Array([34, 255, 34])]))).rejects.toThrow();
	await expect(readJsonFile(new Blob(["{"]))).rejects.toThrow();
	await expect(readJsonFile(new Blob(["{\"value\":1e999}"]))).rejects.toThrow(/number/);
	const c = await createBrowserItemConverter();
	const mixed = {...example(), spell: [{name: "Other", source: "DemoSample"}]};
	await expect(c.openItems(mixed)).rejects.toThrow(/spell/);
	expect(mixed.item[1].material).toEqual(example().item[1].material);
});

test("offline v3 snapshots both inputs before Web Crypto yields and cannot emit a pair", async () => {
	const c = await createBrowserItemConverter();
	const {itemUpgrade, ...slice} = JSON.parse(readFileSync(new URL("../examples/beacon-blade.json", import.meta.url)));
	const pending = c.convertToV3(slice, {definitions: {itemUpgrade}});
	slice.item[0].native = {lost: true};
	slice.item[0].appliedUpgrades.reverse();
	itemUpgrade[0].name = "Changed while hashing";
	const master = await c.openItems(await readJsonFile(jsonBlob(await pending)));
	expect(master.native.itemUpgrade[0].value.name).toBe("Clear Sight");
	expect(master.item[0].native.appliedUpgrades[0].name).toBe("Clear Sight");
	expect(master.item[0].base.native).toBeUndefined();
	const result = await c.exportItems(master);
	expect(Object.keys(result)).toEqual(["report"]);
	expect(result.report).toMatchObject({schemaStatus: "unverified", dependencyStatus: "resolved", formatVersion: 3});
	master.dependencies.find(it => it.role === "gemstone").to = master.native.itemUpgrade[1].id;
	await expect(c.openItems(await readJsonFile(jsonBlob(master)))).rejects.toThrow(/stale/);
});
