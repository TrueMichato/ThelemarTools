import {readFileSync} from "node:fs";
import {beforeAll, expect, test} from "@jest/globals";
import {BREW_TARGET, createItemConverter} from "../index.js";

const scenesPath = process.env.THELEMAR_SCENES_SCHEMA;
const pinned = scenesPath ? test : test.skip;
let converter;
beforeAll(async () => {
	converter = await createItemConverter({scenesPath});
}, 30000);

function example () {
	return JSON.parse(readFileSync(new URL("../examples/road-token.json", import.meta.url), "utf8"));
}

function standard () {
	const book = example();
	delete book.itemMaterial;
	delete book.item[1].material;
	return book;
}

function serialized (value) {
	return JSON.parse(JSON.stringify(value));
}

function approvals (pack) {
	return converter.exportItems(pack).report.findings.filter(it => it.code === "approval-required").map(it => it.approval);
}

function withEcho () {
	const master = converter.convertToV2(converter.openItems(example()));
	const draft = structuredClone(master);
	const ref = {name: "Waypost Echo", source: "DemoSample"};
	draft.native.draconicResonance = [{
		id: converter.newId(),
		value: {...ref, kind: "safety", domain: "Wayfinding", entries: ["Repeat the last direction."]},
	}];
	draft.item[1].native.material.resonance = ref;
	return converter.editItems(master, draft);
}

function expectBlocked (result, path, code) {
	expect(result.portable).toBeUndefined();
	expect(result.companion).toBeUndefined();
	expect(result.report.blocked).toBe(true);
	expect(result.report.findings).toContainEqual(expect.objectContaining({
		path, code, disposition: "blocked", reason: expect.any(String), remedy: expect.any(String),
	}));
}

test("only a verified profile can release files, independently of native checks", async () => {
	const offline = scenesPath ? await createItemConverter() : converter;
	const output = offline.exportItems(offline.importItems(standard()));
	expect(output.report.schemaStatus).toBe("unverified");
	expectBlocked(output, "", "unverified-profile");
}, 30000);

test("one editable source per field, qualified dependencies and explicit, edit-sensitive loss decisions", () => {
	const book = example();
	const pack = converter.importItems(book);
	expect(pack.item[1].base).toEqual(standard().item[1]);
	expect(pack.item[1].native).toEqual({material: book.item[1].material});
	expect(pack.provenance.inputFormat).toBe("thelemar-item-slice");
	const preview = converter.exportItems(pack);
	expectBlocked(preview, "/item/1/material", "approval-required");
	expectBlocked(preview, "/itemMaterial/0", "approval-required");
	expect(preview.report.dependencies).toEqual([
		expect.objectContaining({kind: "itemMaterial", from: pack.item[1].id, to: pack.native.itemMaterial[0].id}),
		expect.objectContaining({kind: "item", from: pack.item[2].id, to: pack.item[0].id}),
	]);
	const approvedOmissions = approvals(pack);
	pack.item[1].native.material.quantity = 2;
	expectBlocked(converter.exportItems(pack, {approvedOmissions}), "/item/1/material", "approval-required");
	expect(book).toEqual(example());
});

test("conversion is explicit, scoped and lossless, including opaque fields and unexpanded recipes", () => {
	const book = example();
	book.item[0]._versions = [{name: "Alternate", source: "DemoSample"}];
	book.item[0]["future/field~"] = {nested: [1, "unchanged"]};
	book.itemMaterial[0].future = {value: "keep"};
	book.combatMethod = [{name: "Leap", source: "DemoSample", unknown: true}];
	const original = converter.openItems(book);
	expect(original.formatVersion).toBe(1);
	const before = serialized(original);
	const master = converter.convertToV2(original);
	expect(master).toMatchObject({...before, formatVersion: 2, rulesVersion: expect.any(String), packId: expect.any(String)});
	expect(master.packId).not.toBe(converter.convertToV2(original).packId);
	expect(converter.openItems(serialized(master))).toEqual(master);
	expect(converter.exportItems(master)).toMatchObject({report: {blocked: true, structureStatus: "valid"}});
	master.item[0].base.entries.length = 0;
	expect(original).toEqual(before);
	expect(() => converter.convertToV2(master)).toThrow(/formatVersion|properties/);
	expect(() => converter.openItems({...book, spell: []})).toThrow(/spell/);
	expect(() => converter.openItems({...original, formatVersion: 3})).toThrow(/formatVersion/);
	expect(() => converter.openItems({...original, native: withEcho().native})).toThrow(/draconicResonance/);
});

