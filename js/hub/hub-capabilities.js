export const HUB_PROTOCOL_6_VERSION = "6";
export const HUB_PROTOCOL_VERSION = "7";
export const HUB_CAPABILITY_ACTIVE_CAMPAIGN_CONTEXT = "campaign.active_context.v1";
export const HUB_CAPABILITY_ACCOUNT_ENTITLEMENTS = "account.entitlements.v1";
export const HUB_CAPABILITY_ACCOUNT_IDENTITY_LINKING = "account.identity_linking.v1";
export const HUB_CAPABILITY_CAMPAIGN_RULES_POLICY = "campaign.rules_policy.v1";
export const HUB_CAPABILITY_NAMED_MODIFIER_ACTIONS = "character.named_modifier_actions.v2";
/**
 * ADR 0023 counter pack: DM/co-DM direct counter operations (`hp.temp_set` … `death_save.set`). The kinds are frozen
 * in the protocol-7 catalog and migration 0016, but the server advertises and admits them only when an operator
 * enables `HUB_DM_TYPED_ACTIONS_ENABLED`; without it they are refused exactly like an unknown kind.
 */
export const HUB_CAPABILITY_DM_TYPED_ACTIONS = "character.dm_typed_actions.v1";
export const HUB_CAPABILITY_ITEM_AWARD_PARTY_STASH = "item_award.party_stash.v1";
/** ADR 0021: the server supports self-service stash withdrawals; each campaign still opts in through its policy. */
export const HUB_CAPABILITY_PARTY_STASH_SELF_SERVICE_WITHDRAW = "party_stash.self_service_withdraw.v1";
export const HUB_ITEM_AWARD_TARGETS_VERSION = 1;

export function isPartyStashAwardTargetSupported ({capabilities = [], itemAwardTargets = null} = {}) {
	return capabilities.includes(HUB_CAPABILITY_ITEM_AWARD_PARTY_STASH)
		&& itemAwardTargets?.version === HUB_ITEM_AWARD_TARGETS_VERSION
		&& itemAwardTargets.kinds?.includes("party_inventory") === true;
}

/**
 * ADR 0021: the rules version a Withdraw must pin, or null. Requires both the server capability and the installed
 * campaign context's current policy enabling self-service withdrawals; anything else keeps the Request flow.
 */
export function getSelfServiceWithdrawPin ({session, context} = {}) {
	if (!hasHubCapability(session, HUB_CAPABILITY_PARTY_STASH_SELF_SERVICE_WITHDRAW)) return null;
	const rulesVersion = context?.rulesVersion;
	if (rulesVersion?.policySummary?.inventory?.selfServiceWithdrawals !== true) return null;
	return typeof rulesVersion.id === "string" && rulesVersion.id ? rulesVersion.id : null;
}

export function hasHubCapability (session, capability) {
	return !!session?.signedIn && Array.isArray(session.capabilities) && session.capabilities.includes(capability);
}

export async function pLoadHubCapabilityModule ({capability, pGetMeta, pImport}) {
	let meta;
	try {
		meta = await pGetMeta();
	} catch (error) {
		return {status: "unavailable", module: null, error};
	}
	if (!meta?.capabilities?.includes(capability)) return {status: "disabled", module: null, error: null};
	try {
		return {status: "ready", module: await pImport(), error: null};
	} catch (error) {
		return {status: "unavailable", module: null, error};
	}
}
