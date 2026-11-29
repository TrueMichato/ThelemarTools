import {getConditionIdentity} from "./hub-semantic-operations.js";

const _MAX_LABEL_LENGTH = 120;

const _getLabel = (value, fallback) => {
	if (typeof value !== "string") return fallback;
	const clean = value.trim().replace(/\s+/g, " ");
	return clean ? clean.slice(0, _MAX_LABEL_LENGTH) : fallback;
};

export function getPendingEffectOutcomeLabel ({kind, arguments: args = {}}) {
	const amount = Math.max(0, Number(args.amount) || 0);
	switch (kind) {
		case "hp.damage":
			return `${amount} damage`;
		case "hp.heal":
			return `Restore ${amount} hit point${amount === 1 ? "" : "s"}`;
		case "condition.add":
			return `Add ${_getLabel(args.condition?.name, "condition")}`;
		case "condition.remove":
			return `Remove ${_getLabel(args.condition?.name, "condition")}`;
		case "spell_slot.spend": {
			const level = Math.max(1, Number(args.level) || 1);
			return `Spend ${amount} level ${level} spell slot${amount === 1 ? "" : "s"}`;
		}
		case "spell_slot.restore": {
			const level = Math.max(1, Number(args.level) || 1);
			return `Restore ${amount} level ${level} spell slot${amount === 1 ? "" : "s"}`;
		}
		default:
			return null;
	}
}

export function getPendingEffectPresentation ({
	operationId,
	status,
	sourceDisplaySnapshot,
	effectDisplaySnapshot,
	operationKind = null,
	operationArguments = null,
	effectOutcomeLabel = null,
	expiresAt,
}) {
	const normalizedExpiresAt = expiresAt instanceof Date ? expiresAt.toISOString() : expiresAt;
	if (
		typeof operationId !== "string"
		|| !operationId
		|| status !== "proposed"
		|| typeof normalizedExpiresAt !== "string"
		|| !normalizedExpiresAt
	) return null;

	return {
		actionId: operationId,
		status,
		expiresAt: normalizedExpiresAt,
		presentation: {
			sourceName: _getLabel(sourceDisplaySnapshot?.identity?.name, "A party member"),
			effectLabel: _getLabel(effectDisplaySnapshot?.label, "Campaign effect"),
			outcomeLabel: _getLabel(
				effectOutcomeLabel,
				getPendingEffectOutcomeLabel({kind: operationKind, arguments: operationArguments || {}})
					|| "Review campaign effect",
			),
			...(typeof effectDisplaySnapshot?.tableRules === "string"
				? {tableRules: effectDisplaySnapshot.tableRules.slice(0, 500)}
				: {}),
		},
	};
}

const _plural = (count, singular, plural) => `${count} ${count === 1 ? singular : plural}`;

// Counter-pack notices describe only the DM's arguments, never binding ids or the resulting hidden values.
function _getCounterNoticeMessage ({kind, args, changed}) {
	const amount = Number.isInteger(args.amount) ? args.amount : null;
	const die = ["d6", "d8", "d10", "d12"].includes(args.die) ? args.die : null;
	switch (kind) {
		case "hp.temp_set":
			if (!changed) return amount == null ? "Campaign update applied; your temporary hit points were unchanged." : `Campaign update applied; your temporary hit points were already ${amount}.`;
			return amount === 0 ? "Temporary hit points cleared by the DM." : amount == null ? "Temporary hit points set by the DM." : `Temporary hit points set to ${amount} by the DM.`;
		case "inspiration.set":
			if (!changed) return "Campaign update applied; your inspiration was already set.";
			return args.value === true ? "Inspiration granted by the DM." : "Inspiration removed by the DM.";
		case "exhaustion.adjust": {
			if (!changed || !Number.isInteger(args.delta) || args.delta === 0) return "Campaign update applied; your exhaustion level was unchanged.";
			return `Exhaustion ${args.delta > 0 ? "increased" : "reduced"} by ${Math.abs(args.delta)} by the DM.`;
		}
		case "resource.spend":
		case "resource.restore": {
			const isSpend = kind === "resource.spend";
			if (!changed) return `Campaign update applied; that resource was ${isSpend ? "unchanged" : "already full"}.`;
			return `${amount == null ? "Resource uses" : _plural(amount, "resource use", "resource uses")} ${isSpend ? "spent" : "restored"} by the DM.`;
		}
		case "pact_slot.spend":
		case "pact_slot.restore": {
			const isSpend = kind === "pact_slot.spend";
			if (!changed) return `Campaign update applied; your pact slots were ${isSpend ? "unchanged" : "already full"}.`;
			return `${amount == null ? "Pact slots" : _plural(amount, "pact slot", "pact slots")} ${isSpend ? "spent" : "restored"} by the DM.`;
		}
		case "hit_dice.spend":
		case "hit_dice.restore": {
			const isSpend = kind === "hit_dice.spend";
			const dieLabel = die ? `${die} hit dice` : "hit dice";
			if (!changed) return `Campaign update applied; your ${dieLabel} were ${isSpend ? "unchanged" : "already full"}.`;
			const counted = amount == null ? "Hit dice" : _plural(amount, `${die ? `${die} ` : ""}hit die`, `${die ? `${die} ` : ""}hit dice`);
			return `${counted} ${isSpend ? "spent" : "restored"} by the DM.`;
		}
		case "death_save.set": {
			if (!changed || !Number.isInteger(args.successes) || !Number.isInteger(args.failures)) return "Campaign update applied; your death saves were unchanged.";
			return `Death saves set to ${_plural(args.successes, "success", "successes")} and ${_plural(args.failures, "failure", "failures")} by the DM.`;
		}
		default: return null;
	}
}

