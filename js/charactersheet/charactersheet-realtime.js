import {HubRealtimeClient, isRealtimeEventCoveredByBaseline} from "../hub/hub-realtime-client.js";
import {getCharacterOperationRouting} from "../hub/hub-character-operation-events.js";
import {isOwnCharacterRoll} from "../hub/hub-roll-history.js";

const _LISTENER_TYPES = new Set([
	"connectionState",
	"campaignContextChanged",
	"cursor",
	"deliveryError",
	"inventoryTransfer",
	"membershipChanged",
	"projectionInvalidated",
	"recipientNotice",
	"resyncTick",
	"rollLogged",
	"rulesChanged",
	"semanticOperation",
	"targetingInvalidated",
	"targetingRefresh",
	"targetingRevalidate",
]);

const _CHARACTER_TEARDOWN_EVENT_TYPES = new Set([
	"character.archived",
	"character.moved_out",
]);
const _CAMPAIGN_MEMBERSHIP_ROLES = new Set(["dm", "co_dm", "player", "spectator"]);
const _DM_MEMBERSHIP_ROLES = new Set(["dm", "co_dm"]);

export const CHARACTER_REALTIME_ACCESS_END_CAUSES = Object.freeze({
	CHARACTER: "character",
	CAMPAIGN: "campaign",
	SURFACE_ROLE: "surface_role",
});

const _INVENTORY_TRANSFER_EVENT_TYPES = new Set([
	"transfer.cancelled",
	"transfer.committed",
	"transfer.expired",
	"transfer.rejected",
	"transfer.reserved",
]);
const _INVENTORY_CHARACTER_MUTATION_EVENT_TYPES = new Set([
	"item.granted",
]);
const _PARTY_INVENTORY_INVALIDATION_EVENT_TYPE = "party_inventory.invalidated";
const _ACCESS_END_CAUSE_PRIORITY = Object.freeze({
	[CHARACTER_REALTIME_ACCESS_END_CAUSES.CHARACTER]: 1,
	[CHARACTER_REALTIME_ACCESS_END_CAUSES.SURFACE_ROLE]: 2,
	[CHARACTER_REALTIME_ACCESS_END_CAUSES.CAMPAIGN]: 3,
});

export class CharacterSheetRealtimeCoordinator {
	constructor ({
		campaignId,
		isAuthenticated,
		repository,
		fnCreateRealtimeClient = options => new HubRealtimeClient(options),
		fnOnListenerError = null,
	}) {
		this._campaignId = campaignId;
		this._isAuthenticated = isAuthenticated === true;
		this._repository = repository;
		this._fnCreateRealtimeClient = fnCreateRealtimeClient;
		this._fnOnListenerError = fnOnListenerError;
		this._listeners = new Map();
		this._generation = 0;
		this._authorityGeneration = 0;
		this._active = null;
		this._isAccessLost = false;
	}

	on (type, listener) {
		if (!_LISTENER_TYPES.has(type)) throw new TypeError(`Unsupported Character Sheet realtime listener type "${type}".`);
		if (typeof listener !== "function") throw new TypeError(`Realtime listener must be a function.`);
		const listeners = this._listeners.get(type) || new Set();
		listeners.add(listener);
		this._listeners.set(type, listeners);
		return () => listeners.delete(listener);
	}

	getAuthorityGeneration () {
		return this._authorityGeneration;
	}

	_emit (type, value, {isThrowOnError = false} = {}) {
		let firstError = null;
		for (const listener of this._listeners.get(type) || []) {
			try {
				listener(value);
			} catch (error) {
				firstError ||= error;
				this._fnOnListenerError?.(error, type);
			}
		}
		if (isThrowOnError && firstError) throw firstError;
	}

	_isCurrent (active) {
		return this._active === active && active.generation === this._generation;
	}

	_isEligible ({characterId}) {
		return this._isAuthenticated
			&& !this._isAccessLost
			&& typeof this._campaignId === "string"
			&& !!this._campaignId
			&& typeof characterId === "string"
			&& !!characterId
			&& typeof this._repository?.pEnqueueRealtimeDelivery === "function";
	}

