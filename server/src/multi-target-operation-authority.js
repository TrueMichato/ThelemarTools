import {HubStoreError} from "./hub-store-error.js";
import {getPendingEffectPresentation} from "../../js/hub/hub-effect-presentation.js";
import {computePeerProfile} from "./character-projection.js";
import {
	getMultiTargetOperationsCapability,
	MULTI_TARGET_OPERATION_LIVE_STATUSES,
	MULTI_TARGET_OPERATIONS_COLLECTION_TTL_SECONDS,
	MULTI_TARGET_OPERATIONS_CONTRACT_VERSION,
	MULTI_TARGET_OPERATIONS_MAX_TARGETS,
	MULTI_TARGET_OPERATIONS_PROTOCOL_VERSION,
	MULTI_TARGET_OPERATIONS_TEMPLATE_REGISTRY_VERSION,
	MULTI_TARGET_OPERATIONS_TTL_SECONDS,
	MULTI_TARGET_RESPONSE_TERMINAL_STATES,
	isMultiTargetOperationsProtocolVersion,
} from "../../js/hub/hub-multi-target-operations.js";

export const MULTI_TARGET_COLLECTION_TTL_MS = MULTI_TARGET_OPERATIONS_COLLECTION_TTL_SECONDS * 1_000;
export const MULTI_TARGET_OPERATION_TTL_MS = MULTI_TARGET_OPERATIONS_TTL_SECONDS * 1_000;
export const MULTI_TARGET_TERMINAL_RETENTION_DAYS = 90;
export const MULTI_TARGET_PAGE_LIMIT = 100;
export const MULTI_TARGET_INBOX_MODE_PENDING = "pending";
export const MULTI_TARGET_INBOX_MODE_RECOVERY = "recovery";

export function createMultiTargetOperationsGate (setting = false) {
	if (typeof setting === "function") return campaignId => setting(campaignId) === true;
	if (setting === true) return () => true;
	const allowed = new Set(
		setting instanceof Set
			? setting
			: Array.isArray(setting)
				? setting
				: [],
	);
	return campaignId => allowed.has("*") || allowed.has(campaignId);
}

export function getMultiTargetOperationsCampaignCapability ({isEnabled}) {
	return getMultiTargetOperationsCapability({enabled: isEnabled});
}

export function assertMultiTargetProtocol ({
	protocolVersion,
	contractVersion = MULTI_TARGET_OPERATIONS_CONTRACT_VERSION,
}) {
	if (
		!isMultiTargetOperationsProtocolVersion(protocolVersion)
		|| contractVersion !== MULTI_TARGET_OPERATIONS_CONTRACT_VERSION
	) {
		throw new HubStoreError("PROTOCOL_UPDATE_REQUIRED", `Hub protocol 6 is required.`, {status: 426});
	}
}

export function assertMultiTargetCandidateRefs (targetRefs) {
	if (
		!Array.isArray(targetRefs)
		|| targetRefs.length < 1
		|| targetRefs.length > MULTI_TARGET_OPERATIONS_MAX_TARGETS
		|| targetRefs.some(targetRef => typeof targetRef !== "string")
	) throw new HubStoreError("INVALID_REQUEST", `The candidate target set is invalid.`, {status: 400});
	return [...targetRefs];
}

export function assertUniqueResolvedTargets (targets) {
	if (new Set(targets.map(target => target.id)).size !== targets.length) {
		throw new HubStoreError("DUPLICATE_TARGET", `The candidate target set contains a duplicate.`, {status: 409});
	}
}

export function assertUniqueSelection (invitationIds) {
	if (!Array.isArray(invitationIds) || invitationIds.some(id => typeof id !== "string")) {
		throw new HubStoreError("INVALID_REQUEST", `The final selection is invalid.`, {status: 400});
	}
	if (new Set(invitationIds).size !== invitationIds.length) {
		throw new HubStoreError("FINALIZATION_SELECTION_INVALID", `The final selection is invalid.`, {status: 409});
	}
	return [...invitationIds];
}

export function isMultiTargetLiveStatus (status) {
	return MULTI_TARGET_OPERATION_LIVE_STATUSES.includes(status);
}

