import {
	HUB_COMMAND_REPLAY_WINDOW_MS,
	HubApiClient,
	HubApiError,
	isMutationOutcomeUncertain,
	reportUnlessPageTeardown,
} from "../hub/hub-api-client.js";
import {
	getCampaignContentPanelHref,
	getCampaignContentPolicy,
	getCampaignContentViolationMessage,
	getCharacterCampaignContentCompliance,
} from "../hub/hub-content-policy.js";
import {CharacterSheetSharing} from "./charactersheet-sharing.js";
import {CharacterSheetState} from "./charactersheet-state.js";
import {getCampaignSettingsOverlayFromRulesVersion} from "../hub/hub-campaign-rule-evaluator.js";
import {
	getCampaignCharacterSheetUrl,
	getCharacterSheetCampaignReturnTarget,
	getDetachedCloudCharacterSheetUrl,
	getLocalCharacterSheetUrl,
} from "../hub/hub-character-sheet-routes.js";
import {getLocalCharacterBackupInfo} from "../hub/hub-local-character-adapter.js";

const _CAMPAIGN_ROLES = new Set(["dm", "co_dm", "player"]);
const _TERMINAL_CHARACTER_ACCESS_ERROR_CODES = new Set([
	"AUTH_REQUIRED",
	"FORBIDDEN",
	"CAMPAIGN_NOT_FOUND",
	"MEMBERSHIP_NOT_FOUND",
	"CAMPAIGN_ARCHIVED",
]);
const _RULE_LABELS = {
	enableTgtt: "Thelemar rules",
	exhaustionRules: "Exhaustion rules",
	thelemar_carryWeight: "Thelemar carry weight",
	thelemar_encumbranceTiers: "Thelemar encumbrance tiers",
	thelemar_jumping: "Thelemar jumping",
	thelemar_linguisticsBonus: "Thelemar linguistics bonus",
	thelemar_criticalRolls: "Thelemar critical rolls",
};

export function isTerminalCharacterCampaignAccessError (error) {
	return _TERMINAL_CHARACTER_ACCESS_ERROR_CODES.has(error?.code);
}

export function getEligibleCharacterCampaigns (campaigns, {excludeCampaignId = null} = {}) {
	return (campaigns || [])
		.filter(campaign => campaign?.status === "active"
			&& _CAMPAIGN_ROLES.has(campaign.role)
			&& campaign.id !== excludeCampaignId)
		.sort((a, b) => a.name.localeCompare(b.name));
}

export function getCampaignCharacterUrl ({campaignId, characterId}) {
	return getCampaignCharacterSheetUrl({campaignId, characterId});
}

export function getDetachedCloudCharacterUrl ({characterId}) {
	return getDetachedCloudCharacterSheetUrl({characterId});
}

export function getCloudCharacterUrl ({campaignId = null, characterId}) {
	return campaignId
		? getCampaignCharacterUrl({campaignId, characterId})
		: getDetachedCloudCharacterUrl({characterId});
}

export function getCloudCharacterData (character) {
	const out = structuredClone(character);
	delete out.id;
	delete out._savedAt;
	return out;
}

export function getCampaignPreparedCharacterData ({data, context}) {
	const overlay = getCampaignSettingsOverlayFromRulesVersion(context?.rulesVersion);
	if (context?.rulesVersion && !overlay) {
		const error = new Error("Campaign rules are unavailable for this character.");
		error.code = "RULES_VERSION_INVALID";
		throw error;
	}
	const state = new CharacterSheetState();
	state.loadFromJson(structuredClone(data));
	state.setCampaignSettingsOverlay(overlay);
	state.setCarryAuthorityContext({
		rulesVersionId: context?.rulesVersion?.id ?? null,
		brewBundleHash: context?.brewBundle?.contentHash ?? null,
	});
	return getCloudCharacterData(state.toJson());
}

export function getCampaignControlErrorMessage (error, {isManager = false} = {}) {
	const code = error instanceof HubApiError || typeof error?.code === "string"
		? error.code
		: null;
	if (!code) return "Campaigns could not be reached. Your character data is safe; check your connection and try again.";
	const conflictReason = error?.recovery?.conflicts?.find(conflict => conflict?.reason)?.reason;
	switch (code) {
		case "AUTH_REQUIRED": return "Your sign-in has expired. Sign in again to use campaigns.";
		case "CAMPAIGN_NOT_FOUND": return "This campaign is unavailable or you no longer have access.";
		case "CHARACTER_TOO_LARGE": return "This character is too large to copy online. Export it first, then remove unused notes or history and try again.";
		case "CLOUD_DATA_TOO_DEEP":
		case "CHARACTER_DATA_INVALID": return "This character contains data the Campaign Hub cannot safely store. Export a backup and review custom content before trying again.";
		case "FORBIDDEN": return "Your campaign role cannot add or copy this character.";
		case "LEASE_HELD": return "Another device is editing this character. Close it there or wait for its editor to expire before moving.";
		case "CHARACTER_BUSY": return "This character has an outgoing transfer in progress. Resolve or cancel it before moving.";
		case "CHARACTER_CONFLICT": return ["LEASE_HELD", "LEASE_FENCED", "LEASE_EXPIRED"].includes(conflictReason)
			? "Another device is editing this character. Close it there or wait for its editor to expire before moving."
			: "This character changed elsewhere. Resolve the sync conflict before changing campaigns.";
		case "REVISION_CONFLICT": return "This character changed elsewhere. Resolve the sync conflict before changing campaigns.";
		case "RULES_VERSION_STALE":
		case "POLICY_VERSION_STALE":
			return "The campaign's rules changed while this was being sent, so nothing was changed. Reload this page and try again to use the current rules.";
		case "RULES_PROTOCOL_UNSUPPORTED": return "This page is out of date for the campaign's rules. Reload the page and try again.";
		case "CONTENT_POLICY_VIOLATION": return getCampaignContentViolationMessage(error?.details?.report, {isManager})
			|| "The campaign does not allow some of this character's content. Ask the DM which homebrew and sources the campaign uses, or remove or replace the content you added.";
		case "CLONE_RECOVERY_INVALID": return "This copy has recovery data that cannot be replayed safely. The command remains blocked to prevent a duplicate; preserve the source character and clear the saved recovery record only after checking the destination campaign.";
		default: return "The Campaign Hub could not complete that request. Your current character was not changed; try again.";
	}
}

