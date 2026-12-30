import {canonical, checkConversionOptions, checkNativeEnvelope, checkPack, COMPOSITION_RULES_VERSION, identity, importBook, PACK, RULES_VERSION} from "./item-format.js";
import {ITEM_COMPOSITION_KEYS} from "./composition.js";

const INSTANCE_FIELDS = new Set([
	"chargesCurrent", "chargesMax", "degradationStacks", "isDestroyed", "destroyed", "costPaid", "paidCost", "appliedAt", "socketedAt",
	"runtime", "activeEffects", "_compositionRaw", "_composition", "_compositionSearch", "_materialEffects", "_materialEntity", "_materialDegradation",
]);

export function sourceBook (pack) {
	return {
		_meta: pack._meta,
		item: pack.item.map(({base, native}) => ({...base, ...native})),
		...Object.fromEntries(Object.entries(pack.native).map(([kind, rows]) => [kind, rows.map(row => row.value)])),
	};
}

export function masterPath (path) {
	return path
		.replace(/^\/(itemMaterial|combatMethod|draconicResonance|itemUpgrade)\/(\d+)/, "/native/$1/$2/value")
		.replace(/^(\/item\/\d+)\/([^/]+)/, (match, root, field) => `${root}/${ITEM_COMPOSITION_KEYS.includes(field) ? "native" : "base"}/${field}`);
}

export function relationshipRole (path) {
	const [, collection, , field, nested] = path.split("/");
	if (collection !== "item") return;
	if (field === "_copy") return "copy";
	if (field === "material") return nested === "resonance" ? "resonance" : "material";
	if (field === "appliedUpgrades") return "upgrade";
	if (field === "socketedGemstones") return "gemstone";
}

function checkReusable (kind, value, path) {
	if (kind === "combatMethod") return;
	for (const key of Object.keys(value)) {
		if (INSTANCE_FIELDS.has(key)) throw new TypeError(`${path}/${key}: keep character state and projected effects out of reusable definitions.`);
	}
	if (Object.hasOwn(value.charges ?? {}, "current")) throw new TypeError(`${path}/charges/current: store the charge limit, not a character's balance.`);
	if (kind === "itemUpgrade") {
		const gems = value.upgradeType.filter(type => type.startsWith("GS:"));
		if (gems.length && gems.length !== value.upgradeType.length) throw new TypeError(`${path}/upgradeType: a gemstone cannot also be an ordinary upgrade.`);
	}
}

function indexRecords (pack) {
	if (!Array.isArray(pack._meta.sources)) throw new TypeError("/_meta/sources: expected source declarations.");
	const sources = new Set();
	for (const [index, source] of pack._meta.sources.entries()) {
		const key = typeof source?.json === "string" && source.json.trim().toLowerCase();
		if (!key || sources.has(key)) throw new TypeError(`/_meta/sources/${index}: missing or ambiguous source declaration.`);
		sources.add(key);
	}
	const records = new Map();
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
			if (pack.formatVersion === 3) {
				checkReusable(kind, value, kind === "item" ? `${path}/base` : masterPath(path));
				const quantity = row.native?.material?.quantity;
				if (quantity != null && !Number.isSafeInteger(quantity)) throw new TypeError(`${path}/native/material/quantity: supply a positive safe integer.`);
			}
			records.set(path, row);
		}
	}
	return records;
}

