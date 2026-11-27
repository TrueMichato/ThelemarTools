// Campaign content panel: what characters in this campaign can use (always-available site content, the campaign's
// homebrew bundle, and what the active rules allow) and, for a DM or co-DM, managing that homebrew. Loaded lazily
// when the panel is opened, so it never joins the signed-out boot graph. Every change goes through the existing
// authorized BFF routes; nothing here writes personal homebrew, local characters, or any browser storage.
import {getCampaignBrewDocumentCount, getCampaignBrewStatusText, pPublishCampaignBrewVersion} from "./hub-brew-context.js";
import {getCampaignBrewSourceSummary} from "./hub-brew-summary.js";

const _CAMPAIGN_CONTENT_EDITIONS = ["2014", "2024"];

const _compareText = (a, b) => a.localeCompare(b, "en", {sensitivity: "base"});
const _lower = value => `${value}`.toLowerCase();

function getBrewFileName (urlOrName) {
	if (typeof urlOrName !== "string") return null;
	const trimmed = urlOrName.trim();
	if (!trimmed) return null;
	const lastSegment = trimmed.split(/[?#]/)[0].split("/").pop();
	if (!lastSegment) return null;
	try {
		return decodeURIComponent(lastSegment);
	} catch {
		return lastSegment;
	}
}

const getBrewDisplayName = filename => filename.replace(/\.json$/i, "");

/**
 * The site-index homebrew (`homebrew/index.json` `toImport`) that the site serves to every visitor, by name.
 * @param {?object} index The parsed homebrew index.
 * @returns {Array<{name: string, filename: string}>}
 */
export function getSiteBrewEntries (index) {
	const byFilename = new Map();
	for (const entry of Array.isArray(index?.toImport) ? index.toImport : []) {
		const filename = getBrewFileName(entry);
		if (!filename || byFilename.has(_lower(filename))) continue;
		byFilename.set(_lower(filename), {name: getBrewDisplayName(filename), filename});
	}
	return [...byFilename.values()].sort((a, b) => _compareText(a.name, b.name));
}

export {getCampaignBrewStatusText};

const _getDocumentCountText = count => `${count} ${count === 1 ? "document" : "documents"}`;

/** The version number the next publish will get (one past the highest published), when the listing is known. */
export function getNextBrewVersionNumber ({context, versions} = {}) {
	if (!Array.isArray(versions)) return null;
	const numbers = [...versions.map(version => version?.version), context?.brewBundle?.version].filter(Number.isSafeInteger);
	return Math.max(0, ...numbers) + 1;
}

/**
 * What publishing a browser-homebrew selection does, stated before the DM publishes. The browser picker ADDS to
 * the active campaign homebrew: every document already published stays, apart from an older copy of a selected
 * source, which the selection replaces.
 */
export function getBrewPublishEffectText ({context, versions, selectedCount}) {
	const nextVersion = getNextBrewVersionNumber({context, versions});
	const selection = `${selectedCount} selected ${selectedCount === 1 ? "homebrew" : "homebrews"}`;
	const active = context?.brewBundle;
	if (!active) {
		return `Publishing creates ${nextVersion ? `campaign homebrew version ${nextVersion}` : "a new campaign homebrew version"} from the ${selection}. No campaign homebrew is active now, so nothing is removed.`;
	}
	return `Publishing adds the ${selection} to the active campaign homebrew (version ${active.version} → ${nextVersion ?? "a new version"}). Everything already published stays, except an older copy of a selected source, which is replaced.`;
}

/**
 * What uploading a homebrew JSON file does, stated before the DM publishes. An upload REPLACES the whole active
 * campaign homebrew: documents that are not in the file are no longer active.
 */
export function getBrewUploadEffectText ({context, versions}) {
	const nextVersion = getNextBrewVersionNumber({context, versions});
	const asVersion = nextVersion ? `as version ${nextVersion}` : "as a new version";
	const active = context?.brewBundle;
	if (!active) {
		return `Uploading publishes this file as the campaign homebrew (${asVersion}). No campaign homebrew is active now, so nothing is removed.`;
	}
	const documentCount = getCampaignBrewDocumentCount(active);
	return `Uploading replaces the entire active campaign homebrew (version ${active.version}, ${_getDocumentCountText(documentCount)}) with this file ${asVersion}. Documents not in the file are removed from the active campaign homebrew; version ${active.version} stays available to activate again.`;
}

function getJoinedList (values) {
	if (values.length <= 1) return values.join("");
	return `${values.slice(0, -1).join(", ")} and ${values.at(-1)}`;
}

/**
 * A compact, honest summary of the content parts of the active campaign rules. An empty selection means the rule
 * does not restrict that dimension.
 */
export function getAllowedByRulesSummary (context) {
	const policy = context?.rulesVersion?.contentPolicy;
	const sources = Array.isArray(policy?.sources) ? policy.sources : [];
	const species = Array.isArray(policy?.species) ? policy.species : [];
	const editions = Array.isArray(policy?.editions) ? policy.editions : _CAMPAIGN_CONTENT_EDITIONS;
	const getEditions = () => {
		if (!editions.length) return "None";
		if (editions.length === 1) return `${editions[0]} only`;
		return getJoinedList(editions);
	};
	return [
		{
			label: "Sources",
			value: !sources.length
				? "Every available source"
				: sources.length <= 4 ? `Only ${getJoinedList(sources)}` : `Only ${sources.length} selected sources`,
		},
		{label: "Editions", value: getEditions()},
		{label: "Species", value: species.length ? `Only ${species.length} selected species` : "Every available species"},
	];
}

/**
 * Describe personal browser homebrew for an explicit, reviewed publish. Pure: never mutates or stores the input.
 * Status is `site` (the site already serves it to everyone), `available` (every source is already available),
 * `campaign` (it replaces the campaign's current copy of its sources), `publishable`, or `empty`.
 */
export function getBrowserBrewCandidates ({storedBrews, siteBrewEntries = [], availableSources = [], campaignSources = []} = {}) {
	const siteFilenames = new Set(siteBrewEntries.map(entry => _lower(entry.filename)));
	const available = new Set(availableSources.filter(it => typeof it === "string").map(_lower));
	const inCampaign = new Set(campaignSources.filter(it => typeof it === "string").map(_lower));
	const candidates = [];
	for (const [ix, stored] of (Array.isArray(storedBrews) ? storedBrews : []).entries()) {
		const head = stored?.head;
		const body = stored?.body;
		if (!head || typeof head !== "object" || !body || typeof body !== "object" || Array.isArray(body)) continue;
		const filename = getBrewFileName(head.filename) || getBrewFileName(head.url) || `homebrew-${ix + 1}.json`;
		const sources = getCampaignBrewSourceSummary([{head, body}]);
		const entityCount = sources.reduce((total, source) => total + source.entityCount, 0);
		const isSite = siteFilenames.has(_lower(filename)) || siteFilenames.has(_lower(getBrewFileName(head.url) || ""));
		let status = "publishable";
		if (isSite) status = "site";
		else if (!sources.length) status = "empty";
		else if (sources.every(source => inCampaign.has(_lower(source.source)))) status = "campaign";
		else if (sources.every(source => available.has(_lower(source.source)))) status = "available";
		candidates.push({
			id: typeof head.docIdLocal === "string" && head.docIdLocal ? head.docIdLocal : `brew-${ix}`,
			name: sources.length === 1 && sources[0].name ? sources[0].name : getBrewDisplayName(filename),
			filename,
			status,
			entityCount,
			sources,
			doc: {head: {filename}, body},
		});
	}
	return candidates;
}

/**
 * The documents for a new campaign brew version: the active bundle's documents, minus any whose sources the
 * selection replaces, followed by the selected documents. Publishing adds to the campaign's homebrew rather than
 * silently dropping unrelated content.
 */
export function getBrewPublishDocs ({activeDocs, candidates}) {
	const selected = Array.isArray(candidates) ? candidates : [];
	const selectedSources = new Set(selected.flatMap(candidate => candidate.sources.map(source => _lower(source.source))));
	const replaced = new Map();
	const kept = [];
	for (const [ix, doc] of (Array.isArray(activeDocs) ? activeDocs : []).entries()) {
		if (!doc?.body || typeof doc.body !== "object") continue;
		const overlapping = getCampaignBrewSourceSummary([doc]).filter(source => selectedSources.has(_lower(source.source)));
		if (overlapping.length) {
			overlapping.forEach(source => replaced.set(_lower(source.source), source.source));
			continue;
		}
		kept.push({head: {filename: getBrewFileName(doc.head?.filename) || `campaign-homebrew-${ix + 1}.json`}, body: doc.body});
	}
	return {
		brewDocs: [...kept, ...selected.map(candidate => ({head: {filename: candidate.filename}, body: candidate.doc.body}))],
		replacedSources: [...replaced.values()].sort(_compareText),
	};
}

const _STATUS_LABELS = {
	site: "Already available on this site · no need to publish",
	available: "Already available to every character · no need to publish",
	campaign: "Already in campaign homebrew · publishing replaces that copy",
	empty: "No content found",
	publishable: "Not yet in this campaign",
};

function createElement (tagName, {className = "", text = "", attrs = {}} = {}) {
	const element = document.createElement(tagName);
	if (className) element.className = className;
	if (text) element.textContent = text;
	Object.entries(attrs).forEach(([name, value]) => element.setAttribute(name, value));
	return element;
}

function setHidden (element, isHidden) {
	element?.classList.toggle("ve-hidden", isHidden);
}

function getSourceLabel ({source, name, entityCount}) {
	return `${name ? `${name} (${source})` : source} · ${entityCount} ${entityCount === 1 ? "entry" : "entries"}`;
}

function getDateLabel (value) {
	const date = new Date(value);
	if (Number.isNaN(date.getTime())) return null;
	return date.toLocaleString(undefined, {dateStyle: "medium", timeStyle: "short"});
}

async function pDefaultLoadSiteIndex () {
	const response = await fetch(new URL("../../homebrew/index.json", import.meta.url), {credentials: "same-origin"});
	if (!response.ok) throw new Error("The site homebrew list could not be loaded.");
	return response.json();
}

async function pDefaultLoadBrowserBrews () {
	const {pGetLocalBrewDocs} = await import("./hub-local-character-adapter.js");
	return pGetLocalBrewDocs();
}

export class HubCampaignContentPanel {
	constructor ({
		root,
		api,
		campaignId,
		context,
		canManage = false,
		fnGetErrorMessage = error => error?.message || "The campaign hub could not complete that request.",
		pOnContextChanged = async () => {},
		fnRenderError = () => {},
		pLoadSiteIndex = pDefaultLoadSiteIndex,
		pLoadBrowserBrews = pDefaultLoadBrowserBrews,
		fnConfirm = message => window.confirm(message),
	}) {
		this._root = root;
		this._api = api;
		this._campaignId = campaignId;
		this._context = context;
		this._canManage = !!canManage;
		this._fnGetErrorMessage = fnGetErrorMessage;
		this._pOnContextChanged = pOnContextChanged;
		this._fnRenderError = fnRenderError;
		this._pLoadSiteIndex = pLoadSiteIndex;
		this._pLoadBrowserBrews = pLoadBrowserBrews;
		this._fnConfirm = fnConfirm;
		this._versions = null;
		this._versionsGeneration = 0;
		this._isConcealed = false;
		this._isBusy = false;
		this._siteBrewEntries = [];
		this._candidates = null;
		this._selectedIds = new Set();
		// One idempotency key per intended command, reused across retries until a definitive answer.
		this._pendingCommand = null;

		const byId = id => root.querySelector(`#${id}`);
		this._status = byId("campaign-content-status");
		this._siteCount = byId("campaign-content-site-count");
		this._siteList = byId("campaign-content-site-list");
		this._brewStatus = byId("campaign-content-brew-status");
		this._brewSources = byId("campaign-content-brew-sources");
		this._versionsList = byId("campaign-content-versions");
		this._removeButton = byId("campaign-content-remove");
		this._actionStatus = byId("campaign-content-action-status");
		this._rulesList = byId("campaign-content-rules-list");
		this._manage = byId("campaign-content-manage");
		this._playerNote = byId("campaign-content-player-note");
		this._browserLoad = byId("campaign-content-browser-load");
		this._browserList = byId("campaign-content-browser-list");
		this._browserPreview = byId("campaign-content-browser-preview");
		this._browserPublish = byId("campaign-content-browser-publish");
		this._browserStatus = byId("campaign-content-browser-status");
		this._uploadEffect = byId("campaign-brew-form-effect");

		this._removeButton?.addEventListener("click", () => void this._pRemove());
		this._browserLoad?.addEventListener("click", () => void this._pLoadBrowserCandidates());
		this._browserPublish?.addEventListener("click", () => void this._pPublishSelected());
	}

	async pInit () {
		this._renderAccess();
		this._renderContext();
		await Promise.all([this._pLoadSiteBrews(), this.pRefreshVersions()]);
	}

	replaceContext (context) {
		if (this._isConcealed) return;
		this._context = context;
		this._renderContext();
		if (this._candidates) this._renderCandidates();
		void this.pRefreshVersions();
	}

	conceal () {
		this._isConcealed = true;
		this._versionsGeneration++;
		this._context = null;
		this._versions = null;
		this._candidates = null;
		this._selectedIds.clear();
		this._pendingCommand = null;
		for (const element of [this._brewSources, this._versionsList, this._rulesList, this._browserList, this._browserPreview]) element?.replaceChildren();
		if (this._uploadEffect) this._uploadEffect.textContent = "";
		setHidden(this._manage, true);
		setHidden(this._removeButton, true);
		if (this._brewStatus) this._brewStatus.textContent = "";
		this._setStatus(this._status, "Campaign content is unavailable.");
	}

	_renderAccess () {
		setHidden(this._manage, !this._canManage);
		setHidden(this._playerNote, this._canManage);
	}

	_setStatus (element, message = "", {isError = false} = {}) {
		if (!element) return;
		element.textContent = message;
		element.classList.toggle("hub-inline-status--error", isError);
	}

	_renderContext () {
		const context = this._context;
		if (this._brewStatus) this._brewStatus.textContent = getCampaignBrewStatusText(context);
		const sources = getCampaignBrewSourceSummary(context?.brewBundle?.content);
		this._brewSources?.replaceChildren(...sources.map(source => createElement("li", {className: "hub-content-list__item", text: getSourceLabel(source)})));
		setHidden(this._brewSources, !sources.length);
		setHidden(this._removeButton, !this._canManage || !context?.brewBundle);
		this._rulesList?.replaceChildren(...getAllowedByRulesSummary(context).map(({label, value}) => {
			const item = createElement("div", {className: "hub-policy-summary__item"});
			item.append(createElement("dt", {text: label}), createElement("dd", {text: value}));
			return item;
		}));
		this._renderUploadEffect();
	}

	_renderUploadEffect () {
		if (this._uploadEffect) this._uploadEffect.textContent = getBrewUploadEffectText({context: this._context, versions: this._versions?.versions});
	}

	async _pLoadSiteBrews () {
		try {
			this._siteBrewEntries = getSiteBrewEntries(await this._pLoadSiteIndex());
		} catch {
			this._siteBrewEntries = [];
			if (this._siteCount) this._siteCount.textContent = "Site homebrew list unavailable";
			return;
		}
		if (this._isConcealed) return;
		const count = this._siteBrewEntries.length;
		if (this._siteCount) this._siteCount.textContent = `${count} site ${count === 1 ? "homebrew" : "homebrews"}`;
		this._siteList?.replaceChildren(...this._siteBrewEntries.map(entry => createElement("li", {className: "hub-content-list__item", text: entry.name})));
	}

	async pRefreshVersions () {
		const generation = ++this._versionsGeneration;
		try {
			const listing = await this._api.pListBrewBundleVersions({campaignId: this._campaignId});
			if (generation !== this._versionsGeneration || this._isConcealed) return;
			this._versions = listing;
			this._setStatus(this._status);
		} catch (error) {
			if (generation !== this._versionsGeneration || this._isConcealed) return;
			this._setStatus(this._status, this._fnGetErrorMessage(error), {isError: true});
			return;
		}
		this._renderVersions();
	}

	_renderVersions () {
		const versions = this._versions?.versions || [];
		const canManage = this._canManage && this._versions?.canManage !== false;
		this._versionsList?.replaceChildren(...versions.map(version => {
			const row = createElement("li", {className: "hub-data-row hub-content-version"});
			row.dataset.brewVersionId = version.id;
			const main = createElement("div", {className: "hub-data-row__main"});
			main.append(createElement("span", {text: `Version ${version.version}${version.isActive ? " · Active" : ""}`}));
			const created = [
				getDateLabel(version.createdAt),
				version.createdBy?.displayName ? `by ${version.createdBy.displayName}` : null,
				`${version.documentCount} ${version.documentCount === 1 ? "document" : "documents"}`,
			].filter(Boolean).join(" · ");
			main.append(createElement("span", {className: "hub-data-row__meta", text: created}));
			if (version.sources?.length) {
				main.append(createElement("span", {
					className: "hub-data-row__meta",
					text: version.sources.map(source => (source.name ? `${source.name} (${source.source})` : source.source)).join(", "),
				}));
			}
			row.append(main);
			if (canManage && !version.isActive) {
				const controls = createElement("div", {className: "hub-data-row__controls"});
				const button = createElement("button", {
					className: "hub-button hub-button--secondary hub-button--small",
					text: "Activate this version",
					attrs: {type: "button", "aria-label": `Activate campaign homebrew version ${version.version}`},
				});
				button.disabled = this._isBusy;
				button.addEventListener("click", () => void this._pActivate(version));
				controls.append(button);
				row.append(controls);
			}
			return row;
		}));
		if (!versions.length) {
			this._versionsList?.append(createElement("li", {className: "hub-content-list__item", text: "No campaign homebrew has been published."}));
		}
		this._renderUploadEffect();
		if (this._candidates) this._renderPreview();
	}

	_getCommandKey (fingerprint) {
		if (this._pendingCommand?.fingerprint !== fingerprint) this._pendingCommand = {fingerprint, key: crypto.randomUUID()};
		return this._pendingCommand.key;
	}

	_isDefiniteError (error) {
		return Number.isInteger(error?.status) && error.status >= 400 && error.status < 500;
	}

	async _pRunCommand ({fingerprint, statusElement, pendingMessage, fnMutate, successMessage}) {
		if (this._isBusy || this._isConcealed) return false;
		this._isBusy = true;
		this._setBusy(true);
		this._setStatus(statusElement, pendingMessage);
		this._fnRenderError("");
		const key = this._getCommandKey(fingerprint);
		try {
			const result = await fnMutate(key);
			this._pendingCommand = null;
			// The command is committed; realtime also refreshes the context if this read fails.
			await this._pOnContextChanged().catch(() => {});
			this._setStatus(statusElement, typeof successMessage === "function" ? successMessage(result) : successMessage);
			return true;
		} catch (error) {
			if (this._isDefiniteError(error)) this._pendingCommand = null;
			this._setStatus(statusElement, this._fnGetErrorMessage(error), {isError: true});
			if (error?.code === "BREW_VERSION_STALE") void this._pOnContextChanged().catch(() => {});
			return false;
		} finally {
			this._isBusy = false;
			this._setBusy(false);
		}
	}

	_setBusy (isBusy) {
		for (const element of [this._removeButton, this._browserLoad]) {
			if (element) element.disabled = isBusy;
		}
		this._root.querySelectorAll("#campaign-content-versions button").forEach(button => { button.disabled = isBusy; });
		this._root.setAttribute("aria-busy", isBusy ? "true" : "false");
		this._updatePublishState();
	}

	async _pActivate (version) {
		// Fenced on the active version this DM is looking at; a concurrent change returns BREW_VERSION_STALE.
		const expectedActiveBrewBundleVersionId = this._context?.brewBundle?.id || null;
		await this._pRunCommand({
			fingerprint: `activate:${version.id}:${expectedActiveBrewBundleVersionId ?? "none"}`,
			statusElement: this._actionStatus,
			pendingMessage: `Activating version ${version.version}...`,
			fnMutate: idempotencyKey => this._api.pActivateBrewBundleVersion({
				campaignId: this._campaignId,
				versionId: version.id,
				expectedActiveBrewBundleVersionId,
				idempotencyKey,
			}),
			successMessage: `Version ${version.version} is now the campaign homebrew.`,
		});
	}

	async _pRemove () {
		const activeId = this._context?.brewBundle?.id;
		if (!activeId || this._isBusy) return;
		const isConfirmed = this._fnConfirm("Remove campaign homebrew? Characters already in the campaign keep their data, but new or changed characters can only use official books and site homebrew. Previous versions stay available to activate again.");
		if (!isConfirmed) return;
		await this._pRunCommand({
			fingerprint: `deactivate:${activeId}`,
			statusElement: this._actionStatus,
			pendingMessage: "Removing campaign homebrew...",
			fnMutate: idempotencyKey => this._api.pDeactivateBrewBundle({campaignId: this._campaignId, expectedBrewBundleVersionId: activeId, idempotencyKey}),
			successMessage: "Campaign homebrew removed. Previous versions can be activated again.",
		});
	}

	async _pLoadBrowserCandidates () {
		if (!this._canManage || this._isBusy) return;
		this._setStatus(this._browserStatus, "Reading homebrew saved in this browser...");
		let storedBrews;
		try {
			storedBrews = await this._pLoadBrowserBrews();
		} catch {
			this._setStatus(this._browserStatus, "Homebrew saved in this browser could not be read. Nothing was changed.", {isError: true});
			return;
		}
		if (this._isConcealed) return;
		this._candidates = storedBrews;
		this._selectedIds.clear();
		this._renderCandidates();
		this._setStatus(this._browserStatus);
	}

	_getCandidates () {
		const campaignSources = getCampaignBrewSourceSummary(this._context?.brewBundle?.content).map(source => source.source);
		return getBrowserBrewCandidates({
			storedBrews: this._candidates,
			siteBrewEntries: this._siteBrewEntries,
			availableSources: this._context?.contentCatalog?.sources || [],
			campaignSources,
		});
	}

	_renderCandidates () {
		const candidates = this._getCandidates();
		for (const id of [...this._selectedIds]) {
			if (!candidates.some(candidate => candidate.id === id && ["publishable", "campaign"].includes(candidate.status))) this._selectedIds.delete(id);
		}
		setHidden(this._browserList, false);
		this._browserList?.replaceChildren(...candidates.map(candidate => {
			const row = createElement("li", {className: "hub-content-candidate"});
			row.dataset.brewCandidate = candidate.name;
			const label = createElement("label", {className: "hub-setting hub-content-candidate__label"});
			const checkbox = createElement("input", {attrs: {type: "checkbox", value: candidate.id}});
			checkbox.disabled = !["publishable", "campaign"].includes(candidate.status);
			checkbox.checked = this._selectedIds.has(candidate.id);
			checkbox.addEventListener("change", () => {
				if (checkbox.checked) this._selectedIds.add(candidate.id);
				else this._selectedIds.delete(candidate.id);
				this._renderPreview();
			});
			label.append(checkbox, createElement("span", {text: candidate.name}));
			const sources = candidate.sources.map(getSourceLabel).join(", ");
			row.append(label, createElement("span", {
				className: "hub-data-row__meta",
				text: [_STATUS_LABELS[candidate.status], sources].filter(Boolean).join(" · "),
			}));
			return row;
		}));
		if (!candidates.length) {
			this._browserList?.append(createElement("li", {className: "hub-content-list__item", text: "No homebrew is saved in this browser. Load homebrew on the site's Homebrew page first, or upload a JSON file below."}));
		}
		this._renderPreview();
	}

	_getSelectedCandidates () {
		return this._getCandidates().filter(candidate => this._selectedIds.has(candidate.id));
	}

	_renderPreview () {
		const selected = this._getSelectedCandidates();
		this._browserPreview?.replaceChildren();
		if (selected.length) {
			const {brewDocs, replacedSources} = getBrewPublishDocs({activeDocs: this._context?.brewBundle?.content, candidates: selected});
			const sources = getCampaignBrewSourceSummary(brewDocs);
			this._browserPreview?.append(
				createElement("p", {
					className: "hub-campaign-section__description",
					text: getBrewPublishEffectText({context: this._context, versions: this._versions?.versions, selectedCount: selected.length}),
					attrs: {"data-brew-publish-effect": ""},
				}),
				createElement("p", {
					className: "hub-campaign-section__description",
					text: `The new campaign homebrew version will contain ${sources.length} ${sources.length === 1 ? "source" : "sources"}:`,
				}),
				(() => {
					const list = createElement("ul", {className: "hub-content-list"});
					list.append(...sources.map(source => createElement("li", {className: "hub-content-list__item", text: getSourceLabel(source)})));
					return list;
				})(),
			);
			if (replacedSources.length) {
				this._browserPreview?.append(createElement("p", {
					className: "hub-campaign-section__description",
					text: `Replaces the campaign's current copy of ${getJoinedList(replacedSources)}.`,
				}));
			}
		}
		this._updatePublishState();
	}

	_updatePublishState () {
		if (this._browserPublish) this._browserPublish.disabled = this._isBusy || !this._canManage || !this._selectedIds.size;
	}

	async _pPublishSelected () {
		const selected = this._getSelectedCandidates();
		if (!selected.length || !this._canManage) return;
		// The new version merges the active bundle the DM is looking at, so activation is fenced on exactly that version.
		const expectedActiveBrewBundleVersionId = this._context?.brewBundle?.id || null;
		const {brewDocs} = getBrewPublishDocs({activeDocs: this._context?.brewBundle?.content, candidates: selected});
		const isPublished = await this._pRunCommand({
			fingerprint: `publish:${expectedActiveBrewBundleVersionId ?? "none"}:${selected.map(candidate => candidate.id).sort().join(",")}`,
			statusElement: this._browserStatus,
			pendingMessage: "Validating and publishing...",
			fnMutate: idempotencyKey => pPublishCampaignBrewVersion({
				api: this._api,
				campaignId: this._campaignId,
				brewDocs,
				expectedActiveBrewBundleVersionId,
				idempotencyKey,
			}),
			successMessage: created => `Published as campaign homebrew version ${created.brewBundle.version}. Personal homebrew in this browser is unchanged.`,
		});
		if (isPublished && !this._isConcealed) {
			this._selectedIds.clear();
			this._renderCandidates();
		}
	}
}

export async function pInitCampaignContentPanel (options) {
	const panel = new HubCampaignContentPanel(options);
	await panel.pInit();
	return panel;
}
