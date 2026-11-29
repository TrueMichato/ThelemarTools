import {getCanonicalCharacterWithOperationWatermark, isCanonicalProjection} from "./hub-character-view.js";
import {HUB_PROTOCOL_VERSION} from "./hub-capabilities.js";

export class HubApiError extends Error {
	constructor ({code, status, message = null, details = null, cause = null, isPageTeardown = false}) {
		super(message || code || `Hub request failed.`);
		this.name = "HubApiError";
		this.code = code || "REQUEST_FAILED";
		this.status = status;
		this.details = details;
		this.cause = cause;
		// The request failed at the transport while this document was being torn down (navigation,
		// reload or close), so the failure is the page's own doing, not an outage or a server error.
		this.isPageTeardown = !!isPageTeardown;
	}
}

/**
 * Tracks whether the document is being torn down. The browser cancels in-flight fetches when a
 * navigation commits — after `pagehide`, before the document is discarded — so a transport failure
 * seen then is self-inflicted. An accepted `beforeunload` (not cancelled by any listener, checked at
 * query time because cancelling listeners may run after ours) counts for a bounded window; a
 * `pageshow` restoring the page from the back/forward cache resets everything.
 */
export class HubPageLifecycle {
	constructor ({target = null, fnNow = Date.now, beforeUnloadWindowMs = 5_000} = {}) {
		this._fnNow = fnNow;
		this._beforeUnloadWindowMs = beforeUnloadWindowMs;
		this._isHidden = false;
		this._beforeUnload = null;
		if (typeof target?.addEventListener !== "function") return;
		target.addEventListener("beforeunload", event => { this._beforeUnload = {event, at: this._fnNow()}; });
		target.addEventListener("pagehide", () => { this._isHidden = true; });
		target.addEventListener("pageshow", event => {
			if (!event.persisted) return;
			this._isHidden = false;
			this._beforeUnload = null;
		});
	}

	static _isBeforeUnloadCancelled (event) {
		return event.defaultPrevented || (typeof event.returnValue === "string" && event.returnValue !== "");
	}

	isTearingDown () {
		if (this._isHidden) return true;
		if (!this._beforeUnload) return false;
		const {event, at} = this._beforeUnload;
		if (HubPageLifecycle._isBeforeUnloadCancelled(event)) return false;
		return this._fnNow() - at <= this._beforeUnloadWindowMs;
	}
}

export const hubPageLifecycle = new HubPageLifecycle({target: typeof window === "undefined" ? null : window});

/**
 * The session a document is deliberately ending. Raising it cancels every in-flight request of every
 * client sharing it and refuses new ones, so no part of the page — site context, repositories, switchers —
 * keeps reading on a session the logout request is about to revoke (those reads would come back as 401s).
 */
export class HubSessionEndFence {
	constructor () {
		this._controller = new AbortController();
	}

	get signal () { return this._controller.signal; }
	get isEnding () { return this._controller.signal.aborted; }

	fence () {
		if (!this._controller.signal.aborted) this._controller.abort();
	}

	/** Lift the fence after the session did not end (for example, a failed logout request). */
	reopen () {
		if (this._controller.signal.aborted) this._controller = new AbortController();
	}
}

/** Shared by every client in this document unless a client is given its own fence. */
export const hubSessionEndFence = new HubSessionEndFence();

/**
 * A Hub page's Sign out, from the click to whatever the document becomes afterwards. Signing out
 * raises the document-wide session-end fence; a successful logout navigates away and leaves the
 * fence raised, a failed one lifts it again. Two states cannot be resumed in place:
 *
 * - A page restored from the back/forward cache after a sign-out began. Its fence is still raised and
 *   its live updates suspended, so every revalidation would be cancelled (and suppressed as part of
 *   the sign-out) while the frozen private data looked live. Such a page must reload.
 * - A page whose startup was still running when sign-out began. The fence cancelled its startup reads,
 *   and startup wires listeners and sockets as it goes, so it cannot simply run again. When logout then
 *   fails the page reloads, carrying the failure message across the reload — unless the Hub could not
 *   be reached at all, where reloading would replace the page with the browser's offline error; the
 *   page then offers the reload instead.
 */
export class HubSignOutLifecycle {
	static FAILURE_STORAGE_KEY = "hub-sign-out-failure";

	constructor ({
		fence = hubSessionEndFence,
		storage = null,
		fnReload = () => {},
		fnNow = Date.now,
		failureMessageTtlMs = 60_000,
	} = {}) {
		this._fence = fence;
		this._storage = storage;
		this._fnReload = fnReload;
		this._fnNow = fnNow;
		this._failureMessageTtlMs = failureMessageTtlMs;
		this._isSigningOut = false;
		this._hasStarted = false;
		this._pendingStartups = 0;
		this._isStartupIncomplete = false;
	}

	get isSigningOut () { return this._isSigningOut; }
	/** Whether this document has ever begun a sign-out (successful, failed, or still in flight). */
	get hasStarted () { return this._hasStarted; }
	/** Whether a sign-out cut this document's startup short, so the page never finished loading. */
	get isStartupIncomplete () { return this._isStartupIncomplete; }

	/**
	 * A request this document's own sign-out cancelled, which is expected and not a failure. Startup reads
	 * it cancelled stay expected after a failed logout too: that page is being reloaded or offers a reload.
	 */
	isCancellation (error) {
		return (this._isSigningOut || this._isStartupIncomplete)
			&& error instanceof HubApiError
			&& error.code === "REQUEST_ABORTED";
	}

	/** Track page startup, so a sign-out that interrupts it is known to have left the page incomplete. */
	async pTrackStartup (pStartup) {
		this._pendingStartups++;
		try {
			return await pStartup;
		} finally {
			this._pendingStartups--;
		}
	}

	/** Begin signing out: fence every client in the document. Returns false for a sign-out already running. */
	begin () {
		if (this._isSigningOut) return false;
		this._isSigningOut = true;
		this._hasStarted = true;
		if (this._pendingStartups > 0) this._isStartupIncomplete = true;
		this._fence.fence();
		return true;
	}

