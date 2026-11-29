import {HubStoreError} from "./hub-store-error.js";
import {getHealedHp, resolveApplicableMaxHp} from "./hub-semantic-hp.js";
import {stripCarryAuthority} from "./hub-carry-authority.js";
import {expandEffectGroup, getStableEffectJson, resolveEffectGroup} from "./hub-effect-groups.js";
import {clampExhaustionLevel} from "../rules/rules-exhaustion.js";
import {normalizeCounterResourceBinding, resolveCounterResource, setCounterResourceCurrent} from "./hub-source-costs.js";

// The pure, versioned semantic-operation catalog from ADR 0012. Shared verbatim between the Hub server
// (`server/src/hub-actions.js` re-exports these) and the Character Sheet, so damage/heal/condition/spell-slot
// formulas are never duplicated across the wire. Every function here is deterministic and side-effect free for a
// given validated character document plus normalized operation.
export const SEMANTIC_OPERATION_VERSION = 1;
export const SEMANTIC_OPERATION_KINDS = Object.freeze([
	"hp.damage",
	"hp.heal",
	"condition.add",
	"condition.remove",
	"spell_slot.spend",
	"spell_slot.restore",
]);
export const SEMANTIC_MODIFIER_OPERATION_VERSION = 2;
export const SEMANTIC_MODIFIER_OPERATION_KINDS = Object.freeze([
	"named_modifier.add",
	"named_modifier.update",
	"named_modifier.remove",
	"effect_group.apply",
	"effect_group.remove",
	"hp.temp_grant",
	"hp.temp_set",
	"inspiration.set",
	"exhaustion.adjust",
	"resource.spend",
	"resource.restore",
	"pact_slot.spend",
	"pact_slot.restore",
	"hit_dice.spend",
	"hit_dice.restore",
	"death_save.set",
]);
// The r18 counter pack: DM-direct version-2 counter kinds whose BFF admission stays behind the dark
// `character.dm_typed_actions.v1` capability until the DM controls ship. Always a suffix of the list above.
export const SEMANTIC_COUNTER_OPERATION_KINDS = Object.freeze(SEMANTIC_MODIFIER_OPERATION_KINDS.slice(6));
export const SEMANTIC_TEMP_HP_GRANT_MAX = 200;
export const SEMANTIC_COUNTER_HIT_DICE = Object.freeze(["d6", "d8", "d10", "d12"]);
export const SEMANTIC_MODIFIER_PROTOCOL_MARKER = "_hubNamedModifierProtocolVersion";

export function hasNamedModifierProtocolV2 (data) {
	return data?.[SEMANTIC_MODIFIER_PROTOCOL_MARKER] === SEMANTIC_MODIFIER_OPERATION_VERSION;
}

const _SEMANTIC_MODIFIER_TYPES = new Set([
	"d20:all",
	"ac", "initiative", "attack", "attack:melee", "attack:ranged",
	"damage",
	"speed:walk", "speed:fly", "speed:swim", "speed:climb", "speed:burrow",
	"spellDc", "spellAttack", "concentration",
	"save:all", "save:str", "save:dex", "save:con", "save:int", "save:wis", "save:cha",
	"check:all", "check:str", "check:dex", "check:con", "check:int", "check:wis", "check:cha",
	"skill:all", "passive:all",
	"hp",
	"ability:str", "ability:dex", "ability:con", "ability:int", "ability:wis", "ability:cha",
	"sense:darkvision", "sense:blindsight", "sense:tremorsense", "sense:truesight",
	"proficiencyBonus", "carryCapacity",
	...[
		"acrobatics", "animalhandling", "arcana", "athletics", "deception", "history", "insight",
		"intimidation", "investigation", "medicine", "nature", "perception", "performance", "persuasion",
		"religion", "sleightofhand", "stealth", "survival",
	].flatMap(skill => [`skill:${skill}`, `passive:${skill}`]),
]);
export const SEMANTIC_MODIFIER_TYPES = Object.freeze([..._SEMANTIC_MODIFIER_TYPES]);
const _MODIFIER_ABILITIES = new Set(["str", "dex", "con", "int", "wis", "cha"]);
const _MODIFIER_FIELDS = new Set([
	"name", "type", "value", "note", "enabled", "conditional", "duration",
	"advantage", "disadvantage", "setMinimum", "bonusDie",
	"perLevel", "proficiencyBonus", "halfProficiency", "abilityMod",
]);
const _MODIFIER_BOOLEAN_FIELDS = new Set([
	"enabled", "advantage", "disadvantage", "perLevel", "proficiencyBonus", "halfProficiency",
]);
const _MODIFIER_ROLL_TYPES = new Set([
	"d20:all", "initiative", "attack",
	"save:all", "save:str", "save:dex", "save:con", "save:int", "save:wis", "save:cha",
	"check:all", "check:str", "check:dex", "check:con", "check:int", "check:wis", "check:cha",
	"skill:all",
	...[
		"acrobatics", "animalhandling", "arcana", "athletics", "deception", "history", "insight",
		"intimidation", "investigation", "medicine", "nature", "perception", "performance", "persuasion",
		"religion", "sleightofhand", "stealth", "survival",
	].map(skill => `skill:${skill}`),
]);

export function isSupportedSemanticOperation ({kind, version} = {}) {
	return version === SEMANTIC_OPERATION_VERSION
		? SEMANTIC_OPERATION_KINDS.includes(kind)
		: version === SEMANTIC_MODIFIER_OPERATION_VERSION
			? SEMANTIC_MODIFIER_OPERATION_KINDS.includes(kind)
			: false;
}

