import {getNpcTrackerCanonicalConditionName, getNpcTrackerConditionsAfterUpdate} from "../dmscreen/npctracker/dmscreen-npctracker-condition.js";
import {getNpcTrackerHpAfterOperation} from "../dmscreen/npctracker/dmscreen-npctracker-hp.js";
import {BestiaryQuickActionsEngine, BestiaryQuickActionsOperationTypes, BestiaryQuickActionsUtil} from "../bestiary/bestiary-quick-actions-engine.js";
import {
	ENCOUNTER_ROLL_PRESETS,
	getEncounterEffectTargets,
	getEncounterIsLegacyPresetId,
	getEncounterModifierForPreset,
	validateEncounterAreaNote,
	validateEncounterModifier,
} from "./encounterworkspace-effects.js";
import {getEncounterResourceDefaults, validateEncounterResources, withEncounterDailySpellDefaults} from "./encounterworkspace-resources.js";
import {getEncounterDamageForMonster} from "./encounterworkspace-damage.js";
import {getEncounterDamageContext, getEncounterFixedHp, getEncounterIsMinion, getEncounterMinionDamageOutcome, validateEncounterMinionRuling} from "./encounterworkspace-minions.js";

const STORAGE_KEY = "encounterWorkspaceState";
const SETTINGS_KEY = "encounterWorkspaceSettings";
const PAGE = "encounterworkspace.html";
const COCKPIT_SETTINGS_KEY = "encounterCockpitSettings";
const VERSION = 8;
const MAX_INSTANCES = 1000;
export const MAX_ENCOUNTER_LOG_ENTRIES = 400;
export const ENCOUNTER_PARTY_SOURCE = "PARTY";
export const ENCOUNTER_PARTY_HASH_PREFIX = "party:";
export const ENCOUNTER_RULESETS = ["phb", "xphb", "tgtt"];
const INSTANCE_KINDS = ["monster", "party"];
const DEATH_SAVE_MODES = ["default", "on", "off"];
const BATTLEFIELD_SCOPES = ["all", "group", "selection"];
const COMBAT_STATUSES = ["setup", "active", "ended"];
const V7_BATTLEFIELD_PRESET_IDS = new Set(["desecrated-dmg", "desecrated-house", "heavy-precipitation-xdmg", "blizzard-idrotf"]);
export const MAX_ENCOUNTER_STATBLOCK_OPERATIONS = 100;
const MAX_OPERATION_SIZE = 200_000;

const copy = value => JSON.parse(JSON.stringify(value));
const ENCOUNTER_ROLL_PRESET_SKILLS = Object.fromEntries(ENCOUNTER_ROLL_PRESETS.filter(it => it.skill).map(it => [it.presetId, it.skill]));

function freezeSnapshot (value) {
	if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
	Object.values(value).forEach(freezeSnapshot);
	return Object.freeze(value);
}

function getHpDefaults (monster) {
	const max = getEncounterFixedHp(monster);
	return {current: max, max, temp: 0};
}

function isHpValue (value) {
	return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER;
}

function validateHp (hp) {
	if (!hp || typeof hp !== "object" || !Object.hasOwn(hp, "current") || !Object.hasOwn(hp, "max")
		|| (hp.current != null && !isHpValue(hp.current))
		|| (hp.max != null && !isHpValue(hp.max)) || !isHpValue(hp.temp)) {
		throw new Error("The saved encounter contains invalid hit points. It has not been changed.");
	}
}

const isRecord = value => value && typeof value === "object" && !Array.isArray(value);
const isFrozenRecord = value => isRecord(value) && Object.isFrozen(value);
const isOptionalString = value => value == null || typeof value === "string";
const isNonEmptyString = value => typeof value === "string" && !!value.trim();
const isRounds = value => value == null || (Number.isSafeInteger(value) && value >= 0);
const isCount = (value, max) => Number.isSafeInteger(value) && value >= 0 && value <= max;

/** Deep-copies an encounter state, sharing frozen monster snapshots instead of re-serialising them. */
export function cloneEncounterState (state) {
	if (!Array.isArray(state?.instances)) return copy(state);
	const monsters = state.instances.map(it => it?.monster);
	const out = copy({...state, instances: state.instances.map(it => isFrozenRecord(it?.monster) ? {...it, monster: null} : it)});
	out.instances.forEach((it, ix) => { if (isFrozenRecord(monsters[ix])) it.monster = monsters[ix]; });
	return out;
}

export function getEncounterIsPartyHash (hash) {
	return typeof hash === "string" && hash.startsWith(ENCOUNTER_PARTY_HASH_PREFIX);
}

/** A monster-shaped snapshot for a party member, so statblock, resource and grouping code can treat it uniformly. */
export function getEncounterPartyMonster ({name, ac = 10, hpMax = 1, speed = 30, initBonus = 0}) {
	if (!isNonEmptyString(name)) throw new Error("A party member needs a name.");
	const dex = Math.max(1, Math.min(30, 10 + 2 * (Number.isSafeInteger(initBonus) ? initBonus : 0)));
	return freezeSnapshot({
		name: name.trim(),
		source: ENCOUNTER_PARTY_SOURCE,
		size: ["M"],
		type: "humanoid",
		ac: [Number.isSafeInteger(ac) ? ac : 10],
		hp: {average: isHpValue(hpMax) ? hpMax : 1, formula: String(isHpValue(hpMax) ? hpMax : 1)},
		speed: {walk: Number.isSafeInteger(speed) && speed >= 0 ? speed : 30},
		str: 10,
		dex,
		con: 10,
		int: 10,
		wis: 10,
		cha: 10,
		passive: 10,
	});
}

/** v8 per-instance fields (all optional in v7 and earlier). */
export function getEncounterInstanceV8Defaults (hash) {
	return {
		kind: getEncounterIsPartyHash(hash) ? "party" : "monster",
		label: null,
		conditionDetails: {},
		effects: [],
		deathSaves: null,
		deathSaveMode: "default",
		defeated: false,
		minionRuling: null,
		templates: [],
		note: "",
		customGroup: null,
		tieOrder: 0,
	};
}

/** Fills v8 fields a caller omitted (hand-built or legacy-reducer instances); present-but-malformed fields are still rejected. */
const withInstanceV8Defaults = instance => ({...getEncounterInstanceV8Defaults(instance.hash), ...instance});
const withStateV8Defaults = state => ({
	battlefield: [],
	groupMeta: {},
	log: [],
	savedEffects: [],
	combat: {status: state.turn?.round > 0 ? "active" : "setup"},
	encounterNote: "",
	autoGrouped: false,
	...state,
});

function validateV8Instance (instance, ids) {
	const invalid = what => { throw new Error(`The saved encounter contains invalid ${what}. It has not been changed.`); };
	if (!INSTANCE_KINDS.includes(instance.kind) || (instance.kind === "party") !== getEncounterIsPartyHash(instance.hash)) invalid("creature kinds");
	if (instance.kind === "party" && (!isRecord(instance.party) || !isOptionalString(instance.party.characterId) || !isOptionalString(instance.party.classLine)
		|| ["ac", "passive", "speed", "initBonus"].some(key => !Number.isSafeInteger(instance.party[key])))) invalid("party members");
	if (!isOptionalString(instance.label) || typeof instance.note !== "string"
		|| (instance.customGroup != null && !isNonEmptyString(instance.customGroup))
		|| !Number.isSafeInteger(instance.tieOrder) || typeof instance.defeated !== "boolean") invalid("creature details");
	if (!isRecord(instance.conditionDetails) || Object.values(instance.conditionDetails).some(it => !isRecord(it) || !isRounds(it.rounds))) invalid("condition details");
	if (!Array.isArray(instance.effects)) invalid("effects");
	const effectIds = new Set();
	for (const effect of instance.effects) {
		if (!isRecord(effect) || !isNonEmptyString(effect.id) || effectIds.has(effect.id) || !isNonEmptyString(effect.name)
			|| !Array.isArray(effect.mods) || effect.mods.some(mod => !isRecord(mod) || typeof mod.target !== "string")
			|| !isRounds(effect.rounds) || (effect.casterId != null && typeof effect.casterId !== "string")) invalid("effects");
		effectIds.add(effect.id);
	}
	if (!DEATH_SAVE_MODES.includes(instance.deathSaveMode)) invalid("death saves");
	if (instance.deathSaves !== null && (!isRecord(instance.deathSaves)
		|| !isCount(instance.deathSaves.successes, 3) || !isCount(instance.deathSaves.failures, 3)
		|| typeof instance.deathSaves.stable !== "boolean" || typeof instance.deathSaves.dead !== "boolean")) invalid("death saves");
	if (!Array.isArray(instance.templates) || instance.templates.some(it => !isRecord(it) || !isNonEmptyString(it.key))) invalid("templates");
	validateEncounterMinionRuling(instance.minionRuling);
	if (ids.has(instance.customGroup)) invalid("creature groups");
}

