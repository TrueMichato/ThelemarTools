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

/**
 * Publish campaign homebrew as a new version and activate it, fenced on the active version the DM composed against.
 * Creating a version never changes what is active; only the activation carries the precondition. When activation is
 * stale, the created version stays in history (inactive) and the error is annotated with its version number.
 * @param {object} opts
 * @param {object} opts.api The Hub API client.
 * @param {string} opts.campaignId
 * @param {Array<object>} opts.brewDocs
 * @param {?string} opts.expectedActiveBrewBundleVersionId The active version id the DM was looking at, or null for none.
 * @param {string} opts.idempotencyKey
 * @returns {Promise<object>} The create response.
 */
export async function pPublishCampaignBrewVersion ({api, campaignId, brewDocs, expectedActiveBrewBundleVersionId, idempotencyKey}) {
	const created = await api.pCreateBrewBundleVersion({campaignId, brewDocs, idempotencyKey});
	try {
		await api.pActivateBrewBundleVersion({
			campaignId,
			versionId: created.brewBundle.id,
			expectedActiveBrewBundleVersionId,
			idempotencyKey: `${idempotencyKey}:activate`,
		});
	} catch (error) {
		if (error?.code === "BREW_VERSION_STALE") error.createdBrewBundleVersion = created.brewBundle.version;
		throw error;
	}
	return created;
}

/**
 * The message shown when another DM changed campaign homebrew first.
 * @param {?object} error A BREW_VERSION_STALE error, optionally annotated with `createdBrewBundleVersion`.
 * @returns {string}
 */
export function getCampaignBrewStaleText (error) {
	const createdVersion = error?.createdBrewBundleVersion;
	if (createdVersion != null) {
		return `Someone else changed campaign homebrew while you were working. Your homebrew was saved as version ${createdVersion} but not activated. The latest campaign homebrew has been reloaded; review it, then activate version ${createdVersion} or publish again.`;
	}
	return "Someone else changed campaign homebrew while you were working, so nothing was changed. The latest campaign homebrew has been reloaded; review it and try again.";
}
