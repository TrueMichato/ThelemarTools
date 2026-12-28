import {
	ENCOUNTER_PARTY_HASH_PREFIX,
	EncounterWorkspaceState,
	getEncounterEffectiveMonster,
	getEncounterInstanceV8Defaults,
	getEncounterPartyMonster,
} from "./encounterworkspace-state.js";
import {getEncounterResourceDefaults} from "./encounterworkspace-resources.js";
import {getEncounterMonsterXp} from "./encounterworkspace-assessment.js";
import {getEncounterAbilityMod} from "./encounterworkspace-rollbreakdown.js";
import {getEncounterMinionTurnDisposition} from "./encounterworkspace-minion-rulings.js";
import {getPresentPartyMembers, isPartyMemberPresent} from "../partytracker/partytracker-roster.js";

/**
 * Party members, the combat summary / XP award, and "Apply CR".
 * Party members are instances with a `party:` hash, a monster-shaped snapshot from `getEncounterPartyMonster`, and
 * `instance.party = {characterId, ac, passive, speed, initBonus}`. Saved Character Sheet records are raw
 * `CharacterSheetState#toJson()` data; stats are read from them the same way the DM Screen party importer does.
 */

const ABILITIES = ["str", "dex", "con", "int", "wis", "cha"];
const toInt = (value, fallback) => Number.isFinite(Number(value)) ? Math.trunc(Number(value)) : fallback;

/** What a party member gets for a stat nobody supplied. */
export const ENCOUNTER_PARTY_DEFAULTS = Object.freeze({ac: 10, hpMax: 1, speed: 30, initBonus: 0, passive: 10});

const getSlug = name => `${name}`.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "member";

/** Ability scores as the sheet totals them: base + racial + feature + direct + item bonus, raised by any "set to" scores. */
export function getEncounterCharacterAbilities (character) {
	return Object.fromEntries(ABILITIES.map(ability => {
		let score = toInt(character?.abilities?.[ability], 10)
			+ toInt(character?.abilityBonuses?.[ability], 0)
			+ toInt(character?.customModifiers?.abilityScores?.[ability], 0)
			+ toInt(character?.directAbilityBonuses?.[ability], 0)
			+ toInt(character?.itemAbilityOverrides?.bonus?.[ability], 0);
		for (const fixed of [character?.itemAbilityOverrides?.static?.[ability], character?.customModifiers?.abilityScoreStatic?.[ability]]) {
			if (Number.isFinite(fixed) && fixed > score) score = fixed;
		}
		return [ability, Math.max(1, Math.min(30, score))];
	}));
}

export function getEncounterCharacterLevel (character) {
	const level = (character?.classes || []).reduce((sum, it) => sum + toInt(it?.level, 0), 0);
	return Math.max(1, Math.min(20, level || 1));
}

function getArmorClass (character, dexMod) {
	const ac = character?.ac;
	if (Number.isFinite(ac)) return Math.trunc(ac);
	if (!ac || typeof ac !== "object") return 10 + dexMod;
	let total;
	if (ac.armor) {
		const armorAc = toInt(ac.armor.ac, 10);
		total = ac.armor.type === "heavy" ? armorAc : ac.armor.type === "medium" ? armorAc + Math.min(2, dexMod) : armorAc + dexMod;
	} else {
		total = toInt(ac.base, 10) + dexMod;
	}
	if (ac.shield) total += 2;
	total += toInt(ac.itemBonus, 0) + toInt(character?.customModifiers?.ac, 0);
	for (const bonus of Array.isArray(ac.bonuses) ? ac.bonuses : []) total += toInt(bonus?.value, 0);
	return total;
}

/** "Rogue 5", or "Fighter 3 / Wizard 2" for a multiclass character; "" when the sheet has no classes. */
export function getEncounterCharacterClassLine (character) {
	const classes = (Array.isArray(character?.classes) ? character.classes : []).filter(it => it && `${it.name || ""}`.trim());
	return classes.map(it => `${`${it.name}`.trim()}${toInt(it.level, 0) > 0 ? ` ${toInt(it.level, 0)}` : ""}`).join(" / ");
}