function validateV8State (raw, ids) {
	const invalid = what => { throw new Error(`The saved encounter contains invalid ${what}. It has not been changed.`); };
	if (!Array.isArray(raw.battlefield)) invalid("battlefield effects");
	const battlefieldIds = new Set();
	for (const entry of raw.battlefield) {
		if (!isRecord(entry) || !isNonEmptyString(entry.id) || battlefieldIds.has(entry.id)
			|| !isNonEmptyString(entry.rule) || !isNonEmptyString(entry.name)
			|| !BATTLEFIELD_SCOPES.includes(entry.scope)
			|| (entry.scope === "group" && !isNonEmptyString(entry.group))
			|| !Array.isArray(entry.ids) || entry.ids.some(id => typeof id !== "string")
			|| !isRounds(entry.rounds) || typeof (entry.note ?? "") !== "string") invalid("battlefield effects");
		battlefieldIds.add(entry.id);
	}
	if (!isRecord(raw.groupMeta) || Object.values(raw.groupMeta).some(it => !isRecord(it))) invalid("group settings");
	for (const meta of Object.values(raw.groupMeta)) {
		if (meta.turnMode != null && !["individual", "shared", "subgroups"].includes(meta.turnMode)) invalid("group turn mode");
		if (meta.subgroupSize != null && (!Number.isSafeInteger(meta.subgroupSize) || meta.subgroupSize < 1 || meta.subgroupSize > MAX_INSTANCES)) invalid("subgroup size");
	}
	if (!Array.isArray(raw.log) || raw.log.some(it => !isRecord(it) || typeof it.text !== "string")) invalid("log entries");
	if (!Array.isArray(raw.savedEffects) || raw.savedEffects.some(it => !isRecord(it) || !isNonEmptyString(it.key) || !isNonEmptyString(it.name))) invalid("saved effects");
	if (!isRecord(raw.combat) || !COMBAT_STATUSES.includes(raw.combat.status)) invalid("combat status");
	if (typeof raw.encounterNote !== "string") invalid("encounter note");
	if (typeof raw.autoGrouped !== "boolean") invalid("group settings");
}

function getV7ModifierMods (modifier, skill) {
	const kind = {advantage: "adv", disadvantage: "dis"}[modifier.mode];
	return modifier.scopes.flatMap(target => [
		...kind ? [{target, kind, value: "", ...skill && target === "skill" ? {skill} : {}}] : [],
		...modifier.bonus ? [{target, kind: "bonus", value: modifier.bonus, ...skill && target === "skill" ? {skill} : {}}] : [],
	]);
}

/** Converts v7 per-instance area notes and roll effects into v8 battlefield entries and effects. The v7 arrays are kept for the legacy UI. */
function migrateV7Effects (state, getPresetSkill) {
	const battlefield = new Map();
	const addToBattlefield = (key, make, id) => {
		if (!battlefield.has(key)) battlefield.set(key, make());
		battlefield.get(key).ids.push(id);
	};
	state.instances.forEach(instance => {
		instance.areaNotes.forEach(note => addToBattlefield(
			`note:${JSON.stringify([note.kind, note.name, note.description])}`,
			() => ({id: `bf:v7:${note.id}`, rule: "custom", name: note.name, scope: "selection", ids: [], rounds: null, note: note.description, origin: `v7-area-note:${note.kind}`}),
			instance.id,
		));
		instance.modifiers.forEach(modifier => {
			if (modifier.presetId && V7_BATTLEFIELD_PRESET_IDS.has(modifier.presetId)) {
				return addToBattlefield(
					`preset:${modifier.presetId}`,
					() => ({id: `bf:v7:${modifier.presetId}`, rule: modifier.presetId, name: modifier.name, scope: "selection", ids: [], rounds: null, note: "", origin: "v7-roll-effect"}),
					instance.id,
				);
			}
			const isDebuff = modifier.mode === "disadvantage" || modifier.bonus < 0;
			instance.effects.push({
				id: `fx:v7:${modifier.id}`,
				key: modifier.presetId ? `preset:${modifier.presetId}` : null,
				name: modifier.name,
				kind: modifier.presetId ? "item" : isDebuff ? "debuff" : "buff",
				mods: getV7ModifierMods(modifier, modifier.presetId ? getPresetSkill(modifier.presetId) : null),
				rounds: null,
				totalRounds: null,
				startRound: null,
				casterId: null,
				concOn: null,
				source: "v7-roll-effect",
			});
		});
	});
	state.battlefield = [...battlefield.values()];
}

export function validateEncounterStatblockOperations (monster, operations) {
	if (!Array.isArray(operations) || operations.length > MAX_ENCOUNTER_STATBLOCK_OPERATIONS) {
		throw new Error("The saved encounter contains an invalid statblock history. It has not been changed.");
	}
	const ids = new Set();
	for (const operation of operations) {
		let serialized;
		try { serialized = JSON.stringify(operation); } catch { /* Rejected below. */ }
		const group = operation?.data?.legendaryGroup ?? operation?.legendaryGroup;
		const isGroupRemoval = isRecord(operation?.data) && Object.hasOwn(operation.data, "legendaryGroup")
			&& operation.data.legendaryGroup === null && !Object.hasOwn(operation, "legendaryGroup");
		const isGroupSet = isRecord(group) && typeof group.name === "string" && !!group.name.trim()
			&& typeof group.source === "string" && !!group.source.trim()
			&& ["lairActions", "regionalEffects", "mythicEncounter"].every(prop => group[prop] == null || Array.isArray(group[prop]));
		if (!isRecord(operation) || typeof operation.id !== "string" || !operation.id.trim()
				|| ids.has(operation.id) || !serialized || serialized.length > MAX_OPERATION_SIZE
				|| !Object.values(BestiaryQuickActionsOperationTypes).includes(operation.type)
				|| (operation.type === "patch" && !isRecord(operation.patch ?? operation.data?.patch))
				|| (operation.type === "addEntry" && !isRecord(operation.data?.entry))
				|| (operation.type === "applyAreaTrait" && !isRecord(operation.data?.entry))
				|| (operation.type === "applyItem" && (!isRecord(operation.data) || !isRecord(operation.data.patch)))
				|| (operation.type === "setLegendaryGroup" && (!isGroupRemoval && (!isGroupSet || operation.data?.legendaryGroup === null)))) {
			throw new Error("The saved encounter contains an invalid statblock operation. It has not been changed.");
		}
		ids.add(operation.id);
	}
	try {
		BestiaryQuickActionsEngine.applyOperations({monster, operations});
	} catch (e) {
		throw new Error(`The saved encounter contains an invalid statblock edit: ${e.message}. It has not been changed.`, {cause: e});
	}
}

export function getEncounterEffectiveMonster (instance) {
	return instance.statblockOperations?.length
		? BestiaryQuickActionsEngine.applyOperations({monster: instance.monster, operations: instance.statblockOperations})
		: instance.monster;
}