/**
 * Error feedback for a campaign command. A content rejection also links to the destination campaign's Campaign
 * content panel, where its homebrew is listed and (for a DM or co-DM) managed.
 */
export function getCampaignControlErrorFeedback (error, {campaignId = null, role = null} = {}) {
	const feedback = {
		type: "error",
		text: getCampaignControlErrorMessage(error, {isManager: ["dm", "co_dm"].includes(role)}),
	};
	const href = error?.code === "CONTENT_POLICY_VIOLATION" ? getCampaignContentPanelHref(campaignId) : null;
	if (href) feedback.link = {href, label: "Open Campaign content"};
	return feedback;
}

function getRuleLabel (key) {
	return _RULE_LABELS[key] || key
		.replace(/([a-z])([A-Z])/g, "$1 $2")
		.replaceAll("_", " ")
		.replace(/^./, it => it.toUpperCase());
}

export function getCampaignCompatibilityReport ({source, target}) {
	const sourceRules = source?.rulesVersion?.rules || {};
	const targetRules = target?.rulesVersion?.rules || {};
	const ruleChanges = [...new Set([...Object.keys(sourceRules), ...Object.keys(targetRules)])]
		.filter(key => JSON.stringify(sourceRules[key] ?? null) !== JSON.stringify(targetRules[key] ?? null))
		.map(key => getRuleLabel(key))
		.sort((a, b) => a.localeCompare(b));
	const sourceBrew = source?.brewBundle || null;
	const targetBrew = target?.brewBundle || null;
	const isBrewSame = (sourceBrew?.contentHash || null) === (targetBrew?.contentHash || null);
	return {
		ruleChanges,
		isRulesSame: !ruleChanges.length,
		isBrewSame,
		sourceBrew: sourceBrew
			? `Version ${sourceBrew.version} (${sourceBrew.documentCount} documents)`
			: "No campaign homebrew",
		targetBrew: targetBrew
			? `Version ${targetBrew.version} (${targetBrew.documentCount} documents)`
			: "No campaign homebrew",
	};
}

function createElement (tagName, {className = "", text = "", attrs = {}} = {}) {
	const element = document.createElement(tagName);
	if (className) element.className = className;
	if (text) element.textContent = text;
	Object.entries(attrs).forEach(([name, value]) => element.setAttribute(name, value));
	return element;
}

export class CharacterSheetCampaign {
	constructor ({page, api = new HubApiClient(), root = null, fnNavigate = null, pendingCommandStorage = globalThis.sessionStorage || null}) {
		this._page = page;
		this._api = api;
		this._root = root || document.getElementById("charsheet-campaign");
		this._fnNavigate = fnNavigate || (href => window.location.assign(href));
		this._session = null;
		this._campaigns = [];
		this._currentCharacter = null;
		this._currentCampaign = null;
		this._isLoading = true;
		this._isExpanded = false;
		this._isBusy = false;
		this._isMovePreviewLoading = false;
		this._selectedCampaignId = null;
		this._movePreview = null;
		this._feedback = null;
		this._pendingCommand = null;
		this._pendingCommandStorage = pendingCommandStorage;
		this._fnNow = () => Date.now();
		this._commandReplayWindowMs = HUB_COMMAND_REPLAY_WINDOW_MS;
		this._sharing = null;
		this._isInitialized = false;
		this._refreshGeneration = 0;
		this._campaignReturnTarget = getCharacterSheetCampaignReturnTarget({
			href: globalThis.location?.href || "",
		});
		this._campaignReturnCharacter = null;
		this._campaignReturnCampaign = null;
		this._campaignReturnStatus = this._campaignReturnTarget ? "pending" : null;
	}

	async pInit () {
		if (!this._root) return;
		this._isInitialized = true;
		window.addEventListener?.("online", () => this.render());
		window.addEventListener?.("offline", () => this.render());
		this.render();
		await this._pRefresh();
	}

	resetCharacterScope () {
		const isLoadInterrupted = this._isLoading && this._isInitialized;
		this._resetCharacterScopeState();
		// The reset retires an in-flight load; restart it for the new scope rather than stay on "Checking…".
		if (isLoadInterrupted) {
			this._pRefresh().catch(error => reportUnlessPageTeardown(error, () => {
				// eslint-disable-next-line no-console
				console.error("Failed to load campaign control:", error);
			}));
		}
	}

	_resetCharacterScopeState () {
		this._refreshGeneration++;
		this._currentCharacter = null;
		this._currentCampaign = null;
		this._sharing = null;
		this._campaignReturnCharacter = null;
		this._campaignReturnCampaign = null;
		this._campaignReturnStatus = this._campaignReturnTarget ? "pending" : null;
		this._selectedCampaignId = null;
		this._movePreview = null;
		this._feedback = null;
		this.render();
	}

	async pRefreshCurrentCharacter () {
		this._resetCharacterScopeState();
		if (!this._isInitialized) return;
		await this._pRefresh();
	}