test("source-qualified stable links survive reorder; no-slot gameplay and preview-only export are separate verdicts", () => {
	const master = withEcho();
	const id = master.native.draconicResonance[0].id;
	const from = master.item[1].id;
	master._meta.sources.push({json: "OtherBook", full: "Other Book", abbreviation: "OB", version: "2.0"});
	master.native.draconicResonance.unshift({id: converter.newId(), value: {...master.native.draconicResonance[0].value, source: "OtherBook"}});
	master.item.unshift(master.item.splice(1, 1)[0]);
	master.dependencies.reverse();
	const reopened = converter.openItems(serialized(master));
	expect(reopened.dependencies).toEqual(expect.arrayContaining([
		{from, kind: "draconicResonance", to: id},
		{from, kind: "itemMaterial", to: master.native.itemMaterial[0].id},
		{from: master.item[2].id, kind: "item", to: master.item[1].id},
	]));
	const result = converter.exportItems(reopened, {approvedOmissions: approvals(converter.importItems(example()))});
	expectBlocked(result, "/item/0/native/material/resonance", "unsupported-effect");
	expectBlocked(result, "/native/draconicResonance/1/value", "unsupported-effect");
	expectBlocked(result, "", "preview-only");
	expect(result.report).toMatchObject({
		structureStatus: "valid",
		dependencyStatus: "resolved",
		gameplayStatus: "illegal",
		displayStatus: "unverified",
		gameplayFindings: [{id: from, path: "/item/0/native/material/resonance", code: "missing-resonance-slot"}],
		schemaStatus: scenesPath ? "valid" : "unverified",
	});
	expect(result.report.dependencies).toContainEqual(expect.objectContaining({from, to: id, kind: "draconicResonance"}));
	expect(result.report.fields).toContainEqual(expect.objectContaining({path: "/native/draconicResonance/1/value/domain", disposition: "blocked", id}));
	expect(result.report.fields).toContainEqual(expect.objectContaining({path: "/item/0/native/material/role", disposition: "blocked", id: from}));
	expect(reopened).toEqual(master);
	reopened.native.itemMaterial[0].value.effects = [{type: "draconicResonanceSlot", count: 1}];
	expect(converter.exportItems(reopened).report).toMatchObject({gameplayStatus: "unverified", gameplayFindings: []});
});

test("v2 never emits a pair even without native assignments; unverified external books stay visible", () => {
	const book = standard();
	book._meta.dependencies = {item: ["DMG"]};
	const result = converter.exportItems(converter.convertToV2(converter.importItems(book)));
	expectBlocked(result, "", "preview-only");
	expectBlocked(result, "/_meta/dependencies/item/0", "unverified-dependency");
	expect(result.report.dependencyStatus).toBe("unverified");
	const plain = converter.convertToV2(converter.importItems(standard()));
	expectBlocked(converter.exportItems(plain), "", "preview-only");
});

test("v1 and v2 preserve upgrade and gemstone references without accepting definitions or inventing pins", () => {
	const book = JSON.parse(readFileSync(new URL("../examples/beacon-blade.json", import.meta.url)));
	const {itemUpgrade, draconicResonance, ...slice} = book;
	delete slice.item[0].material.resonance;
	expect(() => converter.openItems({...slice, itemUpgrade})).toThrow(/itemUpgrade/);
	const v1 = converter.importItems(slice);
	for (const master of [v1, converter.convertToV2(v1)]) {
		const reopened = converter.openItems(serialized(master));
		expect(reopened.item[0].native).toMatchObject({
			appliedUpgrades: slice.item[0].appliedUpgrades,
			socketedGemstones: slice.item[0].socketedGemstones,
		});
		const result = converter.exportItems(reopened);
		expectBlocked(result, master === v1 ? "/item/0/appliedUpgrades/1" : "/item/0/native/appliedUpgrades/1", "unresolved-reference");
		expect(result.report.dependencies.filter(link => link.kind === "itemUpgrade" && link.to)).toEqual([]);
		if (master === v1) continue;
		expect(master.dependencies.some(link => link.kind === "itemUpgrade")).toBe(false);
		reopened.native.draconicResonance = [{id: converter.newId(), value: draconicResonance[0]}];
		expect(() => converter.openItems(reopened)).toThrow(/page/);
	}
});