	/**
	 * Logout failed, so the session did not end: lift the fence and say how the page recovers.
	 * - `"resume"`: startup had finished; resume live work in place and show `message`.
	 * - `"reload"`: startup was cut short; `message` is kept for the reloaded page and the page reloads.
	 * - `"reload-required"`: startup was cut short but the Hub was unreachable; offer a reload instead.
	 */
	fail ({error, message = null} = {}) {
		this._isSigningOut = false;
		this._fence.reopen();
		if (!this._isStartupIncomplete) return "resume";
		if (isTransportFailure(error)) return "reload-required";
		try {
			if (message) this._storage?.setItem(HubSignOutLifecycle.FAILURE_STORAGE_KEY, JSON.stringify({message, at: this._fnNow()}));
		} catch { /* Storage is best effort: the reload still completes the page. */ }
		this._fnReload();
		return "reload";
	}

	/** The failure message a reload after a failed sign-out carried across, read at most once. */
	consumeFailureMessage () {
		let stored = null;
		try {
			stored = this._storage?.getItem(HubSignOutLifecycle.FAILURE_STORAGE_KEY);
			this._storage?.removeItem(HubSignOutLifecycle.FAILURE_STORAGE_KEY);
		} catch {
			return null;
		}
		if (!stored) return null;
		try {
			const {message, at} = JSON.parse(stored);
			if (typeof message !== "string" || !message || typeof at !== "number") return null;
			const age = this._fnNow() - at;
			return age >= 0 && age <= this._failureMessageTtlMs ? message : null;
		} catch {
			return null;
		}
	}

	/**
	 * `pagehide` handler. A page entering the back/forward cache after a sign-out began must not keep
	 * private data on screen, so `fnConceal` runs before the document is frozen.
	 */
	handlePageHide (event, {fnConceal = () => {}} = {}) {
		if (event?.persisted && this._hasStarted) fnConceal();
	}

	/** `pageshow` handler. Returns true when the restored page is reloading, so nothing else should resume. */
	handlePageShow (event) {
		if (!event?.persisted || !this._hasStarted) return false;
		this._fnReload();
		return true;
	}
}

const _TRANSPORT_FAILURE_CODES = new Set(["NETWORK_UNAVAILABLE", "REQUEST_ABORTED"]);
const _FETCH_FAILURE_MESSAGE = /failed to fetch|networkerror when attempting to fetch|network request failed|^load failed$/i;

function _getErrorChain (error) {
	const chain = [];
	for (let current = error; current && chain.length < 8 && !chain.includes(current); current = current.cause) chain.push(current);
	return chain;
}

/** Whether `error` (or an error it wraps) is a request that never got a server answer. */
export function isTransportFailure (error) {
	for (const current of _getErrorChain(error)) {
		if (current instanceof HubApiError) {
			if (_TRANSPORT_FAILURE_CODES.has(current.code)) return true;
			if (current.status) return false;
			continue;
		}
		if (current?.name === "AbortError") return true;
		if (current instanceof TypeError && _FETCH_FAILURE_MESSAGE.test(current.message || "")) return true;
	}
	return false;
}

/**
 * Report a top-level failure unless it is a transport failure caused by this page's own teardown.
 * Transport failures wait a short grace delay first: if the page is going away the report is dropped
 * (or never runs, because a discarded document runs no timers); a page that stays reports it.
 * Everything else is reported immediately.
 */
export function reportUnlessPageTeardown (error, fnReport, {pageLifecycle = hubPageLifecycle, delayMs = 250, fnSetTimeout = null} = {}) {
	if (!isTransportFailure(error)) return fnReport(error);
	const isTearingDown = () => !!pageLifecycle?.isTearingDown?.();
	if (_getErrorChain(error).some(current => current?.isPageTeardown === true) || isTearingDown()) return;
	(fnSetTimeout || globalThis.setTimeout.bind(globalThis))(() => {
		if (!isTearingDown()) fnReport(error);
	}, delayMs);
}

export const HUB_COMMAND_REPLAY_WINDOW_MS = 23 * 60 * 60 * 1000;
export const HUB_TRANSFER_REPLAY_WINDOW_MS = HUB_COMMAND_REPLAY_WINDOW_MS;
export const HUB_PENDING_IDENTITY_LINK_REAUTHENTICATION_STORAGE_KEY = "hub-pending-identity-link-reauthentication";

const HUB_REAUTHENTICATION_FRESHNESS_MS = 5 * 60_000;
const HUB_REAUTHENTICATED_ACCOUNT_ACTION = "reauthenticated";

export function getAccountReauthenticationReturnTo () {
	return `/hub.html?accountAction=${HUB_REAUTHENTICATED_ACCOUNT_ACTION}`;
}

export function createPendingIdentityLinkReauthenticationIntent ({provider, now = Date.now()}) {
	if (typeof provider !== "string" || !provider) throw new TypeError("Provider is required.");
	return {
		version: 1,
		operation: "link",
		provider,
		createdAt: now,
	};
}

export function resolvePendingIdentityLinkReauthenticationIntent ({
	rawIntent,
	providers,
	linkedProviderSlugs,
	now = Date.now(),
}) {
	if (typeof rawIntent !== "string" || !rawIntent) return null;
	let intent;
	try {
		intent = JSON.parse(rawIntent);
	} catch {
		return null;
	}
	if (
		intent?.version !== 1
		|| intent.operation !== "link"
		|| typeof intent.provider !== "string"
		|| !Number.isFinite(intent.createdAt)
		|| intent.createdAt > now
		|| now - intent.createdAt > HUB_REAUTHENTICATION_FRESHNESS_MS
	) return null;
	if (new Set(linkedProviderSlugs || []).has(intent.provider)) return null;
	const provider = (providers || []).find(candidate =>
		candidate?.slug === intent.provider
		&& candidate.status === "available",
	);
	if (!provider) return null;
	return {
		provider: provider.slug,
		label: provider.label,
	};
}

export function isMutationOutcomeUncertain (error) {
	return ["NETWORK_UNAVAILABLE", "REQUEST_ABORTED", "RESPONSE_INVALID"].includes(error?.code) || error?.status >= 500;
}

export function isTransferOutcomeUncertain (error) {
	return isMutationOutcomeUncertain(error);
}

export class HubTransferRefreshQueue {
	constructor () {
		this._queue = Promise.resolve();
	}

	pRun (fnRefresh) {
		if (typeof fnRefresh !== "function") throw new TypeError(`fnRefresh must be a function.`);
		const pResult = this._queue.then(fnRefresh, fnRefresh);
		this._queue = pResult.catch(() => {});
		return pResult;
	}
}

