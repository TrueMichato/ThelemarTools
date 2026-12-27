import {getItemReference, packItemUid} from "../itembuilder/itembuilder-identity.js";

const kinds = {item: "Items", itemMaterial: "Materials", draconicResonance: "Resonances", combatMethod: "Combat methods"};
const singular = {item: "item", itemMaterial: "material", draconicResonance: "resonance"};

export function element (tag, ...children) {
	const node = document.createElement(tag);
	node.append(...children);
	return node;
}

function labelFor (value) {
	if (typeof value?.name !== "string" || typeof value.source !== "string") return "Incomplete identity";
	return packItemUid(value) || "Unnamed record";
}

export function getRecords (master) {
	const records = new Map();
	for (const [kind, rows] of Object.entries({item: master.item, ...master.native})) {
		for (const row of rows) {
			const value = row.base ?? row.value;
			records.set(row.id, {kind, row, value, label: labelFor(value)});
		}
	}
	return records;
}

export function showRecords ({select, add, records, selected, version, onAdd}) {
	select.replaceChildren();
	add.replaceChildren();
	for (const [kind, label] of Object.entries(kinds)) {
		const group = element("optgroup");
		group.label = label;
		for (const [id, record] of records) {
			if (record.kind === kind) group.append(new Option(record.label, id));
		}
		if (group.childElementCount) select.append(group);
		if (kind === "combatMethod" || (kind === "draconicResonance" && version !== 2)) continue;
		const button = element("button", `Add ${singular[kind]}`);
		button.type = "button";
		button.onclick = () => onAdd(kind);
		add.append(button);
	}
	select.value = selected;
}

function getReference (row, kind) {
	if (kind === "item") return row.base._copy;
	if (kind === "itemMaterial") return row.native?.material;
	if (kind === "draconicResonance") return row.native?.material?.resonance;
}

function addLink ({container, records, dependencies, row, kind, label}) {
	const ref = getReference(row, kind);
	const current = dependencies.find(link => link.from === row.id && link.kind === kind);
	const select = element("select");
	select.append(new Option("None", ""));
	if (ref) {
		select.append(new Option(records.get(current?.to)?.label ?? `Unresolved: ${labelFor(ref)}`, "current"));
		select.value = "current";
	} else {
		for (const [id, record] of records) {
			if (record.kind === kind && id !== row.id) select.append(new Option(record.label, id));
		}
	}
	container.append(element("label", label, select));
	return select;
}

function composition ({container, records, dependencies, row, version}) {
	const link = (kind, label) => addLink({container, records, dependencies, row, kind, label});
	const copy = link("item", "Copy from");
	// Clearing a copy recipe would also destroy its authored modifications.
	if (row.base._copy && Object.keys(row.base._copy).some(key => !["name", "source"].includes(key))) {
		copy.disabled = true;
		container.append(element("p", "This copy includes a recipe. Its base link and modifications are preserved together."));
	}
	const original = row.native?.material;
	const material = link("itemMaterial", "Material");
	const role = element("select");
	for (const [key, text] of [["", "Unspecified"], ["focus", "Focus"], ["strikingSurface", "Striking surface"], ["protectiveLayer", "Protective layer"]]) {
		role.append(new Option(text, key));
	}
	role.value = original?.role ?? "";
	container.append(element("label", "Material role", role));
	const resonance = version === 2 ? link("draconicResonance", "Resonance") : null;
	const sync = () => {
		role.disabled = !material.value;
		if (resonance) resonance.disabled = !material.value;
	};
	material.onchange = sync;
	sync();
	if (original?.resonance) material.disabled = true;
	if (original || row.base._copy) container.append(element("p", "To change a link, clear it and apply first. Remove resonance before clearing its material."));

	return updated => {
		const chosen = select => getItemReference(records.get(select.value)?.value);
		if (!row.base._copy && copy.value) updated.base._copy = chosen(copy);
		if (row.base._copy && !copy.value) delete updated.base._copy;
		if (!material.value) {
			if (original) {
				delete updated.native.material;
				if (!Object.keys(updated.native).length) delete updated.native;
			}
			return;
		}
		updated.native ??= {};
		const assignment = updated.native.material ??= chosen(material);
		if (role.value !== (original?.role ?? "")) {
			if (role.value) assignment.role = role.value;
			else delete assignment.role;
		}
		if (!resonance) return;
		if (!resonance.value) delete assignment.resonance;
		else if (!original?.resonance) assignment.resonance = chosen(resonance);
	};
}