/**
 * Encounter stats from a saved character record. AC, passive Perception and initiative are estimates from the saved
 * data (the sheet recomputes features and equipment live) — `approximate` lists them so the add dialog can let the DM
 * confirm. Pass `derived` (e.g. from a live CharacterSheetState: {ac, initBonus, passive, speed}) to override.
 * Returns {characterId, name, level, classLine, ac, hpMax, hpCurrent, hpTemp, speed, initBonus, passive, abilities, approximate}.
 */
export function getEncounterPartyStatsFromCharacter (character, {derived = {}} = {}) {
	if (!character || typeof character !== "object") throw new Error("This saved character can't be read.");
	const name = `${character.name || ""}`.trim() || "Unnamed Character";
	const abilities = getEncounterCharacterAbilities(character);
	const level = getEncounterCharacterLevel(character);
	const pb = Math.floor((level - 1) / 4) + 2 + toInt(character.customModifiers?.proficiencyBonus, 0);
	const dexMod = getEncounterAbilityMod(abilities.dex);
	const perceptionProf = toInt(character.skillProficiencies?.perception, 0);
	const hpMax = Math.max(1, toInt(character.hp?.max, 1));
	const out = {
		characterId: typeof character.id === "string" && character.id ? character.id : null,
		name,
		level,
		classLine: getEncounterCharacterClassLine(character),
		ac: getArmorClass(character, dexMod),
		hpMax,
		hpCurrent: Math.max(0, Math.min(hpMax, toInt(character.hp?.current, hpMax))),
		hpTemp: Math.max(0, toInt(character.hp?.temp, 0)),
		speed: Math.max(0, toInt(character.speed?.walk, 30) + toInt(character.customModifiers?.speed?.walk, 0)),
		initBonus: dexMod + toInt(character.customModifiers?.initiative, 0),
		passive: 10 + getEncounterAbilityMod(abilities.wis) + pb * Math.max(0, Math.min(2, perceptionProf)) + toInt(character.customModifiers?.skills?.perception, 0),
		abilities,
		approximate: ["ac", "initBonus", "passive"].filter(key => !Number.isSafeInteger(derived[key])),
	};
	for (const key of ["ac", "initBonus", "passive", "speed"]) if (Number.isSafeInteger(derived[key])) out[key] = derived[key];
	return out;
}

/** Saved Character Sheet characters: [{characterId, label, character}] (most recently saved first). */
export async function pGetEncounterSavedCharacters ({storage = globalThis.StorageUtil} = {}) {
	const characters = await storage.pGet("charsheet-characters");
	if (characters == null) return [];
	if (!Array.isArray(characters)) throw new Error("The saved character list is malformed.");
	return characters
		.filter(it => it && typeof it === "object")
		.map(character => {
			const classes = (character.classes || []).filter(it => it?.name);
			const level = getEncounterCharacterLevel(character);
			const name = `${character.name || ""}`.trim() || "Unnamed Character";
			return {characterId: character.id || null, label: classes.length ? `${name} — ${classes.map(it => it.name).join("/")} ${level}` : name, savedAt: toInt(character._savedAt, 0), character};
		})
		.sort((a, b) => b.savedAt - a.savedAt)
		.map(({savedAt, ...rest}) => rest);
}

/**
 * Build a party instance from stats ({name, ac, hpMax, hpCurrent?, hpTemp?, speed, initBonus, passive, characterId?, classLine?}),
 * from a saved character or from manual entry. The hash is `party:<characterId>` or `party:<slug>`; `id` is required.
 */
