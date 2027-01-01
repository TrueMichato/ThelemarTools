import {getItemReference, packItemUid} from "../itembuilder/itembuilder-identity.js";
import {getAvailableRoles} from "../itembuilder/itembuilder-composition-rules.js";
import {definitionStatus, fitIssue, prerequisiteNote, projectComposition, slotIssue} from "./itempack-composition.js";

const kinds = {item: "Items", itemMaterial: "Materials", draconicResonance: "Resonances", itemUpgrade: "Upgrades", gemstone: "Gemstones", combatMethod: "Combat methods"};
const singular = {item: "item", itemMaterial: "material", draconicResonance: "resonance", itemUpgrade: "upgrade", gemstone: "gemstone"};
const roleChoices = [["", "Unspecified"], ["focus", "Focus"], ["strikingSurface", "Striking surface"], ["protectiveLayer", "Protective layer"]];

export function element (tag, ...children) {
	const node = document.createElement(tag);
	node.append(...children);
	return node;
}

export function disclosure (title, ...content) {
	return element("details", element("summary", title), ...content);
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
			const group = kind === "itemUpgrade" && value.upgradeType[0].startsWith("GS:") ? "gemstone" : kind;
			records.set(row.id, {kind: group, row, value, label: labelFor(value)});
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
		if (kind === "combatMethod" || (kind === "draconicResonance" && version === 1)) continue;
		if (["itemUpgrade", "gemstone"].includes(kind) && version !== 3) continue;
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
		const label = Array.isArray(ref) ? ref.map(labelFor).join(", ") : (records.get(current?.to)?.label ?? `Unresolved: ${labelFor(ref)}`);
		select.append(new Option(label, "current"));
		select.value = "current";
	} else {
		for (const [id, record] of records) {
			if (record.kind === kind && id !== row.id) select.append(new Option(record.label, id));
		}
	}
	container.append(element("label", label, select));
	return select;
}

function choice (container, label, options, initial = "") {
	const select = element("select");
	for (const [id, name] of options) select.append(new Option(name, id));
	select.value = initial;
	container.append(element("label", label, select));
	return select;
}

function check (container, label, checked = false) {
	const box = element("input");
	box.type = "checkbox";
	box.checked = checked;
	const line = element("label", box, label);
	line.className = "omit";
	container.append(line);
	return box;
}

function integer (container, label, original) {
	const input = element("input");
	input.value = original ?? "";
	container.append(element("label", label, input));
	return input;
}

function readInteger (input, label, positive = false) {
	const text = input.value.trim();
	if (!text) return;
	if (!/^[+-]?\d+$/.test(text) || !Number.isSafeInteger(Number(text)) || (positive && Number(text) <= 0)) {
		throw new Error(`${label}: enter a ${positive ? "positive " : ""}whole number or leave blank.`);
	}
	return Number(text);
}

function addDefinitionFields (container, kind, inputs) {
	const optional = (label, key) => {
		const input = integer(container, label);
		inputs.push(out => {
			const value = readInteger(input, label);
			if (value != null) out[key] = value;
		});
	};
	if (kind === "itemMaterial") {
		const fit = choice(container, "Fits", [["", "Any item"], ["weapon", "Weapons"], ["armor", "Armor"], ["shield", "Shields"], ["other", "Other items"]]);
		optional("Weapon damage die steps", "damage");
		const slot = check(container, "Grants a resonance slot");
		inputs.push(out => {
			if (fit.value) out.appliesTo = [fit.value];
			if (slot.checked) out.effects = [{type: "draconicResonanceSlot", count: 1}];
		});
	}
	if (kind === "itemUpgrade") {
		const type = choice(container, "Upgrade type", [["WU", "Weapon"], ["AU", "Armor or shield"]], "WU");
		inputs.push(out => out.upgradeType = [type.value]);
		optional("Weapon attack bonus", "bonusWeaponAttack");
		optional("Weapon damage bonus", "bonusWeaponDamage");
		optional("AC bonus", "bonusAc");
	}
	if (kind === "gemstone") {
		const tier = choice(container, "Gemstone tier", [["GS:C", "Common"], ["GS:UC", "Uncommon"], ["GS:R", "Rare"], ["GS:VR", "Very rare"], ["GS:L", "Legendary"]], "GS:C");
		const speed = integer(container, "Walking speed bonus (ft.)");
		inputs.push(out => {
			out.upgradeType = [tier.value];
			const value = readInteger(speed, "Walking speed bonus");
			if (value != null) out.effects = [{type: "speedBonus", speed: "walk", value}];
		});
	}
}