export function getStatblockKey (instance) {
	const normalize = value => Array.isArray(value) ? value.map(normalize)
		: isRecord(value) ? Object.fromEntries(Object.keys(value).sort().map(key => [key, normalize(value[key])]))
			: value;
	return JSON.stringify(normalize(getEncounterEffectiveMonster(instance)));
}

export function getEncounterViewGroups (state) {
	const byId = new Map(state.instances.map(it => [it.id, it]));
	const claimed = new Set(state.groups.flatMap(it => it.memberIds));
	const excluded = new Set(state.ungroupedIds);
	const groups = [];
	const implicit = new Map();
	const explicit = new Set();
	for (const instance of state.instances) {
		if (claimed.has(instance.id)) {
			const group = state.groups.find(it => it.memberIds.includes(instance.id));
			if (!explicit.has(group.id)) {
				groups.push({...group, isExplicit: true});
				explicit.add(group.id);
			}
			continue;
		}
		if (excluded.has(instance.id)) {
			groups.push({id: `view:${instance.id}`, memberIds: [instance.id], isExplicit: false});
			continue;
		}
		const key = getStatblockKey(instance);
		let group = implicit.get(key);
		if (!group) {
			group = {id: `view:${instance.id}`, memberIds: [], isExplicit: false};
			implicit.set(key, group);
			groups.push(group);
		}
		group.memberIds.push(instance.id);
	}
	return groups.map(group => ({...group, members: group.memberIds.map(id => byId.get(id))}));
}

export function getEncounterSharedGroup (state, id) {
	return state.groups.find(group => group.sharedTurn && (group.id === id || group.memberIds.includes(id)));
}

export function getEncounterTurnParticipants (state, id, {isEligible = instance => !instance.defeated} = {}) {
	const group = getEncounterSharedGroup(state, id);
	const memberIds = group ? [...group.memberIds] : state.instances.some(it => it.id === id) ? [id] : [];
	const members = memberIds.map(memberId => state.instances.find(it => it.id === memberId)).filter(Boolean);
	const names = new Set(members.map(it => it.customGroup));
	const customGroupName = names.size === 1 ? members[0]?.customGroup ?? null : null;
	const mode = customGroupName ? state.groupMeta[customGroupName]?.turnMode : null;
	return {
		entryId: group?.id ?? id,
		memberIds: members.map(it => it.id),
		eligibleMemberIds: members.filter(isEligible).map(it => it.id),
		customGroupName,
		subgroupId: group && mode === "subgroups" ? group.id : null,
		mode: group ? mode === "subgroups" ? "subgroups" : "shared" : "individual",
		initiative: group ? group.initiative : members[0]?.initiative ?? null,
	};
}

export function getEncounterAreMembersCompatible (state, ids) {
	const members = ids.map(id => state.instances.find(it => it.id === id));
	return members.length > 0 && members.every(it => it && it.kind !== "party" && getStatblockKey(it) === getStatblockKey(members[0]));
}

export function getEncounterCompatibleGroups (state, id) {
	const instance = state.instances.find(it => it.id === id);
	if (!instance) throw new Error("This encounter monster no longer exists.");
	const key = getStatblockKey(instance);
	return state.groups.filter(group => getStatblockKey(state.instances.find(it => it.id === group.memberIds[0])) === key);
}

export function getEncounterInitiativeTotal (state, instance) {
	const group = getEncounterSharedGroup(state, instance.id);
	return group ? group.initiative : instance.initiative;
}

function getTurnAfterGroupRemoval (state, group) {
	if (state.turn.activeId !== group.id) return state.turn;
	const next = group.memberIds.map(id => state.instances.find(it => it.id === id))
		.find(instance => instance?.initiative != null);
	return next ? {...state.turn, activeId: next.id} : {round: 0, activeId: null};
}

export async function pResolveSavedBestiaryItem (item) {
	const [resolved] = await ListUtil.pGetSublistEntities_fromHover({
		exportedSublist: {items: [item]},
		page: UrlUtil.PG_BESTIARY,
	});
	return resolved || null;
}

export class EncounterWorkspaceState {
	static getEmpty () {
		return {
			version: VERSION,
			sourceList: null,
			instances: [],
			selectedIds: [],
			omissions: [],
			groups: [],
			ungroupedIds: [],
			turn: {round: 0, activeId: null},
			battlefield: [],
			groupMeta: {},
			log: [],
			savedEffects: [],
			combat: {status: "setup"},
			encounterNote: "",
			// Set once same-kind monsters were grouped on load, so a DM's later Ungroup survives a reload.
			autoGrouped: false,
		};
	}

