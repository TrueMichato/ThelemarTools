import {HubStoreError} from "./hub-store-error.js";

// The closed, server-owned effect-group table from ADR 0023. A DM names a curated row; the server expands it
// into typed named modifiers. Clients never submit modifier contents, so an effect group can express nothing a
// DM could not already express with `named_modifier.add`. Changing any row requires a new mechanics version;
// old versions must stay here so stored events still re-normalize during replay and reconciliation.
export const EFFECT_GROUP_MECHANICS_VERSION = "hub-effect-mechanics-v1";
export const EFFECT_GROUP_KINDS = Object.freeze(["disease", "spell"]);
export const EFFECT_GROUP_MAX_MODIFIERS = 6;

const _disadvantage = (type, note) => ({type, value: 0, disadvantage: true, note});

const _DISEASES = [
	{
		name: "Blinding Sickness",
		source: "PHB",
		note: "Blinded: DM applies it separately via the condition control (not auto-linked)",
		types: ["check:wis", "save:wis"],
	},
	{name: "Filth Fever", source: "PHB", note: "Disadvantage on Str-based attacks (no attack:str type)", types: ["check:str", "save:str"]},
	{name: "Flesh Rot", source: "PHB", note: "Vulnerability to all damage", types: ["check:cha"]},
	{name: "Mindfire", source: "PHB", note: "Confusion-like behaviour in combat", types: ["check:int", "save:int"]},
	{name: "Seizure", source: "PHB", note: "Disadvantage on Dex-based attacks", types: ["check:dex", "save:dex"]},
	{name: "Slimy Doom", source: "PHB", note: "Stunned on taking damage", types: ["check:con", "save:con"]},
];

// DM-direct spell buffs. There are no timers or concentration automation: the DM removes the group explicitly.
// Bless dice reach weapon attacks, saving throws and the Sheet's dice roller, but not the Sheet's spell attack or
// death-save rolls, so the note tells the table to add the die there by hand.
const _AID_HP = ({castLevel}) => 5 * (castLevel - 1);
const _SPELLS = ["PHB", "XPHB"].flatMap(source => [
	{
		name: "Bless",
		source,
		fnModifiers: () => [
			{type: "attack", value: 0, bonusDie: "1d4", note: "Concentration; also add the d4 to spell attacks and death saves by hand"},
			{type: "save:all", value: 0, bonusDie: "1d4", note: "Concentration; also add the d4 to death saves by hand"},
		],
	},
	{name: "Shield of Faith", source, fnModifiers: () => [{type: "ac", value: 2, note: "Concentration"}]},
	{
		name: "Aid",
		source,
		castLevel: {min: 2, isRequired: true},
		fnModifiers: choice => [{type: "hp", value: _AID_HP(choice), note: `Spell level ${choice.castLevel}`}],
		fnHpCurrentDelta: _AID_HP,
	},
]);

const _getRowMap = rows => new Map(rows.map(row => [`${row.name}|${row.source}`.toLowerCase(), row]));

const _TABLES = {
	[EFFECT_GROUP_MECHANICS_VERSION]: {
		disease: _getRowMap(_DISEASES.map(row => ({
			name: row.name,
			source: row.source,
			hasMarker: true,
			fnModifiers: () => row.types.map(type => _disadvantage(type, row.note)),
		}))),
		spell: _getRowMap(_SPELLS),
	},
};

export function getEffectGroupKey ({kind, name, source}) {
	return `${kind}:${`${name}|${source}`.toLowerCase()}`;
}

// Public, non-private `/api/meta` description so a DM UI can offer only curated groups for this server's version.
export function getEffectGroupCapability () {
	const table = _TABLES[EFFECT_GROUP_MECHANICS_VERSION];
	return {
		mechanicsVersion: EFFECT_GROUP_MECHANICS_VERSION,
		groups: EFFECT_GROUP_KINDS.flatMap(kind => [...(table[kind]?.values() || [])].map(row => ({
			kind,
			name: row.name,
			source: row.source,
			key: getEffectGroupKey({kind, name: row.name, source: row.source}),
			...(row.castLevel ? {castLevel: {...row.castLevel}} : {}),
		}))),
	};
}

export function getCuratedEffectGroupRows (kind) {
	return [...(_TABLES[EFFECT_GROUP_MECHANICS_VERSION][kind]?.values() || [])].map(row => ({name: row.name, source: row.source}));
}

function assertPlainObject (value, label) {
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		throw new HubStoreError("OPERATION_INVALID", `${label} is required.`);
	}
}

function assertOnlyKeys (value, keys, label) {
	if (Object.keys(value).some(key => !keys.includes(key))) {
		throw new HubStoreError("OPERATION_INVALID", `${label} contains unsupported fields.`);
	}
}

