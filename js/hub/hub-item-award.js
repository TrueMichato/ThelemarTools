import {
	getProjectionId,
	getProjectionName,
	getProjectionView,
} from "./hub-character-view.js";
import {HUB_COMMAND_REPLAY_WINDOW_MS} from "./hub-api-client.js";
import {getHubItemSummary} from "./hub-item-catalog.js";

const REQUEST_ITEM_FIELDS = Object.freeze(["name", "source", "page", "rarity", "weight", "value", "typeCode", "edition"]);

export function createGenerationFencedCatalogLoader ({pLoadCatalog, campaignBrewContent = null} = {}) {
	let generation = 0;
	let catalog = null;
	let catalogLoad = null;
	let currentCampaignBrewContent = campaignBrewContent;

	return {
		getCatalog: () => catalog,
		getCampaignBrewContent: () => currentCampaignBrewContent,
		getGeneration: () => generation,
		async pEnsureCatalog () {
			if (catalog) return catalog;
			if (catalogLoad) return catalogLoad;
			const loadGeneration = generation;
			const loadContent = currentCampaignBrewContent;
			const load = Promise.resolve()
				.then(() => pLoadCatalog(loadContent))
				.then(loaded => {
					if (loadGeneration !== generation) return null;
					catalog = loaded;
					return catalog;
				})
				.catch(error => {
					if (loadGeneration !== generation) return null;
					throw error;
				})
				.finally(() => {
					if (catalogLoad === load) catalogLoad = null;
				});
			catalogLoad = load;
			return load;
		},
		setCampaignBrewContent (content) {
			generation++;
			currentCampaignBrewContent = content;
			catalog = null;
			catalogLoad = null;
		},
	};
}

export function createCatalogRenderFence ({getCatalogGeneration}) {
	let renderGeneration = 0;
	return {
		begin () {
			const currentRenderGeneration = ++renderGeneration;
			const currentCatalogGeneration = getCatalogGeneration();
			return () => currentRenderGeneration === renderGeneration
				&& currentCatalogGeneration === getCatalogGeneration();
		},
	};
}

function getItemUid (item) {
	return `${item?.name || ""}|${item?.source || ""}`.toLowerCase();
}

function getRequestItem (item) {
	return Object.fromEntries(REQUEST_ITEM_FIELDS
		.filter(key => item?.[key] !== undefined)
		.map(key => [key, item[key]]));
}

export function buildRecentAwardItems (events = []) {
	const byUid = new Map();
	for (const event of [...events].sort((a, b) => (b.sequence || 0) - (a.sequence || 0))) {
		if (event?.type !== "item.granted") continue;
		if (event.payload?.sourceKind === "party_inventory") continue;
		const sourceKind = ["catalog", "campaign_item"].includes(event.payload?.sourceKind)
			? event.payload.sourceKind
			: "recent";
		const summary = getHubItemSummary(event.payload?.entry?.item, {sourceKind});
		if (!summary) continue;
		const uid = getItemUid(summary);
		if (!byUid.has(uid)) byUid.set(uid, summary);
	}
	return [...byUid.values()];
}

export function buildUnifiedAwardItems ({catalog = [], events = []} = {}) {
	const byUid = new Map();
	for (const item of [...catalog, ...buildRecentAwardItems(events)]) {
		const uid = getItemUid(item);
		if (!uid) continue;
		if (!byUid.has(uid)) byUid.set(uid, item);
	}
	return [...byUid.values()]
		.sort((a, b) => a.name.localeCompare(b.name) || a.source.localeCompare(b.source));
}

export function buildAwardSuccessEvent ({result, events = []}) {
	const awarded = result?.source?.item;
	if (!awarded) return null;
	return {
		id: `local-${result.awardId}`,
		sequence: Math.max(0, ...events.map(event => event.sequence || 0)) + 1,
		type: "item.granted",
		payload: {
			sourceKind: result.source.kind,
			entry: {item: awarded},
		},
	};
}

export function getAwardRecoveryItem (request) {
	const source = request?.source;
	if (!source || source.kind === "party_inventory" || !source.item) return null;
	return {...source.item, sourceKind: source.kind};
}

