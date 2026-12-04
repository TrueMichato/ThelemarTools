/**
 * Browser/server-shared projection vocabulary and authorization-envelope reader.
 *
 * Keeping the closed vocabulary in this already-required module avoids adding a
 * separate request to the lightweight Hub boot graph.
 */

const freezeChoices = choices => Object.freeze(choices.map(choice => Object.freeze(choice)));

export const ABILITY_CHOICES = freezeChoices([
	{value: "str", label: "Strength"},
	{value: "dex", label: "Dexterity"},
	{value: "con", label: "Constitution"},
	{value: "int", label: "Intelligence"},
	{value: "wis", label: "Wisdom"},
	{value: "cha", label: "Charisma"},
]);
export const ABILITY_KEYS = Object.freeze(ABILITY_CHOICES.map(choice => choice.value));

export const MOVEMENT_CHOICES = freezeChoices([
	{value: "walk", label: "Walking"},
	{value: "fly", label: "Flying"},
	{value: "swim", label: "Swimming"},
	{value: "climb", label: "Climbing"},
	{value: "burrow", label: "Burrowing"},
]);
export const MOVEMENT_KEYS = Object.freeze(MOVEMENT_CHOICES.map(choice => choice.value));

export const SKILL_TO_ABILITY = Object.freeze({
	athletics: "str",
	acrobatics: "dex",
	sleightOfHand: "dex",
	stealth: "dex",
	arcana: "int",
	history: "int",
	investigation: "int",
	nature: "int",
	religion: "int",
	animalHandling: "wis",
	insight: "wis",
	medicine: "wis",
	perception: "wis",
	survival: "wis",
	deception: "cha",
	intimidation: "cha",
	performance: "cha",
	persuasion: "cha",
	cooking: "wis",
	culture: "wis",
	endurance: "con",
	engineering: "int",
	harvesting: "dex",
	linguistics: "wis",
	might: "str",
});

export const SKILL_CHOICES = freezeChoices([
	{value: "athletics", label: "Athletics"},
	{value: "acrobatics", label: "Acrobatics"},
	{value: "sleightOfHand", label: "Sleight of Hand"},
	{value: "stealth", label: "Stealth"},
	{value: "arcana", label: "Arcana"},
	{value: "history", label: "History"},
	{value: "investigation", label: "Investigation"},
	{value: "nature", label: "Nature"},
	{value: "religion", label: "Religion"},
	{value: "animalHandling", label: "Animal Handling"},
	{value: "insight", label: "Insight"},
	{value: "medicine", label: "Medicine"},
	{value: "perception", label: "Perception"},
	{value: "survival", label: "Survival"},
	{value: "deception", label: "Deception"},
	{value: "intimidation", label: "Intimidation"},
	{value: "performance", label: "Performance"},
	{value: "persuasion", label: "Persuasion"},
	{value: "cooking", label: "Cooking"},
	{value: "culture", label: "Culture"},
	{value: "endurance", label: "Endurance"},
	{value: "engineering", label: "Engineering"},
	{value: "harvesting", label: "Harvesting"},
	{value: "linguistics", label: "Linguistics"},
	{value: "might", label: "Might"},
]);
export const SKILL_KEYS = Object.freeze(SKILL_CHOICES.map(choice => choice.value));

export const SKILL_RANK_CHOICES = freezeChoices([
	{value: "none", label: "Not trained"},
	{value: "half", label: "Half proficiency"},
	{value: "proficient", label: "Proficient"},
	{value: "expertise", label: "Expertise"},
]);
export const SKILL_RANKS = Object.freeze(SKILL_RANK_CHOICES.map(choice => choice.value));

export const PROJECTION_FIELD_KEYS = Object.freeze([
	"identity",
	"species",
	"classes",
	"abilities",
	"saves",
	"skills",
	"ac",
	"hp",
	"speed",
	"senses",
	"conditions",
	"diseases",
	"exhaustion",
	"inventorySummary",
	"carrySummary",
]);