function getMechanicsTable (mechanicsVersion) {
	if (typeof mechanicsVersion !== "string" || !mechanicsVersion) {
		throw new HubStoreError("OPERATION_INVALID", `Effect mechanics version is required.`);
	}
	const table = _TABLES[mechanicsVersion];
	if (!table) {
		throw new HubStoreError(
			"OPERATION_MECHANICS_VERSION_MISMATCH",
			`Effect mechanics version is not supported by this server.`,
			{status: 409},
		);
	}
	return table;
}

/**
 * Resolve the client's group reference to a curated row. Returns canonical identity only; never trusts a
 * client-supplied key.
 */
export function resolveEffectGroup ({group, mechanicsVersion}) {
	assertPlainObject(group, "Effect group");
	assertOnlyKeys(group, ["kind", "ref", "key"], "Effect group");
	if (!EFFECT_GROUP_KINDS.includes(group.kind)) {
		throw new HubStoreError("OPERATION_INVALID", `Effect group kind is unsupported.`);
	}
	assertPlainObject(group.ref, "Effect group reference");
	assertOnlyKeys(group.ref, ["name", "source"], "Effect group reference");
	const name = typeof group.ref.name === "string" ? group.ref.name.trim() : "";
	const source = typeof group.ref.source === "string" ? group.ref.source.trim() : "";
	if (!name || name.length > 100 || !source || source.length > 30) {
		throw new HubStoreError("OPERATION_INVALID", `Effect group reference is invalid.`);
	}
	const table = getMechanicsTable(mechanicsVersion);
	const row = table[group.kind]?.get(`${name}|${source}`.toLowerCase());
	if (!row) {
		throw new HubStoreError("OPERATION_EFFECT_UNSUPPORTED", `This effect has no curated Hub mechanics.`, {status: 422});
	}
	const key = getEffectGroupKey({kind: group.kind, name: row.name, source: row.source});
	if (Object.hasOwn(group, "key") && group.key !== key) {
		throw new HubStoreError("OPERATION_INVALID", `Effect group contents are server-defined.`);
	}
	return {row, group: {kind: group.kind, ref: {name: row.name, source: row.source}, key}};
}

function normalizeChoice (row, choice) {
	if (choice == null) {
		if (row.castLevel?.isRequired) throw new HubStoreError("OPERATION_INVALID", `This effect requires a spell level.`);
		return null;
	}
	assertPlainObject(choice, "Effect choice");
	assertOnlyKeys(choice, ["castLevel"], "Effect choice");
	if (!row.castLevel) throw new HubStoreError("OPERATION_INVALID", `This effect takes no choice.`);
	const castLevel = choice.castLevel;
	if (castLevel == null) {
		if (row.castLevel.isRequired) throw new HubStoreError("OPERATION_INVALID", `This effect requires a spell level.`);
		return {};
	}
	if (!Number.isInteger(castLevel) || castLevel < row.castLevel.min || castLevel > 9) {
		throw new HubStoreError("OPERATION_INVALID", `Spell level must be an integer from ${row.castLevel.min} through 9.`);
	}
	return {castLevel};
}

/**
 * Deterministically expand a curated group. `fnNormalizeModifier` is the named-modifier normalizer, passed in to
 * keep this module free of a circular import.
 */
export function expandEffectGroup ({group: rawGroup, choice: rawChoice, operationId, mechanicsVersion, fnNormalizeModifier}) {
	const {row, group} = resolveEffectGroup({group: rawGroup, mechanicsVersion});
	const choice = normalizeChoice(row, rawChoice);
	const effectGroup = {key: group.key, kind: group.kind, operationId, mechanicsVersion};
	const rawModifiers = row.fnModifiers(choice || {});
	const label = `${row.name} (${group.kind})`;
	const modifiers = rawModifiers.map((raw, ix) => {
		const fields = fnNormalizeModifier({
			name: rawModifiers.length > 1 && ix > 0 ? `${label} ${ix + 1}` : label,
			enabled: true,
			...raw,
		});
		return {id: `${operationId}:${ix + 1}`, ...fields, effectGroup: {...effectGroup}};
	});
	if (!modifiers.length || modifiers.length > EFFECT_GROUP_MAX_MODIFIERS) {
		throw new HubStoreError("OPERATION_INVALID", `Effect group size is invalid.`);
	}
	const hpCurrentDelta = row.fnHpCurrentDelta ? row.fnHpCurrentDelta(choice || {}) : null;
	return {
		group,
		mechanicsVersion,
		...(choice ? {choice} : {}),
		...(row.hasMarker ? {marker: {name: row.name, source: row.source}} : {}),
		modifiers,
		...(hpCurrentDelta ? {hpCurrentDelta} : {}),
	};
}

// PostgreSQL `jsonb` does not preserve object key order, so a stored, server-expanded payload is compared to a
// fresh expansion with recursively sorted keys.
export function getStableEffectJson (value) {
	if (Array.isArray(value)) return `[${value.map(getStableEffectJson).join(",")}]`;
	if (value && typeof value === "object") {
		return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${getStableEffectJson(value[key])}`).join(",")}}`;
	}
	return JSON.stringify(value);
}
