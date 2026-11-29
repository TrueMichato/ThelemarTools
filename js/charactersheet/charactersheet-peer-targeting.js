import {getProjectionId, getProjectionName, getTargetableProjections} from "../hub/hub-character-view.js";
import {isTransferOutcomeUncertain} from "../hub/hub-api-client.js";
import {CharacterSheetModal} from "./charactersheet-modal.js";
import {getStableJsonFingerprint} from "../hub/hub-realtime-client.js";
import {getMultiTargetResultDelivery, hasMultiTargetOperationsCapability, MULTI_TARGET_OPERATION_LIVE_STATUSES, MULTI_TARGET_OPERATION_TERMINAL_STATUSES, resolveReviewedMultiTargetSpell} from "../hub/hub-multi-target-operations.js";
import {isHubCastableSpellRecord, resolveReviewedHealingWordSpell} from "../hub/hub-healing-word-spells.js";
import {resolveReviewedPeerSpell} from "../hub/hub-reviewed-peer-spells.js";
import {isReviewedLayOnHandsFeature, resolveReviewedLayOnHands} from "../hub/hub-lay-on-hands.js";
import {isPublicRulesVersionPeerTargetingDisabled} from "../hub/hub-campaign-rules.js";

const {e_} = /** @type {*} */ (globalThis);
const CONCEALED_TARGET_NAME = "Campaign character";
const DM_POLICY_OFF_MESSAGE = "The DM has turned off peer targeting for this campaign. New requests to other characters are unavailable; pending requests will not apply and spend none of your resources.";
const MAX_PROJECTION_VERIFICATION_ATTEMPTS = 4;

const _CAPABILITY = Object.freeze({
	contractVersion: 1,
	protocolVersion: 4,
	operationVersion: 1,
	templateRegistryVersion: "peer-effects-v1",
});

const _SOURCE_VERSIONS = new Map([
	["PHB", "phb-2014-v1"],
	["XPHB", "xphb-2024-v1"],
]);

const _STATUSES = new Set(["proposed", "applied", "rejected", "cancelled", "expired", "failed"]);
const _TERMINAL_STATUSES = new Set([..._STATUSES].filter(status => status !== "proposed"));
const _ACCESS_LOSS_CODES = new Set(["AUTH_REQUIRED", "CAMPAIGN_NOT_FOUND", "CHARACTER_NOT_FOUND", "FORBIDDEN"]);
const _NON_ROTATABLE_PROPOSAL_REJECTION_CODES = new Set(["IDEMPOTENCY_KEY_REUSED"]);

const _isDefinitiveProposalRejection = error => typeof error?.code === "string"
	&& !_NON_ROTATABLE_PROPOSAL_REJECTION_CODES.has(error.code)
	&& !isTransferOutcomeUncertain(error);

const _getSafeError = error => {
	switch (error?.code) {
		case "NETWORK_UNAVAILABLE": return "Targeting is offline. Reconnect before sending this request.";
		case "POLICY_VERSION_STALE": return "Campaign rules changed. Rechecking targeting before you start a new request.";
		case "PROTOCOL_UPDATE_REQUIRED": return "Reload the page to use campaign targeting.";
		case "CAPABILITY_UNAVAILABLE": return "Campaign targeting is not available right now.";
		case "SOURCE_OR_TARGET_UNAVAILABLE": return "That spell or target is no longer available.";
		case "SOURCE_COST_UNSUPPORTED": return "This casting option cannot be paid atomically yet.";
		case "COLLECTION_NOT_READY": return "No recipient has approved yet. Nothing was applied or spent; apply as soon as anyone approves.";
		case "FINALIZATION_SELECTION_INVALID": return "The selected subset changed. Refresh requests and choose currently approved candidates.";
		case "IDEMPOTENCY_KEY_REUSED": return "This request changed while retrying. Start a new cast.";
		case "TARGETS_CHANGED": return "Campaign characters changed. Cast again to choose a current target.";
		default: return "The campaign request could not be sent. Retry without spending the spell slot.";
	}
};

export class CharacterSheetPeerTargeting {
	constructor ({
		campaignId,
		api,
		root = null,
		fnGetCharacterId,
		fnIsOwner,
		fnGetRulesVersionId,
		fnGetRulesVersion = () => null,
		fnGetCapability,
		fnGetSpellcastingClasses = null,
		fnGetMultiTargetCapability = () => null,
		fnResolveMultiTargetSpell = resolveReviewedMultiTargetSpell,
		fnPickTargets = null,
		fnGetAuthorityVersion = () => null,
		fnRefreshCampaignContext = null,
		fnCreateId = () => crypto.randomUUID(),
		fnPickTarget = null,
		fnPickCondition = null,
		fnOnAuthoritativeApplied = null,
	} = {}) {
		this._campaignId = campaignId;
		this._api = api;
		this._root = root;
		this._fnGetCharacterId = fnGetCharacterId;
		this._fnIsOwner = fnIsOwner;
		this._fnGetRulesVersionId = fnGetRulesVersionId;
		this._fnGetRulesVersion = fnGetRulesVersion;
		this._fnGetCapability = fnGetCapability;
		this._fnGetSpellcastingClasses = fnGetSpellcastingClasses;
		this._fnGetMultiTargetCapability = fnGetMultiTargetCapability;
		this._fnResolveMultiTargetSpell = fnResolveMultiTargetSpell;
		this._fnPickTargets = fnPickTargets || (options => this._pPickTargets(options));
		this._fnGetAuthorityVersion = fnGetAuthorityVersion;
		this._fnRefreshCampaignContext = fnRefreshCampaignContext;
		this._fnCreateId = fnCreateId;
		this._fnPickTarget = fnPickTarget || (options => this._pPickTarget(options));
		this._fnPickCondition = fnPickCondition || (options => this._pPickCondition(options));
		this._fnOnAuthoritativeApplied = fnOnAuthoritativeApplied;
		this._generation = 0;
		this._projectionGeneration = 0;
		this._projectionReadFence = 0;
		this._pickerTargets = null;
		this._projectionVerification = null;
		this._refreshSequence = 0;
		this._collectionRevision = 0;
		this._characterId = null;
		this._membershipRole = null;
		this._authorityVersion = null;
		this._outgoing = new Map();
		this._drafts = new Map();
		this._multiSourceCommands = new Map();
		this._isSuspended = false;
		this._isAuthorityRevalidating = false;
		this._isLoading = false;
		// `_loadError` explains a rejected or refused request and stays until the next request or lifecycle
		// reset; `_refreshError` is a failed outgoing read, which every refresh clears and retries.
		this._loadError = null;
		this._refreshError = null;
		this._isRefreshFailed = false;
		this._definitiveRecoveryPromise = null;
		this._cancelTargetPicker = null;
		this._connectionState = null;
		this._lastRenderFingerprint = null;
		this._refreshButtons = [];
		this._onFocus = () => {
			if (this._isFocusRefreshNeeded()) void this.pRefresh();
		};
		this._onVisibilityChange = () => {
			if (document.visibilityState === "visible" && this._isFocusRefreshNeeded()) void this.pRefresh();
		};
	}

	init () {
		if (!this._campaignId || !this._api || !this._fnGetCharacterId || !this._fnIsOwner || !this._fnGetCapability) return false;
		window.addEventListener("focus", this._onFocus);
		document.addEventListener("visibilitychange", this._onVisibilityChange);
		this._render();
		return true;
	}

	destroy () {
		this.deactivate();
		window.removeEventListener("focus", this._onFocus);
		document.removeEventListener("visibilitychange", this._onVisibilityChange);
	}

	activate ({characterId, membershipRole}) {
		if (!characterId || membershipRole !== "player" || !this._hasOwnerAuthority() || !this._hasReadableRequests()) {
			this.deactivate();
			return false;
		}
		if (this._isSuspended && this._characterId === characterId) {
			this._membershipRole = membershipRole;
			this._authorityVersion = this._fnGetAuthorityVersion();
			this._isSuspended = false;
			this._loadError = null;
			this._refreshError = null;
			this._render();
			void this.pRefresh();
			return true;
		}
		this.deactivate();
		this._characterId = characterId;
		this._membershipRole = membershipRole;
		this._authorityVersion = this._fnGetAuthorityVersion();
		this._generation++;
		void this.pRefresh();
		return true;
	}

	suspend () {
		if (!this._characterId) return false;
		this._cancelTargetPicker?.();
		this._isSuspended = true;
		this._isAuthorityRevalidating = true;
		this._generation++;
		for (const draft of this._drafts.values()) {
			if (!draft.isMulti) draft.target = {...draft.target, name: CONCEALED_TARGET_NAME};
			if (draft.isMulti) {
				draft.isSubmitting = false;
				draft.error = "Reconnect before retrying the original request.";
			}
		}
		for (const action of this._outgoing.values()) {
			if (action.isMulti) action.isSubmitting = false;
		}
		this._refreshSequence++;
		this._isLoading = false;
		this._loadError = null;
		this._refreshError = null;
		this._isRefreshFailed = false;
		this._render();
		return true;
	}

	/**
	 * Target names and picker contents loaded earlier are no longer known to be visible. Close the picker,
	 * conceal draft names and discard in-flight target reads without suspending: authority and capability
	 * are unchanged.
	 */
	concealProjections () {
		if (!this._characterId) return false;
		this._projectionGeneration++;
		this._projectionReadFence++;
		this._cancelTargetPicker?.();
		for (const draft of this._drafts.values()) {
			if (!draft.isMulti) draft.target = {...draft.target, name: CONCEALED_TARGET_NAME};
		}
		this._render();
		if (this._outgoing.size && !this._isSuspended) void this.pRefresh();
		return true;
	}