	static validate (raw) {
		if (!raw || ![1, 2, 3, 4, 5, 6, 7, VERSION].includes(raw.version)) throw new Error("This encounter save has an unsupported version. It has not been changed.");
		if (
			(raw.sourceList !== null && (typeof raw.sourceList?.name !== "string" || typeof raw.sourceList?.saveId !== "string"))
			|| !Array.isArray(raw.instances)
			|| !Array.isArray(raw.selectedIds)
			|| !Array.isArray(raw.omissions)
		) throw new Error("The saved encounter is incomplete. It has not been changed.");

		const ids = new Set();
		for (const instance of raw.instances) {
			if (
				typeof instance?.id !== "string" || !instance.id || ids.has(instance.id)
				|| typeof instance.hash !== "string"
				|| (instance.customHashId != null && typeof instance.customHashId !== "string")
				|| typeof instance.monster?.name !== "string"
				|| typeof instance.monster?.source !== "string"
				|| (raw.version >= 2 && (
					!Array.isArray(instance.conditions)
					|| instance.conditions.some(condition => typeof condition !== "string" || !getNpcTrackerCanonicalConditionName(condition))
				))
				|| (raw.version >= 3 && (!Array.isArray(instance.areaNotes) || !Array.isArray(instance.modifiers)))
			) throw new Error("The saved encounter contains an invalid monster instance. It has not been changed.");
			if (raw.version >= 3) {
				for (const [entries, validateEntry] of [
					[instance.areaNotes, validateEncounterAreaNote],
					[instance.modifiers, validateEncounterModifier],
				]) {
					const effectIds = new Set();
					for (const entry of entries) {
						validateEntry(entry);
						if (effectIds.has(entry.id)) throw new Error("The saved encounter contains duplicate area effects. It has not been changed.");
						effectIds.add(entry.id);
					}
				}
			}
			if (raw.version >= 4) {
				validateHp(instance.hp);
				if (instance.initiative !== null && !Number.isSafeInteger(instance.initiative)) {
					throw new Error("The saved encounter contains invalid initiative. It has not been changed.");
				}
			}
			if (raw.version >= 5) validateEncounterStatblockOperations(instance.monster, instance.statblockOperations);
			if (raw.version >= 7) validateEncounterResources(instance.resources);
			ids.add(instance.id);
		}
		if (raw.version >= 8) {
			raw.instances.forEach(instance => validateV8Instance(withInstanceV8Defaults(instance), ids));
			validateV8State(withStateV8Defaults(raw), ids);
		}
		if (
			raw.selectedIds.some(id => !ids.has(id))
			|| new Set(raw.selectedIds).size !== raw.selectedIds.length
			|| raw.omissions.some(it => typeof it?.hash !== "string" || typeof it?.reason !== "string")
		) throw new Error("The saved encounter contains invalid targets or load notices. It has not been changed.");
		if (raw.version >= 6) {
			if (!Array.isArray(raw.groups) || !Array.isArray(raw.ungroupedIds)) {
				throw new Error("The saved encounter contains invalid groups. It has not been changed.");
			}
			const groupIds = new Set();
			const members = new Set();
			for (const group of raw.groups) {
				if (!isRecord(group) || typeof group.id !== "string" || !group.id.trim() || group.id.startsWith("view:")
					|| ids.has(group.id) || groupIds.has(group.id)
					|| !Array.isArray(group.memberIds) || !group.memberIds.length
					|| typeof group.sharedTurn !== "boolean"
					|| (group.sharedTurn ? group.initiative !== null && !Number.isSafeInteger(group.initiative) : group.initiative !== null)
					|| group.memberIds.some(id => !ids.has(id) || members.has(id))
					|| new Set(group.memberIds).size !== group.memberIds.length) {
					throw new Error("The saved encounter contains invalid groups. It has not been changed.");
				}
				const key = getStatblockKey(raw.instances.find(it => it.id === group.memberIds[0]));
				if (group.memberIds.some(id => getStatblockKey(raw.instances.find(it => it.id === id)) !== key)) {
					throw new Error("A saved group contains different effective statblocks. It has not been changed.");
				}
				groupIds.add(group.id);
				group.memberIds.forEach(id => members.add(id));
			}
			if (raw.ungroupedIds.some(id => !ids.has(id) || members.has(id))
				|| new Set(raw.ungroupedIds).size !== raw.ungroupedIds.length) {
				throw new Error("The saved encounter contains invalid split members. It has not been changed.");
			}
		}
		if (raw.version >= 4 && (
			!raw.turn
			|| !Number.isSafeInteger(raw.turn.round) || raw.turn.round < 0
			|| (raw.turn.round === 0 ? raw.turn.activeId !== null
				: raw.version < 6
					? !ids.has(raw.turn.activeId) || raw.instances.find(it => it.id === raw.turn.activeId)?.initiative == null
					: !(raw.groups.some(group => group.sharedTurn && group.id === raw.turn.activeId && group.initiative != null)
						|| (ids.has(raw.turn.activeId)
							&& !raw.groups.some(group => group.sharedTurn && group.memberIds.includes(raw.turn.activeId))
							&& raw.instances.find(it => it.id === raw.turn.activeId)?.initiative != null)))
		)) throw new Error("The saved encounter contains an invalid active turn. It has not been changed.");

		const state = cloneEncounterState(raw);
		state.version = VERSION;
		if (raw.version < 4) state.turn = {round: 0, activeId: null};
		if (raw.version < 6) {
			state.groups = [];
			state.ungroupedIds = [];
		}
		state.instances.forEach(instance => {
			instance.conditions = raw.version === 1 ? [] : getNpcTrackerConditionsAfterUpdate({
				conditions: instance.conditions,
				condition: null,
				isAdd: true,
			});
			if (raw.version < 3) {
				instance.areaNotes = [];
				instance.modifiers = [];
			} else {
				instance.modifiers = instance.modifiers.map(modifier =>
					getEncounterIsLegacyPresetId(modifier.presetId) && !Object.hasOwn(modifier, "source")
						? getEncounterModifierForPreset(modifier.presetId)
						: modifier);
			}
			if (raw.version < 4) {
				instance.hp = getHpDefaults(instance.monster);
				instance.initiative = null;
			}
			if (raw.version < 5) instance.statblockOperations = [];
			if (raw.version < 7) instance.resources = getEncounterResourceDefaults(getEncounterEffectiveMonster(instance));
			else if (!instance.resources.abilities.some(it => it.id.startsWith("auto:daily"))) {
				instance.resources = withEncounterDailySpellDefaults(instance.resources, getEncounterEffectiveMonster(instance));
			}
			Object.assign(instance, withInstanceV8Defaults(instance));
			freezeSnapshot(instance.monster);
		});
		if (raw.version < 8) {
			state.groupMeta = {};
			state.log = [];
			state.savedEffects = [];
			state.combat = {status: state.turn.round > 0 ? "active" : "setup"};
			state.encounterNote = "";
			state.autoGrouped = false;
			migrateV7Effects(state, presetId => ENCOUNTER_ROLL_PRESET_SKILLS[presetId] || null);
		} else Object.assign(state, withStateV8Defaults(state));
		this._normalizeV8(state);
		return state;
	}

	/** The encounter's free-text note (where, what the light is like…), trimmed and capped at 500 characters. */
	static withEncounterNote (state, note) {
		return {...state, encounterNote: `${note ?? ""}`.trim().slice(0, 500)};
	}

	/** Prunes v8 cross-references that legacy reducers can leave behind (removed creatures, cleared conditions). */
	static _normalizeV8 (state) {
		const ids = new Set(state.instances.map(it => it.id));
		state.instances.forEach(instance => {
			if (instance.hp.current !== 0 || instance.defeated || (instance.minionRuling && !getEncounterIsMinion(getEncounterEffectiveMonster(instance)))) instance.minionRuling = null;
			const conditions = new Set(instance.conditions.map(getNpcTrackerCanonicalConditionName));
			instance.conditionDetails = Object.fromEntries(Object.entries(instance.conditionDetails)
				.filter(([name]) => conditions.has(getNpcTrackerCanonicalConditionName(name))));
		});
		state.battlefield = state.battlefield.map(entry => entry.scope === "selection" ? {...entry, ids: entry.ids.filter(id => ids.has(id))} : entry);
		if (state.log.length > MAX_ENCOUNTER_LOG_ENTRIES) state.log = state.log.slice(-MAX_ENCOUNTER_LOG_ENTRIES);
	}

	static async pFromSavedList ({exportedSublist, pResolveItem = pResolveSavedBestiaryItem, fnUid = () => CryptUtil.uid()}) {
		if (typeof exportedSublist?.name !== "string" || !exportedSublist.name.trim()) {
			throw new Error("Choose a named saved Bestiary list.");
		}
		const items = exportedSublist.items ?? [];
		if (!Array.isArray(items)) throw new Error("The saved Bestiary list has an invalid roster.");

		const state = this.getEmpty();
		state.sourceList = {name: exportedSublist.name, saveId: exportedSublist.saveId || ""};
		const usedIds = new Set();

		for (const item of items) {
			const hash = typeof item?.h === "string" ? item.h : "";
			const count = item?.c == null ? 1 : Number(item.c);
			if (!hash || !Number.isSafeInteger(count) || count < 1 || state.instances.length + count > MAX_INSTANCES) {
				state.omissions.push({hash: hash || "(unknown)", reason: !hash ? "Missing creature reference" : `Invalid or unsupported count: ${item.c}`});
				continue;
			}

			let resolved;
			try {
				resolved = await pResolveItem(item);
			} catch (e) {
				state.omissions.push({hash, reason: e.message || "The creature could not be loaded"});
				continue;
			}
			if (!resolved?.entity?.name || !resolved.entity.source) {
				state.omissions.push({hash, reason: "Creature or source not available"});
				continue;
			}

			for (let ix = 0; ix < count; ix++) {
				const id = fnUid();
				if (typeof id !== "string" || !id || usedIds.has(id)) throw new Error("Could not create a unique encounter instance.");
				usedIds.add(id);
				state.instances.push({
					id,
					hash,
					customHashId: item.customHashId || item.customhashid || null,
					monster: freezeSnapshot(copy(resolved.entity)),
					conditions: [],
					areaNotes: [],
					modifiers: [],
					statblockOperations: [],
					hp: getHpDefaults(resolved.entity),
					initiative: null,
					resources: getEncounterResourceDefaults(resolved.entity),
					...getEncounterInstanceV8Defaults(hash),
				});
				state.selectedIds.push(id);
			}
		}

		return state;
	}

	static withTarget (state, {id, isSelected}) {
		if (!state.instances.some(it => it.id === id)) throw new Error("This encounter target no longer exists.");
		const selectedIds = new Set(state.selectedIds);
		if (isSelected) selectedIds.add(id);
		else selectedIds.delete(id);
		return this.validate({...state, selectedIds: [...selectedIds]});
	}

	static withGroup ({state, memberIds, id}) {
		if (!Array.isArray(memberIds) || memberIds.length < 2 || new Set(memberIds).size !== memberIds.length
			|| typeof id !== "string" || !id.trim() || id.startsWith("view:")
			|| state.instances.some(it => it.id === id) || state.groups.some(it => it.id === id)) {
			throw new Error("Choose two or more distinct monsters and a new group ID.");
		}
		const members = memberIds.map(memberId => state.instances.find(it => it.id === memberId));
		if (members.some(it => !it) || members.some(it => state.groups.some(group => group.memberIds.includes(it.id)))
			|| members.some(it => getStatblockKey(it) !== getStatblockKey(members[0]))) {
			throw new Error("Only ungrouped monsters with identical effective statblocks can form a group.");
		}
		return this.validate({
			...state,
			groups: [...state.groups, {id, memberIds, sharedTurn: false, initiative: null}],
			ungroupedIds: state.ungroupedIds.filter(it => !memberIds.includes(it)),
		});
	}