/**
 * The one protocol-7 fence predicate. Every history, realtime, redaction and admission fence must call this rather
 * than matching a kind prefix, so a new version-2 kind cannot reach a protocol-6 reader through a missed site.
 */
export function isProtocol7OperationKind (kind) {
	return SEMANTIC_MODIFIER_OPERATION_KINDS.includes(kind);
}

export function isProtocol7OperationEvent (event) {
	const operation = event?.payload?.operation;
	return (event?.type ?? event?.event_type) === "character.operation.applied"
		&& operation?.version === SEMANTIC_MODIFIER_OPERATION_VERSION
		&& isProtocol7OperationKind(operation.kind);
}

export function isKnownSemanticOperationKind (kind) {
	return SEMANTIC_OPERATION_KINDS.includes(kind) || SEMANTIC_MODIFIER_OPERATION_KINDS.includes(kind);
}

function getPositiveFiniteNumber (value, label, {isInteger = false} = {}) {
	const number = Number(value);
	if (!Number.isFinite(number) || number <= 0 || Math.abs(number) > Number.MAX_SAFE_INTEGER) {
		throw new HubStoreError("OPERATION_INVALID", `${label} must be a positive finite safe number.`);
	}
	if (isInteger && !Number.isInteger(number)) {
		throw new HubStoreError("OPERATION_INVALID", `${label} must be an integer.`);
	}
	return number;
}

function getSlotLevel (value) {
	const level = Number(value);
	if (!Number.isInteger(level) || level < 1 || level > 9) {
		throw new HubStoreError("OPERATION_INVALID", `Spell-slot level must be an integer from 1 through 9.`);
	}
	return level;
}

function normalizeConditionReference (value) {
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		throw new HubStoreError("OPERATION_INVALID", `Condition reference is required.`);
	}
	const unknown = Object.keys(value).filter(key => !["name", "source"].includes(key));
	if (unknown.length) throw new HubStoreError("OPERATION_INVALID", `Condition reference contains unsupported fields.`);
	const name = typeof value.name === "string" ? value.name.trim() : "";
	const source = typeof value.source === "string" ? value.source.trim() : "";
	if (!name || name.length > 100 || !source || source.length > 30) {
		throw new HubStoreError("OPERATION_INVALID", `Condition reference is invalid.`);
	}
	return {name, source};
}

function normalizeModifierText (value, label, maxLength, {isRequired = false} = {}) {
	if (value == null && !isRequired) return undefined;
	if (typeof value !== "string" || value.length > maxLength) {
		throw new HubStoreError("OPERATION_INVALID", `${label} must be a string of at most ${maxLength} characters.`);
	}
	const normalized = value.trim();
	// eslint-disable-next-line no-control-regex
	if ((isRequired && !normalized) || /[\u0000-\u001f\u007f<>]/.test(normalized)) {
		throw new HubStoreError("OPERATION_INVALID", `${label} is invalid.`);
	}
	return normalized;
}

function normalizeModifierType (value) {
	if (typeof value !== "string" || value.length > 80) {
		throw new HubStoreError("OPERATION_INVALID", `Modifier type is invalid.`);
	}
	const type = value.trim();
	if (
		!_SEMANTIC_MODIFIER_TYPES.has(type)
	) throw new HubStoreError("OPERATION_INVALID", `Modifier type is unsupported.`);
	return type;
}

function normalizeModifierValue (value, label = "Modifier value") {
	if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > 1000) {
		throw new HubStoreError("OPERATION_INVALID", `${label} must be a finite number from -1000 through 1000.`);
	}
	return value;
}