export class HubTransferResolutionDrafts {
	constructor ({
		fnCreateKey = () => globalThis.crypto.randomUUID(),
		fnNow = () => Date.now(),
		replayWindowMs = HUB_TRANSFER_REPLAY_WINDOW_MS,
	} = {}) {
		this._fnCreateKey = fnCreateKey;
		this._fnNow = fnNow;
		this._replayWindowMs = replayWindowMs;
		this._drafts = new Map();
	}

	_getRef ({campaignId, transferId}) {
		return `${campaignId}\u0000${transferId}`;
	}

	get ({campaignId, transferId}) {
		const draft = this._drafts.get(this._getRef({campaignId, transferId}));
		return draft ? structuredClone(draft) : null;
	}

	stage ({campaignId, transferId, decision, rulesVersionId = null, idempotencyKey = undefined}) {
		const existing = this.get({campaignId, transferId});
		if (existing) return existing;
		const draft = {
			campaignId,
			transferId,
			decision,
			rulesVersionId,
			idempotencyKey: idempotencyKey ?? this._fnCreateKey(),
			replayUntil: this._fnNow() + this._replayWindowMs,
		};
		this._drafts.set(this._getRef({campaignId, transferId}), draft);
		return structuredClone(draft);
	}

	isReplayable (draft) {
		return Number.isFinite(draft?.replayUntil) && this._fnNow() < draft.replayUntil;
	}

	clear ({campaignId, transferId, idempotencyKey}) {
		const ref = this._getRef({campaignId, transferId});
		const draft = this._drafts.get(ref);
		if (draft?.idempotencyKey !== idempotencyKey) return false;
		this._drafts.delete(ref);
		return true;
	}

	reconcilePending ({campaignId, pendingTransferIds}) {
		const pending = new Set(pendingTransferIds);
		const prefix = `${campaignId}\u0000`;
		for (const [ref, draft] of this._drafts.entries()) {
			if (!ref.startsWith(prefix)) continue;
			if (!pending.has(draft.transferId) || !this.isReplayable(draft)) this._drafts.delete(ref);
		}
	}
}

export async function pResolveTransferFromDraft ({
	drafts,
	campaignId,
	transferId,
	decision = "accept",
	idempotencyKey = undefined,
	pGetRulesVersionId = async () => null,
	pResolve,
}) {
	let request = drafts.get({campaignId, transferId});
	if (request && !drafts.isReplayable(request)) {
		throw new HubApiError({code: "IDEMPOTENCY_WINDOW_EXPIRED", status: 0});
	}
	if (request && request.decision !== decision) {
		throw new HubApiError({code: "IDEMPOTENCY_KEY_REUSED", status: 409});
	}
	if (!request) {
		request = drafts.stage({
			campaignId,
			transferId,
			decision,
			rulesVersionId: decision === "accept" ? await pGetRulesVersionId() : null,
			...(idempotencyKey === undefined ? {} : {idempotencyKey}),
		});
	}
	try {
		const result = await pResolve(request);
		drafts.clear({...request});
		return result;
	} catch (error) {
		if (!isTransferOutcomeUncertain(error)) drafts.clear({...request});
		throw error;
	}
}

export class HubTransferProposalDrafts {
	constructor ({
		fnNow = () => Date.now(),
		replayWindowMs = HUB_TRANSFER_REPLAY_WINDOW_MS,
	} = {}) {
		this._fnNow = fnNow;
		this._replayWindowMs = replayWindowMs;
		this._drafts = new Map();
	}

	_getRef ({accountId, campaignId}) {
		return `${accountId}\u0000${campaignId}`;
	}

	get ({accountId, campaignId}) {
		const draft = this._drafts.get(this._getRef({accountId, campaignId}));
		return draft ? structuredClone(draft) : null;
	}

	stage ({accountId, campaignId, request}) {
		const existing = this.get({accountId, campaignId});
		if (existing) return existing;
		const draft = {
			...structuredClone(request),
			replayUntil: this._fnNow() + this._replayWindowMs,
		};
		this._drafts.set(this._getRef({accountId, campaignId}), draft);
		return structuredClone(draft);
	}

	isReplayable (draft) {
		return Number.isFinite(draft?.replayUntil) && this._fnNow() < draft.replayUntil;
	}

	clear ({accountId, campaignId, idempotencyKey}) {
		const ref = this._getRef({accountId, campaignId});
		const draft = this._drafts.get(ref);
		if (draft?.idempotencyKey !== idempotencyKey) return false;
		this._drafts.delete(ref);
		return true;
	}

	static _getComparablePayload (payload = {}) {
		const value = payload.request || payload.escrow || payload;
		const items = (value.items || [])
			.map(item => ({
				entryId: item.entryId || item.id,
				quantity: Number(item.quantity),
			}))
			.sort((a, b) => `${a.entryId}`.localeCompare(`${b.entryId}`) || a.quantity - b.quantity);
		const currency = Object.fromEntries(["pp", "gp", "ep", "sp", "cp"]
			.map(type => [type, Number(value.currency?.[type]) || 0]));
		return JSON.stringify({items, currency});
	}

	static _isProjectedTransferMatch ({transfer, request}) {
		if (
			!transfer
			|| transfer.sourceKind !== request.sourceKind
			|| transfer.targetKind !== request.targetKind
			|| (transfer.sourceId && transfer.sourceId !== request.sourceId)
			|| (transfer.targetId && transfer.targetId !== request.targetId)
		) return false;
		return this._getComparablePayload(transfer.payload) === this._getComparablePayload(request.payload);
	}

	static reconcileExpiredProposal ({proposalRequest, transfers = []}) {
		if (!proposalRequest?.idempotencyKey || !Array.isArray(transfers)) return {state: "ambiguous"};
		const exactMatches = transfers.filter(transfer => transfer.actorCommandId === proposalRequest?.idempotencyKey);
		if (exactMatches.length > 1) return {state: "ambiguous"};
		if (exactMatches.length === 1) {
			const transfer = exactMatches[0];
			return {
				state: ["proposed", "reserved"].includes(transfer.status) ? "pending" : "terminal",
				transfer,
			};
		}

		const legacyMatches = transfers.filter(transfer => !transfer.actorCommandId
			&& ["proposed", "reserved"].includes(transfer.status)
			&& this._isProjectedTransferMatch({transfer, request: proposalRequest}));
		if (legacyMatches.length > 1) return {state: "ambiguous"};
		if (legacyMatches.length === 1) return {state: "pending", transfer: legacyMatches[0], isLegacy: true};
		return {state: "absent"};
	}
}