	/**
	 * A campaign-scope invalidation is metadata-only and does not say whether a peer merely saved or changed
	 * what they share (ADR 0011). Discard target reads already in flight, then re-read through the authorized
	 * projection list and conceal only when what is on screen (the open picker's targets or a draft's target)
	 * is no longer shown identically. A choice made meanwhile waits for that re-read.
	 */
	revalidateProjections () {
		if (!this._characterId) return false;
		this._projectionReadFence++;
		if (this._outgoing.size && !this._isSuspended) void this.pRefresh();
		const isDraftNameShown = [...this._drafts.values()]
			.some(draft => !draft.isMulti && draft.target?.targetRef && draft.target.name !== CONCEALED_TARGET_NAME);
		if (this._pickerTargets || isDraftNameShown) this._pVerifyProjections();
		return true;
	}

	_pVerifyProjections () {
		if (this._projectionVerification) return this._projectionVerification;
		const token = {generation: this._generation, characterId: this._characterId};
		const projectionGeneration = this._projectionGeneration;
		const verification = (async () => {
			for (let attempt = 0; attempt < MAX_PROJECTION_VERIFICATION_ATTEMPTS; attempt++) {
				const readFence = this._projectionReadFence;
				let targets = null;
				try {
					targets = await this._pFetchTargets();
				} catch {
					targets = null;
				}
				if (!this._isCurrent(token) || projectionGeneration !== this._projectionGeneration) return;
				if (readFence !== this._projectionReadFence) continue;
				if (!targets || !this._isProjectionViewCurrent(targets)) this.concealProjections();
				return;
			}
			if (this._isCurrent(token) && projectionGeneration === this._projectionGeneration) this.concealProjections();
		})().finally(() => {
			if (this._projectionVerification === verification) this._projectionVerification = null;
		});
		this._projectionVerification = verification;
		return verification;
	}

	_isProjectionViewCurrent (targets) {
		// A newly visible target reveals nothing the picker already shows; only a removed or changed one conceals.
		const getKey = target => JSON.stringify([target.characterId, target.name, target.targetRef, target.isSelf === true]);
		const currentKeys = new Set(targets.map(getKey));
		if (this._pickerTargets && !this._pickerTargets.every(target => currentKeys.has(getKey(target)))) return false;
		const byRef = new Map(targets.map(target => [target.targetRef, target]));
		return [...this._drafts.values()]
			.filter(draft => !draft.isMulti && draft.target?.targetRef && draft.target.name !== CONCEALED_TARGET_NAME)
			.every(draft => {
				const current = byRef.get(draft.target.targetRef);
				return current?.characterId === draft.target.characterId && current.name === draft.target.name;
			});
	}

	/** Show the picker while tracking its targets, and hold the choice until any re-read of them settles. */
	async _pPickWithRevalidation (fnPick, options) {
		this._pickerTargets = options.targets;
		try {
			const choice = await fnPick(options);
			while (this._projectionVerification) await this._projectionVerification;
			return choice;
		} finally {
			if (this._pickerTargets === options.targets) this._pickerTargets = null;
		}
	}

	deactivate () {
		this._cancelTargetPicker?.();
		this._generation++;
		this._refreshSequence++;
		this._characterId = null;
		this._membershipRole = null;
		this._outgoing.clear();
		this._drafts.clear();
		this._multiSourceCommands.clear();
		this._isSuspended = false;
		this._isAuthorityRevalidating = false;
		this._isLoading = false;
		this._loadError = null;
		this._refreshError = null;
		this._definitiveRecoveryPromise = null;
		this._isRefreshFailed = false;
		this._render();
	}

	/**
	 * While realtime is live, request outcomes arrive as operations and a reconnect refetches on its live
	 * transition, so focus/tab restoration refetches only as a fallback (no socket yet, a failed load, or a
	 * proposal still awaiting authoritative reconciliation).
	 */
	_isFocusRefreshNeeded () {
		if (!this._characterId || this._isSuspended) return false;
		return this._connectionState !== "live"
			|| !!this._refreshError
			|| this._hasDraftAwaitingAuthoritativeReconciliation();
	}

	/**
	 * Realtime resync clock: retries only a failed outgoing read or a proposal still awaiting authoritative
	 * reconciliation, never a healthy view.
	 */
	onResyncTick () {
		if (
			this._connectionState !== "live" || !this._characterId || this._isSuspended
			|| this._membershipRole !== "player" || this._isLoading || this._definitiveRecoveryPromise
			|| !(this._isRefreshFailed || this._hasDraftAwaitingAuthoritativeReconciliation())
		) return;
		void this.pRefresh();
	}

	onConnectionState (state) {
		this._connectionState = state?.state ?? null;
		if (["access_lost", "closed"].includes(state?.state)) {
			this.deactivate();
			return;
		}
		if (!this._hasOwnerAuthority()) {
			this.deactivate();
			return;
		}
		if (state?.state === "reconnecting") {
			this.suspend();
			return;
		}
		if (state?.state === "live" && this._fnGetCharacterId?.()) {
			if (this._isSuspended || !this._characterId || this._membershipRole !== "player") return;
			void this.pRefresh();
		}
	}

	onRealtimeOperation (event) {
		if (!this._hasOwnerAuthority()) {
			this.deactivate();
			return false;
		}
		if (!this._characterId || !event?.operationId) return false;
		if (event.type?.startsWith("character.multi_operation.") || this._outgoing.get(event.operationId)?.isMulti) {
			void this.pRefresh();
			return true;
		}
		const current = this._outgoing.get(event.operationId);
		if (!current && event.status === "proposed") return false;
		if (current) {
			current.status = event.status;
			current.sourceCostState = event.status === "applied" ? "consumed" : "not_consumed";
			current.canCancel = event.status === "proposed";
			current.isSubmitting = false;
			current.error = null;
			this._collectionRevision++;
			this._render();
		}
		if (_TERMINAL_STATUSES.has(event.status)) void this.pRefresh();
		return !!current;
	}

	isSupportedSpellCast ({spell, selectedSlot, hasMetamagic = false, hasVariantComponent = false} = {}) {
		return this._hasOwnerAuthority()
			&& !this._isSuspended
			&& this._hasCapability()
			&& this._characterId
			&& this._membershipRole === "player"
			&& this._isSupportedSpellShape({spell, selectedSlot, hasMetamagic, hasVariantComponent});
	}

	isSupportedHealingFeature ({feature} = {}) {
		return this._hasOwnerAuthority() && !!this._characterId && this._membershipRole === "player"
			&& isReviewedLayOnHandsFeature(feature)
			&& (this._hasCapability("feature_use") || this._isSuspended || this._isAuthorityRevalidating);
	}

	async pMaybeProposeHealingFeature ({feature, amount} = {}) {
		if (!this.isSupportedHealingFeature({feature})) return {handled: false};
		if (this._isAuthorityRevalidating && !this._isSuspended && this._hasCapability("feature_use")) {
			const token = {generation: this._generation, characterId: this._characterId};
			if (!await this.pRefresh() || !this._isCurrent(token)) return {handled: true, proposed: false};
		}
		if (this._isSuspended || this._isAuthorityRevalidating || this._hasDraftAwaitingAuthoritativeReconciliation()) {
			this._showError("Campaign healing is reconnecting or reconciling an earlier request. Wait before spending Lay on Hands points.");
			return {handled: true, proposed: false};
		}
		const descriptor = resolveReviewedLayOnHands({feature, amount});
		if (!descriptor) {
			this._showError("Choose a positive, integral Lay on Hands healing amount.");
			return {handled: true, proposed: false};
		}
		const token = {generation: this._generation, characterId: this._characterId};
		let targets;
		try {
			targets = await this._pLoadTargets();
		} catch (error) {
			if (this._isCurrent(token)) this._showError(_getSafeError(error));
			return {handled: true, proposed: false};
		}
		if (!this._isCurrent(token) || !this._hasCapability("feature_use")) return {handled: true, proposed: false};
		const projectionGeneration = this._projectionGeneration;
		const picked = await this._pPickWithRevalidation(this._fnPickTarget, {spell: feature, slotLevel: null, targets, tableRules: descriptor.tableRules});
		if (!this._isCurrent(token) || !this._hasCapability("feature_use") || !picked || picked.kind === "cancel") return {handled: true, proposed: false};
		if (picked.kind !== "local" && this._isTargetChoiceStale(projectionGeneration)) return {handled: true, proposed: false};
		if (picked.kind === "local") return {handled: false, local: true};
		const target = targets.find(entry => entry.targetRef === picked.targetRef);
		if (!target) {
			this._showError("The selected healing target is no longer available.");
			return {handled: true, proposed: false};
		}
		const draftKey = `${this._characterId}|${descriptor.sourceEntity.uid}|${amount}|${target.targetRef}`;
		let draft = this._drafts.get(draftKey);
		if (!draft) {
			const commandId = this._fnCreateId();
			draft = {
				commandId,
				draftKey,
				sourceCharacterId: this._characterId,
				spell: feature,
				slotLevel: null,
				isFeature: true,
				tableRules: descriptor.tableRules,
				target,
				request: this._getProposalRequest({commandId, sourceCharacterId: this._characterId, spell: feature, targetRef: target.targetRef, descriptor}),
			};
		}
		this._drafts.set(draftKey, draft);
		return {handled: true, proposed: await this._pSubmitDraft(draft)};
	}

