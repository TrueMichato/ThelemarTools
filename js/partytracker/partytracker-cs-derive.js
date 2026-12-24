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

// Browsers can cache a rejected dynamic import for the life of the document. Only change the URL
// after a module failure, so successful imports (and retries of bad data) reuse the loaded module.
let loadAttempt = 0;
const pLoadCharacterSheetState = async () => {
	const attempt = loadAttempt;
	try {
		const mod = attempt
			? await import(`../charactersheet/charactersheet-state.js?pt-retry=${attempt}`)
			: await import("../charactersheet/charactersheet-state.js");
		return mod.CharacterSheetState;
	} catch (error) {
		loadAttempt = attempt + 1;
		throw error;
	}
};

const toInt = v => {
	const n = Number(v);
	if (v == null || !Number.isFinite(n)) throw new Error("The Character Sheet returned an incomplete total.");
	return Math.round(n);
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
		skills[key] = toInt(state.getSkillMod(csKey));
		passives[key] = toInt(state.getPassiveScore(csKey));
	}
	return {
		ac: toInt(state.getAc()),
		hpMax: toInt(state.getMaxHp()),
		speed: Object.fromEntries(SPEED_TYPES.map(t => [t, Math.max(0, toInt(state.getSpeedByType(t)))])),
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
		if (state.loadFromJson(copy) === false) throw new Error("The Character Sheet rejected this export.");
		return readSheetValues(state);
	} catch (e) {
		// eslint-disable-next-line no-console
		console.warn("[Party Tracker] Couldn't calculate totals with the Character Sheet.", e);
		return null;
	}
}
