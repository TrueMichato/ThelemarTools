import {
	createPendingIdentityLinkReauthenticationIntent,
	getAccountReauthenticationReturnTo,
	HUB_COMMAND_REPLAY_WINDOW_MS,
	HUB_PENDING_IDENTITY_LINK_REAUTHENTICATION_STORAGE_KEY,
	HubApiClient,
	HubApiError,
	HubTransferProposalDrafts,
	HubTransferRefreshQueue,
	HubSignOutLifecycle,
	HubTransferResolutionDrafts,
	isMutationOutcomeUncertain,
	isTransferOutcomeUncertain,
	pResolveTransferFromDraft,
	pResolveTransferAndRefresh,
	resolvePendingIdentityLinkReauthenticationIntent,
} from "./hub-api-client.js";
import {HubActiveCampaignCoordinator} from "./hub-active-campaign-coordinator.js";
import {HubActiveCampaignSwitcher} from "./hub-active-campaign-switcher.js";
import {getCampaignBrewStaleText, getCampaignBrewStatusText, pPublishCampaignBrewVersion} from "./hub-brew-context.js";
import {
	HUB_CAPABILITY_ACCOUNT_ENTITLEMENTS,
	HUB_CAPABILITY_ACCOUNT_IDENTITY_LINKING,
	HUB_CAPABILITY_ACTIVE_CAMPAIGN_CONTEXT,
	HUB_CAPABILITY_CAMPAIGN_RULES_POLICY,
	HUB_CAPABILITY_DM_TYPED_ACTIONS,
	getSelfServiceWithdrawPin,
	isPartyStashAwardTargetSupported,
	HUB_CAPABILITY_NAMED_MODIFIER_ACTIONS,
	pLoadHubCapabilityModule,
} from "./hub-capabilities.js";
import {
	bindHubLiveRefreshRetry,
	concealProjectionFormControl,
	createCampaignAuthorityChangeHandler,
	createHubCampaignContextRefreshRequest,
	HubRealtimeClient,
	isRealtimeEventCoveredByBaseline,
} from "./hub-realtime-client.js";
import {
	bindHubActivityHistoryPagination,
	hasHubActivityAuthorizationChanged,
	mergeHubActivityEvents,
	renderHubActivityRows,
} from "./hub-activity-render.js";
import {
	getCanonicalCharacter,
	getDmCounterHitDieOptions,
	getDmCounterOperation,
	getDmCounterResourceOptions,
	getDmCounterStatusMessage,
	getOwnerMembershipId,
	getProjectionId,
	getProjectionOwnerAccountId,
	getProjectionProfileRows,
	getProjectionName,
	getProjectionSummary,
	getProjectionView,
	getTargetableProjections,
	isCanonicalProjection,
	isDmCounterActionType,
} from "./hub-character-view.js";
import {
	buildAwardSubmission,
	buildAwardPreview,
	buildAwardSuccessEvent,
	buildRecentAwardItems,
	buildUnifiedAwardItems,
	buildStashAwardItems,
	createCatalogRenderFence,
	createGenerationFencedCatalogLoader,
	filterAwardItems,
	getAwardItemSelectionKey,
	getAwardRecoveryItem,
	getOrStageAwardMutationDraft,
	isPartyStashAwardCompatibilityError,
	parseAwardMutationDraft,
	resolveAwardItemSelection,
} from "./hub-item-award.js";
const api = new HubApiClient();
// Every client in the document shares the session-end fence this raises on Sign out.
const hubSignOut = new HubSignOutLifecycle({
	storage: globalThis.sessionStorage,
	fnReload: () => window.location.reload(),
});
const transferProposalDrafts = new HubTransferProposalDrafts();
const transferResolutionDrafts = new HubTransferResolutionDrafts();
const pendingIdentityLinks = new Map();
const pendingIdentityUnlinks = new Map();
const profileDisclosureCharacterIds = new WeakMap();
let campaignAuthorizationErrorHandler = null;
let campaignInventoryWorkspace = null;

function getAwardDraftStorageKey ({accountId, campaignId}) {
	return `hub-item-award-draft:${accountId}:${campaignId}`;
}

function loadAwardMutationDraft ({storageKey}) {
	const raw = sessionStorage.getItem(storageKey);
	if (!raw) return null;
	const draft = parseAwardMutationDraft(raw);
	if (!draft) throw new Error("Saved item-award recovery data is invalid. The award remains blocked to prevent a duplicate.");
	return draft;
}

function persistAwardMutationDraft ({storageKey, draft}) {
	sessionStorage.setItem(storageKey, JSON.stringify(draft));
}

function clearAwardMutationDraft ({storageKey}) {
	sessionStorage.removeItem(storageKey);
}

async function pFindAwardEventByCommandId ({campaignId, actorCommandId}) {
	const snapshot = await api.pGetCampaignSnapshot({campaignId});
	let beforeSequence = Number(snapshot?.lastSequence || 0) + 1;
	while (beforeSequence > 1) {
		const page = await api.pListEventPage({
			campaignId,
			beforeSequence,
			limit: 200,
		});
		const match = page.events.find(event =>
			["item.granted", "item.award_committed"].includes(event.type)
			&& event.payload?.actorCommandId === actorCommandId);
		if (match) return match;
		if (!page.history?.hasMore) return null;
		const nextBeforeSequence = Number(page.history.scannedBackThroughSequence);
		if (!Number.isSafeInteger(nextBeforeSequence) || nextBeforeSequence >= beforeSequence) {
			throw new Error("Item-award history could not be reconciled safely.");
		}
		beforeSequence = nextBeforeSequence;
	}
	return null;
}

function concealCampaignAuthorizationSurfaces () {
	const content = document.getElementById("campaign-content");
	if (!content) return false;
	content.replaceChildren();
	content.classList.add("ve-hidden");
	content.setAttribute("aria-hidden", "true");
	return true;
}

let _pSignedOutProvidersRender = null;
let _pendingInviteToken = null;
let _pendingInviteRetry = null;
let _accountProviderMetadata = null;
async function pRenderSignedOutProviders () {
	if (_pSignedOutProvidersRender) return _pSignedOutProvidersRender;
	const signIn = document.getElementById("hub-sign-in");
	if (!signIn) return;
	const returnTo = `${window.location.pathname}${window.location.search}${window.location.hash}`;
	_pSignedOutProvidersRender = (async () => {
		const {pRenderHubAuthProviders} = await import("./hub-auth-providers.js");
		await pRenderHubAuthProviders({
			signIn,
			returnTo,
			inviteToken: _pendingInviteToken,
			inviteRetry: _pendingInviteRetry,
			pCreateInviteAdmission: request => api.pCreateInviteAdmission(request),
			pRetryInviteAdmission: request => api.pRetryInviteAdmission(request),
			onInviteStarted: inviteRetry => {
				_pendingInviteToken = null;
				_pendingInviteRetry = inviteRetry;
				sessionStorage.setItem("hub-invite-retry", JSON.stringify(inviteRetry));
			},
			onInviteRetryInvalid: () => {
				_pendingInviteRetry = null;
				sessionStorage.removeItem("hub-invite-retry");
				window.location.replace("hub.html");
			},
			onError: renderError,
		});
	})();
	try {
		await _pSignedOutProvidersRender;
	} finally {
		_pSignedOutProvidersRender = null;
	}
}

function showSignedOutAfterSessionExpiry () {
	setHidden(document.getElementById("hub-signed-in"), false);
	const signedOut = document.getElementById("hub-signed-out");
	setHidden(signedOut, false);
	const title = signedOut?.querySelector(".hub-state__title");
	const description = signedOut?.querySelector(".hub-state__description");
	if (title) title.textContent = "Session expired";
	if (description) description.textContent = "Sign in again to reconnect. Inventory details are concealed; the rest of your last loaded campaign remains available read only.";
	void pRenderSignedOutProviders().catch(error => renderError(error));
}

/**
 * Lightweight Hub shells keep a device-local active campaign selection, but must never fetch the
 * campaign context or brew merely to persist it (ADR 0013). `isContextHost: false` selects the
 * selection-only verification path.
 *
 * It gets its own `HubApiClient` deliberately. Selection maintenance runs in the background, and a
 * shared client carries mutable CSRF state — background work must not be able to perturb a
 * user-initiated mutation on the page. It performs GETs only, and both of its entry points are
 * handed the page's already-verified session, so this costs no extra `GET /api/session`.
 */
const activeCampaignApi = new HubApiClient();
const activeCampaign = new HubActiveCampaignCoordinator({
	api: activeCampaignApi,
	host: {
		requiredCapabilities: [HUB_CAPABILITY_ACTIVE_CAMPAIGN_CONTEXT],
		isContextHost: false,
		isResourcePinned: () => document.body?.dataset.hubView === "campaign",
		getExplicitCampaignId: () => new URLSearchParams(window.location.search).get("id"),
	},
});
let activeCampaignSwitcher = null;

async function pRenderActiveCampaignSwitcher () {
	let host = document.querySelector(".hub-context-switcher-host");
	if (!host) {
		host = document.createElement("li");
		host.className = "hub-context-switcher-host";
		document.querySelector(".hub-nav__list")?.append(host);
	}
	if (!host?.isConnected) return;
	activeCampaignSwitcher ||= new HubActiveCampaignSwitcher({
		coordinator: activeCampaign,
		pListCampaigns: () => activeCampaignApi.pListCampaigns(),
		getOpenSelectionUrl: ({campaignId}) => campaignId
			? `campaign.html?id=${encodeURIComponent(campaignId)}`
			: "hub.html",
	});
	await activeCampaignSwitcher.pRender({container: host, variant: "hub"});
}

window.addEventListener("pagehide", event => {
	hubSignOut.handlePageHide(event, {fnConceal: concealPrivateContentAfterSignOut});
	if (event.persisted) activeCampaign.suspend();
	else {
		activeCampaignSwitcher?.dispose();
		activeCampaign.dispose();
	}
});
window.addEventListener("pageshow", event => {
	if (hubSignOut.handlePageShow(event)) return;
	// eslint-disable-next-line no-console
	if (event.persisted) activeCampaign.pResume().catch(err => console.warn("Failed to resume campaign selection:", err));
});
const CURRENCY_TYPES = ["cp", "sp", "ep", "gp", "pp"];
const CONDITION_CATALOG_MODULE_URLS = Object.freeze([
	"./hub-condition-catalog.js",
	"./hub-condition-catalog.js?retry=1",
	"./hub-condition-catalog.js?retry=2",
]);
let isCampaignReloadRequired = false;
// The campaign view's live socket, suspended for the duration of a Sign out (see the logout handler).
let campaignRealtime = null;

function isSignOutCancellation (error) {
	return hubSignOut.isCancellation(error);
}

// A page frozen into the back/forward cache after Sign out shows nothing private; on restore it reloads.
function concealPrivateContentAfterSignOut () {
	setHidden(document.getElementById("hub-signed-in"), true);
	setHidden(document.getElementById("hub-error"), true);
	setHidden(document.getElementById("hub-loading"), false);
}
const _UPLOAD_CHARACTER_REJECTION_CODES = new Set([
	"CONTENT_POLICY_VIOLATION",
	"POLICY_VERSION_STALE",
	"RULES_VERSION_STALE",
	"RULES_PROTOCOL_UNSUPPORTED",
]);
// The content-policy formatter stays out of the signed-out static module graph; it loads on the first rejection.
let fnGetContentViolationMessage = null;
let lastRenderedError = null;
// The open campaign and its lazily loaded Campaign content panel. Rejection wording and the panel's management
// controls mirror the server's brew-route roles (DM / co-DM of an active campaign); the server still decides.
let currentCampaign = null;
let campaignContentPanel = null;
const CAMPAIGN_CONTENT_PANEL_ANCHOR = "campaign-homebrew";

function isCampaignContentManager (campaign) {
	return !!campaign && ["dm", "co_dm"].includes(campaign.role) && campaign.status === "active";
}

function getCampaignContentPanelLink () {
	const link = document.createElement("a");
	link.className = "hub-inline-link";
	link.href = `#${CAMPAIGN_CONTENT_PANEL_ANCHOR}`;
	link.textContent = "Open Campaign content";
	return link;
}

async function pLoadContentViolationMessages () {
	if (fnGetContentViolationMessage) return;
	({getCampaignContentViolationMessage: fnGetContentViolationMessage} = await import("./hub-content-policy.js"));
}

function setHidden (element, isHidden) {
	element?.classList.toggle("ve-hidden", isHidden);
}

function getErrorMessage (error) {
	if (!(error instanceof HubApiError)) return "The campaign hub could not be reached. Check your connection and try again.";
	switch (error.code) {
		case "NETWORK_UNAVAILABLE": return "The Campaign Hub could not be reached. Your open data is still shown, but changes cannot be saved until the connection returns.";
		case "DATABASE_UNAVAILABLE":
		case "SERVICE_UNAVAILABLE":
			return "The campaign service is temporarily unavailable. Your data was not changed. Try again in a moment.";
		case "RESPONSE_INVALID": return "The campaign service returned an unreadable response. Your data was not changed. Reload the page before trying again.";
		case "AUTH_REQUIRED": return "Your session has expired. Sign in again to continue.";
		case "CAMPAIGN_NOT_FOUND": return "This campaign is unavailable or you no longer have access.";
		case "FORBIDDEN": return "Your campaign permissions no longer allow that action. Reload to update the controls available to you.";
		case "INVALID_CAMPAIGN_NAME": return "Enter a campaign name before creating it.";
		case "INVITE_INVALID": return "That invite is expired, revoked, or has already been fully used.";
		case "INVITE_ADMISSION_REQUIRED": return "A valid campaign invite is required to create a Hub account.";
		case "INVITE_ADMISSION_INVALID": return "That invite can no longer be used. Open the original invite link and try again.";
		case "INVITE_ADMISSION_UNAVAILABLE": return "New Hub account admission is not enabled yet.";
		case "INVITE_TOKEN_RECOVERY_UNAVAILABLE": return "This invite was created with a retired server key. Create a new invite.";
		case "ACCOUNT_UNAVAILABLE": return "This Hub account cannot sign in.";
		case "ACCOUNT_OWNS_CAMPAIGN": return "Transfer ownership or archive every active campaign before deleting your account.";
		case "ACCOUNT_DELETION_PENDING": return "Your account is scheduled for deletion. Cancel deletion before using campaign features.";
		case "CAMPAIGN_CREATE_NOT_ENTITLED": return "Campaign creation is not enabled for this account.";
		case "REAUTHENTICATION_REQUIRED": return "Reauthenticate with a linked sign-in provider before changing account security.";
		case "REAUTHENTICATION_IDENTITY_CONFLICT": return "Reauthenticate with a different sign-in method before unlinking this one.";
		case "LAST_IDENTITY_PROTECTED": return "This is your account's only sign-in method and cannot be unlinked.";
		case "IDENTITY_RETENTION_REQUIRED": return "Keep at least one required recovery sign-in method linked before removing this one.";
		case "IDENTITY_ALREADY_LINKED": return "That sign-in identity is already linked to another Hub account.";
		case "IDENTITY_NOT_FOUND": return "That sign-in method is no longer linked to this account.";
		case "CONSENT_CONTEXT_STALE": return "Your campaign membership changed. Refresh the campaign before changing provider-label sharing.";
		case "AUTH_PROVIDER_UNAVAILABLE": return "That sign-in provider is not currently available. No account changes were made.";
		case "LAST_OPERATOR_PROTECTED": return "The last platform operator cannot lose operator access or delete their account.";
		case "MEMBERSHIP_OWNER_PROTECTED": return "The campaign owner must transfer ownership or archive the campaign first.";
		case "PROTOCOL_UPDATE_REQUIRED": return "This page is out of date. Reload it before making campaign changes.";
		case "PAYLOAD_TOO_LARGE":
		case "CHARACTER_TOO_LARGE":
		case "CLOUD_DATA_TOO_LARGE":
			return "That content is too large to store online. Your existing data was not changed. Reduce the file or character history and try again.";
		case "CLOUD_DATA_TOO_DEEP":
		case "CLOUD_DATA_INVALID":
		case "CLOUD_HTML_FORBIDDEN":
		case "CLOUD_URL_FORBIDDEN":
		case "CLOUD_KEY_FORBIDDEN":
		case "CHARACTER_INVALID":
		case "INVALID_REQUEST":
			return "That content cannot be stored safely. Your existing data was not changed. Review custom content and try again.";
		case "BREW_TOO_LARGE": return "That homebrew bundle exceeds the 1 MB campaign limit or contains too many documents. Split it into a smaller bundle and try again.";
		case "BREW_TOO_DEEP":
		case "BREW_INVALID":
		case "BREW_BLOCKLIST_FORBIDDEN":
		case "BREW_RAW_HTML_FORBIDDEN":
		case "BREW_URL_FORBIDDEN":
			return "That homebrew file is not safe or valid for campaign sharing. Your current campaign homebrew is unchanged.";
		case "BREW_DEPENDENCY_MISSING": return "That homebrew is missing content it depends on. Add the required source documents and publish again.";
		case "BREW_VERSION_STALE": return getCampaignBrewStaleText(error);
		case "BREW_NOT_FOUND": return "That campaign homebrew version is no longer available. The latest versions are shown; nothing was changed.";
		case "TRANSFER_INSUFFICIENT": return "The source no longer has enough of that item or currency. Nothing was moved. Reload the latest balances and try again.";
		case "TRANSFER_ITEM_LINKED": return "That item is currently linked to character equipment or another feature, so it cannot be transferred safely.";
		case "TRANSFER_EMPTY": return "Choose at least one item or enter a positive currency amount before sending a transfer.";
		case "TRANSFER_NOT_FOUND": return "That transfer is no longer waiting. Reload the campaign inbox to see its latest status.";
		case "RESOURCE_INSUFFICIENT": return "The character no longer has enough of that resource. Nothing was applied. Reload the character and try again.";
		case "HP_MAX_UNAVAILABLE": return "This character's hit point maximum could not be read, so nothing was applied. Open it in the character sheet once to refresh its totals, then try again.";
		case "ACTION_NOT_FOUND": return "That effect request is no longer waiting. Reload the campaign inbox to see its latest status.";
		case "REVISION_CONFLICT": return "This data changed on another device. Your changes were not discarded. Reload and use the recovery choice shown before editing again.";
		case "RULES_VERSION_STALE": return "Campaign rules changed on another device. Reload the campaign to get the active version, then try again.";
		case "POLICY_VERSION_STALE": return "Campaign rules changed before this character was saved, so nothing was changed. Reload the campaign and try again.";
		case "RULES_PROTOCOL_UNSUPPORTED": return "This page is out of date for the campaign's rules. Reload the page and try again.";
		case "CONTENT_POLICY_VIOLATION": return fnGetContentViolationMessage?.(error.details?.report, {isManager: isCampaignContentManager(currentCampaign)})
			|| "The campaign does not allow some of this character's content. Check Campaign content for the homebrew and sources the campaign uses, or remove or replace that content.";
		case "RULES_UNKNOWN": return "That policy contains a rule this server does not recognize. No version was created.";
		case "RULES_PARAMETER_INVALID":
		case "RULES_COMBINATION_UNSUPPORTED":
		case "RULES_MODE_UNSUPPORTED":
		case "RULES_SCHEMA_UNSUPPORTED":
		case "RULES_CATALOG_UNSUPPORTED":
		case "RULES_UNAVAILABLE":
		case "RULES_INVALID":
			return "That campaign policy is not supported. Review the highlighted rule settings; no version was created.";
		case "LEASE_HELD": return "This character or workspace is being edited on another device. Open it read-only or explicitly take over editing there.";
		case "LEASE_FENCED":
		case "LEASE_EXPIRED":
			return "This device no longer holds the editing lease. Your unsaved changes remain recoverable; reload before choosing whether to take over.";
		default:
			if (error.status === 503 || error.status >= 500) return "The campaign service is temporarily unavailable. Your data was not changed. Try again in a moment.";
			return "The campaign hub could not complete that request. Your data was not changed. Try again.";
	}
}

function setCampaignReadOnlyAfterAccessChange (error) {
	if (!(error instanceof HubApiError)) return;
	const statuses = {
		AUTH_REQUIRED: "Signed out · data is read only",
		CAMPAIGN_NOT_FOUND: "Access removed · data is read only",
		FORBIDDEN: "Permissions changed · data is read only",
		PROTOCOL_UPDATE_REQUIRED: "Update required · data is read only",
	};
	const label = statuses[error.code];
	if (!label || document.body.dataset.hubView !== "campaign") return;
	setCampaignConnectionStatus({label, state: "error"});
	document.querySelectorAll("#campaign-content button, #campaign-content input, #campaign-content select, #campaign-content textarea")
		.forEach(control => {
			if (control.id !== "hub-logout") control.disabled = true;
		});
}

function renderError (
	messageOrError,
	{actionLabel = null, fnAction = null, isAuthorizationHandled = false} = {},
) {
	const wrp = document.getElementById("hub-error");
	if (!wrp) return;
	if (isSignOutCancellation(messageOrError)) return;
	const error = messageOrError instanceof HubApiError ? messageOrError : null;
	if (!isAuthorizationHandled && error && campaignAuthorizationErrorHandler?.(error)) return;
	lastRenderedError = messageOrError;
	if (error?.code === "CONTENT_POLICY_VIOLATION" && !fnGetContentViolationMessage) {
		pLoadContentViolationMessages()
			.then(() => {
				if (lastRenderedError === messageOrError) renderError(messageOrError, {actionLabel, fnAction, isAuthorizationHandled: true});
			})
			// eslint-disable-next-line no-console
			.catch(err => console.warn("Failed to load campaign content messages:", err));
	}
	const message = error ? getErrorMessage(error) : messageOrError;
	wrp.replaceChildren();
	if (message) {
		const text = document.createElement("span");
		text.textContent = message;
		wrp.append(text);
		if (error?.code === "CONTENT_POLICY_VIOLATION" && currentCampaign) wrp.append(" ", getCampaignContentPanelLink());
	}
	if (error?.code === "PROTOCOL_UPDATE_REQUIRED") {
		actionLabel = "Reload now";
		fnAction = () => window.location.reload();
	}
	if (message && actionLabel && fnAction) {
		const button = document.createElement("button");
		button.className = "hub-button hub-button--small";
		button.type = "button";
		button.textContent = actionLabel;
		button.addEventListener("click", fnAction);
		wrp.append(button);
	}
	setHidden(wrp, !message);
	setCampaignReadOnlyAfterAccessChange(error);
}

function getRoleLabel (role) {
	switch (role) {
		case "dm": return "Dungeon Master";
		case "co_dm": return "Co-DM";
		case "player": return "Player";
		case "spectator": return "Spectator";
		default: return role;
	}
}

function renderCampaignList (campaigns) {
	const list = document.getElementById("hub-campaign-list");
	const empty = document.getElementById("hub-campaign-empty");
	if (!list) return;
	list.replaceChildren();
	setHidden(empty, !!campaigns.length);
	campaigns.forEach(campaign => {
		const link = document.createElement("a");
		link.className = "hub-campaign-row";
		link.href = `campaign.html?id=${encodeURIComponent(campaign.id)}`;
		link.innerHTML = `
			<span class="hub-campaign-row__name"></span>
			<span class="hub-campaign-row__role"></span>
			<span class="hub-campaign-row__open" aria-hidden="true">Open</span>
		`;
		link.querySelector(".hub-campaign-row__name").textContent = campaign.name;
		link.querySelector(".hub-campaign-row__role").textContent = getRoleLabel(campaign.role);
		list.append(link);
	});
}

function renderDetachedCharacterList (characters) {
	const section = document.getElementById("hub-detached-characters");
	const list = document.getElementById("hub-detached-character-list");
	if (!section || !list) return;
	const detached = characters.filter(character => character.campaignId == null);
	setHidden(section, !detached.length);
	list.replaceChildren(...detached.map(character => {
		const link = document.createElement("a");
		link.className = "hub-data-row";
		link.href = `charactersheet.html?id=${encodeURIComponent(character.id)}&hubCharacter=1`;
		const main = document.createElement("span");
		main.className = "hub-data-row__main";
		const name = document.createElement("span");
		name.textContent = character.data?.name || "Unnamed Character";
		const meta = document.createElement("span");
		meta.className = "hub-data-row__meta";
		meta.textContent = "Stored online · choose a campaign";
		main.append(name, meta);
		link.append(main);
		return link;
	}));
}

function getDateLabel (value) {
	if (!value) return "Unknown";
	const date = new Date(value);
	return Number.isNaN(date.getTime()) ? "Unknown" : date.toLocaleString();
}

function setCampaignConnectionStatus ({label, state}) {
	const status = document.getElementById("campaign-connection-status");
	if (!status) return;
	status.textContent = label;
	status.dataset.state = state;
}

function concealVisibleMemberProviderLabels () {
	document.querySelectorAll("#campaign-member-list [data-provider-label-disclosure]").forEach(element => element.remove());
}

function initCampaignNetworkAwareness () {
	if (document.body.dataset.hubView !== "campaign") return;
	window.addEventListener("offline", () => {
		isCampaignReloadRequired = true;
		concealVisibleMemberProviderLabels();
		campaignInventoryWorkspace?.setOnline(false);
		setCampaignConnectionStatus({label: "Offline · shown data may be stale", state: "offline"});
		renderError("You are offline. The campaign data already on screen is retained, but changes cannot be saved until the connection returns.");
	});
	window.addEventListener("online", () => {
		campaignInventoryWorkspace?.setOnline(true);
		setCampaignConnectionStatus({label: "Back online · reload to refresh", state: "warning"});
		renderError("The connection is back. Reload the campaign before making changes so you have the latest data.", {
			actionLabel: "Reload campaign",
			fnAction: () => window.location.reload(),
		});
	});
}

function setCount ({id, count}) {
	const element = document.getElementById(id);
	if (element) element.textContent = `${count}`;
}

function getCharacterName (character) {
	return getProjectionName(character);
}

function getCharacterSummary (character) {
	return getProjectionSummary(character);
}

function getMemberNameByMembership (members, membershipId) {
	if (!membershipId) return "";
	return members.find(member => member.id === membershipId)?.displayName || "";
}

function getMemberName (members, accountId) {
	return members.find(member => member.accountId === accountId)?.displayName || "A campaign member";
}

function getCharacterById (characters, characterId) {
	return characters.find(character => getProjectionId(character) === characterId);
}

function getCharacterNameById (characters, characterId) {
	return getCharacterName(getCharacterById(characters, characterId));
}

function getTransferContainerName ({transfer, endpoint, characters}) {
	const kind = transfer[`${endpoint}Kind`];
	if (kind === "party_inventory") return "Party inventory";
	const character = getCharacterById(characters, transfer[`${endpoint}Id`]);
	const visibleName = getProjectionView(character).name;
	if (visibleName) return visibleName;
	return transfer[`${endpoint}DisplaySnapshot`]?.displayName || "A character";
}

function getEffectDescription (effect = {}) {
	const context = effect.context ? `${effect.context}: ` : "";
	switch (effect.type) {
		case "damage": return `${context}${Number(effect.amount) || 0} damage`;
		case "healing": return `${context}${Number(effect.amount) || 0} healing`;
		case "condition_add": return `${context}add ${effect.condition || "a condition"}`;
		case "condition_remove": return `${context}remove ${effect.condition || "a condition"}`;
		case "spell_slot_spend": return `${context}spend ${Number(effect.amount) || 1} level ${Number(effect.level) || 1} spell ${Number(effect.amount) === 1 ? "slot" : "slots"}`;
		case "informational": return `${context}${effect.note || "informational request"}`;
		default: return `${context}${String(effect.type || "effect").replaceAll("_", " ")}`;
	}
}

function getCurrencyDescription (currency = {}) {
	return CURRENCY_TYPES
		.filter(type => Number(currency[type]) > 0)
		.map(type => `${currency[type]} ${type.toUpperCase()}`)
		.join(", ");
}

function renderPartyInventoryStatus (partyInventory) {
	const status = document.getElementById("campaign-party-inventory-status");
	if (!status) return;
	status.textContent = `${partyInventory.inventory.length} item stack(s) · ${getCurrencyDescription(partyInventory.currency) || "no currency"}`;
}

function getTransferContentsDescription (transfer) {
	const escrow = transfer.payload?.escrow || transfer.payload?.preview || {};
	const items = (escrow.items || []).map(entry => {
		const source = entry.item?.source ? ` · ${entry.item.source}` : "";
		return `${entry.quantity} × ${entry.item?.name || "item"}${source}`;
	});
	const currency = getCurrencyDescription(escrow.currency);
	return [...items, currency].filter(Boolean).join(" + ") || "Reserved transfer";
}

function shouldAutoResolveTransfer ({isDm, sourceKind, targetKind, targetId, targetCharacters, accountId}) {
	if (isDm) return true;
	if (sourceKind !== "character") return false;
	if (targetKind !== "character") return false;
	return getProjectionOwnerAccountId(getCharacterById(targetCharacters, targetId)) === accountId;
}

function getTransferContainer ({value, characters, partyInventory}) {
	const [kind, id] = value.split(":");
	if (kind === "party_inventory") return partyInventory;
	return getCharacterById(characters, id)?.data || null;
}

function syncTransferItemPicker ({characters, partyInventory}) {
	const source = document.getElementById("campaign-transfer-source");
	const target = document.getElementById("campaign-transfer-target");
	const item = document.getElementById("campaign-transfer-entry");
	const quantity = document.getElementById("campaign-transfer-quantity");
	const balance = document.getElementById("campaign-transfer-balance");
	if (!source || !item || !quantity) return;
	const container = getTransferContainer({value: source.value, characters, partyInventory});
	if (target?.value === source.value) {
		const nextTarget = [...target.options].find(option => option.value !== source.value);
		if (nextTarget) target.value = nextTarget.value;
	}
	const inventory = Array.isArray(container?.inventory) ? container.inventory : [];
	item.replaceChildren();
	const currencyOnly = document.createElement("option");
	currencyOnly.value = "";
	currencyOnly.textContent = inventory.length ? "Currency only" : "No transferable item stacks";
	item.append(currencyOnly, ...inventory.map(entry => {
		const option = document.createElement("option");
		option.value = entry.id;
		const sourceLabel = entry.item?.source ? ` · ${entry.item.source}` : "";
		option.textContent = `${entry.item?.name || "Unnamed item"}${sourceLabel} · ${entry.quantity} available`;
		option.dataset.quantity = `${entry.quantity}`;
		return option;
	}));
	item.disabled = !inventory.length;
	quantity.value = "0";
	quantity.disabled = true;
	quantity.removeAttribute("max");
	if (balance) {
		const currency = getCurrencyDescription(container?.currency);
		balance.textContent = `Available currency: ${currency || "none"}.`;
	}
}

function syncTransferQuantity () {
	const item = document.getElementById("campaign-transfer-entry");
	const quantity = document.getElementById("campaign-transfer-quantity");
	if (!item || !quantity) return;
	const selected = item.selectedOptions[0];
	const maximum = Number(selected?.dataset.quantity);
	const hasItem = !!item.value && Number.isFinite(maximum) && maximum > 0;
	quantity.disabled = !hasItem;
	quantity.value = hasItem ? "1" : "0";
	if (hasItem) quantity.max = `${maximum}`;
	else quantity.removeAttribute("max");
}