	async _pRefresh () {
		const generation = ++this._refreshGeneration;
		const characterId = this._page._currentCharacterId || null;
		const isCurrent = () => (
			generation === this._refreshGeneration
			&& characterId === (this._page._currentCharacterId || null)
		);
		this._isLoading = true;
		this._feedback = null;
		this._currentCharacter = null;
		this._currentCampaign = null;
		this._sharing = null;
		this.render();
		try {
			const session = await this._api.pGetSession();
			if (!session.signedIn && this._page._isHubCharacter && characterId) {
				throw new HubApiError({code: "AUTH_REQUIRED", status: 401});
			}
			const campaigns = session.signedIn
				? await this._api.pListCampaigns()
				: [];
			// A never-saved new character has no server record yet.
			const currentCharacter = session.signedIn && this._page._isHubCharacter && characterId && !this._page._isCurrentCharacterNew
				? await this._api.pGetCharacter({characterId})
				: null;
			const currentCampaignId = currentCharacter?.campaignId || null;
			const currentCampaign = session.signedIn && currentCampaignId
				? campaigns.find(campaign => campaign.id === currentCampaignId)
					|| await this._api.pGetCampaign({campaignId: currentCampaignId})
				: null;
			let campaignReturnCharacter = null;
			let campaignReturnCampaign = null;
			let campaignReturnStatus = this._campaignReturnTarget ? "unavailable" : null;
			if (session.signedIn && !this._page._isHubCharacter && this._campaignReturnTarget) {
				campaignReturnCampaign = campaigns.find(campaign => campaign.id === this._campaignReturnTarget.campaignId) || null;
				if (campaignReturnCampaign) {
					try {
						const candidate = await this._api.pGetCharacter({
							characterId: this._campaignReturnTarget.characterId,
						});
						if (candidate?.campaignId === campaignReturnCampaign.id) {
							campaignReturnCharacter = candidate;
							campaignReturnStatus = "ready";
						}
					} catch {
						campaignReturnCampaign = null;
					}
				}
			}
			if (!isCurrent()) return;
			this._session = session;
			this._campaigns = campaigns;
			this._currentCharacter = currentCharacter;
			this._currentCampaign = currentCampaign;
			this._campaignReturnCharacter = campaignReturnCharacter;
			this._campaignReturnCampaign = campaignReturnCampaign;
			this._campaignReturnStatus = campaignReturnStatus;
		} catch (error) {
			if (!isCurrent()) return;
			this._session = null;
			this._campaigns = [];
			this._currentCharacter = null;
			this._currentCampaign = null;
			this._feedback = {type: "error", text: getCampaignControlErrorMessage(error)};
			if (isTerminalCharacterCampaignAccessError(error)) throw error;
		} finally {
			if (isCurrent()) {
				this._isLoading = false;
				this.render();
			}
		}
		if (!isCurrent()) return;
		await this.pRefreshSharing({characterId, generation});
	}

	render () {
		if (!this._root) return;
		const restoreSharingFocus = this._sharing?.getFocusRestorer();
		this._root.replaceChildren();
		this._root.classList.toggle("charsheet__campaign--expanded", this._isExpanded);
		this._root.classList.toggle("charsheet__campaign--busy", this._isBusy);

		const isCloud = !!this._page._isHubCharacter;
		const status = createElement("div", {className: "charsheet__campaign-status"});
		const icon = createElement("span", {
			className: "charsheet__campaign-icon",
			text: isCloud ? "☁" : "⌂",
			attrs: {"aria-hidden": "true"},
		});
		const copy = createElement("div", {className: "charsheet__campaign-copy"});
		const title = createElement("span", {
			className: "charsheet__campaign-title",
			text: this._getTitle({isCloud}),
		});
		const authority = createElement("span", {
			className: `charsheet__campaign-authority charsheet__campaign-authority--${isCloud ? "campaign" : "local"}`,
			text: isCloud ? "Campaign authority" : "Local authority",
		});
		const detail = createElement("span", {
			className: "charsheet__campaign-detail",
			text: this._getDetail({isCloud}),
		});
		copy.append(title, authority, detail);
		status.append(icon, copy);

		const actions = createElement("div", {className: "charsheet__campaign-actions"});
		this._renderActions({actions, isCloud});
		this._root.append(status, actions);

		if (this._feedback) {
			const feedback = createElement("div", {
				className: `charsheet__campaign-feedback charsheet__campaign-feedback--${this._feedback.type}`,
				text: this._feedback.text,
				attrs: {role: this._feedback.type === "error" ? "alert" : "status"},
			});
			if (this._feedback.link) {
				feedback.append(" ", createElement("a", {
					className: "charsheet__campaign-feedback-link",
					text: this._feedback.link.label,
					attrs: {href: this._feedback.link.href},
				}));
			}
			this._root.append(feedback);
		}
		if (this._campaignReturnStatus === "unavailable") {
			this._root.append(createElement("div", {
				className: "charsheet__campaign-feedback charsheet__campaign-feedback--warning",
				text: "The previous campaign character is no longer available here. Open Campaign Hub to choose an authorized character.",
				attrs: {role: "status"},
			}));
		}
		const localBackupNotice = isCloud ? null : this._getLocalBackupNotice();
		if (localBackupNotice) {
			this._root.append(createElement("div", {
				className: "charsheet__campaign-feedback charsheet__campaign-feedback--warning",
				text: localBackupNotice,
				attrs: {role: "status"},
			}));
		}
		this._renderContentPolicyWarnings();

		if (this._isExpanded) this._root.append(this._getExpandedPanel({isCloud}));
		// Sharing is only meaningful for a cloud character attached to a campaign: there
		// are no other players to share with otherwise.
		if (isCloud && this._currentCharacter?.campaignId && this._sharing) {
			this._root.append(this._sharing.render({fnRerender: () => this.render()}));
			restoreSharingFocus?.();
		}
	}

	/** A "Create character in this campaign" backup is a labelled one-time snapshot; say so whenever it is open. */
	_getLocalBackupNotice () {
		if (this._page._isHubCharacter || !this._page._currentCharacterId) return null;
		const backup = getLocalCharacterBackupInfo(this._page._state?.toJson?.());
		if (!backup) return null;
		return `This is a one-time local backup of the character created in ${backup.campaignName || "a campaign"}. It is not synced: changes here never reach the campaign character.`;
	}