export function isMultiTargetResponseTerminal (state) {
	return MULTI_TARGET_RESPONSE_TERMINAL_STATES.includes(state);
}

/**
 * The source may finalize once collection has closed, or earlier as soon as one candidate is approved:
 * finalizing early closes collection and expires every still-pending invitation in the same transaction.
 */
export function isMultiTargetFinalizable ({status, targets}) {
	if (status === "awaiting_source_selection") return true;
	return status === "collecting_responses"
		&& targets.some(target => ["approved", "approved_by_source"].includes(target.responseState));
}

export function getMultiTargetCursor (parts) {
	return Buffer.from(JSON.stringify(parts), "utf8").toString("base64url");
}

export function parseMultiTargetCursor (cursor, expectedLength) {
	if (cursor == null) return null;
	try {
		const parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
		if (
			!Array.isArray(parsed)
			|| parsed.length !== expectedLength
			|| parsed.some(value => typeof value !== "string" || !value)
		) throw new Error("invalid");
		return parsed;
	} catch {
		throw new HubStoreError("INVALID_CURSOR", `The pagination cursor is invalid.`, {status: 400});
	}
}

export function getMultiTargetSourceAudience ({sourceOwnerAccountId, dmAccountIds}) {
	return [...new Set([sourceOwnerAccountId, ...dmAccountIds].filter(Boolean))];
}

export function getMultiTargetLegAudience ({sourceOwnerAccountId, targetOwnerAccountId, dmAccountIds}) {
	return [...new Set([sourceOwnerAccountId, targetOwnerAccountId, ...dmAccountIds].filter(Boolean))];
}

export function getMultiTargetOperationSummary ({
	operation,
	targets,
	canFinalize = false,
	canCancel = false,
}) {
	return {
		operationId: operation.id,
		status: operation.status,
		contractVersion: MULTI_TARGET_OPERATIONS_CONTRACT_VERSION,
		candidateCount: operation.candidateCount,
		collectionClosesAt: operation.collectionClosesAt,
		expiresAt: operation.expiresAt,
		presentation: {
			effectLabel: operation.effectDisplaySnapshot?.label || "Campaign effect",
			...(typeof operation.effectDisplaySnapshot?.tableRules === "string"
				? {tableRules: operation.effectDisplaySnapshot.tableRules.slice(0, 500)}
				: {}),
		},
		counts: {
			pending: targets.filter(target => target.responseState === "pending").length,
			approved: targets.filter(target => ["approved", "approved_by_source"].includes(target.responseState)).length,
			terminal: targets.filter(target => isMultiTargetResponseTerminal(target.responseState)).length,
		},
		capabilities: {
			canFinalize: canFinalize && isMultiTargetFinalizable({status: operation.status, targets}),
			canCancel: canCancel && isMultiTargetLiveStatus(operation.status),
		},
	};
}

const getBoundedLabel = (value, fallback, maxLength = 120) => {
	if (typeof value !== "string") return fallback;
	const normalized = value.trim().replace(/\s+/g, " ");
	return normalized ? normalized.slice(0, maxLength) : fallback;
};

const isCurrentMultiTargetCharacter = ({operation, target, currentCharacter}) => (
	currentCharacter?.status === "active"
	&& currentCharacter.campaignId === operation.campaignId
	&& currentCharacter.ownerAccountId === target.targetOwnerAccountIdAtProposal
	&& currentCharacter.targetRef === target.targetRef
);