export const PROJECTION_PRESET_KEYS = Object.freeze(["table", "minimal", "open", "private"]);
export const PROJECTION_OVERRIDE_MODES = Object.freeze(["share", "hide", "replace"]);

/**
 * Client-side reader for ADR 0011 authorization envelopes.
 *
 * Every character read now returns one of three shapes, discriminated by `kind`:
 *
 * - `owner_truth`  — `{character, policy, projectionRevision}`
 * - `dm_truth`     — `{character, peerPreview, projectionRevision}`
 * - `peer_profile` — `{id, campaignId, revision, projectionRevision, data}`
 *
 * A peer profile is a projection, not a character document: its `data` holds the
 * derived catalog, not canonical fields. Reading one as though it were canonical is
 * how privacy leaks and silent misrenders happen, so `getCanonicalCharacter()` throws
 * rather than returning something plausible.
 */

export class HubProjectionScopeError extends Error {
	constructor (kind) {
		super(`Canonical character data is not available for a "${kind}" projection.`);
		this.name = "HubProjectionScopeError";
		this.code = "CHARACTER_PROJECTION_SCOPED";
		this.kind = kind;
	}
}

const ENVELOPE_KINDS = new Set(["owner_truth", "dm_truth", "peer_profile"]);
const ABILITY_LABELS = new Map(ABILITY_CHOICES.map(choice => [choice.value, choice.label.slice(0, 3).toUpperCase()]));
const MOVEMENT_LABELS = new Map(MOVEMENT_CHOICES.map(choice => [choice.value, choice.label]));
const SKILL_LABELS = new Map(SKILL_CHOICES.map(choice => [choice.value, choice.label]));
const SKILL_RANK_LABELS = new Map(SKILL_RANK_CHOICES.map(choice => [choice.value, choice.label]));

export const PROJECTION_FIELD_LABELS = Object.freeze({
	identity: "Name and portrait",
	species: "Species",
	classes: "Classes",
	abilities: "Ability scores",
	saves: "Saving throws",
	skills: "Skills",
	ac: "Armour class",
	hp: "Hit points",
	speed: "Speed",
	senses: "Senses",
	conditions: "Conditions",
	diseases: "Diseases",
	exhaustion: "Exhaustion",
	inventorySummary: "Inventory summary",
	carrySummary: "Carried weight",
});

export const CHARACTER_ACCESS_MODES = Object.freeze({
	OWNER: "owner",
	DM_READ_ONLY: "dm_readonly",
});

export function isProjectionEnvelope (value) {
	return !!value && typeof value === "object" && ENVELOPE_KINDS.has(value.kind);
}

export function isCanonicalProjection (projection) {
	return projection?.kind === "owner_truth" || projection?.kind === "dm_truth";
}

export function getCanonicalProjectionAccess (projection) {
	if (projection?.kind === "owner_truth") return CHARACTER_ACCESS_MODES.OWNER;
	if (projection?.kind === "dm_truth") return CHARACTER_ACCESS_MODES.DM_READ_ONLY;
	return null;
}

/**
 * The canonical character document, for surfaces authorized to edit or inspect truth.
 * @throws {HubProjectionScopeError} when the requester only holds a peer profile
 */
export function getCanonicalCharacter (projection) {
	if (isCanonicalProjection(projection)) return projection.character;
	throw new HubProjectionScopeError(projection?.kind || "unknown");
}

export function getCanonicalCharacterWithOperationWatermark (projection) {
	const character = getCanonicalCharacter(projection);
	if (!character || typeof character !== "object" || Array.isArray(character)) {
		throw new TypeError("Canonical character data is unavailable.");
	}
	return {
		...character,
		...(Number.isInteger(projection.operationWatermark) && projection.operationWatermark >= 0
			? {operationWatermark: projection.operationWatermark}
			: {}),
	};
}

/** The peer-facing profile: the owner's own preview, the DM's preview, or a peer read. */
export function getPeerProfile (projection) {
	if (projection?.kind === "peer_profile") return projection;
	if (projection?.kind === "dm_truth") return projection.peerPreview || null;
	return null;
}