export async function pResolveTransferAndRefresh ({pResolve, pRefresh}) {
	let resolution;
	try {
		resolution = await pResolve();
	} catch (resolutionError) {
		try {
			return {
				state: "resolution_failed_refreshed",
				resolutionError,
				refreshResult: await pRefresh(),
			};
		} catch (refreshError) {
			return {
				state: "resolution_failed_refresh_failed",
				resolutionError,
				refreshError,
			};
		}
	}

	try {
		return {
			state: "resolved_refreshed",
			resolution,
			refreshResult: await pRefresh(),
		};
	} catch (refreshError) {
		return {
			state: "resolved_refresh_failed",
			resolution,
			refreshError,
		};
	}
}

export class HubApiClient {
	constructor ({fnFetch = null, pageLifecycle = hubPageLifecycle, sessionEndFence = hubSessionEndFence} = {}) {
		this._fnFetch = fnFetch || globalThis.fetch.bind(globalThis);
		this._csrfToken = null;
		this._sessionEndFence = sessionEndFence;
		this._pageLifecycle = pageLifecycle;
	}

	_isPageTearingDown () {
		return !!this._pageLifecycle?.isTearingDown?.();
	}

	static _isAbort (error, signal) {
		return signal?.aborted || error?.name === "AbortError" || error?.code === 20;
	}

	/** Combine cancellation sources into one fetch signal; `dispose` detaches manual listeners. */
	static _linkSignals (signals) {
		const live = signals.filter(Boolean);
		if (live.length <= 1) return {signal: live[0] || null, dispose: () => {}};
		if (typeof AbortSignal.any === "function") return {signal: AbortSignal.any(live), dispose: () => {}};
		const controller = new AbortController();
		const onAbort = () => controller.abort();
		live.forEach(signal => signal.addEventListener("abort", onAbort, {once: true}));
		return {
			signal: controller.signal,
			dispose: () => live.forEach(signal => signal.removeEventListener("abort", onAbort)),
		};
	}

	get isSessionEnding () {
		return this._sessionEndFence.isEnding;
	}

	/**
	 * Fence the session this document is about to end: cancel every in-flight request of every client
	 * sharing the fence and refuse new ones with `REQUEST_ABORTED`, so a page never keeps issuing
	 * authenticated reads that the session-ending request would turn into 401s. Idempotent.
	 */
	fenceSessionEnd () {
		this._sessionEndFence.fence();
	}

	/** Lift the fence after the session did not end (for example, a failed logout request). */
	reopenSessionFence () {
		this._sessionEndFence.reopen();
	}

	async _pRequest (path, {method = "GET", body = null, isMutation = false, idempotencyKey = null, signal = null, isSessionFenceExempt = false} = {}) {
		const headers = {accept: "application/json", "x-hub-protocol-version": HUB_PROTOCOL_VERSION};
		if (body != null) headers["content-type"] = "application/json";
		if (isMutation) {
			if (!this._csrfToken) throw new HubApiError({code: "CSRF_NOT_READY", status: 0});
			headers["x-csrf-token"] = this._csrfToken;
			headers["idempotency-key"] = idempotencyKey || crypto.randomUUID();
		}
		const fenceSignal = isSessionFenceExempt ? null : this._sessionEndFence.signal;
		if (signal?.aborted || fenceSignal?.aborted) throw new HubApiError({code: "REQUEST_ABORTED", status: 0});
		const {signal: requestSignal, dispose: disposeSignal} = HubApiClient._linkSignals([signal, fenceSignal]);
		try {
			return await this._pSendRequest(path, {method, headers, body, signal: requestSignal});
		} finally {
			disposeSignal();
		}
	}

	async _pSendRequest (path, {method, headers, body, signal}) {
		let response;
		try {
			response = await this._fnFetch(path, {
				method,
				credentials: "same-origin",
				headers,
				body: body == null ? undefined : JSON.stringify(body),
				signal: signal || undefined,
			});
		} catch (error) {
			if (error instanceof HubApiError) throw error;
			// A cancellation is not evidence of connectivity loss, so it must never be reported as
			// `NETWORK_UNAVAILABLE` — that code makes callers retain state on an "offline" path.
			throw new HubApiError({
				code: HubApiClient._isAbort(error, signal) ? "REQUEST_ABORTED" : "NETWORK_UNAVAILABLE",
				status: 0,
				cause: error,
				isPageTeardown: this._isPageTearingDown(),
			});
		}
		// The body read is a second cancellation point: aborting mid-stream rejects here, not above.
		let data = null;
		if (response.status !== 204) {
			try {
				data = await response.json();
			} catch (error) {
				if (HubApiClient._isAbort(error, signal)) throw new HubApiError({code: "REQUEST_ABORTED", status: 0, cause: error, isPageTeardown: this._isPageTearingDown()});
				data = null;
			}
		}
		if (signal?.aborted) throw new HubApiError({code: "REQUEST_ABORTED", status: 0});
		if (!response.ok) {
			throw new HubApiError({
				code: data?.error || "REQUEST_FAILED",
				status: response.status,
				details: data?.details || null,
			});
		}
		if (response.status !== 204 && data == null) {
			throw new HubApiError({
				code: "RESPONSE_INVALID",
				status: response.status,
			});
		}
		return data;
	}

	async pGetSession ({signal = null} = {}) {
		const session = await this._pRequest("/api/session", {signal});
		this._csrfToken = session?.signedIn ? session.csrfToken : null;
		return session;
	}

	async pGetMeta ({signal = null} = {}) {
		return this._pRequest("/api/meta", {signal});
	}

	async pCreateInviteAdmission ({token, provider, returnTo}) {
		return this._pRequest("/api/auth/invite-contexts", {
			method: "POST",
			body: {token, provider, returnTo},
		});
	}

	async pRetryInviteAdmission ({retryToken, provider, returnTo}) {
		return this._pRequest("/api/auth/invite-contexts/retry", {
			method: "POST",
			body: {retryToken, provider, returnTo},
		});
	}

	async pListCampaigns () {
		return (await this._pRequest("/api/campaigns")).campaigns;
	}

	async pListSessions () {
		return (await this._pRequest("/api/account/sessions")).sessions;
	}