	async pMaybeProposeSpell ({
		spell,
		selectedSlot,
		hasMetamagic = false,
		hasVariantComponent = false,
	} = {}) {
		const descriptor = this._fnResolveMultiTargetSpell({spell, selectedSlot, hasMetamagic, hasVariantComponent});
		const isSupportedSpellShape = this._isSupportedSpellShape({spell, selectedSlot, hasMetamagic, hasVariantComponent});
		if (
			this._isAuthorityRevalidating && !this._isSuspended
			&& ((descriptor && this._hasMultiCapability()) || (isSupportedSpellShape && this._hasCapability()))
		) {
			const token = {generation: this._generation, characterId: this._characterId};
			if (!await this.pRefresh() || !this._isCurrent(token)) return {handled: true, proposed: false};
		}
		if (descriptor && this._hasMultiCapability()) {
			return this._pMaybeProposeMultiTarget({descriptor, spell, selectedSlot});
		}
		if (
			(this._isSuspended || this._isAuthorityRevalidating)
			&& this._characterId
			&& (isSupportedSpellShape || descriptor)
		) {
			this._showError(`Campaign targeting is reconnecting. Wait for the campaign context to refresh before casting ${spell.name}.`);
			return {handled: true, proposed: false};
		}
		if (
			this._characterId
			&& this._membershipRole === "player"
			&& isSupportedSpellShape
			&& this._hasDraftAwaitingAuthoritativeReconciliation()
		) {
			this._showError(`Campaign targeting is reconciling a rejected request. Reconnect before starting another ${spell.name} request.`);
			return {handled: true, proposed: false};
		}
		if (!this.isSupportedSpellCast({spell, selectedSlot, hasMetamagic, hasVariantComponent})) return {handled: false};
		if (this._showUncastableSpellSource(spell)) return {handled: true, proposed: false};
		const token = {generation: this._generation, characterId: this._characterId};
		let singleDescriptor = this._resolveReviewedSingleTargetPeerSpell({spell, selectedSlot, hasMetamagic, hasVariantComponent});
		if (singleDescriptor?.requiresCondition) {
			const picked = await this._fnPickCondition({spell, descriptor: singleDescriptor});
			if (!this._isCurrent(token) || this._isSuspended || !picked || picked.kind === "cancel") return {handled: true, proposed: false};
			if (picked.kind === "local") return {handled: false};
			singleDescriptor = this._resolveReviewedSingleTargetPeerSpell({spell, selectedSlot, hasMetamagic, hasVariantComponent, condition: picked.condition});
			if (!singleDescriptor || singleDescriptor.requiresCondition) {
				this._showError(`${spell.name} cannot end that option through the campaign. Resolve it locally instead.`);
				return {handled: true, proposed: false};
			}
		}
		let targets;
		try {
			targets = await this._pLoadTargets();
		} catch (error) {
			if (this._isCurrent(token)) this._showError(_getSafeError(error));
			return {handled: true, proposed: false};
		}
		if (!this._isCurrent(token) || this._isSuspended) return {handled: true, proposed: false};

		const projectionGeneration = this._projectionGeneration;
		const choice = await this._pPickWithRevalidation(this._fnPickTarget, {
			spell,
			slotLevel: selectedSlot.level,
			targets,
			...(singleDescriptor ? {tableRules: singleDescriptor.tableRules} : {}),
		});
		if (!this._isCurrent(token) || this._isSuspended || !choice || choice.kind === "cancel") return {handled: true, proposed: false};
		if (choice.kind !== "local" && this._isTargetChoiceStale(projectionGeneration)) return {handled: true, proposed: false};
		if (choice.kind === "local") return {handled: false};

		const target = targets.find(it => it.targetRef === choice.targetRef);
		if (!target) return {handled: true, proposed: false};
		const draftKey = `${this._characterId}|${spell.name}|${spell.source}|${selectedSlot.level}|${target.targetRef}${singleDescriptor?.condition ? `|${singleDescriptor.condition}` : ""}`;
		let draft = this._drafts.get(draftKey);
		if (!draft) {
			const commandId = this._fnCreateId();
			draft = {
				commandId,
				draftKey,
				sourceCharacterId: this._characterId,
				spell,
				slotLevel: selectedSlot.level,
				...(singleDescriptor ? {tableRules: singleDescriptor.tableRules} : {}),
				target,
				request: this._getProposalRequest({
					commandId,
					sourceCharacterId: this._characterId,
					spell,
					slotLevel: selectedSlot.level,
					targetRef: target.targetRef,
					descriptor: singleDescriptor,
				}),
			};
		}
		this._drafts.set(draftKey, draft);
		const proposed = await this._pSubmitDraft(draft);
		return {handled: true, proposed};
	}

	async pRefresh () {
		if (!this._hasOwnerAuthority()) {
			if (this._characterId) this.deactivate();
			return false;
		}
		if (this._hasDraftAwaitingAuthoritativeReconciliation()) return this._pRecoverDefinitiveProposalRejections();
		return this._pRefreshOutgoingActions();
	}

	async _pRefreshOutgoingActions () {
		if (
			!this._hasOwnerAuthority()
			|| this._isSuspended
			|| !this._characterId
			|| !this._hasReadableRequests()
			|| typeof this._api.pListCharacterOutgoingActions !== "function"
		) return false;
		const token = {
			generation: this._generation,
			characterId: this._characterId,
			refreshSequence: ++this._refreshSequence,
			collectionRevision: this._collectionRevision,
			isMulti: this._hasMultiCapability() || this._isDmPolicyOff(),
		};
		let isCollectionStale = false;
		this._isLoading = true;
		this._refreshError = null;
		this._render();
		try {
			const actions = await this._api.pListCharacterOutgoingActions({
				campaignId: this._campaignId,
				characterId: this._characterId,
			});
			if (!this._isRefreshCurrent(token)) return false;
			const multi = [];
			if (token.isMulti) {
				let cursor = null;
				const seenCursors = new Set();
				do {
					const page = await this._api.pListMultiTargetOutgoing({campaignId: this._campaignId, limit: 100, ...(cursor ? {cursor} : {})});
					if (!this._isRefreshCurrent(token)) return false;
					multi.push(...(page?.operations || []));
					cursor = page?.nextCursor ?? null;
					if (cursor && seenCursors.has(cursor)) throw Object.assign(new Error("Repeated outgoing cursor."), {code: "RESPONSE_INVALID"});
					if (cursor) seenCursors.add(cursor);
				} while (cursor);
				for (const operationId of this._multiSourceCommands.keys()) {
					if (multi.some(operation => operation.operationId === operationId)) continue;
					const detail = await this._api.pGetMultiTargetOperation({campaignId: this._campaignId, operationId});
					if (!this._isRefreshCurrent(token)) return false;
					if (detail?.operation?.sourceCharacterId !== token.characterId) throw Object.assign(new Error("Operation authorization changed."), {code: "ACTION_NOT_FOUND"});
					multi.push(detail.operation);
				}
				for (const operation of multi) {
					if (operation.sourceCharacterId !== token.characterId) continue;
					await this._pAdoptMultiResult(operation, token);
					if (!this._isRefreshCurrent(token)) return false;
				}
			}
			if (this._collectionRevision !== token.collectionRevision) {
				isCollectionStale = true;
				return false;
			}
			const outgoing = (actions || [])
				.map(action => this._normalizeOutgoing(action))
				.filter(Boolean)
				.concat(multi.filter(operation => operation.sourceCharacterId === token.characterId).map(operation => this._normalizeMultiOutgoing(operation)).filter(Boolean));
			this._outgoing = new Map(outgoing.map(action => [action.actionId, action]));
			this._isAuthorityRevalidating = false;
			this._isRefreshFailed = false;
			return true;
		} catch (error) {
			if (!this._isRefreshCurrent(token)) return false;
			if (this._collectionRevision !== token.collectionRevision) {
				isCollectionStale = true;
				return false;
			}
			if (_ACCESS_LOSS_CODES.has(error?.code)) {
				this.deactivate();
				return false;
			}
			this._refreshError = _getSafeError(error);
			this._isRefreshFailed = true;
			return false;
		} finally {
			if (this._isRefreshCurrent(token)) {
				this._isLoading = false;
				this._render();
				if (isCollectionStale) void this.pRefresh();
			}
		}
	}