export function getAppliedEffectNotice ({operation, changed = true, beforeData = null, afterData = null}) {
	if (!operation?.operationId) return null;
	const args = operation.arguments || {};
	if (operation.version === 2 && ["effect_group.apply", "effect_group.remove"].includes(operation.kind)) {
		const kind = args.group?.kind === "spell" ? "spell" : "disease";
		const label = `${_getLabel(args.group?.ref?.name, "Campaign effect")} (${kind})`;
		const isApply = operation.kind === "effect_group.apply";
		if (changed === false) {
			return {
				id: operation.operationId,
				message: `Campaign effect update applied; ${label} was ${isApply ? "already active" : "not active"}.`,
			};
		}
		return {id: operation.operationId, message: `${label} ${isApply ? "applied" : "removed"} by the DM.`};
	}
	if (operation.version === 2 && operation.kind === "hp.temp_grant") {
		const amount = Number.isInteger(args.amount) ? args.amount : null;
		const label = amount == null ? "Temporary hit points" : `${amount} temporary hit points`;
		if (changed === false) {
			return {id: operation.operationId, message: `${label} granted by the DM; your larger temporary hit points were kept.`};
		}
		return {id: operation.operationId, message: `${label} granted by the DM.`};
	}
	if (operation.version === 2) {
		const counterMessage = _getCounterNoticeMessage({kind: operation.kind, args, changed: changed !== false});
		if (counterMessage) return {id: operation.operationId, message: counterMessage};
	}
	if (operation.version === 2) {
		if (!["named_modifier.add", "named_modifier.update", "named_modifier.remove"].includes(operation.kind)) return null;
		const modifierId = operation.kind === "named_modifier.add"
			? args.modifier?.id
			: args.modifierId;
		const modifier = args.modifier
			|| (args.updates?.name ? args.updates : null)
			|| beforeData?.namedModifiers?.find(candidate => candidate.id === modifierId)
			|| afterData?.namedModifiers?.find(candidate => candidate.id === modifierId);
		const label = _getLabel(modifier?.name, "custom modifier");
		if (changed === false) {
			const message = operation.kind === "named_modifier.add"
				? `Campaign modifier update applied; ${label} was already present.`
				: operation.kind === "named_modifier.update"
					? `Campaign modifier update applied; ${label} was unchanged.`
					: `Campaign modifier update applied; ${label} was not present.`;
			return {id: operation.operationId, message};
		}
		const verb = operation.kind === "named_modifier.add"
			? "added"
			: operation.kind === "named_modifier.update"
				? "updated"
				: "removed";
		return {id: operation.operationId, message: `${label} ${verb} by the DM.`};
	}
	if (operation.version !== 1) return null;

	switch (operation.kind) {
		case "hp.damage": {
			const amount = beforeData && afterData
				? Math.max(0,
					(Number(beforeData.hp?.current) || 0) + (Number(beforeData.hp?.temp) || 0)
					- (Number(afterData.hp?.current) || 0) - (Number(afterData.hp?.temp) || 0))
				: Math.max(0, Number(args.amount) || 0);
			return {id: operation.operationId, message: `${amount} damage applied by the campaign.`};
		}
		case "hp.heal": {
			const amount = changed === false ? 0 : beforeData && afterData
				? Math.max(0, (Number(afterData.hp?.current) || 0) - (Number(beforeData.hp?.current) || 0))
				: Math.max(0, Number(args.amount) || 0);
			return {
				id: operation.operationId,
				message: amount
					? `${amount} hit point${amount === 1 ? "" : "s"} restored by the campaign.`
					: "Campaign healing applied; hit points were already at the applicable maximum.",
			};
		}
		case "condition.add":
		case "condition.remove": {
			const label = _getLabel(args.condition?.name, "A condition");
			const identity = getConditionIdentity(args.condition);
			const beforeHas = beforeData && Array.isArray(beforeData.conditions)
				? beforeData.conditions.some(condition => getConditionIdentity(condition) === identity)
				: null;
			const afterHas = afterData && Array.isArray(afterData.conditions)
				? afterData.conditions.some(condition => getConditionIdentity(condition) === identity)
				: null;
			if (operation.kind === "condition.add") {
				return {
					id: operation.operationId,
					message: beforeHas === true && afterHas === true
						? `Campaign condition update applied; ${label} was already present.`
						: `${label} added by the campaign.`,
				};
			}
			return {
				id: operation.operationId,
				message: beforeHas === false && afterHas === false
					? `Campaign condition update applied; ${label} was not present.`
					: `${label} removed by the campaign.`,
			};
		}
		case "spell_slot.spend": {
			const amount = Math.max(0, Number(args.amount) || 0);
			const level = Math.max(1, Number(args.level) || 1);
			return {
				id: operation.operationId,
				message: `${amount} level ${level} spell slot${amount === 1 ? "" : "s"} spent by the campaign.`,
			};
		}
		case "spell_slot.restore": {
			const level = Math.max(1, Number(args.level) || 1);
			const amount = beforeData && afterData
				? Math.max(0,
					(Number(afterData.spellcasting?.spellSlots?.[level]?.current) || 0)
					- (Number(beforeData.spellcasting?.spellSlots?.[level]?.current) || 0))
				: Math.max(0, Number(args.amount) || 0);
			return {
				id: operation.operationId,
				message: changed === false && amount === 0
					? `Campaign spell-slot restoration applied; level ${level} slots were already full.`
					: `${amount} level ${level} spell slot${amount === 1 ? "" : "s"} restored by the campaign.`,
			};
		}
		default:
			return null;
	}
}