export function isPartyStashAwardCompatibilityError ({error, request, isRetry}) {
	return isRetry
		&& request?.target?.kind === "party_inventory"
		&& [400, 426].includes(error?.status);
}

export function buildStashAwardItems (partyInventory) {
	return (Array.isArray(partyInventory?.inventory) ? partyInventory.inventory : [])
		.map(entry => {
			const summary = getHubItemSummary(entry?.item, {sourceKind: "party_inventory"});
			const availableQuantity = Number(entry?.quantity);
			if (!summary || !Number.isSafeInteger(availableQuantity) || availableQuantity < 1) return null;
			return {...summary, entryId: entry.id, availableQuantity};
		})
		.filter(Boolean)
		.sort((a, b) => a.name.localeCompare(b.name) || a.source.localeCompare(b.source));
}

export function filterAwardItems ({items = [], query = "", isQueryRequired = false, limit = 100} = {}) {
	const normalizedQuery = query.trim().toLowerCase();
	if (isQueryRequired && normalizedQuery.length < 2) return [];
	return items
		.filter(item => !normalizedQuery || item.name.toLowerCase().includes(normalizedQuery) || item.source.toLowerCase().includes(normalizedQuery))
		.slice(0, limit);
}

export function getAwardItemSelectionKey (item) {
	if (!item) return "";
	if (item.sourceKind === "party_inventory") return `party_inventory:${item.entryId || ""}`;
	return `${item.sourceKind || "catalog"}:${item.name || ""}|${item.source || ""}`.toLowerCase();
}

export function resolveAwardItemSelection ({
	selectionKey = "",
	selectedOptionItem = null,
	visibleItems = [],
	sourceItems = [],
} = {}) {
	if (!selectionKey) return null;
	if (getAwardItemSelectionKey(selectedOptionItem) === selectionKey) return selectedOptionItem;
	return [...visibleItems, ...sourceItems]
		.find(item => getAwardItemSelectionKey(item) === selectionKey)
		|| null;
}

export function getAwardSourceRequest (selectedItem) {
	if (!selectedItem) return null;
	if (selectedItem.sourceKind === "party_inventory") {
		return {kind: "party_inventory", entryId: selectedItem.entryId};
	}
	return {
		kind: selectedItem.sourceKind,
		item: getRequestItem(selectedItem),
	};
}

export function buildAwardSubmission ({
	selectedItem,
	targets = [],
	selectedTargetIds = [],
	targetKind = "characters",
	quantity,
	note = "",
} = {}) {
	const selectedIds = new Set(selectedTargetIds);
	const targetCharacterIds = targets
		.map(getProjectionId)
		.filter(characterId => selectedIds.has(characterId));
	const parsedQuantity = Number(quantity);
	if (!selectedItem) throw new Error("Choose an item before awarding it.");
	if (targetKind === "characters" && !targetCharacterIds.length) throw new Error("Choose at least one recipient.");
	if (!["characters", "party_inventory"].includes(targetKind)) throw new Error("Choose a valid award destination.");
	if (targetKind === "party_inventory" && selectedItem.sourceKind === "party_inventory") {
		throw new Error("Choose a catalog or campaign item when awarding to the party stash.");
	}
	if (!Number.isSafeInteger(parsedQuantity) || parsedQuantity < 1 || parsedQuantity > 100000) {
		throw new Error("Enter a whole quantity from 1 to 100,000.");
	}
	const source = getAwardSourceRequest(selectedItem);
	if (source.kind === "party_inventory" && parsedQuantity * (targetKind === "party_inventory" ? 1 : targetCharacterIds.length) > selectedItem.availableQuantity) {
		throw new Error(`The party stash has only ${selectedItem.availableQuantity} of that item.`);
	}
	return {
		source,
		...(targetKind === "party_inventory" ? {target: {kind: "party_inventory"}} : {targetCharacterIds}),
		quantity: parsedQuantity,
		note: note.trim() || null,
	};
}

export function getAwardCommandFingerprint ({source, target, targetCharacterIds, quantity, note, rulesVersionId = null}) {
	return JSON.stringify({source, ...(target ? {target} : {targetCharacterIds}), quantity, note, rulesVersionId});
}