	attach ({characterId, membershipRole = null}) {
		this.detach();
		if (!this._isEligible({characterId})) return false;

		const generation = ++this._generation;
		const client = this._fnCreateRealtimeClient({campaignId: this._campaignId});
		const active = {
			characterId,
			client,
			cursorKey: null,
			generation,
			viewerAccountId: null,
			isDetachQueued: false,
			isSuspended: false,
			inventoryEventKeys: new Set(),
			authorityBaselineSequence: null,
			isAuthorityBaselineValid: false,
			membershipRole: _CAMPAIGN_MEMBERSHIP_ROLES.has(membershipRole) ? membershipRole : null,
			operationKeys: new Set(),
			recipientNoticeKeys: new Set(),
			cursorMetadata: null,
			detachRequest: null,
			projectionCursorKey: null,
			unsubscribers: [],
		};
		this._active = active;

		active.unsubscribers.push(
			client.on("event", event => this._handleEvent(active, event)),
			client.on("cursor", baseline => this._handleCursor(active, baseline)),
			client.on("state", state => this._handleConnectionState(active, state)),
			client.on("resynced", tick => this._handleResynced(active, tick)),
		);
		this._connect(active);
		return true;
	}

	_connect (active) {
		void active.client.pConnect().catch(() => {
			if (!this._isCurrent(active) || active.isSuspended) return;
			this._emit("connectionState", {state: "unavailable"});
		});
	}

	detach () {
		const active = this._active;
		this._active = null;
		this._generation++;
		if (!active) return;
		for (const unsubscribe of active.unsubscribers) unsubscribe();
		active.client.close();
	}

	suspend () {
		const active = this._active;
		if (!active || active.isSuspended) return false;
		active.isSuspended = true;
		active.client.suspend();
		return true;
	}

	resume () {
		const active = this._active;
		if (!active?.isSuspended || !this._isEligible({characterId: active.characterId})) return false;
		active.isSuspended = false;
		this._connect(active);
		return true;
	}

	_handleConnectionState (active, state) {
		if (!this._isCurrent(active)) return;
		const safeState = {
			state: state.state,
			...(state.attempt == null ? {} : {attempt: state.attempt}),
			...(state.delay == null ? {} : {delay: state.delay}),
			...(state.isReconnect == null ? {} : {isReconnect: state.isReconnect}),
			...(state.code == null ? {} : {code: state.code}),
			...(state.reason == null ? {} : {reason: state.reason}),
		};
		if (state.state === "access_lost") {
			this._isAccessLost = true;
			this.detach();
		}
		this._emit("connectionState", safeState);
	}

	// Every completed resync (including no-change ticks) is a retry clock only; it never implies new data.
	_handleResynced (active, tick) {
		if (!this._isCurrent(active)) return;
		this._emit("resyncTick", {
			isBaseline: tick?.isBaseline === true,
			isCursorChanged: tick?.isCursorChanged === true,
		});
	}