function resolve (pack, inspectNative) {
	const records = indexRecords(pack);
	const links = [];
	const copies = new Map();
	const upgrades = new Set();
	for (const {path, code, target, matchedPath, reason} of inspectNative(sourceBook(pack))) {
		if (code === "invalid-composition") throw new TypeError(`${masterPath(path)}: ${reason}`);
		const role = relationshipRole(path);
		if (!role || (target === "book:itemUpgrade" && pack.formatVersion !== 3)) continue;
		const from = records.get(path.split("/").slice(0, 3).join("/")).id;
		const row = records.get(matchedPath);
		if (code !== "matched-reference" || !row) throw new TypeError(`${masterPath(path)}: ${reason}`);
		const to = row.id;
		const kind = target.slice("book:".length);
		if (kind === "itemUpgrade") {
			const isGem = row.value.upgradeType[0].startsWith("GS:");
			if (isGem !== (role === "gemstone")) throw new TypeError(`${masterPath(path)}: expected ${isGem ? "an ordinary upgrade, not a gemstone" : "a gemstone, not an ordinary upgrade"}.`);
			const key = JSON.stringify([from, to]);
			if (upgrades.has(key)) throw new TypeError(`${masterPath(path)}: duplicate upgrade. Assign each definition only once.`);
			upgrades.add(key);
		}
		links.push({from, kind, ...(pack.formatVersion === 3 && {role}), to});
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

function checkPins (stored, resolved) {
	const expected = new Set(resolved.map(canonical));
	for (const [i, link] of stored.entries()) {
		if (!expected.delete(canonical(link))) throw new TypeError(`/dependencies/${i}: duplicate, stale or unexpected endpoint. Review the original assignment.`);
	}
	if (expected.size) throw new TypeError("/dependencies: missing endpoint. Restore the original pins.");
}

function checkReplacements (previous, links) {
	const before = new Set(previous.map(canonical));
	const after = new Set(links.map(canonical));
	const group = link => JSON.stringify([link.from, link.role ?? link.kind]);
	const endpoint = link => JSON.stringify([link.from, link.to]);
	const removed = previous.filter(link => !after.has(canonical(link)));
	const groups = new Set(removed.map(group));
	const endpoints = new Set(removed.map(endpoint));
	for (const link of links) {
		if (!before.has(canonical(link)) && (groups.has(group(link)) || endpoints.has(endpoint(link)))) {
			throw new TypeError(`Changed ${link.kind} endpoint for ${link.from}. Clear the reference before assigning another definition.`);
		}
	}
}

function updateIncoming (master, draft) {
	const items = new Map(draft.item.map(row => [row.id, row]));
	const renamed = new Map();
	for (const [kind, rows] of Object.entries({item: master.item, ...master.native})) {
		const values = new Map(rows.map(row => [row.id, row.base ?? row.value]));
		const owners = new Map(rows.map(row => [identity(row.base ?? row.value), row.id]));
		for (const row of kind === "item" ? draft.item : draft.native[kind]) {
			const value = row.base ?? row.value;
			const owner = owners.get(identity(value));
			if (owner && owner !== row.id) throw new TypeError(`Cannot transfer the ${kind} identity ${identity(value)} to another ID in one edit.`);
			const old = values.get(row.id);
			if (old && (old.name !== value.name || old.source !== value.source)) renamed.set(row.id, {old, value});
		}
	}
	for (const {from, role, to} of master.dependencies) {
		if (!renamed.has(to)) continue;
		const {old, value} = renamed.get(to);
		const {base, native} = items.get(from);
		const resonance = native?.material?.resonance;
		const refs = {
			copy: [base._copy],
			material: [native?.material],
			resonance: Array.isArray(resonance) ? resonance : [resonance],
			upgrade: native?.appliedUpgrades,
			gemstone: native?.socketedGemstones,
		}[role];
		if (!Array.isArray(refs)) continue;
		for (const ref of refs) {
			if (ref && identity(ref) === identity(old)) Object.assign(ref, {name: value.name, source: value.source});
		}
	}
}

export function nativeItems ({inspectNative, newId, importItems, withDigests}) {
	function checkMaster (pack) {
		if (![2, 3].includes(pack?.formatVersion)) return checkPack(pack);
		checkNativeEnvelope(pack);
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
		checkNativeEnvelope(out);
		out.dependencies = resolve(out, inspectNative);
		return out;
	}

	function convertToV3 (input, options = {}) {
		checkConversionOptions(options);
		const {definitions = {}, sources} = structuredClone(options);
		function convert (content) {
			const out = {...content, format: PACK, formatVersion: 3, packId: newId(), rulesVersion: COMPOSITION_RULES_VERSION, dependencies: []};
			if (sources) {
				if (!Object.hasOwn(out._meta, "sources")) out._meta.sources = [];
				if (!Array.isArray(out._meta.sources)) throw new TypeError("/_meta/sources: expected source declarations.");
				out._meta.sources.push(...sources);
			}
			for (const [kind, values] of Object.entries(definitions)) {
				const rows = out.native[kind] ??= [];
				for (const value of values) rows.push({id: newId(), value});
			}
			checkNativeEnvelope(out);
			out.dependencies = resolve(out, inspectNative);
			return out;
		}
		if (!Object.hasOwn(input ?? {}, "format")) return importBook(input, newId, withDigests, convert);
		if (![1, 2].includes(input.formatVersion)) throw new TypeError("/formatVersion: convert only a format-1 or format-2 master or an item slice.");
		checkMaster(input);
		return convert(structuredClone(input));
	}

	function editItems (master, draft) {
		checkMaster(master);
		const out = structuredClone(draft);
		for (const field of ["format", "formatVersion", "target", "packId", "rulesVersion", "provenance"]) {
			if (canonical(out[field]) !== canonical(master[field])) throw new TypeError(`/${field} cannot be edited. Use the original master.`);
		}
		if (out.formatVersion === 1) checkPack(out);
		else checkNativeEnvelope(out);
		if (out.formatVersion === 3) checkPins(out.dependencies, master.dependencies);
		else if (canonical(out.dependencies) !== canonical(master.dependencies)) throw new TypeError("/dependencies cannot be edited. Use the original master.");
		for (const [kind, rows] of Object.entries({item: master.item, ...master.native})) {
			const ids = new Set((kind === "item" ? out.item : out.native[kind] ?? []).map(it => it.id));
			if (rows.some(it => !ids.has(it.id))) throw new TypeError(`Cannot remove or replace existing ${kind} IDs in this editor.`);
		}
		if (out.formatVersion === 3) updateIncoming(master, out);
		const previous = master.dependencies ?? resolve(master, inspectNative);
		const links = resolve(out, inspectNative);
		checkReplacements(previous, links);
		if (out.formatVersion !== 1) out.dependencies = links;
		return out;
	}

	return {openItems, convertToV2, convertToV3, editItems, checkMaster};
}