	static withGroupSplit (state, {id}) {
		const instance = state.instances.find(it => it.id === id);
		if (!instance) throw new Error("This encounter monster no longer exists.");
		const group = state.groups.find(it => it.memberIds.includes(id));
		if (!group && state.ungroupedIds.includes(id)) throw new Error("This monster is already split out.");
		const groups = group ? state.groups.flatMap(it => {
			if (it !== group) return [it];
			const memberIds = it.memberIds.filter(memberId => memberId !== id);
			return memberIds.length ? [{...it, memberIds}] : [];
		}) : state.groups;
		const turn = group && group.memberIds.length === 1 ? getTurnAfterGroupRemoval(state, group) : state.turn;
		return this.validate({...state, groups, turn, ungroupedIds: [...state.ungroupedIds, id]});
	}

	static withGroupRejoin (state, {id, groupId = null}) {
		const instance = state.instances.find(it => it.id === id);
		if (!instance || !state.ungroupedIds.includes(id)) throw new Error("This split monster is no longer available.");
		const group = groupId == null ? null : state.groups.find(it => it.id === groupId);
		if (groupId != null && (!group || getStatblockKey(instance) !== getStatblockKey(state.instances.find(it => it.id === group.memberIds[0])))) {
			throw new Error("The selected group has a different effective statblock.");
		}
		return this.validate({
			...state,
			groups: state.groups.map(it => it === group ? {...it, memberIds: [...it.memberIds, id]} : it),
			ungroupedIds: state.ungroupedIds.filter(it => it !== id),
		});
	}

	static withGroupDisband (state, {groupId}) {
		const group = state.groups.find(it => it.id === groupId);
		if (!group) throw new Error("This encounter group no longer exists.");
		return this.validate({
			...state,
			groups: state.groups.filter(it => it !== group),
			ungroupedIds: [...state.ungroupedIds, ...group.memberIds],
			turn: getTurnAfterGroupRemoval(state, group),
		});
	}

	static withSharedTurn (state, {groupId, isShared, total = null}) {
		const group = state.groups.find(it => it.id === groupId);
		if (!group) throw new Error("This encounter group no longer exists.");
		if (isShared && total !== null && !Number.isSafeInteger(total)) throw new Error("Choose or roll a whole-number group initiative.");
		return this.validate({
			...state,
			groups: state.groups.map(it => it === group ? {...it, sharedTurn: isShared, initiative: isShared ? total : null} : it),
			turn: isShared
				? state.turn.round && group.memberIds.includes(state.turn.activeId)
					? {...state.turn, activeId: group.id}
					: state.turn
				: getTurnAfterGroupRemoval(state, group),
		});
	}

	static withStatblockChanges (state, changes) {
		if (!Array.isArray(changes) || !changes.length) throw new Error("Choose a statblock edit to apply.");
		const byId = new Map();
		for (const change of changes) {
			if (!change?.id || byId.has(change.id) || !state.instances.some(it => it.id === change.id)) {
				throw new Error("A statblock target no longer exists or appears twice.");
			}
			if (!Array.isArray(change.addOperations) || !Array.isArray(change.removeIds)
				|| change.removeIds.some(id => typeof id !== "string")) throw new Error("Choose valid statblock changes.");
			byId.set(change.id, change);
		}
		const changedIds = [];
		const resetHpIds = [];
		const instances = state.instances.map(instance => {
			const change = byId.get(instance.id);
			if (!change) return instance;
			const before = getEncounterEffectiveMonster(instance);
			const prior = instance.statblockOperations || [];
			const removed = new Set(change.removeIds);
			if (removed.size !== change.removeIds.length || change.removeIds.some(id => !prior.some(it => it.id === id))) {
				throw new Error("A statblock operation no longer exists.");
			}
			const operations = change.replaceOperation != null
				? BestiaryQuickActionsUtil.replaceCreatureTransformationOperation({baseCreature: instance.monster, operations: prior, replaceOperation: change.replaceOperation, addOperations: change.addOperations, removeIds: change.removeIds})
				: [...prior.filter(it => !removed.has(it.id)), ...change.addOperations];
			if (JSON.stringify(operations) === JSON.stringify(prior)) return instance;
			validateEncounterStatblockOperations(instance.monster, operations);
			const after = BestiaryQuickActionsEngine.applyOperations({monster: instance.monster, operations});
			const hpChanged = !Object.is(getEncounterFixedHp(before), getEncounterFixedHp(after));
			changedIds.push(instance.id);
			if (hpChanged) resetHpIds.push(instance.id);
			return {
				...instance,
				statblockOperations: operations,
				hp: hpChanged ? {...getHpDefaults(after), temp: instance.hp.temp} : instance.hp,
			};
		});
		const byEffective = new Map(instances.map(it => [it.id, getStatblockKey(it)]));
		const splitIds = [];
		const groups = state.groups.map(group => {
			const anchorId = group.memberIds.find(id => !changedIds.includes(id)) || group.memberIds[0];
			const key = byEffective.get(anchorId);
			const memberIds = group.memberIds.filter(id => {
				if (byEffective.get(id) === key) return true;
				splitIds.push(id);
				return false;
			});
			return {...group, memberIds};
		});
		const next = this.validate({
			...state,
			instances,
			groups,
		});
		return {state: next, changedIds, resetHpIds, splitIds};
	}

	static previewBulkStatblockOperation (state, {operation, targetIds = state.selectedIds}) {
		if (!Array.isArray(targetIds) || !targetIds.length || new Set(targetIds).size !== targetIds.length) {
			throw new Error("Select at least one monster for the bulk statblock edit.");
		}
		const targets = new Set(targetIds);
		if (state.instances.filter(it => targets.has(it.id)).length !== targets.size) throw new Error("An encounter target no longer exists.");
		const legendaryGroup = operation.type === "setLegendaryGroup"
			? operation.legendaryGroup ?? operation.data?.legendaryGroup
			: null;
		const changes = [];
		const skipped = [];
		for (const instance of state.instances) {
			if (!targets.has(instance.id)) continue;
			const current = getEncounterEffectiveMonster(instance);
			let reason = null;
			if (operation.type === "minion" && getEncounterIsMinion(current)) reason = "already a minion";
			if (operation.type === "applyAreaTrait" && instance.statblockOperations.some(it =>
				it.type === "applyAreaTrait" && it.sourceUid === operation.sourceUid)) reason = "area trait already applied";
			if (operation.type === "addEntry" && current[operation.data?.section]?.some(it =>
				it.name?.toLowerCase() === operation.data?.entry?.name?.toLowerCase())) reason = "legendary entry already exists";
			if (operation.type === "setLegendaryGroup" && current.legendaryGroup && legendaryGroup
				&& current.legendaryGroup.name === legendaryGroup.name
				&& current.legendaryGroup.source === legendaryGroup.source) reason = "lair group already applied";
			if (reason) {
				skipped.push({id: instance.id, reason});
				continue;
			}
			const removeIds = operation.type === "setLegendaryGroup"
				? instance.statblockOperations.filter(it => it.type === "setLegendaryGroup").map(it => it.id)
				: [];
			try {
				validateEncounterStatblockOperations(instance.monster, [
					...instance.statblockOperations.filter(it => !removeIds.includes(it.id)),
					operation,
				]);
				changes.push({id: instance.id, addOperations: [operation], removeIds});
			} catch (e) {
				skipped.push({id: instance.id, reason: e.message});
			}
		}
		if (!changes.length) return {state, changedIds: [], resetHpIds: [], splitIds: [], skipped};
		return {...this.withStatblockChanges(state, changes), skipped};
	}