export function getProjectionId (projection) {
	if (projection?.kind === "peer_profile") return projection.id;
	if (projection?.kind) return projection.character?.id || null;
	return projection?.id || null;
}

export function getProjectionRevision (projection) {
	return {
		revision: projection?.kind === "peer_profile" ? projection.revision : projection?.character?.revision,
		projectionRevision: projection?.projectionRevision ?? null,
	};
}

/**
 * A single display view shared by the roster, activity copy, target pickers and Party
 * Tracker, so no consumer has to branch on `kind` itself. Fields the policy withheld are
 * simply absent — callers must render an omission, never a placeholder that implies a
 * value exists.
 */
export function getProjectionView (projection) {
	if (projection?.kind === "peer_profile") return getPeerView(projection);
	// `/api/characters` is owner-scoped and still returns raw documents, so a bare
	// character is treated as truth. Anything with a `kind` must go through the
	// envelope path above.
	const character = projection?.kind ? projection.character : projection;
	if (!character?.data) return {id: projection?.id || null, isTruth: false, name: null, classes: [], hp: null, ac: null, carrySummary: null};
	const data = character.data || {};
	return {
		id: character.id,
		isTruth: true,
		name: typeof data.name === "string" && data.name.trim() ? data.name.trim() : null,
		classes: (Array.isArray(data.classes) ? data.classes : [])
			.filter(cls => cls?.name)
			.map(cls => ({name: cls.name, level: Number(cls.level)})),
		hp: data.hp && typeof data.hp === "object"
			? {current: Number(data.hp.current), max: getViewMaxHp(data.hp)}
			: null,
		ac: getAcValue(data.ac),
		// Truth envelopes carry a server-validated summary alongside the document; the raw
		// `data.carry` block is deliberately NOT read here, because only the server can vouch
		// that it is still current.
		carrySummary: projection?.carrySummary && typeof projection.carrySummary === "object" ? {...projection.carrySummary} : null,
	};
}

function getPeerView (projection) {
	const data = projection.data || {};
	return {
		id: projection.id,
		isTruth: false,
		name: typeof data.identity?.name === "string" ? data.identity.name : null,
		classes: (Array.isArray(data.classes) ? data.classes : []).map(cls => ({name: cls.name, level: Number(cls.level)})),
		hp: data.hp ? {current: Number(data.hp.current), max: getViewMaxHp(data.hp), state: data.hp.state} : null,
		ac: getAcValue(data.ac),
		// Present only when this peer shared it; absent otherwise, so no consumer can infer a
		// withheld carrying load from its shape.
		carrySummary: data.carrySummary && typeof data.carrySummary === "object" ? {...data.carrySummary} : null,
	};
}

/**
 * The maximum to show a reader: the applicable maximum when the document carries one, else the
 * stored base maximum. Prevents a document whose base maximum was never recalculated from being
 * rendered as "HP 25/0", and shows item and strain adjustments the base value omits.
 */
function getViewMaxHp (hp) {
	const effective = Number(hp?.effectiveMax);
	if (Number.isFinite(effective) && effective > 0) return effective;
	return Number(hp?.max);
}

function getAcValue (ac) {
	const value = Number(typeof ac === "object" && ac !== null ? ac.value : ac);
	return Number.isFinite(value) ? value : null;
}

export function getProjectionName (projection, fallback = "Unnamed Character") {
	return getProjectionView(projection).name || fallback;
}

/**
 * The roster summary line. Each segment is omitted rather than defaulted when the policy
 * withheld it, so a peer cannot infer a hidden value from a placeholder.
 */
export function getProjectionSummary (projection) {
	const view = getProjectionView(projection);
	const classes = view.classes
		.map(cls => `${cls.name}${Number.isFinite(cls.level) ? ` ${cls.level}` : ""}`)
		.join(" / ");
	let hp = "";
	if (view.hp?.state) hp = view.hp.state;
	else if (Number.isFinite(view.hp?.current)) {
		hp = `HP ${view.hp.current}${Number.isFinite(view.hp.max) ? `/${view.hp.max}` : ""}`;
	}
	const ac = view.ac == null ? "" : `AC ${view.ac}`;
	return [classes, hp, ac].filter(Boolean).join(" · ") || "Campaign character";
}

