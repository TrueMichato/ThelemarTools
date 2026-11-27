export class HubBrewContext {
	constructor ({brewUtil}) {
		if (!brewUtil?.setBrewTemporary || !brewUtil?.clearBrewTemporary) {
			throw new TypeError(`A brew utility with temporary-overlay support is required.`);
		}
		this._brewUtil = brewUtil;
		this._active = null;
	}

	getActiveContext () {
		return this._active ? {...this._active} : null;
	}

	activate ({campaignId, bundleHash, brewDocs}) {
		if (typeof campaignId !== "string" || !campaignId.trim()) throw new TypeError(`campaignId must be a non-empty string.`);
		if (typeof bundleHash !== "string" || !bundleHash.trim()) throw new TypeError(`bundleHash must be a non-empty string.`);
		if (!Array.isArray(brewDocs)) throw new TypeError(`brewDocs must be an array.`);

		const cacheKey = `${campaignId}::${bundleHash}`;
		const isChanged = this._brewUtil.setBrewTemporary(brewDocs, {cacheKey});
		this._active = {campaignId, bundleHash, cacheKey};
		return isChanged;
	}

	clear () {
		const isChanged = this._brewUtil.clearBrewTemporary();
		this._active = null;
		return isChanged;
	}
}

/** How many homebrew documents a campaign brew bundle holds (its manifest count, else its content length). */
export function getCampaignBrewDocumentCount (brewBundle) {
	const manifestCount = Number(brewBundle?.manifest?.documentCount);
	if (Number.isSafeInteger(manifestCount) && manifestCount >= 0) return manifestCount;
	return Array.isArray(brewBundle?.content) ? brewBundle.content.length : 0;
}

/**
 * The one plain-language description of a campaign's homebrew, shared by the campaign page side rail and the
 * Campaign content panel so both say exactly the same thing.
 * @param {?object} context The campaign context.
 * @returns {string}
 */
export function getCampaignBrewStatusText (context) {
	const brewBundle = context?.brewBundle;
	if (!brewBundle) return "No campaign homebrew · official books and site homebrew only";
	const count = getCampaignBrewDocumentCount(brewBundle);
	return `Campaign homebrew active: ${count} ${count === 1 ? "document" : "documents"} (version ${brewBundle.version})`;
}