export function createEncounterPartyInstance ({id, name, ac = ENCOUNTER_PARTY_DEFAULTS.ac, hpMax = ENCOUNTER_PARTY_DEFAULTS.hpMax, hpCurrent = null, hpTemp = 0, speed = ENCOUNTER_PARTY_DEFAULTS.speed, initBonus = ENCOUNTER_PARTY_DEFAULTS.initBonus, passive = ENCOUNTER_PARTY_DEFAULTS.passive, characterId = null, initiative = null, classLine = null}) {
	if (typeof id !== "string" || !id) throw new Error("A party member needs an id.");
	const stats = {ac: toInt(ac, 10), speed: Math.max(0, toInt(speed, 30)), initBonus: toInt(initBonus, 0), passive: toInt(passive, 10)};
	const max = Math.max(1, toInt(hpMax, 1));
	const monster = getEncounterPartyMonster({name, ac: stats.ac, hpMax: max, speed: stats.speed, initBonus: stats.initBonus});
	const hash = `${ENCOUNTER_PARTY_HASH_PREFIX}${characterId || getSlug(monster.name)}`;
	return {
		id,
		hash,
		customHashId: null,
		monster,
		conditions: [],
		areaNotes: [],
		modifiers: [],
		statblockOperations: [],
		hp: {current: hpCurrent == null ? max : Math.max(0, Math.min(max, toInt(hpCurrent, max))), max, temp: Math.max(0, toInt(hpTemp, 0))},
		initiative: Number.isSafeInteger(initiative) ? initiative : null,
		resources: getEncounterResourceDefaults(monster),
		...getEncounterInstanceV8Defaults(hash),
		party: {characterId: characterId || null, ...stats, ...(typeof classLine === "string" && classLine.trim() ? {classLine: classLine.trim()} : {})},
	};
}

/**
 * Add party members (stats objects). A saved character already in the encounter is skipped. New members join the
 * custom group `group` (default "Party"; pass null for none) and aren't selected.
 * Returns {state, addedIds, skipped: [{name, reason}]}.
 */
export function withEncounterPartyMembers (state, {members, fnUid, group = "Party"}) {
	const usedIds = new Set(state.instances.map(it => it.id));
	const usedCharacters = new Set(state.instances.map(it => it.party?.characterId).filter(Boolean));
	const usedHashes = new Set(state.instances.map(it => it.hash));
	const added = [];
	const skipped = [];
	for (const member of members) {
		if (member.characterId && usedCharacters.has(member.characterId)) { skipped.push({name: member.name, reason: "already in the encounter"}); continue; }
		const id = fnUid();
		if (typeof id !== "string" || !id || usedIds.has(id)) throw new Error("Could not create a unique encounter instance.");
		usedIds.add(id);
		let instance = createEncounterPartyInstance({...member, id});
		if (!member.characterId) {
			let hash = instance.hash;
			for (let n = 2; usedHashes.has(hash); ++n) hash = `${instance.hash}-${n}`;
			instance = {...instance, hash};
		}
		usedHashes.add(instance.hash);
		if (member.characterId) usedCharacters.add(member.characterId);
		added.push(group ? {...instance, customGroup: group} : instance);
	}
	return {
		state: EncounterWorkspaceState.validate({...state, instances: [...state.instances, ...added]}),
		addedIds: added.map(it => it.id),
		skipped,
	};
}

/* ----- Party Tracker roster (`partyRoster.v1`, js/partytracker/partytracker-roster.js) ----- */

/** A roster character without a Character Sheet id is linked as `pt:<roster id>`. */
export const ENCOUNTER_ROSTER_ID_PREFIX = "pt:";

const isNum = value => typeof value === "number" && Number.isFinite(value);

/** The `party.characterId` a roster character maps to: its Character Sheet id, else `pt:<roster id>`, else null. */
export function getEncounterRosterCharacterId (rosterCharacter) {
	const sheetId = rosterCharacter?.characterSheetId;
	if (typeof sheetId === "string" && sheetId.trim()) return sheetId;
	const id = rosterCharacter?.id;
	return (typeof id === "string" || isNum(id)) && `${id}`.trim() ? `${ENCOUNTER_ROSTER_ID_PREFIX}${id}` : null;
}

/** Total class level of a roster character, or null when it lists no levelled class. */
function getRosterLevel (rosterCharacter) {
	const classes = Array.isArray(rosterCharacter?.classes) ? rosterCharacter.classes : [];
	const level = classes.reduce((sum, it) => sum + (isNum(it?.level) && it.level > 0 ? Math.trunc(it.level) : 0), 0);
	return level ? Math.min(20, level) : null;
}