	async pCancel ({actionId}) {
		const action = this._outgoing.get(actionId);
		if (action?.isMulti) return this._pResolveMultiSource({actionId, kind: "cancel"});
		if (this._isSuspended || !action?.canCancel || action.isSubmitting) return false;
		const token = {generation: this._generation, characterId: this._characterId};
		action.isSubmitting = true;
		action.error = null;
		this._render();
		try {
			const response = await this._api.pResolveStructuredAction({
				campaignId: this._campaignId,
				actionId,
				decision: "cancel",
				contractVersion: 1,
				idempotencyKey: action.cancelCommandId ||= this._fnCreateId(),
			});
			if (!this._isCurrent(token)) return false;
			const status = response?.operation?.status || "cancelled";
			const sourceResult = response?.operation?.sourceResult;
			if (status === "applied" && sourceResult) {
				await this._fnOnAuthoritativeApplied?.({
					actionId,
					characterId: token.characterId,
					eventId: sourceResult.appliedEventId,
					sequence: response?.watermarks?.find(watermark => watermark.characterId === token.characterId)?.sequence,
					resultingCharacterRevision: sourceResult.resultingSourceCharacterRevision,
					leg: sourceResult.leg || "source",
					sourceCost: sourceResult.sourceCost,
					...(sourceResult.leg === "combined"
						? {operation: response?.operation?.operation}
						: {}),
				});
			}
			if (!this._isCurrent(token)) return false;
			const currentAction = this._outgoing.get(actionId);
			if (!currentAction) return true;
			currentAction.status = status;
			currentAction.sourceCostState = status === "applied" ? "consumed" : "not_consumed";
			currentAction.canCancel = false;
			currentAction.isSubmitting = false;
			this._collectionRevision++;
			this._render();
			this._focusAction(actionId);
			return true;
		} catch (error) {
			if (!this._isCurrent(token)) return false;
			const currentAction = this._outgoing.get(actionId);
			if (!currentAction) return false;
			currentAction.isSubmitting = false;
			currentAction.error = _getSafeError(error);
			this._render();
			this._focusAction(actionId);
			return false;
		}
	}

	async _pLoadTargets () {
		for (let attempt = 0; attempt < 3; attempt++) {
			const readFence = this._projectionReadFence;
			const targets = await this._pFetchTargets();
			if (readFence === this._projectionReadFence) return targets;
		}
		throw Object.assign(new Error("Campaign characters changed."), {code: "TARGETS_CHANGED"});
	}

	_isTargetChoiceStale (projectionGeneration) {
		if (projectionGeneration === this._projectionGeneration) return false;
		this._showError(_getSafeError({code: "TARGETS_CHANGED"}));
		return true;
	}

	async _pFetchTargets () {
		const response = await this._api.pListCampaignCharacterProjections({campaignId: this._campaignId});
		const roster = Array.isArray(response?.roster) ? response.roster : [];
		const targetRefs = new Map(roster
			.filter(entry => typeof entry?.characterId === "string" && typeof entry?.targetRef === "string")
			.map(entry => [entry.characterId, entry.targetRef]));
		return getTargetableProjections({projections: response?.projections, roster})
			.map(projection => ({
				characterId: getProjectionId(projection),
				name: getProjectionName(projection),
				targetRef: targetRefs.get(getProjectionId(projection)),
				isSelf: getProjectionId(projection) === this._characterId,
			}))
			.filter(target => target.characterId && target.targetRef && target.name)
			.sort((a, b) => a.name.localeCompare(b.name) || a.characterId.localeCompare(b.characterId));
	}

	async _pSubmitDraft (draft) {
		if (draft.isMulti) return this._pSubmitMultiDraft(draft);
		if (draft.isFeature && !this._hasCapability("feature_use")) {
			this._showError("Campaign feature targeting is unavailable. Lay on Hands points have not been spent.");
			return false;
		}
		if (this._isSuspended || draft.isSubmitting || draft.isAwaitingAuthoritativeReconciliation) return false;
		const token = {generation: this._generation, characterId: draft.sourceCharacterId};
		draft.isSubmitting = true;
		draft.error = null;
		draft.errorCode = null;
		this._loadError = null;
		this._render();
		try {
			const response = await this._api.pCreatePeerAction(draft.request);
			if (!this._isCurrent(token)) return false;
			const action = this._normalizeOutgoing(response?.operation || response, {
				fallback: {
					actionId: response?.operation?.operationId,
					status: response?.operation?.status || "proposed",
					expiresAt: response?.operation?.expiresAt,
					presentation: {
						effectLabel: draft.isFeature ? draft.spell.name : `${draft.spell.name} (level ${draft.slotLevel})`,
						targetName: draft.target.name,
						outcomeLabel: "Healing is rolled once and applied after approval.",
					},
					sourceCostState: "pending",
					canCancel: true,
				},
			});
			if (!action) throw Object.assign(new Error("Invalid proposal response."), {code: "RESPONSE_INVALID"});
			this._outgoing.set(action.actionId, action);
			this._collectionRevision++;
			this._drafts.delete(draft.draftKey);
			this._render();
			return true;
		} catch (error) {
			if (!this._isCurrent(token)) {
				if (this._isSuspended && this._characterId === token.characterId && this._drafts.get(draft.draftKey) === draft) {
					draft.isSubmitting = false;
					draft.error = _getSafeError(error);
					draft.errorCode = error?.code;
				}
				return false;
			}
			if (_ACCESS_LOSS_CODES.has(error?.code)) {
				this.deactivate();
				return false;
			}
			if (_isDefinitiveProposalRejection(error)) {
				draft.isAwaitingAuthoritativeReconciliation = true;
				draft.isSubmitting = false;
				draft.error = _getSafeError(error);
				draft.errorCode = error.code;
				this._render();
				await this._pRecoverDefinitiveProposalRejections();
				return false;
			}
			draft.isSubmitting = false;
			draft.error = _getSafeError(error);
			draft.errorCode = typeof error?.code === "string" ? error.code.slice(0, 80) : "REQUEST_FAILED";
			this._render();
			return false;
		}
	}

	_normalizeOutgoing (action, {fallback = null} = {}) {
		const value = {...fallback, ...action};
		const actionId = value.actionId || value.operationId;
		if (typeof actionId !== "string" || !actionId || !_STATUSES.has(value.status)) return null;
		const presentation = value.presentation || {};
		return {
			actionId,
			status: value.status,
			expiresAt: value.expiresAt || null,
			presentation: {
				effectLabel: String(presentation.effectLabel || value.effectDisplaySnapshot?.label || "Campaign effect").slice(0, 120),
				targetName: String(presentation.targetName || value.targetDisplaySnapshot?.name || "Campaign character").slice(0, 120),
				outcomeLabel: String(presentation.outcomeLabel || value.effectDisplaySnapshot?.outcomeLabel || "Awaiting approval").slice(0, 160),
				tableRules: typeof presentation.tableRules === "string" ? presentation.tableRules.slice(0, 500) : null,
			},
			sourceCostState: value.sourceCostState || (value.status === "applied" ? "consumed" : value.status === "proposed" ? "pending" : "not_consumed"),
			canCancel: value.capabilities?.canCancel === true || value.canCancel === true,
			isSubmitting: false,
			error: null,
			cancelCommandId: null,
		};
	}

	_hasCapability (resourceKind = "spell_slot") {
		const capability = this._fnGetCapability?.();
		return capability?.enabled === true
			&& capability.contractVersion === _CAPABILITY.contractVersion
			&& capability.protocolVersion === _CAPABILITY.protocolVersion
			&& capability.operationVersion === _CAPABILITY.operationVersion
			&& capability.templateRegistryVersion === _CAPABILITY.templateRegistryVersion
			&& Array.isArray(capability.resourceKinds)
			&& capability.resourceKinds.includes(resourceKind);
	}

	_hasOwnerAuthority () {
		return this._fnIsOwner?.() === true;
	}

	_hasMultiCapability () {
		return hasMultiTargetOperationsCapability(this._fnGetMultiTargetCapability());
	}

	_hasAnyCapability () {
		return this._hasCapability() || this._hasCapability("feature_use") || this._hasMultiCapability();
	}

	/** The DM switch is public context: it only explains a disabled capability and never enables one. */
	_isDmPolicyOff () {
		return isPublicRulesVersionPeerTargetingDisabled(this._fnGetRulesVersion?.());
	}

	// While the DM switch is Off, existing requests stay readable and cancellable so their outcome is visible.
	_hasReadableRequests () {
		return this._hasAnyCapability() || this._isDmPolicyOff();
	}