test.each([
	["missing pins", p => delete p.dependencies, /dependencies/],
	["missing pin", p => p.dependencies.pop(), /missing endpoint/],
	["duplicated pin", p => p.dependencies.push(p.dependencies[0]), /duplicate/],
	["foreign link", p => p.dependencies[0].packId = "other", /packId/],
	["changed endpoint", p => p.native.draconicResonance[0].id = "new", /stale/],
	["wrong kind", p => p.dependencies[0].kind = "item", /unexpected|stale/],
	["duplicate ID", p => p.item[0].id = p.native.draconicResonance[0].id, /Duplicate native ID/],
	["duplicate identity", p => p.native.itemMaterial.push({id: "second", value: {name: "IRON", source: "DemoSample"}}), /ambiguous/],
	["ambiguous source", p => p._meta.sources.push({json: "demosample"}), /ambiguous source/],
	["missing material", p => delete p.native.itemMaterial, /material/],
	["missing resonance", p => delete p.native.draconicResonance, /resonance/],
	["removed reference", p => delete p.item[1].native.material.resonance, /stale/],
	["unknown rules", p => p.rulesVersion = "other", /rulesVersion/],
	["unknown target", p => p.target = "other", /target/],
	["bad role", p => p.item[1].native.material.role = "ring", /role/],
	["incomplete definition", p => delete p.native.draconicResonance[0].value.domain, /domain/],
	["unexpected definition key", p => p.native.draconicResonance[0].value.bonusAc = "+9", /bonusAc/],
	["missing copy", p => p.item[2].base._copy.name = "Missing", /_copy/],
	["cycle", p => p.item[0].base._copy = {name: "Bright Token", source: "DemoSample"}, /Cyclic/],
])("reject %s on open and export without rewriting the master", (name, change, message) => {
	const master = withEcho();
	change(master);
	const before = serialized(master);
	expect(() => converter.openItems(master)).toThrow(message);
	expect(() => converter.exportItems(master)).toThrow(message);
	expect(master).toEqual(before);
});

test.each([1, 2])("editing v%i checks incoming links before changing names or accepting a replacement", version => {
	const master = version === 1 ? converter.importItems(example()) : withEcho();
	const draft = structuredClone(master);
	draft.native.itemMaterial[0].value.name = "Copper";
	expect(() => converter.editItems(master, draft)).toThrow(/material/);
	draft.native.itemMaterial.push({id: converter.newId(), value: {name: "Iron", source: "DemoSample"}});
	expect(() => converter.editItems(master, draft)).toThrow(/endpoint/);
	draft.item[1].native.material.name = "Copper";
	const renamed = converter.editItems(master, draft);
	expect(converter.openItems(renamed)).toEqual(renamed);
	expect(master.item[1].native.material.name).toBe("Iron");
	draft.item[0].id = "replacement";
	expect(() => converter.editItems(master, draft)).toThrow(/IDs/);
});

test("unrelated edits and extra or altered approvals invalidate the entire decision set", () => {
	const pack = converter.importItems(example());
	const approvedOmissions = approvals(pack);
	expectBlocked(converter.exportItems(pack, {approvedOmissions: [...approvedOmissions, "stale"]}), "", "stale-approval");
	expectBlocked(converter.exportItems(pack, {approvedOmissions: [approvedOmissions[0], `${approvedOmissions[1]}x`]}), "/itemMaterial/0", "approval-required");
	pack.item[0].base.entries.push("Another direction.");
	const changed = converter.exportItems(pack, {approvedOmissions});
	expectBlocked(changed, "/item/1/material", "approval-required");
	expectBlocked(changed, "/itemMaterial/0", "approval-required");
});

test("invalid composition, missing or ambiguous links and external dependencies cannot be approved away", () => {
	const pack = converter.importItems(example());
	const approvedOmissions = approvals(pack);
	const material = pack.item[1].native.material;
	material.role = "ring";
	expectBlocked(converter.exportItems(pack, {approvedOmissions}), "/item/1/material/role", "invalid-composition");
	material.role = "focus";
	material.source = "Elsewhere";
	expectBlocked(converter.exportItems(pack, {approvedOmissions}), "/item/1/material", "unresolved-reference");
	material.source = "DemoSample";
	pack.native.itemMaterial.push({id: "another", value: {name: "IRON", source: "DemoSample"}});
	expectBlocked(converter.exportItems(pack, {approvedOmissions}), "/item/1/material", "unresolved-reference");
	pack._meta.dependencies = {item: ["DMG"]};
	pack.item[2].base._copy.source = "DMG";
	const output = converter.exportItems(pack, {approvedOmissions});
	expectBlocked(output, "/_meta/dependencies/item/0", "unverified-dependency");
	expectBlocked(output, "/item/2/_copy", "unverified-copy");
});