export function getMultiTargetInvitationPresentation ({
	operation,
	target,
	currentCharacter = null,
	accountId = null,
	role = null,
}) {
	const effectPresentation = getPendingEffectPresentation({
		operationId: operation.id,
		status: "proposed",
		sourceDisplaySnapshot: operation.sourceDisplaySnapshot,
		effectDisplaySnapshot: operation.effectDisplaySnapshot,
		effectOutcomeLabel: operation.effectDisplaySnapshot?.outcomeLabel,
		operationKind: target.operation?.kind,
		operationArguments: target.operation?.arguments,
		expiresAt: operation.expiresAt,
	})?.presentation;
	const isCurrent = isCurrentMultiTargetCharacter({operation, target, currentCharacter});
	const isOwner = isCurrent && target.targetOwnerAccountIdAtProposal === accountId;
	const isDm = isCurrent && ["dm", "co_dm"].includes(role);
	const isSource = isCurrent && operation.originActorAccountId === accountId;
	const currentName = currentCharacter?.data?.identity?.name || currentCharacter?.data?.name;
	const peerName = isSource
		? computePeerProfile({character: currentCharacter})?.data?.identity?.name
		: null;
	const targetName = accountId == null
		? getBoundedLabel(target.targetDisplaySnapshot?.identity?.name, "Campaign character")
		: isOwner || isDm
			? getBoundedLabel(currentName, "Campaign character unavailable")
			: isSource && peerName
				? getBoundedLabel(peerName, "Campaign character unavailable")
				: "Campaign character unavailable";
	return {
		targetName,
		sourceName: effectPresentation?.sourceName || "A party member",
		effectLabel: effectPresentation?.effectLabel || "Campaign effect",
		outcomeLabel: effectPresentation?.outcomeLabel || "Review campaign effect",
		...(effectPresentation?.tableRules ? {tableRules: effectPresentation.tableRules} : {}),
	};
}

export function getMultiTargetOwnedTargetRef ({operation, target, currentCharacter, accountId}) {
	if (!isCurrentMultiTargetCharacter({operation, target, currentCharacter})) return null;
	if (target.targetOwnerAccountIdAtProposal !== accountId) return null;
	return target.targetRef;
}

export function getMultiTargetTargetResult (target) {
	if (target.selectionState !== "applied") return null;
	return {
		changed: target.changed,
		resultingCharacterRevision: target.resultingCharacterRevision,
		legId: target.legId,
		legKind: target.legKind,
		appliedEventId: target.legEventId,
		eventSequence: target.legEventSequence,
		...(target.resultingCharacterRevision != null
			? {operationWatermark: target.legEventSequence}
			: {}),
		operation: structuredClone(target.operation),
	};
}

export function projectMultiTargetStoredCommandResponse ({response, currentOperation}) {
	const projected = structuredClone(response);
	const storedOperation = projected?.operation;
	if (!storedOperation || !currentOperation) return projected;

	const allowedOperationKeys = new Set(
		Object.entries(currentOperation)
			.filter(([, value]) => value !== undefined)
			.map(([key]) => key),
	);
	for (const key of Object.keys(storedOperation)) {
		if (!allowedOperationKeys.has(key)) delete storedOperation[key];
	}
	storedOperation.presentation = structuredClone(currentOperation.presentation);
	storedOperation.capabilities = structuredClone(currentOperation.capabilities);

	const currentTargetsByInvitationId = new Map(
		currentOperation.targets.map(target => [target.invitationId, target]),
	);
	storedOperation.targets = storedOperation.targets
		.filter(target => currentTargetsByInvitationId.has(target.invitationId))
		.map(target => {
			const currentTarget = currentTargetsByInvitationId.get(target.invitationId);
			const out = structuredClone(target);
			out.presentation = structuredClone(currentTarget.presentation);
			out.capabilities = structuredClone(currentTarget.capabilities);
			if (currentTarget.targetRef) out.targetRef = currentTarget.targetRef;
			else delete out.targetRef;
			if (!currentTarget.result) delete out.result;
			return out;
		});

	if (storedOperation.finalization && !currentOperation.finalization?.selectedInvitationIds) {
		delete storedOperation.finalization.selectedInvitationIds;
	}
	if (projected.invitation?.invitationId) {
		projected.invitation = storedOperation.targets.find(target =>
			target.invitationId === projected.invitation.invitationId,
		);
	}
	return projected;
}

export {
	MULTI_TARGET_OPERATIONS_CONTRACT_VERSION,
	MULTI_TARGET_OPERATIONS_MAX_TARGETS,
	MULTI_TARGET_OPERATIONS_PROTOCOL_VERSION,
	MULTI_TARGET_OPERATIONS_TEMPLATE_REGISTRY_VERSION,
};