	async _pMaybeProposeMultiTarget ({descriptor, spell, selectedSlot}) {
		if (!this._characterId || this._membershipRole !== "player" || !this._hasOwnerAuthority()) return {handled: false};
		if (this._isSuspended || this._isAuthorityRevalidating || this._hasDraftAwaitingAuthoritativeReconciliation()) {
			this._showError("Reconnect and verify campaign requests before sending another request. No source cost has been spent.");
			return {handled: true, proposed: false};
		}
		if (this._showUncastableSpellSource(spell)) return {handled: true, proposed: false};
		const token = {generation: this._generation, characterId: this._characterId, isMulti: true};
		try {
			const targets = await this._pLoadTargets();
			if (!this._isCurrent(token)) return {handled: true, proposed: false};
			const maxTargets = Math.min(descriptor.maxTargets || 8, 8);
			const projectionGeneration = this._projectionGeneration;
			const picked = await this._pPickWithRevalidation(this._fnPickTargets, {spell, slotLevel: selectedSlot?.level, targets, maxTargets, tableRules: descriptor.tableRules});
			if (!this._isCurrent(token) || !picked || picked.kind === "cancel") return {handled: true, proposed: false};
			if (picked.kind !== "local" && this._isTargetChoiceStale(projectionGeneration)) return {handled: true, proposed: false};
			if (picked.kind === "local") return {handled: false};
			const refs = picked.targetRefs;
			const selected = Array.isArray(refs) ? refs.map(ref => targets.find(target => target.targetRef === ref)) : [];
			if (!selected.length || selected.length > maxTargets || selected.some(target => !target) || new Set(selected.map(target => target.characterId)).size !== selected.length) {
				this._showError(`Choose between one and ${maxTargets} different campaign characters.`);
				return {handled: true, proposed: false};
			}
			if (!descriptor?.sourceEntity?.uid || !descriptor.sourceEntity.version || !descriptor.effectTemplateId || !descriptor.choice || typeof descriptor.choice !== "object" || Array.isArray(descriptor.choice)) {
				this._showError("This effect has no reviewed campaign descriptor. No source cost has been spent.");
				return {handled: true, proposed: false};
			}
			const freeze = value => {
				if (value && typeof value === "object") {
					for (const child of Object.values(value)) freeze(child);
					Object.freeze(value);
				}
				return value;
			};
			const draftKey = `multi:${token.characterId}:${JSON.stringify([descriptor, refs])}`;
			let draft = this._drafts.get(draftKey);
			if (!draft) {
				const commandId = this._fnCreateId();
				draft = {
					isMulti: true,
					commandId,
					draftKey,
					sourceCharacterId: token.characterId,
					target: {name: `${selected.length} selected characters`},
					spell,
					request: freeze({
						campaignId: this._campaignId,
						contractVersion: 1,
						sourceCharacterId: token.characterId,
						sourceEntity: structuredClone(descriptor.sourceEntity),
						effectTemplateId: descriptor.effectTemplateId,
						choice: structuredClone(descriptor.choice),
						targetRefs: [...refs],
						rulesVersionId: this._fnGetRulesVersionId(),
						idempotencyKey: commandId,
					}),
				};
				this._drafts.set(draftKey, draft);
			}
			return {handled: true, proposed: await this._pSubmitDraft(draft), isMulti: true};
		} catch (error) {
			if (this._isCurrent(token)) {
				if (_ACCESS_LOSS_CODES.has(error?.code)) this.deactivate();
				else this._showError(_getSafeError(error));
			}
			return {handled: true, proposed: false};
		}
	}

	async _pSubmitMultiDraft (draft) {
		const token = {generation: this._generation, characterId: draft.sourceCharacterId, isMulti: true};
		if (!this._isCurrent(token) || this._isAuthorityRevalidating || draft.isSubmitting || draft.isAwaitingAuthoritativeReconciliation) return false;
		draft.isSubmitting = true;
		draft.error = null;
		this._loadError = null;
		this._render();
		try {
			const receipt = await this._api.pCreateMultiTargetOperation(draft.request);
			if (!this._isCurrent(token)) return false;
			const operationId = receipt?.operation?.operationId;
			if (typeof operationId !== "string" || !operationId) throw Object.assign(new Error("Invalid command receipt."), {code: "RESPONSE_INVALID"});
			// An exact retry acknowledges the original command, not current readiness.
			const detail = await this._api.pGetMultiTargetOperation({campaignId: this._campaignId, operationId});
			if (!this._isCurrent(token)) return false;
			const action = this._normalizeMultiOutgoing(detail?.operation);
			if (!action || detail.operation.sourceCharacterId !== token.characterId) throw Object.assign(new Error("Invalid operation detail."), {code: "RESPONSE_INVALID"});
			await this._pAdoptMultiResult(detail.operation, token);
			if (!this._isCurrent(token)) return false;
			this._outgoing.set(action.actionId, action);
			this._drafts.delete(draft.draftKey);
			this._collectionRevision++;
			this._render();
			// The heal only happens at finalization, so bring the caster to the card that performs it.
			this._focusAction(action.actionId);
			return true;
		} catch (error) {
			if (!this._isCurrent(token)) return false;
			draft.isSubmitting = false;
			draft.error = _getSafeError(error);
			draft.errorCode = error?.code;
			if (_ACCESS_LOSS_CODES.has(error?.code)) this.deactivate();
			else {
				this._render();
				if (_isDefinitiveProposalRejection(error) && !["RESPONSE_INVALID"].includes(error.code)) {
					draft.isAwaitingAuthoritativeReconciliation = true;
					await this._pRecoverDefinitiveProposalRejections();
				}
			}
			return false;
		}
	}

	_normalizeMultiOutgoing (operation) {
		if (!operation?.operationId || ![...MULTI_TARGET_OPERATION_LIVE_STATUSES, ...MULTI_TARGET_OPERATION_TERMINAL_STATUSES].includes(operation.status)) return null;
		const current = this._outgoing.get(operation.operationId);
		const command = this._multiSourceCommands.get(operation.operationId) ?? current?.command ?? null;
		const targets = (operation.targets || []).map(target => ({
			invitationId: target.invitationId,
			status: target.status,
			name: String(target.presentation?.targetName || "Campaign character unavailable").slice(0, 120),
		}));
		const approvedIds = new Set(targets.filter(target => ["approved", "approved_by_source"].includes(target.status)).map(target => target.invitationId));
		return {
			isMulti: true,
			actionId: operation.operationId,
			status: operation.status,
			presentation: {
				effectLabel: String(operation.presentation?.effectLabel || "Campaign effect").slice(0, 120),
				targetName: `${targets.length} candidate characters`,
				outcomeLabel: "Owners respond independently. Finalization applies your selected approved subset atomically.",
				tableRules: typeof operation.presentation?.tableRules === "string" ? operation.presentation.tableRules.slice(0, 500) : null,
			},
			targets,
			selectedInvitationIds: current?.selectedInvitationIds
				? this._getMultiSelectionAfterRefresh({current, approvedIds})
				: approvedIds,
			sourceCostState: operation.status === "applied" ? "consumed" : command && MULTI_TARGET_OPERATION_LIVE_STATUSES.includes(operation.status) ? "unconfirmed" : "not_consumed",
			canCancel: operation.capabilities?.canCancel === true,
			canFinalize: operation.capabilities?.canFinalize === true,
			isSubmitting: current?.isSubmitting === true,
			error: current?.error ?? null,
			command,
		};
	}

	/** Keeps the caster's choices; a candidate who approved since the last view joins the selection by default. */
	_getMultiSelectionAfterRefresh ({current, approvedIds}) {
		const previouslyApproved = new Set((current.targets || [])
			.filter(target => ["approved", "approved_by_source"].includes(target.status))
			.map(target => target.invitationId));
		return new Set([
			...[...current.selectedInvitationIds].filter(id => approvedIds.has(id)),
			...[...approvedIds].filter(id => !previouslyApproved.has(id)),
		]);
	}

	async _pAdoptMultiResult (operation, token) {
		if (!this._isCurrent(token)) return false;
		const delivery = getMultiTargetResultDelivery({operationId: operation.operationId, result: operation.sourceResult, characterId: token.characterId});
		if (!delivery) return false;
		return this._fnOnAuthoritativeApplied?.(delivery);
	}

	async pFinalize ({actionId, selectedInvitationIds}) {
		return this._pResolveMultiSource({actionId, kind: "finalize", selectedInvitationIds});
	}

	async _pResolveMultiSource ({actionId, kind, selectedInvitationIds}) {
		const action = this._outgoing.get(actionId);
		const token = {generation: this._generation, characterId: this._characterId, isMulti: true};
		// A duplicate click while the same command is in flight is the only silent refusal.
		if (!action?.isMulti || !this._isCurrent(token) || action.isSubmitting) return false;
		if (this._isAuthorityRevalidating) {
			action.error = "Campaign status was refreshing, so nothing was sent. Check the refreshed request, then try again.";
			this._render();
			void this.pRefresh();
			return false;
		}
		if (action.command && action.command.kind !== kind) {
			action.error = action.command.kind === "cancel"
				? "A cancel for this request is still unconfirmed, so nothing was applied. Retry the cancel or refresh requests first."
				: "An apply for this request is still unconfirmed, so nothing was cancelled. Retry the exact apply or refresh requests first.";
			this._render();
			this._focusAction(actionId);
			return false;
		}
		action.isSubmitting = true;
		action.error = null;
		this._render();
		try {
			if (!action.command) {
				const fresh = await this._api.pGetMultiTargetOperation({campaignId: this._campaignId, operationId: actionId});
				if (!this._isCurrent(token)) return false;
				const operation = fresh?.operation;
				const ids = selectedInvitationIds ?? [...action.selectedInvitationIds];
				if (operation?.sourceCharacterId !== token.characterId || (kind === "cancel" ? operation.capabilities?.canCancel !== true : operation.capabilities?.canFinalize !== true)) {
					throw Object.assign(new Error("This operation is no longer ready."), {code: "ACTION_NOT_FOUND"});
				}
				if (kind === "finalize" && (!ids.length || ids.length > 8 || new Set(ids).size !== ids.length || ids.some(id => !operation.targets.some(target => target.invitationId === id && ["approved", "approved_by_source"].includes(target.status))))) {
					throw Object.assign(new Error("Choose an approved subset."), {code: "FINALIZATION_SELECTION_INVALID"});
				}
				action.command = {
					kind,
					request: Object.freeze({
						campaignId: this._campaignId,
						operationId: actionId,
						idempotencyKey: this._fnCreateId(),
						...(kind === "finalize" ? {selectedInvitationIds: Object.freeze([...ids])} : {}),
					}),
				};
				this._multiSourceCommands.set(actionId, action.command);
			}
			action.sourceCostState = "unconfirmed";
			this._render();
			const receipt = await (kind === "cancel"
				? this._api.pCancelMultiTargetOperation(action.command.request)
				: this._api.pFinalizeMultiTargetOperation(action.command.request));
			if (!this._isCurrent(token)) return false;
			if (receipt?.operation?.operationId !== actionId) throw Object.assign(new Error("Invalid receipt."), {code: "RESPONSE_INVALID"});
			await this._pAdoptMultiResult(receipt.operation, token);
			if (!this._isCurrent(token)) return false;
			const fresh = await this._api.pGetMultiTargetOperation({campaignId: this._campaignId, operationId: actionId});
			if (!this._isCurrent(token)) return false;
			await this._pAdoptMultiResult(fresh.operation, token);
			if (!this._isCurrent(token)) return false;
			const normalized = this._normalizeMultiOutgoing(fresh.operation);
			if (!normalized) throw Object.assign(new Error("Invalid detail."), {code: "RESPONSE_INVALID"});
			normalized.isSubmitting = false;
			normalized.command = null;
			this._multiSourceCommands.delete(actionId);
			normalized.error = null;
			this._outgoing.set(actionId, normalized);
			this._collectionRevision++;
			this._render();
			this._focusAction(actionId);
			return true;
		} catch (error) {
			if (!this._isCurrent(token)) return false;
			if (_ACCESS_LOSS_CODES.has(error?.code)) this.deactivate();
			else {
				const current = this._outgoing.get(actionId);
				if (current) {
					current.isSubmitting = false;
					current.error = isTransferOutcomeUncertain(error) || error?.code === "RESPONSE_INVALID"
						? "The command response is unconfirmed; it may already have committed. Check refreshed status, or retry the exact original request."
						: _getSafeError(error);
					// Only a definitive rejection permits a new selection/key, after authoritative refresh.
					if (_isDefinitiveProposalRejection(error) && error?.code !== "RESPONSE_INVALID") {
						current.command = null;
						this._multiSourceCommands.delete(actionId);
					}
				}
				this._render();
				this._focusAction(actionId);
				void this.pRefresh();
			}
			return false;
		}
	}

