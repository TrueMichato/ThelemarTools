import crypto from "node:crypto";
import {EventEmitter} from "node:events";
import {PostgresHubStore} from "../../../server/src/postgres-hub-store.js";
import {HubRealtime} from "../../../server/src/realtime.js";
import {createSemanticOperationRegistry} from "../../../server/src/semantic-operation-registry.js";
import {getCampaignBrewHash, validateCampaignBrewBundle} from "../../../server/src/campaign-content.js";

const databaseUrl = process.env.HUB_TEST_POSTGRES_URL;
const describePostgres = databaseUrl ? describe : describe.skip;
const providerMetadata = [
	{slug: "github", label: "GitHub"},
	{slug: "discord", label: "Discord"},
];
const providerLinkRedirectUri = "https://localhost:8443/auth/github/callback";
const lifecycleSourceEntity = {type: "ability", uid: "lifecycle aid|tst", version: "provider-disclosure-fixture-v1"};
const lifecycleEffectTemplateId = "provider-disclosure.lifecycle-aid";
const lifecycleBrewContent = [{
	head: {filename: "provider-disclosure-lifecycle.json"},
	body: {
		_meta: {sources: [{json: "TST", abbreviation: "TST", full: "Provider Disclosure Test Source", edition: "2014"}]},
		ability: [{name: "Lifecycle Aid", source: "TST"}],
	},
}];
const lifecycleSemanticOperationRegistry = createSemanticOperationRegistry({
	additionalTemplates: [{
		sourceEntity: lifecycleSourceEntity,
		effectTemplateId: lifecycleEffectTemplateId,
		cost: "none",
		display: {label: "Lifecycle aid"},
		deriveOperation: () => ({kind: "hp.heal", arguments: {amount: 1}}),
	}],
});

function getIdempotency (key, request) {
	return {
		key,
		requestHash: crypto.createHash("sha256").update(JSON.stringify(request)).digest("hex"),
	};
}

class FakeSocket extends EventEmitter {
	readyState = 1;
	sent = [];
	closeCalls = [];

	send (message) { this.sent.push(JSON.parse(message)); }
	close (code = 1000, reason = "") {
		this.closeCalls.push({code, reason});
		this.readyState = 3;
		this.emit("close", {code, reason});
	}
}

async function pCreateAccount (store, label) {
	return store.pUpsertOAuthAccount({
		provider: label === "member" ? "discord" : "github",
		providerSubject: `provider-disclosure-${process.pid}-${crypto.randomUUID()}`,
		displayName: label,
	});
}

async function pCreateSession (store, account, {identityId = null} = {}) {
	const identities = await store.pListExternalIdentities({accountId: account.id});
	const identity = identityId == null
		? identities[0]
		: identities.find(candidate => candidate.id === identityId);
	expect(identity).toBeDefined();
	const session = await store.pCreateSession({
		accountId: account.id,
		tokenHash: crypto.randomBytes(32).toString("hex"),
		expiresAt: new Date(Date.now() + 60_000),
		authenticatedViaIdentityId: identity.id,
	});
	expect(session.authenticatedViaIdentityId).toBe(identity.id);
	const reauthentication = await store._pool.query(`
		UPDATE hub.sessions
		SET recent_reauthenticated_at = clock_timestamp()
		WHERE id = $1
		RETURNING created_at, recent_reauthenticated_at
	`, [session.id]);
	expect(reauthentication.rowCount).toBe(1);
	expect(reauthentication.rows[0].recent_reauthenticated_at.getTime())
		.toBeGreaterThanOrEqual(reauthentication.rows[0].created_at.getTime());
	return {
		...session,
		recentReauthenticatedAt: reauthentication.rows[0].recent_reauthenticated_at,
	};
}

async function pAddConnectionAndWaitForInitialPresence ({realtime, socket, ...connection}) {
	const originalBroadcastPresence = realtime.pBroadcastPresence;
	let initialPresence = null;
	realtime.pBroadcastPresence = args => {
		const pendingPresence = originalBroadcastPresence.call(realtime, args);
		initialPresence ??= pendingPresence;
		return pendingPresence;
	};
	try {
		realtime.addConnection({socket, ...connection});
		expect(initialPresence).not.toBeNull();
		await initialPresence;
		const frames = socket.sent.slice();
		expect(frames.map(frame => frame.type)).toEqual(["subscribed", "presence"]);
		return frames;
	} finally {
		realtime.pBroadcastPresence = originalBroadcastPresence;
	}
}

function expectNoProviderIdentityDisclosure (frames) {
	for (const frame of frames) {
		expect(JSON.stringify(frame)).not.toMatch(/Discord|GitHub|provider|subject|identity|email|handle|token|credential/i);
	}
}

async function pActivateLifecycleFixtureBrew ({store, owner, campaignId}) {
	const contentHash = getCampaignBrewHash(lifecycleBrewContent);
	const created = await store.pCreateBrewBundleVersion({
		accountId: owner.id,
		campaignId,
		contentHash,
		content: lifecycleBrewContent,
		manifest: validateCampaignBrewBundle(lifecycleBrewContent),
		idempotencyKey: crypto.randomUUID(),
	});
	expect(created.brewBundle.contentHash).toBe(contentHash);
	const activated = await store.pActivateBrewBundleVersion({
		accountId: owner.id,
		campaignId,
		brewBundleId: created.brewBundle.id,
		expectedActiveBrewBundleVersionId: null,
		idempotencyKey: crypto.randomUUID(),
	});
	expect(activated.brewBundle).toMatchObject({id: created.brewBundle.id, contentHash});
	const currentContext = await store.pGetCampaignContext({accountId: owner.id, campaignId});
	expect(currentContext.brewBundle).toMatchObject({id: created.brewBundle.id, contentHash});
}

async function pInviteMember ({store, owner, member, campaignId, suffix, role = "player"}) {
	const tokenHash = crypto.createHash("sha256").update(`provider-disclosure-${suffix}-${crypto.randomUUID()}`).digest("hex");
	await store.pCreateInvite({
		accountId: owner.id,
		campaignId,
		role,
		tokenHash,
		expiresAt: new Date(Date.now() + 60_000),
		maxUses: 1,
		idempotencyKey: crypto.randomUUID(),
	});
	await store.pRedeemInvite({
		accountId: member.id,
		tokenHash,
		idempotencyKey: crypto.randomUUID(),
	});
}