/**
 * Encounter stats (the shape `withEncounterPartyMembers` takes) from one roster character. Only an explicit
 * estimate is flagged; older rosters don't establish accuracy. A missing field falls back to `ENCOUNTER_PARTY_DEFAULTS`
 * (temp HP: 0) and is listed in `missing`. A roster without `initiativeBonus` (written before it was added) uses the
 * Dex modifier.
 * Returns {characterId, name, level, classLine, ac, hpMax, hpCurrent, hpTemp, speed, initBonus, passive, isEstimated, missing}.
 */
export function getEncounterPartyStatsFromRoster (rosterCharacter) {
	const rc = rosterCharacter && typeof rosterCharacter === "object" ? rosterCharacter : {};
	const missing = [];
	const pick = (key, value, fallback = ENCOUNTER_PARTY_DEFAULTS[key]) => {
		if (isNum(value)) return Math.trunc(value);
		missing.push(key);
		return fallback;
	};
	const hpMax = isNum(rc.hp?.max) && rc.hp.max >= 1 ? Math.trunc(rc.hp.max) : pick("hpMax", null);
	return {
		characterId: getEncounterRosterCharacterId(rc),
		name: `${rc.name ?? ""}`.trim() || "Unnamed Character",
		level: getRosterLevel(rc),
		classLine: getEncounterCharacterClassLine(rc),
		ac: pick("ac", rc.ac),
		hpMax,
		hpCurrent: isNum(rc.hp?.current) && !missing.includes("hpMax") ? Math.max(0, Math.min(hpMax, Math.trunc(rc.hp.current))) : null,
		hpTemp: Math.max(0, pick("hpTemp", rc.hp?.temp, 0)),
		speed: Math.max(0, pick("speed", rc.speed?.walk)),
		initBonus: pick("initBonus", isNum(rc.initiativeBonus) ? rc.initiativeBonus : rc.abilityMods?.dex),
		passive: pick("passive", rc.passives?.perception),
		isEstimated: rc.importStatus === "estimated",
		missing,
	};
}

/** Every roster character as encounter stats (empty for no roster). */
export function getEncounterPartyFromRoster (envelope) {
	return getPresentPartyMembers(Array.isArray(envelope?.characters) ? envelope.characters : [])
		.filter(it => it && typeof it === "object")
		.map(getEncounterPartyStatsFromRoster);
}

/** Only explicit, unique roster links can exclude an existing snapshot. Missing/unlinked members stay in the fight. */
export function getEncounterAbsentIds (state, envelope) {
	const members = new Map();
	for (const member of envelope?.characters || []) {
		const id = getEncounterRosterCharacterId(member);
		if (id) members.set(id, members.has(id) ? null : member);
	}
	return new Set(state.instances.filter(instance => instance.kind === "party"
		&& instance.party?.characterId
		&& !isPartyMemberPresent(members.get(instance.party.characterId))).map(instance => instance.id));
}

/** Read-only live participation view. Never persist this projection: snapshots, HP, selection and logs remain saved. */
export function getEncounterPresentState (state, envelope) {
	const absent = getEncounterAbsentIds(state, envelope);
	if (!absent.size) return state;
	const groups = state.groups.map(group => ({...group, memberIds: group.memberIds.filter(id => !absent.has(id))})).filter(group => group.memberIds.length);
	return {...state, instances: state.instances.filter(instance => !absent.has(instance.id)), groups};
}

/** Map characterId → level for the difficulty rating, for roster characters with a levelled class. */
export function getEncounterRosterLevels (envelope) {
	return new Map(getEncounterPartyFromRoster(envelope)
		.filter(it => it.characterId && it.level != null)
		.map(it => [it.characterId, it.level]));
}

/** "just now", "5 min ago", "3 h ago", "2 days ago" for the roster's `updatedAt` (epoch ms); null when unknown. */
export function getEncounterRosterAgeText (updatedAt, {now = Date.now()} = {}) {
	if (!isNum(updatedAt) || updatedAt <= 0) return null;
	const min = Math.max(0, Math.floor((now - updatedAt) / 60000));
	if (min < 1) return "just now";
	if (min < 60) return `${min} min ago`;
	const hours = Math.floor(min / 60);
	if (hours < 24) return `${hours} h ago`;
	const days = Math.floor(hours / 24);
	return `${days} day${days === 1 ? "" : "s"} ago`;
}

