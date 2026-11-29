import crypto from "node:crypto";
import pg from "pg";
import {applyJsonPatch} from "../../js/hub/hub-json-patch.js";
import {hasNamedModifierProtocolV2, isProtocol7OperationEvent, SEMANTIC_MODIFIER_OPERATION_KINDS} from "../../js/hub/hub-semantic-operations.js";
import {hasFreshCarryWrite, stripCarryAuthority} from "../../js/hub/hub-carry-authority.js";
import {
	getCharacterProjectionContext,
	getSemanticOperationEffectiveSettings,
	isRulesDependentSemanticOperation,
} from "./carry-basis.js";
import {getPendingEffectPresentation} from "../../js/hub/hub-effect-presentation.js";
import {HubStoreError} from "./hub-store-error.js";
import {normalizeCharacterPatchActivity} from "./hub-spell-activity.js";
import {
	computePeerProfile,
	getDefaultProjectionPolicy,
	getPolicyManagementResponse,
	getPolicyNotAvailableError,
	assertPeerTargetable,
	canViewCharacterEventActor,
	canViewSharedCharacterProjection,
	canViewSharedCharacterEvent,
	redactEventActor,
	stripProjectionPolicy,
	isPeerVisibleIdentity,
	projectCharacterForRequester,
	validateProjectionPolicy,
} from "./character-projection.js";
import {
	addAwardedEntryToCharacter,
	addTransferPayload,
	applySemanticOperation,
	applySemanticOperationWithResult,
	getItemAwardIdempotencyKey,
	getItemAwardTotalQuantity,
	getSafeItemSummary,
	isDirectTransferAuthority,
	isTransferRequestInsufficient,
	normalizeItemAwardRequest,
	normalizeItemAwardQuantity,
	normalizeCharacterInventory,
	normalizeCurrency,
	normalizeSafeItemSummary,
	normalizeSemanticOperation,
	orderTransfersForLifecycleCancellation,
	prepareTransferRequest,
	removeTransferPayload,
	STASH_WITHDRAW_ACTIVITY_EVENT_TYPE,
	TRANSFER_INTENT_WITHDRAW,
	assertStashWithdrawAuthority,
	getStashWithdrawActivityPayload,
	getWithdrawalResultExpiredError,
} from "./hub-actions.js";
import {validateCloudCharacterData, validateCloudValue} from "./cloud-data-validation.js";
import {
	CAMPAIGN_RULES_SCHEMA_VERSION,
	getPublicCampaignBrewVersion,
	getPublicCampaignRulesVersion,
	isRulesVersionPeerTargetingEnabled,
	normalizeCampaignRulesPolicyForStorage,
	validateCampaignBrewBundle,
} from "./campaign-content.js";
import {
	assertCharacterCampaignContentMutation,
	assertCampaignContentPolicyCatalog,
	assertCampaignContentPolicyVersion,
	assertCampaignItemCampaignContentAdmission,
	assertNewCharacterCampaignContent,
	pGetCampaignContentCatalog,
	pGetCampaignContentEnforcement,
} from "./campaign-content-policy.js";
import {
	assertCampaignRuleGovernedWriteFence,
	assertCampaignRuleWriteFence,
	getCampaignRuleGovernedChanges,
	prepareCampaignTransitionData,
} from "./campaign-rule-authority.js";
import {HUB_REQUIRED_MIGRATION_VERSION} from "./migration-version.js";
import {
	createCharacterDisplayNameSnapshot,
	enrichEventPayload,
	getTransferCharacterDisplaySnapshot,
	projectTransferForViewer,
	redactActorCommandEventForViewer,
	redactTransferEventForViewer,
} from "./hub-event-snapshots.js";
import {createSemanticOperationRegistry} from "./semantic-operation-registry.js";
import {
	applySourceCost,
	isPeerSourceCostsProtocolVersion,
	PEER_SOURCE_COSTS_CONTRACT_VERSION,
	PEER_SOURCE_COSTS_TEMPLATE_REGISTRY_VERSION,
} from "../../js/hub/hub-source-costs.js";
import {
	createPeerSourceCostsGate,
	getPeerSourceCostFailureForViewer,
	getPeerSourceCostActionSummary,
	getPeerSourceCostsCampaignCapability,
	getPeerSourceCostsRulesPin,
	getPeerSourceCostState,
	getPrivateAcceptanceFailureCode,
	isCanonicalEqual,
	isPeerSourceCostsPinCurrent,
	projectStructuredActionStoredResponse,
} from "./peer-source-cost-authority.js";
import {
	assertMultiTargetCandidateRefs,
	assertMultiTargetProtocol,
	assertUniqueResolvedTargets,
	assertUniqueSelection,
	createMultiTargetOperationsGate,
	getMultiTargetCursor,
	getMultiTargetInvitationPresentation,
	getMultiTargetLegAudience,
	getMultiTargetOwnedTargetRef,
	getMultiTargetOperationSummary,
	getMultiTargetOperationsCampaignCapability,
	getMultiTargetSourceAudience,
	getMultiTargetTargetResult,
	isMultiTargetFinalizable,
	isMultiTargetLiveStatus,
	projectMultiTargetStoredCommandResponse,
	MULTI_TARGET_COLLECTION_TTL_MS,
	MULTI_TARGET_INBOX_MODE_PENDING,
	MULTI_TARGET_INBOX_MODE_RECOVERY,
	MULTI_TARGET_OPERATION_TTL_MS,
	MULTI_TARGET_OPERATIONS_CONTRACT_VERSION,
	MULTI_TARGET_OPERATIONS_TEMPLATE_REGISTRY_VERSION,
	MULTI_TARGET_PAGE_LIMIT,
	MULTI_TARGET_TERMINAL_RETENTION_DAYS,
	parseMultiTargetCursor,
} from "./multi-target-operation-authority.js";
import {pCheckMultiTargetOperationsCampaignReadiness} from "./multi-target-operation-rollout.js";
import {canViewEvent} from "./projections.js";
import {HUB_ROLL_HISTORY_CONTRACT_VERSION, projectRollHistoryEvent} from "../../js/hub/hub-roll-history.js";
import {
	getAccountDisplayName,
	normalizeExternalIdentity,
} from "./external-identity.js";
import {
	normalizeItemAwardResolution,
	resolveItemAwardAuthority,
} from "./item-award-catalog.js";
import {
	ACCOUNT_ENTITLEMENT_NAMES,
	CAMPAIGN_CREATE_ENTITLEMENT,
	isAccountEntitlementName,
	PLATFORM_OPERATE_ENTITLEMENT,
	redactEntitlementAuditForAccount,
	redactEntitlementForAccount,
} from "./account-entitlements.js";
import {getIdentityUnlinkBlock, projectConsentedProviderLabels} from "./account-identities.js";

const {Pool} = pg;

function getAccount (row) {
	return {
		id: row.id,
		displayName: row.display_name,
		status: row.status,
		deletionRequestedAt: row.deletion_requested_at ?? null,
		purgeAfter: row.purge_after ?? null,
	};
}

function getSession (row) {
	return {
		id: row.session_id,
		accountId: row.account_id,
		userAgent: row.user_agent,
		createdAt: row.created_at,
		lastSeenAt: row.last_seen_at,
		expiresAt: row.expires_at,
		revokedAt: row.revoked_at,
		authenticatedViaIdentityId: row.authenticated_via_identity_id ?? null,
		recentReauthenticatedAt: row.recent_reauthenticated_at ?? null,
	};
}

function getExternalIdentity (row) {
	return {
		id: row.identity_id ?? row.id,
		accountId: row.account_id,
		provider: row.provider,
		subject: row.provider_subject,
		handle: row.provider_handle ?? null,
		displayName: row.provider_display_name ?? null,
		createdAt: row.identity_created_at ?? row.created_at,
		updatedAt: row.identity_updated_at ?? row.updated_at,
		lastAuthenticatedAt: row.last_authenticated_at ?? null,
	};
}

function getOAuthTransaction (row) {
	return {
		id: row.id,
		stateHash: row.state_hash,
		provider: row.provider,
		operation: row.operation,
		initiatingAccountId: row.initiating_account_id,
		initiatingSessionId: row.initiating_session_id,
		redirectUri: row.redirect_uri,
		returnTo: row.return_to,
		pkceVerifier: row.pkce_verifier,
		oidcNonce: row.oidc_nonce,
		inviteContextId: row.invite_context_id ?? null,
		authorizationStartedAt: row.authorization_started_at,
		expiresAt: row.expires_at,
		consumedAt: row.consumed_at,
		createdAt: row.created_at,
	};
}

function getAccountEntitlement (row) {
	return {
		id: row.id,
		accountId: row.account_id,
		entitlementName: row.entitlement_name,
		source: row.source,
		grantedByAccountId: row.granted_by_account_id ?? null,
		revokedByAccountId: row.revoked_by_account_id ?? null,
		grantedAt: row.granted_at,
		revokedAt: row.revoked_at ?? null,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
	};
}

function getCampaign (row) {
	return {
		id: row.id,
		ownerAccountId: row.owner_account_id,
		name: row.name,
		status: row.status,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
		activeBrewBundleVersionId: row.active_brew_bundle_version_id,
		activeRulesVersionId: row.active_rules_version_id,
	};
}

function getMembership (row) {
	return {
		id: row.id,
		campaignId: row.campaign_id,
		accountId: row.account_id,
		role: row.role,
		status: row.status,
		...(row.display_name == null ? {} : {displayName: row.display_name}),
	};
}

function assertStructuredActionCreateRole ({role, isDirect, isCostBearing}) {
	if (isDirect) {
		if (!["dm", "co_dm"].includes(role)) throw new HubStoreError("OPERATION_FORBIDDEN", `Generic semantic operations require a DM role.`, {status: 403});
		return;
	}
	if (isCostBearing && role !== "player") throw new HubStoreError("SOURCE_OR_TARGET_UNAVAILABLE", `Source or target is unavailable.`, {status: 404});
	if (!isCostBearing && role === "spectator") throw new HubStoreError("OPERATION_FORBIDDEN", `Spectators cannot create peer proposals.`, {status: 403});
}

function getCharacter (row) {
	return {
		id: row.id,
		ownerAccountId: row.owner_account_id,
		campaignId: row.campaign_id,
		clonedFromCharacterId: row.cloned_from_character_id,
		clientImportId: row.client_import_id,
		status: row.status,
		schemaVersion: row.schema_version,
		revision: Number(row.revision),
		leaseEpoch: Number(row.lease_epoch),
		data: row.data,
		projectionPolicy: row.projection_policy ?? getDefaultProjectionPolicy(),
		projectionRevision: Number(row.projection_revision ?? 1),
		targetRef: row.target_ref ?? null,
		operationWatermark: Number(row.operation_watermark ?? 0),
		createdAt: row.created_at,
		updatedAt: row.updated_at,
	};
}

export class PostgresHubStore {
	constructor ({
		pool,
		fnOnPoolError = null,
		semanticOperationRegistry = createSemanticOperationRegistry(),
		semanticProposalTtlMs = 24 * 60 * 60 * 1_000,
		peerSourceCostsEnabled = false,
		multiTargetOperationsEnabled = false,
		multiTargetCollectionTtlMs = MULTI_TARGET_COLLECTION_TTL_MS,
		multiTargetOperationTtlMs = MULTI_TARGET_OPERATION_TTL_MS,
		fnResolveAwardItem = resolveItemAwardAuthority,
		isAccountEntitlementsEnabled = false,
		fnBeforeSensitiveCommit = null,
		fnTestResolveStructuredActionFault = null,
	}) {
		if (!pool?.query || !pool?.connect) throw new TypeError(`A pg-compatible pool is required.`);
		this._pool = pool;
		this._semanticOperationRegistry = semanticOperationRegistry;
		this._semanticProposalTtlMs = semanticProposalTtlMs;
		this._isPeerSourceCostsEnabled = createPeerSourceCostsGate(peerSourceCostsEnabled);
		this._isMultiTargetOperationsEnabled = createMultiTargetOperationsGate(multiTargetOperationsEnabled);
		this._multiTargetCollectionTtlMs = multiTargetCollectionTtlMs;
		this._multiTargetOperationTtlMs = multiTargetOperationTtlMs;
		this._fnResolveAwardItem = fnResolveAwardItem;
		this._isAccountEntitlementsEnabled = isAccountEntitlementsEnabled;
		this._fnBeforeSensitiveCommit = fnBeforeSensitiveCommit;
		this._fnTestResolveStructuredActionFault = fnTestResolveStructuredActionFault;
		this._fnOnPoolError = fnOnPoolError || (error => {
			process.stderr.write(`Campaign Hub PostgreSQL idle client error: ${error.stack || error.message}\n`);
		});
		this._pool.on?.("error", this._fnOnPoolError);
	}

	async _pHasNamedModifierProtocolV2History ({client = this._pool, characterIds}) {
		if (!characterIds?.length) return new Set();
		const result = await client.query(`
			SELECT DISTINCT aggregate_id
			FROM hub.domain_events
			WHERE aggregate_type = 'character'
				AND aggregate_id = ANY($1::uuid[])
				AND event_type = 'character.operation.applied'
				AND payload->'operation'->>'version' = '2'
				AND payload->'operation'->>'kind' = ANY($2::text[])
		`, [characterIds, SEMANTIC_MODIFIER_OPERATION_KINDS]);
		return new Set(result.rows.map(row => row.aggregate_id));
	}

	static fromConnectionString ({
		connectionString,
		ssl = true,
		connectionTimeoutMillis = 5_000,
		queryTimeoutMillis = 10_000,
		maxConnections = 10,
		fnOnPoolError = null,
		semanticOperationRegistry,
		peerSourceCostsEnabled = false,
		multiTargetOperationsEnabled = false,
		multiTargetCollectionTtlMs,
		multiTargetOperationTtlMs,
		fnResolveAwardItem,
		isAccountEntitlementsEnabled = false,
		fnBeforeSensitiveCommit = null,
		fnTestResolveStructuredActionFault = null,
	}) {
		if (!connectionString) throw new TypeError(`connectionString is required.`);
		return new this({
			pool: new Pool({
				connectionString,
				ssl: ssl ? {rejectUnauthorized: true} : false,
				connectionTimeoutMillis,
				query_timeout: queryTimeoutMillis,
				statement_timeout: queryTimeoutMillis,
				idleTimeoutMillis: 30_000,
				max: maxConnections,
			}),
			fnOnPoolError,
			semanticOperationRegistry,
			peerSourceCostsEnabled,
			multiTargetOperationsEnabled,
			multiTargetCollectionTtlMs,
			multiTargetOperationTtlMs,
			fnResolveAwardItem,
			isAccountEntitlementsEnabled,
			fnBeforeSensitiveCommit,
			fnTestResolveStructuredActionFault,
		});
	}

	setAccountEntitlementsEnabled (isEnabled) {
		this._isAccountEntitlementsEnabled = !!isEnabled;
	}

	async pClose () {
		return this._pool.end();
	}

	async pCheckHealth () {
		const result = await this._pool.query(`
			SELECT
				to_regclass('hub.accounts') AS accounts_table,
				to_regclass('hub.schema_migrations') AS migrations_table
		`);
		if (result.rows[0]?.accounts_table !== "hub.accounts") {
			throw new Error(`Campaign Hub database migration 0001_hub_core.sql has not been applied.`);
		}
		if (result.rows[0]?.migrations_table !== "hub.schema_migrations") {
			throw new Error(`Campaign Hub migration ledger has not been initialized.`);
		}
		const migration = await this._pool.query(`
			SELECT version
			FROM hub.schema_migrations
			WHERE version = $1
		`, [HUB_REQUIRED_MIGRATION_VERSION]);
		if (!migration.rowCount) {
			throw new Error(`Campaign Hub database is missing required migration ${HUB_REQUIRED_MIGRATION_VERSION}.`);
		}
		return true;
	}

	async _pResolveOAuthAccount ({client, rawIdentity}) {
		const identity = normalizeExternalIdentity(rawIdentity);
		await client.query(`
			SELECT pg_advisory_xact_lock(hashtextextended($1 || ':' || $2, 1))
		`, [identity.provider, identity.subject]);
		const existing = await client.query(`
			SELECT
				a.id, a.display_name, a.status, a.deletion_requested_at, a.purge_after,
				ei.id AS identity_id, ei.account_id, ei.provider, ei.provider_subject,
				ei.provider_handle, ei.provider_display_name,
				ei.created_at AS identity_created_at, ei.updated_at AS identity_updated_at,
				ei.last_authenticated_at
			FROM hub.external_identities ei
			JOIN hub.accounts a ON a.id = ei.account_id
			WHERE ei.provider = $1 AND ei.provider_subject = $2
			FOR UPDATE OF a, ei
		`, [identity.provider, identity.subject]);
		if (existing.rowCount) {
			const externalIdentity = await client.query(`
				UPDATE hub.external_identities
				SET provider_handle = $2,
					provider_display_name = $3,
					last_authenticated_at = now(),
					updated_at = now()
				WHERE id = $1
				RETURNING
					id AS identity_id, account_id, provider, provider_subject,
					provider_handle, provider_display_name,
					created_at AS identity_created_at, updated_at AS identity_updated_at,
					last_authenticated_at
			`, [existing.rows[0].identity_id, identity.handle, identity.displayName]);
			return {
				account: getAccount(existing.rows[0]),
				identity: getExternalIdentity(externalIdentity.rows[0]),
			};
		}

		const accountId = crypto.randomUUID();
		const identityId = crypto.randomUUID();
		const account = await client.query(`
			INSERT INTO hub.accounts (id, display_name)
			VALUES ($1, $2)
			RETURNING id, display_name, status, deletion_requested_at, purge_after
		`, [accountId, getAccountDisplayName(identity)]);
		const externalIdentity = await client.query(`
			INSERT INTO hub.external_identities (
				id, account_id, provider, provider_subject,
				provider_handle, provider_display_name, last_authenticated_at
			)
			VALUES ($1, $2, $3, $4, $5, $6, now())
			RETURNING
				id AS identity_id, account_id, provider, provider_subject,
				provider_handle, provider_display_name,
				created_at AS identity_created_at, updated_at AS identity_updated_at,
				last_authenticated_at
		`, [
			identityId,
			accountId,
			identity.provider,
			identity.subject,
			identity.handle,
			identity.displayName,
		]);
		return {
			account: getAccount(account.rows[0]),
			identity: getExternalIdentity(externalIdentity.rows[0]),
		};
	}

	async pUpsertOAuthAccount ({provider, providerSubject, displayName, login = null, handle = null}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const resolved = await this._pResolveOAuthAccount({
				client,
				rawIdentity: {provider, subject: providerSubject, displayName, handle: handle ?? login},
			});
			await client.query("COMMIT");
			return resolved.account;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pCompleteOAuthSignIn ({
		identity,
		tokenHash,
		expiresAt,
		userAgent = null,
		priorSessionId = null,
		oauthTransactionId = null,
		isNewAccountAdmissionEnabled = false,
	}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const normalizedIdentity = normalizeExternalIdentity(identity);
			let discovered = null;
			if (oauthTransactionId != null) {
				const discovery = await client.query(`
					SELECT
						tx.id AS transaction_id,
						tx.provider AS transaction_provider,
						tx.operation AS transaction_operation,
						tx.consumed_at AS transaction_consumed_at,
						tx.invite_context_id,
						context.id AS context_id,
						invite.id AS invite_id,
						invite.campaign_id
					FROM hub.oauth_transactions tx
					LEFT JOIN hub.invite_contexts context ON context.id = tx.invite_context_id
					LEFT JOIN hub.invites invite ON invite.id = context.invite_id
					WHERE tx.id = $1
				`, [oauthTransactionId]);
				discovered = discovery.rows[0];
				if (
					!discovered
					|| discovered.transaction_provider !== normalizedIdentity.provider
					|| discovered.transaction_operation !== "sign_in"
					|| !discovered.transaction_consumed_at
				) {
					throw new HubStoreError("INVALID_OAUTH_STATE", `OAuth transaction is invalid.`, {status: 400});
				}
			}
			await client.query(`
				SELECT pg_advisory_xact_lock(hashtextextended($1 || ':' || $2, 1))
			`, [normalizedIdentity.provider, normalizedIdentity.subject]);
			const existingIdentity = await client.query(`
				SELECT
					a.id, a.display_name, a.status, a.deletion_requested_at, a.purge_after,
					ei.id AS identity_id, ei.account_id, ei.provider, ei.provider_subject,
					ei.provider_handle, ei.provider_display_name,
					ei.created_at AS identity_created_at, ei.updated_at AS identity_updated_at,
					ei.last_authenticated_at
				FROM hub.external_identities ei
				JOIN hub.accounts a ON a.id = ei.account_id
				WHERE ei.provider = $1 AND ei.provider_subject = $2
				FOR UPDATE OF a, ei
			`, [normalizedIdentity.provider, normalizedIdentity.subject]);
			const existingStatus = existingIdentity.rows[0]?.status;
			if (existingStatus && !["active", "deletion_requested"].includes(existingStatus)) {
				throw new HubStoreError("ACCOUNT_UNAVAILABLE", `Account is unavailable.`, {status: 403});
			}
			if (existingStatus === "deletion_requested" && discovered?.invite_context_id) {
				throw new HubStoreError("INVITE_ADMISSION_INVALID", `Invite admission is unavailable.`, {status: 403});
			}
			let inviteAuthority = null;
			if (discovered?.invite_context_id) {
				if (!discovered.campaign_id) {
					throw new HubStoreError("INVITE_ADMISSION_INVALID", `Invite admission is unavailable.`, {status: 403});
				}
				await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 6))`, [discovered.campaign_id]);
				const campaign = await client.query(`
						SELECT id, status
						FROM hub.campaigns
						WHERE id = $1
						FOR UPDATE
					`, [discovered.campaign_id]);
				const authority = await client.query(`
						SELECT
							tx.id AS transaction_id,
							tx.provider AS transaction_provider,
							tx.operation AS transaction_operation,
							tx.consumed_at AS transaction_consumed_at,
							context.id AS context_id,
							context.expires_at AS context_expires_at,
							context.consumed_at AS context_consumed_at,
							invite.id AS invite_id,
							invite.campaign_id,
							invite.role,
							invite.max_uses,
							invite.use_count,
							invite.expires_at AS invite_expires_at,
							invite.revoked_at
						FROM hub.oauth_transactions tx
						JOIN hub.invite_contexts context ON context.id = tx.invite_context_id
						JOIN hub.invites invite ON invite.id = context.invite_id
						WHERE tx.id = $1
						FOR UPDATE OF tx, context, invite
					`, [oauthTransactionId]);
				const row = authority.rows[0];
				const activeMembership = existingIdentity.rowCount
					? await client.query(`
							SELECT id
							FROM hub.memberships
							WHERE campaign_id = $1 AND account_id = $2 AND status = 'active'
							FOR UPDATE
						`, [discovered.campaign_id, existingIdentity.rows[0].account_id])
					: {rowCount: 0};
				if (
					row
						&& row.transaction_provider === normalizedIdentity.provider
						&& row.transaction_operation === "sign_in"
						&& row.transaction_consumed_at
						&& !row.context_consumed_at
						&& row.context_expires_at > new Date()
						&& !row.revoked_at
						&& row.invite_expires_at > new Date()
						&& (row.use_count < row.max_uses || activeMembership.rowCount)
						&& campaign.rows[0]?.status === "active"
				) inviteAuthority = row;
				else throw new HubStoreError("INVITE_ADMISSION_INVALID", `Invite admission is unavailable.`, {status: 403});
			}
			if (!existingIdentity.rowCount && !inviteAuthority) {
				throw new HubStoreError("INVITE_ADMISSION_REQUIRED", `Invite admission is required.`, {status: 403});
			}
			if (!existingIdentity.rowCount && !isNewAccountAdmissionEnabled) {
				throw new HubStoreError("INVITE_ADMISSION_UNAVAILABLE", `Invite admission is unavailable.`, {status: 403});
			}
			const isNewAccount = !existingIdentity.rowCount;
			const resolved = await this._pResolveOAuthAccount({client, rawIdentity: normalizedIdentity});
			const sessionId = crypto.randomUUID();
			const inserted = await client.query(`
				INSERT INTO hub.sessions (
					id, account_id, token_hash, expires_at, user_agent,
					authenticated_via_identity_id, recent_reauthenticated_at
				)
				VALUES ($1, $2, decode($3, 'hex'), $4, $5, $6, CASE WHEN $7 THEN now() ELSE NULL END)
				RETURNING
					id AS session_id, account_id, user_agent, created_at, last_seen_at,
					expires_at, revoked_at, authenticated_via_identity_id,
					recent_reauthenticated_at
			`, [
				sessionId,
				resolved.account.id,
				tokenHash,
				expiresAt,
				userAgent,
				resolved.identity.id,
				resolved.account.status === "deletion_requested",
			]);
			if (isNewAccount) {
				await this._pAppendAudit({
					client,
					actorAccountId: resolved.account.id,
					action: "account.created",
					targetType: "account",
					targetId: resolved.account.id,
					details: {admission: "campaign_invite"},
				});
			}
			let membership = null;
			if (inviteAuthority) {
				const existingMembership = await client.query(`
					SELECT id, campaign_id, account_id, role, status
					FROM hub.memberships
					WHERE campaign_id = $1 AND account_id = $2 AND status = 'active'
					FOR UPDATE
				`, [inviteAuthority.campaign_id, resolved.account.id]);
				if (existingMembership.rowCount) {
					membership = getMembership(existingMembership.rows[0]);
				} else {
					const membershipResult = await client.query(`
						INSERT INTO hub.memberships (id, campaign_id, account_id, role, status)
						VALUES ($1, $2, $3, $4, 'active')
						ON CONFLICT (campaign_id, account_id) DO UPDATE
						SET role = EXCLUDED.role, status = 'active', updated_at = now()
						RETURNING id, campaign_id, account_id, role, status
					`, [crypto.randomUUID(), inviteAuthority.campaign_id, resolved.account.id, inviteAuthority.role]);
					await client.query(`UPDATE hub.invites SET use_count = use_count + 1 WHERE id = $1`, [inviteAuthority.invite_id]);
					membership = getMembership(membershipResult.rows[0]);
					await this._pAppendAudit({
						client,
						campaignId: inviteAuthority.campaign_id,
						actorAccountId: resolved.account.id,
						action: "invite.redeemed",
						targetType: "membership",
						targetId: membership.id,
						details: {inviteId: inviteAuthority.invite_id, admission: true},
					});
					await this._pAppendEvent({
						client,
						campaignId: inviteAuthority.campaign_id,
						actorAccountId: resolved.account.id,
						type: "membership.joined",
						aggregateType: "membership",
						aggregateId: membership.id,
						payload: {accountId: resolved.account.id, role: membership.role},
					});
				}
				await client.query(`
					UPDATE hub.invite_contexts
					SET consumed_at = now(),
						completed_account_id = $2,
						completed_session_id = $3,
						completed_membership_id = $4
					WHERE id = $1 AND consumed_at IS NULL
				`, [inviteAuthority.context_id, resolved.account.id, sessionId, membership.id]);
			}
			const revokedSessionIds = [];
			if (priorSessionId) {
				const revoked = await client.query(`
					UPDATE hub.sessions
					SET revoked_at = COALESCE(revoked_at, now())
					WHERE id = $1 AND id <> $2
					RETURNING id
				`, [priorSessionId, sessionId]);
				revokedSessionIds.push(...revoked.rows.map(row => row.id));
				if (revokedSessionIds.length) {
					await client.query(`DELETE FROM hub.character_leases WHERE session_id = ANY($1::uuid[])`, [revokedSessionIds]);
					await client.query(`DELETE FROM hub.dm_workspace_leases WHERE session_id = ANY($1::uuid[])`, [revokedSessionIds]);
				}
			}
			await client.query("COMMIT");
			return {
				account: resolved.account,
				identity: resolved.identity,
				session: getSession(inserted.rows[0]),
				membership,
				revokedSessionIds,
			};
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pCompleteOAuthReauthentication ({
		identity,
		tokenHash,
		expiresAt,
		userAgent = null,
		currentSessionId,
		oauthTransactionId,
	}) {
		const normalizedIdentity = normalizeExternalIdentity(identity);
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const transaction = await client.query(`
				SELECT id, provider, operation, initiating_account_id, initiating_session_id, consumed_at
				FROM hub.oauth_transactions
				WHERE id = $1 AND expires_at > clock_timestamp()
				FOR UPDATE
			`, [oauthTransactionId]);
			const binding = transaction.rows[0];
			if (
				!binding
				|| binding.provider !== normalizedIdentity.provider
				|| binding.operation !== "reauthenticate"
				|| !binding.consumed_at
				|| binding.initiating_session_id !== currentSessionId
			) throw new HubStoreError("REAUTHENTICATION_FAILED", `Reauthentication failed.`, {status: 403});
			await client.query(`
				SELECT pg_advisory_xact_lock(hashtextextended($1 || ':' || $2, 1))
			`, [normalizedIdentity.provider, normalizedIdentity.subject]);
			const account = await client.query(`
				SELECT id, display_name, status, deletion_requested_at, purge_after
				FROM hub.accounts
				WHERE id = $1 AND status IN ('active', 'deletion_requested')
				FOR UPDATE
			`, [binding.initiating_account_id]);
			const externalIdentity = await client.query(`
				SELECT
					id AS identity_id, account_id, provider, provider_subject,
					provider_handle, provider_display_name,
					created_at AS identity_created_at, updated_at AS identity_updated_at,
					last_authenticated_at
				FROM hub.external_identities
				WHERE provider = $1 AND provider_subject = $2
				FOR UPDATE
			`, [normalizedIdentity.provider, normalizedIdentity.subject]);
			const currentSession = await client.query(`
				SELECT id
				FROM hub.sessions
				WHERE id = $1
					AND account_id = $2
					AND revoked_at IS NULL
					AND expires_at > now()
				FOR UPDATE
			`, [currentSessionId, binding.initiating_account_id]);
			if (
				!account.rowCount
				|| !currentSession.rowCount
				|| !externalIdentity.rowCount
				|| externalIdentity.rows[0].account_id !== binding.initiating_account_id
			) throw new HubStoreError("REAUTHENTICATION_FAILED", `Reauthentication failed.`, {status: 403});
			await this._fnBeforeSensitiveCommit?.({client, operation: "oauth.reauthenticate"});
			const finalAuthority = await client.query(`
				SELECT 1
				FROM hub.oauth_transactions tx
				JOIN hub.sessions session
					ON session.id = tx.initiating_session_id
					AND session.account_id = tx.initiating_account_id
				WHERE tx.id = $1
					AND tx.operation = 'reauthenticate'
					AND tx.provider = $2
					AND tx.consumed_at IS NOT NULL
					AND tx.expires_at > clock_timestamp()
					AND session.id = $3
					AND session.revoked_at IS NULL
					AND session.expires_at > clock_timestamp()
			`, [oauthTransactionId, normalizedIdentity.provider, currentSessionId]);
			if (!finalAuthority.rowCount) {
				throw new HubStoreError("REAUTHENTICATION_FAILED", `Reauthentication failed.`, {status: 403});
			}
			const updatedIdentity = await client.query(`
				UPDATE hub.external_identities
				SET provider_handle = $2,
					provider_display_name = $3,
					last_authenticated_at = clock_timestamp(),
					updated_at = clock_timestamp()
				WHERE id = $1
				RETURNING
					id AS identity_id, account_id, provider, provider_subject,
					provider_handle, provider_display_name,
					created_at AS identity_created_at, updated_at AS identity_updated_at,
					last_authenticated_at
			`, [
				externalIdentity.rows[0].identity_id,
				normalizedIdentity.handle,
				normalizedIdentity.displayName,
			]);
			const sessionId = crypto.randomUUID();
			const inserted = await client.query(`
				INSERT INTO hub.sessions (
					id, account_id, token_hash, expires_at, user_agent,
					authenticated_via_identity_id, recent_reauthenticated_at
				)
				VALUES ($1, $2, decode($3, 'hex'), $4, $5, $6, clock_timestamp())
				RETURNING
					id AS session_id, account_id, user_agent, created_at, last_seen_at,
					expires_at, revoked_at, authenticated_via_identity_id,
					recent_reauthenticated_at
			`, [
				sessionId,
				binding.initiating_account_id,
				tokenHash,
				expiresAt,
				userAgent,
				externalIdentity.rows[0].identity_id,
			]);
			await client.query(`UPDATE hub.sessions SET revoked_at = clock_timestamp() WHERE id = $1`, [currentSessionId]);
			await client.query(`DELETE FROM hub.character_leases WHERE session_id = $1`, [currentSessionId]);
			await client.query(`DELETE FROM hub.dm_workspace_leases WHERE session_id = $1`, [currentSessionId]);
			await client.query("COMMIT");
			return {
				account: getAccount(account.rows[0]),
				identity: getExternalIdentity(updatedIdentity.rows[0]),
				session: getSession(inserted.rows[0]),
				revokedSessionIds: [currentSessionId],
			};
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pCreateOAuthLinkTransaction ({
		accountId,
		sessionId,
		transaction,
		idempotencyKey,
	}) {
		if (
			!(transaction?.expiresAt instanceof Date)
			|| transaction.expiresAt <= new Date()
			|| transaction.expiresAt > new Date(Date.now() + 5 * 60_000)
		) throw new TypeError(`OAuth link transaction expiry must be within five minutes.`);
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const prior = await this._pLockCommand({client, accountId, idempotencyKey});
			if (prior) {
				const existing = await client.query(`
					SELECT *
					FROM hub.oauth_transactions
					WHERE id = $1 AND consumed_at IS NULL AND expires_at > clock_timestamp()
				`, [prior.transactionId]);
				if (!existing.rowCount) {
					throw new HubStoreError("IDEMPOTENCY_RESULT_GONE", `The prior link intent is no longer available.`, {status: 410});
				}
				await client.query("COMMIT");
				return {transaction: getOAuthTransaction(existing.rows[0])};
			}
			const account = await client.query(`
				SELECT id
				FROM hub.accounts
				WHERE id = $1 AND status = 'active'
				FOR UPDATE
			`, [accountId]);
			if (!account.rowCount) {
				throw new HubStoreError("ACCOUNT_UNAVAILABLE", `Account is unavailable.`, {status: 403});
			}
			await client.query(`
				SELECT id
				FROM hub.external_identities
				WHERE account_id = $1
				ORDER BY provider, provider_subject, id
				FOR UPDATE
			`, [accountId]);
			const session = await client.query(`
				SELECT id
				FROM hub.sessions
				WHERE id = $1
					AND account_id = $2
					AND revoked_at IS NULL
					AND expires_at > clock_timestamp()
					AND authenticated_via_identity_id IS NOT NULL
					AND recent_reauthenticated_at >= clock_timestamp() - interval '5 minutes'
					AND recent_reauthenticated_at <= clock_timestamp()
				FOR UPDATE
			`, [sessionId, accountId]);
			if (!session.rowCount) {
				throw new HubStoreError("REAUTHENTICATION_REQUIRED", `Recent reauthentication is required.`, {status: 403});
			}
			const inserted = await client.query(`
				INSERT INTO hub.oauth_transactions (
					id, state_hash, provider, operation,
					initiating_account_id, initiating_session_id,
					redirect_uri, return_to, pkce_verifier, oidc_nonce, expires_at
				)
				VALUES (
					$1, decode($2, 'hex'), $3, 'link',
					$4, $5, $6, $7, $8, $9, $10
				)
				RETURNING *
			`, [
				transaction.id,
				transaction.stateHash,
				transaction.provider,
				accountId,
				sessionId,
				transaction.redirectUri,
				transaction.returnTo,
				transaction.pkceVerifier,
				transaction.oidcNonce,
				transaction.expiresAt,
			]);
			await this._fnBeforeSensitiveCommit?.({client, operation: "oauth.link_intent"});
			await this._pAssertReauthenticationTimestampFresh({client, accountId, sessionId});
			const response = {transactionId: inserted.rows[0].id};
			await this._pSaveReceipt({
				client,
				accountId,
				idempotencyKey,
				commandType: "identity.link_intent",
				response,
			});
			await client.query("COMMIT");
			return {transaction: getOAuthTransaction(inserted.rows[0])};
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pCompleteOAuthLink ({
		identity,
		tokenHash,
		expiresAt,
		userAgent = null,
		currentAccountId,
		currentSessionId,
		oauthTransactionId,
		availableProviders,
	}) {
		const normalizedIdentity = normalizeExternalIdentity(identity);
		const discovery = await this._pool.query(`
			SELECT initiating_account_id
			FROM hub.oauth_transactions
			WHERE id = $1
		`, [oauthTransactionId]);
		const accountId = discovery.rows[0]?.initiating_account_id;
		if (!accountId || accountId !== currentAccountId) {
			throw new HubStoreError("INVALID_OAUTH_STATE", `OAuth transaction is invalid.`, {status: 400});
		}
		const idempotencyKey = {
			key: oauthTransactionId,
			requestHash: crypto.createHash("sha256")
				.update(JSON.stringify({provider: normalizedIdentity.provider, subject: normalizedIdentity.subject}))
				.digest("hex"),
		};
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const prior = await this._pLockCommand({client, accountId, idempotencyKey});
			if (prior) {
				await client.query("COMMIT");
				return prior;
			}
			const account = await client.query(`
				SELECT id, display_name, status, deletion_requested_at, purge_after
				FROM hub.accounts
				WHERE id = $1
				FOR UPDATE
			`, [accountId]);
			if (account.rows[0]?.status !== "active") {
				throw new HubStoreError("ACCOUNT_UNAVAILABLE", `Account is unavailable.`, {status: 403});
			}
			const ownedIdentityResult = await client.query(`
				SELECT
					id AS identity_id, account_id, provider, provider_subject,
					provider_handle, provider_display_name,
					created_at AS identity_created_at, updated_at AS identity_updated_at,
					last_authenticated_at
				FROM hub.external_identities
				WHERE account_id = $1 AND provider = $2 AND provider_subject = $3
			`, [accountId, normalizedIdentity.provider, normalizedIdentity.subject]);
			const ownedIdentity = ownedIdentityResult.rows[0];
			let subjectIdentity = ownedIdentity ? {rowCount: 1, rows: [ownedIdentity]} : null;
			if (!subjectIdentity) {
				await client.query(`
					SELECT pg_advisory_xact_lock(hashtextextended($1 || ':' || $2, 1))
				`, [normalizedIdentity.provider, normalizedIdentity.subject]);
				subjectIdentity = await client.query(`
					SELECT
						id AS identity_id, account_id, provider, provider_subject,
						provider_handle, provider_display_name,
						created_at AS identity_created_at, updated_at AS identity_updated_at,
						last_authenticated_at
					FROM hub.external_identities
					WHERE provider = $1 AND provider_subject = $2
					FOR UPDATE
				`, [normalizedIdentity.provider, normalizedIdentity.subject]);
			}
			if (subjectIdentity.rowCount && subjectIdentity.rows[0].account_id !== accountId) {
				throw new HubStoreError("IDENTITY_ALREADY_LINKED", `Identity is already linked.`, {status: 409});
			}
			const sessions = await client.query(`
				SELECT
					id AS session_id, account_id, user_agent, created_at, last_seen_at,
					expires_at, revoked_at, authenticated_via_identity_id,
					recent_reauthenticated_at
				FROM hub.sessions
				WHERE account_id = $1
				ORDER BY id
				FOR UPDATE
			`, [accountId]);
			const currentSession = sessions.rows.find(row => row.session_id === currentSessionId);
			const transaction = await client.query(`
				SELECT id, provider, operation, initiating_account_id, initiating_session_id, consumed_at, expires_at
				FROM hub.oauth_transactions
				WHERE id = $1
				FOR UPDATE
			`, [oauthTransactionId]);
			const binding = transaction.rows[0];
			if (
				!binding
				|| binding.provider !== normalizedIdentity.provider
				|| binding.operation !== "link"
				|| !binding.consumed_at
				|| binding.expires_at <= new Date()
				|| binding.initiating_account_id !== accountId
				|| binding.initiating_session_id !== currentSessionId
				|| !currentSession
				|| currentSession.revoked_at
				|| currentSession.expires_at <= new Date()
				|| !currentSession.authenticated_via_identity_id
				|| currentSession.recent_reauthenticated_at == null
				|| !availableProviders.includes(normalizedIdentity.provider)
			) throw new HubStoreError("INVALID_OAUTH_STATE", `OAuth transaction is invalid.`, {status: 400});
			await this._fnBeforeSensitiveCommit?.({client, operation: "oauth.link"});
			await this._pAssertReauthenticationTimestampFresh({client, accountId, sessionId: currentSessionId});
			if (!availableProviders.includes(normalizedIdentity.provider)) {
				throw new HubStoreError("AUTH_PROVIDER_UNAVAILABLE", `Authentication provider is unavailable.`, {status: 503});
			}
			let linkedIdentity;
			const isNewIdentity = !subjectIdentity.rowCount;
			if (isNewIdentity) {
				const insertedIdentity = await client.query(`
					INSERT INTO hub.external_identities (
						id, account_id, provider, provider_subject,
						provider_handle, provider_display_name, last_authenticated_at
					)
					VALUES ($1, $2, $3, $4, $5, $6, clock_timestamp())
					RETURNING
						id AS identity_id, account_id, provider, provider_subject,
						provider_handle, provider_display_name,
						created_at AS identity_created_at, updated_at AS identity_updated_at,
						last_authenticated_at
				`, [
					crypto.randomUUID(),
					accountId,
					normalizedIdentity.provider,
					normalizedIdentity.subject,
					normalizedIdentity.handle,
					normalizedIdentity.displayName,
				]);
				linkedIdentity = getExternalIdentity(insertedIdentity.rows[0]);
				await this._pAppendAudit({
					client,
					actorAccountId: accountId,
					action: "identity.linked",
					targetType: "external_identity",
					targetId: linkedIdentity.id,
					details: {provider: linkedIdentity.provider},
				});
			} else {
				linkedIdentity = getExternalIdentity(subjectIdentity.rows[0]);
			}
			const revoked = await client.query(`
				UPDATE hub.sessions
				SET revoked_at = COALESCE(revoked_at, clock_timestamp())
				WHERE account_id = $1 AND revoked_at IS NULL
				RETURNING id
			`, [accountId]);
			const revokedSessionIds = revoked.rows.map(row => row.id);
			if (revokedSessionIds.length) {
				await client.query(`DELETE FROM hub.character_leases WHERE session_id = ANY($1::uuid[])`, [revokedSessionIds]);
				await client.query(`DELETE FROM hub.dm_workspace_leases WHERE session_id = ANY($1::uuid[])`, [revokedSessionIds]);
			}
			const insertedSession = await client.query(`
				INSERT INTO hub.sessions (
					id, account_id, token_hash, expires_at, user_agent,
					authenticated_via_identity_id, recent_reauthenticated_at
				)
				VALUES ($1, $2, decode($3, 'hex'), $4, $5, $6, clock_timestamp())
				RETURNING
					id AS session_id, account_id, user_agent, created_at, last_seen_at,
					expires_at, revoked_at, authenticated_via_identity_id,
					recent_reauthenticated_at
			`, [
				crypto.randomUUID(),
				accountId,
				tokenHash,
				expiresAt,
				userAgent,
				linkedIdentity.id,
			]);
			const response = JSON.parse(JSON.stringify({
				account: getAccount(account.rows[0]),
				identity: linkedIdentity,
				session: getSession(insertedSession.rows[0]),
				revokedSessionIds,
			}));
			await this._pSaveReceipt({
				client,
				accountId,
				idempotencyKey,
				commandType: "identity.link",
				response,
			});
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pUnlinkExternalIdentity ({
		accountId,
		currentSessionId,
		identityId,
		tokenHash,
		expiresAt,
		userAgent = null,
		idempotencyKey,
		retentionRequiredProviders,
		availableProviders,
	}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const prior = await this._pLockCommand({client, accountId, idempotencyKey});
			if (prior) {
				await client.query("COMMIT");
				return prior;
			}
			const account = await client.query(`
				SELECT id, display_name, status, deletion_requested_at, purge_after
				FROM hub.accounts
				WHERE id = $1
				FOR UPDATE
			`, [accountId]);
			const identities = await client.query(`
				SELECT
					id AS identity_id, account_id, provider, provider_subject,
					provider_handle, provider_display_name,
					created_at AS identity_created_at, updated_at AS identity_updated_at,
					last_authenticated_at
				FROM hub.external_identities
				WHERE account_id = $1
				ORDER BY provider, provider_subject, id
				FOR UPDATE
			`, [accountId]);
			const sessions = await client.query(`
				SELECT
					id AS session_id, account_id, user_agent, created_at, last_seen_at,
					expires_at, revoked_at, authenticated_via_identity_id,
					recent_reauthenticated_at
				FROM hub.sessions
				WHERE account_id = $1
				ORDER BY id
				FOR UPDATE
			`, [accountId]);
			const currentSession = sessions.rows.find(row => row.session_id === currentSessionId);
			const identity = identities.rows.find(row => row.identity_id === identityId);
			if (!identity) {
				throw new HubStoreError("IDENTITY_NOT_FOUND", `Identity was not found.`, {status: 404});
			}
			if (
				!currentSession
				|| currentSession.revoked_at
				|| currentSession.expires_at <= new Date()
				|| !currentSession.authenticated_via_identity_id
				|| currentSession.recent_reauthenticated_at == null
			) {
				throw new HubStoreError("REAUTHENTICATION_REQUIRED", `Recent reauthentication is required.`, {status: 403});
			}
			await this._pAssertReauthenticationTimestampFresh({client, accountId, sessionId: currentSessionId});
			const externalIdentities = identities.rows.map(getExternalIdentity);
			const blocked = getIdentityUnlinkBlock({
				accountStatus: account.rows[0]?.status,
				identities: externalIdentities,
				identityId,
				reauthenticatedIdentityId: currentSession.authenticated_via_identity_id,
				retentionRequiredProviders,
				availableProviders,
			});
			if (blocked) {
				const status = blocked === "ACCOUNT_LIFECYCLE_BLOCKED" ? 403 : 409;
				throw new HubStoreError(blocked, `Identity cannot be unlinked.`, {status});
			}
			await this._fnBeforeSensitiveCommit?.({client, operation: "identity.unlink"});
			await this._pAssertReauthenticationTimestampFresh({client, accountId, sessionId: currentSessionId});
			await this._pAppendAudit({
				client,
				actorAccountId: accountId,
				action: "identity.unlinked",
				targetType: "external_identity",
				targetId: identityId,
				details: {provider: identity.provider},
			});
			await client.query(`DELETE FROM hub.external_identities WHERE id = $1 AND account_id = $2`, [identityId, accountId]);
			const revoked = await client.query(`
				UPDATE hub.sessions
				SET revoked_at = COALESCE(revoked_at, clock_timestamp())
				WHERE account_id = $1 AND revoked_at IS NULL
				RETURNING id
			`, [accountId]);
			const revokedSessionIds = revoked.rows.map(row => row.id);
			if (revokedSessionIds.length) {
				await client.query(`DELETE FROM hub.character_leases WHERE session_id = ANY($1::uuid[])`, [revokedSessionIds]);
				await client.query(`DELETE FROM hub.dm_workspace_leases WHERE session_id = ANY($1::uuid[])`, [revokedSessionIds]);
			}
			const insertedSession = await client.query(`
				INSERT INTO hub.sessions (
					id, account_id, token_hash, expires_at, user_agent,
					authenticated_via_identity_id, recent_reauthenticated_at
				)
				VALUES ($1, $2, decode($3, 'hex'), $4, $5, $6, clock_timestamp())
				RETURNING
					id AS session_id, account_id, user_agent, created_at, last_seen_at,
					expires_at, revoked_at, authenticated_via_identity_id,
					recent_reauthenticated_at
			`, [
				crypto.randomUUID(),
				accountId,
				tokenHash,
				expiresAt,
				userAgent,
				currentSession.authenticated_via_identity_id,
			]);
			const remainingIdentities = externalIdentities
				.filter(candidate => candidate.id !== identityId)
				.map(({subject: _subject, accountId: _accountId, ...candidate}) => candidate);
			const response = JSON.parse(JSON.stringify({
				ok: true,
				unlinkedIdentityId: identityId,
				unlinkedProvider: identity.provider,
				session: getSession(insertedSession.rows[0]),
				revokedSessionIds,
				identities: remainingIdentities,
				otherDevicesSignedOut: revokedSessionIds.some(id => id !== currentSessionId),
			}));
			await this._pSaveReceipt({
				client,
				accountId,
				idempotencyKey,
				commandType: "identity.unlink",
				response,
			});
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pListExternalIdentities ({accountId}) {
		const account = await this._pool.query(`SELECT id FROM hub.accounts WHERE id = $1`, [accountId]);
		if (!account.rows[0]) throw new HubStoreError("ACCOUNT_NOT_FOUND");
		const result = await this._pool.query(`
			SELECT
				id AS identity_id, account_id, provider, provider_subject,
				provider_handle, provider_display_name,
				created_at AS identity_created_at, updated_at AS identity_updated_at,
				last_authenticated_at
			FROM hub.external_identities
			WHERE account_id = $1
			ORDER BY created_at, id
		`, [accountId]);
		return result.rows.map(getExternalIdentity);
	}

	async pGetCompletedOAuthLink ({oauthTransactionId, provider, redirectUri}) {
		const result = await this._pool.query(`
			SELECT receipt.response, transaction.return_to
			FROM hub.oauth_transactions transaction
			JOIN hub.command_receipts receipt
				ON receipt.actor_account_id = transaction.initiating_account_id
				AND receipt.idempotency_key = transaction.id::text
				AND receipt.command_type = 'identity.link'
				AND receipt.expires_at > clock_timestamp()
			JOIN hub.sessions replacement
				ON replacement.id = (receipt.response->'session'->>'id')::uuid
				AND replacement.account_id = transaction.initiating_account_id
				AND replacement.revoked_at IS NULL
				AND replacement.expires_at > clock_timestamp()
			WHERE transaction.id = $1
				AND transaction.operation = 'link'
				AND transaction.provider = $2
				AND transaction.redirect_uri = $3
				AND transaction.consumed_at IS NOT NULL
				AND transaction.expires_at > clock_timestamp()
		`, [oauthTransactionId, provider, redirectUri]);
		return result.rowCount
			? {...result.rows[0].response, returnTo: result.rows[0].return_to}
			: null;
	}

	async pGetIdentityUnlinkRecovery ({tokenHash, idempotencyKey}) {
		const normalized = this._normalizeIdempotencyKey(idempotencyKey);
		const result = await this._pool.query(`
			SELECT
				session.id AS session_id, session.account_id, session.user_agent,
				session.created_at, session.last_seen_at, session.expires_at,
				session.revoked_at, session.authenticated_via_identity_id,
				session.recent_reauthenticated_at,
				account.id, account.display_name, account.status,
				account.deletion_requested_at, account.purge_after,
				receipt.response
			FROM hub.sessions session
			JOIN hub.accounts account
				ON account.id = session.account_id
				AND account.status = 'active'
			JOIN hub.command_receipts receipt
				ON receipt.actor_account_id = session.account_id
				AND receipt.idempotency_key = $2
				AND receipt.request_hash = $3
				AND receipt.command_type = 'identity.unlink'
				AND receipt.expires_at > clock_timestamp()
			JOIN hub.sessions replacement
				ON replacement.id = (receipt.response->'session'->>'id')::uuid
				AND replacement.account_id = session.account_id
				AND replacement.revoked_at IS NULL
				AND replacement.expires_at > clock_timestamp()
			WHERE session.token_hash = decode($1, 'hex')
				AND session.revoked_at IS NOT NULL
				AND session.expires_at > clock_timestamp()
				AND receipt.response->'revokedSessionIds' ? session.id::text
		`, [tokenHash, normalized.key, normalized.requestHash]);
		if (!result.rowCount) return null;
		return {
			account: getAccount(result.rows[0]),
			session: getSession(result.rows[0]),
			replacementSession: result.rows[0].response.session,
		};
	}

	async pCreateOAuthTransaction ({
		id,
		stateHash,
		provider,
		operation,
		initiatingAccountId = null,
		initiatingSessionId = null,
		redirectUri,
		returnTo,
		pkceVerifier = null,
		oidcNonce = null,
		inviteContextId = null,
		expiresAt = null,
		ttlSeconds = null,
	}) {
		if (expiresAt != null && ttlSeconds != null) throw new TypeError(`OAuth transaction requires one expiry source.`);
		if (ttlSeconds != null && (!Number.isInteger(ttlSeconds) || ttlSeconds < 1 || ttlSeconds > 600)) {
			throw new TypeError(`OAuth transaction TTL must be between 1 and 600 seconds.`);
		}
		if (expiresAt == null && ttlSeconds == null) throw new TypeError(`OAuth transaction expiry is required.`);
		const result = await this._pool.query(`
			WITH bound_session AS (
				SELECT session.id
				FROM hub.sessions session
				JOIN hub.accounts account ON account.id = session.account_id
				WHERE session.id = $6
					AND session.account_id = $5
					AND session.revoked_at IS NULL
					AND session.expires_at > now()
					AND (
						account.status = 'active'
						OR ($4 = 'reauthenticate' AND account.status = 'deletion_requested')
					)
				FOR UPDATE OF session
			)
			INSERT INTO hub.oauth_transactions (
				id, state_hash, provider, operation,
				initiating_account_id, initiating_session_id,
				redirect_uri, return_to, pkce_verifier, oidc_nonce, invite_context_id, expires_at
			)
			SELECT
				$1, decode($2, 'hex'), $3, $4, $5, $6, $7, $8, $9, $10, $11,
				COALESCE($12::timestamptz, now() + ($13::integer * interval '1 second'))
			WHERE $4 = 'sign_in' OR EXISTS (SELECT 1 FROM bound_session)
			RETURNING *
		`, [
			id,
			stateHash,
			provider,
			operation,
			initiatingAccountId,
			initiatingSessionId,
			redirectUri,
			returnTo,
			pkceVerifier,
			oidcNonce,
			inviteContextId,
			expiresAt,
			ttlSeconds,
		]);
		if (!result.rowCount) throw new HubStoreError("INVALID_OAUTH_STATE", `OAuth transaction is invalid.`, {status: 400});
		return getOAuthTransaction(result.rows[0]);
	}

	async pCreateInviteOAuthTransaction ({
		transaction,
		inviteTokenHash,
		retryTokenHash,
		contextTtlSeconds,
	}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const discovery = await client.query(`
				SELECT invite.campaign_id
				FROM hub.invites invite
				WHERE invite.token_hash = decode($1, 'hex')
			`, [inviteTokenHash]);
			if (!discovery.rowCount) {
				throw new HubStoreError("INVITE_ADMISSION_INVALID", `Invite admission is unavailable.`, {status: 403});
			}
			const campaignId = discovery.rows[0].campaign_id;
			await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 6))`, [campaignId]);
			const campaign = await client.query(`
				SELECT id, status
				FROM hub.campaigns
				WHERE id = $1
				FOR UPDATE
			`, [campaignId]);
			const inviteResult = await client.query(`
				SELECT id, expires_at
				FROM hub.invites
				WHERE token_hash = decode($1, 'hex') AND campaign_id = $2
					AND revoked_at IS NULL
					AND expires_at > now()
					AND use_count < max_uses
				FOR UPDATE
			`, [inviteTokenHash, campaignId]);
			if (!inviteResult.rowCount || campaign.rows[0]?.status !== "active") {
				throw new HubStoreError("INVITE_ADMISSION_INVALID", `Invite admission is unavailable.`, {status: 403});
			}
			if (!Number.isInteger(contextTtlSeconds) || contextTtlSeconds < 1 || contextTtlSeconds > 300) {
				throw new TypeError(`Invite context TTL must be between 1 and 300 seconds.`);
			}
			const contextId = crypto.randomUUID();
			await client.query(`
				INSERT INTO hub.invite_contexts (id, invite_id, retry_token_hash, expires_at)
				VALUES (
					$1,
					$2,
					decode($3, 'hex'),
					LEAST($4::timestamptz, now() + ($5::integer * interval '1 second'))
				)
			`, [contextId, inviteResult.rows[0].id, retryTokenHash, inviteResult.rows[0].expires_at, contextTtlSeconds]);
			const result = await client.query(`
				INSERT INTO hub.oauth_transactions (
					id, state_hash, provider, operation,
					initiating_account_id, initiating_session_id,
					redirect_uri, return_to, pkce_verifier, oidc_nonce,
					invite_context_id, expires_at
				)
				VALUES (
					$1, decode($2, 'hex'), $3, $4, $5, $6, $7, $8, $9, $10,
					$11, now() + ($12::integer * interval '1 second')
				)
				RETURNING *
			`, [
				transaction.id,
				transaction.stateHash,
				transaction.provider,
				transaction.operation,
				transaction.initiatingAccountId ?? null,
				transaction.initiatingSessionId ?? null,
				transaction.redirectUri,
				transaction.returnTo,
				transaction.pkceVerifier ?? null,
				transaction.oidcNonce ?? null,
				contextId,
				transaction.ttlSeconds,
			]);
			await client.query("COMMIT");
			return getOAuthTransaction(result.rows[0]);
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pRetryInviteOAuthTransaction ({
		transaction,
		retryTokenHash,
		nextRetryTokenHash,
		contextTtlSeconds,
		browserTransactionIds = [],
	}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const discovery = await client.query(`
				SELECT
					context.id AS context_id,
					invite.id AS invite_id,
					invite.campaign_id,
					tx.id AS transaction_id,
					tx.provider,
					tx.consumed_at AS transaction_consumed_at
				FROM hub.invite_contexts context
				JOIN hub.invites invite ON invite.id = context.invite_id
				JOIN hub.oauth_transactions tx ON tx.invite_context_id = context.id
				WHERE context.retry_token_hash = decode($1, 'hex')
			`, [retryTokenHash]);
			const discovered = discovery.rows[0];
			if (!discovered) throw new HubStoreError("INVITE_ADMISSION_INVALID", `Invite admission is unavailable.`, {status: 403});
			await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 6))`, [discovered.campaign_id]);
			const campaign = await client.query(`SELECT id, status FROM hub.campaigns WHERE id = $1 FOR UPDATE`, [discovered.campaign_id]);
			const authority = await client.query(`
				SELECT
					context.id AS context_id,
					context.expires_at AS context_expires_at,
					context.consumed_at AS context_consumed_at,
					invite.id AS invite_id,
					invite.expires_at AS invite_expires_at,
					invite.revoked_at,
					invite.max_uses,
					invite.use_count,
					tx.id AS transaction_id,
					tx.provider,
					tx.consumed_at AS transaction_consumed_at
				FROM hub.invite_contexts context
				JOIN hub.invites invite ON invite.id = context.invite_id
				JOIN hub.oauth_transactions tx ON tx.invite_context_id = context.id
				WHERE context.retry_token_hash = decode($1, 'hex')
				FOR UPDATE OF context, invite, tx
			`, [retryTokenHash]);
			const row = authority.rows[0];
			if (
				!row
				|| row.context_consumed_at
				|| row.context_expires_at <= new Date()
				|| !browserTransactionIds.includes(row.transaction_id)
				|| row.provider !== transaction.provider
				|| row.revoked_at
				|| row.invite_expires_at <= new Date()
				|| row.use_count >= row.max_uses
				|| campaign.rows[0]?.status !== "active"
				|| !Number.isInteger(contextTtlSeconds)
				|| contextTtlSeconds < 1
				|| contextTtlSeconds > 300
			) throw new HubStoreError("INVITE_ADMISSION_INVALID", `Invite admission is unavailable.`, {status: 403});
			await client.query(`DELETE FROM hub.invite_contexts WHERE id = $1`, [row.context_id]);
			const contextId = crypto.randomUUID();
			await client.query(`
				INSERT INTO hub.invite_contexts (id, invite_id, retry_token_hash, expires_at)
				VALUES (
					$1, $2, decode($3, 'hex'),
					LEAST($4::timestamptz, now() + ($5::integer * interval '1 second'))
				)
			`, [contextId, row.invite_id, nextRetryTokenHash, row.invite_expires_at, contextTtlSeconds]);
			const result = await client.query(`
				INSERT INTO hub.oauth_transactions (
					id, state_hash, provider, operation,
					redirect_uri, return_to, pkce_verifier, oidc_nonce,
					invite_context_id, expires_at
				)
				VALUES (
					$1, decode($2, 'hex'), $3, 'sign_in', $4, $5, $6, $7,
					$8, now() + ($9::integer * interval '1 second')
				)
				RETURNING *
			`, [
				transaction.id,
				transaction.stateHash,
				transaction.provider,
				transaction.redirectUri,
				transaction.returnTo,
				transaction.pkceVerifier ?? null,
				transaction.oidcNonce ?? null,
				contextId,
				transaction.ttlSeconds,
			]);
			await client.query("COMMIT");
			return {
				transaction: getOAuthTransaction(result.rows[0]),
				replacedTransactionId: row.transaction_id,
			};
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pConsumeOAuthTransaction ({
		id,
		stateHash,
		provider,
		operation,
		redirectUri,
	}) {
		if (
			id != null
			&& (typeof id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))
		) {
			throw new HubStoreError("INVALID_OAUTH_STATE", `OAuth transaction is invalid.`, {status: 400});
		}
		const result = await this._pool.query(`
			WITH candidate AS (
				SELECT *
				FROM hub.oauth_transactions
				WHERE id = $1
					AND state_hash = decode($2, 'hex')
					AND provider = $3
					AND ($4::text IS NULL OR operation = $4)
					AND redirect_uri = $5
					AND consumed_at IS NULL
					AND expires_at > now()
				FOR UPDATE
			),
			consumed AS (
				UPDATE hub.oauth_transactions tx
				SET state_hash = NULL,
					pkce_verifier = NULL,
					oidc_nonce = NULL,
					consumed_at = now()
				FROM candidate
				WHERE tx.id = candidate.id
				RETURNING candidate.*
			)
			SELECT * FROM consumed
		`, [id, stateHash, provider, operation, redirectUri]);
		if (!result.rowCount) throw new HubStoreError("INVALID_OAUTH_STATE", `OAuth transaction is invalid.`, {status: 400});
		return getOAuthTransaction(result.rows[0]);
	}

	async pDeleteExpiredOAuthTransactions ({limit = 1_000} = {}) {
		const result = await this._pool.query(`
			DELETE FROM hub.oauth_transactions
			WHERE ctid IN (
				SELECT tx.ctid
				FROM hub.oauth_transactions tx
				LEFT JOIN hub.invite_contexts context ON context.id = tx.invite_context_id
				WHERE tx.expires_at <= now()
					OR (
						tx.consumed_at IS NOT NULL
						AND context.id IS NOT NULL
						AND (
							context.consumed_at IS NOT NULL
							OR context.expires_at <= now()
						)
					)
				ORDER BY tx.expires_at, tx.id
				LIMIT $1
			)
		`, [limit]);
		return result.rowCount;
	}

	async pDeleteExpiredInviteContexts ({limit = 1_000} = {}) {
		const result = await this._pool.query(`
			DELETE FROM hub.invite_contexts
			WHERE ctid IN (
				SELECT ctid
				FROM hub.invite_contexts
				WHERE expires_at <= now() OR consumed_at IS NOT NULL
				ORDER BY expires_at, id
				LIMIT $1
			)
		`, [limit]);
		return result.rowCount;
	}

	async pCreateSession ({
		accountId,
		tokenHash,
		expiresAt,
		userAgent = null,
		authenticatedViaIdentityId = null,
		recentReauthenticatedAt = null,
	}) {
		const id = crypto.randomUUID();
		const result = await this._pool.query(`
			INSERT INTO hub.sessions (
				id, account_id, token_hash, expires_at, user_agent,
				authenticated_via_identity_id, recent_reauthenticated_at
			)
			VALUES ($1, $2, decode($3, 'hex'), $4, $5, $6, $7)
			RETURNING
				id AS session_id, account_id, user_agent, created_at, last_seen_at,
				expires_at, revoked_at, authenticated_via_identity_id,
				recent_reauthenticated_at
		`, [
			id,
			accountId,
			tokenHash,
			expiresAt,
			userAgent,
			authenticatedViaIdentityId,
			recentReauthenticatedAt,
		]);
		return getSession(result.rows[0]);
	}

	async pGetSessionByTokenHash ({tokenHash}) {
		const result = await this._pool.query(`
			SELECT
				s.id AS session_id,
				s.account_id,
				s.user_agent,
				s.created_at,
				s.last_seen_at,
				s.expires_at,
				s.revoked_at,
				s.authenticated_via_identity_id,
				s.recent_reauthenticated_at,
				a.id,
				a.display_name,
				a.status,
				a.deletion_requested_at,
				a.purge_after
			FROM hub.sessions s
			JOIN hub.accounts a ON a.id = s.account_id
			WHERE s.token_hash = decode($1, 'hex')
				AND s.revoked_at IS NULL
				AND s.expires_at > now()
				AND a.status IN ('active', 'deletion_requested')
		`, [tokenHash]);
		if (!result.rowCount) return null;
		if (new Date(result.rows[0].last_seen_at).getTime() < Date.now() - 60_000) {
			void this._pool.query(`
				UPDATE hub.sessions
				SET last_seen_at = now()
				WHERE id = $1 AND last_seen_at < now() - interval '1 minute'
			`, [result.rows[0].session_id]).catch(error => this._fnOnPoolError(error));
		}
		return {
			session: getSession(result.rows[0]),
			account: getAccount(result.rows[0]),
		};
	}

	async pGetSessionById ({sessionId}) {
		const result = await this._pool.query(`
			SELECT
				s.id AS session_id, s.account_id, s.user_agent, s.created_at, s.last_seen_at, s.expires_at, s.revoked_at,
				s.authenticated_via_identity_id, s.recent_reauthenticated_at,
				a.id, a.display_name, a.status, a.deletion_requested_at, a.purge_after
			FROM hub.sessions s
			JOIN hub.accounts a ON a.id = s.account_id
			WHERE s.id = $1 AND s.revoked_at IS NULL AND s.expires_at > now()
				AND a.status IN ('active', 'deletion_requested')
		`, [sessionId]);
		if (!result.rowCount) return null;
		return {session: getSession(result.rows[0]), account: getAccount(result.rows[0])};
	}

	async pRevokeSession ({sessionId}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const result = await client.query(`
				UPDATE hub.sessions
				SET revoked_at = now()
				WHERE id = $1 AND revoked_at IS NULL
			`, [sessionId]);
			await client.query(`DELETE FROM hub.character_leases WHERE session_id = $1`, [sessionId]);
			await client.query(`DELETE FROM hub.dm_workspace_leases WHERE session_id = $1`, [sessionId]);
			await client.query("COMMIT");
			return result.rowCount > 0;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pListSessions ({accountId, currentSessionId = null}) {
		const result = await this._pool.query(`
				SELECT
					id AS session_id, account_id, user_agent, created_at, last_seen_at,
					expires_at, revoked_at, authenticated_via_identity_id,
					recent_reauthenticated_at
				FROM hub.sessions
				WHERE account_id = $1
				ORDER BY created_at DESC, id
			`, [accountId]);
		return result.rows.map(row => ({...getSession(row), isCurrent: row.session_id === currentSessionId}));
	}

	async pRevokeAccountSession ({accountId, sessionId, idempotencyKey}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const prior = await this._pLockCommand({client, accountId, idempotencyKey});
			if (prior) {
				await client.query("COMMIT");
				return prior;
			}
			const result = await client.query(`
					UPDATE hub.sessions
					SET revoked_at = COALESCE(revoked_at, now())
					WHERE id = $1 AND account_id = $2
					RETURNING id
				`, [sessionId, accountId]);
			if (!result.rowCount) throw new HubStoreError("SESSION_NOT_FOUND", `Session was not found.`, {status: 404});
			await client.query(`DELETE FROM hub.character_leases WHERE session_id = $1`, [sessionId]);
			await client.query(`DELETE FROM hub.dm_workspace_leases WHERE session_id = $1`, [sessionId]);
			const response = {ok: true, revokedSessionIds: [sessionId]};
			await this._pAppendAudit({client, actorAccountId: accountId, action: "session.revoked", targetType: "session", targetId: sessionId});
			await this._pSaveReceipt({client, accountId, idempotencyKey, commandType: "session.revoke", response});
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pRevokeOtherSessions ({accountId, currentSessionId, idempotencyKey}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const prior = await this._pLockCommand({client, accountId, idempotencyKey});
			if (prior) {
				await client.query("COMMIT");
				return prior;
			}
			const result = await client.query(`
					UPDATE hub.sessions
					SET revoked_at = COALESCE(revoked_at, now())
					WHERE account_id = $1 AND id <> $2 AND revoked_at IS NULL
					RETURNING id
				`, [accountId, currentSessionId]);
			const revokedSessionIds = result.rows.map(row => row.id);
			if (revokedSessionIds.length) {
				await client.query(`DELETE FROM hub.character_leases WHERE session_id = ANY($1::uuid[])`, [revokedSessionIds]);
				await client.query(`DELETE FROM hub.dm_workspace_leases WHERE session_id = ANY($1::uuid[])`, [revokedSessionIds]);
			}
			const response = {ok: true, revokedSessionIds};
			await this._pAppendAudit({client, actorAccountId: accountId, action: "session.revoked_others", targetType: "account", targetId: accountId, details: {count: revokedSessionIds.length}});
			await this._pSaveReceipt({client, accountId, idempotencyKey, commandType: "session.revoke_others", response});
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async _pLockOperatorNamespace (client) {
		await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 9))`, ["account-entitlements"]);
	}

	async _pLockEntitlementRows ({client, accountIds = null}) {
		const result = await client.query(`
			SELECT *
			FROM hub.account_entitlements
			WHERE ($1::uuid[] IS NULL OR account_id = ANY($1::uuid[]))
			ORDER BY account_id, entitlement_name, granted_at, id
			FOR UPDATE
		`, [accountIds]);
		return result.rows;
	}

	async _pAssertFreshOperatorAuthority ({
		client,
		accountId,
		sessionId,
		lockedEntitlements,
		targetAccountId = null,
		isLockAllAccounts = false,
	}) {
		const isOperator = lockedEntitlements.some(row => (
			row.account_id === accountId
			&& row.entitlement_name === PLATFORM_OPERATE_ENTITLEMENT
			&& row.revoked_at == null
		));
		if (!isOperator) throw new HubStoreError("NOT_FOUND", `Resource was not found.`, {status: 404});
		const accounts = await client.query(`
			SELECT id, display_name, status, deletion_requested_at, purge_after
			FROM hub.accounts
			WHERE (
				$1::boolean
				OR id = ANY($2::uuid[])
			)
				AND status <> 'deleted'
			ORDER BY id
			FOR UPDATE
		`, [isLockAllAccounts, [...new Set([accountId, targetAccountId].filter(Boolean))].sort()]);
		const byId = new Map(accounts.rows.map(row => [row.id, row]));
		if (byId.get(accountId)?.status !== "active") {
			throw new HubStoreError("NOT_FOUND", `Resource was not found.`, {status: 404});
		}
		const sessionIdentity = await client.query(`
			SELECT authenticated_via_identity_id
			FROM hub.sessions
			WHERE id = $1 AND account_id = $2
		`, [sessionId, accountId]);
		const identityId = sessionIdentity.rows[0]?.authenticated_via_identity_id;
		if (identityId) {
			await client.query(`
				SELECT id
				FROM hub.external_identities
				WHERE id = $1 AND account_id = $2
				FOR UPDATE
			`, [identityId, accountId]);
		}
		const session = await client.query(`
			SELECT id
			FROM hub.sessions
			WHERE id = $1
				AND account_id = $2
				AND revoked_at IS NULL
				AND expires_at > clock_timestamp()
				AND authenticated_via_identity_id IS NOT NULL
				AND recent_reauthenticated_at >= clock_timestamp() - interval '5 minutes'
				AND recent_reauthenticated_at <= clock_timestamp()
			FOR UPDATE
		`, [sessionId, accountId]);
		if (!session.rowCount) {
			throw new HubStoreError("REAUTHENTICATION_REQUIRED", `Recent reauthentication is required.`, {status: 403});
		}
		if (targetAccountId && !byId.has(targetAccountId)) {
			throw new HubStoreError("ACCOUNT_NOT_FOUND", `Account was not found.`, {status: 404});
		}
		return byId;
	}

	async _pAssertFreshReauthentication ({client, accountId, sessionId}) {
		const account = await client.query(`
			SELECT id, display_name, status, deletion_requested_at, purge_after
			FROM hub.accounts
			WHERE id = $1
			FOR UPDATE
		`, [accountId]);
		if (!account.rowCount) throw new HubStoreError("ACCOUNT_NOT_FOUND", `Account was not found.`, {status: 404});
		const sessionIdentity = await client.query(`
			SELECT authenticated_via_identity_id
			FROM hub.sessions
			WHERE id = $1 AND account_id = $2
		`, [sessionId, accountId]);
		const identityId = sessionIdentity.rows[0]?.authenticated_via_identity_id;
		if (identityId) {
			await client.query(`
				SELECT id
				FROM hub.external_identities
				WHERE id = $1 AND account_id = $2
				FOR UPDATE
			`, [identityId, accountId]);
		}
		const session = await client.query(`
			SELECT id
			FROM hub.sessions
			WHERE id = $1
				AND account_id = $2
				AND revoked_at IS NULL
				AND expires_at > clock_timestamp()
				AND authenticated_via_identity_id IS NOT NULL
				AND recent_reauthenticated_at >= clock_timestamp() - interval '5 minutes'
				AND recent_reauthenticated_at <= clock_timestamp()
			FOR UPDATE
		`, [sessionId, accountId]);
		if (!session.rowCount) {
			throw new HubStoreError("REAUTHENTICATION_REQUIRED", `Recent reauthentication is required.`, {status: 403});
		}
		return getAccount(account.rows[0]);
	}

	async _pAssertReauthenticationTimestampFresh ({client, accountId, sessionId}) {
		const result = await client.query(`
			SELECT 1
			FROM hub.sessions session
			JOIN hub.external_identities identity
				ON identity.id = session.authenticated_via_identity_id
				AND identity.account_id = session.account_id
			WHERE session.id = $1
				AND session.account_id = $2
				AND session.expires_at > clock_timestamp()
				AND session.recent_reauthenticated_at >= clock_timestamp() - interval '5 minutes'
				AND session.recent_reauthenticated_at <= clock_timestamp()
		`, [sessionId, accountId]);
		if (!result.rowCount) {
			throw new HubStoreError("REAUTHENTICATION_REQUIRED", `Recent reauthentication is required.`, {status: 403});
		}
	}

	async pGetOwnEntitlements ({accountId}) {
		const result = await this._pool.query(`
			SELECT entitlement.entitlement_name
			FROM hub.account_entitlements entitlement
			JOIN hub.accounts account ON account.id = entitlement.account_id
			WHERE entitlement.account_id = $1
				AND entitlement.revoked_at IS NULL
				AND account.status = 'active'
			ORDER BY entitlement_name
		`, [accountId]);
		return result.rows.map(row => row.entitlement_name);
	}

	async pHasActivePlatformOperator () {
		const result = await this._pool.query(`
			SELECT EXISTS (
				SELECT 1
				FROM hub.account_entitlements entitlement
				JOIN hub.accounts account ON account.id = entitlement.account_id
				WHERE entitlement.entitlement_name = $1
					AND entitlement.revoked_at IS NULL
					AND account.status = 'active'
			) AS has_operator
		`, [PLATFORM_OPERATE_ENTITLEMENT]);
		return result.rows[0].has_operator;
	}

	async _pGetAccountEntitlementSummary ({client, accountId}) {
		const result = await client.query(`
			SELECT
				account.id,
				account.display_name,
				account.status,
				COALESCE(
					array_agg(entitlement.entitlement_name ORDER BY entitlement.entitlement_name)
						FILTER (WHERE entitlement.id IS NOT NULL),
					ARRAY[]::text[]
				) AS entitlements
			FROM hub.accounts account
			LEFT JOIN hub.account_entitlements entitlement
				ON entitlement.account_id = account.id
				AND entitlement.revoked_at IS NULL
			WHERE account.id = $1 AND account.status <> 'deleted'
			GROUP BY account.id, account.display_name, account.status
		`, [accountId]);
		if (!result.rowCount) throw new HubStoreError("ACCOUNT_NOT_FOUND", `Account was not found.`, {status: 404});
		return {
			id: result.rows[0].id,
			displayName: result.rows[0].display_name,
			status: result.rows[0].status,
			entitlements: result.rows[0].entitlements,
		};
	}

	async pReconcileConfiguredOperatorEntitlements ({accountIds, onWarning = null}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			await this._pLockOperatorNamespace(client);
			const granted = [];
			const warnings = [];
			for (const accountId of accountIds) {
				await this._pLockEntitlementRows({client, accountIds: [accountId]});
				const account = await client.query(`
					SELECT id, status
					FROM hub.accounts
					WHERE id = $1 AND status = 'active'
					FOR UPDATE
				`, [accountId]);
				if (!account.rowCount) {
					const warning = {code: "CONFIGURED_OPERATOR_ACCOUNT_NOT_FOUND", accountId};
					warnings.push(warning);
					onWarning?.(warning);
					continue;
				}
				for (const entitlementName of [CAMPAIGN_CREATE_ENTITLEMENT, PLATFORM_OPERATE_ENTITLEMENT]) {
					const inserted = await client.query(`
						INSERT INTO hub.account_entitlements (
							id, account_id, entitlement_name, source
						)
						VALUES ($1, $2, $3, 'configured_operator')
						ON CONFLICT (account_id, entitlement_name) WHERE revoked_at IS NULL DO NOTHING
						RETURNING *
					`, [crypto.randomUUID(), accountId, entitlementName]);
					if (!inserted.rowCount) continue;
					const entitlement = getAccountEntitlement(inserted.rows[0]);
					await this._pAppendAudit({
						client,
						actorAccountId: null,
						action: "account.entitlement.granted",
						targetType: "account_entitlement",
						targetId: entitlement.id,
						details: {targetAccountId: accountId, entitlementName, source: entitlement.source},
					});
					granted.push(entitlement);
				}
			}
			await client.query("COMMIT");
			return {granted, warnings};
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pListAccountEntitlements ({accountId, sessionId, targetAccountId}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			await this._pLockOperatorNamespace(client);
			const locked = await this._pLockEntitlementRows({client});
			await this._pAssertFreshOperatorAuthority({
				client,
				accountId,
				sessionId,
				lockedEntitlements: locked,
				targetAccountId,
			});
			await this._fnBeforeSensitiveCommit?.({client, operation: "entitlement.list"});
			await this._pAssertFreshOperatorAuthority({
				client,
				accountId,
				sessionId,
				lockedEntitlements: locked,
				targetAccountId,
			});
			await client.query("COMMIT");
			return {
				account: getAccount(accounts.get(targetAccountId)),
				entitlements: locked
					.filter(row => row.account_id === targetAccountId)
					.map(getAccountEntitlement),
			};
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pListOperatorAccounts ({accountId, sessionId}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			await this._pLockOperatorNamespace(client);
			const locked = await this._pLockEntitlementRows({client});
			const accounts = await this._pAssertFreshOperatorAuthority({
				client,
				accountId,
				sessionId,
				lockedEntitlements: locked,
				isLockAllAccounts: true,
			});
			await this._fnBeforeSensitiveCommit?.({client, operation: "entitlement.accounts.list"});
			await this._pAssertFreshOperatorAuthority({
				client,
				accountId,
				sessionId,
				lockedEntitlements: locked,
				isLockAllAccounts: true,
			});
			await client.query("COMMIT");
			return [...accounts.values()]
				.sort((a, b) => `${a.display_name}`.localeCompare(`${b.display_name}`) || a.id.localeCompare(b.id))
				.map(account => ({
					id: account.id,
					displayName: account.display_name,
					status: account.status,
					entitlements: ACCOUNT_ENTITLEMENT_NAMES.filter(entitlementName => locked.some(row => (
						row.account_id === account.id
						&& row.entitlement_name === entitlementName
						&& row.revoked_at == null
					))),
				}));
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pGrantAccountEntitlement ({
		accountId,
		sessionId,
		targetAccountId,
		entitlementName,
		idempotencyKey,
	}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const prior = await this._pLockCommand({client, accountId, idempotencyKey});
			await this._pLockOperatorNamespace(client);
			const locked = await this._pLockEntitlementRows({client});
			await this._pAssertFreshOperatorAuthority({
				client,
				accountId,
				sessionId,
				lockedEntitlements: locked,
				targetAccountId,
			});
			if (!isAccountEntitlementName(entitlementName)) {
				throw new HubStoreError("INVALID_ENTITLEMENT", `Account entitlement is invalid.`, {status: 400});
			}
			if (prior) {
				await client.query("COMMIT");
				return prior;
			}
			await this._fnBeforeSensitiveCommit?.({client, operation: "entitlement.grant"});
			await this._pAssertFreshOperatorAuthority({
				client,
				accountId,
				sessionId,
				lockedEntitlements: locked,
				targetAccountId,
			});
			const inserted = await client.query(`
				INSERT INTO hub.account_entitlements (
					id, account_id, entitlement_name, source, granted_by_account_id
				)
				VALUES ($1, $2, $3, 'operator', $4)
				ON CONFLICT (account_id, entitlement_name) WHERE revoked_at IS NULL DO NOTHING
				RETURNING *
			`, [crypto.randomUUID(), targetAccountId, entitlementName, accountId]);
			let entitlement;
			let changed = false;
			if (inserted.rowCount) {
				entitlement = getAccountEntitlement(inserted.rows[0]);
				changed = true;
				await this._pAppendAudit({
					client,
					actorAccountId: accountId,
					action: "account.entitlement.granted",
					targetType: "account_entitlement",
					targetId: entitlement.id,
					details: {targetAccountId, entitlementName, source: entitlement.source},
				});
			} else {
				const existing = await client.query(`
					SELECT *
					FROM hub.account_entitlements
					WHERE account_id = $1 AND entitlement_name = $2 AND revoked_at IS NULL
				`, [targetAccountId, entitlementName]);
				entitlement = getAccountEntitlement(existing.rows[0]);
			}
			const response = {
				account: await this._pGetAccountEntitlementSummary({client, accountId: targetAccountId}),
				changed,
			};
			await this._pSaveReceipt({client, accountId, idempotencyKey, commandType: "account.entitlement.grant", response});
			await this._pAssertFreshOperatorAuthority({
				client,
				accountId,
				sessionId,
				lockedEntitlements: locked,
				targetAccountId,
			});
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pRevokeAccountEntitlement ({
		accountId,
		sessionId,
		targetAccountId,
		entitlementName,
		idempotencyKey,
	}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const prior = await this._pLockCommand({client, accountId, idempotencyKey});
			await this._pLockOperatorNamespace(client);
			const locked = await this._pLockEntitlementRows({client});
			const accounts = await this._pAssertFreshOperatorAuthority({
				client,
				accountId,
				sessionId,
				lockedEntitlements: locked,
				targetAccountId,
			});
			if (!isAccountEntitlementName(entitlementName)) {
				throw new HubStoreError("INVALID_ENTITLEMENT", `Account entitlement is invalid.`, {status: 400});
			}
			if (prior) {
				await client.query("COMMIT");
				return prior;
			}
			const active = locked.find(row => (
				row.account_id === targetAccountId
				&& row.entitlement_name === entitlementName
				&& row.revoked_at == null
			));
			if (
				active
				&& entitlementName === PLATFORM_OPERATE_ENTITLEMENT
				&& accounts.get(targetAccountId)?.status === "active"
				&& locked.filter(row => (
					row.entitlement_name === PLATFORM_OPERATE_ENTITLEMENT
					&& row.revoked_at == null
				)).length <= 1
			) throw new HubStoreError("LAST_OPERATOR_PROTECTED", `The final platform operator cannot be removed.`, {status: 409});
			await this._fnBeforeSensitiveCommit?.({client, operation: "entitlement.revoke"});
			await this._pAssertFreshOperatorAuthority({
				client,
				accountId,
				sessionId,
				lockedEntitlements: locked,
				targetAccountId,
			});
			let changed = false;
			if (active) {
				await client.query(`
					UPDATE hub.account_entitlements
					SET revoked_at = now(), revoked_by_account_id = $2, updated_at = now()
					WHERE id = $1 AND revoked_at IS NULL
				`, [active.id, accountId]);
				changed = true;
				await this._pAppendAudit({
					client,
					actorAccountId: accountId,
					action: "account.entitlement.revoked",
					targetType: "account_entitlement",
					targetId: active.id,
					details: {targetAccountId, entitlementName},
				});
			}
			const response = {
				account: await this._pGetAccountEntitlementSummary({client, accountId: targetAccountId}),
				changed,
			};
			await this._pSaveReceipt({client, accountId, idempotencyKey, commandType: "account.entitlement.revoke", response});
			await this._pAssertFreshOperatorAuthority({
				client,
				accountId,
				sessionId,
				lockedEntitlements: locked,
				targetAccountId,
			});
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			if (error?.code === "23514" && /platform operator/i.test(error.message || "")) {
				throw new HubStoreError("LAST_OPERATOR_PROTECTED", `The final platform operator cannot be removed.`, {status: 409});
			}
			throw error;
		} finally {
			client.release();
		}
	}

	async pCreateCampaign ({accountId, name, idempotencyKey}) {
		const normalizedIdempotency = this._normalizeIdempotencyKey(idempotencyKey);
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			await client.query(`
				SELECT pg_advisory_xact_lock(hashtextextended($1 || ':' || $2, 0))
			`, [accountId, normalizedIdempotency.key]);
			await client.query(`
				DELETE FROM hub.command_receipts
				WHERE actor_account_id = $1 AND idempotency_key = $2 AND expires_at <= now()
			`, [accountId, normalizedIdempotency.key]);
			const prior = await client.query(`
				SELECT response, request_hash
				FROM hub.command_receipts
				WHERE actor_account_id = $1 AND idempotency_key = $2
				FOR UPDATE
			`, [accountId, normalizedIdempotency.key]);
			if (prior.rowCount) {
				if (prior.rows[0].request_hash !== normalizedIdempotency.requestHash) {
					throw new HubStoreError("IDEMPOTENCY_KEY_REUSED", `Idempotency key was reused with a different request.`, {status: 409});
				}
				await client.query("COMMIT");
				return prior.rows[0].response;
			}
			if (this._isAccountEntitlementsEnabled) {
				const entitlement = await client.query(`
					SELECT id
					FROM hub.account_entitlements
					WHERE account_id = $1
						AND entitlement_name = $2
						AND revoked_at IS NULL
					FOR SHARE
				`, [accountId, CAMPAIGN_CREATE_ENTITLEMENT]);
				if (!entitlement.rowCount) {
					throw new HubStoreError("CAMPAIGN_CREATE_NOT_ENTITLED", `Account cannot create campaigns.`, {status: 403});
				}
			}

			const campaignId = crypto.randomUUID();
			const membershipId = crypto.randomUUID();
			const auditId = crypto.randomUUID();
			const eventId = crypto.randomUUID();
			const campaignResult = await client.query(`
				INSERT INTO hub.campaigns (id, owner_account_id, name, next_event_sequence)
				VALUES ($1, $2, $3, 2)
				RETURNING id, owner_account_id, name, status, created_at
			`, [campaignId, accountId, name]);
			const membershipResult = await client.query(`
				INSERT INTO hub.memberships (id, campaign_id, account_id, role, status)
				VALUES ($1, $2, $3, 'dm', 'active')
				RETURNING id, campaign_id, account_id, role, status
			`, [membershipId, campaignId, accountId]);
			await client.query(`
				INSERT INTO hub.audit_entries (
					id, campaign_id, actor_account_id, action, target_type, target_id
				) VALUES ($1, $2, $3, 'campaign.created', 'campaign', $2)
			`, [auditId, campaignId, accountId]);
			await client.query(`
				INSERT INTO hub.domain_events (
					id, campaign_id, sequence, event_type, actor_account_id,
					aggregate_type, aggregate_id, visibility, payload
				) VALUES (
					$1, $2, 1, 'campaign.created', $3,
					'campaign', $2, 'all_members', jsonb_build_object('name', $4::text)
				)
			`, [eventId, campaignId, accountId, name]);
			await client.query(`
				INSERT INTO hub.outbox_entries (event_id, campaign_id)
				VALUES ($1, $2)
			`, [eventId, campaignId]);

			const campaign = campaignResult.rows[0];
			const membership = membershipResult.rows[0];
			const response = {
				campaign: {
					id: campaign.id,
					ownerAccountId: campaign.owner_account_id,
					name: campaign.name,
					status: campaign.status,
					createdAt: campaign.created_at,
				},
				membership: {
					id: membership.id,
					campaignId: membership.campaign_id,
					accountId: membership.account_id,
					role: membership.role,
					status: membership.status,
				},
			};
			await client.query(`
				INSERT INTO hub.command_receipts (
					actor_account_id, idempotency_key, request_hash, command_type, response
				) VALUES ($1, $2, $3, 'campaign.create', $4::jsonb)
			`, [accountId, normalizedIdempotency.key, normalizedIdempotency.requestHash, JSON.stringify(response)]);
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pListCampaigns ({accountId}) {
		const result = await this._pool.query(`
			SELECT
				c.id,
				c.owner_account_id,
				c.name,
				c.status,
				c.created_at,
				m.id AS membership_id,
				m.role
			FROM hub.memberships m
			JOIN hub.campaigns c ON c.id = m.campaign_id
			WHERE m.account_id = $1
				AND m.status = 'active'
				AND c.status <> 'deleting'
			ORDER BY lower(c.name), c.id
		`, [accountId]);
		return result.rows.map(row => ({
			id: row.id,
			ownerAccountId: row.owner_account_id,
			name: row.name,
			status: row.status,
			createdAt: row.created_at,
			membershipId: row.membership_id,
			role: row.role,
		}));
	}

	async pGetCampaign ({accountId, campaignId}) {
		const result = await this._pool.query(`
			SELECT
				c.id,
				c.owner_account_id,
				c.name,
				c.status,
				c.created_at,
				m.id AS membership_id,
				m.role
			FROM hub.memberships m
			JOIN hub.campaigns c ON c.id = m.campaign_id
			WHERE m.account_id = $1
				AND m.campaign_id = $2
				AND m.status = 'active'
				AND c.status <> 'deleting'
		`, [accountId, campaignId]);
		if (!result.rowCount) return null;
		const row = result.rows[0];
		return {
			id: row.id,
			ownerAccountId: row.owner_account_id,
			name: row.name,
			status: row.status,
			createdAt: row.created_at,
			membershipId: row.membership_id,
			role: row.role,
		};
	}

	async pGetMembership ({accountId, campaignId}) {
		const result = await this._pool.query(`
			SELECT id, campaign_id, account_id, role, status
			FROM hub.memberships
			WHERE campaign_id = $1 AND account_id = $2 AND status = 'active'
		`, [campaignId, accountId]);
		if (!result.rowCount) return null;
		const row = result.rows[0];
		return {
			id: row.id,
			campaignId: row.campaign_id,
			accountId: row.account_id,
			role: row.role,
			status: row.status,
		};
	}

	async pWithProviderLabelRosterAuthority ({
		accountId,
		campaignId,
		sessionId,
		targetAccountId,
		fnWithAuthority,
	}) {
		if (typeof fnWithAuthority !== "function") throw new TypeError(`fnWithAuthority is required.`);
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
			const session = await client.query(`
				SELECT s.id
				FROM hub.sessions s
				JOIN hub.accounts a ON a.id = s.account_id
				WHERE s.id = $1
					AND s.account_id = $2
					AND s.revoked_at IS NULL
					AND s.expires_at > now()
					AND a.status IN ('active', 'deletion_requested')
				FOR SHARE OF s
			`, [sessionId, accountId]);
			if (!session.rowCount) {
				const result = await fnWithAuthority({
					isCampaignActive: false,
					isSessionCurrent: false,
					viewerMembership: null,
					targetMembership: null,
				});
				await client.query("COMMIT");
				return result;
			}
			// Invite sign-in can hold the campaign lock before revoking this session.
			// Never wait on that lock while holding the session share; contention closes the observer.
			const campaignLock = await client.query(`
				SELECT pg_try_advisory_xact_lock_shared(hashtextextended($1, 6)) AS acquired
			`, [campaignId]);
			if (campaignLock.rows[0]?.acquired !== true) {
				throw new HubStoreError(
					"PROVIDER_LABEL_AUTHORITY_BUSY",
					`Provider-label roster authority is busy.`,
					{status: 503},
				);
			}
			const campaign = await client.query(`
				SELECT id
				FROM hub.campaigns
				WHERE id = $1 AND status = 'active'
				FOR SHARE
			`, [campaignId]);
			const memberAccountIds = [...new Set([accountId, targetAccountId].filter(Boolean))].sort();
			const memberships = await client.query(`
				SELECT id, campaign_id, account_id, role, status
				FROM hub.memberships
				WHERE campaign_id = $1
					AND account_id = ANY($2::uuid[])
					AND status = 'active'
				ORDER BY account_id
				FOR SHARE
			`, [campaignId, memberAccountIds]);
			const byAccountId = new Map(memberships.rows.map(row => [row.account_id, getMembership(row)]));
			const result = await fnWithAuthority({
				isCampaignActive: !!campaign.rowCount,
				isSessionCurrent: !!session.rowCount,
				viewerMembership: byAccountId.get(accountId) || null,
				targetMembership: byAccountId.get(targetAccountId) || null,
			});
			await client.query("COMMIT");
			return result;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async _pGetMembershipForShare ({client, accountId, campaignId, roles = null}) {
		const result = await client.query(`
			SELECT id, campaign_id, account_id, role, status
			FROM hub.memberships
			WHERE campaign_id = $1 AND account_id = $2 AND status = 'active'
			FOR SHARE
		`, [campaignId, accountId]);
		if (!result.rowCount) throw new HubStoreError("CAMPAIGN_NOT_FOUND", `Campaign is unavailable.`, {status: 404});
		const membership = getMembership(result.rows[0]);
		if (roles && !roles.includes(membership.role)) throw new HubStoreError("FORBIDDEN", `Campaign role is not allowed.`, {status: 403});
		return membership;
	}

	async _pLockCommand ({client, accountId, idempotencyKey}) {
		const prior = await this._pLockCommandReceipt({client, accountId, idempotencyKey});
		return this._pResolveLockedCommandReceipt({client, prior});
	}

	/** Locks the actor/key receipt without disclosing a body mismatch, so callers can authorize first. */
	async _pLockCommandReceipt ({client, accountId, idempotencyKey}) {
		const normalized = this._normalizeIdempotencyKey(idempotencyKey);
		await client.query(`
			SELECT pg_advisory_xact_lock(hashtextextended($1 || ':' || $2, 0))
		`, [accountId, normalized.key]);
		await client.query(`
			DELETE FROM hub.command_receipts
			WHERE actor_account_id = $1 AND idempotency_key = $2 AND expires_at <= now()
		`, [accountId, normalized.key]);
		const prior = await client.query(`
			SELECT response, request_hash
			FROM hub.command_receipts
			WHERE actor_account_id = $1 AND idempotency_key = $2
			FOR UPDATE
		`, [accountId, normalized.key]);
		if (!prior.rowCount) return null;
		return {
			response: prior.rows[0].response,
			isRequestMismatch: prior.rows[0].request_hash !== normalized.requestHash,
		};
	}

	async _pResolveLockedCommandReceipt ({client, prior}) {
		if (!prior) return null;
		if (prior.isRequestMismatch) {
			throw new HubStoreError("IDEMPOTENCY_KEY_REUSED", `Idempotency key was reused with a different request.`, {status: 409});
		}
		return this._pHydrateReceiptResponse({client, response: prior.response});
	}

	async _pSaveReceipt ({client, accountId, idempotencyKey, commandType, response}) {
		const normalized = this._normalizeIdempotencyKey(idempotencyKey);
		const storedResponse = structuredClone(response);
		if (storedResponse.character?.id && Object.hasOwn(storedResponse.character, "data")) {
			storedResponse.character = {__hubReceiptRef: "character", id: storedResponse.character.id};
		}
		await client.query(`
			INSERT INTO hub.command_receipts (actor_account_id, idempotency_key, request_hash, command_type, response)
			VALUES ($1, $2, $3, $4, $5::jsonb)
		`, [accountId, normalized.key, normalized.requestHash, commandType, JSON.stringify(storedResponse)]);
	}

	async _pHydrateReceiptResponse ({client, response}) {
		if (response?.character?.__hubReceiptRef !== "character") return response;
		const result = await client.query(`SELECT * FROM hub.characters WHERE id = $1`, [response.character.id]);
		if (!result.rowCount) throw new HubStoreError("IDEMPOTENCY_RESULT_GONE", `The prior command succeeded, but its character no longer exists.`, {status: 410});
		// Rehydration rebuilds from the row, so it must strip the owner's policy exactly as
		// the first response did — otherwise an idempotent retry both leaks another owner's
		// sharing configuration and returns a different body than the call it replays.
		return {...response, character: stripProjectionPolicy(getCharacter(result.rows[0]))};
	}

	async _pProjectTransferResponseForViewer ({client, response, accountId, campaignId, membership = null}) {
		if (!response?.transfer) return structuredClone(response);
		const viewerMembership = membership || await this._pGetMembershipForShare({
			client,
			accountId,
			campaignId,
		});
		const canonicalResult = await client.query(`
			SELECT *
			FROM hub.transfers
			WHERE id = $1 AND campaign_id = $2
		`, [response.transfer.id, campaignId]);
		const canonical = canonicalResult.rowCount ? this._getTransfer(canonicalResult.rows[0]) : null;
		const transfer = canonical
			? {
				...structuredClone(response.transfer),
				actorAccountId: canonical.actorAccountId,
				actorCommandId: canonical.actorCommandId,
				sourceId: canonical.sourceId,
				targetId: canonical.targetId,
			}
			: structuredClone(response.transfer);
		const characterIds = [
			transfer.sourceKind === "character" ? transfer.sourceId : null,
			transfer.targetKind === "character" ? transfer.targetId : null,
		].filter(Boolean);
		const owners = characterIds.length
			? await client.query(`SELECT id, owner_account_id FROM hub.characters WHERE id = ANY($1::uuid[])`, [characterIds])
			: {rows: []};
		const ownerByCharacterId = new Map(owners.rows.map(row => [row.id, row.owner_account_id]));
		return {
			...structuredClone(response),
			transfer: projectTransferForViewer({
				transfer,
				accountId,
				role: viewerMembership.role,
				getCharacterOwnerId: characterId => ownerByCharacterId.get(characterId),
			}),
		};
	}

	async pDeleteExpiredCommandReceipts ({limit = 1_000} = {}) {
		const result = await this._pool.query(`
			DELETE FROM hub.command_receipts
			WHERE ctid IN (
				SELECT ctid
				FROM hub.command_receipts
				WHERE expires_at <= now()
				ORDER BY expires_at
				LIMIT $1
			)
		`, [limit]);
		return result.rowCount;
	}

	async pDeletePublishedOutbox ({limit = 1_000, retentionDays = 7} = {}) {
		const result = await this._pool.query(`
			DELETE FROM hub.outbox_entries
			WHERE ctid IN (
				SELECT ctid
				FROM hub.outbox_entries
				WHERE status = 'published'
					AND published_at < now() - ($2::integer * interval '1 day')
				ORDER BY published_at, id
				LIMIT $1
			)
		`, [limit, retentionDays]);
		return result.rowCount;
	}

	async pDeleteExpiredSessions ({limit = 1_000, retentionDays = 30} = {}) {
		const result = await this._pool.query(`
			DELETE FROM hub.sessions
			WHERE ctid IN (
				SELECT ctid
				FROM hub.sessions
				WHERE (
					expires_at < now() - ($2::integer * interval '1 day')
					OR revoked_at < now() - ($2::integer * interval '1 day')
				)
				ORDER BY COALESCE(revoked_at, expires_at), id
				LIMIT $1
			)
		`, [limit, retentionDays]);
		return result.rowCount;
	}

	async pDeleteExpiredInvites ({limit = 1_000, retentionDays = 30} = {}) {
		const result = await this._pool.query(`
			DELETE FROM hub.invites
			WHERE ctid IN (
				SELECT ctid
				FROM hub.invites
				WHERE (
					expires_at < now() - ($2::integer * interval '1 day')
					OR revoked_at < now() - ($2::integer * interval '1 day')
				)
				ORDER BY COALESCE(revoked_at, expires_at), id
				LIMIT $1
			)
		`, [limit, retentionDays]);
		return result.rowCount;
	}

	async pDeleteExpiredLeases ({limit = 1_000, retentionDays = 1} = {}) {
		const characters = await this._pool.query(`
			DELETE FROM hub.character_leases
			WHERE ctid IN (
				SELECT ctid FROM hub.character_leases
				WHERE expires_at < now() - ($2::integer * interval '1 day')
				ORDER BY expires_at, character_id
				LIMIT $1
			)
		`, [limit, retentionDays]);
		const workspaces = await this._pool.query(`
			DELETE FROM hub.dm_workspace_leases
			WHERE ctid IN (
				SELECT ctid FROM hub.dm_workspace_leases
				WHERE expires_at < now() - ($2::integer * interval '1 day')
				ORDER BY expires_at, workspace_id
				LIMIT $1
			)
		`, [limit, retentionDays]);
		return {characterLeases: characters.rowCount, workspaceLeases: workspaces.rowCount};
	}

	async pGetOperationalMetrics () {
		const result = await this._pool.query(`
			SELECT
				(SELECT count(*) FROM hub.outbox_entries WHERE status IN ('pending', 'publishing', 'failed'))::bigint AS outbox_pending,
				(SELECT count(*) FROM hub.outbox_entries WHERE status = 'failed')::bigint AS outbox_failed,
				COALESCE((SELECT EXTRACT(EPOCH FROM now() - min(created_at)) FROM hub.outbox_entries WHERE status IN ('pending', 'publishing', 'failed')), 0)::double precision AS outbox_oldest_age_seconds,
				(SELECT count(*) FROM hub.sessions WHERE revoked_at IS NULL AND expires_at > now())::bigint AS active_sessions,
				(SELECT count(*) FROM hub.command_receipts WHERE expires_at <= now())::bigint AS expired_receipts,
				(
					SELECT count(*)
					FROM hub.oauth_transactions tx
					LEFT JOIN hub.invite_contexts context ON context.id = tx.invite_context_id
					WHERE tx.expires_at <= now()
						OR (
							tx.consumed_at IS NOT NULL
							AND context.id IS NOT NULL
							AND (
								context.consumed_at IS NOT NULL
								OR context.expires_at <= now()
							)
						)
				)::bigint AS expired_oauth_transactions,
				(SELECT count(*) FROM hub.invite_contexts WHERE expires_at <= now() OR consumed_at IS NOT NULL)::bigint AS expired_invite_contexts,
				(SELECT count(*) FROM hub.accounts WHERE status = 'deletion_requested' AND purge_after <= now())::bigint AS deletion_due_accounts,
				COALESCE((
					SELECT EXTRACT(EPOCH FROM now() - completed_at)
					FROM hub.operational_runs
					WHERE job_type = 'maintenance' AND status = 'succeeded'
					ORDER BY completed_at DESC
					LIMIT 1
				), -1)::double precision AS last_maintenance_age_seconds,
				COALESCE((
					SELECT EXTRACT(EPOCH FROM now() - completed_at)
					FROM hub.operational_runs
					WHERE job_type = 'backup' AND status = 'succeeded'
					ORDER BY completed_at DESC
					LIMIT 1
				), -1)::double precision AS last_backup_age_seconds,
				COALESCE((
					SELECT EXTRACT(EPOCH FROM now() - completed_at)
					FROM hub.operational_runs
					WHERE job_type = 'restore_drill' AND status = 'succeeded'
					ORDER BY completed_at DESC
					LIMIT 1
				), -1)::double precision AS last_restore_drill_age_seconds
		`);
		const row = result.rows[0];
		return {
			outboxPending: Number(row.outbox_pending),
			outboxFailed: Number(row.outbox_failed),
			outboxOldestAgeSeconds: Number(row.outbox_oldest_age_seconds),
			activeSessions: Number(row.active_sessions),
			expiredReceipts: Number(row.expired_receipts),
			expiredOAuthTransactions: Number(row.expired_oauth_transactions),
			expiredInviteContexts: Number(row.expired_invite_contexts),
			deletionDueAccounts: Number(row.deletion_due_accounts),
			lastMaintenanceAgeSeconds: Number(row.last_maintenance_age_seconds),
			lastBackupAgeSeconds: Number(row.last_backup_age_seconds),
			lastRestoreDrillAgeSeconds: Number(row.last_restore_drill_age_seconds),
		};
	}

	async pRunMaintenance ({batchSize = 1_000} = {}) {
		const lockClient = await this._pool.connect();
		const runId = crypto.randomUUID();
		let isLocked = false;
		try {
			const lock = await lockClient.query(`SELECT pg_try_advisory_lock(hashtextextended($1, 8)) AS locked`, ["campaign-hub-maintenance"]);
			isLocked = !!lock.rows[0]?.locked;
			if (!isLocked) return {skipped: true, reason: "already_running"};
			await lockClient.query(`
				INSERT INTO hub.operational_runs (id, job_type, status, app_version)
				VALUES ($1, 'maintenance', 'running', $2)
			`, [runId, process.env.npm_package_version || null]);
			try {
				const result = {
					skipped: false,
					commandReceipts: await this.pDeleteExpiredCommandReceipts({limit: batchSize}),
					publishedOutbox: await this.pDeletePublishedOutbox({limit: batchSize}),
					sessions: await this.pDeleteExpiredSessions({limit: batchSize}),
					oauthTransactions: await this.pDeleteExpiredOAuthTransactions({limit: batchSize}),
					inviteContexts: await this.pDeleteExpiredInviteContexts({limit: batchSize}),
					invites: await this.pDeleteExpiredInvites({limit: batchSize}),
					leases: await this.pDeleteExpiredLeases({limit: batchSize}),
					multiTargetOperations: await this.pExpireMultiTargetOperations({
						limit: Math.min(batchSize, MULTI_TARGET_PAGE_LIMIT),
					}),
					multiTargetHistory: await this.pCleanupMultiTargetHistory({
						limit: Math.min(batchSize, MULTI_TARGET_PAGE_LIMIT),
					}),
					accounts: await this.pPurgeDueAccounts({limit: Math.min(batchSize, 100)}),
				};
				await lockClient.query(`
					UPDATE hub.operational_runs
					SET status = 'succeeded', details = $2::jsonb, completed_at = now()
					WHERE id = $1
				`, [runId, JSON.stringify(result)]);
				return result;
			} catch (error) {
				try {
					await lockClient.query(`
						UPDATE hub.operational_runs
						SET status = 'failed',
							details = jsonb_build_object('errorCode', $2::text),
							completed_at = now()
						WHERE id = $1
					`, [runId, `${error.code || error.name || "ERROR"}`.slice(0, 100)]);
				} catch (evidenceError) {
					this._fnOnPoolError(evidenceError);
				}
				throw error;
			}
		} finally {
			try {
				if (isLocked) {
					try {
						await lockClient.query(`SELECT pg_advisory_unlock(hashtextextended($1, 8))`, ["campaign-hub-maintenance"]);
					} catch (unlockError) {
						this._fnOnPoolError(unlockError);
					}
				}
			} finally {
				lockClient.release();
			}
		}
	}

	_normalizeIdempotencyKey (idempotencyKey) {
		if (idempotencyKey && typeof idempotencyKey === "object") return idempotencyKey;
		const key = `${idempotencyKey}`;
		return {key, requestHash: crypto.createHash("sha256").update(key).digest("hex")};
	}

	async _pGetMembershipForUpdate ({client, accountId, campaignId, roles = null, isRequireActiveCampaign = true}) {
		await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 6))`, [campaignId]);
		const result = await client.query(`
			SELECT m.id, m.campaign_id, m.account_id, m.role, m.status
			FROM hub.memberships m
			JOIN hub.campaigns c ON c.id = m.campaign_id AND ${isRequireActiveCampaign ? "c.status = 'active'" : "c.status <> 'deleting'"}
			WHERE m.campaign_id = $1 AND m.account_id = $2 AND m.status = 'active'
			FOR UPDATE OF m
		`, [campaignId, accountId]);
		if (!result.rowCount) throw new HubStoreError("CAMPAIGN_NOT_FOUND", `Campaign is unavailable.`, {status: 404});
		const membership = getMembership(result.rows[0]);
		if (roles && !roles.includes(membership.role)) throw new HubStoreError("FORBIDDEN", `Campaign role is not allowed.`, {status: 403});
		return membership;
	}

	/** DM/co-DM peer-targeting switch of a campaign's active rules version (absent setting means On). */
	async _pIsCampaignPeerTargetingPolicyEnabled ({client, rulesVersionId}) {
		if (!rulesVersionId) return false;
		const result = await client.query(`
			SELECT schema_version, rules
			FROM hub.rules_versions
			WHERE id = $1
		`, [rulesVersionId]);
		const row = result.rows[0];
		return isRulesVersionPeerTargetingEnabled(row ? {schemaVersion: row.schema_version, rules: row.rules} : null);
	}

	async _pLockSemanticMemberships ({client, campaignId, accountIds}) {
		const unique = [...new Set(accountIds.filter(Boolean))].sort();
		const result = await client.query(`
			SELECT id, campaign_id, account_id, role, status
			FROM hub.memberships
			WHERE campaign_id = $1
				AND account_id = ANY($2::uuid[])
			ORDER BY account_id
			FOR UPDATE
		`, [campaignId, unique]);
		return new Map(result.rows.map(row => [row.account_id, getMembership(row)]));
	}

	async _pLockInventoryParticipants ({client, ids}) {
		for (const id of [...new Set(ids.filter(Boolean))].sort()) {
			await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 2))`, [id]);
		}
	}

	// Multi-character writers row-lock characters in id order, so a reader that row-locks several characters must
	// too: locking them in join, plan, or page order inverts that order and can deadlock (SQLSTATE 40P01).
	async _pLockCharactersForShare ({client, characterIds}) {
		const ids = [...new Set(characterIds.filter(Boolean))];
		if (!ids.length) return new Map();
		const result = await client.query(`
			SELECT id, to_jsonb(character.*) AS current_character
			FROM hub.characters character
			WHERE id = ANY($1::uuid[])
			ORDER BY id
			FOR SHARE
		`, [ids]);
		return new Map(result.rows.map(row => [row.id, row.current_character]));
	}

	// Each operation's targets lock in id order, but a page of operations does not; lock the whole page up front.
	async _pLockMultiTargetCharactersForShare ({client, operationIds}) {
		if (!operationIds.length) return;
		const result = await client.query(`
			SELECT DISTINCT target_character_id
			FROM hub.semantic_operation_targets
			WHERE operation_id = ANY($1::uuid[])
		`, [operationIds]);
		await this._pLockCharactersForShare({client, characterIds: result.rows.map(row => row.target_character_id)});
	}

	async _pLockCharactersForUpdate ({client, campaignId, characterIds}) {
		const ids = [...new Set(characterIds.filter(Boolean))];
		if (!ids.length) return;
		await client.query(`
			SELECT id
			FROM hub.characters
			WHERE campaign_id = $1 AND id = ANY($2::uuid[])
			ORDER BY id
			FOR UPDATE
		`, [campaignId, ids]);
	}

	async _pAppendEvent ({client, eventId = crypto.randomUUID(), campaignId, actorAccountId, type, aggregateType, aggregateId, aggregateRevision = null, visibility = "all_members", visibleAccountIds = null, payload = {}}) {
		const sequenceResult = await client.query(`
			UPDATE hub.campaigns
			SET next_event_sequence = next_event_sequence + 1, updated_at = now()
			WHERE id = $1
			RETURNING next_event_sequence - 1 AS sequence
		`, [campaignId]);
		if (!sequenceResult.rowCount) throw new HubStoreError("CAMPAIGN_NOT_FOUND", `Campaign is unavailable.`, {status: 404});
		const characterIds = [...new Set([
			aggregateType === "character" ? aggregateId : null,
			payload.targetCharacterId,
			payload.sourceKind === "character" ? payload.sourceId : null,
			payload.targetKind === "character" ? payload.targetId : null,
			...(Array.isArray(payload.detachedCharacterIds) ? payload.detachedCharacterIds : []),
		].filter(Boolean))];
		const characterResult = characterIds.length
			? await client.query(`
				SELECT id, data->>'name' AS name
				FROM hub.characters
				WHERE id = ANY($1::uuid[]) AND campaign_id = $2
			`, [characterIds, campaignId])
			: {rows: []};
		const names = new Map(characterResult.rows.map(row => [row.id, {data: {name: row.name}}]));
		const eventPayload = enrichEventPayload({
			payload,
			type,
			visibility,
			aggregateType,
			aggregateId,
			getCharacterById: characterId => names.get(characterId),
		});
		await client.query(`
			INSERT INTO hub.domain_events (
				id, campaign_id, sequence, event_type, actor_account_id, aggregate_type,
				aggregate_id, aggregate_revision, visibility, visible_account_ids, payload
			) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb)
		`, [
			eventId,
			campaignId,
			sequenceResult.rows[0].sequence,
			type,
			actorAccountId,
			aggregateType,
			aggregateId,
			aggregateRevision,
			visibility,
			visibleAccountIds,
			JSON.stringify(eventPayload),
		]);
		await client.query(`
			INSERT INTO hub.outbox_entries (event_id, campaign_id)
			VALUES ($1, $2)
		`, [eventId, campaignId]);
		return {
			id: eventId,
			campaignId,
			sequence: Number(sequenceResult.rows[0].sequence),
			type,
			actorAccountId,
			aggregateType,
			aggregateId,
			aggregateRevision,
			visibility,
			visibleAccountIds,
			payload: eventPayload,
		};
	}

	async _pAppendAudit ({client, campaignId = null, actorAccountId, action, targetType, targetId, details = {}}) {
		await client.query(`
			INSERT INTO hub.audit_entries (
				id, campaign_id, actor_account_id, action, target_type, target_id, details
			) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
		`, [crypto.randomUUID(), campaignId, actorAccountId, action, targetType, targetId, JSON.stringify(details)]);
	}

	async _pListCampaignMembers ({client, campaignId, viewerRole, providerMetadata, isProviderLabelProjectionEnabled}) {
		const canProjectProviderLabels = isProviderLabelProjectionEnabled && ["dm", "co_dm"].includes(viewerRole);
		const result = await client.query(`
			SELECT
				m.id, m.campaign_id, m.account_id, m.role, m.status, a.display_name,
				m.provider_labels_shared,
				COALESCE(
					array_agg(ei.provider) FILTER (WHERE ei.provider IS NOT NULL),
					ARRAY[]::text[]
				) AS identity_providers
			FROM hub.memberships m
			JOIN hub.accounts a ON a.id = m.account_id
			JOIN hub.campaigns c ON c.id = m.campaign_id
			LEFT JOIN hub.external_identities ei
				ON ei.account_id = m.account_id
				AND $2::boolean
				AND c.status = 'active'
				AND m.provider_labels_shared
			WHERE m.campaign_id = $1 AND m.status = 'active'
			GROUP BY m.id, m.campaign_id, m.account_id, m.role, m.status, a.display_name, m.provider_labels_shared
			ORDER BY lower(a.display_name), m.id
		`, [campaignId, canProjectProviderLabels]);
		return result.rows.map(row => {
			const member = getMembership(row);
			if (canProjectProviderLabels && row.provider_labels_shared) {
				if (!Array.isArray(providerMetadata)) throw new TypeError(`Provider-label metadata is required for this projection.`);
				const providerLabels = projectConsentedProviderLabels({
					enabled: true,
					identities: row.identity_providers.map(provider => ({provider})),
					providerMetadata,
				});
				if (providerLabels) member.providerLabels = providerLabels;
			}
			return member;
		});
	}

	async pListMembers ({accountId, campaignId, providerMetadata = null, isProviderLabelProjectionEnabled = false}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
			await client.query(`SELECT pg_advisory_xact_lock_shared(hashtextextended($1, 6))`, [campaignId]);
			const viewer = await this._pGetMembershipForShare({client, accountId, campaignId});
			const members = await this._pListCampaignMembers({
				client,
				campaignId,
				viewerRole: viewer.role,
				providerMetadata,
				isProviderLabelProjectionEnabled,
			});
			await client.query("COMMIT");
			return members;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pSetProviderLabelConsent ({accountId, campaignId, enabled, consentContext, idempotencyKey}) {
		if (typeof enabled !== "boolean" || typeof consentContext !== "string") {
			throw new TypeError(`Provider-label consent command is invalid.`);
		}
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const prior = await this._pLockCommand({client, accountId, idempotencyKey});
			const membership = await this._pGetMembershipForUpdate({client, accountId, campaignId});
			if (prior) {
				await client.query("COMMIT");
				return prior;
			}
			const current = (await client.query(`
				SELECT provider_labels_consent_context
				FROM hub.memberships
				WHERE id = $1
			`, [membership.id])).rows[0];
			if (!current || current.provider_labels_consent_context !== consentContext) {
				throw new HubStoreError("CONSENT_CONTEXT_STALE", `Campaign membership changed; refresh before changing provider-label sharing.`, {status: 409});
			}
			await client.query(`
				UPDATE hub.memberships
				SET provider_labels_shared = $2, updated_at = now()
				WHERE id = $1
			`, [membership.id, enabled]);
			const response = {ok: true};
			await this._pAppendAudit({
				client,
				campaignId,
				actorAccountId: accountId,
				action: "membership.provider_labels_consent_changed",
				targetType: "membership",
				targetId: membership.id,
			});
			await this._pSaveReceipt({
				client,
				accountId,
				idempotencyKey,
				commandType: "membership.provider_labels_consent",
				response,
			});
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pListInvites ({accountId, campaignId}) {
		const membership = await this.pGetMembership({accountId, campaignId});
		if (!membership) throw new HubStoreError("CAMPAIGN_NOT_FOUND", `Campaign is unavailable.`, {status: 404});
		if (!["dm", "co_dm"].includes(membership.role)) throw new HubStoreError("FORBIDDEN", `Campaign role is not allowed.`, {status: 403});
		const result = await this._pool.query(`
			SELECT id, campaign_id, role, max_uses, use_count, expires_at, revoked_at, created_at
			FROM hub.invites
			WHERE campaign_id = $1
			ORDER BY created_at DESC, id
		`, [campaignId]);
		return result.rows.map(row => ({
			id: row.id,
			campaignId: row.campaign_id,
			role: row.role,
			maxUses: row.max_uses,
			useCount: row.use_count,
			expiresAt: row.expires_at,
			revokedAt: row.revoked_at,
			createdAt: row.created_at,
		}));
	}

	async pCreateInvite ({accountId, campaignId, role, tokenHash, expiresAt, maxUses, idempotencyKey}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const lockedPrior = await this._pLockCommandReceipt({client, accountId, idempotencyKey});
			if (lockedPrior) {
				// Token recovery is a replay disclosure, so it requires the manager role the actor holds now.
				await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 6))`, [campaignId]);
				await client.query(`SELECT id FROM hub.campaigns WHERE id = $1 FOR UPDATE`, [campaignId]);
				await this._pGetMembershipForUpdate({client, accountId, campaignId, roles: ["dm", "co_dm"], isRequireActiveCampaign: false});
				const prior = await this._pResolveLockedCommandReceipt({client, prior: lockedPrior});
				const token = await client.query(`
					SELECT encode(token_hash, 'hex') AS token_hash
					FROM hub.invites
					WHERE id = $1 AND campaign_id = $2
				`, [prior.invite?.id, campaignId]);
				if (!token.rowCount) {
					throw new HubStoreError("INVITE_TOKEN_RECOVERY_UNAVAILABLE", `Invite token cannot be recovered.`, {status: 409});
				}
				await client.query("COMMIT");
				return {...prior, inviteTokenHash: token.rows[0].token_hash};
			}
			await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 6))`, [campaignId]);
			await client.query(`SELECT id FROM hub.campaigns WHERE id = $1 FOR UPDATE`, [campaignId]);
			const membership = await this._pGetMembershipForUpdate({client, accountId, campaignId, roles: ["dm", "co_dm"]});
			const inviteId = crypto.randomUUID();
			const inserted = await client.query(`
				INSERT INTO hub.invites (
					id, campaign_id, created_by_membership_id, token_hash, role, max_uses, expires_at
				) VALUES ($1, $2, $3, decode($4, 'hex'), $5, $6, $7)
				ON CONFLICT (token_hash) DO NOTHING
				RETURNING id, campaign_id, role, max_uses, use_count, expires_at, created_at
			`, [inviteId, campaignId, membership.id, tokenHash, role, maxUses, expiresAt]);
			if (!inserted.rowCount) {
				throw new HubStoreError("INVITE_TOKEN_CONFLICT", `Invite could not be created.`, {status: 409});
			}
			const row = inserted.rows[0];
			const response = {invite: {
				id: row.id,
				campaignId: row.campaign_id,
				role: row.role,
				maxUses: row.max_uses,
				useCount: row.use_count,
				expiresAt: row.expires_at,
				createdAt: row.created_at,
			}};
			await this._pAppendAudit({client, campaignId, actorAccountId: accountId, action: "invite.created", targetType: "invite", targetId: inviteId, details: {role, maxUses}});
			await this._pAppendEvent({client, campaignId, actorAccountId: accountId, type: "invite.created", aggregateType: "invite", aggregateId: inviteId, visibility: "dm_only", payload: {role, expiresAt}});
			await this._pSaveReceipt({client, accountId, idempotencyKey, commandType: "invite.create", response});
			await client.query("COMMIT");
			return {...response, inviteTokenHash: tokenHash};
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pRevokeInvite ({accountId, campaignId, inviteId, idempotencyKey}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const lockedPrior = await this._pLockCommandReceipt({client, accountId, idempotencyKey});
			await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 6))`, [campaignId]);
			await client.query(`SELECT id FROM hub.campaigns WHERE id = $1 FOR UPDATE`, [campaignId]);
			// Current authority precedes replay: a demoted or removed manager cannot recover the stored receipt. As for
			// item awards, an exact retry keeps its historical outcome after archive while new commands stay active-only.
			await this._pGetMembershipForUpdate({client, accountId, campaignId, roles: ["dm", "co_dm"], isRequireActiveCampaign: !lockedPrior});
			if (lockedPrior) {
				const prior = await this._pResolveLockedCommandReceipt({client, prior: lockedPrior});
				await client.query("COMMIT");
				return prior;
			}
			const result = await client.query(`
				UPDATE hub.invites
				SET revoked_at = COALESCE(revoked_at, now())
				WHERE id = $1 AND campaign_id = $2
				RETURNING id, campaign_id, role, max_uses, use_count, expires_at, revoked_at, created_at
			`, [inviteId, campaignId]);
			if (!result.rowCount) throw new HubStoreError("INVITE_NOT_FOUND", `Invite was not found.`, {status: 404});
			const row = result.rows[0];
			const response = {invite: {
				id: row.id,
				campaignId: row.campaign_id,
				role: row.role,
				maxUses: row.max_uses,
				useCount: row.use_count,
				expiresAt: row.expires_at,
				revokedAt: row.revoked_at,
				createdAt: row.created_at,
			}};
			await this._pAppendAudit({client, campaignId, actorAccountId: accountId, action: "invite.revoked", targetType: "invite", targetId: inviteId});
			await this._pAppendEvent({client, campaignId, actorAccountId: accountId, type: "invite.revoked", aggregateType: "invite", aggregateId: inviteId, visibility: "dm_only", payload: {}});
			await this._pSaveReceipt({client, accountId, idempotencyKey, commandType: "invite.revoke", response});
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pRedeemInvite ({accountId, tokenHash, idempotencyKey}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const lockedPrior = await this._pLockCommandReceipt({client, accountId, idempotencyKey});
			if (lockedPrior) {
				// The invite's authority was spent by the original redemption; a replay is only an answer for
				// someone who is still an active member of the campaign it joined. As in Memory, the body
				// mismatch is resolved first because the receipt itself names that campaign.
				const prior = await this._pResolveLockedCommandReceipt({client, prior: lockedPrior});
				const priorCampaignId = prior?.membership?.campaignId;
				if (!priorCampaignId) throw new HubStoreError("INVITE_INVALID", `Invite is invalid or expired.`, {status: 404});
				try {
					await this._pGetMembershipForUpdate({client, accountId, campaignId: priorCampaignId, isRequireActiveCampaign: false});
				} catch (error) {
					if (error instanceof HubStoreError) throw new HubStoreError("INVITE_INVALID", `Invite is invalid or expired.`, {status: 404});
					throw error;
				}
				await client.query("COMMIT");
				return prior;
			}
			const discovery = await client.query(`
				SELECT campaign_id
				FROM hub.invites
				WHERE token_hash = decode($1, 'hex')
			`, [tokenHash]);
			if (!discovery.rowCount) throw new HubStoreError("INVITE_INVALID", `Invite is invalid or expired.`, {status: 404});
			const campaignId = discovery.rows[0].campaign_id;
			await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 6))`, [campaignId]);
			const campaign = await client.query(`SELECT id, status FROM hub.campaigns WHERE id = $1 FOR UPDATE`, [campaignId]);
			const inviteResult = await client.query(`
				SELECT id, campaign_id, role, max_uses, use_count, expires_at, revoked_at
				FROM hub.invites
				WHERE token_hash = decode($1, 'hex') AND campaign_id = $2
				FOR UPDATE
			`, [tokenHash, campaignId]);
			const invite = inviteResult.rows[0];
			if (!invite || campaign.rows[0]?.status !== "active" || invite.revoked_at || invite.expires_at <= new Date() || invite.use_count >= invite.max_uses) {
				throw new HubStoreError("INVITE_INVALID", `Invite is invalid or expired.`, {status: 404});
			}
			const activeMembership = await client.query(`
				SELECT id, campaign_id, account_id, role, status
				FROM hub.memberships
				WHERE campaign_id = $1 AND account_id = $2 AND status = 'active'
				FOR UPDATE
			`, [invite.campaign_id, accountId]);
			if (activeMembership.rowCount) {
				const response = {membership: getMembership(activeMembership.rows[0])};
				await this._pSaveReceipt({client, accountId, idempotencyKey, commandType: "invite.redeem", response});
				await client.query("COMMIT");
				return response;
			}
			const membershipResult = await client.query(`
				INSERT INTO hub.memberships (id, campaign_id, account_id, role, status)
				VALUES ($1, $2, $3, $4, 'active')
				ON CONFLICT (campaign_id, account_id) DO UPDATE
				SET role = EXCLUDED.role, status = 'active', updated_at = now()
				RETURNING id, campaign_id, account_id, role, status
			`, [crypto.randomUUID(), invite.campaign_id, accountId, invite.role]);
			await client.query(`UPDATE hub.invites SET use_count = use_count + 1 WHERE id = $1`, [invite.id]);
			const membership = getMembership(membershipResult.rows[0]);
			const response = {membership};
			await this._pAppendAudit({client, campaignId: invite.campaign_id, actorAccountId: accountId, action: "invite.redeemed", targetType: "membership", targetId: membership.id, details: {inviteId: invite.id}});
			await this._pAppendEvent({client, campaignId: invite.campaign_id, actorAccountId: accountId, type: "membership.joined", aggregateType: "membership", aggregateId: membership.id, payload: {accountId, role: membership.role}});
			await this._pSaveReceipt({client, accountId, idempotencyKey, commandType: "invite.redeem", response});
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pListCharacters ({accountId, campaignId = null, protocolVersion = null}) {
		if (!campaignId) {
			const result = await this._pool.query(`
				SELECT * FROM hub.characters
				WHERE owner_account_id = $1 AND status = 'active'
				ORDER BY lower(data->>'name'), id
			`, [accountId]);
			const hasHistory = protocolVersion != null && protocolVersion !== "7"
				? await this._pHasNamedModifierProtocolV2History({characterIds: result.rows.map(row => row.id)})
				: new Set();
			if (protocolVersion != null && protocolVersion !== "7" && result.rows.some(row => hasNamedModifierProtocolV2(row.data) || hasHistory.has(row.id))) {
				throw new HubStoreError("PROTOCOL_UPDATE_REQUIRED", `Hub protocol 7 is required to read named modifier character data.`, {status: 426});
			}
			return result.rows.map(row => stripProjectionPolicy(getCharacter(row)));
		}
		const membership = await this.pGetMembership({accountId, campaignId});
		if (!membership) throw new HubStoreError("CAMPAIGN_NOT_FOUND", `Campaign is unavailable.`, {status: 404});
		const result = await this._pool.query(`
			SELECT * FROM hub.characters
			WHERE campaign_id = $1 AND status = 'active'
				AND ($2::boolean OR owner_account_id = $3)
			ORDER BY lower(data->>'name'), id
		`, [campaignId, ["dm", "co_dm"].includes(membership.role), accountId]);
		const hasHistory = protocolVersion != null && protocolVersion !== "7"
			? await this._pHasNamedModifierProtocolV2History({characterIds: result.rows.map(row => row.id)})
			: new Set();
		if (protocolVersion != null && protocolVersion !== "7" && result.rows.some(row => hasNamedModifierProtocolV2(row.data) || hasHistory.has(row.id))) {
			throw new HubStoreError("PROTOCOL_UPDATE_REQUIRED", `Hub protocol 7 is required to read named modifier character data.`, {status: 426});
		}
		return result.rows.map(row => stripProjectionPolicy(getCharacter(row)));
	}

	async pGetCharacter ({accountId, characterId, protocolVersion = null}) {
		const result = await this._pool.query(`
			SELECT c.*, m.role AS requester_role
			FROM hub.characters c
			LEFT JOIN hub.memberships m
				ON m.campaign_id = c.campaign_id
				AND m.account_id = $1
				AND m.status = 'active'
			WHERE c.id = $2
				AND c.status = 'active'
				AND (c.owner_account_id = $1 OR m.role IS NOT NULL)
		`, [accountId, characterId]);
		if (!result.rowCount) throw new HubStoreError("CHARACTER_NOT_FOUND", `Character was not found.`, {status: 404});
		const row = result.rows[0];
		const character = getCharacter(row);
		const authorizationClass = character.ownerAccountId === accountId
			? "owner"
			: (["dm", "co_dm"].includes(row.requester_role) ? "dm" : "peer");
		if (
			protocolVersion != null
			&& protocolVersion !== "7"
			&& authorizationClass !== "peer"
			&& (
				hasNamedModifierProtocolV2(character.data)
				|| (await this._pHasNamedModifierProtocolV2History({characterIds: [character.id]})).has(character.id)
			)
		) {
			throw new HubStoreError("PROTOCOL_UPDATE_REQUIRED", `Hub protocol 7 is required to read named modifier character data.`, {status: 426});
		}
		return projectCharacterForRequester({
			character,
			authorizationClass,
			...(await this._pGetProjectionContext(character)),
		});
	}

	/**
	 * The campaign context that is live for this character right now: the carry basis its
	 * summary must match and the rules overlay its derived statistics are computed under.
	 * Shares one resolution with the campaign list (`_projectOne`) so a character cannot
	 * appear fresh in one read and stale in the other.
	 * @param {object} character
	 * @returns {Promise<{expectedBasis: object, campaignSettingsOverlay: ?object}>}
	 */
	async _pGetProjectionContext (character) {
		return getCharacterProjectionContext({character, ...(await this._pGetCarryBasisContext(character.campaignId))});
	}

	/**
	 * The campaign's active rules version and brew content hash, which determine whether a
	 * stored carry summary still describes the world the character is in. Selects only the
	 * identifying columns — never the brew `content`, which can be a megabyte.
	 * @param {?string} campaignId
	 * @param {{client?: object}} [opts] Read inside a caller's transaction, so a snapshot
	 * resolves the rules from the same view as the characters it projects.
	 * @returns {Promise<{campaign: ?object, rulesVersion: ?object, brewBundle: ?object}>}
	 */
	async _pGetCarryBasisContext (campaignId, {client = this._pool} = {}) {
		if (!campaignId) return {campaign: null, rulesVersion: null, brewBundle: null};
		const result = await client.query(`
			SELECT
				b.content_hash,
				r.id AS rules_id,
				r.version AS rules_version,
				r.schema_version AS rules_schema_version,
				r.rules
			FROM hub.campaigns c
			LEFT JOIN hub.brew_bundle_versions b ON b.id = c.active_brew_bundle_version_id
			LEFT JOIN hub.rules_versions r ON r.id = c.active_rules_version_id
			WHERE c.id = $1
		`, [campaignId]);
		if (!result.rowCount) return {campaign: null, rulesVersion: null, brewBundle: null};
		const row = result.rows[0];
		const rulesVersion = row.rules_id
			? {
				id: row.rules_id,
				version: Number(row.rules_version),
				schemaVersion: Number(row.rules_schema_version),
				rules: row.rules,
			}
			: null;
		return {
			campaign: {id: campaignId, activeRulesVersionId: row.rules_id || null},
			rulesVersion,
			brewBundle: row.content_hash ? {contentHash: row.content_hash} : null,
		};
	}

	async _pGetCampaignContentEnforcement ({client, campaignId, isCampaignWriteLock = false}) {
		const result = await client.query(`
			SELECT
				r.id AS rules_id,
				r.schema_version AS rules_schema_version,
				r.rules,
				b.id AS brew_id,
				b.content_hash AS brew_content_hash,
				b.content AS brew_content
			FROM hub.campaigns c
			LEFT JOIN hub.rules_versions r ON r.id = c.active_rules_version_id
			LEFT JOIN hub.brew_bundle_versions b ON b.id = c.active_brew_bundle_version_id
			WHERE c.id = $1 AND c.status <> 'deleting'
			${isCampaignWriteLock ? "FOR UPDATE OF c" : "FOR SHARE OF c"}
		`, [campaignId]);
		if (!result.rowCount) throw new HubStoreError("CAMPAIGN_NOT_FOUND", `Campaign is unavailable.`, {status: 404});
		const row = result.rows[0];
		const brewBundle = row.brew_content
			? {
				id: row.brew_id,
				contentHash: row.brew_content_hash,
				content: row.brew_content,
			}
			: null;
		return {
			...await pGetCampaignContentEnforcement({
				rulesVersion: row.rules_id
					? {
						id: row.rules_id,
						schemaVersion: row.rules_schema_version,
						rules: row.rules,
					}
					: null,
				brewBundle,
			}),
			activeBrewBundleVersionId: row.brew_id || null,
			brewBundle,
		};
	}

	/**
	 * Emit the metadata-only ADR 0011 invalidation. This is the only place PostgreSQL
	 * announces that a character's projection may have changed, so a new mutation cannot
	 * silently leave peers holding stale data.
	 */
	async _pAppendProjectionInvalidation ({
		client,
		character,
		actorAccountId,
		visibleAccountIds = null,
	}) {
		if (!character.campaignId) return null;
		visibleAccountIds ??= (await client.query(`
			SELECT account_id, role
			FROM hub.memberships
			WHERE campaign_id = $1 AND status = 'active'
		`, [character.campaignId])).rows
			.filter(membership => canViewSharedCharacterProjection({
				character,
				accountId: membership.account_id,
				role: membership.role,
			}))
			.map(membership => membership.account_id);
		return this._pAppendEvent({
			client,
			campaignId: character.campaignId,
			actorAccountId,
			type: "character.projection.invalidated",
			aggregateType: "campaign",
			aggregateId: character.campaignId,
			aggregateRevision: null,
			visibility: "explicit_accounts",
			visibleAccountIds,
			payload: {},
		});
	}

	/**
	 * Project one character, isolating failures so a single corrupt policy cannot abort a
	 * batch or leak truth into the rest of it.
	 */
	_projectOne ({accountId, membership, character, basisContext = null}) {
		const authorizationClass = character.ownerAccountId === accountId
			? "owner"
			: (["dm", "co_dm"].includes(membership.role) ? "dm" : "peer");
		const projectionContext = getCharacterProjectionContext({character, ...(basisContext || {})});
		try {
			return projectCharacterForRequester({character, authorizationClass, ...projectionContext});
		} catch {
			return computePeerProfile({character: {...character, projectionPolicy: null}, ...projectionContext});
		}
	}

	/**
	 * Owner attribution is campaign-roster metadata, never a character projection field:
	 * it carries a membership id rather than an account id, and it is emitted only while
	 * the character's identity is peer-visible under its own sharing policy.
	 */
	_getCampaignRoster ({membership, rows}) {
		const isDm = ["dm", "co_dm"].includes(membership.role);
		return rows
			.map(row => ({row, character: getCharacter(row)}))
			.filter(({character}) => isDm
				|| character.ownerAccountId === membership.accountId
				|| isPeerVisibleIdentity(character))
			.map(({row, character}) => ({
				characterId: character.id,
				...(row.owner_membership_role === "player" && character.targetRef
					? {targetRef: character.targetRef}
					: {}),
				ownerMembershipId: row.owner_membership_id ?? null,
			}));
	}

	async pListCampaignCharacterProjections ({accountId, campaignId, protocolVersion = null}) {
		const membership = await this.pGetMembership({accountId, campaignId});
		if (!membership) throw new HubStoreError("CAMPAIGN_NOT_FOUND", `Campaign is unavailable.`, {status: 404});
		const result = await this._pool.query(`
			SELECT c.*, m.id AS owner_membership_id, m.role AS owner_membership_role
			FROM hub.characters c
			LEFT JOIN hub.memberships m
				ON m.campaign_id = c.campaign_id
				AND m.account_id = c.owner_account_id
				AND m.status = 'active'
			WHERE c.campaign_id = $1 AND c.status = 'active'
			ORDER BY lower(c.data->>'name'), c.id
		`, [campaignId]);
		const fullTruthRows = ["dm", "co_dm"].includes(membership.role)
			? result.rows
			: result.rows.filter(row => row.owner_account_id === accountId);
		const namedModifierHistory = protocolVersion != null && protocolVersion !== "7"
			&& fullTruthRows.length
			? await this._pHasNamedModifierProtocolV2History({characterIds: fullTruthRows.map(row => row.id)})
			: new Set();
		if (
			protocolVersion != null
			&& protocolVersion !== "7"
			&& fullTruthRows.some(row => hasNamedModifierProtocolV2(row.data) || namedModifierHistory.has(row.id))
		) {
			throw new HubStoreError("PROTOCOL_UPDATE_REQUIRED", `Hub protocol 7 is required to read named modifier character data.`, {status: 426});
		}
		// Resolved once per request and shared by every character, so the list and the
		// single-character read can never disagree about whether a summary is current.
		const basisContext = await this._pGetCarryBasisContext(campaignId);
		return {
			projections: result.rows.map(row => this._projectOne({
				accountId,
				membership,
				character: getCharacter(row),
				basisContext,
			})),
			roster: this._getCampaignRoster({membership, rows: result.rows}),
		};
	}

	async pGetProjectionPolicy ({accountId, characterId}) {
		const result = await this._pool.query(`SELECT * FROM hub.characters WHERE id = $1 AND status = 'active' AND owner_account_id = $2`, [characterId, accountId]);
		// One indistinguishable outcome for missing and unauthorized, so this endpoint
		// cannot be used to probe which character ids exist.
		if (!result.rowCount) throw getPolicyNotAvailableError();
		const owned = getCharacter(result.rows[0]);
		return getPolicyManagementResponse(owned, await this._pGetProjectionContext(owned));
	}

	async pSetProjectionPolicy ({accountId, characterId, policy, expectedProjectionRevision, idempotencyKey}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const prior = await this._pLockCommand({client, accountId, idempotencyKey});
			if (prior) {
				await client.query("COMMIT");
				return prior;
			}
			const current = await client.query(`SELECT * FROM hub.characters WHERE id = $1 AND status = 'active' AND owner_account_id = $2 FOR UPDATE`, [characterId, accountId]);
			if (!current.rowCount) throw getPolicyNotAvailableError();
			const character = getCharacter(current.rows[0]);
			if (character.projectionRevision !== expectedProjectionRevision) {
				throw new HubStoreError("PROJECTION_POLICY_CONFLICT", `Sharing settings changed on another device.`, {
					status: 409,
					details: getPolicyManagementResponse(character, await this._pGetProjectionContext(character)),
				});
			}
			// Validate before any write so a rejected policy leaves the last valid one intact.
			const validated = validateProjectionPolicy(policy);
			const invalidationMemberships = (await client.query(`
				SELECT account_id, role
				FROM hub.memberships
				WHERE campaign_id = $1 AND status = 'active'
			`, [character.campaignId])).rows;
			const updated = await client.query(`
				UPDATE hub.characters
				SET projection_policy = $2::jsonb, projection_revision = projection_revision + 1, updated_at = now()
				WHERE id = $1
				RETURNING *
			`, [characterId, JSON.stringify(validated)]);
			const characterNxt = getCharacter(updated.rows[0]);
			await this._pAppendAudit({client, campaignId: characterNxt.campaignId, actorAccountId: accountId, action: "character.projection_policy.updated", targetType: "character", targetId: characterId});
			const visibleAccountIds = invalidationMemberships
				.filter(membership => (
					canViewSharedCharacterProjection({
						character,
						accountId: membership.account_id,
						role: membership.role,
					})
					|| canViewSharedCharacterProjection({
						character: characterNxt,
						accountId: membership.account_id,
						role: membership.role,
					})
				))
				.map(membership => membership.account_id);
			await this._pAppendProjectionInvalidation({
				client,
				character: characterNxt,
				actorAccountId: accountId,
				visibleAccountIds,
			});
			const response = getPolicyManagementResponse(characterNxt, await this._pGetProjectionContext(characterNxt));
			await this._pSaveReceipt({client, accountId, idempotencyKey, commandType: "character.projection_policy.set", response});
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pCreateCharacter ({
		accountId,
		campaignId = null,
		data,
		schemaVersion,
		clientImportId,
		rulesVersionId = null,
		idempotencyKey,
		protocolVersion = null,
	}) {
		if (protocolVersion !== "7" && hasNamedModifierProtocolV2(data)) {
			throw new HubStoreError("PROTOCOL_UPDATE_REQUIRED", `Hub protocol 7 is required to import named modifier character data.`, {status: 426});
		}
		validateCloudCharacterData(data);
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const lockedPrior = await this._pLockCommandReceipt({client, accountId, idempotencyKey});
			// Current campaign authority precedes replay, as on the fresh path.
			if (campaignId) await this._pGetMembershipForUpdate({client, accountId, campaignId, roles: ["dm", "co_dm", "player"], isRequireActiveCampaign: !lockedPrior});
			if (lockedPrior) {
				const prior = await this._pResolveLockedCommandReceipt({client, prior: lockedPrior});
				await client.query("COMMIT");
				return prior;
			}
			await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1 || ':' || $2, 3))`, [accountId, clientImportId]);
			let existing = await client.query(`
				SELECT * FROM hub.characters
				WHERE owner_account_id = $1 AND client_import_id = $2
					AND campaign_id IS NOT DISTINCT FROM $3
			`, [accountId, clientImportId, campaignId]);
			if (existing.rows[0]?.status === "active") {
				const response = {character: stripProjectionPolicy(getCharacter(existing.rows[0]))};
				await this._pSaveReceipt({client, accountId, idempotencyKey, commandType: "character.create", response});
				await client.query("COMMIT");
				return response;
			}
			if (campaignId) {
				const enforcement = await this._pGetCampaignContentEnforcement({client, campaignId, isCampaignWriteLock: true});
				assertCampaignContentPolicyVersion({...enforcement, rulesVersionId});
				assertNewCharacterCampaignContent({
					...enforcement,
					character: data,
					rulesVersionId: enforcement.activeRulesVersionId,
				});
			}
			if (campaignId && data.carry) {
				const rulesResult = await client.query(`
					SELECT r.id, r.version, r.schema_version, r.rules
					FROM hub.campaigns c
					LEFT JOIN hub.rules_versions r ON r.id = c.active_rules_version_id
					WHERE c.id = $1
					FOR UPDATE OF c
				`, [campaignId]);
				const row = rulesResult.rows[0];
				assertCampaignRuleWriteFence({
					rulesVersion: row?.id
						? {
							id: row.id,
							version: Number(row.version),
							schemaVersion: Number(row.schema_version),
							rules: row.rules,
						}
						: null,
					data,
					protocolVersion,
				});
			}
			existing = await client.query(`
				SELECT * FROM hub.characters
				WHERE owner_account_id = $1 AND client_import_id = $2
					AND campaign_id IS NOT DISTINCT FROM $3
				FOR UPDATE
			`, [accountId, clientImportId, campaignId]);
			let character;
			if (existing.rowCount) {
				if (existing.rows[0].status === "archived") {
					const reactivated = await client.query(`
						UPDATE hub.characters
						SET status = 'active', campaign_id = $2, schema_version = $3,
							data = $4::jsonb, target_ref = gen_random_uuid(),
							revision = revision + 1, updated_at = now()
						WHERE id = $1
						RETURNING *
					`, [existing.rows[0].id, campaignId, schemaVersion, JSON.stringify(data)]);
					character = getCharacter(reactivated.rows[0]);
					await this._pAppendAudit({client, campaignId, actorAccountId: accountId, action: "character.reactivated", targetType: "character", targetId: character.id});
					if (campaignId) {
						await this._pAppendEvent({client, campaignId, actorAccountId: accountId, type: "character.reactivated", aggregateType: "character", aggregateId: character.id, aggregateRevision: character.revision, payload: {}});
						// Reactivation replaces the document wholesale, so peers must refetch.
						await this._pAppendProjectionInvalidation({client, character, actorAccountId: accountId});
					}
				} else character = getCharacter(existing.rows[0]);
			} else {
				const characterId = crypto.randomUUID();
				const cloneSource = await client.query(`
					SELECT id FROM hub.characters
					WHERE owner_account_id = $1 AND client_import_id = $2
					ORDER BY created_at
					LIMIT 1
				`, [accountId, clientImportId]);
				const inserted = await client.query(`
					INSERT INTO hub.characters (
						id, owner_account_id, campaign_id, client_import_id,
						cloned_from_character_id, schema_version, data
					) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
					RETURNING *
				`, [characterId, accountId, campaignId, clientImportId, cloneSource.rows[0]?.id || null, schemaVersion, JSON.stringify(data)]);
				character = getCharacter(inserted.rows[0]);
				await this._pAppendAudit({client, campaignId, actorAccountId: accountId, action: "character.created", targetType: "character", targetId: characterId});
				if (campaignId) {
					await this._pAppendEvent({
						client,
						campaignId,
						actorAccountId: accountId,
						type: "character.created",
						aggregateType: "character",
						aggregateId: characterId,
						aggregateRevision: character.revision,
						// Owner association is roster metadata, not a shared event payload.
						payload: {},
					});
				}
			}
			const response = {character: stripProjectionPolicy(character)};
			await this._pSaveReceipt({client, accountId, idempotencyKey, commandType: "character.create", response});
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pAcquireCharacterLease ({accountId, sessionId, characterId, isTakeover = false, ttlMs = 30_000, protocolVersion = null}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const campaignLookup = await client.query(`SELECT campaign_id FROM hub.characters WHERE id = $1 AND status = 'active'`, [characterId]);
			if (!campaignLookup.rowCount) throw new HubStoreError("CHARACTER_NOT_FOUND", `Character was not found.`, {status: 404});
			const expectedCampaignId = campaignLookup.rows[0].campaign_id;
			if (expectedCampaignId) await this._pGetMembershipForUpdate({client, accountId, campaignId: expectedCampaignId, roles: ["dm", "co_dm", "player"]});
			const archiveCampaign = await client.query(`SELECT campaign_id FROM hub.characters WHERE id = $1 AND status = 'active'`, [characterId]);
			if (archiveCampaign.rows[0]?.campaign_id) {
				await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 6))`, [archiveCampaign.rows[0].campaign_id]);
			}
			await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 2))`, [characterId]);
			const characterResult = await client.query(`
				SELECT * FROM hub.characters
				WHERE id = $1 AND status = 'active'
				FOR UPDATE
			`, [characterId]);
			if (!characterResult.rowCount) throw new HubStoreError("CHARACTER_NOT_FOUND", `Character was not found.`, {status: 404});
			const character = getCharacter(characterResult.rows[0]);
			if (character.ownerAccountId !== accountId) throw new HubStoreError("FORBIDDEN", `Only the owner can edit this character.`, {status: 403});
			if (
				protocolVersion !== "7"
				&& (
					hasNamedModifierProtocolV2(character.data)
					|| (await this._pHasNamedModifierProtocolV2History({client, characterIds: [character.id]})).has(character.id)
				)
			) {
				throw new HubStoreError("PROTOCOL_UPDATE_REQUIRED", `Hub protocol 7 is required to edit this character.`, {status: 426});
			}
			if (character.campaignId !== expectedCampaignId) throw new HubStoreError("REVISION_CONFLICT", `Character campaign changed.`, {status: 409});
			const leaseResult = await client.query(`
				SELECT character_id, session_id, epoch, expires_at
				FROM hub.character_leases
				WHERE character_id = $1
				FOR UPDATE
			`, [characterId]);
			const current = leaseResult.rows[0];
			const isActive = current && current.expires_at > new Date();
			if (isActive && current.session_id !== sessionId && !isTakeover) {
				throw new HubStoreError("LEASE_HELD", `Character is being edited by another device.`, {
					status: 409,
					details: {expiresAt: current.expires_at},
				});
			}
			const isSame = isActive && current.session_id === sessionId;
			const epoch = isSame ? Number(current.epoch) : character.leaseEpoch + 1;
			const expiresAt = new Date(Date.now() + ttlMs);
			if (!isSame) {
				await client.query(`UPDATE hub.characters SET lease_epoch = $2 WHERE id = $1`, [characterId, epoch]);
			}
			await client.query(`
				INSERT INTO hub.character_leases (character_id, session_id, epoch, expires_at)
				VALUES ($1, $2, $3, $4)
				ON CONFLICT (character_id) DO UPDATE
				SET session_id = EXCLUDED.session_id, epoch = EXCLUDED.epoch,
					expires_at = EXCLUDED.expires_at, updated_at = now()
			`, [characterId, sessionId, epoch, expiresAt]);
			await client.query("COMMIT");
			return {characterId, sessionId, epoch, expiresAt};
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pReleaseCharacterLease ({accountId, sessionId, characterId, leaseEpoch, expiresAt}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 2))`, [characterId]);
			const characterResult = await client.query(`
				SELECT owner_account_id
				FROM hub.characters
				WHERE id = $1 AND status = 'active'
				FOR UPDATE
			`, [characterId]);
			if (!characterResult.rowCount) throw new HubStoreError("CHARACTER_NOT_FOUND", `Character was not found.`, {status: 404});
			if (characterResult.rows[0].owner_account_id !== accountId) {
				throw new HubStoreError("FORBIDDEN", `Only the owner can release this character editor.`, {status: 403});
			}
			const leaseResult = await client.query(`
				SELECT session_id, epoch, expires_at
				FROM hub.character_leases
				WHERE character_id = $1
				FOR UPDATE
			`, [characterId]);
			const lease = leaseResult.rows[0];
			if (!lease || lease.expires_at <= new Date()) {
				if (lease) await client.query(`DELETE FROM hub.character_leases WHERE character_id = $1`, [characterId]);
				await client.query("COMMIT");
				return {released: false};
			}
			if (lease.session_id !== sessionId) {
				throw new HubStoreError("LEASE_HELD", `Character is being edited by another device.`, {
					status: 409,
					details: {expiresAt: lease.expires_at},
				});
			}
			if (Number(lease.epoch) !== leaseEpoch || lease.expires_at.toISOString() !== new Date(expiresAt).toISOString()) {
				await client.query("COMMIT");
				return {released: false};
			}
			await client.query(`DELETE FROM hub.character_leases WHERE character_id = $1`, [characterId]);
			await client.query("COMMIT");
			return {released: true};
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pPatchCharacter ({
		accountId,
		sessionId,
		characterId,
		baseRevision,
		leaseEpoch,
		patches,
		activity = null,
		rulesVersionId = null,
		idempotencyKey,
		protocolVersion = null,
	}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const lockedPrior = await this._pLockCommandReceipt({client, accountId, idempotencyKey});
			const campaignLookup = await client.query(`SELECT campaign_id FROM hub.characters WHERE id = $1 AND status = 'active'`, [characterId]);
			if (lockedPrior) {
				// Ownership is immutable, but a campaign seat is current authority and must still admit the replay.
				const currentCampaignId = campaignLookup.rows[0]?.campaign_id;
				if (currentCampaignId) await this._pGetMembershipForUpdate({client, accountId, campaignId: currentCampaignId, roles: ["dm", "co_dm", "player"], isRequireActiveCampaign: false});
				// A replayed outcome can carry named-modifier data, so the protocol-7 fence applies to it too.
				if (protocolVersion !== "7") {
					const current = await client.query(`SELECT id, data FROM hub.characters WHERE id = $1`, [characterId]);
					if (
						current.rowCount
						&& (
							hasNamedModifierProtocolV2(current.rows[0].data)
							|| (await this._pHasNamedModifierProtocolV2History({client, characterIds: [characterId]})).has(characterId)
						)
					) {
						throw new HubStoreError("PROTOCOL_UPDATE_REQUIRED", `Hub protocol 7 is required to edit this character.`, {status: 426});
					}
				}
				const prior = await this._pResolveLockedCommandReceipt({client, prior: lockedPrior});
				await client.query("COMMIT");
				return prior;
			}
			if (!campaignLookup.rowCount) throw new HubStoreError("CHARACTER_NOT_FOUND", `Character was not found.`, {status: 404});
			const expectedCampaignId = campaignLookup.rows[0].campaign_id;
			if (expectedCampaignId) await this._pGetMembershipForUpdate({client, accountId, campaignId: expectedCampaignId, roles: ["dm", "co_dm", "player"]});
			await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 2))`, [characterId]);
			const characterResult = await client.query(`
				SELECT * FROM hub.characters
				WHERE id = $1 AND status = 'active'
				FOR UPDATE
			`, [characterId]);
			if (!characterResult.rowCount) throw new HubStoreError("CHARACTER_NOT_FOUND", `Character was not found.`, {status: 404});
			const character = getCharacter(characterResult.rows[0]);
			if (character.ownerAccountId !== accountId) throw new HubStoreError("FORBIDDEN", `Only the owner can edit this character.`, {status: 403});
			if (character.campaignId !== expectedCampaignId) throw new HubStoreError("REVISION_CONFLICT", `Character campaign changed.`, {status: 409});
			if (
				protocolVersion !== "7"
				&& (
					hasNamedModifierProtocolV2(character.data)
					|| (await this._pHasNamedModifierProtocolV2History({client, characterIds: [character.id]})).has(character.id)
				)
			) {
				throw new HubStoreError("PROTOCOL_UPDATE_REQUIRED", `Hub protocol 7 is required to edit this character.`, {status: 426});
			}
			const leaseResult = await client.query(`
				SELECT session_id, epoch, expires_at
				FROM hub.character_leases
				WHERE character_id = $1
				FOR UPDATE
			`, [characterId]);
			const lease = leaseResult.rows[0];
			if (!lease || lease.expires_at <= new Date()) throw new HubStoreError("LEASE_EXPIRED", `Character edit lease expired.`, {status: 409});
			if (lease.session_id !== sessionId || Number(lease.epoch) !== leaseEpoch) {
				throw new HubStoreError("LEASE_FENCED", `This device no longer holds the character lease.`, {status: 409});
			}
			if (character.revision !== baseRevision) {
				throw new HubStoreError("REVISION_CONFLICT", `Character revision changed.`, {
					status: 409,
					details: {revision: character.revision, character},
				});
			}
			const normalizedActivity = normalizeCharacterPatchActivity(activity);
			const isDocumentMutation = !!patches?.length;
			const data = applyJsonPatch(character.data, patches);
			// The current sheet writes a fresh `/carry` on every save whose document
			// otherwise changes, so its absence identifies a writer that predates carry
			// authority. An allowlist of "carry-relevant paths" could never be complete.
			if (patches?.length && !hasFreshCarryWrite(patches)) stripCarryAuthority(data);
			if (character.campaignId && (data.carry || getCampaignRuleGovernedChanges({before: character.data, after: data}).length)) {
				const rulesResult = await client.query(`
					SELECT r.id, r.version, r.schema_version, r.rules
					FROM hub.campaigns c
					LEFT JOIN hub.rules_versions r ON r.id = c.active_rules_version_id
					WHERE c.id = $1
					FOR UPDATE OF c
				`, [character.campaignId]);
				const row = rulesResult.rows[0];
				const rulesVersion = row?.id
					? {
						id: row.id,
						version: Number(row.version),
						schemaVersion: Number(row.schema_version),
						rules: row.rules,
					}
					: null;
				if (data.carry) {
					assertCampaignRuleWriteFence({
						rulesVersion,
						data,
						protocolVersion,
					});
				}
				assertCampaignRuleGovernedWriteFence({rulesVersion, before: character.data, after: data, rulesVersionId, protocolVersion});
			}
			validateCloudCharacterData(data);
			if (character.campaignId) {
				const enforcement = await this._pGetCampaignContentEnforcement({client, campaignId: character.campaignId});
				assertCampaignContentPolicyVersion({...enforcement, rulesVersionId});
				assertCharacterCampaignContentMutation({
					...enforcement,
					before: character.data,
					after: data,
					rulesVersionId: enforcement.activeRulesVersionId,
				});
			}
			const characterNxt = isDocumentMutation
				? getCharacter((await client.query(`
					UPDATE hub.characters
					SET data = $2::jsonb, revision = revision + 1, updated_at = now()
					WHERE id = $1
					RETURNING *
				`, [characterId, JSON.stringify(data)])).rows[0])
				: character;
			if (characterNxt.campaignId && isDocumentMutation) {
				await this._pAppendEvent({
					client,
					campaignId: characterNxt.campaignId,
					actorAccountId: accountId,
					type: "character.patched",
					aggregateType: "character",
					aggregateId: characterId,
					aggregateRevision: characterNxt.revision,
					visibility: "actor_and_dm",
					payload: {patches},
				});
			}
			if (characterNxt.campaignId && normalizedActivity) {
				const {type, ...payload} = normalizedActivity;
				await this._pAppendAudit({
					client,
					campaignId: characterNxt.campaignId,
					actorAccountId: accountId,
					action: type,
					targetType: "character",
					targetId: characterId,
					details: normalizedActivity,
				});
				await this._pAppendEvent({
					client,
					campaignId: characterNxt.campaignId,
					actorAccountId: accountId,
					type,
					aggregateType: "character",
					aggregateId: characterId,
					aggregateRevision: characterNxt.revision,
					visibility: "all_members",
					payload,
				});
			}
			if (characterNxt.campaignId && isDocumentMutation) {
				await this._pAppendProjectionInvalidation({client, character: characterNxt, actorAccountId: accountId});
			}
			const response = {character: stripProjectionPolicy(characterNxt)};
			await this._pSaveReceipt({client, accountId, idempotencyKey, commandType: "character.patch", response});
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pCloneCharacter ({accountId, characterId, campaignId, rulesVersionId = null, idempotencyKey}) {
		return this._pCopyOrMoveCharacter({accountId, characterId, campaignId, rulesVersionId, idempotencyKey, isMove: false});
	}

	async pMoveCharacter ({accountId, characterId, campaignId, rulesVersionId = null, idempotencyKey}) {
		return this._pCopyOrMoveCharacter({accountId, characterId, campaignId, rulesVersionId, idempotencyKey, isMove: true});
	}

	async _pCopyOrMoveCharacter ({accountId, characterId, campaignId, rulesVersionId = null, idempotencyKey, isMove}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const lockedPrior = await this._pLockCommandReceipt({client, accountId, idempotencyKey});
			if (lockedPrior) {
				// Current destination authority precedes replay, as on the fresh path.
				await this._pGetMembershipForUpdate({client, accountId, campaignId, roles: ["dm", "co_dm", "player"], isRequireActiveCampaign: false});
				const prior = await this._pResolveLockedCommandReceipt({client, prior: lockedPrior});
				await client.query("COMMIT");
				return prior;
			}
			const sourceCampaignLookup = await client.query(`SELECT campaign_id FROM hub.characters WHERE id = $1 AND status = 'active'`, [characterId]);
			if (!sourceCampaignLookup.rowCount) throw new HubStoreError("CHARACTER_NOT_FOUND", `Character was not found.`, {status: 404});
			for (const campaignLockId of [sourceCampaignLookup.rows[0].campaign_id, campaignId].filter(Boolean).sort()) {
				await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 6))`, [campaignLockId]);
			}
			await this._pGetMembershipForUpdate({client, accountId, campaignId, roles: ["dm", "co_dm", "player"]});
			if (isMove && sourceCampaignLookup.rows[0].campaign_id) {
				await this._pCancelSemanticOperationsForLifecycle({
					client,
					campaignId: sourceCampaignLookup.rows[0].campaign_id,
					actorAccountId: accountId,
					characterIds: [characterId],
				});
				await this._pLockLifecycleCharacters({client, campaignId: sourceCampaignLookup.rows[0].campaign_id, characterIds: [characterId]});
			}
			await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 2))`, [characterId]);
			const characterResult = await client.query(`
				SELECT * FROM hub.characters
				WHERE id = $1 AND status = 'active'
				FOR UPDATE
			`, [characterId]);
			if (!characterResult.rowCount) throw new HubStoreError("CHARACTER_NOT_FOUND", `Character was not found.`, {status: 404});
			const source = getCharacter(characterResult.rows[0]);
			if (source.ownerAccountId !== accountId) throw new HubStoreError("FORBIDDEN", `Only the owner can ${isMove ? "move" : "clone"} this character.`, {status: 403});
			if (!isMove || source.campaignId !== campaignId) {
				const enforcement = await this._pGetCampaignContentEnforcement({client, campaignId, isCampaignWriteLock: true});
				assertCampaignContentPolicyVersion({...enforcement, rulesVersionId});
				assertNewCharacterCampaignContent({
					...enforcement,
					character: source.data,
					rulesVersionId: enforcement.activeRulesVersionId,
				});
			}
			const destinationRulesResult = await client.query(`
				SELECT r.id, r.version, r.schema_version, r.rules, b.content_hash
				FROM hub.campaigns c
				LEFT JOIN hub.rules_versions r ON r.id = c.active_rules_version_id
				LEFT JOIN hub.brew_bundle_versions b ON b.id = c.active_brew_bundle_version_id
				WHERE c.id = $1
				FOR UPDATE OF c
			`, [campaignId]);
			const destinationRulesRow = destinationRulesResult.rows[0];
			const destinationRulesVersion = destinationRulesRow?.id
				? {
					id: destinationRulesRow.id,
					version: Number(destinationRulesRow.version),
					schemaVersion: Number(destinationRulesRow.schema_version),
					rules: destinationRulesRow.rules,
				}
				: null;
			const destinationData = prepareCampaignTransitionData({
				data: source.data,
				rulesVersion: destinationRulesVersion,
				brewBundleHash: destinationRulesRow?.content_hash ?? null,
			});

			let character;
			let action;
			const characterNameSnapshot = createCharacterDisplayNameSnapshot(source.data?.name);
			if (isMove) {
				if (source.campaignId) {
					await this._pCancelIncomingForCharacter({client, campaignId: source.campaignId, characterId, actorAccountId: accountId});
				}
				const activeLease = await client.query(`
					SELECT 1 FROM hub.character_leases
					WHERE character_id = $1 AND expires_at > now()
					FOR UPDATE
				`, [characterId]);
				if (activeLease.rowCount) throw new HubStoreError("LEASE_HELD", `Release the active editor before moving.`, {status: 409});
				const busy = await client.query(`SELECT 1 FROM hub.transfers WHERE status = 'reserved' AND source_character_id = $1 LIMIT 1`, [characterId]);
				if (busy.rowCount) throw new HubStoreError("CHARACTER_BUSY", `Resolve outgoing transfers before moving.`, {status: 409});
				const updated = await client.query(`
					UPDATE hub.characters
					SET campaign_id = $2, client_import_id = NULL, data = $3::jsonb, target_ref = gen_random_uuid(),
						operation_watermark = CASE WHEN campaign_id IS DISTINCT FROM $2 THEN 0 ELSE operation_watermark END,
						revision = revision + 1, updated_at = now()
					WHERE id = $1
					RETURNING *
				`, [characterId, campaignId, JSON.stringify(destinationData)]);
				character = getCharacter(updated.rows[0]);
				action = "character.moved";
			} else {
				const cloneId = crypto.randomUUID();
				const data = {...destinationData, name: `${source.data.name || "Character"} (Copy)`};
				delete data.id;
				const inserted = await client.query(`
					INSERT INTO hub.characters (
						id, owner_account_id, campaign_id, cloned_from_character_id, schema_version, data, projection_policy
					) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb)
					RETURNING *
				`, [cloneId, accountId, campaignId, characterId, source.schemaVersion, JSON.stringify(data), JSON.stringify(source.projectionPolicy ?? getDefaultProjectionPolicy())]);
				character = getCharacter(inserted.rows[0]);
				action = "character.cloned";
			}
			await this._pAppendAudit({client, campaignId, actorAccountId: accountId, action, targetType: "character", targetId: character.id, details: {sourceCampaignId: source.campaignId, sourceCharacterId: source.id}});
			if (isMove && source.campaignId && source.campaignId !== campaignId) {
				await this._pAppendEvent({
					client,
					campaignId: source.campaignId,
					actorAccountId: accountId,
					type: "character.moved_out",
					aggregateType: "character",
					aggregateId: character.id,
					aggregateRevision: character.revision,
					payload: {targetCampaignId: campaignId, characterNameSnapshot},
				});
			}
			await this._pAppendEvent({
				client,
				campaignId,
				actorAccountId: accountId,
				type: action,
				aggregateType: "character",
				aggregateId: character.id,
				aggregateRevision: character.revision,
				payload: {
					sourceCampaignId: source.campaignId,
					sourceCharacterId: source.id,
					...(isMove ? {characterNameSnapshot} : {}),
				},
			});
			if (isMove && source.campaignId && source.campaignId !== campaignId) {
				await this._pAppendProjectionInvalidation({
					client,
					character: source,
					actorAccountId: accountId,
				});
			}
			await this._pAppendProjectionInvalidation({client, character, actorAccountId: accountId});
			const response = {character: stripProjectionPolicy(character)};
			await this._pSaveReceipt({client, accountId, idempotencyKey, commandType: action, response});
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pArchiveCharacter ({accountId, characterId, idempotencyKey}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const prior = await this._pLockCommand({client, accountId, idempotencyKey});
			if (prior) {
				await client.query("COMMIT");
				return prior;
			}
			const campaignLookup = await client.query(`SELECT campaign_id FROM hub.characters WHERE id = $1 AND status = 'active'`, [characterId]);
			if (!campaignLookup.rowCount) throw new HubStoreError("CHARACTER_NOT_FOUND", `Character was not found.`, {status: 404});
			if (campaignLookup.rows[0].campaign_id) {
				await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 6))`, [campaignLookup.rows[0].campaign_id]);
				await this._pCancelSemanticOperationsForLifecycle({
					client,
					campaignId: campaignLookup.rows[0].campaign_id,
					actorAccountId: accountId,
					characterIds: [characterId],
				});
				await this._pLockLifecycleCharacters({client, campaignId: campaignLookup.rows[0].campaign_id, characterIds: [characterId]});
			}
			await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 2))`, [characterId]);
			const existing = await client.query(`SELECT * FROM hub.characters WHERE id = $1 AND owner_account_id = $2 AND status = 'active' FOR UPDATE`, [characterId, accountId]);
			if (!existing.rowCount) throw new HubStoreError("CHARACTER_NOT_FOUND", `Character was not found.`, {status: 404});
			const characterBefore = getCharacter(existing.rows[0]);
			if (characterBefore.campaignId) {
				await this._pCancelIncomingForCharacter({client, campaignId: characterBefore.campaignId, characterId, actorAccountId: accountId});
			}
			const reserved = await client.query(`SELECT 1 FROM hub.transfers WHERE status = 'reserved' AND source_character_id = $1 LIMIT 1`, [characterId]);
			if (reserved.rowCount) throw new HubStoreError("CHARACTER_BUSY", `Resolve outgoing transfers before archiving.`, {status: 409});
			const result = await client.query(`UPDATE hub.characters SET status = 'archived', revision = revision + 1, updated_at = now() WHERE id = $1 RETURNING *`, [characterId]);
			const character = getCharacter(result.rows[0]);
			await client.query(`DELETE FROM hub.character_leases WHERE character_id = $1`, [characterId]);
			await this._pAppendAudit({client, campaignId: character.campaignId, actorAccountId: accountId, action: "character.archived", targetType: "character", targetId: characterId});
			if (character.campaignId) {
				await this._pAppendEvent({client, campaignId: character.campaignId, actorAccountId: accountId, type: "character.archived", aggregateType: "character", aggregateId: characterId, aggregateRevision: character.revision});
				await this._pAppendProjectionInvalidation({
					client,
					character: characterBefore,
					actorAccountId: accountId,
				});
			}
			const response = {ok: true};
			await this._pSaveReceipt({client, accountId, idempotencyKey, commandType: "character.archive", response});
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pGetCampaignContext ({accountId, campaignId}) {
		const result = await this._pool.query(`
			SELECT
				c.id AS campaign_id, c.status AS campaign_status,
				m.role AS membership_role, m.provider_labels_shared, m.provider_labels_consent_context,
				b.id AS brew_id, b.version AS brew_version, b.content_hash,
				b.content, b.manifest,
				r.id AS rules_id, r.version AS rules_version,
				r.schema_version AS rules_schema_version, r.rules,
				r.created_at AS rules_created_at
			FROM hub.campaigns c
			JOIN hub.memberships m
				ON m.campaign_id = c.id
				AND m.account_id = $2
				AND m.status = 'active'
			LEFT JOIN hub.brew_bundle_versions b ON b.id = c.active_brew_bundle_version_id
			LEFT JOIN hub.rules_versions r ON r.id = c.active_rules_version_id
			WHERE c.id = $1 AND c.status <> 'deleting'
		`, [campaignId, accountId]);
		if (!result.rowCount) throw new HubStoreError("CAMPAIGN_NOT_FOUND", `Campaign is unavailable.`, {status: 404});
		const row = result.rows[0];
		return {
			campaignId: row.campaign_id,
			membership: {
				role: row.membership_role,
				providerLabelsShared: row.provider_labels_shared,
				providerLabelsConsentContext: row.provider_labels_consent_context,
			},
			brewBundle: row.brew_id ? {
				id: row.brew_id,
				campaignId: row.campaign_id,
				version: Number(row.brew_version),
				contentHash: row.content_hash,
				content: row.content,
				manifest: row.manifest,
			} : null,
			rulesVersion: row.rules_id ? {
				...getPublicCampaignRulesVersion({
					id: row.rules_id,
					campaignId: row.campaign_id,
					version: Number(row.rules_version),
					schemaVersion: Number(row.rules_schema_version),
					rules: row.rules,
					createdAt: row.rules_created_at,
				}),
			} : null,
			capabilities: {
				peerSourceCosts: getPeerSourceCostsCampaignCapability({
					isEnabled: row.campaign_status === "active"
						&& Boolean(row.rules_id)
						&& this._isPeerSourceCostsEnabled(campaignId)
						&& isRulesVersionPeerTargetingEnabled({schemaVersion: row.rules_schema_version, rules: row.rules}),
				}),
				multiTargetOperations: getMultiTargetOperationsCampaignCapability({
					isEnabled: row.campaign_status === "active"
						&& Boolean(row.rules_id)
						&& this._isMultiTargetOperationsEnabled(campaignId)
						&& isRulesVersionPeerTargetingEnabled({schemaVersion: row.rules_schema_version, rules: row.rules}),
				}),
			},
		};
	}

	async pGetPeerSourceCostsCapability ({accountId, campaignId}) {
		const membership = await this.pGetMembership({accountId, campaignId});
		if (!membership) throw new HubStoreError("CAMPAIGN_NOT_FOUND", `Campaign is unavailable.`, {status: 404});
		const result = await this._pool.query(`
			SELECT status, active_rules_version_id
			FROM hub.campaigns
			WHERE id = $1 AND status <> 'deleting'
		`, [campaignId]);
		return getPeerSourceCostsCampaignCapability({
			isEnabled: result.rows[0]?.status === "active"
				&& Boolean(result.rows[0]?.active_rules_version_id)
				&& this._isPeerSourceCostsEnabled(campaignId),
		});
	}

	async pCampaignRequiresProtocol4 ({campaignId}) {
		const result = await this._pool.query(`
			SELECT EXISTS (
				SELECT 1
				FROM hub.semantic_operations
				WHERE campaign_id = $1 AND source_cost_version IS NOT NULL
			) AS required
		`, [campaignId]);
		return result.rows[0]?.required === true;
	}

	async pGetMultiTargetOperationsCapability ({accountId, campaignId}) {
		const membership = await this.pGetMembership({accountId, campaignId});
		if (!membership) throw new HubStoreError("CAMPAIGN_NOT_FOUND", `Campaign is unavailable.`, {status: 404});
		const result = await this._pool.query(`
			SELECT status, active_rules_version_id
			FROM hub.campaigns
			WHERE id = $1 AND status <> 'deleting'
		`, [campaignId]);
		return getMultiTargetOperationsCampaignCapability({
			isEnabled: result.rows[0]?.status === "active"
				&& Boolean(result.rows[0]?.active_rules_version_id)
				&& this._isMultiTargetOperationsEnabled(campaignId),
		});
	}

	async pCheckMultiTargetOperationsCampaignReadiness ({campaignIds}) {
		return pCheckMultiTargetOperationsCampaignReadiness({
			queryable: this._pool,
			campaignIds,
		});
	}

	async pCampaignRequiresProtocol6 ({campaignId}) {
		const result = await this._pool.query(`
			SELECT multi_target_first_operation_id IS NOT NULL AS required
			FROM hub.campaigns
			WHERE id = $1
		`, [campaignId]);
		return result.rows[0]?.required === true;
	}

	async pGetCampaignCompatibility ({accountId, campaignId}) {
		const membership = await this.pGetMembership({accountId, campaignId});
		if (!membership) throw new HubStoreError("CAMPAIGN_NOT_FOUND", `Campaign is unavailable.`, {status: 404});
		const result = await this._pool.query(`
			SELECT
				c.id AS campaign_id,
				b.id AS brew_id, b.version AS brew_version, b.content_hash, b.manifest,
				r.id AS rules_id, r.version AS rules_version, r.schema_version AS rules_schema_version, r.rules
			FROM hub.campaigns c
			LEFT JOIN hub.brew_bundle_versions b ON b.id = c.active_brew_bundle_version_id
			LEFT JOIN hub.rules_versions r ON r.id = c.active_rules_version_id
			WHERE c.id = $1 AND c.status <> 'deleting'
		`, [campaignId]);
		if (!result.rowCount) throw new HubStoreError("CAMPAIGN_NOT_FOUND", `Campaign is unavailable.`, {status: 404});
		const row = result.rows[0];
		return {
			campaignId: row.campaign_id,
			brewBundle: row.brew_id
				? {
					id: row.brew_id,
					version: Number(row.brew_version),
					contentHash: row.content_hash,
					documentCount: row.manifest?.documentCount || 0,
				}
				: null,
			rulesVersion: row.rules_id
				? (() => {
					const version = getPublicCampaignRulesVersion({
						id: row.rules_id,
						campaignId: row.campaign_id,
						version: Number(row.rules_version),
						schemaVersion: Number(row.rules_schema_version),
						rules: row.rules,
					});
					return {id: version.id, version: version.version, rules: version.rules};
				})()
				: null,
		};
	}

	async pCreateBrewBundleVersion ({accountId, campaignId, contentHash, content, manifest, idempotencyKey}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const prior = await this._pLockCommand({client, accountId, idempotencyKey});
			// Current authority is checked before any stored outcome is replayed.
			const membership = await this._pGetMembershipForUpdate({client, accountId, campaignId, roles: ["dm", "co_dm"]});
			if (prior) {
				await client.query("COMMIT");
				return prior;
			}
			await client.query(`SELECT id FROM hub.campaigns WHERE id = $1 FOR UPDATE`, [campaignId]);
			validateCampaignBrewBundle(content);
			await pGetCampaignContentCatalog({brewBundle: {content}});
			const existing = await client.query(`
				SELECT * FROM hub.brew_bundle_versions
				WHERE campaign_id = $1 AND content_hash = $2
			`, [campaignId, contentHash]);
			let row = existing.rows[0];
			if (!row) {
				const inserted = await client.query(`
					INSERT INTO hub.brew_bundle_versions (
						id, campaign_id, version, content_hash, content, manifest, created_by_membership_id
					) VALUES (
						$1, $2,
						COALESCE((SELECT max(version) + 1 FROM hub.brew_bundle_versions WHERE campaign_id = $2), 1),
						$3, $4::jsonb, $5::jsonb, $6
					)
					RETURNING *
				`, [crypto.randomUUID(), campaignId, contentHash, JSON.stringify(content), JSON.stringify(manifest), membership.id]);
				row = inserted.rows[0];
				await this._pAppendAudit({client, campaignId, actorAccountId: accountId, action: "brew.created", targetType: "brew_bundle_version", targetId: row.id});
			}
			const response = {brewBundle: {
				id: row.id,
				campaignId: row.campaign_id,
				version: Number(row.version),
				contentHash: row.content_hash,
				content: row.content,
				manifest: row.manifest,
				createdAt: row.created_at,
			}};
			await this._pSaveReceipt({client, accountId, idempotencyKey, commandType: "brew.create", response});
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pActivateBrewBundleVersion ({accountId, campaignId, brewBundleId, expectedActiveBrewBundleVersionId, idempotencyKey}) {
		return this._pActivateCampaignVersion({accountId, campaignId, versionId: brewBundleId, expectedActiveVersionId: expectedActiveBrewBundleVersionId, idempotencyKey, kind: "brew"});
	}

	async pListBrewBundleVersions ({accountId, campaignId}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
			const membershipResult = await client.query(`
				SELECT m.role, c.active_brew_bundle_version_id
				FROM hub.memberships m
				JOIN hub.campaigns c ON c.id = m.campaign_id AND c.status <> 'deleting'
				WHERE m.campaign_id = $1 AND m.account_id = $2 AND m.status = 'active'
			`, [campaignId, accountId]);
			if (!membershipResult.rowCount) {
				throw new HubStoreError("CAMPAIGN_NOT_FOUND", `Campaign is unavailable.`, {status: 404});
			}
			const canManage = ["dm", "co_dm"].includes(membershipResult.rows[0].role);
			const activeBrewBundleVersionId = membershipResult.rows[0].active_brew_bundle_version_id || null;
			const versionsResult = await client.query(`
				SELECT v.id, v.version, v.content_hash, v.content, v.manifest, v.created_at, a.display_name AS created_by_display_name
				FROM hub.brew_bundle_versions v
				LEFT JOIN hub.memberships cm ON cm.id = v.created_by_membership_id
				LEFT JOIN hub.accounts a ON a.id = cm.account_id
				WHERE v.campaign_id = $1 AND ($2::boolean OR v.id = $3::uuid)
				ORDER BY v.version DESC
			`, [campaignId, canManage, activeBrewBundleVersionId]);
			const response = {
				campaignId,
				activeBrewBundleVersionId,
				canManage,
				versions: versionsResult.rows.map(row => getPublicCampaignBrewVersion({
					id: row.id,
					version: row.version,
					contentHash: row.content_hash,
					content: row.content,
					manifest: row.manifest,
					createdAt: row.created_at,
					createdBy: row.created_by_display_name ? {displayName: row.created_by_display_name} : null,
					isActive: row.id === activeBrewBundleVersionId,
				})),
			};
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pDeactivateBrewBundle ({accountId, campaignId, expectedBrewBundleVersionId, idempotencyKey}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const prior = await this._pLockCommand({client, accountId, idempotencyKey});
			// Current authority is checked before any stored outcome is replayed.
			await this._pGetMembershipForUpdate({client, accountId, campaignId, roles: ["dm", "co_dm"]});
			if (prior) {
				await client.query("COMMIT");
				return prior;
			}
			const campaignResult = await client.query(`
				SELECT c.active_brew_bundle_version_id, v.version
				FROM hub.campaigns c
				LEFT JOIN hub.brew_bundle_versions v ON v.id = c.active_brew_bundle_version_id
				WHERE c.id = $1
				FOR UPDATE OF c
			`, [campaignId]);
			const activeBrewBundleVersionId = campaignResult.rows[0]?.active_brew_bundle_version_id || null;
			if (!activeBrewBundleVersionId || activeBrewBundleVersionId !== expectedBrewBundleVersionId) {
				throw new HubStoreError("BREW_VERSION_STALE", `Campaign homebrew changed before it was removed.`, {
					status: 409,
					details: {activeBrewBundleVersionId},
				});
			}
			const version = Number(campaignResult.rows[0].version);
			await client.query(`UPDATE hub.campaigns SET active_brew_bundle_version_id = NULL, updated_at = now() WHERE id = $1`, [campaignId]);
			await this._pAppendAudit({client, campaignId, actorAccountId: accountId, action: "brew.deactivated", targetType: "brew_bundle_version", targetId: activeBrewBundleVersionId});
			await this._pAppendEvent({client, campaignId, actorAccountId: accountId, type: "brew.deactivated", aggregateType: "brew_bundle_version", aggregateId: activeBrewBundleVersionId, payload: {version}});
			const response = {brewBundle: null, deactivatedBrewBundleId: activeBrewBundleVersionId, version};
			await this._pSaveReceipt({client, accountId, idempotencyKey, commandType: "brew.deactivated", response});
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pCreateRulesVersion ({accountId, campaignId, schemaVersion, rules, idempotencyKey}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const lockedPrior = await this._pLockCommandReceipt({client, accountId, idempotencyKey});
			// Current authority is checked before a stored outcome, or a reused key, is disclosed.
			const membership = await this._pGetMembershipForUpdate({client, accountId, campaignId, roles: ["dm", "co_dm"]});
			if (lockedPrior) {
				const prior = await this._pResolveLockedCommandReceipt({client, prior: lockedPrior});
				await client.query("COMMIT");
				return prior;
			}
			await client.query(`SELECT id FROM hub.campaigns WHERE id = $1 FOR UPDATE`, [campaignId]);
			const inserted = await client.query(`
				INSERT INTO hub.rules_versions (
					id, campaign_id, version, schema_version, rules, created_by_membership_id
				) VALUES (
					$1, $2,
					COALESCE((SELECT max(version) + 1 FROM hub.rules_versions WHERE campaign_id = $2), 1),
					$3, $4::jsonb, $5
				)
				RETURNING *
			`, [crypto.randomUUID(), campaignId, schemaVersion, JSON.stringify(rules), membership.id]);
			const row = inserted.rows[0];
			const response = {rulesVersion: {
				...getPublicCampaignRulesVersion({
					id: row.id,
					campaignId: row.campaign_id,
					version: Number(row.version),
					schemaVersion: row.schema_version,
					rules: row.rules,
					createdAt: row.created_at,
				}, {isIncludePolicy: true}),
			}};
			await this._pAppendAudit({client, campaignId, actorAccountId: accountId, action: "rules.created", targetType: "rules_version", targetId: row.id});
			await this._pSaveReceipt({client, accountId, idempotencyKey, commandType: "rules.create", response});
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pActivateRulesVersion ({accountId, campaignId, rulesVersionId, idempotencyKey}) {
		return this._pActivateCampaignVersion({accountId, campaignId, versionId: rulesVersionId, idempotencyKey, kind: "rules"});
	}

	async pGetRulesPolicyManagement ({accountId, campaignId}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
			const membershipResult = await client.query(`
				SELECT role
				FROM hub.memberships
				WHERE campaign_id = $1 AND account_id = $2 AND status = 'active'
			`, [campaignId, accountId]);
			if (!membershipResult.rowCount) {
				throw new HubStoreError("CAMPAIGN_NOT_FOUND", `Campaign is unavailable.`, {status: 404});
			}
			if (!["dm", "co_dm"].includes(membershipResult.rows[0].role)) {
				throw new HubStoreError("FORBIDDEN", `This campaign role cannot manage rules.`, {status: 403});
			}
			const campaignResult = await client.query(`
				SELECT active_rules_version_id
				FROM hub.campaigns
				WHERE id = $1 AND status <> 'deleting'
			`, [campaignId]);
			if (!campaignResult.rowCount) {
				throw new HubStoreError("CAMPAIGN_NOT_FOUND", `Campaign is unavailable.`, {status: 404});
			}
			const versionsResult = await client.query(`
				SELECT *
				FROM hub.rules_versions
				WHERE campaign_id = $1
				ORDER BY version DESC
			`, [campaignId]);
			const response = {
				campaignId,
				activeRulesVersionId: campaignResult.rows[0].active_rules_version_id,
				versions: versionsResult.rows.map(row => getPublicCampaignRulesVersion({
					id: row.id,
					campaignId: row.campaign_id,
					version: Number(row.version),
					schemaVersion: row.schema_version,
					rules: row.rules,
					createdAt: row.created_at,
				}, {isIncludePolicy: true})),
			};
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pCreateAndActivateRulesPolicy ({
		accountId,
		campaignId,
		policy,
		expectedActiveRulesVersionId,
		idempotencyKey,
	}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const lockedPrior = await this._pLockCommandReceipt({client, accountId, idempotencyKey});
			// Current authority is checked before a stored outcome, or a reused key, is disclosed.
			const membership = await this._pGetMembershipForUpdate({
				client,
				accountId,
				campaignId,
				roles: ["dm", "co_dm"],
			});
			if (lockedPrior) {
				const prior = await this._pResolveLockedCommandReceipt({client, prior: lockedPrior});
				await client.query("COMMIT");
				return prior;
			}
			const campaignResult = await client.query(`
				SELECT c.active_rules_version_id, b.content AS brew_content
				FROM hub.campaigns c
				LEFT JOIN hub.brew_bundle_versions b ON b.id = c.active_brew_bundle_version_id
				WHERE c.id = $1 AND c.status = 'active'
				FOR UPDATE OF c
			`, [campaignId]);
			if (!campaignResult.rowCount) {
				throw new HubStoreError("CAMPAIGN_NOT_FOUND", `Campaign is unavailable.`, {status: 404});
			}
			const normalizedPolicy = normalizeCampaignRulesPolicyForStorage(policy);
			assertCampaignContentPolicyCatalog({
				policy: normalizedPolicy,
				contentCatalog: await pGetCampaignContentCatalog({
					brewBundle: campaignResult.rows[0].brew_content
						? {content: campaignResult.rows[0].brew_content}
						: null,
				}),
			});
			const activeRulesVersionId = campaignResult.rows[0].active_rules_version_id;
			if (activeRulesVersionId !== expectedActiveRulesVersionId) {
				throw new HubStoreError("RULES_VERSION_STALE", `Campaign rules changed before this policy was activated.`, {
					status: 409,
					details: {activeRulesVersionId},
				});
			}
			const previousResult = activeRulesVersionId
				? await client.query(`SELECT id, version FROM hub.rules_versions WHERE id = $1`, [activeRulesVersionId])
				: {rows: []};
			const previous = previousResult.rows[0] || null;
			const inserted = await client.query(`
				INSERT INTO hub.rules_versions (
					id, campaign_id, version, schema_version, rules, created_by_membership_id
				) VALUES (
					$1, $2,
					COALESCE((SELECT max(version) + 1 FROM hub.rules_versions WHERE campaign_id = $2), 1),
					$3, $4::jsonb, $5
				)
				RETURNING *
			`, [
				crypto.randomUUID(),
				campaignId,
				normalizedPolicy.schemaVersion,
				JSON.stringify(normalizedPolicy),
				membership.id,
			]);
			const row = inserted.rows[0];
			await client.query(`
				UPDATE hub.campaigns
				SET active_rules_version_id = $2, updated_at = now()
				WHERE id = $1
			`, [campaignId, row.id]);
			await this._pAppendAudit({
				client,
				campaignId,
				actorAccountId: accountId,
				action: "rules.created",
				targetType: "rules_version",
				targetId: row.id,
				details: {
					schemaVersion: normalizedPolicy.schemaVersion,
					catalogVersion: normalizedPolicy.catalogVersion,
				},
			});
			await this._pAppendAudit({
				client,
				campaignId,
				actorAccountId: accountId,
				action: "rules.activated",
				targetType: "rules_version",
				targetId: row.id,
				details: {previousRulesVersionId: previous?.id || null},
			});
			await this._pAppendEvent({
				client,
				campaignId,
				actorAccountId: accountId,
				type: "rules.activated",
				aggregateType: "rules_version",
				aggregateId: row.id,
				payload: {
					version: Number(row.version),
					previousVersion: previous?.version || null,
					schemaVersion: normalizedPolicy.schemaVersion,
					catalogVersion: normalizedPolicy.catalogVersion,
					operation: "publish",
				},
			});
			const response = {
				rulesVersion: getPublicCampaignRulesVersion({
					id: row.id,
					campaignId: row.campaign_id,
					version: Number(row.version),
					schemaVersion: row.schema_version,
					rules: row.rules,
					createdAt: row.created_at,
				}, {isIncludePolicy: true}),
				previousRulesVersionId: previous?.id || null,
			};
			await this._pSaveReceipt({
				client,
				accountId,
				idempotencyKey,
				commandType: "rules.publish",
				response,
			});
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pActivateRulesPolicyVersion ({
		accountId,
		campaignId,
		rulesVersionId,
		expectedActiveRulesVersionId,
		idempotencyKey,
	}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const lockedPrior = await this._pLockCommandReceipt({client, accountId, idempotencyKey});
			// Current authority is checked before a stored outcome, or a reused key, is disclosed.
			await this._pGetMembershipForUpdate({client, accountId, campaignId, roles: ["dm", "co_dm"]});
			if (lockedPrior) {
				const prior = await this._pResolveLockedCommandReceipt({client, prior: lockedPrior});
				await client.query("COMMIT");
				return prior;
			}
			const campaignResult = await client.query(`
				SELECT active_rules_version_id
				FROM hub.campaigns
				WHERE id = $1 AND status = 'active'
				FOR UPDATE
			`, [campaignId]);
			if (!campaignResult.rowCount) {
				throw new HubStoreError("CAMPAIGN_NOT_FOUND", `Campaign is unavailable.`, {status: 404});
			}
			const activeRulesVersionId = campaignResult.rows[0].active_rules_version_id;
			if (activeRulesVersionId !== expectedActiveRulesVersionId) {
				throw new HubStoreError("RULES_VERSION_STALE", `Campaign rules changed before this rollback was activated.`, {
					status: 409,
					details: {activeRulesVersionId},
				});
			}
			if (rulesVersionId === activeRulesVersionId) {
				throw new HubStoreError("RULES_ALREADY_ACTIVE", `That rules version is already active.`, {status: 409});
			}
			const [targetResult, previousResult] = await Promise.all([
				client.query(`SELECT * FROM hub.rules_versions WHERE campaign_id = $1 AND id = $2`, [campaignId, rulesVersionId]),
				activeRulesVersionId
					? client.query(`SELECT id, version FROM hub.rules_versions WHERE id = $1`, [activeRulesVersionId])
					: Promise.resolve({rows: []}),
			]);
			if (!targetResult.rowCount) {
				throw new HubStoreError("RULES_NOT_FOUND", `Rules version was not found.`, {status: 404});
			}
			const row = targetResult.rows[0];
			const target = getPublicCampaignRulesVersion({
				id: row.id,
				campaignId: row.campaign_id,
				version: Number(row.version),
				schemaVersion: row.schema_version,
				rules: row.rules,
				createdAt: row.created_at,
			}, {isIncludePolicy: true});
			const previous = previousResult.rows[0] || null;
			await client.query(`
				UPDATE hub.campaigns
				SET active_rules_version_id = $2, updated_at = now()
				WHERE id = $1
			`, [campaignId, row.id]);
			await this._pAppendAudit({
				client,
				campaignId,
				actorAccountId: accountId,
				action: "rules.rollback_activated",
				targetType: "rules_version",
				targetId: row.id,
				details: {previousRulesVersionId: previous?.id || null},
			});
			await this._pAppendEvent({
				client,
				campaignId,
				actorAccountId: accountId,
				type: "rules.activated",
				aggregateType: "rules_version",
				aggregateId: row.id,
				payload: {
					version: Number(row.version),
					previousVersion: previous?.version || null,
					schemaVersion: row.schema_version,
					catalogVersion: target.catalogVersion,
					operation: "rollback",
				},
			});
			const response = {
				rulesVersion: target,
				previousRulesVersionId: previous?.id || null,
			};
			await this._pSaveReceipt({
				client,
				accountId,
				idempotencyKey,
				commandType: "rules.rollback",
				response,
			});
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async _pActivateCampaignVersion ({accountId, campaignId, versionId, expectedActiveVersionId, idempotencyKey, kind}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const lockedPrior = await this._pLockCommandReceipt({client, accountId, idempotencyKey});
			// Brew keeps its key-reuse check first; rules also withholds a reused key until authority passes.
			const brewPrior = kind === "brew" ? await this._pResolveLockedCommandReceipt({client, prior: lockedPrior}) : null;
			// Current authority is checked before any stored outcome is replayed.
			await this._pGetMembershipForUpdate({client, accountId, campaignId, roles: ["dm", "co_dm"]});
			if (lockedPrior) {
				const prior = brewPrior || await this._pResolveLockedCommandReceipt({client, prior: lockedPrior});
				await client.query("COMMIT");
				return prior;
			}
			const table = kind === "brew" ? "brew_bundle_versions" : "rules_versions";
			const column = kind === "brew" ? "active_brew_bundle_version_id" : "active_rules_version_id";
			// Lock the campaign row before asynchronous catalog work so the precondition and update share one lock.
			const activeBrew = kind === "brew"
				? await client.query(`SELECT active_brew_bundle_version_id FROM hub.campaigns WHERE id = $1 FOR UPDATE`, [campaignId])
				: null;
			const version = await client.query(`SELECT * FROM hub.${table} WHERE campaign_id = $1 AND id = $2`, [campaignId, versionId]);
			if (!version.rowCount) throw new HubStoreError(kind === "brew" ? "BREW_NOT_FOUND" : "RULES_NOT_FOUND", `Campaign version was not found.`, {status: 404});
			if (kind === "brew") {
				validateCampaignBrewBundle(version.rows[0].content);
				await pGetCampaignContentCatalog({brewBundle: {content: version.rows[0].content}});
				const activeBrewBundleVersionId = activeBrew.rows[0]?.active_brew_bundle_version_id || null;
				if (activeBrewBundleVersionId !== expectedActiveVersionId) {
					throw new HubStoreError("BREW_VERSION_STALE", `Campaign homebrew changed before this version was activated.`, {
						status: 409,
						details: {activeBrewBundleVersionId},
					});
				}
			} else {
				const active = await client.query(`
					SELECT r.schema_version
					FROM hub.campaigns c
					LEFT JOIN hub.rules_versions r ON r.id = c.active_rules_version_id
					WHERE c.id = $1
					FOR UPDATE OF c
				`, [campaignId]);
				if (
					Number(version.rows[0].schema_version) !== CAMPAIGN_RULES_SCHEMA_VERSION
					|| (active.rows[0]?.schema_version != null && Number(active.rows[0].schema_version) !== CAMPAIGN_RULES_SCHEMA_VERSION)
				) {
					throw new HubStoreError("RULES_POLICY_REQUIRED", `Use the version-fenced campaign policy activation endpoint.`, {status: 409});
				}
			}
			await client.query(`UPDATE hub.campaigns SET ${column} = $2, updated_at = now() WHERE id = $1`, [campaignId, versionId]);
			const row = version.rows[0];
			const response = kind === "brew"
				? {brewBundle: {id: row.id, campaignId: row.campaign_id, version: Number(row.version), contentHash: row.content_hash, content: row.content, manifest: row.manifest}}
				: {rulesVersion: getPublicCampaignRulesVersion({
					id: row.id,
					campaignId: row.campaign_id,
					version: Number(row.version),
					schemaVersion: row.schema_version,
					rules: row.rules,
				}, {isIncludePolicy: true})};
			const action = `${kind}.activated`;
			// Matches brew.created/brew.deactivated and MemoryHubStore; pre-alignment brew.activated rows used "brew_version".
			const targetType = kind === "brew" ? "brew_bundle_version" : "rules_version";
			await this._pAppendAudit({client, campaignId, actorAccountId: accountId, action, targetType, targetId: versionId});
			await this._pAppendEvent({client, campaignId, actorAccountId: accountId, type: action, aggregateType: targetType, aggregateId: versionId, payload: {version: row.version}});
			await this._pSaveReceipt({client, accountId, idempotencyKey, commandType: action, response});
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pGetOrCreateDmWorkspace ({accountId, campaignId, defaultState}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const membership = await this._pGetMembershipForUpdate({client, accountId, campaignId, roles: ["dm", "co_dm"]});
			let result = await client.query(`
				SELECT * FROM hub.dm_workspaces
				WHERE campaign_id = $1 AND owner_membership_id = $2
				FOR UPDATE
			`, [campaignId, membership.id]);
			if (!result.rowCount) {
				result = await client.query(`
					INSERT INTO hub.dm_workspaces (
						id, campaign_id, owner_membership_id, schema_version, state
					) VALUES ($1, $2, $3, 1, $4::jsonb)
					RETURNING *
				`, [crypto.randomUUID(), campaignId, membership.id, JSON.stringify(defaultState)]);
				await this._pAppendAudit({client, campaignId, actorAccountId: accountId, action: "dm_workspace.created", targetType: "dm_workspace", targetId: result.rows[0].id});
			} else if (result.rows[0].archived_at) {
				result = await client.query(`UPDATE hub.dm_workspaces SET archived_at = NULL, updated_at = now() WHERE id = $1 RETURNING *`, [result.rows[0].id]);
			}
			await client.query("COMMIT");
			const row = result.rows[0];
			return {
				id: row.id,
				campaignId: row.campaign_id,
				ownerMembershipId: row.owner_membership_id,
				schemaVersion: row.schema_version,
				revision: Number(row.revision),
				leaseEpoch: Number(row.lease_epoch),
				state: row.state,
			};
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pAcquireDmWorkspaceLease ({accountId, sessionId, campaignId, workspaceId, isTakeover = false, ttlMs = 30_000}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const membership = await this._pGetMembershipForUpdate({client, accountId, campaignId, roles: ["dm", "co_dm"]});
			const workspaceResult = await client.query(`
				SELECT * FROM hub.dm_workspaces
				WHERE id = $1 AND campaign_id = $2 AND owner_membership_id = $3
				FOR UPDATE
			`, [workspaceId, campaignId, membership.id]);
			if (!workspaceResult.rowCount) throw new HubStoreError("WORKSPACE_NOT_FOUND", `DM workspace was not found.`, {status: 404});
			const workspace = workspaceResult.rows[0];
			const leaseResult = await client.query(`
				SELECT * FROM hub.dm_workspace_leases
				WHERE workspace_id = $1
				FOR UPDATE
			`, [workspaceId]);
			const current = leaseResult.rows[0];
			const isActive = current && current.expires_at > new Date();
			if (isActive && current.session_id !== sessionId && !isTakeover) {
				throw new HubStoreError("LEASE_HELD", `DM workspace is being edited on another device.`, {status: 409});
			}
			const isSame = isActive && current.session_id === sessionId;
			const epoch = isSame ? Number(current.epoch) : Number(workspace.lease_epoch) + 1;
			const expiresAt = new Date(Date.now() + ttlMs);
			if (!isSame) await client.query(`UPDATE hub.dm_workspaces SET lease_epoch = $2 WHERE id = $1`, [workspaceId, epoch]);
			await client.query(`
				INSERT INTO hub.dm_workspace_leases (workspace_id, session_id, epoch, expires_at)
				VALUES ($1, $2, $3, $4)
				ON CONFLICT (workspace_id) DO UPDATE
				SET session_id = EXCLUDED.session_id, epoch = EXCLUDED.epoch,
					expires_at = EXCLUDED.expires_at, updated_at = now()
			`, [workspaceId, sessionId, epoch, expiresAt]);
			await client.query("COMMIT");
			return {workspaceId, sessionId, epoch, expiresAt};
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pWriteDmWorkspace ({
		accountId,
		sessionId,
		campaignId,
		workspaceId,
		baseRevision,
		leaseEpoch,
		state,
		idempotencyKey,
	}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const lockedPrior = await this._pLockCommandReceipt({client, accountId, idempotencyKey});
			// Current authority precedes replay: a demoted or removed manager cannot recover the stored receipt.
			const membership = await this._pGetMembershipForUpdate({client, accountId, campaignId, roles: ["dm", "co_dm"], isRequireActiveCampaign: !lockedPrior});
			if (lockedPrior) {
				const prior = await this._pResolveLockedCommandReceipt({client, prior: lockedPrior});
				await client.query("COMMIT");
				return prior;
			}
			const workspaceResult = await client.query(`
				SELECT * FROM hub.dm_workspaces
				WHERE id = $1 AND campaign_id = $2 AND owner_membership_id = $3
				FOR UPDATE
			`, [workspaceId, campaignId, membership.id]);
			if (!workspaceResult.rowCount) throw new HubStoreError("WORKSPACE_NOT_FOUND", `DM workspace was not found.`, {status: 404});
			const workspace = workspaceResult.rows[0];
			const leaseResult = await client.query(`
				SELECT * FROM hub.dm_workspace_leases
				WHERE workspace_id = $1
				FOR UPDATE
			`, [workspaceId]);
			const lease = leaseResult.rows[0];
			if (!lease || lease.expires_at <= new Date()) throw new HubStoreError("LEASE_EXPIRED", `DM workspace lease expired.`, {status: 409});
			if (lease.session_id !== sessionId || Number(lease.epoch) !== leaseEpoch) throw new HubStoreError("LEASE_FENCED", `This device no longer holds the DM workspace lease.`, {status: 409});
			if (Number(workspace.revision) !== baseRevision) throw new HubStoreError("REVISION_CONFLICT", `DM workspace revision changed.`, {status: 409});
			const updated = await client.query(`
				UPDATE hub.dm_workspaces
				SET state = $2::jsonb, revision = revision + 1, updated_at = now()
				WHERE id = $1
				RETURNING *
			`, [workspaceId, JSON.stringify(state)]);
			const row = updated.rows[0];
			const response = {workspace: {
				id: row.id,
				campaignId: row.campaign_id,
				ownerMembershipId: row.owner_membership_id,
				schemaVersion: row.schema_version,
				revision: Number(row.revision),
				leaseEpoch: Number(row.lease_epoch),
				state: row.state,
			}};
			await this._pAppendAudit({client, campaignId, actorAccountId: accountId, action: "dm_workspace.updated", targetType: "dm_workspace", targetId: workspaceId});
			await this._pSaveReceipt({client, accountId, idempotencyKey, commandType: "dm_workspace.update", response});
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pGetCampaignSnapshot ({accountId, campaignId, providerMetadata = null, isProviderLabelProjectionEnabled = false, protocolVersion = null}) {
		const client = await this._pool.connect();
		let isCampaignLockHeld = false;
		try {
			await client.query(`SELECT pg_advisory_lock_shared(hashtextextended($1, 6))`, [campaignId]);
			isCampaignLockHeld = true;
			await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
			const membershipResult = await client.query(`
				SELECT id, campaign_id, account_id, role, status
				FROM hub.memberships
				WHERE campaign_id = $1 AND account_id = $2 AND status = 'active'
			`, [campaignId, accountId]);
			if (!membershipResult.rowCount) throw new HubStoreError("CAMPAIGN_NOT_FOUND", `Campaign is unavailable.`, {status: 404});
			const membership = getMembership(membershipResult.rows[0]);
			const campaignResult = await client.query(`SELECT id, owner_account_id, name, status, created_at FROM hub.campaigns WHERE id = $1`, [campaignId]);
			// The membership join supplies roster owner attribution. Without it
			// `ownerMembershipId` is silently null here while the memory store resolves it,
			// which is exactly the kind of parity gap ADR 0011 evidence must catch.
			const characterResult = await client.query(`
				SELECT c.*, m.id AS owner_membership_id, m.role AS owner_membership_role
				FROM hub.characters c
				LEFT JOIN hub.memberships m
					ON m.campaign_id = c.campaign_id
					AND m.account_id = c.owner_account_id
					AND m.status = 'active'
				WHERE c.campaign_id = $1 AND c.status = 'active'
				ORDER BY lower(c.data->>'name'), c.id
			`, [campaignId]);
			const fullTruthRows = ["dm", "co_dm"].includes(membership.role)
				? characterResult.rows
				: characterResult.rows.filter(row => row.owner_account_id === accountId);
			const namedModifierHistory = protocolVersion != null && protocolVersion !== "7"
				&& fullTruthRows.length
				? await this._pHasNamedModifierProtocolV2History({client, characterIds: fullTruthRows.map(row => row.id)})
				: new Set();
			if (
				protocolVersion != null
				&& protocolVersion !== "7"
				&& fullTruthRows.some(row =>
					hasNamedModifierProtocolV2(row.data) || namedModifierHistory.has(row.id),
				)
			) {
				throw new HubStoreError("PROTOCOL_UPDATE_REQUIRED", `Hub protocol 7 is required to read named modifier character data.`, {status: 426});
			}
			const sequenceResult = await client.query(`SELECT COALESCE(max(sequence), 0) AS sequence FROM hub.domain_events WHERE campaign_id = $1`, [campaignId]);
			const members = isProviderLabelProjectionEnabled
				? await this._pListCampaignMembers({
					client,
					campaignId,
					viewerRole: membership.role,
					providerMetadata,
					isProviderLabelProjectionEnabled,
				})
				: null;
			// Resolved once for every character, as the campaign list does, so the snapshot
			// projects under the live rules overlay and carry basis rather than none.
			const basisContext = await this._pGetCarryBasisContext(campaignId, {client});
			const campaign = campaignResult.rows[0];
			const snapshot = {
				campaign: {
					id: campaign.id,
					ownerAccountId: campaign.owner_account_id,
					name: campaign.name,
					status: campaign.status,
					createdAt: campaign.created_at,
				},
				membership,
				...(members ? {members} : {}),
				characters: characterResult.rows.map(row => this._projectOne({
					accountId,
					membership,
					character: getCharacter(row),
					basisContext,
				})),
				roster: this._getCampaignRoster({membership, rows: characterResult.rows}),
				lastSequence: Number(sequenceResult.rows[0].sequence),
			};
			await client.query("COMMIT");
			return snapshot;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			try {
				if (isCampaignLockHeld) {
					await client.query(`SELECT pg_advisory_unlock_shared(hashtextextended($1, 6))`, [campaignId]);
				}
			} finally {
				client.release();
			}
		}
	}

	/**
	 * The realtime resync cursor: campaign, membership, the ids/revisions needed to
	 * invalidate client caches, and the sequence. Deliberately carries no character
	 * document or peer profile — those come from the scoped HTTP projector.
	 */
	async pGetCampaignCursor ({accountId, campaignId}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
			const membershipResult = await client.query(`
				SELECT id, campaign_id, account_id, role, status
				FROM hub.memberships
				WHERE campaign_id = $1 AND account_id = $2 AND status = 'active'
			`, [campaignId, accountId]);
			if (!membershipResult.rowCount) throw new HubStoreError("CAMPAIGN_NOT_FOUND", `Campaign is unavailable.`, {status: 404});
			const membership = getMembership(membershipResult.rows[0]);
			const campaignResult = await client.query(`
				SELECT id, owner_account_id, name, status, created_at,
					active_rules_version_id, active_brew_bundle_version_id
				FROM hub.campaigns
				WHERE id = $1
			`, [campaignId]);
			const characterResult = await client.query(`SELECT id, owner_account_id, revision, projection_revision, operation_watermark FROM hub.characters WHERE campaign_id = $1 AND status = 'active' ORDER BY id`, [campaignId]);
			const sequenceResult = await client.query(`SELECT COALESCE(max(sequence), 0) AS sequence FROM hub.domain_events WHERE campaign_id = $1`, [campaignId]);
			const campaign = campaignResult.rows[0];
			const cursor = {
				cursor: {campaignId, lastSequence: Number(sequenceResult.rows[0].sequence)},
				campaign: campaign
					? {
						id: campaign.id,
						ownerAccountId: campaign.owner_account_id,
						name: campaign.name,
						status: campaign.status,
						createdAt: campaign.created_at,
						activeRulesVersionId: campaign.active_rules_version_id,
						activeBrewBundleVersionId: campaign.active_brew_bundle_version_id,
					}
					: null,
				membership,
				characterRefs: characterResult.rows.map(row => ({
					id: row.id,
					revision: Number(row.revision),
					projectionRevision: Number(row.projection_revision ?? 1),
					...(["dm", "co_dm"].includes(membership.role) || row.owner_account_id === accountId
						? {operationWatermark: Number(row.operation_watermark ?? 0)}
						: {}),
				})),
			};
			await client.query("COMMIT");
			return cursor;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pListVisibleEvents ({accountId, campaignId, afterSequence = 0, limit = 500}) {
		return (await this.pListVisibleEventPage({accountId, campaignId, afterSequence, limit})).events;
	}

	async pListVisibleEventPage ({accountId, campaignId, afterSequence = 0, beforeSequence = null, limit = 500}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const membership = await this._pGetMembershipForShare({client, accountId, campaignId});
			const isHistory = beforeSequence != null;
			const rawLimit = isHistory ? Math.min(2_000, Math.max(200, limit * 25)) : limit;
			const result = await client.query(`
				SELECT e.*, a.display_name AS actor_display_name
				FROM hub.domain_events
				AS e
				LEFT JOIN hub.accounts a ON a.id = e.actor_account_id
				WHERE e.campaign_id = $1
					AND e.sequence ${isHistory ? "<" : ">"} $2
				ORDER BY e.sequence ${isHistory ? "DESC" : "ASC"}
				LIMIT $3
			`, [campaignId, isHistory ? beforeSequence : afterSequence, rawLimit + 1]);
			const scannedRows = result.rows.slice(0, rawLimit);
			const visibleRows = scannedRows.filter(row => canViewEvent({
				event: {
					type: row.event_type,
					visibility: row.visibility,
					actorAccountId: row.actor_account_id,
					visibleAccountIds: row.visible_account_ids,
				},
				accountId,
				role: membership.role,
			}));
			// Actor redaction needs the target characters' sharing policies, fetched once.
			const characterIds = [...new Set(visibleRows.flatMap(row => {
				const ids = [];
				if (row.visibility === "all_members" && row.aggregate_type === "character") ids.push(row.aggregate_id);
				if (isProtocol7OperationEvent(row)) ids.push(row.aggregate_id);
				if (row.aggregate_type === "transfer") {
					if (row.payload?.sourceKind === "character") ids.push(row.payload.sourceId);
					if (row.payload?.targetKind === "character") ids.push(row.payload.targetId);
				}
				return ids.filter(Boolean);
			}))];
			const characters = characterIds.length
				? (await client.query(`SELECT id, owner_account_id, projection_policy FROM hub.characters WHERE id = ANY($1::uuid[])`, [characterIds])).rows
				: [];
			const charactersById = new Map(characters.map(row => [row.id, {ownerAccountId: row.owner_account_id, projectionPolicy: row.projection_policy}]));
			const invitationIds = [...new Set(visibleRows
				.filter(row => row.event_type?.startsWith("character.multi_operation."))
				.map(row => row.payload?.invitationId)
				.filter(Boolean))];
			let multiTargetOwners = [];
			if (invitationIds.length) {
				// This read holds no campaign lock, so it share-locks the target characters in id order before the
				// join; the join's later snapshot then reads the locked current state.
				const targetCharacterIds = (await client.query(`
					SELECT DISTINCT target_character_id
					FROM hub.semantic_operation_targets
					WHERE invitation_id = ANY($1::uuid[])
				`, [invitationIds])).rows.map(row => row.target_character_id);
				await this._pLockCharactersForShare({client, characterIds: targetCharacterIds});
				multiTargetOwners = (await client.query(`
					SELECT
						target.*,
						target.target_owner_account_id_at_proposal,
						operation.origin_actor_account_id,
						operation.source_display_snapshot,
						operation.effect_display_snapshot,
						operation.expires_at,
						to_jsonb(character.*) AS current_character
					FROM hub.semantic_operation_targets target
					JOIN hub.semantic_operations operation ON operation.id = target.operation_id
					JOIN hub.characters character ON character.id = target.target_character_id
					WHERE target.invitation_id = ANY($1::uuid[])
				`, [invitationIds])).rows;
			}
			const multiTargetViewerContextByInvitationId = new Map(multiTargetOwners.map(row => [
				row.invitation_id,
				{
					targetOwnerAccountId: row.target_owner_account_id_at_proposal,
					sourceOwnerAccountId: row.origin_actor_account_id,
					operation: {
						id: row.operation_id,
						campaignId: row.campaign_id,
						originActorAccountId: row.origin_actor_account_id,
						sourceDisplaySnapshot: row.source_display_snapshot,
						effectDisplaySnapshot: row.effect_display_snapshot,
						expiresAt: row.expires_at,
					},
					target: this._getMultiTargetTarget(row),
				},
			]));
			const visibleEvents = visibleRows.map(row => {
				const redactedRow = this._redactRowForViewer({
					row,
					accountId,
					role: membership.role,
					character: charactersById.get(row.aggregate_id) || null,
					multiTargetViewerContext: multiTargetViewerContextByInvitationId.get(row.payload?.invitationId) || null,
				});
				if (!redactedRow) return null;
				const event = redactTransferEventForViewer({
					event: {
						id: redactedRow.id,
						campaignId: redactedRow.campaign_id,
						sequence: Number(redactedRow.sequence),
						type: redactedRow.event_type,
						actorAccountId: redactedRow.actor_account_id,
						...(redactedRow.actor_display_name == null ? {} : {actorDisplayName: redactedRow.actor_display_name}),
						aggregateType: redactedRow.aggregate_type,
						aggregateId: redactedRow.aggregate_id,
						aggregateRevision: redactedRow.aggregate_revision == null ? null : Number(redactedRow.aggregate_revision),
						visibility: redactedRow.visibility,
						visibleAccountIds: redactedRow.visible_account_ids,
						payload: redactedRow.payload,
						createdAt: redactedRow.created_at,
					},
					accountId,
					role: membership.role,
					getCharacterOwnerId: characterId => charactersById.get(characterId)?.ownerAccountId,
				});
				return event ? {row, event} : null;
			}).filter(Boolean);
			const selectedVisible = isHistory ? visibleEvents.slice(0, limit) : visibleEvents;
			const lastSelectedRow = isHistory && selectedVisible.length >= limit
				? selectedVisible.at(-1).row
				: null;
			const lastSelectedIndex = lastSelectedRow
				? scannedRows.findIndex(row => row.id === lastSelectedRow.id)
				: scannedRows.length - 1;
			const consideredRows = isHistory
				? scannedRows.slice(0, Math.max(0, lastSelectedIndex + 1))
				: scannedRows;
			const page = isHistory
				? {
					events: selectedVisible.map(({event}) => event).reverse(),
					history: {
						scannedBackThroughSequence: consideredRows.length ? Number(consideredRows.at(-1).sequence) : beforeSequence,
						hasMore: result.rows.length > consideredRows.length,
					},
				}
				: {
					events: selectedVisible.map(({event}) => event),
					replay: {
						scannedThroughSequence: scannedRows.length ? Number(scannedRows.at(-1).sequence) : afterSequence,
						hasMore: result.rows.length > limit,
					},
				};
			await client.query("COMMIT");
			return page;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	/**
	 * Apply ADR 0011 actor redaction to a raw event row before it is mapped, so the shared
	 * envelope cannot map a hidden character back to its named owner.
	 */
	_redactRowForViewer ({row, accountId, role, character, multiTargetViewerContext = null}) {
		if (row.payload?.actorCommandId && row.actor_account_id !== accountId) {
			const payload = {...row.payload};
			delete payload.actorCommandId;
			row = {...row, payload};
		}
		if (isProtocol7OperationEvent(row)) {
			if (!character || (!["dm", "co_dm"].includes(role) && character.ownerAccountId !== accountId)) return null;
			return {...row, visible_account_ids: null};
		}
		if (
			row.event_type === "character.projection.invalidated"
			&& row.visibility === "explicit_accounts"
		) {
			return {
				...row,
				visible_account_ids: null,
				...(["dm", "co_dm"].includes(role) || row.actor_account_id === accountId
					? {}
					: {actor_account_id: null, actor_display_name: null}),
			};
		}
		if (
			row.event_type?.startsWith("character.multi_operation.")
			&& row.visibility === "explicit_accounts"
		) {
			const payload = structuredClone(row.payload);
			const sourceOwnerAccountId = payload?._sourceOwnerAccountId ??
				multiTargetViewerContext?.sourceOwnerAccountId;
			const targetOwnerAccountId = payload?._targetOwnerAccountId ??
				multiTargetViewerContext?.targetOwnerAccountId;
			delete payload._sourceOwnerAccountId;
			delete payload._targetOwnerAccountId;
			if (payload?.targetDisplaySnapshot || payload?.presentation) {
				const target = multiTargetViewerContext?.target || null;
				const operation = multiTargetViewerContext?.operation || null;
				const presentation = target && operation
					? getMultiTargetInvitationPresentation({
						operation,
						target,
						currentCharacter: target.currentCharacter,
						accountId,
						role,
					})
					: {
						targetName: "Campaign character unavailable",
						sourceName: payload?.presentation?.sourceName || "A party member",
						effectLabel: payload?.presentation?.effectLabel || "Campaign effect",
						outcomeLabel: payload?.presentation?.outcomeLabel || "Review campaign effect",
					};
				const targetRef = target && operation
					? getMultiTargetOwnedTargetRef({
						operation,
						target,
						currentCharacter: target.currentCharacter,
						accountId,
					})
					: null;
				payload.presentation = presentation;
				if (payload.targetDisplaySnapshot) {
					payload.targetDisplaySnapshot = {
						identity: presentation.targetName === "Campaign character unavailable"
							? null
							: {name: presentation.targetName},
						...(targetRef ? {targetRef} : {}),
					};
				}
			}
			if (
				row.event_type === "character.multi_operation.target_applied"
				&& !["dm", "co_dm"].includes(role)
				&& (
					sourceOwnerAccountId === accountId
					|| targetOwnerAccountId !== accountId
				)
			) {
				delete payload.changed;
				delete payload.resultingCharacterRevision;
				if (payload.operation) delete payload.operation.targetCharacterId;
				return {
					...row,
					aggregate_type: "semantic_operation",
					aggregate_id: row.payload.operationId,
					aggregate_revision: null,
					visible_account_ids: null,
					payload,
				};
			}
			return {...row, visible_account_ids: null, payload};
		}
		if (row.visibility !== "all_members" || row.aggregate_type !== "character") return row;
		// A hidden character contributes no shared rows at all, so no adjacent membership
		// event can be composed with one to recover the owner association.
		if (!canViewSharedCharacterEvent({character, accountId, role})) return null;
		if (canViewCharacterEventActor({character, accountId, role, actorAccountId: row.actor_account_id})) return row;
		return {...row, actor_account_id: null, actor_display_name: null};
	}

	/** Realtime fanout shares the HTTP read's redaction rather than duplicating it. */
	async redactEventForViewer ({event, accountId, role}) {
		event = redactActorCommandEventForViewer({event, accountId});
		if (isProtocol7OperationEvent(event)) {
			const result = await this._pool.query(`SELECT owner_account_id FROM hub.characters WHERE id = $1`, [event.aggregateId]);
			if (!result.rowCount || (!["dm", "co_dm"].includes(role) && result.rows[0].owner_account_id !== accountId)) return null;
			return {...event, visibleAccountIds: null};
		}
		if (event.aggregateType === "transfer" && `${event.type || ""}`.startsWith("transfer.")) {
			const characterIds = [
				event.payload?.sourceKind === "character" ? event.payload.sourceId : null,
				event.payload?.targetKind === "character" ? event.payload.targetId : null,
			].filter(Boolean);
			const characters = characterIds.length
				? (await this._pool.query(`SELECT id, owner_account_id FROM hub.characters WHERE id = ANY($1::uuid[])`, [characterIds])).rows
				: [];
			const ownerById = new Map(characters.map(character => [character.id, character.owner_account_id]));
			return redactTransferEventForViewer({
				event,
				accountId,
				role,
				getCharacterOwnerId: characterId => ownerById.get(characterId),
			});
		}
		if (
			event.type === "character.projection.invalidated"
			&& event.visibility === "explicit_accounts"
		) {
			const sanitized = {...event, visibleAccountIds: null};
			if (["dm", "co_dm"].includes(role) || event.actorAccountId === accountId) return sanitized;
			return redactEventActor(sanitized);
		}
		if (
			event.type?.startsWith("character.multi_operation.")
			&& event.visibility === "explicit_accounts"
		) {
			const invitationId = event.payload?.invitationId;
			const viewerContext = invitationId
				? (await this._pool.query(`
					SELECT
						target.*,
						operation.origin_actor_account_id,
						operation.source_display_snapshot,
						operation.effect_display_snapshot,
						operation.expires_at,
						to_jsonb(character.*) AS current_character
					FROM hub.semantic_operation_targets target
					JOIN hub.semantic_operations operation ON operation.id = target.operation_id
					JOIN hub.characters character ON character.id = target.target_character_id
					WHERE target.invitation_id = $1
				`, [invitationId])).rows[0]
				: null;
			const payload = structuredClone(event.payload);
			const sourceOwnerAccountId = payload?._sourceOwnerAccountId ??
				viewerContext?.origin_actor_account_id;
			const targetOwnerAccountId = payload?._targetOwnerAccountId ??
				viewerContext?.target_owner_account_id_at_proposal;
			delete payload._sourceOwnerAccountId;
			delete payload._targetOwnerAccountId;
			if (payload?.targetDisplaySnapshot || payload?.presentation) {
				const target = viewerContext ? this._getMultiTargetTarget(viewerContext) : null;
				const operation = viewerContext
					? {
						id: viewerContext.operation_id,
						campaignId: viewerContext.campaign_id,
						originActorAccountId: viewerContext.origin_actor_account_id,
						sourceDisplaySnapshot: viewerContext.source_display_snapshot,
						effectDisplaySnapshot: viewerContext.effect_display_snapshot,
						expiresAt: viewerContext.expires_at,
					}
					: null;
				const presentation = target && operation
					? getMultiTargetInvitationPresentation({
						operation,
						target,
						currentCharacter: target.currentCharacter,
						accountId,
						role,
					})
					: {
						targetName: "Campaign character unavailable",
						sourceName: payload?.presentation?.sourceName || "A party member",
						effectLabel: payload?.presentation?.effectLabel || "Campaign effect",
						outcomeLabel: payload?.presentation?.outcomeLabel || "Review campaign effect",
					};
				const targetRef = target && operation
					? getMultiTargetOwnedTargetRef({
						operation,
						target,
						currentCharacter: target.currentCharacter,
						accountId,
					})
					: null;
				payload.presentation = presentation;
				if (payload.targetDisplaySnapshot) {
					payload.targetDisplaySnapshot = {
						identity: presentation.targetName === "Campaign character unavailable"
							? null
							: {name: presentation.targetName},
						...(targetRef ? {targetRef} : {}),
					};
				}
			}
			if (
				event.type === "character.multi_operation.target_applied"
				&& !["dm", "co_dm"].includes(role)
				&& (
					sourceOwnerAccountId === accountId
					|| targetOwnerAccountId !== accountId
				)
			) {
				delete payload.changed;
				delete payload.resultingCharacterRevision;
				if (payload.operation) delete payload.operation.targetCharacterId;
				return {
					...event,
					aggregateType: "semantic_operation",
					aggregateId: event.payload.operationId,
					aggregateRevision: null,
					visibleAccountIds: null,
					payload,
				};
			}
			return {...event, visibleAccountIds: null, payload};
		}
		if (event.visibility !== "all_members" || event.aggregateType !== "character") return event;
		const result = await this._pool.query(`SELECT owner_account_id, projection_policy FROM hub.characters WHERE id = $1`, [event.aggregateId]);
		const character = result.rowCount
			? {ownerAccountId: result.rows[0].owner_account_id, projectionPolicy: result.rows[0].projection_policy}
			: null;
		if (!canViewSharedCharacterEvent({character, accountId, role})) return null;
		return canViewCharacterEventActor({character, accountId, role, actorAccountId: event.actorAccountId})
			? event
			: redactEventActor(event);
	}

	async pRunNamedModifierEventWhileAuthorized ({event, accountId, sessionId, fnPublish}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			await client.query("SET LOCAL statement_timeout = '5s'");
			await client.query("SET LOCAL lock_timeout = '2s'");
			// Match lifecycle order: account before session; fnPublish stays synchronous under these locks.
			const account = await client.query(`
				SELECT id
				FROM hub.accounts
				WHERE id = $1 AND status IN ('active', 'deletion_requested')
				FOR SHARE
			`, [accountId]);
			if (!account.rowCount) {
				await client.query("COMMIT");
				return {isSessionActive: false, hasMembership: false, isAuthorized: false};
			}

			const session = await client.query(`
				SELECT id
				FROM hub.sessions
				WHERE id = $1
					AND account_id = $2
					AND revoked_at IS NULL
					AND expires_at > clock_timestamp()
				FOR SHARE
			`, [sessionId, accountId]);
			if (!session.rowCount) {
				await client.query("COMMIT");
				return {isSessionActive: false, hasMembership: false, isAuthorized: false};
			}

			// A fresh-carry owner PATCH and campaign lifecycle writers use the exclusive
			// seed-6 lock before locking membership/campaign rows. This shared counterpart
			// closes the PATCH/publication cycle without reversing lifecycle row order.
			await client.query("SELECT pg_advisory_xact_lock_shared(hashtextextended($1, 6))", [event.campaignId]);
			const campaign = await client.query(`
				SELECT id
				FROM hub.campaigns
				WHERE id = $1 AND status = 'active'
				FOR SHARE
			`, [event.campaignId]);
			if (!campaign.rowCount) {
				await client.query("COMMIT");
				return {isSessionActive: true, hasMembership: false, isAuthorized: false};
			}

			const membershipResult = await client.query(`
				SELECT role
				FROM hub.memberships
				WHERE campaign_id = $1 AND account_id = $2 AND status = 'active'
				FOR SHARE
			`, [event.campaignId, accountId]);
			if (!membershipResult.rowCount) {
				await client.query("COMMIT");
				return {isSessionActive: true, hasMembership: false, isAuthorized: false};
			}
			const role = membershipResult.rows[0].role;

			const character = await client.query(`
				SELECT owner_account_id
				FROM hub.characters
				WHERE id = $1 AND campaign_id = $2 AND status = 'active'
				/* named modifier realtime authority target */
				FOR SHARE
			`, [event.aggregateId, event.campaignId]);
			const currentSession = await client.query(`
				SELECT id
				FROM hub.sessions
				WHERE id = $1
					AND account_id = $2
					AND revoked_at IS NULL
					AND expires_at > clock_timestamp()
			`, [sessionId, accountId]);
			if (!currentSession.rowCount) {
				await client.query("COMMIT");
				return {isSessionActive: false, hasMembership: true, isAuthorized: false, role};
			}
			const isAuthorized = character.rowCount > 0
				&& (["dm", "co_dm"].includes(role) || character.rows[0].owner_account_id === accountId);
			if (isAuthorized) fnPublish({role});
			await client.query("COMMIT");
			return {isSessionActive: true, hasMembership: true, isAuthorized, role};
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pListCharacterRollHistory ({accountId, campaignId, characterId, beforeSequence = null, limit = 200, commandId = null}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			await client.query("SET LOCAL statement_timeout = '5s'");
			await client.query("SET LOCAL lock_timeout = '2s'");
			await client.query("SELECT pg_advisory_xact_lock_shared(hashtextextended($1, 6))", [campaignId]);
			const campaign = await client.query("SELECT next_event_sequence FROM hub.campaigns WHERE id = $1 AND status <> 'deleting' FOR SHARE", [campaignId]);
			if (!campaign.rowCount) throw new HubStoreError("CAMPAIGN_NOT_FOUND", "Campaign is unavailable.", {status: 404});
			const highWaterSequence = Number(campaign.rows[0].next_event_sequence) - 1;
			const membership = await this._pGetMembershipForShare({client, accountId, campaignId});
			const character = await client.query(`
				SELECT c.id FROM hub.characters c
				WHERE c.id = $1 AND c.campaign_id = $2 AND c.owner_account_id = $3
					AND EXISTS (SELECT 1 FROM hub.accounts a WHERE a.id = $3 AND a.status = 'active')
				FOR SHARE
			`, [characterId, campaignId, accountId]);
			if (!character.rowCount) throw new HubStoreError("CHARACTER_NOT_FOUND", "Character is unavailable.", {status: 404});
			const visibilities = ["all_members", "actor_and_dm", ...(membership.role === "dm" || membership.role === "co_dm" ? ["dm_only", "explicit_accounts"] : [])];
			const result = await client.query(`
				SELECT id, campaign_id, sequence, actor_account_id, aggregate_id, visibility, created_at,
					jsonb_build_object(
						'formula', left(payload->>'formula', 200),
						'total', payload->'total',
						'context', left(payload->>'context', 100),
						'actorCommandId', left(payload->>'actorCommandId', 200),
						'detail', jsonb_build_object(
							'title', left(payload->'detail'->>'title', 200),
							'breakdown', left(payload->'detail'->>'breakdown', 200),
							'resultClass', left(payload->'detail'->>'resultClass', 100),
							'resultNote', left(payload->'detail'->>'resultNote', 200)
						)
					) AS payload
				FROM hub.domain_events
				WHERE campaign_id = $1 AND actor_account_id = $2 AND aggregate_type = 'character'
					AND aggregate_id = $3 AND event_type = 'roll.logged'
					AND (visibility = ANY($4::text[]) OR (visibility = 'explicit_accounts' AND $2 = ANY(visible_account_ids)))
					AND sequence <= $6
					${beforeSequence == null ? "" : "AND sequence < $7"}
					${commandId == null ? "" : `AND payload->>'actorCommandId' = $${beforeSequence == null ? 7 : 8}`}
				ORDER BY sequence DESC LIMIT $5
			`, [campaignId, accountId, characterId, visibilities, limit + 1, highWaterSequence, ...(beforeSequence == null ? [] : [beforeSequence]), ...(commandId == null ? [] : [commandId])]);
			const events = result.rows.slice(0, limit).reverse().map(row => projectRollHistoryEvent({
				id: row.id,
				campaignId: row.campaign_id,
				sequence: Number(row.sequence),
				actorAccountId: row.actor_account_id,
				aggregateId: row.aggregate_id,
				visibility: row.visibility,
				payload: row.payload,
				createdAt: row.created_at,
			}));
			await client.query("COMMIT");
			return {
				contractVersion: HUB_ROLL_HISTORY_CONTRACT_VERSION,
				highWaterSequence,
				events,
				history: {
					scannedBackThroughSequence: events[0]?.sequence ?? beforeSequence ?? 1,
					hasMore: result.rows.length > limit,
				},
			};
		} catch (error) {
			await client.query("ROLLBACK");
			if (["57014", "55P03"].includes(error.code)) throw new HubStoreError("ROLL_HISTORY_UNAVAILABLE", "Roll history could not be read within its resource budget.", {status: 503});
			throw error;
		} finally {
			client.release();
		}
	}

	async pLogRoll ({accountId, campaignId, characterId = null, visibility, payload, idempotencyKey}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const lockedPrior = await this._pLockCommandReceipt({client, accountId, idempotencyKey});
			// Current authority precedes replay, as on the fresh path.
			const membership = await this._pGetMembershipForUpdate({client, accountId, campaignId, roles: ["dm", "co_dm", "player"], isRequireActiveCampaign: !lockedPrior});
			if (lockedPrior) {
				const prior = await this._pResolveLockedCommandReceipt({client, prior: lockedPrior});
				await client.query("COMMIT");
				return prior;
			}
			if (characterId) {
				const character = await client.query(`SELECT owner_account_id FROM hub.characters WHERE campaign_id = $1 AND id = $2 AND status = 'active'`, [campaignId, characterId]);
				if (!character.rowCount) throw new HubStoreError("CHARACTER_NOT_FOUND", `Character was not found.`, {status: 404});
				if (character.rows[0].owner_account_id !== accountId && !["dm", "co_dm"].includes(membership.role)) {
					throw new HubStoreError("FORBIDDEN", `Cannot log a roll for this character.`, {status: 403});
				}
			}
			await this._pAppendEvent({
				client,
				campaignId,
				actorAccountId: accountId,
				type: "roll.logged",
				aggregateType: characterId ? "character" : "campaign",
				aggregateId: characterId || campaignId,
				visibility,
				payload: {...payload, actorCommandId: this._normalizeIdempotencyKey(idempotencyKey).key},
			});
			const events = await client.query(`SELECT * FROM hub.domain_events WHERE campaign_id = $1 ORDER BY sequence DESC LIMIT 1`, [campaignId]);
			const row = events.rows[0];
			const response = {event: {
				id: row.id,
				campaignId: row.campaign_id,
				sequence: Number(row.sequence),
				type: row.event_type,
				actorAccountId: row.actor_account_id,
				aggregateType: row.aggregate_type,
				aggregateId: row.aggregate_id,
				visibility: row.visibility,
				payload: row.payload,
				createdAt: row.created_at,
			}};
			await this._pSaveReceipt({client, accountId, idempotencyKey, commandType: "roll.log", response});
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pClaimOutboxBatch ({limit = 100}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const claimToken = crypto.randomUUID();
			const claimed = await client.query(`
				WITH picked AS (
					SELECT o.id
					FROM hub.outbox_entries o
					WHERE (
						o.status IN ('pending', 'failed') AND o.available_at <= now()
						OR o.status = 'publishing' AND o.claimed_at < now() - interval '30 seconds'
					)
					AND NOT EXISTS (
						SELECT 1
						FROM hub.outbox_entries earlier
						WHERE earlier.campaign_id = o.campaign_id
							AND earlier.id < o.id
							AND (
								earlier.status IN ('pending', 'failed')
								OR earlier.status = 'publishing'
							)
					)
					AND NOT EXISTS (
						SELECT 1
						FROM hub.outbox_entries active_claim
						WHERE active_claim.campaign_id = o.campaign_id
							AND active_claim.id <> o.id
							AND active_claim.status = 'publishing'
							AND active_claim.claimed_at >= now() - interval '30 seconds'
					)
					ORDER BY o.id
					LIMIT $1
					FOR UPDATE SKIP LOCKED
				)
				UPDATE hub.outbox_entries o
				SET status = 'publishing', attempt_count = attempt_count + 1, claimed_at = now(), claim_token = $2
				FROM picked
				WHERE o.id = picked.id
				RETURNING o.*
			`, [limit, claimToken]);
			const out = [];
			for (const entry of claimed.rows) {
				const events = await client.query(`SELECT * FROM hub.domain_events WHERE id = $1`, [entry.event_id]);
				const row = events.rows[0];
				out.push({
					id: Number(entry.id),
					claimToken: entry.claim_token,
					event: {
						id: row.id,
						campaignId: row.campaign_id,
						sequence: Number(row.sequence),
						type: row.event_type,
						actorAccountId: row.actor_account_id,
						aggregateType: row.aggregate_type,
						aggregateId: row.aggregate_id,
						aggregateRevision: row.aggregate_revision == null ? null : Number(row.aggregate_revision),
						visibility: row.visibility,
						visibleAccountIds: row.visible_account_ids,
						payload: row.payload,
						createdAt: row.created_at,
					},
				});
			}
			await client.query("COMMIT");
			return out;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pMarkOutboxPublished ({outboxId, claimToken}) {
		await this._pool.query(`UPDATE hub.outbox_entries SET status = 'published', published_at = now(), claimed_at = NULL, claim_token = NULL, last_error = NULL WHERE id = $1 AND claim_token = $2`, [outboxId, claimToken]);
	}

	async pMarkOutboxFailed ({outboxId, claimToken, error}) {
		await this._pool.query(`
			UPDATE hub.outbox_entries
			SET status = 'failed', claimed_at = NULL, claim_token = NULL, last_error = $3, available_at = now() + interval '1 second'
			WHERE id = $1 AND claim_token = $2
		`, [outboxId, claimToken, `${error}`.slice(0, 2000)]);
	}

	async _pLockSemanticCommand ({client, accountId, commandId, idempotencyKey, isLockRow = true}) {
		const normalized = this._normalizeIdempotencyKey(idempotencyKey);
		if (normalized.key !== commandId) {
			throw new HubStoreError("IDEMPOTENCY_KEY_REUSED", `Command and idempotency identities differ.`, {status: 409});
		}
		await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 9))`, [commandId]);
		const prior = await client.query(`
			SELECT actor_account_id, request_hash, response
			FROM hub.semantic_operation_commands
			WHERE command_id = $1
			${isLockRow ? "FOR UPDATE" : ""}
		`, [commandId]);
		if (!prior.rowCount) return null;
		if (prior.rows[0].actor_account_id !== accountId || prior.rows[0].request_hash !== normalized.requestHash) {
			throw new HubStoreError("IDEMPOTENCY_KEY_REUSED", `Command identity was reused with a different request.`, {status: 409});
		}
		return prior.rows[0].response;
	}

	async _pSaveSemanticCommand ({
		client,
		accountId,
		commandId,
		operationId,
		commandType,
		idempotencyKey,
		response,
		eventIds,
		invitationId = null,
	}) {
		const normalized = this._normalizeIdempotencyKey(idempotencyKey);
		await client.query(`
			INSERT INTO hub.semantic_operation_commands (
				command_id, operation_id, actor_account_id, command_type, request_hash, response, event_ids,
				invitation_id
			) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::uuid[], $8)
		`, [
			commandId,
			operationId,
			accountId,
			commandType,
			normalized.requestHash,
			JSON.stringify(response),
			eventIds,
			invitationId,
		]);
	}

	async _pAssertSemanticSession ({client, accountId, sessionId}) {
		const result = await client.query(`
			SELECT s.id
			FROM hub.sessions s
			JOIN hub.accounts a ON a.id = s.account_id
			WHERE s.id = $1
				AND s.account_id = $2
				AND s.revoked_at IS NULL
				AND s.expires_at > now()
				AND a.status = 'active'
			FOR NO KEY UPDATE OF s, a
		`, [sessionId, accountId]);
		if (!result.rowCount) throw new HubStoreError("AUTH_REQUIRED", `The authenticated session is unavailable.`, {status: 401});
	}

	_getSemanticOperation (row) {
		return {
			id: row.id,
			campaignId: row.campaign_id,
			originActorAccountId: row.origin_actor_account_id,
			sourceCharacterId: row.source_character_id,
			targetCharacterId: row.target_character_id,
			targetSetVersion: row.target_set_version == null ? null : Number(row.target_set_version),
			candidateCount: row.candidate_count == null ? null : Number(row.candidate_count),
			targetOwnerAccountIdAtProposal: row.target_owner_account_id_at_proposal,
			targetRef: row.target_ref,
			status: row.status,
			version: Number(row.version),
			kind: row.kind,
			arguments: row.arguments,
			sourceEntity: row.source_entity,
			effectTemplateId: row.effect_template_id,
			choice: row.choice,
			sourceDisplaySnapshot: row.source_display_snapshot,
			targetDisplaySnapshot: row.target_display_snapshot,
			effectDisplaySnapshot: row.effect_display_snapshot,
			sourceCostVersion: row.source_cost_version == null ? null : Number(row.source_cost_version),
			sourceCost: row.source_cost,
			rulesVersionId: row.rules_version_id,
			rulesPin: row.rules_pin,
			templateRegistryVersion: row.template_registry_version,
			effectResolutionSeed: Buffer.isBuffer(row.effect_resolution_seed)
				? row.effect_resolution_seed.toString("hex")
				: row.effect_resolution_seed,
			sourceRevisionObserved: row.source_revision_observed == null ? null : Number(row.source_revision_observed),
			sourceCostInvalidated: row.source_cost_invalidated === true,
			targetRevisionObserved: row.target_revision_observed == null ? null : Number(row.target_revision_observed),
			resultingSourceCharacterRevision: row.resulting_source_character_revision == null
				? null
				: Number(row.resulting_source_character_revision),
			sourceCostEventId: row.source_cost_event_id,
			privateFailureCode: row.private_failure_code,
			allowTargetNoOp: row.allow_target_no_op,
			collectionClosesAt: row.collection_closes_at,
			readyAt: row.ready_at,
			readyEventId: row.ready_event_id,
			finalizedEventId: row.finalized_event_id,
			appliedEventId: row.applied_event_id,
			terminalEventId: row.terminal_event_id,
			resultingCharacterRevision: row.resulting_character_revision == null ? null : Number(row.resulting_character_revision),
			expiresAt: row.expires_at,
			createdAt: row.created_at,
			updatedAt: row.updated_at,
		};
	}

	_getSemanticOperationView (operation, {accountId = null, role = null, source = null, target = null} = {}) {
		const out = {
			operationId: operation.id,
			status: operation.status,
			targetCharacterId: operation.targetCharacterId,
			version: operation.version,
			expiresAt: operation.expiresAt,
			resultingCharacterRevision: operation.resultingCharacterRevision,
			resultingTargetCharacterRevision: operation.resultingCharacterRevision,
			sourceDisplaySnapshot: operation.sourceDisplaySnapshot,
			targetDisplaySnapshot: operation.targetDisplaySnapshot,
			effectDisplaySnapshot: operation.effectDisplaySnapshot,
			...(operation.changed === false ? {changed: false} : {}),
		};
		if (operation.sourceCost) {
			const sourceOwnerAccountId = source?.ownerAccountId ?? operation.originActorAccountId;
			const targetOwnerAccountId = target?.ownerAccountId ?? operation.targetOwnerAccountIdAtProposal;
			const canViewSource = accountId === sourceOwnerAccountId || ["dm", "co_dm"].includes(role);
			out.sourceCostState = getPeerSourceCostState(operation.status);
			out.templateRegistryVersion = operation.templateRegistryVersion;
			if (canViewSource) {
				out.sourceResult = {
					sourceCharacterId: operation.sourceCharacterId,
					sourceCost: operation.sourceCost,
					resultingSourceCharacterRevision: operation.resultingSourceCharacterRevision,
				};
				if (operation.status === "applied") {
					const sourceLeg = operation.sourceCharacterId === operation.targetCharacterId ? "combined" : "source";
					out.sourceResult.leg = sourceLeg;
					out.sourceResult.operationLegKey = `${operation.id}/${sourceLeg}`;
					out.sourceResult.appliedEventId = operation.sourceCostEventId ?? operation.appliedEventId;
				}
				out.sourceEntity = operation.sourceEntity;
				out.effectTemplateId = operation.effectTemplateId;
				out.choice = operation.choice;
				out.sourceRevisionObserved = operation.sourceRevisionObserved;
				out.targetRevisionObserved = operation.targetRevisionObserved;
				out.rulesPin = operation.rulesPin;
			}
			Object.assign(out, getPeerSourceCostActionSummary(operation, {
				canCancel: accountId === operation.originActorAccountId || ["dm", "co_dm"].includes(role),
			}));
			const failureCode = getPeerSourceCostFailureForViewer({
				operation,
				accountId,
				role,
				sourceOwnerAccountId,
				targetOwnerAccountId,
			});
			if (failureCode) out.failureCode = failureCode;
			if (operation.status === "applied") {
				out.leg = operation.sourceCharacterId === operation.targetCharacterId ? "combined" : "target";
				out.operationLegKey = `${operation.id}/${out.leg}`;
			}
		}
		if (operation.sourceEntity) {
			if (!operation.sourceCost) {
				Object.assign(out, {
					sourceEntity: operation.sourceEntity,
					effectTemplateId: operation.effectTemplateId,
					choice: operation.choice,
				});
			}
		}
		if (operation.status === "applied") {
			out.appliedEventId = operation.appliedEventId;
			out.operation = {
				operationId: operation.id,
				kind: operation.kind,
				version: operation.version,
				targetCharacterId: operation.targetCharacterId,
				arguments: operation.arguments,
			};
		}
		return out;
	}

	async _pGetSemanticDmAccountIds ({client, campaignId}) {
		const result = await client.query(`
			SELECT account_id
			FROM hub.memberships
			WHERE campaign_id = $1
				AND status = 'active'
				AND role IN ('dm', 'co_dm')
			ORDER BY account_id
		`, [campaignId]);
		return result.rows.map(row => row.account_id);
	}

	_getMultiTargetTarget (row) {
		return {
			operationId: row.operation_id,
			campaignId: row.campaign_id,
			targetCharacterId: row.target_character_id,
			invitationId: row.invitation_id,
			ordinal: Number(row.ordinal),
			targetRef: row.target_ref,
			targetOwnerAccountIdAtProposal: row.target_owner_account_id_at_proposal,
			targetDisplaySnapshot: row.target_display_snapshot,
			operation: row.target_operation,
			rulesVersionId: row.rules_version_id,
			targetRevisionObserved: Number(row.target_revision_observed),
			resultingCharacterRevision: row.resulting_character_revision == null
				? null
				: Number(row.resulting_character_revision),
			collectionClosesAt: row.collection_closes_at,
			responseState: row.response_state,
			responseActorAccountId: row.response_actor_account_id,
			responseCommandId: row.response_command_id,
			respondedAt: row.responded_at,
			invitationEventId: row.invitation_event_id,
			responseEventId: row.response_event_id,
			selectionState: row.selection_state,
			selectionIndex: row.selection_index == null ? null : Number(row.selection_index),
			selectedAt: row.selected_at,
			lifecycleInvalidatedAt: row.lifecycle_invalidated_at,
			revokeReason: row.revoke_reason,
			lifecycleEventId: row.lifecycle_event_id,
			legId: row.leg_id,
			legKind: row.leg_kind,
			legEventId: row.leg_event_id,
			changed: row.changed,
			appliedAt: row.applied_at,
			currentCharacter: row.current_character ? getCharacter(row.current_character) : null,
		};
	}

	_getMultiTargetFinalization (row) {
		if (!row) return null;
		return {
			operationId: row.operation_id,
			commandId: row.command_id,
			actorAccountId: row.actor_account_id,
			selectedInvitationIds: row.selected_invitation_ids,
			resultStatus: row.terminal_status,
			result: row.result,
			sourceLegEventId: row.source_event_id,
			terminalEventId: row.terminal_event_id,
			createdAt: row.created_at,
			finalizedAt: row.finalized_at,
		};
	}

	_getMultiTargetOperationView ({operation, targets, finalization = null, accountId, role}) {
		const isDm = ["dm", "co_dm"].includes(role);
		const isSource = operation.originActorAccountId === accountId;
		const isSourceOrDm = isSource || isDm;
		const visibleTargets = (isDm || isSource
			? targets
			: targets.filter(target => target.targetOwnerAccountIdAtProposal === accountId))
			.map(target => {
				const targetRef = getMultiTargetOwnedTargetRef({
					operation,
					target,
					currentCharacter: target.currentCharacter,
					accountId,
				});
				return {
					invitationId: target.invitationId,
					status: target.responseState,
					presentation: getMultiTargetInvitationPresentation({
						operation,
						target,
						currentCharacter: target.currentCharacter,
						accountId,
						role,
					}),
					...(targetRef ? {targetRef} : {}),
					capabilities: {
						canApprove: target.responseState === "pending"
						&& target.targetOwnerAccountIdAtProposal === accountId,
						canReject: target.responseState === "pending"
						&& (target.targetOwnerAccountIdAtProposal === accountId || isDm),
					},
					...((isDm || target.targetOwnerAccountIdAtProposal === accountId) && target.selectionState === "applied"
						? {result: getMultiTargetTargetResult(target)}
						: {}),
				};
			});
		const summary = getMultiTargetOperationSummary({
			operation,
			targets,
			canFinalize: isSource,
			canCancel: isSource || isDm,
		});
		if (!isSourceOrDm) {
			delete summary.candidateCount;
			delete summary.counts;
		}
		const sourceTarget = targets.find(target =>
			target.targetCharacterId === operation.sourceCharacterId
			&& target.selectionState === "applied");
		return {
			...summary,
			...(isSourceOrDm ? {sourceCharacterId: operation.sourceCharacterId} : {}),
			...(isSourceOrDm && operation.status === "applied"
				? {
					sourceResult: {
						sourceCharacterId: operation.sourceCharacterId,
						sourceCost: structuredClone(operation.sourceCost),
						resultingSourceCharacterRevision: operation.resultingSourceCharacterRevision,
						appliedEventId: operation.sourceCostEventId,
						legKind: sourceTarget ? "combined" : "source",
						operationLegKey: `${operation.id}/${sourceTarget ? "combined" : "source"}`,
						eventSequence: finalization?.sourceLegEventSequence,
						operationWatermark: finalization?.sourceLegEventSequence,
						...(sourceTarget
							? {
								legId: sourceTarget.legId,
								operation: structuredClone(sourceTarget.operation),
							}
							: {}),
					},
				}
				: {}),
			targets: visibleTargets,
			finalization: finalization
				? {
					status: finalization.resultStatus,
					selectedInvitationIds: isSource || isDm
						? [...finalization.selectedInvitationIds]
						: undefined,
				}
				: null,
		};
	}

	async _pProjectMultiTargetCommandResponse ({client, response, accountId, campaignId}) {
		await client.query(`SELECT pg_advisory_xact_lock_shared(hashtextextended($1, 6))`, [campaignId]);
		const membership = await this._pGetMembershipForShare({
			client,
			accountId,
			campaignId,
			roles: ["dm", "co_dm", "player"],
		});
		const operationId = response?.operation?.operationId;
		const operationResult = await client.query(`
			SELECT *
			FROM hub.semantic_operations
			WHERE id = $1 AND campaign_id = $2 AND target_set_version = 1
		`, [operationId, campaignId]);
		if (!operationResult.rowCount) {
			throw new HubStoreError("ACTION_NOT_FOUND", `Operation was not found.`, {status: 404});
		}
		const operation = this._getSemanticOperation(operationResult.rows[0]);
		const targets = await this._pGetMultiTargetTargets({
			client,
			operationId,
			isIncludeLegEventSequence: true,
			isLockCurrentCharacters: true,
		});
		const isParticipant = operation.originActorAccountId === accountId
			|| targets.some(target => target.targetOwnerAccountIdAtProposal === accountId);
		if (!isParticipant && !["dm", "co_dm"].includes(membership.role)) {
			throw new HubStoreError("ACTION_NOT_FOUND", `Operation was not found.`, {status: 404});
		}
		const finalization = await this._pGetMultiTargetFinalization({
			client,
			operationId,
			isIncludeSourceEventSequence: true,
		});
		const currentOperation = this._getMultiTargetOperationView({
			operation,
			targets,
			finalization,
			accountId,
			role: membership.role,
		});
		return projectMultiTargetStoredCommandResponse({response, currentOperation});
	}

	async _pGetMultiTargetTargets ({
		client,
		operationId,
		isForUpdate = false,
		isSkipLocked = false,
		isIncludeLegEventSequence = false,
		isLockCurrentCharacters = false,
	}) {
		const eventSelect = isIncludeLegEventSequence ? ", event.sequence AS leg_event_sequence" : "";
		const eventJoin = isIncludeLegEventSequence
			? "LEFT JOIN hub.domain_events event ON event.id = target.leg_event_id AND event.campaign_id = target.campaign_id"
			: "";
		const result = await client.query(`
			SELECT target.*${eventSelect}, to_jsonb(character.*) AS current_character
			FROM hub.semantic_operation_targets target
			${eventJoin}
			JOIN hub.characters character ON character.id = target.target_character_id
			WHERE target.operation_id = $1
			ORDER BY target.operation_id, target.target_character_id
			${isForUpdate ? `FOR UPDATE OF target${isSkipLocked ? " SKIP LOCKED" : ""}` : ""}
			${isLockCurrentCharacters ? "FOR SHARE OF character" : ""}
		`, [operationId]);
		return result.rows
			.map(row => ({
				...this._getMultiTargetTarget(row),
				legEventSequence: row.leg_event_sequence == null ? null : Number(row.leg_event_sequence),
			}))
			.sort((left, right) => left.ordinal - right.ordinal);
	}

	async _pGetMultiTargetFinalization ({client, operationId, isIncludeSourceEventSequence = false}) {
		const eventSelect = isIncludeSourceEventSequence ? ", event.sequence AS source_event_sequence" : "";
		const eventJoin = isIncludeSourceEventSequence
			? "LEFT JOIN hub.domain_events event ON event.id = finalization.source_event_id AND event.campaign_id = finalization.campaign_id"
			: "";
		const result = await client.query(`
			SELECT finalization.*${eventSelect}
			FROM hub.semantic_operation_finalizations finalization
			${eventJoin}
			WHERE finalization.operation_id = $1
		`, [operationId]);
		const finalization = this._getMultiTargetFinalization(result.rows[0]);
		if (finalization && result.rows[0]?.source_event_sequence != null) {
			finalization.sourceLegEventSequence = Number(result.rows[0].source_event_sequence);
		}
		return finalization;
	}

	_injectTestMultiTargetFault ({stage, operation, details = null}) {
		this._fnTestResolveStructuredActionFault?.({
			stage: `multi-target:${stage}`,
			operation: structuredClone(operation),
			details,
		});
	}

	async _pRefreshMultiTargetReadiness ({client, operation, targets, actorAccountId = null, dmAccountIds = null}) {
		if (operation.status !== "collecting_responses") return null;
		if (targets.some(target => target.responseState === "pending")) return null;
		dmAccountIds ??= await this._pGetSemanticDmAccountIds({client, campaignId: operation.campaignId});
		const event = await this._pAppendEvent({
			client,
			campaignId: operation.campaignId,
			actorAccountId,
			type: "character.multi_operation.ready",
			aggregateType: "semantic_operation",
			aggregateId: operation.id,
			visibility: "explicit_accounts",
			visibleAccountIds: getMultiTargetSourceAudience({
				sourceOwnerAccountId: operation.originActorAccountId,
				dmAccountIds,
			}),
			payload: {
				operationId: operation.id,
				status: "awaiting_source_selection",
				approvedCount: targets.filter(target => ["approved", "approved_by_source"].includes(target.responseState)).length,
			},
		});
		const updated = await client.query(`
			UPDATE hub.semantic_operations
			SET status = 'awaiting_source_selection',
				ready_at = now(),
				ready_event_id = $2,
				updated_at = now()
			WHERE id = $1 AND status = 'collecting_responses'
			RETURNING *
		`, [operation.id, event.id]);
		if (!updated.rowCount) return null;
		Object.assign(operation, this._getSemanticOperation(updated.rows[0]));
		return event;
	}

	async _pTerminalizeElapsedMultiTarget ({client, operation, targets, dmAccountIds = null, isCloseCollection = false}) {
		if (!isMultiTargetLiveStatus(operation.status)) return [];
		const nowResult = await client.query(`SELECT now() AS now`);
		const now = nowResult.rows[0].now;
		const isOperationExpiry = new Date(operation.expiresAt) <= now;
		const isCollectionExpiry = operation.status === "collecting_responses"
			&& (isCloseCollection || new Date(operation.collectionClosesAt) <= now);
		if (!isOperationExpiry && !isCollectionExpiry) return [];
		dmAccountIds ??= await this._pGetSemanticDmAccountIds({client, campaignId: operation.campaignId});
		const eventIds = [];
		for (const target of targets.sort((left, right) => left.ordinal - right.ordinal)) {
			if (target.responseState !== "pending") continue;
			const event = await this._pAppendEvent({
				client,
				campaignId: operation.campaignId,
				actorAccountId: null,
				type: "character.multi_operation.target_responded",
				aggregateType: "semantic_operation",
				aggregateId: operation.id,
				visibility: "explicit_accounts",
				visibleAccountIds: getMultiTargetLegAudience({
					sourceOwnerAccountId: operation.originActorAccountId,
					targetOwnerAccountId: target.targetOwnerAccountIdAtProposal,
					dmAccountIds,
				}),
				payload: {
					operationId: operation.id,
					invitationId: target.invitationId,
					status: "expired",
				},
			});
			await client.query(`
				UPDATE hub.semantic_operation_targets
				SET response_state = 'expired',
					responded_at = now(),
					response_event_id = $3,
					updated_at = now()
				WHERE operation_id = $1 AND target_character_id = $2 AND response_state = 'pending'
			`, [operation.id, target.targetCharacterId, event.id]);
			target.responseState = "expired";
			target.respondedAt = now;
			target.responseEventId = event.id;
			eventIds.push(event.id);
		}
		if (isOperationExpiry) {
			const event = await this._pAppendEvent({
				client,
				campaignId: operation.campaignId,
				actorAccountId: null,
				type: "character.multi_operation.expired",
				aggregateType: "semantic_operation",
				aggregateId: operation.id,
				visibility: "explicit_accounts",
				visibleAccountIds: getMultiTargetSourceAudience({
					sourceOwnerAccountId: operation.originActorAccountId,
					dmAccountIds,
				}),
				payload: {operationId: operation.id, status: "expired", reason: "unavailable"},
			});
			const updated = await client.query(`
				UPDATE hub.semantic_operations
				SET status = 'expired',
					terminal_reason = 'unavailable',
					terminal_event_id = $2,
					resolved_at = now(),
					updated_at = now()
				WHERE id = $1 AND status IN ('collecting_responses', 'awaiting_source_selection')
				RETURNING *
			`, [operation.id, event.id]);
			if (updated.rowCount) Object.assign(operation, this._getSemanticOperation(updated.rows[0]));
			eventIds.push(event.id);
		} else {
			const readyEvent = await this._pRefreshMultiTargetReadiness({
				client,
				operation,
				targets,
				dmAccountIds,
			});
			if (readyEvent) eventIds.push(readyEvent.id);
		}
		return eventIds;
	}

	_getSemanticLifecyclePayload (operation) {
		const payload = {
			operationId: operation.id,
			status: operation.status,
			reason: "unavailable",
			targetDisplaySnapshot: operation.targetDisplaySnapshot,
			effectDisplaySnapshot: operation.effectDisplaySnapshot,
		};
		if (!operation.sourceCost) {
			payload.targetCharacterId = operation.targetCharacterId;
			payload.sourceDisplaySnapshot = operation.sourceDisplaySnapshot;
		}
		return payload;
	}

	async _pInsertSemanticOperation ({client, operation}) {
		const result = await client.query(`
			INSERT INTO hub.semantic_operations (
				id, campaign_id, origin_actor_account_id, source_character_id,
				target_character_id, target_ref, status, version, kind, arguments,
				source_entity, effect_template_id, choice, source_display_snapshot,
				target_display_snapshot, effect_display_snapshot,
				resulting_character_revision, expires_at,
				target_owner_account_id_at_proposal, source_cost_version, source_cost,
				rules_version_id, rules_pin, template_registry_version, effect_resolution_seed,
				source_revision_observed, target_revision_observed,
				resulting_source_character_revision, source_cost_event_id, private_failure_code,
				target_set_version, candidate_count, collection_closes_at, allow_target_no_op,
				ready_at, ready_event_id, finalized_event_id
			) VALUES (
				$1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb,
				$11::jsonb, $12, $13::jsonb, $14::jsonb, $15::jsonb, $16::jsonb,
				$17, $18, $19, $20, $21::jsonb, $22, $23::jsonb, $24, $25,
				$26, $27, $28, $29, $30, $31, $32, $33, $34, $35, $36, $37
			)
			RETURNING *
		`, [
			operation.id,
			operation.campaignId,
			operation.originActorAccountId,
			operation.sourceCharacterId,
			operation.targetCharacterId,
			operation.targetRef,
			operation.status,
			operation.version,
			operation.kind,
			operation.arguments == null ? null : JSON.stringify(operation.arguments),
			operation.sourceEntity == null ? null : JSON.stringify(operation.sourceEntity),
			operation.effectTemplateId,
			operation.choice == null ? null : JSON.stringify(operation.choice),
			operation.sourceDisplaySnapshot == null ? null : JSON.stringify(operation.sourceDisplaySnapshot),
			operation.targetDisplaySnapshot == null ? null : JSON.stringify(operation.targetDisplaySnapshot),
			operation.effectDisplaySnapshot == null ? null : JSON.stringify(operation.effectDisplaySnapshot),
			operation.resultingCharacterRevision,
			operation.expiresAt,
			operation.targetOwnerAccountIdAtProposal,
			operation.sourceCostVersion,
			operation.sourceCost == null ? null : JSON.stringify(operation.sourceCost),
			operation.rulesVersionId,
			operation.rulesPin == null ? null : JSON.stringify(operation.rulesPin),
			operation.templateRegistryVersion,
			operation.effectResolutionSeed == null ? null : Buffer.from(operation.effectResolutionSeed, "hex"),
			operation.sourceRevisionObserved,
			operation.targetRevisionObserved,
			operation.resultingSourceCharacterRevision,
			operation.sourceCostEventId,
			operation.privateFailureCode,
			operation.targetSetVersion,
			operation.candidateCount,
			operation.collectionClosesAt,
			operation.allowTargetNoOp,
			operation.readyAt,
			operation.readyEventId,
			operation.finalizedEventId,
		]);
		return this._getSemanticOperation(result.rows[0]);
	}

	async pCreateStructuredAction ({
		accountId,
		sessionId,
		campaignId,
		commandId,
		targetCharacterId = null,
		operation: submittedOperation = null,
		sourceCharacterId = null,
		sourceEntity = null,
		effectTemplateId = null,
		choice = null,
		targetRef = null,
		contractVersion = null,
		rulesVersionId = null,
		protocolVersion = null,
		idempotencyKey,
	}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const prior = await this._pLockSemanticCommand({client, accountId, commandId, idempotencyKey});
			await this._pAssertSemanticSession({client, accountId, sessionId});
			if (prior) {
				// Current authority precedes replay: an exact retry keeps its historical outcome (also after
				// archive) only while the actor still holds the seat and role this command shape requires.
				const currentMembership = await this._pGetMembershipForUpdate({client, accountId, campaignId, isRequireActiveCampaign: false});
				assertStructuredActionCreateRole({
					role: currentMembership.role,
					isDirect: Boolean(submittedOperation),
					isCostBearing: !submittedOperation && this._semanticOperationRegistry.isCostBearing({sourceEntity, effectTemplateId}),
				});
				if (submittedOperation) {
					// The target's seat in this campaign is current authority for a direct-operation retry too.
					const currentTarget = await client.query(`
						SELECT 1 FROM hub.characters
						WHERE campaign_id = $1 AND id = $2 AND status = 'active'
					`, [campaignId, targetCharacterId]);
					if (!currentTarget.rowCount) throw new HubStoreError("CHARACTER_NOT_FOUND", `Character was not found.`, {status: 404});
				}
				await client.query("COMMIT");
				return prior;
			}
			await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 6))`, [campaignId]);
			const campaignResult = await client.query(`
				SELECT *
				FROM hub.campaigns
				WHERE id = $1 AND status = 'active'
				FOR UPDATE
			`, [campaignId]);
			if (!campaignResult.rowCount) throw new HubStoreError("CAMPAIGN_NOT_FOUND", `Campaign is unavailable.`, {status: 404});
			let membership;
			const operationId = crypto.randomUUID();
			if (submittedOperation) {
				const memberships = await this._pLockSemanticMemberships({
					client,
					campaignId,
					accountIds: [accountId],
				});
				membership = memberships.get(accountId);
				if (!membership || membership.status !== "active" || !["dm", "co_dm", "player", "spectator"].includes(membership.role)) {
					throw new HubStoreError("CAMPAIGN_NOT_FOUND", `Campaign is unavailable.`, {status: 404});
				}
				if (!["dm", "co_dm"].includes(membership.role)) {
					throw new HubStoreError("OPERATION_FORBIDDEN", `Generic semantic operations require a DM role.`, {status: 403});
				}
				await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 2))`, [targetCharacterId]);
				const targetResult = await client.query(`
					SELECT *
					FROM hub.characters
					WHERE campaign_id = $1 AND id = $2 AND status = 'active'
					FOR UPDATE
				`, [campaignId, targetCharacterId]);
				if (!targetResult.rowCount) throw new HubStoreError("CHARACTER_NOT_FOUND", `Character was not found.`, {status: 404});
				const target = getCharacter(targetResult.rows[0]);
				const normalized = normalizeSemanticOperation({
					...submittedOperation,
					operationId,
					targetCharacterId,
				});
				const effectiveSettings = getSemanticOperationEffectiveSettings({
					operation: normalized,
					character: target,
					rulesVersion: isRulesDependentSemanticOperation(normalized)
						? (await this._pGetCarryBasisContext(campaignId, {client})).rulesVersion
						: null,
				});
				const {data, changed} = applySemanticOperationWithResult({data: target.data, operation: normalized, effectiveSettings});
				validateCloudCharacterData(data);
				const updatedTarget = await client.query(`
					UPDATE hub.characters
					SET data = $2::jsonb, revision = revision + 1, updated_at = now()
					WHERE id = $1
					RETURNING *
				`, [target.id, JSON.stringify(data)]);
				const targetNxt = getCharacter(updatedTarget.rows[0]);
				let semanticOperation = await this._pInsertSemanticOperation({
					client,
					operation: {
						id: operationId,
						campaignId,
						originActorAccountId: accountId,
						sourceCharacterId: null,
						targetCharacterId: target.id,
						targetRef: null,
						status: "applied",
						version: normalized.version,
						kind: normalized.kind,
						arguments: normalized.arguments,
						sourceEntity: null,
						effectTemplateId: null,
						choice: null,
						sourceDisplaySnapshot: null,
						targetDisplaySnapshot: null,
						effectDisplaySnapshot: null,
						resultingCharacterRevision: targetNxt.revision,
						expiresAt: null,
					},
				});
				await this._pAppendAudit({
					client,
					campaignId,
					actorAccountId: accountId,
					action: "character.operation.applied",
					targetType: "semantic_operation",
					targetId: operationId,
					details: {kind: normalized.kind, version: normalized.version, changed, resultingCharacterRevision: targetNxt.revision},
				});
				const dmAccountIds = await this._pGetSemanticDmAccountIds({client, campaignId});
				const appliedEvent = await this._pAppendEvent({
					client,
					campaignId,
					actorAccountId: accountId,
					type: "character.operation.applied",
					aggregateType: "character",
					aggregateId: target.id,
					aggregateRevision: targetNxt.revision,
					visibility: "explicit_accounts",
					visibleAccountIds: [...new Set([accountId, target.ownerAccountId, ...dmAccountIds])],
					payload: {
						operation: normalized,
						resultingCharacterRevision: targetNxt.revision,
						...(!changed ? {changed: false} : {}),
					},
				});
				await client.query(`
					UPDATE hub.semantic_operations
					SET applied_event_id = $2, resolved_at = now(), updated_at = now()
					WHERE id = $1
				`, [operationId, appliedEvent.id]);
				await client.query(`UPDATE hub.characters SET operation_watermark = $2 WHERE id = $1`, [target.id, appliedEvent.sequence]);
				targetNxt.operationWatermark = appliedEvent.sequence;
				const invalidationEvent = changed
					? await this._pAppendProjectionInvalidation({client, character: targetNxt, actorAccountId: accountId})
					: null;
				semanticOperation = {
					...semanticOperation,
					resultingCharacterRevision: targetNxt.revision,
					...(!changed ? {changed: false} : {}),
				};
				const response = {
					operation: this._getSemanticOperationView(semanticOperation),
					eventIds: [appliedEvent.id, invalidationEvent?.id].filter(Boolean),
					operationWatermark: appliedEvent.sequence,
				};
				await this._pSaveSemanticCommand({
					client,
					accountId,
					commandId,
					operationId,
					commandType: "create_direct",
					idempotencyKey,
					response,
					eventIds: response.eventIds,
				});
				await client.query("COMMIT");
				return response;
			}

			// Seat, then the caller's own role, before any source/target lookup, matching MemoryHubStore. The read is
			// unlocked to keep the sorted membership lock order below; the locked recheck repeats the same codes.
			const isCostBearing = this._semanticOperationRegistry.isCostBearing({sourceEntity, effectTemplateId});
			const assertActorMembership = actorMembership => {
				if (!actorMembership || actorMembership.status !== "active") {
					throw new HubStoreError("CAMPAIGN_NOT_FOUND", `Campaign is unavailable.`, {status: 404});
				}
				assertStructuredActionCreateRole({role: actorMembership.role, isDirect: false, isCostBearing});
			};
			const actorSeat = await client.query(`
				SELECT role, status
				FROM hub.memberships
				WHERE campaign_id = $1 AND account_id = $2
			`, [campaignId, accountId]);
			assertActorMembership(actorSeat.rows[0]);
			const lookup = await client.query(`
				SELECT *
				FROM hub.characters
				WHERE campaign_id = $1
					AND status = 'active'
					AND (id = $2 OR target_ref = $3)
			`, [campaignId, sourceCharacterId, targetRef]);
			const sourceLookup = lookup.rows.find(row => row.id === sourceCharacterId);
			const targetLookup = lookup.rows.find(row => row.target_ref === targetRef);
			if (!sourceLookup || !targetLookup || sourceLookup.owner_account_id !== accountId) {
				throw new HubStoreError("SOURCE_OR_TARGET_UNAVAILABLE", `Source or target is unavailable.`, {status: 404});
			}
			const memberships = await this._pLockSemanticMemberships({
				client,
				campaignId,
				accountIds: [accountId, targetLookup.owner_account_id],
			});
			membership = memberships.get(accountId);
			assertActorMembership(membership);
			const targetOwnerMembership = memberships.get(targetLookup.owner_account_id);
			if (
				!targetOwnerMembership
				|| targetOwnerMembership.status !== "active"
				|| (isCostBearing ? targetOwnerMembership.role !== "player" : !["dm", "co_dm", "player"].includes(targetOwnerMembership.role))
			) throw new HubStoreError("SOURCE_OR_TARGET_UNAVAILABLE", `Source or target is unavailable.`, {status: 404});
			const aggregateIds = [...new Set([sourceLookup.id, targetLookup.id])].sort();
			for (const id of aggregateIds) await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 2))`, [id]);
			const locked = await client.query(`
				SELECT *
				FROM hub.characters
				WHERE campaign_id = $1 AND status = 'active' AND id = ANY($2::uuid[])
				ORDER BY id
				FOR UPDATE
			`, [campaignId, aggregateIds]);
			const lockedSource = locked.rows.find(row => row.id === sourceLookup.id);
			const lockedTarget = locked.rows.find(row => row.id === targetLookup.id);
			if (!lockedSource || !lockedTarget) {
				throw new HubStoreError("SOURCE_OR_TARGET_UNAVAILABLE", `Source or target is unavailable.`, {status: 404});
			}
			const source = getCharacter(lockedSource);
			const target = getCharacter(lockedTarget);
			await client.query(`
				SELECT character_id
				FROM hub.character_leases
				WHERE character_id = ANY($1::uuid[])
				ORDER BY character_id
				FOR UPDATE
			`, [aggregateIds]);
			if (source.ownerAccountId !== accountId || target.targetRef !== targetRef) {
				throw new HubStoreError("SOURCE_OR_TARGET_UNAVAILABLE", `Source or target is unavailable.`, {status: 404});
			}
			try {
				this._assertTargetable({character: target, accountId, role: membership.role});
			} catch {
				throw new HubStoreError("SOURCE_OR_TARGET_UNAVAILABLE", `Source or target is unavailable.`, {status: 404});
			}
			if (isCostBearing && !isPeerSourceCostsProtocolVersion(protocolVersion)) {
				throw new HubStoreError("PROTOCOL_UPDATE_REQUIRED", `Hub protocol 4 or newer is required.`, {status: 426});
			}
			const contextResult = await client.query(`
				SELECT
					r.id AS rules_id,
					r.version AS rules_version,
					r.schema_version AS rules_schema_version,
					r.rules,
					b.id AS brew_id,
					b.version AS brew_version,
					b.content_hash
				FROM hub.campaigns c
				LEFT JOIN hub.rules_versions r ON r.id = c.active_rules_version_id
				LEFT JOIN hub.brew_bundle_versions b ON b.id = c.active_brew_bundle_version_id
				WHERE c.id = $1
			`, [campaignId]);
			const contextRow = contextResult.rows[0];
			if (isCostBearing && (
				contractVersion !== PEER_SOURCE_COSTS_CONTRACT_VERSION
				|| !this._isPeerSourceCostsEnabled(campaignId)
				|| !isRulesVersionPeerTargetingEnabled(contextRow.rules_id
					? {schemaVersion: contextRow.rules_schema_version, rules: contextRow.rules}
					: null)
			)) throw new HubStoreError("CAPABILITY_UNAVAILABLE", `Peer source costs are unavailable.`, {status: 409});
			if (!isCostBearing && contractVersion != null) {
				throw new HubStoreError("SOURCE_COST_UNSUPPORTED", `The source cost is not supported.`, {status: 409});
			}
			const rulesPin = isCostBearing ? getPeerSourceCostsRulesPin({
				rulesVersion: contextRow.rules_id
					? {
						id: contextRow.rules_id,
						version: contextRow.rules_version,
						schemaVersion: contextRow.rules_schema_version,
					}
					: null,
				brewBundle: contextRow.brew_id
					? {
						id: contextRow.brew_id,
						version: contextRow.brew_version,
						contentHash: contextRow.content_hash,
					}
					: null,
			}) : null;
			if (isCostBearing && (!rulesPin || rulesPin.rulesVersionId !== rulesVersionId)) {
				throw new HubStoreError("POLICY_VERSION_STALE", `Campaign rules changed.`, {status: 409});
			}
			const effectResolutionSeed = isCostBearing ? crypto.randomBytes(32).toString("hex") : null;
			const derived = this._semanticOperationRegistry.derive({
				sourceCharacter: source,
				targetCharacter: target,
				targetRef,
				sourceEntity,
				effectTemplateId,
				choice,
				sourceProfile: computePeerProfile({character: source}),
				targetProfile: computePeerProfile({character: target}),
				operationId,
				effectResolutionSeed,
			});
			const expiresAt = (await client.query(`
				SELECT now() + ($1::bigint * interval '1 millisecond') AS expires_at
			`, [this._semanticProposalTtlMs])).rows[0].expires_at;
			const semanticOperation = await this._pInsertSemanticOperation({
				client,
				operation: {
					id: operationId,
					campaignId,
					originActorAccountId: accountId,
					sourceCharacterId: source.id,
					targetCharacterId: target.id,
					targetOwnerAccountIdAtProposal: isCostBearing ? target.ownerAccountId : null,
					targetRef,
					status: "proposed",
					version: derived.operation.version,
					kind: derived.operation.kind,
					arguments: derived.operation.arguments,
					sourceEntity: derived.sourceEntity,
					effectTemplateId: derived.effectTemplateId,
					choice: derived.choice,
					sourceDisplaySnapshot: derived.sourceDisplaySnapshot,
					targetDisplaySnapshot: derived.targetDisplaySnapshot,
					effectDisplaySnapshot: derived.effectDisplaySnapshot,
					sourceCostVersion: derived.sourceCost?.version ?? null,
					sourceCost: derived.sourceCost,
					rulesVersionId: rulesPin?.rulesVersionId ?? null,
					rulesPin,
					templateRegistryVersion: isCostBearing ? PEER_SOURCE_COSTS_TEMPLATE_REGISTRY_VERSION : null,
					effectResolutionSeed,
					sourceRevisionObserved: isCostBearing ? source.revision : null,
					targetRevisionObserved: isCostBearing ? target.revision : null,
					resultingSourceCharacterRevision: null,
					sourceCostEventId: null,
					privateFailureCode: null,
					resultingCharacterRevision: null,
					expiresAt,
				},
			});
			await this._pAppendAudit({client, campaignId, actorAccountId: accountId, action: "character.operation.proposed", targetType: "semantic_operation", targetId: operationId});
			const dmAccountIds = await this._pGetSemanticDmAccountIds({client, campaignId});
			const proposedEvent = await this._pAppendEvent({
				client,
				campaignId,
				actorAccountId: accountId,
				type: "character.operation.proposed",
				aggregateType: "semantic_operation",
				aggregateId: operationId,
				visibility: "explicit_accounts",
				visibleAccountIds: [...new Set([accountId, target.ownerAccountId, ...dmAccountIds])],
				payload: isCostBearing
					? {
						operationId,
						status: "proposed",
						contractVersion: PEER_SOURCE_COSTS_CONTRACT_VERSION,
						targetDisplaySnapshot: derived.targetDisplaySnapshot,
						effectDisplaySnapshot: derived.effectDisplaySnapshot,
						expiresAt,
					}
					: {
						operationId,
						targetCharacterId: target.id,
						status: "proposed",
						sourceDisplaySnapshot: derived.sourceDisplaySnapshot,
						targetDisplaySnapshot: derived.targetDisplaySnapshot,
						effectDisplaySnapshot: derived.effectDisplaySnapshot,
						effectOutcomeLabel: getPendingEffectPresentation({
							operationId,
							status: "proposed",
							sourceDisplaySnapshot: derived.sourceDisplaySnapshot,
							effectDisplaySnapshot: derived.effectDisplaySnapshot,
							operationKind: derived.operation.kind,
							operationArguments: derived.operation.arguments,
							expiresAt,
						}).presentation.outcomeLabel,
						expiresAt,
					},
			});
			await client.query(`
				UPDATE hub.semantic_operations
				SET created_event_id = $2, updated_at = now()
				WHERE id = $1
			`, [operationId, proposedEvent.id]);
			const response = {
				operation: this._getSemanticOperationView(semanticOperation, {
					accountId,
					role: membership.role,
					source,
					target,
				}),
				eventIds: [proposedEvent.id],
			};
			await this._pSaveSemanticCommand({
				client,
				accountId,
				commandId,
				operationId,
				commandType: "create_proposal",
				idempotencyKey,
				response,
				eventIds: response.eventIds,
			});
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pCreateMultiTargetOperation (args) {
		assertMultiTargetProtocol(args);
		const candidateRefs = assertMultiTargetCandidateRefs(args.targetRefs);
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const prior = await this._pLockSemanticCommand({
				client,
				accountId: args.accountId,
				commandId: args.commandId,
				idempotencyKey: args.idempotencyKey,
				isLockRow: false,
			});
			await this._pAssertSemanticSession({
				client,
				accountId: args.accountId,
				sessionId: args.sessionId,
			});
			if (prior) {
				const response = await this._pProjectMultiTargetCommandResponse({
					client,
					response: prior,
					accountId: args.accountId,
					campaignId: args.campaignId,
				});
				await client.query("COMMIT");
				return response;
			}

			// Membership precedes discovery and the capability gate, as in Memory, so a non-member learns nothing about
			// target refs or capability enrollment. Unlocked to keep the lock order below; the locked recheck stays
			// authoritative.
			const proposerMembership = await client.query(`
				SELECT m.role
				FROM hub.memberships m
				JOIN hub.campaigns c ON c.id = m.campaign_id AND c.status = 'active'
				WHERE m.campaign_id = $1 AND m.account_id = $2 AND m.status = 'active'
			`, [args.campaignId, args.accountId]);
			if (!proposerMembership.rowCount) {
				throw new HubStoreError("CAMPAIGN_NOT_FOUND", `Campaign is unavailable.`, {status: 404});
			}
			if (proposerMembership.rows[0].role !== "player") {
				throw new HubStoreError("FORBIDDEN", `This campaign role cannot perform that action.`, {status: 403});
			}

			const discovery = await client.query(`
				SELECT id, owner_account_id, target_ref
				FROM hub.characters
				WHERE campaign_id = $1
					AND status = 'active'
					AND (id = $2 OR target_ref = ANY($3::uuid[]))
			`, [args.campaignId, args.sourceCharacterId, candidateRefs]);
			const discoveredTargetsByRef = new Map(discovery.rows.map(row => [row.target_ref, row]));
			const discoveredTargets = candidateRefs.map(targetRef => discoveredTargetsByRef.get(targetRef));
			if (discoveredTargets.some(target => !target)) {
				throw new HubStoreError("SOURCE_OR_TARGET_UNAVAILABLE", `Source or target is unavailable.`, {status: 404});
			}
			assertUniqueResolvedTargets(discoveredTargets);
			const quotaAccountIds = [...new Set([
				args.accountId,
				...discoveredTargets.map(target => target.owner_account_id),
			])].sort();
			for (const accountId of quotaAccountIds) {
				await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 10))`, [accountId]);
			}

			await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 6))`, [args.campaignId]);
			const campaignResult = await client.query(`
				SELECT *
				FROM hub.campaigns
				WHERE id = $1 AND status = 'active'
				FOR UPDATE
			`, [args.campaignId]);
			if (!campaignResult.rowCount) {
				throw new HubStoreError("CAMPAIGN_NOT_FOUND", `Campaign is unavailable.`, {status: 404});
			}
			const campaign = campaignResult.rows[0];
			if (
				!this._isMultiTargetOperationsEnabled(args.campaignId)
				|| !(await this._pIsCampaignPeerTargetingPolicyEnabled({client, rulesVersionId: campaign.active_rules_version_id}))
			) {
				throw new HubStoreError("CAPABILITY_UNAVAILABLE", `Multi-target operations are unavailable.`, {status: 409});
			}
			const memberships = await this._pLockSemanticMemberships({
				client,
				campaignId: args.campaignId,
				accountIds: quotaAccountIds,
			});
			const membership = memberships.get(args.accountId);
			if (!membership || membership.status !== "active" || membership.role !== "player") {
				throw new HubStoreError("CAMPAIGN_NOT_FOUND", `Campaign is unavailable.`, {status: 404});
			}
			for (const target of discoveredTargets) {
				const targetMembership = memberships.get(target.owner_account_id);
				if (!targetMembership || targetMembership.status !== "active" || targetMembership.role !== "player") {
					throw new HubStoreError("SOURCE_OR_TARGET_UNAVAILABLE", `Source or target is unavailable.`, {status: 404});
				}
			}

			const characterIds = [...new Set([
				args.sourceCharacterId,
				...discoveredTargets.map(target => target.id),
			])].sort();
			for (const characterId of characterIds) {
				await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 2))`, [characterId]);
			}
			const charactersResult = await client.query(`
				SELECT *
				FROM hub.characters
				WHERE campaign_id = $1 AND status = 'active' AND id = ANY($2::uuid[])
				ORDER BY id
				FOR UPDATE
			`, [args.campaignId, characterIds]);
			const charactersById = new Map(charactersResult.rows.map(row => [row.id, getCharacter(row)]));
			const source = charactersById.get(args.sourceCharacterId);
			const targets = discoveredTargets.map(target => charactersById.get(target.id));
			if (
				!source
				|| source.ownerAccountId !== args.accountId
				|| targets.some((target, index) => (
					!target
					|| target.targetRef !== candidateRefs[index]
					|| target.ownerAccountId !== discoveredTargets[index].owner_account_id
				))
			) throw new HubStoreError("SOURCE_OR_TARGET_UNAVAILABLE", `Source or target is unavailable.`, {status: 404});
			assertUniqueResolvedTargets(targets);
			for (const target of targets) {
				try {
					this._assertTargetable({
						character: target,
						accountId: args.accountId,
						role: membership.role,
					});
				} catch {
					throw new HubStoreError("SOURCE_OR_TARGET_UNAVAILABLE", `Source or target is unavailable.`, {status: 404});
				}
			}

			const sourceAccountCap = await client.query(`
				SELECT count(*)::integer AS count
				FROM hub.semantic_operations
				WHERE target_set_version = 1
					AND origin_actor_account_id = $1
					AND status IN ('collecting_responses', 'awaiting_source_selection')
			`, [args.accountId]);
			const campaignCap = await client.query(`
				SELECT count(*)::integer AS count
				FROM hub.semantic_operations
				WHERE target_set_version = 1
					AND campaign_id = $1
					AND status IN ('collecting_responses', 'awaiting_source_selection')
			`, [args.campaignId]);
			const sourceCharacterCap = await client.query(`
				SELECT count(*)::integer AS count
				FROM hub.semantic_operations
				WHERE target_set_version = 1
					AND source_character_id = $1
					AND status IN ('collecting_responses', 'awaiting_source_selection')
			`, [args.sourceCharacterId]);
			if (
				sourceAccountCap.rows[0].count >= 5
				|| campaignCap.rows[0].count >= 50
				|| sourceCharacterCap.rows[0].count >= 3
			) throw new HubStoreError("COLLECTION_LIMIT_REACHED", `The collection limit was reached.`, {status: 409});
			for (const ownerAccountId of [...new Set(targets.map(target => target.ownerAccountId))].sort()) {
				const pendingResult = await client.query(`
					SELECT count(*)::integer AS count
					FROM hub.semantic_operation_targets target
					JOIN hub.semantic_operations operation ON operation.id = target.operation_id
					WHERE target.target_owner_account_id_at_proposal = $1
						AND target.response_state = 'pending'
						AND operation.status IN ('collecting_responses', 'awaiting_source_selection')
				`, [ownerAccountId]);
				const additions = targets.filter(target =>
					target.ownerAccountId === ownerAccountId && ownerAccountId !== args.accountId).length;
				if (pendingResult.rows[0].count + additions > 20) {
					throw new HubStoreError("COLLECTION_LIMIT_REACHED", `The collection limit was reached.`, {status: 409});
				}
			}

			const contextResult = await client.query(`
				SELECT
					r.id AS rules_id,
					r.version AS rules_version,
					r.schema_version AS rules_schema_version,
					b.id AS brew_id,
					b.version AS brew_version,
					b.content_hash
				FROM hub.campaigns c
				LEFT JOIN hub.rules_versions r ON r.id = c.active_rules_version_id
				LEFT JOIN hub.brew_bundle_versions b ON b.id = c.active_brew_bundle_version_id
				WHERE c.id = $1
			`, [args.campaignId]);
			const context = contextResult.rows[0];
			const rulesPin = getPeerSourceCostsRulesPin({
				rulesVersion: context.rules_id
					? {
						id: context.rules_id,
						version: Number(context.rules_version),
						schemaVersion: Number(context.rules_schema_version),
					}
					: null,
				brewBundle: context.brew_id
					? {
						id: context.brew_id,
						version: Number(context.brew_version),
						contentHash: context.content_hash,
					}
					: null,
			});
			if (!rulesPin || rulesPin.rulesVersionId !== args.rulesVersionId) {
				throw new HubStoreError("POLICY_VERSION_STALE", `Campaign rules changed.`, {status: 409});
			}
			if (!this._semanticOperationRegistry.isMultiTarget({
				sourceEntity: args.sourceEntity,
				effectTemplateId: args.effectTemplateId,
			})) throw new HubStoreError("SOURCE_OR_TARGET_UNAVAILABLE", `Source or target is unavailable.`, {status: 404});

			const operationId = crypto.randomUUID();
			const effectResolutionSeed = crypto.randomBytes(32).toString("hex");
			const derived = this._semanticOperationRegistry.deriveMultiTarget({
				sourceCharacter: source,
				targetCharacters: targets,
				targetRefs: candidateRefs,
				sourceEntity: args.sourceEntity,
				effectTemplateId: args.effectTemplateId,
				choice: args.choice,
				sourceProfile: computePeerProfile({character: source}),
				targetProfiles: targets.map(target => computePeerProfile({character: target})),
				operationId,
				effectResolutionSeed,
			});
			const deadlines = (await client.query(`
				SELECT
					now() AS created_at,
					now() + ($1::bigint * interval '1 millisecond') AS collection_closes_at,
					now() + ($2::bigint * interval '1 millisecond') AS expires_at
			`, [this._multiTargetCollectionTtlMs, this._multiTargetOperationTtlMs])).rows[0];
			let operation = await this._pInsertSemanticOperation({
				client,
				operation: {
					id: operationId,
					campaignId: args.campaignId,
					originActorAccountId: args.accountId,
					sourceCharacterId: source.id,
					targetCharacterId: null,
					targetRef: null,
					status: "collecting_responses",
					version: 1,
					kind: derived.targets[0].operation.kind,
					arguments: {},
					sourceEntity: derived.sourceEntity,
					effectTemplateId: derived.effectTemplateId,
					choice: derived.choice,
					sourceDisplaySnapshot: derived.sourceDisplaySnapshot,
					targetDisplaySnapshot: null,
					effectDisplaySnapshot: derived.effectDisplaySnapshot,
					resultingCharacterRevision: null,
					expiresAt: deadlines.expires_at,
					targetOwnerAccountIdAtProposal: null,
					sourceCostVersion: derived.sourceCost.version,
					sourceCost: derived.sourceCost,
					rulesVersionId: rulesPin.rulesVersionId,
					rulesPin,
					templateRegistryVersion: MULTI_TARGET_OPERATIONS_TEMPLATE_REGISTRY_VERSION,
					effectResolutionSeed,
					sourceRevisionObserved: source.revision,
					targetRevisionObserved: null,
					resultingSourceCharacterRevision: null,
					sourceCostEventId: null,
					privateFailureCode: null,
					targetSetVersion: 1,
					candidateCount: targets.length,
					collectionClosesAt: deadlines.collection_closes_at,
					allowTargetNoOp: derived.allowTargetNoOp,
					readyAt: null,
					readyEventId: null,
					finalizedEventId: null,
				},
			});
			operation.createdAt = deadlines.created_at;
			const dmAccountIds = await this._pGetSemanticDmAccountIds({client, campaignId: args.campaignId});
			const eventIds = [];
			const proposedEvent = await this._pAppendEvent({
				client,
				campaignId: args.campaignId,
				actorAccountId: args.accountId,
				type: "character.multi_operation.proposed",
				aggregateType: "semantic_operation",
				aggregateId: operationId,
				visibility: "explicit_accounts",
				visibleAccountIds: getMultiTargetSourceAudience({
					sourceOwnerAccountId: args.accountId,
					dmAccountIds,
				}),
				payload: {
					operationId,
					status: operation.status,
					candidateCount: targets.length,
					collectionClosesAt: operation.collectionClosesAt,
					expiresAt: operation.expiresAt,
					effectDisplaySnapshot: operation.effectDisplaySnapshot,
				},
			});
			await client.query(`
				UPDATE hub.semantic_operations
				SET created_event_id = $2, updated_at = now()
				WHERE id = $1
			`, [operationId, proposedEvent.id]);
			eventIds.push(proposedEvent.id);
			const targetRows = [];
			for (let index = 0; index < targets.length; ++index) {
				const target = targets[index];
				const derivedTarget = derived.targets[index];
				const invitationId = crypto.randomUUID();
				const responseState = target.ownerAccountId === args.accountId ? "approved_by_source" : "pending";
				const invitationEvent = await this._pAppendEvent({
					client,
					campaignId: args.campaignId,
					actorAccountId: args.accountId,
					type: "character.multi_operation.target_requested",
					aggregateType: "semantic_operation",
					aggregateId: operationId,
					visibility: "explicit_accounts",
					visibleAccountIds: getMultiTargetLegAudience({
						sourceOwnerAccountId: args.accountId,
						targetOwnerAccountId: target.ownerAccountId,
						dmAccountIds,
					}),
					payload: {
						operationId,
						invitationId,
						status: responseState,
						effectDisplaySnapshot: operation.effectDisplaySnapshot,
						targetDisplaySnapshot: derivedTarget.targetDisplaySnapshot,
						presentation: getMultiTargetInvitationPresentation({
							operation,
							target: {
								targetRef: target.targetRef,
								targetOwnerAccountIdAtProposal: target.ownerAccountId,
								targetDisplaySnapshot: derivedTarget.targetDisplaySnapshot,
								operation: derivedTarget.operation,
							},
							currentCharacter: target,
							accountId: args.accountId,
							role: membership.role,
						}),
						collectionClosesAt: operation.collectionClosesAt,
					},
				});
				const targetResult = await client.query(`
					INSERT INTO hub.semantic_operation_targets (
						operation_id, target_character_id, campaign_id, invitation_id, ordinal,
						target_ref, target_owner_account_id_at_proposal, target_display_snapshot,
						target_operation, rules_version_id, target_revision_observed,
						collection_closes_at, response_state, response_actor_account_id,
						responded_at, invitation_event_id
					) VALUES (
						$1, $2, $3, $4, $5, $6, $7, $8::jsonb,
						$9::jsonb, $10, $11, $12, $13, $14, $15, $16
					)
					RETURNING *
				`, [
					operationId,
					target.id,
					args.campaignId,
					invitationId,
					index + 1,
					target.targetRef,
					target.ownerAccountId,
					JSON.stringify(derivedTarget.targetDisplaySnapshot),
					JSON.stringify(derivedTarget.operation),
					rulesPin.rulesVersionId,
					target.revision,
					operation.collectionClosesAt,
					responseState,
					responseState === "approved_by_source" ? args.accountId : null,
					responseState === "approved_by_source" ? deadlines.created_at : null,
					invitationEvent.id,
				]);
				targetRows.push({
					...this._getMultiTargetTarget(targetResult.rows[0]),
					currentCharacter: target,
				});
				eventIds.push(invitationEvent.id);
			}
			await client.query(`
				INSERT INTO hub.semantic_multi_target_usage (singleton, first_used_at, first_operation_id)
				VALUES (true, now(), $1)
				ON CONFLICT (singleton) DO NOTHING
			`, [operationId]);
			await client.query(`
				UPDATE hub.campaigns
				SET multi_target_first_used_at = COALESCE(multi_target_first_used_at, now()),
					multi_target_first_operation_id = COALESCE(multi_target_first_operation_id, $2),
					updated_at = now()
				WHERE id = $1
			`, [args.campaignId, operationId]);
			await this._pAppendAudit({
				client,
				campaignId: args.campaignId,
				actorAccountId: args.accountId,
				action: "character.multi_operation.proposed",
				targetType: "semantic_operation",
				targetId: operationId,
				details: {
					contractVersion: MULTI_TARGET_OPERATIONS_CONTRACT_VERSION,
					candidateCount: targets.length,
					templateRegistryVersion: MULTI_TARGET_OPERATIONS_TEMPLATE_REGISTRY_VERSION,
				},
			});
			const readyEvent = await this._pRefreshMultiTargetReadiness({
				client,
				operation,
				targets: targetRows,
				actorAccountId: args.accountId,
				dmAccountIds,
			});
			if (readyEvent) eventIds.push(readyEvent.id);
			const response = {
				operation: this._getMultiTargetOperationView({
					operation,
					targets: targetRows,
					accountId: args.accountId,
					role: membership.role,
				}),
				eventIds,
			};
			await this._pSaveSemanticCommand({
				client,
				accountId: args.accountId,
				commandId: args.commandId,
				operationId,
				commandType: "create_multi_target_proposal",
				idempotencyKey: args.idempotencyKey,
				response,
				eventIds,
			});
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pRespondMultiTargetInvitation (args) {
		assertMultiTargetProtocol(args);
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const prior = await this._pLockSemanticCommand({
				client,
				accountId: args.accountId,
				commandId: args.commandId,
				idempotencyKey: args.idempotencyKey,
				isLockRow: false,
			});
			await this._pAssertSemanticSession({
				client,
				accountId: args.accountId,
				sessionId: args.sessionId,
			});
			if (prior) {
				const response = await this._pProjectMultiTargetCommandResponse({
					client,
					response: prior,
					accountId: args.accountId,
					campaignId: args.campaignId,
				});
				await client.query("COMMIT");
				return response;
			}
			if (!["approve", "reject"].includes(args.decision)) {
				throw new HubStoreError("INVALID_REQUEST", `The response decision is invalid.`, {status: 400});
			}
			await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 6))`, [args.campaignId]);
			const campaign = await client.query(`
				SELECT id
				FROM hub.campaigns
				WHERE id = $1 AND status <> 'deleting'
				FOR UPDATE
			`, [args.campaignId]);
			if (!campaign.rowCount) throw new HubStoreError("ACTION_NOT_FOUND", `Invitation was not found.`, {status: 404});
			const operationResult = await client.query(`
				SELECT *
				FROM hub.semantic_operations
				WHERE campaign_id = $1 AND id = $2 AND target_set_version = 1
				FOR UPDATE
			`, [args.campaignId, args.operationId]);
			if (!operationResult.rowCount) throw new HubStoreError("ACTION_NOT_FOUND", `Invitation was not found.`, {status: 404});
			const operation = this._getSemanticOperation(operationResult.rows[0]);
			const targets = await this._pGetMultiTargetTargets({
				client,
				operationId: operation.id,
				isForUpdate: true,
				isIncludeLegEventSequence: true,
			});
			const target = targets.find(it => it.invitationId === args.invitationId);
			if (!target) throw new HubStoreError("ACTION_NOT_FOUND", `Invitation was not found.`, {status: 404});
			const memberships = await this._pLockSemanticMemberships({
				client,
				campaignId: args.campaignId,
				accountIds: [
					args.accountId,
					operation.originActorAccountId,
					...targets.map(it => it.targetOwnerAccountIdAtProposal),
				],
			});
			const membership = memberships.get(args.accountId);
			if (!membership || membership.status !== "active" || !["dm", "co_dm", "player"].includes(membership.role)) {
				throw new HubStoreError("ACTION_NOT_FOUND", `Invitation was not found.`, {status: 404});
			}
			const dmAccountIds = await this._pGetSemanticDmAccountIds({client, campaignId: args.campaignId});
			const elapsedEventIds = await this._pTerminalizeElapsedMultiTarget({
				client,
				operation,
				targets,
				dmAccountIds,
			});
			const isDm = ["dm", "co_dm"].includes(membership.role);
			const isOwner = target.targetOwnerAccountIdAtProposal === args.accountId;
			if (!isOwner && !isDm) throw new HubStoreError("ACTION_NOT_FOUND", `Invitation was not found.`, {status: 404});
			if (args.decision === "approve" && (!isOwner || membership.role !== "player")) {
				throw new HubStoreError("OPERATION_FORBIDDEN", `Only the target owner may approve.`, {status: 403});
			}
			if (target.responseState !== "pending") {
				const finalization = await this._pGetMultiTargetFinalization({
					client,
					operationId: operation.id,
					isIncludeSourceEventSequence: true,
				});
				const operationView = this._getMultiTargetOperationView({
					operation,
					targets,
					finalization,
					accountId: args.accountId,
					role: membership.role,
				});
				const response = {
					operation: operationView,
					invitation: operationView.targets.find(it => it.invitationId === args.invitationId),
					eventIds: [...new Set([
						...elapsedEventIds,
						target.responseEventId,
					].filter(Boolean))],
				};
				await this._pSaveSemanticCommand({
					client,
					accountId: args.accountId,
					commandId: args.commandId,
					operationId: operation.id,
					commandType: "respond_multi_target",
					idempotencyKey: args.idempotencyKey,
					response,
					eventIds: response.eventIds,
					invitationId: args.invitationId,
				});
				await client.query("COMMIT");
				return response;
			}

			target.responseState = args.decision === "approve" ? "approved" : "rejected";
			target.responseActorAccountId = args.accountId;
			target.responseCommandId = args.commandId;
			target.respondedAt = (await client.query(`SELECT now() AS now`)).rows[0].now;
			const responseEvent = await this._pAppendEvent({
				client,
				campaignId: args.campaignId,
				actorAccountId: args.accountId,
				type: "character.multi_operation.target_responded",
				aggregateType: "semantic_operation",
				aggregateId: operation.id,
				visibility: "explicit_accounts",
				visibleAccountIds: getMultiTargetLegAudience({
					sourceOwnerAccountId: operation.originActorAccountId,
					targetOwnerAccountId: target.targetOwnerAccountIdAtProposal,
					dmAccountIds,
				}),
				payload: {
					operationId: operation.id,
					invitationId: target.invitationId,
					status: target.responseState,
				},
			});
			target.responseEventId = responseEvent.id;
			const readyEvent = await this._pRefreshMultiTargetReadiness({
				client,
				operation,
				targets,
				actorAccountId: args.accountId,
				dmAccountIds,
			});
			await this._pAppendAudit({
				client,
				campaignId: args.campaignId,
				actorAccountId: args.accountId,
				action: `character.multi_operation.${target.responseState}`,
				targetType: "semantic_operation",
				targetId: operation.id,
			});
			const eventIds = [responseEvent.id, readyEvent?.id].filter(Boolean);
			const operationView = this._getMultiTargetOperationView({
				operation,
				targets,
				accountId: args.accountId,
				role: membership.role,
			});
			const response = {
				operation: operationView,
				invitation: operationView.targets.find(it => it.invitationId === args.invitationId),
				eventIds,
			};
			await this._pSaveSemanticCommand({
				client,
				accountId: args.accountId,
				commandId: args.commandId,
				operationId: operation.id,
				commandType: "respond_multi_target",
				idempotencyKey: args.idempotencyKey,
				response,
				eventIds,
				invitationId: args.invitationId,
			});
			await client.query(`
				UPDATE hub.semantic_operation_targets
				SET response_state = $3,
					response_actor_account_id = $4,
					response_command_id = $5,
					responded_at = $6,
					response_event_id = $7,
					updated_at = now()
				WHERE operation_id = $1 AND target_character_id = $2 AND response_state = 'pending'
			`, [
				operation.id,
				target.targetCharacterId,
				target.responseState,
				args.accountId,
				args.commandId,
				target.respondedAt,
				responseEvent.id,
			]);
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pFinalizeMultiTargetOperation (args) {
		assertMultiTargetProtocol(args);
		const orderedSelection = assertUniqueSelection(args.selectedInvitationIds);
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const prior = await this._pLockSemanticCommand({
				client,
				accountId: args.accountId,
				commandId: args.commandId,
				idempotencyKey: args.idempotencyKey,
				isLockRow: false,
			});
			await this._pAssertSemanticSession({
				client,
				accountId: args.accountId,
				sessionId: args.sessionId,
			});
			if (prior) {
				const response = await this._pProjectMultiTargetCommandResponse({
					client,
					response: prior,
					accountId: args.accountId,
					campaignId: args.campaignId,
				});
				await client.query("COMMIT");
				return response;
			}
			await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 6))`, [args.campaignId]);
			const campaignResult = await client.query(`
				SELECT *
				FROM hub.campaigns
				WHERE id = $1 AND status <> 'deleting'
				FOR UPDATE
			`, [args.campaignId]);
			if (!campaignResult.rowCount) throw new HubStoreError("ACTION_NOT_FOUND", `Operation was not found.`, {status: 404});
			const operationResult = await client.query(`
				SELECT *
				FROM hub.semantic_operations
				WHERE campaign_id = $1 AND id = $2 AND target_set_version = 1
				FOR UPDATE
			`, [args.campaignId, args.operationId]);
			if (!operationResult.rowCount) throw new HubStoreError("ACTION_NOT_FOUND", `Operation was not found.`, {status: 404});
			const operation = this._getSemanticOperation(operationResult.rows[0]);
			const targets = await this._pGetMultiTargetTargets({
				client,
				operationId: operation.id,
				isForUpdate: true,
			});
			const memberships = await this._pLockSemanticMemberships({
				client,
				campaignId: args.campaignId,
				accountIds: [
					args.accountId,
					operation.originActorAccountId,
					...targets.map(target => target.targetOwnerAccountIdAtProposal),
				],
			});
			const membership = memberships.get(args.accountId);
			if (
				!membership
				|| membership.status !== "active"
				|| membership.role !== "player"
				|| operation.originActorAccountId !== args.accountId
			) throw new HubStoreError("ACTION_NOT_FOUND", `Operation was not found.`, {status: 404});
			const dmAccountIds = await this._pGetSemanticDmAccountIds({client, campaignId: args.campaignId});
			const elapsedEventIds = await this._pTerminalizeElapsedMultiTarget({
				client,
				operation,
				targets,
				dmAccountIds,
			});
			if (
				operation.status === "collecting_responses"
				&& isMultiTargetFinalizable({status: operation.status, targets})
			) {
				// Finalizing early closes collection with the same expired-leg and readiness transitions as the deadline.
				elapsedEventIds.push(...await this._pTerminalizeElapsedMultiTarget({
					client,
					operation,
					targets,
					dmAccountIds,
					isCloseCollection: true,
				}));
			}
			if (operation.status !== "awaiting_source_selection") {
				if (!isMultiTargetLiveStatus(operation.status)) {
					const finalization = await this._pGetMultiTargetFinalization({
						client,
						operationId: operation.id,
						isIncludeSourceEventSequence: true,
					});
					const response = {
						operation: this._getMultiTargetOperationView({
							operation,
							targets,
							finalization,
							accountId: args.accountId,
							role: membership.role,
						}),
						eventIds: [...new Set([
							...elapsedEventIds,
							operation.sourceCostEventId,
							operation.terminalEventId,
							operation.finalizedEventId,
						].filter(Boolean))],
					};
					await this._pSaveSemanticCommand({
						client,
						accountId: args.accountId,
						commandId: args.commandId,
						operationId: operation.id,
						commandType: "finalize_multi_target",
						idempotencyKey: args.idempotencyKey,
						response,
						eventIds: response.eventIds,
					});
					await client.query("COMMIT");
					return response;
				}
				throw new HubStoreError("COLLECTION_NOT_READY", `The operation is still collecting responses.`, {status: 409});
			}
			const selectedTargets = orderedSelection.map(invitationId =>
				targets.find(target => target.invitationId === invitationId),
			);
			if (
				selectedTargets.some(target => !target)
				|| selectedTargets.some(target => !["approved", "approved_by_source"].includes(target.responseState))
			) throw new HubStoreError("FINALIZATION_SELECTION_INVALID", `The final selection is invalid.`, {status: 409});

			const eventIds = [...elapsedEventIds];
			let finalization;
			if (!orderedSelection.length) {
				for (const target of targets) {
					if (!["approved", "approved_by_source"].includes(target.responseState)) continue;
					target.responseState = "declined";
					target.selectionState = "declined";
					const declinedEvent = await this._pAppendEvent({
						client,
						campaignId: args.campaignId,
						actorAccountId: args.accountId,
						type: "character.multi_operation.target_responded",
						aggregateType: "semantic_operation",
						aggregateId: operation.id,
						visibility: "explicit_accounts",
						visibleAccountIds: getMultiTargetLegAudience({
							sourceOwnerAccountId: args.accountId,
							targetOwnerAccountId: target.targetOwnerAccountIdAtProposal,
							dmAccountIds,
						}),
						payload: {
							operationId: operation.id,
							invitationId: target.invitationId,
							status: "declined",
						},
					});
					eventIds.push(declinedEvent.id);
					await client.query(`
						UPDATE hub.semantic_operation_targets
						SET response_state = 'declined',
							selection_state = 'declined',
							responded_at = COALESCE(responded_at, now()),
							response_event_id = $3,
							updated_at = now()
						WHERE operation_id = $1 AND target_character_id = $2
					`, [operation.id, target.targetCharacterId, declinedEvent.id]);
				}
				const terminal = await this._pAppendEvent({
					client,
					campaignId: args.campaignId,
					actorAccountId: args.accountId,
					type: "character.multi_operation.cancelled",
					aggregateType: "semantic_operation",
					aggregateId: operation.id,
					visibility: "explicit_accounts",
					visibleAccountIds: getMultiTargetSourceAudience({
						sourceOwnerAccountId: args.accountId,
						dmAccountIds,
					}),
					payload: {operationId: operation.id, status: "cancelled", reason: "empty_selection"},
				});
				eventIds.push(terminal.id);
				const updated = await client.query(`
					UPDATE hub.semantic_operations
					SET status = 'cancelled',
						terminal_reason = 'empty_selection',
						terminal_event_id = $2,
						resolved_at = now(),
						updated_at = now()
					WHERE id = $1
					RETURNING *
				`, [operation.id, terminal.id]);
				Object.assign(operation, this._getSemanticOperation(updated.rows[0]));
				finalization = {
					operationId: operation.id,
					commandId: args.commandId,
					actorAccountId: args.accountId,
					selectedInvitationIds: [],
					resultStatus: "cancelled",
					result: {status: "cancelled"},
					terminalEventId: terminal.id,
				};
			} else {
				const characterIds = [...new Set([
					operation.sourceCharacterId,
					...selectedTargets.map(target => target.targetCharacterId),
				])].sort();
				for (const characterId of characterIds) {
					await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 2))`, [characterId]);
				}
				const charactersResult = await client.query(`
					SELECT *
					FROM hub.characters
					WHERE campaign_id = $1 AND status = 'active' AND id = ANY($2::uuid[])
					ORDER BY id
					FOR UPDATE
				`, [args.campaignId, characterIds]);
				await client.query(`
					SELECT character_id
					FROM hub.character_leases
					WHERE character_id = ANY($1::uuid[])
					ORDER BY character_id
					FOR UPDATE
				`, [characterIds]);
				const charactersById = new Map(charactersResult.rows.map(row => [row.id, getCharacter(row)]));
				const source = charactersById.get(operation.sourceCharacterId);
				const selectedCharacters = selectedTargets.map(target => charactersById.get(target.targetCharacterId));
				let privateFailureCode = null;
				if (
					!source
					|| source.ownerAccountId !== args.accountId
				) privateFailureCode = "SOURCE_COST_UNAVAILABLE";
				if (
					selectedCharacters.some(character => !character)
					|| selectedTargets.some((target, index) => (
						selectedCharacters[index]?.targetRef !== target.targetRef
						|| selectedCharacters[index]?.ownerAccountId !== target.targetOwnerAccountIdAtProposal
						|| memberships.get(target.targetOwnerAccountIdAtProposal)?.status !== "active"
						|| memberships.get(target.targetOwnerAccountIdAtProposal)?.role !== "player"
					))
				) throw new HubStoreError("FINALIZATION_SELECTION_INVALID", `The final selection is invalid.`, {status: 409});
				if (!privateFailureCode && operation.sourceCostInvalidated) {
					privateFailureCode = "SOURCE_COST_UNAVAILABLE";
				}
				if (!privateFailureCode) {
					for (const character of selectedCharacters) {
						try {
							this._assertTargetable({
								character,
								accountId: args.accountId,
								role: membership.role,
							});
						} catch {
							throw new HubStoreError("FINALIZATION_SELECTION_INVALID", `The final selection is invalid.`, {status: 409});
						}
					}
				}
				const context = (await client.query(`
					SELECT
						r.id AS rules_id,
						r.version AS rules_version,
						r.schema_version AS rules_schema_version,
						r.rules,
						b.id AS brew_id,
						b.version AS brew_version,
						b.content_hash
					FROM hub.campaigns c
					LEFT JOIN hub.rules_versions r ON r.id = c.active_rules_version_id
					LEFT JOIN hub.brew_bundle_versions b ON b.id = c.active_brew_bundle_version_id
					WHERE c.id = $1
				`, [args.campaignId])).rows[0];
				const currentPin = getPeerSourceCostsRulesPin({
					rulesVersion: context.rules_id
						? {
							id: context.rules_id,
							version: Number(context.rules_version),
							schemaVersion: Number(context.rules_schema_version),
						}
						: null,
					brewBundle: context.brew_id
						? {
							id: context.brew_id,
							version: Number(context.brew_version),
							contentHash: context.content_hash,
						}
						: null,
				});
				if (
					!privateFailureCode
					&& (
						!this._isMultiTargetOperationsEnabled(args.campaignId)
						|| !isRulesVersionPeerTargetingEnabled(context.rules_id
							? {schemaVersion: context.rules_schema_version, rules: context.rules}
							: null)
						|| operation.templateRegistryVersion !== MULTI_TARGET_OPERATIONS_TEMPLATE_REGISTRY_VERSION
						|| !isCanonicalEqual(operation.rulesPin, currentPin)
					)
				) privateFailureCode = "POLICY_VERSION_STALE";
				let derived;
				if (!privateFailureCode) {
					try {
						derived = this._semanticOperationRegistry.deriveMultiTarget({
							sourceCharacter: source,
							targetCharacters: selectedCharacters,
							targetRefs: selectedTargets.map(target => target.targetRef),
							sourceEntity: operation.sourceEntity,
							effectTemplateId: operation.effectTemplateId,
							choice: operation.choice,
							sourceProfile: computePeerProfile({character: source}),
							targetProfiles: selectedCharacters.map(character => computePeerProfile({character})),
							operationId: operation.id,
							effectResolutionSeed: operation.effectResolutionSeed,
						});
					} catch (error) {
						privateFailureCode = getPrivateAcceptanceFailureCode(error);
						if (!privateFailureCode) throw error;
					}
				}
				if (
					!privateFailureCode
					&& (
						!isCanonicalEqual(derived.sourceCost, operation.sourceCost)
						|| !isCanonicalEqual(derived.sourceEntity, operation.sourceEntity)
						|| derived.effectTemplateId !== operation.effectTemplateId
						|| !isCanonicalEqual(derived.choice, operation.choice)
						|| derived.targets.some((derivedTarget, index) =>
							!isCanonicalEqual(derivedTarget.operation, selectedTargets[index].operation))
					)
				) privateFailureCode = "SOURCE_COST_UNAVAILABLE";
				const nextDataByCharacterId = new Map();
				const legResults = [];
				if (!privateFailureCode) {
					try {
						nextDataByCharacterId.set(
							source.id,
							applySourceCost({data: source.data, sourceCost: operation.sourceCost}).data,
						);
						for (let index = 0; index < selectedTargets.length; ++index) {
							const target = selectedTargets[index];
							const character = selectedCharacters[index];
							const baseData = nextDataByCharacterId.get(character.id) ?? character.data;
							const result = applySemanticOperationWithResult({
								data: baseData,
								operation: target.operation,
							});
							if (!result.changed && !operation.allowTargetNoOp) {
								throw new HubStoreError("TARGET_EFFECT_UNAVAILABLE", `The target effect is unavailable.`, {status: 409});
							}
							if (result.changed) nextDataByCharacterId.set(character.id, result.data);
							legResults.push({
								target,
								character,
								changed: result.changed,
								legId: crypto.randomUUID(),
							});
						}
						for (const data of nextDataByCharacterId.values()) validateCloudCharacterData(data);
					} catch (error) {
						privateFailureCode = getPrivateAcceptanceFailureCode(error, {leg: "target"});
						if (!privateFailureCode) throw error;
					}
				}
				if (privateFailureCode) {
					const terminal = await this._pAppendEvent({
						client,
						campaignId: args.campaignId,
						actorAccountId: args.accountId,
						type: "character.multi_operation.failed",
						aggregateType: "semantic_operation",
						aggregateId: operation.id,
						visibility: "explicit_accounts",
						visibleAccountIds: getMultiTargetSourceAudience({
							sourceOwnerAccountId: args.accountId,
							dmAccountIds,
						}),
						payload: {operationId: operation.id, status: "failed", reason: "unavailable"},
					});
					eventIds.push(terminal.id);
					const updated = await client.query(`
						UPDATE hub.semantic_operations
						SET status = 'failed',
							terminal_reason = 'unavailable',
							terminal_event_id = $2,
							private_failure_code = $3,
							resolved_at = now(),
							updated_at = now()
						WHERE id = $1
						RETURNING *
					`, [operation.id, terminal.id, privateFailureCode]);
					Object.assign(operation, this._getSemanticOperation(updated.rows[0]));
					finalization = {
						operationId: operation.id,
						commandId: args.commandId,
						actorAccountId: args.accountId,
						selectedInvitationIds: orderedSelection,
						resultStatus: "failed",
						result: {status: "failed"},
						terminalEventId: terminal.id,
					};
				} else {
					const now = (await client.query(`SELECT now() AS now`)).rows[0].now;
					for (const target of targets) {
						const selectedIndex = selectedTargets.indexOf(target);
						if (selectedIndex === -1) {
							if (["approved", "approved_by_source"].includes(target.responseState)) {
								target.responseState = "declined";
								target.selectionState = "declined";
								await client.query(`
									UPDATE hub.semantic_operation_targets
									SET response_state = 'declined',
										selection_state = 'declined',
										responded_at = COALESCE(responded_at, $3),
										updated_at = now()
									WHERE operation_id = $1 AND target_character_id = $2
								`, [operation.id, target.targetCharacterId, now]);
							}
							continue;
						}
						target.selectionState = "selected";
						target.selectionIndex = selectedIndex + 1;
						target.selectedAt = now;
						await client.query(`
							UPDATE hub.semantic_operation_targets
							SET selection_state = 'selected',
								selection_index = $3,
								selected_at = $4,
								updated_at = now()
							WHERE operation_id = $1 AND target_character_id = $2
						`, [operation.id, target.targetCharacterId, selectedIndex + 1, now]);
					}

					const updatedCharacters = new Map();
					for (const [index, characterId] of [...nextDataByCharacterId.keys()].sort().entries()) {
						const updated = await client.query(`
							UPDATE hub.characters
							SET data = $2::jsonb, revision = revision + 1, updated_at = now()
							WHERE id = $1
							RETURNING *
						`, [characterId, JSON.stringify(nextDataByCharacterId.get(characterId))]);
						updatedCharacters.set(characterId, getCharacter(updated.rows[0]));
						this._injectTestMultiTargetFault({
							stage: "character-write",
							operation,
							details: {index, characterId},
						});
					}
					const sourceNxt = updatedCharacters.get(source.id) || source;
					const sourceIsSelected = selectedTargets.some(target => target.targetCharacterId === source.id);
					const sourceSelectedLeg = sourceIsSelected
						? legResults.find(result => result.target.targetCharacterId === source.id)
						: null;
					const sourceEvent = await this._pAppendEvent({
						client,
						campaignId: args.campaignId,
						actorAccountId: args.accountId,
						type: sourceIsSelected
							? "character.multi_operation.target_applied"
							: "character.multi_operation.source_cost_consumed",
						aggregateType: "character",
						aggregateId: source.id,
						aggregateRevision: sourceNxt.revision,
						visibility: "explicit_accounts",
						visibleAccountIds: getMultiTargetSourceAudience({
							sourceOwnerAccountId: args.accountId,
							dmAccountIds,
						}),
						payload: {
							operationId: operation.id,
							operationLegKey: `${operation.id}/${sourceIsSelected ? "combined" : "source"}`,
							_sourceOwnerAccountId: args.accountId,
							_targetOwnerAccountId: source.ownerAccountId,
							leg: sourceIsSelected ? "combined" : "source",
							sourceCost: operation.sourceCost,
							resultingSourceCharacterRevision: sourceNxt.revision,
							...(sourceSelectedLeg
								? {
									invitationId: sourceSelectedLeg.target.invitationId,
									legId: sourceSelectedLeg.legId,
									operation: sourceSelectedLeg.target.operation,
									resultingCharacterRevision: sourceNxt.revision,
									changed: sourceSelectedLeg.changed,
								}
								: {}),
						},
					});
					eventIds.push(sourceEvent.id);
					await client.query(`UPDATE hub.characters SET operation_watermark = $2 WHERE id = $1`, [source.id, sourceEvent.sequence]);
					sourceNxt.operationWatermark = sourceEvent.sequence;
					this._injectTestMultiTargetFault({stage: "source-event", operation});
					const legResultByTargetId = new Map(
						legResults.map(result => [result.target.targetCharacterId, result]),
					);
					for (const target of targets.sort((left, right) => left.ordinal - right.ordinal)) {
						const result = legResultByTargetId.get(target.targetCharacterId);
						if (!result) {
							if (target.responseState !== "declined") continue;
							const declinedEvent = await this._pAppendEvent({
								client,
								campaignId: args.campaignId,
								actorAccountId: args.accountId,
								type: "character.multi_operation.target_responded",
								aggregateType: "semantic_operation",
								aggregateId: operation.id,
								visibility: "explicit_accounts",
								visibleAccountIds: getMultiTargetLegAudience({
									sourceOwnerAccountId: args.accountId,
									targetOwnerAccountId: target.targetOwnerAccountIdAtProposal,
									dmAccountIds,
								}),
								payload: {
									operationId: operation.id,
									invitationId: target.invitationId,
									status: "declined",
								},
							});
							target.responseEventId = declinedEvent.id;
							eventIds.push(declinedEvent.id);
							await client.query(`
								UPDATE hub.semantic_operation_targets
								SET response_event_id = $3, updated_at = now()
								WHERE operation_id = $1 AND target_character_id = $2
							`, [operation.id, target.targetCharacterId, declinedEvent.id]);
							continue;
						}
						const characterNxt = updatedCharacters.get(result.character.id) || result.character;
						const isCombined = result.character.id === source.id;
						let event = sourceEvent;
						if (!isCombined) {
							event = await this._pAppendEvent({
								client,
								campaignId: args.campaignId,
								actorAccountId: args.accountId,
								type: "character.multi_operation.target_applied",
								aggregateType: "character",
								aggregateId: result.character.id,
								aggregateRevision: result.changed ? characterNxt.revision : null,
								visibility: "explicit_accounts",
								visibleAccountIds: getMultiTargetLegAudience({
									sourceOwnerAccountId: args.accountId,
									targetOwnerAccountId: result.target.targetOwnerAccountIdAtProposal,
									dmAccountIds,
								}),
								payload: {
									operationId: operation.id,
									_sourceOwnerAccountId: args.accountId,
									_targetOwnerAccountId: result.target.targetOwnerAccountIdAtProposal,
									invitationId: result.target.invitationId,
									legId: result.legId,
									leg: "target",
									operation: result.target.operation,
									...(result.changed ? {resultingCharacterRevision: characterNxt.revision} : {}),
									changed: result.changed,
								},
							});
							eventIds.push(event.id);
							if (result.changed) {
								await client.query(`
									UPDATE hub.characters
									SET operation_watermark = $2
									WHERE id = $1
								`, [result.character.id, event.sequence]);
								characterNxt.operationWatermark = event.sequence;
							}
							this._injectTestMultiTargetFault({
								stage: "target-event",
								operation,
								details: {ordinal: result.target.ordinal},
							});
						}
						result.target.selectionState = "applied";
						result.target.changed = result.changed;
						result.target.resultingCharacterRevision = isCombined || result.changed
							? characterNxt.revision
							: null;
						result.target.legId = result.legId;
						result.target.legKind = isCombined ? "combined" : "target";
						result.target.legEventId = event.id;
						result.target.legEventSequence = event.sequence;
						await client.query(`
							UPDATE hub.semantic_operation_targets
							SET selection_state = 'applied',
								leg_id = $3,
								leg_kind = $4,
								leg_event_id = $5,
								changed = $6,
								resulting_character_revision = $7,
								applied_at = $8,
								updated_at = now()
							WHERE operation_id = $1 AND target_character_id = $2
						`, [
							operation.id,
							result.target.targetCharacterId,
							result.legId,
							result.target.legKind,
							event.id,
							result.changed,
							result.target.resultingCharacterRevision,
							now,
						]);
					}
					const finalizedEvent = await this._pAppendEvent({
						client,
						campaignId: args.campaignId,
						actorAccountId: args.accountId,
						type: "character.multi_operation.finalized",
						aggregateType: "semantic_operation",
						aggregateId: operation.id,
						visibility: "explicit_accounts",
						visibleAccountIds: getMultiTargetSourceAudience({
							sourceOwnerAccountId: args.accountId,
							dmAccountIds,
						}),
						payload: {
							operationId: operation.id,
							status: "applied",
							selectedCount: selectedTargets.length,
							sourceEventId: sourceEvent.id,
						},
					});
					eventIds.push(finalizedEvent.id);
					const invalidationAudience = new Set();
					const allMemberships = (await client.query(`
						SELECT account_id, role
						FROM hub.memberships
						WHERE campaign_id = $1 AND status = 'active'
					`, [args.campaignId])).rows;
					for (const characterId of [...nextDataByCharacterId.keys()].sort()) {
						const character = updatedCharacters.get(characterId);
						for (const candidate of allMemberships) {
							if (canViewSharedCharacterProjection({
								character,
								accountId: candidate.account_id,
								role: candidate.role,
							})) invalidationAudience.add(candidate.account_id);
						}
					}
					if (invalidationAudience.size) {
						const invalidation = await this._pAppendEvent({
							client,
							campaignId: args.campaignId,
							actorAccountId: args.accountId,
							type: "character.projection.invalidated",
							aggregateType: "campaign",
							aggregateId: args.campaignId,
							visibility: "explicit_accounts",
							visibleAccountIds: [...invalidationAudience].sort(),
							payload: {},
						});
						eventIds.push(invalidation.id);
						this._injectTestMultiTargetFault({stage: "projection-invalidation", operation});
					}
					const updated = await client.query(`
						UPDATE hub.semantic_operations
						SET status = 'applied',
							resulting_source_character_revision = $2,
							source_cost_event_id = $3,
							finalized_event_id = $4,
							private_failure_code = NULL,
							resolved_at = now(),
							updated_at = now()
						WHERE id = $1
						RETURNING *
					`, [operation.id, sourceNxt.revision, sourceEvent.id, finalizedEvent.id]);
					Object.assign(operation, this._getSemanticOperation(updated.rows[0]));
					finalization = {
						operationId: operation.id,
						commandId: args.commandId,
						actorAccountId: args.accountId,
						selectedInvitationIds: orderedSelection,
						resultStatus: "applied",
						result: {status: "applied"},
						sourceLegEventId: sourceEvent.id,
						sourceLegEventSequence: sourceEvent.sequence,
					};
				}
			}

			await this._pAppendAudit({
				client,
				campaignId: args.campaignId,
				actorAccountId: args.accountId,
				action: `character.multi_operation.${operation.status}`,
				targetType: "semantic_operation",
				targetId: operation.id,
				details: {
					selectedCount: orderedSelection.length,
					contractVersion: MULTI_TARGET_OPERATIONS_CONTRACT_VERSION,
				},
			});
			this._injectTestMultiTargetFault({stage: "audit", operation});
			const response = {
				operation: this._getMultiTargetOperationView({
					operation,
					targets,
					finalization,
					accountId: args.accountId,
					role: membership.role,
				}),
				eventIds,
			};
			await this._pSaveSemanticCommand({
				client,
				accountId: args.accountId,
				commandId: args.commandId,
				operationId: operation.id,
				commandType: "finalize_multi_target",
				idempotencyKey: args.idempotencyKey,
				response,
				eventIds,
			});
			await client.query(`
				INSERT INTO hub.semantic_operation_finalizations (
					operation_id, campaign_id, command_id, actor_account_id,
					selected_invitation_ids, terminal_status, result,
					source_event_id, terminal_event_id
				) VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7::jsonb, $8, $9)
			`, [
				operation.id,
				args.campaignId,
				args.commandId,
				args.accountId,
				JSON.stringify(finalization.selectedInvitationIds),
				finalization.resultStatus,
				JSON.stringify(finalization.result),
				finalization.sourceLegEventId || null,
				finalization.terminalEventId || null,
			]);
			this._injectTestMultiTargetFault({stage: "receipt", operation});
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pCancelMultiTargetOperation (args) {
		assertMultiTargetProtocol(args);
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const prior = await this._pLockSemanticCommand({
				client,
				accountId: args.accountId,
				commandId: args.commandId,
				idempotencyKey: args.idempotencyKey,
				isLockRow: false,
			});
			await this._pAssertSemanticSession({
				client,
				accountId: args.accountId,
				sessionId: args.sessionId,
			});
			if (prior) {
				const response = await this._pProjectMultiTargetCommandResponse({
					client,
					response: prior,
					accountId: args.accountId,
					campaignId: args.campaignId,
				});
				await client.query("COMMIT");
				return response;
			}
			await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 6))`, [args.campaignId]);
			await client.query(`SELECT id FROM hub.campaigns WHERE id = $1 AND status <> 'deleting' FOR UPDATE`, [args.campaignId]);
			const operationResult = await client.query(`
				SELECT *
				FROM hub.semantic_operations
				WHERE campaign_id = $1 AND id = $2 AND target_set_version = 1
				FOR UPDATE
			`, [args.campaignId, args.operationId]);
			if (!operationResult.rowCount) throw new HubStoreError("ACTION_NOT_FOUND", `Operation was not found.`, {status: 404});
			const operation = this._getSemanticOperation(operationResult.rows[0]);
			const targets = await this._pGetMultiTargetTargets({
				client,
				operationId: operation.id,
				isForUpdate: true,
			});
			const memberships = await this._pLockSemanticMemberships({
				client,
				campaignId: args.campaignId,
				accountIds: [args.accountId, operation.originActorAccountId],
			});
			const membership = memberships.get(args.accountId);
			const isDm = ["dm", "co_dm"].includes(membership?.role);
			if (
				!membership
				|| membership.status !== "active"
				|| (!isDm && operation.originActorAccountId !== args.accountId)
			) throw new HubStoreError("ACTION_NOT_FOUND", `Operation was not found.`, {status: 404});
			const dmAccountIds = await this._pGetSemanticDmAccountIds({client, campaignId: args.campaignId});
			const eventIds = await this._pTerminalizeElapsedMultiTarget({
				client,
				operation,
				targets,
				dmAccountIds,
			});
			if (isMultiTargetLiveStatus(operation.status)) {
				for (const target of targets) {
					if (!["pending", "approved", "approved_by_source"].includes(target.responseState)) continue;
					const isPending = target.responseState === "pending";
					target.responseState = isPending ? "revoked" : "declined";
					if (!isPending) target.selectionState = "declined";
					const targetEvent = await this._pAppendEvent({
						client,
						campaignId: args.campaignId,
						actorAccountId: args.accountId,
						type: "character.multi_operation.target_responded",
						aggregateType: "semantic_operation",
						aggregateId: operation.id,
						visibility: "explicit_accounts",
						visibleAccountIds: getMultiTargetLegAudience({
							sourceOwnerAccountId: operation.originActorAccountId,
							targetOwnerAccountId: target.targetOwnerAccountIdAtProposal,
							dmAccountIds,
						}),
						payload: {
							operationId: operation.id,
							invitationId: target.invitationId,
							status: target.responseState,
							reason: "unavailable",
						},
					});
					eventIds.push(targetEvent.id);
					await client.query(`
						UPDATE hub.semantic_operation_targets
						SET response_state = $3,
							selection_state = $4,
							responded_at = now(),
							lifecycle_invalidated_at = CASE WHEN $3 = 'revoked' THEN now() ELSE NULL END,
							revoke_reason = CASE WHEN $3 = 'revoked' THEN 'campaign_unavailable' ELSE NULL END,
							lifecycle_event_id = CASE WHEN $3 = 'revoked' THEN $5::uuid ELSE NULL END,
							response_event_id = CASE WHEN $3 = 'declined' THEN $5::uuid ELSE response_event_id END,
							updated_at = now()
						WHERE operation_id = $1 AND target_character_id = $2
					`, [
						operation.id,
						target.targetCharacterId,
						target.responseState,
						target.selectionState,
						targetEvent.id,
					]);
				}
				const terminalEvent = await this._pAppendEvent({
					client,
					campaignId: args.campaignId,
					actorAccountId: args.accountId,
					type: "character.multi_operation.cancelled",
					aggregateType: "semantic_operation",
					aggregateId: operation.id,
					visibility: "explicit_accounts",
					visibleAccountIds: getMultiTargetSourceAudience({
						sourceOwnerAccountId: operation.originActorAccountId,
						dmAccountIds,
					}),
					payload: {operationId: operation.id, status: "cancelled", reason: "unavailable"},
				});
				eventIds.push(terminalEvent.id);
				const updated = await client.query(`
					UPDATE hub.semantic_operations
					SET status = 'cancelled',
						terminal_reason = 'unavailable',
						terminal_event_id = $2,
						resolved_at = now(),
						updated_at = now()
					WHERE id = $1
					RETURNING *
				`, [operation.id, terminalEvent.id]);
				Object.assign(operation, this._getSemanticOperation(updated.rows[0]));
				await this._pAppendAudit({
					client,
					campaignId: args.campaignId,
					actorAccountId: args.accountId,
					action: "character.multi_operation.cancelled",
					targetType: "semantic_operation",
					targetId: operation.id,
				});
			}
			const response = {
				operation: this._getMultiTargetOperationView({
					operation,
					targets,
					accountId: args.accountId,
					role: membership.role,
				}),
				eventIds,
			};
			await this._pSaveSemanticCommand({
				client,
				accountId: args.accountId,
				commandId: args.commandId,
				operationId: operation.id,
				commandType: "cancel_multi_target",
				idempotencyKey: args.idempotencyKey,
				response,
				eventIds,
			});
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pListMultiTargetInbox ({
		accountId,
		campaignId,
		cursor = null,
		limit = MULTI_TARGET_PAGE_LIMIT,
		mode = MULTI_TARGET_INBOX_MODE_PENDING,
	}) {
		if (![MULTI_TARGET_INBOX_MODE_PENDING, MULTI_TARGET_INBOX_MODE_RECOVERY].includes(mode)) {
			throw new HubStoreError("INVALID_REQUEST", `The inbox mode is invalid.`, {status: 400});
		}
		const after = parseMultiTargetCursor(
			cursor,
			mode === MULTI_TARGET_INBOX_MODE_PENDING ? 3 : 4,
		);
		await this.pExpireMultiTargetOperations({limit: MULTI_TARGET_PAGE_LIMIT});
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			await client.query(`SELECT pg_advisory_xact_lock_shared(hashtextextended($1, 6))`, [campaignId]);
			const membership = await this._pGetMembershipForShare({
				client,
				accountId,
				campaignId,
				roles: ["dm", "co_dm", "player"],
			});
			const pageLimit = Math.min(limit, MULTI_TARGET_PAGE_LIMIT);
			const result = mode === MULTI_TARGET_INBOX_MODE_PENDING
				? await client.query(`
				SELECT target.*, operation.expires_at, operation.effect_display_snapshot,
					operation.source_display_snapshot, operation.updated_at AS operation_updated_at,
					operation.status AS operation_status, operation.origin_actor_account_id,
					event.sequence AS leg_event_sequence,
					to_jsonb(character.*) AS current_character
				FROM hub.semantic_operation_targets target
				JOIN hub.semantic_operations operation ON operation.id = target.operation_id
				LEFT JOIN hub.domain_events event
					ON event.id = target.leg_event_id AND event.campaign_id = target.campaign_id
				JOIN hub.characters character ON character.id = target.target_character_id
				WHERE target.campaign_id = $1
					AND target.response_state = 'pending'
					AND operation.status IN ('collecting_responses', 'awaiting_source_selection')
					AND ($2::boolean OR target.target_owner_account_id_at_proposal = $3)
					AND (
						$4::timestamptz IS NULL
						OR (target.collection_closes_at, target.operation_id, target.target_character_id)
							> ($4::timestamptz, $5::uuid, $6::uuid)
					)
				ORDER BY target.collection_closes_at, target.operation_id, target.target_character_id
				LIMIT $7
			`, [
					campaignId,
					["dm", "co_dm"].includes(membership.role),
					accountId,
					after?.[0] || null,
					after?.[1] || null,
					after?.[2] || null,
					pageLimit + 1,
				])
				: await client.query(`
				SELECT target.*, operation.expires_at, operation.effect_display_snapshot,
					operation.source_display_snapshot, operation.updated_at AS operation_updated_at,
					operation.status AS operation_status, operation.origin_actor_account_id,
					event.sequence AS leg_event_sequence,
					to_jsonb(character.*) AS current_character,
					CASE
						WHEN target.response_state = 'pending'
							AND operation.status IN ('collecting_responses', 'awaiting_source_selection')
						THEN 'pending'
						ELSE 'recent'
					END AS recovery_bucket,
					COALESCE(target.updated_at, target.responded_at, operation.updated_at) AS recovery_at,
					(extract(epoch FROM target.collection_closes_at) * 1000000)::bigint::text AS pending_cursor_us,
					(extract(epoch FROM COALESCE(target.updated_at, target.responded_at, operation.updated_at)) * 1000000)::bigint::text AS recovery_cursor_us
				FROM hub.semantic_operation_targets target
				JOIN hub.semantic_operations operation ON operation.id = target.operation_id
				LEFT JOIN hub.domain_events event
					ON event.id = target.leg_event_id AND event.campaign_id = target.campaign_id
				JOIN hub.characters character ON character.id = target.target_character_id
				WHERE target.campaign_id = $1
					AND ($2::boolean OR target.target_owner_account_id_at_proposal = $3)
					AND (
						(
							target.response_state = 'pending'
							AND operation.status IN ('collecting_responses', 'awaiting_source_selection')
						)
						OR (
							target.response_state <> 'pending'
							AND (
								operation.status IN ('collecting_responses', 'awaiting_source_selection')
								OR operation.resolved_at >= now() - ($4::integer * interval '1 day')
							)
						)
					)
					AND (
						$5::text IS NULL
						OR (
							$5::text = 'pending'
							AND (
								NOT (
									target.response_state = 'pending'
									AND operation.status IN ('collecting_responses', 'awaiting_source_selection')
								)
								OR (
									(extract(epoch FROM target.collection_closes_at) * 1000000)::bigint,
									target.operation_id,
									target.target_character_id
								) > ($6::bigint, $7::uuid, $8::uuid)
							)
						)
						OR (
							$5::text = 'recent'
							AND NOT (
								target.response_state = 'pending'
								AND operation.status IN ('collecting_responses', 'awaiting_source_selection')
							)
							AND (
								(extract(epoch FROM COALESCE(target.updated_at, target.responded_at, operation.updated_at)) * 1000000)::bigint < $6::bigint
								OR (
									(extract(epoch FROM COALESCE(target.updated_at, target.responded_at, operation.updated_at)) * 1000000)::bigint = $6::bigint
									AND (target.operation_id, target.target_character_id) > ($7::uuid, $8::uuid)
								)
							)
						)
					)
				ORDER BY
					CASE
						WHEN target.response_state = 'pending'
							AND operation.status IN ('collecting_responses', 'awaiting_source_selection')
						THEN 0
						ELSE 1
					END,
					CASE
						WHEN target.response_state = 'pending'
							AND operation.status IN ('collecting_responses', 'awaiting_source_selection')
						THEN target.collection_closes_at
					END ASC,
					CASE
						WHEN NOT (
							target.response_state = 'pending'
							AND operation.status IN ('collecting_responses', 'awaiting_source_selection')
						)
						THEN COALESCE(target.updated_at, target.responded_at, operation.updated_at)
					END DESC,
					target.operation_id,
					target.target_character_id
				LIMIT $9
			`, [
					campaignId,
					["dm", "co_dm"].includes(membership.role),
					accountId,
					MULTI_TARGET_TERMINAL_RETENTION_DAYS,
					after?.[0] || null,
					after?.[1] || null,
					after?.[2] || null,
					after?.[3] || null,
					pageLimit + 1,
				]);
			// The page is ordered by deadline or recency, so lock its characters separately in id order.
			const currentCharactersById = await this._pLockCharactersForShare({
				client,
				characterIds: result.rows.slice(0, pageLimit).map(row => row.target_character_id),
			});
			const rows = result.rows.slice(0, pageLimit).map(row => ({
				...row,
				current_character: currentCharactersById.get(row.target_character_id) ?? null,
			}));
			const response = {
				invitations: rows.map(row => {
					const target = {
						...this._getMultiTargetTarget(row),
						legEventSequence: row.leg_event_sequence == null ? null : Number(row.leg_event_sequence),
					};
					return {
						operationId: row.operation_id,
						operationStatus: row.operation_status,
						invitationId: row.invitation_id,
						status: row.response_state,
						collectionClosesAt: row.collection_closes_at,
						expiresAt: row.expires_at,
						presentation: getMultiTargetInvitationPresentation({
							operation: {
								id: row.operation_id,
								campaignId: row.campaign_id,
								originActorAccountId: row.origin_actor_account_id,
								sourceDisplaySnapshot: row.source_display_snapshot,
								effectDisplaySnapshot: row.effect_display_snapshot,
								expiresAt: row.expires_at,
							},
							target,
							currentCharacter: target.currentCharacter,
							accountId,
							role: membership.role,
						}),
						...(getMultiTargetOwnedTargetRef({
							operation: {
								campaignId: row.campaign_id,
								originActorAccountId: row.origin_actor_account_id,
							},
							target,
							currentCharacter: target.currentCharacter,
							accountId,
						}) ? {targetRef: target.targetRef} : {}),
						capabilities: {
							canApprove: row.response_state === "pending"
							&& row.target_owner_account_id_at_proposal === accountId,
							canReject: row.response_state === "pending",
						},
						...(target.selectionState === "applied"
							? {result: getMultiTargetTargetResult(target)}
							: {}),
					};
				}),
				nextCursor: result.rows.length > pageLimit && rows.length
					? getMultiTargetCursor(mode === MULTI_TARGET_INBOX_MODE_PENDING
						? [
							rows.at(-1).collection_closes_at.toISOString(),
							rows.at(-1).operation_id,
							rows.at(-1).target_character_id,
						]
						: [
							rows.at(-1).recovery_bucket,
							(rows.at(-1).recovery_bucket === MULTI_TARGET_INBOX_MODE_PENDING
								? rows.at(-1).pending_cursor_us
								: rows.at(-1).recovery_cursor_us),
							rows.at(-1).operation_id,
							rows.at(-1).target_character_id,
						])
					: null,
			};
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pListMultiTargetOutgoing ({
		accountId,
		campaignId,
		cursor = null,
		limit = MULTI_TARGET_PAGE_LIMIT,
	}) {
		const after = parseMultiTargetCursor(cursor, 2);
		await this.pExpireMultiTargetOperations({limit: MULTI_TARGET_PAGE_LIMIT});
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			await client.query(`SELECT pg_advisory_xact_lock_shared(hashtextextended($1, 6))`, [campaignId]);
			const membership = await this._pGetMembershipForShare({
				client,
				accountId,
				campaignId,
				roles: ["dm", "co_dm", "player"],
			});
			const pageLimit = Math.min(limit, MULTI_TARGET_PAGE_LIMIT);
			const result = await client.query(`
			SELECT *
			FROM hub.semantic_operations
			WHERE campaign_id = $1
				AND target_set_version = 1
				AND ($2::boolean OR origin_actor_account_id = $3)
				AND (
					$4::timestamptz IS NULL
					OR (created_at, id) > ($4::timestamptz, $5::uuid)
				)
			ORDER BY created_at, id
			LIMIT $6
		`, [
				campaignId,
				["dm", "co_dm"].includes(membership.role),
				accountId,
				after?.[0] || null,
				after?.[1] || null,
				pageLimit + 1,
			]);
			const rows = result.rows.slice(0, pageLimit);
			await this._pLockMultiTargetCharactersForShare({client, operationIds: rows.map(row => row.id)});
			const operations = [];
			for (const row of rows) {
				const operation = this._getSemanticOperation(row);
				const targets = await this._pGetMultiTargetTargets({
					client,
					operationId: operation.id,
					isIncludeLegEventSequence: true,
					isLockCurrentCharacters: true,
				});
				const finalization = await this._pGetMultiTargetFinalization({
					client,
					operationId: operation.id,
					isIncludeSourceEventSequence: true,
				});
				operations.push(this._getMultiTargetOperationView({
					operation,
					targets,
					finalization,
					accountId,
					role: membership.role,
				}));
			}
			const response = {
				operations,
				nextCursor: result.rows.length > pageLimit && rows.length
					? getMultiTargetCursor([rows.at(-1).created_at.toISOString(), rows.at(-1).id])
					: null,
			};
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pGetMultiTargetOperation ({accountId, campaignId, operationId}) {
		await this.pExpireMultiTargetOperations({limit: MULTI_TARGET_PAGE_LIMIT});
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			await client.query(`SELECT pg_advisory_xact_lock_shared(hashtextextended($1, 6))`, [campaignId]);
			const membership = await this._pGetMembershipForShare({
				client,
				accountId,
				campaignId,
				roles: ["dm", "co_dm", "player"],
			});
			const operationResult = await client.query(`
				SELECT *
				FROM hub.semantic_operations
				WHERE campaign_id = $1 AND id = $2 AND target_set_version = 1
			`, [campaignId, operationId]);
			if (!operationResult.rowCount) throw new HubStoreError("ACTION_NOT_FOUND", `Operation was not found.`, {status: 404});
			const participantTargets = await client.query(`
				SELECT target_character_id, target_owner_account_id_at_proposal
				FROM hub.semantic_operation_targets
				WHERE operation_id = $1
				ORDER BY target_character_id
			`, [operationId]);
			const isParticipant = operationResult.rows[0].origin_actor_account_id === accountId
				|| participantTargets.rows.some(target => target.target_owner_account_id_at_proposal === accountId);
			if (
				!isParticipant
				&& !["dm", "co_dm"].includes(membership.role)
			) throw new HubStoreError("ACTION_NOT_FOUND", `Operation was not found.`, {status: 404});
			if (participantTargets.rowCount) {
				await client.query(`
					SELECT id
					FROM hub.characters
					WHERE id = ANY($1::uuid[])
					ORDER BY id
					FOR SHARE
				`, [participantTargets.rows.map(target => target.target_character_id)]);
			}
			const currentOperationResult = await client.query(`
				SELECT *
				FROM hub.semantic_operations
				WHERE campaign_id = $1 AND id = $2 AND target_set_version = 1
			`, [campaignId, operationId]);
			if (!currentOperationResult.rowCount) {
				throw new HubStoreError("ACTION_NOT_FOUND", `Operation was not found.`, {status: 404});
			}
			const operation = this._getSemanticOperation(currentOperationResult.rows[0]);
			const targets = await this._pGetMultiTargetTargets({
				client,
				operationId,
				isIncludeLegEventSequence: true,
			});
			const finalization = await this._pGetMultiTargetFinalization({
				client,
				operationId,
				isIncludeSourceEventSequence: true,
			});
			const response = {
				operation: this._getMultiTargetOperationView({
					operation,
					targets,
					finalization,
					accountId,
					role: membership.role,
				}),
			};
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pExpireMultiTargetOperations ({limit = MULTI_TARGET_PAGE_LIMIT} = {}) {
		const cappedLimit = Math.min(limit, MULTI_TARGET_PAGE_LIMIT);
		let processed = 0;
		const attemptedOperationIds = [];
		while (processed < cappedLimit) {
			const candidates = await this._pool.query(`
				SELECT campaign_id, id, candidate_count
				FROM hub.semantic_operations
				WHERE target_set_version = 1
					AND status IN ('collecting_responses', 'awaiting_source_selection')
					AND (
						(status = 'collecting_responses' AND collection_closes_at <= now())
						OR expires_at <= now()
					)
					AND NOT (id = ANY($1::uuid[]))
				ORDER BY collection_closes_at, id
				LIMIT $2
			`, [attemptedOperationIds, MULTI_TARGET_PAGE_LIMIT]);
			if (!candidates.rowCount) break;
			let madeProgress = false;
			for (const candidate of candidates.rows) {
				if (processed >= cappedLimit) break;
				attemptedOperationIds.push(candidate.id);
				const client = await this._pool.connect();
				try {
					await client.query("BEGIN");
					const campaignLock = await client.query(`
						SELECT pg_try_advisory_xact_lock(hashtextextended($1, 6)) AS locked
					`, [candidate.campaign_id]);
					if (!campaignLock.rows[0]?.locked) {
						await client.query("ROLLBACK");
						continue;
					}
					const campaign = await client.query(`
						SELECT id
						FROM hub.campaigns
						WHERE id = $1
						FOR UPDATE SKIP LOCKED
					`, [candidate.campaign_id]);
					if (!campaign.rowCount) {
						await client.query("ROLLBACK");
						continue;
					}
					const locked = await client.query(`
						SELECT *
						FROM hub.semantic_operations
						WHERE id = $1
							AND target_set_version = 1
							AND status IN ('collecting_responses', 'awaiting_source_selection')
							AND (
								(status = 'collecting_responses' AND collection_closes_at <= now())
								OR expires_at <= now()
							)
						ORDER BY collection_closes_at, id
						LIMIT 1
						FOR UPDATE SKIP LOCKED
					`, [candidate.id]);
					if (!locked.rowCount) {
						await client.query("ROLLBACK");
						continue;
					}
					const operation = this._getSemanticOperation(locked.rows[0]);
					const targets = await this._pGetMultiTargetTargets({
						client,
						operationId: operation.id,
						isForUpdate: true,
						isSkipLocked: true,
					});
					if (targets.length !== operation.candidateCount) {
						await client.query("ROLLBACK");
						continue;
					}
					await this._pTerminalizeElapsedMultiTarget({client, operation, targets});
					await client.query("COMMIT");
					processed++;
					madeProgress = true;
				} catch (error) {
					await client.query("ROLLBACK");
					throw error;
				} finally {
					client.release();
				}
			}
			if (!madeProgress && candidates.rowCount < MULTI_TARGET_PAGE_LIMIT) break;
		}
		return {processed};
	}

	async pCleanupMultiTargetHistory ({limit = MULTI_TARGET_PAGE_LIMIT} = {}) {
		const client = await this._pool.connect();
		const cappedLimit = Math.min(limit, MULTI_TARGET_PAGE_LIMIT);
		const attemptedOperationIds = [];
		let deleted = 0;
		try {
			while (attemptedOperationIds.length < cappedLimit) {
				await client.query("BEGIN");
				try {
					const candidate = await client.query(`
						SELECT operation.campaign_id, operation.id
						FROM hub.semantic_operations operation
						WHERE operation.target_set_version = 1
							AND operation.status IN ('applied', 'cancelled', 'expired', 'failed')
							AND operation.resolved_at <= now() - interval '90 days'
							AND NOT (operation.id = ANY($1::uuid[]))
							AND NOT EXISTS (
								SELECT 1
								FROM hub.domain_events event
								JOIN hub.outbox_entries outbox ON outbox.event_id = event.id
								WHERE (
									event.aggregate_id = operation.id
									OR event.payload->>'operationId' = operation.id::text
									OR EXISTS (
										SELECT 1
										FROM hub.semantic_operation_commands command
										WHERE command.operation_id = operation.id
											AND event.id = ANY(command.event_ids)
									)
								)
									AND outbox.status <> 'published'
							)
						ORDER BY operation.resolved_at, operation.id
						LIMIT 1
					`, [attemptedOperationIds]);
					if (!candidate.rowCount) {
						await client.query("ROLLBACK");
						break;
					}
					const {campaign_id: campaignId, id: operationId} = candidate.rows[0];
					attemptedOperationIds.push(operationId);
					await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 6))`, [campaignId]);
					const due = await client.query(`
						SELECT operation.id
						FROM hub.semantic_operations operation
						WHERE operation.id = $1
							AND operation.campaign_id = $2
							AND operation.target_set_version = 1
							AND operation.status IN ('applied', 'cancelled', 'expired', 'failed')
							AND operation.resolved_at <= now() - interval '90 days'
							AND NOT EXISTS (
								SELECT 1
								FROM hub.domain_events event
								JOIN hub.outbox_entries outbox ON outbox.event_id = event.id
								WHERE (
									event.aggregate_id = operation.id
									OR event.payload->>'operationId' = operation.id::text
									OR EXISTS (
										SELECT 1
										FROM hub.semantic_operation_commands command
										WHERE command.operation_id = operation.id
											AND event.id = ANY(command.event_ids)
									)
								)
									AND outbox.status <> 'published'
							)
						FOR UPDATE
					`, [operationId, campaignId]);
					if (!due.rowCount) {
						await client.query("COMMIT");
						continue;
					}
					await client.query(`DELETE FROM hub.semantic_operation_finalizations WHERE operation_id = $1`, [operationId]);
					await client.query(`DELETE FROM hub.semantic_operation_targets WHERE operation_id = $1`, [operationId]);
					await client.query(`DELETE FROM hub.semantic_operation_commands WHERE operation_id = $1`, [operationId]);
					await client.query(`DELETE FROM hub.semantic_operations WHERE id = $1`, [operationId]);
					await client.query("COMMIT");
					deleted++;
				} catch (error) {
					await client.query("ROLLBACK");
					throw error;
				}
			}
			return {deleted};
		} finally {
			client.release();
		}
	}

	async _pExpireSemanticOperations ({client, campaignId}) {
		const due = await client.query(`
			SELECT so.*, target.owner_account_id AS target_owner_account_id
			FROM hub.semantic_operations so
			JOIN hub.characters target ON target.id = so.target_character_id
			WHERE so.campaign_id = $1
				AND so.status = 'proposed'
				AND so.target_set_version IS NULL
				AND so.expires_at <= now()
			ORDER BY so.id
			FOR UPDATE OF so
		`, [campaignId]);
		const dmAccountIds = await this._pGetSemanticDmAccountIds({client, campaignId});
		for (const row of due.rows) {
			const operation = this._getSemanticOperation(row);
			operation.status = "expired";
			const event = await this._pAppendEvent({
				client,
				campaignId,
				actorAccountId: null,
				type: "character.operation.expired",
				aggregateType: "semantic_operation",
				aggregateId: operation.id,
				visibility: "explicit_accounts",
				visibleAccountIds: [...new Set([
					operation.originActorAccountId,
					operation.targetOwnerAccountIdAtProposal ?? row.target_owner_account_id,
					...dmAccountIds,
				].filter(Boolean))],
				payload: this._getSemanticLifecyclePayload(operation),
			});
			await client.query(`
				UPDATE hub.semantic_operations
				SET status = 'expired', terminal_reason = 'unavailable',
					terminal_event_id = $2, resolved_at = now(), updated_at = now()
				WHERE id = $1 AND status = 'proposed'
			`, [operation.id, event.id]);
			await this._pAppendAudit({
				client,
				campaignId,
				actorAccountId: null,
				action: "character.operation.expired",
				targetType: "semantic_operation",
				targetId: operation.id,
			});
		}
	}

	async pListPendingActions ({accountId, campaignId}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 6))`, [campaignId]);
			const membership = await this._pGetMembershipForUpdate({
				client,
				accountId,
				campaignId,
				roles: ["dm", "co_dm", "player", "spectator"],
			});
			await this._pExpireSemanticOperations({client, campaignId});
			const result = await client.query(`
				SELECT so.*
				FROM hub.semantic_operations so
				JOIN hub.characters c ON c.id = so.target_character_id
				WHERE so.campaign_id = $1
					AND so.status = 'proposed'
					AND so.target_set_version IS NULL
					AND (
						$2::boolean
						OR so.origin_actor_account_id = $3
						OR c.owner_account_id = $3
					)
				ORDER BY so.created_at DESC
			`, [campaignId, ["dm", "co_dm"].includes(membership.role), accountId]);
			await client.query("COMMIT");
			return result.rows.map(row => this._getSemanticOperationView(this._getSemanticOperation(row), {
				accountId,
				role: membership.role,
			}));
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pListCharacterOutgoingActions ({accountId, campaignId, characterId}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 6))`, [campaignId]);
			await this._pGetMembershipForUpdate({
				client,
				accountId,
				campaignId,
				roles: ["dm", "co_dm", "player"],
			});
			const character = await client.query(`
				SELECT id
				FROM hub.characters
				WHERE id = $1
					AND campaign_id = $2
					AND owner_account_id = $3
					AND status = 'active'
			`, [characterId, campaignId, accountId]);
			if (!character.rowCount) throw new HubStoreError("CHARACTER_NOT_FOUND", `Character was not found.`, {status: 404});
			await this._pExpireSemanticOperations({client, campaignId});
			const result = await client.query(`
				SELECT *
				FROM hub.semantic_operations
				WHERE campaign_id = $1
					AND source_character_id = $2
					AND origin_actor_account_id = $3
					AND source_cost_version IS NOT NULL
					AND target_set_version IS NULL
				ORDER BY created_at DESC, id
				LIMIT 100
			`, [campaignId, characterId, accountId]);
			await client.query("COMMIT");
			return result.rows
				.map(row => this._getSemanticOperation(row))
				.map(operation => getPeerSourceCostActionSummary(operation));
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pListCharacterPendingActions ({accountId, campaignId, characterId}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 6))`, [campaignId]);
			await this._pGetMembershipForUpdate({
				client,
				accountId,
				campaignId,
				roles: ["dm", "co_dm", "player"],
			});
			const characterResult = await client.query(`
				SELECT owner_account_id
				FROM hub.characters
				WHERE campaign_id = $1 AND id = $2 AND status = 'active'
			`, [campaignId, characterId]);
			if (!characterResult.rowCount || characterResult.rows[0].owner_account_id !== accountId) {
				throw new HubStoreError("CHARACTER_NOT_FOUND", `Character was not found.`, {status: 404});
			}
			await this._pExpireSemanticOperations({client, campaignId});
			const result = await client.query(`
				SELECT so.*
				FROM hub.semantic_operations so
				WHERE so.campaign_id = $1
					AND so.target_character_id = $2
					AND so.status = 'proposed'
					AND so.target_set_version IS NULL
				ORDER BY so.created_at DESC
			`, [campaignId, characterId]);
			await client.query("COMMIT");
			return result.rows
				.map(row => this._getSemanticOperation(row))
				.map(operation => {
					const action = getPendingEffectPresentation({
						operationId: operation.id,
						status: operation.status,
						sourceDisplaySnapshot: operation.sourceDisplaySnapshot,
						effectDisplaySnapshot: operation.effectDisplaySnapshot,
						operationKind: operation.kind,
						operationArguments: operation.arguments,
						expiresAt: operation.expiresAt,
					});
					return action
						? {
							...action,
							...(operation.sourceCost ? {contractVersion: PEER_SOURCE_COSTS_CONTRACT_VERSION} : {}),
							capabilities: {canApprove: true, canReject: true},
						}
						: null;
				})
				.filter(Boolean);
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async _pAssertStructuredActionResolveReplayAuthority ({client, accountId, campaignId, actionId, decision}) {
		const notFound = () => new HubStoreError("ACTION_NOT_FOUND", `Pending operation was not found.`, {status: 404});
		await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 6))`, [campaignId]);
		const discovery = await client.query(`
			SELECT
				so.origin_actor_account_id,
				so.target_owner_account_id_at_proposal,
				target.owner_account_id AS current_target_owner_account_id
			FROM hub.semantic_operations so
			JOIN hub.campaigns campaign ON campaign.id = so.campaign_id AND campaign.status <> 'deleting'
			LEFT JOIN hub.characters target ON target.id = so.target_character_id
			WHERE so.campaign_id = $1 AND so.id = $2 AND so.target_set_version IS NULL
		`, [campaignId, actionId]);
		if (!discovery.rowCount) throw notFound();
		const discovered = discovery.rows[0];
		const membership = (await this._pLockSemanticMemberships({client, campaignId, accountIds: [accountId]})).get(accountId);
		if (!membership || membership.status !== "active" || !["dm", "co_dm", "player"].includes(membership.role)) throw notFound();
		const isDm = ["dm", "co_dm"].includes(membership.role);
		const isTargetOwner = (discovered.target_owner_account_id_at_proposal ?? discovered.current_target_owner_account_id) === accountId;
		const isProposer = discovered.origin_actor_account_id === accountId;
		if (!isDm && !isTargetOwner && !isProposer) throw notFound();
		if (decision === "accept" && (!isTargetOwner || membership.role !== "player")) {
			throw new HubStoreError("OPERATION_FORBIDDEN", `Only an active player target owner may approve.`, {status: 403});
		}
		if (decision === "reject" && !isTargetOwner && !isDm) throw new HubStoreError("OPERATION_FORBIDDEN", `Cannot reject this proposal.`, {status: 403});
		if (decision === "cancel" && !isProposer && !isDm) throw new HubStoreError("OPERATION_FORBIDDEN", `Cannot cancel this proposal.`, {status: 403});
		return membership;
	}

	// The outcome stays historical; presentation follows current authority. A resolved single-target operation is
	// terminal and immutable, and the view is pinned to the stored status regardless.
	async _pProjectStructuredActionResolveReplay ({client, accountId, campaignId, actionId, membership, prior}) {
		const operationResult = await client.query(`
			SELECT *
			FROM hub.semantic_operations
			WHERE campaign_id = $1 AND id = $2 AND target_set_version IS NULL
		`, [campaignId, actionId]);
		if (!operationResult.rowCount) throw new HubStoreError("ACTION_NOT_FOUND", `Pending operation was not found.`, {status: 404});
		const operation = this._getSemanticOperation(operationResult.rows[0]);
		const owners = await client.query(`
			SELECT id, owner_account_id
			FROM hub.characters
			WHERE id = ANY($1::uuid[])
		`, [[operation.sourceCharacterId, operation.targetCharacterId].filter(Boolean)]);
		const getOwner = id => {
			const row = owners.rows.find(candidate => candidate.id === id);
			return row ? {ownerAccountId: row.owner_account_id} : null;
		};
		const canViewBoth = ["dm", "co_dm"].includes(membership.role) || operation.originActorAccountId === accountId;
		return projectStructuredActionStoredResponse({
			response: prior,
			currentView: this._getSemanticOperationView({...operation, status: prior.operation?.status ?? operation.status}, {
				accountId,
				role: membership.role,
				source: getOwner(operation.sourceCharacterId),
				target: getOwner(operation.targetCharacterId),
			}),
			visibleWatermarkCharacterIds: new Set(canViewBoth
				? [operation.sourceCharacterId, operation.targetCharacterId]
				: [operation.targetCharacterId]),
		});
	}

	async pResolveStructuredAction ({
		accountId,
		sessionId,
		campaignId,
		commandId,
		actionId,
		decision,
		contractVersion = null,
		protocolVersion = null,
		idempotencyKey,
	}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const prior = await this._pLockSemanticCommand({client, accountId, commandId, idempotencyKey});
			await this._pAssertSemanticSession({client, accountId, sessionId});
			if (prior) {
				// Current seat, operation party, and decision authority precede replay; an exact retry keeps its
				// historical outcome (also after archive) only while the actor could still send this decision.
				const membership = await this._pAssertStructuredActionResolveReplayAuthority({client, accountId, campaignId, actionId, decision});
				const response = await this._pProjectStructuredActionResolveReplay({client, accountId, campaignId, actionId, membership, prior});
				await client.query("COMMIT");
				return response;
			}
			if (!["accept", "reject", "cancel"].includes(decision)) {
				throw new HubStoreError("INVALID_REQUEST", `The resolution decision is invalid.`, {status: 400});
			}
			const commandType = decision;
			await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 6))`, [campaignId]);
			const campaignResult = await client.query(`
				SELECT *
				FROM hub.campaigns
				WHERE id = $1 AND status = 'active'
				FOR UPDATE
			`, [campaignId]);
			if (!campaignResult.rowCount) throw new HubStoreError("ACTION_NOT_FOUND", `Pending operation was not found.`, {status: 404});

			const discovery = await client.query(`
				SELECT
					so.origin_actor_account_id,
					so.source_character_id,
					so.target_character_id,
					so.target_owner_account_id_at_proposal,
					target.owner_account_id AS current_target_owner_account_id
				FROM hub.semantic_operations so
				LEFT JOIN hub.characters target ON target.id = so.target_character_id
				WHERE so.campaign_id = $1 AND so.id = $2 AND so.target_set_version IS NULL
			`, [campaignId, actionId]);
			if (!discovery.rowCount) throw new HubStoreError("ACTION_NOT_FOUND", `Pending operation was not found.`, {status: 404});
			const discovered = discovery.rows[0];
			const targetOwnerAccountId = discovered.target_owner_account_id_at_proposal ??
				discovered.current_target_owner_account_id;
			const memberships = await this._pLockSemanticMemberships({
				client,
				campaignId,
				accountIds: [accountId, discovered.origin_actor_account_id, targetOwnerAccountId],
			});
			const membership = memberships.get(accountId);
			if (!membership || membership.status !== "active" || !["dm", "co_dm", "player"].includes(membership.role)) {
				throw new HubStoreError("ACTION_NOT_FOUND", `Pending operation was not found.`, {status: 404});
			}
			const operationResult = await client.query(`
				SELECT *
				FROM hub.semantic_operations
				WHERE campaign_id = $1 AND id = $2 AND target_set_version IS NULL
				FOR UPDATE
			`, [campaignId, actionId]);
			if (!operationResult.rowCount) throw new HubStoreError("ACTION_NOT_FOUND", `Pending operation was not found.`, {status: 404});
			let operation = this._getSemanticOperation(operationResult.rows[0]);
			if (
				operation.originActorAccountId !== discovered.origin_actor_account_id
				|| operation.sourceCharacterId !== discovered.source_character_id
				|| operation.targetCharacterId !== discovered.target_character_id
				|| (operation.targetOwnerAccountIdAtProposal ?? targetOwnerAccountId) !== targetOwnerAccountId
			) throw new HubStoreError("ACTION_NOT_FOUND", `Pending operation was not found.`, {status: 404});

			if (operation.sourceCost && (
				contractVersion !== PEER_SOURCE_COSTS_CONTRACT_VERSION
				|| !isPeerSourceCostsProtocolVersion(protocolVersion)
			)) throw new HubStoreError("PROTOCOL_UPDATE_REQUIRED", `Hub protocol 4 or newer is required.`, {status: 426});
			const isDm = ["dm", "co_dm"].includes(membership.role);
			const isTargetOwner = targetOwnerAccountId === accountId;
			const isProposer = operation.originActorAccountId === accountId;
			if (!isDm && !isTargetOwner && !isProposer) {
				throw new HubStoreError("ACTION_NOT_FOUND", `Pending operation was not found.`, {status: 404});
			}
			if (decision === "accept" && (!isTargetOwner || membership.role !== "player")) {
				throw new HubStoreError("OPERATION_FORBIDDEN", `Only an active player target owner may approve.`, {status: 403});
			}
			if (decision === "reject" && !isTargetOwner && !isDm) throw new HubStoreError("OPERATION_FORBIDDEN", `Cannot reject this proposal.`, {status: 403});
			if (decision === "cancel" && !isProposer && !isDm) throw new HubStoreError("OPERATION_FORBIDDEN", `Cannot cancel this proposal.`, {status: 403});

			if (operation.status !== "proposed") {
				if (!operation.sourceCost) throw new HubStoreError("ACTION_NOT_FOUND", `Pending operation was not found.`, {status: 404});
				const response = {
					operation: this._getSemanticOperationView(operation, {accountId, role: membership.role}),
					eventIds: [
						operation.sourceCostEventId,
						operation.appliedEventId,
						operation.terminalEventId,
					].filter(Boolean),
					...(operation.status === "applied"
						? {watermarks: await this._pGetSemanticWatermarksForViewer({
							client,
							operation,
							accountId,
							role: membership.role,
						})}
						: {}),
				};
				await this._pSaveSemanticCommand({
					client,
					accountId,
					commandId,
					operationId: operation.id,
					commandType,
					idempotencyKey,
					response,
					eventIds: response.eventIds,
				});
				await client.query("COMMIT");
				return response;
			}

			if (new Date(operation.expiresAt) <= new Date()) decision = "expire";
			const dmAccountIds = await this._pGetSemanticDmAccountIds({client, campaignId});
			const workflowRecipients = [...new Set([
				operation.originActorAccountId,
				targetOwnerAccountId,
				...dmAccountIds,
			].filter(Boolean))];
			const eventIds = [];
			let source = null;
			let target = null;
			let sourceNxt = null;
			let targetNxt = null;
			let derived = null;
			let privateFailureCode = null;

			if (decision === "accept") {
				const aggregateIds = [...new Set([
					operation.sourceCharacterId,
					operation.targetCharacterId,
				].filter(Boolean))].sort();
				for (const id of aggregateIds) await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 2))`, [id]);
				const characters = await client.query(`
					SELECT *
					FROM hub.characters
					WHERE campaign_id = $1 AND status = 'active' AND id = ANY($2::uuid[])
					ORDER BY id
					FOR UPDATE
				`, [campaignId, aggregateIds]);
				const sourceRow = characters.rows.find(row => row.id === operation.sourceCharacterId);
				const targetRow = characters.rows.find(row => row.id === operation.targetCharacterId);
				source = sourceRow ? getCharacter(sourceRow) : null;
				target = targetRow ? getCharacter(targetRow) : null;
				await client.query(`
					SELECT character_id
					FROM hub.character_leases
					WHERE character_id = ANY($1::uuid[])
					ORDER BY character_id
					FOR UPDATE
				`, [aggregateIds]);

				const originMembership = memberships.get(operation.originActorAccountId);
				const targetOwnerMembership = memberships.get(targetOwnerAccountId);
				if (
					!source
					|| !target
					|| !originMembership
					|| originMembership.status !== "active"
					|| (operation.sourceCost
						? originMembership.role !== "player"
						: !["dm", "co_dm", "player"].includes(originMembership.role))
					|| (operation.sourceCost
						&& (
							!targetOwnerMembership
							|| targetOwnerMembership.status !== "active"
							|| targetOwnerMembership.role !== "player"
						))
					|| source.ownerAccountId !== operation.originActorAccountId
					|| target.ownerAccountId !== targetOwnerAccountId
					|| target.targetRef !== operation.targetRef
				) privateFailureCode = "SOURCE_COST_UNAVAILABLE";
				if (!privateFailureCode && operation.sourceCostInvalidated) {
					privateFailureCode = "SOURCE_COST_UNAVAILABLE";
				}

				if (!privateFailureCode) {
					try {
						this._assertTargetable({
							character: target,
							accountId: operation.originActorAccountId,
							role: originMembership.role,
						});
					} catch {
						privateFailureCode = "TARGET_EFFECT_UNAVAILABLE";
					}
				}

				if (operation.sourceCost) {
					const contextResult = await client.query(`
						SELECT
							r.id AS rules_id,
							r.version AS rules_version,
							r.schema_version AS rules_schema_version,
							r.rules,
							b.id AS brew_id,
							b.version AS brew_version,
							b.content_hash
						FROM hub.campaigns c
						LEFT JOIN hub.rules_versions r ON r.id = c.active_rules_version_id
						LEFT JOIN hub.brew_bundle_versions b ON b.id = c.active_brew_bundle_version_id
						WHERE c.id = $1
					`, [campaignId]);
					const context = contextResult.rows[0];
					const currentPin = getPeerSourceCostsRulesPin({
						rulesVersion: context.rules_id
							? {
								id: context.rules_id,
								version: Number(context.rules_version),
								schemaVersion: Number(context.rules_schema_version),
							}
							: null,
						brewBundle: context.brew_id
							? {
								id: context.brew_id,
								version: Number(context.brew_version),
								contentHash: context.content_hash,
							}
							: null,
					});
					if (!isPeerSourceCostsPinCurrent({
						operation,
						rulesPin: currentPin,
						isCapabilityEnabled: this._isPeerSourceCostsEnabled(campaignId)
							&& isRulesVersionPeerTargetingEnabled(context.rules_id
								? {schemaVersion: context.rules_schema_version, rules: context.rules}
								: null),
					})) privateFailureCode = "POLICY_VERSION_STALE";
				}
				if (!privateFailureCode && operation.sourceCost) {
					try {
						this._semanticOperationRegistry.getTemplate({
							sourceEntity: operation.sourceEntity,
							effectTemplateId: operation.effectTemplateId,
						});
					} catch {
						throw new HubStoreError(
							"SOURCE_COST_HANDLER_UNAVAILABLE",
							`The pinned source-cost handler is unavailable.`,
							{status: 503},
						);
					}
				}

				if (!privateFailureCode) {
					try {
						derived = this._semanticOperationRegistry.derive({
							sourceCharacter: source,
							targetCharacter: target,
							targetRef: operation.targetRef,
							sourceEntity: operation.sourceEntity,
							effectTemplateId: operation.effectTemplateId,
							choice: operation.choice,
							sourceProfile: computePeerProfile({character: source}),
							targetProfile: computePeerProfile({character: target}),
							operationId: operation.id,
							effectResolutionSeed: operation.effectResolutionSeed,
						});
					} catch (error) {
						if (
							!operation.sourceCost
							&& ["SOURCE_COST_UNSUPPORTED", "SOURCE_OR_TARGET_UNAVAILABLE"].includes(error.code)
						) throw new HubStoreError("PROPOSAL_STALE", `The proposal is no longer applicable.`, {status: 409});
						privateFailureCode = getPrivateAcceptanceFailureCode(error);
						if (!privateFailureCode) throw error;
					}
				}
				const expectedOperation = {
					operationId: operation.id,
					kind: operation.kind,
					version: operation.version,
					targetCharacterId: operation.targetCharacterId,
					arguments: operation.arguments,
				};
				if (
					!privateFailureCode
					&& (
						!isCanonicalEqual(derived.operation, expectedOperation)
						|| (operation.sourceCost && !isCanonicalEqual(derived.sourceCost, operation.sourceCost))
						|| !isCanonicalEqual(derived.sourceEntity, operation.sourceEntity)
						|| derived.effectTemplateId !== operation.effectTemplateId
						|| !isCanonicalEqual(derived.choice, operation.choice)
					)
				) privateFailureCode = "SOURCE_COST_UNAVAILABLE";

				let sourceData = null;
				if (!privateFailureCode && operation.sourceCost) {
					try {
						sourceData = applySourceCost({data: source.data, sourceCost: operation.sourceCost}).data;
					} catch (error) {
						privateFailureCode = getPrivateAcceptanceFailureCode(error);
						if (!privateFailureCode) throw error;
					}
				}
				let targetData = null;
				if (!privateFailureCode) {
					try {
						const targetBase = source.id === target.id && sourceData ? sourceData : target.data;
						targetData = applySemanticOperation({data: targetBase, operation: derived.operation});
						if (isCanonicalEqual(targetData, targetBase)) {
							throw new HubStoreError("TARGET_EFFECT_UNAVAILABLE", `The target effect is unavailable.`, {status: 409});
						}
						if (source.id === target.id) sourceData = targetData;
						validateCloudCharacterData(targetData);
						if (source.id !== target.id && sourceData) validateCloudCharacterData(sourceData);
					} catch (error) {
						privateFailureCode = getPrivateAcceptanceFailureCode(error, {leg: "target"});
						if (!privateFailureCode) throw error;
					}
				}

				if (privateFailureCode && !operation.sourceCost) {
					throw new HubStoreError("PROPOSAL_STALE", `The proposal is no longer applicable.`, {status: 409});
				}
				if (!privateFailureCode && source.id === target.id && operation.sourceCost) {
					const updated = await client.query(`
						UPDATE hub.characters
						SET data = $2::jsonb, revision = revision + 1, updated_at = now()
						WHERE id = $1
						RETURNING *
					`, [target.id, JSON.stringify(targetData)]);
					targetNxt = getCharacter(updated.rows[0]);
					sourceNxt = targetNxt;
					const combinedEvent = await this._pAppendEvent({
						client,
						campaignId,
						actorAccountId: accountId,
						type: "character.operation.applied",
						aggregateType: "character",
						aggregateId: target.id,
						aggregateRevision: targetNxt.revision,
						visibility: "explicit_accounts",
						visibleAccountIds: [...new Set([source.ownerAccountId, ...dmAccountIds])],
						payload: {
							leg: "combined",
							operation: derived.operation,
							sourceCost: operation.sourceCost,
							resultingCharacterRevision: targetNxt.revision,
							resultingSourceCharacterRevision: targetNxt.revision,
						},
					});
					targetNxt.operationWatermark = combinedEvent.sequence;
					sourceNxt.operationWatermark = combinedEvent.sequence;
					eventIds.push(combinedEvent.id);
					const updatedOperation = await client.query(`
						UPDATE hub.semantic_operations
						SET status = 'applied',
							resulting_character_revision = $2,
							resulting_source_character_revision = $2,
							source_cost_event_id = NULL,
							applied_event_id = $3,
							private_failure_code = NULL,
							resolved_at = now(),
							updated_at = now()
						WHERE id = $1 AND status = 'proposed'
						RETURNING *
					`, [operation.id, targetNxt.revision, combinedEvent.id]);
					operation = this._getSemanticOperation(updatedOperation.rows[0]);
					await client.query(`UPDATE hub.characters SET operation_watermark = $2 WHERE id = $1`, [target.id, combinedEvent.sequence]);
				} else if (!privateFailureCode) {
					if (sourceData) {
						const updatedSource = await client.query(`
							UPDATE hub.characters
							SET data = $2::jsonb, revision = revision + 1, updated_at = now()
							WHERE id = $1
							RETURNING *
						`, [source.id, JSON.stringify(sourceData)]);
						sourceNxt = getCharacter(updatedSource.rows[0]);
					} else sourceNxt = source;
					const updatedTarget = await client.query(`
						UPDATE hub.characters
						SET data = $2::jsonb, revision = revision + 1, updated_at = now()
						WHERE id = $1
						RETURNING *
					`, [target.id, JSON.stringify(targetData)]);
					targetNxt = getCharacter(updatedTarget.rows[0]);

					let sourceEvent = null;
					if (operation.sourceCost) {
						sourceEvent = await this._pAppendEvent({
							client,
							campaignId,
							actorAccountId: accountId,
							type: "character.operation.source_cost_consumed",
							aggregateType: "character",
							aggregateId: source.id,
							aggregateRevision: sourceNxt.revision,
							visibility: "explicit_accounts",
							visibleAccountIds: [...new Set([source.ownerAccountId, ...dmAccountIds])],
							payload: {
								operationId: operation.id,
								leg: "source",
								sourceCost: operation.sourceCost,
								resultingSourceCharacterRevision: sourceNxt.revision,
							},
						});
						sourceNxt.operationWatermark = sourceEvent.sequence;
						eventIds.push(sourceEvent.id);
					}
					const targetEvent = await this._pAppendEvent({
						client,
						campaignId,
						actorAccountId: accountId,
						type: "character.operation.applied",
						aggregateType: "character",
						aggregateId: target.id,
						aggregateRevision: targetNxt.revision,
						visibility: "explicit_accounts",
						visibleAccountIds: workflowRecipients,
						payload: {
							...(operation.sourceCost ? {leg: "target"} : {}),
							operation: derived.operation,
							resultingCharacterRevision: targetNxt.revision,
						},
					});
					targetNxt.operationWatermark = targetEvent.sequence;
					eventIds.push(targetEvent.id);
					const updatedOperation = await client.query(`
						UPDATE hub.semantic_operations
						SET status = 'applied',
							resulting_character_revision = $2,
							resulting_source_character_revision = $3,
							source_cost_event_id = $4,
							applied_event_id = $5,
							private_failure_code = NULL,
							resolved_at = now(),
							updated_at = now()
						WHERE id = $1 AND status = 'proposed'
						RETURNING *
					`, [
						operation.id,
						targetNxt.revision,
						operation.sourceCost ? sourceNxt.revision : null,
						sourceEvent?.id ?? null,
						targetEvent.id,
					]);
					operation = this._getSemanticOperation(updatedOperation.rows[0]);
					if (sourceEvent) {
						await client.query(`UPDATE hub.characters SET operation_watermark = $2 WHERE id = $1`, [source.id, sourceEvent.sequence]);
					}
					await client.query(`UPDATE hub.characters SET operation_watermark = $2 WHERE id = $1`, [target.id, targetEvent.sequence]);
				}

				if (!privateFailureCode) {
					const mutated = operation.sourceCost ? [sourceNxt, targetNxt] : [targetNxt];
					for (const character of [...new Map(mutated.map(it => [it.id, it])).values()]
						.sort((left, right) => left.id.localeCompare(right.id))) {
						const invalidation = await this._pAppendProjectionInvalidation({
							client,
							character,
							actorAccountId: accountId,
						});
						if (invalidation) eventIds.push(invalidation.id);
					}
				}
			}

			if (decision !== "accept" || privateFailureCode) {
				operation.status = privateFailureCode
					? "failed"
					: decision === "reject"
						? "rejected"
						: decision === "cancel"
							? "cancelled"
							: "expired";
				operation.privateFailureCode = privateFailureCode;
				const terminalEvent = await this._pAppendEvent({
					client,
					campaignId,
					actorAccountId: decision === "expire" ? null : accountId,
					type: `character.operation.${operation.status}`,
					aggregateType: "semantic_operation",
					aggregateId: operation.id,
					visibility: "explicit_accounts",
					visibleAccountIds: workflowRecipients,
					payload: this._getSemanticLifecyclePayload(operation),
				});
				eventIds.push(terminalEvent.id);
				const updatedOperation = await client.query(`
					UPDATE hub.semantic_operations
					SET status = $2,
						terminal_reason = 'unavailable',
						terminal_event_id = $3,
						private_failure_code = $4,
						resolved_at = now(),
						updated_at = now()
					WHERE id = $1 AND status = 'proposed'
					RETURNING *
				`, [operation.id, operation.status, terminalEvent.id, privateFailureCode]);
				operation = this._getSemanticOperation(updatedOperation.rows[0]);
			}

			await this._pAppendAudit({
				client,
				campaignId,
				actorAccountId: decision === "expire" ? null : accountId,
				action: `character.operation.${operation.status}`,
				targetType: "semantic_operation",
				targetId: operation.id,
				details: operation.sourceCost
					? {
						contractVersion: PEER_SOURCE_COSTS_CONTRACT_VERSION,
						templateRegistryVersion: operation.templateRegistryVersion,
						status: operation.status,
						privateFailureCode: operation.privateFailureCode,
						resultingSourceCharacterRevision: operation.resultingSourceCharacterRevision,
						resultingTargetCharacterRevision: operation.resultingCharacterRevision,
					}
					: null,
			});
			const response = {
				operation: this._getSemanticOperationView(operation, {
					accountId,
					role: membership.role,
					source: sourceNxt ?? source,
					target: targetNxt ?? target,
				}),
				eventIds,
				...(operation.status === "applied"
					? {
						operationWatermark: targetNxt.operationWatermark,
						watermarks: await this._pGetSemanticWatermarksForViewer({
							client,
							operation,
							accountId,
							role: membership.role,
						}),
					}
					: {}),
			};
			await this._pSaveSemanticCommand({
				client,
				accountId,
				commandId,
				operationId: operation.id,
				commandType,
				idempotencyKey,
				response,
				eventIds: response.eventIds,
			});
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async _pGetSemanticWatermarksForViewer ({client, operation, accountId, role}) {
		const canViewBoth = ["dm", "co_dm"].includes(role) || operation.originActorAccountId === accountId;
		const ids = canViewBoth
			? [operation.sourceCharacterId, operation.targetCharacterId]
			: [operation.targetCharacterId];
		const result = await client.query(`
			SELECT id, operation_watermark
			FROM hub.characters
			WHERE id = ANY($1::uuid[])
			ORDER BY id
		`, [[...new Set(ids.filter(Boolean))]]);
		return result.rows.map(row => ({
			characterId: row.id,
			sequence: Number(row.operation_watermark),
		}));
	}

	async pGrantXp ({accountId, campaignId, characterId, amount, reason = null, idempotencyKey}) {
		return this._pGrantCharacterMutation({
			accountId,
			campaignId,
			characterId,
			idempotencyKey,
			commandType: "xp.grant",
			fnMutate: data => ({...data, xp: Math.max(0, Math.floor(Number(data.xp) || 0) + Math.floor(amount))}),
			eventType: "xp.granted",
			eventPayload: data => ({amount, reason, xp: data.xp}),
			auditDetails: {amount, reason},
			// `xp` is not a catalog field, so no peer-visible value can change here.
			isProjectionAffecting: false,
		});
	}

	async pGrantItem ({accountId, campaignId, characterId, item, quantity = 1, rulesVersionId = null, idempotencyKey}) {
		const normalizedItem = normalizeSafeItemSummary(item);
		normalizeItemAwardQuantity(quantity);
		validateCloudValue(normalizedItem, {label: "Granted item"});
		let entry = null;
		let authoritativeSummary = null;
		let resolvedSourceKind = "recent";
		return this._pGrantCharacterMutation({
			accountId,
			campaignId,
			characterId,
			idempotencyKey,
			commandType: "item.grant",
			fnPreflightContentMutation: data => {
				const out = normalizeCharacterInventory(data);
				out.inventory.push({id: crypto.randomUUID(), item: structuredClone(normalizedItem), quantity});
				return out;
			},
			fnMutate: async (data, {enforcement}) => {
				const resolution = normalizeItemAwardResolution(await this._fnResolveAwardItem({
					sourceKind: "recent",
					item: normalizedItem,
					brewBundle: enforcement.brewBundle,
				}), {sourceKind: "recent"});
				const authoritativeItem = resolution.authoritativeItem;
				resolvedSourceKind = resolution.sourceKind;
				validateCloudValue(authoritativeItem, {label: "Granted item"});
				authoritativeSummary = getSafeItemSummary(authoritativeItem);
				const out = normalizeCharacterInventory(data);
				entry = {id: crypto.randomUUID(), item: structuredClone(authoritativeItem), quantity};
				out.inventory.push(entry);
				// The inventory changed with no sheet present to recompute the summary the
				// sheet had derived from the previous one, so it must not survive.
				stripCarryAuthority(out);
				return out;
			},
			eventType: "item.granted",
			eventPayload: () => ({sourceKind: resolvedSourceKind, entry: {...structuredClone(entry), item: structuredClone(authoritativeSummary)}}),
			auditDetails: () => ({entryId: entry.id, quantity: entry.quantity, sourceKind: resolvedSourceKind}),
			responseExtra: () => ({entry}),
			rulesVersionId,
			isContentMutation: true,
		});
	}

	async pAwardItems ({
		accountId,
		campaignId,
		source,
		target,
		targetCharacterIds,
		quantity,
		note = null,
		rulesVersionId = null,
		idempotencyKey,
	}) {
		const request = normalizeItemAwardRequest({source, target, targetCharacterIds, quantity, note});
		const isPartyInventoryTarget = request.target?.kind === "party_inventory";
		const commandIdempotencyKey = getItemAwardIdempotencyKey({idempotencyKey, campaignId, request});
		const totalQuantity = getItemAwardTotalQuantity({
			quantity: request.quantity,
			targetCount: isPartyInventoryTarget ? 1 : (request.targetCharacterIds?.length || 0),
		});
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const lockedPrior = await this._pLockCommandReceipt({client, accountId, idempotencyKey: commandIdempotencyKey});
			// Exact retries keep their historical outcome after archive, but only under current DM authority;
			// a changed body is disclosed only after that authority check, and new awards stay active-only.
			await this._pGetMembershipForUpdate({
				client,
				accountId,
				campaignId,
				roles: ["dm", "co_dm"],
				isRequireActiveCampaign: !lockedPrior,
			});
			const prior = await this._pResolveLockedCommandReceipt({client, prior: lockedPrior});
			if (prior) {
				await client.query("COMMIT");
				return prior;
			}
			const partyParticipant = request.source.kind === "party_inventory" || isPartyInventoryTarget
				? (await client.query(`SELECT id FROM hub.party_inventories WHERE campaign_id = $1`, [campaignId])).rows[0]?.id
				: null;
			await this._pLockInventoryParticipants({
				client,
				ids: [...(request.targetCharacterIds || []), partyParticipant],
			});
			const targetResult = request.targetCharacterIds ? await client.query(`
				SELECT c.*
				FROM hub.characters c
				JOIN hub.memberships m
					ON m.campaign_id = c.campaign_id
					AND m.account_id = c.owner_account_id
					AND m.status = 'active'
				WHERE c.campaign_id = $1
					AND c.id = ANY($2::uuid[])
					AND c.status = 'active'
				ORDER BY c.id
				FOR UPDATE OF c
			`, [campaignId, request.targetCharacterIds]) : {rowCount: 0, rows: []};
			if (targetResult.rowCount !== (request.targetCharacterIds?.length || 0)) {
				throw new HubStoreError("CHARACTER_NOT_FOUND", `Character was not found.`, {status: 404});
			}
			const targetsById = new Map(targetResult.rows.map(row => [row.id, getCharacter(row)]));
			const targetCharacters = (request.targetCharacterIds || []).map(characterId => targetsById.get(characterId));
			let enforcement = await this._pGetCampaignContentEnforcement({client, campaignId});

			let item;
			let incomingEntry;
			let resolvedSourceKind = request.source.kind;
			let party = null;
			let stagedPartyContainer = null;
			if (request.source.kind === "party_inventory" || isPartyInventoryTarget) {
				party = await this._pGetOrCreatePartyInventory({client, campaignId});
			}
			if (request.source.kind === "party_inventory") {
				const partyContainer = await this._pReadPartyContainer({client, party});
				const selected = partyContainer.inventory.find(entry => entry.id === request.source.entryId);
				if (!selected) {
					throw new HubStoreError("ITEM_AWARD_SOURCE_NOT_FOUND", `Party inventory entry was not found.`, {status: 404});
				}
				item = getSafeItemSummary(selected.item);
				const removed = removeTransferPayload({
					container: partyContainer,
					payload: {items: [{entryId: selected.id, quantity: totalQuantity}]},
				});
				incomingEntry = removed.escrow.items[0];
				stagedPartyContainer = removed.container;
			} else {
				item = request.source.item;
				assertCampaignContentPolicyVersion({...enforcement, rulesVersionId});
				for (const character of targetCharacters) {
					const provisional = addAwardedEntryToCharacter({
						container: character.data,
						incoming: {item, quantity: request.quantity},
					});
					assertCharacterCampaignContentMutation({
						...enforcement,
						before: character.data,
						after: provisional.container,
						rulesVersionId: enforcement.activeRulesVersionId,
					});
				}
				const resolution = normalizeItemAwardResolution(await this._fnResolveAwardItem({
					sourceKind: request.source.kind,
					item,
					brewBundle: enforcement.brewBundle,
				}), {sourceKind: request.source.kind});
				const authoritativeItem = resolution.authoritativeItem;
				resolvedSourceKind = resolution.sourceKind;
				validateCloudValue(authoritativeItem, {label: "Awarded item"});
				item = getSafeItemSummary(authoritativeItem);
				const currentEnforcement = await this._pGetCampaignContentEnforcement({client, campaignId});
				if (currentEnforcement.activeBrewBundleVersionId !== enforcement.activeBrewBundleVersionId) {
					throw new HubStoreError("BREW_VERSION_STALE", `Campaign homebrew changed before this item was awarded.`, {status: 409});
				}
				assertCampaignContentPolicyVersion({...currentEnforcement, rulesVersionId});
				if (isPartyInventoryTarget) {
					assertCampaignItemCampaignContentAdmission({
						contentPolicy: currentEnforcement.contentPolicy,
						contentCatalog: currentEnforcement.contentCatalog,
						item: authoritativeItem,
						rulesVersionId,
						activeRulesVersionId: currentEnforcement.activeRulesVersionId,
					});
				}
				enforcement = currentEnforcement;
				incomingEntry = {item: authoritativeItem, quantity: request.quantity};
			}
			validateCloudValue(item, {label: "Awarded item"});

			const stagedTargets = targetCharacters.map((character, index) => {
				const added = addAwardedEntryToCharacter({
					container: character.data,
					incoming: {...structuredClone(incomingEntry), quantity: request.quantity},
					isAllowLegacySummaryUpgrade: resolvedSourceKind === "catalog",
				});
				stripCarryAuthority(added.container);
				validateCloudCharacterData(added.container);
				return {index, character, data: added.container, entry: added.entry};
			});
			assertCampaignContentPolicyVersion({...enforcement, rulesVersionId});
			for (const staged of stagedTargets) {
				assertCharacterCampaignContentMutation({
					...enforcement,
					before: staged.character.data,
					after: staged.data,
					rulesVersionId: enforcement.activeRulesVersionId,
				});
			}
			if (isPartyInventoryTarget) {
				const partyContainer = await this._pReadPartyContainer({client, party});
				stagedPartyContainer = addTransferPayload({
					container: partyContainer,
					escrow: {items: [{id: crypto.randomUUID(), item: structuredClone(incomingEntry.item), quantity: request.quantity}]},
				});
			}

			const updatedTargets = [];
			for (const staged of stagedTargets) {
				const updated = await client.query(`
					UPDATE hub.characters
					SET data = $2::jsonb, revision = revision + 1, updated_at = now()
					WHERE id = $1
					RETURNING *
				`, [staged.character.id, JSON.stringify(staged.data)]);
				updatedTargets.push({...staged, character: getCharacter(updated.rows[0])});
			}
			let partyInventoryResponse = null;
			if (party) {
				await this._pWritePartyContainer({client, party, container: stagedPartyContainer});
				partyInventoryResponse = {id: party.id, revision: Number(party.revision) + 1};
			}

			const awardId = crypto.randomUUID();
			const response = {
				awardId,
				source: {kind: resolvedSourceKind, item: structuredClone(item)},
				...(isPartyInventoryTarget
					? {target: {kind: "party_inventory"}}
					: {targetCharacterIds: request.targetCharacterIds}),
				quantity: request.quantity,
				note: request.note,
				targets: updatedTargets.map(({index, character, entry}) => ({
					index,
					characterId: character.id,
					entryId: entry.id,
					quantity: request.quantity,
					revision: character.revision,
				})),
				...(partyInventoryResponse ? {partyInventory: partyInventoryResponse} : {}),
			};
			await this._pAppendAudit({
				client,
				campaignId,
				actorAccountId: accountId,
				action: "item.award_batch",
				targetType: "campaign",
				targetId: campaignId,
				details: {
					awardId,
					sourceKind: resolvedSourceKind,
					item,
					targetKind: isPartyInventoryTarget ? "party_inventory" : "characters",
					...(isPartyInventoryTarget ? {} : {targetCharacterIds: request.targetCharacterIds}),
					targetCount: isPartyInventoryTarget ? 1 : (request.targetCharacterIds?.length || 0),
					quantity: request.quantity,
					totalQuantity,
					note: request.note,
				},
			});
			for (const {index, character, entry} of updatedTargets) {
				await this._pAppendEvent({
					client,
					campaignId,
					actorAccountId: accountId,
					type: "item.granted",
					aggregateType: "character",
					aggregateId: character.id,
					aggregateRevision: character.revision,
					visibility: "explicit_accounts",
					visibleAccountIds: [...new Set([accountId, character.ownerAccountId])],
					payload: {
						awardId,
						actorCommandId: commandIdempotencyKey.key,
						index,
						targetCount: updatedTargets.length,
						sourceKind: resolvedSourceKind,
						note: request.note,
						entry: {id: entry.id, item: structuredClone(item), quantity: request.quantity},
					},
				});
				await this._pAppendProjectionInvalidation({client, character, actorAccountId: accountId});
			}
			if (partyInventoryResponse) {
				await this._pAppendEvent({
					client,
					campaignId,
					actorAccountId: null,
					type: "party_inventory.invalidated",
					aggregateType: "campaign",
					aggregateId: campaignId,
					aggregateRevision: partyInventoryResponse.revision,
					payload: {},
				});
				if (isPartyInventoryTarget) {
					await this._pAppendEvent({
						client,
						campaignId,
						actorAccountId: accountId,
						type: "item.award_committed",
						aggregateType: "campaign",
						aggregateId: campaignId,
						aggregateRevision: partyInventoryResponse.revision,
						visibility: "explicit_accounts",
						visibleAccountIds: [accountId],
						payload: {
							actorCommandId: commandIdempotencyKey.key,
							awardId,
							sourceKind: resolvedSourceKind,
							target: {kind: "party_inventory"},
							item: structuredClone(item),
							quantity: request.quantity,
							note: request.note,
						},
					});
				}
				if (request.source.kind === "party_inventory") {
					await this._pCancelInsufficientStashRequests({
						client,
						campaignId,
						partyInventoryId: party.id,
						container: stagedPartyContainer,
						actorAccountId: accountId,
					});
				}
			}
			await this._pSaveReceipt({
				client,
				accountId,
				idempotencyKey: commandIdempotencyKey,
				commandType: "item.award_batch",
				response,
			});
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async _pGrantCharacterMutation ({
		accountId,
		campaignId,
		characterId,
		idempotencyKey,
		commandType,
		fnMutate,
		fnPreflightContentMutation = null,
		eventType,
		eventPayload,
		auditDetails,
		responseExtra = {},
		isProjectionAffecting = true,
		rulesVersionId = null,
		isContentMutation = false,
	}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const lockedPrior = await this._pLockCommandReceipt({client, accountId, idempotencyKey});
			// Current authority precedes replay: a demoted or removed manager cannot recover the stored receipt.
			await this._pGetMembershipForUpdate({client, accountId, campaignId, roles: ["dm", "co_dm"], isRequireActiveCampaign: !lockedPrior});
			if (lockedPrior) {
				const prior = await this._pResolveLockedCommandReceipt({client, prior: lockedPrior});
				await client.query("COMMIT");
				return prior;
			}
			await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 2))`, [characterId]);
			const characterResult = await client.query(`SELECT * FROM hub.characters WHERE campaign_id = $1 AND id = $2 AND status = 'active' FOR UPDATE`, [campaignId, characterId]);
			if (!characterResult.rowCount) throw new HubStoreError("CHARACTER_NOT_FOUND", `Character was not found.`, {status: 404});
			const enforcement = isContentMutation
				? await this._pGetCampaignContentEnforcement({client, campaignId})
				: null;
			if (enforcement) {
				assertCampaignContentPolicyVersion({...enforcement, rulesVersionId});
				if (fnPreflightContentMutation) {
					assertCharacterCampaignContentMutation({
						...enforcement,
						before: characterResult.rows[0].data,
						after: fnPreflightContentMutation(characterResult.rows[0].data),
						rulesVersionId: enforcement.activeRulesVersionId,
					});
				}
			}
			const data = await fnMutate(characterResult.rows[0].data, {enforcement});
			validateCloudCharacterData(data);
			if (enforcement) {
				assertCharacterCampaignContentMutation({
					...enforcement,
					before: characterResult.rows[0].data,
					after: data,
					rulesVersionId: enforcement.activeRulesVersionId,
				});
			}
			const updated = await client.query(`UPDATE hub.characters SET data = $2::jsonb, revision = revision + 1, updated_at = now() WHERE id = $1 RETURNING *`, [characterId, JSON.stringify(data)]);
			const character = getCharacter(updated.rows[0]);
			const resolvedAuditDetails = typeof auditDetails === "function" ? auditDetails(data) : auditDetails;
			await this._pAppendAudit({client, campaignId, actorAccountId: accountId, action: eventType, targetType: "character", targetId: characterId, details: resolvedAuditDetails});
			await this._pAppendEvent({client, campaignId, actorAccountId: accountId, type: eventType, aggregateType: "character", aggregateId: characterId, aggregateRevision: character.revision, visibility: "explicit_accounts", visibleAccountIds: [...new Set([accountId, character.ownerAccountId])], payload: eventPayload(data)});
			if (isProjectionAffecting) await this._pAppendProjectionInvalidation({client, character, actorAccountId: accountId});
			const resolvedResponseExtra = typeof responseExtra === "function" ? responseExtra(data) : responseExtra;
			const response = {character: stripProjectionPolicy(character), ...resolvedResponseExtra};
			await this._pSaveReceipt({client, accountId, idempotencyKey, commandType, response});
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async _pGetOrCreatePartyInventory ({client, campaignId}) {
		await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 4))`, [campaignId]);
		let result = await client.query(`SELECT * FROM hub.party_inventories WHERE campaign_id = $1 FOR UPDATE`, [campaignId]);
		if (!result.rowCount) {
			result = await client.query(`INSERT INTO hub.party_inventories (id, campaign_id) VALUES ($1, $2) RETURNING *`, [crypto.randomUUID(), campaignId]);
		}
		return result.rows[0];
	}

	async _pReadPartyContainer ({client, party}) {
		const entries = await client.query(`SELECT * FROM hub.inventory_entries WHERE party_inventory_id = $1 ORDER BY created_at, id FOR UPDATE`, [party.id]);
		return {
			inventory: entries.rows.map(row => {
				const legacyItem = row.metadata?.item || {name: row.item_uid.split("|")[0], source: row.item_uid.split("|")[1]};
				return {
					...(row.metadata?.entry || {item: legacyItem}),
					id: row.id,
					quantity: Number(row.quantity),
				};
			}),
			currency: normalizeCurrency(party.currency),
		};
	}

	async _pWritePartyContainer ({client, party, container}) {
		await client.query(`UPDATE hub.party_inventories SET currency = $2::jsonb, revision = revision + 1, updated_at = now() WHERE id = $1`, [party.id, JSON.stringify(container.currency)]);
		await client.query(`DELETE FROM hub.inventory_entries WHERE party_inventory_id = $1`, [party.id]);
		// Every row is rewritten in one transaction, so now() alone would tie them all and the
		// `ORDER BY created_at, id` read would fall back to random id order. Offsetting by the array
		// position keeps the stash in the same order MemoryHubStore preserves.
		for (const [position, entry] of container.inventory.entries()) {
			await client.query(`
				INSERT INTO hub.inventory_entries (
					id, campaign_id, party_inventory_id, item_uid, quantity, metadata, created_at
				) VALUES ($1, $2, $3, $4, $5, $6::jsonb, now() + $7::integer * interval '1 microsecond')
			`, [
				entry.id,
				party.campaign_id,
				party.id,
				`${entry.item?.name || "item"}|${entry.item?.source || ""}`,
				entry.quantity,
				JSON.stringify({entry: Object.fromEntries(Object.entries(entry).filter(([key]) => !["id", "quantity"].includes(key)))}),
				position,
			]);
		}
	}

	async pGetPartyInventory ({accountId, campaignId}) {
		const membership = await this.pGetMembership({accountId, campaignId});
		if (!membership) throw new HubStoreError("CAMPAIGN_NOT_FOUND", `Campaign is unavailable.`, {status: 404});
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const party = await this._pGetOrCreatePartyInventory({client, campaignId});
			const container = await this._pReadPartyContainer({client, party});
			await client.query("COMMIT");
			return {id: party.id, campaignId, revision: Number(party.revision), ...container};
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async _pGetTransferContainer ({client, campaignId, kind, id, actorAccountId = null}) {
		const self = this;
		if (kind === "character") {
			const result = await client.query(`SELECT * FROM hub.characters WHERE campaign_id = $1 AND id = $2 AND status = 'active' FOR UPDATE`, [campaignId, id]);
			if (!result.rowCount) throw new HubStoreError("TRANSFER_TARGET_INVALID", `Character was not found.`, {status: 404});
			const character = getCharacter(result.rows[0]);
			character.data = normalizeCharacterInventory(character.data);
			return {
				kind,
				id,
				sourceRevision: character.revision,
				ownerAccountId: character.ownerAccountId,
				character,
				container: character.data,
				async pWrite (container) {
					// The one place a transfer writes a character participant: escrow
					// reservation, acceptance, and reject / cancel / expiry restore all land
					// here. Deliberately NOT in `normalizeCharacterInventory()` above, which
					// also runs for a container that is merely READ (a proposal reads the
					// target without modifying it) and on create/import.
					stripCarryAuthority(container);
					validateCloudCharacterData(container);
					character.data = container;
					const updated = await client.query(`UPDATE hub.characters SET data = $2::jsonb, revision = revision + 1, updated_at = now() WHERE id = $1 RETURNING *`, [id, JSON.stringify(character.data)]);
					// Reserving escrow and resolving a transfer both change the inventory and
					// carry summaries of the character on either end.
					await self._pAppendProjectionInvalidation({client, character: getCharacter(updated.rows[0]), actorAccountId});
				},
			};
		}
		const party = await this._pGetOrCreatePartyInventory({client, campaignId});
		if (party.id !== id) throw new HubStoreError("TRANSFER_TARGET_INVALID", `Party inventory was not found.`, {status: 404});
		return {
			kind,
			id,
			sourceRevision: Number(party.revision),
			container: await this._pReadPartyContainer({client, party}),
			pWrite: async container => {
				await this._pWritePartyContainer({client, party, container});
				await this._pAppendEvent({
					client,
					campaignId,
					actorAccountId: null,
					type: "party_inventory.invalidated",
					aggregateType: "campaign",
					aggregateId: campaignId,
					payload: {},
				});
			},
		};
	}

	/**
	 * Targeting is authorized on the server, not filtered in the browser: a peer may only
	 * target a character whose owner shares its identity. The rejection is the same
	 * "not found" a non-existent character produces, so a probe cannot enumerate hidden
	 * characters.
	 */
	_assertTargetable ({character, accountId, role}) {
		assertPeerTargetable({
			character,
			accountId,
			role,
			fnError: () => new HubStoreError("CHARACTER_NOT_FOUND", `Character was not found.`, {status: 404}),
		});
	}

	_getTransfer (row) {
		const {
			_actorCommandId: actorCommandId = null,
			_sourceRevision: sourceRevision = null,
			_intent: intent = null,
			...payload
		} = row.payload || {};
		return {
			id: row.id,
			campaignId: row.campaign_id,
			actorAccountId: row.actor_account_id,
			...(actorCommandId ? {actorCommandId} : {}),
			sourceKind: row.source_character_id ? "character" : "party_inventory",
			sourceId: row.source_character_id || row.source_party_inventory_id,
			targetKind: row.target_character_id ? "character" : "party_inventory",
			targetId: row.target_character_id || row.target_party_inventory_id,
			...(Number.isSafeInteger(sourceRevision) ? {_sourceRevision: sourceRevision} : {}),
			...(intent === TRANSFER_INTENT_WITHDRAW ? {intent} : {}),
			status: row.status,
			payload,
			createdAt: row.created_at,
			updatedAt: row.updated_at,
		};
	}

	/**
	 * Lifecycle cancellation restores reserved escrow into other characters, so before locking any character it
	 * takes the participant advisory locks and then the row locks of every character it will write — the lifecycle
	 * characters plus the character sources of the reserved transfers it cancels — in id order, as transfer
	 * propose/resolve do. Locking its own characters first inverts an id-ordered multi-character locker such as event
	 * replay, which holds no campaign lock (SQLSTATE 40P01). With `affectedAccountId` the set mirrors
	 * `_pCancelTransfersForLifecycle`, otherwise `_pCancelIncomingForCharacter`. The set is re-read under the locks
	 * until it is covered; with the campaign lock held by every caller the second read normally finds nothing new.
	 */
	async _pLockLifecycleCharacters ({client, campaignId, characterIds, affectedAccountId = null}) {
		const lockedIds = new Set();
		for (;;) {
			const sources = await client.query(`
				SELECT DISTINCT source_character_id
				FROM hub.transfers
				WHERE campaign_id = $1 AND status = 'reserved' AND source_character_id IS NOT NULL
					AND (
						target_character_id = ANY($2::uuid[])
						OR ($3::uuid IS NOT NULL AND (actor_account_id = $3 OR source_character_id = ANY($2::uuid[])))
					)
			`, [campaignId, characterIds, affectedAccountId]);
			const pendingIds = [...new Set([...characterIds, ...sources.rows.map(row => row.source_character_id)])]
				.filter(id => !lockedIds.has(id))
				.sort();
			if (!pendingIds.length) return;
			await this._pLockInventoryParticipants({client, ids: pendingIds});
			await this._pLockCharactersForUpdate({client, campaignId, characterIds: pendingIds});
			for (const id of pendingIds) lockedIds.add(id);
		}
	}

	async _pCancelIncomingForCharacter ({client, campaignId, characterId, actorAccountId}) {
		await client.query(`UPDATE hub.pending_actions SET status = 'cancelled', updated_at = now() WHERE campaign_id = $1 AND target_character_id = $2 AND status = 'proposed'`, [campaignId, characterId]);
		// ORDER BY id matches the id-ordered lifecycle siblings; restore order below is unchanged. Callers in a campaign
		// have already locked reserved character sources with the target in id order (`_pLockLifecycleCharacters`).
		const transfers = await client.query(`SELECT * FROM hub.transfers WHERE campaign_id = $1 AND target_character_id = $2 AND status IN ('proposed', 'reserved') ORDER BY id FOR UPDATE`, [campaignId, characterId]);
		for (const row of this._getTransferRowsForLifecycleCancellation(transfers.rows)) {
			await this._pCancelTransferForLifecycle({
				client,
				row,
				actorAccountId,
				reason: "target_lifecycle_change",
			});
		}
	}

	async _pCancelTransferForLifecycle ({client, row, actorAccountId, reason}) {
		const transfer = this._getTransfer(row);
		const targetOwner = transfer.targetKind === "character"
			? (await client.query(`SELECT owner_account_id FROM hub.characters WHERE id = $1`, [transfer.targetId])).rows[0]?.owner_account_id
			: null;
		if (transfer.status === "reserved") {
			const source = await this._pGetTransferContainer({client, campaignId: transfer.campaignId, kind: transfer.sourceKind, id: transfer.sourceId, actorAccountId});
			await source.pWrite(addTransferPayload({container: source.container, escrow: transfer.payload.escrow, isRestore: true}));
		}
		await client.query(`
			UPDATE hub.transfers
			SET status = 'cancelled',
				payload = payload || jsonb_build_object('cancellationReason', $2::text),
				updated_at = now()
			WHERE id = $1
		`, [transfer.id, reason]);
		await this._pAppendEvent({
			client,
			campaignId: transfer.campaignId,
			actorAccountId,
			type: "transfer.cancelled",
			aggregateType: "transfer",
			aggregateId: transfer.id,
			visibility: "explicit_accounts",
			visibleAccountIds: [...new Set([transfer.actorAccountId, targetOwner].filter(Boolean))],
			payload: {
				reason,
				sourceKind: transfer.sourceKind,
				sourceId: transfer.sourceId,
				targetKind: transfer.targetKind,
				targetId: transfer.targetId,
			},
		});
	}

	async _pCancelInsufficientStashRequests ({
		client,
		campaignId,
		partyInventoryId,
		container,
		actorAccountId,
		excludeTransferId = null,
	}) {
		const pending = await client.query(`
			SELECT * FROM hub.transfers
			WHERE campaign_id = $1 AND source_party_inventory_id = $2
				AND status = 'proposed' AND ($3::uuid IS NULL OR id <> $3::uuid)
			ORDER BY id FOR UPDATE
		`, [campaignId, partyInventoryId, excludeTransferId]);
		for (const row of this._getTransferRowsForLifecycleCancellation(pending.rows)) {
			const transfer = this._getTransfer(row);
			if (!isTransferRequestInsufficient({container, request: transfer.payload.request})) continue;
			await this._pCancelTransferForLifecycle({
				client,
				row,
				actorAccountId,
				reason: "source_insufficient",
			});
			await this._pAppendAudit({
				client,
				campaignId,
				actorAccountId,
				action: "transfer.cancelled",
				targetType: "transfer",
				targetId: transfer.id,
				details: {reason: "source_insufficient"},
			});
		}
	}

	_getTransferRowsForLifecycleCancellation (rows) {
		const rowById = new Map(rows.map(row => [row.id, row]));
		return orderTransfersForLifecycleCancellation(rows.map(row => this._getTransfer(row)))
			.map(transfer => rowById.get(transfer.id));
	}

	async _pCancelTransfersForLifecycle ({client, campaignId, affectedAccountId, characterIds, actorAccountId, reason}) {
		const transfers = await client.query(`
			SELECT *
			FROM hub.transfers
			WHERE campaign_id = $1 AND status IN ('proposed', 'reserved')
				AND (
					actor_account_id = $2
					OR source_character_id = ANY($3::uuid[])
					OR target_character_id = ANY($3::uuid[])
				)
			ORDER BY id
			FOR UPDATE
		`, [campaignId, affectedAccountId, characterIds]);
		for (const row of this._getTransferRowsForLifecycleCancellation(transfers.rows)) {
			await this._pCancelTransferForLifecycle({client, row, actorAccountId, reason});
		}
	}

	async _pCancelMultiTargetParentsForHistoryDeletion ({
		client,
		operationIds,
		actorAccountId,
	}) {
		if (!operationIds.length) return;
		const parents = await client.query(`
			SELECT *
			FROM hub.semantic_operations
			WHERE id = ANY($1::uuid[])
				AND target_set_version = 1
				AND status IN ('collecting_responses', 'awaiting_source_selection')
			ORDER BY id
			FOR UPDATE
		`, [operationIds]);
		for (const row of parents.rows) {
			const operation = this._getSemanticOperation(row);
			const targets = await this._pGetMultiTargetTargets({
				client,
				operationId: operation.id,
				isForUpdate: true,
			});
			const dmAccountIds = await this._pGetSemanticDmAccountIds({
				client,
				campaignId: operation.campaignId,
			});
			for (const target of targets) {
				if (!["pending", "approved", "approved_by_source"].includes(target.responseState)) continue;
				const isPending = target.responseState === "pending";
				const responseState = isPending ? "revoked" : "declined";
				const selectionState = isPending ? target.selectionState : "declined";
				const event = await this._pAppendEvent({
					client,
					campaignId: operation.campaignId,
					actorAccountId,
					type: "character.multi_operation.target_responded",
					aggregateType: "semantic_operation",
					aggregateId: operation.id,
					visibility: "explicit_accounts",
					visibleAccountIds: getMultiTargetLegAudience({
						sourceOwnerAccountId: operation.originActorAccountId,
						targetOwnerAccountId: target.targetOwnerAccountIdAtProposal,
						dmAccountIds,
					}),
					payload: {
						operationId: operation.id,
						invitationId: target.invitationId,
						status: responseState,
						reason: "unavailable",
					},
				});
				await client.query(`
					UPDATE hub.semantic_operation_targets
					SET response_state = $3,
						selection_state = $4,
						responded_at = COALESCE(responded_at, now()),
						lifecycle_invalidated_at = CASE WHEN $3 = 'revoked' THEN now() ELSE NULL END,
						revoke_reason = CASE WHEN $3 = 'revoked' THEN 'membership_unavailable' ELSE NULL END,
						lifecycle_event_id = CASE WHEN $3 = 'revoked' THEN $5::uuid ELSE NULL END,
						response_event_id = CASE WHEN $3 = 'declined' THEN $5::uuid ELSE response_event_id END,
						updated_at = now()
					WHERE operation_id = $1 AND target_character_id = $2
				`, [
					operation.id,
					target.targetCharacterId,
					responseState,
					selectionState,
					event.id,
				]);
			}
			const terminalEvent = await this._pAppendEvent({
				client,
				campaignId: operation.campaignId,
				actorAccountId,
				type: "character.multi_operation.cancelled",
				aggregateType: "semantic_operation",
				aggregateId: operation.id,
				visibility: "explicit_accounts",
				visibleAccountIds: getMultiTargetSourceAudience({
					sourceOwnerAccountId: operation.originActorAccountId,
					dmAccountIds,
				}),
				payload: {operationId: operation.id, status: "cancelled", reason: "unavailable"},
			});
			await client.query(`
				UPDATE hub.semantic_operations
				SET status = 'cancelled',
					terminal_reason = 'unavailable',
					terminal_event_id = $2,
					resolved_at = now(),
					updated_at = now()
				WHERE id = $1
			`, [operation.id, terminalEvent.id]);
			await this._pAppendAudit({
				client,
				campaignId: operation.campaignId,
				actorAccountId,
				action: "character.multi_operation.cancelled",
				targetType: "semantic_operation",
				targetId: operation.id,
				details: {reason: "account_purge"},
			});
		}
	}

	async _pCancelSemanticOperationsForLifecycle ({
		client,
		campaignId,
		actorAccountId,
		affectedAccountId = null,
		characterIds = [],
		isAll = false,
	}) {
		const multiParents = await client.query(`
			SELECT operation.*
			FROM hub.semantic_operations operation
			WHERE operation.campaign_id = $1
				AND operation.target_set_version = 1
				AND operation.status IN ('collecting_responses', 'awaiting_source_selection')
				AND (
					$4::boolean
					OR operation.origin_actor_account_id = $2
					OR operation.source_character_id = ANY($3::uuid[])
					OR EXISTS (
						SELECT 1
						FROM hub.semantic_operation_targets target
						WHERE target.operation_id = operation.id
							AND (
								target.target_owner_account_id_at_proposal = $2
								OR target.target_character_id = ANY($3::uuid[])
							)
					)
				)
			ORDER BY operation.id
			FOR UPDATE
		`, [campaignId, affectedAccountId, characterIds, isAll]);
		if (multiParents.rowCount) {
			const parentIds = multiParents.rows.map(row => row.id);
			const children = await client.query(`
				SELECT *
				FROM hub.semantic_operation_targets
				WHERE operation_id = ANY($1::uuid[])
				ORDER BY operation_id, target_character_id
				FOR UPDATE
			`, [parentIds]);
			const targetsByOperationId = new Map();
			for (const row of children.rows) {
				const target = this._getMultiTargetTarget(row);
				const targets = targetsByOperationId.get(target.operationId) || [];
				targets.push(target);
				targetsByOperationId.set(target.operationId, targets);
			}
			const dmAccountIds = await this._pGetSemanticDmAccountIds({client, campaignId});
			for (const row of multiParents.rows) {
				const operation = this._getSemanticOperation(row);
				const targets = (targetsByOperationId.get(operation.id) || [])
					.sort((left, right) => left.ordinal - right.ordinal);
				const isSourceAffected = isAll
					|| operation.originActorAccountId === affectedAccountId
					|| characterIds.includes(operation.sourceCharacterId);
				if (isSourceAffected) {
					for (const target of targets) {
						if (!["pending", "approved", "approved_by_source"].includes(target.responseState)) continue;
						const isPending = target.responseState === "pending";
						target.responseState = isPending ? "revoked" : "declined";
						if (!isPending) target.selectionState = "declined";
						const targetEvent = await this._pAppendEvent({
							client,
							campaignId,
							actorAccountId,
							type: "character.multi_operation.target_responded",
							aggregateType: "semantic_operation",
							aggregateId: operation.id,
							visibility: "explicit_accounts",
							visibleAccountIds: getMultiTargetLegAudience({
								sourceOwnerAccountId: operation.originActorAccountId,
								targetOwnerAccountId: target.targetOwnerAccountIdAtProposal,
								dmAccountIds,
							}),
							payload: {
								operationId: operation.id,
								invitationId: target.invitationId,
								status: target.responseState,
								reason: "unavailable",
							},
						});
						await client.query(`
							UPDATE hub.semantic_operation_targets
							SET response_state = $3,
								selection_state = $4,
								responded_at = now(),
								lifecycle_invalidated_at = CASE WHEN $3 = 'revoked' THEN now() ELSE NULL END,
								revoke_reason = CASE WHEN $3 = 'revoked' THEN 'campaign_unavailable' ELSE NULL END,
								lifecycle_event_id = CASE WHEN $3 = 'revoked' THEN $5::uuid ELSE NULL END,
								response_event_id = CASE WHEN $3 = 'declined' THEN $5::uuid ELSE response_event_id END,
								updated_at = now()
							WHERE operation_id = $1 AND target_character_id = $2
						`, [
							operation.id,
							target.targetCharacterId,
							target.responseState,
							target.selectionState,
							targetEvent.id,
						]);
					}
					const event = await this._pAppendEvent({
						client,
						campaignId,
						actorAccountId,
						type: "character.multi_operation.cancelled",
						aggregateType: "semantic_operation",
						aggregateId: operation.id,
						visibility: "explicit_accounts",
						visibleAccountIds: getMultiTargetSourceAudience({
							sourceOwnerAccountId: operation.originActorAccountId,
							dmAccountIds,
						}),
						payload: {operationId: operation.id, status: "cancelled", reason: "unavailable"},
					});
					await client.query(`
						UPDATE hub.semantic_operations
						SET status = 'cancelled',
							terminal_reason = 'unavailable',
							terminal_event_id = $2,
							resolved_at = now(),
							updated_at = now()
						WHERE id = $1
					`, [operation.id, event.id]);
					continue;
				}
				for (const target of targets) {
					if (
						!characterIds.includes(target.targetCharacterId)
						&& target.targetOwnerAccountIdAtProposal !== affectedAccountId
					) continue;
					if (!["pending", "approved", "approved_by_source"].includes(target.responseState)) continue;
					const event = await this._pAppendEvent({
						client,
						campaignId,
						actorAccountId,
						type: "character.multi_operation.target_responded",
						aggregateType: "semantic_operation",
						aggregateId: operation.id,
						visibility: "explicit_accounts",
						visibleAccountIds: getMultiTargetLegAudience({
							sourceOwnerAccountId: operation.originActorAccountId,
							targetOwnerAccountId: target.targetOwnerAccountIdAtProposal,
							dmAccountIds,
						}),
						payload: {
							operationId: operation.id,
							invitationId: target.invitationId,
							status: "revoked",
							reason: "unavailable",
						},
					});
					await client.query(`
						UPDATE hub.semantic_operation_targets
						SET response_state = 'revoked',
							responded_at = COALESCE(responded_at, now()),
							lifecycle_invalidated_at = now(),
							revoke_reason = $3,
							lifecycle_event_id = $4,
							updated_at = now()
						WHERE operation_id = $1 AND target_character_id = $2
					`, [
						operation.id,
						target.targetCharacterId,
						affectedAccountId ? "membership_unavailable" : "target_unavailable",
						event.id,
					]);
					target.responseState = "revoked";
					target.respondedAt ||= new Date();
					target.lifecycleEventId = event.id;
				}
				if (!targets.some(target => ["pending", "approved", "approved_by_source"].includes(target.responseState))) {
					const event = await this._pAppendEvent({
						client,
						campaignId,
						actorAccountId,
						type: "character.multi_operation.cancelled",
						aggregateType: "semantic_operation",
						aggregateId: operation.id,
						visibility: "explicit_accounts",
						visibleAccountIds: getMultiTargetSourceAudience({
							sourceOwnerAccountId: operation.originActorAccountId,
							dmAccountIds,
						}),
						payload: {operationId: operation.id, status: "cancelled", reason: "unavailable"},
					});
					await client.query(`
						UPDATE hub.semantic_operations
						SET status = 'cancelled',
							terminal_reason = 'unavailable',
							terminal_event_id = $2,
							resolved_at = now(),
							updated_at = now()
						WHERE id = $1
					`, [operation.id, event.id]);
				} else {
					await this._pRefreshMultiTargetReadiness({
						client,
						operation,
						targets,
						actorAccountId,
						dmAccountIds,
					});
				}
			}
		}
		const pending = await client.query(`
			SELECT so.*, target.owner_account_id AS target_owner_account_id
			FROM hub.semantic_operations so
			LEFT JOIN hub.characters target ON target.id = so.target_character_id
			WHERE so.campaign_id = $1
				AND so.status = 'proposed'
				AND so.target_set_version IS NULL
				AND (
					$4::boolean
					OR so.origin_actor_account_id = $2
					OR so.source_character_id = ANY($3::uuid[])
					OR so.target_character_id = ANY($3::uuid[])
				)
			ORDER BY so.id
			FOR UPDATE OF so
		`, [campaignId, affectedAccountId, characterIds, isAll]);
		const dmAccountIds = await this._pGetSemanticDmAccountIds({client, campaignId});
		for (const row of pending.rows) {
			const operation = this._getSemanticOperation(row);
			operation.status = "cancelled";
			const event = await this._pAppendEvent({
				client,
				campaignId,
				actorAccountId,
				type: "character.operation.cancelled",
				aggregateType: "semantic_operation",
				aggregateId: operation.id,
				visibility: "explicit_accounts",
				visibleAccountIds: [...new Set([
					row.origin_actor_account_id,
					row.target_owner_account_id_at_proposal ?? row.target_owner_account_id,
					...dmAccountIds,
				].filter(Boolean))],
				payload: this._getSemanticLifecyclePayload(operation),
			});
			await client.query(`
				UPDATE hub.semantic_operations
				SET status = 'cancelled', terminal_reason = 'unavailable',
					terminal_event_id = $2, resolved_at = now(), updated_at = now()
				WHERE id = $1 AND status = 'proposed'
			`, [operation.id, event.id]);
			await this._pAppendAudit({
				client,
				campaignId,
				actorAccountId,
				action: "character.operation.cancelled",
				targetType: "semantic_operation",
				targetId: operation.id,
				details: {reason: "lifecycle"},
			});
		}
	}

	async _pRemoveMembershipLifecycle ({client, campaignId, membership, actorAccountId, status}) {
		const characters = await client.query(`
			SELECT id, data->>'name' AS name
			FROM hub.characters
			WHERE campaign_id = $1 AND owner_account_id = $2 AND status = 'active'
			ORDER BY id
		`, [campaignId, membership.accountId]);
		const characterIds = characters.rows.map(row => row.id);
		const characterNameSnapshots = characters.rows.map(row => ({
			characterId: row.id,
			...createCharacterDisplayNameSnapshot(row.name),
		}));
		const characterNameSnapshotById = new Map(characterNameSnapshots.map(snapshot => [snapshot.characterId, snapshot]));
		await this._pCancelSemanticOperationsForLifecycle({
			client,
			campaignId,
			actorAccountId,
			affectedAccountId: membership.accountId,
			characterIds,
		});
		await this._pLockLifecycleCharacters({client, campaignId, characterIds, affectedAccountId: membership.accountId});

		await this._pCancelTransfersForLifecycle({
			client,
			campaignId,
			affectedAccountId: membership.accountId,
			characterIds,
			actorAccountId,
			reason: "membership_lifecycle",
		});

		const actions = await client.query(`
			SELECT pa.*, c.owner_account_id AS target_owner_account_id
			FROM hub.pending_actions pa
			LEFT JOIN hub.characters c ON c.id = pa.target_character_id
			WHERE pa.campaign_id = $1 AND pa.status = 'proposed'
				AND (pa.actor_account_id = $2 OR c.owner_account_id = $2)
			ORDER BY pa.id
			FOR UPDATE OF pa
		`, [campaignId, membership.accountId]);
		if (actions.rowCount) {
			await client.query(`
				UPDATE hub.pending_actions
				SET status = 'cancelled', updated_at = now()
				WHERE id = ANY($1::uuid[])
			`, [actions.rows.map(row => row.id)]);
			for (const action of actions.rows) {
				await this._pAppendEvent({
					client,
					campaignId,
					actorAccountId,
					type: "action.cancelled",
					aggregateType: "pending_action",
					aggregateId: action.id,
					visibility: "explicit_accounts",
					visibleAccountIds: [...new Set([action.actor_account_id, action.target_owner_account_id].filter(Boolean))],
					payload: {reason: "membership_lifecycle", targetCharacterId: action.target_character_id},
				});
			}
		}

		if (characterIds.length) {
			await client.query(`DELETE FROM hub.character_leases WHERE character_id = ANY($1::uuid[])`, [characterIds]);
		}
		const detached = await client.query(`
			UPDATE hub.characters
			SET campaign_id = NULL, client_import_id = NULL, target_ref = gen_random_uuid(),
				operation_watermark = 0, revision = revision + 1, updated_at = now()
			WHERE id = ANY($1::uuid[])
			RETURNING id, revision
		`, [characterIds]);

		const workspaces = await client.query(`SELECT id FROM hub.dm_workspaces WHERE campaign_id = $1 AND owner_membership_id = $2 FOR UPDATE`, [campaignId, membership.id]);
		if (workspaces.rowCount) {
			const workspaceIds = workspaces.rows.map(row => row.id);
			await client.query(`DELETE FROM hub.dm_workspace_leases WHERE workspace_id = ANY($1::uuid[])`, [workspaceIds]);
			await client.query(`UPDATE hub.dm_workspaces SET archived_at = now(), updated_at = now() WHERE id = ANY($1::uuid[])`, [workspaceIds]);
		}

		const membershipResult = await client.query(`
			UPDATE hub.memberships
			SET status = $2, updated_at = now()
			WHERE id = $1
			RETURNING id, campaign_id, account_id, role, status
		`, [membership.id, status]);
		const membershipNxt = getMembership(membershipResult.rows[0]);
		for (const character of detached.rows) {
			await this._pAppendEvent({
				client,
				campaignId,
				actorAccountId,
				type: "character.moved_out",
				aggregateType: "character",
				aggregateId: character.id,
				aggregateRevision: Number(character.revision),
				payload: {
					targetCampaignId: null,
					reason: "membership_lifecycle",
					characterNameSnapshot: characterNameSnapshotById.get(character.id),
				},
			});
		}
		await this._pAppendAudit({
			client,
			campaignId,
			actorAccountId,
			action: `membership.${status}`,
			targetType: "membership",
			targetId: membership.id,
			details: {accountId: membership.accountId, detachedCharacterIds: characterIds},
		});
		await this._pAppendEvent({
			client,
			campaignId,
			actorAccountId,
			type: `membership.${status}`,
			aggregateType: "membership",
			aggregateId: membership.id,
			payload: {accountId: membership.accountId, detachedCharacterIds: characterIds, characterNameSnapshots},
		});
		return {membership: membershipNxt, removedAccountId: membership.accountId, detachedCharacterIds: characterIds};
	}

	async pChangeMemberRole ({accountId, campaignId, membershipId, role, idempotencyKey}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const lockedPrior = await this._pLockCommandReceipt({client, accountId, idempotencyKey});
			await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 6))`, [campaignId]);
			// An exact retry keeps its historical outcome after archive; new commands stay active-only.
			const campaign = (await client.query(`
				SELECT * FROM hub.campaigns
				WHERE id = $1 AND (status = 'active' OR ($2 AND status <> 'deleting'))
				FOR UPDATE
			`, [campaignId, Boolean(lockedPrior)])).rows[0];
			if (!campaign) throw new HubStoreError("CAMPAIGN_NOT_FOUND", `Campaign is unavailable.`, {status: 404});
			// Current ownership precedes replay: a former owner cannot recover the stored receipt.
			if (campaign.owner_account_id !== accountId) throw new HubStoreError("FORBIDDEN", `Only the campaign owner can change roles.`, {status: 403});
			if (lockedPrior) {
				const prior = await this._pResolveLockedCommandReceipt({client, prior: lockedPrior});
				await client.query("COMMIT");
				return prior;
			}
			const target = (await client.query(`SELECT * FROM hub.memberships WHERE id = $1 AND campaign_id = $2 FOR UPDATE`, [membershipId, campaignId])).rows[0];
			if (!target || target.status !== "active") throw new HubStoreError("MEMBERSHIP_NOT_FOUND", `Membership was not found.`, {status: 404});
			if (target.account_id === campaign.owner_account_id) throw new HubStoreError("MEMBERSHIP_OWNER_PROTECTED", `Campaign owner role cannot be changed.`, {status: 409});
			if (role === "spectator") {
				const characters = await client.query(`
					SELECT id
					FROM hub.characters
					WHERE campaign_id = $1 AND owner_account_id = $2 AND status = 'active'
					ORDER BY id
				`, [campaignId, target.account_id]);
				await this._pCancelSemanticOperationsForLifecycle({
					client,
					campaignId,
					actorAccountId: accountId,
					affectedAccountId: target.account_id,
					characterIds: characters.rows.map(row => row.id),
				});
				await this._pCancelTransfersForLifecycle({
					client,
					campaignId,
					affectedAccountId: target.account_id,
					characterIds: characters.rows.map(row => row.id),
					actorAccountId: accountId,
					reason: "membership_role_changed",
				});
			}
			const updated = await client.query(`UPDATE hub.memberships SET role = $2, updated_at = now() WHERE id = $1 RETURNING id, campaign_id, account_id, role, status`, [membershipId, role]);
			const membership = getMembership(updated.rows[0]);
			const response = {membership};
			await this._pAppendAudit({client, campaignId, actorAccountId: accountId, action: "membership.role_changed", targetType: "membership", targetId: membershipId, details: {role}});
			await this._pAppendEvent({client, campaignId, actorAccountId: accountId, type: "membership.role_changed", aggregateType: "membership", aggregateId: membershipId, payload: {accountId: membership.accountId, role}});
			await this._pSaveReceipt({client, accountId, idempotencyKey, commandType: "membership.role_change", response});
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pRemoveMember ({accountId, campaignId, membershipId, idempotencyKey}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const lockedPrior = await this._pLockCommandReceipt({client, accountId, idempotencyKey});
			await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 6))`, [campaignId]);
			// An exact retry keeps its historical outcome after archive; new commands stay active-only.
			const campaign = (await client.query(`
				SELECT * FROM hub.campaigns
				WHERE id = $1 AND (status = 'active' OR ($2 AND status <> 'deleting'))
				FOR UPDATE
			`, [campaignId, Boolean(lockedPrior)])).rows[0];
			if (!campaign) throw new HubStoreError("CAMPAIGN_NOT_FOUND", `Campaign is unavailable.`, {status: 404});
			if (lockedPrior) {
				// Current manager authority precedes replay, with Memory's 404/403 split for an unseated/demoted actor.
				await this._pGetMembershipForUpdate({client, accountId, campaignId, roles: ["dm", "co_dm"], isRequireActiveCampaign: false});
				const prior = await this._pResolveLockedCommandReceipt({client, prior: lockedPrior});
				await client.query("COMMIT");
				return prior;
			}
			// Same split as Memory and the replay path: unseated actor 404, seated actor without a manager role 403.
			await this._pGetMembershipForUpdate({client, accountId, campaignId, roles: ["dm", "co_dm"]});
			const targetDiscovery = (await client.query(`
				SELECT account_id
				FROM hub.memberships
				WHERE id = $1 AND campaign_id = $2
			`, [membershipId, campaignId])).rows[0];
			if (!targetDiscovery) throw new HubStoreError("MEMBERSHIP_NOT_FOUND", `Membership was not found.`, {status: 404});
			const memberships = await this._pLockSemanticMemberships({
				client,
				campaignId,
				accountIds: [accountId, targetDiscovery.account_id],
			});
			const actor = memberships.get(accountId);
			if (!actor || actor.status !== "active" || !["dm", "co_dm"].includes(actor.role)) {
				throw new HubStoreError("FORBIDDEN", `Campaign role is not allowed.`, {status: 403});
			}
			const target = memberships.get(targetDiscovery.account_id);
			if (!target || target.id !== membershipId) throw new HubStoreError("MEMBERSHIP_NOT_FOUND", `Membership was not found.`, {status: 404});
			if (target.accountId === campaign.owner_account_id) throw new HubStoreError("MEMBERSHIP_OWNER_PROTECTED", `Campaign owner cannot be removed.`, {status: 409});
			if (target.status !== "active") {
				const response = {membership: target, removedAccountId: target.accountId, detachedCharacterIds: []};
				await this._pSaveReceipt({client, accountId, idempotencyKey, commandType: "membership.remove", response});
				await client.query("COMMIT");
				return response;
			}
			if (campaign.owner_account_id !== accountId && (actor.role !== "co_dm" || !["player", "spectator"].includes(target.role))) {
				throw new HubStoreError("FORBIDDEN", `This member cannot be removed by the current role.`, {status: 403});
			}
			const response = await this._pRemoveMembershipLifecycle({client, campaignId, membership: target, actorAccountId: accountId, status: "removed"});
			await this._pSaveReceipt({client, accountId, idempotencyKey, commandType: "membership.remove", response});
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pLeaveCampaign ({accountId, campaignId, idempotencyKey}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			// Deliberately replay-first: the command removes the actor's own seat, and the actor-bound receipt
			// discloses only that actor's own historical departure.
			const prior = await this._pLockCommand({client, accountId, idempotencyKey});
			if (prior) {
				await client.query("COMMIT");
				return prior;
			}
			await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 6))`, [campaignId]);
			const campaign = (await client.query(`SELECT * FROM hub.campaigns WHERE id = $1 AND status = 'active' FOR UPDATE`, [campaignId])).rows[0];
			if (!campaign) throw new HubStoreError("CAMPAIGN_NOT_FOUND", `Campaign is unavailable.`, {status: 404});
			const membership = (await this._pLockSemanticMemberships({
				client,
				campaignId,
				accountIds: [accountId],
			})).get(accountId);
			if (!membership || membership.status !== "active") {
				throw new HubStoreError("CAMPAIGN_NOT_FOUND", `Campaign is unavailable.`, {status: 404});
			}
			if (campaign.owner_account_id === accountId) throw new HubStoreError("MEMBERSHIP_OWNER_PROTECTED", `Transfer ownership or archive the campaign before leaving.`, {status: 409});
			const response = await this._pRemoveMembershipLifecycle({client, campaignId, membership, actorAccountId: accountId, status: "left"});
			await this._pSaveReceipt({client, accountId, idempotencyKey, commandType: "membership.leave", response});
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	/** Reads the campaign's active rules version under the campaign share lock (ADR 0021 policy pin). */
	async _pGetActiveRulesVersionForShare ({client, campaignId}) {
		const result = await client.query(`
			SELECT c.active_rules_version_id, r.id, r.schema_version, r.rules
			FROM hub.campaigns c
			LEFT JOIN hub.rules_versions r ON r.id = c.active_rules_version_id
			WHERE c.id = $1 AND c.status = 'active'
			FOR SHARE OF c
		`, [campaignId]);
		if (!result.rowCount) throw new HubStoreError("CAMPAIGN_NOT_FOUND", `Campaign is unavailable.`, {status: 404});
		const row = result.rows[0];
		return {
			activeRulesVersionId: row.active_rules_version_id || null,
			activeRulesVersion: row.id ? {id: row.id, schemaVersion: row.schema_version, rules: row.rules} : null,
		};
	}

	/**
	 * A withdrawal whose receipt expired already committed; recovery must read current state rather than
	 * debit the stash a second time under the same command identity.
	 */
	async _pAssertWithdrawalReceiptNotExpired ({client, campaignId, accountId, actorCommandId}) {
		const result = await client.query(`
			SELECT 1
			FROM hub.transfers
			WHERE campaign_id = $1 AND actor_account_id = $2 AND payload->>'_actorCommandId' = $3
			LIMIT 1
		`, [campaignId, accountId, actorCommandId]);
		if (result.rowCount) throw getWithdrawalResultExpiredError();
	}

	async pProposeTransfer ({accountId, campaignId, sourceKind, sourceId, targetKind, targetId, payload, rulesVersionId = null, intent = null, idempotencyKey}) {
		const actorCommandId = this._normalizeIdempotencyKey(idempotencyKey).key;
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const lockedPrior = await this._pLockCommandReceipt({client, accountId, idempotencyKey});
			if (lockedPrior) {
				// Exact retries keep their historical outcome (including after archive) under current membership;
				// a changed body is disclosed only after that authority check.
				const priorMembership = await this._pGetMembershipForUpdate({client, accountId, campaignId, isRequireActiveCampaign: false});
				const prior = await this._pResolveLockedCommandReceipt({client, prior: lockedPrior});
				const response = await this._pProjectTransferResponseForViewer({client, response: prior, accountId, campaignId, membership: priorMembership});
				await client.query("COMMIT");
				return response;
			}
			const membership = await this._pGetMembershipForUpdate({client, accountId, campaignId, roles: ["dm", "co_dm", "player"]});
			if (sourceKind === targetKind && sourceId === targetId) {
				throw new HubStoreError("TRANSFER_TARGET_INVALID", `Choose a different transfer destination.`, {status: 400});
			}
			await this._pLockInventoryParticipants({client, ids: [sourceId, targetId]});
			await this._pLockCharactersForUpdate({
				client,
				campaignId,
				characterIds: [sourceKind === "character" && sourceId, targetKind === "character" && targetId],
			});
			const source = await this._pGetTransferContainer({client, campaignId, kind: sourceKind, id: sourceId, actorAccountId: accountId});
			const target = await this._pGetTransferContainer({client, campaignId, kind: targetKind, id: targetId, actorAccountId: accountId});
			if (targetKind === "character") {
				this._assertTargetable({character: target.character, accountId, role: membership.role});
			}
			if (sourceKind === "character" && source.ownerAccountId !== accountId) throw new HubStoreError("FORBIDDEN", `Only the owner can transfer from this character.`, {status: 403});
			const isDm = ["dm", "co_dm"].includes(membership.role);
			const isWithdraw = intent == null
				? false
				: assertStashWithdrawAuthority({
					intent,
					role: membership.role,
					accountId,
					sourceKind,
					targetKind,
					targetOwnerAccountId: target.ownerAccountId,
					rulesVersionId,
					...await this._pGetActiveRulesVersionForShare({client, campaignId}),
				});
			const isPlayerStashRequest = sourceKind === "party_inventory" && !isDm && !isWithdraw;
			if (
				isPlayerStashRequest
				&& (
					targetKind !== "character"
					|| target.ownerAccountId !== accountId
				)
			) {
				throw new HubStoreError("FORBIDDEN", `Players can only request party inventory for one of their own characters.`, {status: 403});
			}
			const isDirectAuthority = isWithdraw || isDirectTransferAuthority({
				role: membership.role,
				accountId,
				sourceKind,
				targetKind,
				targetOwnerAccountId: target.ownerAccountId,
			});
			if (isWithdraw) await this._pAssertWithdrawalReceiptNotExpired({client, campaignId, accountId, actorCommandId});
			const prepared = isPlayerStashRequest
				? prepareTransferRequest({container: source.container, payload})
				: removeTransferPayload({container: source.container, payload});
			let directTargetAfter = null;
			if (isDirectAuthority) {
				directTargetAfter = addTransferPayload({container: target.container, escrow: prepared.escrow});
				if (target.character) {
					const enforcement = await this._pGetCampaignContentEnforcement({client, campaignId});
					assertCampaignContentPolicyVersion({...enforcement, rulesVersionId});
					assertCharacterCampaignContentMutation({
						...enforcement,
						before: target.container,
						after: directTargetAfter,
						rulesVersionId: enforcement.activeRulesVersionId,
					});
				}
			}
			if (!isPlayerStashRequest) await source.pWrite(prepared.container);
			if (directTargetAfter) await target.pWrite(directTargetAfter);
			const transferId = crypto.randomUUID();
			const inserted = await client.query(`
				INSERT INTO hub.transfers (
					id, campaign_id, actor_account_id,
					source_character_id, source_party_inventory_id,
					target_character_id, target_party_inventory_id,
					status, payload
				) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
				RETURNING *
			`, [
				transferId,
				campaignId,
				accountId,
				sourceKind === "character" ? sourceId : null,
				sourceKind === "party_inventory" ? sourceId : null,
				targetKind === "character" ? targetId : null,
				targetKind === "party_inventory" ? targetId : null,
				isPlayerStashRequest ? "proposed" : isDirectAuthority ? "committed" : "reserved",
				JSON.stringify({
					...(isPlayerStashRequest
						? {request: prepared.request, preview: prepared.preview}
						: {escrow: prepared.escrow}),
					_actorCommandId: actorCommandId,
					_sourceRevision: source.sourceRevision,
					...(isWithdraw ? {_intent: TRANSFER_INTENT_WITHDRAW} : {}),
				}),
			]);
			const transfer = this._getTransfer(inserted.rows[0]);
			if (isDirectAuthority) {
				await this._pAppendAudit({client, campaignId, actorAccountId: accountId, action: "transfer.committed", targetType: "transfer", targetId: transferId});
			}
			await this._pAppendEvent({
				client,
				campaignId,
				actorAccountId: accountId,
				type: `transfer.${transfer.status}`,
				aggregateType: "transfer",
				aggregateId: transferId,
				visibility: "explicit_accounts",
				visibleAccountIds: [...new Set([accountId, target.ownerAccountId].filter(Boolean))],
				payload: {sourceKind, sourceId, targetKind, targetId},
			});
			if (isWithdraw) {
				await this._pAppendEvent({
					client,
					campaignId,
					actorAccountId: accountId,
					type: STASH_WITHDRAW_ACTIVITY_EVENT_TYPE,
					aggregateType: "campaign",
					aggregateId: campaignId,
					visibility: "all_members",
					payload: getStashWithdrawActivityPayload(prepared.escrow),
				});
			}
			if (isDirectAuthority && sourceKind === "party_inventory") {
				await this._pCancelInsufficientStashRequests({
					client,
					campaignId,
					partyInventoryId: sourceId,
					container: prepared.container,
					actorAccountId: accountId,
					excludeTransferId: transferId,
				});
			}
			const response = await this._pProjectTransferResponseForViewer({
				client,
				response: {transfer},
				accountId,
				campaignId,
				membership,
			});
			await this._pSaveReceipt({client, accountId, idempotencyKey, commandType: "transfer.propose", response});
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pResolveTransfer ({accountId, campaignId, transferId, decision, rulesVersionId = null, idempotencyKey}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const lockedPrior = await this._pLockCommandReceipt({client, accountId, idempotencyKey});
			if (lockedPrior) {
				// Authority first: a caller who has lost campaign access learns nothing about the receipt, including
				// whether a changed body reused its key; an exact retry keeps its historical outcome otherwise.
				const viewerMembership = await this._pGetMembershipForUpdate({client, accountId, campaignId, isRequireActiveCampaign: false});
				const receipt = await this._pResolveLockedCommandReceipt({client, prior: lockedPrior});
				const response = await this._pProjectTransferResponseForViewer({client, response: receipt, accountId, campaignId, membership: viewerMembership});
				await client.query("COMMIT");
				return response;
			}
			// Membership first: whether a transfer id exists or is still open is campaign state, not disclosed
			// to a non-member, spectator, or caller on an archived campaign.
			const membership = await this._pGetMembershipForUpdate({client, accountId, campaignId, roles: ["dm", "co_dm", "player"]});
			const transferLookup = await client.query(`SELECT * FROM hub.transfers WHERE campaign_id = $1 AND id = $2 AND status IN ('proposed', 'reserved')`, [campaignId, transferId]);
			if (!transferLookup.rowCount) throw new HubStoreError("TRANSFER_NOT_FOUND", `Transfer was not found.`, {status: 404});
			const transferPre = this._getTransfer(transferLookup.rows[0]);
			await this._pLockInventoryParticipants({client, ids: [transferPre.sourceId, transferPre.targetId]});
			const transferResult = await client.query(`SELECT * FROM hub.transfers WHERE campaign_id = $1 AND id = $2 AND status IN ('proposed', 'reserved') FOR UPDATE`, [campaignId, transferId]);
			if (!transferResult.rowCount) throw new HubStoreError("TRANSFER_NOT_FOUND", `Transfer was not found.`, {status: 404});
			const transfer = this._getTransfer(transferResult.rows[0]);
			await this._pLockCharactersForUpdate({
				client,
				campaignId,
				characterIds: [
					transfer.sourceKind === "character" && transfer.sourceId,
					transfer.targetKind === "character" && transfer.targetId,
				],
			});
			const target = await this._pGetTransferContainer({client, campaignId, kind: transfer.targetKind, id: transfer.targetId, actorAccountId: accountId});
			const isActorCancelling = decision === "reject" && transfer.actorAccountId === accountId;
			const isDm = ["dm", "co_dm"].includes(membership.role);
			const canResolve = transfer.status === "proposed"
				? isActorCancelling || isDm
				: isActorCancelling || (transfer.targetKind === "character"
					? target.ownerAccountId === accountId || isDm
					: isDm);
			if (!canResolve) throw new HubStoreError("FORBIDDEN", `Cannot resolve this transfer.`, {status: 403});
			let resolvedPayload = {...transfer.payload, _actorCommandId: transfer.actorCommandId};
			let remainingStash = null;
			if (transfer.status === "proposed") {
				if (decision === "accept") {
					const source = await this._pGetTransferContainer({client, campaignId, kind: transfer.sourceKind, id: transfer.sourceId, actorAccountId: accountId});
					const removed = removeTransferPayload({container: source.container, payload: transfer.payload.request});
					const after = addTransferPayload({container: target.container, escrow: removed.escrow});
					if (target.character) {
						const enforcement = await this._pGetCampaignContentEnforcement({client, campaignId});
						assertCampaignContentPolicyVersion({...enforcement, rulesVersionId});
						assertCharacterCampaignContentMutation({
							...enforcement,
							before: target.container,
							after,
							rulesVersionId: enforcement.activeRulesVersionId,
						});
					}
					await source.pWrite(removed.container);
					await target.pWrite(after);
					if (transfer.sourceKind === "party_inventory") remainingStash = removed.container;
					resolvedPayload = {...transfer.payload, escrow: removed.escrow, _actorCommandId: transfer.actorCommandId};
				}
			} else {
				const destination = decision === "accept"
					? target
					: await this._pGetTransferContainer({client, campaignId, kind: transfer.sourceKind, id: transfer.sourceId, actorAccountId: accountId});
				const after = addTransferPayload({
					container: destination.container,
					escrow: transfer.payload.escrow,
					isRestore: decision !== "accept",
				});
				if (decision === "accept" && destination.character) {
					const enforcement = await this._pGetCampaignContentEnforcement({client, campaignId});
					assertCampaignContentPolicyVersion({...enforcement, rulesVersionId});
					assertCharacterCampaignContentMutation({
						...enforcement,
						before: destination.container,
						after,
						rulesVersionId: enforcement.activeRulesVersionId,
					});
				}
				await destination.pWrite(after);
			}
			const status = decision === "accept" ? "committed" : "rejected";
			const updated = await client.query(`UPDATE hub.transfers SET status = $2, payload = $3::jsonb, updated_at = now() WHERE id = $1 RETURNING *`, [transferId, status, JSON.stringify(resolvedPayload)]);
			const transferNxt = this._getTransfer(updated.rows[0]);
			await this._pAppendAudit({client, campaignId, actorAccountId: accountId, action: `transfer.${status}`, targetType: "transfer", targetId: transferId});
			await this._pAppendEvent({
				client,
				campaignId,
				actorAccountId: accountId,
				type: `transfer.${status}`,
				aggregateType: "transfer",
				aggregateId: transferId,
				visibility: "explicit_accounts",
				visibleAccountIds: [...new Set([transfer.actorAccountId, target.ownerAccountId].filter(Boolean))],
				payload: {
					sourceKind: transfer.sourceKind,
					sourceId: transfer.sourceId,
					targetKind: transfer.targetKind,
					targetId: transfer.targetId,
				},
			});
			if (remainingStash) {
				await this._pCancelInsufficientStashRequests({
					client,
					campaignId,
					partyInventoryId: transfer.sourceId,
					container: remainingStash,
					actorAccountId: accountId,
					excludeTransferId: transfer.id,
				});
			}
			const response = await this._pProjectTransferResponseForViewer({
				client,
				response: {transfer: transferNxt},
				accountId,
				campaignId,
				membership,
			});
			await this._pSaveReceipt({client, accountId, idempotencyKey, commandType: "transfer.resolve", response});
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pListTransfers ({accountId, campaignId}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const membership = await this._pGetMembershipForShare({client, accountId, campaignId});
			const result = await client.query(`
				SELECT
					t.*,
					sc.owner_account_id AS source_owner_account_id,
					sc.campaign_id AS source_character_campaign_id,
					sc.status AS source_character_status,
					sc.data->>'name' AS source_character_name,
					sc.projection_policy AS source_projection_policy,
					sc.revision AS source_character_revision,
					sc.projection_revision AS source_character_projection_revision,
					sc.target_ref AS source_character_target_ref,
					tc.owner_account_id AS target_owner_account_id,
					tc.campaign_id AS target_character_campaign_id,
					tc.status AS target_character_status,
					tc.data->>'name' AS target_character_name,
					tc.projection_policy AS target_projection_policy,
					tc.revision AS target_character_revision,
					tc.projection_revision AS target_character_projection_revision,
					tc.target_ref AS target_character_target_ref
				FROM hub.transfers t
				LEFT JOIN hub.characters sc ON sc.id = t.source_character_id
				LEFT JOIN hub.characters tc ON tc.id = t.target_character_id
				WHERE t.campaign_id = $1
					AND ($2::boolean OR t.actor_account_id = $3 OR sc.owner_account_id = $3 OR tc.owner_account_id = $3)
				ORDER BY t.created_at DESC
			`, [campaignId, ["dm", "co_dm"].includes(membership.role), accountId]);
			const transfers = result.rows
				.map(row => projectTransferForViewer({
					transfer: this._getTransfer(row),
					accountId,
					role: membership.role,
					getCharacterOwnerId: characterId => {
						if (characterId === row.source_character_id) return row.source_owner_account_id;
						if (characterId === row.target_character_id) return row.target_owner_account_id;
						return null;
					},
					getCharacterDisplaySnapshot: characterId => {
						const prefix = characterId === row.source_character_id
							? "source"
							: characterId === row.target_character_id ? "target" : null;
						if (!prefix || !row[`${prefix}_owner_account_id`]) return null;
						return getTransferCharacterDisplaySnapshot({
							character: {
								id: characterId,
								campaignId: row[`${prefix}_character_campaign_id`],
								ownerAccountId: row[`${prefix}_owner_account_id`],
								status: row[`${prefix}_character_status`],
								data: {name: row[`${prefix}_character_name`]},
								projectionPolicy: row[`${prefix}_projection_policy`],
								revision: row[`${prefix}_character_revision`],
								projectionRevision: row[`${prefix}_character_projection_revision`],
								targetRef: row[`${prefix}_character_target_ref`],
							},
							transferCampaignId: row.campaign_id,
							viewerAccountId: accountId,
							viewerRole: membership.role,
						});
					},
				}))
				.filter(Boolean);
			await client.query("COMMIT");
			return transfers;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pGetAccountDeletion ({accountId}) {
		const result = await this._pool.query(`
			SELECT status, deletion_requested_at, purge_after
			FROM hub.accounts
			WHERE id = $1
		`, [accountId]);
		if (!result.rowCount) throw new HubStoreError("ACCOUNT_NOT_FOUND", `Account was not found.`, {status: 404});
		return {
			status: result.rows[0].status,
			deletionRequestedAt: result.rows[0].deletion_requested_at,
			purgeAfter: result.rows[0].purge_after,
		};
	}

	async pRequestAccountDeletion ({accountId, sessionId = null, idempotencyKey, graceMs = 7 * 24 * 60 * 60 * 1000}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const prior = await this._pLockCommand({client, accountId, idempotencyKey});
			await this._pLockOperatorNamespace(client);
			const lockedEntitlements = await this._pLockEntitlementRows({client});
			await this._pAssertFreshReauthentication({client, accountId, sessionId});
			if (prior) {
				await client.query("COMMIT");
				return prior;
			}
			const isOperator = lockedEntitlements.some(row => (
				row.account_id === accountId
				&& row.entitlement_name === PLATFORM_OPERATE_ENTITLEMENT
				&& row.revoked_at == null
			));
			if (isOperator) {
				const activeOperators = await client.query(`
					SELECT count(*)::integer AS count
					FROM hub.account_entitlements entitlement
					JOIN hub.accounts account ON account.id = entitlement.account_id
					WHERE entitlement.entitlement_name = $1
						AND entitlement.revoked_at IS NULL
						AND account.status = 'active'
				`, [PLATFORM_OPERATE_ENTITLEMENT]);
				if (activeOperators.rows[0].count <= 1) {
					throw new HubStoreError("LAST_OPERATOR_PROTECTED", `The final platform operator cannot request deletion.`, {status: 409});
				}
			}
			const account = (await client.query(`SELECT * FROM hub.accounts WHERE id = $1 FOR UPDATE`, [accountId])).rows[0];
			if (!account) throw new HubStoreError("ACCOUNT_NOT_FOUND", `Account was not found.`, {status: 404});
			const owned = await client.query(`SELECT id FROM hub.campaigns WHERE owner_account_id = $1 AND status = 'active' ORDER BY id`, [accountId]);
			if (owned.rowCount) {
				throw new HubStoreError("ACCOUNT_OWNS_CAMPAIGN", `Transfer ownership or archive campaigns before deleting the account.`, {
					status: 409,
					details: {campaignIds: owned.rows.map(row => row.id)},
				});
			}
			let deletion;
			if (account.status === "deletion_requested") {
				deletion = {
					status: account.status,
					deletionRequestedAt: account.deletion_requested_at,
					purgeAfter: account.purge_after,
				};
			} else {
				await client.query(`SELECT set_config('hub.enforce_operator_guard', 'on', true)`);
				const updated = await client.query(`
					UPDATE hub.accounts
					SET status = 'deletion_requested',
						deletion_requested_at = now(),
						purge_after = now() + ($2::bigint * interval '1 millisecond'),
						updated_at = now()
					WHERE id = $1
					RETURNING status, deletion_requested_at, purge_after
				`, [accountId, graceMs]);
				deletion = {
					status: updated.rows[0].status,
					deletionRequestedAt: updated.rows[0].deletion_requested_at,
					purgeAfter: updated.rows[0].purge_after,
				};
			}
			const accountSessions = await client.query(`
				SELECT id
				FROM hub.sessions
				WHERE account_id = $1
				ORDER BY id
				FOR UPDATE
			`, [accountId]);
			const accountSessionIds = accountSessions.rows.map(row => row.id);
			if (accountSessionIds.length) {
				await client.query(`DELETE FROM hub.character_leases WHERE session_id = ANY($1::uuid[])`, [accountSessionIds]);
				await client.query(`DELETE FROM hub.dm_workspace_leases WHERE session_id = ANY($1::uuid[])`, [accountSessionIds]);
			}
			const affectedCampaigns = await client.query(`
				SELECT DISTINCT so.campaign_id
				FROM hub.semantic_operations so
				LEFT JOIN hub.characters source ON source.id = so.source_character_id
				LEFT JOIN hub.characters target ON target.id = so.target_character_id
				WHERE (
					(
						so.target_set_version IS NULL
						AND so.status = 'proposed'
					)
					OR (
						so.target_set_version = 1
						AND so.status IN ('collecting_responses', 'awaiting_source_selection')
					)
				)
					AND (
						so.origin_actor_account_id = $1
						OR source.owner_account_id = $1
						OR target.owner_account_id = $1
						OR EXISTS (
							SELECT 1
							FROM hub.semantic_operation_targets multi_target
							WHERE multi_target.operation_id = so.id
								AND multi_target.target_owner_account_id_at_proposal = $1
						)
					)
				ORDER BY so.campaign_id
			`, [accountId]);
			for (const {campaign_id: affectedCampaignId} of affectedCampaigns.rows) {
				await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 6))`, [affectedCampaignId]);
				const ownedCharacters = await client.query(`
					SELECT id
					FROM hub.characters
					WHERE campaign_id = $1 AND owner_account_id = $2
					ORDER BY id
				`, [affectedCampaignId, accountId]);
				await this._pCancelSemanticOperationsForLifecycle({
					client,
					campaignId: affectedCampaignId,
					actorAccountId: accountId,
					affectedAccountId: accountId,
					characterIds: ownedCharacters.rows.map(row => row.id),
				});
			}
			await this._fnBeforeSensitiveCommit?.({client, operation: "account.deletion_request"});
			await this._pAssertFreshReauthentication({client, accountId, sessionId});
			const sessions = await client.query(`
				UPDATE hub.sessions
				SET revoked_at = COALESCE(revoked_at, now())
				WHERE account_id = $1 AND revoked_at IS NULL
				RETURNING id
			`, [accountId]);
			const revokedSessionIds = sessions.rows.map(row => row.id);
			await this._pAppendAudit({client, actorAccountId: accountId, action: "account.deletion_requested", targetType: "account", targetId: accountId, details: {purgeAfter: deletion.purgeAfter}});
			const response = {deletion, revokedSessionIds};
			await this._pSaveReceipt({client, accountId, idempotencyKey, commandType: "account.deletion_request", response});
			await this._pAssertReauthenticationTimestampFresh({client, accountId, sessionId});
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			if (error?.code === "23514" && /platform operator/i.test(error.message || "")) {
				throw new HubStoreError("LAST_OPERATOR_PROTECTED", `The final platform operator cannot request deletion.`, {status: 409});
			}
			throw error;
		} finally {
			client.release();
		}
	}

	async pCancelAccountDeletion ({accountId, sessionId = null, idempotencyKey}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const prior = await this._pLockCommand({client, accountId, idempotencyKey});
			await this._pLockOperatorNamespace(client);
			await this._pLockEntitlementRows({client, accountIds: [accountId]});
			await this._pAssertFreshReauthentication({client, accountId, sessionId});
			if (prior) {
				await client.query("COMMIT");
				return prior;
			}
			await this._fnBeforeSensitiveCommit?.({client, operation: "account.deletion_cancel"});
			await this._pAssertFreshReauthentication({client, accountId, sessionId});
			const updated = await client.query(`
				UPDATE hub.accounts
				SET status = 'active', deletion_requested_at = NULL, purge_after = NULL, updated_at = now()
				WHERE id = $1 AND status = 'deletion_requested'
				RETURNING status, deletion_requested_at, purge_after
			`, [accountId]);
			if (!updated.rowCount) throw new HubStoreError("ACCOUNT_DELETION_NOT_PENDING", `Account deletion is not pending.`, {status: 409});
			const deletion = {
				status: updated.rows[0].status,
				deletionRequestedAt: updated.rows[0].deletion_requested_at,
				purgeAfter: updated.rows[0].purge_after,
			};
			await this._pAppendAudit({client, actorAccountId: accountId, action: "account.deletion_cancelled", targetType: "account", targetId: accountId});
			const response = {deletion};
			await this._pSaveReceipt({client, accountId, idempotencyKey, commandType: "account.deletion_cancel", response});
			await this._pAssertFreshReauthentication({client, accountId, sessionId});
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pPurgeDueAccounts ({limit = 100} = {}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const accountCandidates = await client.query(`
				SELECT id
				FROM hub.accounts
				WHERE status = 'deletion_requested' AND purge_after <= now()
				ORDER BY purge_after, id
				LIMIT $1
			`, [limit]);
			const purgedAccountIds = [];
			const blockedAccountIds = [];
			for (const candidate of accountCandidates.rows) {
				let lockedEntitlements = [];
				if (this._isAccountEntitlementsEnabled) {
					await this._pLockOperatorNamespace(client);
					lockedEntitlements = await this._pLockEntitlementRows({client});
				}
				const accountResult = await client.query(`
					SELECT *
					FROM hub.accounts
					WHERE id = $1
						AND status = 'deletion_requested'
						AND purge_after <= now()
					FOR UPDATE SKIP LOCKED
				`, [candidate.id]);
				const account = accountResult.rows[0];
				if (!account) continue;
				if (
					this._isAccountEntitlementsEnabled
					&& lockedEntitlements.some(row => (
						row.account_id === account.id
						&& row.entitlement_name === PLATFORM_OPERATE_ENTITLEMENT
						&& row.revoked_at == null
					))
				) {
					const activeOperators = await client.query(`
						SELECT count(*)::integer AS count
						FROM hub.account_entitlements entitlement
						JOIN hub.accounts operator_account ON operator_account.id = entitlement.account_id
						WHERE entitlement.entitlement_name = $1
							AND entitlement.revoked_at IS NULL
							AND operator_account.status = 'active'
					`, [PLATFORM_OPERATE_ENTITLEMENT]);
					if (activeOperators.rows[0].count < 1) {
						blockedAccountIds.push(account.id);
						continue;
					}
				}
				const blockingCampaign = await client.query(`SELECT 1 FROM hub.campaigns WHERE owner_account_id = $1 AND status <> 'archived' LIMIT 1`, [account.id]);
				if (blockingCampaign.rowCount) {
					blockedAccountIds.push(account.id);
					continue;
				}
				const identityLocks = await client.query(`
					SELECT provider, provider_subject
					FROM hub.external_identities
					WHERE account_id = $1
					ORDER BY provider, provider_subject
				`, [candidate.id]);
				for (const identity of identityLocks.rows) {
					await client.query(`
						SELECT pg_advisory_xact_lock(hashtextextended($1 || ':' || $2, 1))
					`, [identity.provider, identity.provider_subject]);
				}
				await client.query(`
					SELECT id
					FROM hub.sessions
					WHERE account_id = $1
					ORDER BY id
					FOR UPDATE
				`, [account.id]);
				await client.query(`
					DELETE FROM hub.character_leases
					WHERE session_id IN (SELECT id FROM hub.sessions WHERE account_id = $1)
						OR character_id IN (SELECT id FROM hub.characters WHERE owner_account_id = $1)
				`, [account.id]);
				await client.query(`
					DELETE FROM hub.dm_workspace_leases
					WHERE session_id IN (SELECT id FROM hub.sessions WHERE account_id = $1)
				`, [account.id]);
				const membershipDiscovery = await client.query(`
					SELECT id, campaign_id, account_id, role, status
					FROM hub.memberships
					WHERE account_id = $1 AND status = 'active'
					ORDER BY campaign_id, id
				`, [account.id]);
				const semanticCampaignDiscovery = await client.query(`
					SELECT DISTINCT operation.campaign_id
					FROM hub.semantic_operations operation
					WHERE operation.target_owner_account_id_at_proposal = $1
						OR operation.source_character_id IN (
							SELECT id FROM hub.characters WHERE owner_account_id = $1
						)
						OR operation.target_character_id IN (
							SELECT id FROM hub.characters WHERE owner_account_id = $1
						)
						OR EXISTS (
							SELECT 1
							FROM hub.semantic_operation_targets target
							WHERE target.operation_id = operation.id
								AND (
									target.target_owner_account_id_at_proposal = $1
									OR target.target_character_id IN (
										SELECT id FROM hub.characters WHERE owner_account_id = $1
									)
								)
						)
				`, [account.id]);
				const campaignIds = [...new Set([
					...membershipDiscovery.rows.map(row => row.campaign_id),
					...semanticCampaignDiscovery.rows.map(row => row.campaign_id),
				])].sort();
				for (const campaignId of campaignIds) {
					await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 6))`, [campaignId]);
				}
				if (campaignIds.length) {
					await client.query(`
						SELECT id
						FROM hub.campaigns
						WHERE id = ANY($1::uuid[])
						ORDER BY id
						FOR UPDATE
					`, [campaignIds]);
				}
				await client.query(`
					DELETE FROM hub.invites
					WHERE created_by_membership_id IN (
						SELECT id FROM hub.memberships WHERE account_id = $1
					)
				`, [account.id]);
				const memberships = membershipDiscovery.rowCount
					? await client.query(`
						SELECT id, campaign_id, account_id, role, status
						FROM hub.memberships
						WHERE id = ANY($1::uuid[]) AND status = 'active'
						ORDER BY campaign_id, account_id, id
						FOR UPDATE
					`, [membershipDiscovery.rows.map(row => row.id)])
					: {rows: []};
				for (const row of memberships.rows) {
					await this._pRemoveMembershipLifecycle({
						client,
						campaignId: row.campaign_id,
						membership: getMembership(row),
						actorAccountId: account.id,
						status: "left",
					});
				}
				await client.query(`
					DELETE FROM hub.pending_actions
					WHERE target_character_id IN (SELECT id FROM hub.characters WHERE owner_account_id = $1)
				`, [account.id]);
				await client.query(`
					DELETE FROM hub.transfers
					WHERE source_character_id IN (SELECT id FROM hub.characters WHERE owner_account_id = $1)
						OR target_character_id IN (SELECT id FROM hub.characters WHERE owner_account_id = $1)
				`, [account.id]);
				await client.query(`DELETE FROM hub.character_leases WHERE character_id IN (SELECT id FROM hub.characters WHERE owner_account_id = $1)`, [account.id]);
				const semanticOperationIds = (await client.query(`
					SELECT operation.id
					FROM hub.semantic_operations operation
					WHERE operation.target_owner_account_id_at_proposal = $1
						OR operation.source_character_id IN (
							SELECT id FROM hub.characters WHERE owner_account_id = $1
						)
						OR operation.target_character_id IN (
							SELECT id FROM hub.characters WHERE owner_account_id = $1
						)
						OR EXISTS (
							SELECT 1
							FROM hub.semantic_operation_targets target
							WHERE target.operation_id = operation.id
								AND (
									target.target_owner_account_id_at_proposal = $1
									OR target.target_character_id IN (
										SELECT id FROM hub.characters WHERE owner_account_id = $1
									)
								)
						)
						OR operation.campaign_id IN (
							SELECT id
							FROM hub.campaigns
							WHERE owner_account_id = $1 AND status = 'archived'
						)
					ORDER BY operation.id
					FOR UPDATE OF operation
				`, [account.id])).rows.map(row => row.id);
				if (semanticOperationIds.length) {
					await this._pCancelMultiTargetParentsForHistoryDeletion({
						client,
						operationIds: semanticOperationIds,
						actorAccountId: account.id,
					});
					await client.query(`
						DELETE FROM hub.semantic_operation_finalizations
						WHERE operation_id = ANY($1::uuid[])
					`, [semanticOperationIds]);
					await client.query(`
						DELETE FROM hub.semantic_operation_targets
						WHERE operation_id = ANY($1::uuid[])
					`, [semanticOperationIds]);
					await client.query(`
						DELETE FROM hub.semantic_operation_commands
						WHERE operation_id = ANY($1::uuid[])
					`, [semanticOperationIds]);
					await client.query(`
						DELETE FROM hub.semantic_operations
						WHERE id = ANY($1::uuid[])
					`, [semanticOperationIds]);
				}
				await client.query(`DELETE FROM hub.characters WHERE owner_account_id = $1`, [account.id]);
				await client.query(`DELETE FROM hub.campaigns WHERE owner_account_id = $1 AND status = 'archived'`, [account.id]);
				await client.query(`
					DELETE FROM hub.command_receipts
					WHERE actor_account_id <> $1
						AND command_type IN ('account.entitlement.grant', 'account.entitlement.revoke')
						AND response->'account'->>'id' = $1::text
				`, [account.id]);
				await this._pAppendAudit({client, actorAccountId: account.id, action: "account.deletion_purged", targetType: "account", targetId: account.id});
				await client.query(`DELETE FROM hub.accounts WHERE id = $1`, [account.id]);
				purgedAccountIds.push(account.id);
			}
			await client.query("COMMIT");
			return {purgedAccountIds, blockedAccountIds};
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pExportAccountData ({accountId, sessionId = null}) {
		const status = await this._pool.query(`SELECT status FROM hub.accounts WHERE id = $1`, [accountId]);
		if (status.rows[0]?.status === "deletion_requested") {
			const client = await this._pool.connect();
			try {
				await client.query("BEGIN");
				await this._pLockOperatorNamespace(client);
				await this._pLockEntitlementRows({client, accountIds: [accountId]});
				await this._pAssertFreshReauthentication({client, accountId, sessionId});
				await client.query("COMMIT");
			} catch (error) {
				await client.query("ROLLBACK");
				throw error;
			} finally {
				client.release();
			}
		}
		const [account, identities, sessions, memberships, campaigns, characters, entitlements, audit] = await Promise.all([
			this._pool.query(`SELECT id, display_name, status, deletion_requested_at, purge_after, created_at, updated_at FROM hub.accounts WHERE id = $1`, [accountId]),
			this._pool.query(`
				SELECT
					id AS identity_id, account_id, provider, provider_subject,
					provider_handle, provider_display_name,
					created_at AS identity_created_at, updated_at AS identity_updated_at,
					last_authenticated_at
				FROM hub.external_identities
				WHERE account_id = $1
				ORDER BY created_at, id
			`, [accountId]),
			this._pool.query(`
				SELECT
					id AS session_id, account_id, user_agent, created_at, last_seen_at,
					expires_at, revoked_at, authenticated_via_identity_id,
					recent_reauthenticated_at
				FROM hub.sessions
				WHERE account_id = $1
				ORDER BY created_at, id
			`, [accountId]),
			this._pool.query(`SELECT id, campaign_id, account_id, role, status, created_at, updated_at FROM hub.memberships WHERE account_id = $1`, [accountId]),
			this._pool.query(`
				SELECT c.*
				FROM hub.campaigns c
				JOIN hub.memberships m ON m.campaign_id = c.id
				WHERE m.account_id = $1
			`, [accountId]),
			this._pool.query(`SELECT * FROM hub.characters WHERE owner_account_id = $1`, [accountId]),
			this._pool.query(`
				SELECT *
				FROM hub.account_entitlements
				WHERE account_id = $1
				ORDER BY granted_at, id
			`, [accountId]),
			this._pool.query(`
				SELECT *
				FROM hub.audit_entries
				WHERE actor_account_id = $1
					OR (
						action LIKE 'account.entitlement.%'
						AND details->>'targetAccountId' = $1::text
					)
					ORDER BY created_at
			`, [accountId]),
		]);
		if (!account.rowCount) throw new HubStoreError("ACCOUNT_NOT_FOUND", `Account was not found.`, {status: 404});
		const multiTargetOperations = await this._pExportMultiTargetOperations({accountId});
		return {
			exportedAt: new Date().toISOString(),
			account: getAccount(account.rows[0]),
			externalIdentities: identities.rows.map(getExternalIdentity),
			sessions: sessions.rows.map(getSession),
			memberships: memberships.rows.map(getMembership),
			campaigns: campaigns.rows,
			characters: characters.rows.map(getCharacter),
			entitlements: entitlements.rows
				.map(getAccountEntitlement)
				.map(entitlement => redactEntitlementForAccount({entitlement})),
			multiTargetOperations,
			auditEntries: audit.rows.map(entry => redactEntitlementAuditForAccount({audit: entry, accountId})),
		};
	}

	async _pExportMultiTargetOperations ({accountId}) {
		for (let attempt = 0; attempt < 2; ++attempt) {
			const client = await this._pool.connect();
			try {
				await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
				const membershipResult = await client.query(`
					SELECT campaign_id, account_id, role, status
					FROM hub.memberships
					WHERE account_id = $1
					ORDER BY campaign_id, account_id
					FOR SHARE
				`, [accountId]);
				const membershipsByCampaign = new Map(membershipResult.rows
					.map(row => [row.campaign_id, getMembership(row)]));
				const parentResult = await client.query(`
					SELECT operation.*
					FROM hub.semantic_operations operation
					WHERE operation.target_set_version = 1
						AND (
							operation.origin_actor_account_id = $1
							OR EXISTS (
								SELECT 1
								FROM hub.semantic_operation_targets target
								WHERE target.operation_id = operation.id
									AND target.target_owner_account_id_at_proposal = $1
							)
						)
					ORDER BY operation.created_at, operation.id
				`, [accountId]);
				await this._pLockMultiTargetCharactersForShare({client, operationIds: parentResult.rows.map(row => row.id)});
				const records = [];
				for (const row of parentResult.rows) {
					const operation = this._getSemanticOperation(row);
					const targets = await this._pGetMultiTargetTargets({
						client,
						operationId: operation.id,
						isIncludeLegEventSequence: true,
						isLockCurrentCharacters: true,
					});
					const finalization = await this._pGetMultiTargetFinalization({
						client,
						operationId: operation.id,
						isIncludeSourceEventSequence: true,
					});
					const membership = membershipsByCampaign.get(operation.campaignId);
					records.push(this._getMultiTargetOperationView({
						operation,
						targets,
						finalization,
						accountId,
						role: membership?.status === "active" ? membership.role : "player",
					}));
				}
				await client.query("COMMIT");
				return records;
			} catch (error) {
				await client.query("ROLLBACK");
				if (error?.code === "40001" && attempt === 0) continue;
				throw error;
			} finally {
				client.release();
			}
		}
		throw new Error(`Multi-target account export retry exhausted.`);
	}

	async pArchiveCampaign ({accountId, campaignId, idempotencyKey}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const lockedPrior = await this._pLockCommandReceipt({client, accountId, idempotencyKey});
			await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 6))`, [campaignId]);
			const campaignResult = await client.query(`SELECT * FROM hub.campaigns WHERE id = $1 FOR UPDATE`, [campaignId]);
			const campaign = campaignResult.rows[0];
			// Ownership precedes replay; the replay itself may see the campaign it archived.
			if (!campaign || campaign.owner_account_id !== accountId) throw new HubStoreError("FORBIDDEN", `Only the campaign owner can archive it.`, {status: 403});
			if (lockedPrior) {
				const prior = await this._pResolveLockedCommandReceipt({client, prior: lockedPrior});
				await client.query("COMMIT");
				return prior;
			}
			if (campaign.status !== "active") throw new HubStoreError("CAMPAIGN_NOT_FOUND", `Campaign is unavailable.`, {status: 404});
			const reserved = await client.query(`SELECT 1 FROM hub.transfers WHERE campaign_id = $1 AND status = 'reserved' LIMIT 1 FOR UPDATE`, [campaignId]);
			if (reserved.rowCount) throw new HubStoreError("CAMPAIGN_BUSY", `Resolve reserved transfers before archiving.`, {status: 409});
			const proposedTransfers = await client.query(`SELECT * FROM hub.transfers WHERE campaign_id = $1 AND status = 'proposed' ORDER BY id FOR UPDATE`, [campaignId]);
			for (const row of proposedTransfers.rows) {
				await this._pCancelTransferForLifecycle({
					client,
					row,
					actorAccountId: accountId,
					reason: "campaign_archived",
				});
			}
			await this._pCancelSemanticOperationsForLifecycle({
				client,
				campaignId,
				actorAccountId: accountId,
				isAll: true,
			});
			await client.query(`UPDATE hub.pending_actions SET status = 'cancelled', updated_at = now() WHERE campaign_id = $1 AND status = 'proposed'`, [campaignId]);
			await client.query(`DELETE FROM hub.character_leases WHERE character_id IN (SELECT id FROM hub.characters WHERE campaign_id = $1)`, [campaignId]);
			await client.query(`UPDATE hub.characters SET campaign_id = NULL, client_import_id = NULL, target_ref = gen_random_uuid(), operation_watermark = 0, revision = revision + 1, updated_at = now() WHERE campaign_id = $1`, [campaignId]);
			const updated = await client.query(`UPDATE hub.campaigns SET status = 'archived', updated_at = now() WHERE id = $1 RETURNING *`, [campaignId]);
			await this._pAppendAudit({client, campaignId, actorAccountId: accountId, action: "campaign.archived", targetType: "campaign", targetId: campaignId});
			await this._pAppendEvent({client, campaignId, actorAccountId: accountId, type: "campaign.archived", aggregateType: "campaign", aggregateId: campaignId, payload: {}});
			const response = {campaign: getCampaign(updated.rows[0])};
			await this._pSaveReceipt({client, accountId, idempotencyKey, commandType: "campaign.archive", response});
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}

	async pTransferCampaignOwnership ({accountId, campaignId, targetAccountId, idempotencyKey}) {
		const client = await this._pool.connect();
		try {
			await client.query("BEGIN");
			const lockedPrior = await this._pLockCommandReceipt({client, accountId, idempotencyKey});
			await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 6))`, [campaignId]);
			const campaignResult = await client.query(`SELECT * FROM hub.campaigns WHERE id = $1 FOR UPDATE`, [campaignId]);
			const campaign = campaignResult.rows[0];
			if (lockedPrior) {
				// The transfer removed the actor's ownership itself, so its replay is admitted for a former owner who is
				// still an active member; anyone else receives the fresh non-owner denial.
				const membership = campaign
					? (await client.query(`SELECT status FROM hub.memberships WHERE campaign_id = $1 AND account_id = $2 FOR UPDATE`, [campaignId, accountId])).rows[0]
					: null;
				if (!campaign || (campaign.owner_account_id !== accountId && membership?.status !== "active")) {
					throw new HubStoreError("FORBIDDEN", `Only the campaign owner can transfer ownership.`, {status: 403});
				}
				const prior = await this._pResolveLockedCommandReceipt({client, prior: lockedPrior});
				await client.query("COMMIT");
				return prior;
			}
			if (!campaign || campaign.owner_account_id !== accountId) throw new HubStoreError("FORBIDDEN", `Only the campaign owner can transfer ownership.`, {status: 403});
			const target = await this._pGetMembershipForUpdate({client, accountId: targetAccountId, campaignId, roles: ["dm", "co_dm"]});
			const current = await this._pGetMembershipForUpdate({client, accountId, campaignId});
			await client.query(`UPDATE hub.campaigns SET owner_account_id = $2, updated_at = now() WHERE id = $1`, [campaignId, targetAccountId]);
			await client.query(`UPDATE hub.memberships SET role = 'dm', updated_at = now() WHERE id = $1`, [target.id]);
			if (current.id !== target.id) await client.query(`UPDATE hub.memberships SET role = 'co_dm', updated_at = now() WHERE id = $1`, [current.id]);
			await this._pAppendAudit({client, campaignId, actorAccountId: accountId, action: "campaign.ownership_transferred", targetType: "campaign", targetId: campaignId, details: {targetAccountId}});
			await this._pAppendEvent({client, campaignId, actorAccountId: accountId, type: "campaign.ownership_transferred", aggregateType: "campaign", aggregateId: campaignId, payload: {targetAccountId}});
			const response = {campaign: getCampaign({...campaign, owner_account_id: targetAccountId})};
			await this._pSaveReceipt({client, accountId, idempotencyKey, commandType: "campaign.ownership_transfer", response});
			await client.query("COMMIT");
			return response;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		} finally {
			client.release();
		}
	}
}