async function pLinkProvider ({store, account, session, subject}) {
	const transactionId = crypto.randomUUID();
	const state = crypto.randomBytes(32).toString("hex");
	const stateHash = crypto.createHash("sha256").update(state).digest("hex");
	const intent = await store.pCreateOAuthLinkTransaction({
		accountId: account.id,
		sessionId: session.id,
		transaction: {
			id: transactionId,
			stateHash,
			provider: "github",
			redirectUri: providerLinkRedirectUri,
			returnTo: "/hub.html",
			pkceVerifier: "v".repeat(64),
			oidcNonce: "n".repeat(32),
			expiresAt: new Date(Date.now() + 5 * 60_000),
		},
		idempotencyKey: crypto.randomUUID(),
	});
	expect(intent.transaction).toMatchObject({
		id: transactionId,
		provider: "github",
		operation: "link",
		initiatingAccountId: account.id,
		initiatingSessionId: session.id,
		redirectUri: providerLinkRedirectUri,
	});
	const consumed = await store.pConsumeOAuthTransaction({
		id: transactionId,
		stateHash,
		provider: "github",
		operation: "link",
		redirectUri: providerLinkRedirectUri,
	});
	expect(consumed).toMatchObject({
		id: transactionId,
		provider: "github",
		operation: "link",
		initiatingAccountId: account.id,
		initiatingSessionId: session.id,
	});
	return store.pCompleteOAuthLink({
		identity: {provider: "github", subject, displayName: "Synthetic provider identity"},
		tokenHash: crypto.randomBytes(32).toString("hex"),
		expiresAt: new Date(Date.now() + 60_000),
		currentAccountId: account.id,
		currentSessionId: session.id,
		oauthTransactionId: transactionId,
		availableProviders: ["discord", "github"],
	});
}

function pPauseNextProviderLabelAuthorityRead (store) {
	const original = store.pWithProviderLabelRosterAuthority.bind(store);
	let resolveStarted;
	let release;
	const started = new Promise(resolve => { resolveStarted = resolve; });
	const gate = new Promise(resolve => { release = resolve; });
	let isPaused = false;
	store.pWithProviderLabelRosterAuthority = args => original({
		...args,
		fnWithAuthority: async authority => {
			if (!isPaused) {
				isPaused = true;
				resolveStarted();
				await gate;
			}
			return args.fnWithAuthority(authority);
		},
	});
	return {
		started,
		release,
		restore: () => { store.pWithProviderLabelRosterAuthority = original; },
	};
}

function pObserveCampaignExclusiveLockAttempt (store) {
	const originalConnect = store._pool.connect;
	let resolveAttempt;
	const attempted = new Promise(resolve => { resolveAttempt = resolve; });
	const wrapClient = client => {
		const originalQuery = client.query;
		const pOriginalQuery = originalQuery.bind(client);
		const originalRelease = client.release;
		const pOriginalRelease = originalRelease.bind(client);
		const restoreClient = () => {
			client.query = originalQuery;
			client.release = originalRelease;
		};
		client.query = (query, ...queryArgs) => {
			const text = typeof query === "string" ? query : query?.text;
			if (typeof text === "string" && text.includes("pg_advisory_xact_lock(hashtextextended($1, 6))")) {
				resolveAttempt();
			}
			return pOriginalQuery(query, ...queryArgs);
		};
		client.release = (...releaseArgs) => {
			restoreClient();
			return pOriginalRelease(...releaseArgs);
		};
		return {
			client,
			release: (...releaseArgs) => {
				restoreClient();
				return pOriginalRelease(...releaseArgs);
			},
		};
	};
	store._pool.connect = (...args) => {
		const callback = args.find(arg => typeof arg === "function");
		if (callback) {
			const callbackIndex = args.indexOf(callback);
			const callbackArgs = [...args];
			callbackArgs[callbackIndex] = (error, client, release) => {
				if (error || !client) return callback(error, client, release);
				const wrapped = wrapClient(client);
				return callback(null, wrapped.client, wrapped.release);
			};
			return originalConnect.apply(store._pool, callbackArgs);
		}
		return Promise.resolve(originalConnect.apply(store._pool, args)).then(client => wrapClient(client).client);
	};
	return {
		attempted,
		restore: () => { store._pool.connect = originalConnect; },
	};
}

function pPauseAfterCampaignExclusiveLock (store) {
	const originalConnect = store._pool.connect;
	let resolveAcquired;
	let releaseGate;
	let isPaused = false;
	const acquired = new Promise(resolve => { resolveAcquired = resolve; });
	const gate = new Promise(resolve => { releaseGate = resolve; });
	const wrapClient = client => {
		const originalQuery = client.query;
		const pOriginalQuery = originalQuery.bind(client);
		const originalRelease = client.release;
		const pOriginalRelease = originalRelease.bind(client);
		const restoreClient = () => {
			client.query = originalQuery;
			client.release = originalRelease;
		};
		client.query = (query, ...queryArgs) => {
			const text = typeof query === "string" ? query : query?.text;
			const result = pOriginalQuery(query, ...queryArgs);
			if (!isPaused && typeof text === "string" && text.includes("pg_advisory_xact_lock(hashtextextended($1, 6))")) {
				isPaused = true;
				return Promise.resolve(result).then(async value => {
					resolveAcquired();
					await gate;
					return value;
				});
			}
			return result;
		};
		client.release = (...releaseArgs) => {
			restoreClient();
			return pOriginalRelease(...releaseArgs);
		};
		return {
			client,
			release: (...releaseArgs) => {
				restoreClient();
				return pOriginalRelease(...releaseArgs);
			},
		};
	};
	store._pool.connect = (...args) => {
		const callback = args.find(arg => typeof arg === "function");
		if (callback) {
			const callbackIndex = args.indexOf(callback);
			const callbackArgs = [...args];
			callbackArgs[callbackIndex] = (error, client, release) => {
				if (error || !client) return callback(error, client, release);
				const wrapped = wrapClient(client);
				return callback(null, wrapped.client, wrapped.release);
			};
			return originalConnect.apply(store._pool, callbackArgs);
		}
		return Promise.resolve(originalConnect.apply(store._pool, args)).then(client => wrapClient(client).client);
	};
	return {
		acquired,
		release: () => releaseGate(),
		restore: () => { store._pool.connect = originalConnect; },
	};
}