	/** Reviewed Group 1 single-target spells (Heal, Lesser/Greater Restoration); Cure Wounds and Healing Word keep their own paths. */
	_resolveReviewedSingleTargetPeerSpell (options) {
		const descriptor = resolveReviewedPeerSpell(options);
		return descriptor?.maxTargets === 1 ? descriptor : null;
	}

	_isSupportedSpellShape ({spell, selectedSlot, hasMetamagic = false, hasVariantComponent = false} = {}) {
		const reviewed = resolveReviewedHealingWordSpell({spell, selectedSlot, hasMetamagic, hasVariantComponent});
		if (reviewed?.maxTargets === 1) return true;
		if (this._resolveReviewedSingleTargetPeerSpell({spell, selectedSlot, hasMetamagic, hasVariantComponent})) return true;
		return String(spell?.name || "").toLowerCase() === "cure wounds"
			&& _SOURCE_VERSIONS.has(spell?.source)
			&& Number.isInteger(selectedSlot?.level)
			&& selectedSlot.level >= Math.max(1, Number(spell?.level) || 1)
			&& selectedSlot.level <= 9
			&& !selectedSlot.isPact
			&& !selectedSlot.isNoSlotResource
			&& !selectedSlot.isWizardCapstone
			&& !hasMetamagic
			&& !hasVariantComponent;
	}

	_hasDraftAwaitingAuthoritativeReconciliation () {
		return [...this._drafts.values()].some(draft => draft.isAwaitingAuthoritativeReconciliation);
	}

	_pRecoverDefinitiveProposalRejections () {
		if (this._definitiveRecoveryPromise) return this._definitiveRecoveryPromise;
		if (!this._hasDraftAwaitingAuthoritativeReconciliation()) return Promise.resolve(true);
		const token = {generation: this._generation, characterId: this._characterId};
		const promise = (async () => {
			const isOutgoingReconciled = await this._pRefreshOutgoingActions();
			if (!this._isCurrent(token)) return false;
			if (!isOutgoingReconciled) {
				this._setDefinitiveRecoveryError();
				return false;
			}
			let isContextReconciled = false;
			try {
				isContextReconciled = await this._fnRefreshCampaignContext?.() === true;
			} catch {
				isContextReconciled = false;
			}
			if (!this._isCurrent({...token, generation: this._generation})) return false;
			if (!isContextReconciled) {
				this._setDefinitiveRecoveryError();
				return false;
			}
			const retiredError = this._retireDraftsAwaitingAuthoritativeReconciliation();
			if (retiredError) this._loadError = retiredError;
			this._render();
			return true;
		})();
		const recoveryPromise = promise.finally(() => {
			if (this._definitiveRecoveryPromise === recoveryPromise) this._definitiveRecoveryPromise = null;
		});
		this._definitiveRecoveryPromise = recoveryPromise;
		return recoveryPromise;
	}

	_setDefinitiveRecoveryError () {
		for (const draft of this._drafts.values()) {
			if (!draft.isAwaitingAuthoritativeReconciliation) continue;
			draft.isSubmitting = false;
			draft.error = "Campaign targeting could not verify the latest authoritative state. Reconnect before starting a new request.";
		}
		this._render();
	}

	/** Returns the last retired rejection message so the cause outlives its draft. */
	_retireDraftsAwaitingAuthoritativeReconciliation () {
		let retiredError = null;
		for (const [draftKey, draft] of this._drafts.entries()) {
			if (!draft.isAwaitingAuthoritativeReconciliation) continue;
			if (draft.error && draft.errorCode !== "POLICY_VERSION_STALE") retiredError = draft.error;
			this._drafts.delete(draftKey);
		}
		return retiredError;
	}

	_showUncastableSpellSource (spell) {
		if (typeof this._fnGetSpellcastingClasses !== "function") return false;
		if (isHubCastableSpellRecord({spell, classes: this._fnGetSpellcastingClasses()})) return false;
		this._showError(`${spell.name} is not prepared for one of this character's spellcasting classes, so the campaign cannot cast it. Prepare it on the Spells tab, then cast again. No spell slot has been spent.`);
		return true;
	}

	_getProposalRequest ({commandId, sourceCharacterId, spell, slotLevel, targetRef, descriptor = null}) {
		const reviewed = descriptor || resolveReviewedHealingWordSpell({spell, selectedSlot: {level: slotLevel}});
		const sourceEntity = reviewed?.sourceEntity || Object.freeze({
			type: "spell",
			uid: `cure wounds|${String(spell.source).toLowerCase()}`,
			version: _SOURCE_VERSIONS.get(spell.source),
		});
		const choice = Object.freeze(reviewed?.choice ? {...reviewed.choice} : {castLevel: slotLevel});
		return Object.freeze({
			campaignId: this._campaignId,
			contractVersion: 1,
			sourceCharacterId,
			sourceEntity,
			effectTemplateId: reviewed?.effectTemplateId || "spell.cure-wounds.heal",
			choice,
			targetRef,
			rulesVersionId: this._fnGetRulesVersionId?.(),
			idempotencyKey: commandId,
		});
	}

	_isCurrent ({generation, characterId, isMulti = false}) {
		return this._generation === generation && this._characterId === characterId
			&& !this._isSuspended && this._hasOwnerAuthority()
			&& this._fnGetCharacterId() === characterId && this._hasReadableRequests()
			&& (!isMulti || this._hasMultiCapability() || this._isDmPolicyOff())
			&& this._authorityVersion === this._fnGetAuthorityVersion();
	}

	_isRefreshCurrent (token) {
		return this._isCurrent(token) && this._refreshSequence === token.refreshSequence;
	}

	_showError (message) {
		this._loadError = message;
		this._render();
	}

	async _pPickTarget ({spell, slotLevel, targets, tableRules = null}) {
		return new Promise(resolve => {
			let isResolved = false;
			let closePicker = null;
			const cancelPicker = () => {
				doResolve({kind: "cancel"});
				closePicker?.(false);
			};
			const doResolve = value => {
				if (isResolved) return;
				isResolved = true;
				if (this._cancelTargetPicker === cancelPicker) this._cancelTargetPicker = null;
				resolve(value);
			};
			this._cancelTargetPicker = cancelPicker;
			CharacterSheetModal.pGetShow({
				title: `Target ${spell.name}`,
				isMinHeight0: true,
				isWidth100: true,
				cbClose: () => doResolve({kind: "cancel"}),
				cbCharacterScopeTeardown: () => doResolve({kind: "cancel"}),
			}).then(({eleModalInner, doClose}) => {
				closePicker = doClose;
				if (isResolved) { doClose(false); return; }
				const body = e_({tag: "div", clazz: "charsheet__peer-target-picker cs-adaptive-panel"});
				const help = e_({
					tag: "p",
					clazz: "charsheet__peer-target-help",
					text: tableRules || resolveReviewedHealingWordSpell({spell, selectedSlot: {level: slotLevel}})?.tableRules
						|| `Choose one campaign character for a level ${slotLevel} Cure Wounds request. The target must be within touch range at the table. Hidden hit points and applicability are checked privately when they approve.`,
				});
				const list = e_({tag: "ul", clazz: "charsheet__peer-target-list"});
				for (const target of targets) {
					const row = e_({tag: "button", clazz: "charsheet__peer-target-option"});
					row.type = "button";
					row.setAttribute("aria-label", `Request ${spell.name} for ${target.name}${target.isSelf ? ", your current character" : ""}`);
					row.append(
						e_({tag: "strong", text: target.name}),
						e_({tag: "span", text: target.isSelf ? "Your character · approval still required" : "Campaign character · owner approval required"}),
					);
					row.addEventListener("click", () => {
						doResolve({kind: "target", targetRef: target.targetRef});
						doClose(true);
					});
					const item = e_({tag: "li"});
					item.append(row);
					list.append(item);
				}
				if (!targets.length) {
					const empty = e_({tag: "p", clazz: "charsheet__peer-target-empty", text: "No privacy-visible campaign characters are currently eligible targets."});
					empty.setAttribute("role", "status");
					list.append(empty);
				}
				const controls = e_({tag: "div", clazz: "charsheet__peer-target-controls"});
				const local = e_({tag: "button", clazz: "ve-btn ve-btn-default", text: "Resolve locally"});
				local.type = "button";
				local.addEventListener("click", () => {
					doResolve({kind: "local"});
					doClose(true);
				});
				const cancel = e_({tag: "button", clazz: "ve-btn ve-btn-default", text: "Cancel"});
				cancel.type = "button";
				cancel.addEventListener("click", () => {
					doResolve({kind: "cancel"});
					doClose(false);
				});
				controls.append(local, cancel);
				body.append(help, list, controls);
				eleModalInner.append(body);
				list.querySelector("button")?.focus();
			});
		});
	}