function normalizeManualModifierFields (value, {isPartial = false} = {}) {
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		throw new HubStoreError("OPERATION_INVALID", `Modifier data is required.`);
	}
	const unknown = Object.keys(value).filter(key => !_MODIFIER_FIELDS.has(key));
	if (unknown.length) throw new HubStoreError("OPERATION_INVALID", `Modifier data contains unsupported fields.`);
	if (!isPartial && (!Object.hasOwn(value, "name") || !Object.hasOwn(value, "type") || !Object.hasOwn(value, "value"))) {
		throw new HubStoreError("OPERATION_INVALID", `Modifier name, type, and value are required.`);
	}
	if (isPartial && !Object.keys(value).length) {
		throw new HubStoreError("OPERATION_INVALID", `At least one modifier field must be updated.`);
	}
	const out = {};
	if (Object.hasOwn(value, "name")) out.name = normalizeModifierText(value.name, "Modifier name", 100, {isRequired: true});
	if (Object.hasOwn(value, "type")) out.type = normalizeModifierType(value.type);
	if (Object.hasOwn(value, "value")) out.value = normalizeModifierValue(value.value);
	for (const field of ["note", "conditional", "duration"]) {
		if (!Object.hasOwn(value, field)) continue;
		const text = normalizeModifierText(value[field], `Modifier ${field}`, field === "note" ? 500 : 200) ?? "";
		if (isPartial && !text) out[field] = null;
		else if (text || field === "note") out[field] = text;
	}
	for (const field of _MODIFIER_BOOLEAN_FIELDS) {
		if (!Object.hasOwn(value, field)) continue;
		if (typeof value[field] !== "boolean") throw new HubStoreError("OPERATION_INVALID", `Modifier ${field} must be a boolean.`);
		out[field] = value[field];
	}
	const targetType = out.type || value.type;
	if (out.conditional && targetType != null && !_MODIFIER_ROLL_TYPES.has(targetType)) {
		throw new HubStoreError("OPERATION_INVALID", `Modifier conditions require a supported roll target.`);
	}
	if (
		["advantage", "disadvantage"].some(field => out[field])
		&& targetType != null
		&& !_MODIFIER_ROLL_TYPES.has(targetType)
	) {
		throw new HubStoreError("OPERATION_INVALID", `Modifier advantage fields require a supported roll target.`);
	}
	if (Object.hasOwn(value, "setMinimum") && value.setMinimum != null && targetType != null && !_MODIFIER_ROLL_TYPES.has(targetType)) {
		throw new HubStoreError("OPERATION_INVALID", `Modifier minimum requires a supported roll target.`);
	}
	if (Object.hasOwn(value, "bonusDie") && value.bonusDie != null && targetType != null && !_MODIFIER_ROLL_TYPES.has(targetType)) {
		throw new HubStoreError("OPERATION_INVALID", `Modifier bonus dice require a supported roll target.`);
	}
	if (
		Object.hasOwn(value, "abilityMod")
		&& value.abilityMod != null
		&& targetType != null
		&& (!targetType.startsWith("skill:") || targetType === "skill:all")
	) {
		throw new HubStoreError("OPERATION_INVALID", `Modifier ability scaling requires a skill target.`);
	}
	if (Object.hasOwn(value, "setMinimum")) {
		out.setMinimum = isPartial && value.setMinimum == null
			? null
			: normalizeModifierValue(value.setMinimum, "Modifier minimum");
	}
	if (Object.hasOwn(value, "bonusDie")) {
		if (isPartial && value.bonusDie == null) {
			out.bonusDie = null;
		} else if (typeof value.bonusDie !== "string" || !/^(?:d(?:4|6|8|10|12|20|100)|(?:[1-9]|1[0-9]|20)d(?:4|6|8|10|12|20|100))$/.test(value.bonusDie)) {
			throw new HubStoreError("OPERATION_INVALID", `Modifier bonus die is invalid.`);
		} else {
			out.bonusDie = value.bonusDie.startsWith("d") ? `1${value.bonusDie}` : value.bonusDie;
		}
	}
	if (Object.hasOwn(value, "abilityMod")) {
		if (isPartial && value.abilityMod == null) out.abilityMod = null;
		else {
			if (!_MODIFIER_ABILITIES.has(value.abilityMod)) throw new HubStoreError("OPERATION_INVALID", `Modifier ability is invalid.`);
			out.abilityMod = value.abilityMod;
		}
	}
	return out;
}

function normalizeModifierId (value) {
	if (
		typeof value !== "string"
		|| !value.length
		|| value.length > 100
		|| value !== value.replace(/^ +| +$/g, "")
		|| value.split("").some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)
	) {
		throw new HubStoreError("OPERATION_INVALID", `Modifier id is invalid.`);
	}
	return value;
}

function validateModifierTargetFields (modifier) {
	if (!modifier || typeof modifier.type !== "string" || !_SEMANTIC_MODIFIER_TYPES.has(modifier.type)) {
		throw new HubStoreError("OPERATION_INVALID", `Modifier type is unsupported.`);
	}
	const rollFields = ["advantage", "disadvantage"].some(field => modifier[field]);
	if ((rollFields || modifier.setMinimum != null || modifier.bonusDie) && !_MODIFIER_ROLL_TYPES.has(modifier.type)) {
		throw new HubStoreError("OPERATION_INVALID", `Modifier roll fields require a supported roll target.`);
	}
	if (modifier.abilityMod != null && (!modifier.type.startsWith("skill:") || modifier.type === "skill:all")) {
		throw new HubStoreError("OPERATION_INVALID", `Modifier ability scaling requires a skill target.`);
	}
	if (modifier.conditional && !_MODIFIER_ROLL_TYPES.has(modifier.type)) {
		throw new HubStoreError("OPERATION_INVALID", `Modifier conditions require a supported roll target.`);
	}
	if (
		modifier.type === "damage"
		&& ["perLevel", "proficiencyBonus", "halfProficiency"].some(field => modifier[field])
	) {
		throw new HubStoreError("OPERATION_INVALID", `Damage modifiers support flat numeric bonuses only.`);
	}
	if (
		modifier.type === "hp"
		&& modifier.perLevel
		&& (modifier.proficiencyBonus || modifier.halfProficiency)
	) {
		throw new HubStoreError("OPERATION_INVALID", `Per-level hit-point modifiers cannot use proficiency scaling.`);
	}
}

function isManualModifier (modifier) {
	if (!modifier || typeof modifier !== "object" || Array.isArray(modifier)) return false;
	return !Object.hasOwn(modifier, "sourceFeatureId")
		&& !Object.hasOwn(modifier, "sourceType")
		&& !Object.hasOwn(modifier, "_divineFavor")
		&& !(typeof modifier.id === "string" && modifier.id.startsWith("divineFavor:"));
}

function hasMovementType (state, type) {
	if (type === "walk") return true;
	const data = state._data;
	if (Number(data.speed?.[type]) > 0 || Number(data.itemBonuses?.speedStatic?.[type]) > 0) return true;
	const equalTo = data.itemBonuses?.speedEqual?.[type];
	if (equalTo === "walk" || Number(data.speed?.[equalTo]) > 0) return true;
	if (type === "fly" && state.getGemstoneFlightSpeed() > 0) return true;
	if (state._getGrantedSpeedFromStates(type) > 0 || state._getGrantedSpeedFromFeatures(type) > 0) return true;
	return state.getActiveStateEffects().some(effect =>
		effect.type === `${type}Speed` && (effect.equalToWalk || Number(effect.value) > 0),
	);
}