async function pTryCampaignExclusiveLock (store, campaignId) {
	const client = await store._pool.connect();
	try {
		await client.query("BEGIN");
		try {
			const result = await client.query(`
				SELECT pg_try_advisory_xact_lock(hashtextextended($1, 6)) AS acquired
			`, [campaignId]);
			await client.query("COMMIT");
			return result.rows[0].acquired;
		} catch (error) {
			await client.query("ROLLBACK").catch(() => {});
			throw error;
		}
	} finally {
		client.release();
	}
}

function pPauseAccountDeletionAfterSessionLocks (store) {
	const originalConnect = store._pool.connect;
	let resolveDeletionSessionLock;
	let resolveAuthoritySessionLockAttempt;
	let releaseDeletionGate;
	let isDeletionPaused = false;
	const deletionSessionLock = new Promise(resolve => { resolveDeletionSessionLock = resolve; });
	const authoritySessionLockAttempt = new Promise(resolve => { resolveAuthoritySessionLockAttempt = resolve; });
	const deletionGate = new Promise(resolve => { releaseDeletionGate = resolve; });
	const wrapClient = (client, release = null) => {
		const originalQuery = client.query;
		const originalRelease = client.release;
		const restoreClient = () => {
			client.query = originalQuery;
			client.release = originalRelease;
		};
		const releaseClient = (...args) => {
			restoreClient();
			return (release || originalRelease).apply(client, args);
		};
		client.query = (query, ...queryArgs) => {
			const text = typeof query === "string" ? query : query?.text;
			if (typeof text === "string" && text.includes("FROM hub.sessions s") && text.includes("FOR SHARE OF s")) {
				resolveAuthoritySessionLockAttempt();
			}
			const result = originalQuery.call(client, query, ...queryArgs);
			if (
				!isDeletionPaused
				&& typeof text === "string"
				&& text.includes("FROM hub.sessions")
				&& text.includes("ORDER BY id")
				&& text.includes("FOR UPDATE")
			) {
				isDeletionPaused = true;
				return Promise.resolve(result).then(async value => {
					resolveDeletionSessionLock();
					await deletionGate;
					return value;
				});
			}
			return result;
		};
		client.release = releaseClient;
		return {client, release: releaseClient};
	};
	store._pool.connect = (...args) => {
		const callback = args.find(arg => typeof arg === "function");
		if (callback) {
			const callbackIndex = args.indexOf(callback);
			const callbackArgs = [...args];
			callbackArgs[callbackIndex] = (error, client, release) => {
				if (error || !client) return callback(error, client, release);
				const wrapped = wrapClient(client, release);
				return callback(null, wrapped.client, wrapped.release);
			};
			return originalConnect.apply(store._pool, callbackArgs);
		}
		return Promise.resolve(originalConnect.apply(store._pool, args))
			.then(client => wrapClient(client).client);
	};
	return {
		deletionSessionLock,
		authoritySessionLockAttempt,
		release: () => releaseDeletionGate(),
		restore: () => { store._pool.connect = originalConnect; },
	};
}