	_renderContentPolicyWarnings () {
		if (!this._page._hubContext || !this._page._currentCharacterId) return;
		const contentPolicy = getCampaignContentPolicy(this._page._hubContext.rulesVersion?.contentPolicy);
		const report = getCharacterCampaignContentCompliance({
			contentPolicy,
			character: this._page._state.toJson(),
			availableSources: this._page._hubContext?.contentCatalog?.sources,
			availableSpecies: this._page._hubContext?.contentCatalog?.species,
			sourceEditions: this._page._hubContext?.contentCatalog?.sourceEditions,
			rulesVersionId: this._page._hubContext.rulesVersion?.id ?? null,
			limit: 6,
		});
		if (!report.total) return;
		const warning = createElement("section", {
			className: "charsheet__campaign-policy-warning",
			attrs: {role: "status", "aria-live": "polite"},
		});
		warning.append(createElement("strong", {
			text: `${report.total} grandfathered content ${report.total === 1 ? "warning" : "warnings"}`,
		}));
		const list = createElement("ul");
		for (const finding of report.findings) {
			list.append(createElement("li", {
				text: `${finding.entity.uid || "Unknown content"} is outside the active ${finding.ruleId}. You can keep, use, or remove it, but cannot add it again.`,
			}));
		}
		if (report.isTruncated) list.append(createElement("li", {text: "Additional warnings are hidden; export the character before replacing legacy content."}));
		warning.append(list);
		this._root.append(warning);
	}

	/** Load the owner's sharing policy once the character's campaign context is known. */
	async pRefreshSharing ({
		characterId = this._page._currentCharacterId,
		generation = this._refreshGeneration,
	} = {}) {
		if (
			!this._page._isHubCharacter
			|| !this._currentCharacter?.campaignId
			|| this._page.isCurrentCharacterReadOnly?.()
		) {
			this._sharing = null;
			return;
		}
		const sharing = new CharacterSheetSharing({
			api: this._api,
			fnGetCharacterId: () => characterId,
			fnGetErrorMessage: getCampaignControlErrorMessage,
		});
		await sharing.pLoad();
		if (generation !== this._refreshGeneration || characterId !== this._page._currentCharacterId) return;
		this._sharing = sharing;
		this.render();
	}

	_getTitle ({isCloud}) {
		if (this._isLoading) return "Campaign connection";
		if (isCloud) return this._currentCampaign?.name || "Cloud character";
		return "Local character";
	}

	_getDetail ({isCloud}) {
		if (this._isLoading) return "Checking availability…";
		if (isCloud) {
			if (this._page.isCurrentCharacterReadOnly?.()) return "Read-only DM view · use campaign actions to make authorized changes";
			if (typeof navigator !== "undefined" && !navigator.onLine) return "Offline view · changes will retry when the connection returns";
			if (this._page._characterRepository?.hasPendingWrites?.()) return "Sync needs attention · export before leaving if retry keeps failing";
			if (!this._currentCharacter?.campaignId) return "Online · not attached to a campaign";
			if (!this._currentCampaign) return "Campaign access needs attention";
			return this._page._currentCharacterId
				? "Online · changes sync to this campaign"
				: "Choose a campaign character to begin";
		}
		if (!this._session?.signedIn) return "Saved only on this device";
		if (!this._page._currentCharacterId) return "Create or choose a character before adding it online";
		return "Saved on this device · your original stays local";
	}

	_renderActions ({actions, isCloud}) {
		if (this._isLoading) {
			const loading = createElement("span", {className: "charsheet__campaign-loading", text: "Checking…"});
			loading.setAttribute("aria-live", "polite");
			actions.append(loading);
			return;
		}

		if (this._feedback?.type === "error" && !this._session) {
			const retry = createElement("button", {
				className: "charsheet__campaign-button",
				text: "Retry",
				attrs: {type: "button"},
			});
			retry.addEventListener("click", () => this._pRefresh());
			actions.append(retry);
			return;
		}

		if (!this._session?.signedIn) {
			const returnTo = `${window.location.pathname}${window.location.search}${window.location.hash}`;
			actions.append(createElement("a", {
				className: "charsheet__campaign-button charsheet__campaign-button--primary",
				text: "Sign in for campaigns",
				attrs: {href: `/auth/github/start?returnTo=${encodeURIComponent(returnTo)}`},
			}));
			return;
		}

		if (isCloud) {
			if (this._currentCampaign) {
				actions.append(createElement("a", {
					className: "charsheet__campaign-button",
					text: "Return to campaign",
					attrs: {href: `campaign.html?id=${encodeURIComponent(this._currentCampaign.id)}`},
				}));
			}
			if (this._currentCharacter?.campaignId && this._page._currentCharacterId) {
				const local = createElement("a", {
					className: "charsheet__campaign-button",
					text: "Open Local mode",
					attrs: {
						href: getLocalCharacterSheetUrl({
							returnCampaignId: this._currentCharacter.campaignId,
							returnCharacterId: this._page._currentCharacterId,
						}),
						"data-charsheet-authority-navigation": "true",
					},
				});
				actions.append(local);
			}
			if (this._page.isCurrentCharacterReadOnly?.()) {
				if (!this._currentCampaign) {
					actions.append(createElement("a", {
						className: "charsheet__campaign-button",
						text: "Open Campaign Hub",
						attrs: {href: "hub.html"},
					}));
				}
				return;
			}
			const sourceCampaignId = this._currentCharacter?.campaignId || null;
			const destinations = getEligibleCharacterCampaigns(this._campaigns, {excludeCampaignId: sourceCampaignId});
			if (this._page._currentCharacterId && destinations.length) {
				actions.append(this._getToggleButton(sourceCampaignId ? "Campaign options" : "Add to campaign"));
			} else if (!sourceCampaignId) {
				actions.append(createElement("a", {
					className: "charsheet__campaign-button",
					text: "Open Campaign Hub",
					attrs: {href: "hub.html"},
				}));
			}
			return;
		}

		const destinations = getEligibleCharacterCampaigns(this._campaigns);
		if (!destinations.length) {
			actions.append(createElement("a", {
				className: "charsheet__campaign-button",
				text: "Open Campaign Hub",
				attrs: {href: "hub.html"},
			}));
			return;
		}

		if (this._campaignReturnCharacter && this._campaignReturnCampaign) {
			const isReadOnly = this._session?.account?.id
				&& this._campaignReturnCharacter.ownerAccountId
				&& this._session.account.id !== this._campaignReturnCharacter.ownerAccountId;
			actions.append(createElement("a", {
				className: "charsheet__campaign-button charsheet__campaign-button--primary",
				text: isReadOnly ? "Return to read-only campaign character" : "Return to campaign character",
				attrs: {
					href: getCampaignCharacterSheetUrl({
						campaignId: this._campaignReturnCampaign.id,
						characterId: this._campaignReturnCharacter.id,
					}),
					"data-charsheet-authority-navigation": "true",
				},
			}));
		}

		const toggle = this._getToggleButton(
			this._page._currentCharacterId ? "Add to campaign" : "Campaign characters",
		);
		toggle.disabled = this._isBusy;
		actions.append(toggle);
	}