	async pRevokeSession ({sessionId, idempotencyKey}) {
		return this._pRequest(`/api/account/sessions/${encodeURIComponent(sessionId)}/revoke`, {
			method: "POST",
			isMutation: true,
			idempotencyKey,
		});
	}

	async pRevokeOtherSessions ({idempotencyKey}) {
		return this._pRequest("/api/account/sessions/revoke-others", {
			method: "POST",
			isMutation: true,
			idempotencyKey,
		});
	}

	async pGetAccountDeletion () {
		return (await this._pRequest("/api/account/deletion")).deletion;
	}

	async pRequestAccountDeletion ({idempotencyKey}) {
		return this._pRequest("/api/account/deletion/request", {
			method: "POST",
			body: {confirmation: "DELETE"},
			isMutation: true,
			idempotencyKey,
		});
	}

	async pCancelAccountDeletion ({idempotencyKey}) {
		return this._pRequest("/api/account/deletion/cancel", {
			method: "POST",
			isMutation: true,
			idempotencyKey,
		});
	}

	async pStartReauthentication ({provider, returnTo = "/hub.html"}) {
		return this._pRequest(`/api/account/reauthentication/${encodeURIComponent(provider)}`, {
			method: "POST",
			body: {returnTo},
			isMutation: true,
		});
	}

	async pListAccountIdentities () {
		return (await this._pRequest("/api/account/identities")).identities;
	}

	async pCreateIdentityLinkIntent ({provider, returnTo = "/hub.html", idempotencyKey}) {
		return this._pRequest(`/api/account/identities/${encodeURIComponent(provider)}/link-intents`, {
			method: "POST",
			body: {returnTo},
			isMutation: true,
			idempotencyKey,
		});
	}

	async pUnlinkAccountIdentity ({identityId, idempotencyKey}) {
		const result = await this._pRequest(`/api/account/identities/${encodeURIComponent(identityId)}`, {
			method: "DELETE",
			isMutation: true,
			idempotencyKey,
		});
		this._csrfToken = result.csrfToken;
		return result;
	}

	async pListOperatorAccounts () {
		return (await this._pRequest("/api/operator/accounts")).accounts;
	}

	async pGrantAccountEntitlement ({accountId, entitlement, idempotencyKey}) {
		return this._pRequest(`/api/operator/accounts/${encodeURIComponent(accountId)}/entitlements/${encodeURIComponent(entitlement)}/grant`, {
			method: "POST",
			isMutation: true,
			idempotencyKey,
		});
	}

	async pRevokeAccountEntitlement ({accountId, entitlement, idempotencyKey}) {
		return this._pRequest(`/api/operator/accounts/${encodeURIComponent(accountId)}/entitlements/${encodeURIComponent(entitlement)}/revoke`, {
			method: "POST",
			isMutation: true,
			idempotencyKey,
		});
	}

	async pGetCampaign ({campaignId, signal = null}) {
		return (await this._pRequest(`/api/campaigns/${encodeURIComponent(campaignId)}`, {signal})).campaign;
	}

	async pListMembers ({campaignId}) {
		return (await this._pRequest(`/api/campaigns/${encodeURIComponent(campaignId)}/members`)).members;
	}

	async pSetProviderLabelConsent ({campaignId, enabled, consentContext, idempotencyKey}) {
		return this._pRequest(`/api/campaigns/${encodeURIComponent(campaignId)}/provider-label-consent`, {
			method: "PUT",
			body: {enabled, consentContext},
			isMutation: true,
			idempotencyKey,
		});
	}

	async pChangeMemberRole ({campaignId, membershipId, role, idempotencyKey}) {
		return this._pRequest(`/api/campaigns/${encodeURIComponent(campaignId)}/members/${encodeURIComponent(membershipId)}`, {
			method: "PATCH",
			body: {role},
			isMutation: true,
			idempotencyKey,
		});
	}

	async pRemoveMember ({campaignId, membershipId, idempotencyKey}) {
		return this._pRequest(`/api/campaigns/${encodeURIComponent(campaignId)}/members/${encodeURIComponent(membershipId)}`, {
			method: "DELETE",
			isMutation: true,
			idempotencyKey,
		});
	}

	async pLeaveCampaign ({campaignId, idempotencyKey}) {
		return this._pRequest(`/api/campaigns/${encodeURIComponent(campaignId)}/leave`, {
			method: "POST",
			isMutation: true,
			idempotencyKey,
		});
	}

	async pGetCampaignContext ({campaignId, signal = null}) {
		return (await this._pRequest(`/api/campaigns/${encodeURIComponent(campaignId)}/context`, {signal})).context;
	}

	async pGetCampaignCompatibility ({campaignId}) {
		return (await this._pRequest(`/api/campaigns/${encodeURIComponent(campaignId)}/compatibility`)).compatibility;
	}

	async pGetCampaignSnapshot ({campaignId}) {
		return (await this._pRequest(`/api/campaigns/${encodeURIComponent(campaignId)}/snapshot`)).snapshot;
	}

	async pListEvents ({campaignId, afterSequence = 0, limit = 200}) {
		return (await this.pListEventPage({campaignId, afterSequence, limit})).events;
	}

	async pListEventPage ({campaignId, afterSequence = null, beforeSequence = null, limit = 200}) {
		if (afterSequence != null && beforeSequence != null) throw new TypeError(`Only one event cursor may be supplied.`);
		const cursor = beforeSequence == null
			? `afterSequence=${afterSequence ?? 0}`
			: `beforeSequence=${beforeSequence}`;
		return this._pRequest(`/api/campaigns/${encodeURIComponent(campaignId)}/events?${cursor}&limit=${limit}`);
	}

	async pLogRoll ({campaignId, characterId = null, formula, total, context = null, visibility = "all_members", detail = {}, idempotencyKey}) {
		return this._pRequest(`/api/campaigns/${encodeURIComponent(campaignId)}/rolls`, {
			method: "POST",
			body: {characterId, formula, total, context, visibility, detail},
			isMutation: true,
			idempotencyKey,
		});
	}

	async pListCharacterRollHistory ({campaignId, characterId, beforeSequence = null, commandId = null, limit = 200, signal = null}) {
		const query = new URLSearchParams({limit: `${limit}`});
		if (beforeSequence != null) query.set("beforeSequence", `${beforeSequence}`);
		if (commandId != null) query.set("commandId", commandId);
		return this._pRequest(`/api/campaigns/${encodeURIComponent(campaignId)}/characters/${encodeURIComponent(characterId)}/roll-history?${query}`, {signal});
	}