describePostgres("PostgreSQL provider-label disclosure authority", () => {
	let store;
	let owner;
	let member;
	let coDm;
	let campaignId;

	beforeAll(async () => {
		store = PostgresHubStore.fromConnectionString({
			connectionString: databaseUrl,
			ssl: false,
			maxConnections: 6,
			semanticOperationRegistry: lifecycleSemanticOperationRegistry,
		});
		await store.pCheckHealth();
	});

	beforeEach(async () => {
		owner = await pCreateAccount(store, "owner");
		member = await pCreateAccount(store, "member");
		coDm = await pCreateAccount(store, "co-dm");
		campaignId = (await store.pCreateCampaign({
			accountId: owner.id,
			name: "Provider disclosure",
			idempotencyKey: crypto.randomUUID(),
		})).campaign.id;
		await pInviteMember({store, owner, member, campaignId, suffix: "first"});
		await pInviteMember({store, owner, member: coDm, campaignId, suffix: "co-dm", role: "co_dm"});
	});

	afterAll(async () => store?.pClose());

	it("projects labels only to current DMs and keeps consent audit outside campaign history", async () => {
		const context = await store.pGetCampaignContext({accountId: member.id, campaignId});
		const before = await store._pool.query(`
			SELECT
				(SELECT count(*)::integer FROM hub.audit_entries WHERE campaign_id = $1) AS audit_count,
				(SELECT count(*)::integer FROM hub.domain_events WHERE campaign_id = $1) AS event_count,
				(SELECT count(*)::integer FROM hub.outbox_entries WHERE campaign_id = $1) AS outbox_count
		`, [campaignId]);

		await store.pSetProviderLabelConsent({
			accountId: member.id,
			campaignId,
			enabled: true,
			consentContext: context.membership.providerLabelsConsentContext,
			idempotencyKey: crypto.randomUUID(),
		});

		const after = await store._pool.query(`
			SELECT
				(SELECT count(*)::integer FROM hub.audit_entries WHERE campaign_id = $1) AS audit_count,
				(SELECT count(*)::integer FROM hub.domain_events WHERE campaign_id = $1) AS event_count,
				(SELECT count(*)::integer FROM hub.outbox_entries WHERE campaign_id = $1) AS outbox_count,
				(SELECT details FROM hub.audit_entries
					WHERE campaign_id = $1 AND action = 'membership.provider_labels_consent_changed'
					ORDER BY created_at DESC LIMIT 1) AS consent_audit
		`, [campaignId]);
		expect(after.rows[0].audit_count).toBe(before.rows[0].audit_count + 1);
		expect(after.rows[0].event_count).toBe(before.rows[0].event_count);
		expect(after.rows[0].outbox_count).toBe(before.rows[0].outbox_count);
		expect(after.rows[0].consent_audit).toEqual({});

		const dmMembers = await store.pListMembers({
			accountId: owner.id,
			campaignId,
			providerMetadata,
			isProviderLabelProjectionEnabled: true,
		});
		const projected = dmMembers.find(row => row.accountId === member.id);
		expect(projected.providerLabels).toEqual(["Discord"]);
		expect(JSON.stringify(projected)).not.toMatch(/providerSubject|subject|handle|email|identity/i);
		const dmSnapshot = await store.pGetCampaignSnapshot({
			accountId: owner.id,
			campaignId,
			providerMetadata,
			isProviderLabelProjectionEnabled: true,
		});
		expect(dmSnapshot.members.find(row => row.accountId === member.id).providerLabels).toEqual(["Discord"]);
		expect(JSON.stringify(dmSnapshot)).not.toMatch(/providerSubject|subject|handle|email|identity/i);
		const legacySnapshot = await store.pGetCampaignSnapshot({
			accountId: owner.id,
			campaignId,
			providerMetadata,
			isProviderLabelProjectionEnabled: false,
		});
		expect(legacySnapshot).not.toHaveProperty("members");
		const addedIdentityId = crypto.randomUUID();
		await store._pool.query(`
			INSERT INTO hub.external_identities (id, account_id, provider, provider_subject)
			VALUES ($1, $2, 'github', $3)
		`, [addedIdentityId, member.id, `provider-disclosure-extra-${crypto.randomUUID()}`]);
		const linkedAgain = await store.pListMembers({
			accountId: owner.id,
			campaignId,
			providerMetadata,
			isProviderLabelProjectionEnabled: true,
		});
		expect(linkedAgain.find(row => row.accountId === member.id).providerLabels).toEqual(["Discord", "GitHub"]);
		await store._pool.query(`DELETE FROM hub.external_identities WHERE id = $1`, [addedIdentityId]);
		const unlinkedAgain = await store.pListMembers({
			accountId: owner.id,
			campaignId,
			providerMetadata,
			isProviderLabelProjectionEnabled: true,
		});
		expect(unlinkedAgain.find(row => row.accountId === member.id).providerLabels).toEqual(["Discord"]);
		const coDmProjection = await store.pListMembers({
			accountId: coDm.id,
			campaignId,
			providerMetadata,
			isProviderLabelProjectionEnabled: true,
		});
		expect(coDmProjection.find(row => row.accountId === member.id).providerLabels).toEqual(["Discord"]);
		const dmSocket = new FakeSocket();
		const memberSocket = new FakeSocket();
		const coDmSocket = new FakeSocket();
		const realtime = new HubRealtime({store, logger: {error: () => {}}});
		const realtimeAccounts = [
			{account: owner, socket: dmSocket},
			{account: member, socket: memberSocket},
			{account: coDm, socket: coDmSocket},
		];
		try {
			for (const {account, socket} of realtimeAccounts) {
				realtime.addConnection({
					socket,
					account: {id: account.id, displayName: account.displayName},
					session: await pCreateSession(store, account),
					membership: await store.pGetMembership({accountId: account.id, campaignId}),
					campaignId,
					protocolVersion: "6",
				});
			}
			await realtime.pBroadcastPresence({campaignId});
			const presenceFrames = realtimeAccounts.flatMap(({socket}) => socket.sent.filter(message => message.type === "presence"));
			expect(presenceFrames.length).toBeGreaterThanOrEqual(realtimeAccounts.length);
			expect(JSON.stringify(presenceFrames)).not.toMatch(/Discord|GitHub|providerLabels|provider_labels|providerCount|subject|email/i);
			for (const {account, socket} of realtimeAccounts) {
				const connection = [...realtime._connections.values()].find(current => current.socket === socket);
				await realtime._pHandleMessage({
					connection,
					raw: Buffer.from(JSON.stringify({type: "resync", afterSequence: 0})),
				});
				const replayFrames = socket.sent.filter(message => message.type === "resync_complete");
				expect(replayFrames).toHaveLength(1);
				expect(JSON.stringify(replayFrames)).not.toMatch(/Discord|GitHub|providerLabels|provider_labels|providerCount|subject|email/i);
				expect(connection.accountId).toBe(account.id);
			}
		} finally {
			realtime.closeConnectionsForProviderLabelRefresh({campaignId});
		}
		const coDmMembership = await store.pGetMembership({accountId: coDm.id, campaignId});
		await store.pChangeMemberRole({
			accountId: owner.id,
			campaignId,
			membershipId: coDmMembership.id,
			role: "player",
			idempotencyKey: crypto.randomUUID(),
		});
		const playerMembers = await store.pListMembers({
			accountId: coDm.id,
			campaignId,
			providerMetadata,
			isProviderLabelProjectionEnabled: true,
		});
		expect(playerMembers.find(row => row.accountId === member.id)).not.toHaveProperty("providerLabels");
		const playerSnapshot = await store.pGetCampaignSnapshot({
			accountId: coDm.id,
			campaignId,
			providerMetadata,
			isProviderLabelProjectionEnabled: true,
		});
		expect(playerSnapshot.members.find(row => row.accountId === member.id)).not.toHaveProperty("providerLabels");
	});

	it("blocks an uncommitted stale context across rejoin and replays committed success without reapplying", async () => {
		const membershipBefore = await store.pGetMembership({accountId: member.id, campaignId});
		const contextBefore = await store.pGetCampaignContext({accountId: member.id, campaignId});
		const committedCommand = {
			accountId: member.id,
			campaignId,
			enabled: true,
			consentContext: contextBefore.membership.providerLabelsConsentContext,
			idempotencyKey: crypto.randomUUID(),
		};
		const original = await store.pSetProviderLabelConsent(committedCommand);

		await store.pRemoveMember({
			accountId: owner.id,
			campaignId,
			membershipId: membershipBefore.id,
			idempotencyKey: crypto.randomUUID(),
		});
		await pInviteMember({store, owner, member, campaignId, suffix: "rejoin"});

		const current = await store.pGetCampaignContext({accountId: member.id, campaignId});
		expect(current.membership.providerLabelsConsentContext).not.toBe(contextBefore.membership.providerLabelsConsentContext);
		expect(current.membership.providerLabelsShared).toBe(false);
		const beforeRejectedWrite = await store._pool.query(`
			SELECT
				(SELECT count(*)::integer FROM hub.audit_entries WHERE campaign_id = $1) AS audit_count,
				(SELECT count(*)::integer FROM hub.domain_events WHERE campaign_id = $1) AS event_count,
				(SELECT count(*)::integer FROM hub.outbox_entries WHERE campaign_id = $1) AS outbox_count,
				(SELECT count(*)::integer FROM hub.command_receipts WHERE actor_account_id = $2) AS receipt_count
		`, [campaignId, member.id]);
		await expect(store.pSetProviderLabelConsent({
			...committedCommand,
			idempotencyKey: crypto.randomUUID(),
		})).rejects.toMatchObject({code: "CONSENT_CONTEXT_STALE"});
		const afterRejectedWrite = await store._pool.query(`
			SELECT
				(SELECT count(*)::integer FROM hub.audit_entries WHERE campaign_id = $1) AS audit_count,
				(SELECT count(*)::integer FROM hub.domain_events WHERE campaign_id = $1) AS event_count,
				(SELECT count(*)::integer FROM hub.outbox_entries WHERE campaign_id = $1) AS outbox_count,
				(SELECT count(*)::integer FROM hub.command_receipts WHERE actor_account_id = $2) AS receipt_count
		`, [campaignId, member.id]);
		expect(afterRejectedWrite.rows[0]).toEqual(beforeRejectedWrite.rows[0]);

		const beforeHistoricalReplay = await store._pool.query(`
			SELECT
				(SELECT count(*)::integer FROM hub.audit_entries WHERE campaign_id = $1) AS audit_count,
				(SELECT count(*)::integer FROM hub.domain_events WHERE campaign_id = $1) AS event_count,
				(SELECT count(*)::integer FROM hub.outbox_entries WHERE campaign_id = $1) AS outbox_count,
				(SELECT count(*)::integer FROM hub.command_receipts WHERE actor_account_id = $2) AS receipt_count
		`, [campaignId, member.id]);
		const replay = await store.pSetProviderLabelConsent(committedCommand);
		expect(replay).toEqual(original);
		const afterHistoricalReplay = await store._pool.query(`
			SELECT
				(SELECT count(*)::integer FROM hub.audit_entries WHERE campaign_id = $1) AS audit_count,
				(SELECT count(*)::integer FROM hub.domain_events WHERE campaign_id = $1) AS event_count,
				(SELECT count(*)::integer FROM hub.outbox_entries WHERE campaign_id = $1) AS outbox_count,
				(SELECT count(*)::integer FROM hub.command_receipts WHERE actor_account_id = $2) AS receipt_count
		`, [campaignId, member.id]);
		expect(afterHistoricalReplay.rows[0]).toEqual(beforeHistoricalReplay.rows[0]);
		expect((await store.pGetCampaignContext({accountId: member.id, campaignId})).membership.providerLabelsShared).toBe(false);
	});

	it("holds consent withdrawal and removal/rejoin behind an in-flight authority read", async () => {
		const initialContext = await store.pGetCampaignContext({accountId: member.id, campaignId});
		await store.pSetProviderLabelConsent({
			accountId: member.id,
			campaignId,
			enabled: true,
			consentContext: initialContext.membership.providerLabelsConsentContext,
			idempotencyKey: crypto.randomUUID(),
		});
		const viewerMembership = await store.pGetMembership({accountId: coDm.id, campaignId});
		const viewerSession = await pCreateSession(store, coDm);
		const socket = new FakeSocket();
		const realtime = new HubRealtime({store, logger: {error: () => {}}});
		const setupFrames = await pAddConnectionAndWaitForInitialPresence({
			realtime,
			socket,
			account: {id: coDm.id, displayName: "co-DM"},
			session: viewerSession,
			membership: viewerMembership,
			campaignId,
			protocolVersion: "6",
		});
		expectNoProviderIdentityDisclosure(setupFrames);
		socket.sent.length = 0;
		let authorityGate = pPauseNextProviderLabelAuthorityRead(store);
		let lockObserver = null;
		const startedOperations = [];
		try {
			const invalidationBeforeWithdrawal = realtime.pInvalidateProviderLabelRosterForAccount({
				accountId: member.id,
				campaignId,
			});
			startedOperations.push(invalidationBeforeWithdrawal);
			await authorityGate.started;
			const withdrawalContext = await store.pGetCampaignContext({accountId: member.id, campaignId});
			lockObserver = pObserveCampaignExclusiveLockAttempt(store);
			const withdrawal = store.pSetProviderLabelConsent({
				accountId: member.id,
				campaignId,
				enabled: false,
				consentContext: withdrawalContext.membership.providerLabelsConsentContext,
				idempotencyKey: crypto.randomUUID(),
			});
			startedOperations.push(withdrawal);
			await lockObserver.attempted;
			expect((await store.pGetCampaignContext({accountId: member.id, campaignId})).membership.providerLabelsShared).toBe(true);
			authorityGate.release();
			await Promise.all([invalidationBeforeWithdrawal, withdrawal]);
			lockObserver.restore();
			lockObserver = null;
			authorityGate.restore();

			const contextBeforeRemoval = await store.pGetCampaignContext({accountId: member.id, campaignId});
			await store.pSetProviderLabelConsent({
				accountId: member.id,
				campaignId,
				enabled: true,
				consentContext: contextBeforeRemoval.membership.providerLabelsConsentContext,
				idempotencyKey: crypto.randomUUID(),
			});
			const memberMembership = await store.pGetMembership({accountId: member.id, campaignId});
			authorityGate = pPauseNextProviderLabelAuthorityRead(store);
			const invalidationBeforeRemoval = realtime.pInvalidateProviderLabelRosterForAccount({
				accountId: member.id,
				campaignId,
			});
			startedOperations.push(invalidationBeforeRemoval);
			await authorityGate.started;
			lockObserver = pObserveCampaignExclusiveLockAttempt(store);
			const removal = store.pRemoveMember({
				accountId: owner.id,
				campaignId,
				membershipId: memberMembership.id,
				idempotencyKey: crypto.randomUUID(),
			});
			startedOperations.push(removal);
			await lockObserver.attempted;
			expect(await store.pGetMembership({accountId: member.id, campaignId})).toEqual(expect.objectContaining({status: "active"}));
			authorityGate.release();
			await Promise.all([invalidationBeforeRemoval, removal]);
			lockObserver.restore();
			lockObserver = null;
			authorityGate.restore();

			await pInviteMember({store, owner, member, campaignId, suffix: "consent-race-rejoin"});
			const afterRejoin = await store.pGetCampaignContext({accountId: member.id, campaignId});
			expect(afterRejoin.membership.providerLabelsShared).toBe(false);
			expect(afterRejoin.membership.providerLabelsConsentContext)
				.not.toBe(contextBeforeRemoval.membership.providerLabelsConsentContext);
			await realtime.pInvalidateProviderLabelRosterForAccount({accountId: member.id, campaignId});
			expect(socket.sent).toEqual([
				{type: "roster.invalidated"},
				{type: "roster.invalidated"},
				{type: "roster.invalidated"},
			]);
			expectNoProviderIdentityDisclosure([...setupFrames, ...socket.sent]);
		} finally {
			lockObserver?.restore();
			authorityGate.release();
			authorityGate.restore();
			await Promise.allSettled(startedOperations);
			realtime.closeConnectionsForProviderLabelRefresh({campaignId});
		}
	});

	it("keeps account deletion and provider-label authority in lifecycle lock order", async () => {
		await pActivateLifecycleFixtureBrew({store, owner, campaignId});
		const sourceCharacter = (await store.pCreateCharacter({
			accountId: coDm.id,
			campaignId,
			data: {
				name: "Lifecycle lock source",
				abilities: {str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10},
				abilityBonuses: {str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0},
				hp: {current: 5, max: 10, temp: 0},
				classes: [],
				features: [{name: "Lifecycle Aid", source: "TST"}],
				spellcasting: {spellsKnown: [], cantripsKnown: [], spellSlots: {}},
				inventory: [],
			},
			schemaVersion: 1,
			clientImportId: crypto.randomUUID(),
			idempotencyKey: crypto.randomUUID(),
		})).character;
		const memberCharacter = (await store.pCreateCharacter({
			accountId: member.id,
			campaignId,
			data: {
				name: "Lifecycle lock target",
				abilities: {str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10},
				abilityBonuses: {str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0},
				hp: {current: 10, max: 10, temp: 0},
				classes: [],
				features: [],
				spellcasting: {spellsKnown: [], cantripsKnown: [], spellSlots: {}},
				inventory: [],
			},
			schemaVersion: 1,
			clientImportId: crypto.randomUUID(),
			idempotencyKey: crypto.randomUUID(),
		})).character;
		const commandId = crypto.randomUUID();
		const request = {
			commandId,
			sourceCharacterId: sourceCharacter.id,
			sourceEntity: lifecycleSourceEntity,
			effectTemplateId: lifecycleEffectTemplateId,
			choice: {},
			targetRef: memberCharacter.targetRef,
		};
		const viewerSession = await pCreateSession(store, coDm);
		const proposal = await store.pCreateStructuredAction({
			accountId: coDm.id,
			sessionId: viewerSession.id,
			campaignId,
			...request,
			idempotencyKey: getIdempotency(commandId, request),
		});
		expect(proposal.operation).toMatchObject({status: "proposed", operationId: expect.any(String)});
		const operationId = proposal.operation.operationId;
		const persistedOperation = await store._pool.query(`
			SELECT origin_actor_account_id, source_character_id, target_character_id,
				target_owner_account_id_at_proposal, source_cost_version, source_cost, status
			FROM hub.semantic_operations
			WHERE id = $1
		`, [operationId]);
		expect(persistedOperation.rows[0]).toEqual({
			origin_actor_account_id: coDm.id,
			source_character_id: sourceCharacter.id,
			target_character_id: memberCharacter.id,
			target_owner_account_id_at_proposal: null,
			source_cost_version: null,
			source_cost: null,
			status: "proposed",
		});
		const viewerMembership = await store.pGetMembership({accountId: coDm.id, campaignId});
		const socket = new FakeSocket();
		const realtime = new HubRealtime({store, logger: {error: () => {}}});
		realtime.addConnection({
			socket,
			account: {id: coDm.id, displayName: "co-DM"},
			session: viewerSession,
			membership: viewerMembership,
			campaignId,
			protocolVersion: "6",
		});
		socket.sent.length = 0;

		const lockBarrier = pPauseAccountDeletionAfterSessionLocks(store);
		const startedOperations = [];
		try {
			const deletion = store.pRequestAccountDeletion({
				accountId: coDm.id,
				sessionId: viewerSession.id,
				idempotencyKey: crypto.randomUUID(),
			});
			startedOperations.push(deletion);
			await lockBarrier.deletionSessionLock;

			const invalidation = realtime.pInvalidateProviderLabelRosterForAccount({
				accountId: member.id,
				campaignId,
			});
			startedOperations.push(invalidation);
			await lockBarrier.authoritySessionLockAttempt;
			expect(await pTryCampaignExclusiveLock(store, campaignId)).toBe(true);

			lockBarrier.release();
			const [deletionResult, invalidationResult] = await Promise.all([deletion, invalidation]);
			expect(deletionResult.deletion.status).toBe("deletion_requested");
			expect(invalidationResult).toEqual({failedCount: 0});
			expect(socket.closeCalls).toContainEqual({code: 1008, reason: "Session expired"});
			const persistedOperation = await store._pool.query(`
				SELECT status, terminal_reason
				FROM hub.semantic_operations
				WHERE id = $1
			`, [operationId]);
			expect(persistedOperation.rows[0]).toEqual({status: "cancelled", terminal_reason: "unavailable"});
		} finally {
			lockBarrier.release();
			await Promise.allSettled(startedOperations);
			lockBarrier.restore();
			realtime.closeConnectionsForProviderLabelRefresh({campaignId});
		}
	});

	it("fails provider-label fanout closed without aborting an invite sign-in that revokes its prior session", async () => {
		const viewerMembership = await store.pGetMembership({accountId: coDm.id, campaignId});
		const viewerSession = await pCreateSession(store, coDm);
		const [identity] = await store.pListExternalIdentities({accountId: coDm.id});
		const targetConsentContext = (await store.pGetCampaignContext({accountId: member.id, campaignId}))
			.membership.providerLabelsConsentContext;
		await store.pSetProviderLabelConsent({
			accountId: member.id,
			campaignId,
			enabled: true,
			consentContext: targetConsentContext,
			idempotencyKey: crypto.randomUUID(),
		});
		const currentProjection = await store.pListMembers({
			accountId: coDm.id,
			campaignId,
			providerMetadata,
			isProviderLabelProjectionEnabled: true,
		});
		expect(currentProjection.find(row => row.accountId === member.id).providerLabels).toEqual(["Discord"]);
		const inviteTokenHash = crypto.createHash("sha256").update(`provider-disclosure-invite-race-${crypto.randomUUID()}`).digest("hex");
		await store.pCreateInvite({
			accountId: owner.id,
			campaignId,
			role: "player",
			tokenHash: inviteTokenHash,
			expiresAt: new Date(Date.now() + 60_000),
			maxUses: 1,
			idempotencyKey: crypto.randomUUID(),
		});
		const oauthTransactionId = crypto.randomUUID();
		const stateHash = crypto.randomBytes(32).toString("hex");
		await store.pCreateInviteOAuthTransaction({
			transaction: {
				id: oauthTransactionId,
				stateHash,
				provider: identity.provider,
				operation: "sign_in",
				redirectUri: providerLinkRedirectUri,
				returnTo: "/hub.html",
				pkceVerifier: "v".repeat(64),
				ttlSeconds: 60,
			},
			inviteTokenHash,
			retryTokenHash: crypto.randomBytes(32).toString("hex"),
			contextTtlSeconds: 60,
		});
		await store.pConsumeOAuthTransaction({
			id: oauthTransactionId,
			stateHash,
			provider: identity.provider,
			operation: "sign_in",
			redirectUri: providerLinkRedirectUri,
		});

		const socket = new FakeSocket();
		const fanoutErrors = [];
		const realtime = new HubRealtime({store, logger: {error: fields => fanoutErrors.push(fields)}});
		realtime.addConnection({
			socket,
			account: {id: coDm.id, displayName: "co-DM"},
			session: viewerSession,
			membership: viewerMembership,
			campaignId,
			protocolVersion: "6",
		});
		socket.sent.length = 0;

		const signInGate = pPauseAfterCampaignExclusiveLock(store);
		const startedOperations = [];
		try {
			const signIn = store.pCompleteOAuthSignIn({
				identity: {
					provider: identity.provider,
					subject: identity.subject,
					displayName: identity.displayName,
				},
				tokenHash: crypto.randomBytes(32).toString("hex"),
				expiresAt: new Date(Date.now() + 60_000),
				priorSessionId: viewerSession.id,
				oauthTransactionId,
			});
			startedOperations.push(signIn);
			await Promise.race([
				signInGate.acquired,
				signIn.then(
					() => { throw new Error(`Invite sign-in completed before its campaign-lock barrier.`); },
					error => { throw error; },
				),
			]);
			const currentPriorSession = await store._pool.query(`
				SELECT revoked_at
				FROM hub.sessions
				WHERE id = $1
			`, [viewerSession.id]);
			expect(currentPriorSession.rows[0].revoked_at).toBeNull();

			const invalidation = realtime.pInvalidateProviderLabelRosterForAccount({accountId: member.id, campaignId});
			startedOperations.push(invalidation);
			let deadline;
			const fanout = await Promise.race([
				invalidation.then(result => ({result, timedOut: false})),
				new Promise(resolve => {
					deadline = setTimeout(() => resolve({timedOut: true}), 2_000);
				}),
			]);
			clearTimeout(deadline);

			signInGate.release();
			const [signInResult, invalidationResult] = await Promise.allSettled([signIn, invalidation]);
			expect(fanout.timedOut).toBe(false);
			expect(signInResult.status).toBe("fulfilled");
			expect(signInResult.value.membership).toEqual(expect.objectContaining({
				id: viewerMembership.id,
				role: "co_dm",
				status: "active",
			}));
			expect(signInResult.value.revokedSessionIds).toContain(viewerSession.id);
			expect(invalidationResult).toEqual({
				status: "fulfilled",
				value: {failedCount: 1},
			});
			expect(fanoutErrors).toEqual([
				expect.objectContaining({
					failure: "provider_label_roster_invalidation",
					errorCode: "PROVIDER_LABEL_AUTHORITY_BUSY",
				}),
			]);
			expect(socket.closeCalls).toContainEqual({code: 1011, reason: "Roster refresh required"});
			expect(socket.sent).not.toContainEqual({type: "roster.invalidated"});
			const priorSession = await store._pool.query(`
				SELECT revoked_at
				FROM hub.sessions
				WHERE id = $1
			`, [viewerSession.id]);
			expect(priorSession.rows[0].revoked_at).not.toBeNull();
		} finally {
			signInGate.release();
			await Promise.allSettled(startedOperations);
			signInGate.restore();
			realtime.closeConnectionsForProviderLabelRefresh({campaignId});
		}
	});

	it("keeps identity-link and unlink races metadata-only and projects the committed provider set", async () => {
		const consentContext = (await store.pGetCampaignContext({accountId: member.id, campaignId}))
			.membership.providerLabelsConsentContext;
		await store.pSetProviderLabelConsent({
			accountId: member.id,
			campaignId,
			enabled: true,
			consentContext,
			idempotencyKey: crypto.randomUUID(),
		});
		const viewerMembership = await store.pGetMembership({accountId: coDm.id, campaignId});
		const viewerSession = await pCreateSession(store, coDm);
		const memberSession = await pCreateSession(store, member);
		const socket = new FakeSocket();
		const realtime = new HubRealtime({store, logger: {error: () => {}}});
		const setupFrames = await pAddConnectionAndWaitForInitialPresence({
			realtime,
			socket,
			account: {id: coDm.id, displayName: "co-DM"},
			session: viewerSession,
			membership: viewerMembership,
			campaignId,
			protocolVersion: "6",
		});
		expectNoProviderIdentityDisclosure(setupFrames);
		socket.sent.length = 0;
		let authorityGate = pPauseNextProviderLabelAuthorityRead(store);
		const startedOperations = [];
		try {
			const invalidationDuringLink = realtime.pInvalidateProviderLabelRosterForAccount({
				accountId: member.id,
				campaignId,
			});
			startedOperations.push(invalidationDuringLink);
			await authorityGate.started;
			const linked = await pLinkProvider({
				store,
				account: member,
				session: memberSession,
				subject: `provider-disclosure-linked-${crypto.randomUUID()}`,
			});
			authorityGate.release();
			await invalidationDuringLink;
			authorityGate.restore();

			const linkedMembers = await store.pListMembers({
				accountId: coDm.id,
				campaignId,
				providerMetadata,
				isProviderLabelProjectionEnabled: true,
			});
			expect(linkedMembers.find(row => row.accountId === member.id).providerLabels).toEqual(["Discord", "GitHub"]);
			const beforeRejectedIdentityUnlink = await store._pool.query(`
				SELECT
					(SELECT count(*)::integer FROM hub.audit_entries WHERE actor_account_id = $2) AS audit_count,
					(SELECT count(*)::integer FROM hub.domain_events WHERE campaign_id = $1) AS event_count,
					(SELECT count(*)::integer FROM hub.outbox_entries WHERE campaign_id = $1) AS outbox_count,
					(SELECT count(*)::integer FROM hub.command_receipts WHERE actor_account_id = $2) AS receipt_count
			`, [campaignId, member.id]);
			await expect(store.pUnlinkExternalIdentity({
				accountId: member.id,
				currentSessionId: linked.session.id,
				identityId: linked.identity.id,
				tokenHash: crypto.randomBytes(32).toString("hex"),
				expiresAt: new Date(Date.now() + 60_000),
				idempotencyKey: crypto.randomUUID(),
				retentionRequiredProviders: ["discord"],
				availableProviders: ["discord", "github"],
			})).rejects.toMatchObject({code: "REAUTHENTICATION_IDENTITY_CONFLICT"});
			const afterRejectedIdentityUnlink = await store._pool.query(`
				SELECT
					(SELECT count(*)::integer FROM hub.audit_entries WHERE actor_account_id = $2) AS audit_count,
					(SELECT count(*)::integer FROM hub.domain_events WHERE campaign_id = $1) AS event_count,
					(SELECT count(*)::integer FROM hub.outbox_entries WHERE campaign_id = $1) AS outbox_count,
					(SELECT count(*)::integer FROM hub.command_receipts WHERE actor_account_id = $2) AS receipt_count
			`, [campaignId, member.id]);
			expect(afterRejectedIdentityUnlink.rows[0]).toEqual(beforeRejectedIdentityUnlink.rows[0]);
			const retainedIdentity = (await store.pListExternalIdentities({accountId: member.id}))
				.find(identity => identity.provider === "discord");
			const reauthenticatedSession = await pCreateSession(store, member, {identityId: retainedIdentity.id});
			const unlink = {
				accountId: member.id,
				currentSessionId: reauthenticatedSession.id,
				identityId: linked.identity.id,
				tokenHash: crypto.randomBytes(32).toString("hex"),
				expiresAt: new Date(Date.now() + 60_000),
				idempotencyKey: crypto.randomUUID(),
				retentionRequiredProviders: ["discord"],
				availableProviders: ["discord", "github"],
			};
			authorityGate = pPauseNextProviderLabelAuthorityRead(store);
			const invalidationDuringUnlink = realtime.pInvalidateProviderLabelRosterForAccount({
				accountId: member.id,
				campaignId,
			});
			startedOperations.push(invalidationDuringUnlink);
			await authorityGate.started;
			await store.pUnlinkExternalIdentity(unlink);
			authorityGate.release();
			await invalidationDuringUnlink;
			const unlinkedMembers = await store.pListMembers({
				accountId: coDm.id,
				campaignId,
				providerMetadata,
				isProviderLabelProjectionEnabled: true,
			});
			expect(unlinkedMembers.find(row => row.accountId === member.id).providerLabels).toEqual(["Discord"]);
			expect(socket.sent).toEqual([
				{type: "roster.invalidated"},
				{type: "roster.invalidated"},
			]);
			expectNoProviderIdentityDisclosure(socket.sent);
		} finally {
			authorityGate.release();
			authorityGate.restore();
			await Promise.allSettled(startedOperations);
			realtime.closeConnectionsForProviderLabelRefresh({campaignId});
		}
	});

	it("holds current viewer authority through invalidation so a concurrent demotion cannot leak a DM frame afterward", async () => {
		const viewerMembership = await store.pGetMembership({accountId: coDm.id, campaignId});
		const viewerSession = await pCreateSession(store, coDm);
		const socket = new FakeSocket();
		const realtime = new HubRealtime({store, logger: {error: () => {}}});
		const setupFrames = await pAddConnectionAndWaitForInitialPresence({
			realtime,
			socket,
			account: {id: coDm.id, displayName: "co-DM"},
			session: viewerSession,
			membership: viewerMembership,
			campaignId,
			protocolVersion: "6",
		});
		expectNoProviderIdentityDisclosure(setupFrames);
		socket.sent.length = 0;

		const originalWithAuthority = store.pWithProviderLabelRosterAuthority.bind(store);
		let resolveAuthorityRead;
		let releaseAuthorityRead;
		const authorityReadStarted = new Promise(resolve => { resolveAuthorityRead = resolve; });
		const authorityReadGate = new Promise(resolve => { releaseAuthorityRead = resolve; });
		store.pWithProviderLabelRosterAuthority = args => originalWithAuthority({
			...args,
			fnWithAuthority: async authority => {
				resolveAuthorityRead();
				await authorityReadGate;
				return args.fnWithAuthority(authority);
			},
		});
		let isDemotionCommitted = false;
		const sendOrder = [];
		const send = socket.send.bind(socket);
		socket.send = message => {
			sendOrder.push({
				type: JSON.parse(message).type,
				isDemotionCommitted,
			});
			send(message);
		};
		const startedOperations = [];

		try {
			const invalidation = realtime.pInvalidateProviderLabelRosterForAccount({
				accountId: member.id,
				campaignId,
			});
			startedOperations.push(invalidation);
			await authorityReadStarted;
			const demotion = store.pChangeMemberRole({
				accountId: owner.id,
				campaignId,
				membershipId: viewerMembership.id,
				role: "player",
				idempotencyKey: crypto.randomUUID(),
			});
			startedOperations.push(demotion.then(() => { isDemotionCommitted = true; }));
			expect(await pTryCampaignExclusiveLock(store, campaignId)).toBe(false);
			releaseAuthorityRead();
			await invalidation;
			await demotion;
			expect(socket.sent.filter(message => message.type === "roster.invalidated")).toEqual([{type: "roster.invalidated"}]);
			expect(sendOrder).toEqual([{type: "roster.invalidated", isDemotionCommitted: false}]);
			expectNoProviderIdentityDisclosure([...setupFrames, ...socket.sent]);

			const priorCount = sendOrder.length;
			const connection = [...realtime._connections.values()].find(current => current.socket === socket);
			connection.role = "player";
			await realtime.pInvalidateProviderLabelRosterForAccount({accountId: member.id, campaignId});
			expect(sendOrder).toHaveLength(priorCount);
			expect(connection.role).toBe("player");

			await store.pRemoveMember({
				accountId: owner.id,
				campaignId,
				membershipId: viewerMembership.id,
				idempotencyKey: crypto.randomUUID(),
			});
			await realtime.pInvalidateProviderLabelRosterForAccount({accountId: member.id, campaignId});
			expect(socket.closeCalls).toContainEqual({code: 1008, reason: "Membership revoked"});

			await store.pRevokeSession({sessionId: viewerSession.id});
			const revokedSessionAuthority = await store.pWithProviderLabelRosterAuthority({
				accountId: coDm.id,
				campaignId,
				sessionId: viewerSession.id,
				targetAccountId: member.id,
				fnWithAuthority: authority => authority,
			});
			expect(revokedSessionAuthority.isSessionCurrent).toBe(false);
		} finally {
			releaseAuthorityRead();
			store.pWithProviderLabelRosterAuthority = originalWithAuthority;
			await Promise.allSettled(startedOperations);
			realtime.closeConnectionsForProviderLabelRefresh({campaignId});
		}
	});
});