	_getToggleButton (label) {
		const button = createElement("button", {
			className: "charsheet__campaign-button charsheet__campaign-button--primary",
			text: this._isExpanded ? "Close" : label,
			attrs: {
				type: "button",
				"aria-expanded": `${this._isExpanded}`,
				"aria-controls": "charsheet-campaign-panel",
			},
		});
		button.addEventListener("click", () => {
			this._isExpanded = !this._isExpanded;
			this._feedback = null;
			this._movePreview = null;
			this.render();
			if (this._isExpanded) this._root.querySelector("select")?.focus();
			else this._root.querySelector("[aria-controls=\"charsheet-campaign-panel\"]")?.focus();
		});
		return button;
	}

	_getExpandedPanel ({isCloud}) {
		const sourceCampaignId = this._currentCharacter?.campaignId || null;
		const isAttached = isCloud && !!sourceCampaignId;
		const panel = createElement("div", {
			className: "charsheet__campaign-panel",
			attrs: {id: "charsheet-campaign-panel"},
		});
		const heading = createElement("h2", {
			className: "charsheet__campaign-panel-heading",
			text: isAttached
				? "Copy or move this character"
				: isCloud ? "Add this cloud character" : "Campaign characters and cloud copy",
		});
		const explanation = createElement("p", {
			className: "charsheet__campaign-explanation",
			text: isAttached
				? "A separate character will be created in the destination campaign. This character remains here and the two copies will not share later changes."
				: isCloud
					? "The same online character will join the selected campaign. No local or cloud copy will be deleted."
					: this._page._currentCharacterId
						? "Open the selected campaign's character roster, or create a separate online copy. Your local original stays on this device and will not be changed or removed."
						: "Open the selected campaign's character roster. Choose or create a local character first if you also want to make a separate cloud copy.",
		});
		const field = createElement("label", {className: "charsheet__campaign-field"});
		field.append(createElement("span", {text: "Destination campaign"}));
		const select = createElement("select", {
			className: "charsheet__campaign-select",
			attrs: {name: "campaign"},
		});
		const destinations = getEligibleCharacterCampaigns(this._campaigns, {
			excludeCampaignId: sourceCampaignId,
		});
		destinations.forEach(campaign => {
			const option = createElement("option", {text: campaign.name});
			option.value = campaign.id;
			select.append(option);
		});
		if (destinations.some(campaign => campaign.id === this._selectedCampaignId)) select.value = this._selectedCampaignId;
		else this._selectedCampaignId = select.value || null;
		select.addEventListener("change", () => {
			this._selectedCampaignId = select.value;
			this._movePreview = null;
			this._feedback = null;
			this.render();
			this._root.querySelector("select")?.focus();
		});
		field.append(select);

		const openCampaignCharacters = createElement("a", {
			className: "charsheet__campaign-submit",
			text: "Open campaign characters",
			attrs: {
				href: select.value ? getCampaignCharacterSheetUrl({campaignId: select.value}) : "hub.html",
				"data-charsheet-authority-navigation": "true",
			},
		});
		select.addEventListener("change", () => {
			openCampaignCharacters.href = select.value
				? getCampaignCharacterSheetUrl({campaignId: select.value})
				: "hub.html";
		});
		panel.append(heading, explanation, field, openCampaignCharacters);
		if (isCloud || this._page._currentCharacterId) {
			const submit = createElement("button", {
				className: "charsheet__campaign-submit",
				text: this._isBusy
					? (isCloud && !isAttached ? "Adding character…" : "Creating copy…")
					: (isCloud && !isAttached ? "Add character" : "Create cloud copy"),
				attrs: {type: "button"},
			});
			submit.disabled = this._isBusy || !destinations.length;
			submit.addEventListener("click", () => {
				if (!isCloud) return this._pCopyLocalCharacter({campaignId: select.value});
				if (!isAttached) return this._pMoveCloudCharacter({campaignId: select.value, isDetached: true});
				return this._pCloneCloudCharacter({campaignId: select.value});
			});
			panel.append(submit);
		}
		if (isAttached) this._renderMoveControls({panel, sourceCampaignId, campaignId: select.value});
		return panel;
	}