/**
 * Peer target lists use peer-visible identity only. A character whose identity the owner
 * hid is absent from the roster metadata and is therefore not peer-targetable.
 */
export function getTargetableProjections ({projections, roster = null}) {
	const list = Array.isArray(projections) ? projections : [];
	if (!Array.isArray(roster)) return list.filter(projection => getProjectionView(projection).name);
	const targetable = new Set(roster.map(entry => entry.characterId));
	return list.filter(projection => targetable.has(getProjectionId(projection)) && getProjectionView(projection).name);
}

/**
 * The owner account id, for owner-scoped surfaces that legitimately hold it — the
 * signed-in player's own character list. A peer profile never carries one, so this
 * returns `null` rather than guessing.
 */
export function getProjectionOwnerAccountId (projection) {
	if (projection?.kind === "peer_profile") return null;
	if (projection?.kind) return projection.character?.ownerAccountId ?? null;
	return projection?.ownerAccountId ?? null;
}

/** Owner attribution comes from roster metadata, never from the character envelope. */
export function getOwnerMembershipId ({roster, characterId}) {
	if (!Array.isArray(roster)) return null;
	return roster.find(entry => entry.characterId === characterId)?.ownerMembershipId || null;
}

export function getProjectionFieldLabel (field) {
	return PROJECTION_FIELD_LABELS[field] || field;
}

/**
 * Field-aware reading rows for a server-issued peer profile. Hidden fields stay absent;
 * this helper formats authorized data but never derives or widens it.
 */
export function getProjectionProfileRows (projection) {
	const profile = getPeerProfile(projection);
	const data = profile?.data || {};
	return PROJECTION_FIELD_KEYS
		.filter(field => Object.hasOwn(data, field))
		.map(field => ({
			field,
			label: getProjectionFieldLabel(field),
			value: describeProjectionFieldValue(field, data[field]),
		}));
}

export function getOmittedProjectionFieldLabels (projection) {
	const profile = getPeerProfile(projection);
	const data = profile?.data || {};
	return PROJECTION_FIELD_KEYS
		.filter(field => !Object.hasOwn(data, field))
		.map(getProjectionFieldLabel);
}