function setFrozenTransferOption ({select, value, label, quantity = null}) {
	if (!select || value == null) return;
	let option = [...select.options].find(it => it.value === value);
	if (!option) {
		option = document.createElement("option");
		option.value = value;
		option.textContent = label;
		option.dataset.hubFrozenProposal = "true";
		select.append(option);
	}
	if (quantity != null) option.dataset.quantity = `${quantity}`;
	select.value = value;
}

function setTransferProposalControls ({form, proposalRequest, characters, partyInventory, isLocked}) {
	if (!form) return;
	if (!form._hubTransferControlStates) form._hubTransferControlStates = new Map();
	if (!isLocked) {
		if (isCampaignReloadRequired) {
			for (const control of form.querySelectorAll("button, input, select, textarea")) control.disabled = true;
			return;
		}
		for (const option of form.querySelectorAll("option[data-hub-frozen-proposal]")) option.remove();
		for (const [control, wasDisabled] of form._hubTransferControlStates) control.disabled = wasDisabled;
		form._hubTransferControlStates.clear();
		const latestState = form._hubTransferLatestState;
		if (latestState) {
			syncTransferItemPicker(latestState);
			delete form._hubTransferLatestState;
		}
		return;
	}
	form._hubTransferLatestState = {characters, partyInventory};

	const source = document.getElementById("campaign-transfer-source");
	const target = document.getElementById("campaign-transfer-target");
	const item = document.getElementById("campaign-transfer-entry");
	const quantity = document.getElementById("campaign-transfer-quantity");
	setFrozenTransferOption({
		select: source,
		value: `${proposalRequest.sourceKind}:${proposalRequest.sourceId}`,
		label: "Original transfer source (current balance unavailable)",
	});
	syncTransferItemPicker({characters, partyInventory});
	setFrozenTransferOption({
		select: target,
		value: `${proposalRequest.targetKind}:${proposalRequest.targetId}`,
		label: "Original transfer destination (current view unavailable)",
	});
	const requestedItem = proposalRequest.payload?.items?.[0] || null;
	if (requestedItem?.entryId) {
		setFrozenTransferOption({
			select: item,
			value: requestedItem.entryId,
			label: `Original item stack · ${requestedItem.quantity} requested (current balance unavailable)`,
			quantity: requestedItem.quantity,
		});
	} else if (item) item.value = "";
	syncTransferQuantity();
	if (quantity) quantity.value = `${requestedItem?.quantity || 0}`;
	for (const type of CURRENCY_TYPES) {
		const input = document.getElementById(`campaign-transfer-${type}`);
		if (input) input.value = `${proposalRequest.payload?.currency?.[type] || 0}`;
	}
	for (const control of form.querySelectorAll("input, select")) {
		if (!form._hubTransferControlStates.has(control)) form._hubTransferControlStates.set(control, control.disabled);
		control.disabled = true;
	}
}