/** Keep the roster values before limits, not the defaults used when adding a new character. */
function getRefreshMember (raw) {
	const {characterId, name, classLine, isEstimated} = getEncounterPartyStatsFromRoster(raw);
	const read = value => isNum(value) && Number.isSafeInteger(Math.trunc(value)) ? Math.trunc(value) : null;
	const max = read(raw.hp?.max);
	return {
		characterId,
		rosterId: raw.id,
		name,
		classLine,
		isEstimated,
		values: {
			hpCurrent: read(raw.hp?.current),
			hpMax: max >= 1 ? max : null,
			hpTemp: read(raw.hp?.temp),
			ac: read(raw.ac),
		},
	};
}

/** Preview and apply use this same projection. Only unique links on both sides can change the fight. */
export function withEncounterPartyRefreshedFromRoster (state, envelope) {
	const members = (Array.isArray(envelope?.characters) ? envelope.characters : [])
		.filter(it => it && typeof it === "object" && isPartyMemberPresent(it))
		.map(getRefreshMember);
	const party = state.instances.filter(it => it.kind === "party");
	const ambiguous = new Set();
	const index = (rows, key) => {
		const out = new Map();
		for (const row of rows) {
			const id = key(row);
			if (!id) continue;
			if (out.has(id)) ambiguous.add(id);
			out.set(id, row);
		}
		return out;
	};
	const roster = index(members, it => it.characterId);
	const fight = index(party, it => it.party.characterId);
	for (const member of members) {
		member.fightId = fight.get(member.characterId)?.id ?? null;
		member.isAmbiguous = ambiguous.has(member.characterId);
	}
	const disconnected = party.filter(it => !roster.has(it.party.characterId)).map(it => it.label || it.monster.name);
	const updated = [];
	const instances = state.instances.map(inst => {
		const match = inst.kind === "party" && roster.get(inst.party.characterId);
		if (!match || match.isAmbiguous) return inst;
		const {hpCurrent, hpMax, hpTemp, ac: rosterAc} = match.values;
		const max = hpMax ?? inst.hp.max;
		let current = hpCurrent ?? inst.hp.current;
		// A lower maximum can cap the fight's HP even without a roster current. Never fill an unknown HP.
		const isNewCap = hpMax != null && (inst.hp.max == null || hpMax < inst.hp.max);
		if (current != null && (hpCurrent != null || isNewCap)) current = Math.max(0, Math.min(current, max ?? Infinity));
		const temp = hpTemp == null ? inst.hp.temp : Math.max(0, hpTemp);
		const ac = rosterAc ?? inst.party.ac;
		match.isLimited = (hpCurrent ?? inst.hp.current) !== current || (hpTemp ?? inst.hp.temp) !== temp;
		const changes = [
			["hpCurrent", inst.hp.current, current],
			["hpMax", inst.hp.max, max],
			["hpTemp", inst.hp.temp, temp],
			["ac", inst.party.ac, ac],
		].filter(([, before, after]) => before !== after).map(([key, before, after]) => ({key, before, after}));
		if (!changes.length) return inst;
		updated.push({id: inst.id, name: inst.label || inst.monster.name, changes});
		return {
			...inst,
			party: {...inst.party, ac},
			monster: {
				...inst.monster,
				...(ac !== inst.party.ac ? {ac: [ac]} : {}),
				...(max !== inst.hp.max ? {hp: {...inst.monster.hp, average: max, formula: String(max)}} : {}),
			},
			hp: {...inst.hp, max, current, temp},
		};
	});
	return {state: updated.length ? EncounterWorkspaceState.validate({...state, instances}) : state, updated, members, disconnected};
}

/* ----- Combat summary / XP ----- */

export const getEncounterIsDefeated = instance => !!instance.defeated || (instance.kind !== "party" && instance.hp?.max != null && instance.hp.current === 0 && !getEncounterMinionTurnDisposition(instance).canActAtZero);

/**
 * Mockup combatSummary: {name, rounds, defeated: [{id, label, xp}], remaining: [label], xp, unratedCount,
 * party: [{id, label, hp, hpMax, down}], perMember}. Pass `labels` (Map id→label) for display names.
 */
