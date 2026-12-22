/**
 * Party Tracker — read a Character Sheet export the way the Character Sheet itself does.
 *
 * A Character Sheet export stores inputs (worn armor, AC formulas, named modifiers, item bonuses …), not the
 * totals the sheet shows. Rather than re-implement the sheet's rules, the import loads the export into a
 * detached `CharacterSheetState` (lazily imported, so the Party Tracker page only pays for it on import) and
 * reads the sheet's own getters: AC, max HP, speeds, ability scores, initiative, saves, skills and passives.
 *
 * Exhaustion and conditions are cleared on the loaded copy first: the Party Tracker applies both itself
 * (`PartyTrackerEngine`), so reading them from the sheet as well would count them twice.
 *
 * Returns `null` when the sheet can't be loaded (bad data, missing module); the importer then falls back to its
 * static estimate (`PartyTrackerImporter.mapCharacterSheetData` without `derived`).
 */

import {STANDARD_SKILLS, TGTT_SKILLS} from "./partytracker-engine.js";

const ABILITIES = ["str", "dex", "con", "int", "wis", "cha"];
const SPEED_TYPES = ["walk", "fly", "swim", "climb", "burrow"];

const pLoadCharacterSheetState = async () => (await import("../charactersheet/charactersheet-state.js")).CharacterSheetState;

const toInt = v => {
	const n = Number(v);
	return Number.isFinite(n) ? Math.round(n) : null;
};

/**
 * Read the derived values off a loaded `CharacterSheetState`. Skill and passive keys are the Party Tracker's
 * camelCase keys; the sheet normalises them itself (`sleightOfHand` → `sleightofhand`).
 * @returns {{ac: number, hpMax: number, speed: object, abilities: object, initiative: number, saves: object, skills: object, passives: object}}
 */
export function readSheetValues (state) {
	const skills = {};
	const passives = {};
	for (const key of [...STANDARD_SKILLS, ...TGTT_SKILLS]) {
		const csKey = key.toLowerCase();
		const mod = toInt(state.getSkillMod(csKey));
		if (mod != null) skills[key] = mod;
		const passive = toInt(state.getPassiveScore(csKey));
		if (passive != null) passives[key] = passive;
	}
	return {
		ac: toInt(state.getAc()),
		hpMax: toInt(state.getMaxHp()),
		speed: Object.fromEntries(SPEED_TYPES.map(t => [t, Math.max(0, toInt(state.getSpeedByType(t)) ?? 0)])),
		abilities: Object.fromEntries(ABILITIES.map(a => [a, toInt(state.getAbilityScore(a))])),
		initiative: toInt(state.getInitiative()),
		saves: Object.fromEntries(ABILITIES.map(a => [a, toInt(state.getSaveMod(a))])),
		skills,
		passives,
	};
}

/**
 * Load a Character Sheet export into a detached Character Sheet state and read its derived values.
 * @param {object} json The raw export (`CharacterSheetState#toJson()` output). Not modified.
 * @param {{pLoadState?: () => Promise<Function>}} [opts] Test seam: resolves to the `CharacterSheetState` class.
 * @returns {Promise<object|null>} `readSheetValues` output, or `null` if the sheet couldn't load it.
 */
export async function pDeriveSheetValues (json, {pLoadState = pLoadCharacterSheetState} = {}) {
	try {
		const CharacterSheetState = await pLoadState();
		const copy = JSON.parse(JSON.stringify(json));
		copy.exhaustion = 0;
		copy.conditions = [];
		const state = new CharacterSheetState({isDetached: true});
		if (state.loadFromJson(copy) === false) return null;
		return readSheetValues(state);
	} catch (e) {
		// eslint-disable-next-line no-console
		console.warn("[Party Tracker] Couldn't read the export with the Character Sheet; using the static estimate.", e);
		return null;
	}
}