function showChanges (container, selection) {
	const labels = {
		dmg1: "Damage die",
		dmg2: "Second damage die",
		ac: "Base AC",
		shieldAc: "Shield AC contribution",
		critThreshold: "Critical threshold",
		bonusWeaponAttack: "Weapon attack bonus",
		bonusWeaponDamage: "Weapon damage bonus",
		bonusSpellAttack: "Spell attack bonus",
		bonusSpellSaveDc: "Spell save DC bonus",
		bonusSavingThrow: "Saving throw bonus",
		bonusAbilityCheck: "Ability check bonus",
		bonusProficiencyBonus: "Proficiency bonus increase",
		bonusSavingThrowConcentration: "Concentration save bonus",
		bonusSpellDamage: "Spell damage bonus",
		bonusAc: "AC bonus",
		walk: "Walking speed bonus",
	};
	const stats = element("dl");
	for (const {key, before, after} of projectComposition(selection)) {
		const sign = typeof after === "number" && after > 0 && (key.startsWith("bonus") || key === "walk") ? "+" : "";
		const change = key === "walk" ? `${sign}${after} ft.` : `${before} → ${sign}${after}`;
		stats.append(element("dt", labels[key] ?? key), element("dd", change));
	}
	container.replaceChildren(element("h3", "Item preview"), stats.childElementCount ? stats : element("p", "No supported stat changes."));
	const {material, upgrades, gemstone, resonances} = selection;
	for (const [kind, value] of [["material", material], ...upgrades.map(it => ["upgrade", it]), ["gemstone", gemstone], ...resonances.map(it => ["resonance", it])]) {
		if (!value) continue;
		const status = element("span", definitionStatus(selection, kind, value));
		container.append(element("details", element("summary", labelFor(value), status), element("pre", JSON.stringify(value, null, 2))));
	}
	container.append(element("p", "Changed fields only. The master keeps the original stats. Prose, resonance text and unsupported rules stay in the file without taking effect."));
}