	_handleCursor (active, baseline) {
		if (!this._isCurrent(active)) return;
		const baselineCampaignId = baseline?.cursor?.campaignId;
		const baselineSequence = baseline?.cursor?.lastSequence;
		const membershipRole = baseline?.membership?.role ?? active.membershipRole;
		const viewerAccountId = baseline?.membership?.accountId ?? active.viewerAccountId;
		const isCharacterReadOnly = this._repository.isCharacterReadOnly?.({characterId: active.characterId}) === true;
		const isCursorMalformed = (
			baselineCampaignId !== this._campaignId
			|| !Number.isSafeInteger(baselineSequence)
			|| baselineSequence < 0
			|| (baseline?.membership?.role != null && !_CAMPAIGN_MEMBERSHIP_ROLES.has(baseline.membership.role))
			|| (isCharacterReadOnly && (
				typeof viewerAccountId !== "string"
				|| !viewerAccountId
				|| !_CAMPAIGN_MEMBERSHIP_ROLES.has(membershipRole)
			))
		);
		if (isCursorMalformed) {
			active.isAuthorityBaselineValid = false;
			this._emit("deliveryError", {
				characterId: active.characterId,
				deliveryType: "cursor",
				sequence: 0,
			});
			this._handleConnectionState(active, {
				state: "unavailable",
				reason: "Realtime cursor baseline is invalid.",
			});
			return;
		}
		active.authorityBaselineSequence = Math.max(active.authorityBaselineSequence ?? 0, baselineSequence);
		active.isAuthorityBaselineValid = true;
		if (viewerAccountId) active.viewerAccountId = viewerAccountId;
		const isMembershipRoleChanged = membershipRole && membershipRole !== active.membershipRole;
		if (membershipRole) active.membershipRole = membershipRole;
		if (isCharacterReadOnly && !_DM_MEMBERSHIP_ROLES.has(membershipRole)) {
			this._queueDetach(active, {
				accessEndCause: CHARACTER_REALTIME_ACCESS_END_CAUSES.SURFACE_ROLE,
				reason: "Your campaign role no longer permits this character view.",
				sequence: baselineSequence,
			});
			return;
		}
		if (isMembershipRoleChanged) {
			this._enqueue(active, {
				type: "membershipChanged",
				value: {
					campaignId: this._campaignId,
					sequence: baselineSequence,
					source: "cursor",
					role: membershipRole,
				},
			});
		}
		if (
			baseline?.campaign
			&& Object.hasOwn(baseline.campaign, "activeRulesVersionId")
			&& Object.hasOwn(baseline.campaign, "activeBrewBundleVersionId")
		) {
			this._enqueue(active, {
				type: "campaignContextChanged",
				value: {
					type: "campaign.cursor",
					campaignId: this._campaignId,
					sequence: baselineSequence,
					rulesVersionId: baseline.campaign.activeRulesVersionId ?? null,
					brewBundleVersionId: baseline.campaign.activeBrewBundleVersionId ?? null,
				},
			});
		}
		const characterRef = baseline?.characterRefs?.find(ref => ref?.id === active.characterId);
		if (!characterRef) {
			this._queueDetach(active, {
				accessEndCause: CHARACTER_REALTIME_ACCESS_END_CAUSES.CHARACTER,
				reason: "Character is no longer available in this campaign.",
				sequence: baselineSequence,
			});
			return;
		}
		const hasOperationWatermark = characterRef.operationWatermark != null;
		const metadata = {
			campaignId: this._campaignId,
			characterId: active.characterId,
			lastSequence: baselineSequence,
			revision: characterRef.revision,
			projectionRevision: characterRef.projectionRevision,
			...(hasOperationWatermark ? {operationWatermark: characterRef.operationWatermark} : {}),
		};
		const operationWatermarkKey = hasOperationWatermark ? characterRef.operationWatermark : "absent";
		const previousMetadata = active.cursorMetadata;
		active.cursorMetadata = metadata;
		const previousOperationWatermarkKey = previousMetadata?.operationWatermark ?? "absent";
		const isCharacterDocumentChanged = previousMetadata != null
			&& metadata.revision !== previousMetadata.revision
			&& operationWatermarkKey === previousOperationWatermarkKey;
		const cursorKey = `${metadata.lastSequence}:${metadata.revision}:${metadata.projectionRevision}:${operationWatermarkKey}`;
		if (active.cursorKey !== cursorKey) {
			active.cursorKey = cursorKey;
			this._enqueue(active, {
				type: "cursor",
				value: metadata,
			});
		}
		const projectionCursorKey = `${metadata.revision}:${metadata.projectionRevision}:${operationWatermarkKey}`;
		if (active.projectionCursorKey !== projectionCursorKey) {
			active.projectionCursorKey = projectionCursorKey;
			this._enqueue(active, {
				type: "projectionInvalidated",
				value: {...metadata, source: "cursor", isCharacterDocumentChanged},
			});
		}
	}