export function stageAwardMutationDraft ({
	draft = null,
	submission,
	rulesVersionId = null,
	idempotencyKey = crypto.randomUUID(),
	fnNow = () => Date.now(),
	replayWindowMs = HUB_COMMAND_REPLAY_WINDOW_MS,
} = {}) {
	if (draft) return draft;
	const request = structuredClone({...submission, rulesVersionId});
	return {
		request,
		fingerprint: getAwardCommandFingerprint(request),
		idempotencyKey,
		replayUntil: fnNow() + replayWindowMs,
	};
}

export function getOrStageAwardMutationDraft ({
	draft = null,
	fnGetSubmission,
	rulesVersionId = null,
	idempotencyKey = undefined,
	fnNow = undefined,
	replayWindowMs = undefined,
} = {}) {
	if (draft) return draft;
	return stageAwardMutationDraft({
		submission: fnGetSubmission(),
		rulesVersionId,
		...(idempotencyKey === undefined ? {} : {idempotencyKey}),
		...(fnNow === undefined ? {} : {fnNow}),
		...(replayWindowMs === undefined ? {} : {replayWindowMs}),
	});
}

export function parseAwardMutationDraft (raw) {
	let draft;
	try {
		draft = typeof raw === "string" ? JSON.parse(raw) : structuredClone(raw);
	} catch {
		return null;
	}
	if (!draft || typeof draft !== "object" || Array.isArray(draft)) return null;
	if (!draft.request || typeof draft.request !== "object" || Array.isArray(draft.request)) return null;
	if (typeof draft.fingerprint !== "string" || draft.fingerprint !== getAwardCommandFingerprint(draft.request)) return null;
	if (typeof draft.idempotencyKey !== "string" || !draft.idempotencyKey) return null;
	if (!Number.isSafeInteger(draft.replayUntil) || draft.replayUntil < 1) return null;
	return draft;
}

export function buildAwardPreview ({
	targets = [],
	selectedItem = null,
	quantity = 1,
	policyBlockedTargetIds = [],
} = {}) {
	const blocked = new Set(policyBlockedTargetIds);
	const perTargetQuantity = Number.isSafeInteger(quantity) && quantity > 0 ? quantity : 0;
	const unitWeight = Number(selectedItem?.weight);
	const hasKnownWeight = Number.isFinite(unitWeight) && unitWeight >= 0;
	const addedWeight = hasKnownWeight ? unitWeight * perTargetQuantity : null;
	const rows = targets.map(target => {
		const characterId = getProjectionId(target);
		const name = getProjectionName(target);
		if (blocked.has(characterId)) {
			return {
				characterId,
				name,
				state: "policy_blocked",
				message: "Campaign policy blocks this award. No item will be sent.",
			};
		}
		const carry = getProjectionView(target).carrySummary;
		if (!carry || !Number.isFinite(carry.carried) || !Number.isFinite(carry.capacity) || addedWeight == null) {
			return {
				characterId,
				name,
				state: "unavailable",
				message: !hasKnownWeight
					? "Post-award carry is unavailable because this item has no published weight."
					: "Post-award carry is unavailable because this character has no current shared carry summary.",
			};
		}
		const postAward = carry.carried + addedWeight;
		const isDefinitelyOverCapacity = postAward > carry.capacity || carry.state === "over_capacity";
		const capacityWarning = isDefinitelyOverCapacity ? " This is over the current capacity." : "";
		if (carry.isIndeterminate) {
			return {
				characterId,
				name,
				state: "lower_bound",
				message: `Known carry becomes at least ${postAward.toLocaleString()} lb of ${carry.capacity.toLocaleString()} lb; unweighed items keep the exact total unavailable.${capacityWarning}`,
				postAward,
			};
		}
		const warning = isDefinitelyOverCapacity
			? capacityWarning
			: carry.state && carry.state !== "normal"
				? ` Current carry state: ${carry.state.replaceAll("_", " ")}.`
				: "";
		return {
			characterId,
			name,
			state: "known",
			message: `${carry.carried.toLocaleString()} lb becomes ${postAward.toLocaleString()} lb of ${carry.capacity.toLocaleString()} lb.${warning}`,
			postAward,
		};
	});
	return {
		addedWeight,
		hasKnownWeight,
		rows,
		isPolicyBlocked: rows.some(row => row.state === "policy_blocked"),
	};
}