	static withConditions (state, {condition, isAdd, targetIds = state.selectedIds}) {
		const canonical = getNpcTrackerCanonicalConditionName(condition);
		if (!canonical) throw new Error("Choose a condition.");
		if (!targetIds.length) throw new Error("Select at least one monster.");
		const selected = new Set(targetIds);
		if (state.instances.filter(it => selected.has(it.id)).length !== selected.size) throw new Error("An encounter target no longer exists.");
		return this.validate({
			...state,
			instances: state.instances.map(instance => selected.has(instance.id)
				? {...instance, conditions: getNpcTrackerConditionsAfterUpdate({conditions: instance.conditions, condition: canonical, isAdd})}
				: instance),
		});
	}

	static withAreaNote (state, {note, noteId, isAdd, targetIds = state.selectedIds}) {
		const {eligibleIds} = getEncounterEffectTargets(state, {targetIds});
		if (isAdd) validateEncounterAreaNote(note);
		else if (typeof noteId !== "string" || !noteId) throw new Error("Choose an area note to remove.");
		const selected = new Set(eligibleIds);
		const changedIds = [];
		const next = this.validate({
			...state,
			instances: state.instances.map(instance => {
				if (!selected.has(instance.id)) return instance;
				const existing = instance.areaNotes || [];
				if (isAdd && existing.some(it => it.id === note.id)) throw new Error("This area note ID is already in use.");
				const areaNotes = isAdd ? [...existing, note] : existing.filter(it => it.id !== noteId);
				if (areaNotes.length !== existing.length) changedIds.push(instance.id);
				return {...instance, areaNotes};
			}),
		});
		return {state: next, changedIds};
	}

	static withModifier (state, {modifier, modifierId, isAdd, targetIds = state.selectedIds}) {
		if (isAdd) validateEncounterModifier(modifier);
		else if (typeof modifierId !== "string" || !modifierId) throw new Error("Choose a roll modifier to remove.");
		const {eligibleIds, skippedIds} = getEncounterEffectTargets(state, {
			targetIds,
			presetId: isAdd ? modifier.presetId : null,
		});
		const selected = new Set(eligibleIds);
		const changedIds = [];
		const next = this.validate({
			...state,
			instances: state.instances.map(instance => {
				if (!selected.has(instance.id)) return instance;
				const existing = instance.modifiers || [];
				let modifiers;
				if (isAdd && modifier.presetId) {
					const isDesecrated = modifier.presetId.startsWith("desecrated-");
					const replaced = existing.filter(it => it.id === modifier.id || (isDesecrated && it.presetId?.startsWith("desecrated-")));
					modifiers = [...existing.filter(it => !replaced.includes(it)), modifier];
					if (replaced.length !== 1 || replaced[0].id !== modifier.id) changedIds.push(instance.id);
				} else if (isAdd) {
					if (existing.some(it => it.id === modifier.id)) throw new Error("This roll modifier ID is already in use.");
					modifiers = [...existing, modifier];
					changedIds.push(instance.id);
				} else {
					modifiers = existing.filter(it => it.id !== modifierId);
					if (modifiers.length !== existing.length) changedIds.push(instance.id);
				}
				return {...instance, modifiers};
			}),
		});
		return {state: next, changedIds, skippedIds};
	}

	static withHp (state, {id, prop, value}) {
		if (!["current", "max", "temp"].includes(prop) || (value !== null && !isHpValue(value)) || (prop === "temp" && value === null)) {
			throw new Error("Hit points must be a non-negative number; current and maximum may be left unset.");
		}
		if (!state.instances.some(it => it.id === id)) throw new Error("This encounter target no longer exists.");
		return this.validate({
			...state,
			instances: state.instances.map(instance => instance.id === id
				? {...instance, hp: {...instance.hp, [prop]: value}}
				: instance),
		});
	}

	static withSpellSlots (state, {id, level, current, max}) {
		if (!Number.isInteger(level) || level < 1 || level > 9) throw new Error("Choose a spell level from 1 to 9.");
		return this._withResources(state, id, resources => ({
			...resources,
			spellSlots: {...resources.spellSlots, [level]: {current, max}},
		}));
	}

	static withoutSpellSlots (state, {id, level}) {
		if (!Number.isInteger(level) || level < 1 || level > 9) throw new Error("Choose a spell level from 1 to 9.");
		return this._withResources(state, id, resources => {
			if (!Object.hasOwn(resources.spellSlots, level)) throw new Error("This spell level is not tracked.");
			const spellSlots = {...resources.spellSlots};
			delete spellSlots[level];
			return {...resources, spellSlots};
		});
	}

	static withAbility (state, {id, ability}) {
		return this._withResources(state, id, resources => {
			const existing = resources.abilities.findIndex(it => it.id === ability?.id);
			if (existing < 0 && resources.recharges.some(it => it.id === ability?.id)) throw new Error("This resource ID is already in use.");
			const abilities = [...resources.abilities];
			if (existing < 0) abilities.push(ability);
			else abilities[existing] = ability;
			return {...resources, abilities};
		});
	}

	static withoutAbility (state, {id, abilityId}) {
		return this._withResources(state, id, resources => {
			if (!resources.abilities.some(it => it.id === abilityId)) throw new Error("This ability is not tracked.");
			return {...resources, abilities: resources.abilities.filter(it => it.id !== abilityId)};
		});
	}

	static withAbilityUse (state, {id, abilityId, change}) {
		if (change !== -1 && change !== 1) throw new Error("Spend or restore one use at a time.");
		return this._withResources(state, id, resources => {
			const ability = resources.abilities.find(it => it.id === abilityId);
			if (!ability) throw new Error("This ability is not tracked.");
			const current = ability.current + change;
			if (current < 0 || current > ability.max) throw new Error("This ability has no uses to spend or restore.");
			return {...resources, abilities: resources.abilities.map(it => it.id === abilityId ? {...it, current} : it)};
		});
	}

	static withRechargeReady (state, {id, rechargeId, ready}) {
		if (typeof ready !== "boolean") throw new Error("Choose whether the recharge ability is ready.");
		return this._withResources(state, id, resources => {
			if (!resources.recharges.some(it => it.id === rechargeId)) throw new Error("This recharge ability is not tracked.");
			return {...resources, recharges: resources.recharges.map(it => it.id === rechargeId ? {...it, ready} : it)};
		});
	}

	static withConcentration (state, {id, active, label = ""}) {
		if (typeof active !== "boolean" || typeof label !== "string" || label.length > 120
				|| (!active && label)) throw new Error("Choose a valid concentration state and optional effect label.");
		return this._withResources(state, id, resources => ({
			...resources,
			concentration: {active, label},
		}));
	}

	static _withResources (state, id, update) {
		if (!state.instances.some(it => it.id === id)) throw new Error("This encounter monster no longer exists.");
		return this.validate({
			...state,
			instances: state.instances.map(instance => instance.id === id
				? {...instance, resources: update(instance.resources)}
				: instance),
		});
	}
	static withHpOperation (state, {operation, targetIds = state.selectedIds, damageContext, source, decisions, getExtraDefenses}) {
		const {eligibleIds, skippedIds: missingIds} = getEncounterEffectTargets(state, {targetIds});
		if (!["delta", "set"].includes(operation?.mode) || !Number.isSafeInteger(operation.value)) {
			throw new Error("Choose a valid whole-number HP operation.");
		}
		if (damageContext != null) {
			if (operation.mode !== "delta" || operation.value > 0) throw new Error("Damage needs a non-positive HP delta.");
			return this._withDamage(state, {amount: -operation.value, damageType: null, targetIds, damageContext, source, decisions, getExtraDefenses});
		}
		const selected = new Set(eligibleIds);
		const changedIds = [];
		const snapshots = [];
		const skippedIds = [...missingIds];
		const next = this.validate({
			...state,
			instances: state.instances.map(instance => {
				if (!selected.has(instance.id)) return instance;
				if (instance.hp.max == null || (operation.mode === "delta" && instance.hp.current == null)) {
					skippedIds.push(instance.id);
					return instance;
				}
				const hp = getNpcTrackerHpAfterOperation({hp: instance.hp, operation});
				validateHp(hp);
				if (Object.keys(hp).every(prop => hp[prop] === instance.hp[prop])) return instance;
				changedIds.push(instance.id);
				snapshots.push({id: instance.id, before: {...instance.hp}, after: hp});
				return {...instance, hp};
			}),
		});
		return {state: next, changedIds, skippedIds, snapshots};
	}