function validateModifierAgainstSheetState (state, modifier, previousModifier) {
	validateModifierTargetFields(modifier);
	if (!modifier.type.startsWith("speed:") || modifier.type === "speed:walk" || modifier.enabled === false) return;
	const type = modifier.type.slice("speed:".length);
	const effectFields = ["type", "value", "enabled", "perLevel", "proficiencyBonus", "halfProficiency"];
	const changedEffect = !previousModifier || effectFields.some(field =>
		previousModifier[field] !== modifier[field],
	);
	if (!changedEffect || !state._getNamedModifierEffectiveValue(modifier) || hasMovementType(state, type)) return;
	throw new HubStoreError(
		"OPERATION_INVALID",
		`A ${type} speed modifier requires that movement type to already be available.`,
	);
}

function applyNamedModifierWithSheetState (data, operation) {
	const CharacterSheetState = globalThis.CharacterSheetState;
	if (typeof CharacterSheetState !== "function") {
		throw new HubStoreError("OPERATION_MECHANICS_UNAVAILABLE", `Character Sheet modifier mechanics are unavailable.`, {status: 503});
	}
	const previousModifier = operation.kind === "named_modifier.update"
		? (data.namedModifiers || []).find(modifier => modifier?.id === operation.arguments.modifierId)
		: null;
	if (operation.kind === "named_modifier.add") {
		const idMatches = (data.namedModifiers || []).filter(modifier => modifier?.id === operation.arguments.modifier.id);
		if (idMatches.length > 1) {
			throw new HubStoreError("OPERATION_MODIFIER_AMBIGUOUS", `Custom modifier identity is ambiguous.`, {status: 409});
		}
	}
	const state = new CharacterSheetState();
	state.loadFromJson(JSON.stringify(data));
	switch (operation.kind) {
		case "named_modifier.add": {
			const addedId = state.addNamedModifier(operation.arguments.modifier);
			if (addedId !== operation.arguments.modifier.id) {
				throw new HubStoreError("OPERATION_MODIFIER_ID_CONFLICT", `Modifier identity already exists with different data.`, {status: 409});
			}
			break;
		}
		case "named_modifier.update":
			if (!state.updateNamedModifier(operation.arguments.modifierId, operation.arguments.updates)) {
				throw new HubStoreError("OPERATION_MODIFIER_AMBIGUOUS", `Custom modifier identity is ambiguous.`, {status: 409});
			}
			break;
		case "named_modifier.remove":
			if (!state.removeNamedModifier(operation.arguments.modifierId)) {
				throw new HubStoreError("OPERATION_MODIFIER_AMBIGUOUS", `Custom modifier identity is ambiguous.`, {status: 409});
			}
			break;
	}
	if (operation.kind !== "named_modifier.remove") {
		const modifierId = operation.kind === "named_modifier.add"
			? operation.arguments.modifier.id
			: operation.arguments.modifierId;
		const modifier = state.getNamedModifiers().find(candidate => candidate?.id === modifierId);
		validateModifierAgainstSheetState(state, modifier, previousModifier);
	}
	const serialized = state.toJson();
	const namedModifiers = structuredClone(serialized.namedModifiers);
	const hasModifierChange = JSON.stringify(namedModifiers) !== JSON.stringify(data.namedModifiers || []);
	const result = {
		...data,
		...(hasModifierChange ? {[SEMANTIC_MODIFIER_PROTOCOL_MARKER]: SEMANTIC_MODIFIER_OPERATION_VERSION} : {}),
		namedModifiers,
		hp: {
			...data.hp,
			current: serialized.hp.current,
			max: serialized.hp.max,
			temp: serialized.hp.temp,
			effectiveMax: serialized.hp.effectiveMax,
		},
	};
	// This mutation may change Strength, passive Might, or a direct carry modifier.
	// The owner Sheet will materialize a fresh summary on its next save.
	return stripCarryAuthority(result);
}

function normalizeEffectGroupModifier (raw) {
	const modifier = normalizeManualModifierFields(raw);
	validateModifierTargetFields(modifier);
	return modifier;
}

function getSheetStateClass () {
	const CharacterSheetState = globalThis.CharacterSheetState;
	if (typeof CharacterSheetState !== "function") {
		throw new HubStoreError("OPERATION_MECHANICS_UNAVAILABLE", `Character Sheet modifier mechanics are unavailable.`, {status: 503});
	}
	return CharacterSheetState;
}

function getEffectGroupMembers (data, key) {
	return (Array.isArray(data.namedModifiers) ? data.namedModifiers : []).filter(modifier => modifier?.effectGroup?.key === key);
}

function writeBackEffectGroupState (data, state) {
	const serialized = state.toJson();
	const namedModifiers = structuredClone(serialized.namedModifiers);
	const hasModifierChange = JSON.stringify(namedModifiers) !== JSON.stringify(data.namedModifiers || []);
	return stripCarryAuthority({
		...data,
		...(hasModifierChange ? {[SEMANTIC_MODIFIER_PROTOCOL_MARKER]: SEMANTIC_MODIFIER_OPERATION_VERSION} : {}),
		namedModifiers,
		hp: {
			...data.hp,
			current: serialized.hp.current,
			max: serialized.hp.max,
			temp: serialized.hp.temp,
			effectiveMax: serialized.hp.effectiveMax,
		},
	});
}