export function getEncounterCombatSummary (state, {labels = null} = {}) {
	const label = instance => labels?.get(instance.id) || instance.label || instance.monster.name;
	const foes = state.instances.filter(it => it.kind !== "party");
	const party = state.instances.filter(it => it.kind === "party");
	let unratedCount = 0;
	const defeated = foes.filter(getEncounterIsDefeated).map(instance => {
		const xp = getEncounterMonsterXp(getEncounterEffectiveMonster(instance));
		if (xp == null) unratedCount++;
		return {id: instance.id, label: label(instance), xp: xp ?? 0};
	});
	const xp = defeated.reduce((sum, it) => sum + it.xp, 0);
	return {
		name: state.sourceList?.name || "Encounter",
		rounds: state.turn?.round || 0,
		defeated,
		remaining: foes.filter(it => !getEncounterIsDefeated(it)).map(label),
		xp,
		unratedCount,
		party: party.map(it => ({id: it.id, label: label(it), hp: it.hp.current, hpMax: it.hp.max, down: it.hp.current === 0})),
		perMember: party.length ? Math.floor(xp / party.length) : 0,
	};
}

/** Log line for ending combat (the engine's recipe logs it). */
export function getEncounterCombatEndText (summary, {award = true} = {}) {
	const rounds = `${summary.rounds} round${summary.rounds === 1 ? "" : "s"}`;
	if (!award) return `Combat ended after ${rounds}. No XP awarded.`;
	return `Combat ended after ${rounds}. ${summary.xp} XP awarded${summary.party.length ? ` — ${summary.perMember} each` : ""}.`;
}

export function withEncounterCombatStatus (state, status) {
	return EncounterWorkspaceState.validate({...state, combat: {...state.combat, status}});
}

/** End combat: status "ended" and the summary (with XP when awarding). Returns {state, summary, text}. */
export function withEncounterCombatEnded (state, {award = true, labels = null} = {}) {
	const summary = getEncounterCombatSummary(state, {labels});
	return {state: withEncounterCombatStatus(state, "ended"), summary, text: getEncounterCombatEndText(summary, {award})};
}

/* ----- Apply CR ----- */

export const ENCOUNTER_APPLIED_CR_OPERATION_ID = "apply-cr";

/**
 * Set the listed CR (and so XP) on creatures, e.g. from the assessment estimate. Re-applying replaces the previous
 * value; `withoutEncounterAppliedCr` restores the original. Returns {state, changedIds}.
 */
export function withEncounterAppliedCr (state, {ids = state.selectedIds, cr}) {
	if (!globalThis.Parser?.isValidCr?.(`${cr}`)) throw new Error(`${cr} isn't a valid challenge rating.`);
	const changes = state.instances
		.filter(it => ids.includes(it.id) && it.kind !== "party")
		.map(instance => {
			const previous = instance.statblockOperations.some(it => it.id === ENCOUNTER_APPLIED_CR_OPERATION_ID);
			return {
				id: instance.id,
				removeIds: previous ? [ENCOUNTER_APPLIED_CR_OPERATION_ID] : [],
				addOperations: [{id: ENCOUNTER_APPLIED_CR_OPERATION_ID, type: "patch", data: {patch: {set: {cr: `${cr}`}}}}],
			};
		});
	if (!changes.length) return {state, changedIds: []};
	return {state: EncounterWorkspaceState.withStatblockChanges(state, changes).state, changedIds: changes.map(it => it.id)};
}

export function withoutEncounterAppliedCr (state, {ids = state.selectedIds}) {
	const changes = state.instances
		.filter(it => ids.includes(it.id) && it.statblockOperations.some(op => op.id === ENCOUNTER_APPLIED_CR_OPERATION_ID))
		.map(it => ({id: it.id, removeIds: [ENCOUNTER_APPLIED_CR_OPERATION_ID], addOperations: []}));
	if (!changes.length) return {state, changedIds: []};
	return {state: EncounterWorkspaceState.withStatblockChanges(state, changes).state, changedIds: changes.map(it => it.id)};
}