export function showEditor ({container, incoming, master, records, dependencies, selected, adding, newId, readJsonFile}) {
	const sources = Array.isArray(master._meta.sources) ? master._meta.sources.map(source => source?.json).filter(id => typeof id === "string") : [];
	const record = records.get(selected);
	const kind = adding || record.kind;
	const row = adding ? {id: newId(), [kind === "item" ? "base" : "value"]: {source: sources[0]}} : record.row;
	const value = row.base ?? row.value;
	const links = dependencies.filter(link => link.to === row.id);
	incoming.textContent = links.length ? `Used by ${links.map(link => records.get(link.from).label).join(", ")}. Renaming updates these links.` : "";
	container.replaceChildren();
	if (kind === "combatMethod") {
		container.append(element("p", "Combat methods are preserved as read-only data."));
		return;
	}
	if (adding) container.append(element("h3", `New ${singular[kind]}`));
	const pair = element("div");
	pair.className = "pair";
	container.append(pair);
	const name = element("input");
	name.required = true;
	name.value = typeof value.name === "string" ? value.name : "";
	const source = element("select");
	for (const id of sources) source.append(new Option(id, id));
	source.required = true;
	source.value = value.source ?? "";
	pair.append(element("label", "Name", name), element("label", "Source", source));
	const inputs = [];
	function field (label, key, choices) {
		const input = choices ? element("select") : element("input");
		if (choices) {
			for (const choice of choices) input.append(new Option(choice, choice));
		}
		input.value = value[key] ?? choices?.[0] ?? "";
		input.required = true;
		const initial = input.value;
		inputs.push(out => {
			if (adding || input.value !== initial) out[key] = input.value;
		});
		container.append(element("label", label, input));
	}
	if (kind === "draconicResonance") {
		field("Kind", "kind", ["safety", "fear"]);
		field("Domain", "domain");
	}
	if (kind === "item" || kind === "draconicResonance") {
		const entries = element("textarea");
		entries.spellcheck = false;
		entries.value = JSON.stringify(value.entries, null, 2) ?? "";
		const initial = entries.value;
		container.append(element("label", "Entries (JSON array)", entries), element("p", kind === "item"
			? "Keep tags and nested entries as written. Leave blank for no entries."
			: "Use one or more strings, for example [\"Repeat the last direction.\"]."));
		inputs.push(async out => {
			if (entries.value === initial && !adding) return;
			if (!entries.value.trim() && kind === "item") {
				delete out.entries;
				return;
			}
			try {
				out.entries = await readJsonFile(new Blob([entries.value]));
			} catch (error) {
				throw new Error(`Entries must be a JSON array: ${error.message}`, {cause: error});
			}
			if (!Array.isArray(out.entries)) throw new Error("Entries must be a JSON array.");
		});
	}
	const applyComposition = kind === "item" && composition({container, row, records, dependencies, version: master.formatVersion});
	const initialName = name.value;
	const initialSource = source.value;
	return async () => {
		const draft = structuredClone(master);
		const rows = kind === "item" ? draft.item : draft.native[kind] ??= [];
		if (adding) rows.push(structuredClone(row));
		const updated = rows.find(it => it.id === row.id);
		const out = updated.base ?? updated.value;
		if (adding || name.value !== initialName || source.value !== initialSource) {
			out.name = name.value;
			out.source = source.value;
			for (const link of links) {
				const from = draft.item.find(it => it.id === link.from);
				Object.assign(getReference(from, kind), getItemReference(out));
			}
		}
		for (const apply of inputs) await apply(out);
		if (applyComposition) applyComposition(updated);
		return {draft, id: updated.id};
	};
}
