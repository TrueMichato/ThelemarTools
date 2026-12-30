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

function beacon () {
	return JSON.parse(readFileSync(new URL("../examples/beacon-blade.json", import.meta.url), "utf8"));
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
	expect(() => converter.openItems({...original, formatVersion: 4})).toThrow(/formatVersion/);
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
	const {itemUpgrade, draconicResonance, ...slice} = beacon();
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

test("v3 is an explicit copy of a checked master, never a repair, downgrade or portable writer", () => {
	const v1 = converter.importItems(example());
	const v2 = withEcho();
	for (const original of [v1, v2]) {
		const before = serialized(original);
		const copy = converter.convertToV3(original);
		expect(copy).toMatchObject({
			formatVersion: 3,
			packId: expect.any(String),
			rulesVersion: expect.any(String),
			provenance: original.provenance,
			target: original.target,
			_meta: original._meta,
			item: original.item,
			native: original.native,
		});
		expect(copy.packId).not.toBe(original.packId);
		expect(copy.rulesVersion).not.toBe(original.rulesVersion);
		const result = converter.exportItems(copy, {approvedOmissions: approvals(v1)});
		expectBlocked(result, "", "preview-only");
		expect(result.report.dependencyStatus).toBe("resolved");
		if (original === v2) expect(result.report.gameplayFindings[0].code).toBe("missing-resonance-slot");
		expect(() => converter.convertToV3(copy)).toThrow(/formatVersion/);
		expect(() => converter.convertToV2(copy)).toThrow(/formatVersion|properties/);
		copy.item[0].base.entries.length = 0;
		expect(converter.openItems(original)).toEqual(before);
	}
	v2.dependencies.pop();
	expect(() => converter.convertToV3(v2)).toThrow(/missing endpoint/);
	const bare = converter.exportItems(converter.convertToV3(standard()));
	expectBlocked(bare, "", "preview-only");
	expect(bare.report.schemaStatus).toBe(scenesPath ? "valid" : "unverified");
});

test.each([1, 2])("supply missing local definitions on a v%i copy without changing the source or accepting book roots", version => {
	const {itemUpgrade, draconicResonance, ...slice} = beacon();
	delete slice.item[0].material.resonance;
	const extra = slice._meta.sources.pop();
	const v1 = converter.openItems(slice);
	const master = version === 1 ? v1 : converter.convertToV2(v1);
	const before = serialized(master);
	const options = {definitions: {itemUpgrade, draconicResonance}, sources: [extra]};
	expect(() => converter.convertToV3(master)).toThrow(/appliedUpgrades/);
	expect(() => converter.convertToV3(master, {definitions: options.definitions})).toThrow(/declared source/);
	expect(() => converter.convertToV3(master, {definitions: {...options.definitions, spell: []}})).toThrow(/spell/);
	expect(() => converter.convertToV3({...beacon(), race: []})).toThrow(/race/);
	expect(() => converter.openItems(beacon())).toThrow(/itemUpgrade|draconicResonance/);
	const copy = converter.convertToV3(master, options);
	expect(copy.item).toEqual(master.item);
	expect(copy._meta.sources).toEqual(beacon()._meta.sources);
	expect(copy.native.itemUpgrade.map(row => row.value)).toEqual(itemUpgrade);
	expect(copy.dependencies.filter(it => it.kind === "itemUpgrade")).toHaveLength(3);
	copy.native.itemUpgrade[0].value.name = "Not shared";
	expect(options.definitions.itemUpgrade).toEqual(beacon().itemUpgrade);
	expect(master).toEqual(before);
});

test("v3 pins survive reorder, rename, save and reload without rewriting namesakes, recipes, tags or opaque data", () => {
	const raw = beacon();
	raw.item.push({name: "Namesake", source: "OtherDemo", type: "M", appliedUpgrades: [{name: "Clear Sight", source: "OtherDemo"}]});
	raw.item[0]._versions = [{name: "Alt", source: "BeaconDemo", _mod: {"*": {mode: "replaceTxt", replace: "Clear Sight", with: "Bright"}}}];
	raw.item[0].appliedUpgrades[0].name = " clear SIGHT ";
	raw.itemUpgrade[0]["future/field~"] = {raw: [3, 1, 2]};
	raw.draconicResonance[0].entries.push({type: "list", items: ["Clear Sight", "{@b Home}"]});
	const before = serialized(raw);
	const master = converter.convertToV3(raw);
	const [blade, copy, other] = master.item;
	const [sight, edge, gem, namesake] = master.native.itemUpgrade;
	const pins = [
		{from: blade.id, kind: "itemMaterial", role: "material", to: master.native.itemMaterial[0].id},
		{from: blade.id, kind: "draconicResonance", role: "resonance", to: master.native.draconicResonance[0].id},
		{from: blade.id, kind: "itemUpgrade", role: "upgrade", to: sight.id},
		{from: blade.id, kind: "itemUpgrade", role: "upgrade", to: edge.id},
		{from: blade.id, kind: "itemUpgrade", role: "gemstone", to: gem.id},
		{from: copy.id, kind: "item", role: "copy", to: blade.id},
		{from: other.id, kind: "itemUpgrade", role: "upgrade", to: namesake.id},
	];
	expect(master.dependencies).toEqual(pins);
	const draft = serialized(master);
	draft.item[0].base.name = "North Blade";
	draft.native.itemUpgrade[0].value.name = "Sharp Sight";
	draft.native.itemUpgrade[2].value.source = "OtherDemo";
	draft.native.itemMaterial[0].value.name = "North Alloy";
	draft.native.draconicResonance[0].value.name = "North Echo";
	draft.item[0].native.appliedUpgrades.reverse();
	draft.item.reverse();
	draft.native.itemUpgrade.reverse();
	draft.dependencies.reverse();
	const saved = converter.editItems(master, draft);
	saved.dependencies.reverse();
	const reopened = converter.openItems(serialized(saved));
	expect(reopened.dependencies).toHaveLength(pins.length);
	expect(reopened.dependencies).toEqual(expect.arrayContaining(pins));
	expect(reopened.item[0]).toEqual(other);
	expect(reopened.item[1].base._copy).toEqual({...raw.item[1]._copy, name: "North Blade"});
	expect(reopened.item[2].base).toEqual({...blade.base, name: "North Blade", _versions: raw.item[0]._versions, entries: raw.item[0].entries});
	expect(reopened.item[2].native).toEqual({
		appliedUpgrades: [raw.item[0].appliedUpgrades[1], {name: "Sharp Sight", source: "BeaconDemo"}],
		socketedGemstones: [{name: "Path Light", source: "OtherDemo"}],
		material: {...raw.item[0].material, name: "North Alloy", resonance: {name: "North Echo", source: "BeaconDemo"}},
	});
	expect(reopened.native.draconicResonance[0].value).toEqual({...raw.draconicResonance[0], name: "North Echo"});
	expect(reopened.native.itemUpgrade.at(-1).value).toEqual({...raw.itemUpgrade[0], name: "Sharp Sight"});
	expect(draft.item[2].native.material.name).toBe("Beacon Alloy");
	expect(master.item[0].native.appliedUpgrades).toEqual(before.item[0].appliedUpgrades);
	expect(raw).toEqual(before);
	const result = converter.exportItems(reopened);
	expectBlocked(result, "/native/itemUpgrade/5/value", "unsupported-effect");
	expectBlocked(result, "/item/2/native/appliedUpgrades", "unsupported-effect");
	expect(result.report.fields).toContainEqual(expect.objectContaining({
		id: sight.id, path: "/native/itemUpgrade/5/value/future~1field~0/raw/0", disposition: "blocked", reason: expect.any(String), remedy: expect.any(String),
	}));
	expect(result.report.dependencies).toContainEqual(expect.objectContaining({...pins[2], path: "/item/2/native/appliedUpgrades/1"}));
	expect(result.report.dependencies).toContainEqual(expect.objectContaining({...pins[4], path: "/item/2/native/socketedGemstones/0"}));
});

test("v3 pins and renames both references on a two-resonance material", () => {
	const book = beacon();
	const first = book.draconicResonance[0];
	const second = {...first, name: "Storm Echo"};
	book.draconicResonance.push(second);
	book.itemMaterial[0].effects[0].count = 2;
	const refs = [first, second].map(({name, source}) => ({name, source}));
	book.item[0].material.resonance = refs;

	const master = converter.convertToV3(book);
	const pins = master.native.draconicResonance.map(({id}) => ({
		from: master.item[0].id, kind: "draconicResonance", role: "resonance", to: id,
	}));
	expect(master.dependencies.filter(link => link.role === "resonance")).toEqual(pins);
	const draft = serialized(master);
	draft.native.draconicResonance[1].value.name = "Thunder Echo";
	const reopened = converter.openItems(serialized(converter.editItems(master, draft)));
	expect(reopened.dependencies.filter(link => link.role === "resonance")).toEqual(pins);
	expect(reopened.item[0].native.material.resonance).toEqual([refs[0], {...refs[1], name: "Thunder Echo"}]);
	expect(converter.exportItems(reopened).report.dependencyStatus).toBe("resolved");
});

test("adding an upgrade, clearing it and selecting a different source require distinct edits", () => {
	const master = converter.convertToV3(beacon());
	const draft = serialized(master);
	const ref = {name: "Night Edge", source: "BeaconDemo"};
	draft.native.itemUpgrade.push({id: converter.newId(), value: {...ref, upgradeType: ["WU:1"]}});
	draft.item[0].native.appliedUpgrades.push(ref);
	const added = converter.editItems(master, draft);
	expect(added.dependencies.filter(it => it.role === "upgrade")).toHaveLength(3);
	const cleared = serialized(added);
	cleared.item[0].native.appliedUpgrades.shift();
	const next = converter.editItems(added, cleared);
	const replacement = serialized(next);
	replacement.item[0].native.appliedUpgrades.push({name: "Clear Sight", source: "OtherDemo"});
	const saved = converter.editItems(next, replacement);
	expect(saved.dependencies).toContainEqual({from: master.item[0].id, kind: "itemUpgrade", role: "upgrade", to: master.native.itemUpgrade[3].id});
	expect(saved.dependencies.some(it => it.to === master.native.itemUpgrade[0].id)).toBe(false);
});

test.each([
	["name-only reference", p => delete p.item[0].native.appliedUpgrades[0].source, /appliedUpgrades.*source/],
	["only a different source matches", p => p.item[0].native.appliedUpgrades[1].source = "OtherDemo", /appliedUpgrades.*No matching/],
	["missing definition", p => p.native.itemUpgrade.shift(), /appliedUpgrades/],
	["duplicate identity", p => p.native.itemUpgrade[1].value.name = " CLEAR sight ", /ambiguous/],
	["duplicate assignment after normalization", p => p.item[0].native.appliedUpgrades[1].name = "CLEAR SIGHT", /duplicate upgrade/],
	["gem in upgrade list", p => p.item[0].native.appliedUpgrades[1].name = "Path Light", /ordinary upgrade/],
	["upgrade in socket", p => p.item[0].native.socketedGemstones[0].name = "Fine Edge", /gemstone/],
	["two gemstones", p => p.item[0].native.socketedGemstones.push({name: "More", source: "BeaconDemo"}), /socketedGemstones/],
	["ambiguous type", p => p.native.itemUpgrade[0].value.upgradeType.push("GS:R"), /upgradeType/],
	["zero quantity", p => p.item[0].native.material.quantity = 0, /quantity/],
	["fractional quantity", p => p.item[0].native.material.quantity = 0.5, /quantity/],
	["unsafe quantity", p => p.item[0].native.material.quantity = Number.MAX_SAFE_INTEGER + 1, /quantity/],
	["paid cost", p => p.item[0].native.appliedUpgrades[0].costPaid = 10, /costPaid/],
	["gem runtime", p => p.native.itemUpgrade[2].value.runtime = {active: true}, /runtime/],
	["material degradation", p => p.item[0].native.material.degradationStacks = 1, /degradationStacks/],
	["charge balance", p => p.item[0].base.chargesCurrent = 1, /chargesCurrent/],
	["nested charge balance", p => p.item[0].base.charges = {current: 1, max: 3}, /charges\/current/],
	["projected snapshot", p => p.item[0].base._compositionRaw = {}, /_compositionRaw/],
	["cycle", p => p.item[0].base._copy = {name: "Keeper's Blade", source: "BeaconDemo"}, /Cyclic/],
	["redirect to a real namesake", p => p.item[0].native.appliedUpgrades[0].source = "OtherDemo", /stale/],
	["forged definition ID", p => p.native.itemUpgrade[1].id = "wrong", /stale/],
	["foreign pin", p => p.dependencies[2].to = p.native.itemUpgrade[3].id, /stale/],
	["wrong pin role", p => p.dependencies[3].role = "gemstone", /stale/],
	["duplicate pin after reorder", p => p.dependencies.reverse().push(p.dependencies[2]), /duplicate/],
	["removed pin", p => p.dependencies.splice(2, 1), /missing endpoint/],
])("v3 refuses %s on reopen and export, preserving the file", (name, change, error) => {
	const file = converter.convertToV3(beacon());
	change(file);
	const before = serialized(file);
	expect(() => converter.openItems(file)).toThrow(error);
	expect(() => converter.exportItems(file)).toThrow(error);
	expect(file).toEqual(before);
});

test.each([
	["assign a namesake after reorder", p => p.item[0].native.appliedUpgrades.reverse()[1].source = "OtherDemo", /endpoint/],
	["reclassify a linked gemstone as an ordinary upgrade", p => {
		p.native.itemUpgrade[2].value.upgradeType = ["WU:1"];
		p.item[0].native.appliedUpgrades.push(p.item[0].native.socketedGemstones[0]);
		delete p.item[0].native.socketedGemstones;
	}, /endpoint/],
	["forge both pin and assignment", p => {
		p.dependencies[2].to = p.native.itemUpgrade[3].id;
		p.item[0].native.appliedUpgrades[0].source = "OtherDemo";
	}, /dependencies/],
	["replace a row ID", p => p.native.itemUpgrade[1].id = "replacement", /IDs/],
	["swap definition IDs", p => {
		const [a, b] = p.native.itemUpgrade;
		[a.id, b.id] = [b.id, a.id];
	}, /transfer/],
	["remove an unlinked definition", p => p.native.itemUpgrade.pop(), /IDs/],
])("v3 refuses to %s when applying a draft", (name, change, error) => {
	const master = converter.convertToV3(beacon());
	const before = serialized(master);
	const draft = serialized(master);
	change(draft);
	expect(() => converter.editItems(master, draft)).toThrow(error);
	expect(master).toEqual(before);
});

test("v3 local matches are not proof of eligibility or prose effects", () => {
	const raw = beacon();
	raw.item[0].appliedUpgrades[0].name = "Wishful Edge";
	const master = converter.convertToV3(raw);
	const result = converter.exportItems(master);
	expect(result.report).toMatchObject({dependencyStatus: "resolved", gameplayStatus: "unverified", gameplayFindings: []});
	expect(result.report.caveats.join(" ")).toMatch(/prose/);
	expect(master.item[0].base.dmg1).toBe("1d6");
	expectBlocked(result, "/native/itemUpgrade/5/value", "unsupported-effect");
	raw.item[0].appliedUpgrades[0].name = "Harbor Lining";
	raw.itemMaterial[0].effects = [];
	const {report} = converter.exportItems(converter.convertToV3(raw));
	expect(report).toMatchObject({dependencyStatus: "resolved", gameplayStatus: "illegal"});
	expect(report.gameplayFindings).toEqual([
		expect.objectContaining({code: "missing-resonance-slot", path: "/item/0/native/material/resonance"}),
		expect.objectContaining({code: "incompatible-host", path: "/item/0/native/appliedUpgrades/0"}),
	]);
	raw.item[0].type = "G";
	expect(converter.exportItems(converter.convertToV3(raw)).report.gameplayFindings).toContainEqual(
		expect.objectContaining({code: "incompatible-host", path: "/item/0/native/socketedGemstones/0"}),
	);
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
	expect(() => converter.convertToV3(pack, {definitions: {itemMaterial: book.itemMaterial}})).toThrow(/ambiguous/);
	expect(converter.exportItems(pack, {approvedOmissions})).toEqual({portable, companion, report});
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
