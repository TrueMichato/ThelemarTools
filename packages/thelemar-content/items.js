import {companionFor, digestInputs, identity, importBook, RELEASE, restoreBook} from "./item-format.js";
import {masterPath, nativeItems, relationshipRole, sourceBook} from "./native-items.js";
import {child, compatibilityReporter, inspectNative} from "./reporter.js";
import pkg from "./package.json" with {type: "json"};

const REMEDY = "Keep the native master. This pilot cannot export that mechanic.";
const EXACT = {disposition: "exact", reason: "Copied without rewriting.", remedy: "Retain the authored value."};
const UNRESOLVED_LINKS = ["baseItem", "reprintedAs", "attachedSpells", "classFeatures", "optionalfeatures", "ammoType", "packContents", "seeAlsoDeck", "seeAlsoVehicle", "currencyConversion", "mastery"];

function fieldReport (entities, records, decisions, verified) {
	const fields = [];
	for (const [entity, entry] of Object.entries(entities)) {
		const id = records.get(entity)?.row.id;
		const byPath = new Map();
		for (const path of [entity, ...entry.fields]) {
			const parent = byPath.get(path.slice(0, path.lastIndexOf("/")));
			const {disposition, reason, remedy} = decisions.get(path) ?? parent ?? (verified ? EXACT : {
				disposition: "unverified",
				reason: "Target validation unavailable. This field is retained, not verified.",
				remedy: "Supply the pinned local schemas before exporting.",
			});
			const field = {entity, id, path, disposition, reason, remedy};
			fields.push(field);
			byPath.set(path, field);
		}
		// Summarize partial records only after assigning their children: an omitted focus does not change the item's name.
		for (const field of [...byPath.values()].reverse()) {
			const parent = byPath.get(field.path.slice(0, field.path.lastIndexOf("/")));
			if (!parent || ["exact", "unverified"].includes(field.disposition) || parent.disposition === "blocked" || parent.disposition === field.disposition) continue;
			parent.disposition = field.disposition;
			parent.reason = `Contains ${field.disposition === "blocked" ? "a blocked field" : "data kept only in the companion"} at ${field.path}.`;
			parent.remedy = field.remedy;
		}
	}
	return fields;
}

function checkItem ({entity, row, block, omit, previewOnly}) {
	for (const field of UNRESOLVED_LINKS) {
		if (Object.hasOwn(row.base, field)) block(`${entity}/${field}`, "unverified-dependency", `The pilot cannot resolve ${field} links.`, "Verify the linked content before export.");
	}
	for (const [field, mod] of Object.entries(row.base._copy?._mod ?? {})) {
		if (field !== "entries" || ![mod].flat().every(it => it?.mode === "appendArr")) {
			block(child(`${entity}/_copy/_mod`, field), "unsupported-copy", "This pilot supports only appending entries, not arbitrary property writes.");
		}
	}
	for (const [field, assignment] of Object.entries(row.native ?? {})) {
		const path = `${entity}/${field}`;
		if (field !== "material" || previewOnly || assignment?.resonance) {
			block(path, "unsupported-effect", "No target representation for this composition effect.");
			if (assignment?.resonance) block(`${path}/resonance`, "unsupported-effect", "No stock resonance mapping. No substitute text or bonus was added.");
		} else {
			const material = [assignment?.name, assignment?.role].filter(Boolean).join(" ");
			omit(path, row, `${row.base.name}: ${material} is absent from the portable item. No effect is baked into its stats.`);
		}
	}
}

function getGameplayFindings (pack, dependencies) {
	const findings = [];
	const items = new Map(pack.item.map(row => [row.id, row]));
	const materials = new Map((pack.native.itemMaterial ?? []).map(row => [row.id, row.value]));
	const upgrades = new Map((pack.native.itemUpgrade ?? []).map(row => [row.id, row.value]));
	for (const {from, kind, to, path, role} of dependencies) {
		const row = items.get(from);
		if (!row || !to) continue;
		if (kind === "itemUpgrade" && role && !row.base._copy) {
			const type = String(row.base.type || "").split("|")[0];
			const weapon = row.base.weapon || ["M", "R"].includes(type);
			const armorOrShield = row.base.armor || row.base.shield || ["LA", "MA", "HA", "S"].includes(type);
			const definition = upgrades.get(to);
			const eligible = role === "gemstone"
				? weapon || armorOrShield
				: definition.upgradeType.some(tag => tag.startsWith("WU") ? weapon : armorOrShield);
			if (!eligible) {
				findings.push({
					id: from,
					path,
					code: "incompatible-host",
					disposition: "blocked",
					reason: `${definition.name} | ${definition.source} does not fit this item type.`,
					remedy: role === "gemstone" ? "Only weapons, armor and shields can host a gemstone." : "Choose a weapon upgrade for a weapon or an armor upgrade for armor or a shield.",
				});
			}
		}
		if (kind !== "itemMaterial" || !row.native?.material?.resonance) continue;
		const material = materials.get(to);
		if (!material || material._copy || (material.effects != null && !Array.isArray(material.effects))) continue;
		if (material.effects?.some(fx => fx?.type === "draconicResonanceSlot" && (fx.count ?? 1) > 0)) continue;
		findings.push({
			id: from,
			path: `${path}/resonance`,
			code: "missing-resonance-slot",
			disposition: "blocked",
			reason: `${material.name} | ${material.source} grants no resonance slot. A resolved link does not make this assignment legal.`,
			remedy: "Remove the resonance or choose a material that grants a slot.",
		});
	}
	return findings;
}