test("a valid reprint UID does not prove the linked item is available", () => {
	const book = standard();
	book.item[0].reprintedAs = ["Missing item|DemoSample"];
	const result = converter.exportItems(converter.importItems(book));
	if (scenesPath) expect(result.report.schemaStatus).toBe("valid");
	expectBlocked(result, "/item/0/reprintedAs", "unverified-dependency");
});

test("copies require actual stock loader opt-in and cannot form cycles", () => {
	const book = standard();
	delete book._meta.internalCopies;
	expectBlocked(converter.exportItems(converter.importItems(book)), "/item/2/_copy", "unsupported-copy");
	book._meta.internalCopies = ["item"];
	book.item[0]._copy = {name: "Bright Token", source: "DemoSample"};
	expectBlocked(converter.exportItems(converter.importItems(book)), "/item/2/_copy", "unsupported-copy");
});

test("a schema-valid copy cannot introduce native mechanics indirectly or bypass unresolved link checks", () => {
	const book = standard();
	book.item[2]._copy._mod.material = {mode: "setProp", prop: "name", value: "Iron"};
	book.item[1].attachedSpells = ["Missing|DemoSample"];
	const result = converter.exportItems(converter.importItems(book));
	expectBlocked(result, "/item/2/_copy/_mod/material", "unsupported-copy");
	expectBlocked(result, "/item/1/attachedSpells", "unverified-dependency");
});

test("an unsupported combat method and a mechanical material remain native even after all offered omissions are approved", () => {
	const book = example();
	book.combatMethod = [{name: "Step Aside", source: "DemoSample", stamina: 2}];
	book.itemMaterial[0].bonusAc = "+1";
	book.itemMaterial[0]["effect/type~"] = "unknown";
	const pack = converter.importItems(book);
	const result = converter.exportItems(pack, {approvedOmissions: approvals(pack)});
	expectBlocked(result, "/combatMethod/0", "unsupported-effect");
	expectBlocked(result, "/itemMaterial/0/bonusAc", "unsupported-effect");
	expectBlocked(result, "/itemMaterial/0/effect~1type~0", "unsupported-effect");
	expect(result.report.fields).toContainEqual(expect.objectContaining({path: "/itemMaterial/0", disposition: "blocked"}));
	expect(result.report.fields).toContainEqual(expect.objectContaining({path: "/combatMethod/0/stamina", disposition: "blocked"}));
	expect(pack.native.combatMethod[0].value).toEqual(book.combatMethod[0]);
});

test("unknown nested fields and _versions survive intact but cannot be silently stripped for the pinned target", () => {
	const book = standard();
	book.item[0].entries[0]["new/field~"] = {data: 1};
	book.item[1]._versions = [{name: "Far Token", source: "DemoSample"}];
	const pack = converter.importItems(book);
	const result = converter.exportItems(pack);
	expectBlocked(result, "/item/0/entries/0/new~1field~0", "brew-schema");
	expectBlocked(result, "/item/1/_versions", "brew-schema");
	expect(result.report.schemaStatus).toBe(scenesPath ? "invalid" : "unverified");
	expect(serialized(pack).item.map(it => it.base)).toEqual(book.item);
});

test("refuse out-of-scope books, unknown formats or targets, double authorship, and duplicate or ambiguous IDs", () => {
	expect(() => converter.importItems({...example(), spell: []})).toThrow(/spell/);
	const pack = converter.importItems(example());
	expect(() => converter.exportItems({...pack, formatVersion: 0})).toThrow(/formatVersion/);
	expect(() => converter.exportItems({...pack, target: "other"})).toThrow(/target/);
	const duplicate = serialized(pack);
	duplicate.item[2].id = pack.item[0].id;
	expect(() => converter.exportItems(duplicate)).toThrow(/Duplicate native ID/);
	pack.item[1].base.material = pack.item[1].native.material;
	expect(() => converter.exportItems(pack)).toThrow(/composition must live only in native/);
	const book = standard();
	book.item[2].name = "ROAD TOKEN";
	expectBlocked(converter.exportItems(converter.importItems(book)), "/item/2/name", "ambiguous-identity");
});