// One group key exists at most once: the same disease twice, or Bless from two casters, is a no-op. Every member
// and the marker are added together or, on any conflict, the whole transform throws and the copy is discarded.
function applyEffectGroupWithSheetState (data, operation) {
	const CharacterSheetState = getSheetStateClass();
	const {group, marker, modifiers, hpCurrentDelta} = operation.arguments;
	if (getEffectGroupMembers(data, group.key).length) return data;
	const state = new CharacterSheetState();
	state.loadFromJson(JSON.stringify(data));
	for (const modifier of modifiers) {
		if (state.addNamedModifier(modifier) !== modifier.id) {
			throw new HubStoreError("OPERATION_MODIFIER_ID_CONFLICT", `Modifier identity already exists with different data.`, {status: 409});
		}
	}
	if (hpCurrentDelta) {
		state._data.hp.current = Math.min(Number(state._data.hp.current || 0) + hpCurrentDelta, state.getUnhalvedMaxHp());
	}
	const out = writeBackEffectGroupState(data, state);
	// Rebuilding modifiers makes the Sheet re-derive a cached hit-point maximum from class levels. A character whose
	// stored maximum was entered by hand would silently lose hit points, so a group fails closed unless the maximum
	// moves by exactly its own `hp` members.
	const maxHpDelta = modifiers.reduce((sum, modifier) => modifier.type === "hp" ? sum + modifier.value : sum, 0);
	const storedMaxHp = Number(data.hp?.max);
	const isMaxHpDerived = storedMaxHp > 0
		? out.hp.max === storedMaxHp + maxHpDelta
		: !maxHpDelta;
	if (!isMaxHpDerived) {
		throw new HubStoreError(
			"OPERATION_HP_MAX_NOT_DERIVED",
			`This character's hit-point maximum is not derived from class levels; adjust it on the Character Sheet.`,
			{status: 409},
		);
	}
	if (marker) {
		out.conditions = Array.isArray(out.conditions) ? out.conditions : [];
		const identity = getConditionIdentity(marker);
		if (!out.conditions.some(condition => getConditionIdentity(condition) === identity)) {
			out.conditions.push(structuredClone(marker));
		}
	}
	return out;
}

// Removes every linked member and the disease marker together. Members the owner already deleted locally are
// tolerated, so removing an absent or partial group is idempotent.
function removeEffectGroupWithSheetState (data, operation) {
	const {group} = operation.arguments;
	const members = getEffectGroupMembers(data, group.key);
	let out = data;
	if (members.length) {
		const CharacterSheetState = getSheetStateClass();
		const allModifiers = data.namedModifiers;
		if (members.some(member => allModifiers.filter(modifier => modifier?.id === member.id).length !== 1)) {
			throw new HubStoreError("OPERATION_MODIFIER_AMBIGUOUS", `Custom modifier identity is ambiguous.`, {status: 409});
		}
		const state = new CharacterSheetState();
		state.loadFromJson(JSON.stringify(data));
		for (const member of members) state.removeNamedModifier(member.id);
		out = writeBackEffectGroupState(data, state);
	}
	if (group.kind === "disease" && Array.isArray(out.conditions)) {
		const identity = getConditionIdentity(group.ref);
		const conditions = out.conditions.filter(condition => getConditionIdentity(condition) !== identity);
		if (conditions.length !== out.conditions.length) out = {...out, conditions};
	}
	return out;
}

// Conditions are stored by the Character Sheet as either `{name, source}` or a legacy bare string; both must
// resolve to the same identity so a server-applied condition dedupes against a locally-stored legacy one.
export function getConditionIdentity (value) {
	const name = typeof value === "string" ? value : value?.name;
	const source = typeof value === "object" && value ? value.source || "XPHB" : "XPHB";
	return `${String(name || "").trim().toLowerCase()}|${String(source || "").trim().toLowerCase()}`;
}

function assertOperationArguments (value, allowedKeys) {
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		throw new HubStoreError("OPERATION_INVALID", `Operation arguments are required.`);
	}
	if (Object.keys(value).some(key => !allowedKeys.includes(key))) {
		throw new HubStoreError("OPERATION_INVALID", `Operation arguments contain unsupported fields.`);
	}
}

function getBoundedInteger (value, {min, max, label, isNonZero = false}) {
	if (!Number.isInteger(value) || value < min || value > max || (isNonZero && value === 0)) {
		throw new HubStoreError("OPERATION_INVALID", `${label} must be an integer from ${min} through ${max}${isNonZero ? `, other than 0` : ""}.`);
	}
	return value;
}

function normalizeCounterBinding (binding) {
	try {
		return normalizeCounterResourceBinding(binding);
	} catch {
		throw new HubStoreError("OPERATION_INVALID", `Resource binding is invalid.`);
	}
}