function compositionV3 ({container, records, dependencies, row, copy}) {
	const links = dependencies.filter(it => it.from === row.id);
	const original = row.native?.material;
	const value = id => records.get(id)?.value;
	const options = kind => [...records].filter(([, record]) => record.kind === kind).map(([id, record]) => [id, record.label]);
	const single = (label, kind, role) => {
		const id = links.find(it => it.role === role)?.to;
		const choices = options(kind).filter(([key]) => !id || key === id);
		return choice(container, label, [["", "None"], ...choices], id);
	};
	const type = !row.base.type && !row.base._copy && choice(container, "Item type", [
		["", "Unspecified"], ["M", "Melee weapon"], ["R", "Ranged weapon"], ["LA", "Light armor"], ["MA", "Medium armor"],
		["HA", "Heavy armor"], ["S", "Shield"], ["SCF", "Spellcasting focus"], ["G", "Adventuring gear"],
	]);
	const damage = type ? element("input") : null;
	if (damage) container.append(element("label", "Base damage die (optional)", damage));
	container.append(element("h3", "Material and resonance"));
	const material = single("Material", "itemMaterial", "material");
	const materialNote = element("p");
	const pair = element("div");
	pair.className = "pair";
	container.append(materialNote, pair);
	const role = choice(pair, "Material role", roleChoices, original?.role);
	const quantity = integer(pair, "Quantity (optional)", original?.quantity);
	quantity.inputMode = "numeric";
	const resonance = Array.isArray(original?.resonance)
		? addLink({container, records, dependencies, row, kind: "draconicResonance", label: "Resonances"})
		: single("Resonance", "draconicResonance", "resonance");
	const resonanceNote = element("p");
	container.append(resonanceNote, element("h3", "Upgrades"));
	const applied = new Map(links.filter(link => link.role === "upgrade").map(link => [link.to, link.reference]));
	const upgrades = new Map(options("itemUpgrade").map(([id, label]) => {
		const box = check(container, label, applied.has(id));
		const note = element("p");
		container.append(note);
		return [id, {box, note}];
	}));
	if (!upgrades.size) container.append(element("p", "Use Add upgrade to define a local weapon or armor upgrade."));
	const upgradeNote = element("p");
	container.append(upgradeNote);
	const gemstone = single("Gemstone", "gemstone", "gemstone");
	const gemNote = element("p");
	const result = element("div");
	result.id = "composition-preview";
	result.setAttribute("aria-live", "polite");
	container.append(gemNote, result);
	if (links.length) container.append(element("p", "To replace a link, clear it and apply first. Clear resonance before removing its material."));

	function readItem () {
		const item = {...row.base};
		if (type?.value) item.type = type.value;
		if (damage?.value.trim()) item.dmg1 = damage.value.trim();
		if (!copy.value) delete item._copy;
		else item._copy ??= getItemReference(value(copy.value));
		return item;
	}

	function sync () {
		const item = readItem();
		const mat = value(material.value);
		function checkOptions (select, kind, note, empty) {
			const messages = [];
			if (select.options.length === 1) messages.push(empty);
			for (const option of [...select.options].slice(1)) {
				const definition = value(option.value);
				const issue = fitIssue(item, kind, definition);
				option.disabled = !!issue && !option.selected;
				const reason = issue || (option.selected ? prerequisiteNote(definition) : "");
				if (reason) messages.push(`${option.text}: ${reason}`);
			}
			note.textContent = messages.join(" ");
		}
		checkOptions(material, "material", materialNote, "Use Add material to make a local definition.");
		checkOptions(gemstone, "gemstone", gemNote, "Use Add gemstone to make a local definition.");
		material.disabled = !!original?.resonance || !!resonance.value;
		role.disabled = quantity.disabled = !mat;
		const roles = mat && !fitIssue(item, "material", mat) ? getAvailableRoles(item, mat) : [];
		for (const option of role.options) option.disabled = !!option.value && !roles.includes(option.value);
		const slot = slotIssue(item, mat, role.value);
		resonance.disabled = !original?.resonance && !!slot;
		resonanceNote.textContent = slot || (resonance.options.length === 1 ? "Slot available. Use Add resonance to define one." : "Slot available. Check the domain manually.");
		if (material.disabled) resonanceNote.textContent += " Clear resonance before changing material.";
		const added = [...upgrades].some(([id, {box}]) => !applied.has(id) && box.checked);
		const removed = [...applied.keys()].some(id => !upgrades.get(id).box.checked);
		const selected = [];
		for (const [id, {box, note}] of upgrades) {
			const issue = fitIssue(item, "upgrade", value(id));
			const locked = applied.has(id) ? added : removed;
			box.disabled = locked || (!!issue && !applied.has(id) && !box.checked);
			note.textContent = issue || prerequisiteNote(value(id)) || "";
			if (box.checked) selected.push(value(id));
		}
		upgradeNote.textContent = added ? "Apply new upgrades before removing older ones." : removed ? "Apply removals before choosing new upgrades." : "";
		const resonances = resonance.value === "current"
			? links.filter(link => link.role === "resonance").map(link => value(link.to))
			: [value(resonance.value)];
		showChanges(result, {item, material: mat, role: role.value, upgrades: selected, gemstone: value(gemstone.value), resonances});
	}
	for (const control of [copy, type, damage, material, role, resonance, gemstone, ...[...upgrades.values()].map(it => it.box)].filter(Boolean)) control.oninput = sync;
	sync();

	return updated => {
		const item = readItem();
		if (item.type) updated.base.type = item.type;
		if (item.dmg1) updated.base.dmg1 = item.dmg1;
		if (item._copy) updated.base._copy = item._copy;
		else delete updated.base._copy;
		const native = {};
		const assignment = (kind, id) => {
			const issue = fitIssue(item, kind, value(id));
			if (issue && !links.some(link => link.to === id)) throw new Error(`${records.get(id).label}: ${issue}`);
			return getItemReference(value(id));
		};
		if (material.value) {
			const mat = value(material.value);
			const ref = native.material = original ? structuredClone(original) : assignment("material", material.value);
			if (role.value && role.value !== original?.role && (fitIssue(item, "material", mat) || !getAvailableRoles(item, mat).includes(role.value))) throw new Error("Choose an available material role.");
			if (role.value) ref.role = role.value;
			else delete ref.role;
			const count = readInteger(quantity, "Material quantity", true);
			if (count != null) ref.quantity = count;
			else delete ref.quantity;
			if (!resonance.value) delete ref.resonance;
			else if (!original?.resonance || ref.role !== original.role) {
				const issue = slotIssue(item, mat, ref.role);
				if (issue) throw new Error(`${issue} Clear resonance first.`);
				if (resonance.value !== "current") ref.resonance = getItemReference(value(resonance.value));
			}
		}
		const chosen = [...applied].filter(([id]) => upgrades.get(id).box.checked).map(([, ref]) => ref);
		for (const [id, {box}] of upgrades) {
			if (box.checked && !applied.has(id)) chosen.push(assignment("upgrade", id));
		}
		if (chosen.length) native.appliedUpgrades = chosen;
		if (gemstone.value) native.socketedGemstones = row.native?.socketedGemstones ?? [assignment("gemstone", gemstone.value)];
		if (Object.keys(native).length) updated.native = native;
		else delete updated.native;
	};
}