pinned.each(["classic", "one"])("standard %s → native → standard retains original recipes, tags, edition and source version", edition => {
	const book = standard();
	book._meta.edition = edition;
	const pack = serialized(converter.importItems(book));
	const {portable, report} = converter.exportItems(pack);
	expect(report).toMatchObject({blocked: false, schemaStatus: "valid", target: BREW_TARGET, findings: []});
	expect(report.fields.every(it => it.disposition === "exact")).toBe(true);
	expect(serialized(portable)).toEqual(book);
	portable.item[0].entries[0].entries.pop();
	expect(pack.item[0].base).toEqual(book.item[0]);
});

pinned("portable plus minimal companion restores stable IDs after JSON serialization, reorder and duplicate display names without doubling effects", () => {
	const book = example();
	book._meta.sources.push({json: "OtherBook", abbreviation: "OB", full: "Other Book", version: "2.0"});
	book.item.push({...standard().item[1], source: "OtherBook"});
	book.item[1].bonusAc = "+1";
	const pack = converter.importItems(book);
	const approvedOmissions = approvals(pack);
	const {portable, companion, report} = serialized(converter.exportItems(pack, {approvedOmissions}));
	expect(report.schemaStatus).toBe("valid");
	expect(report.fields).toContainEqual(expect.objectContaining({path: "/item/1", disposition: "preserved-outside"}));
	expect(report.fields).toContainEqual(expect.objectContaining({path: "/item/1/bonusAc", disposition: "exact"}));
	expect(report.fields).toContainEqual(expect.objectContaining({id: pack.item[1].id, path: "/item/1/material/role", disposition: "preserved-outside"}));
	expect(report.fields).toContainEqual(expect.objectContaining({path: "/item/2/_copy/_mod/entries/items/0", disposition: "exact"}));
	expect(Object.keys(portable).sort()).toEqual(["_meta", "item"]);
	expect(portable.item[1]).toEqual({...standard().item[1], bonusAc: "+1"});
	expect(JSON.stringify(companion)).not.toMatch(/"entries"|"_copy"|"bonusAc"|"_meta"|"base"/);
	expect(JSON.stringify(portable)).not.toMatch(/"material"|"native"|"Iron"|thelemar\.item/);
	portable.item.reverse();
	portable.item[0] = Object.fromEntries(Object.entries(portable.item[0]).reverse());
	const restored = converter.restoreItems(portable, companion);
	expect(restored).toEqual(pack);
	const second = converter.exportItems(restored, {approvedOmissions});
	expect(second.companion).toEqual(companion);
	expect(second.portable.item[1]).toEqual(portable.item[2]);
	expect(converter.restoreItems(second.portable, second.companion)).toEqual(pack);
});

pinned("refuse missing, edited, extra, repeated or mismatched data rather than guessing a rejoin", () => {
	const pack = converter.importItems(example());
	const {portable, companion} = converter.exportItems(pack, {approvedOmissions: approvals(pack)});
	expect(() => converter.restoreItems(portable)).toThrow(/Missing companion/);
	const fresh = converter.importItems(portable);
	expect(fresh.item[1].native).toBeUndefined();
	expect(fresh.native).toEqual({});
	expect(fresh.item[1].id).not.toBe(pack.item[1].id);
	expect(() => converter.restoreItems(portable, {...companion, formatVersion: 0})).toThrow(/formatVersion/);
	expect(() => converter.restoreItems(portable, {...companion, target: "other"})).toThrow(/target/);
	const changed = serialized(portable);
	changed.item[0].entries[0].entries.push("New base text.");
	expect(() => converter.restoreItems(changed, companion)).toThrow(/Changed base.*brass token/);
	changed.item[0] = {...portable.item[0], name: "Renamed"};
	expect(() => converter.restoreItems(changed, companion)).toThrow(/Missing or repeated/);
	changed.item[0] = portable.item[1];
	expect(() => converter.restoreItems(changed, companion)).toThrow(/Ambiguous/);
	changed.item = [...portable.item, {...portable.item[0], name: "Extra"}];
	expect(() => converter.restoreItems(changed, companion)).toThrow(/Unmapped/);
	changed._meta.edition = "one";
	expect(() => converter.restoreItems(changed, companion)).toThrow(/_meta changed/);
	delete companion.item[1].native;
	expect(() => converter.restoreItems(portable, companion)).toThrow(/no longer restores/);
});