function getItemReport ({pack, input, output, approvedOmissions, packSha256}) {
	const previewOnly = pack.formatVersion !== 1;
	const approvals = new Set(approvedOmissions);
	const records = new Map();
	for (const [kind, rows] of Object.entries({item: pack.item, ...pack.native})) {
		rows.forEach((row, index) => records.set(`/${kind}/${index}`, {kind, row}));
	}

	const findings = [];
	const dependencies = [];
	const decisions = new Map();
	function block (path, code, reason, remedy = REMEDY) {
		const entity = path.startsWith("/_meta/") ? "/_meta" : path.split("/").slice(0, 3).join("/");
		const finding = {entity, id: records.get(entity)?.row.id, path, code, disposition: "blocked", reason, remedy};
		findings.push(finding);
		decisions.set(path, finding);
		return finding;
	}

	function omit (path, row, reason) {
		const problem = findings.find(it => it.path === path || it.path.startsWith(`${path}/`));
		if (problem) {
			decisions.set(path, problem);
			return;
		}
		const approval = `${packSha256}:${row.id}`;
		const remedy = "Review this omission, retain the companion and explicitly approve it, or keep only the native pack.";
		if (!approvals.delete(approval)) {
			block(path, "approval-required", reason, remedy).approval = approval;
			return;
		}
		decisions.set(path, {disposition: "preserved-outside", reason, remedy: "Keep the companion to restore this field."});
	}

	for (const {code, path, reason, remedy} of output.findings) {
		if (code === "brew-schema" || code === "unverified-profile") block(path, code, reason, remedy);
	}
	for (const {code, path, entity, reference, matchedPath, target, reason, remedy} of input.findings) {
		if (code === "brew-schema" || code === "unverified-profile" || code === "composition-shape") continue;
		const resolved = records.get(matchedPath)?.row;
		if (reference) {
			dependencies.push({
				path,
				from: records.get(entity)?.row.id,
				kind: target.slice("book:".length),
				reference,
				to: resolved?.id,
				...(pack.formatVersion === 3 && resolved && {role: relationshipRole(path)}),
			});
		}
		if (code !== "matched-reference") block(path, code, reason, remedy);
		else if (target === "book:item" && path.endsWith("/_copy")) {
			if (resolved.base._copy || !Array.isArray(pack._meta.internalCopies) || !pack._meta.internalCopies.includes("item")) {
				block(path, "unsupported-copy", "Only direct, same-book item copies are supported.", "Use a non-inherited base and declare item in _meta.internalCopies.");
			}
		}
	}
	if (pack._meta.includes) block("/_meta/includes", "unverified-dependency", "Included books are not loaded.", "Verify the external books before export.");
	if (previewOnly) block("", "preview-only", `Format ${pack.formatVersion} has no portable writer or companion.`, "Download the native master. Use the original format-1 file for supported exports.");

	const names = new Set();
	const sources = Array.isArray(pack._meta.sources) ? pack._meta.sources : [];
	const sourceIds = new Set();
	sources.forEach((source, i) => {
		const key = typeof source?.json === "string" && source.json.trim().toLowerCase();
		if (!key || sourceIds.has(key)) block(`/_meta/sources/${i}/json`, "ambiguous-source", "Missing or duplicate source ID.", "Use a distinct source ID for each declaration.");
		sourceIds.add(key);
	});
	for (const [entity, {kind, row}] of records) {
		const value = row.base ?? row.value;
		const key = `${kind}:${identity(value)}`;
		if (names.has(key)) block(`${entity}/name`, "ambiguous-identity", `Duplicate qualified identity ${key}.`, "Supply a distinct name and source pair.");
		names.add(key);
		if (typeof value.name !== "string" || !value.name.trim()) block(`${entity}/name`, "missing-name", "Missing item identity.", "Supply a name.");
		if (typeof value.source !== "string" || sources.filter(it => it?.json === value.source).length !== 1) {
			block(`${entity}/source`, "undeclared-source", "Source must match one _meta.sources declaration.", "Supply the exact declared source ID.");
		}
		if (kind === "combatMethod") {
			block(entity, "unsupported-effect", "Combat methods have no item representation; no rule was translated to text or automated.");
		} else if (previewOnly && kind !== "item") {
			block(entity, "unsupported-effect", `Native definition only. No format-${pack.formatVersion} companion or equivalent stock mechanic.`);
		} else if (kind === "itemMaterial") {
			for (const field of Object.keys(value)) {
				if (field !== "name" && field !== "source") block(child(entity, field), "unsupported-effect", "Only material identities without mechanical fields are supported.");
			}
			omit(entity, row, "The material definition is not part of standard brew.");
		} else {
			checkItem({entity, row, block, omit, previewOnly});
			if (output.schemaStatus === "unverified" && Object.hasOwn(row.base, "_versions")) {
				block(`${entity}/_versions`, "unsupported-versions", "The pinned item target does not support _versions.", "Retain the unexpanded versions in the master.");
			}
		}
	}

	if (!previewOnly && approvals.size) block("", "stale-approval", "One or more approvals do not match this master.", "Clear stale decisions and review the current preview.");
	const fields = fieldReport(input.entities, records, decisions, output.schemaStatus !== "unverified");
	if (previewOnly) {
		for (const entry of [...findings, ...fields, ...dependencies]) {
			if (entry.entity) entry.entity = masterPath(entry.entity);
			entry.path = masterPath(entry.path);
		}
	}
	const gameplayFindings = getGameplayFindings(pack, dependencies);
	const invalid = findings.some(it => ["invalid-composition", "missing-name", "undeclared-source", "ambiguous-source", "ambiguous-identity"].includes(it.code));
	const unresolved = findings.some(it => ["unresolved-reference", "ambiguous-identity", "ambiguous-source", "undeclared-source"].includes(it.code));
	const unverified = findings.some(it => ["unverified-dependency", "unverified-composition", "unverified-copy"].includes(it.code));
	return {
		converterVersion: pkg.version,
		formatVersion: pack.formatVersion,
		...(previewOnly && {packId: pack.packId, rulesVersion: pack.rulesVersion}),
		structureStatus: invalid ? "invalid" : findings.some(it => it.code === "unverified-composition") ? "unverified" : "valid",
		dependencyStatus: unresolved ? "unresolved" : unverified ? "unverified" : "resolved",
		gameplayStatus: gameplayFindings.length ? "illegal" : "unverified",
		gameplayFindings,
		displayStatus: "unverified",
		target: {...output.target, release: RELEASE},
		schemaStatus: output.schemaStatus,
		blocked: findings.length > 0 || output.schemaStatus !== "valid",
		findings,
		dependencies,
		fields,
		caveats: [
			"Schema status covers only the projected brew structure. No site loading or rules automation was tested by this converter.",
			"Exact means unchanged data, not verified behavior. Inline tags and inheritance operations are preserved, not evaluated.",
			...(pack.formatVersion === 3 ? ["A local match does not verify prerequisites or effects. Only direct upgrade host types and declared resonance slots are checked; prose is never interpreted."] : []),
		],
	};
}

export function itemConverter ({profile, composition, newId, withDigests}) {
	const inspect = compatibilityReporter(profile, composition);
	const importItems = book => importBook(book, newId, withDigests);
	const restoreItems = (portable, companion) => restoreBook(portable, companion, withDigests);
	const {checkMaster, ...actions} = nativeItems({inspectNative: book => inspectNative(book, composition), newId, importItems, withDigests});
	function exportItems (master, options = {}) {
		// Web Crypto yields. Validate, hash and emit only the same detached snapshot.
		const pack = structuredClone(master);
		const approvedOmissions = [...(options.approvedOmissions ?? [])];
		checkMaster(pack);
		const portable = {_meta: pack._meta, item: pack.item.map(row => row.base)};
		const input = inspect(sourceBook(pack));
		const output = inspect(portable);
		return withDigests(pack.formatVersion === 1 ? digestInputs(pack) : [], hashes => {
			const report = getItemReport({pack, input, output, approvedOmissions, packSha256: hashes[0]});
			if (report.blocked) return {report};
			return {report, portable, companion: companionFor(pack, hashes)};
		});
	}

	return {importItems, exportItems, restoreItems, newId, ...actions};
}