	_renderMoveControls ({panel, sourceCampaignId, campaignId}) {
		const divider = createElement("div", {className: "charsheet__campaign-divider", text: "or"});
		panel.append(divider);
		if (this._isMovePreviewLoading) {
			panel.append(createElement("div", {className: "charsheet__campaign-loading", text: "Comparing campaign rules and homebrew…"}));
			return;
		}
		const isCurrentMovePreview = this._movePreview
			&& this._movePreview.characterId === this._page._currentCharacterId
			&& this._movePreview.characterLoadGeneration === this._page._characterLoadGeneration
			&& this._movePreview.sourceCampaignId === sourceCampaignId
			&& this._movePreview.campaignId === campaignId;
		if (!isCurrentMovePreview) {
			const review = createElement("button", {
				className: "charsheet__campaign-button",
				text: "Review move instead",
				attrs: {type: "button"},
			});
			review.disabled = this._isBusy;
			review.addEventListener("click", () => this._pPrepareMove({sourceCampaignId, campaignId}));
			panel.append(review);
			return;
		}

		const report = this._movePreview.report;
		const sourceName = this._currentCampaign?.name || "the current campaign";
		const targetName = this._campaigns.find(campaign => campaign.id === campaignId)?.name || "the destination campaign";
		const summary = createElement("div", {className: "charsheet__campaign-move"});
		summary.append(createElement("div", {
			className: "charsheet__campaign-panel-heading",
			text: "Move compatibility",
		}));
		const list = createElement("ul", {className: "charsheet__campaign-compatibility"});
		const rules = createElement("li", {
			text: report.isRulesSame
				? "Campaign rules match."
				: `Different rule settings: ${report.ruleChanges.join(", ")}.`,
		});
		const brew = createElement("li", {
			text: report.isBrewSame
				? "Campaign homebrew matches."
				: `Homebrew changes from ${report.sourceBrew} to ${report.targetBrew}.`,
		});
		list.append(rules, brew);
		const warning = createElement("p", {
			className: "charsheet__campaign-warning",
			text: `Moving removes this character from ${sourceName} and attaches it to ${targetName}. Pending incoming actions are cancelled, and later changes belong only to ${targetName}.`,
		});
		const confirm = createElement("label", {className: "charsheet__campaign-confirm"});
		const checkbox = createElement("input", {attrs: {type: "checkbox", name: "confirmCampaignMove"}});
		confirm.append(checkbox, createElement("span", {text: "I understand that this moves the character instead of creating a copy."}));
		const move = createElement("button", {
			className: "charsheet__campaign-submit charsheet__campaign-submit--danger",
			text: this._isBusy ? "Moving character…" : "Move character",
			attrs: {type: "button"},
		});
		move.disabled = true;
		checkbox.addEventListener("change", () => move.disabled = !checkbox.checked || this._isBusy);
		move.addEventListener("click", () => this._pMoveCloudCharacter({campaignId, isDetached: false}));
		summary.append(list, warning, confirm, move);
		panel.append(summary);
	}

	async _pPrepareMove ({sourceCampaignId, campaignId}) {
		if (!sourceCampaignId || !campaignId || this._isMovePreviewLoading || this._isBusy) return;
		const characterId = this._page._currentCharacterId;
		const characterLoadGeneration = this._page._characterLoadGeneration;
		const isCurrentCharacter = () => (
			this._page._currentCharacterId === characterId
			&& this._page._characterLoadGeneration === characterLoadGeneration
		);
		this._isMovePreviewLoading = true;
		this._feedback = null;
		this.render();
		try {
			const [source, target] = await Promise.all([
				this._api.pGetCampaignCompatibility({campaignId: sourceCampaignId}),
				this._api.pGetCampaignCompatibility({campaignId}),
			]);
			if (!isCurrentCharacter()) return;
			this._movePreview = {
				characterId,
				characterLoadGeneration,
				sourceCampaignId,
				campaignId,
				report: getCampaignCompatibilityReport({source, target}),
				rulesVersionId: target.rulesVersion?.id || null,
			};
		} catch (error) {
			if (!isCurrentCharacter()) return;
			this._feedback = {type: "error", text: getCampaignControlErrorMessage(error)};
		} finally {
			this._isMovePreviewLoading = false;
			this.render();
		}
	}

	async _pCopyLocalCharacter ({campaignId}) {
		const characterId = this._page._currentCharacterId;
		const characterLoadGeneration = this._page._characterLoadGeneration;
		const accessMode = this._page._currentCharacterAccess;
		const isCurrentCharacter = () => (
			this._page._currentCharacterId === characterId
			&& this._page._characterLoadGeneration === characterLoadGeneration
			&& this._page._currentCharacterAccess === accessMode
		);
		if (!characterId || !campaignId || this._isBusy) return;
		const sourceData = this._page._state.toJson();
		const command = this._getPendingCommand({kind: "copy-local", characterId, campaignId});
		this._isBusy = true;
		this._feedback = null;
		this.render();
		try {
			if (!await this._page._saveCurrentCharacter()) throw new Error("LOCAL_SAVE_FAILED");
			if (!isCurrentCharacter()) return;
			const context = await this._api.pGetCampaignContext({campaignId});
			if (!isCurrentCharacter()) return;
			const result = await this._api.pCreateCharacter({
				clientImportId: characterId,
				campaignId,
				data: getCampaignPreparedCharacterData({
					data: sourceData,
					context,
				}),
				rulesVersionId: context.rulesVersion?.id || null,
				idempotencyKey: command.idempotencyKey,
			});
			if (!isCurrentCharacter()) return;
			this._feedback = {type: "success", text: "Cloud copy created. Your local original is unchanged."};
			this.render();
			this._fnNavigate(getCampaignCharacterUrl({campaignId, characterId: result.character.id}));
		} catch (error) {
			if (!isCurrentCharacter()) return;
			this._feedback = error?.message === "LOCAL_SAVE_FAILED"
				? {type: "error", text: "The local character could not be saved, so no cloud copy was created. Try saving again first."}
				: this._getCampaignErrorFeedback({error, campaignId});
		} finally {
			this._isBusy = false;
			this.render();
		}
	}