export function normalizeSemanticOperation ({operationId = null, targetCharacterId, kind, version, arguments: rawArguments}) {
	if (!isKnownSemanticOperationKind(kind)) {
		throw new HubStoreError("OPERATION_INVALID", `Unsupported semantic operation.`);
	}
	if (!isSupportedSemanticOperation({kind, version})) {
		throw new HubStoreError("OPERATION_VERSION_UNSUPPORTED", `Unsupported semantic operation version.`, {status: 409});
	}
	let args;
	switch (kind) {
		case "hp.damage":
		case "hp.heal":
			assertOperationArguments(rawArguments, ["amount"]);
			args = {amount: getPositiveFiniteNumber(rawArguments.amount, "Hit-point amount")};
			break;
		case "condition.add":
		case "condition.remove":
			assertOperationArguments(rawArguments, ["condition"]);
			args = {condition: normalizeConditionReference(rawArguments.condition)};
			break;
		case "spell_slot.spend":
		case "spell_slot.restore":
			assertOperationArguments(rawArguments, ["level", "amount"]);
			args = {
				level: getSlotLevel(rawArguments.level),
				amount: getPositiveFiniteNumber(rawArguments.amount, "Spell-slot amount", {isInteger: true}),
			};
			break;
		case "named_modifier.add": {
			assertOperationArguments(rawArguments, ["modifier"]);
			if (typeof operationId !== "string" || !operationId) {
				throw new HubStoreError("OPERATION_INVALID", `Modifier operation identity is required.`);
			}
			if (
				rawArguments.modifier
				&& typeof rawArguments.modifier === "object"
				&& Object.hasOwn(rawArguments.modifier, "id")
				&& rawArguments.modifier.id !== operationId
			) throw new HubStoreError("OPERATION_INVALID", `Modifier identity must match the operation.`);
			const modifierFields = {...rawArguments.modifier};
			delete modifierFields.id;
			args = {
				modifier: {
					id: operationId,
					name: "Custom Modifier",
					type: "ac",
					value: 0,
					note: "",
					enabled: true,
					...normalizeManualModifierFields(modifierFields),
				},
			};
			validateModifierTargetFields(args.modifier);
			break;
		}
		case "named_modifier.update":
			assertOperationArguments(rawArguments, ["modifierId", "updates"]);
			args = {
				modifierId: normalizeModifierId(rawArguments.modifierId),
				updates: normalizeManualModifierFields(rawArguments.updates, {isPartial: true}),
			};
			break;
		case "named_modifier.remove":
			assertOperationArguments(rawArguments, ["modifierId"]);
			args = {modifierId: normalizeModifierId(rawArguments.modifierId)};
			break;
		case "effect_group.apply": {
			assertOperationArguments(rawArguments, ["group", "mechanicsVersion", "choice", "marker", "modifiers", "hpCurrentDelta"]);
			if (typeof operationId !== "string" || !operationId) {
				throw new HubStoreError("OPERATION_INVALID", `Effect operation identity is required.`);
			}
			normalizeModifierId(operationId);
			args = expandEffectGroup({
				group: rawArguments.group,
				choice: rawArguments.choice,
				operationId,
				mechanicsVersion: rawArguments.mechanicsVersion,
				fnNormalizeModifier: normalizeEffectGroupModifier,
			});
			// Stored canonical arguments re-normalize during replay; anything else is a client trying to author contents.
			for (const field of ["marker", "modifiers", "hpCurrentDelta"]) {
				if (Object.hasOwn(rawArguments, field) && getStableEffectJson(rawArguments[field]) !== getStableEffectJson(args[field])) {
					throw new HubStoreError("OPERATION_INVALID", `Effect group contents are server-defined.`);
				}
			}
			break;
		}
		case "hp.temp_grant": {
			assertOperationArguments(rawArguments, ["amount"]);
			const amount = rawArguments.amount;
			if (!Number.isInteger(amount) || amount < 1 || amount > SEMANTIC_TEMP_HP_GRANT_MAX) {
				throw new HubStoreError("OPERATION_INVALID", `Temporary hit points must be an integer from 1 through ${SEMANTIC_TEMP_HP_GRANT_MAX}.`);
			}
			args = {amount};
			break;
		}
		case "hp.temp_set":
			assertOperationArguments(rawArguments, ["amount"]);
			args = {amount: getBoundedInteger(rawArguments.amount, {min: 0, max: SEMANTIC_TEMP_HP_GRANT_MAX, label: "Temporary hit points"})};
			break;
		case "inspiration.set":
			assertOperationArguments(rawArguments, ["value"]);
			if (typeof rawArguments.value !== "boolean") throw new HubStoreError("OPERATION_INVALID", `Inspiration must be true or false.`);
			args = {value: rawArguments.value};
			break;
		case "exhaustion.adjust":
			assertOperationArguments(rawArguments, ["delta"]);
			args = {delta: getBoundedInteger(rawArguments.delta, {min: -10, max: 10, label: "Exhaustion change", isNonZero: true})};
			break;
		case "resource.spend":
		case "resource.restore":
			assertOperationArguments(rawArguments, ["binding", "amount"]);
			args = {
				binding: normalizeCounterBinding(rawArguments.binding),
				amount: getBoundedInteger(rawArguments.amount, {min: 1, max: 100, label: "Resource amount"}),
			};
			break;
		case "pact_slot.spend":
		case "pact_slot.restore":
			assertOperationArguments(rawArguments, ["amount"]);
			args = {amount: getBoundedInteger(rawArguments.amount, {min: 1, max: 4, label: "Pact-slot amount"})};
			break;
		case "hit_dice.spend":
		case "hit_dice.restore":
			assertOperationArguments(rawArguments, ["die", "amount"]);
			if (!SEMANTIC_COUNTER_HIT_DICE.includes(rawArguments.die)) throw new HubStoreError("OPERATION_INVALID", `Hit die is unsupported.`);
			args = {
				die: rawArguments.die,
				amount: getBoundedInteger(rawArguments.amount, {min: 1, max: 20, label: "Hit-dice amount"}),
			};
			break;
		case "death_save.set":
			assertOperationArguments(rawArguments, ["successes", "failures"]);
			args = {
				successes: getBoundedInteger(rawArguments.successes, {min: 0, max: 3, label: "Death-save successes"}),
				failures: getBoundedInteger(rawArguments.failures, {min: 0, max: 3, label: "Death-save failures"}),
			};
			break;
		case "effect_group.remove": {
			assertOperationArguments(rawArguments, ["group", "mechanicsVersion"]);
			const {group} = resolveEffectGroup({group: rawArguments.group, mechanicsVersion: rawArguments.mechanicsVersion});
			args = {group, mechanicsVersion: rawArguments.mechanicsVersion};
			break;
		}
	}
	return {
		...(operationId == null ? {} : {operationId}),
		kind,
		version,
		targetCharacterId,
		arguments: args,
	};
}

