const _SPELL_PROPS_DIRECT = ["constant", "will", "ritual"];
const _SPELL_PROPS_FREQUENCY = ["recharge", "legendary", "daily", "rest", "restLong", "weekly", "monthly", "yearly", "charges"];
const _SPELL_PROPS = [..._SPELL_PROPS_DIRECT, ..._SPELL_PROPS_FREQUENCY, "spells"];

function _copy (value) {
	if (value == null) return value;
	if (globalThis.structuredClone) return globalThis.structuredClone(value);
	return JSON.parse(JSON.stringify(value));
}

function _toTitleCase (value) {
	return `${value || ""}`
		.replace(/([a-z])([A-Z])/g, "$1 $2")
		.replace(/^./, char => char.toUpperCase());
}

export class BestiaryQuickActionsStructuredEditor {
	static validateOrdinaryEntry (entry) {
		const seen = new WeakSet();
		const json = value => {
			if (value == null || typeof value === "string" || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) return;
			if (typeof value !== "object" || seen.has(value)) throw new Error("Entries must be finite, acyclic JSON.");
			if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) throw new Error("Entries must contain plain JSON objects.");
			seen.add(value);
			for (const key of Reflect.ownKeys(value)) {
				if (Array.isArray(value) && key === "length") continue;
				const descriptor = Object.getOwnPropertyDescriptor(value, key);
				if (typeof key !== "string" || ["__proto__", "constructor", "prototype"].includes(key) || !descriptor.enumerable || !Object.hasOwn(descriptor, "value")) throw new Error("Entries contain an unsafe property.");
				json(descriptor.value);
			}
			seen.delete(value);
		};
		json(entry);
		if (!entry || typeof entry !== "object" || Array.isArray(entry) || typeof entry.name !== "string" || !entry.name.trim()) throw new Error("Each entry needs a name.");
		if (!Array.isArray(entry.entries)) throw new Error(`${entry.name} entries must be an array.`);
		const types = new Set(["entries", "section", "options", "list", "table", "tableGroup", "inset", "insetReadaloud", "variant", "variantInner", "variantSub", "spellcasting", "quote", "optfeature", "patron", "abilityDc", "abilityAttackMod", "abilityGeneric", "inline", "inlineBlock", "bonus", "bonusSpeed", "dice", "link", "actions", "attack", "ingredient", "item", "itemSub", "itemSpell", "statblockInline", "statblock", "image", "gallery", "flowchart", "flowBlock", "homebrew", "code", "hr", "wrapper", "wrappedHtml"]);
		const node = value => {
			if (typeof value === "string" || (typeof value === "number" && Number.isFinite(value))) return;
			if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Entry content must be text, a number, or a structured entry.");
			if (value.type != null && !types.has(value.type)) throw new Error(`Unsupported entry type "${value.type}".`);
			const type = value.type || "entries";
			const requiredArray = ["entries", "section", "options", "inset", "insetReadaloud", "quote", "inline", "inlineBlock"].includes(type) ? "entries" : type === "list" ? "items" : type === "table" ? "rows" : null;
			if (requiredArray && !Array.isArray(value[requiredArray])) throw new Error(`${type}.${requiredArray} must be an array.`);
			for (const key of ["entries", "items", "wrappeds", "tables", "blocks", "attackEntries", "hitEntries"]) {
				if (value[key] == null) continue;
				if (!Array.isArray(value[key])) throw new Error(`${type}.${key} must be an array.`);
				value[key].forEach(node);
			}
			if (value.entry != null) node(value.entry);
			if (value.wrapped != null) node(value.wrapped);
			if (value.rows) {
				value.rows.forEach(row => {
					const cells = Array.isArray(row) ? row : row?.row;
					if (!Array.isArray(cells)) throw new Error("Table rows must be arrays or row objects.");
					cells.forEach(cell => {
						if (cell?.type !== "cell" && cell?.type !== "cellHeader") return node(cell);
						if (cell.entry != null) node(cell.entry);
						else if (cell.type !== "cell" || !cell.roll || (cell.roll.exact == null && (cell.roll.min == null || cell.roll.max == null))) throw new Error("Table cells need an entry or roll bounds.");
					});
				});
			}
		};
		node(entry);
	}

	static parseOrdinaryEntryBody (raw, name) {
		let entries;
		try { entries = JSON.parse(raw); } catch (e) { throw new Error(`${name || "Entry"} contains invalid JSON: ${e.message}`, {cause: e}); }
		this.validateOrdinaryEntry({name: name || "Entry", entries});
		return entries;
	}

	static SPELL_ROW_TYPES = Object.freeze([
		{value: "will", label: "At will"},
		{value: "constant", label: "Constant"},
		{value: "ritual", label: "Ritual"},
		{value: "daily", label: "Per day"},
		{value: "rest", label: "Per short rest"},
		{value: "restLong", label: "Per long rest"},
		{value: "weekly", label: "Per week"},
		{value: "monthly", label: "Per month"},
		{value: "yearly", label: "Per year"},
		{value: "recharge", label: "Recharge"},
		{value: "legendary", label: "Legendary actions"},
		{value: "charges", label: "Charges"},
		{value: "spells", label: "Spell level"},
	]);

	static getSpellRows (trait) {
		const rows = [];
		_SPELL_PROPS_DIRECT.forEach(type => {
			if (!Object.hasOwn(trait || {}, type)) return;
			rows.push({type, spells: _copy(trait[type])});
		});
		_SPELL_PROPS_FREQUENCY.forEach(type => {
			Object.entries(trait?.[type] || {}).forEach(([key, spells]) => rows.push({type, key, spells: _copy(spells)}));
		});
		Object.entries(trait?.spells || {}).forEach(([level, meta]) => rows.push({
			type: "spells",
			level,
			spells: _copy(meta.spells || []),
			...(meta.slots != null ? {slots: meta.slots} : {}),
			...(meta.lower != null ? {lower: meta.lower} : {}),
		}));
		return rows;
	}

	static applySpellRows ({trait, rows}) {
		const out = _copy(trait || {});
		_SPELL_PROPS.forEach(prop => delete out[prop]);
		rows.forEach(row => {
			if (_SPELL_PROPS_DIRECT.includes(row.type)) {
				out[row.type] = [...(out[row.type] || []), ..._copy(row.spells)];
				return;
			}
			if (_SPELL_PROPS_FREQUENCY.includes(row.type)) {
				out[row.type] ||= {};
				out[row.type][row.key || "1"] = _copy(row.spells);
				return;
			}
			if (row.type !== "spells") return;
			const level = `${row.level ?? ""}`.trim() === "" ? 0 : Number(row.level);
			out.spells ||= {};
			out.spells[`${level}`] = {
				...(row.slots != null && `${row.slots}` !== "" ? {slots: Number(row.slots)} : {}),
				...(row.lower != null && `${row.lower}` !== "" ? {lower: Number(row.lower)} : {}),
				spells: _copy(row.spells),
			};
		});
		return out;
	}

	static validateSpellRows ({traitName, rows}) {
		if (!`${traitName || ""}`.trim()) throw new Error("Each spellcasting trait needs a name.");
		const directTypes = new Set();
		const frequencyKeys = new Set();
		const levels = new Set();
		rows.forEach(row => {
			if (!row.spells?.some(spell => typeof spell === "object" || `${spell || ""}`.trim())) throw new Error(`${this.getSpellRowLabel(row)} needs at least one spell.`);
			if (_SPELL_PROPS_DIRECT.includes(row.type)) {
				if (directTypes.has(row.type)) throw new Error(`Only one ${this.getSpellRowLabel(row).toLowerCase()} row is allowed per spellcasting trait.`);
				directTypes.add(row.type);
				return;
			}
			if (_SPELL_PROPS_FREQUENCY.includes(row.type)) {
				if (!/^\d+e?$/.test(`${row.key || ""}`)) throw new Error(`${this.getSpellRowLabel(row)} uses a count such as “1” or “1e”.`);
				const key = `${row.type}:${row.key}`;
				if (frequencyKeys.has(key)) throw new Error(`${this.getSpellRowLabel(row)} has a duplicate count.`);
				frequencyKeys.add(key);
				return;
			}
			if (`${row.level ?? ""}`.trim() === "") throw new Error("Spell level is required.");
			const level = Number(row.level);
			if (!Number.isInteger(level) || level < 0 || level > 9) throw new Error("Spell levels must be whole numbers from 0 to 9.");
			if (levels.has(level)) throw new Error(`Spell level ${level} is listed more than once.`);
			levels.add(level);
			if (row.slots != null && `${row.slots}` !== "" && (!Number.isInteger(Number(row.slots)) || Number(row.slots) < 0)) throw new Error("Spell slots must be a non-negative whole number.");
			if (row.lower != null && `${row.lower}` !== "" && (!Number.isInteger(Number(row.lower)) || Number(row.lower) < 0 || Number(row.lower) > level)) throw new Error("The lower spell level must be between 0 and the row's spell level.");
		});
	}

	static getSpellRowLabel (row) {
		return this.SPELL_ROW_TYPES.find(it => it.value === row.type)?.label || _toTitleCase(row.type);
	}

	static getLegendaryActionCost (name) {
		const match = /\s*\(Costs?\s+(\d+)\s+Actions?\)\s*$/i.exec(`${name || ""}`);
		return match ? Number(match[1]) : 1;
	}

	static getLegendaryActionBaseName (name) {
		return `${name || ""}`.replace(/\s*\(Costs?\s+\d+\s+Actions?\)\s*$/i, "").trim();
	}

	static getLegendaryActionName ({name, cost}) {
		const clean = this.getLegendaryActionBaseName(name);
		const numCost = Number(cost);
		if (!Number.isInteger(numCost) || numCost < 1) throw new Error("Legendary action costs must be positive whole numbers.");
		return numCost === 1 ? clean : `${clean} (Costs ${numCost} Actions)`;
	}

	static parseEntryArrays (rawByProp) {
		return Object.fromEntries(Object.entries(rawByProp).map(([prop, raw]) => {
			let parsed;
			try {
				parsed = JSON.parse(raw || "[]");
			} catch (e) {
				throw new Error(`${_toTitleCase(prop)} entries contain invalid JSON: ${e.message}`, {cause: e});
			}
			if (!Array.isArray(parsed)) throw new Error(`${_toTitleCase(prop)} entries must be a JSON array.`);
			return [prop, parsed];
		}));
	}
}