	async _pPickCondition ({spell, descriptor}) {
		return new Promise(resolve => {
			let isResolved = false;
			let closePicker = null;
			const cancelPicker = () => {
				doResolve({kind: "cancel"});
				closePicker?.(false);
			};
			const doResolve = value => {
				if (isResolved) return;
				isResolved = true;
				if (this._cancelTargetPicker === cancelPicker) this._cancelTargetPicker = null;
				resolve(value);
			};
			this._cancelTargetPicker = cancelPicker;
			CharacterSheetModal.pGetShow({
				title: `${spell.name} — Choose Effect`,
				isMinHeight0: true,
				isWidth100: true,
				cbClose: () => doResolve({kind: "cancel"}),
				cbCharacterScopeTeardown: () => doResolve({kind: "cancel"}),
			}).then(({eleModalInner, doClose}) => {
				closePicker = doClose;
				if (isResolved) { doClose(false); return; }
				const body = e_({tag: "div", clazz: "charsheet__peer-target-picker cs-adaptive-panel"});
				body.append(e_({tag: "p", clazz: "charsheet__peer-target-help", text: descriptor.tableRules}));
				const list = e_({tag: "ul", clazz: "charsheet__peer-target-list"});
				for (const condition of descriptor.conditionOptions) {
					const row = e_({tag: "button", clazz: "charsheet__peer-target-option"});
					row.type = "button";
					row.dataset.hubCondition = condition;
					row.setAttribute("aria-label", `End ${condition} with ${spell.name}`);
					row.append(
						e_({tag: "strong", text: `End ${condition}`}),
						e_({tag: "span", text: "Owner approval required · removed only if the target has it"}),
					);
					row.addEventListener("click", () => {
						doResolve({kind: "condition", condition});
						doClose(true);
					});
					const item = e_({tag: "li"});
					item.append(row);
					list.append(item);
				}
				body.append(list);
				if (descriptor.unsupportedOptions?.length) {
					body.append(e_({
						tag: "p",
						clazz: "charsheet__peer-target-unsupported",
						text: `Not supported through the campaign (resolve locally or on the target's sheet): ${descriptor.unsupportedOptions.join("; ")}.`,
					}));
				}
				const controls = e_({tag: "div", clazz: "charsheet__peer-target-controls"});
				const local = e_({tag: "button", clazz: "ve-btn ve-btn-default", text: "Resolve locally"});
				local.type = "button";
				local.addEventListener("click", () => {
					doResolve({kind: "local"});
					doClose(true);
				});
				const cancel = e_({tag: "button", clazz: "ve-btn ve-btn-default", text: "Cancel"});
				cancel.type = "button";
				cancel.addEventListener("click", () => {
					doResolve({kind: "cancel"});
					doClose(false);
				});
				controls.append(local, cancel);
				body.append(controls);
				eleModalInner.append(body);
				list.querySelector("button")?.focus();
			});
		});
	}

	async _pPickTargets ({spell, targets, maxTargets = 8, tableRules = null}) {
		return new Promise(resolve => {
			let resolved = false;
			let closePicker = null;
			const cancelPicker = () => {
				finish({kind: "cancel"});
				closePicker?.(false);
			};
			const finish = value => {
				if (resolved) return;
				resolved = true;
				if (this._cancelTargetPicker === cancelPicker) this._cancelTargetPicker = null;
				resolve(value);
			};
			this._cancelTargetPicker = cancelPicker;
			CharacterSheetModal.pGetShow({
				title: `Target ${spell.name}`,
				isMinHeight0: true,
				isWidth100: true,
				cbClose: () => finish({kind: "cancel"}),
				cbCharacterScopeTeardown: () => finish({kind: "cancel"}),
			}).then(({eleModalInner, doClose}) => {
				closePicker = doClose;
				if (resolved) { doClose(false); return; }
				const body = e_({tag: "div", clazz: "charsheet__peer-target-picker cs-adaptive-panel"});
				body.append(e_({tag: "p", text: `Choose 1–${maxTargets} different characters. No cost is reserved or spent while owners respond. Your own candidates are auto-approved; you may deselect them before finalizing.`}));
				if (tableRules) body.append(e_({tag: "p", text: tableRules}));
				const selected = new Set();
				const list = e_({tag: "ul", clazz: "charsheet__peer-target-list"});
				const send = e_({tag: "button", clazz: "ve-btn ve-btn-primary", text: "Send requests"});
				send.type = "button";
				send.disabled = true;
				for (const target of targets) {
					const checkbox = e_({tag: "input"});
					checkbox.type = "checkbox";
					checkbox.dataset.hubTargetRef = target.targetRef;
					checkbox.addEventListener("change", () => {
						if (checkbox.checked && selected.size >= maxTargets) checkbox.checked = false;
						if (checkbox.checked) selected.add(target.targetRef);
						else selected.delete(target.targetRef);
						send.disabled = selected.size < 1;
					});
					const label = e_({tag: "label", clazz: "charsheet__peer-target-option"});
					label.append(checkbox, e_({tag: "span", text: `${target.name}${target.isSelf ? " · Current character" : ""}`}));
					const row = e_({tag: "li"});
					row.append(label);
					list.append(row);
				}
				send.addEventListener("click", () => {
					finish({kind: "targets", targetRefs: [...selected]});
					doClose(true);
				});
				const cancel = e_({tag: "button", clazz: "ve-btn ve-btn-default", text: "Cancel"});
				cancel.type = "button";
				cancel.addEventListener("click", () => { finish({kind: "cancel"}); doClose(false); });
				const controls = e_({tag: "div", clazz: "charsheet__peer-target-controls"});
				if (tableRules) {
					const local = e_({tag: "button", clazz: "ve-btn ve-btn-default", text: "Resolve locally"});
					local.type = "button";
					local.addEventListener("click", () => { finish({kind: "local"}); doClose(true); });
					controls.append(local);
				}
				controls.append(send, cancel);
				body.append(list, controls);
				eleModalInner.append(body);
				list.querySelector("input")?.focus();
			});
		});
	}

	_focusAction (actionId, invitationId = null) {
		const action = [...(this._root?.querySelectorAll?.("[data-hub-action-id]") || [])]
			.find(element => element.dataset.hubActionId === actionId && typeof element.focus === "function");
		const checkbox = invitationId && [...(action?.querySelectorAll?.("[data-hub-invitation-id]") || [])]
			.find(element => element.dataset.hubInvitationId === invitationId);
		(checkbox || action)?.focus();
	}

	_render () {
		if (!this._root) return;
		this._root.setAttribute("aria-busy", this._isLoading ? "true" : "false");
		// A background refresh that returns the same requests must not rebuild the list: the rebuild
		// dropped focus and re-announced the polite live region on every refresh.
		const fingerprint = this._getRenderFingerprint();
		if (fingerprint != null && fingerprint === this._lastRenderFingerprint) {
			// Only re-enable in place; disabling a focused control would drop focus.
			if (!this._isLoading) for (const button of this._refreshButtons) button.disabled = false;
			return;
		}
		this._lastRenderFingerprint = fingerprint;
		const focusedKey = document.activeElement?.dataset?.hubPeerFocusKey || null;
		this._refreshButtons = [];
		this._root.innerHTML = "";
		this._root.setAttribute("aria-live", "polite");
		if (this._isSuspended || this._isAuthorityRevalidating) {
			this._root.append(e_({tag: "p", text: "Campaign targeting is reconnecting. Requests keep their original identities; wait for authorized context before continuing."}));
			if (!this._isSuspended) {
				const refresh = e_({tag: "button", clazz: "ve-btn ve-btn-sm ve-btn-default", text: "Refresh requests"});
				refresh.type = "button";
				refresh.disabled = this._isLoading;
				refresh.dataset.hubPeerFocusKey = "refresh";
				refresh.addEventListener("click", () => void this.pRefresh());
				this._refreshButtons.push(refresh);
				this._root.append(refresh);
				for (const message of [this._refreshError, this._loadError]) {
					if (message) this._root.append(e_({tag: "p", text: message, attrs: {role: "alert"}}));
				}
			}
			this._root.hidden = false;
			this._restoreRenderFocus(focusedKey);
			return;
		}

		const isDmPolicyOff = !!this._characterId && this._isDmPolicyOff();
		if (isDmPolicyOff) this._root.append(e_({tag: "p", clazz: "charsheet__peer-action-policy", text: DM_POLICY_OFF_MESSAGE}));
		for (const message of [this._refreshError, this._loadError]) {
			if (!message) continue;
			const error = e_({tag: "div", clazz: "charsheet__peer-action-error", text: message});
			error.setAttribute("role", "alert");
			this._root.append(error);
		}
		const drafts = [...this._drafts.values()].filter(draft => draft.isSubmitting || draft.error);
		const actions = [...this._outgoing.values()];
		if (drafts.length || actions.length) {
			this._root.append(e_({tag: "h2", clazz: "charsheet__peer-actions-title", text: "Your campaign requests"}));
			const refresh = e_({tag: "button", clazz: "ve-btn ve-btn-sm ve-btn-default", text: "Refresh requests"});
			refresh.type = "button";
			refresh.disabled = this._isLoading;
			refresh.dataset.hubPeerFocusKey = "refresh";
			refresh.addEventListener("click", () => void this.pRefresh());
			this._refreshButtons.push(refresh);
			this._root.append(refresh);
		}
		for (const draft of drafts) this._root.append(this._getDraftCard(draft));
		for (const action of actions) this._root.append(this._getActionCard(action));
		this._root.hidden = !isDmPolicyOff && !this._refreshError && !this._loadError && !drafts.length && !actions.length;
		this._restoreRenderFocus(focusedKey);
	}