	async pCreateCampaign ({name, idempotencyKey}) {
		return this._pRequest("/api/campaigns", {
			method: "POST",
			body: {name},
			isMutation: true,
			idempotencyKey,
		});
	}

	async pCreateInvite ({campaignId, role, expiresInHours = 168, maxUses = 1, idempotencyKey}) {
		return this._pRequest(`/api/campaigns/${encodeURIComponent(campaignId)}/invites`, {
			method: "POST",
			body: {role, expiresInHours, maxUses},
			isMutation: true,
			idempotencyKey,
		});
	}

	async pListInvites ({campaignId}) {
		return (await this._pRequest(`/api/campaigns/${encodeURIComponent(campaignId)}/invites`)).invites;
	}

	async pRevokeInvite ({campaignId, inviteId, idempotencyKey}) {
		return this._pRequest(`/api/campaigns/${encodeURIComponent(campaignId)}/invites/${encodeURIComponent(inviteId)}/revoke`, {
			method: "POST",
			isMutation: true,
			idempotencyKey,
		});
	}

	async pRedeemInvite ({token, idempotencyKey}) {
		return this._pRequest("/api/invites/redeem", {
			method: "POST",
			body: {token},
			isMutation: true,
			idempotencyKey,
		});
	}

	async pListCharacters ({campaignId = null} = {}) {
		const query = campaignId ? `?campaignId=${encodeURIComponent(campaignId)}` : "";
		return (await this._pRequest(`/api/characters${query}`)).characters;
	}

	/** The raw ADR 0011 authorization envelope: `owner_truth`, `dm_truth` or `peer_profile`. */
	async pGetCharacterProjection ({characterId}) {
		return (await this._pRequest(`/api/characters/${encodeURIComponent(characterId)}`)).projection;
	}

	/**
	 * The canonical character document, for owner/DM surfaces only. Throws rather than
	 * degrading when the requester holds a peer profile, so a projection can never be
	 * mistaken for truth.
	 */
	async pGetCharacter ({characterId}) {
		const projection = await this.pGetCharacterProjection({characterId});
		if (!isCanonicalProjection(projection)) {
			throw new HubApiError({code: "CHARACTER_PROJECTION_SCOPED", status: 403});
		}
		return getCanonicalCharacterWithOperationWatermark(projection);
	}

	async pListCampaignCharacterProjections ({campaignId}) {
		return this._pRequest(`/api/campaigns/${encodeURIComponent(campaignId)}/character-projections`);
	}

	async pGetProjectionPolicy ({characterId}) {
		return this._pRequest(`/api/characters/${encodeURIComponent(characterId)}/projection-policy`);
	}

	async pSetProjectionPolicy ({characterId, policy, expectedProjectionRevision, idempotencyKey}) {
		return this._pRequest(`/api/characters/${encodeURIComponent(characterId)}/projection-policy`, {
			method: "PUT",
			body: {policy, expectedProjectionRevision},
			isMutation: true,
			idempotencyKey,
		});
	}

	async pCreateCharacter ({clientImportId, campaignId = null, schemaVersion = 1, data, rulesVersionId = null, idempotencyKey}) {
		return this._pRequest("/api/characters", {
			method: "POST",
			body: {clientImportId, campaignId, schemaVersion, data, ...(rulesVersionId ? {rulesVersionId} : {})},
			isMutation: true,
			idempotencyKey,
		});
	}

	async pAcquireCharacterLease ({characterId, isTakeover = false}) {
		return (await this._pRequest(`/api/characters/${encodeURIComponent(characterId)}/lease`, {
			method: "POST",
			body: {takeover: isTakeover},
			isMutation: true,
		})).lease;
	}

	async pReleaseCharacterLease ({characterId, leaseEpoch, expiresAt}) {
		return this._pRequest(`/api/characters/${encodeURIComponent(characterId)}/lease/release`, {
			method: "POST",
			body: {leaseEpoch, expiresAt},
			isMutation: true,
		});
	}

	async pPatchCharacter ({characterId, baseRevision, leaseEpoch, patches, activity = null, rulesVersionId = null, idempotencyKey}) {
		return this._pRequest(`/api/characters/${encodeURIComponent(characterId)}`, {
			method: "PATCH",
			body: {baseRevision, leaseEpoch, patches, ...(activity ? {activity} : {}), ...(rulesVersionId ? {rulesVersionId} : {})},
			isMutation: true,
			idempotencyKey,
		});
	}

	async pCloneCharacter ({characterId, campaignId, rulesVersionId = null, idempotencyKey}) {
		return this._pRequest(`/api/characters/${encodeURIComponent(characterId)}/clone`, {
			method: "POST",
			body: {campaignId, ...(rulesVersionId ? {rulesVersionId} : {})},
			isMutation: true,
			idempotencyKey,
		});
	}

	async pMoveCharacter ({characterId, campaignId, rulesVersionId = null, idempotencyKey}) {
		return this._pRequest(`/api/characters/${encodeURIComponent(characterId)}/move`, {
			method: "POST",
			body: {
				campaignId,
				...(rulesVersionId == null ? {} : {rulesVersionId}),
			},
			isMutation: true,
			idempotencyKey,
		});
	}

	async pArchiveCharacter ({characterId, idempotencyKey}) {
		return this._pRequest(`/api/characters/${encodeURIComponent(characterId)}`, {
			method: "DELETE",
			isMutation: true,
			idempotencyKey,
		});
	}

	async pCreateBrewBundleVersion ({campaignId, brewDocs, idempotencyKey}) {
		return this._pRequest(`/api/campaigns/${encodeURIComponent(campaignId)}/brew-versions`, {
			method: "POST",
			body: {brewDocs},
			isMutation: true,
			idempotencyKey,
		});
	}

	async pActivateBrewBundleVersion ({campaignId, versionId, expectedActiveBrewBundleVersionId, idempotencyKey}) {
		return this._pRequest(`/api/campaigns/${encodeURIComponent(campaignId)}/brew-versions/${encodeURIComponent(versionId)}/activate`, {
			method: "POST",
			// `null` means "no campaign homebrew is active"; the BFF rejects an omitted precondition.
			body: {expectedActiveBrewBundleVersionId: expectedActiveBrewBundleVersionId ?? null},
			isMutation: true,
			idempotencyKey,
		});
	}