async function pInitItemAwardComposer ({
	context,
	partyInventory,
	targetCharacters,
	events = [],
	isPartyStashSupported = false,
}) {
	const form = document.getElementById("campaign-item-form");
	const tabs = [...document.querySelectorAll("[data-item-award-source]")];
	const sourceKind = document.getElementById("campaign-item-source-kind");
	const selectionKey = document.getElementById("campaign-item-selection-key");
	const panel = document.getElementById("campaign-item-source-panel");
	const search = document.getElementById("campaign-item-search");
	const searchLabel = document.getElementById("campaign-item-search-label");
	const results = document.getElementById("campaign-item-results");
	const resultsStatus = document.getElementById("campaign-item-results-status");
	const useSelection = document.getElementById("campaign-item-use-selection");
	const selectionSummary = document.getElementById("campaign-item-selection-summary");
	const targetsRoot = document.getElementById("campaign-item-targets");
	const targetsStatus = document.getElementById("campaign-item-targets-status");
	const quantity = document.getElementById("campaign-item-quantity");
	const note = document.getElementById("campaign-item-note");
	const noteCount = document.getElementById("campaign-item-note-count");
	const previewSummary = document.getElementById("campaign-item-preview-summary");
	const previewList = document.getElementById("campaign-item-preview-list");
	const previewWarning = document.getElementById("campaign-item-preview-warning");
	const targetControls = form ? [...form.querySelectorAll("input[name='itemAwardTarget']")] : [];
	const partyStashTargetControl = targetControls.find(control => control.value === "party_inventory");
	partyStashTargetControl?.closest("label")?.toggleAttribute("hidden", !isPartyStashSupported);
	if (partyStashTargetControl) partyStashTargetControl.hidden = !isPartyStashSupported;
	const targetsFieldset = targetsRoot?.closest("fieldset");
	const submit = form?.querySelector("button[type='submit']");
	if (!form || !sourceKind || !search || !results || !targetsRoot || !quantity || !note || !submit) {
		return {
			focusPrimary () {},
			getSubmission () { throw new Error("The item award form is unavailable."); },
			onSuccess () {},
			setCampaignBrewContent () {},
			setEvents () {},
			setPartyInventory () {},
			setPending () {},
			setRecoveryDraft () {},
			setTargets () {},
		};
	}

	const catalogLoader = createGenerationFencedCatalogLoader({
		campaignBrewContent: context.brewBundle?.content,
		pLoadCatalog: async campaignBrewContent => {
			const {pLoadHubItemCatalog} = await import("./hub-item-catalog.js");
			return pLoadHubItemCatalog({campaignBrewContent});
		},
	});
	let selectedItem = null;
	let currentPartyInventory = partyInventory;
	let currentTargets = targetCharacters;
	let currentEvents = events;
	let visibleItems = [];
	let activeSourceKind = "catalog";
	let targetKind = "characters";
	let isRecoveredUnsupportedPartyStash = false;
	let isTargetSelectionInitialized = false;
	const catalogRenderFence = createCatalogRenderFence({
		getCatalogGeneration: () => catalogLoader.getGeneration(),
	});
	const selectedTargetIds = new Set();
	const pendingDisabledStates = new Map();
	const submitDefaultText = submit.textContent;
	let isPending = false;
	let isRetryPending = false;
	const applyPendingControlState = () => {
		if (!isPending) return;
		for (const control of form.querySelectorAll("input, textarea, select, button")) {
			if (control === submit) continue;
			if (!pendingDisabledStates.has(control)) pendingDisabledStates.set(control, control.disabled);
			control.disabled = true;
		}
	};
	const restorePendingControlStates = () => {
		if (isCampaignReloadRequired) {
			pendingDisabledStates.clear();
			for (const control of form.querySelectorAll("input, textarea, select, button")) control.disabled = true;
			return;
		}
		if (form._hubProjectionControlStates) {
			if (!form._hubProjectionControlRestores) form._hubProjectionControlRestores = new Set();
			form._hubProjectionControlRestores.add(restorePendingControlStates);
			for (const control of form.querySelectorAll("input, textarea, select, button")) control.disabled = true;
			return;
		}
		for (const [control, wasDisabled] of pendingDisabledStates) control.disabled = wasDisabled;
		pendingDisabledStates.clear();
	};

	const getSourceItems = () => {
		const catalog = catalogLoader.getCatalog();
		switch (activeSourceKind) {
			case "recent": return buildRecentAwardItems(currentEvents);
			case "campaign_item": return (catalog || []).filter(item => item.sourceKind === "campaign_item");
			case "party_inventory": return buildStashAwardItems(currentPartyInventory);
			default: return buildUnifiedAwardItems({catalog: catalog || [], events: currentEvents});
		}
	};

	const pEnsureCatalog = async () => {
		resultsStatus.textContent = "Loading item catalog...";
		return catalogLoader.pEnsureCatalog();
	};

	const getSelectedTargets = () => currentTargets.filter(target => selectedTargetIds.has(getProjectionId(target)));

	const renderPreview = () => {
		const selectedTargets = targetKind === "characters" ? getSelectedTargets() : [];
		const perTargetQuantity = Number(quantity.value);
		const preview = buildAwardPreview({
			targets: selectedTargets,
			selectedItem,
			quantity: Number.isSafeInteger(perTargetQuantity) ? perTargetQuantity : 0,
		});
		previewList.replaceChildren(...preview.rows.map(row => {
			const item = document.createElement("li");
			item.className = `hub-item-award__preview-row hub-item-award__preview-row--${row.state}`;
			const name = document.createElement("strong");
			name.textContent = row.name;
			const detail = document.createElement("span");
			detail.textContent = row.message;
			item.append(name, detail);
			return item;
		}));
		const requiredFromStash = selectedItem?.sourceKind === "party_inventory"
			? perTargetQuantity * (targetKind === "party_inventory" ? 1 : selectedTargets.length)
			: 0;
		const isQuantityValid = Number.isSafeInteger(perTargetQuantity) && perTargetQuantity >= 1 && perTargetQuantity <= 100000;
		const isStashInsufficient = requiredFromStash > (selectedItem?.availableQuantity || 0);
		const isInvalidStashDestination = targetKind === "party_inventory" && selectedItem?.sourceKind === "party_inventory";
		quantity.toggleAttribute("aria-invalid", !isQuantityValid || isStashInsufficient);
		if (!selectedItem || (targetKind === "characters" && !selectedTargets.length)) {
			previewSummary.textContent = targetKind === "party_inventory"
				? "Choose an item to preview this award to the party stash."
				: "Choose an item and at least one recipient to preview this award.";
		} else {
			previewSummary.textContent = targetKind === "party_inventory"
				? `${perTargetQuantity || 0} × ${selectedItem.name} to the party stash.`
				: `${perTargetQuantity || 0} × ${selectedItem.name} for ${selectedTargets.length} recipient${selectedTargets.length === 1 ? "" : "s"}.`;
		}
		if (isInvalidStashDestination) {
			previewWarning.textContent = "A party stash stack cannot be awarded back to the same party stash.";
		} else if (isStashInsufficient) {
			previewWarning.textContent = `The party stash has ${selectedItem.availableQuantity}; this award needs ${requiredFromStash}. Nothing will move unless the full batch is available.`;
		} else if (preview.rows.some(row => row.state === "lower_bound")) {
			previewWarning.textContent = "At least one carry total is a lower bound. The server will not block this advisory award.";
		} else if (preview.rows.some(row => row.state === "unavailable")) {
			previewWarning.textContent = "At least one carry preview is unavailable. No hidden load or capacity was inferred.";
		} else {
			previewWarning.textContent = selectedItem && selectedTargets.length
				? "Carry is advisory; the authoritative item arrives only after the whole batch commits."
				: "";
		}
		submit.disabled = !selectedItem
			|| (targetKind === "characters" && !selectedTargets.length)
			|| !isQuantityValid
			|| isStashInsufficient
			|| isInvalidStashDestination
			|| preview.isPolicyBlocked;
	};

	const renderTargets = () => {
		targetsFieldset?.toggleAttribute("data-party-inventory-target", targetKind === "party_inventory");
		targetsRoot.hidden = targetKind === "party_inventory";
		const availableIds = new Set(currentTargets.map(getProjectionId));
		for (const id of [...selectedTargetIds]) {
			if (!availableIds.has(id)) selectedTargetIds.delete(id);
		}
		if (!isTargetSelectionInitialized && currentTargets[0]) {
			selectedTargetIds.add(getProjectionId(currentTargets[0]));
		}
		isTargetSelectionInitialized = true;
		targetsRoot.replaceChildren(...currentTargets.map(target => {
			const characterId = getProjectionId(target);
			const label = document.createElement("label");
			label.className = "hub-item-award__target";
			const checkbox = document.createElement("input");
			checkbox.id = `campaign-item-target-${characterId}`;
			checkbox.type = "checkbox";
			checkbox.name = "targetCharacter";
			checkbox.value = characterId;
			checkbox.checked = selectedTargetIds.has(characterId);
			checkbox.addEventListener("change", () => {
				if (checkbox.checked) selectedTargetIds.add(characterId);
				else selectedTargetIds.delete(characterId);
				renderPreview();
			});
			const text = document.createElement("span");
			const view = getProjectionView(target);
			text.textContent = view.classes.length
				? `${getProjectionName(target)} · ${view.classes.map(cls => `${cls.name} ${cls.level}`).join(" / ")}`
				: getProjectionName(target);
			label.append(checkbox, text);
			return label;
		}));
		targetsStatus.textContent = targetKind === "party_inventory"
			? isRecoveredUnsupportedPartyStash
				? "This saved award targets the party stash, but the current server does not advertise that destination. The original command remains locked and its outcome is unknown."
				: "One authoritative party stash destination; no character recipient is selected."
			: currentTargets.length
				? `${selectedTargetIds.size} of ${currentTargets.length} eligible character${currentTargets.length === 1 ? "" : "s"} selected.`
				: "No eligible campaign characters are available.";
		renderPreview();
		applyPendingControlState();
	};

	const renderResults = async () => {
		const isCurrentRender = catalogRenderFence.begin();
		const previousSelectionKey = results.value;
		const isCatalogSource = ["catalog", "campaign_item"].includes(activeSourceKind);
		if (isCatalogSource && (activeSourceKind === "campaign_item" || search.value.trim().length >= 2)) {
			try {
				await pEnsureCatalog();
			} catch (error) {
				if (!isCurrentRender()) return;
				results.replaceChildren();
				resultsStatus.textContent = error.message || "The item catalog could not be loaded.";
				setFormStatus({formId: "campaign-item-form", message: resultsStatus.textContent, isError: true});
				return;
			}
			if (!isCurrentRender()) return;
		}
		visibleItems = filterAwardItems({
			items: getSourceItems(),
			query: search.value,
			isQueryRequired: activeSourceKind === "catalog",
		});
		results.replaceChildren(...visibleItems.map(item => {
			const option = document.createElement("option");
			option.value = getAwardItemSelectionKey(item);
			const amount = item.sourceKind === "party_inventory" ? ` · ${item.availableQuantity} available` : "";
			const sourceLabel = {
				catalog: "catalog",
				recent: "recent",
				campaign_item: "campaign",
				party_inventory: "party stash",
			}[item.sourceKind] || "item";
			option.textContent = `${item.name} — ${item.source} · ${sourceLabel}${amount}`;
			option._hubAwardItem = item;
			return option;
		}));
		if ([...results.options].some(option => option.value === previousSelectionKey)) {
			results.value = previousSelectionKey;
		}
		useSelection.disabled = !visibleItems.length;
		if (activeSourceKind === "catalog" && search.value.trim().length < 2) {
			resultsStatus.textContent = "Type at least 2 characters to load and search all trusted item sources.";
		} else if (!visibleItems.length) {
			resultsStatus.textContent = `No ${tabs.find(tab => tab.dataset.itemAwardSource === activeSourceKind)?.textContent.toLowerCase() || ""} items match this search.`;
		} else {
			resultsStatus.textContent = `${visibleItems.length}${visibleItems.length === 100 ? "+" : ""} matching item${visibleItems.length === 1 ? "" : "s"}.`;
		}
	};

	const clearSelection = () => {
		selectedItem = null;
		selectionKey.value = "";
		selectionSummary.textContent = "No item selected.";
		renderPreview();
	};

	const applySelection = () => {
		const item = resolveAwardItemSelection({
			selectionKey: results.value,
			selectedOptionItem: results.selectedOptions[0]?._hubAwardItem,
			visibleItems,
			sourceItems: getSourceItems(),
		});
		if (!item) return;
		selectedItem = item;
		sourceKind.value = item.sourceKind;
		selectionKey.value = getAwardItemSelectionKey(item);
		selectionSummary.textContent = `Selected: ${item.name} · ${item.source}${item.sourceKind === "party_inventory" ? ` · ${item.availableQuantity} in the party stash` : ""}`;
		renderPreview();
	};

	const setSource = async (nextSource, {isFocusSearch = true} = {}) => {
		activeSourceKind = nextSource;
		sourceKind.value = nextSource;
		clearSelection();
		search.value = "";
		for (const tab of tabs) {
			const isSelected = tab.dataset.itemAwardSource === nextSource;
			tab.setAttribute("aria-selected", `${isSelected}`);
			tab.tabIndex = isSelected ? 0 : -1;
		}
		const activeTab = tabs.find(tab => tab.dataset.itemAwardSource === nextSource);
		panel?.setAttribute("aria-labelledby", activeTab?.id || "");
		const labels = {
			catalog: ["Search catalog, recent awards, or campaign items", "Type at least 2 characters"],
			recent: ["Search recent awards", "Search by item name or source"],
			campaign_item: ["Search campaign items", "Search published campaign items"],
			party_inventory: ["Search the party stash", "Search shared item stacks"],
		}[nextSource];
		searchLabel.textContent = labels[0];
		search.placeholder = labels[1];
		await renderResults();
		if (isFocusSearch) search.focus();
	};

	for (const [index, tab] of tabs.entries()) {
		tab.addEventListener("click", () => void setSource(tab.dataset.itemAwardSource, {isFocusSearch: false}));
		tab.addEventListener("keydown", event => {
			if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
			event.preventDefault();
			const nextIndex = event.key === "Home"
				? 0
				: event.key === "End"
					? tabs.length - 1
					: (index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
			void setSource(tabs[nextIndex].dataset.itemAwardSource, {isFocusSearch: false})
				.then(() => tabs[nextIndex].focus());
		});
	}
	search.addEventListener("input", () => {
		clearSelection();
		void renderResults();
	});
	results.addEventListener("change", () => {
		useSelection.disabled = !results.selectedOptions.length;
	});
	results.addEventListener("dblclick", applySelection);
	useSelection.addEventListener("click", applySelection);
	quantity.addEventListener("input", renderPreview);
	note.addEventListener("input", () => noteCount.textContent = `${note.value.length} / 500 characters`);
	for (const control of targetControls) {
		control.addEventListener("change", () => {
			targetKind = control.value;
			renderTargets();
		});
	}
	renderTargets();
	await setSource("catalog", {isFocusSearch: false});

	return {
		focusPrimary () {
			search.focus();
		},
		getSubmission () {
			return buildAwardSubmission({
				selectedItem,
				targets: currentTargets,
				selectedTargetIds,
				targetKind,
				quantity: quantity.value,
				note: note.value,
			});
		},
		onSuccess (result) {
			const successEvent = buildAwardSuccessEvent({result, events: currentEvents});
			if (successEvent) currentEvents = [...currentEvents, successEvent];
			selectedItem = null;
			selectionKey.value = "";
			selectionSummary.textContent = "No item selected.";
			quantity.value = "1";
			note.value = "";
			noteCount.textContent = "0 / 500 characters";
			void renderResults();
			renderPreview();
		},
		setRecoveryDraft (draft) {
			const request = draft?.request;
			isRecoveredUnsupportedPartyStash = request?.target?.kind === "party_inventory" && !isPartyStashSupported;
			const recoveredItem = getAwardRecoveryItem(request);
			if (recoveredItem) {
				selectedItem = recoveredItem;
				sourceKind.value = recoveredItem.sourceKind;
				selectionKey.value = getAwardItemSelectionKey(recoveredItem);
				selectionSummary.textContent = `Selected: ${recoveredItem.name} · ${recoveredItem.source}`;
			}
			if (Number.isSafeInteger(request?.quantity)) quantity.value = `${request.quantity}`;
			note.value = request?.note || "";
			noteCount.textContent = `${note.value.length} / 500 characters`;
			targetKind = request?.target?.kind === "party_inventory" ? "party_inventory" : "characters";
			for (const control of targetControls) control.checked = control.value === targetKind;
			renderTargets();
			renderPreview();
		},
		setCampaignBrewContent (content) {
			if (isRetryPending) return;
			catalogLoader.setCampaignBrewContent(content);
			if (["catalog", "campaign_item"].includes(activeSourceKind)) {
				if (sourceKind.value === "campaign_item" || selectedItem?.sourceKind === "campaign_item") clearSelection();
				void renderResults();
			}
		},
		setEvents (nextEvents) {
			if (isRetryPending) return;
			currentEvents = nextEvents;
			if (activeSourceKind === "recent" || activeSourceKind === "catalog") void renderResults();
		},
		setPartyInventory (nextPartyInventory) {
			if (isRetryPending) return;
			currentPartyInventory = nextPartyInventory;
			if (activeSourceKind === "party_inventory") {
				const refreshedSelection = selectedItem?.sourceKind === "party_inventory"
					? buildStashAwardItems(currentPartyInventory).find(item => item.entryId === selectedItem.entryId)
					: null;
				if (refreshedSelection) {
					selectedItem = refreshedSelection;
					selectionKey.value = `${selectedItem.sourceKind}:${selectedItem.entryId}`;
					selectionSummary.textContent = `Selected: ${selectedItem.name} · ${selectedItem.source} · ${selectedItem.availableQuantity} in the party stash`;
					renderPreview();
				} else {
					clearSelection();
				}
				void renderResults();
			}
		},
		setPending (isPendingNxt, {isRetry = false} = {}) {
			isPending = !!isPendingNxt;
			isRetryPending = isPending && isRetry;
			form._hubItemAwardRetryPending = isRetryPending;
			submit.textContent = isRetry ? "Retry previous award" : submitDefaultText;
			if (isPending) {
				if (isRetry) submit.disabled = false;
				applyPendingControlState();
				return;
			}
			restorePendingControlStates();
			renderPreview();
		},
		setTargets (nextTargets) {
			if (isRetryPending) return;
			currentTargets = nextTargets;
			renderTargets();
		},
	};
}

function applyCampaignRoleLayout ({campaign, characters}) {
	const isDm = ["dm", "co_dm"].includes(campaign.role);
	const canPlay = ["dm", "co_dm", "player"].includes(campaign.role);
	const isSpectator = campaign.role === "spectator";
	const content = document.getElementById("campaign-content");
	if (content) content.dataset.campaignRole = campaign.role;

	const title = document.getElementById("campaign-character-title");
	const description = document.getElementById("campaign-character-description");
	const guidance = document.getElementById("campaign-role-guidance");
	if (isDm) {
		if (title) title.textContent = "Live character roster";
		if (description) description.textContent = "Open any campaign character or continue into the live DM workspace.";
		if (guidance) guidance.textContent = "Lead the session in the DM workspace. Return here for requests, shared supplies, and setup health.";
	} else {
		if (title) title.textContent = "My characters";
		if (description) description.textContent = "Your cloud characters for this campaign. Local originals remain independent.";
		if (guidance) {
			guidance.textContent = isSpectator
				? "Follow party readiness and recent activity. Gameplay and management controls stay read only."
				: "Continue on your character sheet, respond to requests, or share something with the party.";
		}
	}

	setHidden(document.getElementById("campaign-characters-panel"), isSpectator);
	setHidden(document.getElementById("campaign-party-panel"), isDm);
	setHidden(document.getElementById("campaign-workbench"), !canPlay);
	setHidden(document.getElementById("campaign-shared-actions"), !canPlay);
	setHidden(document.getElementById("campaign-action-form"), !isDm);
	setHidden(document.getElementById("campaign-jump-effect"), !isDm);
	setHidden(document.getElementById("campaign-jump-transfer"), !canPlay);
	setHidden(document.getElementById("campaign-dm-grants"), !isDm);
	setHidden(document.getElementById("campaign-content-managed-note"), isDm);
	setHidden(document.getElementById("campaign-open-dm-screen"), !isDm);
	setHidden(document.getElementById("campaign-upload-local"), !canPlay);
	setHidden(document.getElementById("campaign-local-character-actions"), !canPlay);
	// Mirrors the server's POST /api/characters campaign rule (dm, co_dm, player in an active campaign); the
	// server still decides. The sheet re-checks the role and fails closed until the campaign's rules are installed.
	const createCharacter = document.getElementById("campaign-create-character");
	if (createCharacter) createCharacter.href = `charactersheet.html?hubCampaign=${encodeURIComponent(campaign.id)}&hubAction=create`;
	setHidden(createCharacter, !canPlay || campaign.status !== "active");
	setHidden(document.getElementById("campaign-bring-existing"), !canPlay || campaign.status !== "active");
	setHidden(document.getElementById("campaign-character-entry"), !canPlay || campaign.status !== "active");

	const primaryCharacter = document.getElementById("campaign-open-primary-character");
	const characterSetup = document.getElementById("campaign-open-character-setup");
	const readonlyPrimary = document.getElementById("campaign-primary-readonly");
	const playerCharacters = campaign.status === "active" && campaign.role === "player" ? characters : [];
	const primaryPlayerCharacter = playerCharacters.length === 1 ? playerCharacters[0] : null;
	if (primaryCharacter && primaryPlayerCharacter) {
		primaryCharacter.href = `charactersheet.html?id=${encodeURIComponent(primaryPlayerCharacter.id)}&hubCampaign=${encodeURIComponent(campaign.id)}`;
		primaryCharacter.textContent = `Open ${getCharacterName(primaryPlayerCharacter)}`;
	}
	if (characterSetup && playerCharacters.length !== 1) {
		const hasCharacterChoices = playerCharacters.length > 1;
		characterSetup.href = hasCharacterChoices
			? "#campaign-character-list"
			: `charactersheet.html?hubCampaign=${encodeURIComponent(campaign.id)}&hubAction=create`;
		characterSetup.textContent = hasCharacterChoices ? "Choose a character" : "Create character in this campaign";
	}
	setHidden(primaryCharacter, !primaryPlayerCharacter);
	setHidden(characterSetup, campaign.status !== "active" || campaign.role !== "player" || playerCharacters.length === 1);
	setHidden(readonlyPrimary, !isSpectator && campaign.status === "active");

	const workbenchDescription = document.getElementById("campaign-workbench-description");
	if (workbenchDescription) {
		workbenchDescription.textContent = isDm
			? "Effects, transfers, XP, and item awards"
			: "Item and currency transfers";
	}
}

function initCampaignWorkbenchLinks () {
	for (const [linkId, targetId] of [
		["campaign-jump-effect", "campaign-action-form"],
		["campaign-jump-transfer", "campaign-transfer-form"],
	]) {
		document.getElementById(linkId)?.addEventListener("click", () => {
			const workbench = document.getElementById("campaign-workbench");
			if (workbench) workbench.open = true;
			requestAnimationFrame(() => document.getElementById(targetId)?.querySelector("select, input, button")?.focus());
		});
	}

	document.getElementById("campaign-open-character-setup")?.addEventListener("click", event => {
		const href = event.currentTarget.getAttribute("href") || "";
		if (!href.startsWith("#")) return;
		const targetId = href.slice(1);
		if (!targetId) return;
		requestAnimationFrame(() => {
			const target = document.getElementById(targetId);
			(target?.matches("[tabindex], button, a, input, select, textarea") ? target : target?.querySelector("a, button, input, select, textarea"))?.focus();
		});
	});
}

function setFormStatus ({formId, message = "", isError = false}) {
	const status = document.getElementById(`${formId}-status`);
	if (!status) return;
	status.textContent = message;
	status.classList.toggle("hub-inline-status--error", isError);
}

function applyTransferRefreshRecoverySuccess ({form}) {
	if (!form?.isConnected || !form._hubTransferRefreshRecovery || isCampaignReloadRequired) return false;
	delete form._hubTransferRefreshRecovery;
	const submit = form.querySelector("button[type='submit']");
	if (submit) submit.disabled = false;
	setFormStatus({
		formId: "campaign-transfer-form",
		message: "Latest balances loaded. You can send another transfer.",
	});
	return true;
}

function setTransferRefreshFailure ({form, message, pRetry}) {
	const status = document.getElementById("campaign-transfer-form-status");
	if (!form?.isConnected) return;
	const submit = form?.querySelector("button[type='submit']");
	if (!status || !submit) return;
	submit.disabled = true;
	status.classList.add("hub-inline-status--error");
	status.replaceChildren(document.createTextNode(isCampaignReloadRequired ? message : `${message} `));
	if (isCampaignReloadRequired) {
		delete form._hubTransferRefreshRecovery;
		return;
	}
	form._hubTransferRefreshRecovery = {message, pRetry};
	const retry = document.createElement("button");
	retry.type = "button";
	retry.className = "hub-button hub-button--inline";
	retry.textContent = "Retry latest balances";
	retry.dataset.hubProjectionRecoveryControl = "true";
	retry.addEventListener("click", async () => {
		if (isCampaignReloadRequired) return;
		retry.disabled = true;
		retry.textContent = "Retrying...";
		try {
			const result = await pRetry();
			if (!form.isConnected || isCampaignReloadRequired) return;
			if (result?.isFenced) {
				setTransferRefreshFailure({form, message, pRetry});
				return;
			}
			applyTransferRefreshRecoverySuccess({form});
		} catch {
			if (!form.isConnected || isCampaignReloadRequired) return;
			setTransferRefreshFailure({form, message, pRetry});
		}
	});
	status.append(retry);
}

function setTransferProposalReplayExpired ({
	form,
	proposalRef,
	proposalRequest,
	pRefresh,
	message = "This transfer retry is too old to replay safely.",
}) {
	const status = document.getElementById("campaign-transfer-form-status");
	const submit = form?.querySelector("button[type='submit']");
	if (!status || !submit) return;
	submit.disabled = true;
	status.classList.add("hub-inline-status--error");
	status.replaceChildren(document.createTextNode(isCampaignReloadRequired ? message : `${message} `));
	if (isCampaignReloadRequired) return;
	const refresh = document.createElement("button");
	refresh.type = "button";
	refresh.className = "hub-button hub-button--inline";
	refresh.textContent = "Refresh latest balances";
	refresh.addEventListener("click", async () => {
		if (isCampaignReloadRequired) return;
		refresh.disabled = true;
		refresh.textContent = "Refreshing...";
		try {
			const refreshResult = await pRefresh();
			if (isCampaignReloadRequired) return;
			if (refreshResult?.isFenced || !Array.isArray(refreshResult?.transfers)) {
				throw new HubApiError({code: "TRANSFER_REFRESH_FAILED", status: 0});
			}
			const reconciliation = HubTransferProposalDrafts.reconcileExpiredProposal({
				proposalRequest,
				transfers: refreshResult.transfers,
			});
			if (reconciliation.state === "ambiguous") {
				setTransferProposalReplayExpired({
					form,
					proposalRef,
					proposalRequest,
					pRefresh,
					message: "Multiple matching pending transfers were found. This request remains locked to prevent a duplicate; resolve them in the transfer inbox.",
				});
				return;
			}
			if (reconciliation.state === "pending") {
				setTransferProposalReplayExpired({
					form,
					proposalRef,
					proposalRequest,
					pRefresh,
					message: "The original transfer was found and is still pending. Resolve or cancel it in the transfer inbox before starting another.",
				});
				return;
			}

			transferProposalDrafts.clear({...proposalRef, idempotencyKey: proposalRequest.idempotencyKey});
			form._hubMutationKey = null;
			form._hubMutationFingerprint = null;
			setTransferProposalControls({form, isLocked: false});
			submit.textContent = "Submit transfer";
			submit.disabled = !document.getElementById("campaign-transfer-source")?.options.length;
			const terminalMessages = {
				committed: "The original transfer completed. Latest balances are loaded.",
				rejected: "The original transfer was rejected. Latest balances are loaded.",
				cancelled: "The original transfer was cancelled. Latest balances are loaded.",
				expired: "The original transfer expired. Latest balances are loaded.",
			};
			setFormStatus({
				formId: "campaign-transfer-form",
				message: terminalMessages[reconciliation.transfer?.status]
					|| "No matching transfer was found. Latest balances are loaded; inspect the destination before starting another.",
			});
		} catch {
			if (isCampaignReloadRequired) return;
			setTransferProposalReplayExpired({
				form,
				proposalRef,
				proposalRequest,
				pRefresh,
				message: "The transfer outcome and latest balances could not be confirmed. Retry the state refresh; this request remains locked.",
			});
		}
	});
	status.append(refresh);
}

function setTransferInboxRefreshFailure ({controls, meta, message, pRetry, isResolutionKnown, pendingDecision = null}) {
	meta.textContent = message;
	const decisionButtons = [...controls.querySelectorAll("[data-transfer-decision]")];
	const priorRetry = controls.querySelector("[data-transfer-refresh-retry]");
	priorRetry?.remove();
	if (isCampaignReloadRequired) {
		for (const button of decisionButtons) button.disabled = true;
		return;
	}
	const retry = document.createElement("button");
	retry.type = "button";
	retry.className = "hub-button hub-button--inline";
	retry.textContent = "Retry inbox refresh";
	retry.dataset.transferRefreshRetry = "true";
	retry.addEventListener("click", async () => {
		if (isCampaignReloadRequired) return;
		for (const control of controls.querySelectorAll("button")) control.disabled = true;
		retry.textContent = "Refreshing...";
		try {
			const result = await pRetry();
			if (isCampaignReloadRequired || result?.isFenced) return;
			renderError("");
		} catch (error) {
			renderError(error);
			if (isCampaignReloadRequired) return;
			setTransferInboxRefreshFailure({controls, meta, message, pRetry, isResolutionKnown, pendingDecision});
		}
	});
	if (isResolutionKnown) controls.replaceChildren(retry);
	else {
		for (const button of decisionButtons) button.disabled = button.dataset.transferDecision !== pendingDecision;
		controls.append(retry);
	}
	const list = document.getElementById("campaign-pending-transfers");
	if (list?.isConnected) {
		list._hubTransferInboxRecovery = {meta, controls};
		renderTransferInboxRecovery(list);
	}
}

function renderTransferInboxRecovery (list = document.getElementById("campaign-pending-transfers")) {
	const recovery = list?._hubTransferInboxRecovery;
	if (!list?.isConnected || !recovery) return false;
	const row = document.createElement("div");
	row.className = "hub-data-row";
	const main = document.createElement("span");
	main.className = "hub-data-row__main";
	main.append(recovery.meta);
	row.append(main, recovery.controls);
	list.replaceChildren(row);
	setHidden(document.getElementById("campaign-pending-transfers-empty"), true);
	updateInboxCount({kind: "transfers", count: 1});
	return true;
}

function setFormAvailability ({formId, isAvailable, message}) {
	const form = document.getElementById(formId);
	if (!form) return;
	for (const button of form.querySelectorAll("button[type='submit']")) button.disabled = !isAvailable;
	if (!isAvailable) setFormStatus({formId, message});
}

const PROJECTION_REFRESH_SUBMIT_TITLE = "Campaign data is refreshing. You can submit again when it finishes.";
const PROJECTION_REFRESH_STATUS = "Refreshing campaign data. You can submit again when it finishes.";

// A concealed form's controls are disabled, and a click that lands on one does nothing, so mark the form and
// explain the wait instead of leaving an unexplained, inert submit button.
function setProjectionRefreshNotice ({form, isRefreshing}) {
	const status = form.id ? document.getElementById(`${form.id}-status`) : null;
	if (isRefreshing) {
		form.setAttribute("data-hub-projection-refreshing", "true");
		for (const button of form.querySelectorAll("button[type='submit']")) {
			if (!("_hubProjectionTitle" in button)) button._hubProjectionTitle = button.getAttribute("title");
			button.setAttribute("title", PROJECTION_REFRESH_SUBMIT_TITLE);
		}
		if (status && !status.textContent) {
			status.textContent = PROJECTION_REFRESH_STATUS;
			status.dataset.hubProjectionRefreshNotice = "true";
		}
		return;
	}
	form.removeAttribute("data-hub-projection-refreshing");
	for (const button of form.querySelectorAll("button[type='submit']")) {
		if (!("_hubProjectionTitle" in button)) continue;
		if (button._hubProjectionTitle == null) button.removeAttribute("title");
		else button.setAttribute("title", button._hubProjectionTitle);
		delete button._hubProjectionTitle;
	}
	if (status?.dataset.hubProjectionRefreshNotice) {
		if (status.textContent === PROJECTION_REFRESH_STATUS) status.textContent = "";
		delete status.dataset.hubProjectionRefreshNotice;
	}
}

function setProjectionFormControlsConcealed ({form, isConcealed}) {
	if (!form) return;
	if (isConcealed) {
		setProjectionRefreshNotice({form, isRefreshing: true});
		if (!form._hubProjectionControlStates) form._hubProjectionControlStates = new Map();
		if (form.contains(document.activeElement)) form._hubProjectionFocusedControl = document.activeElement;
		for (const control of form.querySelectorAll("button, input, select, textarea")) {
			concealProjectionFormControl({
				control,
				controlStates: form._hubProjectionControlStates,
				mutationControlStates: form._hubMutationControlStates,
				isCampaignReloadRequired,
			});
		}
		return;
	}
	setProjectionRefreshNotice({form, isRefreshing: false});
	if (isCampaignReloadRequired) return;
	const focusedControl = form._hubProjectionFocusedControl;
	const deferredControlRestores = [...(form._hubProjectionControlRestores || [])];
	for (const [control, wasDisabled] of form._hubProjectionControlStates || []) {
		if (control.isConnected) control.disabled = wasDisabled;
	}
	delete form._hubProjectionControlStates;
	delete form._hubProjectionFocusedControl;
	delete form._hubProjectionControlRestores;
	for (const fnRestore of deferredControlRestores) fnRestore();
	if (
		focusedControl?.isConnected
		&& !focusedControl.disabled
		&& [document.body, focusedControl].includes(document.activeElement)
	) focusedControl.focus({preventScroll: true});
}

function getCampaignTransferDraft () {
	const getValue = id => document.getElementById(id)?.value || "";
	return {
		source: getValue("campaign-transfer-source"),
		target: getValue("campaign-transfer-target"),
		item: getValue("campaign-transfer-entry"),
		quantity: getValue("campaign-transfer-quantity"),
		currency: Object.fromEntries(CURRENCY_TYPES.map(type => [type, getValue(`campaign-transfer-${type}`)])),
	};
}

function captureCampaignTransferDraft () {
	const form = document.getElementById("campaign-transfer-form");
	if (!form || form._hubProjectionTransferDraft) return;
	form._hubProjectionTransferDraft = getCampaignTransferDraft();
}

function updateCapturedCampaignTransferDraft ({form, control}) {
	const draft = form?._hubProjectionTransferDraft;
	if (!draft) return;
	const currencyType = CURRENCY_TYPES.find(type => control.id === `campaign-transfer-${type}`);
	if (currencyType) {
		draft.currency[currencyType] = control.value;
		return;
	}
	if (control.id === "campaign-transfer-source") {
		draft.source = control.value;
		draft.item = document.getElementById("campaign-transfer-entry")?.value || "";
		draft.quantity = document.getElementById("campaign-transfer-quantity")?.value || "";
	} else if (control.id === "campaign-transfer-target") draft.target = control.value;
	else if (control.id === "campaign-transfer-entry") {
		draft.item = control.value;
		draft.quantity = document.getElementById("campaign-transfer-quantity")?.value || "";
	} else if (control.id === "campaign-transfer-quantity") draft.quantity = control.value;
}

function renderAccountDeletionPending (deletion) {
	setHidden(document.getElementById("hub-account-active"), true);
	setHidden(document.getElementById("hub-account-deletion-pending"), false);
	const deadline = document.getElementById("hub-deletion-deadline");
	if (deadline) deadline.textContent = `Your account is frozen and scheduled for deletion after ${getDateLabel(deletion.purgeAfter)}. Re-authenticate before then to cancel.`;
}

async function pRenderAccountSessions () {
	const list = document.getElementById("hub-session-list");
	if (!list) return;
	const sessions = await api.pListSessions();
	list.replaceChildren(...sessions.map(session => {
		const row = document.createElement("div");
		row.className = "hub-data-row";
		const main = document.createElement("div");
		main.className = "hub-data-row__main";
		const name = document.createElement("span");
		name.textContent = session.isCurrent ? "This device" : (session.userAgent || "Unknown device");
		const meta = document.createElement("span");
		meta.className = "hub-data-row__meta";
		meta.textContent = `${session.revokedAt ? "Revoked" : "Active"} · Last seen ${getDateLabel(session.lastSeenAt)}`;
		main.append(name, meta);
		row.append(main);
		if (!session.isCurrent && !session.revokedAt) {
			const button = document.createElement("button");
			button.type = "button";
			button.className = "hub-button";
			button.textContent = "Sign out";
			button.addEventListener("click", async () => {
				button.disabled = true;
				try {
					await api.pRevokeSession({sessionId: session.id, idempotencyKey: crypto.randomUUID()});
					await pRenderAccountSessions();
				} catch (error) {
					if (!isCampaignReloadRequired) renderError(error);
					button.disabled = false;
				}
			});
			row.append(button);
		}
		return row;
	}));
}

function setIdentityStatus (message, {isError = false} = {}) {
	const status = document.getElementById("hub-identity-status");
	if (!status) return;
	status.textContent = message;
	status.classList.toggle("hub-inline-status--error", isError);
}

function getUnlinkBlockMessage (reason) {
	switch (reason) {
		case "REAUTHENTICATION_IDENTITY_CONFLICT": return "Reauthenticate with a different method before unlinking this one.";
		case "LAST_IDENTITY_PROTECTED": return "Your only sign-in method is protected.";
		case "IDENTITY_RETENTION_REQUIRED": return "A required recovery provider must stay linked.";
		case "ACCOUNT_LIFECYCLE_BLOCKED": return "Identity changes are unavailable while account deletion is pending.";
		default: return "This sign-in method cannot be unlinked.";
	}
}

async function pUnlinkAccountIdentityWithRecovery ({identityId}) {
	const request = pendingIdentityUnlinks.get(identityId) || {
		identityId,
		idempotencyKey: crypto.randomUUID(),
	};
	pendingIdentityUnlinks.set(identityId, request);
	let lastError = null;
	let hasRefreshedSession = false;
	for (let attempt = 0; attempt < 3; attempt++) {
		try {
			const result = await api.pUnlinkAccountIdentity(request);
			pendingIdentityUnlinks.delete(identityId);
			return result;
		} catch (error) {
			lastError = error;
			if (error?.code === "INVALID_CSRF" && !hasRefreshedSession) {
				const session = await api.pGetSession();
				if (session.signedIn) {
					hasRefreshedSession = true;
					continue;
				}
			}
			if (isMutationOutcomeUncertain(error) && attempt === 0) continue;
			if (
				!isMutationOutcomeUncertain(error)
				&& !["AUTH_REQUIRED", "INVALID_CSRF"].includes(error?.code)
			) pendingIdentityUnlinks.delete(identityId);
			break;
		}
	}
	throw lastError;
}

async function pCreateIdentityLinkIntentWithRecovery ({provider}) {
	const request = pendingIdentityLinks.get(provider) || {
		provider,
		returnTo: "/hub.html?identityNotice=linked",
		idempotencyKey: crypto.randomUUID(),
	};
	pendingIdentityLinks.set(provider, request);
	let lastError = null;
	let hasRefreshedSession = false;
	for (let attempt = 0; attempt < 3; attempt++) {
		try {
			return await api.pCreateIdentityLinkIntent(request);
		} catch (error) {
			lastError = error;
			if (error?.code === "INVALID_CSRF" && !hasRefreshedSession) {
				const session = await api.pGetSession();
				if (session.signedIn) {
					hasRefreshedSession = true;
					continue;
				}
			}
			if (isMutationOutcomeUncertain(error) && attempt === 0) continue;
			if (
				!isMutationOutcomeUncertain(error)
				&& !["AUTH_REQUIRED", "INVALID_CSRF"].includes(error?.code)
			) pendingIdentityLinks.delete(provider);
			break;
		}
	}
	throw lastError;
}

async function pRenderAccountReauthentication ({
	session,
	containerId,
	buttonsId,
	descriptionId = null,
	description = null,
	eligibleProviderSlugs = null,
	returnTo = getAccountReauthenticationReturnTo(),
	metadata = null,
	trigger = "initial",
}) {
	const container = document.getElementById(containerId);
	if (!container) return;
	if (descriptionId && description) {
		const descriptionElement = document.getElementById(descriptionId);
		if (descriptionElement) descriptionElement.textContent = description;
	}
	const providers = await pRenderReauthenticationControls({
		session,
		containerId,
		buttonsId,
		statusId: containerId === "hub-deletion-reauth"
			? "hub-deletion-reauth-status"
			: "hub-account-reauth-status",
		returnTo,
		eligibleProviderSlugs,
		metadata,
	});
	const {setHubAccountReauthenticationPanelVisibility} = await import("./hub-auth-providers.js");
	setHubAccountReauthenticationPanelVisibility({container, providers, trigger});
}

async function pShowAccountReauthentication ({
	session,
	identities = null,
	excludedIdentityId = null,
	description,
	returnTo = getAccountReauthenticationReturnTo(),
	trigger = "manual",
}) {
	const eligibleProviderSlugs = identities == null
		? session.reauthenticationProviders || []
		: [...new Set(
			identities
				.filter(identity => identity.id !== excludedIdentityId && identity.providerStatus === "available")
				.map(identity => identity.provider),
		)];
	await pRenderAccountReauthentication({
		session,
		containerId: "hub-account-reauth",
		buttonsId: "hub-account-reauth-buttons",
		descriptionId: "hub-account-reauth-description",
		description,
		eligibleProviderSlugs,
		returnTo,
		trigger,
	});
	document.getElementById("hub-account-reauth")?.scrollIntoView({behavior: "smooth", block: "nearest"});
}

async function pRenderAccountIdentities ({
	session,
	identities: suppliedIdentities = null,
	metadata: suppliedMetadata = null,
}) {
	const section = document.getElementById("hub-sign-in-methods");
	const list = document.getElementById("hub-identity-list");
	if (!section || !list) return;
	const isEnabled = session.capabilities?.includes(HUB_CAPABILITY_ACCOUNT_IDENTITY_LINKING);
	setHidden(section, false);
	const description = document.getElementById("hub-sign-in-methods-description");
	const showReauthentication = document.getElementById("hub-show-account-reauth");
	if (!isEnabled) {
		if (description) description.textContent = "Reauthenticate for sensitive account changes. Identity linking is not enabled.";
		list.replaceChildren();
		if (showReauthentication) {
			showReauthentication.onclick = () => pShowAccountReauthentication({
				session,
				description: "Choose a linked sign-in method to refresh account-security access for five minutes.",
			}).catch(error => renderError(error));
		}
		await pRenderAccountReauthentication({
			session,
			containerId: "hub-account-reauth",
			buttonsId: "hub-account-reauth-buttons",
		});
		return {identities: [], metadata: null};
	}
	if (description) description.textContent = "Link another provider for account access. Identity changes sign out every existing device.";
	const [identities, metadata] = suppliedIdentities
		? [suppliedIdentities, suppliedMetadata || _accountProviderMetadata]
		: await Promise.all([
			api.pListAccountIdentities(),
			api.pGetMeta(),
		]);
	if (!metadata) throw new HubApiError({code: "RESPONSE_INVALID", status: 200});
	_accountProviderMetadata = metadata;
	const providers = metadata.authProviders || [];
	const linkedProviders = new Set(identities.map(identity => identity.provider));
	if (showReauthentication) {
		showReauthentication.onclick = () => pShowAccountReauthentication({
			session,
			identities,
			description: "Choose a linked sign-in method to refresh account-security access for five minutes.",
		}).catch(error => renderError(error));
	}
	await pRenderAccountReauthentication({
		session,
		containerId: "hub-account-reauth",
		buttonsId: "hub-account-reauth-buttons",
		eligibleProviderSlugs: [...new Set(
			identities
				.filter(identity => identity.providerStatus === "available")
				.map(identity => identity.provider),
		)],
		metadata,
	});
	const rows = identities.map(identity => {
		const provider = providers.find(candidate => candidate.slug === identity.provider);
		const row = document.createElement("div");
		row.className = "hub-data-row";
		const main = document.createElement("div");
		main.className = "hub-data-row__main";
		const name = document.createElement("span");
		name.className = "hub-data-row__name";
		name.textContent = provider?.label || identity.provider;
		const meta = document.createElement("span");
		meta.className = "hub-data-row__meta";
		const presentation = identity.displayName || identity.handle || "Linked identity";
		const status = identity.providerStatus === "available" ? "Available" : "Provider disabled";
		meta.textContent = `${presentation} · ${status}${identity.isCurrentSessionIdentity ? " · Current session" : ""}`;
		main.append(name, meta);
		const controls = document.createElement("div");
		controls.className = "hub-data-row__controls";
		const button = document.createElement("button");
		button.type = "button";
		button.className = "hub-button hub-button--danger";
		button.textContent = "Unlink";
		button.disabled = !identity.canUnlink;
		if (!identity.canUnlink) button.title = getUnlinkBlockMessage(identity.unlinkBlockedReason);
		button.addEventListener("click", async () => {
			button.disabled = true;
			setIdentityStatus("");
			let result;
			try {
				result = await pUnlinkAccountIdentityWithRecovery({identityId: identity.id});
			} catch (error) {
				if (["REAUTHENTICATION_REQUIRED", "REAUTHENTICATION_IDENTITY_CONFLICT"].includes(error?.code)) {
					setIdentityStatus(getErrorMessage(error), {isError: true});
					await pShowAccountReauthentication({
						session,
						identities,
						excludedIdentityId: identity.id,
						description: "Use a different linked sign-in method, then return here to unlink this one.",
						trigger: "unlink-required",
					});
				} else setIdentityStatus(getErrorMessage(error), {isError: true});
				button.disabled = !identity.canUnlink;
				return;
			}
			const successMessage = result.otherDevicesSignedOut
				? "Sign-in method removed. Every other device was signed out."
				: "Sign-in method removed. Your session was refreshed.";
			setIdentityStatus(successMessage);
			let isRefreshFailed = false;
			for (const pRefresh of [
				() => pRenderAccountIdentities({
					session,
					identities: result.identities,
					metadata,
				}),
				() => pRenderAccountSessions(),
			]) {
				try {
					await pRefresh();
				} catch {
					isRefreshFailed = true;
				}
			}
			if (isRefreshFailed) {
				setIdentityStatus(`${successMessage} Reload to refresh the device list.`, {isError: true});
			}
		});
		controls.append(button);
		row.append(main, controls);
		return row;
	});
	for (const provider of providers) {
		if (linkedProviders.has(provider.slug)) continue;
		const row = document.createElement("div");
		row.className = "hub-data-row";
		const main = document.createElement("div");
		main.className = "hub-data-row__main";
		const name = document.createElement("span");
		name.className = "hub-data-row__name";
		name.textContent = provider.label;
		const meta = document.createElement("span");
		meta.className = "hub-data-row__meta";
		meta.textContent = provider.status === "available" ? "Not linked" : "Provider disabled";
		main.append(name, meta);
		const controls = document.createElement("div");
		controls.className = "hub-data-row__controls";
		const button = document.createElement("button");
		button.type = "button";
		button.className = "hub-button hub-button--primary";
		button.textContent = `Link ${provider.label}`;
		button.dataset.hubLinkProvider = provider.slug;
		button.disabled = provider.status !== "available";
		button.addEventListener("click", async () => {
			button.disabled = true;
			setIdentityStatus("");
			try {
				const result = await pCreateIdentityLinkIntentWithRecovery({provider: provider.slug});
				window.location.assign(result.authorizationUrl);
				pendingIdentityLinks.delete(provider.slug);
			} catch (error) {
				if (error?.code === "REAUTHENTICATION_REQUIRED") {
					sessionStorage.setItem(
						HUB_PENDING_IDENTITY_LINK_REAUTHENTICATION_STORAGE_KEY,
						JSON.stringify(createPendingIdentityLinkReauthenticationIntent({provider: provider.slug})),
					);
					setIdentityStatus("Reauthenticate before linking another sign-in provider.", {isError: true});
					await pShowAccountReauthentication({
						session,
						identities,
						description: `Reauthenticate with a linked method, then return here to link ${provider.label}.`,
						trigger: "link-required",
					});
				} else setIdentityStatus(getErrorMessage(error), {isError: true});
				button.disabled = provider.status !== "available";
			}
		});
		controls.append(button);
		row.append(main, controls);
		rows.push(row);
	}
	list.replaceChildren(...rows);
	const notice = new URLSearchParams(window.location.search).get("identityNotice");
	if (notice === "linked") {
		setIdentityStatus("Sign-in method linked. Every previous device was signed out.");
		history.replaceState(null, "", "/hub.html");
	}
	return {identities, metadata};
}

function handleAccountReauthenticationCompletion ({accountAction, identities, metadata}) {
	if (accountAction !== "reauthenticated") return;
	const rawIntent = sessionStorage.getItem(HUB_PENDING_IDENTITY_LINK_REAUTHENTICATION_STORAGE_KEY);
	sessionStorage.removeItem(HUB_PENDING_IDENTITY_LINK_REAUTHENTICATION_STORAGE_KEY);
	const pendingLinkProvider = resolvePendingIdentityLinkReauthenticationIntent({
		rawIntent,
		providers: metadata?.authProviders || [],
		linkedProviderSlugs: identities.map(identity => identity.provider),
	});
	setHidden(document.getElementById("hub-account-reauth"), true);
	if (pendingLinkProvider) {
		const linkButton = [...document.querySelectorAll("[data-hub-link-provider]")]
			.find(button => button.dataset.hubLinkProvider === pendingLinkProvider.provider);
		if (linkButton) {
			setIdentityStatus(`Reauthentication complete. Choose Link ${pendingLinkProvider.label} again to continue.`);
			window.history.replaceState(null, "", "/hub.html");
			linkButton.focus();
			return;
		}
	}
	setIdentityStatus("Reauthentication complete. Sensitive account changes are available for five minutes.");
	window.history.replaceState(null, "", "/hub.html");
}

function hasAccountEntitlement (session, entitlement) {
	return Array.isArray(session?.entitlements) && session.entitlements.includes(entitlement);
}

function renderCampaignCreationEntitlement ({session}) {
	const isEntitlementCapabilityEnabled = session?.capabilities?.includes(HUB_CAPABILITY_ACCOUNT_ENTITLEMENTS);
	const canCreate = !isEntitlementCapabilityEnabled || hasAccountEntitlement(session, "campaign:create");
	setHidden(document.getElementById("hub-create-form"), !canCreate);
	setHidden(document.getElementById("hub-create-not-entitled"), canCreate);
	return canCreate;
}

function setOperatorStatus (message, {isError = false} = {}) {
	const status = document.getElementById("hub-operator-status");
	if (!status) return;
	status.textContent = message;
	status.classList.toggle("hub-inline-status--error", isError);
}

function setAccountReauthenticationStatus (message, {isError = false, statusId = "hub-account-reauth-status"} = {}) {
	const status = document.getElementById(statusId);
	if (!status) return;
	status.textContent = message;
	status.classList.toggle("hub-inline-status--error", isError);
}

async function pGetEligibleReauthenticationProviders ({
	session,
	eligibleProviderSlugs = null,
	metadata = null,
}) {
	const resolvedMetadata = metadata || await api.pGetMeta();
	const eligibleProviders = new Set(eligibleProviderSlugs || session.reauthenticationProviders || []);
	return (resolvedMetadata.authProviders || []).filter(provider =>
		provider.status === "available"
		&& eligibleProviders.has(provider.slug),
	);
}

async function pStartAccountReauthentication ({provider, returnTo, fnSetStatus, button = null}) {
	if (button) button.disabled = true;
	fnSetStatus(`Opening ${provider.label} reauthentication...`);
	try {
		const result = await api.pStartReauthentication({
			provider: provider.slug,
			returnTo,
		});
		window.location.assign(result.authorizationUrl);
	} catch (error) {
		fnSetStatus(getErrorMessage(error), {isError: true});
		if (button) button.disabled = false;
	}
}

async function pRenderReauthenticationControls ({
	session,
	containerId,
	buttonsId = null,
	statusId,
	returnTo = getAccountReauthenticationReturnTo(),
	eligibleProviderSlugs = null,
	metadata = null,
	fnSetStatus = (message, options) => setAccountReauthenticationStatus(message, {...options, statusId}),
}) {
	const container = document.getElementById(containerId);
	const buttons = buttonsId ? document.getElementById(buttonsId) : container;
	if (!container || !buttons) return [];
	const providers = await pGetEligibleReauthenticationProviders({session, eligibleProviderSlugs, metadata});
	if (!providers.length) {
		fnSetStatus("No linked sign-in provider is currently available for reauthentication.", {isError: true});
	}
	buttons.replaceChildren(...providers.map(provider => {
		const button = document.createElement("button");
		button.type = "button";
		button.className = "hub-button";
		button.textContent = `Reauthenticate with ${provider.label}`;
		button.addEventListener("click", () => pStartAccountReauthentication({
			provider,
			returnTo,
			fnSetStatus,
			button,
		}));
		return button;
	}));
	return providers;
}

async function pRenderOperatorAccounts () {
	const list = document.getElementById("hub-operator-account-list");
	if (!list) return;
	const accounts = await api.pListOperatorAccounts();
	list.replaceChildren(...accounts.map(account => {
		const entitlements = new Set(account.entitlements || []);
		const hasCreator = entitlements.has("campaign:create");
		const row = document.createElement("div");
		row.className = "hub-data-row";
		const main = document.createElement("div");
		main.className = "hub-data-row__main";
		const name = document.createElement("span");
		name.className = "hub-data-row__name";
		name.textContent = account.displayName;
		const meta = document.createElement("span");
		meta.className = "hub-data-row__meta";
		meta.textContent = `${hasCreator ? "Campaign creation enabled" : "Campaign creation disabled"} · Account ${account.id}`;
		main.append(name, meta);
		const controls = document.createElement("div");
		controls.className = "hub-data-row__controls";
		const button = document.createElement("button");
		button.type = "button";
		button.className = hasCreator ? "hub-button hub-button--danger" : "hub-button hub-button--primary";
		button.textContent = hasCreator ? "Revoke creator" : "Grant creator";
		button.addEventListener("click", async () => {
			button.disabled = true;
			setOperatorStatus("");
			try {
				const request = {
					accountId: account.id,
					entitlement: "campaign:create",
					idempotencyKey: crypto.randomUUID(),
				};
				if (hasCreator) await api.pRevokeAccountEntitlement(request);
				else await api.pGrantAccountEntitlement(request);
				setOperatorStatus(`${account.displayName}'s creator access was ${hasCreator ? "revoked" : "granted"}.`);
				await pRenderOperatorAccounts();
			} catch (error) {
				setOperatorStatus(getErrorMessage(error), {isError: true});
				if (error?.code === "REAUTHENTICATION_REQUIRED") {
					await pShowAccountReauthentication({
						session: await api.pGetSession(),
						description: "Reauthenticate with a linked sign-in method, then retry this creator-access change.",
						trigger: "operator-required",
					});
				}
				button.disabled = false;
			}
		});
		controls.append(button);
		row.append(main, controls);
		return row;
	}));
}

async function pInitOperatorPanel ({session}) {
	const panel = document.getElementById("hub-operator-panel");
	const isEnabled = session?.capabilities?.includes(HUB_CAPABILITY_ACCOUNT_ENTITLEMENTS);
	const isOperator = hasAccountEntitlement(session, "platform:operate");
	setHidden(panel, !(isEnabled && isOperator));
	if (!(isEnabled && isOperator)) return;
	// Older servers omit the flag; they keep the probe and learn freshness from REAUTHENTICATION_REQUIRED.
	if (session.isRecentlyReauthenticated === false) {
		setOperatorStatus("Reauthenticate to manage creator access.");
		return;
	}
	try {
		await pRenderOperatorAccounts();
	} catch (error) {
		if (error?.code === "REAUTHENTICATION_REQUIRED") {
			setOperatorStatus("Reauthenticate to manage creator access.");
			return;
		}
		throw error;
	}
}

async function pInitHubIndex ({session}) {
	const requestDeletionButton = document.getElementById("hub-request-deletion");
	const revokeSessionsButton = document.getElementById("hub-revoke-other-sessions");
	if (requestDeletionButton) requestDeletionButton.disabled = true;
	if (revokeSessionsButton) revokeSessionsButton.disabled = true;
	const name = document.getElementById("hub-account-name");
	if (name) name.textContent = session.account.displayName;
	// The Hub index has no explicit campaign, so this is where an account-matching stored
	// selection is actually consumed: it is revalidated through the selection-only path (no
	// context or brew fetch) and cleared if the campaign was archived or access was lost.
	// eslint-disable-next-line no-console
	await activeCampaign.pResolve({trigger: "startup", session});
	const accountAction = new URLSearchParams(window.location.search).get("accountAction");
	document.getElementById("hub-cancel-deletion")?.addEventListener("click", async event => {
		const button = event.currentTarget;
		button.disabled = true;
		try {
			await api.pCancelAccountDeletion({idempotencyKey: crypto.randomUUID()});
			window.location.reload();
		} catch (error) {
			if (error?.code === "REAUTHENTICATION_REQUIRED") {
				setAccountReauthenticationStatus(
					"Reauthenticate with a linked sign-in method, then choose Keep my account again.",
					{isError: true, statusId: "hub-deletion-reauth-status"},
				);
			} else renderError(error);
			button.disabled = false;
		}
	});
	if (session.account.status === "deletion_requested") {
		renderAccountDeletionPending({
			purgeAfter: session.account.purgeAfter,
			deletionRequestedAt: session.account.deletionRequestedAt,
		});
		await pRenderAccountReauthentication({
			session,
			containerId: "hub-deletion-reauth",
			buttonsId: "hub-deletion-reauth-buttons",
			returnTo: "/hub.html?accountAction=cancel-deletion",
			trigger: "deletion-pending",
		});
		if (accountAction === "cancel-deletion") {
			setAccountReauthenticationStatus(
				"Reauthentication complete. Choose Keep my account to cancel deletion.",
				{statusId: "hub-deletion-reauth-status"},
			);
			document.getElementById("hub-cancel-deletion")?.focus();
			window.history.replaceState(null, "", "/hub.html");
		}
		return;
	}
	// A deletion-pending account is refused every campaign read (423), so only an active account gets the
	// campaign switcher and its roster request.
	await pRenderActiveCampaignSwitcher();
	setHidden(document.getElementById("hub-account-active"), false);
	setHidden(document.getElementById("hub-account-deletion-pending"), true);
	const [campaigns, characters] = await Promise.all([
		api.pListCampaigns(),
		api.pListCharacters(),
	]);
	renderCampaignList(campaigns);
	renderDetachedCharacterList(characters);
	const canCreateCampaign = renderCampaignCreationEntitlement({session});
	const inviteToken = sessionStorage.getItem("hub-pending-invite");
	if (inviteToken) {
		try {
			const redeemed = await api.pRedeemInvite({token: inviteToken, idempotencyKey: crypto.randomUUID()});
			const campaignId = redeemed.membership?.campaignId;
			if (!campaignId) throw new HubApiError({code: "RESPONSE_INVALID", status: 200});
			const campaign = await api.pGetCampaign({campaignId});
			await activeCampaign.adoptVerified({session, campaign});
			window.location.assign(`campaign.html?id=${encodeURIComponent(campaignId)}`);
			return;
		} catch (error) {
			renderError(error);
		} finally {
			sessionStorage.removeItem("hub-pending-invite");
		}
	}

	const form = document.getElementById("hub-create-form");
	let pendingCreate = null;
	document.getElementById("hub-campaign-name")?.addEventListener("input", event => {
		if (pendingCreate?.name !== event.target.value.trim()) pendingCreate = null;
	});
	form?.addEventListener("submit", async event => {
		event.preventDefault();
		if (!canCreateCampaign) return;
		renderError("");
		const input = document.getElementById("hub-campaign-name");
		const button = document.getElementById("hub-create-submit");
		const campaignName = input.value.trim();
		if (!campaignName) {
			input.focus();
			renderError("Enter a campaign name before creating it.");
			return;
		}
		button.disabled = true;
		button.textContent = "Creating...";
		try {
			pendingCreate ||= {name: campaignName, idempotencyKey: crypto.randomUUID()};
			const {campaign} = await api.pCreateCampaign(pendingCreate);
			pendingCreate = null;
			window.location.assign(`campaign.html?id=${encodeURIComponent(campaign.id)}`);
		} catch (error) {
			renderError(error);
			button.disabled = false;
			button.textContent = "Create campaign";
		}
	});
	try {
		const renders = await Promise.allSettled([
			pRenderAccountIdentities({session}),
			pRenderAccountSessions(),
			pInitOperatorPanel({session}),
		]);
		const failure = renders.find(render => render.status === "rejected");
		if (failure) throw failure.reason;
		const identityRender = renders[0].value;
		if (accountAction === "delete") {
			setHidden(document.getElementById("hub-account-reauth"), true);
			setIdentityStatus("Reauthentication complete. Confirm account deletion again to continue.");
			window.history.replaceState(null, "", "/hub.html");
		} else {
			handleAccountReauthenticationCompletion({
				accountAction,
				identities: identityRender?.identities || [],
				metadata: identityRender?.metadata || null,
			});
		}
	} catch (error) {
		renderError(error);
	}
	revokeSessionsButton?.addEventListener("click", async event => {
		const button = event.currentTarget;
		button.disabled = true;
		try {
			await api.pRevokeOtherSessions({idempotencyKey: crypto.randomUUID()});
			await pRenderAccountSessions();
		} catch (error) {
			renderError(error);
		} finally {
			button.disabled = false;
		}
	});
	requestDeletionButton?.addEventListener("click", async event => {
		if (window.prompt(`Type DELETE to schedule account deletion after a 7-day grace period.`) !== "DELETE") return;
		const button = event.currentTarget;
		button.disabled = true;
		try {
			const result = await api.pRequestAccountDeletion({idempotencyKey: crypto.randomUUID()});
			if (result.deletion?.status !== "deletion_requested") {
				throw new HubApiError({code: "RESPONSE_INVALID", status: 200});
			}
			window.location.assign("/hub.html?accountAction=cancel-deletion");
		} catch (error) {
			if (error?.code === "REAUTHENTICATION_REQUIRED") {
				setIdentityStatus("Reauthenticate before requesting account deletion.", {isError: true});
				const identities = session.capabilities?.includes(HUB_CAPABILITY_ACCOUNT_IDENTITY_LINKING)
					? await api.pListAccountIdentities()
					: null;
				await pShowAccountReauthentication({
					session,
					identities,
					description: "Reauthenticate with a linked sign-in method, then request account deletion again.",
					returnTo: "/hub.html?accountAction=delete",
					trigger: "deletion-required",
				});
			} else renderError(error);
			button.disabled = false;
		}
	});
	if (revokeSessionsButton) revokeSessionsButton.disabled = false;
	if (requestDeletionButton) requestDeletionButton.disabled = false;
	if (accountAction === "delete") requestDeletionButton?.focus();
}

async function pInitCampaign ({session}) {
	const campaignId = new URLSearchParams(window.location.search).get("id");
	if (!campaignId) throw new HubApiError({code: "CAMPAIGN_NOT_FOUND", status: 404});
	let campaign;
	try {
		campaign = await api.pGetCampaign({campaignId});
	} catch (error) {
		// An inaccessible explicit campaign must still invalidate a stored selection naming it.
		await activeCampaign.pReportFailure({error, campaignId, session}).catch(() => {});
		throw error;
	}
	// The session and campaign are already verified here, so recording the selection costs no
	// additional request and never fetches the campaign context for selection purposes.
	// An archived campaign still renders read-only, but never becomes the active selection.
	await activeCampaign.adoptVerified({session, campaign});
	currentCampaign = campaign;
	await pRenderActiveCampaignSwitcher();
	const [members, characters, snapshot, inventoryContract, inventoryWorkspaceModule] = await Promise.all([
		api.pListMembers({campaignId}),
		api.pListCharacters({campaignId}),
		api.pGetCampaignSnapshot({campaignId}),
		import("./hub-inventory-contract.js"),
		import("./hub-inventory-workspace.js"),
	]);
	const [contextInitial, eventPage] = await Promise.all([
		api.pGetCampaignContext({campaignId}),
		api.pListEventPage({
			campaignId,
			beforeSequence: snapshot.lastSequence + 1,
			limit: 50,
		}),
	]);
	const events = eventPage.events;
	let context = contextInitial;
	let memberProjectionGeneration = 0;
	const stripMemberProviderLabels = member => {
		const {providerLabels: _providerLabels, ...safeMember} = member;
		return safeMember;
	};
	const membersWithoutProviderLabels = members.map(stripMemberProviderLabels);
	let liveMembers = membersWithoutProviderLabels;
	let memberProjectionApplicationGeneration = 0;
	const markMemberProjectionApplication = () => {
		const campaignContent = document.getElementById("campaign-content");
		if (!campaignContent) return;
		campaignContent.dataset.memberProjectionApplication = `${++memberProjectionApplicationGeneration}`;
	};
	const concealMemberProviderLabels = () => {
		memberProjectionGeneration++;
		liveMembers = liveMembers.map(stripMemberProviderLabels);
		concealVisibleMemberProviderLabels();
	};
	const pRefreshMembers = async () => {
		const generation = ++memberProjectionGeneration;
		const [membersNxt, contextNxt] = await Promise.all([
			api.pListMembers({campaignId}),
			api.pGetCampaignContext({campaignId}),
		]);
		if (generation !== memberProjectionGeneration || isCampaignReloadRequired || !navigator.onLine) {
			markMemberProjectionApplication();
			return;
		}
		liveMembers = membersNxt;
		context = contextNxt;
		renderMemberList({
			campaign,
			campaignId,
			members: membersNxt,
			session,
			context: contextNxt,
			pRefresh: pRefreshMembers,
			pConcealProviderLabels: concealMemberProviderLabels,
		});
		markMemberProjectionApplication();
	};
	const pRefreshInvites = async () => renderInviteList({
		campaignId,
		invites: await api.pListInvites({campaignId}),
		pRefresh: pRefreshInvites,
	});
	document.getElementById("campaign-name").textContent = campaign.name;
	document.getElementById("campaign-role").textContent = getRoleLabel(campaign.role);
	const campaignStatus = document.getElementById("campaign-status");
	campaignStatus.textContent = campaign.status === "active" ? "Active campaign" : "Archived";
	campaignStatus.dataset.state = campaign.status;
	document.getElementById("campaign-account").textContent = session.account.displayName;
	renderMemberList({
		campaign,
		campaignId,
		members: liveMembers,
		session,
		context,
		pRefresh: pRefreshMembers,
		pConcealProviderLabels: concealMemberProviderLabels,
	});
	if (["dm", "co_dm"].includes(campaign.role)) await pRefreshInvites();
	renderCharacterList({
		campaignId,
		characters,
		session,
		isDm: ["dm", "co_dm"].includes(campaign.role),
	});
	renderPartyRoster({
		campaignId,
		characters: snapshot.characters,
		members,
		session,
		isDm: ["dm", "co_dm"].includes(campaign.role),
		roster: snapshot.roster || [],
	});
	renderRecentActivity({events, characters: snapshot.characters, members, history: eventPage.history});
	renderCampaignContext(context);
	applyCampaignRoleLayout({campaign, characters});
	initCampaignWorkbenchLinks();
	campaignInventoryWorkspace = inventoryWorkspaceModule.createHubInventoryWorkspace({
		root: document.getElementById("campaign-inventory-workspace"),
		campaign,
		accountId: session.account.id,
		fnIsSelfServiceWithdrawEnabled: () => !!getSelfServiceWithdrawPin({session, context}),
		pRefresh: async () => {
			if (campaign.status === "active") return pRefreshLiveViews();
			const generation = projectionAuthorizationGeneration;
			try {
				const partyInventory = await api.pGetPartyInventory({campaignId});
				if (isCampaignReloadRequired || generation !== projectionAuthorizationGeneration) return;
				campaignInventoryWorkspace?.replace({partyInventory, characters: []});
			} catch (error) {
				if (generation !== projectionAuthorizationGeneration) return;
				if (!handleCampaignAuthorizationError(error)) campaignInventoryWorkspace?.setError();
			}
		},
	});
	campaignInventoryWorkspace?.setActivity({events, characters: snapshot.characters, members: membersWithoutProviderLabels});
	let liveEvents = events;
	let activityHistory = eventPage.history;
	let liveCharacters = snapshot.characters;
	let liveRoster = snapshot.roster || [];
	let activityAuthorizationGeneration = 0;
	let isActivityAuthorizationFenced = false;
	let projectionAuthorizationGeneration = 0;
	let projectionControlSelectionDraft = null;
	const realtime = new HubRealtimeClient({campaignId, initialLastSequence: snapshot.lastSequence});
	campaignRealtime = realtime;
	let refreshTimer = null;
	const invalidateActivityAuthorization = () => {
		activityAuthorizationGeneration++;
		isActivityAuthorizationFenced = true;
		const loadEarlier = document.getElementById("campaign-activity-load-earlier");
		if (loadEarlier) loadEarlier.disabled = true;
	};
	const concealActivityAuthorization = ({isLoading = false} = {}) => {
		invalidateActivityAuthorization();
		liveEvents = [];
		activityHistory = null;
		liveMembers = [];
		liveCharacters = [];
		renderRecentActivity({
			events: [],
			characters: [],
			members: [],
			history: null,
			isLoading,
			isAuthorizationFenced: true,
		});
	};
	const concealCampaignAuthorization = ({isLoading = false} = {}) => {
		projectionAuthorizationGeneration++;
		concealMemberProviderLabels();
		campaignInventoryWorkspace?.conceal({isTerminal: true});
		concealActivityAuthorization({isLoading});
		liveRoster = [];
		context = null;
		projectionControlSelectionDraft = null;
		campaignContentPanel?.conceal();
		concealCampaignAuthorizationSurfaces();
	};
	const concealProjectionFormControls = () => {
		for (const formId of ["campaign-action-form", "campaign-transfer-form", "campaign-xp-form", "campaign-item-form"]) {
			setProjectionFormControlsConcealed({
				form: document.getElementById(formId),
				isConcealed: true,
			});
		}
	};
	const concealCampaignProjectionAuthorization = () => {
		projectionAuthorizationGeneration++;
		concealMemberProviderLabels();
		campaignInventoryWorkspace?.conceal();
		concealActivityAuthorization({isLoading: true});
		liveRoster = [];
		captureCampaignTransferDraft();
		if (!projectionControlSelectionDraft) {
			projectionControlSelectionDraft = {
				actionTarget: document.getElementById("campaign-action-target")?.value || "",
				xpTarget: document.getElementById("campaign-xp-target")?.value || "",
			};
		}
		concealProjectionFormControls();
		const isItemAwardRetryPending = !!document.getElementById("campaign-item-form")?._hubItemAwardRetryPending;
		for (const id of [
			"campaign-party-roster",
			"campaign-pending-actions",
			"campaign-pending-transfers",
			...(isItemAwardRetryPending ? [] : ["campaign-item-targets", "campaign-item-preview-list"]),
		]) document.getElementById(id)?.replaceChildren();
		renderTransferInboxRecovery();
		for (const id of [
			"campaign-action-target",
			"campaign-transfer-source",
			"campaign-transfer-target",
			"campaign-transfer-entry",
			"campaign-xp-target",
		]) {
			const select = document.getElementById(id);
			select?.replaceChildren();
			if (select) select.disabled = true;
		}
		const partyCount = document.getElementById("campaign-party-count");
		if (partyCount) partyCount.textContent = "0";
		const partyEmpty = document.getElementById("campaign-party-empty");
		if (partyEmpty) partyEmpty.textContent = "Refreshing authorized party details...";
		setHidden(partyEmpty, false);
		const attentionSummary = document.getElementById("campaign-attention-summary");
		if (attentionSummary) attentionSummary.textContent = "Refreshing authorized requests...";
		const attentionCount = document.getElementById("campaign-inbox-count");
		if (attentionCount) attentionCount.textContent = "0";
		const previewSummary = document.getElementById("campaign-item-preview-summary");
		if (previewSummary) previewSummary.textContent = "Refreshing authorized recipients...";
		const transferBalance = document.getElementById("campaign-transfer-balance");
		if (transferBalance) transferBalance.textContent = "";
	};
	const stopCampaignLiveUpdates = () => {
		if (refreshTimer != null) {
			window.clearTimeout(refreshTimer);
			refreshTimer = null;
		}
		realtime.close();
	};
	const concealInventoryAuthorization = () => {
		projectionAuthorizationGeneration++;
		campaignInventoryWorkspace?.conceal({isTerminal: true});
		concealActivityAuthorization();
		for (const id of ["campaign-pending-transfers", "campaign-transfer-form", "campaign-item-form"]) {
			document.getElementById(id)?.replaceChildren();
		}
		const partyStatus = document.getElementById("campaign-party-inventory-status");
		if (partyStatus) partyStatus.textContent = "Sign in again to view shared supplies.";
	};
	const handleCampaignAuthorizationError = error => {
		if (!(error instanceof HubApiError)) return false;
		if (!["AUTH_REQUIRED", "FORBIDDEN", "CAMPAIGN_NOT_FOUND", "MEMBERSHIP_NOT_FOUND"].includes(error.code)) return false;
		isCampaignReloadRequired = true;
		if (error.code === "AUTH_REQUIRED") {
			concealInventoryAuthorization();
			stopCampaignLiveUpdates();
			showSignedOutAfterSessionExpiry();
			renderError(error, {isAuthorizationHandled: true});
			return true;
		}
		concealCampaignAuthorization();
		stopCampaignLiveUpdates();
		renderError(error, {isAuthorizationHandled: true});
		return true;
	};
	campaignAuthorizationErrorHandler = handleCampaignAuthorizationError;
	bindHubActivityHistoryPagination({
		button: document.getElementById("campaign-activity-load-earlier"),
		pListEventPage: ({beforeSequence, limit}) => api.pListEventPage({campaignId, beforeSequence, limit}),
		getState: () => ({
			events: liveEvents,
			characters: liveCharacters,
			members: liveMembers,
			history: activityHistory,
		}),
		setState: ({events: eventsNxt, history: historyNxt}) => {
			liveEvents = eventsNxt;
			activityHistory = historyNxt;
		},
		render: input => renderRecentActivity({...input, isAuthorizationFenced: isActivityAuthorizationFenced}),
		renderError,
		getAuthorizationGeneration: () => activityAuthorizationGeneration,
		isAuthorizationFenced: () => isActivityAuthorizationFenced,
		onAuthorizationError: error => {
			return handleCampaignAuthorizationError(error);
		},
		isTerminal: () => isCampaignReloadRequired,
	});
	let pRefreshCampaignContentControls = null;
	let pCampaignRulesPolicyManager = null;
	initCampaignContentPanelLoader({
		campaign,
		campaignId,
		getContext: () => context,
		getAuthorizationGeneration: () => projectionAuthorizationGeneration,
		pOnContextChanged: async () => {
			const generation = projectionAuthorizationGeneration;
			const contextNxt = await api.pGetCampaignContext({campaignId});
			if (isCampaignReloadRequired || generation !== projectionAuthorizationGeneration) return;
			context = contextNxt;
			renderCampaignContext(contextNxt);
			campaignInventoryWorkspace?.onCampaignPolicyChanged();
			void pCampaignRulesPolicyManager?.then(manager => {
				if (generation === projectionAuthorizationGeneration) manager?.replaceContext(contextNxt);
			});
			await pRefreshCampaignContentControls?.({context: contextNxt});
		},
	});
	if (campaign.status !== "active") {
		setHidden(document.getElementById("campaign-invite-form"), true);
		setHidden(document.getElementById("campaign-upload-local"), true);
		setHidden(document.getElementById("campaign-create-character"), true);
		setHidden(document.getElementById("campaign-bring-existing"), true);
		setHidden(document.getElementById("campaign-character-entry"), true);
		setHidden(document.getElementById("campaign-dm-controls"), true);
		setHidden(document.getElementById("campaign-open-dm-screen"), true);
		setHidden(document.getElementById("campaign-inbox-panel"), true);
		setHidden(document.getElementById("campaign-workbench"), true);
		setHidden(document.getElementById("campaign-shared-actions"), true);
		setHidden(document.getElementById("campaign-leave"), true);
		setHidden(document.getElementById("campaign-jump-effect"), true);
		setHidden(document.getElementById("campaign-jump-transfer"), true);
		const partyStatus = document.getElementById("campaign-party-inventory-status");
		if (partyStatus) partyStatus.textContent = "Shared inventory is read-only while this campaign is archived.";
		try {
			const archivedPartyInventory = await api.pGetPartyInventory({campaignId});
			campaignInventoryWorkspace?.replace({partyInventory: archivedPartyInventory, characters: []});
		} catch (error) {
			if (!handleCampaignAuthorizationError(error)) campaignInventoryWorkspace?.setError();
		}
		setCampaignConnectionStatus({label: "Archived · read only", state: "neutral"});
		setHidden(document.getElementById("campaign-loading"), true);
		setHidden(document.getElementById("campaign-content"), false);
		document.title = `${campaign.name} - Campaign Hub - ThelemarTools`;
		return;
	}
	const {
		pRefreshTransferState,
		rulesPolicyManagerPromise,
		refreshActionFields,
		refreshItemAwardControlState,
		pRefreshContextBoundControls,
		isConditionCatalogRetryNeeded,
		flushDeferredMutationUi,
		settleTransferBalanceConfirmation,
	} = await pInitCampaignForms({
		getInventoryTransferStatusMessage: inventoryContract.getInventoryTransferStatusMessage,
		campaign,
		campaignId,
		session,
		characters,
		targetCharacters: snapshot.characters,
		members,
		context,
		events,
		getProjectionAuthorizationGeneration: () => projectionAuthorizationGeneration,
		requestProjectionRefresh: () => queueLiveRefresh(),
		pRefreshInvites,
		roster: snapshot.roster || [],
	});
	pRefreshCampaignContentControls = pRefreshContextBoundControls;
	pCampaignRulesPolicyManager = rulesPolicyManagerPromise;
	let liveLastSequence = snapshot.lastSequence;
	let projectionSnapshotLastSequence = snapshot.lastSequence;
	let authorityBaselineSequence = snapshot.lastSequence || 0;
	let isRefreshing = false;
	let isRefreshQueued = false;
	const campaignContextRefresh = createHubCampaignContextRefreshRequest();
	// Events and cursor gaps queue their own refresh; a failed one is retried on resync ticks instead.
	const liveRefreshRetry = bindHubLiveRefreshRetry({
		realtime,
		fnQueueRefresh: () => queueLiveRefresh(),
		fnIsRetryAllowed: () => !isCampaignReloadRequired && navigator.onLine && !isRefreshing && refreshTimer == null,
	});
	const pRefreshLiveViews = async () => {
		if (isCampaignReloadRequired || !navigator.onLine) return;
		if (isRefreshing) {
			isRefreshQueued = true;
			return;
		}
		const refreshProjectionGeneration = projectionAuthorizationGeneration;
		const refreshMemberProjectionGeneration = memberProjectionGeneration;
		const fnIsProjectionCurrent = () => (
			!isCampaignReloadRequired
			&& projectionAuthorizationGeneration === refreshProjectionGeneration
		);
		let isProjectionRefreshSuccessful = false;
		// Settled in `finally`: an early return or failure keeps the context refetch requested for the next run.
		const campaignContextRefreshClaim = campaignContextRefresh.claim();
		isRefreshing = true;
		try {
			const pMembersNxt = api.pListMembers({campaignId});
			const pCharactersNxt = api.pListCharacters({campaignId});
			const pSnapshotNxt = api.pGetCampaignSnapshot({campaignId});
			const pEventsPageNxt = pSnapshotNxt.then(snapshotNxt => api.pListEventPage({
				campaignId,
				beforeSequence: snapshotNxt.lastSequence + 1,
				limit: 50,
			}));
			const pActivityRefresh = Promise.all([pSnapshotNxt, pEventsPageNxt])
				.then(([snapshotNxt, eventsPageNxt]) => {
					const isSnapshotCurrent = snapshotNxt.lastSequence >= liveLastSequence;
					const isAuthorizationChanged = isSnapshotCurrent && (
						isActivityAuthorizationFenced
						|| hasHubActivityAuthorizationChanged({
							previousCharacters: liveCharacters,
							nextCharacters: snapshotNxt.characters,
						})
					);
					return {
						events: isActivityAuthorizationFenced && !isAuthorizationChanged
							? []
							: mergeHubActivityEvents({
								currentEvents: liveEvents,
								pageEvents: eventsPageNxt.events,
								isAuthorizationChanged,
							}),
						history: eventsPageNxt.history,
						isAuthorizationChanged,
					};
				});
			const pTransferStateRefresh = pRefreshTransferState({
				charactersNxt: pCharactersNxt,
				snapshotNxt: pSnapshotNxt,
				membersNxt: pMembersNxt,
				eventsNxt: pActivityRefresh.then(({events}) => events),
				fnIsCurrent: fnIsProjectionCurrent,
				fnIsSnapshotCurrent: snapshotNxt => snapshotNxt.lastSequence >= liveLastSequence,
				isProjectionControlRestoreDeferred: true,
			}).then(
				value => ({value}),
				error => ({error}),
			);
			const [membersNxt, charactersNxt, snapshotNxt, activityRefresh] = await Promise.all([
				pMembersNxt,
				pCharactersNxt,
				pSnapshotNxt,
				pActivityRefresh,
			]);
			if (!fnIsProjectionCurrent()) {
				concealProjectionFormControls();
				isRefreshQueued = true;
				return;
			}
			const isSnapshotCurrent = snapshotNxt.lastSequence >= liveLastSequence;
			if (!isSnapshotCurrent) {
				isRefreshQueued = true;
				return;
			}
			const isMemberProjectionCurrent = memberProjectionGeneration === refreshMemberProjectionGeneration;
			const membersForRender = isMemberProjectionCurrent
				? membersNxt
				: membersNxt.map(stripMemberProviderLabels);
			if (!isMemberProjectionCurrent) isRefreshQueued = true;
			liveEvents = activityRefresh.events;
			if (activityRefresh.isAuthorizationChanged) {
				if (!isActivityAuthorizationFenced) invalidateActivityAuthorization();
				activityHistory = activityRefresh.history;
			}
			liveMembers = membersForRender;
			// Replacement, not a merge: a field the owner has just stopped sharing must
			// disappear rather than survive from the previous, broader projection.
			liveCharacters = snapshotNxt.characters;
			liveRoster = snapshotNxt.roster || [];
			liveLastSequence = snapshotNxt.lastSequence;
			projectionSnapshotLastSequence = Math.max(projectionSnapshotLastSequence, snapshotNxt.lastSequence);
			renderCharacterList({
				campaignId,
				characters: charactersNxt,
				session,
				isDm: ["dm", "co_dm"].includes(campaign.role),
			});
			renderMemberList({
				campaign,
				campaignId,
				members: membersForRender,
				session,
				context,
				pRefresh: pRefreshMembers,
				pConcealProviderLabels: concealMemberProviderLabels,
			});
			markMemberProjectionApplication();
			applyCampaignRoleLayout({campaign, characters: charactersNxt});
			renderPartyRoster({
				campaignId,
				characters: liveCharacters,
				members: membersForRender,
				session,
				isDm: ["dm", "co_dm"].includes(campaign.role),
				roster: liveRoster,
			});
			const actionTarget = document.getElementById("campaign-action-target");
			const xpTarget = document.getElementById("campaign-xp-target");
			fillCharacterSelect(
				actionTarget,
				getTargetableProjections({projections: liveCharacters, roster: liveRoster}),
				{
					isPreserveSelection: true,
					selectionValue: projectionControlSelectionDraft?.actionTarget,
				},
			);
			fillCharacterSelect(
				xpTarget,
				charactersNxt,
				{
					isPreserveSelection: true,
					selectionValue: projectionControlSelectionDraft?.xpTarget,
				},
			);
			if (!document.getElementById("campaign-action-form")?._hubProjectionControlStates) {
				if (actionTarget) actionTarget.disabled = !actionTarget.options.length;
				if (xpTarget) xpTarget.disabled = !xpTarget.options.length;
				setFormAvailability({
					formId: "campaign-action-form",
					isAvailable: !!actionTarget?.value,
					message: actionTarget?.options.length
						? "Choose a target character before proposing an effect."
						: "Add a campaign character before proposing an effect.",
				});
			}
			if (activityRefresh.isAuthorizationChanged) isActivityAuthorizationFenced = false;
			renderRecentActivity({
				events: isActivityAuthorizationFenced ? [] : liveEvents,
				characters: isActivityAuthorizationFenced ? [] : liveCharacters,
				members: isActivityAuthorizationFenced ? [] : membersForRender,
				history: isActivityAuthorizationFenced ? null : activityHistory,
				isLoading: isActivityAuthorizationFenced,
				isAuthorizationFenced: isActivityAuthorizationFenced,
			});
			if (campaignContextRefreshClaim.isRequested) {
				const contextNxt = await api.pGetCampaignContext({campaignId});
				if (!fnIsProjectionCurrent()) {
					concealProjectionFormControls();
					isRefreshQueued = true;
					return;
				}
				context = contextNxt;
				renderCampaignContext(contextNxt);
				campaignInventoryWorkspace?.onCampaignPolicyChanged();
				void rulesPolicyManagerPromise.then(manager => {
					if (fnIsProjectionCurrent()) manager?.replaceContext(contextNxt);
				});
				await pRefreshContextBoundControls({context: contextNxt});
			} else if (isConditionCatalogRetryNeeded()) {
				await pRefreshContextBoundControls({context});
			}
			if (!fnIsProjectionCurrent()) {
				concealProjectionFormControls();
				isRefreshQueued = true;
				return;
			}
			const [actionRefreshResult, transferRefreshResult] = await Promise.all([
				renderPendingActions({
					campaign,
					campaignId,
					session,
					targetCharacters: liveCharacters,
					members: membersNxt,
					roster: liveRoster,
					fnIsCurrent: fnIsProjectionCurrent,
				}),
				pTransferStateRefresh,
			]);
			if (
				!fnIsProjectionCurrent()
				|| actionRefreshResult?.isFenced
				|| transferRefreshResult.value?.isFenced
			) {
				concealProjectionFormControls();
				isRefreshQueued = true;
				return;
			}
			if (transferRefreshResult.error) throw transferRefreshResult.error;
			for (const formId of ["campaign-action-form", "campaign-transfer-form", "campaign-xp-form", "campaign-item-form"]) {
				setProjectionFormControlsConcealed({
					form: document.getElementById(formId),
					isConcealed: false,
				});
			}
			transferRefreshResult.value?.restoreTransferControlState?.();
			if (actionTarget) actionTarget.disabled = !actionTarget.options.length;
			if (xpTarget) xpTarget.disabled = !xpTarget.options.length;
			setFormAvailability({
				formId: "campaign-action-form",
				isAvailable: !!actionTarget?.value,
				message: actionTarget?.options.length
					? "Choose a target character before proposing an effect."
					: "Add a campaign character before proposing an effect.",
			});
			setFormAvailability({
				formId: "campaign-xp-form",
				isAvailable: !!xpTarget?.value,
				message: xpTarget?.options.length
					? "Choose a target character before using this grant."
					: "Add a campaign character before using this grant.",
			});
			refreshItemAwardControlState();
			refreshActionFields({isRetryConditionCatalog: false});
			projectionControlSelectionDraft = null;
			isProjectionRefreshSuccessful = true;
			liveRefreshRetry.markSucceeded();
		} catch (error) {
			if (!fnIsProjectionCurrent()) {
				concealProjectionFormControls();
				isRefreshQueued = true;
				return;
			}
			liveRefreshRetry.markFailed();
			renderError(error);
			settleTransferBalanceConfirmation({isLoaded: false});
		} finally {
			isRefreshing = false;
			campaignContextRefreshClaim.settle({isApplied: isProjectionRefreshSuccessful});
			if (isRefreshQueued) {
				isRefreshQueued = false;
				void pRefreshLiveViews();
			} else if (isProjectionRefreshSuccessful && refreshTimer == null) {
				flushDeferredMutationUi();
			}
			if (isProjectionRefreshSuccessful) settleTransferBalanceConfirmation({isLoaded: true});
		}
	};
	const queueLiveRefresh = ({isCampaignContextRefresh = false} = {}) => {
		if (isCampaignReloadRequired) return;
		if (isCampaignContextRefresh) campaignContextRefresh.request();
		if (refreshTimer != null) window.clearTimeout(refreshTimer);
		refreshTimer = window.setTimeout(() => {
			refreshTimer = null;
			void pRefreshLiveViews();
		}, 250);
	};
	const reloadForAuthorityChange = createCampaignAuthorityChangeHandler({
		fnIsReloadRequired: () => isCampaignReloadRequired,
		fnSetReloadRequired: () => isCampaignReloadRequired = true,
		fnConcealAuthorization: concealCampaignAuthorization,
		fnStopLiveUpdates: stopCampaignLiveUpdates,
		fnReload: () => window.location.reload(),
	});
	realtime.on("event", event => {
		const isOwnRoleChange = event.type === "membership.role_changed"
			&& event.payload?.accountId === session.account.id
			&& event.payload?.role !== campaign.role;
		const isOwnRoleChangeCoveredByBaseline = isOwnRoleChange && isRealtimeEventCoveredByBaseline({
			event,
			baselineSequence: authorityBaselineSequence,
		});
		if (event.type === "campaign.archived" || (isOwnRoleChange && !isOwnRoleChangeCoveredByBaseline)) {
			reloadForAuthorityChange();
			return;
		}
		if (event.type.startsWith("membership.")) concealMemberProviderLabels();
		const isProjectionInvalidation = event.type === "character.projection.invalidated";
		const isProjectionInvalidationCoveredByBaseline = isProjectionInvalidation
			&& isRealtimeEventCoveredByBaseline({
				event,
				baselineSequence: projectionSnapshotLastSequence,
			});
		if (isProjectionInvalidation && !isProjectionInvalidationCoveredByBaseline) {
			concealCampaignProjectionAuthorization();
		}
		if (isProjectionInvalidationCoveredByBaseline) return;
		if (!isCampaignReloadRequired && navigator.onLine) {
			liveLastSequence = Math.max(liveLastSequence, event.sequence || 0);
			if (!isProjectionInvalidation) {
				liveEvents = [...liveEvents.filter(existing => existing.id !== event.id), event]
					.sort((a, b) => a.sequence - b.sequence);
				renderRecentActivity({
					events: liveEvents,
					characters: liveCharacters,
					members: liveMembers,
					history: activityHistory,
					isAuthorizationFenced: isActivityAuthorizationFenced,
				});
			}
		}
		// ADR 0011: `character.projection.invalidated` carries no character data. Every
		// event, including an invalidation, is coalesced into one authorization-scoped
		// HTTP refetch that *replaces* the roster rather than merging into it, so a
		// previously broader projection cannot survive a narrowed sharing policy.
		const isCampaignContextRefresh = event.type === "rules.activated"
			|| event.type === "brew.activated"
			|| event.type === "brew.deactivated";
		queueLiveRefresh({isCampaignContextRefresh});
	});
	let isCursorRefreshPendingReconnect = true;
	realtime.on("cursor", baseline => {
		authorityBaselineSequence = Math.max(authorityBaselineSequence, baseline?.cursor?.lastSequence || 0);
		if (baseline?.membership?.role && baseline.membership.role !== campaign.role) {
			reloadForAuthorityChange();
			return;
		}
		const cursorSequence = baseline?.cursor?.lastSequence || 0;
		// Events through `liveLastSequence` already queued their own refetch (or were loaded by one), so
		// a cursor only refetches for a sequence gap or the first cursor after (re)connecting.
		const isCursorRefreshRequired = isCursorRefreshPendingReconnect || cursorSequence > liveLastSequence;
		isCursorRefreshPendingReconnect = false;
		if (cursorSequence >= liveLastSequence) {
			liveLastSequence = cursorSequence;
		}
		if (isCursorRefreshRequired) queueLiveRefresh();
	});
	realtime.on("roster.invalidated", () => {
		concealMemberProviderLabels();
		queueLiveRefresh();
	});
	let didRealtimeReachLive = false;
	realtime.on("state", ({state, reason}) => {
		if (state !== "live") isCursorRefreshPendingReconnect = true;
		if (isCampaignReloadRequired) return;
		if (state === "live") {
			setCampaignConnectionStatus({label: "Live updates connected", state: "connected"});
			if (didRealtimeReachLive) queueLiveRefresh();
			didRealtimeReachLive = true;
		} else if (state === "reconnecting") {
			concealMemberProviderLabels();
			setCampaignConnectionStatus({label: "Live updates reconnecting", state: "warning"});
		} else if (state === "syncing") {
			concealMemberProviderLabels();
			setCampaignConnectionStatus({label: "Live updates synchronizing", state: "warning"});
		} else if (state === "access_lost") {
			handleCampaignAuthorizationError(
				/session|account deletion/i.test(reason || "")
					? new HubApiError({code: "AUTH_REQUIRED", status: 401})
					: new HubApiError({code: "CAMPAIGN_NOT_FOUND", status: 404}),
			);
		}
	});
	window.addEventListener("beforeunload", () => {
		if (campaignAuthorizationErrorHandler === handleCampaignAuthorizationError) campaignAuthorizationErrorHandler = null;
		realtime.close();
	}, {once: true});
	await realtime.pConnect().catch(() => {
		if (!isCampaignReloadRequired) setCampaignConnectionStatus({label: "Live updates reconnecting", state: "warning"});
	});
	concealMemberProviderLabels();
	if (realtime.getConnectionState().state === "live") {
		await pRefreshMembers().catch(error => renderError(error));
	}
	if (realtime.getConnectionState().state !== "live") setCampaignConnectionStatus({label: "Campaign data connected", state: "connected"});
	document.title = `${campaign.name} - Campaign Hub - ThelemarTools`;
	setHidden(document.getElementById("campaign-loading"), true);
	setHidden(document.getElementById("campaign-content"), false);
}

function initCampaignContentPanelLoader ({campaign, campaignId, getContext, getAuthorizationGeneration, pOnContextChanged}) {
	const disclosure = document.getElementById(CAMPAIGN_CONTENT_PANEL_ANCHOR);
	if (!disclosure) return;
	const status = document.getElementById("campaign-content-status");
	let pLoad = null;
	// The panel (and the site homebrew list it reads) loads only once the disclosure opens, keeping the campaign
	// boot's module graph and request budget unchanged.
	const pEnsurePanel = () => {
		if (pLoad) return pLoad;
		const generation = getAuthorizationGeneration();
		pLoad = (async () => {
			const {HubCampaignContentPanel} = await import("./hub-campaign-content-panel.js");
			if (isCampaignReloadRequired || generation !== getAuthorizationGeneration() || !getContext()) return;
			campaignContentPanel = new HubCampaignContentPanel({
				root: disclosure,
				api,
				campaignId,
				context: getContext(),
				canManage: isCampaignContentManager(campaign),
				fnGetErrorMessage: getErrorMessage,
				pOnContextChanged,
				fnRenderError: renderError,
			});
			await campaignContentPanel.pInit();
		})().catch(error => {
			pLoad = null;
			if (status) status.textContent = "Campaign content could not be loaded. Close and reopen this section to try again.";
			// eslint-disable-next-line no-console
			console.warn("Failed to load campaign content:", error);
		});
		return pLoad;
	};
	const openDisclosure = id => {
		const target = document.getElementById(id);
		if (!(target instanceof HTMLDetailsElement)) return;
		target.open = true;
		if (id === CAMPAIGN_CONTENT_PANEL_ANCHOR) void pEnsurePanel();
	};
	disclosure.addEventListener("toggle", () => {
		if (disclosure.open) void pEnsurePanel();
	});
	// In-page links (rejection messages, the summary rail, the panel's rules link) open their target disclosure,
	// including when the URL already carries that hash.
	document.addEventListener("click", event => {
		const link = event.target instanceof Element ? event.target.closest("a[href^=\"#campaign-\"]") : null;
		const id = link?.getAttribute("href")?.slice(1);
		if (id === CAMPAIGN_CONTENT_PANEL_ANCHOR || id === "campaign-rules") openDisclosure(id);
	});
	const openFromHash = () => {
		const id = window.location.hash.slice(1);
		if (id !== CAMPAIGN_CONTENT_PANEL_ANCHOR && id !== "campaign-rules") return;
		openDisclosure(id);
		document.getElementById(id)?.scrollIntoView?.({block: "start"});
	};
	window.addEventListener("hashchange", openFromHash);
	openFromHash();
}

function renderCampaignContext (context) {
	campaignContentPanel?.replaceContext(context);
	const brew = document.getElementById("campaign-brew-status");
	const rules = document.getElementById("campaign-rules-status");
	if (brew) {
		brew.textContent = getCampaignBrewStatusText(context);
	}
	if (rules) {
		rules.textContent = context.rulesVersion
			? `${context.rulesVersion.rules.exhaustionRules} exhaustion · version ${context.rulesVersion.version}`
			: "Not published";
	}
	renderCampaignPolicySummary({context});
}

/** The public rules projection carries the DM peer-targeting switch only as a policy-summary row, present while Off. */
function isCampaignPeerTargetingOff (rulesVersion) {
	return (rulesVersion?.policySummary?.rules || [])
		.some(rule => rule?.id === "peer-targeting.enabled" && rule.value === "Off");
}

function renderCampaignPolicySummary ({context}) {
	const list = document.getElementById("campaign-policy-summary-list");
	const status = document.getElementById("campaign-policy-summary-status");
	if (!list || !status) return;
	const version = context?.rulesVersion;
	list.replaceChildren();
	if (!version) {
		status.textContent = "No campaign policy has been published.";
		setHidden(list, true);
		return;
	}
	status.textContent = `Version ${version.version}. Campaign choices are temporary overlays and do not change personal settings.`;
	setHidden(list, false);
	for (const rule of version.policySummary?.rules || []) {
		const item = document.createElement("div");
		item.className = "hub-policy-summary__item";
		const term = document.createElement("dt");
		term.textContent = rule.title;
		const description = document.createElement("dd");
		description.textContent = `${rule.value} · ${rule.supportLabel}`;
		item.append(term, description);
		list.append(item);
	}
}

function renderCampaignRulesPolicyUnavailable () {
	const root = document.getElementById("campaign-rules-policy-manager");
	const loading = document.getElementById("campaign-rules-policy-loading");
	const content = document.getElementById("campaign-rules-policy-content");
	const legacyForm = document.getElementById("campaign-rules-form");
	if (!root || !loading) return;
	setHidden(root, false);
	setHidden(content, true);
	setHidden(legacyForm, false);
	loading.textContent = "Rules library unavailable. The existing rules editor remains available; no campaign settings were changed.";
	loading.classList.add("hub-inline-status--error");
	root.setAttribute("aria-busy", "false");
}

async function pInitCampaignRulesPolicySurface (options) {
	const loaded = await pLoadHubCapabilityModule({
		capability: HUB_CAPABILITY_CAMPAIGN_RULES_POLICY,
		pGetMeta: () => api.pGetMeta(),
		pImport: () => import("./hub-rules-policy-manager.js"),
	});
	if (loaded.status === "disabled") return null;
	if (loaded.status === "unavailable") {
		renderCampaignRulesPolicyUnavailable();
		return null;
	}
	try {
		return await loaded.module.pInitCampaignRulesPolicy({...options, isCapabilityEnabled: true});
	} catch {
		renderCampaignRulesPolicyUnavailable();
		return null;
	}
}

function renderMemberList ({campaign, campaignId, members, session, context, pRefresh, pConcealProviderLabels}) {
	const list = document.getElementById("campaign-member-list");
	if (!list) return;
	const summary = document.getElementById("campaign-member-summary");
	if (summary) summary.textContent = `${members.length} ${members.length === 1 ? "member" : "members"}`;
	list.replaceChildren(...members.map(member => {
		const row = document.createElement("li");
		row.className = "hub-data-row";
		const main = document.createElement("div");
		main.className = "hub-data-row__main";
		const name = document.createElement("span");
		name.textContent = member.displayName;
		const role = document.createElement("span");
		role.className = "hub-data-row__meta";
		role.textContent = getRoleLabel(member.role);
		main.append(name, role);
		if (
			["dm", "co_dm"].includes(campaign.role)
			&& Array.isArray(member.providerLabels)
			&& member.providerLabels.length
		) {
			const providerLabels = document.createElement("span");
			providerLabels.className = "hub-data-row__meta hub-provider-labels";
			providerLabels.dataset.providerLabelDisclosure = "true";
			providerLabels.textContent = `Sign-in providers: ${member.providerLabels.join(", ")}`;
			main.append(providerLabels);
		}
		row.append(main);
		const isOwner = member.accountId === campaign.ownerAccountId;
		const isOwnMember = member.accountId === session.account.id;
		const canChangeProviderLabelConsent = (
			campaign.status === "active"
			&& isOwnMember
			&& typeof context?.membership?.providerLabelsShared === "boolean"
			&& typeof context?.membership?.providerLabelsConsentContext === "string"
		);
		const canChangeRole = campaign.status === "active" && session.account.id === campaign.ownerAccountId && !isOwner;
		const canRemove = campaign.status === "active" && !isOwner && (
			session.account.id === campaign.ownerAccountId
			|| (campaign.role === "co_dm" && ["player", "spectator"].includes(member.role))
		);
		if (canChangeRole || canRemove || canChangeProviderLabelConsent) {
			const controls = document.createElement("div");
			controls.className = "hub-data-row__controls";
			if (canChangeProviderLabelConsent) {
				const consentControl = document.createElement("div");
				consentControl.className = "hub-provider-consent";
				const label = document.createElement("label");
				label.className = "hub-provider-consent__label";
				const checkbox = document.createElement("input");
				checkbox.type = "checkbox";
				checkbox.className = "hub-provider-consent__checkbox";
				checkbox.checked = context.membership.providerLabelsShared;
				checkbox.addEventListener("change", async () => {
					const enabled = checkbox.checked;
					checkbox.disabled = true;
					pConcealProviderLabels();
					try {
						await api.pSetProviderLabelConsent({
							campaignId,
							enabled,
							consentContext: context.membership.providerLabelsConsentContext,
							idempotencyKey: crypto.randomUUID(),
						});
					} catch (error) {
						renderError(error);
					} finally {
						if (!isCampaignReloadRequired) await pRefresh().catch(renderError);
					}
				});
				label.append(checkbox, document.createTextNode(" Let campaign DMs and co-DMs see my sign-in provider labels"));
				const explanation = document.createElement("span");
				explanation.className = "hub-data-row__meta";
				explanation.textContent = "Provider names only. Hidden by default; no account handles, email, identifiers, or sign-in details are shared.";
				consentControl.append(label, explanation);
				controls.append(consentControl);
			}
			if (canChangeRole) {
				const select = document.createElement("select");
				select.className = "hub-input";
				for (const value of ["co_dm", "player", "spectator"]) {
					const option = document.createElement("option");
					option.value = value;
					option.textContent = getRoleLabel(value);
					option.selected = member.role === value;
					select.append(option);
				}
				select.addEventListener("change", async () => {
					select.disabled = true;
					try {
						await api.pChangeMemberRole({campaignId, membershipId: member.id, role: select.value, idempotencyKey: crypto.randomUUID()});
						await pRefresh();
					} catch (error) {
						renderError(error);
						if (!isCampaignReloadRequired) select.disabled = false;
						select.value = member.role;
					}
				});
				controls.append(select);
			}
			if (canRemove) {
				const button = document.createElement("button");
				button.type = "button";
				button.className = "hub-button hub-button--danger";
				button.textContent = "Remove";
				button.addEventListener("click", async () => {
					if (!window.confirm(`Remove ${member.displayName} from this campaign? Their campaign characters will return to personal ownership.`)) return;
					button.disabled = true;
					try {
						await api.pRemoveMember({campaignId, membershipId: member.id, idempotencyKey: crypto.randomUUID()});
						await pRefresh();
					} catch (error) {
						renderError(error);
						if (!isCampaignReloadRequired) button.disabled = false;
					}
				});
				controls.append(button);
			}
			row.append(controls);
		}
		return row;
	}));
}

function renderInviteList ({campaignId, invites, pRefresh}) {
	const list = document.getElementById("campaign-invite-list");
	if (!list) return;
	list.replaceChildren(...invites.map(invite => {
		const row = document.createElement("div");
		row.className = "hub-data-row";
		const main = document.createElement("div");
		main.className = "hub-data-row__main";
		const title = document.createElement("span");
		title.textContent = `${getRoleLabel(invite.role)} invite`;
		const meta = document.createElement("span");
		meta.className = "hub-data-row__meta";
		meta.textContent = `${invite.useCount}/${invite.maxUses} used · expires ${getDateLabel(invite.expiresAt)}${invite.revokedAt ? " · revoked" : ""}`;
		main.append(title, meta);
		row.append(main);
		if (!invite.revokedAt) {
			const button = document.createElement("button");
			button.type = "button";
			button.className = "hub-button";
			button.textContent = "Revoke";
			button.addEventListener("click", async () => {
				button.disabled = true;
				try {
					await api.pRevokeInvite({campaignId, inviteId: invite.id, idempotencyKey: crypto.randomUUID()});
					await pRefresh();
				} catch (error) {
					renderError(error);
					if (!isCampaignReloadRequired) button.disabled = false;
				}
			});
			row.append(button);
		}
		return row;
	}));
}

function renderCharacterList ({campaignId, characters, session, isDm}) {
	const list = document.getElementById("campaign-character-list");
	if (!list) return;
	setCount({id: "campaign-character-count", count: characters.length});
	const empty = document.getElementById("campaign-character-empty");
	if (empty) {
		empty.textContent = "No characters are attached yet. Add a local copy without changing the original.";
		setHidden(empty, !!characters.length);
	}
	list.replaceChildren(...characters.map(character => {
		const link = document.createElement("a");
		link.className = "hub-data-row";
		link.href = `charactersheet.html?id=${encodeURIComponent(character.id)}&hubCampaign=${encodeURIComponent(campaignId)}`;
		const isReadOnlyDm = isDm && character.ownerAccountId !== session.account.id;
		if (isReadOnlyDm) link.title = "Open this character in a read-only DM view";
		const main = document.createElement("span");
		main.className = "hub-data-row__main";
		const name = document.createElement("span");
		name.className = "hub-data-row__name";
		name.textContent = getCharacterName(character);
		const status = document.createElement("span");
		status.className = "hub-data-row__meta";
		status.textContent = getCharacterSummary(character);
		main.append(name, status);
		const open = document.createElement("span");
		open.className = "hub-data-row__open";
		open.textContent = isReadOnlyDm ? "Inspect sheet" : "Open sheet";
		link.append(main, open);
		return link;
	}));
}

function renderPartyRoster ({campaignId, characters, members, session, isDm, roster = null}) {
	const list = document.getElementById("campaign-party-roster");
	if (!list) return;
	const openCharacterNames = new Map([...list.querySelectorAll("details.hub-shared-profile[open]")]
		.map(details => [
			profileDisclosureCharacterIds.get(details),
			details.querySelector(".hub-data-row__name")?.textContent,
		])
		.filter(([characterId, name]) => characterId && name));
	const focusedDetails = document.activeElement?.closest?.("details.hub-shared-profile");
	const focusedCharacterId = focusedDetails && list.contains(focusedDetails)
		? profileDisclosureCharacterIds.get(focusedDetails)
		: null;
	const focusedCharacterName = focusedDetails?.querySelector(".hub-data-row__name")?.textContent;
	const nextDetailsByCharacterId = new Map();
	setCount({id: "campaign-party-count", count: characters.length});
	setHidden(document.getElementById("campaign-party-empty"), !!characters.length);
	list.replaceChildren(...characters.map(character => {
		const characterId = getProjectionId(character);
		const isOwner = getProjectionOwnerAccountId(character) === session.account.id;
		const canOpen = isCanonicalProjection(character) && (isDm || isOwner);
		const row = document.createElement(canOpen ? "a" : "summary");
		row.className = "hub-data-row";
		if (canOpen) {
			row.href = `charactersheet.html?id=${encodeURIComponent(characterId)}&hubCampaign=${encodeURIComponent(campaignId)}`;
			if (isDm && !isOwner) row.title = "Open this character in a read-only DM view";
		}
		const main = document.createElement("span");
		main.className = "hub-data-row__main";
		const name = document.createElement("span");
		name.className = "hub-data-row__name";
		name.textContent = getCharacterName(character);
		const meta = document.createElement("span");
		meta.className = "hub-data-row__meta";
		// Owner attribution is campaign-roster metadata gated on peer-visible identity, so
		// it is absent rather than guessed when the owner shares nothing.
		const ownerName = getMemberNameByMembership(members, getOwnerMembershipId({roster, characterId}));
		meta.textContent = [ownerName, getCharacterSummary(character)].filter(Boolean).join(" · ");
		main.append(name, meta);
		row.append(main);
		if (canOpen) {
			const open = document.createElement("span");
			open.className = "hub-data-row__open";
			open.textContent = isDm && !isOwner ? "Inspect sheet" : "Open sheet";
			row.append(open);
			return row;
		}

		const open = document.createElement("span");
		open.className = "hub-data-row__open";
		open.textContent = "View shared profile";
		row.append(open);

		const details = document.createElement("details");
		details.className = "hub-shared-profile";
		if (characterId) {
			profileDisclosureCharacterIds.set(details, characterId);
			details.open = openCharacterNames.get(characterId) === getCharacterName(character);
			nextDetailsByCharacterId.set(characterId, details);
		}
		details.append(row);
		const profile = document.createElement("div");
		profile.className = "hub-shared-profile__body";
		const fields = getProjectionProfileRows(character);
		if (!fields.length) {
			const empty = document.createElement("p");
			empty.className = "hub-shared-profile__empty";
			empty.textContent = "This player is not sharing any profile details.";
			profile.append(empty);
		} else {
			const heading = document.createElement("p");
			heading.className = "hub-shared-profile__intro";
			heading.textContent = "Server-authorized profile shared with players";
			const values = document.createElement("dl");
			values.className = "hub-shared-profile__list";
			for (const field of fields) {
				const term = document.createElement("dt");
				term.textContent = field.label;
				const description = document.createElement("dd");
				description.textContent = field.value;
				values.append(term, description);
			}
			profile.append(heading, values);
		}
		details.append(profile);
		return details;
	}));
	if (focusedCharacterId && focusedCharacterName === nextDetailsByCharacterId.get(focusedCharacterId)
		?.querySelector(".hub-data-row__name")?.textContent) {
		nextDetailsByCharacterId.get(focusedCharacterId)?.querySelector("summary")?.focus({preventScroll: true});
	}
}

function renderRecentActivity ({
	events,
	characters,
	members,
	history = null,
	isLoading = false,
	isAuthorizationFenced = false,
	statusMessage = "",
}) {
	const list = document.getElementById("campaign-activity-list");
	if (!list) return;
	campaignInventoryWorkspace?.setActivity({events, characters, members});
	const rows = renderHubActivityRows({
		list,
		events,
		characters,
		members,
		documentRef: document,
		getDateLabel,
		limit: null,
	});
	const hasMore = history?.hasMore === true;
	setHidden(document.getElementById("campaign-activity-empty"), !!rows.length || hasMore || isLoading);
	const status = document.getElementById("campaign-activity-status");
	if (status) {
		status.textContent = isLoading
			? "Loading earlier activity..."
			: statusMessage || (!rows.length && hasMore ? "No visible activity in this window. Older retained history is still available." : "");
		setHidden(status, !status.textContent);
	}
	const loadEarlier = document.getElementById("campaign-activity-load-earlier");
	if (loadEarlier) {
		loadEarlier.disabled = isLoading || isAuthorizationFenced;
		setHidden(loadEarlier, !hasMore);
	}
	return rows;
}

function fillCharacterSelect (
	select,
	characters,
	{
		includeParty = false,
		isPreserveSelection = false,
		partyInventory = null,
		ownerAccountId = null,
		selectionValue = undefined,
	} = {},
) {
	if (!select) return;
	const selectedValue = isPreserveSelection
		? (selectionValue === undefined ? select.value : selectionValue)
		: null;
	select.replaceChildren();
	for (const character of characters) {
		// `characters` may be raw owner-scoped documents (the player's own list) or
		// authorization envelopes (campaign-wide), so ownership is read through one helper.
		if (ownerAccountId && getProjectionOwnerAccountId(character) !== ownerAccountId) continue;
		const option = document.createElement("option");
		option.value = `character:${getProjectionId(character)}`;
		option.textContent = getProjectionName(character);
		select.append(option);
	}
	if (includeParty && partyInventory) {
		const option = document.createElement("option");
		option.value = `party_inventory:${partyInventory.id}`;
		option.textContent = "Party inventory";
		select.append(option);
	}
	if (isPreserveSelection) {
		select.value = [...select.options].some(option => option.value === selectedValue)
			? selectedValue
			: "";
	}
}

function updateInboxCount ({kind, count}) {
	const element = document.getElementById("campaign-inbox-count");
	if (!element) return;
	element.dataset[kind] = `${count}`;
	const total = Number(element.dataset.actions || 0) + Number(element.dataset.transfers || 0);
	element.textContent = `${total}`;
	const panel = document.getElementById("campaign-inbox-panel");
	if (panel) panel.dataset.attention = total ? "pending" : "clear";
	const summary = document.getElementById("campaign-attention-summary");
	if (summary) {
		summary.textContent = total
			? `${total} pending ${total === 1 ? "request" : "requests"}.`
			: "No pending requests.";
	}
}

async function renderPendingActions ({
	campaign,
	campaignId,
	session,
	targetCharacters,
	members,
	roster = null,
	fnIsCurrent = () => true,
}) {
	const list = document.getElementById("campaign-pending-actions");
	if (!list) return;
	const actions = await api.pListPendingActions({campaignId});
	if (!fnIsCurrent()) return {isFenced: true};
	const pending = actions.filter(action => action.status === "proposed");
	updateInboxCount({kind: "actions", count: pending.length});
	setHidden(document.getElementById("campaign-pending-actions-empty"), !!pending.length);
	const isDm = ["dm", "co_dm"].includes(campaign.role);
	list.replaceChildren(...pending.map(action => {
		const row = document.createElement("div");
		row.className = "hub-data-row";
		const main = document.createElement("span");
		main.className = "hub-data-row__main";
		const text = document.createElement("span");
		const target = getCharacterById(targetCharacters, action.targetCharacterId);
		const sourceName = action.sourceDisplaySnapshot?.identity?.name || "A character";
		const effectName = action.effectDisplaySnapshot?.label || "an effect";
		const targetName = action.targetDisplaySnapshot?.identity?.name || getCharacterName(target);
		text.textContent = `${sourceName} proposes ${effectName} for ${targetName}.`;
		const meta = document.createElement("span");
		meta.className = "hub-data-row__meta";
		const isTargetOwner = campaign.role === "player" && getProjectionOwnerAccountId(target) === session.account.id;
		const decisions = isTargetOwner ? ["accept", "reject"] : isDm ? ["reject"] : [];
		meta.textContent = decisions.length ? "Your response is needed" : "Waiting for the recipient";
		main.append(text, meta);
		row.append(main);
		if (decisions.length) {
			const controls = document.createElement("span");
			controls.className = "hub-data-row__controls";
			for (const decision of decisions) {
				const button = document.createElement("button");
				button.type = "button";
				button.className = decision === "accept" ? "hub-button hub-button--primary" : "hub-button";
				button.textContent = decision === "accept" ? "Apply" : "Reject";
				button.addEventListener("click", async () => {
					button.disabled = true;
					try {
						await api.pResolveStructuredAction({campaignId, actionId: action.operationId, decision, idempotencyKey: crypto.randomUUID()});
						if (!fnIsCurrent()) return;
						await renderPendingActions({campaign, campaignId, session, targetCharacters, members, roster, fnIsCurrent});
					} catch (error) {
						if (!fnIsCurrent()) return;
						renderError(error);
						if (!isCampaignReloadRequired) button.disabled = false;
					}
				});
				controls.append(button);
			}
			row.append(controls);
		}
		return row;
	}));
	return {isFenced: false};
}

async function renderPendingTransfers ({
	getInventoryTransferStatusMessage,
	campaign,
	campaignId,
	session,
	targetCharacters,
	members,
	pRefreshTransferState,
	fnIsCurrent = () => true,
}) {
	const list = document.getElementById("campaign-pending-transfers");
	if (!list) return {pendingTransferIds: []};
	const transfers = await api.pListTransfers({campaignId});
	if (!fnIsCurrent()) return {pendingTransferIds: [], isFenced: true};
	const pRefreshCurrentTransferState = refresh => pRefreshTransferState({...refresh, fnIsCurrent});
	delete list._hubTransferInboxRecovery;
	const pending = transfers.filter(transfer => ["proposed", "reserved"].includes(transfer.status));
	const pendingTransferIds = pending.map(transfer => transfer.id);
	campaignInventoryWorkspace?.setPending(pending.length);
	transferResolutionDrafts.reconcilePending({campaignId, pendingTransferIds});
	updateInboxCount({kind: "transfers", count: pending.length});
	setHidden(document.getElementById("campaign-pending-transfers-empty"), !!pending.length);
	const isDm = ["dm", "co_dm"].includes(campaign.role);
	list.replaceChildren(...pending.map(transfer => {
		const row = document.createElement("div");
		row.className = "hub-data-row";
		const main = document.createElement("span");
		main.className = "hub-data-row__main";
		const text = document.createElement("span");
		const contents = getTransferContentsDescription(transfer);
		const sourceName = getTransferContainerName({transfer, endpoint: "source", characters: targetCharacters});
		const targetName = getTransferContainerName({transfer, endpoint: "target", characters: targetCharacters});
		const isRequest = transfer.status === "proposed";
		text.textContent = isRequest
			? `${targetName} requests ${contents} from ${sourceName}.`
			: `${sourceName} offers ${contents} to ${targetName}.`;
		const target = transfer.targetKind === "character" ? getCharacterById(targetCharacters, transfer.targetId) : null;
		const canAct = isDm || campaign.role === "player";
		const canAccept = canAct && (isRequest
			? isDm
			: isDm || getProjectionOwnerAccountId(target) === session.account.id);
		const canReject = canAct && (canAccept || transfer.actorAccountId === session.account.id);
		const meta = document.createElement("span");
		meta.className = "hub-data-row__meta";
		meta.textContent = canAccept
			? isRequest
				? "DM approval is needed before the stash changes"
				: isDm && getProjectionOwnerAccountId(target) !== session.account.id
					? "You can apply this transfer with DM authority"
					: "Your response is needed"
			: canReject
				? isRequest
					? "Waiting for a DM; you can cancel this request"
					: "Waiting for the recipient; you can cancel this transfer"
				: isRequest ? "Waiting for a DM" : "Waiting for the recipient";
		main.append(text, meta);
		row.append(main);
		if (canReject) {
			const controls = document.createElement("span");
			controls.className = "hub-data-row__controls";
			const pendingResolutionRequest = transferResolutionDrafts.get({campaignId, transferId: transfer.id});
			for (const decision of [...(canAccept ? ["accept"] : []), "reject"]) {
				const button = document.createElement("button");
				button.type = "button";
				button.className = decision === "accept" ? "hub-button hub-button--primary" : "hub-button";
				button.dataset.transferDecision = decision;
				button.textContent = decision === "accept"
					? isRequest ? "Approve" : "Accept"
					: canAccept ? isRequest ? "Decline" : "Reject" : "Cancel";
				button.addEventListener("click", async () => {
					for (const control of controls.querySelectorAll("button")) control.disabled = true;
					let resolutionRequest = transferResolutionDrafts.get({campaignId, transferId: transfer.id});
					if (resolutionRequest && resolutionRequest.decision !== decision) {
						renderError("");
						setTransferInboxRefreshFailure({
							controls,
							meta,
							message: `The ${resolutionRequest.decision === "accept" ? "accept" : "decline"} outcome is not yet confirmed. Refresh the inbox or retry that same decision.`,
							pRetry: pRefreshTransferState,
							isResolutionKnown: false,
							pendingDecision: resolutionRequest.decision,
						});
						return;
					}
					if (!resolutionRequest) {
						let currentContext;
						try {
							currentContext = decision === "accept"
								? await api.pGetCampaignContext({campaignId})
								: null;
							if (!fnIsCurrent()) return;
						} catch (error) {
							if (!fnIsCurrent()) return;
							renderError(error);
							if (!isCampaignReloadRequired) {
								for (const control of controls.querySelectorAll("button")) control.disabled = false;
							}
							return;
						}
						resolutionRequest = transferResolutionDrafts.stage({
							campaignId,
							transferId: transfer.id,
							decision,
							rulesVersionId: currentContext?.rulesVersion?.id || null,
						});
					}
					if (!transferResolutionDrafts.isReplayable(resolutionRequest)) {
						setTransferInboxRefreshFailure({
							controls,
							meta,
							message: "This decision retry is too old to replay safely. Refresh the inbox before acting again.",
							pRetry: pRefreshTransferState,
							isResolutionKnown: true,
						});
						return;
					}
					const outcome = await pResolveTransferAndRefresh({
						pResolve: async () => {
							try {
								const resolution = await api.pResolveTransfer(resolutionRequest);
								transferResolutionDrafts.clear(resolutionRequest);
								return resolution;
							} catch (error) {
								if (!isTransferOutcomeUncertain(error)) transferResolutionDrafts.clear(resolutionRequest);
								throw error;
							}
						},
						pRefresh: pRefreshCurrentTransferState,
					});
					if (!fnIsCurrent()) return;
					if (outcome.state === "resolved_refreshed") {
						transferResolutionDrafts.clear(resolutionRequest);
						renderError("");
						return;
					}
					if (outcome.state === "resolution_failed_refreshed") {
						const isStillPending = outcome.refreshResult.pendingTransferIds.includes(transfer.id);
						renderError(isStillPending ? outcome.resolutionError : "");
						return;
					}
					if (outcome.state === "resolved_refresh_failed") {
						transferResolutionDrafts.clear(resolutionRequest);
						renderError(outcome.refreshError);
						setTransferInboxRefreshFailure({
							controls,
							meta,
							message: `${getInventoryTransferStatusMessage({
								status: outcome.resolution.transfer.status,
								sourceKind: transfer.sourceKind,
								targetKind: transfer.targetKind,
							})} The latest transfer state could not be loaded.`,
							pRetry: pRefreshCurrentTransferState,
							isResolutionKnown: true,
						});
						return;
					}
					const isOutcomeUncertain = isTransferOutcomeUncertain(outcome.resolutionError);
					renderError(outcome.resolutionError);
					setTransferInboxRefreshFailure({
						controls,
						meta,
						message: isOutcomeUncertain
							? "The transfer outcome is not yet confirmed. Refresh the inbox or retry the same decision."
							: "The decision was not applied, and the latest transfer state could not be loaded. Refresh the inbox before acting again.",
						pRetry: pRefreshCurrentTransferState,
						isResolutionKnown: !isOutcomeUncertain,
						pendingDecision: resolutionRequest.decision,
					});
				});
				controls.append(button);
			}
			if (pendingResolutionRequest) {
				const isReplayable = transferResolutionDrafts.isReplayable(pendingResolutionRequest);
				setTransferInboxRefreshFailure({
					controls,
					meta,
					message: isReplayable
						? "The transfer outcome is not yet confirmed. Refresh the inbox or retry the same decision."
						: "This decision retry is too old to replay safely. Refresh the inbox before acting again.",
					pRetry: pRefreshCurrentTransferState,
					isResolutionKnown: !isReplayable,
					pendingDecision: pendingResolutionRequest.decision,
				});
			}
			row.append(controls);
		}
		return row;
	}));
	return {pendingTransferIds, transfers};
}

function getFormFingerprint (form) {
	return JSON.stringify([...form.elements]
		.filter(control => control.id)
		.map(control => [
			control.id,
			control.type === "file"
				? [...(control.files || [])].map(file => `${file.name}:${file.size}:${file.lastModified}`)
				: ["checkbox", "radio"].includes(control.type)
					? control.checked
					: control.value,
		])
		.sort(([idA], [idB]) => idA.localeCompare(idB)));
}

async function pRunFormMutation ({form, fingerprint, fnMutate, idempotencyKey = null}) {
	if (form._hubIsSubmitting) return null;
	if (typeof fingerprint !== "string") throw new TypeError("A mutation fingerprint is required.");
	if (form._hubMutationFingerprint !== fingerprint) {
		form._hubMutationFingerprint = fingerprint;
		form._hubMutationKey = idempotencyKey || crypto.randomUUID();
	} else if (idempotencyKey) {
		if (form._hubMutationKey && form._hubMutationKey !== idempotencyKey) {
			throw new Error("Saved mutation recovery data does not match the pending command.");
		}
		form._hubMutationKey = idempotencyKey;
	}
	form._hubIsSubmitting = true;
	form._hubMutationControlStates = new Map(
		[...form.querySelectorAll("button, input, select, textarea")]
			.map(control => [control, control.disabled]),
	);
	const buttons = [...form.querySelectorAll("button[type='submit']")];
	const buttonStates = buttons.map(button => ({
		button,
		disabled: button.disabled,
		text: button.textContent,
	}));
	form.setAttribute("aria-busy", "true");
	buttonStates.forEach(({button}) => {
		button.disabled = true;
		if (button.dataset.pendingLabel) button.textContent = button.dataset.pendingLabel;
	});
	try {
		const out = await fnMutate(form._hubMutationKey);
		form._hubMutationKey = null;
		form._hubMutationFingerprint = null;
		return out;
	} finally {
		form._hubIsSubmitting = false;
		form.removeAttribute("aria-busy");
		buttonStates.forEach(({button, disabled, text}) => {
			button.disabled = isCampaignReloadRequired || !!form._hubProjectionControlStates
				? true
				: disabled;
			button.textContent = text;
		});
		delete form._hubMutationControlStates;
	}
}

async function pInitCampaignForms ({
	getInventoryTransferStatusMessage,
	campaign,
	campaignId,
	session,
	characters,
	targetCharacters,
	members,
	context,
	events = [],
	getProjectionAuthorizationGeneration = () => 0,
	requestProjectionRefresh = () => {},
	pRefreshInvites,
	roster = [],
}) {
	let currentContext = context;
	// Roster metadata travels beside the projections and is refreshed with them.
	const rosterRef = {current: roster};
	const captureProjectionAuthorization = () => {
		const generation = getProjectionAuthorizationGeneration();
		return () => (
			!isCampaignReloadRequired
			&& getProjectionAuthorizationGeneration() === generation
		);
	};
	const deferredMutationUi = [];
	const deferMutationUi = ({form, fnApply}) => {
		if (typeof fnApply !== "function") return null;
		const entry = {form, fnApply};
		deferredMutationUi.push(entry);
		requestProjectionRefresh();
		return entry;
	};
	const flushDeferredMutationUi = () => {
		const deferred = deferredMutationUi.splice(0);
		for (const entry of deferred) {
			if (entry.form?._hubIsSubmitting || entry.form?._hubProjectionControlStates) {
				deferredMutationUi.push(entry);
				continue;
			}
			entry.fnApply();
		}
	};
	// A committed transfer whose own balance refresh lost the projection fence is confirmed by the
	// live refresh that replaces it. If that refresh fails, recovery must stay transfer-scoped
	// whichever refresh won, rather than leaving only the shared-supplies error.
	let pendingTransferBalanceConfirmation = null;
	const awaitTransferBalanceConfirmation = ({form, successMessage, deferredEntry = null}) => {
		pendingTransferBalanceConfirmation = {form, successMessage, deferredEntry};
		requestProjectionRefresh();
	};
	const settleTransferBalanceConfirmation = ({isLoaded}) => {
		const confirmation = pendingTransferBalanceConfirmation;
		if (!confirmation) return;
		const deferredIndex = deferredMutationUi.indexOf(confirmation.deferredEntry);
		if (isLoaded) {
			// A queued success UI still owns the confirmation until it is flushed.
			if (deferredIndex < 0) pendingTransferBalanceConfirmation = null;
			return;
		}
		pendingTransferBalanceConfirmation = null;
		// The failure replaces the queued success UI so a later flush cannot clobber a new draft.
		if (deferredIndex >= 0) deferredMutationUi.splice(deferredIndex, 1);
		const {form, successMessage} = confirmation;
		for (const type of CURRENCY_TYPES) {
			const input = document.getElementById(`campaign-transfer-${type}`);
			if (input) input.value = "0";
			if (form?._hubProjectionTransferDraft?.currency) form._hubProjectionTransferDraft.currency[type] = "0";
		}
		setTransferRefreshFailure({
			form,
			message: `${successMessage} The latest balances could not be loaded.`,
			pRetry: refresh => pRefreshTransferState({...refresh, fnIsCurrent: captureProjectionAuthorization()}),
		});
	};
	const inviteForm = document.getElementById("campaign-invite-form");
	const inviteOutput = document.getElementById("campaign-invite-output");
	const inviteResult = document.getElementById("campaign-invite-result");
	const inviteCopy = document.getElementById("campaign-invite-copy");
	const isDm = ["dm", "co_dm"].includes(campaign.role);
	const activeRules = context.rulesVersion?.rules;
	if (activeRules) {
		document.getElementById("campaign-rule-tgtt").checked = !!activeRules.enableTgtt;
		document.getElementById("campaign-rule-exhaustion").value = activeRules.exhaustionRules;
		document.getElementById("campaign-rule-carry").checked = !!activeRules.thelemar_carryWeight;
		document.getElementById("campaign-rule-encumbrance-tiers").checked = activeRules.thelemar_encumbranceTiers !== false;
		document.getElementById("campaign-rule-jumping").checked = !!activeRules.thelemar_jumping;
		document.getElementById("campaign-rule-linguistics").checked = !!activeRules.thelemar_linguisticsBonus;
		document.getElementById("campaign-rule-critical").checked = !!activeRules.thelemar_criticalRolls;
		document.getElementById("campaign-rule-peer-targeting").checked = !isCampaignPeerTargetingOff(context.rulesVersion);
	}
	const rulesPolicyManagerPromise = isDm
		? pInitCampaignRulesPolicySurface({
			api,
			campaignId,
			context,
			fnRenderCampaignContext: renderCampaignContext,
			fnRenderError: renderError,
		}).catch(error => {
			renderError(error);
			return null;
		})
		: Promise.resolve(null);
	setHidden(inviteForm, !isDm);
	inviteForm?.addEventListener("submit", async event => {
		event.preventDefault();
		setFormStatus({formId: "campaign-invite-form"});
		try {
			await pRunFormMutation({form: event.currentTarget,
				fingerprint: getFormFingerprint(event.currentTarget),
				fnMutate: async idempotencyKey => {
					const role = document.getElementById("campaign-invite-role").value;
					const result = await api.pCreateInvite({campaignId, role, idempotencyKey});
					const joinUrl = new URL("hub.html", window.location.href);
					joinUrl.hash = `invite=${encodeURIComponent(result.token)}`;
					inviteOutput.value = joinUrl.href;
					setHidden(inviteResult, false);
					setFormStatus({formId: "campaign-invite-form", message: "Invite ready. Copy the link and send it privately."});
					await pRefreshInvites();
					inviteCopy.focus();
				}});
		} catch (error) {
			const message = getErrorMessage(error);
			setFormStatus({formId: "campaign-invite-form", message, isError: true});
			renderError(error);
		}
	});
	inviteCopy?.addEventListener("click", async () => {
		try {
			await navigator.clipboard.writeText(inviteOutput.value);
			setFormStatus({formId: "campaign-invite-form", message: "Invite link copied."});
		} catch {
			inviteOutput.select();
			setFormStatus({formId: "campaign-invite-form", message: "The invite link is selected. Copy it with your browser's copy command."});
		}
	});
	const leave = document.getElementById("campaign-leave");
	setHidden(leave, session.account.id === campaign.ownerAccountId);
	leave?.addEventListener("click", async () => {
		if (!window.confirm(`Leave ${campaign.name}? Your campaign characters will return to personal ownership.`)) return;
		leave.disabled = true;
		try {
			await api.pLeaveCampaign({campaignId, idempotencyKey: crypto.randomUUID()});
			window.location.assign("hub.html");
		} catch (error) {
			renderError(error);
			if (!isCampaignReloadRequired) leave.disabled = false;
		}
	});

	const upload = document.getElementById("campaign-upload-local");
	const uploadControls = document.getElementById("campaign-upload-local-controls");
	const uploadSelect = document.getElementById("campaign-upload-local-select");
	const uploadConfirm = document.getElementById("campaign-upload-local-confirm");
	const uploadCancel = document.getElementById("campaign-upload-local-cancel");
	const uploadStatus = document.getElementById("campaign-upload-local-status");
	let localCharacters = [];
	upload?.addEventListener("click", async () => {
		upload.disabled = true;
		if (uploadStatus) uploadStatus.textContent = "";
		try {
			const {getLocalCharacterDisplayName, pGetLocalCharacters} = await import("./hub-local-character-adapter.js");
			localCharacters = await pGetLocalCharacters();
			if (!localCharacters.length) {
				if (uploadStatus) uploadStatus.textContent = "No local characters are available to copy. Use \"Create character in this campaign\" instead, or create one in the Character Sheet first.";
				return;
			}
			uploadSelect.replaceChildren(...localCharacters.map((character, index) => {
				const option = document.createElement("option");
				option.value = `${index}`;
				option.textContent = getLocalCharacterDisplayName(character);
				return option;
			}));
			setHidden(uploadControls, false);
			uploadSelect.focus();
		} catch (error) {
			renderError(error.message || "Local character storage could not be read.");
		} finally {
			upload.disabled = false;
		}
	});
	uploadCancel?.addEventListener("click", () => {
		setHidden(uploadControls, true);
		upload.focus();
	});
	uploadConfirm?.addEventListener("click", async () => {
		const character = localCharacters[Number(uploadSelect.value)];
		if (!character) return;
		uploadConfirm.disabled = true;
		if (uploadStatus) uploadStatus.textContent = "";
		try {
			const [{getCampaignUploadCharacterData}, {getCampaignCharacterPreflightReport, getCampaignContentViolationMessage}] = await Promise.all([
				import("./hub-local-character-adapter.js"),
				import("./hub-content-policy.js"),
			]);
			const data = getCampaignUploadCharacterData(character);
			// Pre-flight against the campaign's installed rules and content so the player sees exactly what the server
			// would reject before committing. The server remains the authority and re-checks the create below.
			const preflight = getCampaignCharacterPreflightReport({character: data, context: currentContext});
			if (preflight?.total > 0) {
				if (uploadStatus) {
					uploadStatus.textContent = `${getCampaignContentViolationMessage(preflight, {isManager: isCampaignContentManager(campaign)}) || "This character uses content this campaign does not allow."} The local original is unchanged.`;
					uploadStatus.append(" ", getCampaignContentPanelLink());
				}
				return;
			}
			await api.pCreateCharacter({
				clientImportId: character.id,
				campaignId,
				data,
				rulesVersionId: currentContext.rulesVersion?.id || null,
				idempotencyKey: crypto.randomUUID(),
			});
			const charactersNxt = await api.pListCharacters({campaignId});
			renderCharacterList({
				campaignId,
				characters: charactersNxt,
				session,
				isDm: ["dm", "co_dm"].includes(campaign.role),
			});
			applyCampaignRoleLayout({campaign, characters: charactersNxt});
			setHidden(uploadControls, true);
			if (uploadStatus) uploadStatus.textContent = `${character.name || "Character"} was added as a cloud copy. The local original is unchanged.`;
		} catch (error) {
			// Content and rules rejections are about this character, so explain them beside the upload control.
			if (uploadStatus && error instanceof HubApiError && _UPLOAD_CHARACTER_REJECTION_CODES.has(error.code)) {
				// eslint-disable-next-line no-console
				if (error.code === "CONTENT_POLICY_VIOLATION") await pLoadContentViolationMessages().catch(err => console.warn("Failed to load campaign content messages:", err));
				uploadStatus.textContent = `${getErrorMessage(error)} The local original is unchanged.`;
				if (error.code === "CONTENT_POLICY_VIOLATION") uploadStatus.append(" ", getCampaignContentPanelLink());
			} else renderError(error);
		} finally {
			if (!isCampaignReloadRequired) uploadConfirm.disabled = false;
		}
	});

	const dmControls = document.getElementById("campaign-dm-controls");
	setHidden(dmControls, !isDm);
	const dmScreenLink = document.getElementById("campaign-open-dm-screen");
	if (dmScreenLink) dmScreenLink.href = `dmscreen.html?hubCampaign=${encodeURIComponent(campaignId)}`;
	let partyInventory = null;
	const itemAward = await pInitItemAwardComposer({
		context,
		partyInventory,
		targetCharacters,
		events,
		isPartyStashSupported: isPartyStashAwardTargetSupported(session),
	});
	const itemAwardForm = document.getElementById("campaign-item-form");
	const itemAwardDraftStorageKey = getAwardDraftStorageKey({
		accountId: session.account.id,
		campaignId,
	});
	const clearAwardDraftState = () => {
		clearAwardMutationDraft({storageKey: itemAwardDraftStorageKey});
		if (!itemAwardForm) return;
		delete itemAwardForm._hubAwardMutationDraft;
		itemAwardForm._hubMutationKey = null;
		itemAwardForm._hubMutationFingerprint = null;
	};
	let restoredAwardDraft = null;
	let itemAwardRecoveryError = null;
	try {
		restoredAwardDraft = loadAwardMutationDraft({storageKey: itemAwardDraftStorageKey});
	} catch (error) {
		itemAwardRecoveryError = error;
	}
	if (itemAwardForm && restoredAwardDraft) {
		itemAwardForm._hubAwardMutationDraft = restoredAwardDraft;
		itemAwardForm._hubMutationKey = restoredAwardDraft.idempotencyKey;
		itemAwardForm._hubMutationFingerprint = restoredAwardDraft.fingerprint;
		itemAward.setPending(true, {isRetry: true});
		itemAward.setRecoveryDraft(restoredAwardDraft);
		setFormStatus({
			formId: "campaign-item-form",
			message: "The previous award outcome is unknown. Retry before the recovery deadline, or reconcile it from campaign history afterward.",
		});
	}
	if (itemAwardForm && itemAwardRecoveryError) {
		for (const control of itemAwardForm.querySelectorAll("input, textarea, select, button")) control.disabled = true;
		setFormStatus({
			formId: "campaign-item-form",
			message: `${itemAwardRecoveryError.message} Clear this site's saved data only after checking campaign inventories.`,
			isError: true,
		});
	}
	const itemAwardSubmissionForm = itemAwardRecoveryError ? null : itemAwardForm;
	const transferRefreshQueue = new HubTransferRefreshQueue();
	const pRefreshTransferState = (
		refresh = {},
		fnIsCurrentAtAdmission = refresh.fnIsCurrent || captureProjectionAuthorization(),
	) => transferRefreshQueue.pRun(async () => {
		if (!fnIsCurrentAtAdmission()) return {pendingTransferIds: [], isFenced: true};
		let {
			charactersNxt = null,
			targetCharactersNxt = null,
			snapshotNxt = null,
			membersNxt = null,
			partyInventoryNxt = null,
			eventsNxt = null,
			fnIsSnapshotCurrent = () => true,
			isProjectionControlRestoreDeferred = false,
		} = refresh;
		const fnIsCurrent = fnIsCurrentAtAdmission;
		[charactersNxt, targetCharactersNxt, snapshotNxt, membersNxt, partyInventoryNxt, eventsNxt] = await Promise.all([
			charactersNxt,
			targetCharactersNxt,
			snapshotNxt,
			membersNxt,
			partyInventoryNxt,
			eventsNxt,
		]);
		const source = document.getElementById("campaign-transfer-source");
		const target = document.getElementById("campaign-transfer-target");
		const item = document.getElementById("campaign-transfer-entry");
		const form = document.getElementById("campaign-transfer-form");
		const readSelections = () => ({
			source: source?.value,
			target: target?.value,
			item: item?.value,
			quantity: document.getElementById("campaign-transfer-quantity")?.value,
			currency: Object.fromEntries(CURRENCY_TYPES.map(type => [
				type,
				document.getElementById(`campaign-transfer-${type}`)?.value || "",
			])),
		});
		const concealedSelections = form?._hubProjectionTransferDraft || null;
		const selections = concealedSelections || readSelections();
		const [charactersLatest, snapshotLatest, partyInventoryLatest] = await Promise.all([
			charactersNxt ? null : api.pListCharacters({campaignId}),
			targetCharactersNxt || snapshotNxt ? null : api.pGetCampaignSnapshot({campaignId}),
			partyInventoryNxt ? null : api.pGetPartyInventory({campaignId}),
		]);
		if (!fnIsCurrent()) return {pendingTransferIds: [], isFenced: true};
		if (snapshotNxt && !fnIsSnapshotCurrent(snapshotNxt)) return {pendingTransferIds: [], isFenced: true};
		if (!isProjectionControlRestoreDeferred) {
			setProjectionFormControlsConcealed({form, isConcealed: false});
		}
		const acceptedSnapshot = snapshotNxt && fnIsSnapshotCurrent(snapshotNxt)
			? snapshotNxt
			: snapshotLatest;
		const latestSelections = readSelections();
		const selectionsToRestore = concealedSelections || (
			JSON.stringify(latestSelections) !== JSON.stringify(selections)
				? latestSelections
				: selections
		);
		characters.splice(0, characters.length, ...(charactersNxt || charactersLatest));
		const targetCharactersReplacement = targetCharactersNxt || acceptedSnapshot?.characters;
		if (targetCharactersReplacement) targetCharacters.splice(0, targetCharacters.length, ...targetCharactersReplacement);
		if (acceptedSnapshot?.roster) rosterRef.current = acceptedSnapshot.roster;
		if (membersNxt) members.splice(0, members.length, ...membersNxt);
		partyInventory = partyInventoryNxt || partyInventoryLatest;
		if (eventsNxt) itemAward.setEvents(eventsNxt);
		itemAward.setTargets(targetCharacters);
		itemAward.setPartyInventory(partyInventory);

		fillCharacterSelect(source, characters, {
			includeParty: isDm,
			partyInventory,
			ownerAccountId: session.account.id,
		});
		// A character whose identity the owner hid is absent from roster metadata and is
		// therefore not peer-targetable.
		fillCharacterSelect(target, getTargetableProjections({projections: targetCharacters, roster: rosterRef.current}), {includeParty: true, partyInventory});
		if (!isProjectionControlRestoreDeferred) {
			if (source) source.disabled = !source.options.length;
			if (target) target.disabled = !target.options.length;
		}
		const isSourceRestored = [...source.options].some(option => option.value === selectionsToRestore.source);
		const isTargetRestored = [...target.options].some(option => option.value === selectionsToRestore.target);
		if (isSourceRestored) source.value = selectionsToRestore.source;
		if (isTargetRestored) target.value = selectionsToRestore.target;
		syncTransferItemPicker({characters, partyInventory});
		if (
			isSourceRestored
			&& isTargetRestored
			&& [...item.options].some(option => option.value === selectionsToRestore.item)
		) {
			item.value = selectionsToRestore.item;
			syncTransferQuantity();
			const maximum = Number(item.selectedOptions[0]?.dataset.quantity);
			if (Number(selectionsToRestore.quantity) > 0 && Number(selectionsToRestore.quantity) <= maximum) {
				document.getElementById("campaign-transfer-quantity").value = selectionsToRestore.quantity;
			}
		}
		for (const type of CURRENCY_TYPES) {
			const input = document.getElementById(`campaign-transfer-${type}`);
			if (!input) continue;
			input.value = isSourceRestored && isTargetRestored
				? selectionsToRestore.currency?.[type] || "0"
				: "0";
		}
		if (isProjectionControlRestoreDeferred) {
			setProjectionFormControlsConcealed({form, isConcealed: true});
			setProjectionFormControlsConcealed({
				form: document.getElementById("campaign-item-form"),
				isConcealed: true,
			});
		}
		renderPartyInventoryStatus(partyInventory);
		const transferState = await renderPendingTransfers({
			getInventoryTransferStatusMessage,
			campaign,
			campaignId,
			session,
			targetCharacters,
			members,
			pRefreshTransferState,
			fnIsCurrent,
		});
		if (!fnIsCurrent() || transferState.isFenced) return {pendingTransferIds: [], isFenced: true};
		campaignInventoryWorkspace?.replace({partyInventory, characters});
		const restoreTransferControlState = () => {
			if (!fnIsCurrent()) return false;
			const pendingProposal = transferProposalDrafts.get({accountId: session.account.id, campaignId});
			if (pendingProposal) {
				setTransferProposalControls({
					form,
					proposalRequest: pendingProposal,
					characters,
					partyInventory,
					isLocked: true,
				});
				const submit = form?.querySelector("button[type='submit']");
				if (submit && !isCampaignReloadRequired) {
					submit.disabled = false;
					submit.textContent = "Retry transfer";
				}
				delete form?._hubProjectionTransferDraft;
				applyTransferRefreshRecoverySuccess({form});
				const status = document.getElementById("campaign-transfer-form-status");
				if (!status?.textContent || status.textContent === "Latest balances loaded. You can send another transfer.") {
					setFormStatus({
						formId: "campaign-transfer-form",
						message: "The transfer outcome is not yet confirmed. Retry to reconcile the same transfer.",
					});
				}
				return true;
			}
			setTransferProposalControls({form, isLocked: false});
			if (source) source.disabled = !source.options.length;
			if (target) target.disabled = !target.options.length;
			const submit = form?.querySelector("button[type='submit']");
			if (submit && !isCampaignReloadRequired) {
				submit.disabled = !source?.options.length;
				submit.textContent = "Submit transfer";
			}
			delete form?._hubProjectionTransferDraft;
			applyTransferRefreshRecoverySuccess({form});
			const status = document.getElementById("campaign-transfer-form-status");
			if (status?.textContent === "Shared supplies could not be loaded. Retry shared supplies before starting a transfer.") {
				setFormStatus({formId: "campaign-transfer-form", message: "Shared supplies loaded. You can start a transfer."});
			}
			return true;
		};
		if (!isProjectionControlRestoreDeferred) {
			restoreTransferControlState();
		}
		if (isProjectionControlRestoreDeferred) {
			setProjectionFormControlsConcealed({form, isConcealed: true});
		}
		return {
			...transferState,
			restoreTransferControlState,
		};
	}).catch(error => {
		if (fnIsCurrentAtAdmission()) campaignInventoryWorkspace?.setError();
		throw error;
	});

	await renderPendingActions({
		campaign,
		campaignId,
		session,
		targetCharacters,
		members,
		roster: rosterRef.current,
		fnIsCurrent: captureProjectionAuthorization(),
	});
	try {
		await pRefreshTransferState({
			charactersNxt: characters,
			targetCharactersNxt: targetCharacters,
			membersNxt: members,
		});
	} catch (error) {
		if (campaignAuthorizationErrorHandler?.(error)) throw error;
		setFormAvailability({
			formId: "campaign-transfer-form",
			isAvailable: false,
			message: "Shared supplies could not be loaded. Retry shared supplies before starting a transfer.",
		});
	}

	fillCharacterSelect(document.getElementById("campaign-action-target"), getTargetableProjections({projections: targetCharacters, roster: rosterRef.current}));
	fillCharacterSelect(document.getElementById("campaign-xp-target"), characters);
	document.getElementById("campaign-transfer-source")?.addEventListener("change", () => syncTransferItemPicker({characters, partyInventory}));
	document.getElementById("campaign-transfer-entry")?.addEventListener("change", syncTransferQuantity);
	const transferForm = document.getElementById("campaign-transfer-form");
	for (const eventType of ["input", "change"]) {
		transferForm?.addEventListener(eventType, event => updateCapturedCampaignTransferDraft({
			form: transferForm,
			control: event.target,
		}));
	}
	setFormAvailability({
		formId: "campaign-action-form",
		isAvailable: !!document.getElementById("campaign-action-target")?.options.length,
		message: "Add a campaign character before proposing an effect.",
	});
	setFormAvailability({
		formId: "campaign-transfer-form",
		isAvailable: !!partyInventory && !!document.getElementById("campaign-transfer-source")?.options.length,
		message: partyInventory
			? "Add one of your characters before starting a transfer."
			: "Shared supplies could not be loaded. Retry shared supplies before starting a transfer.",
	});
	const pendingTransferProposal = transferProposalDrafts.get({accountId: session.account.id, campaignId});
	if (pendingTransferProposal) {
		const form = document.getElementById("campaign-transfer-form");
		if (!transferProposalDrafts.isReplayable(pendingTransferProposal)) {
			setTransferProposalReplayExpired({
				form,
				proposalRef: {accountId: session.account.id, campaignId},
				proposalRequest: pendingTransferProposal,
				pRefresh: pRefreshTransferState,
			});
		} else {
			setTransferProposalControls({
				form,
				proposalRequest: pendingTransferProposal,
				characters,
				partyInventory,
				isLocked: true,
			});
			const submit = form?.querySelector("button[type='submit']");
			if (submit) {
				submit.disabled = false;
				submit.textContent = "Retry transfer";
			}
			setFormStatus({
				formId: "campaign-transfer-form",
				message: "The previous transfer outcome is not yet confirmed. Retry to reconcile the same transfer.",
				isError: true,
			});
		}
	}
	setFormAvailability({
		formId: "campaign-xp-form",
		isAvailable: !!characters.length,
		message: "Add a campaign character before using this grant.",
	});
	setFormAvailability({
		formId: "campaign-item-form",
		isAvailable: !!targetCharacters.length,
		message: "Add an eligible campaign character before awarding an item.",
	});

	const actionType = document.getElementById("campaign-action-type");
	const actionValue = document.getElementById("campaign-action-value");
	const actionValueLabel = document.getElementById("campaign-action-value-label");
	const actionConditionField = document.getElementById("campaign-action-condition-field");
	const actionCondition = document.getElementById("campaign-action-condition");
	const actionSlotFields = document.getElementById("campaign-action-slot-fields");
	const actionModifierFields = document.getElementById("campaign-action-modifier-fields");
	const actionModifierTargetField = document.getElementById("campaign-action-modifier-target-field");
	const actionModifierTarget = document.getElementById("campaign-action-modifier-target");
	const actionModifierDetails = document.getElementById("campaign-action-modifier-details");
	const actionEffectGroupField = document.getElementById("campaign-action-effect-group-field");
	const actionEffectGroup = document.getElementById("campaign-action-effect-group");
	const actionEffectGroupCastLevelField = document.getElementById("campaign-action-effect-group-cast-level-field");
	const actionEffectGroupCastLevel = document.getElementById("campaign-action-effect-group-cast-level");
	const actionCounterFields = document.getElementById("campaign-action-counter-fields");
	const counterControls = {
		inspiration: document.getElementById("campaign-action-inspiration"),
		exhaustionDelta: document.getElementById("campaign-action-exhaustion-delta"),
		resourceBinding: document.getElementById("campaign-action-resource-binding"),
		hitDie: document.getElementById("campaign-action-hit-die"),
		deathSaveSuccesses: document.getElementById("campaign-action-death-save-successes"),
		deathSaveFailures: document.getElementById("campaign-action-death-save-failures"),
	};
	// Mirrors the server's closed `hp.temp_grant` bound; the server remains the authority.
	const SEMANTIC_TEMP_HP_GRANT_MAX_UI = 200;
	const modifierControls = {
		name: document.getElementById("campaign-action-modifier-name"),
		type: document.getElementById("campaign-action-modifier-type"),
		value: document.getElementById("campaign-action-modifier-value"),
		note: document.getElementById("campaign-action-modifier-note"),
		conditional: document.getElementById("campaign-action-modifier-conditional"),
		duration: document.getElementById("campaign-action-modifier-duration"),
		setMinimum: document.getElementById("campaign-action-modifier-set-minimum"),
		bonusDie: document.getElementById("campaign-action-modifier-bonus-die"),
		abilityMod: document.getElementById("campaign-action-modifier-ability-mod"),
		enabled: document.getElementById("campaign-action-modifier-enabled"),
		advantage: document.getElementById("campaign-action-modifier-advantage"),
		disadvantage: document.getElementById("campaign-action-modifier-disadvantage"),
		perLevel: document.getElementById("campaign-action-modifier-per-level"),
		proficiencyBonus: document.getElementById("campaign-action-modifier-proficiency"),
		halfProficiency: document.getElementById("campaign-action-modifier-half-proficiency"),
	};
	let isModifierDraftDirty = false;
	let modifierDraftContext = null;
	let pendingNamedModifierCommand = null;
	const getModifierDraftContext = () => JSON.stringify({
		targetId: document.getElementById("campaign-action-target")?.value?.split(":")[1] || null,
		actionType: actionType.value,
		modifierId: actionModifierTarget?.value || null,
	});
	let namedModifierActionsAvailable = false;
	let dmTypedActionsAvailable = false;
	let effectGroupCapability = null;
	const getCurrentTargetNamedModifiers = () => {
		const targetId = document.getElementById("campaign-action-target")?.value?.split(":")[1];
		if (!targetId) return [];
		const target = getCharacterById(targetCharacters, targetId);
		if (!isCanonicalProjection(target)) return [];
		const modifiers = getCanonicalCharacter(target)?.data?.namedModifiers;
		return Array.isArray(modifiers) ? modifiers : [];
	};
	const getActiveTargetEffectGroupKeys = () => new Set(getCurrentTargetNamedModifiers()
		.map(modifier => modifier?.effectGroup?.key)
		.filter(key => typeof key === "string"));
	const pRefreshEffectGroupOptions = () => {
		const previousValue = actionEffectGroup.value;
		const groups = effectGroupCapability?.groups || [];
		const activeKeys = actionType.value === "effect_group_remove" ? getActiveTargetEffectGroupKeys() : null;
		const options = groups.filter(group => !activeKeys || activeKeys.has(group.key));
		if (!options.length) {
			const option = document.createElement("option");
			option.value = "";
			option.textContent = activeKeys ? "No curated effects on this character" : "No curated effects are available";
			actionEffectGroup.replaceChildren(option);
			return;
		}
		actionEffectGroup.replaceChildren(...options.map(group => {
			const option = document.createElement("option");
			option.value = group.key;
			option.textContent = `${group.name} (${group.kind}, ${group.source})`;
			return option;
		}));
		if (options.some(group => group.key === previousValue)) actionEffectGroup.value = previousValue;
	};
	const getSelectedEffectGroup = () => effectGroupCapability?.groups?.find(group => group.key === actionEffectGroup.value) || null;
	const syncEffectGroupCastLevel = ({isApply}) => {
		const castLevel = isApply ? getSelectedEffectGroup()?.castLevel : null;
		setHidden(actionEffectGroupCastLevelField, !castLevel);
		actionEffectGroupCastLevel.disabled = !castLevel;
		if (!castLevel) return;
		const previousValue = actionEffectGroupCastLevel.value;
		const levels = [];
		for (let level = castLevel.min; level <= 9; ++level) levels.push(`${level}`);
		actionEffectGroupCastLevel.replaceChildren(...levels.map(level => {
			const option = document.createElement("option");
			option.value = level;
			option.textContent = ({2: "2nd", 3: "3rd"})[level] || `${level}th`;
			return option;
		}));
		if (levels.includes(previousValue)) actionEffectGroupCastLevel.value = previousValue;
	};
	const getCurrentTargetModifiers = () => {
		const targetId = document.getElementById("campaign-action-target")?.value?.split(":")[1];
		if (!targetId) return [];
		const target = getCharacterById(targetCharacters, targetId);
		if (!isCanonicalProjection(target)) return [];
		const modifiers = getCanonicalCharacter(target)?.data?.namedModifiers;
		if (!Array.isArray(modifiers)) return [];
		return modifiers.filter(modifier => {
			if (
				!modifier
				|| typeof modifier.id !== "string"
				|| !modifier.id
				|| Object.hasOwn(modifier, "sourceFeatureId")
				|| Object.hasOwn(modifier, "sourceType")
				|| modifier._divineFavor
				|| `${modifier.id || ""}`.startsWith("divineFavor:")
				// Curated effect-group members are only removable as a group.
				|| modifier.effectGroup != null
			) return false;
			return modifiers.filter(candidate => candidate?.id === modifier.id).length === 1;
		});
	};
	const getSelectedTargetModifier = () => getCurrentTargetModifiers().find(modifier => modifier.id === actionModifierTarget?.value);
	const syncModifierControls = ({modifier = null, isAdd = false} = {}) => {
		const context = getModifierDraftContext();
		if (isModifierDraftDirty && modifierDraftContext === context) return;
		modifierControls.name.value = modifier?.name || "";
		modifierControls.type.value = modifier?.type || "";
		modifierControls.value.value = modifier?.value ?? "";
		modifierControls.note.value = modifier?.note || "";
		modifierControls.conditional.value = modifier?.conditional || "";
		modifierControls.duration.value = modifier?.duration || "";
		modifierControls.setMinimum.value = modifier?.setMinimum ?? "";
		modifierControls.bonusDie.value = modifier?.bonusDie || "";
		modifierControls.abilityMod.value = modifier?.abilityMod || "";
		for (const field of ["enabled", "advantage", "disadvantage", "perLevel", "proficiencyBonus", "halfProficiency"]) {
			modifierControls[field].checked = modifier ? !!modifier[field] : field === "enabled" && isAdd;
		}
		modifierDraftContext = context;
		isModifierDraftDirty = false;
	};
	const pRefreshModifierOptions = () => {
		const previousValue = actionModifierTarget.value;
		const modifiers = getCurrentTargetModifiers();
		actionModifierTarget.replaceChildren();
		if (!modifiers.length) {
			const option = document.createElement("option");
			option.value = "";
			option.textContent = "No editable custom modifiers on this character";
			actionModifierTarget.append(option);
			actionModifierTarget.disabled = true;
			syncModifierControls();
			return;
		}
		for (const modifier of modifiers) {
			const option = document.createElement("option");
			option.value = modifier.id;
			option.textContent = `${modifier.name} (${modifier.type})`;
			actionModifierTarget.append(option);
		}
		if (modifiers.some(modifier => modifier.id === previousValue)) actionModifierTarget.value = previousValue;
		actionModifierTarget.disabled = !["named_modifier_update", "named_modifier_remove"].includes(actionType.value);
		syncModifierControls({modifier: getSelectedTargetModifier()});
	};
	const conditionCatalogByUid = new Map();
	let conditionCatalogModule = null;
	let conditionCatalogState = "idle";
	let conditionCatalogGeneration = 0;
	let conditionCatalogModuleAttemptIndex = 0;
	let campaignConditionBrewContent = context.brewBundle?.content;
	let activeConditionCatalog = [];
	const getCurrentTargetConditions = () => {
		if (actionType.value !== "condition_remove") return [];
		const targetId = document.getElementById("campaign-action-target")?.value?.split(":")[1];
		if (!targetId) return [];
		const target = getCharacterById(targetCharacters, targetId);
		if (!isCanonicalProjection(target)) return [];
		const conditions = getCanonicalCharacter(target)?.data?.conditions;
		return Array.isArray(conditions) ? conditions : [];
	};
	const pRefreshConditionOptions = () => {
		const previousValue = actionCondition.value;
		conditionCatalogByUid.clear();
		if (conditionCatalogState !== "ready" || !conditionCatalogModule) {
			const option = document.createElement("option");
			option.value = "";
			option.textContent = ["module_failed", "module_exhausted", "data_failed"].includes(conditionCatalogState)
				? "Condition/disease catalog unavailable"
				: "Loading conditions and diseases...";
			actionCondition.replaceChildren(option);
			return;
		}
		const conditions = conditionCatalogModule.getCampaignConditionCatalog({
			siteData: {condition: activeConditionCatalog},
			additionalConditions: getCurrentTargetConditions(),
		});
		actionCondition.replaceChildren(...conditions.map(condition => {
			const option = document.createElement("option");
			option.value = conditionCatalogModule.getCampaignConditionUid(condition);
			option.textContent = `${condition.name} (${condition.source})`;
			conditionCatalogByUid.set(option.value, condition);
			return option;
		}));
		if (conditionCatalogByUid.has(previousValue)) actionCondition.value = previousValue;
	};
	const getCurrentTargetCanonicalData = () => {
		const targetId = document.getElementById("campaign-action-target")?.value?.split(":")[1];
		if (!targetId) return null;
		const target = getCharacterById(targetCharacters, targetId);
		return isCanonicalProjection(target) ? getCanonicalCharacter(target)?.data || null : null;
	};
	const counterFieldGroups = {
		inspiration: document.getElementById("campaign-action-inspiration-field"),
		exhaustion: document.getElementById("campaign-action-exhaustion-field"),
		resource: document.getElementById("campaign-action-resource-field"),
		hitDie: document.getElementById("campaign-action-hit-die-field"),
		deathSaves: document.getElementById("campaign-action-death-save-fields"),
	};
	const refreshCounterOptions = () => {
		const data = getCurrentTargetCanonicalData();
		const resourceOptions = getDmCounterResourceOptions(data);
		const previousBinding = counterControls.resourceBinding.value;
		if (resourceOptions.length) {
			counterControls.resourceBinding.replaceChildren(...resourceOptions.map(({value, label}) => {
				const option = document.createElement("option");
				option.value = value;
				option.textContent = label;
				return option;
			}));
			if (resourceOptions.some(option => option.value === previousBinding)) counterControls.resourceBinding.value = previousBinding;
		} else {
			const option = document.createElement("option");
			option.value = "";
			option.textContent = "No feature resources or charged items available for this target";
			counterControls.resourceBinding.replaceChildren(option);
		}
		const previousDie = counterControls.hitDie.value;
		counterControls.hitDie.replaceChildren(...getDmCounterHitDieOptions(data).map(({value, label}) => {
			const option = document.createElement("option");
			option.value = value;
			option.textContent = label;
			return option;
		}));
		if (previousDie) counterControls.hitDie.value = previousDie;
		return resourceOptions.length > 0;
	};
	const syncCounterFields = type => {
		const isCounter = isDmCounterActionType(type);
		const isResource = ["resource_spend", "resource_restore"].includes(type);
		const hasResources = isCounter ? refreshCounterOptions() : false;
		setHidden(actionCounterFields, !isCounter);
		actionCounterFields.disabled = !isCounter;
		setHidden(counterFieldGroups.inspiration, type !== "inspiration_set");
		setHidden(counterFieldGroups.exhaustion, type !== "exhaustion_adjust");
		setHidden(counterFieldGroups.resource, !isResource);
		setHidden(counterFieldGroups.hitDie, !["hit_dice_spend", "hit_dice_restore"].includes(type));
		setHidden(counterFieldGroups.deathSaves, type !== "death_save_set");
		counterControls.inspiration.disabled = type !== "inspiration_set";
		counterControls.exhaustionDelta.disabled = type !== "exhaustion_adjust";
		counterControls.resourceBinding.disabled = !isResource || !hasResources;
		counterControls.hitDie.disabled = !["hit_dice_spend", "hit_dice_restore"].includes(type);
		counterControls.deathSaveSuccesses.disabled = type !== "death_save_set";
		counterControls.deathSaveFailures.disabled = type !== "death_save_set";
	};
	const syncActionFields = ({isRetryConditionCatalog = true} = {}) => {
		const type = actionType.value;
		const isSlot = ["spell_slot_spend", "spell_slot_restore"].includes(type);
		const isCondition = ["condition_add", "condition_remove"].includes(type);
		const isModifier = ["named_modifier_add", "named_modifier_update", "named_modifier_remove"].includes(type);
		const isModifierSelection = ["named_modifier_update", "named_modifier_remove"].includes(type);
		const isModifierRemove = type === "named_modifier_remove";
		const isEffectGroup = ["effect_group_apply", "effect_group_remove"].includes(type);
		const isCounterWithoutAmount = ["inspiration_set", "exhaustion_adjust", "death_save_set"].includes(type);
		syncCounterFields(type);
		setHidden(actionEffectGroupField, !isEffectGroup);
		if (isEffectGroup) pRefreshEffectGroupOptions();
		actionEffectGroup.disabled = !isEffectGroup || !actionEffectGroup.value;
		syncEffectGroupCastLevel({isApply: type === "effect_group_apply" && !actionEffectGroup.disabled});
		setHidden(actionSlotFields, !isSlot);
		setHidden(actionConditionField, !isCondition);
		setHidden(actionModifierFields, !isModifier);
		setHidden(actionModifierTargetField, !isModifierSelection);
		setHidden(actionModifierDetails, isModifierRemove);
		actionModifierFields.disabled = !isModifier;
		actionModifierTarget.disabled = !isModifierSelection || !actionModifierTarget.options.length || !actionModifierTarget.value;
		setHidden(actionValueLabel, isSlot || isCondition || isModifier || isEffectGroup || isCounterWithoutAmount);
		setHidden(actionValue, isSlot || isCondition || isModifier || isEffectGroup || isCounterWithoutAmount);
		if (isCondition) {
			pRefreshConditionOptions();
			if (isRetryConditionCatalog && ["idle", "module_failed", "data_failed"].includes(conditionCatalogState)) {
				void pRefreshConditionCatalog({
					campaignBrewContent: campaignConditionBrewContent,
				});
			}
		}
		actionCondition.disabled = !isCondition || !conditionCatalogByUid.size;
		actionValue.disabled = isSlot || isCondition || isModifier || isEffectGroup || isCounterWithoutAmount;
		actionValue.required = !isSlot && !isCondition && !isModifier && !isEffectGroup && !isCounterWithoutAmount;
		const actionSubmit = document.querySelector("#campaign-action-form button[type='submit']");
		if (actionSubmit) {
			actionSubmit.textContent = isModifier
				? ({named_modifier_add: "Add modifier", named_modifier_update: "Save modifier", named_modifier_remove: "Remove modifier"})[type]
				: type === "effect_group_remove" ? "Remove effect" : "Apply effect";
		}
		if (isEffectGroup || isCounterWithoutAmount) return;
		if (isSlot || isCondition || isModifier) {
			if (isModifierSelection) pRefreshModifierOptions();
			else if (isModifier) syncModifierControls({isAdd: true});
			return;
		}
		const configuration = {
			damage: {label: "Damage amount", type: "number", placeholder: "1"},
			healing: {label: "Healing amount", type: "number", placeholder: "1"},
			hp_temp_grant: {label: "Temporary hit points (replaces a smaller amount)", type: "number", placeholder: "1", max: `${SEMANTIC_TEMP_HP_GRANT_MAX_UI}`},
			hp_temp_set: {label: "Temporary hit points (replaces any amount; 0 clears)", type: "number", placeholder: "0", min: "0", max: "200"},
			resource_spend: {label: "Uses to spend", type: "number", placeholder: "1", max: "100"},
			resource_restore: {label: "Uses to restore", type: "number", placeholder: "1", max: "100"},
			pact_slot_spend: {label: "Pact slots to spend", type: "number", placeholder: "1", max: "4"},
			pact_slot_restore: {label: "Pact slots to restore", type: "number", placeholder: "1", max: "4"},
			hit_dice_spend: {label: "Hit dice to spend", type: "number", placeholder: "1", max: "20"},
			hit_dice_restore: {label: "Hit dice to restore", type: "number", placeholder: "1", max: "20"},
		}[type];
		actionValueLabel.textContent = configuration.label;
		actionValue.type = configuration.type;
		actionValue.inputMode = configuration.type === "number" ? "numeric" : "text";
		actionValue.placeholder = configuration.placeholder;
		actionValue.min = configuration.min || (configuration.type === "number" ? "1" : "");
		actionValue.max = configuration.max || "";
	};
	const pRefreshConditionCatalog = async ({campaignBrewContent}) => {
		const generation = ++conditionCatalogGeneration;
		campaignConditionBrewContent = campaignBrewContent;
		conditionCatalogState = conditionCatalogModule ? "loading_data" : "loading_module";
		pRefreshConditionOptions();
		actionCondition.disabled = true;
		let module = conditionCatalogModule;
		if (!module) {
			const conditionCatalogModuleUrl = CONDITION_CATALOG_MODULE_URLS[conditionCatalogModuleAttemptIndex++];
			if (!conditionCatalogModuleUrl) {
				conditionCatalogState = "module_exhausted";
				pRefreshConditionOptions();
				setFormStatus({
					formId: "campaign-action-form",
					message: "Condition and disease options are unavailable until this page is reloaded.",
					isError: true,
				});
				actionCondition.disabled = true;
				return false;
			}
			try {
				conditionCatalogModule = await import(conditionCatalogModuleUrl);
				module = conditionCatalogModule;
			} catch (error) {
				if (generation !== conditionCatalogGeneration) return false;
				activeConditionCatalog = [];
				conditionCatalogState = conditionCatalogModuleAttemptIndex < CONDITION_CATALOG_MODULE_URLS.length
					? "module_failed"
					: "module_exhausted";
				pRefreshConditionOptions();
				setFormStatus({
					formId: "campaign-action-form",
					message: conditionCatalogState === "module_exhausted"
						? "Condition and disease options are unavailable until this page is reloaded."
						: getErrorMessage(error),
					isError: true,
				});
				actionCondition.disabled = true;
				return false;
			}
			if (generation !== conditionCatalogGeneration) return false;
		}
		conditionCatalogState = "loading_data";
		try {
			const catalog = await module.pLoadCampaignConditionCatalog({campaignBrewContent});
			if (generation !== conditionCatalogGeneration) return false;
			activeConditionCatalog = catalog;
			conditionCatalogState = "ready";
			setFormStatus({formId: "campaign-action-form"});
			syncActionFields();
			return true;
		} catch (error) {
			if (generation !== conditionCatalogGeneration) return false;
			activeConditionCatalog = [];
			conditionCatalogState = "data_failed";
			pRefreshConditionOptions();
			setFormStatus({
				formId: "campaign-action-form",
				message: getErrorMessage(error),
				isError: true,
			});
			actionCondition.disabled = true;
			return false;
		}
	};
	actionType?.addEventListener("change", () => {
		isModifierDraftDirty = false;
		modifierDraftContext = null;
		syncActionFields();
	});
	document.getElementById("campaign-action-target")?.addEventListener("change", () => {
		isModifierDraftDirty = false;
		modifierDraftContext = null;
		syncActionFields();
	});
	actionEffectGroup?.addEventListener("change", () => syncEffectGroupCastLevel({isApply: actionType.value === "effect_group_apply"}));
	actionModifierTarget?.addEventListener("change", () => {
		isModifierDraftDirty = false;
		modifierDraftContext = null;
		syncModifierControls({modifier: getSelectedTargetModifier()});
	});
	for (const control of Object.values(modifierControls)) {
		control.addEventListener("input", () => {
			isModifierDraftDirty = true;
			modifierDraftContext = getModifierDraftContext();
		});
		control.addEventListener("change", () => {
			isModifierDraftDirty = true;
			modifierDraftContext = getModifierDraftContext();
		});
	}
	for (const option of actionType.querySelectorAll("[data-named-modifier-action], [data-effect-group-action], [data-dm-typed-action]")) {
		option.hidden = true;
		option.disabled = true;
	}
	const counterOptionGroup = actionType.querySelector("[data-dm-typed-action-group]");
	if (counterOptionGroup) {
		counterOptionGroup.hidden = true;
		counterOptionGroup.disabled = true;
	}
	const isCurrentMetaResponse = captureProjectionAuthorization();
	void api.pGetMeta().then(meta => {
		if (!isCurrentMetaResponse()) return;
		namedModifierActionsAvailable = meta?.capabilities?.includes(HUB_CAPABILITY_NAMED_MODIFIER_ACTIONS) || false;
		for (const option of actionType.querySelectorAll("[data-named-modifier-action]")) {
			option.hidden = !namedModifierActionsAvailable;
			option.disabled = !namedModifierActionsAvailable;
		}
		if (!namedModifierActionsAvailable && (actionType.value.startsWith("named_modifier_") || actionType.value === "hp_temp_grant")) actionType.value = "damage";
		// Counter kinds are v2 structured operations on the same protocol, so they also need the named-modifier gate.
		dmTypedActionsAvailable = namedModifierActionsAvailable && (meta?.capabilities?.includes(HUB_CAPABILITY_DM_TYPED_ACTIONS) || false);
		for (const option of actionType.querySelectorAll("[data-dm-typed-action]")) {
			option.hidden = !dmTypedActionsAvailable;
			option.disabled = !dmTypedActionsAvailable;
		}
		if (counterOptionGroup) {
			counterOptionGroup.hidden = !dmTypedActionsAvailable;
			counterOptionGroup.disabled = !dmTypedActionsAvailable;
		}
		if (!dmTypedActionsAvailable && isDmCounterActionType(actionType.value)) actionType.value = "damage";
		effectGroupCapability = namedModifierActionsAvailable
			&& typeof meta?.effectGroups?.mechanicsVersion === "string"
			&& Array.isArray(meta.effectGroups.groups)
			&& meta.effectGroups.groups.length
			? meta.effectGroups
			: null;
		for (const option of actionType.querySelectorAll("[data-effect-group-action]")) {
			option.hidden = !effectGroupCapability;
			option.disabled = !effectGroupCapability;
		}
		if (!effectGroupCapability && actionType.value.startsWith("effect_group_")) actionType.value = "damage";
		syncActionFields();
	}).catch(error => {
		if (!isCurrentMetaResponse()) return;
		setFormStatus({
			formId: "campaign-action-form",
			message: `Custom modifier actions are unavailable until this Hub server advertises support. ${getErrorMessage(error)}`,
			isError: true,
		});
	});
	syncActionFields();
	const pRefreshContextBoundControls = async ({context: contextNxt}) => {
		currentContext = contextNxt;
		campaignConditionBrewContent = contextNxt.brewBundle?.content;
		itemAward.setCampaignBrewContent(campaignConditionBrewContent);
		if (conditionCatalogState === "idle") return true;
		if (conditionCatalogState === "module_exhausted") return false;
		return pRefreshConditionCatalog({campaignBrewContent: campaignConditionBrewContent});
	};

	document.getElementById("campaign-action-form")?.addEventListener("submit", async event => {
		event.preventDefault();
		const fnIsCurrent = captureProjectionAuthorization();
		const formId = "campaign-action-form";
		const form = event.currentTarget;
		let attemptedNamedModifierCommand = pendingNamedModifierCommand;
		const modifierRequestFingerprint = pendingNamedModifierCommand?.fingerprint || getFormFingerprint(form);
		setFormStatus({formId});
		try {
			const result = await pRunFormMutation({form,
				fingerprint: modifierRequestFingerprint,
				idempotencyKey: pendingNamedModifierCommand?.idempotencyKey || null,
				fnMutate: async idempotencyKey => {
					if (pendingNamedModifierCommand) {
						attemptedNamedModifierCommand = pendingNamedModifierCommand;
						return api.pCreateStructuredAction({
							campaignId,
							...pendingNamedModifierCommand.body,
							idempotencyKey: pendingNamedModifierCommand.idempotencyKey,
						});
					}
					const type = document.getElementById("campaign-action-type").value;
					const targetCharacterId = document.getElementById("campaign-action-target").value.split(":")[1];
					if (!targetCharacterId) throw new Error("Choose a target character.");
					const rawValue = document.getElementById("campaign-action-value").value.trim();
					if (["damage", "healing"].includes(type) && !(Number(rawValue) > 0)) {
						throw new Error("Enter a positive amount.");
					}
					if (type === "hp_temp_grant" && !(/^\d+$/.test(rawValue) && Number(rawValue) >= 1 && Number(rawValue) <= SEMANTIC_TEMP_HP_GRANT_MAX_UI)) {
						throw new Error(`Enter a whole number of temporary hit points from 1 to ${SEMANTIC_TEMP_HP_GRANT_MAX_UI}.`);
					}
					const isEffectGroupAction = ["effect_group_apply", "effect_group_remove"].includes(type);
					const isCounterAction = isDmCounterActionType(type);
					const isModifierAction = isEffectGroupAction || isCounterAction || ["named_modifier_add", "named_modifier_update", "named_modifier_remove", "hp_temp_grant"].includes(type);
					if (isCounterAction && !dmTypedActionsAvailable) {
						throw new Error("This Hub server does not support DM counter actions. Refresh after the server is updated.");
					}
					if (isModifierAction && !namedModifierActionsAvailable) {
						throw new Error("This Hub server does not support custom modifier actions. Refresh after the server is updated.");
					}
					const counterOperation = isCounterAction
						? getDmCounterOperation(type, {
							amount: rawValue,
							inspiration: counterControls.inspiration.value,
							delta: counterControls.exhaustionDelta.value,
							binding: counterControls.resourceBinding.value,
							die: counterControls.hitDie.value,
							successes: counterControls.deathSaveSuccesses.value,
							failures: counterControls.deathSaveFailures.value,
						})
						: null;
					const effectGroup = isEffectGroupAction
						? effectGroupCapability?.groups?.find(group => group.key === actionEffectGroup.value) || null
						: null;
					if (isEffectGroupAction && !effectGroup) throw new Error("Choose a curated effect.");
					const effectGroupCastLevel = type === "effect_group_apply" && effectGroup?.castLevel
						? Number(actionEffectGroupCastLevel.value)
						: null;
					if (effectGroupCastLevel != null && !(Number.isInteger(effectGroupCastLevel) && effectGroupCastLevel >= effectGroup.castLevel.min && effectGroupCastLevel <= 9)) {
						throw new Error(`Choose a spell level from ${effectGroup.castLevel.min} to 9.`);
					}
					const condition = conditionCatalogByUid.get(actionCondition.value) || null;
					if (["condition_add", "condition_remove"].includes(type) && !condition) throw new Error("Choose a condition.");
					if (
						type === "condition_remove"
						&& effectGroupCapability?.groups?.some(group => group.kind === "disease"
							&& group.name.toLowerCase() === condition.name.toLowerCase()
							&& group.source.toLowerCase() === condition.source.toLowerCase()
							&& getActiveTargetEffectGroupKeys().has(group.key))
					) throw new Error(`${condition.name} has linked effects; use Remove curated effect to remove it.`);
					const slotLevel = Number(document.getElementById("campaign-action-slot-level").value);
					const slotAmount = Number(document.getElementById("campaign-action-slot-amount").value);
					if (["spell_slot_spend", "spell_slot_restore"].includes(type) && (!Number.isInteger(slotLevel) || slotLevel < 1 || slotLevel > 9)) {
						throw new Error("Choose a spell-slot level from 1 to 9.");
					}
					if (["spell_slot_spend", "spell_slot_restore"].includes(type) && (!Number.isInteger(slotAmount) || slotAmount < 1)) {
						throw new Error("Enter a whole number of spell slots of at least 1.");
					}
					const modifierId = isModifierAction ? actionModifierTarget.value : "";
					let modifier = null;
					if (type === "named_modifier_add" || type === "named_modifier_update") {
						const value = modifierControls.value.value.trim();
						if (!value || !Number.isFinite(Number(value))) throw new Error("Enter a finite modifier value.");
						const fields = {
							name: modifierControls.name.value.trim(),
							type: modifierControls.type.value.trim(),
							value: Number(value),
							note: modifierControls.note.value.trim(),
							conditional: modifierControls.conditional.value.trim(),
							duration: modifierControls.duration.value.trim(),
							enabled: modifierControls.enabled.checked,
							advantage: modifierControls.advantage.checked,
							disadvantage: modifierControls.disadvantage.checked,
							perLevel: modifierControls.perLevel.checked,
							proficiencyBonus: modifierControls.proficiencyBonus.checked,
							halfProficiency: modifierControls.halfProficiency.checked,
						};
						if (type === "named_modifier_add") {
							const minimum = modifierControls.setMinimum.value.trim();
							const bonusDie = modifierControls.bonusDie.value.trim();
							const abilityMod = modifierControls.abilityMod.value;
							if (minimum) fields.setMinimum = Number(minimum);
							if (bonusDie) fields.bonusDie = bonusDie;
							if (abilityMod) fields.abilityMod = abilityMod;
							modifier = fields;
						} else {
							if (!modifierId) throw new Error("Choose an existing custom modifier.");
							fields.setMinimum = modifierControls.setMinimum.value.trim() ? Number(modifierControls.setMinimum.value) : null;
							fields.bonusDie = modifierControls.bonusDie.value.trim() || null;
							fields.abilityMod = modifierControls.abilityMod.value || null;
							modifier = fields;
						}
					}
					if (["named_modifier_update", "named_modifier_remove"].includes(type) && !modifierId) {
						throw new Error("Choose an existing custom modifier.");
					}
					const operation = counterOperation || (["spell_slot_spend", "spell_slot_restore"].includes(type)
						? {
							kind: type === "spell_slot_spend" ? "spell_slot.spend" : "spell_slot.restore",
							version: 1,
							arguments: {level: slotLevel, amount: slotAmount},
						}
						: ["damage", "healing"].includes(type)
							? {
								kind: type === "damage" ? "hp.damage" : "hp.heal",
								version: 1,
								arguments: {amount: Number(rawValue)},
							}
							: ["condition_add", "condition_remove"].includes(type)
								? {
									kind: type === "condition_add" ? "condition.add" : "condition.remove",
									version: 1,
									arguments: {condition},
								}
								: type === "named_modifier_add"
									? {kind: "named_modifier.add", version: 2, arguments: {modifier}}
									: type === "named_modifier_update"
										? {kind: "named_modifier.update", version: 2, arguments: {modifierId, updates: modifier}}
										: type === "named_modifier_remove"
											? {kind: "named_modifier.remove", version: 2, arguments: {modifierId}}
											: type === "hp_temp_grant"
												? {kind: "hp.temp_grant", version: 2, arguments: {amount: Number(rawValue)}}
												: isEffectGroupAction
													? {
														kind: type === "effect_group_apply" ? "effect_group.apply" : "effect_group.remove",
														version: 2,
														arguments: {
															group: {kind: effectGroup.kind, ref: {name: effectGroup.name, source: effectGroup.source}},
															mechanicsVersion: effectGroupCapability.mechanicsVersion,
															...(effectGroupCastLevel != null ? {choice: {castLevel: effectGroupCastLevel}} : {}),
														},
													}
													: null);
					if (!operation) throw new Error("Choose a supported effect.");
					const body = {
						targetCharacterId,
						operation,
					};
					if (isModifierAction) {
						pendingNamedModifierCommand = {
							fingerprint: modifierRequestFingerprint,
							idempotencyKey,
							actionType: type,
							body,
							scope: {
								accountId: session.account.id,
								campaignId,
								targetCharacterId,
							},
						};
						attemptedNamedModifierCommand = pendingNamedModifierCommand;
					}
					return api.pCreateStructuredAction({
						campaignId,
						...body,
						idempotencyKey,
					});
				}});
			if (!result) return;
			const confirmedModifierCommand = pendingNamedModifierCommand;
			pendingNamedModifierCommand = null;
			// A confirmed exact retry must not discard a newer draft typed while its outcome was unconfirmed.
			const hasNewerDraft = !!confirmedModifierCommand && getFormFingerprint(form) !== confirmedModifierCommand.fingerprint;
			if (confirmedModifierCommand) {
				isModifierDraftDirty = hasNewerDraft;
				if (!hasNewerDraft) modifierDraftContext = null;
			}
			const counterStatusMessage = getDmCounterStatusMessage(confirmedModifierCommand?.body?.operation, {changed: result?.operation?.changed});
			const statusMessage = counterStatusMessage || (result?.operation?.changed === false
				? "Effect recorded; the character was already in that state."
				: document.getElementById("campaign-action-type").value === "named_modifier_update"
					? "Custom modifier updated."
					: document.getElementById("campaign-action-type").value === "named_modifier_remove"
						? "Custom modifier removed."
						: document.getElementById("campaign-action-type").value === "effect_group_remove"
							? "Curated effect removed."
							: document.getElementById("campaign-action-type").value === "hp_temp_grant"
								? "Temporary hit points granted."
								: "Effect applied.");
			if (!fnIsCurrent()) {
				deferMutationUi({
					form,
					fnApply: () => {
						if (!hasNewerDraft) document.getElementById("campaign-action-value").value = "";
						if (document.getElementById("campaign-action-type").value === "named_modifier_add") syncModifierControls({isAdd: true});
						setFormStatus({formId, message: statusMessage});
					},
				});
				return;
			}
			if (!hasNewerDraft) document.getElementById("campaign-action-value").value = "";
			setFormStatus({formId, message: statusMessage});
			try {
				await renderPendingActions({
					campaign,
					campaignId,
					session,
					targetCharacters,
					members,
					roster: rosterRef.current,
					fnIsCurrent,
				});
			} catch (refreshError) {
				if (!fnIsCurrent()) return;
				if (campaignAuthorizationErrorHandler?.(refreshError)) return;
				if (isSignOutCancellation(refreshError)) return;
				setFormStatus({
					formId,
					message: `${statusMessage} Pending requests could not be refreshed; use Refresh to retry the read.`,
				});
				// A Hub refusal or outage is expected and already surfaced above; only unexpected failures are errors.
				if (refreshError instanceof HubApiError) {
					// eslint-disable-next-line no-console
					console.warn("Effect committed but pending-action refresh failed:", refreshError);
				} else {
					// eslint-disable-next-line no-console
					console.error("Effect committed but pending-action refresh failed:", refreshError);
				}
			}
		} catch (error) {
			const isSameRecoverableModifierScope = attemptedNamedModifierCommand
				&& pendingNamedModifierCommand === attemptedNamedModifierCommand
				&& attemptedNamedModifierCommand.scope?.accountId === session.account.id
				&& attemptedNamedModifierCommand.scope?.campaignId === campaignId
				&& attemptedNamedModifierCommand.scope?.targetCharacterId === attemptedNamedModifierCommand.body.targetCharacterId
				&& !isCampaignReloadRequired;
			if (!fnIsCurrent()) {
				if (isSameRecoverableModifierScope && !isMutationOutcomeUncertain(error)) {
					pendingNamedModifierCommand = null;
				}
				return;
			}
			const isCounterAttempt = isDmCounterActionType(attemptedNamedModifierCommand?.actionType);
			const counterRefusalMessage = isCounterAttempt && error instanceof HubApiError
				? ({
					OPERATION_STATE_INVALID: "That resource or counter is unavailable on this character. Nothing was applied. Reload the character and choose again.",
					RESOURCE_INSUFFICIENT: "The character does not have enough of that to spend. Nothing was applied.",
				})[error.code]
				: null;
			const message = counterRefusalMessage || (error instanceof HubApiError ? getErrorMessage(error) : error.message);
			setFormStatus({formId, message, isError: true});
			if (pendingNamedModifierCommand) {
				if (isMutationOutcomeUncertain(error)) {
					setFormStatus({
						formId,
						message: `${message} The ${isCounterAttempt ? "counter" : "modifier"} request outcome is unconfirmed; retry sends the exact original request and key.`,
						isError: true,
					});
				} else pendingNamedModifierCommand = null;
			}
			if (error instanceof HubApiError) renderError(error);
		}
	});

	document.getElementById("campaign-xp-form")?.addEventListener("submit", async event => {
		event.preventDefault();
		const fnIsCurrent = captureProjectionAuthorization();
		const formId = "campaign-xp-form";
		setFormStatus({formId});
		try {
			await pRunFormMutation({form: event.currentTarget,
				fingerprint: getFormFingerprint(event.currentTarget),
				fnMutate: async idempotencyKey => {
					await api.pGrantXp({
						campaignId,
						characterId: document.getElementById("campaign-xp-target").value.split(":")[1],
						amount: Number(document.getElementById("campaign-xp-amount").value),
						reason: document.getElementById("campaign-xp-reason").value || null,
						idempotencyKey,
					});
				}});
			if (!fnIsCurrent()) {
				deferMutationUi({
					form: event.currentTarget,
					fnApply: () => {
						setFormStatus({formId, message: "XP granted."});
						document.getElementById("campaign-xp-amount").value = "";
						document.getElementById("campaign-xp-reason").value = "";
					},
				});
				return;
			}
			setFormStatus({formId, message: "XP granted."});
			document.getElementById("campaign-xp-amount").value = "";
			document.getElementById("campaign-xp-reason").value = "";
		} catch (error) {
			if (!fnIsCurrent()) return;
			setFormStatus({formId, message: getErrorMessage(error), isError: true});
			if (error instanceof HubApiError) renderError(error);
		}
	});

	itemAwardSubmissionForm?.addEventListener("submit", async event => {
		event.preventDefault();
		const form = event.currentTarget;
		const fnIsCurrent = captureProjectionAuthorization();
		const formId = "campaign-item-form";
		setFormStatus({formId});
		renderError(null);
		let isAwardComplete = false;
		let isAwardCompletionDeferred = false;
		let isAwardRetryRequired = false;
		let isAwardRetry = false;
		let awardSubmission = null;
		try {
			isAwardRetry = !!form._hubAwardMutationDraft;
			const awardDraft = getOrStageAwardMutationDraft({
				draft: form._hubAwardMutationDraft,
				fnGetSubmission: () => itemAward.getSubmission(),
				rulesVersionId: currentContext.rulesVersion?.id || null,
				idempotencyKey: form._hubMutationKey || crypto.randomUUID(),
				replayWindowMs: HUB_COMMAND_REPLAY_WINDOW_MS,
			});
			form._hubAwardMutationDraft = awardDraft;
			if (!isAwardRetry) {
				persistAwardMutationDraft({
					storageKey: itemAwardDraftStorageKey,
					draft: awardDraft,
				});
			}
			if (Date.now() >= awardDraft.replayUntil) {
				isAwardRetryRequired = true;
				itemAward.setPending(true, {isRetry: true});
				if (
					awardDraft.request?.target?.kind === "party_inventory"
					&& !isPartyStashAwardTargetSupported(session)
				) {
					setFormStatus({
						formId,
						message: "This server does not currently support party-stash awards. The original command remains locked; reconcile it on a compatible server.",
						isError: true,
					});
					return;
				}
				let committedEvent;
				try {
					committedEvent = await pFindAwardEventByCommandId({
						campaignId,
						actorCommandId: awardDraft.idempotencyKey,
					});
				} catch (error) {
					setFormStatus({
						formId,
						message: error.message || "The previous award could not be reconciled safely.",
						isError: true,
					});
					return;
				}
				if (!committedEvent) {
					setFormStatus({
						formId,
						message: "The award outcome is still unknown after the safe retry window. The original command remains locked; reconcile campaign history before retrying.",
						isError: true,
					});
					return;
				}
				if (!fnIsCurrent()) return;
				clearAwardDraftState();
				isAwardRetryRequired = false;
				itemAward.setPending(false);
				itemAward.onSuccess({
					awardId: committedEvent.payload.awardId,
					source: {
						kind: committedEvent.payload.sourceKind,
						item: committedEvent.payload.entry?.item || committedEvent.payload.item,
					},
					targets: [],
				});
				const refreshResult = await pRefreshTransferState({fnIsCurrent});
				if (fnIsCurrent() && !refreshResult?.isFenced) {
					setFormStatus({
						formId,
						message: "The previously submitted award was already committed. Latest inventories are loaded.",
					});
					itemAward.focusPrimary();
				}
				return;
			}
			const submission = awardDraft.request;
			awardSubmission = submission;
			let result;
			await pRunFormMutation({
				form,
				fingerprint: awardDraft.fingerprint,
				idempotencyKey: awardDraft.idempotencyKey,
				fnMutate: async idempotencyKey => {
					itemAward.setPending(true, {isRetry: isAwardRetry});
					result = await api.pAwardItems({
						campaignId,
						...submission,
						idempotencyKey,
					});
				},
			});
			if (!result) return;
			itemAward.setPending(true);
			clearAwardDraftState();
			const applyAwardSuccessUi = () => {
				itemAward.onSuccess(result);
				setFormStatus({
					formId,
					message: result.target?.kind === "party_inventory"
						? `${submission.quantity} × ${result.source.item.name} awarded to the party stash.`
						: `${submission.quantity} × ${result.source.item.name} awarded to ${result.targets.length} character${result.targets.length === 1 ? "" : "s"}.`,
				});
			};
			const deferAwardCompletionUi = ({isApplySuccessUi = false} = {}) => {
				if (isApplySuccessUi) isAwardCompletionDeferred = true;
				deferMutationUi({
					form,
					fnApply: () => {
						itemAward.setPending(false);
						if (isApplySuccessUi) applyAwardSuccessUi();
						itemAward.focusPrimary();
					},
				});
			};
			// A confirmed commit is settled even when its reply lost the projection fence: the draft is already
			// released above, and the composer stays non-retry pending until success UI applies on the current
			// generation, so the next award can never replay this command or be reset mid-edit.
			if (!fnIsCurrent()) {
				deferAwardCompletionUi({isApplySuccessUi: true});
				return;
			}
			applyAwardSuccessUi();
			isAwardComplete = true;
			try {
				const refreshResult = await pRefreshTransferState({fnIsCurrent});
				if (!fnIsCurrent() || refreshResult?.isFenced) {
					isAwardComplete = false;
					deferAwardCompletionUi();
				}
			} catch {
				if (!fnIsCurrent()) {
					isAwardComplete = false;
					deferAwardCompletionUi();
					return;
				}
				setFormStatus({
					formId,
					message: "Items awarded, but the latest campaign balances could not be loaded. Reload before awarding from the party stash again.",
					isError: true,
				});
			}
		} catch (error) {
			const isUnsupportedPartyStashRetry = isPartyStashAwardCompatibilityError({
				error,
				request: awardSubmission,
				isRetry: isAwardRetry,
			});
			isAwardRetryRequired = isMutationOutcomeUncertain(error) || isUnsupportedPartyStashRetry;
			if (!isAwardRetryRequired) {
				clearAwardDraftState();
				form._hubMutationKey = null;
				form._hubMutationFingerprint = null;
			}
			if (!fnIsCurrent()) return;
			const message = isUnsupportedPartyStashRetry
				? "The current server does not advertise party-stash awards. The earlier attempt remains unknown; keep the original command locked until it is reconciled on a compatible server."
				: isAwardRetryRequired
					? "The award outcome could not be confirmed. The original item and recipients are locked; retry the previous award to reconcile it safely."
					: error instanceof HubApiError ? getErrorMessage(error) : error.message;
			setFormStatus({formId, message, isError: true});
			if (error instanceof HubApiError) renderError(error);
		} finally {
			if (!isAwardCompletionDeferred) itemAward.setPending(isAwardRetryRequired, {isRetry: isAwardRetryRequired});
			if (isAwardComplete) itemAward.focusPrimary();
		}
	});

	document.getElementById("campaign-transfer-form")?.addEventListener("submit", async event => {
		event.preventDefault();
		const fnIsCurrent = captureProjectionAuthorization();
		const form = event.currentTarget;
		const formId = "campaign-transfer-form";
		if (form._hubProjectionControlStates) {
			// The concealed draft may be replaced when the refresh lands, so never send it.
			setFormStatus({formId, message: PROJECTION_REFRESH_STATUS});
			const status = document.getElementById(`${formId}-status`);
			if (status) status.dataset.hubProjectionRefreshNotice = "true";
			return;
		}
		setFormStatus({formId});
		pendingTransferBalanceConfirmation = null;
		try {
			const result = await pRunFormMutation({form,
				fingerprint: getFormFingerprint(form),
				fnMutate: async idempotencyKey => {
					const proposalRef = {accountId: session.account.id, campaignId};
					const pResolveAutoTransfer = transfer => pResolveTransferFromDraft({
						drafts: transferResolutionDrafts,
						campaignId,
						transferId: transfer.id,
						pGetRulesVersionId: async () => {
							const contextCurrent = await api.pGetCampaignContext({campaignId});
							if (!fnIsCurrent()) throw new HubApiError({code: "REQUEST_ABORTED", status: 0});
							return contextCurrent.rulesVersion?.id || null;
						},
						pResolve: request => api.pResolveTransfer(request),
					});
					let proposalRequest = transferProposalDrafts.get(proposalRef);
					if (proposalRequest) {
						if (!transferProposalDrafts.isReplayable(proposalRequest)) {
							throw new HubApiError({code: "IDEMPOTENCY_WINDOW_EXPIRED", status: 0});
						}
						let proposed;
						try {
							proposed = await api.pProposeTransfer(proposalRequest);
						} catch (error) {
							if (!isTransferOutcomeUncertain(error)) {
								transferProposalDrafts.clear({...proposalRef, idempotencyKey: proposalRequest.idempotencyKey});
							}
							throw error;
						}
						if (!["proposed", "reserved", "committed", "rejected", "cancelled", "expired"].includes(proposed?.transfer?.status)) {
							throw new HubApiError({code: "RESPONSE_INVALID", status: 0});
						}
						if (!fnIsCurrent()) {
							if (proposalRequest.isAutoResolved && ["proposed", "reserved"].includes(proposed.transfer.status)) return null;
							transferProposalDrafts.clear({...proposalRef, idempotencyKey: proposalRequest.idempotencyKey});
							return {transfer: proposed.transfer, isAutoResolved: proposalRequest.isAutoResolved, targetKind: proposalRequest.targetKind};
						}
						const transfers = await api.pListTransfers({campaignId});
						if (!fnIsCurrent()) return null;
						const currentTransfer = transfers.find(it => it.id === proposed.transfer.id);
						if (!currentTransfer) throw new HubApiError({code: "TRANSFER_NOT_FOUND", status: 404});
						proposed = {...proposed, transfer: currentTransfer};
						if (!["proposed", "reserved", "committed"].includes(proposed.transfer.status)) {
							transferProposalDrafts.clear({...proposalRef, idempotencyKey: proposalRequest.idempotencyKey});
							return {transfer: proposed.transfer, isAutoResolved: proposalRequest.isAutoResolved, targetKind: proposalRequest.targetKind};
						}
						if (proposed.transfer.status === "committed") {
							transferProposalDrafts.clear({...proposalRef, idempotencyKey: proposalRequest.idempotencyKey});
							return {transfer: proposed.transfer, isAutoResolved: true, targetKind: proposalRequest.targetKind};
						}
						const isAutoResolved = proposalRequest.isAutoResolved;
						if (!isAutoResolved) {
							transferProposalDrafts.clear({...proposalRef, idempotencyKey: proposalRequest.idempotencyKey});
							return {transfer: proposed.transfer, isAutoResolved: false, targetKind: proposalRequest.targetKind};
						}
						let resolved;
						try {
							resolved = await pResolveAutoTransfer(proposed.transfer);
							if (!fnIsCurrent()) return null;
						} catch (error) {
							if (!isTransferOutcomeUncertain(error) && error?.code !== "RULES_VERSION_STALE") {
								transferProposalDrafts.clear({...proposalRef, idempotencyKey: proposalRequest.idempotencyKey});
							}
							throw error;
						}
						transferProposalDrafts.clear({...proposalRef, idempotencyKey: proposalRequest.idempotencyKey});
						return {transfer: resolved.transfer, isAutoResolved: true, targetKind: proposalRequest.targetKind};
					}
					const [sourceKind, sourceId] = document.getElementById("campaign-transfer-source").value.split(":");
					const [targetKind, targetId] = document.getElementById("campaign-transfer-target").value.split(":");
					if (sourceKind === targetKind && sourceId === targetId) throw new Error("Choose a different recipient.");
					const itemSelect = document.getElementById("campaign-transfer-entry");
					const entryId = itemSelect.value;
					const quantity = entryId ? Number(document.getElementById("campaign-transfer-quantity").value) : 0;
					if (entryId && (!Number.isInteger(quantity) || quantity < 1)) throw new Error("Enter a whole item quantity of at least 1.");
					const availableQuantity = Number(itemSelect.selectedOptions[0]?.dataset.quantity);
					if (entryId && quantity > availableQuantity) throw new Error(`Only ${availableQuantity} of that item is available.`);
					const currency = Object.fromEntries(CURRENCY_TYPES.map(type => [
						type,
						Number(document.getElementById(`campaign-transfer-${type}`).value) || 0,
					]));
					if (Object.values(currency).some(amount => !Number.isInteger(amount) || amount < 0)) {
						throw new Error("Currency amounts must be whole numbers of at least 0.");
					}
					const sourceContainer = getTransferContainer({
						value: document.getElementById("campaign-transfer-source").value,
						characters,
						partyInventory,
					});
					const insufficientType = CURRENCY_TYPES.find(type => currency[type] > (Number(sourceContainer?.currency?.[type]) || 0));
					if (insufficientType) throw new Error(`Only ${sourceContainer?.currency?.[insufficientType] || 0} ${insufficientType.toUpperCase()} is available.`);
					if (!entryId && !Object.values(currency).some(Boolean)) throw new Error("Choose an item or enter a currency amount.");
					const isAutoResolved = shouldAutoResolveTransfer({
						isDm,
						sourceKind,
						targetKind,
						targetId,
						targetCharacters,
						accountId: session.account.id,
					});
					const currentContext = isAutoResolved && targetKind === "character"
						? await api.pGetCampaignContext({campaignId})
						: null;
					if (!fnIsCurrent()) return null;
					proposalRequest = transferProposalDrafts.stage({
						...proposalRef,
						request: {
							campaignId,
							sourceKind,
							sourceId,
							targetKind,
							targetId,
							payload: {
								items: entryId && quantity ? [{entryId, quantity}] : [],
								currency,
							},
							...(isAutoResolved && targetKind === "character"
								? {rulesVersionId: currentContext?.rulesVersion?.id || null}
								: {}),
							idempotencyKey,
							isAutoResolved,
						},
					});
					let proposed;
					try {
						proposed = await api.pProposeTransfer(proposalRequest);
					} catch (error) {
						if (!isTransferOutcomeUncertain(error)) {
							transferProposalDrafts.clear({...proposalRef, idempotencyKey: proposalRequest.idempotencyKey});
						}
						throw error;
					}
					if (!["proposed", "reserved", "committed", "rejected", "cancelled", "expired"].includes(proposed?.transfer?.status)) {
						throw new HubApiError({code: "RESPONSE_INVALID", status: 0});
					}
					if (!fnIsCurrent()) {
						if (isAutoResolved && ["proposed", "reserved"].includes(proposed.transfer.status)) return null;
						transferProposalDrafts.clear({...proposalRef, idempotencyKey: proposalRequest.idempotencyKey});
						return {transfer: proposed.transfer, isAutoResolved, targetKind};
					}
					if (!isAutoResolved) {
						transferProposalDrafts.clear({...proposalRef, idempotencyKey: proposalRequest.idempotencyKey});
						return {transfer: proposed.transfer, isAutoResolved: false, targetKind};
					}
					if (proposed.transfer.status === "committed") {
						transferProposalDrafts.clear({...proposalRef, idempotencyKey: proposalRequest.idempotencyKey});
						return {transfer: proposed.transfer, isAutoResolved: true, targetKind};
					}
					let resolved;
					try {
						resolved = await pResolveAutoTransfer(proposed.transfer);
						if (!fnIsCurrent()) return null;
					} catch (error) {
						if (!isTransferOutcomeUncertain(error) && error?.code !== "RULES_VERSION_STALE") {
							transferProposalDrafts.clear({...proposalRef, idempotencyKey: proposalRequest.idempotencyKey});
						}
						throw error;
					}
					transferProposalDrafts.clear({...proposalRef, idempotencyKey: proposalRequest.idempotencyKey});
					return {transfer: resolved.transfer, isAutoResolved: true, targetKind};
				}});
			if (!result) return;
			const successMessage = getInventoryTransferStatusMessage({
				status: result.transfer.status,
				sourceKind: result.transfer.sourceKind,
				targetKind: result.targetKind,
			});
			const applyTransferSuccessUi = () => {
				setTransferProposalControls({form, isLocked: false});
				for (const type of CURRENCY_TYPES) document.getElementById(`campaign-transfer-${type}`).value = "0";
				setFormStatus({formId, message: successMessage});
			};
			if (!fnIsCurrent()) {
				const deferredEntry = deferMutationUi({
					form,
					fnApply: () => {
						if (pendingTransferBalanceConfirmation?.deferredEntry === deferredEntry) pendingTransferBalanceConfirmation = null;
						applyTransferSuccessUi();
					},
				});
				awaitTransferBalanceConfirmation({form, successMessage, deferredEntry});
				return;
			}
			applyTransferSuccessUi();
			try {
				const refreshResult = await pRefreshTransferState({fnIsCurrent});
				if (refreshResult?.isFenced) awaitTransferBalanceConfirmation({form, successMessage});
			} catch {
				setTransferRefreshFailure({
					form,
					message: `${successMessage} The latest balances could not be loaded.`,
					pRetry: refresh => pRefreshTransferState({...refresh, fnIsCurrent: captureProjectionAuthorization()}),
				});
			}
		} catch (error) {
			if (!fnIsCurrent()) return;
			const message = error instanceof HubApiError ? getErrorMessage(error) : error.message;
			const pendingProposal = transferProposalDrafts.get({accountId: session.account.id, campaignId});
			const isRulesVersionStale = error instanceof HubApiError && error.code === "RULES_VERSION_STALE";
			const isDefinitiveWithoutPending = error instanceof HubApiError
				&& !isTransferOutcomeUncertain(error)
				&& !pendingProposal;
			if (isDefinitiveWithoutPending) {
				form._hubMutationKey = null;
				form._hubMutationFingerprint = null;
				setTransferProposalControls({form, isLocked: false});
				try {
					const refreshResult = await pRefreshTransferState({fnIsCurrent});
					if (!fnIsCurrent() || refreshResult?.isFenced) return;
				} catch {
					if (!fnIsCurrent()) return;
					setTransferRefreshFailure({
						form,
						message: `${message} The latest balances could not be loaded.`,
						pRetry: refresh => pRefreshTransferState({...refresh, fnIsCurrent: captureProjectionAuthorization()}),
					});
					renderError(error);
					return;
				}
			}
			if (pendingProposal && !transferProposalDrafts.isReplayable(pendingProposal)) {
				setTransferProposalReplayExpired({
					form,
					proposalRef: {accountId: session.account.id, campaignId},
					proposalRequest: pendingProposal,
					pRefresh: refresh => pRefreshTransferState({...refresh, fnIsCurrent: captureProjectionAuthorization()}),
				});
				if (error instanceof HubApiError && error.code !== "IDEMPOTENCY_WINDOW_EXPIRED") renderError(error);
				return;
			}
			setFormStatus({
				formId,
				message: pendingProposal
					? isRulesVersionStale
						? "Campaign rules changed before acceptance. Retry to reconcile the reserved transfer under the active version."
						: "The transfer outcome is not yet confirmed. Retry to reconcile the same transfer."
					: message,
				isError: true,
			});
			if (pendingProposal) {
				setTransferProposalControls({
					form,
					proposalRequest: pendingProposal,
					characters,
					partyInventory,
					isLocked: true,
				});
				const submit = form.querySelector("button[type='submit']");
				if (submit) submit.textContent = "Retry transfer";
			}
			if (error instanceof HubApiError) renderError(error);
		}
	});
	setHidden(document.getElementById("campaign-dm-grants"), !isDm);

	document.getElementById("campaign-brew-form")?.addEventListener("submit", async event => {
		event.preventDefault();
		renderError("");
		setFormStatus({formId: "campaign-brew-form"});
		const file = document.getElementById("campaign-brew-file").files?.[0];
		if (!file) {
			setFormStatus({formId: "campaign-brew-form", message: "Choose a homebrew JSON file before publishing.", isError: true});
			return;
		}
		// An upload replaces the campaign homebrew the DM is looking at, so activation is fenced on that version.
		const expectedActiveBrewBundleVersionId = currentContext?.brewBundle?.id || null;
		try {
			await pRunFormMutation({form: event.currentTarget,
				fingerprint: JSON.stringify([getFormFingerprint(event.currentTarget), expectedActiveBrewBundleVersionId]),
				fnMutate: async idempotencyKey => {
					const parsed = JSON.parse(await file.text());
					const brewDocs = Array.isArray(parsed)
						? parsed
						: parsed.head && parsed.body
							? [parsed]
							: [{head: {filename: file.name}, body: parsed}];
					await pPublishCampaignBrewVersion({
						api,
						campaignId,
						brewDocs,
						expectedActiveBrewBundleVersionId,
						idempotencyKey,
					});
					const contextNxt = await api.pGetCampaignContext({campaignId});
					renderCampaignContext(contextNxt);
					await pRefreshContextBoundControls({context: contextNxt});
					setFormStatus({formId: "campaign-brew-form", message: "Campaign homebrew published."});
				}});
		} catch (error) {
			if (error?.code === "BREW_VERSION_STALE") {
				try {
					const contextNxt = await api.pGetCampaignContext({campaignId});
					renderCampaignContext(contextNxt);
					await pRefreshContextBoundControls({context: contextNxt});
				} catch {
					// Realtime also refreshes the campaign context; the stale message still tells the DM to reload.
				}
			}
			const message = error instanceof SyntaxError ? "The selected file is not valid JSON." : getErrorMessage(error);
			setFormStatus({formId: "campaign-brew-form", message, isError: true});
			renderError(error instanceof SyntaxError ? message : error);
		}
	});

	document.getElementById("campaign-rules-form")?.addEventListener("submit", async event => {
		event.preventDefault();
		renderError("");
		setFormStatus({formId: "campaign-rules-form"});
		try {
			await pRunFormMutation({form: event.currentTarget,
				fingerprint: getFormFingerprint(event.currentTarget),
				fnMutate: async idempotencyKey => {
					const rules = {
						enableTgtt: document.getElementById("campaign-rule-tgtt").checked,
						exhaustionRules: document.getElementById("campaign-rule-exhaustion").value,
						thelemar_carryWeight: document.getElementById("campaign-rule-carry").checked,
						thelemar_encumbranceTiers: document.getElementById("campaign-rule-encumbrance-tiers").checked,
						thelemar_jumping: document.getElementById("campaign-rule-jumping").checked,
						thelemar_linguisticsBonus: document.getElementById("campaign-rule-linguistics").checked,
						thelemar_criticalRolls: document.getElementById("campaign-rule-critical").checked,
					};
					// Only Off is ever sent, so publishing with targeting On stays byte-identical for older servers.
					if (!document.getElementById("campaign-rule-peer-targeting").checked) rules.peerTargeting = false;
					const created = await api.pCreateRulesVersion({
						campaignId,
						rules,
						idempotencyKey,
					});
					await api.pActivateRulesVersion({
						campaignId,
						versionId: created.rulesVersion.id,
						idempotencyKey: `${idempotencyKey}:activate`,
					});
					const contextNxt = await api.pGetCampaignContext({campaignId});
					renderCampaignContext(contextNxt);
					await pRefreshContextBoundControls({context: contextNxt});
					setFormStatus({formId: "campaign-rules-form", message: "Campaign rules published."});
				}});
		} catch (error) {
			const message = getErrorMessage(error);
			setFormStatus({formId: "campaign-rules-form", message, isError: true});
			renderError(error);
		}
	});

	return {
		pRefreshTransferState,
		rulesPolicyManagerPromise,
		refreshActionFields: syncActionFields,
		refreshItemAwardControlState: () => itemAward.setTargets(targetCharacters),
		pRefreshContextBoundControls,
		flushDeferredMutationUi,
		settleTransferBalanceConfirmation,
		isConditionCatalogRetryNeeded: () => conditionCatalogState === "data_failed"
			|| (
				conditionCatalogState === "module_failed"
				&& conditionCatalogModuleAttemptIndex < CONDITION_CATALOG_MODULE_URLS.length
			),
	};
}

async function pInit () {
	initCampaignNetworkAwareness();
	const inviteFragment = new URLSearchParams(window.location.hash.slice(1)).get("invite");
	if (inviteFragment) {
		_pendingInviteToken = inviteFragment;
		sessionStorage.removeItem("hub-invite-retry");
		window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
	}
	if (!_pendingInviteToken) {
		try {
			const storedRetry = JSON.parse(sessionStorage.getItem("hub-invite-retry"));
			if (
				storedRetry
				&& typeof storedRetry.provider === "string"
				&& typeof storedRetry.retryToken === "string"
			) _pendingInviteRetry = storedRetry;
		} catch {
			sessionStorage.removeItem("hub-invite-retry");
		}
	}
	const signedOut = document.getElementById("hub-signed-out");
	const signedIn = document.getElementById("hub-signed-in");
	const loading = document.getElementById("hub-loading");
	try {
		const session = await api.pGetSession();
		// A failed Sign out that reloaded this page left its message here; it only applies while still signed in.
		const signOutFailureMessage = hubSignOut.consumeFailureMessage();
		setHidden(loading, true);
		if (!session.signedIn) {
			// A signed-out session writes a clear tombstone for the stored record's account, so no
			// campaign context stays active in this browser.
			await activeCampaign.pResolve({trigger: "logout", session});
			await pRenderActiveCampaignSwitcher();
			await pRenderSignedOutProviders();
			sessionStorage.removeItem("hub-pending-invite");
			setHidden(signedOut, false);
			return;
		}
		if (_pendingInviteToken) sessionStorage.setItem("hub-pending-invite", _pendingInviteToken);
		sessionStorage.removeItem("hub-invite-retry");
		setHidden(signedIn, false);
		if (signOutFailureMessage) renderError(signOutFailureMessage);
		document.getElementById("hub-logout")?.addEventListener("click", async () => {
			// Fence every client in the document first: startup and background reads still in flight
			// would otherwise race the revocation and fail as 401s on a session being ended on purpose.
			if (!hubSignOut.begin()) return;
			// The BFF closes this session's sockets on logout; a socket still open would report that as
			// "session expired" (and a reconnect would be refused) on a sign-out the user asked for.
			campaignRealtime?.suspend();
			try {
				// Clear the local selection first: a failed logout request must not leave campaign
				// context active in this browser.
				await activeCampaign.pClearSelection({trigger: "logout"});
				await api.pLogout();
				window.location.assign("hub.html");
			} catch (error) {
				const message = getErrorMessage(error);
				// Startup cut short by this sign-out cannot run again in place (it wires listeners and the
				// live socket as it goes), so the page reloads and shows the failure there.
				const recovery = hubSignOut.fail({error, message});
				if (recovery === "reload") return;
				campaignRealtime?.resume()?.catch(() => {});
				if (recovery === "reload-required") {
					renderError(
						"Sign out could not reach the Campaign Hub, so you are still signed in. This page did not finish loading; reload it once your connection returns.",
						{actionLabel: "Reload page", fnAction: () => window.location.reload()},
					);
				} else renderError(error);
			}
		});
		const view = document.body.dataset.hubView;
		if (session.account.status === "deletion_requested" && view === "campaign") {
			window.location.assign("hub.html");
			return;
		}
		await hubSignOut.pTrackStartup(view === "campaign" ? pInitCampaign({session}) : pInitHubIndex({session}));
	} catch (error) {
		if (isSignOutCancellation(error)) return;
		setHidden(loading, true);
		setCampaignConnectionStatus({
			label: error instanceof HubApiError && error.code === "NETWORK_UNAVAILABLE"
				? "Offline · campaign unavailable"
				: "Campaign unavailable",
			state: "error",
		});
		renderError(error);
		if (error instanceof HubApiError && error.code === "AUTH_REQUIRED") setHidden(signedOut, false);
	}
}

void pInit();