	_handleEvent (active, event) {
		if (!this._isCurrent(active) || event?.campaignId !== this._campaignId) return;
		const isViewerRoleChange = event.type === "membership.role_changed"
			&& event.payload?.accountId === active.viewerAccountId;
		const isViewerRoleChangeCoveredByBaseline = isViewerRoleChange
			&& active.isAuthorityBaselineValid
			&& isRealtimeEventCoveredByBaseline({
				event,
				baselineSequence: active.authorityBaselineSequence,
			});
		if (isViewerRoleChangeCoveredByBaseline) return;
		// The server emits one campaign-scope, metadata-only invalidation for every character mutation (including
		// the viewer's own autosaves). It is a cue to refetch through authorized reads, not an authority change.
		const isCampaignProjectionInvalidation = event.type === "character.projection.invalidated"
			&& event.aggregateType === "campaign";
		// Only the page holding the one-editor lease writes this character, so an echo is "own" per device, not per
		// account: a same-account second device or a lease-less tab must still converge on the lease holder's writes.
		const isOwnEcho = isCampaignProjectionInvalidation
			&& !!active.viewerAccountId
			&& event.actorAccountId === active.viewerAccountId
			&& this._repository.isLocalCharacterWriter?.({characterId: active.characterId}) === true;
		if (isCampaignProjectionInvalidation && !isOwnEcho) {
			// The same payload-free event also carries a peer's sharing-policy change (ADR 0011), so fence target reads
			// synchronously and let targeting re-read what it shows; it conceals only if that view actually changed.
			// This is not a reconnect: authority and targeting stay installed.
			this._emit("targetingRevalidate", {campaignId: this._campaignId, sequence: event.sequence});
		}
		if (
			isViewerRoleChange
			|| ["campaign.archived", "rules.activated", "brew.activated", "brew.deactivated"].includes(event.type)
			|| (event.type === "character.projection.invalidated" && !isCampaignProjectionInvalidation)
			|| _CHARACTER_TEARDOWN_EVENT_TYPES.has(event.type)
		) {
			// Conceal consent/picker metadata immediately, even while the document queue is behind a save.
			this._emit("targetingInvalidated", {campaignId: this._campaignId, type: event.type, authorityGeneration: ++this._authorityGeneration});
		}
		const isViewerDemotedFromDm = isViewerRoleChange
			&& active.isAuthorityBaselineValid
			&& !_DM_MEMBERSHIP_ROLES.has(event.payload?.role)
			&& this._repository.isCharacterReadOnly?.({characterId: active.characterId});
		if (
			isViewerRoleChange
			&& active.isAuthorityBaselineValid
			&& _CAMPAIGN_MEMBERSHIP_ROLES.has(event.payload?.role)
		) active.membershipRole = event.payload.role;
		if (event.type === "campaign.archived" || isViewerDemotedFromDm) {
			this._queueDetach(active, {
				accessEndCause: event.type === "campaign.archived"
					? CHARACTER_REALTIME_ACCESS_END_CAUSES.CAMPAIGN
					: CHARACTER_REALTIME_ACCESS_END_CAUSES.SURFACE_ROLE,
				reason: event.type === "campaign.archived"
					? "Campaign is no longer active."
					: "Your campaign role no longer permits this character view.",
				sequence: event.sequence,
			});
			return;
		}
		if (event.type === "rules.activated" && event.aggregateType === "rules_version") {
			this._enqueue(active, {
				type: "rulesChanged",
				value: {
					campaignId: this._campaignId,
					rulesVersionId: event.aggregateId,
					sequence: event.sequence,
				},
			});
			return;
		}

		if (event.type === "brew.activated" || event.type === "brew.deactivated") {
			this._enqueue(active, {
				type: "campaignContextChanged",
				value: {
					eventId: event.id,
					campaignId: this._campaignId,
					sequence: event.sequence,
					type: event.type,
					aggregateId: event.aggregateId,
				},
			});
			return;
		}

		if (isViewerRoleChange) {
			this._enqueue(active, {
				type: "membershipChanged",
				value: {
					eventId: event.id,
					campaignId: this._campaignId,
					sequence: event.sequence,
					source: "event",
				},
			});
			return;
		}

		if (
			_CHARACTER_TEARDOWN_EVENT_TYPES.has(event.type)
			&& event.aggregateType === "character"
			&& event.aggregateId === active.characterId
		) {
			this._queueDetach(active, {
				accessEndCause: CHARACTER_REALTIME_ACCESS_END_CAUSES.CHARACTER,
				reason: "Character is no longer available in this campaign.",
				sequence: event.sequence,
			});
			return;
		}
		if (
			event.aggregateType === "character"
			&& event.aggregateId !== active.characterId
			&& (event.type === "character.projection.invalidated" || _CHARACTER_TEARDOWN_EVENT_TYPES.has(event.type))
		) {
			this._enqueue(active, {type: "targetingRefresh", value: {campaignId: this._campaignId}});
			return;
		}

		if (
			event.type === "character.projection.invalidated"
			&& (
				(event.aggregateType === "character" && event.aggregateId === active.characterId)
				|| (event.aggregateType === "campaign" && event.aggregateId === this._campaignId)
			)
		) {
			this._enqueue(active, {
				type: "projectionInvalidated",
				value: {
					source: "event",
					eventId: event.id,
					campaignId: this._campaignId,
					characterId: active.characterId,
					sequence: event.sequence,
					revision: event.aggregateRevision,
					projectionRevision: event.payload?.projectionRevision,
					...(isCampaignProjectionInvalidation
						? {
							scope: "campaign",
							isOwnEcho,
						}
						: {}),
				},
			});
			return;
		}

		if (
			event.type === "xp.granted"
			&& event.aggregateType === "character"
			&& event.aggregateId === active.characterId
		) {
			this._emitRecipientNotice(active, event);
			return;
		}

		if (
			_INVENTORY_TRANSFER_EVENT_TYPES.has(event.type)
			|| _INVENTORY_CHARACTER_MUTATION_EVENT_TYPES.has(event.type)
			|| event.type === _PARTY_INVENTORY_INVALIDATION_EVENT_TYPE
		) {
			const sourceKind = event.payload?.sourceKind;
			const targetKind = event.payload?.targetKind;
			const isPartyInvalidation = event.type === _PARTY_INVENTORY_INVALIDATION_EVENT_TYPE;
			const isDirectCharacterMutation = _INVENTORY_CHARACTER_MUTATION_EVENT_TYPES.has(event.type)
				&& event.aggregateType === "character";
			const isCurrentCharacterAffected = !isPartyInvalidation && (
				(isDirectCharacterMutation && event.aggregateId === active.characterId)
				|| (sourceKind === "character" && event.payload?.sourceId === active.characterId)
				|| (targetKind === "character" && event.payload?.targetId === active.characterId)
			);
			const isPartyInventoryAffected = isPartyInvalidation
				|| sourceKind === "party_inventory"
				|| targetKind === "party_inventory";
			if (isCurrentCharacterAffected || isPartyInventoryAffected) {
				if (isDirectCharacterMutation && isCurrentCharacterAffected) this._emitRecipientNotice(active, event);
				const eventKey = event.id || `${event.type}:${event.sequence}`;
				if (active.inventoryEventKeys.has(eventKey)) return;
				active.inventoryEventKeys.add(eventKey);
				if (active.inventoryEventKeys.size > 2_000) active.inventoryEventKeys.delete(active.inventoryEventKeys.values().next().value);
				this._enqueue(active, {
					type: "inventoryTransfer",
					value: {
						eventId: event.id,
						campaignId: this._campaignId,
						sequence: event.sequence,
						type: event.type,
						isCurrentCharacterAffected,
						isPartyInventoryAffected,
					},
				});
			}

			return;
		}

		if (isOwnCharacterRoll(event, {
			campaignId: this._campaignId,
			characterId: active.characterId,
			accountId: active.viewerAccountId,
		}) && !this._repository.isCharacterReadOnly?.({characterId: active.characterId})) {
			this._enqueue(active, {type: "rollLogged", value: event});
			return;
		}

		const routing = getCharacterOperationRouting(event, {
			isOwnerWriteContext: this._repository.isCharacterOwnerWriteContext?.({characterId: active.characterId}) === true,
		});
		if (!routing || (routing.characterId != null && routing.characterId !== active.characterId)) return;
		// Event ids fence transport redelivery within one attachment. Stable operation-leg dedupe belongs to the
		// repository, so a second envelope for the same leg can still advance durable history/cursor metadata.
		const operationKey = routing.operationLegKey
			? event.id || routing.operationLegKey
			: `${event.type}:${routing.operationId}`;
		if (active.operationKeys.has(operationKey)) return;
		active.operationKeys.add(operationKey);
		if (active.operationKeys.size > 2_000) active.operationKeys.delete(active.operationKeys.values().next().value);
		this._enqueue(active, {
			type: "semanticOperation",
			value: {
				eventId: event.id,
				campaignId: this._campaignId,
				sequence: event.sequence,
				type: event.type,
				aggregateType: event.aggregateType,
				aggregateId: event.aggregateId,
				aggregateRevision: event.aggregateRevision,
				characterId: routing.characterId,
				leg: routing.leg,
				operationId: routing.operationId,
				operationLegKey: routing.operationLegKey,
				legId: routing.legId,
				targetCharacterId: routing.targetCharacterId,
				status: routing.status,
				payload: routing.payload,
				...(routing.isOwnerOnlyFallback ? {isAuthoritativeResult: true} : {}),
			},
			fnIsAuthorized: routing.isOwnerOnlyFallback
				? () => this._repository.isCharacterOwnerWriteContext?.({characterId: active.characterId}) === true
				: null,
			fnOnSkipped: routing.isOwnerOnlyFallback
				? () => active.operationKeys.delete(operationKey)
				: null,
		});
	}