	static withTypedDamage (state, options) {
		getEncounterDamageForMonster(options);
		return this._withDamage(state, options);
	}

	static _withDamage (state, {amount, damageType, source = "unspecified", damageContext, decisions = {}, targetIds = state.selectedIds, getExtraDefenses = null}) {
		const {eligibleIds} = getEncounterEffectTargets(state, {targetIds});
		if (!decisions || typeof decisions !== "object" || Array.isArray(decisions)) throw new Error("Damage defense decisions must be explicit.");
		getEncounterDamageContext(damageContext, source);
		if (!Number.isSafeInteger(amount) || amount < 0) throw new Error("Enter a non-negative whole-number damage amount.");
		if (damageType) getEncounterDamageForMonster({amount, damageType, source});
		const selected = new Set(eligibleIds);
		const changedIds = [];
		const skippedIds = [];
		const snapshots = [];
		const results = [];
		const unresolved = [];
		const instances = state.instances.map(instance => {
			if (!selected.has(instance.id)) return instance;
			if (instance.hp.max == null || instance.hp.current == null) {
				skippedIds.push(instance.id);
				return instance;
			}
			const monster = getEncounterEffectiveMonster(instance);
			const targetDecisions = Object.hasOwn(decisions, instance.id) ? decisions[instance.id] : {};
			const calculation = damageType ? getEncounterDamageForMonster({
				monster,
				amount,
				damageType,
				source,
				decisions: targetDecisions,
				extraDefenses: getExtraDefenses ? getExtraDefenses(instance, damageType) : null,
			}) : {damage: amount, defenses: {}, unresolved: []};
			if (calculation.unresolved.length) {
				unresolved.push(...calculation.unresolved.map(defense => ({id: instance.id, ...defense})));
				return instance;
			}
			const policy = getEncounterMinionDamageOutcome({monster, hp: instance.hp, damage: calculation.damage, damageContext, source, decisions: targetDecisions});
			if (policy.unresolved.length) {
				unresolved.push(...policy.unresolved.map(defense => ({id: instance.id, ...defense})));
				return instance;
			}
			const hp = getNpcTrackerHpAfterOperation({
				hp: instance.hp,
				operation: {mode: "delta", value: -policy.damage},
			});
			if (policy.minionDefeated) hp.current = 0;
			validateHp(hp);
			const concentrationDc = instance.resources?.concentration.active && policy.damage
				? Math.max(10, Math.floor(policy.damage / 2))
				: null;
			results.push({id: instance.id, damage: policy.damage, adjustedDamage: calculation.damage, damageContext: policy.damageContext, minionDefeated: policy.minionDefeated, defenses: calculation.defenses, before: {...instance.hp}, after: hp, concentrationDc});
			if (Object.keys(hp).every(prop => hp[prop] === instance.hp[prop])) return instance;
			changedIds.push(instance.id);
			snapshots.push({id: instance.id, before: {...instance.hp}, after: hp});
			return {...instance, hp};
		});
		if (unresolved.length) {
			const error = new Error("Resolve the named conditional defenses before applying damage to any target.");
			error.unresolved = unresolved;
			throw error;
		}
		return {state: this.validate({...state, instances}), changedIds, skippedIds, snapshots, results};
	}

	static withHpUndo (state, snapshots) {
		if (!Array.isArray(snapshots) || !snapshots.length) throw new Error("There is no HP operation to undo.");
		const byId = new Map(snapshots.map(snapshot => [snapshot.id, snapshot]));
		if (byId.size !== snapshots.length || snapshots.some(snapshot => {
			const instance = state.instances.find(it => it.id === snapshot.id);
			return !instance || Object.keys(instance.hp).some(prop => instance.hp[prop] !== snapshot.after?.[prop]);
		})) throw new Error("Hit points changed since this operation; it cannot be undone safely.");
		return this.validate({
			...state,
			instances: state.instances.map(instance => byId.has(instance.id)
				? {...instance, hp: {...byId.get(instance.id).before}}
				: instance),
		});
	}

	static getInitiativeOrder (state) {
		return this.getInitiativeEntries(state)
			.filter(({entry}) => entry.initiative != null)
			.sort((a, b) => b.entry.initiative - a.entry.initiative || (a.entry.tieOrder ?? 0) - (b.entry.tieOrder ?? 0) || a.order - b.order)
			.map(({entry}) => entry);
	}

	static getInitiativeEntries (state) {
		if (!state.instances.length) return [];
		const sharedByMember = new Map(state.groups
			.filter(group => group.sharedTurn)
			.flatMap(group => group.memberIds.map(id => [id, group])));
		const seen = new Set();
		return state.instances.flatMap((instance, order) => {
			const group = sharedByMember.get(instance.id);
			if (group) {
				if (seen.has(group.id)) return [];
				seen.add(group.id);
				const tieOrder = Math.min(...group.memberIds.map(id => state.instances.find(it => it.id === id)?.tieOrder ?? 0));
				return [{entry: {id: group.id, initiative: group.initiative, memberIds: [...group.memberIds], tieOrder}, order}];
			}
			return [{entry: instance, order}];
		});
	}

	static withInitiativeReorder (state, {id, beforeId = null}) {
		const entries = this.getInitiativeEntries(state);
		const source = entries.find(it => it.entry.id === id)?.entry;
		const order = this.getInitiativeOrder(state);
		if (!source) throw new Error("Choose a monster or shared turn to move.");
		if (beforeId !== null && !order.some(it => it.id === beforeId)) {
			throw new Error("The destination is no longer in turn order.");
		}
		const remaining = order.filter(it => it.id !== id);
		const position = beforeId === id ? order.findIndex(it => it.id === id)
			: beforeId === null ? remaining.length : remaining.findIndex(it => it.id === beforeId);
		if (source.initiative != null && position === order.findIndex(it => it.id === id)) {
			return {state, changes: [], undo: null};
		}
		const left = remaining[position - 1];
		const right = remaining[position];
		const candidate = direction => {
			let total = direction === "left"
				? right ? right.initiative + 1 : left ? Math.max(Number.MIN_SAFE_INTEGER, left.initiative - 1) : 0
				: left ? left.initiative - 1 : right ? Math.min(Number.MAX_SAFE_INTEGER, right.initiative + 1) : 0;
			if (!Number.isSafeInteger(total)) return null;
			const totals = new Map([[id, total]]);
			for (let ix = position + (direction === "left" ? -1 : 0);
				ix >= 0 && ix < remaining.length;
				ix += direction === "left" ? -1 : 1) {
				const entry = remaining[ix];
				if (direction === "left" ? entry.initiative > total : entry.initiative < total) break;
				total += direction === "left" ? 1 : -1;
				if (!Number.isSafeInteger(total)) return null;
				totals.set(entry.id, total);
			}
			return totals;
		};
		const choices = [candidate("left"), candidate("right")].filter(Boolean);
		if (!choices.length) throw new Error("There are no safe whole-number initiative totals for this position.");
		choices.sort((a, b) => {
			if (a.size !== b.size) return a.size - b.size;
			if (source.initiative == null) return 0;
			return Math.abs(a.get(id) - source.initiative) - Math.abs(b.get(id) - source.initiative);
		});
		const totals = choices[0];
		const current = new Map(entries.map(({entry}) => [entry.id, entry.initiative]));
		const changes = [...totals].filter(([entryId, after]) => current.get(entryId) !== after)
			.map(([entryId, after]) => ({id: entryId, before: current.get(entryId), after}));
		const next = this.withInitiativeResults(state, changes.map(({id: entryId, after}) => ({id: entryId, total: after})));
		return {
			state: next,
			changes,
			undo: {changes, after: this.getInitiativeUndoGuard(next)},
		};
	}