export function describeProjectionFieldValue (field, value) {
	if (value == null) return "None";
	switch (field) {
		case "identity": return [
			value.name,
			value.pronouns,
			value.avatar?.url ? "Portrait shared" : null,
		].filter(Boolean).join(" · ") || "Unnamed";
		case "species": return formatNamedEntry(value);
		case "classes": return formatList(value, entry => {
			const name = formatNamedEntry(entry);
			return `${name}${Number.isFinite(Number(entry?.level)) ? ` ${Number(entry.level)}` : ""}`;
		});
		case "abilities": return formatKeyedValues(value, ABILITY_CHOICES, entry => formatNumber(entry));
		case "saves": return formatKeyedValues(value, ABILITY_CHOICES, entry => {
			const modifier = formatModifier(entry?.modifier);
			return `${modifier}${entry?.proficient ? " (proficient)" : ""}`;
		});
		case "skills": return formatKeyedValues(value, SKILL_CHOICES, entry => {
			const rank = SKILL_RANK_LABELS.get(entry?.rank);
			return [formatModifier(entry?.modifier), rank].filter(Boolean).join(" · ");
		});
		case "ac": return formatNumber(value?.value);
		case "hp": {
			const hp = Number.isFinite(Number(value?.current))
				? `${formatNumber(value.current)}${Number.isFinite(Number(value.max)) ? `/${formatNumber(value.max)}` : ""} HP`
				: null;
			const temp = Number(value?.temp) > 0 ? `${formatNumber(value.temp)} temporary` : null;
			return [hp, temp, value?.state].filter(Boolean).join(" · ") || "None";
		}
		case "speed": return formatKeyedValues(value, MOVEMENT_CHOICES, entry => `${formatNumber(entry)} ft.`);
		case "senses": return formatList(value, entry => `${entry?.name || "Sense"}${Number.isFinite(Number(entry?.range)) ? ` ${formatNumber(entry.range)} ft.` : ""}`);
		case "conditions":
		case "diseases": return formatList(value, entry => `${entry}`);
		case "exhaustion": return typeof value === "number" ? `Level ${formatNumber(value)}` : `${value}`;
		case "inventorySummary": {
			const count = Number(value?.entryCount);
			const summary = Number.isFinite(count) ? `${count} ${count === 1 ? "entry" : "entries"}` : null;
			const items = formatList(value?.publicItems, entry => `${entry?.name || "Item"}${Number.isFinite(Number(entry?.quantity)) ? ` ×${formatNumber(entry.quantity)}` : ""}`);
			return [summary, items !== "None" ? items : null].filter(Boolean).join(" · ") || "None";
		}
		case "carrySummary": {
			const carried = Number.isFinite(Number(value?.carried))
				? `${value.isIndeterminate ? "At least " : ""}${formatNumber(value.carried)} lb.`
				: null;
			const capacity = Number.isFinite(Number(value?.capacity)) ? `${formatNumber(value.capacity)} lb. capacity` : null;
			return [carried, capacity, formatCodeLabel(value?.state)].filter(Boolean).join(" · ") || "None";
		}
		default: return describeProjectionValue(value);
	}
}

function formatKeyedValues (value, choices, fnValue) {
	if (!value || typeof value !== "object" || Array.isArray(value)) return "None";
	const parts = choices
		.filter(choice => Object.hasOwn(value, choice.value))
		.map(choice => {
			const rendered = fnValue(value[choice.value]);
			if (!rendered) return null;
			const label = ABILITY_LABELS.get(choice.value) || MOVEMENT_LABELS.get(choice.value) || SKILL_LABELS.get(choice.value) || choice.label;
			return `${label} ${rendered}`;
		})
		.filter(Boolean);
	return parts.join(" · ") || "None";
}

function formatList (value, fnEntry) {
	if (!Array.isArray(value) || !value.length) return "None";
	return value.map(fnEntry).filter(Boolean).join(", ") || "None";
}

function formatNamedEntry (value) {
	if (!value) return "None";
	if (typeof value === "string") return value;
	return `${value.name || "Unnamed"}${value.source ? ` (${value.source})` : ""}`;
}

function formatModifier (value) {
	const number = Number(value);
	if (!Number.isFinite(number)) return "";
	return number >= 0 ? `+${number}` : `${number}`;
}

function formatNumber (value) {
	const number = Number(value);
	return Number.isFinite(number) ? `${number}` : "";
}