	_emitRecipientNotice (active, event) {
		const eventKey = event.id || `${event.type}:${event.sequence}`;
		if (active.recipientNoticeKeys.has(eventKey)) return false;
		const cleanText = (value, maxLength) => {
			if (typeof value !== "string") return "";
			return value
				.replace(/<[^>]*>/g, "")
				// eslint-disable-next-line no-control-regex
				.replace(/[\u0000-\u001f\u007f]/g, " ")
				.replace(/\s+/g, " ")
				.trim()
				.slice(0, maxLength);
		};
		let value = null;
		if (event.type === "xp.granted") {
			value = {
				eventId: event.id,
				campaignId: this._campaignId,
				sequence: event.sequence,
				kind: "xp_award",
				amount: Number.isFinite(Number(event.payload?.amount)) ? Number(event.payload.amount) : 0,
				totalXp: Number.isFinite(Number(event.payload?.xp)) ? Number(event.payload.xp) : null,
				reason: cleanText(event.payload?.reason, 160),
			};
		} else if (event.type === "item.granted") {
			value = {
				eventId: event.id,
				campaignId: this._campaignId,
				sequence: event.sequence,
				kind: "item_award",
				itemName: cleanText(event.payload?.entry?.item?.name || event.payload?.entry?.name, 80) || "Item",
				itemSource: cleanText(event.payload?.entry?.item?.source, 20),
				quantity: Number.isFinite(Number(event.payload?.entry?.quantity)) ? Number(event.payload.entry.quantity) : 1,
				reason: cleanText(event.payload?.note, 160),
			};
		}
		if (!value) return false;
		active.recipientNoticeKeys.add(eventKey);
		if (active.recipientNoticeKeys.size > 2_000) active.recipientNoticeKeys.delete(active.recipientNoticeKeys.values().next().value);
		this._enqueue(active, {type: "recipientNotice", value});
		return true;
	}

