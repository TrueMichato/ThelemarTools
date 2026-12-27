import {canonical, checkPack, checkV2Envelope, identity, PACK, RULES_VERSION} from "./item-format.js";
import {ITEM_COMPOSITION_KEYS} from "./composition.js";

export function sourceBook (pack) {
	return {
		_meta: pack._meta,
		item: pack.item.map(({base, native}) => ({...base, ...native})),
		...Object.fromEntries(Object.entries(pack.native).map(([kind, rows]) => [kind, rows.map(row => row.value)])),
	};
}

export function masterPath (path) {
	return path
		.replace(/^\/(itemMaterial|combatMethod|draconicResonance)\/(\d+)/, "/native/$1/$2/value")
		.replace(/^(\/item\/\d+)\/([^/]+)/, (match, root, field) => `${root}/${ITEM_COMPOSITION_KEYS.includes(field) ? "native" : "base"}/${field}`);
}

function indexRecords (pack) {
	if (!Array.isArray(pack._meta.sources)) throw new TypeError("/_meta/sources: expected source declarations.");
	const sources = new Set();
	for (const [index, source] of pack._meta.sources.entries()) {
		const key = typeof source?.json === "string" && source.json.trim().toLowerCase();
		if (!key || sources.has(key)) throw new TypeError(`/_meta/sources/${index}: missing or ambiguous source declaration.`);
		sources.add(key);
	}
	const ids = new Map();
	for (const [kind, rows] of Object.entries({item: pack.item, ...pack.native})) {
		const names = new Set();
		for (const [index, row] of rows.entries()) {
			const path = `/${kind}/${index}`;
			const value = row.base ?? row.value;
			if (typeof value.name !== "string" || !value.name.trim() || !pack._meta.sources?.some(it => it.json === value.source)) {
				throw new TypeError(`${masterPath(path)}: expected a name and one declared source.`);
			}
			const key = identity(value);
			if (names.has(key)) throw new TypeError(`${masterPath(path)}: ambiguous ${kind} identity ${key}.`);
			names.add(key);
			ids.set(path, row.id);
		}
	}
	return ids;
}

function resolve (pack, inspectNative) {
	const ids = indexRecords(pack);
	const links = [];
	const copies = new Map();
	for (const {path, code, target, matchedPath, reason} of inspectNative(sourceBook(pack))) {
		if (code === "invalid-composition") throw new TypeError(`${masterPath(path)}: ${reason}`);
		const item = /^\/item\/\d+/.exec(path)?.[0];
		if (!item || !["book:item", "book:itemMaterial", "book:draconicResonance"].includes(target)) continue;
		const from = ids.get(item);
		const to = ids.get(matchedPath);
		if (code !== "matched-reference" || !from || !to) throw new TypeError(`${masterPath(path)}: ${reason}`);
		const kind = target.slice("book:".length);
		links.push({from, kind, to});
		if (kind === "item") copies.set(from, to);
	}
	const visited = new Set();
	for (const id of copies.keys()) {
		const chain = new Set();
		for (let next = id; copies.has(next) && !visited.has(next); next = copies.get(next)) {
			if (chain.has(next)) throw new TypeError(`Cyclic item copy at ${next}.`);
			chain.add(next);
		}
		for (const seen of chain) visited.add(seen);
	}
	return links;
}

function key ({from, kind}) {
	return JSON.stringify([from, kind]);
}

function checkPins (stored, resolved) {
	const expected = new Map(resolved.map(link => [key(link), link.to]));
	for (const [i, link] of stored.entries()) {
		if (expected.get(key(link)) !== link.to) throw new TypeError(`/dependencies/${i}: duplicate, stale or unexpected endpoint. Review the original assignment.`);
		expected.delete(key(link));
	}
	if (expected.size) throw new TypeError("/dependencies: missing endpoint. Restore the original pins.");
}

export function nativeItems ({inspectNative, newId, importItems}) {
	function checkMaster (pack) {
		if (pack?.formatVersion !== 2) return checkPack(pack);
		checkV2Envelope(pack);
		checkPins(pack.dependencies, resolve(pack, inspectNative));
	}

	function openItems (json) {
		if (!json || typeof json !== "object" || !Object.hasOwn(json, "format")) return importItems(json);
		if (json.format !== PACK) throw new TypeError(`Expected ${PACK}. A companion must be restored with its portable file.`);
		checkMaster(json);
		return structuredClone(json);
	}

	function convertToV2 (pack) {
		checkPack(pack);
		const out = {...structuredClone(pack), formatVersion: 2, packId: newId(), rulesVersion: RULES_VERSION, dependencies: []};
		checkV2Envelope(out);
		out.dependencies = resolve(out, inspectNative);
		return out;
	}

	function editItems (master, draft) {
		checkMaster(master);
		const out = structuredClone(draft);
		for (const field of ["format", "formatVersion", "target", "packId", "rulesVersion", "provenance", "dependencies"]) {
			if (canonical(out[field]) !== canonical(master[field])) throw new TypeError(`/${field} cannot be edited. Use the original master.`);
		}
		if (out.formatVersion === 2) checkV2Envelope(out);
		else checkPack(out);
		for (const [kind, rows] of Object.entries({item: master.item, ...master.native})) {
			const ids = new Set((kind === "item" ? out.item : out.native[kind] ?? []).map(it => it.id));
			if (rows.some(it => !ids.has(it.id))) throw new TypeError(`Cannot remove or replace existing ${kind} IDs in this editor.`);
		}
		const previous = master.dependencies ?? resolve(master, inspectNative);
		const links = resolve(out, inspectNative);
		const pins = new Map(previous.map(link => [key(link), link.to]));
		for (const link of links) {
			if (pins.has(key(link)) && pins.get(key(link)) !== link.to) {
				throw new TypeError(`Changed ${link.kind} endpoint for ${link.from}. Clear the reference before assigning another definition.`);
			}
		}
		if (out.formatVersion === 2) out.dependencies = links;
		return out;
	}

	return {openItems, convertToV2, editItems, checkMaster};
}