	async _pCloneCloudCharacter ({campaignId}) {
		const characterId = this._page._currentCharacterId;
		const characterLoadGeneration = this._page._characterLoadGeneration;
		const accessMode = this._page._currentCharacterAccess;
		const isCurrentCharacter = () => (
			this._page._currentCharacterId === characterId
			&& this._page._characterLoadGeneration === characterLoadGeneration
			&& this._page._currentCharacterAccess === accessMode
		);
		if (!characterId || !campaignId || this._isBusy) return;
		let command;
		try {
			command = this._getCloneCommand({characterId, campaignId});
		} catch (error) {
			this._feedback = {type: "error", text: getCampaignControlErrorMessage(error)};
			this.render();
			return;
		}
		if (command.committedCharacterId) {
			this._feedback = {type: "success", text: "Cloud copy created. This campaign character is unchanged."};
			this.render();
			this._fnNavigate(getCampaignCharacterUrl({campaignId, characterId: command.committedCharacterId}));
			this._clearCloneCommand({characterId, campaignId});
			return;
		}
		this._isBusy = true;
		this._feedback = null;
		this.render();
		let isCloneRequestSubmitted = false;
		try {
			let request = this._getCloneCommandRequest({command, characterId, campaignId});
			if (request && this._getNow() >= command.replayUntil) {
				const characters = await this._api.pListCharacters({campaignId});
				if (!isCurrentCharacter()) return;
				const baselineCloneIds = new Set(command.baselineCloneIds);
				const candidates = characters.filter(character =>
					character?.clonedFromCharacterId === characterId
					&& !baselineCloneIds.has(character.id));
				if (candidates.length === 1) {
					this._markCloneCommandCommitted({characterId, campaignId, character: candidates[0]});
					this._feedback = {type: "success", text: "The previously submitted cloud copy was found."};
					this.render();
					this._fnNavigate(getCampaignCharacterUrl({campaignId, characterId: candidates[0].id}));
					this._clearCloneCommand({characterId, campaignId});
					return;
				}
				if (!candidates.length) {
					this._clearCloneCommand({characterId, campaignId});
					this._feedback = {
						type: "warning",
						text: "No committed copy was found after the safe retry window. Review the destination, then choose copy again to start a new command.",
					};
					return;
				}
				this._feedback = {
					type: "error",
					text: "Multiple matching copies were found after the safe retry window. The copy remains locked to prevent another duplicate.",
				};
				return;
			}
			if (!await this._page._saveCurrentCharacter({isInteractiveConflict: false})) throw new Error("CLOUD_SAVE_FAILED");
			if (!isCurrentCharacter()) return;
			if (!request) {
				const target = await this._api.pGetCampaignCompatibility({campaignId});
				if (!isCurrentCharacter()) return;
				const destinationCharacters = await this._api.pListCharacters({campaignId});
				if (!isCurrentCharacter()) return;
				request = this._stageCloneCommandRequest({
					command,
					characterId,
					campaignId,
					rulesVersionId: target.rulesVersion?.id || null,
					baselineCloneIds: destinationCharacters
						.filter(character => character?.clonedFromCharacterId === characterId)
						.map(character => character.id)
						.sort(),
				});
			}
			isCloneRequestSubmitted = true;
			const result = await this._api.pCloneCharacter(request);
			this._markCloneCommandCommitted({characterId, campaignId, character: result.character});
			if (!isCurrentCharacter()) return;
			this._feedback = {type: "success", text: "Cloud copy created. This campaign character is unchanged."};
			this.render();
			this._fnNavigate(getCampaignCharacterUrl({campaignId, characterId: result.character.id}));
			this._clearCloneCommand({characterId, campaignId});
		} catch (error) {
			if (
				isCloneRequestSubmitted
				&& error?.code !== "IDEMPOTENCY_KEY_REUSED"
				&& !isMutationOutcomeUncertain(error)
			) this._clearCloneCommand({characterId, campaignId});
			if (!isCurrentCharacter()) return;
			this._feedback = error?.message === "CLOUD_SAVE_FAILED"
				? {type: "error", text: "This character could not finish syncing, so no copy was created. Resolve the save error and try again."}
				: this._getCampaignErrorFeedback({error, campaignId});
		} finally {
			this._isBusy = false;
			this.render();
		}
	}

	_getCloneCommandStorageKey () {
		const accountId = this._session?.account?.id;
		if (!accountId) return null;
		return `charsheet-campaign-clone-commands:${accountId}`;
	}

	_getCloneCommandKey ({characterId, campaignId}) {
		return JSON.stringify(["clone-cloud", characterId, campaignId]);
	}

	_getCloneCommandRegistry () {
		const storageKey = this._getCloneCommandStorageKey();
		if (!storageKey || !this._pendingCommandStorage) return null;
		try {
			const raw = this._pendingCommandStorage.getItem(storageKey);
			if (!raw) return {};
			const parsed = JSON.parse(raw);
			if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
			return parsed;
		} catch {
			throw new HubApiError({code: "CLONE_RECOVERY_INVALID", status: 0});
		}
	}

	_persistCloneCommandRegistry (registry) {
		const storageKey = this._getCloneCommandStorageKey();
		if (!storageKey || !this._pendingCommandStorage) return;
		this._pendingCommandStorage.setItem(storageKey, JSON.stringify(registry));
	}

	_getCloneCommand ({characterId, campaignId}) {
		const registry = this._getCloneCommandRegistry();
		if (!registry) throw new HubApiError({code: "CLONE_RECOVERY_INVALID", status: 0});
		const key = this._getCloneCommandKey({characterId, campaignId});
		if (!registry[key]) {
			registry[key] = {
				kind: "clone-cloud",
				characterId,
				campaignId,
				idempotencyKey: crypto.randomUUID(),
			};
			this._persistCloneCommandRegistry(registry);
		}
		return registry[key];
	}

	_getCloneCommandRequest ({command, characterId, campaignId}) {
		if (command.request == null) return null;
		const request = command.request;
		const isValid = request
			&& typeof request === "object"
			&& !Array.isArray(request)
			&& request.characterId === characterId
			&& request.campaignId === campaignId
			&& request.idempotencyKey === command.idempotencyKey
			&& (request.rulesVersionId === null || typeof request.rulesVersionId === "string");
		const isRecoveryValid = Number.isSafeInteger(command.replayUntil)
			&& command.replayUntil > 0
			&& Array.isArray(command.baselineCloneIds)
			&& command.baselineCloneIds.every(id => typeof id === "string" && id)
			&& new Set(command.baselineCloneIds).size === command.baselineCloneIds.length;
		if (!isValid || !isRecoveryValid) throw new HubApiError({code: "CLONE_RECOVERY_INVALID", status: 0});
		return {
			characterId,
			campaignId,
			rulesVersionId: request.rulesVersionId,
			idempotencyKey: command.idempotencyKey,
		};
	}