	// A genuine change rebuilds the list; return focus to the same control so a player's keyboard position survives.
	_restoreRenderFocus (focusedKey) {
		if (!focusedKey || !this._root) return;
		const target = this._root.querySelector?.(`[data-hub-peer-focus-key="${CSS.escape(focusedKey)}"]:not(:disabled)`)
			|| this._root.querySelector?.("button:not(:disabled)");
		target?.focus?.({preventScroll: true});
	}

	_getRenderFingerprint () {
		try {
			return getStableJsonFingerprint({
				isSuspended: this._isSuspended,
				isAuthorityRevalidating: this._isAuthorityRevalidating,
				isDmPolicyOff: !!this._characterId && this._isDmPolicyOff(),
				loadError: this._loadError,
				refreshError: this._refreshError,
				drafts: [...this._drafts.values()].filter(draft => draft.isSubmitting || draft.error),
				outgoing: [...this._outgoing.values()],
			});
		} catch {
			return null;
		}
	}

	_getDraftCard (draft) {
		const card = e_({tag: "article", clazz: "charsheet__peer-action"});
		let statusText = draft.error;
		const cost = draft.isFeature ? "Lay on Hands points" : "spell slot";
		if (draft.isSubmitting) statusText = `Sending request… No ${cost} ${draft.isFeature ? "have" : "has"} been spent.`;
		if (draft.isAwaitingAuthoritativeReconciliation) statusText = draft.error;
		if (this._isSuspended) statusText = `Reconnecting… This request keeps its original identity. No ${cost} ${draft.isFeature ? "have" : "has"} been spent.`;
		card.append(
			e_({tag: "strong", text: `${draft.spell.name} → ${draft.target.name}`}),
			e_({tag: "span", text: statusText}),
		);
		const reviewed = resolveReviewedHealingWordSpell({spell: draft.spell, selectedSlot: {level: draft.slotLevel}});
		if (draft.tableRules || reviewed?.tableRules) card.append(e_({tag: "span", text: draft.tableRules || reviewed.tableRules}));
		if (draft.error && !draft.isAwaitingAuthoritativeReconciliation) {
			const retry = e_({tag: "button", clazz: "ve-btn ve-btn-sm ve-btn-primary", text: "Retry"});
			retry.type = "button";
			retry.disabled = this._isSuspended;
			retry.addEventListener("click", () => void this._pSubmitDraft(draft));
			card.append(retry);
		}
		return card;
	}

	_getMultiActionPrompt (action) {
		if (!MULTI_TARGET_OPERATION_LIVE_STATUSES.includes(action.status) || action.command) return null;
		const pendingCount = action.targets.filter(target => target.status === "pending").length;
		if (!action.canFinalize) {
			return action.status === "collecting_responses"
				? {title: `Waiting for an owner to approve ${action.presentation.effectLabel}`, hints: ["You can apply it as soon as any recipient approves."]}
				: null;
		}
		const hints = ["Nothing has been applied or spent yet. The cost is spent once, only when you apply."];
		if (pendingCount) {
			hints.push(`${pendingCount} owner${pendingCount === 1 ? " has" : "s have"} not answered. Applying now skips ${pendingCount === 1 ? "that character" : "those characters"}; wait if you want to include them.`);
		}
		return {title: `Choose recipients, then apply ${action.presentation.effectLabel}`, hints};
	}

	_getActionCard (action) {
		const prompt = action.isMulti ? this._getMultiActionPrompt(action) : null;
		const isActionable = !!prompt && action.canFinalize;
		const card = e_({tag: "article", clazz: `charsheet__peer-action${isActionable ? " charsheet__peer-action--actionable" : ""}`});
		card.classList.add(`charsheet__peer-action--${action.status}`);
		card.tabIndex = -1;
		card.dataset.hubActionId = action.actionId;
		const copy = e_({tag: "div", clazz: "charsheet__peer-action-copy"});
		copy.append(
			e_({tag: "strong", text: `${action.presentation.effectLabel} → ${action.presentation.targetName}`}),
			e_({tag: "span", text: action.presentation.outcomeLabel}),
			e_({tag: "span", clazz: "charsheet__peer-action-state", text: `${action.status.replaceAll("_", " ")} · source cost ${action.sourceCostState.replaceAll("_", " ")}`}),
		);
		if (action.presentation.tableRules) copy.append(e_({tag: "span", text: action.presentation.tableRules}));
		if (prompt) {
			copy.prepend(e_({tag: "strong", clazz: "charsheet__peer-action-prompt", text: prompt.title}));
			for (const hint of prompt.hints) copy.append(e_({tag: "span", text: hint}));
		}
		card.append(copy);
		if (action.isMulti) {
			for (const target of action.targets) {
				const row = e_({tag: "label", clazz: "charsheet__peer-target-option"});
				const approved = ["approved", "approved_by_source"].includes(target.status);
				if (action.canFinalize && approved) {
					const checkbox = e_({tag: "input"});
					checkbox.type = "checkbox";
					checkbox.dataset.hubInvitationId = target.invitationId;
					checkbox.dataset.hubPeerFocusKey = `invitation:${action.actionId}:${target.invitationId}`;
					checkbox.checked = action.selectedInvitationIds.has(target.invitationId);
					checkbox.disabled = this._isSuspended || action.isSubmitting || !!action.command;
					checkbox.addEventListener("change", () => {
						// An unchanged refresh replaces the action object but skips the rebuild, so resolve the live one.
						const current = this._outgoing.get(action.actionId);
						if (!current?.selectedInvitationIds) return;
						if (checkbox.checked) current.selectedInvitationIds.add(target.invitationId);
						else current.selectedInvitationIds.delete(target.invitationId);
						this._render();
						this._focusAction(action.actionId, target.invitationId);
					});
					row.append(checkbox);
				}
				row.append(e_({tag: "span", text: `${target.name} · ${target.status.replaceAll("_", " ")}`}));
				card.append(row);
			}
			if (action.canFinalize || action.command?.kind === "finalize") {
				const selectedCount = action.targets.filter(target => action.selectedInvitationIds.has(target.invitationId) && ["approved", "approved_by_source"].includes(target.status)).length;
				const finalize = e_({
					tag: "button",
					clazz: "ve-btn ve-btn-primary",
					text: action.command ? "Retry exact finalization" : `Apply ${action.presentation.effectLabel} to ${selectedCount} selected`,
				});
				finalize.type = "button";
				finalize.dataset.hubPeerFocusKey = `finalize:${action.actionId}`;
				finalize.disabled = this._isSuspended || action.isSubmitting || (!action.command && !action.targets.some(target => action.selectedInvitationIds.has(target.invitationId) && ["approved", "approved_by_source"].includes(target.status)));
				finalize.addEventListener("click", () => void this.pFinalize({actionId: action.actionId}));
				card.append(finalize);
			}
		}
		if ((action.canCancel && (action.status === "proposed" || action.isMulti)) || action.command?.kind === "cancel") {
			const cancel = e_({
				tag: "button",
				clazz: "ve-btn ve-btn-sm ve-btn-default",
				text: this._isSuspended ? "Reconnect to cancel" : action.isSubmitting ? "Cancelling…" : "Cancel request",
			});
			cancel.type = "button";
			cancel.disabled = this._isSuspended || action.isSubmitting || (action.command && action.command.kind !== "cancel");
			cancel.dataset.hubActionId = action.actionId;
			cancel.dataset.hubPeerFocusKey = `cancel:${action.actionId}`;
			cancel.setAttribute("aria-label", `Cancel ${action.presentation.effectLabel} request for ${action.presentation.targetName}`);
			cancel.addEventListener("click", () => void this.pCancel({actionId: action.actionId}));
			card.append(cancel);
		}
		if (action.error) {
			const error = e_({tag: "span", clazz: "charsheet__peer-action-error", text: action.error});
			error.setAttribute("role", "alert");
			card.append(error);
		}
		return card;
	}
}

globalThis.CharacterSheetPeerTargeting = CharacterSheetPeerTargeting;
