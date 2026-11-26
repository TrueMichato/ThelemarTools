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

// The site's personal homebrew collection (BrewUtil's `HOMEBREW_2_STORAGE`). Read-only here: campaign homebrew is
// only ever published from it by an explicit, reviewed DM action, and nothing is written back.
const _LOCAL_BREW_STORAGE_KEY = "HOMEBREW_2_STORAGE";

export async function pGetLocalBrewDocs ({storage = null} = {}) {
	const activeStorage = storage || await _pGetLocalforage();
	const docs = await activeStorage.getItem(_LOCAL_BREW_STORAGE_KEY);
	if (docs == null) return [];
	if (!Array.isArray(docs)) throw new Error("Browser homebrew storage contains invalid data.");
	return docs;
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
	// A local backup's label describes the browser copy only; the cloud copy is a campaign character.
	delete out.localBackup;
	return out;
}

export const LOCAL_BACKUP_KIND_CAMPAIGN_CREATE = "campaignCreate";

/**
 * The validated `localBackup` marker of a browser-local character, or `null` for an ordinary local character.
 * @param {?object} character A local Character Sheet document.
 * @returns {?{kind: string, campaignId: ?string, campaignName: ?string, createdAt: ?string}}
 */
export function getLocalCharacterBackupInfo (character) {
	const marker = character?.localBackup;
	if (!marker || typeof marker !== "object" || marker.kind !== LOCAL_BACKUP_KIND_CAMPAIGN_CREATE) return null;
	const getString = value => typeof value === "string" && value.trim() ? value.trim() : null;
	return {
		kind: marker.kind,
		campaignId: getString(marker.campaignId),
		campaignName: getString(marker.campaignName),
		createdAt: getString(marker.createdAt),
	};
}

/**
 * How a local character is named in local pickers and lists. A campaign-create backup keeps the character's own
 * name in its data but is labelled so it can never be mistaken for the campaign character it snapshots.
 * @param {?object} character A local Character Sheet document.
 * @returns {string}
 */
export function getLocalCharacterDisplayName (character) {
	const name = (typeof character?.name === "string" && character.name.trim()) || "Unnamed Character";
	const backup = getLocalCharacterBackupInfo(character);
	if (!backup) return name;
	return `Backup of ${name} (${backup.campaignName || "campaign"})`;
}

/**
 * The browser-local, one-time backup written when a character is created directly in a campaign.
 *
 * `data` is the Character Sheet's `toJson()` output, which already restores the player's own settings beneath the
 * campaign rules overlay. The only campaign authority left in it is the derived carry block, whose basis names the
 * campaign rules version and brew bundle; drop it so the backup is the same un-overlaid document a local export
 * holds. Campaign brew and rules never persist into local character JSON.
 * @param {object} options
 * @param {object} options.data The Character Sheet document to snapshot.
 * @param {string} options.backupId The backup's own local character id (never the campaign character's id).
 * @param {string} options.campaignId The campaign the original was created in.
 * @param {?string} [options.campaignName] Display name of that campaign, for the backup label.
 * @param {number} [options.now] Snapshot time in epoch milliseconds.
 * @returns {object} A local character document.
 */
export function getCampaignCreateLocalBackupData ({data, backupId, campaignId, campaignName = null, now = Date.now()}) {
	if (typeof backupId !== "string" || !backupId) throw new TypeError("backupId must be a non-empty string.");
	if (typeof campaignId !== "string" || !campaignId) throw new TypeError("campaignId must be a non-empty string.");
	const out = stripCarryAuthority(structuredClone(data));
	delete out.id;
	delete out._savedAt;
	delete out.localBackup;
	return {
		...out,
		id: backupId,
		_savedAt: now,
		localBackup: {
			kind: LOCAL_BACKUP_KIND_CAMPAIGN_CREATE,
			campaignId,
			campaignName: typeof campaignName === "string" && campaignName.trim() ? campaignName.trim() : null,
			createdAt: new Date(now).toISOString(),
		},
	};
}