function getSemanticHp (data) {
	const hp = data?.hp;
	if (!hp || typeof hp !== "object" || Array.isArray(hp)) {
		throw new HubStoreError("OPERATION_STATE_INVALID", `Character hit points are unavailable.`, {status: 409});
	}
	// Preserves every other key — notably `effectiveMax`, which operations must carry through
	// byte-for-byte and must never derive or recompute.
	const out = structuredClone(hp);
	for (const key of ["current", "max", "temp"]) {
		const fallback = key === "temp" && hp[key] == null ? 0 : hp[key];
		const value = Number(fallback);
		if (!Number.isFinite(value) || value < 0 || value > Number.MAX_SAFE_INTEGER) {
			throw new HubStoreError("OPERATION_STATE_INVALID", `Character hit points are invalid.`, {status: 409});
		}
		out[key] = value;
	}
	return out;
}

/**
 * The maximum a heal clamps against, or a visible failure.
 *
 * A document that cannot supply a positive maximum is malformed, not "capped at zero". Failing here keeps the
 * operation atomic — nothing is written, no event is emitted, and the character's revision is unchanged —
 * instead of silently converting healing into damage.
 *
 * Uses its own code rather than the shared `OPERATION_STATE_INVALID`, which spell-slot operations also raise, so
 * the client can name the actual remedy without mislabelling a slot failure.
 */
function getApplicableMaxHp (hp) {
	const applicableMax = resolveApplicableMaxHp(hp);
	if (applicableMax == null) {
		throw new HubStoreError(
			"HP_MAX_UNAVAILABLE",
			`Character hit points are missing a usable maximum.`,
			{status: 409},
		);
	}
	return applicableMax;
}

/**
 * exhaustion.adjust through the shared exhaustion rules (`js/rules/rules-exhaustion.js`): the cap is the effective
 * system's death level, so Thelemar gives 10 only while the TGTT master is on (a missing master counts as on) and
 * anything else gives 6. A stored level above the cap reads as the cap, exactly as every other surface reads it.
 * State that is not a non-negative integer fails closed.
 */
export function adjustExhaustionForSettings (settings, current, delta) {
	if (!Number.isInteger(current) || current < 0) {
		throw new HubStoreError("OPERATION_STATE_INVALID", `Exhaustion state is unavailable.`, {status: 409});
	}
	return clampExhaustionLevel(clampExhaustionLevel(current, settings) + delta, settings);
}

function getCounterPool (pool, label) {
	const current = pool?.current;
	const max = pool?.max;
	if (!Number.isSafeInteger(current) || !Number.isSafeInteger(max) || current < 0 || max < 0 || current > max) {
		throw new HubStoreError("OPERATION_STATE_INVALID", `${label} state is unavailable.`, {status: 409});
	}
	return {current, max};
}

function getSpentOrRestored ({kind, current, max, amount, label}) {
	if (kind.endsWith(".spend")) {
		if (current < amount) throw new HubStoreError("RESOURCE_INSUFFICIENT", `Not enough ${label}.`, {status: 409});
		return current - amount;
	}
	return Math.min(max, current + amount);
}

function withCounterResource (fn) {
	try {
		return fn();
	} catch (error) {
		if (error?.code === "SOURCE_COST_UNAVAILABLE" || error?.code === "SOURCE_COST_UNSUPPORTED") {
			throw new HubStoreError("OPERATION_STATE_INVALID", `The resource is unavailable.`, {status: 409});
		}
		throw error;
	}
}

/**
 * @param {object} params
 * @param {object} params.data The stored character document.
 * @param {object} params.operation
 * @param {?object} [params.effectiveSettings] The settings the character is governed by — its own
 * settings with the campaign rules overlay written over them. Omitted, the document's own settings
 * are the effective ones (a detached character, or a client re-applying optimistically).
 */