	async pListBrewBundleVersions ({campaignId}) {
		return this._pRequest(`/api/campaigns/${encodeURIComponent(campaignId)}/brew-versions`);
	}

	async pDeactivateBrewBundle ({campaignId, expectedBrewBundleVersionId, idempotencyKey}) {
		return this._pRequest(`/api/campaigns/${encodeURIComponent(campaignId)}/brew-versions/deactivate`, {
			method: "POST",
			body: {expectedBrewBundleVersionId},
			isMutation: true,
			idempotencyKey,
		});
	}

	async pCreateRulesVersion ({campaignId, rules, idempotencyKey}) {
		return this._pRequest(`/api/campaigns/${encodeURIComponent(campaignId)}/rules-versions`, {
			method: "POST",
			body: {rules},
			isMutation: true,
			idempotencyKey,
		});
	}

	async pActivateRulesVersion ({campaignId, versionId, idempotencyKey}) {
		return this._pRequest(`/api/campaigns/${encodeURIComponent(campaignId)}/rules-versions/${encodeURIComponent(versionId)}/activate`, {
			method: "POST",
			isMutation: true,
			idempotencyKey,
		});
	}

	async pGetRulesPolicyManagement ({campaignId}) {
		return this._pRequest(`/api/campaigns/${encodeURIComponent(campaignId)}/rules-policy`);
	}

	async pPublishRulesPolicy ({campaignId, policy, expectedActiveRulesVersionId, idempotencyKey}) {
		return this._pRequest(`/api/campaigns/${encodeURIComponent(campaignId)}/rules-policy`, {
			method: "POST",
			body: {policy, expectedActiveRulesVersionId},
			isMutation: true,
			idempotencyKey,
		});
	}

	async pActivateRulesPolicyVersion ({campaignId, rulesVersionId, expectedActiveRulesVersionId, idempotencyKey}) {
		return this._pRequest(`/api/campaigns/${encodeURIComponent(campaignId)}/rules-policy/activate`, {
			method: "POST",
			body: {rulesVersionId, expectedActiveRulesVersionId},
			isMutation: true,
			idempotencyKey,
		});
	}

	async pGetDmWorkspace ({campaignId}) {
		return (await this._pRequest(`/api/campaigns/${encodeURIComponent(campaignId)}/dm-workspace`)).workspace;
	}

	async pAcquireDmWorkspaceLease ({campaignId, workspaceId, isTakeover = false}) {
		return (await this._pRequest(`/api/campaigns/${encodeURIComponent(campaignId)}/dm-workspace/${encodeURIComponent(workspaceId)}/lease`, {
			method: "POST",
			body: {takeover: isTakeover},
			isMutation: true,
		})).lease;
	}

	async pWriteDmWorkspace ({campaignId, workspaceId, baseRevision, leaseEpoch, state, idempotencyKey}) {
		return this._pRequest(`/api/campaigns/${encodeURIComponent(campaignId)}/dm-workspace/${encodeURIComponent(workspaceId)}`, {
			method: "PUT",
			body: {baseRevision, leaseEpoch, state},
			isMutation: true,
			idempotencyKey,
		});
	}

	async pListPendingActions ({campaignId}) {
		return (await this._pRequest(`/api/campaigns/${encodeURIComponent(campaignId)}/actions`)).actions;
	}

	async pListCharacterPendingActions ({campaignId, characterId}) {
		return (await this._pRequest(
			`/api/campaigns/${encodeURIComponent(campaignId)}/characters/${encodeURIComponent(characterId)}/pending-actions`,
		)).actions;
	}

	async pCreateStructuredAction ({campaignId, targetCharacterId, operation, idempotencyKey}) {
		const commandId = idempotencyKey || crypto.randomUUID();
		return this._pRequest(`/api/campaigns/${encodeURIComponent(campaignId)}/actions`, {
			method: "POST",
			body: {commandId, targetCharacterId, operation},
			isMutation: true,
			idempotencyKey: commandId,
		});
	}

	async pCreatePeerAction ({campaignId, contractVersion = 1, sourceCharacterId, sourceEntity, effectTemplateId, choice, targetRef, rulesVersionId, idempotencyKey}) {
		const commandId = idempotencyKey || crypto.randomUUID();
		return this._pRequest(`/api/campaigns/${encodeURIComponent(campaignId)}/actions`, {
			method: "POST",
			body: {contractVersion, commandId, sourceCharacterId, sourceEntity, effectTemplateId, choice, targetRef, rulesVersionId},
			isMutation: true,
			idempotencyKey: commandId,
		});
	}

	async pListCharacterOutgoingActions ({campaignId, characterId}) {
		return (await this._pRequest(
			`/api/campaigns/${encodeURIComponent(campaignId)}/characters/${encodeURIComponent(characterId)}/outgoing-actions`,
		)).actions;
	}

	async pResolveStructuredAction ({campaignId, actionId, decision, contractVersion = null, idempotencyKey}) {
		const commandId = idempotencyKey || crypto.randomUUID();
		return this._pRequest(`/api/campaigns/${encodeURIComponent(campaignId)}/actions/${encodeURIComponent(actionId)}/resolve`, {
			method: "POST",
			body: {commandId, decision, ...(contractVersion == null ? {} : {contractVersion})},
			isMutation: true,
			idempotencyKey: commandId,
		});
	}

	async pCreateMultiTargetOperation ({
		campaignId,
		contractVersion = 1,
		sourceCharacterId,
		sourceEntity,
		effectTemplateId,
		choice,
		targetRefs,
		rulesVersionId,
		idempotencyKey,
	}) {
		const commandId = idempotencyKey || crypto.randomUUID();
		return this._pRequest(`/api/campaigns/${encodeURIComponent(campaignId)}/multi-target-operations`, {
			method: "POST",
			body: {
				contractVersion,
				commandId,
				sourceCharacterId,
				sourceEntity,
				effectTemplateId,
				choice,
				targetRefs,
				rulesVersionId,
			},
			isMutation: true,
			idempotencyKey: commandId,
		});
	}

	async pRespondMultiTargetInvitation ({
		campaignId,
		operationId,
		invitationId,
		decision,
		contractVersion = 1,
		idempotencyKey,
	}) {
		const commandId = idempotencyKey || crypto.randomUUID();
		return this._pRequest(
			`/api/campaigns/${encodeURIComponent(campaignId)}/multi-target-operations/${encodeURIComponent(operationId)}/invitations/${encodeURIComponent(invitationId)}/respond`,
			{
				method: "POST",
				body: {contractVersion, commandId, decision},
				isMutation: true,
				idempotencyKey: commandId,
			},
		);
	}