function composition ({container, records, dependencies, row, version}) {
	const link = (kind, label) => addLink({container, records, dependencies, row, kind, label});
	const copy = link("item", "Copy from");
	// Clearing a copy recipe would also destroy its authored modifications.
	if (row.base._copy && Object.keys(row.base._copy).some(key => !["name", "source"].includes(key))) {
		copy.disabled = true;
		container.append(element("p", "This copy includes a recipe. Its base link and modifications are preserved together."));
	}
	if (version === 3) return compositionV3({container, records, dependencies, row, copy});
	const original = row.native?.material;
	const material = link("itemMaterial", "Material");
	const role = element("select");
	for (const [key, text] of roleChoices) {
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
	incoming.textContent = links.length ? `Used by ${links.map(link => `${records.get(link.from).label}${link.role ? ` (${link.role})` : ""}`).join(", ")}. Renaming updates these links.` : "";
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
	if (adding && master.formatVersion === 3) addDefinitionFields(container, kind, inputs);
	if (!adding && ["gemstone", "itemUpgrade"].includes(kind)) {
		container.append(element("p", `Type: ${value.upgradeType.join(", ")}. ${prerequisiteNote(value)}`));
	}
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
	if (kind === "item" || kind === "draconicResonance" || master.formatVersion === 3) {
		const entries = element("textarea");
		entries.spellcheck = false;
		entries.value = JSON.stringify(value.entries, null, 2) ?? "";
		const initial = entries.value;
		container.append(element("label", "Entries (JSON array)", entries), element("p", kind !== "draconicResonance"
			? "Keep tags and nested entries as written. Leave blank for no entries."
			: "Use one or more strings, for example [\"Repeat the last direction.\"]."));
		inputs.push(async out => {
			if (entries.value === initial && !adding) return;
			if (!entries.value.trim() && kind !== "draconicResonance") {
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
		const rows = kind === "item" ? draft.item : draft.native[kind === "gemstone" ? "itemUpgrade" : kind] ??= [];
		if (adding) rows.push(structuredClone(row));
		const updated = rows.find(it => it.id === row.id);
		const out = updated.base ?? updated.value;
		if (adding || name.value !== initialName || source.value !== initialSource) {
			out.name = name.value;
			out.source = source.value;
			// Format 3 updates incoming references by pinned ID inside editItems.
			if (master.formatVersion !== 3) {
				for (const link of links) {
					const from = draft.item.find(it => it.id === link.from);
					const current = getReference(from, kind);
					const ref = Array.isArray(current)
						? current.find(it => it.name.trim().toLowerCase() === value.name.trim().toLowerCase()
							&& it.source.trim().toLowerCase() === value.source.trim().toLowerCase())
						: current;
					if (ref) Object.assign(ref, getItemReference(out));
				}
			}
		}
		for (const apply of inputs) await apply(out);
		if (applyComposition) applyComposition(updated);
		return {draft, id: updated.id};
	};
}