	static getInitiativeUndoGuard (state) {
		return {
			turn: {...state.turn},
			groups: state.groups.map(({id, memberIds, sharedTurn, initiative}) => ({id, memberIds: [...memberIds], sharedTurn, initiative})),
			instances: state.instances.map(({id, initiative}) => [id, initiative]),
		};
	}

	static withInitiativeReorderUndo (state, undo) {
		if (!undo?.changes?.length || JSON.stringify(this.getInitiativeUndoGuard(state)) !== JSON.stringify(undo.after)) {
			throw new Error("Initiative, groups or turns changed since the move; it cannot be undone safely.");
		}
		return this.withInitiativeResults(state, undo.changes.map(({id, before}) => ({id, total: before})));
	}

	static withInitiative (state, {id, total}) {
		if (total !== null && !Number.isSafeInteger(total)) throw new Error("Initiative must be a whole number or unset.");
		if (!state.instances.some(it => it.id === id) && !getEncounterSharedGroup(state, id)) throw new Error("This encounter target no longer exists.");
		return this.withInitiativeResults(state, [{id, total}]);
	}

	static withInitiativeResults (state, results) {
		const ids = new Set(state.instances.map(it => it.id));
		const totals = new Map();
		for (const result of results) {
			const shared = getEncounterSharedGroup(state, result.id);
			const id = shared?.id || result.id;
			if ((!ids.has(result.id) && !shared) || totals.has(id)
				|| (result.total !== null && !Number.isSafeInteger(result.total))) {
				throw new Error("Initiative results contain an invalid encounter target or total.");
			}
			totals.set(id, result.total);
		}
		const turn = totals.has(state.turn.activeId) && totals.get(state.turn.activeId) === null
			? {round: 0, activeId: null}
			: state.turn;
		return this.validate({
			...state,
			turn,
			groups: state.groups.map(group => totals.has(group.id) ? {...group, initiative: totals.get(group.id)} : group),
			instances: state.instances.map(instance => totals.has(instance.id)
				? {...instance, initiative: totals.get(instance.id)}
				: instance),
		});
	}

	static withTurn (state, action) {
		if (action?.type === "jump") {
			if (!state.turn.round) throw new Error("Start combat before jumping to a turn.");
			const target = getEncounterTurnParticipants(state, action.id, {isEligible: action.isEligible});
			if (!target.memberIds.length || target.initiative == null || !target.eligibleMemberIds.length) {
				throw new Error("Choose a creature with initiative that can still take a turn.");
			}
			if (state.turn.activeId === target.entryId) return state;
			return this.validate({...state, turn: {...state.turn, activeId: target.entryId}});
		}
		if (action === "reset") return this.validate({...state, turn: {round: 0, activeId: null}});
		const order = this.getInitiativeOrder(state);
		if (!order.length) throw new Error("Enter or roll initiative before starting turns.");
		if (action === "start") {
			if (state.turn.round !== 0) throw new Error("Reset turns before starting a new round.");
			return this.validate({...state, turn: {round: 1, activeId: order[0].id}});
		}
		if (action === "prev") {
			if (!state.turn.round) throw new Error("Start turns before going back.");
			const index = order.findIndex(it => it.id === state.turn.activeId);
			if (index < 0) return this.validate({...state, turn: {round: state.turn.round, activeId: order[0].id}});
			if (index > 0) return this.validate({...state, turn: {round: state.turn.round, activeId: order[index - 1].id}});
			if (state.turn.round <= 1) throw new Error("This is the first turn of combat.");
			return this.validate({...state, turn: {round: state.turn.round - 1, activeId: order[order.length - 1].id}});
		}
		if (action !== "next" || !state.turn.round) throw new Error("Start turns before advancing.");
		const index = order.findIndex(it => it.id === state.turn.activeId);
		if (index < 0) throw new Error("The active monster is no longer in initiative order.");
		const isWrap = index === order.length - 1;
		if (isWrap && !Number.isSafeInteger(state.turn.round + 1)) throw new Error("The round number cannot increase further.");
		return this.validate({
			...state,
			turn: {round: state.turn.round + Number(isWrap), activeId: order[isWrap ? 0 : index + 1].id},
		});
	}
}

export class EncounterWorkspaceStore {
	constructor ({storage = StorageUtil} = {}) { this._storage = storage; }

	async pLoad () {
		const raw = await this._storage.pGetForPage(STORAGE_KEY, {page: PAGE});
		return raw == null ? EncounterWorkspaceState.getEmpty() : EncounterWorkspaceState.validate(raw);
	}

	async pSave (state) {
		const valid = EncounterWorkspaceState.validate(state);
		await this._storage.pSetForPage(STORAGE_KEY, cloneEncounterState(valid), {page: PAGE});
		return valid;
	}

	async pReplace ({currentState, exportedSublist, pConfirm, pResolveItem, fnUid, isRequireAllItems = false}) {
		if (currentState.sourceList && !await pConfirm()) return currentState;
		const fresh = await EncounterWorkspaceState.pFromSavedList({exportedSublist, pResolveItem, fnUid});
		// Saved custom effects are the DM's reusable library, not part of the encounter being replaced.
		const next = currentState.savedEffects?.length ? {...fresh, savedEffects: copy(currentState.savedEffects)} : fresh;
		if (isRequireAllItems && (!next.instances.length || next.omissions.length)) {
			throw new Error(next.omissions.length
				? `${next.omissions.length} creature ${next.omissions.length === 1 ? "entry could" : "entries could"} not be brought over (${next.omissions.map(it => `${it.hash}: ${it.reason}`).join("; ")}). Correct the encounter in Bestiary and try again`
				: "The current Bestiary encounter has no usable creatures. Add creatures there and try again");
		}
		return this.pSave(next);
	}
}

export class EncounterWorkspaceSettingsStore {
	constructor ({storage = StorageUtil} = {}) { this._storage = storage; }

	async pLoad () {
		const saved = await this._storage.pGetForPage(SETTINGS_KEY, {page: PAGE});
		if (saved == null) return {autoRollRecharge: false};
		if (!isRecord(saved) || typeof saved.autoRollRecharge !== "boolean") {
			throw new Error("The saved encounter settings are invalid. They have not been changed.");
		}
		return {autoRollRecharge: saved.autoRollRecharge};
	}

	async pSave ({autoRollRecharge}) {
		if (typeof autoRollRecharge !== "boolean") throw new Error("Choose whether to roll recharge abilities automatically.");
		const settings = {autoRollRecharge};
		await this._storage.pSetForPage(SETTINGS_KEY, settings, {page: PAGE});
		return settings;
	}
}

export class EncounterCockpitSettingsStore {
	static getDefaults () { return {ruleset: "phb", monsterDeathSaves: false}; }

	constructor ({storage = StorageUtil} = {}) { this._storage = storage; }

	static _validate (settings) {
		if (!isRecord(settings) || !ENCOUNTER_RULESETS.includes(settings.ruleset) || typeof settings.monsterDeathSaves !== "boolean") {
			throw new Error("The saved encounter cockpit settings are invalid. They have not been changed.");
		}
		return {ruleset: settings.ruleset, monsterDeathSaves: settings.monsterDeathSaves};
	}

	async pLoad () {
		const saved = await this._storage.pGetForPage(COCKPIT_SETTINGS_KEY, {page: PAGE});
		return saved == null ? EncounterCockpitSettingsStore.getDefaults() : EncounterCockpitSettingsStore._validate(saved);
	}

	async pSave (settings) {
		const valid = EncounterCockpitSettingsStore._validate(settings);
		await this._storage.pSetForPage(COCKPIT_SETTINGS_KEY, valid, {page: PAGE});
		return valid;
	}
}