	async pFinalizeMultiTargetOperation ({
		campaignId,
		operationId,
		selectedInvitationIds,
		contractVersion = 1,
		idempotencyKey,
	}) {
		const commandId = idempotencyKey || crypto.randomUUID();
		return this._pRequest(
			`/api/campaigns/${encodeURIComponent(campaignId)}/multi-target-operations/${encodeURIComponent(operationId)}/finalize`,
			{
				method: "POST",
				body: {contractVersion, commandId, selectedInvitationIds},
				isMutation: true,
				idempotencyKey: commandId,
			},
		);
	}

	async pCancelMultiTargetOperation ({
		campaignId,
		operationId,
		contractVersion = 1,
		idempotencyKey,
	}) {
		const commandId = idempotencyKey || crypto.randomUUID();
		return this._pRequest(
			`/api/campaigns/${encodeURIComponent(campaignId)}/multi-target-operations/${encodeURIComponent(operationId)}/cancel`,
			{
				method: "POST",
				body: {contractVersion, commandId},
				isMutation: true,
				idempotencyKey: commandId,
			},
		);
	}

	async pListMultiTargetInbox ({campaignId, cursor = null, limit = 100, mode = "pending"}) {
		const query = new URLSearchParams({limit: `${limit}`});
		if (cursor) query.set("cursor", cursor);
		if (mode !== "pending") query.set("mode", mode);
		return this._pRequest(
			`/api/campaigns/${encodeURIComponent(campaignId)}/multi-target-operations/inbox?${query}`,
		);
	}

	async pListMultiTargetOutgoing ({campaignId, cursor = null, limit = 100}) {
		const query = new URLSearchParams({limit: `${limit}`});
		if (cursor) query.set("cursor", cursor);
		return this._pRequest(
			`/api/campaigns/${encodeURIComponent(campaignId)}/multi-target-operations/outgoing?${query}`,
		);
	}

	async pGetMultiTargetOperation ({campaignId, operationId}) {
		return this._pRequest(
			`/api/campaigns/${encodeURIComponent(campaignId)}/multi-target-operations/${encodeURIComponent(operationId)}`,
		);
	}

	async pGrantXp ({campaignId, characterId, amount, reason = null, idempotencyKey}) {
		return this._pRequest(`/api/campaigns/${encodeURIComponent(campaignId)}/characters/${encodeURIComponent(characterId)}/xp-grants`, {
			method: "POST", body: {amount, reason}, isMutation: true, idempotencyKey,
		});
	}

	async pGrantItem ({campaignId, characterId, item, quantity = 1, rulesVersionId = null, idempotencyKey}) {
		return this._pRequest(`/api/campaigns/${encodeURIComponent(campaignId)}/characters/${encodeURIComponent(characterId)}/item-grants`, {
			method: "POST", body: {item, quantity, ...(rulesVersionId ? {rulesVersionId} : {})}, isMutation: true, idempotencyKey,
		});
	}

	async pAwardItems ({campaignId, source, target, targetCharacterIds, quantity = 1, note = null, rulesVersionId = null, idempotencyKey}) {
		return this._pRequest(`/api/campaigns/${encodeURIComponent(campaignId)}/item-awards`, {
			method: "POST",
			body: {source, ...(target ? {target} : {targetCharacterIds}), quantity, note, ...(rulesVersionId ? {rulesVersionId} : {})},
			isMutation: true,
			idempotencyKey,
		});
	}

	async pGetPartyInventory ({campaignId}) {
		return (await this._pRequest(`/api/campaigns/${encodeURIComponent(campaignId)}/party-inventory`)).partyInventory;
	}

	async pListTransfers ({campaignId}) {
		return (await this._pRequest(`/api/campaigns/${encodeURIComponent(campaignId)}/transfers`)).transfers;
	}

	async pProposeTransfer ({campaignId, sourceKind, sourceId, targetKind, targetId, payload, rulesVersionId, intent, idempotencyKey}) {
		return this._pRequest(`/api/campaigns/${encodeURIComponent(campaignId)}/transfers`, {
			method: "POST",
			body: {
				sourceKind,
				sourceId,
				targetKind,
				targetId,
				payload,
				...(rulesVersionId === undefined ? {} : {rulesVersionId}),
				// ADR 0021: only an explicit Withdraw sends an intent; Requests keep the legacy wire shape.
				...(intent == null ? {} : {intent}),
			},
			isMutation: true,
			idempotencyKey,
		});
	}

	async pResolveTransfer ({campaignId, transferId, decision, rulesVersionId, idempotencyKey}) {
		const pResolve = pin => this._pRequest(`/api/campaigns/${encodeURIComponent(campaignId)}/transfers/${encodeURIComponent(transferId)}/resolve`, {
			method: "POST",
			body: {decision, ...(pin == null ? {} : {rulesVersionId: pin})},
			isMutation: true,
			idempotencyKey,
		});
		if (decision !== "accept") return pResolve(rulesVersionId);
		let pin = rulesVersionId;
		if (pin === undefined) pin = (await this.pGetCampaignContext({campaignId})).rulesVersion?.id || null;
		return pResolve(pin);
	}

	async pLogout () {
		// Fence first: reads still in flight would otherwise race the revocation and surface as 401s.
		this.fenceSessionEnd();
		let out;
		try {
			out = await this._pRequest("/api/logout", {method: "POST", isMutation: true, isSessionFenceExempt: true});
		} catch (error) {
			this.reopenSessionFence();
			throw error;
		}
		this._csrfToken = null;
		return out;
	}

	async pExportAccountData () {
		return this._pRequest("/api/account/export");
	}

	async pArchiveCampaign ({campaignId, idempotencyKey}) {
		return this._pRequest(`/api/campaigns/${encodeURIComponent(campaignId)}/archive`, {
			method: "POST", isMutation: true, idempotencyKey,
		});
	}

	async pTransferCampaignOwnership ({campaignId, targetAccountId, idempotencyKey}) {
		return this._pRequest(`/api/campaigns/${encodeURIComponent(campaignId)}/transfer-ownership`, {
			method: "POST", body: {targetAccountId}, isMutation: true, idempotencyKey,
		});
	}
}