	_stageCloneCommandRequest ({command, characterId, campaignId, rulesVersionId, baselineCloneIds}) {
		const request = {
			characterId,
			campaignId,
			rulesVersionId,
			idempotencyKey: command.idempotencyKey,
		};
		command.request = request;
		command.replayUntil = this._getNow() + (this._commandReplayWindowMs ?? HUB_COMMAND_REPLAY_WINDOW_MS);
		command.baselineCloneIds = [...baselineCloneIds];
		const registry = this._getCloneCommandRegistry();
		if (!registry) return request;
		const key = this._getCloneCommandKey({characterId, campaignId});
		const storedCommand = registry[key];
		if (!storedCommand || storedCommand.idempotencyKey !== command.idempotencyKey) {
			throw new Error("Saved cloud-copy recovery data is invalid.");
		}
		registry[key] = {
			...storedCommand,
			request,
			replayUntil: command.replayUntil,
			baselineCloneIds: command.baselineCloneIds,
		};
		this._persistCloneCommandRegistry(registry);
		return request;
	}

	_getNow () {
		return this._fnNow?.() ?? Date.now();
	}

	_markCloneCommandCommitted ({characterId, campaignId, character}) {
		const registry = this._getCloneCommandRegistry();
		if (!registry) return;
		const key = this._getCloneCommandKey({characterId, campaignId});
		const command = registry[key];
		if (!command || !character?.id) throw new Error("The committed cloud copy could not be reconciled.");
		registry[key] = {
			...command,
			committedCharacterId: character.id,
		};
		this._persistCloneCommandRegistry(registry);
	}

	_clearCloneCommand ({characterId, campaignId}) {
		const registry = this._getCloneCommandRegistry();
		if (!registry) {
			if (
				this._pendingCommand?.kind === "clone-cloud"
				&& this._pendingCommand.characterId === characterId
				&& this._pendingCommand.campaignId === campaignId
			) this._pendingCommand = null;
			return;
		}
		delete registry[this._getCloneCommandKey({characterId, campaignId})];
		this._persistCloneCommandRegistry(registry);
	}

	async _pMoveCloudCharacter ({campaignId, isDetached}) {
		const characterId = this._page._currentCharacterId;
		const characterLoadGeneration = this._page._characterLoadGeneration;
		const sourceCampaignId = this._currentCharacter?.campaignId || null;
		const isCurrentCharacter = () => (
			this._page._currentCharacterId === characterId
			&& this._page._characterLoadGeneration === characterLoadGeneration
		);
		if (!characterId || !campaignId || this._isBusy) return;
		const isCurrentMovePreview = this._movePreview
			&& this._movePreview.characterId === characterId
			&& this._movePreview.characterLoadGeneration === characterLoadGeneration
			&& this._movePreview.sourceCampaignId === sourceCampaignId
			&& this._movePreview.campaignId === campaignId;
		if (!isDetached && (!sourceCampaignId || !isCurrentMovePreview)) return;
		this._isBusy = true;
		this._feedback = null;
		this.render();
		let isRealtimeDetached = false;
		try {
			if (!await this._page._saveCurrentCharacter({isInteractiveConflict: false})) throw new Error("CLOUD_SAVE_FAILED");
			if (!isCurrentCharacter()) return;
			const command = this._getPendingCommand({kind: isDetached ? "attach-cloud" : "move-cloud", characterId, campaignId});
			const targetRulesVersionId = isDetached
				? (await this._api.pGetCampaignCompatibility({campaignId})).rulesVersion?.id || null
				: this._movePreview?.rulesVersionId || null;
			if (!isCurrentCharacter()) return;
			await this._page._characterRepository.pReleaseLease?.({characterId});
			if (!isCurrentCharacter()) return;
			this._page._detachHubRealtime?.();
			isRealtimeDetached = true;
			const result = await this._api.pMoveCharacter({
				characterId,
				campaignId,
				rulesVersionId: targetRulesVersionId,
				idempotencyKey: command.idempotencyKey,
			});
			if (!isCurrentCharacter()) return;
			this._feedback = {
				type: "success",
				text: isDetached
					? "Character added to the campaign. No copy was deleted."
					: "Character moved. No duplicate was created.",
			};
			this.render();
			this._fnNavigate(getCampaignCharacterUrl({campaignId, characterId: result.character.id}));
		} catch (error) {
			if (!isCurrentCharacter()) return;
			const isDefiniteRejection = Number.isInteger(error?.status)
				&& error.status >= 400
				&& error.status < 500;
			if (
				isRealtimeDetached
				&& isDefiniteRejection
				&& this._page._canRestoreHubRealtimeAfterError?.(error) !== false
			) this._page._attachHubRealtime?.({characterId});
			this._feedback = error?.message === "CLOUD_SAVE_FAILED"
				? {type: "error", text: "This character could not finish syncing, so its campaign was not changed. Resolve the save error and try again."}
				: this._getCampaignErrorFeedback({error, campaignId});
		} finally {
			this._isBusy = false;
			this.render();
		}
	}

	_getCampaignErrorFeedback ({error, campaignId}) {
		const role = this._campaigns.find(campaign => campaign?.id === campaignId)?.role ?? null;
		return getCampaignControlErrorFeedback(error, {campaignId, role});
	}

	_getPendingCommand ({kind, characterId, campaignId}) {
		const isSame = this._pendingCommand?.kind === kind
			&& this._pendingCommand.characterId === characterId
			&& this._pendingCommand.campaignId === campaignId;
		if (!isSame) {
			this._pendingCommand = {
				kind,
				characterId,
				campaignId,
				idempotencyKey: crypto.randomUUID(),
			};
		}
		return this._pendingCommand;
	}
}

globalThis.CharacterSheetCampaign = CharacterSheetCampaign;