export function applySemanticOperationWithResult ({data, operation, effectiveSettings = null}) {
	const normalized = normalizeSemanticOperation(operation);
	let out = structuredClone(data);
	switch (normalized.kind) {
		case "hp.damage": {
			const hp = getSemanticHp(out);
			const absorbed = Math.min(hp.temp, normalized.arguments.amount);
			hp.temp -= absorbed;
			hp.current = Math.max(0, hp.current - (normalized.arguments.amount - absorbed));
			out.hp = hp;
			break;
		}
		case "hp.heal": {
			const hp = getSemanticHp(out);
			// Result is bounded by `max(current, applicableMax)` — both already validated as safe numbers — so
			// the intermediate sum can never escape the safe range.
			hp.current = getHealedHp({
				current: hp.current,
				amount: normalized.arguments.amount,
				applicableMax: getApplicableMaxHp(hp),
			});
			out.hp = hp;
			break;
		}
		case "hp.temp_grant": {
			// Temporary hit points never stack: the character keeps whichever pool is larger.
			const hp = getSemanticHp(out);
			if (normalized.arguments.amount > hp.temp) {
				hp.temp = normalized.arguments.amount;
				out.hp = hp;
			}
			break;
		}
		case "hp.temp_set": {
			const hp = getSemanticHp(out);
			if (hp.temp !== normalized.arguments.amount) {
				hp.temp = normalized.arguments.amount;
				out.hp = hp;
			}
			break;
		}
		case "inspiration.set":
			if (out.inspiration !== normalized.arguments.value) out.inspiration = normalized.arguments.value;
			break;
		case "exhaustion.adjust": {
			const current = out.exhaustion ?? 0;
			const next = adjustExhaustionForSettings(effectiveSettings ?? out.settings, current, normalized.arguments.delta);
			if (next !== current) out.exhaustion = next;
			break;
		}
		case "resource.spend":
		case "resource.restore":
			withCounterResource(() => {
				const {binding, amount} = normalized.arguments;
				const {current, max} = resolveCounterResource({data: out, binding});
				const next = getSpentOrRestored({kind: normalized.kind, current, max, amount, label: "resource uses"});
				if (next !== current) setCounterResourceCurrent({data: out, binding, current: next});
			});
			break;
		case "pact_slot.spend":
		case "pact_slot.restore": {
			const slot = out.spellcasting?.pactSlots;
			const {current, max} = getCounterPool(slot, "Pact-slot");
			const next = getSpentOrRestored({kind: normalized.kind, current, max, amount: normalized.arguments.amount, label: "pact slots"});
			if (next !== current) slot.current = next;
			break;
		}
		case "hit_dice.spend":
		case "hit_dice.restore": {
			// A counter only: spending hit dice never heals. Healing remains the player's own rest action.
			const pool = out.hitDice?.[normalized.arguments.die];
			const {current, max} = getCounterPool(pool, "Hit-dice");
			const next = getSpentOrRestored({kind: normalized.kind, current, max, amount: normalized.arguments.amount, label: "hit dice"});
			if (next !== current) pool.current = next;
			break;
		}
		case "death_save.set": {
			const deathSaves = out.deathSaves;
			if (deathSaves != null && (typeof deathSaves !== "object" || Array.isArray(deathSaves))) {
				throw new HubStoreError("OPERATION_STATE_INVALID", `Death-save state is unavailable.`, {status: 409});
			}
			const {successes, failures} = normalized.arguments;
			if (deathSaves?.successes !== successes || deathSaves?.failures !== failures) {
				out.deathSaves = {...deathSaves, successes, failures};
			}
			break;
		}
		case "condition.add": {
			if (!Array.isArray(out.conditions)) out.conditions = [];
			const identity = getConditionIdentity(normalized.arguments.condition);
			if (!out.conditions.some(condition => getConditionIdentity(condition) === identity)) {
				out.conditions.push(structuredClone(normalized.arguments.condition));
			}
			break;
		}
		case "condition.remove": {
			const identity = getConditionIdentity(normalized.arguments.condition);
			if (getEffectGroupMembers(out, `disease:${identity}`).length) {
				throw new HubStoreError(
					"OPERATION_EFFECT_GROUP_LINKED",
					`This disease has linked effects. Remove the effect group instead.`,
					{status: 409},
				);
			}
			if (Array.isArray(out.conditions)) {
				out.conditions = out.conditions.filter(condition => getConditionIdentity(condition) !== identity);
			}
			break;
		}
		case "spell_slot.spend":
		case "spell_slot.restore": {
			const slot = out.spellcasting?.spellSlots?.[normalized.arguments.level];
			const current = Number(slot?.current);
			const max = Number(slot?.max);
			if (!slot || !Number.isInteger(current) || !Number.isInteger(max) || current < 0 || max < 0 || current > max) {
				throw new HubStoreError("OPERATION_STATE_INVALID", `Spell-slot state is unavailable.`, {status: 409});
			}
			if (normalized.kind === "spell_slot.spend") {
				if (current < normalized.arguments.amount) {
					throw new HubStoreError("RESOURCE_INSUFFICIENT", `Not enough spell slots.`, {status: 409});
				}
				slot.current = current - normalized.arguments.amount;
			} else {
				slot.current = Math.min(max, current + normalized.arguments.amount);
			}
			break;
		}
		case "named_modifier.add": {
			out.namedModifiers = Array.isArray(out.namedModifiers) ? out.namedModifiers : [];
			out = applyNamedModifierWithSheetState(out, normalized);
			break;
		}
		case "named_modifier.update":
		case "named_modifier.remove": {
			const {modifierId} = normalized.arguments;
			const matches = (Array.isArray(out.namedModifiers) ? out.namedModifiers : []).filter(candidate => candidate?.id === modifierId);
			if (matches.length > 1) {
				throw new HubStoreError("OPERATION_MODIFIER_AMBIGUOUS", `Custom modifier identity is ambiguous.`, {status: 409});
			}
			const modifier = matches[0];
			if (!modifier) {
				if (normalized.kind === "named_modifier.remove") break;
				throw new HubStoreError("OPERATION_MODIFIER_NOT_FOUND", `Custom modifier was not found.`, {status: 409});
			}
			if (modifier.effectGroup != null) {
				throw new HubStoreError("OPERATION_MODIFIER_GROUPED", `This modifier belongs to an effect group. Remove the effect group instead.`, {status: 403});
			}
			if (!isManualModifier(modifier)) {
				throw new HubStoreError("OPERATION_MODIFIER_FORBIDDEN", `Feature and item modifiers cannot be changed by this action.`, {status: 403});
			}
			if (normalized.kind === "named_modifier.remove") {
				out = applyNamedModifierWithSheetState(out, normalized);
			} else {
				const updatedModifier = {...modifier};
				for (const [field, value] of Object.entries(normalized.arguments.updates)) {
					if (value == null) delete updatedModifier[field];
					else updatedModifier[field] = structuredClone(value);
				}
				validateModifierTargetFields(updatedModifier);
				out = applyNamedModifierWithSheetState(out, normalized);
			}
			break;
		}
		case "effect_group.apply":
			out = applyEffectGroupWithSheetState(out, normalized);
			break;
		case "effect_group.remove":
			out = removeEffectGroupWithSheetState(out, normalized);
			break;
	}
	return {data: out, changed: JSON.stringify(out) !== JSON.stringify(data)};
}

export function applySemanticOperation ({data, operation, effectiveSettings = null}) {
	return applySemanticOperationWithResult({data, operation, effectiveSettings}).data;
}