function formatCodeLabel (value) {
	if (typeof value !== "string" || !value.trim()) return "";
	const words = value.replaceAll("_", " ");
	return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

function describeProjectionValue (value) {
	if (value == null) return "None";
	if (Array.isArray(value)) return formatList(value, entry => describeProjectionValue(entry));
	if (typeof value === "object") {
		return Object.entries(value)
			.map(([key, entry]) => `${formatCodeLabel(key)}: ${describeProjectionValue(entry)}`)
			.join(" · ");
	}
	return `${value}`;
}

/*
 * DM counter actions (ADR 0023 r18 counter pack). The campaign page builds these closed v2 operations from form
 * input; bounds mirror the server's strict normalizer, which remains the authority. They live here rather than
 * in a new module so the Hub boot graph does not grow.
 */
const DM_COUNTER_OPERATION_KINDS = Object.freeze({
	hp_temp_set: "hp.temp_set",
	inspiration_set: "inspiration.set",
	exhaustion_adjust: "exhaustion.adjust",
	resource_spend: "resource.spend",
	resource_restore: "resource.restore",
	pact_slot_spend: "pact_slot.spend",
	pact_slot_restore: "pact_slot.restore",
	hit_dice_spend: "hit_dice.spend",
	hit_dice_restore: "hit_dice.restore",
	death_save_set: "death_save.set",
});
export const DM_COUNTER_ACTION_TYPES = Object.freeze(Object.keys(DM_COUNTER_OPERATION_KINDS));
export const DM_COUNTER_HIT_DICE = Object.freeze(["d6", "d8", "d10", "d12"]);
const DM_COUNTER_RESOURCE_BINDING_KINDS = Object.freeze(["feature_use", "item_charge"]);
const DM_COUNTER_TEMP_HP_MAX = 200;
const DM_COUNTER_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isDmCounterActionType (type) {
	return Object.hasOwn(DM_COUNTER_OPERATION_KINDS, type);
}

function isDmCounterOperationKind (kind) {
	return Object.values(DM_COUNTER_OPERATION_KINDS).includes(kind);
}

function parseBoundedInteger (raw, min, max) {
	const text = `${raw ?? ""}`.trim();
	if (!/^[+-]?\d+$/.test(text)) return null;
	const value = Number(text);
	return Number.isSafeInteger(value) && value >= min && value <= max ? value : null;
}

function getDmCounterBindingId (value) {
	if (typeof value !== "string" && !(typeof value === "number" && Number.isFinite(value))) return null;
	const id = `${value}`.trim();
	// eslint-disable-next-line no-control-regex
	return id && id.length <= 200 && !/[\u0000-\u001f\u007f]/.test(id) ? id : null;
}

function getIntegralCounterPool (current, max) {
	return Number.isSafeInteger(current) && Number.isSafeInteger(max) && current >= 0 && current <= max
		? {current, max}
		: null;
}

function getUniqueById (entries) {
	const counts = new Map();
	for (const {id} of entries) {
		const key = DM_COUNTER_UUID_RE.test(id) ? id.toLowerCase() : id;
		counts.set(key, (counts.get(key) || 0) + 1);
	}
	return entries.filter(({id}) => counts.get(DM_COUNTER_UUID_RE.test(id) ? id.toLowerCase() : id) === 1);
}

function getCounterName (value, fallback) {
	return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

/** Feature-use resources and charged inventory entries a DM can name in `resource.spend`/`resource.restore`. */
export function getDmCounterResourceOptions (data) {
	const resources = getUniqueById((Array.isArray(data?.resources) ? data.resources : [])
		.map(resource => ({
			id: getDmCounterBindingId(resource?.id),
			name: getCounterName(resource?.name, "Unnamed resource"),
			pool: getIntegralCounterPool(resource?.current, resource?.max),
		}))
		.filter(entry => entry.id));
	const items = getUniqueById((Array.isArray(data?.inventory) ? data.inventory : [])
		.map(entry => {
			const max = entry?.item?.charges;
			return {
				id: getDmCounterBindingId(entry?.id),
				name: getCounterName(entry?.item?.name, "Unnamed item"),
				pool: Number.isSafeInteger(max) && max > 0 ? getIntegralCounterPool(entry.item.chargesCurrent ?? max, max) : null,
			};
		})
		.filter(entry => entry.id));
	return [
		...resources
			.filter(entry => entry.pool)
			.map(({id, name, pool}) => ({value: `feature_use:${id}`, label: `${name} (${pool.current}/${pool.max})`})),
		...items
			.filter(entry => entry.pool)
			.map(({id, name, pool}) => ({value: `item_charge:${id}`, label: `${name} charges (${pool.current}/${pool.max})`})),
	];
}

export function getDmCounterHitDieOptions (data) {
	return DM_COUNTER_HIT_DICE.map(die => {
		const pool = getIntegralCounterPool(data?.hitDice?.[die]?.current, data?.hitDice?.[die]?.max);
		return {value: die, label: pool ? `${die} (${pool.current}/${pool.max})` : die};
	});
}

function decodeDmCounterBinding (value) {
	const text = typeof value === "string" ? value : "";
	const separator = text.indexOf(":");
	if (separator < 0) return null;
	const kind = text.slice(0, separator);
	const id = getDmCounterBindingId(text.slice(separator + 1));
	return DM_COUNTER_RESOURCE_BINDING_KINDS.includes(kind) && id ? {kind, id} : null;
}

/**
 * Builds the exact `{kind, version: 2, arguments}` body for a DM counter action from raw form values, or throws an
 * Error carrying user-facing copy. Returns null for a non-counter action type.
 */
export function getDmCounterOperation (type, {amount, inspiration, delta, binding, die, successes, failures} = {}) {
	if (!isDmCounterActionType(type)) return null;
	const kind = DM_COUNTER_OPERATION_KINDS[type];
	const getAmount = (min, max, message) => {
		const value = parseBoundedInteger(amount, min, max);
		if (value == null) throw new Error(message);
		return value;
	};
	switch (type) {
		case "hp_temp_set":
			return {kind, version: 2, arguments: {amount: getAmount(0, DM_COUNTER_TEMP_HP_MAX, `Enter a whole number of temporary hit points from 0 to ${DM_COUNTER_TEMP_HP_MAX}; 0 clears them.`)}};
		case "inspiration_set":
			if (!["true", "false"].includes(inspiration)) throw new Error("Choose whether the character has inspiration.");
			return {kind, version: 2, arguments: {value: inspiration === "true"}};
		case "exhaustion_adjust": {
			const value = parseBoundedInteger(delta, -10, 10);
			if (!value) throw new Error("Enter a whole-number exhaustion change from -10 to 10, other than 0.");
			return {kind, version: 2, arguments: {delta: value}};
		}
		case "resource_spend":
		case "resource_restore": {
			const decoded = decodeDmCounterBinding(binding);
			if (!decoded) throw new Error("Choose a feature resource or charged item.");
			return {kind, version: 2, arguments: {binding: decoded, amount: getAmount(1, 100, "Enter a whole number of uses from 1 to 100.")}};
		}
		case "pact_slot_spend":
		case "pact_slot_restore":
			return {kind, version: 2, arguments: {amount: getAmount(1, 4, "Enter a whole number of pact slots from 1 to 4.")}};
		case "hit_dice_spend":
		case "hit_dice_restore":
			if (!DM_COUNTER_HIT_DICE.includes(die)) throw new Error("Choose a hit die size.");
			return {kind, version: 2, arguments: {die, amount: getAmount(1, 20, "Enter a whole number of hit dice from 1 to 20.")}};
		case "death_save_set": {
			const successCount = parseBoundedInteger(successes, 0, 3);
			const failureCount = parseBoundedInteger(failures, 0, 3);
			if (successCount == null || failureCount == null) throw new Error("Enter death-save successes and failures from 0 to 3.");
			return {kind, version: 2, arguments: {successes: successCount, failures: failureCount}};
		}
	}
	return null;
}

/** Bounded success copy for a confirmed DM counter operation; null for any other operation. */
export function getDmCounterStatusMessage (operation, {changed = true} = {}) {
	if (!isDmCounterOperationKind(operation?.kind)) return null;
	if (changed === false) return "No change: the character was already at that value.";
	switch (operation.kind) {
		case "hp.temp_set": return operation.arguments?.amount === 0
			? "Temporary hit points cleared."
			: `Temporary hit points set to ${operation.arguments?.amount}.`;
		case "inspiration.set": return operation.arguments?.value ? "Inspiration given." : "Inspiration removed.";
		case "exhaustion.adjust": return "Exhaustion adjusted.";
		case "resource.spend": return "Resource uses spent.";
		case "resource.restore": return "Resource uses restored.";
		case "pact_slot.spend": return "Pact slots spent.";
		case "pact_slot.restore": return "Pact slots restored.";
		case "hit_dice.spend": return "Hit dice spent.";
		case "hit_dice.restore": return "Hit dice restored.";
		case "death_save.set": return "Death saves set.";
	}
	return null;
}