	_queueDetach (active, {accessEndCause, reason, sequence}) {
		if (!this._isCurrent(active)) return;
		const currentPriority = _ACCESS_END_CAUSE_PRIORITY[active.detachRequest?.accessEndCause] || 0;
		const nextPriority = _ACCESS_END_CAUSE_PRIORITY[accessEndCause] || 0;
		if (!active.detachRequest || nextPriority > currentPriority) {
			active.detachRequest = {accessEndCause, reason, sequence};
		}
		if (active.isDetachQueued) return;
		active.isDetachQueued = true;
		queueMicrotask(() => {
			if (!this._isCurrent(active)) return;
			void this._repository.pEnqueueRealtimeDelivery({
				characterId: active.characterId,
				fnDeliver: () => {
					if (!this._isCurrent(active)) return false;
					const request = active.detachRequest;
					this.detach();
					this._emit("connectionState", {
						state: "closed",
						reason: request.reason,
						isCharacterAccessEnded: true,
						accessEndCause: request.accessEndCause,
					});
					return true;
				},
			}).catch(() => {
				if (!this._isCurrent(active)) return;
				this.detach();
				this._emit("deliveryError", {
					characterId: active.characterId,
					deliveryType: "teardown",
					sequence: active.detachRequest?.sequence || sequence,
				});
			});
		});
	}

	_enqueue (active, {type, value, fnIsAuthorized = null, fnOnSkipped = null}) {
		if (type === "semanticOperation") value = {...value, authorityGeneration: this._authorityGeneration};
		void this._repository.pEnqueueRealtimeDelivery({
			characterId: active.characterId,
			fnDeliver: () => {
				if (!this._isCurrent(active)) {
					fnOnSkipped?.();
					return false;
				}
				if (fnIsAuthorized && fnIsAuthorized() !== true) {
					fnOnSkipped?.();
					return false;
				}
				this._emit(type, value, {isThrowOnError: true});
				return true;
			},
		}).catch(() => {
			fnOnSkipped?.();
			if (!this._isCurrent(active)) return;
			if (fnIsAuthorized && fnIsAuthorized() !== true) return;
			this._emit("deliveryError", {
				characterId: active.characterId,
				deliveryType: type,
				sequence: value.sequence ?? value.lastSequence ?? 0,
			});
		});
	}
}

globalThis.CharacterSheetRealtimeCoordinator = CharacterSheetRealtimeCoordinator;
