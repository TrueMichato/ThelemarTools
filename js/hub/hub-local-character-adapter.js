import {stripCarryAuthority} from "./hub-carry-authority.js";

const _LOCAL_CHARACTER_STORAGE_KEY = "charsheet-characters";

let _pLoadLocalforage = null;

async function _pGetLocalforage () {
	if (globalThis.localforage) return globalThis.localforage;
	if (typeof document === "undefined") throw new Error("Local character storage is unavailable.");
	if (_pLoadLocalforage) return _pLoadLocalforage;

	_pLoadLocalforage = new Promise((resolve, reject) => {
		const script = document.createElement("script");
		script.src = new URL("../../lib/localforage.js", import.meta.url).href;
		script.async = true;
		script.addEventListener("load", () => {
			if (globalThis.localforage) resolve(globalThis.localforage);
			else reject(new Error("Local character storage failed to initialize."));
		}, {once: true});
		script.addEventListener("error", () => reject(new Error("Local character storage could not be loaded.")), {once: true});
		document.head.append(script);
	});
	return _pLoadLocalforage;
}

export async function pGetLocalCharacters ({storage = null} = {}) {
	const activeStorage = storage || await _pGetLocalforage();
	const characters = await activeStorage.getItem(_LOCAL_CHARACTER_STORAGE_KEY);
	if (characters == null) return [];
	if (!Array.isArray(characters)) throw new Error("Local character storage contains invalid data.");
	return characters;
}

/**
 * Prepare a locally stored character for a Campaign Hub cloud copy made from the Hub page.
 *
 * The Character Sheet path (`getCampaignPreparedCharacterData`) recomputes the derived carry
 * summary under the campaign rules overlay. The Hub page cannot: carry capacity is only
 * derivable inside `CharacterSheetState`, which needs the full site utility stack. A local
 * document's carry block was computed under a detached basis, which a rules-v2 campaign
 * rejects as POLICY_VERSION_STALE. Drop only that derived block, exactly as
 * `prepareCampaignTransitionData` does when a document crosses a campaign boundary; the
 * Character Sheet rewrites it under the campaign rules on its next save. Every character
 * input is preserved, and the local original is not modified.
 * @param {object} character A local Character Sheet document.
 * @returns {object} A cloud-ready clone.
 */
export function getCampaignUploadCharacterData (character) {
	const out = stripCarryAuthority(structuredClone(character));
	delete out.id;
	delete out._savedAt;
	return out;
}
